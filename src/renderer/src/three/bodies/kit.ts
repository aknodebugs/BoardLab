// Baukasten für die erzeugten 3D-Bauteile: Quader, Prismen, Drehkörper, Drähte und Aufdrucke.
// Ein Bauteil besteht aus vielen kleinen Formen. Sie werden am Ende je Oberfläche (matt, Metall, Glas …) zu einem einzigen
// Netz zusammengefasst; die Farbe steckt in den Eckpunkten. So kommt eine Platine mit wenigen Materialien und wenigen
// Zeichenaufrufen aus. Maße in mm, y zeigt von der Platine weg, y = 0 ist die Platinenoberfläche.
import * as THREE from 'three'
import type { Vec2 } from '@core/model'

// ---------- Oberflächen und Farben ----------

export type Finish = 'matt' | 'satin' | 'gloss' | 'metal' | 'brushed' | 'lens' | 'glass'
/** Anstrich: Farbe (sRGB) und Oberfläche */
export interface Paint { c: number; f: Finish }

const std = (roughness: number, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness, ...extra })
/** Alle erzeugten Bauteile teilen sich diese sieben Materialien. */
export const FINISH: Record<Finish, THREE.MeshStandardMaterial> = {
  matt: std(0.86), satin: std(0.52), gloss: std(0.26), metal: std(0.28, 1), brushed: std(0.46, 1),
  // Glas und Linsen ohne „transmission": die zeichnet die ganze Szene ein zweites Mal
  lens: std(0.16, 0, { transparent: true, opacity: 0.86 }), glass: std(0.05, 0, { transparent: true, opacity: 0.3, depthWrite: false })
}
for (const k of Object.keys(FINISH) as Finish[]) FINISH[k].name = 'bauteil-' + k

const paints = new Map<string, Paint>()
export function paint(c: number, f: Finish = 'satin'): Paint {
  const k = c + f
  let p = paints.get(k)
  if (!p) paints.set(k, p = { c, f })
  return p
}
export const P = {
  epoxy: paint(0x1a1a1d), black: paint(0x161618), rubber: paint(0x101012, 'matt'), hole: paint(0x050506, 'matt'), grey: paint(0x5b5e63), darkGrey: paint(0x35373b, 'matt'),
  tin: paint(0xccd0d3, 'metal'), steel: paint(0xa7abaf, 'metal'), nickel: paint(0xb4b8bb, 'brushed'), alu: paint(0xd3d6d9, 'brushed'), gold: paint(0xd9ac4c, 'metal'), brass: paint(0xc8a552, 'brushed'),
  copper: paint(0xb8652f, 'metal'), wire: paint(0xb5622e, 'gloss'), solder: paint(0xc6cacd, 'metal'),
  white: paint(0xe9e7df), cream: paint(0xe5dcc3), ceramic: paint(0xe4e0d5, 'matt'), mlcc: paint(0xa98a66), film: paint(0x111113, 'gloss'), ferrite: paint(0x35363b, 'matt'), core: paint(0x26272b, 'matt'),
  green: paint(0x23803f), blue: paint(0x1f55b8), red: paint(0xb62a24), yellow: paint(0xf0b400), orange: paint(0xd9761c), tantal: paint(0xc97f14), pcb: paint(0x123a22), pcbBlack: paint(0x17181a), pcbBlue: paint(0x123b7a), silicon: paint(0x34373f, 'gloss'),
  print: paint(0xdedede), glass: paint(0xf4f8fa, 'glass')
} as const

const rgbCache = new Map<number, [number, number, number]>()
const col = new THREE.Color()
function rgb(c: number): [number, number, number] {
  let v = rgbCache.get(c)
  if (!v) { col.setHex(c, THREE.SRGBColorSpace); rgbCache.set(c, v = [col.r, col.g, col.b]) }
  return v
}
/** Helligkeit 0…1 */
const bright = (c: number) => (0.3 * (c >> 16 & 255) + 0.59 * (c >> 8 & 255) + 0.11 * (c & 255)) / 255
/** Schriftfarbe, die auf diesem Untergrund lesbar ist */
export const inkOn = (p: Paint): number => p.f === 'metal' || p.f === 'brushed' ? 0x2c2f33 : bright(p.c) > 0.5 ? 0x26282b : bright(p.c) > 0.24 ? 0xf0f0ec : 0xb9bbbd

// ---------- Netzstücke ----------

/** Netzstück im eigenen Koordinatensystem: Punkte, Normalen, Dreiecke */
interface Chunk { p: number[]; n: number[]; i: number[] }
class Draft implements Chunk {
  p: number[] = []; n: number[] = []; i: number[] = []
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number): number { this.p.push(x, y, z); this.n.push(nx, ny, nz); return this.p.length / 3 - 1 }
  /** Dreieck; der Umlaufsinn ergibt sich aus den Normalen der Ecken */
  tri(a: number, b: number, c: number) {
    const { p, n } = this, A = a * 3, B = b * 3, C = c * 3
    const ux = p[B] - p[A], uy = p[B + 1] - p[A + 1], uz = p[B + 2] - p[A + 2], vx = p[C] - p[A], vy = p[C + 1] - p[A + 1], vz = p[C + 2] - p[A + 2]
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    if (x * x + y * y + z * z < 1e-18) return
    const d = x * (n[A] + n[B] + n[C]) + y * (n[A + 1] + n[B + 1] + n[C + 1]) + z * (n[A + 2] + n[B + 2] + n[C + 2])
    if (d >= 0) this.i.push(a, b, c); else this.i.push(a, c, b)
  }
  quad(a: number, b: number, c: number, d: number) { this.tri(a, b, c); this.tri(a, c, d) }
}

