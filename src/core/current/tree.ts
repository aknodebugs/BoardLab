// Leistungsbaum: Aus dem, was an den Steckern anliegt (plugs.ts), folgt der Strom jeder Schiene: Quelle → Wandler mit Wirkungsgrad → Schienen →
// Verbraucher. Gerechnet wird von der Last zur Quelle; fehlt eine Last und nennt die Quelle ihren Höchststrom, auch andersherum.
//
// Regeln: Jede Zahl trägt Erwartungswert, Bereich und Herkunft. Wirkungsgrade sind Datenblattwerte oder Richtwerte der Bauart und stehen so da.
// Ein Strom gilt nur als vollständig (complete), wenn jeder Verbraucher der Schiene bekannt oder nach oben begrenzt ist. Hängt an einer Klemme
// etwas Unbekanntes, ist er „mindestens" so groß und schließt keine Frage. Eine nicht erkannte Stufe wird nie geraten: Dafür gibt es eine Frage.
//
// Formeln (nachgerechnet in tests/leistungsbaum.ts):
//   Endstufe Ton      Û = m · U · (1 − Einbruch), P = Û²/(2·R), Ieff = Û/(√2·R), I(Schiene) = P/(η·U); der Strom pulsiert mit doppelter Tonfrequenz,
//                     Effektivwert = √1,5 · Mittelwert
//   Drehstrom         P = √(3/2) · U · I(Phase, eff) bei voller Aussteuerung und cos φ = 1 (Raumzeigermodulation, Uphase = U/√6)
//   Gegentakt         U2 = U1 · N2/N1 · η, Primärhälfte Ieff = I/√2
//   Schaltwandler     I1 = U2 · I2 / (η · U1);  Linearregler I1 = I2 + Iq;  Ladungspumpe I1 = Vielfaches · I2
import type { Board, Footprint } from '../model'
import { ohmOf } from '../parts/resolve'
import { catalogLimits, catalogNote } from '../parts/catalog'
import { icDraw } from '../parts/icDraw'
import { diodeNetsOf } from './treeParts'
import { isEsdArray } from '../circuit/kinds'
import { isFet, prefix } from '../review/derating'
import { netVoltages } from '../review/voltages'
import { dcdcOf, etaAt, iqOf } from '../thermal/losses'
import { roughModel } from '../thermal/rough'
import type { Trust } from '../calc/basis'
import { hasLoad, linksOf, plugRows, type PlugInput, type PlugRow } from './plugs'
import { stagesOf, type Reg, type Span3, type Stages, type Trafo } from './stages'

export type NodeKind = 'quelle' | 'schiene' | 'stufe' | 'last' | 'verbraucher' | 'rest'
export interface TreeNode {
  kind: NodeKind; title: string; refs: string[]
  /** Netz, aus dem dieser Knoten seinen Strom zieht */ net?: number
  volts?: number
  /** Strom aus dem Netz darüber (A): erwartet, kleinster, größter; eff = Effektivwert, wenn der Strom pulsiert */
  amps: number; lo: number; hi: number; eff?: number
  /** aufgenommene Leistung und Verlust darin (W) */ watts: number; loss?: number
  /** Wirkungsgrad mit Bereich */ eta?: Span3
  /** woher die Zahl kommt */ from: string; trust: Trust
  /** Der Strom ist nur eine Untergrenze */ least?: boolean
  children: TreeNode[]
}
export interface Term { ref: string; amps: number }
export interface NetFlow {
  net: number
  /** Mittelwert, Bereich, Effektivwert (A) */ amps: number; lo: number; hi: number; eff: number
  /** nicht bezifferter, aber begrenzter Anteil (A), in hi enthalten */ more?: number
  /** alle Verbraucher bekannt oder nach oben begrenzt */ complete: boolean
  why: string[]
  /** wo der Strom ins Netz kommt und wo er es verlässt (Effektivwerte) */ ins: Term[]; outs: Term[]
  /** Schiene hinter einem Gleichrichter: Für dessen Dioden zählt der Mittelwert */ rectified?: boolean
}
export interface TreeQuestion { /** Schlüssel in Board.plugs; „#T1" = Leistung hinter einer nicht erkannten Stufe */ key: string; text: string; units: ('volts' | 'ohm' | 'watts' | 'amps')[]; why: string }
export interface PowerTree {
  rows: PlugRow[]; sources: TreeNode[]; flows: Map<number, NetFlow>
  /** Spannungen, die der Baum über die Schaltung hinaus kennt (Übertragerschienen) */ volts: Map<number, number>
  /** Netze an Netzspannung: Wechselspannung, für Rechnungen mit Gleichspannung unbrauchbar */ ac: Set<number>
  questions: TreeQuestion[]
  /** Hinweise: Bilanz, Überlast, nicht gespeiste Schienen */ notes: string[]
  /** Klemmen ohne Angabe */ unset: PlugRow[]
  /** Energiebilanz der ersten Quelle (W) */ balance?: { input: number; output: number; loss: number }
  /** Einschaltanteil je Transistor einer Brücke, für die Verlustrechnung */ duty: Record<string, number>
  /** Verlust je Stufe laut Wirkungsgrad (W) mit den Teilen darin */ stages: { title: string; refs: string[]; loss: Span3 }[]
  /** Es gibt etwas zu rechnen */
  ready: boolean
}

