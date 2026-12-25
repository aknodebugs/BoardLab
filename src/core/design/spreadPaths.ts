// Strompfade eines Leistungsteils, der nicht als Reihe an einer Kante steht (Drohnenrahmen, von Hand angeordnete Platinen):
// Die Verteilung im wirklichen Kupfer wird gelöst (current/solver.ts, Flächen, Bahnen und Vias aller Lagen). Entlang jeder
// Linie gleicher Spannung steht dann fest, wie viel Strom durch welche Kupferbreite tritt – verglichen mit der Breite nach
// IPC-2221 (10 K, Außenlage), dieselbe Grenze wie bei der Schiene in powerStage.ts.
import type { Board, Footprint } from '../model'
import { ipc2221Width } from '../checks'
import { barrelCopper } from '../current/barrel'
import { viaCurrent, viaFlowInput, type ViaFlowInput } from '../current/ampacity'
import { simulateCurrent, type CurrentResult, type CurrentTerminal } from '../current/solver'
import { GND_RE } from '../netNames'
import { padOutline } from '../geom'
import { freeWidthNet } from '../edit/pour'
import { trackFlows } from '../current/flow'
import { findPowerStage, powerPaths, stageNeed, type PowerPath, type PowerStage } from './powerStage'
import { fpId, isConnector } from './place'

/** Zellen je Netz: rund 0,3 mm Raster auf einer 90-mm-Platine; Engstellen ab 0,8 mm sind damit aufgelöst */
const CELLS = 50_000, PLATING = 0.018
const r2 = (v: number) => Math.round(v * 100) / 100

/** Steht der Leistungsteil als Reihe an einer Kante? Klemmen und Einspeisung liegen dann auf einer Linie. */
export function inLine(board: Board, st: PowerStage): boolean {
  const terms = st.channels.map(c => board.footprints.find(f => isConnector(f) && f.pads.some(p => p.net === c.out))).filter((f): f is Footprint => !!f)
  if (terms.length < 2) return true
  const inp = board.footprints.find(f => f.ref === st.inputRef), all = inp ? [...terms, inp] : terms
  return (['x', 'y'] as const).some(k => { const v = all.map(f => f.at[k]); return Math.max(...v) - Math.min(...v) < 6 })
}

export interface SpreadResult { paths: PowerPath[]; flows: ViaFlowInput; results: CurrentResult[]; /** Netze, deren Verteilung nicht gerechnet werden konnte */ failed: string[] }
// Gemerkt je Kupferstand: Beschriftung oder 3D-Modelle ändern keinen Strom, ein neues Board-Objekt mit demselben Kupfer rechnet nicht neu
interface Seen { b: Board; key: string; r: SpreadResult }
const cache = new WeakMap<Board['tracks'], Seen>()
const sameCopper = (a: Board, b: Board) => a === b || (a.vias === b.vias && a.zones === b.zones && a.nets === b.nets && a.rules === b.rules && a.copperThickness === b.copperThickness && a.footprints.length === b.footprints.length && a.footprints.every((f, i) => f.pads === b.footprints[i].pads))
const keyOf = (st: PowerStage) => JSON.stringify([st.bus, st.busAmps, st.inputRef, st.channels.map(c => [c.q, c.out, c.amps])])
const seen = (board: Board, key: string) => { const h = cache.get(board.tracks); return h?.key === key && sameCopper(h.b, board) ? h.r : undefined }

