// Platine als Rahmen einer kleinen Drohne: Mittelteil, vier Arme mit Motorhaltern und je Arm dieselbe Gruppe aus Motoranschluss,
// Freilaufdiode, MOSFET und Kondensator – einmal gebaut, viermal gedreht. Oben liegt die Akkuspannung als Fläche, unten Masse:
// So fließt der Motorstrom über Kupferflächen bis in die Arme. Maße der Halter und Arme sind Richtwerte (geschätzt).
import type { Board, Cutout, Footprint, Pour, Vec2, Via } from '../model'
import { footprintBox, moveFootprint, newPour, rotateFootprint } from '../edit/edit'
import { applyOutline, frameShapes } from '../edit/outlineShapes'
import { padOutline, rotate } from '../geom'
import { GND_RE } from '../netNames'
import { partBoxes, unite, type Box } from './layout/geo'
import { motorPlugs } from './layout/keep'
import { fpId, isAntenna, mouthOf, placeGroups, r3 } from './place'

/** Breite der Arme (mm): Platz für die Motorgruppe, bei 1,6 mm FR4 steif genug für wenige Zentimeter (geschätzt) */
export const ARM_WIDTH = 12
/** Rand um das Motorloch (mm), Richtwert */
const RIM = 2.5
/** Loch im Halter: Motordurchmesser und so viel Spiel (mm, geschätzt – am Muster prüfen, Klemmsitz mit Kleber oder Hülse) */
export const MOTOR_PLAY = 0.2
/** Breite der Gassen für die Akkufläche an den Seiten des Mittelteils (mm): 1,9 A brauchen 0,73 mm (IPC-2221, 35 µm, 10 K) */
const LANE = 1.6
/** Mittelteil: Kantenlängen, die der Reihe nach probiert werden, bis alles hineinpasst */
export const BODY = [54, 58, 62]
/** Durchmesser kleiner Glockenankermotoren in mm: aus Zahl oder Baugröße („720", „8520"), sonst null */
export function motorSize(text: string): number | null {
  const t = text.toLowerCase(), m = /(\d{1,2}(?:[.,]\d)?)\s*mm[- ]*(?:motor|dick|durchmesser)|motor\w*[^.;\d]{0,24}(?:ø|durchmesser)\s*(\d{1,2}(?:[.,]\d)?)/.exec(t), v = m ? Number((m[1] ?? m[2]).replace(',', '.')) : NaN
  if (v >= 4 && v <= 12) return v
  return /\b(85|08)20\b|8[.,]5\s*x\s*20/.test(t) ? 8.5 : /\b7(16|20)\b/.test(t) ? 7 : /\b6(12|15)\b/.test(t) ? 6 : null
}

export interface FrameBuild { board: Board; /** stehen fest: Motorgruppen, Akkuanschluss, Funkmodul, Lagesensor */ fixed: string[]; /** Netz der Fläche oben */ bus: string }

/** Rahmen von w × h mm bauen (äußerstes Maß samt Halterringen); body = Kantenlänge des Mittelteils. null = keine vier Motoranschlüsse mit Schalter;
 * bare: dann nur Umriss mit Armen und Motorhaltern, Funkmodul, Lagesensor und Akkuanschluss – die Motorstufe fehlt. */
