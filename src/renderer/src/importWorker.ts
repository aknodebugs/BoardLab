// Platinendatei im Hintergrund lesen, damit das Fenster bei großen Dateien bedienbar bleibt (Aufruf: importJob.ts).
import { importBoard, listBoards, type SideFiles } from '@core/importBoard'
import type { BoardItem } from '@core/import/archive'
import type { Board } from '@core/model'

export type ImportRequest = { id: number; op: 'open' | 'list' | 'peek'; name: string; bytes: Uint8Array; side: SideFiles; items?: BoardItem[] }
/** Kenndaten einer Platine für die Auswahl; error: Diese Datei lässt sich nicht öffnen */
export interface BoardFacts { id: string; parts?: number; w?: number; h?: number; layers?: number; error?: string }
export type ImportReply = { id: number; board: Board } | { id: number; choice: BoardItem[] } | { id: number; fact: BoardFacts } | { id: number; error: string }

const post = (r: ImportReply) => (self as unknown as { postMessage(m: unknown): void }).postMessage(r)
self.onmessage = (e: MessageEvent<ImportRequest>) => {
  const { id, op, name, bytes, side, items } = e.data
  if (op === 'peek') {
    for (const i of items ?? []) {
      try { const b = importBoard(name, bytes, { board: i.id }); post({ id, fact: { id: i.id, parts: b.footprints.filter(f => f.ref).length, w: b.bbox.maxX - b.bbox.minX, h: b.bbox.maxY - b.bbox.minY, layers: b.copperLayers.length } }) } catch (x) { post({ id, fact: { id: i.id, error: (x as Error).message } }) }
    }
    return
  }
  try {
    // Mehrere Platinen in der Datei: Welche, entscheidet der Nutzer
    const list = side.board === undefined ? listBoards(name, bytes) : []
    if (op === 'list' || list.length > 1) post({ id, choice: list })
    else post({ id, board: importBoard(name, bytes, side) })
  } catch (x) { post({ id, error: (x as Error).message }) }
}
