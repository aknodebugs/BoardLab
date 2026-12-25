// Verhandelnder Router (Prinzip PathFinder): Alle Netze suchen sich zuerst ihren besten Weg, auch durcheinander. Wo sich zwei
// in die Quere kommen, wird die Stelle von Runde zu Runde teurer, bis eines ausweicht – statt dass das zuerst verlegte Netz
// gewinnt. Danach wird jedes Netz noch einmal gegen die übrigen verlegt (kürzer, gebündelt, ohne Rücksicht auf alte Umwege).
// Gesucht wird auf Zellen mit der Laufrichtung im Zustand: Nur so lassen sich Knicke und schräge Pad-Austritte bepreisen.
import type { Board, Pad, Track, Vec2, Via } from '../../model'
import { netRules, pairClearance, rulesOf } from '../../rules'
import { analyzeCopper, netComponents } from '../copper'
import { buildRouteGrid } from '../pathfind'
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
}
export interface NegOptions {
  nets: NegNet[]
  /** Rastermaß in mm (Standard 0,1; große Platinen gröber) */
  pitch?: number
  /** Zeit für Verhandeln und Nachbessern (ms) */
  ms: number
  rounds?: number; polish?: number
  shouldStop?: () => boolean
  onRound?: (round: number, conflicts: number, phase: 'verhandeln' | 'nachbessern') => void
  onBoard?: (b: Board) => void
}
export interface NegResult { board: Board; rounds: number; /** Netze, bei denen etwas offen blieb */ left: number[]; ms: number; stopped: boolean }

const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1], R2 = Math.SQRT2
/** Zuschlag für die Rundung: Bahnen laufen von Zellenmitte zu Zellenmitte, dazwischen fehlt höchstens p²/(4·R) */
const MARGIN = 0.012
const r4 = (v: number) => Math.round(v * 1e4) / 1e4

interface Seg { l: number; a: number; b: number; wide: boolean }
interface Conn { segs: Seg[]; vias: number[] }
interface Klass { half: number; own: Uint16Array; occ: Uint16Array; rep: number }
interface Term { pads: boolean; cells: { l: number; c: number }[] }
interface Net extends NegNet { id: number; kn: Klass; kw: Klass | null; kt: Klass; kv: Klass; terms: Term[]; pads: { at: Vec2; size: Vec2; rot: number; layers: number[]; round: boolean }[]; conns: Conn[]; open: number; axisNets: boolean }

