// Rechner Leiterbahn und Via: nötige Breite für einen Dauerstrom (IPC-2221, dieselbe Formel wie „Strom je Leiterbahn"),
// dazu Widerstand, Spannungsabfall und Verlustleistung; was ein Via trägt und wie viele es für einen Strom braucht.
// Alle Maße in mm, Ströme in A, Widerstände in Ω.
import type { Board } from '../model'
import { ipc2152Rise, ipc2221Limits, ipc2221Width } from '../checks'
import { roundUpWidth, VIA_PLATING, viaCurrent } from '../current/ampacity'
import { INNER_CU, OUTER_CU } from '../edit/layers'
import { barrelCopper } from '../current/barrel'
import { rhoCu } from './copper'
import type { Basis, Input } from './basis'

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

/** Widerstand eines Kupferquerschnitts (Fläche in mm²) über die Länge (mm) bei Temperatur T (°C): R = ρ(T)·L/A (calc/copper.ts, IEC 60028). */
export const copperResistance = (area: number, length: number, tempC = 20) => rhoCu(tempC) * 1e3 * length / area
const RHO_IN = (t: number): Input => ({ name: 'Spezifischer Widerstand von Kupfer', value: `${(rhoCu(t) * 1e8).toFixed(3).replace('.', ',')} µΩ·cm bei ${t} °C`, trust: 'norm', source: 'IEC 60028' })
const IPC_IN: Input = { name: 'Erwärmung', value: 'I = k·ΔT^0,44·A^0,725', trust: 'norm', source: 'IPC-2221 Bild 6-4, k = 0,048 außen, 0,024 innen; Kurven für einzelne Bahnen – Nachbarbahnen, Bauteile und Flächen bleiben unberücksichtigt' }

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
  /** Erwärmung derselben Bahn nach den Messungen der IPC-2152: einzeln, außen, ohne Kupferfläche darunter, K (nur Außenlagen) */
  rise2152?: number
  /** bei angegebener Länge, mit der nötigen Breite gerechnet: Ω, V, W */
  resistance?: number; drop?: number; power?: number
  basis?: Basis
}

/** Leiterbahn für einen Dauerstrom (IPC-2221). */
export function trackCalc(a: TrackCalcIn): TrackCalcOut {
  const dT = a.dT ?? 10, tempC = (a.ambient ?? 25) + dT
  const width = ipc2221Width(a.current, a.t, dT, a.outer)
  const rise2152 = a.outer && a.current > 0 ? ipc2152Rise(a.current, width, a.t) : undefined
  const out: TrackCalcOut = { width, ruleWidth: roundUpWidth(width), tempC, ...(rise2152 !== undefined ? { rise2152 } : {}), basis: { method: 'Breite nach IPC-2221, Widerstand R = ρ·L/(b·t) mit der nötigen Breite', inputs: [IPC_IN, RHO_IN(tempC)], limits: [...(a.current > 0 ? ipc2221Limits(a.current, width, a.t, dT) : []),
    ...(rise2152 !== undefined && rise2152 > 1.2 * dT ? [`Nur mit einer Kupferfläche auf der Gegenseite: Liegt darunter kein Kupfer, wird diese Bahn nach den Messungen der IPC-2152 rund ${rise2152.toFixed(0)} K warm statt ${String(dT).replace('.', ',')} K.`] : []), 'ohne Pads, Ecken und Vias', 'Kupferdicke ohne Fertigungstoleranz', ...(a.outer ? [] : [`Innenlagen: IPC-2221 setzt nur den halben Strom an, das ist ein Abschlag und keine Messung. Nach den Messungen der IPC-2152 wird diese Bahn höchstens rund ${ipc2152Rise(a.current, width, a.t).toFixed(0)} K warm – die Breite liegt auf der sicheren Seite`])] } }
  if (a.length && a.length > 0) {
    const r = copperResistance(width * a.t, a.length, tempC)
    out.resistance = r; out.drop = r * a.current; out.power = r * a.current * a.current
  }
  return out
}

export interface ViaCalcIn {
  drill: number
  /** Dicke der Kupferhülse in mm (ohne Angabe 0,018: Mittelwert von JLCPCB, das Mindestmaß kann darunter liegen) */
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
  basis?: Basis
}

/** Via: Hülse als abgewickelter Streifen nach IPC-2221 (wie „Strom je Leiterbahn"), Widerstand der Kupferwand um das fertige Loch (current/barrel.ts). */
export function viaCalc(a: ViaCalcIn): ViaCalcOut {
  const tp = a.plating ?? VIA_PLATING
  const capacity = viaCurrent(a.drill, a.dT ?? 10, tp)
  const resistance = a.drill > 0 ? copperResistance(barrelCopper(a.drill, tp), a.length) : Infinity
  const basis: Basis = { method: 'Kupferwand π·(d + t)·t um das fertige Loch d: Belastbarkeit nach IPC-2221, Widerstand R = ρ·Länge/Querschnitt',
    inputs: [IPC_IN, RHO_IN(20), { name: 'Dicke der Kupferwand', value: `${String(+(tp * 1000).toFixed(1)).replace('.', ',')} µm`, trust: a.plating === undefined ? 'richtwert' : 'eingabe' }],
    limits: ['Belastbarkeit ist ein Richtwert: Die Norm hat Leiterbahnen gemessen, keine Vias. Die Hülse selbst wird kaum wärmer als ihre Enden – entscheidend ist, wie viel Kupfer dort anschließt', 'ohne den Übergang von der Kupferfläche in die Hülse', 'leeres Loch, ohne Lotfüllung'] }
  return { capacity, resistance, basis, ...(a.current && a.current > 0 ? { count: Math.ceil(a.current / capacity - 1e-9) } : {}) }
}