const chunks = new Map<string, Chunk>()
function cached(key: string, make: () => Chunk): Chunk {
  let c = chunks.get(key)
  if (!c) { if (chunks.size > 4000) chunks.clear(); chunks.set(key, c = make()) }
  return c
}
const q = (v: number) => Math.round(v * 1000)

/** Quader über y = 0…h. Die Kanten sind gefast und weich schattiert – 44 Dreiecke, sieht aus wie gerundet. */
function boxChunk(l: number, h: number, w: number, r: number): Chunk {
  const d = new Draft(), X = l / 2, Z = w / 2
  // Ecke c (Bits x, y, z) hat drei Punkte, je Fläche einen
  for (let c = 0; c < 8; c++) {
    const sx = c & 1 ? 1 : -1, sy = c & 2 ? 1 : 0, sz = c & 4 ? 1 : -1, y = sy ? h - r : r
    d.v(sx * X, y, sz * (Z - r), sx, 0, 0); d.v(sx * (X - r), sy * h, sz * (Z - r), 0, sy ? 1 : -1, 0); d.v(sx * (X - r), y, sz * Z, 0, 0, sz)
  }
  const bit = [1, 2, 4], id = (c: number, a: number) => c * 3 + a
  for (let a = 0; a < 3; a++) for (const s of [0, bit[a]]) { const b = bit[(a + 1) % 3], e = bit[(a + 2) % 3]; d.quad(id(s, a), id(s | b, a), id(s | b | e, a), id(s | e, a)) }
  if (r > 0) {
    for (let a = 0; a < 3; a++) { const b = (a + 1) % 3, e = bit[(a + 2) % 3]; for (const s of [0, bit[a]]) for (const t of [0, bit[b]]) d.quad(id(s | t, a), id(s | t | e, a), id(s | t | e, b), id(s | t, b)) }
    for (let c = 0; c < 8; c++) d.tri(id(c, 0), id(c, 1), id(c, 2))
  }
  return d
}

const area2 = (p: Vec2[]) => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j].x * p[i].y - p[i].x * p[j].y; return a }
export interface PrismOpts { holes?: Vec2[][]; /** Fase oben bzw. unten */ top?: number; bottom?: number; /** Knicke unter diesem Winkel (Grad) werden rund schattiert */ smooth?: number; /** ohne Deckflächen */ open?: boolean }
/** Vieleck in der x-z-Ebene (y des Punkts = z), über y = 0…h aufgezogen */
function prismChunk(poly: Vec2[], h: number, o: PrismOpts): Chunk {
  const d = new Draft(), cosLim = Math.cos((o.smooth ?? 32) * Math.PI / 180)
  const ring = (pts: Vec2[], hole: boolean) => {
    const n = pts.length, s = (area2(pts) > 0 ? 1 : -1) * (hole ? -1 : 1), bt = hole ? 0 : o.top ?? 0, bb = hole ? 0 : o.bottom ?? 0
    const N: Vec2[] = pts.map((a, i) => { const b = pts[(i + 1) % n], L = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: s * (b.y - a.y) / L, y: -s * (b.x - a.x) / L } })
    // Punkt i liegt zwischen Kante i−1 und i: Gehrung für die Fase, gemittelte Normale für runde Übergänge
    const miter = pts.map((_, i) => { const a = N[(i + n - 1) % n], b = N[i], k = 1 / Math.max(0.3, 1 + a.x * b.x + a.y * b.y); return { x: (a.x + b.x) * k, y: (a.y + b.y) * k } })
    const nor = (i: number, e: number): Vec2 => { const a = N[(i + n - 1) % n], b = N[i % n]; if (a.x * b.x + a.y * b.y < cosLim) return N[e]; const x = a.x + b.x, y = a.y + b.y, L = Math.hypot(x, y) || 1; return { x: x / L, y: y / L } }
    const inset = (b: number) => b > 0 ? pts.map((p, i) => ({ x: p.x - miter[i].x * b, y: p.y - miter[i].y * b })) : pts
    const T = inset(bt), B = inset(bb)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = nor(i, i), b = nor(j, i), A = pts[i], C = pts[j]
      const a0 = d.v(A.x, bb, A.y, a.x, 0, a.y), b0 = d.v(C.x, bb, C.y, b.x, 0, b.y), a1 = d.v(A.x, h - bt, A.y, a.x, 0, a.y), b1 = d.v(C.x, h - bt, C.y, b.x, 0, b.y)
      d.quad(a0, b0, b1, a1)
      if (bt > 0) d.quad(a1, b1, d.v(T[j].x, h, T[j].y, 0, 1, 0), d.v(T[i].x, h, T[i].y, 0, 1, 0))
      if (bb > 0) d.quad(a0, b0, d.v(B[j].x, 0, B[j].y, 0, -1, 0), d.v(B[i].x, 0, B[i].y, 0, -1, 0))
    }
    return { T, B }
  }
  const outer = ring(poly, false), holes = (o.holes ?? []).map(p => ring(p, true))
  if (o.open) return d
  for (const up of [true, false]) {
    const rings = [up ? outer.T : outer.B, ...holes.map(p => up ? p.T : p.B)], all = rings.flat()
    const v = (a: Vec2[]) => a.map(p => new THREE.Vector2(p.x, p.y))
    const base = d.p.length / 3
    for (const p of all) d.v(p.x, up ? h : 0, p.y, 0, up ? 1 : -1, 0)
    if (rings.length === 1 && rings[0].length <= 4) { if (rings[0].length === 4) d.quad(base, base + 1, base + 2, base + 3); else d.tri(base, base + 1, base + 2) }
    else for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(v(rings[0]), rings.slice(1).map(v))) d.tri(base + a, base + b, base + c)
  }
  return d
}

