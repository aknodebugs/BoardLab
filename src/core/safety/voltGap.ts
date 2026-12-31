// Abstand zwischen Netzen aus ihrer Spannung (IPC-2221A Tab. 6-1), unabhängig davon, was die eingestellte Regel verlangt. Netzspannung prüft
// safety/mains.ts nach IEC 60664-1, sie bleibt hier außen vor. Zwischen den Lagen wird nicht geprüft: FR4 hält je 0,1 mm mehrere Kilovolt,
// dort begrenzt die Fertigung, nicht die Spannung.
import type { Board, Footprint } from '../model'
import { isPin } from '../model'
import { spacingFor, type SpacingCol } from '../calc/clearance'
import type { Owner } from '../edit/copper'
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

export interface VoltNeed { need: number; /** auch unter Lack und ohne die angenommene Gatespannung zu wenig */ hard: boolean; volts: number; col: SpacingCol; /** Netze ohne bekannte Spannung, mit 0 V gerechnet */ blind: number[] }
export interface VoltGaps {
  /** größter Abstand, bis zu dem das Kupfer dieses Netzes zu suchen ist */ reach(n: number): number
  /** nötiger Abstand; undefined, wenn hier nichts zu prüfen ist (Spannung klein oder unbekannt, Netzspannung, Pads desselben Bauteils) */ need(a: Owner, b: Owner, inner: boolean, gap: number, at: { x: number; y: number }): VoltNeed | undefined
}
/** Bis hierher verlangt IPC-2221 nicht mehr als jeder Fertiger (0,05 mm) */
const LOW = 30
/** Blanke Pads verschiedener Bauteile nebeneinander zählen erst ab hier nach Spalte A6: Darunter sind 0,1 bis 0,2 mm am Pad üblich und unauffällig (Richtwert) */
const BARE = 50
const span0 = (r: Range) => Math.max(Math.abs(r[0]), Math.abs(r[1]))

/** undefined, wenn keine Spannung auf der Platine mehr verlangt als der Fertiger ohnehin */
export function voltGaps(board: Board): VoltGaps | undefined {
  const c = limitCtx(board), view = voltView(c), all = board.nets.flatMap((_, n) => { const r = n ? view.span(n) : undefined; return r ? [r] : [] })
  const lo = Math.min(0, ...all.map(r => r[0])), hi = Math.max(0, ...all.map(r => r[1])); if (hi - lo <= LOW) return undefined
  const hot = mainsOf(board).hot
  // Zwei Netze liegen höchstens doppelt so weit auseinander wie das höhere von Masse: Es reicht, bei diesem zu suchen
  const reach = board.nets.map((_, n) => { const r = n && !hot.has(n) ? view.span(n) : undefined, u = r ? Math.min(2 * span0(r), hi - lo) : 0; return u <= LOW ? 0 : Math.max(spacingFor(u, 'B1'), spacingFor(u, u > BARE ? 'A6' : 'B4')) })
  const bare = (o: Owner) => o.kind === 'pad' || o.kind === 'via' && (board.vias[o.i].tentTop === false || board.vias[o.i].tentBottom === false)
  // Leiter, die zu den Pads eines Bauteils führen, kommen sich dort so nah wie die Pads selbst: Das ist Sache des Gehäuses
  const parts = new Map<string, Footprint[]>(), key = (a: number, b: number) => a < b ? `${a}|${b}` : `${b}|${a}`
  const housed = (a: number, b: number, gap: number, at: { x: number; y: number }) => {
    const k = key(a, b); let l = parts.get(k); if (!l) parts.set(k, l = board.footprints.filter(f => f.pads.some(p => p.net === a && isPin(p)) && f.pads.some(p => p.net === b && isPin(p))))
    return l.some(f => { const r = (p: Footprint['pads'][number]) => Math.min(p.size.x, p.size.y) / 2, near = f.pads.filter(p => Math.hypot(p.at.x - at.x, p.at.y - at.y) < Math.hypot(p.size.x, p.size.y) / 2 + 1); return near.some(p => p.net === a && near.some(q => q.net === b && Math.hypot(p.at.x - q.at.x, p.at.y - q.at.y) - r(p) - r(q) <= gap + 0.05)) })
  }
  return {
    reach: n => reach[n] ?? 0,
    need: (A, B, inner, gap, at) => {
      if (A.net === B.net || !A.net || !B.net || !(reach[A.net] || reach[B.net]) || hot.has(A.net) || hot.has(B.net) || A.kind === 'pad' && B.kind === 'pad' && A.i === B.i) return undefined
      const u = view.between(A.net, B.net); if (u === undefined || u <= LOW) return undefined
      const col: SpacingCol = inner ? 'B1' : u > BARE && bare(A) && bare(B) ? 'A6' : 'B4', need = spacingFor(u, col)
      return gap >= need - 1e-4 || housed(A.net, B.net, gap, at) ? undefined : { need, volts: u, col, hard: gap < spacingFor(Math.max(0, u - VGS * [A.net, B.net].filter(view.loose).length), inner ? 'B1' : 'B4') - 1e-4, blind: [A.net, B.net].filter(n => !view.span(n)) }
    }
  }
}
