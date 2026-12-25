// Wellenwiderstand von Leiterbahnen: Mikrostreifen (Bahn außen über einer Fläche), Streifenleiter (Bahn innen
// zwischen zwei Flächen) und Differenzpaare. Alle Maße in mm.
//
// Gerechnet wird mit der Feldrechnung aus field2d.ts (Rechenfehler unter 0,1 %, mit Lötstopplack, Ätzprofil und
// verschiedenen Dielektrika). Die geschlossenen Formeln bleiben als Startwert der Breitensuche und zum Vergleich.
// Ihre Abweichung von der Feldrechnung (εr 4,4, ohne Lack, rechteckiges Kupfer; Tabelle in tests/impedanceRef.ts):
//  – Hammerstad-Jensen (Mikrostreifen): bis 0,3 % ab w/h = 0,3; bis 1,8 % bei w/h = 0,1 und dickem Kupfer
//  – Wheeler (Streifenleiter mittig): bis 0,4 %; außermittig als Parallelschaltung +1,5 % bei h1:h2 = 2, +6 % bei 5
//  – IPC-2141A einzeln: −10 … +3 % (Mikrostreifen), −2 % bis w/b = 0,35, darüber unbrauchbar (−20 % bei w/b = 1)
//  – IPC-2141A Paare: −15 … +7 % über Prepreg, bis +45 % auf 2 Lagen, bis +13 % innen
//  – Lötstopplack, den keine Formel kennt: −0,5 … −6 Ω einzeln, −1,5 … −13 Ω beim Paar
//
// Quellen (jede Funktion nennt ihre):
//  – E. Hammerstad, Ø. Jensen: „Accurate Models for Microstrip Computer-Aided Design", IEEE MTT-S 1980
//  – H. A. Wheeler: „Transmission-Line Properties of a Strip Line Between Parallel Planes", IEEE MTT 1978,
//    in der Form aus B. C. Wadell: „Transmission Line Design Handbook", Artech House 1991, Kap. 3.5
//  – S. B. Cohn: „Characteristic Impedance of the Shielded-Strip Transmission Line", IRE MTT 1954 (Prüfwert für t = 0)
//  – IPC-2141A „Design Guide for High-Speed Controlled Impedance Circuit Boards" (2004), Näherungen und Paarformeln
import type { Basis, Input } from './basis'
import { line2d, odd2d, pair2d, type Quality, type Section2D } from './field2d'

/** Freiraumwellenwiderstand in Ω */
export const ETA0 = 376.73
/** Laufzeit im Vakuum in ps je mm (1/c) */
export const PS_PER_MM = 3.33564

/** Was für beide Leitungsarten zusätzlich angegeben werden kann; ohne Angabe rechteckiges Kupfer ohne Masse daneben */
interface LineExtra {
  /** um so viel ist die Bahn oben schmaler als unten (Ätzprofil) */
  etch?: number
  /** Masse auf derselben Lage im Abstand … neben der Bahn */
  coplanar?: number
  /** Herkunft der Maße, z. B. aus lineGeometry (stackup.ts) */
  src?: Input[]
}
/**
 * Leitungsart mit den Maßen. h, h1 (oben), h2 (unten) = Abstand Bahn ↔ Fläche (Dielektrikum), t = Kupferdicke.
 * mask = Lötstopplack c1 neben, c2 auf der Bahn; cover = Dielektrikum über einer Innenbahn mit nur einer Fläche.
 * er1/er2 = Dielektrikum oben/unten (sonst er für beide), base = Seite, auf der die Bahn aufliegt (Kern): dort ist sie breiter.
 */
export type LineGeom =
  | ({ kind: 'micro'; h: number; er: number; t: number; mask?: { c1: number; c2: number; er: number }; cover?: { h: number; er: number } } & LineExtra)
  | ({ kind: 'strip'; h1: number; h2: number; er: number; t: number; er1?: number; er2?: number; base?: 1 | 2 } & LineExtra)

