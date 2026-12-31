// Dateizugriff: in Electron über den Hauptprozess, im Browser über Datei-Dialog/Download.
import type { UpdateSettings, UpdateStatus } from '../../update/types'
import type { LiveMeta, LiveOrder } from '../../net/liveView'
import type { PeekFrame } from './claudePeek'
import type { DeskPut } from '../../net/gemeinsam'
import { loadProject, saveProject } from '../../core/edit/project'
import type { Board } from '../../core/model'
import type { Suggestion } from '../../core/design/suggest'
import { docTracker } from '../../assistant/entwurf'
import { BOARD_EXTENSIONS } from '@core/importBoard'
import { chooseBoard } from './boardChoice'
import { ImportStopped, warmImport } from './importJob'
import { droppedBoard } from './modelLoad'
import { errText } from './asyncGuard'
/** Automatische Sicherung: der letzte ungespeicherte Stand eines Projekts */
export interface Backup { name: string; time: number; text: string }
/** Beiseitegelegtes Projekt in der Ablage (nur Desktop, src/main/backupStore.ts) */
export interface ShelfItem { id: string; name: string; time: number; claude: boolean; /** Datei beschädigt, nichts zurückzuholen; name dann vielleicht '' */ bad?: true; /** der Nutzer hat es ohne Speichern verlassen */ left?: true }
/** Fassung einer Projektdatei, über die Claude oder der Nutzer gespeichert hat (nur Desktop) */
export interface BeforeItem { id: string; name: string; time: number; file: string }
/** Sperrdatei eines Projekts, das schon jemand anderes geöffnet hat (siehe src/main/lock.ts) */
export interface ProjectLock { host: string; user: string; pid: number; since: number; opened?: number }
/** Geöffnete Datei; path nur in der Desktop-Anwendung */
/** project, rules: Inhalt der KiCad-Projektdatei und der eigenen Regeln neben der Platine; board: welche Platine, wenn die Datei mehrere enthält */
export interface OpenedFile { name: string; path?: string; bytes: Uint8Array; project?: string; rules?: string; schematic?: string; board?: string; /** Fassung, die gelesen wurde (src/easyeda/stand.ts) */ stamp?: string }
export type SaveResult = boolean | { copy: true } | { reload: OpenedFile }
/** EasyEDA Pro auf diesem Rechner (src/main/quelle.ts) */
export interface EasyProject { name: string; path: string }
export interface EasyStatus { installed: boolean; open: EasyProject[]; recent: EasyProject[]; error?: string }
/** Antwort nach „In EasyEDA zeigen": was dort gerade auf der Platine liegt, auch Ungespeichertes. Teile: Bezeichner */
export interface EasyShown { how: string; parts: string[]; tracks: number; vias: number }
/** Arduino-Umgebung auf diesem Rechner; grund: warum sie für den Controller nicht geht */
export interface ArduinoStand { version: string; kern: string; grund: string }
export interface ArduinoApi {
  stand(chip?: string): Promise<ArduinoStand | null>
  uebersetze(a: { src: string; chip: string; takt: number }): Promise<{ ok: boolean; hex?: Uint8Array; fehler: string[]; warnungen: string[]; womit: string }>
  abbrechen(): Promise<void>
}
interface Api {
  arduino?: ArduinoApi
  openBoard(): Promise<OpenedFile | null>
  /** Pfad der geschriebenen Datei, false = abgebrochen */
  saveFile(name: string, content: string, isDataUrl?: boolean): Promise<string | false>
  savePdf?(name: string, html: string): Promise<boolean>
  saveKicad?(name: string, pcb: string, project: string): Promise<{ name: string; project: boolean } | null>
  readDropped?(path: string): Promise<OpenedFile | null>
  project?: {
    attach(path: string | null, back?: unknown, opened?: boolean): Promise<ProjectLock | null>
    stamp?(path: string): Promise<unknown>
    /** Hat ein anderes Programm die Datei geändert, fragt der Hauptprozess: copy = als Kopie speichern, reload = Stand der Datei zeigen */
    save(path: string, content: string): Promise<SaveResult>
    onAsks?(cb: (on: boolean) => void): () => void
    again?(path: string): Promise<OpenedFile | null>
    saveAs(name: string, content: string): Promise<{ path: string; lock: ProjectLock | null } | null>
  }
  initialBoard?(): Promise<OpenedFile | null>
  pickBoard?(): Promise<OpenedFile | null>
  system?: { open(): Promise<{ path: string; text: string } | null>; save(path: string | null, name: string, text: string, near?: string): Promise<{ path: string } | { changed: true } | null>; allow(path: string): Promise<boolean>; times(paths: string[]): Promise<(number | null)[]> }
  easy?: { status(): Promise<EasyStatus>; open(path: string): Promise<OpenedFile | null>; pick(): Promise<OpenedFile | null>; front(path: string): Promise<boolean>; show(path: string, at: { x: number; y: number; r?: number; board?: string }): Promise<EasyShown | null> }
  source?: { stamp(path: string): Promise<string | null>; read(path: string): Promise<{ file: OpenedFile; stamp: string } | null>; rounds(path: string, value?: unknown): Promise<unknown> }
  readBoard?(path: string): Promise<OpenedFile | null>
  openDatasheet?(code: string): Promise<string>
  libraryInfo?(): Promise<LibraryInfo>
  onLibraryChange?(cb: () => void): () => void
  chooseLibrary?(): Promise<LibraryInfo | null>
  backup?: { write(name: string, text: string, slot?: BackupSlot): Promise<void>; read(slot?: BackupSlot): Promise<Backup | null>; clear(slot?: BackupSlot): Promise<void>
    shelf?(): Promise<ShelfItem[]>; shelve?(name: string, text: string, claude: boolean, left?: boolean): Promise<string[]>; onChange?(cb: () => void): () => void; befores?(): Promise<BeforeItem[]>; fromBefore?(id: string): Promise<Backup | null>; dropBefore?(id: string): Promise<void>; dropSame?(text: string): Promise<void>; putAside?(): Promise<void>; fromShelf?(id: string): Promise<Backup | null>; dropShelf?(id: string): Promise<void> }
  window?: { onClose(cb: () => Promise<boolean>): () => void; onSecure(cb: () => void): () => void }
  chat?: ChatApi
  view?: ViewApi
  live?: { onRequest(cb: (req: LiveRequest | OwnRequest) => void): () => void; reply(id: number, payload: unknown): void }
  update?: UpdateApi
}
/** Update von GitHub (nur in der Desktop-Anwendung) */
export interface UpdateApi {
  status(): Promise<UpdateStatus>
  check(): Promise<UpdateStatus>
  start(when: 'now' | 'quit'): Promise<UpdateStatus>
  cancel(): Promise<UpdateStatus>
  skip(version: string): Promise<UpdateStatus>
  unskip(): Promise<UpdateStatus>
  install(): Promise<UpdateStatus>
  later(): Promise<UpdateStatus>
  seen(): Promise<UpdateStatus>
  runInstaller(): Promise<string>
  settings(): Promise<UpdateSettings>
  setSettings(p: { auto?: boolean; prerelease?: boolean; token?: string | null }): Promise<{ settings: UpdateSettings; error?: string }>
  onChange(cb: (s: UpdateStatus) => void): () => void
  onFlush(cb: () => Promise<'saved' | 'clean' | 'failed'>): () => void
}
/** Stand von Claude Code auf diesem Rechner */
export interface LocalModelInfo { server: string; name: string; label: string; size?: number; params?: string; tools?: boolean }
/** Lokaler Modellserver (Ollama, LM Studio, llama.cpp, Jan …), der gerade antwortet */
export interface LocalServerInfo { id: string; name: string; base: string; models: LocalModelInfo[] }
export interface ChatStatus { found: boolean; path?: string; loggedIn?: boolean; subscription?: boolean; method?: string; plan?: string; error?: string; local?: LocalServerInfo[] }
export type ChatEvent =
  | { type: 'start'; session: string; model: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; ok: boolean; text: string }
  | { type: 'done'; ok: boolean; text: string; session?: string; turns?: number; seconds?: number }
  | { type: 'error'; text: string; login?: boolean }
  | { type: 'ask'; id: string; question: string; options: string[] }
