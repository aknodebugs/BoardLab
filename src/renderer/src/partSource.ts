// Woher ein Footprint kommt, entscheidet sein Kürzel: „Bibliothek:Name" (KiCad), „LCSC:C1234" (EasyEDA) oder „Eigene:Name".
import type { Footprint } from '@core/model'
import { fpPath, mergeExtends, parseKicadFootprint, parseKicadSymbols, symPath, type LibSymbol } from '@core/library/kicadLib'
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

// ---------- Eigene Bauteile ----------
export interface UserLib { symbols: SymSpec[]; footprints: FpSpec[] }
let userCache: Promise<UserLib> | undefined
export const userLib = (fresh = false): Promise<UserLib> => {
  if (fresh) userCache = undefined
  return userCache ??= api<UserLib>('/ext/user/list').catch(e => { userCache = undefined; throw e })
}
export async function saveUser(kind: 'sym' | 'fp', spec: SymSpec | FpSpec): Promise<void> {
  await api('/ext/user/save', { method: 'POST', body: JSON.stringify({ kind, spec }) })
  userCache = undefined; if (kind === 'fp') fpCache.delete('Eigene:' + spec.name)
}
export async function deleteUser(kind: 'sym' | 'fp', name: string): Promise<void> {
  await api('/ext/user/delete', { method: 'POST', body: JSON.stringify({ kind, name }) })
  userCache = undefined; if (kind === 'fp') fpCache.delete('Eigene:' + name)
}
export const userSymbol = (s: SymSpec): LibSymbol => boxSymbol(s)

// ---------- LCSC ----------
export interface LcscData { part: OnlinePart | null; ee: EasyedaPart; sym: LibSymbol | null }
const lcscCache = new Map<string, Promise<LcscData>>()
/** Katalogdaten, Footprint und Schaltsymbol zu einer LCSC-Nummer. Der Footprint trägt Nummer und Herstellerbezeichnung. */
export function lcscPart(code: string): Promise<LcscData> {
  let p = lcscCache.get(code)
  if (!p) {
    p = api<{ lcsc: unknown; easyeda: unknown }>('/ext/part?code=' + code).then(d => {
      const part = parseLcscPart(d.lcsc)
      const ee: EasyedaPart = d.easyeda ? parseEasyeda(d.easyeda) : { lf: null, model: null, pins: [], pkgName: '', notes: ['EasyEDA führt dieses Bauteil nicht – kein Footprint verfügbar.'] }
      const sym = d.easyeda ? easyedaSymbol(d.easyeda, code) : null
      if (ee.lf) ee.lf = { ...ee.lf, footprint: { ...ee.lf.footprint, value: part?.mpn || ee.lf.footprint.value, props: { ...ee.lf.footprint.props, LCSC: code, ...(part?.mpn ? { MPN: part.mpn } : {}), ...(part?.manufacturer ? { Manufacturer: part.manufacturer } : {}), FootprintId: 'LCSC:' + code } } }
      if (sym && part) { sym.props.Datasheet = part.datasheet; if (part.mpn) sym.props.Value = part.mpn; if (part.descr) sym.props.Description = part.descr }
      return { part, ee, sym }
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
    const [lib, name] = id.split(':')
    const read = async (n: string): Promise<LibSymbol> => {
      let s: LibSymbol | undefined
      for (const file of ['', '*']) {
        const r = await fetch('/lib/' + symPath({ lib, name: n, file }).split('/').map(encodeURIComponent).join('/'))
        if (r.ok) try { s = parseKicadSymbols(await r.text()).find(x => x.name === n) } catch { /* andere Ablageform versuchen */ }
        if (s) break
      }
      if (!s) throw new Error('Symbol ' + lib + ':' + n + ' fehlt in der Bibliothek')
      return s.extends ? mergeExtends(s, await read(s.extends)) : s
    }
    p = read(name); p.catch(() => symCache.delete(id)); symCache.set(id, p)
  }
  return p
}

// ---------- Footprint zu einem Kürzel ----------
const fpCache = new Map<string, Footprint | null>()
export async function loadFootprint(id: string): Promise<Footprint | null> {
  if (fpCache.has(id)) return fpCache.get(id)!
  let fp: Footprint | null = null
  const cut = id.indexOf(':'), lib = id.slice(0, cut), name = id.slice(cut + 1)
  if (cut > 0 && name) try {
    if (lib === 'LCSC') fp = (await lcscPart(name)).ee.lf?.footprint ?? null
    else if (lib === 'Eigene') { const s = (await userLib()).footprints.find(f => f.name === name); fp = s ? genFootprint(s) : null }
    else { const r = await fetch('/lib/' + fpPath(lib, name).split('/').map(encodeURIComponent).join('/')); if (r.ok) fp = parseKicadFootprint(await r.text(), lib).footprint }
  } catch { /* nicht erreichbar */ }
  if (fp || (lib !== 'LCSC' && lib !== 'Eigene')) fpCache.set(id, fp)
  return fp
}
