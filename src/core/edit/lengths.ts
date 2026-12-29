// Längenabgleich und Differenzpaare: Längen je Netz messen, Gruppen und Paare gegen ihre Toleranz prüfen und zu kurze
// Netze mit Mäandern verlängern – nur dort, wo der Mäander den Regelabstand zu fremdem Kupfer hält.
import { viaLayers, viaOn, type Board, type Footprint, type Track, type Vec2 } from '../model'
import { GND_RE, netLeaf } from '../netNames'
import { noPair, pairKind, polarity } from './pairKinds'
import { arcPoints, distToSegment, padOutline, pointInPoly } from '../geom'
import { netRules, pattern, rulesOf, skewLimit, type DesignRules, type DiffPair, type LengthGroup } from '../rules'
import { layerDepths } from '../stackup'
import { checkLayout, segSeg } from './copper'
import { buildRouteGrid, pathFree } from './pathfind'
import { lockPlanes } from './route/planes'
import { signalPath, type SignalPath } from './signalPath'
import { meanderForLength, meanderPoints, pathLength, type MeanderOptions } from './routeTools'

const len = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
const plain = (n: string) => n.replace(/^\//, '')
export const trackLen = (t: Track) => t.m ? pathLength(arcPoints(t.a, t.m, t.b, 0.05)) : len(t.a, t.b)

export interface NetLength {
  /** Summe aller Leiterbahnstücke (mm) und Zahl der Vias */
  tracks: number; vias: number
  /** maßgebliche Länge: der Signalweg von Bauteil zu Bauteil (`path`); ohne eindeutigen Weg alle Bahnen und je Via die
   *  Platinendicke (beim Sackloch oder verdeckten Via die Tiefe zwischen seinen Lagen) */
  total: number
  pads: number
  /** Bahnlänge je Kupferlage (ohne Vias) */
  byLayer: Record<string, number>
  path?: SignalPath
}
/** Länge je Netz (Index wie board.nets). `only`: Signalweg nur für diese Netze bestimmen (die übrigen bekommen die Summe). */
export function netLengths(board: Board, only?: Set<number>): NetLength[] {
  const out: NetLength[] = board.nets.map(() => ({ tracks: 0, vias: 0, total: 0, pads: 0, byLayer: {} }))
  for (const t of board.tracks) { const o = out[t.net]; if (o) { const l = trackLen(t); o.tracks += l; o.byLayer[t.layer] = (o.byLayer[t.layer] ?? 0) + l } }
  const height = board.nets.map(() => 0), depth = board.vias.some(v => v.span) ? layerDepths(board) : []
  for (const v of board.vias) if (out[v.net]) {
    out[v.net].vias++
    const l = v.span ? viaLayers(v, board.copperLayers).map(x => depth[board.copperLayers.indexOf(x)]) : []
    height[v.net] += l.length > 1 && l.length < board.copperLayers.length ? Math.abs(l[l.length - 1] - l[0]) : board.thickness || 1.6
  }
  for (const f of board.footprints) for (const p of f.pads) if (p.net && out[p.net] && p.type !== 'np_thru') out[p.net].pads++
  out.forEach((o, n) => {
    const p = o.tracks > 0 && (!only || only.has(n)) ? signalPath(board, n) : null
    if (p) { o.path = p; o.total = p.length } else o.total = o.tracks + height[n]
  })
  return out
}

/** Netze, die zu den Mustern passen (Namen oder * als Platzhalter). */
export function netsMatching(board: Board, pats: string[]): number[] {
  const res = pats.filter(p => p.trim()).map(pattern)
  return board.nets.map((n, i) => ({ n: plain(n), i })).filter(x => x.i > 0 && x.n && res.some(r => r.test(x.n))).map(x => x.i)
}
const netIndex = (board: Board, name: string) => { const k = plain(name).toLowerCase(); return board.nets.findIndex((n, i) => i > 0 && plain(n).toLowerCase() === k) }

export type LengthState = 'ok' | 'short' | 'long' | 'open'
export interface LengthItem { net: number; name: string; length: number; vias: number; pads: number; delta: number; state: LengthState; /** gemessener Weg, z. B. „U1.5 → J2.3“; fehlt, wenn nur die Summe aller Bahnen bekannt ist */ way?: string }
export interface GroupReport { group: LengthGroup; target: number; items: LengthItem[]; ok: boolean }
export interface PairReport { pair: DiffPair; p: LengthItem | null; n: LengthItem | null; skew: number; ok: boolean; missing?: string }
export interface LengthReport { groups: GroupReport[]; pairs: PairReport[] }

/**
 * Prüft Längengruppen und Differenzpaare. `open`: Netze mit offenen Verbindungen – ihre Länge ist noch nicht endgültig.
 * Ziel einer Gruppe ist die feste Vorgabe oder sonst das längste Netz der Gruppe.
 */
export function lengthReport(board: Board, rules: DesignRules = rulesOf(board), open: Set<number> = new Set()): LengthReport {
  const L = netLengths(board, new Set([...(rules.lengthGroups ?? []).flatMap(g => netsMatching(board, g.nets)), ...(rules.diffPairs ?? []).flatMap(p => [netIndex(board, p.p), netIndex(board, p.n)])]))
  const item = (net: number, target: number, tol: number): LengthItem => {
    const l = L[net], delta = l.total - target
    const state: LengthState = open.has(net) || l.tracks === 0 ? 'open' : delta < -tol - 1e-9 ? 'short' : delta > tol + 1e-9 ? 'long' : 'ok'
    return { net, name: plain(board.nets[net]), length: l.total, vias: l.path?.vias ?? l.vias, pads: l.pads, delta, state, ...(l.path ? { way: `${l.path.from} → ${l.path.to}` } : {}) }
  }
  const groups = (rules.lengthGroups ?? []).map(g => {
    const nets = netsMatching(board, g.nets)
    const routed = nets.filter(n => L[n].tracks > 0)
    const target = g.target && g.target > 0 ? g.target : routed.length ? Math.max(...routed.map(n => L[n].total)) : 0
    const items = nets.map(n => item(n, target, g.tol)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    return { group: g, target, items, ok: items.length > 0 && items.every(i => i.state === 'ok') }
  })
  const pairs = (rules.diffPairs ?? []).map(pr => {
    const ip = netIndex(board, pr.p), iN = netIndex(board, pr.n)
    if (ip < 0 || iN < 0) return { pair: pr, p: null, n: null, skew: 0, ok: false, missing: `Netz ${ip < 0 ? pr.p : pr.n} gibt es auf der Platine nicht` }
    const target = Math.max(L[ip].total, L[iN].total), limit = skewLimit(pr)
    const p = item(ip, target, limit), n = item(iN, target, limit)
    const skew = Math.abs(L[ip].total - L[iN].total)
    return { pair: pr, p, n, skew, ok: p.state !== 'open' && n.state !== 'open' && skew <= limit + 1e-9 }
  })
  return { groups, pairs }
}

/** Stelle, an der ein Netz im Layout gezeigt wird: Mitte seines längsten Leiterbahnstücks. */
export function netSpot(board: Board, net: number): Vec2 {
  let best: Track | null = null, bl = -1
  for (const t of board.tracks) if (t.net === net) { const l = len(t.a, t.b); if (l > bl) { bl = l; best = t } }
  if (best) return { x: (best.a.x + best.b.x) / 2, y: (best.a.y + best.b.y) / 2 }
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net) return p.at
  return { x: (board.bbox.minX + board.bbox.maxX) / 2, y: (board.bbox.minY + board.bbox.maxY) / 2 }
}

// ---------- Differenzpaare erkennen ----------

/** Ethernet auf der Platine? Dann meinen TXP/TXN und RX± die Leitungen zum PHY. */
const ETHERNET = /RJ-?45|8P8C|MAGJACK|HR911|HFJ11|ARJP11|RJMG\d|ETHERNET|LAN87\d\d|W5[15]00|KSZ[89]|DP83[68]|RTL8[12]\d\d|IP101|ENC28J60|ENC424J|ADIN1[123]|CH39[05]/i
const byEthernet = new WeakMap<Footprint[], boolean>()
export function hasEthernet(board: Board): boolean {
  let v = byEthernet.get(board.footprints)
  if (v === undefined) byEthernet.set(board.footprints, v = board.footprints.some(f => ETHERNET.test(`${f.value} ${f.lib}`)))
  return v
}

/** Leitungen eines HDMI-Steckers heißen oft nur CK und D0 bis D2 (so auch in der Norm) – das sagt erst zusammen mit dem Bauteil etwas */
const HDMI_LINE = /(^|[^A-Z])(CK|CLK|CLOCK|C|(D|DATA|TX)_?[0-2C])[_-]?[+PN-]$/
const byHdmi = new WeakMap<Footprint[], Set<number>>()
/** Hängt das Netz an einem Bauteil, das nach Wert oder Bauform ein HDMI-Teil ist? */
function onHdmi(board: Board, net: number): boolean {
  let v = byHdmi.get(board.footprints)
  if (!v) byHdmi.set(board.footprints, v = new Set(board.footprints.filter(f => /HDMI/i.test(`${f.value} ${f.lib}`)).flatMap(f => f.pads.map(p => p.net))))
  return v.has(net)
}

/** Schlägt Differenzpaare aus den Netznamen vor (USB_DP/USB_DM, TRD0+/TRD0−, TXP/TXN, CANH/CANL, LVDS_P/LVDS_N …). Leistungsanschlüsse wie LED+/LED− sind keine. */
export function suggestPairs(board: Board, rules: DesignRules = rulesOf(board)): DiffPair[] {
  // Schaltplanblätter haben dieselben Blattnamen: Zum Partner gehört derselbe Pfad
  const key = (n: string) => { const i = n.lastIndexOf('/'); return (i > 0 ? n.slice(0, i + 1).toUpperCase() : '') + netLeaf(n).replace(/[−–]/g, '-') }
  const names = new Map(board.nets.map((n, i) => [key(n), i] as const).filter(([n, i]) => i > 0 && n))
  const taken = new Set<number>([...(rules.diffPairs ?? []).flatMap(p => [netIndex(board, p.p), netIndex(board, p.n)])])
  const out: DiffPair[] = [], used = new Set((rules.diffPairs ?? []).map(p => p.name))
  for (const [up, i] of names) {
    if (taken.has(i)) continue
    const leaf = netLeaf(up), kind = pairKind(leaf)
    if (GND_RE.test(leaf) || noPair(leaf)) continue
    for (const s of polarity(leaf)) {
      if (!s.positive) continue
      const j = names.get(up.slice(0, up.length - leaf.length) + s.other)
      if (j === undefined || j === i || taken.has(j)) continue
      // Der Name ist der Schlüssel in den Regeln: TX+/TX− und TXP/TXN dürfen nicht beide „TX" heißen
      const stem = s.base || plain(board.nets[i]); let name = stem; for (let k = 2; used.has(name); k++) name = `${stem} ${k}`
      used.add(name)
      out.push({ name, p: plain(board.nets[i]), n: plain(board.nets[j]), gap: Math.max(0.15, rules.clearance), ...((!kind || kind.id === 'serial') && HDMI_LINE.test(leaf) && (onHdmi(board, i) || onHdmi(board, j)) ? { kind: 'hdmi' } : kind?.id === 'serial' && hasEthernet(board) ? { kind: 'ethernet' } : {}) }) // ohne eigene Grenze: Es gilt der Richtwert, und die Meldungen nennen ihn auch so
      taken.add(i); taken.add(j)
      break
    }
  }
  return out
}

/** Paar, zu dem das Netz gehört, und das Partnernetz. */
export function pairOf(board: Board, rules: DesignRules, net: number): { pair: DiffPair; partner: number; positive: boolean } | null {
  for (const pair of rules.diffPairs ?? []) {
    const ip = netIndex(board, pair.p), iN = netIndex(board, pair.n)
    if (ip === net && iN > 0) return { pair, partner: iN, positive: true }
    if (iN === net && ip > 0) return { pair, partner: ip, positive: false }
  }
  return null
}

/** Nächstes Pad (oder Via) des Partnernetzes in der Nähe – Startpunkt der zweiten Bahn beim gemeinsamen Verlegen. */
export function partnerStart(board: Board, partner: number, near: Vec2, layer: string, reach = 4): Vec2 | null {
  let best: Vec2 | null = null, bd = reach
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.net !== partner || p.type === 'np_thru') continue
    if (p.type !== 'thru' && !p.layers.includes(layer) && !p.layers.includes('*.Cu')) continue
    const d = len(p.at, near); if (d < bd) { bd = d; best = p.at }
  }
  for (const v of board.vias) if (v.net === partner && viaOn(v, layer, board)) { const d = len(v.at, near); if (d < bd) { bd = d; best = v.at } }
  return best
}