/** Rechner und Empfehlung für die lokale KI (aus src/assistant/hardware.ts) */
export interface LocalInfo {
  hw: { os: string; cpu: string; cores: number; ramGB: number; gpus: { name: string; vramGB: number; integrated: boolean }[]; unified: boolean; diskFreeGB?: number }
  line: string
  recs: { model: string; title: string; sizeGB: number; why: string; fit: 'gpu' | 'mixed' | 'cpu' | 'no'; speed: string; recommended: boolean; note?: string }[]
  ollama: { installed: boolean; running: boolean; version?: string; models: string[]; canInstall: boolean }
}
export interface SetupProgress { step: 'check' | 'download' | 'verify' | 'install' | 'start' | 'pull' | 'test' | 'done' | 'error'; text: string; pct?: number; detail?: string }
/** Einlernen eines lokalen Modells (siehe src/assistant/tune.ts); key = "server:modell" */
export interface TuneSettings { think: boolean; temperature: number; profile: 'voll' | 'kompakt'; examples: boolean }
export interface TuneTask { id: string; title: string; ok: boolean; why?: string; seconds: number; calls: string[] }
export interface TuneVariant { label: string; settings: TuneSettings; ok: number; total: number; seconds: number; tasks: TuneTask[] }
export interface Tuning { model: string; settings: TuneSettings; examples: string[]; ok: number; total: number; seconds: number; baseline: { ok: number; seconds: number }; at: string; hardware?: string }
export interface TuneProgress {
  key: string; model: string; state: 'läuft' | 'fertig' | 'abgebrochen' | 'fehler'
  variant: number; variants: number; variantLabel: string; task: number; tasks: number; taskTitle: string
  done: number; total: number; elapsed: number; eta: number | null
  best?: { label: string; ok: number; total: number; seconds: number }
  results: TuneVariant[]; message?: string; tuning?: Tuning
}
/** Wissensbasis (siehe src/assistant/knowledge.ts, learn.ts) */
export type LearnMode = 'kurz' | 'gruendlich' | 'dauer'
export interface LearnItem { q: string; doc: string; ok: boolean; learned?: boolean; why?: string; seconds: number }
export interface LearnState { model: string; k: number; ok: number; total: number; first: { ok: number; total: number }; rounds: number; seconds: number; pack: string; at: string; weak: string[] }
export interface LearnProgress {
  key: string; model: string; mode: LearnMode; state: 'läuft' | 'fertig' | 'abgebrochen' | 'fehler'; phase: string; round: number
  done: number; total: number; elapsed: number; eta: number | null; first: { ok: number; total: number }; ok: number; learnedNow: number; anchors: number
  recent: LearnItem[]; message?: string; result?: LearnState
}
export interface WissenStats { grund: { docs: number; chunks: number }; hilfe: { docs: number; chunks: number }; eigen: { docs: number; chunks: number }; korrektur: { docs: number; chunks: number }; chunks: number; vectors: number; anchors: number; embedModel: string | null }
export interface WissenState {
  stats: WissenStats; embedAvailable: boolean | null; embedModel: string
  own: { id: string; title: string; source: 'eigen' | 'korrektur'; at: string; chunks: number }[]
  pack: { version: string; docs: number; quiz: number }
  learned: Record<string, LearnState & { outdated: boolean; fresh: number }>
  running: LearnProgress | null; last: LearnProgress | null
}
export interface WissenHit { title: string; source: string; text: string; score: number }
/** Autonomer Entwurf (siehe src/assistant/entwurf.ts) */
export type EntwurfPhaseState = 'offen' | 'läuft' | 'fertig' | 'fehler' | 'übersprungen'
export interface EntwurfScore { score: number; grade: string; gates: { ok: boolean; title: string; detail: string }[]; parts: { part: string; points: number; max: number; detail: string }[]; hints: string[]; facts: Record<string, number> }
export interface EntwurfProgress {
  state: 'läuft' | 'fertig' | 'abgebrochen' | 'fehler'
  phases: { id: string; title: string; state: EntwurfPhaseState; detail?: string }[]
  log: { kind: 'info' | 'entscheidung' | 'frage' | 'antwort' | 'warnung'; text: string }[]
  plan?: { blocks: { id: string; title: string; why: string }[]; gpio: { signal: string; pin: string; why: string }[]; decisions: string[]; board: { w: number; h: number; layers: number }; warnings: string[]; supply?: string[] }
  score?: EntwurfScore
  rounds: { n: number; what: string; score: number; open: number; kept: boolean }[]
  assessment?: string; folder?: string; message?: string; seconds: number
  text?: string; suggest?: { list: Suggestion[]; picked: string[]; ideas: string[] }; revisable?: boolean; approved?: boolean
  /** Auftragserfüllung: was vom Wunsch umgesetzt ist (die Punkte bewerten nur das Layout); dropped = bewusst weggelassene Punkte */
  coverage?: { done: string[]; open: string[]; covered: number; total: number; complete: boolean; text: string }; dropped?: string[]
}
/** Auswahl beim Mitdenken: Ergänzungen mit Begründung und Mehrkosten (Antwort als JSON {pick, other}) */
export interface EntwurfChoose { items: Suggestion[]; ideas: string[]; qty: number }
export interface EntwurfAsk { id: string; question: string; options: string[]; choose?: EntwurfChoose
  /** Vorschlag, Grund der Frage und Folge je Antwort; bei der Freigabe des Plans Annahmen, Warnungen und Fehlendes */
  suggest?: string; why?: string; effects?: string[]; plan?: { assumptions: string[]; warnings: string[]; open: string[] } }
