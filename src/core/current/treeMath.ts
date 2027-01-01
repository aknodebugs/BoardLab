// Rechenschritte des Leistungsbaums ohne Bezug zur Platine: Betriebsfall, Endstufe Klasse AB, Tastgrade.
import type { PlugInput } from './plugInput'

/** Angabe im Betriebsfall. Ampere und Watt schrumpfen mit, ein Widerstand bleibt; `load` sagt dann, welcher Teil seiner Leistung gemeint ist */
export type Scaled = PlugInput & { load?: number }
export const scaled = (q: PlugInput, load: number): Scaled => load === 1 ? q : { ...q, load, ...(q.amps !== undefined ? { amps: q.amps * load } : {}), ...(q.watts !== undefined ? { watts: q.watts * load } : {}), ...(!load ? { ohm: undefined, amps: 0 } : {}) }

/**
 * Endstufe Klasse AB mit Sinuston. up, un: Schienen gegen Masse (V), un = 0 bei einfacher Speisung; btl: Last zwischen zwei Ausgängen; m: größte Aussteuerung.
 * Û = m · Halbschwingung · √Lastanteil, P = Û²/(2R), Strom je Schiene im Mittel Û/(π·R), effektiv Û/(2R); mit zwei Ausgängen 2·Û/(π·R) und Û/(√2·R).
 * Verlust = Schienenspannung mal Mittelwert minus P. Bei kleiner Aussteuerung sinkt er kaum, ein fester Wirkungsgrad wäre dort falsch.
 */
export function classAB(o: { up: number; un: number; btl: boolean; m: number; ohm?: number; watts?: number; amps?: number; load?: number }): { p: number; load: number; avg: number; eff: number; loss: number; peak: number } | undefined {
  const share = o.load ?? 1, full = o.m * (o.un ? (o.btl ? 2 : 1) * Math.min(o.up, o.un) : o.btl ? o.up : o.up / 2); if (!full || !share) return undefined
  // Aus Watt oder Ampere folgt der Widerstand bei voller Aussteuerung
  const R = o.ohm ?? (o.watts ? full * full / 2 / (o.watts / share) : o.amps ? full / Math.SQRT2 / (o.amps / share) : undefined); if (!R) return undefined
  const peak = full * Math.sqrt(share), p = peak * peak / (2 * R), avg = (o.btl ? 2 : 1) * peak / (Math.PI * R), eff = o.btl ? peak / (Math.SQRT2 * R) : peak / (2 * R)
  return { p, load: peak / (Math.SQRT2 * R), avg, eff, loss: (o.up + o.un) * avg - p, peak }
}
/** Tastgrad eines Sperrwandlers im lückenlosen Betrieb: D = U2' / (U1 + U2'), U2' = Ausgangsspannung auf die Eingangsseite umgerechnet (ratio = N2/N1) */
export const flybackDuty = (vin: number, vout: number, ratio: number): number => { const v = vout / ratio; return v / (vin + v) }
