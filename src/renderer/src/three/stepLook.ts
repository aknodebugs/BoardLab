// Farben der echten 3D-Modelle (STEP). Der STEP-Leser liefert Farben als lineare Lichtwerte, gezeichnet wird mit sRGB – ohne
// Umrechnung wirkten alle Modelle zu dunkel und zu bunt. Viele Modelle haben gar keine Farben (alles weiß oder die Vorgabe des
// CAD-Programms): Dann bekommen Körper und Anschlüsse die üblichen Farben der erkannten Bauform.
import { bodyColor } from '@core/partBody'
import type { PkgInfo } from '@core/packages'

export type RGB = [number, number, number]
export interface StepMeshData { position: Float32Array; normal?: Float32Array; index: Uint32Array; color: RGB; groups: { start: number; count: number; color: RGB }[] }
/** Aussehen einer Fläche: Farbe in sRGB (0…1), Metallanteil, Rauheit */
export interface Look { rgb: RGB; metal: number; rough: number }
/** Aussehen eines Netzes: je Abschnitt des Index (start/count in Ecken) ein Eintrag aus looks; index ist gesetzt, wenn umsortiert wurde */
export interface MeshLook { looks: Look[]; groups: { start: number; count: number; look: number }[]; index?: Uint32Array }

export const toSrgb = (v: number) => v <= 0.0031308 ? Math.max(0, v * 12.92) : Math.min(1, 1.055 * Math.pow(v, 1 / 2.4) - 0.055)
const conv = (c: RGB): RGB => [toSrgb(c[0]), toSrgb(c[1]), toSrgb(c[2])]

export const TIN: Look = { rgb: [0.81, 0.815, 0.82], metal: 1, rough: 0.3 }
const plastic = (rgb: RGB): Look => ({ rgb, metal: 0, rough: Math.max(...rgb) < 0.25 ? 0.58 : 0.5 })
const CERAMIC: RGB = [0.92, 0.91, 0.88], BLACK: RGB = [0.09, 0.09, 0.1]

/** Was eine Farbangabe wert ist: keine (Vorgabe des Lesers oder des CAD-Programms), reines Weiß oder eine echte Farbe */
export function colorClass(c: RGB): 'none' | 'white' | 'real' {
  // 0,6/0,6/0,62 setzt der Leser ein, wenn die Datei keine Farbe nennt; 0,59/0,64/0,85 (blasses Blau) ist eine CAD-Vorgabe
  if (Math.abs(c[0] - 0.6) < 1e-6 && Math.abs(c[1] - 0.6) < 1e-6 && Math.abs(c[2] - 0.62) < 1e-6) return 'none'
  if (Math.abs(c[0] - 0.592) < 0.012 && Math.abs(c[1] - 0.639) < 0.012 && Math.abs(c[2] - 0.855) < 0.012) return 'none'
  return Math.min(c[0], c[1], c[2]) > 0.985 ? 'white' : 'real'
}

/** Echte Farbe → Aussehen; helle neutrale Grautöne sind Blech oder Zinn, warme helle Töne Goldkontakte. */
export function lookOf(c: RGB): Look {
  const rgb = conv(c), [r, g, b] = rgb, mx = Math.max(r, g, b), mn = Math.min(r, g, b)
  if (r > 0.75 && g / r > 0.72 && g / r < 0.94 && b / r > 0.38 && b / r < 0.76 && r - b > 0.2) return { rgb, metal: 1, rough: 0.28 }
  // CAD-Programme geben Blech oft einen Blaustich – Zinn und Nickel sind fast neutral
  if (mx - mn < 0.07 && mx > 0.6 && mx < 0.93) { const m = (r + g + b) / 3, q = (v: number) => (m + (v - m) * 0.35) * 0.96; return { rgb: [q(r), q(g), q(b)], metal: 1, rough: 0.3 } }
  return plastic(rgb)
}

interface Info { lo: RGB; hi: RGB; vol: number; h: number }
const dot = (a: RGB, b: RGB) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const CHIP = new Set(['chipR', 'chipC', 'chipL', 'chipF', 'chipLED'])

/**
 * Aussehen aller Netze eines Modells. pk = erkannte Bauform des Bauteils, up = Richtung „von der Platine weg" im Modell
 * (Modelle liegen je nach Quelle anders).
 */
