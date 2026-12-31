// Schritt „Gehäuse": Merkmalliste (links in der Ansicht), 3D mit Geschlossen/Offen/Platine (Hauptansicht),
// Einstellungen des gewählten Merkmals, Prüfungen und Ausgabe (rechte Seitenleiste). Gerechnet wird im Worker.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type KeyboardEvent } from 'react'
import { deflate } from 'pako'
import type { Board } from '@core/model'
import { packingOf } from '@core/library/modelData'
import { normalizeCase, FACE_LABEL, START_NOTES, CASE_MATERIAL_IDS, type CaseAddon, type CaseCut, type CaseFace, type CaseSettings, type CaseText, type CaseVent, type OpeningOverride, type FanSize, type FanSpeed } from '@core/case/types'
import { INSERTS, INSERT_EXTRA, SCREWS, SCREW_ORIGIN, FDM, FOOT, TAPPING, insertById, fmtMm } from '@core/case/tables'
import type { CaseResult } from '@core/case/studio'
import type { CaseCheck } from '@core/case/checks'
import { caseBomCsv, type CaseBomLine } from '@core/case/bom'
import { placePoints } from '@core/case/collide'
import { wallBody } from '@core/case/fit'
import { safeName } from '@core/case/export'
import type { Viewer, StepMeshData } from './three/viewer'
import type { ThermalResult } from '@core/thermal/solver'
import { caseCounts, caseRows } from './caseChecks'
import { fanCurve, SPEED_LABEL, type CaseHeatResult, type HeatPart } from '@core/case/heat'
import { HeatPanel } from './caseHeatPanel'
import { NumIn } from './caseFields'
import './caseStudio.css'
import { saveFile } from './platform'

export type CaseMode = 'closed' | 'open' | 'board'
/** Zeile der Merkmalliste mit der Tastatur auslösen; Tasten in Feldern und Schaltern der Zeile bleiben dort */
const keys = { tabIndex: 0, role: 'button', onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.currentTarget.click() } } }
type Sel = { kind: 'board' | 'holes' | 'tallest' | 'shell' | 'lid' | 'dome' | 'openings' | 'opening' | 'vents' | 'fan' | 'cut' | 'text' | 'feet' | 'tabs' | 'din' | 'addon' | 'foreign' | 'output' | 'heat'; key?: string }
interface Mesh { position: Float32Array; index: Uint32Array }

const fmt = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: d })
const LEVEL: Record<CaseCheck['level'], string> = { ok: 'ok', warn: 'warn', error: 'error', unknown: 'info' }
const LEVEL_TXT: Record<CaseCheck['level'], string> = { ok: 'ok', warn: 'Hinweis', error: 'Fehler', unknown: 'nicht geprüft' }
let uid = 0
const newId = (p: string) => `${p}${Date.now().toString(36)}${(uid++).toString(36)}`

