// Schaltschleife der Platine als Rechenmodell für loopL.ts: Kupfer der beteiligten Netze und aller größeren Flächen auf jeder Lage,
// Vias und Durchsteckpads als senkrechte Verbindungen, Bauteile als Streifen in kleiner Höhe über ihren Pads.
import type { Board, Pad, Vec2 } from '../model'
import { viaLayers } from '../model'
import { viaRing } from '../edit/barrels'
import { arcPoints, dist, drillPos, padOutline, pointInPoly, distToSegment, polyArea } from '../geom'
import { layerDepths, stackupOf } from '../stackup'
import type { Shape } from '../current/aperture'
import type { Basis } from '../calc/basis'
import { padCopper } from './copperPath'
import { openEdges, solveLoop, type LoopSolution, type Post, type Raster2, type Sheet } from './loopL'

export interface LoopPart { ref: string; a: Pad; b: Pad; side: 'top' | 'bottom' }
export interface LoopInductance {
  /** Schleifeninduktivität in nH; fehlt, wenn nicht rechenbar */
  nH?: number
  why?: string
  basis?: Basis
  ms?: number
}
/** Höhe des Strompfads im Bauteil über dem Kupfer in mm: angenommen, kleinste, größte (Anschlussrahmen, Bonddraht, unterste Beläge) – geschätzt */
export const PART_H = { mid: 0.5, lo: 0.2, hi: 1 }
/** Kupfer anderer Netze zählt, wenn eine Fläche davon mindestens so groß ist (mm²): Darin fließt der Gegenstrom */
const PLANE_MIN = 10
const CELLS = 80

/** Eine Rechnung: h = Höhe der Bauteilstreifen, dx = Rasterweite, box = Ausschnitt */
export function boardLoop(board: Board, nets: number[], parts: LoopPart[], box: { x0: number; y0: number; x1: number; y1: number }, dx: number, h: number, tol?: number): LoopSolution {
  // krummer Versatz: glatte Maße sollen nicht genau auf Rasterlinien fallen
  const g: Raster2 = { ox: box.x0 - 1.382 * dx, oy: box.y0 - 1.382 * dx, dx, nx: Math.ceil((box.x1 - box.x0) / dx) + 3, ny: Math.ceil((box.y1 - box.y0) / dx) + 3 }
  const { ox, oy, nx, ny } = g, depth = layerDepths(board), L = board.copperLayers
  const use = new Set(nets)
  for (const z of board.zones) if (z.net > 0 && !z.tear && !use.has(z.net) && z.polys.some(p => Math.abs(polyArea(p)) > PLANE_MIN)) use.add(z.net)
  const cellOf = (p: Vec2) => { const i = Math.floor((p.x - ox) / dx), j = Math.floor((p.y - oy) / dx); return i >= 0 && j >= 0 && i < nx && j < ny ? j * nx + i : -1 }
  const centre = (c: number): Vec2 => ({ x: ox + (c % nx + 0.5) * dx, y: oy + (Math.floor(c / nx) + 0.5) * dx })
  const sheets: Sheet[] = [], posts: Post[] = [], where = new Map<string, number>()
  const has = (s: number, c: number) => { const q = sheets[s]; return q.right[c] > 0.02 || q.down[c] > 0.02 || (c % nx > 0 && q.right[c - 1] > 0.02) || (c >= nx && q.down[c - nx] > 0.02) }
  L.forEach((layer, li) => {
    for (const net of use) {
      const sh: Shape[] = []
      for (const t of board.tracks) if (t.net === net && t.layer === layer && t.w > 0) { const p = t.m ? arcPoints(t.a, t.m, t.b, 0.1) : [t.a, t.b]; for (let i = 1; i < p.length; i++) sh.push({ a: p[i - 1], b: p[i], r: t.w / 2 }) }
      for (const z of board.zones) if (z.net === net && z.layer === layer) z.polys.forEach((p, i) => sh.push([p, ...(z.holes?.[i] ?? [])]))
      for (const v of board.vias) if (v.net === net && viaRing(v, layer, board)) sh.push({ a: v.at, b: v.at, r: v.d / 2 })
      for (const f of board.footprints) for (const p of f.pads) if (p.net === net && p.type !== 'np_thru' && p.layers.includes(layer)) sh.push([padOutline(p)])
      if (!sh.length) continue
      const e = openEdges(sh, g)
      if (e.right.some(v => v > 0.02) || e.down.some(v => v > 0.02)) { where.set(`${li}|${net}`, sheets.length); sheets.push({ z: depth[li], ...e }) }
    }
  })
  // Hülsen: Die Lagen mit Kupfer am Loch werden der Reihe nach verbunden, auf dem Umfang des Lochs
  const barrel = (net: number, at: Vec2, r: number, ls: number[]) => {
    const c0 = cellOf(at); if (c0 < 0) return
    const ring = new Set<number>(); for (let k = 0; k < 24; k++) { const c = cellOf({ x: at.x + r * Math.cos(k * Math.PI / 12), y: at.y + r * Math.sin(k * Math.PI / 12) }); if (c >= 0) ring.add(c) }
    let last = -1
    for (const l of ls) {
      const s = where.get(`${l}|${net}`); if (s === undefined || ![c0, ...ring].some(c => has(s, c))) continue
      if (last >= 0) { const cells = [...ring].filter(c => has(s, c) && has(last, c)); posts.push({ a: last, b: s, cells: cells.length ? cells : [c0] }) }
      last = s
    }
  }
  for (const v of board.vias) if (use.has(v.net)) barrel(v.net, v.at, v.drill / 2, viaLayers(v, L).map(l => L.indexOf(l)))
  for (const f of board.footprints) for (const p of f.pads) if (use.has(p.net) && p.type === 'thru') barrel(p.net, drillPos(p), Math.max(0.05, (p.drill?.d ?? 0) / 2), L.map((_, i) => i))
  // Bauteile: Streifen von Pad zu Pad, so breit wie das schmalere Pad
  let cut = { sheet: -1, a: { x: 0, y: 0 }, b: { x: 0, y: 0 } }
  for (const q of parts) {
    const w = Math.min(q.a.size.x, q.a.size.y, q.b.size.x, q.b.size.y), a = q.a.at, b = q.b.at, z = q.side === 'bottom' ? depth[L.length - 1] + h : -h, s = sheets.length
    sheets.push({ z, ...openEdges([{ a, b, r: w / 2 }], g) })
    for (const p of [q.a, q.b]) {
      const on = padCopper(board, p), l = q.side === 'bottom' ? on[on.length - 1] : on[0], t = where.get(`${L.indexOf(l)}|${p.net}`)
      if (t === undefined) throw new Error(`Pad ${q.ref}.${p.num} hat kein Kupfer`)
      const o = padOutline(p), cells: number[] = []
      for (let c = 0; c < nx * ny; c++) { const m = centre(c); if (dist(m, p.at) < Math.max(p.size.x, p.size.y) && pointInPoly(m.x, m.y, o) && distToSegment(m, a, b) <= w / 2 && has(s, c) && has(t, c)) cells.push(c) }
      posts.push({ a: t, b: s, cells: cells.length ? cells : [cellOf(p.at)] })
    }
    if (cut.sheet < 0) {
      const d = dist(a, b) || 1, m = { x: a.x + (b.x - a.x) * 0.487, y: a.y + (b.y - a.y) * 0.487 }, u = { x: -(b.y - a.y) / d * (w + dx), y: (b.x - a.x) / d * (w + dx) }
      cut = { sheet: s, a: { x: m.x - u.x, y: m.y - u.y }, b: { x: m.x + u.x, y: m.y + u.y } }
    }
  }
  return solveLoop({ g, sheets, posts, cut }, tol)
}

