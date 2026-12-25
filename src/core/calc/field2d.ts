// Feldrechnung im Leitungsquerschnitt (zweidimensional, quasistatisch): Wellenwiderstand, wirksame Dielektrizitätszahl,
// Kapazität und Induktivität je Länge für Bahn und Bahnpaar, außen (Mikrostreifen) und innen (Streifenleiter), mit
// seitlicher Masse, trapezförmigem Kupfer, Lötstopplack und verschiedenen Dielektrika. Alle Maße in mm.
//
// Verfahren: Laplace-Gleichung ∇·(ε∇φ) = 0 mit bilinearen finiten Elementen auf einem Gitter, das zu den Kupferkanten
// hin feiner wird. Jeder Fall wird zweimal gerechnet:
//  – mit dem Potential φ (Prinzip von Dirichlet): die Feldenergie ist immer zu groß → obere Schranke für C
//  – mit der Flussfunktion ψ, D = rot ψ (Prinzip von Thomson): Energie bei festem Fluss zu groß → untere Schranke für C
// Der wahre Wert des gerechneten Querschnitts liegt also sicher dazwischen; das Mittel ist der Rechenwert, die halbe
// Spanne die Rechenunsicherheit. (Schranken: z. B. Collin, „Field Theory of Guided Waves", 2. Aufl., Kap. 4.)
// Induktivität aus der Kapazität ohne Dielektrikum: L = μ0·ε0/C0. Das gilt für hohe Frequenzen, bei denen der Strom nur an
// der Kupferoberfläche fließt.

export const EPS0 = 8.8541878128e-12
export const C_LIGHT = 299792458

export interface Diel2D { h: number; er: number }
/** Querschnitt. Die Bahn liegt mit ihrer breiten Seite (Breite w) auf der ersten Schicht von `below`. */
export interface Section2D {
  /** Breite unten (so gezeichnet) und oben (durch das Ätzen schmaler); ohne wTop rechteckig */
  w: number; wTop?: number
  /** Kupferdicke; 0 = unendlich dünn */
  t: number
  /** Paar: freier Spalt zwischen den Bahnen, unten gemessen */
  s?: number
  /** Schichten von der Bahn weg bis zur unteren Fläche */
  below: Diel2D[]
  /** Schichten von der Bahnoberseite weg bis zur oberen Fläche; die erste füllt auch neben dem Kupfer. Fehlt = Luft, offen */
  above?: Diel2D[]
  /** Lötstopplack (nur ohne above): c1 neben, c2 auf dem Kupfer */
  mask?: { c1: number; c2: number; er: number }
  /** Masse seitlich auf derselben Lage im Abstand g, unten gemessen, mit der Fläche verbunden */
  coplanar?: number
}
/** Eine Welle auf der Leitung (beim Paar: je Bahn im Gegentakt bzw. Gleichtakt) */
export interface Mode2D {
  /** Wellenwiderstand in Ω mit sicheren Schranken der Rechnung */
  z: number; zLo: number; zHi: number
  eeff: number
  /** Kapazität in F/m, Induktivität in H/m */
  c: number; l: number
  /** Laufzeit in ps je mm */
  delay: number
}
export interface Pair2D {
  odd: Mode2D; even: Mode2D
  /** differentiell = 2·Z(Gegentakt), Gleichtakt = Z(Gleichtakt)/2 */
  zDiff: number; zCommon: number
}

// ---------- Kern: Energie auf einem verzerrten Rechteckgitter ----------

/** Gitter aus nx × ny Knoten (Index i·ny + j). k = Materialwert je Zelle ((nx−1)·(ny−1), Index i·(ny−1) + j), 0 = Leiter. */
export interface Grid2D { nx: number; ny: number; x: Float64Array; y: Float64Array; k: Float64Array }

/**
 * Kleinste Feldenergie ∫k·|∇u|² dA. fix = vorgegebene Knotenwerte (NaN = frei). cut = Sprung um 1 entlang der Spalte i,
 * Zeilen 0 … j: die Zellen rechts davon sehen dort u + 1.
 */
