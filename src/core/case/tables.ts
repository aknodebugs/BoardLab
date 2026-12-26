// Tabellen für das Gehäuse: Gewindeeinsätze, Schrauben, Füße und Startwerte für den FDM-Druck.
// Jede Zahl trägt ihre Herkunft: „Quelle" = Herstellerangabe oder Norm, „Startwert" = bewährter Ausgangswert,
// der sich am eigenen Drucker mit dem Passstück prüfen lässt.

/** Herkunft eines Werts, wie sie in der Oberfläche erscheint */
export interface Origin { src: 'quelle' | 'startwert'; note: string }

/** Gewindeeinsatz zum Einschmelzen (Messing, mit dem Lötkolben eingesetzt) */
export interface InsertType {
  id: string
  label: string
  thread: 'M2' | 'M2.5' | 'M3'
  /** Länge des Einsatzes */
  length: number
  /** Außendurchmesser des Einsatzes (Rändel) */
  outer: number
  /** Bohrungsdurchmesser der gedruckten Aufnahme */
  hole: number
  /** Mindestwandstärke um die Bohrung */
  minWall: number
  origin: Origin
}

const CNCK: Origin = { src: 'quelle', note: 'CNC Kitchen, Maßtabelle der Gewindeeinsätze (Händlerseite 3DJake, abgerufen 12/2026): Bohrung D3, Einsatz D1, Mindestwand W' }
const RUTHEX: Origin = { src: 'startwert', note: 'Länge aus der Ruthex-Typbezeichnung; Bohrungsdurchmesser und Mindestwand als Startwert wie beim gleich großen CNC-Kitchen-Einsatz – Herstellerangabe prüfen' }

export const INSERTS: InsertType[] = [
  { id: 'ck-m2x3', label: 'CNC Kitchen M2 × 3,0', thread: 'M2', length: 3.0, outer: 3.6, hole: 3.2, minWall: 1.3, origin: CNCK },
  { id: 'ck-m25x4', label: 'CNC Kitchen M2,5 × 4,0', thread: 'M2.5', length: 4.0, outer: 4.6, hole: 4.0, minWall: 1.6, origin: CNCK },
  { id: 'ck-m3x3', label: 'CNC Kitchen M3 kurz × 3,0', thread: 'M3', length: 3.0, outer: 4.6, hole: 4.0, minWall: 1.6, origin: CNCK },
  { id: 'ck-m3x5.7', label: 'CNC Kitchen M3 × 5,7', thread: 'M3', length: 5.7, outer: 4.6, hole: 4.0, minWall: 1.6, origin: CNCK },
  { id: 'rx-m2x4', label: 'Ruthex RX-M2x4', thread: 'M2', length: 4.0, outer: 3.6, hole: 3.2, minWall: 1.3, origin: RUTHEX },
  { id: 'rx-m2.5x5.7', label: 'Ruthex RX-M2.5x5.7', thread: 'M2.5', length: 5.7, outer: 4.6, hole: 4.0, minWall: 1.6, origin: RUTHEX },
  { id: 'rx-m3sx4', label: 'Ruthex RX-M3Sx4.0 (kurz)', thread: 'M3', length: 4.0, outer: 4.6, hole: 4.0, minWall: 1.6, origin: RUTHEX },
  { id: 'rx-m3x5.7', label: 'Ruthex RX-M3x5.7', thread: 'M3', length: 5.7, outer: 4.6, hole: 4.0, minWall: 1.6, origin: RUTHEX },
]
export const insertById = (id: string) => INSERTS.find(i => i.id === id)
/** Standardeinsatz je Gewinde */
export const DEFAULT_INSERT: Record<'M2' | 'M2.5' | 'M3', string> = { M2: 'ck-m2x3', 'M2.5': 'ck-m25x4', M3: 'ck-m3x5.7' }

/** Zuschläge an der Aufnahmebohrung (Startwerte) */
export const INSERT_EXTRA = {
  /** Tasche unter dem Einsatz für verdrängtes Material */
  pocket: 1.0,
  /** Fase an der Bohrung zum Ansetzen (45°) */
  chamfer: 0.5,
  /** Boden, der unter der Bohrung mindestens stehen bleibt */
  floorBelow: 0.8,
  origin: { src: 'startwert', note: 'Startwert: Tasche 1 mm unter dem Einsatz, Fase 0,5 mm × 45°; die Herstellertabelle nennt keine Bohrtiefe' } as Origin
}

