// Liest STEP-Dateien (OpenCascade, als WebAssembly) und liefert Dreiecksnetze mit Farben.
import occtimportjs from 'occt-import-js'
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url'
import { isStep, isVrml, unpackModel } from '@core/library/modelData'

type V3 = [number, number, number]
export interface StepMesh { position: Float32Array; normal?: Float32Array; index: Uint32Array; color: V3; groups: { start: number; count: number; color: V3 }[] }
/**
 * data: STEP-Datei, auch gepackt (Zstandard, zlib, gzip – am Dateianfang erkannt).
 * scale: Skalierung aus der Bauform, vor allem anderen auf das Modell gerechnet (so zählt auch KiCad).
 * norm: Modell um [rx, ry, rz] Grad drehen (R = Rz·Ry·Rx) und danach mit der Grundflächenmitte in den Ursprung, mit der Unterkante auf z = 0 setzen.
 */
export interface StepMsg { key: string; data: Uint8Array; norm?: V3; scale?: V3 }

function normalize(meshes: StepMesh[], [rx, ry, rz]: V3): V3 | undefined {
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
/** Ungleich skalierte Flächen stehen anders: Die Normalen rechnet die Ansicht dann neu aus den Punkten. */
function resize(meshes: StepMesh[], s: V3): void {
  for (const m of meshes) { for (let i = 0; i < m.position.length; i++) m.position[i] *= s[i % 3]; m.normal = undefined }
}

interface OcctMesh { color?: number[]; attributes: { position: { array: number[] }; normal?: { array: number[] } }; index: { array: number[] }; brep_faces?: { first: number; last: number; color: number[] | null }[] }
interface Occt { ReadStepFile(data: Uint8Array, params: unknown): { success: boolean; meshes: OcctMesh[] } }
let occt: Promise<Occt> | undefined
/** STEP-Leser starten. Ein Fehlstart (Datei gerade nicht erreichbar) wird nicht gemerkt – der nächste Aufruf versucht es neu. */
function reader(): Promise<Occt> {
  occt ??= Promise.resolve(occtimportjs({ locateFile: () => wasmUrl }) as Promise<Occt>).catch(e => { occt = undefined; throw e })
  return occt
}

self.onmessage = async (e: MessageEvent<{ models: StepMsg[] }>) => {
  try {
    const o = await reader()
    for (const m of e.data.models) {
      try {
        const bytes = unpackModel(m.data)
        if (!isStep(bytes)) throw new Error(isVrml(bytes) ? 'Das ist eine VRML-Datei (.wrl). BoardLab braucht das Modell als STEP.' : 'Das ist keine STEP-Datei.')
        const r = o.ReadStepFile(bytes, { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0015, angularDeflection: 0.35 })
        if (!r.success || !r.meshes.length) throw new Error('Die STEP-Datei enthält keinen lesbaren Körper.')
        const meshes: StepMesh[] = r.meshes.map(q => {
          const base = (q.color ?? [0.6, 0.6, 0.62]) as V3
          return {
            position: Float32Array.from(q.attributes.position.array), normal: q.attributes.normal ? Float32Array.from(q.attributes.normal.array) : undefined,
            index: Uint32Array.from(q.index.array), color: base,
            groups: (q.brep_faces ?? []).filter(f => f.color).map(f => ({ start: f.first * 3, count: (f.last - f.first + 1) * 3, color: f.color as V3 }))
          }
        })
        if (m.scale) resize(meshes, m.scale)
        const shift = m.norm ? normalize(meshes, m.norm) : undefined
        const transfer = meshes.flatMap(x => [x.position.buffer, x.index.buffer, ...(x.normal ? [x.normal.buffer] : [])])
        ;(self as unknown as Worker).postMessage({ type: 'model', key: m.key, meshes, shift }, transfer)
      } catch (err) { self.postMessage({ type: 'model', key: m.key, error: (err as Error).message }) }
    }
    self.postMessage({ type: 'done' })
  } catch (err) { self.postMessage({ type: 'error', message: 'Der STEP-Leser ließ sich nicht starten: ' + ((err as Error)?.message ?? err) }) }
}
