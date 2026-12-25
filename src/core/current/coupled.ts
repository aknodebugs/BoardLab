// Strom und Erwärmung zusammen: Der Strom heizt das Kupfer, warmes Kupfer hat mehr Widerstand, das heizt weiter.
//
// Runde für Runde: Strom mit der Temperatur je Lage und Stelle → Verluste je Lage → Endtemperatur der Platine (thermal/solver.ts) →
// spezifischer Widerstand je Zelle … bis sich keine Stelle mehr um 0,5 K ändert. Gerechnet wird zuerst mit einem Viertel der Zellen,
// die letzten Runden mit vollem Raster. Bei festem Strom wächst die Leistung mit 0,393 % je Kelvin (bezogen auf 20 °C): Bringt der Strom ohne diese
// Rückwirkung schon rund 250 K, gibt es keinen Endzustand mehr – das wird gemeldet, nicht gerechnet.
import type { Board, Vec2 } from '../model'
import type { Basis, Input } from '../calc/basis'
import { arcPoints } from '../geom'
import { ipc2152Rise, ipc2221Limits } from '../checks'
import { rhoCu } from '../calc/copper'
import { defaultThermalSettings, K_FR4, K_FR4_Z, simulateThermal, type HeatMap, type PartPower, type ThermalResult, type ThermalSettings } from '../thermal/solver'
import { defaultCurrentSettings, type CurrentResult, type CurrentSettings, type CurrentTerminal } from './solver'
import { simulateNets, type TrackFlow } from './flow'

/** Ab dieser Änderung zwischen zwei Runden gilt die Temperatur als gefunden, in K */
export const TEMP_STOP = 0.5
/** Darüber wird abgebrochen: FR4 (Glasübergang 130–170 °C) ist längst zerstört */
const T_LIMIT = 350
const MAX_ROUNDS = 25
export interface CopperTemp { net: string; layer: string; /** nach Kupferfläche gemittelt, °C */ mean: number; max: number; /** Anteil der Stromwärme an der heißesten Stelle, K */ amps: number }
export interface CoupledResult {
  results: CurrentResult[]
  errors: { net: string; message: string }[]
  /** Endzustand mit Bauteilen und Stromwärme (nur stationär brauchbar: ein einziges Bild) */
  thermal: ThermalResult
  /** Endzustand nur mit den Bauteilen, ohne Stromwärme; fehlt, wenn kein Bauteil Wärme abgibt */
  partsOnly?: ThermalResult
  rounds: number
  /** größte Änderung einer Stelle in der letzten Runde, K */
  change: number
  /** false: kein Endzustand gefunden – die Werte sind dann unbrauchbar */
  converged: boolean
  temps: CopperTemp[]
  warnings: string[]
  /** Wärmeleitfähigkeit des FR4 dicht an einer Bahn, √(in der Ebene · quer), W/(m·K) */
  kFr4?: number
  /** Bereich lo/hi für die höchste Kupfertemperatur */
  basis: Basis
}

/** Stromwärme je Lage als Wärmequellen für die Wärmerechnung */
export const heatMapsOf = (results: CurrentResult[]): HeatMap[] =>
  results.filter(r => r.power > 0).flatMap(r => r.layers.map(l => ({ ox: r.ox, oy: r.oy, dx: r.dx, nx: r.nx, ny: r.ny, data: l.heat!, layer: l.layer })))

/** Endtemperatur einer Kupferlage an einer Stelle in °C (außerhalb der Platine: nächste Zelle am Rand des Rasters, sonst Luft) */
export function tempIn(t: ThermalResult): (layer: string, x: number, y: number) => number {
  const field = new Map(t.fields.flatMap((f, i) => f.layers.map(l => [l, i] as const)))
  return (layer, x, y) => {
    const i = Math.max(0, Math.min(t.nx - 1, Math.floor((x - t.ox) / t.dx))), j = Math.max(0, Math.min(t.ny - 1, Math.floor((y - t.oy) / t.dx))), c = j * t.nx + i
    return t.inside[c] ? t.layerSteady[field.get(layer) ?? 0][c] : t.ambientEff
  }
}

