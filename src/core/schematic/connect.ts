// Schaltplan einfacher: Pins per Text verbinden („R1.2 > LED1.A", „GND: C1.2 C2.2"), Gruppen vervielfältigen und
// Prüfregeln, die Anfängerfehler sofort am Bauteil zeigen (LED ohne Vorwiderstand, I²C ohne Pull-up, fehlender
// Abblockkondensator).
import type { Vec2 } from '../model'
import { parseOhm } from '../circuit/values'
import { isGnd, isSupplyName } from './powerNames'
import {
  addLabel, addPower, addWires, buildNetlist, isPowerDef, nextSchRef, pinEnd, powerKey, symbolBox, symbolPins, toSheet,
  type Netlist, type SchIssue, type SchPick, type Schematic, type SchSymbol
} from './schematic'

const r2 = (v: number) => Math.round(v * 100) / 100
const eq = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) < 0.02 && Math.abs(a.y - b.y) < 0.02
/** Masse oder Versorgungsschiene am Namen */
export const isPowerName = (n: string) => isGnd(n) || isSupplyName(n)

export interface PinRef { ref: string; num: string; name: string; at: Vec2; dir: Vec2; sym: number }

/** Richtung vom Symbolkörper weg für den Pin am Punkt at (oder null). */
export function pinDirAt(s: Schematic, at: Vec2): Vec2 | null {
  for (const y of s.symbols) {
    if (isPowerDef(s.defs[y.def])) continue
    for (const q of symbolPins(s, y)) if (eq(q.at, at)) {
      const e = toSheet(y, pinEnd(q.pin)), dx = Math.sign(Math.round((q.at.x - e.x) * 100)), dy = Math.sign(Math.round((q.at.y - e.y) * 100))
      return dx || dy ? { x: dx, y: dy } : { x: 0, y: -1 }
    }
  }
  return null
}

const plainName = (n: string) => n.replace(/~\{([^}]*)\}/g, '$1').toUpperCase()
/** Wie findPin, aber alle Pins dieses Namens: „U1.GND" meint bei einem Controller jeden GND-Pin. Eine Nummer bleibt ein Pin. */
export function findPins(s: Schematic, spec: string): PinRef[] {
  const first = findPin(s, spec), name = plainName(first.name)
  if (!name || name === '~' || /[.:]([^\s]+)\s*$/.exec(spec)![1].toUpperCase() === first.num.toUpperCase()) return [first]
  // gleicher Name in verschiedenen Teilen (beide „+" eines Doppel-OPV) sind verschiedene Signale – Versorgung und Masse nicht
  const all = s.symbols.flatMap((y, i) => y.ref !== first.ref || isPowerDef(s.defs[y.def]) ? [] : symbolPins(s, y).filter(q => plainName(q.pin.name) === name && (i === first.sym || /^power/.test(q.pin.type))).map(q => ({ ref: y.ref, num: q.pin.num, name: q.pin.name, at: q.at, dir: pinDirAt(s, q.at) ?? { x: 0, y: -1 }, sym: i })))
  // gestapelte Pins liegen am selben Punkt: ein Anschluss genügt
  return all.filter((p, i) => all.findIndex(q => eq(q.at, p.at)) === i)
}

