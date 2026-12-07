// Prüfauftrag zum Mitnehmen: Schaltung und Befunde als Text für eine Durchsicht durch einen Kollegen oder einen KI-Assistenten.
// Das Programm selbst ruft keine kostenpflichtige Schnittstelle auf.
import { useState } from 'react'
import type { Board } from '@core/model'
import { REVIEW_TASK, reviewBrief } from '@core/review/brief'

export function ReviewBrief({ board }: { board: Board }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { await navigator.clipboard.writeText(REVIEW_TASK + '\n\n---\n\n' + reviewBrief(board)); setCopied(true); setTimeout(() => setCopied(false), 2500) }
  return <>
    <h2>Zweite Durchsicht</h2>
    <p className="hint">Für das, was Regeln nicht finden: Der Prüfauftrag fasst Bauteile, Netze mit allen Anschlüssen und die Befunde von oben als Text zusammen – zum Einfügen in einen KI-Assistenten oder zum Weitergeben an einen Kollegen. Gesendet wird von hier aus nichts.</p>
    <div className="row"><button onClick={copy}>{copied ? 'Kopiert' : 'Prüfauftrag kopieren'}</button></div>
  </>
}