export function minEnergy(g: Grid2D, fix: Float64Array, cut?: { i: number; j: number }): number {
  const { nx, ny, x, y, k } = g, n = nx * ny, bw = ny + 1, W = bw + 1, my = ny - 1
  const A = new Float64Array(n * W), rhs = new Float64Array(n)
  const G = 1 / Math.sqrt(3), P = [-G, G]
  const id = [0, 0, 0, 0], jump = [0, 0, 0, 0], ke = new Float64Array(16), dx = [0, 0, 0, 0], dy = [0, 0, 0, 0]
  let E0 = 0
  // Steifigkeit einer Zelle: Knoten 0 (i,j), 1 (i+1,j), 2 (i+1,j+1), 3 (i,j+1), 2×2 Gaußpunkte
  const cell = (i: number, j: number): boolean => {
    const kc = k[i * my + j]
    if (!(kc > 0)) return false
    id[0] = i * ny + j; id[1] = id[0] + ny; id[2] = id[1] + 1; id[3] = id[0] + 1
    const c = cut && i === cut.i && j < cut.j ? 1 : 0
    jump[0] = c; jump[3] = c
    ke.fill(0)
    const [x0, x1, x2, x3] = [x[id[0]], x[id[1]], x[id[2]], x[id[3]]], [y0, y1, y2, y3] = [y[id[0]], y[id[1]], y[id[2]], y[id[3]]]
    for (const a of P) for (const b of P) {
      const m = 1 - a, p = 1 + a, q = 1 - b, r = 1 + b
      const xa = (-q * x0 + q * x1 + r * x2 - r * x3) / 4, ya = (-q * y0 + q * y1 + r * y2 - r * y3) / 4
      const xb = (-m * x0 - p * x1 + p * x2 + m * x3) / 4, yb = (-m * y0 - p * y1 + p * y2 + m * y3) / 4
      const det = xa * yb - xb * ya
      const na = [-q, q, r, -r], nb = [-m, -p, p, m]
      for (let s = 0; s < 4; s++) { dx[s] = (na[s] * yb - nb[s] * ya) / 4 / det; dy[s] = (nb[s] * xa - na[s] * xb) / 4 / det }
      for (let s = 0; s < 4; s++) for (let u = 0; u < 4; u++) ke[s * 4 + u] += kc * det * (dx[s] * dx[u] + dy[s] * dy[u])
    }
    return true
  }
  const free = (p: number) => fix[p] !== fix[p]
  for (let i = 0; i < nx - 1; i++) for (let j = 0; j < my; j++) {
    if (!cell(i, j)) continue
    for (let s = 0; s < 4; s++) {
      const ps = id[s]
      if (!free(ps)) continue
      for (let u = 0; u < 4; u++) {
        const pu = id[u], v = ke[s * 4 + u]
        if (jump[u]) rhs[ps] -= v
        if (!free(pu)) rhs[ps] -= v * fix[pu]
        else if (pu <= ps) A[ps * W + pu - ps + bw] += v
      }
    }
  }
  // Bandmatrix L·Lᵀ, zeilenweise
  for (let p = 0; p < n; p++) {
    const rp = p * W + bw - p
    if (A[rp + p] === 0) A[rp + p] = 1 // vorgegebene Knoten und Leiterinneres
    let first = Math.max(0, p - bw)
    while (first < p && A[rp + first] === 0) first++
    let sr = rhs[p]
    for (let q = first; q < p; q++) {
      const rq = q * W + bw - q
      let v = A[rp + q]
      for (let r = Math.max(first, q - bw); r < q; r++) v -= A[rp + r] * A[rq + r]
      v /= A[rq + q]
      A[rp + q] = v; sr -= v * rhs[q]
    }
    let d = A[rp + p]
    for (let r = first; r < p; r++) d -= A[rp + r] * A[rp + r]
    if (!(d > 0)) throw new Error('Feldrechnung: Gitter entartet')
    d = Math.sqrt(d); A[rp + p] = d; rhs[p] = sr / d
  }
  for (let p = n - 1; p >= 0; p--) {
    const rp = p * W + bw - p
    const v = rhs[p] = rhs[p] / A[rp + p]
    for (let r = Math.max(0, p - bw); r < p; r++) rhs[r] -= A[rp + r] * v
  }
  for (let p = 0; p < n; p++) if (!free(p)) rhs[p] = fix[p]
  for (let i = 0; i < nx - 1; i++) for (let j = 0; j < my; j++) {
    if (!cell(i, j)) continue
    for (let s = 0; s < 4; s++) { const us = rhs[id[s]] + jump[s]; for (let u = 0; u < 4; u++) E0 += us * ke[s * 4 + u] * (rhs[id[u]] + jump[u]) }
  }
  return E0
}