/** „R1.2", „LED1.A", „U1.SDA" (Nummer oder Name, Groß/klein egal) → Pin. Fehler mit verständlichem Text. */
export function findPin(s: Schematic, spec: string): PinRef {
  const m = /^\s*([^.:\s]+)[.:]([^\s]+)\s*$/.exec(spec)
  if (!m) throw new Error(`„${spec}" verstehe ich nicht – Form: Bauteil.Pin, z. B. R1.2 oder U1.SDA`)
  const [, ref, p] = m
  const idx = s.symbols.map((y, i) => ({ y, i })).filter(x => x.y.ref.toUpperCase() === ref.toUpperCase() && !isPowerDef(s.defs[x.y.def]))
  if (!idx.length) throw new Error(`Bauteil ${ref} gibt es im Schaltplan nicht`)
  const all = idx.flatMap(({ y, i }) => symbolPins(s, y).map(q => ({ y, i, q })))
  const hit = all.find(x => x.q.pin.num.toUpperCase() === p.toUpperCase())
    ?? all.find(x => x.q.pin.name.replace(/~\{([^}]*)\}/g, '$1').toUpperCase() === p.toUpperCase().replace(/^\//, ''))
    ?? (/^(A|ANODE|\+)$/i.test(p) ? all.find(x => /^(A|ANODE|\+)$/i.test(x.q.pin.name)) : /^(K|C|KATHODE|CATHODE|-)$/i.test(p) ? all.find(x => /^(K|C|CATHODE|-)$/i.test(x.q.pin.name)) : undefined)
  if (!hit) {
    // ähnliche Namen zuerst (gleicher Anfang), lange Listen gekürzt
    const head = p.replace(/\d+$/, '').toUpperCase()
    const list = all.map(x => x.q.pin.num + (x.q.pin.name && x.q.pin.name !== '~' ? '=' + x.q.pin.name : ''))
    const like = head ? list.filter(t => t.split('=')[1]?.toUpperCase().startsWith(head)) : []
    const shown = (like.length ? like : list).slice(0, 12)
    const more = (like.length ? like : list).length > 12 ? ` … insgesamt ${list.length} Pins` : ''
    throw new Error(`${idx[0].y.ref} hat keinen Pin „${p}" (${like.length ? 'ähnlich' : 'Pins'}: ${shown.join(', ')}${more})`)
  }
  const dir = pinDirAt(s, hit.q.at) ?? { x: 0, y: -1 }
  return { ref: hit.y.ref, num: hit.q.pin.num, name: hit.q.pin.name, at: hit.q.at, dir, sym: hit.i }
}

/** Pins an ein (benanntes) Netz hängen: kurzer Stich + Netzname bzw. Versorgungssymbol, vom Körper weg. */
export function connectPins(s: Schematic, pins: PinRef[], net?: string): { sch: Schematic; net: string; skipped: string[] } {
  const before = buildNetlist(s)
  const existing = [...new Set(pins.map(p => before.pinNet.get(p.ref + ':' + p.num)).filter(Boolean))] as string[]
  const name = (net ?? existing.find(n => !n.startsWith('Net-(')) ?? `N_${pins[0].ref}_${pins[0].num}`).trim()
  if (!name) throw new Error('Der Netzname darf nicht leer sein')
  const skipped: string[] = []
  for (const p of pins) {
    const cur = before.pinNet.get(p.ref + ':' + p.num)
    if (cur && cur.toUpperCase() === name.toUpperCase()) { skipped.push(`${p.ref}.${p.num} hängt schon an ${name}`); continue }
    if (cur && !cur.startsWith('Net-(')) throw new Error(`${p.ref}.${p.num} hängt schon am Netz ${cur} – erst lösen, oder denselben Namen ${cur} verwenden`)
    const path = freeStub(s, p)
    const end = path[path.length - 1], pe = path[path.length - 2]
    const dir = { x: Math.sign(end.x - pe.x), y: Math.sign(end.y - pe.y) }
    s = addWires(s, path)
    if (isPowerName(name)) {
      let n = powerKey(name) === 'power:GND' ? { x: 0, y: 1 } : { x: 0, y: -1 }, rot = 0
      while ((n.x !== dir.x || n.y !== dir.y) && rot < 360) { n = { x: n.y, y: -n.x }; rot += 90 }
      s = addPower(s, name, end, rot % 360)
    } else s = addLabel(s, end, name)
  }
  return { sch: s, net: name, skipped }
}

const onSeg = (p: Vec2, a: Vec2, b: Vec2) => {
  const minx = Math.min(a.x, b.x) - 0.01, maxx = Math.max(a.x, b.x) + 0.01, miny = Math.min(a.y, b.y) - 0.01, maxy = Math.max(a.y, b.y) + 0.01
  return p.x >= minx && p.x <= maxx && p.y >= miny && p.y <= maxy && Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) < 0.01
}
/**
 * Kurzer Stich vom Pin weg, an dessen Ende Netzname oder Versorgungssymbol sitzen. Ist das Ende belegt (fremder Pin,
 * Drahtende, anderes Symbol/Label – z. B. zwei Bauteile übereinander), wird der Stich zur Seite abgeknickt.
 */
