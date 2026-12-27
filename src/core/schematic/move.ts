// Bauteile im Schaltplan verschieben, ohne die Netzliste zu ändern: moveItems zieht nur die Drahtenden mit. Dabei kann ein Pin
// auf einem fremden Draht landen, ein gezogener Draht über einem Pin liegen oder eine Verbindung ohne Draht (Pin auf Pin)
// aufgehen. Darum wird vorher und nachher verglichen. Bei einem Unterschied werden die Drähte zu den verschobenen Teilen neu
// geführt; geht auch das nicht, bleibt alles, wie es war.
import type { Vec2 } from '../model'
import { distToSegment } from '../geom'
import { routeWire, wireEnd } from './connect'
import { addWires, buildNetlist, isPowerDef, moveItems, symbolPins, type Netlist, type SchPick, type Schematic } from './schematic'

const r2 = (v: number) => Math.round(v * 100) / 100
const key = (p: Vec2) => Math.round(p.x * 100) + ':' + Math.round(p.y * 100)
const same = (a: Vec2, b: Vec2) => key(a) === key(b)
const on = (p: Vec2, w: { a: Vec2; b: Vec2 }) => distToSegment(p, w.a, w.b) < 0.02

export interface MoveResult {
  sch: Schematic
  /** Drähte wurden neu geführt, damit alles verbunden bleibt wie vorher */
  rerouted?: boolean
  /** Zug nicht ausgeführt – Grund für den Nutzer */
  refused?: string
  /** Bewusst angenommene Änderung, die der Nutzer wissen soll: ein bisher offener Pin hängt jetzt an einem Netz */
  note?: string
}

/** Pin → Netz (nach Symbol und Pinnummer, unabhängig vom Bezeichner); Netze mit einem einzigen Pin ohne Namen gelten als offen */
function links(nl: Netlist): { of: Map<string, number>; pins: string[][]; name: string[] } {
  const of = new Map<string, number>(), pins: string[][] = [], name: string[] = []
  for (const n of nl.nets) {
    const l = n.pins.map(p => p.sym + ':' + p.num)
    if (l.length < 2 && !n.named) continue
    for (const k of l) of.set(k, pins.length)
    pins.push(l.sort()); name.push(n.named ? n.name.toUpperCase() : '')
  }
  return { of, pins, name }
}
type Links = ReturnType<typeof links>
const equal = (a: Links, b: Links) => {
  const sig = (l: Links) => l.pins.map((p, i) => l.name[i] + '=' + p.join()).sort().join(' ')
  return sig(a) === sig(b)
}

/**
 * Verschieben mit der Zusage aus der Anleitung: angeschlossene Drähte gehen mit, die Verbindungen bleiben. Nur ein vorher offener Pin
 * darf dabei neu an ein Netz kommen (Bauteil bewusst auf einen Draht gesetzt), und das wird gesagt. Drähte und Netznamen allein zu
 * verschieben ist Umbauen: Das geht wie bisher, eine geänderte Verbindung wird aber genannt.
 */
export function moveKept(s: Schematic, picks: SchPick[], d: Vec2): MoveResult {
  const plain = moveItems(s, picks, d)
  if (plain === s) return { sch: s }
  const nl0 = buildNetlist(s), was = links(nl0), now = links(buildNetlist(plain))
  if (equal(was, now)) return { sch: plain }
  const pinName = (k: string) => { const i = k.indexOf(':'); return `${s.symbols[+k.slice(0, i)].ref}.${k.slice(i + 1)}` }
  const netName = (l: Links, i: number, nl: Netlist) => { const ref = l.pins[i][0]; return nl.pinNet.get(ref ? `${s.symbols[+ref.slice(0, ref.indexOf(':'))].ref}:${ref.slice(ref.indexOf(':') + 1)}` : '') || l.name[i] }
  /** Was der Zug verbindet oder trennt, in Worten */
  const change = (): string => {
    for (let i = 0; i < now.pins.length; i++) {
      const from = [...new Set(now.pins[i].map(k => was.of.get(k)).filter((x): x is number => x !== undefined))]
      if (from.length > 1) return `verbindet ${netName(was, from[0], nl0)} mit ${netName(was, from[1], nl0)}`
    }
    for (let i = 0; i < was.pins.length; i++) {
      const to = new Set(was.pins[i].map(k => now.of.get(k) ?? -1))
      if (to.size > 1 || to.has(-1)) return `trennt ${was.pins[i].slice(0, 3).map(pinName).join(', ')}`
    }
    return 'ändert die Verbindungen'
  }
  if (!picks.some(p => p.k === 'sym')) return { sch: plain, note: `Achtung: Das ${change()}. Strg+Z macht es rückgängig.` }
  const again = relink(s, picks, d)
  if (again && equal(was, links(buildNetlist(again)))) return { sch: again, rerouted: true }
  // Nur Zuwachs: Jedes alte Netz besteht mit allen Pins und seinem Namen weiter, dazu kommen allein vorher offene Pins
  const grown: string[] = []
  const kept = was.pins.every((l, i) => {
    const n = now.of.get(l[0]); if (n === undefined) return !l.length
    if (now.name[n] !== was.name[i] || l.some(k => now.of.get(k) !== n)) return false
    const extra = now.pins[n].filter(k => !l.includes(k)); if (extra.some(k => was.of.has(k))) return false
    grown.push(...extra.map(k => `${pinName(k)} hängt jetzt an ${netName(was, i, nl0) || pinName(l[0])}`)); return true
  }) && now.pins.every(l => l.some(k => was.of.has(k)) || (grown.push(`${l.map(pinName).join(' und ')} sind jetzt verbunden`), true))
  if (kept && grown.length) return { sch: plain, note: `${grown.slice(0, 3).join(', ')}.` }
  return { sch: s, refused: `Nicht verschoben: Das ${change()}. Eine Stelle mit mehr Platz wählen oder die Drähte dort erst löschen.` }
}

