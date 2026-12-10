// Schleifenprüfung für Schaltregler (Hot-Loop).
//
// In jedem Schaltregler gibt es eine Schleife, in der der Strom mit jeder Schaltflanke springt (hohes di/dt):
//   Abwärtswandler (Buck): Eingangskondensator → VIN-Pin → oberer Schalter → SW → unterer Schalter bzw. Freilaufdiode
//                          → Masse → zurück zum Massepin des Eingangskondensators.
//   Aufwärtswandler (Boost): SW → Diode bzw. oberer Schalter → Ausgangskondensator → Masse → unterer Schalter (GND-Pin).
// Ihre Fläche bestimmt die Abstrahlung und die Spannungsspitzen am Schaltknoten. Hier wird sie aus dem Layout bestimmt:
// Bauteilrollen aus Pinnamen (Schaltplan/Datenbank) und Netzen, je Teilstück der kürzeste Weg durch das Kupfer des Netzes
// (Leiterbahnen, Vias, Kupferflächen als gerade Verbindung), daraus das Schleifenpolygon. Grundsatz und Hinweise nach
// TI AN-1149 „Layout Guidelines for Switching Power Supplies" (SNVA021C, 2013): Eingangskondensator so nah wie möglich
// am VIN-Pin, Massen von IC, Kondensatoren und Diode dicht beieinander direkt auf die Massefläche, ein Via je 200 mA
// beim Lagenwechsel. Die Flächen-Richtwerte (25 / 75 / 150 mm²) sind geschätzt, nicht aus einer Norm.
import type { Board, Footprint, Pad, Vec2 } from '../model'
import type { Finding } from '../checks'
import { findSeed } from '../parts/db'
import { padRoles } from '../review/voltages'
import { pointInPoly, distToSegment } from '../geom'
import { netCurrents } from '../current/ampacity'
import { refillZones } from '../edit/pour'

export const HOT_LOOP_SOURCE = 'TI AN-1149 „Layout Guidelines for Switching Power Supplies" (SNVA021C, Rev. April 2013), Abschnitte 3 und 5'
/** Richtwerte der Schleifenfläche in mm² – geschätzt (Erfahrungswerte für kompakte Regler bis einige A, keine Norm) */
export const LOOP_LIMITS = { good: 25, ok: 75, bad: 150 }
/** Zuleitung des Eingangskondensators bis zum Pin, ab der ein Hinweis kommt (mm) – geschätzt */
export const CIN_MAX_MM = 3
/** AN-1149: „one standard via per 200 mA" beim Lagenwechsel */
export const AMPS_PER_VIA = 0.2

export interface LoopLeg { from: string; to: string; net: string; pts: Vec2[]; layers: string[]; length: number; vias: number; routed: boolean; inside?: boolean }
export interface HotLoop {
  ref: string; value: string
  topology: 'buck' | 'boost'
  sync: boolean
  status: 'ok' | 'unknown'
  /** Grund, wenn nicht bestimmbar */
  why?: string
  /** beteiligte Bauteile mit Rolle */
  parts: { ref: string; role: string }[]
  legs: LoopLeg[]
  poly: Vec2[]
  area: number
  length: number
  level: 'ok' | 'info' | 'warn'
  hints: string[]
  estimated: string[]
}
export interface HotLoopResult { loops: HotLoop[]; findings: Finding[] }

const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const f1 = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
const GND_RE = /^\/?(GND\w*|[ADPS]GND\w*|VSS\w*|0V|MASSE)$/i
const BOOST_RE = /MT3608|TPS6108\d|TPS6123\d|TPS6102\d|SX1308|XL6009|LM2577|MP3423|LM2735|TPS61170|LM27313|FP6277|SY7208|MP3120|boost|aufwärts|step-?up/i
const BUCK_RE = /TPS54\d|TPS56\d|TPS62\d|TLV62\d|MP1584|MP2307|MP2359|MP1470|LM2596|LM2576|LM2675|AP63\d|AP62\d|SY8089|SY8120|XL4015|XL1509|LMR3\d|LMR1\d|RT8059|MT2492|buck|abwärts|step-?down/i
const MODULE_RE = /K78\d|R-?78|modul|module|TSR\s?1-|OKI-78/i

