// Wärme: Messung gegen Rechnung.
//
// Messpunkte (Wärmebildkamera, Thermoelement) an Bauteilen oder Punkten der Platine werden mit dem Ergebnis der
// Wärmesimulation verglichen: Abweichung in K und in Prozent der gemessenen Erwärmung. Dazu ein Vorschlag für die drei
// geschätzten Größen des Lagenmodells (FR4 quer, Faktor Durchsteck-Pad, Wärmeübergang an die Luft) nach der Methode der
// kleinsten Quadrate (Levenberg-Marquardt mit schwachem Zug zum Standard) – übernommen wird er nur auf Klick, je Projekt.
// Ein importiertes Wärmebild dient nur als ausgerichteter Hintergrund: Temperaturen liest BoardLab daraus NICHT ab
// (ohne Farbskala der Kamera wäre jede Zuordnung Farbe → Temperatur geraten).
import type { Board, Vec2 } from '../model'
import { K_FR4_Z, type ThermalResult, type ThermalSettings } from './solver'
import { THT_BARREL_FACTOR } from '../current/solver'

/** Messpunkt: an einem Bauteil (ref) oder an einem Punkt der Platine (at, mm) */
export interface ThermalPoint {
  id: string
  ref?: string
  at?: Vec2
  /** gemessene Seite (Draufsicht oben bzw. Platine von unten) */
  side: 'top' | 'bottom'
  /** Bauteil: Gehäuseoberfläche (≈ Sperrschicht, Standard) oder Platine unter/neben dem Bauteil */
  target?: 'case' | 'board'
  /** gemessene Temperatur in °C */
  t: number
  /** Umgebungstemperatur bei der Messung in °C */
  ambient: number
  /** Betriebsdauer bis zur Messung in Minuten; fehlt = eingeschwungen */
  minutes?: number
  /** Zeitpunkt der Messung (frei, z. B. 2026-12-10 14:30) */
  when?: string
  /** Betriebsbedingung, z. B. „12 V Eingang, Last 2 A" */
  condition?: string
  /** Strom bei der Messung in A (nur zur Dokumentation) */
  current?: number
  /** an der Kamera eingestellter Emissionsgrad */
  emissivity?: number
  /** gemessene Oberfläche – blankes Kupfer spiegelt, der Kamerawert ist dort unzuverlässig */
  surface?: 'case' | 'mask' | 'copper' | 'tape' | 'other'
  note?: string
}

/** Wärmebild als Hintergrund: Bild (Data-URL) und die Bildpunkte der Platinenecken in Blickrichtung (2 oder 4) */
export interface ThermalImage {
  name: string
  data: string
  w: number; h: number
  side: 'top' | 'bottom'
  /** Bildpunkte (px) der Ecken in Blickrichtung: oben links, oben rechts, unten rechts, unten links – oder nur oben links und unten rechts */
  pts: Vec2[]
}

export interface ThermalCalib {
  /** FR4 quer zur Platine in W/(m·K) */
  kz: number
  /** Faktor Durchsteck-Pad gegen eine leere Hülse */
  tht: number
  /** Faktor auf den Wärmeübergang durch Konvektion */
  conv: number
  /** Zahl der Messpunkte, an denen kalibriert wurde */
  n: number
  /** Zeitpunkt der Übernahme (ISO) */
  at: string
  rmsBefore: number; rmsAfter: number
}

export interface ThermalMeasureState { points: ThermalPoint[]; image?: ThermalImage; calib?: ThermalCalib }

/** Standardwerte der drei geschätzten Größen (Quelle der Schätzung: solver.ts, current/solver.ts) */
export const CALIB_DEFAULT = { kz: K_FR4_Z, tht: THT_BARREL_FACTOR, conv: 1 }
/** Plausible Grenzen der Kalibrierung – geschätzt (FR4-Datenblätter nennen 0,25…0,4 W/(m·K) quer; Rest Faustwerte) */
export const CALIB_BOUNDS = { kz: [0.15, 1.2], tht: [1, 12], conv: [0.4, 2.5] } as const
export type CalibKey = keyof typeof CALIB_DEFAULT
export type CalibParams = Record<CalibKey, number>
export const CALIB_LABEL: Record<CalibKey, string> = { kz: 'k_z FR4 quer', tht: 'Faktor Durchsteck-Pad', conv: 'Faktor Konvektion' }
export const SURFACE_LABEL: Record<NonNullable<ThermalPoint['surface']>, string> = { case: 'Bauteilgehäuse', mask: 'Lötstopplack', copper: 'blankes Kupfer/Lot', tape: 'Messklebeband', other: 'sonstiges' }

