// Gehäuse-Geometrie: Unterschale, Deckel und Zusatzteile als geschlossene Körper (manifold-3d).
// Alle Maße in mm, Gehäuse-Lage wie in derive.ts (X = Platinen-x, Y = −Platinen-y, Z = 0 auf der Platinenoberseite).
import type { ManifoldToplevel, Manifold, CrossSection, Mat4, Vec2 as V2 } from 'manifold-3d'
import type { Board, Vec2 } from '../model'
import { distToLoop, polyArea, pointInPoly } from '../geom'
import { textStrokes } from '../export/strokeFont'
import { DIN_RAIL, FANS, FDM, FOOT, INSERT_EXTRA, SCREWS, fanBodyBox } from './tables'
import { deriveCase, pickLength, type Derived, type Opening } from './derive'
import type { CaseAddon, CaseFace, CaseSettings, CaseText, CaseVent } from './types'

export interface CaseMesh { position: Float32Array; index: Uint32Array }
export interface CasePart {
  id: string; name: string; color: string
  role: 'base' | 'lid' | 'extra'
  /** wird beim Öffnen mit dem Deckel angehoben */
  withLid: boolean
  mesh: CaseMesh
  /** Drucklage: 'up' wie eingebaut, 'flip' umgedreht (Deckel: Oberseite aufs Bett), 'side' auf die Seite gelegt */
  print: 'up' | 'flip' | 'side'
  printNote: string
  volume: number
  /** Ergebnis der Gültigkeitsprüfung der Bibliothek ('NoError' = gültiger geschlossener Körper) */
  status: string
}
export interface DomeInfo { key: string; ref?: string; at: Vec2; r: number; hole: number; depth: number; z0: number; z1: number }
export interface ColumnInfo { at: Vec2; r: number }
export interface FaceFrame { o: [number, number, number]; u: [number, number, number]; v: [number, number, number]; n: [number, number, number] }
export interface CaseBuild {
  s: CaseSettings
  derived: Derived
  parts: CasePart[]
  domes: DomeInfo[]
  columns: ColumnInfo[]
  /** Außenmaße Breite (X) × Tiefe (Y) × Höhe (Z) */
  size: { w: number; d: number; h: number }
  bounds: { min: [number, number, number]; max: [number, number, number] }
  faces: Record<CaseFace, FaceFrame>
  /** Innenraum (Platine + Spiel) und Außenkontur in der Ebene */
  cavity: Vec2[][]; outer: Vec2[][]
  lip: { t: number; h: number }
  lidScrew?: { thread: 'M2' | 'M2.5' | 'M3'; length: number; ok: boolean; note: string; clamp: number }
  /** abgeleitete Vorschläge (Lüftungsschlitze über heißen Bauteilen) */
  ventSuggest: CaseVent[]
  notes: string[]
  /** Körper für die Prüfungen (nur innerhalb des Aufrufs gültig) */
  solids: { base: Manifold; lid: Manifold; extras: Manifold[]; /** Lüfterkörper innen (nur bei innen montiertem Lüfter) */ fan?: Manifold }
  wasm: ManifoldToplevel
}

export interface AddonMesh { key: string; position: Float32Array; index: Uint32Array }
export interface BuildOpts { powers?: Record<string, number>; addons?: AddonMesh[] }

const P = (p: Vec2): V2 => [p.x, p.y]
const unP = (p: V2): Vec2 => ({ x: p[0], y: p[1] })
const SEG = 40
const de = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 1 })

export function faceFrames(min: [number, number, number], max: [number, number, number]): Record<CaseFace, FaceFrame> {
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2
  return {
    top: { o: [cx, cy, max[2]], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] },
    bottom: { o: [cx, cy, min[2]], u: [-1, 0, 0], v: [0, 1, 0], n: [0, 0, -1] },
    front: { o: [cx, min[1], cz], u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0] },
    back: { o: [cx, max[1], cz], u: [-1, 0, 0], v: [0, 0, 1], n: [0, 1, 0] },
    left: { o: [min[0], cy, cz], u: [0, -1, 0], v: [0, 0, 1], n: [-1, 0, 0] },
    right: { o: [max[0], cy, cz], u: [0, 1, 0], v: [0, 0, 1], n: [1, 0, 0] },
  }
}
/** Matrix: lokale Flächenkoordinaten (u, v, w = nach außen) → Gehäuse-Lage, verschoben um (du, dv), gedreht um rot° */
export function faceMatrix(f: FaceFrame, du = 0, dv = 0, rot = 0): Mat4 {
  const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  const U = f.u.map((x, i) => c * x + s * f.v[i]), V = f.u.map((x, i) => -s * x + c * f.v[i])
  const O = f.o.map((x, i) => x + du * f.u[i] + dv * f.v[i])
  return [U[0], U[1], U[2], 0, V[0], V[1], V[2], 0, f.n[0], f.n[1], f.n[2], 0, O[0], O[1], O[2], 1]
}
export function applyMat(m: Mat4, x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]
}

