// Zugriff auf Online-Bauteilquellen (JLCPCB/LCSC, EasyEDA, DigiKey). Läuft nur in Node: im Hauptprozess der
// Desktop-Anwendung und im Entwicklungsserver – der Browser-Teil darf diese Server wegen CORS nicht direkt fragen.
// Antworten werden im Bibliotheksordner zwischengespeichert (online/, datasheets/), damit einmal angesehene
// Bauteile auch ohne Netz verfügbar bleiben und die Server nicht unnötig belastet werden.
//
// Wichtig: Die Zugänge zu JLCPCB, LCSC und EasyEDA sind keine dokumentierten, zugesicherten Schnittstellen.
// Sie können sich ohne Ankündigung ändern. Gesendet werden ausschließlich Suchbegriffe und Bauteilnummern.
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { JLC_PARTS_MAX } from '../core/export/bomPrice'
import { matchKicad, type MatchItem } from './fpMatch'
import { existsSync } from 'node:fs'

export interface ExtCtx { libDir: string; settingsFile: string }
/** Einstellungen (DigiKey-Zugang) liegen im Benutzerprofil, nicht im Bibliotheksordner. */
export const defaultSettingsFile = () => join(process.env.APPDATA ?? homedir(), 'BoardLab', 'settings.json')
export interface ExtResponse { status: number; type: string; body: Uint8Array | string }

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
const HEAD = { 'User-Agent': UA, Accept: 'application/json' }
const JLC_SEARCH = 'https://jlcpcb.com/api/overseas-pcb-order/v1/shoppingCart/smtGood/selectSmtComponentList/v2'
const json = (o: unknown, status = 200): ExtResponse => ({ status, type: 'application/json', body: JSON.stringify(o) })
const fail = (message: string, status = 502): ExtResponse => json({ error: message }, status)
const WEEK = 7 * 24 * 3600 * 1000
/** Felder einer JLC-Teilezeile, die im Zwischenspeicher bleiben (Sortiment und Einzelabfrage) */
const JLC_KEEP = ['componentCode', 'componentModelEn', 'componentBrandEn', 'describe', 'erpComponentName', 'componentSpecificationEn', 'componentTypeEn', 'stockCount', 'componentLibraryType', 'preferredComponentFlag', 'dataManualUrl', 'minImage', 'lcscGoodsUrl', 'firstSortName', 'secondSortName']

