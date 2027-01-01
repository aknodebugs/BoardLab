// „136 °C, zwischen 121 und 152 °C": ein Rechenwert mit Bereich und Herkunft als ruhige Zeile, aufgeklappt mit Verfahren,
// Eingaben und Grenzen. Dazu die Liste „Was BoardLab noch wissen möchte": offene Angaben aus allen Ergebnissen mit Eingabefeld.
// Die Texte stehen in basisText.ts.
import { useState, type ReactNode } from 'react'
import type { Basis } from '@core/calc/basis'
import type { Board } from '@core/model'
import { setStackup, stackupChoices, stackupOf } from '@core/stackup'
import { rangeText, sortInputs, trustLabel, trustMark, TRUST_TONE, isNotAsked, type Question, type Unit } from './basisText'
import { fmt } from './util'
import './basisNote.css'

/** hideValue: der Wert steht schon groß daneben, die Zeile nennt nur Bereich und Herkunft */
export function BasisNote({ basis, label, value, help, hideValue, ...u }: { basis: Basis | undefined; label?: ReactNode; value: number; help?: string; hideValue?: boolean } & Unit) {
  const shown = Number.isFinite(value) ? `${fmt(value * (u.scale ?? 1), u.digits ?? 0)} ${u.unit}` : 'nicht bekannt'
  const range = Number.isFinite(value) && <span className={basis?.lo === undefined && basis?.hi === undefined ? 'none' : ''}>{rangeText(basis, u)}</span>
  const two = !!label && !hideValue, line = <>{two && <em className="bnl">{label}</em>}<span className="bnv">{!two && label && <em>{label}</em>}{!hideValue && <b>{shown}</b>}{range}</span></>
  if (!basis) return <div className="bnote"><div className={two ? 'bnsum lab' : 'bnsum'}>{line}</div></div>
  const m = trustMark(basis), inputs = sortInputs(basis.inputs ?? [])
  return (
    <details className="bnote" data-help={help ?? 'basis'}>
      <summary className={two ? 'bnsum lab' : 'bnsum'} title="Rechenweg, Eingaben und Grenzen zeigen (Eingabetaste)">
        <i className="bntri" aria-hidden />{line}<span className={`bnmark ${m.tone}`} title={m.title}><i aria-hidden />{m.text}</span>
      </summary>
      <div className="bnbody">
        <p><b>Verfahren</b>{basis.method.replace(/\.$/, '')}.</p>
        {inputs.length > 0 && <div className="bninputs">{inputs.map((i, k) => (
          <div key={k}>
            <span className="n"><em>{i.name}</em> {i.value || 'keine Angabe'}</span>
            <span className={`bnmark ${TRUST_TONE[i.trust]}`}><i aria-hidden />{trustLabel(i.trust)}</span>
            {i.source && <small>{i.source}</small>}
          </div>))}</div>}
        {!!basis.limits?.length && <><b>Zu beachten</b><ul>{basis.limits.map((l, k) => <li key={k}>{l}</li>)}</ul></>}
      </div>
    </details>
  )
}

/** field: Eingabe zur Frage; done: Antwort in Worten, sobald es eine gibt; at: Verweis zum Anspringen */
export interface Answer { field: ReactNode; done?: string; at?: ReactNode; /** Feld unter der Frage statt daneben */ wide?: boolean }

/**
 * Offene Angaben. Beantwortete Fragen bleiben bis zur nächsten Rechnung stehen (nichts springt weg, die Antwort lässt sich
 * ändern); dafür sammelt der Aufrufer sie mit useQuestions.
 */
