// Woher ein Footprint kommt, entscheidet sein Kürzel: „Bibliothek:Name" (KiCad), „LCSC:C1234" (EasyEDA) oder „Eigene:Name".
import type { Footprint } from '@core/model'
import { baseOf, fpPath, joinChain, parseKicadFootprint, parseKicadSymbols, symPath, type LibSymbol } from '@core/library/kicadLib'
import { parseEasyeda, parseLcscPart, type EasyedaPart, type OnlinePart } from '@core/library/online'
import { boxSymbol, easyedaSymbol, type SymSpec } from '@core/library/symgen'
import { genFootprint, type FpSpec } from '@core/library/fpgen'

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let r: Response
  try { r = await fetch(url, init) } catch { throw new Error('Keine Verbindung zum Online-Zugriff.') }
  const j = await r.json().catch(() => null) as (T & { error?: string }) | null
  if (!r.ok || !j) throw new Error(j?.error ?? `Anfrage fehlgeschlagen (${r.status})`)
  return j
}

/** Auftrag mit Daten. Die Kopfzeile gehört dazu: Ohne sie weist der Online-Zugriff die Anfrage ab (Schutz vor fremden Seiten). */
export const post = <T,>(url: string, body: unknown): Promise<T> => api<T>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** „Bibliothek:Name" am ersten Doppelpunkt teilen – im Namen selbst darf einer vorkommen */
export const splitId = (id: string): [lib: string, name: string] => { const i = id.indexOf(':'); return i < 0 ? ['', id] : [id.slice(0, i), id.slice(i + 1)] }
const libFile = (path: string) => fetch('/lib/' + path.split('/').map(encodeURIComponent).join('/')).catch(() => { throw new Error('Die Bauteilbibliothek ist gerade nicht erreichbar.') })

// ---------- Eigene Bauteile ----------
export interface UserLib { symbols: SymSpec[]; footprints: FpSpec[] }
let userCache: Promise<UserLib> | undefined
export const userLib = (fresh = false): Promise<UserLib> => {
  if (fresh) userCache = undefined
  return userCache ??= api<UserLib>('/ext/user/list').catch(e => { userCache = undefined; throw e })
}
/** from: bisheriger Name, wenn ein vorhandenes Bauteil geändert wird */
export async function saveUser(kind: 'sym' | 'fp', spec: SymSpec | FpSpec, from?: string): Promise<void> {
  await post('/ext/user/save', { kind, spec, ...(from ? { from } : {}) })
  userCache = undefined; if (kind === 'fp') for (const n of [spec.name, from]) if (n) forgetFp('Eigene:' + n)
}
export async function deleteUser(kind: 'sym' | 'fp', name: string): Promise<void> {
  await post('/ext/user/delete', { kind, name })
  userCache = undefined; if (kind === 'fp') forgetFp('Eigene:' + name)
}
export const userSymbol = (s: SymSpec): LibSymbol => boxSymbol(s)

