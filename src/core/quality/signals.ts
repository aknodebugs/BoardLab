// Empfindliche Leitungen: ungleich lange Quarzanschlüsse und fremde Bahnen dicht neben Antennen- und HF-Leitungen
import { netShown } from '../netNames'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import { distToSegment } from '../geom'
import { rulesOf } from '../rules'
import { wild } from '../wildcard'
import { netLeaf, netRole } from '../netNames'
import { clean, D, de, lerp, netInfo, octile, pairsOf, r2, SegIndex, segsByNet, type Spot } from './common'
import { netGraph, shortest } from './netGraph'

/** Ab dieser Länge (mm), diesem Verhältnis und diesem Unterschied (mm) fallen ungleiche Quarzleitungen auf. Richtwerte: Hersteller verlangen „kurz und
 *  symmetrisch" (ST AN2867), aber keine Zahl; 3 mm Bahn über einer Fläche in 0,2 mm Abstand bringen rund 0,3 pF mehr Last */
export const XTAL = { long: 8, ratio: 1.35, diff: 3 }
/** 3-W-Regel: Mitte zu Mitte mindestens die dreifache Bahnbreite (Montrose, „EMC and the Printed Circuit Board"), an der Kante gemessen also zwei Bahnbreiten – so zählt auch ein breiter Nachbar richtig; im Umkreis der eigenen Pads (mm) gibt das Gehäuse den Abstand vor */
export const RF = { w: 3, pad: 1, min: 1 }

export const isCrystal = (f: Footprint) => !f.dnp && (/^(Y|XTAL|QZ)\d/i.test(f.ref) || /crystal|quarz|resonator/i.test(f.lib) || /^[XQ]\d/i.test(f.ref) && /crystal|quarz|xtal|\d\s*[MK]HZ/i.test(`${f.value} ${f.lib}`))
/** Fertiger Oszillator statt Quarz: Ein Anschluss hängt an einer Versorgung. Er treibt seine Leitung selbst */
export const isOscillator = (f: Footprint, rail: (n: number) => boolean) => f.pads.some(p => p.net > 0 && rail(p.net))
const SIDE = /^(R|RN|C|L|FB|D|TP|JP|Y|X|XTAL|QZ)\d/i
export interface CrystalInfo { ref: string; nets: [string, string]; /** Weg vom Quarz zum Baustein (mm) */ len: [number, number]; at: Vec2; uneven: boolean }
/** Quarze mit beiden Wegen zum Baustein. Gesucht wird über das Bauteil: Netznamen dürfen beliebig sein. Unverlegte fehlen. */
export function crystals(board: Board): CrystalInfo[] {
  const list = board.footprints.filter(isCrystal); if (!list.length) return []
  const { ground, rails, pads } = netInfo(board), segs = segsByNet(board), out: CrystalInfo[] = []
  /** Weg im Kupfer vom Pad zum nächsten Baustein, auch hinter einem Serienwiderstand */
  const way = (net: number, start: Pad, from: Footprint, not: number[], depth = 0): number => {
    const ps = pads.get(net) ?? [], S = segs.get(net), i = ps.findIndex(x => x.p === start); if (!S || i < 0) return NaN
    const g = netGraph(board, S, board.vias.filter(v => v.net === net), ps), { dist } = shortest(g, g.pad[i], e => e.len), at = (k: number) => dist[g.pad[k]]
    const chip = ps.flatMap((x, k) => x.f !== from && !SIDE.test(x.f.ref) && Number.isFinite(at(k)) ? [at(k)] : []); if (chip.length) return Math.min(...chip)
    for (const [k, x] of ps.entries()) if (depth < 1 && /^R\d/i.test(x.f.ref) && x.f.pads.length === 2 && Number.isFinite(at(k))) {
      const o = x.f.pads.find(p => p !== x.p)!; if (o.net <= 0 || ground.has(o.net) || not.includes(o.net)) continue
      const w = way(o.net, o, x.f, not, depth + 1); if (Number.isFinite(w)) return at(k) + w
    }
    return NaN
  }
  for (const f of list) {
    const nets = [...new Set(f.pads.map(p => p.net).filter(n => n > 0 && !ground.has(n)))]
    // Oszillatoren haben eine Versorgung und nur einen Ausgang
    if (nets.length !== 2 || nets.some(n => rails.has(n) || netRole(board.nets[n]).role === 'rail')) continue
    const len = nets.map(n => way(n, f.pads.find(p => p.net === n)!, f, nets)) as [number, number]; if (!len.every(Number.isFinite)) continue
    const hi = Math.max(...len), lo = Math.min(...len)
    out.push({ ref: f.ref, nets: nets.map(n => netShown(board, n)) as [string, string], len: [r2(len[0], 1), r2(len[1], 1)], at: f.at, uneven: hi > XTAL.long && hi > XTAL.ratio * lo && hi - lo >= XTAL.diff })
  }
  return out
}