/** Hinweis zur gemessenen Oberfläche (Kamera) */
export function surfaceHint(p: ThermalPoint): string | undefined {
  if (p.surface === 'copper') return 'Blankes Kupfer und Lot spiegeln im Infraroten (Emissionsgrad oft unter 0,1) – die Kamera zeigt dort eher die Umgebung als die Platine. Besser auf Lötstopplack, Bauteilgehäuse oder ein Stück Messklebeband messen.'
  if (p.emissivity !== undefined && p.emissivity < 0.5) return `Emissionsgrad ${p.emissivity} eingestellt – auf so gering abstrahlenden Flächen ist der Kamerawert unsicher.`
  return undefined
}

/** Einstellungen mit übernommener Kalibrierung */
export function withCalib(s: ThermalSettings, c?: Pick<ThermalCalib, CalibKey> | null): ThermalSettings {
  return c ? { ...s, kFr4Z: c.kz, thtFactor: c.tht, convCal: c.conv } : s
}

// ---------------------------------------------------------------- Projekt

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export function sanitizeThermalMeasure(raw: unknown): ThermalMeasureState | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const points: ThermalPoint[] = []
  for (const x of Array.isArray(r.points) ? r.points : []) {
    if (!x || typeof x !== 'object') continue
    const p = x as Record<string, unknown>
    const at = p.at && typeof p.at === 'object' && num((p.at as Vec2).x) && num((p.at as Vec2).y) ? { x: (p.at as Vec2).x, y: (p.at as Vec2).y } : undefined
    const ref = typeof p.ref === 'string' && p.ref ? p.ref : undefined
    if (!num(p.t) || !num(p.ambient) || (!ref && !at)) continue
    const q: ThermalPoint = { id: typeof p.id === 'string' && p.id ? p.id : `m${points.length + 1}`, side: p.side === 'bottom' ? 'bottom' : 'top', t: p.t, ambient: p.ambient }
    if (ref) q.ref = ref
    if (at) q.at = at
    if (p.target === 'board' || p.target === 'case') q.target = p.target
    if (num(p.minutes) && p.minutes >= 0) q.minutes = p.minutes
    if (num(p.current)) q.current = p.current
    if (num(p.emissivity) && p.emissivity > 0 && p.emissivity <= 1) q.emissivity = p.emissivity
    for (const k of ['when', 'condition', 'note'] as const) if (typeof p[k] === 'string' && p[k]) q[k] = p[k] as string
    if (typeof p.surface === 'string' && p.surface in SURFACE_LABEL) q.surface = p.surface as ThermalPoint['surface']
    points.push(q)
  }
  const out: ThermalMeasureState = { points }
  const im = r.image as Record<string, unknown> | undefined
  if (im && typeof im === 'object' && typeof im.data === 'string' && /^data:image\/(png|jpe?g);base64,/.test(im.data) && num(im.w) && num(im.h) && Array.isArray(im.pts)) {
    const pts = (im.pts as unknown[]).filter((p): p is Vec2 => !!p && typeof p === 'object' && num((p as Vec2).x) && num((p as Vec2).y)).map(p => ({ x: p.x, y: p.y }))
    out.image = { name: typeof im.name === 'string' ? im.name : 'Wärmebild', data: im.data, w: im.w, h: im.h, side: im.side === 'bottom' ? 'bottom' : 'top', pts: pts.length === 2 || pts.length === 4 ? pts : [] }
  }
  const c = r.calib as Record<string, unknown> | undefined
  if (c && typeof c === 'object' && num(c.kz) && num(c.tht) && num(c.conv) && c.kz > 0 && c.tht > 0 && c.conv > 0)
    out.calib = { kz: c.kz, tht: c.tht, conv: c.conv, n: num(c.n) ? c.n : 0, at: typeof c.at === 'string' ? c.at : '', rmsBefore: num(c.rmsBefore) ? c.rmsBefore : NaN, rmsAfter: num(c.rmsAfter) ? c.rmsAfter : NaN }
  return out.points.length || out.image || out.calib ? out : undefined
}

// ---------------------------------------------------------------- Ausrichtung des Wärmebilds

