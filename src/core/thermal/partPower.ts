// Angaben je Bauteil für die Wärmerechnung, gemeinsam für App und MCP-Server:
//   – Verlustdaten, die nur für dieses Bauteil in dieser Schaltung gelten (Schaltfrequenz, Schaltzeiten …). Sie hängen am Bauteil
//     (Footprint.loss) und wandern so mit dem Projekt, beim Umbenennen, Kopieren und Rückgängigmachen mit.
//   – die Liste PartPower mit allem, woraus der Bereich der Temperatur folgt: Bereich der Leistung und Unsicherheit des Wärmewiderstands.
import type { Board, Footprint } from '../model'
import type { Input } from '../calc/basis'
import type { ResolvedPart } from '../parts/resolve'
import type { AutoPower } from './autoPower'
import type { LossData } from './losses'
import { simulateThermal, type HeatMap, type PartPower, type ThermalResult, type ThermalSettings } from './solver'

export type LossKey = keyof LossData
export interface LossField {
  key: LossKey; label: string; unit: string
  /** angezeigter Wert = gespeicherter Wert mal scale (Anteile als Prozent) */
  scale: number
  /** erlaubter Bereich des gespeicherten Werts */
  lo: number; hi: number
  /** wo der Wert steht bzw. was er bewirkt */
  hint: string
}
const F = (key: LossKey, label: string, unit: string, lo: number, hi: number, hint: string, scale = 1): LossField => ({ key, label, unit, scale, lo, hi, hint })
export const LOSS_FIELDS: Record<LossKey, LossField> = {
  fsw: F('fsw', 'Schaltfrequenz', 'kHz', 0.001, 20000, 'PWM-Frequenz der Ansteuerung. Ohne Angabe gilt der Transistor als dauernd eingeschaltet.'),
  duty: F('duty', 'Einschaltanteil', '%', 0.001, 1, 'Anteil der Zeit, in der Strom fließt. Ohne Angabe 100 %.', 100),
  tr: F('tr', 'Anstiegszeit', 'ns', 0.1, 1e6, 'Datenblatt: rise time tr. Gilt nur für die dort genannte Ansteuerung.'),
  tf: F('tf', 'Abfallzeit', 'ns', 0.1, 1e6, 'Datenblatt: fall time tf.'),
  vds: F('vds', 'Sperrspannung', 'V', 0.1, 2000, 'Spannung am Transistor, wenn er sperrt.'),
  qgd: F('qgd', 'Schaltladung', 'nC', 0.01, 1e4, 'Datenblatt: Qsw (Switching Charge). Fehlt der Wert, Qgd (Miller-Ladung) nehmen; der Verlust kommt dann etwas zu klein heraus. Ersetzt zusammen mit den drei folgenden Werten die Schaltzeiten.'),
  rg: F('rg', 'Gate-Widerstand gesamt', 'Ω', 0.1, 1e6, 'Widerstand in der Gate-Leitung, dazu Treiber und innerer Gate-Widerstand.'),
  vdrive: F('vdrive', 'Treiberspannung', 'V', 0.5, 40, 'Spannung, mit der das Gate angesteuert wird.'),
  vpl: F('vpl', 'Plateauspannung', 'V', 0.3, 20, 'Datenblatt, Bild Gate Charge: waagrechter Teil der Kurve.'),
  coss: F('coss', 'Ausgangskapazität', 'pF', 0.1, 1e6, 'Datenblatt: Coss.'),
  iq: F('iq', 'Ruhestrom', 'mA', 1e-5, 500, 'Datenblatt: Quiescent Current bzw. Ground Pin Current bei Last.'),
  efficiency: F('efficiency', 'Wirkungsgrad', '%', 0.05, 0.995, 'Datenblatt, Diagramm Efficiency: Wert bei der eigenen Ein- und Ausgangsspannung und dem eigenen Strom.', 100),
  dcr: F('dcr', 'Gleichstromwiderstand', 'mΩ', 0.001, 1e7, 'Datenblatt: DCR (DC Resistance).'),
}
const isKey = (k: string): k is LossKey => Object.prototype.hasOwnProperty.call(LOSS_FIELDS, k)

