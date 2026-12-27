// Eine komplette Gehäuse-Rechnung: Geometrie, Prüfungen, Stückliste – als übertragbares Ergebnis (für den Worker).
import type { ManifoldToplevel } from 'manifold-3d'
import type { Board } from '../model'
import { buildCase, type BuildOpts, type CaseBuild, type CasePart, type ColumnInfo, type DomeInfo, type FaceFrame } from './build'
import { checkCase, type CaseCheck } from './checks'
import { caseBom, type CaseBomLine } from './bom'
import { pcbScrew, type Levels, type MountHole, type Opening, type PartBox, type Screw } from './derive'
import { loadManifold } from './manifold'
import { normalizeCase, type CaseFace, type CaseSettings, type CaseVent } from './types'

export interface CaseResult {
  parts: CasePart[]
  checks: CaseCheck[]
  bom: CaseBomLine[]
  size: CaseBuild['size']; full: CaseBuild['full']; bounds: CaseBuild['bounds']; faces: Record<CaseFace, FaceFrame>
  levels: Levels
  domes: DomeInfo[]; columns: ColumnInfo[]; holes: MountHole[]; openings: Opening[]; boxes: PartBox[]
  mount: { mode: CaseSettings['mount']; insert?: string; insertLabel?: string; hole: number; depth: number; thread: string; domeR: number }
  pcbScrew?: Screw; lidScrew?: CaseBuild['lidScrew']
  ventSuggest: CaseVent[]; ventOpen: CaseBuild['ventOpen']
  notes: string[]
  ms: number
}

/** Fehler am Körper, die oft an einer Steckertasche liegen */
const POCKET_TROUBLE = new Set(['pieces', 'skin', 'assemble', 'breach', 'snap', 'seat'])
/**
 * Gehäuse bauen und prüfen. Macht eine Steckertasche die Wand daneben zu dünn oder zerschneidet sie ein Teil, fällt sie weg, wenn
 * das Gehäuse dadurch besser wird; das Ergebnis nennt sie dann als Hinweis. Fenster, Chat und Ausgabe bauen alle über diesen Weg.
 */
export async function soundCase(w: ManifoldToplevel, board: Board, s: CaseSettings, opts: BuildOpts = {}): Promise<{ b: CaseBuild; checks: CaseCheck[] }> {
  const make = async (noPocket: string[]) => { const b = await buildCase(w, board, s, { ...opts, noPocket }), checks = checkCase(b, board); return { b, checks, bad: checks.filter(c => c.level === 'error' && POCKET_TROUBLE.has(c.id)) } }
  const score = (l: CaseCheck[]) => l.reduce((a, c) => a + (c.size ?? 1000), 0)
  let now = await make([]), off: string[] = []
  const tried = new Set<string>()
  for (let i = 0; i < 6 && now.bad.length; i++) {
    const spots = now.bad.flatMap(c => c.at ?? []), far = (o: Opening) => Math.min(Infinity, ...spots.map(p => Math.hypot(p.x - o.c.x, p.y - o.c.y)))
    const next = now.b.derived.openings.filter(o => o.on && o.pocket && !tried.has(o.key)).sort((p, q) => far(p) - far(q))[0]
    if (!next) break
    tried.add(next.key)
    const t = await make([...off, next.key])
    if (score(t.bad) < 0.9 * score(now.bad)) { now = t; off = [...off, next.key] }
  }
  return now
}

export async function computeCase(board: Board, settings?: CaseSettings, opts: BuildOpts & { wasmUrl?: string } = {}): Promise<CaseResult> {
  const t0 = Date.now()
  const w = await loadManifold(opts.wasmUrl)
  const s = normalizeCase(settings ?? board.case)
  const { b, checks } = await soundCase(w, board, s, opts)
  const d = b.derived
  return {
    parts: b.parts, checks, bom: caseBom(b), size: b.size, full: b.full, bounds: b.bounds, faces: b.faces, levels: d.levels,
    domes: b.domes, columns: b.columns, holes: d.holes, openings: d.openings, boxes: d.boxes,
    mount: { mode: d.mount.mode, insert: d.mount.insert?.id, insertLabel: d.mount.insert?.label, hole: d.mount.hole, depth: d.mount.depth, thread: d.mount.thread, domeR: d.mount.domeR },
    pcbScrew: pcbScrew(d, b.domes.length), lidScrew: b.lidScrew, ventSuggest: b.ventSuggest, ventOpen: b.ventOpen, notes: b.notes, ms: Date.now() - t0
  }
}