// ---------- Gitter für den Querschnitt ----------

/** Teilpunkte zwischen den Marken: Zellgröße d0 an den Kanten (sing), nach außen mit dem Faktor 1 + gr wachsend; jede Zelle wird noch `half`-mal halbiert. */
function points(marks: number[], sing: number[], d0: number, gr: number, half: number): { p: number[]; at: number[] } {
  const size = (v: number) => { let m = Infinity; for (const s of sing) m = Math.min(m, Math.abs(v - s)); return d0 + gr * m }
  let p = [marks[0]]
  for (let k = 1; k < marks.length; k++) {
    const a = marks[k - 1], b = marks[k], step = [0]
    // Schritte so lang wie die örtliche Zellgröße, danach auf die Strecke gestreckt
    for (let v = a; v < b && step.length < 400;) { const d = size(v + size(v) / 2); v += d; step.push(v - a) }
    // letzte Zelle weglassen, wenn sie überwiegend hinter der Marke liegt
    const L = b - a
    if (step.length > 2 && step[step.length - 1] - L > L - step[step.length - 2]) step.pop()
    const f = L / step[step.length - 1]
    for (let i = 1; i < step.length; i++) p.push(i === step.length - 1 ? b : a + step[i] * f)
  }
  for (let h = 0; h < half; h++) {
    const q = [p[0]]
    for (let i = 1; i < p.length; i++) { const r = Math.sqrt(size(p[i - 1]) / size(p[i])); q.push(p[i - 1] + (p[i] - p[i - 1]) * r / (1 + r), p[i]) }
    p = q
  }
  return { p, at: marks.map(m => p.indexOf(m)) }
}

interface Mesh { g: Grid2D; air: Float64Array; jb: number; jt: number; i0: number; i1: number; ig: number }

