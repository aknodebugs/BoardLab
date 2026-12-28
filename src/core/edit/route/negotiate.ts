// Verhandelnder Router (Prinzip PathFinder): Alle Netze suchen sich zuerst ihren besten Weg, auch durcheinander. Wo sich zwei
// in die Quere kommen, wird die Stelle von Runde zu Runde teurer, bis eines ausweicht – statt dass das zuerst verlegte Netz
// gewinnt. Danach wird jedes Netz noch einmal gegen die übrigen verlegt (kürzer, gebündelt, ohne Rücksicht auf alte Umwege).
// Gesucht wird auf Zellen mit der Laufrichtung im Zustand: Nur so lassen sich Knicke und schräge Pad-Austritte bepreisen.
import { isBanned, viaOn, type Board, type Pad, type Track, type Vec2, type Via } from '../../model'
import { limitsOf, netRules, pairClearance, rulesOf } from '../../rules'
import { analyzeCopper, netComponents } from '../copper'
import { corner45 } from '../edit'
import { buildRouteGrid, pathTracks } from '../pathfind'
import { shellAreas } from '../shell'
import { negotiateKernel } from '../../native/kernels'
import { Clearance } from './clear'
import { apartNets, farNeed } from './apart'
import { arcPoints, padOutline, pointInPoly } from '../../geom'
import type { Effort } from './effort'
import { COST, exitHints, softCosts, WISH_EXTRA } from './costs'

export interface NegNet {
  net: number
  /** Wunschbreite und schmalste Breite (Engstellen, Pad-Hals) */
  w: number; wn: number
  via: { d: number; drill: number }
  /** Aufpreis je Schritt in schmaler Breite */
  narrow: number
  /** Lagenwechsel nur ungern (Strom, den kein Via trägt) */
  viaFactor?: number
  /** Netz mit Fläche: Jedes dieser Pads braucht nur ein eigenes Via in seiner Nähe (statt einer Verbindung untereinander) */
  plane?: { at: Vec2; layer: string }[]
  /** gegossene Flächen dieses Netzes: Zerschneiden Bahnen sie in Inseln mit Pads, werden die Inseln wieder verbunden */
  fill?: { layer: string; outline: Vec2[] }[]
  /** Netz mit kleiner örtlicher Fläche: trotzdem Bahnen legen, die Füllung kann beim Verlegen zerfallen */
  noFill?: boolean
  /** Wunschabstand über dem Regelabstand (mm), Standard WISH_EXTRA: Antennenleitungen halten mehr, wo Platz ist */
  apart?: number
  /** diese Punkte verbinden statt der Pads des Netzes (gedachtes Netz, z. B. die Mitte eines Paars) */
  ends?: { at: Vec2; layer: string; /** nur in dieser Richtung (±45°) heraus oder hinein */ dir?: Vec2 }[]
}
export interface NegOptions {
  /** erste Runde: dieses Netz wird jetzt verlegt */
  onNet?: (net: number) => void
  nets: NegNet[]
  /** Rastermaß in mm (Standard 0,1; große Platinen gröber) */
  pitch?: number
  /** Aufwand für Verhandeln und Nachbessern (Einheiten von effort.ts); 80 % davon höchstens für das Verhandeln */
  work: number
  /** Gewicht der weichen Aufpreise (costs.ts), Standard 1; kleiner = mehr Freiheit, wenn sonst etwas offen bliebe */
  soft?: number
  /** gemeinsamer Zähler des ganzen Laufs */
  effort?: Effort
  rounds?: number; polish?: number
  shouldStop?: () => boolean
  onRound?: (round: number, conflicts: number, phase: 'verhandeln' | 'nachbessern') => void
  onBoard?: (b: Board) => void
}
export interface NegResult { board: Board; rounds: number; /** Netze, bei denen etwas offen blieb */ left: number[]; ms: number; stopped: boolean }

const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1], R2 = Math.SQRT2
/** Zuschlag für die Rundung: Bahnen laufen von Zellenmitte zu Zellenmitte, dazwischen fehlt höchstens p²/(4·R) */
const MARGIN = 0.012
/** Zwischen neuen Bahnen genügt weniger: Gleichlaufende liegen auf ganzen Zellen, der Abstand stimmt dort genau */
const MARGIN_NEW = 0.002
/** So viel teurer (mm) als die billigste Richtung wird eine Zelle noch weiterverfolgt (etwas mehr als ein Knick) */
const SLACK = 0.9
/** Umstrittene Zellen werden je Runde um HIST teurer, der Druck durch fremde Belegung endet bei PRESS: Das Gedächtnis muss ihn
 * überholen können, sonst streiten dieselben Netze endlos um dieselbe Stelle (an dichten Platinen ermittelt) */
const HIST = 5, PRESS = 6
/** Gewicht der Restweg-Schätzung: über 1 sucht zielstrebiger und nimmt dafür einen etwas teureren Weg in Kauf */
const AIM = 1.4, AIM_POLISH = 1.35
const r4 = (v: number) => Math.round(v * 1e4) / 1e4

interface Seg { l: number; a: number; b: number; wide: boolean }
interface Conn { segs: Seg[]; vias: number[]; /** sehr kurze Verbindung innerhalb einer Zelle, mit genauen Punkten */ stub?: { l: number; a: Vec2; b: Vec2 } }
interface Klass { half: number; /** Bohrung der Vias dieser Klasse */ bore: number; own: Uint16Array; occ: Uint16Array; rep: number; /** Lage im Speicherblock des Rechenkerns */ pOwn: number; pOcc: number }
interface Term { pads: boolean; cells: { l: number; c: number; at?: Vec2 }[] }
interface Net extends NegNet { id: number; kn: Klass; kw: Klass | null; kt: Klass; kv: Klass; terms: Term[]; pads: { at: Vec2; size: Vec2; rot: number; layers: number[]; round: boolean }[]; conns: Conn[]; open: number; axisNets: boolean }

