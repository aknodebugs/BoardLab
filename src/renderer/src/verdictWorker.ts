import './partDataIn'
import { verdictView, type VerdictAnswer, type VerdictInput } from './verdictJob'

self.onmessage = (e: MessageEvent<VerdictInput>) => {
  let out: VerdictAnswer
  try { out = { out: verdictView(e.data) } } catch (x) { console.error('Gesamturteil:', x); out = { out: null, why: x instanceof Error ? x.message : String(x) } }
  ;(self as unknown as { postMessage(m: unknown): void }).postMessage(out)
}
