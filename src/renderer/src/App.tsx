import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Vec2 } from '@core/model'
import { importBoard } from '@core/importBoard'
import { demoKicadPcb } from '@core/demo'
import { classify } from '@core/packages'
import { defaultThermalSettings, type ThermalResult, type ThermalSettings } from '@core/thermal/solver'
import { resolvePart, suggestHeatsink, heatsinkById, type PartLibrary, type ResolvedPart } from '@core/parts/resolve'
import { Viewer, type StepMeshData } from './three/viewer'
import { applyAuto, autoCandidates, findModels, type AutoModel } from './modelAuto'
import { defaultTransform, deleteModel, libModelKey, libraryPlacements, loadLibrary, saveModel, type LibraryModel, type ModelTransform } from './modelLibrary'
import { MASKS, type BoardStyle, type MaskColor } from './three/paint'
import { turboCss } from './three/colormap'
import { attachProject, backupClear, backupRead, backupWrite, backupWriteStrict, chatApi, initialBoardFile, ipcMessage, onLiveRequest, openBoardFile, saveFile, saveProjectAs, saveProjectFile, updateApi, type Backup, type ProjectLock } from './platform'
import { replacesProject } from '../../assistant/entwurf'
import { version as APP_VERSION } from '../../../package.json'
import { UpdateChip, UpdateDialog } from './updateDialog'
import type { UpdateStatus } from '../../update/types'
import { AssistantPanel, type AssistantHandle } from './assistantPanel'
import { LayoutEditor } from './layoutView'
import { isPowerDef } from '@core/schematic/schematic'
import { loadProject, saveProject } from '@core/edit/project'
import { boardStep, modelPlacement, rotZYX, type StepInstance } from '@core/export/step'
import { inflate } from 'pako'
import { SchematicEditor, type PlacingSymbol } from './schematicView'
import { emptyBoard } from '@core/schematic/toBoard'
import { NewProjectDialog } from './layerDialog'
import { CalcPanel, lastCalcTab, type CalcPreset, type CalcTab } from './calcPanel'
import { ViewPanel, ThermalPanel, ChecksPanel, BomPanel } from './panels'
import { FlowViewBar, PinsSection, CurrentResults, PinMenu, hoverLines, viaLoads, type CurMode } from './flowPanel'
import { planFlow, trackFlows, hitFlow, type NetTerms } from '@core/current/flow'
import { viaFlowInput } from '@core/current/ampacity'
import { netVoltages } from '@core/review/voltages'
import { flowCss } from './three/colormap'
import { STEPS, TAB_LABEL, TAB_HELP, TAB_WORDS, normalizeTab, legacyView, type Tab, type FlowView } from './tabs'
import { useCaseStudio } from './caseStudio'
import { EmcPanel, paintEmc } from './emcPanel'
import { ThermalMeasurePanel } from './thermalMeasurePanel'
import { MatePanel } from './matePanel'
import { withCalib, type CalibResult, type ThermalPoint } from '@core/thermal/measure'
import { paintNet } from './netPanel'
import { netIndexByName } from '@core/edit/netOverview'
import { colorsOnly, netRules, rulesOf } from '@core/rules'
import { MeasurePanel, type Probe, type ScopeData } from './measurePanel'
import { BringupPanel } from './bringupPanel'
import { DatasheetPanel } from './datasheetPanel'
import { SimPanel } from './simPanel'
import { ExpectPanel } from './expectPanel'
import type { CheckResult, ExpectRun } from '@core/review/expect'
import { buildCircuit, emptyConfig, type BuiltCircuit, type CircuitConfig } from '@core/circuit/build'
import type { FirmwareRun } from '@core/firmware/cosim'
import { transpile } from '@core/firmware/transpile'
import { simChecks } from '@core/circuit/measure'
import { autoPowers, effectivePowers, userFromEffective } from '@core/thermal/autoPower'
import { analyzeEmc, type EmcResult } from '@core/emc/analyze'
import { KICAD_3D_DIR, kicadModelRel, kicadPlacements, previewBoard, type LibFootprint } from '@core/library/kicadLib'
import { easyedaKey, easyedaPlacements, isEasyedaModel } from '@core/library/online'
import { LibraryBrowser } from './libraryPanel'
import { HelpView } from './help/HelpView'
import { TourOverlay } from './help/Tour'
import { tourById } from './help/tours'
import { contextTopic } from './help/context'
import { CommandPalette, type Command } from './commandPalette'
import { Icon } from './icons'
import { useTheme, THEME_LABEL } from './theme'
import { runDrc } from '@core/drc'
import { designReviewSplit } from '@core/review/review'
import { defaultCurrentSettings, type CurrentResult, type CurrentSettings } from '@core/current/solver'

export type { Tab }
const NO_FINDINGS: import('@core/checks').Finding[] = []
/** Platzhalter, solange keine Platine geladen ist (Hooks laufen immer) */
const EMPTY_BOARD: Board = { name: '', source: 'boardlab', thickness: 1.6, copperLayers: [], copperThickness: {}, outline: [], bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: [], warnings: [] }
const DEMO_FILE = 'Demo Motortreiber.kicad_pcb'
const DEMO_POWER: Record<string, number> ={ Q1: 1.2, Q2: 1.2, R1: 0.9, U2: 0.7, U1: 0.15, U3: 0.1, D3: 0.3 }
const fmt = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
/** Hinweis zu einer fremden Sperre: wer die Datei seit wann offen hat */
const lockText = (l: ProjectLock) => {
  // opened: seit wann offen; since ist nur das letzte Lebenszeichen (ältere Sperren kennen nur since)
  const t = new Date(l.opened ?? l.since), today = t.toDateString() === new Date().toDateString()
  const when = today ? t.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr' : t.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })
  return `Diese Datei ist seit ${when} auf ${l.host}${l.user ? ` (${l.user})` : ''} geöffnet – wer zuletzt speichert, überschreibt den Stand des anderen.`
}

/** Unterscheiden sich zwei Stände nur in Netz-/Klassenfarben? Dann bleiben Rechenergebnisse gültig. */
/** Unterscheiden sich zwei Stände nur in den Gehäuse-Einstellungen (und deren STEP-Daten)? Platine und Rechnungen bleiben dann gültig. */
const caseOnly = (a: Board, b: Board) => a !== b && (Object.keys({ ...a, ...b }) as (keyof Board)[]).every(k => k === 'case' || k === 'stepData' || k === 'bringup' || k === 'checks' || k === 'waivers' || a[k] === b[k])
const viewOnly = (a: Board, b: Board) => caseOnly(a, b) ||
  a.rules !== b.rules && (Object.keys({ ...a, ...b }) as (keyof Board)[]).every(k => k === 'rules' || a[k] === b[k]) && colorsOnly(rulesOf(a), rulesOf(b))

/** Temperaturfeld des Wärmebilds: höchster Wert aller Lagen (−1) oder ein Feld des Lagenmodells */
function heatFieldOf(r: ThermalResult, field: number, steady: boolean, frame: number): Float32Array {
  if (field < 0 || !r.layerFrames || field >= r.layerFrames.length) return steady ? r.steady : r.frames[frame]
  return steady ? r.layerSteady[field] : r.layerFrames[field][frame]
}

