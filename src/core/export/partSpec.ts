// Kenndaten eines Bauteils aus Beschreibungen, Werten und Gehäusenamen lesen (Ω, F, H, V, Baugröße, Dielektrikum …).
// Gemeinsame Grundlage für den JLC-Optimierer und den Abgleich „bestelltes Teil gegen Schaltplan" (orderedPart.ts).

import { plainWatts } from './passiveValues'

export type OptKind = 'R' | 'C' | 'Tantal' | 'L' | 'Ferrit' | 'teil'

export const num = (s: string) => parseFloat(s.replace(',', '.'))
export const SI: Record<string, number> = { '': 1, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 }
export const same = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-3 * Math.max(Math.abs(a), Math.abs(b))
const SIZES = '01005|0201|0402|0603|0805|1008|1206|1210|1806|1812|2010|2512'
/** Zoll-Baugröße (0402 … 2512) aus Gehäuse- oder Footprint-Namen („0603", „C0603", „R_0603_1608Metric"). */
export function sizeOf(text: string): string {
  return new RegExp(`(?:^|[^0-9])(${SIZES})(?![0-9])`).exec(text.split(':').pop() ?? text)?.[1] ?? ''
}
/** Tantal-Gehäuse: metrischer Code (3216, 3528, 6032, 7343 …) und Höhe in Zehntel-mm, soweit genannt. */
const TANT_CASE: Record<string, string> = { A: '3216', B: '3528', C: '6032', D: '7343', E: '7343', V: '7343' }
export function tantalCase(text: string): { code: string; h?: number } | undefined {
  const t = text.toUpperCase()
  const m = /(3216|3528|6032|7343|7360|2012|1608)(?:-(\d{2}))?/.exec(t)
  if (m) return { code: m[1], ...(m[2] ? { h: +m[2] } : {}) }
  const c = /CASE[-_ ]?([A-EV])(?![A-Z0-9])/.exec(t)
  return c ? { code: TANT_CASE[c[1]] } : undefined
}
/** Alle Zahlen mit Einheit unit (Ω, F, H, V, A, W) samt Vorsatz; at = gefolgt von „@" (Impedanz bei Frequenz). */
export function quantities(d: string, unit: string): { v: number; at: boolean }[] {
  const re = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*([pnuµμmkKMG]?)${unit}(?![A-Za-z])(\\s*@)?`, 'g')
  const out: { v: number; at: boolean }[] = []
  if (unit === 'W') d = plainWatts(d)
  for (const m of d.matchAll(re)) {
    // „±100ppm/℃" o. Ä. nicht als Wert lesen
    const before = d.slice(Math.max(0, (m.index ?? 0) - 1), m.index)
    if (before === '±' || before === '/') continue
    out.push({ v: num(m[1]) * SI[m[2]], at: !!m[3] })
  }
  return out
}
export const tolOf = (d: string): number | undefined => { const m = /±\s*(\d+(?:[.,]\d+)?)\s*%/.exec(d); return m ? num(m[1]) : undefined }
const DIEL = /(C0G|COG|NP0|X7R|X7S|X6S|X7T|X8R|X5R|Y5V|Z5U)/i
/** Rang des Dielektrikums: kleiner = besser. C0G ≥ X7R/X8R ≥ X7S/X6S/X7T ≥ X5R; Y5V/Z5U nie als Ersatz. */
export const DIEL_RANK: Record<string, number> = { C0G: 0, X8R: 1, X7R: 1, X7S: 2, X6S: 2, X7T: 2, X5R: 3, Y5V: 9, Z5U: 9 }
export const dielOf = (d: string): string | undefined => { const m = DIEL.exec(d)?.[1].toUpperCase(); return m === 'COG' || m === 'NP0' ? 'C0G' : m }
export const fmtNum = (v: number) => String(+v.toPrecision(3)).replace('.', ',')
export const fmtSi = (v: number, unit: string) => {
  const a = Math.abs(v)
  const [f, p] = a === 0 ? [1, ''] : a >= 1e6 ? [1e-6, 'M'] : a >= 1e3 ? [1e-3, 'k'] : a >= 1 ? [1, ''] : a >= 1e-3 ? [1e3, 'm'] : a >= 1e-6 ? [1e6, 'µ'] : a >= 1e-9 ? [1e9, 'n'] : [1e12, 'p']
  return `${fmtNum(v * f)} ${p}${unit}`
}

/** Teilenummer für den Vergleich: groß, ohne Leerzeichen, ohne Verpackungsangabe nach „," oder „#". */
export const normMpn = (s: string) => s.toUpperCase().replace(/\s+/g, '').split(/[,#(]/)[0]
/** Grundtyp: zusätzlich ohne übliche Verpackungs-/Bleifrei-Endungen (-TR, /TR, -T1, -7-F, -13-F, -LF, -PBF …). */
export const baseMpn = (s: string) => normMpn(s).replace(/([-/](TR|T1|T|RL|REEL|LF|PBF|G4|GE3|E3|HF))+$/, '').replace(/-(7|13)-F$/, '')
/** Gehäuse für den Vergleich: groß, nur Buchstaben und Ziffern; SOT-23 = SOT-23-3 = SOT-23-3L, Maßangaben in Klammern weg. */
export function pkgKey(s: string): string {
  let k = s.toUpperCase().replace(/\(.*?\)/g, '').replace(/[^A-Z0-9]/g, '')
  if (/^SOT23(3L?|3)?$/.test(k)) k = 'SOT23'
  return k.replace(/^(SOT\d+)3L$/, '$1')
}
/** Gehäuse aus dem Footprint-Namen (EasyEDA „SOT-23-6_L2.9-W1.6…" → „SOT-23-6", KiCad „SOT-23-6" bleibt). */
export const pkgFromFootprint = (fp: string) => (fp.split(':').pop() ?? fp).split('_')[0]

export const prefixOf = (ref: string) => (/^[A-Za-z]+/.exec(ref)?.[0] ?? '').toUpperCase()
export const CAT: Record<Exclude<OptKind, 'teil'>, RegExp> = {
  R: /Chip Resistor/i, C: /Multilayer Ceramic|MLCC/i, Tantal: /Tantalum/i, L: /^(?!.*Ferrite).*(Inductors \(SMD\)|Power Inductors|Molding Power Inductors)/i, Ferrit: /Ferrite Bead/i
}

export interface Spec { value?: number; size: string; tol?: number; power?: number; volts?: number; diel?: string; current?: number; currents: number; dcr?: number; esr?: number; tcase?: { code: string; h?: number } }

export function specOf(kind: OptKind, descr: string, pkg: string): Spec {
  const s: Spec = { size: sizeOf(pkg) || sizeOf(descr), currents: 0, tol: tolOf(descr) }
  const ohms = quantities(descr, 'Ω'), amps = quantities(descr, 'A')
  if (kind === 'R') { s.value = ohms[0]?.v; s.power = quantities(descr, 'W')[0]?.v }
  if (kind === 'C' || kind === 'Tantal') { s.value = quantities(descr, 'F')[0]?.v; s.volts = quantities(descr, 'V')[0]?.v; s.diel = dielOf(descr) }
  if (kind === 'Tantal') { s.tcase = tantalCase(pkg) ?? tantalCase(descr); s.esr = ohms.find(o => o.at)?.v }
  if (kind === 'L') { s.value = quantities(descr, 'H')[0]?.v; s.dcr = ohms.find(o => !o.at)?.v }
  if (kind === 'Ferrit') { s.value = ohms.find(o => o.at)?.v; s.dcr = ohms.find(o => !o.at)?.v }
  if (kind === 'L' || kind === 'Ferrit') { s.currents = amps.length; s.current = amps.length ? Math.min(...amps.map(a => a.v)) : undefined }
  return s
}
