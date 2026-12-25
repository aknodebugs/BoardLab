// Wärmeübergang einer Platte an die Luft: Stoffwerte, freie und erzwungene Konvektion, Strahlung, Gehäuse.
//
// Quellen
//  Luft       Zähigkeit und Wärmeleitfähigkeit nach U.S. Standard Atmosphere 1976 (Gl. 51 und 53), Dichte aus der
//             Gasgleichung bei 101,325 kPa, cp 1007 J/(kg·K) (Incropera, Fundamentals of Heat and Mass Transfer, Tab. A.4)
//  frei       A. Jaffer, Natural Convection Heat Transfer from an Isothermal Plate, Thermo 3 (2023) 148–175,
//             arxiv.org/abs/2201.02612, Gl. 55 (senkrecht), 30 (warme Seite oben), 56 (warme Seite unten). Abgleich dort mit
//             veröffentlichten Messreihen: 3–16 % (senkrecht, auch kleine Scheiben in Luft), 5–7 % (oben), 3–4 % (unten, auch
//             Luft). Gelten ab Ra ≈ 1 – kleine Platinen liegen meist unter dem Bereich (Ra > 10⁴ bzw. 10⁵) der bekannten
//             Potenzformeln 0,54·Ra^¼ / 0,27·Ra^¼ / 0,59·Ra^¼; in deren Bereich stimmen beide überein (tests/thermalRef.ts)
//  erzwungen  ebene Platte, Mittelwert: laminar 0,664·Re^½·Pr^⅓, ab Re 5·10⁵ gemischt (0,037·Re^0,8 − 871)·Pr^⅓;
//             frei und erzwungen zusammen Nu³ = Nu_F³ + Nu_N³ (Incropera, Abschnitte 7.2 und 9.9)
//  Strahlung  Stefan-Boltzmann, graue Fläche gegen die Umgebung

export const SIGMA = 5.670374e-8
export const T_ABS = 273.15
const G = 9.80665

export interface Air { /** W/(m·K) */ k: number; /** m²/s */ nu: number; /** m²/s */ alpha: number; pr: number }
/** Trockene Luft bei 101,325 kPa und t °C */
export function air(t: number): Air {
  const T = Math.max(150, t + T_ABS), T15 = T * Math.sqrt(T)
  const mu = 1.458e-6 * T15 / (T + 110.4), k = 2.64638e-3 * T15 / (T + 245.4 * 10 ** (-12 / T))
  const rho = 101325 / (287.05 * T), nu = mu / rho, alpha = k / (rho * 1007)
  return { k, nu, alpha, pr: nu / alpha }
}

export type Face = 'up' | 'down' | 'vertical'
/** Abmessungen, die der Wärmeübergang braucht, in m */
export interface PlateSize {
  /** Fläche/Umfang (warme Seite oben) */
  areaPerPerimeter: number
  /** kürzere Seite (warme Seite unten: die Luft läuft zur nächsten Kante) */
  short: number
  /** Umfang (nur für das Gehäuse gebraucht) */
  perimeter?: number
  /** Länge in Strömungsrichtung bzw. Höhe der stehenden Platine */
  flow: number
}
const S3 = Math.sqrt(3)

/** Nusselt-Zahl der freien Konvektion; Ra mit der zur Lage gehörenden Länge: oben A/U, unten halbe kürzere Seite, senkrecht Höhe */
export function nuNatural(face: Face, ra: number, pr = 0.71): number {
  if (face === 'up') return (0.642 + 0.37 * ra ** (1 / 6)) ** 2
  const r = ra / (1 + (0.5 / pr) ** (1 / S3)) ** S3
  return face === 'down' ? 0.341 + 0.55 * r ** 0.2 : (Math.sqrt(0.682) + Math.sqrt(0.15 * Math.cbrt(r))) ** 2
}
/** Freie Konvektion in W/(m²·K), Mittelwert über die Platte; dT = Übertemperatur gegen Luft von ta °C, L in m */
export function hNatural(face: Face, L: number, dT: number, ta: number): number {
  const d = Math.max(0.05, Math.abs(dT)), tf = ta + dT / 2, a = air(tf)
  return nuNatural(face, G * d * L ** 3 / ((tf + T_ABS) * a.nu * a.alpha), a.pr) * a.k / L
}
/** Erzwungene Konvektion längs einer ebenen Platte in W/(m²·K): v in m/s, Lauflänge L in m, Filmtemperatur tf */
export function hForced(v: number, L: number, tf: number): number {
  if (!(v > 0)) return 0
  const a = air(tf), re = v * L / a.nu
  return (re < 5e5 ? 0.664 * Math.sqrt(re) : 0.037 * re ** 0.8 - 871) * Math.cbrt(a.pr) * a.k / L
}
/** Konvektion einer Platinenseite: frei, mit Luftstrom v zusammen mit der freien */
export function hConv(face: Face, s: PlateSize, dT: number, ta: number, v = 0): number {
  const n = hNatural(face, face === 'up' ? s.areaPerPerimeter : face === 'down' ? s.short / 2 : s.flow, dT, ta)
  if (!(v > 0)) return n
  const f = hForced(v, s.flow, ta + dT / 2)
  return Math.cbrt(n ** 3 + f ** 3)
}
/** Strahlung als Wärmeübergang in W/(m²·K) zwischen t und der Umgebung tu (°C) */
export function hRad(eps: number, t: number, tu: number): number {
  const a = t + T_ABS, b = tu + T_ABS
  return eps * SIGMA * (a * a + b * b) * (a + b)
}