function freeStub(s: Schematic, p: PinRef): Vec2[] {
  const busy: Vec2[] = []
  s.symbols.forEach(y => {
    if (isPowerDef(s.defs[y.def])) busy.push(y.at)
    for (const q of symbolPins(s, y)) if (!eq(q.at, p.at)) busy.push(q.at)
  })
  for (const w of s.wires) busy.push(w.a, w.b)
  for (const l of s.labels) busy.push(l.at)
  const boxes = s.symbols.filter(y => !isPowerDef(s.defs[y.def])).map(y => symbolBox(s, y))
  const step = (q: Vec2, d: Vec2, k: number) => ({ x: r2(q.x + d.x * 2.54 * k), y: r2(q.y + d.y * 2.54 * k) })
  const near = (q: Vec2) => busy.some(b => Math.abs(b.x - q.x) < 2 && Math.abs(b.y - q.y) < 2)
  const ok = (path: Vec2[]) => {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i]
      if (busy.some(h => onSeg(h, a, b))) return false
      if (s.wires.some(w => onSeg(b, w.a, w.b) || onSeg(w.a, a, b) || onSeg(w.b, a, b))) return false
      if (i > 1 && boxes.some(bx => segHitsBox(a, b, bx))) return false
    }
    return !near(path[path.length - 1])
  }
  const perp = [{ x: p.dir.y, y: p.dir.x }, { x: -p.dir.y, y: -p.dir.x }]
  const cands: Vec2[][] = [[p.at, step(p.at, p.dir, 1)]]
  for (const k of [1, 0.5]) for (const m of [1, 2, 3, 4]) for (const d of perp) { const a = step(p.at, p.dir, k); cands.push([p.at, a, step(a, d, m)]) }
  for (const k of [2, 3]) cands.push([p.at, step(p.at, p.dir, k)])
  return cands.find(ok) ?? cands[0]
}

/** Achsparalleles Stück schneidet das Rechteck (Inneres)? */
const segHitsBox = (a: Vec2, b: Vec2, [x0, y0, x1, y1]: [number, number, number, number]) =>
  Math.max(a.x, b.x) > x0 + 0.05 && Math.min(a.x, b.x) < x1 - 0.05 && Math.max(a.y, b.y) > y0 + 0.05 && Math.min(a.y, b.y) < y1 - 0.05

/**
 * Rechtwinkliger Draht zwischen zwei Pins. Probiert L-Formen und Umwege und nimmt den kürzesten Weg, der über keinen
 * fremden Pin, kein Drahtende und keinen Draht läuft (das gäbe ungewollte Verbindungen) und möglichst kein Bauteil kreuzt.
 */
export function wirePins(s: Schematic, a: PinRef, b: PinRef): Schematic {
  const best = routeWire(s, a, b)
  if (!best) throw new Error('kein freier Weg für einen Draht – Netzname verwenden')
  return addWires(s, best)
}

/** Ende eines Drahts: Pin (mit Richtung vom Körper weg und Bauteil-Index) oder freier Punkt/Drahtende (dir 0, sym -1). */
export interface WireEnd { at: Vec2; dir: Vec2; sym: number }
/** Ende aus einem Punkt im Plan: Pin-Ende eines Bauteils mit Richtung, sonst ein Punkt ohne Richtung. */
export function wireEnd(s: Schematic, at: Vec2): WireEnd {
  const dir = pinDirAt(s, at)
  const sym = dir ? s.symbols.findIndex(y => !isPowerDef(s.defs[y.def]) && symbolPins(s, y).some(q => eq(q.at, at))) : -1
  return { at, dir: dir ?? { x: 0, y: 0 }, sym }
}

/**
 * Weg für einen Draht: Stich aus jedem Pin heraus, dann L-Form oder Umweg über eine freie Spalte/Zeile. Gewählt wird
 * der kürzeste Weg, der keinen fremden Pin, kein fremdes Drahtende und keinen Draht berührt; Bauteile zu kreuzen kostet viel.
 */
