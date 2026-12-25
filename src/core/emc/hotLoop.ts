// Schleifenprüfung für Schaltregler (Hot-Loop).
//
// In jedem Schaltregler gibt es eine Schleife, in der der Strom mit jeder Schaltflanke springt (hohes di/dt):
//   Abwärtswandler (Buck): Eingangskondensator → VIN-Pin → oberer Schalter → SW → unterer Schalter bzw. Freilaufdiode
//                          → Masse → zurück zum Massepin des Eingangskondensators.
//   Aufwärtswandler (Boost): SW → Diode bzw. oberer Schalter → Ausgangskondensator → Masse → unterer Schalter (GND-Pin).
// Ihre Fläche bestimmt die Abstrahlung und die Spannungsspitzen am Schaltknoten. Hier wird sie aus dem Layout bestimmt:
// Bauteilrollen aus Pinnamen (Schaltplan/Datenbank) und Netzen, je Teilstück der kürzeste Weg durch das wirkliche Kupfer des
// Netzes (copperPath.ts: um Schlitze und Freistellungen herum, über Vias in die Nachbarlage), daraus die Fläche: in der
// Draufsicht umschlossen und senkrecht zwischen den Lagen. Dazu die Induktivität der Schleife aus einer Feldrechnung
// (loopL.ts), denn sie bestimmt die Spannungsspitze: U = L · di/dt. Grundsatz und Hinweise nach
// TI AN-1149 „Layout Guidelines for Switching Power Supplies" (SNVA021C, 2013): Eingangskondensator so nah wie möglich
// am VIN-Pin, Massen von IC, Kondensatoren und Diode dicht beieinander direkt auf die Massefläche, ein Via je 200 mA
// beim Lagenwechsel. Die Flächen-Richtwerte (25 / 75 / 150 mm²) sind geschätzt, nicht aus einer Norm.
import { isPin, viaOn } from '../model'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import type { Finding } from '../checks'
import type { Basis } from '../calc/basis'
import { findSeed } from '../parts/db'
import { padRoles } from '../review/voltages'
import { dist } from '../geom'
import { netCurrents, VIA_GROUP } from '../current/ampacity'
import { GND_RE } from '../netNames'
import { refillZones } from '../edit/pour'
import { layerDepths, stackupOf } from '../stackup'
import { copperPath, loopSurface } from './copperPath'
import { loopInductance, type LoopInductance, type LoopPart } from './loopBoard'

export const HOT_LOOP_SOURCE = 'TI AN-1149 „Layout Guidelines for Switching Power Supplies" (SNVA021C, Rev. April 2013), Abschnitte 3 und 5'
/** Richtwerte der Schleifenfläche in mm² – geschätzt (Erfahrungswerte für kompakte Regler bis einige A, keine Norm) */
export const LOOP_LIMITS = { good: 25, ok: 75, bad: 150 }
/** Zuleitung des Eingangskondensators bis zum Pin, ab der ein Hinweis kommt (mm) – geschätzt */
export const CIN_MAX_MM = 3
/** AN-1149: „one standard via per 200 mA" beim Lagenwechsel */
export const AMPS_PER_VIA = 0.2

export interface LoopLeg {
  from: string; to: string; net: string; pts: Vec2[]; layers: string[]; length: number; vias: number; routed: boolean; inside?: boolean
  /** Lagenwechsel: Ort und Zahl der Vias, die dort nebeneinander dieselben Lagen verbinden */
  changes?: { at: Vec2; from: string; to: string; parallel: number }[]
}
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
  /** Fläche der Schleife in mm²: Draufsicht (plan) und senkrecht zwischen den Lagen (upright) zusammen */
  area: number
  plan?: number; upright?: number
  basis?: Basis
  /** Induktivität der Schleife; wird erst beim Lesen gerechnet (etwa 0,5 bis 3 s) */
  readonly inductance?: LoopInductance
  length: number
  level: 'ok' | 'info' | 'warn'
  hints: string[]
  estimated: string[]
}
export interface HotLoopResult { loops: HotLoop[]; findings: Finding[] }

