// Prüfstand, die Bereiche Schaltung, Versorgung, Kupfer und Wärme. Zustand und Rechnung liegen in workbench.tsx.
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Board } from '@core/model'
import type { NetElectrics } from '@core/current/overview'
import type { Change } from '@core/review/benchState'
import { ampMin, ampText, shortNet as short, type BenchLoad, type BenchResult, type LoadCase, type RowState, type Trial } from '@core/review/benchState'
import { STATE_RANK } from '@core/review/findings'
import type { Probe } from '@core/sim/analysis'
import { si } from '@core/circuit/measure'
import { fmt, layerName } from '../util'
import { de, EditNum, Fold, Mark, useJob, volt } from './bits'
import { How, type StudyId } from './studies'

/** Änderung ohne Kennung und Ausgangswert; beides ergänzt der Prüfstand */
export type { Change } from '@core/review/benchState'
export interface AreaProps {
  board: Board; r: BenchResult; load: LoadCase; trials: Trial[]; change: (c: Change) => void; showPart: (ref: string) => void
  study: (s: StudyId, probe?: Probe) => void; closed: string[]; toggle: (ref: string) => void; pots: Record<string, number>; setPot: (ref: string, v: number) => void
}
const nat = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
const Net = ({ n }: { n: string }) => <span className="wbnet" title={n}>{short(n)}</span>
export const Ref = ({ r, show }: { r: string; show: (r: string) => void }) => <button className="link" onClick={e => { e.stopPropagation(); show(r) }} title={`${r} auf der Platine zeigen`}>{r}</button>