const f1 = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })

/** Induktivität der Schleife aus zwei Rasterweiten (Grenzwert) und mit den Bauteilhöhen als Bereich */
export function loopInductance(board: Board, nets: number[], parts: LoopPart[], pts: Vec2[]): LoopInductance {
  const t0 = Date.now()
  try {
    const all = [...pts, ...parts.flatMap(p => [...padOutline(p.a), ...padOutline(p.b)])]
    const x0 = Math.min(...all.map(p => p.x)), x1 = Math.max(...all.map(p => p.x)), y0 = Math.min(...all.map(p => p.y)), y1 = Math.max(...all.map(p => p.y))
    const m = Math.min(6, Math.max(2, 0.4 * Math.max(x1 - x0, y1 - y0))), box = { x0: x0 - m, y0: y0 - m, x1: x1 + m, y1: y1 + m }
    const dx = Math.max(0.06, Math.max(box.x1 - box.x0, box.y1 - box.y0) / CELLS)
    const fine = boardLoop(board, nets, parts, box, dx, PART_H.mid).L, run = (h: number) => boardLoop(board, nets, parts, box, 2 * dx, h).L
    const mid = run(PART_H.mid), low = run(PART_H.lo), high = run(PART_H.hi)
    // der Rasterfehler fällt mit der Rasterweite (Stromspitzen an den Kanten): Grenzwert aus zwei Weiten
    const nH = Math.min(fine, Math.max(0.85 * fine, 2 * fine - mid)), err = Math.max(Math.abs(fine - mid), 0.02 * nH), st = stackupOf(board)
    return {
      nH, ms: Date.now() - t0,
      basis: {
        method: 'Feldrechnung im wirklichen Kupfer: Strom verteilt sich wie bei schnellen Schaltflanken (kleinste magnetische Energie), mit Gegenstrom in den Flächen',
        lo: Math.max(0, nH + low - mid - err), hi: nH + high - mid + err,
        inputs: [
          { name: 'Lagenaufbau', value: `${st.name}: ${st.diel.map(d => f1(d.h, 2)).join(' / ')} mm`, trust: st.assumed ? 'geschaetzt' : 'platine', ask: st.assumed && board.copperLayers.length > 2 ? 'Mit welchem Lagenaufbau wird die Platine bestellt?' : undefined },
          { name: 'Strompfad in den Bauteilen', value: `${f1(PART_H.mid)} mm über dem Kupfer (Bereich mit ${f1(PART_H.lo)} bis ${f1(PART_H.hi)} mm gerechnet)`, trust: 'geschaetzt' },
          { name: 'Raster', value: `${f1(dx, 2)} mm, Fehler etwa ±${f1(err / nH * 100, 0)} %`, trust: 'gerechnet' },
        ],
        limits: [
          'Gerechnet mit dem nächstgelegenen Kondensator allein. Weitere Kondensatoren daneben senken den Wert.',
          'Eigene Induktivität der Bauteile nur als gerader Streifen von Pad zu Pad; Gehäuse und Bonddrähte können mehr beitragen.',
          `Kupfer anderer Netze zählt nur bei Flächen ab ${PLANE_MIN} mm², Bahnen anderer Netze nicht.`,
          'Gilt für die Schaltflanke (ab etwa 1 MHz), nicht für Gleichstrom.',
        ],
      },
    }
  } catch (e) { return { why: (e as Error).message, ms: Date.now() - t0 } }
}