export function stepLooks(meshes: StepMeshData[], pk?: PkgInfo, up: RGB = [0, 0, 1]): MeshLook[] {
  // Welche Farben decken wirklich Dreiecke ab?
  const covered = meshes.map(m => m.groups.reduce((s, g) => s + g.count, 0))
  let real = false
  meshes.forEach((m, i) => { if (covered[i] < m.index.length && colorClass(m.color) === 'real') real = true; for (const g of m.groups) if (colorClass(g.color) === 'real') real = true })
  if (real) return meshes.map(m => {
    const looks: Look[] = [], ids = new Map<string, number>()
    const id = (c: RGB) => { const k = c.map(v => v.toFixed(3)).join(','); let n = ids.get(k); if (n === undefined) { const cls = colorClass(c); n = looks.length; looks.push(cls === 'none' ? TIN : cls === 'white' ? plastic([0.95, 0.95, 0.94]) : lookOf(c)); ids.set(k, n) } return n }
    const groups: MeshLook['groups'] = []
    let at = 0
    for (const g of [...m.groups].sort((a, b) => a.start - b.start)) {
      if (g.start > at) groups.push({ start: at, count: g.start - at, look: id(m.color) })
      const n = id(g.color), last = groups[groups.length - 1]
      if (last && last.look === n && last.start + last.count === g.start) last.count += g.count; else groups.push({ start: g.start, count: g.count, look: n })
      at = Math.max(at, g.start + g.count)
    }
    if (at < m.index.length) groups.push({ start: at, count: m.index.length - at, look: id(m.color) })
    return { looks, groups }
  })
  return tint(meshes, pk, up)
}

