// Stand der Prüfung durch eine KI, direkt am Gesamturteil: Ohne sie heißt keine Platine „bestellfertig". Der Weg dorthin steht daneben.
import { useState } from 'react'
import { AI_ADVICE, reviewOrder, type ReviewCheck } from '@core/review/reviewDone'
import { errText } from './asyncGuard'
import type { AiTarget } from './fixBriefCard'
import { viewApi } from './platform'

const HEAD: Record<ReviewCheck['state'], string> = { fehlt: 'Noch nicht von einer KI geprüft', teilweise: 'KI-Prüfung nicht vollständig', fertig: 'Von einer KI geprüft' }
export function AiReviewCard({ check, name, ai, onConnect, busy }: { check: ReviewCheck; name: string; ai: AiTarget | null; /** öffnet „KI verbinden" */ onConnect?(): void; busy?: boolean }) {
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null), done = check.state === 'fertig', who = check.by.length ? check.by.join(', ') : 'ohne Namen'
  const copy = async () => { try { await navigator.clipboard.writeText(reviewOrder(name)); setSaid({ ok: true, text: 'Kopiert. In der Unterhaltung mit deiner KI einfügen.' }) } catch (e) { setSaid({ ok: false, text: `Die Zwischenablage hat den Text nicht angenommen (${errText(e)}).` }) } }
  const send = async () => {
    if (!ai) return
    const ok = await viewApi?.send(ai.id, { t: 'note', note: { id: `${Date.now().toString(36)}-pruefen`, text: reviewOrder(name) }, ...(ai.doc !== undefined ? { doc: ai.doc } : {}) }).catch(() => false)
    setSaid(ok ? { ok: true, text: `Liegt bereit. ${ai.who} liest ihn beim nächsten Schritt. Wartet ${ai.who} gerade auf dich, schreib dort kurz „weiter“.` } : { ok: false, text: `${ai.who} hat den Auftrag nicht angenommen. Mit „Prüfauftrag kopieren“ geht es trotzdem.` })
  }
  return <div className={done ? 'hint' : 'advice'} data-help="guided-review" aria-busy={busy}><b>{HEAD[check.state]}{done ? '. ' : ''}</b>
    {done ? `${check.total} Zeilen beurteilt von ${who}. Der Name ist so gemeldet, nicht nachgeprüft. Nach einer Änderung ist nur die geänderte Stelle neu zu prüfen.`
      : `${check.state === 'teilweise' ? `${check.text.replace(/^[^:]*: /, '').replace(/^./, c => c.toUpperCase())}. ` : ''}Vorher heißt die Platine nicht „bestellfertig“. Dateien speichern geht trotzdem, darin steht dann, dass keine KI fertig geprüft hat.`}
    {!done && <div className="row">{ai ? <button className="primary" disabled={busy} onClick={() => void send()}>Prüfauftrag an {ai.who} senden</button> : onConnect && <button className="primary" onClick={onConnect}>KI verbinden …</button>}<button onClick={() => void copy()}>Prüfauftrag kopieren</button></div>}
    {said && <p className={said.ok ? 'hint ok' : 'hint warn'} role="status">{said.text}</p>}
    <p className="hint">{AI_ADVICE}</p></div>
}
