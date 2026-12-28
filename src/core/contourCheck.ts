// Prüft die Fräskontur selbst: Ausschnitte, die über den Rand ragen oder sich schneiden, Schlitze schmaler als der Fräser,
// zu dünne Stege und Löcher ohne Kupfer, die zu nah an der Kante sitzen oder sie anschneiden.
import type { Board, Vec2 } from './model'
import { addPartLoops } from './contour'
import { CL } from './clip'
import { distToLoop, drillAxis, pointInPoly } from './geom'
import { segSeg } from './edit/copper'
import type { FabProfile } from './rules'

export interface ContourIssue { severity: 'error' | 'warn'; text: string; at: Vec2; value?: number; limit?: number; refs?: string[] }
/** Steg zwischen zwei Fräskanten oder zwischen Loch und Kante. Richtwert für 1,6 mm FR4: Ein schmalerer bricht beim Fräsen oder beim
 *  ersten Druck leicht aus. Eine Zusage eines Fertigers dazu liegt nicht vor. */
export const MIN_WEB = 0.5
/** Darunter lässt auch PCBWay kein Langloch ohne Kupfer zu (siehe dfm/plate.ts); JLCPCB verlangt slotNpth = 1 mm */
const SLOT_HARD = 0.8

type Pt = { X: number; Y: number }
/* eslint-disable @typescript-eslint/no-explicit-any */
const S = 1e4, toP = (l: Vec2[]): Pt[] => { const p = l.map(q => ({ X: Math.round(q.x * S), Y: Math.round(q.y * S) })); if (!CL.Clipper.Orientation(p)) p.reverse(); return p }
const area = (l: Pt[][]) => l.reduce((s, p) => s + CL.Clipper.Area(p), 0) / S / S
function bool(type: 'union' | 'diff' | 'inter', a: Pt[][], b: Pt[][]): Pt[][] {
  const c = new CL.Clipper(), out: any = new CL.Paths()
  c.AddPaths(a, CL.PolyType.ptSubject, true); if (b.length) c.AddPaths(b, CL.PolyType.ptClip, true)
  c.Execute(type === 'union' ? CL.ClipType.ctUnion : type === 'diff' ? CL.ClipType.ctDifference : CL.ClipType.ctIntersection, out, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero)
  return out
}
function grow(l: Pt[][], d: number): Pt[][] { if (!l.length) return []; const co = new CL.ClipperOffset(2, 0.003 * S), out: any = new CL.Paths(); co.AddPaths(l, CL.JoinType.jtRound, CL.EndType.etClosedPolygon); co.Execute(out, d * S); return out }
/** Stücke von `l`, durch die ein Kreis mit Durchmesser w nicht passt. Abgerundete Ecken bleiben übrig und zählen nicht: Eine Engstelle
 *  hängt an wenigstens zwei Enden am breiten Rest, oder sie ist so groß, dass es keine Ecke sein kann. */
function narrow(l: Pt[][], w: number): { at: Vec2; piece: Pt[][] }[] {
  // genau so breit wie verlangt passt noch
  const h = w / 2 - 0.005, wide = grow(grow(l, -h), h), rest = bool('diff', l, grow(wide, 0.02)), near = grow(wide, 0.05), out: { at: Vec2; piece: Pt[][] }[] = []
  for (const p of rest) {
    if (!CL.Clipper.Orientation(p) || area([p]) < 0.002) continue
    const ends = bool('inter', [p], near).filter((q: Pt[]) => CL.Clipper.Orientation(q)).length
    if (ends >= 2 || area([p]) > 0.8 * w * w) out.push({ at: middle(p), piece: [p] })
  }
  return out
}
/** Punkt in der Mitte eines schmalen Stücks */
const middle = (p: Pt[]): Vec2 => { let x = 0, y = 0, n = 0; for (const q of p) { x += q.X; y += q.Y; n++ } return { x: x / n / S, y: y / n / S } }
/** größte Breite, die an der engsten Stelle noch durchpasst (auf 0,01 mm) */
function widthAt(l: Pt[][], hit: Pt[][], w: number): number {
  let lo = 0, hi = w
  const box = grow(hit, 0.05)
  while (hi - lo > 0.01) { const m = (lo + hi) / 2; if (narrow(l, m).some(q => area(bool('inter', q.piece, box)) > 1e-4) || !area(bool('inter', grow(grow(l, -m / 2), m / 2), hit))) hi = m; else lo = m }
  return Math.round(lo * 100) / 100
}
const mm = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')