export interface ChatApi {
  entwurfStart(text: string, choice: string, folder?: string): Promise<{ ok: boolean; error?: string }>
  entwurfAnswer(id: string, text: string): Promise<void>
  entwurfStop(): Promise<void>
  entwurfNote?(text: string): Promise<boolean>
  /** Nachtrag nach dem Ende: Änderung in den fertigen Entwurf einarbeiten */
  entwurfRevise?(note: string, choice: string): Promise<{ ok: boolean; error?: string }>
  entwurfOpen?(): Promise<string>
  /** revisable: es gibt einen fertigen Entwurf, und sein Projekt ist noch offen (sonst entwirft ein Nachtrag neu) */
  entwurfState(): Promise<{ running: boolean; last: EntwurfProgress | null; ask: EntwurfAsk | null; revisable?: boolean } | null>
  onEntwurfProgress(cb: (p: EntwurfProgress) => void): () => void
  onEntwurfAsk(cb: (a: EntwurfAsk) => void): () => void
  wissenState(): Promise<WissenState>
  wissenLearn(choice: string, mode: LearnMode): Promise<{ ok: boolean; error?: string }>
  wissenStop(): Promise<void>
  wissenAdd(title: string, text: string): Promise<{ ok: boolean; id?: string; chunks?: number; error?: string }>
  wissenCorrect(question: string, answer: string, correction: string): Promise<{ ok: boolean; error?: string }>
  wissenRemove(id: string): Promise<void>
  wissenSearch(q: string): Promise<WissenHit[]>
  wissenForget(model: string): Promise<void>
  wissenPullEmbed(): Promise<{ ok: boolean; error?: string }>
  onWissenProgress(cb: (p: LearnProgress) => void): () => void
  onWissenPull(cb: (p: SetupProgress) => void): () => void
  localInfo(): Promise<LocalInfo>
  localSetup(model: string): Promise<{ ok: boolean; error?: string; tokensPerSec?: number }>
  localCancel(): Promise<void>
  onLocalProgress(cb: (p: SetupProgress) => void): () => void
  tune(choice: string): Promise<{ ok: boolean; error?: string }>
  tuneStop(): Promise<void>
  tuneState(): Promise<{ running: TuneProgress | null; last: TuneProgress | null; saved: Record<string, Tuning> }>
  tuneForget(key: string): Promise<void>
  onTuneProgress(cb: (p: TuneProgress) => void): () => void
  status(): Promise<ChatStatus>
  send(text: string, resume?: string, model?: string): Promise<boolean>
  stop(): Promise<void>
  onEvent(cb: (ev: ChatEvent) => void): () => void
  /** Antwort auf eine Rückfrage (ask_user) */
  answer(id: string, text: string): Promise<void>
}
/** Anfrage des Assistenten an das offene Projekt: Stand holen oder neuen Stand übernehmen. */
export type LiveRequest = { id: number; op: 'get'; have: number } | { id: number; op: 'set'; board: unknown; tool: string; fresh: boolean; /** Version, mit der das Werkzeug gerechnet hat */ base?: number }
/** Claude arbeitet von außen an diesem Projekt mit (net/gemeinsam.ts); view = seine Sitzung in der Leiste */
export type OwnRequest = { id: number; own: true; view: number } & ({ op: 'look' } | { op: 'take'; have: number } | ({ op: 'put'; doc: string } & DeskPut) | { op: 'pick'; doc: string } | { op: 'text'; doc: string } | { op: 'saved'; path: string; key: number; before?: boolean } | { op: 'told'; text: string })
/** Das offene Projekt, wie es für Claude gilt: board null = das Fenster ist frei; busy = eine Datei wird geladen; covered = nichts offen, aber der Nutzer hat gerade einen Dialog auf */
export interface OwnDesk {
  /** doc = Kennung des offenen Projekts: wechselt beim Öffnen, Anlegen und Ersetzen, nicht beim Bearbeiten */
  now(view: number): { board: Board | null; doc: string; busy: boolean; covered: boolean; /** nicht wiederhergestellte Arbeit auf der Startseite */ kept: string; version: number; file: string; saved: boolean; clean: boolean }
  /** Stand zu dieser Version herausgegeben (und noch derselbe)? */
  same(have: number): boolean
  give(version: number, board: Board | null): void
  /** Vor put: ungespeicherte Arbeit beiseitelegen, falls put ein anderes Projekt an ihre Stelle setzt. '' = geschafft oder nicht nötig, sonst warum nicht */
  room(p: { tool: string; fresh: boolean }): Promise<string>
  put(next: Board, p: DeskPut, view: number): { version: number; file: string; replaced?: true } | { conflict: true; version: number }
  pick(): { refs: string[]; nets: string[] }
  text(): { text: string; file: string; key: number; locked: string }
  /** before: Die Fassung davor ist gesichert */
  saved(path: string, key: number, before: boolean): void
  /** etwas, das der Nutzer wissen muss */
  told(text: string): void
}
/** grund: der Ordner ist die mitgelieferte Grundbibliothek (nur die Teile der Bausteine) */
export interface LibraryInfo { dir: string; found: boolean; grund?: boolean; /** eingestellter Ordner, dessen Laufwerk gerade nicht antwortet: Bis dahin gilt die mitgelieferte Bibliothek */ waits?: string }
/** Datei, mit der das Programm gestartet wurde (nur in der Desktop-Anwendung). */
export const initialBoardFile = async () => (await api?.initialBoard?.()) ?? null
const api = (window as unknown as { boardlab?: Api }).boardlab

