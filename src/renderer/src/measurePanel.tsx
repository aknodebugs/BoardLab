import { useMemo } from 'react'
import type { Finding } from '@core/checks'
import type { BuiltCircuit, CircuitConfig, ExtCfg, PinCfg } from '@core/circuit/build'
import { measure, si, type Measurement } from '@core/circuit/measure'
import type { Transpiled } from '@core/firmware/transpile'

/** Beispiel-Sketch passend zu den Pins der Platine: PWM-Ausgänge dimmen, Taster schaltet um. */
function exampleSketch(built: BuiltCircuit): string {
  const withGpio = built.pins.filter(p => p.gpio !== undefined)
  const btn = withGpio.find(p => /BTN|BUTTON|TAST|SW|KEY/i.test(p.net))
  const led = withGpio.find(p => /^(LED|STATUS)/i.test(p.net))
  let outs = withGpio.filter(p => /PWM|DIM|OUT|CH\d|LED\d|GATE/i.test(p.net) && p !== led && p !== btn)
  if (!outs.length) outs = withGpio.filter(p => p !== led && p !== btn).slice(0, 2)
  const n = Math.max(1, outs.length)
  return `// Beispiel für diese Platine: ${outs.map(p => `GPIO ${p.gpio} = ${p.net}`).join(', ')}${btn ? `, Taster an GPIO ${btn.gpio}` : ''}
const int outPins[] = {${outs.map(p => p.gpio).join(', ') || '2'}};
const int NUM = ${n};
${btn ? `const int BTN_PIN = ${btn.gpio};\n` : ''}${led ? `const int LED_PIN = ${led.gpio};\n` : ''}int mode = 1;            // 0 = aus, 1 = dimmen, 2 = voll an
bool lastBtn = HIGH;
int phase = 0;

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < NUM; i++) ledcAttach(outPins[i], 1000, 8);   // 1 kHz, 8 Bit
${btn ? '  pinMode(BTN_PIN, INPUT_PULLUP);\n' : ''}${led ? '  pinMode(LED_PIN, OUTPUT);\n' : ''}  Serial.println("bereit");
}

void loop() {
${btn ? `  bool btn = digitalRead(BTN_PIN);
  if (btn == LOW && lastBtn == HIGH) {
    mode = (mode + 1) % 3;
    Serial.printf("Modus %d\\n", mode);
  }
  lastBtn = btn;
` : ''}  phase = (phase + 2) % 512;
  for (int i = 0; i < NUM; i++) {
    int p = (phase + i * 512 / NUM) % 512;
    int ramp = p < 256 ? p : 511 - p;        // Dreieck 0..255
    int duty = mode == 0 ? 0 : mode == 2 ? 255 : ramp;
    ledcWrite(outPins[i], duty);
  }
${led ? '  digitalWrite(LED_PIN, mode > 0);\n' : ''}  delay(2);
}
`
}

export interface ScopeData { t: Float32Array; v: Float32Array[]; i: Float32Array[] }
export interface Probe { kind: 'net' | 'part'; id: string }
const COLORS = ['#ffd166', '#4cc2ff', '#ff7a59', '#7ee081']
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

function Scope({ t, traces }: { t: Float32Array; traces: { y: Float32Array; unit: 'V' | 'A'; label: string; color: string }[] }) {
  const w = 340, h = 200, l = 38, r = 38, top = 8, b = 20
  const n = t.length
  if (n < 2) return null
  const t0 = t[0], t1 = t[n - 1]
  const range = (unit: 'V' | 'A') => {
    let lo = Infinity, hi = -Infinity
    for (const tr of traces) if (tr.unit === unit) for (let k = 0; k < tr.y.length; k++) { const v = tr.y[k]; if (v < lo) lo = v; if (v > hi) hi = v }
    if (!Number.isFinite(lo)) return undefined
    if (hi - lo < 1e-9) { const m = Math.max(Math.abs(hi), 1e-3); lo -= m * 0.5; hi += m * 0.5 }
    const pad = (hi - lo) * 0.08
    return { lo: Math.min(0, lo - pad), hi: Math.max(0, hi + pad) }
  }
  const rv = range('V'), ra = range('A')
  const X = (s: number) => l + (w - l - r) * (s - t0) / (t1 - t0 || 1)
  const Y = (v: number, q: { lo: number; hi: number }) => top + (h - top - b) * (1 - (v - q.lo) / (q.hi - q.lo))
  const stride = Math.max(1, Math.floor(n / 700))
  const span = t1 - t0
  const tf = (s: number) => span < 2e-3 ? `${((s - t0) * 1e6).toFixed(0)} µs` : span < 2 ? `${((s - t0) * 1e3).toFixed(span < 0.02 ? 1 : 0)} ms` : `${(s - t0).toFixed(1)} s`
  return (
    <div className="chart scope">
      <svg viewBox={`0 0 ${w} ${h}`}>
        {[0, 0.25, 0.5, 0.75, 1].map(f => { const y = top + (h - top - b) * f; return (
          <g key={f}><line x1={l} x2={w - r} y1={y} y2={y} className="grid" />
            {rv && <text x={l - 4} y={y + 3} textAnchor="end">{si(rv.hi - (rv.hi - rv.lo) * f, 'V', 2)}</text>}
            {ra && <text x={w - r + 4} y={y + 3} textAnchor="start">{si(ra.hi - (ra.hi - ra.lo) * f, 'A', 2)}</text>}</g>) })}
        {[0, 0.25, 0.5, 0.75, 1].map(f => <g key={f}><line x1={l + (w - l - r) * f} x2={l + (w - l - r) * f} y1={top} y2={h - b} className="grid" /><text x={l + (w - l - r) * f} y={h - 6} textAnchor="middle">{tf(t0 + span * f)}</text></g>)}
        {traces.map(tr => { const q = tr.unit === 'V' ? rv : ra; if (!q) return null; let pts = ''
          for (let k = 0; k < n; k += stride) pts += `${X(t[k]).toFixed(1)},${Y(tr.y[k], q).toFixed(1)} `
          return <polyline key={tr.label} fill="none" stroke={tr.color} strokeWidth="1.5" strokeDasharray={tr.unit === 'A' ? '4 2' : undefined} points={pts} /> })}
      </svg>
    </div>
  )
}

