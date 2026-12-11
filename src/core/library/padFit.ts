// Passt eine Bibliotheks-Bauform (mit 3D-Modell) auf ein eingelesenes Bauteil? Grundlage, um Modelle ohne Zutun
// zuzuordnen: lieber ein erzeugter Körper als ein Modell, das schief oder verdreht sitzt.
import type { Pad, Vec2 } from '../model'
import { rotate } from '../geom'

/** Grenzen der Passprüfung (mm) */
export const FIT = {
  /** so nah gilt ein Pad als genau getroffen */
  exact: 0.15,
  /** kein Pad darf weiter danebenliegen (Bauform aus einer anderen Bibliotheksfassung, leicht verlängerte Pads) */
  max: 0.4,
  /** Anteil der Pads, die genau getroffen sein müssen (Suche nur über die Geometrie) */
  share: 0.8,
  /** dasselbe, wenn das Teil schon über seine Nummer feststeht (LCSC): Pads prüfen dann nur Lage und Drehung */
  shareKnown: 0.5
}

export interface PadFit {
  /** Drehung der Bibliotheks-Bauform (Grad, 0/90/180/270), damit sie auf das Bauteil passt */
  rot: number
  /** Verschiebung: Bibliothekspunkt p (lokal, gedreht) + shift = Bauteilpunkt (lokal) */
  shift: Vec2
  /** größte Abweichung eines Pads, mm */
  worst: number
  /** Anteil genau getroffener Pads */
  exactShare: number
}

const mid = (ps: Vec2[]): Vec2 => {
  const xs = ps.map(p => p.x), ys = ps.map(p => p.y)
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
}

/**
 * Sucht die Drehung (90°-Schritte), unter der die Pads der Bibliothek auf denen des Bauteils liegen. Pads gleicher
 * Nummer müssen zueinander passen (fehlen Nummern, genügt die Lage). Gilt, wenn alle Pads höchstens FIT.max und
 * mindestens FIT.share der Pads höchstens FIT.exact danebenliegen; ein großes Pad darf weiter abweichen, solange jede Mitte im
 * anderen Pad liegt (Kühlfahne in anderer Größe). Bohrlose Befestigungslöcher zählen nicht.
 */
export function fitPads(own: Pad[], lib: Pad[], share = FIT.share): PadFit | null {
  const a = own.filter(p => p.type !== 'np_thru'), b = lib.filter(p => p.type !== 'np_thru')
  if (!a.length || a.length !== b.length) return null
  const numbered = a.every(p => p.num) && b.every(p => p.num) && new Set(a.map(p => p.num)).size === a.length && new Set(b.map(p => p.num)).size === b.length
  if (numbered) { const nb = new Set(b.map(p => p.num)); if (!a.every(p => nb.has(p.num))) return null }
  const ca = mid(a.map(p => p.local))
  let best: PadFit | null = null
  for (const rot of [0, 90, 180, 270]) {
    const bp = b.map(p => ({ num: p.num, at: rotate(p.local, rot), size: rot % 180 ? { x: p.size.y, y: p.size.x } : p.size }))
    const cb = mid(bp.map(p => p.at))
    let shift = { x: ca.x - cb.x, y: ca.y - cb.y }
    // mit Nummern: Versatz als Median über die Paare – ein einzelnes abweichendes Pad (große Kühlfläche) verschiebt so nichts
    if (numbered) {
      const med = (v: number[]) => { const o = v.sort((x, y) => x - y); return o.length % 2 ? o[(o.length - 1) / 2] : (o[o.length / 2 - 1] + o[o.length / 2]) / 2 }
      const ps = a.map(p => { const q = bp.find(x => x.num === p.num)!; return { x: p.local.x - q.at.x, y: p.local.y - q.at.y } })
      shift = { x: med(ps.map(v => v.x)), y: med(ps.map(v => v.y)) }
    }
    // Paarung: gleiche Nummer, sonst das nächste freie Pad
    const pair = (): [Vec2, Vec2][] | null => {
      const used = new Set<number>(), out: [Vec2, Vec2][] = []
      for (const p of a) {
        let j = -1
        if (numbered) j = bp.findIndex(q => q.num === p.num)
        else { let d = Infinity; bp.forEach((q, k) => { if (used.has(k) || (p.type === 'thru') !== (b[k].type === 'thru')) return; const e = Math.hypot(q.at.x + shift.x - p.local.x, q.at.y + shift.y - p.local.y); if (e < d) { d = e; j = k } }) }
        if (j < 0 || used.has(j)) return null
        // bedrahtet gegen SMD: anderes Bauteil, auch wenn die Lage stimmt
        if ((p.type === 'thru') !== (b[j].type === 'thru')) return null
        used.add(j); out.push([p.local, bp[j].at]); sizes.push([p.size, bp[j].size])
      }
      return out
    }
    let sizes: [Vec2, Vec2][] = []
    let pr = pair(); if (!pr) continue
    // Verschiebung nachziehen: Mittel über die gut getroffenen Pads (Bauform aus einer anderen Fassung ist oft nur an einzelnen Pads anders)
    const good = pr.filter(([p, q]) => Math.hypot(q.x + shift.x - p.x, q.y + shift.y - p.y) <= FIT.exact)
    if (good.length) shift = { x: shift.x + good.reduce((s, [p, q]) => s + p.x - q.x - shift.x, 0) / good.length, y: shift.y + good.reduce((s, [p, q]) => s + p.y - q.y - shift.y, 0) / good.length }
    if (!numbered) { sizes = []; pr = pair(); if (!pr) continue }
    const dev = pr.map(([p, q]) => Math.hypot(q.x + shift.x - p.x, q.y + shift.y - p.y))
    // große Pads (Kühlfahne, Massefläche, beide Seiten ≥ 1 mm): gilt auch, wenn jede Mitte innerhalb des anderen Pads liegt
    const inside = (k: number) => { const [p, q] = pr![k], [sp, sq] = sizes[k], dx = Math.abs(q.x + shift.x - p.x), dy = Math.abs(q.y + shift.y - p.y); return Math.min(sp.x, sp.y, sq.x, sq.y) >= 1 && dx <= Math.min(sp.x, sq.x) / 2 && dy <= Math.min(sp.y, sq.y) / 2 }
    const worst = Math.max(...dev), exactShare = dev.filter(d => d <= FIT.exact).length / dev.length
    if (dev.some((d, k) => d > FIT.max && !inside(k)) || exactShare < share) continue
    if (!best || exactShare > best.exactShare || (exactShare === best.exactShare && worst < best.worst)) best = { rot, shift, worst, exactShare }
  }
  return best
}