/** nur in der Desktop-Anwendung */
export const arduinoCli = api?.arduino

const isBoardFile = (name: string) => new RegExp(`\\.(${BOARD_EXTENSIONS.join('|')})$`, 'i').test(name)
/** Aus mehreren gewählten oder abgelegten Dateien die Platine heraussuchen, dazu bei KiCad Projektdatei und eigene Regeln, bei EAGLE den Schaltplan */
export async function openedFiles(files: File[]): Promise<OpenedFile | null> {
  const pro = files.find(f => /\.kicad_pro$/i.test(f.name)), dru = files.find(f => /\.kicad_dru$/i.test(f.name)), sch = files.find(f => /\.sch$/i.test(f.name)), rest = files.filter(x => x !== pro && x !== dru && x !== sch)
  // Aus einem ganzen Ordner die Platine nehmen, nicht die erste beste Datei
  const f = rest.find(x => isBoardFile(x.name)) ?? rest[0]
  if (!f && sch) throw new Error('Das ist nur ein Schaltplan. Bitte die Platine öffnen (bei EAGLE die .brd, am besten zusammen mit dieser Datei).')
  if (!f) { if (pro || dru) throw new Error(`Das ist nur die ${pro ? 'Projektdatei' : 'Regeldatei'} von KiCad. Bitte die .kicad_pcb öffnen (am besten zusammen mit dieser Datei).`); return null }
  const kicad = /\.kicad_pcb$/i.test(f.name), eagle = /\.brd$/i.test(f.name)
  return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), ...(kicad && pro ? { project: await pro.text() } : {}), ...(kicad && dru ? { rules: await dru.text() } : {}), ...(eagle && sch ? { schematic: await sch.text() } : {}) }
}
/** Ins Fenster gezogene Dateien. Die Desktop-Anwendung liest die Platine über ihren Pfad, damit auch das Daneben zählt
 *  (KiCad-Projektdatei, Projektordner von EasyEDA); base ist der Pfad, neben dem 3D-Modelle gesucht werden. */