export interface LineResult {
  /** Wellenwiderstand in Ω (beim Paar: differentiell) */
  z: number
  /** wirksame Dielektrizitätszahl (beim Paar: Gegentakt) */
  eeff: number
  /** Laufzeit in ps je mm */
  delay: number
  /** Vergleichswert nach der einfachen IPC-2141A-Formel, nur wo sie gilt */
  ipc?: number
  /** Gleichtakt-Wellenwiderstand des Paars (beide Bahnen parallel) */
  zCommon?: number
  /** Kapazität in pF je mm und Induktivität in nH je mm (beim Paar: je Bahn im Gegentakt) */
  c?: number; l?: number
  /** Wert der geschlossenen Formel (Hammerstad-Jensen, Wheeler, IPC-Paar) zum Vergleich */
  formula?: number
  /** Verfahren, Spanne mit üblichen Fertigungstoleranzen, Angaben und Grenzen; wird erst beim Lesen gerechnet */
  readonly basis?: Basis
}

// ---------- Mikrostreifen ----------

/** Hammerstad-Jensen 1980, Gl. (1)/(2): Wellenwiderstand einer unendlich dünnen Bahn in Luft, u = w/h. */
export function z01(u: number): number {
  const f = 6 + (2 * Math.PI - 6) * Math.exp(-Math.pow(30.666 / u, 0.7528))
  return ETA0 / (2 * Math.PI) * Math.log(f / u + Math.sqrt(1 + 4 / (u * u)))
}

/** Hammerstad-Jensen 1980, Gl. (3)–(5): wirksame Dielektrizitätszahl einer unendlich dünnen Bahn. */
export function eeff0(u: number, er: number): number {
  const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7
  const b = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053)
  return (er + 1) / 2 + (er - 1) / 2 * Math.pow(1 + 10 / u, -a * b)
}

/**
 * Mikrostreifen nach Hammerstad-Jensen 1980 mit Dickenkorrektur (Gl. 6–9): Δu1 für Luft, Δur für das Dielektrikum.
 * Ohne Dicke (t ≤ 0) entfällt die Korrektur.
 */
export function microstrip(w: number, h: number, er: number, t: number): LineResult {
  const u = w / h, T = t / h
  let du1 = 0, dur = 0
  if (T > 0) {
    const coth = 1 / Math.tanh(Math.sqrt(6.517 * u))
    du1 = T / Math.PI * Math.log(1 + 4 * Math.E / (T * coth * coth))
    dur = 0.5 * (1 + 1 / Math.cosh(Math.sqrt(er - 1))) * du1
  }
  const u1 = u + du1, ur = u + dur
  const ee = eeff0(ur, er)
  const z = z01(ur) / Math.sqrt(ee)
  const eeff = ee * (z01(u1) / z01(ur)) ** 2
  const ipc = u > 0.1 && u < 2 ? microstripIpc(w, h, er, t) : undefined
  return { z, eeff, delay: PS_PER_MM * Math.sqrt(eeff), ipc }
}

/** IPC-2141A, Gl. 4-1 (Mikrostreifen, gültig etwa für 0,1 < w/h < 2,0 und 1 < εr < 15). */
export function microstripIpc(w: number, h: number, er: number, t: number): number {
  return 87 / Math.sqrt(er + 1.41) * Math.log(5.98 * h / (0.8 * w + t))
}

// ---------- Streifenleiter ----------

/**
 * Symmetrischer Streifenleiter nach Wheeler 1978 (Form aus Wadell 1991, Gl. 3.5.1–3.5.4).
 * b = Abstand der beiden Flächen, t = Kupferdicke der Bahn in der Mitte. Bei t → 0 ist der Korrekturterm 0·ln 0;
 * deshalb entfällt er unter 1 nm (Grenzwert 0).
 */
export function striplineSym(w: number, b: number, er: number, t: number): number {
  const x = t / b
  let dW = 0 // ΔW/(b − t)
  if (t > 1e-9) {
    const m = 2 / (1 + 2 / 3 * x / (1 - x))
    dW = x / (Math.PI * (1 - x)) * (1 - 0.5 * Math.log((x / (2 - x)) ** 2 + Math.pow(0.0796 * x / (w / b + 1.1 * x), m)))
  }
  const mw = w / (b - t) + dW // W'/(b − t)
  const A = 4 / (Math.PI * mw)
  // Wheeler/Wadell schreiben den Vorfaktor als 30 Ω (= 120π/4π), nicht mit η0 = 376,73 Ω
  return 30 / Math.sqrt(er) * Math.log(1 + A * (2 * A + Math.sqrt(4 * A * A + 6.27)))
}

