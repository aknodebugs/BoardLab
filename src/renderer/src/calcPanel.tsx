// Rechner: Schublade am rechten Rand mit Leiterbahnbreite, Via, Impedanz (auf dem Lagenaufbau der Platine), Abstand nach
// Spannung, E-Reihen und Spannungsteiler. Ein Ergebnis lässt sich mit einem Klick als Regel übernehmen – mit Vorschau,
// als ein Rückgängig-Schritt. Gerechnet wird in src/core/calc und src/core/stackup.ts; hier steht nur die Oberfläche.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Board } from '@core/model'
import { copperResistance, trackCalc, traceCopper, viaCalc } from '@core/calc/trace'
import { noPlaneBasis, widthNoPlane } from '@core/calc/noPlane'
import { lineZ, pairZ, widthFor, type LineGeom } from '@core/calc/impedance'
import { decadeValues, dividerNotes, dividerOut, findDivider, formatOhm, nearestE, SERIES_NAMES, type ESeries } from '@core/calc/eseries'
import { IPC2221_SPACING, mainsAdvice, mainsSpacing, peakOf, spacingAll, SPACING_COLS, type SpacingCol } from '@core/calc/clearance'
import { allowedTargets, applyCalc, drcDelta, type CalcApply, type CalcSet, type RuleTab, type RuleTarget, type TargetKind } from '@core/calc/apply'
import { dielText, layerRole, lineGeometry, setStackup, stackupChoices, stackupOf, STACKUPS, type Dielectric, type LineGeometry } from '@core/stackup'
import { parseOhms } from '@core/export/passiveValues'
import { fabOf, rulesOf, viaPlatingOf } from '@core/rules'
import { netCurrents, roundUpWidth, VIA_PLATING } from '@core/current/ampacity'
import { suggestPairs } from '@core/edit/lengths'
import { setLayerCount } from '@core/edit/layers'
import { emptyBoard } from '@core/schematic/toBoard'
import { BasisNote, OpenQuestions, type Answer } from './basisNote'
import { collectQuestions, type Question } from './basisText'
import { fmt } from './util'
import { Num } from './rulesPanel'
import { cuLabel } from './layerDialog'
import './calcPanel.css'
import { CALC_TABS as TABS, loadCalc as load, storeCalc as store, type CalcPreset, type CalcTab } from './calcTab'

function useStored<T extends object>(part: string, init: T): [T, (p: Partial<T>) => void] {
  const [v, setV] = useState<T>(() => ({ ...init, ...((load()[part] as Partial<T> | undefined) ?? {}) }))
  useEffect(() => store(part, v), [part, v])
  return [v, p => setV(o => ({ ...o, ...p }))]
}
// Eine Vorbelegung aus dem Layout gilt einmal je Reiter – nicht bei jedem Zurückwechseln auf den Reiter wieder (der Reiter
// wird dabei neu aufgebaut und überschriebe sonst die Eingaben). Ein neuer Klick im Layout bringt eine neue Vorbelegung.
const presetUsed = new WeakMap<CalcPreset, Set<string>>()
function firstUse(p: CalcPreset | null, part: string): p is CalcPreset {
  if (!p) return false
  const used = presetUsed.get(p) ?? new Set<string>()
  if (used.has(part)) return false
  presetUsed.set(p, used.add(part))
  return true
}

const mm = (v: number, d = 2) => fmt(v, d) + ' mm'
const nf = (v: number, max = 2) => v.toLocaleString('de-DE', { maximumFractionDigits: max })
const pct = (e: number, d = 1) => (e >= 0 ? '+' : '−') + fmt(Math.abs(e * 100), d) + ' %'
const um = (t: number) => nf(t * 1000, 1)
const amps = (i: number) => i >= 1e-3 ? nf(i * 1000, 2) + ' mA' : nf(i * 1e6, 1) + ' µA'
const short = (l: string) => cuLabel(l).replace('Kupfer ', '')
/** Wert zum Einfügen in den Schaltplan: 4700 → „4k7", 470 → „470", 4,7 → „4R7", 1,5 M → „1M5" */
const code = (v: number) => { const [d, u] = v >= 1e6 ? [1e6, 'M'] : v >= 1e3 ? [1e3, 'k'] : [1, 'R']; const s = String(+(v / d).toPrecision(3)); return s.includes('.') ? s.replace('.', u) : u === 'R' ? s : s + u }

interface Ctx { board: Board | null; onChange(b: Board): void; undo(): void; canUndo: boolean; preset: CalcPreset | null }

// ---------- kleine Bausteine ----------

function NumRow({ label, value, unit, onCommit, title, allowZero, allowNegative }: { label: ReactNode; value: number; unit?: string; onCommit(v: number): void; title?: string; allowZero?: boolean; allowNegative?: boolean }) {
  return <label className="field" title={title}><span>{label}</span><span className="pair"><Num value={value} allowZero={allowZero} allowNegative={allowNegative} onCommit={v => v !== undefined && onCommit(v)} />{unit && <em>{unit}</em>}</span></label>
}
function Seg<T extends string | number>({ value, options, onPick }: { value: T; options: [T, string][]; onPick(v: T): void }) {
  return <div className="seg small">{options.map(([k, l]) => <button key={String(k)} className={k === value ? 'on' : ''} aria-pressed={k === value} onClick={() => onPick(k)}>{l}</button>)}</div>
}
/** Tabellenzeile, die sich auch mit der Tastatur wählen lässt */
const rowKeys = (on: boolean, pick: () => void, title: string) => ({ className: on ? 'on' : '', tabIndex: 0, 'aria-selected': on, title: `${title} (Eingabetaste)`, onClick: pick, onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick() } } })
function Chips<T extends number | string>({ values, label, on, onPick }: { values: T[]; label(v: T): string; on?(v: T): boolean; onPick(v: T): void }) {
  return <div className="calcchips">{values.map(v => <button key={String(v)} className={on?.(v) ? 'on' : ''} aria-pressed={on ? on(v) : undefined} onClick={() => onPick(v)}>{label(v)}</button>)}</div>
}

// ---------- Als Regel übernehmen ----------

