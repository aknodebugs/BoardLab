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
import { faradOf, ohmOf } from '../parts/resolve'
import { catalogLimits, catalogNote } from '../parts/catalog'
import { icDraw } from '../parts/icDraw'
import { diodeNetsOf } from './treeParts'
import { isEsdArray } from '../circuit/kinds'
import { fetChannel, isFet, prefix } from '../review/derating'
import { netVoltages } from '../review/voltages'
import { dcdcOf, etaAt, iqOf } from '../thermal/losses'
import { roughModel } from '../thermal/rough'
import type { Trust } from '../calc/basis'
import { hasLoad, linksOf, plugRows, type PlugInput, type PlugRow } from './plugs'
import { stagesOf, type IcStage, type Reg, type Span3, type Stages, type Trafo } from './stages'
import { isSupplyNet, pixelAmps, ratedOf, waysOf } from './ways'
import { classAB, flybackDuty, scaled } from './treeMath'
import { coilOf, COIL_ANY } from './coil'
import { isPin } from '../model'
import { superCap } from '../thermal/rough'
import { gateSay, mayRegulate } from './gateUse'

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
export interface TreeQuestion { /** Schlüssel in Board.plugs; „#T1" = Leistung hinter einer nicht erkannten Stufe, „>VBAT" = Strom, der an diesem Netz in Akku oder Quelle hineinfließt */ key: string; text: string; units: ('volts' | 'ohm' | 'watts' | 'amps')[]; why: string; /** nur ein unbekannter Kleinverbraucher: steht zusammengefasst, nicht als eigene Rückfrage */ minor?: true }
export interface PowerTree {
  rows: PlugRow[]; sources: TreeNode[]; flows: Map<number, NetFlow>
  /** Spannungen, die der Baum über die Schaltung hinaus kennt (Übertragerschienen) */ volts: Map<number, number>
  /** Netze an Netzspannung: Wechselspannung, für Rechnungen mit Gleichspannung unbrauchbar */ ac: Set<number>
  questions: TreeQuestion[]
  /** Hinweise: Bilanz, Überlast, nicht gespeiste Schienen */ notes: string[]
  /** Klemmen ohne Angabe */ unset: PlugRow[]
  /** Energiebilanz der ersten Quelle (W) */ balance?: { input: number; output: number; loss: number }
  /** Einschaltanteil je Transistor einer Brücke, für die Verlustrechnung */ duty: Record<string, number>
  /** Transistoren, die nur bei umgekehrter Drehrichtung leiten: Einschaltanteil dann */ idle: Record<string, number>
  /** Strom im eingeschalteten Transistor (A, effektiv), zu duty */ fets: Record<string, number>
  /** Spannung, die an einem regelnden Transistor bleibt, wenn die Spannung der Last bekannt ist (V) */ drops: Record<string, number>
  /** Netze hinter einem regelnden Transistor, deren Spannung niemand kennt: Der Wert in volts ist nur die Obergrenze */ upTo: Set<number>
  /** Dioden, deren mittleren Strom der Baum kennt (A) */ diodes: Record<string, number>
  /** Z-Dioden als Querregler: Strom ohne Entlastung durch die Schiene (A), Spannung */ zeners: Record<string, { amps: number; most: number; volts: number; net: number }>
  /** Verlust je Stufe laut Wirkungsgrad (W) mit den Teilen darin */ stages: { title: string; refs: string[]; loss: Span3 }[]
  /** Es gibt etwas zu rechnen */
  ready: boolean
}

