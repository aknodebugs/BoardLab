// Induktivität einer Schaltschleife im Hintergrund: Die Feldrechnung dauert 1 bis 3 s und hielte sonst das Fenster an.
import './partDataIn'
import type { Board } from '@core/model'
import { analyzeHotLoops } from '@core/emc/hotLoop'
import type { LoopInductance } from '@core/emc/loopBoard'

self.onmessage = (e: MessageEvent<{ board: Board; ref: string }>) => {
  const post = (r: LoopInductance) => (self as unknown as Worker).postMessage(r)
  try {
    const l = analyzeHotLoops(e.data.board).loops.find(x => x.ref === e.data.ref)
    post(l?.inductance ?? { why: 'Die Schleife ist auf dieser Platine nicht bestimmbar' })
  } catch (err) { post({ why: (err as Error).message }) }
}