// ---------- LCSC ----------
export interface LcscData { part: OnlinePart | null; ee: EasyedaPart; sym: LibSymbol | null; /** abgerufen (ms seit 1970) */ at: number }
const lcscCache = new Map<string, Promise<LcscData>>()
/** Katalogdaten, Footprint und Schaltsymbol zu einer LCSC-Nummer. Der Footprint trägt Nummer und Herstellerbezeichnung. */
export function lcscPart(code: string, /** ältere Antworten als so viele ms neu holen */ maxAge = Infinity): Promise<LcscData> {
  if (maxAge !== Infinity) { const was = lcscCache.get(code); if (was) return was.catch(() => null).then(d => { if (d && Date.now() - d.at <= maxAge) return d; if (lcscCache.get(code) === was) lcscCache.delete(code); return lcscPart(code) }) }
  let p = lcscCache.get(code)
  if (!p) {
    p = api<{ lcsc: unknown; easyeda: unknown; stand?: string }>('/ext/part?code=' + encodeURIComponent(code)).then(d => {
      const part = parseLcscPart(d.lcsc)
      // ältere Antwort, weil die Quelle gerade schweigt: kennzeichnen und beim nächsten Mal neu fragen
      if (d.stand) { lcscCache.delete(code); if (part) part.asOf = d.stand }
      const ee: EasyedaPart = d.easyeda ? parseEasyeda(d.easyeda) : { lf: null, model: null, pins: [], pkgName: '', notes: ['EasyEDA führt dieses Bauteil nicht – kein Footprint verfügbar.'] }
      const sym = d.easyeda ? easyedaSymbol(d.easyeda, code) : null
      if (ee.lf) ee.lf = { ...ee.lf, footprint: { ...ee.lf.footprint, value: part?.mpn || ee.lf.footprint.value, props: { ...ee.lf.footprint.props, LCSC: code, ...(part?.mpn ? { MPN: part.mpn } : {}), ...(part?.manufacturer ? { Manufacturer: part.manufacturer } : {}), FootprintId: 'LCSC:' + code } } }
      if (sym && part) { sym.props.Datasheet = part.datasheet; if (part.mpn) sym.props.Value = part.mpn; if (part.descr) sym.props.Description = part.descr }
      return { part, ee, sym, at: Date.now() }
    })
    p.catch(() => lcscCache.delete(code))
    lcscCache.set(code, p)
  }
  return p
}

// ---------- Symbol aus der KiCad-Bibliothek ----------
const symCache = new Map<string, Promise<LibSymbol>>()
/** Schaltsymbol „Bibliothek:Name" samt geerbter Zeichnung. */
export function loadSymbol(id: string): Promise<LibSymbol> {
  let p = symCache.get(id)
  if (!p) {
    const [lib, name] = splitId(id)
    const read = async (n: string): Promise<LibSymbol> => {
      let s: LibSymbol | undefined, status = 0
      for (const file of ['', '*']) {
        const r = await libFile(symPath({ lib, name: n, file }))
        if (r.status !== 404) status = r.status
        if (r.ok) try { s = parseKicadSymbols(await r.text()).find(x => x.name === n) } catch { /* andere Ablageform versuchen */ }
        if (s) break
      }
      if (!s) throw new Error(status >= 400 ? `Symbol ${lib}:${n} ließ sich nicht lesen (Fehler ${status}).` : `Symbol ${lib}:${n} fehlt in der Bibliothek`)
      return s
    }
    p = (async () => { const chain = [await read(name)]; for (let b = baseOf(chain, lib); b; b = baseOf(chain, lib)) chain.push(await read(b)); return joinChain(chain) })()
    p.catch(() => symCache.delete(id)); symCache.set(id, p)
  }
  return p
}

// ---------- Footprint zu einem Kürzel ----------
/** null nur, wenn es den Footprint sicher nicht gibt (404) – ein Aussetzer des Netzlaufwerks darf nicht bis zum Neustart „fehlt" heißen */
const fpCache = new Map<string, Footprint | null>()
/** Die Bibliothek unterscheidet Groß- und Kleinschreibung nicht (eine Datei je Name): „Buchse“ ersetzt auch „BUCHSE“ */
const forgetFp = (id: string) => { for (const k of [...fpCache.keys()]) if (k.toLowerCase() === id.toLowerCase()) fpCache.delete(k) }
/** Ein anderer Bibliotheksordner gilt: auch, was in der bisherigen fehlte, neu suchen */
export const dropLibraryCache = () => { symCache.clear(); fpCache.clear() }
export async function loadFootprint(id: string): Promise<Footprint | null> {
  if (fpCache.has(id)) return fpCache.get(id)!
  let fp: Footprint | null = null, gone = false
  const [lib, name] = splitId(id)
  if (lib && name) try {
    if (lib === 'LCSC') fp = (await lcscPart(name)).ee.lf?.footprint ?? null
    else if (lib === 'Eigene') { const s = (await userLib()).footprints.find(f => f.name === name); fp = s ? genFootprint(s) : null }
    else { const r = await libFile(fpPath(lib, name)); gone = r.status === 404; if (r.ok) fp = parseKicadFootprint(await r.text(), lib).footprint }
  } catch { /* nicht erreichbar */ }
  if (fp || gone) fpCache.set(id, fp)
  return fp
}
