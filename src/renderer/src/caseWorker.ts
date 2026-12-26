// Gehäuse-Rechnung im Hintergrund: Geometrie (manifold-3d, WebAssembly), Prüfungen, Stückliste, Exporte.
import wasmUrl from 'manifold-3d/manifold.wasm?url'
import type { Board } from '@core/model'
import { computeCase, soundCase } from '@core/case/studio'
import { loadManifold } from '@core/case/manifold'
import { type AddonMesh, type CasePart } from '@core/case/build'
import { export3mf, export3mfPlates, exportCaseStep, exportStl } from '@core/case/export'
import { buildTestPiece } from '@core/case/testPiece'
import { meshHits, placePoints, type Placement } from '@core/case/collide'
import { deriveCase } from '@core/case/derive'
import { normalizeCase, type CaseSettings } from '@core/case/types'
import { caseHeat, type CaseGeo, type HeatPart } from '@core/case/heat'

export type CaseJob =
  | { kind: 'case'; id: number; board: Board; settings: CaseSettings; powers: Record<string, number>; addons: AddonMesh[] }
  | { kind: '3mf' | 'stl' | 'step'; id: number; board: Board; settings: CaseSettings; powers: Record<string, number>; addons: AddonMesh[]; part?: string; title: string }
  | { kind: 'test'; id: number; board: Board; settings: CaseSettings; as: '3mf' | 'stl' }
  | { kind: 'heat'; id: number; board: Board; settings: CaseSettings; geo: CaseGeo; parts: HeatPart[] }
  | { kind: 'collide'; id: number; board: Board; settings: CaseSettings; mesh: { position: Float32Array; index: Uint32Array }; place: Placement }

const buffers = (parts: CasePart[]) => parts.flatMap(p => [p.mesh.position.buffer, p.mesh.index.buffer])

self.onmessage = async (e: MessageEvent<CaseJob>) => {
  const job = e.data
  const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer)
  try {
    if (job.kind === 'case') {
      const r = await computeCase(job.board, job.settings, { powers: job.powers, addons: job.addons, wasmUrl })
      post({ type: 'case', id: job.id, result: r }, buffers(r.parts) as Transferable[])
    } else if (job.kind === '3mf' || job.kind === 'stl' || job.kind === 'step') {
      const w = await loadManifold(wasmUrl)
      const { b } = await soundCase(w, job.board, normalizeCase(job.settings), { powers: job.powers, addons: job.addons })
      const parts = job.part ? b.parts.filter(p => p.id === job.part) : b.parts
      if (!parts.length) throw new Error('Dieses Gehäuseteil gibt es mit den jetzigen Einstellungen nicht.')
      // 3MF: je Druckplatte eine Datei
      const files = job.kind === '3mf' ? export3mfPlates(parts, job.title) : [job.kind === 'step' ? new TextEncoder().encode(exportCaseStep(parts, job.title)) : exportStl(parts[0])]
      post({ type: 'file', id: job.id, files }, files.map(f => f.buffer))
    } else if (job.kind === 'test') {
      const w = await loadManifold(wasmUrl)
      const t = buildTestPiece(w, job.board, normalizeCase(job.settings))
      const bytes = job.as === '3mf' ? export3mf([t.part], 'Passstück') : exportStl(t.part)
      post({ type: 'file', id: job.id, bytes, info: t.info }, [bytes.buffer])
    } else if (job.kind === 'heat') {
      // Wärme im Gehäuse: Knotennetz + Platinen-Thermik (rechnet hier, nicht im Fenster)
      const s = normalizeCase(job.settings), r = caseHeat(job.board, s, job.geo, job.parts, { lage: s.heat.lage })
      post({ type: 'heat', id: job.id, result: r }, r.board ? [r.board.field.buffer] : [])
    } else if (job.kind === 'collide') {
      const d = deriveCase(job.board, normalizeCase(job.settings))
      const pos = placePoints(job.mesh.position, job.place)
      const hits = meshHits(pos, job.mesh.index, d.boxes, { outline: d.outline, T: d.levels.T })
      post({ type: 'collide', id: job.id, hits })
    }
  } catch (err) { post({ type: 'error', id: job.id, message: (err as Error).message }) }
}