/** Platinenecken in Blickrichtung (oben links, oben rechts, unten rechts, unten links); von unten gesehen ist x gespiegelt */
export function boardCorners(board: Board, side: 'top' | 'bottom'): Vec2[] {
  const { minX, minY, maxX, maxY } = board.bbox
  return side === 'top'
    ? [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }]
    : [{ x: maxX, y: minY }, { x: minX, y: minY }, { x: minX, y: maxY }, { x: maxX, y: maxY }]
}

/** 3×3-Matrix (zeilenweise) */
export type Homography = number[]
export function applyH(H: Homography, p: Vec2): Vec2 {
  const w = H[6] * p.x + H[7] * p.y + H[8]
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w }
}
/** Gleichungssystem A·x = b (Gauß mit Spaltenpivot); undefined bei singulärer Matrix */
function solve(A: number[][], b: number[]): number[] | undefined {
  const n = b.length, M = A.map((r, i) => [...r, b[i]])
  for (let c = 0; c < n; c++) {
    let piv = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r
    if (Math.abs(M[piv][c]) < 1e-12) return undefined
    ;[M[c], M[piv]] = [M[piv], M[c]]
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k] }
  }
  return M.map((r, i) => r[n] / r[i])
}
/** Projektive Abbildung src → dst aus vier Punktpaaren */
export function homography4(src: Vec2[], dst: Vec2[]): Homography | undefined {
  const A: number[][] = [], b: number[] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v)
  }
  const h = solve(A, b)
  return h ? [...h, 1] : undefined
}
/** Ähnlichkeitsabbildung (Verschieben, Drehen, gleichmäßig Skalieren) src → dst aus zwei Punktpaaren */
export function similarity2(src: Vec2[], dst: Vec2[]): Homography | undefined {
  const sx = src[1].x - src[0].x, sy = src[1].y - src[0].y, dxv = dst[1].x - dst[0].x, dyv = dst[1].y - dst[0].y
  const d = sx * sx + sy * sy
  if (d < 1e-12) return undefined
  // komplex: a = (dst1 − dst0) / (src1 − src0)
  const ar = (dxv * sx + dyv * sy) / d, ai = (dyv * sx - dxv * sy) / d
  const tx = dst[0].x - (ar * src[0].x - ai * src[0].y), ty = dst[0].y - (ai * src[0].x + ar * src[0].y)
  return [ar, -ai, tx, ai, ar, ty, 0, 0, 1]
}
/** Abbildung Bildpunkt (px) → Platine (mm) und zurück; undefined, solange das Bild nicht ausgerichtet ist */
export function imageTransform(board: Board, im: ThermalImage): { toBoard: (p: Vec2) => Vec2; toImage: (p: Vec2) => Vec2 } | undefined {
  const c = boardCorners(board, im.side)
  const dst = im.pts.length === 4 ? c : im.pts.length === 2 ? [c[0], c[2]] : undefined
  if (!dst) return undefined
  const f = im.pts.length === 4 ? homography4 : similarity2
  const H = f(im.pts, dst), Hi = f(dst, im.pts)
  if (!H || !Hi) return undefined
  return { toBoard: p => applyH(H, p), toImage: p => applyH(Hi, p) }
}

// ---------------------------------------------------------------- Vergleich

export interface CompareRow {
  id: string
  label: string
  side: 'top' | 'bottom'
  measured: number
  ambient: number
  /** gerechnete Temperatur, auf die Umgebung der Messung umgerechnet (°C) */
  predicted?: number
  /** gemessen − gerechnet (K) */
  dev?: number
  /** dev in Prozent der gemessenen Erwärmung über die Umgebung */
  devPct?: number
  /** womit verglichen wurde */
  basis: string
  /** warum kein Vergleich möglich ist */
  why?: string
  warn?: string
}
export interface CompareResult {
  rows: CompareRow[]
  n: number
  rms: number; bias: number; maxAbs: number
  /** mittlere gemessene Erwärmung über die Umgebung (K) */
  meanRise: number
  verdict: { level: 'ok' | 'warn' | 'error' | 'none'; text: string }
}

const f1 = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })

