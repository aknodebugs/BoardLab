// Teile, die nur im Bestückungsdruck stehen: selbst gewickelte Übertrager und Ringkerndrosseln oder Stromschienen zeichnet man gern als
// Umriss mit Bezeichner („L3  15 uH", „2x T200-2, 25 Wdg."), ohne dafür ein Bauteil anzulegen. Sie brauchen trotzdem Platz – darum
// bekommen sie in der 3D-Ansicht eine Ersatzdarstellung, und die Prüfung sagt, dass sie in der Stückliste fehlen. Erkannt wird nur,
// was der Druck doppelt belegt: Bezeichner und Kern- oder Bauform in einem dazu passenden Umriss, bei Schienen „Cu 12 x 3" und
// Schraubanschlüsse desselben Netzes darunter. Logos, Rahmen und bloße Beschriftung ergeben nie ein Teil.
import type { Board, Footprint, Side, Vec2 } from './model'
import { polyArea } from './geom'
import { classify } from './packages'

export interface DrawnPart {
  ref: string; what: 'ring' | 'block' | 'bar'
  /** Schrift im Umriss, zeilenweise */
  text: string[]
  side: Side; at: Vec2
  /** Maße in x und y sowie Höhe über der Platine, bei Schienen von z0 bis h (mm) */
  l: number; w: number; h: number; z0: number
  /** Ringkern: Kern-Außendurchmesser und Windungen */
  core?: number; turns?: number
  /** Schiene ohne Querschnitt oder Ringkern mit unglaubwürdigem Stapel („10x"): gemeldet, aber nicht gezeigt */
  unsized?: true
}

const REF = /^(L|T|TR)\d{1,3}(?=\s|$)/, BAR = /STROMSCHIENE|SAMMELSCHIENE|KUPFERSCHIENE|BUS ?BAR/i
/** Ringkerne nach Größe (T200-2, FT240-43) oder Bestellnummer der Pulverkerne (77083, nur zusammen mit Windungen) */
const RING = /(?:^|[\sx×(])F?T(\d{2,3})-\d{1,3}[A-Z]?(?=$|[\s,;)])/i, POWDER = /(?:^|\s)(?:55|58|77|78|79)\d{3}(?=$|[\s,;])/, TURNS = /(\d{1,3})\s*(?:Wdg|Windungen|turns)/i
/** Rechteckige Kernformen: ETD49, EE42, PQ32/30, RM10 … */
const BLOCK = /(?:^|\s)(?:ETD|EFD|EE|EI|ER|EC|EQ|EP|PQ|RM|UU|UI|E)\s?\d{2,3}(?:\/\d{1,3}){0,2}(?=$|[\s,;])/
const size = /(?:Cu|Kupfer|Copper)\s*(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)(?:\s*mm)?/i, num = (s: string) => parseFloat(s.replace(',', '.'))
const inside = (p: Vec2, a: Vec2[]) => { let c = false; for (let i = 0, j = a.length - 1; i < a.length; j = i++) if (a[i].y > p.y !== a[j].y > p.y && p.x < (a[j].x - a[i].x) * (p.y - a[i].y) / (a[j].y - a[i].y) + a[i].x) c = !c; return c }

