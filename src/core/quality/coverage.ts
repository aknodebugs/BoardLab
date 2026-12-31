// Wie viel vom Urteil auf einer Rechnung beruht. „Kein Fehler gefunden" heißt wenig, wenn zu den Leistungsteilen Strom oder Spannung fehlen:
// Dann hat niemand sie geprüft. Gezählt werden die Grenzwerte der Bauteile (derating.ts), Leistungsteile dreifach, denn dort brennt es zuerst.
import type { Board } from '../model'
import { deratingChecks, type LimitCheck, type LimitCtx } from '../review/derating'
import type { Marks } from './settled'

/** Grenzen, die Schalter, Regler, Dioden und Spulen zerstören, wenn sie nicht stimmen */
const LOAD = new Set(['derate-current', 'derate-isat', 'derate-regulator', 'derate-vds', 'derate-vce', 'derate-vin'])
/** Ab diesem Grenzstrom zählt ein Halbleiter oder eine Spule als Leistungsteil (Richtwert); ein Kleinsignaltransistor soll das Urteil nicht bestimmen */
const POWER_AMPS = 3
const WEIGHT = 3
/** Unter diesem Anteil und ab so vielen offenen Leistungsteilen ist die Platine nicht „bestellfertig" (Richtwerte) */
const SHARE_MIN = 0.45, OPEN_MIN = 3

export interface ValueCoverage {
  total: number; checked: number
  /** Anteil des Geprüften, Leistungsteile dreifach gezählt (0 bis 1) */
  share: number
  power: { total: number; open: string[]; /** was fehlt, mit den betroffenen Teilen */ missing: { what: string; refs: string[] }[] }
  text: string
  /** gesetzt, wenn zu viele Leistungsteile ungeprüft sind: hält „bestellfertig" auf, bis Angaben da sind oder der Nutzer es hinnimmt */
  doubt?: { key: string; text: string; marks: Marks; single: true }
}
const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
const some = (l: string[], n = 6) => l.slice(0, n).join(', ') + (l.length > n ? ` und ${l.length - n} weitere` : '')

export function valueCoverage(board: Board, o: { ctx?: LimitCtx } = {}): ValueCoverage {
  const list = deratingChecks(board, o), known = (x: LimitCheck) => x.state !== 'unknown'
  const big = new Set(list.filter(x => LOAD.has(x.rule) && (x.unit === 'A' && (x.limit ?? 0) >= POWER_AMPS || x.rule === 'derate-regulator')).map(x => x.ref)), isPower = (x: LimitCheck) => LOAD.has(x.rule) && big.has(x.ref)
  const weigh = (l: LimitCheck[]) => l.reduce((s, x) => s + (isPower(x) ? WEIGHT : 1), 0), checked = list.filter(known), share = list.length ? weigh(checked) / weigh(list) : 1
  const gaps = list.filter(x => isPower(x) && !known(x)), open = [...new Set(gaps.map(x => x.ref))].sort(natural), by = new Map<string, Set<string>>()
  for (const x of gaps) { const k = x.missing ?? 'Angabe fehlt', s = by.get(k) ?? new Set(); s.add(x.ref); by.set(k, s) }
  const missing = [...by].map(([what, r]) => ({ what, refs: [...r].sort(natural) })).sort((a, b) => b.refs.length - a.refs.length), pct = Math.round(share * 100)
  const text = !list.length ? 'Keine Bauteile mit Grenzwerten, die sich prüfen ließen' : `Grenzwerte der Bauteile zu ${pct} % geprüft (${checked.length} von ${list.length}, Leistungsteile dreifach gewichtet)${open.length ? `; ungeprüft sind ${open.length} von ${big.size} Leistungsteilen: ${missing.slice(0, 3).map(m => `${m.what} bei ${some(m.refs)}`).join('; ')}` : ''}`
  return {
    total: list.length, checked: checked.length, share, power: { total: big.size, open, missing }, text,
    ...(open.length >= OPEN_MIN && open.length * 2 >= big.size && share < SHARE_MIN ? { doubt: { key: 'Leistungsteile nicht geprüft', single: true as const, marks: Object.fromEntries(open.map(r => [r, 1])), text: `Leistungsteile nicht geprüft: ${text}. Ströme (set_net_current) und Spannungen (set_net_voltage) eintragen, dann rechnet die Prüfung nach` } } : {})
  }
}
