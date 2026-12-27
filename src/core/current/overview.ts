// Elektrische Übersicht: je Netz Strom, Spannungsabfall, Stromdichte, Engstelle, Vias und Erwärmung, je Differenzpaar Impedanz
// und Längen – mit einem Urteil und dem Grund dafür. Zwei Stufen:
//
//   Abschätzung (ohne „Strom & Wärme"): der volle Netzstrom fließt durch jedes Stück. Damit sind Stromdichte, Erwärmung und Abfall
//     Obergrenzen; reicht es so, reicht es sicher. Reicht es nicht, ist das nur dann ein Fehler, wenn auch alle Wege zusammen den
//     Strom nicht tragen (netGraph.ts, maxThrough). Kupferflächen misst diese Stufe nicht – solche Netze bleiben „unbekannt".
//   Stromverteilung (Ergebnisse aus „Strom & Wärme" in opts.results): der gerechnete Strom jeder Bahn und jedes Vias.
//
// Regel für das Urteil: „ok" nur, wenn alles bewertet ist. Fehlt der Strom, ist das Netz offen oder eine Fläche nicht gerechnet,
// steht „unknown" mit dem Grund da. Der Spannungsabfall geht nur mit einer angegebenen Grenze ins Urteil ein, eine Norm dafür gibt
// es bei Leiterplatten nicht.
import { isPin, type Board, type Track, type Vec2 } from '../model'
import { arcPoints, distToSegment, pointInPoly } from '../geom'
import { stageFlow, type StageFlow } from '../design/spreadPaths'
import { pathText, type PowerPath } from '../design/powerStage'
import { netRules, rulesOf, skewLimit, viaPlatingOf, type DesignRules, type DiffPair } from '../rules'
import { analyzeCopper, ratsnest, type Airwire } from '../edit/copper'
import { lengthReport, suggestPairs } from '../edit/lengths'
import { ipc2152Rise, ipc2221Current, ipc2221Limits, netStats } from '../checks'
import { pairZ, type LineGeom, type LineResult } from '../calc/impedance'
import { lineGeometry } from '../stackup'
import { isGround } from '../netNames'
import { kindOfPair, type PairKind } from '../edit/pairKinds'
import { rhoCu } from '../calc/copper'
import type { Basis, Input, Trust } from '../calc/basis'
import { hConv, hRad } from '../thermal/film'
import { netCurrents, TIGHT, trackLoads, viaCurrent, viaFlowInput } from './ampacity'
import { barrelCopper, foil, minCopper } from './barrel'
import { longestResistance, maxThrough, netGraphs, type NetGraph } from './netGraph'
import { defaultCurrentSettings, type CurrentResult } from './solver'
import { ipc2221Rise, trackFlows, type TrackFlow } from './flow'
import { tempIn, trackHeat, type CoupledResult } from './coupled'

/** Herkunft des Stroms: für das Netz eingegeben, aus der Netzklasse, aus „Strom & Wärme", aus der Schaltungssimulation, nicht bekannt */
export type AmpsFrom = 'net' | 'class' | 'flow' | 'sim' | 'unknown'
export const AMPS_LABEL: Record<AmpsFrom, string> = { net: 'für das Netz eingegeben', class: 'aus der Netzklasse', flow: 'aus „Strom & Wärme"', sim: 'aus der Schaltungssimulation', unknown: 'nicht bekannt' }
export type ElectricState = 'ok' | 'warn' | 'fail' | 'unknown'

export interface ElectricsOptions {
  rules?: DesignRules
  /** nur diese Netze (Index) */
  nets?: Set<number>
  /** zulässige Erwärmung in K (Standard 10) */
  dT?: number
  /** Stromverteilungen aus „Strom & Wärme" */
  results?: CurrentResult[]
  /** gekoppelte Rechnung mit Erwärmung; enthält auch die Stromverteilungen */
  coupled?: CoupledResult
  /** Netze (Name), deren Lasten in results geschätzt sind (planFlow: PartLoad.estimated) */
  estimated?: Set<string>
  /** Dauerstrom je Netzname aus der Schaltungssimulation in A (Effektivwert) */
  simulated?: Map<string, number>
  /** Spannung je Netzname in V, für den Abfall in Prozent */
  volts?: Map<string, number>
  /** erlaubter Spannungsabfall als Anteil der Netzspannung (0,03 = 3 %); ohne Angabe wird der Abfall nicht bewertet */
  maxDrop?: number
  /** offene Verbindungen, falls schon gerechnet (runDrc, checkLayout) */
  airwires?: Airwire[]
  /** Kupfertemperatur für den Widerstand in °C (Standard wie „Strom & Wärme") */
  copperTemp?: number
  /** Zielwert je Differenzpaar in Ω (Name wie in den Regeln), tol als Anteil (Standard 0,1) */
  targets?: Record<string, { ohm: number; tol?: number }>
  /** false: Impedanz der Paare nicht rechnen (rund 0,1 s je Bahngeometrie) */
  impedance?: boolean
}

export interface NetElectrics {
  net: number
  /** Name ohne führendes '/' */
  name: string
  cls: string
  pads: number
  /** Versorgungsnetz nach Name oder Netzspannung (netStats) */
  power: boolean
  current: { /** A; fehlt, wenn nicht bekannt */ amps?: number; from: AmpsFrom; trust: Trust }
  /** true: Werte aus der Stromverteilung; false: Abschätzung mit dem vollen Netzstrom in jedem Stück */
  solved: boolean
  /** Spannungsabfall in V; bound: Obergrenze statt gerechneter Wert */
  drop?: { v: number; bound: boolean; lo?: number; hi?: number; percent?: number; from?: string; to?: string }
  /** höchste Stromdichte in A/mm² in Bahnen und Flächen (Vias stehen unter vias) */
  density?: { j: number; bound: boolean; kind: 'Leiterbahn' | 'Kupfer'; layer: string; at: Vec2; /** board.tracks */ i?: number }
  /** Bahnstück, das am wenigsten trägt; cap = Dauerstrom nach IPC-2221 bei dT */
  narrow?: { i: number; w: number; t: number; layer: string; at: Vec2; cap: number; /** Einschnürung direkt am Pad */ neck: boolean }
  /** Lagen mit Kupferfläche des Netzes */
  areas: string[]
  vias: {
    n: number
    /** das schwächste Via und was es trägt (A) */
    cap?: number; drill?: number
    /** am stärksten belastetes Via: Strom gerechnet, sonst (bound) der volle Netzstrom */
    load?: { i: number; at: Vec2; amps: number; cap: number; j: number; bound: boolean }
  }
  /** Erwärmung durch Strom in K */
  rise?: { k: number; from: 'Strom & Wärme' | 'IPC-2221' | 'IPC-2152'; bound: boolean; lo?: number; hi?: number; at: Vec2; /** Kupfertemperatur in °C, mit allen Wärmequellen */ temp?: number }
  /** offene Verbindungen */
  open: number
  state: ElectricState
  /** Grund des Urteils in Klartext */
  why: string
  /** Stelle, auf die sich der Grund bezieht */
  at?: Vec2
  basis: Basis
}

