// Holt die 3D-Modelle einer Platine und liest sie im Hintergrund ein: aus der Platinendatei, der eigenen Bibliothek, dem Ordner
// der Platine, der KiCad-Bibliothek und von EasyEDA. Jede Datei wird je Projekt einmal gelesen und bleibt im Speicher – kommt
// ein weiteres Modell dazu, laufen nur dessen Datei und Einlesen, der Rest steht schon da.
import type { Board } from '@core/model'
import { packingOf } from '@core/library/modelData'
import { modelJudge } from '@core/library/modelCheck'
import { kicadModelFile, modelSpots, type Doubt, type ModelSpot } from '@core/library/partModels'
import { visibleModels } from '@core/modelBody'
import type { LibraryModel } from './modelLibrary'
import type { StepMeshData } from './three/viewer'

/** fetch: Datei wird geholt · read: wird eingelesen · ok · missing: gibt es hier nicht · bad: nicht lesbar (why sagt warum) */
export type FileState = 'fetch' | 'read' | 'ok' | 'missing' | 'bad'
export interface ModelFile {
  spot: ModelSpot; state: FileState; why?: string
  /** Netz weg oder Server bremst: später erneut holen */
  retry?: boolean
  /** Datei, wie sie geholt wurde (auch gepackt) – für den STEP-Export und zum Mitspeichern */
  data?: Uint8Array
  meshes?: StepMeshData[]
  /** EasyEDA: so weit hat der Leser das Modell verschoben */
  shift?: [number, number, number]
  /** gepackt fürs Projekt (keepModels) */
  packed?: Uint8Array
}
/** base: Pfad der geöffneten Datei – ${KIPRJMOD} und relative Verweise zählen ab ihrem Ordner (nur Desktop-Anwendung) */
export interface ModelSources { board: Board; lib: Record<string, LibraryModel>; base: string | null }

/** Schnittstelle aus src/preload für Modelle neben der Platine; im Browser gibt es sie nicht */
interface NearModels { nearModel?(base: string, rel: string): Promise<{ bytes?: Uint8Array; error?: string } | null>; droppedBoard?(file: File): Promise<string | null> }
const near = (globalThis as { boardlab?: NearModels }).boardlab
/** Pfad einer hineingezogenen Datei (nur Desktop-Anwendung) – damit findet die Anwendung auch ihre Modelle */
export const droppedBoard = async (f: File | undefined): Promise<string | null> => { try { return f && near?.droppedBoard ? await near.droppedBoard(f) : null } catch { return null } }

const FETCHES = 6, READERS = 2, IDLE = 20_000

export class ModelStore {
  readonly files = new Map<string, ModelFile>()
  private queue: { f: ModelFile; from: ModelSources }[] = []
  private active = 0
  private toRead: ModelFile[] = []
  private readers: { w: Worker; now?: ModelFile }[] = []
  private idle = 0
  private tick = 0
  /** wechselt mit jedem Leeren: Antworten, die danach noch eintreffen, gehören nicht mehr hierher */
  private turn = 0
  constructor(private changed: () => void) {}

  /** true = eingelesen, false = gibt es nicht oder ist unlesbar, undefined = noch offen */
  have = (key: string): boolean | undefined => { const s = this.files.get(key)?.state; return s === 'ok' ? true : s === 'missing' || s === 'bad' ? false : undefined }
  /** Passt ein geladenes Modell nicht zum Bauteil, der Grund (für planModels) */
  doubt: Doubt = (f, m, alone) => this.judge(f, m, alone)
  private judge = modelJudge(k => this.points(k))
  /** Netzpunkte eines Modells zum Messen */
  points = (key: string): Float32Array[] | undefined => this.files.get(key)?.meshes?.map(m => m.position)
  count(...s: FileState[]): number { let n = 0; for (const f of this.files.values()) if (s.includes(f.state)) n++; return n }

  /** Fehlende Dateien holen; was schon da ist oder läuft, bleibt unberührt. */
  want(spots: Iterable<ModelSpot>, from: ModelSources): void {
    let n = 0
    for (const spot of spots) if (!this.files.has(spot.key)) { const f: ModelFile = { spot, state: 'fetch' }; this.files.set(spot.key, f); this.queue.push({ f, from }); n++ }
    if (n) { this.pump(); this.tell() }
  }
  /** Einträge vergessen (geändertes eigenes Modell, neuer Versuch nach einer Netzstörung); ohne Angabe alles. */
  drop(which?: (key: string, f: ModelFile) => boolean): boolean {
    let n = 0
    if (!which) { n = this.files.size; this.turn++; this.files.clear(); this.queue = []; this.toRead = []; this.active = 0; for (const r of this.readers) r.w.terminate(); this.readers = [] } else {
      for (const [k, f] of this.files) if (which(k, f)) { this.files.delete(k); n++ }
      this.queue = this.queue.filter(q => this.files.get(q.f.spot.key) === q.f); this.toRead = this.toRead.filter(f => this.files.get(f.spot.key) === f)
    }
    if (n) { this.judge = modelJudge(k => this.points(k)); this.tell() }
    return n > 0
  }
  dispose(): void { this.drop(); clearTimeout(this.idle) }