/**
 * Ziel wählen, Vorschau (was sich ändert, was man wissen muss, auf Wunsch Regelprüfung vorher/nachher), dann übernehmen –
 * ein Rückgängig-Schritt. fixed: festes Ziel ohne Auswahl (z. B. das Paar aus dem Impedanzrechner).
 */
function ApplyRule({ ctx, tab, values, only, extra = [], newName, defaultNet, fixed, note }: {
  ctx: Ctx; tab: RuleTab; values(k: TargetKind): CalcSet; only?: TargetKind[]; extra?: string[]; newName: string; defaultNet?: string
  fixed?: { target: RuleTarget | null; label: string }; note?: ReactNode
}) {
  const board = ctx.board!
  const rules = useMemo(() => rulesOf(board), [board])
  const kinds = allowedTargets(tab).filter(k => !only || only.includes(k))
  const nets = useMemo(() => board.nets.map(n => n.replace(/^\//, '')).filter((n, i) => i > 0 && n).sort((a, b) => a.localeCompare(b, 'de', { numeric: true })), [board])
  const [sel, setSel] = useState(() => defaultNet && kinds.includes('net') ? 'net' : 'new')
  const [name, setName] = useState(newName)
  const [netsText, setNetsText] = useState(ctx.preset?.nets?.join(', ') ?? '')
  const [netSel, setNetSel] = useState(defaultNet ?? '')
  // Platine, die „übernehmen" erzeugt hat: „Übernommen" und „Rückgängig" gelten nur, solange genau sie offen ist –
  // nach Strg+Z oder einer weiteren Änderung im Layout nähme „Rückgängig" sonst die falsche Änderung zurück
  const [applied, setApplied] = useState<Board | null>(null)
  const done = !!applied && applied === board
  const [delta, setDelta] = useState('')
  useEffect(() => { if (defaultNet) { setNetSel(defaultNet); if (kinds.includes('net')) setSel('net') } }, [defaultNet]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setName(newName), [newName])
  const opts: [string, string][] = [
    ...(kinds.includes('net') ? [['net', 'Netz: nur Strom eintragen'] as [string, string]] : []),
    ...(kinds.includes('class') ? rules.classes.map(c => [`class:${c.name}`, `Klasse ${c.name}`] as [string, string]) : []),
    ...(kinds.includes('new') ? [['new', 'Neue Netzklasse …'] as [string, string]] : []),
    ...(kinds.includes('base') ? [['base', 'Grundregel (alle Netze)'] as [string, string]] : [])
  ]
  const cur = opts.some(([k]) => k === sel) ? sel : opts[0]?.[0] ?? ''
  // nur Netze dieser Platine (ein gemerktes Netz aus einem anderen Projekt gilt nicht)
  const netName = nets.includes(netSel) ? netSel : ''
  const target: RuleTarget | null = fixed ? fixed.target
    : cur === 'net' ? (netName ? { kind: 'net', name: netName } : null)
      : cur === 'base' ? { kind: 'base' }
        : cur === 'new' ? (name.trim() ? { kind: 'new', name: name.trim(), nets: netsText.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean) } : null)
          : cur.startsWith('class:') ? { kind: 'class', name: cur.slice(6) } : null
  const v = target ? values(target.kind) : null
  const key = JSON.stringify([target, v])
  const res = useMemo((): { ok?: CalcApply; err?: string } | null => {
    if (!target || !v) return null
    try { return { ok: applyCalc(board, target, v) } } catch (e) { return { err: (e as Error).message } }
  }, [board, key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setApplied(null); setDelta('') }, [key])
  useEffect(() => setDelta(''), [board])
  const warnings = [...extra, ...(res?.ok?.warnings ?? [])]
  return <div className="applyrule">
    <h4>Als Regel übernehmen</h4>
    {fixed ? <div className="field"><span>Übernehmen für</span><b>{fixed.label}</b></div>
      : <label className="field"><span>Übernehmen für</span><select value={cur} onChange={e => setSel(e.target.value)}>{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
    {!fixed && cur === 'net' && <label className="field"><span>Netz</span><select value={netName} onChange={e => setNetSel(e.target.value)}><option value="">– Netz wählen –</option>{nets.map(n => <option key={n} value={n}>{n}</option>)}</select></label>}
    {!fixed && cur === 'new' && <>
      <label className="field"><span>Name</span><input value={name} onChange={e => setName(e.target.value)} /></label>
      <div className="row newnet"><input placeholder="Netze, z. B. +5V, VIN oder V*" value={netsText} onChange={e => setNetsText(e.target.value)} />{!!ctx.preset?.nets?.length && <button onClick={() => setNetsText(ctx.preset!.nets!.join(', '))} title="Netze der im Layout ausgewählten Leiterbahnen eintragen">Auswahl</button>}</div>
    </>}
    {/* neue Klasse ohne Netze: noch nichts falsch gemacht – Hinweis statt Fehlermeldung */}
    {!fixed && cur === 'new' && !netsText.trim() && !rules.classes.some(c => c.name.toUpperCase() === name.trim().toUpperCase())
      ? <div className="hint">Noch die Netze eintragen, für die die neue Klasse gelten soll – z. B. „+5V, VIN" oder ein Muster wie „V*".</div>
      : res?.err && <div className="advice err"><b>So geht es nicht</b>{res.err}</div>}
    {res?.ok && !done && <>
      <ul className="calcchanges">{res.ok.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
      {warnings.length > 0 && <div className="advice">{warnings.map((w, i) => <div key={i}>{w}</div>)}</div>}
      <div className="row">
        <button onClick={() => setDelta(drcDelta(board, res.ok!.board).text)} title="Regelprüfung mit den alten und den neuen Regeln vergleichen">Regelprüfung vorher/nachher</button>
        <button className="primary" disabled={!res.ok.changes.length} onClick={() => { ctx.onChange(res.ok!.board); setApplied(res.ok!.board) }}>als Regel übernehmen</button>
      </div>
      {delta && <div className="hint">Regelprüfung: {delta}.</div>}
    </>}
    {done && <div className="hint ok calcdone">Übernommen. <button disabled={!ctx.canUndo} onClick={() => { ctx.undo(); setApplied(null) }}>Rückgängig</button><span>Rückgängig hier oder mit Strg+Z im Layout/Schaltplan.</span></div>}
    {note && <div className="hint">{note}</div>}
  </div>
}

// ---------- 1 Leiterbahn ----------

function TrackCalc({ ctx }: { ctx: Ctx }) {
  const { board, preset } = ctx
  const [s, set] = useStored('track', { current: 1, dT: 10, cu: 0, inner: false, length: 0, ambient: 25, net: '', bare: false })
  useEffect(() => { if ((preset?.net || preset?.current) && firstUse(preset, 'track')) set({ ...(preset.net ? { net: preset.net.replace(/^\//, '') } : {}), ...(preset.current ? { current: preset.current } : {}) }) }, [preset]) // eslint-disable-line react-hooks/exhaustive-deps
  const multi = !board || board.copperLayers.length > 2
  const boardCu = (inner: boolean) => traceCopper(board, inner).t
  const t = (inner: boolean) => s.cu ? s.cu / 1000 : boardCu(inner)
  const inner = s.inner && multi
  const r = trackCalc({ current: s.current, dT: s.dT, t: t(inner), outer: !inner, length: s.length || undefined, ambient: s.ambient })
  const other = multi ? trackCalc({ current: s.current, dT: s.dT, t: t(!inner), outer: inner }) : null
  // Außenlage ohne Kupferfläche auf der Gegenseite: Die Formel der IPC-2221 wäre dort zu günstig
  const bareW = widthNoPlane(s.current, t(false), s.dT), hot = r.rise2152 !== undefined && r.rise2152 > 1.2 * s.dT, bare = s.bare && !inner
  const width = bare ? Math.max(r.width, bareW) : r.width, ruleWidth = bare ? roundUpWidth(width) : r.ruleWidth
  const ohm = s.length > 0 ? copperResistance(width * t(inner), s.length, r.tempC) : undefined
  const nc = useMemo(() => board ? netCurrents(board) : new Map<number, { current: number }>(), [board])
  const nets = board ? board.nets.map((n, i) => ({ n: n.replace(/^\//, ''), i })).filter(x => x.i > 0 && x.n).sort((a, b) => a.n.localeCompare(b.n, 'de', { numeric: true })) : []
  // gemerktes Netz nur, wenn es auf dieser Platine vorkommt (die Eingaben bleiben über Projekte hinweg)
  const net = nets.some(x => x.n === s.net) ? s.net : ''
  const outerW = inner ? other!.ruleWidth : ruleWidth, innerW = inner ? r.ruleWidth : other?.ruleWidth
  const extra = [
    ...(s.dT !== 10 ? [`„Strom je Leiterbahn" und die Bestellampel rechnen mit +10 °C – bei +${s.dT} °C gerechnete Breiten gelten dort als zu schmal.`] : []),
    ...(board && board.copperLayers.length > 2 && !inner && innerW ? [`Die Klasse kennt eine Breite für alle Lagen – Bahnen innen brauchen ${mm(innerW)}.`] : [])
  ]
  return <>
    {board && nets.length > 0 && <label className="field"><span>Netz</span><select value={net} onChange={e => { const x = nets.find(k => k.n === e.target.value); set({ net: e.target.value, ...(x && nc.get(x.i) ? { current: nc.get(x.i)!.current } : {}) }) }}><option value="">– frei rechnen –</option>{nets.map(x => <option key={x.i} value={x.n}>{x.n}{nc.get(x.i) ? ` (${nf(nc.get(x.i)!.current)} A)` : ''}</option>)}</select></label>}
    <NumRow label="Strom" value={s.current} unit="A" onCommit={v => set({ current: v })} title="Dauerstrom durch die Bahn" />
    <label className="field" title="Um wie viel sich die Bahn gegenüber der Platine erwärmen darf. +10 °C ist der übliche, vorsichtige Wert."><span>Erwärmung bis</span><select value={s.dT} onChange={e => set({ dT: +e.target.value })}>{[10, 20, 30].map(k => <option key={k} value={k}>+{k} °C</option>)}</select></label>
    <label className="field"><span>Kupfer</span><select value={s.cu} onChange={e => set({ cu: +e.target.value })}>
      <option value={0}>{board ? `wie Platine (${um(boardCu(inner))} µm)` : `üblich (${um(boardCu(inner))} µm)`}</option>
      <option value={17.5}>17,5 µm (½ oz)</option><option value={35}>35 µm (1 oz)</option><option value={70}>70 µm (2 oz)</option><option value={15.2}>15,2 µm (JLC innen)</option>
    </select></label>
    {!inner && <label className="check line" title="Eine Kupferfläche auf der Nachbar- oder Gegenseite verteilt die Wärme. Ohne sie braucht dieselbe Bahn deutlich mehr Breite."><input type="checkbox" checked={s.bare} onChange={e => set({ bare: e.target.checked })} />Unter der Bahn liegt keine Kupferfläche</label>}
    {multi && <Seg value={inner ? 'in' : 'out'} options={[['out', 'außen'], ['in', 'innen']]} onPick={k => set({ inner: k === 'in' })} />}
    <div className="two">
      <NumRow label="Länge (optional)" value={s.length} unit="mm" allowZero onCommit={v => set({ length: v })} title="Für Widerstand, Spannungsabfall und Verlust; 0 = ohne" />
      <NumRow label="Umgebung" value={s.ambient} unit="°C" allowZero allowNegative onCommit={v => set({ ambient: v })} />
    </div>
    <div className="calcres">
      <div className="big">{mm(ruleWidth)}<small>{inner ? 'innen' : bare ? 'außen, ohne Fläche darunter' : 'außen'} · gerechnet {mm(width, 3)}, auf 0,05 mm aufgerundet</small></div>
      {ohm !== undefined && <dl className="calcvals"><div><dt>Widerstand</dt><dd>{nf(ohm * 1000, 1)} mΩ</dd></div><div><dt>Spannungsabfall</dt><dd>{nf(ohm * s.current * 1000, 1)} mV</dd></div><div><dt>Verlust</dt><dd>{nf(ohm * s.current ** 2 * 1000, 1)} mW</dd></div></dl>}
      {ohm !== undefined && <div className="hint">bei {nf(s.length, 1)} mm Länge, {mm(width, 3)} Breite und {nf(r.tempC, 0)} °C Kupfertemperatur</div>}
      {board && board.copperLayers.length > 2 && <div className="hint">außen {mm(outerW)} · innen {mm(innerW!)}</div>}
    </div>
    {!bare && hot && <div className="advice"><b>Gilt nur mit einer Kupferfläche darunter</b>Ohne Fläche wird diese Bahn rund {fmt(r.rise2152!, 0)} K wärmer als die Umgebung statt {s.dT} K (Messungen der IPC-2152). Dann {mm(roundUpWidth(bareW))} Breite nehmen – oben ankreuzen.</div>}
    <BasisNote hideValue label="Genauigkeit" value={width} unit="mm" digits={2} basis={bare ? noPlaneBasis(r.basis) : r.basis} />
    <div className="hint">Dauerstrom, eine einzelne Bahn {bare ? 'ohne Kupferfläche darunter (IPC-2152)' : inner ? 'auf einer Innenlage (IPC-2221)' : 'über einer Kupferfläche (IPC-2221)'}. Was die Bahn auf dieser Platine wirklich erreicht, rechnet „Strom & Wärme".</div>
    {board && <ApplyRule ctx={ctx} tab="track" newName="Versorgung" defaultNet={net || undefined} extra={extra}
      values={k => k === 'net' ? { current: s.current } : { trackWidth: ruleWidth, current: s.current }}
      note={<>Vorhandene Bahnen bleiben, wie sie sind – zu schmale zeigt „Strom je Leiterbahn" im Layout und verbreitert sie dort. Die Breite der Klasse gilt beim Verlegen für Netze, die noch keine Bahn haben.</>} />}
  </>
}

// ---------- 2 Via ----------

function ViaCalc({ ctx }: { ctx: Ctx }) {
  const { board } = ctx
  const rules = board ? rulesOf(board) : null, fab = board && rules ? fabOf(rules, board) : null
  // wall 0 = Hülsendicke der Platine (eigene Regel, sonst Mittelwert des Fertigers)
  const [s, set] = useStored('via', { drill: 0, wall: 0, length: 0, dT: 10, current: 0, dia: 0 })
  const drill = s.drill || rules?.viaDrill || 0.3
  const length = s.length || board?.thickness || 1.6
  const minDia = +(drill + 2 * (fab?.viaRing ?? 0.05)).toFixed(3)
  const dia = Math.max(s.dia || +(drill + 0.3).toFixed(2), minDia)
  const own = board && rules ? viaPlatingOf(board, rules) : { mm: VIA_PLATING, source: 'Mittelwert von JLCPCB' }, wall = s.wall || +(own.mm * 1000).toFixed(1)
  const r = viaCalc({ drill, plating: wall / 1000, length, dT: s.dT, current: s.current || undefined })
  return <>
    <div className="two">
      <NumRow label="Bohrung" value={drill} unit="mm" onCommit={v => set({ drill: v })} />
      <NumRow label="Hülse" value={wall} unit="µm" onCommit={v => set({ wall: Math.abs(v - own.mm * 1000) < 0.05 ? 0 : v })} title={`Kupferdicke in der Bohrung. Diese Platine: ${nf(own.mm * 1000, 1)} µm (${own.source})`} />
      <NumRow label="Länge" value={length} unit="mm" onCommit={v => set({ length: v })} title="Länge der Hülse = Platinendicke" />
      <NumRow label="Strom (optional)" value={s.current} unit="A" allowZero onCommit={v => set({ current: v })} />
    </div>
    <label className="field"><span>Erwärmung bis</span><select value={s.dT} onChange={e => set({ dT: +e.target.value })}>{[10, 20, 30].map(k => <option key={k} value={k}>+{k} °C</option>)}</select></label>
    <div className="calcres">
      <div className="big">trägt {nf(r.capacity)} A<small>{nf(r.resistance * 1000, 2)} mΩ{r.count ? ` · für ${nf(s.current)} A: ${r.count} Via${r.count === 1 ? '' : 's'}` : ''}</small></div>
    </div>
    <BasisNote hideValue label="Genauigkeit" value={r.capacity} unit="A" digits={2} basis={r.basis} />
    {board && <>
      <NumRow label={<>Via Ø für die Regel</>} value={dia} unit="mm" onCommit={v => set({ dia: v })} title={`Mindestens Bohrung + 2 × Restring = ${nf(minDia, 3)} mm`} />
      <ApplyRule ctx={ctx} tab="via" newName="Versorgung" values={() => ({ viaDrill: drill, viaDia: dia })}
        note="Das Via-Werkzeug im Layout nimmt die übliche Via-Größe der Platine – neue Vias für diese Klasse dort einstellen." />
    </>}
  </>
}

// ---------- 3 Impedanz ----------

function geoText(b: Board, g: LineGeometry): ReactNode {
  const what = (l: string) => { const r = layerRole(b, l); return r.what ? ` (${r.what})` : '' }
  const planned = 'planned' in g && g.planned ? ' – vorgesehene Fläche, noch nicht angelegt' : ''
  if (g.kind === 'micro') return <>Bahn außen über Fläche (Mikrostreifen) – Bezug {cuLabel(g.ref)}{what(g.ref)}, Abstand {mm(g.h, 3)}, εr {nf(g.er)}{planned}</>
  if (g.kind === 'strip') return <>Bahn innen zwischen zwei Flächen (Streifenleiter) – {short(g.refs[0])} und {short(g.refs[1])}, Abstand {mm(g.h1, 3)} / {mm(g.h2, 3)}, εr {nf(g.er)}{planned}</>
  if (g.kind === 'plane') return <>Diese Lage ist eine Fläche ({g.what}){g.planned ? ' – vorgesehene Fläche, noch nicht angelegt' : ''}.</>
  return g.why
}
/** ganze Geometrie weitergeben: Lötstopplack, Ätzprofil, Schichten und die Herkunft der Eingaben gehören zur Rechnung */
const asGeom = (g: LineGeometry): LineGeom | null => g.kind === 'micro' || g.kind === 'strip' ? g : null

function ImpedanceCalc({ ctx }: { ctx: Ctx }) {
  const { board, preset } = ctx
  const [s, set] = useStored('imp', { layers: 4, stack: '', layer: 'F.Cu', pair: false, target: 50, gap: 0, find: true, width: 0.2, cop: 0 })
  const [pending, setPending] = useState('')
  const [pairSel, setPairSel] = useState(preset?.pair ?? '')
  const [custom, setCustom] = useState<Dielectric[] | null>(null)
  useEffect(() => { if (preset?.pair && firstUse(preset, 'imp')) { setPairSel(preset.pair); set({ pair: true, target: 90, gap: 0, find: true }) } }, [preset]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPending(''); setCustom(null) }, [board])
  // ohne Platine: eine gedachte mit 2/4/6 Lagen und dem gewählten Aufbau
  const virt = useMemo(() => {
    if (board) return null
    const b0 = emptyBoard('Rechner'), b = s.layers === 2 ? b0 : setLayerCount(b0, { n: s.layers }).board
    return s.stack && STACKUPS[s.stack]?.layers === s.layers ? setStackup(b, s.stack).board : b
  }, [board, s.layers, s.stack])
  // mit Platine: gewählter, noch nicht übernommener Aufbau als Vorschau
  const preview = useMemo(() => {
    if (!board || !pending) return null
    try { return pending === 'custom' ? (custom ? setStackup(board, 'custom', custom) : null) : setStackup(board, pending) } catch { return null }
  }, [board, pending, custom])
  const b = preview?.board ?? board ?? virt!
  const st = stackupOf(b), L = b.copperLayers
  const layer = L.includes(s.layer) ? s.layer : L[0]
  // Masse auf derselben Lage neben der Bahn senkt den Wert; nur mit eingetragenem Abstand
  const beside = (x: LineGeom | null): LineGeom | null => x && s.cop > 0 ? { ...x, coplanar: s.cop } : x
  const g = lineGeometry(b, layer, st), geom = beside(asGeom(g))
  const rules = board ? rulesOf(board) : null, fab = board && rules ? fabOf(rules, board) : null
  // Paare der Platine: gespeicherte und aus den Netznamen erkannte
  const pairs = useMemo(() => board && rules ? [...(rules.diffPairs ?? []).map(p => ({ p, stored: true })), ...suggestPairs(board, rules).map(p => ({ p, stored: false }))] : [], [board, rules])
  const pairObj = pairs.find(x => x.p.name === pairSel)?.p ?? pairs[0]?.p
  const gap = s.pair ? s.gap || pairObj?.gap || Math.max(rules?.clearance ?? 0.15, 0.15) : undefined
  const found = geom && s.find ? widthFor(geom, s.target, gap) : null
  const w = s.find ? found?.w : s.width
  const res = geom && w ? (gap === undefined ? lineZ(geom, w) : pairZ(geom, w, gap)) : null
  // Breite je Signallage (DiffPair und Netzklasse kennen nur eine Breite)
  const perLayer = s.find ? L.map(l => { const gg = beside(asGeom(lineGeometry(b, l, st))); const x = gg ? widthFor(gg, s.target, gap) : null; return x ? { l, w: x.w } : null }).filter((x): x is { l: string; w: number } => !!x) : []
  const spread = perLayer.length > 1 && Math.max(...perLayer.map(x => x.w)) - Math.min(...perLayer.map(x => x.w)) > 0.01
  const ruleW = w ? +w.toFixed(2) : 0
  const choices = stackupChoices(L.length)
  const selValue = pending || st.id
  const own = board ? stackupOf(board) : st
  const stackSel = useRef<HTMLSelectElement>(null)
  // Fragen nur zur Platine: ohne Platine ist der Aufbau oben frei gewählt. Beantwortet wird im Feld „Lagenaufbau" ganz oben.
  const asks = board && res && !pending ? collectQuestions([res.basis]) : []
  const answer = (q: Question): Answer => ({ field: q.kind === 'aufbau' ? <button onClick={() => stackSel.current?.focus()}>Oben wählen</button>
    : <span className="hint">Fläche im Layout anlegen, dann rechnet der Rechner mit ihr.</span> })
  const pick = (v: string) => {
    if (v === 'custom') { setPending('custom'); setCustom(own.diel.map(d => ({ ...d }))); return }
    setCustom(null)
    // derselbe Aufbau: nur dann eine Vorschau, wenn er bisher bloß angenommen war (dann wird er festgelegt)
    setPending(v === own.id && (!own.assumed || !STACKUPS[v]) ? '' : v)
  }
  return <>
    {board ? <>
      <label className="field"><span>Lagenaufbau</span><select ref={stackSel} value={selValue} onChange={e => pick(e.target.value)}>
        {!choices.some(c => c.id === own.id) && own.id !== 'custom' && <option value={own.id}>{own.name}</option>}
        {choices.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        {L.length > 1 && <option value="custom">Eigene Werte …</option>}
      </select></label>
      {own.assumed && !pending && own.note && <div className="hint">{own.note}{own.id.startsWith('JLC') ? ' – beim Bestellen genau diesen Aufbau wählen oder hier einen anderen festlegen.' : ''}</div>}
    </> : <>
      <Seg value={s.layers} options={[[2, '2 Lagen'], [4, '4 Lagen'], [6, '6 Lagen']]} onPick={n => set({ layers: n, stack: '', layer: 'F.Cu' })} />
      {s.layers > 2 && <label className="field"><span>Lagenaufbau</span><select value={st.id} onChange={e => set({ stack: e.target.value })}>{stackupChoices(s.layers).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
    </>}
    <div className="stackrows">
      {pending === 'custom' && custom ? custom.map((d, i) => <div key={i} className="stackrow edit"><span>{short(L[i])} ↔ {short(L[i + 1])}</span>
        <Num value={d.h} onCommit={v => v && setCustom(custom.map((x, k) => k === i ? { ...x, h: v } : x))} /><em>mm</em>
        <Num value={d.er} onCommit={v => v && v >= 1 && setCustom(custom.map((x, k) => k === i ? { ...x, er: v } : x))} /><em>εr</em></div>)
        : st.diel.map((d, i) => <div key={i} className="stackrow">{cuLabel(L[i])} ↔ {short(L[i + 1])}: {dielText(d)}</div>)}
    </div>
    {board && pending && preview && <div className="advice"><b>Vorschau mit {pending === 'custom' ? 'eigenen Werten' : pending}</b>{preview.changes.join(' · ')}
      <div className="row"><button className="primary" onClick={() => { ctx.onChange(preview.board); setPending(''); setCustom(null) }}>Lagenaufbau übernehmen</button><button onClick={() => { setPending(''); setCustom(null) }}>Verwerfen</button></div></div>}

    <label className="field"><span>Lage</span><select value={layer} onChange={e => set({ layer: e.target.value })}>{L.map(l => <option key={l} value={l}>{cuLabel(l)}</option>)}</select></label>
    <div className="hint">{geoText(b, g)}</div>
    {'warn' in g && g.warn && <div className="advice">{g.warn}</div>}

    <Seg value={s.pair ? 'pair' : 'one'} options={[['one', 'Einzeln'], ['pair', 'Paar']]} onPick={k => set({ pair: k === 'pair', target: k === 'pair' ? 90 : 50, gap: 0 })} />
    <Seg value={s.find ? 'find' : 'ohm'} options={[['find', 'Breite suchen'], ['ohm', 'Ω ausrechnen']]} onPick={k => set({ find: k === 'find' })} />
    {s.find ? <>
      <NumRow label="Ziel" value={s.target} unit="Ω" onCommit={v => set({ target: v })} />
      <Chips values={s.pair ? [85, 90, 100] : [50, 75]} label={v => `${v} Ω`} on={v => v === s.target} onPick={v => set({ target: v })} />
    </> : <NumRow label="Breite" value={s.width} unit="mm" onCommit={v => set({ width: v })} />}
    {s.pair && board && pairs.length > 0 && <label className="field"><span>Paar</span><select value={pairObj?.name ?? ''} onChange={e => { setPairSel(e.target.value); set({ gap: 0 }) }}>{pairs.map(x => <option key={x.p.name} value={x.p.name}>{x.p.name} ({x.p.p} / {x.p.n}){x.stored ? '' : ' – erkannt'}</option>)}</select></label>}
    {s.pair && <NumRow label="Abstand im Paar" value={gap!} unit="mm" onCommit={v => set({ gap: v })} title="Freier Spalt zwischen den beiden Bahnen" />}
    {geom && <label className="field" title="Freier Abstand zwischen der Bahn und einer Massefläche auf derselben Lage. Leer lassen, wenn dort keine liegt oder sie weiter weg ist als der dreifache Lagenabstand."><span>Masse daneben im Abstand</span><span className="pair"><Num value={s.cop || undefined} optional placeholder="ohne" onCommit={v => set({ cop: v ?? 0 })} /><em>mm</em></span></label>}

    {geom && <div className="calcres">
      {s.find && !found ? <div className="big">nicht erreichbar<small>{s.target} Ω geht mit Breiten zwischen 0,01 und 20 mm nicht</small></div>
        : res && w ? <>
          <div className="big">{s.find ? <>{mm(w, 3)}<small>Breite für {nf(res.z, 1)} Ω{s.pair ? ' differentiell' : ''}</small></> : <>{nf(res.z, 1)} Ω<small>{s.pair ? 'differentiell ' : ''}bei {mm(w, 3)} Breite</small></>}{fab && w < fab.track - 1e-9 && <span className="chip error">unter {mm(fab.track)}</span>}</div>
          <dl className="calcvals">
            {res.zCommon !== undefined && <div title="Beide Leiter parallel gegen Masse; wichtig für die Störungen, die das Paar abstrahlt"><dt>Gleichtakt</dt><dd>{nf(res.zCommon, 1)} Ω</dd></div>}
            <div title="So lange braucht das Signal für einen Millimeter"><dt>Laufzeit</dt><dd>{nf(res.delay)} ps/mm</dd></div>
            <div title="Wirksame Dielektrizitätszahl: Mittel aus Platine, Lötstopplack und Luft"><dt>εeff</dt><dd>{nf(res.eeff)}</dd></div>
          </dl>
          {perLayer.length > 1 && <div className="hint">Je Lage: {perLayer.map(x => `${short(x.l)} ${mm(x.w)}`).join(' · ')}</div>}
          {g.kind === 'micro' && g.twoLayer && s.find && <div className="advice">Auf 2 Lagen liegt die Gegenseite {mm(g.h)} tiefer – {s.target} Ω bräuchte {mm(w)} Breite. Für Impedanz 4 Lagen wählen.</div>}
        </> : null}
    </div>}
    {res && w && <BasisNote label={s.pair ? 'Wellenwiderstand des Paars' : 'Wellenwiderstand'} value={res.z} unit="Ω" digits={1} basis={res.basis} />}
    <OpenQuestions list={asks} answer={answer} />
    <div className="hint">Feldrechnung im Querschnitt{g.kind === 'micro' && g.mask ? ' mit Lötstopplack und Ätzprofil' : ''}. Der Bereich folgt aus den üblichen Fertigungstoleranzen; mit bestellter „Impedanzkontrolle" hält JLC ±10 % ein.</div>
    {board && geom && w && res && (pending ? <div className="hint">Erst den Lagenaufbau übernehmen oder verwerfen – dann lässt sich die Breite als Regel übernehmen.</div> : s.pair
      ? pairObj ? <ApplyRule ctx={ctx} tab="impedance" newName="" fixed={{ target: { kind: 'pair', name: pairObj.name }, label: `Paar ${pairObj.name} (${pairObj.p} / ${pairObj.n})` }}
        values={() => ({ pairWidth: ruleW, pairGap: gap })} extra={spread ? [`Ein Paar hat eine Breite für alle Lagen – ${perLayer.map(x => `${short(x.l)} ${mm(x.w)}`).join(', ')}. Verlegt das Paar auf einer Lage, gilt deren Wert.`] : []}
        note="Beim gemeinsamen Verlegen nimmt das Paar diese Breite und diesen Abstand. Vorhandene Bahnen bleiben." />
        : <div className="hint">Kein Differenzpaar vorhanden – im Layout unter „Längen und Paare" anlegen oder Netze passend benennen (USB_DP/USB_DM, D+/D−, …_P/…_N).</div>
      : <ApplyRule ctx={ctx} tab="impedance" only={['class', 'new']} newName={`Impedanz ${s.find ? nf(s.target, 1) : nf(res.z, 0)} Ohm`} values={() => ({ trackWidth: ruleW })}
        extra={spread ? [`Die Klasse kennt eine Breite für alle Lagen – ${perLayer.map(x => `${short(x.l)} ${mm(x.w)}`).join(', ')}.`] : []}
        note="Die Breite der Klasse gilt beim Verlegen für Netze, die noch keine Bahn haben; vorhandene Bahnen bleiben." />)}
  </>
}

// ---------- 4 Abstand ----------

function ClearanceCalc({ ctx }: { ctx: Ctx }) {
  const [s, set] = useStored('clr', { volts: 12, ac: false, col: 'B2' as SpacingCol, inner: false, basic: false })
  const peak = peakOf(Math.abs(s.volts), s.ac), all = spacingAll(peak)
  const mains = mainsAdvice(Math.abs(s.volts), s.ac), ovc = ctx.board ? rulesOf(ctx.board).mainsOvc ?? 2 : 2, iec = mainsSpacing(s.volts, s.ac, ovc)
  // Netzspannung: die Regel bekommt mindestens die Kriechstrecke, die der Hinweis darüber verlangt. Zwischen den Netzen der Klasse (L gegen N) reicht Basisisolierung
  const need = Math.max(all[s.col], iec?.creep[s.basic ? 0 : 1] ?? 0), needIn = Math.max(all[s.col], iec?.creep[0] ?? 0)
  return <>
    <NumRow label="Spannung" value={s.volts} unit="V" onCommit={v => set({ volts: v })} title="Spannung zwischen den beiden Leitern" />
    <label className="check line"><input type="checkbox" checked={s.ac} onChange={e => set({ ac: e.target.checked })} />Wechselspannung (Effektivwert){s.ac && <em className="calcdim"> · Spitze {nf(peak, 0)} V</em>}</label>
    <table className="tbl calctbl"><tbody>{SPACING_COLS.map(c => <tr key={c.col} {...rowKeys(c.col === s.col, () => set({ col: c.col }), 'Diesen Abstand als Regel vormerken')}><td>{c.label} ({c.col})</td><td>{mm(all[c.col], all[c.col] < 0.1 ? 3 : 2)}</td></tr>)}</tbody></table>
    <div className="hint">{IPC2221_SPACING.source} für {nf(peak, 0)} V Spitze. IPC-2221 ist eine Funktionsregel, keine Sicherheitsnorm.</div>
    {mains.length > 0 && <div className="advice">{mains.map((m, i) => <div key={i}>{m}</div>)}</div>}
    {ctx.board && mains.length > 0 && !iec && <div className="hint">Über 1000 V legt der Rechner keine Regel an: Der nötige Abstand steht nicht in den hinterlegten Tabellen.</div>}
    {ctx.board && (iec || !mains.length) && <>
      {iec && <>
        <Seg value={s.basic ? 'basis' : 'plus'} options={[['plus', 'verstärkt'], ['basis', 'Basisisolierung']]} onPick={k => set({ basic: k === 'basis' })} />
        <div className="hint">Regel mit {mm(need)}{all[s.col] > iec.creep[s.basic ? 0 : 1] ? ' nach der gewählten Zeile, mehr als die' : ':'} Kriechstrecke nach IEC 60664-1, Überspannungskategorie {ovc === 3 ? 'III' : 'II'} aus den Regeln der Platine. Verstärkt, wenn die andere Seite berührbar ist, z. B. über USB oder Taster.</div>
      </>}
      <label className="check line" title="Setzt auch den Abstand zwischen Netzen derselben Klasse, z. B. L gegen N"><input type="checkbox" checked={s.inner} onChange={e => set({ inner: e.target.checked })} />auch zwischen den Netzen der Klasse</label>
      <ApplyRule ctx={ctx} tab="clearance" newName={iec ? 'Netzspannung' : `${nf(s.volts, 1)} V`} values={k => ({ clearance: need, ...(s.inner && k !== 'base' ? { inner: needIn } : {}), atLeast: true })} />
    </>}
  </>
}

// ---------- 5 E-Reihen ----------

function ESeriesCalc() {
  const [s, set] = useStored('es', { text: '5000', series: 'E24' as ESeries })
  const [copied, setCopied] = useState('')
  const v = parseOhms(s.text)
  const n = v && v > 0 ? nearestE(v, s.series) : null
  const copy = (x: number) => { void navigator.clipboard?.writeText(code(x)); setCopied(code(x)); setTimeout(() => setCopied(''), 2000) }
  return <>
    <label className="field"><span>Wert</span><input value={s.text} onChange={e => set({ text: e.target.value })} placeholder="z. B. 5000, 4k7, 5,1 k" /></label>
    <Seg value={s.series} options={SERIES_NAMES.map(k => [k, k] as [ESeries, string])} onPick={series => set({ series })} />
    {n && v ? <div className="calcres">
      <div className="big">{formatOhm(n.value)}<small>nächster {s.series}-Wert ({pct(n.err)})</small></div>
      <div className="hint">darunter {formatOhm(n.below)} ({pct(n.below / v - 1)}) · darüber {formatOhm(n.above)} ({pct(n.above / v - 1)})</div>
    </div> : <div className="hint">Wert nicht lesbar – z. B. 5000, 4k7 oder 5,1 k.</div>}
    {v && v > 0 && <>
      <h4>{s.series} in dieser Dekade{copied && <em className="calcdim"> · {copied} kopiert</em>}</h4>
      <Chips values={decadeValues(v, s.series)} label={formatOhm} on={x => x === n?.value} onPick={copy} />
      <div className="hint">Klick kopiert den Wert (z. B. 4k7) für den Schaltplan.</div>
    </>}
  </>
}

// ---------- 6 Teiler ----------

function DividerCalc() {
  const [s, set] = useStored('div', { fb: false, vin: 5, vref: 0.8, vout: 3.3, series: 'E24' as ESeries, sumDiv: 20, sumFb: 100, r1: '4k7', r2: '9k1', load: '' })
  const ratio = s.fb ? s.vref / s.vout : s.vout / s.vin
  const ok = ratio > 0 && ratio < 1
  const hits = ok ? findDivider({ ratio, series: s.series, sum: (s.fb ? s.sumFb : s.sumDiv) * 1000 }) : []
  const vin = s.fb ? undefined : s.vin
  const r1 = parseOhms(s.r1), r2 = parseOhms(s.r2), rl = s.load.trim() ? parseOhms(s.load) : undefined
  const direct = r1 && r2 ? (s.fb ? { vout: s.vref * (r1 + r2) / r2, current: s.vref / r2, p1: (s.vref * r1 / r2) ** 2 / r1, p2: s.vref * s.vref / r2 } : dividerOut(vin!, r1, r2, rl)) : null
  return <>
    <Seg value={s.fb ? 'fb' : 'div'} options={[['div', 'Spannungsteiler'], ['fb', 'Regler-Rückführung']]} onPick={k => set({ fb: k === 'fb' })} />
    {s.fb ? <>
      <NumRow label="Vref" value={s.vref} unit="V" onCommit={v => set({ vref: v })} title="Referenzspannung am FB-Pin laut Datenblatt" />
      <Chips values={[0.6, 0.8, 1.0, 1.25]} label={v => `${nf(v)} V`} on={v => v === s.vref} onPick={v => set({ vref: v })} />
    </> : <NumRow label="Vin" value={s.vin} unit="V" onCommit={v => set({ vin: v })} />}
    <NumRow label="Vout Ziel" value={s.vout} unit="V" onCommit={v => set({ vout: v })} />
    <Seg value={s.series} options={SERIES_NAMES.map(k => [k, k] as [ESeries, string])} onPick={series => set({ series })} />
    <NumRow label="R1 + R2 etwa" value={s.fb ? s.sumFb : s.sumDiv} unit="kΩ" onCommit={v => set(s.fb ? { sumFb: v } : { sumDiv: v })} title="Größer = weniger Querstrom, aber empfindlicher für Störungen und Leckströme" />
    {!ok ? <div className="advice">{s.fb ? 'Vout muss größer als Vref sein.' : 'Vout muss zwischen 0 und Vin liegen.'}</div>
      : <table className="tbl calctbl"><thead><tr><th>R1 oben</th><th>R2 unten</th><th>Vout</th><th>Abw.</th><th>Strom</th></tr></thead>
        <tbody>{hits.map((h, i) => {
          const vo = s.fb ? s.vref / h.ratio : s.vin * h.ratio
          return <tr key={i} {...rowKeys(r1 === h.r1 && r2 === h.r2, () => set({ r1: code(h.r1), r2: code(h.r2) }), 'In die Prüfung unten übernehmen')}>
            <td>{formatOhm(h.r1)}</td><td>{formatOhm(h.r2)}</td><td>{nf(vo, 3)} V</td><td>{pct(vo / s.vout - 1, 2)}</td><td>{amps((s.fb ? vo : s.vin) / h.sum)}</td>
          </tr>
        })}</tbody></table>}
    {ok && dividerNotes(hits, s.fb ? s.vout : s.vin).map(t => <div key={t} className="advice">{t}</div>)}
    <div className="hint">{s.fb ? 'Vout = Vref · (1 + R1/R2); R1 vom Ausgang zum FB-Pin, R2 vom FB-Pin nach Masse.' : 'Vout = Vin · R2/(R1 + R2); R1 oben, R2 unten.'} Toleranz der Widerstände kommt dazu.</div>
    <h4>Prüfen</h4>
    <div className="two">
      <label className="field"><span>R1</span><input value={s.r1} onChange={e => set({ r1: e.target.value })} /></label>
      <label className="field"><span>R2</span><input value={s.r2} onChange={e => set({ r2: e.target.value })} /></label>
    </div>
    {!s.fb && <label className="field"><span>Last (optional)</span><input value={s.load} placeholder="z. B. 10k" onChange={e => set({ load: e.target.value })} /></label>}
    {direct ? <div className="calcres">
      <div className="big">{nf(direct.vout, 3)} V<small>{pct(direct.vout / s.vout - 1, 2)} zum Ziel</small></div>
      <div className="hint">Querstrom {amps(direct.current)} · R1 {nf(direct.p1 * 1000, 2)} mW · R2 {nf(direct.p2 * 1000, 2)} mW</div>
    </div> : <div className="hint">R1 und R2 eintragen, z. B. 4k7 und 9k1.</div>}
  </>
}

// ---------- Schublade ----------

/** Rechner als Schublade am rechten Rand. board = null: ohne Projekt (oder in der Bibliotheksvorschau) – nur rechnen. */
export function CalcPanel({ board, onChange, undo, canUndo, tab, setTab, preset, onClose }: {
  board: Board | null; onChange(b: Board): void; undo(): void; canUndo: boolean
  tab: CalcTab; setTab(t: CalcTab): void; preset: CalcPreset | null; onClose(): void
}) {
  useEffect(() => store('tab', tab), [tab])
  const ctx: Ctx = { board, onChange, undo, canUndo, preset }
  return <aside className="calcpanel" data-help="calc" onKeyDown={e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return }
    // Tasten nicht an Layout/Schaltplan durchreichen (Entf, R, W, S, L … auf einem Knopf der Schublade); Strg+Z/Y/S schon
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation()
  }}>
    <div className="calchead"><h3>Rechner</h3><button className="ghost" title="Schließen (Esc)" onClick={onClose}>✕</button></div>
    <div className="seg small calctabs">{TABS.map(([k, l]) => <button key={k} className={k === tab ? 'on' : ''} aria-pressed={k === tab} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === 'track' && <TrackCalc ctx={ctx} />}
    {tab === 'via' && <ViaCalc ctx={ctx} />}
    {tab === 'impedance' && <ImpedanceCalc ctx={ctx} />}
    {tab === 'clearance' && <ClearanceCalc ctx={ctx} />}
    {tab === 'eseries' && <ESeriesCalc />}
    {tab === 'divider' && <DividerCalc />}
    {!board && (tab === 'track' || tab === 'via' || tab === 'impedance' || tab === 'clearance') && <div className="hint">Mit einem offenen Projekt lässt sich das Ergebnis als Regel übernehmen.</div>}
  </aside>
}