export interface PairElectrics {
  name: string; p: string; n: string
  nets: [number, number]
  /** nicht in den Regeln angelegt, sondern am Namen erkannt */
  suggested: boolean
  /** Impedanz des längsten gleichbleibenden Abschnitts; share = Anteil des Paars, der so verläuft (0 … 1) */
  z?: { ohm: number; w: number; gap: number; layer: string; share: number; at: Vec2; /** Masse auf derselben Lage: freier Abstand neben der ersten und zweiten Bahn in mm (undefined = keine in Reichweite) */ beside?: [number | undefined, number | undefined]; /** Verfahren und Spanne lo/hi, wird erst beim Lesen gerechnet */ readonly basis?: Basis }
  target?: { ohm: number; tol: number; trust: Trust; source: string }
  /** Weg je Netz in mm und Unterschied; undefined = nicht verlegt */
  length?: { p: number; n: number; skew: number; limit: number; ok: boolean }
  state: ElectricState
  why: string
  at?: Vec2
}
export interface Electrics { nets: NetElectrics[]; pairs: PairElectrics[]; ms: number; /** Leistungsteil, dessen Strom sich über Flächen verteilt */ stage?: StageFlow }

const plain = (n: string) => n.replace(/^\//, '')
const de = (v: number, d = 2) => String(+v.toFixed(d)).replace('.', ',')
/** zwei gültige Stellen, damit 0,0042 A nicht als „0" erscheint */
const de2 = (v: number) => { const a = Math.abs(v); return a >= 100 ? de(v, 0) : a >= 10 ? de(v, 1) : a >= 1 || a === 0 ? de(v, 2) : String(+v.toPrecision(2)).replace('.', ',') }
const mid = (t: Track): Vec2 => t.m ?? { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }
const RANK: Record<ElectricState, number> = { fail: 0, warn: 1, unknown: 2, ok: 3 }

export function netElectrics(board: Board, o: ElectricsOptions = {}): Electrics {
  const t0 = Date.now(), rules = o.rules ?? rulesOf(board), dT = o.dT ?? 10
  const L = board.copperLayers, outer = (l: string) => l === L[0] || l === L[L.length - 1]
  const want = (n: number) => n > 0 && (!o.nets || o.nets.has(n))
  const stats = new Map(netStats(board).map(s => [s.net, s])), cls = netRules(board, rules)
  const results = o.coupled?.results ?? o.results ?? [], byNet = new Map(results.map(r => [board.nets.indexOf(r.net), r]))
  const settled = !!o.coupled && o.coupled.converged
  const pick = (m: Map<string, number> | undefined, n: number) => m?.get(board.nets[n]) ?? m?.get(plain(board.nets[n]))

  // ---- Strom je Netz mit Herkunft: Die eigene Angabe geht vor, gerechnet wird mit dem größeren Wert
  const stated = netCurrents(board, rules), amps = new Map<number, { a: number; from: AmpsFrom; trust: Trust }>()
  board.nets.forEach((raw, n) => {
    if (!want(n)) return
    const s = stated.get(n), sim = pick(o.simulated, n), flow = byNet.get(n)?.totalCurrent ?? 0
    const est = o.estimated?.has(raw) || o.estimated?.has(plain(raw))
    const list: { a: number; from: AmpsFrom; trust: Trust }[] = [
      ...(s?.from === 'net' ? [{ a: s.current, from: 'net' as const, trust: 'eingabe' as const }] : []),
      ...(flow > 0 ? [{ a: flow, from: 'flow' as const, trust: est ? 'geschaetzt' as const : 'gerechnet' as const }] : []),
      ...(sim !== undefined && Math.abs(sim) > 0 ? [{ a: Math.abs(sim), from: 'sim' as const, trust: 'gerechnet' as const }] : []),
      ...(s?.from === 'class' ? [{ a: s.current, from: 'class' as const, trust: 'eingabe' as const }] : []),
    ]
    if (list.length) amps.set(n, list.reduce((x, y) => y.a > x.a * 1.001 ? y : x))
  })
  // Eine Verteilung zählt nur, wenn sie den ganzen Netzstrom enthält – sonst wäre das Urteil zu milde
  // Leistungsteil mit Flächen (Rahmen, Handanordnung): dieselbe gerechnete Verteilung wie in der Bewertung, wo es keine eigene gibt
  const stage = stageFlow(board), full = (r: CurrentResult | undefined, n: number) => !!r && r.totalCurrent >= amps.get(n)!.a * 0.99, byStage = new Map<number, PowerPath[]>()
  for (const r of stage?.r?.results ?? []) { const n = board.nets.indexOf(r.net); if (amps.has(n) && want(n) && !full(byNet.get(n), n) && full(r, n)) { byNet.set(n, r); byStage.set(n, stage!.r!.paths.filter(p => p.net === r.net)) } }
  const solved = new Set([...byNet].filter(([n, r]) => amps.has(n) && r.totalCurrent >= amps.get(n)!.a * 0.99).map(([n]) => n))
  const own: DesignRules = { ...rules, classes: rules.classes.map(c => c.current ? { ...c, current: undefined } : c), netCurrent: Object.fromEntries([...amps].map(([n, c]) => [plain(board.nets[n]), c.a])) }
  const loads = new Map(trackLoads(board, dT, own, { ...viaFlowInput(board, [...byNet].filter(([n]) => solved.has(n)).map(([, r]) => r)), pending: stage?.flows.pending }).map(l => [l.net, l]))
  const flows = new Map<number, TrackFlow[]>()
  if (solved.size) for (const f of trackFlows(board, [...byNet.values()])) { const n = board.tracks[f.i].net; if (solved.has(n)) { const l = flows.get(n); if (l) l.push(f); else flows.set(n, [f]) } }

  // ---- Kupfer: Bahnen, Vias, Flächen je Netz
  const plating = viaPlatingOf(board, rules).mm
  const tracks = new Map<number, number[]>(), vias = new Map<number, number[]>(), areas = new Map<number, Set<string>>(), pins = new Map<number, number>()
  const push = (m: Map<number, number[]>, n: number, i: number) => { const l = m.get(n); if (l) l.push(i); else m.set(n, [i]) }
  board.tracks.forEach((t, i) => { if (want(t.net) && t.w > 0 && L.includes(t.layer)) push(tracks, t.net, i) })
  board.vias.forEach((v, i) => { if (want(v.net)) push(vias, v.net, i) })
  for (const z of board.zones) if (want(z.net) && z.filled && !z.tear && L.includes(z.layer) && z.polys.length) { const s = areas.get(z.net) ?? new Set(); s.add(z.layer); areas.set(z.net, s) }
  for (const f of board.footprints) for (const p of f.pads) if (isPin(p) && want(p.net)) pins.set(p.net, (pins.get(p.net) ?? 0) + 1)
  const capOf = (i: number) => { const t = board.tracks[i]; return ipc2221Current(t.w, foil(board, t.layer), dT, outer(t.layer)) }

  const quick = new Set([...amps.keys()].filter(n => !solved.has(n)))
  const copper = quick.size || !o.airwires ? analyzeCopper(board, 1e-3) : undefined
  const airwires = o.airwires ?? ratsnest(copper!), open = new Map<number, Airwire[]>()
  for (const a of airwires) { const l = open.get(a.net); if (l) l.push(a); else open.set(a.net, [a]) }
  const temp = o.copperTemp ?? defaultCurrentSettings.copperTemp, rho = rhoCu(temp)
  const graphs = quick.size ? netGraphs(board, copper!, quick, rho, plating, capOf) : new Map<number, NetGraph>()

  // Kupferfläche unter der Bahn auf einer anderen Lage: Mit ihr gelten die Kurven der IPC-2221, ohne sie die Messungen der IPC-2152
  const fills = board.zones.filter(z => z.filled && !z.tear && z.polys.length).map(z => ({ z, box: z.polys.map(boxOf) }))
  const inFill = (p: Vec2, ok: (layer: string) => boolean) => fills.some(({ z, box }) => ok(z.layer) && z.polys.some((q, i) => p.x >= box[i][0] && p.x <= box[i][2] && p.y >= box[i][1] && p.y <= box[i][3] && pointInPoly(p.x, p.y, q) && !z.holes?.[i]?.some(h => pointInPoly(p.x, p.y, h))))
  const covered = new Map<number, boolean>()
  const overPlane = (i: number) => {
    let c = covered.get(i)
    if (c === undefined) { const t = board.tracks[i], arc = t.m && arcPoints(t.a, t.m, t.b, 0.2), P = [0.1, 0.3, 0.5, 0.7, 0.9].map(u => arc ? arc[Math.round(u * (arc.length - 1))] : { x: t.a.x + (t.b.x - t.a.x) * u, y: t.a.y + (t.b.y - t.a.y) * u }); covered.set(i, c = P.filter(p => inFill(p, l => l !== t.layer)).length >= 3) }
    return c
  }
  /** Erwärmung einer Bahn in K beim Strom I: Norm, außen ohne Fläche darunter der größere Wert aus Norm und Messung */
  const riseOf = (i: number, I: number): { k: number; from: 'IPC-2221' | 'IPC-2152' } => {
    const t = board.tracks[i], th = foil(board, t.layer), a = ipc2221Rise(I, t.w, th, outer(t.layer)), b = outer(t.layer) ? ipc2152Rise(I, t.w, th) : 0
    return b > a && !overPlane(i) ? { k: b, from: 'IPC-2152' } : { k: a, from: 'IPC-2221' }
  }
  /** Wärmeabgabe beider Seiten in W/(m²·K) bei dT, wie in der Wärmerechnung (ruhende Luft, 25 °C) */
  const film = () => {
    const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY, a = Math.max(5, w) / 1e3, b = Math.max(5, h) / 1e3
    const s = { areaPerPerimeter: a * b / (2 * (a + b)), short: Math.min(a, b), flow: Math.max(a, b) }
    return hConv('up', s, dT, 25) + hConv('down', s, dT, 25) + 2 * hRad(0.9, 25 + dT, 25)
  }

  const nets: NetElectrics[] = []
  board.nets.forEach((raw, net) => {
    if (!want(net)) return
    const name = plain(raw) || `Netz ${net}`, st = stats.get(net), I = amps.get(net), T = tracks.get(net) ?? [], V = vias.get(net) ?? []
    const r: NetElectrics = {
      net, name, cls: cls[net]?.cls ?? '', pads: pins.get(net) ?? 0, power: !!st?.power,
      current: I ? { amps: I.a, from: I.from, trust: I.trust } : { from: 'unknown', trust: 'fehlt' },
      solved: solved.has(net), areas: L.filter(l => areas.get(net)?.has(l)), vias: { n: V.length }, open: open.get(net)?.length ?? 0,
      state: 'unknown', why: '', basis: { method: '' },
    }
    const ld = loads.get(net), necks = new Set(ld?.necks ?? [])
    // schwächste Bahn: ohne Einschnürungen am Pad, wenn es andere gibt
    let best = Infinity
    for (const strict of [true, false]) {
      if (r.narrow) break
      for (const i of T) { const c = capOf(i); if (c < best - 1e-12 && !(strict && necks.has(i))) { best = c; const t = board.tracks[i]; r.narrow = { i, w: t.w, t: foil(board, t.layer), layer: t.layer, at: mid(t), cap: c, neck: necks.has(i) } } }
    }
    let weakVia = -1
    for (const i of V) { const c = viaCurrent(board.vias[i].drill, dT, plating); if (r.vias.cap === undefined || c < r.vias.cap) { r.vias.cap = c; r.vias.drill = board.vias[i].drill; weakVia = i } }

    const inputs: Input[] = [I ? { name: 'Strom', value: `${de2(I.a)} A`, trust: I.trust, source: AMPS_LABEL[I.from], net: raw } : { name: 'Strom', value: '', trust: 'fehlt', net: raw, ...(r.power && r.pads > 1 ? { ask: `Welcher Dauerstrom fließt über ${name}?` } : {}) }]
    const limits: string[] = []
    if (!I) {
      r.basis = { method: 'Belastbarkeit der schwächsten Bahn nach IPC-2221; ohne Strom kein Urteil', inputs, limits: r.areas.length ? ['Kupferflächen sind nicht eingerechnet'] : [] }
      r.why = r.pads < 2 ? 'Nur ein Anschluss.' : 'Strom nicht bekannt.' + (r.narrow ? ` Die schwächste Bahn (${de(r.narrow.w)} mm) trägt dauerhaft rund ${de2(r.narrow.cap)} A.` : r.areas.length ? ' Verbunden über Kupferflächen.' : '')
      r.at = r.narrow?.at
      nets.push(r); return
    }

    const say: Record<'fail' | 'warn' | 'unknown', { t: string; at?: Vec2 }[]> = { fail: [], warn: [], unknown: [] }
    const a = I.a, A = `${de2(a)} A`
    if (r.pads < 2) say.unknown.push({ t: 'Nur ein Anschluss – durch das Netz fließt so kein Strom.' })
    for (const w of (open.get(net) ?? []).slice(0, 1)) say.unknown.push({ t: `${r.open === 1 ? 'Eine Verbindung ist' : r.open + ' Verbindungen sind'} offen, das Netz ist nicht fertig verlegt.`, at: { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 } })
    const viaLoad = (i: number, x: number, bound: boolean) => ({ i, at: board.vias[i].at, amps: x, cap: viaCurrent(board.vias[i].drill, dT, plating), j: x / barrelCopper(board.vias[i].drill, plating), bound })
    const res = byNet.get(net)

    if (r.solved && res) {
      // ---- Stromverteilung gerechnet
      const F = flows.get(net) ?? [], b = res.basis
      const volts = pick(o.volts, net)
      r.drop = { v: res.maxDrop, bound: false, ...(b?.lo !== undefined ? { lo: b.lo } : {}), ...(b?.hi !== undefined ? { hi: b.hi } : {}), ...(volts ? { percent: res.maxDrop / Math.abs(volts) * 100 } : {}) }
      if (res.peakJ > 0) r.density = { j: res.maxJ, bound: false, kind: 'Kupfer', layer: res.maxJLayer, at: res.maxJAt }
      for (const f of F) if (!r.density || f.j > r.density.j) r.density = { j: f.j, bound: false, kind: 'Leiterbahn', layer: f.layer, at: mid(board.tracks[f.i]), i: f.i }
      if (ld?.viaMax) r.vias.load = viaLoad(ld.viaMax.i, ld.viaMax.amps, false)
      const cut = res.loads.filter(l => !l.connected)
      if (cut.length) say.fail.push({ t: `${cut.map(l => `${l.ref}.${l.pad}`).slice(0, 4).join(', ')} hat keine Verbindung zur Quelle.` })
      if ((res.gridErr ?? 0) >= 1) say.unknown.push({ t: 'Die Stromrechnung hängt am Raster (sehr schmale Stege oder Lücken) – feiner rechnen.' })
      if (settled) {
        // Erwärmung dieser Platine; hi enthält den Abstand der Wärmerechnung zu den Messungen der IPC-2152
        const heat = trackHeat(board, F, o.coupled!), warm = tempIn(o.coupled!.thermal), cold = o.coupled!.partsOnly && tempIn(o.coupled!.partsOnly), air = o.coupled!.thermal.ambientEff
        const grow = (k: number, lo?: number, hi?: number, at?: Vec2, tC?: number) => { if (!r.rise || (hi ?? k) > (r.rise.hi ?? r.rise.k)) r.rise = { k, from: 'Strom & Wärme', bound: false, lo, hi, at: at!, temp: tC } }
        for (const h of heat) { const x = h.riseBoard > 0 ? h.riseAmps / h.riseBoard : 0; grow(h.riseAmps, h.basis.lo !== undefined ? h.basis.lo * x : undefined, h.basis.hi !== undefined ? Math.max(h.riseAmps * 1.4, h.riseAmps + (h.basis.hi - h.riseBoard)) : undefined, mid(board.tracks[h.i]), h.temp) }
        // die dichteste Stelle liegt auf einer bestimmten Lage; die übrigen deckt temps ab
        for (const l of res.layers) if (l.layer === res.maxJLayer) { const p = res.maxJAt, tC = warm(l.layer, p.x, p.y); if (Number.isFinite(tC)) { const k = Math.max(0, tC - (cold ? cold(l.layer, p.x, p.y) : air)); grow(k, undefined, k * 1.4, p, tC) } }
        for (const c of o.coupled!.temps) if (c.net === res.net) grow(c.amps, undefined, c.amps * 1.4, r.rise?.at ?? res.maxJAt, c.max)
        const q = r.rise
        if (q && q.k > dT) say.fail.push({ t: `Der Strom erwärmt das Kupfer um rund ${de(q.k, 0)} K (erlaubt ${de(dT, 0)} K).`, at: q.at })
        else if (q && (q.hi ?? q.k) > dT) say.warn.push({ t: `Erwärmung durch Strom ${de(q.k, 1)} K, mit der Unsicherheit der Rechnung bis ${de(q.hi ?? q.k, 0)} K (erlaubt ${de(dT, 0)} K).`, at: q.at })
        if (!q) say.unknown.push({ t: 'Erwärmung nicht gerechnet.' })
        inputs.push(...(o.coupled!.basis.inputs ?? []).filter(x => x.ask))
      } else {
        let over: TrackFlow | undefined, neck: TrackFlow | undefined, near: TrackFlow | undefined, m2152: { f: TrackFlow; k: number } | undefined
        const load = (f: TrackFlow) => f.amps / capOf(f.i), more = (x: TrackFlow | undefined, f: TrackFlow) => !x || load(f) > load(x) ? f : x
        for (const f of F) {
          const c = capOf(f.i), k = riseOf(f.i, f.amps)
          if (necks.has(f.i)) { if (f.amps > c) neck = more(neck, f); continue }
          if (!r.rise || k.k > r.rise.k) r.rise = { ...k, bound: false, at: mid(board.tracks[f.i]) }
          if (f.amps > c + 1e-9) over = more(over, f)
          else if (f.amps * TIGHT > c) near = more(near, f)
          if (f.amps <= c && k.from === 'IPC-2152' && k.k > dT && k.k > (m2152?.k ?? 0)) m2152 = { f, k: k.k }
        }
        const tx = (f: TrackFlow) => `Bahn ${de(f.w)} mm führt ${de2(f.amps)} A, trägt ${de2(capOf(f.i))} A`
        if (over) say.fail.push({ t: `${tx(over)}.`, at: mid(board.tracks[over.i]) })
        else if (near) say.warn.push({ t: `${tx(near)} – weniger als ein Viertel Reserve.`, at: mid(board.tracks[near.i]) })
        if (F.length < T.length) say.unknown.push({ t: `${T.length - F.length} Bahnen sind in der Stromrechnung nicht enthalten.` })
        if (neck) say.warn.push({ t: `Einschnürung am Pad: ${tx(neck)}.`, at: mid(board.tracks[neck.i]) })
        if (m2152) say.warn.push({ t: noPlane(m2152.f.w, m2152.k), at: mid(board.tracks[m2152.f.i]) })
        // Flächen: Nirgends wird die Platine wärmer als bei der größten Heizleistung je Fläche überall (Maximumprinzip)
        const cut = byStage.get(net)
        if (cut) {
          const bad = cut.filter(p => !p.ok)
          if (bad.length) say.fail.push({ t: `Fläche zu schmal: ${bad.slice(0, 2).map(pathText).join('; ')}.` })
          limits.push('Lasten: Ströme der Ausgänge wie angegeben, der Rest des Netzstroms an der Elektronik. Flächen je Engstelle nach IPC-2221 (10 K)')
        } else if (r.areas.length) {
          const h = film(), e = areaRise(board, res, h, T.map(i => board.tracks[i]))
          limits.push(`Kupferflächen: Obergrenze aus der Heizleistung je mm² und ${de(h, 0)} W/(m²·K) Wärmeabgabe beider Seiten in ruhender Luft (Mittel über 1 mm²)`)
          if (e.k > dT) say.unknown.push({ t: `Kupferfläche: örtlich ${de2(e.j)} A/mm² – wie warm es dort wird, zeigt erst die Wärmerechnung.`, at: e.at })
          else if (!r.rise) r.rise = { k: e.k, from: 'Strom & Wärme', bound: true, at: e.at }
        }
      }
      const vl = r.vias.load
      if (vl && vl.amps > vl.cap + 1e-9) say.warn.push({ t: `Ein Via (Bohrung ${de(board.vias[vl.i].drill)} mm) führt ${de2(vl.amps)} A, trägt nach IPC-2221 ${de2(vl.cap)} A.`, at: vl.at })
      else if (vl && vl.amps * TIGHT > vl.cap) say.warn.push({ t: `Ein Via (Bohrung ${de(board.vias[vl.i].drill)} mm) führt ${de2(vl.amps)} A und trägt ${de2(vl.cap)} A – weniger als ein Viertel Reserve.`, at: vl.at })
      if (o.maxDrop && r.drop.percent !== undefined) { const lim = o.maxDrop * 100; if (r.drop.percent > lim) say.fail.push({ t: `Spannungsabfall ${de(r.drop.percent, 1)} % (erlaubt ${de(lim, 1)} %).` }); else if ((r.drop.hi ?? r.drop.v) / r.drop.v * r.drop.percent > lim) say.warn.push({ t: `Spannungsabfall ${de(r.drop.percent, 1)} %, im ungünstigen Fall über ${de(lim, 1)} %.` }) }
      inputs.push(...(b?.inputs ?? []).filter(x => x.ask))
      r.basis = { method: `Stromverteilung im Kupfer gerechnet; Erwärmung ${settled ? 'aus der Wärmerechnung dieser Platine' : 'je Bahn nach IPC-2221, außen ohne Kupferfläche darunter nach den Messungen der IPC-2152'}`, inputs, limits: [...limits, ...(b?.limits ?? [])] }
    } else {
      // ---- Abschätzung: voller Netzstrom in jedem Stück
      if (r.narrow) {
        let dens = 0
        for (const i of T) { const t = board.tracks[i], j = a / (t.w * foil(board, t.layer)); if (j > dens) { dens = j; r.density = { j, bound: true, kind: 'Leiterbahn', layer: t.layer, at: mid(t), i } } }
        for (const i of T) if (!necks.has(i) || r.narrow.neck) { const k = riseOf(i, a); if (!r.rise || k.k > r.rise.k) r.rise = { ...k, bound: true, at: mid(board.tracks[i]) } }
      }
      if (weakVia >= 0) r.vias.load = viaLoad(weakVia, a, true)
      const g = graphs.get(net), R = g && !g.zone && !r.areas.length && !r.open ? longestResistance(g) : null
      if (R) {
        const volts = pick(o.volts, net), v = a * R.r, worst = Math.max(1, ...T.map(i => { const t = foil(board, board.tracks[i].layer); return t / minCopper(t, !outer(board.tracks[i].layer)) }))
        r.drop = { v, bound: true, hi: v * worst, ...(volts ? { percent: v / Math.abs(volts) * 100 } : {}), from: R.from, to: R.to }
        inputs.push({ name: 'Kupfertemperatur', value: `${de(temp, 0)} °C`, trust: o.copperTemp === undefined ? 'geschaetzt' : 'eingabe' })
        if (o.maxDrop && r.drop.percent !== undefined && r.drop.percent > o.maxDrop * 100) say.warn.push({ t: `Spannungsabfall bis zu ${de(r.drop.percent, 1)} % (erlaubt ${de(o.maxDrop * 100, 1)} %).` })
      } else limits.push(r.areas.length || g?.zone ? 'Spannungsabfall: Kupferflächen gehören zum Weg, nur „Strom & Wärme" rechnet ihn' : 'Spannungsabfall nicht bestimmt: Die Anschlüsse sind nicht durchgehend verbunden')
      if (stage?.flows.pending?.has(net)) say.unknown.push({ t: 'Der Strom verteilt sich über die Fläche; wie viel durch jede Bahn fließt, ist noch nicht gerechnet.' })
      else if (ld?.area && stage?.r?.paths.some(p => p.net === raw)) {
        // kurze Leistungsfläche zwischen zwei Teilen: ihre engste Stelle ist gemessen
        const cut = stage.r.paths.filter(p => p.net === raw), bad = cut.filter(p => !p.ok)
        if (bad.length) say.fail.push({ t: `Fläche zu schmal: ${bad.slice(0, 2).map(pathText).join('; ')}.` })
        limits.push('Leistungsfläche: engste Stelle nach IPC-2221 (10 K)')
      } else if (ld?.area) {
        // Leistungsfläche: Bahnen und Vias sind Abgriffe
        const n = (ld.open?.tracks.length ?? 0) + (ld.open?.vias.length ?? 0)
        say.unknown.push({ t: 'Der Strom fließt über die Leistungsfläche, ihre engste Stelle ist hier nicht gerechnet' + (n ? `; ${n} Bahnen und Vias daneben trügen den vollen Strom nicht.` : '.') })
      } else {
        const w = ld?.weak.length && r.narrow, n = r.narrow!
        if (w) {
          const all = g ? maxThrough(g, a) : null, sure = all !== null && all < a - 1e-9
          // mehr als zwei Bauteile können sich die Speisung teilen; dann ist der Schnitt je Bauteil zu streng
          if (sure && new Set(g!.pads.map(p => p.part)).size > 2) limits.push('Die Überlast ist sicher, wenn ein Bauteil den Netzstrom allein speist oder aufnimmt; teilen sich mehrere die Speisung, zeigt „Strom & Wärme" die wahren Ströme')
          if (sure) say.fail.push({ t: `Alle Bahnen eines Anschlusses zusammen tragen höchstens ${de2(all!)} A, das Netz führt ${A}. Schwächste Bahn: ${de(n.w)} mm mit ${de2(n.cap)} A.`, at: n.at })
          else say.warn.push({ t: `Die schwächste Bahn (${de(n.w)} mm) trägt ${de2(n.cap)} A, das Netz führt ${A}. Wie viel hier wirklich fließt, zeigt „Strom & Wärme".`, at: n.at })
        }
        if (!w && ld?.tight.length) {
          const i = ld.tight.reduce((x, y) => capOf(y) < capOf(x) ? y : x), t = board.tracks[i], nk = necks.has(i)
          say.warn.push({ t: `${nk ? 'Einschnürung am Pad' : 'Bahn'} ${de(t.w)} mm trägt ${de2(capOf(i))} A bei ${A} Netzstrom${nk ? '' : ' – weniger als ein Viertel Reserve'}.`, at: mid(t) })
        }
        if (!w) {
          // Norm eingehalten, aber ohne Fläche darunter wird die Bahn nach den Messungen wärmer
          let hot = -1, k = dT
          for (const i of T) if (!necks.has(i)) { const x = riseOf(i, a); if (x.from === 'IPC-2152' && x.k > k) { k = x.k; hot = i } }
          if (hot >= 0) say.warn.push({ t: noPlane(board.tracks[hot].w, k), at: mid(board.tracks[hot]) })
        }
        if (ld?.weakVias.length) { const v = board.vias[ld.weakVias[0]]; say.warn.push({ t: ld.viaNet ? `Via mit bis zu ${de2(ld.viaMax!.amps)} A (ungünstigster Fall), es trägt ${de2(ld.viaMax!.cap)} A.` : `Vias: Auch alle im Umkreis zusammen tragen nur ${de2(ld.viaGroupCap ?? 0)} A von ${A}.`, at: v.at }) }
        else if (ld?.viaRisk.length && (ld.viaGroupCap ?? 0) < a * TIGHT) say.warn.push({ t: `Vias: Die Gruppe trägt zusammen ${de2(ld.viaGroupCap ?? 0)} A von ${A} – weniger als ein Viertel Reserve.`, at: board.vias[ld.viaRisk[0]].at })
        if (ld?.viaRisk.length) limits.push('Mehrere Vias teilen sich den Strom gleichmäßig (angenommen); ein einzelnes trüge ihn nicht')
        // Flächen: bewertbar nur, wenn schon der schmalste erlaubte Steg den ganzen Strom trägt
        if (r.areas.length || g?.zone) {
          const Z = board.zones.filter(z => z.net === net && z.filled && !z.tear), steg = Z.map(z => { const p = z.pour === undefined ? undefined : board.pours?.[z.pour]; const b = p && (p.connect === 'relief' || p.connectSmd === 'relief') && p.spokeWidth > 0 ? Math.min(p.minWidth, p.spokeWidth) : p?.minWidth ?? 0; return b > 0 ? ipc2221Current(b, foil(board, z.layer), dT, outer(z.layer)) : 0 })
          if (Z.length && Math.min(...steg) >= a * TIGHT) limits.push('Kupferflächen: Schon der schmalste erlaubte Steg trägt den ganzen Netzstrom')
          else say.unknown.push({ t: 'Kupferfläche nicht gerechnet – ihre engste Stelle zeigt „Strom & Wärme".' })
        } else if (!T.length && r.pads > 1 && !r.open) say.unknown.push({ t: 'Verbindung ohne Bahn und Fläche (Pads berühren sich).' })
      }
      if (res && res.totalCurrent > 0) say.unknown.push({ t: `„Strom & Wärme" wurde nur mit ${de2(res.totalCurrent)} A gerechnet, für das Netz gelten ${A}.` })
      r.basis = { method: 'Abschätzung: Der volle Netzstrom fließt durch jedes Stück. Belastbarkeit nach IPC-2221, außen ohne Kupferfläche darunter nach den Messungen der IPC-2152; Abfall über den längsten Weg zwischen zwei Bauteilen', inputs, limits: [...limits, 'Übergangswiderstände von Lötstellen und Klemmen sind nicht enthalten'] }
    }
    // Innenlagen: Die Norm rechnet mit dem halben Strom; gemessen (IPC-2152) werden sie nicht wärmer als außen
    if (r.rise?.from === 'IPC-2221' && r.rise.k > dT && r.narrow && !outer(r.narrow.layer)) {
      const x = Math.max(...T.filter(i => !outer(board.tracks[i].layer) && !necks.has(i)).map(i => { const t = board.tracks[i], f = flows.get(net)?.find(q => q.i === i); return ipc2152Rise(r.solved ? f?.amps ?? 0 : a, t.w, foil(board, t.layer)) }), 0)
      if (x > 0) r.basis.limits!.push(`Innenlagen: IPC-2221 setzt nur den halben Strom an (Abschlag, keine Messung). Nach den Messungen der IPC-2152 werden die Innenbahnen dieses Netzes höchstens rund ${de(x, 0)} K warm`)
    }
    if (r.density) { const t = r.density.i !== undefined ? board.tracks[r.density.i] : undefined; if (t) r.basis.limits!.push(...ipc2221Limits(a, t.w, foil(board, t.layer), dT)) }
    const all = [...say.fail, ...say.warn, ...say.unknown]
    r.state = say.fail.length ? 'fail' : say.warn.length ? 'warn' : say.unknown.length ? 'unknown' : 'ok'
    r.why = all.length ? all.map(x => x.t).join(' ') : r.solved
      ? `${[T.length ? 'Bahnen' : '', r.areas.length ? 'Flächen' : '', V.length ? 'Vias' : ''].filter(Boolean).join(', ').replace(/, (\S+)$/, ' und $1')} tragen ihren Strom${r.rise ? `, Erwärmung ${r.rise.bound ? 'höchstens' : 'rund'} ${de(r.rise.k, 1)} K` : ''}.`
      : `${r.narrow ? `Jede Bahn trägt den vollen Netzstrom von ${A} (schwächste: ${de(r.narrow.w)} mm, ${de2(r.narrow.cap)} A).` : `Das Kupfer trägt den vollen Netzstrom von ${A}.`}`
    r.at = all.find(x => x.at)?.at ?? r.narrow?.at
    nets.push(r)
  })
  nets.sort((x, y) => RANK[x.state] - RANK[y.state] || (y.current.amps ?? 0) - (x.current.amps ?? 0) || Number(y.power) - Number(x.power) || x.name.localeCompare(y.name, 'de', { numeric: true }))
  return { ...(stage ? { stage } : {}), nets, pairs: pairElectrics(board, rules, new Set(airwires.map(a => a.net)), o, inFill, n => isGround(board.nets[n] ?? '') || !!stats.get(n)?.power), ms: Date.now() - t0 }
}

const boxOf = (p: Vec2[]): [number, number, number, number] => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const q of p) { if (q.x < a) a = q.x; if (q.y < b) b = q.y; if (q.x > c) c = q.x; if (q.y > d) d = q.y } return [a, b, c, d] }
const noPlane = (w: number, k: number) => `Unter der Bahn ${de(w)} mm liegt keine Kupferfläche: Nach den Messungen der IPC-2152 wird sie rund ${de(k, 0)} K warm, auch wenn IPC-2221 sie zulässt.`

