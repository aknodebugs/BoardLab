// Passt eine Bibliotheks-Bauform (mit 3D-Modell) auf ein eingelesenes Bauteil? Grundlage, um Modelle ohne Zutun
// zuzuordnen: lieber ein erzeugter Körper als ein Modell, das schief oder verdreht sitzt.
import { isPin } from '../model'
import type { Footprint, Pad, Vec2 } from '../model'
import { DEG, rotate, sideView } from '../geom'

/** Anschlüsse eines Bauteils in der Draufsicht seiner Bauform, zusammengefasst (contactPads). Maßgeblich ist, wo die Pads auf der Platine liegen. */
export const partPads = (f: Footprint): Pad[] => contactPads(f.pads.map(p => ({ ...p, local: sideView(f, rotate({ x: p.at.x - f.at.x, y: p.at.y - f.at.y }, -f.rot)), rot: p.rot - f.rot })))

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
  /** Die Drehung steht fest: über die Padnummern oder weil die Pads nur so passen. Sonst könnte das Teil auch andersherum sitzen. */
  sure: boolean
  /** Unterschied der Padgrößen, mm im Mittel je Pad (Breite plus Höhe) – trennt gleich angeordnete, aber verschiedene Bauformen */
  sizeDiff: number
}

/** so nah liegen Teile desselben Pads beieinander (mm) */
const TOUCH = 0.3
/**
 * Anschlüsse für den Vergleich zweier Bauformen: nur elektrische Pads, und was dieselbe Nummer trägt und sich berührt, zählt
 * als eines (geteilte Kühlfläche, Wärme-Vias im Pad). Getrennte Pads gleicher Nummer bleiben einzeln (SOT-223: Pin 2 und Fahne).
 * Gedrehte Pads kommen mit ihrer Ausdehnung längs x und y heraus. rot der Pads zählt hier ab dem Bauteil (partPads).
 */
