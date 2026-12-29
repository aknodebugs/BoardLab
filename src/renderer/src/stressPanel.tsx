// Karten „Belastungsprobe" und „Chip für Chip" im Schritt „Prüfung". Die Belastungsprobe rechnet auf großen Platinen einige Sekunden und startet deshalb auf Knopfdruck.
import { useEffect, useState } from 'react'
import type { Board } from '@core/model'
import type { Finding } from '@core/checks'
import type { PartLibrary } from '@core/parts/resolve'
import { runHeavy, useHeavy } from './heavyJob'
import { chipSummary, type ChipRow, type PinState } from '@core/review/chipReview'
import { PROBE_GROUPS, probeValue, stressSummary, type Probe, type ProbeState, type StressResult } from '@core/quality/stress'

const CLS: Record<ProbeState, string> = { 'hält': 'ok', 'hält nicht': 'error', 'nicht geprüft': 'open' }
const PIN: Record<PinState, [cls: string, text: string]> = { ok: ['ok', 'in Ordnung'], warn: ['warn', 'Befund'], error: ['error', 'Befund'], unknown: ['open', 'nicht geprüft'] }
type Show = ((f: Finding) => void) | undefined
const jump = (title: string, refs: string[], at?: { x: number; y: number }): Finding => ({ severity: 'info', category: 'Schaltung', title, detail: '', refs, ...(at ? { at } : {}) } as Finding)

export function StressCard({ board, lib, onShow }: { board: Board; lib: PartLibrary; onShow: Show }) {
  const [res, setRes] = useState<{ board: Board; r: StressResult | null; why?: string } | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!busy) return
    // im Hintergrund: Auf großen Platinen stünde das Fenster sonst sekundenlang
    return runHeavy('stress', { board, lib }, (r, why) => { setRes({ board, r, why }); setBusy(false) })
  }, [busy, board, lib])
  const r = res?.r, old = !!res && res.board !== board
  return <section className="stress" data-help="stress-test">
    <h2>Belastungsprobe</h2>
    <p className="hint">Bringt die Platine rechnerisch an ihre Grenzen: Kurzschluss, falsche Polung, höchste und niedrigste Eingangsspannung, volle Last, blockierter Motor, Einschalten. Keine Messung.</p>
    <button onClick={() => setBusy(true)} disabled={busy}>{busy ? 'Rechnet …' : res ? 'Neu rechnen' : 'Belastungsprobe rechnen'}</button>
    {res && !r && <p className="hint">Nicht geprüft: Die Rechnung ist ausgefallen{res.why ? ` (${res.why})` : ''}.</p>}
    {r && <>
      {old && <p className="hint stale">Veraltet – die Platine wurde geändert.</p>}
      {r.probes.length ? <div className="cards">
        <div className={`stat ${r.failed ? 'error' : ''}`}><b>{r.failed}</b><span>{r.failed === 1 ? 'hält nicht' : 'halten nicht'}</span></div>
        <div className="stat"><b>{r.held}</b><span>{r.held === 1 ? 'hält' : 'halten'}</span></div>
        <div className="stat"><b>{r.open}</b><span>nicht geprüft</span></div>
      </div> : <p className="hint">{stressSummary(r)}.</p>}
      {PROBE_GROUPS.map(g => { const l = r.probes.filter(p => p.group === g), bad = l.filter(p => p.state === 'hält nicht').length, open = l.filter(p => p.state === 'nicht geprüft').length
        return l.length > 0 && <details className="fold" key={g} open={bad > 0}><summary>{g}: {[bad ? `${bad} ${bad === 1 ? 'hält' : 'halten'} nicht` : '', l.length - bad - open ? `${l.length - bad - open} ${l.length - bad - open === 1 ? 'hält' : 'halten'}` : '', open ? `${open} nicht geprüft` : ''].filter(Boolean).join(', ')}</summary>
          <div className="findings">{l.map(p => <ProbeRow key={p.id} p={p} onShow={onShow} />)}</div></details> })}
      {r.assumptions.length > 0 && <details className="fold"><summary>Annahmen</summary><ul>{r.assumptions.map(a => <li key={a}>{a}</li>)}</ul></details>}
    </>}
  </section>
}
function ProbeRow({ p, onShow }: { p: Probe; onShow: Show }) {
  const go = onShow && p.refs.length ? () => onShow(jump(p.title, p.refs, p.at)) : undefined, v = probeValue(p)
  return <div className={`finding ${CLS[p.state] === 'open' ? 'info' : CLS[p.state]}${go ? ' jump' : ''}`} onClick={go} title={go ? 'Klick zeigt das Bauteil im Layout' : undefined}>
    <div className="fhead"><span className={`chip ${CLS[p.state]}`}>{p.state === 'nicht geprüft' ? '? nicht geprüft' : p.state}</span>{v && <em>{v}</em>}</div>
    <b>{p.title}</b>{p.missing && <p>Es fehlt: {p.missing}.</p>}<p>{p.how}</p><p className="fsource">Quelle: {p.source}</p>
  </div>
}