/**
 * Obergrenze der Erwärmung einer Kupferfläche in K: Für die Platine als Rippe gilt λ·d·∇²T − h·T + q = 0; an der wärmsten Stelle ist
 * ∇²T ≤ 0, also T ≤ q/h mit der größten Heizleistung je Fläche q. Gemittelt über 1 mm², weil sich Wärme in FR4 über rund 5 mm
 * verteilt (√(λ·d/h)). Stellen auf den Bahnen des Netzes zählen nicht, die bewertet IPC-2221 je Bahn.
 */
function areaRise(board: Board, r: CurrentResult, h: number, T: Track[]): { k: number; j: number; at: Vec2 } {
  const { nx, ny, dx } = r, m = Math.max(0, Math.round((1 / dx - 1) / 2)), S = new Float64Array((nx + 1) * (ny + 1))
  for (let j = 0; j < ny; j++) { let s = 0; for (let i = 0; i < nx; i++) { s += r.heat[j * nx + i]; S[(j + 1) * (nx + 1) + i + 1] = S[j * (nx + 1) + i + 1] + s } }
  const top: [number, number][] = []
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!(r.heat[j * nx + i] > 0)) continue
    const x0 = Math.max(0, i - m), x1 = Math.min(nx, i + m + 1), y0 = Math.max(0, j - m), y1 = Math.min(ny, j + m + 1)
    top.push([(S[y1 * (nx + 1) + x1] - S[y0 * (nx + 1) + x1] - S[y1 * (nx + 1) + x0] + S[y0 * (nx + 1) + x0]) / ((2 * m + 1) ** 2 * dx * dx * 1e-6), j * nx + i])
  }
  top.sort((a, b) => b[0] - a[0])
  for (const [q, c] of top) {
    const p = { x: r.ox + (c % nx + 0.5) * dx, y: r.oy + (Math.floor(c / nx) + 0.5) * dx }
    if (T.some(t => distToSegment(p, t.a, t.b) <= t.w / 2 + 0.5 || (t.m && Math.hypot(p.x - t.m.x, p.y - t.m.y) <= t.w / 2 + 0.5))) continue
    return { k: q / h, j: Math.max(...r.layers.map(l => Number.isFinite(l.j[c]) ? l.j[c] : 0)), at: p }
  }
  return { k: 0, j: 0, at: r.maxJAt }
}

