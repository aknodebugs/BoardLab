// Schritt „Strom & Wärme": Leistung je Bauteil, Umgebung, Ergebnis der Wärmerechnung. Anschlüsse und Ströme kommen aus flowPanel.tsx.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Basis } from '@core/calc/basis'
import { netCurrents, setNetCurrent } from '@core/current/ampacity'
import { cleanLoss, LOSS_FIELDS, powerAssumptions } from '@core/thermal/partPower'
import { rulesOf } from '@core/rules'
import type { PartLoad } from '@core/current/flow'
import type { Board } from '@core/model'
import { HEATSINKS, type PartLibrary, type ResolvedPart } from '@core/parts/resolve'
import { K_FR4, K_FR4_Z, type ThermalResult, type ThermalSettings } from '@core/thermal/solver'
import { ampsFromWatts, ASK_K, effectivePowers, unproven, wattsFromAmps, type AutoPower } from '@core/thermal/autoPower'
import { fmt, refSort } from './util'
import { NumField, type Pkgs } from './panelParts'
import type { Level } from './plugPanel'
import { PartCard } from './viewPanel'
import { BasisNote, OpenQuestions, copperAnswer, stackAnswer, useQuestions, type Answer } from './basisNote'
import { collectQuestions, rangeShort, type Question } from './basisText'
import { DecField, LossFields, LossInput } from './lossFields'
import { deNum } from './numText'
import { setNetVoltageTool } from '@core/design/netVolts'
import { isPartQuestion, netAsks, partQuestions, OPEN_R } from './partAsk'
import { planeTemps, runTimeText, thermalWork, tjState, type Work } from './thermalText'
import './thermalPanel.css'

const COLORS = ['#4cc2ff', '#ff7a59', '#7ee081', '#ffd166', '#c792ea', '#f78fb3']

function Compare({ before, after }: { before: ThermalResult; after: ThermalResult }) {
  const rows = after.parts.map(a => ({ a, b: before.parts.find(p => p.ref === a.ref) })).filter(r => r.b).sort((x, y) => (y.b!.steadyJunction - y.a.steadyJunction) - (x.b!.steadyJunction - x.a.steadyJunction))
  return (
    <table className="tbl">
      <thead><tr><th>Bauteil</th><th>vorher</th><th>nachher</th><th>Änderung</th><th /></tr></thead>
      <tbody>{rows.map(({ a, b }) => { const dT = a.steadyJunction - b!.steadyJunction; const s = tjState(a); return (
        <tr key={a.ref}><td><b>{a.ref}</b></td><td>{fmt(b!.steadyJunction, 0)} °C</td><td>{fmt(a.steadyJunction, 0)} °C</td>
          <td className={dT < -0.5 ? 'good' : dT > 0.5 ? 'bad' : ''}>{dT > 0 ? '+' : ''}{fmt(dT, 0)} °C</td><td><span className={`chip ${s.cls}`} title={s.why}>{s.text}</span></td></tr>) })}
        <tr><td><b>Platine max.</b></td><td>{fmt(before.steadyMax, 0)} °C</td><td>{fmt(after.steadyMax, 0)} °C</td><td className={after.steadyMax < before.steadyMax - 0.5 ? 'good' : ''}>{fmt(after.steadyMax - before.steadyMax, 0)} °C</td><td /></tr>
      </tbody>
    </table>
  )
}

