// Was gerade ausgewählt ist, für den Hinweis an Claude („dieses Bauteil"): Layout und Schaltplan melden ihre Auswahl hier an.
import { useEffect, useSyncExternalStore } from 'react'

export interface Picked { refs: string[]; nets: string[] }
const NONE: Picked = { refs: [], nets: [] }
let now = NONE
const listeners = new Set<() => void>()
const set = (p: Picked) => { if (p.refs.join() === now.refs.join() && p.nets.join() === now.nets.join()) return; now = p; for (const l of listeners) l() }

/** Auswahl eines Editors melden; beim Schließen ist nichts mehr ausgewählt */
export function usePickedBy(refs: string[], nets: string[]) {
  const key = refs.join('\n') + '\0' + nets.join('\n')
  useEffect(() => { set({ refs: [...new Set(refs)].filter(Boolean).slice(0, 20), nets: [...new Set(nets)].filter(Boolean).slice(0, 20) }) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => set(NONE), [])
}
export const pickedNow = () => now
export const usePicked = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => now)
