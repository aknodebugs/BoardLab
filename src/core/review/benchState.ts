// Prüfstand (Schritt Messen): Ausgangszustand mit Einspeisung und Lasten, Lastfall, ausprobierte Änderungen und ihre Wirkung.
// Reine Logik ohne Oberfläche; gerechnet wird mit src/core/sim. Was nicht bekannt ist, bleibt als „nicht bekannt“ stehen und wird nie zu „in Ordnung“.
import type { Board } from '../model'
import { classify } from '../packages'
import { resolvePart } from '../parts/resolve'
import { neededWidth } from '../current/ampacity'
import type { PartLibrary } from '../parts/resolve'
import type { Basis, Trust } from '../calc/basis'
import { prepare, describe, operatingPoint, powerByPart, type NetState } from '../sim/service'
import { linearAt } from '../sim/ac'
import { icLoad } from '../sim/models'
import { findSeed } from '../parts/db'
import { linkOf, type Translation } from '../sim/translate'
import { valueOf, type SimElem, type SimNetlist } from '../sim/netlist'
import { railOf } from '../circuit/connectors'
import { applyFieldEdits, planFieldEdits } from '../schematic/fields'
import { runDrc } from '../drc'
import { derate, gateLimit, newViolations, refilled, VGS_GUIDE } from './limits'

export type LoadCase = 'typ' | 'max'
/** Verbraucher an einem Netz in A: im Betrieb und bei Volllast; ref = Baustein, für den die Angabe gilt */
export interface BenchLoad { net: string; typ: number; max?: number; ref?: string }
/** Ausgangszustand des Prüfstands, wird mit dem Projekt gespeichert. sources: Netz → V, null = nicht angeschlossen */
export interface BenchState { sources?: Record<string, number | null>; loads?: BenchLoad[]; /** °C */ ambient?: number }

/** Eine ausprobierte Änderung; from ist der Wert davor als Text */
export type Trial = { id: string; from: string } & (
  | { kind: 'source'; net: string; to: number | null }
  | { kind: 'load'; net: string; ref?: string; to: number; max?: number }
  | { kind: 'value'; ref: string; to: string }
  | { kind: 'ambient'; to: number }
  /** alle schmaleren Bahnen des Netzes auf diese Breite in mm */
  | { kind: 'width'; net: string; to: number }
  /** anderes Bauteil gleicher Funktion: Nennbelastbarkeit in W, Nennspannung in V oder Kühlkörper in K/W. Nur zum Rechnen, die Bauform wechselt der Nutzer im Schaltplan */
  | { kind: 'part'; ref: string; what: 'rated' | 'umax' | 'sink'; to: number; name?: string })
/** Änderung ohne Kennung und Ausgangswert */
export type Change = Trial extends infer T ? T extends Trial ? Omit<T, 'id' | 'from'> : never : never

export const AMBIENT = 25
const de = (v: number, d = 3) => String(+v.toPrecision(d)).replace('.', ',')
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const okNum = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi

/** Gespeicherten Zustand prüfen: Unbrauchbares fällt weg, statt später als Zahl in die Rechnung zu laufen */
export function sanitizeBench(x: unknown): BenchState | undefined {
  if (!isObj(x)) return undefined
  const out: BenchState = {}
  if (isObj(x.sources)) { const s = Object.entries(x.sources).filter(([n, v]) => n && n !== '__proto__' && (v === null || okNum(v, -1e4, 1e4))) as [string, number | null][]; if (s.length) out.sources = Object.fromEntries(s) }
  if (Array.isArray(x.loads)) {
    const l = x.loads.filter(isObj).filter(q => typeof q.net === 'string' && q.net && okNum(q.typ, 0, 1e4)).map(q => ({ net: q.net as string, typ: q.typ as number, ...(okNum(q.max, 0, 1e4) ? { max: q.max } : {}), ...(typeof q.ref === 'string' && q.ref ? { ref: q.ref } : {}) }))
    if (l.length) out.loads = l
  }
  if (okNum(x.ambient, -100, 300)) out.ambient = x.ambient
  return Object.keys(out).length ? out : undefined
}

// ------------------------------------------------------------------ Zustand mit Änderungen
const sameLoad = (a: { net: string; ref?: string }, b: { net: string; ref?: string }) => a.net === b.net && (a.ref ?? '') === (b.ref ?? '')
/** Änderung in den Zustand übernehmen (Bauteilwerte stehen nicht im Zustand, sondern auf Platine und Schaltplan) */
export function withTrial(s: BenchState, t: Trial): BenchState {
  if (t.kind === 'source') return { ...s, sources: { ...s.sources, [t.net]: t.to } }
  if (t.kind === 'ambient') return { ...s, ambient: t.to }
  if (t.kind !== 'load') return s
  const old = s.loads?.find(l => sameLoad(l, t)), rest = (s.loads ?? []).filter(l => !sameLoad(l, t)), max0 = t.max ?? old?.max, max = max0 === undefined ? undefined : Math.max(max0, t.to) // Volllast liegt nie unter dem typischen Strom
  return { ...s, loads: t.to > 0 || (max ?? 0) > 0 ? [...rest, { net: t.net, typ: t.to, ...(max !== undefined ? { max } : {}), ...(t.ref ? { ref: t.ref } : {}) }] : rest }
}
/** Bauteilwert in Schaltplan und Platine zugleich ändern */
export function withPartValue(board: Board, ref: string, value: string): { board: Board; why?: string } {
  const plan = planFieldEdits(board, [{ refs: [ref], field: 'value', value }])
  if (plan.invalid.length) return { board, why: plan.invalid[0].why }
  return { board: applyFieldEdits(board, plan, new Map()).board }
}
/** Schmalere Bahnen eines Netzes auf die Breite w in mm bringen; Abstände prüft danach newViolations */
export function widenNet(board: Board, net: string, w: number): Board {
  const k = board.nets.indexOf(net)
  return k < 1 || !board.tracks.some(t => t.net === k && t.w < w) ? board : { ...board, tracks: board.tracks.map(t => t.net === k && t.w < w ? { ...t, w } : t) }
}
export const widenTrials = (board: Board, list: Trial[]): Board => list.reduce((b, t) => t.kind === 'width' ? widenNet(b, t.net, t.to) : b, board)
export { neededWidth }
/** „Behalten“: Bauteilwert → Schaltplan und Platine, alles andere → Ausgangszustand des Prüfstands im Projekt */
export function keepTrials(board: Board, list: Trial[]): { board: Board; notes: string[] } {
  let b = board, s = sanitizeBench(board.bench) ?? {}
  const notes: string[] = []
  for (const t of list) {
    if (t.kind === 'value') { const r = withPartValue(b, t.ref, t.to); b = r.board; if (r.why) notes.push(`${t.ref}: ${r.why}`) }
    else if (t.kind === 'width') {
      const w = refilled(widenNet(b, t.net, t.to)); if (w === b) { notes.push(`An ${shortNet(t.net)} ist keine Bahn schmaler als ${de(t.to)} mm.`); continue }
      let check: string; try { const q = newViolations(runDrc(b).violations, w); check = q.n ? `Dadurch neu: ${q.text}` : 'Die Regelprüfung findet keinen neuen Verstoß bei den Abständen.' } catch (e) { check = `Abstände nicht geprüft: ${(e as Error).message}` }
      notes.push(`Bahnen an ${shortNet(t.net)} sind jetzt mindestens ${de(t.to)} mm breit. ${check}`); b = w
    }
    else if (t.kind === 'part') notes.push(`${t.ref}: Das andere Bauteil im Schaltplan eintragen, hier wurde nur gerechnet.`)
    else s = withTrial(s, t)
  }
  const bench = sanitizeBench(s)
  if (JSON.stringify(bench) !== JSON.stringify(sanitizeBench(board.bench))) { b = { ...b, bench }; if (!bench) delete b.bench }
  return { board: b, notes }
}
/** Netzname ohne den Pfad der Schaltplanseiten („/MCU/VDDA“ → „VDDA“); im Verbund bleibt die Platine stehen („Modul:/MCU/VDDA“ → „Modul: VDDA“) */
export const shortNet = (n: string): string => { const i = n.indexOf(':/'); return i > 0 && !n.slice(0, i).includes('/') ? `${n.slice(0, i)}: ${leafNet(n.slice(i + 2))}` : leafNet(n) }
const leafNet = (n: string) => n.startsWith('Net-') || n.startsWith('unconnected') ? n : n.slice(n.lastIndexOf('/') + 1) || n
export function trialText(t: Trial): { what: string; to: string } {
  switch (t.kind) {
    case 'source': return { what: `Spannung an ${shortNet(t.net)}`, to: t.to === null ? 'nicht angeschlossen' : `${de(t.to, 4)} V` }
    case 'load': return { what: t.ref ? `Strom von ${t.ref} an ${shortNet(t.net)}` : `Last an ${shortNet(t.net)}`, to: ampText(t.to) + (t.max !== undefined && t.max !== t.to ? `, höchstens ${ampText(t.max)}` : '') }
    case 'value': return { what: `Wert von ${t.ref}`, to: t.to }
    case 'width': return { what: `Bahnbreite an ${shortNet(t.net)}`, to: `mindestens ${de(t.to)} mm` }
    case 'part': return { what: t.what === 'rated' ? `Belastbarkeit von ${t.ref}` : t.what === 'umax' ? `Nennspannung von ${t.ref}` : `Kühlkörper auf ${t.ref}`, to: t.name ?? `${de(t.to)} ${t.what === 'rated' ? 'W' : t.what === 'umax' ? 'V' : 'K/W'}` }
    case 'ambient': return { what: 'Umgebungstemperatur', to: `${de(t.to, 4)} °C` }
  }
}
export const ampText = (a: number) => a === 0 ? '0 A' : Math.abs(a) < 1e-6 ? 'unter 1 µA' : Math.abs(a) < 1e-3 ? `${de(a * 1e6)} µA` : Math.abs(a) < 1 ? `${de(a * 1e3)} mA` : `${de(a)} A`