export function App() {
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer>()
  const worker = useRef<Worker>()
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState('')
  const [tab, setTabRaw] = useState<Tab>('view')
  /** Schritt „Strom & Wärme": was die Ansicht zeigt */
  const [flowView, setFlowView] = useState<FlowView>('strom')
  /** Schritt wechseln; alte Kennungen (thermal, current) führen in „Strom & Wärme" mit passender Ansicht */
  const setTab = useCallback((k: Tab | string) => { const v = legacyView(k); if (v) setFlowView(v); setTabRaw(normalizeTab(k)) }, [])
  // Bauteil, das die andere Ansicht zeigen soll: „Bezeichner␀Zähler" – der Zähler macht jede Anforderung neu, sonst ließe
  // sich dasselbe Bauteil kein zweites Mal holen (gleicher Zustand = kein Effekt)
  const [probe, setProbeKey] = useState('')
  const probeN = useRef(0)
  const setProbe = useCallback((ref: string) => setProbeKey(`${ref}\u0000${++probeN.current}`), [])
  const [spot, setSpot] = useState<{ at?: Vec2; ref?: string; n: number } | null>(null)
  /** In der Netzübersicht hervorgehobenes Netz (Name wie in board.nets); gilt im Layout und in der 3D-Ansicht */
  const [netFocus, setNetFocus] = useState('')
  const [style, setStyle] = useState<BoardStyle>({ mask: 'green', finish: 'enig' })
  const [showParts, setShowParts] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)
  const [powers, setPowers] = useState<Record<string, number>>({})
  const [settings, setSettings] = useState<ThermalSettings>(defaultThermalSettings)
  const [result, setResult] = useState<ThermalResult | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [frame, setFrame] = useState(0)
  const [steady, setSteady] = useState(true)
  /** Feld des Wärmebilds: −1 = höchster Wert über alle Lagen, sonst Index in result.fields */
  const [heatField, setHeatField] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [opacity, setOpacity] = useState(0.86)
  const [drag, setDrag] = useState(false)
  const [libOpen, setLibOpen] = useState(false)
  // Rechner (Schublade rechts); Bibliothek und Rechner schließen sich gegenseitig
  const [calc, setCalc] = useState<CalcTab | null>(null)
  const [calcPreset, setCalcPreset] = useState<CalcPreset | null>(null)
  useEffect(() => { if (libOpen) setCalc(null) }, [libOpen])
  // Vorschau eines Bibliotheksteils: die zuvor geladene Platine bleibt zum Zurückkehren erhalten
  const [back, setBack] = useState<Board | null>(null)
  const backRef = useRef<Board | null>(null)
  backRef.current = back
  const [preview, setPreview] = useState(false)
  // Layout-Editor: frühere und rückgängig gemachte Stände der Platine
  const [past, setPast] = useState<Board[]>([])
  const [future, setFuture] = useState<Board[]>([])
  const [viewRev, setViewRev] = useState(0)
  const [placing, setPlacing] = useState<LibFootprint | null>(null)
  // Schaltplan: Symbol am Mauszeiger; Bauteil, das gerade einen Footprint aus der Bibliothek bekommt
  const [placingSym, setPlacingSym] = useState<PlacingSymbol | null>(null)
  const [fpFor, setFpFor] = useState<string | null>(null)
  const shownBoard = useRef<Board | null>(null)
  const editBoardRef = useRef<(b: Board, o?: { view?: boolean }) => void>(() => undefined)
  // Hilfe (F1) und geführtes Tutorial
  const [help, setHelp] = useState<string | null>(null)
  const [tour, setTour] = useState<string | null>(null)
  const [palette, setPalette] = useState(false)
  const saveKey = useRef<(as: boolean) => void>(() => undefined)
  const ctx = useRef({ tab, board: false, lib: false, help: false })
  ctx.current = { tab, board: !!board, lib: libOpen, help: help !== null }
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault(); e.stopPropagation()
        const c = ctx.current
        setHelp(c.help ? null : contextTopic(c.tab, c.board, c.lib))
      } else if (e.key === 'Escape' && ctx.current.help) { e.preventDefault(); e.stopPropagation(); setHelp(null) }
      else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); setPalette(p => !p) }
      // Strg+S speichert, Strg+Umschalt+S fragt immer nach dem Ort – überall, nicht nur in Schaltplan und Layout
      // (hier abgefangen, damit die Editoren nicht zusätzlich speichern). In Eingabefeldern bleibt es wie dort: nichts.
      else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        const el = e.target as HTMLElement | null
        if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return
        e.preventDefault(); e.stopPropagation()
        // gedrückt gehaltene Taste: nur der erste Anschlag speichert
        if (!e.repeat) saveKey.current(e.shiftKey)
      }
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])
  const readJson = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? '') as T } catch { return d } }
  const [lib, setLib] = useState<PartLibrary>(() => readJson('boardlab:parts', {}))
  const [sinks, setSinks] = useState<Record<string, string>>({})
  const [baseline, setBaseline] = useState<ThermalResult | null>(null)
  // Ströme (Schritt „Strom & Wärme"): Anschlüsse je Netz, Ergebnisse aller gerechneten Netze
  const curWorker = useRef<Worker>()
  const [curTerms, setCurTerms] = useState<NetTerms>({})
  const [curSettings] = useState<CurrentSettings>(defaultCurrentSettings)
  const [curResults, setCurResults] = useState<CurrentResult[]>([])
  const [curErrors, setCurErrors] = useState<{ net: string; message: string }[]>([])
  /** Vorgaben, mit denen zuletzt gerechnet wurde (zum Erkennen veralteter Ergebnisse) */
  const [curSig, setCurSig] = useState('')
  const [curProgress, setCurProgress] = useState<number | null>(null)
  const [curMode, setCurMode] = useState<CurMode>('j')
  const [curLayer, setCurLayer] = useState('outer')
  const [curFlow, setCurFlow] = useState(true)
  const [flowSel, setFlowSel] = useState('')
  const [flowTip, setFlowTip] = useState<{ x: number; y: number; lines: string[] } | null>(null)
  const [pinMenu, setPinMenu] = useState<{ ref: string; pad: string; net: string; x: number; y: number } | null>(null)
  const [joule, setJoule] = useState(true)
  const [stepMeshes, setStepMeshes] = useState<Map<string, StepMeshData[]>>(new Map())
  const stepSrc = useRef(new Map<string, { data: Uint8Array; compressed: boolean; norm?: [number, number, number]; shift?: [number, number, number] }>())
  const [modelStatus, setModelStatus] = useState('')
  const [realModels, setRealModels] = useState(true)
  const [modelLib, setModelLib] = useState<Record<string, LibraryModel>>({})
  useEffect(() => { loadLibrary().then(setModelLib) }, [])
  // nur Dateiwechsel lösen neues Einlesen aus, nicht das Verschieben/Drehen eines Modells
  const libSig = Object.values(modelLib).map(m => `${m.key}|${m.file}|${m.bytes.length}`).sort().join(';')
  const assignModel = useCallback(async (footprint: string, file: File | null, tf?: ModelTransform) => {
    const key = libModelKey(footprint)
    if (!file && !tf) { await deleteModel(key); setModelLib(l => { const n = { ...l }; delete n[key]; return n }); return }
    const cur = modelLib[key]
    const m: LibraryModel = { key, file: file ? file.name : cur.file, bytes: file ? new Uint8Array(await file.arrayBuffer()) : cur.bytes, tf: tf ?? cur?.tf ?? defaultTransform() }
    await saveModel(m); setModelLib(l => ({ ...l, [key]: m }))
  }, [modelLib])
  const [emc, setEmc] = useState<EmcResult | null>(null)
  /** Rechenergebnisse, die eine Änderung verworfen hat: die Prüfung zeigt „veraltet – neu rechnen" statt „fehlt noch" */
  const [staleRes, setStaleRes] = useState<{ thermal?: boolean; emc?: boolean }>({})
  const haveRes = useRef({ thermal: false, emc: false })
  haveRes.current = { thermal: !!result, emc: !!emc }
  useEffect(() => { if (result) setStaleRes(s => s.thermal ? { ...s, thermal: false } : s) }, [result])
  useEffect(() => { if (emc) setStaleRes(s => s.emc ? { ...s, emc: false } : s) }, [emc])
  const [emcNet, setEmcNet] = useState<number | null>(null)
  const [emcLoop, setEmcLoop] = useState<string | null>(null)
  // Messen / Schaltungssimulation
  const simWorker = useRef<Worker>()
  const liveBuf = useRef<{ t: Float32Array; v: Float32Array[]; i: Float32Array[]; p: Float32Array }[]>([])
  const keepLive = useRef(false)
  const [simCfg, setSimCfg] = useState<CircuitConfig>(emptyConfig())
  /** Messen: Simulation, Soll/Ist-Prüfungen oder Inbetriebnahme-Checkliste */
  const [measureView, setMeasureView] = useState<'sim' | 'circuit' | 'checks' | 'bringup' | 'datasheets'>(() => { const v = localStorage.getItem('boardlab:measureView'); return v === 'bringup' || v === 'circuit' || v === 'checks' || v === 'datasheets' ? v : 'sim' })
  useEffect(() => { localStorage.setItem('boardlab:measureView', measureView) }, [measureView])
  const [simData, setSimData] = useState<ScopeData | null>(null)
  const [simPower, setSimPower] = useState<Record<string, number> | null>(null)
  const [simRunning, setSimRunning] = useState(false)
  const [simLive, setSimLive] = useState(false)
  const [simFailed, setSimFailed] = useState(0)
  const [windowMs, setWindowMs] = useState(20)
  const [probes, setProbes] = useState<Probe[]>([])
  const [red, setRed] = useState('')
  const [black, setBlack] = useState('')
  const nextProbe = useRef<'red' | 'black'>('red')
  const [fwSrc, setFwSrc] = useState('')
  const [fwOn, setFwOn] = useState(false)
  const [serial, setSerial] = useState<string[]>([])
  const [fwError, setFwError] = useState('')

  const pkgs = useMemo(() => board ? new Map(board.footprints.map(f => [f.ref, classify(f)])) : new Map(), [board])
  const resolveAll = useCallback((s: Record<string, string>) => {
    const m = new Map<string, ResolvedPart>()
    if (board) for (const f of board.footprints) { const pk = pkgs.get(f.ref); if (f.ref && pk) m.set(f.ref, resolvePart(f, pk, lib, s[f.ref])) }
    return m
  }, [board, pkgs, lib])
  const resolved = useMemo(() => resolveAll(sinks), [resolveAll, sinks])
  useEffect(() => { localStorage.setItem('boardlab:parts', JSON.stringify(lib)) }, [lib])
  useEffect(() => { if (board) localStorage.setItem('boardlab:sinks:' + board.name, JSON.stringify(sinks)) }, [sinks, board])

  useEffect(() => {
    const v = new Viewer(host.current!)
    v.onSelect = ref => handlers.current.select(ref)
    v.onPickNet = net => handlers.current.pick(net)
    viewer.current = v
    ;(window as unknown as { __viewer: Viewer }).__viewer = v
    return () => v.dispose()
  }, [])

  /** Stand, der dem zuletzt geöffneten bzw. gespeicherten entspricht – alles andere ist ungespeichert */
  const [clean, setClean] = useState<Board | null>(null)
  /** Während einer Bibliotheks-Vorschau: gespeicherter Stand des geparkten Projekts – bleibt es ungespeichert, wird es weiter gesichert */
  const [backClean, setBackClean] = useState<Board | null>(null)
  const [backup, setBackup] = useState<Backup | null>(null)
  /** Beiseitegelegtes Projekt (eigener Sicherungsplatz, z. B. während des Tutorials geparkt und dann abgestürzt/geschlossen) */
  const [parked, setParked] = useState<Backup | null>(null)
  /** zählt jedes übernommene Projekt hoch: Editoren und Dialoge starten dann frisch, auch bei gleichem Platinennamen */
  const [proj, setProj] = useState(0)
  useEffect(() => { void backupRead().then(setBackup); void backupRead('parked').then(setParked) }, [])
  /** docSeq der Demo-Platine eines laufenden Tutorials: die Demo wird nicht gesichert (der Platz gehört der echten Arbeit) */
  const tourDemoDoc = useRef<number | null>(null)
  /** Datei des offenen Projekts (nur Desktop): dorthin schreibt Strg+S ohne Dialog. null: importiert, neu, Demo, Sicherung */
  const [filePath, setFilePath] = useState<string | null>(null)
  /** Fremde Sperre dieser Datei: jemand anderes hat sie offen. Strg+S fragt dann einmal nach. */
  const [lock, setLock] = useState<ProjectLock | null>(null)
  const [lockHidden, setLockHidden] = useState(false)
  const lockConfirmed = useRef(false)
  const attachSeq = useRef(0)
  /** filePath ohne Verzögerung durch das Rendern – für Abläufe, die nach einem await oder mehrmals vor dem nächsten Rendern laufen */
  const filePathRef = useRef<string | null>(null)
  /** zählt jedes Mal hoch, wenn ein anderes Dokument offen ist (geöffnet, neu, vom Assistenten ersetzt, Rückgängig über so einen Wechsel) */
  const docSeq = useRef(0)
  /** Das offene Projekt gehört jetzt zu path (oder zu keiner Datei): der Hauptprozess sperrt sie bzw. gibt die alte Sperre frei */
  const attach = useCallback((path: string | null) => {
    const n = ++attachSeq.current
    docSeq.current++
    filePathRef.current = path
    setFilePath(path); setLock(null); setLockHidden(false); lockConfirmed.current = false
    void attachProject(path).then(l => { if (attachSeq.current === n) setLock(l) })
  }, [])
  /**
   * Stellen in der Rückgängig-Liste, an denen der Assistent das Projekt durch ein anderes ersetzt hat: last ist der
   * letzte Stand des alten, first der erste des neuen Dokuments. Dazu je Seite Datei und gespeicherter Stand – geht
   * Strg+Z oder Strg+Y über so eine Stelle, wechselt der Dateibezug mit. Sonst schriebe Strg+S das alte Projekt in die
   * Datei des neuen (oder umgekehrt).
   */
  const docEdges = useRef<{ last: Board; first: Board; fileA: string | null; cleanA: Board | null; fileB: string | null; cleanB: Board | null }[]>([])
  const adopt = useCallback((b: Board, presetPower?: Record<string, number>) => {
    {
      setClean(b); setProj(p => p + 1)
      setError(''); setResult(null); setSelected(null); setFrame(0); setPlaying(false)
      let pw = presetPower ?? {}
      if (!presetPower) try { pw = JSON.parse(localStorage.getItem('boardlab:power:' + b.name) ?? '{}') } catch { /* leer */ }
      setPowers(pw)
      setSinks(presetPower ? {} : readJson('boardlab:sinks:' + b.name, {}))
      setBaseline(null)
      simWorker.current?.terminate(); setSimLive(false); setSimRunning(false); setSimData(null); setSimPower(null); setProbes([]); setRed(''); setBlack('')
      setSimCfg({ ...emptyConfig(), ...readJson<Partial<CircuitConfig>>('boardlab:sim:' + b.name, {}) })
      const fw = readJson<{ src: string; on: boolean }>('boardlab:fw:' + b.name, { src: '', on: false })
      setFwSrc(fw.src); setFwOn(fw.on); setSerial([]); setFwError('')
      setCurResults([]); setCurErrors([]); setCurSig(''); setFlowSel(''); setPinMenu(null); setFlowTip(null); setEmc(null); setEmcNet(null); setStaleRes({}); setChkRun(null); setChkBusy(false); chkWorker.current?.terminate()
      // Speicherformat wie bisher; leere Netzlisten (früher Vorbelegung bei der Netzwahl) fallen weg
      setCurTerms(Object.fromEntries(Object.entries(readJson<NetTerms>('boardlab:current:' + b.name, {}) ?? {}).filter(([, l]) => Array.isArray(l) && l.length)))
      setPast([]); setFuture([]); setNetFocus(''); docEdges.current = []
      setBoard(b)
    }
  }, [])
  /** path: Datei aus dem Öffnen-Dialog bzw. Startdatei – nur eine .boardlab-Datei wird beim Speichern direkt überschrieben */
  const load = useCallback((name: string, bytes: Uint8Array, presetPower?: Record<string, number>, path?: string) => {
    try {
      adopt(importBoard(name, bytes), presetPower); setPreview(false); setBack(null); setLibOpen(false)
      attach(path && /\.boardlab$/i.test(path) ? path : null)
    } catch (e) { setError((e as Error).message) }
  }, [adopt, attach])
  const showLibPart = useCallback((lf: LibFootprint) => {
    if (!preview) {
      setBack(board); setBackClean(clean)
      // Die Sicherung wenige Sekunden nach der letzten Änderung entfällt mit der Vorschau – Ungespeichertes gleich sichern
      if (board && board !== clean && tourDemoDoc.current !== docSeq.current) void backupWrite(board.name, saveProject(board))
    }
    adopt(previewBoard(lf), {}); setPreview(true); setLibOpen(false); setTab('view')
  }, [adopt, board, clean, preview])
  // Zurück zum Projekt: ungespeichert bleibt ungespeichert (adopt allein hielte es für gespeichert)
  const goBack = useCallback(() => { if (back) { adopt(back); setClean(backClean) } else setBoard(null); setPreview(false); setBack(null) }, [adopt, back, backClean])

  // Im Layout-Reiter wird die 3D-Ansicht nicht bei jedem Schritt neu aufgebaut, sondern erst beim Verlassen
  const inLayout = tab === 'layout' || tab === 'schematic'
  useEffect(() => {
    if (!board || inLayout || shownBoard.current === board) return
    // nur Gehäuse geändert: 3D-Platine bleibt, Kamera auch
    if (shownBoard.current && caseOnly(shownBoard.current, board)) { shownBoard.current = board; return }
    shownBoard.current = board; viewer.current?.setBoard(board, style); setViewRev(r => r + 1)
  }, [board, inLayout]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (board) viewer.current?.setStyle(style) }, [style]) // eslint-disable-line react-hooks/exhaustive-deps
  // Welche Modelle gebraucht werden, ändert sich beim Verschieben oder Verdrahten nicht – dann auch nichts neu einlesen
  const modelSig = useMemo(() => board ? [board.name, ...(board.models3d ?? []).map(m => m.key), ...board.footprints.map(f => f.ref + '|' + f.lib + '|' + (f.models[0]?.path ?? ''))].join(';') : '', [board])
  // Echte 3D-Modelle: eingebettete STEP-Dateien im Hintergrund einlesen
  useEffect(() => {
    setStepMeshes(new Map()); setModelStatus('')
    const emb = board?.models3d ? [...new Set(board.models3d.map(m => m.key))].filter(k => board.stepData?.[k]) : []
    const own = board ? [...new Set(board.footprints.map(f => libModelKey(f.lib)))].filter(k => modelLib[k]) : []
    if (!board) return
    // Modelle aus der KiCad-Bibliothek für Bauteile, die weder ein eigenes noch ein eingebettetes Modell haben
    const taken = new Set<string | undefined>([...(board.models3d ?? []).map(m => m.ref), ...board.footprints.filter(f => modelLib[libModelKey(f.lib)]).map(f => f.ref)])
    const kic = [...new Set(board.footprints.filter(f => f.ref && !taken.has(f.ref)).map(f => kicadModelRel(f.models[0]?.path ?? '')).filter(Boolean))]
    // Modelle von EasyEDA (Bauteile aus der Online-Bibliothek), je Drehung einmal
    const ee = new Map(board.footprints.filter(f => f.ref && !taken.has(f.ref) && isEasyedaModel(f.models[0]?.path)).map(f => [easyedaKey(f.models[0]), f.models[0]]))
    if (!emb.length && !own.length && !kic.length && !ee.size) return
    let dead = false, w: Worker | undefined
    ;(async () => {
      const fetched = [...await Promise.all(kic.map(async rel => {
        try { const r = await fetch(`/lib/${KICAD_3D_DIR}/${rel.split('/').map(encodeURIComponent).join('/')}.step`); return r.ok ? { key: 'kicad:' + rel, data: new Uint8Array(await r.arrayBuffer()), compressed: false } : null } catch { return null }
      })), ...await Promise.all([...ee].map(async ([key, m]) => {
        try { const r = await fetch('/ext/model?uuid=' + m.path.slice(8)); return r.ok ? { key, data: new Uint8Array(await r.arrayBuffer()), compressed: false, norm: m.rotate } : null } catch { return null }
      }))].flatMap(m => m ? [m] : [])
      if (dead) return
      const models = [...emb.map(k => ({ key: k, data: board.stepData![k], compressed: true })), ...own.map(k => ({ key: 'lib:' + k, data: modelLib[k].bytes, compressed: false })), ...fetched]
      if (!models.length) return
      // Für den STEP-Export: Rohdaten behalten
      stepSrc.current = new Map(models.map(m => [m.key, { data: m.data, compressed: m.compressed, norm: (m as { norm?: [number, number, number] }).norm }]))
      w = new Worker(new URL('./stepWorker.ts', import.meta.url), { type: 'module' })
      const got = new Map<string, StepMeshData[]>()
      let failed = 0
      const src = fetched.length === models.length ? 'aus der Bibliothek' : fetched.length ? `(${fetched.length} aus der Bibliothek)` : 'aus der Datei'
      setModelStatus(`Lese 3D-Modelle … 0 von ${models.length}`)
      w.onmessage = (e: MessageEvent) => {
        if (e.data.type === 'model') {
          if (e.data.meshes) { got.set(e.data.key, e.data.meshes); const src = stepSrc.current.get(e.data.key); if (src && e.data.shift) src.shift = e.data.shift } else failed++
          setStepMeshes(new Map(got))
          setModelStatus(`Lese 3D-Modelle … ${got.size + failed} von ${models.length}`)
        } else if (e.data.type === 'done') { setModelStatus(failed ? `${got.size} 3D-Modelle geladen, ${failed} nicht lesbar` : `${got.size} 3D-Modelle ${src}`); w?.terminate() }
        else if (e.data.type === 'error') { setModelStatus('3D-Modelle konnten nicht gelesen werden: ' + e.data.message); w?.terminate() }
      }
      w.postMessage({ models })
    })()
    return () => { dead = true; w?.terminate() }
  }, [modelSig, libSig]) // eslint-disable-line react-hooks/exhaustive-deps
  // Platzierungen: eigene Modelle haben Vorrang vor eingebetteten, diese vor der KiCad-Bibliothek und alle vor den generierten Bauteilen
  const placements = useMemo(() => {
    if (!board) return []
    const own = libraryPlacements(board, modelLib), refs = new Set(own.map(p => p.ref))
    const emb = (board.models3d ?? []).filter(m => !m.ref || !refs.has(m.ref))
    const skip = new Set([...own, ...emb].map(p => p.ref).filter((r): r is string => !!r))
    return [...emb, ...own, ...kicadPlacements(board, k => stepMeshes.has(k), skip), ...easyedaPlacements(board, k => stepMeshes.has(k), skip)]
  }, [board, modelLib, stepMeshes])
  // Automatische 3D-Modellsuche für Bauteile ohne Modell (EasyEDA-Import u. a.): je Bauteiltyp einmal, Ergebnis im Projekt.
  // Ohne Verlaufsschritt eingetragen – nach „Rückgängig" trägt sie die bekannten Modelle sofort wieder ein, ohne erneut zu suchen.
  const autoKnown = useRef(new Map<string, AutoModel>())
  const autoBusy = useRef(false)
  const [autoState, setAutoState] = useState<{ msg: string; found: Map<string, AutoModel> }>({ msg: '', found: new Map() })
  const [autoRev, setAutoRev] = useState(0)
  const autoBoardName = useRef('')
  useEffect(() => {
    if (!board || !realModels || autoBusy.current) return
    // neues Projekt: gescheiterte Online-Suchen (Netz weg, EasyEDA bremst) dürfen erneut versucht werden
    if (autoBoardName.current !== board.name) { autoBoardName.current = board.name; for (const [k, v] of autoKnown.current) if (v.retry) autoKnown.current.delete(k) }
    const embedded = new Set((board.models3d ?? []).map(m => m.ref))
    const cands = autoCandidates(board, f => !!modelLib[libModelKey(f.lib)] || embedded.has(f.ref))
    if (!cands.length) return
    if (applyAuto(board, autoKnown.current) !== board) { setBoard(b => b && applyAuto(b, autoKnown.current)); return }
    autoBusy.current = true
    void findModels(cands, autoKnown.current, {
      onResult: found => { for (const [k, v] of found) autoKnown.current.set(k, v); setAutoState(s => ({ ...s, found: new Map(autoKnown.current) })); setBoard(b => b && applyAuto(b, autoKnown.current)) },
      onProgress: msg => setAutoState(s => ({ ...s, msg }))
    }).finally(() => { autoBusy.current = false; setAutoState(s => ({ ...s, msg: '', found: new Map(autoKnown.current) })); setAutoRev(r => r + 1) })
  }, [board, realModels, modelLib, autoRev])
  const retryAuto = useCallback(() => {
    for (const [k, v] of autoKnown.current) if (v.retry || v.src !== 'easyeda') autoKnown.current.delete(k)
    setAutoRev(r => r + 1)
  }, [])
  // nicht bestückte Bauteile zeigt die 3D-Ansicht ohne Modell (wie die erzeugten Körper); der STEP-Export bleibt vollständig
  const dnpRefs = useMemo(() => new Set((board?.footprints ?? []).filter(f => f.dnp && f.ref).map(f => f.ref)), [board])
  useEffect(() => { if (board) viewer.current?.setModels(placements.filter(p => !p.ref || !dnpRefs.has(p.ref)), stepMeshes) }, [stepMeshes, board, placements, viewRev, dnpRefs])
  /** Platine mit allen Bauteilen als STEP (für Fusion 360 & Co.): geladene 3D-Modelle werden eingebettet, der Rest als Ersatzkörper. */
  const exportStep = useCallback(async (withModels: boolean) => {
    if (!board) return ''
    const models: Record<string, string> = {}, instances: StepInstance[] = []
    if (withModels && realModels) for (const pl of placements) {
      const src = stepSrc.current.get(pl.key)
      if (!src || !pl.ref || !stepMeshes.has(pl.key)) continue
      if (!(pl.key in models)) models[pl.key] = new TextDecoder('latin1').decode(src.compressed ? inflate(src.data) : src.data)
      const norm = src.norm ? { r: rotZYX(...src.norm), t: (src.shift ?? [0, 0, 0]).map(v => -v) as [number, number, number] } : undefined
      instances.push({ ref: pl.ref, key: pl.key, name: pl.name, place: modelPlacement(pl, board.thickness, norm) })
    }
    const r = boardStep(board, { models, instances })
    // als Datei-URL (Bytes 1:1, ohne BOM) – eingebettete Modelle dürfen Latin-1-Zeichen enthalten
    const bytes = new Uint8Array(r.text.length)
    for (let i = 0; i < r.text.length; i++) bytes[i] = r.text.charCodeAt(i) & 255
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    if (!await saveFile(`${board.name}.step`, 'data:application/step;base64,' + btoa(bin), true)) return ''
    return `Gespeichert: ${board.name}.step – Platine mit ${r.holes} Bohrungen/Ausschnitten, ${r.embedded} echte 3D-Modelle, ${r.boxes} Ersatzkörper.${r.skipped.length ? ' ' + r.skipped.join('; ') + '.' : ''}`
  }, [board, placements, stepMeshes, realModels])
  useEffect(() => { viewer.current?.setRealModels(realModels) }, [realModels, board, stepMeshes, viewRev])
  const curShown = tab === 'flow' && flowView !== 'waerme' && curResults.length > 0
  const heatShown = tab === 'flow' && flowView !== 'strom' && !!result
  const emcShown = tab === 'emc' && !!emc
  useEffect(() => { viewer.current?.setPartsVisible(showParts && !curShown && !emcShown) }, [showParts, board, curShown, emcShown, viewRev])
  useEffect(() => {
    const v = viewer.current
    if (!v) return
    const fi = tab === 'view' && board && netFocus ? netIndexByName(board, netFocus) : 0
    if (emcShown && board && emc) v.setCanvasOverlay(paintEmc(board, emc, 'top', emcNet, emcLoop), paintEmc(board, emc, 'bottom', emcNet, emcLoop))
    else if (board && fi > 0) { const col = netRules(board)[fi]?.color ?? '#ffd24a'; v.setCanvasOverlay(paintNet(board, fi, 'top', col), paintNet(board, fi, 'bottom', col)) }
    else v.setCanvasOverlay(null, null)
  }, [emcShown, emc, emcNet, emcLoop, board, tab, netFocus, viewRev])
  // ---------- Messen ----------
  const fw = useMemo(() => fwSrc.trim() ? transpile(fwSrc) : null, [fwSrc])
  const fwActive = fwOn && !!fw && fw.errors.length === 0
  const circuit = useMemo((): { b: BuiltCircuit | null; err: string } => {
    if (!board) return { b: null, err: '' }
    try { return { b: buildCircuit(board, pkgs, lib, simCfg, fwActive), err: '' } } catch (e) { return { b: null, err: (e as Error).message } }
  }, [board, pkgs, lib, simCfg, fwActive])
  // Steckverbinder mit eingestellter Einspeisung bekommen ihren Gegenstecker samt Kabeln
  useEffect(() => {
    viewer.current?.setPlugged(new Set(circuit.b?.plugged ?? []))
  }, [circuit.b, board])
  useEffect(() => { if (board) localStorage.setItem('boardlab:fw:' + board.name, JSON.stringify({ src: fwSrc, on: fwOn })) }, [fwSrc, fwOn, board])
  useEffect(() => { if (board) localStorage.setItem('boardlab:sim:' + board.name, JSON.stringify(simCfg)) }, [simCfg, board])
  // Messspitzen vorbelegen: rot an die höchste Versorgung, schwarz an Masse
  useEffect(() => {
    const b = circuit.b
    if (!b || red) return
    setBlack(b.ground)
    setRed(b.ext.find(x => x.applied.role === 'source')?.net ?? [...b.netNode.keys()].find(n => /^\+|^V/i.test(n)) ?? b.ground)
  }, [circuit.b, red])
  /** Kanäle vorbelegen: die Netze mit der größten Schwankung, sonst die höchsten Spannungen. */
  const autoProbes = useCallback((d: ScopeData, b: BuiltCircuit) => {
    const rank = [...b.netNode].filter(([n]) => !n.startsWith('~')).map(([n, k]) => { let lo = Infinity, hi = -Infinity; for (const v of d.v[k]) { if (v < lo) lo = v; if (v > hi) hi = v } return { n, pp: hi - lo, hi } })
    // benannte Netze (OUT1, PWM1 …) vor automatisch nummerierten ($1N33, NetR3_1)
    const named = (n: string) => /^\$|^Net|^N\$/i.test(n) ? 0 : 1
    const moving = rank.filter(r => r.pp > 0.05).sort((a, b2) => named(b2.n) - named(a.n) || b2.pp - a.pp)
    setProbes((moving.length ? moving : rank.sort((a, b2) => b2.hi - a.hi)).slice(0, 3).map(r => ({ kind: 'net' as const, id: r.n })))
  }, [])
  const simMsg = useCallback(() => ({ board, pkgs, lib, cfg: simCfg, js: fwActive ? fw!.js : undefined }), [board, pkgs, lib, simCfg, fwActive, fw])
  const runSnap = useCallback(() => {
    if (!board || !circuit.b) return
    simWorker.current?.terminate()
    const w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' })
    simWorker.current = w
    setSimRunning(true)
    const b = circuit.b
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'done') {
        const r = e.data.res as FirmwareRun
        setSerial(r.serial); setFwError(r.fwError)
        const d = { t: r.result.t, v: r.result.v, i: r.result.i }
        setSimData(d); setSimPower(r.power); setSimFailed(r.result.failed); setSimRunning(false); w.terminate()
        setProbes(p => { if (!p.length) autoProbes(d, b); return p })
      } else if (e.data.type === 'error') { setError('Simulation fehlgeschlagen: ' + e.data.message); setSimRunning(false); w.terminate() }
    }
    w.postMessage({ kind: 'circuit', ...simMsg(), duration: windowMs / 1000 })
  }, [board, circuit.b, simMsg, windowMs, autoProbes])
  const startLive = useCallback(() => {
    if (!board || !circuit.b) return
    simWorker.current?.terminate()
    const w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' })
    simWorker.current = w
    liveBuf.current = []
    const b = circuit.b, win = windowMs / 1000
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'error') { setError('Simulation fehlgeschlagen: ' + e.data.message); setSimLive(false); w.terminate(); return }
      if (e.data.type !== 'live') return
      const buf = liveBuf.current
      buf.push(e.data)
      const tEnd = e.data.t[e.data.t.length - 1]
      while (buf.length > 1 && buf[0].t[buf[0].t.length - 1] < tEnd - win) buf.shift()
      const n = buf.reduce((s, c) => s + c.t.length, 0)
      const cat = (pick: (c: typeof buf[number]) => Float32Array) => { const out = new Float32Array(n); let o = 0; for (const c of buf) { out.set(pick(c), o); o += c.t.length } return out }
      const d: ScopeData = { t: cat(c => c.t), v: e.data.v.map((_: Float32Array, k: number) => cat(c => c.v[k])), i: e.data.i.map((_: Float32Array, k: number) => cat(c => c.i[k])) }
      const pw: Record<string, number> = {}
      for (const p of b.parts) { let s = 0; for (const el of p.elems) for (const c of buf) s += c.p[el] / buf.length * (p.lossFactor ?? 1); if (s > 1e-6) pw[p.ref] = s }
      setSimData(d); setSimPower(pw); setSimFailed(e.data.failed)
      if (e.data.serial?.length) setSerial(s => [...s, ...e.data.serial].slice(-200))
      if (e.data.fwError) setFwError(e.data.fwError)
      setProbes(p => { if (!p.length && buf.length > 3) autoProbes(d, b); return p })
    }
    setSerial([]); setFwError('')
    w.postMessage({ kind: 'live', ...simMsg(), window: win })
    setSimLive(true)
  }, [board, circuit.b, simMsg, windowMs, autoProbes])
  const toggleLive = useCallback(() => { if (simLive) { simWorker.current?.terminate(); setSimLive(false) } else startLive() }, [simLive, startLive])
  // Einstellungen während der laufenden Aufnahme geändert → Aufnahme mit den neuen Werten neu starten (Taster schalten ohne Neustart)
  useEffect(() => { if (!simLive) return; if (keepLive.current) { keepLive.current = false; return } startLive() }, [simCfg, fwActive, fw]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggleSwitch = useCallback((ref: string) => {
    const closed = !simCfg.closed[ref]
    if (simLive) { keepLive.current = true; simWorker.current?.postMessage({ kind: 'live-switch', ref, closed }) }
    setSimCfg(c => ({ ...c, closed: { ...c.closed, [ref]: closed } }))
  }, [simCfg, simLive])
  const simFindings = useMemo(() => board && circuit.b && simData && simPower ? simChecks(board, pkgs, lib, circuit.b, simData.i, simPower) : NO_FINDINGS, [board, pkgs, lib, circuit.b, simData, simPower])
  // Verlustleistung je Bauteil automatisch (Simulation vor Formel vor typischem Wert); powers bleiben die eigenen Werte
  const autoPower = useMemo(() => {
    if (!board) return []
    // Die Lasten an den Pins fließen bewusst nicht als Netzstrom in die Schätzung: Sie nimmt für Bauteile in Reihe den
    // ganzen Netzstrom an – für einen 100-kΩ-Teiler am Versorgungsnetz ergäbe das absurde Werte.
    try { return autoPowers({ board, pkgs, lib, sim: simPower, ext: simCfg.ext, connPins: simCfg.connPins, connExpert: simCfg.connExpert, ambient: settings.ambient }) } catch { return [] }
  }, [board, pkgs, lib, simPower, simCfg.ext, simCfg.connPins, simCfg.connExpert, settings.ambient])
  const effPowers = useMemo(() => effectivePowers(autoPower, powers), [autoPower, powers])
  const setEffPowers = useCallback((next: Record<string, number>) => setPowers(userFromEffective(next, autoPower, powers)), [autoPower, powers])
  const setOnePower = useCallback((ref: string, w: number | undefined) => setPowers(p => { const n = { ...p }; if (w === undefined || !Number.isFinite(w) || w < 0) delete n[ref]; else n[ref] = Math.round(w * 1e6) / 1e6; return n }), [])
  const applyPowers = useCallback(() => {
    if (!simPower) return
    const next = { ...powers }
    for (const [ref, p] of Object.entries(simPower)) if (p >= 0.001) next[ref] = Math.round(p * 1000) / 1000
    setPowers(next); setTab('thermal')
  }, [simPower, powers, setTab])
  // ---------- Soll/Ist-Prüfungen (Messen → Prüfungen): nach jeder Änderung entprellt im Hintergrund neu ----------
  const chkWorker = useRef<Worker>()
  const [chkRun, setChkRun] = useState<{ results: CheckResult[]; ms: number; error?: string; sig: unknown[] } | null>(null)
  const [chkBusy, setChkBusy] = useState(false)
  /** Eingaben, von denen das Ergebnis abhängt – ändert sich eines, gilt es als veraltet */
  const chkSigOf = (b: Board) => [b.footprints, b.nets, b.schematic, b.checks, simCfg, effPowers, lib]
  const chkStale = !!board?.checks?.length && (!chkRun || board !== null && chkRun.sig.some((x, i) => x !== chkSigOf(board)[i]))
  const startChecks = useCallback(() => {
    if (!board?.checks?.length) { chkWorker.current?.terminate(); setChkRun(null); setChkBusy(false); return }
    chkWorker.current?.terminate()
    const w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' })
    chkWorker.current = w
    setChkBusy(true)
    const sig = chkSigOf(board)
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'done') { const r = e.data.res as ExpectRun; setChkRun({ results: r.results, ms: r.ms, error: r.error, sig }) }
      else if (e.data.type === 'error') setChkRun({ results: [], ms: 0, error: 'Prüfung fehlgeschlagen: ' + e.data.message, sig })
      else return
      setChkBusy(false); w.terminate()
    }
    w.postMessage({ kind: 'checks', board: { ...board, stepData: undefined, models3d: undefined }, checks: board.checks, pkgs, lib, cfg: simCfg, powers: effPowers })
  }, [board, pkgs, lib, simCfg, effPowers]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!board?.checks?.length) { chkWorker.current?.terminate(); setChkRun(null); setChkBusy(false); return }
    const t = setTimeout(startChecks, 500)
    return () => clearTimeout(t)
  }, [board?.footprints, board?.nets, board?.schematic, board?.checks, simCfg, effPowers, lib]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Ergebnis für die Bestellampel: nicht erfüllte Prüfungen erscheinen dort als Warnung */
  const orderChecks = useMemo(() => board?.checks?.length ? { list: board.checks, results: chkRun?.results ?? [], stale: chkStale } : undefined, [board?.checks, chkRun, chkStale])
  const quickNets = useMemo(() => [...new Set([red, ...probes.filter(p => p.kind === 'net').map(p => p.id)].filter(n => n && n !== black && n !== '0'))], [red, black, probes])

  // Strom & Wärme: bekannte Netzspannungen, zusammengeführte Vorgaben, Strom je Bahn
  const netVolts = useMemo(() => {
    const m = new Map<string, number>()
    if (board) try { for (const [n, v] of netVoltages(board)) if (Number.isFinite(v.v)) m.set(board.nets[n], v.v) } catch { /* ohne Spannungen */ }
    return m
  }, [board])
  const flowPlan = useMemo(() => board ? planFlow(board, curTerms, autoPower, effPowers, netVolts) : { terms: {}, parts: [], ready: [], open: [] }, [board, curTerms, autoPower, effPowers, netVolts])
  const planSig = useMemo(() => JSON.stringify(flowPlan.ready.map(n => [n, flowPlan.terms[n]])) + '|' + (settings.outerCopperOz ?? ''), [flowPlan, settings.outerCopperOz])
  const partLoads = useMemo(() => new Map(flowPlan.parts.map(p => [p.ref, p])), [flowPlan])
  const tracksFlow = useMemo(() => board && curResults.length ? trackFlows(board, curResults, settings.outerCopperOz) : [], [board, curResults, settings.outerCopperOz])
  const viaFlows = useMemo(() => board && curResults.length ? viaFlowInput(board, curResults) : undefined, [board, curResults])
  const curScale = useMemo(() => ({
    j: Math.max(1e-9, ...curResults.map(r => r.maxJ)), v: Math.max(1e-12, ...curResults.map(r => r.maxDrop)), i: Math.max(1e-9, ...tracksFlow.map(t => t.amps))
  }), [curResults, tracksFlow])
  // Klicks in der 3D-Ansicht: Taster umschalten, Messspitzen setzen
  const handlers = useRef({ select: (_: string | null) => {}, pick: (_: string) => {} })
  handlers.current.select = ref => { setSelected(ref); if (ref && tab === 'measure' && circuit.b?.switches.includes(ref)) toggleSwitch(ref) }
  handlers.current.pick = net => {
    // Ansicht: ist ein Netz hervorgehoben, wechselt ein Klick auf Kupfer zu dessen Netz (derselbe Klick hebt auf)
    if (tab === 'view') { if (netFocus) setNetFocus(f => f === net ? '' : net); return }
    if (tab === 'flow') { setFlowSel(f => f === net ? '' : net); return }
    if (tab !== 'measure' || !circuit.b || !(net === circuit.b.ground || circuit.b.netNode.has(net))) return
    if (nextProbe.current === 'red') { setRed(net); nextProbe.current = 'black' } else { setBlack(net); nextProbe.current = 'red' }
  }

  // Wärmepfade und Grenztemperatur je Bauteil für die Wärme im Gehäuse (Quelle der Grenze sichtbar machen)
  const casePartInfo = useMemo(() => Object.fromEntries([...resolved].map(([ref, r]) => [ref, { rb: r.rb, ...(Number.isFinite(r.ra) ? { ra: r.ra } : {}), tMax: r.tMax,
    tMaxSrc: r.data?.tjMax !== undefined ? (r.source === 'eigene' ? 'eigene Bauteilbibliothek' : 'eingebaute Bauteildaten (Datenblatt)') : 'Schätzwert der Bauform' }])), [resolved])
  const caseStudio = useCaseStudio({ board: board ?? EMPTY_BOARD, active: tab === 'case' && !!board, viewer: viewer.current, viewRev, powers: effPowers, editBoard: (b, o) => editBoardRef.current(b, o), onNotice: setError, goThermal: () => setTab('thermal'), partInfo: casePartInfo, setPowers: setEffPowers })
  const runEmc = useCallback(() => { if (!board) return; try { setEmc(analyzeEmc(board)); setEmcNet(null) } catch (e) { setError('EMV-Analyse fehlgeschlagen: ' + (e as Error).message) } }, [board])
  // Ströme in der Ansicht: Bahnen farbig, Anschlüsse markiert; die Wärme liegt bei „Beides" darunter
  const curView = tab === 'flow' && flowView !== 'waerme' && !!board
  const flowMarks = useMemo(() => {
    if (!board || !curView) return []
    const out: { at: Vec2; r: number; role: 'source' | 'load' | 'part'; side: 'top' | 'bottom' | 'both' }[] = []
    for (const [net, list] of Object.entries(flowPlan.terms)) for (const t of list) {
      const p = board.footprints.find(f => f.ref === t.ref)?.pads.find(q => q.num === t.pad && board.nets[q.net] === net)
      if (!p) continue
      out.push({ at: p.at, r: Math.max(p.size.x, p.size.y) / 2 + 0.15, role: t.part ? 'part' : t.role, side: p.type === 'thru' ? 'both' : p.layers.includes('B.Cu') ? 'bottom' : 'top' })
    }
    return out
  }, [board, curView, flowPlan])
  // Vias mit Strom (gewähltes Netz oder alle): Ring nach Auslastung, Schild am höchstbelasteten
  const viaMarks = useMemo(() => {
    if (!board || !curView) return []
    const list = viaLoads(curResults).filter(l => (!flowSel || l.net === flowSel) && l.v.amps > 1e-6).slice(0, 40)
    const top = list.find(l => l.q !== undefined)
    return list.map(l => ({ at: l.v.at, r: (l.v.kind === 'via' ? (board.vias[l.v.i!]?.d ?? l.v.drill) : l.v.drill + 0.4) / 2 + 0.1, q: l.q,
      label: l === top ? `Via ${l.net.replace(/^\//, '')}: ${l.v.amps < 1 ? (l.v.amps * 1000).toFixed(0) + ' mA' : l.v.amps.toFixed(2).replace('.', ',') + ' A'} (${Math.round(l.q! * 100)} %)` : undefined }))
  }, [board, curView, curResults, flowSel])
  useEffect(() => {
    viewer.current?.setCurrents(curView ? { results: curResults, tracks: tracksFlow, mode: curMode, layer: curLayer, flow: curFlow, sel: flowSel, marks: flowMarks, vias: viaMarks, max: curScale, underlay: heatShown } : null)
  }, [curView, curResults, tracksFlow, curMode, curLayer, curFlow, flowSel, flowMarks, viaMarks, curScale, heatShown, board, viewRev])
  // Maus und Klick auf der Platine: Hinweis zu Bahn/Pad, Klick auf ein Pad öffnet die Auswahl, auf eine Bahn wählt das Netz
  useEffect(() => {
    const v = viewer.current
    if (!v) return
    if (tab !== 'flow' || !board) { v.onBoardPoint = null; setFlowTip(null); setPinMenu(null); return }
    v.onBoardPoint = (kind, pt, layer, client) => {
      const host = (v.renderer.domElement.parentElement ?? v.renderer.domElement).getBoundingClientRect()
      // Fangradius wie die Mindestbreite der gezeichneten Bänder (viewer setCurrents)
      const tol = Math.max(0.15, Math.max(board.bbox.maxX - board.bbox.minX, board.bbox.maxY - board.bbox.minY) * 0.002)
      const hit = pt ? hitFlow(board, tracksFlow, pt, layer, tol) : null
      if (kind === 'move') {
        setFlowTip(hit ? { x: client.x - host.left, y: client.y - host.top, lines: hoverLines(hit, flowPlan, curTerms, curResults, netVolts) } : null)
        return false
      }
      if (!hit) { setPinMenu(null); return false }
      if (hit.kind === 'pad') { setPinMenu({ ref: hit.ref, pad: hit.pad, net: hit.net, x: Math.min(client.x - host.left + 12, host.width - 300), y: Math.min(client.y - host.top + 12, host.height - 230) }); setFlowSel(hit.net); return true }
      setPinMenu(null); setFlowSel(s => s === hit.net ? '' : hit.net); return true
    }
    return () => { v.onBoardPoint = null }
  }, [tab, board, tracksFlow, flowPlan, curTerms, curResults, netVolts])
  useEffect(() => { if (board) localStorage.setItem('boardlab:current:' + board.name, JSON.stringify(curTerms)) }, [curTerms, board])
  useEffect(() => {
    const m = new Map<string, { size: [number, number, number]; fits: string }>()
    for (const [ref, id] of Object.entries(sinks)) { const h = heatsinkById(id); if (h && resolved.get(ref)?.sinkFits) m.set(ref, h) }
    viewer.current?.setHeatsinks(m)
  }, [sinks, board, viewRev]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { viewer.current?.select(selected) }, [selected, board, sinks, viewRev])
  useEffect(() => { if (board) localStorage.setItem('boardlab:power:' + board.name, JSON.stringify(powers)) }, [powers, board])

  // Farbskala und aktuelles Temperaturbild
  const scale = useMemo(() => {
    if (!result) return { lo: 25, hi: 100 }
    const pj = Math.max(...result.parts.map(p => p.steadyJunction), result.tMax)
    return { lo: Math.floor(result.ambientEff), hi: Math.ceil(Math.max(pj, result.ambientEff + 10) / 5) * 5 }
  }, [result])
  useEffect(() => {
    const v = viewer.current
    if (!v) return
    if (!result || !heatShown) { v.setThermal(null, null, null); return }
    const field = heatFieldOf(result, heatField, steady, frame)
    const temps = new Map(result.parts.map(p => [p.ref, steady ? p.steadyJunction : p.junction[frame]]))
    v.setThermal(result, field, temps, scale.lo, scale.hi, opacity)
  }, [result, heatShown, frame, steady, scale, opacity, sinks, heatField])

  useEffect(() => {
    if (!playing || !result) return
    const n = result.frames.length
    const id = setInterval(() => setFrame(f => { if (f + 1 >= n) { setPlaying(false); return f } return f + 1 }), 70)
    return () => clearInterval(id)
  }, [playing, result])

  /** Wärme rechnen; cur = Ströme, deren Kupferwärme eingeht (Standard: die vorhandenen Ergebnisse) */
  const runThermal = useCallback((sinkOverride?: Record<string, string>, cur?: CurrentResult[]) => {
    if (!board) return
    const rs = sinkOverride ? resolveAll(sinkOverride) : resolved
    const heat = joule ? cur ?? curResults : []
    const parts = Object.entries(effPowers).filter(([, p]) => p > 0)
    if (!parts.length && !heat.some(r => r.power > 0)) return
    worker.current?.terminate()
    const w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' })
    worker.current = w
    setProgress(0)
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'progress') setProgress(e.data.f)
      else if (e.data.type === 'done') { setResult(e.data.res); setProgress(null); setSteady(false); setFrame(0); setPlaying(true); w.terminate() }
      else { setError('Simulation fehlgeschlagen: ' + e.data.message); setProgress(null); w.terminate() }
    }
    w.postMessage({
      board, settings: withCalib(settings, board.thermalMeasure?.calib),
      // Stromwärme je Kupferlage (Via-Hülsen je zur Hälfte auf ihre beiden Lagen); das Lagenmodell speist sie dort ein
      heatMaps: heat.flatMap(r => r.layers.every(l => l.heat) ? r.layers.map(l => ({ ox: r.ox, oy: r.oy, dx: r.dx, nx: r.nx, ny: r.ny, data: l.heat!, layer: l.layer })) : [{ ox: r.ox, oy: r.oy, dx: r.dx, nx: r.nx, ny: r.ny, data: r.heat }]),
      powers: parts.map(([ref, power]) => {
        const r = rs.get(ref)
        return r ? { ref, power, rb: r.rb, ra: Number.isFinite(r.ra) ? r.ra : undefined, tMax: r.tMax } : { ref, power }
      })
    })
  }, [board, effPowers, settings, resolved, resolveAll, joule, curResults])

  /** Kalibrierung des Wärmemodells an den Messpunkten: mehrere Wärmerechnungen im Hintergrund (Worker) */
  const calibrateThermal = useCallback((points: ThermalPoint[]) => new Promise<CalibResult>((done, fail) => {
    if (!board) { fail(new Error('Kein Projekt')); return }
    const heat = joule ? curResults : []
    const parts = Object.entries(effPowers).filter(([, p]) => p > 0)
    const w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'done') { done(e.data.res as CalibResult); w.terminate() }
      else if (e.data.type === 'error') { fail(new Error(e.data.message)); w.terminate() }
    }
    const c = board.thermalMeasure?.calib
    w.postMessage({
      kind: 'calibrate', board, settings, points, start: c ? { kz: c.kz, tht: c.tht, conv: c.conv } : undefined,
      heatMaps: heat.flatMap(r => r.layers.every(l => l.heat) ? r.layers.map(l => ({ ox: r.ox, oy: r.oy, dx: r.dx, nx: r.nx, ny: r.ny, data: l.heat!, layer: l.layer })) : [{ ox: r.ox, oy: r.oy, dx: r.dx, nx: r.nx, ny: r.ny, data: r.heat }]),
      powers: parts.map(([ref, power]) => { const r = resolved.get(ref); return r ? { ref, power, rb: r.rb, ra: Number.isFinite(r.ra) ? r.ra : undefined, tMax: r.tMax } : { ref, power } })
    })
  }), [board, effPowers, settings, resolved, joule, curResults])

  /** Strom & Wärme: erst die Ströme aller Netze mit Vorgaben, dann die Wärme mit deren Kupferwärme */
  const runFlow = useCallback(() => {
    if (!board) return
    const nets = flowPlan.ready
    if (!nets.length) { setCurResults([]); setCurErrors([]); setCurSig(planSig); runThermal(undefined, []); return }
    curWorker.current?.terminate()
    const w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' })
    curWorker.current = w
    setCurProgress(0)
    const sig = planSig
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'progress') setCurProgress(e.data.f)
      else if (e.data.type === 'done') {
        const { results, errors } = e.data.res as { results: CurrentResult[]; errors: { net: string; message: string }[] }
        setCurResults(results); setCurErrors(errors); setCurSig(sig); setCurProgress(null); w.terminate()
        const big = results.filter(r => r.cells > 2000 && r.iterations > 20)
        if (big.length) { const ns = big.reduce((s, r) => s + r.ms * 1e6 / (r.cells * r.iterations), 0) / big.length; localStorage.setItem('boardlab:nsCurrent', JSON.stringify(ns)) }
        runThermal(undefined, results)
      } else { setError('Stromberechnung fehlgeschlagen: ' + e.data.message); setCurProgress(null); w.terminate() }
    }
    w.postMessage({ kind: 'currents', board, nets, terms: flowPlan.terms, settings: { ...curSettings, outerCopperOz: settings.outerCopperOz } })
  }, [board, flowPlan, planSig, curSettings, settings.outerCopperOz, runThermal])

  /** Für zu heiße Bauteile den kleinsten ausreichenden Kühlkörper einsetzen und neu rechnen. */
  const suggest = useCallback((): number => {
    if (!result) return 0
    const next = { ...sinks }
    let n = 0
    for (const p of result.parts) {
      const r = resolved.get(p.ref)
      if (!r || p.steadyJunction <= p.tMax - 20) continue
      const s = suggestHeatsink(r, p.power, result.ambientEff, p.steadyBoard)
      if (s && s.sink.id !== sinks[p.ref] && (!r.sink || s.sink.rth < r.sink.rth)) { next[p.ref] = s.sink.id; n++ }
    }
    if (n) { if (!baseline) setBaseline(result); setSinks(next); runThermal(next) }
    return n
  }, [result, sinks, resolved, baseline, runThermal])

  // ---------- Layout-Editor ----------
  /** Übernimmt einen bearbeiteten Stand. Rechenergebnisse gelten für die alte Platine und werden verworfen. */
  const dropResults = useCallback(() => {
    worker.current?.terminate(); curWorker.current?.terminate(); simWorker.current?.terminate()
    { const h = haveRes.current; if (h.thermal || h.emc) setStaleRes(s => ({ thermal: s.thermal || h.thermal, emc: s.emc || h.emc })) }
    setResult(null); setBaseline(null); setProgress(null); setPlaying(false); setFrame(0); setCurResults([]); setCurErrors([]); setCurSig(''); setCurProgress(null); setEmc(null); setEmcNet(null)
    setSimLive(false); setSimRunning(false); setSimData(null); setSimPower(null)
  }, [])
  /** o.view: reine Anzeigeänderung (z. B. Netzfarben) – Rechenergebnisse bleiben stehen */
  const editBoard = useCallback((next: Board, o?: { view?: boolean }) => {
    if (!board || next === board) return
    setPast(p => [...p.slice(-199), board]); setFuture([]); if (!o?.view && !caseOnly(board, next)) dropResults(); setBoard(next)
  }, [board, dropResults])
  editBoardRef.current = editBoard
  const undo = useCallback(() => {
    if (!board || !past.length) return
    const to = past[past.length - 1]
    setFuture(f => [board, ...f]); setPast(past.slice(0, -1)); if (!viewOnly(board, to)) dropResults(); setBoard(to)
    // zurück in das Dokument vor dem Ersetzen: dessen Datei und gespeicherter Stand gelten wieder
    const edge = docEdges.current.find(d => d.last === to && d.first === board)
    if (edge) { edge.fileB = filePathRef.current; edge.cleanB = clean; attach(edge.fileA); setClean(edge.cleanA) }
  }, [board, past, dropResults, clean, attach])
  const redo = useCallback(() => {
    if (!board || !future.length) return
    setPast(p => [...p, board]); setFuture(future.slice(1)); if (!viewOnly(board, future[0])) dropResults(); setBoard(future[0])
    const edge = docEdges.current.find(d => d.last === board && d.first === future[0])
    if (edge) { edge.fileA = filePathRef.current; edge.cleanA = clean; attach(edge.fileB); setClean(edge.cleanB) }
  }, [board, future, dropResults, clean, attach])
  /**
   * Speichern: in die Datei des Projekts ohne Dialog; ohne Datei (Import, neu, Demo) oder mit as („Speichern unter …")
   * mit Dialog. Eine Bibliotheks-Vorschau gehört nicht zur Datei des geparkten Projekts – sie fragt immer.
   */
  /**
   * Laufende Speichervorgänge. direct: es wird gerade ohne Dialog in die Projektdatei geschrieben. dialog: ein
   * Speichern-Dialog ist offen. again: während des direkten Schreibens kam ein weiterer Speicherwunsch – er wird
   * danach mit dem dann aktuellen Stand nachgeholt. seq/cleanSeq: Reihenfolge, damit ein älterer, später fertiger
   * Vorgang den Stand eines neueren nicht als „gespeichert" überschreibt.
   */
  const saveRun = useRef({ direct: false, dialog: false, again: false, seq: 0, cleanSeq: 0 })
  /** sichtbar „Speichert …": das direkte Schreiben dauert (Netzlaufwerk) oder ein weiterer Wunsch ist vorgemerkt */
  const [saveBusy, setSaveBusy] = useState(false)
  const saveAgain = useRef<(saved: Board) => void>(() => undefined)
  const saveBoard = useCallback(async (as?: boolean) => {
    if (!board) return
    const S = saveRun.current
    const direct = !preview && as !== true && !!filePath
    // Ein offener Dialog hängt am Fenster – weitere Wünsche (Tastenwiederholung, Befehlspalette) wären nur ein zweiter Dialog
    if (S.dialog) return
    // Schreibt gerade einer in die Projektdatei (langsames oder hängendes Netzlaufwerk): vormerken statt verwerfen.
    // „Speichern unter …" wartet nicht darauf – es ist der Ausweg an einen anderen Ort.
    if (direct && S.direct) { S.again = true; setSaveBusy(true); return }
    if (direct && lock && !lockConfirmed.current) {
      if (!window.confirm(lockText(lock) + '\n\nTrotzdem jetzt speichern?')) return
      lockConfirmed.current = true
    }
    const text = saveProject(board, APP_VERSION)
    const base = board.name.replace(/\.(boardlab|kicad_pcb|pcbdoc|epro2?|epru|eprj[23]?|epcb2|json|zip)$/i, '') + '.boardlab'
    // Welches Dokument gespeichert wird: Nach dem Warten (Dialog, Netzlaufwerk) kann ein anderes offen sein
    const doc = docSeq.current, n = ++S.seq
    let busy = 0, saved = false
    if (direct) { S.direct = true; busy = window.setTimeout(() => setSaveBusy(true), 400) } else S.dialog = true
    try {
      if (preview) saved = await saveFile(base, text)
      else if (direct) saved = await saveProjectFile(filePath, text)
      else {
        // Hat jemand anderes die Datei offen, schlägt der Dialog eine Kopie daneben vor – nicht die gesperrte Datei selbst
        const suggest = filePath && lock ? filePath.replace(/(\.boardlab)?$/i, ' (Kopie).boardlab') : filePath ?? base
        const r = await saveProjectAs(suggest, text)
        saved = !!r
        if (r?.path) {
          // neue Datei: ab jetzt speichert Strg+S dorthin (die Sperre hat der Hauptprozess schon gesetzt)
          if (docSeq.current === doc) { attachSeq.current++; filePathRef.current = r.path; setFilePath(r.path); setLock(r.lock); setLockHidden(false); lockConfirmed.current = false }
          else {
            // Inzwischen ist ein anderes Projekt offen (z. B. vom Assistenten ersetzt): Die Datei hat den Stand des alten
            // bekommen, gehört aber nicht zum neuen – sonst schriebe das nächste Strg+S das neue Projekt darüber.
            // Der Hauptprozess hat die neue Datei schon gesperrt; er bekommt die Zuordnung des offenen Projekts zurück.
            const a = ++attachSeq.current
            void attachProject(filePathRef.current).then(l => { if (attachSeq.current === a) setLock(l) })
          }
        }
      }
    } catch (e) { setError('Speichern fehlgeschlagen: ' + ipcMessage(e) + (direct ? ' – „Speichern unter …" sichert an einen anderen Ort.' : '')) }
    finally { if (direct) { S.direct = false; window.clearTimeout(busy); setSaveBusy(false) } else S.dialog = false }
    const again = direct && S.again
    if (direct) S.again = false
    // Abgebrochen, fehlgeschlagen oder inzwischen ein anderes Dokument offen: dessen Zustand bleibt, wie er ist
    if (!saved || docSeq.current !== doc) return
    notify('Gespeichert')
    if (n > S.cleanSeq) {
      S.cleanSeq = n
      setClean(board); setBackup(null)
      // Lief das Speichern noch, als eine Bibliotheks-Vorschau aufging: das geparkte Projekt ist damit ebenfalls gespeichert
      if (backRef.current === board) setBackClean(board)
      // Ist noch ein anderer Stand ungespeichert (inzwischen weiter bearbeitet oder hinter der Vorschau geparkt), bleibt
      // dessen Sicherung – sonst wäre sie bis zur nächsten Änderung weg
      const other = dirtyBoard.current
      if (other && other !== board) void backupWrite(other.name, saveProject(other)); else void backupClear()
    }
    // vorgemerkter Wunsch: den inzwischen neueren Stand nachholen
    if (again) saveAgain.current(board)
  }, [board, preview, filePath, lock])
  const saveNow = useCallback(() => void saveBoard(), [saveBoard])
  const saveAsNow = useCallback(() => void saveBoard(true), [saveBoard])
  saveKey.current = as => { if (board) void saveBoard(as) }
  saveAgain.current = saved => { if (board && board !== saved && !preview) void saveBoard() }
  // Automatische Sicherung: wenige Sekunden nach der letzten Änderung, und noch einmal beim Schließen
  // Die Demo-Platine eines Tutorials wird nicht gesichert: das geparkte Projekt liegt in seinem eigenen Platz, und die
  // Sicherung des letzten Stands soll nicht mit Demo-Änderungen überschrieben werden
  const onTourDemo = tourDemoDoc.current !== null && tourDemoDoc.current === docSeq.current
  const dirty = !!board && !preview && board !== clean
  const backupDirty = dirty && !onTourDemo
  const dirtyBoard = useRef<Board | null>(null)
  // auch das hinter einer Bibliotheks-Vorschau geparkte Projekt – das Update und das Schließen sichern es sonst nicht
  dirtyBoard.current = backupDirty ? board : preview && back && back !== backClean ? back : null
  useEffect(() => {
    if (!backupDirty || !board) return
    const t = window.setTimeout(() => { void backupWrite(board.name, saveProject(board)) }, 4000)
    return () => window.clearTimeout(t)
  }, [board, backupDirty])
  useEffect(() => {
    const flush = () => {
      const b = dirtyBoard.current; if (b) void backupWrite(b.name, saveProject(b))
      // Tutorial läuft: das geparkte ungespeicherte Projekt (noch einmal) in seinen eigenen Platz – der nächste Start bietet es an
      const st = tourStash.current; if (st?.parked) void backupWrite(st.board.name, saveProject(st.board), 'parked')
    }
    window.addEventListener('pagehide', flush); window.addEventListener('beforeunload', flush)
    return () => { window.removeEventListener('pagehide', flush); window.removeEventListener('beforeunload', flush) }
  }, [])
  // Update von GitHub: Stand vom Hauptprozess; bei neuer Version öffnet sich die Meldung einmal von selbst
  const [upd, setUpd] = useState<UpdateStatus | null>(null)
  const [updOpen, setUpdOpen] = useState(false)
  const updShown = useRef('')
  useEffect(() => {
    if (!updateApi) return
    const take = (s: UpdateStatus) => {
      setUpd(s)
      const key = s.justUpdated ? 'neu:' + s.justUpdated.to : s.failed ? 'fehl:' + s.failed.to
        : s.phase === 'available' && s.offer && s.skipped !== s.offer.version ? 'da:' + s.offer.version : ''
      if (key && updShown.current !== key) { updShown.current = key; setUpdOpen(true) }
    }
    void updateApi.status().then(take)
    const off = updateApi.onChange(take)
    // Vor dem Neustart: Ungespeichertes in die Sicherung schreiben (danach bietet die Startseite es zum Wiederherstellen an)
    const offFlush = updateApi.onFlush(async () => {
      const b = dirtyBoard.current, st = tourStash.current
      if (!b && !st?.parked) return 'clean'
      // Scheitert das Sichern (Platte voll, Datei gesperrt), hält das Update an – sonst wäre die Arbeit nach dem Neustart weg
      try {
        if (b) await backupWriteStrict(b.name, saveProject(b))
        if (st?.parked) await backupWriteStrict(st.board.name, saveProject(st.board), 'parked')
        return 'saved'
      } catch { return 'failed' }
    })
    return () => { off(); offFlush() }
  }, [])
  const restoreBackup = () => {
    if (!backup) return
    try { adopt(loadProject(backup.text)); setClean(null); setPreview(false); setBack(null); setLibOpen(false); setBackup(null); attach(null) } catch (e) { setError('Die Sicherung ließ sich nicht lesen: ' + (e as Error).message) }
  }
  /** Beiseitegelegtes Projekt zurückholen: es wird zum offenen (ungespeicherten) Projekt und wandert in den Platz 'last'.
   *  Liegt dort noch eine nicht wiederhergestellte Sicherung, rückt sie in den Platz 'parked' – nichts wird überschrieben. */
  const restoreParked = () => {
    if (!parked) return
    try {
      adopt(loadProject(parked.text)); setClean(null); setPreview(false); setBack(null); setLibOpen(false); attach(null)
      const other = backup
      void backupWrite(parked.name, parked.text)
      if (other) void backupWrite(other.name, other.text, 'parked'); else void backupClear('parked')
      setParked(other); setBackup(null)
    } catch (e) { setError('Die Sicherung ließ sich nicht lesen: ' + (e as Error).message) }
  }
  /** Neuer Entwurf: leere Platine, Einstieg über den Schaltplan. */
  const [newDlg, setNewDlg] = useState(false)
  const newProject = () => setNewDlg(true)
  const createProject = (b: Board) => { setNewDlg(false); adopt(b, {}); setPreview(false); setBack(null); setLibOpen(false); setTab('schematic'); attach(null) }

  // Assistent: Claude arbeitet über die Live-Brücke am offenen Projekt. Jede Änderung ist ein Rückgängig-Schritt.
  const liveRef = useRef({ board, preview, version: 0 })
  if (liveRef.current.board !== board || liveRef.current.preview !== preview) liveRef.current = { board, preview, version: liveRef.current.version + 1 }
  const liveApply = useRef<(next: Board, fresh: boolean, tool?: string) => number>(() => 0)
  liveApply.current = (next, fresh, tool) => {
    const L = liveRef.current, cur = L.board && !L.preview ? L.board : null
    // Netzfarben sind reine Anzeige: Rechenergebnisse bleiben stehen (die Brücke liefert eine Kopie, daher über das Werkzeug)
    const look = !!cur && (tool === 'set_net_color' || tool === 'set_net_class') && colorsOnly(rulesOf(cur), rulesOf(next))
    const other = !cur || replacesProject({ tool, fresh }) || tool === 'open_project'
    // Dateibezug des bisherigen Projekts – Strg+Z über das Ersetzen hinweg stellt ihn wieder her (siehe docEdges)
    const edge = (last: Board, cleanA: Board | null) => ({ last, first: next, fileA: filePathRef.current, cleanA, fileB: null, cleanB: null })
    if (cur) {
      setPast(p => [...p.slice(-199), cur]); setFuture([]); if (!look) dropResults(); setBoard(next)
      if (other) docEdges.current = [...docEdges.current.slice(-19), edge(cur, clean)]
    } else {
      // Während einer Bibliotheks-Vorschau: das geparkte Projekt bleibt mit Strg+Z erreichbar (wie sonst auch)
      const parked = L.preview ? back : null
      adopt(next, {}); if (parked) { setPast([parked]); docEdges.current = [edge(parked, backClean)] } setPreview(false); setBack(null)
    }
    if (fresh || !cur) { setLibOpen(false); setTab('schematic') }
    // Ein ganz anderes Projekt (neu, neu gebaut, andere Datei geöffnet) darf nicht über die Datei des bisherigen gespeichert werden
    if (other) attach(null)
    liveRef.current = { board: next, preview: false, version: L.version + 1 }
    return liveRef.current.version
  }
  useEffect(() => onLiveRequest(req => {
    const L = liveRef.current
    if (req.op === 'get') return req.have === L.version ? { version: L.version } : { version: L.version, board: L.board && !L.preview ? L.board : null }
    return liveApply.current(req.board as Board, req.fresh, req.tool)
  }), [])
  const [narrowPref, setNarrow] = useState(() => localStorage.getItem('boardlab:rail') === 'narrow')
  // Fenstergröße: in schmalen Fenstern wird die Schrittleiste von selbst schmal, die rechte Leiste klappt zu
  const [vw, setVw] = useState(() => window.innerWidth)
  useEffect(() => { const on = () => setVw(window.innerWidth); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on) }, [])
  const narrow = narrowPref || vw < 1180
  const [asideOpen, setAsideOpen] = useState(() => { const s = localStorage.getItem('boardlab:aside'); return s ? s === 'open' : window.innerWidth >= 900 })
  const toggleAside = useCallback(() => setAsideOpen(o => { localStorage.setItem('boardlab:aside', o ? 'closed' : 'open'); return !o }), [])
  // Kurze Rückmeldungen (Gespeichert, Design gewechselt …); Fehler laufen weiter über `error`
  const [notes, setNotes] = useState<{ id: number; text: string; kind: 'ok' | 'info' }[]>([])
  const noteSeq = useRef(0)
  const notify = useCallback((text: string, kind: 'ok' | 'info' = 'ok') => {
    const id = ++noteSeq.current
    setNotes(n => [...n.slice(-2), { id, text, kind }])
    window.setTimeout(() => setNotes(n => n.filter(x => x.id !== id)), 3400)
  }, [])
  const themeCtl = useTheme()
  const cycleTheme = () => { const n = themeCtl.next(); notify(`Design: ${THEME_LABEL[n]}${n === 'system' ? ' (folgt dem Betriebssystem)' : ''}`, 'info') }
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'b') return
      if (/^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement | null)?.tagName ?? '')) return
      e.preventDefault(); toggleAside()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [toggleAside])
  // Status je Schritt (Punkt in der Schrittleiste), aus denselben Prüfungen wie der Schritt „Prüfung“; verzögert, damit Bearbeiten flüssig bleibt
  type StepSt = { k: 'ok' | 'warn' | 'bad' | 'open'; t: string }
  const [stepSt, setStepSt] = useState<Partial<Record<Tab, StepSt>>>({})
  useEffect(() => {
    if (!board || preview) { setStepSt({}); return }
    const h = window.setTimeout(() => {
      try {
        const drc = runDrc(board), rv = designReviewSplit(board).open
        const n = (s: string, f: { severity: string }[]) => f.filter(x => x.severity === s).length
        const txt = (e: number, w: number, ok: string) => e ? `${e} Fehler${w ? `, ${w} Warnung${w === 1 ? '' : 'en'}` : ''}` : w ? `${w} Warnung${w === 1 ? '' : 'en'}` : ok
        const kind = (e: number, w: number): StepSt['k'] => e ? 'bad' : w ? 'warn' : 'ok'
        const st: Partial<Record<Tab, StepSt>> = {}
        const sc = board.schematic, parts = new Set(sc?.symbols.filter(y => !isPowerDef(sc.defs[y.def])).map(y => y.ref)).size
        const rs = rv.filter(x => x.category === 'Schaltung')
        st.schematic = parts ? { k: kind(n('error', rs), n('warn', rs)), t: txt(n('error', rs), n('warn', rs), 'Schaltungsregeln ohne Befund') } : { k: 'open', t: 'Noch leer' }
        const de = drc.violations.filter(v => v.severity === 'error').length, dw = drc.violations.filter(v => v.severity === 'warn').length
        st.layout = !board.tracks.length && board.footprints.some(f => f.ref) ? { k: 'open', t: 'Noch nicht verlegt' } : { k: kind(de, dw), t: txt(de, dw, 'Regelprüfung ohne Befund') }
        const ce = de + n('error', rv), cw = dw + n('warn', rv)
        st.checks = { k: kind(ce, cw), t: txt(ce, cw, 'Keine offenen Befunde') }
        if (result) { const hot = result.parts.filter(p => p.steadyJunction > p.tMax).length, warm = result.parts.filter(p => p.steadyJunction <= p.tMax && p.steadyJunction > p.tMax - 20).length; st.flow = { k: kind(hot, warm), t: hot ? `${hot} Bauteil${hot === 1 ? '' : 'e'} zu heiß` : warm ? `${warm} grenzwertig` : 'Wärme gerechnet, alles im Rahmen' } }
        else st.flow = { k: 'open', t: 'Noch nicht gerechnet' }
        if (emc) { const e = n('error', emc.findings), w = n('warn', emc.findings); st.emc = { k: kind(e, w), t: txt(e, w, 'Keine Befunde') } }
        else st.emc = { k: 'open', t: 'Noch nicht analysiert' }
        setStepSt(st)
      } catch { setStepSt({}) }
    }, 700)
    return () => window.clearTimeout(h)
  }, [board, preview, result, emc])
  const [chatBig, setChatBig] = useState(false)
  const assistant = useRef<AssistantHandle | null>(null)
  const [wish, setWish] = useState('')
  const askAssistant = (t: string) => { if (!t.trim()) return; setChatBig(true); assistant.current?.ask(t); setWish('') }
  const stepNote = (k: Tab, fallback: string) => {
    if (!board || preview) return fallback
    if (k === 'schematic') { const sc = board.schematic, n = new Set(sc?.symbols.filter(y => !isPowerDef(sc.defs[y.def])).map(y => y.ref)).size; return n ? `${n} Bauteil${n === 1 ? '' : 'e'}` : 'Noch leer' }
    if (k === 'layout') return `${board.footprints.filter(f => f.ref).length} Bauteile · ${board.tracks.length} Bahnen`
    if (k === 'case' && board.case) return caseStudio.size ? `${fmt(caseStudio.size.w, 0)} × ${fmt(caseStudio.size.d, 0)} × ${fmt(caseStudio.size.h, 0)} mm` : 'eingerichtet'
    return fallback
  }
  const chatContext = board ? `Projekt „${board.name}“, Schritt „${TAB_LABEL[tab]}“${selected ? `, gewähltes Bauteil ${selected}` : ''}` : 'kein Projekt geöffnet'

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault(); setDrag(false)
    const f = e.dataTransfer.files[0]
    if (f) load(f.name, new Uint8Array(await f.arrayBuffer()))
  }
  const open = async () => { const r = await openBoardFile(); if (r) load(r.name, r.bytes, undefined, r.path) }
  const demo = () => { load(DEMO_FILE, new TextEncoder().encode(demoKicadPcb()), DEMO_POWER); notify('Demo-Platine geladen', 'info') }

  // Tutorial mit Demo-Platine: das offene Projekt (auch ein ungespeichertes) wird geparkt und beim Beenden zurückgeholt
  // Ungespeichertes geparktes Projekt: liegt im eigenen Sicherungsplatz 'parked' (parked: true). Die Auto-Sicherung sichert
  // die Demo nicht, das Speichern löscht nur 'last'; bei Absturz/Schließen bietet der nächste Start das Projekt an.
  const tourStash = useRef<{ board: Board; clean: Board | null; filePath: string | null; tab: Tab; past: Board[]; future: Board[]; edges: typeof docEdges.current; parked: boolean } | null>(null)
  const tourDemo = useRef<Board | null>(null)
  const startTour = (id: string) => {
    const t = tourById(id)
    setHelp(null); setAsideOpen(true)
    if (!t) return
    if (t.demo) {
      // Während einer Bibliotheks-Vorschau ist das eigentliche Projekt das geparkte
      const own = preview ? back : board, ownClean = preview ? backClean : clean
      const unsaved = !!own && own !== ownClean
      if (own && unsaved && !window.confirm(`Das Tutorial lädt die Demo-Platine.\n\n„${own.name}“ hat ungespeicherte Änderungen. Sie gehen nicht verloren: BoardLab legt das Projekt beiseite, sichert es in einem eigenen Platz und öffnet es beim Beenden des Tutorials wieder. Stürzt BoardLab ab oder wird es vorher geschlossen, bietet der nächste Start das Projekt zum Wiederherstellen an.\n\nTutorial starten?`)) return
      if (own && unsaved) void backupWrite(own.name, saveProject(own), 'parked')
      tourStash.current = own ? { board: own, clean: ownClean, filePath: filePathRef.current, tab, past, future, edges: docEdges.current, parked: unsaved } : null
      try {
        const d = importBoard(DEMO_FILE, new TextEncoder().encode(demoKicadPcb()))
        adopt(d, DEMO_POWER); setPreview(false); setBack(null); setLibOpen(false); attach(null)
        tourDemo.current = d; tourDemoDoc.current = docSeq.current
      } catch (e) {
        setError((e as Error).message)
        if (tourStash.current?.parked) void backupClear('parked')
        tourStash.current = null; return
      }
    } else { tourStash.current = null; tourDemo.current = null; tourDemoDoc.current = null }
    setTour(id)
  }
  const endTour = () => {
    setTour(null)
    const s = tourStash.current, d = tourDemo.current
    tourStash.current = null; tourDemo.current = null; tourDemoDoc.current = null
    if (!s) return
    // Hat der Nutzer während des Tutorials ein anderes Projekt geöffnet, nicht ungefragt schließen
    const onDemo = !!board && !!d && board.name === d.name && !preview
    const otherDirty = !onDemo && !!board && board !== clean
    if (!onDemo && board && !window.confirm(`Zurück zu „${s.board.name}“?\n\nDas jetzt offene Projekt „${board.name}“ wird dabei geschlossen${otherDirty ? ' – seine ungespeicherten Änderungen werden beiseitegelegt und auf der Startseite zum Wiederherstellen angeboten' : ''}.${s.parked ? `\n\nAbbrechen: „${board.name}“ bleibt offen; „${s.board.name}“ bleibt gesichert und wird auf der Startseite zum Wiederherstellen angeboten.` : ''}`)) {
      if (board !== clean) void backupWrite(board.name, saveProject(board))
      // das geparkte Projekt bleibt im eigenen Platz und wird angeboten
      if (s.parked) setParked({ name: s.board.name, time: Date.now(), text: saveProject(s.board) })
      return
    }
    // Das geschlossene, ungespeicherte Projekt rückt in den Platz 'parked' (es ist jetzt das beiseitegelegte); sonst wird
    // der Platz frei – das zurückgeholte Projekt ist wieder offen und wird ab jetzt normal gesichert
    if (otherDirty) { const text = saveProject(board!); void backupWrite(board!.name, text, 'parked'); setParked({ name: board!.name, time: Date.now(), text }) }
    else if (s.parked) void backupClear('parked')
    adopt(s.board); setClean(s.clean); setPast(s.past); setFuture(s.future); docEdges.current = s.edges
    setPreview(false); setBack(null); attach(s.filePath); setTab(s.tab)
    if (s.parked) void backupWrite(s.board.name, saveProject(s.board))
  }
  useEffect(() => { initialBoardFile().then(r => { if (r) load(r.name, r.bytes, undefined, r.path) }) }, [load])
  useEffect(() => { if (modelStatus) console.info('[BoardLab] ' + modelStatus) }, [modelStatus])
  // Entwicklung: Datei direkt per URL laden (?file=/pfad im Dev-Server)
  useEffect(() => {
    const u = new URLSearchParams(location.search).get('file')
    if (u) fetch(u).then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error('Datei nicht gefunden: ' + u))).then(b => load(u.split('/').pop()!, new Uint8Array(b))).catch(e => setError(e.message))
  }, [load])
  const shot = () => { const v = viewer.current; if (v && board) saveFile(`${board.name}.png`, v.screenshot(), true) }

  const W = board ? board.bbox.maxX - board.bbox.minX : 0, H = board ? board.bbox.maxY - board.bbox.minY : 0
  const curTime = result ? result.times[frame] : 0
  const curMax = useMemo(() => {
    if (!result) return 0
    const f = heatFieldOf(result, heatField, steady, frame)
    let m = -Infinity
    for (let i = 0; i < f.length; i++) if (result.inside[i] && f[i] > m) m = f[i]
    return m
  }, [result, frame, steady, heatField])

  return (
    <div className={'app' + (narrow ? ' narrow' : '') + (asideOpen ? '' : ' noaside')} onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
      <header>
        <div className="brand"><span className="logo" /><span className="brandname">BoardLab</span></div>
        <button onClick={open} title="Projekt oder Platine öffnen (KiCad, Altium, EasyEDA, BoardLab)"><Icon name="open" /><span className="lbl">Öffnen…</span></button>
        {board && !preview && <button className={dirty ? 'save-dirty' : ''} onClick={saveNow} data-help="open" title={filePath ? `Speichert nach ${filePath} (Strg+S)` : 'Als BoardLab-Projekt speichern – fragt nach Ort und Namen (Strg+S)'}><Icon name="save" /><span className="lbl">Speichern</span></button>}
        {board && !preview && saveBusy && <span className="savebusy" role="status" title={`Schreibt noch nach ${filePath ?? 'die Projektdatei'}. Ein weiteres Strg+S ist vorgemerkt und wird danach nachgeholt. Hängt das Netzlaufwerk, sichert „Speichern unter …" sofort an einen anderen Ort.`}>Speichert …</span>}
        {board && !preview && <button className="xopt" onClick={() => void saveBoard(true)} data-help="open" title="Projekt unter neuem Namen oder an anderem Ort speichern (Strg+Umschalt+S)"><Icon name="saveas" /><span className="lbl">Speichern unter …</span></button>}
        <span className="hsep" />
        <button className="opt" onClick={newProject} title="Neuen Entwurf mit Schaltplan und leerer Platine beginnen"><Icon name="plus" /><span className="lbl">Neu</span></button>
        <button className="ghost opt" onClick={demo} title="Fertig verlegte Beispielplatine (Motortreiber) laden"><Icon name="demo" /><span className="lbl">Demo-Platine</span></button>
        <span className="hsep" />
        <button className={libOpen ? 'on opt' : 'opt'} onClick={() => setLibOpen(o => !o)} data-help="library" title="Bauteilbibliothek: Symbole, Footprints, 3D-Modelle, Online-Kataloge"><Icon name="library" /><span className="lbl">Bibliothek</span></button>
        <button className={calc ? 'on' : ''} data-help="calc" title="Rechner: Leiterbahnbreite, Via, Impedanz, Abstand, E-Reihen, Spannungsteiler" onClick={() => { setLibOpen(false); setCalcPreset(null); setCalc(c => c ? null : lastCalcTab()) }}><Icon name="calc" /><span className="lbl">Rechner</span></button>
        {preview && <button className="ghost" onClick={goBack}>{back ? `← Zurück zu ${back.name}` : 'Vorschau schließen'}</button>}
        {board && <div className="boardname" title={board.name}>{board.name}{dirty && <i className="dirty" title="Ungespeicherte Änderungen – Strg+S speichert. Bis dahin läuft eine Sicherung im Hintergrund mit." />}<small>{preview ? 'Vorschau aus der Bibliothek · ' : ''}{!preview && lock ? <span title={lockText(lock)} style={{ color: 'var(--warn)', cursor: 'pointer' }} onClick={() => setLockHidden(false)}>auch auf {lock.host} geöffnet · </span> : null}{fmt(W)} × {fmt(H)} mm · {board.copperLayers.length} Lagen · {board.footprints.filter(f => f.ref).length} Bauteile</small></div>}
        <span className="grow" />
        <button className="hsearch" data-help="palette" aria-label="Befehle und Hilfe durchsuchen" data-tip="Befehle, Schritte und Hilfe durchsuchen" onClick={() => setPalette(true)}><Icon name="search" /><span className="lbl">Suchen oder Befehl …</span><kbd>Strg K</kbd></button>
        <UpdateChip s={upd} onClick={() => setUpdOpen(true)} />
        {board && <button className={asideOpen ? 'icon asidebtn on' : 'icon asidebtn'} aria-pressed={asideOpen} aria-label="Rechte Seitenleiste ein- oder ausblenden" data-tip={(asideOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden') + ' (Strg+B)'} onClick={toggleAside}><Icon name="sidebar" /></button>}
        <button className="icon themebtn" aria-label={`Design wechseln, aktuell ${THEME_LABEL[themeCtl.pref]}`} data-tip={`Design: ${THEME_LABEL[themeCtl.pref]} – klicken zum Wechseln`} onClick={cycleTheme}><Icon name={themeCtl.pref === 'system' ? 'auto' : themeCtl.pref === 'light' ? 'sun' : 'moon'} /></button>
        <button className={help !== null ? 'helpbtn on opt' : 'helpbtn opt'} data-help="help" title="Hilfe zu dieser Stelle (F1)" onClick={() => setHelp(h => h !== null ? null : contextTopic(tab, !!board, libOpen))}><Icon name="help" /><span className="lbl">Hilfe</span></button>
      </header>

      <div className="body">
      <nav className="rail">
        <div className="steps">
          {STEPS.map((g, gi) => <div key={g.group} className="stepgrp">
            <div className="grp">{g.group}{gi === 0 && <button className="mini" title={narrow ? 'Leiste breit zeigen' : 'Leiste schmal machen (mehr Platz für die Platine)'} onClick={() => { setNarrow(!narrowPref); localStorage.setItem('boardlab:rail', narrowPref ? 'wide' : 'narrow') }}>{narrow ? '»' : '«'}</button>}</div>
            {g.items.map(([k, l, note]) => { const n = STEPS.slice(0, gi).reduce((c, x) => c + x.items.length, 0) + g.items.findIndex(x => x[0] === k) + 1
              return <button key={k} className={tab === k ? 'step on' : 'step'} disabled={!board} onClick={() => setTab(k)} data-help={TAB_HELP[k]} data-label={l} title={[narrow ? l : '', stepSt[k] ? (narrow ? ': ' : '') + stepSt[k]!.t : ''].join('') || undefined} aria-current={tab === k ? 'step' : undefined}><i>{n}</i><span><b>{l}</b><small>{stepNote(k, note)}</small></span>{board && !preview && stepSt[k] && <em className={'st ' + stepSt[k]!.k} role="img" aria-label={stepSt[k]!.t} />}</button> })}
          </div>)}
          {!board && <div className="railhint">Öffne ein Projekt oder lade die Demo-Platine – dann werden die Schritte frei.</div>}
          {board && !preview && !narrow && <div className="stlegend" aria-hidden="true"><span><em className="st ok" />in Ordnung</span><span><em className="st warn" />Warnung</span><span><em className="st bad" />Fehler</span><span><em className="st open" />offen</span></div>}
        </div>
        {narrow && !chatBig ? <button className="assistbtn" title="Assistent öffnen" data-help="assistant" onClick={() => setChatBig(true)}>✦</button> : null}
        <div className={narrow && !chatBig ? 'assistwrap hidden' : 'assistwrap'}><AssistantPanel context={chatContext} big={chatBig} setBig={setChatBig} handle={h => { assistant.current = h }} /></div>
      </nav>

      <main>
        <section className={board ? 'stage' : 'stage blank'}>
          <div className="canvas" ref={host} data-help={board ? TAB_HELP[tab] : 'start'} />
          {!board && (
            <div className="empty" data-help="start">
              <div className="card">
                <h1>Platine ansehen, prüfen, simulieren</h1>
                <p>Datei hierher ziehen oder öffnen. Die Platine wird bestückt in 3D dargestellt, auf Fertigbarkeit geprüft und thermisch simuliert – bevor du bestellst.</p>
                {backup && <div className="advice restore" data-help="backup">
                  <b>Nicht gespeicherte Arbeit gefunden</b>
                  <div>{backup.name} · Stand {new Date(backup.time).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}</div>
                  <div className="row"><button className="primary" onClick={restoreBackup}>Wiederherstellen</button><button onClick={() => { setBackup(null); void backupClear() }}>Verwerfen</button></div>
                </div>}
                {parked && <div className="advice restore" data-help="backup">
                  <b>Beiseitegelegtes Projekt gefunden</b>
                  <div>{parked.name} · Stand {new Date(parked.time).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })} · ungespeichert (z. B. während eines Tutorials geparkt)</div>
                  <div className="row"><button className="primary" onClick={restoreParked}>Wiederherstellen</button><button onClick={() => { if (window.confirm(`„${parked.name}“ endgültig verwerfen? Die ungespeicherten Änderungen sind dann weg.`)) { setParked(null); void backupClear('parked') } }}>Verwerfen</button></div>
                </div>}
                <div className="row"><button className="primary" onClick={open}>Platine öffnen…</button><button onClick={newProject}>Neuer Entwurf</button><button onClick={demo}>Demo-Platine laden</button></div>
                {chatApi && <div className="wish">
                  <textarea rows={2} value={wish} placeholder="Oder beschreiben, was gebaut werden soll – z. B. „Dimmer für einen 12-V-LED-Streifen bis 3 A mit Hohlbuchse“" onChange={e => setWish(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); askAssistant(wish) } }} />
                  <button className="primary" disabled={!wish.trim()} onClick={() => askAssistant(wish)}>Bauen lassen</button>
                </div>}
                <ul className="formats"><li className="ok">KiCad <code>.kicad_pcb</code></li><li className="ok">Altium Designer <code>.PcbDoc</code></li><li className="ok">EasyEDA Pro <code>.epro2</code>, <code>.epro</code>, <code>.eprj3</code> und Standard <code>.json</code></li><li className="ok">BoardLab-Projekt <code>.boardlab</code></li></ul>
                <ul className="quick" aria-label="Wichtige Tastenkürzel"><li><kbd>Strg K</kbd>Befehle suchen</li><li><kbd>F1</kbd>Hilfe zu dieser Stelle</li><li><kbd>Strg S</kbd>Speichern</li><li><kbd>Strg B</kbd>Seitenleiste</li></ul>
              </div>
            </div>
          )}
          {newDlg && <NewProjectDialog make={emptyBoard} onCreate={createProject} onClose={() => setNewDlg(false)} />}
          {updOpen && upd && updateApi && <UpdateDialog api={updateApi} s={upd} onClose={() => setUpdOpen(false)} />}
          {error && <div className="toast" role="alert" onClick={() => setError('')} title="Klicken zum Schließen"><Icon name="warn" />{error}</div>}
          {drag && <div className="dropping">Datei hier ablegen</div>}
          {board && (
            <div className="viewbar">
              <button onClick={() => viewer.current?.view('iso')}>3D</button>
              <button onClick={() => viewer.current?.view('top')}>Oben</button>
              <button onClick={() => viewer.current?.view('bottom')}>Unten</button>
              <button onClick={() => viewer.current?.view('front')}>Flach</button>
              <span className="sep" />
              <label className="check"><input type="checkbox" checked={showParts} onChange={e => setShowParts(e.target.checked)} />Bauteile</label>
              <span className="sep" />
              {tab === 'view' && netFocus && netIndexByName(board, netFocus) > 0 && <><button className="on" data-help="layout-nets" title="Hervorhebung aufheben" onClick={() => setNetFocus('')}>Netz {netFocus.replace(/^\//, '')} ✕</button><span className="sep" /></>}
              <button onClick={shot} title="Bild speichern">Bild</button>
            </div>
          )}
          {board && tab === 'case' && caseStudio.features}
          {board && tab === 'case' && caseStudio.overlay}
          {board && curShown && (
            <div className={heatShown ? 'legend cur second' : 'legend cur'} title={curMode === 'j' ? 'Stromdichte im Kupfer' : curMode === 'i' ? 'Strom je Leiterbahn (Flächen blass nach Stromdichte)' : 'Spannungsabfall gegen die Quelle'}>
              <div className="bar" style={{ background: `linear-gradient(to top, ${Array.from({ length: 12 }, (_, i) => flowCss(i / 11)).join(',')})` }} />
              <div className="ticks">{[1, 0.75, 0.5, 0.25, 0].map(t => { const q = curMode === 'v' ? t : Math.pow(t, 1 / 0.6)
                return <span key={t}>{curMode === 'j' ? `${fmt(curScale.j * q, curScale.j * q < 10 ? 1 : 0)} A/mm²` : curMode === 'i' ? `${fmt(curScale.i * q, curScale.i < 1 ? 3 : 2)} A` : `${fmt(curScale.v * q * 1000, curScale.v < 0.01 ? 2 : 0)} mV`}</span> })}</div>
              <b className="cap">{curMode === 'j' ? 'Stromdichte' : curMode === 'i' ? 'Strom' : 'ΔU'}</b>
            </div>
          )}
          {board && tab === 'flow' && flowTip && !pinMenu && <div className="flowtip" style={{ left: flowTip.x + 14, top: flowTip.y + 14 }}>{flowTip.lines.map((l, i) => i ? <div key={i}>{l}</div> : <b key={i}>{l}</b>)}</div>}
          {board && tab === 'flow' && pinMenu && <PinMenu at={pinMenu} own={curTerms} setOwn={setCurTerms} volts={netVolts} auto={autoPower} powers={powers} eff={effPowers} setPower={setOnePower} onClose={() => setPinMenu(null)} />}
          {board && heatShown && result && (
            <>
              <div className="legend">
                <div className="bar" style={{ background: `linear-gradient(to top, ${Array.from({ length: 12 }, (_, i) => turboCss(i / 11)).join(',')})` }} />
                <div className="ticks">{[1, 0.75, 0.5, 0.25, 0].map(t => <span key={t}>{Math.round(scale.lo + (scale.hi - scale.lo) * t)} °C</span>)}</div>
              </div>
              <div className="timeline">
                <button className="play" onClick={() => { if (steady) setSteady(false); if (frame >= result.frames.length - 1) setFrame(0); setPlaying(p => !p) }}>{playing ? '❚❚' : '▶'}</button>
                <input type="range" min={0} max={result.frames.length - 1} value={frame} disabled={steady} onChange={e => { setPlaying(false); setFrame(+e.target.value) }} />
                <div className="time">{steady ? 'stationär' : curTime >= 60 ? `${Math.floor(curTime / 60)} min ${Math.round(curTime % 60)} s` : `${Math.round(curTime)} s`}</div>
                <div className="tmax">max. {fmt(curMax)} °C</div>
                <label className="check"><input type="checkbox" checked={steady} onChange={e => { setSteady(e.target.checked); setPlaying(false) }} />Endzustand</label>
                {result.fields?.length > 1 && <select className="heatlayer" value={heatField < result.fields.length ? heatField : -1} data-help="thermal-layers" title="Welche Lage das Wärmebild zeigt – „heißeste Lage“ ist je Stelle der höchste Wert" onChange={e => setHeatField(+e.target.value)}>
                  <option value={-1}>heißeste Lage</option>
                  {result.fields.map((f, i) => <option key={f.name} value={i}>{f.name}{f.side === 'inner' ? ` (${f.layers.length})` : ''}</option>)}
                </select>}
                <label className="check op">Deckkraft<input type="range" min={0.2} max={1} step={0.02} value={opacity} onChange={e => setOpacity(+e.target.value)} /></label>
              </div>
            </>
          )}
        </section>

        {board && (
          <aside data-help={TAB_HELP[tab]}>
            {tab === 'view' && <ViewPanel board={board} pkgs={pkgs} style={style} setStyle={setStyle} selected={selected} resolved={resolved} lib={lib} setLib={setLib} modelStatus={modelStatus} realModels={realModels} setRealModels={setRealModels} modelLib={modelLib} assignModel={assignModel} placements={placements} exportStep={exportStep} autoState={autoState} retryAuto={retryAuto} onChange={editBoard} setSelected={r => { setSelected(r); if (r) viewer.current?.focus(r) }} />}
            {tab === 'case' && caseStudio.panel}
            {tab === 'flow' && <>
              <FlowViewBar view={flowView} setView={setFlowView} mode={curMode} setMode={setCurMode} layer={curLayer} setLayer={setCurLayer} layers={board.copperLayers}
                anim={curFlow} setAnim={setCurFlow} joule={joule} setJoule={setJoule} hasCur={curResults.length > 0} />
              <ThermalPanel board={board} pkgs={pkgs} powers={powers} setPowers={setPowers} auto={autoPower} settings={settings} setSettings={setSettings}
                result={result} progress={progress} run={runFlow} selected={selected} setSelected={r => { setSelected(r); if (r && !curShown) viewer.current?.focus(r) }}
                resolved={resolved} lib={lib} setLib={setLib} sinks={sinks} setSinks={setSinks} baseline={baseline} suggest={suggest} clearBaseline={() => setBaseline(null)}
                copperHeat={joule ? curResults.reduce((s, r) => s + r.power, 0) : 0} partLoads={partLoads}
                pins={<PinsSection board={board} pkgs={pkgs} own={curTerms} setOwn={setCurTerms} plan={flowPlan} volts={netVolts} sel={flowSel} setSel={setFlowSel} />}
                busy={curProgress !== null ? curProgress * 0.5 : progress !== null ? (flowPlan.ready.length ? 0.5 : 0) + progress * (flowPlan.ready.length ? 0.5 : 1) : null}
                busyText={curProgress !== null ? `Ströme … ${Math.round(curProgress * 100)} %` : progress !== null ? `Wärme … ${Math.round(progress * 100)} %` : undefined}
                runDisabled={!flowPlan.ready.length && Object.values(effPowers).every(p => !(p > 0))}
                runText={!flowPlan.ready.length && Object.values(effPowers).every(p => !(p > 0)) ? 'Erst Quelle/Last oder Leistung festlegen' : flowPlan.ready.length ? `Ströme (${flowPlan.ready.length} Netz${flowPlan.ready.length === 1 ? '' : 'e'}) und Wärme berechnen` : 'Simulation starten'}
                afterRun={<CurrentResults results={curResults} errors={curErrors} tracks={tracksFlow} sel={flowSel} setSel={setFlowSel} stale={!!curSig && curSig !== planSig} temp={curSettings.copperTemp} />}
                kz={board.thermalMeasure?.calib && result?.model === 'lagen' ? { value: board.thermalMeasure.calib.kz, calibrated: board.thermalMeasure.calib.n } : undefined}
                measure={<ThermalMeasurePanel board={board} result={result} simAmbient={settings.ambient} onChange={b => editBoard(b, { view: true })} calibrate={calibrateThermal} selected={selected} />} />
            </>}
            {tab === 'measure' && <div className="seg measureseg">
              <button className={measureView === 'sim' ? 'on' : ''} onClick={() => setMeasureView('sim')}>Simulation</button>
              <button className={measureView === 'circuit' ? 'on' : ''} onClick={() => setMeasureView('circuit')} data-help="circuit-sim">Schaltungsanalyse</button>
              <button className={measureView === 'checks' ? 'on' : ''} onClick={() => setMeasureView('checks')} data-help="expect">Prüfungen{board.checks?.length ? ` (${board.checks.length})` : ''}</button>
              <button className={measureView === 'bringup' ? 'on' : ''} onClick={() => setMeasureView('bringup')}>Inbetriebnahme</button>
              <button className={measureView === 'datasheets' ? 'on' : ''} onClick={() => setMeasureView('datasheets')} data-help="datasheets">Datenblätter{board.datasheets ? ` (${Object.keys(board.datasheets).length})` : ''}</button>
            </div>}
            {tab === 'measure' && measureView === 'checks' && <ExpectPanel board={board} pkgs={pkgs} lib={lib} cfg={simCfg} powers={effPowers} thermal={result} ambient={settings.ambient}
              run={{ results: chkRun?.results ?? [], busy: chkBusy, stale: chkStale, error: chkRun?.error, ms: chkRun?.ms, runNow: startChecks }}
              onChange={b => editBoard(b, { view: true })} showSpot={r => { setSelected(r); viewer.current?.focus(r) }} quickNets={quickNets} />}
            {tab === 'measure' && measureView === 'circuit' && <SimPanel board={board} showPart={r => { setSelected(r); viewer.current?.focus(r) }} />}
            {tab === 'measure' && measureView === 'bringup' && <BringupPanel board={board} pkgs={pkgs} lib={lib} cfg={simCfg} powers={powers} thermal={result} ambient={settings.ambient}
              onChange={b => editBoard(b, { view: true })} showSpot={s => { setSelected(s.ref); viewer.current?.focus(s.ref) }} />}
            {tab === 'measure' && measureView === 'datasheets' && <DatasheetPanel board={board} onChange={b => editBoard(b, { view: true })} />}
            {tab === 'measure' && measureView === 'sim' && <MeasurePanel built={circuit.b} buildError={circuit.err} data={simData} live={simLive} running={simRunning} runSnap={runSnap} toggleLive={toggleLive}
              windowMs={windowMs} setWindowMs={setWindowMs} cfg={simCfg} setCfg={setSimCfg} probes={probes} setProbes={setProbes} red={red} black={black} setRed={setRed} setBlack={setBlack}
              selected={selected} toggleSwitch={toggleSwitch} power={simPower} applyPowers={applyPowers} findings={simFindings} simTime={simData ? simData.t[simData.t.length - 1] : 0} failed={simFailed}
              fwSrc={fwSrc} setFwSrc={setFwSrc} fwOn={fwOn} setFwOn={setFwOn} fw={fw} fwActive={fwActive} serial={serial} fwError={fwError}
              showPart={r => { setSelected(r); viewer.current?.focus(r) }} />}
            {tab === 'emc' && <EmcPanel board={board} result={emc} run={runEmc} selNet={emcNet} setSelNet={setEmcNet} selLoop={emcLoop} setSelLoop={setEmcLoop} />}
            {tab === 'checks' && <ChecksPanel board={board} result={result} pkgs={pkgs} lib={lib} powers={effPowers} extra={emc?.findings ?? NO_FINDINGS} onChange={b => editBoard(b, { view: true })} stale={staleRes} onShow={f => { setSpot({ ...(f.at ? { at: f.at } : {}), ...(f.refs?.[0] ? { ref: f.refs[0] } : {}), n: Date.now() }); setTab('layout') }} />}
            {tab === 'checks' && <MatePanel board={board} onChange={b => editBoard(b, { view: true })} />}
            {tab === 'bom' && <BomPanel key={proj} board={board} go={setTab} onChange={editBoard} caseBom={caseStudio.bom} simChecks={orderChecks} />}
          </aside>
        )}
      </main>
      </div>
      {tab === 'layout' && board && <LayoutEditor key={board.name + '|' + proj} board={board} onChange={editBoard} undo={undo} redo={redo} canUndo={past.length > 0} canRedo={future.length > 0} onSave={saveNow} onSaveAs={preview ? undefined : saveAsNow} savePath={preview ? null : filePath}
        placing={placing} onPlaced={() => setPlacing(null)} openLibrary={() => setLibOpen(true)} probe={probe} onProbe={setProbe} spot={spot} viaFlows={viaFlows} goSchematic={() => setTab('schematic')}
        netFocus={netFocus} onNetFocus={setNetFocus} goView={() => setTab('view')} onNotice={setError}
        openCalc={(t, p) => { setLibOpen(false); setCalcPreset(p ?? null); setCalc(t) }} />}
      {tab === 'schematic' && board && <SchematicEditor key={board.name + '|' + proj} board={board} onChange={editBoard} undo={undo} redo={redo} canUndo={past.length > 0} canRedo={future.length > 0} onSave={saveNow} onSaveAs={preview ? undefined : saveAsNow} savePath={preview ? null : filePath}
        placing={placingSym} onPlaced={() => setPlacingSym(null)} openLibrary={() => { setFpFor(null); setLibOpen(true) }} pickFootprint={ref => { setFpFor(ref); setLibOpen(true) }} goLayout={() => setTab('layout')} probe={probe} onProbe={setProbe} />}
      {libOpen && <LibraryBrowser onClose={() => { setLibOpen(false); setFpFor(null) }} onPreview={showLibPart} onPlace={board && !preview ? lf => { setPlacing(lf); setLibOpen(false); setTab('layout') } : undefined}
        onPlaceSymbol={board && !preview ? p => { setPlacingSym(p); setLibOpen(false); setTab('schematic') } : undefined}
        pickFor={fpFor ?? undefined} onPickFootprint={id => {
          const s = board?.schematic
          if (board && s && fpFor) editBoard({ ...board, schematic: { ...s, symbols: s.symbols.map(y => y.ref === fpFor ? { ...y, footprint: id } : y) } })
          setLibOpen(false); setFpFor(null)
        }} />}
      {calc && <CalcPanel board={preview ? null : board} onChange={editBoard} undo={undo} canUndo={past.length > 0} tab={calc} setTab={setCalc} preset={calcPreset} onClose={() => { setCalc(null); setCalcPreset(null) }} />}
      {palette && <CommandPalette onClose={() => setPalette(false)} onHelp={id => setHelp(id)} onAsk={chatApi ? askAssistant : undefined} commands={[
        ...STEPS.flatMap(g => g.items.map(([k, l, d]): Command => ({ id: 'tab:' + k, label: l, group: 'Schritt', hint: d + ' ' + g.group + (TAB_WORDS[k] ? ' ' + TAB_WORDS[k] : ''), run: () => setTab(k) }))),
        { id: 'open', label: 'Öffnen …', group: 'Datei', hint: 'KiCad Altium EasyEDA laden', run: () => void open() },
        { id: 'new', label: 'Neuer Entwurf', group: 'Datei', hint: 'neu leer projekt', run: newProject },
        { id: 'demo', label: 'Demo-Platine laden', group: 'Datei', hint: 'beispiel motortreiber', run: demo },
        ...(board ? [{ id: 'save', label: 'Projekt speichern', group: 'Datei', keys: 'Strg+S', hint: 'sichern boardlab' + (filePath ? ' ' + filePath : ''), run: () => void saveBoard() },
          { id: 'saveas', label: 'Projekt speichern unter …', group: 'Datei', keys: 'Strg+Umschalt+S', hint: 'sichern boardlab neue datei kopie', run: () => void saveBoard(true) }] : []),
        ...(past.length ? [{ id: 'undo', label: 'Rückgängig', group: 'Bearbeiten', keys: 'Strg+Z', hint: 'zurück undo', run: undo }] : []),
        ...(future.length ? [{ id: 'redo', label: 'Wiederherstellen', group: 'Bearbeiten', keys: 'Strg+Y', hint: 'redo vor', run: redo }] : []),
        { id: 'lib', label: 'Bibliothek', group: 'Werkzeug', hint: 'bauteile symbole footprints suchen', run: () => setLibOpen(true) },
        { id: 'calc', label: 'Rechner', group: 'Werkzeug', hint: 'leiterbahnbreite via impedanz abstand e-reihe spannungsteiler', run: () => { setLibOpen(false); setCalcPreset(null); setCalc(lastCalcTab()) } },
        ...(chatApi ? [{ id: 'chat', label: 'Assistent groß öffnen', group: 'Assistent', hint: 'chat ki claude lokal', run: () => setChatBig(true) }] : []),
        { id: 'rail', label: narrowPref ? 'Schrittleiste breit zeigen' : 'Schrittleiste schmal machen', group: 'Ansicht', hint: 'leiste platz', run: () => { setNarrow(!narrowPref); localStorage.setItem('boardlab:rail', narrowPref ? 'wide' : 'narrow') } },
        ...(board ? [{ id: 'aside', label: asideOpen ? 'Rechte Seitenleiste ausblenden' : 'Rechte Seitenleiste einblenden', group: 'Ansicht', keys: 'Strg+B', hint: 'panel leiste platz einklappen', run: toggleAside }] : []),
        { id: 'theme-system', label: 'Design: dem System folgen', group: 'Ansicht', hint: 'hell dunkel farbe theme modus automatisch', run: () => { themeCtl.set('system'); notify('Design: System (folgt dem Betriebssystem)', 'info') } },
        { id: 'theme-light', label: 'Design: Hell', group: 'Ansicht', hint: 'hell dunkel farbe theme modus tag', run: () => { themeCtl.set('light'); notify('Design: Hell', 'info') } },
        { id: 'theme-dark', label: 'Design: Dunkel', group: 'Ansicht', hint: 'hell dunkel farbe theme modus nacht', run: () => { themeCtl.set('dark'); notify('Design: Dunkel', 'info') } },
        { id: 'help', label: 'Hilfe zu dieser Stelle', group: 'Hilfe', keys: 'F1', hint: 'anleitung', run: () => setHelp(contextTopic(tab, !!board, libOpen)) }
      ]} />}
      {/* Fremde Sperre: gut sichtbar über allen Ansichten, blockiert aber nichts */}
      {board && !preview && lock && !lockHidden && <div className="advice" role="alert" data-help="open" style={{ position: 'fixed', left: '50%', bottom: 18, transform: 'translateX(-50%)', zIndex: 40, width: 'min(680px, 80vw)', margin: 0, background: 'var(--panel)', borderColor: 'var(--warn-line)', boxShadow: 'var(--sh-3)' }}>
        <b>Projekt ist schon anderswo geöffnet</b>
        <div>{lockText(lock)}</div>
        <div className="row" style={{ marginTop: 8 }}><button onClick={() => void saveBoard(true)} title="Eigenen Stand als neue Datei speichern (Strg+Umschalt+S)">Speichern unter …</button><button onClick={() => setLockHidden(true)}>Ausblenden</button></div>
      </div>}
      {notes.length > 0 && <div className="toasts" role="status" aria-live="polite">{notes.map(n => <div key={n.id} className={'toast2 ' + n.kind} onClick={() => setNotes(l => l.filter(x => x.id !== n.id))}><Icon name={n.kind === 'ok' ? 'check' : 'info'} />{n.text}</div>)}</div>}
      {help !== null && <HelpView topic={help} onTopic={setHelp} onClose={() => setHelp(null)} startTour={startTour} />}
      {tour && tourById(tour) && <TourOverlay key={tour} tour={tourById(tour)!} onEnd={endTour} onTab={k => { if (board) setTab(k) }} />}
    </div>
  )
}

export { fmt, MASKS }
export type { MaskColor }