const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const f1 = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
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

// ---------------------------------------------------------------- Rollen

interface Ctx { board: Board; isGnd: (n: number) => boolean }

/** Pads eines Bauteils auf einem Netz */
const on = (f: Footprint, net: number) => f.pads.filter(p => isPin(p) && p.net === net)
/** Bauteil mit genau zwei Netzen (auch mit mehr als zwei Pads, z. B. Diode im DPAK); welches Pad zählt, entscheidet der Weg */
function twoNets(f: Footprint): [number, number] | undefined {
  const n = [...new Set(f.pads.filter(p => isPin(p) && p.net).map(p => p.net))]
  return n.length === 2 ? [n[0], n[1]] : undefined
}
const CAP_RE = /^(C|CE|CP|EC|CIN|COUT|CI|CO|CB|CD|CBYP)$/
/** Schutz- und Z-Dioden, LEDs: führen den Strom des Reglers nicht. Bauform (z. B. SMF) steht oft im Footprint, darum nur am Anfang des Werts. */
const NO_SWITCH_DIODE = /LED|zener|TVS|ESD|BZ[XTVG]\d|MM[SB]Z|MM\dZ|1N47\d\d|TransZorb|suppressor/i
const TVS_VALUE = /^(P\d+SM|SM[ABCDF]J|SMF\d|P6KE|P4KE|1\.5KE|5KP|SP05|USBLC|PRTR)/i
/** Nächstes Pad-Paar zweier Bauteile auf einem Netz: Dort läuft der schnelle Strom über */
function closest(a: Pad[], b: Pad[]): [Pad, Pad] | undefined {
  let best: [Pad, Pad] | undefined, d = Infinity
  for (const p of a) for (const q of b) { const e = dist(p.at, q.at); if (e < d) { d = e; best = [p, q] } }
  return best
}
/** Glied der Schleife: Der Strom geht auf Netz `in` hinein und auf `out` heraus */
interface Elem { f: Footprint; in: number; out: number; what: string; role?: string }

function unknown(f: Footprint, topology: HotLoop['topology'], why: string, parts: HotLoop['parts'] = []): HotLoop {
  return { ref: f.ref, value: f.value, topology, sync: false, status: 'unknown', why, parts, legs: [], poly: [], area: 0, length: 0, level: 'info', hints: [], estimated: [] }
}