/** Grund an Massenetzen */
export const RETURN = 'Rückstrom der gerechneten Verbraucher'
type Mode = 0 | 1 | 2 // erwartet, kleinster, größter Strom
const ETA: Record<string, Span3> = { abwärts: [0.88, 0.95, 0.75], aufwärts: [0.86, 0.94, 0.72], aufab: [0.86, 0.94, 0.72], getrennt: [0.78, 0.88, 0.6], netzteil: [0.78, 0.88, 0.65], gegentakt: [0.94, 0.97, 0.88], sperr: [0.82, 0.9, 0.7], brücke: [0.92, 0.96, 0.85], ton: [0.94, 0.97, 0.88], tonIc: [0.92, 0.95, 0.82], tonAb: [0.6, 0.72, 0.4], motor: [0.96, 0.99, 0.88], dreh: [0.98, 0.99, 0.93], buck: [0.9, 0.95, 0.8] }
/** Höchste Aussteuerung einer Brücke mit Verlusten in Schaltern und Drosseln */
const M: Span3 = [0.92, 0.8, 1]
const LINEAR_AMP = /TDA(72|20)\d|LM[34]88\d|LM1875|LM675|LM386|OPA54/
const de = (v: number, d = 3) => String(+v.toPrecision(d)).replace('.', ',')
const pct = (e: Span3) => `${de(100 * e[0], 2)} % (${de(100 * e[2], 2)} bis ${de(100 * e[1], 2)} %)`
export const ampSay = (a: number) => a < 0.0005 ? `${de(a * 1e6, 2)} µA` : a < 0.9995 ? `${de(a * 1000)} mA` : `${de(a)} A`
export const wattSay = (w: number) => w < 0.9995 ? `${de(w * 1000)} mW` : `${de(w)} W`
const clean = (n: string) => n.replace(/^\//, '')
const NAME: Record<Reg['kind'], string> = { linear: 'Linearregler', abwärts: 'Abwärtswandler', aufwärts: 'Aufwärtswandler', aufab: 'Auf-/Abwärtswandler', ladungspumpe: 'Ladungspumpe', netzteil: 'Netzteil', getrennt: 'Wandler, getrennt' }

/** Ergebnis eines Zweigs: Mittelwert, Wechselanteil (quadriert), nicht bezifferter Eigenbedarf (nach oben begrenzt), Gründe für „mindestens" */
interface Draw { i: number; ac2: number; unk: number; open: string[]; nodes: TreeNode[]; useful: number; lost: number; /** Scheinleistung über der Wirkleistung (VA), nur an Netzspannung */ va: number }
const none = (): Draw => ({ i: 0, ac2: 0, unk: 0, open: [], nodes: [], useful: 0, lost: 0, va: 0 })

const memo = new WeakMap<object, { nets: string[]; plugs: unknown; cases: unknown; volts: unknown; cat: number; tree: PowerTree }>()
/** Leistungsbaum der Platine; gleiche Schaltung und gleiche Angaben kommen aus dem Speicher (Verlegen ändert nichts) */
export function powerTree(board: Board): PowerTree {
  const had = memo.get(board.footprints), cat = board.footprints.reduce((k, f) => k + (catalogNote(f) ? 1 : 0), 0)
  if (had && had.nets === board.nets && had.plugs === board.plugs && had.cases === board.loadCases && had.volts === board.netVolts && had.cat === cat) return had.tree
  const tree = build(board); memo.set(board.footprints, { nets: board.nets, plugs: board.plugs, cases: board.loadCases, volts: board.netVolts, cat, tree }); return tree
}

function build(raw: Board): PowerTree {
  // Betriebsfall: Last in Prozent der Angaben
  const load = (raw.loadCases?.find(c => c.on)?.load ?? 100) / 100, board: Board = load === 1 || !raw.plugs ? raw : { ...raw, plugs: Object.fromEntries(Object.entries(raw.plugs).map(([k, q]) => [k, q.role === 'quelle' ? q : { ...q, ...(q.amps !== undefined ? { amps: q.amps * load } : {}), ...(q.watts !== undefined ? { watts: q.watts * load } : {}), ...(q.ohm !== undefined ? load ? { ohm: q.ohm / load } : { ohm: undefined, amps: 0 } : {}) }])) }
  let s = stagesOf(board)
  const rows = plugRows(board, s), name = (n: number) => clean(board.nets[n] ?? '') || `Netz ${n}`
  const sources = rows.filter(r => r.role === 'quelle'), known = sources.filter(r => r.volts), volts = new Map<number, number>(), questions: TreeQuestion[] = [], notes: string[] = []
  // ---------- Schienen hinter Übertragern: Übersetzung mal Eingangsspannung, dann die Spannungen dahinter neu verfolgen
  const nominal = (n: number) => volts.get(n) ?? s.c.volts.get(n)?.nom
  const feed = (from: number, v: number, l = linksOf(s)) => { const todo: [number, number][] = [[from, v]], seen = new Set([from]); for (const [n, u] of todo) { if (nominal(n) === undefined) volts.set(n, u); for (const x of l(n)) if (!seen.has(x.to) && x.kind !== 'intern') { seen.add(x.to); todo.push([x.to, (nominal(n) ?? u) - Math.sign(u) * Math.min(x.drop, Math.abs(u) / 2)]) } } }
  for (const r of known) feed(r.nets[0], r.volts!.nom)
  const ac = new Set<number>(); for (const r of known) if (r.kind === 'netz') { const l = linksOf(s), todo = [...r.nets]; for (const n of todo) if (!ac.has(n)) { ac.add(n); todo.push(...l(n).map(x => x.to)) } }
  let extra = false
  for (const t of s.trafos) {
    const vi = nominal(t.inp); if (vi === undefined) continue
    const e = ETA[t.kind][0], main = t.kind === 'gegentakt' && t.ratio ? t.ratio * vi * e : undefined
    for (const r of t.rails) {
      const own = s.c.volts.get(r.net); if (own && own.v !== 0 && !own.sources.every(q => q.kind === 'weiter' || q.kind === 'diode')) continue
      const v = r.aux ? t.aux && t.kind === 'gegentakt' ? t.aux * vi - 1.5 : undefined : main; if (v === undefined) continue
      // Die Hilfswicklung steht auf der negativen Schiene, wenn ihre Rückleitung dort hängt
      const base = r.aux ? t.rails.find(x => x.sign < 0 && x !== r && x.diodes.some(d => r.ends.some(k => s.c.nets(d).includes(k)))) : undefined
      volts.set(r.net, r.sign * v - (base && main ? main : 0)); extra = true
    }
  }
  if (extra) {
    const more = Object.fromEntries([...volts].filter(([n]) => s.trafos.some(t => t.rails.some(r => r.net === n))).map(([n, v]) => [board.nets[n], { min: v, nom: v, max: v, source: 'plan' as const }]))
    const v2 = netVoltages({ ...board, netVolts: { ...more, ...board.netVolts } }); s = stagesOf(board, v2)
    for (const t of s.trafos) for (const r of t.rails) { const v = nominal(r.net); if (v !== undefined) feed(r.net, v) }
  }
  const { c, at, role } = s, links = linksOf(s), vOf = (n: number) => c.gnd(n) ? 0 : nominal(n)

  // ---------- Eigenverbrauch der Bausteine: dieselben Richtwerte wie in der Wärmerechnung
  const rough = roughModel({ board: c.board, vOf, iOf: () => undefined, on: at, roles: c.roles, diode: f => diodeNetsOf(c.board, f), cls: f => c.data(f)?.cls ?? (isFet(c, f) ? 'mosfet' : c.pk(f).kind === 'module' ? 'module' : c.isIC(f) ? 'ic' : /^R/.test(prefix(f)) ? 'resistor' : /^D/.test(prefix(f)) ? 'diode' : undefined), info: f => { const n = catalogNote(f), k = catalogLimits(f), d = c.data(f); return { qg: k?.qg, vf: d?.vf, pTyp: d?.pTyp, text: s.text(f), category: n?.category } } })
  const chipMemo = new Map<Footprint, { typ: number; hi: number; from: string; trust: Trust; /** Ausgänge, deren Last nicht bekannt ist: zusätzlich höchstens (A) */ more: number } | undefined>()
  const DRIVE = /^(HO|LO|HOUT|LOUT|OUT[AB12]?|OUTPUT[AB]|G[HL][A-C]?|[HLU]GATE|DRV[HL]|[TB]G)\d?$/
  /** Stromaufnahme eines Bausteins an seiner Versorgung u: Eigenbedarf, dazu die Gate-Ladung der Transistoren, die er treibt (Qg · f, 60 nC und 100 kHz, wo nichts bekannt ist) */
  const chip = (f: Footprint, u: number) => {
    if (!chipMemo.has(f)) {
      const text = s.text(f), n = catalogNote(f), d = icDraw(text, n?.category), pin = d?.sure ? undefined : dcdcOf(text), data = c.data(f)?.pTyp, fets = [...new Set(c.nets(f).filter(x => role(f, x).some(r => DRIVE.test(r))).flatMap(x => rough.gates(x)))]
      const qf = (hi: boolean) => fets.reduce((k, q) => k + (catalogLimits(q)?.qg ?? 60) * 1e-9 * (hi ? catalogLimits(q)?.qg ? 1.25 : 2 : 1) * (rough.clocked.get(q)?.hz ?? (hi ? 2e5 : 1e5)), 0)
      const open = c.isIC(f) && rough.openOut(f) !== undefined ? Math.min(d?.out ?? 0.2, 0.2, 1 / Math.max(1, u)) : 0
      chipMemo.set(f, d && !pin ? { typ: d.typ / 1000 + qf(false), hi: d.max / 1000 + qf(true), from: `${d.what}${fets.length ? `, dazu die Gate-Ladung von ${fets.length} Transistor${fets.length > 1 ? 'en' : ''}` : ''}`, trust: 'richtwert', more: open + (d.sure ? 0 : d.max / 1000) } : data && u > 0.5 ? { typ: data / u, hi: 2 * data / u, from: 'typische Leistung aus der Bauteildatenbank', trust: 'richtwert', more: open } : undefined)
    }
    return chipMemo.get(f)
  }
  const supplies = new Map<Footprint, number | undefined>()
  /** Netz, an dem ein Baustein seinen Eigenbedarf zieht: das mit den meisten Versorgungsanschlüssen, sonst das höchste */
  const home = (f: Footprint) => { if (!supplies.has(f)) supplies.set(f, c.nets(f).filter(n => !c.gnd(n) && (vOf(n) ?? 0) >= 0 && role(f, n).some(s.supply)).sort((a, b) => role(f, b).filter(s.supply).length - role(f, a).filter(s.supply).length || (vOf(b) ?? 0) - (vOf(a) ?? 0))[0]); return supplies.get(f) }
  const stageParts = new Set<Footprint>([...s.regs, ...s.ics, ...s.chargers, ...s.opaque, ...s.trafos].map(x => x.f))

  // ---------- eine Rechnung in einer Annahme: erwartet, kleinster oder größter Strom
  const loads = new Map<number, PlugRow>(); for (const r of rows) if (r.role === 'last') for (const n of r.nets) loads.set(n, r)
  const srcNets = new Set(sources.flatMap(r => r.nets)), stageLoss = new Map<string, { title: string; refs: string[]; l: number[] }>(), duty: Record<string, number> = {}
  let trial: { row: PlugRow; amps: number } | undefined
  const input = (r: PlugRow): PlugInput => trial?.row === r ? { amps: trial.amps } : r.input
  const what = (r: PlugRow) => `${r.refs.join(', ')} ${r.title}`

  function solve(src: PlugRow, mode: Mode, v0: number): { d: Draw; flows: Map<number, NetFlow> } {
    const V = new Map<number, number>(), sag = new Map<number, number>(), flows = new Map<number, NetFlow>(), seen = new Set<number>(), done = new Set<unknown>()
    const u = (n: number, d = 0) => c.gnd(n) ? 0 : V.get(n) ?? vOf(n) ?? d, pick = (x: Span3) => x[mode]
    const flow = (n: number) => { let f = flows.get(n); if (!f) flows.set(n, f = { net: n, amps: 0, lo: 0, hi: 0, eff: 0, complete: true, why: [], ins: [], outs: [] }); return f }
    const put = (list: Term[], refs: string[], amps: number) => { if (amps > 0) for (const r of new Set(refs)) list.push({ ref: r, amps: amps / new Set(refs).size }) }
    const out = (n: number, refs: string[], amps: number) => put(flow(n).outs, refs, amps), into = (n: number, refs: string[], amps: number) => put(flow(n).ins, refs, amps)
    /** Strom in einem Netz, das keine Schiene ist (Schaltknoten, Wicklung, Lastleitung) */
    const single = (n: number, eff: number, ins: string[], outs: string[], open: string[] = [], mean = eff) => { const f = flow(n); f.amps += mean; f.eff += eff; f.why.push(...open); if (open.length) f.complete = false; into(n, ins, eff); out(n, outs, eff) }
    /** Rückstrom nach Masse, dort sammelt ihn ground() ein */
    const back: { net: number; refs: string[]; amps: number }[] = [], ret = (n: number | undefined, refs: string[], amps: number) => { if (n !== undefined && amps > 0) back.push({ net: n, refs, amps }) }
    const plugsAt = (l: number[]) => [...new Set(l.flatMap(n => s.plugs(n).map(f => f.ref)))]
    const node = (kind: NodeKind, title: string, refs: string[], net: number, i: number, watts: number, from: string, trust: Trust, x: Partial<TreeNode> = {}): TreeNode => ({ kind, title, refs, net, volts: u(net), amps: i, lo: i, hi: i, watts, from, trust, children: [], ...x })
    const add = (d: Draw, i: number, n: TreeNode | undefined, useful: number, lost = 0, ac2 = 0) => { d.i += i; d.ac2 += ac2; d.useful += useful; d.lost += lost; if (n) d.nodes.push(n) }
    const loss = (key: string, title: string, refs: string[], w: number) => { const l = stageLoss.get(key) ?? { title, refs, l: [] }; l.l.push(w); stageLoss.set(key, l) }
    /** Ausgang einer Stufe auf ihren Eingang umrechnen; ist der größte Ausgangsstrom bekannt, begrenzt er auch das Unbekannte dahinter */
    const convert = (d: Draw, o: Draw, k: number, max: number | undefined): number => {
      const cap = (x: number) => max !== undefined ? Math.min(x, max) : x, i = cap(o.i), cut = o.i ? i / o.i : 1; d.useful += o.useful * cut; d.lost += o.lost * cut
      if (o.open.length && max !== undefined) d.unk += Math.max(0, max - i) * k; else { d.open.push(...o.open); d.unk += Math.min(o.unk, max !== undefined ? Math.max(0, max - i) : Infinity) * k }
      return i
    }

    /** Alles, was aus dieser Schiene Strom zieht. via = Teile, durch die der Strom hereinkommt */
    const rail = (n: number, v: number, via: string[], soft = 0, ref?: number): Draw => {
      if (seen.has(n)) return none()
      seen.add(n); if (!V.has(n)) V.set(n, ref !== undefined && vOf(n) !== undefined ? u(ref) + vOf(n)! - vOf(ref)! : vOf(n) ?? v); sag.set(n, soft)
      const d = none(), U = Math.abs(u(n) - (ref !== undefined ? u(ref) : 0)), small: TreeNode[] = []
      const take = (i: number, refs: string[], ac = 0) => out(n, refs, Math.sqrt(i * i + ac))
      // Endstufen aus Einzeltransistoren: beide Schienen einer Brücke führen denselben Strom
      for (const b of s.bridges) if (b.top === n || !s.low(b.bot) && b.bot === n) {
        const upper = b.top === n, span = Math.abs(u(b.top) - (s.low(b.bot) ? 0 : u(b.bot))), row = loads.get(b.legs[0].out), g = row && { row, ...stageLoad(row, b.kind === 'halb' && !s.low(b.bot) ? 'einzel' : b.kind === 'halb' ? 'gleich' : row.kind === 'ton' ? 'ton' : b.kind === 'dreh' ? 'dreh' : 'motor', span * (1 - (mode === 1 ? 0 : sag.get(b.top) ?? 0) * (mode === 2 ? 0.5 : 1)), span, row.kind === 'ton' ? ETA.ton : b.kind === 'dreh' ? ETA.dreh : ETA.motor) }
        const refs = b.legs.flatMap(l => (upper ? l.ups : l.los).map(f => f.ref)); if (!g) continue
        if (!g.ok) { if (g.why) d.open.push(g.why); d.nodes.push(node(upper ? 'stufe' : 'rest', upper ? stageName(b.kind, row!) : `Gegenseite: ${stageName(b.kind, row!)}`, refs, n, 0, 0, g.why ?? 'nichts angeschlossen', g.why ? 'fehlt' : 'eingabe', g.why ? { least: true } : {})); continue }
        const i = g.top, w = i * U, ac = g.pulse ? 0.5 * i * i : 0
        const part = upper ? g.p * (s.low(b.bot) ? 1 : U / span) : g.p * U / span, lost = w - part
        const child = node('last', row!.title, row!.refs, b.legs[0].out, g.load, g.p, g.from, 'eingabe', { volts: undefined })
        add(d, i, node('stufe', upper ? stageName(b.kind, row!) : `Gegenseite: ${stageName(b.kind, row!)}`, upper ? b.legs.flatMap(l => [...l.ups, ...l.los].map(f => f.ref)) : refs, n, i, w, `${de(g.p)} W an der Last durch Wirkungsgrad ${pct(g.eta)}`, 'geschaetzt', { eta: g.eta, loss: lost, ...(ac ? { eff: Math.sqrt(i * i + ac) } : {}), children: upper ? [child] : [] }), part, lost, ac)
        take(i, refs, ac)
        if (upper) {
          loss(`b${n}`, stageName(b.kind, row!), b.legs.flatMap(l => [...l.ups, ...l.los, ...(l.coil ? [l.coil] : [])].map(f => f.ref)), g.p * (1 / g.eta[mode] - 1))
          b.legs.forEach((l, k) => {
            const mid = [...l.ups, ...l.los].map(f => f.ref), pl = s.plugs(l.out).map(f => f.ref), first = k % 2 === 0
            if (l.coil) { single(l.mid, g.load, first ? mid : [l.coil.ref], first ? [l.coil.ref] : mid); single(l.out, g.load, first ? [l.coil.ref] : pl, first ? pl : [l.coil.ref]) } else single(l.mid, g.load, first ? mid : pl, first ? pl : mid)
            if (mode === 0) for (const f of [...l.ups, ...l.los]) duty[f.ref] = 0.5
            const gr = s.ground(l.bot); if (gr) { const eff = b.kind === 'dreh' ? g.load / Math.SQRT2 : Math.sqrt(i * i + ac); if (gr.via.length) single(l.bot, eff, l.los.map(f => f.ref), gr.via.map(f => f.ref), [], i / b.legs.length); ret(gr.net, gr.via.length ? gr.via.map(f => f.ref) : l.los.map(f => f.ref), i / b.legs.length) }
          })
        }
      }
      // Endstufen im Baustein
      for (const x of s.ics) if (x.inp === n) x.pairs.forEach((p, nr) => {
        const row = loads.get(p.outs[0]); if (!row) return
        const e = p.kind === 'motor' ? ETA.motor : LINEAR_AMP.test(s.text(x.f)) || !p.coils.some(q => /^L/.test(prefix(q))) && !/TPA|MAX98|PAM8|MA12|NS4|SSM|TAS/.test(s.text(x.f)) ? ETA.tonAb : ETA.tonIc, g = stageLoad(row, p.kind === 'motor' ? 'motor' : p.outs.length > 1 ? 'ton' : 'einzelGnd', U * (1 - soft), U, e)
        if (!g.ok) { if (g.why) d.open.push(g.why); d.nodes.push(node('stufe', `${x.name}, ${row.refs.join(', ')}`, [x.f.ref], n, 0, 0, g.why ?? 'nichts angeschlossen', g.why ? 'fehlt' : 'eingabe', g.why ? { least: true } : {})); return }
        const i = g.top, ac = g.pulse ? 0.5 * i * i : 0
        add(d, i, node('stufe', `${p.kind === 'ton' ? 'Verstärker' : 'Treiber'} ${x.name}`, [x.f.ref], n, i, i * U, `${de(g.p)} W an der Last durch Wirkungsgrad ${pct(g.eta)}`, 'geschaetzt', { eta: g.eta, loss: i * U - g.p, ...(ac ? { eff: Math.sqrt(i * i + ac) } : {}), children: [node('last', row.title, row.refs, p.outs[0], g.load, g.p, g.from, 'eingabe', { volts: undefined })] }), g.p, i * U - g.p, ac)
        take(i, [x.f.ref], ac); loss(`i${x.f.ref}.${nr}`, `${x.name} (${x.f.ref})`, [x.f.ref, ...p.coils.map(q => q.ref)], i * U - g.p); ret(c.nets(x.f).find(c.gnd), [x.f.ref], i)
        p.outs.forEach((o, k) => { const pl = s.plugs(o).map(f => f.ref), co = p.coils[k], first = k === 0; if (co && p.pins[k] !== o) { single(p.pins[k], g.load, first ? [x.f.ref] : [co.ref], first ? [co.ref] : [x.f.ref]); single(o, g.load, first ? [co.ref] : pl, first ? pl : [co.ref]) } else single(o, g.load, first ? [x.f.ref] : pl, first ? pl : [x.f.ref]) })
      })
      // Übertrager: Mehrere an denselben Schienen teilen sich die Leistung
      for (const t of s.trafos) {
        if (t.inp !== n || done.has(t)) continue
        const mine = s.trafos.filter(x => x.inp === n && x.rails.some(r => t.rails.some(q => q.net === r.net))); mine.forEach(x => done.add(x))
        const rails = [...new Map(mine.flatMap(x => x.rails).map(r => [r.net, r])).values()], e = ETA[t.kind], lack = rails.filter(r => !r.aux && vOf(r.net) === undefined), title = `${t.kind === 'gegentakt' ? 'Gegentaktwandler' : t.kind === 'sperr' ? 'Sperrwandler' : 'Brückenwandler'} ${mine.map(x => x.f.ref).join(' und ')}`
        const said = board.plugs?.[`#${t.f.ref}`]
        if (lack.length && said?.watts === undefined) { ask(`#${t.f.ref}`, `Welche Leistung gibt ${title} an ${lack.map(r => name(r.net)).join(' und ')} höchstens ab?`, `${t.ratio ? '' : 'Das Windungsverhältnis steht nicht im Wert des Übertragers, '}die Spannung dieser Schiene ist nicht bekannt`); d.open.push(`${title}: Leistung nicht bekannt`); d.nodes.push(node('stufe', title, mine.map(x => x.f.ref), n, 0, 0, 'Spannung der Ausgangsschiene nicht bekannt', 'fehlt', { least: true })); continue }
        const kids: TreeNode[] = []; let pOut = 0, open: string[] = [], unkW = 0, useful = 0, lost = 0, ac = 0
        if (lack.length) { pOut = useful = said!.watts!; kids.push(node('last', `Schiene ${lack.map(r => name(r.net)).join(', ')}`, [], lack[0].net, 0, pOut, 'Leistung eingetragen', 'eingabe', { volts: undefined })) }
        else {
          // Ungeregelt sinkt die Schiene mit der Last: Verlust ist hier vor allem Spannungsabfall, im Scheitel des Tons das Doppelte des Mittels
          const aux = (r: Trafo['rails'][number]) => r.aux ? Math.abs((t.aux ?? 0) * U - 1.5) : undefined, loose = t.kind === 'gegentakt' && t.ratio !== undefined
          for (const r of rails) if (loose && !r.aux) V.set(r.net, r.sign * t.ratio! * U * pick(e))
          for (const r of rails) {
            const ds = mine.flatMap(x => x.rails.filter(q => q.net === r.net).flatMap(q => q.diodes)).filter((x, i, l) => l.indexOf(x) === i && (r.aux || !rails.some(q => q.aux && q.diodes.includes(x)))), refs = ds.filter(x => !r.aux ? s.trafos.some(q => q.rails.some(z => z.net === r.net && !z.aux && z.ends.some(k => c.nets(x).includes(k)))) : true).map(x => x.ref), o = rail(r.net, u(r.net), refs, loose && !r.aux ? 1 - pick(e) : 0, r.aux ? t.rails.find(x => x.sign < 0 && x !== r && x.diodes.some(d => r.ends.some(k => c.nets(d).includes(k))))?.net : undefined), w = Math.abs(aux(r) ?? u(r.net)); flow(r.net).rectified = true
            pOut += o.i * w; unkW += o.unk * w; open.push(...o.open); useful += o.useful; lost += o.lost; if (r.sign > 0 || !ac) ac = Math.max(ac, o.i ? o.ac2 / (o.i * o.i) : 0)
            kids.push(node('schiene', name(r.net), refs, r.net, o.i, o.i * w, r.aux ? 'Hilfswicklung nach dem Windungsverhältnis' : loose ? `${de(U)} V mal ${de(t.ratio!, 4)} (Windungen) mal Wirkungsgrad` : 'Spannung aus der Schaltung', 'gerechnet', { volts: r.aux ? w : u(r.net), children: o.nodes, ...(o.open.length ? { least: true } : {}), ...(o.ac2 ? { eff: Math.sqrt(o.i ** 2 + o.ac2) } : {}) }))
            for (const x of mine) for (const k of x.rails.find(q => q.net === r.net)?.ends ?? []) { const eff = Math.sqrt(o.i * o.i + o.ac2) / mine.length / Math.SQRT2, dd = x.rails.find(q => q.net === r.net)!.diodes.filter(z => c.nets(z).includes(k)).map(z => z.ref); single(k, eff, r.sign > 0 ? [x.f.ref] : dd, r.sign > 0 ? dd : [x.f.ref], [], o.i / mine.length / 2) }
          }
        }
        const p = pOut / pick(e), i = U ? p / U : 0, ac2 = ac * i * i; add(d, i, node('stufe', title, mine.flatMap(x => [x.f.ref, ...x.fets.map(f => f.ref)]), n, i, p, `${wattSay(pOut)} an den Schienen durch Wirkungsgrad ${pct(e)}, Richtwert für diese Bauart`, 'geschaetzt', { eta: e, loss: p - pOut, ...(ac2 ? { eff: Math.sqrt(i * i + ac2) } : {}), children: kids, ...(open.length ? { least: true } : {}) }), useful, lost + p - pOut, ac2)
        d.open.push(...open); d.unk += U ? unkW / pick(e) / U : 0; loss(`t${t.f.ref}`, title, mine.flatMap(x => [x.f.ref, ...x.fets.map(f => f.ref), ...x.shunts.map(f => f.ref), ...x.rails.flatMap(r => r.diodes.map(z => z.ref))]), p - pOut)
        const each = Math.sqrt(i * i + ac2) / mine.length
        for (const x of mine) {
          out(n, [x.f.ref], each); if (x.kind === 'brücke') continue
          for (const k of x.ends) single(k, each / (x.ends.length > 1 ? Math.SQRT2 : 1) * (x.ends.length > 1 ? 1 : 1.5), [x.f.ref], x.fets.filter(f => c.nets(f).includes(k)).map(f => f.ref), open.length ? open : [], i / mine.length / x.ends.length)
          if (!c.gnd(x.low)) single(x.low, each, x.fets.map(f => f.ref), x.shunts.map(f => f.ref), open.length ? open : [], i / mine.length); ret(s.ground(x.low)?.net, x.shunts.length ? x.shunts.map(f => f.ref) : x.fets.map(f => f.ref), each)
        }
      }
      // Abwärtswandler aus Einzelteilen
      for (const l of s.bucks) if (l.top === n && !done.has(l)) {
        const same = s.bucks.filter(x => x.top === n && x.out === l.out); same.forEach(x => done.add(x))
        const vo = vOf(l.out), refs = same.flatMap(x => [...x.ups, ...x.los].map(f => f.ref)), key = `#${l.ups[0].ref}`, title = `Abwärtswandler ${same.map(x => x.coil!.ref).join(', ')}`, said = board.plugs?.[key]?.watts; let po: number, o = none()
        if (vo === undefined) { if (said === undefined) { ask(key, `Welche Leistung gibt der Wandler mit ${l.coil!.ref} an ${name(l.out)} höchstens ab?`, 'Seine Ausgangsspannung ist nicht bekannt'); d.open.push(`${title}: Leistung nicht bekannt`); d.nodes.push(node('stufe', title, refs, n, 0, 0, 'Ausgangsspannung nicht bekannt', 'fehlt', { least: true })); continue } po = said; o.useful = said }
        else { o = rail(l.out, vo, same.map(x => x.coil!.ref)); po = o.i * vo; same.forEach(x => single(x.mid, o.i / same.length, [...x.ups, ...x.los].map(f => f.ref), [x.coil!.ref], o.open)) }
        const p = po / pick(ETA.buck), i = p / U; add(d, i, node('stufe', title, refs, n, i, p, `${wattSay(po)} am Ausgang durch Wirkungsgrad ${pct(ETA.buck)}, Richtwert`, 'geschaetzt', { eta: ETA.buck, loss: p - po, children: vo === undefined ? [] : [node('schiene', name(l.out), [], l.out, o.i, po, 'Spannung aus der Schaltung', 'gerechnet', { children: o.nodes })], ...(o.open.length ? { least: true } : {}) }), o.useful, o.lost + p - po); d.open.push(...o.open); d.unk += vo ? o.unk * vo / pick(ETA.buck) / U : 0; take(i, same.flatMap(x => x.ups.map(f => f.ref))); loss(key, title, refs, p - po)
        ret(s.ground(l.bot)?.net, same.flatMap(x => x.los.map(f => f.ref)), i)
      }
      // Regler, Netzteile, Wandlermodule
      for (const r of s.regs) {
        if (r.inp !== n && r.inp2 !== n || done.has(r)) continue; done.add(r)
        const vo = ref !== undefined && vOf(r.out) !== undefined ? Math.abs(vOf(r.out)! - vOf(ref)!) : Math.abs(vOf(r.out) ?? r.v ?? 0), step = r.kind !== 'linear' && r.kind !== 'ladungspumpe', title = `${NAME[r.kind]} ${r.f.ref} (${r.text})`
        if (step && !vo) { const key = `#${r.f.ref}`, said = board.plugs?.[key]?.watts, e = ETA[r.kind]; if (said === undefined) { ask(key, `Welche Leistung gibt ${title} an ${name(r.out)} höchstens ab?`, 'Seine Ausgangsspannung ist nicht bekannt'); d.open.push(`${title}: Leistung nicht bekannt`); d.nodes.push(node('stufe', title, [r.f.ref], n, 0, 0, 'Ausgangsspannung nicht bekannt', 'fehlt', { least: true })) } else { const p = said / pick(e); add(d, p / U, node('stufe', title, [r.f.ref], n, p / U, p, 'Leistung eingetragen', 'eingabe', { eta: e, loss: p - said }), said, p - said); take(p / U, [r.f.ref]) } continue }
        const o = rail(r.out, vo || U, [r.coil?.ref ?? r.f.ref], 0, ref), row = dcdcOf(s.text(r.f)), own = r.f.loss?.efficiency, tab = own ?? (row && etaAt(row, vo)) ?? c.data(r.f)?.efficiency, e: Span3 = tab ? [tab, Math.min(0.98, tab + 0.05), Math.max(0.3, tab - 0.1)] : ETA[r.kind] ?? [1, 1, 1], iq = r.kind === 'linear' ? iqOf(s.text(r.f)) : undefined
        if (r.max !== undefined && o.i > r.max * 1.001 && mode === 0) note(`${title} müsste ${ampSay(o.i)} liefern, mehr als seine Grenze ${ampSay(r.max)}.`)
        let i: number, k: number, from: string, lost: number
        const uo = vo || Math.abs(u(r.out))
        if (r.kind === 'linear') { k = 1; i = convert(d, o, 1, r.max) + (mode === 2 ? iq?.max ?? 11 : iq?.typ ?? (mode === 1 ? 0 : 1)) / 1000; from = `Ausgangsstrom ${ampSay(o.i)} und Ruhestrom, ${de(Math.max(0, U - uo))} V fallen am Regler ab`; lost = i * U - o.i * uo }
        else if (r.kind === 'ladungspumpe') { k = Math.max(2, Math.ceil(vo / U - 0.05)); i = convert(d, o, k, r.max) * k + 0.001; from = `Spannung mal ${k}, also ${k}-facher Ausgangsstrom`; lost = i * U - o.i * uo }
        else { k = vo / (pick(e) * U); i = convert(d, o, k, r.max) * k; from = `${wattSay(o.i * vo)} am Ausgang durch Wirkungsgrad ${pct(e)}${own ? ', eingetragen' : row && tab ? `, ${row.src}` : tab ? ', Bauteildaten' : ', Richtwert für diese Bauart'}`; lost = i * U - Math.min(o.i, r.max ?? Infinity) * vo
          // Netzteil ohne Leistungsfaktorkorrektur: Der Netzstrom fließt nur kurz im Scheitel, sein Effektivwert ist fast doppelt so groß (Leistungsfaktor 0,55, Richtwert)
          if (r.kind === 'netzteil') { i /= mode === 1 ? 0.65 : mode === 2 ? 0.45 : 0.55; from += '; Netzstrom mit Leistungsfaktor 0,55' } }
        const real = r.kind === 'netzteil' ? i * U * (mode === 1 ? 0.65 : mode === 2 ? 0.45 : 0.55) : i * U; if (r.kind === 'netzteil') lost = real - Math.min(o.i, r.max ?? Infinity) * vo
        d.i += i; d.lost += lost; d.va += i * U - real; const kids = node('schiene', name(r.out), [], r.out, o.i, o.i * uo, vOf(r.out) !== undefined ? c.volts.get(r.out)?.how ?? 'aus dem Baum' : 'nicht bekannt', 'gerechnet', { volts: vOf(r.out) ?? (vo || undefined), children: o.nodes, ...(o.open.length ? { least: true } : {}) })
        d.nodes.push(node('stufe', title, [r.f.ref], n, i, real, from, own ? 'eingabe' : tab ? 'richtwert' : r.kind === 'linear' ? 'gerechnet' : 'geschaetzt', { loss: lost, ...(step ? { eta: e } : {}), children: [kids], ...(o.open.length && r.max === undefined ? { least: true } : {}) }))
        take(i, [r.f.ref]); if (r.sw && r.coil) { const boost = r.kind === 'aufwärts', x = boost ? i : o.i; single(r.sw, x, [boost ? r.coil.ref : r.f.ref], [boost ? r.f.ref : r.coil.ref], o.open) }
        if (step) loss(`r${r.f.ref}`, title, [r.f.ref, ...(r.coil ? [r.coil.ref] : [])], lost); ret(c.nets(r.f).find(x => c.gnd(x) && x !== r.ret) ?? c.nets(r.f).find(c.gnd), [r.f.ref], step ? i : 0)
      }
      // Lader: versorgt die Schaltung und lädt den Akku; am Akku reicht er dessen Strom an die Schaltung durch
      for (const x of s.chargers) if (!done.has(x) && (x.inp === n || x.bat === n)) {
        done.add(x); const o = x.sys ? rail(x.sys, x.inp === n ? Math.min(U, 4.4) : U, [x.f.ref]) : none(), title = `Lader ${x.f.ref} (${s.typ(x.f)})`, chg = x.inp === n ? x.amps ?? 0 : 0
        if (x.inp === n && x.amps === undefined) d.open.push(`${title}: Ladestrom nicht bekannt`)
        let i = o.i + chg; const cut = x.inp === n && x.limit !== undefined && i > x.limit; if (cut) i = x.limit!
        const room = x.inp === n && x.limit !== undefined ? Math.max(0, x.limit - i) : undefined; if (room !== undefined) d.unk += o.open.length ? room : Math.min(o.unk, room); else { d.unk += o.unk; d.open.push(...o.open) }
        d.useful += o.useful + (i - o.i) * 3.7; const low = (i * U - o.i * (x.sys ? Math.abs(u(x.sys, U)) : 0) - (i - o.i) * 3.7); d.lost += o.lost + (x.inp === n ? low : 0); d.i += i
        d.nodes.push(node('stufe', title, [x.f.ref], n, i, i * U, x.inp === n ? `Schaltung ${ampSay(o.i)} und Ladestrom ${ampSay(chg)} aus dem Einstellwiderstand${cut ? `, begrenzt auf ${ampSay(x.limit!)}` : ''}; ${x.src}` : 'reicht den Akkustrom an die Schaltung durch', 'gerechnet', { ...(x.inp === n ? { loss: low } : {}), children: [...(x.sys ? [node('schiene', name(x.sys), [], x.sys, o.i, o.i * Math.abs(u(x.sys)), 'Ausgang des Laders', 'gerechnet', { children: o.nodes })] : []), ...(chg ? [node('last', 'Akku laden', [x.f.ref], x.bat, i - o.i, (i - o.i) * 3.7, 'Ladestrom aus dem Einstellwiderstand', 'gerechnet')] : [])] })); take(i, [x.f.ref]); if (chg) { single(x.bat, Math.max(0, i - o.i), [x.f.ref], [...at(x.bat)].filter(f => /^(Q|BT)$/.test(prefix(f))).slice(0, 1).map(f => f.ref)); ret(c.nets(x.f).find(c.gnd), [x.f.ref], 0) }
      }
      for (const x of s.opaque) if (x.nets.includes(n) && x.out !== n && !done.has(x)) {
        done.add(x); const key = `#${x.f.ref}`, w = board.plugs?.[key]?.watts, to = x.nets.filter(m => m !== n && !c.gnd(m)), title = `${x.f.ref} (${s.typ(x.f)})`
        if (w === undefined) { ask(key, `Welche Leistung nimmt ${title} höchstens auf? Eine Zahl genügt.`, `${x.why}${to.length ? `, dahinter ${to.slice(0, 2).map(name).join(', ')}` : ''}`); d.open.push(`${title}: Art der Stufe nicht erkannt`); d.nodes.push(node('stufe', title, [x.f.ref], n, 0, 0, x.why, 'fehlt', { least: true })); continue }
        add(d, w / U, node('stufe', title, [x.f.ref], n, w / U, w, 'Leistung eingetragen', 'eingabe'), w); take(w / U, [x.f.ref]); ret(c.nets(x.f).find(c.gnd), [x.f.ref], w / U)
      }
      // Durchgänge: Sicherung, Drossel, Diode, Schalter
      for (const l of links(n)) {
        if (seen.has(l.to) || srcNets.has(l.to) || s.trafos.some(t => t.rails.some(r => r.net === l.to))) continue
        const R = l.kind === 'widerstand' ? ohmOf(l.f[0])! : 0, vt = Math.sign(u(n)) * Math.max(0, U - l.drop), o = rail(l.to, l.kind === 'widerstand' ? vOf(l.to) ?? vt : vt, l.f.map(f => f.ref), 0, ref); if (!o.i && !o.open.length && !o.unk && !o.nodes.length) continue
        const top = R ? U / R : Infinity, i = Math.min(o.i, top), dropW = i * Math.max(0, U - Math.abs(u(l.to) - (ref !== undefined ? u(ref) : 0))); const cut = o.i ? i / o.i : 1; d.i += i; d.ac2 += o.ac2; d.useful += o.useful * cut; d.lost += o.lost * cut + dropW; d.va += o.va; take(i, l.f.map(f => f.ref), o.ac2)
        if (R && o.open.length) d.unk += Math.max(0, top - i); else { d.open.push(...o.open); d.unk += Math.min(o.unk, top - i) }
        if (l.kind === 'direkt' && l.f.every(f => !/^(F|FU)$/.test(prefix(f))) && !o.nodes.some(x => x.kind !== 'rest') && i < 1e-4) continue
        d.nodes.push(node('schiene', name(l.to), l.f.map(f => f.ref), l.to, i, i * U - o.va, l.kind === 'intern' && vOf(l.to) === undefined ? `aus ${l.f[0].ref}, Spannung nicht bekannt, mit der Eingangsspannung gerechnet` : l.drop ? `über ${l.f.map(f => f.ref).join(', ')}, ${de(l.drop)} V Abfall (Richtwert)` : `über ${l.f.map(f => f.ref).join(', ')}`, 'gerechnet', { volts: l.kind === 'intern' ? vOf(l.to) : u(l.to), children: o.nodes, ...(o.open.length ? { least: true } : {}), ...(o.ac2 ? { eff: Math.sqrt(i * i + o.ac2) } : {}), ...(dropW > 1e-3 ? { loss: dropW } : {}) }))
      }
      // Lasten an Klemmen: die Schiene selbst und geschaltete Ausgänge, deren andere Seite hier liegt
      if (!src.nets.includes(n)) { const r = loads.get(n); if (r && r.kind === 'schiene') plain(r, r.refs, undefined) }
      for (const r of rows) if (r.role === 'last' && r.kind === 'schalt' && r.back === n) plain(r, r.refs, s.lows.find(l => l.net === r.nets[0]))
      function plain(r: PlugRow, refs: string[], sw: Stages['lows'][number] | undefined) {
        const q = input(r); if (!hasLoad(q)) { d.open.push(`${r.refs.join(', ')} (${name(r.nets[0])}): Last nicht angegeben`); d.nodes.push(node('last', r.title, r.refs, n, 0, 0, 'nicht angegeben, nicht eingerechnet', 'fehlt', { least: true })); return }
        const i = q.amps ?? (q.watts !== undefined ? q.watts / U : U / q.ohm!); if (!i) return
        add(d, i, node('last', r.title, r.refs, n, i, i * U, sayLoad(q), 'eingabe'), i * U); take(i, refs)
        if (sw) { single(r.nets[0], i, refs, sw.f.map(f => f.ref)); ret(sw.ret, sw.f.map(f => f.ref), i) } else ret(s.plugs(n).flatMap(c.nets).find(c.gnd), refs, i)
      }
      // Bausteine, Widerstände, Relais
      for (const f of at(n)) {
        const p = prefix(f); if (stageParts.has(f) || s.isPlug(f) || /^(C|EC|CE|TP|H|MH|FID|F|FU|FB|L|DR|D|CR|Q|T|Y|SW|S|JP|BL|CU|NT|LED|RV|Z)$/.test(p)) continue
        const V0 = U || 1
        if (/^R/.test(p)) {
          const m = c.far(f, n), R = ohmOf(f); if (m.length !== 1 || !R || R <= 0.5 || links(n).some(l => l.f.includes(f))) continue
          const others = at(m[0]).filter(x => x !== f); if (!c.gnd(m[0]) && (!others.length || others.every(x => /^C/.test(prefix(x)) || R <= 47 && /^D/.test(prefix(x))))) continue
          const vm = vOf(m[0]), hi = (vm !== undefined ? Math.abs(u(n) - vm) : U) / R, i = vm !== undefined ? hi : mode === 0 ? hi / 3 : mode === 1 ? 0 : hi; if (hi < 1e-6) continue
          add(d, i, undefined, i * U); small.push(node('verbraucher', f.ref, [f.ref], n, i, i * U, vm !== undefined ? 'U/R' : 'höchstens U/R, ein Drittel angesetzt', 'gerechnet')); take(i, [f.ref]); if (c.gnd(m[0])) ret(m[0], [f.ref], i); continue
        }
        if (isEsdArray(f)) continue
        if (/^(K|RL|RE|LS|BZ|M)$/.test(p)) { const w = pick([0.15, 0.05, 0.6]), i = w / V0; add(d, i, node('verbraucher', `${f.ref} (${s.typ(f)})`, [f.ref], n, i, w, 'Relaisspule oder kleiner Verbraucher, 0,15 W, höchstens 0,6 W (Richtwert)', 'richtwert'), w); take(i, [f.ref]); continue }
        const module = c.pk(f).kind === 'module' || c.data(f)?.cls === 'module'
        if (!c.isIC(f) && !module && !/^(A|MOD|M|N|IC|PS|G)$/.test(p)) continue
        if (home(f) !== n) {
          // Zweite Versorgung auf einer anderen, getrennten Schiene (Isolator, Pegelwandler): Ihr Anteil ist nur nach oben begrenzt
          const h = home(f), q2 = h !== undefined && role(f, n).some(s.supply) && !links(h).some(l => l.to === n) && !links(n).some(l => l.to === h) ? chip(f, Math.abs(vOf(h) ?? 0)) ?? { hi: Math.min(0.2, 1 / V0) } : undefined; if (q2) { d.unk += q2.hi; small.push(node('verbraucher', `${f.ref} (${s.typ(f)}), zweite Versorgung`, [f.ref], n, 0, 0, `Anteil nicht bekannt, höchstens ${ampSay(q2.hi)}`, 'fehlt')) }
          if (!c.roles(f).size && !module && c.nets(f).some(c.gnd) && U) d.unk += 0.05; continue
        }
        const q = chip(f, U)
        if (!q) { if (!c.isIC(f) || module) d.open.push(`${f.ref} (${s.typ(f)}): Stromaufnahme nicht bekannt`); else { d.unk += Math.min(0.2, 1 / V0); small.push(node('verbraucher', `${f.ref} (${s.typ(f)})`, [f.ref], n, 0, 0, 'Stromaufnahme nicht bekannt, als Baustein ohne Leistungsausgang höchstens 1 W', 'fehlt')) } continue }
        const i = mode === 2 ? q.hi : mode === 1 ? q.typ / 3 : q.typ; add(d, i, undefined, i * U); d.unk += q.more; const x = node('verbraucher', `${f.ref} (${s.typ(f)})`, [f.ref], n, i, i * U, q.from, q.trust); (i >= 0.005 ? d.nodes : small).push(x); take(i, [f.ref]); ret(c.nets(f).find(c.gnd), [f.ref], i)
      }
      if (small.length) { const i = small.reduce((k, x) => k + x.amps, 0); d.nodes.push(small.length === 1 ? small[0] : { ...node('rest', `${small.length} kleine Verbraucher`, small.flatMap(x => x.refs), n, i, i * U, 'Summe aus Bausteinen unter 5 mA und Widerständen', 'richtwert'), children: small.sort((a, b) => b.amps - a.amps) }) }
      // Eigene Vorgabe für die ganze Schiene (Fortgeschritten): Sie ersetzt die Summe
      const said = board.plugs?.['=' + board.nets[n]]?.amps ?? board.plugs?.['=' + name(n)]?.amps
      if (said !== undefined) { const more = said - d.i; d.useful += more * U; d.i = said; d.ac2 = 0; d.unk = 0; d.open = []; d.nodes.push(node('rest', 'Vorgabe für diese Schiene', [], n, more, more * U, `eingetragen: ${ampSay(said)} insgesamt`, 'eingabe')) }
      d.nodes.sort((a, b) => Number(a.kind === 'rest') - Number(b.kind === 'rest') || b.amps - a.amps)
      const f = flow(n); f.amps += d.i; f.eff += Math.sqrt(d.i * d.i + d.ac2); f.more = d.unk; into(n, via, Math.sqrt(d.i * d.i + d.ac2)); f.why.push(...d.open); f.complete = f.complete && !d.open.length && d.unk <= 0.1 * d.i + 1e-6; if (d.unk > 0.1 * d.i + 1e-6 && !d.open.length) f.why.push('Stromaufnahme einzelner Bausteine oder Lasten hinter einem Regler nicht bekannt')
      return d
    }

    /** Last an einer Endstufe: Leistung an der Last, Strom der Lastleitung (effektiv), Strom aus der Schiene (Mittelwert) */
    function stageLoad(r: PlugRow, art: 'ton' | 'einzel' | 'einzelGnd' | 'motor' | 'gleich' | 'dreh', crest: number, span: number, eta: Span3): { ok: true; p: number; load: number; top: number; pulse: boolean; eta: Span3; from: string } | { ok: false; why?: string } {
      const q = input(r); if (!hasLoad(q)) return { ok: false, why: `${what(r)}: Last nicht angegeben` }
      if (q.amps === 0 || q.watts === 0) return { ok: false }
      if (!span) return { ok: false, why: `${what(r)}: Spannung der Endstufe nicht bekannt` }
      const e = pick(eta), from = sayLoad(q)
      if (art === 'dreh') {
        if (q.amps === undefined && q.watts === undefined) return { ok: false, why: `${what(r)}: Ampere oder Watt angeben, der Wicklungswiderstand nennt keinen Betriebsstrom` }
        const k = Math.sqrt(1.5) * span, p = q.watts ?? k * q.amps! * (mode === 1 ? 0.05 : 1), load = q.amps ?? q.watts! / k / (mode === 2 ? 0.75 : 0.95)
        return { ok: true, p, load, top: p / e / span, pulse: false, eta, from: `${from}${q.amps !== undefined ? ' je Phase (effektiv), volle Aussteuerung' : ''}` }
      }
      if (art === 'motor' || art === 'gleich') { const load = q.amps ?? (q.watts !== undefined ? q.watts / span : span / q.ohm!), p = load * span; return { ok: true, p, load, top: p / e / span, pulse: false, eta, from: `${from}, dauernd voll durchgeschaltet` } }
      const half = art === 'ton' ? 1 : 0.5, peak = pick(M) * crest * half, ue = peak / Math.SQRT2, p = q.ohm !== undefined ? peak * peak / (2 * q.ohm) : q.watts ?? q.amps! * ue, load = q.ohm !== undefined ? peak / (Math.SQRT2 * q.ohm) : q.amps ?? q.watts! / ue
      return { ok: true, p, load, top: p / e / span, pulse: true, eta, from: `${from}, Sinuston bei voller Aussteuerung` }
    }

    const start = src.nets[0], d = rail(start, v0, src.refs)
    // ---------- Rückweg: vom Verbraucher über Masse, Messwiderstand und Verpolschutz zurück zur Klemme
    const home0 = [...new Set(src.refs.flatMap(r => c.nets(c.parts.find(f => f.ref === r)!)).concat(rows.filter(r => r.role === 'masse').flatMap(r => r.nets)))].filter(c.gnd), g0 = home0.find(g => s.plugs(g).some(f => src.refs.includes(f.ref))) ?? grounded()
    function grounded(): number | undefined { const l = home0.map(g => ({ g, k: s.plugs(g).reduce((k, f) => k + f.pads.filter(p => p.net === g).length, 0) })); const linked = l.filter(x => l.some(y => y !== x && gLinks(x.g).some(z => z.to === y.g))); return (linked.length ? linked : l).sort((a, b) => Number(b.g !== mainRet()) - Number(a.g !== mainRet()) || b.k - a.k)[0]?.g }
    function mainRet(): number | undefined { const m = new Map<number, number>(); for (const b of back) m.set(b.net, (m.get(b.net) ?? 0) + b.amps); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] }
    function gLinks(g: number) { const m = new Map<number, string[]>(); for (const f of at(g)) { if (s.isPlug(f) || !/^(Q|T|R|L|FB|NT|F)/.test(prefix(f)) || /^R/.test(prefix(f)) && (ohmOf(f) ?? 9) > 1) continue; for (const o of c.nets(f)) if (o !== g && c.gnd(o)) m.set(o, [...(m.get(o) ?? []), f.ref]) } return [...m].map(([to, refs]) => ({ to, refs })) }
    if (g0 !== undefined) {
      const way = new Map<number, { from: number; refs: string[] }>(), todo = [g0]; for (const g of todo) for (const l of gLinks(g)) if (l.to !== g0 && !way.has(l.to)) { way.set(l.to, { from: g, refs: l.refs }); todo.push(l.to) }
      const plugs = s.plugs(g0).filter(f => src.refs.includes(f.ref)).map(f => f.ref), end = plugs.length ? plugs : [...s.plugs(g0)].sort((a, b) => b.pads.filter(p => p.net === g0).length - a.pads.filter(p => p.net === g0).length).filter((f, _i, l) => f.pads.filter(p => p.net === g0).length === l[0].pads.filter(p => p.net === g0).length).map(f => f.ref)
      const total = new Map<number, number>()
      for (const b of back) { if (b.net !== g0 && !way.has(b.net)) continue; let g = b.net, refs = b.refs; for (;;) { put(flow(g).outs, refs, b.amps); total.set(g, (total.get(g) ?? 0) + b.amps); const w = way.get(g); if (!w) break; refs = w.refs; g = w.from } }
      for (const [g, a] of total) { const f = flow(g); f.amps = f.eff = a; f.ins = []; put(f.ins, g === g0 ? end : way.get(g)!.refs, a); f.complete = false; f.why = [RETURN] }
    }
    return { d, flows }
  }
  function sayLoad(q: PlugInput): string { return q.ohm !== undefined ? `Last ${de(q.ohm)} Ω` : q.watts !== undefined ? `Last ${wattSay(q.watts)}` : `Laststrom ${ampSay(q.amps ?? 0)}` }
  function stageName(kind: string, r: PlugRow): string { return kind === 'dreh' ? 'Drehstrombrücke' : r.kind === 'ton' ? kind === 'voll' ? 'Endstufe, Vollbrücke' : 'Endstufe, Halbbrücke' : kind === 'voll' ? 'Vollbrücke' : 'Halbbrücke' }
  function ask(key: string, text: string, why: string) { if (!questions.some(q => q.key === key)) questions.push({ key, text, units: ['watts'], why }) }
  function note(t: string) { if (!notes.includes(t)) notes.push(t) }

  // ---------- jede Quelle für sich, als käme alles aus ihr
  const flows = new Map<number, NetFlow>(), tops: TreeNode[] = [], stages = new Map<string, PowerTree['stages'][number]>(); let balance: PowerTree['balance']
  const unset = rows.filter(r => r.role === 'last' && !hasLoad(r.input))
  for (const r of sources) if (!r.volts) questions.unshift({ key: r.key, text: `Welche Spannung liegt an ${r.refs.join(', ')} (${name(r.nets[0])})?`, units: ['volts'], why: r.why })
  const mainOpen = unset.filter(r => r.main)
  for (const r of known) {
    const v = r.volts!, cap = r.input.amps ?? (r.input.watts !== undefined ? r.input.watts / v.nom : undefined)
    // Rückwärts: Ist genau ein Leistungsausgang ohne Angabe und nennt die Quelle ihren Höchststrom, bekommt er, was übrig bleibt
    let guessed: PlugRow | undefined
    if (cap && mainOpen.length === 1 && !trial) {
      const row = mainOpen[0], at0 = solve(r, 0, v.nom).d; if (at0.i < cap && at0.open.some(o => o.startsWith(what(row)))) { let lo = 0, hi = 1; const need = (a: number) => { trial = { row, amps: a }; return solve(r, 0, v.nom).d.i }; while (need(hi) < cap && hi < 1e4) hi *= 2; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (need(m) < cap) lo = m; else hi = m } trial = { row, amps: lo }; guessed = row } else trial = undefined
    }
    stageLoss.clear(); const nom = solve(r, 0, v.nom), res = nom.flows, spread = [[1, v.min], [1, v.max], [2, v.min], [2, v.max]].filter((x, k, l) => l.findIndex(y => y[0] === x[0] && y[1] === x[1]) === k).map(([m, u]) => solve(r, m as Mode, u))
    const all = [nom, ...spread], ii = all.map(x => x.d.i)
    for (const [n, f] of res) { const l = all.map(x => x.flows.get(n)).filter((x): x is NetFlow => !!x); f.lo = Math.min(...l.map(x => x.amps)); f.hi = Math.max(...l.map(x => x.amps + (x.more ?? 0))); if (guessed) { f.hi = Math.max(f.amps, Math.min(f.hi, f.amps * 1.2)); f.lo = 0 } const old = flows.get(n); if (!old || f.eff > old.eff) flows.set(n, { ...f, why: [...new Set(f.why)] }) }
    const spreadNodes = (a: TreeNode[], b: TreeNode[][]) => a.forEach(x => { const same = b.map(l => l.find(y => y.kind === x.kind && (y.title === x.title || y.refs.join() === x.refs.join()))).filter((y): y is TreeNode => !!y); x.lo = Math.min(x.amps, ...same.map(y => y.amps)); x.hi = Math.max(x.amps, ...same.map(y => y.amps)); spreadNodes(x.children, same.map(y => y.children)) })
    spreadNodes(nom.d.nodes, spread.map(x => x.d.nodes))
    const w = r.kind === 'netz' ? nom.d.i * v.nom - nom.d.va : nom.d.i * v.nom, least = nom.d.open.length > 0 || nom.d.unk > 0.1 * nom.d.i
    tops.push({ kind: 'quelle', title: `${r.title} ${r.refs.join(', ')}`, refs: r.refs, net: r.nets[0], volts: v.nom, amps: nom.d.i, lo: guessed ? 0 : Math.min(...ii), hi: guessed ? cap! : Math.max(...all.map(x => x.d.i + x.d.unk)), ...(nom.d.ac2 ? { eff: Math.sqrt(nom.d.i ** 2 + nom.d.ac2) } : {}), watts: w, from: guessed ? `Höchststrom der Quelle; ${what(guessed)} daraus zurückgerechnet` : `Summe aller Verbraucher bei ${de(v.nom)} V`, trust: guessed ? 'eingabe' : 'geschaetzt', ...(least ? { least } : {}), children: nom.d.nodes })
    if (guessed) { unset.splice(unset.indexOf(guessed), 1); note(`${what(guessed)}: aus dem Höchststrom der Quelle zurückgerechnet, höchstens ${ampSay(trial!.amps)}.`) }
    trial = undefined
    if (cap && nom.d.i > cap * 1.02) note(`${r.refs.join(', ')}: Die Lasten brauchen rund ${ampSay(nom.d.i)}, die Quelle liefert höchstens ${ampSay(cap)}. Lasten oder Quelle prüfen.`)
    const b = { input: w, output: nom.d.useful, loss: nom.d.lost }; if (!balance || b.input > balance.input) balance = b
    if (Math.abs(b.input - b.output - b.loss) > 0.05 * b.input + 0.05) note(`Die Energiebilanz an ${r.refs.join(', ')} geht nicht auf: ${wattSay(b.input)} hinein, ${wattSay(b.output)} in den Verbrauchern und ${wattSay(b.loss)} Verlust. Die Ströme sind nicht belastbar.`)
    for (const [k, l] of stageLoss) stages.set(k, { title: l.title, refs: [...new Set(l.refs)], loss: [l.l[0], Math.min(...l.l), Math.max(...l.l)] })
  }
  // Schienen mit Verbrauchern, die keine Quelle erreicht
  if (known.length === sources.length && sources.length) {
    const dry = c.parts.filter(f => (c.isIC(f) || c.pk(f).kind === 'module') && !isEsdArray(f) && !stageParts.has(f)).map(f => ({ f, n: home(f) })).filter(x => x.n !== undefined && !flows.has(x.n)), l = [...new Set(dry.map(x => x.n!))]
    if (l.length) note(`Nicht eingerechnet, weil der Weg von der Versorgung dorthin nicht erkannt ist: ${l.slice(0, 4).map(name).join(', ')}${l.length > 4 ? ` und ${l.length - 4} weitere` : ''}.`)
  }
  if (!sources.length) note('Keine Versorgung erkannt. Bei dem Stecker, über den die Platine Strom bekommt, „Versorgung“ wählen.')
  for (const r of mainOpen) if (unset.includes(r)) questions.push({ key: r.key, text: `Was hängt an ${r.refs.join(', ')} (${r.title})?`, units: r.kind === 'dreh' ? ['amps', 'watts'] : ['ohm', 'watts', 'amps'], why: r.why })
  return { rows, sources: tops.sort((a, b) => b.watts - a.watts), flows, volts, ac, questions, notes, unset, ...(balance ? { balance } : {}), duty, stages: [...stages.values()], ready: tops.some(t => t.amps > 0) }
}