  // mehrere Antworten kurz nacheinander: die Ansicht nur einmal neu aufbauen
  private tell() { if (!this.tick) this.tick = window.setTimeout(() => { this.tick = 0; this.changed() }, 80) }
  private pump() {
    while (this.active < FETCHES && this.queue.length) {
      const { f, from } = this.queue.shift()!, turn = this.turn
      this.active++
      void fetchModel(f.spot, from).then(r => {
        if (turn !== this.turn) return
        this.active--
        if (this.files.get(f.spot.key) === f) { Object.assign(f, r); if (r.data) { f.state = 'read'; this.toRead.push(f); this.read() } this.tell() }
        this.pump()
      })
    }
  }
  private read() {
    clearTimeout(this.idle)
    while (this.toRead.length) {
      let r = this.readers.find(x => !x.now)
      if (!r) { if (this.readers.length >= READERS) return; r = this.start(); if (!r) return }
      const f = this.toRead.shift()!, { key, norm, scale } = f.spot
      r.now = f
      r.w.postMessage({ models: [{ key, data: f.data, norm, scale }] })
    }
    // der STEP-Leser belegt viel Speicher: nach getaner Arbeit beenden
    if (!this.readers.some(r => r.now)) this.idle = window.setTimeout(() => { for (const r of this.readers) r.w.terminate(); this.readers = [] }, IDLE)
  }
  private start(): { w: Worker; now?: ModelFile } | undefined {
    const r: { w: Worker; now?: ModelFile } = { w: new Worker(new URL('./stepWorker.ts', import.meta.url), { type: 'module' }) }
    const end = (p: Partial<ModelFile>) => {
      const f = r.now
      r.now = undefined
      if (f && this.files.get(f.spot.key) === f) { Object.assign(f, p); this.tell() }
      this.read()
    }
    r.w.onmessage = (e: MessageEvent) => {
      const d = e.data as { type: string; key?: string; meshes?: StepMeshData[]; shift?: [number, number, number]; error?: string; message?: string }
      if (d.type === 'model') { if (d.key === r.now?.spot.key) end(d.meshes ? { state: 'ok', meshes: d.meshes, shift: d.shift } : { state: 'bad', why: d.error ?? 'nicht lesbar', data: undefined }) } else if (d.type === 'error') end({ state: 'bad', why: d.message, retry: true })
    }
    // Der Leser ist an dieser Datei abgestürzt (Speicher): diese eine auslassen, mit einem neuen Leser weiter
    r.w.onerror = e => { e.preventDefault(); r.w.terminate(); this.readers = this.readers.filter(x => x !== r); end({ state: 'bad', why: 'Der STEP-Leser ist an dieser Datei gescheitert' + (e.message ? ` (${e.message})` : '') + '.', data: undefined }) }
    this.readers.push(r)
    return r
  }
}

type Got = Pick<ModelFile, 'state' | 'why' | 'retry' | 'data'>
const missing: Got = { state: 'missing' }
async function fetchModel(s: ModelSpot, { board, lib, base }: ModelSources): Promise<Got> {
  try {
    // was die Projektdatei mitbringt, gilt auch für Modelle, die ursprünglich daneben lagen (keepModels)
    const kept = board.stepData?.[s.at === 'board' ? s.id : s.key]
    if (kept) return { state: 'read', data: kept }
    if (s.at === 'board') return missing
    if (s.at === 'own') { const m = lib[s.key.slice(4)]; return m ? { state: 'read', data: m.bytes } : missing }
    if (s.at === 'folder') { const r = base && near?.nearModel ? await near.nearModel(base, s.rel) : null; return r?.bytes ? { state: 'read', data: r.bytes } : r?.error ? { state: 'bad', why: r.error } : missing }
    const r = await fetch(s.at === 'kicad' ? '/lib/' + kicadModelFile(s.rel).split('/').map(encodeURIComponent).join('/') : '/ext/model?uuid=' + s.uuid)
    if (r.ok) return { state: 'read', data: new Uint8Array(await r.arrayBuffer()) }
    if (s.at === 'kicad') return missing
    const j = await r.json().catch(() => null) as { error?: string } | null
    if (r.status === 404) return missing
    return { state: 'bad', why: j?.error ?? `EasyEDA antwortet mit ${r.status}`, retry: true }
  } catch (e) { return s.at === 'kicad' ? missing : { state: 'bad', why: (e as Error).message, retry: true } }
}

/** Modelle aus dem Ordner der Platine fürs Speichern in das Projekt legen: Die Datei zeigt sie dann auch an einem anderen Ort. */
export function keepModels(board: Board, files: Map<string, ModelFile>, pack: (d: Uint8Array) => Uint8Array): Board {
  const add: Record<string, Uint8Array> = {}
  for (const f of board.footprints) for (const m of visibleModels(f)) for (const s of modelSpots(m)) {
    const file = s.at === 'folder' && !board.stepData?.[s.key] ? files.get(s.key) : undefined
    if (file?.state === 'ok' && file.data) add[s.key] = file.packed ??= packingOf(file.data) ? file.data : pack(file.data)
  }
  return Object.keys(add).length ? { ...board, stepData: { ...board.stepData, ...add } } : board
}
