// Differenzpaare „wie gebaut" im Hintergrund rechnen: Die Feldrechnung braucht bei vielen Paaren über eine halbe Sekunde.
// Je Anfrage ein eigener Thread; eine neue Anfrage beendet die alte. Startet er nicht, rechnet das Fenster selbst.
import { feed } from './partData'
import { useEffect, useRef, useState } from 'react'
import { netElectrics, type PairElectrics } from '@core/current/overview'
import { suggestPairs } from '@core/edit/lengths'
import type { Board, Footprint } from '@core/model'
import { rulesOf } from '@core/rules'

export function pairsOf(board: Board): PairElectrics[] {
  const rules = rulesOf(board), list = [...(rules.diffPairs ?? []), ...suggestPairs(board, rules)]
  if (!list.length) return []
  const at = new Map(board.nets.map((n, i) => [n, i])), nets = new Set(list.flatMap(p => [at.get(p.p), at.get(p.n)]).filter((x): x is number => x !== undefined))
  // Spannen und Verfahren jetzt auslesen: Sie werden erst beim Lesen gerechnet
  return netElectrics(board, { nets, targets: board.pairTargets }).pairs.map(p => p.z ? { ...p, z: { ...p.z, basis: p.z.basis } } : p)
}

/** pairs: letzter fertiger Stand, null = noch nie gerechnet; busy: Der gezeigte Stand ist überholt, neuer kommt */
export function usePairs(board: Board): { pairs: PairElectrics[] | null; busy: boolean; failed: boolean } {
  const [st, setSt] = useState<{ pairs: PairElectrics[] | null; busy: boolean; failed: boolean }>({ pairs: null, busy: true, failed: false })
  // Nur die Pads zählen: Beschriftung und gefundene 3D-Modelle ändern die Bauteile, aber nicht die Paare
  const parts = useRef<Footprint[]>(board.footprints), old = parts.current
  if (old !== board.footprints && (old.length !== board.footprints.length || old.some((f, i) => f.pads !== board.footprints[i].pads))) parts.current = board.footprints
  useEffect(() => {
    let over = false, w: Worker | null = null
    setSt(s => ({ ...s, busy: true }))
    const done = (pairs: PairElectrics[] | null) => { if (!over) setSt(s => ({ pairs: pairs ?? s.pairs, busy: false, failed: !pairs })) }
    const local = () => { w?.terminate(); w = null; if (over) return; try { done(pairsOf(board)) } catch { done(null) } }
    const t = setTimeout(() => {
      try {
        w = new Worker(new URL('./pairsWorker.ts', import.meta.url), { type: 'module' })
        w.onerror = w.onmessageerror = local
        w.onmessage = (e: MessageEvent<PairElectrics[] | null>) => { w?.terminate(); w = null; done(e.data) }
        feed(w).postMessage({ ...board, stepData: undefined })
      } catch { local() }
    }, 120)
    return () => { over = true; clearTimeout(t); w?.terminate() }
  }, [board.tracks, board.vias, board.zones, board.nets, board.rules, board.stackup, board.copperThickness, board.thickness, board.copperLayers, board.pairTargets, parts.current]) // eslint-disable-line react-hooks/exhaustive-deps
  return st
}