/** Gitter der rechten Hälfte (Symmetrieachse x = 0). d0/gr = Feinheit, half = zusätzliche Halbierungen. */
function mesh(s: Section2D, gr: number, half: number): Mesh {
  const hb = s.below.reduce((a, d) => a + d.h, 0), ha = s.above?.reduce((a, d) => a + d.h, 0) ?? Infinity
  const pair = s.s !== undefined, g = s.coplanar
  const small = Math.min(s.w, hb, ha, s.s ?? Infinity, g ?? Infinity)
  const t = Math.max(s.t, small * 1e-5) // unendlich dünn: 1/100000 des kleinsten Maßes, Einfluss unter 0,01 %
  // oben schmaler; bei sehr schmalen Bahnen höchstens auf 30 % (dreieckiger Rest)
  const cutBack = s.t > 0 ? Math.min(Math.max(0, (s.w - (s.wTop ?? s.w)) / 2), 0.35 * s.w) : 0
  const x0 = pair ? s.s! / 2 : 0, x1 = x0 + s.w, xe = pair ? x1 : s.w / 2
  const m = s.above ? undefined : s.mask
  const span = pair ? 2 * x1 : s.w
  // Rand: zwischen zwei Flächen klingt das Feld mit e^(−πx/b) ab; offen als Leitungspaar mit Bild ∼ 1/r²
  const R = s.above ? 4 * (hb + ha + t) : 60 * (hb + t) + 12 * span
  const d0 = s.t > 0 && s.t > 0.02 * small ? 0.06 * Math.min(small, s.t) : 0.002 * small
  // Marken in x an der Unterseite (B) und an der Oberseite (T) des Kupfers
  const B: number[] = [0], T: number[] = [0]
  const add = (b: number, tt: number) => { B.push(b); T.push(tt) }
  if (pair) { add(x0, x0 + cutBack); add((x0 + x1) / 2, (x0 + x1) / 2); add(x1, x1 - cutBack) } else add(xe, xe - cutBack)
  const kEdge = B.length - 1
  // Lack an der Flanke: so dick wie auf der Bahn (nur, wo der Spalt es zulässt)
  const side = m ? m.c2 : 0
  let kMask = -1, kIn = -1
  if (m && pair && side < 0.45 * s.s!) { B.splice(1, 0, x0 - side); T.splice(1, 0, x0 + cutBack - side); kIn = 1 }
  const e = kEdge + (kIn > 0 ? 1 : 0)
  if (m && !(g !== undefined && side > 0.45 * g)) { add(xe + side, xe - cutBack + side); kMask = B.length - 1 }
  let kg = -1
  if (g !== undefined) {
    if (m && kMask >= 0) add(xe + g - side, xe + g + cutBack - side)
    add(xe + g, xe + g + cutBack); kg = B.length - 1
  }
  add(xe + (g ?? 0) + R, xe + (g ?? 0) + R)
  const sx = [...(pair ? [x0] : []), xe, ...(g !== undefined ? [xe + g] : [])]
  const px = points(B, sx, d0, gr, half)
  // Marken in y
  const base = hb, top = hb + t
  const Y = new Set<number>([0, base, top])
  let y = base
  for (const d of s.below) { y -= d.h; if (y > 1e-9 * hb) Y.add(y) }
  y = top
  if (s.above) { for (const d of s.above) { y += d.h; Y.add(y) } } else { if (m) { Y.add(base + m.c1); Y.add(top + m.c2) } Y.add(top + R) }
  const ym = [...Y].sort((a, b) => a - b).filter((v, i, a) => i === 0 || v - a[i - 1] > 1e-9 * hb || v === top)
  const py = points(ym, [base, top], d0, gr, half)
  const nx = px.p.length, ny = py.p.length
  const X = new Float64Array(nx * ny), Yy = new Float64Array(nx * ny), K = new Float64Array((nx - 1) * (ny - 1)), air = new Float64Array(K.length)
  const xt = px.p.map((v, i) => { let k = 1; while (k < B.length - 1 && i > px.at[k]) k++; return T[k - 1] + (v - B[k - 1]) / (B[k] - B[k - 1]) * (T[k] - T[k - 1]) })
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const f = Math.min(1, Math.max(0, (py.p[j] - base) / t))
    X[i * ny + j] = px.p[i] + f * (xt[i] - px.p[i]); Yy[i * ny + j] = py.p[j]
  }
  const jb = py.p.indexOf(base), jt = py.p.indexOf(top)
  const i0 = pair ? px.at[kIn > 0 ? 2 : 1] : 0, i1 = px.at[e], ig = kg > 0 ? px.at[kg] : -1
  // Material je Zelle
  const erBelow = (yc: number) => { let v = base; for (const d of s.below) { v -= d.h; if (yc > v) return d.er } return s.below[s.below.length - 1].er }
  const erAbove = (yc: number) => { let v = top; for (const d of s.above!) { v += d.h; if (yc < v) return d.er } return s.above![s.above!.length - 1].er }
  const inMask = (i: number) => (i >= (kIn > 0 ? px.at[kIn] : i0) || (pair && kIn < 0)) && (kMask < 0 || i < px.at[kMask]) || (ig >= 0 && i >= (kMask >= 0 ? px.at[kg - 1] : 0))
  for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) {
    const c = i * (ny - 1) + j, yc = (py.p[j] + py.p[j + 1]) / 2
    if (j >= jb && j < jt && ((i >= i0 && i < i1) || (ig >= 0 && i >= ig))) continue // Kupfer
    air[c] = 1
    K[c] = yc < base ? erBelow(yc) : s.above ? erAbove(yc) : m && (yc < base + m.c1 || (yc < top + m.c2 && inMask(i))) ? m.er : 1
  }
  return { g: { nx, ny, x: X, y: Yy, k: K }, air, jb, jt, i0, i1, ig }
}