/** Drehkörper um die y-Achse aus einem Profil [Radius, Höhe]; Knicke über 38° bleiben scharf */
function turnChunk(prof: [number, number][], seg: number, from = 0, arc = Math.PI * 2): Chunk {
  const d = new Draft(), m = prof.length - 1
  const N = Array.from({ length: m }, (_, i) => { const dr = prof[i + 1][0] - prof[i][0], dy = prof[i + 1][1] - prof[i][1], L = Math.hypot(dr, dy) || 1; return [dy / L, -dr / L] })
  // Außenseite: das Profil läuft von unten nach oben; bei umgekehrtem Lauf zeigt die Normale nach innen
  const cos = Math.cos(38 * Math.PI / 180), cs = Array.from({ length: seg + 1 }, (_, k) => [Math.cos(from + arc * k / seg), Math.sin(from + arc * k / seg)])
  for (let i = 0; i < m; i++) {
    const [r0, y0] = prof[i], [r1, y1] = prof[i + 1]
    if (Math.abs(r0 - r1) < 1e-6 && Math.abs(y0 - y1) < 1e-6) continue
    const mix = (e: number) => { const a = N[i], b = N[e]; if (!b || a[0] * b[0] + a[1] * b[1] < cos) return a; const x = a[0] + b[0], y = a[1] + b[1], L = Math.hypot(x, y) || 1; return [x / L, y / L] }
    const n0 = mix(i - 1), n1 = mix(i + 1), base = d.p.length / 3
    for (let k = 0; k <= seg; k++) { const [c, s] = cs[k]; d.v(r0 * c, y0, r0 * s, n0[0] * c, n0[1], n0[0] * s); d.v(r1 * c, y1, r1 * s, n1[0] * c, n1[1], n1[0] * s) }
    for (let k = 0; k < seg; k++) d.quad(base + 2 * k, base + 2 * k + 1, base + 2 * k + 3, base + 2 * k + 2)
  }
  return d
}

export type V3 = [number, number, number]
/** Runddraht entlang eines Linienzugs; an den Knicken liegt der Querschnitt auf der Winkelhalbierenden */
function wireChunk(path: V3[], r: number, seg: number): Chunk {
  const d = new Draft(), n = path.length, vec = (p: V3) => new THREE.Vector3(...p)
  const T = Array.from({ length: n - 1 }, (_, i) => vec(path[i + 1]).sub(vec(path[i])).normalize())
  const side = Math.abs(T[0].y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)
  // Achsen des Querschnitts; sie wandern mit jedem Knick mit, damit sich der Draht nicht verdreht
  const u = new THREE.Vector3().crossVectors(T[0], side).normalize(), w = new THREE.Vector3().crossVectors(T[0], u).normalize()
  const ring = (i: number, a: THREE.Vector3, b: THREE.Vector3, k: number): number => {
    const base = d.p.length / 3, [x, y, z] = path[i], R = r * Math.min(k, 1.25)
    for (let s = 0; s < seg; s++) { const c = Math.cos(s / seg * Math.PI * 2), e = Math.sin(s / seg * Math.PI * 2), X = a.x * c + b.x * e, Y = a.y * c + b.y * e, Z = a.z * c + b.z * e; d.v(x + X * R, y + Y * R, z + Z * R, X, Y, Z) }
    return base
  }
  let prev = ring(0, u, w, 1)
  for (let i = 1; i < n; i++) {
    let base: number
    if (i < n - 1) {
      const a = T[i - 1], mid = a.clone().add(T[i]).normalize(), half = new THREE.Quaternion().setFromUnitVectors(a, mid)
      base = ring(i, u.clone().applyQuaternion(half), w.clone().applyQuaternion(half), 1 / Math.max(0.5, a.dot(mid)))
      const all = new THREE.Quaternion().setFromUnitVectors(a, T[i]); u.applyQuaternion(all); w.applyQuaternion(all)
    } else base = ring(i, u, w, 1)
    for (let s = 0; s < seg; s++) d.quad(prev + s, prev + (s + 1) % seg, base + (s + 1) % seg, base + s)
    prev = base
  }
  for (const [at, t] of [[0, T[0].clone().negate()], [prev, T[n - 2]]] as const) {
    const c = d.p.length / 3
    for (let s = 0; s < seg; s++) d.v(d.p[(at + s) * 3], d.p[(at + s) * 3 + 1], d.p[(at + s) * 3 + 2], t.x, t.y, t.z)
    for (let s = 1; s < seg - 1; s++) d.tri(c, c + s, c + s + 1)
  }
  return d
}

