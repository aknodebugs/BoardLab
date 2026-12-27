// Gehäuse-Geometrie: Unterschale, Deckel und Zusatzteile als geschlossene Körper (manifold-3d).
// Alle Maße in mm, Gehäuse-Lage wie in derive.ts (X = Platinen-x, Y = −Platinen-y, Z = 0 auf der Platinenoberseite).
import type { ManifoldToplevel, Manifold, CrossSection, Mat4, Vec2 as V2 } from 'manifold-3d'
import type { Board, Vec2 } from '../model'
import { distToLoop, polyArea, pointInPoly } from '../geom'
import { textStrokes } from '../export/strokeFont'
import { CLIP_SCREW, FANS, FDM, FOOT, INSERT_EXTRA, SCREWS, fanBodyBox } from './tables'
import { HOOK, clipScrewLength, dinClip, placeClip, placeHooks, placeTabs, stripsMeet, type Strip } from './mounts'
import { lipBand, lipHeight, boxCorners, deriveCase, distToBox, pickLength, type Derived, type Opening } from './derive'
import { boardRests, caseBoard, caseShape, chamferRing, fitSides, overhanging, placePosts, type Rest } from './fit'
import { penOf, placeLabels, suggestVents } from './labels'
import type { CaseCut, CaseFace, CaseSettings, CaseText, CaseVent } from './types'
import type { SnapInfo } from './bodyChecks'

export interface CaseMesh { position: Float32Array; index: Uint32Array }
export interface CasePart {
  id: string; name: string; color: string
  role: 'base' | 'lid' | 'extra'
  /** wird beim Öffnen mit dem Deckel angehoben */
  withLid: boolean
  mesh: CaseMesh
  /** Drucklage: 'up' wie eingebaut, 'flip' umgedreht (Deckel: Oberseite aufs Bett), 'side' auf die Seite gelegt (X nach oben), 'turn' ebenso mit Y nach oben */
  print: 'up' | 'flip' | 'side' | 'turn'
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
  /** Hülle aller Teile in Einbaulage, also mit Wandlaschen, Hutschienen-Clip, Kappen und Anbauteilen */
  full: { w: number; d: number; h: number }
  bounds: { min: [number, number, number]; max: [number, number, number] }
  faces: Record<CaseFace, FaceFrame>
  /** Innenraum (Platine + Spiel) und Außenkontur in der Ebene */
  cavity: Vec2[][]; outer: Vec2[][]
  lip: { t: number; h: number }
  lidScrew?: { thread: 'M2' | 'M2.5' | 'M3'; length: number; ok: boolean; note: string; clamp: number }
  /** abgeleitete Vorschläge (Lüftungsschlitze über heißen Bauteilen) */
  ventSuggest: CaseVent[]
  notes: string[]
  /** Auflagerippen am Rand, wenn die Platine nicht verschraubt ist; top = mit Niederhalter im Deckel */
  rests: { at: Vec2; top: boolean }[]
  /** Schnapphaken, Klebefüße und Hutschienen-Clip, wie sie gebaut wurden */
  snaps: SnapInfo[]; feet: Vec2[]; clip?: { screws: Vec2[]; length: number }
  /** Seitenöffnungen, deren Steckertasche weggelassen wurde, weil daneben nur eine dünne Wand bliebe (soundCase) */
  noPocket: string[]
  /** offene Teile der Lüftungsschlitze je Schlitzreihe, wie gebaut: Fläche (mm²), Mitte und Ausdehnung auf der Fläche */
  ventOpen: Record<string, VentPiece[]>
  /** Schnapphaken gewünscht, aber kein Platz: Deckel verschraubt */
  unsnapped?: boolean
  /** Platine links unten in Gehäuse-Lage: Nullpunkt der Ortsangaben wie im Layout (y nach oben) */
  origin: Vec2
  /** Eckenradius, wenn der eingestellte nicht geht; Schrift, die flacher eingelassen ist als eingestellt */
  cornerR?: number; shallow: { text: string; want: number; got: number }[]
  /** Schrift, die nicht ganz auf der Wand liegt: Anteil (0…1), der neben ihr oder hinter einer Deckelsäule verschwindet */
  hidden: { text: string; part: number; post: boolean }[]
  /** Körper für die Prüfungen (nur innerhalb des Aufrufs gültig) */
  solids: { base: Manifold; lid: Manifold; extras: Manifold[]; /** Lüfterkörper innen (nur bei innen montiertem Lüfter) */ fan?: Manifold }
  wasm: ManifoldToplevel
}

export interface VentPiece { area: number; u: number; v: number; du: number; dv: number }
export interface AddonMesh { key: string; position: Float32Array; index: Uint32Array }
export interface BuildOpts { powers?: Record<string, number>; addons?: AddonMesh[]; /** Öffnungen (key) ohne Steckertasche */ noPocket?: string[] }