export function spreadPaths(board: Board, st: PowerStage): SpreadResult {
  const key = keyOf(st), hit = seen(board, key)
  if (hit) return hit
  const by = new Map(board.footprints.filter(f => f.ref).map(f => [f.ref, f] as const)), gnd = (n: number) => GND_RE.test(board.nets[n] ?? '')
  const pads = (f: Footprint, net: number) => f.pads.filter(p => p.net === net && p.type !== 'np_thru')
  const term = (f: Footprint, net: number, role: 'source' | 'load', amps: number): CurrentTerminal[] => { const l = pads(f, net), nums = [...new Set(l.map(p => p.num))]; return nums.map(pad => ({ ref: f.ref, pad, role, current: amps / nums.length })) }
  const plugOf = (out: number) => board.footprints.find(f => isConnector(f) && f.pads.some(p => p.net === out))
  // Einspeisung: ein Stecker, der unmittelbar an der Schiene hängt (Akku), sonst der Verpolschutz dahinter
  const direct = board.footprints.find(f => isConnector(f) && !/USB/i.test(fpId(f)) && f.pads.some(p => p.net === st.bus) && f.pads.some(p => gnd(p.net)) && !st.channels.some(c => f.pads.some(p => p.net === c.out)))
  const feed = direct ? [] : (st.feed?.refs ?? []).map(r => by.get(r)).filter((f): f is Footprint => !!f), input = direct ?? by.get(st.inputRef)
  const paths: PowerPath[] = [], results: CurrentResult[] = [], failed: string[] = [], load = st.channels.reduce((s, c) => s + c.amps, 0), total = Math.max(st.busAmps, load)
  // was die Schiene über die Kanäle hinaus führt (Elektronik), geht an den Baustein, der sonst noch an ihr hängt
  const logic = total - load > 0.05 ? board.footprints.find(f => /^U\d/.test(f.ref) && f.pads.some(p => p.net === st.bus) && f.pads.some(p => gnd(p.net))) : undefined

  const solve = (label: string, net: number, terms: CurrentTerminal[]) => {
    const name = board.nets[net]
    try {
      const r = simulateCurrent(board, name, terms, { maxCells: CELLS, copperTemp: 40, gridCheck: false })
      if (r.loads.some(l => !l.connected)) { for (const l of r.loads) if (!l.connected) paths.push({ name: `${label} → ${l.ref}: keine Verbindung`, net: name, layer: 'F.Cu', amps: r2(l.current), need: r2(stageNeed(board, 'F.Cu', l.current)), have: 0, ok: false }) }
      results.push(r); paths.push(...cuts(board, net, label, r, terms))
    } catch { failed.push(name) }
  }
  if (input) {
    const src = feed.length ? feed : [input]
    if (feed.length && st.feed) {
      const raw = st.feed.raw, w = Math.max(...board.copperLayers.filter(l => l === 'F.Cu' || l === 'B.Cu').map(l => {
        const on = (f: Footprint) => pads(f, raw).filter(p => p.type === 'thru' || p.layers.includes(l)).map(p => padOutline(p))
        return freeWidthNet(board, raw, l, board.footprints.flatMap(on), on(input), feed.flatMap(on))
      })), need = stageNeed(board, 'F.Cu', total)
      paths.push({ name: 'Klemme → Verpolschutz', net: board.nets[raw], layer: 'F.Cu', amps: r2(total), need: r2(need), have: r2(w), ok: w >= need - 0.05 })
    }
    solve('Einspeisung → Lasten', st.bus, [...src.flatMap(f => term(f, st.bus, 'source', total / src.length)), ...(logic ? term(logic, st.bus, 'load', total - load) : []), ...st.channels.flatMap(c => { const p = plugOf(c.out); return p ? term(p, st.bus, 'load', c.amps) : [] })])
    const g = input.pads.find(p => gnd(p.net))?.net
    if (g !== undefined) solve('Rückweg über Masse', g, [...term(input, g, 'source', total), ...(logic ? term(logic, g, 'load', total - load) : []), ...st.channels.flatMap(c => { const q = by.get(c.q); return q ? term(q, g, 'load', c.amps) : [] })])
  } else failed.push(board.nets[st.bus])
  // Schalter → Klemme: kurzes eigenes Netz, die freie Breite genügt
  for (const c of st.channels) {
    const q = by.get(c.q), p = plugOf(c.out); if (!q || !p) continue
    const w = Math.max(...['F.Cu', 'B.Cu'].filter(l => board.copperLayers.includes(l)).map(l => { const on = (f: Footprint) => pads(f, c.out).filter(x => x.type === 'thru' || x.layers.includes(l)).map(p => padOutline(p)), tr = board.tracks.filter(t => t.net === c.out && t.layer === l).map(strip); return freeWidthNet(board, c.out, l, [...board.footprints.flatMap(on), ...tr], on(q), on(p)) })), need = stageNeed(board, 'F.Cu', c.amps)
    paths.push({ name: `${c.q} → ${p.ref}`, net: board.nets[c.out], layer: 'F.Cu', amps: r2(c.amps), need: r2(need), have: r2(w), ok: w >= need - 0.05 })
  }
  // Nur vollständig gelöste Netze gelten als gerechnet
  const whole = results.filter(r => r.loads.every(l => l.connected)), r: SpreadResult = { paths, flows: flowInput(board, whole), results: whole, failed }
  cache.set(board.tracks, { b: board, key, r }); return r
}
/** Strom je Via und je Leiterbahnstück aus Ergebnissen der Stromverteilung */
export const flowInput = (board: Board, results: CurrentResult[]): ViaFlowInput => ({ ...viaFlowInput(board, results), tracks: new Map(trackFlows(board, results).map(f => [f.i, f.amps])) })

