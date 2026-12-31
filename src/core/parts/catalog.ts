// Nennwerte aus dem Katalogtext des bestellten Teils (JLCPCB/LCSC): Spannung, Strom, Leistung. Der Text nennt nur Zahlen mit Einheit, nicht was sie
// bedeuten; gelesen wird darum je Warengruppe nur, was dort eindeutig ist. Alles daraus gilt als Richtwert („aus Katalog"), nie als Datenblattwert.
// Geladen wird hier nichts: Wer den Katalog gefragt hat (Stückliste, Bestandsabfrage), legt die Antworten mit learnCatalog ab.
import { newKnowledge } from '../memo'
import { lcscOf } from '../export/jlc'
import type { Footprint } from '../model'
import { quantities } from '../export/partSpec'
import type { PartData } from './db'

export interface CatalogNote { code: string; mpn?: string; descr?: string; pkg?: string; category?: string }
const NOTES = new Map<string, CatalogNote>(), READ = new Map<string, CatalogLimits>()
/** Antworten des Katalogs merken: Treffer der Suche oder die Rohantwort von JLCPCB */
export function learnCatalog(list: readonly (Partial<CatalogNote> | Record<string, unknown> | null | undefined)[]): number {
  let n = 0; const s = (x: unknown) => typeof x === 'string' ? x : ''
  for (const e of list) {
    if (!e) continue
    const x = e as Record<string, unknown>, code = (s(x.code) || s(x.componentCode)).toUpperCase(); if (!/^C\d{1,12}$/.test(code)) continue
    const o: CatalogNote = { code, mpn: s(x.mpn) || s(x.componentModelEn), descr: s(x.descr) || s(x.describe) || s(x.erpComponentName), pkg: s(x.pkg) || s(x.componentSpecificationEn), category: s(x.category) || s(x.componentTypeEn) }
    if (!o.descr || NOTES.get(code)?.descr === o.descr) continue
    NOTES.set(code, o); READ.delete(code); n++
  }
  if (n) newKnowledge()
  return n
}
/** Alles bisher Gelernte, für einen Hintergrund-Thread */
export const catalogNotes = (): CatalogNote[] => [...NOTES.values()]
export const forgetCatalog = () => { NOTES.clear(); READ.clear(); newKnowledge() }
export const catalogNote = (f: Pick<Footprint, 'props'>): CatalogNote | undefined => { const c = lcscOf(f.props); return c ? NOTES.get(c.toUpperCase()) : undefined }

export interface CatalogLimits {
  /** Kondensator, Sicherung, Widerstand: Nennspannung (V) */ volts?: number
  /** Nennstrom (A): Sicherung (PTC: Haltestrom), Spule (kleinster genannter Strom), Steckverbinder */ amps?: number
  /** Widerstand: Nennleistung (W) */ watts?: number
  /** Halbleiter und Regler, Felder wie in der Bauteildatenbank */ part?: Partial<PartData>
  /** MOSFET: Gate-Ladung (nC); Spule: größter genannter Gleichstromwiderstand (mΩ) */ qg?: number; dcr?: number
}
/** „4,5V~28V" → [4,5; 28] */
const ranges = (t: string): [number, number][] => [...t.matchAll(/(?<![\d.~-])(\d+(?:\.\d+)?)\s*V\s*[~～]\s*(\d+(?:\.\d+)?)\s*V(?![A-Za-z])/g)].map(m => [+m[1], +m[2]])
/** Der Text ohne Bereiche, ± und Werte bei einer Bedingung (500uA@40V, 1kA@10/1000us, 20A（IFSM）) */
const plain = (t: string) => t.replace(/[-±]?\d+(?:\.\d+)?\s*[a-zA-Zµμ]*\s*[~～]\s*[-+]?\d+(?:\.\d+)?\s*[a-zA-Zµμ]+/g, ' ').replace(/±\s*\d+(?:\.\d+)?\s*[a-zA-Z]+/g, ' ').replace(/\d+(?:\.\d+)?\s*[a-zA-Zµμ]*Ω?\s*@\s*\S*/g, ' ')
const all = (t: string, u: string) => quantities(plain(t), u).map(x => x.v).filter(v => v > 0)
const max = (l: number[]) => l.length ? Math.max(...l) : undefined, min = (l: number[]) => l.length ? Math.min(...l) : undefined
/** Eingangsbereich eines Wandlers. Stehen zwei Bereiche da, ist beim Abwärtswandler der mit der Referenz (0,5 bis 1,3 V) als Anfang der Ausgang; sonst ist es nicht zuzuordnen */
function inputRange(t: string): [number, number] | undefined {
  const l = ranges(t).filter((r, i, a) => a.findIndex(q => q[0] === r[0] && q[1] === r[1]) === i); if (l.length < 2) return l[0]
  // Ein enger Bereich (4,8 bis 5,2 V) ist die Toleranz eines festen Ausgangs
  const fest = l.filter(r => r[1] / r[0] > 1.15); if (fest.length === 1) return fest[0]
  const out = l.filter(r => r[0] >= 0.5 && r[0] <= 1.3), rest = l.filter(r => !out.includes(r)); return /Buck(?!-?\s?Boost)|Step-?\s?down/i.test(t) && !/Boost|Step-?\s?up/i.test(t) && rest.length === 1 ? rest[0] : undefined
}
/**
 * Eingang eines Linearreglers. Meist steht ein Bereich neben einem Einzelwert: Liegt der Einzelwert darüber, ist er der höchste Eingang und der Bereich der einstellbare
 * Ausgang („1.25V~12V 18V"), liegt er darin, ist er der feste Ausgang und der Bereich der Eingang („2.5V~16V 3.3V"). Von mehreren Einzelwerten ist der größte der
 * Eingang. Ein einzelner Wert oder ein einzelner Bereich allein kann auch der Ausgang sein: kein Grenzwert.
 */