// ------------------------------------------------------------------ Tabelle für den Zeitschritt
/** Schrittweite (K) und Länge der Tabellen: Übertemperatur 0 … 511,5 K */
export const TAB_STEP = 0.5, TAB_N = 1024
/** Wärmeübergang über der Übertemperatur; der Löser liest linear dazwischen (dadurch im Rust-Kern bitgleich) */
export const filmTable = (h: (dT: number) => number): Float64Array => Float64Array.from({ length: TAB_N }, (_, i) => h(Math.max(0.05, i * TAB_STEP)))

/** Nullstelle einer steigenden Funktion */
export function solveUp(f: (x: number) => number, lo: number, hi: number): number {
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (f(m) > 0) hi = m; else lo = m }
  return (lo + hi) / 2
}

// ------------------------------------------------------------------ geschlossenes Gehäuse
export interface EnclosureAir { /** Innenluft °C */ air: number; /** Gehäusewand °C (innen ≈ außen) */ wall: number; /** wirksamer Emissionsgrad Platine → Wand */ eps: number }
/**
 * Luft- und Wandtemperatur in einem geschlossenen Gehäuse (Innenmaße w × l × h in m, frei stehend, Wand ε 0,9) bei P Watt:
 * Wand gibt außen über Konvektion und Strahlung ab; innen geht die Wärme der Platine (Fläche ab, beide Seiten) teils als
 * Strahlung direkt an die Wand, teils über die Innenluft – mindestens so gut wie reine Leitung durch den Luftspalt gap.
 */
export function enclosureAir(P: number, ta: number, box: { w: number; l: number; h: number }, ab: number, plate: PlateSize, gap: number, epsBoard: number, v = 0, conv = 1): EnclosureAir {
  const EW = 0.9, lid = box.w * box.l, sides = 2 * (box.w + box.l) * box.h, aw = 2 * lid + sides
  const sz: PlateSize = { areaPerPerimeter: lid / (2 * (box.w + box.l)), short: Math.min(box.w, box.l), flow: box.h }
  /** Konvektion am Gehäuse in W/K, Deckel, Boden und Wände je nach Lage */
  const film = (d: number, t: number, vi: number) => lid * (hConv('up', sz, d, t, vi) + hConv('down', sz, d, t, vi)) + sides * hConv('vertical', sz, d, t, vi)
  const eps = 1 / (1 / epsBoard + ab / aw * (1 / EW - 1))
  if (!(P > 0)) return { air: ta, wall: ta, eps }
  const wall = solveUp(t => (film(t - ta, ta, 0) + aw * hRad(EW, t, ta)) * (t - ta) - P, ta, ta + 2000)
  const board = (d: number, t: number) => ab / 2 * conv * (hConv('up', plate, d, t, v) + hConv('down', plate, d, t, v))
  /** Platine auf tb: Wärme über die Luft, Innenluft */
  const viaAir = (tb: number) => {
    const ti = solveUp(t => film(t - wall, wall, v) * (t - wall) - board(tb - t, t) * (tb - t), wall, tb)
    const q = board(tb - ti, ti) * (tb - ti), qk = ab * air((tb + wall) / 2).k / gap * (tb - wall)
    // Leitung durch den Spalt überwiegt: Bezugsluft so, dass der Übergang an der Platine genau diese Wärme abgibt
    return q >= qk ? { q, ti } : { q: qk, ti: solveUp(t => qk - board(tb - t, t) * (tb - t), wall, tb) }
  }
  const tb = solveUp(t => viaAir(t).q + ab * hRad(eps, t, wall) * (t - wall) - P, wall, wall + 5000)
  return { air: viaAir(tb).ti, wall, eps }
}
