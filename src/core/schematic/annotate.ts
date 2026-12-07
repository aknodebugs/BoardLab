// Bezeichner neu durchnummerieren (in KiCad „Annotation"): je Buchstabe von 1 an, in Leserichtung über das Blatt.
// Die Platine zieht mit – Bauteile behalten Lage und Kupfer, nur die Namen ändern sich. Erst der Plan (zum Ansehen),
// dann die Anwendung.
import type { Board } from '../model'
import { buildNetlist, isPowerDef, type Schematic } from './schematic'

export interface RenumberPlan {
  /** alter → neuer Bezeichner, nur wo sich etwas ändert */
  changes: { from: string; to: string }[]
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

/** Welche Bezeichner sich ändern würden. Mehrteilige Bauteile (U1A, U1B) zählen als eines; maßgeblich ist das Teil links oben. */
export function renumberPlan(s: Schematic, o: RenumberOptions = {}): RenumberPlan {
  const row = o.row ?? 12.7, cols = o.order === 'columns'
  const parts = new Map<string, { ref: string; x: number; y: number }>()
  for (const y of s.symbols) {
    if (isPowerDef(s.defs[y.def])) continue
    const k = y.ref + '\n' + y.def, p = parts.get(k)
    const better = !p || (cols ? y.at.x < p.x || (y.at.x === p.x && y.at.y < p.y) : y.at.y < p.y || (y.at.y === p.y && y.at.x < p.x))
    if (better) parts.set(k, { ref: y.ref, x: y.at.x, y: y.at.y })
  }
  const list = [...parts.entries()].map(([key, p]) => ({ key, ...p, pre: split(p.ref).pre }))
  const band = (v: number) => Math.round(v / row)
  list.sort((a, b) => a.pre.localeCompare(b.pre) || (cols ? band(a.x) - band(b.x) || a.y - b.y || a.x - b.x : band(a.y) - band(b.y) || a.x - b.x || a.y - b.y) || a.ref.localeCompare(b.ref, 'de', { numeric: true }))
  const next = new Map<string, number>(), changes: RenumberPlan['changes'] = []
  for (const p of list) {
    const n = (next.get(p.pre) ?? 0) + 1
    next.set(p.pre, n)
    const to = p.pre + n
    if (to !== p.ref) changes.push({ from: p.ref, to })
  }
  return { changes, parts: list.length }
}

/** Wendet den Plan auf Schaltplan und Platine an. Netznamen, die aus einem Bezeichner gebildet sind („Net-(R1-2)"), ziehen mit. */
export function applyRenumber(board: Board, plan: RenumberPlan): Board {
  const s = board.schematic
  if (!s || !plan.changes.length) return board
  const map = new Map(plan.changes.map(c => [c.from, c.to]))
  const pre = buildNetlist(s)
  const sch: Schematic = { ...s, symbols: s.symbols.map(y => !isPowerDef(s.defs[y.def]) && map.has(y.ref) ? { ...y, ref: map.get(y.ref)! } : y) }
  const post = buildNetlist(sch)
  // Netznamen: gleiche Pins vorher/nachher → alter Name wird zum neuen
  const netName = new Map<string, string>()
  for (const [pin, name] of pre.pinNet) {
    const i = pin.lastIndexOf(':'), ref = pin.slice(0, i)
    const now = post.pinNet.get((map.get(ref) ?? ref) + pin.slice(i))
    if (name && now && now !== name) netName.set(name, now)
  }
  const taken = new Set(board.nets.map(n => n.toUpperCase()))
  const nets = board.nets.map(n => { const to = netName.get(n); return to && !taken.has(to.toUpperCase()) ? to : n })
  // zwei Durchgänge wären bei Ringtausch (A→B, B→A) nötig: Namen, die frei werden, im zweiten Lauf vergeben
  const free = new Set(nets.map(n => n.toUpperCase()))
  const nets2 = nets.map((n, i) => { const to = netName.get(board.nets[i]); return to && n === board.nets[i] && !free.has(to.toUpperCase()) ? to : n })
  const rn = (n: string) => { const i = board.nets.indexOf(n); return i >= 0 ? nets2[i] : n }
  const keys = <T,>(o: Record<string, T> | undefined, f: (k: string) => string) => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [f(k), v]))
  const rules = board.rules && {
    ...board.rules,
    classes: board.rules.classes.map(c => ({ ...c, nets: c.nets.map(rn) })),
    ...(board.rules.partClearance ? { partClearance: keys(board.rules.partClearance, k => map.get(k) ?? k) } : {}),
    ...(board.rules.netCurrent ? { netCurrent: keys(board.rules.netCurrent, rn) } : {}),
    // Netzfarben stehen ohne '/' und ohne Groß-/Kleinschreibung – beim Umbenennen genauso suchen
    ...(board.rules.netColors ? { netColors: keys(board.rules.netColors, k => { const i = board.nets.findIndex(n => n.replace(/^\//, '').toLowerCase() === k.replace(/^\//, '').toLowerCase()); return i > 0 ? nets2[i].replace(/^\//, '') : k }) } : {}),
    ...(board.rules.lengthGroups ? { lengthGroups: board.rules.lengthGroups.map(g => ({ ...g, nets: g.nets.map(rn) })) } : {}),
    ...(board.rules.diffPairs ? { diffPairs: board.rules.diffPairs.map(p => ({ ...p, p: rn(p.p), n: rn(p.n) })) } : {})
  }
  // Bauteile nur auf der Platine (Prüfpunkte, Passermarken …), deren Bezeichner ein Schaltplan-Bauteil jetzt bekommt,
  // weichen auf den nächsten freien Bezeichner aus – sonst gäbe es ihn doppelt
  const oldRefs = new Set(s.symbols.map(y => y.ref)), targets = new Set(map.values())
  const allRefs = [...board.footprints.map(f => f.ref), ...s.symbols.map(y => y.ref), ...sch.symbols.map(y => y.ref)]
  board.footprints.forEach(f => {
    if (!f.ref || oldRefs.has(f.ref) || !targets.has(f.ref) || map.has(f.ref)) return
    const pre = split(f.ref).pre
    let max = 0
    for (const r of allRefs) { const m = split(r); if (m.pre === pre && m.num && m.num !== '?') max = Math.max(max, +m.num) }
    const to = pre + (max + 1)
    map.set(f.ref, to); allRefs.push(to)
  })
  return {
    ...board, schematic: sch, nets: nets2, ...(rules ? { rules } : {}),
    footprints: board.footprints.map(f => map.has(f.ref) ? { ...f, ref: map.get(f.ref)! } : f),
    ...(board.models3d ? { models3d: board.models3d.map(m => m.ref && map.has(m.ref) ? { ...m, ref: map.get(m.ref)! } : m) } : {})
  }
}