/** Schaltregler auf der Platine (ohne fertige Module) */
export function isSwitcher(f: Footprint): boolean {
  if (!f.ref || f.pads.length < 4) return false
  const t = `${f.value} ${f.props.LibRef ?? ''} ${f.lib} ${f.props.Description ?? ''}`
  const seed = findSeed(f.value, f.props.LibRef ?? '', f.lib)
  return (seed?.cls === 'switcher' || BOOST_RE.test(t) && /^(U|IC)$/.test(prefix(f)) || BUCK_RE.test(t) && /^(U|IC)$/.test(prefix(f)))
}

// ---------------------------------------------------------------- Weg durch das Kupfer eines Netzes

interface Node { at: Vec2; layers: Set<string>; via?: boolean; key?: string }
interface Graph { nodes: Node[]; adj: { to: number; w: number; layer: string }[][] }

function netGraph(board: Board, net: number): Graph {
  const nodes: Node[] = [], adj: Graph['adj'] = []
  const add = (n: Node) => { nodes.push(n); adj.push([]); return nodes.length - 1 }
  const link = (a: number, b: number, layer: string, w = Math.hypot(nodes[a].at.x - nodes[b].at.x, nodes[a].at.y - nodes[b].at.y)) => { if (a === b) return; adj[a].push({ to: b, w, layer }); adj[b].push({ to: a, w, layer }) }
  const cu = new Set(board.copperLayers)
  const padLayers = (p: Pad) => new Set(p.type === 'thru' ? board.copperLayers : p.layers.filter(l => cu.has(l)))
  const pads: { i: number; p: Pad }[] = []
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net) pads.push({ i: add({ at: p.at, layers: padLayers(p), key: `${f.ref}.${p.num}` }), p })
  const vias: { i: number; r: number }[] = []
  for (const v of board.vias) if (v.net === net) vias.push({ i: add({ at: v.at, layers: new Set(board.copperLayers), via: true }), r: v.d / 2 })
  const ends: { i: number; t: typeof board.tracks[number] }[] = []
  const segs: { a: number; b: number; t: typeof board.tracks[number] }[] = []
  for (const t of board.tracks) if (t.net === net) {
    const a = add({ at: t.a, layers: new Set([t.layer]) }), b = add({ at: t.b, layers: new Set([t.layer]) })
    const len = t.m ? Math.hypot(t.m.x - t.a.x, t.m.y - t.a.y) + Math.hypot(t.b.x - t.m.x, t.b.y - t.m.y) : undefined
    link(a, b, t.layer, len)
    ends.push({ i: a, t }, { i: b, t }); segs.push({ a, b, t })
  }
  const onLayer = (i: number, l: string) => nodes[i].layers.has(l)
  // Endpunkte an Pads, Vias, anderen Endpunkten und auf anderen Bahnen (T-Abzweig)
  for (const e of ends) {
    const at = nodes[e.i].at, w = e.t.w / 2, L = e.t.layer
    for (const { i, p } of pads) if (onLayer(i, L) && Math.hypot(at.x - p.at.x, at.y - p.at.y) <= Math.max(p.size.x, p.size.y) / 2 + w) link(e.i, i, L)
    for (const v of vias) if (Math.hypot(at.x - nodes[v.i].at.x, at.y - nodes[v.i].at.y) <= v.r + w) link(e.i, v.i, L)
    for (const o of ends) if (o.i !== e.i && o.t.layer === L && Math.hypot(at.x - nodes[o.i].at.x, at.y - nodes[o.i].at.y) <= Math.max(w, o.t.w / 2)) link(e.i, o.i, L)
    for (const s of segs) if (s.t !== e.t && s.t.layer === L && !s.t.m && distToSegment(at, s.t.a, s.t.b) <= Math.max(w, s.t.w / 2)) { link(e.i, s.a, L); link(e.i, s.b, L) }
  }
  // Pads, die sich überlappen (z. B. Pad mit Via im Pad)
  for (const { i, p } of pads) for (const v of vias) if (Math.hypot(p.at.x - nodes[v.i].at.x, p.at.y - nodes[v.i].at.y) <= Math.max(p.size.x, p.size.y) / 2) for (const l of nodes[i].layers) link(i, v.i, l)
  // Kupferflächen: alles, was auf derselben Teilfläche liegt, ist gerade verbunden
  for (const z of board.zones) {
    if (z.net !== net) continue
    z.polys.forEach((poly, k) => {
      const inside = nodes.map((_n, i) => i).filter(i => nodes[i].layers.has(z.layer) && pointInPoly(nodes[i].at.x, nodes[i].at.y, poly) && !(z.holes?.[k] ?? []).some(h => pointInPoly(nodes[i].at.x, nodes[i].at.y, h)))
      for (let a = 0; a < inside.length; a++) for (let b = a + 1; b < inside.length; b++) link(inside[a], inside[b], z.layer)
    })
  }
  return { nodes, adj }
}