// ---------- Differenzpaare ----------

/** Ab diesem Anteil gleichmäßig nebeneinander gilt die Impedanz des längsten Abschnitts für das Paar; darunter läuft es nicht als Paar */
export const PAIR_RUN = 0.5
/** Zielwert der Schnittstelle: am Netznamen erkannt oder am Paar eingetragen */
const targetOfKind = (k: PairKind, listed: boolean) => ({ ohm: k.ohm, tol: k.tol, trust: k.trust, source: `${k.source}, ${listed ? 'am Paar eingetragen' : 'am Netznamen erkannt'}` })

function pairElectrics(board: Board, rules: DesignRules, open: Set<number>, o: ElectricsOptions, inFill: (p: Vec2, ok: (l: string) => boolean) => boolean, quiet: (net: number) => boolean): PairElectrics[] {
  const fixed = rules.diffPairs ?? [], list: { d: DiffPair; suggested: boolean }[] = [...fixed.map(d => ({ d, suggested: false })), ...suggestPairs(board, rules).map(d => ({ d, suggested: true }))]
  if (!list.length) return []
  const rep = lengthReport(board, { ...rules, lengthGroups: [], diffPairs: list.map(x => x.d) }, open).pairs
  const cache = new Map<string, LineResult>()
  return list.map(({ d, suggested }, k): PairElectrics => {
    const q = rep[k], out: PairElectrics = { name: d.name, p: plain(d.p), n: plain(d.n), nets: [q.p?.net ?? -1, q.n?.net ?? -1], suggested, state: 'unknown', why: '' }
    const own = o.targets?.[d.name], kind = kindOfPair(d), t = own ? { ohm: own.ohm, tol: own.tol ?? 0.1, trust: 'eingabe' as const, source: 'eingegeben' } : kind ? targetOfKind(kind, !!d.kind) : undefined, alt = own ? undefined : kind?.alt
    // langsamer Bus ohne eigenen Zielwert: Länge und Impedanz nur nennen
    const slow = !own && !!kind?.slow
    if (t) out.target = t
    if (!q.p || !q.n) return { ...out, why: q.missing ?? 'Netz nicht gefunden.' }
    if (o.nets && !o.nets.has(q.p.net) && !o.nets.has(q.n.net)) return { ...out, why: 'Nicht gerechnet.' }
    if (q.p.state === 'open' || q.n.state === 'open') return { ...out, why: 'Noch nicht fertig verlegt.' }
    const limit = skewLimit(d)
    out.length = { p: q.p.length, n: q.n.length, skew: q.skew, limit, ok: q.ok }
    const warn: string[] = [], unknown: string[] = []
    // Nur am Namen erkanntes Paar ohne Ziel (CAN, RS-485 …): Ob Länge und Impedanz hier zählen, ist nicht bekannt
    const calm: string[] = [], strict = slow ? calm : suggested && !t ? unknown : warn
    if (!q.ok) strict.push(`Längenunterschied ${de(q.skew)} mm (${strict === unknown ? 'Richtwert für schnelle Signale:' : 'erlaubt'} ${de(limit)} mm${strict === warn && d.skew === undefined ? ', Richtwert' : ''}).`)
    const zUnk = slow ? calm : unknown
    if (!q.p.way || !q.n.way) unknown.push('Länge als Summe aller Bahnen gemessen, weil der Weg nicht eindeutig ist.')
    const run = coupledRun(board, q.p.net, q.n.net), main = run.sections[0]
    if (!main) unknown.push('Die beiden Bahnen laufen nirgends nebeneinander, eine Paar-Impedanz gibt es so nicht.')
    else {
      out.at = main.at
      const g = lineGeometry(board, main.layer), geom: LineGeom | null = g.kind === 'micro' || g.kind === 'strip' ? g : null
      if (!geom || g.kind === 'plane' || g.kind === 'none') unknown.push(g.kind === 'none' ? g.why : 'Impedanz auf einer Flächenlage nicht gerechnet.')
      else if (o.impedance === false) unknown.push('Impedanz noch nicht gerechnet.')
      else {
        // Masse neben dem Paar gehört zur Leitung: Auf 2 Lagen senkt sie den Wert um bis zu 11 %
        const side = besideOf(board, main, 3 * (geom.kind === 'micro' ? geom.h : Math.min(geom.h1, geom.h2)), quiet)
        // gemessen statt gefragt (stackup.ts fragt sonst nach dem Abstand)
        const src = [...(geom.src ?? []).filter(i => i.name !== 'Masse daneben'), { name: 'Masse neben dem Paar', value: side.map(v => v.gap === undefined ? 'keine' : `${de(v.gap)} mm`).join(' / '), trust: 'platine' as const }]
        const zAt = (cop: number | undefined) => {
          const key = `${main.layer}|${main.w.toFixed(3)}|${main.gap.toFixed(3)}|${cop ?? ''}`
          let x = cache.get(key); if (!x) cache.set(key, x = pairZ({ ...geom, src, ...(cop === undefined ? {} : { coplanar: cop }) }, main.w, main.gap))
          return x
        }
        // Im Gegentakt ist die Mitte des Paars eine Symmetrieebene: Jede Seite zählt mit ihrer eigenen Masse zur Hälfte
        // (gegen eine Randelementrechnung mit einseitiger Masse geprüft: höchstens 1,5 % Abweichung)
        const A = zAt(side[0].gap), B = zAt(side[1].gap), r = { z: (A.z + B.z) / 2 }
        out.z = { ohm: r.z, w: main.w, gap: main.gap, layer: main.layer, share: main.len / run.total, at: main.at, beside: [side[0].gap, side[1].gap], get basis() {
          const a = A.basis, b = B.basis, x = side[0].gap === undefined ? b : a
          return A === B || !a || !b || !x ? a ?? b : { ...x, lo: ((a.lo ?? A.z) + (b.lo ?? B.z)) / 2, hi: ((a.hi ?? A.z) + (b.hi ?? B.z)) / 2 }
        } }
        // Masse nur auf einem Teil des Wegs: erst nennen, wenn die Impedanz dort um mehr als 2 % springt
        const partly = side.find(v => v.share > 0.1 && v.share < 0.9 && Math.abs(zAt(v.seen).z - zAt(undefined).z) / 2 > 0.02 * r.z)
        if (partly) unknown.push(`Nur neben ${de(partly.share * 100, 0)} % des Paars liegt Masse auf derselben Lage; gerechnet ist ${partly.gap === undefined ? 'ohne sie, dort ist die Impedanz niedriger' : 'mit ihr, sonst ist die Impedanz höher'}.`)
        const refs = g.kind === 'micro' ? [g.ref] : g.kind === 'strip' ? g.refs : [], miss = main.pts.filter(p => !refs.every(l => inFill(p, x => x === l))).length / main.pts.length
        // Ohne Masse darunter stimmt die gerechnete Impedanz nicht
        if (miss > 0.95) unknown.push(`Unter dem Paar liegt keine Bezugsfläche (${refs.join(', ')}); ${de(r.z, 0)} Ω gälten nur mit ihr.`)
        else if (miss > 0.05) strict.push(`Unter ${de(miss * 100, 0)} % des Paars fehlt die Bezugsfläche.`)
        if (out.z.share < PAIR_RUN) (slow ? calm : t ? warn : unknown).unshift(`Läuft nicht als Paar: Nur ${de(out.z.share * 100, 0)} % des Wegs liegen gleichmäßig nebeneinander, dort mit ${de(main.gap)} mm Abstand (rund ${de(r.z, 0)} Ω).`)
        else if (out.z.share < 0.75) zUnk.push(`Nur ${de(out.z.share * 100, 0)} % des Paars laufen gleichmäßig mit ${de(main.gap)} mm Abstand; der Rest ist nicht gerechnet.`)
        if (!t) unknown.push(out.z.share < PAIR_RUN ? 'Kein Zielwert angegeben.' : `Impedanz ${de(r.z, 0)} Ω, kein Zielwert angegeben.`)
        else if (miss <= 0.95 && Math.abs(r.z - t.ohm) > t.ohm * t.tol && !(alt && Math.abs(r.z - alt) <= alt * t.tol)) strict.push(`${out.z.share < PAIR_RUN ? `Ziel ${de(t.ohm, 0)} Ω` : `Impedanz ${de(r.z, 0)} Ω statt ${de(t.ohm, 0)} Ω`} ± ${de(t.tol * 100, 0)} %.${kind?.id === 'usb2' && !own ? ' Wichtig bei 480 Mbit/s; mit 12 Mbit/s (Anstiegszeit ab 4 ns) sind wenige Zentimeter unkritisch.' : ''}`)
      }
    }
    out.state = warn.length ? 'warn' : unknown.length ? 'unknown' : 'ok'
    if (slow && !warn.length) calm.unshift(`${kind!.label} ist langsam: Länge und Impedanz sind auf der Platine unkritisch.`)
    out.why = [...warn, ...unknown, ...calm].join(' ') || `Impedanz ${de(out.z!.ohm, 0)} Ω im Ziel (${de(t!.ohm, 0)} Ω ± ${de(t!.tol * 100, 0)} %${t!.trust === 'richtwert' ? ', Richtwert' : ''}), Längenunterschied ${de(q.skew)} mm.`
    return out
  })
}