/**
 * Ströme aller Netze zusammen mit der Erwärmung der Platine.
 * @param powers Verlustleistung der Bauteile (heizen das Kupfer mit)
 */
export function simulateCoupled(
  board: Board, terms: Record<string, CurrentTerminal[]>, nets: string[], powers: PartPower[] = [],
  current: CurrentSettings = defaultCurrentSettings, thermal: ThermalSettings = defaultThermalSettings, onProgress?: (f: number) => void
): CoupledResult {
  const steady: ThermalSettings = { ...thermal, outerCopperOz: thermal.outerCopperOz ?? current.outerCopperOz, frames: 1, duration: 1, gridCheck: false }
  const cur = { ...current, outerCopperOz: steady.outerCopperOz }, parts = powers.filter(p => p.power > 0), warnings: string[] = []
  // Der Bereich der Leistungen (pLo, pHi) zählt erst im Endzustand: in den ersten Runden und beim Anteil der Bauteile ohne ihn
  const plain = parts.map(({ pLo: _lo, pHi: _hi, ...p }) => p), partsOnly = parts.length ? simulateThermal(board, plain, steady) : undefined
  let tempAt: CurrentSettings['tempAt'] = partsOnly ? tempIn(partsOnly) : () => thermal.ambient
  let rounds = 0, change = Infinity, converged = false, fine = false, last: ThermalResult | undefined = partsOnly
  let sim!: ReturnType<typeof simulateNets>, th!: ThermalResult
  while (rounds < MAX_ROUNDS) {
    rounds++
    // in den ersten Runden zählt nur die Temperatur: grob gerechnet weicht die Leistung wenig ab, die Verteilung kaum
    sim = simulateNets(board, terms, nets, fine ? { ...cur, tempAt } : { ...cur, tempAt, gridCheck: false, maxCells: Math.max(5000, cur.maxCells / 4) })
    const end = fine || !sim.results.length   // ohne Strom gibt es nur diese eine Runde
    th = simulateThermal(board, end ? parts : plain, end ? { ...steady, gridCheck: thermal.gridCheck } : steady, undefined, heatMapsOf(sim.results))
    change = 0
    for (let f = 0; f < th.layerSteady.length; f++) for (let c = 0; c < th.inside.length; c++) if (th.inside[c]) change = Math.max(change, Math.abs(th.layerSteady[f][c] - (last ? last.layerSteady[f][c] : thermal.ambient)))
    last = th; tempAt = tempIn(th)
    onProgress?.(Math.min(0.95, fine ? 0.9 : rounds / (rounds + 3)))
    if (th.steadyMax > T_LIMIT || !sim.results.length) break
    if (change < TEMP_STOP) { if (fine) { converged = true; break } fine = true }
  }
  // Der letzte Strom gehört zur vorletzten Temperatur; beide liegen höchstens TEMP_STOP auseinander (0,2 % Widerstand)
  if (sim.results.length && !converged) warnings.push(th.steadyMax > T_LIMIT
    ? `Kein Endzustand: Die Rechnung überschreitet ${T_LIMIT} °C und steigt weiter. Bei diesem Strom heizt sich das Kupfer selbst auf, bis es durchbrennt.`
    : `Die Temperatur ist nach ${rounds} Runden noch nicht gefunden (letzte Änderung ${de(change)} K) – Werte nicht verwenden.`)
  const temps = sim.results.flatMap(r => coppers(r, tempIn(th), partsOnly ? tempIn(partsOnly) : () => th.ambientEff))
  onProgress?.(1)
  return { ...sim, thermal: th, partsOnly, rounds, change, converged, temps, warnings, kFr4: Math.sqrt((thermal.kFr4 ?? K_FR4) * (thermal.kFr4Z ?? K_FR4_Z)), basis: basisOf(board, th, rounds, change, converged, temps, parts) }
}

const de = (v: number, d = 1) => v.toLocaleString('de-DE', { maximumFractionDigits: d })

