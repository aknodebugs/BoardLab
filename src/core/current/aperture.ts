// Kupfer auf dem Rechenraster: wie weit jede Zellgrenze offen ist (Anteil 0..1 der Kante, der im Kupfer liegt).
//
// Fließt der Strom über eine Zellgrenze, zählt nur ihr offener Teil. Damit hebt sich in jeder Randzelle einer geraden Bahn die
// Bilanz genau auf (Gaußscher Satz für ein gleichmäßiges Feld): Der Widerstand stimmt bei jeder Breite und jedem Winkel, auch wenn
// die Bahn schmaler als eine Zelle ist. Eine Belegung je Zelle mit Mittelwert zwischen Nachbarn liegt dagegen bei 45° um 1 % und
// bei 30° um 1,7 % zu hoch. Die Schnitte werden aus den Formen gerechnet, nicht aus Bildpunkten.
import type { Vec2 } from '../model'

/** Bahnstück oder Scheibe (a = b) mit runden Enden, Halbmesser r */
export interface Cap { a: Vec2; b: Vec2; r: number }
/** Kapsel oder Vieleck mit Löchern (gerade-ungerade gezählt) */
export type Shape = Cap | Vec2[][]

/** Abschnitt der Linie u = U in einer Kapsel; (ua, va)–(ub, vb) = Achse, v läuft längs der Linie. Leer: undefined */
function capSpan(ua: number, va: number, ub: number, vb: number, r: number, U: number): [number, number] | undefined {
  let lo = Infinity, hi = -Infinity
  const put = (v: number) => { if (v < lo) lo = v; if (v > hi) hi = v }
  for (const [u, v] of [[ua, va], [ub, vb]]) { const q = r * r - (U - u) * (U - u); if (q >= 0) { const s = Math.sqrt(q); put(v - s); put(v + s) } }
  const du = ub - ua, dv = vb - va, l = Math.hypot(du, dv)
  if (l > 1e-12) {
    const nu = -dv / l * r, nv = du / l * r
    const P = [[ua + nu, va + nv], [ub + nu, vb + nv], [ub - nu, vb - nv], [ua - nu, va - nv]]
    for (let i = 0; i < 4; i++) {
      const [u0, v0] = P[i], [u1, v1] = P[(i + 1) % 4]
      if ((u0 <= U) !== (u1 <= U)) put(v0 + (v1 - v0) * (U - u0) / (u1 - u0))
    }
  }
  return hi > lo ? [lo, hi] : undefined
}

/**
 * Abschnitte im Kupfer auf n parallelen Linien bei at0 + k·step. vertical: Linien x = const, sonst y = const.
 * Je Linie sortierte Paare [von, bis] ohne Überschneidung (Vereinigung aller Formen).
 */
export function scan(shapes: Shape[], vertical: boolean, at0: number, step: number, n: number): [number, number][][] {
  const raw: [number, number][][] = Array.from({ length: n }, () => [])
  const u = (p: Vec2) => vertical ? p.x : p.y, v = (p: Vec2) => vertical ? p.y : p.x
  const first = (x: number) => Math.max(0, Math.ceil((x - at0) / step)), last = (x: number) => Math.min(n - 1, Math.floor((x - at0) / step))
  for (const s of shapes) {
    if (!Array.isArray(s)) {
      const ua = u(s.a), ub = u(s.b), va = v(s.a), vb = v(s.b)
      for (let k = first(Math.min(ua, ub) - s.r); k <= last(Math.max(ua, ub) + s.r); k++) { const q = capSpan(ua, va, ub, vb, s.r, at0 + k * step); if (q) raw[k].push(q) }
      continue
    }
    const cross = new Map<number, number[]>()
    for (const ring of s) for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length], u0 = u(p), u1 = u(q)
      if (u0 === u1) continue
      const lo = Math.min(u0, u1), hi = Math.max(u0, u1)
      for (let k = first(lo); k <= last(hi); k++) {
        const U = at0 + k * step; if (U < lo || U >= hi) continue
        const c = v(p) + (v(q) - v(p)) * (U - u0) / (u1 - u0), l = cross.get(k)
        if (l) l.push(c); else cross.set(k, [c])
      }
    }
    for (const [k, c] of cross) { c.sort((a, b) => a - b); for (let i = 0; i + 1 < c.length; i += 2) if (c[i + 1] > c[i]) raw[k].push([c[i], c[i + 1]]) }
  }
  return raw.map(l => {
    if (l.length < 2) return l
    l.sort((a, b) => a[0] - b[0])
    const o: [number, number][] = [[l[0][0], l[0][1]]]
    for (const q of l) { const e = o[o.length - 1]; if (q[0] <= e[1]) { if (q[1] > e[1]) e[1] = q[1] } else o.push([q[0], q[1]]) }
    return o
  })
}

