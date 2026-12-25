// Kopf des Arbeitsbereichs, über 3D-Ansicht, Layout und Schaltplan gleich: links die Freigaben, rechts die vier Häkchen und „Elektrik".
// Immer nur eine Karte ist offen; sie bleibt stehen, während man in der Ansicht dreht oder im Layout zur Stelle springt.
import { useEffect, useRef, type ReactNode } from 'react'
import type { Board } from '@core/model'
import type { ApprovalState, ApprovalStep } from '@core/review/approvals'
import type { MarkId, MarkRow, StepCounts } from './statusJob'
import { ApprovalPanel, ApprovalStrip } from './approvals'
import { CheckMarks, MarkList, MARKS } from './checkMarks'
import { ELECTRIC_DT, ElectricPanel, type ElectricsRun } from './electricPanel'
import { electricHead } from './electricText'
import './headBar.css'

export type HeadCard = '' | 'el' | 'ap' | MarkId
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
  electrics: ElectricsRun; netFocus: string; setNetFocus(n: string): void
  /** Angaben, die die Platine nicht ändern (Freigabe, Strom je Netz) */
  onNote(b: Board): void
  /** Netzspannung: ändert Prüfungen und Rechnungen */
  onVolts(b: Board): void
  show(r: MarkRow): void; goChecks(): void; goFlow(): void
}
export function HeadBar(p: HeadBarProps) {
  const { card, setCard } = p, close = () => setCard(''), head = p.electrics.data ? electricHead(p.electrics.data.nets, ELECTRIC_DT, p.electrics.data.pairs) : undefined, mark = MARKS.find(m => m.id === card)
  return <div className="headbar" role="region" aria-label="Freigaben, Prüfungen und Elektrik">
    <ApprovalStrip states={p.states} open={card === 'ap'} setOpen={o => setCard(o ? 'ap' : '')} />
    <span className="grow" />
    <CheckMarks counts={p.counts} open={card} setOpen={k => setCard(k as HeadCard)} />
    <span className="hbsep" />
    <button className={card === 'el' ? 'elbtn on' : 'elbtn'} data-help="head-bar" aria-expanded={card === 'el'} title={`${head ? [head.title, head.note].filter(Boolean).join(', ') : 'Ströme, Spannungsabfall und Erwärmung je Netz'} (${ELECTRIC_KEY})`} onClick={() => setCard(card === 'el' ? '' : 'el')}>
      <svg className={'bolt ' + (head?.tone ?? 'open')} viewBox="0 0 16 16" aria-hidden="true"><path d="M9.2 1.8L3.4 9h4l-.6 5.2L12.6 7h-4z" /></svg>Elektrik</button>
    {card === 'el' && <Card key="el" name="Elektrik" wide onClose={close}><ElectricPanel board={p.board} run={p.electrics} focus={p.netFocus} setFocus={p.setNetFocus} onChange={p.onNote} onVolts={p.onVolts} goFlow={p.goFlow} /></Card>}
    {card === 'ap' && <div className="capleft"><Card key="ap" name="Freigaben" onClose={close}><ApprovalPanel board={p.board} states={p.states} onChange={p.onNote} findings={p.findings} /></Card></div>}
    {mark && <Card key={mark.id} name={mark.label} onClose={close}><MarkList id={mark.id} counts={p.counts} show={p.show} goChecks={p.goChecks} /></Card>}
  </div>
}
