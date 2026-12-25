// Eigene 3D-Modellbibliothek: STEP-Dateien je Footprint-Name, dauerhaft im Programm gespeichert (IndexedDB).
import type { Board, Footprint, Model3D } from '@core/model'
import { add, rotate, sideView } from '@core/geom'

export interface ModelTransform { rx: number; ry: number; rz: number; dx: number; dy: number; dz: number }
export interface LibraryModel { key: string; file: string; bytes: Uint8Array; tf: ModelTransform }
export const libModelKey = (footprint: string) => (footprint.split(':').pop() ?? footprint).trim().toUpperCase()
export const defaultTransform = (): ModelTransform => ({ rx: 0, ry: 0, rz: 0, dx: 0, dy: 0, dz: 0 })

const open = (): Promise<IDBDatabase> => new Promise((res, rej) => {
  const r = indexedDB.open('boardlab', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('models', { keyPath: 'key' })
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('Die Modellbibliothek ist in einem anderen Fenster geöffnet.'))
})
/** Ein Zugriff, danach wird die Datenbank wieder geschlossen. Geschrieben ist erst, wenn die ganze Transaktion durch ist (voller Speicher meldet sich erst dort). */
const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open()
  try {
    return await new Promise<T>((res, rej) => {
      const t = db.transaction('models', mode), q = fn(t.objectStore('models'))
      t.oncomplete = () => res(q.result); t.onerror = () => rej(t.error ?? q.error); t.onabort = () => rej(t.error ?? new Error('abgebrochen'))
    })
  } finally { db.close() }
}
const said = (e: unknown) => (e as DOMException)?.name === 'QuotaExceededError' ? 'der Speicher des Programms ist voll' : (e as Error)?.message || String(e)
/** Alle eigenen Modelle; error: die Bibliothek ließ sich nicht lesen (dann bitte nichts als „leer" behandeln). */
export const loadLibrary = async (): Promise<{ models: Record<string, LibraryModel>; error?: string }> => {
  try { const all = await tx<LibraryModel[]>('readonly', s => s.getAll()); return { models: Object.fromEntries(all.map(m => [m.key, m])) } } catch (e) { return { models: {}, error: said(e) } }
}
/** Speichern und Löschen melden Fehler als Ausnahme – sonst wäre das Modell nach dem nächsten Start still weg oder wieder da. */
export const saveModel = async (m: LibraryModel): Promise<void> => { try { await tx('readwrite', s => s.put(m)) } catch (e) { throw new Error('Das 3D-Modell ließ sich nicht dauerhaft speichern: ' + said(e)) } }
export const deleteModel = async (key: string): Promise<void> => { try { await tx('readwrite', s => s.delete(key)) } catch (e) { throw new Error('Das 3D-Modell ließ sich nicht löschen: ' + said(e)) } }

/** Platzierung des eigenen Modells für ein Bauteil; dx/dy zählen in der Draufsicht der Bauform (y nach oben), auch auf der Unterseite. */
export function libraryPlacement(f: Footprint, lib: Record<string, LibraryModel>): Model3D | undefined {
  const m = f.ref ? lib[libModelKey(f.lib)] : undefined
  return m && {
    key: 'lib:' + m.key, name: m.file, at: add(rotate(sideView(f, { x: m.tf.dx, y: -m.tf.dy }), f.rot), f.at), rot: f.rot,
    rx: m.tf.rx, ry: m.tf.ry, rz: m.tf.rz, dz: m.tf.dz, side: f.side, ref: f.ref
  }
}
/** Platzierungen aller Bauteile, für deren Footprint ein eigenes Modell hinterlegt ist. */
export const libraryPlacements = (board: Board, lib: Record<string, LibraryModel>): Model3D[] => board.footprints.flatMap(f => libraryPlacement(f, lib) ?? [])
