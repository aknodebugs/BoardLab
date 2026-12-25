// Prüfstand → „Untersuchen“: Einschalten, Lastsprung, Zeitverlauf, Kennlinie, Frequenzgang, Streuung und Einzelfehler am simulierten Netz.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Basis } from '@core/calc/basis'
import { ampText, shortNet } from '@core/review/benchState'
import { METRIC_TEXT, unitOf, type FaultResult, type McResult, type Metric, type Probe, type Spec } from '@core/sim/analysis'
import { valueOf, type SimNetlist } from '@core/sim/netlist'
import type { AcResult, LoopReport, StartupResult, SweepResult, TraceResult } from '@core/sim/service'
import { si } from '@core/circuit/measure'
import { BasisNote } from '../basisNote'
import { fmt } from '../util'
import { EditNum, Mark, useJob } from './bits'
import type { Curve } from '@core/export/simReport'
import { Plot, type Series } from './plot'

export type StudyId = 'start' | 'sprung' | 'zeit' | 'kenn' | 'freq' | 'streu' | 'fehler'
const TITLE: Record<StudyId, [string, string]> = {
  start: ['Einschalten', 'Alle Speicher sind leer, die Einspeisung steigt an: Wie schnell stehen die Spannungen, wie groß ist der Einschaltstrom?'],
  sprung: ['Lastsprung', 'Ein Verbraucher schaltet zu: Wie weit bricht die Versorgung ein, und wie schnell erholt sie sich?'],
  zeit: ['Zeitverlauf', 'Spannungen und Ströme über der Zeit, auf Wunsch mit einer Störung auf der Einspeisung. Taktsignale eines Controllers rechnet der Bereich „Firmware“.'],
  kenn: ['Kennlinie', 'Einen Wert durchfahren und zusehen, was herauskommt: Eingangsspannung, Laststrom oder Bauteilwert.'],
  freq: ['Frequenzgang', 'Wie stark eine Quelle bei welcher Frequenz an einem Netz ankommt: Filter und Verstärker beurteilen.'],
  streu: ['Streuung', 'Bauteile haben Toleranzen: Die Schaltung wird viele Male mit zufälligen Werten im Toleranzband gerechnet.'],
  fehler: ['Einzelfehler', 'Je Bauteil Unterbrechung, Kurzschluss und Wert an der Toleranzgrenze: Welcher Fehler bringt die Messgröße aus dem Soll?']
}
const METRICS: Metric[] = ['mean', 'final', 'rms', 'min', 'max', 'pp']
interface Out { sig: string; start?: StartupResult; run?: TraceResult & { step?: { net: string; before: number; amps: number; moving?: boolean } }; sweep?: SweepResult; xUnit?: string; ac?: AcResult; loops?: LoopReport; /** Regelschleifen gescheitert: Grund */ loopsErr?: string; mc?: McResult; fl?: FaultResult }