/** Verschieben, wobei die Drahtzüge von den bewegten Pins bis zum nächsten festen Punkt neu geführt werden (null = kein freier Weg) */
function relink(s: Schematic, picks: SchPick[], d: Vec2): Schematic | null {
  const mv = (p: Vec2): Vec2 => ({ x: r2(p.x + d.x), y: r2(p.y + d.y) })
  const sy = new Set(picks.filter(p => p.k === 'sym').map(p => p.i)), wi = new Set(picks.filter(p => p.k === 'wire').map(p => p.i)), la = new Set(picks.filter(p => p.k === 'label').map(p => p.i))
  const old = new Map<string, Vec2>() // alte Lage aller Anschlüsse, die mitwandern
  for (const i of sy) for (const p of symbolPins(s, s.symbols[i])) old.set(key(p.at), p.at)
  // Versorgungssymbole direkt am Pin gehen mit (wie in moveItems), ebenso Netznamen an bewegten Pins
  s.symbols.forEach((y, i) => { if (!sy.has(i) && isPowerDef(s.defs[y.def]) && old.has(key(y.at))) sy.add(i) })
  s.labels.forEach((l, i) => { if (old.has(key(l.at))) la.add(i) })
  for (const i of wi) for (const p of [s.wires[i].a, s.wires[i].b]) old.set(key(p), p)
  // Was an einem festen Punkt sonst noch hängt: Dort endet der Drahtzug, der neu geführt wird
  const fixed = new Set<string>()
  s.symbols.forEach((y, i) => { if (!sy.has(i)) for (const p of symbolPins(s, y)) fixed.add(key(p.at)) })
  s.labels.forEach((l, i) => { if (!la.has(i)) fixed.add(key(l.at)) })
  const ends = new Map<string, number[]>()
  s.wires.forEach((w, i) => { if (wi.has(i)) return; for (const p of [w.a, w.b]) { const l = ends.get(key(p)); if (l) l.push(i); else ends.set(key(p), [i]) } })
  /** einfacher Knick: genau zwei Drahtenden, sonst nichts */
  const bend = (p: Vec2) => ends.get(key(p))?.length === 2 && !fixed.has(key(p)) && !old.has(key(p)) && !s.wires.some(w => !same(w.a, p) && !same(w.b, p) && on(p, w))
  const gone = new Set<number>(), joins: { a: Vec2; b: Vec2; moved: boolean }[] = []
  for (const [k, p] of old) {
    // Pin auf Pin oder mitten auf einem Draht: Dort bleibt ein fester Punkt zurück, an den ein Draht muss
    if (fixed.has(k) || s.wires.some((w, i) => !wi.has(i) && !same(w.a, p) && !same(w.b, p) && on(p, w))) joins.push({ a: p, b: p, moved: false })
    for (const first of ends.get(k) ?? []) {
      if (gone.has(first)) continue
      let i = first, at = p
      for (;;) {
        gone.add(i)
        const w = s.wires[i], next = same(w.a, at) ? w.b : w.a
        at = next
        const on2 = bend(next) ? ends.get(key(next))!.find(j => j !== i && !gone.has(j)) : undefined
        if (on2 === undefined) break
        i = on2
      }
      if (!same(at, p)) joins.push({ a: p, b: at, moved: old.has(key(at)) })
    }
  }
  if (!joins.length) return null
  // Erst alles Bewegte an die neue Stelle, ohne die alten Drahtzüge, dann Zug für Zug verlegen
  const map = new Map<number, number>(); let n = 0
  s.wires.forEach((_, i) => { if (!gone.has(i)) map.set(i, n++) })
  let out = moveItems({ ...s, wires: s.wires.filter((_, i) => !gone.has(i)) }, picks.flatMap(p => p.k !== 'wire' ? [p] : map.has(p.i) ? [{ k: 'wire' as const, i: map.get(p.i)! }] : []), d)
  const len = (j: { a: Vec2; b: Vec2; moved: boolean }) => { const a = mv(j.a), b = j.moved ? mv(j.b) : j.b; return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) }
  for (const j of joins.sort((x, y) => len(x) - len(y))) {
    const a = mv(j.a), b = j.moved ? mv(j.b) : j.b
    if (same(a, b)) continue
    const path = routeWire(out, wireEnd(out, a), wireEnd(out, b))
    if (!path) return null
    out = addWires(out, path)
  }
  return out
}