/** Cohn 1954: exakter Wert für die unendlich dünne Bahn, Z = 30π/√εr · K(k)/K(k'), k = sech(πw/2b). Nur zur Kontrolle. */
export function striplineCohn(w: number, b: number, er: number): number {
  const k = 1 / Math.cosh(Math.PI * w / (2 * b)), kp = Math.tanh(Math.PI * w / (2 * b))
  return 30 * Math.PI / Math.sqrt(er) * ellipK(k) / ellipK(kp)
}
/** Vollständiges elliptisches Integral 1. Art über das arithmetisch-geometrische Mittel. */
function ellipK(k: number): number {
  let a = 1, g = Math.sqrt(1 - k * k)
  for (let i = 0; i < 40 && Math.abs(a - g) > 1e-15; i++) { const n = (a + g) / 2; g = Math.sqrt(a * g); a = n }
  return Math.PI / (2 * a)
}

/** IPC-2141A, Gl. 4-3 (Streifenleiter, gültig etwa für w/b < 0,35 und t/b < 0,25). b = Abstand der Flächen. */
export function striplineIpc(w: number, b: number, er: number, t: number): number {
  return 60 / Math.sqrt(er) * Math.log(1.9 * b / (0.8 * w + t))
}

/**
 * Streifenleiter außermittig (h1 ≠ h2): Parallelschaltung zweier gedachter symmetrischer Leitungen mit b = 2·h1 + t und
 * b = 2·h2 + t (Wadell 1991, Kap. 3.6; ebenso IPC-2141A, „asymmetric stripline").
 */
export function stripline(w: number, h1: number, h2: number, er: number, t: number): LineResult {
  const za = striplineSym(w, 2 * h1 + t, er, t), zb = striplineSym(w, 2 * h2 + t, er, t)
  const z = 2 * za * zb / (za + zb)
  const b = h1 + h2 + t
  const ipc = Math.abs(h1 - h2) < 1e-9 && w / b < 0.35 ? striplineIpc(w, b, er, t) : undefined
  return { z, eeff: er, delay: PS_PER_MM * Math.sqrt(er), ipc }
}

// ---------- Gemeinsame Schnittstelle ----------

/** Einzelne Bahn nach den geschlossenen Formeln (ohne Lack und Ätzprofil) – Startwert und Vergleich. */
export function lineFormula(g: LineGeom, w: number): LineResult {
  return g.kind === 'micro' ? microstrip(w, g.h, g.er, g.t) : stripline(w, g.h1, g.h2, g.er, g.t)
}

/**
 * Differenzpaar nach IPC-2141A, Bahnen nebeneinander auf derselben Lage, freier Spalt s:
 *  Mikrostreifen  Zdiff = 2·Z0·(1 − 0,48·e^(−0,96·s/h))
 *  Streifenleiter Zdiff = 2·Z0·(1 − 0,347·e^(−2,9·s/b)), b = Abstand der Flächen
 * Weicht je nach Maßen um −15 … +45 % vom wahren Wert ab, deshalb nur Startwert und Vergleich.
 */
export function pairFormula(g: LineGeom, w: number, s: number): LineResult {
  const one = lineFormula(g, w)
  const k = g.kind === 'micro' ? 1 - 0.48 * Math.exp(-0.96 * s / g.h) : 1 - 0.347 * Math.exp(-2.9 * s / (g.h1 + g.h2 + g.t))
  return { z: 2 * one.z * k, eeff: one.eeff, delay: one.delay, ipc: one.ipc !== undefined ? 2 * one.ipc * k : undefined }
}