/** Verfahren, Annahmen und Grenzen eines Ergebnisses */
export function How({ basis, notes }: { basis?: Basis; notes?: string[] }) {
  return <>{notes?.map((n, i) => <p key={i} className="wbhint">{n}</p>)}{basis && <BasisNote basis={basis} value={NaN} unit="" label="Verfahren und Annahmen" hideValue />}</>
}
/** Klartext zum Löserzustand: 0 gilt als gelöst, alles andere ist kein Ergebnis */
export function solved(status: number, notes: string[]): ReactNode {
  return status === 0 ? null : <div className="finding error" role="alert"><b>Nicht in Ordnung: {status === 1 ? 'kein Arbeitspunkt gefunden' : status === 2 ? 'Rechnung abgebrochen' : status === 3 ? 'Schrittgrenze erreicht' : 'Angaben unbrauchbar'}</b><p>{notes[0] ?? 'Die gezeigten Werte gelten nicht als Ergebnis.'}</p></div>
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="wbf"><span>{label}</span><div>{children}</div></div>

export function Studies({ netlist, values, rails, showPart, study, setStudy, extra, taken, onCurves }: {
  netlist: SimNetlist; values: Record<string, string>; rails: { net: string; amps: number; limit?: number }[]
  showPart: (ref: string) => void; study: StudyId; setStudy: (s: StudyId) => void
  /** Messort, der von außen gewählt wurde (Netz oder Bauteil in der Tabelle) */
  extra?: { probe?: Probe; n: number }; taken?: () => void
  /** alle gültigen Kurven, für Bericht und Rohdaten */
  onCurves?: (c: Curve[]) => void
}) {
  const job = useJob(), [res, setRes] = useState<Partial<Record<StudyId, Out>>>({}), took = useRef<Partial<Record<StudyId, number>>>({})
  const nets = useMemo(() => netlist.nodes.slice(1).filter(n => !n.startsWith('~')).sort((a, b) => a.localeCompare(b, 'de', { numeric: true })), [netlist])
  const parts = useMemo(() => [...new Set(netlist.elems.filter(e => !e.meta?.aux && !/^(Quelle|Last|Masse) /.test(e.ref)).map(e => e.ref))].sort((a, b) => a.localeCompare(b, 'de', { numeric: true })), [netlist])
  const sources = netlist.elems.filter(e => (e.t === 'V' || e.t === 'I') && !e.meta?.aux && e.ref.startsWith('Quelle ')).map(e => e.ref)
  const swept = useMemo(() => [...new Set(netlist.elems.filter(e => !e.meta?.aux && (valueOf(e) !== undefined || e.t === 'G') && !e.ref.startsWith('Masse ')).map(e => e.ref))], [netlist])
  const railNets = [...new Set(rails.map(r => r.net))].filter(n => nets.includes(n))
  const key = (p: Probe) => p.kind === 'v' ? 'v:' + p.net : 'i:' + p.ref, exists = (p: Probe) => p.kind === 'v' ? nets.includes(p.net) : parts.includes(p.ref)
  const [chans, setChans] = useState<Probe[]>([]), [one, setOne] = useState<Probe | null>(null)
  const probes = chans.filter(exists), list: Probe[] = probes.length ? probes : railNets.slice(0, 3).map(net => ({ kind: 'v', net })), target: Probe = one && exists(one) ? one : { kind: 'v', net: railNets[0] ?? nets[0] }
  const [want, setWant] = useState(0)
  useEffect(() => { if (!extra) return; const p = extra.probe; if (p) { setOne(p); setChans(c => c.some(q => key(q) === key(p)) ? c : [...(c.length ? c : list), p].slice(-8)) } setWant(extra.n); taken?.() }, [extra?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  const [ramp, setRamp] = useState(1e-3), [tEnd, setTEnd] = useState(0), [time, setTime] = useState(10e-3), [zero, setZero] = useState(false)
  const [stepNet, setStepNet] = useState(''), [stepA, setStepA] = useState(0.1), sNet = nets.includes(stepNet) ? stepNet : railNets[0] ?? nets[0]
  const [dist, setDist] = useState({ v: 0, f: 1000 }), [sweepRef, setSweepRef] = useState(''), sRef = swept.includes(sweepRef) ? sweepRef : swept.find(r => r.startsWith('Quelle ')) ?? swept[0]
  const sVal = netlist.elems.filter(e => e.ref === sRef && !e.meta?.aux).reduce((s, e) => s + (e.t === 'G' ? e.lim : valueOf(e) ?? 0), 0), sEl = netlist.elems.find(e => e.ref === sRef && !e.meta?.aux), sUnit = sEl?.t === 'R' ? 'Ω' : sEl?.t === 'C' ? 'F' : sEl?.t === 'L' ? 'H' : sEl?.t === 'I' || sEl?.t === 'G' ? 'A' : 'V'
  const [span, setSpan] = useState<{ ref: string; from: number; to: number } | null>(null), sp = span?.ref === sRef ? span : { ref: sRef, from: sUnit === 'V' ? 0 : sVal / 2, to: sVal * (sUnit === 'V' ? 1.5 : 2) }
  const [acSrc, setAcSrc] = useState(''), [acTo, setAcTo] = useState(1e6), aSrc = sources.includes(acSrc) ? acSrc : sources[0]
  const [runs, setRuns] = useState(500), [seed, setSeed] = useState(1), [band, setBand] = useState(5), [metric, setMetric] = useState<Metric>('mean')
  const needsTime = study === 'streu' || study === 'fehler', [dyn, setDyn] = useState(false)
  const inputs = JSON.stringify(study === 'start' ? [ramp, tEnd] : study === 'sprung' ? [sNet, stepA] : study === 'zeit' ? [time, zero, dist, list] : study === 'kenn' ? [sp, target] : study === 'freq' ? [aSrc, acTo, target] : [target, dyn && [metric, time, zero], study === 'streu' ? [runs, seed] : band])
  const net = useMemo(() => JSON.stringify(netlist), [netlist]), sig = net + inputs, cur = res[study], stale = !!cur && cur.sig !== sig
  const spec: Spec = dyn ? { probe: target, metric, tstop: time, ...(zero ? { opts: { uic: true } } : {}) } : { probe: target, metric: 'dc', tstop: 0 }

  /** Ohne Netz, Quelle oder Bauteil gibt es nichts zu rechnen */
  const lacks = !nets.length ? 'Die Schaltung hat kein Netz, an dem sich messen ließe.' : study === 'kenn' && !sRef ? 'Es gibt keinen Wert, der sich durchfahren ließe.' : study === 'freq' && !aSrc ? 'Es ist keine Einspeisung eingetragen, von der ein Signal kommen könnte (Bereich Versorgung).' : ''
  const latest = useRef({ net, study, sig }); latest.current = { net, study, sig }
  const go = (again?: { tstop: number; t0: number }) => {
    if (lacks) return
    const t0 = again?.t0 ?? performance.now(), put = (o: Partial<Out>) => { took.current[study] = performance.now() - t0; setRes(r => ({ ...r, [study]: { sig, ...o } })) }
    if (study === 'start') job.run<StartupResult>({ kind: 'startup', netlist, opts: { ramp, ...(tEnd > 0 ? { tstop: tEnd } : {}) } }, study, start => put({ start }))
    else if (study === 'sprung') {
      const td = 0.5e-3, nl: SimNetlist = { nodes: netlist.nodes, elems: [...netlist.elems, { t: 'I', ref: 'Lastsprung', a: netlist.nodes.indexOf(sNet), b: 0, wave: { kind: 'pulse', v1: 0, v2: stepA, td, tr: 1e-6, tf: 1e-6, pw: 1e9, per: 0 } }] }
      const up = netlist.elems.find(e => e.t === 'REG' && netlist.nodes[e.out] === sNet), more = up?.t === 'REG' && up.in ? [{ kind: 'v', net: netlist.nodes[up.in] } as Probe] : []
      job.run<TraceResult>({ kind: 'run', netlist: nl, probes: [{ kind: 'v', net: sNet }, ...more.filter(exists)], tstop: again?.tstop ?? 5e-3, zero: false }, study, run => {
        // bewegt sich die Spannung im letzten Fünftel noch, ist der Tiefpunkt nicht gefunden: länger rechnen
        const y = run.traces[0].y, end = y[y.length - 1], T = run.t[run.t.length - 1], moving = run.status === 0 && Array.prototype.some.call(y, (v: number, i: number) => run.t[i] > 0.8 * T && Math.abs(v - end) > Math.max(2e-3, 0.002 * Math.abs(end)))
        // Inzwischen andere Schaltung oder Eingaben: nicht mit den alten weiterrechnen
        const l = latest.current, old = l.net !== net || l.study === study && l.sig !== sig
        if (moving && T < 4 && !old) go({ tstop: 4 * T, t0 }); else put({ run: { ...run, step: { net: sNet, before: y[0], amps: stepA, moving } } })
      })
    } else if (study === 'zeit') {
      const elems = dist.v > 0 ? netlist.elems.map(e => e.ref === aSrc && e.t === 'V' && e.wave.kind === 'dc' ? { ...e, wave: { kind: 'sin' as const, vo: e.wave.v, va: dist.v, f: dist.f, td: 0 } } : e) : netlist.elems
      job.run<TraceResult>({ kind: 'run', netlist: { nodes: netlist.nodes, elems }, probes: list, tstop: time, zero }, study, run => put({ run }))
    } else if (study === 'kenn') job.run<SweepResult>({ kind: 'sweep', netlist, spec: { probe: target, metric: 'dc', tstop: 0 }, opts: { ref: sRef, from: sp.from, to: sp.to, steps: 61 } }, study, sweep => put({ sweep, xUnit: sUnit }))
    else if (study === 'freq') job.run<AcResult>({ kind: 'ac', netlist, opts: { source: aSrc, probe: target, from: 1, to: acTo, perDecade: 20 } }, study, ac => {
      if (!netlist.elems.some(e => e.t === 'OP')) { put({ ac }); return }
      // Der Frequenzgang steht schon; scheitern die Regelschleifen, bleibt er stehen
      put({ ac }); job.run<LoopReport>({ kind: 'loops', netlist, opts: {} }, study, loops => put({ ac, loops }), why => put({ ac, loopsErr: why }))
    })
    else if (study === 'streu') job.run<McResult>({ kind: 'mc', netlist, spec, opts: { runs, seed, values } }, study, mc => put({ mc }))
    else job.run<FaultResult>({ kind: 'faults', netlist, spec, opts: { rel: band / 100, values } }, study, fl => put({ fl }))
  }
  useEffect(() => { if (want) go() }, [want]) // eslint-disable-line react-hooks/exhaustive-deps
  // Nach einer Änderung am Prüfstand schnelle Rechnungen von selbst wiederholen; lange nur auf Knopfdruck
  useEffect(() => { if (cur && stale && !job.busy && (took.current[study] ?? 1e9) < 1200) { const t = setTimeout(() => go(), 250); return () => clearTimeout(t) } }, [sig, study]) // eslint-disable-line react-hooks/exhaustive-deps
  // auch Untersuchungen, die gerade nicht zu sehen sind: gültig, solange sich die Schaltung seither nicht geändert hat
  useEffect(() => { onCurves?.((Object.keys(TITLE) as StudyId[]).flatMap(k => { const o = res[k]; return o?.sig.startsWith(net) && !(k === study && stale) ? curvesOf(k, o) : [] })) }, [res, net, study, stale]) // eslint-disable-line react-hooks/exhaustive-deps

  const netPick = (value: string, set: (v: string) => void, label: string) => <select aria-label={label} value={value} onChange={e => set(e.target.value)}>{railNets.length > 0 && <optgroup label="Versorgung">{railNets.map(n => <option key={'r' + n} value={n}>{shortNet(n)}</option>)}</optgroup>}<optgroup label="Alle Netze">{nets.filter(n => !railNets.includes(n)).map(n => <option key={n} value={n}>{shortNet(n)}</option>)}</optgroup></select>
  const probePick = () => <select aria-label="Messgröße" value={key(target)} onChange={e => { const v = e.target.value; setOne(v.startsWith('v:') ? { kind: 'v', net: v.slice(2) } : { kind: 'i', ref: v.slice(2) }) }}>
    <optgroup label="Spannung an Netz">{nets.map(n => <option key={n} value={'v:' + n}>{shortNet(n)}</option>)}</optgroup>{study !== 'freq' && <optgroup label="Strom durch Bauteil">{parts.map(n => <option key={n} value={'i:' + n}>{n}{values[n] ? ` · ${values[n]}` : ''}</option>)}</optgroup>}</select>
  const label = (r: string) => { const m = /^(Quelle|Last) (.+)$/.exec(r); return m ? `${m[1] === 'Quelle' ? 'Einspeisung' : 'Last an'} ${shortNet(m[2])}` : r }
  const o = stale ? undefined : cur, x = cur

  return (
    <section className="wbstudy" data-help="circuit-sim">
      <div className="wbpick" role="tablist" aria-label="Untersuchung">{(Object.keys(TITLE) as StudyId[]).map(k => <button key={k} role="tab" aria-selected={study === k} className={study === k ? 'on' : ''} onClick={() => setStudy(k)} title={TITLE[k][1]}>{TITLE[k][0]}</button>)}</div>
      <p className="wbhint">{TITLE[study][1]}</p>
      <div className="wbform">
        {study === 'start' && <><Row label="Anstieg der Einspeisung"><EditNum value={ramp} unit="s" scale={1e-3} min={1e-6} max={10} onSet={setRamp} label="Anstiegszeit der Einspeisung" /></Row><Row label="Zeitbereich"><EditNum value={tEnd || undefined} unit="s" scale={1e-3} min={0} max={20} empty="auto" onSet={setTEnd} label="Zeitbereich" /></Row></>}
        {study === 'sprung' && <><Row label="Versorgung">{netPick(sNet, setStepNet, 'Netz für den Lastsprung')}</Row><Row label="zusätzlicher Strom"><EditNum value={stepA} unit="A" scale={1e-3} min={1e-6} max={1000} onSet={setStepA} label="Strom des Lastsprungs" /></Row></>}
        {study === 'zeit' && <><Row label="Zeitbereich"><EditNum value={time} unit="s" scale={1e-3} min={1e-7} max={10} onSet={setTime} label="Zeitbereich" /></Row>
          <Row label="Störung auf der Einspeisung"><EditNum value={dist.v} unit="V" min={0} max={1000} width={56} onSet={v => setDist({ ...dist, v })} label="Amplitude der Störung" /><EditNum value={dist.f} unit="Hz" min={0.1} max={1e7} width={64} onSet={f => setDist({ ...dist, f })} label="Frequenz der Störung" /></Row>
          <Row label="Kanal hinzufügen"><select aria-label="Kanal hinzufügen" value="" disabled={list.length >= 8} onChange={e => { const v = e.target.value; if (v) setChans([...list, v.startsWith('v:') ? { kind: 'v', net: v.slice(2) } : { kind: 'i', ref: v.slice(2) }]) }}><option value="">{list.length >= 8 ? 'höchstens 8 Kanäle' : `${list.length} Kanäle, weiterer …`}</option><optgroup label="Spannung an Netz">{nets.map(n => <option key={n} value={'v:' + n}>{shortNet(n)}</option>)}</optgroup><optgroup label="Strom durch Bauteil">{parts.map(n => <option key={n} value={'i:' + n}>{n}</option>)}</optgroup></select></Row>
          <label className="wbf"><span>Bei 0 V beginnen</span><div><input type="checkbox" checked={zero} onChange={e => setZero(e.target.checked)} /></div></label></>}
        {study === 'kenn' && <><Row label="Durchfahren"><select aria-label="Durchfahrener Wert" value={sRef} onChange={e => setSweepRef(e.target.value)}>{swept.map(r => <option key={r} value={r}>{label(r)}{values[r] ? ` · ${values[r]}` : ''}</option>)}</select></Row>
          <Row label="von … bis"><EditNum value={sp.from} unit={sUnit} min={sUnit === 'V' ? -1000 : 0} width={64} onSet={from => setSpan({ ...sp, from })} label="Anfang" /><EditNum value={sp.to} unit={sUnit} width={64} onSet={to => setSpan({ ...sp, to })} label="Ende" /></Row><Row label="Gemessen wird">{probePick()}</Row></>}
        {study === 'freq' && <><Row label="Quelle"><select aria-label="Quelle" value={aSrc} onChange={e => setAcSrc(e.target.value)}>{sources.map(r => <option key={r} value={r}>{label(r)}</option>)}</select></Row><Row label="Gemessen wird">{probePick()}</Row><Row label="bis"><EditNum value={acTo} unit="Hz" min={100} max={1e8} width={86} onSet={setAcTo} label="Höchste Frequenz" /></Row></>}
        {needsTime && <><Row label="Gemessen wird">{probePick()}</Row>
          <label className="wbf"><span>Im Zeitverlauf auswerten</span><div><input type="checkbox" checked={dyn} onChange={e => setDyn(e.target.checked)} /></div></label>
          {dyn && <><Row label="Zeitbereich"><EditNum value={time} unit="s" scale={1e-3} min={1e-7} max={10} onSet={setTime} label="Zeitbereich" /></Row><Row label="Kennwert"><select aria-label="Kennwert" value={metric} onChange={e => setMetric(e.target.value as Metric)}>{METRICS.map(m => <option key={m} value={m}>{METRIC_TEXT[m]}</option>)}</select></Row></>}
          {study === 'streu' ? <><Row label="Läufe"><EditNum value={runs} unit="" min={10} max={5000} onSet={v => setRuns(Math.round(v))} label="Läufe" /></Row><Row label="Zufallsfolge"><EditNum value={seed} unit="" min={0} max={1e9} onSet={v => setSeed(Math.round(v))} label="Startwert der Zufallsfolge" title="Gleiche Zahl, gleiches Ergebnis" /></Row></> : <Row label="Soll um den Nennwert ±"><EditNum value={band} unit="%" min={0.1} max={100} onSet={setBand} label="Sollband" /></Row>}</>}
      </div>
      <div className="wbgo">
        <button className="primary" disabled={!!job.busy || !!lacks} title={lacks || undefined} onClick={() => go()}>{job.busy ? `Rechnet … ${job.prog ? Math.round(job.prog * 100) + ' %' : ''}` : cur ? 'Neu rechnen' : `${TITLE[study][0]} rechnen`}</button>
        {job.busy && <button onClick={job.stop}>Abbrechen</button>}
        {stale && !job.busy && <span className="chip warn">veraltet: Eingaben geändert</span>}
      </div>
      {lacks && <p className="wbhint">{lacks}</p>}
      {job.err && <div className="finding error" role="alert"><b>Kein Ergebnis</b><p>{job.err}</p></div>}
      <div className={stale ? 'wbold' : ''}>
        {x?.start && <Startup r={x.start} />}
        {x?.run && study === 'sprung' && <StepResult r={x.run} />}
        {x?.run && study === 'zeit' && <>{solved(x.run.status, x.run.notes)}<Plot canvasId="study" label="Zeitverlauf" x={x.run.t} xUnit="s" series={x.run.traces.map((t, i): Series => ({ id: key(list[i] ?? { kind: 'v', net: t.label }), label: lab(t.label), unit: t.unit, y: t.y, dash: t.unit === 'A' }))} onRemove={list.length > 1 ? id => setChans(list.filter(p => key(p) !== id)) : undefined} />
          {x.run.status === 0 && x.run.stats.some(s => Math.max(Math.abs(s.peakLo), Math.abs(s.peakHi)) > 1.1 * Math.max(Math.abs(s.min), Math.abs(s.max)) + 1e-3) && <p className="wbhint">Spitzen über den ganzen Verlauf: {x.run.stats.map(s => `${s.label} ${si(s.peakLo, s.unit)} bis ${si(s.peakHi, s.unit)}`).join(', ')}</p>}
          <How basis={x.run.basis} notes={x.run.status === 0 ? x.run.notes : x.run.notes.slice(1)} /></>}
        {x?.sweep && <><Plot canvasId="study" label="Kennlinie" x={x.sweep.points.map(p => p.x)} xUnit={sUnit} stats={false} series={[{ id: 'k', label: x.sweep.label, unit: x.sweep.unit, y: x.sweep.points.map(p => p.value) }]} marks={[{ x: x.sweep.nominal.x, text: `jetzt: ${si(x.sweep.nominal.value, x.sweep.unit, 4)}` }]} /><How basis={x.sweep.basis} notes={x.sweep.notes} /></>}
        {x?.ac && x.ac.peak.db < -200 && <div className="finding info"><b>Von dieser Quelle kommt an {target.kind === 'v' ? shortNet(target.net) : ''} nichts an</b><p>Dazwischen liegt ein Regler, der hier ideal geregelt gerechnet wird, oder es gibt keine Verbindung. Ein Netz vor dem Regler oder hinter einem Filter wählen.</p></div>}
        {x?.ac && x.ac.peak.db >= -200 && <><Plot canvasId="study" log label="Frequenzgang" x={x.ac.points.map(p => p.f)} xUnit="Hz" stats={false} series={[{ id: 'db', label: 'Verstärkung', unit: 'dB', y: x.ac.points.map(p => Math.max(-200, p.db)) }, { id: 'ph', label: 'Phase', unit: '°', y: x.ac.points.map(p => p.phase), dash: true }]} marks={x.ac.f3dB.slice(0, 1).map(f => ({ x: f, text: `−3 dB: ${si(f, 'Hz', 3)}` }))} />
          <p className="wbhint">Größte Verstärkung {fmt(x.ac.peak.db, 1)} dB bei {si(x.ac.peak.f, 'Hz')}. {x.ac.f3dB.length ? `Grenzfrequenz (−3 dB): ${x.ac.f3dB.map(f => si(f, 'Hz')).join(', ')}.` : 'Im gerechneten Bereich keine Grenzfrequenz.'} −20 dB heißt: Es kommt ein Zehntel an.</p><How basis={x.ac.basis} /></>}
        {x?.loopsErr && <div className="finding error" role="alert"><b>Regelschleifen nicht gerechnet</b><p>{x.loopsErr} Der Frequenzgang darüber gilt trotzdem.</p></div>}
        {x?.loops && x.loops.loops.length > 0 && <><h3>Regelschleifen der Operationsverstärker</h3><table className="wbt"><thead><tr><th>Verstärker</th><th>Urteil</th><th className="n">Phasenreserve</th><th className="n">Durchtritt</th></tr></thead><tbody>{x.loops.loops.map((l, i) => <tr key={i} title={l.note}><td><button className="link" onClick={() => showPart(l.ref)}>{l.ref}</button> {l.channel > 1 ? `Kanal ${l.channel}` : ''}</td><td><Mark s={l.state === 'stabil' ? 'ok' : l.state === 'knapp' ? 'warn' : l.state === 'schwingt' || l.state === 'kippt' ? 'error' : 'unknown'} title={l.note} /> {l.state}</td><td className="n">{l.pm === undefined ? 'nicht bekannt' : `${fmt(l.pm, 0)}°`}</td><td className="n">{l.fc === undefined ? 'nicht bekannt' : si(l.fc, 'Hz')}</td></tr>)}</tbody></table></>}
        {x?.mc && <Spread r={x.mc} values={values} showPart={showPart} />}
        {x?.fl && <Faults r={x.fl} values={values} showPart={showPart} />}
      </div>
      {!o && !cur && !job.busy && <p className="wbempty">Noch nicht gerechnet.</p>}
    </section>
  )
}

/** „U(/MCU/VDDA)“ → „U(VDDA)“ */
const lab = (l: string) => { const m = /^([UI])\((?:Quelle )?(.+)\)$/.exec(l); return m ? `${m[1]}(${shortNet(m[2])})` : l }
const ms = (s: number | undefined) => s === undefined ? 'nicht erreicht' : si(s, 's', 3)
export function Startup({ r }: { r: StartupResult }) {
  return <>{solved(r.status, r.notes)}
    <table className="wbt"><thead><tr><th>Versorgung</th><th className="n">Endwert</th><th className="n" title="Zeit bis 90 % des Endwerts">90 % nach</th><th className="n" title="Ab dann innerhalb ±2 %">steht nach</th><th className="n">Überschwingen</th></tr></thead><tbody>{r.rails.map(q => <tr key={q.net}><td title={q.net}>{shortNet(q.net)}</td><td className="n">{si(q.target, 'V', 4)}</td><td className="n">{ms(q.t90)}</td><td className="n">{q.settled === undefined ? 'nicht erreicht' : ms(q.settled)}</td><td className="n">{fmt(q.overshoot, 1)} %</td></tr>)}</tbody></table>
    <table className="wbt"><thead><tr><th>Einspeisung</th><th className="n">Einschaltstrom</th><th className="n">zum Zeitpunkt</th><th className="n">danach</th></tr></thead><tbody>{r.inrush.map(q => <tr key={q.source}><td>{shortNet(q.source.replace(/^Quelle /, ''))}</td><td className="n"><b>{ampText(q.peak)}</b></td><td className="n">{si(q.at, 's', 3)}</td><td className="n">{ampText(q.steady)}</td></tr>)}</tbody></table>
    <Plot canvasId="study" label="Einschaltvorgang" x={r.t} xUnit="s" series={r.traces.map((t, i) => ({ id: String(i), label: lab(t.label), unit: t.unit, y: t.y, dash: t.unit === 'A' }))} />
    <How basis={r.basis} notes={r.status === 0 ? r.notes : r.notes.slice(1)} /></>
}
function curvesOf(k: StudyId, o: Out): Curve[] {
  const t = TITLE[k][0], run = o.run, xs = o.sweep, sw = xs && /^(Quelle|Last) (.+)$/.exec(xs.ref), out: Curve[] = []
  if (o.start?.status === 0) out.push({ title: t, note: `Die Einspeisung steigt in ${si(o.start.ramp, 's', 3)} an.`, xLabel: 'Zeit', xUnit: 's', x: o.start.t, series: o.start.traces.map(q => ({ label: lab(q.label), unit: q.unit, y: q.y })), basis: o.start.basis })
  if (run?.status === 0) out.push({ title: t, ...(run.step ? { note: `An ${shortNet(run.step.net)} schalten ${ampText(run.step.amps)} zu.` } : {}), xLabel: 'Zeit', xUnit: 's', x: run.t, series: run.traces.map(q => ({ label: lab(q.label), unit: q.unit, y: q.y })), basis: run.basis })
  if (xs) out.push({ title: t, xLabel: sw ? `${sw[1] === 'Quelle' ? 'Einspeisung' : 'Last an'} ${shortNet(sw[2])}` : `Wert von ${xs.ref}`, xUnit: o.xUnit ?? '', x: xs.points.map(p => p.x), series: [{ label: lab(xs.label), unit: xs.unit, y: xs.points.map(p => p.why ? NaN : p.value) }], basis: xs.basis })
  if (o.ac && o.ac.peak.db >= -200) out.push({ title: t, note: `Von ${shortNet(o.ac.source.replace(/^Quelle /, ''))} nach ${lab(o.ac.label)}.`, xLabel: 'Frequenz', xUnit: 'Hz', log: true, x: o.ac.points.map(p => p.f), series: [{ label: 'Verstärkung', unit: 'dB', y: o.ac.points.map(p => Math.max(-200, p.db)) }, { label: 'Phase', unit: '°', y: o.ac.points.map(p => p.phase) }], basis: o.ac.basis })
  return out
}
function StepResult({ r }: { r: TraceResult & { step?: { net: string; before: number; amps: number; moving?: boolean } } }) {
  const s = r.step!, y = r.traces[0].y; let lo = Infinity, at = 0; for (let i = 0; i < y.length; i++) if (y[i] < lo) { lo = y[i]; at = r.t[i] }
  const end = y[y.length - 1], dip = s.before - lo, p = Math.abs(s.before) > 1e-9 ? 100 * dip / Math.abs(s.before) : NaN
  return <>{solved(r.status, r.notes)}{r.status === 0 && <><div className="wbstats"><div><b className={p > 5 ? 'bad' : p > 3 ? 'mid' : ''}>{si(lo, 'V', 4)}</b><span>tiefster Wert an {shortNet(s.net)}</span></div><div><b>{si(dip, 'V', 3)}</b><span>Einbruch ({fmt(p, 1)} %)</span></div><div><b>{si(end, 'V', 4)}</b><span>{s.moving ? 'am Ende, sinkt noch' : 'bleibt danach stehen'}</span></div></div>
    <p className="wbhint">{p > 5 ? 'Mehr als 5 % Einbruch: Viele Controller setzen dabei zurück. Mehr Pufferkapazität am Netz oder einen stärkeren Regler vorsehen.' : p > 3 ? 'Über 3 % Einbruch: für Logik meist zulässig, für Messschaltungen knapp.' : 'Der Einbruch bleibt klein.'} Tiefpunkt {si(Math.max(0, at - 0.5e-3), 's')} nach dem Zuschalten.</p></>}
    <Plot canvasId="study" label="Lastsprung" x={r.t} xUnit="s" series={r.traces.map((t, i) => ({ id: String(i), label: lab(t.label), unit: t.unit, y: t.y }))} marks={[{ x: 0.5e-3, text: `+${ampText(s.amps)}` }]} /><How basis={r.basis} notes={r.status === 0 ? r.notes : r.notes.slice(1)} /></>
}
function Spread({ r, values, showPart }: { r: McResult; values: Record<string, string>; showPart: (ref: string) => void }) {
  const mx = Math.max(1, ...r.hist.counts), { lo, hi } = r.hist, W = 400, H = 120, bw = W / r.hist.counts.length, nx = W * (r.nominal - lo) / (hi - lo || 1)
  return <><div className="wbstats"><div><b>{si(r.stats.p.p1, r.unit, 4)}</b><span>1 von 100 liegt darunter</span></div><div><b>{si(r.nominal, r.unit, 4)}</b><span>Nennwert</span></div><div><b>{si(r.stats.p.p99, r.unit, 4)}</b><span>1 von 100 liegt darüber</span></div></div>
    <div className="wbhist"><svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Verteilung der Ergebnisse">{r.hist.counts.map((c, i) => <rect key={i} x={i * bw + 0.5} width={bw - 1} y={H - (H - 4) * c / mx} height={(H - 4) * c / mx} />)}{nx >= 0 && nx <= W && <line x1={nx} x2={nx} y1={0} y2={H} />}</svg><div><span>{si(lo, r.unit, 4)}</span><span>Mittel {si(r.stats.mean, r.unit, 4)}, Streuung σ {si(r.stats.std, r.unit, 3)}</span><span>{si(hi, r.unit, 4)}</span></div></div>
    {r.influence.length > 0 && <table className="wbt"><thead><tr><th>Bauteil mit Einfluss</th><th className="n">Toleranz</th><th className="n">Anteil an der Streuung</th></tr></thead><tbody>{r.influence.filter((i, k) => k < 1 || i.share > 0.005).slice(0, 8).map(i => <tr key={i.ref}><td><button className="link" onClick={() => showPart(i.ref)}>{i.ref}</button> <small>{values[i.ref] ?? ''}</small></td><td className="n" title={i.why}>±{fmt(i.tol * 100, i.tol < 0.1 ? 1 : 0)} %</td><td className="n">{fmt(i.share * 100, 0)} %</td></tr>)}</tbody></table>}
    {r.failed > 0 && <div className="finding warn"><b>{r.failed} von {r.runs} Läufen nicht berechenbar</b><p>Sie fehlen in der Verteilung.</p></div>}
    <How basis={r.basis} notes={[`${r.runs - r.failed} Läufe, kleinster Wert ${si(r.stats.min, r.unit, 4)}, größter ${si(r.stats.max, r.unit, 4)}.`, ...r.assumptions]} /></>
}
function Faults({ r, values, showPart }: { r: FaultResult; values: Record<string, string>; showPart: (ref: string) => void }) {
  const [all, setAll] = useState(false), out = r.rows.filter(x => x.outside && !x.unknown), rows = all ? r.rows : r.rows.filter(x => x.outside || x.unknown)
  return <><div className="wbstats"><div><b className={out.length ? 'bad' : ''}>{out.length}</b><span>Fehler bringen den Wert aus dem Soll</span></div><div><b className={r.unknown ? 'mid' : ''}>{r.unknown}</b><span>nicht berechenbar</span></div><div><b>{r.checked - out.length - r.unknown}</b><span>bleiben im Soll</span></div></div>
    <p className="wbhint">Nennwert {si(r.nominal, r.unit, 4)}, Soll {si(r.lo, r.unit, 4)} bis {si(r.hi, r.unit, 4)}.</p>
    <table className="wbt"><thead><tr><th /><th>Bauteil</th><th>Fehler</th><th className="n">{r.label}</th></tr></thead><tbody>{rows.slice(0, 80).map((x, i) => <tr key={i} title={x.note}><td><Mark s={x.unknown ? 'unknown' : x.outside ? 'error' : 'ok'} title={x.unknown ? 'nicht berechenbar' : undefined} /></td><td><button className="link" onClick={() => showPart(x.ref)}>{x.ref}</button> <small>{values[x.ref] ?? ''}</small></td><td>{x.text}{x.unknown && x.note && <small>{x.note}</small>}</td><td className="n">{x.unknown ? 'nicht berechenbar' : <>{si(x.value, r.unit, 4)}<small>{x.delta >= 0 ? '+' : '−'}{si(Math.abs(x.delta), r.unit, 3)}</small></>}</td></tr>)}</tbody></table>
    {rows.length > 80 && <p className="wbhint">Gezeigt sind die 80 größten Abweichungen von {rows.length}.</p>}
    <button className="link" onClick={() => setAll(!all)}>{all ? 'Nur Auffälliges zeigen' : `Alle ${r.rows.length} Fälle zeigen`}</button><How basis={r.basis} /></>
}

