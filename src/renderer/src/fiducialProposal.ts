// Vorschlag für Passermarken, gemeinsam für Layout und Stückliste: erst zeigen, dann mit einem Klick übernehmen.
// Ändert sich die Platine (Rückgängig, Assistent, andere Änderung), verfällt der Vorschlag.
import { useEffect, useState } from 'react'
import type { Board } from '@core/model'
import { applyFiducials, fiducialFootprint, fiducialPlan, FID_LIB_ID, type FidPlan } from '@core/edit/fiducials'
import { loadFootprint } from './partSource'
import { useNow, useOnce } from './asyncGuard'

export interface FiducialProposal {
  /** offener Vorschlag (null = keiner) */
  plan: FidPlan | null
  /** Hinweis zum letzten Schritt (z. B. „schon 3 Passermarken") */
  info: string
  suggest(): void
  apply(): Promise<void>
  discard(): void
}

/** commit bekommt die neue Platine (vor dem Neufüllen) und gibt sie als einen Rückgängig-Schritt weiter. */
export function useFiducialProposal(board: Board, commit: (b: Board) => void): FiducialProposal {
  const [pend, setPend] = useState<{ base: Board; plan: FidPlan } | null>(null)
  const [info, setInfo] = useState('')
  const now = useNow({ board, pend }), once = useOnce()
  useEffect(() => { if (pend && pend.base !== board) { setPend(null); setInfo('Platine hat sich geändert – bitte neu vorschlagen.') } }, [board]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (pend) void loadFootprint(FID_LIB_ID) }, [pend])
  const suggest = () => {
    const plan = fiducialPlan(board)
    setInfo(plan.items.length ? '' : plan.notes.join(' ') || 'Keine Passermarken nötig.')
    setPend(plan.items.length ? { base: board, plan } : null)
  }
  // Ein zweiter Klick, während der Footprint lädt, setzte die Marken doppelt; „Verwerfen" in dieser Zeit gilt.
  const apply = async () => { await once.run(async () => {
    if (!pend) return
    const fp = await loadFootprint(FID_LIB_ID)
    if (!now.current?.pend) return
    if (now.current.board !== pend.base) { setPend(null); setInfo('Platine hat sich geändert – bitte neu vorschlagen.'); return }
    const n = pend.plan.items.length
    setPend(null)
    setInfo(`${n} Passermarke${n === 1 ? '' : 'n'} gesetzt. Strg+Z nimmt sie zurück.`)
    commit(applyFiducials(pend.base, pend.plan, fp ?? fiducialFootprint()))
  }) }
  return { plan: pend?.plan ?? null, info, suggest, apply, discard: () => { setPend(null); setInfo('') } }
}