export function MeasurePanel({ built, buildError, data, live, running, runSnap, toggleLive, windowMs, setWindowMs, cfg, setCfg, probes, setProbes, red, black, setRed, setBlack, selected, toggleSwitch, power, applyPowers, findings, simTime, failed, fwSrc, setFwSrc, fwOn, setFwOn, fw, fwActive, serial, fwError }: {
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
  const traces = useMemo(() => built && data ? probes.map((p, k) => { const t = traceOf(p, built, data); return t ? { ...t, color: COLORS[k % 4], probe: p } : undefined }).filter(Boolean) as { y: Float32Array; unit: 'V' | 'A'; label: string; color: string; probe: Probe }[] : [], [built, data, probes])
  const meas = useMemo(() => data ? traces.map(t => measure(data.t, t.y)) : [] as Measurement[], [traces, data])
  if (!built) return <><h2>Messen</h2><div className="advice"><b>Schaltung nicht simulierbar</b>{buildError}</div></>

  const setExt = (net: string, patch: Partial<ExtCfg>, base: ExtCfg) => setCfg({ ...cfg, ext: { ...cfg.ext, [net]: { ...base, ...patch } } })
  const setPin = (key: string, patch: Partial<PinCfg>) => setCfg({ ...cfg, pins: { ...cfg.pins, [key]: { ...(cfg.pins[key] ?? { mode: 'in', f: 1000, duty: 0.5 }), ...patch } } })
  const node = (n: string) => n === built.ground ? 0 : built.netNode.get(n)
  const volt = (n: string): Float32Array | undefined => { const k = node(n); return data && k !== undefined ? (k === 0 ? new Float32Array(data.t.length) : data.v[k]) : undefined }
  const vr = volt(red), vb = volt(black)
  const diff = vr && vb && data ? measure(data.t, Float32Array.from(vr, (v, k) => v - vb[k])) : undefined
  const selPart = selected ? built.parts.find(p => p.ref === selected) : undefined
  const selE = selPart?.elems[0]
  const selI = selE !== undefined && data?.i[selE] ? measure(data.t, data.i[selE]) : undefined
  const addProbe = (p: Probe) => { if (!probes.some(q => q.kind === p.kind && q.id === p.id)) setProbes([...probes, p].slice(-4)) }
  const modelled = built.parts.filter(p => p.status !== 'none').length

  return (
    <>
      <h2>Messen <small>{modelled} von {built.parts.length} Bauteilen simuliert</small></h2>
      <div className="row">
        <button className="primary" disabled={running || live} onClick={runSnap}>{running ? 'Rechne …' : 'Momentaufnahme'}</button>
        <button className={live ? 'primary stop' : ''} disabled={running} onClick={toggleLive}>{live ? '■ Aufnahme stoppen' : '● Laufende Aufnahme'}</button>
      </div>
      <label className="field" style={{ marginTop: 10 }}><span>Zeitfenster</span><div className="num"><input type="number" min={0.01} step="any" value={windowMs} onChange={e => setWindowMs(Math.max(0.01, +e.target.value))} /><em>ms</em></div></label>
      <p className="hint">Momentaufnahme rechnet ein Zeitfenster ab dem eingeschwungenen Zustand. Die laufende Aufnahme rechnet fortlaufend weiter – Taster auf der Platine anklicken, die Kurven reagieren sofort.{live ? ` Simulierte Zeit: ${si(simTime, 's')}.` : ''}</p>
      {built.warnings.map((w, k) => <div key={k} className="advice"><b>Hinweis</b>{w}</div>)}
      {failed > 0 && <div className="advice"><b>{failed} Zeitschritt(e) nicht konvergiert</b>Die Werte an diesen Stellen sind unsicher. Meist liegt es an einer unvollständig modellierten Stufe.</div>}

      {data && <>
        <h2>Oszilloskop</h2>
        <Scope t={data.t} traces={traces} />
        <table className="tbl">
          <thead><tr><th>Kanal</th><th>Mittel</th><th>Spitze-Spitze</th><th>Frequenz</th><th /></tr></thead>
          <tbody>{traces.map((t, k) => (
            <tr key={t.label}><td><i className="sw2" style={{ background: t.color }} /><b>{t.label}</b></td><td>{si(meas[k].mean, t.unit)}</td><td>{si(meas[k].pp, t.unit)}</td>
              <td>{meas[k].freq ? `${si(meas[k].freq!, 'Hz')}${meas[k].duty !== undefined ? ` · ${Math.round(meas[k].duty! * 100)} %` : ''}` : '–'}</td>
              <td><button className="link" onClick={() => setProbes(probes.filter(p => p !== t.probe))}>×</button></td></tr>
          ))}</tbody>
        </table>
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
        <div className="row">{built.switches.map(s => <button key={s} className={cfg.closed[s] ? 'primary' : ''} onClick={() => toggleSwitch(s)}>{s}: {cfg.closed[s] ? 'gedrückt' : 'offen'}</button>)}</div>
        <p className="hint">Auch per Klick auf den Taster in der 3D-Ansicht umschaltbar.</p>
      </>}

      {built.pins.length > 0 && <>
        <h2>Firmware <small>{fwActive ? 'läuft in der Simulation' : fw && fw.errors.length ? 'Fehler' : 'aus'}</small></h2>
        <textarea className="code" spellCheck={false} rows={fwSrc ? 12 : 4} placeholder={'Arduino-Sketch hier einfügen (setup / loop) oder Datei laden …'} value={fwSrc} onChange={e => setFwSrc(e.target.value)} />
        <div className="row">
          <label className="filebtn">Datei laden …<input type="file" accept=".ino,.cpp,.c,.h,.txt" onChange={async e => { const f = e.target.files?.[0]; if (f) { setFwSrc(await f.text()); setFwOn(true) } e.target.value = '' }} /></label>
          <button onClick={() => { setFwSrc(exampleSketch(built)); setFwOn(true) }}>Beispiel für diese Platine</button>
          <label className="check"><input type="checkbox" checked={fwOn} disabled={!fwSrc.trim()} onChange={e => setFwOn(e.target.checked)} />ausführen</label>
        </div>
        {fw?.errors.map((x, k) => <div key={k} className="advice err"><b>Sketch nicht ausführbar</b>{x}</div>)}
        {fwError && <div className="advice err"><b>Firmware angehalten</b>{fwError}</div>}
        {fw?.warnings.map((x, k) => <p key={k} className="hint">{x}</p>)}
        {fwActive && <>
          <table className="tbl">
            <thead><tr><th>Pad</th><th>Netz</th><th>GPIO</th></tr></thead>
            <tbody>{built.pins.map(p => (
              <tr key={p.key}><td><b>{p.key}</b></td><td>{p.net}</td>
                <td><div className="num"><input type="number" min={0} max={48} value={p.gpio ?? ''} placeholder="–" onChange={e => { const g = { ...(cfg.gpio ?? {}) }; if (e.target.value === '') delete g[p.key]; else g[p.key] = +e.target.value; setCfg({ ...cfg, gpio: g }) }} />{p.guessed && <span className="chip warn">Annahme</span>}</div></td></tr>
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

      {built.ext.length > 0 && <>
        <h2>Anschlüsse</h2>
        <div className="list pins">{built.ext.map(x => (
          <div key={x.net} className="item"><b>{x.net}</b><span>{x.refs.join(', ')}</span>
            <div className="termctl">
              <select value={x.applied.role} onChange={e => setExt(x.net, { role: e.target.value as ExtCfg['role'] }, x.applied)}><option value="none">offen</option><option value="source">Quelle</option><option value="load">Last</option></select>
              {x.applied.role !== 'none' && <div className="num"><input type="number" min={0} step="any" value={x.applied.value} onChange={e => setExt(x.net, { value: Math.max(0, +e.target.value) }, x.applied)} /><em>{x.applied.role === 'source' ? 'V' : 'Ω'}</em></div>}
            </div></div>
        ))}</div>
        <p className="hint">Hier steckst du an, was von außen kommt: eine Einspeisung in Volt oder eine Last in Ohm gegen Masse.{built.ext.filter(x => x.suggested).map(x => ' ' + x.why).join('')}</p>
      </>}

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
      <table className="tbl">
        <tbody>{built.parts.filter(p => !/^(Widerstand|Kondensator) /.test(p.model) || p.status !== 'ok').map(p => (
          <tr key={p.ref}><td><b>{p.ref}</b></td><td>{p.model}{p.pins && <div className="sub">{p.pins}</div>}{p.note && <div className="sub">{p.note}</div>}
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