async function cached(file: string, maxAge: number, get: () => Promise<Uint8Array>): Promise<Uint8Array> {
  try { const s = await stat(file); if (Date.now() - s.mtimeMs < maxAge) return await readFile(file) } catch { /* nicht vorhanden */ }
  let data: Uint8Array
  try { data = await get() } catch (e) {
    // Netz weg oder Quelle geändert: ein alter Stand ist besser als keiner
    try { return await readFile(file) } catch { throw e }
  }
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, data)
  return data
}
async function get(url: string, init?: RequestInit): Promise<Uint8Array> {
  const r = await fetch(url, { ...init, headers: { ...HEAD, ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(45000) })
  if (!r.ok) throw new Error(`${new URL(url).host} antwortet mit ${r.status}`)
  return new Uint8Array(await r.arrayBuffer())
}
const text = (b: Uint8Array) => new TextDecoder().decode(b)

interface Settings { freeroutingPath?: string; digikeyId?: string; digikeySecret?: string; digikeyToken?: string; digikeyExpires?: number }
const readSettings = async (ctx: ExtCtx): Promise<Settings> => { try { return JSON.parse(await readFile(ctx.settingsFile, 'utf8')) as Settings } catch { return {} } }
const writeSettings = async (ctx: ExtCtx, s: Settings) => { await mkdir(dirname(ctx.settingsFile), { recursive: true }); await writeFile(ctx.settingsFile, JSON.stringify(s, null, 2)) }

/** Antwort von /ext/part: Rohdaten von LCSC und EasyEDA (null = die Quelle führt das Teil nicht). */
export interface PartData {
  lcsc: unknown
  easyeda: unknown
  /** LCSC und EasyEDA haben geantwortet und führen die Nummer beide ausdrücklich nicht (Tippfehler, nie vergeben) */
  unknown?: true
  /** EasyEDA hat ausdrücklich geantwortet, dass es das Teil nicht führt (sonst heißt easyeda = null: keine Antwort) */
  easyedaNone?: true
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
// gleichzeitig mit kurzem Abstand; nach einer Sperre eine Weile gar nicht fragen, statt sie zu verlängern.
let eeActive = 0, eeLast = 0, eeBlockedUntil = 0
const eeQueue: (() => void)[] = []
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** Abfrage bei easyeda.com mit Drossel; wirft bei Sperre sofort (Aufrufer versucht es später wieder). */
export async function easyedaGet(url: string, init?: RequestInit): Promise<Uint8Array> {
  if (Date.now() < eeBlockedUntil) throw new Error('EasyEDA bremst gerade (zu viele Abfragen) – später erneut')
  if (eeActive >= 2) await new Promise<void>(r => eeQueue.push(r))
  eeActive++
  try {
    const wait = eeLast + 350 - Date.now(); if (wait > 0) await sleep(wait)
    eeLast = Date.now()
    try { return await get(url, init) } catch (e) {
      if (/antwortet mit (403|429)/.test((e as Error).message)) eeBlockedUntil = Date.now() + 90_000
      throw e
    }
  } finally { eeActive--; eeQueue.shift()?.() }
}
/** Sperrt EasyEDA gerade? (für Tests und die Anzeige) */
export const easyedaBlocked = () => Date.now() < eeBlockedUntil
export const resetEasyedaThrottle = () => { eeBlockedUntil = 0; eeLast = 0 }

async function partData(ctx: ExtCtx, code: string): Promise<PartData> {
  // Eine unbekannte Nummer kommt nicht in den Zwischenspeicher: ein neu gelistetes Teil soll beim nächsten Abruf
  // ankommen. Und sie gilt auch dann, wenn noch ein alter Stand auf der Platte liegt – das ist eine Auskunft, kein Ausfall.
  // Hat nur EasyEDA nicht geantwortet (Netz, Drossel), wird das Ergebnis nicht gespeichert – sonst gälte das Teil eine
  // Woche lang als „ohne Footprint und 3D-Modell". Ältere Speicherstände ohne diese Unterscheidung werden nachgefragt.
  const file = join(ctx.libDir, 'online', 'parts', code + '.json')
  let old: PartData | null = null, fresh = false
  try {
    const st = await stat(file)
    old = JSON.parse(text(await readFile(file))) as PartData
    fresh = Date.now() - st.mtimeMs < WEEK
    if (fresh && (old.easyeda || old.easyedaNone)) return old
  } catch { /* nicht vorhanden */ }
  const [l, e] = await Promise.allSettled([
    // frischer LCSC-Stand, nur EasyEDA fehlte: LCSC nicht erneut fragen
    fresh && old?.lcsc ? Promise.resolve(JSON.stringify({ ok: true, result: old.lcsc })) : get('https://wmsc.lcsc.com/ftps/wm/product/detail?productCode=' + code),
    easyedaGet(`https://easyeda.com/api/products/${code}/components?version=6.4.19.5`)
  ])
  let d: PartData
  try { d = partAnswer(code, l, e) } catch (err) { if (old) return old; throw err }
  if (d.unknown) return d
  if (d.easyeda || d.easyedaNone) { await mkdir(dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(d)) }
  return d
}

// ---------- Autorouter (Freerouting) ----------
export interface RouterStatus { ready: boolean; kind: 'jar' | 'exe' | ''; path: string; java: string; toolsDir: string; hint: string }
const exists = async (p: string) => { try { await stat(p); return true } catch { return false } }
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
  const toolsDir = join(ctx.libDir, 'tools'), set = (await readSettings(ctx)).freeroutingPath ?? ''
  const cand: string[] = []
  if (set) cand.push(set)
  try { for (const f of (await readdir(toolsDir)).sort().reverse()) if (/^freerouting.*[.](jar|exe)$/i.test(f)) cand.push(join(toolsDir, f)) } catch { /* Ordner fehlt */ }
  for (const base of [process.env.ProgramFiles, process.env.LOCALAPPDATA, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')]) if (base) for (const n of ['freerouting', 'Freerouting']) cand.push(join(base, n, 'freerouting.exe'))
  let path = ''
  for (const c of cand) if (await exists(c)) { path = c; break }
  const kind = !path ? '' : /[.]jar$/i.test(path) ? 'jar' as const : 'exe' as const
  let java = ''
  if (kind === 'jar') {
    const home = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : ''
    if (home && await exists(home)) java = home
    else {
      // java nur über absolute Suchpfad-Einträge – nie aus dem aktuellen Ordner (fremde java.exe neben einem Projekt)
      const exe = process.platform === 'win32' ? 'java.exe' : 'java'
      for (const d of (process.env.PATH ?? '').split(delimiter).map(x => x.trim().replace(/^"|"$/g, '')).filter(x => x && isAbsolute(x))) {
        if (await exists(join(d, exe))) { java = join(d, exe); break }
      }
    }
  }
  const ready = kind === 'exe' || (kind === 'jar' && !!java)
  const hint = ready ? '' : kind === 'jar' ? 'Freerouting ist da, aber Java fehlt. Freerouting 2 braucht Java 21 oder neuer (z. B. Eclipse Temurin).'
    : 'Freerouting ist nicht eingerichtet. Die Datei freerouting-….jar von github.com/freerouting/freerouting (Releases) nach ' + toolsDir + ' legen oder ihren Pfad eintragen.'
  return { ready, kind, path, java, toolsDir, hint }
}

/** Zuletzt in der Vorschau angesehene Datenblätter – nur im Arbeitsspeicher, damit erneutes Öffnen nichts neu lädt. */
const previews = new Map<string, Uint8Array>()

/** Lädt das Datenblatt einmal in den Bibliotheksordner und gibt den Dateipfad zurück. */
export async function datasheetFile(ctx: ExtCtx, code: string): Promise<string> {
  if (!/^C\d{1,12}$/.test(code)) throw new Error('Ungültige LCSC-Nummer')
  const file = join(ctx.libDir, 'datasheets', code + '.pdf')
  await cached(file, Infinity, async () => {
    const url = ((await partData(ctx, code)).lcsc as { pdfUrl?: string } | null)?.pdfUrl
    if (!url || !/^https:\/\/[a-z0-9.-]*lcsc\.com\//i.test(url)) throw new Error('Für dieses Bauteil ist kein Datenblatt hinterlegt')
    const b = await get(url, { headers: { Accept: 'application/pdf' } })
    if (text(b.subarray(0, 5)) !== '%PDF-') throw new Error('Die Quelle liefert kein PDF')
    return b
  })
  return file
}

async function digikeyToken(ctx: ExtCtx): Promise<{ id: string; token: string }> {
  const s = await readSettings(ctx)
  if (!s.digikeyId || !s.digikeySecret) throw new Error('DigiKey ist noch nicht eingerichtet')
  if (s.digikeyToken && s.digikeyExpires && s.digikeyExpires > Date.now() + 30000) return { id: s.digikeyId, token: s.digikeyToken }
  const r = await fetch('https://api.digikey.com/v1/oauth2/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ client_id: s.digikeyId, client_secret: s.digikeySecret, grant_type: 'client_credentials' })
  })
  if (!r.ok) throw new Error(r.status === 401 ? 'DigiKey lehnt Client-ID oder Client-Secret ab' : `DigiKey-Anmeldung fehlgeschlagen (${r.status})`)
  const t = await r.json() as { access_token: string; expires_in: number }
  await writeSettings(ctx, { ...s, digikeyToken: t.access_token, digikeyExpires: Date.now() + t.expires_in * 1000 })
  return { id: s.digikeyId, token: t.access_token }
}

/** Behandelt eine Anfrage an /ext/… – route ist der Pfad hinter /ext samt Abfrageteil. */
export async function handleExt(method: string, route: string, body: string, ctx: ExtCtx): Promise<ExtResponse> {
  const u = new URL(route, 'http://x')
  const q = (k: string) => u.searchParams.get(k) ?? ''
  try {
    if (u.pathname === '/status') { const s = await readSettings(ctx); return json({ digikey: !!(s.digikeyId && s.digikeySecret) }) }
    if (u.pathname === '/settings' && method === 'POST') {
      const b = JSON.parse(body) as { digikeyId?: string; digikeySecret?: string; freeroutingPath?: string }
      if (b.freeroutingPath !== undefined) {
        const p = b.freeroutingPath.trim().replace(/^"|"$/g, ''), old = await readSettings(ctx)
        if (p && !/[.](jar|exe)$/i.test(p)) return fail('Erwartet wird die Datei freerouting….jar oder freerouting.exe.', 400)
        if (p) try { await stat(p) } catch { return fail('Diese Datei gibt es nicht: ' + p, 400) }
        const { freeroutingPath: _old, ...rest } = old
        await writeSettings(ctx, p ? { ...rest, freeroutingPath: p } : rest)
        return json(await routerStatus(ctx))
      }
      const id = (b.digikeyId ?? '').trim(), secret = (b.digikeySecret ?? '').trim()
      {
        // nur die DigiKey-Felder ersetzen – alles andere (Bibliotheksordner, Freerouting …) bleibt stehen
        const { digikeyId: _i, digikeySecret: _s, digikeyToken: _t, digikeyExpires: _e, ...rest } = await readSettings(ctx)
        await writeSettings(ctx, { ...rest, ...(id && secret ? { digikeyId: id, digikeySecret: secret } : {}) })
      }
      if (id && secret) await digikeyToken(ctx) // sofort prüfen, damit ein Tippfehler gleich auffällt
      return json({ digikey: !!(id && secret) })
    }
    if (u.pathname === '/search') {
      const kw = q('q').trim().slice(0, 120)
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
      if (q('refresh') === '1') await rm(file, { force: true })
      const b = await cached(file, WEEK, async () => {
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
      })
      return { status: 200, type: 'application/json', body: b }
    }
    if (u.pathname === '/jlc/parts') {
      // Preise und JLC-Klasse vieler Teile auf einmal (Stückliste): eine Anfrage der Oberfläche statt einer je Teil.
      // JLCPCB kennt keine Sammelabfrage – hier wird Nummer für Nummer gefragt, nacheinander mit Pause, und jede Antwort
      // eine Woche zwischengespeichert. Eine Nummer, die JLCPCB nicht führt, kommt nicht in den Zwischenspeicher.
      const codes = [...new Set(q('codes').split(',').map(c => c.trim().toUpperCase()).filter(c => /^C\d{1,12}$/.test(c)))]
      if (!codes.length) return fail('Keine gültige LCSC-Nummer', 400)
      if (codes.length > JLC_PARTS_MAX) return fail(`Höchstens ${JLC_PARTS_MAX} Nummern je Anfrage`, 400)
      const list: Record<string, unknown>[] = [], missing: string[] = [], failed: string[] = []
      let asked = false
      for (const code of codes) {
        const file = join(ctx.libDir, 'online', 'jlc-parts', code + '.json')
        let none = false
        try {
          const b = await cached(file, WEEK, async () => {
            if (asked) await new Promise(r => setTimeout(r, 250)) // den Server nicht bedrängen
            asked = true
            const raw = await get(JLC_SEARCH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword: code, currentPage: 1, pageSize: 10 }) })
            const items = (JSON.parse(text(raw)) as { data?: { componentPageInfo?: { list?: Record<string, unknown>[] } } }).data?.componentPageInfo?.list
            if (!Array.isArray(items)) throw new Error('JLCPCB antwortet unerwartet')
            const it = items.find(i => String(i.componentCode ?? '').toUpperCase() === code)
            if (!it) { none = true; throw new Error(`JLCPCB führt ${code} nicht`) }
            const o: Record<string, unknown> = {}
            for (const k of JLC_KEEP) if (it[k] !== undefined && it[k] !== null && it[k] !== '') o[k] = it[k]
            o.componentPrices = (Array.isArray(it.componentPrices) ? it.componentPrices as Record<string, unknown>[] : []).map(p => ({ startNumber: p.startNumber, productPrice: p.productPrice }))
            return new TextEncoder().encode(JSON.stringify(o))
          })
          list.push(JSON.parse(text(b)) as Record<string, unknown>)
        } catch { (none ? missing : failed).push(code) }
      }
      return json({ data: { componentPageInfo: { list, total: list.length } }, missing, failed })
    }
    if (u.pathname === '/part') {
      if (!/^C\d{1,12}$/.test(q('code'))) return fail('Ungültige LCSC-Nummer', 400)
      return json(await partData(ctx, q('code')))
    }
    if (u.pathname === '/model') {
      const id = q('uuid')
      if (!/^[0-9a-f]{32}$/i.test(id)) return fail('Ungültige Modellkennung', 400)
      const b = await cached(join(ctx.libDir, 'online', 'models', id + '.step'), Infinity, async () => {
        const d = await easyedaGet('https://modules.easyeda.com/qAxj6KHrDKw4blvCG8QJPs7Y/' + id, { headers: { Accept: '*/*' } })
        if (!text(d.subarray(0, 12)).startsWith('ISO-10303')) throw new Error('Die Quelle liefert keine STEP-Datei')
        return d
      })
      return { status: 200, type: 'application/octet-stream', body: b }
    }
    if (u.pathname === '/pdf') {
      // Vorschau: nichts wird auf der Platte abgelegt. Liegt das Datenblatt schon in der Bibliothek, kommt es von dort.
      const code = q('code')
      let url = q('url')
      if (code) {
        if (!/^C\d{1,12}$/.test(code)) return fail('Ungültige LCSC-Nummer', 400)
        try { return { status: 200, type: 'application/pdf', body: await readFile(join(ctx.libDir, 'datasheets', code + '.pdf')) } } catch { /* noch nicht gespeichert */ }
        url = ((await partData(ctx, code)).lcsc as { pdfUrl?: string } | null)?.pdfUrl ?? ''
        if (!url) return fail('Für dieses Bauteil ist kein Datenblatt hinterlegt', 404)
      }
      if (!/^https?:\/\/[^\s/]+\.[^\s/]+\//i.test(url)) return fail('Keine gültige Datenblatt-Adresse', 400)
      let b = previews.get(url)
      if (!b) {
        b = await get(url, { headers: { Accept: 'application/pdf,*/*' } })
        if (text(b.subarray(0, 5)) !== '%PDF-') return fail('Unter dieser Adresse liegt kein PDF, sondern eine Webseite. Bitte im Browser öffnen.', 415)
        previews.set(url, b)
        if (previews.size > 8) previews.delete(previews.keys().next().value as string)
      }
      return { status: 200, type: 'application/pdf', body: b }
    }
    if (u.pathname === '/datasheet') return { status: 200, type: 'application/pdf', body: await readFile(await datasheetFile(ctx, q('code'))) }
    if (u.pathname === '/digikey') {
      const kw = q('q').trim().slice(0, 120)
      if (kw.length < 2) return fail('Suchbegriff zu kurz', 400)
      const { id, token } = await digikeyToken(ctx)
      const r = await fetch('https://api.digikey.com/products/v4/search/keyword', {
        method: 'POST', signal: AbortSignal.timeout(45000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + token, 'X-DIGIKEY-Client-Id': id, 'X-DIGIKEY-Locale-Site': 'DE', 'X-DIGIKEY-Locale-Language': 'de', 'X-DIGIKEY-Locale-Currency': 'EUR' },
        body: JSON.stringify({ Keywords: kw, Limit: 40, Offset: 0 })
      })
      if (!r.ok) return fail(r.status === 429 ? 'DigiKey: Tageslimit der Abfragen erreicht' : `DigiKey antwortet mit ${r.status}`)
      return { status: 200, type: 'application/json', body: new Uint8Array(await r.arrayBuffer()) }
    }
    if (u.pathname === '/kicadmatch' && method === 'POST') {
      // Bauteile ohne 3D-Modell: passende KiCad-Bauform über die Pads suchen (offline, Bibliotheksordner)
      if (!existsSync(join(ctx.libDir, 'index', 'footprints.json'))) return json({ hits: {}, noLibrary: true })
      const items = (JSON.parse(body) as { items?: MatchItem[] }).items ?? []
      if (items.length > 2000) return fail('Zu viele Bauteile auf einmal', 400)
      return json({ hits: await matchKicad(ctx.libDir, items) })
    }
    if (u.pathname === '/route/status') return json(await routerStatus(ctx))
    if (u.pathname === '/route/run' && method === 'POST') {
      const b = JSON.parse(body) as { dsn?: string; passes?: number }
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
      const okName = (n: unknown): n is string => typeof n === 'string' && /^[\w .+()-]{1,60}$/.test(n) && !n.startsWith('.')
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
        const b = JSON.parse(body) as { kind?: string; spec?: { name?: string } }
        if (!okKind(b.kind) || !b.spec || !okName(b.spec.name)) return fail('Name fehlt oder enthält unzulässige Zeichen (erlaubt: Buchstaben, Ziffern, Leerzeichen, . + - _ und Klammern).', 400)
        await mkdir(dirOf(b.kind), { recursive: true })
        await writeFile(join(dirOf(b.kind), b.spec.name + '.json'), JSON.stringify(b.spec, null, 1))
        return json({ ok: true })
      }
      if (u.pathname === '/user/delete' && method === 'POST') {
        const b = JSON.parse(body) as { kind?: string; name?: string }
        if (!okKind(b.kind) || !okName(b.name)) return fail('Ungültiger Name', 400)
        await rm(join(dirOf(b.kind), b.name + '.json'), { force: true })
        return json({ ok: true })
      }
      return fail('Unbekannte Anfrage', 404)
    }
    return fail('Unbekannte Anfrage', 404)
  } catch (e) { return fail((e as Error).message) }
}