/** Temperatur des Kupfers je Lage eines Netzes, soweit es mit der Quelle verbunden ist */
function coppers(r: CurrentResult, at: (layer: string, x: number, y: number) => number, base: (layer: string, x: number, y: number) => number): CopperTemp[] {
  return r.layers.flatMap(l => {
    let s = 0, n = 0, mx = -Infinity, amps = 0
    for (let c = 0; c < l.v.length; c++) if (!Number.isNaN(l.v[c])) { const x = r.ox + (c % r.nx + 0.5) * r.dx, y = r.oy + (Math.floor(c / r.nx) + 0.5) * r.dx, t = at(l.layer, x, y); s += t; n++; if (t > mx) { mx = t; amps = t - base(l.layer, x, y) } }
    return n ? [{ net: r.net, layer: l.layer, mean: s / n, max: mx, amps }] : []
  })
}

function basisOf(board: Board, th: ThermalResult, rounds: number, change: number, converged: boolean, temps: CopperTemp[], parts: PartPower[]): Basis {
  const hot = temps.reduce<CopperTemp | undefined>((a, t) => !a || t.max > a.max ? t : a, undefined), rise = hot ? hot.max - th.ambientEff : NaN, u = uncertainty(th)
  const inputs: Input[] = [
    { name: 'Rückwirkung der Wärme auf den Widerstand', value: `${rounds} Runden, letzte Änderung ${de(change, 2)} K`, trust: converged ? 'gerechnet' : 'fehlt', source: 'Kupfer 0,393 % je Kelvin (IEC 60028)' },
    ...(parts.length ? [] : [{ name: 'Verlustleistung der Bauteile', value: '', trust: 'fehlt' as const, ask: 'Welche Bauteile werden warm, mit wie viel Watt? Ohne Angabe heizen nur die Leiterbahnen.' }]),
    ...(th.basis?.inputs ?? []),
  ]
  return { method: 'Strom und Endtemperatur der Platine im Wechsel gerechnet, Widerstand des Kupfers je Lage und Stelle nach seiner Temperatur', inputs,
    ...(converged && hot ? { lo: th.ambientEff + rise * (1 - u[0]), hi: th.ambientEff + rise * (1 + u[1]) } : {}),
    limits: ['Endzustand bei dauernd fließendem Strom; kurze Stromstöße bleiben kühler', ...(th.basis?.limits ?? []).filter(l => !/ändern ihre Verluste/.test(l)), 'Die Verluste der Bauteile selbst gelten als fest'] }
}
/** relative Unsicherheit der Erwärmung aus der Wärmerechnung, nach unten und oben */
const uncertainty = (th: ThermalResult): [number, number] => {
  const rise = th.steadyMax - th.ambientEff, b = th.basis
  return b?.hi !== undefined && b.lo !== undefined && rise > 0 ? [Math.min(1, (th.steadyMax - b.lo) / rise), (b.hi - th.steadyMax) / rise] : [0.3, 0.3]
}

/** Strom je Leiterbahn mit der Erwärmung auf dieser Platine neben dem Normwert (rise nach IPC-2221) */
export interface TrackHeat extends TrackFlow {
  /** Temperatur der Bahn im Endzustand (heißeste Stelle längs der Mitte), °C */
  temp: number
  /** Erwärmung gegen die Umgebung, K – mit allem, was die Platine heizt */
  riseBoard: number
  /** davon durch Strom in den Leiterbahnen, K (diese und benachbarte Bahnen) */
  riseAmps: number
  /** zum Vergleich: einzelne Bahn ohne Kupferfläche darunter nach den Messungen der IPC-2152, K (nur Außenlagen) */
  rise2152?: number
  /** lo/hi für riseBoard; limits erklären den Unterschied zum Normwert */
  basis: Basis
}

/**
 * Erwärmung jeder Bahn: Wert nach IPC-2221 (rise) und gerechnet für diese Platine.
 *
 * Warum beide abweichen: Die Kurven der IPC-2221 für Außenlagen gehen auf Messungen der 1950er-Jahre zurück und passen in
 * Nachrechnungen nur zu Platten mit einer Kupferfläche von 35 µm auf der Rückseite (J. Adam, „New correlations between electrical
 * current and temperature rise in PCB traces", 20th SEMI-THERM, 2004). Die Kurven für Innenlagen sind keine eigenen Messungen, sondern der
 * halbe Strom (k = 0,024 statt 0,048); D. Brooks und J. Adam (Signal Integrity Journal, 2019) halten sie für falsch: FR4 leitet besser als Luft,
 * Innenlagen werden bei gleichem Strom nicht wärmer als Außenlagen.
 */
