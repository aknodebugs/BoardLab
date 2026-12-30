import { useEffect, useMemo, useState } from 'react'
import type { Finding } from '@core/checks'
import { connPinDefault, type BuiltCircuit, type CircuitConfig, type ConnInfo, type ConnPin, type ConnPinCfg, type ExtCfg, type ExtNet, type PinCfg } from '@core/circuit/build'
import { measure, si } from '@core/circuit/measure'
import type { Transpiled } from '@core/firmware/transpile'
import { gpioName, targetOf, type Target } from '@core/firmware/target'
import type { Board } from '@core/model'
import { BasisNote } from './basisNote'
import { NumInput } from './numInput'
import { exampleSketch, gpioFromBoard, parseGpio } from './bench/input'
import { publishFirmware } from './bench/firmware'
import { Plot, type Series } from './bench/plot'
import './bench/bench.css'

export interface ScopeData { t: Float32Array; v: Float32Array[]; i: Float32Array[] }
export interface Probe { kind: 'net' | 'part'; id: string }
const SEV = { error: 'Fehler', warn: 'Warnung', info: 'Hinweis', ok: 'In Ordnung' } as const

function traceOf(p: Probe, built: BuiltCircuit, data: ScopeData): { y: Float32Array; unit: 'V' | 'A'; label: string } | undefined {
  if (p.kind === 'net') {
    if (p.id === built.ground) return { y: new Float32Array(data.t.length), unit: 'V', label: p.id }
    const n = built.netNode.get(p.id)
    return n !== undefined && data.v[n] ? { y: data.v[n], unit: 'V', label: p.id } : undefined
  }
  const part = built.parts.find(x => x.ref === p.id)
  const e = part?.elems[0]
  return e !== undefined && data.i[e] ? { y: data.i[e], unit: 'A', label: `I(${p.id})` } : undefined
}

const de = (v: number) => String(+v.toPrecision(4)).replace('.', ',')
const extText = (a: ExtCfg) => a.role === 'source' ? `Quelle ${de(a.value)} V` : a.role === 'load' ? `Last ${de(a.value)} Ω` : 'offen'
/** Erklärung zu Pins, die bewusst offen bleiben. */
const ROLE_NOTE: Partial<Record<ConnPin['role'], string>> = {
  dp: 'USB-2.0-Datenleitung – bleibt offen, Daten werden nicht simuliert.',
  dn: 'USB-2.0-Datenleitung – bleibt offen, Daten werden nicht simuliert.',
  sbu1: 'Seitenband (Alternate Mode), bei USB 2.0 ungenutzt.',
  sbu2: 'Seitenband (Alternate Mode), bei USB 2.0 ungenutzt.',
  sstx: 'SuperSpeed-Leitung – nicht simuliert.',
  ssrx: 'SuperSpeed-Leitung – nicht simuliert.',
  id: 'OTG-Kennung (Micro-USB).'
}
const HOW: Record<ConnPin['how'], string> = { pad: 'aus dem Pad-Namen', net: 'aus dem Netznamen', std: 'aus der USB-Standardbelegung (angenommen)', type: 'aus der Steckerart', '': '' }

/** Zahleneingabe mit Einheit */
function Num({ value, unit, min = 0, set, title }: { value: number; unit: string; min?: number; set: (v: number) => void; title?: string }) {
  return <div className="num" title={title}><NumInput min={min} step="any" value={value} onCommit={set} /><em>{unit}</em></div>
}

/** Vorgabe eines Netzes: offen / Quelle (V) / Last (Ω). */
function ExtCtl({ x, setExt }: { x: ExtNet; setExt: (net: string, patch: Partial<ExtCfg>, base: ExtCfg) => void }) {
  return (
    <div className="termctl">
      <select value={x.applied.role} onChange={e => setExt(x.net, { role: e.target.value as ExtCfg['role'] }, x.applied)}><option value="none">offen</option><option value="source">Quelle</option><option value="load">Last</option></select>
      {x.applied.role !== 'none' && <Num value={x.applied.value} unit={x.applied.role === 'source' ? 'V' : 'Ω'} set={v => setExt(x.net, { value: v }, x.applied)} />}
    </div>
  )
}