export function OpenQuestions({ list: given, answer, max = 4 }: { list: Question[]; answer(q: Question): Answer; max?: number }) {
  const [all, setAll] = useState(false), list = given.filter(q => !isNotAsked(q)), skipped = [...new Set(given.filter(isNotAsked).map(q => q.input.source ?? ''))]
  if (!list.length && !skipped.length) return null
  const rows = list.map(q => ({ q, a: answer(q) })), open = rows.filter(r => !r.a.done).length
  return (
    <section className="bnask" aria-label="Was BoardLab noch wissen möchte">
      <h3>Was BoardLab noch wissen möchte <span className={`bnmark ${open ? 'warn' : 'ok'}`}><i aria-hidden />{open ? `${open} offen` : list.length ? 'alles beantwortet' : 'nichts offen'}</span></h3>
      <ul>{rows.slice(0, all ? undefined : max).map(({ q, a }) => (
        <li key={q.id} className={`${a.done ? 'done' : ''}${a.wide ? ' wide' : ''}`}>
          <div className="q">{q.input.ask}{a.at}</div>
          <div className="f">{a.field}</div>
          <small>{a.done ? <>Beantwortet: {a.done}. Gilt ab der nächsten Rechnung.</> : q.input.value ? <>Bisher gerechnet mit {q.input.value} ({trustLabel(q.input.trust)}).{q.effect ? ` Ändert die Temperatur dort um ${q.effect > 100 ? 'mehr als 100 K' : `höchstens ${Math.round(q.effect)} K`}.` : ''}</> : <>Bisher nicht eingerechnet.{q.input.source ? ` ${q.input.source.replace(/\.$/, '')}.` : ''}</>}</small>
        </li>))}</ul>
      {rows.length > max && <button className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Weniger zeigen' : `Alle ${rows.length} Fragen zeigen`}</button>}
      {skipped.length > 0 && <details className="bnskip"><summary>Nicht gefragt, weil es nichts ändert ({skipped.length})</summary><ul>{skipped.map(t => <li key={t}>{t}.</li>)}</ul></details>}
    </section>
  )
}

/** Fragen über die Lebenszeit eines Ergebnisses sammeln: run wechselt mit jeder Rechnung und beginnt die Liste neu */
export function useQuestions(now: Question[], run: object | null): Question[] {
  const [keep] = useState(() => ({ run: null as object | null, list: new Map<string, Question>() }))
  if (run && run !== keep.run) { keep.run = run; keep.list.clear() }
  for (const q of now) keep.list.set(q.id, q)
  return [...keep.list.values()]
}

// ---------------------------------------------------------------- Antworten, die an der Platine hängen
/** Lagenaufbau festlegen (dieselbe Wahl wie im Impedanzrechner) */
export function stackAnswer(board: Board, onChange: (b: Board) => void): Answer {
  const st = stackupOf(board), choices = stackupChoices(board.copperLayers.length)
  return {
    wide: true, done: st.assumed ? undefined : st.name,
    field: choices.length ? <select aria-label="Lagenaufbau" value={st.assumed ? '' : st.id} onChange={e => { if (e.target.value) onChange(setStackup(board, e.target.value).board) }}>
      <option value="" disabled={!st.assumed}>bitte wählen …</option>
      {!st.assumed && !choices.some(c => c.id === st.id) && <option value={st.id}>{st.name}</option>}
      {choices.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select> : <span className="hint">Eigene Werte im Rechner unter „Impedanz" eintragen.</span>
  }
}

const CU: { key: 'outer' | 'inner'; label: string; um: number[] }[] = [{ key: 'outer', label: 'außen', um: [35, 70, 105] }, { key: 'inner', label: 'innen', um: [15.2, 17.5, 35, 70] }]
/** Kupferdicke der Lagen eintragen, für die die Datei keine nennt */
export function copperAnswer(board: Board, onChange: (b: Board) => void): Answer {
  const isIn = (l: string) => l !== 'F.Cu' && l !== 'B.Cu', of = (k: 'outer' | 'inner') => board.copperLayers.filter(l => isIn(l) === (k === 'inner'))
  const um = (l: string) => board.copperThickness[l] === undefined ? undefined : +(board.copperThickness[l] * 1000).toFixed(2)
  const known = board.copperLayers.every(l => um(l) !== undefined), de = (v: number) => String(v).replace('.', ',')
  return {
    wide: true, done: known ? board.copperLayers.map(l => `${l} ${de(um(l)!)} µm`).join(', ') : undefined,
    field: <>{CU.filter(c => of(c.key).length).map(c => {
      const v = um(of(c.key)[0])
      return <label key={c.key}>{c.label}<select aria-label={`Kupferdicke ${c.label}`} value={v ?? ''} onChange={e => { const t = +e.target.value / 1000; if (t > 0) onChange({ ...board, copperThickness: { ...board.copperThickness, ...Object.fromEntries(of(c.key).map(l => [l, t])) } }) }}>
        <option value="" disabled>?</option>{(v !== undefined && !c.um.includes(v) ? [v, ...c.um] : c.um).map(x => <option key={x} value={x}>{de(x)} µm</option>)}
      </select></label>
    })}</>
  }
}
