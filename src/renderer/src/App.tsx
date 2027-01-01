import { AiReviewCard } from './aiReviewCard'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Vec2 } from '@core/model'
import { boardName, importBoard, kicadProjectOf, kicadRulesOf } from '@core/importBoard'
import { importNotes } from '@core/import/notes'
import { askBoard, closeChoice, LoadingBox } from './boardChoice'
import { ImportStopped, readImport, stopImport } from './importJob'
import { ViewTools } from './viewTools'
import { modelSummary, standCount } from './modelRows'
import { demoKicadPcb } from '@core/demo'
import { drawnParts } from '@core/drawnParts'
import { classify } from '@core/packages'
import { defaultThermalSettings, type ThermalResult, type ThermalSettings } from '@core/thermal/solver'
import { resolvePart, suggestHeatsink, heatsinkById, type PartLibrary, type ResolvedPart } from '@core/parts/resolve'
import { looseBodies } from './three/bodies/loose'
import { Viewer, type StepMeshData } from './three/viewer'
import { applyAuto, autoKey, findModels, forgetRejected, foundMore, rejectWrong, wantsModel, type AutoModel } from './modelAuto'
import { defaultTransform, deleteModel, libModelKey, libraryPlacement, loadLibrary, saveModel, type LibraryModel, type ModelTransform } from './modelLibrary'
import { keepModels, ModelStore } from './modelLoad'
import { quiet, rootOf, sameParts, sameState } from './quiet'
import { styleOf } from './boardStyle'
import { MASKS, type BoardStyle, type MaskColor } from './three/paint'
import { turboCss } from './three/colormap'
import { stageNow } from './claudeViewRules'
import { ClaudeStrip, say, stepFor, useClaudeView, useWeakLink, WeakLink, type ClaudeEnd } from './claudeView'
import { flushSync } from 'react-dom'
import { SWAPS } from '../../net/gemeinsam'
import { plainName } from '../../net/namen'
import { pickedNow } from './picked'
import { fromPeek, PeekGate, type PeekFrame } from './claudePeek'
import { canSaveInPlace, onSaveAsks, readAgain, onBackupTrouble, shelfDropSame, windowApi, beforeDrop, beforeList, beforeRead, type BeforeItem, attachProject, backupClear, backupPutAside, backupPutAsideStrict, onShelfChange, projectStamp, backupRead, backupWrite, backupWriteStrict, chatApi, droppedFiles, initialBoardFile, ipcMessage, onLiveRequest, onOwnRequest, type OwnDesk, openBoardFile, saveFile, saveProjectAs, saveProjectFile, shelfAdd, shelfDrop, shelfList, shelfRead, type ShelfItem, updateApi, viewApi, type Backup, type OpenedFile, type ProjectLock } from './platform'
import { givenBoards, replacesProject } from '../../assistant/entwurf'
import { version as APP_VERSION } from '../../../package.json'
import { UpdateChip, UpdateDialog } from './updateDialog'
import { OFF_TEXT, setOffline, useOffline } from './offline'
import { later, loadRest } from './later'
import { ClaudeDialog } from './claudeDialog'
import { isEasy, lastBoardOf, useSource, type SourceRun } from './quelle'
import { EasyTile, SourceStrip } from './quelleView'
import { easyApi, readBoardPath, sourceApi } from './platform'
import { findBoards } from './importJob'
import type { ChecksInput } from './checksData'
import { openChecksTab, type ChecksTab } from './checksPanel'
import { MODE_KEY, MODES, startMode, stepShown, type Mode } from './modes'
import type { MarkId } from './statusJob'
import { useVerdict, type OrderFacts } from './verdictJob'
import { VerdictHead, type MarkSet } from './verdictPanel'
import { FixBriefCard, type AiTarget } from './fixBriefCard'
import { aiName } from './aiName'
import type { UpdateStatus } from '../../update/types'
import { AssistantPanel, type AssistantHandle } from './assistantPanel'
import { buildNetlist, isPowerDef } from '@core/schematic/schematic'
import { loadProject, saveProject } from '@core/edit/project'
import { boardStep } from '@core/export/step'
import { stepInputOf } from './stepInput'
import { deflate } from 'pako'
import { stepText } from '@core/library/modelData'
import { planModels, withBodies, type Box3 } from '@core/library/partModels'
import type { PlacingSymbol } from './schematicView'
import { emptyBoard } from '@core/schematic/toBoard'
import { Modal, NewProjectDialog } from './layerDialog'
import { LeaveDialog } from './leaveDialog'
import { DemoDialog, fetchDemo } from './demoDialog'
import { DEMOS, type Demo } from '@core/demos'
import { Leaving, within, type Answer, type Left, type Ports, type Trouble, type Way } from './verlassen'
import { lastCalcTab, type CalcPreset, type CalcTab } from './calcTab'
import { ViewPanel } from './viewPanel'
import { ThermalPanel } from './thermalPanel'
import { ChecksPanel } from './checksPanel'
import { FlowViewBar, PinsSection, CurrentResults, PinMenu, hoverLines, viaLoads, type CurMode } from './flowPanel'
import { loadName, plugFlow, plugPowers, treeAmps } from '@core/current/treeUse'
import { trackFlows, hitFlow, type NetTerms } from '@core/current/flow'
import { netCurrents, viaFlowInput } from '@core/current/ampacity'
import { flowInput, mergeFlows, stageFlow } from '@core/design/spreadPaths'
import { netVoltages } from '@core/review/voltages'
import { flowCss } from './three/colormap'
import { sendJob } from './workerJob'
import { recall, remember } from './store'
import { OWN_UNDO, STEPS, TAB_LABEL, TAB_HELP, TAB_WORDS, normalizeTab, legacyView, type Tab, type FlowView } from './tabs'
import { useCaseStudio } from './caseStudio'
import { paintEmc } from './emcPaint'
import { withCalib, type CalibResult, type ThermalPoint } from '@core/thermal/measure'
import { paintNet } from './netPanel'
import { netIndexByName } from '@core/edit/netOverview'
import { colorsOnly, netRules, rulesOf } from '@core/rules'
import type { Probe, ScopeData } from './measurePanel'
import type { CheckResult, ExpectRun } from '@core/review/expect'
import { buildCircuit, emptyConfig, type BuiltCircuit, type CircuitConfig } from '@core/circuit/build'
import type { FirmwareRun } from '@core/firmware/cosim'
import { hatInhalt } from '@core/firmware/ablage'
import { istFirmware, type Datei } from '@core/firmware/dateien'
import { useFirmwareBox } from './bench/firmwareBox'
import { gezogeneOrdner, leseDateien } from './bench/firmwareCard'
import { si, simChecks } from '@core/circuit/measure'
import { effectivePowers, knownPowers, userFromEffective } from '@core/thermal/autoPower'
import { feed } from './partData'
import { useCatalogNotes } from './partPrices'
import { lossOf, partPowers } from '@core/thermal/partPower'
import { heatMapsOf, trackHeat } from '@core/current/coupled'
import type { SimRun } from '@core/review/simNotes'
import { addFresh, measuredOf, mergeMeasured, type Fresh } from '@core/current/measured'
import { noEnd, type FlowRun } from './flowRun'
import { heatState, tjState } from './thermalText'
import { analyzeEmc, type EmcResult } from '@core/emc/analyze'
import { previewBoard, type LibFootprint } from '@core/library/kicadLib'
import { tourById } from './help/tours'
import { contextTopic } from './help/context'
import { CommandPalette, VIEW_CMDS, type Command } from './commandPalette'
import { Icon } from './icons'
import { useTheme, THEME_LABEL } from './theme'
import { countFindings, type StepCounts } from './statusJob'
import { SheetHost } from './sheets'
import { useSheetsVersion } from './sheetStore'
import { HeadBar, ELECTRIC_KEY, type HeadCard } from './headBar'
import { inverse, renameByRef, renameInputs, renameSim, renameTerms, type RefMap } from '@core/schematic/refs'
import { FlowFold, LevelBar, PlugPanel, type Level } from './plugPanel'
import { JudgeTrail, stepTo } from '@core/review/reviewTrail'
import { boardId, InputTrail, readInputs, withInputs } from './boardInputs'
import { useElectrics } from './electricPanel'
import { ApprovalReminder, APPROVAL_KEY } from './approvals'
import { MARKS } from './checkMarks'
import { HeatKey, LOAD_LABEL, useHeatTags, type LoadCase } from './heatTags'
import { approvalStates, type ApprovalStep } from '@core/review/approvals'
import { defaultCurrentSettings, type CurrentResult, type CurrentSettings } from '@core/current/solver'

// Reihenfolge: So holt loadRest sie nach dem Start nach, das Häufigste zuerst
const LayoutEditor = later('Das Layout', () => import('./layoutView').then(m => m.LayoutEditor))
const SystemView = later('Die Ansicht mehrerer Platinen', () => import('./systemView').then(m => m.SystemView))
const SchematicEditor = later('Der Schaltplan', () => import('./schematicView').then(m => m.SchematicEditor))
const BomPanel = later('Die Stückliste', () => import('./bomPanel').then(m => m.BomPanel))
const Workbench = later('Der Prüfstand', () => import('./bench/workbench').then(m => m.Workbench))
const MeasurePanel = later('Die Aufnahme', () => import('./measurePanel').then(m => m.MeasurePanel))
const EmcPanel = later('Die EMV-Ansicht', () => import('./emcPanel').then(m => m.EmcPanel))
const LibraryBrowser = later('Die Bibliothek', () => import('./libraryPanel').then(m => m.LibraryBrowser))
const CalcPanel = later('Der Rechner', () => import('./calcPanel').then(m => m.CalcPanel))
const HelpView = later('Die Hilfe', () => import('./help/HelpView').then(m => m.HelpView))
const TourOverlay = later('Die Tour', () => import('./help/Tour').then(m => m.TourOverlay))
const MatePanel = later('Die Steckverbinder-Prüfung', () => import('./matePanel').then(m => m.MatePanel))
const ExpectPanel = later('Die Liste der Prüfungen', () => import('./expectPanel').then(m => m.ExpectPanel))
const BringupPanel = later('Die Inbetriebnahme', () => import('./bringupPanel').then(m => m.BringupPanel))
const ThermalMeasurePanel = later('Der Vergleich mit Messungen', () => import('./thermalMeasurePanel').then(m => m.ThermalMeasurePanel))
const DatasheetPanel = later('Die Datenblätter', () => import('./datasheetPanel').then(m => m.DatasheetPanel))

export type { Tab }
const NO_FINDINGS: import('@core/checks').Finding[] = []
/** Platzhalter, solange keine Platine geladen ist (Hooks laufen immer) */
const EMPTY_BOARD: Board = { name: '', source: 'boardlab', thickness: 1.6, copperLayers: [], copperThickness: {}, outline: [], bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: [], warnings: [] }
const DEMO_FILE = 'Demo Motortreiber.kicad_pcb'
/** Warten, bis das Fenster neu gezeichnet ist (ein verdecktes Fenster zeichnet nicht – dann nach kurzer Zeit weiter) */
const painted = () => new Promise<void>(resolve => { const t = window.setTimeout(resolve, 250); requestAnimationFrame(() => window.setTimeout(() => { window.clearTimeout(t); resolve() }, 0)) })
const DEMO_POWER: Record<string, number> ={ Q1: 1.2, Q2: 1.2, R1: 0.9, U2: 0.7, U1: 0.15, U3: 0.1, D3: 0.3 }
const fmt = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
/** Hinweis zu einer fremden Sperre: wer die Datei seit wann offen hat */
const lockText = (l: ProjectLock) => {
  // opened: seit wann offen; since ist nur das letzte Lebenszeichen (ältere Sperren kennen nur since)
  const t = new Date(l.opened ?? l.since), today = t.toDateString() === new Date().toDateString()
  const when = today ? t.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr' : t.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })
  return `Diese Datei ist seit ${when} auf ${l.host}${l.user ? ` (${l.user})` : ''} geöffnet – wer zuletzt speichert, überschreibt den Stand des anderen.`
}

/** Einstellung merken; ein voller oder gesperrter Speicher darf nichts anderes aufhalten (es geht nur um Komfort) */

/** Unterscheiden sich zwei Stände nur in Netz-/Klassenfarben? Dann bleiben Rechenergebnisse gültig. */
/** Unterscheiden sich zwei Stände nur in den Gehäuse-Einstellungen (und deren STEP-Daten), im Aussehen oder in den 3D-Modellen der Bauteile? Platine und Rechnungen bleiben dann gültig. */
const caseOnly = (a: Board, b: Board) => a !== b && (Object.keys({ ...a, ...b }) as (keyof Board)[]).every(k => k === 'case' || k === 'stepData' || k === 'bringup' || k === 'checks' || k === 'waivers' || k === 'approvals' || k === 'signoff' || k === 'look' || a[k] === b[k] || k === 'footprints' && sameParts(a.footprints, b.footprints))
const viewOnly = (a: Board, b: Board) => caseOnly(a, b) ||
  a.rules !== b.rules && (Object.keys({ ...a, ...b }) as (keyof Board)[]).every(k => k === 'rules' || a[k] === b[k]) && colorsOnly(rulesOf(a), rulesOf(b))

/** Nur Angaben für die Rechnung geändert (Verlustdaten der Bauteile, Strom je Netz)? Die Platine bleibt, ein Ergebnis gilt als veraltet. */
const inputsOnly = (a: Board, b: Board) => a !== b && (Object.keys({ ...a, ...b }) as (keyof Board)[]).every(k => a[k] === b[k]
  || k === 'footprints' && a.footprints.length === b.footprints.length && a.footprints.every((f, i) => { const g = b.footprints[i]; return f === g || (Object.keys({ ...f, ...g }) as (keyof typeof f)[]).every(x => x === 'loss' || f[x] === g[x]) })
  || k === 'rules' && JSON.stringify({ ...rulesOf(a), netCurrent: undefined }) === JSON.stringify({ ...rulesOf(b), netCurrent: undefined }))
type RunKind = 'zusammen' | 'strom' | 'waerme'
/** Zurückgelegter Lastfall: Eingaben und Ergebnis; das Ergebnis gilt nur für dieselbe Platine */
interface LoadSnap { powers: Record<string, number>; terms: NetTerms; board: Board; result: ThermalResult | null; flowRes: FlowRun | null; curResults: CurrentResult[]; curErrors: { net: string; message: string }[]; curSig: string }
const caseKey = (k: 'power' | 'current', l: LoadCase) => k + (l === 'voll' ? '.voll' : '')
const readText = <T,>(t: string | undefined, d: T): T => { try { return JSON.parse(t ?? '') as T ?? d } catch { return d } }

/** Temperaturfeld des Wärmebilds: höchster Wert aller Lagen (−1) oder ein Feld des Lagenmodells */
function heatFieldOf(r: ThermalResult, field: number, steady: boolean, frame: number): Float32Array {
  if (field < 0 || !r.layerFrames || field >= r.layerFrames.length) return steady ? r.steady : r.frames[frame]
  return steady ? r.layerSteady[field] : r.layerFrames[field][frame]
}

