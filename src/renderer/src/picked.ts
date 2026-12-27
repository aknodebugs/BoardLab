// Was gerade ausgewählt ist, für den Hinweis an Claude („dieses Bauteil"): Layout und Schaltplan melden ihre Auswahl hier an.
import { useEffect, useRef, useSyncExternalStore } from 'react'

export interface Picked { refs: string[]; nets: string[] }
const NONE: Picked = { refs: [], nets: [] }
let now = NONE
const listeners = new Set<() => void>()
const set = (p: Picked) => { if (p.refs.join() === now.refs.join() && p.nets.join() === now.nets.join()) return; now = p; for (const l of listeners) l() }

/** Auswahl eines Editors melden; beim Schließen ist nichts mehr ausgewählt */
/** off: mitlaufende Ansicht der geteilten Darstellung – es zählt die Auswahl der Ansicht, in der gearbeitet wird */
export function usePickedBy(refs: string[], nets: string[], off = false) {
  const key = refs.join('\n') + '\0' + nets.join('\n')
  useEffect(() => { if (!off) set({ refs: [...new Set(refs)].filter(Boolean).slice(0, 20), nets: [...new Set(nets)].filter(Boolean).slice(0, 20) }) }, [key, off]) // eslint-disable-line react-hooks/exhaustive-deps
  const mute = useRef(off); mute.current = off
  useEffect(() => () => { if (!mute.current) set(NONE) }, [])
}
export const pickedNow = () => now
export const usePicked = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => now)
