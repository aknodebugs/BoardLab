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