function ldoInput(t: string, V: number[]): { vinMin?: number; vinMax?: number } {
  const seen = [...new Set(V)].filter(v => v >= 0.6), top = max(seen), l = ranges(t).filter((r, i, a) => r[1] / r[0] > 1.15 && a.findIndex(q => q[0] === r[0] && q[1] === r[1]) === i), out = (r: [number, number]) => r[0] >= 0.5 && r[0] <= 1.3
  if (l.length > 1) { const r = l.filter(x => !out(x)); return r.length === 1 && r[0][1] >= (top ?? 0) ? { vinMin: r[0][0], vinMax: r[0][1] } : {} }
  if (l.length === 1) return top === undefined ? {} : top > l[0][1] ? { vinMax: top } : out(l[0]) ? {} : { vinMin: l[0][0], vinMax: l[0][1] }
  return seen.length > 1 || top !== undefined && (/Adjustable/i.test(t) || /~/.test(t) && ranges(t).length > 0) ? { vinMax: top } : {}
}
/** „11mΩ@10V", „80mΩ@10V、95mΩ@4.5V": Einschaltwiderstand (mΩ) bei der höchsten genannten Gate-Spannung */
const rdsAt = (t: string): { rdsOn: number; vgsDrive: number } | undefined => [...t.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)\s*(m?)Ω@(\d+(?:\.\d+)?)V/g)].map(m => ({ rdsOn: +m[1] * (m[2] ? 1 : 1000), vgsDrive: +m[3] })).sort((a, b) => b.vgsDrive - a.vgsDrive)[0]
export function readCatalog(n: CatalogNote): CatalogLimits {
  const t = `${n.descr ?? ''}`.replace(/(\d),(\d)/g, '$1.$2'), c = n.category || t, V = all(t, 'V'), A = all(t, 'A').filter(a => a >= 0.01), only = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
  if (/Resettable Fuse|Disposable fuse|(^|\W)Fuses?(\W|$)/i.test(c) && !/holder/i.test(c)) return only({ amps: min(A), volts: min(V) })
  if (/Capacitor/i.test(c)) return only({ volts: V.length && new Set(V).size === 1 ? V[0] : undefined })
  if (/Resistor/i.test(c) && !/Potentiometer|Variable|Network|Array|Thermistor|Varistor/i.test(c)) return only({ watts: max(quantities(t, 'W').map(x => x.v)), volts: max(V.filter(v => v >= 10)) })
  if (/Inductor|Ferrite Bead/i.test(c)) return only({ amps: min(A), dcr: /Bead/i.test(c) ? undefined : max(quantities(plain(t), 'Ω').map(x => x.v * 1000).filter(x => x > 0)) })
  if (/MOSFET/i.test(c)) { const id = max(A), ch = /P-?\s?Channel/i.test(t) ? 'P' as const : /N-?\s?Channel/i.test(t) ? 'N' as const : undefined, v = max(V); return v && v >= 8 ? only({ part: only({ cls: 'mosfet' as const, vdsMax: v, idMax: id, channel: ch, ...rdsAt(t) }), qg: +(/(?<![\d.])(\d+(?:\.\d+)?)\s*nC(?![\w])/.exec(t)?.[1] ?? 0) || undefined }) : {} }
  if (/Bipolar|BJT/i.test(c)) { const v = max(V); return v && v >= 10 ? { part: only({ cls: 'bjt' as const, vceMax: v, icMax: max(A), polarity: /PNP/.test(t) ? 'PNP' as const : /NPN/.test(t) ? 'NPN' as const : undefined }) } : {} }
  if (/Schottky|Switching Diode|Fast Recovery|High Efficiency|Diodes - General|Rectifier/i.test(c) && !/Bridge/i.test(c)) { const v = max(V); return v && v >= 10 ? { part: only({ cls: 'diode' as const, vrrm: v, ifMax: min(A), vf: ((m?: RegExpExecArray | null) => m ? +m[1] * (m[2] ? 0.001 : 1) : undefined)(/(?<![\d.])(\d+(?:\.\d+)?)\s*(m?)V@\d+(?:\.\d+)?\s*A/.exec(t)) }) } : {} }
  if (/Linear|LDO|Low Drop/i.test(c)) { const p = only({ ...ldoInput(t, V), ioutMax: max(A) }); return Object.keys(p).length ? { part: p } : {} }
  if (/DC-DC Converter|Charge Pump/i.test(c)) { const r = inputRange(t); return r ? { part: only({ vinMin: r[0], vinMax: r[1], ioutMax: max(A) }) } : {} }
  if (/Terminal Block|Header|Battery Connector|Power Connector/i.test(c)) return only({ amps: min(A.filter(a => a >= 0.1)) })
  return {}
}
/** Nennwerte des bestellten Teils laut Katalog; undefined, solange niemand danach gefragt hat */
export function catalogLimits(f: Pick<Footprint, 'props'>): CatalogLimits & { code: string } | undefined {
  const n = catalogNote(f); if (!n) return undefined
  let r = READ.get(n.code); if (!r) READ.set(n.code, r = readCatalog(n)); return { ...r, code: n.code }
}
