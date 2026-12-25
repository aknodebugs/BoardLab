import { verdictView, type VerdictInput, type VerdictView } from './verdictJob'

self.onmessage = (e: MessageEvent<VerdictInput>) => {
  let out: VerdictView | null = null
  try { out = verdictView(e.data) } catch (x) { console.error('Gesamturteil:', x) }
  ;(self as unknown as { postMessage(m: unknown): void }).postMessage(out)
}