/** kürzester Weg von Pad zu Pad durch das Kupfer (Lagenwechsel kostet 0,5 mm, damit unnötige Vias nicht gewählt werden) */
function route(board: Board, g: Graph, from: string, to: string, net: string): LoopLeg {
  const s = g.nodes.findIndex(n => n.key === from), t = g.nodes.findIndex(n => n.key === to)
  const straight = (): LoopLeg => ({ from, to, net, pts: s >= 0 && t >= 0 ? [g.nodes[s].at, g.nodes[t].at] : [], layers: [], length: s >= 0 && t >= 0 ? Math.hypot(g.nodes[s].at.x - g.nodes[t].at.x, g.nodes[s].at.y - g.nodes[t].at.y) : 0, vias: 0, routed: false })
  if (s < 0 || t < 0) return straight()
  const n = g.nodes.length
  // Zustand: Knoten × Lage (Index in copperLayers)
  const L = board.copperLayers, nl = L.length
  const dist = new Float64Array(n * nl).fill(Infinity), prev = new Int32Array(n * nl).fill(-1)
  // binärer Heap über (Abstand, Zustand)
  const hk: number[] = [], hv: number[] = []
  const push = (st: number, d: number) => {
    let i = hk.length; hk.push(d); hv.push(st)
    while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= hk[i]) break; [hk[p], hk[i]] = [hk[i], hk[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p }
  }
  const pop = (): number => {
    const top = hv[0], lk = hk.pop()!, lv = hv.pop()!
    if (hk.length) {
      hk[0] = lk; hv[0] = lv
      for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < hk.length && hk[l] < hk[m]) m = l; if (r < hk.length && hk[r] < hk[m]) m = r; if (m === i) break; [hk[m], hk[i]] = [hk[i], hk[m]]; [hv[m], hv[i]] = [hv[i], hv[m]]; i = m }
    }
    return top
  }
  for (let l = 0; l < nl; l++) if (g.nodes[s].layers.has(L[l])) { dist[s * nl + l] = 0; push(s * nl + l, 0) }
  const done = new Uint8Array(n * nl)
  let goal = -1
  while (hk.length) {
    const cur = pop()
    if (done[cur]) continue
    done[cur] = 1
    const u = Math.floor(cur / nl), lu = cur % nl
    if (u === t) { goal = cur; break }
    // Lagenwechsel an Vias und Durchsteck-Pads
    if (g.nodes[u].layers.size > 1) for (let l = 0; l < nl; l++) if (l !== lu && g.nodes[u].layers.has(L[l])) { const st = u * nl + l, d = dist[cur] + 0.5; if (d < dist[st]) { dist[st] = d; prev[st] = cur; push(st, d) } }
    for (const e of g.adj[u]) {
      if (e.layer !== L[lu]) continue
      const st = e.to * nl + lu, d = dist[cur] + e.w
      if (d < dist[st]) { dist[st] = d; prev[st] = cur; push(st, d) }
    }
  }
  if (goal < 0) return straight()
  const states: number[] = []
  for (let c = goal; c >= 0; c = prev[c]) states.unshift(c)
  const pts: Vec2[] = [], layers: string[] = []
  let vias = 0, length = 0
  for (let k = 0; k < states.length; k++) {
    const u = Math.floor(states[k] / nl), l = L[states[k] % nl]
    if (k > 0) {
      const pu = Math.floor(states[k - 1] / nl)
      if (pu === u) { vias++; continue }
      length += Math.hypot(g.nodes[u].at.x - g.nodes[pu].at.x, g.nodes[u].at.y - g.nodes[pu].at.y)
    }
    pts.push(g.nodes[u].at); layers.push(l)
  }
  return { from, to, net, pts, layers, length, vias, routed: true }
}

/** Fläche eines Polygons (Gaußsche Trapezformel, Betrag) */
function shoelace(p: Vec2[]): number {
  let a = 0
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i].x * q.y - q.x * p[i].y }
  return Math.abs(a) / 2
}

// ---------------------------------------------------------------- Rollen