const P = (p: Vec2): V2 => [p.x, p.y]
const unP = (p: V2): Vec2 => ({ x: p[0], y: p[1] })
const SEG = 40
/** Auflagerippen am Platinenrand: halbe Breite, Auflage auf der Platine, Luft unter dem Gegenstück im Deckel (Startwerte) */
const REST = { half: 2.5, deep: 1.8, gap: 0.15 }
const BAND_NOTE = 'Lüftungsschlitze enden an der Trennfuge: Dort steckt der Deckel in der Unterschale, die Wand muss ganz bleiben. Schlitze höher oder tiefer setzen, sonst fehlt Fläche für die Luft.'
const SLOT_NOTE = 'Lüftungsschlitze enden vor Wänden, Domen, Säulen und Schrauben, damit dort Material bleibt.'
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
  const bd = caseBoard(board), d = deriveCase(bd, s, opts.powers)
  const L = d.levels, notes: string[] = [...d.warnings]
  // Ein leerer Querschnitt gibt beim Ziehen einen ungültigen Körper, der jedes Teil löscht, mit dem man ihn vereinigt
  const none = M.cube(1).subtract(M.cube(3, true))
  const ext = (c: CrossSection, z0: number, z1: number) => c.isEmpty() || z1 - z0 < 1e-9 ? none : c.extrude(z1 - z0).translate([0, 0, z0])
  const cyl = (c: Vec2, r: number, z0: number, z1: number, r1 = r, seg = SEG) => M.cylinder(z1 - z0, r, r1, seg).translate([c.x, c.y, z0])
  const disc = (c: Vec2, r: number, seg = SEG) => CS.circle(r, seg).translate([c.x, c.y])
  const U = (xs: Manifold[]) => xs.length ? M.union(xs) : undefined

  // ---------- Grundriss ----------
  const outline = d.outline.length >= 3 ? d.outline : [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
  const shape = d.outline.length >= 3 ? caseShape(d, s.shape) : { loop: outline, rect: true }
  // überstehende Bauteile ohne Seitenöffnung gehören mit in den Innenraum
  const over = overhanging(d).map(c => new CS([c.map(P)], 'NonZero')), plan = over.length ? CS.union([new CS([shape.loop.map(P)], 'NonZero'), ...over]) : new CS([shape.loop.map(P)], 'NonZero')
  const pb = plan.bounds(), boardCS = over.length && shape.rect ? CS.square([pb.max[0] - pb.min[0], pb.max[1] - pb.min[1]]).translate([pb.min[0], pb.min[1]]) : plan
  const rWant = Math.max(0, s.cornerR - s.wall)
  let rIn = Math.min(rWant, Math.min(pb.max[0] - pb.min[0], pb.max[1] - pb.min[1]) / 2 + s.clearance), cavity = boardCS.offset(s.clearance, 'Round', 2, SEG)
  // Geht die Platine mit diesem Radius nicht hinein, wird er kleiner
  for (let fits = rIn === 0; !fits; rIn = fits ? rIn : rIn < 0.5 ? 0 : rIn * 0.8) {
    if (rIn === 0) { cavity = boardCS.offset(s.clearance, 'Round', 2, SEG); break }
    const tryIt = (g: number) => {
      cavity = boardCS.offset(g, 'Round', 2, SEG).offset(-rIn, 'Round', 2, SEG).offset(rIn, 'Round', 2, SEG)
      const loops = cavity.toPolygons().map(l => l.map(unP))
      return loops.length > 0 && outline.every(p => distTo(p, loops) >= s.clearance - 0.02 && loops.some(l => pointInPoly(p.x, p.y, l) || distToLoop(p, l) < 0.02))
    }
    // Hilft auch der größte Zuschlag nicht, die kleineren gar nicht erst versuchen
    if (tryIt(s.clearance + 3.9)) for (let i = 0; i < 40 && !fits; i++) fits = tryIt(s.clearance + 0.1 * i)
  }
  const lidIns = d.lidInsert, lipT = Math.max(FDM.line, Math.floor(s.wall / FDM.line / 2) * FDM.line)
  const lipH = lipHeight(s, L)
  const loopsOf = (c: CrossSection) => c.toPolygons().map(l => l.map(unP)).sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))
  // Punktreihen im Mikrometerabstand (Rundungen auf Rundungen) stören beim Fasen und im STEP: höchstens 0,01 mm neben der Kontur glätten
  const cavLoop = loopsOf(cavity)[0]
  cavity = cavity.simplify(0.01)
  const wallCS = cavity.offset(s.wall, 'Round', 2, SEG).simplify(0.01), wallLoop = loopsOf(wallCS)[0]
  // Rücksprung der Stecker und Taschen für die Gegenstecker (vor den Säulen: diese halten den Platz frei)
  fitSides(bd, d, (c, n) => distOut(c, n, cavity, s.wall), lipT, s.pockets, s.wall, (o, k) => innerSpan(o, k, cavity.toPolygons().map(l => l.map(unP))), opts.noPocket)
  // Endet ein Ausschnitt knapp unter der Trennfuge, bliebe darüber nur ein dünner Steg: bis zur Fuge öffnen
  for (const o of d.openings) if (o.on && o.kind === 'side') {
    const zc = (o.z0 + o.z1) / 2
    if (o.pocket && zc + o.pocket.h / 2 < L.split && zc + o.pocket.h / 2 > L.split - 1) o.pocket.h = 2 * (L.split - zc)
    if (o.z1 < L.split && o.z1 > L.split - 1) o.z1 = L.split
  }
  // Deckelsäulen (verschraubter Deckel) außen an den Ecken: Die Wand bleibt nah an der Platine, Stecker reichen bis nach außen
  const columns: ColumnInfo[] = []
  let outer = wallCS
  if (s.lid === 'screw' && cavLoop) {
    const sc = SCREWS[lidIns.thread], rc = Math.max(lidIns.hole / 2 + Math.max(s.domeWall, lidIns.minWall), sc.head / 2 + 1.5)
    // zwischen Schraubloch und Innenraum: Falz und Mindestwand; um die Senkung des Kopfs zwei Linien
    const posts = placePosts(cavLoop, d.openings, rc, Math.max(lidIns.hole / 2 + lidIns.minWall + lipT + s.fit, sc.head / 2 + 0.3 + 2 * FDM.line))
    for (const q of posts) columns.push({ at: q.at, r: rc })
    if (posts.some(q => q.blocked)) notes.push('Eine Deckelsäule steht vor einer Seitenöffnung: Neben den Steckern ist kein freier Platz. Stecker versetzen, Öffnung ausschalten oder Schnapphaken wählen.')
    outer = CS.union([wallCS, ...posts.map(q => CS.hull([disc(q.at, rc), disc(q.foot, rc)]))]).offset(1.5, 'Round', 2, SEG).offset(-1.5, 'Round', 2, SEG).simplify(0.01)
  }
  const outerRing = s.wall - lipT - s.fit
  if (outerRing < 0.8) notes.push(`Außenwand am Falz nur ${outerRing.toFixed(2)} mm – Wandstärke erhöhen.`)

  const outerLoops = loopsOf(outer)
  // die Flächen liegen in der Wand, die Deckelsäulen stehen davor
  const bb0 = outer.bounds(), wb = wallCS.bounds()
  const min: [number, number, number] = [bb0.min[0], bb0.min[1], L.z0], max: [number, number, number] = [bb0.max[0], bb0.max[1], L.zTop]
  const faces = faceFrames([wb.min[0], wb.min[1], L.z0], [wb.max[0], wb.max[1], L.zTop])

  /** Deckelsäulen vor einer Seitenwand: Was dort in die Wand geschnitten wird, landet im Material. null = keine */
  const postsBefore = new Map<CaseFace, Manifold | null>()
  const behindPosts = (face: CaseFace): Manifold | null => {
    if (face === 'top' || face === 'bottom' || !columns.length) return null
    const had = postsBefore.get(face); if (had !== undefined) return had
    const f = faces[face], at = (u: number, n: number): V2 => [f.o[0] + f.u[0] * u + f.n[0] * n, f.o[1] + f.u[1] * u + f.n[1] * n], box = (u0: number, u1: number, n0: number, n1: number) => new CS([[at(u0, n0), at(u1, n0), at(u1, n1), at(u0, n1)]], 'NonZero')
    const strips = outer.intersect(box(-4e3, 4e3, 0.15, 4e3)).decompose().map(c => { const us = c.toPolygons().flat().map(p => (p[0] - f.o[0]) * f.u[0] + (p[1] - f.o[1]) * f.u[1]); return box(Math.min(...us) - 0.3, Math.max(...us) + 0.3, -s.wall - 2, 60) })
    const m = strips.length ? ext(CS.union(strips), L.z0 - 5, L.zTop + 5) : null
    postsBefore.set(face, m)
    return m
  }

  // ---------- Unterschale ----------
  const zs = L.split
  let base = ext(outer, L.z0, zs).subtract(ext(cavity, L.floorTop, zs + 1))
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
  // Deckelsäulen (Unterteil mit Einsatz): der Körper gehört schon zur Außenkontur
  for (const c of columns) {
    baseCuts.push(cyl(c.at, lidIns.hole / 2, zs - lidIns.length - INSERT_EXTRA.pocket, zs + 0.01, lidIns.hole / 2, 32))
    baseCuts.push(cyl(c.at, lidIns.hole / 2, zs - INSERT_EXTRA.chamfer, zs + 0.01, lidIns.hole / 2 + INSERT_EXTRA.chamfer + 0.01, 32))
  }
  // Platine ohne Verschraubung: Rippen am Rand tragen sie, Gegenstücke im Deckel halten sie unten
  const rests: Rest[] = s.rest && !domes.length && d.outline.length >= 3 ? boardRests(bd, d, cavLoop, s.clearance, REST.half, REST.deep) : []
  const restCS = (q: Rest) => { const a = { x: q.p.x - q.n.x * (s.clearance + 1), y: q.p.y - q.n.y * (s.clearance + 1) }, len = s.clearance + 1 + REST.deep; return new CS([[[0, -REST.half], [len, -REST.half], [len, REST.half], [0, REST.half]]]).rotate(Math.atan2(q.n.y, q.n.x) * 180 / Math.PI).translate(P(a)) }
  /** im Innenraum bis z1, außerhalb der Falzhöhe zusätzlich mit der Wand verbunden */
  const rib = (q: Rest, z0: number, z1: number, w0: number, w1: number) => { const c = restCS(q), a = ext(c.intersect(cavity), z0, z1); return w1 > w0 ? a.add(ext(c.intersect(cavity.offset(0.4, 'Round', 2, SEG)), w0, w1)) : a }
  if (rests.length) base = base.add(M.union(rests.map(q => rib(q, L.floorTop - 0.01, -L.T, L.floorTop - 0.01, Math.min(-L.T, zs - lipH - 0.3)))))
  if (s.rest && !domes.length && rests.length < 3) notes.push('Die Platine ist nicht verschraubt und am Rand ist zu wenig Platz für Auflagen: Sie liegt nicht sicher. Befestigungslöcher oder freien Rand vorsehen.')
  else if (!domes.length && !s.rest) notes.push('Die Platine ist nicht verschraubt und hat keine Auflage im Gehäuse.')
  const cavPrism = ext(cavity, L.z0 - 1, Math.max(zs, -L.T) + 1)
  const innerU = U(inner)
  if (innerU) base = base.add(innerU.intersect(cavPrism))
  // Falz: innere Wandhälfte gehört oben zum Deckel
  // 0,02 mm in den Innenraum hinein: Genau auf dessen Rand geschnitten bliebe eine Haut ohne Dicke stehen
  base = base.subtract(ext(cavity.offset(lipT + s.fit, 'Round', 2, SEG).subtract(cavity.offset(-0.02, 'Miter', 2)), zs - lipH - 0.2, zs + 1))
  // Ragt ein Stecker in die Wand, muss der Deckel darunter offen sein, sonst sitzt er beim Schließen auf dem Stecker auf. Die
  // Unterschale füllt den Falz dort und, wenn der Stecker höher als die Trennfuge sitzt, auch die Wand bis zu ihm.
  const ring = outer.subtract(cavity), play = Math.min(s.fit, 0.3) + 0.05, lanes: CrossSection[] = []
  for (const o of d.openings) {
    if (!o.on || o.kind !== 'side' || !o.n || !o.t || !o.width) continue
    const x = d.boxes.find(q => q.ref === o.ref), through = !!o.pocket && o.pocket.depth > s.wall, wide = through ? o.pocket!.w : o.width
    if (!o.pocket && !(x && new CS([boxCorners(x, 0.15).map(P)], 'NonZero').subtract(cavity).area() > 0.01)) continue
    const far = cutDepth(o, wide, outerLoops), low = through ? Math.min(o.z0, (o.z0 + o.z1 - o.pocket!.h) / 2) : o.z0
    const strip = (k: number) => new CS([[[0, -k / 2], [far, -k / 2], [far, k / 2], [0, k / 2]]]).rotate(Math.atan2(o.n!.y, o.n!.x) * 180 / Math.PI).translate(P(o.c))
    // unter der Trennfuge so breit wie die Tasche: Neben dem Falz bliebe von der Wand sonst zu wenig übrig
    const lip = Math.max(wide, o.pocket ? o.pocket.w + (through ? 0 : 1.6) : 0)
    lanes.push(strip(lip))
    lidCuts.push(ext(strip(lip), zs - lipH - 1, zs), ext(strip(wide), zs - lipH - 1, Math.max(zs - lipH, (o.z0 + o.z1) / 2)))
    base = base.add(ext(strip(lip - 2 * play).intersect(ring), zs - lipH - 0.3, zs))
    // im Ausschnitt gerade Kanten: Neben runden Ecken blieben im Falz messerdünne Reste
    if (low < zs) baseCuts.push(ext(strip(wide), Math.max(low, L.floorTop + 0.01), Math.max(low + 0.02, Math.min(zs + 0.01, (o.z0 + o.z1) / 2))))
    if (low > zs + 0.3) base = base.add(ext(strip(wide - 2 * play).intersect(ring), zs - 0.01, low))
  }

  // Zwischen zwei solchen Aussparungen darf kein schmaler Rest des Falzes hängen bleiben: Er verlöre den Halt am Deckel
  if (lanes.length > 1) {
    const all = CS.union(lanes), bits = all.offset(1.3, 'Miter', 2).offset(-1.3, 'Miter', 2).subtract(all).decompose().filter(c => c.area() > 0.03)
    const rest = CS.union(bits)
    if (bits.length) { const f = rest.offset(play + 0.1, 'Miter', 2); lidCuts.push(ext(rest.offset(0.1, 'Miter', 2), zs - lipH - 1, zs)); base = base.add(ext(f.intersect(ring), zs - lipH - 0.3, zs)) }
  }

  // ---------- Deckel ----------
  let lid = ext(outer, zs, L.zTop).subtract(ext(cavity, zs - 1, L.lidInner))
  lid = lid.add(ext(cavity.offset(lipT, 'Round', 2, SEG).subtract(cavity), zs - lipH, zs + 0.01))
  let lidScrew: CaseBuild['lidScrew']
  if (columns.length) {
    const sc = SCREWS[lidIns.thread]
    // Klemmlänge im Deckel; darüber Senkung für den Kopf
    const clamp = Math.min(L.zTop - zs, Math.max(3, s.top + 1))
    const cb = L.zTop - zs - clamp
    for (const c of columns) {
      lidCuts.push(cyl(c.at, sc.medium / 2, zs - 0.01, L.zTop + 0.01, sc.medium / 2, 32))
      if (cb > 0.05) {
        lidCuts.push(cyl(c.at, sc.head / 2 + 0.3, L.zTop - cb, L.zTop + 0.01, sc.head / 2 + 0.3, 40))
        // Umgedreht gedruckt hinge der Ring um das Schraubloch frei: zwei Schichten mit geraden Brücken (Schlitz, dann Quadrat)
        const seat = L.zTop - cb, q = sc.medium
        if (cb > 0.8) lidCuts.push(ext(disc(c.at, sc.head / 2 + 0.3).intersect(CS.square([q, 20], true).translate(P(c.at))), seat - FDM.layer, seat + 0.01), ext(CS.square([q, q], true).translate(P(c.at)), seat - 2 * FDM.layer, seat))
      }
    }
    const want = clamp + lidIns.length - 0.5
    const len = pickLength(clamp + 0.5 * lidIns.length, want + INSERT_EXTRA.pocket - 0.2)
    lidScrew = { thread: lidIns.thread, length: len ?? Math.round(want), ok: !!len, clamp, note: `Deckel ${de(clamp)} mm geklemmt + Einsatz ${de(lidIns.length)} mm − 0,5 mm = ${de(want)} mm${len ? ` → Normlänge ${len} mm` : ' – keine passende Normlänge'}` }
  }

  const hold = rests.filter(q => q.top)
  if (hold.length) lid = lid.add(M.union(hold.map(q => rib(q, REST.gap, L.lidInner + 0.01, Math.max(REST.gap, zs + 0.01), L.lidInner + 0.01))))

  // ---------- Schnapphaken ----------
  const snaps: SnapInfo[] = []
  if (s.lid === 'snap' && cavLoop) {
    /** belegte Stellen der Wand auf Höhe der Haken: Öffnungen, Schlitze, Lüfter, Schrift, Auflagen */
    const busy: Strip[] = [], touches = (z0: number, z1: number) => z1 > zs - lipH - 1 && z0 < zs + 1.5
    for (const o of d.openings) if (o.on && o.kind === 'side' && o.n && o.t && o.width) {
      const w0 = Math.max(o.width, o.pocket?.w ?? 0), h = o.pocket ? Math.max(0, o.pocket.h - (o.z1 - o.z0)) / 2 : 0
      if (touches(o.z0 - h - (o.strain ? 9 : 0), o.z1 + h)) busy.push({ c: o.c, n: o.n, t: o.t, half: w0 / 2, a: 0, b: cutDepth(o, w0, outerLoops) })
    }
    const onWall = (f: CaseFace, u: number, v: number, hu: number, hv: number) => {
      const q = faces[f]
      if (f !== 'top' && f !== 'bottom' && touches(q.o[2] + v - hv, q.o[2] + v + hv)) busy.push({ c: { x: q.o[0] + q.u[0] * u, y: q.o[1] + q.u[1] * u }, n: { x: q.n[0], y: q.n[1] }, t: { x: q.u[0], y: q.u[1] }, half: hu, a: -s.wall - 2, b: 2 })
    }
    if (s.ventsOn) for (const v of s.vents) { const q = ventCS(w, v)?.bounds(); if (q) onWall(v.face, v.u, v.v, q.max[0], q.max[1]) }
    for (const c of s.cuts) onWall(c.face, c.u, c.v, c.w / 2, (c.shape === 'circle' ? c.w : c.h) / 2)
    if (s.fan?.on) onWall(s.fan.face, s.fan.u, s.fan.v, s.fan.size / 2 + 1, s.fan.size / 2 + 1)
    for (const t of s.texts) { const q = textCS(w, t)?.rotate(t.rot).bounds(); if (q) onWall(t.face, t.u + (q.min[0] + q.max[0]) / 2, t.v + (q.min[1] + q.max[1]) / 2, (q.max[0] - q.min[0]) / 2, (q.max[1] - q.min[1]) / 2) }
    for (const q of rests) busy.push({ c: q.p, n: { x: -q.n.x, y: -q.n.y }, t: { x: -q.n.y, y: q.n.x }, half: REST.half, a: -2, b: 2 })
    const local = (q: Strip): Mat4 => [q.n.x, q.n.y, 0, 0, q.t.x, q.t.y, 0, 0, 0, 0, 1, 0, q.c.x, q.c.y, 0, 1]
    const spots = placeHooks(cavLoop, q => !busy.some(x => stripsMeet(q, x)) && base.intersect(M.cube([0.55, 2 * HOOK.half, lipH - 0.4]).translate([-0.56, -HOOK.half, zs - lipH]).transform(local(q))).volume() < 0.01)
    if (!spots) {
      // ohne zwei Haken hält der Deckel nicht: verschrauben
      const screwed = await buildCase(w, board, { ...s, lid: 'screw' }, opts)
      return { ...screwed, unsnapped: true, notes: ['Schnapphaken: Neben den Öffnungen ist an keinen zwei gegenüberliegenden geraden Wänden Platz für einen Haken. Der Deckel wird deshalb verschraubt.', ...screwed.notes] }
    }
    // Nase immer 0,35 mm hinter der Unterschale, auch bei großem Falzspiel
    const hw = HOOK.half, noseD = Math.max(0.5, s.fit + 0.35), noseH = Math.max(1, noseD + 0.4), zb = zs - lipH + 0.3
    for (const q of spots) {
      // lokale Lage: x = nach außen (n), y = längs (t), z = z
      const m = local(q)
      // Schlitze links/rechts machen den Lippenabschnitt zur Feder
      for (const sy of [-1, 1]) lidCuts.push(M.cube([lipT + 0.4, 0.6, lipH + 0.01], false).translate([-0.2, sy > 0 ? hw : -hw - 0.6, zs - lipH - 0.01]).transform(m))
      const nose = new CS([[[lipT - 0.05, zb], [lipT + noseD, zb + noseD], [lipT + noseD, zb + noseH], [lipT - 0.05, zb + noseH]]]).extrude(2 * hw - 1).translate([0, 0, -(hw - 0.5)]).rotate([90, 0, 0])
      lid = lid.add(nose.transform(m))
      snaps.push({ m, hw, t: lipT, nose: noseD, z0: zb, z1: zb + noseH, root: zs })
      // Fenster in der Unterschale für die Nase
      baseCuts.push(M.cube([s.wall + 1, 2 * hw + 1, noseH + 0.3], false).translate([lipT, -hw - 0.5, zb - 0.15]).transform(m))
    }
  }

  // ---------- Öffnungen ----------
  const extras: { id: string; name: string; solid: Manifold; withLid: boolean; print: CasePart['print']; note: string; color?: string }[] = []
  for (const o of d.openings) {
    if (!o.on) continue
    if (o.kind === 'side' && o.n && o.t && o.width) {
      const m: Mat4 = [o.n.x, o.n.y, 0, 0, o.t.x, o.t.y, 0, 0, 0, 0, 1, 0, o.c.x, o.c.y, 0, 1]
      const z0 = Math.max(o.z0, L.floorTop + 0.01), outside = distOut(o.c, o.n, cavity, s.wall)
      // Ausschnitt mit runden Ecken in der Ebene (längs der Wand, z), nach außen gezogen
      const face: Mat4 = [o.t.x, o.t.y, 0, 0, 0, 0, 1, 0, o.n.x, o.n.y, 0, 0, o.c.x, o.c.y, 0, 1]
      // nur durch die eigene Wand: Bei einspringenden Umrissen stehen Nachbarwand oder Gegenseite im selben Streifen
      const window = (w0: number, za: number, zb: number, rad: number, from: number) => roundRect(w, w0, zb - za, rad).translate([0, (za + zb) / 2]).extrude(Math.max(0.1, cutDepth(o, w0, outerLoops) - from)).translate([0, 0, from]).transform(face)
      bothCuts.push(window(o.width, z0, o.z1, sideRadius(o), 0))
      if (o.pocket) { const zc = (o.z0 + o.z1) / 2; bothCuts.push(window(o.pocket.w, Math.max(L.z0 + 1, zc - o.pocket.h / 2), Math.min(L.zTop - 1, zc + o.pocket.h / 2), 2, outside - o.pocket.depth)) }
      // endet der Ausschnitt genau an der Trennfuge, dort eckig: Über den runden Ecken stünden sonst messerscharfe Zipfel
      if (Math.abs(o.z1 - zs) < 1e-6) baseCuts.push(window(o.width, zs - 2, zs + 0.01, 0, 0))
      if (o.pocket && Math.abs((o.z0 + o.z1 + o.pocket.h) / 2 - zs) < 1e-6) baseCuts.push(window(o.pocket.w, zs - 2.5, zs + 0.01, 0, outside - o.pocket.depth))
      if (o.strain) {
        // Kabelbinderhalter außen unter der Öffnung: Keil mit 45°-Unterseite (stützenfrei), senkrechter Schlitz
        const outerDist = outside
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
    if (o.kind === 'bottom' && o.hl && o.hw) {
      // Aufsteckplatine: nur durch den Boden, die Dome darüber bleiben stehen
      baseCuts.push(ext(roundRect(w, 2 * o.hl, 2 * o.hw, 0.8).rotate(o.rot ?? 0).translate(P(o.c)), L.z0 - 1, L.floorTop + 0.01))
      continue
    }
    const z0 = Math.max(o.z0, zs + 0.01), z1 = L.zTop + 1
    if (o.d) {
      lidCuts.push(cyl(o.c, o.d / 2, z0, z1, o.d / 2, 32), cyl(o.c, o.d / 2, L.zTop - 0.4, L.zTop + 0.01, o.d / 2 + 0.41, 32))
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
        extras.push({ id: 'cap:' + o.ref, name: 'Tastenkappe ' + o.ref, solid: cap, withLid: true, print: 'up', note: 'aufrecht, Unterseite des Schafts aufs Bett (Kragen oben, Unterseite 45° – stützenfrei; kleine Auflage: Brim)', color: s.colors.accent })
      }
    } else if (o.hl && o.hw) {
      lidCuts.push(ext(roundRect(w, 2 * o.hl, 2 * o.hw, Math.min(0.8, (o.clearance * Math.SQRT2 - 0.21) / (Math.SQRT2 - 1))).rotate(o.rot ?? 0).translate(P(o.c)), z0, z1))
    }
  }

  // Löcher dicht nebeneinander (zwei LEDs): Der Steg dazwischen wäre messerdünn, also ein gemeinsames Langloch
  const flatCS = (o: Opening) => o.d ? disc(o.c, o.d / 2, 32) : CS.square([2 * o.hl!, 2 * o.hw!], true).rotate(o.rot ?? 0).translate(P(o.c))
  const flat = d.openings.filter(o => o.on && o.kind === 'top' && o.mode !== 'cap' && o.mode !== 'pipe')
  flat.forEach((p, i) => { for (const q of flat.slice(i + 1)) { const a = flatCS(p), b = flatCS(q); if (a.intersect(b).isEmpty() && !a.offset(0.45, 'Miter', 2).intersect(b.offset(0.45, 'Miter', 2)).isEmpty()) lidCuts.push(ext(CS.hull([a, b]), Math.max(zs + 0.01, Math.min(p.z0, q.z0)), L.zTop + 1)) } })
  // dasselbe an der Wand: Ausschnitte und Taschen nebeneinander, dazwischen weniger als 1 mm
  const sides = d.openings.filter(o => o.on && o.kind === 'side' && o.n && o.t && o.width)
  sides.forEach((p, i) => { for (const q of sides.slice(i + 1)) {
    if (p.n!.x * q.n!.x + p.n!.y * q.n!.y < 0.99) continue
    const along = (q.c.x - p.c.x) * p.t!.x + (q.c.y - p.c.y) * p.t!.y, ahead = (q.c.x - p.c.x) * p.n!.x + (q.c.y - p.c.y) * p.n!.y
    // gleiche Wand, nicht die gegenüberliegende Stufe einer L- oder T-Form
    if (Math.abs(leaveAt(q.c, q.n!, outerLoops) + ahead - leaveAt(p.c, p.n!, outerLoops)) > s.wall) continue
    /** Ausschnitt und Tasche: halbe Breite, Höhe, Beginn ab p.c nach außen */
    const form = (o: Opening, add: number) => {
      const zc = (o.z0 + o.z1) / 2, out = [{ half: o.width! / 2, z0: o.z0, z1: o.z1, from: 0 }]
      if (o.pocket) out.push({ half: o.pocket.w / 2, z0: Math.max(L.z0 + 1, zc - o.pocket.h / 2), z1: Math.min(L.zTop - 1, zc + o.pocket.h / 2), from: o.pocket.depth > s.wall ? 0 : distOut(o.c, o.n!, cavity, s.wall) - o.pocket.depth + add })
      return out
    }
    for (const a of form(p, 0)) for (const b of form(q, ahead)) {
      const gap = Math.abs(along) - a.half - b.half, z0 = Math.max(a.z0, b.z0, L.floorTop + 0.01), z1 = Math.min(a.z1, b.z1), from = Math.max(a.from, b.from)
      if (gap <= -0.5 || gap >= 1 || z1 <= z0) continue
      const k = Math.sign(along) * (a.half + gap / 2), c = { x: p.c.x + p.t!.x * k, y: p.c.y + p.t!.y * k }
      const bar = (w0: number, far = cutDepth({ ...p, c }, w0, outerLoops)) => new CS([[[from, -w0 / 2], [far, -w0 / 2], [far, w0 / 2], [from, w0 / 2]]]).rotate(Math.atan2(p.n!.y, p.n!.x) * 180 / Math.PI).translate(P(c))
      bothCuts.push(ext(bar(Math.max(gap, 0) + 1), z0, z1))
      // sitzen beide über der Trennfuge, gehört auch die Wand dazwischen zur Unterschale
      if (from === 0 && z0 > zs + 0.3) { lidCuts.push(ext(bar(Math.max(gap, 0) + 0.1), zs - lipH - 1, (z0 + z1) / 2)); base = base.add(ext(bar(Math.max(gap, 0) + 2 * play + 0.1).intersect(ring), zs - 0.01, z0)) }
    }
  } })

  // ---------- Flächen ----------
  // Mulden der Klebefüße
  const holesBelow = d.openings.filter(o => o.on && o.kind === 'bottom' && o.hl && o.hw).map(o => ({ c: o.c, rot: o.rot ?? 0, hl: o.hl!, hw: o.hw! }))
  const footR = FOOT.d / 2 + 0.25, feet: Vec2[] = []
  let noFoot = 0
  // dünner Boden: flachere Mulde, damit 0,8 mm stehen bleiben
  const footDeep = Math.min(0.6, Math.max(0.01, s.floor - 0.8))
  if (s.feet.on) {
    const ins = Math.max(s.feet.inset, footR + 1), wx = wb.max[0] - wb.min[0], wy = wb.max[1] - wb.min[1]
    // unter einem Dom ist der Boden schon von der Einsatzbohrung geschwächt: Mulde daneben setzen
    const ok = (p: Vec2) => pointInPoly(p.x, p.y, wallLoop) && distToLoop(p, wallLoop) >= footR + 1 && !domes.some(m => Math.hypot(m.at.x - p.x, m.at.y - p.y) < footR + m.hole / 2 + 1) && !holesBelow.some(h => distToBox(p, h) < footR + 1) && !feet.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 2 * footR + 1)
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      let best: Vec2 | undefined, bd = Infinity
      for (let a = 0; ins + a < wx * 0.75; a += 0.5) for (let b = 0; ins + b < wy * 0.75; b += 0.5) {
        const k = Math.hypot(a, b), p = { x: sx < 0 ? wb.min[0] + ins + a : wb.max[0] - ins - a, y: sy < 0 ? wb.min[1] + ins + b : wb.max[1] - ins - b }
        if (k < bd && ok(p)) { best = p; bd = k }
      }
      if (!best) { noFoot++; continue }
      feet.push(best)
      baseCuts.push(cyl(best, footR, L.z0 - 0.1, L.z0 + footDeep, footR, 40))
    }
    if (noFoot) notes.push(noFoot === 4 ? 'Für die Klebefüße ist am Boden kein freier Platz.' : `Nur ${4 - noFoot} statt 4 Klebefüße: Am Boden ist kein weiterer freier Platz.`)
  }
  const thick = (f: CaseFace) => f === 'top' ? s.top : f === 'bottom' ? s.floor : s.wall
  const hostOf = (f: CaseFace, v: number): 'base' | 'lid' => f === 'top' ? 'lid' : f === 'bottom' ? 'base' : (faces[f].o[2] + v > zs ? 'lid' : 'base')
  // Hutschienen-Clip: Platz am Boden suchen, bevor Schlitze dorthin kommen
  const pads = L.floorTop + CLIP_SCREW.headH + 0.2 > -L.T - s.pinLength ? bd.footprints.flatMap(f => f.pads.filter(p => p.type === 'thru').map(p => ({ x: p.at.x, y: -p.at.y }))) : []
  const clipAt = s.din.on ? placeClip(outerLoops, cavLoop, (p, r) => !domes.some(m => Math.hypot(m.at.x - p.x, m.at.y - p.y) < m.r + (s.ribs ? 3 : 0) + r) && !rests.some(q => Math.hypot(q.p.x - p.x, q.p.y - p.y) < REST.half + 1 + r) && !d.boxes.some(x => x.z0 < L.floorTop + CLIP_SCREW.headH + 0.2 && distToBox(p, x) < r) && !holesBelow.some(h => distToBox(p, h) < r + 1) && !pads.some(q => Math.hypot(q.x - p.x, q.y - p.y) < r + 1)) : undefined
  // Lüftungsschlitze
  const ventSuggest = suggestVents(d, faces, s, columns, [...domes.map(m => ({ at: m.at, r: m.r })), ...feet.map(at => ({ at, r: footR })), ...rests.map(q => ({ at: q.p, r: REST.half + 0.5 })), ...snaps.map(q => ({ at: { x: q.m[12], y: q.m[13] }, r: HOOK.need }))])
  const ventOpen: CaseBuild['ventOpen'] = {}, rows: { v: CaseVent; slot: CrossSection; cut: Manifold }[] = []
  if (s.ventsOn) for (const v of s.vents) {
    const slot = ventCS(w, v)
    if (!slot) continue
    let cut = slot.extrude(thick(v.face) + 1.5).translate([0, 0, -thick(v.face) - 1]).transform(faceMatrix(faces[v.face], v.u, v.v))
    // Dome und Säulen behalten ihren Boden: Schlitze enden davor
    const keep = v.face === 'bottom' ? [...domes.map(m => disc(m.at, m.r + 0.4)), ...columns.map(c => disc(c.at, c.r)), ...rests.map(q => disc(q.p, REST.half + 0.8)), ...feet.map(p => disc(p, footR + 0.9)), ...(clipAt?.screws ?? []).map(p => disc(p, CLIP_SCREW.head / 2 + 0.6))] : v.face === 'top' ? columns.map(c => disc(c.at, c.r)) : []
    // über der Wand führt ein Schlitz nirgendwohin und schwächt nur die Ecke
    if (v.face === 'top' || v.face === 'bottom') keep.push(CS.square([4e3, 4e3], true).subtract(cavity.offset(-0.9, 'Round', 2, SEG)))
    if (keep.length) {
      const blocks = ext(CS.union(keep), L.z0 - 2, L.zTop + 2)
      if (cut.intersect(blocks).volume() > 0.1) { cut = cut.subtract(blocks); if (!notes.includes(SLOT_NOTE)) notes.push(SLOT_NOTE) }
    }
    const posts = behindPosts(v.face)
    if (posts && cut.intersect(posts).volume() > 0.1) { cut = cut.subtract(posts); if (!notes.includes(SLOT_NOTE)) notes.push(SLOT_NOTE) }
    // Trennfuge und Falz bleiben ganz: Schlitze darüber hinweg ließen nur Streifen von Zehntelmillimetern stehen
    if (v.face !== 'top' && v.face !== 'bottom') {
      const [lo, hi] = lipBand(L, lipH), band = M.cube([4e3, 4e3, hi - lo], true).translate([0, 0, (lo + hi) / 2])
      if (cut.intersect(band).volume() > 0.1) { cut = cut.subtract(band); if (!notes.includes(BAND_NOTE)) notes.push(BAND_NOTE) }
    }
    bothCuts.push(cut)
    rows.push({ v, slot, cut })
  }
  /** Was von den Schlitzen offen bleibt, zählt für die Wärme: an Seitenwänden unter und über der Trennfuge getrennt */
  const measureVents = (all: Manifold) => {
    for (const { v, slot, cut } of rows) {
      const f = faces[v.face], mid = (lipBand(L, lipH)[0] + lipBand(L, lipH)[1]) / 2, flat = v.face === 'top' || v.face === 'bottom', m = faceMatrix(f, v.u, v.v)
      let free: CrossSection
      if (flat) free = cut.transform(inverse(m)).slice(-thick(v.face) / 2)
      else {
        // Am fertigen Körper: Was zwischen Innenraum und Umgebung vor dem Schlitz steht (Wand, Falz, Säule, Anbauteil), verdeckt ihn.
        // Hinter Boden und Deckelplatte führt ein Schlitz in der Seitenwand nicht nach innen.
        const deep = Math.abs((wb.max[0] - wb.min[0]) * f.n[0] + (wb.max[1] - wb.min[1]) * f.n[1]) / 2
        const before = all.intersect(slot.extrude(deep + 30).translate([0, 0, -deep]).transform(m)).subtract(ext(cavity, L.floorTop, L.lidInner)), z = f.o[2] + v.v
        free = slot.intersect(CS.square([4e3, Math.max(0.01, L.lidInner - L.floorTop)]).translate([-2e3, L.floorTop - z]))
        if (!before.isEmpty()) free = free.subtract(before.transform(inverse(m)).project())
      }
      const cells = free.decompose().filter(c => c.area() > 0.05), groups = flat ? [cells] : [false, true].map(up => cells.filter(c => { const q = c.bounds(); return (f.o[2] + v.v + (q.min[1] + q.max[1]) / 2 > mid) === up }))
      ventOpen[v.id] = groups.filter(g => g.length).map(g => { const q = CS.union(g).bounds(); return { area: g.reduce((a, c) => a + c.area(), 0), u: v.u + (q.min[0] + q.max[0]) / 2, v: v.v + (q.min[1] + q.max[1]) / 2, du: q.max[0] - q.min[0], dv: q.max[1] - q.min[1] } })
    }
  }
  // Freie Ausschnitte: durch die Wand, vor einer Deckelsäule endet der Schnitt
  for (const c of s.cuts) {
    const cs = cutCS(w, c), t = thick(c.face) + 1.5, posts = behindPosts(c.face)
    const cut = cs.extrude(t).translate([0, 0, -t + 0.5]).transform(faceMatrix(faces[c.face], c.u, c.v))
    bothCuts.push(posts ? cut.subtract(posts) : cut)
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
  // Schrift neben den Öffnungen: vertieft, weil der Deckel mit der Oberseite auf dem Druckbett liegt
  if (s.labels.on) {
    placeLabels(bd, d, s, faces.top, wallLoop, columns)
    const marks = d.openings.flatMap(o => o.marks ?? []), dep = Math.max(0.2, Math.min(s.labels.depth, s.top - 0.8))
    const cs = marks.filter(m => m.ok).flatMap(m => { const c = textCS(w, { ...m, id: '', depth: dep, mode: 'engraved', separate: false }); return c ? [c.rotate(m.rot).translate([m.u, m.v])] : [] })
    if (cs.length) {
      const all = CS.union(cs), m = faceMatrix(faces.top)
      lidCuts.push(all.extrude(dep + 0.2).translate([0, 0, -dep]).transform(m))
      if (s.labels.separate) extras.push({ id: 'labels', name: 'Beschriftung (Einlage)', solid: all.extrude(dep).translate([0, 0, -dep]).transform(m), withLid: true, print: 'flip', note: 'Einlage bündig im Deckel – Mehrfarbdruck', color: s.colors.accent })
    }
    const lost = marks.filter(m => !m.ok)
    if (lost.length) notes.push(`Kein freier Platz für die Schrift ${lost.map(m => `„${m.text}“`).join(', ')}: kürzen, kleiner stellen oder als eigene Beschriftung setzen.`)
  }
  // Eigene Texte
  const raisedInto: { base: Manifold[]; lid: Manifold[] } = { base: [], lid: [] }, shallow: CaseBuild['shallow'] = [], hidden: CaseBuild['hidden'] = [], hull = s.texts.length ? ext(outer, L.z0, L.zTop) : none
  for (const t of s.texts) {
    const cs = textCS(w, t)
    if (!cs) continue
    const m = faceMatrix(faces[t.face], t.u, t.v, t.rot)
    const host = hostOf(t.face, t.v), posts = behindPosts(t.face), seen = (x: Manifold) => posts ? x.subtract(posts) : x
    // Liegt die Schrift auf der Wand? Runde Umrisse weichen von der Fläche zurück, und vor den Ecken stehen Deckelsäulen.
    const skin = cs.extrude(0.2).translate([0, 0, -0.25]).transform(m), all = skin.volume(), post = posts ? skin.intersect(posts).volume() : 0, off = all - skin.intersect(hull).volume()
    if (post + off > 0.03 * all) hidden.push({ text: t.text, part: Math.min(1, (post + off) / all), post: post > off })
    if (t.mode === 'raised') {
      const solid = seen(cs.extrude(t.depth + 0.05).translate([0, 0, -0.05]).transform(m))
      if (solid.isEmpty()) continue
      if (t.separate) extras.push({ id: 'text:' + t.id, name: `Schrift „${t.text}"`, solid, withLid: host === 'lid', print: host === 'lid' && t.face === 'top' ? 'flip' : 'up', note: 'eigener Körper für Mehrfarbdruck', color: s.colors.accent })
      else raisedInto[host].push(solid)
    } else {
      // unter der Schrift bleiben 0,8 mm stehen; im Falz ist die Wand der Unterschale dünner
      const q = cs.rotate(t.rot).bounds(), zf = faces[t.face].o[2] + t.v, inLip = t.face !== 'top' && t.face !== 'bottom' && zf + q.min[1] < zs && zf + q.max[1] > zs - lipH - 0.2
      const depth = Math.min(t.depth, Math.max(0.2, (inLip ? s.wall - lipT - s.fit : thick(t.face)) - 0.8))
      if (depth < t.depth - 0.01) shallow.push({ text: t.text, want: t.depth, got: depth })
      const cut = seen(cs.extrude(depth + 0.2).translate([0, 0, -depth]).transform(m))
      if (cut.isEmpty()) continue
      bothCuts.push(cut)
      if (t.separate) extras.push({ id: 'text:' + t.id, name: `Schrift „${t.text}" (Einlage)`, solid: seen(cs.extrude(depth).translate([0, 0, -depth]).transform(m)), withLid: host === 'lid', print: host === 'lid' && t.face === 'top' ? 'flip' : 'up', note: 'Einlage bündig in der Vertiefung – Mehrfarbdruck', color: s.colors.accent })
    }
  }
  // Wandlaschen
  if (s.tabs.on) {
    // neben dem Loch bleiben mindestens 3 mm stehen
    const tw = Math.max(s.tabs.width, s.tabs.hole + 6), out = s.tabs.hole + 6, found = placeTabs(outerLoops, tw)
    if (tw > s.tabs.width) notes.push(`Wandlaschen ${de(tw)} statt ${de(s.tabs.width)} mm breit, damit neben dem Loch Ø ${de(s.tabs.hole)} mm Material bleibt.`)
    if (found.length < 2) notes.push('Für zwei Wandlaschen gegenüber ist kein Platz an den Seitenwänden.')
    for (const q of found) {
      const X = (x: number) => q.side * x, x0 = q.near - 1, x1 = q.far + out
      const plate = CS.square([x1 - x0, tw], false).translate([q.side < 0 ? -x1 : x0, q.y - tw / 2]).add(disc({ x: X(x1), y: q.y }, tw / 2))
      const tab = ext(plate, L.z0, L.z0 + 3).subtract(cyl({ x: X(q.far + out / 2 + 0.5), y: q.y }, s.tabs.hole / 2, L.z0 - 1, L.z0 + 4, s.tabs.hole / 2, 32))
      raisedInto.base.push(tab.subtract(ext(cavity, L.z0 - 1, L.z0 + 5)))
    }
  }
  // Hutschienen-Clip (eigenes Teil, mit zwei Schrauben von innen durch den Boden)
  let clipInfo: CaseBuild['clip']
  if (s.din.on) {
    if (!clipAt) notes.push('Für den Hutschienen-Clip ist am Boden kein Platz: Seine zwei Schrauben brauchen innen eine freie Stelle von etwa 7 × 23 mm.')
    else {
    const clip = dinClip(w).rotate([0, 0, clipAt.turned ? 90 : 0]).translate([clipAt.at.x, clipAt.at.y, L.z0])
    if (clipAt.turned) notes.push('Der Hutschienen-Clip sitzt um 90° gedreht, weil quer mehr Platz ist: Die Schiene läuft in Richtung der Gehäusetiefe.')
    if (clipAt.over > 0) notes.push(`Der Hutschienen-Clip steht ${clipAt.over} mm über das Gehäuse hinaus.`)
    extras.push({ id: 'din', name: 'Hutschienen-Clip TS35', solid: clip, withLid: false, print: clipAt.turned ? 'turn' : 'side', note: 'auf der Seite liegend drucken (Profil steht senkrecht, ohne Stützen); zum Abnehmen das Gehäuse zur Federseite drücken und abkippen; Clip-Maße sind Startwerte – Probedruck', color: s.colors.base })
    for (const p of clipAt.screws) baseCuts.push(cyl(p, SCREWS.M3.medium / 2, L.z0 - 1, L.floorTop + 0.1, SCREWS.M3.medium / 2, 32))
    clipInfo = { screws: clipAt.screws, length: clipScrewLength(s.floor) }
    }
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

  // Kanten außen brechen
  if (s.edge > 0) {
    const loop = loopsOf(outer)[0], cutEdge = (c: number, z: number, up: boolean) => { const g = loop && chamferRing(loop, c, z, up); return g && meshToManifold(w, g.position, g.index) }
    const a = cutEdge(Math.min(s.edge, s.wall - 1, s.top - 0.5), L.zTop, true), b = cutEdge(Math.min(s.edge, s.wall - 1, s.floor - 0.5) * 0.7, L.z0, false)
    if (a) lidCuts.push(a)
    if (b) baseCuts.push(b)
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
  if (rows.length) measureVents(base.add(lid))

  const mk = (id: string, name: string, solid: Manifold, role: CasePart['role'], withLid: boolean, color: string, print: CasePart['print'], printNote: string): CasePart =>
    ({ id, name, color, role, withLid, mesh: toMesh(solid), print, printNote, volume: solid.volume(), status: solid.isEmpty() ? 'Empty' : solid.status() })
  const parts: CasePart[] = [
    mk('base', 'Unterschale', base, 'base', false, s.colors.base, 'up', 'Boden aufs Bett – Wände und Dome ohne Stützen'),
    mk('lid', 'Deckel', lid, 'lid', true, s.colors.lid, 'flip', 'umgedreht, Oberseite aufs Bett – Falz und Säulen zeigen nach oben'),
    ...extrasOut.map(e => mk(e.id, e.name, e.solid, 'extra', e.withLid, e.color ?? s.colors.accent, e.print, e.note))
  ]
  const bb = { min, max }
  const shells = [base, lid, ...extrasOut.map(e => e.solid)].filter(m => !m.isEmpty()).map(m => m.boundingBox()), span = (i: 0 | 1 | 2) => shells.length ? Math.max(...shells.map(q => q.max[i])) - Math.min(...shells.map(q => q.min[i])) : 0
  return {
    s, derived: d, parts, domes, columns, size: { w: max[0] - min[0], d: max[1] - min[1], h: max[2] - min[2] }, full: { w: span(0), d: span(1), h: span(2) }, bounds: bb, faces,
    cavity: cavity.toPolygons().map(l => l.map(unP)), outer: outer.toPolygons().map(l => l.map(unP)),
    lip: { t: lipT, h: lipH }, lidScrew, ventSuggest, notes, rests: rests.map(q => ({ at: q.p, top: !!q.top })), origin: { x: bd.bbox.minX, y: -bd.bbox.maxY }, snaps, feet, shallow, hidden, ventOpen, noPocket: d.openings.filter(o => o.on && opts.noPocket?.includes(o.key)).map(o => o.ref), ...(rIn < rWant - 0.05 ? { cornerR: rIn + s.wall } : {}), ...(clipInfo ? { clip: clipInfo } : {}),
    solids: { base, lid, extras: extrasOut.map(e => e.solid), ...(fanBody ? { fan: fanBody } : {}) }, wasm: w
  }
}

/** Abstand vom Punkt entlang n bis zur ersten Stelle außerhalb der Konturen */
export function leaveAt(c: Vec2, n: Vec2, loops: Vec2[][], step = 0.05): number {
  // ungerade Zahl der umschließenden Konturen = Material oder Innenraum
  const inside = (t: number) => loops.reduce((k, l) => k + +pointInPoly(c.x + n.x * t, c.y + n.y * t, l), 0) % 2 === 1
  let t = 0
  for (; t < 300 && inside(t); t += step);
  return t
}
/**
 * So weit reicht der Ausschnitt einer Seitenöffnung nach außen (ab o.c): bis hinter die eigene Wand, über die ganze Breite.
 * Eine schräge oder gewölbte Wand darf seitlich weiter außen liegen als in der Mitte, höchstens unter 45°; was weiter reicht, ist
 * die Nachbarwand und bleibt stehen.
 */
export function cutDepth(o: { c: Vec2; n?: Vec2; t?: Vec2 }, width: number, outer: Vec2[][]): number {
  const n = o.n!, t = o.t!, mid = leaveAt(o.c, n, outer)
  let far = mid
  for (let i = 0; i <= 24; i++) {
    const s = (i / 24 - 0.5) * (width - 0.02), d = leaveAt({ x: o.c.x + t.x * s, y: o.c.y + t.y * s }, n, outer)
    if (d <= mid + Math.abs(s) + 0.1) far = Math.max(far, d)
  }
  return far + 0.1
}

/** Innenseite der eigenen Wand vor einer Öffnung (Abstand ab o.c längs n): in der Mitte sowie kleinster und größter Wert über die Breite */
function innerSpan(o: Opening, width: number, cavity: Vec2[][]): { mid: number; min: number; max: number } {
  const mid = leaveAt(o.c, o.n!, cavity)
  let min = mid, max = mid
  for (let i = 0; i <= 24; i++) {
    const s = (i / 24 - 0.5) * width, d = leaveAt({ x: o.c.x + o.t!.x * s, y: o.c.y + o.t!.y * s }, o.n!, cavity)
    // größere Sprünge sind Ecken und Nachbarwände
    if (Math.abs(d - mid) <= Math.abs(s) + 0.1) { min = Math.min(min, d); max = Math.max(max, d) }
  }
  return { mid, min, max }
}
/** Umkehrung einer Drehung mit Verschiebung */
function inverse(m: Mat4): Mat4 {
  const d = (i: number) => -(m[i] * m[12] + m[i + 1] * m[13] + m[i + 2] * m[14])
  return [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, d(0), d(4), d(8), 1]
}

/** Abstand vom Punkt c entlang n bis zur Außenseite der Wand */
function distOut(c: Vec2, n: Vec2, cavity: CrossSection, wall: number): number {
  const loops = cavity.toPolygons().map(l => l.map(unP))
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

/** Rechteck mit runden Ecken um den Ursprung */
/** Eckradius eines Wandausschnitts: nur so weit rund, dass auch ein eckiger Körper 0,2 mm Luft behält */
export const sideRadius = (o: { what?: string; clearance: number }) => Math.min(o.what === 'usb' ? 1.6 : 0.8, (o.clearance * Math.SQRT2 - 0.21) / (Math.SQRT2 - 1))
export function roundRect(w: ManifoldToplevel, a: number, b: number, rad: number): CrossSection {
  const r = Math.max(0, Math.min(rad, a / 2 - 0.05, b / 2 - 0.05))
  return r < 0.05 ? w.CrossSection.square([a, b], true) : w.CrossSection.square([a - 2 * r, b - 2 * r], true).offset(r, 'Round', 2, 32)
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

/** Freier Ausschnitt als Querschnitt (lokale u/v-Ebene der Fläche) */
export const cutCS = (w: ManifoldToplevel, c: CaseCut): CrossSection => c.shape === 'circle' ? w.CrossSection.circle(c.w / 2, 64) : roundRect(w, c.w, c.h, 0.8)

/** Text in Strichschrift als Querschnitt (lokale u/v-Ebene, lesbar von außen) */
export function textCS(w: ManifoldToplevel, t: CaseText): CrossSection | undefined {
  const { CrossSection: CS } = w
  if (!t.text.trim()) return undefined
  const st = textStrokes({ layer: 'F.SilkS', text: t.text, at: { x: 0, y: 0 }, rot: 0, size: t.size, thickness: penOf(t.size), mirror: false, justify: 'center' })
  const r = st.width / 2
  const pieces: CrossSection[] = []
  for (const line of st.lines) {
    const pts = line.map(p => [p.x, -p.y] as V2)
    if (pts.length === 1) pieces.push(CS.circle(r, 12).translate(pts[0]))
    for (let i = 0; i + 1 < pts.length; i++) pieces.push(CS.hull([CS.circle(r, 12).translate(pts[i]), CS.circle(r, 12).translate(pts[i + 1])]))
  }
  return pieces.length ? CS.union(pieces) : undefined
}

export type { Opening }
