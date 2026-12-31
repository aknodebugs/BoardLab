// Welche 3D-Modelle gehören zu einem Bauteil, wo liegen ihre Dateien, wo sitzen sie auf der Platine und wie groß sind sie?
// Eine Stelle für Ansicht, STEP-Export und die gemessenen Maße – überall zählen alle sichtbaren Modelle eines Bauteils.
// UI-frei: Die Anwendung holt die Dateien (modelLoad.ts) und meldet je Schlüssel, ob es sie gibt.
import type { Board, Footprint, Model3D, ModelRef } from '../model'
import { add, rotate, sideView } from '../geom'
import { modelPlacement } from '../export/step'
import { bodySig, foundModel, visibleModels, type MeasuredBody } from '../modelBody'
import { EMBED, kicadPlace } from '../kicad/pcbModels'
import { KICAD_3D_DIR, kicadModelRel } from './kicadLib'
import { easyedaKey, isEasyedaModel } from './online'

type V3 = [number, number, number]
/** Fundort einer Modelldatei. key ist eindeutig je Datei samt Drehung (EasyEDA) und Skalierung, die in das Netz eingerechnet werden. */
export type ModelSpot = { key: string; norm?: V3; scale?: V3 } & (
  | { at: 'own' }                    // eigene Modellbibliothek des Nutzers
  | { at: 'board'; id: string }      // in der Platinen- bzw. Projektdatei (Board.stepData)
  | { at: 'kicad'; rel: string }     // KiCad-Bibliothek, Pfad ohne Endung
  | { at: 'folder'; rel: string }    // Ordner der geöffneten Platine
  | { at: 'easyeda'; uuid: string }) // Modellserver bzw. Zwischenspeicher

const STEP_FILE = /\.(step|stp|stpz)$/i
const fromEasyeda = (m: ModelRef): boolean => isEasyedaModel(m.path)
/** Modellverweis zerlegen: Pfadvariable (KiCad schreibt ${NAME}/…, früher :NAME:…) und Rest */
export function modelPath(path: string): { root: string; rest: string; absolute: boolean } {
  const p = path.replace(/\\/g, '/'), m = /^(?:\$\{([^}]+)\}|\$\(([^)]+)\)|:([A-Za-z0-9_]+):)\/?(.*)$/.exec(p)
  return m ? { root: (m[1] ?? m[2] ?? m[3]).toUpperCase(), rest: m[4], absolute: false } : { root: '', rest: p, absolute: /^([A-Za-z]:|\/|~)/.test(p) }
}
/**
 * Skalierung, mit der das Modell gezeigt wird; undefined = 1:1. Statt der .wrl nehmen wir die STEP-Datei gleichen Namens:
 * Alte .wrl sind oft in mm statt in Zehntelzoll gezeichnet und stehen darum mit 0,3937 in der Datei – die STEP-Datei nicht.
 */
export function modelScale(m: ModelRef): V3 | undefined {
  const s = m.scale
  if (fromEasyeda(m) || s.some(v => !(v > 0)) || s.every(v => Math.abs(v - 1) < 1e-3)) return undefined
  if (/\.wr[lz]$/i.test(m.path) && s.every(v => Math.abs(v - 0.3937) < 2e-3)) return undefined
  return [s[0], s[1], s[2]]
}
const scaled = (key: string, s: V3 | undefined) => s ? `${key}*${s.map(v => +v.toFixed(5)).join(',')}` : key

/** Wo die Datei zu einem Verweis liegen kann, der Reihe nach. Leer: nirgends, wo BoardLab nachsehen darf oder kann. */
export function modelSpots(m: ModelRef): ModelSpot[] {
  if (fromEasyeda(m)) return [{ at: 'easyeda', uuid: m.path.slice(8), key: easyedaKey(m), norm: m.rotate }]
  const scale = modelScale(m), with3 = scale ? { scale } : {}
  if (m.path.startsWith(EMBED)) { const id = 'embed:' + m.path.slice(EMBED.length); return STEP_FILE.test(id) ? [{ at: 'board', id, key: scaled(id, scale), ...with3 }] : [] }
  const { root, rest, absolute } = modelPath(m.path), rel = kicadModelRel(m.path), out: ModelSpot[] = []
  if (!/\.(step|stp|stpz|wrl|wrz)$/i.test(rest)) return []
  const kicad = () => { if (rel) out.push({ at: 'kicad', rel, key: scaled('kicad:' + rel, scale), ...with3 }) }
  // Eine Pfadvariable eines anderen Rechners sagt hier nichts; absolute Pfade gelten nur, wenn sie in den Projektordner zeigen
  const folder = () => { if (rest && (!root || root === 'KIPRJMOD')) out.push({ at: 'folder', rel: rest, key: scaled('folder:' + rest, scale), ...with3 }) }
  if (root === 'KIPRJMOD' || absolute) { folder(); kicad() } else { kicad(); folder() }
  return out
}

