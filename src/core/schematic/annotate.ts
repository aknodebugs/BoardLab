// Bezeichner neu durchnummerieren (in KiCad „Annotation"): je Buchstabe von 1 an, in Leserichtung über das Blatt.
// Die Platine zieht mit – Bauteile behalten Lage und Kupfer, nur die Namen ändern sich. Erst der Plan (zum Ansehen),
// dann die Anwendung.
import type { Board } from '../model'
import { buildNetlist, isPowerDef, renameSymbol, type Schematic } from './schematic'
import { moveNetSettings } from './netChange'
import { renameMentions, type RefMap, textRenamer } from './refs'
import { rekey } from '../review/boardSteps'
import { restamp } from '../review/guided'

export interface RenumberPlan {
  /** alter → neuer Bezeichner, nur wo sich etwas ändert. syms: die Symbole dieses Bauteils. twin: Der alte Bezeichner war
   *  mehrfach vergeben („R?", Kopien) und dies ist nicht das erste Bauteil damit – auf der Platine gehört er zum ersten */
  changes: { from: string; to: string; syms?: number[]; twin?: boolean }[]
  /** Bauteile insgesamt (ohne Versorgungssymbole) */
  parts: number
}
export interface RenumberOptions {
  /** Zeilenhöhe in mm: Bauteile innerhalb einer Zeile werden von links nach rechts gezählt. */
  row?: number
  /** 'rows' = zeilenweise von oben (Standard), 'columns' = spaltenweise von links */
  order?: 'rows' | 'columns'
}

const split = (ref: string) => { const m = /^(.*?)(\d+|\?)?$/.exec(ref)!; return { pre: m[1] || 'U', num: m[2] } }

/** Welche Bezeichner sich ändern würden. Mehrteilige Bauteile (U1A, U1B) zählen als eines; maßgeblich ist das Teil links oben.
 *  Tragen zwei Symbole denselben Bezeichner und denselben Teil (zweimal „R?"), sind es zwei Bauteile und bekommen zwei Nummern. */
export function renumberPlan(s: Schematic, o: RenumberOptions = {}): RenumberPlan {
  const row = o.row ?? 12.7, cols = o.order === 'columns'
  const parts = new Map<string, { ref: string; x: number; y: number; syms: number[]; twin: boolean }>()
  const units = new Map<string, number>()
  s.symbols.forEach((y, i) => {
    if (isPowerDef(s.defs[y.def])) return
    const same = y.ref + '\n' + y.def, unit = same + '\n' + y.unit, copy = units.get(unit) ?? 0
    units.set(unit, copy + 1)
    const k = same + '\n' + copy, p = parts.get(k)
    const better = !p || (cols ? y.at.x < p.x || (y.at.x === p.x && y.at.y < p.y) : y.at.y < p.y || (y.at.y === p.y && y.at.x < p.x))
    const syms = p?.syms ?? []
    syms.push(i)
    if (better) parts.set(k, { ref: y.ref, x: y.at.x, y: y.at.y, syms, twin: copy > 0 })
  })
  const list = [...parts.entries()].map(([key, p]) => ({ key, ...p, pre: split(p.ref).pre }))
  const band = (v: number) => Math.round(v / row)
  list.sort((a, b) => a.pre.localeCompare(b.pre) || (cols ? band(a.x) - band(b.x) || a.y - b.y || a.x - b.x : band(a.y) - band(b.y) || a.x - b.x || a.y - b.y) || a.ref.localeCompare(b.ref, 'de', { numeric: true }))
  const next = new Map<string, number>(), changes: RenumberPlan['changes'] = []
  for (const p of list) {
    const n = (next.get(p.pre) ?? 0) + 1
    next.set(p.pre, n)
    const to = p.pre + n
    if (to !== p.ref) changes.push({ from: p.ref, to, syms: p.syms, ...(p.twin ? { twin: true } : {}) })
  }
  return { changes, parts: list.length }
}