/**
 * Masse oder Versorgung auf derselben Lage neben einem Paarabschnitt: freier Abstand (Median) auf der Seite der ersten und der
 * zweiten Bahn, soweit höchstens max mm; share = Anteil der Länge, neben dem sie liegt. gap nur, wenn sie überwiegend da ist,
 * seen auch sonst.
 */
interface Beside { gap?: number; seen?: number; share: number }
function besideOf(board: Board, s: Section, max: number, quiet: (net: number) => boolean): [Beside, Beside] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const reach = max + 2 * s.w + s.gap, every = Math.max(1, Math.ceil(s.pts.length / 80)), P = s.pts.map((p, i) => ({ p, o: s.away[i] })).filter((_, i) => i % every === 0)
  for (const { p } of P) { x0 = Math.min(x0, p.x - reach); y0 = Math.min(y0, p.y - reach); x1 = Math.max(x1, p.x + reach); y1 = Math.max(y1, p.y + reach) }
  const E: [Vec2, Vec2][] = []
  for (const z of board.zones) if (z.layer === s.layer && z.filled && !z.tear && quiet(z.net)) for (const l of [...z.polys, ...(z.holes ?? []).flat()]) l.forEach((b, k) => {
    const a = l[(k + l.length - 1) % l.length]
    if (Math.max(a.x, b.x) >= x0 && Math.min(a.x, b.x) <= x1 && Math.max(a.y, b.y) >= y0 && Math.min(a.y, b.y) <= y1) E.push([a, b])
  })
  /** Strecke vom Rand der Bahn bis zum ersten Kupfer in Richtung d */
  const ray = (p: Vec2, d: Vec2): number => {
    let best = Infinity
    for (const [a, b] of E) {
      const ex = b.x - a.x, ey = b.y - a.y, det = d.x * ey - d.y * ex; if (Math.abs(det) < 1e-12) continue
      const qx = a.x - p.x, qy = a.y - p.y, t = (qx * ey - qy * ex) / det, u = (qx * d.y - qy * d.x) / det
      if (t > 0 && t < best && u >= 0 && u <= 1) best = t
    }
    return best
  }
  const one = (g: number[]): Beside => {
    const near = g.filter(v => v <= max).sort((a, b) => a - b), share = g.length ? near.length / g.length : 0
    const seen = near.length ? Math.max(0.01, +near[near.length >> 1].toFixed(2)) : undefined
    return { share, seen, gap: share >= 0.5 ? seen : undefined }
  }
  return [
    one(P.map(({ p, o }) => ray({ x: p.x + o.x * s.w / 2, y: p.y + o.y * s.w / 2 }, o))),
    one(P.map(({ p, o }) => { const c = 1.5 * s.w + s.gap; return ray({ x: p.x - o.x * c, y: p.y - o.y * c }, { x: -o.x, y: -o.y }) })),
  ]
}