export function toMesh(m: Manifold): CaseMesh {
  const g = m.getMesh()
  const np = g.numProp, vp = g.vertProperties, n = vp.length / np
  const position = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) { position[3 * i] = vp[i * np]; position[3 * i + 1] = vp[i * np + 1]; position[3 * i + 2] = vp[i * np + 2] }
  return { position, index: Uint32Array.from(g.triVerts) }
}
/** Dreiecksnetz → Manifold (Ecken an gleicher Stelle werden verschmolzen); undefined, wenn kein geschlossener Körper entsteht */
export function meshToManifold(w: ManifoldToplevel, pos: Float32Array, index: Uint32Array): Manifold | undefined {
  const map = new Map<string, number>(), verts: number[] = [], remap = new Uint32Array(pos.length / 3)
  for (let i = 0; i < pos.length / 3; i++) {
    const k = `${Math.round(pos[3 * i] * 1e4)},${Math.round(pos[3 * i + 1] * 1e4)},${Math.round(pos[3 * i + 2] * 1e4)}`
    let j = map.get(k)
    if (j === undefined) { j = verts.length / 3; map.set(k, j); verts.push(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]) }
    remap[i] = j
  }
  const tri: number[] = []
  for (let i = 0; i < index.length; i += 3) {
    const a = remap[index[i]], b = remap[index[i + 1]], c = remap[index[i + 2]]
    if (a !== b && b !== c && a !== c) tri.push(a, b, c)
  }
  try {
    const mesh = new w.Mesh({ numProp: 3, vertProperties: Float32Array.from(verts), triVerts: Uint32Array.from(tri) })
    mesh.merge()
    const m = new w.Manifold(mesh)
    if (m.status() !== 'NoError' || m.isEmpty()) return undefined
    return m.volume() < 0 ? undefined : m
  } catch { return undefined }
}

/** Abstand eines Punkts zur Kontur (mehrere Konturen) */
const distTo = (p: Vec2, loops: Vec2[][]) => Math.min(...loops.map(l => distToLoop(p, l)))

