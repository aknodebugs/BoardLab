// Abstand zwischen Netzen aus ihrer Spannung (IPC-2221A Tab. 6-1), unabhängig davon, was die eingestellte Regel verlangt. Netzspannung prüft
// safety/mains.ts nach IEC 60664-1, sie bleibt hier außen vor. Zwischen den Lagen wird nicht geprüft: FR4 hält je 0,1 mm mehrere Kilovolt,
// dort begrenzt die Fertigung, nicht die Spannung.
import type { Board, Footprint, Vec2 } from '../model'
import { isPin } from '../model'
import { spacingFor, type SpacingCol } from '../calc/clearance'
import { segSeg, type Owner } from '../edit/copper'
import { isInner } from '../edit/layers'
import { arcPoints, distToSegment, padOutline, pointInPoly } from '../geom'
import { ohmOf } from '../parts/resolve'
import { fetChannel, fetNets, isFet, limitCtx, prefix, type LimitCtx } from '../review/derating'
import { mainsOf } from './mains'

type Range = [lo: number, hi: number]
/** Gate und Source liegen höchstens so weit auseinander, Bootstrap und Schaltknoten auch (V, übliche Grenze) */
const VGS = 20
/** Widerstand, auch Messwiderstand */
const RES = /^(R|RS|RSH|SH|SHUNT|RSENSE)$/
const SENSE_PIN = /^(V?IN[PN+-]|IN\d?[+-]|CS[PN+-]|I?SENS?E?[PN+-]?|SNS[PN+-]?|RS[+-])$/i, BOOT_PIN = /^(BOOT|BST|CBOOT|VBST|HB|VB)\d?$/i
interface Tie { to: number; d: Range; /** Drossel: gleicht im Mittel aus, zwischen ihren Enden steht trotzdem Spannung */ coil: boolean }
const wide = (a: Range, b: Range) => Math.max(Math.abs(a[1] - b[0]), Math.abs(b[1] - a[0]))
export interface VoltView {
  /** Spannungsbereich gegen Masse: eingetragen, aus Namen oder Schaltung, oder über ein Bauteil sicher hergeleitet */ span(n: number): Range | undefined
  /** größte Spannung zwischen zwei Netzen; ist nur eine Seite bekannt, zählt die andere als 0 V. undefined = beide unbekannt */ between(a: number, b: number): number | undefined
  /** Netz hängt nur über Gate oder Bootstrap an einem bekannten: Bis zu 20 V davon sind Annahme */ loose(n: number): boolean
}