/** Wendet den Plan auf Schaltplan und Platine an. Netznamen, die aus einem Bezeichner gebildet sind („Net-(R1-2)"), ziehen mit. */
export const applyRenumber = (board: Board, plan: RenumberPlan): Board => renumber(board, plan).board
/** Wie applyRenumber, dazu die Zuordnung alt → neu: Die Oberfläche zieht damit ihre laufenden Eingaben nach */
export function renumber(board: Board, plan: RenumberPlan): { board: Board; map: RefMap } {
  const s = board.schematic
  if (!s || !plan.changes.length) return { board, map: { refs: new Map(), nets: new Map() } }
  const map = new Map(plan.changes.filter(c => !c.twin).map(c => [c.from, c.to]))
  const symTo = new Map(plan.changes.flatMap(c => (c.syms ?? []).map(i => [i, c.to] as const)))
  const newRef = (y: Schematic['symbols'][number], i: number) => symTo.get(i) ?? (plan.changes.some(c => c.syms) ? y.ref : map.get(y.ref) ?? y.ref)
  const pre = buildNetlist(s)
  const sch: Schematic = { ...s, symbols: s.symbols.map((y, i) => isPowerDef(s.defs[y.def]) || newRef(y, i) === y.ref ? y : { ...y, ref: newRef(y, i) }) }
  const post = buildNetlist(sch)
  // Netznamen: gleiche Pins vorher/nachher → alter Name wird zum neuen (nach Symbol, nicht nach Bezeichner – der kann doppelt sein)
  const netName = new Map<string, string>()
  const pinNames = (nl: typeof pre) => new Map(nl.nets.flatMap(n => n.pins.length > 1 || n.named ? n.pins.map(p => [p.sym + ':' + p.num, n.name] as const) : []))
  const now = pinNames(post)
  for (const [pin, name] of pinNames(pre)) { const to = now.get(pin); if (name && to && to !== name) netName.set(name, to) }
  // Alle Namen auf einmal vergeben, auch im Ringtausch (A → B, B → A): Ein Name ist frei, wenn ihn kein Netz trägt oder das
  // Netz, das ihn trägt, selbst einen neuen bekommt
  const at = new Map(board.nets.map((n, i) => [n.toUpperCase(), i] as const).filter(([n, i]) => i > 0 && n))
  const want = new Map<number, string>()
  board.nets.forEach((n, i) => { const to = i > 0 ? netName.get(n) : undefined; if (to) want.set(i, to) })
  for (let again = true; again;) {
    again = false
    for (const [i, to] of want) { const j = at.get(to.toUpperCase()); if (j !== undefined && j !== i && !want.has(j)) { want.delete(i); again = true } }
  }
  const nets = board.nets.map((n, i) => want.get(i) ?? n)
  // Bauteile nur auf der Platine (Prüfpunkte, Passermarken …), deren Bezeichner ein Schaltplan-Bauteil jetzt bekommt,
  // weichen auf den nächsten freien Bezeichner aus – sonst gäbe es ihn doppelt
  const oldRefs = new Set(s.symbols.map(y => y.ref)), targets = new Set(plan.changes.map(c => c.to))
  const allRefs = [...board.footprints.map(f => f.ref), ...s.symbols.map(y => y.ref), ...sch.symbols.map(y => y.ref)]
  board.footprints.forEach(f => {
    if (!f.ref || oldRefs.has(f.ref) || !targets.has(f.ref) || map.has(f.ref)) return
    const pre = split(f.ref).pre
    let max = 0
    for (const r of allRefs) { const m = split(r); if (m.pre === pre && m.num && m.num !== '?') max = Math.max(max, +m.num) }
    const to = pre + (max + 1)
    map.set(f.ref, to); allRefs.push(to)
  })
  // erst jetzt stehen alle neuen Bezeichner fest, auch die der ausgewichenen Bauteile
  const ref = (r: string) => map.get(r) ?? r
  const named: Board = {
    ...board, schematic: sch, nets,
    ...(board.rules?.partClearance ? { rules: { ...board.rules, partClearance: Object.fromEntries(Object.entries(board.rules.partClearance).map(([k, v]) => [ref(k), v])) } } : {}),
    // der gedruckte Bezeichner (Bestückungsdruck, Fab-Lage) steht als Text im Bauteil
    footprints: board.footprints.map(f => map.has(f.ref) ? { ...f, ref: map.get(f.ref)!, texts: f.texts.map(t => t.text === f.ref ? { ...t, text: map.get(f.ref)! } : t) } : f),
    // Sperrbereiche, die zu einem Bauteil gehören
    ...(board.pourCutouts?.some(c => c.part && map.has(c.part)) ? { pourCutouts: board.pourCutouts.map(c => c.part && map.has(c.part) ? { ...c, part: map.get(c.part)! } : c) } : {}),
    ...(board.models3d ? { models3d: board.models3d.map(m => m.ref && map.has(m.ref) ? { ...m, ref: map.get(m.ref)! } : m) } : {}),
    // Soll/Ist-Prüfungen, Messpunkte und Steckverbinder nennen das Bauteil beim Namen
    ...(board.checks ? { checks: board.checks.map(c => c.target.kind === 'net' ? c : { ...c, target: { ...c.target, ref: ref(c.target.ref) } }) } : {}),
    ...(board.thermalMeasure?.points ? { thermalMeasure: { ...board.thermalMeasure, points: board.thermalMeasure.points.map(p => p.ref ? { ...p, ref: ref(p.ref) } : p) } } : {}),
    ...(board.mates ? { mates: board.mates.map(m => ({ ...m, ref: ref(m.ref) })) } : {})
  }
  const moved: RefMap = { refs: map, nets: new Map([...want].map(([i, to]) => [board.nets[i], to])) }
  const name = textRenamer(moved), next = renameMentions(moveNetSettings(board, named, [...moved.nets].map(([from, to]) => ({ from, to })), 'net').board, moved)
  return { board: rekey(board, restamp(board, next, name), name), map: moved }
}
/**
 * Ein Bauteil im Schaltplan umbenennen. Liegt es schon auf der Platine, bekommt es dort denselben Namen und behält Lage und Kupfer –
 * sonst gälte es beim Abgleich als neues Teil neben einem überzähligen alten. Trägt auf der Platine schon ein anderes Teil den neuen
 * Namen oder bleibt der alte im Schaltplan vergeben (Doppelter), ändert sich nur der Schaltplan.
 */
export function renamePart(board: Board, i: number, to: string): { board: Board; map?: RefMap } {
  const s = board.schematic, y = s?.symbols[i], n = to.trim()
  if (!s || !y || !n || n === y.ref) return { board }
  const sch = renameSymbol(s, i, n), left = sch.symbols.some(o => o.ref === y.ref), taken = s.symbols.some(o => o.ref === n)
  if (isPowerDef(s.defs[y.def]) || left || taken || !board.footprints.some(f => f.ref === y.ref) || board.footprints.some(f => f.ref === n)) return { board: { ...board, schematic: sch } }
  return renumber(board, { changes: [{ from: y.ref, to: n, syms: s.symbols.flatMap((o, k) => o.ref === y.ref && o.def === y.def ? [k] : []) }], parts: 1 })
}
