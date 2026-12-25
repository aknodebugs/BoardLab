// Richtung von Dioden und LEDs. Bestimmt die Kathode aus Pinname, KiCad-Bibliothek oder Balken im Bestückungsdruck und beurteilt, ob die
// Lage zur Schaltung passt. Der Druck stimmt auf echten Platinen nur bei vier von fünf Teilen mit dem Namen überein (gemessen 2026-12-25:
// 81 von 99); darauf beruht deshalb nie ein Fehler, nur ein „vermutlich".
import { isPin } from '../model'
import type { Footprint, Pad, Vec2 } from '../model'
import { mpnOf } from '../export/jlc'
import { mainsName, netLeaf } from '../netNames'
import { ohmOf } from '../parts/resolve'
import { fetChannel, fetNets, isFet, prefix, type LimitCtx } from './derating'
import { regulatorNets } from './voltages'

export type EndHow = 'Pinname' | 'Bibliothek' | 'Druck'
export interface DiodeEnds { k: number; a: number; pad: Pad; how: EndHow }
const isDiodeRef = (f: Footprint) => /^(D|ZD|DZ|CR|TVS)$/.test(prefix(f))
export const isLedPart = (f: Footprint) => /^(LED|LD)$/.test(prefix(f)) || /^(D|DS)$/.test(prefix(f)) && /LED/i.test(`${f.value} ${f.lib}`)
/** Zweiwegtypen haben keine Richtung */
export const isBidir = (f: Footprint) => /\d+CA(?![A-Z0-9])|bidir|[-_]BI(_|$)|DB3|DIAC/i.test(`${f.value} ${mpnOf(f.props)} ${f.lib}`)

/** Pad am Balken des Bestückungsdrucks: Strich quer zur Achse, deutlich näher an einem der beiden Pads */
export function silkCathode(f: Footprint): Pad | undefined {
  const P = f.pads.filter(p => isPin(p) && p.num !== ''); if (P.length !== 2) return undefined
  const [a, b] = P.map(p => p.at), L = Math.hypot(b.x - a.x, b.y - a.y); if (L < 0.5) return undefined
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }; let wa = 0, wb = 0
  for (const g of f.graphics) {
    if (!/SilkS|Silkscreen/i.test(g.layer)) continue
    const s = g.shape, pts: Vec2[] | undefined = s.t === 'line' ? [s.a, s.b] : s.t === 'poly' ? s.pts : undefined; if (!pts || pts.some(q => !q)) continue
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy)
      if (l < 0.3 || Math.abs((dx * u.x + dy * u.y) / l) > 0.2) continue
      const t = (((p.x + q.x) / 2 - a.x) * u.x + ((p.y + q.y) / 2 - a.y) * u.y) / L; if (t < 0.45) wa += l; else if (t > 0.55) wb += l
    }
  }
  return !(wa + wb) || Math.abs(wa - wb) < 0.35 * Math.max(wa, wb) ? undefined : wa > wb ? P[0] : P[1]
}
/** Kathode und Anode eines Zweipols; undefined, wenn nichts davon zu erkennen ist */
export function diodeEnds(c: LimitCtx, f: Footprint): DiodeEnds | undefined {
  const P = f.pads.filter(p => isPin(p) && p.net), n = c.nets(f); if (n.length !== 2) return undefined
  const r = c.roles(f), rl = (p: Pad) => (r.get(p.num) || p.num).toUpperCase(), one = (l: Pad[]) => new Set(l.map(p => p.net)).size === 1 ? l[0] : undefined
  const make = (pad: Pad | undefined, how: EndHow): DiodeEnds | undefined => { const a = pad && n.find(x => x !== pad.net); return pad && a ? { k: pad.net, a, pad, how } : undefined }
  const k = P.filter(p => /^(K\d?|KK|C|CATHODE|KATHODE)$/.test(rl(p))), a = P.filter(p => /^(A\d?|ANODE)$/.test(rl(p)))
  if (k.length) return make(one(k), 'Pinname')
  if (a.length) { const x = one(a); return x && make(P.find(p => p.net !== x.net), 'Pinname') }   // beide Seiten „A": Zweiwegtyp
  if (P.length !== 2) return undefined
  // KiCad zählt bei D_… und LED_… Pad 1 als Kathode
  if (/(^|:)(D|LED)_/.test(f.lib)) return make(P.find(p => p.num === '1'), 'Bibliothek')
  return make(silkCathode(f), 'Druck')
}
