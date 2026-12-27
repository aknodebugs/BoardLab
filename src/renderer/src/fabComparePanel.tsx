// Stückliste & Export → „Fertiger vergleichen“: Preisspannen mehrerer Fertiger als Richtwert, Fertigungsgrenzen gegen die
// Platine, eigene Preise (im Projekt gespeichert). Die Werte stehen als Tabelle in core/export/fabCompare.ts.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Board } from '@core/model'
import { applyOverrides, compareFabs, fabCompareMarkdown, FAB_COMPARE_NOTE, FAB_MODELS, fmtRange, type FabCompareState, type FabResult, type FabRow } from '@core/export/fabCompare'
import { saveFile } from './platform'
import { errText } from './asyncGuard'
import { releaseName, revOf } from '@core/export/bundle'

export const num = (v: string) => { const t = v.trim().replace(',', '.'); return /^(\d+\.?\d*|\.\d+)$/.test(t) ? parseFloat(t) : undefined }
const show = (v: number) => String(+v.toFixed(4)).replace('.', ',')
/** Zahlenfeld mit Dezimalkomma: Unbrauchbares springt beim Verlassen auf den letzten Wert zurück; ein neuer Wert von außen erscheint, ohne das Feld neu anzulegen (der Fokus bliebe sonst nicht stehen) */
function Cell({ value, label, off, onCommit }: { value: number; label: string; off: boolean; onCommit(v: string): void }) {
  const [t, setT] = useState(() => show(value))
  useEffect(() => setT(show(value)), [value])
  return <input inputMode="decimal" aria-label={label} aria-invalid={num(t) === undefined} value={t} disabled={off} style={{ width: 72, textAlign: 'right' }} onChange={e => setT(e.target.value)}
    onBlur={() => { if (num(t) === undefined) setT(show(value)); else if (t !== show(value)) onCommit(t) }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setT(show(value)) }} />
}

/** Spanne in zwei Zeilen, getrennt nur am Strich */
const two = (r: { min: number; max: number }) => { const [a, b] = fmtRange(r, '').split('–'); return b ? <>{a}–<br />{b}</> : a }