export async function buildCase(w: ManifoldToplevel, board: Board, s: CaseSettings, opts: BuildOpts = {}): Promise<CaseBuild> {
  const { Manifold: M, CrossSection: CS } = w
  const d = deriveCase(board, s, opts.powers)
  const L = d.levels, notes: string[] = [...d.warnings]
  const ext = (c: CrossSection, z0: number, z1: number) => c.extrude(z1 - z0).translate([0, 0, z0])
  const cyl = (c: Vec2, r: number, z0: number, z1: number, r1 = r, seg = SEG) => M.cylinder(z1 - z0, r, r1, seg).translate([c.x, c.y, z0])
  const disc = (c: Vec2, r: number, seg = SEG) => CS.circle(r, seg).translate([c.x, c.y])
  const U = (xs: Manifold[]) => xs.length ? M.union(xs) : undefined

  // ---------- Grundriss ----------
  const outline = d.outline.length >= 3 ? d.outline : [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
  const boardCS = new CS([outline.map(P)], 'NonZero')
  const rIn = Math.max(0, s.cornerR - s.wall)
  let g = s.clearance, cavity = boardCS.offset(g, 'Round', 2, SEG)
  for (let i = 0; i < 40; i++) {
    cavity = rIn > 0 ? boardCS.offset(g, 'Round', 2, SEG).offset(-rIn, 'Round', 2, SEG).offset(rIn, 'Round', 2, SEG) : boardCS.offset(g, 'Round', 2, SEG)
    const loops = cavity.toPolygons().map(l => l.map(unP))
    const worst = Math.min(...outline.map(p => distTo(p, loops)))
    if (worst >= s.clearance - 0.02 || rIn === 0) break
    g += 0.1
  }
  // Deckelsäulen (verschraubter Deckel) in den Ecken außerhalb der Platine
  const columns: ColumnInfo[] = []
  const lidIns = d.lidInsert
  const rc = lidIns.hole / 2 + Math.max(s.domeWall, lidIns.minWall)
  let cavityExt = cavity
  const hullArea = boardCS.hull().area(), convex = hullArea <= boardCS.area() * 1.02
  if (s.lid === 'screw') {
    const bb = boardCS.bounds(), cx = (bb.min[0] + bb.max[0]) / 2, cy = (bb.min[1] + bb.max[1]) / 2
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const corner = { x: sx < 0 ? bb.min[0] : bb.max[0], y: sy < 0 ? bb.min[1] : bb.max[1] }
      // nächster Punkt des Umrisses zur Bounding-Box-Ecke, dann diagonal nach außen, bis Säule + Spiel frei ist
      let best = outline[0], bd = Infinity
      for (const p of outline) { const dd = Math.hypot(p.x - corner.x, p.y - corner.y); if (dd < bd) { bd = dd; best = p } }
      const dir = { x: sx / Math.SQRT2, y: sy / Math.SQRT2 }
      let k = rc + s.clearance, c = { x: best.x + dir.x * k, y: best.y + dir.y * k }
      for (let i = 0; i < 80 && (distToLoop(c, outline) < rc + s.clearance - 1e-3 || pointInPoly(c.x, c.y, outline)); i++) { k += 0.25; c = { x: best.x + dir.x * k, y: best.y + dir.y * k } }
      // Säule nicht weiter nach außen als nötig: Richtung Platinenmitte schieben, solange frei
      for (let i = 0; i < 40; i++) {
        const v = { x: cx - c.x, y: cy - c.y }, l = Math.hypot(v.x, v.y), t = { x: c.x + v.x / l * 0.25, y: c.y + v.y / l * 0.25 }
        if (distToLoop(t, outline) < rc + s.clearance || pointInPoly(t.x, t.y, outline)) break
        c = t
      }
      columns.push({ at: c, r: rc })
    }
    const discs = columns.map(c => disc(c.at, c.r))
    cavityExt = convex ? CS.hull([cavity, ...discs]) : CS.union([cavity, ...discs])
  }
  const outer = cavityExt.offset(s.wall, 'Round', 2, SEG)
  const lipT = Math.max(FDM.line, Math.floor(s.wall / FDM.line / 2) * FDM.line)
  const lipH = s.lid === 'snap' ? Math.max(s.lipH, 5) : s.lipH
  const outerRing = s.wall - lipT - s.fit
  if (outerRing < 0.8) notes.push(`Außenwand am Falz nur ${outerRing.toFixed(2)} mm – Wandstärke erhöhen.`)

  // ---------- Unterschale ----------
  const zs = L.split
  let base = ext(outer, L.z0, zs).subtract(ext(cavityExt, L.floorTop, zs + 1))
  const inner: Manifold[] = []
  const baseCuts: Manifold[] = [], lidCuts: Manifold[] = [], bothCuts: Manifold[] = []
  // Dome
  const domes: DomeInfo[] = []
  if (d.mount.mode !== 'none') for (const h of d.holes) {
    if (!h.on || !h.thread) continue
    const r = d.mount.domeR, zTopD = -L.T
    inner.push(cyl(h.at, r, L.floorTop - 0.01, zTopD))
    if (s.ribs) {
      const hd = zTopD - L.floorTop, len = Math.min(3, hd), hr = Math.min(hd * 0.6, len)
      if (hr > 0.6) {
        const tri = new CS([[[0, 0], [len + 0.3, 0], [0, hr]]]).extrude(2 * FDM.line).translate([0, 0, -FDM.line]).rotate([90, 0, 0])
        for (const a of [45, 135, 225, 315]) inner.push(tri.translate([r - 0.3, 0, 0]).rotate([0, 0, a]).translate([h.at.x, h.at.y, L.floorTop - 0.01]))
      }
    }
    const hole = d.mount.hole, depth = d.mount.depth
    baseCuts.push(cyl(h.at, hole / 2, zTopD - depth, zTopD + 0.01, hole / 2, 32))
    if (d.mount.mode === 'insert') baseCuts.push(cyl(h.at, hole / 2, zTopD - INSERT_EXTRA.chamfer, zTopD + 0.01, hole / 2 + INSERT_EXTRA.chamfer + 0.01, 32))
    domes.push({ key: h.key, ref: h.ref, at: h.at, r, hole, depth, z0: L.floorTop, z1: zTopD })
  }
  // Deckelsäulen (Unterteil mit Einsatz)
  for (const c of columns) {
    inner.push(cyl(c.at, c.r, L.floorTop - 0.01, zs))
    baseCuts.push(cyl(c.at, lidIns.hole / 2, zs - lidIns.length - INSERT_EXTRA.pocket, zs + 0.01, lidIns.hole / 2, 32))
    baseCuts.push(cyl(c.at, lidIns.hole / 2, zs - INSERT_EXTRA.chamfer, zs + 0.01, lidIns.hole / 2 + INSERT_EXTRA.chamfer + 0.01, 32))
  }
  const cavPrism = ext(cavityExt, L.z0 - 1, zs + 1)
  const innerU = U(inner)
  if (innerU) base = base.add(innerU.intersect(cavPrism))
  // Falz: innere Wandhälfte gehört oben zum Deckel
  base = base.subtract(ext(cavityExt.offset(lipT + s.fit, 'Round', 2, SEG).subtract(cavityExt), zs - lipH - 0.2, zs + 1))

  // ---------- Deckel ----------
  let lid = ext(outer, zs, L.zTop).subtract(ext(cavityExt, zs - 1, L.lidInner))
  lid = lid.add(ext(cavityExt.offset(lipT, 'Round', 2, SEG).subtract(cavityExt), zs - lipH, zs + 0.01))
  let lidScrew: CaseBuild['lidScrew']
  if (columns.length) {
    const sc = SCREWS[lidIns.thread]
    const colLen = L.lidInner - zs
    for (const c of columns) lid = lid.add(cyl(c.at, c.r, zs, L.lidInner + 0.01).intersect(ext(cavityExt, zs - 1, L.zTop)))
    // Klemmlänge im Deckel; darüber Senkung für den Kopf
    const clamp = Math.min(L.zTop - zs, Math.max(3, s.top + 1))
    const cb = L.zTop - zs - clamp
    for (const c of columns) {
      lidCuts.push(cyl(c.at, sc.medium / 2, zs - 0.01, L.zTop + 0.01, sc.medium / 2, 32))
      if (cb > 0.05) lidCuts.push(cyl(c.at, sc.head / 2 + 0.3, L.zTop - cb, L.zTop + 0.01, sc.head / 2 + 0.3, 40))
    }
    const want = clamp + lidIns.length - 0.5
    const len = pickLength(clamp + 0.5 * lidIns.length, want + INSERT_EXTRA.pocket - 0.2)
    lidScrew = { thread: lidIns.thread, length: len ?? Math.round(want), ok: !!len, clamp, note: `Deckel ${de(clamp)} mm geklemmt + Einsatz ${de(lidIns.length)} mm − 0,5 mm = ${de(want)} mm${len ? ` → Normlänge ${len} mm` : ' – keine passende Normlänge'}` }
    void colLen
  }

  // ---------- Schnapphaken ----------
  if (s.lid === 'snap') {
    const loops = cavityExt.toPolygons().map(l => l.map(unP)).sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))
    const loop = loops[0]
    if (loop) {
      const ccw = polyArea(loop) > 0
      const segs = loop.map((a, i) => { const b = loop[(i + 1) % loop.length], dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy); return { a, b, l, t: { x: dx / l, y: dy / l } } }).filter(x => x.l > 12).sort((p, q) => q.l - p.l)
      const pick = segs.length ? [segs[0], segs.find(x => x.t.x * segs[0].t.x + x.t.y * segs[0].t.y < -0.9)].filter(Boolean) as typeof segs : []
      if (pick.length < 2) notes.push('Schnapphaken: keine zwei gegenüberliegenden geraden Wände ≥ 12 mm gefunden – Deckel verschrauben.')
      const hw = 4, noseD = 0.5, zb = zs - lipH + 0.3
      for (const sg of pick) {
        const n = ccw ? { x: sg.t.y, y: -sg.t.x } : { x: -sg.t.y, y: sg.t.x }
        const mid = { x: (sg.a.x + sg.b.x) / 2, y: (sg.a.y + sg.b.y) / 2 }
        // lokale Lage: x = nach außen (n), y = längs (t), z = z
        const m: Mat4 = [n.x, n.y, 0, 0, sg.t.x, sg.t.y, 0, 0, 0, 0, 1, 0, mid.x, mid.y, 0, 1]
        // Schlitze links/rechts machen den Lippenabschnitt zur Feder
        for (const sy of [-1, 1]) lidCuts.push(M.cube([lipT + 0.4, 0.6, lipH + 0.01], false).translate([-0.2, sy > 0 ? hw : -hw - 0.6, zs - lipH - 0.01]).transform(m))
        const nose = new CS([[[lipT - 0.05, zb], [lipT + noseD, zb + noseD], [lipT + noseD, zb + 1.0], [lipT - 0.05, zb + 1.0]]]).extrude(2 * hw - 1).translate([0, 0, -(hw - 0.5)]).rotate([90, 0, 0])
        lid = lid.add(nose.transform(m))
        // Fenster in der Unterschale für die Nase
        baseCuts.push(M.cube([s.wall + 1, 2 * hw + 1, 1.0 + 0.3], false).translate([lipT, -hw - 0.5, zb - 0.15]).transform(m))
      }
    }
  }

  // ---------- Öffnungen ----------
  const extras: { id: string; name: string; solid: Manifold; withLid: boolean; print: CasePart['print']; note: string; color?: string }[] = []
  for (const o of d.openings) {
    if (!o.on) continue
    if (o.kind === 'side' && o.n && o.t && o.width) {
      const m: Mat4 = [o.n.x, o.n.y, 0, 0, o.t.x, o.t.y, 0, 0, 0, 0, 1, 0, o.c.x, o.c.y, 0, 1]
      const z0 = Math.max(o.z0, L.floorTop + 0.01)
      bothCuts.push(M.cube([60, o.width, o.z1 - z0], false).translate([0, -o.width / 2, z0]).transform(m))
      if (o.strain) {
        // Kabelbinderhalter außen unter der Öffnung: Keil mit 45°-Unterseite (stützenfrei), senkrechter Schlitz
        const outerDist = distOut(o.c, o.n, cavityExt, s.wall)
        const ztop = z0 - 0.5, hgt = Math.min(8, ztop - L.z0 - 0.5)
        if (hgt > 3) {
          const dep = Math.min(6, hgt)
          const wedge = new CS([[[0, ztop - dep], [dep, ztop], [0, ztop]]]).extrude(Math.max(8, o.width)).translate([0, 0, -Math.max(8, o.width) / 2]).rotate([90, 0, 0])
          let br = wedge.translate([outerDist - 0.01, 0, 0]).transform(m)
          br = br.subtract(M.cube([1.8, 4.2, 20], false).translate([outerDist + dep * 0.45, -2.1, ztop - 15]).transform(m))
          extras.push({ id: 'strain:' + o.ref, name: 'Zugentlastung ' + o.ref, solid: br, withLid: false, print: 'up', note: 'mit der Unterschale gedruckt' })
        }
      }
      continue
    }
    const z0 = Math.max(o.z0, zs + 0.01), z1 = L.zTop + 1
    if (o.d) {
      const cut = cyl(o.c, o.d / 2, z0, z1, o.d / 2, 32)
      lidCuts.push(cut)
      const free = L.lidInner - o.partTop
      if (o.what === 'led' && o.mode === 'pipe') {
        const dp = o.d - 0.3, zb = o.partTop + 0.3
        let pipe = cyl(o.c, dp / 2, zb, L.zTop + 0.4, dp / 2, 32)
        // Kragen unter dem Deckel hält den Lichtleiter; er sitzt oben am Schaft. Unterseite als 45°-Kegel, damit das Teil
        // aufrecht (Schaft unten auf dem Bett) ohne frei hängenden Ring druckbar ist
        const wc = Math.min(1.2, free - 1.15)
        if (wc >= 0.4) pipe = pipe.add(cyl(o.c, dp / 2 + wc, L.lidInner - 0.85, L.lidInner - 0.05, dp / 2 + wc, 32)).add(cyl(o.c, dp / 2, L.lidInner - 0.85 - wc, L.lidInner - 0.85 + 0.01, dp / 2 + wc + 0.01, 32))
        extras.push({ id: 'pipe:' + o.ref, name: 'Lichtleiter ' + o.ref, solid: pipe, withLid: true, print: 'up', note: 'aufrecht, Schaftende aufs Bett (Kragen oben, Unterseite 45° – stützenfrei; kleine Auflage: Brim) – transparentes/naturfarbenes Filament', color: '#f4f1d0' })
      }
      if (o.what === 'switch' && o.mode === 'cap') {
        const ds = o.d - 0.4, zb = o.partTop + 0.2
        let cap = cyl(o.c, ds / 2, zb, L.zTop + 1.5, ds / 2, 40)
        const wc = Math.min(1.5, free - 1.25)
        if (wc >= 0.4) cap = cap.add(cyl(o.c, ds / 2 + wc, L.lidInner - 1.05, L.lidInner - 0.05, ds / 2 + wc, 40)).add(cyl(o.c, ds / 2, L.lidInner - 1.05 - wc, L.lidInner - 1.05 + 0.01, ds / 2 + wc + 0.01, 40))
        extras.push({ id: 'cap:' + o.ref, name: 'Tastenkappe ' + o.ref, solid: cap, withLid: true, print: 'up', note: 'aufrecht, Unterseite des Schafts aufs Bett (Kragen oben, Unterseite 45° – stützenfrei)', color: s.colors.accent })
      }
    } else if (o.hl && o.hw) {
      lidCuts.push(ext(CS.square([2 * o.hl, 2 * o.hw], true).rotate(o.rot ?? 0).translate(P(o.c)), z0, z1))
    }
  }

  // ---------- Flächen ----------
  const bb0 = outer.bounds()
  const min: [number, number, number] = [bb0.min[0], bb0.min[1], L.z0], max: [number, number, number] = [bb0.max[0], bb0.max[1], L.zTop]
  const faces = faceFrames(min, max)
  const thick = (f: CaseFace) => f === 'top' ? s.top : f === 'bottom' ? s.floor : s.wall
  const hostOf = (f: CaseFace, v: number): 'base' | 'lid' => f === 'top' ? 'lid' : f === 'bottom' ? 'base' : (faces[f].o[2] + v > zs ? 'lid' : 'base')
  // Lüftungsschlitze
  const ventSuggest = suggestVents(d, faces, s)
  if (s.ventsOn) for (const v of s.vents) {
    const slot = ventCS(w, v)
    if (!slot) continue
    bothCuts.push(slot.extrude(thick(v.face) + 1.5).translate([0, 0, -thick(v.face) - 1]).transform(faceMatrix(faces[v.face], v.u, v.v)))
  }
  // Lüfter
  let fanBody: Manifold | undefined
  if (s.fan?.on) {
    const fd = FANS[s.fan.size]
    if (fd) {
      const ff = faces[s.fan.face], m = faceMatrix(ff, s.fan.u, s.fan.v)
      const t = thick(s.fan.face) + 1.5
      bothCuts.push(CS.circle(s.fan.size / 2 - 1, 64).extrude(t).translate([0, 0, -t + 0.5]).transform(m))
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) bothCuts.push(CS.circle(fd.screw / 2, 24).translate([a * fd.holes / 2, b * fd.holes / 2]).extrude(t).translate([0, 0, -t + 0.5]).transform(m))
      // Lüfterkörper innen hinter der Wand (für die Kollisionsprüfung); außen aufgesetzt belegt er keinen Innenraum
      if (s.fan.mount !== 'outside') {
        const bx = fanBodyBox(s.fan, ff, thick(s.fan.face))
        fanBody = M.cube([bx.max[0] - bx.min[0], bx.max[1] - bx.min[1], bx.max[2] - bx.min[2]], false).translate(bx.min)
      }
    }
  }
  // Beschriftung
  const raisedInto: { base: Manifold[]; lid: Manifold[] } = { base: [], lid: [] }
  for (const t of s.texts) {
    const cs = textCS(w, t)
    if (!cs) continue
    const m = faceMatrix(faces[t.face], t.u, t.v, t.rot)
    const host = hostOf(t.face, t.v)
    if (t.mode === 'raised') {
      const solid = cs.extrude(t.depth + 0.05).translate([0, 0, -0.05]).transform(m)
      if (t.separate) extras.push({ id: 'text:' + t.id, name: `Schrift „${t.text}"`, solid, withLid: host === 'lid', print: host === 'lid' && t.face === 'top' ? 'flip' : 'up', note: 'eigener Körper für Mehrfarbdruck', color: s.colors.accent })
      else raisedInto[host].push(solid)
    } else {
      const cut = cs.extrude(t.depth + 0.2).translate([0, 0, -t.depth]).transform(m)
      bothCuts.push(cut)
      if (t.separate) extras.push({ id: 'text:' + t.id, name: `Schrift „${t.text}" (Einlage)`, solid: cs.extrude(t.depth).translate([0, 0, -t.depth]).transform(m), withLid: host === 'lid', print: host === 'lid' && t.face === 'top' ? 'flip' : 'up', note: 'Einlage bündig in der Vertiefung – Mehrfarbdruck', color: s.colors.accent })
    }
  }
  // Füße: Mulden im Boden
  if (s.feet.on) {
    const loops = outer.toPolygons().map(l => l.map(unP))
    const fr = FOOT.d / 2 + 0.25, ins = Math.max(s.feet.inset, fr + 1)
    const c = { x: (bb0.min[0] + bb0.max[0]) / 2, y: (bb0.min[1] + bb0.max[1]) / 2 }
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      let p = { x: sx < 0 ? bb0.min[0] + ins : bb0.max[0] - ins, y: sy < 0 ? bb0.min[1] + ins : bb0.max[1] - ins }
      for (let i = 0; i < 60 && (!loops.some(l => pointInPoly(p.x, p.y, l)) || distTo(p, loops) < fr + 1); i++) p = { x: p.x + (c.x - p.x) * 0.05, y: p.y + (c.y - p.y) * 0.05 }
      baseCuts.push(cyl(p, fr, L.z0 - 0.1, L.z0 + 0.6, fr, 40))
    }
  }
  // Wandlaschen
  if (s.tabs.on) {
    const cy = (bb0.min[1] + bb0.max[1]) / 2, tw = s.tabs.width, out = s.tabs.hole + 6
    for (const sx of [-1, 1]) {
      const x0 = sx < 0 ? bb0.min[0] - out : bb0.max[0] - 1
      const plate = CS.square([out + 1, tw], false).translate([x0, cy - tw / 2]).add(disc({ x: sx < 0 ? bb0.min[0] - out : bb0.max[0] + out, y: cy }, tw / 2))
      let tab = ext(plate, L.z0, L.z0 + 3)
      tab = tab.subtract(cyl({ x: sx < 0 ? bb0.min[0] - out / 2 - 0.5 : bb0.max[0] + out / 2 + 0.5, y: cy }, s.tabs.hole / 2, L.z0 - 1, L.z0 + 4, s.tabs.hole / 2, 32))
      raisedInto.base.push(tab.subtract(ext(cavityExt, L.z0 - 1, L.z0 + 5)))
    }
  }
  // Hutschienen-Clip (eigenes Teil, mit zwei Schrauben von innen durch den Boden)
  if (s.din.on) {
    const cx = (bb0.min[0] + bb0.max[0]) / 2, cy = (bb0.min[1] + bb0.max[1]) / 2
    const clip = dinClip(w).translate([cx, cy, L.z0])
    extras.push({ id: 'din', name: 'Hutschienen-Clip TS35', solid: clip, withLid: false, print: 'side', note: 'auf der Seite liegend drucken (Profil steht senkrecht, ohne Stützen); Clip-Maße sind Startwerte – Probedruck', color: s.colors.base })
    for (const sy of [-1, 1]) baseCuts.push(cyl({ x: cx, y: cy + sy * 8 }, SCREWS.M3.medium / 2, L.z0 - 1, L.floorTop + 0.1, SCREWS.M3.medium / 2, 32))
  }

  // ---------- Anbauteile aus STEP ----------
  for (const a of s.addons) {
    const mesh = opts.addons?.find(x => x.key === a.key)
    if (!mesh) { notes.push(`Anbauteil ${a.name}: STEP-Daten fehlen oder noch nicht gelesen.`); continue }
    const m = faceMatrix(faces[a.face], a.u, a.v, a.rot)
    const solid = meshToManifold(w, mesh.position, mesh.index)
    const host = hostOf(a.face, a.v)
    if (solid) {
      const placed = solid.transform(m)
      if (a.merge) raisedInto[host].push(placed)
      else extras.push({ id: 'addon:' + a.id, name: a.name, solid: placed, withLid: host === 'lid', print: 'up', note: 'Anbauteil aus STEP – Drucklage im Slicer wählen' })
    } else {
      notes.push(`Anbauteil ${a.name}: Das STEP-Netz ist kein geschlossener Körper – es wird nur angezeigt und als eigenes Teil ohne Vereinigung exportiert.`)
      extras.push({ id: 'addon:' + a.id, name: a.name, solid: meshAsIs(w, mesh, m) ?? M.cube(0.01), withLid: host === 'lid', print: 'up', note: 'nicht geschlossenes Netz' })
    }
  }

  // ---------- zusammensetzen ----------
  if (raisedInto.base.length) base = base.add(M.union(raisedInto.base))
  if (raisedInto.lid.length) lid = lid.add(M.union(raisedInto.lid))
  const cutB = U([...baseCuts, ...bothCuts]), cutL = U([...lidCuts, ...bothCuts])
  if (cutB) base = base.subtract(cutB)
  if (cutL) lid = lid.subtract(cutL)
  // Zusatzteile aus der Unterschale (Zugentlastung) gehören zur Unterschale
  for (const e of extras.filter(x => x.id.startsWith('strain:'))) base = base.add(e.solid)
  const extrasOut = extras.filter(x => !x.id.startsWith('strain:'))

  const mk = (id: string, name: string, solid: Manifold, role: CasePart['role'], withLid: boolean, color: string, print: CasePart['print'], printNote: string): CasePart =>
    ({ id, name, color, role, withLid, mesh: toMesh(solid), print, printNote, volume: solid.volume(), status: solid.isEmpty() ? 'Empty' : solid.status() })
  const parts: CasePart[] = [
    mk('base', 'Unterschale', base, 'base', false, s.colors.base, 'up', 'Boden aufs Bett – Wände und Dome ohne Stützen'),
    mk('lid', 'Deckel', lid, 'lid', true, s.colors.lid, 'flip', 'umgedreht, Oberseite aufs Bett – Falz und Säulen zeigen nach oben'),
    ...extrasOut.map(e => mk(e.id, e.name, e.solid, 'extra', e.withLid, e.color ?? s.colors.accent, e.print, e.note))
  ]
  const bb = { min, max }
  return {
    s, derived: d, parts, domes, columns, size: { w: max[0] - min[0], d: max[1] - min[1], h: max[2] - min[2] }, bounds: bb, faces,
    cavity: cavity.toPolygons().map(l => l.map(unP)), outer: outer.toPolygons().map(l => l.map(unP)),
    lip: { t: lipT, h: lipH }, lidScrew, ventSuggest, notes,
    solids: { base, lid, extras: extrasOut.map(e => e.solid), ...(fanBody ? { fan: fanBody } : {}) }, wasm: w
  }
}

