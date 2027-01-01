// Freigabeseite: Bild, offene Punkte, Teileverfügbarkeit, Bestätigungen und Dateien auf einer Seite, bevor ein Stand hinausgeht.
// Bestätigen kann hier nur der Nutzer; Offenes sperrt das Bündel nicht, es steht darin als nicht bestätigt.
import { aiLine } from '@core/review/reviewDone'
import { useMemo, useState, type ReactNode } from 'react'
import type { Board } from '@core/model'
import { assemblyPlan } from '@core/export/assemblyPlan'
import { hasBomPage } from '@core/export/bomPage'
import { sign, signedBy, signStates, signSum, stockView, type SignText } from '@core/export/signoff'
import { failedTitle } from '@core/quality/gateText'
import { LABEL } from './fileList'
import { Modal } from './layerDialog'
import type { Row } from './packageWorker'
import type { OrderFacts, VerdictRun, VerdictView } from './verdictJob'
import { VERDICT_TONE } from './verdictPanel'
import './releasePage.css'

export interface ReleaseFacts { run: VerdictRun; facts: OrderFacts }
const lines = (v: VerdictView) => v.blockers.map(b => `${failedTitle(b.title)}: ${b.detail}`)
/** Was davon ins Bündel geht (Freigabe.txt) */
export function signText(board: Board, r: ReleaseFacts, mask?: number): SignText {
  const v = r.run.busy ? null : r.run.data, states = signStates(board, v ? v.confirm : board.signoff?.items.map(i => i.text) ?? [], signSum(board, mask))
  return { ai: aiLine(board), verdict: v ? v.verdict : !board.footprints.length ? 'nicht geprüft, die Platine hat keine Bauteile' : r.run.failed ? 'nicht geprüft, die Rechnung ist ausgefallen' : 'nicht geprüft, die Prüfung lief beim Speichern noch', states, ...(v ? {} : { unknown: true }), ...(r.facts.assembly === false ? { bare: true } : {}), by: board.signoff?.by, blockers: v ? lines(v) : [], todo: v?.todo ?? [], notChecked: v ? v.notChecked : ['Gesamturteil'], stock: stockView(board, r.facts.parts, r.facts.qty, r.facts.at) }
}

const GROUPS: [Row['group'], string][] = [['fab', 'Fertigung'], ['assembly', 'Bestückung'], ['draw', 'Zeichnungen'], ['cad', 'CAD']]
const time = (t: number) => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
/** Lange Listen zeigen die ersten Zeilen, der Rest klappt auf */
function List({ l, bad, first = 4 }: { l: readonly string[]; bad?: boolean; first?: number }) {
  const [all, setAll] = useState(false)
  return <ul className={bad ? 'bad' : ''}>{(all ? l : l.slice(0, first)).map((t, i) => <li key={i}>{t}</li>)}{!all && l.length > first && <li className="more"><button className="link" onClick={() => setAll(true)}>{l.length - first} weitere zeigen</button></li>}</ul>
}