/** Länge des Abschnitts auf die Zellen verteilen: put(Zelle, Anteil der Zellbreite) */
function spread(lo: number, hi: number, o: number, dx: number, n: number, put: (i: number, f: number) => void) {
  const a = Math.max(0, (lo - o) / dx), b = Math.min(n, (hi - o) / dx)
  for (let i = Math.floor(a); i < b; i++) { const f = Math.min(b, i + 1) - Math.max(a, i); if (f > 0) put(i, f) }
}

export interface Raster2 { ox: number; oy: number; dx: number; nx: number; ny: number }
/** Stück Kupfer in einer geteilten Zelle: Abschnitte [y, x von, x bis] auf den Hilfslinien */
export type Piece = [number, number, number][]
export interface LayerMesh {
  /** offene Anteile der Zellgrenzen zwischen den Hauptstücken: right[c] zur Zelle rechts, down[c] zur Zelle darunter */
  right: Float32Array; down: Float32Array
  /** Zellen, in denen getrenntes Kupfer liegt (Spalt einer Wärmefalle, zwei Bahnen dicht beieinander); Stück 0 = Hauptstück */
  split: Map<number, Piece[]>
  /** Verbindungen, an denen ein weiteres Stück beteiligt ist: Zelle a Stück p – Zelle b Stück q, offener Anteil f */
  links: { a: number; p: number; b: number; q: number; f: number; right: boolean }[]
}
/** Hilfslinien je Zelle, mit denen getrennte Stücke erkannt werden: Spalte und Stege ab dx/8 bleiben richtig verbunden oder getrennt */
const SUB = 8

/**
 * Kupfer einer Lage auf dem Raster. holes: Bereiche mit kleinerem Leitwert (Faktor s auf das Kupfer darin, leere Bohrungen).
 *
 * Eine Zelle bekommt nur dann ein gemeinsames Potential, wenn ihr Kupfer in der Zelle zusammenhängt. Sonst schlösse ein grobes Raster
 * die Spalte von Wärmefallen kurz (0,25 mm Spalt bei 0,39 mm Raster: Widerstand 23 % zu klein – und das doppelt so grobe
 * Raster zeigt denselben Fehler, die Fehlerschätzung sähe ihn nicht).
 */
