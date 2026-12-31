// Grenzen des Leseprozesses (nur sheetWorker.ts lädt das, und zwar vor pdf.js). Die Speichergrenze von Node gilt nur für gewöhnliche Objekte;
// pdf.js entpackt aber in Puffer außerhalb davon, und wenige kB doppelt gepackt ergeben Gigabytes. Darum zwei Sperren:
// 1. Kein Puffer wird größer als MAX_BUFFER. Entpackt wird nur noch auf dem Weg, der diese Puffer benutzt.
// 2. Ein Wächter in einem eigenen Faden misst den Verbrauch des ganzen Prozesses und beendet ihn, auch wenn das Lesen gerade nicht Luft holt.
import { Worker } from 'node:worker_threads'

export const MAX_BUFFER = 128 * 2 ** 20
export function limitBuffers(max = MAX_BUFFER): void {
  const size = (v: unknown) => typeof v === 'number' ? v : v && typeof v === 'object' && !(v instanceof ArrayBuffer) && !(typeof SharedArrayBuffer !== 'undefined' && v instanceof SharedArrayBuffer) ? Number((v as { length?: number }).length) || 0 : 0
  for (const k of ['Uint8Array', 'Uint8ClampedArray'] as const) {
    const Real = globalThis[k] as unknown as new (...a: unknown[]) => object
    ;(globalThis as Record<string, unknown>)[k] = new Proxy(Real, { construct(t, args, as) { if (size(args[0]) > max) throw new RangeError('Datenstrom zu groß'); return Reflect.construct(t, args, as) as object } })
  }
  // Die Fassung des Systems sammelt alles, bevor jemand die Länge prüfen kann. Fehlt sie, nimmt pdf.js seine eigene mit den begrenzten Puffern
  delete (globalThis as Record<string, unknown>).DecompressionStream
}

/** Erfüllt sich, sobald der Wächter misst; vorher darf nichts gelesen werden */
export function watchMemory(maxMb: number, every = 40): Promise<void> {
  const w = new Worker(`const { parentPort } = require('node:worker_threads')
setInterval(() => { if (process.memoryUsage.rss() > ${Math.round(maxMb)} * 1e6) process.kill(process.pid, 'SIGKILL') }, ${Math.round(every)})
parentPort.postMessage('da')`, { eval: true, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 16 } })
  w.unref()
  return new Promise((ok, no) => { w.once('message', () => ok()); w.once('error', no) })
}
