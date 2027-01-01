// Dateien von Adressen laden, die nicht BoardLab selbst festlegt (Datenblatt-Links aus Projekten, Katalogen und Suchtreffern):
// nur http(s), nur Rechner im öffentlichen Internet, mit Zeit- und Größengrenze. Geprüft wird die Adresse, zu der wirklich
// verbunden wird – nach der Namensauflösung und bei jeder Weiterleitung neu. Sonst käme ein Link über einen eigenen Namen
// oder eine Weiterleitung doch an Router, Netzlaufwerk oder Dienste auf diesem Rechner. fetch kann das nicht, darum node:http.
import { lookup, type LookupAddress } from 'node:dns'
import http, { type IncomingMessage, type RequestOptions } from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import { pipeline, type Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

/** IPv4-Bereiche, die nicht ins öffentliche Internet führen: eigenes Netz, dieser Rechner, Sonderzwecke */
const NOT_PUBLIC = '0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4'
/** IPv6: nur weltweit vergebene Adressen und die Übersetzung nach IPv4 (64:ff9b, zählt wie die IPv4-Adresse darin) … */
const PUBLIC6 = '2000::/3 64:ff9b::/96'
/** … davon diese nicht: Tunnel nach IPv4, Beispiele, Sonderzwecke */
const NOT_PUBLIC6 = '2001::/23 2001:db8::/32 2002::/16 3fff::/20'
const closed = new BlockList(), open6 = new BlockList()
const nets = (list: string) => list.split(' ').map(n => { const [ip, bits] = n.split('/'); return { ip, bits: Number(bits) } })
for (const n of nets(PUBLIC6)) open6.addSubnet(n.ip, n.bits, 'ipv6')
for (const n of nets(NOT_PUBLIC6)) closed.addSubnet(n.ip, n.bits, 'ipv6')
for (const n of nets(NOT_PUBLIC)) { closed.addSubnet(n.ip, n.bits, 'ipv4'); closed.addSubnet(`64:ff9b::${n.ip}`, 96 + n.bits, 'ipv6') }

/** Führt die IP-Adresse ins öffentliche Internet? */
export function isPublicAddress(ip: string): boolean {
  const a = ip.split('%')[0], v = isIP(a)
  return v === 4 ? !closed.check(a, 'ipv4') : v === 6 && open6.check(a, 'ipv6') && !closed.check(a, 'ipv6')
}

/**
 * Netze, an denen dieser Rechner selbst hängt. Bei IPv6 haben Router und Geräte daheim meist weltweit gültige Adressen –
 * an der Adresse allein ist nicht zu sehen, dass sie im eigenen Netz stehen.
 */
export function ownNetworks(nics: ReturnType<typeof networkInterfaces> = networkInterfaces()): (ip: string) => boolean {
  // Je Art eine Liste: In einer gemeinsamen gilt „::1/64“ (jeder Rechner hat ihn) auch für jede IPv4-Adresse, weil Node diese als ::ffff:a.b.c.d mitprüft –
  // dann läge das ganze Internet „im eigenen Netz“, und kein Datenblatt ließe sich laden.
  const own4 = new BlockList(), own6 = new BlockList()
  for (const a of Object.values(nics).flatMap(l => l ?? [])) {
    const v = a.family === 'IPv6' ? 'ipv6' : 'ipv4', given = Number(a.cidr?.split('/')[1]) || (v === 'ipv6' ? 128 : 32)
    // Ein IPv6-Anschluss bekommt meist einen /56-Bereich und verteilt ihn auf mehrere /64-Netze (Heimnetz, Gastnetz)
    const bits = v === 'ipv4' ? Math.max(given, 16) : given > 64 ? 64 : given < 48 ? 48 : Math.max(given - 8, 48)
    try {
      (v === 'ipv6' ? own6 : own4).addSubnet(a.address.split('%')[0], bits, v)
      // Über die Übersetzung nach IPv4 ist derselbe Rechner noch einmal erreichbar
      if (v === 'ipv4') own6.addSubnet(`64:ff9b::${a.address}`, 96 + bits, 'ipv6')
    } catch { /* unbekannte Schreibweise */ }
  }
  return ip => { const a = ip.split('%')[0], v = isIP(a); return v === 6 ? own6.check(a, 'ipv6') : v === 4 && own4.check(a, 'ipv4') }
}

const refuse = (message: string, status = 502) => Object.assign(new Error(message), { status })
const HEAD = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', 'Accept-Encoding': 'gzip, deflate, br', 'Accept-Language': '*' }

export interface LoadOptions {
  /** Größengrenze in Byte */
  max: number
  accept?: string
  /** Zeitgrenze in ms für alles zusammen */
  timeout?: number
  /** nur https, auch nach einer Weiterleitung */
  httpsOnly?: boolean
  /** Welche IP-Adressen erlaubt sind (nur für Tests anders als isPublicAddress) */
  reachable?: (ip: string) => boolean
  /** Kennung statt der eines Browsers: Abrufe, die niemand angeklickt hat, geben sich zu erkennen */
  agent?: string
  /** Eigene Größengrenze nach den ersten Bytes (0 = nicht weiter laden), z. B. für Webseiten eine viel kleinere als für PDFs */
  maxFor?: (first: Uint8Array) => number
  /** Abbruch von außen, zusätzlich zur Zeitgrenze */
  signal?: AbortSignal
  /** Darf diese Adresse abgerufen werden? Gilt auch für jede Weiterleitung */
  allowed?: (u: URL) => boolean
  /** erfährt die Adresse nach allen Weiterleitungen */
  landed?: (url: string) => void
  /** Zertifikat eines Testservers */
  ca?: string
}

function request(u: URL, o: LoadOptions, signal: AbortSignal): Promise<IncomingMessage> {
  const home = o.reachable ? () => false : ownNetworks(), reachable = o.reachable ?? ((ip: string) => isPublicAddress(ip) && !home(ip)), host = u.hostname.replace(/^\[|\]$/g, '')
  if (!(o.httpsOnly ? /^https:$/ : /^https?:$/).test(u.protocol) || u.username || u.password) throw refuse('Keine gültige Datenblatt-Adresse', 400)
  const inside = () => refuse(`${u.host} liegt nicht im öffentlichen Internet – solche Adressen ruft BoardLab nicht ab.`, 403)
  if (isIP(host) && !reachable(host)) throw inside()
  // Verbunden wird nur mit einer hier geprüften Adresse: Zwischen Prüfung und Verbindung wird der Name nicht noch einmal aufgelöst
  const checked = (name: string, opt: { all?: boolean; family?: number | 'IPv4' | 'IPv6'; hints?: number }, cb: (e: NodeJS.ErrnoException | null, a: string | LookupAddress[], family?: number) => void) =>
    lookup(name, { ...opt, all: true }, (e, list) => {
      // 0.0.0.0 und :: liefern Werbefilter für „gibt es nicht"
      const real = e ? [] : list.filter(a => !/^(0\.0\.0\.0|::)$/.test(a.address)), good = real.filter(a => reachable(a.address))
      // Nennt ein Name neben öffentlichen auch Adressen im eigenen Netz (so antwortet mancher Router auf seinen eigenen), gehört er dorthin
      if (e || !good.length || (!o.reachable && good.length < real.length)) cb(e ?? inside(), [])
      else if (opt.all) cb(null, good)
      else cb(null, good[0].address, good[0].family)
    })
  return new Promise((resolve, reject) => {
    // agent: false – keine Verbindung wiederverwenden, die jemand anders ungeprüft geöffnet hat
    const opt: RequestOptions = { signal, agent: false, lookup: checked as RequestOptions['lookup'], headers: { ...HEAD, ...(o.agent ? { 'User-Agent': o.agent } : {}), Accept: o.accept ?? '*/*' }, ...(o.ca ? { ca: o.ca } : {}) }
    ;(u.protocol === 'https:' ? https : http).get(u, opt, resolve).on('error', reject)
  })
}

/** Lädt eine Datei aus dem öffentlichen Internet. Fehler tragen in status den passenden HTTP-Status. */
export async function loadPublic(address: string, o: LoadOptions): Promise<Uint8Array> {
  let u: URL
  try { u = new URL(address) } catch { throw refuse('Keine gültige Datenblatt-Adresse', 400) }
  const late = AbortSignal.timeout(o.timeout ?? 45000), signal = o.signal ? AbortSignal.any([late, o.signal]) : late
  try {
    for (let hop = 0; hop < 8; hop++) {
      if (o.allowed && !o.allowed(u)) throw refuse(`${u.host} ist BoardLab nicht bekannt und wird nicht von selbst abgerufen.`, 403)
      const r = await request(u, o, signal), code = r.statusCode ?? 0
      if (code >= 300 && code < 400 && r.headers.location) {
        r.destroy()
        // Kopfzeilen kommen Byte für Byte; Umlaute in der Adresse sind UTF-8
        u = new URL(Buffer.from(r.headers.location, 'latin1').toString('utf8'), u)
        continue
      }
      if (code < 200 || code > 299) { r.destroy(); throw Object.assign(refuse(`${u.host} antwortet mit ${code}`), { answer: code }) }
      o.landed?.(u.toString())
      return await collect(r, o.max, u.host, o.maxFor)
    }
    throw refuse(`${u.host} leitet zu oft weiter`)
  } catch (e) {
    if ((e as { status?: number }).status) throw e
    throw refuse(signal.aborted ? `${u.host} antwortet nicht rechtzeitig` : `${u.host} ist nicht erreichbar (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`)
  }
}

/** So viele Bytes bekommt maxFor mindestens zu sehen, wenn die Datei so lang ist */
const FIRST = 64
const tooBig = (host: string, max: number) => refuse(`Die Datei von ${host} ist zu groß (Grenze: ${Math.round(max / 1e6)} MB)`, 413)
/** Antwort bis max Byte einlesen (gezählt wird nach dem Entpacken). */
async function collect(r: IncomingMessage, max: number, host: string, maxFor?: (first: Uint8Array) => number): Promise<Uint8Array> {
  if (Number(r.headers['content-length'] ?? 0) > max) { r.destroy(); throw tooBig(host, max) }
  const enc = (r.headers['content-encoding'] ?? '').trim().toLowerCase()
  const unzip = /^(x-)?gzip$/.test(enc) ? createGunzip() : enc === 'deflate' ? createInflate() : enc === 'br' ? createBrotliDecompress() : null
  // Fehler der Verbindung beenden auch das Entpacken – pipeline reicht sie an die Schleife weiter
  const src: Readable = unzip ? pipeline(r, unzip, () => undefined) : r
  const parts: Buffer[] = []
  let size = 0
  // Die Art der Datei steht in den ersten Bytes. Kommen sie in Bröckchen, erst sammeln: „%P“ allein sähe nicht nach einem PDF aus
  const judge = () => { if (maxFor) { max = Math.min(max, maxFor(Buffer.concat(parts))); maxFor = undefined } if (size > max) { r.destroy(); throw tooBig(host, max) } }
  for await (const c of src as AsyncIterable<Buffer>) { parts.push(c); size += c.length; if (!maxFor || size >= FIRST) judge() }
  if (parts.length) judge()
  return Buffer.concat(parts)
}

/** Antwort von fetch bis max Byte einlesen – auch ohne Content-Length bleibt der Speicher begrenzt. */
export async function readCapped(r: Pick<Response, 'headers' | 'body'>, max: number, what: string): Promise<Uint8Array> {
  const big = () => refuse(`${what} ist unerwartet groß (Grenze: ${max < 1e6 ? `${Math.round(max / 1e3)} kB` : `${Math.round(max / 1e6)} MB`})`, 413)
  if (Number(r.headers.get('content-length') ?? 0) > max) { await r.body?.cancel().catch(() => undefined); throw big() }
  const parts: Uint8Array[] = []
  let size = 0
  if (r.body) for (const rd = r.body.getReader(); ;) {
    const { done, value } = await rd.read()
    if (done) break
    if ((size += value.length) > max) { await rd.cancel().catch(() => undefined); throw big() }
    parts.push(value)
  }
  return Buffer.concat(parts)
}