// ---------- Angleichen ----------

export interface TuneOptions {
  /** größter Ausschlag zur Seite (mm) */
  maxAmp: number
  /** Schenkelabstand Mitte zu Mitte; leer = 3 × Bahnbreite, mindestens Breite + Regelabstand */
  pitch?: number
  sides?: MeanderOptions['sides']
  chamfer?: boolean
}
export interface TuneResult { board: Board; before: number; after: number; reached: boolean; meanders: number; reason?: string }

/**
 * Verlängert das Netz auf `target` (Gesamtlänge wie in netLengths), indem gerade Leiterbahnstücke durch Mäander ersetzt
 * werden – längste Stücke zuerst. Jeder Mäander wird gegen fremdes Kupfer und die Kante geprüft; passt er nicht, wird
 * der Ausschlag verkleinert oder die andere Seite versucht. Reicht der Platz nicht, bleibt der Rest offen (reached=false).
 * Flächen füllt der Aufrufer neu (im Layout je nach Schalter „Nach jeder Änderung neu füllen“); `edited` hält das bis zur Fertigung fest.
 */
export function tuneNet(board: Board, net: number, target: number, o: TuneOptions): TuneResult {
  const rules = rulesOf(board), clr = netRules(board, rules)[net]?.clearance ?? rules.clearance
  const only = new Set([net]), L0all = netLengths(board, only)[net], before = L0all?.total ?? 0
  let need = target - before
  if (need <= 0.005) return { board, before, after: before, reached: true, meanders: 0 }
  // verlängert wird nur der Signalweg – ein Mäander in einer Stichleitung hilft nichts
  const own = board.tracks.map((t, i) => ({ t, i })).filter(x => x.t.net === net && !x.t.m && (!L0all?.path || L0all.path.tracks.has(x.i)))
  if (!own.length) return { board, before, after: before, reached: false, meanders: 0, reason: 'Das Netz hat noch keine geraden Leiterbahnstücke.' }
  const w = Math.max(...own.map(x => x.t.w))
  const pitch = o.pitch && o.pitch > 0 ? o.pitch : Math.max(w + clr, w * 3)
  const grid = buildRouteGrid(lockPlanes(board).board, net, w)
  const cands = own.filter(x => len(x.t.a, x.t.b) >= pitch * 2.5).sort((a, b) => len(b.t.a, b.t.b) - len(a.t.a, a.t.b))
  if (!cands.length) return { board, before, after: before, reached: false, meanders: 0, reason: `Kein gerades Stück ist lang genug für einen Mäander (mindestens ${(pitch * 2.5).toFixed(2).replace('.', ',')} mm).` }
  const repl = new Map<number, Vec2[]>()
  // Der Mäander hält auch zum eigenen Netz Abstand (andere Bahnen, frühere Mäander, Pads, Vias) – sonst wäre er überbrückt.
  const ownPads = board.footprints.flatMap(f => f.pads.filter(p => p.net === net && p.type !== 'np_thru').map(p => ({ poly: padOutline(p), on: (l: string) => p.type === 'thru' || p.layers.includes(l) })))
  const ownVias = board.vias.filter(v => v.net === net)
  const selfFree = (pts: Vec2[], i: number, layer: string) => {
    for (let k = Math.min(1, pts.length - 1); k < pts.length; k++) {
      const a = pts[Math.max(0, k - 1)], b = pts[k]
      for (let j = 0; j < board.tracks.length; j++) {
        const t = board.tracks[j]; if (j === i || t.net !== net || t.layer !== layer) continue
        const p = repl.get(j) ?? (t.m ? arcPoints(t.a, t.m, t.b, 0.05) : [t.a, t.b])
        for (let m = 1; m < p.length; m++) if (segSeg(a, b, p[m - 1], p[m]).d < (w + t.w) / 2 + clr - 1e-6) return false
      }
      if (ownVias.some(v => viaOn(v, layer, board) && distToSegment(v.at, a, b) < (v.d + w) / 2 + clr - 1e-6)) return false
      if (ownPads.some(q => q.on(layer) && (pointInPoly(a.x, a.y, q.poly) || q.poly.some((c, m) => segSeg(a, b, c, q.poly[(m + 1) % q.poly.length]).d < w / 2 + clr - 1e-6)))) return false
    }
    return true
  }
  /** längster Abschnitt einer Bahn, der auf dem Signalweg liegt und weit genug von Pads, Vias und Nachbarbahnen des eigenen Netzes entfernt ist */
  const middle = (t: Track, i: number): [Vec2, Vec2] | null => {
    const l = len(t.a, t.b), at = (s: number): Vec2 => ({ x: t.a.x + (t.b.x - t.a.x) * s / l, y: t.a.y + (t.b.y - t.a.y) * s / l })
    const [from, to] = L0all?.path?.tracks.get(i) ?? [0, l]
    let s0 = 0, s1 = 0, start = -1
    for (let s = from; s <= to + 0.05; s += 0.05) {
      const free = s <= to && selfFree([at(s)], i, t.layer)
      if (free && start < 0) start = s
      if (!free && start >= 0) { if (s - 0.05 - start > s1 - s0) { s0 = start; s1 = s - 0.05 } start = -1 }
    }
    const r = (p: Vec2) => ({ x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 })
    return s1 - s0 >= pitch * 2.5 ? [r(at(s0)), r(at(s1))] : null
  }
  for (const { t, i } of cands) {
    if (need <= 0.005) break
    const mid = middle(t, i); if (!mid) continue
    const [ma, mb] = mid, L0 = len(ma, mb)
    let best: { pts: Vec2[]; gain: number } | null = null
    for (const sides of o.sides ? [o.sides] : (['both', 'left', 'right'] as const)) {
      const base: MeanderOptions = { amp: 0, pitch, sides, chamfer: o.chamfer ?? true }
      // Ausschlag schrittweise verkleinern, bis der Mäander frei liegt
      for (let cap = o.maxAmp; cap >= Math.max(w, pitch / 2); cap *= 0.75) {
        const fit = meanderForLength(ma, mb, base, L0 + need, cap)
        if (fit.amp <= 0) break
        const pts = meanderPoints(ma, mb, { ...base, amp: fit.amp })
        if (pts.length <= 2) break
        if (pathFree(grid, t.layer, pts) && selfFree(pts, i, t.layer)) { const gain = pathLength(pts) - L0; if (!best || gain > best.gain) best = { pts, gain }; break }
      }
      if (best && best.gain >= need - 0.005) break
    }
    if (best && best.gain > 0.01) { repl.set(i, [...(len(t.a, ma) > 1e-6 ? [t.a] : []), ...best.pts, ...(len(mb, t.b) > 1e-6 ? [t.b] : [])]); need -= best.gain }
  }
  if (!repl.size) return { board, before, after: before, reached: false, meanders: 0, reason: 'Neben den Leiterbahnen ist kein Platz für einen Mäander – Ausschlag erhöhen oder die Bahn mit mehr Abstand neu verlegen.' }
  const tracks: Track[] = []
  board.tracks.forEach((t, i) => { const p = repl.get(i); if (!p) tracks.push(t); else for (let k = 1; k < p.length; k++) tracks.push({ ...t, a: p[k - 1], b: p[k], m: undefined }) })
  const next = { ...board, tracks, edited: true }
  const after = netLengths(next, only)[net].total
  return { board: next, before, after, reached: need <= 0.005 + 1e-9 || after >= target - 0.005, meanders: repl.size, reason: need > 0.01 ? `Es fehlen noch ${need.toFixed(2).replace('.', ',')} mm – mehr Platz oder größerer Ausschlag nötig.` : undefined }
}

