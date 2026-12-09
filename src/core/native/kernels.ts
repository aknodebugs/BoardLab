// Rust-Rechenkerne (native/kernels, als WebAssembly eingebettet). Jeder Aufrufer hat einen TypeScript-Rückfall: Fehlt
// das Modul oder ist es abgeschaltet, rechnet BoardLab wie bisher in TypeScript – mit demselben Ergebnis.
//
// Laden: In Node und in Web-Workern synchron beim ersten Gebrauch. Im Hauptfenster erlaubt Chromium nur kleine Module
// synchron, dort lädt `initKernels()` beim Start asynchron; bis dahin gilt der Rückfall.
// Abschalten (Vergleichstests, Fehlersuche): globalThis.BOARDLAB_NO_WASM = true oder Umgebungsvariable BOARDLAB_NO_WASM=1.
import { WASM_B64 } from './kernels.wasm.gen'

export interface KernelExports {
  memory: WebAssembly.Memory
  grid_buf(len: number): number
  via_buf(len: number): number
  pen_buf(len: number): number
  out_ptr(): number
  astar(nx: number, ny: number, nl: number, sx: number, sy: number, tx: number, ty: number,
    fromMask: number, toMask: number, useVias: number, wx0: number, wx1: number, wy0: number, wy1: number,
    viaCost: number, penCost: number, maxNodes: number): number
}

let ex: KernelExports | null | undefined
const g = globalThis as { BOARDLAB_NO_WASM?: boolean; process?: { env?: Record<string, string | undefined> }; window?: unknown; document?: unknown }
const disabled = () => !!g.BOARDLAB_NO_WASM || g.process?.env?.BOARDLAB_NO_WASM === '1'
const mainThread = () => typeof g.window !== 'undefined' && typeof g.document !== 'undefined'

function bytes(): Uint8Array {
  const s = atob(WASM_B64), b = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i)
  return b
}

/** Die Kerne, falls verfügbar (sonst null → TypeScript-Rückfall). */
export function kernels(): KernelExports | null {
  if (disabled()) return null
  if (ex !== undefined) return ex
  if (mainThread()) return null // noch nicht asynchron geladen
  // Node: gleich optimiert übersetzen. Sonst übersetzt V8 im Hintergrund nach (Tier-up) – endet der Prozess währenddessen
  // mit process.exit, bricht Node unter Windows mit einem libuv-Fehler ab (Rückgabe 0xC0000409).
  try { (g.process as { getBuiltinModule?: (m: string) => { setFlagsFromString(s: string): void } } | undefined)?.getBuiltinModule?.('v8')?.setFlagsFromString('--no-liftoff') } catch { /* nur ein Tempo-/Stabilitätshinweis */ }
  try { ex = { ...new WebAssembly.Instance(new WebAssembly.Module(bytes() as BufferSource), {}).exports } as unknown as KernelExports } catch { ex = null }
  return ex
}

/** Im Hauptfenster beim Start aufrufen. */
export async function initKernels(): Promise<boolean> {
  if (ex !== undefined) return !!ex
  try { ex = (await WebAssembly.instantiate(bytes() as BufferSource, {}) as WebAssembly.WebAssemblyInstantiatedSource).instance.exports as unknown as KernelExports } catch { ex = null }
  return !!ex
}

// ------------------------------------------------------------------ Wegsuche (A*)
// Das Raster wird einmal je RouteGrid in den WASM-Speicher kopiert (eine Wegsuche ruft findPath mehrmals auf demselben auf).
let lastGrid: object | null = null, lastPen: object | null = null

export interface AstarGrid { nx: number; ny: number; blocked: Uint8Array[]; viaBlocked: Uint8Array | null }