/** Zielstrebigkeit beim Versuch, lange Schrägen und Vias zu sparen */
const AIM_ACROSS = 1.35
/** Anteil der weichen Aufpreise, solange es eng zugeht, und Anteil der Netze mit Konflikt nach der ersten Runde, ab dem es als eng gilt */
const EASE = 0.35
const CROWD = 0.4
export function negotiate(board: Board, o: NegOptions): NegResult {
  // der Speicher des Rechenkerns wird auch frei, wenn der Nutzer mittendrin abbricht (shouldStop wirft dann)
  const held: { kern?: ReturnType<typeof negotiateKernel> } = {}
  try { return run(board, o, held) } finally { held.kern?.free() }
}
function run(board: Board, o: NegOptions, held: { kern?: ReturnType<typeof negotiateKernel> }): NegResult {
  const t0 = Date.now(), rules = rulesOf(board), nr = netRules(board, rules), L = board.copperLayers, NL = L.length, bb = board.bbox
  const W = bb.maxX - bb.minX, H = bb.maxY - bb.minY, P = Math.max(o.pitch ?? 0.1, Math.sqrt(W * H / 1.4e6))
  const area = { ...bb, pitch: P, margin: Math.max(MARGIN, P * P) }
  const nx = Math.max(1, Math.ceil(W / P)), ny = Math.max(1, Math.ceil(H / P)), N = nx * ny, x0 = bb.minX, y0 = bb.minY, G0 = { pitch: P, x0, y0, nx, ny }
  const cell = (p: Vec2) => Math.min(ny - 1, Math.max(0, Math.floor((p.y - y0) / P))) * nx + Math.min(nx - 1, Math.max(0, Math.floor((p.x - x0) / P)))
  const at = (c: number): Vec2 => ({ x: r4(x0 + (c % nx + 0.5) * P), y: r4(y0 + (Math.floor(c / nx) + 0.5) * P) })
  const li = (l: string) => L.indexOf(l)
  const stopped = () => !!o.shouldStop?.()
  let halted = false

  // ---------- Klassen: Netze gleicher Breite und gleichen Abstands teilen sich Sperr- und Belegungskarte ----------
  // own: 0 frei, 1 für alle gesperrt, n+2 nur für andere als Netz n gesperrt (dessen eigenes Kupfer)
  // Netze einer USB-Buchse dürfen unter ihre Schale, alle anderen nicht: eigene Klasse, die Karte kennt nur „für alle" und „außer für eines"
  const shells = shellAreas(board).filter(s => o.nets.some(d => s.nets.has(d.net)))
  // Getrennte Seiten ebenso: Was die eine Seite sperrt, ist für die andere das eigene Kupfer
  const wall = limitsOf(rules, board).viaToTrack
  const iso = apartNets(board), needFar = (a: number, b: number) => farNeed(iso, nr, a, b, rules.clearance), anyFar = iso.size > 0 || nr.some(r => r?.allLayers)
  const klasses = new Map<string, Klass>(), rn = (n: number) => { const r = nr[n]; return `${iso.get(n) ?? ''}|${shells.map(s => s.nets.has(n) ? 1 : 0).join('')}|${r?.cls ?? ''}|${r?.clearance ?? rules.clearance}|${r?.pair ? n : ''}|${r?.current ?? ''}` }
  // Abbruch schon beim Rasteraufbau: unverändert zurück
  let dead = false; const quit = (): NegResult => ({ board, rounds: 0, left: o.nets.map(x => x.net), ms: Date.now() - t0, stopped: true })
  /** Kupfer, das über alle Lagen Abstand zu Netz n verlangt, liegt für das Raster auf jeder Lage (Pads: unten bei block) */
  const acrossAll = (n: number): Board => {
    const all = <T extends { net: number; layer: string }>(l: T[]) => l.flatMap(t => needFar(n, t.net) > 0 && li(t.layer) >= 0 ? L.map(layer => ({ ...t, layer })) : [t])
    return { ...board, tracks: all(board.tracks), vias: board.vias.map(v => v.span && needFar(n, v.net) > 0 ? { ...v, span: undefined } : v), zones: all(board.zones.filter(z => z.pour === undefined || board.pours?.[z.pour]?.firm)) }
  }
  const build = (key: string, half: number, via: { d: number; drill: number } | null, nets: number[], hard: boolean): Klass => {
    const M = via ? N : N * NL, own = new Uint16Array(M), maps: { n: number; m: Uint8Array[] }[] = []
    let all: Uint8Array[] | null = null
    const grid = (n: number) => { const g = buildRouteGrid(anyFar ? acrossAll(n) : board, n, via ? rules.trackWidth : half * 2, via ?? undefined, 1e9, hard && !via, area); return (via ? [g.viaBlocked!] : g.blocked).map(m => m.slice(0, N)) }
    // „für alle gesperrt" = gesperrt für irgendeines: zwei Netze genügen, jedes sperrt das Kupfer des anderen
    for (const n of nets) { if (dead ||= stopped()) break; const m = grid(n); maps.push({ n, m }); if (!all) all = m.map(x => x.slice()); else if (maps.length === 2) all.forEach((x, l) => { for (let c = 0; c < N; c++) x[c] |= m[l][c] }) }
    if (all) all.forEach((x, l) => { for (let c = 0; c < N; c++) if (x[c]) own[l * N + c] = 1 })
    if (nets.length > 1) for (const { n, m } of maps) m.forEach((x, l) => { const off = l * N; for (let c = 0; c < N; c++) if (own[off + c] && !x[c]) own[off + c] = n + 2 })
    const k: Klass = { half, bore: via?.drill ?? 0, own, occ: new Uint16Array(0), rep: nets[0], pOwn: 0, pOcc: 0 }
    klasses.set(key, k); return k
  }
  const want = new Map<string, { half: number; via: { d: number; drill: number } | null; nets: number[]; hard: boolean }>()
  const ask = (n: number, kind: string, half: number, via: { d: number; drill: number } | null, hard: boolean) => { const key = `${kind}${half.toFixed(4)}|${via?.drill ?? ''}|${rn(n)}`, e = want.get(key); if (e) e.nets.push(n); else want.set(key, { half, via, nets: [n], hard }); return key }
  const defs = o.nets.map(d => ({ d, kn: ask(d.net, 'n', d.wn / 2, null, true), kw: d.w > d.wn + 1e-6 ? ask(d.net, 'w', d.w / 2, null, false) : '', kt: ask(d.net, 't', d.wn / 2 + (d.apart ?? WISH_EXTRA), null, false), kv: ask(d.net, 'v', d.via.d / 2, d.via, false) }))
  for (const [k, v] of want) { build(k, v.half, v.via, v.nets, v.hard); if (dead) return quit() }
  /** Klassen mit nur einem Netz: dort heißt 0 „frei für dieses Netz" */
  const nets1 = new Set([...want].filter(([, v]) => v.nets.length === 1).map(([k]) => k))
  // Enden mit Richtung: ringsum sperren bis auf den Keil davor, sonst kommt der Weg spitzwinklig an
  for (const { d, kn } of defs) for (const e of d.ends ?? []) if (e.dir) {
    const own = klasses.get(kn)!.own, l = li(e.layer), c0 = cell(e.at), x0 = c0 % nx, y0 = (c0 - x0) / nx, R = Math.ceil((d.wn + 0.3) / P)
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const x = x0 + i, y = y0 + j, f = i * e.dir.x + j * e.dir.y, q = Math.abs(i * e.dir.y - j * e.dir.x)
      if ((i || j) && x >= 0 && y >= 0 && x < nx && y < ny && i * i + j * j <= R * R && f < q - 1e-6) own[l * N + y * nx + x] = 1
    }
  }
  // Gassen aus eng stehenden Pads: Reicht der Abstand nur genau auf der Pad-Achse, schließt das Raster das Pad ein. Solche
  // Zellen gerade vor dem Pad gibt die genaue Rechnung frei; die Bahn wird danach auf die Achse gezogen (alignPads).
  const cl = new Clearance(board)
  for (const { d, kn } of defs) if (!d.ends) {
    if (stopped()) return quit()
    const own = klasses.get(kn)!.own, id = d.net + 2
    for (const f of board.footprints) for (const p of f.pads) {
      if (p.net !== d.net || p.type !== 'smd' || p.shape === 'circle' || Math.abs(p.rot % 90) > 0.1) continue
      const r = Math.abs(p.rot % 180) > 45, hx = (r ? p.size.y : p.size.x) / 2, hy = (r ? p.size.x : p.size.y) / 2, long = Math.max(hx, hy)
      for (const ln of p.layers) { const l = li(ln); if (l < 0) continue; for (const u of hx > hy * 1.2 ? [[1, 0], [-1, 0]] : hy > hx * 1.2 ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        // meist ist der Weg heraus schon im Raster frei
        let shut = false; for (let k = 0; k <= long + P && !shut; k += P / 2) shut = own[l * N + cell({ x: p.at.x + u[0] * k, y: p.at.y + u[1] * k })] === 1
        if (!shut) continue
        for (let k = 0; k <= long + 0.8; k += P / 2) {
          const q = { x: p.at.x + u[0] * k, y: p.at.y + u[1] * k }, i = l * N + cell(q)
          if (k > long && own[i] === 0) break
          if (!cl.free(ln, p.at, q, d.wn, d.net)) break
          if (own[i] === 1 || nets1.has(kn)) own[i] = nets1.has(kn) ? 0 : id
        }
      } }
    }
  }
  // getrennte Eingangsseite: Pads der anderen Seite sperren auf allen Lagen
  // Auch Zellen, die nur für ein einzelnes Netz frei sind (dicht um seine eigenen Pads), gehören dazu – außer im Pad selbst,
  // sonst käme das Netz dort nicht mehr los
  const inOwn = (l: number, c: number, net: number) => { const q = at(c); return board.footprints.some(f => f.pads.some(p => p.net === net && Math.abs(p.at.x - q.x) + Math.abs(p.at.y - q.y) < p.size.x + p.size.y && layersOf(p).includes(l) && pointInPoly(q.x, q.y, padOutline(p)))) }
  const closed = (own: Uint16Array, l: number, c: number, net: number) => { const v = own[l * N + c]; return v === 0 || v > 1 && needFar(v - 2, net) > 0 && !inOwn(l, c, v - 2) }
  if (anyFar) for (const [key, k] of klasses) {
    const block = (ls: Set<number>, x0: number, y0: number, x1: number, y1: number, net: number) => {
      const r = needFar(k.rep, net) + k.half, a = cell({ x: x0 - r, y: y0 - r }), b = cell({ x: x1 + r, y: y1 + r })
      for (let y = Math.floor(a / nx); y <= Math.floor(b / nx); y++) for (let x = a % nx; x <= b % nx; x++) {
        const c = y * nx + x, q = at(c), dx = Math.max(x0 - q.x, 0, q.x - x1), dy = Math.max(y0 - q.y, 0, q.y - y1); if (dx * dx + dy * dy >= r * r) continue
        if (key[0] === 'v') { const v = k.own[c]; if (v === 0 || v > 1 && needFar(v - 2, net) > 0) k.own[c] = 1 } else for (let l = 0; l < NL; l++) if (!ls.has(l) && closed(k.own, l, c, net)) k.own[l * N + c] = 1
      }
    }
    for (const f of board.footprints) for (const p of f.pads) if (needFar(p.net, k.rep) > 0) { const o = padOutline(p), xs = o.map(v => v.x), ys = o.map(v => v.y); block(new Set(layersOf(p)), Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), p.net) }
  }
  const trackK = [...klasses].filter(([k]) => k[0] !== 'v').map(([, k]) => k), viaK = [...klasses].filter(([k]) => k[0] === 'v').map(([, k]) => k)

  // ---------- Netze: Kupferstücke, die zu verbinden sind ----------
  const nets: Net[] = []
  for (const { d, kn, kw, kt, kv } of defs) {
    const n = d.net, comps = [...(netComponents(analyzeCopper(d.noFill ? { ...board, zones: board.zones.filter(z => z.pour === undefined || board.pours?.[z.pour]?.firm) } : board, 0, false, undefined, false, undefined, n)).get(n)?.values() ?? [])]
    const mine: { at: Vec2; ls: number[] }[] = [], pads: Net['pads'] = []
    for (const f of board.footprints) for (const p of f.pads) if (p.net === n && p.type !== 'np_thru') { const ls = layersOf(p); mine.push({ at: p.at, ls }); if (ls.length) pads.push({ at: p.at, size: p.size, rot: p.rot, layers: ls, round: p.type === 'thru' || p.shape === 'circle' }) }
    for (const v of board.vias) if (v.net === n) mine.push({ at: v.at, ls: viaLs(v) })
    const same = (p: Vec2, q: Vec2) => Math.abs(p.x - q.x) < 0.002 && Math.abs(p.y - q.y) < 0.002
    const terms = comps.map((c): Term => {
      const cells = new Map<number, Term['cells'][number]>(), put = (l: number, k: number, at?: Vec2) => cells.set(l * N + k, { l, c: k, at })
      for (const p of c.pts) for (const m of mine) if (same(m.at, p)) for (const l of m.ls) put(l, cell(p), p)
      for (const t of board.tracks) if (t.net === n && li(t.layer) >= 0 && c.pts.some(p => same(p, t.a) || same(p, t.b))) for (const c of trackCells(t)) put(li(t.layer), c)
      return { pads: c.pads, cells: [...cells.values()] }
    }).filter(t => t.cells.length && t.pads)
    const given = d.plane ?? d.ends
    if (given) { terms.length = 0; for (const p of given) terms.push({ pads: true, cells: [{ l: li(p.layer), c: cell(p.at) }] }) }
    if (terms.length < (d.plane ? d.fill?.length ? 0 : 1 : 2)) continue
    nets.push({ ...d, id: n + 2, kn: klasses.get(kn)!, kw: kw ? klasses.get(kw)! : null, kt: klasses.get(kt)!, kv: klasses.get(kv)!, terms, pads, conns: [], open: 0, axisNets: true })
  }
  function viaLs(v: Via) { return L.flatMap((l, i) => viaOn(v, l, board) ? [i] : []) }
  /** Zellen unter einer vorhandenen Bahn, auch entlang eines Bogens */
  function trackCells(t: Track): number[] {
    const q = t.m ? arcPoints(t.a, t.m, t.b, 0.1) : [t.a, t.b]
    return q.slice(1).flatMap((b, j) => { const a = q[j], k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / P)); return Array.from({ length: k + 1 }, (_, i) => cell({ x: a.x + (b.x - a.x) * i / k, y: a.y + (b.y - a.y) * i / k })) })
  }
  function layersOf(p: Pad) { return p.type === 'thru' ? L.map((_, i) => i) : p.layers.map(li).filter(i => i >= 0) }
  if (!nets.length) return { board, rounds: 0, left: [], ms: Date.now() - t0, stopped: false }

  // Alle Karten liegen in einem Block: im Speicher des Rechenkerns, wenn es ihn gibt, sonst in einem gewöhnlichen Puffer.
  // Wächst der Speicher des Kerns, gelten alte Sichten nicht mehr – `bind` legt sie neu an.
  const all = [...klasses.values()], soft0 = softCosts(board, G0)
  if (o.soft !== undefined) for (let i = 0; i < soft0.length; i++) soft0[i] *= o.soft
  let size = 0; const room = (bytes: number) => { const p = size; size += Math.ceil(bytes / 8) * 8; return p }
  for (const k of all) { k.pOwn = room(k.own.length * 2); k.pOcc = room(k.own.length * 2) }
  const pSoft = room(4 * N * NL), pHist = room(4 * N * NL), pNoVia = room(2 * N), pEx = room(N * NL), pBund = room(4 * N * NL), planes = nets.filter(t => t.plane && t.fill?.length), pLab = planes.length ? room(4 * N * NL) : 0, pMask = planes.map(() => room(N * NL))
  const kern = held.kern = negotiateKernel(size), plain = kern ? null : new ArrayBuffer(size)
  let soft: Float32Array, hist: Float32Array, noVia: Uint16Array, ex: Uint8Array, /** Bündelung: je Achse (0 waagerecht, 1 ↘, 2 senkrecht, 3 ↗) und Zelle, wie viele Bahnen daneben gleich laufen */ bund: Uint8Array
  let lab: Int32Array, mask: Uint8Array[] = []
  let buf: ArrayBufferLike | null = null
  const bind = () => {
    const b = kern ? kern.buffer() : plain!; if (b === buf) return
    buf = b; const o0 = kern ? kern.base : 0
    for (const k of all) { k.own = new Uint16Array(b, o0 + k.pOwn, lens.get(k)!); k.occ = new Uint16Array(b, o0 + k.pOcc, lens.get(k)!) }
    soft = new Float32Array(b, o0 + pSoft, N * NL); hist = new Float32Array(b, o0 + pHist, N * NL); noVia = new Uint16Array(b, o0 + pNoVia, N); ex = new Uint8Array(b, o0 + pEx, N * NL); bund = new Uint8Array(b, o0 + pBund, 4 * N * NL)
    if (planes.length) { lab = new Int32Array(b, o0 + pLab, N * NL); mask = pMask.map(p => new Uint8Array(b, o0 + p, N * NL)) }
  }
  const lens = new Map(all.map(k => [k, k.own.length])), owns = all.map(k => k.own)
  bind(); all.forEach((k, i) => k.own.set(owns[i])); soft!.set(soft0)

  // ---------- Belegung ein- und austragen ----------
  /** alle Zellen im Abstand R (Zellen) um die gerade Strecke a–b */
  const runTs = (m: Uint16Array, off: number, a: number, b: number, R: number, d: number) => {
    let ax = a % nx, ay = (a - ax) / nx, bx = b % nx, by = (b - bx) / nx
    if (ay > by) { let h = ax; ax = bx; bx = h; h = ay; ay = by; by = h }
    const s = by === ay ? 0 : (bx - ax) / (by - ay), k = R * Math.SQRT1_2, lx = Math.min(ax, bx), hx = Math.max(ax, bx)
    for (let y = Math.max(0, Math.ceil(ay - R)), y1 = Math.min(ny - 1, Math.floor(by + R)); y <= y1; y++) {
      let lo: number, hi: number
      if (by === ay) { const q = Math.sqrt(Math.max(0, R * R - (y - ay) * (y - ay))); lo = lx - q; hi = hx + q }
      else {
        // Rand der Kapsel: die Stelle auf der Strecke, die von dieser Zeile aus am weitesten nach links bzw. rechts reicht
        const c0 = Math.max(ay, y - R), c1 = Math.min(by, y + R), yl = Math.min(c1, Math.max(c0, s ? y - s * k : y)), yh = Math.min(c1, Math.max(c0, s ? y + s * k : y))
        lo = ax + s * (yl - ay) - Math.sqrt(Math.max(0, R * R - (y - yl) * (y - yl))); hi = ax + s * (yh - ay) + Math.sqrt(Math.max(0, R * R - (y - yh) * (y - yh)))
      }
      for (let i = off + y * nx + Math.max(0, Math.ceil(lo - 1e-9)), e = off + y * nx + Math.min(nx - 1, Math.floor(hi + 1e-9)); i <= e; i++) m[i] += d
    }
  }
  /** occ-Karte einer Klasse (oder die Via-Sperre) um eine Strecke herum ändern */
  const stampRun = (k: Klass | null, off: number, a: number, b: number, R: number, d: number) => { if (!kern?.run(k ? k.pOcc : pNoVia, off, nx, ny, a, b, R, d)) runTs(k ? k.occ : noVia, off, a, b, R, d) }
  const putBund = (off: number, d: number, x: number, y: number) => { if (x >= 0 && y >= 0 && x < nx && y < ny) { const i = off + y * nx + x; if (d > 0 ? bund[i] < 255 : bund[i] > 0) bund[i] += d } }
  const stampBund = (s: Seg, half: number, d: number) => {
    if (s.a === s.b) return
    const ax = s.a % nx, ay = (s.a - ax) / nx, bx = s.b % nx, by = (s.b - bx) / nx, n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)), ux = Math.sign(bx - ax), uy = Math.sign(by - ay)
    if (n * P < 0.6) return
    const diag = ux !== 0 && uy !== 0, axis = uy === 0 ? 0 : ux === 0 ? 2 : ux === uy ? 1 : 3, off = (axis * NL + s.l) * N
    const from = (half + rules.clearance + rules.trackWidth / 2) / P - 0.5, to = from + 0.28 / P
    for (let i = 0; i <= n; i++) {
      const x = ax + ux * i, y = ay + uy * i
      if (!diag) { for (let k = Math.ceil(from); k <= to; k++) { putBund(off, d, x - uy * k, y + ux * k); putBund(off, d, x + uy * k, y - ux * k) } }
      else for (let k = Math.ceil(from / R2); k <= to / R2 + 0.5; k++) { putBund(off, d, x - uy * k, y + ux * k); putBund(off, d, x + uy * k, y - ux * k); if (i < n) { putBund(off, d, x - uy * k + ux, y + ux * k); putBund(off, d, x + uy * k + ux, y - ux * k) } }
    }
  }
  const stamp = (t: Net, d: 1 | -1) => {
    bind()
    for (const k of trackK) { const far = needFar(k.rep, t.net) > 0, c = pairClearance(nr, k.rep, t.net, rules.clearance) + MARGIN_NEW; for (const cn of t.conns) { for (const s of cn.segs) for (let l = far ? 0 : s.l; l < (far ? NL : s.l + 1); l++) stampRun(k, l * N, s.a, s.b, ((s.wide ? t.w : t.wn) / 2 + c + k.half) / P, d); for (const v of cn.vias) for (let l = 0; l < NL; l++) stampRun(k, l * N, v, v, (Math.max(t.via.d / 2 + c, t.via.drill / 2 + wall) + k.half) / P, d) } }
    for (const k of viaK) { const c = pairClearance(nr, k.rep, t.net, rules.clearance) + MARGIN_NEW; for (const cn of t.conns) { for (const s of cn.segs) stampRun(k, 0, s.a, s.b, ((s.wide ? t.w : t.wn) / 2 + Math.max(c + k.half, k.bore / 2 + wall)) / P, d); for (const v of cn.vias) stampRun(k, 0, v, v, Math.max(t.via.d / 2 + c + k.half, t.via.drill / 2 + 0.3 + Math.max(0.25, k.bore / 2)) / P, d) } }
    for (const cn of t.conns) for (const s of cn.segs) stampBund(s, (s.wide ? t.w : t.wn) / 2, d)
  }
  const eachCell = (s: Seg, f: (c: number) => void) => { const ax = s.a % nx, ay = (s.a - ax) / nx, bx = s.b % nx, by = (s.b - bx) / nx, n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)), st = Math.sign(by - ay) * nx + Math.sign(bx - ax); for (let i = 0, c = s.a; i <= n; i++, c += st) f(c) }
  /** Zellen, an denen Netz t (selbst ausgetragen) mit anderen kollidiert */
  const conflicts = (t: Net, f?: (l: number, c: number) => void): number => {
    bind(); let n = 0
    for (const cn of t.conns) { for (const s of cn.segs) { const k = s.wide && t.kw ? t.kw : t.kn; eachCell(s, c => { if (k.occ[s.l * N + c]) { n++; f?.(s.l, c) } }) } for (const v of cn.vias) if (t.kv.occ[v]) { n++; for (let l = 0; l < NL; l++) f?.(l, v) } }
    return n
  }

  // ---------- Suche ----------
  // Zustand = (Lage, Zelle, Laufrichtung 0–7, 8 = steht); Arbeitsfelder nur so groß wie das Suchfenster
  let cap = 0, gs = new Float32Array(0), from = new Uint16Array(0), ep = new Uint16Array(0), epoch = 0, low = new Float32Array(0), lowEp = new Uint16Array(0)
  const BK = 1 << 16, head = new Int32Array(BK).fill(-1); let pn = 0, pState = new Int32Array(1 << 18), pNext = new Int32Array(1 << 18)
  const bendC = [0, COST.bend / P, COST.corner / P], exD = COST.exitDiag / P * 0.3, exS = COST.exitSide / P * 0.3
  let pf = 0.6, hard = false, polishing = false, work = 0, diagF = COST.diag, viaF = 1, aim = AIM_POLISH
  /** Von beiden Seiten abwechselnd fluten: Ist eine Seite eingeschlossen, gibt es keinen Weg (wie ng_search in native/kernels/src/negotiate.rs) */
  const linked = (t: Net, from: Iterable<number>, to: Iterable<number>, wx0: number, wx1: number, wy0: number, wy1: number): boolean => {
    const side = new Uint8Array(N * NL), q: number[][] = [[], []], pos = [0, 0], own = t.kn.own, occ = t.kn.occ, vo = t.kv.own, vc = t.kv.occ, id = t.id
    const cost = (n: number) => { work += n; o.effort?.add(n) }
    let met = false
    ;[from, to].forEach((l, w) => { for (const c of l) { const u = c % N, x = u % nx, y = (u - x) / nx; if (x < wx0 || x > wx1 || y < wy0 || y > wy1) continue; if (side[c] === 2 - w) met = true; if (!side[c]) { side[c] = w + 1; q[w].push(c) } } })
    while (!met) for (let w = 0; w < 2; w++) for (let r = 0; r < 64; r++) {
      if (pos[w] >= q[w].length) return false
      const i = q[w][pos[w]++], c = i % N, l = (i - c) / N, x = c % nx, y = (c - x) / nx; cost(0.25)
      for (let d = 0; d < 8 + NL; d++) {
        let j: number
        if (d < 8) { const X = x + DX[d], Y = y + DY[d]; if (X < wx0 || X > wx1 || Y < wy0 || Y > wy1) continue; j = l * N + Y * nx + X } else { if (d - 8 === l || (vo[c] !== 0 && vo[c] !== id) || noVia[c] || (hard && vc[c] !== 0)) continue; j = (d - 8) * N + c }
        if (side[j] === w + 1) continue
        if (side[j]) return true
        if ((own[j] !== 0 && own[j] !== id) || (hard && occ[j] !== 0)) continue
        side[j] = w + 1; q[w].push(j)
      }
    }
    return true
  }
  const tree = new Set<number>(), joined = new Set<number>()
  /** ein Ziel ansteuern; liefert die Zellenfolge (Lage·N + Zelle) oder null */
  const search = (t: Net, goal: Term | null, margin: number): number[] | null => {
    // ohne Ziel (Flächennetz): fertig, sobald ein Via gesetzt ist oder der Weg auf schon Angebundenes trifft
    const near = !goal; if (!goal) goal = { pads: false, cells: [...tree].map(s => ({ l: Math.floor(s / N), c: s % N })) }
    const startL = near ? goal.cells[0].l : -1
    let gx0 = nx, gx1 = 0, gy0 = ny, gy1 = 0; const goals = new Set<number>()
    if (near) for (const g of joined) goals.add(g)
    for (const q of goal.cells) { const x = q.c % nx, y = (q.c - x) / nx; if (!near) goals.add(q.l * N + q.c); gx0 = Math.min(gx0, x); gx1 = Math.max(gx1, x); gy0 = Math.min(gy0, y); gy1 = Math.max(gy1, y) }
    let wx0 = gx0, wx1 = gx1, wy0 = gy0, wy1 = gy1
    // Fenster: Ziel und die ihm nächsten Punkte des Baums
    let bd = Infinity, bx = gx0, by = gy0
    const hd = (x: number, y: number) => { if (near) return 0; const dx = x < gx0 ? gx0 - x : x > gx1 ? x - gx1 : 0, dy = y < gy0 ? gy0 - y : y > gy1 ? y - gy1 : 0; return dx > dy ? dx + 0.41421356 * dy : dy + 0.41421356 * dx }
    for (const s of tree) { const c = s % N, x = c % nx, y = (c - x) / nx, d = hd(x, y); if (d < bd) { bd = d; bx = x; by = y } }
    const m = Math.ceil(margin / P + bd * 0.35)
    wx0 = Math.max(0, Math.min(wx0, bx) - m); wx1 = Math.min(nx - 1, Math.max(wx1, bx) + m); wy0 = Math.max(0, Math.min(wy0, by) - m); wy1 = Math.min(ny - 1, Math.max(wy1, by) + m)
    // weite Wege zielstrebiger suchen: Das Feld wächst sonst mit dem Quadrat der Entfernung
    const HW = polishing ? aim : AIM + 0.5 * Math.min(1, Math.max(0, (bd * P - 25) / 75))
    if (kern) {
      const g = near ? [...joined] : [...goals], kn = t.kn, kw = t.kw, kv = t.kv, kt = t.kt
      const p = kern.search(tree, g, [nx, NL, N, wx0, wx1, wy0, wy1, gx0, gx1, gy0, gy1, near ? 1 : 0, hard ? 1 : 0, startL, t.id, HW, pf * 6, COST.via * viaF * (t.viaFactor ?? 1) / P, t.narrow, polishing && t.apart === undefined ? COST.alone : 0, t.apart === undefined ? COST.tight : COST.tightRf,
        bendC[1], bendC[2], exD, exS, pf * 30, kn.pOwn, kn.pOcc, kt.pOwn, kt.pOcc, kv.pOwn, kv.pOcc, pNoVia, kw ? kw.pOwn : -1, kw ? kw.pOcc : -1, pSoft, pHist, pEx, pBund, SLACK / P, hard || margin > 6 ? 1 : 0, diagF])
      const w = kern.work(); work += w; o.effort?.add(w)
      bind(); if (p !== undefined) return p // sonst hat der Kern abgelehnt: dieselbe Suche hier
    }
    if ((hard || margin > 6) && !near && !linked(t, tree, goals, wx0, wx1, wy0, wy1)) return null
    const ww = wx1 - wx0 + 1, wh = wy1 - wy0 + 1, wn = ww * wh, S = wn * NL * 9
    if (S > cap) { cap = S; gs = new Float32Array(S); from = new Uint16Array(S); ep = new Uint16Array(S); low = new Float32Array(S / 9); lowEp = new Uint16Array(S / 9); epoch = 0 }
    if (epoch >= 32700) { ep.fill(0); lowEp.fill(0); epoch = 0 }
    epoch++; const OPEN = epoch * 2, DONE = OPEN + 1
    head.fill(-1); pn = 0; let cur = BK, live = 0
    const push = (f: number, k: number) => { if (pn === pState.length) { const a = new Int32Array(2 * pn), b = new Int32Array(2 * pn); a.set(pState); b.set(pNext); pState = a; pNext = b } const i = Math.floor(f * 2); if (i < cur) cur = i; const h = i & (BK - 1); pState[pn] = k; pNext[pn] = head[h]; head[h] = pn++; live++ }
    let base = Infinity
    for (const s of tree) { const l = Math.floor(s / N), c = s - l * N, x = c % nx, y = (c - x) / nx; if (x < wx0 || x > wx1 || y < wy0 || y > wy1) continue; const k = ((l * wn + (y - wy0) * ww + x - wx0) * 9 + 8); gs[k] = 0; from[k] = 0; ep[k] = OPEN; const f = HW * hd(x, y); base = Math.min(base, f); push(f, k) }
    if (!live) return null
    cur = Math.floor(base * 2)
    const kn = t.kn, kw = t.kw, kv = t.kv, kt = t.kt, id = t.id, nOwn = kn.own, nOcc = kn.occ, tOwn = kt.own, tOcc = kt.occ, wOwn = kw?.own, wOcc = kw?.occ, vOwn = kv.own, vOcc = kv.occ
    const occC = pf * 6, viaC = COST.via * viaF * (t.viaFactor ?? 1) / P, narrow = t.narrow, alone = polishing && t.apart === undefined ? COST.alone : 0, tight = t.apart === undefined ? COST.tight : COST.tightRf, bnd = NL * N, slack = SLACK / P
    const DIAG = R2 * diagF
    let end = -1
    while (live > 0) {
      let h = cur & (BK - 1); while (head[h] < 0) { cur++; h = cur & (BK - 1) }
      const it = head[h]; head[h] = pNext[it]; live--
      const k = pState[it]; if (ep[k] === DONE) continue; ep[k] = DONE; work++; o.effort?.add(1)
      const d0 = k % 9, sc = (k - d0) / 9, l = Math.floor(sc / wn), wc = sc - l * wn, xx = wc % ww, yy = (wc - xx) / ww, x = xx + wx0, y = yy + wy0, c = y * nx + x, lN = l * N, g0 = gs[k]
      if (goals.has(lN + c) || (near && l !== startL)) { end = k; break }
      const e0 = ex[lN + c]
      for (let d = 0; d < 8; d++) {
        let turn = 0; if (d0 < 8) { turn = d > d0 ? d - d0 : d0 - d; if (turn > 4) turn = 8 - turn; if (turn > 2) continue }
        const X = x + DX[d], Y = y + DY[d]; if (X < wx0 || X > wx1 || Y < wy0 || Y > wy1) continue
        const i = lN + Y * nx + X, no = nOwn[i]; if (no !== 0 && no !== id) continue
        let u = 1 + soft[i] + hist[i]
        const occ = nOcc[i] !== 0
        if (wOwn) {
          const wo = wOwn[i], wf = wo === 0 || wo === id
          if (!wf) { u += narrow; if (occ) { if (hard) continue; u += occC } }
          else if (wOcc![i] !== 0) { if (hard) { if (occ) continue; u += narrow } else u += occ ? occC : Math.min(narrow, occC) }
        } else if (occ) { if (hard) continue; u += occC }
        const to = tOwn[i]; if ((to !== 0 && to !== id) || tOcc[i] !== 0) u += tight
        if (alone && bund[(d & 3) * bnd + i] === 0) u += alone
        let g = g0 + (d & 1 ? DIAG : 1) * u + bendC[turn]
        const e1 = ex[i]
        if (e0 | e1) {
          // Zelle außerhalb des Pads bestimmt die Seite; im Pad selbst ist jede Richtung recht
          const e = e1 & 8 ? (e0 & 8 ? 0 : e0) : e1 || (e0 & 8 ? 0 : e0)
          if (e & 3) { if (e & 1 ? d !== 0 && d !== 4 : d !== 2 && d !== 6) g += exD; if (e & 4) g += exS }
        }
        const nk = ((l * wn + (Y - wy0) * ww + X - wx0) * 9 + d), q = ep[nk]
        if (q === DONE || (q === OPEN && gs[nk] <= g)) continue
        // dieselbe Zelle ist aus anderer Richtung schon deutlich billiger erreicht: diese Richtung nicht weiterverfolgen
        const bc = (nk - d) / 9
        if (lowEp[bc] === OPEN) { if (g > low[bc] + slack) continue; if (g < low[bc]) low[bc] = g } else { lowEp[bc] = OPEN; low[bc] = g }
        gs[nk] = g; from[nk] = d0; ep[nk] = OPEN; push(g + HW * hd(X, Y), nk)
      }
      if (NL > 1) { const vo = vOwn[c]; if ((vo === 0 || vo === id) && !noVia[c]) { const oc = vOcc[c] !== 0; if (!(oc && hard)) for (let m2 = 0; m2 < NL; m2++) {
        if (m2 === l) continue
        const i = m2 * N + c, no = nOwn[i]; if (no !== 0 && no !== id) continue
        const g = g0 + viaC + (oc ? pf * 30 : 0) + hist[i] * 4, nk = (m2 * wn + wc) * 9 + 8, q = ep[nk]
        if (q === DONE || (q === OPEN && gs[nk] <= g)) continue
        gs[nk] = g; from[nk] = d0 | ((l + 1) << 4); ep[nk] = OPEN; push(g + HW * hd(x, y), nk)
      } } }
    }
    if (end < 0) return null
    const out: number[] = []
    for (let k = end; ;) {
      const d = k % 9, sc = (k - d) / 9, l = Math.floor(sc / wn), wc = sc - l * wn, xx = wc % ww, yy = (wc - xx) / ww
      out.push(l * N + (yy + wy0) * nx + xx + wx0)
      if (gs[k] === 0 && d === 8) break
      const fr = from[k], pd = fr & 15
      if (d === 8) k = (((fr >> 4) - 1) * wn + wc) * 9 + pd
      else k = (l * wn + (yy - DY[d]) * ww + xx - DX[d]) * 9 + pd
    }
    return out.reverse()
  }
  /** Zellenfolge in gerade Stücke gleicher Breite und Vias zerlegen */
  const toConn = (t: Net, p: number[]): Conn => {
    const segs: Seg[] = [], vias: number[] = []
    const wide = (i: number) => { if (!t.kw) return false; const w = t.kw.own[i]; return (w === 0 || w === t.id) && (t.kw.occ[i] === 0 || (!hard && t.kn.occ[i] !== 0)) }
    let i = 0
    while (i < p.length - 1) {
      const l = Math.floor(p[i] / N), l2 = Math.floor(p[i + 1] / N)
      if (l !== l2) { vias.push(p[i] - l * N); i++; continue }
      const st = p[i + 1] - p[i], w = wide(p[i]) && wide(p[i + 1]); let j = i + 1
      while (j < p.length - 1 && p[j + 1] - p[j] === st && (wide(p[j]) && wide(p[j + 1])) === w) j++
      segs.push({ l, a: p[i] - l * N, b: p[j] - l * N, wide: w }); i = j
    }
    // breite Stücke, die kürzer als ihre Breite sind, lohnen nicht
    for (const s of segs) if (s.wide) { const a = at(s.a), b = at(s.b); if (Math.hypot(a.x - b.x, a.y - b.y) < Math.min(t.w, 1) && segs.length > 1 && t.wn >= rules.trackWidth) { const k = segs.indexOf(s); if (!(segs[k - 1]?.wide || segs[k + 1]?.wide)) s.wide = false } }
    return { segs, vias }
  }
  /** neues Via des eigenen Netzes: daneben kein zweites (Bohrung zu Bohrung), an derselben Stelle schon */
  const ownVia = (t: Net, v: number, d: 1 | -1) => stampRun(null, 0, v, v, Math.max(t.via.d + 0.1, t.via.drill + 0.3) / P, d)
  const route = (t: Net) => {
    if (t.plane) { routePlane(t); return }
    t.conns = []; t.open = 0; tree.clear()
    exitHints(t.pads, G0, (l, c, code) => { ex[l * N + c] = Math.max(ex[l * N + c], code === 8 ? 8 : code) })
    const left = t.terms.slice(), add = (x: Term) => { for (const q of x.cells) tree.add(q.l * N + q.c) }
    add(left.shift()!)
    while (left.length) {
      let bi = 0, bd = Infinity
      left.forEach((x, i) => { for (const q of x.cells) { const qx = q.c % nx, qy = (q.c - qx) / nx; for (const s of tree) { const c = s % N, sx = c % nx, dx = Math.abs(sx - qx), dy = Math.abs((c - sx) / nx - qy), d = (dx > dy ? dx + 0.4142 * dy : dy + 0.4142 * dx); if (d < bd) { bd = d; bi = i } } } })
      const x = left.splice(bi, 1)[0]
      if (bd < 0.5) {
        // Pads in derselben Zelle, die sich nicht berühren: kurzes Stück von Mitte zu Mitte
        const q = x.cells.find(q => q.at && tree.has(q.l * N + q.c)), o1 = q && t.terms.find(y => y !== x && !left.includes(y) && y.cells.some(z => z.l === q.l && z.c === q.c && z.at))
        if (q && o1) t.conns.push({ segs: [], vias: [], stub: { l: q.l, a: o1.cells.find(z => z.l === q.l && z.c === q.c)!.at!, b: q.at! } })
        add(x); continue
      }
      if (stopped()) { halted = true; t.open += 1 + left.length; break }
      const p = search(t, x, 6) ?? search(t, x, Math.max(W, H))
      if (!p) { t.open++; continue }
      { const cn = toConn(t, p); t.conns.push(cn); for (const s of p) tree.add(s); for (const v of cn.vias) { ownVia(t, v, 1); for (let l = 0; l < NL; l++) tree.add(l * N + v) } }
      add(x)
    }
    for (const cn of t.conns) for (const v of cn.vias) ownVia(t, v, -1)
    exitHints(t.pads, G0, (l, c) => { ex[l * N + c] = 0 })
  }

  /** Pads eines Flächennetzes einzeln anbinden; behalten wird, was mit niemandem kollidiert */
  const routePlane = (t: Net) => {
    const old = t.conns.length >= t.terms.length ? t.conns : null, all: Conn[] = []
    t.open = 0; joined.clear()
    const clash = (cn: Conn) => { const save = t.conns; t.conns = [cn]; const n = conflicts(t); t.conns = save; return n > 0 }
    const take = (cn: Conn) => { for (const v of cn.vias) { ownVia(t, v, 1); for (let l = 0; l < NL; l++) joined.add(l * N + v) } }
    const keep = t.terms.map((_, i) => old && old[i].vias.length && !clash(old[i]) ? old[i] : null)
    // was an einem fremden Via hing, das jetzt wandert, muss mit
    keep.forEach(k => { if (k) take(k) })
    exitHints(t.pads, G0, (l, c, code) => { ex[l * N + c] = Math.max(ex[l * N + c], code) })
    t.terms.forEach((x, i) => {
      if (keep[i]) { all.push(keep[i]!); return }
      tree.clear(); for (const q of x.cells) tree.add(q.l * N + q.c)
      if (halted ||= stopped()) { t.open++; all.push({ segs: [], vias: [] }); return }
      const p = search(t, null, 3.5) ?? search(t, null, 8)
      if (!p) { t.open++; all.push({ segs: [], vias: [] }); return }
      const cn = toConn(t, p), last = p[p.length - 1], end = last % N
      if (!cn.vias.length && !joined.has(last)) cn.vias.push(end)
      take(cn); all.push(cn)
    })
    exitHints(t.pads, G0, (l, c) => { ex[l * N + c] = 0 })
    for (const cn of all) for (const v of cn.vias) ownVia(t, v, -1)
    t.conns = all
  }

  // ---------- Inseln der gegossenen Flächen ----------
  const masks = new Map<Net, number[]>()
  bind(); for (const [pi, t] of planes.entries()) {
    const by = new Set<number>()
    for (const f of t.fill!) {
      const l = li(f.layer); if (l < 0) continue
      by.add(l); const m = mask[pi], off = l * N
      // wo nicht gegossen wird, verbindet die Fläche auch nichts
      for (const [loop, val] of [[f.outline, 1], ...(board.pourCutouts ?? []).filter(k => (k.layer === '*' || k.layer === f.layer) && k.poly.length >= 3 && isBanned(k, 'pour')).map(k => [k.poly, 0])] as [Vec2[], number][]) for (let y = 0; y < ny; y++) {
        const Y = at(y * nx).y, xs: number[] = []
        loop.forEach((p, i) => { const q = loop[(i + 1) % loop.length]; if ((p.y > Y) !== (q.y > Y)) xs.push(p.x + (q.x - p.x) * (Y - p.y) / (q.y - p.y)) })
        xs.sort((p, q) => p - q)
        for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.ceil((xs[i] - at(0).x) / P)); x < nx && at(x).x <= xs[i + 1]; x++) m[off + y * nx + x] = val
      }
    }
    masks.set(t, [...by].sort((p, q) => p - q))
  }
  /** Bahnen der Flächennetze, die schon vorher lagen: Auch sie halten Pads zusammen */
  const laid = new Map(planes.map(t => [t.net, board.tracks.filter(x => x.net === t.net && li(x.layer) >= 0).map(x => ({ l: li(x.layer), cells: trackCells(x) }))]))
  /** Gruppen von Pads und Vias eines Flächennetzes, die über Füllung, Bahnen und Vias zusammenhängen; die größte zuerst. Danach steht in lab je Zelle die Nummer ihres Flächenstücks. */
  const groups = (t: Net): { g: { root: number; cells: number[]; pads: number }[]; find: (i: number) => number } => {
    const ms = masks.get(t)!, pi = planes.indexOf(t); let next = 1, seen = 0
    stamp(t, -1)
    for (const l of ms) {
      if (kern) { const to = kern.label(t.kn.pOwn + l * N * 2, t.kn.pOcc + l * N * 2, pMask[pi] + l * N, pLab + l * N * 4, nx, ny, t.id, next); if (to > 0) { next = to; seen += kern.work(); continue } }
      const off = l * N, own = t.kn.own, occ = t.kn.occ, m = mask[pi], st: number[] = []; lab.fill(0, off, off + N)
      for (let c = 0; c < N; c++) {
        const i = off + c; if (!m[i] || lab[i] || occ[i] || (own[i] && own[i] !== t.id)) continue
        st.push(c); lab[i] = next
        while (st.length) { const u = st.pop()!, x = u % nx; seen++; for (let q = 0; q < 4; q++) { const v = q === 0 ? (x ? u - 1 : -1) : q === 1 ? (x < nx - 1 ? u + 1 : -1) : q === 2 ? u - nx : u + nx, z = off + v; if (v >= 0 && v < N && m[z] && !lab[z] && !occ[z] && (!own[z] || own[z] === t.id)) { lab[z] = next; st.push(v) } } }
        next++
      }
    }
    stamp(t, 1); work += seen / 20; o.effort?.add(seen / 20)
    const up: number[] = Array.from({ length: next }, (_, i) => i), find = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }, join = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) up[Math.max(a, b)] = Math.min(a, b) }
    const at2 = new Map<number, number>(), on = new Set(ms), node = (i: number) => { const f = on.has(Math.floor(i / N)) ? lab[i] : 0; if (f) return f; let k = at2.get(i); if (k === undefined) { k = up.length; up.push(k); at2.set(i, k) } return k }
    const anchors: { cells: number[]; pad: boolean }[] = [...t.pads.map(p => ({ cells: p.layers.map(l => l * N + cell(p.at)), pad: true })), ...board.vias.filter(v => v.net === t.net).map(v => ({ cells: viaLs(v).map(l => l * N + cell(v.at)), pad: false }))]
    for (const q of anchors) for (const c of q.cells) join(node(q.cells[0]), node(c))
    for (const { l, cells } of laid.get(t.net) ?? []) for (const c of cells) join(node(l * N + cells[0]), node(l * N + c))
    for (const cn of t.conns) {
      for (const s of cn.segs) { const a = node(s.l * N + s.a); eachCell(s, c => join(a, node(s.l * N + c))) }
      for (const v of cn.vias) for (let l = 1; l < NL; l++) join(node(v), node(l * N + v))
    }
    const g = new Map<number, { root: number; cells: number[]; pads: number }>()
    for (const q of anchors) { const r = find(node(q.cells[0])); let e = g.get(r); if (!e) g.set(r, e = { root: r, cells: [], pads: 0 }); e.cells.push(...q.cells); if (q.pad) e.pads++ }
    return { g: [...g.values()].filter(e => e.pads).sort((p, q) => q.pads - p.pads || p.root - q.root), find }
  }
  const isl = new Map<Net, number>()
  /** eine Insel mit dem Hauptteil verbinden: vom Flächenstück der Insel zum nächsten Stück des Hauptteils, meist nur ein Via */
  const link = (t: Net, turn: number): boolean => {
    const { g, find } = groups(t); if (g.length < 2) return false
    const isle = g[1 + turn % (g.length - 1)], main = g[0]; tree.clear()
    const xs = isle.cells.map(c => c % N % nx), ys = isle.cells.map(c => Math.floor(c % N / nx)), R = Math.ceil(12 / P), x0 = Math.max(0, Math.min(...xs) - R), x1 = Math.min(nx - 1, Math.max(...xs) + R), y0 = Math.max(0, Math.min(...ys) - R), y1 = Math.min(ny - 1, Math.max(...ys) + R)
    for (const c of isle.cells) tree.add(c)
    const goal = main.cells.map(c => ({ l: Math.floor(c / N), c: c % N }))
    for (const l of masks.get(t)!) for (let y = y0 - y0 % 3; y <= y1; y += 3) for (let x = x0 - x0 % 3; x <= x1; x += 3) { if (x < x0 || y < y0) continue; const c = y * nx + x, f = lab[l * N + c] && find(lab[l * N + c]); if (f === isle.root) tree.add(l * N + c); else if (f === main.root) goal.push({ l, c }) }
    const p = search(t, { pads: false, cells: goal }, 3); if (!p) return false
    t.conns = [...t.conns, toConn(t, p)]; return true
  }

  // ---------- Verhandeln ----------
  const span = (t: Net) => { if (!t.terms.length) return 0; let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (const x of t.terms) for (const q of x.cells) { const u = q.c % nx, v = (q.c - u) / nx; a = Math.min(a, u); b = Math.max(b, u); c = Math.min(c, v); d = Math.max(d, v) } return b - a + d - c }
  const order = nets.map(t => ({ t, s: span(t) })).sort((p, q) => q.t.w - p.t.w || p.s - q.s).map(x => x.t)
  let eased = false
  const total = o.work, tNeg = total * 0.8
  const out = (): Board => ({ ...board, tracks: [...board.tracks, ...nets.flatMap(tracksOf)], vias: [...board.vias, ...nets.flatMap(viasOf)], edited: true })
  function tracksOf(t: Net): Track[] { return t.conns.flatMap(cn => cn.segs.map(s => ({ layer: L[s.l], a: at(s.a), b: at(s.b), w: s.wide ? t.w : t.wn, net: t.net })).concat(cn.stub ? pathTracks([cn.stub.a, corner45(cn.stub.a, cn.stub.b, true), cn.stub.b], L[cn.stub.l], t.wn, t.net) : [])) }
  function viasOf(t: Net): Via[] { const seen = new Set<number>(); return t.conns.flatMap(cn => cn.vias).filter(v => !seen.has(v) && !!seen.add(v)).map(v => ({ at: at(v), d: t.via.d, drill: t.via.drill, net: t.net })) }
  // Kacheln von etwa 2 mm für die Umgebung der Engstellen
  const TILE = Math.max(1, Math.round(2 / P)), tx = Math.ceil(nx / TILE), rank = new Map(order.map((t, i) => [t, i]))
  const tile = (l: number, c: number) => { const x = c % nx; return (l * 4096 + Math.floor((c - x) / nx / TILE)) * tx + Math.floor(x / TILE) }
  const crosses = (s: Seg, hot: Set<number>) => { const x0 = s.a % nx, y0 = (s.a - x0) / nx, x1 = s.b % nx, y1 = (s.b - x1) / nx, n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / TILE * 2)); for (let i = 0; i <= n; i++) if (hot.has(tile(s.l, Math.round(y0 + (y1 - y0) * i / n) * nx + Math.round(x0 + (x1 - x0) * i / n)))) return true; return false }
  let it = 0, best = Infinity, bestIt = 0
  const rounds = o.rounds ?? 60
  let keep: { conns: Conn[]; open: number }[] | null = null
  for (; it < rounds; it++) {
    if (stopped()) { halted = true; break }
    let todo: Net[]
    if (!it) todo = order
    else {
      todo = []
      const hot = new Set<number>()
      for (const t of order) { stamp(t, -1); const n = conflicts(t, (l, c) => { hist[l * N + c] += HIST; hot.add(tile(l, c)) }); stamp(t, 1); if (n) todo.push(t) }
      if (todo.length < best) { best = todo.length; bestIt = it; keep = nets.map(t => ({ conns: t.conns, open: t.open })) }
      o.onRound?.(it, todo.length, 'verhandeln')
      if (!todo.length || work > tNeg || it - bestIt > 11) break
      // es stockt: Bequemlichkeit (Aufpreise aus costs.ts) zurückstellen, bis alles liegt; beim Nachbessern gilt sie wieder
      if (!eased && (it - bestIt > 5 || (it === 1 && todo.length > nets.length * CROWD))) { eased = true; bind(); for (let i = 0; i < soft0.length; i++) soft![i] = soft0[i] * EASE }
      // Stillstand: Die Streitenden kommen allein nicht aus der Lage heraus – auch die Nachbarn an den Engstellen neu suchen
      if ((it - bestIt) % 4 === 3) { const has = new Set(todo); for (const t of order) if (!has.has(t) && t.conns.some(cn => cn.segs.some(s => crosses(s, hot)))) todo.push(t); todo.sort((p, q) => rank.get(p)! - rank.get(q)!) }
      if (it % 2) todo.reverse()
    }
    for (const t of todo) {
      if (halted || stopped()) { halted = true; if (!it) t.open = Math.max(1, t.terms.length - 1); continue }
      if (it) stamp(t, -1); else o.onNet?.(t.net)
      route(t); stamp(t, 1)
    }
    if (!it) o.onBoard?.(out())
    pf = Math.min(PRESS, pf * 1.3)
  }
  // Rest, der nicht aufging: den besten Stand nehmen, kollidierende Netze herausnehmen und nur noch durch freien Platz verlegen
  if (best > 0 && keep) { for (const t of nets) stamp(t, -1); nets.forEach((t, i) => { t.conns = keep![i].conns; t.open = keep![i].open }); for (const t of nets) stamp(t, 1) }
  hard = true
  const bad: Net[] = []
  if (best > 0 || halted) {
    const rate = order.map(t => { stamp(t, -1); const n = conflicts(t); stamp(t, 1); return { t, n } }).filter(x => x.n).sort((a, b) => b.n / (b.t.w + 0.1) - a.n / (a.t.w + 0.1))
    for (const { t } of rate) { stamp(t, -1); if (conflicts(t)) { t.conns = []; bad.push(t) } else stamp(t, 1) }
    for (const t of bad.reverse()) { if (halted) t.open = t.terms.length - 1; else { route(t); stamp(t, 1) } }
  }

  // ---------- Reparieren: offenes Netz durchlegen, Verdrängte herausnehmen und durch freien Platz neu verlegen ----------
  const openOf = () => { let n = 0; for (const t of nets) { if (masks.has(t)) isl.set(t, Math.max(0, groups(t).g.length - 1)); n += Math.max(t.open, isl.get(t) ?? 0) } return n }
  let turnNo = 0
  const repair = (part: number) => {
  let now = openOf(), idle = 0; const stuck = new Set<Net>(), reach = Math.min(total, work + total * part)
  while (now && idle < 40 && work < reach && !halted) {
    const cand = order.filter(t => (t.open || isl.get(t)) && !stuck.has(t)); if (!cand.length) break
    if (stopped()) { halted = true; break }
    const t = cand[turnNo++ % cand.length], old = new Map<Net, { conns: Conn[]; open: number }>(), save = (x: Net) => { if (!old.has(x)) old.set(x, { conns: x.conns, open: x.open }) }
    save(t); hard = false; pf = PRESS
    if (isl.get(t) && t.open <= isl.get(t)!) { const c = t.conns; if (!link(t, turnNo)) stuck.add(t); else { const all = t.conns; t.conns = c; stamp(t, -1); t.conns = all; stamp(t, 1) } }
    else { stamp(t, -1); route(t); stamp(t, 1); if (t.open >= old.get(t)!.open) stuck.add(t) }
    hard = true
    // wer im Weg liegt, weicht; die Stellen werden teurer, damit der nächste Versuch woanders durchgeht
    const out2 = nets.filter(x => { if (x === t) return false; stamp(x, -1); const n = conflicts(x, (l, c) => { hist[l * N + c] += HIST }); stamp(x, 1); return n > 0 })
    for (const x of out2) { save(x); stamp(x, -1) }
    for (const x of out2.sort((p, q) => rank.get(p)! - rank.get(q)!)) { route(x); stamp(x, 1) }
    const n = openOf()
    if (n > now || halted) { for (const [x] of old) stamp(x, -1); for (const [x, v] of old) { x.conns = v.conns; x.open = v.open } for (const [x] of old) stamp(x, 1); idle++ } else { idle = n < now ? 0 : idle + 1; if (n < now) stuck.clear(); now = n }
  }
  }
  repair(0.35)
  // ---------- Nachbessern: jedes Netz noch einmal, die anderen stehen fest ----------
  polishing = true; hist!.fill(0); if (eased) { bind(); soft!.set(soft0) }
  let moved = new Set<Net>(nets)
  for (let p = 0; p < (o.polish ?? 3) && !halted; p++) {
    o.onRound?.(it + p, nets.filter(t => t.open).length, 'nachbessern')
    // ab der zweiten Runde nur, was sich in der vorigen noch verbessert hat
    let changed = 0; const again = new Set<Net>()
    for (const t of p % 2 ? [...order].reverse() : order) {
      if (stopped() || work > total) { halted = stopped(); break }
      if ((t.plane && t.conns.length > t.terms.length) || (p && !moved.has(t))) continue
      const old = { conns: t.conns, open: t.open }
      stamp(t, -1); route(t)
      if (t.open > old.open) { t.conns = old.conns; t.open = old.open } else if (JSON.stringify(t.conns) !== JSON.stringify(old.conns)) { changed++; again.add(t) }
      stamp(t, 1)
    }
    moved = again; o.onBoard?.(out())
    if (!changed || work > total) break
  }
  // lange Schrägen quer über die Platine und Lagenwechsel: noch ein Versuch mit höherem Preis dafür, behalten nur, was insgesamt besser ist
  const longDiag = (s: Seg) => { const n = Math.abs(s.a % nx - s.b % nx), m = Math.abs(Math.floor(s.a / nx) - Math.floor(s.b / nx)); return n && n === m && n * R2 * P > 10 ? n * R2 * P : 0 }
  const total1 = (t: Net) => { let c = 0; for (const cn of t.conns) { c += cn.vias.length * COST.via * (t.viaFactor ?? 1); for (const s of cn.segs) { let k = 0, q = 0; eachCell(s, i => { k++; q += soft[s.l * N + i] }); const dg = s.a % nx !== s.b % nx && Math.floor(s.a / nx) !== Math.floor(s.b / nx); c += (Math.max(0, k - 1) + q) * P * (dg ? R2 : 1) + COST.bend + longDiag(s) * COST.across } } return c }
  const lim = Math.min(total, work + total * 0.25); aim = AIM_ACROSS
  const slant = (t: Net) => t.conns.reduce((m, cn) => m + cn.segs.reduce((q, x) => q + longDiag(x), 0), 0)
  if ((o.polish ?? 3) > 0) for (const t of [...order].sort((p, q) => slant(q) - slant(p))) {
    if (halted || work > lim || t.plane || t.open) continue
    const far = t.conns.some(cn => cn.segs.some(s => longDiag(s))), hop = t.conns.some(cn => cn.vias.length); if (!far && !hop) continue
    if (stopped()) { halted = true; break }
    let best = t.conns; bind(); stamp(t, -1); let cost = total1(t)
    for (const [d, v] of [...(far ? [[1.45, 1], [2.2, 1], [2.2, 3]] : []), ...(hop ? [[COST.diag, 3]] : [])]) { diagF = d; viaF = v; route(t); bind(); if (!t.open) { const c = total1(t); if (c < cost - 0.5) { best = t.conns; cost = c } } }
    diagF = COST.diag; viaF = 1; t.conns = best; t.open = 0; stamp(t, 1)
  }
  // das Nachbessern kann Flächen neu zerschnitten haben
  if (masks.size && !halted) { polishing = false; repair(0.15) }
  const res = out()
  return { board: res, rounds: it, left: nets.filter(t => t.open || isl.get(t)).map(t => t.net), ms: Date.now() - t0, stopped: halted }
}
