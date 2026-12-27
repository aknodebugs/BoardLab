// Kopf des Arbeitsbereichs, über 3D-Ansicht, Layout und Schaltplan gleich: links die Freigaben, rechts die vier Häkchen und „Elektrik".
// Häkchen und „Elektrik" zeigen den Stand und springen in den Schritt „Prüfung“; nur die Freigaben haben eine eigene Karte.
import { useEffect, useRef, type ReactNode } from 'react'
import type { Board } from '@core/model'
import type { ApprovalState, ApprovalStep } from '@core/review/approvals'
import type { MarkId, StepCounts } from './statusJob'
import { ApprovalPanel, ApprovalStrip } from './approvals'
import { CheckMarks } from './checkMarks'
import { ELECTRIC_DT, type ElectricsRun } from './electricPanel'
import { electricHead } from './electricText'
import './headBar.css'

export type HeadCard = '' | 'ap'
export const ELECTRIC_KEY = 'Strg+Umschalt+E'

function Card({ name, wide, onClose, children }: { name: string; wide?: boolean; onClose(): void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    // Zurück zu dem Knopf, der die Karte geöffnet hat
    const from = document.activeElement as HTMLElement | null, b = box.current
    b?.focus({ preventScroll: true })
    return () => { if (b?.contains(document.activeElement) || document.activeElement === document.body) from?.focus?.({ preventScroll: true }) }
  }, [])
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && (box.current?.contains(e.target as Node) || (e.target as HTMLElement).closest?.('.headbar'))) { e.preventDefault(); e.stopPropagation(); close.current() } }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
  return <div ref={box} className={wide ? 'headcard wide' : 'headcard'} role="dialog" aria-label={name} tabIndex={-1}><button className="icon cardx" aria-label={`${name} schließen`} title="Schließen (Esc)" onClick={onClose}>✕</button><div className="cardin">{children}</div></div>
}

export interface HeadBarProps {
  board: Board; card: HeadCard; setCard(c: HeadCard): void
  counts: StepCounts | null; states: ApprovalState[]; findings: Partial<Record<ApprovalStep, string>>
  electrics: ElectricsRun
  /** Angaben, die die Platine nicht ändern (Freigabe, Strom je Netz) */
  onNote(b: Board): void
  /** Bereich, den der Schritt „Prüfung“ gerade zeigt */
  at: MarkId | 'el' | ''
  goChecks(area: MarkId): void; goElectric(): void
  /** gesetzt, wenn man von einem Befund aus hierher gesprungen ist */
  back?(): void
}
export function HeadBar(p: HeadBarProps) {
  const { card, setCard } = p, close = () => setCard(''), head = p.electrics.data ? electricHead(p.electrics.data.nets, ELECTRIC_DT, p.electrics.data.pairs) : undefined
  return <div className="headbar" role="region" aria-label="Freigaben, Prüfungen und Elektrik">
    <ApprovalStrip states={p.states} open={card === 'ap'} setOpen={o => setCard(o ? 'ap' : '')} />
    <span className="grow" />
    {p.back && <button className="elbtn backbtn" title="Zurück zum Befund im Schritt „Prüfung“" onClick={p.back}>← Prüfung</button>}
    <CheckMarks counts={p.counts} open={p.at} go={k => { close(); p.goChecks(k) }} />
    <span className="hbsep" />
    <button className={p.at === 'el' ? 'elbtn on' : 'elbtn'} data-help="head-bar" aria-pressed={p.at === 'el'} title={`${head ? [head.title, head.note].filter(Boolean).join(', ') : 'Ströme, Spannungsabfall und Erwärmung je Netz'} (${ELECTRIC_KEY})`} onClick={() => { close(); p.goElectric() }}>
      <svg className={'bolt ' + (head?.tone ?? 'open')} viewBox="0 0 16 16" aria-hidden="true"><path d="M9.2 1.8L3.4 9h4l-.6 5.2L12.6 7h-4z" /></svg>Elektrik</button>
    {card === 'ap' && <div className="capleft"><Card key="ap" name="Freigaben" onClose={close}><ApprovalPanel board={p.board} states={p.states} onChange={p.onNote} findings={p.findings} /></Card></div>}
  </div>
}