/** HF am Netznamen: Antenne und Signalpfad, keine Steuerleitungen (RF_EN) und keine Versorgung (3V3_RF) */
export const RF_NAME = /^(?:[A-Z0-9]+_)?(?:ANT|ANTENNA|ANTENNE|RF_?(?:IN|OUT|IO|I|O)|RFIO|LNA_?(?:IN|OUT)|PA_?(?:IN|OUT))(?:_?(?:\d+|50|IN|OUT|[PN+-]))*$|^RF_?\d*$/
export const RF_CLASS = /^(RF|HF)|(^|[^A-Z])(RF|HF|ANT|ANTENNA|ANTENNE|50[ _-]?(?:Ω|OHM))(?![A-Z])/i
/** Fremde Bahnen, die auf derselben Lage näher als 3 W neben einer HF-Leitung laufen, schlimmste zuerst. Masse daneben gehört zum Wellenleiter und zählt nicht. */
export function rfNear(board: Board): Spot[] {
  const res = rulesOf(board).classes.filter(c => RF_CLASS.test(c.name)).flatMap(c => c.nets.filter(n => n.trim()).map(n => wild(clean(n.trim()))))
  const { ground, rails, pads } = netInfo(board), rf = new Set(board.nets.flatMap((n, i) => i && n && !ground.has(i) && !rails.has(i) && netRole(n).role === 'signal' && (RF_NAME.test(netLeaf(n)) || res.some(r => r.test(clean(n)))) ? [i] : []))
  if (!rf.size) return []
  const segs = segsByNet(board), wide = Math.max(0, ...[...rf].flatMap(n => (segs.get(n) ?? []).map(s => s.w))), others = [...segs].filter(([n]) => !ground.has(n)).flatMap(([, s]) => s)
  const index = new SegIndex(others, RF.w * wide + 0.1), mate = new Map(pairsOf(board).flatMap(x => [[x.p, x.n], [x.n, x.p]] as const)), by = new Map<string, { a: number; b: number; len: number; gap: number; at: Vec2; layer: string; w: number }>()
  for (const n of rf) for (const s of segs.get(n) ?? []) {
    const own = (pads.get(n) ?? []).filter(x => distToSegment(x.p.at, s.a, s.b) < RF.pad + Math.hypot(x.p.size.x, x.p.size.y) / 2), k = Math.max(1, Math.ceil(s.len / 0.2))
    for (let i = 0; i < k; i++) {
      const p = lerp(s.a, s.b, (i + 0.5) / k); if (own.some(x => D(x.p.at, p) < RF.pad + Math.hypot(x.p.size.x, x.p.size.y) / 2)) continue
      const hit = new Map<number, number>()
      for (const o of index.at(s.layer, p)) if (o.net !== n && mate.get(n) !== o.net) { const gap = distToSegment(p, o.a, o.b) - (s.w + o.w) / 2; if (gap < (RF.w - 1) * s.w - 1e-3) hit.set(o.net, Math.min(hit.get(o.net) ?? Infinity, gap)) }
      for (const [o, gap] of hit) { if (rf.has(o) && o < n) continue; const key = `${n}|${o}`, e = by.get(key); if (!e) by.set(key, { a: n, b: o, len: s.len / k, gap, at: p, layer: s.layer, w: s.w }); else { e.len += s.len / k; if (gap < e.gap) { e.gap = gap; e.at = p; e.layer = s.layer; e.w = s.w } } }
    }
  }
  return [...by.values()].filter(e => e.len >= RF.min).sort((a, b) => b.len - a.len).map(e => ({ at: e.at, refs: [], net: netShown(board, e.a), layer: e.layer, value: r2(e.len, 1), text: `${netShown(board, e.a)}: ${netShown(board, e.b)} läuft ${de(e.len)} mm dicht daneben, Abstand ${de(Math.max(0, e.gap), 2)} mm, üblich sind ${de((RF.w - 1) * e.w, 2)} mm` }))
}

/** Weg gegen kürzesten 45°-Weg zwischen den beiden Enden „U1.5" → „J2.3"; undefined, wenn die Pads nicht zu finden sind */
export function directWay(board: Board, net: number, path?: { from: string; to: string }): number | undefined {
  if (!path) return undefined
  const find = (t: string) => { const k = t.lastIndexOf('.'), f = board.footprints.find(f => f.ref === t.slice(0, k)); return f?.pads.filter(p => p.net === net && p.num === t.slice(k + 1)).map(p => p.at) ?? [] }
  const a = find(path.from), b = find(path.to); return a.length && b.length ? Math.max(...a.flatMap(x => b.map(y => octile(x, y)))) : undefined
}
/** Ungleiche Quarze als Stellen für Meldung und Note */
export const spotsOfCrystals = (l: CrystalInfo[]): Spot[] => l.filter(x => x.uneven).map(x => ({ at: x.at, refs: [x.ref], net: x.len[0] > x.len[1] ? x.nets[0] : x.nets[1], value: r2(Math.max(...x.len) / Math.max(0.1, Math.min(...x.len))), text: `${x.ref}: ${x.nets[0]} ${de(x.len[0])} mm, ${x.nets[1]} ${de(x.len[1])} mm lang` }))
