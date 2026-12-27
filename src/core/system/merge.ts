// Verbund als eine Schaltung: Bauteile und Netze aller Platinen nebeneinander, jeder Kontakt und jede Kabelader dazwischen als kleiner
// Widerstand. So rechnet der Prüfstand (review/benchState.ts) den ganzen Verbund wie eine einzige Platine, und der Strom je Kontakt fällt
// mit ab. Kupfer ist nicht dabei: Leiterbahnen prüft jede Platine für sich.
import type { Board, Footprint, Pad } from '../model'
import type { BenchLoad, BenchState } from '../review/benchState'
import { sanitizeBench } from '../review/benchState'
import { pinRating, type MateRow } from '../review/mate'
import { LINK_PROP, simPartOf, translateBoard, type LinkData } from '../sim/translate'
import { wireOf, WIRES } from './cable'
import type { Cable, PlugEnd, System } from './system'

export interface SysLink { a: PlugEnd; b: PlugEnd; rows: MateRow[]; /** kleineres Raster der beiden Stecker, mm */ pitch?: number; cable?: Cable }
/** Übergang je Steckkontakt: Datenblätter üblicher Leisten mit 2,54 mm Raster nennen höchstens 20 mΩ und 3 A */
export const CONTACT_OHM = 0.02
export interface Merged {
  board: Board
  /** Kennung der Platine im Verbund → Vorsatz in Netz- und Bauteilnamen */ tags: Map<string, string>
  /** Zustand des Prüfstands aus den Platinen, ohne eigene Angaben des Verbunds */ base: BenchState
  notes: string[]
}

/** Kurzer, eindeutiger Vorsatz aus dem Namen der Platine */
export function tagsOf(sys: Pick<System, 'boards'>): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>()
  for (const b of sys.boards) {
    const raw = (b.name ?? b.id).replace(/[^\p{L}\p{N}_.-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 20) || b.id
    let t = raw, n = 2; while (used.has(t.toLowerCase())) t = `${raw}_${n++}`
    used.add(t.toLowerCase()); out.set(b.id, t)
  }
  return out
}
export const netIn = (tag: string, net: string) => `${tag}:/${net.replace(/^\/+/, '')}`
export const refIn = (tag: string, ref: string) => `${ref}@${tag}`

/** Angaben des Prüfstands speichern sich mit der Kennung der Platine, damit ein neuer Name sie nicht verliert */
const swapNet = (n: string, m: ReadonlyMap<string, string>) => { const i = n.indexOf(':/'), t = i > 0 ? m.get(n.slice(0, i)) : undefined; return t === undefined ? n : t + n.slice(i) }
const swapRef = (r: string, m: ReadonlyMap<string, string>) => { const i = r.lastIndexOf('@'), t = i > 0 ? m.get(r.slice(i + 1)) : undefined; return t === undefined ? r : r.slice(0, i + 1) + t }
const swapBench = (s: BenchState, m: ReadonlyMap<string, string>): BenchState => ({ ...s, ...(s.sources ? { sources: Object.fromEntries(Object.entries(s.sources).map(([n, v]) => [swapNet(n, m), v])) } : {}), ...(s.loads ? { loads: s.loads.map(l => ({ ...l, net: swapNet(l.net, m), ...(l.ref ? { ref: swapRef(l.ref, m) } : {}) })) } : {}) })
const loadKey = (l: BenchLoad) => `${l.net}\n${l.ref ?? ''}`
/** Nur was vom Zustand der Platinen abweicht, gehört in die Verbund-Datei. Eine entfernte Last steht mit 0 A da. */
export function benchDiff(base: BenchState, next: BenchState | undefined, tags: ReadonlyMap<string, string>): BenchState | undefined {
  const s = next ?? {}, out: BenchState = {}, src: Record<string, number | null> = {}
  for (const [n, v] of Object.entries(s.sources ?? {})) if (base.sources?.[n] !== v) src[n] = v
  if (Object.keys(src).length) out.sources = src
  const old = new Map((base.loads ?? []).map(l => [loadKey(l), l])), now = new Set((s.loads ?? []).map(loadKey))
  const loads = [...(s.loads ?? []).filter(l => { const o = old.get(loadKey(l)); return !o || o.typ !== l.typ || o.max !== l.max }), ...[...old.values()].filter(l => !now.has(loadKey(l))).map(({ max: _, ...l }) => ({ ...l, typ: 0 }))]
  if (loads.length) out.loads = loads
  if (s.ambient !== undefined && s.ambient !== base.ambient) out.ambient = s.ambient
  return sanitizeBench(swapBench(out, new Map([...tags].map(([id, t]) => [t, id]))))
}
export function benchJoin(base: BenchState, own: BenchState | undefined, tags: ReadonlyMap<string, string>): BenchState {
  const o = own ? swapBench(own, tags) : {}, mine = new Set((o.loads ?? []).map(loadKey))
  const loads = [...(base.loads ?? []).filter(l => !mine.has(loadKey(l))), ...(o.loads ?? []).filter(l => l.typ > 0 || (l.max ?? 0) > 0)], sources = { ...base.sources, ...o.sources }
  return { ...(Object.keys(sources).length ? { sources } : {}), ...(loads.length ? { loads } : {}), ...(o.ambient ?? base.ambient) !== undefined ? { ambient: o.ambient ?? base.ambient } : {} }
}