/** A* im Raster; liefert die Knoten-Nummern des Wegs (wie findPath sie zählt) oder null. undefined = Kern nicht verfügbar. */
export function astarNative(gr: AstarGrid, sx: number, sy: number, tx: number, ty: number, fromLayers: number[], toLayers: Set<number>,
  useVias: boolean, wx0: number, wx1: number, wy0: number, wy1: number, viaCost: number,
  penalty: { blocked: Uint8Array[]; cost: number } | undefined, maxNodes: number): Int32Array | null | undefined {
  const k = kernels(); if (!k) return undefined
  const NL = gr.blocked.length, cells = gr.nx * gr.ny
  if (NL > 30) return undefined
  if (lastGrid !== gr) {
    const p = k.grid_buf(NL * cells)
    const v = new Uint8Array(k.memory.buffer, p, NL * cells)
    gr.blocked.forEach((m, l) => v.set(m, l * cells))
    if (gr.viaBlocked) { const q = k.via_buf(cells); new Uint8Array(k.memory.buffer, q, cells).set(gr.viaBlocked) } else k.via_buf(0)
    lastGrid = gr; lastPen = null
  }
  if (penalty && lastPen !== penalty.blocked) {
    const p = k.pen_buf(NL * cells), v = new Uint8Array(k.memory.buffer, p, NL * cells)
    penalty.blocked.forEach((m, l) => v.set(m, l * cells))
    lastPen = penalty.blocked
  }
  let fm = 0, tm = 0
  for (const l of fromLayers) fm |= 1 << l
  for (const l of toLayers) tm |= 1 << l
  const n = k.astar(gr.nx, gr.ny, NL, sx, sy, tx, ty, fm, tm, useVias ? 1 : 0, wx0, wx1, wy0, wy1, viaCost, penalty ? penalty.cost : -1, maxNodes)
  if (n < 0) return null
  return new Int32Array(k.memory.buffer, k.out_ptr(), n).slice()
}

/** Nach Änderungen an einem Raster, das schon übertragen wurde (Inhalte werden sonst nicht neu gelesen). */
export function forgetGrid() { lastGrid = null; lastPen = null }

// ------------------------------------------------------------------ Kupferanalyse (Paarsuche)
interface CuExports { cu_prep(np: number, no: number): void; cu_ptr(k: number): number; cu_pairs(nl: number, maxGap: number, hasReach: number, allPairs: number): number }
const KIND: Record<string, number> = { track: 0, via: 1, pad: 2, zone: 3 }

/** Paare berührender bzw. zu naher Kupferteile wie in analyzeCopper (gleiche Reihenfolge). undefined = Kern nicht verfügbar. */
export function copperPairsNative(prims: { ax: number[]; ay: number[]; bx: number[]; by: number[]; pr: number[]; po: number[] },
  owners: { kind: string; i: number; net: number; layers: number[] }[], reach: number[] | null, nl: number, maxGap: number, allPairs: boolean):
  { a: Int32Array; b: Int32Array; layer: Int32Array; gap: Float64Array; x: Float64Array; y: Float64Array } | undefined {
  const k = kernels() as unknown as (KernelExports & CuExports) | null
  if (!k || nl > 30) return undefined
  const np = prims.po.length, no = owners.length
  k.cu_prep(np, no)
  const f64 = (i: number, n: number) => new Float64Array(k.memory.buffer, k.cu_ptr(i), n)
  const i32 = (i: number, n: number) => new Int32Array(k.memory.buffer, k.cu_ptr(i), n)
  f64(0, np).set(prims.ax); f64(1, np).set(prims.ay); f64(2, np).set(prims.bx); f64(3, np).set(prims.by); f64(4, np).set(prims.pr)
  if (reach) f64(5, no).set(reach)
  i32(6, np).set(prims.po)
  const net = i32(7, no), kind = i32(8, no), fpi = i32(9, no), lm = i32(10, no)
  for (let o = 0; o < no; o++) { const w = owners[o]; net[o] = w.net; kind[o] = KIND[w.kind]; fpi[o] = w.i; let m = 0; for (const l of w.layers) m |= 1 << l; lm[o] = m }
  const n = k.cu_pairs(nl, maxGap, reach ? 1 : 0, allPairs ? 1 : 0)
  const oi = new Int32Array(k.memory.buffer, k.cu_ptr(11), n * 3).slice(), of = new Float64Array(k.memory.buffer, k.cu_ptr(12), n * 3).slice()
  const a = new Int32Array(n), b = new Int32Array(n), layer = new Int32Array(n), gap = new Float64Array(n), x = new Float64Array(n), y = new Float64Array(n)
  for (let j = 0; j < n; j++) { a[j] = oi[3 * j]; b[j] = oi[3 * j + 1]; layer[j] = oi[3 * j + 2]; gap[j] = of[3 * j]; x[j] = of[3 * j + 1]; y[j] = of[3 * j + 2] }
  return { a, b, layer, gap, x, y }
}