// ------------------------------------------------------------------ Werte der Schaltung
type PartLine = { ref: string; value: string; amps?: number; watts?: number; doubt?: string; less?: string[]; model: string; state: 'ja' | 'angenommen' | 'nein' }
export function Values({ r, trials, change, showPart, study, goSupply }: AreaProps & { goSupply?: () => void }) {
  const [tab, setTab] = useState<'nets' | 'parts'>('nets'), [q, setQ] = useState(''), [open, setOpen] = useState(''), [all, setAll] = useState(false)
  const rails = new Set(r.now.rails.map(x => x.net)), old = trials.length ? r.base : undefined, find = q.trim().toLowerCase()
  const nets = useMemo(() => r.now.nets.filter(n => !find || n.net.toLowerCase().includes(find)).sort((a, b) => Number(rails.has(b.net)) - Number(rails.has(a.net)) || ['bestimmt', 'unsicher', 'schwebend'].indexOf(a.state) - ['bestimmt', 'unsicher', 'schwebend'].indexOf(b.state) || nat(short(a.net), short(b.net))), [r, find]) // eslint-disable-line react-hooks/exhaustive-deps
  const parts = useMemo(() => { const v = new Map(r.now.parts.map(p => [p.ref, p])); return r.parts.filter(p => p.status !== 'nicht bestückt' && p.status !== 'ohne Wirkung' && (!find || `${p.ref} ${p.value} ${p.model}`.toLowerCase().includes(find))).map((p): PartLine => ({ ref: p.ref, value: p.value, model: p.model, amps: v.get(p.ref)?.amps, watts: v.get(p.ref)?.watts, doubt: v.get(p.ref)?.doubt, less: v.get(p.ref)?.atLeast, state: p.status === 'nicht simuliert' ? 'nein' : p.status === 'angenommen' ? 'angenommen' : 'ja' })).sort((a, b) => (b.watts ?? -1) - (a.watts ?? -1) || nat(a.ref, b.ref)) }, [r, find])
  const cap = all || find ? 400 : 12, count = tab === 'nets' ? nets.length : parts.length
  const pick = (id: string) => setOpen(open === id ? '' : id), key = (id: string) => ({ tabIndex: 0, 'aria-expanded': open === id, onClick: () => pick(id), onKeyDown: (e: React.KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(id) } } })
  const was = (a: number | undefined, b: number | undefined, f: (v: number) => string) => old && a !== undefined && b !== undefined && Number.isFinite(a) && Math.abs(a - b) > 1e-3 * Math.max(Math.abs(a), Math.abs(b), 1e-9) ? <small className="was">vorher {f(a)}</small> : null
  return <>
    <div className="wbhead"><h3>Werte</h3><div className="seg small" role="tablist"><button role="tab" aria-selected={tab === 'nets'} className={tab === 'nets' ? 'on' : ''} onClick={() => setTab('nets')}>Netze ({r.now.nets.length})</button><button role="tab" aria-selected={tab === 'parts'} className={tab === 'parts' ? 'on' : ''} onClick={() => setTab('parts')}>Bauteile ({r.info.simulated.length + r.info.not_simulated.length})</button></div>
      <input type="search" className="wbsearch" placeholder="Suchen" aria-label="Netz oder Bauteil suchen" value={q} onChange={e => setQ(e.target.value)} /></div>
    <table className="wbt pick">
      {tab === 'nets' ? <><thead><tr><th>Netz</th><th className="n">Spannung</th><th className="n" title="Strom, der über das Netz fließt">Strom</th></tr></thead><tbody>{nets.slice(0, cap).map(n => { const id = 'n:' + n.net, o = old?.nets.find(x => x.net === n.net), src = r.now.rails.find(x => x.net === n.net && x.from === 'Einspeisung'); return <Fragment key={id}>
        <tr {...key(id)} className={open === id ? 'on' : ''}><td>{rails.has(n.net) ? <b><Net n={n.net} /></b> : <Net n={n.net} />}</td>
          <td className="n">{n.state === 'bestimmt' ? volt(n.volts) : <span className="dim" title={n.why}>{n.state === 'schwebend' ? 'nicht bekannt' : `${volt(n.volts)} ?`}</span>}{was(o?.state === 'bestimmt' ? o.volts : undefined, n.volts, volt)}</td><td className="n">{n.amps === undefined || n.state !== 'bestimmt' ? '–' : ampMin(n.amps, n.atLeast)}</td></tr>
        {open === id && <tr className="wbmore"><td colSpan={3}>{n.why && <p>{n.why[0].toUpperCase() + n.why.slice(1)}.</p>}{n.missing && (rails.has(n.net) || n.fed) && <p>Strom von {n.missing.join(', ')} fehlt.</p>}
          <div className="wbacts">{src && <label>Spannung <EditNum value={src.set} unit="V" min={-1000} max={1000} onSet={v => change({ kind: 'source', net: n.net, to: v })} label={`Spannung an ${n.net}`} /></label>}<label>Last anhängen <EditNum value={undefined} empty="0" unit="A" scale={1e-3} min={0} max={1000} onSet={v => change({ kind: 'load', net: n.net, to: v })} label={`Last an ${n.net}`} /></label>
            <button className="mini" onClick={() => study('zeit', { kind: 'v', net: n.net })}>im Oszilloskop</button><button className="mini" onClick={() => study('kenn', { kind: 'v', net: n.net })}>Kennlinie</button><button className="mini" onClick={() => study('streu', { kind: 'v', net: n.net })}>Streuung</button></div></td></tr>}</Fragment> })}</tbody></>
      : <><thead><tr><th>Bauteil</th><th className="n">Strom</th><th className="n">Verlust</th></tr></thead><tbody>{parts.slice(0, cap).map(p => { const id = 'p:' + p.ref, o = old?.parts.find(x => x.ref === p.ref), tried = trials.find(t => t.kind === 'value' && t.ref === p.ref); return <Fragment key={id}>
        <tr {...key(id)} className={open === id ? 'on' : ''}><td><b>{p.ref}</b> <span className="dim">{p.value}</span>{p.state === 'nein' && <span className="wbtag">ohne Modell</span>}{tried && <span className="wbtag try">geändert</span>}</td>
          <td className="n">{p.amps === undefined ? '–' : ampMin(p.amps, p.less)}{was(o?.amps, p.amps, ampText)}</td><td className="n" title={p.doubt}>{p.watts === undefined ? p.state === 'nein' ? 'nicht bekannt' : '–' : p.less ? `≥ ${si(p.watts, 'W', 3)}` : p.doubt ? `${si(p.watts, 'W', 3)} ?` : si(p.watts, 'W', 3)}{was(o?.watts, p.watts, v => si(v, 'W', 3))}</td></tr>
        {open === id && <tr className="wbmore"><td colSpan={3}><p>{p.model}{/[.!?]$/.test(p.model) ? '' : '.'}{p.doubt ? ` Unsicher: ${p.doubt}.` : ''}</p>{(() => { const e = r.info.simulated.find(x => x.ref === p.ref) as { estimated?: string[]; from_datasheet?: string[] } | undefined, l = [...(e?.from_datasheet ?? []), ...(e?.estimated ?? [])]; return l.length > 0 && <ul>{l.map((x, i) => <li key={i}>{x}</li>)}</ul> })()}
          <div className="wbacts">{/^nur als Strom/.test(p.model) || p.state === 'nein' ? r.consumers.some(c => c.ref === p.ref) && <button className="mini" onClick={() => goSupply?.()}>Stromaufnahme eintragen</button> : <label>Wert ausprobieren <EditText value={p.value} label={`Wert von ${p.ref}`} onSet={v => change({ kind: 'value', ref: p.ref, to: v })} /></label>}<button className="mini" onClick={() => showPart(p.ref)}>auf der Platine zeigen</button>{p.state !== 'nein' && <button className="mini" onClick={() => study('zeit', { kind: 'i', ref: p.ref })}>Strom im Oszilloskop</button>}</div></td></tr>}</Fragment> })}</tbody></>}
    </table>
    {count === 0 && <p className="wbempty">Nichts gefunden zu „{q}“.</p>}
    {!find && count > 12 && <button className="link" onClick={() => setAll(!all)}>{all ? 'Weniger zeigen' : `Alle ${count} zeigen`}</button>}
  </>
}
function EditText({ value, label, onSet }: { value: string; label: string; onSet: (v: string) => void }) {
  const [t, setT] = useState(value); useEffect(() => setT(value), [value])
  const commit = () => { const v = t.trim(); if (v && v !== value) onSet(v); else setT(value) }
  return <span className="wbnum"><input type="text" aria-label={label} title="Neuen Wert eingeben, z. B. 4,7k oder 100n, mit Enter ausprobieren" style={{ width: 96 }} value={t} onChange={e => setT(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } else if (e.key === 'Escape') { e.stopPropagation(); setT(value) } }} /></span>
}
export function Controls({ r, closed, toggle, pots, setPot }: AreaProps) {
  if (!r.switches.length && !r.pots.length) return null
  return <><h3>Taster, Schalter und Regler</h3><div className="wbsw">{r.switches.map(s => <button key={s} className={closed.includes(s) ? 'on' : ''} aria-pressed={closed.includes(s)} onClick={() => toggle(s)} title={`${s} ${r.values[s] ?? ''}: umschalten`}><i aria-hidden />{s} <span>{closed.includes(s) ? 'geschlossen' : 'offen'}</span></button>)}</div>
    {r.pots.map(p => <label key={p} className="wbf"><span>{p} <span className="dim">{r.values[p]}</span></span><div><input type="range" min={0} max={100} value={Math.round(100 * (pots[p] ?? 0.5))} onChange={e => setPot(p, +e.target.value / 100)} aria-label={`Stellung von ${p}`} /><output>{Math.round(100 * (pots[p] ?? 0.5))} %</output></div></label>)}</>
}
/** Was simuliert ist, was nicht und warum */
export function Model({ r, showPart, children }: { r: BenchResult; showPart: (ref: string) => void; children?: ReactNode }) {
  const est = r.info.simulated.filter(p => (p as { estimated?: string[] }).estimated?.length), plug = r.info.not_simulated.filter(p => /^Anschluss\/Stecker/.test(p.reason)), no = r.info.not_simulated.filter(p => !plug.includes(p))
  return <><h3>Woher die Zahlen kommen</h3>
    <p className="wbhint">{r.info.simulated.length} Bauteile sind gerechnet, davon {est.length} mit geschätzten oder üblichen Kennwerten. {no.length ? `${no.length} haben kein Modell.` : 'Alle bestückten Bauteile haben ein Modell.'} {plug.length > 0 && `Stecker (${plug.map(p => p.ref).join(', ')}) sind Anschlüsse; was dort ansteckt, steht unter „Versorgung“. `}Ein Rechenmodell ersetzt keine Messung am Muster.</p>
    {no.length > 0 && <Fold title="Nicht simuliert" count={no.length} tone="unknown"><table className="wbt"><tbody>{no.map(p => <tr key={p.ref}><td><Ref r={p.ref} show={showPart} /> <span className="dim">{p.value}</span></td><td>{p.reason}</td></tr>)}</tbody></table>{r.info.not_populated.length > 0 && <p className="wbhint">Nicht bestückt: {r.info.not_populated.join(', ')}</p>}{r.info.no_effect.length > 0 && <p className="wbhint">Ohne elektrische Wirkung: {r.info.no_effect.join(', ')}</p>}</Fold>}
    {est.length > 0 && <Fold title="Geschätzte und übliche Kennwerte" count={est.length}><table className="wbt"><tbody>{est.map(p => <tr key={p.ref}><td><Ref r={p.ref} show={showPart} /></td><td>{(p as { estimated?: string[] }).estimated!.map((e, i) => <div key={i}>{e}</div>)}</td></tr>)}</tbody></table></Fold>}
    <How basis={r.now.basis} />{children}</>
}

