// MCP-Werkzeuge der Schaltungssimulation: sim_run (Arbeitspunkt, Zeitverlauf, SPICE) und sim_analyze (alle Untersuchungen, Art in kind).
// sim_montecarlo, sim_faults und sim_spice sind darin aufgegangen und bleiben unter dem alten Namen aufrufbar (handTools.ts, REPLACED).
import { z } from 'zod'
import type { ToolFn } from './calcTools'
import type { Session } from './session'
import { mergeMeasured } from '../core/current/measured'
import { recorded, simAnalyze, type SimAnalyzeArgs, type SimFaultArgs, type SimMcArgs } from './sim'

const common = {
  sources: z.array(z.object({ net: z.string(), volts: z.number(), series_ohm: z.number().min(0).optional().describe('Standard 0,05 (geschätzt)') })).optional().describe('▸Einspeisungen {net, volts, series_ohm (Standard 0,05 geschätzt)}¦; sonst aus Netznamen und Steckern angenommen'),
  loads: z.array(z.object({ net: z.string(), ohm: z.number().positive().optional(), amp: z.number().positive().optional().describe('¦A') })).optional().describe('für nicht simulierte ICs'),
  closed: z.array(z.string()).optional().describe('geschlossene Taster und Schalter'),
  pots_percent: z.record(z.string(), z.number().min(0).max(100)).optional().describe('¦Potentiometer → Stellung, Standard 50'),
  ic_loads: z.boolean().optional().describe('¦false = ohne typische Stromaufnahme der ICs'),
  auto_sources: z.boolean().optional().describe('¦true = zusätzlich zu sources ableiten')
}
const detail = z.boolean().optional().describe('true = Modell und geschätzte Werte je Bauteil')
const metric = z.enum(['dc', 'final', 'mean', 'rms', 'min', 'max', 'pp']).optional().describe('¦montecarlo, faults: Standard dc, mit tstop_ms der Mittelwert der zweiten Hälfte')
const tolerances = z.record(z.string(), z.number().min(0).max(100)).optional().describe('¦montecarlo, faults: eigene Toleranzen je Bauteilkennung in %, 0 = ohne Streuung (z. B. {"Quelle +5V": 0})')
const only = z.array(z.string()).optional().describe('¦montecarlo, faults: nur diese Bauteile'), time = z.number().positive().max(10000).optional()
/** Angaben von montecarlo und faults */
const spread = { metric, start_from_zero: z.boolean().optional().describe('¦Zeitverlauf ab 0 V/0 A statt aus dem Arbeitspunkt'), tolerances_percent: tolerances, only }
const mc = { runs: z.number().int().min(10).max(5000).optional().describe('¦montecarlo: Standard 500'), seed: z.number().int().optional().describe('¦montecarlo: Standard 1'), distribution: z.enum(['gauss', 'uniform']).optional(), sigma_divisor: z.number().min(1).max(6).optional().describe('¦montecarlo: Toleranzband = ±σ·dieser Zahl, Standard 3') }
const faults = { band_percent: z.number().positive().optional().describe('faults: Sollband ± %¦, Standard 5'), min: z.number().optional().describe('¦faults: Untergrenze statt band_percent'), max: z.number().optional().describe('¦faults: Obergrenze'), limit: z.number().int().positive().optional().describe('¦faults: höchstens so viele Fehler ausgeben, Standard 40') }

/** Was je Art zählt; anderes wäre wirkungslos und wird abgelehnt */
const USES: Record<string, string[]> = {
  findings: [], operating_point: [], loops: [], startup: ['net', 'tstop_ms', 'ramp_ms'], sweep: ['net', 'ref', 'vary', 'from', 'to', 'steps', 'log'], frequency: ['net', 'ref', 'source', 'from', 'to', 'steps'], power: ['tstop_ms'],
  montecarlo: ['net', 'ref', 'tstop_ms', ...Object.keys(spread), ...Object.keys(mc)], faults: ['net', 'ref', 'tstop_ms', ...Object.keys(spread), ...Object.keys(faults)]
}
type Part = { ref: string; model: string; estimated?: string[] }
/** Die Modelle je Bauteil machen das meiste der Antwort aus: ohne detail nur, wo die Funktion fehlt; der Rest als Liste der Bezeichner */
export function briefModel<T extends object>(out: T, all?: boolean): T {
  const m = (out as { model?: { simulated?: Part[] } }).model
  if (all || !m?.simulated || m.simulated.length < 8) return out
  const odd = m.simulated.filter(p => /nicht|ohne/i.test(p.model)), rest = m.simulated.filter(p => !odd.includes(p)), guess = rest.filter(p => p.estimated?.length)
  return { ...out, model: { ...m, simulated: odd, simulated_refs: rest.map(p => p.ref), ...(guess.length ? { with_estimated_values: guess.map(p => p.ref) } : {}), hint: 'detail: true zeigt Modell und geschätzte Werte je Bauteil.' } }
}

/** Was die Simulation findet, zählt auch im Gesamturteil (release_check, run_checks, Fenster) */
function keep<T extends object>(s: Session, run: () => T): T {
  const { out, ran } = recorded(run); if (!ran) return out
  const b = s.need(), measured = mergeMeasured(b.measured, { copper: [], parts: [], ran }); if (JSON.stringify(measured) !== JSON.stringify(b.measured)) s.board = { ...b, measured }
  return ran.trial ? { ...out, in_verdict: `Nicht ins Gesamturteil übernommen, weil es ein Versuch neben den Vorgaben ist: ${ran.trial}. Gilt der Wert im Betrieb, mit set_net_voltage oder set_net_rules eintragen und neu rechnen.` } : out
}