/** Anschlüsse: im einfachen Modus je Stecker nach Netz zusammengefasst, im Expertenmodus jeder Steckerpin einzeln. */
function ConnSection({ built, cfg, setCfg, showPart }: { built: BuiltCircuit; cfg: CircuitConfig; setCfg: (c: CircuitConfig) => void; showPart: (ref: string) => void }) {
  const expert = !!cfg.connExpert
  const extOf = new Map(built.ext.map(x => [x.net, x]))
  const setExt = (net: string, patch: Partial<ExtCfg>, base: ExtCfg) => setCfg({ ...cfg, ext: { ...cfg.ext, [net]: { ...base, ...patch } } })
  const stored = cfg.connPins ?? {}
  const pinCfg = (key: string): ConnPinCfg | undefined => stored[key]?.role ? { ...connPinDefault(), ...stored[key] } as ConnPinCfg : undefined
  const setPin = (key: string, patch: Partial<ConnPinCfg> | null, base?: ConnPinCfg) => {
    const next = { ...stored }
    if (patch === null) delete next[key]; else next[key] = { ...(base ?? connPinDefault()), ...patch }
    setCfg({ ...cfg, connPins: next })
  }
  const state = new Map(built.connPins.map(s => [s.key, s]))
  const resting = Object.values(stored).filter(c => c?.role).length
  const shown = new Set(built.conns.flatMap(c => c.pins.map(p => p.net)))
  const other = built.ext.filter(x => !shown.has(x.net))
  const bare = (p: ConnPin) => p.label.replace(' (nicht angeschlossen)', '')

  /** Einfacher Modus: Pins eines Steckers nach Netz zusammengefasst. */
  const simpleRows = (c: ConnInfo) => {
    const groups = new Map<string, ConnPin[]>()
    for (const p of c.pins) if (p.net && !p.gnd) { const l = groups.get(p.net) ?? []; l.push(p); groups.set(p.net, l) }
    const gnd = c.pins.filter(p => p.gnd), nc = c.pins.filter(p => !p.net)
    return <>
      {[...groups].map(([net, ps]) => {
        const x = extOf.get(net)
        const labels = [...new Set(ps.map(p => p.label))].join(' / ')
        const note = ps.map(p => p.detail ?? ROLE_NOTE[p.role]).find(Boolean)
        return (
          <div key={net} className="crow">
            <div className="top"><b>{labels}</b><span title={`${ps.map(p => p.pad).join(', ')} · ${net}`}>{ps.map(p => p.pad).join(', ')} · {net}</span>{x && <ExtCtl x={x} setExt={setExt} />}</div>
            {note && <div className="sub">{note}</div>}
            {x?.suggested && x.applied.role !== 'none' && <div className="sub ok">Vorgabe: {x.why}</div>}
            {x && !x.suggested && x.why && <div className="sub">{x.why[0].toUpperCase() + x.why.slice(1)}.</div>}
            {x?.byPins && <div className="sub warn">Netz-Vorgabe ruht – Pin-Einstellung an {x.byPins.join(', ')} (Expertenmodus).</div>}
          </div>)
      })}
      {gnd.length > 0 && <div className="crow"><div className="top"><b>GND</b><span>{gnd.map(p => p.pad).join(', ')} · Bezugspotential</span></div></div>}
      {nc.length > 0 && <div className="crow dim"><div className="sub">Nicht angeschlossen: {nc.every(p => !p.pad) ? `${nc.length} ${nc.length === 1 ? 'Pad' : 'Pads'} ohne Nummer` : nc.filter(p => p.pad).map(p => bare(p) === 'nicht angeschlossen' ? p.pad : `${bare(p)} (${p.pad})`).join(', ')}</div></div>}
    </>
  }

  /** Expertenmodus: eine Zeile je Pin mit eigener Einstellung. */
  const pinRow = (p: ConnPin) => {
    const pc = pinCfg(p.key), st = state.get(p.key), x = extOf.get(p.net)
    const role = pc?.role ?? 'net'
    const head = <div className="top"><b>{p.pad}</b><span title={p.net}>{p.label}{p.net && p.label !== p.net ? ` · ${p.net}` : ''}</span><button className="link" onClick={() => showPart(p.ref)}>in Ansicht zeigen</button></div>
    if (!p.net) return <div key={p.key} className="crow dim">{head}</div>
    if (p.gnd) return <div key={p.key} className="crow">{head}<div className="sub">liegt auf Masse ({p.net})</div></div>
    const base = pc ?? connPinDefault(x?.applied.role === 'source' ? x.applied.value : 5)
    const set = (patch: Partial<ConnPinCfg>) => setPin(p.key, patch, base)
    return (
      <div key={p.key} className={`crow${st?.conflict ? ' warn' : ''}`}>
        {head}
        <div className="termctl">
          <select value={role} onChange={e => {
            const r = e.target.value
            if (r === 'net') return setPin(p.key, null)
            // Signal: Innenwiderstand wie ein Funktionsgenerator (50 Ω), solange noch der Wert der Spannungsquelle eingetragen ist
            set({ role: r as ConnPinCfg['role'], ...(r === 'signal' && base.ri === connPinDefault().ri ? { ri: 50 } : {}) })
          }}>
            <option value="net">wie Netz</option><option value="none">offen</option><option value="source">Spannungsquelle</option><option value="load">Last</option><option value="signal">Signal (Rechteck)</option><option value="gnd">mit GND verbunden</option>
          </select>
          {role === 'source' && <><Num value={base.v} unit="V" set={v => set({ v })} title="Leerlaufspannung" /><Num value={base.ri} unit="Ω" min={0.001} set={ri => set({ ri })} title="Innenwiderstand" /></>}
          {role === 'load' && <><select value={base.load} onChange={e => set({ load: e.target.value as ConnPinCfg['load'] })}><option value="ohm">Widerstand</option><option value="amp">Konstantstrom</option></select>
            {base.load === 'ohm' ? <Num value={base.r} unit="Ω" set={r => set({ r })} /> : <Num value={base.i} unit="A" set={i => set({ i })} />}</>}
          {role === 'signal' && <><Num value={base.lo} unit="V" min={-1000} set={lo => set({ lo })} title="Low-Pegel" /><Num value={base.v} unit="V" min={-1000} set={v => set({ v })} title="High-Pegel" />
            <Num value={base.f} unit="Hz" min={0.1} set={f => set({ f })} title="Frequenz" /><Num value={Math.round(base.duty * 100)} unit="%" min={1} set={d => set({ duty: Math.min(0.99, Math.max(0.01, d / 100)) })} title="Tastgrad" /><Num value={base.ri} unit="Ω" min={0.001} set={ri => set({ ri })} title="Innenwiderstand" /></>}
        </div>
        {role === 'net' && x && <div className="sub">{x.byPins ? `Netz-Vorgabe ruht – Pin-Einstellung an ${x.byPins.join(', ')}` : `vom Netz: ${extText(x.applied)}${x.suggested ? ' (Vorgabe)' : ''}`}</div>}
        {role === 'signal' && <div className="sub">Low · High · Frequenz · Tastgrad · Innenwiderstand</div>}
        {role === 'load' && base.load === 'amp' && <div className="sub">zieht den Strom ab 0,5 V, darunter wie ein Widerstand (geschätzt, typisch für elektronische Lasten)</div>}
        {p.detail && <div className="sub">{p.detail}</div>}
        {st?.conflict && <div className="sub warn">Widerspruch zu einem anderen Pin am selben Netz</div>}
      </div>)
  }

  return <>
    <h2>Anschlüsse <small>{built.conns.length} Stecker</small></h2>
    <label className="check line"><input type="checkbox" checked={expert} onChange={e => setCfg({ ...cfg, connExpert: e.target.checked })} />Expertenmodus: jeden Steckerpin einzeln</label>
    {!expert && resting > 0 && <p className="hint">{resting === 1 ? '1 Pin-Einstellung aus dem Expertenmodus ist' : `${resting} Pin-Einstellungen aus dem Expertenmodus sind`} gespeichert und wirken erst wieder, wenn er eingeschaltet ist.</p>}
    {built.conns.map(c => (
      <div key={c.ref} className="conn">
        <div className="chead"><b>{c.ref}</b><em>{c.title}</em><span title={c.value}>{c.value}</span>{!expert && <button className="link" onClick={() => showPart(c.ref)}>zeigen</button>}</div>
        {c.notes.map((n, k) => <div key={k} className="advice"><b>Hinweis</b>{n}</div>)}
        {expert ? c.pins.map(pinRow) : simpleRows(c)}
        {expert && c.pins.some(p => p.how) && <div className="crow"><div className="sub">Pinrollen {[...new Set(c.pins.map(p => HOW[p.how]).filter(Boolean))].join(', ')}.</div></div>}
      </div>
    ))}
    {other.length > 0 && <div className="conn"><div className="chead"><b>Weitere Netze</b></div>{other.map(x => <div key={x.net} className="crow"><div className="top"><b>{x.net}</b><span>{x.refs.join(', ')}</span><ExtCtl x={x} setExt={setExt} /></div></div>)}</div>}
    <p className="hint">{expert
      ? 'Jeder Pin lässt sich einzeln einstellen: Spannungsquelle mit Innenwiderstand, Last als Widerstand oder Konstantstrom, Rechtecksignal oder mit GND verbunden – alles gegen Masse. Eine Pin-Einstellung gilt vor der Vorgabe seines Netzes; „wie Netz" übernimmt wieder die Netz-Vorgabe.'
      : 'Je Stecker sind die Pins nach ihrer Rolle zusammengefasst. Hier steckst du an, was von außen kommt: eine Einspeisung in Volt oder eine Last in Ohm gegen Masse. Bekannte Schnittstellen bekommen eine Vorgabe mit Begründung.'}</p>
  </>
}