/** Strom, dahinter fehlende Verbraucher als Mindestwert; ein Mindestwert nahe 0 sagt nichts und heißt „nicht bekannt“ */
export const ampMin = (a: number, atLeast: unknown) => !atLeast ? ampText(a) : Math.abs(a) < 1e-6 ? 'nicht bekannt' : `≥ ${ampText(a)}`

// ------------------------------------------------------------------ Netz für einen Lastfall aufbauen
export interface BenchSim {
  tr: Translation; values: Record<string, string>
  /** Verbraucher, zu denen es keinen Höchstwert gibt: bei „Volllast“ mit dem typischen Strom gerechnet */
  noMax: string[]
  /** Verbraucher ohne Angabe: Netz → Kennungen; ihr Strom fehlt in allen Werten dieses Netzes */
  missing: Record<string, string[]>
}
/** Höchststrom aus dem Kennwerttext eines Verbrauchers („Richtwert: 7 mA (höchstens 15 mA; …)“) in A */
export function maxOf(est: string | undefined): number | undefined {
  const m = /höchstens ([\d.,]+) (µ|m|)A/.exec(est ?? '') ?? /\d–([\d.,]+) (µ|m|)A/.exec(est ?? '')
  const v = m ? parseFloat(m[1].replace(',', '.')) * (m[2] === 'm' ? 1e-3 : m[2] === 'µ' ? 1e-6 : 1) : NaN
  return Number.isFinite(v) ? v : undefined
}
export interface BenchOpts { closed?: string[]; pots?: Record<string, number>; load?: LoadCase }
export function buildBench(board: Board, state: BenchState, o: BenchOpts = {}): BenchSim {
  // Angaben für einen Baustein werden unten eingesetzt; hier nur Lasten für das ganze Netz (sie ersetzen die Verbraucher mit typischer Aufnahme)
  const full = o.load === 'max', loads = (state.loads ?? []).filter(l => !l.ref).map(l => ({ net: l.net, i: full ? l.max ?? l.typ : l.typ })).filter(l => l.i > 0)
  const setup = { loads, closed: o.closed, pots: o.pots }
  let p = prepare(board, setup)
  const own = state.sources ?? {}
  if (Object.keys(own).length) {
    // abgeleitete Einspeisungen bleiben, solange der Nutzer für das Netz nichts anderes angegeben hat
    const auto = p.tr.sources.filter(s => Number.isFinite(s.v) && !(s.net in own))
    const list = [...auto.map(s => ({ net: s.net, v: s.v })), ...Object.entries(own).filter(([, v]) => v !== null).map(([net, v]) => ({ net, v: v! }))]
    p = prepare(board, { ...setup, sources: list, auto: list.length ? undefined : false })
    p.tr.sources = p.tr.sources.map(s => { const a = auto.find(q => q.net === s.net); return a ?? s })
  }
  const noMax: string[] = []
  if (full) {
    for (const l of state.loads ?? []) if (l.max === undefined) noMax.push(l.ref ? `${l.ref} an ${l.net}` : `Last an ${l.net}`)
    const elems = p.tr.netlist.elems.map((e): SimElem => {
      if (e.t !== 'G' || e.meta?.aux) return e
      const mx = maxOf(e.meta?.est?.Iv)
      if (mx === undefined) { noMax.push(e.ref); return e }
      return { ...e, lim: mx, gm: e.gm * mx / e.lim }
    })
    p.tr.netlist = { nodes: p.tr.netlist.nodes, elems }
  }
  const given = (state.loads ?? []).filter(l => l.ref)
  if (given.length) {
    const nl = p.tr.netlist, elems = nl.elems.filter(e => !(e.t === 'G' && !e.meta?.aux && given.some(l => l.ref === e.ref && l.net === nl.nodes[e.a])))
    for (const l of given) {
      const a = nl.nodes.indexOf(l.net), i = full ? l.max ?? l.typ : l.typ, v = railOf(l.net.replace(/^.*\//, '')) ?? 3.3
      // wie ein Baustein mit typischer Aufnahme: bis zur halben Nennspannung fast der volle Strom, bei 0 V keiner
      if (a > 0) elems.push({ t: 'G', ref: l.ref!, a, b: 0, cp: a, cn: 0, gm: 6 * Math.max(i, 1e-9) / Math.max(Math.abs(v), 0.5), lim: Math.max(i, 1e-9), meta: { what: 'Stromaufnahme (eingegeben)' } })
    }
    p.tr.netlist = { nodes: nl.nodes, elems }
    p.tr.parts = p.tr.parts.map(q => { const l = given.filter(x => x.ref === q.ref); return l.length && q.status === 'nicht simuliert' ? { ...q, status: 'angenommen' as const, model: `nur als Stromverbraucher gerechnet: ${l.map(x => `${ampText(full ? x.max ?? x.typ : x.typ)} an ${x.net}`).join(', ')} (eingegeben); seine Funktion fehlt in der Simulation` } : q })
  }
  return { ...p, noMax, missing: missingOf(p.tr, (state.loads ?? []).filter(l => !l.ref).map(l => l.net)) }
}

/** Bausteine ohne Modell und ohne Stromangabe: Netz → Kennungen; covered = Netze mit einer eingegebenen Last für das ganze Netz */
export function missingOf(tr: Translation, covered: string[] = []): Record<string, string[]> {
  const consumer = new Set(tr.netlist.elems.filter(e => e.t === 'G').map(e => e.ref)), none = new Set(tr.parts.filter(q => q.status === 'nicht simuliert').map(q => q.ref)), missing: Record<string, string[]> = {}
  for (const [net, refs] of Object.entries(tr.open ?? {})) {
    // eine Last ohne Baustein gilt für das ganze Netz, eine mit Kennung nur für diesen Baustein
    if (covered.includes(net)) continue
    const m = refs.filter(r => none.has(r) && !consumer.has(r))
    if (m.length) missing[net] = m
  }
  return missing
}

/** Alle Stromverbraucher ohne eigenes Funktionsmodell: bekannte, eingegebene und die, deren Strom noch fehlt */
export interface Consumer { ref: string; value: string; net: string; typ?: number; max?: number; from: 'eingegeben' | 'bekannt' | 'fehlt'; source?: string; /** Vorschlag, wenn die Angabe fehlt (A, mit Herkunft); gerechnet wird damit erst nach Bestätigung */ hint?: { typ: number; max?: number; from: string } }
/** rails: Versorgungsnetze, auch die hinter Spule, Ferrit oder Sicherung (NetRow.fed) */
export function consumersOf(sim: BenchSim, state: BenchState, rails: { net: string }[]): Consumer[] {
  const out: Consumer[] = [], nl = sim.tr.netlist, val = (r: string) => sim.values[r] ?? ''
  for (const l of state.loads ?? []) if (l.ref) out.push({ ref: l.ref, value: val(l.ref), net: l.net, typ: l.typ, ...(l.max !== undefined ? { max: l.max } : {}), from: 'eingegeben' })
  for (const e of nl.elems) if (e.t === 'G' && !e.meta?.aux && !out.some(c => c.ref === e.ref && c.net === nl.nodes[e.a])) {
    const est = e.meta?.est?.Iv, typ = /: ([\d.,]+) (µ|m|)A/.exec(est ?? ''), max = maxOf(est)
    out.push({ ref: e.ref, value: val(e.ref), net: nl.nodes[e.a], typ: typ ? parseFloat(typ[1].replace(',', '.')) * (typ[2] === 'm' ? 1e-3 : typ[2] === 'µ' ? 1e-6 : 1) : e.lim, ...(max !== undefined ? { max } : {}), from: 'bekannt', ...(est ? { source: est } : {}) })
  }
  for (const net of new Set(rails.map(r => r.net))) for (const ref of sim.missing[net] ?? []) if (!out.some(c => c.ref === ref && c.net === net)) {
    const v = railOf(net.replace(/^.*\//, '')), m = icLoad(val(ref), findSeed(val(ref), '', ''), v)
    out.push({ ref, value: val(ref), net, from: 'fehlt', ...(m && m.i.typ > 0 ? { hint: { typ: m.i.typ / 1000, ...(m.i.max && m.i.max > m.i.typ ? { max: m.i.max / 1000 } : {}), from: m.note } } : {}) })
  }
  return out
}

// ------------------------------------------------------------------ Momentaufnahme aller Werte
export type RowState = 'error' | 'warn' | 'unknown' | 'ok'
export interface NetRow extends NetState { /** Strom, der über das Netz fließt (A) */ amps?: number; /** Verbraucher ohne Angabe: der Strom ist mindestens so groß */ missing?: string[]; /** dahinter fehlt ein Verbraucher: der Strom ist ein Mindestwert */ atLeast?: string[]; /** hängt über Spule, Ferrit, Sicherung, Diode oder geschlossenen Schalter an dieser Versorgung */ fed?: string }
export interface RailRow {
  net: string; from: 'Einspeisung' | 'Regler'; ref?: string; kind?: 'ldo' | 'buck' | 'boost'
  set: number; volts: number; amps: number; missing?: string[]
  /** größter Strom, den Regler abgeben kann (A), mit Herkunft */
  limit?: number; limitTrust?: Trust
  /** Linearregler: Eingang, Spannung über dem Regler und die mindestens nötige */
  vin?: number; vinNet?: string; head?: number; need?: number
  state: RowState; why: string
}
export interface PartRow { ref: string; value: string; amps?: number; watts?: number; doubt?: string; /** dahinter fehlt der Strom dieser Bausteine: Mindestwerte */ atLeast?: string[] }
export interface HeatRow {
  ref: string; value: string; watts: number; doubt?: string
  /** Überschlag T = Umgebung + P · RθJA; ohne bekannten Widerstand bleibt t leer */
  t?: number; lo?: number; hi?: number; tMax: number; /** Herkunft von tMax */ tMaxFrom?: string; rth?: number; basis?: Basis
  /** Widerstände: Belastbarkeit bei dieser Umgebung in W; derate = Anteil der Nennbelastbarkeit, der bei Hitze bleibt */
  rated?: number; derate?: number
  /** dahinter fehlt der Strom dieser Bausteine: Verlust und Temperatur sind Mindestwerte */
  atLeast?: string[]
  state: RowState; why: string
}
export interface StressRow { ref: string; what: string; value: number; limit: number; unit: 'V' | 'A'; /** Herkunft des Grenzwerts */ from: string; doubt?: string; state: RowState }
export interface Snapshot {
  /** Grund, warum es keine Werte gibt */
  error?: string
  nets: NetRow[]; rails: RailRow[]; parts: PartRow[]; heat: HeatRow[]
  /** von den Einspeisungen geliefert (W) */
  delivered?: number
  /** Belastung gegen bekannte Grenzwerte (Kondensatorspannung, Dioden- und Transistorstrom, Reglereingang …) */
  stress: StressRow[]
  /** gerechnete Bauteile, deren Belastung sich mangels Grenzwert nicht beurteilen lässt */
  noLimit?: { ref: string; what: string; value: number; unit: 'V' | 'A' }[]
  notes: string[]; basis?: Basis; ambient: number
}
const EMPTY = { nets: [], rails: [], parts: [], heat: [], stress: [], notes: [] }

/** Strom über jeden Knoten: Summe der zufließenden Ströme (A) */
export function nodeCurrents(nl: SimNetlist, x: ArrayLike<number>, cur: ArrayLike<number>): Float64Array {
  const sum = new Float64Array(nl.nodes.length), v = (n: number) => n ? x[n - 1] : 0, into = (n: number, i: number) => { if (i > 0) sum[n] += i }
  nl.elems.forEach((e, k) => {
    const i = cur[k]
    if (e.t === 'REG') {
      const vin = v(e.in) - v(e.gnd), vo = v(e.out) - v(e.gnd), iin = (i !== 0 ? e.iq : 0) + (e.kind === 'ldo' ? i : vin > 0.05 ? (vo + e.rout * i) * i / (e.eff * vin) : 0)
      into(e.out, i); into(e.in, -iin); into(e.gnd, iin - i); return
    }
    if (e.t === 'OP') { into(e.a, -i); into(i > 0 || e.oc ? e.b : e.vcc, i); return }
    const b = e.t === 'D' ? e.k : e.b
    into(e.a, -i); into(b, i)
  })
  return sum
}

/** Sättigungsspannung und Bahnwiderstand: so viel muss über einem Linearregler mindestens stehen */
const needOf = (e: Extract<SimElem, { t: 'REG' }>, i: number) => e.dropout + (e.rdrop ?? 0) * Math.max(0, i)
const trustOf = (est: string | undefined): Trust | undefined => est === undefined ? undefined : /^Datenblatt/.test(est) ? 'datenblatt' : /^Richtwert/.test(est) ? 'richtwert' : 'geschaetzt'

/** Sperrschicht → Umgebung mit Kühlkörper in K/W: Gehäuse + 0,5 Kontakt + Kühlkörper; bei Bauteilen auf Kupfer läuft der Weg in die Platine parallel */
export function sinkRth(r: Pick<ReturnType<typeof resolvePart>, 'rthJA' | 'rthJC' | 'path' | 'sinkFits'>, sink: number): number {
  const ja = r.rthJA ?? 60, up = (r.rthJC ?? (r.sinkFits === 'to220' ? 3 : ja * 0.3)) + (r.path === 'air' ? 0.5 : 8) + sink
  return r.path === 'air' ? up : 1 / (0.85 / ja + 1 / up)
}

/** Netze, die niederohmig an einer Versorgung hängen: Knoten → Knoten davor. Dort fließt Versorgungsstrom, auch wenn die Rechnung mangels Angabe 0 A zeigt. */
function fedBy(nl: SimNetlist, at: (n: number) => number): Map<number, number> {
  const from = new Map<number, number>(), list = nl.elems.flatMap(e => e.t === 'REG' ? [e.out] : e.t === 'V' && e.a && !e.b && e.wave.kind === 'dc' && e.wave.v !== 0 && !e.meta?.aux ? [e.a] : []), seen = new Set(list)
  for (let i = 0; i < list.length; i++) for (const e of nl.elems) {
    if (e.t !== 'L' && e.t !== 'D' && e.t !== 'M' && e.t !== 'Q' && !(e.t === 'R' && e.r <= 10) && !(e.t === 'SW' && e.mode !== 'open')) continue
    const b = e.t === 'D' ? e.k : e.b, to = e.a === list[i] ? b : b === list[i] && e.t !== 'D' ? e.a : 0
    if (!to || seen.has(to) || Math.abs(at(to) - at(list[i])) > (e.t === 'D' ? 1.2 : 0.5) || Math.abs(at(to)) < 0.5) continue
    seen.add(to); from.set(to, list[i]); list.push(to)
  }
  return from
}

export function snapshot(board: Board, sim: BenchSim, lib: PartLibrary = {}, ambient = AMBIENT, trials: Trial[] = []): Snapshot {
  const other = (ref: string, what: 'rated' | 'umax' | 'sink') => trials.find((t): t is Extract<Trial, { kind: 'part' }> => t.kind === 'part' && t.ref === ref && t.what === what)
  const nl = sim.tr.netlist, val = (r: string) => sim.values[r] ?? ''
  if (!nl.elems.some(e => (e.t === 'V' || e.t === 'I') && !(e.wave.kind === 'dc' && e.wave.v === 0))) return { ...EMPTY, ambient, error: 'Es ist keine Einspeisung angeschlossen.' }
  let op: ReturnType<typeof operatingPoint>, l: ReturnType<typeof linearAt>
  try { op = operatingPoint(nl, sim.tr.open); l = linearAt(nl) } catch (e) { return { ...EMPTY, ambient, error: (e as Error).message } }
  const amps = nodeCurrents(nl, l.x, l.cur), at = (n: number) => n ? l.x[n - 1] : 0
  const nets = op.nets.map((n): NetRow => ({ ...n, ...(n.state !== 'schwebend' ? { amps: amps[nl.nodes.indexOf(n.net)] } : {}), ...(sim.missing[n.net] ? { missing: sim.missing[n.net] } : {}) }))
  const fed = fedBy(nl, at), root = (n: number) => { let r = n; while (fed.has(r)) r = fed.get(r)!; return r }
  for (const n of nets) { const i = nl.nodes.indexOf(n.net); if (fed.has(i)) n.fed = nl.nodes[root(i)] }
  // Fehlt ein Verbraucher, ist der Strom auf dem ganzen Weg von der Einspeisung bis dorthin zu klein
  const lack = new Map<number, Set<string>>()
  nl.nodes.forEach((n, i) => { if (i && sim.missing[n]) lack.set(i, new Set(sim.missing[n])) })
  for (let more = true, turn = 0; more && turn < 50; turn++) {
    more = false
    const pass = (from: number, to: number) => { const s = lack.get(to); if (!from || !s) return; const t = lack.get(from) ?? new Set<string>(), n = t.size; s.forEach(x => t.add(x)); if (t.size > n || !lack.has(from)) { lack.set(from, t); more = true } }
    fed.forEach((up, n) => pass(up, n)) // auch bei 0 A: Ohne den fehlenden Verbraucher fließt dort nichts
    nl.elems.forEach((e, k) => { if (e.t === 'REG') pass(e.in, e.out); else if (e.t !== 'V' && e.t !== 'I' && e.t !== 'OP' && e.t !== 'G' && Math.abs(l.cur[k]) > 1e-9) { const b = e.t === 'D' ? e.k : e.b; if (l.cur[k] > 0) pass(e.a, b); else pass(b, e.a) } })
  }
  for (const n of nets) { const s = lack.get(nl.nodes.indexOf(n.net)); if (s) n.atLeast = [...s] }
  /** Bausteine ohne Stromangabe, deren Strom durch dieses Bauteil fließt: sein Strom und sein Verlust sind zu klein gerechnet */
  const short = (e: SimElem, k: number): string[] | undefined => {
    const b = e.t === 'D' ? e.k : e.t === 'REG' ? e.out : 'b' in e ? e.b : 0, i = l.cur[k]
    const s = e.t === 'REG' || e.t === 'D' ? lack.get(b) : e.t === 'L' || e.t === 'SW' || e.t === 'M' || e.t === 'Q' || (e.t === 'R' && e.r <= 10) ? i > 1e-9 ? lack.get(b) : i < -1e-9 ? lack.get(e.a) : fed.get(b) === e.a ? lack.get(b) : fed.get(e.a) === b ? lack.get(e.a) : undefined : undefined
    return s && [...s]
  }, lackOf = new Map<string, string[]>()
  nl.elems.forEach((e, k) => { const s = e.meta?.aux ? undefined : short(e, k); if (s) lackOf.set(e.ref, [...new Set([...(lackOf.get(e.ref) ?? []), ...s])]) })
  const lackText = (s: string[]) => `Mindestwert, der Strom von ${s.join(', ')} fehlt`
  const rails: RailRow[] = []
  nl.elems.forEach((e, k) => {
    if (e.meta?.aux && e.t !== 'V') return
    if (e.t === 'V' && e.a && e.wave.kind === 'dc') {
      const net = nl.nodes[e.a], volts = at(e.a) - at(e.b), miss = lack.has(e.a) ? [...lack.get(e.a)!] : undefined, low = Math.abs(volts) < 0.9 * Math.abs(e.wave.v)
      rails.push({ net, from: 'Einspeisung', set: e.wave.v, volts, amps: -l.cur[k], ...(miss ? { missing: miss } : {}), state: low ? 'error' : miss ? 'unknown' : 'ok',
        why: low ? 'Die Einspeisung bricht ein: Kurzschluss, falsche Polung oder zu hoher Strom.' : miss ? `Mindestwert: Der Strom von ${miss.join(', ')} ist nicht angegeben und fehlt hier.` : 'Die Einspeisung hält ihre Spannung.' })
    } else if (e.t === 'REG') {
      const net = nl.nodes[e.out], vin = at(e.in) - at(e.gnd), volts = at(e.out) - at(e.gnd), i = l.cur[k], miss = lack.has(e.out) ? [...lack.get(e.out)!] : undefined, est = e.meta?.est ?? {}
      const head = e.kind === 'ldo' ? vin - e.vset : undefined, need = e.kind === 'ldo' ? needOf(e, i) : undefined, dev = Math.abs(volts - e.vset) / Math.max(Math.abs(e.vset), 1e-6), lim = e.ilim
      // 0 V an einem Netz, das nicht festliegt: Es fehlt eine Angabe, kein Fehler der Schaltung
      const unfed = Math.abs(vin) < 0.5 && !!e.in && nets.find(n => n.net === nl.nodes[e.in])?.state !== 'bestimmt'
      const cause = i !== 0 || Math.abs(volts) > 0.05 * Math.abs(e.vset) ? lim !== undefined && i > 0.98 * lim ? `Der Regler begrenzt bei ${ampText(lim)}.` : head !== undefined && need !== undefined && head < need ? `Am Eingang stehen nur ${de(vin)} V, gebraucht werden mindestens ${de(e.vset + need)} V.` : 'Die Last ist für den Eingang zu groß.'
        : unfed ? `Am Eingang (${shortNet(nl.nodes[e.in])}) liegt in dieser Rechnung keine Spannung, das Netz ist nicht festgelegt: Eine Einspeisung ist nicht eingetragen, oder ein Schalter davor ist offen.` : vin < 0.5 ? 'Am Eingang des Reglers liegt keine Spannung.' : `Der Regler schaltet nicht ein (Eingang ${de(vin)} V).`
      const near = lim !== undefined && i > 0.8 * lim, tight = head !== undefined && need !== undefined && head < need + 0.2
      const state: RowState = unfed ? 'unknown' : dev > 0.05 ? 'error' : dev > 0.02 || near || tight ? 'warn' : miss || lim === undefined ? 'unknown' : 'ok'
      rails.push({ net, from: 'Regler', ref: e.ref, kind: e.kind, set: e.vset, volts, amps: i, ...(miss ? { missing: miss } : {}), ...(lim !== undefined ? { limit: lim, limitTrust: trustOf(est.Ilim ?? est.ilim) } : {}), vin, vinNet: nl.nodes[e.in], ...(head !== undefined ? { head, need } : {}), state,
        why: dev > 0.02 ? cause : near ? `Der Strom liegt bei ${Math.round(100 * i / lim!)} % der Strombegrenzung.` : tight ? `Über dem Regler stehen ${de(head!)} V, nötig sind ${de(need!)} V: kaum Reserve.` : miss ? `Ohne den Strom von ${miss.join(', ')} gerechnet: Die Spannung stimmt, die Belastung ist nicht bekannt.` : lim === undefined ? 'Die Spannung stimmt. Wie viel Strom der Regler liefern kann, ist nicht bekannt.' : 'Spannung und Strom liegen in den Grenzen.' })
    }
  })
  let power: ReturnType<typeof powerByPart> | undefined
  const notes = [...op.notes]
  try { power = powerByPart(nl, { open: sim.tr.open }); notes.push(...power.notes) } catch (e) { notes.push((e as Error).message) }
  const by = new Map<string, PartRow>()
  for (const c of op.currents) { if (/^(Quelle|Last|Masse) /.test(c.ref)) continue; const r = by.get(c.ref); if (!r) by.set(c.ref, { ref: c.ref, value: val(c.ref), amps: c.amps }); else if (Math.abs(c.amps) > Math.abs(r.amps ?? 0)) r.amps = c.amps }
  for (const p of power?.parts ?? []) by.set(p.ref, { ...(by.get(p.ref) ?? { ref: p.ref, value: val(p.ref) }), watts: p.watts, ...(p.doubt ? { doubt: p.doubt } : {}) })
  for (const [ref, s] of lackOf) { const q = by.get(ref); if (q) q.atLeast = s }
  const loose = new Map(nets.filter(n => n.state !== 'bestimmt').map(n => [n.net, n]))
  const stress: StressRow[] = [], noLimit: NonNullable<Snapshot['noLimit']> = [], fp = new Map(board.footprints.map(f => [f.ref, f])), heat: HeatRow[] = [], res = new Map<string, ReturnType<typeof resolvePart>>()
  const part = (ref: string) => { const f = fp.get(ref); if (!f) return undefined; let r = res.get(ref); if (!r) { r = resolvePart(f, classify(f), lib); res.set(ref, r) } return r }
  const ends = new Map<string, Set<number>>(); for (const e of nl.elems) if (e.t !== 'REG') for (const n of ['a' in e ? e.a : 0, 'b' in e ? e.b : 0, 'k' in e && e.t === 'D' ? e.k : 0, 'g' in e ? e.g : 0]) if (n) ends.set(e.ref, (ends.get(e.ref) ?? new Set()).add(n))
  const load = (e: SimElem, what: string, value: number, limit: number | undefined, unit: 'V' | 'A', from: string, nodes: number[], guide = '') => {
    if (stress.some(x => x.ref === e.ref && x.what === what)) return
    if (!limit || !(limit > 0)) { if (value > (unit === 'V' ? 1 : 1e-3) && !noLimit.some(x => x.ref === e.ref && x.what === what)) noLimit.push({ ref: e.ref, what, value, unit }); return }
    // auch das Gate und die Netze hinter inneren Knoten zählen: Ein Transistor am ungewissen Treiber führt nicht sicher „0 A“
    const bad = (e.t === 'REG' ? nodes : [...nodes, ...(ends.get(e.ref) ?? [])]).map(n => loose.get(nl.nodes[n])).find(Boolean), q = value / limit, less = unit === 'A' ? lackOf.get(e.ref) : undefined
    // über der Grenze bleibt über der Grenze, auch wenn der Wert unsicher ist; darunter sagt ein unsicherer Wert nichts
    stress.push({ ref: e.ref, what, value, limit, unit, from, ...(bad ? { doubt: `${bad.net} liegt nicht fest` } : guide ? { doubt: guide } : less && q <= 0.85 ? { doubt: lackText(less) } : {}), state: q > 1 ? 'error' : bad ? 'unknown' : q > 0.85 ? 'warn' : less ? 'unknown' : 'ok' })
  }
  nl.elems.forEach((e, k) => {
    if (e.meta?.aux) return
    const d = (r = part(e.ref)) => r, db = 'Bauteildatenbank', u = (a: number, b: number) => Math.abs(at(a) - at(b)), i = Math.abs(l.cur[k])
    const link = linkOf(fp.get(e.ref)?.props)
    if (e.t === 'R') { if (link) load(e, `Strom je ${link.what}`, i, link.amps, 'A', link.from, [e.a, e.b]) }
    else if (e.t === 'C') load(e, 'Spannung am Kondensator', u(e.a, e.b), other(e.ref, 'umax')?.to ?? d()?.ratedVoltage, 'V', other(e.ref, 'umax') ? 'ausprobierte Nennspannung' : 'Nennspannung', [e.a, e.b])
    else if (e.t === 'D') {
      load(e, 'Strom durch die Diode', at(e.a) >= at(e.k) ? i : 0, d()?.data?.ifMax, 'A', db, [e.a, e.k])
      // Z-Dioden arbeiten im Durchbruch, dort ist die Sperrspannung keine Grenze
      if (e.bv === undefined && at(e.k) - at(e.a) > 0.5) load(e, 'Sperrspannung', at(e.k) - at(e.a), d()?.data?.vrrm, 'V', db, [e.a, e.k])
    }
    else if (e.t === 'M') {
      const vgs = u(e.g, e.b), g = gateLimit(`${val(e.ref)} ${d()?.data?.mpn ?? ''}`)
      if (g || vgs <= VGS_GUIDE) load(e, 'Spannung Gate–Source', vgs, g?.v, 'V', g?.from ?? '', [e.g, e.b]); else load(e, 'Spannung Gate–Source', vgs, VGS_GUIDE, 'V', 'Richtwert: übliche MOSFETs vertragen ±20 V, manche nur 8 oder 12 V', [e.g, e.b], 'Der genaue Grenzwert steht im Datenblatt')
       load(e, 'Spannung Drain–Source', u(e.a, e.b), d()?.data?.vdsMax, 'V', db, [e.a, e.b]); load(e, 'Drainstrom', i, d()?.data?.idMax, 'A', db, [e.a, e.b]) }
    else if (e.t === 'Q') { load(e, 'Spannung Kollektor–Emitter', u(e.a, e.b), d()?.data?.vceMax, 'V', db, [e.a, e.b]); load(e, 'Kollektorstrom', i, d()?.data?.icMax, 'A', db, [e.a, e.b]) }
    else if (e.t === 'REG') load(e, 'Eingangsspannung', at(e.in) - at(e.gnd), d()?.data?.vinMax, 'V', db, [e.in])
  })
  for (const p of power?.parts ?? []) {
    if (!(p.watts > 1e-3)) continue
    const r = part(p.ref); if (!r || linkOf(fp.get(p.ref)?.props)) continue
    const less = lackOf.get(p.ref); if (less) p.doubt ??= lackText(less)
    const cold = r.cls === 'resistor' ? other(p.ref, 'rated')?.to ?? r.ratedPower : undefined, part70 = derate(ambient, r.tMax), rated = cold && Math.max(cold * part70, 1e-6), sink = other(p.ref, 'sink'), rth = sink && r.rthJA ? sinkRth(r, sink.to) : r.rthJA, base = { ref: p.ref, value: val(p.ref), watts: p.watts, tMax: r.tMax, tMaxFrom: r.data?.tjMax !== undefined ? 'Bauteildaten' : 'Richtwert der Bauform', ...(p.doubt ? { doubt: p.doubt } : {}), ...(less ? { atLeast: less } : {}) }
    if (rated) {
      const q = p.watts / rated, hot = part70 < 1 ? ` Bei ${de(ambient)} °C Umgebung bleiben von ${de(cold!)} W Nennbelastbarkeit noch ${de(cold! * part70)} W.` : ''
      heat.push({ ...base, rated, ...(part70 < 1 ? { derate: part70 } : {}), state: q > 1 ? 'error' : q > 0.6 ? 'warn' : p.doubt ? 'unknown' : 'ok', why: (q > 1 ? part70 ? `Überlastet: ${Math.round(q * 100)} % der ${hot ? 'verbleibenden Belastbarkeit' : 'Nennbelastbarkeit'}.` : 'Überlastet: Die Umgebung ist schon so heiß wie das Bauteil höchstens werden darf.' : p.doubt ?? `${Math.round(q * 100)} % der ${hot ? 'verbleibenden Belastbarkeit' : 'Nennbelastbarkeit'}${q > 0.6 ? ': wird heiß, größere Bauform wählen' : ''}.`) + (part70 ? hot : '') })
    } else if (rth && rth > 0) {
      const span = !sink && r.path === 'air' && r.rth.lo && r.rth.hi ? [r.rth.lo, r.rth.hi] : [0.75 * rth, 1.25 * rth], t = ambient + p.watts * rth, lo = ambient + p.watts * span[0], hi = ambient + p.watts * span[1]
      heat.push({ ...base, t, lo, hi, rth, basis: { method: sink ? `Überschlag mit Kühlkörper: Umgebung + Verlustleistung · ${de(rth)} K/W (Gehäuse, Kontakt und ${de(sink.to)} K/W Kühlkörper bei freier Luft, Kupfer parallel)` : `Überschlag: Umgebung + Verlustleistung · RθJA (${de(rth)} K/W auf der Norm-Testplatine)`, lo, hi, inputs: r.rth.inputs, limits: ['RθJA gilt für die Testplatine des Herstellers: Mit weniger Kupfer wird das Bauteil heißer, mit mehr Kupfer kühler. Nachbarbauteile sind nicht enthalten. Genau rechnet der Schritt „Strom & Wärme“.'] },
        state: lo > r.tMax ? 'error' : hi > r.tMax - 10 ? 'warn' : p.doubt ? 'unknown' : 'ok', why: hi > r.tMax - 10 ? `Bis ${Math.round(hi)} °C möglich, erlaubt sind ${r.tMax} °C.` : p.doubt ?? `${Math.round(r.tMax - hi)} K Abstand zur Grenze.` })
    } else heat.push({ ...base, state: 'unknown', why: 'Wärmewiderstand nicht bekannt: Temperatur nur mit der Wärmerechnung der Platine.' })
  }
  // Bei Bausteinen ohne Funktionsmodell ist nur der Strom bekannt: die ganze aufgenommene Leistung zählt als Wärme
  const lump = new Set(nl.elems.filter(e => e.t === 'G' && !e.meta?.aux).map(e => e.ref))
  for (const h of heat) if (lump.has(h.ref)) h.why += ' Angenommen: Alles, was er aufnimmt, wird in ihm zu Wärme.'
  heat.sort((a, b) => b.watts - a.watts)
  return { nets, rails, parts: [...by.values()], heat, stress, ...(noLimit.length ? { noLimit } : {}), delivered: power?.delivered, notes: [...new Set(notes)], basis: op.basis, ambient }
}

// ------------------------------------------------------------------ Wirkung einer Änderung
export interface Effect { what: string; unit: 'V' | 'A' | 'W' | '°C' | '%'; a: number; b: number; /** Rang: größer = wichtiger */ rank: number; ref?: string; net?: string }
/** Was sich zwischen zwei Zuständen geändert hat, wichtigste Folge zuerst */
export function effects(a: Snapshot, b: Snapshot, max = 40): Effect[] {
  const out: Effect[] = [], rel = (x: number, y: number) => Math.min(2, Math.abs(y - x) / Math.max(Math.abs(x), Math.abs(y), 1e-9))
  const rail = new Set([...a.rails, ...b.rails].map(r => r.net)), an = new Map(a.nets.map(n => [n.net, n]))
  for (const n of b.nets) { const o = an.get(n.net); if (!o || o.state === 'schwebend' || n.state === 'schwebend') continue; if (Math.abs(n.volts - o.volts) > Math.max(5e-3, 0.003 * Math.abs(o.volts))) out.push({ what: shortNet(n.net), unit: 'V', a: o.volts, b: n.volts, net: n.net, rank: rel(o.volts, n.volts) * (rail.has(n.net) ? 3 : 1) * (n.state === 'bestimmt' ? 1 : 0.3) }) }
  for (const r of b.rails) { const o = a.rails.find(q => q.net === r.net && q.ref === r.ref); if (o && Math.abs(r.amps - o.amps) > Math.max(1e-5, 0.01 * Math.abs(o.amps))) out.push({ what: r.from === 'Regler' ? `Strom aus ${r.ref}` : `Strom aus ${shortNet(r.net)}`, unit: 'A', a: o.amps, b: r.amps, net: r.net, ...(r.ref ? { ref: r.ref } : {}), rank: 1.6 * rel(o.amps, r.amps) }) }
  if (a.delivered !== undefined && b.delivered !== undefined && Math.abs(a.delivered - b.delivered) > Math.max(1e-4, 0.01 * a.delivered)) out.push({ what: 'Leistung gesamt', unit: 'W', a: a.delivered, b: b.delivered, rank: 1.5 * rel(a.delivered, b.delivered) })
  const ah = new Map(a.heat.map(h => [h.ref, h]))
  for (const h of b.heat) {
    const o = ah.get(h.ref)
    if (h.rated && o?.rated && h.rated !== o.rated) { out.push({ what: `${h.ref} Auslastung`, unit: '%', a: 100 * o.watts / o.rated, b: 100 * h.watts / h.rated, ref: h.ref, rank: 3 }); continue }
    if (h.t !== undefined && o?.t !== undefined) { if (Math.abs(h.t - o.t) > 0.5) out.push({ what: `${h.ref} (Überschlag)`, unit: '°C', a: o.t, b: h.t, ref: h.ref, rank: 0.8 + Math.min(1, Math.abs(h.t - o.t) / 40) }) }
    else if (Math.abs(h.watts - (o?.watts ?? 0)) > Math.max(5e-4, 0.02 * (o?.watts ?? 0))) out.push({ what: h.ref, unit: 'W', a: o?.watts ?? 0, b: h.watts, ref: h.ref, rank: 0.7 * rel(o?.watts ?? 0, h.watts) * Math.min(1, h.watts / 0.05) })
  }
  for (const x of b.stress) { const o = a.stress.find(q => q.ref === x.ref && q.what === x.what); if (o && o.limit !== x.limit) out.push({ what: `${x.ref} Auslastung`, unit: '%', a: 100 * o.value / o.limit, b: 100 * x.value / x.limit, ref: x.ref, rank: 3 }) }
  return out.sort((x, y) => y.rank - x.rank).slice(0, max)
}

// ------------------------------------------------------------------ Vorschlag für die Einspeisung
export interface SupplyIdea { net: string; volts: number; /** woher die Zahl kommt */ why: string; /** Stecker mit Kennung */ conn?: string; /** Versorgung, die daran hängt */ feeds: string[] }
const CONN = /^(J|P|CN|CON|X|K|KL|TB|USB|BT|BAT|JP|H|PJ|DC)\d/i, USUAL = [5, 9, 12, 24, 36, 48]
/**
 * Wo Strom in die Platine kommt, wenn kein Netzname es sagt: von den Reglereingängen rückwärts über Dioden, Spulen, Sicherungen und Transistoren
 * bis zu einem Stecker. Die Spannung ist eine Annahme mit Begründung – der Nutzer bestätigt oder ändert sie, bevor gerechnet wird.
 */
export function supplyIdeas(board: Board, tr: Translation): SupplyIdea[] {
  const nl = tr.netlist, regs = nl.elems.filter((e): e is Extract<SimElem, { t: 'REG' }> => e.t === 'REG'), outs = new Set(regs.map(r => r.out))
  const conns = new Map<string, string>()
  for (const f of board.footprints) if (CONN.test(f.ref) && f.pads.length > 1) for (const p of f.pads) { const n = board.nets[p.net]; if (n && !conns.has(n)) conns.set(n, f.ref) }
  const adj = new Map<number, number[]>(), link = (a: number, b: number) => { if (!a || !b) return; adj.set(a, [...(adj.get(a) ?? []), b]); adj.set(b, [...(adj.get(b) ?? []), a]) }
  for (const e of nl.elems) if (e.t === 'L' || (e.t === 'R' && e.r <= 1) || e.t === 'M' || e.t === 'SW' || e.t === 'Q') link(e.a, e.b); else if (e.t === 'D') link(e.a, e.k)
  const found = new Map<string, SupplyIdea>()
  const feeds = regs.filter(r => !outs.has(r.in)).sort((a, b) => b.vset - a.vset)
  for (const r of feeds) {
    const seen = new Set([r.in]), list = [r.in], hits: number[] = []
    for (let i = 0; i < list.length && list.length < 60; i++) { if (conns.has(nl.nodes[list[i]])) hits.push(list[i]); for (const n of adj.get(list[i]) ?? []) if (!seen.has(n) && !outs.has(n)) { seen.add(n); list.push(n) } }
    // der nächste Stecker; Eingangs- und Batterienamen gehen vor Last- und Solarausgängen
    const score = (n: number) => { const s = nl.nodes[n]; return (/VIN|INPUT|BAT|DC_?IN|EXT|SUPPLY|VBUS|USB|V\+/i.test(s) ? 0 : 4) + (/LOAD|OUT|SOLAR|PV/i.test(s) ? 6 : 0) + hits.indexOf(n) }
    const best = hits.sort((a, b) => score(a) - score(b))[0], net = nl.nodes[best ?? r.in], path = list.map(n => nl.nodes[n])
    const old = found.get(net)
    if (old) { old.feeds.push(nl.nodes[r.out]); continue }
    const own = railOf(net.replace(/^.*\//, '')) ?? num(net), via = path.filter(p => p !== net).map(p => railOf(p.replace(/^.*\//, ''))).find(v => v), low = r.vset + (r.dropout || 0) + (r.kind === 'boost' ? 0 : 0.5)
    let volts: number, why: string
    if (own) { volts = own; why = `steht im Netznamen ${net}` }
    else if (via) { volts = via; why = `das Netz ${path.find(p => railOf(p.replace(/^.*\//, '')) === via)} liegt am selben Eingang` }
    else if (/USB|VBUS/i.test(net)) { volts = 5; why = 'USB liefert 5 V' }
    else if (/BAT|AKKU|CELL|LIPO/i.test(net) && r.vset <= 3.4) { volts = 3.7; why = `${net} ist ein Batterieanschluss, 3,7 V hat eine Lithiumzelle im Mittel` }
    else { volts = USUAL.find(v => v >= Math.max(low, r.uvlo ?? 0)) ?? Math.ceil(low); why = `kleinste übliche Spannung, mit der ${r.ref} seine ${de(r.vset)} V erzeugen kann` }
    found.set(net, { net, volts, why, ...(best !== undefined ? { conn: conns.get(net) } : {}), feeds: [nl.nodes[r.out]] })
  }
  if (!found.size) for (const [net, ref] of conns) { const v = railOf(net.replace(/^.*\//, '')) ?? num(net); if (v && v > 1 && nl.nodes.includes(net)) found.set(net, { net, volts: v, why: `steht im Netznamen ${net}`, conn: ref, feeds: [] }) }
  return [...found.values()]
}
/** Weitere Stecker, über die Versorgung kommen könnte (zweipolig mit Masse oder nach Versorgung benannt), ohne Vorschlag für die Spannung */
export function otherInputs(board: Board, tr: Translation, s: Snapshot): { net: string; conn: string }[] {
  const out: { net: string; conn: string }[] = [], fed = new Set(tr.sources.map(x => x.net)), dead = new Set(s.nets.filter(n => n.state === 'schwebend' || Math.abs(n.volts) < 1e-3).map(n => n.net))
  const rank = (n: string) => { const k = n.slice(n.lastIndexOf('/') + 1); return !/[-−]$|^GND/.test(k) && /(^|[^A-Z])(HT|HV|VIN|VCC|VDD|BAT|PWR|POWER|SOLAR|SUPPLY|DC|VBUS|V\+)([^A-Z]|$)/i.test(k) }
  for (const f of board.footprints) if (CONN.test(f.ref)) for (const p of f.pads) { const net = board.nets[p.net]; if (net && dead.has(net) && !fed.has(net) && rank(net) && !out.some(o => o.net === net)) out.push({ net, conn: f.ref }) }
  return out
}
/** „12Vext“, „VIN_24V“: Spannung mitten im Namen, wenn die übliche Schreibweise der Versorgungsnetze nicht passt */
function num(net: string): number | undefined { const m = /(?:^|[^A-Za-z0-9.,])(\d{1,2}(?:[.,]\d)?)V(?:in|ext|dc|supply|_|$)/i.exec(net); const v = m ? parseFloat(m[1].replace(',', '.')) : NaN; return v > 1 ? v : undefined }

// ------------------------------------------------------------------ Alles in einem Lauf (Hintergrund-Rechnung der Oberfläche)
export interface BenchRequest { board: Board; state: BenchState; trials: Trial[]; load: LoadCase; closed?: string[]; pots?: Record<string, number>; lib?: PartLibrary; ambient?: number }
export interface TrialResult { id: string; effects: Effect[]; /** die Änderung lässt sich so nicht rechnen */ err?: string }
export interface BenchResult {
  base: Snapshot; now: Snapshot
  /** Wirkung jeder Änderung für sich gegen den Ausgangszustand, all = alle zusammen */
  tried: TrialResult[]; all: Effect[]
  netlist: SimNetlist; info: ReturnType<typeof describe>; parts: Translation['parts']; open: Record<string, string[]>
  values: Record<string, string>; noMax: string[]; missing: Record<string, string[]>
  ideas: SupplyIdea[]; others: { net: string; conn: string }[]
  consumers: Consumer[]; sources: Translation['sources']; warnings: string[]
  /** Potentiometer und Schalter der Schaltung; twoWay: davon Umschalter mit zwei Stellungen statt offen/geschlossen */
  pots: string[]; switches: string[]; twoWay: string[]
  ms: number
}
/** Ohne 3D-Daten, Datenblätter und Gehäuse, aber mit Kupfer */
export function lightBoard(b: Board): Board {
  const { models3d: _m, stepData: _s, logos: _l, datasheets: _d, case: _c, thermalMeasure: _t, sketches: _k, ...rest } = b
  return rest
}
/** Nur was die Schaltungsrechnung braucht – ohne Kupfer, Grafik und 3D-Daten geht die Platine schnell an den Hintergrund-Prozess */
export function slimBoard(b: Board): Board {
  return { ...lightBoard(b), graphics: [], texts: [], tracks: [], vias: [], zones: [], pours: undefined, pourCutouts: undefined }
}
/** Zustand mit einer Auswahl von Änderungen gerechnet */
export function benchAt(q: BenchRequest, list: Trial[]) {
  let b = q.board, s = sanitizeBench(q.state) ?? {}, err: string | undefined
  for (const t of list) { if (t.kind === 'value') { const r = withPartValue(b, t.ref, t.to); b = r.board; err ??= r.why } else s = withTrial(s, t) }
  const sim = buildBench(b, s, { closed: q.closed, pots: q.pots, load: q.load })
  const snap = snapshot(b, sim, q.lib, s.ambient ?? q.ambient ?? AMBIENT, list), given = Object.entries(s.sources ?? {}).filter(([, v]) => v).map(([n]) => shortNet(n))
  // eingetragen, aber ohne Wirkung: Das ist etwas anderes als „nicht angeschlossen“
  if (given.length && !sim.tr.netlist.elems.some(e => e.t === 'V' && !e.meta?.aux)) snap.error = `Die Einspeisung an ${given.join(', ')} ist eingetragen, dort hängt aber kein Bauteil, das sich rechnen lässt (kein Modell).`
  return { s, sim, err, snap }
}
export function runBench(q: BenchRequest): BenchResult {
  const t0 = Date.now(), state = sanitizeBench(q.state) ?? {}, amb0 = state.ambient ?? q.ambient ?? AMBIENT, make = (list: Trial[]) => benchAt(q, list)
  const base = make([]), key = (nl: SimNetlist, ref: string) => nl.elems.filter(e => e.ref === ref && !e.meta?.aux).map(valueOf).join()
  const problem = (t: Trial, m: ReturnType<typeof make>): string | undefined => {
    if (m.err) return m.err
    if (t.kind !== 'value') return m.snap.error
    const p = m.sim.tr.parts.find(x => x.ref === t.ref)
    if (!p || p.status === 'nicht simuliert') return `${t.ref} wird damit nicht mehr gerechnet${p ? `: ${p.model.replace(/[.!]?$/, '.')}` : '.'}`
    if (t.to !== t.from && key(m.sim.tr.netlist, t.ref) === key(base.sim.tr.netlist, t.ref) && m.sim.values[t.ref] === t.to && JSON.stringify(m.sim.tr.netlist.elems.filter(e => e.ref === t.ref)) === JSON.stringify(base.sim.tr.netlist.elems.filter(e => e.ref === t.ref))) return `„${t.to}“ ändert nichts an der Rechnung: gleicher Wert, oder die Angabe ist nicht lesbar.`
    return m.snap.error
  }
  const each = q.trials.map((t): TrialResult => { const m = make([t]), err = problem(t, m); return { id: t.id, effects: err ? [] : effects(base.snap, m.snap, 12), ...(err ? { err } : {}) } })
  const good = q.trials.filter((_, i) => !each[i].err), now = good.length ? make(good) : base, tr = now.sim.tr
  // Ist die Umgebung geändert, gilt sie für alle Temperaturen; ohne Angabe bleibt der Wert der Oberfläche
  if (!good.length) now.snap.ambient = amb0
  return {
    base: base.snap, now: now.snap, tried: each, all: good.length ? effects(base.snap, now.snap, 12) : [], netlist: tr.netlist, info: describe(tr), parts: tr.parts, open: tr.open ?? {}, values: now.sim.values,
    noMax: now.sim.noMax, missing: now.sim.missing, consumers: consumersOf(now.sim, now.s, [...now.snap.rails, ...now.snap.nets.filter(n => n.fed)]), sources: tr.sources, warnings: tr.warnings, ideas: tr.sources.some(s => Number.isFinite(s.v)) ? [] : supplyIdeas(q.board, tr), others: otherInputs(q.board, tr, now.snap),
    pots: tr.parts.filter(p => /Potentiometer/i.test(p.model)).map(p => p.ref), switches: tr.parts.filter(p => /^(Schalter\/|Umschalter |Brücke \()/.test(p.model)).map(p => p.ref), twoWay: tr.parts.filter(p => /^Umschalter /.test(p.model)).map(p => p.ref), ms: Date.now() - t0
  }
}