/** Teile aus dem Druck, die sich zeigen lassen */
export const drawnParts = (board: Board): DrawnPart[] => printedOnly(board).filter(d => !d.unsized)
/** Alle Teile, die nur im Druck stehen */
export function printedOnly(board: Board): DrawnPart[] {
  const out: DrawnPart[] = []
  const texts = board.texts.filter(t => /\.Silk/.test(t.layer) && t.text.trim())
  if (!texts.some(t => REF.test(t.text.trim()) || BAR.test(t.text))) return out
  const refs = new Set(board.footprints.map(f => f.ref)), parts = board.footprints.map(f => ({ f, pk: classify(f) })).filter(p => p.pk.kind !== 'none' && p.pk.kind !== 'mech' && !p.f.dnp)
  // ---------- Umriss mit Bezeichner darin ----------
  for (const g of board.graphics) {
    if (!/\.Silk/.test(g.layer) || g.logo || g.sketch) continue
    const s = g.shape, pts = s.t === 'poly' && !s.fill && s.pts.length > 3 ? s.pts : s.t === 'circle' && !s.fill ? Array.from({ length: 24 }, (_, i) => ({ x: s.c.x + s.r * Math.cos(i * Math.PI / 12), y: s.c.y + s.r * Math.sin(i * Math.PI / 12) })) : undefined
    if (!pts) continue
    const X = pts.map(p => p.x), Y = pts.map(p => p.y), x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y), l = x1 - x0, w = y1 - y0, at = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }
    if (Math.min(l, w) < 8 || Math.max(l, w) > 150 || Math.max(l, w) > 3 * Math.min(l, w)) continue
    const text = texts.filter(t => t.layer === g.layer && inside(t.at, pts)).sort((a, b) => a.at.y - b.at.y).map(t => t.text.trim()), ref = text.map(t => REF.exec(t)?.[0]).find(Boolean), side: Side = g.layer.startsWith('B.') ? 'bottom' : 'top'
    // Steht im Umriss schon ein Bauteil oder gibt es den Bezeichner wirklich, ist der Umriss nur Zierde
    if (!ref || refs.has(ref) || out.some(o => o.ref === ref) || parts.some(p => p.f.side === side && inside(p.f.at, pts))) continue
    const r = Math.min(l, w) / 2, round = pts.length >= 10 && Math.abs(l - w) < 0.04 * l && pts.every(p => Math.abs(Math.hypot(p.x - at.x, p.y - at.y) - r) < 0.05 * r), all = text.join(' ')
    const base = { ref, text, side, at, l, w, z0: 0 }, t = RING.exec(all), turned = TURNS.exec(all)?.[1]
    if (round && ref.startsWith('L') && (t || POWDER.test(all) && turned)) {
      // „T200" nennt den Außendurchmesser in Hundertstel Zoll, „2x" gestapelte Kerne; ohne Angabe bleibt am Umriss Platz für den Draht
      const named = t ? num(t[1]) * 0.254 : 0, core = named || 2 * r * 0.92, stack = num(/(?:^|\D)(\d{1,3})\s*[x×]\s*(?:F?T\d{2,3}-|(?:55|58|77|78|79)\d{3})/i.exec(all)?.[1] ?? '1'), odd = stack < 1 || stack > 6
      // Umriss und genannter Kern müssen zusammenpassen
      if (named && !(named > 1.2 * r && named <= 2 * r + 0.5)) continue
      const wire = Math.max(0.6, Math.min(3.2, r - core / 2))
      out.push({ ...base, what: 'ring', core, h: Math.round((core * (named ? 0.275 : 0.36) * (odd ? 1 : stack) + 2 * wire) * 10) / 10, ...(odd ? { unsized: true as const } : {}), ...(turned ? { turns: num(turned) } : {}) })
    } else if (!round && pts.length === 4 && ref.startsWith('T') && Math.abs(polyArea(pts)) > 0.97 * l * w && BLOCK.test(all.replace(ref, ''))) out.push({ ...base, what: 'block', h: Math.round(Math.min(l, w) * 0.8 * 10) / 10 })
  }
  // ---------- Stromschienen: Schrift mit Querschnitt, darunter Schraubanschlüsse desselben Netzes in einer Flucht ----------
  for (const t of texts.filter(t => BAR.test(t.text) && Math.abs(t.rot % 90) < 1)) {
    const m = size.exec(t.text), a = num(m?.[1] ?? '12'), b = num(m?.[2] ?? '3'), W = Math.max(a, b), thick = Math.min(a, b), side: Side = t.layer.startsWith('B.') ? 'bottom' : 'top', flat = Math.abs(t.rot % 180) < 45
    if (!(W >= 3 && W <= 60 && thick >= 0.5 && thick <= 15)) continue
    // je Anschluss eines Netzes ein Eintrag; Pads ohne Netz verbindet nichts
    const poles = (f: Footprint) => [...new Set(f.pads.map(p => p.net))].filter(n => n > 0).map(net => { const l = f.pads.filter(p => p.net === net); return { net, at: { x: l.reduce((s, p) => s + p.at.x, 0) / l.length, y: l.reduce((s, p) => s + p.at.y, 0) / l.length } } })
    const near = parts.filter(p => p.f.side === side && (p.pk.style === 'bolt' || p.pk.kind === 'terminal')).flatMap(p => poles(p.f).map(q => ({ ...p, ...q }))).filter(p => Math.abs(flat ? p.at.y - t.at.y : p.at.x - t.at.x) <= W / 2 + 1.5)
    const nets = [...new Set(near.map(p => p.net))].map(n => near.filter(p => p.net === n)).sort((x, y) => y.length - x.length)[0]
    if (!nets || nets.length < 2) continue
    const along = nets.map(p => flat ? p.at.x : p.at.y), over = Math.max(...nets.map(p => Math.max(p.pk.l, p.pk.w))) / 2 + 1, lo = Math.min(...along) - over, hi = Math.max(...along) + over, cross = nets.reduce((s, p) => s + (flat ? p.at.y : p.at.x), 0) / nets.length, z0 = Math.max(...nets.map(p => p.pk.h))
    out.push({ ref: `Schiene ${out.filter(o => o.what === 'bar').length + 1}`, what: 'bar', text: [t.text.trim()], side, at: flat ? { x: (lo + hi) / 2, y: cross } : { x: cross, y: (lo + hi) / 2 }, l: flat ? hi - lo : W, w: flat ? W : hi - lo, z0, h: z0 + thick, ...(m ? {} : { unsized: true as const }) })
  }
  return out
}
