// Liest STEP-Dateien (OpenCascade, als WebAssembly) und liefert Dreiecksnetze mit Farben.
import occtimportjs from 'occt-import-js'
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url'
import { inflate } from 'pako'

export interface StepMesh { position: Float32Array; normal?: Float32Array; index: Uint32Array; color: [number, number, number]; groups: { start: number; count: number; color: [number, number, number] }[] }
/** norm: Modell um [rx, ry, rz] Grad drehen (R = Rz·Ry·Rx) und danach mit der Grundflächenmitte in den Ursprung, mit der Unterkante auf z = 0 setzen. */
export interface StepMsg { key: string; data: Uint8Array; compressed: boolean; norm?: [number, number, number] }

function normalize(meshes: StepMesh[], [rx, ry, rz]: [number, number, number]): [number, number, number] | undefined {
  const [a, b, c] = [rx, ry, rz].map(d => d * Math.PI / 180), ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c)
  const R = [cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa, sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa, -sb, cb * sa, cb * ca]
  const turn = (v: Float32Array) => { for (let i = 0; i < v.length; i += 3) { const x = v[i], y = v[i + 1], z = v[i + 2]; v[i] = R[0] * x + R[1] * y + R[2] * z; v[i + 1] = R[3] * x + R[4] * y + R[5] * z; v[i + 2] = R[6] * x + R[7] * y + R[8] * z } }
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const m of meshes) {
    turn(m.position); if (m.normal) turn(m.normal)
    for (let i = 0; i < m.position.length; i += 3) { const x = m.position[i], y = m.position[i + 1], z = m.position[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z }
  }
  if (!Number.isFinite(x0)) return undefined
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  for (const m of meshes) for (let i = 0; i < m.position.length; i += 3) { m.position[i] -= cx; m.position[i + 1] -= cy; m.position[i + 2] -= z0 }
  return [cx, cy, z0]
}

interface OcctMesh { color?: number[]; attributes: { position: { array: number[] }; normal?: { array: number[] } }; index: { array: number[] }; brep_faces?: { first: number; last: number; color: number[] | null }[] }
let occt: Promise<{ ReadStepFile(data: Uint8Array, params: unknown): { success: boolean; meshes: OcctMesh[] } }> | undefined

self.onmessage = async (e: MessageEvent<{ models: StepMsg[] }>) => {
  try {
    occt ??= occtimportjs({ locateFile: () => wasmUrl })
    const o = await occt
    for (const m of e.data.models) {
      try {
        const bytes = m.compressed ? inflate(m.data) : m.data
        const r = o.ReadStepFile(bytes, { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0015, angularDeflection: 0.35 })
        if (!r.success) { self.postMessage({ type: 'model', key: m.key, error: 'STEP-Datei konnte nicht gelesen werden.' }); continue }
        const meshes: StepMesh[] = r.meshes.map(q => {
          const base = (q.color ?? [0.6, 0.6, 0.62]) as [number, number, number]
          return {
            position: Float32Array.from(q.attributes.position.array), normal: q.attributes.normal ? Float32Array.from(q.attributes.normal.array) : undefined,
            index: Uint32Array.from(q.index.array), color: base,
            groups: (q.brep_faces ?? []).filter(f => f.color).map(f => ({ start: f.first * 3, count: (f.last - f.first + 1) * 3, color: f.color as [number, number, number] }))
          }
        })
        const shift = m.norm ? normalize(meshes, m.norm) : undefined
        const transfer = meshes.flatMap(x => [x.position.buffer, x.index.buffer, ...(x.normal ? [x.normal.buffer] : [])])
        ;(self as unknown as Worker).postMessage({ type: 'model', key: m.key, meshes, shift }, transfer)
      } catch (err) { self.postMessage({ type: 'model', key: m.key, error: (err as Error).message }) }
    }
    self.postMessage({ type: 'done' })
  } catch (err) { self.postMessage({ type: 'error', message: (err as Error).message }) }
}
