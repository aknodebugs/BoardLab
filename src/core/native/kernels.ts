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

// ------------------------------------------------------------------ Rasteraufbau des Routers
interface RgExports { rg_cmd_buf(len: number): number; rg_build(nx: number, ny: number, nl: number, hasVia: number, pitch: number, x0: number, y0: number, len: number): number }

/** Steht der Rasteraufbau in Rust bereit? (dann lohnt es, die Befehlsliste anzulegen) */
export const routeGridKernel = () => { const k = kernels(); return !!k && 'rg_build' in k }

/**
 * Sperrkarten aus der Befehlsliste von buildRouteGrid bauen (native/kernels/src/grid.rs). Rust baut direkt in den Puffern
 * der A*-Suche; zurück kommen Kopien für TypeScript. Danach mit `adoptGrid` das fertige RouteGrid als hochgeladen
 * melden – dann lädt astarNative es nicht noch einmal. undefined = Kern nicht verfügbar.
 */
export function routeGridNative(g: { pitch: number; x0: number; y0: number; nx: number; ny: number }, nl: number, hasVia: boolean, cmds: Float64Array, len: number):
  { blocked: Uint8Array[]; viaBlocked: Uint8Array | null } | undefined {
  const k = kernels() as unknown as (KernelExports & RgExports) | null
  if (!k || !('rg_build' in k)) return undefined
  const cp = k.rg_cmd_buf(len) // erst reservieren, dann die Sicht bilden (der Speicher kann wachsen)
  new Float64Array(k.memory.buffer, cp, len).set(cmds.subarray(0, len))
  lastGrid = null // der Puffer der Suche enthält jetzt dieses Raster
  if (!k.rg_build(g.nx, g.ny, nl, hasVia ? 1 : 0, g.pitch, g.x0, g.y0, len)) return undefined
  const cells = g.nx * g.ny
  const all = new Uint8Array(k.memory.buffer, k.grid_buf(nl * cells), nl * cells)
  const blocked = Array.from({ length: nl }, (_, l) => all.slice(l * cells, (l + 1) * cells))
  const viaBlocked = hasVia ? new Uint8Array(k.memory.buffer, k.via_buf(cells), cells).slice() : null
  return { blocked, viaBlocked }
}

/** Das zuletzt mit routeGridNative gebaute Raster liegt so schon im Puffer der Suche. */
export function adoptGrid(gr: object) { lastGrid = gr }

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

// ------------------------------------------------------------------ Thermik (ADI-Zeitschritte)
interface ThExports {
  th_prep(nx: number, ny: number): void; th_ptr(k: number): number
  th_set(ta: number, tak: number, l: number, natC: number, hForced: number, conv: number, epsSigma: number, a: number, forced: number): void
  th_steps(count: number, dt: number): void; th_steady(it: number): number; th_hsum(): number; th_hcnt(): number
}
export interface ThermalNative {
  /** count Zeitschritte der Länge dt */
  steps(count: number, dt: number): void
  /** stationärer Zustand ab Durchlauf it: −1 = fertig, sonst nächster Durchlauf (Fortschritt bei it − 1) */
  steady(it: number): number
  /** aktuelle Temperaturen (Sicht auf den WASM-Speicher, nur bis zum nächsten Aufruf gültig) */
  T(): Float64Array
  hSum(): number; hCnt(): number
}
/** Zeitschritte der Thermik im Rust-Kern; Felder je Zelle wie in simulateThermal. undefined = Kern nicht verfügbar. */
export function thermalNative(nx: number, ny: number, inside: Uint8Array,
  f: { gx: Float64Array; gy: Float64Array; C: Float64Array; Q: Float64Array; areaFactor: Float64Array; Gx: Float64Array; T: Float64Array },
  p: { Ta: number; TaK: number; L: number; natC: number; hForced: number; convScale: number; epsSigma: number; A: number; forced: boolean }): ThermalNative | undefined {
  const k = kernels() as unknown as (KernelExports & ThExports) | null
  if (!k || !nx || !ny) return undefined
  const n = nx * ny
  k.th_prep(nx, ny)
  const f64 = (i: number) => new Float64Array(k.memory.buffer, k.th_ptr(i), n)
  f64(0).set(f.gx); f64(1).set(f.gy); f64(2).set(f.C); f64(3).set(f.Q); f64(4).set(f.areaFactor); f64(5).set(f.Gx); f64(6).set(f.T)
  new Uint8Array(k.memory.buffer, k.th_ptr(7), n).set(inside)
  k.th_set(p.Ta, p.TaK, p.L, p.natC, p.hForced, p.convScale, p.epsSigma, p.A, p.forced ? 1 : 0)
  return { steps: (c, dt) => k.th_steps(c, dt), steady: it => k.th_steady(it), T: () => f64(6), hSum: () => k.th_hsum(), hCnt: () => k.th_hcnt() }
}