/** Temperatur eines Felds am Punkt (mm); undefined außerhalb der Platine */
function fieldAt(r: ThermalResult, field: Float32Array, p: Vec2): number | undefined {
  const i = Math.floor((p.x - r.ox) / r.dx), j = Math.floor((p.y - r.oy) / r.dx)
  if (i < 0 || j < 0 || i >= r.nx || j >= r.ny) return undefined
  const c = j * r.nx + i
  if (r.inside[c]) return field[c]
  // Rand: nächste Zelle innen im Umkreis von zwei Zellen
  let best: number | undefined, bd = Infinity
  for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
    const ii = i + a, jj = j + b
    if (ii < 0 || jj < 0 || ii >= r.nx || jj >= r.ny || !r.inside[jj * r.nx + ii]) continue
    const d = a * a + b * b
    if (d < bd) { bd = d; best = field[jj * r.nx + ii] }
  }
  return best
}
/** Index des Bilds zur Zeit t (s) und Gewicht für lineare Interpolation; undefined = Endzustand */
function frameAt(r: ThermalResult, t: number): { k: number; w: number } | undefined {
  const tEnd = r.times[r.times.length - 1]
  if (!(t < tEnd)) return undefined
  let k = 0
  while (k + 1 < r.times.length && r.times[k + 1] <= t) k++
  const t0 = r.times[k], t1 = r.times[Math.min(k + 1, r.times.length - 1)]
  return { k, w: t1 > t0 ? (t - t0) / (t1 - t0) : 0 }
}
const lerpArr = (a: ArrayLike<number>, f: { k: number; w: number }) => a[f.k] + (a[Math.min(f.k + 1, a.length - 1)] - a[f.k]) * f.w

/** Gerechnete Temperatur für einen Messpunkt (Rechnung bei Umgebung simAmbient) */
export function predictPoint(board: Board, r: ThermalResult, p: ThermalPoint, simAmbient: number): { t?: number; basis: string; why?: string } {
  const fi = r.model === '2d' ? 0 : p.side === 'top' ? 0 : r.fields.length - 1
  const fr = p.minutes !== undefined ? frameAt(r, p.minutes * 60) : undefined
  const when = p.minutes === undefined ? 'eingeschwungen' : fr ? `nach ${f1(p.minutes, p.minutes < 10 ? 1 : 0)} min` : `nach ${f1(p.minutes, 0)} min (länger als die Rechnung – Endzustand)`
  const fieldT = (at: Vec2) => {
    if (!fr) return fieldAt(r, r.layerSteady[fi] ?? r.steady, at)
    const frames = r.layerFrames[fi] ?? r.frames
    const a = fieldAt(r, frames[fr.k], at), b = fieldAt(r, frames[Math.min(fr.k + 1, frames.length - 1)], at)
    return a === undefined || b === undefined ? undefined : a + (b - a) * fr.w
  }
  const shift = (t: number) => t + (p.ambient - simAmbient)
  const sideName = r.model === '2d' ? 'Platine' : p.side === 'top' ? 'Oberseite' : 'Unterseite'
  if (p.ref) {
    const f = board.footprints.find(x => x.ref === p.ref)
    if (!f) return { basis: '', why: `Bauteil ${p.ref} gibt es auf der Platine nicht` }
    const pr = r.parts.find(x => x.ref === p.ref)
    const own = (f.side === 'bottom' ? 'bottom' : 'top') === p.side
    if (pr && own && p.target !== 'board') {
      const tj = fr ? lerpArr(pr.junction, fr) : pr.steadyJunction
      return { t: shift(tj), basis: `Gehäuse ≈ Sperrschicht ${p.ref} (Gehäuse-Sperrschicht-Abstand vernachlässigt, geschätzt), ${when}` }
    }
    const t = fieldT(f.at)
    return t === undefined ? { basis: '', why: `${p.ref} liegt außerhalb des Rechengebiets` } : { t: shift(t), basis: `${sideName} unter ${p.ref}${pr ? '' : ' (ohne eigene Verlustleistung)'}, ${when}` }
  }
  const t = fieldT(p.at!)
  return t === undefined ? { basis: '', why: 'Punkt liegt außerhalb der Platine' } : { t: shift(t), basis: `${sideName} bei x ${f1(p.at!.x)} / y ${f1(p.at!.y)} mm, ${when}` }
}

export function pointLabel(p: ThermalPoint): string {
  return p.ref ? `${p.ref}${p.target === 'board' ? ' (Platine)' : ''}` : `Punkt ${f1(p.at!.x)} / ${f1(p.at!.y)}`
}