export function buildFrame(board: Board, o: { w: number; h: number; motor: number; body: number; bare?: boolean }): FrameBuild | null {
  const plugs = motorPlugs(board), bare = plugs.length !== 4 && !!o.bare; if (plugs.length !== 4 && !bare) return null
  const gnd = (n: number) => GND_RE.test(board.nets[n] ?? ''), fps = board.footprints, on = (f: Footprint, n: number) => f.pads.some(p => p.net === n)
  const num = (i: number) => Number(/\d+/.exec(fps[i].ref)?.[0] ?? 0)
  const arms = (bare ? [] : [...plugs]).sort((a, b) => num(a) - num(b)).map(j => {
    const nets = [...new Set(fps[j].pads.map(p => p.net))].filter(n => n > 0)
    // das geschaltete Netz hängt an einem Transistor, das andere ist der Akku
    const out = nets.find(n => fps.some(f => /^Q\d/.test(f.ref) && f.pads.length <= 8 && on(f, n) && f.pads.some(p => gnd(p.net)))), bus = nets.find(n => n !== out)
    if (out === undefined || bus === undefined) return null
    const q = fps.findIndex(f => /^Q\d/.test(f.ref) && on(f, out)), d = fps.findIndex(f => /^D\d/.test(f.ref) && on(f, out) && on(f, bus))
    const gate = fps[q].pads.find(p => p.net > 0 && p.net !== out && !gnd(p.net))?.net ?? -1, r = fps.map((f, i) => ({ f, i })).filter(x => /^R\d/.test(x.f.ref) && on(x.f, gate))
    return { j, q, d, out, bus, gate, rs: r.filter(x => !x.f.pads.some(p => gnd(p.net))).map(x => x.i), rp: r.filter(x => x.f.pads.some(p => gnd(p.net))).map(x => x.i) }
  })
  if (arms.some(a => !a || a.d < 0)) return null
  const A = arms as NonNullable<(typeof arms)[number]>[], bus = A[0]?.bus ?? board.nets.findIndex(n => /^\/?(VBAT|VIN)$/.test(n))
  // je Arm ein Kondensator zwischen Akku und Masse aus derselben Baugruppe wie der Schalter
  const groups = [...placeGroups(board).values()], cap = (q: number) => fps.findIndex(f => /^C\d/.test(f.ref) && groups.some(g => g.includes(f.ref) && g.includes(fps[q].ref)) && on(f, bus) && f.pads.some(p => gnd(p.net)))

  const hole = o.motor + MOTOR_PLAY, pad = Math.max(ARM_WIDTH, hole + 2 * RIM), reach = Math.min(o.w, o.h) - pad, span = reach * Math.SQRT2, c = { x: o.w / 2, y: o.h / 2 }
  const shape = frameShapes(c, { span, arms: 4, armWidth: ARM_WIDTH, padDiameter: pad, motorHole: hole, width: o.body, height: o.body, radius: 3, fillet: 3 })
  let b = applyOutline({ ...board, pours: undefined }, shape.shapes, shape.cuts)
  const fixed: string[] = [], lanes: Cutout[] = [], pours: Pour[] = [], vias: Via[] = []

  const turnTo = (i: number, score: () => number) => { b = rotateFootprint(b, i, -b.footprints[i].rot); let best = 0, bs = -Infinity; for (let k = 0; k < 4; k++) { const s = score(); if (s > bs + 1e-6) { bs = s; best = k } b = rotateFootprint(b, i, 90) } if (best) b = rotateFootprint(b, i, best * 90) }
  const at = (i: number, keep: (n: number) => boolean): Vec2 => { const l = b.footprints[i].pads.filter(p => p.net > 0 && keep(p.net)); return { x: l.reduce((s, p) => s + p.at.x, 0) / l.length, y: l.reduce((s, p) => s + p.at.y, 0) / l.length } }
  const box = (i: number): Box => footprintBox(b.footprints[i]), shift = (i: number, x: number, y: number) => { b = moveFootprint(b, i, { x, y }) }
  const padBox = (i: number, n: (net: number) => boolean): Box => { const pts = b.footprints[i].pads.filter(p => n(p.net)).flatMap(p => padOutline(p)); return [Math.min(...pts.map(p => p.x)), Math.min(...pts.map(p => p.y)), Math.max(...pts.map(p => p.x)), Math.max(...pts.map(p => p.y))] }
  /** rechte Kante des Platzbedarfs nach x, Mitte (oder Punkt cy) nach y */
  const put = (i: number, right: number, y: number, cy?: number) => { const u = box(i); shift(i, right - u[2], y - (cy ?? (u[1] + u[3]) / 2)) }
  const pour = (layer: string, net: number, pts: Vec2[], priority: number) => pours.push({ ...newPour(b, layer, net, pts), connect: 'solid', minWidth: 0.3, priority, firm: true })
  const rect = (r: Box): Vec2[] => [{ x: r[0], y: r[1] }, { x: r[2], y: r[1] }, { x: r[2], y: r[3] }, { x: r[0], y: r[3] }]

  A.forEach((a, k) => {
    // Gruppe am Nullpunkt bauen, der Arm zeigt nach rechts: außen der Stecker, dann Diode, MOSFET mit Kondensator, innen die Gate-Widerstände
    const C = cap(a.q), all = [a.j, a.d, a.q, ...(C >= 0 ? [C] : []), ...a.rs, ...a.rp], isOut = (n: number) => n === a.out, isBus = (n: number) => n === a.bus
    let x = span / 2 - hole / 2 - 0.5
    // Gate nach außen, Source zur Armmitte: Danach richtet sich, auf welcher Seite der MOSFET und der geschaltete Pol liegen
    turnTo(a.q, () => at(a.q, isOut).x - at(a.q, n => !isOut(n)).x)
    const e = Math.sign(at(a.q, n => n === a.gate).y - at(a.q, gnd).y) || 1
    for (const i of [a.j, a.d]) { turnTo(i, () => e * (at(i, isOut).y - at(i, isBus).y)); put(i, x, 0); x = box(i)[0] - 0.25 }
    put(a.q, x, e * 2.2)
    if (C >= 0) { turnTo(C, () => at(C, isBus).x - at(C, gnd).x); put(C, x, -e * 2.4) }
    // zur Armmitte gerückt: an den oberen Armen liegt außen schon das Freifeld der Antenne
    const xr = Math.min(box(a.q)[0], C >= 0 ? box(C)[0] : Infinity) - 0.25
    // Massefläche unter Source und Kondensator mit eigenen Vias zur Fläche unten
    const sb = padBox(a.q, gnd), cb = C >= 0 ? padBox(C, gnd) : sb, gx = Math.min(sb[0], cb[0]) - 0.1, my = C >= 0 ? (e > 0 ? sb[1] + cb[3] : sb[3] + cb[1]) / 2 : e > 0 ? sb[1] - 0.6 : sb[3] + 0.6
    const gr: Box = [gx, Math.min(sb[1], cb[1], my - 0.5) - 0.05, gx + 3.1, Math.max(sb[3], cb[3], my + 0.5) + 0.05], holes: Vec2[] = [0.45, 1.4, 2.35].map(d => ({ x: gx + d, y: my }))
    a.rs.forEach((i, n) => { turnTo(i, () => at(i, m => m === a.gate).x - at(i, m => m !== a.gate).x); put(i, xr, e * (1 + 1.7 * n)) })
    a.rp.forEach((i, n) => { turnTo(i, () => at(i, gnd).x - at(i, m => m === a.gate).x); put(i, xr, e * (1 - 1.7 * (n + 1))) })
    const outBox = unite([padBox(a.j, isOut), padBox(a.d, isOut), padBox(a.q, isOut)]), busBox = unite([padBox(a.j, isBus), padBox(a.d, isBus)])
    const outArea: Box = e > 0 ? [outBox[0] - 0.1, Math.max(outBox[1] - 0.2, busBox[3] + 0.3), outBox[2] + 0.2, Math.min(outBox[3] + 0.6, ARM_WIDTH / 2 - 0.4)] : [outBox[0] - 0.1, Math.max(outBox[1] - 0.6, 0.4 - ARM_WIDTH / 2), outBox[2] + 0.2, Math.min(outBox[3] + 0.2, busBox[1] - 0.3)]
    // die Massefläche reicht bis zum Pull-down, er braucht dann kein eigenes Via
    const rb = a.rp.length ? padBox(a.rp[0], gnd) : null, gArea: Vec2[] = rb ? [{ x: rb[0] + 0.1, y: rb[1] }, { x: gr[0], y: rb[1] }, { x: gr[0], y: gr[1] }, { x: gr[2], y: gr[1] }, { x: gr[2], y: gr[3] }, { x: gr[0], y: gr[3] }, { x: gr[0], y: rb[3] }, { x: rb[0] + 0.1, y: rb[3] }] : rect(gr)
    // Streifen quer über den Armansatz ohne Signalbahnen oben: Das PWM-Signal kreuzt ihn unten, die Akkufläche bleibt ganz
    const inner = Math.min(...all.map(i => box(i)[0])) - 1.4, band: Box = [inner - LANE, -ARM_WIDTH / 2, inner, ARM_WIDTH / 2]
    // drehen und an den Arm setzen
    const m = shape.motors[k], L = Math.hypot(m.x - c.x, m.y - c.y), deg = [45, 135, 225, 315].find(v => { const q = rotate({ x: 1, y: 0 }, v); return Math.hypot(q.x - (m.x - c.x) / L, q.y - (m.y - c.y) / L) < 1e-3 }) ?? 0
    const go = (p: Vec2): Vec2 => { const q = rotate(p, deg); return { x: r3(q.x + c.x), y: r3(q.y + c.y) } }
    for (const i of all) { const p = b.footprints[i].at, q = go(p); b = rotateFootprint(b, i, deg); shift(i, q.x - p.x, q.y - p.y); fixed.push(b.footprints[i].ref) }
    // auf der Seite des Akkupols reicht der Streifen bis an die Gruppe: dort biegt der Strom zu Diode und Stecker ab
    const side: Box = [inner - 0.01, Math.min(0, -e * ARM_WIDTH / 2), inner + 1.3, Math.max(0, -e * ARM_WIDTH / 2)]
    for (const r of [band, side]) lanes.push({ layer: 'F.Cu', poly: rect(r).map(go), keepout: true, bans: ['track', 'via'] })
    pour('F.Cu', a.out, rect(outArea).map(go), 14)
    if (gr[3] > gr[1]) { const net = b.footprints[a.q].pads.find(p => gnd(p.net))!.net; pour('F.Cu', net, gArea.map(go), 13); for (const h of holes) vias.push({ at: go(h), d: 0.6, drill: 0.3, net, stitch: true }) }
  })

  // Funkmodul oben, die Antenne ragt über das Mittelteil hinaus; Lagesensor waagerecht in die Mitte
  const rf = b.footprints.findIndex(isAntenna), top = c.y - o.body / 2
  let low = -Infinity
  if (rf >= 0) {
    b = rotateFootprint(b, rf, -b.footprints[rf].rot)
    for (let k = 0; k < 4 && mouthOf(b.footprints[rf]) !== 'top'; k++) b = rotateFootprint(b, rf, 90)
    const g = partBoxes(b.footprints[rf]), u = g.rects.reduce((p, q) => (q[2] - q[0]) * (q[3] - q[1]) > (p[2] - p[0]) * (p[3] - p[1]) ? q : p), side = g.wings.filter(w => w[3] > u[1] + 0.5).map(w => w[3])
    shift(rf, c.x - (u[0] + u[2]) / 2, top - (side.length ? Math.max(...side) : u[1])); fixed.push(b.footprints[rf].ref)
    low = Math.max(...partBoxes(b.footprints[rf]).rects.map(r => r[3]))
  }
  const imu = b.footprints.findIndex(f => /Sensor_Motion|LSM6|MPU-?\d{4}|ICM-?\d{5}|BMI\d{3}/i.test(fpId(f) + ' ' + f.value))
  if (imu >= 0) { b = rotateFootprint(b, imu, -b.footprints[imu].rot); const u = box(imu), h = (u[3] - u[1]) / 2; shift(imu, c.x - (u[0] + u[2]) / 2, Math.max(c.y, low + h + 1.2) - (u[1] + u[3]) / 2); fixed.push(b.footprints[imu].ref) }

  // Akku unten in der Mitte, Verpolschutz gleich dahinter; dazwischen eine Fläche
  const guard = b.footprints.findIndex(f => /^Q\d/.test(f.ref) && on(f, bus) && !A.some(a => fps[a.q] === f || on(f, a.out)))
  const raw = guard >= 0 ? [...new Set(b.footprints[guard].pads.map(p => p.net))].find(n => n > 0 && n !== bus && !gnd(n) && b.footprints.some(f => /^J\d/.test(f.ref) && on(f, n))) : undefined
  const bat = b.footprints.findIndex(f => /^J\d/.test(f.ref) && f.pads.length <= 6 && on(f, raw ?? bus) && f.pads.some(p => gnd(p.net)))
  if (bat >= 0) {
    const plus = raw ?? bus; b = rotateFootprint(b, bat, -b.footprints[bat].rot)
    for (let k = 0; k < 4 && mouthOf(b.footprints[bat]) !== 'bottom'; k++) b = rotateFootprint(b, bat, 90)
    let u = unite(partBoxes(b.footprints[bat]).rects); shift(bat, c.x - (u[0] + u[2]) / 2, c.y + o.body / 2 - u[3] + (isThru(b.footprints[bat]) ? 0 : -0.3)); fixed.push(b.footprints[bat].ref)
    if (raw !== undefined) {
      turnTo(guard, () => at(guard, n => n === raw).y - at(guard, n => n === bus).y)
      u = unite(partBoxes(b.footprints[bat]).rects); const q = box(guard), p = at(bat, n => n === plus)
      shift(guard, p.x - at(guard, n => n === raw).x, u[1] - 0.5 - q[3]); fixed.push(b.footprints[guard].ref)
      const link = unite([padBox(bat, n => n === raw), padBox(guard, n => n === raw)])
      // Gate-Widerstand quer neben den Gate-Anschluss: nach vorn gestellt sperrt er der Akkufläche den Weg zur Seite
      const gate = b.footprints[guard].pads.find(p => p.net > 0 && p.net !== raw && p.net !== bus && !gnd(p.net)), rg = gate ? b.footprints.findIndex(f => /^R\d/.test(f.ref) && f.pads.length === 2 && on(f, gate.net) && f.pads.some(p => gnd(p.net))) : -1
      if (gate && rg >= 0) {
        const left = gate.at.x < b.footprints[guard].at.x, s = left ? 1 : -1, w = box(guard)
        turnTo(rg, () => s * (at(rg, n => n === gate.net).x - at(rg, gnd).x))
        const r = box(rg); shift(rg, left ? w[0] - r[2] : w[2] - r[0], gate.at.y - (r[1] + r[3]) / 2); fixed.push(b.footprints[rg].ref)
      }
      // der Spalt zwischen Gate-Anschluss und Kühlfläche bleibt frei: Der Strom zwängte sich sonst durch 0,3 mm statt oben herum
      if (gate) { const t = unite([gate].map(p => { const l = padOutline(p); return [Math.min(...l.map(q => q.x)), Math.min(...l.map(q => q.y)), Math.max(...l.map(q => q.x)), Math.max(...l.map(q => q.y))] as Box })), e = padBox(guard, n => n === raw)[1] - 0.12; if (e > t[3]) lanes.push({ layer: 'F.Cu', poly: rect([t[0] - 0.2, t[3], t[2] + 0.2, e]), bans: ['pour'] }) }
      // neben dem Verpolschutz bleibt die Fläche tiefer: Dort biegt der Strom der Akkufläche von seinen Anschlüssen zur Seite ab
      const g = padBox(guard, n => n === raw), y = (g[1] + g[3]) / 2 + 0.3, [x0, x1, y1] = [link[0] - 2.2, link[2] + 1.8, link[3] + 0.2]
      pour('F.Cu', raw, [{ x: g[0] - 0.1, y: g[1] - 0.1 }, { x: g[2] + 0.1, y: g[1] - 0.1 }, { x: g[2] + 0.1, y }, { x: x1, y }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y }, { x: g[0] - 0.1, y }], 14)
    }
  }
  // Unteres Feld zwischen den beiden Armen: Hier verteilt sich der Akkustrom. Der große Pufferkondensator steht links neben dem Stecker,
  // sonst bleibt das Feld frei; Signalbahnen kreuzen es unten, eine einzige Bahn oben schnitte einen Arm von der Fläche ab
  if (!bare && bat >= 0 && guard >= 0 && raw !== undefined) {
    const own: Box[] = [], gnds = (n: number) => gnd(n), fix = () => [bat, guard, ...b.footprints.flatMap((f, i) => fixed.includes(f.ref) && i !== bat && i !== guard && f.at.y > c.y + 4 && Math.abs(f.at.x - c.x) < o.body / 2 && Math.abs(f.at.y - c.y) < o.body / 2 && !A.some(a => [a.j, a.d, a.q, ...a.rs, ...a.rp].includes(i)) ? [i] : [])]
    const lo = c.x - o.body / 2 + LANE, hi = c.x + o.body / 2 - LANE, bot = c.y + o.body / 2, gy = at(guard, n => n === bus).y
    const bulk = b.footprints.map((f, i) => ({ i, a: (box(i)[2] - box(i)[0]) * (box(i)[3] - box(i)[1]) })).filter(x => /^C\d/.test(b.footprints[x.i].ref) && b.footprints[x.i].pads.length === 2 && on(b.footprints[x.i], bus) && b.footprints[x.i].pads.some(p => gnd(p.net)) && x.a > 30).sort((p, q) => q.a - p.a)[0]?.i ?? -1
    if (bulk >= 0) {
      turnTo(bulk, () => at(bulk, n => n === bus).x - at(bulk, gnds).x)
      const r = box(bulk), right = Math.min(...fix().map(i => box(i)[0])) - 1.2, w = r[2] - r[0], h = r[3] - r[1]
      if (right - w > lo + 1 && bot - 0.8 - h > gy - 3) {
        shift(bulk, right - r[2], bot - 0.8 - r[3]); fixed.push(b.footprints[bulk].ref)
        const p = padBox(bulk, gnds), net = b.footprints[bulk].pads.find(q => gnd(q.net))!.net, my = (p[1] + p[3]) / 2
        pour('F.Cu', net, rect([p[0] - 1.1, p[1] - 0.1, p[2] + 0.1, p[3] + 0.1]), 13)
        own.push([p[0] - 1, my - 1.3, p[0] - 0.3, my + 1.3])
        for (const d of [-0.9, 0, 0.9]) vias.push({ at: { x: r3(p[0] - 0.65), y: r3(my + d) }, d: 0.6, drill: 0.3, net, stitch: true })
      }
    }
    const row = fix().filter(i => box(i)[1] < gy + 1 && box(i)[3] > gy - 1 && i !== bulk).map(box), x0 = Math.min(...row.map(r => r[0])) - 0.9, x1 = Math.max(...row.map(r => r[2])) + 0.3
    const strips: Box[] = [[lo, gy - 2.6, hi, gy - 0.8], [lo, gy - 0.8, x0, gy + 0.6], [x1, gy - 0.8, hi, gy + 0.6], [lo, gy + 0.6, hi, bot - 0.5]]
    for (const r of strips.flatMap(q => without(q, own))) lanes.push({ layer: 'F.Cu', poly: rect(r), keepout: true, bans: ['track', 'via'] })
    // Platz für Bauteile gibt es dort nicht: links und rechts der festen Teile
    const free = without([lo, gy - 2.6, hi, bot], b.footprints.flatMap((f, i) => fixed.includes(f.ref) ? [box(i)] : []))
    for (const r of free) lanes.push({ layer: 'F.Cu', poly: rect([r[0] + 0.05, r[1] + 0.05, r[2] - 0.05, r[3] - 0.05]), keepout: true, bans: ['part'] })
  }
  // Gassen an beiden Seiten des Mittelteils: Hier läuft der Strom zu den oberen Armen, Signalbahnen bleiben oben heraus
  if (!bare) lanes.push(...[-1, 1].map((s): Cutout => { const x = c.x + s * o.body / 2, i = x - s * LANE, y0 = c.y - o.body / 2 + 9, y1 = c.y + o.body / 2 - 9; return { layer: 'F.Cu', poly: rect([Math.min(x, i), y0, Math.max(x, i), y1]), keepout: true, bans: ['track', 'via'] } }))
  return { board: { ...b, pourCutouts: [...(b.pourCutouts ?? []).filter(k => k.part || k.sketch || !(k.layer === 'F.Cu' && ['track,via', 'part', 'pour'].includes(k.bans?.join() ?? ''))), ...lanes], pours, vias: [...b.vias, ...vias], edited: true }, fixed, bus: bare ? '' : board.nets[bus] }
}
/** Rechteck ohne die Rechtecke in cut, in Streifen zerlegt */
function without(r: Box, cut: Box[]): Box[] {
  let free: Box[] = [r]
  for (const t of cut) free = free.flatMap(f => t[0] >= f[2] || t[2] <= f[0] || t[1] >= f[3] || t[3] <= f[1] ? [f]
    : ([[f[0], f[1], t[0], f[3]], [t[2], f[1], f[2], f[3]], [Math.max(f[0], t[0]), f[1], Math.min(f[2], t[2]), t[1]], [Math.max(f[0], t[0]), t[3], Math.min(f[2], t[2]), f[3]]] as Box[]).filter(q => q[2] - q[0] > 0.3 && q[3] - q[1] > 0.3))
  return free
}
const isThru = (f: Footprint) => f.pads.some(p => p.type === 'thru')
