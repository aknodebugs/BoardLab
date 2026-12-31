// Rechnet die Schaltungssimulation (Verlauf, Anlauf, Kennlinie, Frequenzgang, Leistungen, Monte-Carlo, Fehleranalyse) im Hintergrund,
// damit die Oberfläche bedienbar bleibt. Antwort: { kind, result }, zwischendurch { kind: 'progress', f }, bei Fehlern { kind: 'error', message }.
import './partDataIn'
import { acSweep, faultAnalysis, loopGains, monteCarlo, operatingPoint, powerByPart, runTraces, startup, sweep, type AcSpan, type McOptions, type FaultOptions, type Probe, type Spec } from '@core/sim/service'
import type { SimNetlist } from '@core/sim/netlist'
import { runBench, type BenchRequest } from '@core/review/benchState'
import { judgeBench, type JudgeRequest } from '@core/review/findings'
import { reportStudies } from '@core/export/simReport'
import { netElectrics } from '@core/current/overview'
import type { Board } from '@core/model'

export type SimMsg =
  | { kind: 'run'; netlist: SimNetlist; probes: Probe[]; tstop: number; zero: boolean }
  | { kind: 'mc'; netlist: SimNetlist; spec: Spec; opts: Omit<McOptions, 'onProgress'> }
  | { kind: 'faults'; netlist: SimNetlist; spec: Spec; opts: Omit<FaultOptions, 'onProgress'> }
  | { kind: 'op'; netlist: SimNetlist; open?: Record<string, string[]> }
  | { kind: 'startup'; netlist: SimNetlist; opts: { nets?: string[]; ramp?: number; tstop?: number } }
  | { kind: 'sweep'; netlist: SimNetlist; spec: Spec; opts: { ref: string; from: number; to: number; steps?: number; log?: boolean } }
  | { kind: 'ac'; netlist: SimNetlist; opts: { source: string; probe: Probe } & AcSpan }
  | { kind: 'loops'; netlist: SimNetlist; opts: Partial<AcSpan> }
  | { kind: 'bench'; q: BenchRequest }
  | { kind: 'judge'; q: JudgeRequest }
  | { kind: 'report'; netlist: SimNetlist; values: Record<string, string>; rails: string[]; startup: boolean }
  | { kind: 'copper'; board: Board; amps: Record<string, number>; volts: Record<string, number>; maxDrop?: number }
  | { kind: 'power'; netlist: SimNetlist; opts: { tstop?: number; window?: number; open?: Record<string, string[]> } }

const onProgress = (f: number) => self.postMessage({ kind: 'progress', f })
function calc(m: SimMsg): unknown {
  switch (m.kind) {
    case 'run': return runTraces(m.netlist, m.probes, { tstop: m.tstop, zero: m.zero })
    case 'mc': return monteCarlo(m.netlist, m.spec, { ...m.opts, onProgress })
    case 'faults': return faultAnalysis(m.netlist, m.spec, { ...m.opts, onProgress })
    case 'op': return operatingPoint(m.netlist, m.open)
    case 'startup': return startup(m.netlist, m.opts)
    case 'sweep': return sweep(m.netlist, m.spec, { ...m.opts, onProgress })
    case 'ac': return acSweep(m.netlist, m.opts)
    case 'loops': return loopGains(m.netlist, m.opts)
    case 'bench': return runBench(m.q)
    case 'judge': return judgeBench(m.q)
    case 'report': return reportStudies(m.netlist, m.values, m.rails, { startup: m.startup })
    case 'copper': return netElectrics(m.board, { simulated: new Map(Object.entries(m.amps)), volts: new Map(Object.entries(m.volts)), maxDrop: m.maxDrop, impedance: false }).nets
    case 'power': return powerByPart(m.netlist, m.opts)
  }
}
self.onmessage = (e: MessageEvent<SimMsg>) => {
  try { self.postMessage({ kind: e.data.kind, result: calc(e.data) }) }
  catch (err) { self.postMessage({ kind: 'error', message: (err as Error).message }) }
}
