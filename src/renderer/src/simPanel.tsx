// Schritt Messen → „Schaltungsanalyse“: Schaltung aus dem Schaltplan rechnen (Verlauf), Streuung über Bauteiltoleranzen (Monte-Carlo)
// und Einzelfehler (Unterbrechung, Kurzschluss, Wert ± Toleranz). Rechnet im Hintergrund (simWorker.ts), Kern in src/core/sim.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board } from '@core/model'
import { prepare, describe, type TraceResult } from '@core/sim/service'
import { METRIC_TEXT, unitOf, type FaultResult, type McResult, type Metric, type Probe, type Spec } from '@core/sim/analysis'
import { toSpice } from '@core/sim/netlist'
import { si } from '@core/circuit/measure'
import { P, lightNow } from './palette'
import { saveFile } from './platform'
import { fmt } from './util'
import type { SimMsg } from './simWorker'

const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || '#888'
const SERIES = () => [P.box, P.cu.F, P.cu.inner[0], P.cu.inner[1]]

/** Kurven im Canvas: Spannung links, Strom rechts (gestrichelt) – Farben aus der Palette und den Designvariablen */
function Curves({ r }: { r: TraceResult }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current; if (!cv) return
    const W = cv.clientWidth || 340, H = 210, dpr = window.devicePixelRatio || 1
    cv.width = W * dpr; cv.height = H * dpr
    const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H)
    const dim = css('--dim'), grid = css('--line'), font = css('--font')
    g.font = `10px ${font}`
    const L = 46, R = 46, T = 8, B = 22, n = r.t.length
    if (n < 2) return
    const t0 = r.t[0], t1 = r.t[n - 1]
    const range = (u: string) => {
      let lo = Infinity, hi = -Infinity
      for (const tr of r.traces) if (tr.unit === u) for (let k = 0; k < tr.y.length; k++) { const v = tr.y[k]; if (v < lo) lo = v; if (v > hi) hi = v }
      if (!Number.isFinite(lo)) return undefined
      if (hi - lo < 1e-12) { const m = Math.max(Math.abs(hi), 1e-3); lo -= m * 0.5; hi += m * 0.5 }
      const pad = (hi - lo) * 0.08
      return { lo: lo - pad, hi: hi + pad }
    }
    const rv = range('V'), ra = range('A')
    const X = (s: number) => L + (W - L - R) * (s - t0) / (t1 - t0 || 1)
    const Y = (v: number, q: { lo: number; hi: number }) => T + (H - T - B) * (1 - (v - q.lo) / (q.hi - q.lo))
    g.strokeStyle = grid; g.fillStyle = dim; g.lineWidth = 1
    for (let i = 0; i <= 4; i++) {
      const y = T + (H - T - B) * i / 4
      g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke()
      g.textAlign = 'right'; if (rv) g.fillText(si(rv.hi - (rv.hi - rv.lo) * i / 4, 'V', 3), L - 4, y + 3)
      g.textAlign = 'left'; if (ra) g.fillText(si(ra.hi - (ra.hi - ra.lo) * i / 4, 'A', 3), W - R + 4, y + 3)
      const x = L + (W - L - R) * i / 4
      g.beginPath(); g.moveTo(x, T); g.lineTo(x, H - B); g.stroke()
      g.textAlign = 'center'; g.fillText(si(t0 + (t1 - t0) * i / 4, 's', 3), x, H - 7)
    }
    const stride = Math.max(1, Math.floor(n / 900)), cols = SERIES()
    r.traces.forEach((tr, j) => {
      const q = tr.unit === 'V' ? rv : ra; if (!q) return
      g.strokeStyle = cols[j % cols.length]; g.lineWidth = 1.6; g.setLineDash(tr.unit === 'A' ? [5, 3] : [])
      g.beginPath()
      for (let k = 0; k < n; k += stride) { const x = X(r.t[k]), y = Y(tr.y[k], q); if (k === 0) g.moveTo(x, y); else g.lineTo(x, y) }
      g.stroke(); g.setLineDash([])
    })
  }, [r, lightNow])
  return <canvas ref={ref} className="simcanvas" style={{ width: '100%', height: 210, display: 'block' }} role="img" aria-label="Kurvenverlauf der Simulation" />
}

