// Zugriff auf Online-Bauteilquellen (JLCPCB/LCSC, EasyEDA, DigiKey). Läuft nur in Node: im Hauptprozess der
// Desktop-Anwendung und im Entwicklungsserver – der Browser-Teil darf diese Server wegen CORS nicht direkt fragen.
// Antworten werden im Bibliotheksordner zwischengespeichert (online/, datasheets/), damit einmal angesehene
// Bauteile auch ohne Netz verfügbar bleiben und die Server nicht unnötig belastet werden.
//
// Wichtig: Die Zugänge zu JLCPCB, LCSC und EasyEDA sind keine dokumentierten, zugesicherten Schnittstellen.
// Sie können sich ohne Ankündigung ändern. Gesendet werden ausschließlich Suchbegriffe und Bauteilnummern.
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { JLC_PARTS_MAX } from '../core/export/bomPrice'
import { toEnglish } from '../core/library/words'
import { matchKicad, type MatchItem } from './fpMatch'
import { existsSync } from 'node:fs'
import { homeDir, readJson } from './heim'
import { isFile, onPath } from './programs'
import { loadPublic, readCapped } from './safeFetch'
import { assertOnline, isOffline, OfflineError, setOffline, whileOnline, withOfflineFile } from './offline'
import { readSettings, updateSettings } from './settings'
import { deleteUserPart, saveUserPart } from './userParts'
import { writeAtomic } from '../main/atomic'
export { defaultSettingsFile } from './settings'

export interface ExtCtx {
  libDir: string
  settingsFile: string
  /** Zugangsdaten für dieses Benutzerkonto verschlüsseln und wieder öffnen – hat nur die Desktop-Anwendung (safeStorage) */
  safe?: { seal(text: string): string; open(sealed: string): string }
  /** Rückfrage, bevor sich BoardLab ein Programm merkt, das es künftig startet – nur in der Desktop-Anwendung */
  confirmProgram?(path: string): Promise<boolean>
  /** Welche IP-Adressen /ext/pdf abrufen darf – nur für Tests anders als „öffentliches Internet" */
  reachable?(ip: string): boolean
}
export interface ExtResponse { status: number; type: string; body: Uint8Array | string }

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
const HEAD = { 'User-Agent': UA, Accept: 'application/json' }
const JLC_SEARCH = 'https://jlcpcb.com/api/overseas-pcb-order/v1/shoppingCart/smtGood/selectSmtComponentList/v2'
const json = (o: unknown, status = 200): ExtResponse => ({ status, type: 'application/json', body: JSON.stringify(o) })
const fail = (message: string, status = 502): ExtResponse => json({ error: message }, status)
/** Größte Antwort der Bauteilquellen und größtes Datenblatt, das geladen wird; mehrere Vorschauen zusammen */
const ANSWER_MAX = 64e6, PDF_MAX = 100e6, PREVIEW_MAX = 200e6
const WEEK = 7 * 24 * 3600 * 1000
/** Felder einer JLC-Teilezeile, die im Zwischenspeicher bleiben (Sortiment und Einzelabfrage) */
const JLC_KEEP = ['componentCode', 'componentModelEn', 'componentBrandEn', 'describe', 'erpComponentName', 'componentSpecificationEn', 'componentTypeEn', 'stockCount', 'componentLibraryType', 'preferredComponentFlag', 'dataManualUrl', 'minImage', 'lcscGoodsUrl', 'firstSortName', 'secondSortName']

/** Die Quelle hat ausdrücklich geantwortet, dass es das nicht gibt: Ein alter Stand auf der Platte gilt dann nicht mehr */
class NotListed extends Error {}
/**
 * good: Ist die Datei brauchbar? Bricht das Schreiben ab (Netz weg, Absturz), bliebe sonst eine leere oder halbe Datei für immer gültig.
 * stale: Zeitpunkt des Stands, wenn die Quelle nicht geantwortet hat und darum ein abgelaufener gilt.
 */