/** Lage eines Modells aus der Bauform (KiCad- oder EasyEDA-Zählung der Drehung) */
export const placeModel = (f: Footprint, m: ModelRef): Omit<Model3D, 'key' | 'name'> => fromEasyeda(m)
  ? { at: add(rotate(sideView(f, { x: m.offset[0], y: -m.offset[1] }), f.rot), f.at), rot: f.rot, rx: 0, ry: 0, rz: 0, dz: m.offset[2], side: f.side, ref: f.ref }
  : kicadPlace(f, m)

/** Was die Anwendung über einen Schlüssel weiß: true = geladen, false = gibt es hier nicht oder ist unlesbar, undefined = noch offen */
export type Have = (key: string) => boolean | undefined
/** Warum ein geladenes Modell nicht zum Bauteil passt; alone: das einzige des Bauteils */
export type Doubt = (f: Footprint, m: Model3D, alone: boolean) => string | undefined
export type ModelFrom = 'own' | 'board' | 'kicad' | 'folder' | 'easyeda' | 'auto'
export interface PartModels {
  f: Footprint
  /** platzierte, geladene Modelle; leer = das Bauteil hat hier kein echtes Modell */
  use: Model3D[]
  from?: ModelFrom
  /** mindestens eine Datei wird noch geholt */
  open: boolean
  /** Verweise aus der Quelldatei, zu denen es hier keine Datei gibt */
  missing: ModelRef[]
  /** geladene Modelle, die deutlich nicht zum Bauteil passen und darum nicht gezeigt werden, mit dem Grund (modelCheck.ts) */
  wrong?: { m: Model3D; why: string }[]
}
export interface ModelPlan {
  parts: PartModels[]
  /** Modelle ohne Bauteil (freie Körper aus Altium) */
  loose: Model3D[]
  /** Dateien, die dafür als Nächstes gebraucht werden */
  want: Map<string, ModelSpot>
}

/**
 * Modelle aller Bauteile auflösen: eigenes Modell des Nutzers, dann eingebettete, dann die Verweise der Bauform, zuletzt das
 * automatisch gefundene. Solange Dateien unterwegs sind, ruft die Anwendung das nach jeder Antwort erneut auf. doubt sagt zu einem
 * geladenen Modell, warum es nicht passt; dann gilt es als nicht vorhanden. Von Hand zugewiesene sind davon ausgenommen.
 */
