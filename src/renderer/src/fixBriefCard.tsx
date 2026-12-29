// Offene Punkte an die KI geben: an die verbundene schicken oder als Text kopieren (Schritte „Prüfung" und „Stückliste & Export").
import { useEffect, useState } from 'react'
import { fixBrief, fixCount, type FixInput } from '@core/review/fixBrief'
import { failedTitle } from '@core/quality/gateText'
import { errText } from './asyncGuard'
import { viewApi } from './platform'
import type { VerdictRun, VerdictView } from './verdictJob'

/** Verbundene KI, die einen Hinweis annimmt; doc: Kennung des offenen Projekts bei gemeinsamer Arbeit */
export interface AiTarget { id: number; who: string; doc?: string }
/** Mehr nimmt die Leitung zur KI je Hinweis nicht an (net/liveView.ts) */
const NOTE_MAX = 2000
export const fixInput = (v: Pick<VerdictView, 'blockers' | 'todo' | 'notChecked' | 'confirm'>, name: string, easy: boolean): FixInput => ({ name, easy, blockers: v.blockers.map(b => `${failedTitle(b.title)}: ${b.detail}`), todo: v.todo, unchecked: v.notChecked, confirm: v.confirm })

export function FixBriefCard({ run, name, easy, ai }: { run: VerdictRun; name: string; easy: boolean; ai: AiTarget | null }) {
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false), v = run.data
  useEffect(() => setSaid(null), [v])
  if (!v) return null
  const i = fixInput(v, name, easy), n = fixCount(i); if (!n) return null
  const copy = async () => { try { await navigator.clipboard.writeText(fixBrief(i)); setSaid({ ok: true, text: 'Kopiert. In der Unterhaltung mit deiner KI einfügen.' }) } catch (e) { setSaid({ ok: false, text: `Die Zwischenablage hat den Text nicht angenommen (${errText(e)}).` }) } }
  const send = async () => {
    if (!ai) return
    setBusy(true)
    const ok = await viewApi?.send(ai.id, { t: 'note', note: { id: `${Date.now().toString(36)}-offen`, text: fixBrief(i, NOTE_MAX) }, ...(ai.doc !== undefined ? { doc: ai.doc } : {}) }).catch(() => false)
    setBusy(false); setSaid(ok ? { ok: true, text: `Liegt bereit. ${ai.who} liest ihn beim nächsten Schritt. Wartet ${ai.who} gerade auf dich, schreib dort kurz „weiter“.` } : { ok: false, text: `${ai.who} hat den Auftrag nicht angenommen. Mit „Für die KI kopieren“ geht es trotzdem.` })
  }
  return <div className="advice" data-help="fix-brief"><b>{n === 1 ? 'Einen offenen Punkt' : `${n} offene Punkte`} an die KI geben</b>
    Der Auftrag trennt, was sperrt, was anzusehen ist, was nicht geprüft ist und was nur du bestätigen kannst.
    <div className="row">{ai && <button className="primary" disabled={busy || run.busy} title={run.busy ? 'Wird gerade neu geprüft' : undefined} onClick={() => void send()}>An {ai.who} senden</button>}
      <button className={ai ? '' : 'primary'} disabled={run.busy} title={run.busy ? 'Wird gerade neu geprüft' : 'Legt den Auftrag als Text in die Zwischenablage'} onClick={() => void copy()}>Für die KI kopieren</button></div>
    {said && <p className={said.ok ? 'hint ok' : 'hint warn'} role="status">{said.text}</p>}</div>
}
