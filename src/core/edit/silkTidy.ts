// Bestückungsdruck aufräumen: Linien der Bauformen, die auf Pads liegen oder ihnen zu nahe kommen, enden davor; Bezeichner auf Pads
// rücken neben ihr Bauteil. Der Fertiger schneidet Druck auf Pads ohnehin weg – nach dem Aufräumen zeigt BoardLab, was wirklich
// gedruckt wird. Gefüllte Zeichen (Punkt oder Dreieck an Pin 1, Balken an der Kathode) und fremde Texte bleiben und werden genannt:
// Ein angeschnittenes Polungszeichen ist schlechter als eines, das der Nutzer selbst verschiebt.
import type { Board, Footprint, Graphic, Shape, Side, Vec2 } from '../model'
import { maskGrowOf } from '../model'
import { arcPoints, circlePoints, distToSegment, padOutline, pointInPoly, rotate } from '../geom'
import { fabOf, rulesOf } from '../rules'
import { polarityCheck } from '../dfm/parts'
import { buildCtx, type DfmItem } from '../dfm/types'
import { textLines } from '../export/strokeFont'
import { arrangeRefs, isRefText, type SideBox } from './labels'
import { ownSilk, printableSilk, silkMin, thinSilk } from './silkWidth'

export interface SilkTidy {
  board: Board
  /** Bauteile, deren Zeichnung gekürzt ist */ cut: string[]
  /** Bezeichner neben ihr Bauteil gesetzt / ohne freien Platz / gesperrt */ moved: number; stuck: string[]; locked: number
  /** Linien und Schriften, die auf die kleinste druckbare Breite gebracht sind / die auf einer Platine aus einem anderen Programm zu dünn bleiben */ widened: number; thin: number; /** kleinste druckbare Breite (mm) */ min: number
  /** Hier liegt weiter Druck auf Pads: gefüllte Zeichen, andere Texte, Logos */ left: string[]
}
/** Reststücke, die kürzer sind, druckt kein Fertiger sauber (Richtwert, etwa eine Linienbreite) */
const CRUMB = 0.15
const STEP = 0.05
const lineOf = (s: Shape): Vec2[] => s.t === 'line' ? [s.a, s.b] : s.t === 'arc' ? arcPoints(s.a, s.m, s.b, 0.2) : s.t === 'circle' ? (c => [...c, c[0]])(circlePoints(s.c, s.r)) : s.pts.length ? [...s.pts, s.pts[0]] : []
const filled = (s: Shape) => (s.t === 'circle' || s.t === 'poly') && s.fill

/** Öffnungen im Lötstopp je Seite: Dort darf nichts gedruckt sein */
class Opens {
  private cells = new Map<string, Vec2[][]>()
  constructor(b: Board, side: Side, private reach: number) {
    const layer = side === 'top' ? 'F.Mask' : 'B.Mask', exp = b.maskExpansion ?? 0.05
    for (const f of b.footprints) for (const p of f.pads) {
      if (!p.layers.includes(layer)) continue
      const o = padOutline(p, maskGrowOf(p, exp)); if (o.length < 3) continue
      const xs = o.map(q => q.x), ys = o.map(q => q.y)
      for (let x = Math.floor(Math.min(...xs) - reach); x <= Math.max(...xs) + reach; x++) for (let y = Math.floor(Math.min(...ys) - reach); y <= Math.max(...ys) + reach; y++) { const k = `${x} ${y}`, l = this.cells.get(k); if (l) l.push(o); else this.cells.set(k, [o]) }
    }
  }
  /** liegt der Punkt auf einer Öffnung oder näher als d (höchstens reach)? */
  hit(p: Vec2, d: number): boolean {
    return !!this.cells.get(`${Math.floor(p.x)} ${Math.floor(p.y)}`)?.some(o => pointInPoly(p.x, p.y, o) || o.some((q, i) => distToSegment(p, q, o[(i + 1) % o.length]) < d))
  }
  line(l: Vec2[], d: number): boolean { return l.some((q, i) => { const p = l[Math.max(0, i - 1)], n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / STEP)); for (let k = 0; k <= n; k++) if (this.hit({ x: p.x + (q.x - p.x) * k / n, y: p.y + (q.y - p.y) * k / n }, d)) return true; return false }) }
  /** freie Stücke eines Linienzugs, jedes als Strecke; null = nichts im Weg */
  free(l: Vec2[], d: number): [Vec2, Vec2][] | null {
    const out: [Vec2, Vec2][] = []; let any = false
    for (let i = 1; i < l.length; i++) {
      const a = l[i - 1], b = l[i], len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(len / STEP)), at = (t: number): Vec2 => t <= 0 ? a : t >= 1 ? b : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, bad = (t: number) => this.hit(at(t), d)
      // Grenze zwischen einer freien und einer belegten Stelle, auf der freien Seite
      const edge = (ok: number, no: number) => { for (let k = 0; k < 12; k++) { const m = (ok + no) / 2; if (bad(m)) no = m; else ok = m } return ok }
      let from = bad(0) ? -1 : 0
      if (from < 0) any = true
      for (let k = 1; k <= n; k++) {
        const t = k / n, no = bad(t)
        if (no) { any = true; if (from >= 0) { out.push([at(from), at(edge((k - 1) / n, t))]); from = -1 } }
        else if (from < 0) from = edge(t, (k - 1) / n)
      }
      if (from >= 0) out.push([at(from), b])
    }
    return any ? out : null
  }
}
/** Reststücke weglassen; was in einem Zug zusammenhängt, zählt gemeinsam */
function crumbs(l: [Vec2, Vec2][]): [Vec2, Vec2][] {
  const out: [Vec2, Vec2][] = [], len = (s: [Vec2, Vec2][]) => s.reduce((n, [a, b]) => n + Math.hypot(b.x - a.x, b.y - a.y), 0)
  let run: [Vec2, Vec2][] = []
  const end = () => { if (len(run) >= CRUMB) out.push(...run.filter(s => len([s]) > 1e-4)); run = [] }
  for (const s of l) { const q = run[run.length - 1]?.[1]; if (q && Math.hypot(q.x - s[0].x, q.y - s[0].y) > 1e-6) end(); run.push(s) }
  end(); return out
}