const pad = (num: string, net: number): Pad => ({ num, type: 'thru', shape: 'circle', at: { x: 0, y: 0 }, local: { x: 0, y: 0 }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu', 'B.Cu'], net })
const de = (v: number) => String(+v.toPrecision(3)).replace('.', ',')

export function mergeSystem(sys: System, boards: ReadonlyMap<string, Board>, links: SysLink[]): Merged {
  const tags = tagsOf(sys), nets = [''], at = new Map<string, number>(), footprints: Footprint[] = [], netVolts: NonNullable<Board['netVolts']> = {}, notes: string[] = [], base: BenchState = {}
  const used = new Set(links.flatMap(l => [`${l.a.board}|${l.a.ref}`, `${l.b.board}|${l.b.ref}`])), first = [...boards.values()][0]
  const net = (id: string, n: string) => { if (!n) return 0; const name = netIn(tags.get(id)!, n); let k = at.get(name); if (k === undefined) { k = nets.length; nets.push(name); at.set(name, k) } return k }
  for (const s of sys.boards) {
    const b = boards.get(s.id), tag = tags.get(s.id)!; if (!b) { notes.push(`${s.name ?? s.id} ist nicht geladen und fehlt in der Rechnung.`); continue }
    for (const f of b.footprints) {
      if (!f.ref || used.has(`${s.id}|${f.ref}`)) continue
      // Pinnamen jetzt festhalten: Der Schaltplan der Einzelplatine und ihre Netznamen sind im Verbund nicht mehr da
      const roles = simPartOf(b, f).roles ?? {}
      footprints.push({ ...f, ref: refIn(tag, f.ref), graphics: [], texts: [], models: [], solids: undefined, pads: f.pads.map(p => ({ ...p, net: net(s.id, b.nets[p.net] ?? ''), ...(roles[p.num] ? { pin: roles[p.num] } : {}) })) })
    }
    for (const [n, v] of Object.entries(b.netVolts ?? {})) netVolts[netIn(tag, n)] = v
    const o = sanitizeBench(b.bench); if (!o) continue
    for (const [n, v] of Object.entries(o.sources ?? {})) (base.sources ??= {})[netIn(tag, n)] = v
    for (const l of o.loads ?? []) (base.loads ??= []).push({ ...l, net: netIn(tag, l.net), ...(l.ref ? { ref: refIn(tag, l.ref) } : {}) })
    if (o.ambient !== undefined) base.ambient = Math.max(base.ambient ?? -Infinity, o.ambient)
  }
  // ---------- Kontakte und Adern
  const joined: [number, number][] = []
  for (const l of links) {
    const ta = tags.get(l.a.board), tb = tags.get(l.b.board); if (!ta || !tb || !boards.has(l.a.board) || !boards.has(l.b.board)) continue
    const w = l.cable && (wireOf(l.cable.area) ?? WIRES[0]), pin = pinRating(l.pitch), wire = w ? w.ohmKm * l.cable!.len / 1e6 : 0
    const link: LinkData = w ? { ohm: wire + 2 * CONTACT_OHM, amps: Math.min(pin, w.amps), what: 'Ader', from: w.amps < pin ? `Richtwert für ${de(w.area)} mm² Litze` : 'Richtwert nach Raster des Steckers', est: `Richtwert: ${de(wire * 1000)} mΩ Litze (${de(w.area)} mm², ${de(l.cable!.len)} mm) und zwei Kontakte zu ${CONTACT_OHM * 1000} mΩ` }
      : { ohm: CONTACT_OHM, amps: pin, what: 'Kontakt', from: 'Richtwert nach Raster des Steckers', est: `Richtwert: ${CONTACT_OHM * 1000} mΩ je Steckkontakt` }
    for (const r of l.rows) {
      if (!r.a || !r.b || !r.fa.net || !r.fb?.net) continue
      const x = net(l.a.board, r.fa.net), y = net(l.b.board, r.fb.net); joined.push([x, y])
      footprints.push({ ref: `${link.what} ${l.a.ref}.${r.a}@${ta}`, value: `auf ${l.b.ref}.${r.b}@${tb}`, lib: 'Verbund:Kontakt', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: [pad('1', x), pad('2', y)], graphics: [], localGraphics: [], texts: [], models: [], props: { [LINK_PROP]: JSON.stringify(link) }, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: true, noBody: true })
    }
  }
  const board: Board = { name: sys.name, source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { ...first?.copperThickness }, outline: [], bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints, nets, warnings: [], ...(Object.keys(netVolts).length ? { netVolts } : {}) }

  // ---------- Einspeisungen: Was eine andere Platine schon speist, bekommt keine zweite Quelle
  if (joined.length) {
    const up = nets.map((_, i) => i), root = (i: number): number => up[i] === i ? i : up[i] = root(up[i])
    for (const [x, y] of joined) up[root(x)] = root(y)
    const own = base.sources ?? {}, tr = translateBoard(board), short = (n: number) => nets[n].replace(':/', ' '), idx = (name: string) => at.get(name) ?? -1
    const groups = new Map<number, { made: string[]; fed: { net: number; rank: number }[] }>(), group = (n: number) => { const g = root(n); return groups.get(g) ?? groups.set(g, { made: [], fed: [] }).get(g)! }
    for (const e of tr.netlist.elems) if (e.t === 'REG' || e.t === 'V' && !e.ref.startsWith('Quelle ')) { const n = idx(tr.netlist.nodes[e.t === 'REG' ? e.out : e.a]); if (n > 0) group(n).made.push(e.ref) }
    for (const s of tr.sources) { const n = idx(s.net); if (n > 0 && !(s.net in own)) group(n).fed.push({ net: n, rank: /Netzname/.test(s.how) ? 2 : 1 }) }
    for (const [name, v] of Object.entries(own)) { const n = idx(name); if (n > 0 && v !== null) group(n).fed.push({ net: n, rank: footprints.some(f => /^(J|P|X|CN|USB|CON|BT)\d/i.test(f.ref) && f.pads.some(p => p.net === n)) ? 0 : 3 }) }
    for (const g of groups.values()) {
      g.fed.sort((x, y) => x.rank - y.rank || x.net - y.net)
      for (const x of g.made.length ? g.fed : g.fed.slice(1)) { (base.sources ??= {})[nets[x.net]] = null; notes.push(`${short(x.net)} bekommt keine eigene Einspeisung, dort speist schon ${g.made.length ? g.made.join(', ') : short(g.fed[0].net)}.`) }
    }
  }
  return { board, tags, base, notes }
}
