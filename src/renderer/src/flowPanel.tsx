// Schritt „Strom & Wärme": Ansicht umschalten, Anschlüsse (Quelle/Last je Pin), Ergebnis der Ströme, Auswahl am Pad
// und Hinweis unter dem Mauszeiger. Die Bauteilliste (Leistung in W oder A) und die Wärme stehen in ThermalPanel.
import { useMemo, useState } from 'react'
import type { Board } from '@core/model'
import type { PkgInfo } from '@core/packages'
import type { CurrentResult, ViaFlow } from '@core/current/solver'
import { viaCurrent } from '@core/current/ampacity'
import { setTerminal, isGroundNet, type FlowHit, type FlowPlan, type NetTerms, type TrackFlow } from '@core/current/flow'
import type { TrackHeat } from '@core/current/coupled'
import { ampsFromWatts, wattsFromAmps, type AutoPower } from '@core/thermal/autoPower'
import { netTemps, noEnd, type FlowRun, type NoEnd } from './flowRun'
import type { FlowView } from './tabs'
import { BasisNote } from './basisNote'
import { rangeShort } from './basisText'
import { fmt, refSort } from './util'
import './flowPanel.css'

export type CurMode = 'j' | 'i' | 'v'
const CONNECTOR_KINDS = new Set(['header', 'socket', 'usb', 'connector', 'terminal', 'jack', 'rj45', 'xt', 'battery'])
const CONNECTOR_REF = /^(J|P|X|CN|CON|USB|BT)\d/i
const clean = (n: string) => n.replace(/^\//, '')
const fA = (a: number) => a < 0.9995 ? `${fmt(a * 1000, 0)} mA` : `${fmt(a, 2)} A`
const fV = (v: number) => v < 0.1 ? `${fmt(v * 1000, 1)} mV` : `${fmt(v, 2)} V`
const fW = (w: number) => w < 0.1 ? `${fmt(w * 1000, 1)} mW` : `${fmt(w, 2)} W`
export const jStatus = (j: number) => j >= 200 ? { cls: 'error', text: 'sehr hoch' } : j >= 100 ? { cls: 'warn', text: 'hoch' } : j >= 40 ? { cls: 'info', text: 'erhöht' } : { cls: 'ok', text: 'unkritisch' }
/** Auslastung einer Bahn nach IPC-2221 (Strom / zulässiger Strom bei 10 K) */
const loadCls = (q: number) => q > 1 ? 'error' : q > 0.8 ? 'warn' : 'ok'

export function FlowViewBar({ view, setView, mode, setMode, layer, setLayer, layers, anim, setAnim, joule, setJoule, hasCur }: {
  view: FlowView; setView: (v: FlowView) => void; mode: CurMode; setMode: (m: CurMode) => void
  layer: string; setLayer: (l: string) => void; layers: string[]; anim: boolean; setAnim: (a: boolean) => void
  joule: boolean; setJoule: (j: boolean) => void; hasCur: boolean
}) {
  return (
    <>
      <h2 data-help="flow">Ansicht</h2>
      <div className="seg flowseg">
        <button className={view === 'strom' ? 'on' : ''} onClick={() => setView('strom')}>Ströme</button>
        <button className={view === 'waerme' ? 'on' : ''} onClick={() => setView('waerme')}>Wärme</button>
        <button className={view === 'beides' ? 'on' : ''} onClick={() => setView('beides')}>Beides</button>
      </div>
      {view !== 'waerme' && <>
        <div className="two">
          <div className="field"><span>Farbe nach</span>
            <div className="seg small">
              <button className={mode === 'j' ? 'on' : ''} title="Stromdichte in A/mm²" onClick={() => setMode('j')}>Dichte</button>
              <button className={mode === 'i' ? 'on' : ''} title="Strom je Leiterbahn in A" onClick={() => setMode('i')}>Strom</button>
              <button className={mode === 'v' ? 'on' : ''} title="Spannungsabfall gegen die Quelle" onClick={() => setMode('v')}>Abfall</button>
            </div>
          </div>
          <label className="field"><span>Lage</span>
            <select value={layer} onChange={e => setLayer(e.target.value)}>
              <option value="outer">Außenlagen (oben/unten)</option>
              {layers.map((l, i) => <option key={l} value={l}>{l} ({i === 0 ? 'oben' : i === layers.length - 1 ? 'unten' : 'innen'})</option>)}
            </select>
          </label>
        </div>
        {hasCur && <label className="check line"><input type="checkbox" checked={anim} onChange={e => setAnim(e.target.checked)} />Stromfluss animieren</label>}
      </>}
      <label className="check line" title="Joule-Wärme I²R im Kupfer (Bahnen, Flächen, Vias) aller gerechneten Netze geht in die Wärme ein"><input type="checkbox" checked={joule} onChange={e => setJoule(e.target.checked)} />Kupferwärme einrechnen</label>
    </>
  )
}

/** Steckerpins (und alle Pads mit eigener Vorgabe): Quelle mit Spannung oder Last mit Strom */
export function PinsSection({ board, pkgs, own, setOwn, plan, volts, sel, setSel }: {
  board: Board; pkgs: Map<string, PkgInfo>; own: NetTerms; setOwn: (t: NetTerms) => void
  plan: FlowPlan; volts: Map<string, number>; sel: string; setSel: (n: string) => void
}) {
  const [extra, setExtra] = useState('')
  const [all, setAll] = useState(false)
  const rows = useMemo(() => {
    const out: { ref: string; pad: string; net: string; value: string; plug: boolean }[] = []
    const seen = new Set<string>()
    const have = new Set(Object.entries(own).flatMap(([n, l]) => l.map(t => `${t.ref}\u0000${t.pad}\u0000${n}`)))
    for (const f of board.footprints) {
      if (!f.ref || f.dnp) continue
      const plug = CONNECTOR_KINDS.has(pkgs.get(f.ref)?.kind ?? '') || CONNECTOR_REF.test(f.ref)
      for (const p of f.pads) {
        if (!p.net || !p.num) continue
        const net = board.nets[p.net], key = `${f.ref}\u0000${p.num}\u0000${net}`
        if (seen.has(key) || !(plug || have.has(key) || net === extra)) continue
        seen.add(key); out.push({ ref: f.ref, pad: p.num, net, value: f.value, plug })
      }
    }
    return out.sort((a, b) => Number(b.plug) - Number(a.plug) || refSort(a.ref, b.ref) || refSort(a.pad, b.pad))
  }, [board, pkgs, own, extra])
  const termOf = (r: { ref: string; pad: string; net: string }) => own[r.net]?.find(t => t.ref === r.ref && t.pad === r.pad)
  const shown = all || rows.length <= 24 ? rows : rows.filter((r, i) => i < 24 || termOf(r) || r.net === extra)
  const nets = useMemo(() => [...new Set(board.footprints.flatMap(f => f.pads.filter(p => p.net).map(p => board.nets[p.net])))].sort((a, b) => clean(a).localeCompare(clean(b), 'de')), [board])
  const sumOf = (net: string) => (plan.terms[net] ?? []).filter(t => t.role === 'load').reduce((s, t) => s + t.current, 0)

  return (
    <>
      <h2 data-help="flow">Was fließt wo</h2>
      <p className="hint"><b>Quelle</b>: hier kommt der Strom herein. <b>Last</b>: hier fließt er ab. Oder ein Pad in der Ansicht anklicken.</p>
      <h3 data-help="current">Anschlüsse <small>{Object.values(own).reduce((s, l) => s + l.length, 0)} festgelegt</small></h3>
      <div className="list terms">
        {shown.map(r => { const t = termOf(r), v = volts.get(r.net); return (
          <div key={r.ref + '.' + r.pad + r.net} className={r.net === sel ? 'item on' : 'item'} onClick={() => setSel(r.net)}>
            <b>{r.ref}.{r.pad}</b><span title={r.value}>{clean(r.net)}</span>
            <div className="termctl" onClick={e => e.stopPropagation()}>
              <div className="seg small">
                <button className={t?.role === 'source' ? 'on' : ''} title="Quelle: Strom kommt hier herein" onClick={() => setOwn(setTerminal(own, r.net, r.ref, r.pad, t?.role === 'source' ? null : { role: 'source', volts: v }))}>Quelle</button>
                <button className={t?.role === 'load' ? 'on' : ''} title="Last: Strom fließt hier ab" onClick={() => setOwn(setTerminal(own, r.net, r.ref, r.pad, t?.role === 'load' ? null : { role: 'load', current: 1 }))}>Last</button>
              </div>
              {t?.role === 'source' && <div className="num"><input type="number" min={0} step={0.1} value={t.volts ?? ''} placeholder={v !== undefined ? fmt(v, 1) : 'V'} title="Spannung der Quelle (für die Umrechnung W → A); leer = aus der Schaltung"
                onChange={e => setOwn(setTerminal(own, r.net, r.ref, r.pad, { role: 'source', volts: e.target.value === '' ? undefined : +e.target.value }))} /><em>V</em></div>}
              {t?.role === 'load' && <div className="num"><input type="number" min={0} step={0.1} value={t.current} onChange={e => setOwn(setTerminal(own, r.net, r.ref, r.pad, { role: 'load', current: +e.target.value }))} /><em>A</em></div>}
            </div>
          </div>) })}
        {!rows.length && <p className="hint">Keine Steckverbinder erkannt – Netz unten wählen oder ein Pad in der Ansicht anklicken.</p>}
      </div>
      {shown.length < rows.length && <button className="link" onClick={() => setAll(true)}>Alle {rows.length} Pins zeigen</button>}
      <select className="wideSel" value={extra} onChange={e => { setExtra(e.target.value); if (e.target.value) setSel(e.target.value) }} title="Pads eines weiteren Netzes in die Liste holen">
        <option value="">Pads eines weiteren Netzes zeigen …</option>
        {nets.map(n => <option key={n} value={n}>{clean(n)}</option>)}
      </select>
      {Object.keys(plan.terms).length > 0 && (
        <table className="tbl nets">
          <thead><tr><th>Netz</th><th>Last Σ</th><th>Stand</th></tr></thead>
          <tbody>{Object.keys(plan.terms).sort((a, b) => clean(a).localeCompare(clean(b), 'de')).map(n => {
            const ok = plan.ready.includes(n), why = plan.open.find(o => o.net === n)?.why, parts = plan.terms[n].filter(t => t.part).length
            return <tr key={n} className={n === sel ? 'on' : ''} onClick={() => setSel(n === sel ? '' : n)} title={parts ? `davon ${parts} ${parts === 1 ? 'Bauteil-Last' : 'Bauteil-Lasten'} aus der Liste unten` : undefined}>
              <td><b>{clean(n)}</b>{isGroundNet(n, volts) ? <small> Masse</small> : null}</td><td>{fA(sumOf(n))}{parts ? <small> ({parts} Bauteil{parts === 1 ? '' : 'e'})</small> : null}</td>
              <td>{ok ? <span className="chip ok">wird gerechnet</span> : <span className="chip warn">{why}</span>}</td></tr>
          })}</tbody>
        </table>
      )}
    </>
  )
}

/** Strom je Via bzw. Durchsteck-Pad mit Belastbarkeit (Vias nach IPC-2221 bei 10 K, Hülse wie gerechnet) */
export interface ViaLoad { net: string; v: ViaFlow; cap?: number; q?: number }
export function viaLoads(results: CurrentResult[]): ViaLoad[] {
  const out: ViaLoad[] = []
  for (const r of results) for (const v of r.vias ?? []) {
    if (v.kind === 'via') { const cap = viaCurrent(v.drill, 10, r.plating); out.push({ net: r.net, v, ...(cap > 0 ? { cap, q: v.amps / cap } : {}) }) }
    else out.push({ net: r.net, v })
  }
  // Vias nach Auslastung, Durchsteck-Pads (Lot und Anschlussdraht tragen mit, keine IPC-Grenze) nach Strom dahinter
  return out.sort((a, b) => (b.q ?? -1) - (a.q ?? -1) || b.v.amps - a.v.amps)
}
const viaName = (l: ViaLoad) => l.v.kind === 'via' ? `Via ${fmt(l.v.drill, 2)} mm` : `${l.v.ref}.${l.v.pad}`

/** Ergebnis der Ströme: je Netz, das gewählte Netz im Einzelnen, die am stärksten belasteten Bahnen */
export function CurrentResults({ results, errors, tracks, sel, setSel, stale, temp, run, heat, least }: {
  /** Netze, deren Strom nur ein Mindestwert ist */ least?: Set<string>
  results: CurrentResult[]; errors: { net: string; message: string }[]; tracks: TrackFlow[]
  sel: string; setSel: (n: string) => void; stale: boolean
  /** feste Kupfertemperatur der getrennten Rechnung, °C */
  temp: number
  /** gemeinsamer Lauf mit der Wärme; heat = Temperatur je Leiterbahn (Schlüssel: Nummer der Bahn) */
  run?: FlowRun | null; heat?: Map<number, TrackHeat>
}) {
  const none = run ? noEnd(run) : undefined
  if (none) return <NoEndNote n={none} run={run!} stale={stale} setSel={setSel} />
  if (!results.length && !errors.length) return null
  // Bereich und Rechenweg: das gewählte Netz, sonst das mit dem größten Spannungsabfall
  const one = results.find(r => r.net === sel), note = one ?? [...results].sort((a, b) => b.maxDrop - a.maxDrop)[0]
  const worst = [...tracks].filter(t => !sel || t.net === sel).sort((a, b) => b.amps / b.cap10 - a.amps / a.cap10).slice(0, 6)
  const vias = viaLoads(results).filter(l => (!sel || l.net === sel) && l.v.amps > 1e-6)
  const topVia = vias.find(l => l.q !== undefined)
  const plating = results[0]?.plating
  // Kupfertemperatur nur zeigen, solange sie zu diesen Strömen gehört
  const c = run?.state === 'ok' && run.coupled.results === results ? run.coupled : undefined, temps = c && netTemps(c), hotNet = temps && [...temps][0]
  const byHeat = heat && [...tracks].filter(t => !sel || t.net === sel).map(t => heat.get(t.i)).filter((t): t is TrackHeat => !!t && t.amps > 1e-4).sort((a, b) => b.riseAmps - a.riseAmps).slice(0, 6)
  return (
    <>
      <h2 data-help="current">Ströme <small>{results.length} Netz{results.length === 1 ? '' : 'e'}{results.length ? ` · ${fmt(results.reduce((s, r) => s + r.ms, 0) / 1000)} s` : ''}</small></h2>
      {stale && <p className="hint warn">veraltet – Vorgaben seit der Rechnung geändert, neu berechnen.</p>}
      {results.length > 0 && <table className="tbl flowtbl">
        <thead><tr><th>Netz</th><th>Strom</th><th title="größter Spannungsabfall von der Quelle bis zu einer Last">ΔU max</th><th title="Wärme, die im Kupfer entsteht">Verlust</th>{temps && <th title="heißeste Stelle im Kupfer dieses Netzes, Endzustand">Kupfer</th>}<th title="Stromdichte">A/mm²</th></tr></thead>
        <tbody>{results.map(r => { const low = !!least?.has(r.net), s = low && r.maxJ < 100 ? { cls: '', text: 'Mindestwert: Nicht alle Lasten sind bekannt, es kann mehr fließen' } : jStatus(r.maxJ); return (
          <tr key={r.net} className={r.net === sel ? 'on' : ''} onClick={() => setSel(r.net === sel ? '' : r.net)}>
            <td><b>{clean(r.net)}</b></td><td title={low ? 'Nicht alle Lasten sind bekannt, es kann mehr fließen' : undefined}>{low && '≥ '}{fA(r.totalCurrent)}</td><td>{fV(r.maxDrop)}</td><td>{fW(r.power)}</td>{temps && <td title={`auf ${temps.get(r.net)?.layer ?? '?'}, davon ${fmt(temps.get(r.net)?.amps ?? NaN, 1)} K durch Strom`}>{fmt(temps.get(r.net)?.max ?? NaN, 0)} °C</td>}<td><span className={`chip ${s.cls}`} title={s.text}>{fmt(r.maxJ, 0)}</span></td>
          </tr>) })}</tbody>
      </table>}
      {note && <BasisNote help="current" label={`${clean(note.net)}, größter Spannungsabfall`} value={note.maxDrop} unit={note.maxDrop < 0.1 ? 'mV' : 'V'} digits={note.maxDrop < 0.1 ? 1 : 2} scale={note.maxDrop < 0.1 ? 1000 : 1} basis={note.basis} />}
      {c && hotNet && <BasisNote help="current" label={`Kupfer, heißeste Stelle (${clean(hotNet[0])}, ${hotNet[1].layer})`} value={hotNet[1].max} unit="°C" digits={0} basis={c.basis} />}
      {errors.map(e => <div key={e.net} className="advice"><b>{clean(e.net)} nicht gerechnet</b>{e.message}</div>)}
      {one && <>
        <h3>{clean(one.net)}: Lasten</h3>
        <table className="tbl flowtbl">
          <thead><tr><th>Last</th><th>Strom</th><th>Abfall</th><th>Widerstand</th></tr></thead>
          <tbody>{one.loads.map(l => (
            <tr key={l.ref + l.pad}><td><b>{l.ref}.{l.pad}</b></td><td>{fA(l.current)}</td>
              {l.connected ? <><td>{fmt(l.drop * 1000, 0)} mV{rangeShort(l.basis, 0, 1000) && <small title="Bereich, in dem der wahre Wert erwartet wird">{rangeShort(l.basis, 0, 1000)}</small>}</td><td>{fmt(l.resistance * 1000, 1)} mΩ</td></> : <td colSpan={2}><span className="chip error">nicht verbunden</span></td>}</tr>
          ))}</tbody>
        </table>
        {(one.sources?.length ?? 0) > 1 && <><h3>Aufteilung auf die Quellen <small>gerechnet mit gleicher Spannung an allen</small></h3>
          <table className="tbl flowtbl srctbl"><tbody>{one.sources!.map(q => <tr key={q.ref + q.pad}><td><b>{q.ref}.{q.pad}</b></td><td>{fA(q.amps)}</td><td>{fmt(q.amps / Math.max(1e-9, one.totalCurrent) * 100, 0)} %</td></tr>)}</tbody></table></>}
        {one.warnings.map((w, i) => <div key={i} className="advice"><b>Hinweis</b>{w}</div>)}
        {one.maxJ >= 40 && <div className="advice"><b>Engstelle auf {one.maxJLayer === 'F.Cu' ? 'der Oberseite' : one.maxJLayer === 'B.Cu' ? 'der Unterseite' : one.maxJLayer}</b>
          {fmt(one.maxJ, 0)} A/mm² bei x = {fmt(one.maxJAt.x)} / y = {fmt(one.maxJAt.y)} mm (im Bild markiert). Bahn verbreitern, zweite Lage parallel nutzen oder eine Kupferfläche gießen.</div>}
      </>}
      {!one && results.some(r => r.warnings.length) && <p className="hint warn">{results.filter(r => r.warnings.length).map(r => clean(r.net)).join(', ')}: Hinweise beim Anklicken des Netzes.</p>}
      {byHeat && byHeat.length > 0 && <>
        <h3>Wärmste Bahnen durch Strom{sel ? ` in ${clean(sel)}` : ''}</h3>
        <table className="tbl flowtbl heattbl">
          <thead><tr><th>Bahn</th><th>Strom</th><th title="Erwärmung auf dieser Platine gegen die Umgebung, mit Nachbarbahnen, Flächen und Bauteilen; darunter der Bereich">Platine</th><th title="Einzelne lange Bahn in ruhender Luft nach IPC-2221">Norm</th></tr></thead>
          <tbody>{byHeat.map(t => { const r = rangeShort(t.basis, 0); return (
            <tr key={t.i} onClick={() => setSel(t.net)} title={t.basis.limits?.[0]}><td>{clean(t.net)}<small>{t.layer} · {fmt(t.w, 2)} mm</small></td><td>{fA(t.amps)}</td>
              <td><b>+{fmt(t.riseBoard, 0)} K</b>{r && <small title="Bereich, in dem der wahre Wert erwartet wird">{r}</small>}</td><td>{fK(t.rise)}</td></tr>) })}</tbody>
        </table>
        <BasisNote label={`Wärmste Bahn: ${clean(byHeat[0].net)}, ${byHeat[0].layer}, Erwärmung`} value={byHeat[0].riseBoard} unit="K" digits={0} basis={byHeat[0].basis} />
      </>}
      {worst.length > 0 && <>
        <h3>Am stärksten belastete Bahnen{sel ? ` in ${clean(sel)}` : ''}</h3>
        <table className="tbl flowtbl">
          <thead><tr><th>Netz</th><th>Lage</th><th>Breite</th><th>Strom</th><th>IPC 10 K</th></tr></thead>
          <tbody>{worst.map(t => { const q = t.amps / t.cap10; return (
            <tr key={t.i} onClick={() => setSel(t.net)}><td>{clean(t.net)}</td><td>{t.layer}</td><td>{fmt(t.w, 2)} mm</td><td>{fA(t.amps)}</td><td><span className={`chip ${loadCls(q)}`}>{fmt(q * 100, 0)} %</span></td></tr>) })}</tbody>
        </table>
      </>}
      {vias.length > 0 && <>
        <h3 data-help="current-vias">Strom je Via{sel ? ` in ${clean(sel)}` : ''} <small>{vias.length} mit Strom</small></h3>
        {topVia && topVia.q! > 0.8 && <div className="advice"><b>{topVia.q! > 1 ? 'Via überlastet' : 'Via knapp'}: {clean(topVia.net)}</b>
          {viaName(topVia)} bei x = {fmt(topVia.v.at.x)} / y = {fmt(topVia.v.at.y)} mm führt {fA(topVia.v.amps)}, trägt nach IPC-2221 bei 10 K {fA(topVia.cap!)} ({fmt(topVia.q! * 100, 0)} %, im Bild markiert). Größere Bohrung, weitere Vias daneben oder den Strom auf einer Lage führen.</div>}
        <table className="tbl flowtbl">
          <thead><tr><th>Netz</th><th>Via</th><th>Strom</th><th>Verlust</th><th>IPC 10 K</th></tr></thead>
          <tbody>{vias.slice(0, 8).map((l, k) => (
            <tr key={k} onClick={() => setSel(l.net)} title={`x ${fmt(l.v.at.x)} / y ${fmt(l.v.at.y)} mm · je Lagenübergang ${l.v.steps.map(a => fA(a)).join(' / ')}`}>
              <td>{clean(l.net)}</td><td>{viaName(l)}</td><td>{fA(l.v.amps)}</td><td>{fW(l.v.power)}</td>
              <td>{l.q !== undefined ? <span className={`chip ${loadCls(l.q)}`}>{fmt(l.q * 100, 0)} %</span> : l.v.kind === 'via' ? <span className="chip" title="Für dieses Via ist keine Tragfähigkeit bekannt (keine Bohrung oder keine Kupferwand)">nicht bewertet</span> : <small title="Durchsteck-Pad: Lot und Anschlussdraht tragen mit, dafür gibt es keinen Grenzwert">Pad</small>}</td></tr>))}</tbody>
        </table>
      </>}
      <p className="hint">{c ? <>Strom und Wärme zusammen gerechnet: {c.rounds} Runden, letzte Änderung {c.change < 0.1 ? 'unter 0,1' : fmt(c.change, 1)} K. Der Widerstand des Kupfers folgt der Temperatur an jeder Stelle.</> : <>Gleichstrom im Kupfer aller Lagen bei {fmt(temp, 0)} °C.</>} Kupferwand der Vias{plating !== undefined ? ` ${fmt(plating * 1000, 0)} µm` : ''}, Durchsteck-Pads voll Lot. Die Auslastung nach IPC-2221 ist ein Richtwert; in scharfen Innenecken ist die Stromdichte höher als angezeigt.</p>
    </>
  )
}

/** Erwärmung nach der Norm; außerhalb ihres Bereichs sagt die Zahl nichts mehr */
const fK = (k: number) => k > 100 ? '> 100 K' : k < 0.5 ? '< 1 K' : `${fmt(k, 0)} K`

/** Kein Endzustand: was das heißt, wo es am heißesten wird und was hilft */
function NoEndNote({ n, run, stale, setSel }: { n: NoEnd; run: FlowRun; stale: boolean; setSel: (n: string) => void }) {
  const list = [...netTemps(run.coupled)].filter(([, t]) => t.amps > 20).slice(0, 4)
  return (
    <div className="advice err noend" role="alert" data-help="current">
      <b>{n.title}</b>{n.text}
      {stale && <p>Vorgaben seit der Rechnung geändert – neu berechnen.</p>}
      {n.net && <p>Am heißesten: <button className="link" title="Netz in der Ansicht zeigen" onClick={() => setSel(n.net!)}>{clean(n.net)}</button> auf {n.layer}{n.at ? `, bei x = ${fmt(n.at.x)} / y = ${fmt(n.at.y)} mm` : ''}.</p>}
      {list.length > 1 && <p>Weitere betroffene Netze: {list.slice(1).map(([k]) => clean(k)).join(', ')}.</p>}
      <p>Was hilft: Stromangabe prüfen (A statt mA?), Bahn verbreitern oder Fläche gießen, dickeres Kupfer. Wo wie viel Strom fließt, zeigt „Nur Ströme“.</p>
    </div>
  )
}

/** Hinweistext unter dem Mauszeiger */
export function hoverLines(hit: FlowHit, plan: FlowPlan, own: NetTerms, results: CurrentResult[], volts: Map<string, number>, heat?: Map<number, TrackHeat>): string[] {
  if (hit.kind === 'pad') {
    const t = own[hit.net]?.find(x => x.ref === hit.ref && x.pad === hit.pad)
    const pl = plan.terms[hit.net]?.find(x => x.ref === hit.ref && x.pad === hit.pad && x.part)
    const r = results.find(x => x.net === hit.net)?.loads.find(l => l.ref === hit.ref && l.pad === hit.pad)
    const v = t?.volts ?? volts.get(hit.net)
    return [
      `${hit.ref}.${hit.pad} · ${clean(hit.net)}`,
      t?.role === 'source' ? `Quelle${v !== undefined ? ` ${fmt(v, 2)} V` : ''}` : t?.role === 'load' ? `Last ${fA(t.current)}` : pl ? `Bauteil-Last ${fA(pl.current)} (aus der Leistung von ${hit.ref})` : 'offen',
      ...(r?.connected ? [`Abfall ${fmt(r.drop * 1000, 0)} mV · ${fmt(r.resistance * 1000, 1)} mΩ zur Quelle`] : []),
      'Klick: Quelle, Last oder Leistung festlegen'
    ]
  }
  const f = hit.flow
  if (!f) return [`Netz ${clean(hit.net)}`, results.length ? 'nicht gerechnet – Quelle und Last festlegen' : 'Klick wählt das Netz']
  const q = f.amps / f.cap10, h = heat?.get(f.i), hr = h && rangeShort(h.basis, 0)
  return [
    `Netz ${clean(f.net)} · ${f.layer}`,
    `Strom ≈ ${fA(f.amps)} · ${fmt(f.j, 1)} A/mm²`,
    `Breite ${fmt(f.w, 2)} mm · Kupfer ${fmt(f.t * 1000, 0)} µm`,
    ...(h ? [`Temperatur ${fmt(h.temp, 0)} °C, ${fmt(h.riseBoard, 0)} K über der Umgebung${hr ? ` (${hr})` : ''}`] : []),
    `IPC-2221: trägt ${fA(f.cap10)} bei 10 K · einzelne Bahn würde ${fK(f.rise)} wärmer`,
    `Auslastung ${fmt(q * 100, 0)} % · Abfall bis hier ${fV(f.drop)}`
  ]
}

/** Auswahl am Pad: Quelle (V), Last (A), Bauteil-Leistung (W oder A), offen */
export function PinMenu({ at, own, setOwn, volts, auto, powers, eff, setPower, onClose }: {
  at: { ref: string; pad: string; net: string; x: number; y: number }
  own: NetTerms; setOwn: (t: NetTerms) => void; volts: Map<string, number>
  auto: AutoPower[]; powers: Record<string, number>; eff: Record<string, number>; setPower: (ref: string, w: number | undefined) => void
  onClose: () => void
}) {
  const t = own[at.net]?.find(x => x.ref === at.ref && x.pad === at.pad)
  const a = auto.find(x => x.ref === at.ref)
  const [unit, setUnit] = useState<'W' | 'A'>('W')
  const w = eff[at.ref], amps = unit === 'A' && a?.amp ? a.amp : undefined
  const set = (x: Parameters<typeof setTerminal>[4]) => setOwn(setTerminal(own, at.net, at.ref, at.pad, x))
  const v = volts.get(at.net)
  return (
    <div className="pinmenu" style={{ left: at.x, top: at.y }} onPointerDown={e => e.stopPropagation()}>
      <div className="pmhead"><b>{at.ref}.{at.pad}</b><span>{clean(at.net)}</span><button className="link" title="Schließen" onClick={onClose}>✕</button></div>
      <div className={t?.role === 'source' ? 'pmrow on' : 'pmrow'}>
        <button onClick={() => set({ role: 'source', volts: t?.volts ?? v })}>Quelle</button>
        <div className="num"><input type="number" min={0} step={0.1} value={t?.role === 'source' ? t.volts ?? '' : ''} placeholder={v !== undefined ? fmt(v, 1) : '?'} onChange={e => set({ role: 'source', volts: e.target.value === '' ? undefined : +e.target.value })} /><em>V</em></div>
      </div>
      <div className={t?.role === 'load' ? 'pmrow on' : 'pmrow'}>
        <button onClick={() => set({ role: 'load', current: t?.role === 'load' ? t.current : 1 })}>Last</button>
        <div className="num"><input type="number" min={0} step={0.1} value={t?.role === 'load' ? t.current : ''} placeholder="1" onChange={e => set({ role: 'load', current: +e.target.value })} /><em>A</em></div>
      </div>
      <div className={at.ref in powers ? 'pmrow on' : 'pmrow'} title={a ? `${a.how === 'offen' ? 'offen' : 'geschätzt'}: ${a.note}` : 'Verlustleistung des Bauteils'}>
        <span className="pmlabel">Leistung {at.ref}</span>
        <div className="num"><input type="number" min={0} step={amps ? 0.01 : 0.05} value={w === undefined ? '' : amps ? +ampsFromWatts(amps, w).toFixed(4) : +w.toFixed(4)} placeholder={a?.how === 'offen' ? 'offen' : '0'}
          onChange={e => { const x = e.target.value === '' ? undefined : parseFloat(e.target.value); setPower(at.ref, x === undefined ? undefined : amps ? wattsFromAmps(amps, x) : x) }} />
          {a?.amp ? <button className="link" title={`Eingabe in ${unit === 'A' ? 'Watt' : 'Ampere'} – umgerechnet mit ${a.amp.what}`} onClick={() => setUnit(unit === 'A' ? 'W' : 'A')}>{unit}</button> : <em>W</em>}</div>
      </div>
      <div className="pmrow"><button className={!t ? 'on' : ''} onClick={() => set(null)}>offen</button><small>{!t ? 'keine Vorgabe am Pin' : 'Vorgabe am Pin löschen'}</small></div>
    </div>
  )
}
