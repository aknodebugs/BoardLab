// Zahl der offenen Befunde für die Punkte in der Schrittleiste, im Hintergrund: Bei großen Platinen rechnet die
// Regelprüfung über eine Sekunde, so lange stünde sonst das Fenster (Aufruf: statusJob.ts).
import './partDataIn'
import { stepCounts, type StepCounts } from './statusJob'
import type { Board } from '@core/model'
import { learnCatalog, type CatalogNote } from '@core/parts/catalog'

self.onmessage = (e: MessageEvent<{ id: number; board: Board; notes?: CatalogNote[] }>) => {
  let counts: StepCounts | null = null
  try { learnCatalog(e.data.notes ?? []); counts = stepCounts(e.data.board) } catch { /* unvollständige Platine: kein Punkt statt eines falschen */ }
  ;(self as unknown as { postMessage(m: unknown): void }).postMessage({ id: e.data.id, counts })
}