let lazy = false
/** Fenster: die Verteilung nie hier rechnen (rund 2 s), sondern auf das Ergebnis aus dem Hintergrund warten (keepStage) */
export const waitForStage = () => { lazy = true }
export interface StageFlow { stage: PowerStage; /** null = noch nicht gerechnet */ r: SpreadResult | null; flows: ViaFlowInput }
/** Gerechnete Verteilung eines Leistungsteils, der seinen Strom über Flächen verteilt; null = keiner da. */
export function stageFlow(board: Board): StageFlow | null {
  if (!board.zones.some(z => z.filled)) return null
  const stage = findPowerStage(board); if (!stage || inLine(board, stage) || !board.zones.some(z => z.net === stage.bus && z.filled && !z.tear)) return null
  const r = seen(board, keyOf(stage)) ?? (lazy ? null : spreadPaths(board, stage)), none: ViaFlowInput = { nets: new Set(), amps: new Map() }
  const flows = r?.flows ?? none; return { stage, r, flows: flows.nets.has(stage.bus) ? flows : { ...flows, pending: new Set([stage.bus]) } }
}
/** Ergebnis aus dem Hintergrund übernehmen */
export function keepStage(board: Board, s: StageFlow | null | undefined) { if (s?.r) cache.set(board.tracks, { b: board, key: keyOf(s.stage), r: s.r }) }
/** Zusammenführen: Eine eigene Rechnung („Strom & Wärme") geht vor, wenn sie den ganzen Netzstrom enthält */
export function mergeFlows(base: ViaFlowInput | undefined, own: ViaFlowInput | undefined): ViaFlowInput | undefined {
  if (!base || !own) return own ?? base
  return { nets: new Set([...base.nets, ...own.nets]), amps: new Map([...base.amps, ...own.amps]), tracks: new Map([...(base.tracks ?? []), ...(own.tracks ?? [])]), pending: new Set([...(base.pending ?? [])].filter(n => !own.nets.has(n))) }
}
/** Strompfade nachmessen: als Reihe an der Kante (powerStage.ts) oder an der gerechneten Verteilung */
export const stagePaths = (board: Board, st: PowerStage, ground = true): PowerPath[] => inLine(board, st) ? powerPaths(board, st, ground) : spreadPaths(board, st).paths

/** Leiterbahn als Vieleck mit runden Enden (Achteck) */
const strip = (t: Board['tracks'][number]) => { const a = Math.atan2(t.b.y - t.a.y, t.b.x - t.a.x), r = t.w / 2, end = (p: { x: number; y: number }, a0: number) => [0, 1, 2, 3, 4].map(k => ({ x: p.x + r * Math.cos(a0 + k * Math.PI / 4), y: p.y + r * Math.sin(a0 + k * Math.PI / 4) })); return [...end(t.b, a - Math.PI / 2), ...end(t.a, a + Math.PI / 2)] }