export function ChipCard({ board, onShow }: { board: Board; onShow: Show }) {
  const run = useHeavy('chips', { board }, [board]), rows = run.data?.rows, [open, setOpen] = useState('')
  if (run.busy && !rows) return <section><h2>Chip für Chip</h2><p className="hint" role="status">Wird geprüft … Bei großen Platinen dauert das einige Sekunden.</p></section>
  if (!rows) return <section><h2>Chip für Chip</h2><p className="hint">Nicht geprüft: Die Prüfung ist ausgefallen{(w => w ? ` (${w})` : '')(run.why ?? (run.data as { why?: string } | null)?.why)}.</p></section>
  if (!rows.length) return null
  return <section data-help="chip-review">
    <h2>Chip für Chip</h2>
    {run.busy && <p className="hint stale" role="status">Wird neu geprüft … Bis dahin steht hier der Stand vor der letzten Änderung.</p>}
    <p className="hint">{chipSummary(rows)}. „In Ordnung" heißt: Die Regel für diesen Anschluss ist erfüllt. Ohne Regel, Pinnamen oder Grenzwert bleibt er ungeprüft.</p>
    <table className="tbl chiptbl">
      <thead><tr><th>Chip</th><th title="geprüfte von allen Anschlüssen">geprüft</th><th>in Ordnung</th><th>Befund</th><th title="nicht geprüft">offen</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.ref}><td><button className="link" aria-expanded={open === r.ref} onClick={() => setOpen(open === r.ref ? '' : r.ref)}>{r.ref}</button> {r.value}</td><td>{r.ok + r.bad}/{r.pins}</td><td>{r.ok}</td><td>{r.bad ? <span className="chip warn">{r.bad}</span> : 0}</td><td>{r.unknown}</td></tr>)}</tbody>
    </table>
    {rows.filter(r => r.ref === open).map(r => <Pins key={r.ref} r={r} onShow={onShow} />)}
  </section>
}
function Pins({ r, onShow }: { r: ChipRow; onShow: Show }) {
  const rank: Record<PinState, number> = { error: 0, warn: 1, unknown: 2, ok: 3 }, l = [...r.items].sort((a, b) => rank[a.state] - rank[b.state])
  return <div className="chippins">
    <div className="fhead"><b>{r.ref} {r.value}</b>{onShow && <button className="link" onClick={() => onShow(jump(r.ref, [r.ref]))}>Im Layout zeigen</button>}</div>
    {r.other.length > 0 && <p className="hint">Weitere Befunde an diesem Chip: {r.other.slice(0, 5).join('; ')}</p>}
    <ul>{l.map(i => <li key={i.pin}><span className={`chip ${PIN[i.state][0]}`}>{PIN[i.state][1]}</span> <b>{i.pin}{i.name && i.name !== i.pin ? ` ${i.name}` : ''}</b>{i.net ? ` an ${i.net}` : ''}: {i.text}</li>)}</ul>
  </div>
}
