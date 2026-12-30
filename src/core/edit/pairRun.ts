// Differenzpaare messen, wie sie liegen: Abschnitte mit gleicher Breite und gleichem Spalt, und der Vergleich mit dem eingetragenen Spalt.
// Regelprüfung, Impedanz und das Messwerkzeug der KI lesen dieselbe Messung.
import type { Board, Track, Vec2 } from '../model'
import { arcPoints, distToSegment, padOutline, pointInPoly } from '../geom'
import { rulesOf, type DiffPair } from '../rules'
import { kindOfPair, noPair } from './pairKinds'
import { isCoaxJack } from '../parts/coax'

export interface Section { layer: string; w: number; gap: number; len: number; at: Vec2; pts: Vec2[]; /** Länge, für die jeder Punkt steht (mm) */ lens: number[]; /** je Punkt: Richtung quer zur Bahn, vom Partner weg */ away: Vec2[] }
/** Abschnitte, in denen zwei Netze parallel auf derselben Lage laufen, nach Bahnbreite und freiem Abstand zusammengefasst (längster zuerst). */
export function coupledRun(board: Board, p: number, n: number): { sections: Section[]; total: number } {
  // Bögen in Sehnen von höchstens 0,02 rad: So gelten zwei Sehnen gleichlaufender Bögen noch als parallel
  const segs = (net: number): Pick<Track, 'a' | 'b' | 'w' | 'layer'>[] => board.tracks.filter(t => t.net === net).flatMap(t => {
    if (!t.m) return [t]
    const { a, m, b } = t, A = Math.hypot(b.x - m.x, b.y - m.y), B = Math.hypot(b.x - a.x, b.y - a.y), C = Math.hypot(m.x - a.x, m.y - a.y), F = Math.abs((m.x - a.x) * (b.y - a.y) - (m.y - a.y) * (b.x - a.x))
    const q = arcPoints(a, m, b, F > 1e-9 ? 0.02 * (A * (B || C) * C) / (2 * F) : 1); return q.slice(1).map((e, i) => ({ a: q[i], b: e, w: t.w, layer: t.layer }))
  })
  const P = segs(p), N = segs(n), out = new Map<string, Section & { l1: number }>()
  const total = Math.max(1e-9, P.reduce((s, t) => s + Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), 0))
  for (const a of P) {
    const L = Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y); if (L < 1e-6) continue
    const ux = (a.b.x - a.a.x) / L, uy = (a.b.y - a.a.y) / L
    const cand: { s0: number; s1: number; gap: number; w: number; k: number }[] = []
    for (const b of N) {
      if (b.layer !== a.layer) continue
      const lb = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y); if (lb < 1e-6 || Math.abs(ux * (b.b.y - b.a.y) - uy * (b.b.x - b.a.x)) / lb > 0.02) continue
      const s = (q: Vec2) => (q.x - a.a.x) * ux + (q.y - a.a.y) * uy, so = ((b.a.x + b.b.x) / 2 - a.a.x) * uy - ((b.a.y + b.b.y) / 2 - a.a.y) * ux, off = Math.abs(so)
      const s0 = Math.max(0, Math.min(s(b.a), s(b.b))), s1 = Math.min(L, Math.max(s(b.a), s(b.b))), gap = off - (a.w + b.w) / 2
      // weiter auseinander als das Zehnfache der Bahnbreite koppelt nichts mehr
      if (s1 - s0 > 1e-6 && gap > 0 && gap < 10 * Math.max(a.w, b.w)) cand.push({ s0, s1, gap, w: (a.w + b.w) / 2, k: so > 0 ? -1 : 1 })
    }
    // je Stelle nur die nächste Bahn des Partners
    const cuts = [...new Set(cand.flatMap(c => [c.s0, c.s1]))].sort((x, y) => x - y)
    for (let i = 1; i < cuts.length; i++) {
      const m = (cuts[i - 1] + cuts[i]) / 2, len = cuts[i] - cuts[i - 1], c = cand.filter(c => c.s0 <= m && c.s1 >= m).sort((x, y) => x.gap - y.gap)[0]; if (!c || len < 1e-6) continue
      const key = `${a.layer}|${c.w.toFixed(2)}|${c.gap.toFixed(2)}`, at = { x: a.a.x + ux * m, y: a.a.y + uy * m }
      let e = out.get(key); if (!e) out.set(key, e = { layer: a.layer, w: c.w, gap: c.gap, len: 0, at, pts: [], lens: [], away: [], l1: 0 })
      e.len += len; if (len > e.l1) { e.l1 = len; e.at = at }
      for (let k = 0, m = Math.max(1, Math.ceil(len / 0.5)); k < m; k++) { const x = cuts[i - 1] + len * (k + 0.5) / m; e.pts.push({ x: a.a.x + ux * x, y: a.a.y + uy * x }); e.lens.push(len / m); e.away.push({ x: uy * c.k, y: -ux * c.k }) }
    }
  }
  return { sections: [...out.values()].sort((a, b) => b.len - a.len), total }
}