const local = (f: Footprint, p: Vec2, mir: boolean): Vec2 => { const r = rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, -f.rot); return { x: mir ? -r.x : r.x, y: r.y } }
const near = (a?: Vec2, b?: Vec2) => !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) < 0.02

/** Bauteile, die auch verdreht passen: 2 = kein gedrucktes Zeichen für Pin 1 oder Polung, 1 = nach dem Bestücken nicht mehr zu sehen */
const unmarked = (b: Board): Map<string, number> => { const l: DfmItem[] = []; polarityCheck(buildCtx(b), l); return new Map(l.filter(i => i.key === 'under' || i.key === 'none').flatMap(i => (i.spots ?? []).flatMap(s => s.refs ?? []).map((r): [string, number] => [r, i.key === 'none' ? 2 : 1]))) }

export function tidySilk(given: Board, bodies: SideBox[] = []): SilkTidy {
  // Erst die Breite, dann die Lücke: Ein breiterer Strich endet früher vor dem Pad
  const dull = thinSilk(given), own = ownSilk(given), b0: Board = own && dull ? { ...printableSilk(given), edited: true } : given
  const fab = fabOf(rulesOf(b0), b0), W = Math.max(0.5, ...[b0, ...b0.footprints].flatMap(f => f.graphics.filter(g => /SilkS$/.test(g.layer)).map(g => g.shape.w || 0))), reach = fab.silkToPad + W
  const opens = { top: new Opens(b0, 'top', reach), bottom: new Opens(b0, 'bottom', reach) }, sideOf = (l: string): Side | undefined => l === 'F.SilkS' ? 'top' : l === 'B.SilkS' ? 'bottom' : undefined
  // ein Tausendstel mehr als verlangt, damit die Regelprüfung an der Grenze nicht noch einmal meldet
  const gap = (w: number) => Math.min(reach, fab.silkToPad + (w > 0 ? w : 0.12) / 2 + 0.002)
  let cut: string[] = []
  const left = new Set<string>(), nameOf = (f: Footprint) => f.ref || f.lib || 'Bauteil ohne Bezeichner'
  /** undefined = bleibt, wie es ist */
  const trim = (g: Graphic, who: string): Shape[] | undefined => {
    const side = sideOf(g.layer); if (!side) return undefined
    const l = lineOf(g.shape), d = gap(g.shape.w)
    if (filled(g.shape) || g.logo) { if (opens[side].line(l, d)) left.add(who); return undefined }
    const rest = opens[side].free(l, d)
    return rest ? crumbs(rest).map(([a, b]): Shape => ({ t: 'line', a, b, w: g.shape.w })) : undefined
  }
  const footprints = b0.footprints.map(f => {
    let changed = false
    const graphics: Graphic[] = [], locals: Graphic[] = [], twin = f.localGraphics.length === f.graphics.length
    f.graphics.forEach((g, i) => {
      const old = f.localGraphics[i], keep = () => { graphics.push(g); if (twin) locals.push(old) }, parts = trim(g, nameOf(f)); if (!parts) return keep()
      // dieselbe Linie in der Bauform mitkürzen, sonst druckte ein Export aus der Bauform die alte
      const p = lineOf(g.shape)[0], q = twin ? lineOf(old.shape)[0] : undefined, mir = near(local(f, p, false), q) ? false : near(local(f, p, true), q) ? true : undefined
      if (twin && mir === undefined) { left.add(nameOf(f)); return keep() }
      changed = true
      for (const s of parts) if (s.t === 'line') { graphics.push({ ...g, shape: s }); if (twin) locals.push({ ...old, shape: { ...s, a: local(f, s.a, mir!), b: local(f, s.b, mir!) } }) }
    })
    // Bliebe gar nichts übrig (Rahmen um einen Lötjumper), ist eine Zeichnung dicht am Pad besser als keine
    if (changed && !graphics.some(g => sideOf(g.layer))) { left.add(nameOf(f)); return f }
    if (changed) cut.push(nameOf(f))
    return changed ? { ...f, graphics, localGraphics: twin ? locals : f.localGraphics } : f
  })
  let drawn = false
  const graphics = b0.graphics.flatMap(g => { const s = trim(g, 'Zeichnung der Platine'); if (s) drawn = true; return s ? s.map(shape => ({ ...g, shape })) : [g] })
  if (drawn) cut.push('Zeichnung der Platine')
  let b: Board = cut.length ? { ...b0, footprints, graphics: drawn ? graphics : b0.graphics, edited: true } : b0
  if (cut.length) {
    // Bestand das Zeichen für Pin 1 oder Polung nur aus dem gekürzten Stück, bleibt die Zeichnung, wie sie war
    const was = unmarked(b0), lost = new Set([...unmarked(b)].filter(([n, v]) => v > (was.get(n) ?? 0)).map(([n]) => n))
    if (lost.size) { b = { ...b, footprints: b.footprints.map((f, i) => f !== b0.footprints[i] && lost.has(f.ref) ? b0.footprints[i] : f) }; cut = cut.filter(n => !lost.has(n)); lost.forEach(n => left.add(n)); if (!cut.length) b = b0 }
  }

  const onPad = (t: Footprint['texts'][number]) => { const side = sideOf(t.layer); return !!side && !!t.text.trim() && textLines(t).some(l => opens[side].line(l.pts, gap(l.w))) }
  const refs = b.footprints.flatMap((f, i) => f.texts.some(t => isRefText(f.ref, t) && onPad(t)) ? [i] : [])
  const r = refs.length ? arrangeRefs(b, refs, bodies) : { board: b, moved: 0, stuck: [], locked: 0 }
  b = r.board
  b.footprints.forEach(f => { if (!r.stuck.includes(f.ref) && f.texts.some(onPad)) left.add(nameOf(f)) })
  if (b.texts.some(onPad)) left.add('Text der Platine')
  return { board: b, cut, moved: r.moved, stuck: r.stuck, locked: r.locked, widened: own ? dull : 0, thin: own ? 0 : dull, min: silkMin(given), left: [...left] }
}
/** Hat das Aufräumen etwas geändert? */
export const tidied = (r: SilkTidy): boolean => r.cut.length > 0 || r.moved > 0 || r.widened > 0
/** Ergebnis in einem Satz, für Oberfläche und Werkzeug */
export function tidyText(r: SilkTidy): string {
  const few = (l: string[]) => l.slice(0, 5).join(', ') + (l.length > 5 ? ' …' : ''), n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`, mm = (v: number) => v.toFixed(2).replace('.', ',')
  const did = [r.cut.length ? `Zeichnung an ${n(r.cut.length, 'Bauteil', 'Bauteilen')} vor den Pads gekürzt` : '', r.moved ? `${r.moved} Bezeichner neben ihr Bauteil gesetzt` : '', r.widened ? `${n(r.widened, 'Linie oder Schrift', 'Linien und Schriften')} auf ${mm(r.min)} mm verbreitert` : ''].filter(Boolean).join(', ')
  const rest = [r.stuck.length ? `ohne freien Platz: ${few(r.stuck)}` : '', r.locked ? `${r.locked} gesperrt` : '', r.left.length ? `noch auf Pads: ${few(r.left)} (Zeichen für Pin 1 oder Polung und andere Texte bleiben stehen)` : '', r.thin ? `${n(r.thin, 'Linie oder Schrift', 'Linien und Schriften')} dünner als ${mm(r.min)} mm (der Druck stammt aus einem anderen Programm und bleibt, wie er ist)` : ''].filter(Boolean).join('; ')
  return `${did || (rest ? 'Nichts geändert' : 'Auf den Pads liegt kein Druck')}${rest ? `; ${rest}` : ''}.`
}
