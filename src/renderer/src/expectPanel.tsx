// Messen → Prüfungen: Soll/Ist-Prüfungen an Netz, Bauteilpin oder Bauteil. Die Erwartungen stehen im Projekt (Board.checks);
// das Ergebnis rechnet die App nach jeder Änderung entprellt im Hintergrund neu und zeigt ✓ / ✗ mit Ist-Wert und Abstand zur Grenze.
import { useMemo, useState } from 'react'
import { isPin } from '@core/model'
import type { Board } from '@core/model'
import type { PkgInfo } from '@core/packages'
import type { PartLibrary } from '@core/parts/resolve'
import type { CircuitConfig } from '@core/circuit/build'
import type { ThermalResult } from '@core/thermal/solver'
import { bringupChecklist } from '@core/bringup/checklist'
import {
  bandText, checkName, checkProblem, checksFromBringup, editedCheck, newCheckId, QUANTITY, resultText, summarize, targetText, unitOf,
  type CheckResult, type CheckTarget, type Quantity, type SimCheck
} from '@core/review/expect'

/** Stand der Hintergrundrechnung (aus der App) */
export interface ExpectRunState {
  results: CheckResult[]
  /** rechnet gerade */
  busy: boolean
  /** Ergebnis gehört zu einem älteren Stand der Platine, der Schaltung oder der Prüfungen */
  stale: boolean
  error?: string
  /** Dauer der letzten Rechnung in ms */
  ms?: number
  runNow(): void
}

/** Zehnerpräfixe je Größe: Faktor zur Basiseinheit */
const SCALES: Record<Quantity, { label: string; f: number }[]> = {
  V: [{ label: 'V', f: 1 }, { label: 'mV', f: 1e-3 }],
  I: [{ label: 'A', f: 1 }, { label: 'mA', f: 1e-3 }, { label: 'µA', f: 1e-6 }],
  P: [{ label: 'W', f: 1 }, { label: 'mW', f: 1e-3 }]
}
const num = (s: string): number | undefined => { const t = s.trim().replace(',', '.'); if (!t) return undefined; const n = Number(t); return Number.isFinite(n) ? n : undefined }
const show = (v: number | undefined, f = 1) => v === undefined ? '' : String(+(v / f).toPrecision(6)).replace('.', ',')

interface Draft {
  q: Quantity; kind: CheckTarget['kind']; net: string; ref: string; pad: string
  mode: 'tol' | 'range'; nom: string; tol: string; tolUnit: 'abs' | 'pct'; min: string; max: string
  scale: number; name: string; source: string
}
const emptyDraft = (net = ''): Draft => ({ q: 'V', kind: 'net', net, ref: '', pad: '', mode: 'tol', nom: '', tol: '5', tolUnit: 'pct', min: '', max: '', scale: 1, name: '', source: '' })
function draftOf(c: SimCheck): Draft {
  const u = unitOf(c), scales = SCALES[c.q]
  const ref = Math.max(Math.abs(c.nom ?? 0), Math.abs(c.min ?? 0), Math.abs(c.max ?? 0))
  const scale = ref > 0 && ref < 1 ? (scales.find(s => ref / s.f >= 1) ?? scales[scales.length - 1]).f : 1
  const range = c.min !== undefined || c.max !== undefined
  void u
  return {
    q: c.q, kind: c.target.kind, net: c.target.kind === 'net' ? c.target.net : '', ref: c.target.kind === 'net' ? '' : c.target.ref, pad: c.target.kind === 'pin' ? c.target.pad : '',
    mode: range ? 'range' : 'tol', nom: show(c.nom, scale), tol: c.tolPct !== undefined ? show(c.tolPct) : show(c.tolAbs, scale), tolUnit: c.tolPct !== undefined || c.tolAbs === undefined ? 'pct' : 'abs',
    min: show(c.min, scale), max: show(c.max, scale), scale, name: c.name ?? '', source: c.source ?? ''
  }
}
function checkOf(d: Draft, id: string): SimCheck {
  const target: CheckTarget = d.kind === 'net' ? { kind: 'net', net: d.net.trim() } : d.kind === 'pin' ? { kind: 'pin', ref: d.ref.trim(), pad: d.pad.trim() } : { kind: 'part', ref: d.ref.trim() }
  const c: SimCheck = { id, q: d.q, target }
  if (d.name.trim()) c.name = d.name.trim()
  if (d.source.trim()) c.source = d.source.trim()
  const f = d.scale
  if (d.mode === 'range') {
    const lo = num(d.min), hi = num(d.max)
    if (lo !== undefined) c.min = lo * f
    if (hi !== undefined) c.max = hi * f
  } else {
    const nom = num(d.nom), tol = num(d.tol)
    if (nom !== undefined) c.nom = nom * f
    if (tol !== undefined) { if (d.tolUnit === 'pct') c.tolPct = Math.abs(tol); else c.tolAbs = Math.abs(tol) * f }
  }
  return c
}