export function planModels(board: Board, have: Have, own: (f: Footprint) => Model3D | undefined = () => undefined, doubt: Doubt = () => undefined): ModelPlan {
  const want = new Map<string, ModelSpot>(), inside = new Map<Footprint, Model3D[]>(), loose: Model3D[] = []
  const inFile = (m: Model3D): ModelSpot => ({ at: 'board', id: m.key, key: m.key })
  const refs = new Map<string, Footprint[]>()
  for (const f of board.footprints) if (f.ref) { const l = refs.get(f.ref); if (l) l.push(f); else refs.set(f.ref, [f]) }
  for (const m of board.models3d ?? []) {
    // eingebettete KiCad-Modelle stehen auch in der Bauform – dort samt Skalierung
    if (m.key.startsWith('embed:') || !board.stepData?.[m.key]) continue
    // derselbe Bezeichner mehrfach (Platine aus gleichen Kanälen): Das Modell gehört zum nächstgelegenen Bauteil
    const list = m.ref ? refs.get(m.ref) : undefined, d = (f: Footprint) => Math.hypot(f.at.x - m.at.x, f.at.y - m.at.y)
    if (list) { const f = list.length > 1 ? list.reduce((a, b) => d(b) < d(a) ? b : a) : list[0], l = inside.get(f); if (l) l.push(m); else inside.set(f, [m]) } else if (have(m.key)) loose.push(m); else if (have(m.key) === undefined) want.set(m.key, inFile(m))
  }
  const parts = board.footprints.map((f): PartModels => {
    const mine = own(f), got = mine && have(mine.key)
    if (mine && got === undefined) want.set(mine.key, { at: 'own', key: mine.key })
    if (mine && got !== false) return { f, use: got ? [mine] : [], from: 'own', open: !got, missing: [] }
    const use: Model3D[] = [], missing: ModelRef[] = [], wrong: { m: Model3D; why: string }[] = [], alone = (inside.get(f)?.length ?? 0) + visibleModels(f).length < 2
    let open = false, from: ModelFrom | undefined
    const ask = (spots: ModelSpot[], put: (s: ModelSpot) => Model3D): boolean => {
      for (const s of spots) {
        const h = have(s.key)
        if (h) { const m = put(s), why = doubt(f, m, alone); if (why) wrong.push({ m, why }); else { use.push(m); from ??= s.at } return true }
        if (h === undefined) { want.set(s.key, s); open = true; return true }
      }
      return false
    }
    for (const m of inside.get(f) ?? []) ask([inFile(m)], () => m)
    const name = (m: ModelRef) => m.path.replace(/\\/g, '/').split('/').pop()!
    for (const m of visibleModels(f)) if (!ask(modelSpots(m).filter(s => s.at !== 'board' || !!board.stepData?.[s.id]), s => ({ key: s.key, name: name(m), ...placeModel(f, m) }))) missing.push(m)
    const auto = foundModel(f)
    if (auto && !use.length && !open && !wrong.some(w => w.m.name === name(auto)) && ask(modelSpots(auto), s => ({ key: s.key, name: name(auto), ...placeModel(f, auto) })) && use.length) from = 'auto'
    return { f, use, from, open, missing, ...(wrong.length ? { wrong } : {}) }
  })
  return { parts, loose, want }
}

/** Pfad einer Datei der KiCad-3D-Bibliothek unterhalb des Bibliotheksordners */
export const kicadModelFile = (rel: string) => `${KICAD_3D_DIR}/${rel}.step`

// ---------- Messen ----------

export type Box3 = Omit<MeasuredBody, 'sig'>
/**
 * Hülle eines platzierten Modells im Bauteilsystem (x/y wie bei den Pads, z ab der Seite des Bauteils von der Platine weg).
 * points sind die Netzpunkte des Modells, wie sie die Ansicht zeigt (Skalierung und EasyEDA-Drehung schon eingerechnet).
 */
export function modelExtent(f: Pick<Footprint, 'at' | 'rot' | 'side'>, pl: Omit<Model3D, 'key' | 'name'>, points: Iterable<ArrayLike<number>>): Box3 | undefined {
  const M = toPart(f, pl), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (const p of points) for (let i = 0; i + 2 < p.length; i += 3) for (let k = 0; k < 3; k++) {
    const m = M[k], v = m[0] * p[i] + m[1] * p[i + 1] + m[2] * p[i + 2] + m[3]
    if (v < lo[k]) lo[k] = v
    if (v > hi[k]) hi[k] = v
  }
  return lo.every(Number.isFinite) && hi.every(Number.isFinite) ? { minX: lo[0], maxX: hi[0], minY: lo[1], maxY: hi[1], z0: lo[2], z1: hi[2] } : undefined
}
/** Netzpunkte eines platzierten Modells im Bauteilsystem durchgehen */
export function modelPoints(f: Pick<Footprint, 'at' | 'rot' | 'side'>, pl: Omit<Model3D, 'key' | 'name'>, points: Iterable<ArrayLike<number>>, take: (x: number, y: number, z: number) => void): void {
  const [X, Y, Z] = toPart(f, pl), at = (m: number[], p: ArrayLike<number>, i: number) => m[0] * p[i] + m[1] * p[i + 1] + m[2] * p[i + 2] + m[3]
  for (const p of points) for (let i = 0; i + 2 < p.length; i += 3) take(at(X, p, i), at(Y, p, i), at(Z, p, i))
}
/** Modell → Bauteilsystem: je Zeile die drei Faktoren und der Versatz */
function toPart(f: Pick<Footprint, 'at' | 'rot' | 'side'>, pl: Omit<Model3D, 'key' | 'name'>): number[][] {
  const P = modelPlacement(pl, 0), down = f.side === 'bottom' ? -1 : 1
  const at = (x: number, y: number, z: number): V3 => {
    const w = [0, 1, 2].map(i => P.r[i] * x + P.r[3 + i] * y + P.r[6 + i] * z + P.t[i])
    const l = rotate({ x: w[0] - f.at.x, y: -w[1] - f.at.y }, -f.rot)
    return [l.x, l.y, down * w[2]]
  }
  const o = at(0, 0, 0), ex = at(1, 0, 0), ey = at(0, 1, 0), ez = at(0, 0, 1)
  return [0, 1, 2].map(i => [ex[i] - o[i], ey[i] - o[i], ez[i] - o[i], o[i]])
}