export function routeWire(s: Schematic, a: WireEnd, b: WireEnd): Vec2[] | null {
  const st = (p: WireEnd, k: number) => ({ x: r2(p.at.x + p.dir.x * 2.54 * k), y: r2(p.at.y + p.dir.y * 2.54 * k) })
  const hazards: Vec2[] = []
  const add = (q: Vec2) => { if (!eq(q, a.at) && !eq(q, b.at)) hazards.push(q) }
  s.symbols.forEach(y => { for (const q of symbolPins(s, y)) add(q.at) })
  for (const w of s.wires) { add(w.a); add(w.b) }
  for (const l of s.labels) add(l.at)
  const boxes = s.symbols.map((y, i) => ({ i, box: symbolBox(s, y) })).filter(x => !isPowerDef(s.defs[s.symbols[x.i].def]))
  const cands: Vec2[][] = []
  for (const ka of [1, 2]) for (const kb of [1, 2]) {
    const sa = st(a, ka), sb = st(b, kb)
    cands.push([a.at, sa, { x: sb.x, y: sa.y }, sb, b.at], [a.at, sa, { x: sa.x, y: sb.y }, sb, b.at])
    for (const off of [2.54, 5.08, 7.62, 10.16, 15.24, 20.32].flatMap(o => [o, -o])) {
      if (a.dir.y !== 0) { const x = r2(sa.x + off); cands.push([a.at, sa, { x, y: sa.y }, { x, y: sb.y }, sb, b.at]) }
      else { const y = r2(sa.y + off); cands.push([a.at, sa, { x: sa.x, y }, { x: sb.x, y }, sb, b.at]) }
    }
  }
  let best: Vec2[] | null = null, bestCost = Infinity
  for (const c of cands) {
    const pts = c.filter((p, i) => i === 0 || !eq(p, c[i - 1]))
    let bad = false, cost = 0
    for (let i = 1; i < pts.length && !bad; i++) {
      const p = pts[i - 1], q = pts[i]
      if (p.x !== q.x && p.y !== q.y) { bad = true; break }
      cost += Math.abs(q.x - p.x) + Math.abs(q.y - p.y)
      if (hazards.some(h => onSeg(h, p, q))) bad = true
      for (const w of s.wires) if ((onSeg(p, w.a, w.b) && !eq(p, a.at) && !eq(p, b.at)) || (onSeg(q, w.a, w.b) && !eq(q, a.at) && !eq(q, b.at))) bad = true
      for (const { i: si, box } of boxes) {
        const own = (i === 1 && si === a.sym) || (i === pts.length - 1 && si === b.sym)
        if (!own && segHitsBox(p, q, box)) cost += 1000
      }
      // zurücklaufen über sich selbst
      if (i >= 2) { const o = pts[i - 2]; if ((o.x - p.x) * (q.x - p.x) + (o.y - p.y) * (q.y - p.y) > 0) bad = true }
    }
    if (!bad && cost < bestCost) { bestCost = cost; best = pts }
  }
  return best
}

/** „R1.1-R2.1": Der Bindestrich trennt, wenn links und rechts ein Pin steht – „U1.IN-" bleibt ein Pin */
function splitDash(s: Schematic, t: string): string[] {
  const ok = (x: string) => { try { findPin(s, x); return true } catch { return false } }
  if (!t.includes('-') || ok(t)) return [t]
  for (let i = t.indexOf('-'); i > 0; i = t.indexOf('-', i + 1)) { const a = t.slice(0, i), b = t.slice(i + 1); if (!ok(a)) continue; const rest = splitDash(s, b); if (rest.every(ok)) return [a, ...rest] }
  return [t]
}

export interface ConnectResult { sch: Schematic; done: string[]; errors: string[] }
/**
 * Verbindungen per Text, eine je Zeile (auch mit ; getrennt):
 *   R1.2 > LED1.A        Draht (bei großem Abstand: Netzname an beiden Pins)
 *   R1.2 > LED1.A > U1.3 Kette
 *   GND: C1.2 C2.2 U1.8  alle Pins an das Netz GND (Versorgungsnamen werden Symbole, andere Netznamen)
 *   GND: U1.GND          alle Pins von U1, die GND heißen
 */
export function connectByText(s: Schematic, text: string, maxWire = 30): ConnectResult {
  const done: string[] = [], errors: string[] = []
  for (const raw of text.split(/[\n;]+/)) {
    const line = raw.trim()
    if (!line) continue
    try {
      // „NETZ: Pins" – aber nicht „R1:2" (Pin mit Doppelpunkt)
      // Ein Punkt im Namen (+3.3V) geht, wenn dahinter ein Leerzeichen steht oder es eine Spannung ist, und kein Bauteil so heißt
      const dotted = /^([^:>\s]+)\s*:\s+(.+)$/.exec(line) ?? /^([+-]?\d+\.\d+V[^:>\s]*)\s*:\s*(.+)$/i.exec(line)
      const named = /^([^:>.\s]+)\s*:\s*(.+)$/.exec(line) ?? (dotted && !s.symbols.some(y => y.ref.toUpperCase() === dotted[1].split('.')[0].toUpperCase()) ? dotted : null)
      if (named && (named[2].includes('.') || /\s/.test(named[2].trim()))) {
        const pins = named[2].split(/[\s,]+/).filter(Boolean).flatMap(p => findPins(s, p))
        if (!pins.length) throw new Error('keine Pins angegeben')
        const r = connectPins(s, pins, named[1].trim()); s = r.sch
        done.push(`${r.net}: ${pins.map(p => p.ref + '.' + p.num).join(', ')}${r.skipped.length ? ` (${r.skipped.join('; ')})` : ''}`)
        continue
      }
      const parts = line.split(/\s*(?:->|=>|>|→|—|–|\s-\s|\s+)\s*/).filter(Boolean).flatMap(p => splitDash(s, p))
      if (parts.length < 2) throw new Error('mindestens zwei Pins, z. B. R1.2 > LED1.A')
      const pins = parts.map(p => findPin(s, p))
      for (let i = 1; i < pins.length; i++) {
        const a = pins[i - 1], b = pins[i]
        const nl = buildNetlist(s)
        const na = nl.pinNet.get(a.ref + ':' + a.num), nb = nl.pinNet.get(b.ref + ':' + b.num)
        if (na && na === nb) { done.push(`${a.ref}.${a.num} und ${b.ref}.${b.num} sind schon verbunden`); continue }
        const far = Math.abs(a.at.x - b.at.x) + Math.abs(a.at.y - b.at.y) > maxWire
        if (!far && !(na && nb)) { s = wirePins(s, a, b); done.push(`Draht ${a.ref}.${a.num} – ${b.ref}.${b.num}`) }
        else { const r = connectPins(s, [a, b], [na, nb].find(n => n && !n.startsWith('Net-('))); s = r.sch; done.push(`${a.ref}.${a.num} – ${b.ref}.${b.num} über Netzname ${r.net}${far ? ' (weit auseinander)' : ''}`) }
      }
    } catch (e) { errors.push(`${line}: ${(e as Error).message}`) }
  }
  return { sch: s, done, errors }
}

