// Hintergrund-Thread zu heavyJob.ts
import './partDataIn'
import { keepStage, waitForStage, type StageFlow } from '@core/design/spreadPaths'
import type { Board } from '@core/model'
import { learnCatalog, type CatalogNote } from '@core/parts/catalog'
import { HEAVY, type HeavyKind } from './heavyRun'

// Wie im Fenster: Die Stromverteilung kommt fertig mit oder gilt als noch nicht gerechnet, damit beide dasselbe sagen
waitForStage()
self.onmessage = (e: MessageEvent<{ id: number; kind: HeavyKind; input: { board: Board; stage?: StageFlow | null; notes?: CatalogNote[] } }>) => {
  const { id, kind, input } = e.data, post = (m: unknown) => (self as unknown as { postMessage(m: unknown): void }).postMessage(m)
  try { learnCatalog(input.notes ?? []); keepStage(input.board, input.stage); post({ id, out: (HEAVY[kind] as (i: unknown) => unknown)(input) }) } catch (x) { post({ id, why: x instanceof Error ? x.message : String(x) }) }
}
