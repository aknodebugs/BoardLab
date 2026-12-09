// Messen → Inbetriebnahme: Schritt-für-Schritt-Liste für die erste bestückte Platine, abhakbar, als Markdown, Druck oder PDF.
import { useMemo, useState } from 'react'
import type { Board } from '@core/model'
import type { PkgInfo } from '@core/packages'
import type { PartLibrary } from '@core/parts/resolve'
import type { CircuitConfig } from '@core/circuit/build'
import type { ThermalResult } from '@core/thermal/solver'
import { applyBringupState, bringupChecklist, fmtA, setStepStatus, type BringupSpot, type BringupStep, type StepStatus } from '@core/bringup/checklist'
import { bringupHtml, bringupMarkdown } from '@core/bringup/report'
import { printHtml, saveFile, savePdf } from './platform'

const STATUS: [Exclude<StepStatus, 'open'>, string, string][] = [['ok', '✓', 'in Ordnung'], ['fail', '!', 'Abweichung'], ['skip', '–', 'übersprungen']]

export function BringupPanel({ board, pkgs, lib, cfg, powers, thermal, ambient, onChange, showSpot }: {
  board: Board; pkgs: Map<string, PkgInfo>; lib: PartLibrary; cfg: CircuitConfig
  powers: Record<string, number>; thermal: ThermalResult | null; ambient: number
  onChange: (b: Board) => void
  showSpot: (s: BringupSpot) => void
}) {
  // Rechnung nur neu, wenn sich die Schaltung ändert – nicht beim Abhaken (board.bringup)
  const base = useMemo(() => {
    try { return { c: bringupChecklist(board, { pkgs, lib, cfg, powers, ambient, thermal: thermal?.parts, state: { status: {} } }), err: '' } } catch (e) { return { c: null, err: (e as Error).message } }
  }, [board.footprints, board.nets, board.schematic, board.rules, pkgs, lib, cfg, powers, ambient, thermal]) // eslint-disable-line react-hooks/exhaustive-deps
  const c = useMemo(() => base.c && applyBringupState(base.c, board.bringup), [base.c, board.bringup])
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [noteFor, setNoteFor] = useState<string | null>(null)
  if (!c) return <><h2>Inbetriebnahme</h2><div className="advice err"><b>Checkliste nicht erstellbar</b>{base.err}</div></>
  const set = (s: BringupStep, st: StepStatus, note?: string) => onChange({ ...board, bringup: setStepStatus(board.bringup, s.id, s.status === st && note === undefined ? 'open' : st, note) })
  const file = board.name.replace(/[^\w.+-]+/g, '_') + '_Inbetriebnahme'

  return (
    <div className="bringup" data-help="bringup">
      <h2>Inbetriebnahme <small>{c.done} von {c.total} erledigt</small></h2>
      <div className="row">
        <button onClick={() => saveFile(file + '.md', bringupMarkdown(c))} title="Checkliste als Markdown mit Kästchen speichern">Markdown</button>
        <button onClick={() => printHtml(bringupHtml(c))} title="Drucken (im Druckdialog auch „Als PDF speichern“)">Drucken</button>
        <button onClick={() => void savePdf(file + '.pdf', bringupHtml(c))} title="Als PDF-Datei speichern">PDF</button>
        {c.done > 0 && <button className="link" onClick={() => { if (confirm('Alle Haken und Notizen dieser Checkliste entfernen?')) onChange({ ...board, bringup: undefined }) }}>zurücksetzen</button>}
      </div>
      {c.notes.map((n, i) => <p key={i} className="hint">{n}</p>)}
      {c.supply.length > 0 && <div className="bu-supply">
        {c.supply.map(s => <div key={s.net}><b>Labornetzteil an {s.net}:</b> {s.vText}{s.limit !== undefined && <> · Begrenzung {fmtA(s.limit)}</>}{s.amps !== undefined && <> · erwartet ≈ {fmtA(s.amps)}</>}{s.estimated && <i className="est"> geschätzt</i>}</div>)}
      </div>}
      {c.sections.map(sec => {
        const done = sec.steps.filter(s => s.status !== 'open').length
        const isOpen = open[sec.id] ?? (done < sec.steps.length)
        return (
          <section key={sec.id} className="bu-sec">
            <h3 onClick={() => setOpen({ ...open, [sec.id]: !isOpen })}><span className="tw">{isOpen ? '▾' : '▸'}</span>{sec.title} <small>{done}/{sec.steps.length}</small></h3>
            {isOpen && sec.intro && <p className="hint">{sec.intro}</p>}
            {isOpen && sec.steps.map(s => (
              <div key={s.id} className={`bu-step ${s.status}`}>
                <div className="bu-btns">{STATUS.map(([k, sym, label]) => <button key={k} className={s.status === k ? 'on ' + k : ''} title={label} onClick={() => set(s, k)}>{sym}</button>)}</div>
                <div className="bu-body">
                  <div className="bu-text">{s.text}</div>
                  {s.where.length > 0 && <div className="bu-where">Messort: {s.where.map((w, i) => <span key={i}>{i > 0 && ', '}<button className="link" title="Auf der Platine zeigen" onClick={() => showSpot(w)}>{w.label}</button></span>)}
                    {s.ref && <> · Bezug <button className="link" onClick={() => showSpot(s.ref!)}>{s.ref.label}</button></>}</div>}
                  {s.expect && <div className="bu-expect">Soll: <b>{s.expect.text}</b>{s.expect.estimated && <i className="est"> geschätzt</i>}<div className="bu-src">{s.expect.source}</div></div>}
                  {(s.detail?.length || s.onFail) ? <details><summary>Herleitung und bei Abweichung</summary>
                    {s.detail?.map((d, i) => <div key={i} className="bu-src">{d}</div>)}
                    {s.onFail && <div className="bu-fail">Bei Abweichung: {s.onFail}</div>}
                  </details> : null}
                  {noteFor === s.id
                    ? <input autoFocus className="bu-note" defaultValue={s.note ?? ''} placeholder="Messwert oder Notiz" onBlur={e => { set(s, s.status, e.target.value); setNoteFor(null) }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setNoteFor(null) }} />
                    : <button className="link bu-notebtn" onClick={() => setNoteFor(s.id)}>{s.note ? `Notiz: ${s.note}` : 'Messwert eintragen'}</button>}
                </div>
              </div>
            ))}
          </section>
        )
      })}
    </div>
  )
}