/** Messung gegen Rechnung; simAmbient = Umgebung, mit der gerechnet wurde */
export function compareMeasurements(board: Board, r: ThermalResult, points: ThermalPoint[], simAmbient: number): CompareResult {
  const rows: CompareRow[] = points.map(p => {
    const pr = predictPoint(board, r, p, simAmbient)
    const row: CompareRow = { id: p.id, label: pointLabel(p), side: p.side, measured: p.t, ambient: p.ambient, basis: pr.basis, why: pr.why, warn: surfaceHint(p) }
    if (pr.t !== undefined) {
      row.predicted = pr.t; row.dev = p.t - pr.t
      const rise = p.t - p.ambient
      if (rise >= 1) row.devPct = row.dev / rise * 100
    }
    return row
  })
  const ok = rows.filter(x => x.dev !== undefined)
  const n = ok.length
  const rms = n ? Math.sqrt(ok.reduce((s, x) => s + x.dev! ** 2, 0) / n) : NaN
  const bias = n ? ok.reduce((s, x) => s + x.dev!, 0) / n : NaN
  const maxAbs = n ? Math.max(...ok.map(x => Math.abs(x.dev!))) : NaN
  const meanRise = n ? ok.reduce((s, x) => s + (x.measured - x.ambient), 0) / n : NaN
  return { rows, n, rms, bias, maxAbs, meanRise, verdict: verdictOf(n, rms, bias, meanRise) }
}

/** Gesamtbewertung – Schwellen sind Richtwerte (geschätzt), keine Norm */
function verdictOf(n: number, rms: number, bias: number, rise: number): CompareResult['verdict'] {
  if (!n) return { level: 'none', text: 'Noch keine vergleichbaren Messpunkte.' }
  const rel = rise > 1 ? rms / rise : Infinity
  const dir = Math.abs(bias) < 0.5 * rms ? 'ohne klare Richtung' : bias > 0 ? 'die Rechnung liegt im Mittel zu niedrig (zu optimistisch)' : 'die Rechnung liegt im Mittel zu hoch (zu vorsichtig)'
  const head = `${n} Messpunkt${n === 1 ? '' : 'e'}: mittlere Abweichung (RMS) ${f1(rms)} K${rise > 1 ? ` = ${f1(rel * 100, 0)} % der Erwärmung` : ''}, ${dir}.`
  if (rms <= 3 || rel <= 0.1) return { level: 'ok', text: `${head} Rechnung und Messung passen gut zusammen (Richtwert: bis 3 K oder 10 %, geschätzt).` }
  if (rms <= 8 || rel <= 0.25) return { level: 'warn', text: `${head} Brauchbar, aber merklich daneben (Richtwert: bis 8 K oder 25 %, geschätzt) – Leistungen, Umgebung und Messort prüfen, ggf. kalibrieren.` }
  return { level: 'error', text: `${head} Deutliche Abweichung – zuerst die eingetragenen Verlustleistungen, die Betriebsbedingung und den Emissionsgrad prüfen; erst dann kalibrieren.` }
}

// ---------------------------------------------------------------- Kalibrierung

export interface CalibResult {
  params: CalibParams
  start: CalibParams
  before: CompareResult
  after: CompareResult
  /** Größen ohne messbaren Einfluss auf die Messpunkte – bleiben beim Ausgangswert */
  fixed: CalibKey[]
  /** Größen, die an eine Grenze gestoßen sind */
  atBound: CalibKey[]
  iterations: number
  sims: number
  note: string
}

const KEYS: CalibKey[] = ['kz', 'tht', 'conv']
const clampLog = (k: CalibKey, x: number) => Math.min(Math.log(CALIB_BOUNDS[k][1]), Math.max(Math.log(CALIB_BOUNDS[k][0]), x))

/**
 * Kleinste Quadrate über die Messpunkte: Residuen gemessen − gerechnet (K), Parameter logarithmisch, Ableitungen durch
 * Differenzen. Ein schwacher Zug zum Standard (1 K je Faktor e) hält Größen fest, die die Messpunkte kaum bestimmen.
 * sim rechnet die Wärme mit den gegebenen Parametern (Aufrufer setzt sie mit withCalib in die Einstellungen).
 */