/** Der Umriss ändert sich selten, die Regelprüfung läuft nach jedem Handgriff */
const memo = new WeakMap<Vec2[][], { key: string; issues: ContourIssue[] }>()
export function contourIssues(board: Board, fab: FabProfile): ContourIssue[] {
  if (!board.outline[0] || board.outline[0].length < 3) return []
  const key = `${fab.slotNpth}|${fab.npthMin}`; let m = memo.get(board.outline)
  if (m?.key !== key) memo.set(board.outline, m = { key, issues: shapeIssues(board.outline, fab) })
  return [...m.issues, ...holeIssues(board), ...lostLoops(board)]
}
/** Löcher und Schlitze, die eine Bauform mitbringt, die aber nicht im Umriss stehen: Gebohrt wird nach dem Umriss, sie würden fehlen */
function lostLoops(board: Board): ContourIssue[] {
  const outer = board.outline[0]; if (!outer) return []
  return board.footprints.flatMap(f => {
    const lost = addPartLoops(board.outline, f).slice(board.outline.length).filter(l => l.every(p => pointInPoly(p.x, p.y, outer)))
    return lost.length ? [{ severity: 'error' as const, at: lost[0][0], refs: [f.ref], text: `${f.ref || f.lib}: ${lost.length === 1 ? 'Ein Loch' : `${lost.length} Löcher`} der Bauform ${lost.length === 1 ? 'fehlt' : 'fehlen'} im Umriss und ${lost.length === 1 ? 'würde' : 'würden'} nicht gebohrt. Bauteil löschen und neu setzen.` }] : []
  })
}
function shapeIssues(outline: Vec2[][], fab: FabProfile): ContourIssue[] {
  const outer = outline[0], out: ContourIssue[] = []
  const cuts = outline.slice(1).filter(l => l.length > 2), O = toP(outer), C = cuts.map(toP)
  // ---- Konturen untereinander: gleiche Regel wie beim Setzen des Umrisses ----
  let clean = true
  C.forEach((c, i) => {
    const a = area([c]), gone = a - area(bool('inter', [c], [O]))
    // ganz daneben: eine zweite Platine, das meldet die Regelprüfung schon
    if (gone > 0.01 && gone < a - 0.01) { clean = false; out.push({ severity: 'error', at: cuts[i].find(p => !pointInPoly(p.x, p.y, outer)) ?? cuts[i][0], text: 'Ein Ausschnitt ragt über den Platinenrand. Was stehen bleibt, ist damit nicht eindeutig – den Umriss dort als Einschnitt zeichnen.' }) }
    for (let j = i + 1; j < C.length; j++) { const both = bool('inter', [c], [C[j]]); if (area(both) > 0.01) { clean = false; out.push({ severity: 'error', at: middle(both[0]), text: 'Zwei Ausschnitte überlappen sich. Zu einer Kontur zusammenfassen, sonst fräst der Fertiger doppelt oder fragt nach.' }) } }
  })
  // ---- Ausschnitte und Einschnitte schmaler als der Fräser ----
  const slot = fab.slotNpth, thin = (v: number, at: Vec2, what: string) => out.push({ severity: v < SLOT_HARD - 0.005 ? 'error' : 'warn', at, value: v, limit: slot, text: `${what} ist an der engsten Stelle nur ${mm(v)} mm breit. Der Fertiger fräst ohne Kupfer ab ${mm(slot)} mm Breite – breiter zeichnen.` })
  cuts.forEach((l, i) => {
    const xs = l.map(p => p.x), ys = l.map(p => p.y), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), a = area([C[i]]), at = { x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 }
    if (Math.max(w, h) < slot - 0.005 && l.length > 7 && Math.abs(w - h) < 0.02 && Math.abs(a - Math.PI / 4 * w * h) < 0.03 * w * h) {
      // Runde Löcher in der Kontur (Führungszapfen in EasyEDA-Bauformen) bohrt der Fertiger, dafür gilt die kleinste Bohrung ohne Kupfer
      if (w < fab.npthMin - 0.005) out.push({ severity: 'error', at, value: w, limit: fab.npthMin, text: `Ein rundes Loch in der Kontur ist nur ${mm(w)} mm groß. Ohne Kupfer bohrt der Fertiger ab ${mm(fab.npthMin)} mm.` })
      return
    }
    const hit = narrow([C[i]], slot)[0]; if (hit) thin(widthAt([C[i]], hit.piece, slot), hit.at, 'Ein Ausschnitt')
  })
  // Einschnitt vom Rand her: was beim Aufweiten und Zurückgehen zuwächst; genau so breit wie verlangt passt noch
  const h = slot / 2 - 0.005, filled = bool('diff', grow(grow([O], h), -h), grow([O], 0.02)).filter((p: Pt[]) => CL.Clipper.Orientation(p) && area([p]) > 0.3 * slot * slot)
  // Ein großes Stück kann keine Ecke sein. Ein kleineres ist eine kurze Kerbe, wenn es zwei getrennte Ecken des Umrisses enthält; eine spitze Innenecke hat nur eine
  const big = filled.find((p: Pt[]) => area([p]) > 0.8 * slot * slot), short = filled.find((p: Pt[]) => { if (area([p]) > 0.8 * slot * slot) return false; const [g] = grow([p], 0.03), k = g ? O.filter(q => CL.Clipper.PointInPolygon(q, g) !== 0) : []; return k.some((a, i) => k.slice(i + 1).some(b => Math.hypot(a.X - b.X, a.Y - b.Y) > 0.25 * slot * S)) })
  // beidseits fehlen dem Stück die 0,02 mm von oben
  if (big) thin(Math.round(100 * widthAt([big], [big], slot) + 4) / 100, middle(big), 'Ein Einschnitt im Platinenrand')
  if (short) out.push({ severity: 'warn', at: middle(short), limit: slot, text: `Eine kurze Kerbe im Platinenrand ist enger als der Fräser (${mm(slot)} mm) und entsteht so nicht. Breiter zeichnen oder weglassen.` })
  // ---- Stege der Platine ----
  if (clean) {
    const body = bool('diff', [O], C), webs = narrow(body, MIN_WEB)
    if (webs.length) { const v = widthAt(body, webs[0].piece, MIN_WEB); out.push({ severity: 'warn', at: webs[0].at, value: v, limit: MIN_WEB, text: `${webs.length === 1 ? 'Ein Steg der Platine ist' : `${webs.length} Stege der Platine sind`} sehr schmal (${mm(v)} mm). Unter ${mm(MIN_WEB)} mm bricht er beim Fräsen leicht aus (Richtwert, keine Angabe des Fertigers).` }) }
  }
  return out
}
/** Löcher ohne Kupfer an der Kante: je Bauteil das engste */
function holeIssues(board: Board): ContourIssue[] {
  const outer = board.outline[0], cuts = board.outline.slice(1).filter(l => l.length > 2), out: ContourIssue[] = []
  for (const f of board.footprints) {
    // Abbrechsteg: eine Reihe kleiner Löcher, die auf der Kante sitzen soll
    if (f.pads.length >= 4 && f.pads.every(p => p.type === 'np_thru')) continue
    let worst = Infinity, at: Vec2 | undefined, n = 0
    for (const p of f.pads) {
      if (p.type !== 'np_thru') continue
      const h = p.drill ? drillAxis(p) : { a: p.at, b: p.at, r: Math.min(p.size.x, p.size.y) / 2 }, c = { x: (h.a.x + h.b.x) / 2, y: (h.a.y + h.b.y) / 2 }
      const d = Math.min(...board.outline.map(l => h.a.x === h.b.x && h.a.y === h.b.y ? distToLoop(h.a, l) : l.reduce((m, q, i) => Math.min(m, segSeg(h.a, h.b, q, l[(i + 1) % l.length]).d), Infinity))) - h.r
      // weit neben der Platine oder mitten im Ausschnitt: dort gibt es nichts zu bohren
      if (d >= 0 && (!pointInPoly(c.x, c.y, outer) || cuts.some(l => pointInPoly(c.x, c.y, l)))) continue
      if (d < MIN_WEB - 0.005) { n++; if (d < worst) { worst = d; at = p.at } }
    }
    if (!at) continue
    const who = f.ref || f.value || 'Bauteil', more = n > 1 ? ` (${n} Löcher)` : ''
    out.push({ severity: 'warn', at, value: Math.max(0, worst), limit: MIN_WEB, refs: [f.ref], text: worst <= 0.005 ? `${who}: Das Loch ohne Kupfer schneidet die Platinenkante an${more} und ist dort offen. Loch oder Kante versetzen.` : `${who}: Zwischen Loch und Platinenkante bleiben ${mm(worst)} mm${more}. Unter ${mm(MIN_WEB)} mm bricht der Steg leicht aus (Richtwert, keine Angabe des Fertigers).` })
  }
  return out
}
