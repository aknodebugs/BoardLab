// Runde Ausschnitte bohren statt fräsen: EasyEDA zeichnet die Führungslöcher von Buchsen und Schaltern (Ø 0,6 bis 1,6 mm) als
// Kreis im Umriss, KiCad-Nutzer ihre Haltelöcher oft auch. Als Kontur müsste sie der Fertiger fräsen, unter 1 mm geht das
// nicht (rules.ts, slotNpth). In den Fertigungsdaten stehen sie deshalb als Bohrung ohne Hülse, nicht mehr im Umriss.
// Die Platine selbst bleibt, wie sie ist: Umgeschrieben wird nur beim Ausgeben und Prüfen der Dateien.
import type { Board, Footprint, Pad, Vec2 } from '../model'

/** Größte Bohrung bei JLCPCB (mm, rules.ts drillMax); darüber wird ohnehin gefräst */
const MAX_DRILL = 6.3
/** Ab so vielen Ecken ist ein Vieleck als Kreis gemeint */
const MIN_CORNERS = 12

/** Mitte und Durchmesser, wenn alle Ecken auf einem Kreis liegen und dicht genug stehen */
export function roundLoop(l: Vec2[]): { at: Vec2; d: number } | null {
  if (l.length < MIN_CORNERS) return null
  const p = l[0], q = l[Math.floor(l.length / 3)], s = l[Math.floor(2 * l.length / 3)]
  const bx = q.x - p.x, by = q.y - p.y, cx = s.x - p.x, cy = s.y - p.y, k = 2 * (bx * cy - by * cx); if (Math.abs(k) < 1e-9) return null
  const b2 = bx * bx + by * by, c2 = cx * cx + cy * cy, at = { x: p.x + (cy * b2 - by * c2) / k, y: p.y + (bx * c2 - cx * b2) / k }, r = Math.hypot(at.x - p.x, at.y - p.y)
  const tol = Math.max(0.003, r * 0.003)
  // Kantenmitten: Eine lange gerade Kante (abgeflachte Bohrung) ist kein Kreis
  if (!l.every((v, i) => { const w = l[(i + 1) % l.length]; return Math.abs(Math.hypot(v.x - at.x, v.y - at.y) - r) <= tol && Math.hypot((v.x + w.x) / 2 - at.x, (v.y + w.y) / 2 - at.y) >= r * 0.96 - tol })) return null
  return { at, d: Math.round(2 * r * 1e4) / 1e4 }
}
/** Runde Ausschnitte der Platine, die sich bohren lassen */
export const roundCuts = (b: Board): { at: Vec2; d: number; loop: Vec2[] }[] => b.outline.slice(1).flatMap(loop => { const c = roundLoop(loop); return c && c.d <= MAX_DRILL ? [{ ...c, loop }] : [] })

/** Platine für die Fertigungsdaten: runde Ausschnitte als Bohrung ohne Hülse am Bauteil, zu dem sie gehören */
export function roundCutsAsHoles(b: Board): Board {
  const cuts = roundCuts(b); if (!cuts.length) return b
  const add = new Map<number, Pad[]>(), free: Pad[] = []
  for (const c of cuts) {
    // Ist das Loch schon als Bohrung da, stünde es sonst zweimal in der Datei
    if (b.footprints.some(f => f.pads.some(p => p.type === 'np_thru' && p.drill && Math.abs(p.drill.d - c.d) < 0.02 && Math.abs((p.drill.w ?? p.drill.d) - c.d) < 0.02 && Math.hypot(p.at.x - c.at.x, p.at.y - c.at.y) < 0.01))) continue
    const pad: Pad = { num: '', type: 'np_thru', shape: 'circle', at: c.at, local: c.at, rot: 0, size: { x: c.d, y: c.d }, rratio: 0, drill: { d: c.d }, layers: [], net: 0 }
    const near = (p: Vec2) => Math.hypot(p.x - c.at.x, p.y - c.at.y) < 0.01
    const fi = b.footprints.findIndex(f => f.graphics.some(g => g.layer === 'Edge.Cuts' && (g.shape.t === 'circle' ? near(g.shape.c) : g.shape.t === 'poly' && near(roundLoop(g.shape.pts)?.at ?? { x: Infinity, y: 0 }))))
    if (fi < 0) free.push(pad); else add.set(fi, [...(add.get(fi) ?? []), pad])
  }
  const footprints = b.footprints.map((f, i) => add.has(i) ? { ...f, pads: [...f.pads, ...add.get(i)!] } : f)
  const own = (p: Pad): Footprint => ({ ref: '', value: '', lib: '', at: p.at, rot: 0, side: 'top', pads: [{ ...p, local: { x: 0, y: 0 } }], graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: false })
  const gone = new Set(cuts.map(c => c.loop))
  return { ...b, outline: b.outline.filter(l => !gone.has(l)), footprints: [...footprints, ...free.map(own)] }
}