function toDataUrl(bytes: Uint8Array, mime: string) {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${mime};base64,` + btoa(bin)
}
/** STEP-Netze eines Modells zu einem Netz zusammenführen */
function joinMeshes(ms: StepMeshData[]): Mesh {
  const n = ms.reduce((a, m) => a + m.position.length, 0), k = ms.reduce((a, m) => a + m.index.length, 0)
  const position = new Float32Array(n), index = new Uint32Array(k)
  let o = 0, oi = 0
  for (const m of ms) { position.set(m.position, o); for (let i = 0; i < m.index.length; i++) index[oi + i] = m.index[i] + o / 3; o += m.position.length; oi += m.index.length }
  return { position, index }
}
/** STEP-Datei (auch gepackt) im vorhandenen STEP-Worker lesen; Modell mit Grundflächenmitte im Ursprung, Unterkante auf z = 0 */
function readStep(data: Uint8Array): Promise<Mesh> {
  return new Promise((ok, fail) => {
    const w = new Worker(new URL('./stepWorker.ts', import.meta.url), { type: 'module' })
    const no = (why: string) => { w.terminate(); fail(new Error(why)) }
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'model') { if (e.data.meshes) { w.terminate(); ok(joinMeshes(e.data.meshes)) } else no(e.data.error ?? 'STEP-Datei nicht lesbar') }
      else if (e.data.type === 'error') no(e.data.message)
    }
    // Leser lädt nicht oder stürzt an der Datei ab: Ohne diese Antwort wartete der Aufrufer für immer
    w.onerror = e => { e.preventDefault(); no('Der STEP-Leser ist an dieser Datei gescheitert' + (e.message ? ` (${e.message})` : '') + '.') }
    w.postMessage({ models: [{ key: 'x', data, norm: [0, 0, 0] }] })
  })
}

function Num({ label, value, unit = 'mm', step = 0.1, min, max, onChange, note }: { label: string; value: number; unit?: string; step?: number; min?: number; max?: number; onChange: (v: number) => void; note?: string }) {
  return <label className="field" title={note}><span>{label}{note && <i className="dot" title={note} />}</span><div className="num"><NumIn value={value} step={step} min={min} max={max} onCommit={v => { if (v !== undefined) onChange(v) }} />{unit && <em>{unit}</em>}</div></label>
}
function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div className="seg small">{options.map(([k, l]) => <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>
}
function Switch({ on, onChange, title }: { on: boolean; onChange: (v: boolean) => void; title?: string }) {
  return <input type="checkbox" className="cswitch" checked={on} title={title ?? (on ? 'ausschalten' : 'einschalten')} onClick={e => e.stopPropagation()} onChange={e => onChange(e.target.checked)} />
}

export interface CaseStudioProps {
  board: Board
  /** zählt hoch, sobald ein anderes Projekt geöffnet wird: Vom bisherigen Gehäuse darf dann nichts stehen bleiben */
  proj: number
  active: boolean
  viewer: Viewer | undefined
  viewRev: number
  powers: Record<string, number>
  /** davon belegt oder eng geschätzt: nur danach richten sich die Lüftungsschlitze */ known: Record<string, number>
  editBoard: (b: Board, o?: { view?: boolean }) => void
  onNotice: (s: string) => void
  /** Erfolg und kurze Rückmeldung (nicht rot) */
  onDone: (s: string) => void
  /** rechte Seitenleiste aufklappen */
  openPanel: () => void
  goThermal: () => void
  /** Wärmepfade und Grenztemperatur je Bauteil aus der Bauteilbibliothek (für die Gehäuse-Wärme) */
  partInfo?: Record<string, { rb?: number; ra?: number; tMax?: number; tMaxSrc?: string; uRb?: number; pLo?: number; pHi?: number }>
  /** Leistungen eintragen, wenn sie fehlen (dieselben wie im Schritt Thermik) */
  setPowers?: (p: Record<string, number>) => void
}

/** „Gespeichert: Name in Ordner“ aus den gewählten Pfaden */
export function savedText(paths: string[]): string {
  const cut = paths.map(p => { const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return { name: p.slice(i + 1), dir: i > 0 ? p.slice(0, i) : '' } })
  return `Gespeichert: ${cut.map(c => c.name).join(', ')}${cut[0]?.dir ? ` in ${cut[0].dir}` : ''}`
}

export function useCaseStudio({ board, proj, active, viewer, viewRev, powers, known, editBoard, onNotice, onDone, openPanel, goThermal, partInfo, setPowers }: CaseStudioProps) {
  const s = useMemo(() => normalizeCase(board.case), [board.case])
  const set = useCallback((patch: Partial<CaseSettings>, extra?: Partial<Board>) => editBoard({ ...board, ...extra, case: { ...s, ...patch } }, { view: true }), [board, s, editBoard])
  const [res, setRes] = useState<CaseResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [mode, setMode] = useState<CaseMode>('closed')
  const [sel, setSel] = useState<Sel>({ kind: 'shell' })
  const [meshes, setMeshes] = useState<Map<string, Mesh>>(new Map())
  const [placing, setPlacing] = useState<string | null>(null)
  const [hits, setHits] = useState<{ ref: string; tris: number }[] | null>(null)
  /** warum die Kollisionsprüfung kein Ergebnis hat – „nicht geprüft" darf nicht nach „wird geprüft" oder „frei" aussehen */
  const [hitsErr, setHitsErr] = useState('')
  const [testInfo, setTestInfo] = useState('')
  const worker = useRef<Worker>()
  const seq = useRef(0)
  const pending = useRef(new Map<number, { ok(d: unknown): void; fail(e: Error): void }>())
  /** Rechner beenden; wer noch auf eine Antwort wartet, bekommt den Grund statt ewiger Stille */
  const stopWorker = useCallback((why: string) => {
    worker.current?.terminate(); worker.current = undefined
    const open = [...pending.current.values()]
    pending.current.clear()
    for (const p of open) p.fail(new Error(why))
  }, [])
  const getWorker = useCallback(() => {
    if (!worker.current) {
      const w = new Worker(new URL('./caseWorker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent) => { const p = pending.current.get(e.data.id); if (!p) return; pending.current.delete(e.data.id); if (e.data.type === 'error') p.fail(new Error(String(e.data.message))); else p.ok(e.data) }
      // abgestürzt (etwa Speicher voll): Der nächste Auftrag bekommt einen neuen Rechner
      w.onerror = e => { e.preventDefault(); if (worker.current === w) stopWorker('Gehäuse-Rechnung abgebrochen: ' + (e.message || 'Fehler im Hintergrund')) }
      worker.current = w
    }
    return worker.current
  }, [stopWorker])
  useEffect(() => () => stopWorker('Fenster geschlossen'), [stopWorker])
  const ask = useCallback(<T,>(job: Record<string, unknown>, transfer: Transferable[] = []) => new Promise<T>((ok, fail) => {
    const id = ++seq.current
    pending.current.set(id, { ok: d => ok(d as T), fail })
    try { getWorker().postMessage({ ...job, id }, transfer) } catch (e) { pending.current.delete(id); fail(e as Error) }
  }), [getWorker])
  /** Stand von jetzt, für alles, was nach einer Wartezeit weiterarbeitet */
  const now = useRef({ board, s, set, res, proj }); now.current = { board, s, set, res, proj }

  // Anderes Projekt: Ergebnis, Wärme und eingelesene Anbauteile gehören zum bisherigen (auch die Gehäuse-Teile der Stückliste).
  // Steht vor den Rechnungen, damit die ersten Aufträge des neuen Projekts nicht gleich wieder verworfen werden.
  useEffect(() => {
    stopWorker('Anderes Projekt geöffnet')
    setRes(null); setErr(''); setBusy(false); setHeat(null); setHeatErr(''); setHeatBusy(false); setMeshes(new Map()); setTestInfo(''); setPlacing(null); setSel({ kind: 'shell' })
  }, [proj, stopWorker])

  // STEP-Daten der Anbauteile und des fremden Gehäuses lesen (einmal je Schlüssel)
  const stepKeys = useMemo(() => [...s.addons.map(a => a.key), ...(s.foreign ? [s.foreign.key] : [])], [s.addons, s.foreign])
  const asked = useRef(new Set<Uint8Array>())
  useEffect(() => {
    if (!active) return
    for (const k of stepKeys) {
      const d = board.stepData?.[k]
      if (meshes.has(k) || !d || asked.current.has(d)) continue
      asked.current.add(d)
      void readStep(d).then(m => { if (now.current.proj === proj) setMeshes(x => new Map(x).set(k, m)) }).catch(e => { if (now.current.proj === proj) onNotice('STEP nicht lesbar: ' + (e as Error).message) }).finally(() => asked.current.delete(d))
    }
  }, [active, stepKeys, board.stepData]) // eslint-disable-line react-hooks/exhaustive-deps

  // Rechnen: kurz nach der letzten Änderung, nur im Schritt Gehäuse
  const addonMeshes = useMemo(() => s.addons.flatMap(a => { const m = meshes.get(a.key); return m ? [{ key: a.key, position: m.position, index: m.index }] : [] }), [s.addons, meshes])
  // Eine Antwort gilt nur, solange sich seither nichts geändert hat: Der Rechner arbeitet mehrere Aufträge verschränkt ab, sie können sich überholen
  useEffect(() => {
    if (!active) { setBusy(false); return }
    let old = false
    const t = setTimeout(() => {
      setBusy(true)
      const slim = { ...board, stepData: undefined }
      ask<{ result: CaseResult }>({ kind: 'case', board: slim, settings: s, powers: known, addons: addonMeshes.map(m => ({ key: m.key, position: m.position.slice(), index: m.index.slice() })) })
        .then(d => { if (old) return; setRes(d.result); setErr(''); setBusy(false) })
        .catch(e => { if (old) return; setErr((e as Error).message); setBusy(false) })
    }, 220)
    return () => { old = true; clearTimeout(t) }
  }, [active, board, s, known, addonMeshes, ask])

  // fremdes Gehäuse: Lage und Kollision
  const foreignMesh = s.foreign ? meshes.get(s.foreign.key) : undefined
  const foreignPlaced = useMemo(() => s.foreign && foreignMesh ? { position: placePoints(foreignMesh.position, { dx: s.foreign.dx, dy: s.foreign.dy, dz: s.foreign.dz, rx: s.foreign.rx, ry: s.foreign.ry, rz: s.foreign.rz }), index: foreignMesh.index } : null, [s.foreign, foreignMesh])
  useEffect(() => {
    setHits(null); setHitsErr('')
    if (!active || !s.foreign || !foreignMesh) return
    let old = false
    const t = setTimeout(() => {
      ask<{ hits: { ref: string; tris: number }[] }>({ kind: 'collide', board: { ...board, stepData: undefined }, settings: s, mesh: { position: foreignMesh.position.slice(), index: foreignMesh.index.slice() }, place: { dx: s.foreign!.dx, dy: s.foreign!.dy, dz: s.foreign!.dz, rx: s.foreign!.rx, ry: s.foreign!.ry, rz: s.foreign!.rz } })
        .then(d => { if (!old) setHits(d.hits) }).catch(e => { if (!old) setHitsErr((e as Error).message) })
    }, 250)
    return () => { old = true; clearTimeout(t) }
  }, [active, board, s, foreignMesh, ask]) // auch ein verschobenes Bauteil oder ein anderes Spiel ändert die Kollisionen

  // Wärme im Gehäuse: nach jeder Gehäuse-Rechnung im Worker (Knotennetz + Platinen-Thermik)
  const [heat, setHeat] = useState<CaseHeatResult | null>(null)
  const [heatBusy, setHeatBusy] = useState(false)
  const [heatErr, setHeatErr] = useState('')
  // 0 W bleibt in der Liste: Das ist eine Antwort, keine fehlende Angabe
  const heatParts = useMemo<HeatPart[]>(() => Object.entries(powers).filter(([, p]) => p >= 0).map(([ref, power]) => ({ ref, power, ...(partInfo?.[ref] ?? {}) })), [powers, partInfo])
  useEffect(() => {
    if (!active || !res) { setHeatBusy(false); return }
    let old = false
    const t = setTimeout(() => {
      setHeatBusy(true)
      const geo = { ...wallBody(res.faces), faces: res.faces, levels: res.levels, domes: res.domes, boxes: res.boxes, ventSuggest: res.ventSuggest, ventOpen: res.ventOpen }
      ask<{ result: CaseHeatResult }>({ kind: 'heat', board: { ...board, stepData: undefined }, settings: s, geo, parts: heatParts })
        .then(d => { if (old) return; setHeat(d.result); setHeatErr(''); setHeatBusy(false) })
        .catch(e => { if (old) return; setHeatErr('Wärmerechnung: ' + (e as Error).message); setHeatBusy(false) })
    }, 350)
    return () => { old = true; clearTimeout(t) }
  }, [active, res, heatParts]) // eslint-disable-line react-hooks/exhaustive-deps
  // Wärmekarte im 3D-Bild, solange „Wärme im Gehäuse" gewählt ist
  const showHeat = active && sel.kind === 'heat' && !!heat && heat.totalPower > 0
  useEffect(() => {
    const v = viewer
    if (!v || !active) return
    if (!showHeat || !heat || !res) { v.setCaseHeat(null); v.setThermal(null, null, null); return }
    const { lo, hi } = heat.scale
    v.setCaseHeat({ min: res.bounds.min, max: res.bounds.max, faces: Object.fromEntries(Object.entries(heat.faces).map(([f, x]) => [f, (x.in + x.out) / 2])) as Record<CaseFace, number>, spots: heat.spots, lo, hi })
    if (heat.board) v.setThermal(heat.board as unknown as ThermalResult, heat.board.field, new Map(heat.parts.map(p => [p.ref, p.t])), lo, hi, 0.9)
  }, [viewer, active, showHeat, heat, res, viewRev, mode]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { viewer?.setCaseHeat(null) }, [viewer])

  // Anzeige in der Hauptansicht
  const placingAddon = placing ? s.addons.find(a => a.id === placing) : undefined
  useEffect(() => {
    const v = viewer
    if (!v) return
    if (!active || !res) { v.setCase(null); v.setCaseGhost([]); v.setCaseMarks([]); v.onCasePick = null; return }
    const hideOwn = !!s.foreign && foreignPlaced
    v.setCase(hideOwn ? [] : res.parts, mode, res.size.h * 0.85 + 8)
    v.setCaseGhost(foreignPlaced ? [{ id: 'foreign', color: '#8fb3ff', opacity: s.foreign!.opacity, mesh: foreignPlaced }] : [])
    // Markierungen: Kollisionen (rot), Auswahl (blau)
    const errRefs = new Set([...res.checks.filter(c => c.level === 'error').flatMap(c => c.refs ?? []), ...(hits ?? []).map(h => h.ref)])
    const selRef = sel.kind === 'opening' ? res.openings.find(o => o.key === sel.key)?.ref : undefined
    v.setCaseMarks(res.boxes.filter(b => errRefs.has(b.ref) || b.ref === selRef).map(b => ({ ...b, color: errRefs.has(b.ref) ? '#ff4d4d' : '#4cc2ff' })))
    v.onCasePick = placingAddon ? (p, n) => {
      const face = faceFromNormal(n)
      const f = res.faces[face]
      const u = (p[0] - f.o[0]) * f.u[0] + (p[1] - f.o[1]) * f.u[1] + (p[2] - f.o[2]) * f.u[2]
      const vv = (p[0] - f.o[0]) * f.v[0] + (p[1] - f.o[1]) * f.v[1] + (p[2] - f.o[2]) * f.v[2]
      set({ addons: s.addons.map(a => a.id === placingAddon.id ? { ...a, face, u: Math.round(u), v: Math.round(vv) } : a) })
      setPlacing(null)
    } : null
  }, [viewer, active, res, mode, viewRev, foreignPlaced, hits, sel, placingAddon]) // eslint-disable-line react-hooks/exhaustive-deps
  // beim Betreten das ganze Gehäuse ins Bild
  const framed = useRef(false)
  useEffect(() => { if (!active) framed.current = false; else if (res && !framed.current && viewer) { const f = document.querySelector('.casefeat')?.getBoundingClientRect(), c = document.querySelector('.stage .canvas')?.getBoundingClientRect()
    viewer.viewCase(res.size, f && c ? f.right - c.left : 0); framed.current = true } }, [active, res, viewer])

  // ---------- Ausgabe ----------
  const title = board.name || 'Gehaeuse'
  const exportFile = useCallback(async (kind: '3mf' | 'stl' | 'step', part?: string, name?: string) => {
    try {
      const d = await ask<{ files: Uint8Array[] }>({ kind, board: { ...board, stepData: undefined }, settings: s, powers: known, addons: addonMeshes.map(m => ({ key: m.key, position: m.position.slice(), index: m.index.slice() })), part, title })
      const stem = `${safeName(title)}_${name ? safeName(name) : 'Gehaeuse'}`, bad = res?.checks.filter(c => c.level === 'error').length ?? 0, saved: string[] = []
      for (const [i, bytes] of d.files.entries()) {
        const at = await saveFile(d.files.length > 1 ? `${stem}_Platte${i + 1}.${kind}` : `${stem}.${kind}`, toDataUrl(bytes, 'model/' + kind), true)
        if (!at) break
        saved.push(at)
      }
      if (saved.length) onDone(`${savedText(saved)}${saved.length < d.files.length ? ` – ${d.files.length - saved.length} von ${d.files.length} Druckplatten fehlen noch` : ''}${bad ? ` – Achtung: Das Gehäuse hat ${bad} Fehler, siehe Prüfungen` : ''}`)
    } catch (e) { onNotice('Export fehlgeschlagen: ' + (e as Error).message) }
  }, [ask, board, s, known, addonMeshes, title, onNotice, onDone, res])
  const exportTest = useCallback(async (as: '3mf' | 'stl') => {
    try {
      const d = await ask<{ bytes: Uint8Array; info: string }>({ kind: 'test', board: { ...board, stepData: undefined }, settings: s, as })
      setTestInfo(d.info)
      const file = `${safeName(title)}_Passstueck.${as}`
      const at = await saveFile(file, toDataUrl(d.bytes, as === '3mf' ? 'model/3mf' : 'model/stl'), true)
      if (at) onDone(savedText([at]))
    } catch (e) { onNotice('Passstück fehlgeschlagen: ' + (e as Error).message) }
  }, [ask, board, s, title, onNotice, onDone])

  // ---------- STEP laden ----------
  const loadStep = useCallback(async (file: File, as: 'addon' | 'foreign') => {
    const at = now.current.proj
    let raw: Uint8Array, mesh: Mesh
    try { raw = new Uint8Array(await file.arrayBuffer()); mesh = await readStep(raw) } catch (e) { onNotice('STEP nicht lesbar: ' + (e as Error).message); return }
    // Das Einlesen dauert: eintragen in den Stand von jetzt, sonst ginge verloren, was inzwischen geändert wurde
    const { board, s, set, res, proj } = now.current
    if (proj !== at) { onNotice(`„${file.name}" nicht übernommen: Inzwischen ist ein anderes Projekt geöffnet.`); return }
    const key = newId(as === 'addon' ? 'case-addon:' : 'case-foreign:')
    setMeshes(x => new Map(x).set(key, mesh))
    const stepData = { ...(board.stepData ?? {}), [key]: packingOf(raw) ? raw : deflate(raw) }
    // nicht mehr gebrauchte STEP-Daten des Gehäuses entfernen
    const keep = new Set([...s.addons.map(a => a.key), key, ...(as === 'addon' && s.foreign ? [s.foreign.key] : [])])
    for (const k of Object.keys(stepData)) if (/^case-(addon|foreign):/.test(k) && !keep.has(k)) delete stepData[k]
    const name = file.name.replace(/\.(step|stp|stpz)$/i, '')
    if (as === 'addon') {
      const a: CaseAddon = { id: newId('a'), key, name, face: 'bottom', u: 0, v: 0, rot: 0, merge: false }
      set({ addons: [...s.addons, a] }, { stepData })
      setSel({ kind: 'addon', key: a.id }); setPlacing(a.id)
      onDone(`${name} geladen – auf eine Gehäusefläche klicken, um es zu setzen.`)
    } else {
      const c = res ? { x: (res.bounds.min[0] + res.bounds.max[0]) / 2, y: (res.bounds.min[1] + res.bounds.max[1]) / 2 } : { x: 0, y: 0 }
      set({ foreign: { key, name, dx: Math.round(c.x * 10) / 10, dy: Math.round(c.y * 10) / 10, dz: Math.round((res?.levels.z0 ?? -8) * 10) / 10, rx: 0, ry: 0, rz: 0, opacity: 0.35 } }, { stepData })
      setSel({ kind: 'foreign' })
    }
  }, [onNotice, onDone])

  const L = res?.levels
  // Alle Prüfungen samt Wärme; „So nicht drucken" gilt nur für den Körper
  const rows = res ? caseRows(res.checks, heat, heatErr) : [], counts = res ? caseCounts(rows) : null, bodyBad = res?.checks.filter(c => c.level === 'error') ?? []

  // ---------- Merkmalliste ----------
  const item = (k: Sel, label: ReactNode, sub?: ReactNode, sw?: ReactNode, cls = '') =>
    <div key={k.kind + (k.key ?? '')} className={'cfeat' + (sel.kind === k.kind && sel.key === k.key ? ' on' : '') + (cls ? ' ' + cls : '')} {...keys} aria-pressed={sel.kind === k.kind && sel.key === k.key} onClick={() => setSel(k)}>
      <span className="cl">{label}{sub && <small>{sub}</small>}</span>{sw}
    </div>
  const ov = (key: string): OpeningOverride => s.openings[key] ?? {}
  const setOv = (key: string, p: OpeningOverride) => set({ openings: { ...s.openings, [key]: { ...ov(key), ...p } } })
  const tallest = res?.boxes.find(b => b.ref === L?.tallest)
  const features = (
    <div className="casefeat" data-help="case" data-inset="l">
      <div className="cgrp">Aus der Platine</div>
      {item({ kind: 'board' }, 'Platine', res ? `${fmt(board.bbox.maxX - board.bbox.minX)} × ${fmt(board.bbox.maxY - board.bbox.minY)} × ${fmt(board.thickness, 2)} mm` : '')}
      {item({ kind: 'holes' }, 'Befestigungslöcher → Dome', res ? `${res.holes.filter(h => h.on).length} von ${res.holes.length}` : '')}
      {item({ kind: 'openings' }, 'Öffnungen', res ? `${res.openings.filter(o => o.on).length} von ${res.openings.length}` : '')}
      {item({ kind: 'tallest' }, 'Höchstes Bauteil', tallest ? `${tallest.ref} ${fmt(tallest.z1)} mm` : '–')}
      <div className="cgrp">Merkmale</div>
      {item({ kind: 'shell' }, 'Schale', `Wand ${fmt(s.wall, 2)} · Boden ${fmt(s.floor)} mm`)}
      {item({ kind: 'lid' }, 'Deckel', s.lid === 'screw' ? 'verschraubt' : res?.lidScrew ? 'verschraubt (kein Platz für Haken)' : 'Schnapphaken')}
      {res?.holes.map((h, i) => item({ kind: 'dome', key: h.key }, `Dom ${h.ref ?? i + 1}`, h.thread ? `${res.mount.mode === 'insert' ? res.mount.insertLabel : res.mount.mode === 'tapping' ? 'Kernloch' : 'aus'}` : 'Loch zu klein', <Switch on={h.on} onChange={on => set({ domes: { ...s.domes, [h.key]: { on } } })} />, h.on ? '' : 'off'))}
      {res?.openings.map(o => item({ kind: 'opening', key: o.key }, `${o.ref} ${o.what === 'terminal-top' ? 'Schrauben' : o.what === 'window' ? 'Fenster' : ''}`, `${o.marks?.map(m => m.text).join(' · ') ?? o.label}${o.kind === 'side' ? ' · Seite' : o.kind === 'bottom' ? ' · Boden' : ' · Deckel'}${o.mode === 'pipe' ? ' · Lichtleiter' : o.mode === 'cap' ? ' · Kappe' : ''}`, <Switch on={o.on} onChange={on => setOv(o.key, { on })} />, o.on ? '' : 'off'))}
      {item({ kind: 'vents' }, 'Lüftungsschlitze', s.ventsOn ? `${s.vents.length} ${s.vents.length === 1 ? 'Reihe' : 'Reihen'}` : 'aus', <Switch on={s.ventsOn} onChange={on => set({ ventsOn: on, vents: on && !s.vents.length && res ? res.ventSuggest : s.vents })} />)}
      {item({ kind: 'fan' }, 'Lüfter', s.fan?.on ? `${s.fan.size} mm · ${FACE_LABEL[s.fan.face]}` : 'aus', <Switch on={!!s.fan?.on} onChange={on => set({ fan: { size: 30, face: 'back', u: 0, v: 0, ...s.fan, on } })} />)}
      {(() => {
        const bad = heat?.checks.filter(c => c.level === 'error').length ?? 0, warn = heat?.checks.filter(c => c.level === 'warn').length ?? 0
        const sub = !heat ? 'rechnet …' : heat.totalPower <= 0 ? 'Leistung fehlt' : `Innenluft ${fmt(heat.air, 0)} °C${bad ? ` · ${bad} Fehler` : warn ? ` · ${warn} Hinweis${warn > 1 ? 'e' : ''}` : ''}`
        return <div key="heat" className={'cfeat' + (sel.kind === 'heat' ? ' on' : '') + (bad ? ' heaterr' : warn ? ' heatwarn' : '')} {...keys} aria-pressed={sel.kind === 'heat'} onClick={() => { setSel({ kind: 'heat' }); if (mode === 'closed') setMode('open') }}>
          <span className="cl">Wärme im Gehäuse<small>{sub}</small></span></div>
      })()}
      {s.cuts.map(c => item({ kind: 'cut', key: c.id }, 'Ausschnitt', `${FACE_LABEL[c.face]} · ${c.shape === 'circle' ? `Ø ${fmt(c.w)}` : `${fmt(c.w)} × ${fmt(c.h)}`} mm`))}
      <div className="cfeat add" {...keys} title="Freier Ausschnitt ohne Bauteil: Kabel, Anzeige an einer Leitung, eigener Schalter" onClick={() => { const c: CaseCut = { id: newId('c'), face: 'top', u: 0, v: 0, shape: 'rect', w: 20, h: 10 }; set({ cuts: [...s.cuts, c] }); setSel({ kind: 'cut', key: c.id }) }}>+ Ausschnitt</div>
      {s.texts.map(t => item({ kind: 'text', key: t.id }, `Text „${t.text}"`, `${FACE_LABEL[t.face]} · ${t.mode === 'raised' ? 'erhaben' : 'vertieft'}${t.separate ? ' · eigener Körper' : ''}`))}
      <div className="cfeat add" {...keys} onClick={() => { const t: CaseText = { id: newId('t'), text: board.name.slice(0, 16) || 'BoardLab', face: 'top', u: 0, v: 0, size: 6, rot: 0, depth: 0.6, mode: 'engraved', separate: false }; set({ texts: [...s.texts, t] }); setSel({ kind: 'text', key: t.id }) }}>+ Beschriftung</div>
      {item({ kind: 'feet' }, 'Gummifuß-Mulden', s.feet.on ? `${res?.bom.find(l => /^Gummifuß/.test(l.name))?.qty ?? 0} × Ø 7,9 mm` : 'aus', <Switch on={s.feet.on} onChange={on => set({ feet: { ...s.feet, on } })} />)}
      {item({ kind: 'tabs' }, 'Wandlaschen', s.tabs.on ? `Loch Ø ${fmt(s.tabs.hole)} mm` : 'aus', <Switch on={s.tabs.on} onChange={on => set({ tabs: { ...s.tabs, on } })} />)}
      {item({ kind: 'din' }, 'Hutschienen-Clip TS35', s.din.on ? 'eigenes Teil' : 'aus', <Switch on={s.din.on} onChange={on => set({ din: { on } })} />)}
      {s.addons.map(a => item({ kind: 'addon', key: a.id }, a.name, `${FACE_LABEL[a.face]} · ${a.merge ? 'vereinigt' : 'eigenes Teil'}${meshes.has(a.key) ? '' : ' · wird gelesen …'}`))}
      <label className="cfeat add" {...keys}>+ Anbauteil aus STEP laden …<input type="file" accept=".step,.stp,.stpz,.STEP,.STP,.STPZ" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void loadStep(f, 'addon'); e.target.value = '' }} /></label>
      {s.foreign ? item({ kind: 'foreign' }, 'Fremdes Gehäuse', `${s.foreign.name}${hits ? ` · ${hits.length} Kollision${hits.length === 1 ? '' : 'en'}` : ''}`)
        : <label className="cfeat add" {...keys} title="Ein eigenes, fertiges Gehäuse als STEP über die Platine legen und Kollisionen mit Bauteilen zeigen">+ Eigenes Gehäuse (STEP) prüfen …<input type="file" accept=".step,.stp,.stpz,.STEP,.STP,.STPZ" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void loadStep(f, 'foreign'); e.target.value = '' }} /></label>}
      <div className="cgrp">Ausgabe</div>
      {item({ kind: 'output' }, '3MF, STL, STEP, Passstück', res ? `${res.parts.length} Teile` : '')}
    </div>
  )

  // ---------- Einstellungen je Merkmal ----------
  const startNote = (k: keyof CaseSettings) => START_NOTES[k]
  const faceSel = (value: CaseFace, onChange: (f: CaseFace) => void) => <label className="field"><span>Fläche</span><select value={value} onChange={e => onChange(e.target.value as CaseFace)}>{(Object.keys(FACE_LABEL) as CaseFace[]).map(f => <option key={f} value={f}>{FACE_LABEL[f]}</option>)}</select></label>
  let detail: ReactNode = null
  const lidIns = insertById(s.lidInsert)
  switch (sel.kind) {
    case 'board': detail = <>
      <p className="hint">Das Gehäuse folgt der Platine: Umriss, Befestigungslöcher, Bauteilhöhen und Stecker werden bei jeder Änderung neu abgeleitet. Eigene Einstellungen bleiben an Bezeichner bzw. Lochlage gebunden.</p>
      {L && <table className="tbl"><tbody>
        <tr><td>Bauteile oben bis</td><td>{fmt(L.topParts, 2)} mm</td></tr>
        <tr><td>Bauteile unten bis</td><td>{fmt(L.bottomParts, 2)} mm</td></tr>
        <tr><td>Platine liegt auf</td><td>{fmt(-L.T - L.floorTop, 2)} mm über dem Boden</td></tr>
        <tr><td>Deckel innen</td><td>{fmt(L.lidInner, 2)} mm über der Platine</td></tr>
      </tbody></table>}</>; break
    case 'holes': detail = <>
      <p className="hint">Jedes Befestigungsloch bekommt einen Dom. Die Platine wird von oben verschraubt, die Schraube greift in einen eingeschmolzenen Gewindeeinsatz (oder formt ihr Gewinde selbst).</p>
      <div className="field"><span>Befestigung</span><Seg value={s.mount} options={[['insert', 'Einsatz'], ['tapping', 'gewindeformend'], ['none', 'keine']]} onChange={v => set({ mount: v })} /></div>
      {s.mount === 'insert' && <label className="field"><span>Einsatz</span><select value={s.insert} onChange={e => set({ insert: e.target.value })}><option value="">passend zum Loch{res?.mount.insertLabel ? ` (${res.mount.insertLabel})` : ''}</option>{INSERTS.map(i => <option key={i.id} value={i.id}>{i.label}</option>)}</select></label>}
      <Num label="Domwand" value={s.domeWall} onChange={v => set({ domeWall: v })} note={startNote('domeWall')} />
      <label className="check line" title="Nur ohne Dome: Rippen am Rand tragen die Platine, Gegenstücke im Deckel halten sie unten (0,15 mm Luft)"><input type="checkbox" checked={s.rest} onChange={e => set({ rest: e.target.checked })} />Auflagen am Rand, wenn nichts verschraubt ist</label>
      <label className="check line"><input type="checkbox" checked={s.ribs} onChange={e => set({ ribs: e.target.checked })} />Rippen zum Boden</label>
      <InsertTable current={res?.mount.insert} />
      {res?.pcbScrew && <p className="hint">Schraube: <b>{res.pcbScrew.count} × {res.pcbScrew.thread} × {res.pcbScrew.length}</b> {res.pcbScrew.norm}. {res.pcbScrew.note}.</p>}
      {s.mount === 'tapping' && <p className="hint">{TAPPING.origin.note}</p>}
    </>; break
    case 'dome': {
      const h = res?.holes.find(x => x.key === sel.key), dm = res?.domes.find(x => x.key === sel.key)
      detail = h ? <>
        <label className="check line"><input type="checkbox" checked={h.on} onChange={e => set({ domes: { ...s.domes, [h.key]: { on: e.target.checked } } })} />Dom an diesem Loch</label>
        <table className="tbl"><tbody>
          <tr><td>Loch in der Platine</td><td>Ø {fmt(h.drill, 2)} mm{h.thread ? ` → ${h.thread} (ISO 273 fein: ≥ ${fmt(SCREWS[h.thread].fine)} mm)` : ' – zu klein für M2'}</td></tr>
          {dm && <tr><td>Dom</td><td>Ø {fmt(dm.r * 2, 2)} mm, {fmt(dm.z1 - dm.z0, 2)} mm hoch</td></tr>}
          {dm && <tr><td>Aufnahme</td><td>Ø {fmt(dm.hole, 2)} mm, {fmt(dm.depth, 2)} mm tief{res?.mount.mode === 'insert' ? `, Fase ${fmt(INSERT_EXTRA.chamfer)} mm` : ''}</td></tr>}
        </tbody></table>
        <p className="hint">Einsatz mit dem Lötkolben (ca. 220–250 °C bei PETG, Startwert) senkrecht einschmelzen, bis er bündig ist. Die Tasche unter dem Einsatz nimmt verdrängtes Material auf.</p>
      </> : null; break
    }
    case 'tallest': detail = tallest ? <><p className="hint">{tallest.ref} ({tallest.label}, {tallest.value}) ist mit {fmt(tallest.z1, 2)} mm das höchste Bauteil. Der Deckel liegt {fmt(s.airTop)} mm darüber (Luft, einstellbar unter „Schale").</p>
      <table className="tbl"><thead><tr><th>Bauteil</th><th>Höhe mm</th><th>eigene Höhe</th></tr></thead><tbody>
        {[...res!.boxes].map(b => ({ b, h: b.side === 'top' ? b.z1 : -L!.T - b.z0 })).sort((p, q) => q.h - p.h).filter(({ b }, i) => i < 8 || s.heights[b.ref] !== undefined).map(({ b, h }) => <tr key={b.ref}>
          <td>{b.ref}<div className="sub">{b.label}{b.side === 'bottom' ? ', unten' : ''}</div></td><td>{fmt(h, 2)}{b.est && <div className="sub warn">geschätzt</div>}</td>
          <td><NumIn value={s.heights[b.ref]} optional min={0.1} max={200} step={0.5} label={`Eigene Höhe ${b.ref}`} onCommit={v => { const { [b.ref]: _, ...rest } = s.heights; set({ heights: v ? { ...rest, [b.ref]: v } : rest }) }} /></td></tr>)}
      </tbody></table>
      <p className="hint">Höhen stammen aus 3D-Modell, Datei, Name oder Baureihe; sonst sind sie geschätzt. Bei „geschätzt“ nachmessen und die Höhe über der Platine eintragen.</p></> : <p className="hint">Keine Bauteile.</p>; break
    case 'shell': detail = <>
      <Num label="Wand" value={s.wall} step={FDM.line} onChange={v => set({ wall: v })} note={startNote('wall')} />
      <p className="hint" style={{ marginTop: -4 }}>{fmt(s.wall / FDM.line, 2)} Linien à {fmt(FDM.line, 2)} mm{Math.abs(s.wall / FDM.line - Math.round(s.wall / FDM.line)) > 0.02 ? ' – kein ganzes Vielfaches' : ''}</p>
      <Num label="Boden" value={s.floor} step={0.2} onChange={v => set({ floor: v })} note={startNote('floor')} />
      <Num label="Deckel" value={s.top} step={0.2} onChange={v => set({ top: v })} note={startNote('top')} />
      <Num label="Spiel zur Platine" value={s.clearance} onChange={v => set({ clearance: v })} note={startNote('clearance')} />
      <div className="field" title="Rechteck: glatte Wände rund um die Platine. Kontur: folgt Aussparungen und runden Platinen. Automatisch: Rechteck, wenn die Platine es gut füllt und kein Stecker dadurch zu weit nach innen rückt."><span>Grundriss</span><Seg value={s.shape} options={[['auto', 'automatisch'], ['rect', 'Rechteck'], ['contour', 'Kontur']]} onChange={v => set({ shape: v })} /></div>
      <Num label="Kantenfase" value={s.edge} step={0.2} min={0} max={3} onChange={v => set({ edge: v })} note={startNote('edge')} />
      <Num label="Eckenradius außen" value={s.cornerR} step={0.5} onChange={v => set({ cornerR: v })} />
      <Num label="Luft über Bauteilen" value={s.airTop} step={0.5} onChange={v => set({ airTop: v })} note={startNote('airTop')} />
      <Num label="Luft unter der Platine" value={s.airBottom} step={0.5} onChange={v => set({ airBottom: v })} note={startNote('airBottom')} />
      <Num label="Beinchen-Überstand" value={s.pinLength} step={0.1} onChange={v => set({ pinLength: v })} note={startNote('pinLength')} />
      <label className="field"><span>Material</span><select value={s.material} onChange={e => set({ material: e.target.value as CaseSettings['material'] })}>{CASE_MATERIAL_IDS.map(m => <option key={m}>{m}</option>)}</select></label>
      <div className="field"><span>Farben</span><span className="row" style={{ gap: 6 }}><input type="color" value={s.colors.base} title="Unterschale" onChange={e => set({ colors: { ...s.colors, base: e.target.value } })} /><input type="color" value={s.colors.lid} title="Deckel" onChange={e => set({ colors: { ...s.colors, lid: e.target.value } })} /><input type="color" value={s.colors.accent} title="Schrift, Kappen" onChange={e => set({ colors: { ...s.colors, accent: e.target.value } })} /></span></div>
      <p className="hint">Startwerte für FDM mit 0,4-mm-Düse ({FDM.origin.note.replace(/^FDM mit 0,4-mm-Düse: /, '')}). Mit dem Passstück unter „Ausgabe" am eigenen Drucker prüfen.</p>
    </>; break
    case 'lid': detail = <>
      <div className="field"><span>Deckel</span><Seg value={s.lid} options={[['screw', 'verschraubt'], ['snap', 'Schnapphaken']]} onChange={v => set({ lid: v })} /></div>
      {s.lid === 'screw' && <label className="field"><span>Einsatz Säulen</span><select value={s.lidInsert} onChange={e => set({ lidInsert: e.target.value })}>{INSERTS.map(i => <option key={i.id} value={i.id}>{i.label}</option>)}</select></label>}
      <Num label="Trennung über Platine" value={s.split} step={0.5} onChange={v => set({ split: v })} note="0 = Oberseite der Platine; Stecker an der Kante werden dann von beiden Teilen umschlossen (stützenfrei)" />
      <Num label="Falzhöhe" value={s.lipH} step={0.5} onChange={v => set({ lipH: v })} />
      <Num label="Spiel im Falz" value={s.fit} step={0.05} onChange={v => set({ fit: v })} note={startNote('fit')} />
      {res?.lidScrew && <p className="hint">Deckelschrauben: <b>{res.columns.length} × {res.lidScrew.thread} × {res.lidScrew.length}</b> ISO 4762 in Säulen mit {lidIns?.label}. {res.lidScrew.note}.</p>}
      {s.lid === 'snap' && <p className="hint">Zwei Schnapphaken an den längsten gegenüberliegenden Wänden (Nase 0,5 mm, Startwert). Zum Öffnen mit einem flachen Schraubendreher durch das Fenster drücken.</p>}
      <p className="hint">Druckrichtung: Unterschale aufrecht, Deckel umgedreht (Oberseite aufs Bett) – beide ohne Stützmaterial.</p>
    </>; break
    case 'openings': detail = <>
      <Num label="Spiel an Öffnungen" value={s.openingClearance} onChange={v => set({ openingClearance: v })} note={startNote('openingClearance')} />
      <label className="check line" title="Vertiefung außen, damit das Gehäuse des Gegensteckers bis an die Buchse kommt. Maße der Stecker sind Richtwerte – das eigene Kabel nachmessen."><input type="checkbox" checked={s.pockets} onChange={e => set({ pockets: e.target.checked })} />Taschen für Gegenstecker</label>
      <label className="check line"><input type="checkbox" checked={s.labels.on} onChange={e => set({ labels: { ...s.labels, on: e.target.checked } })} />Schrift neben den Öffnungen</label>
      {s.labels.on && <>
        <Num label="Schrifthöhe" value={s.labels.size} step={0.5} min={2.8} max={12} onChange={v => set({ labels: { ...s.labels, size: v } })} note={startNote('labels')} />
        <Num label="Schrifttiefe" value={s.labels.depth} step={0.2} min={0.2} max={2} onChange={v => set({ labels: { ...s.labels, depth: v } })} />
        <label className="check line"><input type="checkbox" checked={s.labels.separate} onChange={e => set({ labels: { ...s.labels, separate: e.target.checked } })} />als farbige Einlage (Mehrfarbdruck)</label>
      </>}
      {res && res.openings.length > 0 && <table className="tbl cotab"><thead><tr><th>Bauteil</th><th>Schrift</th><th>Öffnung mm</th><th title="So weit sitzt die Steckfläche hinter der Außenwand; negativ: sie steht über">zurück</th></tr></thead><tbody>
        {res.openings.filter(o => o.what !== 'terminal-top').map(o => { const lost = o.marks?.find(m => !m.ok); return <tr key={o.key} className={o.on ? '' : 'off'}>
          <td><button className="link" onClick={() => setSel({ kind: 'opening', key: o.key })}>{o.ref}</button></td>
          <td title={lost?.why}>{!o.on ? 'aus' : !s.labels.on || ov(o.key).text === false ? 'ohne' : lost ? <span className="lost">{lost.text}: kein Platz</span> : o.marks?.map(m => m.text).join(' · ') ?? 'ohne'}</td>
          <td>{o.kind === 'side' ? `${fmt(o.width ?? 0)} × ${fmt(o.z1 - o.z0)}` : o.d ? `Ø ${fmt(o.d)}` : `${fmt((o.hl ?? 0) * 2)} × ${fmt((o.hw ?? 0) * 2)}`}</td>
          <td>{o.recess === undefined ? '–' : fmt(o.recess)}</td></tr> })}
      </tbody></table>}
      <p className="hint">Stecker, liegende Stiftleisten, Schalter und LEDs an der Kante bekommen eine Seitenöffnung aus Footprint und 3D-Körper. Stehende Stiftleisten an der Kante, Taster, Schiebeschalter und LEDs bekommen eine Öffnung im Deckel, Anzeigen ein Fenster, Leisten auf der Unterseite auf Wunsch eine Öffnung im Boden. Jede Öffnung lässt sich links abschalten und hat eine eigene Beschriftung.</p>
    </>; break
    case 'opening': {
      const o = res?.openings.find(x => x.key === sel.key)
      detail = o ? <>
        <label className="check line"><input type="checkbox" checked={o.on} onChange={e => setOv(o.key, { on: e.target.checked })} />Öffnung {o.kind === 'side' ? 'in der Wand' : o.kind === 'bottom' ? 'im Boden' : 'im Deckel'}</label>
        {o.what !== 'window' && o.kind !== 'bottom' && <><label className="field" title="Leer lassen heißt: keine Schrift. Vorschlag aus Netznamen, Wert und Bezeichner."><span>Beschriftung</span><input value={ov(o.key).label ?? o.marks?.map(m => m.text).join(' ') ?? o.label} onChange={e => setOv(o.key, { label: e.target.value })} /></label>
        {ov(o.key).label !== undefined && <button className="link" onClick={() => { const { label: _, ...rest } = ov(o.key); set({ openings: { ...s.openings, [o.key]: rest } }) }}>wieder den Vorschlag nehmen</button>}
        {s.labels.on && o.what !== 'terminal-top' && <label className="check line"><input type="checkbox" checked={ov(o.key).text !== false} onChange={e => setOv(o.key, { text: e.target.checked })} />Schrift auf das Gehäuse setzen</label>}</>}
        {o.marks?.filter(m => !m.ok).map((m, i) => <p key={i} className="hint warn">Schrift „{m.text}“ fehlt: {m.why}.</p>)}
        {o.recess !== undefined && <p className="hint">{o.recess <= 0 ? `Der Stecker steht ${fmt(-o.recess)} mm über die Wand.` : `Die Steckfläche sitzt ${fmt(o.recess)} mm hinter der Außenwand.`}{o.pocket ? ` Tasche ${fmt(o.pocket.w)} × ${fmt(o.pocket.h)} mm, ${fmt(o.pocket.depth)} mm tief, für ${o.pocket.what} (Richtwert, eigenes Kabel nachmessen).` : ''}</p>}
        <Num label="Spiel ringsum" value={o.clearance} step={0.05} onChange={v => setOv(o.key, { clearance: v })} />
        {o.what === 'led' && o.mode && <div className="field"><span>LED</span><Seg value={o.mode === 'pipe' ? 'pipe' : 'hole'} options={[['hole', 'Lichtloch'], ['pipe', 'Lichtleiter']]} onChange={v => setOv(o.key, { mode: v })} /></div>}
        {o.what === 'switch' && o.mode && <div className="field"><span>Taster</span><Seg value={o.mode === 'pass' ? 'pass' : 'cap'} options={[['pass', 'Durchführung'], ['cap', 'Tastenkappe']]} onChange={v => setOv(o.key, { mode: v })} /></div>}
        {o.what === 'terminal' && <label className="check line"><input type="checkbox" checked={!!o.strain} onChange={e => setOv(o.key, { strain: e.target.checked })} />Zugentlastung (Kabelbinderhalter unter der Öffnung)</label>}
        <p className="hint">{o.kind === 'side' ? `Seitenöffnung ${fmt(o.width ?? 0, 2)} × ${fmt(o.z1 - o.z0, 2)} mm` : o.d ? `Bohrung Ø ${fmt(o.d, 2)} mm` : `Ausschnitt ${fmt((o.hl ?? 0) * 2, 2)} × ${fmt((o.hw ?? 0) * 2, 2)} mm`}. {o.what === 'led' && o.mode === 'pipe' ? 'Der Lichtleiter reicht vom Deckel bis 0,3 mm über die LED und wird als eigenes Teil (klar/natur) gedruckt.' : ''}{o.what === 'switch' && o.mode === 'cap' ? 'Die Tastenkappe sitzt 0,2 mm über dem Taster, ein Kragen unter dem Deckel hält sie.' : ''}</p>
      </> : null; break
    }
    case 'cut': {
      const c = s.cuts.find(x => x.id === sel.key), up = (p: Partial<CaseCut>) => set({ cuts: s.cuts.map(x => x.id === sel.key ? { ...x, ...p } : x) })
      detail = c ? <>
        {faceSel(c.face, f => up({ face: f }))}
        <div className="field"><span>Form</span><Seg value={c.shape} options={[['rect', 'Rechteck'], ['circle', 'Kreis']]} onChange={v => up({ shape: v })} /></div>
        <Num label={c.shape === 'circle' ? 'Durchmesser' : 'Breite'} value={c.w} step={0.5} min={1} max={500} onChange={v => up({ w: v })} />
        {c.shape === 'rect' && <Num label="Höhe" value={c.h} step={0.5} min={1} max={500} onChange={v => up({ h: v })} />}
        <Num label="Lage u" value={c.u} step={1} onChange={v => up({ u: v })} />
        <Num label="Lage v" value={c.v} step={1} onChange={v => up({ v })} />
        <p className="hint">Freier Ausschnitt durch die Wand, Lage u/v ab Flächenmitte, von außen gesehen. Vor einer Deckelsäule endet er.</p>
        <button onClick={() => { set({ cuts: s.cuts.filter(x => x.id !== c.id) }); setSel({ kind: 'openings' }) }}>Ausschnitt entfernen</button>
      </> : null; break
    }
    case 'vents': detail = <>
      <label className="check line"><input type="checkbox" checked={s.ventsOn} onChange={e => set({ ventsOn: e.target.checked, vents: e.target.checked && !s.vents.length && res ? res.ventSuggest : s.vents })} />Lüftungsschlitze</label>
      <p className="hint">Vorschlag über den heißesten Bauteilen ({Object.keys(powers).length ? 'Leistung aus der Thermik' : 'Leistungsbauformen – für genauere Lage Verlustleistungen in der Thermik eintragen'}) und Zuluft unten: an der nächsten freien Seitenwand oder im Boden, an Wand und Hutschiene vorn und hinten. Öffnungen, Dome und Säulen bleiben frei. {res && !res.ventSuggest.length && 'Zurzeit kein Vorschlag: Es ist kein warmes Bauteil bekannt oder kein Platz frei. '}{res && res.ventSuggest.length > 0 && <button className="link" onClick={() => set({ ventsOn: true, vents: res.ventSuggest })}>Vorschlag übernehmen</button>} {!Object.keys(powers).length && <button className="link" onClick={goThermal}>zur Thermik</button>}</p>
      {s.vents.map((v, i) => <div key={v.id} className="cbox">
        <div className="row" style={{ justifyContent: 'space-between' }}><b>Reihe {i + 1}{v.auto ? ' (Vorschlag)' : ''}</b><button className="link" onClick={() => set({ vents: s.vents.filter(x => x.id !== v.id) })}>entfernen</button></div>
        {faceSel(v.face, f => set({ vents: s.vents.map(x => x.id === v.id ? { ...x, face: f, auto: false } : x) }))}
        {(['u', 'v', 'n', 'w', 'l', 'pitch'] as const).map(k => <Num key={k} label={{ u: 'Lage u', v: 'Lage v', n: 'Anzahl', w: 'Schlitzbreite', l: 'Schlitzlänge', pitch: 'Abstand' }[k]} unit={k === 'n' ? '' : 'mm'} step={k === 'n' ? 1 : 0.5} value={v[k]} onChange={val => set({ vents: s.vents.map(x => x.id === v.id ? { ...x, [k]: k === 'n' ? Math.max(1, Math.round(val)) : val, auto: false } : x) })} />)}
        <div className="field"><span>Richtung</span><Seg value={v.along} options={[['u', 'längs'], ['v', 'quer']]} onChange={a => set({ vents: s.vents.map(x => x.id === v.id ? { ...x, along: a } : x) })} /></div>
      </div>)}
      <button onClick={() => { const v: CaseVent = { id: newId('v'), face: 'top', u: 0, v: 0, n: 5, w: 1.6, l: 14, pitch: 3.6, along: 'u' }; set({ ventsOn: true, vents: [...s.vents, v] }) }}>+ Schlitzreihe</button>
      <p className="hint">Schlitze im Deckel drucken stützenfrei (Deckel liegt umgedreht); Seitenschlitze bis ca. 2 mm Breite überbrückt der Drucker. Die Wirkung auf die Temperatur steht unter „Wärme im Gehäuse“.</p>
    </>; break
    case 'heat': detail = <HeatPanel s={s} set={set} res={res} heat={heat} busy={heatBusy} err={heatErr} powers={powers} setPowers={setPowers} goThermal={goThermal} />; break
    case 'fan': detail = <>
      <label className="check line"><input type="checkbox" checked={!!s.fan?.on} onChange={e => set({ fan: { size: 30, face: 'back', u: 0, v: 0, ...s.fan, on: e.target.checked } })} />Lüfter-Ausschnitt</label>
      {s.fan && <>
        <label className="field"><span>Baugröße</span><select value={s.fan.size} onChange={e => set({ fan: { ...s.fan!, size: +e.target.value as FanSize } })}>{[25, 30, 40, 50, 60].map(n => <option key={n} value={n}>{n} × {n} mm</option>)}</select></label>
        {faceSel(s.fan.face, f => set({ fan: { ...s.fan!, face: f } }))}
        <Num label="Lage u" value={s.fan.u} step={1} onChange={v => set({ fan: { ...s.fan!, u: v } })} />
        <Num label="Lage v" value={s.fan.v} step={1} onChange={v => set({ fan: { ...s.fan!, v: v } })} />
        <div className="field"><span>Richtung</span><Seg value={s.fan.dir ?? 'out'} options={[['out', 'bläst hinaus'], ['in', 'bläst hinein']]} onChange={d => set({ fan: { ...s.fan!, dir: d } })} /></div>
        <div className="field"><span>Montage</span><Seg value={s.fan.mount ?? 'inside'} options={[['inside', 'innen'], ['outside', 'außen aufgesetzt']]} onChange={m => set({ fan: { ...s.fan!, mount: m } })} /></div>
        <div className="field"><span>Spannung</span><Seg value={String(s.fan.volt ?? 12) as '5' | '12' | '24'} options={[['5', '5 V'], ['12', '12 V'], ['24', '24 V']]} onChange={v => set({ fan: { ...s.fan!, volt: +v as 5 | 12 | 24 } })} /></div>
        <div className="field"><span>Drehzahl</span><Seg value={s.fan.speed ?? 'normal'} options={(['low', 'normal', 'high'] as FanSpeed[]).map(k => [k, SPEED_LABEL[k]] as [FanSpeed, string])} onChange={v => set({ fan: { ...s.fan!, speed: v } })} /></div>
        <label className="check line"><input type="checkbox" checked={!!s.fan.own} onChange={e => { const c = fanCurve({ ...s.fan!, own: undefined }); set({ fan: { ...s.fan!, own: e.target.checked ? { q: Math.round(c.qMax * 10) / 10, p: Math.round(c.pMax * 10) / 10, pel: Math.round(c.pel * 100) / 100 } : undefined } }) }} />Werte aus dem Datenblatt eintragen</label>
        {s.fan.own && <>
          <Num label="Volumenstrom max." unit="m³/h" value={s.fan.own.q} step={0.5} onChange={v => set({ fan: { ...s.fan!, own: { ...s.fan!.own!, q: Math.max(0.1, v) } } })} />
          <Num label="Druck max." unit="Pa" value={s.fan.own.p} step={1} onChange={v => set({ fan: { ...s.fan!, own: { ...s.fan!.own!, p: Math.max(0.1, v) } } })} note="1 mmH₂O = 9,81 Pa; 1 inH₂O = 249 Pa" />
          <Num label="Leistung" unit="W" value={s.fan.own.pel ?? 0} step={0.05} onChange={v => set({ fan: { ...s.fan!, own: { ...s.fan!.own!, pel: Math.max(0, v) } } })} />
        </>}
        {(() => { const c = fanCurve(s.fan!); return <p className="hint">Kennlinie{c.estimate ? ' (Schätzung)' : ''}: Q_max {fmt(c.qMax, 1)} m³/h, p_max {fmt(c.pMax, 1)} Pa, {fmt(c.pel, 2)} W – {c.src}. Linear zwischen beiden Punkten angenommen. Arbeitspunkt und Wirkung unter „Wärme im Gehäuse".</p> })()}
        <p className="hint">Runder Ausschnitt und vier Schraublöcher im üblichen Lochabstand (25 mm: 20, 30 mm: 24, 40 mm: 32, 50 mm: 40, 60 mm: 50 mm; Lochdurchmesser bei 50/60 mm Startwert 4,3 mm – am Datenblatt prüfen).</p>
      </>}
    </>; break
    case 'text': {
      const t = s.texts.find(x => x.id === sel.key)
      const up = (p: Partial<CaseText>) => set({ texts: s.texts.map(x => x.id === t!.id ? { ...x, ...p } : x) })
      detail = t ? <>
        <label className="field"><span>Text</span><input value={t.text} onChange={e => up({ text: e.target.value })} /></label>
        {faceSel(t.face, f => up({ face: f }))}
        <div className="field"><span>Art</span><Seg value={t.mode} options={[['engraved', 'vertieft'], ['raised', 'erhaben']]} onChange={v => up({ mode: v })} /></div>
        <label className="check line"><input type="checkbox" checked={t.separate} onChange={e => up({ separate: e.target.checked })} />eigener Körper (Mehrfarbdruck{t.mode === 'engraved' ? ': Einlage' : ''})</label>
        <Num label="Schrifthöhe" value={t.size} step={0.5} onChange={v => up({ size: v })} />
        <Num label="Tiefe/Höhe" value={t.depth} step={0.2} onChange={v => up({ depth: v })} />
        <Num label="Lage u" value={t.u} step={1} onChange={v => up({ u: v })} />
        <Num label="Lage v" value={t.v} step={1} onChange={v => up({ v: v })} />
        <Num label="Drehung" value={t.rot} unit="°" step={90} onChange={v => up({ rot: v })} />
        {t.face === 'top' && t.mode === 'raised' && <p className="hint warn">Der Deckel druckt mit der Oberseite auf dem Bett – erhabene Schrift oben braucht Stützen. Besser vertieft oder als Einlage.</p>}
        <p className="hint">Eingebaute Strichschrift (wie Bestückungsdruck), Strichbreite {fmt(Math.max(0.9, t.size * 0.14), 2)} mm (mind. 2 Linien). Lage u/v ab Flächenmitte, von außen gesehen.</p>
        <button onClick={() => { set({ texts: s.texts.filter(x => x.id !== t.id) }); setSel({ kind: 'shell' }) }}>Beschriftung löschen</button>
      </> : null; break
    }
    case 'feet': detail = <>
      <label className="check line"><input type="checkbox" checked={s.feet.on} onChange={e => set({ feet: { ...s.feet, on: e.target.checked } })} />Mulden für Gummifüße</label>
      <Num label="Abstand vom Rand" value={s.feet.inset} step={0.5} onChange={v => set({ feet: { ...s.feet, inset: v } })} />
      <p className="hint">{FOOT.origin.note}.</p>
    </>; break
    case 'tabs': detail = <>
      <label className="check line"><input type="checkbox" checked={s.tabs.on} onChange={e => set({ tabs: { ...s.tabs, on: e.target.checked } })} />Wandlaschen links und rechts</label>
      <Num label="Breite" value={s.tabs.width} step={1} onChange={v => set({ tabs: { ...s.tabs, width: v } })} />
      <Num label="Loch" value={s.tabs.hole} step={0.1} onChange={v => set({ tabs: { ...s.tabs, hole: v } })} />
      <p className="hint">Laschen 3 mm dick, bündig mit dem Boden – druckt flach ohne Stützen.</p>
    </>; break
    case 'din': detail = <>
      <label className="check line"><input type="checkbox" checked={s.din.on} onChange={e => set({ din: { on: e.target.checked } })} />Clip für Hutschiene TS 35</label>
      <p className="hint">Eigenes Teil, mit zwei gewindeformenden M3-Schrauben von innen durch den Boden befestigt. Es liegt beim Druck auf der Seite (Profil senkrecht, stützenfrei). Schienenmaß nach EN 60715; Hakenmaße und Federweg sind Startwerte – erst ein Stück drucken und auf der Schiene probieren. Einen eigenen Adapter (z. B. aus einer Modellbibliothek) besser als „Anbauteil aus STEP" setzen.</p>
    </>; break
    case 'addon': {
      const a = s.addons.find(x => x.id === sel.key)
      const up = (p: Partial<CaseAddon>) => set({ addons: s.addons.map(x => x.id === a!.id ? { ...x, ...p } : x) })
      const ext = a && meshes.get(a.key) ? meshExtent(meshes.get(a.key)!) : null
      detail = a ? <>
        <p className="hint">{a.name}{ext ? ` · ${fmt(ext[0])} × ${fmt(ext[1])} × ${fmt(ext[2])} mm` : ' · wird gelesen …'}</p>
        <div className="row"><button className={placing === a.id ? 'on' : ''} onClick={() => setPlacing(placing === a.id ? null : a.id)}>{placing === a.id ? 'Fläche anklicken …' : 'Fläche in 3D wählen'}</button><button onClick={() => up({ rot: ((a.rot + 90) % 360) as CaseAddon['rot'] })}>↻ 90°</button><button title="auf Flächenmitte und 1-mm-Raster einrasten" onClick={() => up({ u: Math.abs(a.u) < 3 ? 0 : Math.round(a.u), v: Math.abs(a.v) < 3 ? 0 : Math.round(a.v) })}>Einrasten</button></div>
        {faceSel(a.face, f => up({ face: f }))}
        <Num label="Lage u" value={a.u} step={0.5} onChange={v => up({ u: v })} />
        <Num label="Lage v" value={a.v} step={0.5} onChange={v => up({ v: v })} />
        <div className="field"><span>Verbindung</span><Seg value={a.merge ? 'm' : 's'} options={[['m', 'mit Gehäuse vereinigen'], ['s', 'eigenes Teil']]} onChange={v => up({ merge: v === 'm' })} /></div>
        <p className="hint">Die Unterseite des Modells (z = 0) liegt auf der gewählten Fläche, nach außen zeigend. Kollisionen mit Platine und Bauteilen erscheinen unter „Prüfungen".</p>
        <button onClick={() => { const stepData = { ...(board.stepData ?? {}) }; delete stepData[a.key]; set({ addons: s.addons.filter(x => x.id !== a.id) }, { stepData }); setSel({ kind: 'shell' }) }}>Anbauteil entfernen</button>
      </> : null; break
    }
    case 'foreign': {
      const f = s.foreign
      const up = (p: Partial<NonNullable<CaseSettings['foreign']>>) => set({ foreign: { ...f!, ...p } })
      detail = f ? <>
        <p className="hint">{f.name}: fremdes Gehäuse über die Platine gelegt. Bauteile, die es schneidet, sind rot markiert. Das eigene Gehäuse ist solange ausgeblendet.</p>
        <Num label="Verschieben X" value={f.dx} step={0.5} onChange={v => up({ dx: v })} />
        <Num label="Verschieben Y" value={f.dy} step={0.5} onChange={v => up({ dy: v })} />
        <Num label="Verschieben Z" value={f.dz} step={0.5} onChange={v => up({ dz: v })} />
        <div className="row">{(['rx', 'ry', 'rz'] as const).map(k => <button key={k} onClick={() => up({ [k]: ((f[k] + 90) % 360) as 0 })}>{k.toUpperCase().replace('R', 'um ')} +90° ({f[k]}°)</button>)}</div>
        <label className="field"><span>Deckkraft</span><input type="range" min={0.1} max={0.9} step={0.05} value={f.opacity} onChange={e => up({ opacity: +e.target.value })} /></label>
        <p className="hint">{hitsErr ? <span className="warn">Kollisionen nicht geprüft: {hitsErr}</span> : !foreignMesh ? 'Das Gehäuse wird eingelesen …' : hits === null ? 'Prüfe …' : hits.length ? <span className="warn">Kollision: {hits.map(h => h.ref).join(', ')}</span> : 'Keine Kollision mit Bauteilen oder der Platine (Bauteile als Quader aus Footprint und Höhe).'}</p>
        <button onClick={() => { const stepData = { ...(board.stepData ?? {}) }; delete stepData[f.key]; set({ foreign: undefined }, { stepData }); setSel({ kind: 'shell' }) }}>Fremdes Gehäuse entfernen</button>
      </> : null; break
    }
    case 'output': detail = <>
      {bodyBad.length > 0 && <p className="hint warn" role="alert"><b>So nicht drucken:</b> {bodyBad.slice(0, 3).map(c => c.detail).join(' ')}{bodyBad.length > 3 ? ` Dazu ${bodyBad.length - 3} weitere, siehe Prüfungen.` : ''}</p>}
      <div className="row"><button className="primary" disabled={!res} onClick={() => void exportFile('3mf')}>3MF (alle Teile)</button><button disabled={!res} title="Für Fusion 360 & Co., in Einbaulage wie der STEP der Platine. Rundungen sind ebene Facetten." onClick={() => void exportFile('step')}>STEP (alle Teile)</button></div>
      <p className="hint">Teile mit Namen und Farben, in Drucklage auf der Druckplatte verteilt; was nicht auf eine Platte mit 256 × 256 mm passt, kommt in eine weitere Datei. Schrift-Einlagen als Teil des Deckels bzw. der Unterschale (eigenes Filament wählbar). Aufbau nach der 3MF-Kernspezifikation (Objekte, Komponenten, Grundmaterial mit Farbe), wie ihn Bambu Studio und PrusaSlicer lesen; slicer-eigene Einstellungen (Filament je Teil, Druckprofil) stehen nicht darin.</p>
      <div className="row">{res?.parts.map(p => <button key={p.id} onClick={() => void exportFile('stl', p.id, p.name)}>STL {p.name}</button>)}</div>
      <h3>Passstück drucken</h3>
      <p className="hint">Kleiner Probekörper mit einem Dom samt Aufnahmebohrung und einem Wandstück mit dem Ausschnitt des ersten Steckers – zum Prüfen von Einsatz und Spiel, bevor das ganze Gehäuse druckt.</p>
      <div className="row"><button onClick={() => void exportTest('3mf')}>Passstück 3MF</button><button onClick={() => void exportTest('stl')}>Passstück STL</button></div>
      {testInfo && <p className="hint">{testInfo}</p>}
    </>; break
  }

  const bom = res?.bom ?? null
  const panel = (
    <div data-help="case">
      <h2>Gehäuse {busy && <small>rechnet …</small>}</h2>
      <div className="seg" style={{ marginBottom: 8 }}>{([['closed', 'Geschlossen'], ['open', 'Offen'], ['board', 'Platine']] as [CaseMode, string][]).map(([k, l]) => <button key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}</div>
      {res && <div className="csize"><b>{fmt(res.size.w)} × {fmt(res.size.d)} × {fmt(res.size.h)} mm</b><small>B × T × H außen · {res.parts.length} Teile</small>{overFull(res) && <small>mit Anbauten {overFull(res)}</small>}</div>}
      {err && <p className="hint warn">{err}</p>}
      {res?.notes.map((n, i) => <p key={i} className="hint warn">{n}</p>)}
      <div className="cdetail">{detail}</div>
      <h2>Prüfungen {counts && <>{counts.error > 0 && <span className="chip error">{counts.error} Fehler</span>}{counts.warn > 0 && <span className="chip warn">{counts.warn === 1 ? '1 Hinweis' : `${counts.warn} Hinweise`}</span>}{counts.unknown > 0 && <span className="chip info">{counts.unknown} nicht geprüft</span>}{!counts.error && !counts.warn && !counts.unknown && <span className="chip ok">alles ok</span>}</>}</h2>
      {res && (() => {
        // was zu tun ist, steht oben; das Bestandene bleibt nachlesbar
        const list = (l: CaseCheck[]) => <ul className="cchecks">{l.map((c, i) => <li key={i} className={LEVEL[c.level]}><span className={'chip ' + LEVEL[c.level]}>{LEVEL_TXT[c.level]}</span> <b>{c.title}</b><div>{c.detail}</div>{c.origin && <small className="corigin">Grundlage: {c.origin}</small>}</li>)}</ul>
        const rank = { error: 0, warn: 1, unknown: 2, ok: 3 }, open = rows.filter(c => c.level !== 'ok').sort((a, b) => rank[a.level] - rank[b.level]), good = rows.filter(c => c.level === 'ok')
        return <>{heatBusy && !!heat && <p className="hint">Wärme wird neu gerechnet …</p>}{open.length > 0 && list(open)}{good.length > 0 && <details className="cgood"><summary>{good.length} {good.length === 1 ? 'Prüfung' : 'Prüfungen'} in Ordnung</summary>{list(good)}</details>}</>
      })()}
      {bom && <>
        <h2>Stückliste Gehäuse <small><button className="link" onClick={() => void saveFile(`${safeName(title)}_Gehaeuse_Stueckliste.csv`, caseBomCsv(bom))}>CSV</button></small></h2>
        <table className="tbl"><tbody>{bom.map((l, i) => <tr key={i}><td>{l.qty}</td><td><b>{l.name}</b><div className="sub">{l.spec}</div></td></tr>)}</tbody></table>
        <p className="hint">Schrauben: {SCREW_ORIGIN.note}. Gewicht als Schätzung bei voller Füllung.</p>
      </>}
    </div>
  )
  const toOutput = () => { setSel({ kind: 'output' }); openPanel(); window.setTimeout(() => document.querySelector('.cdetail')?.scrollIntoView({ block: 'nearest' }), 60) }
  const overlay = active && res ? <div className="cbar" data-help="case">
    <div className="cdims">{fmt(res.size.w)} × {fmt(res.size.d)} × {fmt(res.size.h)} mm{busy ? ' · rechnet …' : ''}{placing ? ' · Fläche anklicken' : ''}</div>
    <button className="primary" onClick={toOutput} title="3MF zum Drucken, STL je Teil, STEP für Fusion und das Passstück">Ausgeben …</button>
  </div> : null
  return { features, panel, overlay, bom, size: res?.size }
}

/** Maß samt Laschen, Clip und Kappen, wenn es vom Gehäusekörper abweicht */
const overFull = (r: Pick<CaseResult, 'size' | 'full'>) => r.full.w - r.size.w > 0.5 || r.full.d - r.size.d > 0.5 || r.full.h - r.size.h > 0.5 ? `${fmtMm(r.full.w)} × ${fmtMm(r.full.d)} × ${fmtMm(r.full.h)} mm` : ''

function meshExtent(m: Mesh): [number, number, number] {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < m.position.length; i += 3) for (let k = 0; k < 3; k++) { const v = m.position[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v }
  return [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]
}
function faceFromNormal(n: [number, number, number]): CaseFace {
  const a = n.map(Math.abs), k = a.indexOf(Math.max(...a))
  return k === 2 ? (n[2] > 0 ? 'top' : 'bottom') : k === 1 ? (n[1] > 0 ? 'back' : 'front') : (n[0] > 0 ? 'right' : 'left')
}

/** Tabelle der Gewindeeinsätze mit Quelle */
function InsertTable({ current }: { current?: string }) {
  return <>
    <table className="tbl"><thead><tr><th>Einsatz</th><th>Bohrung</th><th>Länge</th><th>Wand</th></tr></thead>
      <tbody>{INSERTS.map(i => <tr key={i.id} className={i.id === current ? 'on' : ''} title={i.origin.note}><td>{i.label}{i.origin.src === 'startwert' && <span className="chip warn">Startwert</span>}</td><td>Ø {fmtMm(i.hole)}</td><td>{fmtMm(i.length)} (+{fmtMm(INSERT_EXTRA.pocket)})</td><td>≥ {fmtMm(i.minWall)}</td></tr>)}</tbody></table>
    <p className="hint">Quelle: {INSERTS[0].origin.note}. Ruthex: {INSERTS.find(i => i.origin.src === 'startwert')?.origin.note}. {INSERT_EXTRA.origin.note}.</p>
  </>
}

export type { CaseBomLine }