export function mesh(shapes: Shape[], holes: (Cap & { s: number })[], g: Raster2): LayerMesh {
  const { ox, oy, dx, nx, ny } = g, n = nx * ny
  const right = new Float32Array(n), down = new Float32Array(n), arcs = new Int8Array(n)
  const V = scan(shapes, true, ox + dx, dx, nx - 1), H = scan(shapes, false, oy + dx, dx, ny - 1)
  const drop: Record<'v' | 'h', Map<number, [number, number, number][]>> = { v: new Map(), h: new Map() }
  for (const h of holes) if (h.s < 1) for (const vert of [true, false]) {
    const ua = vert ? h.a.x : h.a.y, ub = vert ? h.b.x : h.b.y, va = vert ? h.a.y : h.a.x, vb = vert ? h.b.y : h.b.x, at0 = (vert ? ox : oy) + dx, m = vert ? drop.v : drop.h
    for (let k = Math.max(0, Math.ceil((Math.min(ua, ub) - h.r - at0) / dx)); at0 + k * dx <= Math.max(ua, ub) + h.r; k++) { const q = capSpan(ua, va, ub, vb, h.r, at0 + k * dx); if (q) { const l = m.get(k); const e: [number, number, number] = [q[0], q[1], 1 - h.s]; if (l) l.push(e); else m.set(k, [e]) } }
  }
  /** Jeder Abschnitt jeder Zellgrenze: Zelle davor, Zelle dahinter, Abschnitt [lo, hi], wirksamer Anteil */
  const ports = (vert: boolean, put: (a: number, b: number, lo: number, hi: number, f: number) => void) => (vert ? V : H).forEach((l, k) => {
    const o = vert ? oy : ox, m = vert ? ny : nx, cut = (vert ? drop.v : drop.h).get(k)
    for (const [lo, hi] of l) spread(lo, hi, o, dx, m, (i, f) => {
      const y0 = Math.max(lo, o + i * dx), y1 = Math.min(hi, o + (i + 1) * dx)
      if (cut) for (const [p, q, s] of cut) { const w = Math.min(y1, q) - Math.max(y0, p); if (w > 0) f -= s * w / dx }
      put(vert ? i * nx + k : k * nx + i, vert ? i * nx + k + 1 : (k + 1) * nx + i, y0, y1, Math.max(0, f))
    })
  })
  // getrennte Bögen Kupfer auf dem Rand jeder Zelle = Abschnitte auf ihren vier Kanten minus Ecken im Kupfer
  ports(true, (a, b, _l, _h, f) => { right[a] += f; arcs[a]++; arcs[b]++ })
  ports(false, (a, b, _l, _h, f) => { down[a] += f; arcs[a]++; arcs[b]++ })
  V.forEach((l, k) => { for (const [lo, hi] of l) for (let r = Math.max(1, Math.ceil((lo - oy) / dx)); r < ny && oy + r * dx < hi; r++) { const c = r * nx + k; arcs[c]--; arcs[c + 1]--; arcs[c - nx]--; arcs[c - nx + 1]-- } })
  const split = new Map<number, Piece[]>(), links: LayerMesh['links'] = []
  const cand: number[] = []; for (let c = 0; c < n; c++) if (arcs[c] > 1) cand.push(c)
  if (!cand.length) return { right, down, split, links }

  // Hilfslinien nur für diese Zellen: benachbarte Linien verbinden Abschnitte, die sich überdecken; sehr dünne Bahnen dafür verbreitert
  const thin = dx / SUB * 0.6, caps = shapes.filter((s): s is Cap => !Array.isArray(s)).map(s => s.r < thin ? { ...s, r: thin } : s)
  const at0 = oy + 0.5 * dx / SUB, lines = scan([...shapes.filter(s => Array.isArray(s)), ...caps], false, at0, dx / SUB, ny * SUB), own = scan(caps, false, at0, dx / SUB, ny * SUB)
  const within = (l: [number, number][], x0: number, x1: number) => {
    let p = 0, q = l.length; while (p < q) { const m = (p + q) >> 1; if (l[m][1] <= x0) p = m + 1; else q = m }
    const o: [number, number][] = []; for (; p < l.length && l[p][0] < x1; p++) o.push([Math.max(x0, l[p][0]), Math.min(x1, l[p][1])])
    return o
  }
  const cells = new Map<number, { segs: Piece; up: number[]; used: Set<number>; corner: number[]; thin: { k: number; y: number }[] }>()
  const root = (u: number[], i: number) => { while (u[i] !== i) i = u[i] = u[u[i]]; return i }
  for (const c of cand) {
    const i = c % nx, r = (c - i) / nx, x0 = ox + i * dx, segs: Piece = [], up: number[] = []
    let prev = 0, end = 0
    for (let m = 0; m < SUB; m++) {
      for (const [p, q] of within(lines[r * SUB + m], x0, x0 + dx)) {
        const k = segs.length; segs.push([at0 + (r * SUB + m) * dx / SUB, p, q]); up.push(k)
        for (let e = prev; e < end; e++) if (segs[e][1] < q && segs[e][2] > p) up[root(up, e)] = root(up, k)
      }
      prev = end; end = segs.length
    }
    cells.set(c, { segs, up, used: new Set(), corner: [-1, -1, -1, -1], thin: [] })
  }
  /**
   * Abschnitt der Zelle, der an der Kante [lo, hi] anliegt (mehrere werden verbunden). Kupfer, das zu wenig in die Zelle ragt, um eine
   * Hilfslinie zu treffen, wird ein eigener Abschnitt – es dem nächsten zuzuschlagen, schlösse einen Spalt kurz.
   */
  const touch = (c: number, side: 'l' | 'r' | 't' | 'b', lo: number, hi: number): number => {
    const z = cells.get(c); if (!z) return -1
    const x0 = ox + (c % nx) * dx, y0 = oy + Math.floor(c / nx) * dx, eps = dx * 1e-6, h = dx / SUB, vert = side === 'l' || side === 'r', mid = (lo + hi) / 2
    let first = -1, near = -1, nd = 0.6 * h
    const join = (k: number) => { if (first < 0) first = k; else z.up[root(z.up, k)] = root(z.up, first) }
    z.segs.forEach(([y, p, q], k) => {
      const edge = side === 'l' ? p <= x0 + eps : side === 'r' ? q >= x0 + dx - eps : (side === 't' ? y < y0 + h : y > y0 + dx - h) && p < hi && q > lo
      if (!edge) return
      if (!vert || (y >= lo && y <= hi)) join(k)
      else if (Math.abs(y - mid) < nd) { nd = Math.abs(y - mid); near = k }
    })
    if (first < 0) first = near
    if (first < 0) {
      first = z.segs.length; z.up.push(first)
      z.segs.push(vert ? [mid, side === 'l' ? x0 : x0 + dx, side === 'l' ? x0 : x0 + dx] : [side === 't' ? y0 : y0 + dx, lo, hi])
      // sehr dünner Steg quer durch die Zelle: gegenüber auf gleicher Höhe
      if (vert) { for (const o of z.thin) if (Math.abs(o.y - mid) < h) join(o.k); z.thin.push({ k: first, y: mid }) }
    }
    // Kanten, die in derselben Ecke Kupfer haben, hängen zusammen (0 links oben, 1 rechts oben, 2 links unten, 3 rechts unten)
    const o = vert ? y0 : x0, at = (e: number) => vert ? 2 * e + (side === 'r' ? 1 : 0) : e + (side === 'b' ? 2 : 0)
    for (const e of [0, 1]) if (e ? hi >= o + dx - eps : lo <= o + eps) { const k = at(e); if (z.corner[k] < 0) z.corner[k] = first; else z.up[root(z.up, first)] = root(z.up, z.corner[k]) }
    return first
  }
  // erst alle Kanten anlegen (sie verbinden Abschnitte), dann die Stücke zählen
  const at: { a: number; b: number; ka: number; kb: number; f: number; right: boolean }[] = []
  for (const vert of [true, false]) ports(vert, (a, b, lo, hi, f) => {
    const ka = touch(a, vert ? 'r' : 'b', lo, hi), kb = touch(b, vert ? 'l' : 't', lo, hi)
    if (ka >= 0 || kb >= 0) at.push({ a, b, ka, kb, f, right: vert })
  })
  for (const e of at) { if (e.ka >= 0) { const z = cells.get(e.a)!; z.used.add(e.ka) } if (e.kb >= 0) { const z = cells.get(e.b)!; z.used.add(e.kb) } }
  const pieceOf = new Map<number, Map<number, number>>()
  for (const [c, z] of cells) {
    const roots = [...new Set([...z.used].map(k => root(z.up, k)))]; if (roots.length < 2) continue
    // Hauptstück (das angezeigte): das mit der meisten Leiterbahn, sonst das größte
    const score = new Map(roots.map(r => [r, 0])), lists = new Map(roots.map(r => [r, [] as Piece]))
    z.segs.forEach(([y, p, q], k) => { const r = root(z.up, k); if (!score.has(r)) return; lists.get(r)!.push([y, p, q]); let w = q - p; for (const [u, v] of within(own[Math.max(0, Math.min(own.length - 1, Math.round((y - at0) / dx * SUB)))], p, q)) w += 1000 * (v - u); score.set(r, score.get(r)! + w) })
    roots.sort((x, y) => score.get(y)! - score.get(x)!)
    split.set(c, roots.map(r => lists.get(r)!)); pieceOf.set(c, new Map(roots.map((r, i) => [r, i])))
  }
  for (const { a, b, ka, kb, f, right: R } of at) {
    const p = pieceOf.get(a)?.get(root(cells.get(a)!.up, ka)) ?? 0, q = pieceOf.get(b)?.get(root(cells.get(b)!.up, kb)) ?? 0
    if (p || q) { const o = R ? right : down; o[a] = Math.max(0, o[a] - f); if (f > 0) links.push({ a, p, b, q, f, right: R }) }
  }
  return { right, down, split, links }
}