/** Engste Querschnitte: je Spannungslinie und zusammenhängendem Stück der Strom hindurch und die Kupferbreite dort */
function cuts(board: Board, net: number, label: string, r: CurrentResult, terms: CurrentTerminal[]): PowerPath[] {
  interface Cut { layer: string; amps: number; have: number; need: number; x: number; y: number }
  const all: Cut[] = [], { nx, ny, dx, ox, oy } = r
  const ends = terms.flatMap(t => board.footprints.filter(f => f.ref === t.ref).flatMap(f => f.pads.filter(p => p.num === t.pad && p.net === net).map(p => ({ x: p.at.x, y: p.at.y, r: Math.max(p.size.x, p.size.y) / 2 }))))
  // Bezugslinien so verteilt, dass jede etwa gleich viel Kupfer hinter sich lässt
  const vs: number[] = []; for (const l of r.layers) for (let i = 0; i < l.v.length; i += 3) if (!Number.isNaN(l.v[i])) vs.push(l.v[i])
  vs.sort((a, b) => a - b)
  const lo = vs[0], hi = vs[vs.length - 1], levels = new Set<number>()
  for (let k = 1; k < 48; k++) { levels.add(vs[Math.floor(vs.length * k / 48)]); levels.add(lo + (hi - lo) * k / 48) }
  // Randzellen sind nur teilweise Kupfer: Breite und Strom fallen dort im selben Maß zu groß aus. Die Summe über eine ganze
  // Spannungslinie ist aber bekannt (alles, was dahinter hängt) – daran wird beides zurückgerechnet.
  const byLevel = new Map<number, { sum: number; list: Cut[] }>(), src = Math.abs(lo) < Math.abs(hi) ? lo : hi
  for (const l of r.layers) {
    const t = board.copperThickness[l.layer] ?? 0.035, seen = new Int32Array(nx * ny).fill(-1)
    let round = 0
    for (const V of levels) {
      round++
      // Zellen oberhalb der Linie mit einem Nachbarn darunter; Strom über die gemeinsame Kante
      const edge = new Map<number, { i: number; ex: number; ey: number }>()
      for (let y = 1; y < ny - 1; y++) for (let x = 1, c = y * nx + 1; x < nx - 1; x++, c++) {
        const v = l.v[c]; if (!(v >= V)) continue
        let i = 0, ex = 0, ey = 0
        for (const [d, s] of [[1, 1], [-1, -1]] as const) { const w = l.v[c + d]; if (w < V) { i += s * (l.jx[c] + l.jx[c + d]) / 2; ex++ } }
        for (const [d, s] of [[nx, 1], [-nx, -1]] as const) { const w = l.v[c + d]; if (w < V) { i += s * (l.jy[c] + l.jy[c + d]) / 2; ey++ } }
        if (ex || ey) edge.set(c, { i, ex, ey })
      }
      for (const start of edge.keys()) {
        if (seen[start] === round) continue
        const stack = [start], part: number[] = []; seen[start] = round
        while (stack.length) { const c = stack.pop()!; part.push(c); for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const n = c + a * nx + b; if (n >= 0 && n < seen.length && seen[n] !== round && edge.has(n)) { seen[n] = round; stack.push(n) } } }
        let i = 0, ex = 0, ey = 0, sx = 0, sy = 0
        for (const c of part) { const e = edge.get(c)!; i += e.i; ex += e.ex; ey += e.ey; sx += c % nx; sy += Math.floor(c / nx) }
        const amps = Math.abs(i) * t * dx, lv = byLevel.get(V) ?? { sum: 0, list: [] }; lv.sum += amps; byLevel.set(V, lv); if (amps < 0.3) continue
        const need = stageNeed(board, l.layer, amps), at = part.map(c => ({ x: ox + (c % nx + 0.5) * dx, y: oy + (Math.floor(c / nx) + 0.5) * dx }))
        // unmittelbar am Anschluss gibt das Pad die Breite vor (wie bei freeWidth: bis zur halben nötigen Breite davor)
        if (at.every(p => ends.some(e => Math.hypot(p.x - e.x, p.y - e.y) < e.r + need / 2 + dx))) continue
        lv.list.push({ layer: l.layer, amps, have: Math.hypot(ex, ey) * dx, need, x: ox + (sx / part.length + 0.5) * dx, y: oy + (sy / part.length + 0.5) * dx })
      }
    }
  }
  for (const [V, lv] of byLevel) {
    const past = r.loads.filter(x => x.connected && x.drop >= Math.abs(V - src)).reduce((s, x) => s + x.current, 0), k = Math.min(1, Math.max(0.5, past / lv.sum))
    for (const c of lv.list) { c.amps *= k; c.have *= k; c.need = stageNeed(board, c.layer, c.amps); if (c.amps >= 0.3) all.push(c) }
  }
  const de = (v: number) => String(Math.round(v)).replace('.', ','), name = board.nets[net], out: PowerPath[] = []
  // Vias: der gerechnete Strom gegen die Hülse
  for (const v of r.vias) if (v.kind === 'via' && v.amps > viaCurrent(v.drill) + 0.05) all.push({ layer: 'Via', amps: v.amps, have: barrelCopper(v.drill, PLATING) / PLATING, need: ipc2221Width(v.amps, PLATING, 10, true), x: v.at.x, y: v.at.y })
  all.sort((a, b) => a.have / a.need - b.have / b.need)
  const kept: Cut[] = []
  for (const c of all) {
    const bad = c.have < c.need * 0.97 - 0.05
    // jede Engstelle einmal; ist alles breit genug, die drei knappsten als Beleg
    if (kept.some(k => k.layer === c.layer && Math.hypot(k.x - c.x, k.y - c.y) < 6) || (!bad && out.length >= 3)) continue
    kept.push(c); out.push({ name: `${label}, ${c.layer === 'Via' ? 'Via' : 'Stelle'} x ${de(c.x)}, y ${de(c.y)}`, net: name, layer: c.layer === 'Via' ? 'F.Cu' : c.layer, amps: r2(c.amps), need: r2(c.need), have: r2(c.have), ok: !bad, at: { x: c.x, y: c.y } })
  }
  return out
}