export function registerSimTools(tool: ToolFn, s: Session) {
  tool('sim_run', 'Schaltung simulieren: Netzspannungen (nets) und Bauteilströme (currents) im Arbeitspunkt oder als Zeitverlauf (tstop_ms); spice: true gibt die SPICE-Netzliste. Kein Ersatz für Messung; ICs ohne Modell stehen in model.not_simulated¦, ihr Strom fehlt, solange loads nicht angegeben ist.',
    { ...common, nets: z.array(z.string()).optional().describe('¦Netznamen, an denen die Spannung gemessen wird'), currents: z.array(z.string()).optional().describe('¦Bauteilkennungen, deren Strom gemessen wird (z. B. "R1", "D1")'), tstop_ms: time.describe('¦Zeitbereich in ms; ohne Angabe nur der Arbeitspunkt'), start_from_zero: z.boolean().optional().describe('Zeitverlauf ab 0 V/0 A (Einschalten)¦ statt aus dem Arbeitspunkt'), method: z.enum(['euler', 'trapez']).optional().describe('¦Standard trapez'), points: z.number().int().min(10).max(400).optional().describe('¦Punkte je Kurve in der Antwort, Standard 100'), spice: z.boolean().optional().describe('¦true = nur die Netzliste (.cir); mit LTspice gegengerechnet, nicht simulierte Bauteile fehlen'), detail },
    ({ spice, detail, ...a }) => briefModel(spice ? s.simSpice(a) : keep(s, () => s.simRun(a)), detail), true)
  tool('sim_montecarlo', 'Streuung einer Spannung (net) oder eines Stroms (ref) über die Bauteiltoleranzen; jetzt sim_analyze mit kind "montecarlo".', { ...common, net: z.string().optional(), ref: z.string().optional(), tstop_ms: time, ...spread, ...mc }, a => s.simMonteCarlo(a), true)
  tool('sim_faults', 'Einzelfehler durchspielen; jetzt sim_analyze mit kind "faults".', { ...common, net: z.string().optional(), ref: z.string().optional(), tstop_ms: time, ...spread, ...faults }, a => s.simFaults(a), true)
  tool('sim_spice', 'Die Schaltung als SPICE-Netzliste ausgeben; jetzt sim_run mit spice: true.', { ...common, tstop_ms: time.describe('mit Angabe .tran, sonst .op'), nets: z.array(z.string()).optional().describe('Netze für .print') }, a => s.simSpice(a), true)
  tool('sim_analyze', 'Schaltung untersuchen, Art in kind. findings nennt Wert, Grenze und Herkunft, unknown ist nicht geprüft und nie „in Ordnung"; null heißt nicht bekannt, nicht 0.',
    {
      ...common, kind: z.enum(['findings', 'operating_point', 'startup', 'sweep', 'frequency', 'loops', 'power', 'montecarlo', 'faults']).describe('startup = Einschaltstrom; sweep = Kennlinie über vary; frequency = Frequenzgang source → net; loops = Phasenreserve; power = Verluste; montecarlo = Streuung durch Toleranzen; faults = Einzelfehler¦¦findings = alle Befunde; startup = Einschalten, Einschaltstrom; sweep = Kennlinie über vary; frequency = Frequenzgang source → net; loops = Phasenreserve; power = Verluste je Bauteil; montecarlo = Streuung von net oder ref über die Toleranzen; faults = Einzelfehler (Unterbrechung, Kurzschluss), die net oder ref aus dem Soll bringen'),
      net: z.string().optional().describe('Messnetz'), ref: z.string().optional().describe('statt net: Strom durch dieses Bauteil'), tstop_ms: time.describe('¦startup, power, montecarlo, faults: Zeitbereich in ms'), ramp_ms: time.describe('¦startup: Anstiegszeit der Einspeisung, Standard 1 ms (geschätzt)'),
      vary: z.string().optional().describe('sweep: Bauteil, "Quelle <Netz>" oder "Last <Netz>"'), from: z.number().optional().describe('¦sweep: Anfang in Ω, F, H, V oder A; frequency: Hz'), to: z.number().optional(), steps: z.number().int().min(2).max(201).optional().describe('¦sweep: Punkte, Standard 21; frequency: Punkte je Dekade, Standard 10'), log: z.boolean().optional().describe('¦sweep: logarithmisch teilen'), source: z.string().optional().describe('¦frequency: Netz der speisenden Quelle, ohne Angabe die erste'),
      ...spread, ...mc, ...faults, detail
    },
    ({ detail, ...a }) => {
      const idle = Object.keys(a).filter(k => k !== 'kind' && a[k as keyof typeof a] !== undefined && !(k in common) && !USES[a.kind].includes(k))
      if (idle.length) throw new Error(`sim_analyze ${a.kind} kennt ${idle.join(', ')} nicht. Dafür gibt es: ${[...USES[a.kind], ...Object.keys(common)].join(', ')}.`)
      if (a.kind === 'montecarlo' || a.kind === 'faults') { const { kind, ...rest } = a; return briefModel(keep(s, () => kind === 'faults' ? s.simFaults(rest as SimFaultArgs) : s.simMonteCarlo(rest as SimMcArgs)), detail) }
      return briefModel(keep(s, () => simAnalyze(s.need(), a as SimAnalyzeArgs)), detail)
    }, true)
}
