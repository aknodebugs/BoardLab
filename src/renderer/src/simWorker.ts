// Rechnet die Schaltungssimulation (Verlauf, Monte-Carlo, Fehleranalyse) im Hintergrund, damit die Oberfläche bedienbar bleibt.
import { runTraces } from '@core/sim/service'
import { faultAnalysis, monteCarlo, type McOptions, type FaultOptions, type Probe, type Spec } from '@core/sim/analysis'
import type { SimNetlist } from '@core/sim/netlist'

export type SimMsg =
  | { kind: 'run'; netlist: SimNetlist; probes: Probe[]; tstop: number; zero: boolean }
  | { kind: 'mc'; netlist: SimNetlist; spec: Spec; opts: Omit<McOptions, 'onProgress'> }
  | { kind: 'faults'; netlist: SimNetlist; spec: Spec; opts: Omit<FaultOptions, 'onProgress'> }

self.onmessage = (e: MessageEvent<SimMsg>) => {
  const m = e.data
  try {
    if (m.kind === 'run') self.postMessage({ kind: 'run', result: runTraces(m.netlist, m.probes, { tstop: m.tstop, zero: m.zero }) })
    else if (m.kind === 'mc') self.postMessage({ kind: 'mc', result: monteCarlo(m.netlist, m.spec, { ...m.opts, onProgress: f => self.postMessage({ kind: 'progress', f }) }) })
    else self.postMessage({ kind: 'faults', result: faultAnalysis(m.netlist, m.spec, { ...m.opts, onProgress: f => self.postMessage({ kind: 'progress', f }) }) })
  } catch (err) { self.postMessage({ kind: 'error', message: (err as Error).message }) }
}