/** Abstand vom Punkt c entlang n bis zur Außenseite der Wand */
function distOut(c: Vec2, n: Vec2, cavityExt: CrossSection, wall: number): number {
  const loops = cavityExt.toPolygons().map(l => l.map(unP))
  let t = 0
  for (; t < 200; t += 0.1) if (!loops.some(l => pointInPoly(c.x + n.x * t, c.y + n.y * t, l))) break
  return t + wall
}

function meshAsIs(w: ManifoldToplevel, mesh: AddonMesh, m: Mat4): Manifold | undefined {
  // Nicht geschlossene Netze lassen sich nicht als Körper führen – Hülle als Ersatz für Export und Kollision
  const pts: [number, number, number][] = []
  for (let i = 0; i < mesh.position.length; i += 3) pts.push(applyMat(m, mesh.position[i], mesh.position[i + 1], mesh.position[i + 2]))
  try { return pts.length >= 4 ? w.Manifold.hull(pts) : undefined } catch { return undefined }
}

/** Schlitzreihe als Querschnitt (lokale u/v-Ebene der Fläche) */
export function ventCS(w: ManifoldToplevel, v: CaseVent): CrossSection | undefined {
  const { CrossSection: CS } = w
  if (v.n < 1 || v.w <= 0 || v.l <= v.w) return undefined
  const slots: CrossSection[] = []
  for (let i = 0; i < v.n; i++) {
    const off = (i - (v.n - 1) / 2) * v.pitch
    const r = v.w / 2, half = v.l / 2 - r
    const s = CS.hull([CS.circle(r, 16).translate([-half, 0]), CS.circle(r, 16).translate([half, 0])])
    slots.push(v.along === 'u' ? s.translate([0, off]) : s.rotate(90).translate([off, 0]))
  }
  return CS.union(slots)
}

