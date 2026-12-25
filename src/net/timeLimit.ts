/** Fristen, solange das Sammelsignal lebt */
const held = new WeakMap<AbortSignal, AbortSignal>()
/**
 * Bricht nach ms ab oder sobald outer es tut. AbortSignal.any hält die Frist nur schwach: In Electron 33 (Node 20) räumt die
 * Speicherbereinigung sie weg, und eine hängende Verbindung wartet ewig – darum wird sie hier festgehalten.
 */
export function within(ms: number, outer?: AbortSignal): AbortSignal {
  const limit = AbortSignal.timeout(ms)
  if (!outer) return limit
  const both = AbortSignal.any([outer, limit])
  held.set(both, limit)
  return both
}
