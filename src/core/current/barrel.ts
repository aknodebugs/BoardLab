// Hülse eines Vias oder Durchsteck-Pads als elektrischer Leiter: Kupferwand, Lotfüllung, Lage im Lagenaufbau.
//
// Lochmaß: Die Bohrung in den Platinendaten ist das FERTIGE Loch, also der freie Durchmesser nach dem Verkupfern. So
// verlangen es die Fertiger (JLCPCB, „Hole Size Tolerance (Plated)": für 0,6 mm ist ein fertiges Loch von 0,52–0,73 mm
// zulässig, jlcpcb.com/capabilities/pcb-capabilities, abgelesen 2026-12-25; Eurocircuits, „Finished Hole Size Tolerances":
// gebohrt wird mit Übermaß) und so sind die Bauteilbibliotheken angelegt (KiCad Library Convention F7.6: „finished hole size").
// Die Kupferwand der Dicke t liegt darum AUSSEN um das Loch: mittlerer Durchmesser d + t, Querschnitt π·(d + t)·t.
import type { Board, Footprint, Pad, Vec2 } from '../model'
import { drillAxis } from '../geom'
import { RHO_CU_20 } from '../calc/copper'
import { INNER_CU, isInner, OUTER_CU } from '../edit/layers'

/** Kupferdicke einer Lage in mm; ohne Angabe der Fertigungsstandard: außen 35 µm, innen 17,5 µm (wie im Lagenaufbau) */
export const foil = (b: { copperThickness?: Board['copperThickness'] }, layer: string) => b.copperThickness?.[layer] ?? (isInner(layer) ? INNER_CU : OUTER_CU)

/**
 * Spezifischer Widerstand von bleifreiem Lot bei 20 °C in Ω·m: Sn96,5Ag3,0Cu0,5 (SAC305) 13,2 µΩ·cm (Indium Corporation,
 * Datenblatt Indalloy 256) bzw. 13,0 µΩ·cm (MG Chemicals, Datenblatt 4900). Sn63Pb37 liegt mit rund 14,5 µΩ·cm 10 % höher.
 */
export const RHO_SOLDER_20 = 1.32e-7

/** Querschnitt der Kupferwand in mm² um ein fertiges Loch d (Langloch: d × w); ohne Loch oder ohne Kupfer 0 */
export const barrelCopper = (d: number, plating: number, w = d) =>
  d > 0 && w > 0 && plating > 0 ? (Math.PI * (Math.min(d, w) + plating) + 2 * Math.abs(d - w)) * plating : 0
/** Freie Fläche des fertigen Lochs in mm² */
export const holeArea = (d: number, w = d) => { const m = Math.min(d, w); return m > 0 ? Math.PI * m * m / 4 + Math.abs(d - w) * m : 0 }

/**
 * Ist das Loch mit Lot (und einem Stift) gefüllt? Nur bei Bauteilen, die bestückt werden – nicht bei Befestigungslöchern,
 * Prüfpunkten, Aufdrucken und „nicht bestücken". Vias zählen immer als leer: Lotkappen sind dort Zufall.
 */
export const soldered = (f: Pick<Footprint, 'dnp' | 'noBody' | 'role' | 'lib'>) => !f.dnp && !f.noBody && !f.role && !/MountingHole/i.test(f.lib)

/**
 * Leitwert je Länge der Hülse in S·m (geteilt durch die Länge in m ergibt S). Gefüllt: Kupferwand parallel zum Lot im ganzen
 * Loch. Der Stift ist unbekannt und wird wie Lot gerechnet: Stahlstifte (rund 0,1–0,2 µΩ·m) leiten etwa so gut, Messing und
 * Kupfer deutlich besser – der wahre Widerstand ist dann kleiner, die Rechnung liegt auf der sicheren Seite.
 */
export function barrelSiemens(d: number, plating: number, rho: number, w = d, solder = false): number {
  const cu = barrelCopper(d, plating, w) * 1e-6 / rho
  // Temperaturgang des Lots wie Kupfer (Zinn 0,0042–0,0046 1/K statt 0,0039 1/K: bei 40 °C unter 1 % Unterschied)
  return cu + (cu > 0 && solder ? holeArea(d, w) * 1e-6 / (RHO_SOLDER_20 * rho / RHO_CU_20) : 0)
}

