// Prüfauftrag zum Mitnehmen: Schaltung und Befunde als Text für eine Durchsicht durch einen Kollegen oder einen KI-Assistenten.
// Das Programm selbst ruft keine kostenpflichtige Schnittstelle auf.
import { useState } from 'react'
import type { Board } from '@core/model'
import { REVIEW_TASK, reviewBrief } from '@core/review/brief'
import { saveFile } from './platform'
import { errText } from './asyncGuard'

export function ReviewBrief({ board }: { board: Board }) {
  const [copied, setCopied] = useState(false)
  const [err, setErr] = useState('')
  const text = () => REVIEW_TASK + '\n\n---\n\n' + reviewBrief(board)
  // die Zwischenablage kann gesperrt sein (anderes Programm, Fernzugriff, Fenster nicht vorn) – dann nicht „Kopiert" behaupten
  const copy = async () => {
    setErr(''); setCopied(false)
    try { await navigator.clipboard.writeText(text()); setCopied(true); setTimeout(() => setCopied(false), 2500) } catch (e) { setErr(`Die Zwischenablage hat den Text nicht angenommen (${errText(e)}).`) }
  }
  const save = async () => { try { if (await saveFile(`${(board.name || 'Platine').replace(/[^\w.-]+/g, '_')}-pruefauftrag.md`, text())) setErr('') } catch (e) { setErr(`Speichern nicht möglich: ${errText(e)}`) } }
  return <>
    <h2>Zweite Durchsicht</h2>
    <p className="hint">Für das, was Regeln nicht finden: Der Prüfauftrag fasst Bauteile, Netze mit allen Anschlüssen und die Befunde von oben als Text zusammen – zum Einfügen in einen KI-Assistenten oder zum Weitergeben an einen Kollegen. Gesendet wird von hier aus nichts.</p>
    <div className="row"><button onClick={() => void copy()} title="Legt den Text in die Zwischenablage">{copied ? 'Kopiert' : 'Prüfauftrag kopieren'}</button><button onClick={() => void save()} title="Denselben Text als Datei speichern (Markdown)">Als Datei …</button></div>
    {err && <div className="advice err" role="alert"><b>Das hat nicht geklappt</b>{err}</div>}
  </>
}