/** Zylinderschraube ISO 4762 (DIN 912): Kopfdurchmesser dk und Kopfhöhe k (Nennmaße) */
export const SCREWS: Record<'M2' | 'M2.5' | 'M3', { d: number; head: number; headH: number; fine: number; medium: number }> = {
  M2: { d: 2, head: 3.8, headH: 2.0, fine: 2.2, medium: 2.4 },
  'M2.5': { d: 2.5, head: 4.5, headH: 2.5, fine: 2.7, medium: 2.9 },
  M3: { d: 3, head: 5.5, headH: 3.0, fine: 3.2, medium: 3.4 },
}
export const SCREW_ORIGIN: Origin = { src: 'quelle', note: 'Kopfmaße nach ISO 4762 (DIN 912), Durchgangslöcher nach ISO 273 (fein/mittel)' }
/** Unterlegscheiben: Außendurchmesser und Dicke, klein nach DIN 125 (ISO 7089), groß nach DIN 9021 (ISO 7093) */
export const WASHERS: Record<'M2' | 'M2.5' | 'M3', { od: number; t: number; norm: string }[]> = {
  M2: [{ od: 5, t: 0.3, norm: 'DIN 125' }],
  'M2.5': [{ od: 6, t: 0.5, norm: 'DIN 125' }, { od: 8, t: 0.8, norm: 'DIN 9021' }],
  M3: [{ od: 7, t: 0.5, norm: 'DIN 125' }, { od: 9, t: 0.8, norm: 'DIN 9021' }, { od: 12, t: 1, norm: 'Karosseriescheibe (Handelsmaß, keine Norm)' }],
}
/** Gängige Normlängen für ISO 4762 M2–M3 */
export const SCREW_LENGTHS = [3, 4, 5, 6, 8, 10, 12, 16, 20, 25, 30]
/** Lüfterschrauben: Gewinde je Baugröße (Loch im Lüfterrahmen) und Höhe der Mutter nach DIN 934 */
export const FAN_SCREW: Record<number, { thread: string; nut: number }> = { 25: { thread: 'M2,5', nut: 2 }, 30: { thread: 'M3', nut: 2.4 }, 40: { thread: 'M3', nut: 2.4 }, 50: { thread: 'M4', nut: 3.2 }, 60: { thread: 'M4', nut: 3.2 } }

/** Gewindeformende Schraube für Kunststoff: Kernloch ≈ 0,8 · d, Einschraubtiefe ≈ 2 · d */
export const TAPPING = {
  pilot: (d: number) => Math.round(d * 0.8 * 10) / 10,
  depth: (d: number) => 2 * d,
  origin: { src: 'startwert', note: 'Richtwert für gewindeformende Kunststoffschrauben (z. B. EJOT PT): Kernloch ≈ 0,8 × d, Einschraubtiefe ≈ 2 × d – je nach Material am Passstück prüfen' } as Origin
}

/** Schraube von innen durch den Boden in den Hutschienen-Clip: M3 gewindeformend, Linsenkopf (Kopf Ø 6 × 2,4 mm, Startwerte) */
export const CLIP_SCREW = { head: 6, headH: 2.4, pilot: 2.4 }

/** Gummifuß zum Einkleben (z. B. 3M Bumpon SJ5302, Ø 7,9 mm) */
export const FOOT = { d: 7.9, h: 2.2, origin: { src: 'startwert', note: 'Klebefuß Ø 7,9 mm (Bauform wie 3M Bumpon SJ5302); Mulde 0,5 mm größer, 0,6 mm tief' } as Origin }

/** FDM-Druck mit 0,4-mm-Düse */
export const FDM = {
  line: 0.45,
  layer: 0.2,
  origin: { src: 'startwert', note: 'FDM mit 0,4-mm-Düse: Linienbreite 0,45 mm, Schichthöhe 0,2 mm; Wände als ganze Vielfache der Linienbreite' } as Origin
}

/** Dichte gängiger Filamente in g/cm³ (typische Datenblattwerte) für die Gewichtsschätzung */
export const DENSITY: Record<string, number> = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, PC: 1.20 }
// Wärmekennwerte der Materialien (Wärmeleitfähigkeit, Erweichung) mit Quellen: heat.ts, CASE_MATERIALS

/** Hutschiene TS 35 × 7,5 nach EN 60715 */
export const DIN_RAIL = { width: 35, height: 7.5, flange: 1.0, origin: { src: 'quelle', note: 'Hutschiene TS 35 × 7,5 nach EN 60715; Clip-Maße selbst sind Startwerte' } as Origin }

/** Lüfter: Rahmenmaß → Lochabstand der Befestigungsschrauben (übliche Baugrößen; Lochdurchmesser 50/60 mm als Startwert,
 *  am Datenblatt des Lüfters prüfen). Kennlinien: heat.ts, FAN_ANCHOR.
 *  depth: Bautiefe der Lüfter, deren Kennlinie heat.ts verwendet (Sunon MF25100/MF30101/MF50101: 10 mm, Noctua NF-A4x10:
 *  10 mm, NF-A6x25: 25 mm) – der Lüfterkörper belegt diese Tiefe innen hinter der Wand. */
export const FANS: Record<number, { holes: number; screw: number; depth: number }> = { 25: { holes: 20, screw: 2.9, depth: 10 }, 30: { holes: 24, screw: 3.2, depth: 10 }, 40: { holes: 32, screw: 3.4, depth: 10 }, 50: { holes: 40, screw: 4.3, depth: 10 }, 60: { holes: 50, screw: 4.3, depth: 25 } }

/** Lüfterkörper innen hinter der Wand als achsparalleler Quader (Gehäuse-Lage). Flächen sind achsparallel, daher genau.
 *  thick: Wandstärke der Fläche. Der Körper beginnt 0,05 mm vor der Wandinnenseite (berührt sie nicht rechnerisch). */
export function fanBodyBox(fan: { size: number; face: string; u: number; v: number }, frame: { o: number[]; u: number[]; v: number[]; n: number[] }, thick: number): { min: [number, number, number]; max: [number, number, number] } {
  const depth = FANS[fan.size]?.depth ?? 10, h = fan.size / 2
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const a of [-h, h]) for (const b of [-h, h]) for (const c of [-thick - 0.05, -thick - depth]) for (let i = 0; i < 3; i++) {
    const x = frame.o[i] + (fan.u + a) * frame.u[i] + (fan.v + b) * frame.v[i] + c * frame.n[i]
    if (x < min[i]) min[i] = x
    if (x > max[i]) max[i] = x
  }
  return { min, max }
}

export const fmtMm = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 2 })