export function FabComparePanel({ board, extended, onChange }: { board: Board; /** verschiedene Extended-Teile (JLCPCB-Rüstgebühr) */ extended: number; onChange?(b: Board): void }) {
  const state: FabCompareState = board.fabCompare ?? {}
  const c = useMemo(() => compareFabs(board, state, extended), [board, state, extended]) // eslint-disable-line react-hooks/exhaustive-deps
  const [edit, setEdit] = useState(FAB_MODELS[0].id), [saved, setSaved] = useState('')
  const set = (patch: Partial<FabCompareState>) => onChange?.({ ...board, fabCompare: { ...state, ...patch } })
  const model = applyOverrides(FAB_MODELS.find(m => m.id === edit)!, state.overrides)
  const setRow = (key: string, which: 'min' | 'max', v: string) => {
    const n = num(v); if (n === undefined) return
    const cur = model.rows.find(r => r.key === key)!
    const r = { min: cur.min, max: cur.max, [which]: n }
    set({ overrides: { ...state.overrides, [edit]: { ...state.overrides?.[edit], [key]: { min: Math.min(r.min, r.max), max: Math.max(r.min, r.max) } } } })
  }
  const reset = (key?: string) => {
    const ov = { ...state.overrides }, mine = { ...ov[edit] }
    if (key) delete mine[key]; else for (const k of Object.keys(mine)) delete mine[k]
    if (Object.keys(mine).length) ov[edit] = mine; else delete ov[edit]
    set({ overrides: Object.keys(ov).length ? ov : undefined })
  }
  const mark = (r: FabRow) => r.own ? <span className="chip info" title="Eigener Wert aus diesem Projekt">eigener Wert</span>
    : r.geschaetzt ? <span className="chip est" title={r.note ?? 'Spanne aus Erfahrung, nicht aus einer Preisliste'}>geschätzt</span>
    : <span className="chip ok" title={`${r.quelle}${r.stand ? ' (Stand ' + r.stand + ')' : ''}`}>belegt {r.stand}</span>
  const qtys = c.columns[0].results.map(r => r.qty)
  const bad = c.columns.filter(k => k.warnings.length).length
  return (
    <div data-help="bom-compare">
      <h2>Fertiger vergleichen <small>Richtwert · {c.columns.length} Fertiger{bad ? ` · ${bad} mit Einschränkung` : ''}</small></h2>
      <p className="hint">{FAB_COMPARE_NOTE}</p>
      <details className="fold" open>
        <summary>Summe je Stückzahl (Platine + Bestückung + Versand)</summary>
        <div className="row">
          <label className="field inline"><span>Oberfläche</span><select value={c.options.finish} onChange={e => set({ finish: e.target.value as 'hasl' | 'enig' })} disabled={!onChange}><option value="hasl">HASL (bleifrei)</option><option value="enig">ENIG (Gold)</option></select></label>
          <label className="field inline"><span>Lieferzeit</span><select value={c.options.lead} onChange={e => set({ lead: e.target.value as 'std' | 'fast' | 'express' })} disabled={!onChange}><option value="std">Standard</option><option value="fast">schnell</option><option value="express">Express</option></select></label>
          <label className="field inline"><input type="checkbox" checked={c.options.assembly} onChange={e => set({ assembly: e.target.checked })} disabled={!onChange} /> <span>mit SMD-Bestückung</span></label>
        </div>
        <div><table className="tbl fabsum">
          <thead><tr><th>Stück</th>{qtys.map(q => <th key={q} className="pr">{q}</th>)}</tr></thead>
          {/* Name über die ganze Breite, darunter je Kostenart eine Zeile: So passen alle Stückzahlen auch in die schmale Leiste */}
          {c.columns.map(k => <tbody key={k.fab.id} className={k.warnings.length ? 'warnrow' : ''}>
            <tr><td colSpan={qtys.length + 1}><b>{k.fab.name}</b>{k.warnings.length > 0 && <span className="chip warn" title={k.warnings.join('\n')}>passt nicht</span>}{k.unchecked.length > 0 && <span className="chip neutral" title={k.unchecked.join('\n')}>nicht alles geprüft</span>}{k.estimatedRows > 0 && <span className="chip est" title={`${k.estimatedRows} von ${k.fab.rows.length} Zeilen geschätzt`}>geschätzt</span>}</td></tr>
            {([['Summe', r => <b>{two(r.total)}</b>], ['Platine', r => two(r.pcb)], ['Bestückung', r => r.assembly ? two(r.assembly) : '–'], ['Versand', r => two(r.shipping)]] as [string, (r: FabResult) => ReactNode][]).map(([name, cell], i) =>
              <tr key={name} className={i ? 'part' : ''}><td>{name}</td>{k.results.map(r => <td key={r.qty} className="pr" title={r.notes.join('\n') || undefined}>{cell(r)}</td>)}</tr>)}
            {k.results.some(r => r.ordered !== r.qty) && <tr className="part warn"><td>bestellt</td>{k.results.map(r => <td key={r.qty} className="pr">{r.ordered}</td>)}</tr>}
          </tbody>)}
        </table></div>
        <p className="hint">US-Dollar, ohne Bauteile. Spanne = von günstigster bis teuerster Annahme der geschätzten Zeilen. {c.options.assembly && c.stats.smdParts === 0 ? 'Keine SMD-Bauteile – keine Bestückung.' : `Bestückung: ${c.stats.smdParts} SMD-Bauteile, ${c.stats.joints} Lötstellen${extended ? `, ${extended} Extended-Teile (nur JLCPCB)` : ''}.`}</p>
        <div className="row"><button onClick={() => { setSaved(''); void saveFile(`${releaseName(board, revOf(board))}_Fertigervergleich.md`, fabCompareMarkdown(c)).then(n => n && setSaved(`Gespeichert: ${n}`), e => setSaved('Speichern fehlgeschlagen: ' + errText(e))) }}>Als Markdown speichern</button></div>
        {saved && <p className="hint" role="status">{saved}</p>}
      </details>
      <details className="fold" open={bad > 0}>
        <summary>Fertigungsgrenzen gegen diese Platine {bad ? <span className="chip warn">{bad} Fertiger mit Einschränkung</span> : c.columns.some(k => k.unchecked.length) ? <span className="chip neutral">nichts verletzt, nicht alles geprüft</span> : <span className="chip ok">alle passen</span>}</summary>
        {c.columns.map(k => <div key={k.fab.id}>
          {k.warnings.length ? <div className="advice warn"><b>{k.fab.name}: Platine passt nicht</b>{k.warnings.map((w, i) => <div key={i}>{w}</div>)}</div>
            : <p className="hint">{k.fab.name}: {k.unchecked.length ? 'geprüfte Grenzen eingehalten.' : 'Grenzen eingehalten.'}</p>}
          {k.unchecked.length > 0 && <p className="hint">{k.fab.name} – nicht geprüft: {k.unchecked.join('; ')}</p>}
        </div>)}
        <p className="hint">Geprüft werden dünnste Leiterbahn, Regelabstand (aus den Entwurfsregeln, nicht gemessen), kleinste Bohrung und Ringbreite, Lagen, Größe, Dicke und Kupfer. Die Grenzen einiger Fertiger sind geschätzt – im Zweifel in der Preisliste des Fertigers nachsehen.</p>
      </details>
      <details className="fold">
        <summary>Zoll und Steuer (nur Text, geschätzt)</summary>
        {c.columns.map(k => <p key={k.fab.id} className="hint"><b>{k.fab.name}</b> <span className="chip est">geschätzt</span> {k.fab.importNote}</p>)}
      </details>
      <details className="fold">
        <summary>Preise und Grenzen bearbeiten {onChange ? '' : '(nur lesen)'}</summary>
        <div className="row">
          <label className="field inline"><span>Fertiger</span><select value={edit} onChange={e => setEdit(e.target.value)}>{FAB_MODELS.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          {onChange && model.rows.some(r => r.own) && <button onClick={() => reset()}>Alle eigenen Werte dieses Fertigers zurücksetzen</button>}
        </div>
        <p className="hint">Eigene Werte überschreiben die Tabelle (z. B. aus einem Angebot) und werden mit dem Projekt gespeichert. Von–bis dürfen gleich sein.</p>
        <table className="tbl fabedit">
          <thead><tr><th>Parameter</th><th>von</th><th>bis</th><th>Einheit</th><th>Herkunft</th></tr></thead>
          <tbody>{model.rows.map(r => (
            <tr key={edit + r.key}>
              <td title={`Kennung in der Projektdatei: ${r.key}`}>{r.label}{r.note && <div className="sub">{r.note}</div>}</td>
              <td><Cell value={r.min} label={`${r.label} von`} off={!onChange} onCommit={v => setRow(r.key, 'min', v)} /></td>
              <td><Cell value={r.max} label={`${r.label} bis`} off={!onChange} onCommit={v => setRow(r.key, 'max', v)} /></td>
              <td>{r.unit}</td>
              <td>{mark(r)}{!r.own && r.quelle && <div className="sub">{r.quelle}</div>}{r.own && onChange && <> <button className="link" onClick={() => reset(r.key)}>zurücksetzen</button></>}</td>
            </tr>))}</tbody>
        </table>
      </details>
    </div>
  )
}