/**
 * Gewählte Elemente n-mal kopieren, versetzt um (dx, dy); Bauteile bekommen neue Bezeichner, Versorgung bleibt.
 * taken: Bezeichner, die außerhalb des Schaltplans vergeben sind (Prüfpunkte und Passermarken nur auf der Platine).
 */
export function duplicate(s: Schematic, picks: SchPick[], n: number, dir: 'right' | 'down' = 'right', gap = 5.08, taken: string[] = []): { sch: Schematic; added: SchPick[]; /** Netznamen, über die alle Kopien verbunden bleiben */ shared: string[]; /** Netznamen, die je Kopie eine Nummer bekommen */ own: string[] } {
  const sy = picks.filter(p => p.k === 'sym').map(p => p.i), wi = picks.filter(p => p.k === 'wire').map(p => p.i), la = picks.filter(p => p.k === 'label').map(p => p.i), nc = picks.filter(p => p.k === 'nc').map(p => p.i)
  if (!sy.length && !wi.length) return { sch: s, added: [], shared: [], own: [] }
  // Nur Bauteile gewählt (z. B. nach dem Einsetzen eines Bausteins): Drähte, Netznamen und Marken, die ausschließlich
  // an diesen Bauteilen hängen, gehören dazu. Was zu einem nicht gewählten Bauteil führt, bleibt liegen.
  {
    const selPins: Vec2[] = sy.filter(i => !isPowerDef(s.defs[s.symbols[i].def])).flatMap(i => symbolPins(s, s.symbols[i]).map(q => q.at))
    const otherPins: Vec2[] = s.symbols.flatMap((y, i) => sy.includes(i) || isPowerDef(s.defs[y.def]) ? [] : symbolPins(s, y).map(q => q.at))
    const touches = (w: { a: Vec2; b: Vec2 }, p: Vec2) => onSeg(p, w.a, w.b)
    const seen = new Set<number>(wi)
    for (let i = 0; i < s.wires.length; i++) {
      if (seen.has(i)) continue
      // zusammenhängende Drähte ab Draht i sammeln
      const comp = [i], q = [i]; seen.add(i)
      while (q.length) {
        const w = s.wires[q.pop()!]
        s.wires.forEach((v, j) => { if (!seen.has(j) && (touches(v, w.a) || touches(v, w.b) || touches(w, v.a) || touches(w, v.b))) { seen.add(j); comp.push(j); q.push(j) } })
      }
      const ws = comp.map(j => s.wires[j])
      const mine = selPins.some(p => ws.some(w => touches(w, p)))
      const foreign = otherPins.some(p => ws.some(w => touches(w, p)))
      if (mine && !foreign) {
        wi.push(...comp)
        s.labels.forEach((l, j) => { if (!la.includes(j) && ws.some(w => touches(w, l.at))) la.push(j) })
        s.nc.forEach((p, j) => { if (!nc.includes(j) && ws.some(w => touches(w, p))) nc.push(j) })
      } else for (const j of comp) seen.add(j)
    }
    // Netznamen und Marken direkt auf einem gewählten Pin
    s.labels.forEach((l, j) => { if (!la.includes(j) && selPins.some(p => eq(p, l.at))) la.push(j) })
    s.nc.forEach((p, j) => { if (!nc.includes(j) && selPins.some(q => eq(q, p))) nc.push(j) })
  }
  // Versorgungssymbole, die an kopierten Pins oder Drahtenden sitzen, kommen mit
  const pts: Vec2[] = [...sy.flatMap(i => symbolPins(s, s.symbols[i]).map(q => q.at)), ...wi.flatMap(i => [s.wires[i].a, s.wires[i].b])]
  s.symbols.forEach((y, i) => { if (!sy.includes(i) && isPowerDef(s.defs[y.def]) && pts.some(p => eq(p, y.at))) sy.push(i) })
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const grow = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  for (const i of sy) { const b = symbolBox(s, s.symbols[i]); grow(b[0], b[1]); grow(b[2], b[3]) }
  for (const i of wi) { grow(s.wires[i].a.x, s.wires[i].a.y); grow(s.wires[i].b.x, s.wires[i].b.y) }
  const step = (v: number) => Math.ceil((v + gap) / 2.54) * 2.54
  const d = dir === 'right' ? { x: step(x1 - x0), y: 0 } : { x: 0, y: step(y1 - y0) }
  // Netznamen, die nur innerhalb der Gruppe vorkommen, bekommen je Kopie einen eigenen Namen (LED_A → LED_A_2),
  // sonst wären alle Kopien miteinander verbunden. Namen, die aus der Gruppe hinausführen (Bus, gemeinsames Signal), bleiben.
  const nl0 = buildNetlist(s), inRefs = new Set(sy.map(i => s.symbols[i].ref))
  const own = new Set<string>()
  for (const i of la) {
    const name = s.labels[i].text, net = nl0.nets.find(x => x.name.toUpperCase() === name.toUpperCase())
    const outsideLabel = s.labels.some((l, j) => !la.includes(j) && l.text.toUpperCase() === name.toUpperCase())
    if (!isPowerName(name) && !outsideLabel && (!net || net.pins.every(p => inRefs.has(p.ref)))) own.add(name)
  }
  const shared = [...new Map([...la.map(i => s.labels[i].text).filter(t => !own.has(t)), ...sy.filter(i => isPowerDef(s.defs[s.symbols[i].def])).map(i => s.symbols[i].value)].map(t => [t.toUpperCase(), t])).values()]
  const used = new Set(s.labels.map(l => l.text.toUpperCase()))
  const rename = (name: string, k: number) => { let t = `${name}_${k + 1}`, m = k + 1; while (used.has(t.toUpperCase())) t = `${name}_${++m}`; used.add(t.toUpperCase()); return t }
  const added: SchPick[] = []
  for (let k = 1; k <= n; k++) {
    const names = new Map([...own].map(o => [o, rename(o, k)]))
    const mv = (p: Vec2) => ({ x: r2(p.x + d.x * k), y: r2(p.y + d.y * k) })
    const refMap = new Map<string, string>()
    const syms: SchSymbol[] = []
    for (const i of sy) {
      const y = s.symbols[i]
      let ref = y.ref
      if (!isPowerDef(s.defs[y.def])) { ref = refMap.get(y.ref) ?? nextSchRef({ ...s, symbols: [...s.symbols, ...syms] }, y.ref.replace(/\d+$/, ''), taken); refMap.set(y.ref, ref) }
      syms.push({ ...y, ref, at: mv(y.at) })
    }
    const base = { sym: s.symbols.length, wire: s.wires.length, label: s.labels.length, nc: s.nc.length }
    s = {
      ...s, symbols: [...s.symbols, ...syms], wires: [...s.wires, ...wi.map(i => ({ a: mv(s.wires[i].a), b: mv(s.wires[i].b) }))],
      labels: [...s.labels, ...la.map(i => ({ ...s.labels[i], text: names.get(s.labels[i].text) ?? s.labels[i].text, at: mv(s.labels[i].at) }))], nc: [...s.nc, ...nc.map(i => mv(s.nc[i]))]
    }
    syms.forEach((_, j) => added.push({ k: 'sym', i: base.sym + j }))
    wi.forEach((_, j) => added.push({ k: 'wire', i: base.wire + j }))
    la.forEach((_, j) => added.push({ k: 'label', i: base.label + j }))
  }
  return { sch: s, added, shared, own: [...own] }
}