export function negotiate(board: Board, o: NegOptions): NegResult {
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
  const klasses = new Map<string, Klass>(), rn = (n: number) => { const r = nr[n]; return `${r?.cls ?? ''}|${r?.clearance ?? rules.clearance}|${r?.pair ? n : ''}|${r?.current ?? ''}` }
  const build = (key: string, half: number, via: { d: number; drill: number } | null, nets: number[], hard: boolean): Klass => {
    const M = via ? N : N * NL, own = new Uint16Array(M), maps: { n: number; m: Uint8Array[] }[] = []
    let all: Uint8Array[] | null = null
    const grid = (n: number) => { const g = buildRouteGrid(board, n, via ? rules.trackWidth : half * 2, via ?? undefined, 1e9, hard && !via, area); return (via ? [g.viaBlocked!] : g.blocked).map(m => m.slice(0, N)) }
    // „für alle gesperrt" = gesperrt für irgendeines: zwei Netze genügen, jedes sperrt das Kupfer des anderen
    for (const n of nets) { const m = grid(n); maps.push({ n, m }); if (!all) all = m.map(x => x.slice()); else if (maps.length === 2) all.forEach((x, l) => { for (let c = 0; c < N; c++) x[c] |= m[l][c] }) }
    if (all) all.forEach((x, l) => { for (let c = 0; c < N; c++) if (x[c]) own[l * N + c] = 1 })
    if (nets.length > 1) for (const { n, m } of maps) m.forEach((x, l) => { const off = l * N; for (let c = 0; c < N; c++) if (own[off + c] && !x[c]) own[off + c] = n + 2 })
    const k = { half, own, occ: new Uint16Array(M), rep: nets[0] }
    klasses.set(key, k); return k
  }
  const want = new Map<string, { half: number; via: { d: number; drill: number } | null; nets: number[]; hard: boolean }>()
  const ask = (n: number, kind: string, half: number, via: { d: number; drill: number } | null, hard: boolean) => { const key = `${kind}${half.toFixed(4)}|${via?.drill ?? ''}|${rn(n)}`, e = want.get(key); if (e) e.nets.push(n); else want.set(key, { half, via, nets: [n], hard }); return key }
  const defs = o.nets.map(d => ({ d, kn: ask(d.net, 'n', d.wn / 2, null, true), kw: d.w > d.wn + 1e-6 ? ask(d.net, 'w', d.w / 2, null, false) : '', kt: ask(d.net, 't', d.wn / 2 + WISH_EXTRA, null, false), kv: ask(d.net, 'v', d.via.d / 2, d.via, false) }))
  for (const [k, v] of want) build(k, v.half, v.via, v.nets, v.hard)
  const trackK = [...klasses].filter(([k]) => k[0] !== 'v').map(([, k]) => k), viaK = [...klasses].filter(([k]) => k[0] === 'v').map(([, k]) => k)

  // ---------- Netze: Kupferstücke, die zu verbinden sind ----------
  const nets: Net[] = []
  for (const { d, kn, kw, kt, kv } of defs) {
    const n = d.net, comps = [...(netComponents(analyzeCopper(board, 0, false, undefined, false, undefined, n)).get(n)?.values() ?? [])]
    const mine: { at: Vec2; ls: number[] }[] = [], pads: Net['pads'] = []
    for (const f of board.footprints) for (const p of f.pads) if (p.net === n && p.type !== 'np_thru') { const ls = layersOf(p); mine.push({ at: p.at, ls }); if (ls.length) pads.push({ at: p.at, size: p.size, rot: p.rot, layers: ls, round: p.type === 'thru' || p.shape === 'circle' }) }
    for (const v of board.vias) if (v.net === n) mine.push({ at: v.at, ls: L.map((_, i) => i) })
    const same = (p: Vec2, q: Vec2) => Math.abs(p.x - q.x) < 0.002 && Math.abs(p.y - q.y) < 0.002
    const terms = comps.map((c): Term => {
      const cells = new Map<number, { l: number; c: number }>(), put = (l: number, k: number) => cells.set(l * N + k, { l, c: k })
      for (const p of c.pts) for (const m of mine) if (same(m.at, p)) for (const l of m.ls) put(l, cell(p))
      for (const t of board.tracks) if (t.net === n && li(t.layer) >= 0 && c.pts.some(p => same(p, t.a) || same(p, t.b))) { const k = Math.max(1, Math.ceil(Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) / P)); for (let i = 0; i <= k; i++) put(li(t.layer), cell({ x: t.a.x + (t.b.x - t.a.x) * i / k, y: t.a.y + (t.b.y - t.a.y) * i / k })) }
      return { pads: c.pads, cells: [...cells.values()] }
    }).filter(t => t.cells.length && t.pads)
    if (terms.length < 2) continue
    nets.push({ ...d, id: n + 2, kn: klasses.get(kn)!, kw: kw ? klasses.get(kw)! : null, kt: klasses.get(kt)!, kv: klasses.get(kv)!, terms, pads, conns: [], open: 0, axisNets: true })
  }
  function layersOf(p: Pad) { return p.type === 'thru' ? L.map((_, i) => i) : p.layers.map(li).filter(i => i >= 0) }
  if (!nets.length) return { board, rounds: 0, left: [], ms: Date.now() - t0, stopped: false }

  const soft = softCosts(board, G0), hist = new Float32Array(N * NL), ex = new Uint8Array(N * NL)
  // Bündelung: je Achse (0 waagerecht, 1 ↘, 2 senkrecht, 3 ↗) und Zelle, wie viele Bahnen daneben gleich laufen
  const bund = new Uint8Array(4 * N * NL)

  // ---------- Belegung ein- und austragen ----------
  /** alle Zellen im Abstand R (Zellen) um die gerade Strecke a–b */
  const stampRun = (m: Uint16Array, off: number, a: number, b: number, R: number, d: number) => {
    let ax = a % nx, ay = (a - ax) / nx, bx = b % nx, by = (b - bx) / nx
    if (ay > by) { [ax, ay, bx, by] = [bx, by, ax, ay] }
    const s = by === ay ? 0 : (bx - ax) / (by - ay), Y0 = Math.max(0, Math.ceil(ay - R)), Y1 = Math.min(ny - 1, Math.floor(by + R)), lx = Math.min(ax, bx), hx = Math.max(ax, bx), k = R / R2
    for (let y = Y0; y <= Y1; y++) {
      let lo: number, hi: number
      if (by === ay) { const q = Math.sqrt(Math.max(0, R * R - (y - ay) ** 2)); lo = lx - q; hi = hx + q }
      else {
        // Rand der Kapsel: die Stelle auf der Strecke, die von dieser Zeile aus am weitesten nach links bzw. rechts reicht
        const c0 = Math.max(ay, y - R), c1 = Math.min(by, y + R), cl = (v: number) => Math.min(c1, Math.max(c0, v)), X = (t: number) => ax + s * (t - ay)
        const yl = cl(s ? y - s * k : y), yh = cl(s ? y + s * k : y)
        lo = X(yl) - Math.sqrt(Math.max(0, R * R - (y - yl) ** 2)); hi = X(yh) + Math.sqrt(Math.max(0, R * R - (y - yh) ** 2))
      }
      for (let i = off + y * nx + Math.max(0, Math.ceil(lo - 1e-9)), e = off + y * nx + Math.min(nx - 1, Math.floor(hi + 1e-9)); i <= e; i++) m[i] += d
    }
  }
  const stampBund = (s: Seg, half: number, d: number) => {
    if (s.a === s.b) return
    const ax = s.a % nx, ay = (s.a - ax) / nx, bx = s.b % nx, by = (s.b - bx) / nx, n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)), ux = Math.sign(bx - ax), uy = Math.sign(by - ay)
    if (n * P < 0.6) return
    const diag = ux !== 0 && uy !== 0, axis = uy === 0 ? 0 : ux === 0 ? 2 : ux === uy ? 1 : 3, off = (axis * NL + s.l) * N
    const from = (half + rules.clearance + rules.trackWidth / 2) / P - 0.5, to = from + 0.28 / P, put = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < nx && y < ny) { const i = off + y * nx + x; if (d > 0 ? bund[i] < 255 : bund[i] > 0) bund[i] += d } }
    for (let i = 0; i <= n; i++) {
      const x = ax + ux * i, y = ay + uy * i
      if (!diag) { for (let k = Math.ceil(from); k <= to; k++) { put(x - uy * k, y + ux * k); put(x + uy * k, y - ux * k) } }
      else for (let k = Math.ceil(from / R2); k <= to / R2 + 0.5; k++) { put(x - uy * k, y + ux * k); put(x + uy * k, y - ux * k); if (i < n) { put(x - uy * k + ux, y + ux * k); put(x + uy * k + ux, y - ux * k) } }
    }
  }
  const stamp = (t: Net, d: 1 | -1) => {
    for (const k of trackK) { const c = pairClearance(nr, k.rep, t.net, rules.clearance) + MARGIN; for (const cn of t.conns) { for (const s of cn.segs) stampRun(k.occ, s.l * N, s.a, s.b, ((s.wide ? t.w : t.wn) / 2 + c + k.half) / P, d); for (const v of cn.vias) for (let l = 0; l < NL; l++) stampRun(k.occ, l * N, v, v, (t.via.d / 2 + c + k.half) / P, d) } }
    for (const k of viaK) { const c = pairClearance(nr, k.rep, t.net, rules.clearance) + MARGIN; for (const cn of t.conns) { for (const s of cn.segs) stampRun(k.occ, 0, s.a, s.b, ((s.wide ? t.w : t.wn) / 2 + c + k.half) / P, d); for (const v of cn.vias) stampRun(k.occ, 0, v, v, Math.max(t.via.d / 2 + c + k.half, t.via.drill / 2 + 0.3 + 0.25) / P, d) } }
    for (const cn of t.conns) for (const s of cn.segs) stampBund(s, (s.wide ? t.w : t.wn) / 2, d)
  }
  const eachCell = (s: Seg, f: (c: number) => void) => { const ax = s.a % nx, ay = (s.a - ax) / nx, bx = s.b % nx, by = (s.b - bx) / nx, n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)), st = Math.sign(by - ay) * nx + Math.sign(bx - ax); for (let i = 0, c = s.a; i <= n; i++, c += st) f(c) }
  /** Zellen, an denen Netz t (selbst ausgetragen) mit anderen kollidiert */
  const conflicts = (t: Net, f?: (l: number, c: number) => void): number => {
    let n = 0
    for (const cn of t.conns) { for (const s of cn.segs) { const k = s.wide && t.kw ? t.kw : t.kn; eachCell(s, c => { if (k.occ[s.l * N + c]) { n++; f?.(s.l, c) } }) } for (const v of cn.vias) if (t.kv.occ[v]) { n++; for (let l = 0; l < NL; l++) f?.(l, v) } }
    return n
  }

  // ---------- Suche ----------
  // Zustand = (Lage, Zelle, Laufrichtung 0–7, 8 = steht); Arbeitsfelder nur so groß wie das Suchfenster
  let cap = 0, gs = new Float32Array(0), from = new Uint8Array(0), ep = new Uint16Array(0), epoch = 0
  const BK = 1 << 16, head = new Int32Array(BK).fill(-1); let pn = 0, pState = new Int32Array(1 << 18), pNext = new Int32Array(1 << 18)
  const bendC = [0, COST.bend / P, COST.corner / P], exD = COST.exitDiag / P * 0.3, exS = COST.exitSide / P * 0.3
  let pf = 0.6, hard = false, polishing = false
  const tree = new Set<number>()
  /** ein Ziel ansteuern; liefert die Zellenfolge (Lage·N + Zelle) oder null */
  const search = (t: Net, goal: Term, margin: number): number[] | null => {
    let gx0 = nx, gx1 = 0, gy0 = ny, gy1 = 0; const goals = new Set<number>()
    for (const q of goal.cells) { const x = q.c % nx, y = (q.c - x) / nx; goals.add(q.l * N + q.c); gx0 = Math.min(gx0, x); gx1 = Math.max(gx1, x); gy0 = Math.min(gy0, y); gy1 = Math.max(gy1, y) }
    let wx0 = gx0, wx1 = gx1, wy0 = gy0, wy1 = gy1
    // Fenster: Ziel und die ihm nächsten Punkte des Baums
    let bd = Infinity, bx = gx0, by = gy0
    const hd = (x: number, y: number) => { const dx = x < gx0 ? gx0 - x : x > gx1 ? x - gx1 : 0, dy = y < gy0 ? gy0 - y : y > gy1 ? y - gy1 : 0; return dx > dy ? dx + 0.41421356 * dy : dy + 0.41421356 * dx }
    for (const s of tree) { const c = s % N, x = c % nx, y = (c - x) / nx, d = hd(x, y); if (d < bd) { bd = d; bx = x; by = y } }
    const m = Math.ceil(margin / P + bd * 0.35)
    wx0 = Math.max(0, Math.min(wx0, bx) - m); wx1 = Math.min(nx - 1, Math.max(wx1, bx) + m); wy0 = Math.max(0, Math.min(wy0, by) - m); wy1 = Math.min(ny - 1, Math.max(wy1, by) + m)
    const ww = wx1 - wx0 + 1, wh = wy1 - wy0 + 1, wn = ww * wh, S = wn * NL * 9
    if (S > cap) { cap = S; gs = new Float32Array(S); from = new Uint8Array(S); ep = new Uint16Array(S); epoch = 0 }
    if (epoch >= 32700) { ep.fill(0); epoch = 0 }
    epoch++; const OPEN = epoch * 2, DONE = OPEN + 1
    head.fill(-1); pn = 0; let cur = BK, live = 0
    const push = (f: number, k: number) => { if (pn === pState.length) { const a = new Int32Array(2 * pn), b = new Int32Array(2 * pn); a.set(pState); b.set(pNext); pState = a; pNext = b } const i = Math.floor(f * 2); if (i < cur) cur = i; const h = i & (BK - 1); pState[pn] = k; pNext[pn] = head[h]; head[h] = pn++; live++ }
    let base = Infinity
    for (const s of tree) { const l = Math.floor(s / N), c = s - l * N, x = c % nx, y = (c - x) / nx; if (x < wx0 || x > wx1 || y < wy0 || y > wy1) continue; const k = ((l * wn + (y - wy0) * ww + x - wx0) * 9 + 8); gs[k] = 0; from[k] = 0; ep[k] = OPEN; const f = hd(x, y); base = Math.min(base, f); push(f, k) }
    if (!live) return null
    cur = Math.floor(base * 2)
    const kn = t.kn, kw = t.kw, kv = t.kv, kt = t.kt, id = t.id, nOwn = kn.own, nOcc = kn.occ, tOwn = kt.own, tOcc = kt.occ, wOwn = kw?.own, wOcc = kw?.occ, vOwn = kv.own, vOcc = kv.occ
    const occC = pf * 6, viaC = COST.via * (t.viaFactor ?? 1) / P, narrow = t.narrow, alone = polishing ? COST.alone : 0, bnd = NL * N
    let end = -1
    while (live > 0) {
      let h = cur & (BK - 1); while (head[h] < 0) { cur++; h = cur & (BK - 1) }
      const it = head[h]; head[h] = pNext[it]; live--
      const k = pState[it]; if (ep[k] === DONE) continue; ep[k] = DONE
      const d0 = k % 9, sc = (k - d0) / 9, l = Math.floor(sc / wn), wc = sc - l * wn, xx = wc % ww, yy = (wc - xx) / ww, x = xx + wx0, y = yy + wy0, c = y * nx + x, lN = l * N, g0 = gs[k]
      if (goals.has(lN + c)) { end = k; break }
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
          else if (wOcc![i] !== 0) { const small = occ ? Infinity : narrow; if (hard) { if (small === Infinity) continue; u += small } else u += Math.min(small, occC) }
        } else if (occ) { if (hard) continue; u += occC }
        const to = tOwn[i]; if ((to !== 0 && to !== id) || tOcc[i] !== 0) u += COST.tight
        if (alone && bund[(d & 3) * bnd + i] === 0) u += alone
        let g = g0 + (d & 1 ? R2 : 1) * u + bendC[turn]
        const e1 = ex[i]
        if (e0 | e1) {
          // Zelle außerhalb des Pads bestimmt die Seite; im Pad selbst ist jede Richtung recht
          const e = e1 & 8 ? (e0 & 8 ? 0 : e0) : e1 || (e0 & 8 ? 0 : e0)
          if (e & 3) { if (e & 1 ? d !== 0 && d !== 4 : d !== 2 && d !== 6) g += exD; if (e & 4) g += exS }
        }
        const nk = ((l * wn + (Y - wy0) * ww + X - wx0) * 9 + d), q = ep[nk]
        if (q === DONE || (q === OPEN && gs[nk] <= g)) continue
        gs[nk] = g; from[nk] = d0; ep[nk] = OPEN; push(g + hd(X, Y), nk)
      }
      if (NL > 1) { const vo = vOwn[c]; if (vo === 0 || vo === id) { const oc = vOcc[c] !== 0; if (!(oc && hard)) for (let m2 = 0; m2 < NL; m2++) {
        if (m2 === l) continue
        const i = m2 * N + c, no = nOwn[i]; if (no !== 0 && no !== id) continue
        const g = g0 + viaC + (oc ? pf * 30 : 0) + hist[i] * 4, nk = (m2 * wn + wc) * 9 + 8, q = ep[nk]
        if (q === DONE || (q === OPEN && gs[nk] <= g)) continue
        gs[nk] = g; from[nk] = d0 | ((l + 1) << 4); ep[nk] = OPEN; push(g + hd(x, y), nk)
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
  const route = (t: Net) => {
    t.conns = []; t.open = 0; tree.clear()
    exitHints(t.pads, G0, (l, c, code) => { ex[l * N + c] = Math.max(ex[l * N + c], code === 8 ? 8 : code) })
    const left = t.terms.slice(), add = (x: Term) => { for (const q of x.cells) tree.add(q.l * N + q.c) }
    add(left.shift()!)
    while (left.length) {
      let bi = 0, bd = Infinity
      left.forEach((x, i) => { for (const q of x.cells) { const qx = q.c % nx, qy = (q.c - qx) / nx; for (const s of tree) { const c = s % N, sx = c % nx, dx = Math.abs(sx - qx), dy = Math.abs((c - sx) / nx - qy), d = (dx > dy ? dx + 0.4142 * dy : dy + 0.4142 * dx); if (d < bd) { bd = d; bi = i } } } })
      const x = left.splice(bi, 1)[0]
      const p = bd < 0.5 ? [] : search(t, x, 6) ?? search(t, x, Math.max(W, H))
      if (!p) { t.open++; continue }
      if (p.length) { const cn = toConn(t, p); t.conns.push(cn); for (const s of p) tree.add(s); for (const v of cn.vias) for (let l = 0; l < NL; l++) tree.add(l * N + v) }
      add(x)
    }
    exitHints(t.pads, G0, (l, c) => { ex[l * N + c] = 0 })
  }

  // ---------- Verhandeln ----------
  const span = (t: Net) => { let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (const x of t.terms) for (const q of x.cells) { const u = q.c % nx, v = (q.c - u) / nx; a = Math.min(a, u); b = Math.max(b, u); c = Math.min(c, v); d = Math.max(d, v) } return b - a + d - c }
  const order = nets.map(t => ({ t, s: span(t) })).sort((p, q) => q.t.w - p.t.w || p.s - q.s).map(x => x.t)
  const total = o.ms, tNeg = total * 0.65
  const out = (): Board => ({ ...board, tracks: [...board.tracks, ...nets.flatMap(tracksOf)], vias: [...board.vias, ...nets.flatMap(viasOf)], edited: true })
  const end = (c: number, near: Vec2[]) => { const p = at(c); for (const q of near) if (cell(q) === c) return { x: q.x, y: q.y }; return p }
  function tracksOf(t: Net): Track[] { return t.conns.flatMap(cn => cn.segs.map(s => ({ layer: L[s.l], a: at(s.a), b: at(s.b), w: s.wide ? t.w : t.wn, net: t.net }))) }
  function viasOf(t: Net): Via[] { const seen = new Set<number>(); return t.conns.flatMap(cn => cn.vias).filter(v => !seen.has(v) && !!seen.add(v)).map(v => ({ at: at(v), d: t.via.d, drill: t.via.drill, net: t.net })) }
  void end
  let it = 0, best = Infinity, bestIt = 0
  const rounds = o.rounds ?? 60
  let keep: { conns: Conn[]; open: number }[] | null = null
  for (; it < rounds; it++) {
    if (stopped()) { halted = true; break }
    let todo: Net[]
    if (!it) todo = order
    else {
      todo = []
      for (const t of order) { stamp(t, -1); const n = conflicts(t, (l, c) => { hist[l * N + c] += 0.5 }); stamp(t, 1); if (n) todo.push(t) }
      if (todo.length < best) { best = todo.length; bestIt = it; keep = nets.map(t => ({ conns: t.conns, open: t.open })) }
      o.onRound?.(it, todo.length, 'verhandeln')
      if (!todo.length || Date.now() - t0 > tNeg || it - bestIt > 18) break
      if (it % 2) todo.reverse()
    }
    for (const t of todo) { if (it) stamp(t, -1); route(t); stamp(t, 1); if (it && stopped()) { halted = true; break } }
    if (!it) o.onBoard?.(out())
    pf = Math.min(20, pf * 1.3)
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

  // ---------- Nachbessern: jedes Netz noch einmal, die anderen stehen fest ----------
  polishing = true; hist.fill(0)
  for (let p = 0; p < (o.polish ?? 3) && !halted; p++) {
    o.onRound?.(it + p, nets.filter(t => t.open).length, 'nachbessern')
    let changed = 0
    for (const t of p % 2 ? [...order].reverse() : order) {
      if (stopped() || Date.now() - t0 > total) { halted = stopped(); break }
      const old = { conns: t.conns, open: t.open }
      stamp(t, -1); route(t)
      if (t.open > old.open) { t.conns = old.conns; t.open = old.open } else changed++
      stamp(t, 1)
    }
    o.onBoard?.(out())
    if (!changed || Date.now() - t0 > total) break
  }
  return { board: out(), rounds: it, left: nets.filter(t => t.open).map(t => t.net), ms: Date.now() - t0, stopped: halted }
}