/** Treiber für Schrittmotoren mit Stromregelung */
const STEPPER = /TMC2[12]\d\d|TMC5\d|TMC26\d|A498[1-8]|DRV88(2[45]|34|8[0-9])|TB6600|TB67S|LV8729|MP65\d\d|A397[79]/
/** Bis zu diesem unbezifferten, aber begrenzten Rest (A), sonst einem Zehntel, gilt ein Strom als vollständig; treeAmps rechnet dann mit der Obergrenze */
const SMALL = 0.03
/** Grund an Massenetzen */
export const RETURN = 'Rückstrom der gerechneten Verbraucher'
type Mode = 0 | 1 | 2 // erwartet, kleinster, größter Strom
const ETA: Record<string, Span3> = { abwärts: [0.88, 0.95, 0.75], aufwärts: [0.86, 0.94, 0.72], aufab: [0.86, 0.94, 0.72], getrennt: [0.78, 0.88, 0.6], netzteil: [0.78, 0.88, 0.65], gegentakt: [0.94, 0.97, 0.88], sperr: [0.82, 0.9, 0.7], brücke: [0.92, 0.96, 0.85], ton: [0.94, 0.97, 0.88], tonIc: [0.92, 0.95, 0.82], tonAb: [0.6, 0.72, 0.4], motor: [0.96, 0.99, 0.88], dreh: [0.98, 0.99, 0.93], buck: [0.9, 0.95, 0.8] }
/** Höchste Aussteuerung einer Brücke mit Verlusten in Schaltern und Drosseln */
const M: Span3 = [0.92, 0.8, 1]
/** Ruhestrom von Endstufen im Baustein (A), Richtwerte: linear 50 mA (LM3886, TDA7293, TDA2030 liegen bei 30 bis 60 mA), Klasse D ab 8 V 32 mA (TPA3118 bei 24 V), kleine Klasse D 8 mA, Motortreiber 5 mA */
const IDLE: Record<'ab' | 'd' | 'klein' | 'motor', Span3> = { ab: [0.05, 0.02, 0.1], d: [0.032, 0.015, 0.05], klein: [0.008, 0.003, 0.015], motor: [0.005, 0.001, 0.01] }
const de = (v: number, d = 3) => String(+v.toPrecision(d)).replace('.', ',')
const pct = (e: Span3) => `${de(100 * e[0], 2)} % (${de(100 * e[2], 2)} bis ${de(100 * e[1], 2)} %)`
export const ampSay = (a: number) => a < 0 ? `−${pos(-a)}` : pos(a)
const pos = (a: number) => a < 0.0005 ? `${de(a * 1e6, 2)} µA` : a < 0.9995 ? `${de(a * 1000)} mA` : `${de(a)} A`
export const wattSay = (w: number) => w < 0.9995 ? `${de(w * 1000)} mW` : `${de(w)} W`
const clean = (n: string) => n.replace(/^\//, '')
const NAME: Record<Reg['kind'], string> = { linear: 'Linearregler', abwärts: 'Abwärtswandler', aufwärts: 'Aufwärtswandler', aufab: 'Auf-/Abwärtswandler', ladungspumpe: 'Ladungspumpe', netzteil: 'Netzteil', getrennt: 'Wandler, getrennt' }

/** Ergebnis eines Zweigs: Mittelwert, Wechselanteil (quadriert), nicht bezifferter Eigenbedarf (nach oben begrenzt), Gründe für „mindestens" */
interface Draw { i: number; ac2: number; unk: number; open: string[]; nodes: TreeNode[]; useful: number; lost: number; /** Schaltpulse eines Wandlers (quadriert), die noch kein Stützkondensator geliefert hat: Sie fließen auch durch Messwiderstand und Sicherung davor */ hf: number; /** Scheinleistung über der Wirkleistung (VA), nur an Netzspannung */ va: number }
const none = (): Draw => ({ i: 0, ac2: 0, unk: 0, open: [], nodes: [], useful: 0, lost: 0, hf: 0, va: 0 })

const memo = new WeakMap<object, { nets: string[]; plugs: unknown; cases: unknown; volts: unknown; cat: number; tree: PowerTree }>()
/** Leistungsbaum der Platine; gleiche Schaltung und gleiche Angaben kommen aus dem Speicher (Verlegen ändert nichts) */
export function powerTree(board: Board): PowerTree {
  const had = memo.get(board.footprints), cat = board.footprints.reduce((k, f) => k + (catalogNote(f) ? 1 : 0), 0)
  if (had && had.nets === board.nets && had.plugs === board.plugs && had.cases === board.loadCases && had.volts === board.netVolts && had.cat === cat) return had.tree
  const tree = build(board); memo.set(board.footprints, { nets: board.nets, plugs: board.plugs, cases: board.loadCases, volts: board.netVolts, cat, tree }); return tree
}

function build(raw: Board): PowerTree {
  // Betriebsfall: Last in Prozent der Angaben. Ein Widerstand bleibt dabei, was er ist; kleiner wird die Leistung
  const share = (raw.loadCases?.find(c => c.on)?.load ?? 100) / 100, board = raw
  const used = new Set<string>(), said = (key: string, unit: 'watts' | 'amps' = 'watts') => { const v = board.plugs?.[key]?.[unit]; if (v !== undefined) used.add(key); return v === undefined ? undefined : v * share }
  let s = stagesOf(board)
  const rows = plugRows(board, s), name = (n: number) => clean(board.nets[n] ?? '') || `Netz ${n}`
  const sources = rows.filter(r => r.role === 'quelle'), known = sources.filter(r => r.volts), volts = new Map<number, number>(), upTo = new Set<number>(), questions: TreeQuestion[] = [], notes: string[] = []
  // ---------- Schienen hinter Übertragern: Übersetzung mal Eingangsspannung, dann die Spannungen dahinter neu verfolgen
  const nominal = (n: number) => volts.get(n) ?? s.c.volts.get(n)?.nom
  /** Transistoren in diesem Weg, die nicht nachweislich schalten */
  const steers = (l: { f: Footprint[]; kind: string }) => l.kind === 'transistor' ? l.f.filter(f => /^(Q|T)$/.test(prefix(f)) && s.gate(f).state !== 'schaltet') : [], bends = (l: { f: Footprint[]; kind: string; drop: number }) => { const q = steers(l); return q.length > 0 && (l.drop > 0 || q.some(f => mayRegulate(s.gate(f)))) }
  const feed = (from: number, v: number, l = linksOf(s)) => { const todo: [number, number][] = [[from, v]], seen = new Set([from]); for (const [n, u] of todo) { if (nominal(n) === undefined) volts.set(n, u); for (const x of l(n)) if (!seen.has(x.to) && x.kind !== 'intern') { seen.add(x.to); if (nominal(x.to) === undefined && (upTo.has(n) || bends(x))) upTo.add(x.to); todo.push([x.to, (nominal(n) ?? u) - Math.sign(u) * Math.min(x.drop, Math.abs(u) / 2)]) } } }
  for (const z of s.zeners) volts.set(z.out, z.v)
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
  const chipMemo = new Map<Footprint, { typ: number; hi: number; from: string; trust: Trust; /** Ausgänge, deren Last nicht bekannt ist: zusätzlich höchstens (A) */ more: number; /** Ausgang ohne belegte Grenze */ blind?: boolean } | undefined>()
  const DRIVE = /^(HO|LO|HOUT|LOUT|OUT[AB12]?|OUTPUT[AB]|G[HL][A-C]?|[HLU]GATE|DRV[HL]|[TB]G)\d?$/
  /** Stromaufnahme eines Bausteins an seiner Versorgung u: Eigenbedarf, dazu die Gate-Ladung der Transistoren, die er treibt (Qg · f, 60 nC und 100 kHz, wo nichts bekannt ist) */
  const chip = (f: Footprint, u: number) => {
    if (!chipMemo.has(f)) {
      const text = s.text(f), n = catalogNote(f), d = icDraw(text, n?.category), pin = d?.sure ? undefined : dcdcOf(text), data = c.data(f)?.pTyp, fets = [...new Set(c.nets(f).filter(x => role(f, x).some(r => DRIVE.test(r))).flatMap(x => rough.gates(x)))]
      const qf = (hi: boolean) => fets.reduce((k, q) => k + (catalogLimits(q)?.qg ?? 60) * 1e-9 * (hi ? catalogLimits(q)?.qg ? 1.25 : 2 : 1) * (rough.clocked.get(q)?.hz ?? (hi ? 2e5 : 1e5)), 0)
      const open = c.isIC(f) && rough.openOut(f) !== undefined ? Math.min(d?.out ?? 0.2, 0.2, 1 / Math.max(1, u)) : 0
      chipMemo.set(f, d && !pin ? { typ: d.typ / 1000 + qf(false), hi: d.max / 1000 + qf(true), from: `${d.what}${fets.length ? `, dazu die Gate-Ladung von ${fets.length} Transistor${fets.length > 1 ? 'en' : ''}` : ''}`, trust: 'richtwert', more: open + (d.proven ? 0 : d.max / 1000), ...(!d.sure && c.isIC(f) && rough.openOut(f) !== undefined && fets.length === 0 ? { blind: true } : {}) } : data && u > 0.5 ? { typ: data / u, hi: 2 * data / u, from: 'typische Leistung aus der Bauteildatenbank', trust: 'richtwert', more: open + 2 * data / u } : undefined)
    }
    return chipMemo.get(f)
  }
  const supplies = new Map<Footprint, number | undefined>()
  /** Netz, an dem ein Baustein seinen Eigenbedarf zieht: das mit den meisten Versorgungsanschlüssen, sonst das höchste */
  const home = (f: Footprint) => { if (!supplies.has(f)) supplies.set(f, c.nets(f).filter(n => !c.gnd(n) && (vOf(n) ?? 0) >= 0 && role(f, n).some(s.supply)).sort((a, b) => role(f, b).filter(s.supply).length - role(f, a).filter(s.supply).length || (vOf(b) ?? 0) - (vOf(a) ?? 0))[0]); return supplies.get(f) }
  const stageParts = new Set<Footprint>([...s.regs, ...s.ics, ...s.chargers, ...s.opaque, ...s.trafos, ...s.leds, ...s.zeners.map(x => ({ f: x.d })), ...s.arrays.map(x => ({ f: x.f[0] }))].map(x => x.f))

  // ---------- eine Rechnung in einer Annahme: erwartet, kleinster oder größter Strom
  const loads = new Map<number, PlugRow>(); for (const r of rows) if (r.role === 'last' && r.kind !== 'fahne' && r.kind !== 'kontakt') for (const n of r.nets) loads.set(n, r)
  const srcNets = new Set(sources.flatMap(r => r.nets)), W = waysOf(s, n => isSupplyNet(s, n) || volts.has(n) && !c.gnd(n)), stageLoss = new Map<string, { title: string; refs: string[]; l: number[] }>(), duty: Record<string, number> = {}, idle: Record<string, number> = {}, fets: Record<string, number> = {}, diodes: Record<string, number> = {}, drops: Record<string, number> = {}, zeners: PowerTree['zeners'] = {}
  /** Last am Stecker f im Netz n (A), soweit der Nutzer sie nennt */
  const plugLoad = (U: number) => (f: Footprint, n: number): number | undefined => {
    const l = rows.filter(r => r.nets.includes(n) && r.refs.includes(f.ref)), r = l.find(x => x.role === 'last') ?? l[0]; if (!r) return undefined
    if (r.role === 'masse' || r.role === 'signal') return r.role === r.guess && r.role === 'signal' ? undefined : 0
    if (r.role === 'quelle') return undefined
    const q = scaled(input(r), share); if (!hasLoad(q)) return undefined
    // Eine Zeile für mehrere Anschlussteile: Der Wert gilt einmal, am ersten
    if (r.kind === 'fahne' && q.amps !== 0 && q.watts !== 0 && r.refs[0] !== f.ref) return 0
    used.add(r.key); reached.add(r); return q.amps ?? (q.watts !== undefined ? q.watts / Math.max(U, 0.5) : U / q.ohm! * (q.load ?? 1))
  }
  const reached = new Set<PlugRow>(), partW = (f: Footprint) => s.isPlug(f) || s.lug(f) ? undefined : said('#' + f.ref), ratedSay = (f: Footprint) => { const q = ratedOf(f.value); return [q.volts && `${de(q.volts)} V`, q.amps && ampSay(q.amps), q.watts && wattSay(q.watts)].filter(Boolean).join(', ') }
  /** negativer Versorgungsanschluss eines Bausteins, dessen Eigenbedarf an der positiven Schiene steht */
  const negOf = (f: Footprint, n: number) => (vOf(n) ?? 0) < 0 && role(f, n).some(r => /^(V-|VEE|VSS|-V\w*|VS-|VNEG|V[NDM]|COM|GND\w*|PGND|SUB|EP|PAD)$/.test(r))
  let trial: { row: PlugRow; amps: number } | undefined, fill: { net: number; amps: number } | undefined
  // ---------- Quellen, die auch aufnehmen: Akku und Speicherkondensator ziehen Strom, sobald eine andere Versorgung an ihre Schiene kommt
  const sinkOf = new Map(sources.flatMap(r => r.nets.map(n => [n, r] as const)))
  const cell = (r: PlugRow) => r.kind === 'akku' || r.refs.some(x => { const f = c.parts.find(y => y.ref === x); return !!f && /AKKU|BATT|LI-?(ION|PO)|LIFEPO|BLEI|SUPERCAP|NIMH/i.test(`${f.value} ${f.descr ?? ''}`) }) || r.nets.some(n => /(^|[_+])V?_?(BAT|BATT|AKKU|CELL)(?![A-Z])/i.test(name(n)))
  /** Fließt aus einer Schiene mit vt Volt Strom in die Quelle an Netz n? Ein Akku lädt schon ab seiner leeren Spannung, ein Netzteil nimmt nur bei höherer Spannung etwas auf */
  const sinks = (n: number, vt: number) => { const r = sinkOf.get(n), v = r?.volts?.nom; return !!r && vt > 0 && (cell(r) ? v === undefined || vt > 0.9 * Math.min(v, r.volts!.min) : v !== undefined && vt > v + 0.5) }
  /** Lässt der Durchgang Strom von a nach b, während a speist? Diode immer, ein Transistor über seine Körperdiode oder wenn ein Signal ihn schaltet; ein Gate an der anderen Versorgung sperrt ihn (Quellenumschaltung) */
  /** Spannung am regelnden Transistor. Volle Spannung an der Last ist oft nur ihr Nennwert: Spricht die Ansteuerung für Linearbetrieb, belegt das keinen Schalter */
  const spare = (f: Footprint, v: number) => { if (v >= 0.05 || !mayRegulate(s.gate(f))) drops[f.ref] = v }
  const passes = (l: { f: Footprint[]; kind: string }, a: number) => l.kind !== 'transistor' || l.f.some(f => { if (!/^(Q|T)$/.test(prefix(f))) return true; const p = fetChannel(c, f) === 'P', body = role(f, a).some(r => p ? /^(D|DRAIN)\d?$/.test(r) : /^(S|SOURCE)\d?$/.test(r)), g = s.gate(f); return body || !isFet(c, f) || !g.other && (!g.fixed || !c.nets(f).some(n => role(f, n).some(r => /^(G|GATE)\d?$/.test(r)) && at(n).some(x => c.nets(x).some(m => m !== n && !c.gnd(m) && !c.nets(f).includes(m) && (vOf(m) ?? 0) > 0)))) })
  const input = (r: PlugRow): PlugInput => trial?.row === r ? { amps: trial.amps } : r.input
  const what = (r: PlugRow) => `${r.refs.join(', ')} ${r.title}`

  /** Eine Last an einem geschalteten Ausgang, deren andere Seite an keinem gemeinsamen Stecker liegt, hängt vermutlich an der einzigen Versorgung */
  const plus = sources.filter(r => (r.volts?.nom ?? 1) > 0), backOf = (r: PlugRow) => r.back ?? (plus.length === 1 ? plus[0].nets[0] : undefined)

  function solve(src: PlugRow, mode: Mode, v0: number): { d: Draw; flows: Map<number, NetFlow> } {
    const V = new Map<number, number>(), sag = new Map<number, number>(), flows = new Map<number, NetFlow>(), seen = new Set<number>(), done = new Set<unknown>()
    const u = (n: number, d = 0) => c.gnd(n) ? 0 : V.get(n) ?? vOf(n) ?? d, pick = (x: Span3) => x[mode]
    const flow = (n: number) => { let f = flows.get(n); if (!f) flows.set(n, f = { net: n, amps: 0, lo: 0, hi: 0, eff: 0, complete: true, why: [], ins: [], outs: [] }); return f }
    const put = (list: Term[], refs: string[], amps: number) => { if (amps > 0) for (const r of new Set(refs)) list.push({ ref: r, amps: amps / new Set(refs).size }) }
    const out = (n: number, refs: string[], amps: number) => put(flow(n).outs, refs, amps), into = (n: number, refs: string[], amps: number) => put(flow(n).ins, refs, amps)
    /** Strom in einem Netz, das keine Schiene ist (Schaltknoten, Wicklung, Lastleitung) */
    const single = (n: number, eff: number, ins: string[], outs: string[], open: string[] = [], mean = eff) => { const f = flow(n); f.amps += mean; f.eff += eff; f.why.push(...open); if (open.length) f.complete = false; into(n, ins, eff); out(n, outs, eff) }
    /** Weitere Teile an einer Lastleitung: Was keinen belegten kleinen Strom hat, macht auch die Leitung und die Schiene davor zum Mindestwert */
    let here: Draw | undefined
    const stray = (n: number, known: string[], eff: number, bridge = false) => { const l = at(n).filter(x => !known.includes(x.ref) && !s.isPlug(x) && !(c.isIC(x) && (bridge || W.small(x, n)))).map(x => W.way(x, n, v0, plugLoad(Math.abs(v0)), partW, m => seen.has(m))), b = [...new Set(l.flatMap(x => [...x.bad]))].filter(x => !s.isPlug(x) && !known.includes(x.ref) && !(bridge && c.isIC(x))), more = l.reduce((k, x) => k + x.max + [...x.rated.values()].reduce((q, a) => q + a, 0), 0); if (!b.length && more <= 0.1 * eff + 0.03) return; const why = b.length ? s.lug(b[0]) ? `${b[0].ref} an ${name(n)}: nicht angegeben, ob dort eine Leitung hängt` : `${b[0].ref} (${s.typ(b[0])}) an ${name(n)}: Strom dieses Teils nicht bekannt` : `an ${name(n)} fließt weiterer Strom, höchstens ${ampSay(more)}`; const f = flow(n); f.complete = false; f.why.push(why); here?.open.push(why) }
    /** Rückstrom nach Masse, dort sammelt ihn ground() ein */
    const back: { net: number; refs: string[]; amps: number; ac2: number }[] = [], ret = (n: number | undefined, refs: string[], amps: number, eff = amps) => { if (n !== undefined && amps) back.push({ net: n, refs, amps, ac2: Math.max(0, eff * eff - amps * amps) }) }
    /** Rückleitung eines Wandlers: Den Strom seiner Lasten holt er an seiner Masse wieder ab, zur Klemme fließt nur, was er selbst aufnimmt */
    const convRet = (g: number | undefined, refs: string[], since: number, i: number, eff = i) => { if (g === undefined) return; const own = domain(g), r = back.slice(since).reduce((k, x) => k + (own.has(x.net) ? x.amps : 0), 0); ret(g, refs, i - r, Math.sqrt((i - r) ** 2 + Math.max(0, eff * eff - i * i))) }
    const gMemo = new Map<number, Set<number>>(), domain = (g: number) => { let m = gMemo.get(g); if (!m) { m = new Set([g]); for (const x of m) for (const l of gLinks(x)) m.add(l.to); gMemo.set(g, m) } return m }
    const plugsAt = (l: number[]) => [...new Set(l.flatMap(n => s.plugs(n).map(f => f.ref)))]
    const node = (kind: NodeKind, title: string, refs: string[], net: number, i: number, watts: number, from: string, trust: Trust, x: Partial<TreeNode> = {}): TreeNode => ({ kind, title, refs, net, volts: u(net), amps: i, lo: i, hi: i, watts, from, trust, children: [], ...x })
    const add = (d: Draw, i: number, n: TreeNode | undefined, useful: number, lost = 0, ac2 = 0) => { d.i += i; d.ac2 += ac2; d.useful += useful; d.lost += lost; if (n) d.nodes.push(n) }
    const loss = (key: string, title: string, refs: string[], w: number) => { const l = stageLoss.get(key) ?? { title, refs, l: [] }; l.l.push(w); stageLoss.set(key, l) }
    /** Hinter dieser Stelle ist Strom offen oder nicht bekannt: Der Wert ist ein Mindestwert, wie an der Quelle */
    const vague = (o: Draw) => o.open.length > 0 || o.unk > Math.max(0.1 * o.i, SMALL)
    /** Ausgang einer Stufe auf ihren Eingang umrechnen; ist der größte Ausgangsstrom bekannt, begrenzt er auch das Unbekannte dahinter */
    const convert = (d: Draw, o: Draw, k: number, max: number | undefined): number => {
      const cap = (x: number) => max !== undefined ? Math.min(x, max) : x, i = cap(o.i), cut = o.i ? i / o.i : 1; d.useful += o.useful * cut; d.lost += o.lost * cut
      if (o.open.length && max !== undefined) d.unk += Math.max(0, max - i) * k; else { d.open.push(...o.open); d.unk += Math.min(o.unk, max !== undefined ? Math.max(0, max - i) : Infinity) * k }
      return i
    }

    /** Liefert ein Stützkondensator an diesem Netz den Pulsstrom? Richtwert: 1,5 µF je Ampere, das sind bei 300 kHz rund 0,5 V Welligkeit */
    const bulk = (n: number, ac: number) => at(n).filter(f => /^(C|EC|CE)$/.test(prefix(f)) && c.nets(f).some(m => m !== n && s.low(m))).reduce((k, f) => k + (faradOf(f) ?? (prefix(f) === 'C' ? 0 : 1)), 0) >= Math.max(0.9e-6, 1.5e-6 * Math.sqrt(ac))
    /** Alles, was aus dieser Schiene Strom zieht. via = Teile, durch die der Strom hereinkommt */
    const rail = (n: number, v: number, via: string[], soft = 0, ref?: number): Draw => {
      if (seen.has(n)) return none()
      seen.add(n); if (!V.has(n)) V.set(n, ref !== undefined && vOf(n) !== undefined ? u(ref) + vOf(n)! - vOf(ref)! : vOf(n) ?? v); sag.set(n, soft)
      const d = none(), U = Math.abs(u(n) - (ref !== undefined ? u(ref) : 0)), small: TreeNode[] = []
      const acc = new Set(via), outer = here; here = d
      /** Wechselanteil, den die Stützkondensatoren an diesem Netz liefern: Er fließt hier, aber nicht mehr davor */ let local = 0
      const take = (i: number, refs: string[], ac = 0) => { refs.forEach(r => acc.add(r)); out(n, refs, Math.sqrt(i * i + ac)) }
      const take2 = (i: number, f: Footprint) => out(n, [f.ref], i)
      const mark = (...l: (Footprint | undefined)[]) => l.forEach(f => f && acc.add(f.ref))
      // Akku oder zweite Quelle an dieser Schiene: Was hineinfließt, gehört zur Last der Quelle, die gerade gerechnet wird
      const sink = sinkOf.get(n), way = sink && sink !== src && sinks(n, u(n) > 0 && V.get(n) !== undefined && !s.regs.some(r => r.out === n) ? Math.max(v, u(n)) : u(n) || v) ? sink : undefined
      if (way) {
        const key = '>' + board.nets[n], own = board.plugs?.[key] ?? board.plugs?.['>' + name(n)], a = own?.amps ?? (fill?.net === n ? fill.amps : undefined), who = way.refs.join(', '), bat = cell(way), title = bat ? `${way.title === 'Akku' ? 'Akku' : `Akku an ${who}`} laden` : `Strom in ${who} hinein`; if (own) used.add(own === board.plugs?.[key] ? key : '>' + name(n)); way.refs.forEach(r => acc.add(r))
        if (a === undefined) {
          d.open.push(`${who}: ${bat ? 'Ladestrom' : 'Strom in diese Quelle hinein'} nicht bekannt`); d.nodes.push(node('last', title, way.refs, n, 0, 0, 'Ladestrom nicht angegeben, nicht eingerechnet', 'fehlt', { least: true }))
          if (!questions.some(q => q.key === key)) questions.push({ key, text: bat ? `Mit welchem Strom wird der Akku an ${who} höchstens geladen?` : `An ${who} liegt schon eine Versorgung, und von ${src.refs.join(', ')} kommt eine höhere Spannung an. Welcher Strom fließt dort höchstens hinein?`, units: ['amps'], why: `${src.refs.join(', ')} speist auch ${name(n)}` })
        } else if (a > 0) { add(d, a, node('last', title, way.refs, n, a, a * U, own ? `Ladestrom ${ampSay(a)}` : `Rest aus dem Höchststrom von ${src.refs.join(', ')}`, own ? 'eingabe' : 'gerechnet'), a * U); take(a, way.refs); ret(way.refs.flatMap(r => c.nets(c.parts.find(f => f.ref === r)!)).find(c.gnd), way.refs, a) }
      }
      // Speicherkondensator: Beim Laden fließt minutenlang Strom, über einen Widerstand höchstens U / R
      for (const f of at(n)) {
        const direct = /^(C|EC|CE)$/.test(prefix(f)) && superCap(f), R = /^R/.test(prefix(f)) ? ohmOf(f) : undefined, far = (R ?? 9) < 1 ? [] : c.far(f, n), store = direct ? f : R && far.length === 1 && !c.gnd(far[0]) ? at(far[0]).find(x => /^(C|EC|CE)$/.test(prefix(x)) && superCap(x)) : undefined; if (!store || done.has(store)) continue
        const foot = direct && far.length === 1 && !c.gnd(far[0]) ? at(far[0]).filter(x => /^R/.test(prefix(x)) && c.far(x, far[0]).some(c.gnd)).map(ohmOf).find(Boolean) : undefined, r = R || foot, key = `#${store.ref}`, own = said(key, 'amps'), i = own ?? (r ? U / r : undefined); done.add(store); mark(f)
        if (i === undefined) { d.open.push(`${store.ref} (${s.typ(store)}): Ladestrom nicht bekannt`); d.nodes.push(node('last', `${store.ref} (${s.typ(store)}) laden`, [store.ref], n, 0, 0, 'Ladestrom nicht angegeben, nicht eingerechnet', 'fehlt', { least: true })); if (!questions.some(q => q.key === key)) questions.push({ key, text: `Mit welchem Strom wird ${store.ref} (${s.typ(store)}) höchstens geladen?`, units: ['amps'], why: 'Ein Speicherkondensator zieht beim Laden minutenlang so viel, wie die Versorgung hergibt' }) }
        else { add(d, i, node('last', `${store.ref} (${s.typ(store)}) laden`, [store.ref], n, i, i * U, own !== undefined ? `Ladestrom ${ampSay(i)}` : `höchstens ${de(U)} V durch ${de(r!)} Ω, zu Beginn des Ladens`, own !== undefined ? 'eingabe' : 'gerechnet'), i * U); take(i, [f.ref]); if (!direct) single(far[0], i, [f.ref], [store.ref]); ret(c.nets(store).find(c.gnd) ?? src.refs.flatMap(r => c.nets(c.parts.find(x => x.ref === r)!)).find(c.gnd), [store.ref], i) }
      }
      // Endstufen aus Einzeltransistoren: beide Schienen einer Brücke führen denselben Strom
      for (const b of s.bridges) if (b.top === n || !s.low(b.bot) && b.bot === n) {
        b.legs.forEach(l => mark(...(b.top === n ? l.ups : l.los)))
        const upper = b.top === n, span = Math.abs(u(b.top) - (s.low(b.bot) ? 0 : u(b.bot))), row = loads.get(b.legs[0].out), g = row && { row, ...stageLoad(row, b.kind === 'halb' && !s.low(b.bot) ? 'einzel' : b.kind === 'halb' ? 'gleich' : row.kind === 'ton' ? 'ton' : b.kind === 'dreh' ? 'dreh' : 'motor', span * (1 - (mode === 1 ? 0 : sag.get(b.top) ?? 0) * (mode === 2 ? 0.5 : 1)), span, row.kind === 'ton' ? ETA.ton : b.kind === 'dreh' ? ETA.dreh : ETA.motor) }
        const refs = b.legs.flatMap(l => (upper ? l.ups : l.los).map(f => f.ref)); if (!g) { d.open.push(`${refs[0]}: Der Ausgang der Brücke gilt laut Eingabe nicht als Last`); continue }
        if (!g.ok) { if (g.why) d.open.push(g.why); d.nodes.push(node(upper ? 'stufe' : 'rest', upper ? stageName(b.kind, row!) : `Gegenseite: ${stageName(b.kind, row!)}`, refs, n, 0, 0, g.why ?? 'nichts angeschlossen', g.why ? 'fehlt' : 'eingabe', g.why ? { least: true } : {})); continue }
        const i = g.top, w = i * U, ac = g.pulse ? 0.5 * i * i : b.kind === 'dreh' ? 0.0915 * g.load * g.load : 0
        const part = upper ? g.p * (s.low(b.bot) ? 1 : U / span) : g.p * U / span, lost = w - part
        const child = node('last', row!.title, row!.refs, b.legs[0].out, g.load, g.p, g.from, 'eingabe', { volts: undefined })
        add(d, i, node('stufe', upper ? stageName(b.kind, row!) : `Gegenseite: ${stageName(b.kind, row!)}`, upper ? b.legs.flatMap(l => [...l.ups, ...l.los].map(f => f.ref)) : refs, n, i, w, `${de(g.p)} W an der Last durch Wirkungsgrad ${pct(g.eta)}`, 'geschaetzt', { eta: g.eta, loss: lost, ...(ac ? { eff: Math.sqrt(i * i + ac) } : {}), children: upper ? [child] : [] }), part, lost, g.pulse ? ac : 0); if (!g.pulse) local += ac
        take(i, refs, ac)
        if (upper) {
          loss(`b${n}`, stageName(b.kind, row!), b.legs.flatMap(l => [...l.ups, ...l.los, ...(l.coil ? [l.coil] : [])].map(f => f.ref)), g.p * (1 / g.eta[mode] - 1))
          b.legs.forEach((l, k) => {
            const mid = [...l.ups, ...l.los].map(f => f.ref), pl = s.plugs(l.out).map(f => f.ref), first = k % 2 === 0
            if (l.coil) { single(l.mid, g.load, first ? mid : [l.coil.ref], first ? [l.coil.ref] : mid); single(l.out, g.load, first ? [l.coil.ref] : pl, first ? pl : [l.coil.ref]) } else single(l.mid, g.load, first ? mid : pl, first ? pl : mid)
            if (mode === 0) for (const f of [...l.ups, ...l.los]) { fets[f.ref] = g.load; if (g.pulse || b.kind === 'dreh') { duty[f.ref] = 0.5; continue } const on = k === 0 ? l.ups.includes(f) : l.los.includes(f); duty[f.ref] = on ? 1 : 0; if (!on) idle[f.ref] = 1 }
            stray(l.out, [...mid, ...(l.coil ? [l.coil.ref] : [])], g.load, true); if (l.coil) stray(l.mid, [...mid, l.coil.ref], g.load, true)
            const gr = s.ground(l.bot); if (gr) { const shared = b.legs.every(x => x.bot === l.bot), eff = b.kind === 'dreh' ? shared ? Math.sqrt(i * i + ac) / b.legs.length : g.load / Math.SQRT2 : Math.sqrt(i * i + ac) / (shared ? b.legs.length : 1); if (gr.via.length) single(l.bot, eff, l.los.map(f => f.ref), gr.via.map(f => f.ref), [], i / b.legs.length); const refs = gr.via.length ? gr.via.map(f => f.ref) : l.los.map(f => f.ref); if (!shared) ret(gr.net, refs, i / b.legs.length, eff); else if (k === 0) ret(gr.net, refs, i, Math.sqrt(i * i + ac)) }
          })
        }
      }
      // Endstufen im Baustein und Klasse AB aus Einzeltransistoren
      for (const x of s.ics) if (x.inp === n || x.neg === n) {
        const upper = x.inp === n, other = upper ? x.neg : x.inp, un = x.neg === undefined ? 0 : Math.abs(u(x.neg)), parts = x.push ? [x.push.up, x.push.lo, ...x.push.ups, ...x.push.los] : [x.f], me = x.push ? upper ? x.push.up : x.push.lo : x.f, all = [...parts.map(f => f.ref), ...x.pairs.flatMap(p => p.coils.map(q => q.ref))]; mark(me)
        const quiet = pick(IDLE[x.ab ? 'ab' : x.pairs[0].kind === 'motor' ? 'motor' : U >= 8 ? 'd' : 'klein'])
        add(d, quiet, node('verbraucher', `${x.name}, Ruhestrom`, [me.ref], n, quiet, quiet * U, `Ruhestrom ${x.ab ? 'einer linearen Endstufe' : 'des Bausteins'}, Richtwert`, 'richtwert'), 0, quiet * U); take(quiet, [me.ref]); loss(`q${x.f.ref}${upper ? '' : '-'}`, `Ruhestrom ${x.name}`, parts.map(f => f.ref), quiet * U); if (upper) ret(c.nets(me).find(c.gnd), [me.ref], quiet)
        for (const m of upper ? x.loose : []) { const l = at(m).filter(q => q !== x.f).map(q => W.way(q, m, U, plugLoad(U), partW)), b = [...new Set(l.flatMap(q => [...q.bad]))]; if (b.length) d.open.push(`${b[0].ref} (${s.typ(b[0])}) an ${name(m)}, einem Ausgang von ${x.name}: Strom nicht bekannt`); else for (const q of l) for (const [f, a] of q.rated) add(d, a, node('last', f.ref, [f.ref], m, a, a * U, `am Ausgang von ${x.name}, Nennwert`, 'richtwert'), a * U) }
        x.pairs.forEach((p, nr) => {
          const row = loads.get(p.outs[0]); if (!row) { d.open.push(`${x.name}: Der Ausgang gilt laut Eingabe nicht als Last`); return }
          const wire = (load: number) => { if (upper) p.outs.forEach((o, k) => { const pl = s.plugs(o).map(f => f.ref), co = p.coils[k], first = k === 0, src = x.push ? [...x.push.ups, ...x.push.los].map(f => f.ref) : [], from = src.length ? src : parts.map(f => f.ref); if (co && p.pins[k] !== o) { single(p.pins[k], load, first ? from : [co.ref], first ? [co.ref] : from); single(o, load, first ? [co.ref] : pl, first ? pl : [co.ref]) } else single(o, load, first ? from : pl, first ? pl : from); stray(o, [...all], load, true) }) }
          const bad = (why?: string) => { if (why) d.open.push(why); d.nodes.push(node('stufe', `${x.name}, ${row.refs.join(', ')}`, [me.ref], n, 0, 0, why ?? 'nichts angeschlossen', why ? 'fehlt' : 'eingabe', why ? { least: true } : {})) }
          if (x.ab) {
            const q = scaled(input(row), share); use(row); if (!hasLoad(q)) return bad(`${what(row)}: Last nicht angegeben`); if (q.amps === 0 || q.watts === 0) return bad()
            if (!U || other !== undefined && vOf(other) === undefined) return bad(`${what(row)}: Spannung der Endstufe nicht bekannt`)
            const g = classAB({ up: Math.abs(u(x.inp)), un, btl: p.outs.length > 1, m: pick(M), ohm: q.ohm, watts: q.watts, amps: q.amps, load: q.load }); if (!g) return bad()
            const i = g.avg, ac = g.eff * g.eff - i * i, part = un ? g.p / 2 : g.p
            add(d, i, node('stufe', `${un && !upper ? 'Gegenseite: ' : ''}Verstärker ${x.name}`, parts.map(f => f.ref), n, i, i * U, `Klasse AB, Scheitel ${de(g.peak)} V: Mittelwert Û/(π·R)${p.outs.length > 1 ? ' mal 2' : ''}, Verlust ist der Rest`, 'gerechnet', { loss: i * U - part, eff: g.eff, children: upper ? [node('last', row.title, row.refs, p.outs[0], g.load, g.p, `${sayLoad(q)}, Sinuston bei ${q.load !== undefined ? 'dieser' : 'voller'} Aussteuerung`, 'eingabe', { volts: undefined })] : [] }), part, i * U - part, ac)
            take(i, [me.ref], ac); if (upper) { loss(`i${x.f.ref}.${nr}`, `${x.name}`, parts.map(f => f.ref), g.loss); wire(g.load); } const pg = s.plugs(p.outs[0]).flatMap(c.nets).find(c.gnd), mg = c.nets(x.push ? x.push.lo : x.f).find(c.gnd) ?? pg; if (un || upper) ret(un ? pg : mg, un ? s.plugs(p.outs[0]).map(f => f.ref) : [x.push ? x.push.lo.ref : x.f.ref], i)
            if (x.push) { const rs = upper ? x.push.ups : x.push.los, e = upper ? x.push.upNet : x.push.loNet; if (rs.length) { single(e, g.eff, upper ? [me.ref] : rs.map(f => f.ref), upper ? rs.map(f => f.ref) : [me.ref], [], i); if (mode === 0) duty[me.ref] = 1 } }
            return
          }
          if (!upper) return
          // Schrittmotortreiber zerhacken den Strangstrom: Aus der Versorgung kommt nur, was Kupfer und Mechanik brauchen. Erwartet zwei Drittel des Strangstroms je Motor, also ein Drittel je Strang (Richtwert); höchstens der volle Strangstrom
          const step = p.kind === 'motor' && x.pairs.length === 2 && STEPPER.test(s.text(x.f)), e = p.kind === 'motor' ? ETA.motor : ETA.tonIc, g0 = stageLoad(row, p.kind === 'motor' ? 'motor' : p.outs.length > 1 ? 'ton' : 'einzelGnd', U * (1 - soft), U, e); if (!g0.ok) return bad(g0.why)
          const k = step ? pick([1 / 3, 0.05, 1]) : 1, g = { ...g0, p: g0.p * k, top: g0.top * k, from: step ? `${g0.from.replace(/, dauernd voll durchgeschaltet$/, '')} je Strang; aus der Versorgung kommt übliche Leistung eines Schrittmotors (Richtwert)` : g0.from }, i = g.top, ac = g.pulse ? 0.5 * i * i : 0
          add(d, i, node('stufe', `${p.kind === 'ton' ? 'Verstärker' : 'Treiber'} ${x.name}`, [x.f.ref], n, i, i * U, `${de(g.p)} W an der Last durch Wirkungsgrad ${pct(g.eta)}`, 'geschaetzt', { eta: g.eta, loss: i * U - g.p, ...(ac ? { eff: Math.sqrt(i * i + ac) } : {}), children: [node('last', row.title, row.refs, p.outs[0], g.load, g.p, g.from, 'eingabe', { volts: undefined })] }), g.p, i * U - g.p, ac)
          take(i, [x.f.ref], ac); loss(`i${x.f.ref}.${nr}`, `${x.name} (${x.f.ref})`, [x.f.ref, ...p.coils.map(q => q.ref)], i * U - g.p); ret(c.nets(x.f).find(c.gnd), [x.f.ref], i); wire(g.load)
        })
      }
      // Übertrager: Mehrere an denselben Schienen teilen sich die Leistung
      for (const t of s.trafos) {
        if (t.inp !== n || done.has(t)) continue
        const start0 = back.length, mine = s.trafos.filter(x => x.inp === n && x.rails.some(r => t.rails.some(q => q.net === r.net))); mine.forEach(x => done.add(x))
        const rails = [...new Map(mine.flatMap(x => x.rails).map(r => [r.net, r])).values()], e = ETA[t.kind], lack = rails.filter(r => !r.aux && vOf(r.net) === undefined), title = `${t.kind === 'gegentakt' ? 'Gegentaktwandler' : t.kind === 'sperr' ? 'Sperrwandler' : 'Brückenwandler'} ${mine.map(x => x.f.ref).join(' und ')}`
        mark(...mine.map(x => x.f), ...mine.flatMap(x => x.fets)); const sw = said(`#${t.f.ref}`)
        if (lack.length && sw === undefined) { ask(`#${t.f.ref}`, `Welche Leistung gibt ${title} an ${lack.map(r => name(r.net)).join(' und ')} höchstens ab?`, `${t.ratio ? '' : 'Das Windungsverhältnis steht nicht im Wert des Übertragers, '}die Spannung dieser Schiene ist nicht bekannt`); d.open.push(`${title}: Leistung nicht bekannt`); d.nodes.push(node('stufe', title, mine.map(x => x.f.ref), n, 0, 0, 'Spannung der Ausgangsschiene nicht bekannt', 'fehlt', { least: true })); continue }
        const loose = [...new Set(mine.flatMap(x => [...x.ends, ...x.rails.flatMap(r => r.ends), x.low]))].flatMap(k => at(k).filter(f => s.lug(f) && plugLoad(U)(f, k) === undefined))
        const kids: TreeNode[] = []; let pOut = 0, open: string[] = loose.length ? [`${loose[0].ref}${loose.length > 1 ? ` und ${loose.length - 1} weitere` : ''}: nicht angegeben, ob dort eine Leitung hängt`] : [], unkW = 0, useful = 0, lost = 0, ac = 0
        if (lack.length) { pOut = useful = sw!; kids.push(node('last', `Schiene ${lack.map(r => name(r.net)).join(', ')}`, [], lack[0].net, 0, pOut, 'Leistung eingetragen', 'eingabe', { volts: undefined })) }
        else {
          // Ungeregelt sinkt die Schiene mit der Last: Verlust ist hier vor allem Spannungsabfall, im Scheitel des Tons das Doppelte des Mittels
          const aux = (r: Trafo['rails'][number]) => r.aux ? Math.abs((t.aux ?? 0) * U - 1.5) : undefined, loose = t.kind === 'gegentakt' && t.ratio !== undefined
          for (const r of rails) if (loose && !r.aux) V.set(r.net, r.sign * t.ratio! * U * pick(e))
          for (const r of rails) {
            const ds = mine.flatMap(x => x.rails.filter(q => q.net === r.net).flatMap(q => q.diodes)).filter((x, i, l) => l.indexOf(x) === i && (r.aux || !rails.some(q => q.aux && q.diodes.includes(x)))), refs = ds.filter(x => !r.aux ? s.trafos.some(q => q.rails.some(z => z.net === r.net && !z.aux && z.ends.some(k => c.nets(x).includes(k)))) : true).map(x => x.ref), o = rail(r.net, u(r.net), refs, loose && !r.aux ? 1 - pick(e) : 0, r.aux ? t.rails.find(x => x.sign < 0 && x !== r && x.diodes.some(d => r.ends.some(k => c.nets(d).includes(k))))?.net : undefined), w = Math.abs(aux(r) ?? u(r.net)); flow(r.net).rectified = true
            pOut += o.i * w; unkW += o.unk * w; open.push(...o.open); useful += o.useful; lost += o.lost; if (r.sign > 0 || !ac) ac = Math.max(ac, o.i ? o.ac2 / (o.i * o.i) : 0)
            kids.push(node('schiene', name(r.net), refs, r.net, o.i, o.i * w, r.aux ? 'Hilfswicklung nach dem Windungsverhältnis' : loose ? `${de(U)} V mal ${de(t.ratio!, 4)} (Windungen) mal Wirkungsgrad` : 'Spannung aus der Schaltung', 'gerechnet', { volts: r.aux ? w : u(r.net), children: o.nodes, ...(o.open.length ? { least: true } : {}), ...(o.ac2 ? { eff: Math.sqrt(o.i ** 2 + o.ac2) } : {}) }))
            for (const x of mine) for (const k of x.rails.find(q => q.net === r.net)?.ends ?? []) { const flat = x.kind === 'sperr', D = flat && x.ratio ? flybackDuty(U, w, x.ratio) : 0.5, eff = Math.sqrt(o.i * o.i + o.ac2) / mine.length * (flat ? 1 / Math.sqrt(1 - D) : 1 / Math.SQRT2), dd = x.rails.find(q => q.net === r.net)!.diodes.filter(z => c.nets(z).includes(k)).map(z => z.ref); single(k, eff, r.sign > 0 ? [x.f.ref] : dd, r.sign > 0 ? dd : [x.f.ref], [], o.i / mine.length / (flat ? 1 : 2)); if (flat && mode === 0) dd.forEach(z => { diodes[z] = o.i / mine.length / dd.length }) }
          }
        }
        const p = pOut / pick(e), i = U ? p / U : 0, ac2 = ac * i * i; add(d, i, node('stufe', title, mine.flatMap(x => [x.f.ref, ...x.fets.map(f => f.ref)]), n, i, p, `${wattSay(pOut)} an den Schienen durch Wirkungsgrad ${pct(e)}, Richtwert für diese Bauart`, 'geschaetzt', { eta: e, loss: p - pOut, ...(ac2 ? { eff: Math.sqrt(i * i + ac2) } : {}), children: kids, ...(open.length ? { least: true } : {}) }), useful, lost + p - pOut, ac2)
        d.open.push(...open); d.unk += U ? unkW / pick(e) / U : 0; loss(`t${t.f.ref}`, title, mine.flatMap(x => [x.f.ref, ...x.fets.map(f => f.ref), ...x.shunts.map(f => f.ref), ...x.rails.flatMap(r => r.diodes.map(z => z.ref))]), p - pOut)
        // Sperrwandler: Der Strom fließt nur im Tastgrad D, effektiv ist er um 1/√D größer (ohne Windungsverhältnis D = 0,45 angesetzt)
        const main = rails.find(r => !r.aux && r.sign > 0), D1 = t.kind === 'sperr' ? t.ratio && main && vOf(main.net) ? flybackDuty(U, Math.abs(u(main.net)), t.ratio) : 0.45 : 1, each = Math.sqrt((i * i + ac2) / D1) / mine.length; if (D1 < 1) local += i * i / D1 - i * i
        for (const x of mine) {
          out(n, [x.f.ref], each); if (x.kind === 'brücke') continue
          for (const k of x.ends) single(k, each / (x.ends.length > 1 ? Math.SQRT2 : 1), [x.f.ref], x.fets.filter(f => c.nets(f).includes(k)).map(f => f.ref), open.length ? open : [], i / mine.length / x.ends.length)
          if (!c.gnd(x.low)) single(x.low, each, x.fets.map(f => f.ref), x.shunts.map(f => f.ref), open.length ? open : [], i / mine.length); convRet(s.ground(x.low)?.net, x.shunts.length ? x.shunts.map(f => f.ref) : x.fets.map(f => f.ref), x === mine[0] ? start0 : back.length, i / mine.length, each)
        }
      }
      // Abwärtswandler aus Einzelteilen
      for (const l of s.bucks) if (l.top === n && !done.has(l)) {
        const start0 = back.length, same = s.bucks.filter(x => x.top === n && x.out === l.out); same.forEach(x => done.add(x))
        const vo = vOf(l.out), refs = same.flatMap(x => [...x.ups, ...x.los].map(f => f.ref)), key = `#${l.ups[0].ref}`, title = `Abwärtswandler ${same.map(x => x.coil!.ref).join(', ')}`, sw = said(key); mark(...same.flatMap(x => x.ups)); let po: number, o = none()
        if (vo === undefined) { if (sw === undefined) { ask(key, `Welche Leistung gibt der Wandler mit ${l.coil!.ref} an ${name(l.out)} höchstens ab?`, 'Seine Ausgangsspannung ist nicht bekannt'); d.open.push(`${title}: Leistung nicht bekannt`); d.nodes.push(node('stufe', title, refs, n, 0, 0, 'Ausgangsspannung nicht bekannt', 'fehlt', { least: true })); continue } po = sw; o.useful = sw }
        else { o = rail(l.out, vo, same.map(x => x.coil!.ref)); po = o.i * vo; same.forEach(x => single(x.mid, o.i / same.length, [...x.ups, ...x.los].map(f => f.ref), [x.coil!.ref], o.open)) }
        const p = po / pick(ETA.buck), i = p / U; add(d, i, node('stufe', title, refs, n, i, p, `${wattSay(po)} am Ausgang durch Wirkungsgrad ${pct(ETA.buck)}, Richtwert`, 'geschaetzt', { eta: ETA.buck, loss: p - po, children: vo === undefined ? [] : [node('schiene', name(l.out), [], l.out, o.i, po, 'Spannung aus der Schaltung', 'gerechnet', { children: o.nodes, ...(vague(o) ? { least: true } : {}) })], ...(vague(o) ? { least: true } : {}) }), o.useful, o.lost + p - po); d.open.push(...o.open); d.unk += vo ? o.unk * vo / pick(ETA.buck) / U : 0; const D = vo !== undefined ? Math.min(1, vo / U) : 0.5, io = vo ? o.i : 0; if (mode === 0) for (const x of same) { [...x.ups, ...x.los].forEach(f => { fets[f.ref] = io / same.length }); x.ups.forEach(f => { duty[f.ref] = D }); x.los.forEach(f => { duty[f.ref] = 1 - D }) }
        const ac = Math.max(0, io * io * D - i * i); local += ac; take(i, same.flatMap(x => x.ups.map(f => f.ref)), ac); loss(key, title, refs, p - po)
        convRet(s.ground(l.bot)?.net, same.flatMap(x => x.los.map(f => f.ref)), start0, i)
      }
      // Regler, Netzteile, Wandlermodule
      for (const r of s.regs) {
        if (r.inp !== n && r.inp2 !== n || done.has(r)) continue; done.add(r); const start0 = back.length; mark(r.f, ...(r.kind === 'aufwärts' || r.kind === 'aufab' ? [r.coil] : []))
        const body = [r.f, ...(r.diode ? [r.diode] : []), ...(r.shunts ?? [])]
        if (r.cc) {
          const i = r.cc.amps, title = `Stromquelle ${r.f.ref} (${r.text})`; add(d, i, node('stufe', title, [r.f.ref, r.cc.r.ref], n, i, i * U, `hält ${ampSay(i)} fest: 1,25 V über ${r.cc.r.ref}`, 'gerechnet'), i * U); take(i, [r.f.ref])
          seen.add(r.out); single(r.out, i, [r.f.ref], [r.cc.r.ref]); const to = at(r.cc.net).filter(f => f !== r.f && f !== r.cc!.r && !/^C/.test(prefix(f))).map(f => f.ref); if (to.length) single(r.cc.net, i, [r.cc.r.ref], to); ret(s.plugs(r.cc.net).flatMap(c.nets).find(c.gnd) ?? c.nets(c.parts[0]).find(c.gnd), to, i); continue
        }
        const vo = ref !== undefined && vOf(r.out) !== undefined ? Math.abs(vOf(r.out)! - vOf(ref)!) : Math.abs(vOf(r.out) ?? r.v ?? 0), step = r.kind !== 'linear' && r.kind !== 'ladungspumpe', title = `${NAME[r.kind]} ${r.f.ref} (${r.text})`
        if (step && !vo) { const key = `#${r.f.ref}`, sw = said(key), e = ETA[r.kind]; if (sw === undefined) { ask(key, `Welche Leistung gibt ${title} an ${name(r.out)} höchstens ab?`, 'Seine Ausgangsspannung ist nicht bekannt'); d.open.push(`${title}: Leistung nicht bekannt`); d.nodes.push(node('stufe', title, [r.f.ref], n, 0, 0, 'Ausgangsspannung nicht bekannt', 'fehlt', { least: true })) } else { const p = sw / pick(e); add(d, p / U, node('stufe', title, [r.f.ref], n, p / U, p, 'Leistung eingetragen', 'eingabe', { eta: e, loss: p - sw }), sw, p - sw); take(p / U, [r.f.ref]) } continue }
        const o = rail(r.out, r.out !== undefined && (vOf(r.out) ?? 0) < 0 ? -(vo || U) : vo || U, [r.diode && r.kind === 'aufwärts' ? r.diode.ref : r.kind === 'aufab' && r.out !== undefined && (vOf(r.out) ?? 0) < 0 ? r.f.ref : r.coil?.ref ?? r.f.ref], 0, ref), row = dcdcOf(s.text(r.f)), own = r.f.loss?.efficiency, tab = own ?? (row && etaAt(row, vo)) ?? c.data(r.f)?.efficiency, e: Span3 = tab ? [tab, Math.min(0.98, tab + 0.05), Math.max(0.3, tab - 0.1)] : ETA[r.kind] ?? [1, 1, 1], iq = r.kind === 'linear' ? iqOf(s.text(r.f)) : undefined
        if (r.max !== undefined && o.i > r.max * 1.001 && mode === 0) note(`${title} müsste ${ampSay(o.i)} liefern, mehr als seine Grenze ${ampSay(r.max)}.`)
        let i: number, k: number, from: string, lost: number
        const uo = vo || Math.abs(u(r.out)), io = Math.min(o.i, r.max ?? Infinity)
        if (r.kind === 'linear') { k = 1; i = convert(d, o, 1, r.max) + (mode === 2 ? iq?.max ?? 11 : iq?.typ ?? (mode === 1 ? 0 : 1)) / 1000; from = `Ausgangsstrom ${ampSay(o.i)} und Ruhestrom, ${de(Math.max(0, U - uo))} V fallen am Regler ab`; lost = i * U - io * uo }
        else if (r.kind === 'ladungspumpe') { k = Math.max(2, Math.ceil(vo / U - 0.05)); i = convert(d, o, k, r.max) * k + 0.001; from = `Spannung mal ${k}, also ${k}-facher Ausgangsstrom`; lost = i * U - io * uo }
        else { k = vo / (pick(e) * U); i = convert(d, o, k, r.max) * k; from = `${wattSay(o.i * vo)} am Ausgang durch Wirkungsgrad ${pct(e)}${own ? ', eingetragen' : row && tab ? `, ${row.src}` : tab ? ', Bauteildaten' : ', Richtwert für diese Bauart'}`; lost = i * U - Math.min(o.i, r.max ?? Infinity) * vo
          // Netzteil ohne Leistungsfaktorkorrektur: Der Netzstrom fließt nur kurz im Scheitel, sein Effektivwert ist fast doppelt so groß (Leistungsfaktor 0,55, Richtwert)
          if (r.kind === 'netzteil') { i /= mode === 1 ? 0.65 : mode === 2 ? 0.45 : 0.55; from += '; Netzstrom mit Leistungsfaktor 0,55' } }
        const real = r.kind === 'netzteil' ? i * U * (mode === 1 ? 0.65 : mode === 2 ? 0.45 : 0.55) : i * U; if (r.kind === 'netzteil') lost = real - Math.min(o.i, r.max ?? Infinity) * vo
        d.i += i; d.lost += lost; d.va += i * U - real; const kids = node('schiene', name(r.out), [], r.out, o.i, o.i * uo, vOf(r.out) !== undefined ? c.volts.get(r.out)?.how ?? 'aus dem Baum' : 'nicht bekannt', 'gerechnet', { volts: vOf(r.out) ?? (vo || undefined), children: o.nodes, ...(vague(o) ? { least: true } : {}) })
        d.nodes.push(node('stufe', title, [r.f.ref], n, i, real, from, own ? 'eingabe' : tab ? 'richtwert' : r.kind === 'linear' ? 'gerechnet' : 'geschaetzt', { loss: lost, ...(step ? { eta: e } : {}), children: [kids], ...(vague(o) && !(r.max !== undefined && o.i >= r.max) ? { least: true } : {}) }))
        // Tastgrad: abwärts U2/U1, aufwärts 1 − U1/U2. Zwischen Stützkondensator und Schalter fließt der getaktete Strom, sein Effektivwert ist größer als der Mittelwert
        const boost = r.kind === 'aufwärts', D = boost ? Math.max(0, 1 - U / Math.max(vo, U)) : Math.min(1, vo / U), ac = r.kind === 'abwärts' ? Math.max(0, o.i * o.i * D - i * i) : 0; local += ac
        take(i, boost && r.coil ? [r.coil.ref] : [r.f.ref], ac); if (r.sw && r.coil) { const x = boost ? i : r.kind === 'aufab' ? i + o.i : o.i, dio = r.diode ? [r.diode.ref] : []; single(r.sw, x, [boost ? r.coil.ref : r.f.ref], boost ? [r.f.ref, ...dio] : [r.coil.ref], o.open)
          if (r.diode || r.low !== undefined) { if (mode === 0) { duty[r.f.ref] = D; fets[r.f.ref] = x; if (r.diode) { if (/^(Q|T)$/.test(prefix(r.diode))) duty[r.diode.ref] = 1 - D; else diodes[r.diode.ref] = boost ? o.i : o.i * (1 - D) } } if (r.low !== undefined && !c.gnd(r.low)) single(r.low, i * Math.sqrt(D), [r.f.ref], (r.shunts ?? []).map(f => f.ref), o.open, i * D) } }
        if (step) loss(`r${r.f.ref}`, title, [...body.map(f => f.ref), ...(r.coil ? [r.coil.ref] : [])], lost); const low = r.low !== undefined ? s.ground(r.low)?.net : r.diode ? c.nets(r.diode).find(c.gnd) : c.nets(r.f).find(x => c.gnd(x) && x !== r.ret) ?? c.nets(r.f).find(c.gnd), body0 = r.low !== undefined ? r.shunts?.length ? r.shunts : [r.f] : r.diode ? [r.diode] : [r.f]; if (step || r.kind === 'ladungspumpe') convRet(low, body0.map(f => f.ref), start0, i); else ret(low, [r.f.ref], i - Math.min(o.i, r.max ?? Infinity))
      }
      // Lader: versorgt die Schaltung und lädt den Akku; am Akku reicht er dessen Strom an die Schaltung durch
      for (const x of s.chargers) if (!done.has(x) && (x.inp === n || x.bat === n)) {
        done.add(x); mark(x.f); const o = x.sys ? rail(x.sys, x.inp === n ? Math.min(U, 4.4) : U, [x.f.ref]) : none(), title = `Lader ${x.f.ref} (${s.typ(x.f)})`, chg = x.inp === n ? x.amps ?? 0 : 0
        if (x.inp === n && x.amps === undefined) d.open.push(`${title}: Ladestrom nicht bekannt`)
        let i = o.i + chg; const cut = x.inp === n && x.limit !== undefined && i > x.limit; if (cut) i = x.limit!
        const room = x.inp === n && x.limit !== undefined ? Math.max(0, x.limit - i) : undefined; if (room !== undefined) d.unk += o.open.length ? room : Math.min(o.unk, room); else { d.unk += o.unk; d.open.push(...o.open) }
        d.useful += o.useful + (i - o.i) * 3.7; const low = (i * U - o.i * (x.sys ? Math.abs(u(x.sys, U)) : 0) - (i - o.i) * 3.7); d.lost += o.lost + (x.inp === n ? low : 0); d.i += i
        d.nodes.push(node('stufe', title, [x.f.ref], n, i, i * U, x.inp === n ? `Schaltung ${ampSay(o.i)} und Ladestrom ${ampSay(chg)} aus dem Einstellwiderstand${cut ? `, begrenzt auf ${ampSay(x.limit!)}` : ''}; ${x.src}` : 'reicht den Akkustrom an die Schaltung durch', 'gerechnet', { ...(x.inp === n ? { loss: low } : {}), ...(vague(o) && !cut ? { least: true } : {}), children: [...(x.sys ? [node('schiene', name(x.sys), [], x.sys, o.i, o.i * Math.abs(u(x.sys)), 'Ausgang des Laders', 'gerechnet', { children: o.nodes, ...(vague(o) ? { least: true } : {}) })] : []), ...(chg ? [node('last', 'Akku laden', [x.f.ref], x.bat, Math.max(0, i - o.i), Math.max(0, i - o.i) * 3.7, 'Ladestrom aus dem Einstellwiderstand', 'gerechnet')] : [])] })); take(i, [x.f.ref]); if (chg) { single(x.bat, Math.max(0, i - o.i), [x.f.ref], [...at(x.bat)].filter(f => /^(Q|BT)$/.test(prefix(f))).slice(0, 1).map(f => f.ref)); ret(c.nets(x.f).find(c.gnd), [x.f.ref], 0) }
      }
      for (const x of s.opaque) if (x.nets.includes(n) && !x.outs?.includes(n) && done.has(x) && said(`#${x.f.ref}`) === undefined) d.open.push(`${x.f.ref} (${s.typ(x.f)}): Art der Stufe nicht erkannt`)
      for (const x of s.opaque) if (x.nets.includes(n) && !x.outs?.includes(n) && !done.has(x)) {
        done.add(x); const key = `#${x.f.ref}`, w = said(key), side = /^(Q|T)$/.test(prefix(x.f)) ? at(n).filter(f => /^(L|DR)$/.test(prefix(f)) && c.nets(f).includes(x.nets[1])) : []; mark(x.f, ...side); const to = x.nets.filter(m => m !== n && !c.gnd(m)), title = `${x.f.ref} (${s.typ(x.f)})`
        // Bekannte Lasten hinter dem Teil gehen als Leistung durch: ohne Verlust gerechnet, darum nur ein Mindestwert
        let p = (chip(x.f, U)?.typ ?? 0) * U; const kids: TreeNode[] = [], own = p, start0 = back.length; for (const m of x.outs ?? []) { const v = vOf(m); if (v === undefined || seen.has(m)) continue; const o = rail(m, v, [x.f.ref]); p += o.i * Math.abs(v); d.useful += o.useful; d.lost += o.lost; kids.push(node('schiene', name(m), [], m, o.i, o.i * Math.abs(v), `gespeist von ${x.f.ref}`, 'gerechnet', { volts: v, children: o.nodes, ...(vague(o) ? { least: true } : {}) })) }
        if (w === undefined) {
          ask(key, x.outs?.length ? `Welche Leistung nimmt ${title} samt allem dahinter höchstens auf? Eine Zahl genügt.` : `Welche Leistung nimmt ${title} höchstens auf? Eine Zahl genügt.`, `${x.why}${to.length ? `, dahinter ${to.slice(0, 2).map(name).join(', ')}` : ''}`); d.open.push(`${title}: Art der Stufe nicht erkannt`)
          if (p > 0) { add(d, p / U, node('stufe', title, [x.f.ref], n, p / U, p, `${wattSay(p)} für alles dahinter, ohne den Verlust des Teils`, 'geschaetzt', { least: true, children: kids }), own); take(p / U, [x.f.ref]); convRet(c.nets(x.f).find(c.gnd), [x.f.ref], start0, p / U) } else d.nodes.push(node('stufe', title, [x.f.ref], n, 0, 0, x.why, 'fehlt', { least: true })); continue
        }
        if (w < p && mode === 0) note(`${title}: eingetragen sind ${wattSay(w)}, dahinter werden aber ${wattSay(p)} gebraucht. Gerechnet wird mit dem größeren Wert.`)
        const all = Math.max(w, p); add(d, all / U, node('stufe', title, [x.f.ref], n, all / U, all, 'Leistung eingetragen', 'eingabe', { children: kids }), own, all - p); take(all / U, [x.f.ref]); convRet(c.nets(x.f).find(c.gnd), [x.f.ref], start0, all / U)
      }
      // Z-Diode als Querregler: Der Widerstand nimmt (U − Uz) / R auf, gleich wie viel die Schiene dahinter braucht
      for (const z of s.zeners) if (z.inp === n && !done.has(z) && U > z.v) {
        done.add(z); mark(...z.r); V.set(z.out, z.v); const o = rail(z.out, z.v, z.r.map(f => f.ref)), full = (U - z.v) / z.ohm, i = Math.min(Math.max(full, o.i), U / z.ohm), iz = Math.max(0, i - o.i), lr = z.r.map(f => f.ref).join(', ')
        if (o.i > full * 1.001 && mode === 0) note(`${z.d.ref}: Die Schiene ${name(z.out)} braucht ${ampSay(o.i)}, über ${lr} kommen nur ${ampSay(full)}. Die Z-Diode regelt dann nicht mehr.`)
        d.unk += o.open.length || o.unk > full - o.i ? U / z.ohm - i : 0; d.useful += o.useful * (o.i ? Math.min(1, i / o.i) : 1); d.lost += o.lost + i * U - Math.min(o.i, i) * z.v; d.i += i; if (mode === 0) zeners[z.d.ref] = { amps: iz, most: full, volts: z.v, net: z.out }
        d.nodes.push(node('stufe', `Z-Diode ${z.d.ref} (${s.typ(z.d)}) hinter ${lr}`, [z.d.ref, ...z.r.map(f => f.ref)], n, i, i * U, `(${de(U)} V − ${de(z.v)} V) / ${de(z.ohm)} Ω`, 'gerechnet', { loss: i * U - Math.min(o.i, i) * z.v, children: [node('schiene', name(z.out), [], z.out, o.i, o.i * z.v, `gehalten von ${z.d.ref}`, 'gerechnet', { volts: z.v, children: o.nodes, ...(vague(o) ? { least: true } : {}) })] })); take(i, z.r.map(f => f.ref)); ret(z.ret, [z.d.ref], iz); out(z.out, [z.d.ref], iz); { const f = flow(z.out); f.eff = Math.max(f.eff, i); f.amps = Math.max(f.amps, i) }
      }
      // Treiber und Transistorfelder: ihr Eigenbedarf ist klein, der Strom ihrer Ausgänge steht bei der Last
      for (const x of [...s.leds.map(q => q.f), ...new Set(s.arrays.map(q => q.f[0]))]) if (at(n).includes(x) && role(x, n).some(s.supply)) d.unk += 0.02
      // Brückengleichrichter: Der Strom davor fließt nur im Scheitel. Leistungsfaktor 0,6 (Richtwert für Gleichrichter mit Elko), zwei Dioden im Weg
      for (const x of s.rects) if (x.ac[0] === n && !done.has(x) && src.kind === 'wechsel') {
        done.add(x); mark(x.f); const vp = vOf(x.plus) ?? Math.SQRT2 * U - 1.8, o = rail(x.plus, vp, [x.f.ref]), drop = 1.8 * o.i, p = o.i * Math.abs(u(x.plus)) + drop, pf = pick([0.6, 0.7, 0.5]), i = p / U / pf
        d.i += i; d.va += i * U - p; d.useful += o.useful; d.lost += o.lost + drop; d.open.push(...o.open); d.unk += o.unk * Math.abs(u(x.plus)) / U / pf; take(i, [x.f.ref]); if (mode === 0) diodes[x.f.ref] = 2 * o.i
        d.nodes.push(node('stufe', `Gleichrichter ${x.f.ref}`, [x.f.ref], n, i, p, `${ampSay(o.i)} Gleichstrom, Leistungsfaktor 0,6 (Richtwert)`, 'richtwert', { loss: drop, children: [node('schiene', name(x.plus), [x.f.ref], x.plus, o.i, o.i * Math.abs(u(x.plus)), vOf(x.plus) !== undefined ? 'Netzname' : 'Scheitelwert der Wechselspannung', 'gerechnet', { children: o.nodes })], ...(o.open.length ? { least: true } : {}) }))
      }
      // Durchgänge: Sicherung, Drossel, Diode, Schalter
      for (const l of links(n)) {
        mark(...l.f); if (seen.has(l.to) || srcNets.has(l.to) && l.kind !== 'direkt' && !(sinks(l.to, U - l.drop) && passes(l, n)) || s.trafos.some(t => t.rails.some(r => r.net === l.to))) continue
        // Speisen mehrere Quellen dieselbe Schiene, gilt hinter Diode und Sicherung die Spannung der Quelle, die gerade gerechnet wird
        // Regelt der Transistor, liegt dahinter die Spannung der Last; der Rest bleibt an ihm
        const steer = steers(l), told = steer.length ? rows.find(r => r.role === 'last' && r.nets.includes(l.to) && r.input.volts && r.input.volts < U)?.input.volts ?? (!upTo.has(l.to) && nominal(l.to) !== undefined && Math.abs(nominal(l.to)!) < U - 0.05 ? Math.abs(nominal(l.to)!) : undefined) : undefined
        if (told !== undefined) { V.set(l.to, Math.sign(u(n)) * told); for (const f of steer) spare(f, U - told); upTo.delete(l.to) }
        else if (bends(l) && s.c.volts.get(l.to) === undefined) {
          upTo.add(l.to); const r = rows.find(x => x.role === 'last' && x.nets.includes(l.to) && x.input.volts === undefined)
          if (r && steer.some(f => mayRegulate(s.gate(f))) && !questions.some(x => x.key === r.key)) questions.push({ key: r.key, text: `Welche Spannung liegt im Betrieb an der Last ${r.refs.join(', ')}?`, units: ['volts'], why: `${steer.map(f => f.ref).join(', ')}: ${gateSay(s.gate(steer[0]))}` })
        }
        const R = l.kind === 'widerstand' ? ohmOf(l.f[0])! : 0, vt = Math.sign(u(n)) * (told ?? Math.max(0, U - l.drop)), o = (known.length > 1 && ref === undefined && l.kind !== 'widerstand' && l.kind !== 'intern' && !V.has(l.to) && V.set(l.to, vt), rail(l.to, l.kind === 'widerstand' ? vOf(l.to) ?? vt : vt, l.f.map(f => f.ref), 0, ref)); if (!o.i && !o.open.length && !o.unk && !o.nodes.length) continue
        const top = R ? U / R : Infinity, i = Math.min(o.i, top), dropW = i * Math.max(0, U - Math.abs(u(l.to) - (ref !== undefined ? u(ref) : 0))); const cut = o.i ? i / o.i : 1; d.i += i; d.ac2 += o.ac2; d.useful += o.useful * cut; d.lost += o.lost * cut + dropW; d.va += o.va; d.hf += o.hf; take(i, l.f.map(f => f.ref), o.ac2 + o.hf); if (l.kind === 'diode' && mode === 0) l.f.forEach(f => { diodes[f.ref] = i / l.f.length })
        if (R && o.open.length) d.unk += Math.max(0, top - i); else { d.open.push(...o.open); d.unk += Math.min(o.unk, top - i) }
        if (l.kind === 'direkt' && l.f.every(f => !/^(F|FU)$/.test(prefix(f))) && !o.nodes.some(x => x.kind !== 'rest') && i < 1e-4) continue
        d.nodes.push(node('schiene', name(l.to), l.f.map(f => f.ref), l.to, i, i * U - o.va, l.kind === 'intern' && vOf(l.to) === undefined ? `aus ${l.f[0].ref}, Spannung nicht bekannt, mit der Eingangsspannung gerechnet` : told !== undefined ? `${l.f.map(f => f.ref).join(', ')} regelt auf ${de(told)} V` : l.drop ? `über ${l.f.map(f => f.ref).join(', ')}, ${de(l.drop)} V Abfall (Richtwert)` : `über ${l.f.map(f => f.ref).join(', ')}`, 'gerechnet', { volts: l.kind === 'intern' ? vOf(l.to) : u(l.to), children: o.nodes, ...(vague(o) ? { least: true } : {}), ...(o.ac2 + o.hf ? { eff: Math.sqrt(i * i + o.ac2 + o.hf) } : {}), ...(dropW > 1e-3 ? { loss: dropW } : {}) }))
      }
      // Lasten an Klemmen: die Schiene selbst und geschaltete Ausgänge, deren andere Seite hier liegt
      for (const r of rows) if (r.role === 'last' && (r.kind === 'schiene' && r.nets.includes(n) || r.kind === 'led' && r.nets[0] === n)) plain(r, r.refs, undefined)
      for (const r of rows) if (r.role === 'last' && r.kind === 'schalt' && backOf(r) === n) plain(r, r.refs, s.lows.find(l => l.net === r.nets[0]))
      function plain(r: PlugRow, refs: string[], sw: Stages['lows'][number] | undefined) {
        const q = scaled(input(r), share); reached.add(r); used.add(r.key); if (!hasLoad(q)) { d.open.push(`${r.refs.join(', ')} (${name(r.nets[0])}): Last nicht angegeben`); d.nodes.push(node('last', r.title, r.refs, n, 0, 0, 'nicht angegeben, nicht eingerechnet', 'fehlt', { least: true })); return }
        const i = q.amps ?? (q.watts !== undefined ? q.watts / U : U / q.ohm! * (q.load ?? 1)); if (r.kind === 'schalt') stray(r.nets[0], [...refs, ...sw?.f.map(f => f.ref) ?? []], i); if (!i) return
        // Regelt der Schalttransistor, bleibt an ihm, was die Last nicht braucht. Ohne die Spannung der Last ist sein Verlust nicht zu rechnen
        const steer = r.kind === 'schalt' ? (sw?.f ?? []).filter(f => /^(Q|T)$/.test(prefix(f)) && s.gate(f).state !== 'schaltet') : []
        if (steer.length && r.back !== undefined && mode === 0) { if (q.volts && q.volts <= U) for (const f of steer) spare(f, U - q.volts); else if (steer.some(f => mayRegulate(s.gate(f))) && !questions.some(x => x.key === r.key)) questions.push({ key: r.key, text: `Welche Spannung liegt im Betrieb an der Last ${r.refs.join(', ')}?`, units: ['volts'], why: `${steer.map(f => f.ref).join(', ')}: ${gateSay(s.gate(steer[0]))}. Schaltet er nur ein und aus, die Versorgungsspannung nennen` }) }
        if (q.volts && !steer.length && Math.abs(q.volts - U) > 0.1 * U + 0.3 && mode === 0) note(`${r.refs.join(', ')}: Angegeben ist eine Last für ${de(q.volts)} V, an ${name(n)} liegen ${de(U)} V.`)
        add(d, i, node('last', r.title, r.refs, n, i, i * U, sayLoad(q), 'eingabe'), i * U); take(i, refs)
        if (r.kind === 'led') { const x = s.leds.find(y => y.nets[1] === r.nets[1]); single(r.nets[1], i, refs, [x?.coil?.ref ?? x?.f.ref ?? '']); ret(x && c.nets(x.f).find(c.gnd), x ? [x.f.ref] : [], i) }
        else if (sw) { single(r.nets[0], i, refs, sw.f.map(f => f.ref)); ret(sw.ret, sw.f.map(f => f.ref), i) } else ret(s.plugs(n).flatMap(c.nets).find(c.gnd), refs, i)
      }
      // Bausteine, Widerstände, Relais
      for (const f of at(n)) {
        const p = prefix(f); if (stageParts.has(f) || s.isPlug(f) || acc.has(f.ref) && s.rects.some(x => x.f === f) || /^(C|EC|CE|TP|H|MH|FID|F|FU|FB|L|DR|D|CR|Q|T|Y|SW|S|JP|BL|CU|NT|LED|RV|Z)$/.test(p)) continue
        const V0 = U || 1
        if (/^R/.test(p) && !/^(RL|RE)$/.test(p)) {
          const m = c.far(f, n), R = ohmOf(f); if (m.length !== 1 || !R || R <= 0.5 || links(n).some(l => l.f.includes(f)) || s.zeners.some(z => z.r.includes(f))) continue
          // Am anderen Ende ein Schalter nach Masse: ein Heizer oder Lastwiderstand, eingeschaltet liegt die ganze Spannung an ihm
          // Vorwiderstand mit Leuchtdioden in Reihe nach Masse oder zu einem Schalter: (U − Flussspannungen) / R, mit der kleinsten Flussspannung gerechnet
          const led = R >= 47 ? W.ledChain(f, m[0]) : undefined
          if (led) { const i = Math.max(0, U - pick([led.vf, 1.8 * led.vf, led.vf])) / R; mark(f); add(d, i, undefined, i * U); (i >= 0.05 ? d.nodes : small).push(node('verbraucher', `${f.ref} mit ${led.refs.length > 1 ? `${led.refs.length} Leuchtdioden` : led.refs[0]}`, [f.ref, ...led.refs], n, i, i * U, `(Schiene minus ${de(led.vf)} V Flussspannung) / ${de(R)} Ω`, 'gerechnet')); take(i, [f.ref]); if (led.sw) { single(led.end, i, [led.refs[led.refs.length - 1]], led.sw.f.map(x => x.ref)); ret(led.sw.ret, led.sw.f.map(x => x.ref), i) } else ret(led.end, [led.refs[led.refs.length - 1]], i); continue }
          const sw = s.lows.find(l => l.net === m[0]), others = at(m[0]).filter(x => x !== f); if (!c.gnd(m[0]) && !sw && (!others.length || others.every(x => /^C/.test(prefix(x)) || R <= 47 && /^D/.test(prefix(x))))) continue
          const vm = sw ? 0 : vOf(m[0]), hi = (vm !== undefined ? Math.abs(u(n) - vm) : U) / R, i = vm !== undefined ? hi : mode === 0 ? hi / 3 : mode === 1 ? 0 : hi; mark(f); if (hi < 1e-6) continue
          add(d, i, undefined, i * U); (i >= 0.05 ? d.nodes : small).push(node('verbraucher', sw ? `${f.ref}, geschaltet von ${sw.f.map(x => x.ref).join(', ')}` : f.ref, [f.ref], n, i, i * U, vm !== undefined ? 'U/R' : 'höchstens U/R, ein Drittel angesetzt', 'gerechnet')); take(i, [f.ref]); if (vm === undefined && mode === 0) d.unk += hi - i
          if (sw) { single(m[0], i, [f.ref], sw.f.map(x => x.ref)); ret(sw.ret, sw.f.map(x => x.ref), i) } else if (c.gnd(m[0])) ret(m[0], [f.ref], i); continue
        }
        if (isEsdArray(f) || acc.has(f.ref) && !/^(K|RL|RE)$/.test(p)) continue
        if (/^(K|RL|RE|BZ)$/.test(p)) { const r = W.pinNames(f, n), coil = p === 'BZ' || W.coilNets(f).includes(n); if (!coil) continue
          const own = partW(f), k = p === 'BZ' ? undefined : coilOf(s.text(f)), any = p === 'BZ' ? { typ: 0.15, max: 0.6 } : COIL_ANY, w = own ?? (k ? pick([k.w, 0.9 * k.w, 1.1 * k.w]) : pick([any.typ, 0.1, any.max])), i = w / V0
          add(d, i, node('verbraucher', `${f.ref} (${s.typ(f)})`, [f.ref], n, i, w, own !== undefined ? 'Leistung eingetragen' : k ? `Spule ${wattSay(k.w)}, ${k.src}` : `${p === 'BZ' ? 'Summer' : 'Relaisspule'}: ${wattSay(any.typ)} angesetzt, übliche Größe; Typ nicht bekannt, bis ${wattSay(any.max)} möglich`, own !== undefined ? 'eingabe' : 'richtwert', own === undefined && !k ? { least: true } : {}), w); if (own === undefined && !k) { d.unk += (any.max - any.typ) / V0; ask(`#${f.ref}`, `Welche Leistung nimmt ${p === 'BZ' ? 'der Summer' : 'die Spule von'} ${f.ref} (${s.typ(f)}) auf?`, 'Nennleistung der Spule laut Datenblatt, bei Printrelais 0,1 bis 1 W', true) }
          if (p === 'BZ' || (r.some(Boolean) ? r.every(x => /^(A[12]|COIL\w*|[+-]|SPULE\w*)?$/.test(x)) : W.coilOnly(f, n))) mark(f); take2(i, f)
          // Der Spulenstrom fließt über den Schalter oder den Treiber nach Masse zurück
          const m = (p === 'BZ' ? c.far(f, n) : W.coilNets(f)).find(x => x !== n), sw = s.lows.find(l => l.net === m), chipAt = m === undefined || sw || c.gnd(m) ? undefined : at(m).find(x => x !== f && c.isIC(x) && c.nets(x).some(c.gnd))
          if (sw) { single(sw.net, i, [f.ref], sw.f.map(x => x.ref), own === undefined && !k ? [`${f.ref} (${s.typ(f)}): Strom der Spule nur angesetzt`] : []); ret(sw.ret, sw.f.map(x => x.ref), i) } else if (m !== undefined && c.gnd(m)) ret(m, [f.ref], i); else if (chipAt) ret(c.nets(chipAt).find(c.gnd), [chipAt.ref], i)
          continue }
        const module = c.pk(f).kind === 'module' || c.data(f)?.cls === 'module'
        if (!c.isIC(f) && !module && !/^(A|MOD|N|IC|PS)$/.test(p) || partW(f) !== undefined || s.lug(f)) continue
        const sure = !!icDraw(s.text(f), catalogNote(f)?.category)?.sure
        if (home(f) !== n) {
          // Zweite Versorgung auf einer anderen, getrennten Schiene (Isolator, Pegelwandler): Ihr Anteil ist nur nach oben begrenzt
          const h = home(f), q2 = h !== undefined && role(f, n).some(s.supply) && !links(h).some(l => l.to === n) && !links(n).some(l => l.to === h) ? chip(f, Math.abs(vOf(h) ?? 0)) : undefined; if (q2 && !q2.blind) { mark(f); d.unk += q2.hi; small.push(node('verbraucher', `${f.ref} (${s.typ(f)}), zweite Versorgung`, [f.ref], n, 0, 0, `Anteil nicht bekannt, höchstens ${ampSay(q2.hi)}`, 'fehlt')) }
          else if (h !== undefined && role(f, n).some(s.supply) && links(h).some(l => l.to === n) || W.small(f, n) || negOf(f, n)) mark(f)
          else if (sure && !c.roles(f).size) { mark(f); d.unk += c.nets(f).some(c.gnd) && U ? 0.05 : 0 }
          continue
        }
        const q = chip(f, U); if (!q || q.blind) continue
        mark(f); const i = mode === 2 ? q.hi : mode === 1 ? q.typ / 3 : q.typ; add(d, i, undefined, i * U); d.unk += q.more; if (q.more >= 2 * SMALL && icDraw(s.text(f))?.proven !== true && !q.blind) ask(`#${f.ref}`, `Welche Leistung nimmt ${f.ref} (${s.typ(f)}) höchstens auf?`, `Angesetzt ist ein Richtwert, ${ampSay(q.typ)}`, true); const x = node('verbraucher', `${f.ref} (${s.typ(f)})`, [f.ref], n, i, i * U, q.from, q.trust, q.more >= 2 * SMALL && q.more > 0.1 * q.typ ? { least: true } : {}); (i >= 0.005 ? d.nodes : small).push(x); take(i, [f.ref]); ret(c.nets(f).find(c.gnd), [f.ref], i)
      }
      // Gegenprobe: Jedes Teil an der Schiene muss einem Weg zugeordnet sein. Was übrig bleibt, zählt mit seiner belegten Obergrenze, sonst ist der Strom nur ein Mindestwert
      const counted = new Set<Footprint>()
      for (const f of at(n)) {
        if (acc.has(f.ref) || s.isPlug(f) || s.lug(f) && rows.some(r => r.kind === 'schiene' && r.nets.includes(n) && r.refs.includes(f.ref))) continue
        if (stageParts.has(f) && !s.bucks.some(l => l.coil === f)) continue
        const { max, rated, bad } = W.way(f, n, u(n) < 0 ? -U : U, plugLoad(U), partW); d.unk += max
        if (max > Math.max(SMALL, 0.1 * d.i)) { d.nodes.push(node('verbraucher', `Zweig über ${f.ref} (${s.typ(f)})`, [f.ref], n, 0, 0, `Strom nicht bekannt, höchstens ${ampSay(max)}`, 'fehlt', { least: true })); if (max > 0.2) ask(`#${f.ref}`, `Welche Leistung zieht der Zweig über ${f.ref} (${s.typ(f)}) an ${name(n)} höchstens?`, `Aus der Schaltung folgt nur eine Obergrenze von ${ampSay(max)}`) }
        let sum = 0; for (const [x, a] of rated) if (!counted.has(x)) { counted.add(x); sum += a; d.nodes.push(node(s.isPlug(x) ? 'last' : 'verbraucher', `${x.ref} (${s.typ(x)})${x === f ? '' : ` über ${f.ref}`}`, [x.ref], n, a, a * U, partW(x) !== undefined ? 'Leistung eingetragen' : s.isPlug(x) ? 'Last am Stecker eingetragen' : pixelAmps(s, x) ? 'Leuchtdiode mit Treiber bei vollem Weiß (Richtwert)' : `Nennwert im Text des Teils (${ratedSay(x)})`, partW(x) !== undefined || s.isPlug(x) ? 'eingabe' : 'richtwert')) }
        if (sum) { add(d, sum, undefined, sum * U); take(sum, [f.ref]); const m = c.far(f, n)[0], sw = s.lows.find(l => l.net === m); if (sw) { single(m, sum, [f.ref], sw.f.map(x => x.ref)); ret(sw.ret, sw.f.map(x => x.ref), sum) } else ret(c.gnd(m) ? m : c.nets(f).find(c.gnd), [f.ref], sum) }
        for (const x of bad) {
          // Der Baustein zieht seinen Eigenbedarf an anderer Stelle, hier führt nur ein Weg in ihn zurück
          const own = c.isIC(x) ? chip(x, U) : undefined; if (own && !own.blind) continue
          const row = s.isPlug(x) || s.lug(x) ? rows.find(r => r.role === 'last' && r.refs.includes(x.ref)) : undefined, why = row ? `${what(row)}: Last nicht angegeben` : `${x.ref} (${s.typ(x)}): Strom nicht bekannt`; if (d.open.includes(why)) continue
          d.open.push(why); d.nodes.push(node('verbraucher', `${x.ref} (${s.typ(x)})${x === f ? '' : ` über ${f.ref}`}`, [x.ref], n, 0, 0, row ? 'nicht angegeben, nicht eingerechnet' : 'Strom nicht bekannt, nicht eingerechnet', 'fehlt', { least: true }))
          if (!row && !s.isPlug(x)) ask(`#${x.ref}`, c.isIC(x) ? `Welche Leistung nimmt ${x.ref} (${s.typ(x)}) höchstens auf?` : `Welche Leistung zieht ${x.ref} (${s.typ(x)}) höchstens?`, `An ${name(n)}: Der Strom dieses Teils lässt sich aus der Schaltung nicht ablesen`, !W.consumer(x))
        }
      }
      if (small.length) { const i = small.reduce((k, x) => k + x.amps, 0); d.nodes.push(small.length === 1 ? small[0] : { ...node('rest', `${small.length} kleine Verbraucher`, small.flatMap(x => x.refs), n, i, i * U, 'Summe aus Bausteinen unter 5 mA und Widerständen', 'richtwert'), children: small.sort((a, b) => b.amps - a.amps) }) }
      // Eigene Vorgabe für die ganze Schiene (Fortgeschritten): Sie ersetzt die Summe
      const fix = said('=' + board.nets[n], 'amps') ?? said('=' + name(n), 'amps')
      if (fix !== undefined && fix < d.i * 0.98) { if (mode === 0) note(`Schiene ${name(n)}: eingetragen sind ${ampSay(fix)}, die Verbraucher daran brauchen aber zusammen ${ampSay(d.i)}. Gerechnet wird mit dem größeren Wert.`); d.open = []; d.unk = 0 }
      else if (fix !== undefined) { const more = Math.max(0, fix - d.i); d.useful += more * U; d.i += more; d.ac2 = 0; d.unk = 0; d.open = []; d.nodes.push(node('rest', 'Vorgabe für diese Schiene', [], n, more, more * U, `eingetragen: ${ampSay(fix)} insgesamt`, 'eingabe')) }
      d.nodes.sort((a, b) => Number(a.kind === 'rest') - Number(b.kind === 'rest') || b.amps - a.amps)
      local += d.hf; const f = flow(n), loose = d.unk > Math.max(0.1 * d.i, SMALL); f.amps += d.i; f.eff += Math.sqrt(d.i * d.i + d.ac2 + local); f.more = d.unk; d.hf = local && !bulk(n, local) ? local : 0; into(n, via, Math.sqrt(d.i * d.i + d.ac2 + d.hf)); f.why.push(...d.open); f.complete = f.complete && !d.open.length && !loose; here = outer; if (loose && !d.open.length) f.why.push('Stromaufnahme einzelner Bausteine oder Lasten hinter einem Regler nicht bekannt')
      return d
    }

    /** Last an einer Endstufe: Leistung an der Last, Strom der Lastleitung (effektiv), Strom aus der Schiene (Mittelwert) */
    function stageLoad(r: PlugRow, art: 'ton' | 'einzel' | 'einzelGnd' | 'motor' | 'gleich' | 'dreh', crest: number, span: number, eta: Span3): { ok: true; p: number; load: number; top: number; pulse: boolean; eta: Span3; from: string } | { ok: false; why?: string } {
      const q = scaled(input(r), share), part = q.load ?? 1; use(r); if (!hasLoad(q)) return { ok: false, why: `${what(r)}: Last nicht angegeben` }
      if (q.amps === 0 || q.watts === 0) return { ok: false }
      if (!span) return { ok: false, why: `${what(r)}: Spannung der Endstufe nicht bekannt` }
      const e = pick(eta), from = sayLoad(q)
      if (art === 'dreh') {
        if (q.amps === undefined && q.watts === undefined) return { ok: false, why: `${what(r)}: Ampere oder Watt angeben, der Wicklungswiderstand nennt keinen Betriebsstrom` }
        const k = Math.sqrt(1.5) * span, p = q.watts ?? k * q.amps! * (mode === 1 ? 0.05 : 1), load = q.amps ?? q.watts! / k / (mode === 2 ? 0.75 : 0.95)
        return { ok: true, p, load, top: p / e / span, pulse: false, eta, from: `${from}${q.amps !== undefined ? ' je Phase (effektiv), volle Aussteuerung' : ''}` }
      }
      if (art === 'motor' || art === 'gleich') { const load = q.amps ?? (q.watts !== undefined ? q.watts / span : span / q.ohm! * part), p = load * span; return { ok: true, p, load, top: p / e / span, pulse: false, eta, from: `${from}, dauernd voll durchgeschaltet` } }
      // Kleinere Leistung heißt kleinerer Scheitel an derselben Last
      const half = art === 'ton' ? 1 : 0.5, peak = pick(M) * crest * half * Math.sqrt(part), ue = peak / Math.SQRT2, p = q.ohm !== undefined ? peak * peak / (2 * q.ohm) : q.watts ?? q.amps! * ue, load = q.ohm !== undefined ? peak / (Math.SQRT2 * q.ohm) : q.amps ?? q.watts! / ue
      return { ok: true, p, load, top: p / e / span, pulse: true, eta, from: `${from}, Sinuston bei ${part === 1 ? 'voller' : 'dieser'} Aussteuerung` }
    }

    const start = src.nets[0], d = rail(start, v0, src.refs)
    // Gegenprobe an geschalteten Lastleitungen: Vollständig ist ihr Strom nur, wenn jedes Teil daran gezählt ist. Was noch hineinfließen kann, macht ihn zum Mindestwert
    for (const l of s.lows) {
      const f = flows.get(l.net); if (!f || !f.complete || seen.has(l.net)) continue
      const ins = new Set([...f.ins, ...f.outs].map(x => x.ref)), rest = at(l.net).filter(x => !ins.has(x.ref) && !l.f.includes(x) && !s.isPlug(x)).map(x => ({ x, w: W.way(x, l.net, -Math.abs(v0), plugLoad(Math.abs(v0)), partW) })), lost = rest.find(y => y.w.bad.size), more = rest.reduce((k, y) => k + y.w.max + [...y.w.rated.values()].reduce((q, a) => q + a, 0), 0)
      if (!lost && more <= Math.max(0.1 * f.amps, 1e-4)) continue
      f.complete = false; f.more = (f.more ?? 0) + more; f.why.push(lost ? `${lost.x.ref} (${s.typ(lost.x)}) an ${name(l.net)}: Strom dieses Zweigs nicht gezählt` : `an ${name(l.net)} fließt weiterer Strom, höchstens ${ampSay(more)}`)
    }
    // ---------- Rückweg: vom Verbraucher über Masse, Messwiderstand und Verpolschutz zurück zur Klemme
    const home0 = [...new Set(src.refs.flatMap(r => c.nets(c.parts.find(f => f.ref === r)!)).concat(rows.filter(r => r.role === 'masse').flatMap(r => r.nets)))].filter(c.gnd), g0 = home0.find(g => s.plugs(g).some(f => src.refs.includes(f.ref))) ?? grounded()
    function grounded(): number | undefined { const l = home0.map(g => ({ g, k: s.plugs(g).reduce((k, f) => k + f.pads.filter(p => p.net === g).length, 0) })); const linked = l.filter(x => l.some(y => y !== x && gLinks(x.g).some(z => z.to === y.g))); return (linked.length ? linked : l).sort((a, b) => Number(b.g !== mainRet()) - Number(a.g !== mainRet()) || b.k - a.k)[0]?.g }
    function mainRet(): number | undefined { const m = new Map<number, number>(); for (const b of back) m.set(b.net, (m.get(b.net) ?? 0) + b.amps); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] }
    function gLinks(g: number) { const m = new Map<number, string[]>(); for (const f of at(g)) { if (s.isPlug(f) || !/^(Q|T|R|L|FB|NT|F)/.test(prefix(f)) || /^R/.test(prefix(f)) && (ohmOf(f) ?? 9) > 1) continue; for (const o of c.nets(f)) if (o !== g && c.gnd(o)) m.set(o, [...(m.get(o) ?? []), f.ref]) } return [...m].map(([to, refs]) => ({ to, refs })) }
    if (g0 !== undefined) {
      const way = new Map<number, { from: number; refs: string[] }>(), todo = [g0]; for (const g of todo) for (const l of gLinks(g)) if (l.to !== g0 && !way.has(l.to)) { way.set(l.to, { from: g, refs: l.refs }); todo.push(l.to) }
      const plugs = s.plugs(g0).filter(f => src.refs.includes(f.ref)).map(f => f.ref), end = plugs.length ? plugs : [...s.plugs(g0)].sort((a, b) => b.pads.filter(p => p.net === g0).length - a.pads.filter(p => p.net === g0).length).filter((f, _i, l) => f.pads.filter(p => p.net === g0).length === l[0].pads.filter(p => p.net === g0).length).map(f => f.ref)
      const sum = new Map<number, number>(), wave = new Map<number, number>(), order = [g0, ...way.keys()].reverse(); for (const b of back) if (b.net === g0 || way.has(b.net)) flow(b.net).ins = []
      for (const b of back) { if (b.net !== g0 && !way.has(b.net)) continue; const f = flow(b.net); put(b.amps > 0 ? f.outs : f.ins, b.refs, Math.abs(b.amps)); sum.set(b.net, (sum.get(b.net) ?? 0) + b.amps); wave.set(b.net, (wave.get(b.net) ?? 0) + b.ac2) }
      for (const g of order) {
        const a = sum.get(g); if (a === undefined) continue; const f = flow(g), w = way.get(g), ac2 = wave.get(g) ?? 0
        if (w) { const p = flow(w.from); if (Math.abs(a) > 1e-9) put(a > 0 ? p.outs : p.ins, w.refs, Math.abs(a)); sum.set(w.from, (sum.get(w.from) ?? 0) + a); wave.set(w.from, (wave.get(w.from) ?? 0) + ac2) }
        if (Math.abs(a) > 1e-9) put(a > 0 ? f.ins : f.outs, w ? w.refs : end, Math.abs(a))
        f.amps = f.outs.reduce((k, x) => k + x.amps, 0); f.eff = Math.sqrt(f.amps * f.amps + ac2); f.complete = false; f.why = [RETURN]
      }
    }
    return { d, flows }
  }
  function use(r: PlugRow) { used.add(r.key); reached.add(r) }
  function sayLoad(q: PlugInput & { load?: number }): string { return q.ohm !== undefined ? `Last ${de(q.ohm)} Ω${q.watts !== undefined ? ` (die Angabe ${wattSay(q.watts)} gilt als Belastbarkeit und geht nicht in den Strom ein)` : ''}${(q.load ?? 1) !== 1 ? ` bei ${de(q.load! * 100)} % Leistung` : ''}` : q.watts !== undefined ? `Last ${wattSay(q.watts)}` : `Laststrom ${ampSay(q.amps ?? 0)}` }
  function stageName(kind: string, r: PlugRow): string { return kind === 'dreh' ? 'Drehstrombrücke' : r.kind === 'ton' ? kind === 'voll' ? 'Endstufe, Vollbrücke' : 'Endstufe, Halbbrücke' : kind === 'voll' ? 'Vollbrücke' : 'Halbbrücke' }
  function ask(key: string, text: string, why: string, minor = false) { if (!questions.some(q => q.key === key)) questions.push({ key, text, units: ['watts'], why, ...(minor ? { minor: true as const } : {}) }) }
  function note(t: string) { if (t && !notes.includes(t)) notes.push(t) }

  // ---------- jede Quelle für sich, als käme alles aus ihr
  const masses = new Map<number, { net: number; loads: Set<string>; flow: NetFlow }[]>()
  const flows = new Map<number, NetFlow>(), tops: TreeNode[] = [], stages = new Map<string, PowerTree['stages'][number]>(); let balance: PowerTree['balance']
  const unset = rows.filter(r => r.role === 'last' && r.kind !== 'kontakt' && !hasLoad(r.input))
  for (const r of sources) if (!r.volts) questions.unshift({ key: r.key, text: `Welche Spannung liegt an ${r.refs.join(', ')} (${name(r.nets[0])})?`, units: ['volts'], why: r.why })
  const mainOpen = unset.filter(r => r.main)
  for (const r of known) {
    const v = r.volts!, cap = r.input.amps ?? (r.input.watts !== undefined ? r.input.watts / Math.abs(v.nom) : undefined); used.add(r.key)
    // Rückwärts: Ist genau ein Leistungsausgang ohne Angabe und nennt die Quelle ihren Höchststrom, bekommt er, was übrig bleibt
    let guessed: PlugRow | undefined
    if (cap && mainOpen.length === 1 && !trial) {
      const row = mainOpen[0], at0 = solve(r, 0, v.nom).d; if (at0.i < cap && at0.open.some(o => o.startsWith(what(row)))) { let lo = 0, hi = 1; const need = (a: number) => { trial = { row, amps: a }; return solve(r, 0, v.nom).d.i }; while (need(hi) < cap && hi < 1e4) hi *= 2; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (need(m) < cap) lo = m; else hi = m } trial = { row, amps: lo }; guessed = row } else trial = undefined
    }
    // Lädt diese Quelle einen Akku und ist ihr Höchststrom bekannt, fließt höchstens der ganze Rest in den Akku
    let charge: { net: number; amps: number } | undefined
    if (cap && !trial) {
      const at0 = solve(r, 0, v.nom).d, idleSinks = [...sinkOf].filter(([n, x]) => x !== r && at0.open.some(o => o.startsWith(`${x.refs.join(', ')}: `) && /hinein nicht|Ladestrom nicht/.test(o)) && !board.plugs?.['>' + board.nets[n]])
      if (idleSinks.length === 1 && at0.i < cap) { const net = idleSinks[0][0], need = (a: number) => { fill = { net, amps: a }; return solve(r, 0, v.nom).d.i }; let lo = 0, hi = 1; while (need(hi) < cap && hi < 1e4) hi *= 2; if (hi < 1e4) { for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (need(m) < cap) lo = m; else hi = m } charge = fill = { net, amps: lo }; const i = questions.findIndex(q => q.key === '>' + board.nets[net]); if (i >= 0) questions.splice(i, 1); note(`${sinkOf.get(net)!.refs.join(', ')}: Ladestrom aus dem Höchststrom von ${r.refs.join(', ')} zurückgerechnet, höchstens ${ampSay(lo)}.`) } else fill = undefined }
    }
    stageLoss.clear(); const nom = solve(r, 0, v.nom), res = nom.flows, spread = [[1, v.min], [1, v.max], [2, v.min], [2, v.max]].filter((x, k, l) => l.findIndex(y => y[0] === x[0] && y[1] === x[1]) === k).map(([m, u]) => solve(r, m as Mode, u))
    const all = [nom, ...spread], ii = all.map(x => x.d.i)
    for (const [n, f] of res) { const l = all.map(x => x.flows.get(n)).filter((x): x is NetFlow => !!x); f.lo = Math.min(...l.map(x => x.amps)); f.hi = Math.max(...l.map(x => x.amps + (x.more ?? 0))); if (guessed) { f.hi = Math.max(f.amps, Math.min(f.hi, f.amps * 1.2)); f.lo = 0 } if (c.gnd(n)) { masses.set(n, [...(masses.get(n) ?? []), { net: r.nets[0], loads: new Set([...res.values()].filter(x => !c.gnd(x.net)).map(x => String(x.net))), flow: f }]); continue }
      const old = flows.get(n); if (old && !f.complete && f.eff <= old.eff && old.complete && f.why[0] !== RETURN) flows.set(n, { ...old, complete: false, why: [...new Set(f.why)] }); if (!old || f.eff > old.eff) flows.set(n, { ...f, why: [...new Set(f.why)], ...(old && !old.complete ? { complete: false } : {}) }) }
    // Die Leistung, die an den Lasten ankommt, kann nicht größer sein als die aufgenommene. Geht das nicht auf, ist die Schaltung falsch verstanden: nichts gilt als vollständig
    const wIn = Math.abs(nom.d.i * v.nom) - nom.d.va, gap = Math.abs(wIn - nom.d.useful - nom.d.lost) > 0.05 * wIn + 0.05 || nom.d.useful > 1.001 * wIn + 0.01 || nom.d.lost < -0.01 * wIn - 0.01
    if (gap) { const why = 'Die Energiebilanz geht nicht auf, eine Stufe ist falsch erkannt'; nom.d.open.push(why); for (const n of res.keys()) { const f = flows.get(n); if (f) { f.complete = false; f.why = [...f.why, why] } } }
    const spreadNodes = (a: TreeNode[], b: TreeNode[][]) => a.forEach(x => { const same = b.map(l => l.find(y => y.kind === x.kind && (y.title === x.title || y.refs.join() === x.refs.join()))).filter((y): y is TreeNode => !!y); x.lo = Math.min(x.amps, ...same.map(y => y.amps)); x.hi = Math.max(x.amps, ...same.map(y => y.amps)); spreadNodes(x.children, same.map(y => y.children)) })
    spreadNodes(nom.d.nodes, spread.map(x => x.d.nodes))
    const w = r.kind === 'netz' || nom.d.va ? Math.abs(nom.d.i * v.nom) - nom.d.va : Math.abs(nom.d.i * v.nom), least = nom.d.open.length > 0 || nom.d.unk > Math.max(0.1 * nom.d.i, SMALL)
    tops.push({ kind: 'quelle', title: `${r.title} ${r.refs.join(', ')}`, refs: r.refs, net: r.nets[0], volts: v.nom, amps: nom.d.i, lo: guessed ? 0 : Math.min(...ii), hi: guessed ? cap! : Math.max(...all.map(x => x.d.i + x.d.unk)), ...(nom.d.ac2 ? { eff: Math.sqrt(nom.d.i ** 2 + nom.d.ac2) } : {}), watts: w, from: guessed ? `Höchststrom der Quelle; ${what(guessed)} daraus zurückgerechnet` : `Summe aller Verbraucher bei ${de(v.nom)} V`, trust: guessed ? 'eingabe' : 'geschaetzt', ...(least ? { least } : {}), children: nom.d.nodes })
    if (guessed) { unset.splice(unset.indexOf(guessed), 1); note(`${what(guessed)}: aus dem Höchststrom der Quelle zurückgerechnet, höchstens ${ampSay(trial!.amps)}.`) }
    trial = undefined; fill = undefined
    if (cap && nom.d.i > cap * 1.02) note(`${r.refs.join(', ')}: Die Lasten brauchen rund ${ampSay(nom.d.i)}, die Quelle liefert höchstens ${ampSay(cap)}. Lasten oder Quelle prüfen.`)
    const b = { input: w, output: nom.d.useful, loss: nom.d.lost }; if (!balance || b.input > balance.input) balance = b
    if (gap) note(`Die Energiebilanz an ${r.refs.join(', ')} geht nicht auf: ${wattSay(b.input)} hinein, ${wattSay(b.output)} in den Verbrauchern und ${wattSay(b.loss)} Verlust. Die Ströme sind nicht belastbar.`)
    for (const [k, l] of stageLoss) stages.set(k, { title: l.title, refs: [...new Set(l.refs)], loss: [l.l[0], Math.min(...l.l), Math.max(...l.l)] })
  }
  // Eine weitere Versorgung ohne bekannte Spannung wird nicht gerechnet, lädt den Akku aber trotzdem
  for (const r of sources) if (!r.volts) {
    const seen = new Set(r.nets); for (const n of seen) { for (const l of links(n)) if (passes(l, n)) seen.add(l.to); for (const x of s.regs) if (x.inp === n) seen.add(x.out) }
    for (const n of seen) { const x = sinkOf.get(n), f = flows.get(n); if (!x || x === r || !cell(x) || board.plugs?.['>' + board.nets[n]]) continue; if (f) { f.complete = false; f.why = [`${x.refs.join(', ')}: Ladestrom nicht bekannt`, ...f.why] } if (!questions.some(q => q.key === '>' + board.nets[n])) questions.push({ key: '>' + board.nets[n], text: `Mit welchem Strom wird der Akku an ${x.refs.join(', ')} höchstens geladen?`, units: ['amps'], why: `${r.refs.join(', ')} speist auch ${name(n)}` }) }
  }
  // Masse: Versorgen zwei Quellen verschiedene Lasten, fließen ihre Rückströme zugleich; dieselben Lasten zählen nur einmal, mit der stärkeren Quelle
  for (const [n, l] of masses) {
    const pick: typeof l = []; for (const x of [...l].sort((a, b) => b.flow.eff - a.flow.eff)) if (!pick.some(y => [...x.loads].some(k => y.loads.has(k)))) pick.push(x)
    const add = (k: 'amps' | 'lo' | 'hi' | 'eff') => pick.reduce((a, x) => a + x.flow[k], 0); flows.set(n, { ...pick[0].flow, amps: add('amps'), lo: add('lo'), hi: add('hi'), eff: add('eff'), ins: pick.flatMap(x => x.flow.ins), outs: pick.flatMap(x => x.flow.outs) })
  }
  // Potentialfreie Relaiskontakte: Der Strom kommt über die Klemme und geht über sie hinaus, keine Versorgung der Platine liefert ihn
  const contacts = rows.filter(r => r.role === 'last' && r.kind === 'kontakt'), blank = contacts.filter(r => !hasLoad(r.input))
  for (const r of contacts) if (hasLoad(r.input)) { use(r); if (r.input.amps) for (const n of r.nets) { const amps = r.input.amps * share, k = at(n).filter(f => /^(K|RL|RE)$/.test(prefix(f))).map(f => ({ ref: f.ref, amps })), pl = r.refs.filter(x => s.plugs(n).some(f => f.ref === x)).map(ref => ({ ref, amps })); flows.set(n, { net: n, amps, lo: amps, hi: amps, eff: amps, complete: true, why: [], ins: n === r.nets[0] ? pl : k, outs: n === r.nets[0] ? k : pl }) } }
  if (blank.length) questions.push({ key: blank[0].key, text: `Welcher Strom fließt höchstens über die Relaiskontakte an ${blank.flatMap(r => r.refs).filter((x, i, l) => l.indexOf(x) === i).join(', ')}?${blank.length > 1 ? ' Die erste Angabe gilt für alle, abweichende je Klemme eintragen.' : ''}`, units: ['amps'], why: blank[0].why, minor: true })
  // Jede Eingabe wirkt sichtbar oder steht hier mit dem Grund. Eine Last, zu der kein Weg führt, darf nicht still fehlen
  if (known.length) for (const r of rows) {
    if (r.role !== 'last' || !hasLoad(r.input) || reached.has(r) || r.input.amps === 0 || r.input.watts === 0) continue
    // Ausgang nach Masse, dessen Last an einer fremden Versorgung hängt: Schalter und Masse führen den Strom trotzdem
    note(`${what(r)}: Die Angabe ${sayLoad(r.input)} wird nicht verwendet, denn der Weg von der Versorgung dorthin ist nicht erkannt. Die Ströme davor sind Mindestwerte.`)
  }
  for (const [k, q] of Object.entries(board.plugs ?? {})) {
    if (!hasLoad(q) || used.has(k) || q.amps === 0 || q.watts === 0) continue
    const row = rows.find(r => r.key === k || r.nets.some(n => name(n) === clean(k))); if (row && (row.role === 'last' && known.length || row.role === 'quelle')) continue
    note(row ? row.role === 'last' ? '' : `${k}: Die Angabe wird nicht verwendet, denn der Anschluss gilt als ${row.role === 'masse' ? 'Masse' : 'Signal'}.` : k.startsWith('=') ? `Strom der Schiene ${clean(k.slice(1))}: Die Angabe wird nicht verwendet, der Leistungsbaum erreicht diese Schiene nicht.` : k.startsWith('#') ? `${k.slice(1)}: Die Leistung wird nicht verwendet, die Stufe ist inzwischen erkannt oder nicht erreichbar.` : `${clean(k)}: Die Angabe wird nicht verwendet, dieses Netz liegt an keinem Stecker mehr.`)
  }
  // Schienen mit Verbrauchern, die keine Quelle erreicht
  if (known.length === sources.length && sources.length) {
    const dry = c.parts.filter(f => (c.isIC(f) || c.pk(f).kind === 'module') && !isEsdArray(f) && !stageParts.has(f)).map(f => ({ f, n: home(f) })).filter(x => x.n !== undefined && !flows.has(x.n)), l = [...new Set(dry.map(x => x.n!))]
    // Führt ein Anschluss eines gerechneten Bausteins, ein Transistor oder ein kleiner Widerstand dorthin, fehlt dieser Strom in den Schienen davor
    const fed = l.some(n => at(n).some(f => (/^(Q|T|D|L|FB|F)$/.test(prefix(f)) || /^R/.test(prefix(f)) && (ohmOf(f) ?? 1e9) <= 100 || c.isIC(f) && role(f, n).length > 0 && !role(f, n).some(s.supply)) && c.nets(f).some(m => m !== n && !c.gnd(m) && (flows.get(m)?.amps ?? 0) > 0)))
    if (fed) for (const f of flows.values()) if (f.complete) { f.complete = false; f.why = [`Verbraucher an ${l.slice(0, 2).map(name).join(', ')} sind nicht eingerechnet`] }
    if (l.length) note(`Nicht eingerechnet, weil der Weg von der Versorgung dorthin nicht erkannt ist: ${l.slice(0, 4).map(name).join(', ')}${l.length > 4 ? ` und ${l.length - 4} weitere` : ''}.`)
  }
  // Aufgesetzte Stromschienen und Laschen: Die Stromrechnung kennt nur das Kupfer der Platine
  const bars = c.parts.filter(f => c.nets(f).length === 1 && !s.isPlug(f) && !c.isIC(f) && /SCHIENE|LASCHE|BUS.?BAR|KUPFER|COPPER/i.test(`${f.value} ${f.lib}`) && f.pads.some(p => f.pads.some(q => Math.hypot(p.at.x - q.at.x, p.at.y - q.at.y) > 10)))
  if (bars.length && known.length) note(`${bars.map(f => f.ref).join(', ')}: Aufgesetzte Stromschienen leiten mit, gerechnet wird nur das Kupfer der Platine. Stromdichte, Spannungsabfall und Kupferwärme an ${[...new Set(bars.flatMap(c.nets))].map(name).join(', ')} kommen darum zu hoch heraus.`)
  if (!sources.length) note('Keine Versorgung erkannt. Bei dem Stecker, über den die Platine Strom bekommt, „Versorgung“ wählen.')
  for (const r of mainOpen) if (unset.includes(r)) questions.push({ key: r.key, text: `Was hängt an ${r.refs.join(', ')} (${r.title})?`, units: r.kind === 'dreh' ? ['amps', 'watts'] : ['ohm', 'watts', 'amps'], why: r.why })
  return { rows, sources: tops.sort((a, b) => b.watts - a.watts), flows, volts, ac, questions, notes, unset, ...(balance ? { balance } : {}), duty, idle, fets, diodes, drops, upTo, zeners, stages: [...stages.values()], ready: tops.some(t => t.amps > 0) }
}