export function ReleasePage({ board, r, rows, off, busy, fields, mask, clash, onChange, onSave, onClose, go }: {
  board: Board; r: ReleaseFacts; /** erzeugte Dateien; leer = noch keine */ rows: Row[]; /** Grund, warum noch nicht gespeichert werden kann */ off?: string; busy: string
  /** Revision, Projekt, Bearbeiter */ fields: ReactNode; /** von Hand geänderte Lötstopp-Aufweitung */ mask?: number; clash?: ReactNode; onChange?(b: Board): void; onSave(): void; onClose(): void; /** zu einem Abschnitt der Seite dahinter */ go(id: string): void
}) {
  const v = r.run.data, sum = useMemo(() => signSum(board, mask), [board, mask]), states = signStates(board, v?.confirm ?? [], sum), done = states.filter(s => s.at).length
  const [side, setSide] = useState<'top' | 'bottom'>('top'), has = board.footprints.some(f => f.side === 'bottom' && f.pads.length)
  const pic = useMemo(() => 'data:image/svg+xml;utf8,' + encodeURIComponent(assemblyPlan(board, side, { project: board.titleBlock?.title || board.name, rev: board.titleBlock?.rev ?? '', date: new Date().toLocaleDateString('de-DE') }).svg), [board, side])
  const stock = useMemo(() => stockView(board, r.facts.parts, r.facts.qty, r.facts.at), [board, r.facts]), bare = r.facts.assembly === false, open = v ? [...lines(v), ...v.todo] : []
  const [by, setBy] = useState(board.signoff?.by ?? '')
  const keepBy = () => { const b = signedBy(board, by); if (b !== board) onChange?.(b) }
  const tone = v ? VERDICT_TONE[v.verdict] : 'warn'
  return <Modal onClose={onClose}><div className="dlg relpage" role="dialog" aria-label="Freigabe" data-help="release-page" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
    <div className="rphead"><h2>Freigabe</h2><span className={`rpverdict ${tone}`} aria-busy={r.run.busy}>{r.run.busy ? 'Wird neu geprüft …' : v ? v.verdict : 'nicht geprüft'}</span></div>
    <div className="rpgrid">
      <div className="rpleft">
        <img src={pic} alt={`Bestückungsplan ${side === 'top' ? 'Oberseite' : 'Unterseite'}`} />
        {has && <div className="row">{(['top', 'bottom'] as const).map(s => <button key={s} className={side === s ? 'on' : ''} aria-pressed={side === s} onClick={() => setSide(s)}>{s === 'top' ? 'Oberseite' : 'Unterseite'}</button>)}</div>}
        <div className="rel">{fields}</div>
        <section><h3>Dateien <small>{rows.length ? '' : 'noch nicht erzeugt'}</small></h3>
          {rows.length ? <div className="rpfiles">{[...new Set(rows.map(x => x.group))].map(g => { const l = rows.filter(x => x.group === g && x.out.length); return l.length ? <div key={g}><b>{GROUPS.find(x => x[0] === g)?.[1] ?? 'Weitere'}</b>{l.map(x => <span key={x.id} title={`${x.purpose}\n${x.out.join('\n')}`}>{LABEL[x.id] ?? x.id}<small>{x.out.length > 1 ? `${x.out.length} Dateien` : x.out[0].split('.').pop()?.toUpperCase()}</small></span>)}</div> : null })}<div><b>Berichte</b><span>Freigabe mit Bestätigungen und Offenem<small>TXT</small></span><span>Prüfbericht<small>MD</small></span><span>Änderungen, Importhinweise, Prüfsummen<small>TXT</small></span>{hasBomPage(board) && <span>Interaktive Stückliste zum Bestücken<small>HTML</small></span>}</div></div> : <button onClick={() => go('bom-fab')}>Zum Erzeugen</button>}</section>
      </div>
      <div className="rpright">
        {v && <p className={v.ai.state === 'fertig' ? 'hint' : 'rpstop'} role="status">{v.ai.state === 'fertig' ? `${v.ai.text}. Der Name ist so gemeldet, nicht nachgeprüft.` : `${v.ai.text}. So ist die Platine nicht bestellfertig.`}</p>}
        <section><h3>Offene Punkte <small>{v ? open.length || 'keine' : ''}</small></h3>
          {!v ? <p className="hint">{r.run.failed ? `Die Prüfung ist ausgefallen${r.run.why ? `: ${r.run.why}` : ''}.` : board.footprints.length ? 'Wird geprüft …' : 'Die Platine hat keine Bauteile, ein Gesamturteil gibt es dafür nicht.'}</p> : <>{v.blockers.length > 0 && <><p className="rpstop">Sperrt die Bestellung</p><List l={lines(v)} bad /></>}{v.todo.length > 0 && <List l={v.todo} />}
            {v.judged.length > 0 && <details><summary>{v.judged.length} Fragen von der KI beurteilt, nicht von BoardLab geprüft</summary><List l={v.judged} first={50} /></details>}
            {v.notChecked.length > 0 && <details><summary>{v.notChecked.length} Punkte hier nicht geprüft</summary><List l={v.notChecked} first={50} /></details>}</>}</section>
        {!bare && <section><h3>Teileverfügbarkeit <small>{stock.at ? `abgefragt am ${time(stock.at)} für ${stock.boards} Platinen` : 'noch nicht abgefragt'}</small></h3>
          {stock.at ? <>{stock.gone.length > 0 && <><p className="rpstop">Nicht lieferbar</p><List l={stock.gone} bad /></>}{stock.short.length > 0 && <><p className="rpstop">Zu wenig da</p><List l={stock.short} bad /></>}<p className="hint">{stock.ok} Teile ausreichend da{stock.unknown.length ? `, ${stock.unknown.length} nicht geprüft` : ''}. Bestände ändern sich täglich.</p>{stock.unknown.length > 0 && <details><summary>Nicht geprüft</summary><List l={stock.unknown} first={50} /></details>}{stock.old.length > 0 && <details><summary>{stock.old.length} ältere Auskünfte</summary><List l={stock.old} first={50} /></details>}</>
            : <button onClick={() => go('bom-order')}>Zum Abfragen</button>}</section>}
        <section><h3>Selbst bestätigen <small>{states.length ? `${done} von ${states.length}` : ''}</small></h3>
          {states.map(s => <label key={s.text} className={'rpcheck' + (s.at ? ' ok' : '')}><input type="checkbox" checked={!!s.at} disabled={!onChange} onChange={e => onChange?.(sign(signedBy(board, by), s.text, e.target.checked, Date.now(), sum))} /><span>{s.text}{s.at ? <small>bestätigt {time(s.at)}{s.by && s.by !== by.trim() ? ` von ${s.by}` : ''}</small> : s.stale ? <small className="warn">war bestätigt, die Platine ist seitdem geändert</small> : null}</span></label>)}
          <label className="rpby"><span>Freigegeben von</span><input value={by} maxLength={80} placeholder="Name" disabled={!onChange} onChange={e => setBy(e.target.value)} onBlur={keepBy} onKeyDown={e => { if (e.key === 'Enter') keepBy() }} /></label>
          <p className="hint">Haken setzt nur du, keine KI. Sie gelten für genau diesen Stand. Offene sperren nichts, sie stehen im Bündel als nicht bestätigt.</p></section>
      </div>
    </div>
    {clash}
    <div className="dlgbtns">{(off || busy || r.run.busy) && <span className="hint">{busy || off || 'Wird neu geprüft …'}</span>}<button onClick={onClose}>Schließen</button><button className="primary" disabled={!!off || !!busy || r.run.busy} onClick={() => { keepBy(); setTimeout(onSave) }}>Bündel speichern …</button></div>
  </div></Modal>
}