/** Text in Strichschrift als Querschnitt (lokale u/v-Ebene, lesbar von außen) */
export function textCS(w: ManifoldToplevel, t: CaseText): CrossSection | undefined {
  const { CrossSection: CS } = w
  if (!t.text.trim()) return undefined
  const st = textStrokes({ layer: 'F.SilkS', text: t.text, at: { x: 0, y: 0 }, rot: 0, size: t.size, thickness: Math.max(0.9, t.size * 0.14), mirror: false, justify: 'center' })
  const r = st.width / 2
  const pieces: CrossSection[] = []
  for (const line of st.lines) {
    const pts = line.map(p => [p.x, -p.y] as V2)
    if (pts.length === 1) pieces.push(CS.circle(r, 12).translate(pts[0]))
    for (let i = 0; i + 1 < pts.length; i++) pieces.push(CS.hull([CS.circle(r, 12).translate(pts[i]), CS.circle(r, 12).translate(pts[i + 1])]))
  }
  return pieces.length ? CS.union(pieces) : undefined
}

/** Clip für Hutschiene TS 35: Profil in der Y-Z-Ebene, längs X extrudiert; Oberseite (z = 0) liegt am Gehäuseboden an */
function dinClip(w: ManifoldToplevel): Manifold {
  const { CrossSection: CS, Manifold: M } = w
  const W = 20, half = DIN_RAIL.width / 2, fl = DIN_RAIL.flange + 0.3
  const plate = CS.square([44, 3]).translate([-22, -3])
  const fixedPost = CS.square([2.2, fl]).translate([-half - 2.7, -3 - fl])
  const fixedLip = CS.square([3.9, 1.2]).translate([-half - 2.7, -3 - fl - 1.2])
  const springPost = CS.square([1.4, fl]).translate([half + 0.5, -3 - fl])
  const springLip = new CS([[[half - 1.2, -3 - fl], [half + 1.9, -3 - fl], [half + 1.9, -3 - fl - 1.5]]], 'NonZero')
  const tab = CS.square([3, 4]).translate([22 - 3, -3 - 4 + 3])
  let prof = CS.union([plate, fixedPost, fixedLip, springPost, springLip, tab])
  // Feder: Platte zum Ende hin dünn, damit der Rasthaken nachgibt
  prof = prof.subtract(CS.square([10.5, 1.6]).translate([half - 6.5, -1.6]))
  // Profil (y, z) → Körper: extrudieren längs der Profilnormalen, dann so drehen, dass die Extrusion entlang X läuft
  let m = prof.extrude(W).translate([0, 0, -W / 2])          // (y, z, x)
  m = m.transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1])
  // Schraublöcher (Kernloch für gewindeformende M3) – Lage wie die Bohrungen im Boden
  for (const sy of [-1, 1]) m = m.subtract(M.cylinder(10, SCREWS.M3.d * 0.4, SCREWS.M3.d * 0.4, 24).translate([0, sy * 8, -9]))
  return m
}