function Chart({ result }: { result: ThermalResult }) {
  const top = [...result.parts].sort((a, b) => b.steadyJunction - a.steadyJunction).slice(0, 6)
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(328)
  useEffect(() => {
    if (!box.current) return
    const o = new ResizeObserver(e => setW(Math.max(200, Math.round(e[0].contentRect.width))))
    o.observe(box.current)
    return () => o.disconnect()
  }, [])
  if (!top.length) return null
  const h = 160, l = 34, r = 14, t = 8, b = 22
  const tEnd = result.times[result.times.length - 1]
  const lo = Math.floor(result.ambientEff / 5) * 5, hi = Math.ceil(Math.max(...top.map(p => Math.max(...p.junction))) / 10) * 10 + 5
  const X = (s: number) => l + (w - l - r) * s / tEnd, Y = (v: number) => t + (h - t - b) * (1 - (v - lo) / (hi - lo))
  const ticks = Array.from({ length: 5 }, (_, i) => lo + (hi - lo) * i / 4)
  return (
    <div className="chart thchart" ref={box}>
      <svg viewBox={`0 0 ${w} ${h}`} height={h}>
        {ticks.map(v => <g key={v}><line x1={l} x2={w - r} y1={Y(v)} y2={Y(v)} className="grid" /><text x={l - 5} y={Y(v) + 3} textAnchor="end">{Math.round(v)}</text></g>)}
        {[0, 0.25, 0.5, 0.75, 1].map(f => <text key={f} x={X(tEnd * f)} y={h - 5} textAnchor={f === 1 ? 'end' : f === 0 ? 'start' : 'middle'}>{tEnd * f >= 120 ? `${Math.round(tEnd * f / 60)} min` : `${Math.round(tEnd * f)} s`}</text>)}
        {top.map((p, i) => <polyline key={p.ref} fill="none" stroke={COLORS[i]} strokeWidth="1.6" points={Array.from(p.junction, (v, k) => `${X(result.times[k]).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')} />)}
      </svg>
      <div className="chartlegend">{top.map((p, i) => <span key={p.ref}><i style={{ background: COLORS[i] }} />{p.ref}</span>)}</div>
    </div>
  )
}

const POWER_HOW = { simulation: 'Simulation', berechnet: 'berechnet', typisch: 'typisch', grob: 'grob geschätzt', offen: 'offen' } as const
const POWER_CLS = { simulation: 'info', berechnet: 'info', typisch: 'info', grob: 'info', offen: 'warn' } as const

/** Angaben und Aufwand der laufenden und der gerechneten Läufe (bleiben beim Wechsel des Schritts erhalten) */
interface Run { sig: string; work: Work; at: number; ms: number; coupled: boolean }
/** Aufwand von „Strom und Wärme zusammen" gegenüber einer Wärmerechnung (gemessen an vier Platinen: 1,2 … 2,8) */
const COUPLED_WORK = 2.4
let started: Run | null = null
/** Darüber ist kein Bauteil und kein FR4 mehr ganz; die Zahl selbst sagt dann nichts */
const TOO_HOT = 500
const degC = (v: number) => v > TOO_HOT ? `über ${TOO_HOT} °C` : `${fmt(v, 0)} °C`
const runs = new WeakMap<ThermalResult, Run>()

const axisLen = (b: Board, a: 'x' | 'y') => `${fmt(a === 'x' ? b.bbox.maxX - b.bbox.minX : b.bbox.maxY - b.bbox.minY, 1)} mm`
/** Strömungsrichtung über der Platine; ohne Angabe rechnet BoardLab die lange Seite (ungünstiger) */
function FlowAxis({ board, value, onPick, forced }: { board: Board; value?: 'x' | 'y'; onPick: (a: 'x' | 'y' | undefined) => void; forced: boolean }) {
  const what = forced ? 'Die Luft strömt längs dieser Seite' : 'Diese Seite steht senkrecht, die warme Luft steigt an ihr hoch'
  return (
    <div className="seg small" role="group" aria-label={forced ? 'Richtung des Luftstroms' : 'Seite, die nach oben zeigt'}>
      <button className={value === 'x' ? 'on' : ''} aria-pressed={value === 'x'} title={`${what} (im Layout waagrecht)`} onClick={() => onPick('x')}>↔ {axisLen(board, 'x')}</button>
      <button className={value === 'y' ? 'on' : ''} aria-pressed={value === 'y'} title={`${what} (im Layout senkrecht)`} onClick={() => onPick('y')}>↕ {axisLen(board, 'y')}</button>
      <button className={value ? '' : 'on'} aria-pressed={!value} title="Nicht bekannt: gerechnet wird die lange Seite, das ist ungünstiger" onClick={() => onPick(undefined)}>?</button>
    </div>
  )
}

export function ThermalPanel({ board, pkgs, powers, setPowers, auto, settings, setSettings, result, progress, run, selected, setSelected, resolved, lib, setLib, sinks, setSinks, baseline, suggest, clearBaseline, copperHeat,
  pins, afterRun, runText, runDisabled, busy: busyIn, busyText, cancel, others, coupled, partLoads, measure, kz, asks, onChange, onView, dropped, level = 'experte', simple }: {
  board: Board; pkgs: Pkgs; powers: Record<string, number>; setPowers: (p: Record<string, number>) => void
  /** automatisch geschätzte Leistungen (core/thermal/autoPower); powers sind nur die eigenen Werte */
  auto: AutoPower[]
  settings: ThermalSettings; setSettings: (s: ThermalSettings) => void; result: ThermalResult | null; progress: number | null; run: () => void
  selected: string | null; setSelected: (r: string | null) => void
  resolved: Map<string, ResolvedPart>; lib: PartLibrary; setLib: (l: PartLibrary) => void
  sinks: Record<string, string>; setSinks: (s: Record<string, string>) => void
  baseline: ThermalResult | null; suggest: () => number; clearBaseline: () => void; copperHeat: number
  /** Schritt „Strom & Wärme": Anschlüsse über der Bauteilliste, Strom-Ergebnis unter dem Knopf, eigener Knopftext */
  pins?: ReactNode; afterRun?: ReactNode; runText?: string; runDisabled?: boolean
  /** Fortschritt der gemeinsamen Rechnung (sonst progress) und Text dazu */
  busy?: number | null; busyText?: string
  /** laufende Rechnung abbrechen; weitere Läufe neben dem Hauptknopf (nur Ströme, nur Wärme) */
  cancel?: () => void; others?: { text: string; title: string; run: () => void; disabled?: string }[]
  /** Ströme und Wärme werden zusammen gerechnet (dauert mehrere Läufe) */
  coupled?: boolean
  /** Last je Bauteil am Versorgungsnetz (core/current/flow planFlow) */
  partLoads?: Map<string, PartLoad>
  /** Messung gegen Rechnung (thermalMeasurePanel.tsx) */
  measure?: ReactNode
  /** weitere Ergebnisse mit offenen Fragen (Ströme) */
  asks?: (Basis | undefined)[]
  /** ein Ergebnis oder eine laufende Rechnung ist verfallen, weil sich die Platine geändert hat */
  dropped?: boolean
  /** Platine ändern (Antworten zu Lagenaufbau und Kupferdicke) */
  onChange: (b: Board) => void
  /** Angaben eintragen, die die Platine selbst nicht ändern (Verlustdaten, Netzströme): Ergebnisse bleiben stehen und gelten als veraltet */
  onView: (b: Board) => void
  /** Umfang der Eingabe; unterhalb von „experte" steht simple statt der Pin- und Bauteillisten */
  level?: Level; simple?: (env: ReactNode, asks: number) => ReactNode
  /** FR4 quer der Rechnung (kalibriert oder Standard) */
  kz?: { value: number; calibrated?: number }
}) {
  const busy = busyIn === undefined ? progress : busyIn
  const [noSink, setNoSink] = useState(false)
  const selF = selected ? board.footprints.find(f => f.ref === selected) : undefined
  const selR = selected ? resolved.get(selected) : undefined
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const set = (patch: Partial<ThermalSettings>) => setSettings({ ...settings, ...patch })
  const prio = (ref: string) => { const p = ref.match(/^[A-Za-z]+/)?.[0].toUpperCase() ?? ''; return ['U', 'Q', 'IC', 'T', 'D', 'L', 'R', 'LED'].indexOf(p) }
  const parts = useMemo(() => board.footprints.filter(f => f.ref && pkgs.get(f.ref)?.kind !== 'none')
    .sort((a, b) => { const pa = prio(a.ref), pb = prio(b.ref); return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb) || refSort(a.ref, b.ref) }), [board, pkgs])
  // Wirksame Leistung: eigener Wert (powers, auch 0) vor dem automatisch geschätzten
  const autoBy = useMemo(() => new Map(auto.map(a => [a.ref, a])), [auto])
  const eff = useMemo(() => effectivePowers(auto, powers), [auto, powers])
  const [unit, setUnit] = useState<Record<string, 'W' | 'A'>>({})
  const total = Object.values(eff).reduce((s, v) => s + (v > 0 ? v : 0), 0)
  const [onlyOpen, setOnlyOpen] = useState<false | 'alle' | 'R'>(false), listRef = useRef<HTMLDivElement>(null)
  const shown = parts.filter(f => (!onlyOpen || autoBy.get(f.ref)?.how === 'offen' && (onlyOpen === 'alle' || prio(f.ref) === 6)) && (all || onlyOpen || q || eff[f.ref] > 0 || f.ref in powers || prio(f.ref) >= 0 && prio(f.ref) <= 3 || f.ref === selected) && (!q || (f.ref + ' ' + f.value).toLowerCase().includes(q.toLowerCase())))
  const own = Object.keys(powers).length
  const over = auto.filter(a => a.pMax !== undefined && (eff[a.ref] ?? 0) > a.pMax)
  const setOwn = (at: string | string[], w: number | undefined) => { const n = { ...powers }; for (const ref of [at].flat()) if (w === undefined || !Number.isFinite(w) || w < 0) delete n[ref]; else n[ref] = Math.round(w * 1e6) / 1e6; setPowers(n) }
  const hot = result ? [...result.parts].sort((a, b) => b.steadyJunction - a.steadyJunction) : []
  const worst = hot[0]

  // --- gilt das Ergebnis noch? Angaben beim Start der Rechnung merken
  const typ = useMemo(() => [...resolved.values()].map(r => [r.ref, r.rb, r.ra, r.tMax]), [resolved]), sig = useMemo(() => JSON.stringify([settings, eff, sinks, board.thermalMeasure?.calib, typ]), [settings, eff, sinks, board.thermalMeasure?.calib, typ])
  const work = useMemo(() => thermalWork(board, settings), [board, settings])
  const running = busy !== null
  useEffect(() => { if (running) started ??= { sig, work, at: Date.now(), ms: 0, coupled: !!coupled }; else started = null }, [running]) // eslint-disable-line react-hooks/exhaustive-deps
  if (result && !runs.has(result)) runs.set(result, started ? { ...started, ms: Date.now() - started.at } : { sig, work, at: 0, ms: result.ms, coupled: false })
  const ran = result ? runs.get(result) : undefined, outdated = !!ran && ran.sig !== sig
  const absurd = !!result && Math.max(result.steadyMax, worst?.steadyJunction ?? 0) > TOO_HOT
  const planes = useMemo(() => result ? planeTemps(result) : [], [result])

  // --- offene Angaben: aus den Ergebnissen, dazu Bauteile, deren Leistung unbekannt ist (sie fehlen in der Summe)
  const unknown = useMemo(() => parts.filter(f => autoBy.get(f.ref)?.how === 'offen' && !(f.ref in powers)), [parts, autoBy, powers])
  const partAsks = useMemo(() => partQuestions(parts, auto, powers), [parts, auto, powers])
  const assumed = useMemo(() => powerAssumptions(eff, powers, auto), [eff, powers, auto])
  const basis = useMemo((): Basis | undefined => result?.basis && { ...result.basis, inputs: [...(result.basis.inputs ?? []), ...assumed, ...(unknown.length ? [{ name: unknown.length === 1 ? `Verlustleistung ${unknown[0].ref}` : `Verlustleistung von ${unknown.length} Bauteilen`, value: '', trust: 'fehlt' as const, source: unknown.slice(0, 40).map(f => f.ref).join(', ') + (unknown.length > 40 ? ' …' : '') }] : [])] }, [result, unknown, assumed])
  // Wärmewiderstände nur erfragen, wo sie zählen (ASK_K zwischen Platine und Sperrschicht), das Wichtigste zuerst. Die Antwort gilt für den Typ, darum je Typ nur das heißeste Teil
  const rths = useMemo(() => (result?.parts ?? []).map(p => ({ p, d: Math.abs(p.steadyJunction - p.steadyBoard) })).filter(x => x.d >= ASK_K).sort((a, b) => b.d - a.d).filter((x, i, l) => { const k = resolved.get(x.p.ref)?.key; return !k || l.findIndex(y => resolved.get(y.p.ref)?.key === k) === i }).map(x => resolved.get(x.p.ref)?.rth), [result, resolved])
  // Bauteile, deren Leistung fehlt, stehen vorn; Angaben, die nur den Bereich enger machen, hinten
  const now = useMemo((): Question[] => {
    const rest = collectQuestions([result?.basis, ...(asks ?? []), ...rths, { method: '', inputs: netAsks(auto) }]), mine = new Set(partAsks.map(q => q.id)), first = partAsks.filter(q => q.input.trust === 'fehlt')
    return [...rest.filter(q => q.kind !== 'rth' && !mine.has(q.id)), ...first, ...partAsks.filter(q => !first.includes(q)), ...rest.filter(q => q.kind === 'rth')]
  }, [result, rths, asks, partAsks, auto])
  const open = useQuestions(now, result)
  const setType = (key: string | undefined, k: 'rdsOn' | 'vf', v: number | undefined) => {
    if (!key) return
    const own = { ...lib[key] }, l = { ...lib }
    if (v === undefined) delete own[k]; else own[k] = v
    if (Object.keys(own).length) l[key] = own; else delete l[key]
    setLib(l)
  }
  const flowAxis = <FlowAxis board={board} value={settings.flowAxis} onPick={a => set({ flowAxis: a })} forced={settings.cooling === 'forced'} />
  const answer = (q: Question): Answer => {
    const ref = q.input.ref, at = ref && board.footprints.some(f => f.ref === ref) ? <button className="link" title={`${ref} auswählen und zeigen`} onClick={() => setSelected(ref)}>zeigen</button> : undefined
    if (q.kind === 'aufbau') return stackAnswer(board, onChange)
    if (q.kind === 'kupfer') return copperAnswer(board, onChange)
    if (q.kind === 'stroemung') return { wide: true, field: flowAxis, done: settings.flowAxis && `längs ${axisLen(board, settings.flowAxis)}` }
    if (isPartQuestion(q) && q.input.name === OPEN_R || q.input.name === OPEN_R) return { done: unknown.length ? undefined : 'keine Angabe mehr offen', field: <button onClick={() => { setOnlyOpen('R'); setQ(''); listRef.current?.scrollIntoView({ block: 'center' }) }}>In der Liste zeigen</button> }
    if (q.kind === 'leistung' && ref) {
      const a = autoBy.get(ref), amp = a?.amp, w = powers[ref], cur = amp && w !== undefined ? ampsFromWatts(amp, w) : undefined, part = isPartQuestion(q) ? q : undefined
      const own = cleanLoss(board.footprints.find(f => f.ref === ref)?.loss) ?? {}, key = resolved.get(ref)?.key, typeVal = (k: 'rdsOn' | 'vf') => key ? lib[key]?.[k] : undefined
      const said = [...(part?.loss ?? []).filter(k => own[k] !== undefined).map(k => `${LOSS_FIELDS[k].label} ${deNum(own[k]! * LOSS_FIELDS[k].scale)} ${LOSS_FIELDS[k].unit}`), ...(part?.type ?? []).filter(k => typeVal(k) !== undefined).map(k => k === 'rdsOn' ? `Rds(on) ${deNum(typeVal(k)!)} mΩ` : `Uf ${deNum(typeVal(k)!)} V`)]
      if (part?.volts) {
        const v = part.volts.map(n => board.netVolts?.[n]?.nom)
        return { at, wide: true, done: v.every(x => x !== undefined) ? part.volts.map((n, i) => `${n.replace(/^\//, '')} ${deNum(v[i]!)} V`).join(', ') : undefined, field: <>{part.volts.map((n, i) => <label key={n}>{n.replace(/^\//, '')}<DecField label={`Spannung an ${n.replace(/^\//, '')}`} unit="V" value={v[i]} lo={-1000} hi={1000} title="Gilt für alle Prüfungen, wie unter Spannungen eingetragen" onCommit={x => { try { onView(setNetVoltageTool(board, { net: n, ...(x === undefined ? {} : { volts: x }) }).board) } catch { /* unbrauchbarer Wert: Feld bleibt */ } }} /></label>)}</> }
      }
      const wanted = (part?.loss.length ?? 0) + (part?.type.length ?? 0), refs = part?.refs ?? [ref]
      return { at, wide: wanted > 1 || part?.loss.includes('dcr') || wanted > 0 && !!part?.watts || !!amp && (!part || part.watts), done: w !== undefined ? `${fmt(w, 3)} W${cur !== undefined && Number.isFinite(cur) ? ` (${fmt(cur, 3)} A)` : ''}` : wanted > 0 && said.length === wanted && !(part?.watts && a?.how === 'offen') ? `${said.join(', ')}${part!.refs.length > 1 ? `, für ${part!.refs.length} Bauteile` : ''}` : undefined, field: <>
        {part?.type.map(k => <label key={k}>{k === 'rdsOn' ? 'Rds(on)' : 'Uf'}<DecField label={`${k === 'rdsOn' ? 'Rds(on)' : 'Flussspannung'} ${ref}`} unit={k === 'rdsOn' ? 'mΩ' : 'V'} value={typeVal(k)} lo={k === 'rdsOn' ? 0.01 : 0.05} hi={k === 'rdsOn' ? 1e6 : 100} title="Gilt für alle Bauteile dieses Typs" onCommit={v => setType(key, k, v)} /></label>)}
        {part?.loss.map(k => <label key={k}>{LOSS_FIELDS[k].label}<LossInput board={board} refs={part.refs} k={k} onChange={onView} /></label>)}
        {(!part || part.watts) && <>{wanted > 0 && 'oder gleich'}<DecField label={`Leistung ${ref}`} unit="W" value={w} lo={0} hi={2000} onCommit={v => setOwn(refs, v)} />
          {amp && <>oder<DecField label={`Strom ${ref}`} unit="A" value={cur !== undefined && Number.isFinite(cur) ? cur : undefined} lo={0} hi={1000} title={`umgerechnet mit ${amp.what}`} onCommit={v => setOwn(refs, v === undefined ? undefined : wattsFromAmps(amp, v))} /></>}{refs.length > 1 && 'je Stück'}</>}
      </> }
    }
    if (q.input.net) {
      const net = q.input.net.replace(/^\//, ''), rules = rulesOf(board), v = Object.entries(rules.netCurrent ?? {}).find(([k]) => k.replace(/^\//, '').toLowerCase() === net.toLowerCase())?.[1]
      const cls = [...netCurrents(board, rules)].find(([n]) => board.nets[n] === q.input.net)?.[1]
      return { done: v !== undefined ? `${deNum(v)} A für ${net}` : undefined, field: <DecField label={`Betriebsstrom ${net}`} unit="A" value={v} placeholder={cls ? deNum(cls.current) : '?'} lo={0.0001} hi={1000} title="Gilt als Vorgabe für dieses Netz, auch in der Regelprüfung" onCommit={a => onView({ ...board, rules: setNetCurrent(rules, net, a) })} /> }
    }
    const r = ref ? resolved.get(ref) : undefined
    if (q.kind === 'rth' && r?.key) {
      const k = q.input.ask?.includes('RθJC') ? 'rthJC' as const : q.input.name === 'RθJA' ? 'rthJA' as const : 'rthJB' as const, v = lib[r.key]?.[k]
      return { at, done: v !== undefined ? `${fmt(v, 1)} K/W, gilt für alle Bauteile dieses Typs` : undefined, field: <div className="num"><input type="number" min={0} step="any" aria-label={`${q.input.name} von ${ref}`} value={v ?? ''} placeholder="?" onChange={e => {
        const own = { ...lib[r.key] }, x = parseFloat(e.target.value), l = { ...lib }
        if (x > 0) own[k] = x; else delete own[k]
        if (Object.keys(own).length) l[r.key] = own; else delete l[r.key]
        setLib(l)
      }} /><em style={{ width: 'auto' }}>K/W</em></div> }
    }

    return { at, field: <span className="hint">Dafür gibt es noch kein Eingabefeld.</span> }
  }

  const envBlock = (
    <>
      <NumField label="Umgebungstemperatur" value={settings.ambient} unit="°C" onChange={v => set({ ambient: v })} />
      <div className="field"><span>Kühlung</span>
        <div className="seg">
          <button className={settings.cooling === 'natural' ? 'on' : ''} onClick={() => set({ cooling: 'natural' })}>Freie Konvektion</button>
          <button className={settings.cooling === 'forced' ? 'on' : ''} onClick={() => set({ cooling: 'forced' })}>Lüfter</button>
        </div>
      </div>
      {settings.cooling === 'forced' && <NumField label="Luftgeschwindigkeit" value={settings.airSpeed} unit="m/s" step={0.5} min={0.1} onChange={v => set({ airSpeed: v })} />}
      <div className="field"><span>Einbaulage</span>
        <div className="seg">
          <button className={settings.orientation === 'horizontal' ? 'on' : ''} onClick={() => set({ orientation: 'horizontal' })}>liegend</button>
          <button className={settings.orientation === 'vertical' ? 'on' : ''} onClick={() => set({ orientation: 'vertical' })}>stehend</button>
        </div>
      </div>
      {(settings.cooling === 'forced' || settings.orientation === 'vertical') && <div className="field thaxis" data-help="thermal"><span>{settings.cooling === 'forced' ? 'Luft strömt längs' : 'Nach oben zeigt'}</span>{flowAxis}</div>}
      <label className="check line"><input type="checkbox" checked={settings.enclosure} onChange={e => set({ enclosure: e.target.checked })} />Im geschlossenen Gehäuse</label>
      {settings.enclosure && <div className="two"><NumField label="Wandabstand" value={settings.enclosureMargin} unit="mm" onChange={v => set({ enclosureMargin: v })} /><NumField label="Innenhöhe" value={settings.enclosureHeight} unit="mm" onChange={v => set({ enclosureHeight: v })} /></div>}
      <div className="two">
        <div className="field"><span>Kupfer außen</span>
          <div className="seg">
            {[undefined, 1, 2].map(o => <button key={String(o)} className={settings.outerCopperOz === o ? 'on' : ''} onClick={() => set({ outerCopperOz: o })}>{o ? `${o * 35} µm` : 'Datei'}</button>)}
          </div>
        </div>
        <NumField label="Dauer" value={settings.duration / 60} unit="min" step={1} min={1} onChange={v => set({ duration: Math.max(10, v * 60) })} />
      </div>
      <div className="field thlam" title="Wie gut das Basismaterial die Wärme seitlich verteilt. Zählt vor allem auf Platinen mit wenig Kupfer. Leer: 0,6, übliche Laminate haben 0,45 bis 0,8 W/(m·K)."><span>Wärmeleitung des Trägers</span>
        <DecField label="Wärmeleitfähigkeit des Laminats in der Ebene" unit="W/(m·K)" value={settings.kFr4} placeholder={deNum(K_FR4)} lo={0.1} hi={3} onCommit={v => set({ kFr4: v })} /></div>
      {board.copperLayers.length > 1 && <div className="field" data-help="thermal-layers" title="Lagen getrennt: jede Kupferlage hat ihre eigene Temperatur, dazwischen FR4 und die Hülsen der Vias. 2D: Temperatur über die Dicke gleich – unter Bauteilen zu kühl, deshalb ohne Bereich."><span>Wärmemodell</span>
        <div className="seg">
          <button className={settings.model !== '2d' ? 'on' : ''} onClick={() => set({ model: undefined })}>Lagen getrennt</button>
          <button className={settings.model === '2d' ? 'on' : ''} onClick={() => set({ model: '2d' })}>2D (Dicke gleich warm)</button>
        </div>
      </div>}
    </>
  )

  /** Bereich des Bauteils, dazu Eingaben und Grenzen der ganzen Rechnung und die Herkunft seines Wärmewiderstands */
  const partBasis = (ref: string): Basis | undefined => {
    const p = result?.parts.find(x => x.ref === ref)
    return p?.basis && { ...p.basis, inputs: [...(resolved.get(ref)?.rth.inputs ?? []), ...(basis?.inputs ?? [])], limits: [...(p.basis.limits ?? []), ...(basis?.limits ?? [])] }
  }

  const envFold = <details className="env" data-help="thermal">
        <summary>Umgebung und Kühlung <small>{fmt(settings.ambient, 0)} °C · {settings.cooling === 'forced' ? `Lüfter ${fmt(settings.airSpeed, 1)} m/s` : 'freie Konvektion'}{settings.enclosure ? ' · im Gehäuse' : ''}</small></summary>
        {envBlock}
      </details>

  return (
    <>
      {level !== 'experte' && simple?.(level === 'einfach' ? <NumField label="Umgebungstemperatur" value={settings.ambient} unit="°C" onChange={v => set({ ambient: v })} /> : envFold, auto.filter(a => unproven(a) && !(a.ref in powers)).length)}
      {level === 'experte' && <>
      {pins}
      <h3 data-help="thermal">Bauteile – Leistung oder Strom <small>Σ {fmt(total, 2)} W</small></h3>
      <p className="hint"><b>geschätzt</b>: aus Schaltung oder Datenblatt vorbelegt. <b>offen</b>: unbekannt und nicht eingerechnet, Wert eintragen. Bauteil anklicken zeigt den Rechenweg.</p>
      {own > 0 && <button className="link" onClick={() => setPowers({})} title="Alle eigenen Werte löschen – es gelten wieder die geschätzten">Alle {own} eigenen Werte auf berechnet zurücksetzen</button>}
      {over.length > 0 && <p className="hint warn">Über der zulässigen Leistung des Typs: {over.map(a => `${a.ref} ${fmt(eff[a.ref], 3)} W > ${fmt(a.pMax!, 3)} W`).join(' · ')}</p>}
      <div className="thfind"><input className="search" placeholder="Bauteil suchen…" value={q} onChange={e => setQ(e.target.value)} />
        {(unknown.length > 0 || onlyOpen) && <button className={onlyOpen ? 'on' : ''} aria-pressed={!!onlyOpen} title="Nur Bauteile zeigen, deren Leistung BoardLab nicht kennt" onClick={() => setOnlyOpen(onlyOpen ? false : 'alle')}>{unknown.length} offen</button>}</div>
      <div className="list power" ref={listRef}>
        {shown.slice(0, 300).map(f => {
          const a = autoBy.get(f.ref), mine = f.ref in powers, w = eff[f.ref]
          const amps = unit[f.ref] === 'A' && a?.amp ? a.amp : undefined
          const shownVal = w === undefined ? '' : amps ? +ampsFromWatts(amps, w).toFixed(4) : +w.toFixed(4)
          const tooHot = a?.pMax !== undefined && (w ?? 0) > a.pMax
          return (
            <div key={f.ref + f.at.x} className={f.ref === selected ? 'item on' : 'item'} onClick={() => setSelected(f.ref)}
              title={[mine ? 'eigener Wert' : a ? `${POWER_HOW[a.how]} (geschätzt): ${a.note}` : '', a?.pMax !== undefined ? `Grenze ${fmt(a.pMax, 3)} W – ${a.pMaxFrom}` : ''].filter(Boolean).join('\n')}>
              <b>{f.ref}</b><span><span className="vname">{f.value}</span>{mine ? <span className="chip ok">eigen</span> : a && <span className={`chip ${POWER_CLS[a.how]}`}>{a.how === 'offen' ? 'offen' : 'geschätzt'}</span>}{tooHot && <span className="chip error" title={`Grenze ${fmt(a!.pMax!, 3)} W – ${a!.pMaxFrom}`}>über {fmt(a!.pMax!, 3)} W</span>}</span>
              <div className="num"><input type="number" min={0} step={amps ? 0.01 : 0.05} value={shownVal} placeholder={a?.how === 'offen' ? 'offen' : '0'} onClick={e => e.stopPropagation()}
                onChange={e => { const v = e.target.value === '' ? undefined : parseFloat(e.target.value); setOwn(f.ref, v === undefined ? undefined : amps ? wattsFromAmps(amps, v) : v) }} />
                {a?.amp ? <button className="link" title={`Eingabe in ${unit[f.ref] === 'A' ? 'Watt' : 'Ampere'} – umgerechnet mit ${a.amp.what}`} onClick={e => { e.stopPropagation(); setUnit({ ...unit, [f.ref]: unit[f.ref] === 'A' ? 'W' : 'A' }) }}>{amps ? 'A' : 'W'}</button> : <em>W</em>}
                {amps && w !== undefined && <small>= {fmt(w, 3)} W</small>}
                {mine && <button className="link" title="Eigenen Wert löschen – es gilt wieder der geschätzte" onClick={e => { e.stopPropagation(); setOwn(f.ref, undefined) }}>↺</button>}</div>
              {(() => { const pl = partLoads?.get(f.ref); return pl?.amps !== undefined && pl.net && pl.pads.length ? <small className="pload" title={pl.why}>→ Last {pl.amps < 1 ? `${fmt(pl.amps * 1000, 1)} mA` : `${fmt(pl.amps, 3)} A`} an {pl.net.replace(/^\//, '')}{pl.estimated ? ' (geschätzt)' : ''}</small> : null })()}
            </div>
          )
        })}
      </div>
      {!all && !q && shown.length < parts.length && <button className="link" onClick={() => setAll(true)}>Alle {parts.length} Bauteile anzeigen</button>}
      {selected && autoBy.get(selected) && (() => { const a = autoBy.get(selected)!; return <p className="hint"><b>{selected}</b> automatisch ({a.how === 'offen' ? 'offen' : `${POWER_HOW[a.how]}, geschätzt`}){a.w !== undefined ? `: ${fmt(a.w, 3)} W` : ''} – {a.note}{a.pMax !== undefined ? ` Grenze ${fmt(a.pMax, 3)} W (${a.pMaxFrom}).` : ''}{selected in powers ? ` Es gilt der eigene Wert ${fmt(powers[selected], 3)} W.` : ''}</p> })()}
      {selected && selF && selR && pkgs.get(selected)!.kind !== 'none' && (
        <PartCard board={board} f={selF} r={selR} lib={lib} setLib={setLib} sinkId={sinks[selected]}
          setSink={id => { const n = { ...sinks }; if (id) n[selected] = id; else delete n[selected]; setSinks(n) }}
          onPower={w => setPowers({ ...powers, [selected]: w })} />
      )}
      {selected && selF && selR && <LossFields key={selected} board={board} f={selF} cls={selR.data?.cls ?? selR.cls} lib={lib} onChange={onView} />}

      {envFold}

      <OpenQuestions list={open} answer={answer} />
      </>}
      {level !== 'experte' && result && <OpenQuestions list={open.filter(q => q.kind === 'rth').slice(0, 1)} answer={answer} />}

      <div className="runrow">
        <button className="primary run" title="Berechnen (Strg+Eingabe)" disabled={busy !== null || (runDisabled ?? total + copperHeat <= 0)} onClick={run}>
          {busy !== null ? busyText ?? `Simuliere… ${Math.round(busy * 100)} %` : runText ?? (total + copperHeat <= 0 ? 'Erst Verlustleistung eintragen' : 'Simulation starten')}
        </button>
        {busy !== null && cancel && <button onClick={cancel} title="Laufende Rechnung abbrechen (Esc)">Abbrechen</button>}
      </div>
      {busy !== null && <div className="progress" role="progressbar" aria-valuenow={Math.round(busy * 100)}><i style={{ width: `${busy * 100}%` }} /></div>}
      {!!others?.length && <div className="runmore">{others.map(o => <button key={o.text} className="link" title={o.disabled ?? o.title} disabled={busy !== null || !!o.disabled} onClick={o.run}>{o.text}</button>)}</div>}
      {total + copperHeat > 0 && <p className="hint">Rechenzeit: {runTimeText(coupled ? { ...work, ns: work.ns * COUPLED_WORK } : work, result && ran ? ran.ms * 1e6 / (ran.coupled ? ran.work.ns * COUPLED_WORK : ran.work.ns) : 1)}. Gerechnet wird auf diesem Rechner.</p>}
      {afterRun}
      {result && result.copperPower > 0.0005 && <p className="hint">Eingerechnet: {fmt(result.copperPower, 2)} W Stromwärme der Leiterbahnen und Flächen.</p>}

      {!result && busy === null && dropped && <p className="hint warn" role="status">Kein Ergebnis mehr: Die Platine oder die Maße aus den 3D-Modellen haben sich geändert – neu berechnen.</p>}

      {result && (
        <>
          <h2>Ergebnis <small>{result.nx}×{result.ny} Zellen · {fmt(result.ms / 1000)} s</small></h2>
          {outdated && <p className="hint warn" role="status">Veraltet: Angaben seit der Rechnung geändert – neu berechnen.</p>}
          <div className="cards thcards">
            <div className={`stat ${worst ? tjState(worst, unknown.length).cls : ''}`} title={worst ? tjState(worst, unknown.length).why : undefined}><b>{degC(worst?.steadyJunction ?? result.steadyMax)}</b><span>heißestes Bauteil{worst ? ` (${worst.ref})` : ''}</span></div>
            <div className="stat"><b>{degC(result.steadyMax)}</b><span>Platine max.</span></div>
            <div className="stat"><b>{fmt(result.totalPower, 2)} W</b><span>Verlustleistung{result.copperPower > 0.0005 ? `, davon ${fmt(result.copperPower, 2)} W Leiterbahnen` : ''}</span></div>
          </div>
          {absurd && <div className="advice err" role="alert"><b>So kann die Platine nicht betrieben werden</b>Die Rechnung ergibt über {TOO_HOT} °C{worst ? `, heißestes Bauteil ${worst.ref} mit ${fmt(worst.power, 1)} W` : ''}. Leistungen und Ströme prüfen – oft steht A statt mA oder W statt mW im Feld.</div>}
          {!absurd && worst && <BasisNote label={`${worst.ref}, heißestes Bauteil (Grenze ${fmt(worst.tMax, 0)} °C)`} value={worst.steadyJunction} unit="°C" basis={partBasis(worst.ref)} />}
          {!absurd && <BasisNote label="Platine, heißeste Stelle" value={result.steadyMax} unit="°C" basis={basis} />}
          {unknown.length > 0 && <p className="hint warn">Nicht eingerechnet, weil die Leistung unbekannt ist: {unknown.slice(0, 8).map(f => f.ref).join(', ')}{unknown.length > 8 ? ` und ${unknown.length - 8} weitere` : ''}. Diese Bauteile und ihre Nachbarn werden wärmer als hier gezeigt; auch der Bereich oben enthält sie nicht.</p>}
          {settings.enclosure && <p className="hint">Innenluft im Gehäuse: {fmt(result.ambientEff)} °C (außen {fmt(settings.ambient, 0)} °C)</p>}
          {result.model === 'lagen' && worst && (() => {
            // Thermal-Vias unter dem heißesten Bauteil: Temperatur oben gegen unten unter seinem Körper
            const d = worst.steadyBoard - worst.steadyOther
            return <div className={d > 10 && worst.viasUnder < 4 ? 'advice' : 'hint'} data-help="thermal-layers">
              <b>Thermal-Vias unter {worst.ref}</b>{' '}
              {worst.side === 'top' ? 'Oberseite' : 'Unterseite'} {fmt(worst.steadyBoard, 1)} °C, Gegenseite {fmt(worst.steadyOther, 1)} °C – Unterschied {fmt(d, 1)} K bei {worst.viasUnder} Via{worst.viasUnder === 1 ? '' : 's'} unter dem Bauteil.
              {d > 10 && worst.viasUnder < 4 ? ' Die Wärme kommt kaum durch das FR4: Vias im Pad bzw. unter dem Gehäuse (z. B. 3×3, Bohrung 0,3 mm) und eine Kupferfläche auf der Gegenseite senken die Temperatur deutlich.' : ''}
            </div>
          })()}
          <Chart result={result} />
          {planes.length > 1 && <table className="tbl thtbl thplanes" data-help="thermal-layers">
            <thead><tr><th>Ebene</th><th className="r">heißeste Stelle</th><th className="r">Mittel</th></tr></thead>
            <tbody>{planes.map(p => <tr key={p.name}><td>{p.name}</td><td className="r">{fmt(p.max, 1)} °C</td><td className="r">{fmt(p.mean, 1)} °C</td></tr>)}</tbody>
          </table>}
          <table className="tbl thtbl">
            <thead><tr><th>Bauteil</th><th className="r">W</th><th className="r" title="Kupfer der Bestückungsseite an den Pads">Platine</th><th className="r" title="mit dem Bereich, in dem der wahre Wert erwartet wird">Sperr&shy;schicht</th><th /></tr></thead>
            <tbody>{hot.map(p => { const s = tjState(p, unknown.length); return (
              <tr key={p.ref} onClick={() => setSelected(p.ref)} className={p.ref === selected ? 'on' : ''}>
                <td><b>{p.ref}</b></td><td className="r">{p.power < 0.0005 ? '< 0,001' : fmt(p.power, p.power < 0.095 ? 3 : 2)}</td><td className="r" title={result.model === 'lagen' ? `Bestückungsseite ${fmt(p.steadyBoard, 1)} °C, Gegenseite ${fmt(p.steadyOther, 1)} °C, ${p.viasUnder} Vias darunter` : undefined}>{degC(p.steadyBoard)}</td><td className="r">{degC(p.steadyJunction)}{p.steadyJunction <= TOO_HOT && <small>{rangeShort(p.basis) || 'nicht bekannt'}</small>}</td><td><span className={`chip ${s.cls}`} title={s.why}>{s.text}</span></td>
              </tr>) })}</tbody>
          </table>
          {(() => {
            const critical = hot.filter(p => ['error', 'warn'].includes(tjState(p).cls))
            if (!critical.length) return null
            const fixable = critical.filter(p => resolved.get(p.ref)?.sinkFits)
            return (
              <div className="advice">
                <b>{critical.length} {critical.length === 1 ? 'Bauteil' : 'Bauteile'} zu heiß oder grenzwertig</b>
                {critical.map(p => { const more = p.steadyJunction - (p.tMax - 20); return <div key={p.ref}>{p.ref}: {fmt(p.steadyJunction, 0)} °C bei Grenze {p.tMax} °C – {more > 0.5 ? `muss für 20 K Reserve um ${fmt(more, 0)} K kühler werden` : `${tjState(p).why}. Genauere Angaben oder mehr Kühlung bringen Sicherheit`}{sinks[p.ref] ? ' (Kühlkörper bereits gesetzt)' : ''}.</div> })}
                {fixable.length > 0 && <button className="primary wide" disabled={busy !== null} title={busy !== null ? 'Erst die laufende Rechnung abwarten' : undefined} onClick={() => setNoSink(suggest() === 0)}>Kühlkörper vorschlagen, einsetzen und neu rechnen</button>}
                {noSink && <div>Kein größerer Kühlkörper in der Auswahl – hier helfen nur Lüfter, weniger Verlustleistung oder ein anderes Bauteil.</div>}
                {critical.length > fixable.length && <div>Für {critical.filter(p => !resolved.get(p.ref)?.sinkFits).map(p => p.ref).join(', ')} passt kein Kühlkörper: mehr Kupferfläche mit Wärme-Vias, 2-oz-Kupfer oder Lüfter oben umschalten und neu berechnen.</div>}
              </div>
            )
          })()}
          {baseline && (
            <>
              <h2>Vorher / Nachher <button className="link" onClick={clearBaseline}>Vergleich schließen</button></h2>
              <Compare before={baseline} after={result} />
              <p className="hint">Eingesetzt: {Object.entries(sinks).map(([ref, id]) => `${ref}: ${HEATSINKS.find(h => h.id === id)?.name ?? id}`).join(' · ') || 'keine Kühlkörper'}. Kühlkörper lassen sich je Bauteil in der Bauteilkarte ändern oder entfernen.</p>
            </>
          )}
          <p className="hint">Stehende Bauteile kühlen über RθJA an der Luft, SMD-Bauteile über die Platine (Platine = Kupferlage der Bestückungsseite). Endzustand = eingeschwungen nach langer Laufzeit.</p>
          <p className="hint" data-help="thermal-layers">{result.model === 'lagen'
            ? <>Modell: {result.fields.map(f => f.name).join(', ')} je mit eigener Temperatur, Abstand {result.gaps.map(g => fmt(g, 2)).join(' / ')} mm. Dazwischen FR4 quer mit {kz?.calibrated ? <>{fmt(kz.value, 3)} W/(m·K) (an {kz.calibrated} Messpunkten kalibriert)</> : <>{fmt(K_FR4_Z, 1)} W/(m·K) (Richtwert)</>} und Kupferhülsen mit {fmt(result.plating * 1000, 0)} µm Wand, jede nur zwischen den Lagen, die sie verbindet. Die Wärme geht an den Pads in die Platine; Oberseite, Unterseite und Rand kühlen getrennt.{result.gridErr !== undefined ? ` Rasterfehler geschätzt ${fmt(result.gridErr, 1)} K.` : ''}</>
            : <>Modell 2D: Temperatur über die Dicke gleich – Wärme gelangt ohne Widerstand auf die Gegenseite. Unter Bauteilen ist die Platine in Wirklichkeit wärmer, deshalb gibt es hier keinen Bereich. „Lagen getrennt" rechnet jede Lage einzeln.</>}</p>
        </>
      )}
      {measure}
    </>
  )
}