function analyzeOne(c: Ctx, f: Footprint): HotLoop | undefined {
  const { board, isGnd } = c
  const t = `${f.value} ${f.props.LibRef ?? ''} ${f.lib} ${f.props.Description ?? ''} ${findSeed(f.value, f.props.LibRef ?? '', f.lib)?.desc ?? ''}`
  if (MODULE_RE.test(t)) return undefined
  const roles = padRoles(board, f)
  const role = (p: Pad) => roles.get(p.num) ?? ''
  const pads = f.pads.filter(p => isPin(p) && p.net)
  const net = (n: number) => board.nets[n] ?? ''
  const inductors = board.footprints.filter(x => (prefix(x) === 'L' || /inductor|induktiv/i.test(x.lib)) && twoNets(x))
  const caps = board.footprints.filter(x => CAP_RE.test(prefix(x)) && !x.dnp && twoNets(x))
  const diodes = board.footprints.filter(x => prefix(x) === 'D' && !x.dnp && twoNets(x) && !NO_SWITCH_DIODE.test(`${x.value} ${x.lib}`) && !TVS_VALUE.test(x.value))
  const gndPads = pads.filter(p => isGnd(p.net))
  if (!gndPads.length) return unknown(f, 'buck', 'Kein Massepin des Reglers erkannt (Netz GND/PGND)')
  // Schaltknoten: Pinname SW/LX/PH, sonst das Netz zwischen Regler und Spule ohne Kondensator nach Masse
  let swPads = pads.filter(p => /^(SW|LX|PH|SW\d|LX\d)$/.test(role(p)))
  const capToGnd = (n: number) => caps.some(x => { const [a, b] = twoNets(x)!; return (a === n && isGnd(b)) || (b === n && isGnd(a)) })
  if (!swPads.length) {
    const cand = [...new Set(pads.map(p => p.net))].filter(n => !isGnd(n) && inductors.some(l => twoNets(l)!.includes(n)) && !capToGnd(n))
    if (cand.length === 1) swPads = pads.filter(p => p.net === cand[0])
  }
  if (!swPads.length) return unknown(f, BOOST_RE.test(t) ? 'boost' : 'buck', 'Schaltknoten (SW/LX) nicht erkennbar: kein Pin dieses Namens und keine eindeutige Spule am Regler')
  const sw = swPads[0].net
  const L = inductors.find(l => twoNets(l)!.includes(sw))
  if (!L) return unknown(f, BOOST_RE.test(t) ? 'boost' : 'buck', `Keine Spule am Schaltknoten ${net(sw)}`)
  const lOther = twoNets(L)!.find(n => n !== sw)!
  const inPads = pads.filter(p => /^(VIN|IN|PVIN|VIN\d|PVIN\d|VCC|VDD)$/.test(role(p)))
  const topology: HotLoop['topology'] = BOOST_RE.test(t) ? 'boost' : BUCK_RE.test(t) ? 'buck' : inPads.some(p => p.net === lOther) ? 'boost' : 'buck'
  const parts: HotLoop['parts'] = [{ ref: f.ref, role: 'Regler' }, { ref: L.ref, role: 'Spule' }]
  const swNear = (list: Footprint[]) => list.map(x => ({ x, d: Math.min(...on(x, sw).flatMap(p => swPads.map(q => dist(p.at, q.at)))) })).sort((p, q) => p.d - q.d)[0]?.x
  const swDiode = swNear(diodes.filter(d => twoNets(d)!.includes(sw)))
  // Externe Schalter: Transistoren am Schaltknoten (Regler ohne eingebaute Leistungsstufe)
  const fets = board.footprints.filter(x => /^(Q|T|M|V|VT)$/.test(prefix(x)) && !x.dnp && on(x, sw).length)
  const fet = (n: (net: number) => boolean) => swNear(fets.filter(x => x.pads.some(p => isPin(p) && p.net && n(p.net))))
  const netOn = (x: Footprint, ok: (net: number) => boolean) => x.pads.find(p => isPin(p) && p.net && ok(p.net))!.net
  const estimated: string[] = []
  const nearestCap = (n: number, at: Vec2) => caps.map(x => { const [a, b] = twoNets(x)!, g = a === n && isGnd(b) ? b : b === n && isGnd(a) ? a : undefined; return g === undefined ? undefined : { f: x, gnd: g, d: Math.min(...on(x, n).map(p => dist(p.at, at))) } }).filter(Boolean).sort((p, q) => p!.d - q!.d)[0]
  const nearestPad = (list: Pad[], at: Vec2) => [...list].sort((p, q) => dist(p.at, at) - dist(q.at, at))[0]
  const key = (fp: Footprint, p: Pad) => `${fp.ref}.${p.num}`
  let chain: Elem[], sync: boolean, stage: string
  if (topology === 'buck') {
    // VIN: Pinname, sonst Reglernetz mit Kondensator nach Masse, das weder SW noch Ausgang (andere Spulenseite) ist
    let vin = inPads.find(p => p.net !== lOther && !isGnd(p.net))?.net
    if (vin === undefined) {
      const cand = [...new Set(pads.map(p => p.net))].filter(n => n !== sw && n !== lOther && !isGnd(n) && capToGnd(n))
      const named = cand.filter(n => /VIN|^\/?IN|VBAT|VCC|KL30|VBUS/i.test(net(n)))
      if (named.length === 1 || cand.length === 1) { vin = (named.length === 1 ? named : cand)[0]; estimated.push(`Eingang ${net(vin)} aus der Beschaltung abgeleitet (kein Pinname VIN)`) }
    }
    if (vin === undefined) return unknown(f, topology, 'Eingangspin (VIN) nicht eindeutig: kein Pinname und mehrere oder keine Netze mit Kondensator nach Masse', parts)
    const input = vin, qh = fet(n => n === input), ql = fet(isGnd)
    if (fets.length && !qh) return unknown(f, topology, `Transistor ${fets[0].ref} liegt am Schaltknoten, aber nicht direkt an ${net(input)} – vermutlich ein Messwiderstand oder ein anderer Schalter dazwischen`, parts)
    const high = qh ?? f
    if (swDiode && !ql) {
      if (!twoNets(swDiode)!.some(isGnd)) return unknown(f, topology, `Diode ${swDiode.ref} am Schaltknoten geht nicht nach Masse`, parts)
    } else if (qh && !ql) return unknown(f, topology, `Zu ${qh.ref} fehlt der untere Schalter oder die Freilaufdiode zwischen ${net(sw)} und Masse`, parts)
    const at = nearestPad(on(high, input), nearestPad(on(high, sw).length ? on(high, sw) : swPads, swPads[0].at).at)
    const cin = nearestCap(input, at.at)
    if (!cin) return unknown(f, topology, `Kein Eingangskondensator zwischen ${net(input)} und Masse gefunden`, parts)
    const low = ql ?? swDiode ?? f, gnd = low === f ? nearestPad(gndPads, at.at).net : netOn(low, isGnd)
    sync = !!ql || !swDiode; stage = low === f ? f.ref : `${high.ref} und ${low === swDiode ? 'die Diode' : low.ref}`
    chain = [
      { f: cin.f, in: cin.gnd, out: input, what: 'C_in', role: 'C_in' },
      { f: high, in: input, out: sw, what: high === f ? 'im Regler (Schalter)' : 'oberer Schalter', role: high === f ? undefined : 'oberer Schalter' },
      { f: low, in: sw, out: gnd, what: low === swDiode ? 'Diode' : low === f ? 'im Regler (unterer Schalter)' : 'unterer Schalter', role: low === swDiode ? 'Freilaufdiode' : low === f ? undefined : 'unterer Schalter' },
    ]
  } else {
    // Boost: Ausgang über Diode (Anode SW) oder Pin VOUT (synchron)
    const ql = fet(isGnd), qh = fet(n => !isGnd(n) && capToGnd(n))
    if (fets.length && !ql) return unknown(f, topology, `Transistor ${fets[0].ref} liegt am Schaltknoten, aber nicht direkt an Masse – vermutlich ein Messwiderstand dazwischen`, parts)
    const low = ql ?? f, high = qh ?? swDiode ?? f
    if (high === swDiode && twoNets(swDiode)!.some(isGnd)) return unknown(f, topology, `Diode ${swDiode.ref} geht vom Schaltknoten ${net(sw)} nach Masse, das passt nicht zu einem Aufwärtswandler – vermutlich abwärts oder invertierend beschaltet`, parts)
    if (ql && high === f) return unknown(f, topology, `Zu ${ql.ref} fehlt die Diode oder der obere Schalter am Schaltknoten ${net(sw)}`, parts)
    const outPad = pads.find(p => /^(VOUT|OUT|VO)$/.test(role(p)))
    if (high === f && !outPad) return unknown(f, topology, 'Synchroner Aufwärtswandler ohne erkennbaren Ausgangspin (VOUT) – Pinnamen fehlen', parts)
    const out = high === f ? outPad!.net : high === swDiode ? twoNets(swDiode)!.find(n => n !== sw)! : netOn(high, n => !isGnd(n) && n !== sw && capToGnd(n))
    const at = nearestPad(on(high, out), on(low, sw)[0]?.at ?? swPads[0].at)
    const cout = nearestCap(out, at.at)
    if (!cout) return unknown(f, topology, `Kein Ausgangskondensator zwischen ${net(out)} und Masse gefunden`, parts)
    const gnd = low === f ? nearestPad(gndPads, high === f ? at.at : swPads[0].at).net : netOn(low, isGnd)
    sync = high !== swDiode; stage = high === f ? f.ref : high === swDiode ? 'Diode' : high.ref
    chain = [
      { f: low, in: gnd, out: sw, what: low === f ? 'im Regler (unterer Schalter)' : 'unterer Schalter', role: low === f ? undefined : 'unterer Schalter' },
      { f: high, in: sw, out, what: high === swDiode ? 'Diode' : high === f ? 'im Regler (oberer Schalter)' : 'oberer Schalter', role: high === swDiode ? 'Diode' : high === f ? undefined : 'oberer Schalter' },
      { f: cout.f, in: out, out: cout.gnd, what: 'C_out', role: 'C_out' },
    ]
  }
  // Beide Schalter in einem Gehäuse: Der Strom geht innen von einem zum anderen, nicht über den SW-Pin
  chain = chain.flatMap((e, i) => i && chain[i - 1].f === e.f ? [] : chain[i + 1]?.f === e.f ? [{ ...e, out: chain[i + 1].out, what: e.f === f ? 'im Regler (oberer und unterer Schalter)' : 'beide Schalter', role: e.role && 'beide Schalter' }] : [e])
  for (const e of chain) if (e.role) parts.push({ ref: e.f.ref, role: e.role })
  // Netz am Übergang: Masse kann bei Regler und Kondensator verschieden heißen (GND/PGND) – dann sind sie im Kupfer nicht verbunden
  const links = chain.map((e, i) => { const n = chain[(i + 1) % chain.length]; return { e, n, pads: closest(on(e.f, e.out), on(n.f, e.out).length ? on(n.f, e.out) : on(n.f, n.in)) } })
  if (links.some(l => !l.pads)) return unknown(f, topology, 'Anschlüsse der Schleife nicht vollständig erkannt', parts)
  const legs: LoopLeg[] = [], path: { x: number; y: number; z: number }[] = [], strips: LoopPart[] = []
  const depth = layerDepths(board), zOf = (l: string) => depth[Math.max(0, board.copperLayers.indexOf(l))]
  const sideZ = (fp: Footprint) => fp.side === 'bottom' ? depth[depth.length - 1] : depth[0]
  links.forEach(({ e, n, pads: ps }, i) => {
    const [p, q] = ps!, way = p.net === q.net ? copperPath(board, p.net, p, q) : undefined
    const changes = way?.changes.map(c => ({ ...c, parallel: board.vias.filter(v => v.net === p.net && dist(v.at, c.at) <= VIA_GROUP && viaOn(v, c.from, board) && viaOn(v, c.to, board)).length }))
    legs.push(way ? { from: key(e.f, p), to: key(n.f, q), net: net(p.net), pts: way.pts, layers: way.layers, length: way.length, vias: way.changes.length, routed: true, changes }
      : { from: key(e.f, p), to: key(n.f, q), net: p.net === q.net ? net(p.net) : `${net(p.net)}/${net(q.net)}`, pts: [p.at, q.at], layers: [], length: dist(p.at, q.at), vias: 0, routed: false })
    if (way) way.pts.forEach((v, k) => path.push({ ...v, z: zOf(way.layers[k]) })); else path.push({ ...p.at, z: sideZ(e.f) }, { ...q.at, z: sideZ(n.f) })
    const o = links[(i + 1) % links.length].pads![0]
    legs.push({ from: key(n.f, q), to: key(n.f, o), net: n.what, pts: [q.at, o.at], layers: [], length: dist(q.at, o.at), vias: 0, routed: true, inside: true })
    strips.push({ ref: n.f.ref, a: q, b: o, side: n.f.side })
  })
  const poly: Vec2[] = []
  for (const l of legs) for (const p of l.pts) { const q = poly[poly.length - 1]; if (!q || dist(q, p) > 1e-6) poly.push(p) }
  const { plan, upright, total: area } = loopSurface(path), length = legs.reduce((s, l) => s + l.length, 0)
  const hints: string[] = []
  const unrouted = legs.filter(l => !l.routed)
  if (unrouted.length) { hints.push(`Nicht verlegt: ${unrouted.map(l => `${l.from} → ${l.to} (${l.net})`).join(', ')} – als Luftlinie gerechnet, die Fläche ist damit nur ein Anhalt.`); estimated.push('Luftlinie für unverlegte Teilstücke') }
  const first = legs.find(l => !l.inside)
  if (topology === 'buck' && first && first.length > CIN_MAX_MM) {
    const pin = first.to.split('.')[1]
    hints.push(`${first.from.split('.')[0]} (C_in) näher an Pin ${pin} (${first.net}) von ${f.ref} setzen: Zuleitung ${f1(first.length)} mm (Richtwert unter ${CIN_MAX_MM} mm, geschätzt; AN-1149: „so nah wie möglich am VIN-Pin").`)
  }
  const amps = netCurrents(board)
  const ampsOf = (n: string) => amps.get(board.nets.indexOf(n))?.current
  for (const l of legs.filter(x => !x.inside && x.vias > 0)) {
    const i = ampsOf(l.net), have = Math.min(...l.changes!.map(c => c.parallel))
    const need = i ? Math.ceil(i / AMPS_PER_VIA - 1e-9) : undefined
    if (have >= (need ?? 2)) continue // genug Vias nebeneinander
    const g = GND_RE.test(l.net)
    hints.push(`${g ? 'Rückweg' : 'Teilstück'} ${l.from} → ${l.to} (${l.net}) wechselt ${l.vias}× die Lage${g ? ' über die Masselage' : ''}${need ? ` mit ${have === 1 ? 'einem Via' : `${have} Vias nebeneinander`} – bei ${f1(i!, 2)} A auf diesem Netz nach AN-1149 (ein Via je 200 mA) mindestens ${need} Vias je Übergang vorsehen` : ` mit ${have === 1 ? 'einem Via' : `${have} Vias`} – mehrere Vias parallel direkt an den Pads setzen (AN-1149: ein Via je 200 mA)`}.`)
  }
  const gndLeg = legs.filter(l => !l.inside && GND_RE.test(l.net)).sort((a, b) => b.length - a.length)[0]
  if (gndLeg && gndLeg.length > 5) hints.push(`Massen von ${gndLeg.from.split('.')[0]} und ${gndLeg.to.split('.')[0]} liegen ${f1(gndLeg.length)} mm auseinander – AN-1149: Massen von IC, Kondensatoren und Diode dicht beieinander direkt auf die Massefläche.`)
  if (area > LOOP_LIMITS.ok) hints.push(topology === 'buck' ? `Schleife verkleinern: C_in, ${stage} enger zusammen, die Masse von C_in auf kürzestem Weg zum ${stage.includes('Diode') ? 'Diodenanschluss' : 'Massepin'}.` : `Schleife verkleinern: ${stage} und C_out enger zusammen, Masse von C_out auf kürzestem Weg zum Massepin von ${chain[0].f.ref}.`)
  const level: HotLoop['level'] = area > LOOP_LIMITS.ok ? 'warn' : area > LOOP_LIMITS.good || hints.length ? 'info' : 'ok'
  estimated.push(`Bewertung der Fläche nach Richtwerten ${LOOP_LIMITS.good} / ${LOOP_LIMITS.ok} mm² (geschätzt)`)
  if (legs.some(l => l.inside)) estimated.push('Weg im Bauteil als gerade Linie zwischen den Pads')
  const st = stackupOf(board), inner = legs.some(l => l.layers.some(x => x !== 'F.Cu' && x !== 'B.Cu'))
  if (board.zones.some(z => z.filled === false && legs.some(l => l.net === net(z.net)))) estimated.push('Kupferflächen noch nicht gefüllt, der Umriss zählt als Kupfer')
  const basis: Basis = {
    method: 'Kürzester Weg durch das Kupfer jedes Netzes, Fläche in der Draufsicht und zwischen den Lagen',
    inputs: [
      { name: 'Bauteilrollen', value: parts.map(p => `${p.ref} = ${p.role}`).join(', '), trust: 'gerechnet', source: 'Netze und Pinnamen' },
      ...(upright > 0 ? [{ name: 'Lagenaufbau', value: `${st.name}`, trust: st.assumed ? 'geschaetzt' as const : 'platine' as const, ask: st.assumed && inner ? 'Mit welchem Lagenaufbau wird die Platine bestellt?' : undefined }] : []),
    ],
    limits: ['Der Strom verteilt sich in Flächen; der kürzeste Weg ist seine Mitte nur näherungsweise. Die Induktivität berücksichtigt die Verteilung.', 'Weg im Bauteil als gerade Linie zwischen den Pads.'],
  }
  const nets = [...new Set(links.flatMap(l => [l.pads![0].net, l.pads![1].net]))]
  // C zuerst: Dort liegt der Schnitt, und Kondensatoren haben immer genau zwei Anschlüsse
  strips.sort((a, b) => +!CAP_RE.test(a.ref.replace(/\d.*$/, '')) - +!CAP_RE.test(b.ref.replace(/\d.*$/, '')))
  let ind: LoopInductance | undefined
  return {
    ref: f.ref, value: f.value, topology, sync, status: 'ok', parts, legs, poly, area, plan, upright, length, level, hints, estimated, basis,
    get inductance() { return ind ??= unrouted.length ? { why: `Nicht verlegt: ${unrouted.map(l => `${l.from} → ${l.to}`).join(', ')}` } : loopInductance(board, nets, strips, poly) },
  }
}