// ------------------------------------------------------------------ Versorgung
export function Supply(a: AreaProps & { loads: BenchLoad[] }) {
  const { r, change, showPart, study, loads } = a, [net, setNet] = useState(''), feeds = r.now.rails.filter(x => x.from === 'Einspeisung'), regs = r.now.rails.filter(x => x.from === 'Regler'), all = r.now.nets.map(n => n.net).sort(nat), pick = all.includes(net) ? net : regs[0]?.net ?? feeds[0]?.net ?? all[0]
  const free = loads.filter(l => !l.ref)
  return <>
    <h3>Einspeisung</h3>
    <table className="wbt"><thead><tr><th /><th>Netz</th><th className="n">Spannung</th><th className="n">Strom</th><th className="n">Leistung</th></tr></thead><tbody>{feeds.map(f => { const s = r.sources.find(q => q.net === f.net); return <tr key={f.net}><td><Mark s={f.state} title={f.why} /></td><td><b><Net n={f.net} /></b><small>{f.state === 'error' ? f.why : s?.how}</small></td><td className="n"><EditNum value={f.set} unit="V" min={-1000} max={1000} width={58} onSet={to => change({ kind: 'source', net: f.net, to })} label={`Spannung an ${f.net}`} /></td><td className="n">{ampMin(f.amps, f.missing)}</td><td className="n">{f.missing ? '≥ ' : ''}{si(f.volts * f.amps, 'W', 3)}</td></tr> })}</tbody></table>
    {r.others.length > 0 && <Fold title="Weitere Anschlüsse ohne Einspeisung" count={r.others.length}><p className="wbhint">Diese Netze liegen in der Rechnung auf 0 V oder sind nicht festgelegt. Kommt dort etwas an, die Spannung eintragen.</p>{r.others.slice(0, 12).map(o => <div key={o.net} className="wbf"><span><Net n={o.net} /> <span className="dim">an {o.conn}</span></span><div><EditNum value={undefined} empty="offen" unit="V" min={-1000} max={1000} onSet={to => change({ kind: 'source', net: o.net, to })} label={`Spannung an ${o.net}`} /></div></div>)}</Fold>}
    {regs.length > 0 && <><h3>Regler</h3><table className="wbt"><thead><tr><th /><th>Ausgang</th><th className="n">eingestellt</th><th className="n">gerechnet</th><th className="n">Strom</th><th className="n" title="Anteil an der Strombegrenzung des Reglers">Auslastung</th></tr></thead><tbody>{regs.map(x => { const u = x.limit ? x.amps / x.limit : undefined; return <tr key={x.net + x.ref}><td><Mark s={x.state} title={x.why} /></td><td><b><Net n={x.net} /></b> <Ref r={x.ref!} show={showPart} /><small>{x.why}</small></td><td className="n">{volt(x.set)}</td><td className={`n${Math.abs(x.volts - x.set) > 0.05 * Math.abs(x.set) ? ' bad' : ''}`}>{volt(x.volts)}</td><td className="n">{ampMin(x.amps, x.missing)}</td>
      <td className="n">{u === undefined || (x.missing && x.amps < 1e-6) ? 'nicht bekannt' : <><span className="wbbar" aria-hidden><i style={{ width: `${Math.min(100, 100 * u)}%` }} className={u > 0.98 ? 'bad' : u > 0.8 ? 'mid' : ''} /></span>{x.missing ? '≥ ' : ''}{fmt(100 * u, u < 0.1 ? 1 : 0)} %<small>von {ampText(x.limit!)}{x.limitTrust === 'geschaetzt' ? ', geschätzt' : ''}</small></>}</td></tr> })}</tbody></table></>}
    <div className="wbgo"><button onClick={() => study('start')}>Einschalten untersuchen</button><button onClick={() => study('sprung')}>Lastsprung untersuchen</button></div>
    <h3>Verbraucher</h3>
    <p className="wbhint">Strom je Baustein im Betrieb und höchstens (Datenblatt: Supply Current). „Volllast“ rechnet mit dem Höchstwert.</p>
    {r.consumers.length > 0 ? <table className="wbt"><thead><tr><th /><th>Baustein</th><th className="n">typisch</th><th className="n">höchstens</th></tr></thead><tbody>{r.consumers.map(c => <tr key={c.ref + c.net}><td><Mark s={c.from === 'fehlt' ? 'unknown' : c.max === undefined ? 'unknown' : 'ok'} title={c.from === 'fehlt' ? 'Strom nicht angegeben' : c.max === undefined ? 'Höchststrom nicht bekannt' : c.from === 'eingegeben' ? 'eingegeben' : c.source} /></td><td><Ref r={c.ref} show={showPart} /> <span className="dim">{c.value}</span><small>an {short(c.net)}{c.source ? ` · ${c.source}` : c.from === 'eingegeben' ? ' · eingegeben' : ' · Strom fehlt'}</small>{c.hint && <button className="mini" onClick={() => change({ kind: 'load', net: c.net, ref: c.ref, to: c.hint!.typ, ...(c.hint!.max ? { max: c.hint!.max } : {}) })} title={`Vorschlag ${c.hint.from}. Mit dem Datenblatt vergleichen.`}>Vorschlag: {ampText(c.hint.typ)}{c.hint.max ? `, höchstens ${ampText(c.hint.max)}` : ''}</button>}</td>
      <td className="n"><EditNum value={c.typ} empty="?" unit="A" scale={1e-3} min={0} max={100} width={54} onSet={to => change({ kind: 'load', net: c.net, ref: c.ref, to, ...(c.max !== undefined ? { max: Math.max(c.max, to) } : {}) })} label={`Typischer Strom von ${c.ref} an ${c.net}`} /></td><td className="n"><EditNum value={c.max} empty="?" unit="A" scale={1e-3} min={0} max={100} width={54} onSet={max => change({ kind: 'load', net: c.net, ref: c.ref, to: Math.min(c.typ ?? max, max), max })} label={`Höchster Strom von ${c.ref} an ${c.net}`} /></td></tr>)}</tbody></table> : <p className="wbempty">Kein Baustein ohne Modell an den Versorgungsnetzen.</p>}
    {free.map(l => <div key={l.net} className="wbf"><span>Last an <Net n={l.net} /></span><div><EditNum value={l.typ} unit="A" scale={1e-3} min={0} max={1000} onSet={to => change({ kind: 'load', net: l.net, to })} label={`Last an ${l.net}`} /><button className="wbx" aria-label={`Last an ${l.net} entfernen`} title="Last entfernen" onClick={() => change({ kind: 'load', net: l.net, to: 0, max: 0 })}>×</button></div></div>)}
    <div className="wbf"><span>Last am Stecker oder Netz</span><div><select aria-label="Netz für die Last" value={pick} onChange={e => setNet(e.target.value)}>{all.map(n => <option key={n}>{n}</option>)}</select><EditNum value={undefined} empty="0" unit="A" scale={1e-3} min={0} max={1000} width={54} onSet={to => change({ kind: 'load', net: pick, to })} label={`Zusätzliche Last an ${pick}`} title="Strom gegen Masse, ersetzt an diesem Netz die Verbraucher mit typischer Aufnahme" /></div></div>
    <Controls {...a} />
  </>
}