interface Ctx { board: Board; isGnd: (n: number) => boolean; twoPin: (f: Footprint) => [Pad, Pad] | undefined }

function unknown(f: Footprint, topology: HotLoop['topology'], why: string, parts: HotLoop['parts'] = []): HotLoop {
  return { ref: f.ref, value: f.value, topology, sync: false, status: 'unknown', why, parts, legs: [], poly: [], area: 0, length: 0, level: 'info', hints: [], estimated: [] }
}

function analyzeOne(c: Ctx, f: Footprint): HotLoop | undefined {
  const { board, isGnd } = c
  const t = `${f.value} ${f.props.LibRef ?? ''} ${f.lib} ${f.props.Description ?? ''} ${findSeed(f.value, f.props.LibRef ?? '', f.lib)?.desc ?? ''}`
  if (MODULE_RE.test(t)) return undefined
  const roles = padRoles(board, f)
  const role = (p: Pad) => roles.get(p.num) ?? ''
  const pads = f.pads.filter(p => p.type !== 'np_thru' && p.net)
  const net = (n: number) => board.nets[n] ?? ''
  const inductors = board.footprints.filter(x => (prefix(x) === 'L' || /inductor|induktiv/i.test(x.lib)) && c.twoPin(x))
  const caps = board.footprints.filter(x => /^C/i.test(prefix(x)) && c.twoPin(x))
  const diodes = board.footprints.filter(x => prefix(x) === 'D' && c.twoPin(x) && !/LED|zener|TVS|ESD|BZX|SMAJ/i.test(`${x.value} ${x.lib}`))
  const gndPads = pads.filter(p => isGnd(p.net))
  if (!gndPads.length) return unknown(f, 'buck', 'Kein Massepin des Reglers erkannt (Netz GND/PGND)')
  // Schaltknoten: Pinname SW/LX/PH, sonst das Netz zwischen Regler und Spule ohne Kondensator nach Masse
  let swPads = pads.filter(p => /^(SW|LX|PH|SW\d|LX\d)$/.test(role(p)))
  const capToGnd = (n: number) => caps.some(x => { const [a, b] = c.twoPin(x)!; return (a.net === n && isGnd(b.net)) || (b.net === n && isGnd(a.net)) })
  if (!swPads.length) {
    const cand = [...new Set(pads.map(p => p.net))].filter(n => !isGnd(n) && inductors.some(l => c.twoPin(l)!.some(p => p.net === n)) && !capToGnd(n))
    if (cand.length === 1) swPads = pads.filter(p => p.net === cand[0])
  }
  if (!swPads.length) return unknown(f, BOOST_RE.test(t) ? 'boost' : 'buck', 'Schaltknoten (SW/LX) nicht erkennbar: kein Pin dieses Namens und keine eindeutige Spule am Regler')
  const sw = swPads[0].net
  const L = inductors.find(l => c.twoPin(l)!.some(p => p.net === sw))
  if (!L) return unknown(f, BOOST_RE.test(t) ? 'boost' : 'buck', `Keine Spule am Schaltknoten ${net(sw)}`)
  const lOther = c.twoPin(L)!.find(p => p.net !== sw)!.net
  const inPads = pads.filter(p => /^(VIN|IN|PVIN|VIN\d|PVIN\d|VCC|VDD)$/.test(role(p)))
  const topology: HotLoop['topology'] = BOOST_RE.test(t) ? 'boost' : BUCK_RE.test(t) ? 'buck' : inPads.some(p => p.net === lOther) ? 'boost' : 'buck'
  const parts: HotLoop['parts'] = [{ ref: f.ref, role: 'Regler' }, { ref: L.ref, role: 'Spule' }]
  const swDiode = diodes.find(d => { const [a, b] = c.twoPin(d)!; return (a.net === sw || b.net === sw) })
  const estimated: string[] = []
  const nearestCap = (n: number, at: Vec2, exclude?: string) => caps.filter(x => x.ref !== exclude).map(x => { const [a, b] = c.twoPin(x)!; const hot = a.net === n && isGnd(b.net) ? a : b.net === n && isGnd(a.net) ? b : undefined; return hot ? { f: x, hot, gnd: hot === a ? b : a, d: Math.hypot(hot.at.x - at.x, hot.at.y - at.y) } : undefined }).filter(Boolean).sort((p, q) => p!.d - q!.d)[0]
  const key = (fp: Footprint, p: Pad) => `${fp.ref}.${p.num}`
  const graphs = new Map<number, Graph>()
  const leg = (from: string, to: string, n: number) => { if (!graphs.has(n)) graphs.set(n, netGraph(board, n)); return route(board, graphs.get(n)!, from, to, net(n)) }
  const inside = (fp: Footprint, a: Pad, b: Pad, what: string): LoopLeg => ({ from: key(fp, a), to: key(fp, b), net: what, pts: [a.at, b.at], layers: [], length: Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y), vias: 0, routed: true, inside: true })
  const nearestPad = (list: Pad[], at: Vec2) => [...list].sort((p, q) => Math.hypot(p.at.x - at.x, p.at.y - at.y) - Math.hypot(q.at.x - at.x, q.at.y - at.y))[0]
  const legs: LoopLeg[] = []
  let sync: boolean
  if (topology === 'buck') {
    // VIN: Pinname, sonst Reglernetz mit Kondensator nach Masse, das weder SW noch Ausgang (andere Spulenseite) ist
    let vin = inPads.find(p => p.net !== lOther && !isGnd(p.net))?.net
    if (vin === undefined) {
      const cand = [...new Set(pads.map(p => p.net))].filter(n => n !== sw && n !== lOther && !isGnd(n) && capToGnd(n))
      const named = cand.filter(n => /VIN|^\/?IN|VBAT|VCC|KL30|VBUS/i.test(net(n)))
      if (named.length === 1 || cand.length === 1) { vin = (named.length === 1 ? named : cand)[0]; estimated.push(`Eingang ${net(vin)} aus der Beschaltung abgeleitet (kein Pinname VIN)`) }
    }
    if (vin === undefined) return unknown(f, topology, 'Eingangspin (VIN) nicht eindeutig: kein Pinname und mehrere oder keine Netze mit Kondensator nach Masse', parts)
    const vinPad = nearestPad(pads.filter(p => p.net === vin), swPads[0].at)
    const cin = nearestCap(vin, vinPad.at)
    if (!cin) return unknown(f, topology, `Kein Eingangskondensator zwischen ${net(vin)} und Masse gefunden`, parts)
    parts.push({ ref: cin.f.ref, role: 'C_in' })
    sync = !swDiode
    legs.push(leg(key(cin.f, cin.hot), key(f, vinPad), vin))
    if (sync) {
      const g = nearestPad(gndPads, vinPad.at)
      legs.push(inside(f, vinPad, g, 'im Regler (oberer und unterer Schalter)'))
      legs.push(leg(key(f, g), key(cin.f, cin.gnd), g.net))
    } else {
      const [da, db] = c.twoPin(swDiode!)!
      const dSw = da.net === sw ? da : db, dGnd = dSw === da ? db : da
      if (!isGnd(dGnd.net)) return unknown(f, topology, `Diode ${swDiode!.ref} am Schaltknoten geht nicht nach Masse`, parts)
      parts.push({ ref: swDiode!.ref, role: 'Freilaufdiode' })
      const swp = nearestPad(swPads, dSw.at)
      legs.push(inside(f, vinPad, swp, 'im Regler (Schalter)'))
      legs.push(leg(key(f, swp), key(swDiode!, dSw), sw))
      legs.push(inside(swDiode!, dSw, dGnd, 'Diode'))
      legs.push(leg(key(swDiode!, dGnd), key(cin.f, cin.gnd), dGnd.net))
    }
    legs.push(inside(cin.f, cin.gnd, cin.hot, 'C_in'))
  } else {
    // Boost: Ausgang über Diode (Anode SW) oder Pin VOUT (synchron)
    sync = !swDiode
    let outPad: Pad | undefined, outNet: number, startKey: string
    const swp = swPads[0]
    if (!sync) {
      const [da, db] = c.twoPin(swDiode!)!
      const dSw = da.net === sw ? da : db, dOut = dSw === da ? db : da
      outNet = dOut.net
      parts.push({ ref: swDiode!.ref, role: 'Diode' })
      const cout = nearestCap(outNet, dOut.at)
      if (!cout) return unknown(f, topology, `Kein Ausgangskondensator zwischen ${net(outNet)} und Masse gefunden`, parts)
      parts.push({ ref: cout.f.ref, role: 'C_out' })
      const g = nearestPad(gndPads, swp.at)
      legs.push(leg(key(f, swp), key(swDiode!, dSw), sw))
      legs.push(inside(swDiode!, dSw, dOut, 'Diode'))
      legs.push(leg(key(swDiode!, dOut), key(cout.f, cout.hot), outNet))
      legs.push(inside(cout.f, cout.hot, cout.gnd, 'C_out'))
      legs.push(leg(key(cout.f, cout.gnd), key(f, g), g.net))
      legs.push(inside(f, g, swp, 'im Regler (unterer Schalter)'))
      startKey = key(f, swp)
    } else {
      outPad = pads.find(p => /^(VOUT|OUT|VO)$/.test(role(p)))
      if (!outPad) return unknown(f, topology, 'Synchroner Aufwärtswandler ohne erkennbaren Ausgangspin (VOUT) – Pinnamen fehlen', parts)
      outNet = outPad.net
      const cout = nearestCap(outNet, outPad.at)
      if (!cout) return unknown(f, topology, `Kein Ausgangskondensator zwischen ${net(outNet)} und Masse gefunden`, parts)
      parts.push({ ref: cout.f.ref, role: 'C_out' })
      const g = nearestPad(gndPads, outPad.at)
      legs.push(inside(f, swp, outPad, 'im Regler (oberer Schalter)'))
      legs.push(leg(key(f, outPad), key(cout.f, cout.hot), outNet))
      legs.push(inside(cout.f, cout.hot, cout.gnd, 'C_out'))
      legs.push(leg(key(cout.f, cout.gnd), key(f, g), g.net))
      legs.push(inside(f, g, swp, 'im Regler (unterer Schalter)'))
      startKey = key(f, swp)
    }
    void startKey
  }
  const poly: Vec2[] = []
  for (const l of legs) for (const p of l.pts) { const q = poly[poly.length - 1]; if (!q || Math.hypot(q.x - p.x, q.y - p.y) > 1e-6) poly.push(p) }
  const area = shoelace(poly), length = legs.reduce((s, l) => s + l.length, 0)
  const hints: string[] = []
  const unrouted = legs.filter(l => !l.routed)
  if (unrouted.length) { hints.push(`Nicht verlegt: ${unrouted.map(l => `${l.from} → ${l.to} (${l.net})`).join(', ')} – als Luftlinie gerechnet.`); estimated.push('Luftlinie für unverlegte Teilstücke') }
  const first = legs.find(l => !l.inside)
  if (topology === 'buck' && first && first.length > CIN_MAX_MM) {
    const pin = first.to.split('.')[1]
    hints.push(`${first.from.split('.')[0]} (C_in) näher an Pin ${pin} (${first.net}) von ${f.ref} setzen: Zuleitung ${f1(first.length)} mm (Richtwert unter ${CIN_MAX_MM} mm, geschätzt; AN-1149: „so nah wie möglich am VIN-Pin").`)
  }
  const amps = netCurrents(board)
  const ampsOf = (n: string) => amps.get(board.nets.indexOf(n))?.current
  for (const l of legs.filter(x => !x.inside && x.vias > 0)) {
    const i = ampsOf(l.net)
    const need = i ? Math.ceil(i / AMPS_PER_VIA) : undefined
    const g = GND_RE.test(l.net.replace(/^\//, ''))
    hints.push(`${g ? 'Rückweg' : 'Teilstück'} ${l.from} → ${l.to} (${l.net}) wechselt ${l.vias}× die Lage${g ? ' über die Masselage' : ''}${need ? ` – bei ${f1(i!, 2)} A nach AN-1149 (ein Via je 200 mA) mindestens ${need} Vias je Übergang vorsehen` : ' – mehrere Vias parallel direkt an den Pads setzen (AN-1149: ein Via je 200 mA)'}.`)
  }
  const gndLeg = legs.filter(l => !l.inside && GND_RE.test(l.net.replace(/^\//, ''))).sort((a, b) => b.length - a.length)[0]
  if (gndLeg && gndLeg.length > 5) hints.push(`Massen von ${gndLeg.from.split('.')[0]} und ${gndLeg.to.split('.')[0]} liegen ${f1(gndLeg.length)} mm auseinander – AN-1149: Massen von IC, Kondensatoren und Diode dicht beieinander direkt auf die Massefläche.`)
  if (area > LOOP_LIMITS.ok) hints.push(topology === 'buck' ? `Schleife verkleinern: C_in, ${sync ? f.ref : `${f.ref} und die Diode`} enger zusammen, die Masse von C_in auf kürzestem Weg zum ${sync ? 'Massepin' : 'Diodenanschluss'}.` : `Schleife verkleinern: ${sync ? f.ref : 'Diode'} und C_out enger zusammen, Masse von C_out auf kürzestem Weg zum Massepin von ${f.ref}.`)
  const level: HotLoop['level'] = area > LOOP_LIMITS.ok ? 'warn' : area > LOOP_LIMITS.good || hints.length ? 'info' : 'ok'
  estimated.push(`Bewertung der Fläche nach Richtwerten ${LOOP_LIMITS.good} / ${LOOP_LIMITS.ok} mm² (geschätzt)`)
  if (legs.some(l => l.inside)) estimated.push('Weg im Bauteil als gerade Linie zwischen den Pads')
  return { ref: f.ref, value: f.value, topology, sync, status: 'ok', parts, legs, poly, area, length, level, hints, estimated }
}

export function analyzeHotLoops(input: Board): HotLoopResult {
  // Kupferflächen als Vorgabe, aber (noch) nicht gefüllt: für den Weg des Rückstroms füllen
  const board = input.pours?.length && !input.zones.some(z => z.pour !== undefined) ? refillZones(input).board : input
  const gnd = new Set<number>()
  board.nets.forEach((n, i) => { if (i && GND_RE.test(n.replace(/^\//, ''))) gnd.add(i) })
  const c: Ctx = {
    board, isGnd: n => gnd.has(n),
    twoPin: f => { const ps = f.pads.filter(p => p.type !== 'np_thru' && p.net); const nets = new Set(ps.map(p => p.net)); return nets.size === 2 ? [ps[0], ps.find(p => p.net !== ps[0].net)!] : undefined }
  }
  const loops: HotLoop[] = []
  for (const f of board.footprints) if (isSwitcher(f)) { const l = analyzeOne(c, f); if (l) loops.push(l) }
  const findings: Finding[] = loops.map(l => {
    const kind = l.topology === 'buck' ? 'Abwärtswandler' : 'Aufwärtswandler'
    if (l.status === 'unknown') return { severity: 'info' as const, category: 'EMV' as const, title: `${l.ref}: Schaltschleife nicht bestimmbar`, detail: `${l.value} (${kind}): ${l.why}.`, refs: [l.ref] }
    return {
      severity: l.level, category: 'EMV' as const, refs: l.parts.map(p => p.ref), source: HOT_LOOP_SOURCE,
      title: `${l.ref}: Schaltschleife ${f1(l.area, 0)} mm², ${f1(l.length, 0)} mm`,
      detail: `${kind}${l.sync ? ' (synchron)' : ' mit Diode'}: ${l.parts.map(p => `${p.ref} = ${p.role}`).join(', ')}. ${l.hints.join(' ') || 'Kompakt.'} Richtwerte ${LOOP_LIMITS.good}/${LOOP_LIMITS.ok} mm² geschätzt.`,
      at: l.poly[0]
    }
  })
  return { loops, findings }
}

export function hotLoopMarkdown(r: HotLoopResult): string {
  if (!r.loops.length) return 'Keine Schaltregler erkannt.'
  const L = ['# Schaltschleifen (Hot-Loop)', '', `Grundsatz nach ${HOT_LOOP_SOURCE}; Flächen-Richtwerte ${LOOP_LIMITS.good}/${LOOP_LIMITS.ok} mm² geschätzt.`, '']
  for (const l of r.loops) {
    L.push(`## ${l.ref} (${l.value}) – ${l.topology === 'buck' ? 'Abwärtswandler' : 'Aufwärtswandler'}${l.sync ? ', synchron' : ', mit Diode'}`)
    if (l.status === 'unknown') { L.push(`Nicht bestimmbar: ${l.why}`, ''); continue }
    L.push(`- Fläche ${f1(l.area)} mm², Länge ${f1(l.length)} mm`, `- Bauteile: ${l.parts.map(p => `${p.ref} (${p.role})`).join(', ')}`)
    for (const g of l.legs) L.push(`- ${g.from} → ${g.to}: ${g.inside ? g.net : `${g.net}, ${f1(g.length)} mm${g.vias ? `, ${g.vias} Lagenwechsel` : ''}${g.routed ? '' : ' (nicht verlegt)'}`}`)
    for (const h of l.hints) L.push(`- Hinweis: ${h}`)
    L.push('')
  }
  return L.join('\n')
}