function Histogram({ mc }: { mc: McResult }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current; if (!cv) return
    const W = cv.clientWidth || 340, H = 150, dpr = window.devicePixelRatio || 1
    cv.width = W * dpr; cv.height = H * dpr
    const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H)
    const dim = css('--dim'), grid = css('--line'), accent = css('--accent')
    g.font = `10px ${css('--font')}`
    const L = 8, R = 8, T = 8, B = 22, c = mc.hist.counts, mx = Math.max(1, ...c)
    const bw = (W - L - R) / c.length, { lo, hi } = mc.hist
    g.fillStyle = P.box
    c.forEach((v, i) => { const h = (H - T - B) * v / mx; g.globalAlpha = 0.75; g.fillRect(L + i * bw + 1, H - B - h, bw - 2, h); g.globalAlpha = 1 })
    g.strokeStyle = grid; g.beginPath(); g.moveTo(L, H - B); g.lineTo(W - R, H - B); g.stroke()
    const xOf = (v: number) => L + (W - L - R) * (v - lo) / (hi - lo || 1)
    if (mc.nominal >= lo && mc.nominal <= hi) { g.strokeStyle = accent; g.setLineDash([4, 3]); g.lineWidth = 1.5; g.beginPath(); g.moveTo(xOf(mc.nominal), T); g.lineTo(xOf(mc.nominal), H - B); g.stroke(); g.setLineDash([]) }
    g.fillStyle = dim; g.textAlign = 'left'; g.fillText(si(lo, mc.unit, 4), L, H - 7); g.textAlign = 'right'; g.fillText(si(hi, mc.unit, 4), W - R, H - 7)
    g.textAlign = 'center'; g.fillText(si(mc.stats.mean, mc.unit, 4), (W) / 2, H - 7)
  }, [mc, lightNow])
  return <canvas ref={ref} style={{ width: '100%', height: 150, display: 'block' }} role="img" aria-label="Histogramm der Monte-Carlo-Läufe" />
}

type Load = { net: string; kind: 'ohm' | 'amp'; value: number }
const METRICS: Metric[] = ['dc', 'final', 'mean', 'rms', 'min', 'max', 'pp']