export function calibrate(board: Board, points: ThermalPoint[], simAmbient: number, sim: (p: CalibParams) => ThermalResult,
  o: { start?: CalibParams; maxIter?: number; onProgress?: (f: number) => void } = {}): CalibResult {
  const start = o.start ?? { ...CALIB_DEFAULT }
  const maxIter = o.maxIter ?? 6
  let sims = 0
  const evalAt = (p: CalibParams) => { sims++; return compareMeasurements(board, sim(p), points, simAmbient) }
  const resid = (c: CompareResult) => c.rows.filter(r => r.dev !== undefined).map(r => r.dev!)
  const toP = (x: number[]): CalibParams => ({ kz: Math.exp(x[0]), tht: Math.exp(x[1]), conv: Math.exp(x[2]) })
  const x0 = KEYS.map(k => Math.log(CALIB_DEFAULT[k]))
  let x = KEYS.map(k => clampLog(k, Math.log(start[k])))
  const before = evalAt(toP(x))
  if (before.n === 0) return { params: toP(x), start, before, after: before, fixed: [...KEYS], atBound: [], iterations: 0, sims, note: 'Keine vergleichbaren Messpunkte – nichts zu kalibrieren.' }
  const PRIOR = 1
  const cost = (r: number[], xx: number[]) => r.reduce((s, v) => s + v * v, 0) + PRIOR * xx.reduce((s, v, i) => s + (v - x0[i]) ** 2, 0)
  let cur = before, r = resid(cur), c0 = cost(r, x)
  let lambda = 1e-2, it = 0
  const fixed = new Set<CalibKey>()
  const h = 0.12
  for (; it < maxIter; it++) {
    // Jacobi-Matrix (Ableitung der Residuen nach log-Parameter)
    const J: number[][] = r.map(() => [0, 0, 0])
    for (let k = 0; k < 3; k++) {
      if (fixed.has(KEYS[k])) continue
      const xs = [...x]; xs[k] += h
      const rk = resid(evalAt(toP(xs)))
      if (rk.length !== r.length) { fixed.add(KEYS[k]); continue }
      let mx = 0
      for (let i = 0; i < r.length; i++) { J[i][k] = (rk[i] - r[i]) / h; mx = Math.max(mx, Math.abs(J[i][k])) }
      if (mx < 0.02) fixed.add(KEYS[k]) // < 0,02 K je Faktor e: hat keinen Einfluss
    }
    o.onProgress?.((it + 1) / (maxIter + 1))
    const act = [0, 1, 2].filter(k => !fixed.has(KEYS[k]))
    if (!act.length) break
    let improved = false
    for (let tries = 0; tries < 6 && !improved; tries++) {
      // (JᵀJ + PRIOR·I + λ·diag) δ = −(Jᵀr + PRIOR·(x − x0)); r = gemessen − gerechnet, Ableitung der Residuen = J
      const A = act.map(a => act.map(b => { let s = 0; for (let i = 0; i < r.length; i++) s += J[i][a] * J[i][b]; return s + (a === b ? PRIOR : 0) }))
      act.forEach((_, i) => { A[i][i] *= 1 + lambda })
      const g = act.map(a => { let s = 0; for (let i = 0; i < r.length; i++) s += J[i][a] * r[i]; return -(s + PRIOR * (x[a] - x0[a])) })
      const d = solve(A, g)
      if (!d) break
      const xn = [...x]; act.forEach((a, i) => { xn[a] = clampLog(KEYS[a], x[a] + Math.max(-1.2, Math.min(1.2, d[i]))) })
      const cn = evalAt(toP(xn)), rn = resid(cn)
      if (rn.length === r.length && cost(rn, xn) < c0 - 1e-6) { x = xn; cur = cn; r = rn; c0 = cost(rn, xn); lambda = Math.max(1e-4, lambda / 3); improved = true }
      else lambda *= 4
    }
    if (!improved) break
    if (Math.sqrt(r.reduce((s, v) => s + v * v, 0) / r.length) < 0.05) { it++; break }
  }
  const params = toP(x)
  const atBound = KEYS.filter(k => !fixed.has(k) && (Math.abs(Math.log(params[k]) - Math.log(CALIB_BOUNDS[k][0])) < 1e-6 || Math.abs(Math.log(params[k]) - Math.log(CALIB_BOUNDS[k][1])) < 1e-6))
  const few = before.n < 3 ? ` Mit ${before.n} Messpunkt${before.n === 1 ? '' : 'en'} sind drei Größen nicht eindeutig bestimmbar – der Vorschlag bleibt nahe am Standard.` : ''
  return { params, start, before, after: cur, fixed: [...fixed], atBound, iterations: it, sims, note: `Vorschlag aus ${before.n} Messpunkt${before.n === 1 ? '' : 'en'} (kleinste Quadrate, ${sims} Rechnungen).${few} Gilt für diese Platine und diesen Aufbau – nicht für andere Projekte übertragen.` }
}
