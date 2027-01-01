// Hintergrund-Thread für die Differenzpaare (Aufruf: pairsJob.ts)
import './partDataIn'
import type { Board } from '@core/model'
import { pairsOf } from './pairsJob'

self.onmessage = (e: MessageEvent<Board>) => {
  let out = null
  try { out = pairsOf(e.data) } catch { /* unvollständige Platine: die Oberfläche sagt „nicht gerechnet" */ }
  ;(self as unknown as { postMessage(m: unknown): void }).postMessage(out)
}