/** Stück der geteilten Zelle, in dem (oder am nächsten an dem) der Punkt liegt */
export function pieceAt(pieces: Piece[] | undefined, x: number, y: number): number {
  let best = 0, bd = Infinity
  pieces?.forEach((s, i) => { for (const [Y, p, q] of s) { const d = Math.hypot(Math.max(p - x, 0, x - q), Y - y); if (d < bd) { bd = d; best = i } } })
  return best
}

/** Fläche a der Form je Zelle in mm² und ein Punkt der Form darin, aus vier Linien je Zellreihe; die Summe wird auf die wahre Fläche gebracht, wenn sie angegeben ist. */
export function cellAreas(shape: Shape, g: Raster2, area?: number): Map<number, { a: number; x: number; y: number; w: number }> {
  const { ox, oy, dx, nx, ny } = g, SUB = 4, h = dx / SUB, pts = Array.isArray(shape) ? shape.flat() : [shape.a, shape.b], r = Array.isArray(shape) ? 0 : shape.r
  let y0 = Infinity, y1 = -Infinity; for (const p of pts) { y0 = Math.min(y0, p.y - r); y1 = Math.max(y1, p.y + r) }
  const j0 = Math.max(0, Math.floor((y0 - oy) / dx)), j1 = Math.min(ny - 1, Math.floor((y1 - oy) / dx)), m = new Map<number, { a: number; x: number; y: number; w: number }>()
  if (j1 < j0) return m
  let sum = 0
  scan([shape], false, oy + (j0 + 0.5 / SUB) * dx, dx / SUB, (j1 - j0 + 1) * SUB).forEach((l, k) => {
    const j = j0 + Math.floor(k / SUB)
    for (const [lo, hi] of l) spread(lo, hi, ox, dx, nx, (i, f) => {
      const a = f * dx * h, c = j * nx + i, x = (Math.max(lo, ox + i * dx) + Math.min(hi, ox + (i + 1) * dx)) / 2, y = oy + (j0 + (k + 0.5) / SUB) * dx, e = m.get(c)
      if (!e) m.set(c, { a, x, y, w: f }); else { e.a += a; if (f > e.w) { e.x = x; e.y = y; e.w = f } }
      sum += a
    })
  })
  if (area && sum > 0) for (const e of m.values()) e.a *= area / sum
  return m
}