/** ground: was außer den erkannten 0-V-Netzen noch als Masse gilt */
export function voltView(c: LimitCtx, ground: ReadonlySet<number> = new Set()): VoltView {
  const said = new Map(Object.entries(c.board.netVolts ?? {}).map(([k, v]) => [k.replace(/^\//, ''), v] as const))
  const own = (n: number): Range | undefined => {
    // Eingetragener Bereich ab 0 V (Signal) oder nach beiden Seiten (Endstufe an zwei Schienen): beide Enden zählen
    const s = said.get(c.name(n)); if (s && s.min <= 0 && s.max >= 0) return [s.min, s.max]
    if (ground.has(n)) return [0, 0]
    const v = c.v(n); return v === undefined ? undefined : c.sw(n) ? [Math.min(0, v), Math.max(0, v)] : [v, v]
  }
  const fets = c.parts.filter(f => isFet(c, f)).map(f => ({ ...fetNets(c, f), kind: fetChannel(c, f) })).filter(t => t.sure && t.s), tie = new Map<number, Tie[]>()
  /** a liegt um d über b */
  const bind = (a: number, b: number, d: Range, coil = false) => { for (const t of [{ of: a, to: b, d }, { of: b, to: a, d: [-d[1], -d[0]] as Range }]) tie.set(t.of, [...tie.get(t.of) ?? [], { to: t.to, d: t.d, coil }]) }
  for (const f of c.parts) {
    const [a, b, more] = c.nets(f); if (!a || !b || more) continue
    const p = prefix(f), r = RES.test(p) ? ohmOf(f) : undefined, pins = (n: number) => c.on(n).filter(q => q.f !== f), sense = (n: number) => pins(n).length > 0 && pins(n).some(q => c.isIC(q.f)) && pins(n).every(q => prefix(q.f) === 'C' || c.isIC(q.f) && SENSE_PIN.test(c.roles(q.f).get(q.pad.num) ?? ''))
    // Hinter einer Drossel steht höchstens, was am Schaltknoten steht
    if (/^(F|FB|NT|L)$/.test(p) || r !== undefined && (r <= 1 || r <= 1000 && (sense(a) || sense(b)))) bind(a, b, [0, 0], p === 'L')
    else if (p === 'C') { const up = [a, b].find(n => pins(n).some(q => c.isIC(q.f) && BOOT_PIN.test(c.roles(q.f).get(q.pad.num) ?? ''))); if (up) bind(up, up === a ? b : a, [0, VGS]) }
  }
  const kept = new Map<number, Range | null>()
  const near = (n: number): Range | undefined => { const l = (tie.get(n) ?? []).filter(t => !t.d[0] && !t.d[1]).flatMap(t => own(t.to) ?? []); return l.length ? [l[0], l[1]] : undefined }
  /** Mitte einer Halbbrücke: springt zwischen den Schienen ihrer beiden Transistoren */
  const middle = (n: number): Range | undefined => {
    let lo: Range | undefined, hi: Range | undefined
    for (const t of fets) for (const [x, y] of [[t.d, t.s], [t.s, t.d]]) if (x === n && y && y !== n) { const v = own(y) ?? near(y); if (v) { if (!lo || v[0] < lo[0]) lo = v; if (!hi || v[1] > hi[1]) hi = v } }
    return lo && hi && lo !== hi ? [lo[0], hi[1]] : undefined
  }
  const root = (n: number) => own(n) ?? middle(n) ?? near(n)
  // Gate gegen Source: beim N-Kanal darüber, beim P-Kanal darunter. Ohne bekannten Typ entscheidet die Lage: Der Drain des N-Kanals liegt oben
  const gates = fets.filter(t => t.g).map(t => {
    const d = t.d ? root(t.d) : undefined, q = root(t.s!), up = d && q ? d[0] + d[1] - q[0] - q[1] : 0, k = t.kind ?? (up > 0 ? 'N' : up < 0 ? 'P' : undefined)
    return { g: t.g!, s: t.s!, d: [k === 'N' ? 0 : -VGS, k === 'P' ? 0 : VGS] as Range }
  })
  for (const f of c.parts) { const [a, b, more] = c.nets(f), r = RES.test(prefix(f)) && a && b && !more ? ohmOf(f) : undefined; if (r !== undefined && r <= 1000) for (const t of gates) for (const [g, o] of [[a, b], [b, a]]) if (t.g === g && o !== t.s) { bind(o, t.s, t.d); bind(o, g, [-VGS, VGS]) } }
  for (const t of gates) bind(t.g, t.s, t.d)
  const span = (n: number): Range | undefined => {
    const had = kept.get(n); if (had !== undefined) return had ?? undefined
    let v = root(n)
    if (!v) { const l = (tie.get(n) ?? []).flatMap(t => { const q = root(t.to); return q ? [{ q, d: t.d }] : [] }).sort((p, q) => p.d[1] - p.d[0] - q.d[1] + q.d[0])[0]; if (l) v = [l.q[0] + l.d[0], l.q[1] + l.d[1]] }
    kept.set(n, v ?? null); return v
  }
  return { span, loose: n => !root(n) && !!span(n), between: (a, b) => {
    const p = span(a), q = span(b); if (!p && !q) return undefined
    const [l, h] = p ?? [0, 0], [m, k] = q ?? [0, 0], x = [...tie.get(a) ?? [], { to: a, d: [0, 0] as Range, coil: false }], y = [...tie.get(b) ?? [], { to: b, d: [0, 0] as Range, coil: false }]
    // Beide hängen am selben Netz und springen mit ihm (Gate und Bootstrap am Schaltknoten): Dann zählt nur ihr Abstand voneinander
    const linked = x.flatMap(s => y.filter(t => t.to === s.to && !s.coil && !t.coil).map(t => wide(s.d, t.d))); return Math.min(wide([l, h], [m, k]), ...linked)
  } }
}

export interface VoltNeed {
  /** breach: unter dem Maß der Ausgabe A; note: nur unter dem strengeren der Ausgabe C für Lötstopplack */ state: 'breach' | 'note'
  /** engste Stelle außerhalb der Pads eines gemeinsamen Bauteils */ gap: number; at: Vec2
  need: number; /** auch unter Lack und ohne die angenommene Gatespannung zu wenig */ hard: boolean; volts: number; col: SpacingCol; /** Netze ohne bekannte Spannung, mit 0 V gerechnet */ blind: number[]
}
export interface TightPart { part: Footprint; gap: number; need: number; volts: number; at: Vec2; nets: [number, number] }
export interface VoltGaps {
  /** Bauteile, deren Pads selbst enger stehen, als die Spannung verlangt */ tight(): TightPart[]
  /** größter Abstand, bis zu dem das Kupfer dieses Netzes zu suchen ist */ reach(n: number): number
  /** undefined, wenn hier nichts zu melden ist (Abstand reicht, Spannung klein oder unbekannt, Netzspannung, Pads desselben Bauteils) */ need(a: Owner, b: Owner, layer: string, gap: number, at: Vec2): VoltNeed | undefined
}
/** Bis hierher verlangt IPC-2221 nicht mehr als jeder Fertiger (0,05 mm); darunter auch kein Hinweis zur Ausgabe C (Richtwert) */
const LOW = 30
/** Blanke Pads verschiedener Bauteile nebeneinander zählen erst ab hier nach Spalte A6: Darunter sind 0,1 bis 0,2 mm am Pad üblich und unauffällig (Richtwert) */
const BARE = 50
/** Zoll- und Millimetermaße derselben Regel unterscheiden sich um einige µm (5 mil = 0,127 mm, die Tabelle rundet auf 0,13 mm). Das liegt weit unter der Ätztoleranz (mm) */
export const SAME = 0.005
const under = (gap: number, need: number) => gap < need - SAME - 1e-9
const span0 = (r: Range) => Math.max(Math.abs(r[0]), Math.abs(r[1]))

interface Seg { a: Vec2; b: Vec2; r: number }
/** Kupfer als Strecken mit halber Breite: So hängt nichts davon ab, wie eine Bahn gestückelt ist */
function segsOf(board: Board, o: Owner): Seg[] {
  const ring = (l: Vec2[]) => l.map((b, i) => ({ a: l[(i || l.length) - 1], b, r: 0 }))
  if (o.segs) return o.segs
  if (o.kind === 'track') { const t = board.tracks[o.i], l = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]; return l.slice(1).map((b, i) => ({ a: l[i], b, r: t.w / 2 })) }
  if (o.kind === 'via') { const v = board.vias[o.i]; return [{ a: v.at, b: v.at, r: v.d / 2 }] }
  return o.poly ? [...ring(o.poly), ...(o.holes ?? []).flatMap(ring)] : []
}
/** Zwei Pads eines Bauteils an diesen beiden Netzen, die selbst enger stehen als nötig */
interface Pair { P: Vec2[]; Q: Vec2[]; gap: number }
/** So weit (mm) dürfen Leiter ab dem Pad so eng nebeneinander weiterlaufen wie die Pads selbst (Richtwert) */
const EXIT = 0.5
const toPoly = (p: Vec2, l: Vec2[]) => { if (pointInPoly(p.x, p.y, l)) return 0; let d = Infinity; for (let i = 0, j = l.length - 1; i < l.length; j = i++) d = Math.min(d, distToSegment(p, l[j], l[i])); return d }
const nearest = (p: Vec2, a: Vec2, b: Vec2): Vec2 => { const x = b.x - a.x, y = b.y - a.y, q = x * x + y * y, t = q ? Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / q)) : 0; return { x: a.x + t * x, y: a.y + t * y } }
const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
/** Kleinste Teilstrecke beim Eingrenzen (mm) */
const FINE = 0.005

/** Engste Stelle zwischen zwei Kupferteilen, ohne die Stücke im Umkreis gemeinsamer Pads; undefined, wenn dort überall mehr als max bleibt */
function outside(A: Seg[], B: Seg[], pads: Pair[], max: number): { gap: number; at: Vec2 } | undefined {
  let best: { gap: number; at: Vec2 } | undefined
  // Biegt eine der Bahnen spätestens bei EXIT unter 45° ab, wächst der Abstand e erst langsam: Die Mitte der engsten Stelle läuft bis dahin noch um bend weiter
  // (größte Mitte zwischen einem Punkt der geraden und einem der schrägen Bahn bei diesem Abstand)
  const F = Math.sqrt(5) / 2, near = (k: Pair, gap: number, s: Seg, t: Seg) => { const e = Math.max(0, gap - k.gap), p = k.gap + s.r + t.r, bend = e < (F - 1) * p ? Math.sqrt(2 * p * e + e * e) / 2 : F * (p + e) - p; return Math.hypot((k.gap + e) / 2, EXIT + bend) + 2 * FINE }
  const excused = (at: Vec2[], gap: number, s: Seg, t: Seg, slack = 0) => pads.some(k => gap >= k.gap - 0.01 && at.every(m => Math.max(toPoly(m, k.P), toPoly(m, k.Q)) <= near(k, gap, s, t) - slack))
  const visit = (s: Seg, t: Seg) => {
    const l: [Vec2, Vec2][] = [[s.a, nearest(s.a, t.a, t.b)], [s.b, nearest(s.b, t.a, t.b)], [nearest(t.a, s.a, s.b), t.a], [nearest(t.b, s.a, s.b), t.b]]
    const d = segSeg(s.a, s.b, t.a, t.b).d, gap = d - s.r - t.r; if (gap >= (best ? Math.min(best.gap - 1e-4, max) : max)) return
    const [x, y] = l.reduce((m, q) => dist(...q) < dist(...m) ? q : m), w = dist(x, y), k = w > 1e-9 ? (s.r + (w - s.r - t.r) / 2) / w : 0.5, at = { x: x.x + (y.x - x.x) * k, y: x.y + (y.y - x.y) * k }
    if (!excused([at], gap, s, t)) { best = { gap, at }; return }
    // Liegt das ganze Stück im Umkreis (konvex, also genügen die Ecken), ist es entschuldigt; sonst weiter eingrenzen
    const slack = Math.abs(s.r - t.r) / 2, la = dist(s.a, s.b), lb = dist(t.a, t.b)
    if (excused([mid(s.a, t.a), mid(s.a, t.b), mid(s.b, t.a), mid(s.b, t.b)], gap, s, t, slack) || Math.max(la, lb) < FINE) return
    if (la >= lb) { const m = mid(s.a, s.b); visit({ ...s, a: m }, t); visit({ ...s, b: m }, t) } else { const m = mid(t.a, t.b); visit(s, { ...t, a: m }); visit(s, { ...t, b: m }) }
  }
  // Flächen haben Tausende Kanten: nach x geordnet, damit nur Nachbarn verglichen werden
  const box = (l: Seg[]) => l.map(s => ({ s, x0: Math.min(s.a.x, s.b.x) - s.r, x1: Math.max(s.a.x, s.b.x) + s.r, y0: Math.min(s.a.y, s.b.y) - s.r, y1: Math.max(s.a.y, s.b.y) + s.r })).sort((a, b) => a.x0 - b.x0)
  const p = box(A), q = box(B), wide = q.reduce((m, e) => Math.max(m, e.x1 - e.x0), 0); let from = 0
  for (const e of p) {
    while (from < q.length && q[from].x0 < e.x0 - max - wide) from++
    for (let i = from; i < q.length && q[i].x0 <= e.x1 + max; i++) { const f = q[i]; if (f.x1 >= e.x0 - max && f.y1 >= e.y0 - max && f.y0 <= e.y1 + max) visit(e.s, f.s) }
  }
  return best
}

/** undefined, wenn keine Spannung auf der Platine mehr verlangt als der Fertiger ohnehin */
export function voltGaps(board: Board): VoltGaps | undefined {
  const c = limitCtx(board), view = voltView(c), all = board.nets.flatMap((_, n) => { const r = n ? view.span(n) : undefined; return r ? [r] : [] })
  const lo = Math.min(0, ...all.map(r => r[0])), hi = Math.max(0, ...all.map(r => r[1])); if (hi - lo <= LOW) return undefined
  const hot = mainsOf(board).hot
  // Zwei Netze liegen höchstens doppelt so weit auseinander wie das höhere von Masse: Es reicht, bei diesem zu suchen
  const reach = board.nets.map((_, n) => { const r = n && !hot.has(n) ? view.span(n) : undefined, u = r ? Math.min(2 * span0(r), hi - lo) : 0; return u <= LOW ? 0 : Math.max(spacingFor(u, 'B1'), spacingFor(u, 'B4C'), u > BARE ? spacingFor(u, 'A6') : 0) })
  const bare = (o: Owner) => o.kind === 'pad' || o.kind === 'via' && (board.vias[o.i].tentTop === false || board.vias[o.i].tentBottom === false)
  const segs = new Map<Owner, Seg[]>(), shape = (o: Owner) => { let l = segs.get(o); if (!l) segs.set(o, l = segsOf(board, o)); return l }
  // Leiter an den Pads eines Bauteils kommen sich dort so nah wie die Pads selbst: Das ist Sache des Gehäuses, gilt aber nur bis EXIT
  const shared = new Map<string, Pair[]>()
  const pairs = (a: number, b: number, layer: string, need: number, only?: number): Pair[] => {
    const k = `${Math.min(a, b)}|${Math.max(a, b)}|${layer}|${need}|${only ?? ''}`, had = shared.get(k); if (had) return had
    const out: Pair[] = [], here = (f: Footprint, n: number) => f.pads.filter(p => p.net === n && isPin(p) && (p.type === 'thru' || p.layers.includes(layer)))
    for (const f of only === undefined ? board.footprints : [board.footprints[only]]) { const l = here(f, a), m = l.length ? here(f, b) : []; for (const p of l) for (const q of m) {
      if (dist(p.at, q.at) - (Math.hypot(p.size.x, p.size.y) + Math.hypot(q.size.x, q.size.y)) / 2 > need) continue
      const P = padOutline(p), Q = padOutline(q); let gap = Infinity; for (const x of P) gap = Math.min(gap, toPoly(x, Q)); for (const x of Q) gap = Math.min(gap, toPoly(x, P))
      if (under(gap, need)) out.push({ P, Q, gap })
    } }
    out.sort((x, y) => x.gap - y.gap); shared.set(k, out); return out
  }
  // Je Bauteil das Padpaar, das am weitesten unter dem Maß außen liegt; hängt nicht daran, was angeschlossen ist
  const tight = (): TightPart[] => board.footprints.flatMap((f, i) => {
    let worst: TightPart | undefined; const l = f.pads.filter(p => p.net && isPin(p) && !hot.has(p.net))
    for (const p of l) if (reach[p.net]) for (const q of l) {
      if (p.net === q.net || reach[q.net] && q.net < p.net || dist(p.at, q.at) - (Math.hypot(p.size.x, p.size.y) + Math.hypot(q.size.x, q.size.y)) / 2 > Math.max(reach[p.net], reach[q.net])) continue
      const u = view.between(p.net, q.net); if (u === undefined || u <= LOW) continue
      const need = spacingFor(u, 'B4'), k = pairs(p.net, q.net, board.copperLayers.find(c => !isInner(c) && [p, q].every(x => x.type === 'thru' || x.layers.includes(c))) ?? '', need, i)[0]
      if (k && (!worst || k.gap / need < worst.gap / worst.need)) worst = { part: f, gap: k.gap, need, volts: u, at: mid(p.at, q.at), nets: [p.net, q.net] }
    }
    return worst ? [worst] : []
  })
  return {
    tight, reach: n => reach[n] ?? 0,
    need: (A, B, layer, gap, at) => {
      if (A.net === B.net || !A.net || !B.net || !(reach[A.net] || reach[B.net]) || hot.has(A.net) || hot.has(B.net) || A.kind === 'pad' && B.kind === 'pad' && A.i === B.i) return undefined
      const u = view.between(A.net, B.net); if (u === undefined || u <= LOW) return undefined
      const inner = isInner(layer), blind = [A.net, B.net].filter(n => !view.span(n)), base: SpacingCol = inner ? 'B1' : 'B4'
      const check = (col: SpacingCol) => { const need = spacingFor(u, col); if (!under(gap, need)) return undefined; const k = pairs(A.net, B.net, layer, need), s = k.length ? outside(shape(A), shape(B), k, need) : { gap, at }; return s && under(s.gap, need) ? { ...s, need, volts: u, col, blind } : undefined }
      const v = check(!inner && u > BARE && bare(A) && bare(B) ? 'A6' : base)
      if (v) return { ...v, state: 'breach', hard: under(v.gap, spacingFor(Math.max(0, u - VGS * [A.net, B.net].filter(view.loose).length), base)) }
      const w = inner || bare(A) && bare(B) ? undefined : check('B4C'); return w && { ...w, state: 'note', hard: false }
    }
  }
}
