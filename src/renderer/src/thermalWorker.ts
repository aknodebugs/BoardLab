import { simulateThermal, type HeatMap, type PartPower, type ThermalSettings } from '@core/thermal/solver'
import { simulateCurrent, type CurrentSettings, type CurrentTerminal } from '@core/current/solver'
import { simulateNets } from '@core/current/flow'
import { buildCircuit, type CircuitConfig } from '@core/circuit/build'
import { CoSim, runBoard, stepLimit } from '@core/firmware/cosim'
import type { PartLibrary } from '@core/parts/resolve'
import type { PkgInfo } from '@core/packages'
import type { Board } from '@core/model'
import { runSimChecks, type SimCheck } from '@core/review/expect'
import { calibrate, withCalib, type CalibParams, type ThermalPoint } from '@core/thermal/measure'

interface SimMsg { board: Board; pkgs: Map<string, PkgInfo>; lib: PartLibrary; cfg: CircuitConfig; js?: string }
type Msg =
  | { kind?: 'thermal'; board: Board; powers: PartPower[]; settings: ThermalSettings; heatMaps?: HeatMap[] }
  | { kind: 'current'; board: Board; net: string; terminals: CurrentTerminal[]; settings: CurrentSettings }
  | { kind: 'currents'; board: Board; nets: string[]; terms: Record<string, CurrentTerminal[]>; settings: CurrentSettings }
  | ({ kind: 'circuit'; duration: number } & SimMsg)
  | ({ kind: 'live'; window: number } & SimMsg)
  | { kind: 'checks'; board: Board; checks: SimCheck[]; pkgs: Map<string, PkgInfo>; lib: PartLibrary; cfg: CircuitConfig; powers: Record<string, number> }
  | { kind: 'live-switch'; ref: string; closed: boolean }
  | { kind: 'calibrate'; board: Board; powers: PartPower[]; settings: ThermalSettings; heatMaps?: HeatMap[]; points: ThermalPoint[]; start?: CalibParams }

let live: { co: CoSim; window: number; sent: number } | undefined

/** Laufende Aufnahme: rechnet stückweise weiter und sendet jeden Abschnitt an die Oberfläche. */
function liveLoop() {
  const L = live
  if (!L) return
  const { co } = L, c = co.built.circuit
  const N = 40, chunk = L.window / 25, dtS = chunk / N, t0 = co.sim.time
  const t = new Float32Array(N), v = c.nodes.map(() => new Float32Array(N)), i = c.elems.map(() => new Float32Array(N))
  try {
    for (let k = 0; k < N; k++) {
      const s = co.advance(t0 + (k + 1) * dtS, stepLimit(L.window))
      t[k] = t0 + (k + 0.5) * dtS
      for (let n = 1; n < c.nodes.length; n++) v[n][k] = s.v[n]
      for (let e = 0; e < c.elems.length; e++) i[e][k] = s.i[e]
    }
  } catch (err) { self.postMessage({ type: 'error', message: (err as Error).message }); live = undefined; return }
  const serial = co.serial.slice(L.sent); L.sent = co.serial.length
  if (co.serial.length > 300) { co.serial.splice(0, co.serial.length - 300); L.sent = co.serial.length }
  self.postMessage({ type: 'live', t, v, i, p: Float32Array.from(co.takePower()), failed: co.sim.failed, serial, fwError: co.fw?.error ?? '' })
  setTimeout(liveLoop, 30)
}

self.onmessage = (e: MessageEvent<Msg>) => {
  try {
    let last = 0
    const progress = (f: number) => { if (f - last > 0.02 || f >= 1) { last = f; self.postMessage({ type: 'progress', f }) } }
    const m = e.data
    if (m.kind === 'live') {
      const co = new CoSim(buildCircuit(m.board, m.pkgs, m.lib, m.cfg, !!m.js), m.js)
      live = { co, window: m.window, sent: 0 }
      liveLoop()
      return
    }
    if (m.kind === 'live-switch') {
      const el = live?.co.built.circuit.elems.find(x => x.t === 'SW' && x.ref === m.ref)
      if (el && el.t === 'SW') el.closed = m.closed
      return
    }
    if (m.kind === 'calibrate') {
      // Wärmerechnungen mit weniger Bildern (der Endzustand und Messzeitpunkte bis zur Rechendauer bleiben gleich genau genug)
      const s = { ...m.settings, frames: Math.min(m.settings.frames, 20) }
      self.postMessage({ type: 'done', res: calibrate(m.board, m.points, m.settings.ambient, p => simulateThermal(m.board, m.powers, withCalib(s, p), undefined, m.heatMaps ?? []), { start: m.start, onProgress: progress }) })
      return
    }
    if (m.kind === 'checks') { self.postMessage({ type: 'done', res: runSimChecks(m.board, m.checks, { pkgs: m.pkgs, lib: m.lib, cfg: m.cfg, powers: m.powers }) }); return }
    const res = m.kind === 'current' ? simulateCurrent(m.board, m.net, m.terminals, m.settings, progress)
      : m.kind === 'currents' ? simulateNets(m.board, m.terms, m.nets, m.settings, progress)
      : m.kind === 'circuit' ? runBoard(m.board, m.pkgs, m.lib, m.cfg, m.duration, m.js, progress)
        : simulateThermal(m.board, m.powers, m.settings, progress, m.heatMaps ?? [])
    self.postMessage({ type: 'done', res })
  } catch (err) {
    self.postMessage({ type: 'error', message: (err as Error).message })
  }
}