type Kind = 'single' | 'odd' | 'even'
/** Schranken der Kapazität (in Einheiten von ε0, ganze Leitung bzw. je Bahn) */
function capacity(m: Mesh, kind: Kind, air: boolean): [number, number] {
  const { nx, ny } = m.g, k = air ? m.air : m.g.k
  const f = new Float64Array(nx * ny).fill(NaN), gnd = (i: number, j: number) => { f[i * ny + j] = 0 }
  // Potential: Bahn 1, Flächen, Rand und seitliche Masse 0
  for (let i = 0; i < nx; i++) { gnd(i, 0); gnd(i, ny - 1) }
  for (let j = 0; j < ny; j++) { gnd(nx - 1, j); if (kind === 'odd') gnd(0, j) }
  for (let j = m.jb; j <= m.jt; j++) { for (let i = m.i0; i <= m.i1; i++) f[i * ny + j] = 1; if (m.ig >= 0) for (let i = m.ig; i < nx; i++) gnd(i, j) }
  const hi = minEnergy({ ...m.g, k }, f)
  // Flussfunktion: Material 1/ε, Leiter frei; auf der Symmetrieachse (keine Feldlinie quert) fester Wert
  const inv = k.map(v => v > 0 ? 1 / v : 0)
  f.fill(NaN)
  let cut: { i: number; j: number } | undefined
  if (kind === 'single') { for (let j = 0; j <= m.jb; j++) f[j] = 0; for (let j = m.jt; j < ny; j++) f[j] = 1 }
  else {
    if (kind === 'even') for (let j = 0; j < ny; j++) f[j] = 0
    else f[0] = 0
    cut = { i: (m.i0 + m.i1) >> 1, j: m.jb }
  }
  const lo = 1 / minEnergy({ ...m.g, k: inv }, f, cut)
  return kind === 'single' ? [2 * lo, 2 * hi] : [lo, hi]
}

/** 'schnell' für die Suche (etwa 0,3 %), 'fein' für das Ergebnis (zwei Gitter, etwa 0,02 %). */
export type Quality = 'schnell' | 'fein'
/** Wachstum der Zellen von einer zur nächsten */
const GROW = 0.7

function modes(s: Section2D, kinds: Kind[], q: Quality): Mode2D[] {
  const pos = (v: number | undefined) => v === undefined || (v > 0 && Number.isFinite(v))
  if (!pos(s.w) || !(s.t >= 0 && Number.isFinite(s.t)) || !pos(s.s) || !pos(s.coplanar) || !s.below.length || s.above?.length === 0 || ![...s.below, ...(s.above ?? [])].every(d => pos(d.h) && d.er >= 1 && Number.isFinite(d.er)) || (s.mask && !(pos(s.mask.c1) && pos(s.mask.c2) && s.mask.er >= 1))) throw new Error('Feldrechnung: Maße müssen größer als 0 sein, εr mindestens 1.')
  const m = mesh(s, GROW, 0), m2 = q === 'fein' ? mesh(s, GROW, 1) : undefined
  // Mittel der Schranken; mit zwei Gittern (Zellen halbiert) nach Richardson verbessert, der Fehler fällt mit dem Quadrat der Zellgröße
  const cap = (kind: Kind, air: boolean) => {
    const [l, h] = capacity(m, kind, air)
    if (!m2) return { v: (l + h) / 2, l, h }
    const [l2, h2] = capacity(m2, kind, air), f = (l2 + h2) / 2
    return { v: Math.min(h2, Math.max(l2, f + (f - (l + h) / 2) / 3)), l: l2, h: h2 }
  }
  return kinds.map(kind => {
    const c = cap(kind, false), a = cap(kind, true), z = (x: number, y: number) => 1 / (C_LIGHT * EPS0 * Math.sqrt(x * y))
    return { z: z(c.v, a.v), zLo: z(c.h, a.h), zHi: z(c.l, a.l), eeff: c.v / a.v, c: c.v * EPS0, l: 1 / (C_LIGHT * C_LIGHT * EPS0 * a.v), delay: Math.sqrt(c.v / a.v) / C_LIGHT * 1e9 }
  })
}

/** Einzelne Bahn. */
export const line2d = (s: Section2D, q: Quality = 'fein'): Mode2D => modes({ ...s, s: undefined }, ['single'], q)[0]

/** Bahnpaar (s.s = Spalt): Gegentakt und Gleichtakt. */
export function pair2d(s: Section2D, q: Quality = 'fein'): Pair2D {
  if (s.s === undefined) throw new Error('Feldrechnung: Für ein Paar fehlt der Spalt.')
  const [odd, even] = modes(s, ['odd', 'even'], q)
  return { odd, even, zDiff: 2 * odd.z, zCommon: even.z / 2 }
}
/** Nur der Gegentakt (für die Suche nach der Breite). */
export const odd2d = (s: Section2D, q: Quality = 'fein'): Mode2D => modes(s, ['odd'], q)[0]