// ------------------------------------------------------------------ Thermik mit Feldern je Seite (Modell „lagen")
interface TlExports {
  tl_prep(nx: number, ny: number, m: number): void; tl_ptr(k: number): number
  tl_set(ta: number, tak: number, l: number, natC: number, hForced: number, conv: number, epsSigma: number, a: number, forced: number): void
  tl_steps(count: number, dt: number): void; tl_steady(it: number): number; tl_hsum(): number; tl_hcnt(): number
}
/** Zeitschritte des Lagenmodells im Rust-Kern; m = 2 oder 3 Felder, Felder je Zelle wie in simulateLayers. undefined = Kern nicht verfügbar. */
export function thermalLayersNative(nx: number, ny: number, m: number, inside: Uint8Array,
  f: { gx: Float64Array; gy: Float64Array; C: Float64Array; Q: Float64Array; aSide: Float64Array; Gx: Float64Array; T: Float64Array; gz: Float64Array },
  p: { Ta: number; TaK: number; L: number; natC: number; hForced: number; convScale: number; epsSigma: number; A: number; forced: boolean }): ThermalNative | undefined {
  const k = kernels() as unknown as (KernelExports & TlExports) | null
  if (!k || !('tl_prep' in k) || !nx || !ny || (m !== 2 && m !== 3)) return undefined
  const n = nx * ny
  k.tl_prep(nx, ny, m)
  const f64 = (i: number, len: number) => new Float64Array(k.memory.buffer, k.tl_ptr(i), len)
  f64(0, m * n).set(f.gx); f64(1, m * n).set(f.gy); f64(2, m * n).set(f.C); f64(3, m * n).set(f.Q); f64(4, m * n).set(f.Gx); f64(5, m * n).set(f.T)
  f64(6, 2 * n).set(f.aSide); f64(7, (m - 1) * n).set(f.gz.subarray(0, (m - 1) * n))
  new Uint8Array(k.memory.buffer, k.tl_ptr(8), n).set(inside)
  k.tl_set(p.Ta, p.TaK, p.L, p.natC, p.hForced, p.convScale, p.epsSigma, p.A, p.forced ? 1 : 0)
  return { steps: (c, dt) => k.tl_steps(c, dt), steady: it => k.tl_steady(it), T: () => f64(5, m * n), hSum: () => k.tl_hsum(), hCnt: () => k.tl_hcnt() }
}

// ------------------------------------------------------------------ Strom (konjugierte Gradienten)
interface CgExports { cg_prep(n: number, e: number): void; cg_ptr(k: number): number; cg_init(): number; cg_run(maxIt: number, tol: number): number; cg_it(): number; cg_res(): number }

/** Löser von simulateCurrent im Rust-Kern (Eingaben wie dort). Liefert Lösung, Schrittzahl und Restfehler; undefined = Kern nicht verfügbar. */
export function currentCgNative(N: number, s: { gr: Float64Array; gd: Float64Array; nr: Int32Array; nd: Int32Array; diag: Float64Array; b: Float64Array; active: Uint8Array },
  e: { ea: number[]; eb: number[]; eg: number[] }, maxIt: number, tol: number, onProgress?: (res: number) => void): { x: Float64Array; it: number; res: number } | undefined {
  const k = kernels() as unknown as (KernelExports & CgExports) | null
  if (!k || !N) return undefined
  const E = e.ea.length
  k.cg_prep(N, E)
  const f64 = (i: number, len = N) => new Float64Array(k.memory.buffer, k.cg_ptr(i), len)
  const i32 = (i: number, len = N) => new Int32Array(k.memory.buffer, k.cg_ptr(i), len)
  f64(0).set(s.gr); f64(1).set(s.gd); f64(2).set(s.diag); f64(3).set(s.b); f64(4, E).set(e.eg)
  i32(6).set(s.nr); i32(7).set(s.nd); i32(8, E).set(e.ea); i32(9, E).set(e.eb)
  new Uint8Array(k.memory.buffer, k.cg_ptr(10), N).set(s.active)
  if (!k.cg_init()) return undefined
  while (k.cg_run(maxIt, tol)) onProgress?.(k.cg_res())
  return { x: f64(5).slice(), it: k.cg_it(), res: k.cg_res() }
}

// ------------------------------------------------------------------ Schaltungslöser (src/core/sim)
interface SimExports { sim_prep(ne: number, nn: number, np: number): void; sim_ptr(k: number): number; sim_out(k: number): number; sim_xlen(): number; sim_run(): number }

/** Der Schaltungslöser im Rust-Kern: Eingaben wie in src/core/sim/netlist.ts (compile) und engine.ts (packOptions). undefined = Kern nicht verfügbar. */
export function simNative(c: { ne: number; nn: number; ty: Int32Array; nd: Int32Array; par: Float64Array }, opts: Float64Array, probes: Int32Array):
  { status: number; t: Float64Array; data: Float64Array; x: Float64Array; cur: Float64Array; stats: Float64Array } | undefined {
  const k = kernels() as unknown as (KernelExports & SimExports) | null
  if (!k || !('sim_run' in k)) return undefined
  const np = probes.length
  k.sim_prep(c.ne, c.nn, np)
  new Int32Array(k.memory.buffer, k.sim_ptr(0), c.ne).set(c.ty)
  new Int32Array(k.memory.buffer, k.sim_ptr(1), c.ne * 4).set(c.nd)
  new Float64Array(k.memory.buffer, k.sim_ptr(2), c.par.length).set(c.par)
  new Int32Array(k.memory.buffer, k.sim_ptr(3), np).set(probes)
  new Float64Array(k.memory.buffer, k.sim_ptr(4), opts.length).set(opts)
  const status = k.sim_run()
  const f = (i: number, n: number) => new Float64Array(k.memory.buffer, k.sim_out(i), n).slice()
  const stats = f(4, 10), rows = stats[8]
  return { status, t: f(0, rows), data: f(1, rows * np), x: f(2, k.sim_xlen()), cur: f(3, c.ne), stats }
}