export function SimPanel({ board, showPart }: { board: Board; showPart: (ref: string) => void }) {
  const [probeKind, setProbeKind] = useState<'v' | 'i'>('v'), [probeId, setProbeId] = useState('')
  const [metric, setMetric] = useState<Metric>('dc'), [tms, setTms] = useState(0), [zero, setZero] = useState(false)
  const [runs, setRuns] = useState(500), [seed, setSeed] = useState(1), [band, setBand] = useState(5)
  const [loads, setLoads] = useState<Load[]>([]), [closed, setClosed] = useState<string[]>([])
  const [srcOver, setSrcOver] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState<string | null>(null), [prog, setProg] = useState(0), [err, setErr] = useState('')
  const [trace, setTrace] = useState<{ r: TraceResult; sig: string } | null>(null), [mc, setMc] = useState<{ r: McResult; sig: string } | null>(null), [fl, setFl] = useState<{ r: FaultResult; sig: string } | null>(null)
  const worker = useRef<Worker | null>(null)
  useEffect(() => () => worker.current?.terminate(), [])

  const loadSet = loads.filter(l => l.value > 0).map(l => l.kind === 'ohm' ? { net: l.net, r: l.value } : { net: l.net, i: l.value })
  // Übersetzung ohne eigene Einspeisung (für die Liste der abgeleiteten) und die wirksame mit den Änderungen
  const base = useMemo(() => { try { return prepare(board, { loads: loadSet, closed }) } catch (e) { return e as Error } }, [board, JSON.stringify(loadSet), closed.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const eff = useMemo(() => {
    if (base instanceof Error) return base
    if (!Object.keys(srcOver).length) return base
    try { return prepare(board, { loads: loadSet, closed, sources: base.tr.sources.filter(s => Number.isFinite(s.v)).map(s => ({ net: s.net, v: srcOver[s.net] ?? s.v })) }) } catch (e) { return e as Error }
  }, [base, srcOver]) // eslint-disable-line react-hooks/exhaustive-deps
  if (eff instanceof Error || base instanceof Error) return <><h2>Schaltungsanalyse</h2><p className="hint">Die Schaltung lässt sich nicht übersetzen: {(eff instanceof Error ? eff : base as Error).message}</p></>
  const { tr, values } = eff
  const nodes = tr.netlist.nodes.slice(1).filter(n => !n.startsWith('~') && !n.startsWith('Quelle'))
  const probeParts = [...new Set(tr.netlist.elems.filter(e => !e.meta?.aux && !e.ref.startsWith('Quelle ') && !e.ref.startsWith('Last ')).map(e => e.ref))]
  const id = probeId && (probeKind === 'v' ? nodes.includes(probeId) : probeParts.includes(probeId)) ? probeId : (probeKind === 'v' ? (tr.netlist.elems.find(e => e.t === 'REG') ? nodes[tr.netlist.elems.find(e => e.t === 'REG')!.t === 'REG' ? (tr.netlist.elems.find(e => e.t === 'REG') as { out: number }).out - 1 : 0] : nodes[0]) : probeParts[0]) ?? ''
  const probe: Probe | null = id ? (probeKind === 'v' ? { kind: 'v', net: id } : { kind: 'i', ref: id }) : null
  const tstop = tms > 0 ? tms / 1000 : 0
  const eMetric: Metric = tstop > 0 ? (metric === 'dc' ? 'mean' : metric) : 'dc'
  const spec: Spec | null = probe ? { probe, metric: eMetric, tstop, opts: zero ? { uic: true } : undefined } : null
  const sig = JSON.stringify([board.name, tr.netlist, spec, loadSet])
  const info = describe(tr)
  const sw = tr.parts.filter(p => /^Schalter/.test(p.model))

  const start = (kind: 'run' | 'mc' | 'faults') => {
    if (!probe || !spec) return
    worker.current?.terminate()
    const w = new Worker(new URL('./simWorker.ts', import.meta.url), { type: 'module' }); worker.current = w
    setBusy(kind); setProg(0); setErr('')
    w.onmessage = e => {
      const m = e.data as { kind: string; result?: unknown; message?: string; f?: number }
      if (m.kind === 'progress') { setProg(m.f ?? 0); return }
      if (m.kind === 'error') setErr(m.message ?? 'Fehler')
      else if (m.kind === 'run') setTrace({ r: m.result as TraceResult, sig })
      else if (m.kind === 'mc') setMc({ r: m.result as McResult, sig })
      else if (m.kind === 'faults') setFl({ r: m.result as FaultResult, sig })
      setBusy(null); w.terminate(); if (worker.current === w) worker.current = null
    }
    w.onerror = e => { setErr(e.message || 'Rechenfehler'); setBusy(null) }
    const msg: SimMsg = kind === 'run' ? { kind, netlist: tr.netlist, probes: [probe], tstop, zero }
      : kind === 'mc' ? { kind, netlist: tr.netlist, spec, opts: { runs, seed, values } }
      : { kind, netlist: tr.netlist, spec, opts: { rel: band / 100, values } }
    w.postMessage(msg)
  }
  const stale = (s: string | undefined) => s !== undefined && s !== sig
  const unit = probe ? unitOf(probe) : 'V'
  const est = info.simulated.filter(p => p.estimated?.length)

  return (
    <>
      <h2>Schaltungsanalyse</h2>
      <p className="hint">Rechnet die Schaltung aus dem Schaltplan als Modell: Widerstände, Kondensatoren, Spulen, Dioden/LEDs, MOSFET als Schalter, Regler und Einspeisungen. Ein Modell mit idealisierten Bauteilen – kein Ersatz für Messung oder SPICE. Was kein Modell hat, steht unten unter „Nicht simuliert“; geschätzte Werte sind gekennzeichnet.</p>

      <h2>Messgröße</h2>
      <div className="field"><span>Messen</span>
        <div className="seg small"><button className={probeKind === 'v' ? 'on' : ''} onClick={() => { setProbeKind('v'); setProbeId('') }}>Spannung an Netz</button><button className={probeKind === 'i' ? 'on' : ''} onClick={() => { setProbeKind('i'); setProbeId('') }}>Strom durch Bauteil</button></div></div>
      <div className="field"><span>{probeKind === 'v' ? 'Netz' : 'Bauteil'}</span>
        <select value={id} onChange={e => setProbeId(e.target.value)}>{(probeKind === 'v' ? nodes : probeParts).map(n => <option key={n} value={n}>{n}{probeKind === 'i' && values[n] ? ` · ${values[n]}` : ''}</option>)}</select></div>
      <div className="field"><span>Zeitbereich</span><div className="num"><input type="number" min={0} step="any" value={tms} onChange={e => setTms(Math.max(0, +e.target.value || 0))} /><em>ms</em></div></div>
      <div className="field"><span>Kennwert</span>
        <select value={tstop > 0 ? (metric === 'dc' ? 'mean' : metric) : 'dc'} disabled={!(tstop > 0)} onChange={e => setMetric(e.target.value as Metric)}>{METRICS.filter(m => tstop > 0 ? m !== 'dc' : m === 'dc').map(m => <option key={m} value={m}>{METRIC_TEXT[m]}</option>)}</select></div>
      {tstop > 0 && <label className="field"><span>Einschalten: bei 0 V beginnen</span><input type="checkbox" checked={zero} onChange={e => setZero(e.target.checked)} /></label>}
      <p className="hint">{tstop > 0 ? 'Zeitverlauf mit Trapez-Verfahren und angepasster Schrittweite; Mittel, Effektivwert und Spitzen über die zweite Hälfte des Zeitbereichs.' : '0 ms = Gleichstrom-Arbeitspunkt (Kondensatoren offen, Spulen kurz).'}</p>

      <h2>Einspeisung</h2>
      {info.sources.length ? info.sources.map(s => (
        <div key={s.net} className="field"><span>{s.net}<small className="sub" style={{ display: 'block' }}>{s.basis}</small></span>
          <div className="num"><input type="number" min={0} step="any" value={srcOver[s.net] ?? s.volts ?? 0} onChange={e => setSrcOver({ ...srcOver, [s.net]: Math.max(0, +e.target.value || 0) })} /><em>V</em></div></div>))
        : <p className="hint">Keine Einspeisung erkannt. Netzspannungen werden nur aus Steckern mit benanntem Netz (z. B. +5V) abgeleitet – ohne Quelle liegt alles auf 0 V.</p>}
      {Object.keys(srcOver).length > 0 && <button className="link" onClick={() => setSrcOver({})}>Vorgaben zurücksetzen</button>}

      <h2>Lasten <small><button className="link" onClick={() => setLoads([...loads, { net: nodes[0] ?? '', kind: 'amp', value: 0.1 }])}>+ Last</button></small></h2>
      {loads.map((l, i) => (
        <div key={i} className="row" style={{ marginBottom: 6, flexWrap: 'nowrap' }}>
          <select value={l.net} onChange={e => setLoads(loads.map((x, k) => k === i ? { ...x, net: e.target.value } : x))}>{nodes.map(n => <option key={n} value={n}>{n}</option>)}</select>
          <select value={l.kind} style={{ flex: 'none', width: 82 }} onChange={e => setLoads(loads.map((x, k) => k === i ? { ...x, kind: e.target.value as Load['kind'] } : x))}><option value="amp">Strom</option><option value="ohm">Widerstand</option></select>
          <div className="num"><input type="number" min={0} step="any" value={l.value} onChange={e => setLoads(loads.map((x, k) => k === i ? { ...x, value: +e.target.value || 0 } : x))} /><em>{l.kind === 'amp' ? 'A' : 'Ω'}</em></div>
          <button className="link" onClick={() => setLoads(loads.filter((_, k) => k !== i))} aria-label="Last entfernen">×</button>
        </div>))}
      <p className="hint">Bausteine ohne Modell (ICs) ziehen keinen Strom – hier ihre Last nachtragen. Ein Strom wird als Widerstand bei der Nennspannung des Netzes gerechnet.</p>
      {sw.length > 0 && <div className="row" style={{ marginBottom: 6 }}>{sw.map(p => <label key={p.ref} className="chip info" style={{ cursor: 'pointer' }}><input type="checkbox" checked={closed.includes(p.ref)} onChange={e => setClosed(e.target.checked ? [...closed, p.ref] : closed.filter(r => r !== p.ref))} /> {p.ref} geschlossen</label>)}</div>}

      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" style={{ flex: 1 }} disabled={!probe || !!busy} onClick={() => start('run')}>{tstop > 0 ? 'Verlauf rechnen' : 'Arbeitspunkt rechnen'}</button>
      </div>
      {busy && <p className="hint" role="status">Rechnet {busy === 'run' ? 'Verlauf' : busy === 'mc' ? `Monte-Carlo … ${Math.round(prog * 100)} %` : `Fehleranalyse … ${Math.round(prog * 100)} %`}</p>}
      {err && <div className="finding error"><b>Rechenfehler</b><p>{err}</p></div>}

      {trace && <>
        <h2>Ergebnis {stale(trace.sig) && <span className="chip warn">veraltet</span>}</h2>
        <div className="cards">{trace.r.stats.slice(0, 1).flatMap(s => [
          <div key="a" className="stat"><b>{si(tstop > 0 ? s.mean : s.final, s.unit, 4)}</b><span>{tstop > 0 ? 'Mittelwert' : 'Arbeitspunkt'} {s.label}</span></div>,
          <div key="b" className="stat"><b>{si(s.rms, s.unit, 4)}</b><span>Effektivwert</span></div>,
          <div key="c" className="stat"><b>{si(s.max - s.min, s.unit, 3)}</b><span>Spitze-Spitze</span></div>])}</div>
        {trace.r.t.length > 1 && <div className="chart"><Curves r={trace.r} /></div>}
        <p className="hint">Konvergenz: {trace.r.status === 0 ? 'in Ordnung' : 'Hinweise'} · {trace.r.engine === 'rust' ? 'Rust-Kern' : 'TypeScript'} · {trace.r.ms} ms · Arbeitspunkt {trace.r.conv.dcMethod} · {trace.r.conv.steps} Schritte{trace.r.conv.rejected ? `, ${trace.r.conv.rejected} wegen des Fehlers verkleinert` : ''}, {trace.r.conv.newtonIterations} Newton-Durchläufe</p>
        {trace.r.notes.map((n, i) => <div key={i} className="finding warn"><p>{n}</p></div>)}
      </>}

      <h2>Streuung (Monte-Carlo)</h2>
      <div className="two">
        <label className="field"><span>Läufe</span><div className="num"><input type="number" min={10} max={5000} value={runs} onChange={e => setRuns(Math.max(10, Math.min(5000, Math.round(+e.target.value || 500))))} /></div></label>
        <label className="field"><span>Seed</span><div className="num"><input type="number" step={1} value={seed} onChange={e => setSeed(Math.round(+e.target.value || 0))} /></div></label>
      </div>
      <button disabled={!probe || !!busy} onClick={() => start('mc')}>Toleranzen streuen lassen</button>
      <p className="hint">Toleranz aus dem Wert („1%“), sonst je Bauteilart geschätzt: Widerstand 1 %, Kondensator 5–20 %, Spule 20 %, Regler 2 %, Einspeisung 5 %. Das Band zählt als ±3σ (Annahme). Gleicher Seed, gleiches Ergebnis.</p>
      {mc && <>
        {stale(mc.sig) && <span className="chip warn">veraltet</span>}
        <div className="cards">
          <div className="stat"><b>{si(mc.r.stats.mean, mc.r.unit, 4)}</b><span>Mittel (Nennwert {si(mc.r.nominal, mc.r.unit, 4)})</span></div>
          <div className="stat"><b>{si(mc.r.stats.std, mc.r.unit, 3)}</b><span>Streuung σ</span></div>
          <div className="stat"><b>{mc.r.runs - mc.r.failed}</b><span>Läufe</span></div>
        </div>
        <p className="hint">Kleinster Wert {si(mc.r.stats.min, mc.r.unit, 4)}, größter {si(mc.r.stats.max, mc.r.unit, 4)}.</p>
        <div className="chart"><Histogram mc={mc.r} /></div>
        <table className="tbl" style={{ fontSize: 11 }}><thead><tr>{['1 %', '5 %', '25 %', '50 %', '75 %', '95 %', '99 %'].map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody><tr>{['p1', 'p5', 'p25', 'p50', 'p75', 'p95', 'p99'].map(k => <td key={k}>{si(mc.r.stats.p[k], mc.r.unit, 3)}</td>)}</tr></tbody></table>
        {mc.r.influence.length > 0 && <table className="tbl"><thead><tr><th>Bauteil</th><th>Toleranz</th><th>Anteil an der Streuung</th></tr></thead>
          <tbody>{mc.r.influence.slice(0, 8).map(i => <tr key={i.ref}><td><button className="link" onClick={() => showPart(i.ref)}>{i.ref}</button><div className="sub">{values[i.ref] ?? ''}</div></td><td title={i.why}>±{fmt(i.tol * 100, i.tol < 0.1 ? 1 : 0)} %</td><td>{fmt(i.share * 100, 0)} %</td></tr>)}</tbody></table>}
        {mc.r.assumptions.map((a, i) => <p key={i} className="hint">{a}</p>)}
        {mc.r.failed > 0 && <div className="finding warn"><p>{mc.r.failed} Läufe ohne Konvergenz wurden ausgelassen.</p></div>}
      </>}

      <h2>Fehleranalyse</h2>
      <label className="field"><span>Sollband um den Nennwert</span><div className="num"><input type="number" min={0.1} step="any" value={band} onChange={e => setBand(Math.max(0.1, +e.target.value || 5))} /><em>%</em></div></label>
      <button disabled={!probe || !!busy} onClick={() => start('faults')}>Einzelfehler durchspielen</button>
      <p className="hint">Je Bauteil Unterbrechung, Kurzschluss und Wert ± Toleranz einzeln: welcher Fehler bringt die Messgröße aus dem Soll?</p>
      {fl && <>
        {stale(fl.sig) && <span className="chip warn">veraltet</span>}
        <p className="hint">Nennwert {si(fl.r.nominal, fl.r.unit, 4)}, Soll {si(fl.r.lo, fl.r.unit, 4)} … {si(fl.r.hi, fl.r.unit, 4)} · {fl.r.checked} Fehler geprüft, <b>{fl.r.rows.filter(x => x.outside).length}</b> außerhalb.</p>
        <table className="tbl"><thead><tr><th>Bauteil</th><th>Fehler</th><th>Ergebnis</th></tr></thead>
          <tbody>{fl.r.rows.slice(0, 60).map((x, i) => <tr key={i}><td><button className="link" onClick={() => showPart(x.ref)}>{x.ref}</button><div className="sub">{values[x.ref] ?? ''}</div></td><td>{x.text}</td>
            <td className={x.outside ? 'bad' : 'good'}>{si(x.value, fl.r.unit, 4)}<div className="sub">{x.delta >= 0 ? '+' : '−'}{si(Math.abs(x.delta), fl.r.unit, 3)}{Number.isFinite(x.deltaRel) ? ` (${fmt(x.deltaRel * 100, 1)} %)` : ''}{x.note ? ' · ' + x.note : ''}</div></td></tr>)}</tbody></table>
        {fl.r.rows.length > 60 && <p className="hint">Es werden die 60 größten Abweichungen gezeigt.</p>}
      </>}

      <h2>Modell</h2>
      <div className="cards">
        <div className="stat ok"><b>{info.simulated.length}</b><span>Bauteile simuliert</span></div>
        <div className={`stat ${info.not_simulated.length ? 'warn' : 'ok'}`}><b>{info.not_simulated.length}</b><span>nicht simuliert</span></div>
        <div className={`stat ${est.length ? 'warn' : 'ok'}`}><b>{est.length}</b><span>mit geschätzten Werten</span></div>
      </div>
      {tr.warnings.map((w, i) => <p key={i} className="hint">{w}</p>)}
      <details className="rules"><summary>Nicht simuliert ({info.not_simulated.length + info.not_populated.length + info.no_effect.length})</summary>
        {info.not_simulated.length === 0 && <p className="hint">Alles Bestückte hat ein Modell.</p>}
        <table className="tbl"><tbody>{info.not_simulated.map(p => <tr key={p.ref}><td><button className="link" onClick={() => showPart(p.ref)}>{p.ref}</button><div className="sub">{p.value}</div></td><td>{p.reason}</td></tr>)}</tbody></table>
        {info.not_populated.length > 0 && <p className="hint">Nicht bestückt: {info.not_populated.join(', ')}</p>}
        {info.no_effect.length > 0 && <p className="hint">Ohne elektrische Wirkung: {info.no_effect.join(', ')}</p>}
      </details>
      <details className="rules"><summary>Geschätzte Werte ({est.length})</summary>
        {est.map(p => <div key={p.ref} className="crow"><div className="top"><b>{p.ref}</b><span>{p.model}</span></div>{p.estimated!.map((e, i) => <div key={i} className="sub">{e}</div>)}</div>)}
        {est.length === 0 && <p className="hint">Keine.</p>}
      </details>
      <details className="rules"><summary>Simuliert ({info.simulated.length})</summary>
        {info.simulated.map(p => <div key={p.ref} className="crow"><div className="top"><b>{p.ref}</b><span>{p.value}</span></div><div className="sub">{p.model}</div></div>)}
      </details>
      <div className="row"><button onClick={() => void saveFile(`${board.name || 'schaltung'}.cir`, toSpice(tr.netlist, { title: board.name, tstop: tstop || undefined, probes: probe?.kind === 'v' ? [probe.net] : undefined }))} title="Das Simulationsnetz als SPICE-Textdatei (.cir) speichern – nur die modellierten Bauteile; mit ngspice nicht geprüft">SPICE-Netzliste (.cir) speichern</button></div>
    </>
  )
}