/** Achse des Lochs: Mitte des Werkzeugs am Anfang und Ende, Radius (rundes Loch: a = b) */
export interface HoleAxis { a: Vec2; b: Vec2; r: number }
export const padHole = (p: Pad): HoleAxis => drillAxis(p)

/** Punkte in gleichen Abständen auf der Linie im Abstand r um die Achse (Kreis, beim Langloch Stadion) */
export function wallPoints(h: HoleAxis, r: number, step: number): Vec2[] {
  const lx = h.b.x - h.a.x, ly = h.b.y - h.a.y, len = Math.hypot(lx, ly), U = 2 * Math.PI * r + 2 * len
  const n = Math.max(48, Math.ceil(U / step)), t0 = len ? Math.atan2(ly, lx) : 0, out: Vec2[] = []
  for (let i = 0; i < n; i++) {
    let s = (i + 0.5) * U / n
    // Umlauf: Bogen um b (−90° … +90° zur Achse), gerade zurück, Bogen um a, gerade vor
    const arc = Math.PI * r
    let c = h.b, w = t0 - Math.PI / 2, along = 0
    if (s < arc) w += s / r
    else if ((s -= arc) < len) { w = t0 + Math.PI / 2; along = -s }
    else if ((s -= len) < arc) { c = h.a; w = t0 + Math.PI / 2 + s / r }
    else { s -= arc; c = h.a; along = s }
    const ux = len ? lx / len : 0, uy = len ? ly / len : 0
    out.push({ x: c.x + r * Math.cos(w) + ux * along, y: c.y + r * Math.sin(w) + uy * along })
  }
  return out
}

/**
 * Kupfer, das einem leeren Loch in einer Lage gleichwertig ist, in mm Dicke: Die Folie fehlt im Loch, dafür leitet die Wand quer
 * herum. Fließt Strom an einem Loch vom Radius a vorbei, ist das Potential am Rand V·cos θ; in der Wand (Dicke t) klingt es mit
 * der Tiefe ab, ∂²V/∂z² = V/a², bei freiem Ende nach h also V·cosh((h − z)/a)/cosh(h/a). Der Strom in die Wand ist je Umfang
 * σ·t·V/a·tanh(h/a) – genau so viel wie in eine Scheibe aus Kupfer der Dicke t·tanh(h/a). Oberhalb und unterhalb addieren sich.
 */
export const holeEquivalent = (r: number, plating: number, up: number, down: number) => r > 0 ? plating * (Math.tanh(up / r) + Math.tanh(down / r)) : 0

/** Kupferlagen, durch die das Loch geht, mit ihrer Tiefe in mm (Mitte des Kupfers) */
export function holeSpan(board: Pick<Board, 'copperLayers'>, depths: number[], names: string[]): { top: number; bottom: number } {
  let top = Infinity, bottom = -Infinity
  for (const n of names) { const z = depths[board.copperLayers.indexOf(n)]; if (z < top) top = z; if (z > bottom) bottom = z }
  return { top, bottom }
}

/**
 * Kleinste zulässige Kupferdicke in mm nach der Fertigung zu einer Nenndicke t (IPC-6012 Klasse 2, Tabellen für Innen- und
 * Außenlagen; nachgelesen bei NCAB, „How much finished copper can be expected"): innen ½ oz 11,4 · 1 oz 24,9 · 2 oz 55,7 µm; außen mit
 * Verkupferung ½ oz 33,4 · 1 oz 47,9 · 2 oz 78,7 µm. Außen heißt ½-oz-Folie mit Verkupferung im Handel „35 µm", 1 oz und 2 oz
 * liegen mit 25 µm Verkupferung bei 60 und 94 µm. Dazwischen geradlinig.
 */
export function minCopper(t: number, inner: boolean): number {
  const T = inner ? [[0.0171, 0.0114], [0.0343, 0.0249], [0.0686, 0.0557]] : [[0.035, 0.0334], [0.06, 0.0479], [0.094, 0.0787]]
  if (t <= T[0][0]) return Math.min(t, T[0][1])
  for (let i = 1; i < T.length; i++) if (t <= T[i][0]) { const [a, b] = [T[i - 1], T[i]]; return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]) }
  return t * T[2][1] / T[2][0]
}
