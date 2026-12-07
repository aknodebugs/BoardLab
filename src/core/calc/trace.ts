// Rechner Leiterbahn und Via: nötige Breite für einen Dauerstrom (IPC-2221, dieselbe Formel wie „Strom je Leiterbahn"),
// dazu Widerstand, Spannungsabfall und Verlustleistung; was ein Via trägt und wie viele es für einen Strom braucht.
// Alle Maße in mm, Ströme in A, Widerstände in Ω.
import type { Board } from '../model'
import { ipc2221Width } from '../checks'
import { roundUpWidth, VIA_PLATING, viaCurrent } from '../current/ampacity'
import { INNER_CU, OUTER_CU } from '../edit/layers'

/**
 * Lage und Kupferdicke für den Leiterbahnrechner – dieselbe Wahl im Rechner der App und in calc_trace. Eine Innenlage gibt
 * es erst ab 3 Kupferlagen (sonst wird außen gerechnet); Kupfer aus der Platine, ohne Platine 35 µm außen, 17,5 µm innen.
 */
export function traceCopper(board: Board | null, inner: boolean): { inner: boolean; t: number } {
  const L = board?.copperLayers ?? []
  const inn = inner && (!board || L.length > 2)
  const std = inn ? INNER_CU : OUTER_CU
  return { inner: inn, t: board ? board.copperThickness[inn ? L[1] : L[0]] ?? std : std }
}

/** Spezifischer Widerstand von Kupfer bei 20 °C in Ω·m (IPC-2221A, Abschn. 6.2: 1,72 µΩ·cm) */
export const RHO_CU = 1.72e-8
/** Temperaturbeiwert von Kupfer in 1/K */
export const ALPHA_CU = 0.00393

/** Widerstand eines Kupferquerschnitts (Fläche in mm²) über die Länge (mm) bei Temperatur T (°C): R = ρ·(1 + α·(T − 20))·L/A. */
export const copperResistance = (area: number, length: number, tempC = 20) => RHO_CU * 1e3 * (1 + ALPHA_CU * (tempC - 20)) * length / area

export interface TrackCalcIn {
  current: number
  /** zulässige Erwärmung in K (üblich 10) */
  dT?: number
  /** Kupferdicke in mm */
  t: number
  /** Außenlage (sonst Innenlage – kühlt schlechter) */
  outer: boolean
  /** Länge der Bahn in mm, für Widerstand, Abfall und Verlust */
  length?: number
  /** Umgebungs- bzw. Platinentemperatur in °C */
  ambient?: number
}
export interface TrackCalcOut {
  /** nötige Breite nach IPC-2221 */
  width: number
  /** auf 0,05 mm aufgerundet – so kommt sie in die Regeln */
  ruleWidth: number
  /** Temperatur der Bahn im Betrieb (Umgebung + Erwärmung) */
  tempC: number
  /** bei angegebener Länge, mit der nötigen Breite gerechnet: Ω, V, W */
  resistance?: number; drop?: number; power?: number
}

/** Leiterbahn für einen Dauerstrom (IPC-2221). */
export function trackCalc(a: TrackCalcIn): TrackCalcOut {
  const dT = a.dT ?? 10, tempC = (a.ambient ?? 25) + dT
  const width = ipc2221Width(a.current, a.t, dT, a.outer)
  const out: TrackCalcOut = { width, ruleWidth: roundUpWidth(width), tempC }
  if (a.length && a.length > 0) {
    const r = copperResistance(width * a.t, a.length, tempC)
    out.resistance = r; out.drop = r * a.current; out.power = r * a.current * a.current
  }
  return out
}

export interface ViaCalcIn {
  drill: number
  /** Dicke der Kupferhülse in mm (JLC-Mindestmaß 0,018) */
  plating?: number
  /** Länge der Hülse = Platinendicke in mm */
  length: number
  dT?: number
  current?: number
}
export interface ViaCalcOut {
  /** was ein Via dauerhaft trägt (A) */
  capacity: number
  /** Widerstand der Hülse in Ω (bei 20 °C) */
  resistance: number
  /** so viele Vias braucht der angegebene Strom */
  count?: number
}

/** Via: Hülse als abgewickelter Streifen nach IPC-2221 (wie „Strom je Leiterbahn"), Widerstand des Kupferrings. */
export function viaCalc(a: ViaCalcIn): ViaCalcOut {
  const tp = a.plating ?? VIA_PLATING
  const capacity = viaCurrent(a.drill, a.dT ?? 10, tp)
  const resistance = copperResistance(Math.PI * tp * (a.drill + tp), a.length)
  return { capacity, resistance, ...(a.current && a.current > 0 ? { count: Math.ceil(a.current / capacity - 1e-9) } : {}) }
}