/** Ring mit rundem Querschnitt (Achse y): großer Radius R, Drahtradius r */
function ringChunk(R: number, r: number, seg: number, tube: number, from = 0, arc = Math.PI * 2, flat = 1): Chunk {
  const d = new Draft()
  for (let i = 0; i <= seg; i++) { const a = from + arc * i / seg, ca = Math.cos(a), sa = Math.sin(a); for (let k = 0; k <= tube; k++) { const b = k / tube * Math.PI * 2, cb = Math.cos(b), sb = Math.sin(b); d.v((R + r * cb) * ca, r * sb * flat, (R + r * cb) * sa, cb * ca, sb, cb * sa) } }
  const n = tube + 1
  for (let i = 0; i < seg; i++) for (let k = 0; k < tube; k++) d.quad(i * n + k, (i + 1) * n + k, (i + 1) * n + k + 1, i * n + k + 1)
  return d
}

// ---------- Umrisse ----------

export const rect = (l: number, w: number, cx = 0, cy = 0): Vec2[] => [{ x: cx - l / 2, y: cy - w / 2 }, { x: cx + l / 2, y: cy - w / 2 }, { x: cx + l / 2, y: cy + w / 2 }, { x: cx - l / 2, y: cy + w / 2 }]
/** Rechteck mit Eckmaßen (Fase oder Radius je Ecke: −x−y, +x−y, +x+y, −x+y) */
export function corner(l: number, w: number, c: [number, number, number, number] | number, round = false, cx = 0, cy = 0): Vec2[] {
  const k = typeof c === 'number' ? [c, c, c, c] : c, X = l / 2, Y = w / 2, out: Vec2[] = [], lim = Math.min(X, Y)
  const at: [number, number, number][] = [[-1, -1, 180], [1, -1, 270], [1, 1, 0], [-1, 1, 90]]
  at.forEach(([sx, sy, a0], i) => {
    const r = Math.min(k[i], lim * 0.999)
    if (r <= 0.004) { out.push({ x: cx + sx * X, y: cy + sy * Y }); return }
    if (!round) { const e = { x: cx + sx * X, y: cy + sy * (Y - r) }, f = { x: cx + sx * (X - r), y: cy + sy * Y }; out.push(...(sx * sy > 0 ? [e, f] : [f, e])); return }
    const n = r < 0.6 ? 3 : r < 2 ? 5 : 8
    for (let s = 0; s <= n; s++) { const a = (a0 + 90 * s / n) * Math.PI / 180; out.push({ x: cx + sx * (X - r) + r * Math.cos(a), y: cy + sy * (Y - r) + r * Math.sin(a) }) }
  })
  return out
}
export const circle = (r: number, n = steps(r), cx = 0, cy = 0): Vec2[] => Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos(i / n * Math.PI * 2), y: cy + r * Math.sin(i / n * Math.PI * 2) }))
/** Bogenpunkte von Winkel a nach b (Grad) */
export const arc = (r: number, a: number, b: number, n = 8, cx = 0, cy = 0): Vec2[] => Array.from({ length: n + 1 }, (_, i) => { const t = (a + (b - a) * i / n) * Math.PI / 180; return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) } })
/** Blechstreifen: Mittellinie mit Dicke t als geschlossener Umriss */
export function ribbon(path: [number, number][], t: number): Vec2[] {
  const n = path.length, N = Array.from({ length: n - 1 }, (_, i) => { const dx = path[i + 1][0] - path[i][0], dy = path[i + 1][1] - path[i][1], L = Math.hypot(dx, dy) || 1; return [-dy / L, dx / L] })
  const side = (s: number) => path.map(([x, y], i) => { const a = N[Math.max(0, i - 1)], b = N[Math.min(n - 2, i)], k = s * t / 2 / Math.max(0.35, (1 + a[0] * b[0] + a[1] * b[1]) / 1) ; return { x: x + (a[0] + b[0]) * k, y: y + (a[1] + b[1]) * k } })
  return [...side(1), ...side(-1).reverse()]
}
/** Eckenzahl eines Kreises: rund genug für die Nahansicht, sparsam bei kleinen Teilen */
export const steps = (r: number): number => r < 0.2 ? 8 : r < 0.45 ? 10 : r < 0.9 ? 16 : r < 2 ? 22 : r < 5 ? 32 : r < 12 ? 44 : 60
/** Knick eines Drahtwegs ausrunden */
export function bent(path: V3[], r: number, n = 3): V3[] {
  const out: V3[] = [path[0]], v = (a: V3, b: V3) => { const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d) || 1; return { d: d.map(x => x / L) as V3, L } }
  for (let i = 1; i < path.length - 1; i++) {
    const p = path[i], a = v(p, path[i - 1]), b = v(p, path[i + 1]), k = Math.min(r, a.L * 0.48, b.L * 0.48)
    for (let s = 0; s <= n; s++) { const t = s / n, u = (1 - t) * (1 - t), w = t * t; out.push([0, 1, 2].map(j => p[j] + a.d[j] * k * u + b.d[j] * k * w) as V3) }
  }
  out.push(path[path.length - 1])
  return out
}