/** GPIO eines Anschlusses: Nummer, beim STM32 der Name (PB14). Übernommen wird beim Verlassen oder mit Enter; Unverständliches bleibt rot stehen */
function GpioInput({ value, target, onChange }: { value?: number; target: Target; onChange(v: number | null): void }) {
  const [text, setText] = useState<string | null>(null), v = text === null ? undefined : parseGpio(text, target)
  const take = () => { if (text === null || v === undefined) return; setText(null); if (v !== (value ?? null)) onChange(v) }
  return <input type="text" aria-label="GPIO" placeholder="–" aria-invalid={text !== null && v === undefined || undefined} value={text ?? (value === undefined ? '' : gpioName(value, target))}
    onChange={e => setText(e.target.value)} onBlur={take} onKeyDown={e => { if (e.key === 'Enter') take(); else if (e.key === 'Escape') setText(null) }} />
}

export function MeasurePanel({ board, built, buildError, data, live, running, runSnap, toggleLive, windowMs, setWindowMs, cfg, setCfg, probes, setProbes, red, black, setRed, setBlack, selected, toggleSwitch, power, applyPowers, findings, simTime, failed, fwSrc, setFwSrc, fwOn, setFwOn, fw, fwActive, serial, fwError, showPart }: {
  showPart: (ref: string) => void
  /** für Pinnamen und die Auswahl des Massenetzes */
  board?: Board
  fwSrc: string; setFwSrc: (s: string) => void; fwOn: boolean; setFwOn: (b: boolean) => void; fw: Transpiled | null; fwActive: boolean; serial: string[]; fwError: string
  built: BuiltCircuit | null; buildError: string; data: ScopeData | null; live: boolean; running: boolean
  runSnap: () => void; toggleLive: () => void; windowMs: number; setWindowMs: (v: number) => void
  cfg: CircuitConfig; setCfg: (c: CircuitConfig) => void
  probes: Probe[]; setProbes: (p: Probe[]) => void
  red: string; black: string; setRed: (n: string) => void; setBlack: (n: string) => void
  selected: string | null; toggleSwitch: (ref: string) => void
  power: Record<string, number> | null; applyPowers: () => void; findings: Finding[]; simTime: number; failed: number
}) {
  const nets = useMemo(() => built ? [built.ground, ...[...built.netNode.keys()].filter(n => !n.startsWith('~')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))] : [], [built])
  const traces = useMemo(() => built && data ? probes.map(p => { const t = traceOf(p, built, data); return t ? { ...t, probe: p } : undefined }).filter(Boolean) as { y: Float32Array; unit: 'V' | 'A'; label: string; probe: Probe }[] : [], [built, data, probes])
  const series = useMemo(() => traces.map((t): Series => ({ id: `${t.probe.kind}:${t.probe.id}`, label: t.label, unit: t.unit, y: t.y, dash: t.unit === 'A' })), [traces])
  const names = useMemo(() => board && built ? gpioFromBoard(board, built) : { map: {} as Record<string, number>, bare: new Set<string>() }, [board, built])
  const gndPick = board && <label className="wbf"><span>Massenetz (0 V)</span><div><select aria-label="Massenetz" value={cfg.gnd ?? ''} onChange={e => { const c = { ...cfg }; if (e.target.value) c.gnd = e.target.value; else delete c.gnd; setCfg(c) }}><option value="">{built ? `automatisch (${built.ground})` : 'Netz wählen …'}</option>{[...board.nets].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(n => <option key={n}>{n}</option>)}</select></div></label>
  // Befunde an den Prüfstand weitergeben; ohne Aufnahme bleibt der Bereich dort „nicht geprüft“
  useEffect(() => {
    if (!board) return
    const wrong = built ? built.pins.filter(p => names.bare.has(p.key) && cfg.gpio?.[p.key] === undefined && p.gpio !== undefined && p.gpio !== names.map[p.key]).map(p => p.key) : []
    publishFirmware(board, { ...(built && data && !live ? { ran: { failed, error: fwActive ? fwError : '', sketch: fwActive, findings: findings.map(f => ({ severity: f.severity, title: f.title, detail: f.detail, refs: f.refs, source: f.source })) } } : {}), ...(wrong.length ? { wrongPins: wrong } : {}) })
  }, [board, built, data, live, failed, fwError, fwActive, findings, names, cfg.gpio])
  if (!built) return <><h2 data-help="firmware">Zeitlauf der Platine</h2><div className="advice"><b>Schaltung nicht simulierbar</b>{buildError}</div>{/Massenetz/.test(buildError) && gndPick}</>
  const target = targetOf(built.parts.find(p => built.pins.some(q => q.ref === p.ref))?.value ?? '')
  const wrong = built.pins.filter(p => names.bare.has(p.key) && cfg.gpio?.[p.key] === undefined && p.gpio !== undefined && p.gpio !== names.map[p.key]), hits = built.pins.filter(p => names.map[p.key] !== undefined && p.gpio !== names.map[p.key])
  /** Stand eines Kontakts in Worten, wie ihn die Bauteilliste nennt: gedrückt, geschlossen, offen, Stellung 2 */
  const contact = (ref: string) => /\(([^)]+)\)/.exec(built.parts.find(p => p.ref === ref)?.model ?? '')?.[1] ?? (cfg.closed[ref] ? 'geschlossen' : 'offen')

  const setPin = (key: string, patch: Partial<PinCfg>) => setCfg({ ...cfg, pins: { ...cfg.pins, [key]: { ...(cfg.pins[key] ?? { mode: 'in', f: 1000, duty: 0.5 }), ...patch } } })
  const node = (n: string) => n === built.ground ? 0 : built.netNode.get(n)
  const volt = (n: string): Float32Array | undefined => { const k = node(n); return data && k !== undefined ? (k === 0 ? new Float32Array(data.t.length) : data.v[k]) : undefined }
  const vr = volt(red), vb = volt(black)
  const diff = vr && vb && data ? measure(data.t, Float32Array.from(vr, (v, k) => v - vb[k])) : undefined
  const selPart = selected ? built.parts.find(p => p.ref === selected) : undefined
  const selE = selPart?.elems[0]
  const selI = selE !== undefined && data?.i[selE] ? measure(data.t, data.i[selE]) : undefined
  const addProbe = (p: Probe) => { if (!probes.some(q => q.kind === p.kind && q.id === p.id)) setProbes([...probes, p].slice(-8)) }
  const modelled = built.parts.filter(p => p.status !== 'none').length

  return (
    <>
      <h2 data-help="firmware">Zeitlauf der Platine <small>{modelled} von {built.parts.length} Bauteilen simuliert</small></h2>
      <div className="row">
        <button className="primary" disabled={running || live} onClick={runSnap}>{running ? 'Rechne …' : 'Momentaufnahme'}</button>
        <button className={live ? 'primary stop' : ''} disabled={running} onClick={toggleLive}>{live ? '■ Aufnahme stoppen' : '● Laufende Aufnahme'}</button>
      </div>
      <label className="field" style={{ marginTop: 10 }}><span>Zeitfenster</span><div className="num"><NumInput min={0.01} step="any" value={windowMs} onCommit={setWindowMs} /><em>ms</em></div></label>
      <p className="hint">Momentaufnahme rechnet ein Zeitfenster ab dem eingeschwungenen Zustand. Die laufende Aufnahme rechnet fortlaufend weiter – Taster auf der Platine anklicken, die Kurven reagieren sofort.{live ? ` Simulierte Zeit: ${si(simTime, 's')}.` : ''}</p>
      {built.warnings.map((w, k) => <div key={k} className="advice"><b>Hinweis</b>{w}</div>)}
      {failed > 0 && <div className="finding error" role="alert"><b>Nicht in Ordnung: {failed} Zeitschritte ohne Lösung</b><p>An diesen Stellen steht die Schaltung still auf dem letzten gültigen Zustand. Die Werte dieses Laufs nicht verwenden. Meist fehlt einer Stufe ein Modell oder eine Polung stimmt nicht.</p></div>}

      {data && <>
        <h2>Oszilloskop</h2>
        <Plot label="Oszilloskop" x={data.t} xUnit="s" series={series} onRemove={id => setProbes(probes.filter(p => `${p.kind}:${p.id}` !== id))} />
        <div className="row">
          <select value="" onChange={e => e.target.value && addProbe({ kind: 'net', id: e.target.value })}><option value="">+ Spannung an Netz …</option>{nets.map(n => <option key={n} value={n}>{n}</option>)}</select>
          <select value="" onChange={e => e.target.value && addProbe({ kind: 'part', id: e.target.value })}><option value="">+ Strom durch Bauteil …</option>{built.parts.filter(p => p.elems.length).map(p => <option key={p.ref} value={p.ref}>{p.ref} · {p.model}</option>)}</select>
        </div>

        <h2>Multimeter</h2>
        <div className="two">
          <div className="field"><span><i className="sw2" style={{ background: '#ff5d5d' }} />Rot (+)</span><select value={red} onChange={e => setRed(e.target.value)}>{nets.map(n => <option key={n} value={n}>{n}</option>)}</select></div>
          <div className="field"><span><i className="sw2" style={{ background: '#aab' }} />Schwarz (−)</span><select value={black} onChange={e => setBlack(e.target.value)}>{nets.map(n => <option key={n} value={n}>{n}</option>)}</select></div>
        </div>
        <div className="cards">
          <div className="stat"><b>{diff ? si(diff.mean, 'V', 4) : '–'}</b><span>Spannung (Mittel)</span></div>
          <div className="stat"><b>{diff ? si(diff.rms, 'V', 4) : '–'}</b><span>Effektivwert</span></div>
          <div className="stat"><b>{diff?.freq ? si(diff.freq, 'Hz') : '–'}</b><span>Frequenz</span></div>
        </div>
        <p className="hint">Messspitzen per Liste wählen oder direkt auf ein Pad der Platine klicken (abwechselnd rot und schwarz). Ein Klick auf ein Bauteil zeigt dessen Strom und Leistung.</p>
        {selPart && (
          <div className="selcard">
            <div className="big">{selPart.ref}<small>{selPart.model}</small></div>
            {selI ? <dl className="kv"><dt>Strom (Mittel)</dt><dd>{si(selI.mean, 'A', 4)}</dd><dt>Strom (Spitze)</dt><dd>{si(Math.max(Math.abs(selI.min), Math.abs(selI.max)), 'A', 4)}</dd><dt>Verlustleistung</dt><dd>{si(power?.[selPart.ref] ?? 0, 'W')}</dd></dl>
              : <p className="hint">{selPart.note ?? 'Für dieses Bauteil liegt kein Strom vor.'}</p>}
            {selPart.elems.length > 0 && <button className="link" onClick={() => addProbe({ kind: 'part', id: selPart.ref })}>Strom im Oszilloskop zeigen</button>}
          </div>
        )}
      </>}

      {built.switches.length > 0 && <>
        <h2>Taster und Schalter</h2>
        <div className="row">{built.switches.map(s => <button key={s} className={cfg.closed[s] ? 'primary' : ''} onClick={() => toggleSwitch(s)}>{s}: {contact(s)}</button>)}</div>
        <p className="hint">Auch per Klick auf den Taster in der 3D-Ansicht umschaltbar.</p>
      </>}

      {built.pins.length > 0 && <>
        <h2>Firmware <small>{fwActive ? 'läuft in der Simulation' : fw && fw.errors.length ? 'Fehler' : 'aus'}</small></h2>
        <textarea className="code" spellCheck={false} rows={fwSrc ? 12 : 4} placeholder={'Arduino-Sketch hier einfügen (setup / loop) oder Datei laden …'} value={fwSrc} onChange={e => setFwSrc(e.target.value)} />
        <div className="row">
          <label className="filebtn">Datei laden …<input type="file" accept=".ino,.cpp,.c,.h,.txt" onChange={async e => { const f = e.target.files?.[0]; if (f) { setFwSrc(await f.text()); setFwOn(true) } e.target.value = '' }} /></label>
          <button onClick={() => { setFwSrc(exampleSketch(built, target, board)); setFwOn(true) }}>Beispiel für diese Platine</button>
          <label className="check"><input type="checkbox" checked={fwOn} disabled={!fwSrc.trim()} onChange={e => setFwOn(e.target.checked)} />ausführen</label>
        </div>
        {fw?.errors.map((x, k) => <div key={k} className="advice err"><b>Sketch nicht ausführbar</b>{x}</div>)}
        {fwError && <div className="advice err"><b>Firmware angehalten</b>{fwError}</div>}
        {fw?.warnings.map((x, k) => <p key={k} className="hint">{x}</p>)}
        {(wrong.length > 0 || hits.length > 0) && <div className="advice"><b>GPIO-Nummern prüfen</b>{wrong.length > 0 ? `Bei einem Controller-Chip ist die Pad-Nummer nur die Nummer am Gehäuse. Bei ${wrong.length} Pins steht sie als GPIO in der Tabelle.` : `Die Pinnamen der Platine nennen für ${hits.length} Pins eine andere Nummer.`}<div>{hits.length > 0 ? <button onClick={() => { const g = { ...(cfg.gpio ?? {}) }; for (const p of built.pins) if (names.map[p.key] !== undefined) g[p.key] = names.map[p.key]; setCfg({ ...cfg, gpio: g }) }}>{hits.length} Nummern aus den Pinnamen übernehmen</button> : 'Die Platine nennt keine Pinnamen: Nummern unten von Hand eintragen.'}</div></div>}
        {fwActive && <>
          <table className="tbl">
            <thead><tr><th>Pad</th><th>Netz</th><th>GPIO</th></tr></thead>
            <tbody>{built.pins.map(p => (
              <tr key={p.key}><td><b>{p.key}</b></td><td>{p.net}</td>
                <td><div className="num"><GpioInput value={p.gpio} target={target} onChange={v => { const g = { ...(cfg.gpio ?? {}) }; if (v === null) delete g[p.key]; else g[p.key] = v; setCfg({ ...cfg, gpio: g }) }} />{(p.guessed || wrong.includes(p)) && <span className="chip warn">{p.guessed ? 'Annahme' : 'nur Pad-Nummer'}</span>}</div></td></tr>
            ))}</tbody>
          </table>
          <p className="hint">Die GPIO-Nummer im Sketch wird über diese Tabelle dem Pad auf der Platine zugeordnet. Sie wird aus dem Pad-Namen gelesen{built.pins.some(p => p.guessed) ? '; bei diesem Board sind die Pads durchnummeriert, die Zuordnung folgt der üblichen DevKit-Belegung – bitte prüfen' : ''}. Die Momentaufnahme startet den Sketch jedes Mal neu ab setup().</p>
          <h2>Serieller Monitor <small>{serial.length} Zeilen</small></h2>
          <pre className="serial">{serial.slice(-60).join('\n') || 'Noch keine Ausgabe – Momentaufnahme oder laufende Aufnahme starten.'}</pre>
        </>}
      </>}

      {built.pins.length > 0 && !fwActive && <>
        <h2>Controller-Pins</h2>
        <div className="list pins">{built.pins.map(p => { const pc = cfg.pins[p.key] ?? { mode: 'in', f: 1000, duty: 0.5 }; return (
          <div key={p.key} className="item"><b>{p.key}</b><span>{p.net}</span>
            <div className="termctl">
              <select value={pc.mode} onChange={e => setPin(p.key, { mode: e.target.value as PinCfg['mode'] })}><option value="in">Eingang</option><option value="low">Low</option><option value="high">High</option><option value="pwm">PWM</option></select>
              {pc.mode === 'pwm' && <><div className="num"><input type="number" min={1} step="any" value={pc.f} onChange={e => setPin(p.key, { f: Math.max(0.1, +e.target.value) })} /><em>Hz</em></div><div className="num"><input type="number" min={1} max={99} value={Math.round(pc.duty * 100)} onChange={e => setPin(p.key, { duty: Math.min(0.99, Math.max(0.01, +e.target.value / 100)) })} /><em>%</em></div></>}
            </div></div>) })}</div>
        <p className="hint">Ohne Firmware stellst du hier von Hand ein, was die Pins ausgeben.</p>
      </>}

      {(built.conns.length > 0 || built.ext.length > 0) && <ConnSection built={built} cfg={cfg} setCfg={setCfg} showPart={showPart} />}

      {power && Object.keys(power).length > 0 && <>
        <h2>Verlustleistung aus der Simulation</h2>
        <table className="tbl"><tbody>{Object.entries(power).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([ref, p]) => <tr key={ref}><td><b>{ref}</b></td><td>{built.parts.find(x => x.ref === ref)?.model}</td><td>{si(p, 'W')}</td></tr>)}</tbody></table>
        <button className="primary wide" onClick={applyPowers}>In die Thermik übernehmen</button>
      </>}

      {findings.length > 0 && <>
        <h2>Belastung der Bauteile</h2>
        <div className="findings">{findings.map((x, k) => <div key={k} className={`finding ${x.severity}`}><div className="fhead"><span className={`chip ${x.severity}`}>{SEV[x.severity]}</span><em>{x.category}</em></div><b>{x.title}</b><p>{x.detail}</p></div>)}</div>
      </>}

      <h2>Bauteilmodelle</h2>
      {gndPick}
      <table className="tbl">
        <tbody>{built.parts.filter(p => !/^(Widerstand|Kondensator) /.test(p.model) || p.status !== 'ok').map(p => (
          <tr key={p.ref}><td><b>{p.ref}</b></td><td>{p.model}{p.pins && <div className="sub">{p.pins}</div>}{p.note && <div className="sub">{p.note}</div>}{p.basis && <BasisNote basis={p.basis} value={NaN} unit="" label="Kennwerte und Herkunft" hideValue />}
            {p.kind === 'diode' && <button className="link" onClick={() => setCfg({ ...cfg, flip: { ...cfg.flip, [p.ref]: !cfg.flip[p.ref] } })}>Polung umdrehen</button>}
            {p.kind === 'transistor' && p.status === 'assumed' && <select className="mini" value={cfg.pinmap[p.ref] ?? ''} onChange={e => { const m = { ...cfg.pinmap }; if (e.target.value) m[p.ref] = e.target.value; else delete m[p.ref]; setCfg({ ...cfg, pinmap: m }) }}>
              <option value="">Pinbelegung ändern …</option>{(/MOSFET/.test(p.model) ? ['GDS', 'GSD', 'SGD', 'DGS', 'SDG', 'DSG'] : ['CBE', 'EBC', 'BCE', 'BEC', 'ECB', 'CEB']).map(o => <option key={o} value={o}>1={o[0]} 2={o[1]} 3={o[2]}</option>)}</select>}</td>
            <td><span className={`chip ${p.status === 'ok' ? 'ok' : p.status === 'assumed' ? 'warn' : 'info'}`}>{p.status === 'ok' ? 'simuliert' : p.status === 'assumed' ? 'Annahme' : 'nicht simuliert'}</span></td></tr>
        ))}</tbody>
      </table>
      <p className="hint">Dazu {built.parts.filter(p => /^(Widerstand|Kondensator) /.test(p.model) && p.status === 'ok').length} Widerstände und Kondensatoren mit ihrem Wert. Die Schaltung wird aus den Netzen der Platine abgeleitet; Halbleiter rechnen mit Datenblatt-Kennwerten aus der Bauteildatenbank.</p>
    </>
  )
}