export async function droppedFiles(files: File[]): Promise<{ file: OpenedFile; base: string | null } | null> {
  const r = await openedFiles(files); if (!r) return null
  const base = await droppedBoard(files.find(f => f.name === r.name)), near = base && api?.readDropped ? await api.readDropped(base) : null
  // ohne Pfad an der Datei: Eine hineingezogene Projektdatei wird beim Speichern nicht ungefragt überschrieben
  return { file: near ? { name: near.name, bytes: near.bytes, project: r.project ?? near.project, rules: r.rules ?? near.rules } : r, base }
}

export async function openBoardFile(): Promise<OpenedFile | null> {
  warmImport()
  if (api) return api.openBoard()
  return new Promise((resolve, reject) => {
    const inp = document.createElement('input')
    inp.type = 'file'; inp.multiple = true; inp.accept = [...BOARD_EXTENSIONS, 'kicad_pro', 'kicad_dru', 'sch'].map(e => '.' + e).join(',')
    inp.onchange = () => { openedFiles([...inp.files ?? []]).then(resolve, reject) }
    inp.oncancel = () => resolve(null)
    inp.click()
  })
}

/** Welche Platine aus einer Datei mit mehreren als Gegenplatine gewählt wurde – im Projekt steht nur der Pfad */
const MATE_KEY = 'boardlab:gegenplatine'
const mateChoice = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(MATE_KEY) ?? '{}') as Record<string, string> } catch { return {} } }
/** Gegenplatine wählen (Steckverbinder-Prüfung) – ohne Projektwechsel; im Browser ohne Pfad. Liegen mehrere Platinen in der Datei, fragt BoardLab nach. */
export async function pickOtherBoard(): Promise<OpenedFile | null> {
  const f = api?.pickBoard ? await api.pickBoard() : api ? await api.openBoard() : await openBoardFile()
  if (!f) return null
  try {
    const r = await chooseBoard(f)
    if (r && f.path) { const all = mateChoice(); if (r.board === undefined) delete all[f.path]; else all[f.path] = r.board; try { localStorage.setItem(MATE_KEY, JSON.stringify(all)) } catch { /* dann beim nächsten Mal neu wählen */ } }
    return r
  } catch (e) { if (e instanceof ImportStopped) return null; return f /* den Lesefehler meldet, wer die Platine öffnet */ }
}
const noSystem = () => { throw new Error('Das geht nur in der Desktop-Anwendung.') }
/** Verbund-Dateien und die Platinen darin */
export const systemFiles = {
  open: async () => api?.system ? api.system.open() : noSystem(),
  save: async (path: string | null, name: string, text: string, near?: string) => api?.system ? api.system.save(path, name, text, near) : noSystem(),
  allow: async (path: string) => api?.system?.allow(path) ?? false,
  /** je Aufruf nimmt das Hauptprogramm höchstens 50 Pfade */
  times: async (paths: string[]): Promise<(number | null)[]> => { const out: (number | null)[] = []; for (let i = 0; i < paths.length; i += 50) { const l = paths.slice(i, i + 50); out.push(...api?.system ? await api.system.times(l) : l.map(() => null)) } return out }
}
/** Platinendatei per Pfad lesen (nur Desktop-Anwendung, nur Platinendateien); null = nicht möglich oder nicht gefunden */
export async function readBoardPath(path: string): Promise<OpenedFile | null> {
  const f = (await api?.readBoard?.(path)) ?? null, board = mateChoice()[path]
  return f && board !== undefined ? { ...f, board } : f
}

/** Wie saveFile, liefert nur den Dateinamen: Im Dialog lässt er sich ändern; false = abgebrochen */
export async function saveNamed(name: string, content: string, isDataUrl = false): Promise<string | false> {
  const p = await saveFile(name, content, isDataUrl)
  return p && (p.split(/[\\/]/).pop() || p)
}
/** Speichern unter …: liefert den gewählten Pfad (im Browser nur den Dateinamen), false = abgebrochen */
export async function saveFile(name: string, content: string, isDataUrl = false): Promise<string | false> {
  if (api) return api.saveFile(name, content, isDataUrl)
  const a = document.createElement('a')
  // Zeichenmarke am Anfang nur für Tabellen (Excel erkennt daran die Umlaute) – KiCad läse eine Datei damit nicht
  const table = /\.(csv|tsv)$/i.test(name)
  const url = isDataUrl ? '' : URL.createObjectURL(new Blob([table ? '\uFEFF' + content : content], { type: table ? 'text/csv;charset=utf-8' : 'application/octet-stream' }))
  a.href = url || content
  a.download = name; a.click()
  // sonst bleibt jede gespeicherte Datei bis zum Schließen der Seite im Arbeitsspeicher; der Download braucht die Adresse noch kurz
  if (url) setTimeout(() => URL.revokeObjectURL(url), 60000)
  return name
}
/** KiCad-Platine und Projektdatei mit gleichem Namen speichern (im Browser zwei Downloads); null = abgebrochen.
 *  project: Die Projektdatei ist mit gespeichert – nur dann kennt KiCad die Entwurfsregeln. */
