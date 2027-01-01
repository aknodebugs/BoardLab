// Spannungen, die nicht im Netznamen stehen (Board.netVolts): aus dem Entwurfsplan übernehmen oder von Hand eintragen. Gelesen werden sie
// in review/voltages.ts (Prüfungen, Wärme), in der Inbetriebnahme-Checkliste und als Einspeisung in den Simulationen.
import type { Board } from '../model'
import { netLeaf } from '../netNames'
import { railVoltage } from '../parts/resolve'
import { netIndex, netVoltages } from '../review/voltages'
import { supplyRails, type SupplyTree } from './supply'

export type NetVolt = NonNullable<Board['netVolts']>[string]
const de = (v: number) => (Math.round(v * 100) / 100).toString().replace('.', ',')

/** Nennwert eines Bereichs: die Mitte (21,6–26,4 V → 24 V). Bei weiten Bereichen (12–24 V) gibt es keinen, dann zählt der Höchstwert. */
export function nominalOf(min: number, max: number): number {
  if (min === 3 && max === 4.2) return 3.7 // Li-Ion-Zelle
  const mid = (min + max) / 2; if (max - min > 0.4 * mid) return max
  return Math.abs(mid - Math.round(mid)) < 0.05 ? Math.round(mid) : Math.round(mid * 100) / 100
}
/** Nennspannung für den Aufdruck, wenn der Bereich weit ist: Kfz-Bordnetz (9–16 V, 16–32 V), Akku (leer 0,75 ×, voll 4,2/3,7 ×), Blei (0,875 bis 1,225 ×); sonst null */
export function labelVolts(min: number, max: number): number | null {
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.11
  if (near(min, 9) && near(max, 16)) return 12
  if (near(min, 16) && near(max, 32)) return 24
  for (const v of [6, 7.4, 9, 11.1, 12, 14.8, 18.5, 22.2, 24]) if (near(min, v * 0.75) && near(max, v * 4.2 / 3.7) || near(min, v * 0.875) && near(max, v * 1.225)) return v
  return null
}
/** Spannungen des Versorgungsbaums eintragen, soweit sie sich auf der Platine nicht schon ergeben (Name, USB, Regler, über Sicherung und Verpolschutz) */
export function planNetVolts(board: Board, supply: SupplyTree): Board {
  let b = board
  for (const r of supplyRails(supply)) {
    const n = netIndex(b, r.net); if (n <= 0 || !(r.vMin > 0) || r.vMin > r.vMax || netVoltages(b).has(n)) continue
    b = { ...b, netVolts: { ...b.netVolts, [b.nets[n]]: { min: r.vMin, nom: nominalOf(r.vMin, r.vMax), max: r.vMax, source: 'plan' } } }
  }
  return b
}

export interface SetNetVoltageArgs { net: string; volts?: number; min?: number; max?: number }
/** Spannung eines Netzes eintragen; ohne volts, min und max wird der Eintrag gelöscht */
export function setNetVoltageTool(board: Board, a: SetNetVoltageArgs): { board: Board; out: object } {
  const n = netIndex(board, a.net); if (n <= 0) throw new Error(`Netz ${a.net} gibt es nicht. Netze liefert list_nets.`)
  const name = board.nets[n], old = Object.keys(board.netVolts ?? {}).find(k => netIndex(board, k) === n), rest = Object.fromEntries(Object.entries(board.netVolts ?? {}).filter(([k]) => k !== old))
  if (a.volts === undefined && a.min === undefined && a.max === undefined) {
    if (!old) throw new Error(`An ${name} ist keine Spannung eingetragen.`)
    const { netVolts: _, ...b } = board
    return { board: Object.keys(rest).length ? { ...b, netVolts: rest } : b, out: { net: name, removed: true } }
  }
  const nom = a.volts ?? (a.min !== undefined && a.max !== undefined ? nominalOf(a.min, a.max) : a.max ?? a.min!), min = a.min ?? nom, max = a.max ?? nom
  if (![min, nom, max].every(v => Number.isFinite(v) && Math.abs(v) <= 1000)) throw new Error('Spannungen zwischen −1000 und 1000 V angeben.')
  // VSS ist an Gate-Treibern und Verstärkern oft eine negative Schiene; was GND im Namen trägt, bleibt der Bezug aller Spannungen
  if (railVoltage(name) === 0 && !/^[ADP]?VSS/.test(netLeaf(name)) && (min || max)) throw new Error(`${name} ist Masse, dort gilt 0 V.`)
  // Der Schaltknoten einer Endstufe mit ± Versorgung pendelt um 0 V; ein Bezug mit Bereich nur nach einer Seite ist ein Tippfehler
  if (!nom && (min || max) && !(min < 0 && max > 0)) throw new Error('0 V gilt nur als fester Bezug, ohne Bereich. Pendelt das Netz um 0 V, min unter und max über 0 angeben.')
  if (!(min <= nom && nom <= max)) throw new Error('Es muss min ≤ volts ≤ max gelten.')
  const x: NetVolt = { min, nom, max, source: 'nutzer' }, b = { ...board, netVolts: { ...rest, [name]: x } }, named = railVoltage(name)
  const others = [...netVoltages(b)].filter(([m, v]) => m !== n && v.how.endsWith(` von ${name}`)).map(([m]) => b.nets[m])
  return { board: b, out: { net: name, ...x, ...(others.length ? { passed_on_to: others } : {}), ...(named !== undefined && Math.abs(named - nom) > 0.15 * Math.abs(nom) ? { warning: `Der Netzname nennt ${de(named)} V. Es gilt jetzt der eingetragene Wert.` } : {}) } }
}

/** Viele Netze auf einmal: Zahl, [kleinste, größte] oder null zum Löschen */
export type VoltMap = Record<string, number | number[] | null>
/** Alles oder nichts: Stimmt ein Eintrag nicht, bleibt die Platine, wie sie war, und jeder falsche Eintrag ist genannt */
export function setNetVoltages(board: Board, nets: VoltMap): { board: Board; out: object } {
  const list = Object.entries(nets); if (!list.length) throw new Error('nets ist leer: {"VIN": 24, "VBAT": [10, 14.4]}.')
  const bad: string[] = [], set: object[] = [], seen = new Map<number, string>(); let b = board
  for (const [net, v] of list) {
    if (Array.isArray(v) && v.length !== 2) { bad.push(`${net}: ein Bereich braucht genau zwei Zahlen, [kleinste, größte].`); continue }
    const n = netIndex(board, net); if (n > 0 && seen.has(n)) { bad.push(`${net}: dasselbe Netz wie ${seen.get(n)}, nur einmal angeben.`); continue } seen.set(n, net)
    try { const r = setNetVoltageTool(b, { net, ...(Array.isArray(v) ? { min: Math.min(...v), max: Math.max(...v) } : v === null ? {} : { volts: v }) }); b = r.board; set.push(r.out) } catch (e) { bad.push(`${net}: ${(e as Error).message}`) }
  }
  if (bad.length) throw new Error(`Nichts geändert. ${bad.length} von ${list.length} Angaben stimmen nicht:\n${bad.map(x => `- ${x}`).join('\n')}`)
  return { board: b, out: { set } }
}
