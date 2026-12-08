// Eine komplette Gehäuse-Rechnung: Geometrie, Prüfungen, Stückliste – als übertragbares Ergebnis (für den Worker).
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
  size: CaseBuild['size']; bounds: CaseBuild['bounds']; faces: Record<CaseFace, FaceFrame>
  levels: Levels
  domes: DomeInfo[]; columns: ColumnInfo[]; holes: MountHole[]; openings: Opening[]; boxes: PartBox[]
  mount: { mode: CaseSettings['mount']; insert?: string; insertLabel?: string; hole: number; depth: number; thread: string; domeR: number }
  pcbScrew?: Screw; lidScrew?: CaseBuild['lidScrew']
  ventSuggest: CaseVent[]
  notes: string[]
  ms: number
}

export async function computeCase(board: Board, settings?: CaseSettings, opts: BuildOpts & { wasmUrl?: string } = {}): Promise<CaseResult> {
  const t0 = Date.now()
  const w = await loadManifold(opts.wasmUrl)
  const s = normalizeCase(settings ?? board.case)
  const b = await buildCase(w, board, s, opts)
  const checks = checkCase(b, board)
  const d = b.derived
  return {
    parts: b.parts, checks, bom: caseBom(b), size: b.size, bounds: b.bounds, faces: b.faces, levels: d.levels,
    domes: b.domes, columns: b.columns, holes: d.holes, openings: d.openings, boxes: d.boxes,
    mount: { mode: d.mount.mode, insert: d.mount.insert?.id, insertLabel: d.mount.insert?.label, hole: d.mount.hole, depth: d.mount.depth, thread: d.mount.thread, domeR: d.mount.domeR },
    pcbScrew: pcbScrew(d, b.domes.length), lidScrew: b.lidScrew, ventSuggest: b.ventSuggest, notes: b.notes, ms: Date.now() - t0
  }
}