export async function saveKicad(name: string, pcb: string, project: string): Promise<{ name: string; project: boolean } | null> {
  if (api?.saveKicad) return api.saveKicad(name, pcb, project)
  const file = name + '.kicad_pcb'
  if (!await saveFile(file, pcb)) return null
  await new Promise(r => setTimeout(r, 400)) // zwei Downloads im selben Augenblick verwirft der Browser
  return { name: file, project: !!await saveFile(name + '.kicad_pro', project) }
}

/** Eigenständige HTML-Seite drucken (Druckdialog, dort auch „Als PDF speichern"). */
export function printHtml(html: string) {
  const f = document.createElement('iframe')
  // Namen aus fremden Platinen landen in der Seite: Programmcode darin läuft nicht, gedruckt werden darf
  f.setAttribute('sandbox', 'allow-same-origin allow-modals')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(f)
  const d = f.contentDocument!
  d.open(); d.write(html); d.close()
  setTimeout(() => { f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => f.remove(), 2000) }, 150)
}
/** HTML-Seite als PDF speichern: in der Desktop-Anwendung direkt, im Browser über den Druckdialog. */
export async function savePdf(name: string, html: string): Promise<boolean> {
  if (api?.savePdf) return api.savePdf(name, html)
  printHtml(html)
  return true
}

// ---------- Projektdatei ----------
/** Direkt speichern (ohne Dialog) gibt es nur in der Desktop-Anwendung – im Browser ist jedes Speichern ein Download. */
export const canSaveInPlace = !!api?.project
/** Das offene Projekt gehört zu dieser Datei (null: keine – Import, neu, Demo). Liefert eine fremde Sperre, falls vorhanden. */
export async function attachProject(path: string | null, /** Vergleichsstand der Datei, der wieder gelten soll (projectStamp) */ back?: unknown, /** eben geöffnet: Es gilt der gelesene Stand der Datei */ opened = false): Promise<ProjectLock | null> {
  try { return (await api?.project?.attach(path, back, opened)) ?? null } catch { return null }
}
/** Wie kennt das Fenster diese Datei gerade? Für Strg+Z über einen Projektwechsel; undurchsichtig, nur zum Zurückgeben an attachProject */
export async function projectStamp(path: string | null): Promise<unknown> { try { return path ? await api?.project?.stamp?.(path) ?? null : null } catch { return null } }
/** Speichert in die bekannte Projektdatei; Fehler (Netz weg, kein Recht) kommen als Ausnahme. */
export const onSaveAsks = (cb: (on: boolean) => void): (() => void) => api?.project?.onAsks?.(cb) ?? (() => undefined)
/** Hat sich eine zum Öffnen gelesene Datei seitdem geändert (eben selbst gespeichert, fremdes Programm), ihr neuer Stand; sonst null */
export const readAgain = async (path: string): Promise<OpenedFile | null> => await api?.project?.again?.(path) ?? null
export async function saveProjectFile(path: string, content: string): Promise<SaveResult> {
  if (!api?.project) throw new Error('Direktes Speichern gibt es nur in der Desktop-Anwendung.')
  return api.project.save(path, content)
}
/** „Speichern unter …": Rückgabe null = abgebrochen; path null im Browser (Download, kein Pfad). */
export async function saveProjectAs(name: string, content: string): Promise<{ path: string | null; lock: ProjectLock | null } | null> {
  if (api?.project) return api.project.saveAs(name, content)
  return await saveFile(name, content) ? { path: null, lock: null } : null
}
/** Fehlermeldung aus dem Hauptprozess ohne den technischen Vorspann von Electron */
export const ipcMessage = errText

/** Datenblatt eines LCSC-Bauteils: wird einmal in den Bibliotheksordner geladen und dann lokal geöffnet. Rückgabe: Fehlertext oder leer. */
export async function openDatasheet(code: string): Promise<string> {
  if (api?.openDatasheet) return api.openDatasheet(code)
  window.open('/ext/datasheet?code=' + encodeURIComponent(code), '_blank')
  return ''
}

/** Ordner der Bauteilbibliothek (nur in der Desktop-Anwendung bekannt und änderbar). */
/** Das Laufwerk der Bibliothek antwortet wieder, ab jetzt gilt der eingestellte Ordner: Zwischenspeicher leeren */
export const onLibraryChange = (cb: () => void): (() => void) => api?.onLibraryChange?.(cb) ?? (() => undefined)
export const libraryInfo = async (): Promise<LibraryInfo | null> => (await api?.libraryInfo?.()) ?? null
export const canChooseLibrary = !!api?.chooseLibrary
export const chooseLibrary = async (): Promise<LibraryInfo | null> => (await api?.chooseLibrary?.()) ?? null