/** Modell ganz ohne Farben: größtes Netz = Körper, die übrigen = Anschlüsse; ein einzelnes Netz wird nach Lage aufgeteilt. */
function tint(meshes: StepMeshData[], pk: PkgInfo | undefined, up: RGB): MeshLook[] {
  const info = meshes.map((m): Info => {
    const lo: RGB = [Infinity, Infinity, Infinity], hi: RGB = [-Infinity, -Infinity, -Infinity]
    let h0 = Infinity, h1 = -Infinity
    for (let i = 0; i < m.position.length; i += 3) { for (let a = 0; a < 3; a++) { const v = m.position[i + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v } const h = dot([m.position[i], m.position[i + 1], m.position[i + 2]], up); if (h < h0) h0 = h; if (h > h1) h1 = h }
    return { lo, hi, vol: Math.max(0, hi[0] - lo[0]) * Math.max(0, hi[1] - lo[1]) * Math.max(0, hi[2] - lo[2]), h: h1 - h0 }
  })
  let body = 0
  info.forEach((x, i) => { if (x.vol > info[body].vol) body = i })
  const kind = pk?.kind ?? 'none', chip = CHIP.has(kind)
  const main: Look = !pk || kind === 'none' ? plastic([0.55, 0.55, 0.56]) : kind === 'chipR' ? plastic(CERAMIC) : { ...plastic(bodyColor(pk)), ...(Math.min(...bodyColor(pk)) > 0.7 && Math.max(...bodyColor(pk)) - Math.min(...bodyColor(pk)) < 0.05 ? { metal: 1, rough: 0.34 } : {}) }
  const ink = plastic(Math.max(...main.rgb) < 0.45 || kind === 'chipR' ? [0.92, 0.92, 0.9] : BLACK)
  return meshes.map((m, i) => {
    const all: MeshLook = { looks: [main], groups: [{ start: 0, count: m.index.length, look: 0 }] }
    if (i !== body) {
      // hauchdünne oder winzige Netze sind Beschriftung, alles andere Anschluss
      const mark = info[i].h < 0.02 || info[i].vol < info[body].vol * 2e-5
      return { ...all, looks: [mark ? ink : TIN] }
    }
    const single = meshes.length === 1, cap = (x: number, b: Frame) => single && Math.abs(x) > b.L / 2 - Math.min(0.24 * b.L, 0.55)
    // Widerstand und Sicherung: Keramik mit dunkler (grüner) Glasur obenauf
    if (kind === 'chipR' || kind === 'chipF') return split(m, up, (x, _y, h, nz, b) => cap(x, b) ? 2 : h > b.h1 - 0.04 * (b.h1 - b.h0) - 0.005 && nz > 0.8 ? 1 : 0, [main, plastic(kind === 'chipF' ? [0.18, 0.42, 0.29] : BLACK), TIN])
    if (!single) return all
    if (chip) return split(m, up, (x, _y, _h, _n, b) => cap(x, b) ? 1 : 0, [main, TIN])
    if (kind === 'none' || kind === 'connector' || kind === 'terminal' || kind === 'mech') return all
    // Gehäuse mit Beinchen in einem Stück: Was seitlich über die Oberseite des Körpers hinausragt, ist Metall
    return split(m, up, (x, y, _h, _n, b) => Math.abs(x - b.tx) > b.tl / 2 + b.tol || Math.abs(y - b.ty) > b.tw / 2 + b.tol ? 1 : 0, [main, TIN])
  })
}

interface Frame { h0: number; h1: number; L: number; tx: number; ty: number; tl: number; tw: number; tol: number }
/** Dreiecke eines Netzes nach Lage sortieren. x läuft längs, y quer (beide ab der Mitte), h ist die Höhe, nz die Neigung nach oben. */
function split(m: StepMeshData, up: RGB, pick: (x: number, y: number, h: number, nz: number, b: Frame) => number, looks: Look[]): MeshLook {
  const u: RGB = Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], k = dot(u, up), e1: RGB = [u[0] - k * up[0], u[1] - k * up[1], u[2] - k * up[2]]
  const l1 = Math.hypot(...e1) || 1; e1[0] /= l1; e1[1] /= l1; e1[2] /= l1
  const e2: RGB = [up[1] * e1[2] - up[2] * e1[1], up[2] * e1[0] - up[0] * e1[2], up[0] * e1[1] - up[1] * e1[0]]
  const n = m.index.length / 3, P = new Float32Array(n * 4), at = (i: number): RGB => [m.position[i * 3], m.position[i * 3 + 1], m.position[i * 3 + 2]]
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity, h0 = Infinity, h1 = -Infinity
  for (let t = 0; t < n; t++) {
    const p = at(m.index[t * 3]), q = at(m.index[t * 3 + 1]), r = at(m.index[t * 3 + 2])
    for (const v of [p, q, r]) { const a = dot(v, e1), b = dot(v, e2), h = dot(v, up); if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b; if (h < h0) h0 = h; if (h > h1) h1 = h }
    const c: RGB = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3, (p[2] + q[2] + r[2]) / 3]
    const s: RGB = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w: RGB = [r[0] - p[0], r[1] - p[1], r[2] - p[2]], N: RGB = [s[1] * w[2] - s[2] * w[1], s[2] * w[0] - s[0] * w[2], s[0] * w[1] - s[1] * w[0]]
    P[t * 4] = dot(c, e1); P[t * 4 + 1] = dot(c, e2); P[t * 4 + 2] = dot(c, up); P[t * 4 + 3] = dot(N, up) / (Math.hypot(...N) || 1)
  }
  const turn = b1 - b0 > a1 - a0, ma = (a0 + a1) / 2, mb = (b0 + b1) / 2
  // Oberseite des Körpers: Hüllrechteck der oberen 30 %
  let tx0 = Infinity, tx1 = -Infinity, ty0 = Infinity, ty1 = -Infinity
  const xy = (t: number): [number, number] => turn ? [P[t * 4 + 1] - mb, P[t * 4] - ma] : [P[t * 4] - ma, P[t * 4 + 1] - mb]
  for (let t = 0; t < n; t++) if (P[t * 4 + 2] > h0 + 0.7 * (h1 - h0)) { const [x, y] = xy(t); if (x < tx0) tx0 = x; if (x > tx1) tx1 = x; if (y < ty0) ty0 = y; if (y > ty1) ty1 = y }
  const f: Frame = { h0, h1, L: Math.max(a1 - a0, b1 - b0), tx: (tx0 + tx1) / 2, ty: (ty0 + ty1) / 2, tl: tx1 - tx0, tw: ty1 - ty0, tol: 0.06 + 0.04 * Math.min(tx1 - tx0, ty1 - ty0) }
  const cls = new Uint8Array(n), cnt = looks.map(() => 0)
  for (let t = 0; t < n; t++) { const [x, y] = xy(t); cls[t] = pick(x, y, P[t * 4 + 2], P[t * 4 + 3], f); cnt[cls[t]]++ }
  const index = new Uint32Array(n * 3), pos: number[] = [], groups: MeshLook['groups'] = []
  let s = 0
  cnt.forEach((c, i) => { pos[i] = s; if (c) groups.push({ start: s * 3, count: c * 3, look: i }); s += c })
  for (let t = 0; t < n; t++) { const o = pos[cls[t]]++; index[o * 3] = m.index[t * 3]; index[o * 3 + 1] = m.index[t * 3 + 1]; index[o * 3 + 2] = m.index[t * 3 + 2] }
  return { looks, groups, index }
}