export function trackHeat(board: Board, flows: TrackFlow[], c: CoupledResult): TrackHeat[] {
  const at = tempIn(c.thermal), base = c.partsOnly && tempIn(c.partsOnly), air = c.thermal.ambientEff, u = uncertainty(c.thermal)
  return flows.map(f => {
    const tr = board.tracks[f.i], pts: Vec2[] = tr.m ? arcPoints(tr.a, tr.m, tr.b, 0.2) : [tr.a, tr.b]
    let temp = -Infinity, own = 0
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / c.thermal.dx))
      for (let i = 0; i <= n; i++) {
        const x = a.x + (b.x - a.x) * i / n, y = a.y + (b.y - a.y) * i / n, t = at(tr.layer, x, y)
        if (t > temp) { temp = t; own = t - (base ? base(tr.layer, x, y) : air) }
      }
    }
    // Bahn schmaler als eine Zelle: Das Raster kennt nur die Mitteltemperatur der Zelle, dicht an der Bahn fehlt das letzte Stück
    // Temperaturgefälle im FR4, P'/(π·λ)·ln(Zelle/Breite) auf einer Außenlage (Halbraum), die Hälfte innen (Vollraum)
    const k = c.kFr4 ?? Math.sqrt(K_FR4 * K_FR4_Z), thin = f.w < c.thermal.dx ? f.amps * f.amps * rhoCu(temp) / (f.w * f.t * 1e-6) / ((f.outer ? 1 : 2) * Math.PI * k) * Math.log(c.thermal.dx / f.w) : 0
    temp += thin; own += thin
    const rise = temp - air, more = own > f.rise * 1.15, less = own < f.rise / 1.15
    const why = more ? 'Hier wird die Bahn durch Strom wärmer als nach der Norm: Benachbarte Bahnen heizen mit, oder es fehlt die Kupferfläche auf der Gegenseite, die in den Kurven der Norm steckt.'
      : less ? 'Hier bleibt die Bahn kühler als nach der Norm: Kupferflächen, Pads und kurze Wege führen Wärme ab' + (f.outer ? '.' : '; für Innenlagen setzt die Norm außerdem nur den halben Strom an, obwohl FR4 besser kühlt als Luft.')
        : 'Norm und Rechnung liegen für die Stromwärme dieser Bahn nah beieinander.'
    return { ...f, temp, riseBoard: rise, riseAmps: own, ...(f.outer ? { rise2152: ipc2152Rise(f.amps, f.w, f.t) } : {}), basis: {
      method: `Temperatur aus der Wärmerechnung dieser Platine; Normwert ${de(f.rise)} K nach IPC-2221 (I = k·ΔT^0,44·A^0,725, k = ${f.outer ? '0,048 außen' : '0,024 innen'})`,
      ...(c.converged ? { lo: rise * (1 - u[0]), hi: rise * (1 + u[1]) } : {}),
      limits: [why, 'Die Norm kennt nur eine einzelne lange Bahn in ruhender Luft, ohne Bauteile, Nachbarbahnen und Flächen.',
        ...(f.outer ? [`Messungen der IPC-2152, einzelne Bahn ohne Kupferfläche darunter: ${de(ipc2152Rise(f.amps, f.w, f.t))} K.`] : []), 'Einzelne Bahnen auf Platinen mit wenig Kupfer hängen stark vom Laminat ab: Die Messplatten der IPC-2152 leiten in der Ebene mit 0,49 W/(m·K). Leitet das eigene FR4 auch so schlecht, wird die Bahn rund 10 % wärmer als gerechnet (im Bereich enthalten).', ...ipc2221Limits(f.amps, f.w, f.t, f.rise),
        ...(thin > 0.05 ? [`Bahn schmaler als eine Zelle der Wärmerechnung (${de(c.thermal.dx, 2)} mm): für das letzte Stück im FR4 sind ${de(thin)} K dazugerechnet.`] : [])],
    } }
  })
}