/** Elemente vollständig im Rechteck (Auswahlrahmen) */
export function picksInBox(s: Schematic, a: Vec2, b: Vec2): SchPick[] {
  const X0 = Math.min(a.x, b.x), X1 = Math.max(a.x, b.x), Y0 = Math.min(a.y, b.y), Y1 = Math.max(a.y, b.y)
  const inside = (p: Vec2) => p.x >= X0 && p.x <= X1 && p.y >= Y0 && p.y <= Y1
  const out: SchPick[] = []
  s.symbols.forEach((y, i) => { const [x0, y0, x1, y1] = symbolBox(s, y); if (inside({ x: x0, y: y0 }) && inside({ x: x1, y: y1 })) out.push({ k: 'sym', i }) })
  s.wires.forEach((w, i) => { if (inside(w.a) && inside(w.b)) out.push({ k: 'wire', i }) })
  s.labels.forEach((l, i) => { if (inside(l.at)) out.push({ k: 'label', i }) })
  s.nc.forEach((p, i) => { if (inside(p)) out.push({ k: 'nc', i }) })
  return out
}

/** Zusätzliche Prüfungen mit Ort, die beim Zeichnen als Fähnchen erscheinen. */
export function schematicLint(s: Schematic, nl: Netlist = buildNetlist(s)): SchIssue[] {
  const out: SchIssue[] = []
  const netOf = (ref: string, num: string) => nl.pinNet.get(ref + ':' + num) ?? ''
  const netPins = new Map(nl.nets.map(n => [n.name, n.pins]))
  const powerNames = new Set(s.symbols.filter(y => isPowerDef(s.defs[y.def])).map(y => y.value.toUpperCase()))
  /** Versorgung (ohne Masse): Versorgungssymbol, Versorgungspin am Netz oder Name einer Schiene */
  const isRail = (n: string) => !!n && !isGnd(n) && (powerNames.has(n.toUpperCase()) || isSupplyName(n) || (netPins.get(n) ?? []).some(p => p.type === 'power_in' || p.type === 'power_out'))
  const isRes = (ref: string) => /^R\d/i.test(ref), isArray = (ref: string) => /^(RN|RP|RA)\d/i.test(ref)
  const isCap = (ref: string) => /^C\d/i.test(ref)
  const partPins = new Map<string, { num: string; name: string; type: string; at: Vec2 }[]>()
  for (const n of nl.nets) for (const p of n.pins) { const a = partPins.get(p.ref) ?? []; a.push(p); partPins.set(p.ref, a) }
  for (const y of s.symbols) if (!isPowerDef(s.defs[y.def])) for (const q of symbolPins(s, y)) {
    const a = partPins.get(y.ref) ?? []
    if (!a.some(p => p.num === q.pin.num)) a.push({ num: q.pin.num, name: q.pin.name, type: q.pin.type, at: q.at })
    partPins.set(y.ref, a)
  }
  const symOf = new Map(s.symbols.map(y => [y.ref, y])), textOf = (ref: string) => { const y = symOf.get(ref); return y ? `${y.def} ${y.value}` : '' }
  /** Pins gegenüber in einem Widerstandsnetzwerk: nach Namen (R1.1 – R1.2, gemeinsamer Pin), ohne Namen beide üblichen Zählweisen (1–8 oder 1–2) */
  const across = (ref: string, num: string): { pins: string[]; sure: boolean } => {
    const all = partPins.get(ref) ?? [], me = all.find(p => p.num === num), m = /^(R?\d+)[.:_](\d)$/i.exec(me?.name ?? '')
    if (m) return { pins: all.filter(p => p.num !== num && p.name.toUpperCase().startsWith(m[1].toUpperCase() + me!.name[m[1].length])).map(p => p.num), sure: true }
    const com = all.filter(p => /^COM(MON)?$/i.test(p.name)); if (com.length && !com.some(p => p.num === num)) return { pins: com.map(p => p.num), sure: true }
    const n = +num, N = all.length
    return N === 2 ? { pins: all.filter(p => p.num !== num).map(p => p.num), sure: true } : { pins: N % 2 === 0 && n > 0 ? [String(N + 1 - n), String(n % 2 ? n + 1 : n - 1)] : [], sure: false }
  }
  // LED ohne Vorwiderstand. Begrenzen kann nur, was im Zweig der LED liegt: Gesucht wird von beiden Seiten aus über weitere LEDs,
  // Transistoren, Schalter und Drosseln, bis ein Widerstand oder ein Konstantstromtreiber kommt – nie über Schiene oder Masse hinaus,
  // denn ein Widerstand dort gehört zu einem anderen Zweig.
  const isLed = (ref: string) => { const y = symOf.get(ref), t = textOf(ref); return !!y && !isPowerDef(s.defs[y.def]) && /LED/i.test(t) && !/WS28|SK68|APA10|NEOPIXEL/i.test(t) && (partPins.get(ref) ?? []).length === 2 }
  /** Treiber, die den LED-Strom selbst regeln (Funktion laut Bezeichnung im Datenblatt: „constant-current LED driver/sink") */
  const isDriver = (ref: string) => /TLC59\d\d|TLC69\d\d|STP16C|MBI50\d\d|PT4115|AL88[0-6]\d|CAT410\d|BCR4[02]\d|LM340\d|MAX7219|IS31FL|PCA9956/i.test(textOf(ref))
  const link = (ref: string) => isLed(ref) || /^(Q|SW|S|JP|F|FB|L|K)\d/i.test(ref) || isRes(ref) && parseOhm(symOf.get(ref)?.value ?? '') === 0
  const told = new Set<string>()
  for (const y of s.symbols) {
    if (!isLed(y.ref) || told.has(y.ref)) continue
    const nets = (partPins.get(y.ref) ?? []).map(p => netOf(y.ref, p.num)).filter(Boolean)
    if (nets.length < 2) continue
    // nur eine echte Versorgung treibt Strom hinein – Masse allein (Kathode an GND) ist normal
    let limited = false, driven = false
    const seen = new Set<string>(), parts = new Set([y.ref]), todo = [...nets]
    while (todo.length && !limited) {
      const n = todo.pop()!; if (seen.has(n)) continue; seen.add(n)
      if (isGnd(n)) continue
      if (isRail(n)) { driven = true; continue }
      for (const p of netPins.get(n) ?? []) {
        if ((isRes(p.ref) || isArray(p.ref)) && !link(p.ref) || isDriver(p.ref)) { limited = true; break }
        if (parts.has(p.ref) || !link(p.ref) || /^(G|GATE|B|BASE)\d*$/i.test(p.name)) continue // Gate und Basis steuern nur
        parts.add(p.ref)
        for (const q of partPins.get(p.ref) ?? []) if (q.num !== p.num && !/^(G|GATE|B|BASE)\d*$/i.test(q.name)) { const m = netOf(p.ref, q.num); if (m) todo.push(m) }
      }
    }
    if (limited || !driven) continue
    const chain = [...parts].filter(isLed); chain.forEach(r => told.add(r))
    out.push({ level: 'warn', text: `${y.ref}: LED ohne Vorwiderstand – ohne Strombegrenzung brennt sie durch${chain.length > 1 ? ` (in Reihe mit ${chain.filter(r => r !== y.ref).slice(0, 6).join(', ')})` : ''}`, at: y.at })
  }
  // I²C ohne Pull-up
  for (const n of nl.nets) {
    if (!/(^|[_\W])(SDA|SCL)(\d|$|[_\W])/i.test(n.name) || !n.pins.some(p => !isRes(p.ref) && !isArray(p.ref))) continue // schon ein einzelner IC-Pin braucht einen Pull-up
    let pull = false; const open: string[] = []
    for (const p of n.pins) {
      if (isRes(p.ref)) pull ||= (partPins.get(p.ref) ?? []).some(q => q.num !== p.num && isRail(netOf(p.ref, q.num)))
      else if (isArray(p.ref)) { const a = across(p.ref, p.num); if (a.pins.some(q => isRail(netOf(p.ref, q)))) pull = true; else if (!a.sure && (partPins.get(p.ref) ?? []).some(q => isRail(netOf(p.ref, q.num)))) open.push(p.ref) }
    }
    if (pull) continue
    out.push({ level: 'warn', text: open.length ? `${n.name}: Pull-up über das Widerstandsnetzwerk ${open[0]} nicht geprüft – welche Pins darin zusammengehören, sagt das Symbol nicht` : `${n.name}: I²C-Leitung ohne Pull-up-Widerstand zur Versorgung (typisch 4,7 kΩ)`, at: n.pins[0].at })
  }
  // Versorgungspins: Abblockkondensator (eine fehlende Quelle meldet buildNetlist, siehe erc.ts – hier käme sie doppelt)
  const capsBetween = (net: string) => (netPins.get(net) ?? []).some(p => isCap(p.ref) && (partPins.get(p.ref) ?? []).some(q => q.num !== p.num && isGnd(netOf(p.ref, q.num))))
  const warned = new Set<string>()
  for (const n of nl.nets) {
    if (isGnd(n.name) || !n.pins.length) continue
    const pwrIn = n.pins.filter(p => p.type === 'power_in' && !isCap(p.ref) && !isRes(p.ref))
    if (!pwrIn.length) continue
    const ics = [...new Set(pwrIn.filter(p => /^(U|IC)\d/i.test(p.ref)).map(p => p.ref))]
    if (ics.length && !capsBetween(n.name)) for (const r of ics) if (!warned.has(r + n.name)) { warned.add(r + n.name); const p = pwrIn.find(q => q.ref === r)!; out.push({ level: 'warn', text: `${r}: kein Abblockkondensator an ${n.name} (typisch 100 nF nah am Pin)`, at: p.at }) }
  }
  return out
}
