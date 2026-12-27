// Grenzen der Rechenkerne: unbrauchbare Eingaben enden mit Meldung oder Rückfall, nie in einer Endlosschleife, einem
// Absturz oder einem still falschen Ergebnis – in Rust und in TypeScript gleich.   npx tsx tests/kernelGuards.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { analyzeCopper } from '../src/core/edit/copper'
import { buildRouteGrid, findPath } from '../src/core/edit/pathfind'
import { negotiate } from '../src/core/edit/route/negotiate'
import { initKernels, kernels, negotiateKernel } from '../src/core/native/kernels'
import { stepperOf, type ThermalSystem } from '../src/core/thermal/adi'
import { TAB_N } from '../src/core/thermal/film'
import type { Board, Track, Vec2 } from '../src/core/model'
import { Mini } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const G = globalThis as { BOARDLAB_NO_WASM?: boolean }
const both = <T,>(f: () => T): [T, T] => { G.BOARDLAB_NO_WASM = false; const a = f(); G.BOARDLAB_NO_WASM = true; const b = f(); G.BOARDLAB_NO_WASM = false; return [a, b] }
const thrown = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }

async function main() {
  // ---------- Abschalten ----------
  G.BOARDLAB_NO_WASM = true
  ok(await initKernels() === false && kernels() === null, 'initKernels() lädt nichts, solange die Kerne abgeschaltet sind')
  G.BOARDLAB_NO_WASM = false
  ok(await initKernels() === true && !!kernels(), 'danach lädt es wie sonst')
  const raw = kernels() as unknown as Record<string, (...a: number[]) => number> & { memory: WebAssembly.Memory }

  const board: Board = await importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const t0 = performance.now()

  // ---------- Kupferprüfung ----------
  const plus = (t: Partial<Track>): Board => ({ ...board, tracks: [...board.tracks, { layer: 'F.Cu', a: { x: 10, y: 10 }, b: { x: 12, y: 10 }, w: 0.2, net: 1, ...t }] })
  for (const [name, b] of [['1e200', plus({ b: { x: 1e200, y: 0 } })], ['unendlich', plus({ a: { x: 0, y: Infinity } })], ['2^53', plus({ b: { x: 2 ** 53, y: 0 } })], ['NaN', plus({ a: { x: NaN, y: 0 } })], ['Breite 1e30', plus({ w: 1e30 })], ['Bogen bis 1e200', plus({ m: { x: 11, y: 11 }, b: { x: 1e200, y: 0 } })], ['Bogen über NaN', plus({ m: { x: NaN, y: 11 } })]] as [string, Board][]) {
    const [x, y] = both(() => thrown(() => analyzeCopper(b, 0.15)))
    ok(x === y && /^Kupferprüfung nicht möglich: .*F\.Cu/.test(x), `${name}: ${x.slice(0, 120)}`)
  }
  ok(both(() => thrown(() => analyzeCopper(board, Infinity))).every(m => /Prüfabstand/.test(m)) && both(() => thrown(() => analyzeCopper(board, 5000))).every(m => /zu viele Stellen/.test(m)), 'unbrauchbarer und riesiger Prüfabstand werden gemeldet')
  // weit weg vom Nullpunkt: dieselben Paare; der frühere Zellschlüssel war nur bis −20 000 und 45 535 eindeutig
  const move = (o: unknown, d: Vec2): unknown => Array.isArray(o) ? o.map(v => move(v, d)) : o && typeof o === 'object' ? 'x' in o && 'y' in o && Object.keys(o).length === 2 ? { x: (o as Vec2).x + d.x, y: (o as Vec2).y + d.y } : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === 'size' || k === 'offset' ? v : move(v, d)])) : o
  const some: Board = { ...board, footprints: [], zones: [], graphics: [], texts: [] }
  const pairs = (b: Board) => JSON.stringify(analyzeCopper(b, 0.5).pairs.map(p => [p.a, p.b, p.layer]))
  const base = pairs(some)
  for (const d of [{ x: 65536, y: -30000 }, { x: -70000, y: 50000 }]) {
    const far: Board = { ...some, tracks: move(some.tracks, d) as Track[], vias: some.vias.map(v => ({ ...v, at: { x: v.at.x + d.x, y: v.at.y + d.y } })) }
    const [x, y] = both(() => JSON.stringify(analyzeCopper(far, 0.5))); ok(x === y && pairs(far) === base, `Platine bei ${d.x}/${d.y} mm: Rust = TypeScript, dieselben ${JSON.parse(base).length} Paare`)
  }
  // Kern direkt: schlechte Verweise und Zahlen → 0xffffffff statt Absturz
  {
    const cu = (set: (f: (k: number, n: number) => Float64Array, i: (k: number, n: number) => Int32Array) => void, nl = 2, gap = 0.2) => {
      raw.cu_prep(2, 2)
      const f = (k: number, n: number) => new Float64Array(raw.memory.buffer, raw.cu_ptr(k), n), i = (k: number, n: number) => new Int32Array(raw.memory.buffer, raw.cu_ptr(k), n)
      f(2, 2).set([1, 1]); f(4, 2).set([0.1, 0.1]); i(6, 2).set([0, 1]); i(7, 2).set([1, 2]); i(10, 2).set([1, 1]); set(f, i)
      return raw.cu_pairs(nl, gap, 0, 0) >>> 0
    }
    const BAD = 0xffffffff
    ok(cu(() => {}) === 1 && cu((_, i) => { i(6, 2)[1] = 7 }) === BAD && cu((_, i) => { i(6, 2)[1] = -1 }) === BAD && cu(f => { f(0, 2)[0] = Infinity }) === BAD && cu(f => { f(3, 2)[1] = NaN }) === BAD && cu(() => {}, 40) === BAD && cu(() => {}, 2, NaN) === BAD && cu(() => {}) === 1, 'Paarsuche in Rust weist falsche Verweise, Lagenzahl, NaN und Unendlich ab')
  }

  // ---------- Rasteraufbau ----------
  for (const [name, b] of [['1e200', plus({ b: { x: 1e200, y: 0 }, net: 2 })], ['NaN', plus({ a: { x: NaN, y: 0 }, net: 2 })], ['Bogen', plus({ m: { x: 11, y: NaN }, net: 2 })]] as [string, Board][]) {
    const [x, y] = both(() => thrown(() => buildRouteGrid(b, 1, 0.25, { d: 0.6, drill: 0.3 }))); ok(x === y && /^Verlegen nicht möglich/.test(x), `Raster, ${name}: ${x.slice(0, 90)}`)
  }
  {
    const rg = (cmd: number[], o: { nx?: number; ny?: number; nl?: number; via?: number; pitch?: number; len?: number } = {}) => {
      const p = raw.rg_cmd_buf(cmd.length); new Float64Array(raw.memory.buffer, p, cmd.length).set(cmd)
      return raw.rg_build(o.nx ?? 10, o.ny ?? 8, o.nl ?? 2, o.via ?? 0, o.pitch ?? 1, 0, 0, o.len ?? cmd.length)
    }
    const good = [[0, 0, 1, 5, 5, 2], [1, 1, 1, 1, 8, 8, 1, 10], [2, 3, 1, 3, 0, 0, 5, 0, 5, 5], [3, 4, 0], [4, 1], [5, 1, 3, 0, 0, 5, 0, 5, 5], [0, 0, 1, 5, 5, Infinity], [0, 0, 1, NaN, 5, 1]]
    const bad: [string, number[], Parameters<typeof rg>[1]?][] = [['unbekannter Befehl', [9, 0]], ['gebrochener Befehl', [0.5, 0, 1, 1, 1, 1]], ['Karte zu groß', [3, 5, 1]], ['Karte negativ', [3, -1, 1]], ['Karte NaN', [3, NaN, 1]], ['Via-Karte fehlt', [0, 2, 1, 5, 5, 2]], ['Kopie in Hilfskarte', [4, 4]], ['Kopie in fehlende Via-Karte', [4, 2]], ['eigenes Pad auf Grundkarte', [5, 3, 3, 0, 0, 5, 0, 5, 5]],
      ['Befehl abgeschnitten', [0, 0, 1, 5]], ['Punktzahl zu groß', [2, 0, 1, 4, 0, 0, 5, 0, 5, 5]], ['Punktzahl riesig', [2, 0, 1, 1e18, 0, 0]], ['Punktzahl negativ', [5, 0, -3, 0, 0]], ['Schritte 0', [1, 0, 1, 1, 8, 8, 1, 0]], ['Schritte unendlich', [1, 0, 1, 1, 8, 8, 1, Infinity]], ['Raster zu groß', [3, 0, 0], { nx: 70000, ny: 70000 }], ['Raster leer', [3, 0, 0], { nx: 0 }], ['Rastermaß 0', [3, 0, 0], { pitch: 0 }]]
    const g = good.filter(c => rg(c) !== 1), b = bad.filter(([, c, o]) => rg(c, o) !== 0)
    ok(!g.length && !b.length && rg([4, 2], { via: 1 }) === 1, `Befehlsliste: ${good.length} gültige gezeichnet, ${bad.length} ungültige abgewiesen${b.length ? ': ' + b.map(x => x[0]).join(', ') : ''}`)
    ok(rg([3, 0, 0], { len: 1e6 }) === 0, 'Länge über dem Puffer wird abgewiesen')
  }

  // ---------- Wegsuche ----------
  {
    const N = 10 * 8 * 2
    const reset = () => { new Uint8Array(raw.memory.buffer, raw.grid_buf(N), N).fill(0); new Uint8Array(raw.memory.buffer, raw.via_buf(N / 2), N / 2).fill(0); raw.pen_buf(N) }
    const a = [10, 8, 2, 1, 1, 8, 6, 1, 2, 1, 0, 9, 0, 7, 5, -1, 1e6], run = (o: Record<number, number>) => { reset(); return raw.astar(...a.map((v, i) => o[i] ?? v)) }
    const bad: Record<number, number>[] = [{ 0: 0 }, { 1: -1 }, { 2: 0 }, { 2: 40 }, { 2: 3 }, { 9: 1, 0: 9, 11: 8 }, { 10: -1 }, { 11: 10 }, { 13: 8 }, { 10: 5, 11: 4 }, { 3: -1 }, { 4: 8 }, { 5: 10 }, { 6: -2 }, { 0: 65536, 1: 65536 }]
    ok(run({}) === 9 && bad.every(o => run(o) === -2) && run({}) === 9, `Wegsuche: ${bad.length} unpassende Fenster, Punkte und Kartengrößen abgewiesen`)
    reset(); raw.pen_buf(5); ok(raw.astar(...a.map((v, i) => i === 15 ? 1 : v)) === -2, 'Aufpreis-Karte falscher Größe wird nicht still übergangen')
    // 2^30 · 2^30 · 16 ist in 64 Bit gerade 0 und passte scheinbar zu einer leeren Karte
    raw.grid_buf(0); raw.via_buf(0); raw.pen_buf(0); let huge: number | string; try { huge = raw.astar(2 ** 30, 2 ** 30, 16, ...a.slice(3, 9), 0, ...a.slice(10)) } catch (e) { huge = (e as Error).message }
    ok(huge === -2, `Raster, dessen Zellenzahl überläuft, wird abgewiesen (${huge})`)
    const g = buildRouteGrid({ ...board, tracks: [], vias: [] }, 1, 0.25, { d: 0.6, drill: 0.3 }), p = board.footprints.flatMap(f => f.pads).filter(q => q.net === 1).map(q => q.at)
    const short = { blocked: g.blocked.map(m => m.slice(0, 5)), cost: 3 }
    const [x, y] = both(() => JSON.stringify(findPath(g, p[0], ['F.Cu'], p[1], ['F.Cu', 'B.Cu'], { vias: true, penalty: short }))); ok(x === y && x !== 'null', 'unvollständige Aufpreis-Karten: gleicher Weg in Rust und TypeScript')
  }

  // ---------- Verhandelnder Router ----------
  {
    const nx = 10, ny = 8, NL = 2, N = nx * ny, A = N * NL
    // Karten hintereinander: u16 own|occ für n, t, v, w · noVia · soft · hist · ex · bund · lab · mask
    let size = 0; const room = (b: number) => { const p = size; size += Math.ceil(b / 8) * 8; return p }
    const M = { nOwn: room(2 * A), nOcc: room(2 * A), tOwn: room(2 * A), tOcc: room(2 * A), vOwn: room(2 * N), vOcc: room(2 * N), noVia: room(2 * N), soft: room(4 * A), hist: room(4 * A), ex: room(A), bund: room(4 * A), lab: room(4 * A), mask: room(A) }
    const par = [nx, NL, N, 0, nx - 1, 0, ny - 1, 8, 8, 6, 6, 0, 0, -1, 3, 1.4, 4, 20, 2, 0, 0.3, 1, 3, 0.3, 0.3, 18, M.nOwn, M.nOcc, M.tOwn, M.tOcc, M.vOwn, M.vOcc, M.noVia, -1, -1, M.soft, M.hist, M.ex, M.bund, 9, 0, 1.05]
    const k = negotiateKernel(size)!, start = new Set([nx + 1]), goal = [6 * nx + 8]
    const run = (o: Record<number, number> = {}, tree = start, goals = goal) => { try { const w = k.search(tree, goals, par.map((v, i) => o[i] ?? v)); return w === undefined ? 'abgewiesen' : w === null ? 'kein Weg' : w.length } catch (e) { return (e as Error).message } }
    const good = run(), last = size - 8
    const bad: Record<number, number>[] = [{ 0: 0 }, { 0: -1 }, { 0: 7 }, { 0: NaN }, { 1: 0 }, { 1: 40 }, { 1: 5 }, { 2: 0 }, { 2: 2 ** 31 }, { 2: N * 1000 }, { 3: -1 }, { 4: nx }, { 6: ny }, { 3: 5, 4: 4 }, { 4: NaN }, { 8: 1e9 }, { 14: 70000 }, { 15: NaN }, { 16: Infinity }, { 17: NaN }, { 18: -1 }, { 21: NaN }, { 39: NaN }, { 41: Infinity },
      ...[26, 27, 28, 29, 30, 31, 32, 35, 36, 37, 38].flatMap(i => [{ [i]: last }, { [i]: -8 }, { [i]: 4e9 }, { [i]: NaN }]), { 26: 1 }, { 35: 2 }, { 33: 0, 34: last }, { 33: 0, 34: -1 }]
    const wrong = bad.map(o => [JSON.stringify(o), run(o)]).filter(([, w]) => w !== 'abgewiesen')
    ok(good === 8 && !wrong.length && run() === 8, `Wegsuche des Routers: ${bad.length} unpassende Raster, Fenster, Kosten und Karten abgewiesen${wrong.length ? ': ' + wrong.slice(0, 4).join(' · ') : ''}`)
    ok([new Set([A]), new Set([-1])].every(t => run({}, t) === 'abgewiesen' && run({ 40: 1 }, start, [...t]) === 'abgewiesen') && run() === 8, 'Start- und Zielzellen außerhalb des Rasters werden abgewiesen')
    // Stempel und Flächenstücke schreiben: außerhalb des Blocks darf sich nichts ändern
    const all = () => new Uint8Array(k.buffer(), k.base, size), sum = () => all().reduce((s, v) => s + v, 0)
    const stamps: number[][] = [[size, 0, nx, ny, 0, 0], [last, 0, nx, ny, 0, 0], [1, 0, nx, ny, 0, 0], [0, size, nx, ny, 0, 0], [0, 4294967295, nx, ny, 0, 0], [0, 0, 0, ny, 0, 0], [0, 0, 65536, 65536, 0, 0], [0, 0, nx, ny, -1, 0], [0, 0, nx, ny, 0, N]]
    const s0 = sum(), hit = stamps.filter(([m, o, x, y, a, b]) => k.run(m, o, x, y, a, b, 1, 1) !== 0)
    ok(!hit.length && [NaN, -1].every(r => k.run(0, 0, nx, ny, 0, 0, r, 1) === 0) && sum() === s0 && k.run(M.nOcc, N, nx, ny, 0, 0, 1, 1) === 1 && sum() === s0 + 3 && k.run(M.nOcc, N, nx, ny, 0, 0, 1, -1) === 1 && sum() === s0, 'Belegung außerhalb der Karten wird nicht eingetragen')
    all().fill(1, M.mask, M.mask + A)
    const label = (own = M.nOwn, occ = M.nOcc, mask = M.mask, lab = M.lab, x = nx, y = ny, first = 1) => k.label(own, occ, mask, lab, x, y, 3, first)
    ok(label() === 2 && [label(last), label(M.nOwn, last), label(M.nOwn, M.nOcc, last), label(M.nOwn, M.nOcc, M.mask, last), label(M.nOwn, M.nOcc, M.mask, 2), label(M.nOwn, M.nOcc, M.mask, M.lab, 0), label(M.nOwn, M.nOcc, M.mask, M.lab, 65536, 65536), label(M.nOwn, M.nOcc, M.mask, M.lab, nx, ny, 0), label(M.nOwn, M.nOcc, M.mask, M.lab, nx, ny, 2 ** 31 - 2)].every(v => v === -1) && label() === 2, 'Flächenstücke: Karten außerhalb und Startnummer 0 (endlose Flutung) werden abgewiesen')
    k.free(); ok(run() === 'abgewiesen' && k.run(0, 0, nx, ny, 0, 0, 1, 1) === 0 && label() === -1, 'nach free() ist jeder Aufruf wirkungslos')
    ok([0, -1, NaN, 2e9].every(b => negotiateKernel(b) === null) && !!negotiateKernel(8), 'Speicherblock: 0, negative und unbrauchbare Größen ergeben null')
    negotiateKernel(8)?.free()
    // Lagennummern über 15 passten nicht in das halbe Byte, das sich die Herkunftslage merkt
    const many = new Mini(12, 8); many.board.copperLayers = ['F.Cu', ...Array.from({ length: 16 }, (_, i) => `In${i + 1}.Cu`), 'B.Cu']
    many.part('J1', { x: 2, y: 4 }, [{ n: '1', x: 0, y: 0, net: 'A' }]).part('J2', { x: 10, y: 4 }, [{ n: '1', x: 0, y: 0, net: 'A' }], { side: 'bottom' })
    const lay = (from: number) => () => { const b = from ? { ...many.board, footprints: [...many.board.footprints].reverse() } : many.board, r = negotiate(b, { nets: [{ net: 1, w: 0.25, wn: 0.25, via: { d: 0.6, drill: 0.3 }, narrow: 2 }], work: 1e6 }); return JSON.stringify([r.left, r.board.vias.length, [...new Set(r.board.tracks.map(t => t.layer))].sort(), r.board.tracks]) }
    for (const from of [0, 1]) { const [x, y] = both(lay(from)), [left, vias, on] = JSON.parse(x); ok(x === y && !left.length && vias === 1 && on.every((l: string) => /^[FB]\.Cu$/.test(l)), `18 Lagen, Start ${from ? 'unten' : 'oben'}: ein Via, Bahnen nur auf ${on.join(' und ')}, Rust = TypeScript`) }
  }

  // ---------- Wärme ----------
  {
    const sys = (nx: number, ny: number, m: number, o: { edge?: number; lonely?: 'zelle' | 'insel' } = {}): ThermalSystem => {
      const n = nx * ny, f = (k: number, v: (i: number) => number) => Float64Array.from({ length: k }, (_, i) => v(i))
      const s: ThermalSystem = { nx, ny, m, inside: new Uint8Array(n).fill(1), Ta: 25,
        gx: f(m * n, i => i % nx < nx - 1 ? 0.01 + 0.001 * (i % 7) : o.edge ?? 0), gy: f(m * n, i => i % n < n - nx ? 0.02 + 0.001 * (i % 5) : o.edge ?? 0), gz: f((m - 1) * n, i => 0.003 + 0.0001 * (i % 3)),
        C: f(m * n, () => 1e-3), Q: f(m * n, i => i === 5 ? 0.5 : 0), Gx: f(m * n, () => 0), T: f(m * n, () => 25), aTop: f(n, () => 1e-4), aBot: f(n, () => 1e-4), aEdge: f(m * n, () => 0), tab: f(3 * TAB_N, () => 10) }
      if (o.lonely) { // Zelle (oder 2×2 Zellen) ohne Leitwert zu den Nachbarn und ohne Wärmeabgabe, aber mit eigener Quelle
        const w = o.lonely === 'insel' ? 2 : 1, inn = (i: number, j: number) => i >= 3 && i < 3 + w && j >= 3 && j < 3 + w
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const c = j * nx + i; for (let l = 0; l < m; l++) { if (inn(i, j) !== inn(i + 1, j)) s.gx[l * n + c] = 0; if (inn(i, j) !== inn(i, j + 1)) s.gy[l * n + c] = 0 } if (inn(i, j)) { s.aTop[c] = s.aBot[c] = 0; s.Q[c] = 0.1 } }
      }
      return s
    }
    const bits = (a: Float64Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('hex')
    for (const m of [1, 2, 3, 5, 8]) for (const lonely of ['zelle', 'insel'] as const) {
      const [x, y] = both(() => { const st = stepperOf(sys(9, 8, m, { lonely })); st.residual(); const it = st.relax(1e-6); return { it, T: st.T().slice() } })
      const ref = (() => { const s = sys(9, 8, m, { lonely }); s.Q[3 * 9 + 3] = s.Q[3 * 9 + 4] = s.Q[4 * 9 + 3] = s.Q[4 * 9 + 4] = 0; const r = stepperOf(s); r.residual(); r.relax(1e-6); return r.T().slice() })()
      const good = x.T.every(Number.isFinite) && bits(x.T) === bits(y.T) && x.it === y.it, hot = Math.max(...x.T.slice(0, 3 * 9)), want = Math.max(...ref.slice(0, 3 * 9))
      ok(good && x.T.every(t => Math.abs(t) < 1e6) && Math.abs(hot - want) < 0.05 * (want - 25), `${m} Ebene(n), abgetrennte ${lonely === 'zelle' ? 'Zelle' : 'Insel'} ohne Wärmeabgabe: Rest der Platine ${hot.toFixed(2)} °C (allein ${want.toFixed(2)} °C), Rust = TypeScript`)
    }
    // Leitwerte über den Rand hinaus haben keinen Nachbarn und zählen nicht
    for (const [nx, ny, m] of [[9, 8, 2], [5, 5, 3], [1, 6, 1], [6, 1, 1]]) {
      const go = (edge: number) => () => { const st = stepperOf(sys(nx, ny, m, { edge })); st.steps(20, 0.01); const r = st.residual(); return bits(st.T().slice()) + r }
      const [x, y] = both(go(5)), [z] = both(go(0)); ok(x === y && x === z, `${nx}×${ny}, ${m} Ebene(n): Leitwerte am Rand ohne Wirkung, Rust = TypeScript`)
    }
    ok(raw.tm_prep(0, 5, 1, 100) === 0 && raw.tm_prep(5, 5, 9, 100) === 0 && raw.tm_prep(65536, 65536, 8, 100) === 0 && raw.tm_prep(5, 5, 2, 1) === 0 && raw.tm_relax(0.1) === 0 && raw.tm_prep(5, 5, 2, 100) === 1, 'Raster ohne Zellen, mit neun Ebenen oder über dem Speicher werden abgewiesen')
  }
  ok(performance.now() - t0 < 60000, `alles zusammen in ${((performance.now() - t0) / 1000).toFixed(1)} s`)
  console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
  process.exit(failed ? 1 : 0)
}
main()