interface Section { layer: string; w: number; gap: number; len: number; at: Vec2; pts: Vec2[]; /** je Punkt: Richtung quer zur Bahn, vom Partner weg */ away: Vec2[] }
/** Abschnitte, in denen zwei Netze parallel auf derselben Lage laufen, nach Bahnbreite und freiem Abstand zusammengefasst (längster zuerst). */
function coupledRun(board: Board, p: number, n: number): { sections: Section[]; total: number } {
  // Bögen in Sehnen von höchstens 0,02 rad: So gelten zwei Sehnen gleichlaufender Bögen noch als parallel
  const segs = (net: number): Pick<Track, 'a' | 'b' | 'w' | 'layer'>[] => board.tracks.filter(t => t.net === net).flatMap(t => {
    if (!t.m) return [t]
    const { a, m, b } = t, A = Math.hypot(b.x - m.x, b.y - m.y), B = Math.hypot(b.x - a.x, b.y - a.y), C = Math.hypot(m.x - a.x, m.y - a.y), F = Math.abs((m.x - a.x) * (b.y - a.y) - (m.y - a.y) * (b.x - a.x))
    const q = arcPoints(a, m, b, F > 1e-9 ? 0.02 * (A * (B || C) * C) / (2 * F) : 1); return q.slice(1).map((e, i) => ({ a: q[i], b: e, w: t.w, layer: t.layer }))
  })
  const P = segs(p), N = segs(n), out = new Map<string, Section & { l1: number }>()
  const total = Math.max(1e-9, P.reduce((s, t) => s + Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), 0))
  for (const a of P) {
    const L = Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y); if (L < 1e-6) continue
    const ux = (a.b.x - a.a.x) / L, uy = (a.b.y - a.a.y) / L
    const cand: { s0: number; s1: number; gap: number; w: number; k: number }[] = []
    for (const b of N) {
      if (b.layer !== a.layer) continue
      const lb = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y); if (lb < 1e-6 || Math.abs(ux * (b.b.y - b.a.y) - uy * (b.b.x - b.a.x)) / lb > 0.02) continue
      const s = (q: Vec2) => (q.x - a.a.x) * ux + (q.y - a.a.y) * uy, so = ((b.a.x + b.b.x) / 2 - a.a.x) * uy - ((b.a.y + b.b.y) / 2 - a.a.y) * ux, off = Math.abs(so)
      const s0 = Math.max(0, Math.min(s(b.a), s(b.b))), s1 = Math.min(L, Math.max(s(b.a), s(b.b))), gap = off - (a.w + b.w) / 2
      // weiter auseinander als das Zehnfache der Bahnbreite koppelt nichts mehr
      if (s1 - s0 > 1e-6 && gap > 0 && gap < 10 * Math.max(a.w, b.w)) cand.push({ s0, s1, gap, w: (a.w + b.w) / 2, k: so > 0 ? -1 : 1 })
    }
    // je Stelle nur die nächste Bahn des Partners
    const cuts = [...new Set(cand.flatMap(c => [c.s0, c.s1]))].sort((x, y) => x - y)
    for (let i = 1; i < cuts.length; i++) {
      const m = (cuts[i - 1] + cuts[i]) / 2, len = cuts[i] - cuts[i - 1], c = cand.filter(c => c.s0 <= m && c.s1 >= m).sort((x, y) => x.gap - y.gap)[0]; if (!c || len < 1e-6) continue
      const key = `${a.layer}|${c.w.toFixed(2)}|${c.gap.toFixed(2)}`, at = { x: a.a.x + ux * m, y: a.a.y + uy * m }
      let e = out.get(key); if (!e) out.set(key, e = { layer: a.layer, w: c.w, gap: c.gap, len: 0, at, pts: [], away: [], l1: 0 })
      e.len += len; if (len > e.l1) { e.l1 = len; e.at = at }
      for (let k = 0, m = Math.max(1, Math.ceil(len / 0.5)); k < m; k++) { const x = cuts[i - 1] + len * (k + 0.5) / m; e.pts.push({ x: a.a.x + ux * x, y: a.a.y + uy * x }); e.away.push({ x: uy * c.k, y: -ux * c.k }) }
    }
  }
  return { sections: [...out.values()].sort((a, b) => b.len - a.len), total }
}