// ------------------------------------------------------------------ Kupfer
const NET_STATE: Record<string, RowState> = { fail: 'error', warn: 'warn', unknown: 'unknown', ok: 'ok' }
export function Copper({ board, r, go }: AreaProps & { go?: () => void }) {
  const job = useJob(), [res, setRes] = useState<{ sig: string; nets: NetElectrics[] } | null>(null), [all, setAll] = useState(false)
  const amps = useMemo(() => Object.fromEntries(r.now.nets.filter(n => n.state === 'bestimmt' && (n.amps ?? 0) > 1e-4).map(n => [n.net, n.amps!])), [r]), volts = useMemo(() => Object.fromEntries(r.now.nets.filter(n => n.state === 'bestimmt' && Math.abs(n.volts) > 0.1).map(n => [n.net, n.volts])), [r])
  const sig = JSON.stringify([amps, volts]), miss = new Map(r.now.nets.filter(n => n.atLeast ?? n.missing).map(n => [n.net.replace(/^\//, ''), (n.atLeast ?? n.missing)!]))
  useEffect(() => { const t = setTimeout(() => job.run<NetElectrics[]>({ kind: 'copper', board, amps, volts, maxDrop: 0.03 }, 'kupfer', nets => setRes({ sig, nets })), 60); return () => clearTimeout(t) }, [board, sig]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = (res?.nets ?? []).map(n => { const m = miss.get(n.name), s = NET_STATE[n.state] ?? 'unknown'; return { n, m, s: (m && s === 'ok' ? 'unknown' : s) as RowState } }).sort((a, b) => Number(b.n.current.amps !== undefined) - Number(a.n.current.amps !== undefined) || STATE_RANK[a.s] - STATE_RANK[b.s] || (b.n.current.amps ?? 0) - (a.n.current.amps ?? 0)), known = rows.filter(x => x.n.current.amps !== undefined)
  return <>
    <p className="wbhint">Der Strom aus der Schaltungsrechnung, geführt über die schmalste Stelle jedes Netzes. Schnelle Abschätzung nach IPC-2221 mit 10 K Erwärmung und 3 % erlaubtem Spannungsabfall; die Verteilung im Kupfer rechnet „Strom & Wärme“.</p>
    {job.err && <div className="finding error" role="alert"><b>Kein Ergebnis</b><p>{job.err}</p></div>}
    {!res ? <p className="wbempty">{job.busy ? 'Rechnet …' : 'Noch kein Ergebnis.'}</p> : <div className={res.sig !== sig ? 'wbold' : ''}><table className="wbt"><thead><tr><th /><th>Netz</th><th className="n">Strom</th><th className="n" title="Schmalste Stelle und was sie dauerhaft trägt">schmalste Stelle</th><th className="n">Abfall</th></tr></thead><tbody>{(all ? rows : known).slice(0, 200).map(({ n, m, s }) => <tr key={n.net}><td><Mark s={s} title={n.why} /></td><td><b className="wbnet" title={n.name}>{short(n.name)}</b><small>{m ? `Mindestens: Strom von ${m.join(', ')} fehlt. ` : ''}{n.why}</small></td><td className="n">{n.current.amps === undefined ? 'nicht bekannt' : ampMin(n.current.amps, m)}</td><td className="n">{n.narrow ? <>{fmt(n.narrow.w, 2)} mm<small>{layerName(n.narrow.layer)}, trägt {ampText(n.narrow.cap)}</small></> : '–'}</td><td className="n">{n.drop && n.current.amps !== undefined ? <>{n.drop.bound ? '≤ ' : ''}{si(n.drop.v, 'V', 2)}{n.drop.percent !== undefined && <small>{fmt(n.drop.percent, 2)} %</small>}</> : 'nicht bekannt'}</td></tr>)}</tbody></table>
      {known.length === 0 && <p className="wbempty">Kein Netz mit bekanntem Strom. Unter „Versorgung“ Verbraucher eintragen.</p>}
      {rows.length > known.length && <button className="link" onClick={() => setAll(!all)}>{all ? 'Nur Netze mit bekanntem Strom' : `Auch ${rows.length - known.length} Netze ohne bekannten Strom zeigen`}</button>}</div>}
    {go && <div className="wbgo"><button className="primary" onClick={go} title="Wechselt in den Schritt „Strom & Wärme“">Stromverteilung im Kupfer rechnen</button></div>}
  </>
}

// ------------------------------------------------------------------ Wärme
export function Heat({ r, trials, change, showPart, go, exact, apply, setAmbient }: AreaProps & { go?: () => void; exact?: { ref: string; t: number }[]; apply?: (w: Record<string, number>) => void; setAmbient?: number }) {
  const amb = r.now.ambient, old = trials.length ? r.base.heat : [], sure = r.now.heat.filter(h => !h.doubt), total = r.now.heat.reduce((s, h) => s + h.watts, 0), miss = [...new Set(r.consumers.filter(c => c.from === 'fehlt').map(c => c.ref))], ex = new Map(exact?.map(e => [e.ref, e.t]))
  return <>
    <div className="wbf"><span>Umgebungstemperatur</span><div><input type="range" min={-40} max={85} value={amb} onChange={e => change({ kind: 'ambient', to: +e.target.value })} aria-label="Umgebungstemperatur" /><EditNum value={amb} unit="°C" min={-60} max={150} width={44} onSet={to => change({ kind: 'ambient', to })} label="Umgebungstemperatur in Grad" /></div></div>
    {r.now.heat.length > 0 ? <table className="wbt"><thead><tr><th /><th>Bauteil</th><th className="n">Verlust</th><th className="n" title="Überschlag: Umgebung + Verlust · Wärmewiderstand der Norm-Testplatine">Temperatur etwa</th>{ex.size > 0 && <th className="n" title="Ergebnis des Schritts „Strom & Wärme“, gilt für die dort eingestellten Verluste">Platine gerechnet</th>}<th className="n">erlaubt</th></tr></thead><tbody>{r.now.heat.slice(0, 40).map(h => { const o = old.find(x => x.ref === h.ref); return <tr key={h.ref}><td><Mark s={h.state} title={h.why} /></td><td><Ref r={h.ref} show={showPart} /> <span className="dim">{h.value}</span><small>{h.why}</small></td><td className="n">{h.atLeast ? '≥ ' : ''}{si(h.watts, 'W', 3)}{h.doubt && !h.atLeast ? ' ?' : ''}{o && Math.abs(o.watts - h.watts) > 0.01 * h.watts && <small className="was">vorher {si(o.watts, 'W', 3)}</small>}</td>
      <td className="n">{h.t === undefined ? h.rated ? <>{Math.round(100 * h.watts / h.rated)} %<small>von {si(h.rated, 'W', 2)}</small></> : 'nicht bekannt' : <>{h.atLeast ? '≥ ' : ''}{Math.round(h.t)} °C<small>{h.atLeast ? 'nach oben offen' : `${Math.round(h.lo!)} bis ${Math.round(h.hi!)} °C`}</small></>}{o?.t !== undefined && h.t !== undefined && Math.abs(o.t - h.t) > 0.5 && <small className="was">vorher {Math.round(o.t)} °C</small>}</td>{ex.size > 0 && <td className="n">{ex.has(h.ref) ? `${Math.round(ex.get(h.ref)!)} °C` : '–'}</td>}<td className="n">{h.tMax} °C</td></tr> })}</tbody></table> : <p className="wbempty">Kein Bauteil setzt in dieser Rechnung mehr als 1 mW um.</p>}
    <p className="wbhint">Zusammen {si(total, 'W', 3)}. {miss.length > 0 && `Nicht enthalten: ${miss.join(', ')}, ihr Strom fehlt.`} Die Bauteilkennwerte gelten für 25 °C; eine andere Umgebung verschiebt hier nur die Temperaturen{setAmbient !== undefined && setAmbient !== amb ? `. Im Schritt „Strom & Wärme“ sind ${de(setAmbient)} °C eingestellt` : ''}.</p>
    <div className="wbgo">{apply && <button disabled={!sure.length} onClick={() => apply(Object.fromEntries(sure.map(h => [h.ref, h.watts])))} title="Trägt die sicheren Verluste im Schritt „Strom & Wärme“ als Leistungen ein">Verluste übernehmen ({sure.length})</button>}{go && <button className="primary" onClick={go} title="Wechselt in den Schritt „Strom & Wärme“">Platine genau rechnen</button>}</div>
    {r.now.heat[0]?.basis && <How basis={r.now.heat.find(h => h.basis)?.basis} />}
  </>
}