export function analyzeHotLoops(input: Board): HotLoopResult {
  // Kupferflächen als Vorgabe, aber (noch) nicht gefüllt: für den Weg des Rückstroms füllen
  // Liegt schon Kupfer aus einem Import vor, gilt dieses – neu füllen gäbe andere Flächen als auf der bestellten Platine.
  const board = input.pours?.length && !input.zones.some(z => !z.tear) ? refillZones(input).board : input
  const gnd = new Set<number>()
  board.nets.forEach((n, i) => { if (i && GND_RE.test(n)) gnd.add(i) })
  const c: Ctx = { board, isGnd: n => gnd.has(n) }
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
    const li = l.inductance
    L.push(`- Fläche ${f1(l.area)} mm²${l.upright && l.upright > 0.05 ? ` (Draufsicht ${f1(l.plan ?? 0)}, zwischen den Lagen ${f1(l.upright)})` : ''}, Länge ${f1(l.length)} mm`, li?.nH ? `- Induktivität ${f1(li.nH)} nH (Bereich ${f1(li.basis!.lo!)} bis ${f1(li.basis!.hi!)} nH): je 1 A pro Nanosekunde Schaltflanke ${f1(li.nH)} V Spannungsspitze` : `- Induktivität nicht gerechnet: ${li?.why ?? 'unbekannt'}`, `- Bauteile: ${l.parts.map(p => `${p.ref} (${p.role})`).join(', ')}`)
    for (const g of l.legs) L.push(`- ${g.from} → ${g.to}: ${g.inside ? g.net : `${g.net}, ${f1(g.length)} mm${g.vias ? `, ${g.vias} Lagenwechsel` : ''}${g.routed ? '' : ' (nicht verlegt)'}`}`)
    for (const h of l.hints) L.push(`- Hinweis: ${h}`)
    L.push('')
  }
  return L.join('\n')
}