/** EasyEDA Pro und Platinen, die ein anderes Programm speichert (nur Desktop, quelle.ts) */
export const easyApi = api?.easy ?? null
export const sourceApi = api?.source ?? null

/** Update von GitHub (nur in der Desktop-Anwendung). */
export const updateApi: UpdateApi | null = api?.update ?? null

/** Live zusehen, während Claude außerhalb der Anwendung arbeitet (nur Desktop, claudeView.tsx) */
export interface ViewApi {
  list(): Promise<LiveMeta[]>; follow(id: number): Promise<void>; /** Stand ist gezeigt, der nächste darf kommen */ done(id: number): void
  send(id: number, o: LiveOrder): Promise<boolean>
  doc?(doc: string, by?: number): void
  onList(cb: (l: LiveMeta[]) => void): () => void; onBoard(cb: (f: { id: number; doc: number; text: string }) => void): () => void
  /** Zwischenstand der gemeinsamen Arbeit (claudePeek.ts); peeked = gezeichnet */
  onPeek?(cb: (f: PeekFrame) => void): () => void; peeked?(): void
}
export const viewApi: ViewApi | null = api?.view ?? null

/** Assistent (nur in der Desktop-Anwendung): Gespräch über Claude Code mit dem Abo des Nutzers. */
export const chatApi: ChatApi | null = api?.chat ?? null
/**
 * Kennung des offenen Dokuments für den Assistenten: Die Antwort auf „get" trägt sie als doc mit. Sie bleibt beim
 * Bearbeiten gleich und wechselt beim Laden, bei einem neuen Projekt und wenn ein Werkzeug das ganze Projekt ersetzt
 * (build_design aus dem Chat) – so erkennt der Hauptprozess, ob an einem fertigen Entwurf noch weitergearbeitet werden
 * darf (der Name allein unterscheidet gleich benannte Entwürfe nicht).
 */
const docs = docTracker()
function withDoc(req: LiveRequest, res: unknown): unknown {
  if (req.op === 'set') {
    if (!(res && typeof res === 'object' && ('conflict' in res || 'blocked' in res)) && req.board && typeof req.board === 'object') docs.applied(req.board, { tool: req.tool, fresh: req.fresh })
    return res
  }
  const r = res as { version: number; board?: object | null } | null
  if (!r || typeof r !== 'object') return res
  if (r.board === null) { docs.hidden(); return res }
  return r.board && typeof r.board === 'object' ? { ...r, doc: docs.seen(r.board) } : res
}
async function answerOwn(req: OwnRequest, d: OwnDesk): Promise<unknown> {
  try {
    const at = d.now(req.view), doc = at.board ? at.doc : '', name = at.board?.name ?? ''
    switch (req.op) {
      case 'look': return { open: !!at.board || at.covered || !!at.kept, empty: !at.board, busy: at.busy, name, doc, ...(at.board ? {} : { kept: at.kept }) }
      case 'pick': return doc !== req.doc ? { other: name } : d.pick()
      case 'saved': d.saved(req.path, req.key, !!req.before); return {}
      case 'told': d.told(req.text); return {}
      case 'take': {
        if (!at.board) return null
        const text = req.have >= 0 && (req.have === at.version || d.same(req.have)) ? undefined : saveProject(at.board)
        d.give(at.version, at.board)
        return { version: at.version, doc, name, parts: at.board.footprints.length, file: at.file, saved: at.saved, clean: at.clean, ...(text !== undefined ? { text } : {}) }
      }
      case 'text': return doc !== req.doc || !at.board ? { other: name } : d.text()
      case 'put': {
        // Zugestimmt hat der Nutzer für ein bestimmtes Projekt: Ist inzwischen ein anderes offen, bleibt es unberührt
        if (doc !== req.doc) return { other: name }
        // Erst beiseitelegen, dann ersetzen: Geht das nicht, bleibt das Projekt des Nutzers stehen. Arbeitet er währenddessen weiter, noch einmal
        for (let i = 0; i < 4; i++) { const v = d.now(req.view).version, blocked = await d.room(req); if (blocked) return { blocked }; if (d.now(req.view).version === v) break }
        const now = d.now(req.view); if ((now.board ? now.doc : '') !== req.doc) return { other: now.board?.name ?? '' }
        const next = loadProject(req.text), r = d.put(next, req, req.view)
        if ('conflict' in r) return r
        docs.applied(next, { tool: req.tool, fresh: req.fresh || !!req.first || !at.board })
        return { ...r, doc: d.now(req.view).doc, name: next.name, parts: next.footprints.length }
      }
    }
  } catch (e) { console.error('Mitarbeit:', e); return { failed: (e as Error).message } }
}
/** Claude fragt von außen nach dem offenen Projekt oder gibt eine Änderung zurück */
export const onOwnRequest = (desk: OwnDesk): (() => void) =>
  api?.live ? api.live.onRequest(req => { if ('own' in req) void answerOwn(req, desk).then(r => api.live!.reply(req.id, r)) }) : () => undefined
