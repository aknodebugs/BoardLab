// Schritt „Prüfung": aufklappbare Gruppe gleichartiger Befunde und die Liste der Stellen eines Fertigungsbefunds.
import { useState, type ReactNode } from 'react'
import type { Board } from '@core/model'
import type { DfmSpot } from '@core/dfm'
import type { Finding } from '@core/checks'
import type { FindingGroup } from '@core/checkList'
import type { Waivable } from '@core/review/waivers'
import { WaiveButton } from './waiverUi'

/** Knöpfe zu den einzelnen Stellen; der Klick auf den Befund selbst zeigt die erste */
export function Spots({ spots, onShow }: { spots: DfmSpot[]; onShow(s: DfmSpot): void }) {
  const [all, setAll] = useState(false), max = 8
  if (spots.length < 2) return null
  return <div className="inact spots" data-help="check-dfm" onClick={e => e.stopPropagation()}>
    {(all ? spots : spots.slice(0, max)).map((s, i) => <button key={i} className="link" style={{ marginLeft: 0 }} title={s.layer?.startsWith('B.') ? 'Unterseite: im Layout zeigen' : 'Im Layout zeigen'} onClick={() => onShow(s)}>{s.refs?.filter(Boolean).join(' – ') || `Stelle ${i + 1}`}</button>)}
    {spots.length > max && <button className="link" style={{ marginLeft: 0 }} aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? 'Weniger' : `Alle ${spots.length} Stellen`}</button>}
  </div>
}

export function GroupRow({ g, rows, cur, canShow, onPick, board, onChange, sub }: { g: FindingGroup; rows: readonly (Finding & { w?: Waivable })[]; cur: number; canShow(f: Finding): boolean; onPick(i: number): void; board: Board; onChange?(b: Board): void; sub?(f: Finding, i: number): ReactNode }) {
  const [open, setOpen] = useState(false), here = g.idx.includes(cur), sev = rows[g.idx[0]].severity
  const w = g.idx.flatMap(i => rows[i].w ?? [])
  return <section className="impnotes" data-help={rows[g.idx[0]].category === 'Fertigung' ? 'check-dfm' : undefined}>
    <details className={sev === 'warn' ? 'beachten' : ''} open={open || here} onToggle={e => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary><span className={'chip ' + sev}>{g.idx.length}</span>{g.title}</summary>
      {g.note && <p className="hint" style={{ padding: '0 12px' }}>{g.note}</p>}
      <ul>{g.idx.map(i => { const f = rows[i], j = canShow(f); return <li key={i} className={'finding-li' + (j ? ' jump' : '') + (cur === i ? ' cur' : '')} style={j ? { cursor: 'pointer' } : undefined} title={j ? 'Klick zeigt die Stelle im Layout (F8: nächste)' : undefined} onClick={j ? () => onPick(i) : undefined}>
        <b>{f.title}</b><div>{f.detail}</div>{f.source && <p className="fsource">Quelle: {f.source}</p>}
        {sub?.(f, i)}
        {onChange && f.w && <WaiveButton items={[f.w]} board={board} onChange={onChange} />}
      </li> })}</ul>
      {onChange && w.length > 1 && <div style={{ padding: '0 12px 8px' }}><WaiveButton items={w} board={board} onChange={onChange} /></div>}
    </details>
  </section>
}
