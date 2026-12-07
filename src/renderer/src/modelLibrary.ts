// Eigene 3D-Modellbibliothek: STEP-Dateien je Footprint-Name, dauerhaft im Programm gespeichert (IndexedDB).
import type { Board, Model3D } from '@core/model'
import { add, rotate } from '@core/geom'

export interface ModelTransform { rx: number; ry: number; rz: number; dx: number; dy: number; dz: number }
export interface LibraryModel { key: string; file: string; bytes: Uint8Array; tf: ModelTransform }
export const libModelKey = (footprint: string) => (footprint.split(':').pop() ?? footprint).trim().toUpperCase()
export const defaultTransform = (): ModelTransform => ({ rx: 0, ry: 0, rz: 0, dx: 0, dy: 0, dz: 0 })

const open = (): Promise<IDBDatabase> => new Promise((res, rej) => {
  const r = indexedDB.open('boardlab', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('models', { keyPath: 'key' })
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error)
})
const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open()
  return new Promise((res, rej) => { const q = fn(db.transaction('models', mode).objectStore('models')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error) })
}
export const loadLibrary = async (): Promise<Record<string, LibraryModel>> => {
  try { const all = await tx<LibraryModel[]>('readonly', s => s.getAll()); return Object.fromEntries(all.map(m => [m.key, m])) } catch { return {} }
}
export const saveModel = (m: LibraryModel) => tx('readwrite', s => s.put(m)).catch(() => undefined)
export const deleteModel = (key: string) => tx('readwrite', s => s.delete(key)).catch(() => undefined)

/** Platzierungen aller Bauteile, für deren Footprint ein eigenes Modell hinterlegt ist. */
export function libraryPlacements(board: Board, lib: Record<string, LibraryModel>): Model3D[] {
  const out: Model3D[] = []
  for (const f of board.footprints) {
    const m = f.ref ? lib[libModelKey(f.lib)] : undefined
    if (!m) continue
    out.push({
      key: 'lib:' + m.key, name: m.file, at: add(rotate({ x: m.tf.dx, y: -m.tf.dy }, f.rot), f.at), rot: f.rot,
      rx: m.tf.rx, ry: m.tf.ry, rz: m.tf.rz, dz: m.tf.dz, side: f.side, ref: f.ref
    })
  }
  return out
}