async function cachedAt(file: string, maxAge: number, good: (b: Uint8Array) => boolean, get: () => Promise<Uint8Array>): Promise<{ data: Uint8Array; stale?: Date }> {
  const have = async () => { try { const s = await stat(file), data = await readFile(file); return good(data) ? { data, at: s.mtimeMs } : null } catch { return null /* nicht vorhanden */ } }
  const old = await have(); if (old && Date.now() - old.at < maxAge) return { data: old.data }
  let data: Uint8Array
  try { data = await get() } catch (e) {
    if (e instanceof NotListed) { await rm(file, { force: true }).catch(() => undefined); throw e }
    // Netz weg oder Quelle geändert: ein alter Stand ist besser als keiner
    if (old) return { data: old.data, stale: new Date(old.at) }
    throw e
  }
  await keep(file, data)
  return { data }
}
/** In den Zwischenspeicher legen. Geht das nicht (Netzlaufwerk getrennt, Ordner ohne Schreibrecht), zählt die Antwort trotzdem. */
async function keep(file: string, data: Uint8Array | string): Promise<void> {
  try { await mkdir(dirname(file), { recursive: true }); await writeAtomic(file, data) } catch { /* dann eben beim nächsten Mal wieder fragen */ }
}
const cached = async (file: string, maxAge: number, good: (b: Uint8Array) => boolean, get: () => Promise<Uint8Array>) => (await cachedAt(file, maxAge, good, get)).data
async function get(url: string, init?: RequestInit): Promise<Uint8Array> {
  assertOnline()
  const r = await fetch(url, { ...init, headers: { ...HEAD, ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(45000) })
  if (!r.ok) throw new Error(`${new URL(url).host} antwortet mit ${r.status}`)
  return readCapped(r, ANSWER_MAX, 'Die Antwort von ' + new URL(url).host)
}
const text = (b: Uint8Array) => new TextDecoder().decode(b)

/** Antwort von /ext/part: Rohdaten von LCSC und EasyEDA (null = die Quelle führt das Teil nicht). */
export interface PartData {
  lcsc: unknown
  easyeda: unknown
  /** LCSC und EasyEDA haben geantwortet und führen die Nummer beide ausdrücklich nicht (Tippfehler, nie vergeben) */
  unknown?: true
  /** EasyEDA hat ausdrücklich geantwortet, dass es das Teil nicht führt (sonst heißt easyeda = null: keine Antwort) */
  easyedaNone?: true
  /** warum EasyEDA nicht geantwortet hat (Netz weg, Server bremst) – wird nicht zwischengespeichert */
  easyedaWhy?: string
  /** Tag des Stands, wenn keine Quelle geantwortet hat und die abgelaufene Antwort gilt (Bestand und Preis können überholt sein) */
  stand?: string
}

/**
 * Wertet die Antworten von LCSC und EasyEDA zu einer Nummer aus. Nennt eine der beiden ein Teil, gilt das. Nennt keine
 * eines, kommt es auf den Grund an: Sagen beide ausdrücklich „gibt es nicht" (LCSC: erfolgreiche Antwort ohne result,
 * EasyEDA: 404 „not found"), ist die Nummer unbekannt – eine Auskunft, kein Fehler; die Stückliste kennzeichnet das
 * Teil dann als bei LCSC unbekannt statt es als Extended mit Rüstgebühr zu rechnen. Fehlt dagegen eine Antwort (Netz,
 * Serverfehler, Webseite statt JSON), lässt sich über die Nummer nichts sagen: Fehler wie bisher.
 */
export function partAnswer(code: string, l: PromiseSettledResult<Uint8Array | string>, e: PromiseSettledResult<Uint8Array | string>): PartData {
  const body = (r: PromiseSettledResult<Uint8Array | string>): Record<string, unknown> | null => {
    if (r.status !== 'fulfilled') return null
    try {
      const j = JSON.parse(typeof r.value === 'string' ? r.value : text(r.value)) as unknown
      return j && typeof j === 'object' && !Array.isArray(j) ? j as Record<string, unknown> : null
    } catch { return null }
  }
  const lj = body(l), ej = body(e)
  const lcsc = lj?.result ?? null, easyeda = ej?.result ?? null
  const lcscNone = !!lj && lj.ok !== false && (lj.ok === true || lj.code === 200)
  const easyedaNone = !!ej && ej.success !== true && (ej.code === 404 || /not\s*found/i.test(String(ej.message ?? '')))
  if (lcsc || easyeda) return { lcsc, easyeda, ...(!easyeda && easyedaNone ? { easyedaNone: true as const } : {}) }
  if (lcscNone && easyedaNone) return { lcsc: null, easyeda: null, unknown: true }
  throw new Error('Weder LCSC noch EasyEDA liefern Daten zu ' + code)
}

/** Bauteildaten zu einer LCSC-Nummer: LCSC-Katalog (Parameter, Preise, Datenblatt) und EasyEDA (Symbol, Footprint, 3D-Modell). */
// EasyEDA drosselt bei vielen schnellen Abfragen (CloudFront „403 Request blocked"). Darum höchstens zwei Abfragen
// gleichzeitig, die mit Abstand beginnen; nach einer Sperre eine Weile gar nicht fragen, statt sie zu verlängern, und danach
// in größerem Abstand.
const EE_GAP = 450
let eeActive = 0, eeNext = 0, eeGap = EE_GAP, eeBlockedUntil = 0
const eeQueue: (() => void)[] = []
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** Abfrage bei easyeda.com mit Drossel; wirft bei Sperre sofort (Aufrufer versucht es später wieder). */
export async function easyedaGet(url: string, init?: RequestInit): Promise<Uint8Array> {
  assertOnline()
  const paused = () => new Error('EasyEDA bremst gerade (zu viele Abfragen) – später erneut')
  if (easyedaBlocked()) throw paused()
  if (eeActive >= 2) await new Promise<void>(r => eeQueue.push(r)); else eeActive++
  try {
    // Startzeit gleich belegen, sonst warten zwei Abfragen auf denselben Augenblick und gehen zusammen los
    const start = Math.max(Date.now(), eeNext)
    eeNext = start + eeGap
    if (start > Date.now()) await sleep(start - Date.now())
    if (easyedaBlocked()) throw paused()
    try { return await get(url, init) } catch (e) {
      if (!/antwortet mit (403|429)/.test((e as Error).message)) throw e
      eeBlockedUntil = Date.now() + 90_000; eeGap = Math.min(3000, eeGap * 2)
      throw paused()
    }
  } finally { const next = eeQueue.shift(); if (next) next(); else eeActive-- }
}
/** Sperrt EasyEDA gerade? (für Tests und die Anzeige) */
export const easyedaBlocked = () => Date.now() < eeBlockedUntil
export const resetEasyedaThrottle = () => { eeBlockedUntil = 0; eeNext = 0; eeGap = EE_GAP }

async function partData(ctx: ExtCtx, code: string): Promise<PartData> {
  // Eine unbekannte Nummer kommt nicht in den Zwischenspeicher: ein neu gelistetes Teil soll beim nächsten Abruf
  // ankommen. Und sie gilt auch dann, wenn noch ein alter Stand auf der Platte liegt – das ist eine Auskunft, kein Ausfall.
  // Hat nur EasyEDA nicht geantwortet (Netz, Drossel), wird das Ergebnis nicht gespeichert – sonst gälte das Teil eine
  // Woche lang als „ohne Footprint und 3D-Modell". Ältere Speicherstände ohne diese Unterscheidung werden nachgefragt.
  const file = join(ctx.libDir, 'online', 'parts', code + '.json')
  let old: PartData | null = null, fresh = false, at = 0
  try {
    const st = await stat(file); at = st.mtimeMs
    old = JSON.parse(text(await readFile(file))) as PartData
    fresh = Date.now() - st.mtimeMs < WEEK
    if (fresh && (old.easyeda || old.easyedaNone)) return old
  } catch { /* nicht vorhanden */ }
  const [l, e] = await Promise.allSettled([
    // frischer LCSC-Stand, nur EasyEDA fehlte: LCSC nicht erneut fragen
    fresh && old?.lcsc ? Promise.resolve(JSON.stringify({ ok: true, result: old.lcsc })) : get('https://wmsc.lcsc.com/ftps/wm/product/detail?productCode=' + code),
    easyedaGet(`https://easyeda.com/api/products/${code}/components?version=6.4.19.5`)
  ])
  const silent = e.status === 'rejected' ? e.reason as Error : undefined, why = silent?.message ?? 'EasyEDA antwortet unerwartet'
  let d: PartData
  try { d = partAnswer(code, l, e) } catch (err) { if (old) return { ...old, ...(old.easyeda || old.easyedaNone ? {} : { easyedaWhy: why }), ...(fresh ? {} : { stand: new Date(at).toISOString().slice(0, 10) }) }; throw silent && (silent instanceof OfflineError || easyedaBlocked()) ? silent : err }
  if (d.unknown) return d
  if (!d.easyeda && !d.easyedaNone) return { ...d, easyedaWhy: why }
  await keep(file, JSON.stringify(d))
  return d
}

// ---------- Autorouter (Freerouting) ----------
export interface RouterStatus { ready: boolean; kind: 'jar' | 'exe' | ''; path: string; java: string; toolsDir: string; hint: string }
function run(cmd: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const out = String(stdout) + String(stderr)
      // Ob es geklappt hat, entscheidet die Ergebnisdatei – Freerouting endet auch im Erfolgsfall nicht immer mit 0
      if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') reject(new Error('Programm nicht gefunden: ' + cmd)); else if (err && err.killed) reject(new Error('Freerouting wurde nach 20 Minuten abgebrochen.')); else resolve(out)
    })
  })
}
/** Sucht Freerouting: eingestellter Pfad, dann „tools" im Bibliotheksordner, dann die üblichen Installationsorte. Für die .jar braucht es Java. */
async function routerStatus(ctx: ExtCtx): Promise<RouterStatus> {
  const toolsDir = join(ctx.libDir, 'tools'), set = readSettings(ctx.settingsFile).freeroutingPath ?? ''
  const cand: string[] = []
  if (set) cand.push(set)
  try { for (const f of (await readdir(toolsDir)).sort().reverse()) if (/^freerouting.*[.](jar|exe)$/i.test(f)) cand.push(join(toolsDir, f)) } catch { /* Ordner fehlt */ }
  for (const base of [process.env.ProgramFiles, process.env.LOCALAPPDATA, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')]) if (base) for (const n of ['freerouting', 'Freerouting']) cand.push(join(base, n, 'freerouting.exe'))
  const path = cand.find(isFile) ?? ''
  const kind = !path ? '' : /[.]jar$/i.test(path) ? 'jar' as const : 'exe' as const
  let java = ''
  if (kind === 'jar') {
    const exe = process.platform === 'win32' ? 'java.exe' : 'java', home = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', exe) : ''
    // im Suchpfad nur absolute Einträge – nie aus dem aktuellen Ordner (fremde java.exe neben einem Projekt)
    java = home && isFile(home) ? home : onPath([exe])
  }
  const ready = kind === 'exe' || (kind === 'jar' && !!java)
  const hint = ready ? '' : kind === 'jar' ? 'Freerouting ist da, aber Java fehlt. Freerouting 2 braucht Java 21 oder neuer (z. B. Eclipse Temurin).'
    : 'Freerouting ist nicht eingerichtet. Die Datei freerouting-….jar von github.com/freerouting/freerouting (Releases) nach ' + toolsDir + ' legen oder ihren Pfad eintragen.'
  return { ready, kind, path, java, toolsDir, hint }
}

/** Zuletzt in der Vorschau angesehene Datenblätter – nur im Arbeitsspeicher, damit erneutes Öffnen nichts neu lädt. */
const previews = new Map<string, Uint8Array>()
function keepPreview(url: string, b: Uint8Array) {
  previews.set(url, b)
  let size = [...previews.values()].reduce((n, x) => n + x.length, 0)
  for (const [k, x] of previews) { if ((previews.size <= 8 && size <= PREVIEW_MAX) || k === url) break; previews.delete(k); size -= x.length }
}
const isPdf = (b: Uint8Array) => text(b.subarray(0, 5)) === '%PDF-', isStep = (b: Uint8Array) => text(b.subarray(0, 12)).startsWith('ISO-10303')
const parsed = (b: Uint8Array): Record<string, unknown> | null => { try { const o = JSON.parse(text(b)) as unknown; return o && typeof o === 'object' ? o as Record<string, unknown> : null } catch { return null } }

/** Adresse bei LCSC (lcsc.com oder das chinesische szlcsc.com samt Unterseiten) – der ganze Name zählt, nicht nur sein Ende */
export function isLcscUrl(url: string): boolean {
  try { const u = new URL(url); return u.protocol === 'https:' && /^([a-z0-9-]+\.)*(sz)?lcsc\.com$/i.test(u.hostname) } catch { return false }
}

/** Datenblatt laden. Das dauert manchmal: Wird der Online-Schalter unterwegs umgelegt, bricht es ab. */
const loadPdf = (ctx: ExtCtx, url: string, o: { accept: string; httpsOnly?: boolean }) => whileOnline(new AbortController().signal, signal => loadPublic(url, { max: PDF_MAX, ...o, signal, ...(ctx.reachable ? { reachable: ctx.reachable } : {}) }), assertOnline, 250)
/** Lädt das Datenblatt einmal in den Bibliotheksordner und gibt den Dateipfad zurück. */
export const datasheetFile = (ctx: ExtCtx, code: string): Promise<string> => withOfflineFile(ctx.settingsFile, () => loadDatasheet(ctx, code))
async function loadDatasheet(ctx: ExtCtx, code: string): Promise<string> {
  if (!/^C\d{1,12}$/.test(code)) throw new Error('Ungültige LCSC-Nummer')
  const file = join(ctx.libDir, 'datasheets', code + '.pdf')
  await cached(file, Infinity, isPdf, async () => {
    const url = ((await partData(ctx, code)).lcsc as { pdfUrl?: string } | null)?.pdfUrl
    if (!url || !isLcscUrl(url)) throw new Error('Für dieses Bauteil ist kein Datenblatt hinterlegt')
    const b = await loadPdf(ctx, url, { accept: 'application/pdf', httpsOnly: true })
    if (!isPdf(b)) throw new Error('Die Quelle liefert kein PDF')
    return b
  })
  return file
}

interface DigikeyAccess { id: string; secret: string }
/** Gespeicherter DigiKey-Zugang; plain = steht (noch) im Klartext in den Einstellungen */
function digikeyStored(ctx: ExtCtx): (DigikeyAccess & { plain: boolean }) | null {
  const s = readSettings(ctx.settingsFile)
  if (s.digikeySafe && ctx.safe) try { const a = JSON.parse(ctx.safe.open(s.digikeySafe)) as DigikeyAccess; if (a.id && a.secret) return { id: a.id, secret: a.secret, plain: false } } catch { /* anderes Benutzerkonto: neu eintragen */ }
  return s.digikeyId && s.digikeySecret ? { id: s.digikeyId, secret: s.digikeySecret, plain: true } : null
}
/** Nur die DigiKey-Felder ersetzen: in der Desktop-Anwendung verschlüsselt, sonst (Browser-Fassung) im Klartext. */
const storeDigikey = (ctx: ExtCtx, a: DigikeyAccess | null) => updateSettings(ctx.settingsFile, s => {
  for (const k of ['digikeyId', 'digikeySecret', 'digikeyToken', 'digikeyExpires']) delete s[k]
  if (ctx.safe || !a) delete s.digikeySafe
  if (a) Object.assign(s, ctx.safe ? { digikeySafe: ctx.safe.seal(JSON.stringify({ id: a.id, secret: a.secret })) } : { digikeyId: a.id, digikeySecret: a.secret })
})
/** Zugangsschlüssel von DigiKey, gilt rund zehn Minuten – nur im Arbeitsspeicher */
let digikeySession: (DigikeyAccess & { token: string; until: number }) | null = null
/** laufende Anmeldung: Mehrere Suchen zugleich (Vergleich einer ganzen Stückliste) melden sich nur einmal an */
let digikeyPending: (DigikeyAccess & { p: Promise<string> }) | null = null
async function digikeyLogin(a: DigikeyAccess): Promise<string> {
  assertOnline()
  const c = digikeySession, w = digikeyPending
  if (c && c.id === a.id && c.secret === a.secret && c.until > Date.now()) return Promise.resolve(c.token)
  if (w && w.id === a.id && w.secret === a.secret) return w.p
  const mine = { id: a.id, secret: a.secret, p: digikeyFresh(a) }
  digikeyPending = mine
  const over = () => { if (digikeyPending === mine) digikeyPending = null }
  mine.p.then(over, over)
  return mine.p
}
async function digikeyFresh(a: DigikeyAccess): Promise<string> {
  assertOnline()
  const r = await fetch('https://api.digikey.com/v1/oauth2/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ client_id: a.id, client_secret: a.secret, grant_type: 'client_credentials' })
  })
  if (!r.ok) throw new Error(r.status === 401 ? 'DigiKey lehnt Client-ID oder Client-Secret ab' : `DigiKey-Anmeldung fehlgeschlagen (${r.status})`)
  const t = await r.json() as { access_token: string; expires_in: number }
  digikeySession = { id: a.id, secret: a.secret, token: t.access_token, until: Date.now() + (t.expires_in - 30) * 1000 }
  return t.access_token
}
async function digikeyToken(ctx: ExtCtx): Promise<{ id: string; token: string }> {
  const a = digikeyStored(ctx)
  if (!a) throw new Error('DigiKey ist noch nicht eingerichtet' + (readSettings(ctx.settingsFile).digikeySafe ? ctx.safe ? ' (der gespeicherte Zugang ist mit diesem Benutzerkonto nicht lesbar)' : ' (der Zugang der Desktop-Anwendung ist verschlüsselt und nur dort lesbar)' : ''))
  const token = await digikeyLogin(a)
  if (a.plain && ctx.safe) {
    // aus einer älteren Fassung: verschlüsselt ablegen, sofern inzwischen nichts Neues eingetragen wurde
    const now = digikeyStored(ctx)
    if (now?.plain && now.id === a.id && now.secret === a.secret) storeDigikey(ctx, a)
  }
  return { id: a.id, token }
}

/** Behandelt eine Anfrage an /ext/… – route ist der Pfad hinter /ext samt Abfrageteil. */
export const handleExt = (method: string, route: string, body: string, ctx: ExtCtx): Promise<ExtResponse> => withOfflineFile(ctx.settingsFile, () => answerExt(method, route, body, ctx))
async function answerExt(method: string, route: string, body: string, ctx: ExtCtx): Promise<ExtResponse> {
  try {
    let u: URL
    try { u = new URL('http://x' + route) } catch { return fail('Ungültige Anfrage', 400) }
    const q = (k: string) => u.searchParams.get(k) ?? ''
    const input = <T>(): T => {
      let v: unknown
      try { v = JSON.parse(body) } catch { /* unten abgelehnt */ }
      if (!v || typeof v !== 'object') throw Object.assign(new Error('Ungültige Anfrage'), { status: 400 })
      return v as T
    }
    if (u.pathname === '/status') return json({ digikey: !!digikeyStored(ctx), offline: isOffline(ctx.settingsFile) })
    if (u.pathname === '/settings' && method === 'POST') {
      const b = input<{ digikeyId?: string; digikeySecret?: string; freeroutingPath?: string; offline?: boolean }>()
      if (b.offline !== undefined) {
        if (typeof b.offline !== 'boolean') return fail('offline muss true oder false sein.', 400)
        setOffline(ctx.settingsFile, b.offline)
        return json({ offline: isOffline(ctx.settingsFile) })
      }
      if (b.freeroutingPath !== undefined) {
        const p = String(b.freeroutingPath).trim().replace(/^"|"$/g, ''), none = () => fail('Diese Datei gibt es nicht: ' + p, 400)
        if (p && p !== readSettings(ctx.settingsFile).freeroutingPath) {
          if (!isAbsolute(p) || !/(^|[\\/])freerouting[^\\/]*[.](jar|exe)$/i.test(p)) return fail('Erwartet wird der vollständige Pfad zu freerouting….jar oder freerouting….exe.', 400)
          // Eine Netzwerkadresse (\\rechner\…) erst nach der Rückfrage ansprechen: Windows meldet sich dort sonst sofort an
          if (!/^[\\/]{2}/.test(p) && !isFile(p)) return none()
          if (ctx.confirmProgram && !await ctx.confirmProgram(p)) return fail('Nicht übernommen.', 403)
          if (!isFile(p)) return none()
        }
        updateSettings(ctx.settingsFile, s => { if (p) s.freeroutingPath = p; else delete s.freeroutingPath })
        return json(await routerStatus(ctx))
      }
      const id = String(b.digikeyId ?? '').trim(), secret = String(b.digikeySecret ?? '').trim(), a = id && secret ? { id, secret } : null
      if (a) await digikeyLogin(a) // erst prüfen, dann speichern: Ein Tippfehler ersetzt keinen Zugang, der funktioniert
      storeDigikey(ctx, a)
      return json({ digikey: !!a })
    }
    if (u.pathname === '/search') {
      // JLCPCB sucht nur englisch
      const kw = toEnglish(q('q').trim()).slice(0, 120)
      if (kw.length < 2) return fail('Suchbegriff zu kurz', 400)
      const page = Math.max(1, Math.min(50, Number(q('page')) || 1))
      const b = await get(JLC_SEARCH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword: kw, currentPage: page, pageSize: 40 })
      })
      return { status: 200, type: 'application/json', body: b }
    }
    if (u.pathname === '/jlc/stock') {
      // Sortiment ohne bzw. mit geringen Rüstkosten: alle „Basic"- und „Preferred"-Teile von JLCPCB, einmal je Woche geholt
      const file = join(ctx.libDir, 'online', 'jlc-sortiment.json')
      // Auffrischen ersetzt die alte Liste erst, wenn die neue da ist: ohne Netz bliebe sonst gar keine
      let why = ''
      const load = async () => {
        const KEEP = JLC_KEEP
        const list: Record<string, unknown>[] = [], seen = new Set<string>()
        for (const filter of [{ componentLibraryType: 'base' }, { preferredComponentFlag: true }]) {
          for (let page = 1; page <= 40; page++) {
            const raw = await get(JLC_SEARCH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword: '', currentPage: page, pageSize: 100, ...filter }) })
            const items = ((JSON.parse(text(raw)) as { data?: { componentPageInfo?: { list?: Record<string, unknown>[] } } }).data?.componentPageInfo?.list) ?? []
            for (const it of items) {
              const code = String(it.componentCode ?? '')
              if (!code || seen.has(code)) continue
              seen.add(code)
              const o: Record<string, unknown> = {}
              for (const k of KEEP) if (it[k] !== undefined && it[k] !== null && it[k] !== '') o[k] = it[k]
              o.componentPrices = (Array.isArray(it.componentPrices) ? it.componentPrices as Record<string, unknown>[] : []).map(p => ({ startNumber: p.startNumber, productPrice: p.productPrice }))
              list.push(o)
            }
            if (items.length < 100) break
            await new Promise(r => setTimeout(r, 250)) // den Server nicht bedrängen
          }
        }
        if (list.length < 50) throw new Error('JLCPCB liefert das Sortiment gerade nicht')
        return new TextEncoder().encode(JSON.stringify({ built: new Date().toISOString(), data: { componentPageInfo: { list, total: list.length } } }))
      }
      const b = await cached(file, q('refresh') === '1' ? 0 : WEEK, b => !!parsed(b)?.data, () => load().catch(e => { why = (e as Error).message; throw e }))
      // alter Stand, weil der Abruf nicht ging: dazusagen, sonst sieht er aus wie der neue
      if (why) try { return json({ ...JSON.parse(text(b)) as object, stale: why }) } catch { /* unlesbar: unverändert weiterreichen */ }
      return { status: 200, type: 'application/json', body: b }
    }
    if (u.pathname === '/jlc/parts') {
      // Preise und JLC-Klasse vieler Teile auf einmal (Stückliste): eine Anfrage der Oberfläche statt einer je Teil.
      // JLCPCB kennt keine Sammelabfrage – hier wird Nummer für Nummer gefragt, nacheinander mit Pause, und jede Antwort
      // eine Woche zwischengespeichert. Eine Nummer, die JLCPCB nicht führt, kommt nicht in den Zwischenspeicher.
      // stale nennt je Nummer den Tag des Stands, wenn JLCPCB nicht geantwortet hat und darum eine abgelaufene Antwort gilt.
      const codes = [...new Set(q('codes').split(',').map(c => c.trim().toUpperCase()).filter(c => /^C\d{1,12}$/.test(c)))]
      if (!codes.length) return fail('Keine gültige LCSC-Nummer', 400)
      if (codes.length > JLC_PARTS_MAX) return fail(`Höchstens ${JLC_PARTS_MAX} Nummern je Anfrage`, 400)
      const list: Record<string, unknown>[] = [], missing: string[] = [], failed: string[] = [], stale: Record<string, string> = {}
      // kept=1: nur was schon auf der Platte liegt, egal wie alt und ohne Anfrage nach außen (Nennwerte veralten nicht). Der MCP-Server legt im eigenen Datenordner ab.
      if (q('kept') === '1') {
        for (const code of codes) { const o = [ctx.libDir, homeDir()].map(d => readJson<Record<string, unknown>>(join(d, 'online', 'jlc-parts', code + '.json'))).find(o => String(o?.componentCode ?? '').toUpperCase() === code); if (o) list.push(o); else missing.push(code) }
        return json({ data: { componentPageInfo: { list, total: list.length } }, missing, failed })
      }
      let asked = false
      for (const code of codes) {
        const file = join(ctx.libDir, 'online', 'jlc-parts', code + '.json')
        try {
          const { data, stale: from } = await cachedAt(file, q('fresh') === '1' ? WEEK / 7 : WEEK, b => String(parsed(b)?.componentCode ?? '').toUpperCase() === code, async () => {
            assertOnline()
            if (asked) await new Promise(r => setTimeout(r, 250)) // den Server nicht bedrängen
            asked = true
            const raw = await get(JLC_SEARCH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword: code, currentPage: 1, pageSize: 10 }) })
            const items = (JSON.parse(text(raw)) as { data?: { componentPageInfo?: { list?: Record<string, unknown>[] } } }).data?.componentPageInfo?.list
            if (!Array.isArray(items)) throw new Error('JLCPCB antwortet unerwartet')
            const it = items.find(i => String(i.componentCode ?? '').toUpperCase() === code)
            if (!it) throw new NotListed(`JLCPCB führt ${code} nicht`)
            const o: Record<string, unknown> = {}
            for (const k of JLC_KEEP) if (it[k] !== undefined && it[k] !== null && it[k] !== '') o[k] = it[k]
            o.componentPrices = (Array.isArray(it.componentPrices) ? it.componentPrices as Record<string, unknown>[] : []).map(p => ({ startNumber: p.startNumber, productPrice: p.productPrice }))
            return new TextEncoder().encode(JSON.stringify(o))
          })
          list.push(JSON.parse(text(data)) as Record<string, unknown>)
          if (from) stale[code] = from.toISOString().slice(0, 10)
        } catch (e) { (e instanceof NotListed ? missing : failed).push(code) }
      }
      return json({ data: { componentPageInfo: { list, total: list.length } }, missing, failed, ...(isOffline(ctx.settingsFile) ? { offline: true } : {}), ...(Object.keys(stale).length ? { stale } : {}) })
    }
    if (u.pathname === '/part') {
      if (!/^C\d{1,12}$/.test(q('code'))) return fail('Ungültige LCSC-Nummer', 400)
      return json(await partData(ctx, q('code')))
    }
    if (u.pathname === '/model') {
      const id = q('uuid')
      if (!/^[0-9a-f]{32}$/i.test(id)) return fail('Ungültige Modellkennung', 400)
      // 404 ist eine Auskunft (Nummer steht in der Bauform, die Datei gibt es nicht mehr), kein Ausfall: nicht immer wieder fragen
      let gone = false
      const b = await cached(join(ctx.libDir, 'online', 'models', id + '.step'), Infinity, isStep, async () => {
        const d = await easyedaGet('https://modules.easyeda.com/qAxj6KHrDKw4blvCG8QJPs7Y/' + id, { headers: { Accept: '*/*' } }).catch(e => { gone = / 404$/.test((e as Error).message); throw e })
        if (!isStep(d)) throw new Error('Die Quelle liefert keine STEP-Datei')
        return d
      }).catch(e => { if (gone) return null; throw e })
      return b ? { status: 200, type: 'application/octet-stream', body: b } : fail('EasyEDA hat zu diesem 3D-Modell keine Datei', 404)
    }
    if (u.pathname === '/pdf') {
      // Vorschau: nichts wird auf der Platte abgelegt. Liegt das Datenblatt schon in der Bibliothek, kommt es von dort.
      const code = q('code')
      let url = q('url')
      if (code) {
        if (!/^C\d{1,12}$/.test(code)) return fail('Ungültige LCSC-Nummer', 400)
        try { const b = await readFile(join(ctx.libDir, 'datasheets', code + '.pdf')); if (isPdf(b)) return { status: 200, type: 'application/pdf', body: b } } catch { /* noch nicht gespeichert */ }
        url = ((await partData(ctx, code)).lcsc as { pdfUrl?: string } | null)?.pdfUrl ?? ''
        if (!url) return fail('Für dieses Bauteil ist kein Datenblatt hinterlegt', 404)
      }
      let b = previews.get(url)
      if (!b) {
        b = await loadPdf(ctx, url, { accept: 'application/pdf,*/*' })
        if (!isPdf(b)) return fail('Unter dieser Adresse liegt kein PDF, sondern eine Webseite. Bitte im Browser öffnen.', 415)
        keepPreview(url, b)
      }
      return { status: 200, type: 'application/pdf', body: b }
    }
    if (u.pathname === '/datasheet') return { status: 200, type: 'application/pdf', body: await readFile(await datasheetFile(ctx, q('code'))) }
    if (u.pathname === '/digikey') {
      const kw = q('q').trim().slice(0, 120)
      if (kw.length < 2) return fail('Suchbegriff zu kurz', 400)
      assertOnline()
      const { id, token } = await digikeyToken(ctx)
      const r = await fetch('https://api.digikey.com/products/v4/search/keyword', {
        method: 'POST', signal: AbortSignal.timeout(45000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + token, 'X-DIGIKEY-Client-Id': id, 'X-DIGIKEY-Locale-Site': 'DE', 'X-DIGIKEY-Locale-Language': 'de', 'X-DIGIKEY-Locale-Currency': 'EUR' },
        body: JSON.stringify({ Keywords: kw, Limit: 40, Offset: 0 })
      })
      if (!r.ok) return fail(r.status === 429 ? 'DigiKey: Tageslimit der Abfragen erreicht' : `DigiKey antwortet mit ${r.status}`)
      return { status: 200, type: 'application/json', body: await readCapped(r, ANSWER_MAX, 'Die Antwort von DigiKey') }
    }
    if (u.pathname === '/kicadmatch' && method === 'POST') {
      // Bauteile ohne 3D-Modell: passende KiCad-Bauform über die Pads suchen (offline, Bibliotheksordner)
      if (!existsSync(join(ctx.libDir, 'index', 'footprints.json'))) return json({ hits: {}, noLibrary: true })
      const items = input<{ items?: MatchItem[] }>().items ?? []
      if (items.length > 2000) return fail('Zu viele Bauteile auf einmal', 400)
      return json({ hits: await matchKicad(ctx.libDir, items) })
    }
    // Datenblätter der ganzen Platine; erst bei Bedarf geladen, denn der Lader fragt seinerseits hier nach dem Katalog
    if (u.pathname.startsWith('/sheets/')) return (await import('./sheetRoutes')).answerSheets(method, u, body, ctx)
    if (u.pathname === '/route/status') return json(await routerStatus(ctx))
    if (u.pathname === '/route/run' && method === 'POST') {
      const b = input<{ dsn?: string; passes?: number }>()
      if (!b.dsn || !b.dsn.startsWith('(pcb')) return fail('Keine Platine übergeben', 400)
      const st = await routerStatus(ctx)
      if (!st.ready) return fail(st.hint, 409)
      const dir = await mkdtemp(join(tmpdir(), 'boardlab-route-')), t0 = Date.now()
      try {
        const inFile = join(dir, 'platine.dsn'), outFile = join(dir, 'platine.ses')
        await writeFile(inFile, b.dsn)
        const passes = String(Math.max(1, Math.min(200, Math.round(b.passes ?? 20))))
        const args = ['-de', inFile, '-do', outFile, '-mp', passes]
        const log = await run(st.kind === 'jar' ? st.java : st.path, st.kind === 'jar' ? ['-jar', st.path, ...args] : args, 20 * 60 * 1000)
        let ses: string
        try { ses = await readFile(outFile, 'utf8') } catch { return fail('Freerouting hat kein Ergebnis geschrieben. Letzte Ausgabe: ' + (log.slice(-400) || '(keine)')) }
        return json({ ses, seconds: Math.round((Date.now() - t0) / 1000), log: log.slice(-2000) })
      } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined) }
    }
    if (u.pathname.startsWith('/user/')) {
      // Eigene Bauteile: Beschreibungen (Pin-Tabelle bzw. Maße) als JSON im Bibliotheksordner unter „eigene"
      const dirOf = (kind: string) => join(ctx.libDir, 'eigene', kind === 'sym' ? 'symbole' : 'footprints')
      const okName = (n: unknown): n is string => typeof n === 'string' && /^[\p{L}\p{M}\p{N}_ .,+()-]{1,60}$/u.test(n) && !n.startsWith('.')
      const okKind = (k: unknown): k is 'sym' | 'fp' => k === 'sym' || k === 'fp'
      const list = async (kind: 'sym' | 'fp') => {
        const out: unknown[] = []
        let names: string[] = []
        try { names = (await readdir(dirOf(kind))).filter(f => f.endsWith('.json')).sort((x, y) => x.localeCompare(y, 'de', { numeric: true })) } catch { /* noch nichts gespeichert */ }
        for (const f of names) try { out.push(JSON.parse(await readFile(join(dirOf(kind), f), 'utf8'))) } catch { /* unlesbare Datei überspringen */ }
        return out
      }
      if (u.pathname === '/user/list') return json({ symbols: await list('sym'), footprints: await list('fp') })
      if (u.pathname === '/user/save' && method === 'POST') {
        const b = input<{ kind?: string; from?: unknown; spec?: { name?: string } }>()
        if (!okKind(b.kind) || !b.spec || !okName(b.spec.name)) return fail('Name fehlt oder enthält unzulässige Zeichen (erlaubt: Buchstaben, Ziffern, Leerzeichen, . , + - _ und Klammern).', 400)
        await saveUserPart(dirOf(b.kind), b.spec as { name: string }, okName(b.from) ? b.from : undefined)
        return json({ ok: true })
      }
      if (u.pathname === '/user/delete' && method === 'POST') {
        const b = input<{ kind?: string; name?: string }>()
        if (!okKind(b.kind) || !okName(b.name)) return fail('Ungültiger Name', 400)
        await deleteUserPart(dirOf(b.kind), b.name)
        return json({ ok: true })
      }
      return fail('Unbekannte Anfrage', 404)
    }
    return fail('Unbekannte Anfrage', 404)
  } catch (e) { return fail((e as Error).message, (e as { status?: number }).status) }
}