/** Querschnitt für die Feldrechnung */
export function sectionOf(g: LineGeom, w: number, s?: number): Section2D {
  const top = g.etch ? { wTop: w - g.etch } : {}
  const rest = { w, ...top, t: g.t, s, coplanar: g.coplanar }
  if (g.kind === 'micro') return { ...rest, below: [{ h: g.h, er: g.er }], mask: g.cover ? { c1: g.t + g.cover.h, c2: g.cover.h, er: g.cover.er } : g.mask }
  const up = [{ h: g.h1, er: g.er1 ?? g.er }], down = [{ h: g.h2, er: g.er2 ?? g.er }]
  return g.base === 1 ? { ...rest, below: up, above: down } : { ...rest, below: down, above: up }
}

// Die Oberfläche fragt bei jedem Zeichnen dieselben Werte ab; eine Feldrechnung dauert 10–100 ms
const cache = new Map<string, unknown>()
function cached<T>(key: string, make: () => T): T {
  if (cache.has(key)) return cache.get(key) as T
  if (cache.size > 400) cache.clear()
  const v = make()
  cache.set(key, v)
  return v
}
/** both = beim Paar auch den Gleichtakt rechnen (für die Suche genügt der Gegentakt) */
const solve = (sec: Section2D, q: Quality, both = false) => cached(`${q}|${both}|${JSON.stringify(sec)}`, () => {
  if (sec.s === undefined) { const r = line2d(sec, q); return { z: r.z, m: r, common: undefined } }
  if (!both) { const r = odd2d(sec, q); return { z: 2 * r.z, m: r, common: undefined } }
  const p = pair2d(sec, q)
  return { z: p.zDiff, m: p.odd, common: p.zCommon }
})

const de = (v: number, d = 2) => String(+v.toFixed(d)).replace('.', ',')
const JLC_CAP = 'jlcpcb.com/capabilities/pcb-capabilities (12/2026)'
/** Übliche Abweichungen der gefertigten Platine, relativ */
export const TOL = { w: 0.2, h: 0.1, er: 0.05, t: 0.2 }