const r3 = (v: number) => Math.round(v * 1000) / 1000
/** Misst die Modelle eines Bauteils zusammen; dieselbe Bauform mit demselben Modell wird nur einmal gerechnet (cache). */
export function measurePart(p: PartModels, points: (key: string) => Iterable<ArrayLike<number>> | undefined, cache: Map<string, Box3 | undefined>): MeasuredBody | undefined {
  let sum: Box3 | undefined
  for (const pl of p.use) {
    const l = rotate({ x: pl.at.x - p.f.at.x, y: pl.at.y - p.f.at.y }, -p.f.rot), turn = ((pl.rot - p.f.rot) % 360 + 360) % 360
    const id = [pl.key, p.f.side, pl.side, turn.toFixed(3), l.x.toFixed(4), l.y.toFixed(4), pl.rx, pl.ry, pl.rz, pl.dz].join('|')
    let b = cache.get(id)
    if (!b && !cache.has(id)) { const pts = points(pl.key); b = pts && modelExtent(p.f, pl, pts); cache.set(id, b) }
    if (b) sum = sum ? { minX: Math.min(sum.minX, b.minX), minY: Math.min(sum.minY, b.minY), maxX: Math.max(sum.maxX, b.maxX), maxY: Math.max(sum.maxY, b.maxY), z0: Math.min(sum.z0, b.z0), z1: Math.max(sum.z1, b.z1) } : b
  }
  return sum && { sig: bodySig(p.f) + (p.from === 'own' ? '+' : ''), minX: r3(sum.minX), minY: r3(sum.minY), maxX: r3(sum.maxX), maxY: r3(sum.maxY), z0: r3(sum.z0), z1: r3(sum.z1) }
}

/**
 * Gemessene Hüllen eintragen; ist nichts anders, kommt dieselbe Platine zurück. Fehlt die Modelldatei hier, bleibt eine frühere
 * Messung (sie passt noch zum Verweis); ein entferntes eigenes Modell nimmt seine Maße mit.
 */
export function withBodies(board: Board, plan: ModelPlan, points: (key: string) => Iterable<ArrayLike<number>> | undefined, cache: Map<string, Box3 | undefined>): Board {
  const next = new Map<Footprint, MeasuredBody | undefined>()
  for (const p of plan.parts) {
    if (p.open) continue
    // Fehlt eines von mehreren Modellen (Sockel da, Baustein nicht), wäre die gemessene Höhe zu klein – dann lieber keine
    const part = p.missing.length > 0 && p.from !== 'own' && p.from !== 'auto'
    const b = p.use.length && !part ? measurePart(p, points, cache) : undefined, a = p.f.body
    if (b ? !a || (Object.keys(b) as (keyof MeasuredBody)[]).some(k => a[k] !== b[k]) : a && (a.sig.endsWith('+') || p.wrong || !p.missing.length && !foundModel(p.f))) next.set(p.f, b)
  }
  if (!next.size) return board
  return { ...board, footprints: board.footprints.map(f => {
    if (!next.has(f)) return f
    const { body: _, ...rest } = f, b = next.get(f)
    return b ? { ...rest, body: b } : rest
  }) }
}