export interface MatchResult { board: Board; tuned: { net: number; name: string; before: number; after: number; reached: boolean; reason?: string }[]; tooLong: string[] }

/**
 * Gleicht alle Gruppen und Paare an: zu kurze Netze werden auf das Ziel verlängert (bei Paaren das kürzere auf das
 * längere). Zu lange Netze lassen sich nicht automatisch kürzen – sie werden zurückgemeldet.
 */
export function matchLengths(board: Board, o: TuneOptions, only?: { group?: string; pair?: string }): MatchResult {
  const tuned: MatchResult['tuned'] = [], tooLong: string[] = []
  // Ein halb verlegtes Netz ist nicht zu kurz, sondern nicht fertig
  const open = new Set(checkLayout(board).airwires.map(a => a.net))
  let b = board
  const fix = (net: number, target: number) => {
    const r = tuneNet(b, net, target, o)
    if (r.meanders) b = r.board
    tuned.push({ net, name: plain(board.nets[net]), before: r.before, after: r.after, reached: r.reached, reason: r.reason })
  }
  const rules = rulesOf(board)
  for (const g of rules.lengthGroups ?? []) {
    if (only && only.group !== g.name) continue
    const rep = lengthReport(b, rulesOf(b), open).groups.find(x => x.group.name === g.name)
    if (!rep) continue
    // auf die Mitte des Toleranzfensters zielen, wenn das Ziel das längste Netz ist – sonst genau aufs Ziel
    for (const it of rep.items) {
      if (it.state === 'short') fix(it.net, rep.target - Math.min(g.tol / 2, 0.05))
      else if (it.state === 'long') tooLong.push(`${it.name} (${g.name}) ist ${it.delta.toFixed(2).replace('.', ',')} mm zu lang`)
    }
  }
  for (const pr of rules.diffPairs ?? []) {
    if (only && only.pair !== pr.name) continue
    const rep = lengthReport(b, rulesOf(b), open).pairs.find(x => x.pair.name === pr.name)
    if (!rep?.p || !rep.n || rep.ok || rep.p.state === 'open' || rep.n.state === 'open') continue
    const short = rep.p.length < rep.n.length ? rep.p : rep.n
    fix(short.net, Math.max(rep.p.length, rep.n.length) - Math.min(skewLimit(pr) / 2, 0.02))
  }
  return { board: b, tuned, tooLong }
}

/** Längengruppe setzen (gleichnamige wird ersetzt; leere Netzliste entfernt sie). */
export function setLengthGroup(rules: DesignRules, g: LengthGroup, old = g.name): DesignRules {
  const rest = (rules.lengthGroups ?? []).filter(x => x.name !== old && x.name !== g.name)
  return { ...rules, lengthGroups: g.nets.some(n => n.trim()) ? [...rest, g] : rest }
}
/** Differenzpaar setzen (gleichnamiges wird ersetzt); null entfernt es. */
export function setDiffPair(rules: DesignRules, p: DiffPair | null, old?: string): DesignRules {
  const rest = (rules.diffPairs ?? []).filter(x => x.name !== old && x.name !== p?.name)
  return { ...rules, diffPairs: p ? [...rest, p] : rest }
}