/** Nur lesbare Werte im möglichen Bereich; undefined, wenn nichts übrig bleibt (alte und beschädigte Projekte) */
export function cleanLoss(raw: unknown): LossData | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: LossData = {}
  for (const [k, v] of Object.entries(raw)) if (isKey(k) && typeof v === 'number' && v >= LOSS_FIELDS[k].lo && v <= LOSS_FIELDS[k].hi) out[k] = v
  return Object.keys(out).length ? out : undefined
}
/** Verlustdaten aller Bauteile je Bezeichner, für autoPowers({ loss }) */
export function lossOf(board: Board): Record<string, LossData> {
  const out: Record<string, LossData> = {}
  for (const f of board.footprints) { const l = f.ref ? cleanLoss(f.loss) : undefined; if (l) out[f.ref] = l }
  return out
}
/** Werte eintragen (undefined löscht) – für ein Bauteil oder mehrere gleiche; ohne Änderung bleibt die Platine dieselbe */
export function setLoss(board: Board, refs: string[], patch: LossData): Board {
  let any = false
  const footprints = board.footprints.map((f): Footprint => {
    if (!refs.includes(f.ref)) return f
    const next = cleanLoss({ ...f.loss, ...patch }), { loss: old, ...rest } = f
    if (JSON.stringify(next) === JSON.stringify(old)) return f
    any = true
    return next ? { ...rest, loss: next } : rest
  })
  return any ? { ...board, footprints } : board
}
/** Welche Angaben die Verlustrechnung für dieses Bauteil verwertet; more = Ersatz für die Schaltzeiten */
export function lossKeys(f: Footprint, cls: string): { main: LossKey[]; more: LossKey[] } {
  const c = cls.toLowerCase()
  if (c === 'mosfet') return { main: ['fsw', 'duty', 'tr', 'tf', 'vds'], more: ['qgd', 'rg', 'vdrive', 'vpl', 'coss'] }
  if (c === 'ldo') return { main: ['iq'], more: [] }
  if (c === 'switcher' || c === 'psu') return { main: ['efficiency'], more: [] }
  if (/^L\d/i.test(f.ref)) return { main: ['dcr'], more: [] }
  return { main: [], more: [] }
}

/** Typische Leistung ohne Bereich: halb bis doppelt so viel gilt als möglich (geschätzt) */
export const TYP_SPREAD = 2
/**
 * Bauteile mit Leistung für simulateThermal/simulateCoupled. Ein eigener Wert gilt als genau; geschätzte bringen ihren Bereich mit,
 * damit die Temperatur nicht genauer aussieht, als sie ist.
 */
export function partPowers(eff: Record<string, number>, user: Record<string, number>, auto: AutoPower[], resolved: Map<string, ResolvedPart>): PartPower[] {
  const by = new Map(auto.map(a => [a.ref, a]))
  return Object.entries(eff).filter(([, p]) => p > 0).map(([ref, power]): PartPower => {
    const r = resolved.get(ref), a = ref in user ? undefined : by.get(ref), b = a?.basis
    const [pLo, pHi] = !a?.vague && (b?.lo !== undefined || b?.hi !== undefined) ? [Math.min(power, b.lo ?? power), Math.max(power, b.hi ?? power)]
      : a?.how === 'typisch' || a?.vague ? [power / TYP_SPREAD, power * TYP_SPREAD] : [undefined, undefined]
    return { ref, power, ...(r ? { rb: r.rb, uRb: r.uRb, tMax: r.tMax, ...(Number.isFinite(r.ra) ? { ra: r.ra } : {}) } : {}), ...(pLo !== undefined ? { pLo, pHi } : {}) }
  })
}
/** Was beim Bereich der Leistungen angenommen wurde – als Eingaben für die Anzeige */
export function powerAssumptions(eff: Record<string, number>, user: Record<string, number>, auto: AutoPower[]): Input[] {
  const open = auto.filter(a => !(a.ref in user) && (eff[a.ref] ?? 0) > 0 && a.basis?.lo === undefined && a.basis?.hi === undefined)
  const names = (h: AutoPower['how']) => open.filter(a => a.how === h).map(a => a.ref), typ = names('typisch'), sim = names('simulation')
  const list = (l: string[]) => l.length > 6 ? `${l.slice(0, 6).join(', ')} und ${l.length - 6} weitere` : l.join(', ')
  return [
    ...(typ.length ? [{ name: `Typische Leistung von ${list(typ)}`, value: 'im Bereich halb bis doppelt so viel angesetzt', trust: 'geschaetzt' as const, source: 'Bauteildaten nennen nur einen typischen Wert' }] : []),
    ...(sim.length ? [{ name: `Leistung von ${list(sim)}`, value: 'Mittelwert, ohne eigenen Bereich eingerechnet', trust: 'gerechnet' as const, source: 'Schaltungssimulation' }] : [])
  ]
}

/** Dieselben Leistungen ohne Bereich: Dann enthält der Bereich der Wärmerechnung nur ihre eigene Unsicherheit */
export const exact = (powers: PartPower[]): PartPower[] => powers.map(({ pLo: _lo, pHi: _hi, ...p }) => p)
/** Wärme mit den Bereichen der Leistungen, auf Wunsch mit Stromwärme (maps) */
export const thermalRun = (board: Board, powers: PartPower[], settings: ThermalSettings, maps: HeatMap[] = [], onProgress?: (f: number) => void): ThermalResult =>
  simulateThermal(board, powers, settings, onProgress, maps)
/** Einstellungen für die vielen Läufe einer Kalibrierung: ohne Rasterfehler, und nur der Endzustand, wenn kein Messpunkt mitten im Aufheizen liegt */
export const calibSettings = (s: ThermalSettings, points: { minutes?: number }[]): ThermalSettings =>
  points.some(p => p.minutes !== undefined) ? { ...s, frames: Math.min(s.frames, 20), gridCheck: false } : { ...s, frames: 1, duration: 1, gridCheck: false }