function basisOf(g: LineGeom, w: number, s: number | undefined, z: number, eeff: number): Basis {
  const zf = (gg: LineGeom, ww = w, ss = s) => solve(sectionOf(gg, ww, ss), 'schnell').z, z0 = zf(g)
  const f = 1 + TOL.er, k = 1 + TOL.h
  const geo = (x: { h?: number; er?: number; t?: number }): LineGeom => g.kind === 'micro'
    ? { ...g, h: g.h * (x.h ?? 1), er: g.er * (x.er ?? 1), t: g.t * (x.t ?? 1) }
    : { ...g, h1: g.h1 * (x.h ?? 1), h2: g.h2 * (x.h ?? 1), er: g.er * (x.er ?? 1), er1: g.er1 && g.er1 * (x.er ?? 1), er2: g.er2 && g.er2 * (x.er ?? 1), t: g.t * (x.t ?? 1) }
  // unabhängige Abweichungen: quadratisch addiert
  // Breite: gerechnet mit der schmaleren Bahn; der Mittenabstand eines Paars bleibt, der Spalt wächst also um dasselbe Maß
  const narrow = 2 * z0 - zf(g, w * (1 - TOL.w), s === undefined ? s : s + w * TOL.w)
  const part = [narrow, zf(geo({ h: k })), zf(geo({ er: f })), ...(g.t > 0 ? [zf(geo({ t: 1 + TOL.t }))] : [])].map(v => v / z0 - 1)
  const r = Math.sqrt(part.reduce((a, v) => a + v * v, 0))
  const pct = (v: number) => `${v > 0 ? '+' : '−'}${de(Math.abs(v) * 100, 1)} %`
  const inputs: Input[] = [
    ...(g.src?.filter(i => g.coplanar === undefined || i.name !== 'Masse daneben') ?? [{ name: 'Abstand zur Fläche und εr', value: g.kind === 'micro' ? `${de(g.h, 4)} mm, εr ${de(g.er)}` : `${de(g.h1, 4)} / ${de(g.h2, 4)} mm, εr ${de(g.er)}`, trust: 'eingabe' as const }]),
    ...(g.coplanar !== undefined && !g.src?.some(i => i.name === 'Masse neben dem Paar') ? [{ name: 'Masse daneben', value: `${de(g.coplanar, 3)} mm auf beiden Seiten`, trust: 'eingabe' as const }] : []),
    { name: 'Toleranz Bahnbreite', value: `±${de(TOL.w * 100)} % → Z ${pct(part[0])} bei breiterer Bahn`, trust: 'richtwert', source: JLC_CAP },
    { name: 'Toleranz Lagenabstand', value: `±${de(TOL.h * 100)} % → Z ${pct(part[1])} bei größerem Abstand`, trust: 'geschaetzt', source: 'wie die Plattendicke (±10 %), ' + JLC_CAP },
    { name: 'Toleranz εr', value: `±${de(TOL.er * 100)} % → Z ${pct(part[2])} bei höherem εr`, trust: 'geschaetzt', source: 'der Impedanzrechner von JLCPCB rechnet je nach Leitung wie mit εr 4,2–4,3 statt 4,4 (7628)' },
  ]
  if (part.length > 3) inputs.push({ name: 'Toleranz Kupferdicke', value: `±${de(TOL.t * 100)} % → Z ${pct(part[3])} bei dickerem Kupfer`, trust: 'geschaetzt' })
  const limits = [
    'Bezugsfläche unter der ganzen Bahn als geschlossen angenommen (keine Schlitze, keine Lagenwechsel).',
    'Gilt für schnelle Signale ab etwa 50 MHz; darunter ist der Wellenwiderstand höher.',
    'Mit bestellter Impedanzkontrolle hält JLCPCB ±10 % ein, auf Anfrage ±5 %.',
  ]
  if (g.coplanar === undefined) limits.splice(1, 0, 'Masse auf derselben Lage neben der Bahn ist nicht enthalten; liegt sie näher als etwa der dreifache Lagenabstand, ist der wahre Wert niedriger.')
  if (g.kind === 'micro' && !g.mask && !g.cover) limits.unshift('Ohne Lötstopplack gerechnet; mit Lack liegt der Wert tiefer (schmale Bahnen bis etwa 6 Ω, Paare bis etwa 13 Ω).')
  if (g.kind === 'micro') {
    // Hammerstad-Jensen 1980: εeff(f) = εr − (εr − εeff)/(1 + G·(f/fp)²), fp = Z0/(2·μ0·h); Frequenz für +1 %
    const zl = s === undefined ? z : z / 2, fp = zl / (2 * 4e-7 * Math.PI * g.h * 1e-3), G = Math.PI ** 2 / 12 * (g.er - 1) / eeff * Math.sqrt(2 * Math.PI * zl / ETA0)
    if (g.er > eeff) limits.push(`Über etwa ${de(fp * Math.sqrt(0.01 * eeff / (G * (g.er - eeff))) / 1e9, 0)} GHz ändert sich εeff um mehr als 1 % (Dispersion, nicht enthalten).`)
  }
  return { method: 'Feldrechnung im Leitungsquerschnitt (finite Elemente, Rechenfehler unter 0,1 %); Spanne aus den üblichen Fertigungstoleranzen', lo: z * (1 - r), hi: z * (1 + r), inputs, limits }
}

function result(g: LineGeom, w: number, s?: number): LineResult {
  const f = s === undefined ? lineFormula(g, w) : pairFormula(g, w, s)
  let r: ReturnType<typeof solve>
  try { r = solve(sectionOf(g, w, s), 'fein', true) }
  catch (e) {
    return { ...f, formula: f.z, basis: { method: 'geschlossene Formel, weil die Feldrechnung nicht möglich war', limits: [`Genauigkeit nicht bekannt: ${(e as Error).message}`], inputs: g.src } }
  }
  let b: Basis | undefined
  return {
    z: r.z, eeff: r.m.eeff, delay: r.m.delay, ipc: f.ipc, zCommon: r.common, c: r.m.c * 1e9, l: r.m.l * 1e6, formula: f.z,
    get basis() { return b ??= basisOf(g, w, s, r.z, r.m.eeff) }
  }
}