export function App() {
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer>()
  const worker = useRef<Worker>()
  const [board, putBoard] = useState<Board | null>(null)
  /** Die einzige Stelle, die das offene Projekt setzt. why: der Schein für ein anderes (verlassen.ts), oder es ist ein weiterer Stand desselben */
  const showBoard = useCallback((_why: Left | 'gleich', b: Board | null) => putBoard(b), [])
  /** Versorgt das offene Projekt, bevor ein anderes an seine Stelle tritt; ports weiter unten */
  const ports = useRef<Ports>()
  /** die offene Frage „Änderungen speichern?" */
  const askedRef = useRef<{ say: (a: Answer) => void } | null>(null)
  const [leaving] = useState(() => new Leaving(new Proxy({} as Ports, { get: (_t, k) => (...a: unknown[]) => (ports.current as unknown as Record<string | symbol, (...a: unknown[]) => unknown>)[k](...a) })))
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
  /** Schaltplan und Layout nebeneinander; bearbeitet wird im gewählten Schritt, die andere Ansicht läuft mit */
  const [split, setSplit] = useState(() => recall('boardlab:split') === '1')
  const toggleSplit = useCallback(() => setSplit(s => { remember('boardlab:split', s ? '0' : '1'); return !s }), [])
  // Lötstoppfarbe und Oberfläche gehören zur Platine: aus der Datei übernommen, änderbar, mit dem Projekt gespeichert
  const style = useMemo(() => styleOf(board?.look), [board?.look])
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
  /** Ansicht „Mehrere Platinen“ */
  const [sysOpen, setSysOpen] = useState(false)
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
  const shownStyle = useRef<BoardStyle | null>(null)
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
      // Die Frage nach dem Speichern steht über allem
      if (askedRef.current) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); askedRef.current.say('stay') }
        else if (e.key === 'F1' || (e.ctrlKey || e.metaKey) && /^[kfs]$/i.test(e.key)) { e.preventDefault(); e.stopPropagation() }
        return
      }
      if (e.key === 'F1') {
        e.preventDefault(); e.stopPropagation()
        const c = ctx.current
        setHelp(c.help ? null : contextTopic(c.tab, c.board, c.lib))
      } else if (e.key === 'Escape' && ctx.current.help) { e.preventDefault(); e.stopPropagation(); setHelp(null) }
      else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'f')) { e.preventDefault(); e.stopPropagation(); setPalette(p => !p) }
      // Strg+S speichert, Strg+Umschalt+S fragt immer nach dem Ort – überall, nicht nur in Schaltplan und Layout
      // (hier abgefangen, damit die Editoren nicht zusätzlich speichern), auch aus einem Eingabefeld heraus.
      else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        const el = e.target as HTMLElement | null, as = e.shiftKey
        const typing = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement && !/^(checkbox|radio|button|range|color)$/.test(el.type) ? el : null
        // Eingaben in einem Dialog gehören noch nicht zum Projekt
        if (el?.closest('.dlgback, .cpal')) { e.preventDefault(); return }
        e.preventDefault(); e.stopPropagation()
        // gedrückt gehaltene Taste: nur der erste Anschlag speichert
        if (e.repeat) return
        if (!typing) { saveKey.current(as); return }
        // Viele Felder übernehmen ihren Wert erst beim Verlassen: verlassen, speichern, wieder hinein
        typing.blur(); savePending.current = true
        window.setTimeout(() => { savePending.current = false; saveKey.current(as); if (typing.isConnected && document.activeElement === document.body) typing.focus({ preventScroll: true }) }, 30)
      }
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])
  /** gemerkte Eingaben der offenen Platine je Feld; oldInputs: aus einer früheren Version nur unter dem gleichen Namen gefunden */
  const inputsV = useRef<Record<string, string>>({}), oldInputs = useRef(false), lostPins = useRef<string[]>([]), inputTrail = useRef(new InputTrail())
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
  /** letzter gemeinsamer Lauf (core/current/coupled.ts), auch wenn es keinen Endzustand gibt */
  const [flowRes, setFlowRes] = useState<FlowRun | null>(null)
  /** engste Stellen und zu heiße Teile der Rechnungen zu diesem Projekt, mit der Kennung des Kupfers von damals (core/current/measured.ts). Eine Änderung verwirft sie nicht: Im Urteil heißen sie dann „nicht neu gerechnet“ */
  const [flowSeen, setFlowSeen] = useState<Fresh | null>(null)
  const [runKind, setRunKind] = useState<RunKind>('zusammen')
  /** laufende Rechnung und die letzte mit Wärme; again wird mit dem nächsten Stand der Platine neu gestartet */
  const running = useRef<RunKind | null>(null), lastRun = useRef<RunKind | null>(null), again = useRef<RunKind | null>(null)
  const [curMode, setCurMode] = useState<CurMode>('j')
  const [curLayer, setCurLayer] = useState('outer')
  const [curFlow, setCurFlow] = useState(true)
  const [flowSel, setFlowSel] = useState('')
  const [flowTip, setFlowTip] = useState<{ x: number; y: number; lines: string[] } | null>(null)
  const [pinMenu, setPinMenu] = useState<{ ref: string; pad: string; net: string; x: number; y: number } | null>(null)
  const [joule, setJoule] = useState(true)
  /** Lastfall, dessen Eingaben und Ergebnis gerade gelten; der andere liegt in otherCase */
  const [loadCase, setLoadCase] = useState<LoadCase>('typ')
  const otherCase = useRef<LoadSnap | null>(null)
  /** offene Karte der Kopfleiste */
  const [card, setCard] = useState<HeadCard>('')
  /** Was der Schritt „Prüfung“ gerade zeigt, und ob man von dort aus an eine Stelle gesprungen ist */
  const [checksAt, setChecksAt] = useState<MarkId | 'el' | ''>(''), [fromCheck, setFromCheck] = useState(false)
  const goChecks = useCallback((t: ChecksTab, area: MarkId | '' = '') => { setCard(''); openChecksTab(t, area); setTab('checks') }, [setTab])
  useEffect(() => { if (tab !== 'layout' && tab !== 'schematic') setFromCheck(false) }, [tab])
  /** Arbeitsmodus: blendet nur Schritte aus. Während einer Tour sind alle da */
  const [work, setWork] = useState(() => { let used = true; try { used = Object.keys(localStorage).some(k => k.startsWith('boardlab:')) } catch { /* kein Speicher: nicht fragen */ } const s = startMode(recall(MODE_KEY), used); if (s.ask) remember(MODE_KEY, 'ask'); return s })
  const setMode = useCallback((m: Mode) => { remember(MODE_KEY, m); setWork({ mode: m, ask: false }) }, [])
  // Echte 3D-Modelle: Dateien holen und einlesen (modelLoad.ts); modelRev zählt jeden neuen Stand
  const [modelRev, setModelRev] = useState(0)
  const [models] = useState(() => new ModelStore(() => setModelRev(r => r + 1)))
  useEffect(() => () => models.dispose(), [models])
  /** gemessene Modellhüllen je Modell und Lage (partModels.ts) */
  const boxes = useRef(new Map<string, Box3 | undefined>())
  /** Pfad der geöffneten Datei: Modelle neben der Platine zählen ab ihrem Ordner. back: der des hinter einer Vorschau geparkten Projekts */
  const modelBase = useRef<{ now: string | null; back: string | null }>({ now: null, back: null })
  const [realModels, setRealModels] = useState(true)
  const [modelLib, setModelLib] = useState<Record<string, LibraryModel>>({})
  useEffect(() => { void loadLibrary().then(r => { setModelLib(r.models); if (r.error) setError('Die eigenen 3D-Modelle ließen sich nicht lesen: ' + r.error) }) }, [])
  const assignModel = useCallback(async (footprint: string, file: File | null, tf?: ModelTransform) => {
    const key = libModelKey(footprint), cur = modelLib[key]
    try {
      if (!file && !tf) { setModelLib(l => { const n = { ...l }; delete n[key]; return n }); await deleteModel(key); return }
      if (!file && !cur) return
      const m: LibraryModel = { key, file: file ? file.name : cur.file, bytes: file ? new Uint8Array(await file.arrayBuffer()) : cur.bytes, tf: tf ?? cur?.tf ?? defaultTransform() }
      // andere Datei unter demselben Schlüssel: neu einlesen und neu messen (Verschieben und Drehen braucht das nicht)
      if (file) { models.drop(k => k === 'lib:' + key); boxes.current.clear() }
      setModelLib(l => ({ ...l, [key]: m }))
      await saveModel(m)
    } catch (e) { setError((e as Error).message) }
  }, [modelLib, models])
  /** Ergebnisse der automatischen Modellsuche je Bauteiltyp (modelAuto.ts); known im Zustand ist die Fassung für die Anzeige */
  const autoKnown = useRef(new Map<string, AutoModel>())
  const autoRun = useRef({ turn: 0, busy: false, tries: 0 })
  const [autoState, setAutoState] = useState<{ msg: string; known: Map<string, AutoModel> }>({ msg: '', known: new Map() })
  /** Andere Platine: ihre Modelle neu holen. Am Netz gescheiterte Suchen dürfen es noch einmal versuchen. */
  const freshModels = useCallback((base: string | null) => {
    models.drop(); boxes.current.clear(); modelBase.current.now = base; forgetRejected()
    autoRun.current = { turn: autoRun.current.turn + 1, busy: false, tries: 0 }
    for (const [k, v] of autoKnown.current) if (v.retry) autoKnown.current.delete(k)
    setAutoState({ msg: '', known: new Map(autoKnown.current) })
  }, [models])
  /** Inhalt der Projektdatei. Modelle, die neben der Platine lagen, kommen mit hinein – sonst fehlten sie an einem anderen Ort. */
  const projectText = useCallback((b: Board, app?: string) => saveProject(keepModels(withInputs(b), models.files, deflate), app), [models])
  const [emc, setEmc] = useState<EmcResult | null>(null)
  /** Rechenergebnisse, die eine Änderung verworfen hat: die Prüfung zeigt „veraltet – neu rechnen" statt „fehlt noch" */
  const [staleRes, setStaleRes] = useState<{ thermal?: boolean; emc?: boolean }>({})
  const haveRes = useRef({ thermal: false, emc: false })
  haveRes.current = { thermal: !!result || !!flowRes || !!running.current, emc: !!emc }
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
  const [serial, setSerial] = useState<string[]>([])
  /** Firmware einer geöffneten Platine laden; der Zustand dazu entsteht weiter unten (useFirmwareBox) */
  const fwLade = useRef<(t: string | undefined) => void>(() => {})
  const [fwError, setFwError] = useState('')

  const pkgs = useMemo(() => board ? new Map(board.footprints.map(f => [f.ref, classify(f)])) : new Map(), [board])
  const blattStand = useSheetsVersion() // Datenblätter kommen nach dem Öffnen und lassen sich entfernen: Grenzen, Wärmewiderstände und Spannungen hängen daran
  const resolveAll = useCallback((s: Record<string, string>) => {
    const m = new Map<string, ResolvedPart>()
    if (board) for (const f of board.footprints) { const pk = pkgs.get(f.ref); if (f.ref && pk) m.set(f.ref, resolvePart(f, pk, lib, s[f.ref])) }
    return m
  }, [board, pkgs, lib, blattStand]) // eslint-disable-line react-hooks/exhaustive-deps
  const resolved = useMemo(() => resolveAll(sinks), [resolveAll, sinks])
  useEffect(() => { remember('boardlab:parts', JSON.stringify(lib)) }, [lib])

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
  /** Ablage (nur Desktop): Projekte, an deren Stelle Claude ein anderes gesetzt hat; jedes bleibt, bis der Nutzer es zurückholt oder verwirft */
  const [shelved, setShelved] = useState<ShelfItem[]>([])
  /** Aufgehobene Fassungen von Projektdateien: Claude oder der Nutzer hat darüber gespeichert (nur Desktop) */
  const [earlier, setEarlier] = useState<BeforeItem[]>([])
  useEffect(() => { void beforeList().then(setEarlier) }, [])
  /** erst wenn das bekannt ist, weiß Claude, ob hier noch Arbeit wartet */
  const [backupsKnown, setBackupsKnown] = useState(false)
  /** dasselbe ohne Verzögerung durch das Rendern */
  const waiting = useRef<{ backup: Backup | null; parked: Backup | null; shelved: ShelfItem[] }>({ backup: null, parked: null, shelved: [] })
  if (backupsKnown) waiting.current = { backup, parked, shelved }
  const known = useRef<Promise<void>>()
  if (!known.current) known.current = Promise.all([backupRead(), backupRead('parked'), shelfList()]).then(([backup, parked, shelved]) => { waiting.current = { backup, parked, shelved }; setBackup(backup); setParked(parked); setShelved(shelved) }).finally(() => setBackupsKnown(true))
  // BoardLab kann mehrfach offen sein; die Ablage ist dieselbe
  useEffect(() => onShelfChange(() => { void shelfList().then(setShelved); void beforeList().then(setEarlier) }), [])
  /** Eine nicht zurückgeholte Sicherung räumt ihren Platz, statt vom offenen Projekt überschrieben zu werden */
  const keepBackup = useRef<() => Promise<void>>(async () => undefined)
  keepBackup.current = async () => {
    const b = waiting.current.backup; if (!b) return
    await backupPutAsideStrict()
    waiting.current.backup = null; setBackup(null); setFound(l => [...l, b.name]); setShelved(await shelfList())
  }
  /** Namen nicht gespeicherter Projekte, die in die Ablage gerückt sind: Die Meldung bleibt, bis sie jemand schließt */
  const [found, setFound] = useState<string[]>([])
  /** Die laufende Sicherung ließ sich nicht schreiben */
  const [unsafe, setUnsafe] = useState(false)
  useEffect(() => onBackupTrouble(setUnsafe), [])
  /** docSeq der Demo-Platine eines laufenden Tutorials: die Demo wird nicht gesichert (der Platz gehört der echten Arbeit) */
  const tourDemoDoc = useRef<number | null>(null)
  /** sichtbar „Speichert …": das direkte Schreiben dauert (Netzlaufwerk) oder ein weiterer Wunsch ist vorgemerkt */
  const [saveBusy, setSaveBusy] = useState(false)
  /** Strg+S ist gedrückt, das Speichern beginnt gleich */
  const savePending = useRef(false)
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
  /** gehört zur Kennung des offenen Projekts: Nach einem Neuladen zählt docSeq wieder ab 0, und eine alte Zustimmung passte sonst zu einem anderen Projekt */
  const loadId = useRef(Date.now().toString(36) + Math.random().toString(36).slice(2))
  /** Zwischenstand von Claude ausblenden (siehe takePeek); stand = leere Platine darunter, wenn noch nichts offen ist */
  const endPeek = useRef<() => void>(() => undefined), stand = useRef<Board | null>(null)
  /** Das offene Projekt gehört jetzt zu path (oder zu keiner Datei): der Hauptprozess sperrt sie bzw. gibt die alte Sperre frei */
  const attach = useCallback((path: string | null, /** Vergleichsstand der Datei aus docEdges */ back?: Promise<unknown>, /** eben aus dieser Datei gelesen */ opened = false) => {
    if (lostPins.current.length) { const l = lostPins.current; lostPins.current = []; window.setTimeout(() => notifyRef.current(`${l.length === 1 ? 'Eine Pin-Zuordnung' : `${l.length} Pin-Zuordnungen`} aus einer früheren Version entfernt, weil dieser Controller den Pin nicht hat: ${l.slice(0, 6).join(', ')}${l.length > 6 ? ' …' : ''}. Bitte unter „Zuordnung der Pins“ neu eintragen.`, 'info', 20000), oldInputs.current ? 5200 : 1200) }
    if (oldInputs.current) { oldInputs.current = false; window.setTimeout(() => notifyRef.current('Eigene Leistungen und Ströme aus einer früheren Version übernommen. Damals zählte nur der Dateiname: Bitte im Schritt „Strom & Wärme“ prüfen, ob sie zu dieser Platine gehören.', 'info'), 1200) }
    const n = ++attachSeq.current
    docSeq.current++
    filePathRef.current = path
    setFilePath(path); setLock(null); setLockHidden(false); lockConfirmed.current = false; setSaveBusy(false)
    void (back ? back.then(k => attachProject(path, k)) : attachProject(path, undefined, opened)).then(l => { if (attachSeq.current === n) setLock(l) })
  }, [])
  /**
   * Stellen in der Rückgängig-Liste, an denen der Assistent das Projekt durch ein anderes ersetzt hat: last ist der
   * letzte Stand des alten, first der erste des neuen Dokuments. Dazu je Seite Datei und gespeicherter Stand – geht
   * Strg+Z oder Strg+Y über so eine Stelle, wechselt der Dateibezug mit. Sonst schriebe Strg+S das alte Projekt in die
   * Datei des neuen (oder umgekehrt). stamp: wie diese Seite ihre Datei kannte. Hat Claude eine inzwischen fremd geänderte Fassung
   * derselben Datei geöffnet, fragt Strg+S nach Strg+Z darum weiter, statt sie zu überschreiben.
   */
  const judgeTrail = useRef(new JudgeTrail()), openedFrom = useRef<string | null>(null)
  const docEdges = useRef<{ last: Board; first: Board; fileA: string | null; cleanA: Board | null; fileB: string | null; cleanB: Board | null; stampA?: Promise<unknown>; stampB?: Promise<unknown> }[]>([])
  /** base: Pfad der Datei, aus der die Platine kommt (für 3D-Modelle, die neben ihr liegen) */
  const adopt = useCallback((left: Left, b: Board, presetPower?: Record<string, number>, base: string | null = null) => {
    {
      setClean(b); setProj(p => p + 1); openedFrom.current = null
      freshModels(base)
      // Was für die bisherige Platine noch rechnet, darf sein Ergebnis nicht in die neue schreiben
      worker.current?.terminate(); curWorker.current?.terminate(); setProgress(null); setCurProgress(null)
      // sonst gälte die beendete Rechnung weiter als laufend (Strg+Enter gesperrt) oder begänne für die neue Platine von selbst
      running.current = again.current = null
      setError(''); setResult(null); setSelected(null); setFrame(0); setPlaying(false); setFlowSeen(null)
      let pw = presetPower ?? {}
      const kept = readInputs(b), { v } = kept; inputTrail.current.open(b)
      if (presetPower) { delete v.power; delete v.sinks; kept.old = false } else pw = readText(v.power, {})
      inputsV.current = v; oldInputs.current = kept.old; lostPins.current = kept.pins
      setPowers(pw); setLoadCase('typ'); otherCase.current = null; setCard('')
      setSinks(readText(v.sinks, {}))
      setBaseline(null)
      simWorker.current?.terminate(); setSimLive(false); setSimRunning(false); setSimData(null); setSimPower(null); setProbes([]); setRed(''); setBlack('')
      setSimCfg({ ...emptyConfig(), ...readText<Partial<CircuitConfig>>(v.sim, {}) })
      fwLade.current(v.fw); setSerial([]); setFwError('')
      setCurResults([]); setCurErrors([]); setCurSig(''); setFlowSel(''); setPinMenu(null); setFlowTip(null); setEmc(null); setEmcNet(null); setStaleRes({}); setChkRun(null); setChkBusy(false); chkWorker.current?.terminate()
      // Speicherformat wie bisher; leere Netzlisten (früher Vorbelegung bei der Netzwahl) fallen weg
      setCurTerms(Object.fromEntries(Object.entries(readText<NetTerms>(v.current, {})).filter(([, l]) => Array.isArray(l) && l.length)))
      setPast([]); setFuture([]); setNetFocus(''); docEdges.current = []
      showBoard(left, b)
    }
  }, [])
  /** path: Datei aus dem Öffnen-Dialog bzw. Startdatei – nur eine .boardlab-Datei wird beim Speichern direkt überschrieben.
   *  base: Pfad, neben dem 3D-Modelle gesucht werden (auch bei einer hineingezogenen Datei) */
  const show = useCallback((left: Left, b: Board, presetPower?: Record<string, number>, path?: string, base?: string | null) => {
    // Dieselbe Datei noch einmal: Die Urteile der Prüfung kommen mit, der Stand gilt damit als geändert
    const next = judgeTrail.current.take(path, b); adopt(left, next, presetPower, path ?? base ?? null); openedFrom.current = path ?? null; if (next !== b) setClean(b); setPreview(false); setBack(null); setLibOpen(false)
    attach(path && /\.boardlab$/i.test(path) ? path : null, undefined, true)
  }, [adopt, attach])
  /** Datei, die gerade gelesen wird – sichtbar über dem ganzen Fenster, damit nichts Altes mehr bearbeitet wird */
  const [loading, setLoading] = useState<{ name: string; size: number; step: 'lesen' | 'bauen' } | null>(null)
  const loadingRef = useRef(loading); loadingRef.current = loading
  const openSeq = useRef(0), notifyRef = useRef<(text: string, kind?: 'ok' | 'info', ms?: number) => void>(() => undefined)
  /** Platinendatei öffnen (Dialog, Ablegen, Startdatei): im Hintergrund lesen, bei mehreren Platinen fragen, dann zeigen */
  /** Frage „Speichern / Nicht speichern / Abbrechen", bevor das offene Projekt einem anderen weicht (verlassen.ts) */
  const [asked, setAsked] = useState<{ name: string; trouble: Trouble; way: Way; say: (a: Answer) => void } | null>(null)
  askedRef.current = asked
  const sourceBegin = useRef<SourceRun['begin']>(async () => undefined)
  const saveRef = useRef<() => Promise<boolean>>(async () => false), goBackRef = useRef<() => void>(() => undefined)
  const load = useCallback(async (f: OpenedFile, base?: string | null, way: Way = 'oeffnen') => {
    const seen = f.path && sourceApi && !/\.boardlab$/i.test(f.path) ? f.stamp ? Promise.resolve(f.stamp) : sourceApi.stamp(f.path) : null; let picked = f.board
    const n = ++openSeq.current, mine = () => openSeq.current === n, step = (s: 'lesen' | 'bauen') => setLoading({ name: f.name, size: f.bytes.length, step: s })
    closeChoice(); setError('')
    try {
      step('lesen')
      let r = await readImport(f)
      if ('choice' in r) {
        if (!mine()) return
        setLoading(null)
        const board = await askBoard(f, r.choice)
        if (board === null || !mine()) return
        picked = board; step('lesen'); r = await readImport({ ...f, board })
      }
      if (!mine() || !('board' in r)) return
      // Der Aufbau der Ansicht läuft im Fenster selbst: Die Anzeige muss vorher stehen
      step('bauen'); await painted()
      let left: Left | null
      for (;;) {
        left = await leaving.leave(way)
        if (!left || !mine()) return
        // Gelesen wurde vor der Frage. „Speichern" schreibt vielleicht in genau diese Datei, auch unter anderer Schreibweise des Pfads
        const at = f.path ?? base, now = at && /\.boardlab$/i.test(at) ? await readAgain(at) : null
        if (!mine()) return
        if (now) { step('lesen'); r = await readImport({ ...f, bytes: now.bytes }); if (!mine() || !('board' in r)) return; await painted() } else if (leaving.ready()) break
      }
      show(left, r.board, undefined, f.path, base); void sourceBegin.current(f.path, picked, r.board, seen); await painted()
      const big = importNotes(r.board.warnings).filter(x => x.level === 'wichtig').length
      notifyRef.current(`„${r.board.name}“ geöffnet${big ? ` – ${big === 1 ? 'ein wichtiger Hinweis' : `${big} wichtige Hinweise`} zum Import im Schritt „Ansicht“` : ''}`, big ? 'info' : 'ok')
    } catch (e) { if (mine() && !(e instanceof ImportStopped)) setError((e as Error).message) } finally { if (mine()) setLoading(null) }
  }, [show, leaving])
  goBackRef.current = () => goBack()
  const stopLoading = () => { openSeq.current++; stopImport(); setLoading(null) }
  const showLibPart = useCallback((lf: LibFootprint) => {
    if (!preview) {
      setBack(board); setBackClean(clean); modelBase.current.back = modelBase.current.now
      // Die Sicherung wenige Sekunden nach der letzten Änderung entfällt mit der Vorschau – Ungespeichertes gleich sichern
      if (board && !sameState(board, clean) && tourDemoDoc.current !== docSeq.current) void backupWrite(board.name, projectText(board))
    }
    stopLoading(); adopt(leaving.now('vorschau').left, previewBoard(lf), {}); setPreview(true); setLibOpen(false); setTab('view')
  }, [adopt, board, clean, preview, leaving])
  // Zurück zum Projekt: ungespeichert bleibt ungespeichert (adopt allein hielte es für gespeichert)
  const goBack = useCallback(() => { stopLoading(); const { left } = leaving.now('vorschauEnde'); if (back) { adopt(left, back, undefined, modelBase.current.back); setClean(backClean) } else showBoard(left, null); setPreview(false); setBack(null) }, [adopt, back, backClean, leaving, showBoard])

  // Zwischenstand, während Claude im Fenster rechnet (claudePeek.ts): liegt nur über der Anzeige von Layout, Schaltplan und Ansicht.
  // board bleibt der echte Stand; ändert er sich, ist die Anzeige im selben Zug weg.
  const [peekRaw, setPeek] = useState<{ board: Board; real: Board } | null>(null)
  const peek = peekRaw && !preview && sameState(peekRaw.real, board) ? peekRaw.board : null, peekView = tab === 'view' ? peek : null
  // Im Layout-Reiter wird die 3D-Ansicht nicht bei jedem Schritt neu aufgebaut, sondern erst beim Verlassen
  const inLayout = tab === 'layout' || tab === 'schematic'
  useEffect(() => {
    const b = peekView ?? board
    if (!b || inLayout || shownBoard.current === b) return
    // nur Gehäuse geändert: 3D-Platine bleibt, Kamera auch
    if (shownBoard.current && (caseOnly(shownBoard.current, b) || inputsOnly(shownBoard.current, b))) { shownBoard.current = b; return }
    shownBoard.current = b; shownStyle.current = style; viewer.current?.setBoard(b, style); setViewRev(r => r + 1)
  }, [board, inLayout, peekView]) // eslint-disable-line react-hooks/exhaustive-deps
  // eine frisch gezeigte Platine ist schon in ihren Farben gemalt
  useEffect(() => { if (shownBoard.current && shownStyle.current !== style) { shownStyle.current = style; viewer.current?.setStyle(style) } }, [style])
  // ---------- Echte 3D-Modelle ----------
  /** Welche Modelle jedes Bauteil hat, welche Dateien noch unterwegs sind und welche es hier nicht gibt */
  const plan = useMemo(() => board ? planModels(board, models.have, f => libraryPlacement(f, modelLib), models.doubt) : null, [board, modelLib, models, modelRev]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (board && plan) models.want(plan.want.values(), { board, lib: modelLib, base: modelBase.current.now }) }, [plan]) // eslint-disable-line react-hooks/exhaustive-deps
  const placements = useMemo(() => plan ? [...plan.parts.flatMap(p => p.use), ...plan.loose] : [], [plan])
  const stepMeshes = useMemo(() => new Map([...models.files].flatMap(([k, f]): [string, StepMeshData[]][] => f.state === 'ok' ? [[k, f.meshes!]] : [])), [models, modelRev]) // eslint-disable-line react-hooks/exhaustive-deps
  const modelStatus = useMemo(() => {
    const busy = models.count('fetch', 'read'), ok = models.count('ok'), bad = models.count('bad')
    return busy ? `Lese 3D-Modelle … ${ok + bad} von ${ok + bad + busy}` : ok || bad ? `${ok} 3D-Modell${ok === 1 ? '' : 'e'} geladen${bad ? `, ${bad} nicht lesbar` : ''}` : ''
  }, [models, modelRev]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Ergänzung, die keine Bearbeitung ist (gefundenes Modell, gemessene Maße); sie gilt nur für den Stand, aus dem sie entstand */
  const quietly = useCallback((from: Board, next: Board) => { if (next !== from) putBoard(b => b === from ? quiet(b, next) : b) }, [])
  // Gemessen wird, wenn jedes Modell da ist – so ist es eine stille Änderung statt vieler
  useEffect(() => {
    if (!board || !plan || plan.parts.some(p => p.open)) return
    const next = withBodies(board, plan, models.points, boxes.current)
    // Andere Körpermaße ändern die Wärmerechnung: Lauf oder Ergebnis mit den alten gilt nicht mehr und wird mit den neuen von selbst
    // neu gerechnet (nach dem Übernehmen der Maße, siehe again). Ströme allein, EMV und Schaltung hängen nicht daran.
    if (next !== board && (result || flowRes || running.current && running.current !== 'strom')) {
      worker.current?.terminate(); curWorker.current?.terminate()
      again.current = lastRun.current ?? 'zusammen'; running.current = null
      setResult(null); setFlowRes(null); setBaseline(null); setProgress(null); setCurProgress(null); setPlaying(false); setFrame(0)
    }
    quietly(board, next)
  }, [plan]) // eslint-disable-line react-hooks/exhaustive-deps
  // Automatische 3D-Modellsuche für Bauteile, zu denen es hier keine Modelldatei gibt: je Bauteiltyp einmal, Ergebnis im Projekt.
  // Still eingetragen – nach „Rückgängig" stehen die bekannten Modelle sofort wieder da, ohne erneut zu suchen.
  useEffect(() => {
    const R = autoRun.current
    if (!board || !plan || !realModels || models.count('fetch')) return
    if (rejectWrong(plan, autoKnown.current)) { setAutoState(s => ({ ...s, known: new Map(autoKnown.current) })); return }
    const bare = new Set(plan.parts.filter(p => !p.open && !p.use.length).map(p => p.f)), next = applyAuto(board, autoState.known, f => bare.has(f))
    if (next !== board) { quietly(board, next); return }
    if (R.busy) return
    const cands = plan.parts.filter(p => !p.open && !p.f.dnp && !p.f.drawn && (!p.use.length || p.from === 'auto' && p.f.found?.src === 'kicad')).map(p => p.f).filter(f => wantsModel(f) && !autoState.known.has(autoKey(f)))
    if (!cands.length) return
    const turn = R.turn, stale = () => turn !== R.turn
    let late = 0, first = true
    const show = (msg?: string) => { clearTimeout(late); late = 0; if (!stale()) setAutoState(s => ({ msg: msg ?? s.msg, known: new Map(autoKnown.current) })) }
    R.busy = true
    void findModels(cands, autoState.known, {
      isStale: stale,
      onProgress: msg => { if (!stale()) setAutoState(s => ({ ...s, msg })) },
      // Treffer gesammelt eintragen: Jede Änderung am Projekt rechnet Schaltung und Prüfungen neu
      onResult: found => { if (stale()) return; if (foundMore(found, autoKnown.current)) R.tries = 0; for (const [k, v] of found) autoKnown.current.set(k, v); if (first) { first = false; show() } else late ||= window.setTimeout(show, 1500) }
    }).catch(e => { if (!stale()) setError('Die Suche nach 3D-Modellen ist gescheitert: ' + (e as Error).message) }).finally(() => { if (!stale()) { R.busy = false; show('') } })
  }, [plan, realModels, autoState.known]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Erneut suchen: alles ohne Herstellermodell, oder nur, was am Netz scheiterte */
  const retryAuto = useCallback((all = true) => {
    if (all) forgetRejected()
    for (const [k, v] of autoKnown.current) if (v.retry || all && v.src !== 'easyeda') autoKnown.current.delete(k)
    models.drop((_, f) => !!f.retry || all && (f.state === 'bad' || f.state === 'missing'))
    setAutoState({ msg: '', known: new Map(autoKnown.current) })
  }, [models])
  // Online-Abfragen wieder eingeschaltet: Was daran scheiterte, noch einmal versuchen
  const off = useOffline(), wasOff = useRef(off)
  useEffect(() => { if (wasOff.current && !off) retryAuto(false); wasOff.current = off }, [off, retryAuto])
  // EasyEDA bremst oder das Netz war kurz weg: von selbst weitersuchen, solange dabei noch Modelle dazukommen, aber nicht endlos
  const autoWaits = !off && !autoState.msg && ([...autoState.known.values()].some(v => v.retry) || [...models.files.values()].some(f => f.retry))
  useEffect(() => {
    if (!autoWaits || !realModels || autoRun.current.tries >= 4) return
    const t = window.setTimeout(() => { autoRun.current.tries++; retryAuto(false) }, 95_000)
    return () => window.clearTimeout(t)
  }, [autoWaits, realModels, autoState, retryAuto])
  // nicht bestückte Bauteile zeigt die 3D-Ansicht ohne Modell (wie die erzeugten Körper); der STEP-Export bleibt vollständig
  // Zwischenstand von Claude in der Ansicht: mit den Modellen, die schon da sind
  const peekPlan = useMemo(() => peekView ? planModels(peekView, models.have, f => libraryPlacement(f, modelLib), models.doubt) : null, [peekView, modelLib, models, modelRev]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (peekView && peekPlan) models.want(peekPlan.want.values(), { board: peekView, lib: modelLib, base: modelBase.current.now }) }, [peekPlan]) // eslint-disable-line react-hooks/exhaustive-deps
  const seen = peekView ?? board, [showPrinted, setShowPrinted] = useState(() => recall('boardlab:druckteile') !== '0'), printed = useMemo(() => seen && showPrinted ? drawnParts(seen) : [], [seen?.graphics, seen?.texts, seen?.footprints, showPrinted]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Körper ohne Bauteil: freie 3D-Körper der Datei und Teile, die nur im Bestückungsdruck stehen. Netze nur neu, wenn sich daran etwas ändert */
  const looseKey = JSON.stringify([printed, seen?.freeBodies ?? []]), loose = useMemo(() => seen ? looseBodies(seen, printed) : null, [looseKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const shownModels = useMemo(() => { const p = peekPlan ?? plan; return p ? [...p.parts.flatMap((p, fp) => p.f.dnp ? [] : p.use.map(m => ({ ...m, fp }))), ...p.loose, ...(loose?.models ?? [])] : [] }, [plan, peekPlan, loose])
  useEffect(() => { if (board) { viewer.current?.setModels(shownModels, loose?.models.length ? new Map([...stepMeshes, ...loose.meshes]) : stepMeshes); viewer.current?.setPrinted(printed) } }, [stepMeshes, shownModels, viewRev, printed]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Welche Bauteile kein echtes Modell haben: eine Zählung für Ansicht, Schild, Bild und STEP */
  const modelSum = useMemo(() => { const p = peekPlan ?? plan; return p ? modelSummary(p, autoState.known, models.files, !!autoState.msg, undefined, printed) : null }, [plan, printed, peekPlan, autoState, models, modelRev]) // eslint-disable-line react-hooks/exhaustive-deps
  const [bareOnly, setBareOnly] = useState(false)
  // gilt der Platine, an der man sucht: Die nächste zeigt wieder alles normal
  useEffect(() => setBareOnly(false), [proj])
  useEffect(() => { if (modelSum) viewer.current?.setBare(modelSum.bare, bareOnly && tab === 'view') }, [modelSum, bareOnly, tab === 'view', viewRev]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Platine mit allen Bauteilen als STEP (für Fusion 360 & Co.): geladene 3D-Modelle werden eingebettet, der Rest als Ersatzkörper. */
  const stepModels = useCallback((withModels: boolean) => board && plan && withModels && realModels ? stepInputOf(board, plan, models) : { input: { models: {}, instances: [] }, notes: [] }, [board, plan, models, realModels])
  const exportStep = useCallback(async (withModels: boolean) => {
    if (!board) return ''
    const { input, notes } = stepModels(withModels), r = boardStep(board, input)
    // als Datei-URL (Bytes 1:1, ohne BOM) – eingebettete Modelle dürfen Latin-1-Zeichen enthalten
    const bytes = new Uint8Array(r.text.length)
    for (let i = 0; i < r.text.length; i++) bytes[i] = r.text.charCodeAt(i) & 255
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    if (!await saveFile(`${board.name}.step`, 'data:application/step;base64,' + btoa(bin), true)) return ''
    return `Gespeichert: ${board.name}.step – Platine mit ${r.holes} Bohrungen/Ausschnitten, ${r.embedded} echte 3D-Modelle, ${r.boxes} Ersatzkörper.${[...r.skipped, ...notes].map((n, i) => (i ? '; ' : ' ') + n).join('')}${r.skipped.length + notes.length ? '.' : ''}`
  }, [board, stepModels])
  useEffect(() => { viewer.current?.setRealModels(realModels) }, [realModels, board, stepMeshes, viewRev])
  const curShown = tab === 'flow' && flowView !== 'waerme' && curResults.length > 0
  const heatShown = tab === 'flow' && flowView !== 'strom' && !!result
  const emcShown = tab === 'emc' && !!emc
  useEffect(() => { viewer.current?.setPartsVisible(showParts && !curShown && !emcShown) }, [showParts, board, curShown, emcShown, viewRev])
  useEffect(() => {
    const v = viewer.current
    if (!v) return
    const fi = (tab === 'view' || tab === 'checks' && checksAt === 'el') && board && netFocus ? netIndexByName(board, netFocus) : 0
    if (emcShown && board && emc) v.setCanvasOverlay(paintEmc(board, emc, 'top', emcNet, emcLoop), paintEmc(board, emc, 'bottom', emcNet, emcLoop))
    else if (board && fi > 0) { const col = netRules(board)[fi]?.color ?? '#ffd24a'; v.setCanvasOverlay(paintNet(board, fi, 'top', col), paintNet(board, fi, 'bottom', col)) }
    else v.setCanvasOverlay(null, null)
  }, [emcShown, emc, emcNet, emcLoop, board, tab, netFocus, viewRev, checksAt])
  // ---------- Messen ----------
  /** Bereich Firmware im Schritt Messen zeigen; ref: angeklickter Controller */
  const [gehe, setGehe] = useState<{ area: 'firmware'; n: number }>()
  const zurFirmware = (ref?: string) => {
    if (ref) { setSelected(ref); setSimCfg(c => (c.fwRef ?? fwBox.alle[0]?.ref) === ref ? c : { ...c, fwRef: ref }) }
    setAsideOpen(true); setTab('measure'); setGehe({ area: 'firmware', n: Date.now() })
    setTimeout(() => { const el = document.querySelector('.fwbox'), side = el?.closest('aside'); if (!el || !side) return; side.scrollTo({ top: 0 }); el.classList.remove('neu'); void (el as HTMLElement).offsetWidth; el.classList.add('neu') }, 80)
  }
  const fwBox = useFirmwareBox(board, pkgs, lib, simCfg.fwRef), programm = fwBox.programm, fwActive = !!programm, fwText = fwBox.text()
  fwLade.current = fwBox.lade
  const circuit = useMemo((): { b: BuiltCircuit | null; err: string } => {
    if (!board) return { b: null, err: '' }
    try { return { b: buildCircuit(board, pkgs, lib, simCfg, fwActive), err: '' } } catch (e) { return { b: null, err: (e as Error).message } }
  }, [board, pkgs, lib, simCfg, fwActive])
  // Steckverbinder mit eingestellter Einspeisung bekommen ihren Gegenstecker samt Kabeln
  useEffect(() => {
    viewer.current?.setPlugged(new Set(circuit.b?.plugged ?? []))
  }, [circuit.b, board])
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
  const simMsg = useCallback(() => ({ board, pkgs, lib, cfg: simCfg, js: programm }), [board, pkgs, lib, simCfg, programm])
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
        setSerial(r.cutBy ? [...r.serial, `[Simulation] Vorzeitig beendet: Die Rechnung dauert zu lange. Gerechnet sind ${si(r.duration, 's')} von ${si(windowMs / 1000, 's')}.`] : r.serial); setFwError(r.fwError)
        const d = { t: r.result.t, v: r.result.v, i: r.result.i }
        setSimData(d); setSimPower(r.result.failed ? null : r.power); setSimFailed(r.result.failed); setSimRunning(false); w.terminate()
        setProbes(p => { if (!p.length) autoProbes(d, b); return p })
      } else if (e.data.type === 'error') { setError('Simulation fehlgeschlagen: ' + e.data.message); setSimRunning(false); w.terminate() }
    }
    sendJob(feed(w), { kind: 'circuit', ...simMsg(), duration: windowMs / 1000 }, why => { setError('Simulation fehlgeschlagen: ' + why); setSimRunning(false) })
  }, [board, circuit.b, simMsg, windowMs, autoProbes])
  const stopSnap = useCallback(() => { simWorker.current?.terminate(); setSimRunning(false) }, [])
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
      setSimData(d); setSimPower(e.data.failed ? null : pw); setSimFailed(e.data.failed)
      if (e.data.serial?.length) setSerial(s => [...s, ...e.data.serial].slice(-200))
      if (e.data.fwError) setFwError(e.data.fwError)
      setProbes(p => { if (!p.length && buf.length > 3) autoProbes(d, b); return p })
    }
    setSerial([]); setFwError('')
    setSimLive(true)
    sendJob(feed(w), { kind: 'live', ...simMsg(), window: win }, why => { setError('Simulation fehlgeschlagen: ' + why); setSimLive(false) })
  }, [board, circuit.b, simMsg, windowMs, autoProbes])
  const toggleLive = useCallback(() => { if (simLive) { simWorker.current?.terminate(); setSimLive(false) } else startLive() }, [simLive, startLive])
  // Einstellungen während der laufenden Aufnahme geändert → Aufnahme mit den neuen Werten neu starten (Taster schalten ohne Neustart)
  useEffect(() => { if (!simLive) return; if (keepLive.current) { keepLive.current = false; return } startLive() }, [simCfg, programm]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggleSwitch = useCallback((ref: string) => {
    const closed = !simCfg.closed[ref]
    if (simLive) { keepLive.current = true; simWorker.current?.postMessage({ kind: 'live-switch', ref, closed }) }
    setSimCfg(c => ({ ...c, closed: { ...c.closed, [ref]: closed } }))
  }, [simCfg, simLive])
  const simFindings = useMemo(() => board && circuit.b && simData && simPower ? simChecks(board, pkgs, lib, circuit.b, simData.i, simPower) : NO_FINDINGS, [board, pkgs, lib, circuit.b, simData, simPower])
  // Verlustleistung je Bauteil automatisch (Simulation vor Formel vor typischem Wert); powers bleiben die eigenen Werte
  const katalog = useCatalogNotes(board, tab === 'flow') // Einschaltwiderstand, Drosselwiderstand, Nennströme aus dem Katalog
  // Umfang der Eingabe: Wer schon Pins oder Bauteile eingetragen hat, sieht weiter die bisherige Oberfläche; sonst reichen die Stecker
  const [levels, setLevels] = useState<Record<string, Level>>({}), bid = useMemo(() => board ? boardId(board) : '', [board?.footprints, board?.nets]) // eslint-disable-line react-hooks/exhaustive-deps
  const startLevel = useMemo((): Level => { const kept = recall('boardlab:umfang:' + bid); return kept === 'einfach' || kept === 'fortgeschritten' || kept === 'experte' ? kept : !board?.plugs && (Object.keys(powers).length || Object.values(curTerms).some(l => l.length) || Object.keys(board?.rules?.netCurrent ?? {}).length) ? 'experte' : 'einfach' }, [bid, proj]) // eslint-disable-line react-hooks/exhaustive-deps
  const level = levels[bid] ?? startLevel
  const setLevel = (l: Level) => { setLevels(x => ({ ...x, [bid]: l })); remember('boardlab:umfang:' + bid, l) }
  /** Platine für Ströme und Verluste: Unterhalb von „Experte" wird aus den Steckern gerechnet, auch wenn dort noch nichts eingetragen ist */
  const flowBoard = useMemo(() => board && level !== 'experte' && !board.plugs ? { ...board, plugs: {} } : board, [board, level])
  const autoPower = useMemo(() => {
    if (!board || !flowBoard) return []
    // Die Lasten an den Pins fließen bewusst nicht als Netzstrom in die Schätzung: Sie nimmt für Bauteile in Reihe den
    // ganzen Netzstrom an – für einen 100-kΩ-Teiler am Versorgungsnetz ergäbe das absurde Werte.
    try { return plugPowers({ board: flowBoard, pkgs, lib, sim: simPower, ext: simCfg.ext, connPins: simCfg.connPins, connExpert: simCfg.connExpert, ambient: settings.ambient, loss: lossOf(board), user: powers }) } catch { return [] }
  }, [flowBoard, pkgs, lib, simPower, simCfg.ext, simCfg.connPins, simCfg.connExpert, settings.ambient, katalog, powers]) // eslint-disable-line react-hooks/exhaustive-deps
  const effPowers = useMemo(() => effectivePowers(autoPower, powers), [autoPower, powers]), warmPowers = useMemo(() => knownPowers(autoPower, powers), [autoPower, powers])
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
  const chkSigOf = (b: Board) => [b.footprints, b.nets, b.schematic, b.checks, simCfg, effPowers, lib, katalog]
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
    sendJob(feed(w), { kind: 'checks', board: { ...board, stepData: undefined, models3d: undefined }, checks: board.checks, pkgs, lib, cfg: simCfg, powers: effPowers },
      why => { setChkRun({ results: [], ms: 0, error: 'Prüfung fehlgeschlagen: ' + why, sig }); setChkBusy(false) })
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
  }, [board, blattStand]) // eslint-disable-line react-hooks/exhaustive-deps
  const flowPlan = useMemo(() => flowBoard ? plugFlow(flowBoard, curTerms, autoPower, effPowers, netVolts) : { terms: {}, parts: [], ready: [], open: [], fromTree: [] }, [flowBoard, curTerms, autoPower, effPowers, netVolts])
  const planSig = useMemo(() => JSON.stringify(flowPlan.ready.map(n => [n, flowPlan.terms[n]])) + '|' + (settings.outerCopperOz ?? ''), [flowPlan, settings.outerCopperOz])
  const partLoads = useMemo(() => new Map(flowPlan.parts.map(p => [p.ref, p])), [flowPlan])
  const curAsks = useMemo(() => [...(flowRes ? [flowRes.coupled.basis] : []), ...curResults.map(r => r.basis)], [curResults, flowRes])
  const tracksFlow = useMemo(() => board && curResults.length ? trackFlows(board, curResults, settings.outerCopperOz) : [], [board, curResults, settings.outerCopperOz])
  /** Temperatur je Bahn aus dem gemeinsamen Lauf (nur, solange die gezeigten Ströme aus ihm stammen) */
  const tracksHeat = useMemo(() => board && flowRes?.state === 'ok' && flowRes.coupled.results === curResults ? new Map(trackHeat(board, tracksFlow, flowRes.coupled).map(t => [t.i, t])) : undefined, [board, flowRes, curResults, tracksFlow])
  const curScale = useMemo(() => ({
    j: Math.max(1e-9, ...curResults.map(r => r.maxJ)), v: Math.max(1e-12, ...curResults.map(r => r.maxDrop)), i: Math.max(1e-9, ...tracksFlow.map(t => t.amps))
  }), [curResults, tracksFlow])
  // Klicks in der 3D-Ansicht: Taster umschalten, Messspitzen setzen
  const handlers = useRef({ select: (_: string | null) => {}, pick: (_: string) => {} })
  handlers.current.select = ref => { setSelected(ref); if (ref && tab === 'measure' && circuit.b?.switches.includes(ref)) toggleSwitch(ref); if (ref && tab === 'measure' && fwBox.alle.some(f => f.ref === ref)) zurFirmware(ref) }
  handlers.current.pick = net => {
    // Ansicht: ist ein Netz hervorgehoben, wechselt ein Klick auf Kupfer zu dessen Netz (derselbe Klick hebt auf)
    if (tab === 'view') { if (netFocus) setNetFocus(f => f === net ? '' : net); return }
    if (tab === 'flow') { setFlowSel(f => f === net ? '' : net); return }
    if (tab !== 'measure' || !circuit.b || !(net === circuit.b.ground || circuit.b.netNode.has(net))) return
    if (nextProbe.current === 'red') { setRed(net); nextProbe.current = 'black' } else { setBlack(net); nextProbe.current = 'red' }
  }

  // Wärmepfade und Grenztemperatur je Bauteil für die Wärme im Gehäuse (Quelle der Grenze sichtbar machen)
  const casePartInfo = useMemo(() => { const pp = new Map(partPowers(effPowers, powers, autoPower, resolved).map(p => [p.ref, p])); return Object.fromEntries([...resolved].map(([ref, r]) => [ref, { rb: r.rb, uRb: r.uRb, ...(pp.get(ref)?.pLo !== undefined ? { pLo: pp.get(ref)!.pLo, pHi: pp.get(ref)!.pHi } : {}), ...(Number.isFinite(r.ra) ? { ra: r.ra } : {}), tMax: r.tMax,
    tMaxSrc: r.data?.tjMax !== undefined ? (r.source === 'eigene' ? 'eigene Bauteilbibliothek' : 'eingebaute Bauteildaten (Datenblatt)') : 'Schätzwert der Bauform' }])) }, [resolved, effPowers, powers, autoPower])
  const caseStudio = useCaseStudio({ board: board ?? EMPTY_BOARD, proj, active: tab === 'case' && !!board, viewer: viewer.current, viewRev, powers: effPowers, known: warmPowers, editBoard: (b, o) => editBoardRef.current(b, o), onNotice: setError, onDone: t => notifyRef.current(t, 'ok', 8000), openPanel: () => setAsideOpen(true), goThermal: () => setTab('thermal'), partInfo: casePartInfo, setPowers: setEffPowers })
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
    viewer.current?.setCurrents(curView ? { results: curResults, tracks: tracksFlow, mode: curMode, layer: curLayer, flow: curFlow, sel: flowSel, marks: flowMarks, vias: viaMarks, max: curScale, underlay: heatShown || !curResults.length } : null)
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
        setFlowTip(hit ? { x: client.x - host.left, y: client.y - host.top, lines: hoverLines(hit, flowPlan, curTerms, curResults, netVolts, tracksHeat) } : null)
        return false
      }
      if (!hit) { setPinMenu(null); return false }
      if (hit.kind === 'pad') { setPinMenu({ ref: hit.ref, pad: hit.pad, net: hit.net, x: Math.min(client.x - host.left + 12, host.width - 300), y: Math.min(client.y - host.top + 12, host.height - 230) }); setFlowSel(hit.net); return true }
      setPinMenu(null); setFlowSel(s => s === hit.net ? '' : hit.net); return true
    }
    return () => { v.onBoardPoint = null }
  }, [tab, board, tracksFlow, tracksHeat, flowPlan, curTerms, curResults, netVolts])
  useEffect(() => {
    const m = new Map<string, { size: [number, number, number]; fits: string }>()
    for (const [ref, id] of Object.entries(sinks)) { const h = heatsinkById(id); if (h && resolved.get(ref)?.sinkFits) m.set(ref, h) }
    viewer.current?.setHeatsinks(m)
  }, [sinks, board, viewRev]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { viewer.current?.select(selected) }, [selected, board, sinks, viewRev])
  // Eingaben merken: zum Inhalt der Platine, nicht zu ihrem Namen (boardInputs.ts)
  useEffect(() => {
    if (!board) return
    Object.assign(inputsV.current, { [caseKey('power', loadCase)]: JSON.stringify(powers), [caseKey('current', loadCase)]: JSON.stringify(curTerms), sinks: JSON.stringify(sinks), sim: JSON.stringify(simCfg) }, hatInhalt(fwBox.ablage) || inputsV.current.fw ? { fw: fwText } : {})
    if (!preview) inputTrail.current.write(board, inputsV.current, Date.now())
  }, [board, preview, loadCase, powers, curTerms, sinks, simCfg, fwText])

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
    const temps = new Map<string, number>()
    for (const p of result.parts) temps.set(p.ref, steady ? p.steadyJunction : p.junction[frame])
    v.setThermal(result, field, temps, scale.lo, scale.hi, opacity)
  }, [result, heatShown, frame, steady, scale, opacity, sinks, heatField])

  useEffect(() => {
    if (!playing || !result) return
    const n = result.frames.length
    const id = setInterval(() => setFrame(f => { if (f + 1 >= n) { setPlaying(false); return f } return f + 1 }), 70)
    return () => clearInterval(id)
  }, [playing, result])

  /** Ergebnis der Wärme zeigen: Verlauf von vorn */
  const showHeat = useCallback((r: ThermalResult) => {
    setResult(r); setSteady(false); setFrame(0); setPlaying(true)
    // Wer „Wärme berechnen“ drückt, soll das Wärmebild auch sehen
    setFlowView(v => v === 'strom' ? r.copperPower > 0.0005 ? 'beides' : 'waerme' : v)
  }, [])
  /** Wärme rechnen; cur = Ströme, deren Kupferwärme eingeht */
  const runThermal = useCallback((sinkOverride: Record<string, string> | undefined, cur: CurrentResult[]) => {
    if (!board) return
    const heat = joule ? cur : [], parts = partPowers(effPowers, powers, autoPower, sinkOverride ? resolveAll(sinkOverride) : resolved)
    if (!parts.length && !heat.some(r => r.power > 0)) { running.current = null; return }
    worker.current?.terminate()
    const w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' })
    worker.current = w
    setProgress(0)
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'progress') { setProgress(e.data.f); return }
      running.current = null; setProgress(null); w.terminate()
      if (e.data.type === 'done') showHeat(e.data.res as ThermalResult)
      else setError('Wärmerechnung fehlgeschlagen: ' + e.data.message)
    }
    sendJob(feed(w), { board, settings: withCalib(settings, board.thermalMeasure?.calib), heatMaps: heatMapsOf(heat), powers: parts }, why => { running.current = null; setProgress(null); setError('Wärmerechnung fehlgeschlagen: ' + why) })
  }, [board, effPowers, powers, autoPower, settings, resolved, resolveAll, joule, showHeat])

  /** Kalibrierung des Wärmemodells an den Messpunkten: mehrere Wärmerechnungen im Hintergrund (Worker) */
  const calibrateThermal = useCallback((points: ThermalPoint[], onProgress: (f: number) => void, signal: AbortSignal) => new Promise<CalibResult>((done, fail) => {
    if (!board) { fail(new Error('Kein Projekt')); return }
    const w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' })
    signal.addEventListener('abort', () => { w.terminate(); fail(new DOMException('abgebrochen', 'AbortError')) })
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'progress') onProgress(e.data.f)
      else if (e.data.type === 'done') { done(e.data.res as CalibResult); w.terminate() }
      else if (e.data.type === 'error') { fail(new Error(e.data.message)); w.terminate() }
    }
    const c = board.thermalMeasure?.calib
    sendJob(feed(w), { kind: 'calibrate', board, settings, points, start: c ? { kz: c.kz, tht: c.tht, conv: c.conv } : undefined, heatMaps: heatMapsOf(joule ? curResults : []), powers: partPowers(effPowers, powers, autoPower, resolved) }, why => fail(new Error(why)))
  }), [board, effPowers, powers, autoPower, settings, resolved, joule, curResults])

  /**
   * Strom & Wärme. Normalfall „zusammen": Ströme, Kupferverluste, Temperatur und Widerstand im Wechsel bis zum Endzustand. Ohne Netz mit
   * Quelle und Last bleibt die Wärme der Bauteile; ohne Haken „Stromwärme" laufen beide Rechnungen getrennt nacheinander.
   */
  const startRun = useCallback((kind: RunKind, sinkOverride?: Record<string, string>) => {
    if (!board) return
    worker.current?.terminate(); curWorker.current?.terminate()
    setProgress(null); setCurProgress(null); setRunKind(kind)
    running.current = kind
    if (kind !== 'strom') lastRun.current = kind
    const nets = flowPlan.ready, sig = planSig
    if (kind === 'waerme') { setFlowRes(null); runThermal(sinkOverride, curSig === planSig ? curResults : []); return }
    if (!nets.length) { setFlowRes(null); setCurResults([]); setCurErrors([]); setCurSig(planSig); if (kind === 'strom') running.current = null; else runThermal(sinkOverride, []); return }
    const w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' }), both = kind === 'zusammen' && joule
    curWorker.current = w
    setCurProgress(0)
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'progress') { setCurProgress(e.data.f); return }
      setCurProgress(null); w.terminate()
      if (e.data.type !== 'done') { running.current = null; setError('Stromberechnung fehlgeschlagen: ' + e.data.message); return }
      if (both) {
        const r = e.data.res as FlowRun, good = r.state === 'ok' || r.state === 'ohne'
        running.current = null
        setFlowRes(r); setFlowSeen(old => addFresh(old, measuredOf(board, r.coupled, Object.keys(powers)), board)); setCurResults(good ? r.coupled.results : []); setCurErrors(r.coupled.errors); setCurSig(sig)
        if (r.thermal) showHeat(r.thermal); else { setResult(null); setBaseline(null); setPlaying(false) }
        return
      }
      const { results, errors } = e.data.res as { results: CurrentResult[]; errors: { net: string; message: string }[] }
      setFlowRes(null); setFlowSeen(old => addFresh(old, measuredOf(board, { results, temps: [], converged: true }), board)); setCurResults(results); setCurErrors(errors); setCurSig(sig)
      if (kind === 'strom') running.current = null; else runThermal(sinkOverride, results)
    }
    const cur = { ...curSettings, outerCopperOz: settings.outerCopperOz }
    sendJob(feed(w), both
      ? { kind: 'coupled', board, nets, terms: flowPlan.terms, powers: partPowers(effPowers, powers, autoPower, sinkOverride ? resolveAll(sinkOverride) : resolved), current: cur, settings: withCalib(settings, board.thermalMeasure?.calib) }
      : { kind: 'currents', board, nets, terms: flowPlan.terms, settings: cur }, why => { running.current = null; setCurProgress(null); setError('Stromberechnung fehlgeschlagen: ' + why) })
  }, [board, flowPlan, planSig, curSig, curResults, curSettings, settings, runThermal, joule, effPowers, powers, autoPower, resolved, resolveAll, showHeat])
  const cancelRun = useCallback(() => {
    if (!running.current) return
    worker.current?.terminate(); curWorker.current?.terminate()
    running.current = null; setProgress(null); setCurProgress(null)
    notifyRef.current('Rechnung abgebrochen', 'info')
  }, [])
  // Maße aus den 3D-Modellen sind übernommen: Rechnung mit ihnen neu beginnen
  useEffect(() => {
    const kind = again.current
    if (!kind || !board) return
    again.current = null; startRun(kind)
    notifyRef.current('3D-Modelle geladen: Rechnung mit ihren Maßen neu begonnen', 'info')
  }, [board]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Anderen Lastfall zeigen. Beim ersten Mal beginnt die Volllast mit den Eingaben der typischen Last. */
  const switchLoad = useCallback((to: LoadCase) => {
    if (!board || to === loadCase) return
    worker.current?.terminate(); curWorker.current?.terminate(); running.current = again.current = null; setProgress(null); setCurProgress(null)
    const own: LoadSnap = { powers, terms: curTerms, board, result, flowRes, curResults, curErrors, curSig }, o = otherCase.current
    const inputs = o ?? { powers: readText<Record<string, number>>(inputsV.current[caseKey('power', to)], powers), terms: readText<NetTerms>(inputsV.current[caseKey('current', to)], curTerms) }
    const good = o && (o.board === board || inputsOnly(o.board, board) || viewOnly(o.board, board)) ? o : null
    otherCase.current = own
    setLoadCase(to); setPowers(inputs.powers); setCurTerms(inputs.terms)
    setResult(good?.result ?? null); setFlowRes(good?.flowRes ?? null); setCurResults(good?.curResults ?? []); setCurErrors(good?.curErrors ?? []); setCurSig(good?.curSig ?? '')
    setBaseline(null); setPlaying(false); setFrame(0); setSteady(true)
    if (!good?.result && !good?.curResults.length) notifyRef.current(to === 'voll' ? 'Volllast: Ströme und Leistungen dafür eintragen, dann rechnen' : 'Typische Last ist noch nicht gerechnet', 'info')
  }, [board, loadCase, powers, curTerms, result, flowRes, curResults, curErrors, curSig]) // eslint-disable-line react-hooks/exhaustive-deps
  const canRun = flowPlan.ready.length > 0 || Object.values(effPowers).some(p => p > 0)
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
    if (n) { if (!baseline) setBaseline(result); setSinks(next); startRun(lastRun.current === 'waerme' ? 'waerme' : 'zusammen', next) }
    return n
  }, [result, sinks, resolved, baseline, startRun])

  // ---------- Layout-Editor ----------
  /** Übernimmt einen bearbeiteten Stand. Rechenergebnisse gelten für die alte Platine und werden verworfen. */
  const dropResults = useCallback(() => {
    worker.current?.terminate(); curWorker.current?.terminate(); simWorker.current?.terminate()
    { const h = haveRes.current; if (h.thermal || h.emc) setStaleRes(s => ({ thermal: s.thermal || h.thermal, emc: s.emc || h.emc })) }
    running.current = again.current = null
    setResult(null); setFlowRes(null); setBaseline(null); setProgress(null); setPlaying(false); setFrame(0); setCurResults([]); setCurErrors([]); setCurSig(''); setCurProgress(null); setEmc(null); setEmcNet(null)
    setSimLive(false); setSimRunning(false); setSimData(null); setSimPower(null)
  }, [])
  /** o.view: reine Anzeigeänderung (z. B. Netzfarben) – Rechenergebnisse bleiben stehen */
  /** Umbenannte Bauteile: Leistungen, Kühlkörper, Ströme und Schalter stehen neben der Platine und ziehen mit – auch beim Rückgängigmachen */
  const renames = useRef(new WeakMap<Board, { from: Board; map: RefMap }>())
  const followNames = useCallback((m: RefMap) => {
    inputsV.current = renameInputs(inputsV.current, m); otherCase.current = null; setSelected(null)
    setPowers(p => renameByRef(p, m)); setSinks(s => renameByRef(s, m)); setCurTerms(t => renameTerms(t, m)); setSimCfg(c => renameSim(c, m))
  }, [])
  const editDoc = docSeq.current
  const editBoard = useCallback((next: Board, o?: { view?: boolean; renamed?: RefMap }) => {
    if (!board || next === board) return
    // Ein Aufruf aus einem früheren Projekt (spätes Ergebnis, stehen gebliebene Ansicht) darf das offene nicht ersetzen: Strg+S schriebe es in dessen Datei
    if (docSeq.current !== editDoc) { notifyRef.current('Diese Änderung gehörte zum vorigen Projekt. Sie wurde nicht übernommen.', 'info', 8000); return }
    // unter dem Zwischenstand liegt noch kein Projekt, das sich bearbeiten ließe
    if (board === stand.current) { endPeek.current(); return }
    if (o?.renamed) { renames.current.set(next, { from: board, map: o.renamed }); followNames(o.renamed) }
    setPast(p => [...p.slice(-199), board]); setFuture([]); if (!o?.view && !caseOnly(board, next)) dropResults(); showBoard('gleich', next)
  }, [board, editDoc, dropResults, showBoard, followNames])
  editBoardRef.current = editBoard
  /** Das offene Projekt ist ein anderes geworden, ohne dass adopt lief: Auswahl und Ansichten gehören noch zum alten */
  const otherProject = () => { setProj(p => p + 1); setSelected(null); setNetFocus('') }
  /**
   * Rückgängig oder Wiederholen führt in ein anderes Projekt: Dessen Datei und gespeicherter Stand gelten wieder. Das verlassene liegt in
   * der Ablage, denn die nächste Änderung löscht es aus der Rückgängig-Liste.
   */
  const cross = useRef<(way: Way, to: Board, edge: (typeof docEdges.current)[number], fwd?: boolean) => Left>(null!)
  cross.current = (way, to, edge, fwd) => {
    // Strg+Z nimmt erst die Schritte des Verlassenen zurück: In die Ablage gehört sein weitester Stand, nicht das leere Projekt vom Anfang
    const until = fwd ? 0 : future.findIndex(b => docEdges.current.some(d => sameState(d.first, b) && !sameState(d.first, edge.first))), far = fwd ? undefined : future[(until < 0 ? future.length : until) - 1]
    const { left, done } = leaving.now(way, far && !sameState(far, clean) ? far : null), file = filePathRef.current, was = fwd ? edge.cleanB : edge.cleanA
    if (fwd) { edge.fileA = file; edge.cleanA = clean; edge.stampA = projectStamp(file); attach(edge.fileB, edge.stampB); setClean(edge.cleanB) }
    else { edge.fileB = file; edge.cleanB = clean; edge.stampB = projectStamp(file); attach(edge.fileA, edge.stampA); setClean(edge.cleanA) }
    otherProject()
    // Der Platz der laufenden Sicherung gehört jetzt diesem Projekt; lag es in der Ablage, ist es dort überflüssig
    void done.then(async ok => {
      if (!ok || !sameState(liveRef.current.board, to)) return
      if (sameState(to, was)) await ports.current!.clear()
      else { const text = projectText(to); await backupWriteStrict(to.name, text); await shelfDropSame(text) }
      setShelved(await shelfList())
    }).catch(() => undefined)
    return left
  }
  /** shown tritt an die Stelle von to, weil jüngere Urteile dazukamen: Umbenennung und Projektgrenzen hängen am Stand und ziehen mit. Er gilt als geändert, denn in der Datei stehen die Urteile noch nicht */
  const carried = (shown: Board, to: Board): Board => {
    if (shown === to) return to
    const named = renames.current.get(to); if (named) renames.current.set(shown, named)
    for (const d of docEdges.current) { if (sameState(d.last, to)) d.last = shown; if (sameState(d.first, to)) d.first = shown }
    return shown
  }
  const undo = useCallback(() => {
    if (!board || !past.length) return
    const to = past[past.length - 1], edge = docEdges.current.find(d => sameState(d.last, to) && sameState(d.first, board))
    const named = renames.current.get(board), mine = named?.from === to ? named : undefined; if (mine) followNames(inverse(mine.map))
    const shown = edge && !(edge.fileA && edge.fileA === edge.fileB) ? to : carried(stepTo(board, to, mine?.map, true), to); if (mine && shown !== to) renames.current.set(board, { ...mine, from: shown })
    setFuture(f => [board, ...f]); setPast(past.slice(0, -1)); if (!viewOnly(board, to) && !inputsOnly(board, to)) dropResults()
    showBoard(edge ? cross.current('rueckgaengig', shown, edge) : 'gleich', shown)
  }, [board, past, dropResults, showBoard, followNames])
  const redo = useCallback(() => {
    if (!board || !future.length) return
    const to = future[0], edge = docEdges.current.find(d => sameState(d.last, board) && sameState(d.first, to))
    const named = renames.current.get(to), mine = named?.from === board ? named : undefined; if (mine) followNames(mine.map)
    const shown = edge && !(edge.fileA && edge.fileA === edge.fileB) ? to : carried(stepTo(board, to, mine?.map), to)
    setPast(p => [...p, board]); setFuture(future.slice(1)); if (!viewOnly(board, to) && !inputsOnly(board, to)) dropResults()
    showBoard(edge ? cross.current('wiederholen', shown, edge, true) : 'gleich', shown)
  }, [board, future, dropResults, showBoard, followNames])
  /** Claude hat ein Projekt durch ein anderes ersetzt: Die Meldung bleibt, bis sie jemand schließt oder das alte nicht mehr erreichbar ist */
  const [swapped, setSwapped] = useState<{ old: Board; next: string } | null>(null)
  const oldAt = swapped ? past.findIndex(b => sameState(b, swapped.old)) : -1
  const bringBack = () => {
    if (!board || oldAt < 0) return
    endPeek.current(); const to = past[oldAt], edge = docEdges.current.find(d => sameState(d.last, to))
    if (!edge) return
    setFuture(f => [...past.slice(oldAt + 1), board, ...f]); setPast(past.slice(0, oldAt)); dropResults(); setSwapped(null)
    showBoard(cross.current('zurueckholen', to, edge), to)
  }
  // Strg+Eingabe rechnet, Esc bricht ab (nicht aus einem Dialog heraus)
  useEffect(() => {
    if (tab !== 'flow') return
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.dlgback')) return
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && canRun && !running.current) {
        e.preventDefault();
        // offenes Zahlenfeld erst übernehmen; gerechnet wird mit dem Stand danach
        (document.activeElement as HTMLElement | null)?.blur?.(); window.setTimeout(() => startRef.current('zusammen'), 30)
      } else if (e.key === 'Escape' && running.current) { e.preventDefault(); cancelRun() }
      // Hier eingetragene Angaben (Verlustdaten, Netzstrom, Lagenaufbau) stehen in derselben Liste wie jede Bearbeitung
      else if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key) && !/^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement | null)?.tagName ?? '')) {
        e.preventDefault()
        if (e.shiftKey || /y/i.test(e.key)) redo(); else undo()
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [tab, canRun, cancelRun, undo, redo])
  // Strg+Z gilt in jedem Schritt: Auch Gehäuse, Prüfung, EMV und Export ändern die Platine, und Claude tut es überall. Nur die Schritte mit
  // eigener Behandlung (tabs.ts) fallen hier heraus
  useEffect(() => {
    if (OWN_UNDO.has(tab)) return
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.dlgback') || !(e.ctrlKey || e.metaKey) || e.altKey || !/^[zy]$/i.test(e.key)) return
      const el = e.target as HTMLElement | null; if (el?.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(el?.tagName ?? '')) return
      e.preventDefault(); if (e.shiftKey || /y/i.test(e.key)) redo(); else undo()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [tab, undo, redo])
  const startRef = useRef(startRun)
  startRef.current = startRun
  /**
   * Speichern: in die Datei des Projekts ohne Dialog; ohne Datei (Import, neu, Demo) oder mit as („Speichern unter …")
   * mit Dialog. Eine Bibliotheks-Vorschau gehört nicht zur Datei des geparkten Projekts – sie fragt immer.
   */
  /**
   * Laufende Speichervorgänge. direct, dialog, open: Kennung (docSeq) des Projekts, das gerade geschrieben wird – hängt sein Laufwerk, darf
   * das ein danach geöffnetes nicht aufhalten; -1 = keins. direct: ohne Dialog in die Projektdatei. dialog, since: über „Speichern unter …".
   * asks: Ein Fenster des Hauptprozesses steht vor dem Nutzer. again: während des direkten Schreibens kam ein weiterer Speicherwunsch – er wird
   * danach mit dem dann aktuellen Stand nachgeholt. seq/cleanSeq: Reihenfolge, damit ein älterer, später fertiger
   * Vorgang den Stand eines neueren nicht als „gespeichert" überschreibt.
   */
  const saveRun = useRef({ direct: -1, dialog: -1, since: 0, asks: false, open: [] as number[], again: false, seq: 0, cleanSeq: 0 })
  useEffect(() => onSaveAsks(on => { saveRun.current.asks = on }), [])
  const saveAgain = useRef<(saved: Board) => void>(() => undefined)
  const saveAsRef = useRef<(name: string) => Promise<boolean>>(async () => false), reloadRef = useRef<(f: OpenedFile) => void>(() => undefined)
  const saveOnce = useCallback(async (as?: boolean, name?: string): Promise<boolean> => {
    // Gespeichert wird immer der echte Stand – dann soll er auch zu sehen sein
    endPeek.current()
    if (!board || board === stand.current) return false
    // Welches Dokument gespeichert wird: Nach dem Warten (Dialog, Netzlaufwerk) kann ein anderes offen sein
    const S = saveRun.current, doc = docSeq.current
    const direct = !preview && as !== true && !!filePath
    // Ein offener Dialog hängt am Fenster – weitere Wünsche (Tastenwiederholung, Befehlspalette) wären nur ein zweiter Dialog
    // (nach der Auswahl darf es ein zweiter sein: Vielleicht hängt das gewählte Laufwerk)
    if (S.dialog === doc && (S.asks || Date.now() - S.since < 1000)) return false
    // Schreibt gerade einer in die Projektdatei (langsames oder hängendes Netzlaufwerk): vormerken statt verwerfen.
    // „Speichern unter …" wartet nicht darauf – es ist der Ausweg an einen anderen Ort.
    if (direct && S.direct === doc) { S.again = true; setSaveBusy(true); return false }
    if (direct && lock && !lockConfirmed.current) {
      if (!window.confirm(lockText(lock) + '\n\nTrotzdem jetzt speichern?')) return false
      lockConfirmed.current = true
    }
    const text = projectText(board, APP_VERSION)
    const base = boardName(board.name) + '.boardlab'
    const n = ++S.seq
    let busy = 0, own = true, saved = false, after: (() => boolean | Promise<boolean>) | null = null
    if (direct) { S.direct = doc; S.again = false; busy = window.setTimeout(() => { if (docSeq.current === doc) setSaveBusy(true) }, 400) } else { S.dialog = doc; S.since = Date.now() }
    try {
      if (preview) saved = !!await saveFile(base, text)
      else if (direct) {
        const r = await saveProjectFile(filePath, text)
        saved = r === true
        // die Datei hat inzwischen ein anderes Programm geändert, und der Nutzer hat entschieden
        if (typeof r === 'object' && docSeq.current === doc) { S.again = false; after = 'copy' in r ? () => saveAsRef.current(filePath.replace(/(\.boardlab)?$/i, ' (Kopie).boardlab')) : () => { reloadRef.current(r.reload); return false } }
      }
      else {
        // Hat jemand anderes die Datei offen, schlägt der Dialog eine Kopie daneben vor – nicht die gesperrte Datei selbst
        const suggest = name ?? (filePath && lock ? filePath.replace(/(\.boardlab)?$/i, ' (Kopie).boardlab') : filePath ?? base)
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
    finally { if (direct) { own = S.direct === doc; window.clearTimeout(busy); if (own) { S.direct = -1; setSaveBusy(false) } } else if (S.dialog === doc) S.dialog = -1 }
    if (after) return await after()
    const again = direct && own && S.again
    if (direct && own) S.again = false
    // Abgebrochen, fehlgeschlagen oder inzwischen ein anderes Dokument offen: dessen Zustand bleibt, wie er ist
    if (!saved || docSeq.current !== doc) return false
    if (!preview) inputTrail.current.saved(board)
    notify('Gespeichert')
    if (n > S.cleanSeq) {
      S.cleanSeq = n
      // Eine noch nicht zurückgeholte Sicherung ist nicht dieses Projekt: Sie räumt den Platz, statt mit gelöscht zu werden
      await keepBackup.current().catch(() => undefined)
      setClean(board)
      // Lief das Speichern noch, als eine Bibliotheks-Vorschau aufging: das geparkte Projekt ist damit ebenfalls gespeichert
      if (sameState(backRef.current, board)) setBackClean(board)
      // Ist noch ein anderer Stand ungespeichert (inzwischen weiter bearbeitet oder hinter der Vorschau geparkt), bleibt
      // dessen Sicherung – sonst wäre sie bis zur nächsten Änderung weg
      const other = dirtyBoard.current
      if (other && !sameState(other, board)) void backupWrite(other.name, projectText(other)); else void backupClear()
    }
    // vorgemerkter Wunsch: den inzwischen neueren Stand nachholen
    if (again) saveAgain.current(board)
    return true
  }, [board, preview, filePath, lock, projectText])
  const saveBoard = useCallback(async (as?: boolean, name?: string): Promise<boolean> => {
    const l = saveRun.current.open, doc = docSeq.current; l.push(doc)
    try { return await saveOnce(as, name) } finally { l.splice(l.indexOf(doc), 1) }
  }, [saveOnce])
  const saveNow = useCallback(() => void saveBoard(), [saveBoard])
  const saveAsNow = useCallback(() => void saveBoard(true), [saveBoard])
  saveAsRef.current = n => saveBoard(true, n)
  reloadRef.current = f => void load(f, undefined, 'neuladen')
  saveRef.current = () => saveBoard()
  saveKey.current = as => { if (board) void saveBoard(as) }
  saveAgain.current = saved => { if (board && !sameState(board, saved) && !preview) void saveBoard() }
  // Automatische Sicherung: wenige Sekunden nach der letzten Änderung, und noch einmal beim Schließen
  // Die Demo-Platine eines Tutorials wird nicht gesichert: das geparkte Projekt liegt in seinem eigenen Platz, und die
  // Sicherung des letzten Stands soll nicht mit Demo-Änderungen überschrieben werden
  const onTourDemo = tourDemoDoc.current !== null && tourDemoDoc.current === docSeq.current
  const dirty = !!board && !preview && !sameState(board, clean)
  const backupDirty = dirty && !onTourDemo
  const dirtyBoard = useRef<Board | null>(null), backupDue = useRef(0), backupTime = useRef(0)
  /** Das Fenster geht zu, und alles ist versorgt: nichts mehr sichern, sonst läge dieselbe Arbeit doppelt da */
  const gone = useRef(false)
  // auch das hinter einer Bibliotheks-Vorschau geparkte Projekt – das Update und das Schließen sichern es sonst nicht
  dirtyBoard.current = backupDirty ? board : preview && back && !sameState(back, backClean) ? back : null
  useEffect(() => {
    if (!backupDirty || !board) { backupDue.current = 0; return }
    // Ändert Claude alle paar Sekunden etwas, käme die Pause sonst nie: spätestens nach 15 s, bei kleinen Projekten nach 1,5 s
    backupDue.current ||= Date.now() + (backupTime.current > 40 ? 15_000 : 1500)
    // Kleine Projekte gleich nach der Änderung; bei großen dauert schon das Umwandeln, darum erst in einer Pause
    const pause = backupTime.current > 40 ? 4000 : 1000
    const t = window.setTimeout(() => { if (gone.current) return; backupDue.current = 0; const at = performance.now(), text = projectText(board); backupTime.current = performance.now() - at; void backupWrite(board.name, text) }, Math.max(0, Math.min(pause, backupDue.current - Date.now())))
    return () => window.clearTimeout(t)
  }, [board, backupDirty, projectText])
  // Ging es nicht, bald noch einmal versuchen, nicht erst bei der nächsten Änderung
  useEffect(() => {
    if (!unsafe) return
    const t = window.setInterval(() => { const b = dirtyBoard.current; if (b) void backupWrite(b.name, projectText(b)) }, 10_000)
    return () => window.clearInterval(t)
  }, [unsafe, projectText])
  useEffect(() => {
    const flush = () => {
      if (gone.current) return
      const b = dirtyBoard.current; if (b) void backupWrite(b.name, projectText(b))
      // Tutorial läuft: das geparkte ungespeicherte Projekt (noch einmal) in seinen eigenen Platz – der nächste Start bietet es an
      const st = tourStash.current; if (st?.parked) void backupWrite(st.board.name, projectText(st.board), 'parked')
    }
    window.addEventListener('pagehide', flush); window.addEventListener('beforeunload', flush); const off = windowApi?.onSecure(flush)
    return () => { off?.(); window.removeEventListener('pagehide', flush); window.removeEventListener('beforeunload', flush) }
  }, [projectText])
  // Update von GitHub: Stand vom Hauptprozess; bei neuer Version öffnet sich die Meldung einmal von selbst
  const [upd, setUpd] = useState<UpdateStatus | null>(null)
  const [updOpen, setUpdOpen] = useState(false)
  const [claudeOpen, setClaudeOpen] = useState(false)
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
      const open = !!dirtyBoard.current || !!tourStash.current?.parked
      // Scheitert das Sichern (Platte voll, Datei gesperrt), hält das Update an – sonst wäre die Arbeit nach dem Neustart weg
      return await leaving.leave('update') ? open ? 'saved' : 'clean' : 'failed'
    })
    return () => { off(); offFlush() }
  }, [leaving])
  // Fenster schließen: erst wenn gespeichert, in der Ablage oder abgebrochen ist
  useEffect(() => windowApi?.onClose(async () => {
    if (!await leaving.leave('fenster')) return false
    // Tutorial läuft: Das eigene Projekt liegt in seinem Platz, der nächste Start bietet es an
    const st = tourStash.current
    if (st?.parked) try { await within(backupWriteStrict(st.board.name, projectText(st.board), 'parked'), 8000) } catch { if (!window.confirm(`„${st.board.name}“ ließ sich nicht sichern: BoardLab kann den Ordner für Sicherungen nicht beschreiben.\n\nTrotzdem schließen? Die Änderungen sind dann weg.`)) return false }
    if (!dirtyBoard.current) await within(ports.current!.clear(), 3000).catch(() => undefined)
    gone.current = true; return true
  }), [leaving, projectText])
  /** Warum Claude oder der Assistent das offene Projekt nicht ersetzen durfte */
  const whyNot = useRef('')
  ports.current = {
    dirty: () => { const b = dirtyBoard.current, M = claudeOnly.current; return b && M && M.doc === docSeq.current && M.blank && M.blank === rootOf(b) ? null : b },
    same: (a, b) => sameState(a, b), doc: () => docSeq.current, known: () => known.current!,
    settle: async () => {
      // Ein eben gedrücktes Strg+S ist vielleicht noch unterwegs
      await new Promise(r => window.setTimeout(r, 100))
      for (const t = Date.now(); savePending.current || saveRun.current.open.includes(docSeq.current) && !saveRun.current.asks; await new Promise(r => window.setTimeout(r, 40))) if (Date.now() - t > 5000) return false
      await new Promise(r => window.setTimeout(r, 20)); return true
    },
    // hinter einer Bibliotheks-Vorschau geparkt: erst zeigen, worum es geht
    front: async () => { if (liveRef.current.preview) { goBackRef.current(); await painted() } },
    ask: (b, trouble, way) => {
      setLoading(null); let t = 0; const doc = docSeq.current
      return new Promise<Answer>(say => {
        setAsked({ name: b.name, trouble, way, say })
        // Kommt das hängende Schreiben zurück, während die Frage noch dasteht, ist sie erledigt (oder es wird neu gefragt)
        if (trouble === 'haengt') t = window.setInterval(() => { if (docSeq.current === doc && !savePending.current && !saveRun.current.open.includes(doc)) say('save') }, 200)
      }).finally(() => { window.clearInterval(t); setAsked(null) })
    },
    save: async () => {
      const S = saveRun.current, doc = docSeq.current, run = saveRef.current(); let over = false; void run.finally(() => { over = true }).catch(() => undefined)
      for (let t = Date.now(); !over; await new Promise(r => window.setTimeout(r, 40))) { if (S.asks || docSeq.current !== doc) t = Date.now(); else if (Date.now() - t > 5000) return 'haengt' }
      return run
    },
    shelve: async (b, unwanted) => {
      const M = claudeOnly.current, pure = !!M && M.doc === docSeq.current && M.last === rootOf(b)
      const out = await shelfAdd(b.name, projectText(b), pure, unwanted); setShelved(await shelfList())
      if (out.length) notify(`Beiseitegelegt bleiben höchstens fünf Projekte, an denen nur eine KI gearbeitet hat. Weggefallen: ${out.map(n => `„${n}“`).join(', ')}.`, 'info', 15_000)
    },
    park: async b => {
      // Liegt in dem Platz noch ein Projekt vom letzten Mal, rückt es in die Ablage
      const old = waiting.current.parked; if (old) { await shelfAdd(old.name, old.text, false); waiting.current.parked = null; setParked(null); setShelved(await shelfList()) }
      await backupWriteStrict(b.name, projectText(b), 'parked')
    },
    aside: async way => {
      // Mit einer Datei gestartet: Die Startseite, die auf nicht gespeicherte Arbeit hinweist, bekommt der Nutzer dann nicht zu sehen
      if (way === 'start') { const w = waiting.current; setFound([...(w.parked ? [w.parked.name] : []), ...w.shelved.filter(x => !x.claude && !x.bad && !x.left).map(x => x.name)]) }
      await keepBackup.current()
    },
    clear: async () => { if (!waiting.current.backup) await backupClear() },
    secure: async () => {
      const b = dirtyBoard.current, st = tourStash.current
      if (b) await backupWriteStrict(b.name, projectText(b))
      if (st?.parked) await backupWriteStrict(st.board.name, projectText(st.board), 'parked')
    },
    failed: (way, b, e) => {
      console.error('Beiseitelegen:', e)
      const what = b ? `„${plainName(b.name)}“ hat ungespeicherte Änderungen und` : `Die nicht wiederhergestellte Sicherung „${plainName(waiting.current.backup?.name ?? '')}“`
      const t = `${what} ließ sich nicht beiseitelegen: BoardLab kann den Ordner für Sicherungen nicht beschreiben.`; whyNot.current = t
      setError(way === 'claude' || way === 'assistent' ? say(`{KI} wollte ein anderes Projekt öffnen. ${t} Darum bleibt alles, wie es ist. Speichere mit Strg+S oder „Speichern unter …“, dann kann {KI} weitermachen.`)
        : way === 'rueckgaengig' || way === 'wiederholen' || way === 'zurueckholen' ? `${t} Solange BoardLab offen ist und du nichts änderst, holt ${way === 'wiederholen' ? 'Strg+Z' : 'Strg+Y'} es zurück.` : `${t} Bitte erst speichern.`)
    }
  }
  const restoreBackup = async () => {
    const x = waiting.current.backup, left = x && await leaving.leave('sicherung'); if (!x || !left) return
    stopLoading()
    setShelfOpen(false)
    try { adopt(left, judgeTrail.current.recover(loadProject(x.text))); setClean(null); setPreview(false); setBack(null); setLibOpen(false); waiting.current.backup = null; setBackup(null); attach(null) } catch (e) { setError('Die Sicherung ließ sich nicht lesen: ' + (e as Error).message) }
  }
  /** Beiseitegelegtes Projekt zurückholen: Es wird zum offenen (ungespeicherten) Projekt und wandert in den Platz 'last' */
  const restoreParked = async () => {
    const x = waiting.current.parked, left = x && await leaving.leave('geparkt'); if (!x || !left) return
    stopLoading()
    setShelfOpen(false)
    try {
      adopt(left, judgeTrail.current.recover(loadProject(x.text))); setClean(null); setPreview(false); setBack(null); setLibOpen(false); attach(null)
      await backupWriteStrict(x.name, x.text); await backupClear('parked'); waiting.current.parked = null; setParked(null)
    } catch (e) { setError('Die Sicherung ließ sich nicht zurückholen: ' + ipcMessage(e)) }
  }
  /** Eintrag der Ablage zurückholen. Erst wenn er als laufende Sicherung geschrieben ist, verschwindet er aus der Ablage. */
  const restoreShelf = async (x: ShelfItem) => {
    try {
      const b = await shelfRead(x.id); if (!b) throw new Error('Der Eintrag ist nicht mehr da.')
      const next = loadProject(b.text)
      const left = await leaving.leave('ablage'); if (!left) return
      stopLoading()
      setShelfOpen(false)
      adopt(left, judgeTrail.current.recover(next)); setClean(null); setPreview(false); setBack(null); setLibOpen(false); attach(null)
      await backupWriteStrict(b.name, b.text); await shelfDrop(x.id); setShelved(await shelfList())
    } catch (e) { setError('Die Sicherung ließ sich nicht zurückholen: ' + ipcMessage(e)); setShelved(await shelfList()) }
  }
  /** Fassung vor Claudes Speichern als neues, ungespeichertes Projekt öffnen; die Datei selbst bleibt, wie sie ist */
  const openEarlier = async (x: BeforeItem) => {
    try {
      const b = await beforeRead(x.id); if (!b) throw new Error('Der Eintrag ist nicht mehr da.')
      const next = loadProject(b.text.replace(/^\ufeff/, '')), left = await leaving.leave('fassung'); if (!left) return
      stopLoading()
      setShelfOpen(false)
      adopt(left, judgeTrail.current.recover(next)); setClean(null); setPreview(false); setBack(null); setLibOpen(false); attach(null)
      notify('Aufgehobene Fassung geöffnet. „Speichern unter …“ legt sie als eigene Datei ab.', 'info', 8000)
    } catch (e) { setError('Die Fassung ließ sich nicht öffnen: ' + ipcMessage(e)); setEarlier(await beforeList()) }
  }
  const [shelfOpen, setShelfOpen] = useState(false)
  useEffect(() => { if (shelfOpen) setFound([]) }, [shelfOpen])
  /** Der Nutzer hat sein Projekt geschlossen und will die Startseite sehen: nicht gleich wieder Claude zusehen */
  const [atStart, setAtStart] = useState(false)
  useEffect(() => { if (board) setAtStart(false) }, [board])
  /** Zurück zur Startseite */
  const closeProject = async () => {
    const left = await leaving.leave('projektZu'); if (!left) return
    stopLoading()
    adopt(left, emptyBoard('leer')); showBoard(left, null); setClean(null); setPreview(false); setBack(null); setLibOpen(false); attach(null); setAtStart(true)
  }
  /** Neuer Entwurf: leere Platine, Einstieg über den Schaltplan. */
  const [newDlg, setNewDlg] = useState(false)
  const newProject = () => setNewDlg(true)
  const createProject = async (b: Board) => { setNewDlg(false); const left = await leaving.leave('neu'); if (!left) return; stopLoading(); adopt(left, b, {}); setPreview(false); setBack(null); setLibOpen(false); setTab('schematic'); attach(null) }

  // Assistent: Claude arbeitet über die Live-Brücke am offenen Projekt. Jede Änderung ist ein Rückgängig-Schritt.
  const liveRef = useRef({ board, preview, version: 0 })
  if (liveRef.current.board !== board || liveRef.current.preview !== preview) liveRef.current = { board, preview, version: liveRef.current.version + 1 }
  /**
   * Bevor Claude ein anderes Projekt an die Stelle des offenen setzt: Strg+Z hält das bisherige nur, solange das Fenster offen ist, darum
   * kommt Ungespeichertes in die Ablage (Startseite). Rückgabe: warum das nicht ging; dann darf nichts ersetzt werden.
   */
  const makeRoom = useRef<(p: { tool?: string; fresh: boolean }, way: Way) => Promise<string>>(async () => '')
  makeRoom.current = async (p, way) => {
    const L = liveRef.current, cur = L.board === stand.current ? null : L.preview ? back : L.board
    if (cur && !replacesProject({ tool: p.tool, fresh: p.fresh }) && p.tool !== 'open_project') return ''
    whyNot.current = ''
    return await leaving.leave(way) ? '' : whyNot.current || 'Das offene Projekt ließ sich gerade nicht beiseitelegen.'
  }
  /** o: Claude arbeitet von außen mit. Dann ist bekannt, zu welcher Datei ein geöffnetes Projekt gehört und ob es dort so steht. */
  const liveApply = useRef<(next: Board, fresh: boolean, tool?: string, o?: { file: string; clean: boolean; /** Ordner der 3D-Modelle neben der geöffneten Datei */ base: string | null }) => number>(() => 0)
  liveApply.current = (next, fresh, tool, o) => {
    const L = liveRef.current, cur = L.board && !L.preview ? L.board : null
    // Netzfarben sind reine Anzeige: Rechenergebnisse bleiben stehen (die Brücke liefert eine Kopie, daher über das Werkzeug)
    const look = !!cur && (tool === 'set_net_color' || tool === 'set_net_class' || tool === 'set_net_rules') && colorsOnly(rulesOf(cur), rulesOf(next))
    const other = !cur && !(L.preview && back) || replacesProject({ tool, fresh }) || tool === 'open_project'
    // Dateibezug des bisherigen Projekts – Strg+Z über das Ersetzen hinweg stellt ihn wieder her (siehe docEdges)
    const edge = (last: Board, cleanA: Board | null) => ({ last, first: next, fileA: filePathRef.current, cleanA, fileB: null, cleanB: null, stampA: projectStamp(filePathRef.current) })
    const left = other ? leaving.now(o ? 'claude' : 'assistent').left : 'gleich'
    if (cur) {
      setPast(p => [...p.slice(-199), cur]); setFuture([]); if (!look) dropResults(); showBoard(left, next)
      if (other) {
        docEdges.current = [...docEdges.current.slice(-19), edge(cur, clean)]; freshModels(o?.base ?? null)
        if (o) { setClean(o.clean ? next : null); setSwapped({ old: cur, next: next.name }) }
        otherProject()
      }
    } else {
      // Während einer Bibliotheks-Vorschau: das geparkte Projekt bleibt mit Strg+Z erreichbar (wie sonst auch)
      const under = L.preview ? back : null
      if (left === 'gleich') { adopt(leaving.now('vorschauEnde').left, next, undefined, modelBase.current.back); setClean(backClean); if (under) setPast([under]) }
      else {
        adopt(left, next, {}, o?.base ?? null); if (under) { setPast([under]); docEdges.current = [edge(under, backClean)] }
        // Nur eine geöffnete Datei liegt schon irgendwo. Was der Assistent gebaut hat, ist noch nicht gespeichert
        if (o ? !o.clean : tool !== 'open_project') setClean(null)
      }
      setPreview(false); setBack(null)
    }
    if (fresh || !cur) setLibOpen(false)
    // Der passende Schritt geht mit auf; hat der Nutzer selbst einen anderen gewählt, bleibt er dort
    if (o) { const to = stepFor(tool ?? '', next) || (other ? next.footprints.length ? 'view' : 'schematic' : ''); if (to && (other || !cur || mateTab.current === tab)) { mateTab.current = to; setTab(to) } }
    else if (fresh || !cur && other) setTab('schematic')
    // Ein ganz anderes Projekt (neu, neu gebaut, andere Datei geöffnet) darf nicht über die Datei des bisherigen gespeichert werden
    if (other) attach(o?.file || null, undefined, true)
    liveRef.current = { board: next, preview: false, version: L.version + 1 }
    return liveRef.current.version
  }
  /** Projekt, das Claude hier begonnen und seitdem niemand sonst geändert hat: sein letzter Stand */
  const claudeOnly = useRef<{ doc: number; last: Board; /** so leer, wie es angelegt wurde: Unverändert braucht es niemand */ blank: Board | null } | null>(null)
  /** Schritt, den Claudes letzte Änderung gezeigt hat */
  const mateTab = useRef('')
  /** Platine zu den zuletzt herausgegebenen Versionen: Hat der Nutzer sie inzwischen geändert, wird ein Ergebnis daraus nicht übernommen */
  const liveGiven = useRef(givenBoards())
  useEffect(() => onLiveRequest(req => {
    const R = liveRef.current, L = R.board && R.board === stand.current ? { ...R, board: null } : R, open = L.board && !L.preview ? L.board : null, given = liveGiven.current
    // Unter einer Vorschau liegt das geparkte Projekt: Auch dort zählt, was der Nutzer zuletzt geändert hat
    const changed = req.op === 'set' && given.stale(req.base, L.version, (b => b && rootOf(b))(L.preview ? backRef.current : L.board))
    if (req.op === 'set' && (replacesProject({ tool: req.tool, fresh: req.fresh }) || req.tool === 'open_project')) return (async () => {
      for (let i = 0; i < 4; i++) { const v = liveRef.current.version, blocked = await makeRoom.current({ tool: req.tool, fresh: req.fresh }, 'assistent'); if (blocked) return { blocked }; if (liveRef.current.version === v) break }
      const now = liveRef.current, stale = given.stale(req.base, now.version, (b => b && rootOf(b))(now.preview ? backRef.current : now.board))
      if (stale && !replacesProject({ tool: req.tool, fresh: req.fresh })) return { conflict: true }
      const version = liveApply.current(req.board as Board, req.fresh, req.tool)
      return stale ? { version, replaced: true } : version
    })()
    if (req.op === 'set' && changed) return { conflict: true }
    if (req.op === 'get') given.give(L.version, open && rootOf(open))
    if (req.op === 'get') return { version: L.version, file: L.board && !L.preview ? filePathRef.current ?? '' : '', ...(req.have === L.version ? {} : { board: L.board && !L.preview ? L.board : null }) }
    return liveApply.current(req.board as Board, req.fresh, req.tool)
  }), [])
  // Live zusehen: Claude arbeitet außerhalb (Claude-App, Claude Code) an seiner Kopie, dieses Fenster zeigt jeden Stand
  const claudeShown = useRef<Board | null>(null), claudeTab = useRef('')
  /** alles, was hier von Claude gezeigt wurde: Kommen zwei Stände kurz hintereinander, gilt der ältere nicht als eigene Änderung */
  const shownBoards = useRef(new WeakSet<Board>()), fromClaude = (b: Board | null) => !!b && shownBoards.current.has(rootOf(b)) || sameState(b, claudeShown.current)
  const [claudeEnd, setClaudeEnd] = useState<(ClaudeEnd & { board: Board }) | null>(null)
  /** Leere Platine unter dem Zwischenstand, solange im Fenster noch gar kein Projekt offen ist: kein Projekt des Nutzers */
  const peekGate = useRef(new PeekGate()), peekNow = useRef<Board | null>(null)
  peekNow.current = peek
  const dropPeek = () => { setPeek(null); if (stand.current) { const s = stand.current; stand.current = null; if (liveRef.current.board === s) showBoard('gleich', null); if (backRef.current === s) setBack(null) } }
  /** Der Nutzer greift ein: Bis zum Ende dieses Schritts gilt nur noch sein Stand */
  endPeek.current = () => { if (!peekNow.current && !stand.current) return; peekGate.current.stop(); dropPeek(); notifyRef.current('Zwischenstand ausgeblendet: Du siehst wieder deinen Stand. {KI} rechnet weiter.', 'info') }
  const takePeek = useRef<(f: PeekFrame) => void>(() => undefined)
  takePeek.current = f => {
    const L = liveRef.current, real = L.preview ? backRef.current : L.board, bare = !real || real === stand.current
    const how = peekGate.current.take(f.text, bare ? f.base === -1 : liveGiven.current.same(f.base, rootOf(real)))
    if (how === 'nichts') return
    if (how === 'weg') { dropPeek(); return }
    let b: Board
    try { b = loadProject(f.text) } catch (e) { console.error('Zwischenstand:', e); return }
    let base = real
    if (!base) { if (L.preview || newDlg || libOpen) return; base = stand.current = emptyBoard(b.name); showBoard('gleich', base); setClean(base) }
    // Baut Claude ein anderes Projekt, steht schon dessen Name da; das offene bleibt darunter, bis es fertig ist
    setPeek({ board: { ...b, name: bare || SWAPS.test(claude.mate?.tool ?? '') ? b.name : base.name }, real: base })
    // wie beim Zusehen geht der passende Schritt mit auf, bis der Nutzer selbst einen anderen wählt
    const to = b.footprints.length ? 'view' : 'schematic'; if (bare && !mateTab.current || mateTab.current === tab) { mateTab.current = to; setTab(to) }
  }
  useEffect(() => viewApi?.onPeek?.(f => { takePeek.current(f); if (f.text) void painted().then(() => viewApi!.peeked?.()) }), [])
  // Layout und Schaltplan: Der erste Klick oder Tastendruck gilt nicht dem Zwischenstand, sondern holt den echten Stand zurück
  useEffect(() => {
    if (!peek || !inLayout) return
    const strip = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.('.claudestrip'), off = () => flushSync(() => endPeek.current())
    /** Auswahl und Ziel stammten noch aus dem Zwischenstand: nicht raten, sondern sagen */
    const again = () => notifyRef.current('Der Zwischenstand ist ausgeblendet, hier ist wieder dein Stand. Bitte die Eingabe wiederholen.', 'info')
    /** Eingabefeld außerhalb der Zeichenfläche (Assistent, Seitenleiste): Was dort getippt wird, meint nicht den Zwischenstand */
    const field = (e: Event) => { const t = e.target as HTMLElement | null; return !!t?.closest?.('input, textarea, select, [contenteditable=true]') && !t.closest('.layoutview') }
    const key = (e: KeyboardEvent) => { const cmd = e.ctrlKey || e.metaKey; if (strip(e) || field(e) || /^(Control|Shift|Alt|Meta|AltGraph|F\d+)$/.test(e.key) || cmd && /^[skf]$/i.test(e.key)) return; off(); if (!cmd || /^[zyxvd]$/i.test(e.key)) { e.preventDefault(); e.stopPropagation(); if (e.key !== 'Escape') again() } }
    const down = (e: PointerEvent) => { if (e.button !== 0 || !(e.target as HTMLElement | null)?.closest?.('.layoutview')) return; off(); e.preventDefault(); e.stopPropagation(); again() }
    window.addEventListener('keydown', key, true); window.addEventListener('pointerdown', down, true)
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', down, true) }
  }, [!!peek, inLayout]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Bearbeitung aus Layout und Schaltplan; was doch noch aus einem Zwischenstand stammt, wird nie zum Stand des Nutzers */
  const editShown = (next: Board, o?: { view?: boolean; renamed?: RefMap }) => { if (peek && fromPeek(next, peek)) { endPeek.current(); return } editBoard(next, o) }
  // Claude arbeitet von außen an diesem Projekt mit: Das Fenster besitzt es, jede Änderung von Claude ist ein Rückgängig-Schritt
  const claudeSaves = useRef({ n: 0, open: new Map<number, { board: Board; doc: number }>() })
  const own = useRef<OwnDesk>(null!)
  own.current = {
    now: view => {
      const L = liveRef.current, under = L.preview ? backRef.current : L.board, mine = under === stand.current ? null : under
      // Der bloß gezeigte Stand derselben Sitzung ist kein Projekt des Nutzers
      const shown = !L.preview && !!claudeShown.current && claude.at?.id === view && fromClaude(L.board), board = shown ? null : mine
      const was = L.preview ? backClean : clean, same = !!board && sameState(board, was)
      return { board, doc: `${loadId.current}-${docSeq.current}`, busy: !!loading || !backupsKnown, kept: mine || shown ? '' : backup?.name ?? parked?.name ?? shelved.find(x => !x.claude && !x.bad && !x.left)?.name ?? '', covered: !shown && (L.preview || newDlg || libOpen || claudeOpen || updOpen), version: L.version, file: shown ? '' : filePathRef.current ?? '', saved: same && !!filePathRef.current, clean: same }
    },
    // Von selbst ergänzte 3D-Modelle sind keine Änderung des Nutzers (quiet.ts)
    same: have => { const b = liveRef.current.preview ? backRef.current : liveRef.current.board; return liveGiven.current.same(have, b && rootOf(b)) },
    give: (v, b) => liveGiven.current.give(v, b && rootOf(b)),
    room: p => makeRoom.current(p, 'claude'),
    put: (next, p, view) => {
      const L = liveRef.current, given = liveGiven.current, o = { file: p.file ?? '', clean: !!p.clean || !!p.saved, base: p.source || null }, at = own.current.now(view).board
      let version: number, replaced = false
      setPeek(null); stand.current = null
      if (!at) {
        // leeres Fenster (oder der gezeigte Stand dieser Sitzung): Ab jetzt gehört das Projekt diesem Fenster
        claude.joined(); claudeShown.current = null; claudeTab.current = ''
        stopLoading(); adopt(leaving.now('claude').left, next, undefined, o.base); setPreview(false); setBack(null); setLibOpen(false); setNewDlg(false); attach(o.file || null, undefined, true); if (!o.clean) setClean(null)
        const to = stepFor(p.tool, next) || (next.footprints.length ? 'view' : 'schematic'); mateTab.current = to; setTab(to)
        version = L.version + 1; liveRef.current = { board: next, preview: false, version }
      } else {
        if (given.stale(p.base, L.version, rootOf(L.preview ? backRef.current! : L.board!))) { if (!p.fresh && !replacesProject({ tool: p.tool })) { notify('Deine Änderung gilt. Das andere Ergebnis liegt als Zwischenstand bei {KI}.', 'info', 8000); return { conflict: true, version: L.version } } replaced = true }
        const M = claudeOnly.current, pure = !!M && M.doc === docSeq.current && M.last === rootOf(at)
        if (!pure) claudeOnly.current = null
        version = liveApply.current(next, p.fresh, p.tool, o)
      }
      if (!at || p.fresh || replacesProject({ tool: p.tool })) claudeOnly.current = p.file ? null : { doc: docSeq.current, last: next, blank: next.footprints.length || next.tracks.length || next.schematic?.symbols.length ? null : rootOf(next) }; else if (claudeOnly.current) claudeOnly.current = { ...claudeOnly.current, doc: docSeq.current, last: next }
      if (!at || o.file || p.fresh || replacesProject({ tool: p.tool }) || p.tool === 'open_project') madeBy.current = { doc: docSeq.current, view }
      given.give(version, next)
      return { version, file: filePathRef.current ?? '', ...(replaced ? { replaced: true as const } : {}) }
    },
    pick: () => { const p = pickedNow(); return { refs: [...new Set([...p.refs, ...(selected ? [selected] : [])])], nets: p.nets.length ? p.nets : netFocus ? [netFocus] : [] } },
    text: () => {
      const L = liveRef.current, b = (L.preview ? backRef.current : L.board)!, S = claudeSaves.current, key = ++S.n
      S.open.set(key, { board: b, doc: docSeq.current }); for (const k of S.open.keys()) if (S.open.size > 4) S.open.delete(k)
      return { text: projectText(b, APP_VERSION), file: filePathRef.current ?? '', key, locked: lock && !lockConfirmed.current ? lockText(lock) + ' Der Nutzer soll im Fenster mit Strg+S selbst entscheiden.' : '' }
    },
    told: t => setError(say(t)),
    saved: (path, key, before) => {
      if (before) void beforeList().then(setEarlier)
      const s = claudeSaves.current.open.get(key); claudeSaves.current.open.delete(key)
      // inzwischen ein anderes Projekt offen: Die Datei stimmt, gehört aber nicht zu ihm
      if (!s || s.doc !== docSeq.current) return
      const was = filePathRef.current
      if (path !== filePathRef.current) { const a = ++attachSeq.current; filePathRef.current = path; setFilePath(path); setLock(null); setLockHidden(false); lockConfirmed.current = false; void attachProject(path).then(l => { if (attachSeq.current === a) setLock(l) }) }
      if (liveRef.current.preview) setBackClean(s.board); else setClean(s.board)
      void keepBackup.current().catch(() => undefined)
      const now = dirtyBoard.current; if (now && !sameState(now, s.board)) void backupWrite(now.name, projectText(now)); else void backupClear()
      const moved = !!was && was !== path, old = before ? ' Die Fassung davor liegt in der Ablage.' : ''
      notify((moved ? `{KI} hat das Projekt unter „${path.replace(/^.*[\\/]/, '')}“ gespeichert. Strg+S schreibt ab jetzt dorthin.` : `{KI} hat gespeichert${old ? '.' : ''}`) + old, moved || before ? 'info' : 'ok', before ? 12_000 : undefined)
    }
  }
  useEffect(() => onOwnRequest({ now: v => own.current.now(v), same: h => own.current.same(h), give: (v, b) => own.current.give(v, b), room: p => own.current.room(p), put: (n, p, v) => own.current.put(n, p, v), pick: () => own.current.pick(), text: () => own.current.text(), saved: (p, k, b) => own.current.saved(p, k, b), told: t => own.current.told(t) }), [])
  // Zustimmung und Leiste gelten für ein bestimmtes Projekt: jeden Wechsel gleich melden, nicht erst bei Claudes nächstem Aufruf
  const openDoc = () => { const L = liveRef.current, b = L.preview ? backRef.current : L.board; return !b || b === stand.current || claudeShown.current && fromClaude(b) ? '' : `${loadId.current}-${docSeq.current}` }
  const toldDoc = useRef('')
  /** Das offene Projekt hat diese Sitzung von Claude hier hineingesetzt, nicht der Nutzer */
  const madeBy = useRef({ doc: -1, view: 0 })
  useEffect(() => { const d = openDoc(); if (d !== toldDoc.current) { toldDoc.current = d; viewApi?.doc?.(d, madeBy.current.doc === docSeq.current ? madeBy.current.view : 0) } })
  const claude = useClaudeView({
    doc: openDoc,
    parted: (who, why) => {
      const L = liveRef.current, b = L.preview ? null : L.board, saved = b && sameState(b, clean) ? filePathRef.current ?? '' : ''
      if (why === 'gone' && b && (saved || !sameState(b, clean))) { setClaudeEnd({ name: b.name, saved, who, board: b }); return }
      notify(why === 'gone' ? `${who} ist fertig. Das Projekt bleibt hier offen und gehört dir.` : `Die gemeinsame Arbeit mit ${who} ist beendet. Das Projekt gehört dir.`, 'info')
    },
    mark: () => { const b = liveRef.current.board; return b && rootOf(b) },
    // Wartet auf der Startseite noch eine Sicherung, bleibt sie sichtbar; zusehen geht dann mit einem Klick
    free: !atStart && backupsKnown && !backup && !parked && !board && !preview && !loading && !newDlg && !claudeOpen && !updOpen && !libOpen,
    show: (next, fresh) => {
      const L = liveRef.current
      // selbst etwas geändert oder ein anderes Projekt geöffnet: nichts überschreiben
      if (claudeShown.current && (!fromClaude(L.board) || L.preview)) return false
      shownBoards.current.add(rootOf(next))
      if (fresh) { stopLoading(); adopt(leaving.now('zusehen').left, next); setPreview(false); setBack(null); setLibOpen(false); attach(null) }
      // Gesichert wird der Stand bei Claude; hier gespeichert (Datei bekannt) gilt er wieder als geändert
      else { dropResults(); setPast([]); setFuture([]); showBoard('gleich', next); if (!filePathRef.current) setClean(next) }
      claudeShown.current = next
      liveRef.current = { board: next, preview: false, version: L.version + 1 }
      return true
    },
    ended: (why, saved, by) => {
      const mine = claudeShown.current, still = sameState(liveRef.current.board, mine)
      claudeShown.current = null; claudeTab.current = ''
      if (!mine) return
      // Ab jetzt sichert BoardLab diesen Stand von selbst: Eine noch nicht zurückgeholte Sicherung räumt vorher ihren Platz
      void keepBackup.current().catch(() => undefined)
      if (still && !saved && !filePathRef.current) setClean(null)
      // bleibt stehen, bis der Stand gespeichert, geändert oder die Meldung geschlossen ist
      if (why === 'gone' && still) { setClaudeEnd({ name: mine.name, saved, who: by, board: mine }); return }
      notify(why === 'edited' ? 'Du hast hier selbst weitergemacht: Das Fenster folgt {KI} nicht mehr.' : why === 'error' ? 'Der Stand von {KI} ließ sich nicht lesen – das Fenster folgt nicht mehr.'
        : why === 'gone' ? `{KI} hat BoardLab beendet. ${saved ? 'Gespeichert ist der Stand in ' + saved + '.' : 'Der letzte Stand ist hier offen und noch nicht gespeichert.'}` : 'Das Fenster folgt {KI} nicht mehr. Der Stand hier gehört jetzt dir.', 'info')
    }
  })
  // Selbst etwas geändert oder eine andere Datei geöffnet: gleich nicht mehr folgen, nicht erst beim nächsten Stand
  useEffect(() => { if (claudeShown.current && !fromClaude(board)) claude.left(); else claude.opened() }, [board]) // eslint-disable-line react-hooks/exhaustive-deps
  const endShown = claudeEnd && board && sameState(board, claudeEnd.board) && (claudeEnd.saved || dirty) ? claudeEnd : null
  /** Wer einen Auftrag annehmen kann: die gezeigte Sitzung oder die, die am offenen Projekt mitarbeitet */
  const aiTo: AiTarget | null = claude.at && !claude.at.away && board && sameState(board, claudeShown.current) ? { id: claude.at.id, who: aiName(claude.at.who) } : claude.mate && !claude.mate.away ? { id: claude.mate.id, who: aiName(claude.mate.who), doc: claude.doc() } : null
  const weakLink = useWeakLink(claudeOpen), weakShown = weakLink.show && !claude.at && !claude.offer && !claude.ask && !claude.mate && !endShown
  /** Sitzung, deren Stufen unter der Leiste stehen (wie in ClaudeStrip) */
  const stagesOf = claude.ask ? claude.ask.ask.held ? claude.ask : null : claude.at ?? claude.mate
  const followClaude = async (id: number) => { if (await leaving.leave('zusehen')) { stopLoading(); claude.follow(id) } }
  // Der passende Schritt geht mit auf – bis der Nutzer selbst einen anderen wählt
  /** gezeigt wird ein Zwischenstand: Claude rechnet noch daran */
  const claudeRaw = !!peek || !!claude.at?.running && !!board && shownBoards.current.has(rootOf(board))
  /** Kopfzeile und Leiste links: Ist noch kein Projekt offen, beschreiben sie den Zwischenstand statt der leeren Platine darunter */
  const named = peek && (board === stand.current || peek.name !== board?.name) ? peek : board
  const claudeStep = claude.at && board && sameState(board, claudeShown.current) ? claudeTab.current ? stepFor(claude.at.tool, board) : stepFor(claude.at.tool, board) || (board.footprints.length ? 'view' : 'schematic') : ''
  useEffect(() => { if (!claudeStep || (claudeTab.current && claudeTab.current !== tab)) return; claudeTab.current = claudeStep; setTab(claudeStep) }, [claudeStep]) // eslint-disable-line react-hooks/exhaustive-deps
  const [narrowPref, setNarrow] = useState(() => recall('boardlab:rail') === 'narrow')
  // Fenstergröße: in schmalen Fenstern wird die Schrittleiste von selbst schmal, die rechte Leiste klappt zu
  const [vw, setVw] = useState(() => window.innerWidth)
  useEffect(() => { const on = () => setVw(window.innerWidth); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on) }, [])
  const narrow = narrowPref || vw < 1180
  const [asideOpen, setAsideOpen] = useState(() => { const s = recall('boardlab:aside'); return s ? s === 'open' : window.innerWidth >= 900 })
  const toggleAside = useCallback(() => setAsideOpen(o => { remember('boardlab:aside', o ? 'closed' : 'open'); return !o }), [])
  // Kurze Rückmeldungen (Gespeichert, Design gewechselt …); Fehler laufen weiter über `error`
  const [notes, setNotes] = useState<{ id: number; text: string; kind: 'ok' | 'info' }[]>([])
  const noteSeq = useRef(0)
  const notify = useCallback((text: string, kind: 'ok' | 'info' = 'ok', ms = 3400) => {
    const id = ++noteSeq.current
    setNotes(n => [...n.slice(-2), { id, text: say(text), kind }])
    window.setTimeout(() => setNotes(n => n.filter(x => x.id !== id)), ms)
  }, [])
  notifyRef.current = notify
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
  const [counts, setCounts] = useState<StepCounts | null>(null)
  // Anderer Schritt oder andere Platine: Seitenleiste von vorn – oben stehen die wichtigen Hinweise
  const asideRef = useRef<HTMLElement>(null)
  useEffect(() => { if (asideRef.current) asideRef.current.scrollTop = 0 }, [tab, proj])
  // Andere Platine: Bis sie geprüft ist, zeigt die Leiste nichts an statt der Punkte der vorigen
  useEffect(() => setCounts(null), [proj])
  // Erst das Fenster, dann in Ruhe der Rest
  useEffect(() => { const t = window.setTimeout(() => void loadRest().then(() => viewer.current?.warm()), 1500); return () => window.clearTimeout(t) }, [])
  useEffect(() => {
    if (!board || preview || claudeRaw) { setCounts(null); return }
    let on = true
    const h = window.setTimeout(() => void countFindings(board).then(c => { if (on) setCounts(c) }), 700)
    return () => { on = false; window.clearTimeout(h) }
  }, [board, preview, claudeRaw, katalog])
  useEffect(() => {
    if (!board || preview || !counts) { setStepSt({}); return }
    if (counts.failed) { const no: StepSt = { k: 'bad', t: 'Nicht geprüft: Ein Teil hat unbrauchbare Maße' }; setStepSt({ schematic: { k: 'open', t: 'Nicht geprüft' }, layout: no, checks: no, bom: no, flow: { k: 'open', t: 'Nicht geprüft' }, emc: { k: 'open', t: 'Nicht geprüft' } }); return }
    const n = (s: string, f: { severity: string }[]) => f.filter(x => x.severity === s).length
    const txt = (e: number, w: number, ok: string) => e ? `${e} Fehler${w ? `, ${w} Warnung${w === 1 ? '' : 'en'}` : ''}` : w ? `${w} Warnung${w === 1 ? '' : 'en'}` : ok
    const kind = (e: number, w: number): StepSt['k'] => e ? 'bad' : w ? 'warn' : 'ok'
    const st: Partial<Record<Tab, StepSt>> = {}
    const sc = board.schematic, parts = new Set(sc?.symbols.filter(y => !isPowerDef(sc.defs[y.def])).map(y => y.ref)).size
    st.schematic = parts ? { k: kind(...counts.circuit), t: txt(...counts.circuit, 'Schaltungsregeln ohne Befund') } : { k: 'open', t: 'Noch leer' }
    const [de, dw] = counts.drc
    // Eine leere Platine ist nicht „in Ordnung", an ihr gibt es nur noch nichts zu prüfen
    const empty = !board.tracks.length && !board.vias.length && !board.footprints.length
    st.layout = empty ? { k: 'open', t: 'Noch leer' } : !board.tracks.length && board.footprints.some(f => f.ref) ? { k: 'open', t: 'Noch nicht verlegt' } : { k: kind(de, dw), t: txt(de, dw, 'Regelprüfung ohne Befund') }
    const ce = de + counts.review[0] + counts.dfm[0], cw = dw + counts.review[1] + counts.dfm[1]
    st.checks = empty && !parts && !ce && !cw ? { k: 'open', t: 'Noch nichts zu prüfen' } : { k: kind(ce, cw), t: txt(ce, cw, 'Keine offenen Befunde') }
    if (result) {
      // Dasselbe Urteil wie in der Tabelle: Die obere Grenze des Bereichs zählt, nicht nur der mittlere Wert
      const by = (c: string) => result.parts.filter(p => tjState(p).cls === c).length, hot = by('error'), warm = by('warn')
      // Bauteile ohne bekannte Leistung fehlen in der Rechnung: Dann ist „alles im Rahmen" nicht geprüft
      st.flow = heatState(hot, warm, autoPower.filter(a => (a.how === 'offen' || a.vague === 'offen') && !(a.ref in powers)).map(a => a.ref), autoPower.filter(a => a.vague === 'klein' && !(a.ref in powers)).length)
    }
    else if (flowRes && noEnd(flowRes)) st.flow = { k: 'bad', t: 'Kein Endzustand: Leiterbahn wird immer heißer' }
    else st.flow = { k: 'open', t: 'Noch nicht gerechnet' }
    if (emc) { const e = n('error', emc.findings), w = n('warn', emc.findings); st.emc = { k: kind(e, w), t: txt(e, w, 'Keine Befunde') } }
    else st.emc = { k: 'open', t: 'Noch nicht analysiert' }
    setStepSt(st)
  }, [board, preview, counts, result, flowRes, emc, autoPower, powers])
  // ---------- Kopfleiste: Freigaben, Häkchen, Elektrik ----------
  const curFresh = curResults.length > 0 && curSig === planSig
  const curOpts = useMemo(() => ({
    volts: netVolts, estimated: new Set([...flowPlan.parts.filter(p => p.estimated && p.net).map(p => p.net!), ...flowPlan.fromTree]), ...(board?.plugs ? { tree: treeAmps(board) } : {}),
    ...(curFresh ? flowRes?.state === 'ok' && flowRes.coupled.results === curResults ? { coupled: flowRes.coupled } : { results: curResults } : {})
  }), [netVolts, flowPlan, curFresh, curResults, flowRes, board?.plugs, board?.loadCases]) // eslint-disable-line react-hooks/exhaustive-deps
  // Ein Gesamturteil für Prüfung, Schrittleiste und Bestellansicht; Stückzahl, Bestand und Dateien kommen aus der Bestellansicht dazu
  const [orderFacts, setOrderFacts] = useState<OrderFacts>({ qty: 5 }), [marks, setMarks] = useState<MarkSet>('')
  useEffect(() => { setOrderFacts({ qty: 5 }); setMarks('') }, [proj])
  // Was „Strom & Wärme“ gerade gefunden hat, gehört ins Urteil, auch ohne Endzustand
  const onJudged = useCallback((ran: SimRun) => { if (board) setFlowSeen(old => addFresh(old, { copper: [], parts: [], ran }, board)) }, [board])
  const judgedBoard = useMemo(() => board && flowSeen ? { ...board, measured: mergeMeasured(board.measured, flowSeen, board) } : board, [board, flowSeen])
  useEffect(() => { if (!preview) judgeTrail.current.keep(filePath ?? openedFrom.current, board) }, [board, filePath, preview])
  const verdict = useVerdict(preview || claudeRaw || !board?.footprints.length ? null : judgedBoard, () => ({ order: orderFacts, checks: orderChecks, current: curOpts }), [orderFacts, orderChecks, curOpts, katalog])
  // Platine aus EasyEDA oder einem anderen Programm: nachladen und Runden zählen (quelle.ts). Arbeitet eine KI am Projekt, zählt nur sie
  const checksOf = useRef<Omit<ChecksInput, 'board'>>(null!); checksOf.current = { result: null, pkgs, lib, powers: effPowers, extra: NO_FINDINGS }
  const source = useSource({
    board, preview, doc: () => docSeq.current, hold: () => !!askedRef.current || !!loadingRef.current || !!claudeShown.current || !!claude.at || !!claude.mate || !!tour && tour !== 'easyeda' || !!stand.current, notify, checks: async b => { await painted(); const c = checksOf.current; return { ...c, board: b } }, score: verdict.busy || verdict.failed ? null : verdict.data?.score ?? null,
    take: (from, next) => {
      const was = sameState(from, clean); dropResults(); setPast(p => [...p.slice(-199), from]); setFuture([]); setSelected(null); showBoard('gleich', next)
      // Ist hier nichts selbst geändert und keine Projektdatei offen, gibt es auch nichts zu sichern: Der Stand liegt in der fremden Datei
      if (was && !filePathRef.current) setClean(next)
    }
  })
  sourceBegin.current = source.begin
  const sourceShown = !!source.src && !claude.at && !claude.offer && !claude.ask?.ask.held && !claude.mate && !(endShown && !claude.ask) && !weakShown
  useEffect(() => {
    const v = verdict.data; if (!v || counts?.failed) return
    // Während neu gerechnet wird, zeigt der Schritt kein altes Grün
    if (verdict.busy && v.verdict === 'bestellfertig') { setStepSt(s => ({ ...s, bom: { k: 'open', t: 'Gesamturteil wird neu gerechnet' } })); return }
    const k = v.verdict === 'nicht fertig' ? 'bad' : v.verdict === 'bestellfertig' ? 'ok' : 'warn'
    setStepSt(s => ({ ...s, bom: { k, t: `Gesamturteil: ${v.verdict}` }, ...(k === 'bad' || s.checks?.k === 'ok' ? { checks: { k, t: `Gesamturteil: ${v.verdict}${s.checks?.k !== 'ok' && s.checks ? `, ${s.checks.t}` : ''}` } } : {}) }))
  }, [verdict.data, verdict.busy, counts])
  const electrics = useElectrics(preview ? null : board, curOpts, [curFresh, curResults, flowRes])
  // Strom je Bahn und Via: eigene Rechnung, sonst die des Leistungsteils aus dem Hintergrund
  const viaFlows = useMemo(() => {
    if (!board) return undefined
    const amps = netCurrents(board), whole = curResults.filter(r => r.totalCurrent >= 0.99 * (amps.get(board.nets.indexOf(r.net))?.current ?? 0))
    return mergeFlows(stageFlow(board)?.flows, curResults.length ? { ...viaFlowInput(board, curResults), tracks: flowInput(board, whole).tracks } : undefined)
  }, [board, curResults, electrics.data])
  const orderCur = useMemo(() => ({ ...curOpts }), [curOpts, electrics.data])
  const approvals = useMemo(() => board ? approvalStates(board) : [], [board])
  const stepFindings = useMemo(() => {
    const m = (id: string) => counts?.marks.find(x => x.id === id), t = (...ids: string[]) => { const l = ids.map(m).filter(x => x && (x.errors || x.warns)); return l.length ? 'Noch offen: ' + l.map(x => `${MARKS.find(d => d.id === x!.id)!.label} ${x!.text}`).join('; ') : undefined }
    const o: Partial<Record<ApprovalStep, string>> = {}
    for (const [k, v] of [['schematic', t('circuit')], ['routing', t('conn', 'rules')], ['fab', t('conn', 'rules', 'fab')]] as const) if (v) o[k] = v
    return o
  }, [counts])
  const barOn = !!board && !preview, barRef = useRef(barOn)
  barRef.current = barOn
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!barRef.current || !(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || document.querySelector('.dlgback')) return
      const n = /^Digit([1-4])$/.exec(e.code), k = e.code === 'KeyE' || e.code === 'KeyF' || n
      if (!k) return
      e.preventDefault(); e.stopPropagation(); setLibOpen(false)
      if (n) goChecks('befunde', MARKS[+n[1] - 1].id); else if (e.code === 'KeyE') goChecks('elektrik'); else setCard(c => c === 'ap' ? '' : 'ap')
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])
  useHeatTags(viewer.current, result, steady ? null : frame, heatShown, viewRev)
  const missingPower = useMemo(() => autoPower.filter(a => (a.how === 'offen' || a.vague === 'offen') && !(a.ref in powers)).length, [autoPower, powers])
  const other = otherCase.current, otherDone = !!other && !!board && (other.board === board || inputsOnly(other.board, board) || viewOnly(other.board, board)) && (!!other.result || other.curResults.length > 0)
  const caseDone = !!result || curResults.length > 0, keyOn = tab === 'flow' && (caseDone || otherDone)
  const [chatBig, setChatBig] = useState(false)
  const assistant = useRef<AssistantHandle | null>(null)
  const [wish, setWish] = useState('')
  const askAssistant = (t: string) => { if (!t.trim() || !assistant.current) return; setChatBig(true); assistant.current.ask(t) }
  /** Startfeld: Ohne Anmeldung oder Modell geht der Auftrag in „Neue Platine entwerfen", das ohne auskommt. Das Feld wird erst leer, wenn der Text angekommen ist */
  const buildWish = () => { const t = wish; if (t.trim()) void assistant.current?.build(t).then(where => { if (where === 'chat') setChatBig(true); if (where) setWish(w => w === t ? '' : w) }) }
  const stepNote = (k: Tab, fallback: string) => {
    if (!board || preview) return fallback
    if (k === 'schematic') { const sc = named!.schematic, n = new Set(sc?.symbols.filter(y => !isPowerDef(sc.defs[y.def])).map(y => y.ref)).size; return n ? `${n} Bauteil${n === 1 ? '' : 'e'}` : 'Noch leer' }
    if (k === 'layout') { const n = named!.footprints.filter(f => f.ref).length; return `${n} Bauteil${n === 1 ? '' : 'e'} · ${named!.tracks.length} Bahn${named!.tracks.length === 1 ? '' : 'en'}` }
    if (k === 'case' && board.case) return caseStudio.size ? `${fmt(caseStudio.size.w, 0)} × ${fmt(caseStudio.size.d, 0)} × ${fmt(caseStudio.size.h, 0)} mm` : 'eingerichtet'
    return fallback
  }
  const chatContext = board ? `Projekt „${board.name}“, Schritt „${TAB_LABEL[tab]}“${selected ? `, gewähltes Bauteil ${selected}` : ''}` : 'kein Projekt geöffnet'

  const firmwareVon = (d: Datei[]) => { const t = fwBox.annehmen(d); setSerial([]); setFwError(''); if (t && !fwBox.alle.length) setError(t); else zurFirmware() }
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault(); setDrag(false)
    const files = [...e.dataTransfer.files], karte = !!(e.target as Element | null)?.closest?.('.fwbox')
    // Firmware gehört zum Controller der offenen Platine; Zip und Text nur, wenn sie auf dessen Feld fallen
    if (board && !preview && (karte || files.length > 0 && files.every(f => istFirmware(f.name)) || files.some(f => /\.(ino|pde)$/i.test(f.name)))) {
      const ordner = gezogeneOrdner(e.dataTransfer)
      try { firmwareVon(await (ordner ?? leseDateien(files))) } catch (x) { setError((x as Error).message) }
      return
    }
    const ordner = board && !preview ? gezogeneOrdner(e.dataTransfer) : undefined
    if (ordner) try { const l = await ordner; if (l.some(d => /\.(ino|pde)$/i.test(d.name))) { firmwareVon(l); return } } catch (x) { setError((x as Error).message); return }
    try { const r = await droppedFiles(files); if (r) await load(r.file, r.base, 'ziehen') } catch (x) { setError(ipcMessage(x)) }
  }
  /** EasyEDA-Projekt prüfen: Bei mehreren Platinen gilt die vom letzten Mal */
  const openEasy = async (f: OpenedFile) => {
    const last = f.path ? await lastBoardOf(f.path) : undefined; let known = false
    if (last !== undefined) try { const r = await findBoards(f); known = r.length > 1 && r.some(x => x.id === last) } catch { /* den Fehler meldet das Öffnen */ }
    await load(known ? { ...f, board: last } : f); setTab('checks'); openChecksTab('befunde')
  }
  const open = async () => { try { const r = await openBoardFile(); if (r) await load(r) } catch (x) { setError(ipcMessage(x)) } }
  const [demoOpen, setDemoOpen] = useState(false)
  const demo = async (d: Demo) => {
    setDemoOpen(false); stopLoading()
    const n = openSeq.current, mine = () => openSeq.current === n
    try {
      // Zuerst lesen: Fehlt die Datei, bleibt das offene Projekt, wo es ist
      const own = d.id === 'motor', b = own ? importBoard(DEMO_FILE, new TextEncoder().encode(demoKicadPcb())) : { ...await fetchDemo(d), name: d.name }
      // inzwischen etwas anderes geöffnet: Das gilt
      if (!mine()) return
      const left = await leaving.leave('demo'); if (!left || !mine()) return
      show(left, b, own ? DEMO_POWER : undefined); setError(''); notify(`Beispielplatine „${d.name}“ geladen`, 'info')
    } catch (e) { if (mine()) setError((e as Error).message) }
  }

  // Tutorial mit Demo-Platine: das offene Projekt (auch ein ungespeichertes) wird geparkt und beim Beenden zurückgeholt
  // Ungespeichertes geparktes Projekt: liegt im eigenen Sicherungsplatz 'parked' (parked: true). Die Auto-Sicherung sichert
  // die Demo nicht, das Speichern löscht nur 'last'; bei Absturz/Schließen bietet der nächste Start das Projekt an.
  const tourStash = useRef<{ board: Board; clean: Board | null; filePath: string | null; base: string | null; tab: Tab; past: Board[]; future: Board[]; edges: typeof docEdges.current; parked: boolean } | null>(null)
  const tourDemo = useRef<Board | null>(null)
  const startTour = async (id: string) => {
    const t = tourById(id)
    setHelp(null); setAsideOpen(true)
    if (!t) return
    // Aus einem laufenden Tutorial heraus ein weiteres: Das geparkte Projekt bleibt geparkt, sonst nähme die Demo seinen Platz ein und es käme nicht zurück
    const held = tourDemo.current !== null && tourDemoDoc.current === docSeq.current ? tourStash.current : null
    if (t.demo) {
      // Während einer Bibliotheks-Vorschau ist das eigentliche Projekt das geparkte
      const own = preview ? back : board, ownClean = preview ? backClean : clean
      const unsaved = !held && !!own && !sameState(own, ownClean)
      if (own && unsaved && !window.confirm(`Das Tutorial lädt die Demo-Platine.\n\n„${own.name}“ hat ungespeicherte Änderungen. Sie gehen nicht verloren: BoardLab legt das Projekt beiseite, sichert es in einem eigenen Platz und öffnet es beim Beenden des Tutorials wieder. Stürzt BoardLab ab oder wird es vorher geschlossen, bietet der nächste Start das Projekt zum Wiederherstellen an.\n\nTutorial starten?`)) return
      const left = await leaving.leave('tutorial'); if (!left) return
      stopLoading()
      tourStash.current = held ?? (own ? { board: own, clean: ownClean, filePath: filePathRef.current, base: preview ? modelBase.current.back : modelBase.current.now, tab, past, future, edges: docEdges.current, parked: unsaved } : null)
      try {
        const d = importBoard(DEMO_FILE, new TextEncoder().encode(demoKicadPcb()))
        adopt(left, d, DEMO_POWER); setPreview(false); setBack(null); setLibOpen(false); attach(null)
        tourDemo.current = d; tourDemoDoc.current = docSeq.current
      } catch (e) {
        setError((e as Error).message)
        if (held) return
        if (tourStash.current?.parked) void backupClear('parked')
        tourStash.current = null; return
      }
    } else if (!held) { tourStash.current = null; tourDemo.current = null; tourDemoDoc.current = null }
    setTour(id)
  }
  const endTour = async () => {
    setTour(null)
    // Hat der Nutzer während des Tutorials ein anderes Projekt geöffnet, nicht ungefragt schließen. Der Name genügt nicht:
    // Auch ein eigenes Projekt kann so heißen wie die Demo-Platine.
    const s = tourStash.current, onDemo = !!board && !preview && tourDemo.current !== null && tourDemoDoc.current === docSeq.current
    tourStash.current = null; tourDemo.current = null
    // Die Demo gilt bis zum Schluss als Demo: Änderungen daran braucht niemand in der Ablage
    if (!s) { tourDemoDoc.current = null; return }
    const otherDirty = !onDemo && !!board && !sameState(board, clean)
    if (!onDemo && board && !window.confirm(`Zurück zu „${s.board.name}“?\n\nDas jetzt offene Projekt „${board.name}“ wird dabei geschlossen${otherDirty ? ' – seine ungespeicherten Änderungen werden beiseitegelegt und auf der Startseite zum Wiederherstellen angeboten' : ''}.${s.parked ? `\n\nAbbrechen: „${board.name}“ bleibt offen; „${s.board.name}“ bleibt gesichert und wird auf der Startseite zum Wiederherstellen angeboten.` : ''}`)) {
      if (!sameState(board, clean)) void backupWrite(board.name, projectText(board))
      // das geparkte Projekt bleibt im eigenen Platz und wird angeboten
      if (s.parked) setParked({ name: s.board.name, time: Date.now(), text: projectText(s.board) })
      return
    }
    // Ein anderes, ungespeichertes Projekt rückt in die Ablage; der Platz 'parked' wird frei, denn das zurückgeholte ist wieder offen
    const left = await leaving.leave('tutorialEnde')
    if (!left) { if (s.parked) setParked({ name: s.board.name, time: Date.now(), text: projectText(s.board) }); return }
    stopLoading(); adopt(left, s.board, undefined, s.base); setClean(s.clean); setPast(s.past); setFuture(s.future); docEdges.current = s.edges
    setPreview(false); setBack(null); attach(s.filePath); setTab(s.tab)
    if (s.parked) try { await backupWriteStrict(s.board.name, projectText(s.board)); await backupClear('parked') } catch { /* bleibt in seinem Platz, bis das Sichern wieder geht */ }
  }
  useEffect(() => { initialBoardFile().then(r => { if (r) void load(r, undefined, 'start') }, e => setError(ipcMessage(e))) }, [load])
  useEffect(() => { if (modelStatus) console.info('[BoardLab] ' + modelStatus) }, [modelStatus])
  // Entwicklung: Datei direkt per URL laden (?file=/pfad im Dev-Server)
  useEffect(() => {
    const u = new URLSearchParams(location.search).get('file')
    if (!u) return
    // Fehlt eine Datei, antwortet der Server mit der Startseite: Nur annehmen, was wie die gesuchte Datei beginnt
    const near = (p: string, is: RegExp) => p ? fetch(p).then(r => r.ok ? r.text() : '').then(t => is.test(t) ? t : undefined, () => undefined) : undefined
    fetch(u).then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error('Datei nicht gefunden: ' + u))).then(async b => load({ name: u.split('/').pop()!, bytes: new Uint8Array(b), project: await near(kicadProjectOf(u), /^\s*\{/), rules: await near(kicadRulesOf(u), /^\s*\(/) }, undefined, 'start')).catch(e => setError(e.message))
  }, [load])
  /** Werkzeug der 3D-Ansicht aus der Befehlspalette: Schritt „Ansicht" zeigen und den Knopf der Leiste (viewTools.tsx) drücken */
  const viewTool = (label: string) => {
    setTab('view'); setLibOpen(false)
    let left = 20
    const press = () => { const b = host.current?.parentElement?.querySelector<HTMLButtonElement>(`.vtools button[aria-label="${label}"]`); if (!b) { if (left--) window.setTimeout(press, 50); return } if (b.disabled) notify(b.title, 'info'); else if (b.getAttribute('aria-pressed') !== 'true') b.click() }
    window.setTimeout(press, 0)
  }
  const shot = () => { const v = viewer.current; if (v && board) saveFile(`${board.name}.png`, v.screenshot(), true) }

  const W = named ? named.bbox.maxX - named.bbox.minX : 0, H = named ? named.bbox.maxY - named.bbox.minY : 0
  const curTime = result ? result.times[frame] : 0
  const curMax = useMemo(() => {
    if (!result) return 0
    const f = heatFieldOf(result, heatField, steady, frame)
    let m = -Infinity
    for (let i = 0; i < f.length; i++) if (result.inside[i] && f[i] > m) m = f[i]
    return m
  }, [result, frame, steady, heatField])

  /** Alles, was noch nicht gespeichert ist oder von Claude ersetzt wurde: auf der Startseite und jederzeit über „Ablage" */
  const keptWork = <>
        {backup && <div className="advice restore" data-help="backup">
          <b>Nicht gespeicherte Arbeit gefunden</b>
          <div>{backup.name} · Stand {new Date(backup.time).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}</div>
          <div className="row"><button className="primary" onClick={() => void restoreBackup()}>Wiederherstellen</button><button onClick={() => { if (window.confirm(`„${backup.name}“ endgültig verwerfen? Der nicht gespeicherte Stand ist dann weg.`)) { setBackup(null); void backupClear() } }}>Verwerfen</button></div>
        </div>}
        {parked && <div className="advice restore" data-help="backup">
          <b>Beiseitegelegtes Projekt gefunden</b>
          <div>{parked.name} · Stand {new Date(parked.time).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })} · ungespeichert (z. B. während eines Tutorials geparkt)</div>
          <div className="row"><button className="primary" onClick={() => void restoreParked()}>Wiederherstellen</button><button onClick={() => { if (window.confirm(`„${parked.name}“ endgültig verwerfen? Die ungespeicherten Änderungen sind dann weg.`)) { setParked(null); void backupClear('parked') } }}>Verwerfen</button></div>
        </div>}
        {shelved.length > 0 && <div className="advice restore" data-help="backup">
          <b>{shelved.length === 1 ? 'Beiseitegelegtes Projekt' : `${shelved.length} beiseitegelegte Projekte`}, nicht gespeichert</b>
          {shelved.map(x => <div key={x.id} className="row"><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{x.bad ? `${x.name ? x.name + ' · nicht' : 'Nicht'} lesbar, die Datei ist beschädigt` : x.name} · Stand {new Date(x.time).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}{x.claude ? ' · von einer KI' : x.left ? ' · ohne Speichern verlassen' : ''}</span>
            {!x.bad && <button onClick={() => void restoreShelf(x)}>Wiederherstellen</button>}<button onClick={() => { if (window.confirm(x.bad ? 'Diesen beschädigten Eintrag verwerfen? Die Datei wird gelöscht.' : `„${x.name}“ endgültig verwerfen? Der nicht gespeicherte Stand ist dann weg.`)) void shelfDrop(x.id).then(shelfList).then(setShelved) }}>Verwerfen</button></div>)}
        </div>}
        {earlier.length > 0 && <details className="earlier" data-help="backup">
          <summary>{earlier.length === 1 ? 'Eine Fassung' : `${earlier.length} Fassungen`} von Dateien, die beim Speichern ersetzt wurden</summary>
          {earlier.map(x => <div key={x.id} className="row"><span title={x.file} style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{x.name} · bis {new Date(x.time).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}</span>
            <button onClick={() => void openEarlier(x)}>Öffnen</button><button onClick={() => { if (window.confirm(`Aufgehobene Fassung von „${x.name}“ verwerfen? Die Projektdatei selbst bleibt.`)) void beforeDrop(x.id).then(beforeList).then(setEarlier) }}>Verwerfen</button></div>)}
        </details>}
  </>
  const switchOff = (v: boolean) => setOffline(v).then(() => notify(v ? `${OFF_TEXT}. Schon Geladenes bleibt nutzbar.` : 'Online-Abfragen sind eingeschaltet', 'info'), e => setError((e as Error).message))
  const keptCount = shelved.length + earlier.length + (backup ? 1 : 0) + (parked ? 1 : 0)
  return (
    <div className={'app' + (board && !preview ? ' hashead' : '') + (claude.at || claude.offer || claude.ask?.ask.held || claude.mate || endShown && !claude.ask || weakShown || sourceShown ? ' claudelive' : '') + (stagesOf && !stagesOf.away && stageNow(stagesOf) ? ' claudestages' : '') + (narrow ? ' narrow' : '') + (asideOpen ? '' : ' noaside')} onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
      <header>
        <div className="brand"><span className="logo" /><span className="brandname">BoardLab</span></div>
        <button onClick={open} title="Projekt oder Platine öffnen (KiCad, Altium, EAGLE, Fusion, EasyEDA, PADS, P-CAD, BoardLab)"><Icon name="open" /><span className="lbl">Öffnen…</span></button>
        {board && keptCount > 0 && <button className="opt" onClick={() => setShelfOpen(true)} data-help="backup" title="Beiseitegelegte und nicht gespeicherte Projekte zurückholen" aria-label="Ablage"><Icon name="shelf" /><span className="lbl">Ablage</span></button>}
        {board && !preview && <button className={dirty ? 'save-dirty' : ''} onClick={saveNow} data-help="open" title={filePath ? `Speichert nach ${filePath} (Strg+S)` : 'Als BoardLab-Projekt speichern – fragt nach Ort und Namen (Strg+S)'}><Icon name="save" /><span className="lbl">Speichern</span></button>}
        {board && !preview && saveBusy && <span className="savebusy" role="status" title={`Schreibt noch nach ${filePath ?? 'die Projektdatei'}. Ein weiteres Strg+S ist vorgemerkt und wird danach nachgeholt. Hängt das Netzlaufwerk, sichert „Speichern unter …" sofort an einen anderen Ort.`}>Speichert …</span>}
        {board && !preview && <button className="xopt" onClick={() => void saveBoard(true)} data-help="open" title="Projekt unter neuem Namen oder an anderem Ort speichern (Strg+Umschalt+S)"><Icon name="saveas" /><span className="lbl">Speichern unter …</span></button>}
        <span className="hsep" />
        <button className="opt" onClick={newProject} title="Neuen Entwurf mit Schaltplan und leerer Platine beginnen"><Icon name="plus" /><span className="lbl">Neu</span></button>
        <button className="ghost opt" onClick={() => setDemoOpen(true)} data-help="open" title={`Beispielplatinen zum Ausprobieren: ${DEMOS.length} fertige Entwürfe`}><Icon name="demo" /><span className="lbl">Demo-Platinen</span></button>
        <span className="hsep" />
        <button className={libOpen ? 'on opt' : 'opt'} onClick={() => setLibOpen(o => !o)} data-help="library" title="Bauteilbibliothek: Symbole, Footprints, 3D-Modelle, Online-Kataloge"><Icon name="library" /><span className="lbl">Bibliothek</span></button>
        <button className={calc ? 'on' : ''} data-help="calc" title="Rechner: Leiterbahnbreite, Via, Impedanz, Abstand, E-Reihen, Spannungsteiler" onClick={() => { setLibOpen(false); setCalcPreset(null); setCalc(c => c ? null : lastCalcTab()) }}><Icon name="calc" /><span className="lbl">Rechner</span></button>
        {preview && <button className="ghost" onClick={goBack}>{back ? `← Zurück zu ${back.name}` : 'Vorschau schließen'}</button>}
        {board && <div className="boardname" title={board.name}>{board.name}{dirty && <i className="dirty" title={unsafe ? 'Ungespeicherte Änderungen, und die Sicherung im Hintergrund geht gerade nicht. Bitte mit Strg+S speichern.' : 'Ungespeicherte Änderungen – Strg+S speichert. Bis dahin läuft eine Sicherung im Hintergrund mit.'} />}<small>{preview ? 'Vorschau aus der Bibliothek · ' : ''}{!preview && lock ? <span title={lockText(lock)} style={{ color: 'var(--warn)', cursor: 'pointer' }} onClick={() => setLockHidden(false)}>auch auf {lock.host} geöffnet · </span> : null}{fmt(W)} × {fmt(H)} mm · {named!.copperLayers.length} Lagen · {named!.footprints.filter(f => f.ref).length} Bauteile</small></div>}
        <span className="grow" />
        <button className="hsearch" data-help="palette" aria-label="Netze, Bauteile, Befehle und Hilfe durchsuchen" data-tip="Netz, Bauteil, Befehl oder Hilfe suchen (Strg+F)" onClick={() => setPalette(true)}><Icon name="search" /><span className="lbl">Suchen oder Befehl …</span><kbd>Strg K</kbd></button>
        {off && <button className="uchip warn" data-help="offline" title={`${OFF_TEXT}. Zum Ändern klicken.`} onClick={() => updateApi ? setUpdOpen(true) : void switchOff(false)}>Offline</button>}
        <UpdateChip s={upd} onClick={() => setUpdOpen(true)} />
        {board && <button className={asideOpen ? 'icon asidebtn on' : 'icon asidebtn'} aria-pressed={asideOpen} aria-label="Rechte Seitenleiste ein- oder ausblenden" data-tip={(asideOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden') + ' (Strg+B)'} onClick={toggleAside}><Icon name="sidebar" /></button>}
        <button className="icon themebtn" aria-label={`Design wechseln, aktuell ${THEME_LABEL[themeCtl.pref]}`} data-tip={`Design: ${THEME_LABEL[themeCtl.pref]} – klicken zum Wechseln`} onClick={cycleTheme}><Icon name={themeCtl.pref === 'system' ? 'auto' : themeCtl.pref === 'light' ? 'sun' : 'moon'} /></button>
        <button className={help !== null ? 'helpbtn on opt' : 'helpbtn opt'} data-help="help" title="Hilfe zu dieser Stelle (F1)" onClick={() => setHelp(h => h !== null ? null : contextTopic(tab, !!board, libOpen))}><Icon name="help" /><span className="lbl">Hilfe</span></button>
      </header>

      <div className="body">
      <nav className="rail">
        <div className="steps">
          {!narrow && <select className="modesel" data-help="modes" aria-label="Arbeitsmodus" title="Arbeitsmodus: blendet nur Schritte aus, geändert wird nichts" value={work.mode} onChange={e => setMode(e.target.value as Mode)}>{MODES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>}
          {STEPS.map((g, gi) => <div key={g.group} className="stepgrp">
            <div className="grp">{g.group}{gi === 0 && <button className="mini" title={narrow ? 'Leiste breit zeigen' : 'Leiste schmal machen (mehr Platz für die Platine)'} onClick={() => { setNarrow(!narrowPref); remember('boardlab:rail', narrowPref ? 'wide' : 'narrow') }}>{narrow ? '»' : '«'}</button>}</div>
            {g.items.filter(([k]) => tour || stepShown(work.mode, k, tab, stepSt[k]?.k === 'bad')).map(([k, l, note]) => { const n = STEPS.slice(0, gi).reduce((c, x) => c + x.items.length, 0) + g.items.findIndex(x => x[0] === k) + 1
              return <button key={k} className={tab === k ? 'step on' : 'step'} disabled={!board} onClick={() => setTab(k)} data-help={TAB_HELP[k]} data-label={l} title={[narrow ? l : '', stepSt[k] ? (narrow ? ': ' : '') + stepSt[k]!.t : ''].join('') || undefined} aria-current={tab === k ? 'step' : undefined}><i>{n}</i><span><b>{l}</b><small>{stepNote(k, note)}</small></span>{board && !preview && stepSt[k] && <em className={'st ' + stepSt[k]!.k} role="img" aria-label={stepSt[k]!.t} />}</button> })}
          </div>)}
          <button className="step sysbtn" data-help="system" title="Mehrere Platinen zusammenstecken und als ein Gerät ansehen" onClick={() => setSysOpen(true)}><i>+</i><span><b>Mehrere Platinen</b><small>Zusammenstecken in 3D</small></span></button>
          {!tour && !narrow && work.mode !== 'all' && (() => { const n = STEPS.flatMap(g => g.items).filter(([k]) => !stepShown(work.mode, k, tab, stepSt[k]?.k === 'bad')).length; return n > 0 && <button className="link hiddensteps" onClick={() => setMode('all')}>{n === 1 ? 'Ein Schritt ausgeblendet' : `${n} Schritte ausgeblendet`}, alle zeigen</button> })()}
          {!board && <div className="railhint">Öffne ein Projekt oder lade die Demo-Platine – dann werden die Schritte frei.</div>}
          {board && !preview && !narrow && <div className="stlegend" aria-hidden="true"><span><em className="st ok" />in Ordnung</span><span><em className="st warn" />Warnung</span><span><em className="st bad" />Fehler</span><span><em className="st open" />offen</span></div>}
        </div>
        {narrow && !chatBig ? <button className="assistbtn" title="Assistent öffnen" data-help="assistant" onClick={() => setChatBig(true)}>✦</button> : null}
        <div className={narrow && !chatBig ? 'assistwrap hidden' : 'assistwrap'}><AssistantPanel context={chatContext} big={chatBig} setBig={setChatBig} handle={h => { assistant.current = h }} onConnect={() => setClaudeOpen(true)} onBuilt={() => { setChatBig(false); setLibOpen(false); setTab('view') }} /></div>
      </nav>

      <div className="work">
      <ClaudeStrip v={claude} open={board && !preview ? named?.name ?? '' : ''} raw={!!peek} onFollow={id => void followClaude(id)} end={endShown} onEnd={() => setClaudeEnd(null)} onSave={saveNow} />
      {sourceShown && <SourceStrip run={source} onHelp={() => setHelp('easyeda-hand')} onError={setError} onOther={() => { const p = source.src?.path; if (p) void (easyApi && isEasy(p) ? easyApi.open(p) : readBoardPath(p)).then(f => f && load(f), e => setError(ipcMessage(e))) }} />}
      {weakShown && <WeakLink broken={weakLink.broken} onOpen={() => setClaudeOpen(true)} onLater={weakLink.later} />}
      {board && !preview && <HeadBar key={proj} board={board} card={card} setCard={setCard} counts={counts} states={approvals} findings={stepFindings} electrics={electrics} at={tab === 'checks' ? checksAt : ''}
        onNote={b => editBoard(b, { view: true })} goChecks={a => goChecks('befunde', a)} goElectric={() => goChecks('elektrik')} back={fromCheck && (tab === 'layout' || tab === 'schematic') ? () => setTab('checks') : undefined} />}
      <main>
        <section className={board ? 'stage' : 'stage blank'}>
          <div className="canvas" ref={host} data-help={board ? TAB_HELP[tab] : 'start'} />
          {!board && (
            <div className="empty" data-help="start">
              <div className="card">
                <h1>Platine ansehen, prüfen, simulieren</h1>
                <p>Datei hierher ziehen oder öffnen. Die Platine wird bestückt in 3D dargestellt, auf Fertigbarkeit geprüft und thermisch simuliert – bevor du bestellst.</p>
                {keptWork}
                {work.ask && <div className="modeask" role="group" aria-label="Arbeitsmodus wählen"><b>Womit willst du anfangen?</b>{MODES.map(m => <button key={m.id} onClick={() => setMode(m.id)}><b>{m.label}</b><small>{m.about}</small></button>)}<small>Lässt sich links oben jederzeit umstellen.</small></div>}
                <EasyTile onOpen={f => void openEasy(f)} onHelp={() => setHelp('easyeda')} onError={setError} />
                <div className="row"><button className="primary" onClick={open}>Platine öffnen…</button><button onClick={newProject}>Neuer Entwurf</button><button onClick={() => setDemoOpen(true)}>Beispielplatinen laden</button><button data-help="claude-connect" title="BoardLab aus ChatGPT, Claude, Gemini, Copilot oder einem anderen KI-Programm heraus benutzen" onClick={() => setClaudeOpen(true)}>KI verbinden (MCP) …</button></div>
                {chatApi && <div className="wish">
                  <textarea rows={2} value={wish} placeholder="Oder beschreiben, was gebaut werden soll – z. B. „Dimmer mit ESP32-C3 für einen 12-V-LED-Streifen bis 3 A“" onChange={e => setWish(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); buildWish() } }} />
                  <button className="primary" disabled={!wish.trim()} onClick={buildWish}>Bauen lassen</button>
                </div>}
                <ul className="formats"><li className="ok">KiCad <code>.kicad_pcb</code></li><li className="ok">Altium Designer <code>.PcbDoc</code></li><li className="ok">EAGLE <code>.brd</code> und Fusion <code>.fbrd</code></li><li className="ok">EasyEDA Pro <code>.epro2</code>, <code>.epro</code>, <code>.eprj3</code>, <code>.eprj2</code>, <code>.eprj</code> und Standard <code>.json</code></li><li className="ok">PADS <code>.asc</code> und P-CAD <code>.pcb</code> (Textdateien)</li><li className="ok">Zip-Archiv <code>.zip</code> mit einer dieser Dateien</li><li className="ok">BoardLab-Projekt <code>.boardlab</code></li></ul>
                <ul className="quick" aria-label="Wichtige Tastenkürzel"><li><kbd>Strg K</kbd>Befehle suchen</li><li><kbd>F1</kbd>Hilfe zu dieser Stelle</li><li><kbd>Strg S</kbd>Speichern</li><li><kbd>Strg B</kbd>Seitenleiste</li></ul>
              </div>
            </div>
          )}
          {shelfOpen && <Modal onClose={() => setShelfOpen(false)}>
            <div className="dlg" role="dialog" aria-modal="true" aria-label="Ablage" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') setShelfOpen(false) }}>
              <h2>Ablage</h2>
              {keptCount ? keptWork : <p className="hint">Hier liegt nichts mehr.</p>}
              <div className="row"><button autoFocus onClick={() => setShelfOpen(false)}>Schließen</button></div>
            </div>
          </Modal>}
          {demoOpen && <DemoDialog open={!preview && board ? board.name === 'Demo Motortreiber' ? DEMOS[0].name : board.name : ''} onOpen={d => void demo(d)} onClose={() => setDemoOpen(false)} />}
          {asked && <LeaveDialog name={asked.name} trouble={asked.trouble} closing={asked.way === 'fenster'} shelf={canSaveInPlace} say={asked.say} />}
          {newDlg && <NewProjectDialog make={emptyBoard} onCreate={b => void createProject(b)} onClose={() => setNewDlg(false)} />}
          {claudeOpen && <ClaudeDialog onClose={() => setClaudeOpen(false)} />}
          {updOpen && upd && updateApi && <UpdateDialog api={updateApi} s={upd} onClose={() => setUpdOpen(false)} />}
          {error && <div className="toast" role="alert" onClick={() => setError('')} title="Klicken zum Schließen"><Icon name="warn" />{error}</div>}
          {drag && <div className="dropping">Datei hier ablegen</div>}
          {board && !inLayout && (
            <div className="viewbar">
              <button onClick={() => viewer.current?.view('iso')}>3D</button>
              <button onClick={() => viewer.current?.view('top')}>Oben</button>
              <button onClick={() => viewer.current?.view('bottom')}>Unten</button>
              <button onClick={() => viewer.current?.view('front')}>Flach</button>
              <span className="sep" />
              <label className="check"><input type="checkbox" checked={showParts} onChange={e => setShowParts(e.target.checked)} />Bauteile</label>
              {tab === 'view' && netFocus && netIndexByName(board, netFocus) > 0 && <><span className="sep" /><button className="on" data-help="layout-nets" title="Hervorhebung aufheben" onClick={() => setNetFocus('')}>Netz {netFocus.replace(/^\//, '')} ✕</button></>}
              {tab !== 'view' && <><span className="sep" /><button onClick={shot} title="Bild speichern">Bild</button></>}
              {!preview && <><span className="sep" /><button disabled={!past.length} onClick={undo} title="Rückgängig (Strg+Z)" aria-label="Rückgängig">↶</button><button disabled={!future.length} onClick={redo} title="Wiederholen (Strg+Y)" aria-label="Wiederholen">↷</button></>}
            </div>
          )}
          {board && tab === 'view' && <ViewTools key={proj} viewer={viewer.current} board={peekView ?? board} viewRev={viewRev} pkgs={pkgs} selected={selected} onSelect={setSelected} onSave={(name, dataUrl) => saveFile(name, dataUrl, true)}
            models={modelSum && modelSum.total ? { ...standCount(modelSum), on: realModels, only: bareOnly, setOnly: setBareOnly } : null} />}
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
          {board && keyOn && <HeatKey result={result} currents={curShown ? curResults : []} heat={heatShown || !curShown} load={loadCase} name={flowBoard ? loadName(flowBoard) : undefined} setLoad={switchLoad} missing={missingPower}
            known={loadCase === 'typ' ? { typ: caseDone, voll: otherDone } : { typ: otherDone, voll: caseDone }} same={loadCase === 'voll' && !!other && JSON.stringify([other.powers, other.terms]) === JSON.stringify([powers, curTerms])}
            showAt={c => { setSpot({ at: c.maxJAt, n: Date.now() }); setTab('layout') }} />}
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
          <aside ref={asideRef} data-help={TAB_HELP[tab]}>
            {tab === 'view' && <ViewPanel key={proj} firmware={fwBox.alle.map(f => f.ref)} zurFirmware={zurFirmware} board={named ?? board} pkgs={pkgs} style={style} viewer={viewer.current ?? null} viewRev={viewRev} undo={undo} redo={redo} mark={setSelected} go={setTab} showSpot={at => setSpot({ at, n: Date.now() })} selected={selected} resolved={resolved} lib={lib} setLib={setLib} modelStatus={modelStatus} realModels={realModels} setRealModels={setRealModels} modelLib={modelLib} assignModel={assignModel} plan={plan} files={models.files} exportStep={exportStep} autoState={autoState} autoWaits={autoWaits} retryAuto={retryAuto} showPrinted={showPrinted} setShowPrinted={on => { remember('boardlab:druckteile', on ? '1' : '0'); setShowPrinted(on) }} onChange={editBoard} setSelected={r => { setSelected(r); if (r) viewer.current?.focus(r) }} />}
            {tab === 'case' && caseStudio.panel}
            {tab === 'flow' && <>
              <LevelBar level={level} setLevel={setLevel} />
              <FlowFold open={level === 'experte'}><FlowViewBar view={flowView} setView={setFlowView} mode={curMode} setMode={setCurMode} layer={curLayer} setLayer={setCurLayer} layers={board.copperLayers}
                anim={curFlow} setAnim={setCurFlow} joule={joule} setJoule={setJoule} hasCur={curResults.length > 0} /></FlowFold>
              <ThermalPanel key={proj} level={level} simple={(env, asks) => <PlugPanel board={board} level={level} onView={b => editBoard(b, { view: true })} onPick={r => setSelected(r)} setDuration={s => setSettings({ ...settings, duration: s })} env={env} asks={asks} ownPowers={Object.keys(powers)} />}
                board={board} pkgs={pkgs} powers={powers} setPowers={setPowers} auto={autoPower} settings={settings} setSettings={setSettings}
                result={result} progress={progress} run={() => startRun('zusammen')} cancel={cancelRun} coupled={joule && flowPlan.ready.length > 0}
                others={[
                  { text: 'Nur Ströme', title: `Ströme und Spannungsabfall allein, Kupfer überall ${curSettings.copperTemp} °C`, run: () => startRun('strom'), disabled: flowPlan.ready.length ? undefined : 'Erst an einem Netz Quelle und Last festlegen' },
                  { text: 'Nur Wärme', title: 'Wärme der Bauteile allein; vorhandene, nicht veraltete Ströme heizen mit', run: () => startRun('waerme'), disabled: Object.values(effPowers).some(p => p > 0) ? undefined : 'Keine Verlustleistung bekannt' }]}
                onView={b => editBoard(b, { view: true })}
                selected={selected} setSelected={r => { setSelected(r); if (r && !curShown) viewer.current?.focus(r) }}
                resolved={resolved} lib={lib} setLib={setLib} sinks={sinks} setSinks={setSinks} baseline={baseline} suggest={suggest} clearBaseline={() => setBaseline(null)}
                copperHeat={joule ? curResults.reduce((s, r) => s + r.power, 0) : 0} partLoads={partLoads} onChange={editBoard} asks={curAsks} dropped={!!staleRes.thermal}
                pins={<PinsSection board={board} pkgs={pkgs} own={curTerms} setOwn={setCurTerms} plan={flowPlan} volts={netVolts} sel={flowSel} setSel={setFlowSel} />}
                {...(() => {
                  const twice = runKind === 'zusammen' && !joule && flowPlan.ready.length > 0, both = runKind === 'zusammen' && joule, pct = (f: number) => `${Math.round(f * 100)} %`
                  return curProgress !== null ? { busy: twice ? curProgress * 0.5 : curProgress, busyText: `${both ? 'Strom und Wärme' : 'Ströme'} … ${pct(curProgress)}` }
                    : progress !== null ? { busy: twice ? 0.5 + progress * 0.5 : progress, busyText: `Wärme … ${pct(progress)}` } : { busy: null }
                })()}
                runDisabled={!canRun}
                runText={!canRun ? level === 'experte' ? 'Erst Quelle/Last oder Leistung festlegen' : 'Erst Versorgung und Last eintragen' : flowPlan.ready.length ? `Strom und Wärme berechnen (${flowPlan.ready.length} Netz${flowPlan.ready.length === 1 ? '' : 'e'})` : 'Wärme berechnen'}
                afterRun={<CurrentResults results={curResults} errors={curErrors} tracks={tracksFlow} sel={flowSel} setSel={setFlowSel} stale={!!curSig && curSig !== planSig} temp={curSettings.copperTemp} run={flowRes} heat={tracksHeat} least={flowBoard?.plugs ? new Set([...treeAmps(flowBoard)].filter(([, x]) => !x.complete).map(([n]) => n)) : undefined} />}
                kz={board.thermalMeasure?.calib && result?.model === 'lagen' ? { value: board.thermalMeasure.calib.kz, calibrated: board.thermalMeasure.calib.n } : undefined}
                measure={<ThermalMeasurePanel board={board} result={result} simAmbient={settings.ambient} onChange={b => editBoard(b, { view: true })} calibrate={calibrateThermal} selected={selected} />} />
            </>}
            {tab === 'measure' && <Workbench key={proj} board={board} onJudged={onJudged} lib={lib} ambient={settings.ambient} onChange={preview ? undefined : editBoard} undo={preview ? undefined : undo} redo={preview ? undefined : redo} showPart={r => { setSelected(r); viewer.current?.focus(r) }}
              switches={{ closed: simCfg.closed, toggle: toggleSwitch }} gehe={gehe}
              onSources={(own, gone) => setSimCfg(c => { const ext = { ...c.ext }; for (const n of gone) delete ext[n]; for (const [n, value] of Object.entries(own)) ext[n] = { role: 'source', value }; return { ...c, ext } })}
              goCopper={() => { setFlowView('strom'); setTab('flow') }} goHeat={() => { setFlowView('waerme'); setTab('flow') }}
              exact={result && !staleRes.thermal ? result.parts.map(p => ({ ref: p.ref, t: p.steadyJunction })) : undefined}
              applyPowers={w => { setPowers(p => ({ ...p, ...Object.fromEntries(Object.entries(w).filter(([, v]) => v >= 0.001).map(([k, v]) => [k, Math.round(v * 1000) / 1000])) })); setFlowView('waerme'); setTab('flow') }}
              firmware={<MeasurePanel board={board} built={circuit.b} buildError={circuit.err} data={simData} live={simLive} running={simRunning} runSnap={runSnap} stopSnap={stopSnap} toggleLive={toggleLive}
              windowMs={windowMs} setWindowMs={setWindowMs} cfg={simCfg} setCfg={setSimCfg} probes={probes} setProbes={setProbes} red={red} black={black} setRed={setRed} setBlack={setBlack}
              selected={selected} toggleSwitch={toggleSwitch} power={simPower} applyPowers={applyPowers} findings={simFindings} simTime={simData ? simData.t[simData.t.length - 1] : 0} failed={simFailed}
              fwBox={fwBox} serial={serial} fwError={fwError}
              showPart={r => { setSelected(r); viewer.current?.focus(r) }} />}
              more={[
                { id: 'checks', label: `Prüfungen${board.checks?.length ? ` (${board.checks.length})` : ''}`, help: 'expect', node: <ExpectPanel board={board} pkgs={pkgs} lib={lib} cfg={simCfg} powers={effPowers} thermal={result} ambient={settings.ambient}
              run={{ results: chkRun?.results ?? [], busy: chkBusy, stale: chkStale, error: chkRun?.error, ms: chkRun?.ms, runNow: startChecks }}
              onChange={b => editBoard(b, { view: true })} showSpot={r => { setSelected(r); viewer.current?.focus(r) }} quickNets={quickNets} /> },
                { id: 'bringup', label: 'Inbetriebnahme', node: <BringupPanel board={board} pkgs={pkgs} lib={lib} cfg={simCfg} powers={powers} thermal={result} ambient={settings.ambient}
              onChange={b => editBoard(b, { view: true })} showSpot={s => { setSelected(s.ref); viewer.current?.focus(s.ref) }} /> },
                { id: 'datasheets', label: `Datenblätter${board.datasheets ? ` (${Object.keys(board.datasheets).length})` : ''}`, help: 'datasheets', node: <DatasheetPanel board={board} showPart={r => { setSelected(r); setTab('view'); viewer.current?.focus(r) }} onChange={b => editBoard(b, { view: true })} /> }
              ]} />}
            {tab === 'emc' && <EmcPanel board={board} result={emc} run={runEmc} selNet={emcNet} setSelNet={setEmcNet} selLoop={emcLoop} setSelLoop={setEmcLoop} />}
            {tab === 'checks' && <ChecksPanel ai={aiTo} onConnect={() => setClaudeOpen(true)} source={source.src ? source : undefined} onFix={b => editBoard(b)} board={board} result={result} pkgs={pkgs} lib={lib} powers={effPowers} extra={emc?.findings ?? NO_FINDINGS} onChange={b => editBoard(b, { view: true })} stale={staleRes} verdict={verdict} flow={electrics.data} marks={marks} setMarks={setMarks} counts={counts} electrics={electrics} netFocus={netFocus} setNetFocus={setNetFocus} onVolts={b => editBoard(b)} goFlow={() => setTab('flow')} onAt={setChecksAt} onShow={f => { setFromCheck(true); if ((f as { sch?: boolean }).sch) { setTab('schematic'); if (f.refs?.[0]) setProbe(f.refs[0]); return } setSpot({ ...(f.at ? { at: f.at } : {}), ...(f.refs?.[0] ? { ref: f.refs[0] } : {}), n: Date.now() }); setTab('layout') }} />}
            {tab === 'checks' && <MatePanel board={board} onChange={b => editBoard(b, { view: true })} />}
            {tab === 'bom' && !preview && <ApprovalReminder states={approvals} open={() => setCard('ap')} />}
            {tab === 'bom' && !preview && <div><VerdictHead run={verdict} />{verdict.data && board && <AiReviewCard check={verdict.data.ai} name={board.name} ai={aiTo} onConnect={() => setClaudeOpen(true)} busy={verdict.busy} />}{verdict.data && verdict.data.verdict !== 'bestellfertig' && <button className="link" onClick={() => { openChecksTab('urteil'); setTab('checks') }}>Offene Punkte ansehen</button>}<FixBriefCard run={verdict} name={board.name} easy={!!source.src?.easy} ai={aiTo} /></div>}
            {tab === 'bom' && <BomPanel release={{ run: verdict, facts: orderFacts }} onFacts={setOrderFacts} key={proj} board={board} go={setTab} onChange={editBoard} caseBom={caseStudio.bom} simChecks={orderChecks} current={orderCur} step={() => stepModels(true)} />}
          </aside>
        )}
      </main>
      </div>
      </div>
      {/* Zwei Geschwister mit gleichem key hält React nach dem Wechsel für dasselbe: Ein Editor bliebe mit dem alten Projekt stehen */}
      {(tab === 'layout' || split && tab === 'schematic') && board && <LayoutEditor split={split} side={tab !== 'layout'} onSplit={toggleSplit} onWork={() => setTab('layout')} key={`pcb|${board.name}|${proj}`} dirty={dirty} raw={claudeRaw} board={peek ?? board} onChange={editShown} undo={undo} redo={redo} canUndo={past.length > 0} canRedo={future.length > 0} onSave={saveNow} onSaveAs={preview ? undefined : saveAsNow} savePath={preview ? null : filePath}
        placing={tab === 'layout' ? placing : null} onPlaced={() => setPlacing(null)} openLibrary={() => setLibOpen(true)} probe={probe} onProbe={setProbe} spot={spot} viaFlows={viaFlows} goSchematic={() => setTab('schematic')} follow={!!claude.at || !!peek} marks={marks === 'kritik' ? verdict.data?.items : marks ? verdict.data?.opinion?.points.flatMap(p => p.spots.slice(0, 1).map(s => ({ nr: p.nr, kind: p.level === 'wichtig' ? 'sperre' : 'layout', at: s.at }))) : undefined} onMarksOff={() => setMarks('')} diff={source.picture ? source.diff : null} onDiffOff={() => source.setPicture(false)}
        netFocus={netFocus} onNetFocus={setNetFocus} goView={() => setTab('view')} onNotice={setError}
        openCalc={(t, p) => { setLibOpen(false); setCalcPreset(p ?? null); setCalc(t) }} />}
      {(tab === 'schematic' || split && tab === 'layout') && board && <SchematicEditor split={split} side={tab !== 'schematic'} onSplit={toggleSplit} onWork={() => setTab('schematic')} key={`sch|${board.name}|${proj}`} netFocus={netFocus} onNetFocus={setNetFocus} follow={!!claude.at || !!peek} board={peek ?? board} onChange={editShown} undo={undo} redo={redo} canUndo={past.length > 0} canRedo={future.length > 0} onSave={saveNow} onSaveAs={preview ? undefined : saveAsNow} savePath={preview ? null : filePath}
        placing={tab === 'schematic' ? placingSym : null} onPlaced={() => setPlacingSym(null)} openLibrary={() => { setFpFor(null); setLibOpen(true) }} pickFootprint={ref => { setFpFor(ref); setLibOpen(true) }} goLayout={() => setTab('layout')} probe={probe} onProbe={setProbe} />}
      {libOpen && <LibraryBrowser onClose={() => { setLibOpen(false); setFpFor(null) }} onPreview={showLibPart} onPlace={board && !preview ? lf => { setPlacing(lf); setLibOpen(false); setTab('layout') } : undefined}
        onPlaceSymbol={board && !preview ? p => { setPlacingSym(p); setLibOpen(false); setTab('schematic') } : undefined}
        pickFor={fpFor ?? undefined} onPickFootprint={id => {
          const s = board?.schematic
          if (board && s && fpFor) editBoard({ ...board, schematic: { ...s, symbols: s.symbols.map(y => y.ref === fpFor ? { ...y, footprint: id } : y) } })
          setLibOpen(false); setFpFor(null)
        }} />}
      {sysOpen && <SystemView open={preview ? null : named ?? board} openPath={preview ? null : filePath} lib={modelLib} parts={lib} onClose={() => setSysOpen(false)} />}
      {calc && <CalcPanel board={preview ? null : board} onChange={editBoard} undo={undo} canUndo={past.length > 0} tab={calc} setTab={setCalc} preset={calcPreset} onClose={() => { setCalc(null); setCalcPreset(null) }} />}
      {palette && <CommandPalette onClose={() => setPalette(false)} onHelp={id => setHelp(id)} onAsk={chatApi ? askAssistant : undefined} commands={[
        ...STEPS.flatMap(g => g.items.map(([k, l, d]): Command => ({ id: 'tab:' + k, label: l, group: 'Schritt', hint: d + ' ' + g.group + (TAB_WORDS[k] ? ' ' + TAB_WORDS[k] : ''), run: () => setTab(k) }))),
        { id: 'open', label: 'Öffnen …', group: 'Datei', hint: 'KiCad Altium EAGLE Fusion EasyEDA PADS P-CAD Zip laden importieren', run: () => void open() },
        ...(easyApi ? [{ id: 'easyeda', label: 'EasyEDA-Projekt prüfen …', group: 'Datei', hint: 'easyeda pro eprj3 verbinden wechsel', run: () => void easyApi!.pick().then(f => { if (f) void openEasy(f) }, e => setError(ipcMessage(e))) }] : []),
        { id: 'easyhelp', label: 'So arbeiten EasyEDA und BoardLab zusammen', group: 'Hilfe', hint: 'easyeda wechsel anleitung f1 claude antigravity mcp', run: () => setHelp('easyeda') },
        { id: 'new', label: 'Neuer Entwurf', group: 'Datei', hint: 'neu leer projekt', run: newProject },
        { id: 'demo', label: 'Beispielplatinen …', group: 'Datei', hint: 'demo muster auswahl wechseln', run: () => setDemoOpen(true) },
        ...DEMOS.map((d): Command => ({ id: 'demo:' + d.id, label: `Beispiel öffnen: ${d.name}`, group: 'Datei', hint: `demo ${d.what} ${d.words}`, run: () => void demo(d) })),
        ...(board ? [{ id: 'save', label: 'Projekt speichern', group: 'Datei', keys: 'Strg+S', hint: 'sichern boardlab' + (filePath ? ' ' + filePath : ''), run: () => void saveBoard() },
          { id: 'saveas', label: 'Projekt speichern unter …', group: 'Datei', keys: 'Strg+Umschalt+S', hint: 'sichern boardlab neue datei kopie', run: () => void saveBoard(true) }] : []),
        ...(board && !preview ? [{ id: 'close', label: 'Projekt schließen', group: 'Datei', hint: 'startseite zurück', run: () => void closeProject() }] : []),
        ...(keptCount ? [{ id: 'shelf', label: `Ablage: ${keptCount === 1 ? 'ein aufgehobener Stand' : `${keptCount} aufgehobene Stände`}`, group: 'Datei', hint: 'beiseitegelegt nicht gespeichert wiederherstellen sicherung zurückholen', run: () => setShelfOpen(true) }] : []),
        ...earlier.map((x): Command => ({ id: 'earlier:' + x.id, label: `Ersetzte Fassung öffnen: ${x.name}, bis ${new Date(x.time).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}`, group: 'Datei', hint: 'sicherung alte fassung claude gespeichert ' + x.file, run: () => void openEarlier(x) })),
        ...(board ? VIEW_CMDS.map(([id, tool, label, hint]): Command => ({ id: 'view:' + id, label, group: '3D-Ansicht', hint, run: () => viewTool(tool) })) : []),
        ...(past.length ? [{ id: 'undo', label: 'Rückgängig', group: 'Bearbeiten', keys: 'Strg+Z', hint: 'zurück undo', run: undo }] : []),
        ...(future.length ? [{ id: 'redo', label: 'Wiederherstellen', group: 'Bearbeiten', keys: 'Strg+Y', hint: 'redo vor', run: redo }] : []),
        ...(barOn ? [
          { id: 'electric', label: 'Elektrik: Ströme, Abfall und Erwärmung je Netz', group: 'Prüfen', keys: ELECTRIC_KEY, hint: 'netz strom spannungsabfall impedanz differenzpaar übersicht', run: () => goChecks('elektrik') },
          ...MARKS.map((m): Command => ({ id: 'mark:' + m.id, label: `Prüfung ${m.label}: Befunde zeigen`, group: 'Prüfen', keys: m.key, hint: m.about, run: () => goChecks('befunde', m.id) })),
          { id: 'approvals', label: 'Freigaben zeigen', group: 'Prüfen', keys: APPROVAL_KEY, hint: 'freigeben genehmigen stand vorgabe schaltplan platzierung leiterbahnen fertigung', run: () => setCard('ap') },
          ...(keyOn ? [{ id: 'loadcase', label: `Lastfall wechseln: ${LOAD_LABEL[loadCase === 'typ' ? 'voll' : 'typ']}`, group: 'Prüfen', hint: 'typische last volllast wärme strom', run: () => switchLoad(loadCase === 'typ' ? 'voll' : 'typ') }] : [])
        ] : []),
        { id: 'lib', label: 'Bibliothek', group: 'Werkzeug', hint: 'bauteile symbole footprints suchen', run: () => setLibOpen(true) },
        { id: 'system', label: 'Mehrere Platinen (Verbund)', group: 'Werkzeug', hint: 'system stapel zusammenstecken stecker buchse baugruppe gerät boardsys', run: () => setSysOpen(true) },
        { id: 'calc', label: 'Rechner', group: 'Werkzeug', hint: 'leiterbahnbreite via impedanz abstand e-reihe spannungsteiler', run: () => { setLibOpen(false); setCalcPreset(null); setCalc(lastCalcTab()) } },
        { id: 'offline', label: off ? 'Online-Abfragen einschalten' : 'Online-Abfragen ausschalten', group: 'Werkzeug', hint: 'offline internet netz datenschutz lcsc jlcpcb easyeda preise updates sperren', run: () => void switchOff(!off) },
        { id: 'claude', label: 'KI verbinden (MCP) …', group: 'Assistent', hint: 'verbinden chatgpt openai codex claude desktop code antigravity google gemini cli copilot vs code cursor lm studio mcp adresse http anbinden einrichten werkzeuge ki erweiterung mcpb', run: () => setClaudeOpen(true) },
        ...(chatApi ? [{ id: 'chat', label: 'Assistent groß öffnen', group: 'Assistent', hint: 'chat ki claude lokal', run: () => setChatBig(true) }] : []),
        { id: 'rail', label: narrowPref ? 'Schrittleiste breit zeigen' : 'Schrittleiste schmal machen', group: 'Ansicht', hint: 'leiste platz', run: () => { setNarrow(!narrowPref); remember('boardlab:rail', narrowPref ? 'wide' : 'narrow') } },
        ...(board ? [{ id: 'aside', label: asideOpen ? 'Rechte Seitenleiste ausblenden' : 'Rechte Seitenleiste einblenden', group: 'Ansicht', keys: 'Strg+B', hint: 'panel leiste platz einklappen', run: toggleAside }] : []),
        ...(board ? [{ id: 'split', label: split ? 'Geteilte Ansicht schließen' : 'Schaltplan und Layout nebeneinander', group: 'Ansicht', hint: 'geteilt split nebeneinander', run: () => { if (!split && tab !== 'layout' && tab !== 'schematic') setTab('layout'); toggleSplit() } }] : []),
        ...MODES.map((m): Command => ({ id: 'mode:' + m.id, label: `Arbeitsmodus: ${m.label}`, group: 'Ansicht', hint: 'modus perspektive schritte ausblenden ' + m.about, run: () => setMode(m.id) })),
        { id: 'theme-system', label: 'Design: dem System folgen', group: 'Ansicht', hint: 'hell dunkel farbe theme modus automatisch', run: () => { themeCtl.set('system'); notify('Design: System (folgt dem Betriebssystem)', 'info') } },
        { id: 'theme-light', label: 'Design: Hell', group: 'Ansicht', hint: 'hell dunkel farbe theme modus tag', run: () => { themeCtl.set('light'); notify('Design: Hell', 'info') } },
        { id: 'theme-dark', label: 'Design: Dunkel', group: 'Ansicht', hint: 'hell dunkel farbe theme modus nacht', run: () => { themeCtl.set('dark'); notify('Design: Dunkel', 'info') } },
        { id: 'help', label: 'Hilfe zu dieser Stelle', group: 'Hilfe', keys: 'F1', hint: 'anleitung', run: () => setHelp(contextTopic(tab, !!board, libOpen)) },
        // zuletzt: Netze und Bauteile der Platine, damit die leere Suche bei den Befehlen bleibt
        ...(board && !preview ? [
          ...[...new Set([...board.nets.slice(1), ...(board.schematic ? buildNetlist(board.schematic).nets.filter(n => n.pins.length > 1).map(n => n.name) : [])])].filter(Boolean).map((n): Command => ({ id: 'net:' + n, label: n.replace(/^\//, ''), group: 'Netz', run: () => { if (tab !== 'schematic' && tab !== 'view') setTab('layout'); setNetFocus(n) } })),
          ...[...new Set([...board.footprints.map(f => f.ref), ...(board.schematic?.symbols.map(x => x.ref) ?? [])])].filter(Boolean).map((r): Command => ({ id: 'part:' + r, label: r, group: 'Bauteil', hint: board.footprints.find(f => f.ref === r)?.value, run: () => {
            if (tab === 'schematic') setProbe(r)
            else if (tab === 'view') { setSelected(null); requestAnimationFrame(() => setSelected(r)) }
            else { setSpot({ ref: r, n: Date.now() }); setTab('layout') }
          } }))] : [])
      ]} />}
      {loading && <LoadingBox {...loading} stop={loading.step === 'lesen' ? stopLoading : undefined} />}
      {/* Fremde Sperre: gut sichtbar über allen Ansichten, blockiert aber nichts */}
      {board && !preview && lock && !lockHidden && <div className="advice" role="alert" data-help="open" style={{ position: 'fixed', left: '50%', bottom: 18, transform: 'translateX(-50%)', zIndex: 40, width: 'min(680px, 80vw)', margin: 0, background: 'var(--panel)', borderColor: 'var(--warn-line)', boxShadow: 'var(--sh-3)' }}>
        <b>Projekt ist schon anderswo geöffnet</b>
        <div>{lockText(lock)}</div>
        <div className="row" style={{ marginTop: 8 }}><button onClick={() => void saveBoard(true)} title="Eigenen Stand als neue Datei speichern (Strg+Umschalt+S)">Speichern unter …</button><button onClick={() => setLockHidden(true)}>Ausblenden</button></div>
      </div>}
      {/* Bleibende Meldungen liegen über der Zeichenfläche: Rechts oben verdeckten sie Reiter und Felder der Seitenleiste, bis man sie schließt */}
      <SheetHost board={preview ? null : board} />
      {(oldAt >= 0 || found.length > 0 || unsafe) && <div className="toasts stays" role="status" aria-live="polite">
        {unsafe && <div className="toast2 info stay"><Icon name="info" /><span>Die automatische Sicherung geht gerade nicht: BoardLab kann seinen Ordner dafür nicht beschreiben. Nach einem Absturz wäre deine Arbeit weg. Bitte mit Strg+S speichern.</span></div>}
        {found.length > 0 && <div className="toast2 info stay"><Icon name="info" /><span>Nicht gespeicherte Arbeit von vorher: {[...new Set(found)].map(n => `„${n}“`).join(', ')}. Sie liegt in der Ablage.</span><button onClick={() => { setFound([]); setShelfOpen(true) }}>Ablage öffnen</button><button className="ghost" aria-label="Meldung schließen" title="Meldung schließen" onClick={() => setFound([])}>×</button></div>}
        {oldAt >= 0 && <div className="toast2 info stay"><Icon name="info" /><span>{say('{KI}')} hat „{swapped!.old.name}“ durch „{swapped!.next}“ ersetzt.</span><button onClick={bringBack}>Zurückholen</button><button className="ghost" aria-label="Meldung schließen" title="Meldung schließen" onClick={() => setSwapped(null)}>×</button></div>}
      </div>}
      {notes.length > 0 && <div className="toasts" role="status" aria-live="polite">{notes.map(n => <div key={n.id} className={'toast2 ' + n.kind} onClick={() => setNotes(l => l.filter(x => x.id !== n.id))}><Icon name={n.kind === 'ok' ? 'check' : 'info'} />{n.text}</div>)}</div>}
      {help !== null && <HelpView topic={help} onTopic={setHelp} onClose={() => setHelp(null)} startTour={startTour} />}
      {tour && tourById(tour) && <TourOverlay key={tour} tour={tourById(tour)!} onEnd={endTour} onTab={k => { if (board) setTab(k) }} />}
    </div>
  )
}

export { fmt, MASKS }
export type { MaskColor }