/** Der Assistent fragt nach dem offenen Projekt bzw. gibt eine Änderung zurück. Liefert eine Funktion zum Abmelden. */
export const onLiveRequest = (handle: (req: LiveRequest) => unknown): (() => void) =>
  api?.live ? api.live.onRequest(req => { if ('own' in req) return; const r = handle(req); if (r instanceof Promise) void r.then(x => api.live!.reply(req.id, withDoc(req, x))); else api.live!.reply(req.id, withDoc(req, r)) }) : () => undefined

// ---------- Automatische Sicherung ----------
// Desktop: Datei im Benutzerordner der Anwendung. Browser: IndexedDB (der Speicher für große Daten).
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // eigene Datenbank: „boardlab" gehört der 3D-Modellbibliothek (modelLibrary.ts) und hat andere Tabellen
    const r = indexedDB.open('boardlab-sicherung', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('backup')
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error)
  })
}
const idbRun = async <T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await idb()
  try { return await new Promise<T>((resolve, reject) => { const q = run(db.transaction('backup', mode).objectStore('backup')); q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error) }) } finally { db.close() }
}
/** Platz der Sicherung: 'last' = letzter ungespeicherter Stand, 'parked' = beiseitegelegtes Projekt (Tutorial). Die
 *  Auto-Sicherung und das Löschen nach dem Speichern betreffen nur 'last'. */
export type BackupSlot = 'last' | 'parked'
let troubled: (bad: boolean) => void = () => undefined, trouble = false
const backupTrouble = (bad: boolean) => { if (bad !== trouble) { trouble = bad; troubled(bad) } }
/** Ob die letzte Sicherung geschrieben werden konnte. Ohne sie ist nach einem Absturz alles weg, das muss der Nutzer wissen */
export const onBackupTrouble = (cb: (bad: boolean) => void): (() => void) => { troubled = cb; cb(trouble); return () => { troubled = () => undefined } }
export const windowApi = api?.window ?? null
/** Dieser Stand ist wieder offen und gesichert: nicht noch einmal in der Ablage anbieten */
export const shelfDropSame = async (text: string): Promise<void> => { try { await api?.backup?.dropSame?.(text) } catch { /* bleibt liegen */ } }
export async function backupWrite(name: string, text: string, slot: BackupSlot = 'last'): Promise<void> {
  try { await backupWriteStrict(name, text, slot) } catch { /* backupTrouble hat es gemeldet; die Arbeit läuft weiter */ }
}
/** Wie backupWrite, meldet aber Fehler – vor einem Update muss klar sein, ob die Sicherung wirklich geschrieben wurde. */
export async function backupWriteStrict(name: string, text: string, slot: BackupSlot = 'last'): Promise<void> {
  try {
    if (api?.backup) await api.backup.write(name, text, slot)
    else if (!api) await idbRun('readwrite', s => s.put({ name, time: Date.now(), text } satisfies Backup, slot))
  } catch (e) { console.error('Sicherung:', e); backupTrouble(true); throw e }
  backupTrouble(false)
}
export async function backupRead(slot: BackupSlot = 'last'): Promise<Backup | null> {
  try { return api?.backup ? await api.backup.read(slot) : api ? null : (await idbRun<Backup | undefined>('readonly', s => s.get(slot))) ?? null } catch { return null }
}
/** Die noch nicht zurückgeholte Sicherung beiseitelegen, bevor ein Projekt von Claude ihren Platz braucht. Scheitert das, überschreibt der Hauptprozess sie auch nicht. */
export const backupPutAsideStrict = async (): Promise<void> => { await api?.backup?.putAside?.() }
export const backupPutAside = async (): Promise<void> => { try { await backupPutAsideStrict() } catch (e) { console.error('Sicherung beiseitelegen:', e) } }
export const shelfList = async (): Promise<ShelfItem[]> => { try { return await api?.backup?.shelf?.() ?? [] } catch { return [] } }
/** Projekt beiseitelegen, an dessen Stelle Claude ein anderes setzt. Fehler kommen als Ausnahme. Rückgabe: ältere Projekte von Claude, die dafür wegfielen */
export const shelfAdd = async (name: string, text: string, claude: boolean, left = false): Promise<string[]> => await api?.backup?.shelve?.(name, text, claude, left) ?? []
/** Ein anderes Fenster hat die Ablage geändert */
export const onShelfChange = (cb: () => void): (() => void) => api?.backup?.onChange?.(cb) ?? (() => undefined)
export const beforeList = async (): Promise<BeforeItem[]> => { try { return await api?.backup?.befores?.() ?? [] } catch { return [] } }
export const beforeRead = async (id: string): Promise<Backup | null> => await api?.backup?.fromBefore?.(id) ?? null
export const beforeDrop = async (id: string): Promise<void> => { try { await api?.backup?.dropBefore?.(id) } catch { /* bleibt liegen */ } }
export const shelfRead = async (id: string): Promise<Backup | null> => await api?.backup?.fromShelf?.(id) ?? null
export const shelfDrop = async (id: string): Promise<void> => { try { await api?.backup?.dropShelf?.(id) } catch { /* bleibt liegen */ } }
export async function backupClear(slot: BackupSlot = 'last'): Promise<void> {
  try { if (api?.backup) await api.backup.clear(slot); else if (!api) await idbRun('readwrite', s => s.delete(slot)) } catch { /* nichts zu tun */ }
}