/** Schlitzvorschläge: über heißen Bauteilen im Deckel, dazu Zuluft unten an der nächstgelegenen Seite */
function suggestVents(d: Derived, faces: Record<CaseFace, FaceFrame>, s: CaseSettings): CaseVent[] {
  if (!d.hot.length) return []
  const tot = d.hot.reduce((a, h) => a + h.power, 0)
  const c = { x: d.hot.reduce((a, h) => a + h.c.x * h.power, 0) / tot, y: d.hot.reduce((a, h) => a + h.c.y * h.power, 0) / tot }
  const ft = faces.top
  const out: CaseVent[] = [{ id: 'auto-top', face: 'top', u: c.x - ft.o[0], v: c.y - ft.o[1], n: 5, w: 1.6, l: 14, pitch: 3.6, along: 'u', auto: true }]
  // nächste Seitenwand für Zuluft, knapp über dem Boden
  const dists: [CaseFace, number][] = [['front', c.y - faces.front.o[1]], ['back', faces.back.o[1] - c.y], ['left', c.x - faces.left.o[0]], ['right', faces.right.o[0] - c.x]]
  const [face] = dists.sort((a, b) => a[1] - b[1])[0]
  const f = faces[face], vLow = d.levels.floorTop + 1.5 + 1.6 - f.o[2]
  const u = face === 'front' ? c.x - f.o[0] : face === 'back' ? -(c.x - f.o[0]) : face === 'left' ? -(c.y - f.o[1]) : c.y - f.o[1]
  if (d.levels.split - d.levels.floorTop > 8) out.push({ id: 'auto-side', face, u, v: vLow + 1.6, n: 2, w: 1.6, l: 14, pitch: 3.2, along: 'u', auto: true })
  void s
  return out
}

export type { Opening }