function CheckForm({ board, init, onSave, onCancel }: { board: Board; init: Draft; onSave(d: Draft): void; onCancel(): void }) {
  const [d, setD] = useState(init)
  const set = (p: Partial<Draft>) => setD(x => ({ ...x, ...p }))
  const refs = useMemo(() => board.footprints.filter(f => f.ref).map(f => f.ref).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [board.footprints])
  const pads = useMemo(() => board.footprints.find(f => f.ref === d.ref)?.pads.filter(p => isPin(p)).map(p => p.num) ?? [], [board.footprints, d.ref])
  const scales = SCALES[d.q]
  const draftCheck = checkOf(d, 'x')
  const problem = checkProblem(draftCheck)
  const kinds = d.q === 'P' ? [['part', 'Bauteil']] : d.q === 'I' ? [['part', 'Bauteil'], ['pin', 'Bauteilpin (2 Anschlüsse)'], ['net', 'Netz (Einspeisung)']] : [['net', 'Netz'], ['pin', 'Bauteilpin'], ['part', 'Bauteil (Spannungsabfall)']]
  return (
    <div className="chk-form">
      <div className="chk-grid">
        <label>Größe<select value={d.q} onChange={e => { const q = e.target.value as Quantity; set({ q, scale: 1, kind: q === 'P' ? 'part' : d.kind }) }}>{(Object.keys(QUANTITY) as Quantity[]).map(q => <option key={q} value={q}>{QUANTITY[q].name}</option>)}</select></label>
        <label>Ort<select value={d.kind} onChange={e => set({ kind: e.target.value as Draft['kind'] })}>{kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {d.kind === 'net' && <label>Netz<input list="chk-nets" value={d.net} placeholder="z. B. +3V3" onChange={e => set({ net: e.target.value })} /></label>}
        {d.kind !== 'net' && <label>Bauteil<input list="chk-refs" value={d.ref} placeholder="z. B. U1" onChange={e => set({ ref: e.target.value })} /></label>}
        {d.kind === 'pin' && <label>Pin<input list="chk-pads" value={d.pad} placeholder="Nr." onChange={e => set({ pad: e.target.value })} /></label>}
      </div>
      <datalist id="chk-nets">{board.nets.filter(Boolean).map(n => <option key={n} value={n} />)}</datalist>
      <datalist id="chk-refs">{refs.map(r => <option key={r} value={r} />)}</datalist>
      <datalist id="chk-pads">{pads.map(p => <option key={p} value={p} />)}</datalist>
      <div className="seg"><button className={d.mode === 'tol' ? 'on' : ''} onClick={() => set({ mode: 'tol' })}>Sollwert ± Toleranz</button><button className={d.mode === 'range' ? 'on' : ''} onClick={() => set({ mode: 'range' })}>Grenzen min / max</button></div>
      <div className="chk-grid">
        {d.mode === 'tol'
          ? <>
            <label>Sollwert<span className="pair"><input value={d.nom} inputMode="decimal" onChange={e => set({ nom: e.target.value })} /><select value={d.scale} onChange={e => set({ scale: +e.target.value })}>{scales.map(s => <option key={s.label} value={s.f}>{s.label}</option>)}</select></span></label>
            <label>Toleranz ±<span className="pair"><input value={d.tol} inputMode="decimal" onChange={e => set({ tol: e.target.value })} /><select value={d.tolUnit} onChange={e => set({ tolUnit: e.target.value as 'abs' | 'pct' })}><option value="pct">%</option><option value="abs">{scales.find(s => s.f === d.scale)?.label ?? unitOf(draftCheck)}</option></select></span></label>
          </>
          : <>
            <label>mindestens<span className="pair"><input value={d.min} inputMode="decimal" placeholder="offen" onChange={e => set({ min: e.target.value })} /><em>{scales.find(s => s.f === d.scale)?.label}</em></span></label>
            <label>höchstens<span className="pair"><input value={d.max} inputMode="decimal" placeholder="offen" onChange={e => set({ max: e.target.value })} /><select value={d.scale} onChange={e => set({ scale: +e.target.value })}>{scales.map(s => <option key={s.label} value={s.f}>{s.label}</option>)}</select></span></label>
          </>}
      </div>
      <div className="chk-grid">
        <label>Name (optional)<input value={d.name} placeholder={checkName(draftCheck)} onChange={e => set({ name: e.target.value })} /></label>
        <label>Herkunft des Sollwerts (optional)<input value={d.source} placeholder="Datenblatt, Netzname …" onChange={e => set({ source: e.target.value })} /></label>
      </div>
      {problem && <p className="hint">{problem}.</p>}
      <div className="row"><button className="primary" disabled={!!problem} onClick={() => onSave(d)}>Speichern</button><button onClick={onCancel}>Abbrechen</button></div>
    </div>
  )
}

const MARK: Record<CheckResult['status'], string> = { ok: '✓', fail: '✗', unknown: '?' }

export function ExpectPanel({ board, pkgs, lib, cfg, powers, thermal, ambient, run, onChange, showSpot, quickNets }: {
  board: Board; pkgs: Map<string, PkgInfo>; lib: PartLibrary; cfg: CircuitConfig
  powers: Record<string, number>; thermal: ThermalResult | null; ambient: number
  run: ExpectRunState
  onChange(b: Board): void
  showSpot(ref: string): void
  /** Messpunkte aus dem Simulations-Tab (Netze), zum schnellen Anlegen */
  quickNets: string[]
}) {
  const checks = board.checks ?? []
  const [edit, setEdit] = useState<{ id: string | null; draft: Draft } | null>(null)
  const [msg, setMsg] = useState('')
  const by = useMemo(() => new Map(run.results.map(r => [r.id, r])), [run.results])
  const sum = summarize(checks.map(c => by.get(c.id) ?? { id: c.id, status: 'unknown' as const }))
  const setChecks = (list: SimCheck[]) => onChange({ ...board, checks: list.length ? list : undefined })
  const save = (d: Draft) => {
    if (!edit) return
    const old = edit.id ? checks.find(c => c.id === edit.id) : undefined
    // Herkunft (from) und „geschätzt" aus der Checkliste bleiben nur, wenn Größe, Ziel und Band unverändert sind
    const c = editedCheck(old, checkOf(d, old?.id ?? newCheckId(checks)))
    setChecks(old ? checks.map(x => x.id === old.id ? c : x) : [...checks, c])
    setEdit(null); setMsg('')
  }
  const fromBringup = () => {
    try {
      const cl = bringupChecklist(board, { pkgs, lib, cfg, powers, ambient, thermal: thermal?.parts, state: { status: {} } })
      const add = checksFromBringup(cl, checks)
      if (!add.length) { setMsg(checks.some(c => c.from) ? 'Alles aus der Checkliste ist schon übernommen.' : 'Die Checkliste enthält keine Sollspannung mit Toleranzband und keinen erwarteten Ruhestrom, der sich prüfen ließe.'); return }
      setChecks([...checks, ...add])
      setMsg(`${add.length} Prüfung${add.length === 1 ? '' : 'en'} aus der Inbetriebnahme-Checkliste übernommen – mit deren Sollwert, Toleranz und Herkunft (ein Ruhestrom als geschätzte Obergrenze).`)
    } catch (e) { setMsg('Checkliste nicht erstellbar: ' + (e as Error).message) }
  }
  return (
    <div className="chk" data-help="expect">
      <h2>Prüfungen <small>{checks.length ? `✓ ${sum.ok} · ✗ ${sum.fail}${sum.unknown ? ` · ? ${sum.unknown}` : ''}` : 'Soll gegen Ist'}</small></h2>
      <p className="hint">Lege fest, was an einem Netz, Pin oder Bauteil herauskommen soll – BoardLab prüft es gegen die Simulation und rechnet nach jeder Änderung an Platine oder Schaltung selbst neu. Leistung ohne Simulationsmodell kommt aus Strom &amp; Wärme.</p>
      {checks.length > 0 && <div className={`chk-state ${run.stale ? 'stale' : 'fresh'}`}>
        {run.busy ? <>rechnet … <i className="spin" /></> : run.stale ? <>veraltet – neu prüfen <button className="link" onClick={run.runNow}>Jetzt prüfen</button></> : <>aktuell{run.ms !== undefined ? ` (${run.ms < 1000 ? run.ms + ' ms' : (run.ms / 1000).toFixed(1).replace('.', ',') + ' s'})` : ''} <button className="link" onClick={run.runNow}>Neu prüfen</button></>}
      </div>}
      {run.error && <div className="advice"><b>Simulation</b>{run.error}</div>}
      <div className="row">
        <button onClick={() => { setMsg(''); setEdit({ id: null, draft: emptyDraft(quickNets[0] ?? '') }) }}>Neue Prüfung</button>
        <button onClick={fromBringup} title="Sollspannungen mit Toleranzband und den erwarteten Ruhestrom (als geschätzte Obergrenze) aus der Inbetriebnahme-Checkliste als Prüfungen anlegen">Aus der Inbetriebnahme-Checkliste übernehmen</button>
      </div>
      {quickNets.length > 0 && !edit && <div className="chk-quick">Messpunkte: {quickNets.slice(0, 6).map(n => <button key={n} className="chip" title={`Spannungsprüfung für ${n} anlegen`} onClick={() => { setMsg(''); setEdit({ id: null, draft: emptyDraft(n) }) }}>{n}</button>)}</div>}
      {msg && <p className="hint ok">{msg}</p>}
      {edit && <CheckForm board={board} init={edit.draft} onSave={save} onCancel={() => setEdit(null)} />}
      {!checks.length && !edit && <p className="hint">Noch keine Prüfung. „Neue Prüfung“ legt eine an, oder die Sollwerte der Inbetriebnahme-Checkliste auf einen Klick übernehmen.</p>}
      <div className="chk-list">
        {checks.map(c => {
          const r = by.get(c.id)
          const st = r?.status ?? 'unknown'
          return (
            <div key={c.id} className={`chk-row ${st}${run.stale ? ' old' : ''}`}>
              <span className="chk-mark" title={st === 'ok' ? 'erfüllt' : st === 'fail' ? 'nicht erfüllt' : 'nicht auswertbar'}>{r ? MARK[st] : '…'}</span>
              <div className="chk-body">
                <div className="chk-name"><b>{checkName(c)}</b> <span className="chk-tgt">{targetText(c.target)}</span>{c.estimated && <i className="est"> geschätzt</i>}</div>
                <div className="chk-line">Soll <b>{bandText(c)}</b> · Ist <b>{r ? (r.actual !== undefined ? resultText(c, r) : <i>{r.why ?? 'unbekannt'}</i>) : <i>noch nicht geprüft</i>}</b></div>
                {r?.how && r.actual !== undefined && <div className="chk-src">Ist aus: {r.how}</div>}
                {c.source && <div className="chk-src">Soll aus: {c.source}</div>}
                <div className="chk-act">
                  {c.target.kind !== 'net' && <button className="link" onClick={() => showSpot((c.target as { ref: string }).ref)}>zeigen</button>}
                  <button className="link" onClick={() => { setMsg(''); setEdit({ id: c.id, draft: draftOf(c) }) }}>bearbeiten</button>
                  <button className="link" onClick={() => setChecks(checks.filter(x => x.id !== c.id))}>löschen</button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {checks.length > 0 && <p className="hint">Ist-Wert: Mittel über das letzte Viertel des Simulationsfensters (Gleichspannung eingeschwungen), Strom als Betrag. Der Abstand zur Grenze ist die Reserve bis zur nächsten Grenze des Bands. Eine nicht erfüllte Prüfung erscheint in der Bestellampel als Warnung – freigeben lässt sie sich dort mit Begründung.</p>}
    </div>
  )
}