/** Wellenwiderstand einer einzelnen Bahn der Breite w. */
export const lineZ = (g: LineGeom, w: number): LineResult => result(g, w)

/** Differenzpaar, Bahnen nebeneinander auf derselben Lage, freier Spalt s. */
export const pairZ = (g: LineGeom, w: number, s: number): LineResult => result(g, w, s)

export interface WidthResult { w: number; res: LineResult }
/** Spanne der Suche: 0,01 … 20 mm */
export const W_MIN = 0.01, W_MAX = 20

/**
 * Breite für einen Ziel-Wellenwiderstand (mit s: differentiell im Paar). Der Wert fällt mit der Breite.
 * null = mit Breiten zwischen 0,01 und 20 mm nicht erreichbar.
 * ipc = mit der einfachen IPC-Formel statt der Feldrechnung (Vergleich).
 */
export function widthFor(g: LineGeom, target: number, s?: number, ipc = false): WidthResult | null {
  if (!(target > 0)) return null
  const formula = (w: number) => {
    const r = s === undefined ? lineFormula(g, w) : pairFormula(g, w, s)
    if (!ipc) return r.z
    const one = g.kind === 'micro' ? microstripIpc(w, g.h, g.er, g.t) : striplineIpc(w, g.h1 + g.h2 + g.t, g.er, g.t)
    return s === undefined ? one : one * r.z / lineFormula(g, w).z
  }
  const bisect = () => {
    let lo = W_MIN, hi = W_MAX
    for (let i = 0; i < 60; i++) { const mid = Math.sqrt(lo * hi); if (formula(mid) > target) lo = mid; else hi = mid }
    return Math.sqrt(lo * hi)
  }
  if (ipc) { if (target > formula(W_MIN) || target < formula(W_MAX)) return null; const w = bisect(); return { w, res: s === undefined ? lineZ(g, w) : pairZ(g, w, s) } }
  try {
    const zOf = (w: number, q: Quality) => solve(sectionOf(g, w, s), q).z
    // Nullstelle von ln(Z/Ziel) über ln w: eingeschlossen zwischen den Grenzen, Schritte nach der Sekante
    let lo = Math.log(W_MIN), hi = Math.log(W_MAX), slope = -0.5, w = Math.log(bisect()), last: { w: number; e: number } | undefined
    let q: Quality = 'schnell'
    for (let i = 0; i < 40; i++) {
      const e = Math.log(zOf(Math.exp(w), q) / target)
      if (q === 'fein' && Math.abs(e) < 1e-4) return { w: Math.exp(w), res: s === undefined ? lineZ(g, Math.exp(w)) : pairZ(g, Math.exp(w), s) }
      if (last && Math.abs(w - last.w) > 1e-3) { const m = (e - last.e) / (w - last.w); if (m < -0.02 && m > -3) slope = m }
      if (e > 0 && w >= Math.log(W_MAX) - 1e-9 || e < 0 && w <= Math.log(W_MIN) + 1e-9) return null
      // die Gitter weichen bis 0,3 % voneinander ab, deshalb knapp am Ziel nicht einschließen
      if (Math.abs(e) > 6e-3) { if (e > 0) lo = Math.max(lo, w); else hi = Math.min(hi, w) }
      last = { w, e }
      const n = w - e / slope
      // erst auf dem groben Gitter bis 0,3 %, dann auf dem feinen bis 0,01 %
      if (q === 'schnell' && Math.abs(e) < 3e-3) { q = 'fein'; last = undefined }
      // außerhalb der Grenzen: erst die Grenze selbst prüfen, sonst die Mitte
      w = n <= lo ? (lo <= Math.log(W_MIN) + 1e-9 ? lo : (lo + w) / 2) : n >= hi ? (hi >= Math.log(W_MAX) - 1e-9 ? hi : (hi + w) / 2) : n
    }
  } catch { /* Feldrechnung nicht möglich: Formel */ }
  if (target > formula(W_MIN) || target < formula(W_MAX)) return null
  const w = bisect()
  return { w, res: s === undefined ? lineZ(g, w) : pairZ(g, w, s) }
}