// ---------- Aufdruck ----------

export interface Text {
  lines: string[]
  /** Feld: Breite in Leserichtung × Höhe */
  l: number; w: number
  x?: number; y: number; z?: number
  /** Leserichtung in Grad gegen den Uhrzeigersinn (0 = +x) */
  turn?: number
  /** Standardfarbe: gut lesbar auf `on` */
  on?: Paint; ink?: number
  bold?: boolean
  /** größte Schrifthöhe in mm */
  max?: number
}
/** Schrift auf Zylindermantel */
interface Curve { r: number; h: number; mid: number }

interface Sign { mat: THREE.MeshStandardMaterial; tex: THREE.CanvasTexture }
const signs = new Map<string, Sign>()
const FONT = '"Segoe UI", "DejaVu Sans Condensed", Arial, sans-serif'
/** Schrifthöhe und Feldbreite für die Zeilen; undefined, wenn sich nichts zeichnen lässt (kein Browser) */
let probe: CanvasRenderingContext2D | null | undefined
function measure(lines: string[], bold: boolean): number {
  probe ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (!probe) return Math.max(...lines.map(l => l.length)) * 0.56
  probe.font = `${bold ? 700 : 600} 100px ${FONT}`
  return Math.max(...lines.map(l => probe!.measureText(l).width)) / 100
}
const LINE = 1.16
/** Aufdruck als Maske: weiße Schrift im Alpha-Bild, die Farbe kommt vom Material (keine dunklen Säume, wiederverwendbar) */
function sign(lines: string[], aspect: number, fs: number, ink: number, bold: boolean): Sign | undefined {
  const key = [lines.join('\n'), aspect.toFixed(3), fs.toFixed(3), ink, bold].join('|')
  let s = signs.get(key)
  if (s) return s
  if (typeof document === 'undefined') return undefined
  // Auflösung nach der Schrift, nicht nach Millimetern: 60 px je Zeile bleiben auch auf einem 0603 scharf
  const px = Math.min(60, 1024 * fs / Math.max(aspect, 1)), H = Math.max(8, Math.round(px / fs)), W = Math.max(8, Math.round(H * aspect))
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const x = c.getContext('2d')!
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H)
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `${bold ? 700 : 600} ${px}px ${FONT}`
  lines.forEach((l, i) => x.fillText(l, W / 2, H / 2 + (i - (lines.length - 1) / 2) * px * LINE))
  const tex = new THREE.CanvasTexture(c); tex.anisotropy = 8
  const mat = new THREE.MeshStandardMaterial({ color: ink, alphaMap: tex, transparent: true, opacity: 0.96, roughness: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  mat.name = 'aufdruck'
  // sehr viele verschiedene Aufdrucke: die ältesten freigeben (three.js lädt sie von selbst neu, falls sie noch gebraucht werden)
  if (signs.size > 800) for (const [k, o] of [...signs].slice(0, 300)) { o.tex.dispose(); o.mat.dispose(); signs.delete(k) }
  signs.set(key, s = { mat, tex })
  return s
}

// ---------- Baukasten ----------

interface Item { c: Chunk; m: THREE.Matrix4; k: Paint }
/** fertiges Netz: Geometrie und Material, von allen gleichen Bauteilen geteilt */
export interface Built { parts: { g: THREE.BufferGeometry; m: THREE.Material; print?: boolean }[]; sub: { name: string; hidden: boolean; body: Built }[] }
interface Store { items: Item[]; prints: { g: THREE.BufferGeometry; m: THREE.Material }[]; sub: { name: string; hidden: boolean; kit: Kit }[]; flip: boolean }

const M4 = () => new THREE.Matrix4()
export class Kit {
  private constructor(private s: Store, private m: THREE.Matrix4) {}
  /** flip: Bauteil auf der Unterseite – der Viewer spiegelt es, Schriften müssen deshalb gespiegelt gezeichnet werden */
  static start(flip = false): Kit { return new Kit({ items: [], prints: [], sub: [], flip }, M4()) }
  get empty(): boolean { return !this.s.items.length && !this.s.prints.length }

  /** Verschobenes und um die Hochachse gedrehtes Teilsystem (Grad gegen den Uhrzeigersinn von oben) */
  at(x: number, y: number, z: number, deg = 0): Kit {
    const m = M4().makeRotationY(deg * Math.PI / 180); m.setPosition(x, y, z)
    return new Kit(this.s, this.m.clone().multiply(m))
  }
  /** Teilsystem, dessen Hochachse in Richtung +x bzw. +z zeigt (für liegende Körper); bei „z" bleibt x stehen und −z wird oben */
  lie(axis: 'x' | 'z'): Kit { return new Kit(this.s, this.m.clone().multiply(axis === 'x' ? M4().makeRotationZ(-Math.PI / 2) : M4().makeRotationX(Math.PI / 2))) }
  /** Gekippt um die Achse x (Grad; positiv: die Oberseite neigt sich nach +z) bzw. z */
  tilt(deg: number, axis: 'x' | 'z' = 'x'): Kit { return new Kit(this.s, this.m.clone().multiply(axis === 'x' ? M4().makeRotationX(deg * Math.PI / 180) : M4().makeRotationZ(deg * Math.PI / 180))) }
  /** Eigene Untergruppe mit Namen, z. B. der einblendbare Gegenstecker */
  group(name: string, hidden = false): Kit { const kit = new Kit({ items: [], prints: [], sub: [], flip: this.s.flip }, this.m.clone()); this.s.sub.push({ name, hidden, kit }); return kit }

  private put(k: Paint, c: Chunk, x: number, y: number, z: number) { const m = this.m.clone(); if (x || y || z) m.multiply(M4().makeTranslation(x, y, z)); this.s.items.push({ c, m, k }) }

  /** Quader l (x) × h (y) × w (z); x, z = Mitte, y = Unterkante. r = Fase der Kanten */
  box(k: Paint, l: number, h: number, w: number, x = 0, y = 0, z = 0, r?: number): this {
    l = Math.max(l, 0.01); h = Math.max(h, 0.004); w = Math.max(w, 0.01)
    const f = Math.min(r ?? Math.min(l, h, w) * 0.09, l * 0.49, h * 0.49, w * 0.49), e = f < 0.008 ? 0 : f
    this.put(k, cached(`b${q(l)},${q(h)},${q(w)},${q(e)}`, () => boxChunk(l, h, w, e)), x, y, z)
    return this
  }
  /** Prisma: Vieleck in der x-z-Ebene, y0…y1 */
  slab(k: Paint, poly: Vec2[], y0: number, y1: number, o: PrismOpts = {}): this {
    const h = Math.max(0.004, y1 - y0), top = Math.min(o.top ?? 0, h * 0.45), bottom = Math.min(o.bottom ?? 0, h * 0.45)
    this.put(k, prismChunk(poly, h, { ...o, top, bottom }), 0, y0, 0)
    return this
  }
  /** Prisma: Vieleck in der x-y-Ebene (Frontansicht, y nach oben), z0…z1 */
  front(k: Paint, poly: Vec2[], z0: number, z1: number, o: PrismOpts = {}): this {
    const f = (p: Vec2[]) => p.map(v => ({ x: v.x, y: -v.y }))
    this.at(0, 0, 0).lie('z').slab(k, f(poly), z0, z1, { ...o, ...(o.holes ? { holes: o.holes.map(f) } : {}) })
    return this
  }
  /** Prisma: Seitenansicht (x des Punkts = z des Teils, y nach oben), über x0…x1 */
  side(k: Paint, poly: Vec2[], x0: number, x1: number, o: PrismOpts = {}): this {
    // Hochachse nach +x: Punkt (z, y) liegt im gedrehten System bei (−y, z)
    const f = (p: Vec2[]) => p.map(v => ({ x: -v.y, y: v.x }))
    this.lie('x').slab(k, f(poly), x0, x1, { ...o, ...(o.holes ? { holes: o.holes.map(f) } : {}) })
    return this
  }
  /** Gebogenes Blech mit Rechteckquerschnitt: Weg in der x-y-Ebene, Breite entlang z, um z = 0 */
  sheet(k: Paint, path: [number, number][], t: number, w: number, x = 0, y = 0, z = 0): this {
    const key = 's' + path.map(([a, b]) => q(a) + ',' + q(b)).join(';') + '|' + q(t) + '|' + q(w)
    const c = cached(key, () => { const p = prismChunk(ribbon(path, t).map(v => ({ x: v.x, y: -v.y })), w, { smooth: 50 }); return turnZ(p, w) })
    this.put(k, c, x, y, z)
    return this
  }
  /** Zylinder (Achse y), Unterkante y; f = Fase oben */
  cyl(k: Paint, r: number, h: number, x = 0, y = 0, z = 0, f = 0, seg = steps(r)): this {
    r = Math.max(r, 0.01); h = Math.max(h, 0.004)
    const b = Math.min(f, h * 0.45, r * 0.6)
    this.put(k, cached(`c${q(r)},${q(h)},${q(b)},${seg}`, () => turnChunk(b > 0 ? [[0, 0], [r, 0], [r, h - b], [r - b, h], [0, h]] : [[0, 0], [r, 0], [r, h], [0, h]], seg)), x, y, z)
    return this
  }
  /** Drehkörper aus einem Profil [Radius, Höhe] von unten nach oben (Außenseite rechts) */
  turn(k: Paint, prof: [number, number][], x = 0, y = 0, z = 0, seg = steps(Math.max(...prof.map(p => p[0]))), from = 0, arcLen = Math.PI * 2): this {
    this.put(k, cached('t' + prof.map(([a, b]) => q(a) + ',' + q(b)).join(';') + `|${seg}|${q(from)}|${q(arcLen)}`, () => turnChunk(prof, seg, from, arcLen)), x, y, z)
    return this
  }
  /** Ring mit rundem Draht (Achse y) */
  ring(k: Paint, R: number, r: number, x = 0, y = 0, z = 0, seg = steps(R), tube = 8, from = 0, arcLen = Math.PI * 2, flat = 1): this {
    this.put(k, cached(`r${q(R)},${q(r)},${seg},${tube},${q(from)},${q(arcLen)},${q(flat)}`, () => ringChunk(R, r, seg, tube, from, arcLen, flat)), x, y, z)
    return this
  }
  /** Runddraht entlang eines Wegs (Knicke werden mit bend ausgerundet) */
  wire(k: Paint, path: V3[], r: number, bend = 0, seg = r < 0.2 ? 6 : r < 0.5 ? 8 : 12): this {
    const p = bend > 0 && path.length > 2 ? bent(path, bend) : path
    const [x, y, z] = p[0], rel = p.map(v => [v[0] - x, v[1] - y, v[2] - z] as V3)
    this.put(k, cached('w' + rel.map(v => v.map(q).join(',')).join(';') + `|${q(r)}|${seg}`, () => wireChunk(rel, r, seg)), x, y, z)
    return this
  }
  /** Gegossener IC-Körper: nach oben und unten leicht verjüngt (Formschräge), Trennfuge auf halber Höhe */
  mold(k: Paint, l: number, w: number, y0: number, y1: number, x = 0, z = 0, draft = 0.12, mid = 0.5): this {
    const h = y1 - y0, d = Math.min(draft * h, Math.min(l, w) * 0.12), b = Math.min(0.06, h * 0.08, Math.min(l, w) * 0.05)
    this.put(k, cached(`m${q(l)},${q(w)},${q(h)},${q(d)},${q(mid)}`, () => moldChunk(l, w, h, d, b, mid)), x, y0, z)
    return this
  }
  /** Schrift, flach auf der Oberseite (Normale +y). Passt sich in das Feld ein. */
  text(t: Text): this { this.print(t, null); return this }
  /** Schrift auf einer senkrechten Fläche, Normale +z; x, y = Mitte des Felds */
  textFront(t: Omit<Text, 'turn'> & { z: number }): this { this.print({ ...t, turn: 0 }, 'front'); return this }
  /** Schrift auf einem stehenden Zylindermantel: x, z = Achse, y = Mitte der Schrift, mid = Blickrichtung in Grad (0 = +x, 90 = +z) */
  textRound(t: Omit<Text, 'turn' | 'l'> & { r: number; mid: number; l: number }): this { this.print(t, { r: t.r, h: t.w, mid: t.mid * Math.PI / 180 }); return this }

  private print(t: Text, how: null | 'front' | Curve) {
    const lines = t.lines.map(s => s.trim()).filter(Boolean)
    if (!lines.length || !(t.l > 0.05) || !(t.w > 0.05)) return
    const wide = measure(lines, !!t.bold), fs = Math.min(t.w * 0.94 / (1 + (lines.length - 1) * LINE), t.l * 0.96 / wide, t.max ?? Infinity)
    if (fs < 0.09) return
    // Feld auf die Schrift verkleinern: gleiche Schrift ergibt dieselbe Textur, egal wie groß das Bauteil ist
    const h = fs * (1.12 + (lines.length - 1) * LINE), w = fs * (wide + 0.3)
    const s = sign(lines, w / h, fs / h, t.ink ?? inkOn(t.on ?? P.epoxy), !!t.bold)
    if (!s) return
    const g = new THREE.BufferGeometry(), flip = this.s.flip, at = this.m.clone()
    if (how && how !== 'front') {
      const n = Math.max(4, Math.ceil(w / how.r * 6)), a = w / how.r, p: number[] = [], nn: number[] = [], uv: number[] = [], ix: number[] = []
      for (let i = 0; i <= n; i++) {
        // gelesen wird von außen: links liegt beim größeren Winkel (z zeigt zum Betrachter)
        const u = i / n, b = how.mid + a / 2 - a * u, c = Math.cos(b), e = Math.sin(b), R = how.r + 0.006
        for (const v of [0, 1]) { p.push((t.x ?? 0) + R * c, t.y + (v - 0.5) * h, (t.z ?? 0) + R * e); nn.push(c, 0, e); uv.push(u, flip ? 1 - v : v) }
        if (i < n) ix.push(2 * i, 2 * i + 2, 2 * i + 3, 2 * i, 2 * i + 3, 2 * i + 1)
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix)
    } else {
      const v0 = flip ? 1 : 0, v1 = 1 - v0, X = w / 2, Y = h / 2
      g.setAttribute('position', new THREE.Float32BufferAttribute(how ? [-X, -Y, 0, X, -Y, 0, X, Y, 0, -X, Y, 0] : [-X, 0, Y, X, 0, Y, X, 0, -Y, -X, 0, -Y], 3))
      g.setAttribute('normal', new THREE.Float32BufferAttribute(how ? [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1] : [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, v0, 1, v0, 1, v1, 0, v1], 2)); g.setIndex([0, 1, 2, 0, 2, 3])
      // Unterseite: gespiegelt wird die Hochrichtung der Schrift, die Leserichtung bleibt
      const m = M4().makeRotationY((flip ? -(t.turn ?? 0) : t.turn ?? 0) * Math.PI / 180); m.setPosition(t.x ?? 0, t.y + (how ? 0 : 0.004), (t.z ?? 0) + (how ? 0.006 : 0))
      at.multiply(m)
    }
    g.applyMatrix4(at)
    this.s.prints.push({ g, m: s.mat })
  }

  /** Alle Formen je Oberfläche zu einem Netz zusammenfassen */
  build(): Built {
    const by = new Map<Finish, Item[]>()
    for (const it of this.s.items) { const l = by.get(it.k.f); if (l) l.push(it); else by.set(it.k.f, [it]) }
    const parts: Built['parts'] = []
    for (const [f, items] of by) {
      let nv = 0, ni = 0
      for (const it of items) { nv += it.c.p.length / 3; ni += it.c.i.length }
      const p = new Float32Array(nv * 3), n = new Float32Array(nv * 3), c = new Float32Array(nv * 3), ix = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni)
      let v = 0, i = 0
      for (const it of items) {
        const e = it.m.elements, P0 = it.c.p, N0 = it.c.n, [r, g, b] = rgb(it.k.c), base = v
        for (let k = 0; k < P0.length; k += 3, v++) {
          const x = P0[k], y = P0[k + 1], z = P0[k + 2], a = N0[k], s = N0[k + 1], t = N0[k + 2], o = v * 3
          p[o] = e[0] * x + e[4] * y + e[8] * z + e[12]; p[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; p[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
          n[o] = e[0] * a + e[4] * s + e[8] * t; n[o + 1] = e[1] * a + e[5] * s + e[9] * t; n[o + 2] = e[2] * a + e[6] * s + e[10] * t
          c[o] = r; c[o + 1] = g; c[o + 2] = b
        }
        for (const k of it.c.i) ix[i++] = base + k
      }
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(n, 3)); geo.setAttribute('color', new THREE.BufferAttribute(c, 3)); geo.setIndex(new THREE.BufferAttribute(ix, 1))
      parts.push({ g: geo, m: FINISH[f] })
    }
    for (const s of this.s.prints) parts.push({ ...s, print: true })
    return { parts, sub: this.s.sub.map(s => ({ name: s.name, hidden: s.hidden, body: s.kit.build() })) }
  }
}

/** Prisma von der y- auf die z-Achse legen und um z = 0 mitteln */
function turnZ(c: Chunk, w: number): Chunk {
  const t = (v: number[], d: number) => { const o: number[] = new Array(v.length); for (let k = 0; k < v.length; k += 3) { o[k] = v[k]; o[k + 1] = -v[k + 2]; o[k + 2] = v[k + 1] - d } return o }
  return { p: t(c.p, w / 2), n: t(c.n, 0), i: c.i }
}
function moldChunk(l: number, w: number, h: number, d: number, b: number, mid: number): Chunk {
  const c = new Draft(), R = (e: number, y: number) => ({ x: l / 2 - e, z: w / 2 - e, y })
  const rings = [R(d * (mid > 0.3 ? 1 : 0.4), 0), R(0, h * mid), R(d, h - b), R(d + b, h)]
  const face = (a: { x: number; y: number; z: number }, e: { x: number; y: number; z: number }) => {
    for (const [sx, sz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const dy = e.y - a.y, di = sx ? a.x - e.x : a.z - e.z, L = Math.hypot(dy, di) || 1, ny = di / L, nh = dy / L
      const pt = (r: typeof a, s: number) => sx ? c.v(sx * r.x, r.y, s * r.z, sx * nh, ny, 0) : c.v(s * r.x, r.y, sz * r.z, 0, ny, sz * nh)
      c.quad(pt(a, -1), pt(a, 1), pt(e, 1), pt(e, -1))
    }
  }
  for (let i = 0; i < 3; i++) face(rings[i], rings[i + 1])
  for (const [r, ny] of [[rings[0], -1], [rings[3], 1]] as const) c.quad(c.v(-r.x, r.y, -r.z, 0, ny, 0), c.v(r.x, r.y, -r.z, 0, ny, 0), c.v(r.x, r.y, r.z, 0, ny, 0), c.v(-r.x, r.y, r.z, 0, ny, 0))
  return c
}

/** Fertiges Bauteil als three.js-Gruppe; Geometrien und Materialien bleiben geteilt. */
export function toGroup(b: Built, into = new THREE.Group()): THREE.Group {
  for (const { g, m, print } of b.parts) {
    const mesh = new THREE.Mesh(g, m)
    mesh.castShadow = !print; mesh.receiveShadow = true
    into.add(mesh)
  }
  for (const s of b.sub) { const c = toGroup(s.body); c.name = s.name; c.visible = !s.hidden; into.add(c) }
  return into
}
export const disposeBuilt = (b: Built): void => { for (const { g } of b.parts) g.dispose(); for (const s of b.sub) disposeBuilt(s.body) }
/** Zwischengespeicherte Formen und Aufdrucke freigeben (die sieben Oberflächen bleiben) */
export function clearKit(): void {
  chunks.clear()
  for (const s of signs.values()) { s.tex.dispose(); s.mat.dispose() }
  signs.clear()
}
export const kitStats = () => ({ chunks: chunks.size, signs: signs.size })