export function contactPads(pads: Pad[]): Pad[] {
  const byNum = new Map<string, Pad[]>(), out: Pad[] = []
  const flat = (p: Pad): Pad => {
    if (!(p.rot % 180)) return p
    const c = Math.abs(Math.cos(p.rot * DEG)), s = Math.abs(Math.sin(p.rot * DEG))
    return { ...p, rot: 0, size: { x: p.size.x * c + p.size.y * s, y: p.size.x * s + p.size.y * c } }
  }
  for (const q of pads) if (isPin(q)) { const p = flat(q), l = byNum.get(p.num); if (l) l.push(p); else byNum.set(p.num, [p]) }
  for (const ps of byNum.values()) {
    if (ps.length === 1) { out.push(ps[0]); continue }
    type G = { x0: number; x1: number; y0: number; y1: number; ps: Pad[] }
    const groups: G[] = []
    for (const p of ps) {
      let g: G = { x0: p.local.x - p.size.x / 2, x1: p.local.x + p.size.x / 2, y0: p.local.y - p.size.y / 2, y1: p.local.y + p.size.y / 2, ps: [p] }
      for (let i = groups.length - 1; i >= 0; i--) {
        const o = groups[i]
        if (o.x0 > g.x1 + TOUCH || g.x0 > o.x1 + TOUCH || o.y0 > g.y1 + TOUCH || g.y0 > o.y1 + TOUCH) continue
        groups.splice(i, 1)
        g = { x0: Math.min(o.x0, g.x0), x1: Math.max(o.x1, g.x1), y0: Math.min(o.y0, g.y0), y1: Math.max(o.y1, g.y1), ps: [...o.ps, ...g.ps] }
      }
      groups.push(g)
    }
    for (const g of groups) {
      if (g.ps.length === 1) { out.push(g.ps[0]); continue }
      // Kühlfläche mit Wärme-Vias: Das SMD-Pad bestimmt die Art
      const main = g.ps.find(p => p.type !== 'thru') ?? g.ps[0]
      out.push({ ...main, local: { x: (g.x0 + g.x1) / 2, y: (g.y0 + g.y1) / 2 }, size: { x: g.x1 - g.x0, y: g.y1 - g.y0 } })
    }
  }
  return out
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
 * Heißen die Pads ganz anders (A/K gegen 1/2), entscheidet die Lage allein nur, wenn sie eindeutig ist – mit loose auch
 * sonst; ob die Drehung feststeht, sagt sure.
 */
export function fitPads(own: Pad[], lib: Pad[], share = FIT.share, loose = false): PadFit | null {
  const a = own.filter(p => isPin(p)), b = lib.filter(p => isPin(p))
  if (!a.length || a.length !== b.length) return null
  const nb = new Set(b.map(p => p.num)), unique = a.every(p => p.num) && b.every(p => p.num) && new Set(a.map(p => p.num)).size === a.length && nb.size === b.length
  const numbered = unique && a.every(p => nb.has(p.num))
  const ca = mid(a.map(p => p.local))
  let best: PadFit & { agree: number } | null = null, second: PadFit & { agree: number } | null = null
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
    // Paarung: gleiche Nummer, sonst das nächste freie Pad; agree zählt, wie viele Paare dieselbe Nummer tragen
    let agree = 0
    const pair = (): [Vec2, Vec2][] | null => {
      const used = new Set<number>(), out: [Vec2, Vec2][] = []
      agree = 0
      for (const p of a) {
        let j = -1
        if (numbered) j = bp.findIndex(q => q.num === p.num)
        else { let d = Infinity; bp.forEach((q, k) => { if (used.has(k) || (p.type === 'thru') !== (b[k].type === 'thru')) return; const e = Math.hypot(q.at.x + shift.x - p.local.x, q.at.y + shift.y - p.local.y); if (e < d) { d = e; j = k } }) }
        if (j < 0 || used.has(j)) return null
        // bedrahtet gegen SMD: anderes Bauteil, auch wenn die Lage stimmt
        if ((p.type === 'thru') !== (b[j].type === 'thru')) return null
        used.add(j); out.push([p.local, bp[j].at]); sizes.push([p.size, bp[j].size])
        if (p.num && p.num === bp[j].num) agree++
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
    const hit = { rot, shift, worst, exactShare, agree, sure: true, sizeDiff: sizes.reduce((s, [p, q]) => s + Math.abs(p.x - q.x) + Math.abs(p.y - q.y), 0) / sizes.length }
    const first = !best || exactShare > best.exactShare + 1e-9 || (Math.abs(exactShare - best.exactShare) < 1e-9 && (agree > best.agree || (agree === best.agree && worst < best.worst - 1e-6)))
    if (first) { if (!second || (best && best.agree > second.agree)) second = best; best = hit } else if (!second || agree > second.agree) second = hit
  }
  if (!best) return null
  // Eine zweite Drehung passt auch, und die Nummern sprechen nicht für die erste
  const { agree, ...fit } = best
  if (!numbered && second && second.agree >= agree) fit.sure = false
  return fit.sure || loose || !unique || numbered ? fit : null
}

/**
 * Umgezeichnete Bauform eines Teils, das über seine Nummer schon feststeht: unbenutzte Pads entfernt, Kühlfläche verkleinert.
 * Die Lage ergibt sich aus den Pads, die beide unter derselben Nummer an derselben Stelle haben; least ist ihr nötiger Anteil
 * an den eigenen Pads. Bibliothekspads ohne Gegenstück zählen nicht.
 */
export function fitShared(own: Pad[], lib: Pad[], least: number): Pick<PadFit, 'rot' | 'shift'> | null {
  const once = (l: Pad[]) => new Map(l.filter(p => p.num && l.filter(q => q.num === p.num).length === 1).map(p => [p.num, p.local]))
  const theirs = once(lib), pairs = [...once(own)].flatMap(([num, p]) => theirs.has(num) ? [[p, theirs.get(num)!] as const] : [])
  let best: { rot: number; shift: { x: number; y: number }; hits: number } | null = null
  for (const rot of [0, 90, 180, 270]) {
    const d = pairs.map(([p, q]) => { const r = rotate(q, rot); return { x: p.x - r.x, y: p.y - r.y } })
    for (const c of d) {
      const near = d.filter(e => Math.hypot(e.x - c.x, e.y - c.y) <= FIT.exact)
      if (near.length > (best?.hits ?? 1)) best = { rot, hits: near.length, shift: { x: near.reduce((s, e) => s + e.x, 0) / near.length, y: near.reduce((s, e) => s + e.y, 0) / near.length } }
    }
  }
  return best && own.length >= 3 && best.hits >= 3 && best.hits / own.length >= least - 1e-9 ? { rot: best.rot, shift: best.shift } : null
}