/** So nah an Pad oder Via eines der beiden Netze fächert das Paar auf (mm, geschätzt): Dort zählt der Spalt nicht */
const FAN_OUT = 2
/** Abweichung, die Raster und Rundung erklären (mm), und als Anteil des Sollwerts; beides Richtwerte */
const TOL = 0.03, TOL_SHARE = 0.2
/** Kürzer verstimmt es das Paar kaum (mm, Richtwert); ganz getrennt darf es an Steckern etwas länger laufen */
const OFF_MIN = 2, APART_MIN = 5
export interface PairGap {
  /** Länge des ersten Netzes und davon parallel zum zweiten geführt (mm) */
  total: number; parallel: number
  /** Spalt auf dem parallelen Teil ohne die Enden an Pads und Vias (mm); fehlt, wenn nichts bleibt */
  min?: number; avg?: number; max?: number
  /** Länge, auf der er vom Sollwert abweicht, und der längste Abschnitt davon */
  off: number
  /** Länge ohne die Enden, davon gemessen, und davon ohne Partner in der Nähe: weiter weg als das Zehnfache der Bahnbreite oder auf einer anderen Lage */
  free: number; measured: number; apart: number; apartAt?: { at: Vec2; layer: string }
  worst?: { gap: number; layer: string; at: Vec2; len: number }
}
/** Spalt eines verlegten Paars, gemessen von Kante zu Kante */
export function pairGap(board: Board, pair: DiffPair, p: number, n: number): PairGap {
  const run = coupledRun(board, p, n), ends = board.footprints.flatMap(f => f.pads.filter(q => q.net === p || q.net === n)).map(q => ({ c: q.at, poly: padOutline(q) }))
  const vias = board.vias.filter(v => v.net === p || v.net === n)
  const atEnd = (x: Vec2) => vias.some(v => Math.hypot(v.at.x - x.x, v.at.y - x.y) < v.d / 2 + FAN_OUT) || ends.some(e => Math.hypot(e.c.x - x.x, e.c.y - x.y) < 20 && (pointInPoly(x.x, x.y, e.poly) || e.poly.some((q, i) => distToSegment(x, q, e.poly[(i + 1) % e.poly.length]) < FAN_OUT)))
  const out: PairGap = { total: run.total, parallel: 0, off: 0, free: 0, measured: 0, apart: 0 }, tol = Math.max(TOL, pair.gap * TOL_SHARE); let sum = 0, len = 0
  for (const s of run.sections) {
    out.parallel += s.len
    const on = s.pts.map(x => !atEnd(x)), free = s.pts.filter((_, i) => on[i]); if (!free.length) continue
    const l = s.lens.reduce((v, x, i) => v + (on[i] ? x : 0), 0); sum += s.gap * l; len += l
    out.min = Math.min(out.min ?? Infinity, s.gap); out.max = Math.max(out.max ?? 0, s.gap)
    if (Math.abs(s.gap - pair.gap) > tol) { out.off += l; if (!out.worst || l > out.worst.len) out.worst = { gap: s.gap, layer: s.layer, at: free[free.length >> 1], len: l } }
  }
  if (len) out.avg = sum / len
  out.measured = len
  // Von beiden Bahnen aus gesehen: Macht nur eine einen Umweg, fehlt der anderen dort kein Partner
  const P = alone(board, p, n, atEnd), N = alone(board, n, p, atEnd)
  return { ...out, ...(N.apart > P.apart ? N : P) }
}
/** Länge der Bahnen von p abseits der Pads und davon ohne Bahn von n in der Nähe */
function alone(board: Board, p: number, n: number, atEnd: (x: Vec2) => boolean): Pick<PairGap, 'free' | 'apart' | 'apartAt'> {
  const out: Pick<PairGap, 'free' | 'apart' | 'apartAt'> = { free: 0, apart: 0 }
  const other = board.tracks.filter(t => t.net === n).map(t => ({ t, pts: t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b] }))
  for (const t of board.tracks) if (t.net === p) {
    const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.y - a.y), m = Math.max(1, Math.ceil(L / 0.5))
      for (let k = 0; k < m; k++) {
        const x = { x: a.x + (b.x - a.x) * (k + 0.5) / m, y: a.y + (b.y - a.y) * (k + 0.5) / m }; if (atEnd(x)) continue
        out.free += L / m
        if (other.some(o => o.t.layer === t.layer && o.pts.some((q, j) => j > 0 && distToSegment(x, o.pts[j - 1], q) - (t.w + o.t.w) / 2 < 10 * Math.max(t.w, o.t.w)))) continue
        out.apart += L / m; out.apartAt ??= { at: x, layer: t.layer }
      }
    }
  }
  return out
}
/** Läuft ein spürbarer Teil gar nicht nebeneinander? Auf zwei Koaxbuchsen ist das Absicht */
export function tooFar(board: Board, pair: DiffPair, g: PairGap): boolean {
  const id = (x: string) => board.nets.findIndex(m => m.replace(/^\//, '').toLowerCase() === x.replace(/^\//, '').toLowerCase()), p = id(pair.p), n = id(pair.n)
  const own = (x: number, y: number) => board.footprints.some(f => isCoaxJack(f) && f.pads.some(q => q.net === x) && !f.pads.some(q => q.net === y))
  return g.apart > APART_MIN && g.apart > 0.1 * g.free && !(own(p, n) && own(n, p))
}
/** Ist der Spalt eine Vorgabe des Nutzers? Eine Voreinstellung der Datei und der Spalt, den BoardLab einem langsamen Bus (CAN, RS-485) selbst einträgt, sind keine */
export function gapWanted(board: Board, pair: DiffPair): boolean {
  if (pair.stdGap !== undefined && Math.abs(pair.gap - pair.stdGap) < 1e-6) return false
  return !(kindOfPair(pair)?.slow && Math.abs(pair.gap - Math.max(0.15, rulesOf(board).clearance)) < 1e-6)
}
/** Stimmt der Spalt? undefined, wenn zu wenig vom Weg messbar ist oder er von einem Wert abweicht, den niemand vorgegeben hat */
export const gapOk = (board: Board, pair: DiffPair, g: PairGap): boolean | undefined => gapWrong(board, pair, g) ? false : g.free > 0 && g.measured >= 0.5 * g.free && (gapWanted(board, pair) || g.off <= OFF_MIN) ? true : undefined
/** Muss gemeldet werden? Ohne Vorgabe zählt die Weite des Spalts nicht, wohl aber, dass ein schnelles Paar gar nicht nebeneinander läuft */
export function gapWrong(board: Board, pair: DiffPair, g: PairGap): boolean {
  // LED+ und LED−, Motor, Versorgung: kein Signalpaar
  if (!pair.kind && (noPair(pair.p) || noPair(pair.n))) return false
  if (!gapWanted(board, pair)) return !!kindOfPair(pair) && !kindOfPair(pair)!.slow && tooFar(board, pair, g)
  return g.off > OFF_MIN && g.off > 0.1 * g.measured || tooFar(board, pair, g)
}
