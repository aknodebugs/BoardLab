// Strom & Wärme in einem Lauf: Ströme, Verluste im Kupfer, Temperatur der Platine und Widerstand im Wechsel, bis sich nichts mehr
// ändert (core/current/coupled.ts), danach der zeitliche Verlauf der Erwärmung mit den gefundenen Strömen. Läuft im Worker;
// hier ohne Worker und React, damit es sich prüfen lässt.
import type { Board, Vec2 } from '@core/model'
import type { CurrentSettings, CurrentTerminal } from '@core/current/solver'
import { heatMapsOf, simulateCoupled, type CoupledResult } from '@core/current/coupled'
import { simulateThermal, type PartPower, type ThermalResult, type ThermalSettings } from '@core/thermal/solver'
import { exact } from '@core/thermal/partPower'
import { fmt } from './util'

/** ok = eingeschwungen; durchgehend = Temperatur steigt ohne Ende; offen = nach allen Runden nicht gefunden; ohne = kein Netz ließ sich rechnen */
export type FlowState = 'ok' | 'durchgehend' | 'offen' | 'ohne'
export interface FlowRun {
  state: FlowState
  coupled: CoupledResult
  /** Verlauf und Endzustand der Platine; fehlt, wenn es keinen Endzustand gibt */
  thermal?: ThermalResult
  ms: number
}
/** Ab hier bricht simulateCoupled ab */
const LIMIT = 350

export const stateOf = (c: CoupledResult): FlowState => !c.results.length ? 'ohne' : c.converged ? 'ok' : c.thermal.steadyMax > LIMIT ? 'durchgehend' : 'offen'

export function flowRun(board: Board, terms: Record<string, CurrentTerminal[]>, nets: string[], powers: PartPower[], current: CurrentSettings, settings: ThermalSettings, onProgress?: (f: number) => void): FlowRun {
  // Den Bereich der Bauteil-Leistungen rechnet simulateCoupled mit: beide Grenzen als eigener Endzustand
  const t0 = Date.now(), coupled = simulateCoupled(board, terms, nets, powers, current, settings, f => onProgress?.(0.75 * f)), state = stateOf(coupled), end = coupled.thermal
  if (state === 'durchgehend' || state === 'offen' || state === 'ohne' && !powers.length) return { state, coupled, ms: Date.now() - t0 }
  // Verlauf über die Zeit; Bereich und Rasterfehler gehören zum Endzustand und stammen aus dem Wechsellauf
  const run = simulateThermal(board, exact(powers), { ...settings, gridCheck: false }, f => onProgress?.(0.75 + 0.25 * f), heatMapsOf(coupled.results))
  const parts = run.parts.map(p => ({ ...p, basis: end.parts.find(q => q.ref === p.ref)?.basis ?? p.basis }))
  return { state, coupled, thermal: { ...run, parts, gridErr: end.gridErr, basis: end.basis }, ms: Date.now() - t0 }
}

/** Heißeste Stelle der Platine im letzten Schritt */
function hottest(t: ThermalResult): Vec2 {
  let k = -1
  for (let c = 0; c < t.steady.length; c++) if (t.inside[c] && (k < 0 || t.steady[c] > t.steady[k])) k = c
  return { x: t.ox + (k % t.nx + 0.5) * t.dx, y: t.oy + (Math.floor(k / t.nx) + 0.5) * t.dx }
}
export interface NoEnd { title: string; text: string; net?: string; layer?: string; at?: Vec2 }
/** Warum es keine Temperatur gibt und wo es am heißesten wird; undefined, wenn alles eingeschwungen ist */
export function noEnd(r: FlowRun): NoEnd | undefined {
  if (r.state === 'ok' || r.state === 'ohne') return undefined
  const hot = r.coupled.temps.reduce<CoupledResult['temps'][number] | undefined>((a, t) => !a || t.amps > a.amps ? t : a, undefined)
  const amps = r.coupled.results.find(x => x.net === hot?.net)?.totalCurrent, at = hottest(r.coupled.thermal)
  const where = hot ? { net: hot.net, layer: hot.layer, at } : { at }
  if (r.state === 'offen') return { ...where, title: 'Temperatur nicht gefunden', text: `Nach ${r.coupled.rounds} Runden ändert sie sich noch um ${fmt(r.coupled.change, 1)} K je Runde. Es gibt deshalb kein Ergebnis.` }
  return { ...where, title: 'Kein Endzustand',
    text: `Warmes Kupfer leitet schlechter und wird dadurch noch wärmer. Bei ${hot && amps ? `${fmt(amps, amps < 10 ? 2 : 1)} A in ${hot.net.replace(/^\//, '')}` : 'diesen Strömen'} findet das kein Ende: Bei ${LIMIT} °C hat BoardLab abgebrochen, die Leiterbahn brennt vorher durch. Eine Temperatur lässt sich nicht angeben.` }
}

/** Kupfertemperaturen je Netz, heißestes zuerst (höchste Stelle über alle Lagen und die Lage dazu) */
export function netTemps(c: CoupledResult): Map<string, { max: number; layer: string; amps: number }> {
  const out = new Map<string, { max: number; layer: string; amps: number }>()
  for (const t of c.temps) { const o = out.get(t.net); if (!o || t.max > o.max) out.set(t.net, { max: t.max, layer: t.layer, amps: t.amps }) }
  return new Map([...out].sort((a, b) => b[1].max - a[1].max))
}
