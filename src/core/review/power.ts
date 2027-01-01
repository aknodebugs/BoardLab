// Energiepfad: was beim Einstecken, bei mehreren Versorgungen und bei leerem Akku passiert. Einschaltstrom und Überschwingen am Eingang
// (gerechnet mit der Anlaufrechnung aus sim/studies.ts), Sicherungen, Kontaktstrom, Rückspeisung zwischen Versorgungen, Verpolschutz,
// Schutz an langen Leitungen, Reglerreserve und Mindestspannung der Controller. Form der Ergebnisse wie in derating.ts: Wert, Grenze,
// Quelle und in Ordnung / nicht in Ordnung / nicht geprüft. Kabel und Netzteil kennt die Platine nicht – ihre Werte sind Annahmen,
// stehen im Befund und führen höchstens zu einer Warnung.
import { cellText } from '../parts/battery'
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import type { Basis, Input } from '../calc/basis'
import { TERMINALS } from '../design/loads'
import { mpnOf } from '../export/jlc'
import { fuseOf } from '../export/partNumber'
import { catalogLimits } from '../parts/catalog'
import { netLeaf } from '../netNames'
import { partValue } from '../circuit/values'
import { faradOf, ohmOf, type PartLibrary } from '../parts/resolve'
import { mainsOf } from '../safety/mains'
import { batteryModel, biasHalf, diodeModel, esrModel, PROTECT_RE, regRow, tvsModel } from '../sim/models'
import { VT_DEFAULT, type SimElem, type SimNetlist } from '../sim/netlist'
import { startup } from '../sim/studies'
import { capKind, collector, deratingChecks, sheetClashes, fetChannel, fetNets, fieldAmps, isFet, limitCtx, limitFindings, prefix, railLoad, ratedVolts, show, type DeratingProfile, type LimitCheck, type LimitCtx } from './derating'
import { DEVBOARD } from './esp32'
import { polarityFet, reverseLoads, switchedNets } from './feeds'
import { feedCurrents, shortFeeds } from './feedCurrent'
import { clampCheck } from './clamp'
import { diodeEnds } from './diodes'
import { isConnector, pinRating } from './mate'
import { caseSize, DC_BIAS, dielectricOf, mlccRetention, type PhysFinding } from './physics'
import { findMuxes, regulatorNets, type NetVoltage, type RegulatorNets } from './voltages'

const pct = (x: number) => `${Math.round(x * 100)} %`
const guess = (name: string, value: string, source: string, ask?: string): Input => ({ name, value, trust: 'geschaetzt', source, ...(ask ? { ask } : {}) })
const isDiode = (f: Footprint) => /^(D|CR)$/.test(prefix(f)) && !/LED/i.test(f.lib)
const isTvs = (f: Footprint) => /^(RV|VDR|MOV|TVS|GDT|VAR)$/.test(prefix(f)) || PROTECT_RE.test(`${f.value} ${f.lib.split(':').pop()} ${mpnOf(f.props)}`)
const IDEAL = /LM747[02]\d|LM5050|LM5051|LTC43(5|6|7)\d|LTC441\d|MAX16141|TPS25(9|4)\d|TPS2660|TPS2663|TPS1663|LM66\d00|MAX4070\d|SM74611|DZDH0401/i
const BRIDGE = /^(MB\dS|DB10\d|KBP|KBU|GBU|GBJ|DF\d+S?|ABS\d|B\d+(C|S)\d)|bridge|gleichrichter/i

/** Netz der Kathode nach Pinname oder KiCad-Zählung. Der Balken im Druck genügt für ein Urteil nicht, und Pad 1 ist in anderen Bibliotheken oft die Anode. */
const cathodeNet = (c: LimitCtx, f: Footprint): number | undefined => {
  const minus = f.pads.find(x => (c.roles(f).get(x.num) || x.num) === '-'), e = diodeEnds(c, f)
  return minus?.net || (e && e.how !== 'Druck' ? e.k : undefined)
}

// ---------------------------------------------------------------- Einspeisungen
export type EntryKind = 'usb' | 'batterie' | 'buchse' | 'klemme' | 'stecker' | 'leiste'
export const ENTRY_TEXT: Record<EntryKind, string> = { usb: 'USB-Buchse', batterie: 'Batterie', buchse: 'Netzteilbuchse', klemme: 'Schraubklemme', stecker: 'Versorgungsstecker', leiste: 'Stiftleiste' }
export interface PowerEntry {
  f: Footprint; kind: EntryKind; net: number; v?: number
  /** Kontakte an diesem Netz und an Masse */
  pins: number; gndPins: number
  /** speist ein, gibt aus, oder aus der Platine nicht zu erkennen */
  role: 'ein' | 'aus' | 'offen'
}
const SUPPLY_NET = /^\+?(V?IN\d?|V_?IN\w*|DC_?IN|PWR_?IN|V?BATT?\d?|V_BAT\w*|AKKU|SOLAR|PV|V_?SUP\w*|VPOE|VMOT|V_?MOTOR|VM|VS|VCC_?IN|VEXT|VRAW|RAW|UB|KL30|\d+V\d*(_?IN)?)\+?$/i

/** Netze, die über Sicherung, Ferrit, Spule oder eine Brücke bis 0,5 Ω galvanisch zusammenhängen: Netz → Vertreter */
export function galvanicGroups(c: LimitCtx): (n: number) => number {
  const up = new Map<number, number>(), root = (n: number): number => { let r = n; while (up.has(r)) r = up.get(r)!; return r }
  for (const f of c.parts) {
    const n = c.nets(f), p = prefix(f); if (n.length !== 2 || n.some(c.gnd) || n.some(c.sw)) continue
    if (/^(F|FU|FB|L|NT)$/.test(p) || p === 'R' && (ohmOf(f) ?? 1) <= 0.5) { const a = root(n[0]), b = root(n[1]); if (a !== b) up.set(a, b) }
  }
  return root
}
/** Leitung zum Akku mit Stecker: Der ist gegen Verdrehen gesichert, ein Halter mit losen Zellen nicht */
const PLUG = /JST|(^|:)(PH|XH|SH|ZH|GH)-?\d|CONN|HEADER|WTB|MOLEX|XT[369]0|KLEMME|TERMINAL/i
function kindOf(c: LimitCtx, f: Footprint): EntryKind | undefined {
  const k = c.pk(f).kind, t = `${f.value} ${f.lib}`
  if (prefix(f) === 'BT' || k === 'battery' || !PLUG.test(t) && cellText(c.board, f) !== undefined || c.nets(f).some(n => c.volts.get(n)?.sources.some(s => s.kind === 'batterie' && s.refs?.includes(f.ref)))) return 'batterie'
  if (/^(NT|TP|H|MH)$/.test(prefix(f)) || k === 'mech' || /^crystal/.test(k) || !isConnector(f)) return undefined
  if (k === 'usb' || /USB/i.test(t)) return 'usb'
  if (/barrel|DC.?JACK|(^|[^A-Z])DC-?00\d|PJ-0|hohlstecker|DCJ/i.test(t)) return 'buchse'
  if (k === 'terminal' || /terminal.?block|klemme/i.test(t)) return 'klemme'
  // Ein Stecker, der nur Plus und Masse führt, ist ein Versorgungsstecker; sonst eine Leiste mit Versorgung unter anderem
  const n = c.nets(f); return n.length === 2 && n.some(c.gnd) ? 'stecker' : 'leiste'
}
export function powerEntries(c: LimitCtx, root = galvanicGroups(c), regs = regList(c)): PowerEntry[] {
  const out: PowerEntry[] = [], hot = mainsOf(c.board).hot, switched = switchedNets(c), fed = new Set([...regs.map(r => r.g.out).filter((n): n is number => !!n), ...madeHere(c, regs)].map(root)), mux = new Set(findMuxes(c.board).map(m => root(m.out)))
  for (const f of c.parts) {
    const kind = kindOf(c, f); if (!kind || c.nets(f).some(n => hot.has(n))) continue
    const pads = f.pads.filter(p => isPin(p)), gndPins = new Set(pads.filter(p => p.net && c.gnd(p.net)).map(p => p.num)).size
    for (const net of c.nets(f)) {
      const x = c.volts.get(net), v = x?.v, leaf = netLeaf(c.board.nets[net] ?? '')
      if (c.gnd(net) || v !== undefined && v <= 0 || v === undefined && !SUPPLY_NET.test(leaf) || c.sw(net)) continue
      // „IN1" am Portpin eines Bausteins ist ein Signaleingang, keine Versorgung
      if (v === undefined && /^IN\d?$/i.test(leaf) && c.on(net).some(q => c.isIC(q.f) && /^(P[A-K]\d|GPIO|IO\d|GP\d|D\d|A\d)/.test(c.roles(q.f).get(q.pad.num) ?? ''))) continue
      if (x && x.sources.every(s => s.kind === 'teiler')) continue
      if (kind === 'usb' && !x?.sources.some(s => s.kind === 'usb')) continue
      const t = `${f.value} ${c.name(net)}`, host = kind === 'usb' && /USB[-_ ]?A([^A-Z]|$)|host/i.test(`${f.value} ${f.lib}`)
      const role: PowerEntry['role'] = host || switched.has(net) || /OUT|AUSG|LOAD|LAST|LED|MOTOR|FAN|L(Ü|UE)FTER|RELA|FUSED|SWITCHED|GESICHERT|GESCHALTET/i.test(t) ? 'aus' : kind === 'usb' || kind === 'batterie' ? 'ein' : fed.has(root(net)) || mux.has(root(net)) ? 'aus' : kind === 'leiste' ? 'offen' : 'ein'
      out.push({ f, kind, net, v, role, gndPins, pins: new Set(pads.filter(p => p.net === net).map(p => p.num)).size })
    }
  }
  // Klemme ohne Masse neben einem Anschluss mit Masse am selben Netz: Lastklemme (Plus und geschalteter Ausgang)
  for (const e of out) if (e.role === 'ein' && e.kind !== 'usb' && !e.gndPins && out.some(o => o.f !== e.f && o.gndPins && root(o.net) === root(e.net))) e.role = 'aus'
  // Speiseklemme für Fühler: Das Netz bekommt seinen Strom nur über eine Diode von einem Regler der Platine (Kathode zur Klemme) und versorgt auf der
  // Platine selbst nichts. Dann ist die Klemme ein Abgang, an dem niemand einspeist. Hängt am Netz ein Verbraucher, bleibt sie eine Einspeisung.
  for (const e of out) if (e.role === 'ein' && (e.kind === 'klemme' || e.kind === 'stecker')) {
    const on = [...new Set(c.on(e.net).map(q => q.f))].filter(f => f !== e.f && !isConnector(f) && !isTvs(f) && !(/^C\d/.test(f.ref) && c.nets(f).some(c.gnd)))
    const feeds = (f: Footprint) => isDiode(f) && c.nets(f).length === 2 && cathodeNet(c, f) === e.net && c.nets(f).some(n => n !== e.net && fed.has(root(n)))
    if (on.length && on.every(feeds)) e.role = 'aus'
  }
  // Mehrere Anschlüsse am selben Netz: nur der eindeutigste gilt als Einspeisung, die übrigen können Abgänge sein
  const rank: EntryKind[] = ['usb', 'buchse', 'batterie', 'stecker', 'klemme', 'leiste']
  for (const e of out) if (e.role === 'ein' && (e.kind === 'klemme' || e.kind === 'stecker') && !/IN|EIN|SUPPLY|PWR|POWER/i.test(e.f.value) && out.some(o => o !== e && o.f !== e.f && o.role === 'ein' && root(o.net) === root(e.net) && rank.indexOf(o.kind) < rank.indexOf(e.kind))) e.role = 'offen'
  return out
}
/** Netze, die ein nicht erkannter Schaltregler auf der Platine erzeugt: An seinem Ausgang hängen der Rückführteiler (Mitte am Baustein, Fuß an Masse) und die
 *  Drossel, deren anderes Ende am selben Baustein liegt; beim Auf-/Abwärtsregler liegen beide Enden am Baustein und der Ausgang direkt daran. Ohne Pinnamen
 *  bleibt offen, was der Teiler sonst wäre (Einschaltschwelle am Eingang): Gibt es zwei solche Netze, wird nichts behauptet. */
export function madeHere(c: LimitCtx, regs: Reg[]): number[] {
  const known = new Set(regs.map(r => r.f)), ends = (f: Footprint) => c.nets(f).length === 2 ? c.nets(f) : []
  return c.parts.filter(f => c.isIC(f) && !known.has(f)).flatMap(f => {
    const mine = c.nets(f).filter(n => !c.gnd(n)), res = (n: number) => c.on(n).filter(q => prefix(q.f) === 'R' && ends(q.f).length).map(q => c.far(q.f, n)[0])
    const tops = [...new Set(mine.flatMap(m => { const l = res(m); return l.some(c.gnd) && c.on(m).every(q => q.f === f || /^(R|C|TP)$/.test(prefix(q.f))) ? l.filter(n => !c.gnd(n)) : [] }))]
    const coils = [...new Set(mine.flatMap(m => c.on(m).map(q => q.f)))].filter(q => prefix(q) === 'L' && ends(q).length).map(ends)
    const bridge = coils.some(e => e.every(n => mine.includes(n) && c.on(n).every(q => q.f === f || /^(L|C|R)$/.test(prefix(q.f)))) && !e.some(n => tops.includes(n)))
    const hit = tops.filter(n => coils.some(e => e.includes(n) && e.some(m => m !== n && mine.includes(m))) || bridge && mine.includes(n))
    // Der Eingang muss ein anderes Netz sein, sonst ist es keine Umwandlung
    return hit.length === 1 && mine.some(m => m !== hit[0] && !res(m).includes(hit[0]) && !coils.some(e => e.includes(m)) && c.on(m).some(q => q.f !== f)) ? hit : []
  })
}
interface Reg { f: Footprint; g: RegulatorNets }
export const regList = (c: LimitCtx): Reg[] => c.parts.filter(c.isIC).flatMap(f => { const g = regulatorNets(c.board, f, c.gnd, c.roles(f)); return g?.out ? [{ f, g }] : [] })

// ---------------------------------------------------------------- Einschaltvorgang
/** Annahmen je Einspeisung: Hin- und Rückleitung zusammen. Zwei Adern nebeneinander haben etwa 0,7 µH je Meter (µ0/π · ln(Abstand/Radius)). */
export const CABLE: Record<EntryKind, { len: number; l: number; r: number; text: string }> = {
  usb: { len: 1, l: 0.7e-6, r: 0.25, text: '1 m USB-Kabel, 0,7 µH, 0,25 Ω mit Stecker und Quelle' },
  buchse: { len: 1.5, l: 1e-6, r: 0.15, text: '1,5 m Netzteilleitung, 1 µH, 0,15 Ω mit Quelle' },
  klemme: { len: 1, l: 0.7e-6, r: 0.1, text: '1 m Leitung, 0,7 µH, 0,1 Ω mit Quelle' },
  batterie: { len: 0.1, l: 0.1e-6, r: 0.02, text: '10 cm Anschluss, 0,1 µH, 0,02 Ω' },
  stecker: { len: 0.3, l: 0.25e-6, r: 0.05, text: '30 cm Leitung, 0,25 µH, 0,05 Ω mit Quelle' },
  leiste: { len: 0.3, l: 0.25e-6, r: 0.05, text: '30 cm Leitung, 0,25 µH, 0,05 Ω mit Quelle' }
}
export interface Stage { nets: number[]; elems: SimElem[]; nodes: string[]; /** Summe der Nennkapazitäten in F */ farad: number; caps: Footprint[]; fuses: Footprint[]; diodes: Footprint[]; /** Dioden, deren Richtung nicht zu erkennen war: direkt am Anschluss als leitend angenommen */ guessed?: Footprint[] }
/** Kaltwiderstand einer Sicherung (Richtwert): etwa 0,1 V Abfall bei Nennstrom, PTC das Dreifache */
const fuseOhm = (f: Footprint) => { const a = fuseRating(f)?.amps ?? 1; return (isPtc(f) ? 0.3 : 0.1) / a }
/** Alles, was beim Einstecken sofort Spannung bekommt: hinter Sicherung, Ferrit, Spule, kleinem Widerstand, Diode in Durchlassrichtung und Verpolschutz-MOSFET. Regler und Lastschalter bilden die Grenze. */
export function firstStage(c: LimitCtx, start: number): Stage {
  const s: Stage = { nets: [start], elems: [], nodes: ['0', `n${start}`], farad: 0, caps: [], fuses: [], diodes: [], guessed: [] }, id = (n: number) => { if (c.gnd(n)) return 0; const k = `n${n}`; let i = s.nodes.indexOf(k); if (i < 0) { i = s.nodes.length; s.nodes.push(k) } return i }
  const seen = new Set<Footprint>()
  for (let q = 0; q < s.nets.length && s.nets.length < 24; q++) {
    const n = s.nets[q], go = (m: number) => { if (!s.nets.includes(m)) s.nets.push(m) }
    for (const { f } of c.on(n)) {
      if (seen.has(f)) continue
      const p = prefix(f), far = c.far(f, n), m = far[0]
      if (far.length === 1 && /^(C|CE|EC|TC|CP)$/.test(p) && c.gnd(m)) {
        seen.add(f); const cf = faradOf(f); if (!cf) continue
        s.caps.push(f); s.farad += cf
        const k = capKind(c, f), size = caseSize(f), d = dielectricOf(f), di = d && d !== 'C0G' && d !== 'other' ? d : 'X5R', un = DC_BIAS[di].n
        const u0 = k === 'keramik' && size && d !== 'C0G' && cf >= 1e-7 ? biasHalf(u => mlccRetention(cf, size, di, u), un) : undefined
        s.elems.push({ t: 'C', ref: f.ref, a: id(n), b: 0, c: cf, esr: esrModel(cf, k === 'folie' ? 'film' : k === 'keramik' ? 'keramik' : k === 'polymer' ? 'film' : k, ratedVolts(f)?.v).typ, ...(u0 ? { u0, un } : {}) })
      } else if (far.length === 1 && !c.gnd(m) && (/^(F|FU)$/.test(p) || p === 'R' && (ohmOf(f) ?? 99) <= 10 || p === 'NT')) {
        seen.add(f); if (/^F/.test(p)) s.fuses.push(f)
        s.elems.push({ t: 'R', ref: f.ref, a: id(n), b: id(m), r: Math.max(1e-3, /^F/.test(p) ? fuseOhm(f) : ohmOf(f) ?? 1e-3) }); go(m)
      } else if (far.length === 1 && !c.gnd(m) && /^(L|FB)$/.test(p) && !c.sw(m)) {
        seen.add(f); const l = partValue(f, 'H').value
        // Ferrit: beim Einschaltstrom gesättigt, bleibt nur sein Gleichstromwiderstand
        s.elems.push(l ? { t: 'L', ref: f.ref, a: id(n), b: id(m), l: l.v, rs: l.dcr ?? 0.05 } : { t: 'R', ref: f.ref, a: id(n), b: id(m), r: 0.05 }); go(m)
      } else if (far.length === 1 && isDiode(f) && !isTvs(f)) {
        // Unbekannte Richtung: Am Anschluss selbst kommt nur Strom auf die Platine, wenn die Diode von ihm weg leitet; weiter innen bleibt es offen
        const k = cathodeNet(c, f); if (c.gnd(m) || (k === undefined ? n !== start : k !== m)) continue
        if (k === undefined) (s.guessed ??= []).push(f)
        seen.add(f); const el = diodeModel(f.value, undefined).el
        s.diodes.push(f); s.elems.push({ t: 'D', ref: f.ref, a: id(n), k: id(m), is: el.is, n: el.n, vt: VT_DEFAULT, rs: el.rs }); go(m)
      } else if (far.length === 1 && isTvs(f) && c.gnd(m)) {
        seen.add(f); const el = tvsModel(`${f.value} ${mpnOf(f.props)}`)?.el
        if (el) s.elems.push({ t: 'D', ref: f.ref, a: 0, k: id(n), is: el.is, n: el.n, vt: VT_DEFAULT, rs: el.rs, bv: el.bv, ibv: el.ibv, nvz: el.nvz })
      } else { const t = polarityFet(c, f, n); if (t !== undefined) { seen.add(f); s.elems.push({ t: 'R', ref: f.ref, a: id(n), b: id(t), r: (c.data(f)?.rdsOn ?? 50) * 1e-3 }); go(t) } }
    }
  }
  return s
}
/** größte gemessene Überhöhung an Keramikkondensatoren: 57,2 V an 24 V (Analog Devices/Linear Technology AN88, Tabelle 1: 1 µH, 10 µF) */
export const HOTPLUG_MAX = 57.2 / 24
export interface Inrush { peak: number; /** Stromwärmeintegral der ersten Ladespitze in A²s */ i2t: number; /** höchste Spannung je Netz */ vpk: Map<number, number>; ok: boolean; basis: Basis }
/**
 * Einstecken unter Spannung: Quelle und Kabel schalten auf die leeren Kondensatoren der ersten Stufe (Last nicht mitgerechnet).
 * bias = false rechnet mit Nennkapazitäten (untere Schätzung der Spitze), true mit dem Kapazitätsverlust unter Spannung. Das Verlustmodell gilt
 * nur bis zur Nennspannung und überschätzt darüber; deshalb begrenzt HOTPLUG_MAX die obere Schätzung.
 */
export function hotPlug(s: Stage, v: number, cable: { l: number; r: number }, extraR = 0, bias = false): Inrush {
  const nodes = [...s.nodes, '~quelle', '~kabel'], a = nodes.length - 2, k = nodes.length - 1, r = cable.r + extraR
  const nl: SimNetlist = { nodes, elems: [...s.elems.map(e => e.t === 'C' && !bias ? { ...e, u0: undefined, un: undefined } : e), { t: 'V', ref: 'Einspeisung', a, b: 0, wave: { kind: 'dc', v }, rs: r / 2 }, { t: 'L', ref: 'Kabel', a, b: k, l: cable.l, rs: r / 2 }, { t: 'R', ref: 'Stecker', a: k, b: 1, r: 1e-3 }, { t: 'R', ref: 'Last', a: 1, b: 0, r: 1e5 }] }
  const lc = Math.sqrt(cable.l * Math.max(s.farad, 1e-9)), rs = r + s.elems.reduce((x, e) => x + (e.t === 'R' ? e.r : 0), 0), res = startup(nl, { nets: s.nodes.slice(1), ramp: lc / 20, tstop: 12 * lc + 6 * rs * s.farad })
  const cur = res.traces.find(t => t.label === 'I(Einspeisung)')!.y, vpk = new Map<number, number>()
  let i2t = 0; for (let i = 1; i < res.t.length; i++) i2t += 0.5 * (cur[i] ** 2 + cur[i - 1] ** 2) * (res.t[i] - res.t[i - 1])
  s.nets.forEach(n => { const y = res.traces.find(t => t.label === `U(n${n})`)?.y; if (y) vpk.set(n, y.reduce((m, x) => Math.max(m, x), 0)) })
  return { peak: res.inrush.find(x => x.source === 'Einspeisung')?.peak ?? NaN, i2t, vpk, ok: res.status === 0, basis: res.basis }
}

// ---------------------------------------------------------------- Sicherungen und Kontakte
export const isPtc = (f: Footprint) => /PTC|poly.?(fuse|switch)|resettable|r(ü|ue)ckstell|(^|[^A-Z])(n|mini|micro|pico|femto)?SMDC?\d{3}|MF-[A-Z]+\d{3}|\d{4}L\d{3}|0ZC|RXEF|BSMD\d/i.test(`${f.value} ${f.lib.split(':').pop()} ${mpnOf(f.props)}`)
/** Nennstrom (PTC: Haltestrom) und Nennspannung einer Sicherung aus Wert, Feldern oder Typcode (MF-MSMF050 = 0,5 A, 1812L110 = 1,1 A) */
export function fuseRating(f: Footprint): { amps?: number; volts?: number; i2t?: number } {
  const t = `${f.value} ${mpnOf(f.props)}`, num = (s: string) => +s.replace(',', '.')
  const m = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(m?)A(?![a-z²])/i.exec(f.value), code = isPtc(f) ? /(?:SMDC?|MF-[A-Z]+|\d{4}L|RXEF|0ZC[A-Z]\d?)(\d{3})/i.exec(t) : null
  const v = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*V(?![a-z])/i.exec(f.value), e = Object.entries(f.props ?? {}).find(([k, x]) => x && /i.?[²2^]+.?t|schmelz|melting/i.test(k)), im = e && /(\d+(?:[.,]\d+)?)/.exec(e[1])
  const nr = fuseOf((mpnOf(f.props) || f.value).toUpperCase()), kat = catalogLimits(f)
  return { amps: m ? num(m[1]) * (m[2] ? 1e-3 : 1) : code ? +code[1] / 100 : fieldAmps(f, /hold|halte|current|strom/i) ?? nr?.amps ?? kat?.amps, volts: v ? num(v[1]) : nr?.volts ?? kat?.volts, i2t: im ? num(im[1]) : undefined }
}
/** Zulässiger Strom je Kontakt. Reihen mit bekanntem Katalogwert, sonst Richtwert nach Raster (mate.ts). */
export function contactRating(c: LimitCtx, f: Footprint, kind?: EntryKind): { a: number; from: string; guess: boolean; total?: boolean } {
  const t = `${f.lib.split(':').pop()} ${f.value} ${mpnOf(f.props)}`.toUpperCase(), J: [RegExp, number, string][] = [[/(JST_|[^A-Z]|^)VH([^A-Z]|$)/, 10, 'JST VH 3,96 mm: 10 A mit AWG 16'], [/(JST_|[^A-Z]|^)B?\d*B?-?XH([^A-Z]|$)/, 3, 'JST XH 2,5 mm: 3 A mit AWG 22'], [/(JST_|[^A-Z]|^)(S\d*B-)?PH-?([^A-Z]|$|K|SM)/, 2, 'JST PH 2,0 mm: 2 A mit AWG 24'], [/(JST_|[^A-Z]|^)(GH|SH)([^A-Z]|$)/, 1, 'JST GH/SH: 1 A']]
  if (kind === 'usb') return /TYPE-?C|USB-?_?C([^A-Z]|$)|USB4/.test(t) || f.pads.some(p => /^[AB]\d/i.test(p.num)) ? { a: 3, total: true, guess: false, from: 'USB Type-C: 3 A über ein normales Kabel (5 A nur mit gekennzeichnetem 5-A-Kabel) – allgemeine Kenntnis, Spezifikation nicht nachgelesen' } : /MICRO/.test(t) ? { a: 1.8, total: true, guess: false, from: 'Micro-USB, Stromversorgungskontakte: 1,8 A – allgemeine Kenntnis, Spezifikation nicht nachgelesen' } : (() => {
    // Typ A, B, Mini: kein gelesener Katalogwert, deshalb Richtwert; gestapelte Buchsen haben je Anschluss einen eigenen Kontakt
    const ports = /STACK|DUAL|DOUBLE|DOPPEL|(^|[^0-9])2X(?!\d)/.test(t) ? 2 : 1
    return { a: 1.5 * ports, total: true, guess: true, from: `Richtwert für USB Typ A, B oder Mini: 1,5 A je Anschluss${ports > 1 ? `, ${ports} Anschlüsse` : ''}, Datenblatt der Buchse gilt` }
  })()
  const mk = TERMINALS.find(x => f.lib.includes(`${x.series}-`)); if (mk) return { a: mk.amps, from: `Phoenix ${mk.name}, Nennstrom laut Hersteller`, guess: false }
  if (/XT(30|60|90)/.test(t)) { const s = /XT(30|60|90)/.exec(t)![1]; return { a: { '30': 15, '60': 30, '90': 45 }[s]!, guess: false, from: `AMASS XT${s}: Dauerstrom – allgemeine Kenntnis, Datenblatt nicht nachgelesen` } }
  for (const [re, a, from] of J) if (re.test(t)) return { a, from, guess: false }
  const kat = catalogLimits(f); if (kat?.amps) return { a: kat.amps, from: `aus Katalog (${kat.code})`, guess: false }
  const v = /(?<![\d.])(\d+(?:[.,]\d+)?)\s*A(?![A-Z])/i.exec(f.value); if (v && kind === 'klemme') return { a: +v[1].replace(',', '.'), from: 'Wertfeld', guess: false }
  const ps = f.pads.filter(p => isPin(p)); let pitch = Infinity
  for (let i = 0; i < Math.min(ps.length, 40); i++) for (let j = i + 1; j < Math.min(ps.length, 40); j++) if (ps[i].num !== ps[j].num) { const d = Math.hypot(ps[i].local.x - ps[j].local.x, ps[i].local.y - ps[j].local.y); if (d > 0.05 && d < pitch) pitch = d }
  return { a: kind === 'klemme' && pitch >= 4.9 ? 10 : pinRating(Number.isFinite(pitch) ? pitch : undefined), guess: true, from: `Richtwert für ${Number.isFinite(pitch) ? show(pitch * 1e-3, 'm') : 'unbekanntes'} Raster, Datenblatt des Steckers gilt` }
}

// ---------------------------------------------------------------- Controller
/** Mindestspannung der Versorgung. Quellen: Datenblätter der Hersteller, Abschnitt „Recommended Operating Conditions" */
const MCU: { re: RegExp; name: string; vmin: number; wifi?: boolean; src: string }[] = [
  { re: /ESP32/i, name: 'ESP32', vmin: 3.0, wifi: true, src: 'Espressif, ESP32-Module: Versorgung 3,0–3,6 V, Quelle mindestens 500 mA – allgemeine Kenntnis, Datenblatt nicht nachgelesen' },
  { re: /ESP8266|ESP-?(01|07|12)/i, name: 'ESP8266', vmin: 3.0, wifi: true, src: 'Espressif, ESP-WROOM-02/ESP8266: 3,0–3,6 V empfohlen, Quelle mindestens 500 mA – allgemeine Kenntnis, Datenblatt nicht nachgelesen' },
  { re: /STM32(F1|F0|F2|F3|F7|H7|F4)/i, name: 'STM32', vmin: 2.0, src: 'ST, STM32F0/F1/F3: VDD ab 2,0 V (F4/F7 ab 1,8 V) – allgemeine Kenntnis, Datenblatt nicht nachgelesen' },
  { re: /STM32(G|L|U|W)/i, name: 'STM32', vmin: 1.8, src: 'ST, STM32G/L: VDD ab 1,65 bis 1,8 V je Typ – allgemeine Kenntnis, Datenblatt nicht nachgelesen' },
  { re: /RP2040|RP235\d/i, name: 'RP2040/RP2350', vmin: 1.8, src: 'Raspberry Pi, RP2040: IOVDD 1,8 oder 3,3 V – allgemeine Kenntnis, Datenblatt nicht nachgelesen' },
  { re: /NRF52/i, name: 'nRF52', vmin: 1.7, src: 'Nordic, nRF52832/nRF52840: VDD ab 1,7 V – allgemeine Kenntnis, Datenblatt nicht nachgelesen' },
  { re: /CH32V?(003|20\d|30\d)/i, name: 'CH32V', vmin: 2.7, src: 'WCH, CH32V003/CH32V20x: VDD ab 2,7 bzw. 2,4 V – allgemeine Kenntnis, Datenblatt nicht nachgelesen' }
]
/** ATmega48–328(P): zulässiger Takt nach Versorgung – 20 MHz ab 4,5 V, 10 MHz ab 2,7 V, 4 MHz ab 1,8 V, dazwischen linear (Datenblatt, „Speed Grades") */
export const avrVmin = (mhz: number) => mhz <= 4 ? 1.8 : mhz <= 10 ? 1.8 + (mhz - 4) * 0.15 : 2.7 + (mhz - 10) * 0.18

/** Alle Prüfungen am Energiepfad, auch die bestandenen und die nicht geprüften */
export function powerChecks(board: Board, o: { volts?: Map<number, NetVoltage>; lib?: PartLibrary; profile?: Partial<DeratingProfile>; ctx?: LimitCtx; cable?: Partial<Record<EntryKind, { l: number; r: number; text: string }>> } = {}): LimitCheck[] {
  const c = o.ctx ?? limitCtx(board, o), out: LimitCheck[] = [], add = collector(out)
  board = c.board
  const root = galvanicGroups(c), regs = regList(c), entries = powerEntries(c, root, regs), inputs = entries.filter(e => e.role === 'ein')
  const label = (e: PowerEntry) => `${e.f.ref} (${ENTRY_TEXT[e.kind]}, ${c.name(e.net)}${e.v !== undefined ? ` ${show(e.v, 'V')}` : ''})`
  const stages = new Map<PowerEntry, Stage>(inputs.map(e => [e, firstStage(c, e.net)]))
  const fuses = new Map<Footprint, { peak: number; i2t: number; from: string }>()

  // ---------- Einstecken: Eingangskapazität, Überschwingen, Schmelzenergie ----------
  const doneRoots = new Set<number>()
  for (const e of inputs) {
    const s = stages.get(e)!; if (doneRoots.has(root(e.net)) && e.kind !== 'usb') continue
    doneRoots.add(root(e.net))
    if (e.kind === 'usb') {
      const S = { rule: 'usb-inrush', what: 'Kapazität direkt an VBUS', unit: 'F', limit: 10e-6, source: 'USB 2.0, Abschnitt 7.2.4.1: Beim Einstecken höchstens 10 µF parallel zu 44 Ω, sonst Einschaltstrombegrenzung; USB Type-C nennt für die Senke 1–10 µF' }
      add(e.f, { ...S, value: s.farad, state: s.farad <= 12e-6 ? 'ok' : 'warn', refs: [e.f.ref, ...s.caps.map(x => x.ref)], detail: !s.caps.length ? `Hinter ${e.f.ref} hängt kein Kondensator ohne Schalter oder Regler dazwischen.` : `Beim Einstecken von ${e.f.ref} lädt der Anschluss sofort ${show(s.farad, 'F')} (${s.caps.slice(0, 6).map(x => `${x.ref} ${show(faradOf(x)!, 'F')}`).join(', ')}${s.caps.length > 6 ? ' …' : ''}). Der Stromstoß kann den USB-Anschluss abschalten oder andere Geräte am selben Hub stören. Bis 12 µF (Bauteiltoleranz) gilt die Grenze als eingehalten.`, todo: 'Größere Kondensatoren hinter einen Lastschalter mit Sanftanlauf oder hinter den Regler setzen.' })
    }
    const H = { rule: 'hotplug-voltage', what: 'Überschwingen beim Einstecken', unit: 'V', source: 'Anlaufrechnung (sim/studies.ts) mit Kabelinduktivität, Kondensator-ESR und Kapazitätsverlust unter Spannung; Effekt beschrieben in Analog Devices (Linear Technology) AN88 „Ceramic Input Capacitors Can Cause Overvoltage Transients"' }
    if (e.v === undefined) { add(e.f, { ...H, missing: 'Eingangsspannung nicht bekannt' }); continue }
    if (!s.caps.length) continue
    const cab = o.cable?.[e.kind] ?? CABLE[e.kind], ri = e.kind === 'batterie' ? batteryModel(`${e.f.value} ${e.f.lib}`)?.ri ?? 0.05 : 0
    let x: Inrush, y: Inrush; try { x = hotPlug(s, e.v, cab, ri); y = s.elems.some(q => q.t === 'C' && q.u0) ? hotPlug(s, e.v, cab, ri, true) : x } catch { add(e.f, { ...H, missing: 'Einschaltvorgang nicht berechenbar' }); continue }
    if (!x.ok) { add(e.f, { ...H, missing: 'Einschaltvorgang nicht berechenbar' }); continue }
    for (const f of s.fuses) fuses.set(f, { peak: x.peak, i2t: x.i2t, from: label(e) })
    // Schwächstes Bauteil hinter dem Eingang: Kondensatoren und Regler mit bekannter Grenze
    let worst: { u: number; hi: number; lim: number; who: string; ref: string } | undefined, blind = 0; const v0 = e.v
    const test = (n: number, lim: number | undefined, who: string, ref: string) => { const u = x.vpk.get(n); if (u === undefined) return; if (!lim) { blind++; return } const hi = Math.max(u, Math.min(y.ok ? y.vpk.get(n) ?? u : u, HOTPLUG_MAX * v0)); if (!worst || hi / lim > worst.hi / worst.lim) worst = { u, hi, lim, who, ref } }
    for (const f of s.caps) test(c.nets(f).find(n => !c.gnd(n))!, ratedVolts(f)?.v, `Nennspannung von ${f.ref}`, f.ref)
    for (const r of regs) if (r.g.inp && s.nets.includes(r.g.inp)) test(r.g.inp, c.data(r.f)?.vinMax, `höchste Eingangsspannung von ${r.f.ref} (${c.data(r.f)?.mpn ?? r.f.value})`, r.f.ref)
    const top = Math.max(...x.vpk.values()), how = `Beim Einstecken von ${label(e)} steigt die Spannung kurz auf ${show(top, 'V')} oder mehr, der Ladestrom erreicht ${show(x.peak, 'A')}`
    const as = [guess('Zuleitung', cab.text, 'typische Leitung dieser Anschlussart, nicht aus der Platine', `Wie lang ist die Leitung an ${e.f.ref}?`)]
    if (!worst) add(e.f, { ...H, value: top, missing: 'Spannungsfestigkeit der Bauteile am Eingang nicht bekannt', inputs: as, detail: `${how}.` })
    else add(e.f, { ...H, value: worst.u, limit: worst.lim, share: 1, state: worst.u > worst.lim ? 'warn' : worst.hi > worst.lim ? 'unknown' : 'ok', missing: worst.u <= worst.lim && worst.hi > worst.lim ? 'Spitze liegt je nach Keramiktyp und Leitung nahe an der Grenze' : undefined, inputs: as, refs: [e.f.ref, worst.ref], detail: `${how}. Durch den Kapazitätsverlust der Keramik sind an der schwächsten Stelle bis ${show(worst.hi, 'V')} möglich; erlaubt sind dort ${show(worst.lim, 'V')} (${worst.who}).${blind ? ` ${blind} ${blind === 1 ? 'Bauteil' : 'Bauteile'} am Eingang ohne bekannte Spannungsgrenze.` : ''}`, todo: 'Elko mit einigen 100 mΩ ESR parallel zu den Keramikkondensatoren, TVS-Diode am Eingang oder Bauteile mit höherer Nennspannung.' })
  }

  // ---------- Strom der Zuleitung ----------
  const feed = feedCurrents(c), FEED = { rule: 'feed-current', what: 'Strom der Zuleitung', unit: 'A', source: 'Knotenregel: Durch die Zuleitung fließt die Summe der Lasten dahinter; gerechnet mit allen Lasten gleichzeitig' }
  const short = shortFeeds(c, feed).sort((a, b) => b.amps - a.amps)
  if (short.length) {
    // ein Befund für den ganzen Weg: Klemme, Sicherung und Verpolschutz tragen denselben Strom
    const x = short[0], parts = [...new Set(short.flatMap(s => c.on(s.net).map(q => q.f)).filter(f => isConnector(f) || /^(F|FU)$/.test(prefix(f)) || isFet(c, f) && polarityFet(c, f, fetNets(c, f).d ?? -1) !== undefined))], f = parts[0] ?? c.on(x.net)[0].f
    add(f, { ...FEED, refs: [f.ref, ...parts.slice(1).map(p => p.ref)], value: x.amps, limit: x.stated, state: 'warn', title: `${c.name(x.net)}: ${show(x.stated, 'A')} eingetragen, die Lasten dahinter ziehen zusammen ${show(x.amps, 'A')}`,
      detail: `${x.from.slice(0, 6).join(', ')} ${x.from.length === 1 ? 'hängt' : 'hängen'} an ${short.map(s => c.name(s.net)).join(', ')}. Klemme, Sicherung, Verpolschutz und Bahnen davor sind mit dem kleineren Strom geprüft.`, todo: `Mindestens ${show(x.amps, 'A')} an ${short.map(s => c.name(s.net)).join(', ')} eintragen (set_net_rules, current) und neu prüfen. Laufen nie alle Lasten gleichzeitig, den Punkt mit Begründung freigeben.` })
  } else { const good = [...feed.need.values()].filter(x => c.amps(x.net) !== undefined).sort((a, b) => b.amps - a.amps)[0], f = good && c.on(good.net)[0]?.f; if (f) add(f, { ...FEED, value: good.amps, limit: c.amps(good.net), state: 'ok', detail: `${c.name(good.net)}: ${show(c.amps(good.net)!, 'A')} eingetragen, nötig ${show(good.amps, 'A')}.` }) }
  for (const x of feed.open) { const f = c.parts.find(p => p.ref === x.ref); if (f) add(f, { ...FEED, value: c.amps(x.net), missing: x.why }) }

  // ---------- Sicherungen ----------
  const mains = mainsOf(board).hot
  for (const f of c.parts) {
    if (!/^(F|FU)$/.test(prefix(f)) || c.nets(f).length !== 2) continue
    const r = fuseRating(f), ptc = isPtc(f), n = c.nets(f), l = n.map(c.amps), i = l.every(x => x !== undefined) ? Math.min(...l as number[]) : undefined
    // PTC: Haltestrom gilt bei 23 °C und sinkt um etwa 0,8 % je Kelvin (Bourns MF-MSMF, Littelfuse 1812L, Kennlinie „Thermal Derating")
    const lim = r.amps === undefined ? undefined : ptc ? r.amps * Math.max(0.2, 1 - 0.008 * Math.max(0, c.prof.ambient - 23)) : r.amps
    const S = { rule: 'fuse-load', what: ptc ? 'Dauerstrom der rückstellenden Sicherung' : 'Dauerstrom der Sicherung', unit: 'A', share: ptc ? 1 : c.prof.fuse, limit: lim, source: ptc ? 'Haltestrom bei 23 °C, je Kelvin darüber etwa 0,8 % weniger (Kennlinien Bourns MF-MSMF, Littelfuse 1812L; Richtwert)' : 'Littelfuse „Fuseology": Dauerstrom höchstens 75 % des Nennstroms (Sicherungen nach UL 248-14)' }
    if (!r.amps) add(f, { ...S, value: i, missing: 'Nennstrom der Sicherung nicht lesbar' })
    else if (i === undefined) add(f, { ...S, missing: 'Strom nicht eingetragen', inputs: n.filter(x => c.amps(x) === undefined).map(x => ({ name: `Strom ${c.name(x)}`, value: '', trust: 'fehlt' as const, net: board.nets[x], ask: `Welcher Strom fließt über ${f.ref}?` })) })
    else add(f, { ...S, value: i, detail: `Über ${f.ref} (${f.value}) sind ${show(i, 'A')} eingetragen, ${ptc ? `bei ${c.prof.ambient} °C hält sie etwa ${show(lim!, 'A')}` : `Nennstrom ${show(r.amps, 'A')}`}. Zu knapp ausgelegt löst sie ohne Fehler aus oder altert.`, todo: 'Sicherung mit höherem Nennstrom nehmen und prüfen, ob Leiterbahnen und Stecker ihn tragen.' })
    // Am Stromnetz trennt die Sicherung die volle Leiterspannung: 230 V gegen N, zwischen Außenleitern 400 V. Hinter einem Gleichrichter ist sie nicht bekannt.
    const hs = n.map(x => mains.get(x)).filter(x => !!x), role = hs.find(x => x!.role !== 'N')
    if (role) {
      const V = { rule: 'fuse-voltage', what: 'Spannung an der Sicherung', unit: 'V', limit: r.volts, share: 1, source: 'Nennspannung der Sicherung: bis dahin löscht sie den Lichtbogen sicher (IEC 60127); Netz 230/400 V nach IEC 60038' }, dc = role.role === 'prim' ? role.dc?.volts : undefined
      const u = role.role === 'prim' ? dc : 230, phases = new Set([...mains.values()].map(x => x.role).filter(x => /^L\d$/.test(x))).size > 1
      if (!u) add(f, { ...V, missing: 'Spannung hinter dem Gleichrichter nicht bekannt' })
      else if (!r.volts) add(f, { ...V, value: u, missing: 'Nennspannung fehlt' })
      else if (phases && r.volts >= u && r.volts < 400) add(f, { ...V, value: 400, missing: 'mehrere Außenleiter: reicht nur, wenn die Last gegen N liegt' })
      else add(f, { ...V, value: u, inputs: role.sure ? [] : [guess('Netzspannung', '230 V', `am Namen ${c.name(n.find(x => mains.get(x) === role)!)} vermutet`)], detail: `${f.ref} (${f.value}) liegt am Stromnetz und trennt ${show(u, 'V')}, zulässig sind ${show(r.volts, 'V')}. Eine Sicherung mit zu kleiner Nennspannung löscht den Lichtbogen nicht und kann platzen oder weiter leiten.`, todo: `Sicherung für mindestens ${phases ? '400' : u > 250 ? show(u, 'V').replace(' V', '') : '250'} V nehmen, im Halter mit Netzabstand.` })
    }
    const u = role ? -1 : Math.max(...n.map(x => c.v(x) ?? -1))
    if (u > 0) { const V = { rule: 'fuse-voltage', what: 'Spannung an der Sicherung', unit: 'V', value: u, limit: r.volts, share: 1, source: 'Nennspannung der Sicherung: bis dahin löscht sie den Lichtbogen sicher (IEC 60127)' }; if (!r.volts) add(f, { ...V, missing: 'Nennspannung fehlt' }); else add(f, { ...V, detail: `${f.ref} trennt ${show(u, 'V')}, zulässig sind ${show(r.volts, 'V')}.`, todo: 'Sicherung mit höherer Nennspannung nehmen.' }) }
    const x = fuses.get(f)
    if (x && !ptc) {
      const E = { rule: 'fuse-i2t', what: 'Schmelzenergie beim Einschalten', unit: 'A²s', value: x.i2t, limit: r.i2t, share: 0.22, source: 'Littelfuse „Fuseology": Für 100 000 Einschaltvorgänge höchstens 22 % des Schmelzintegrals; Impuls aus der Anlaufrechnung', inputs: [guess('Zuleitung', 'typische Leitung', 'nicht aus der Platine')] }
      if (!r.i2t) add(f, { ...E, missing: 'Schmelzintegral I²t der Sicherung fehlt', detail: `Einschaltstoß ${show(x.peak, 'A')} mit ${show(x.i2t, 'A²s')} über ${x.from}: Das Schmelzintegral der Sicherung muss mindestens ${show(x.i2t / 0.22, 'A²s')} betragen.` })
      else add(f, { ...E, detail: `Einschaltstoß über ${x.from}: Spitze ${show(x.peak, 'A')}, ${show(x.i2t, 'A²s')}. ${f.ref} schmilzt bei ${show(r.i2t, 'A²s')}.`, todo: `Trägere Sicherung mit mindestens ${show(x.i2t / 0.22, 'A²s')} oder Einschaltstrombegrenzung.` })
    }
  }

  // ---------- Strom je Kontakt ----------
  for (const f of new Set(entries.map(e => e.f))) {
    const es = entries.filter(e => e.f === f), kind = es[0].kind; if (kind === 'batterie') continue
    const r = contactRating(c, f, kind), C = { rule: 'contact-current', what: 'Strom je Kontakt', unit: 'A', limit: r.a, share: c.prof.contact, source: r.from }
    const known = es.filter(e => c.amps(e.net) !== undefined), sum = known.reduce((a, e) => a + c.amps(e.net)!, 0), as = r.guess ? [guess('Kontaktstrom', show(r.a, 'A'), r.from)] : []
    for (const e of es) if (c.amps(e.net) === undefined) add(f, { ...C, missing: 'Strom nicht eingetragen', inputs: [{ name: `Strom ${c.name(e.net)}`, value: '', trust: 'fehlt', net: board.nets[e.net], ask: `Welcher Strom fließt über ${f.ref} an ${c.name(e.net)}?` }] })
      else {
        // Der eingetragene Strom gilt für das ganze Netz. Eine Lastklemme führt davon nur, was über ihre anderen Anschlüsse zurückkommt
        const rest = c.nets(f).filter(n => n !== e.net && !c.gnd(n)).map(c.amps), back = !e.gndPins && rest.length && rest.every(x => x !== undefined) ? rest.reduce((a, x) => a! + x!, 0) : undefined
        if (e.role !== 'ein' && back === undefined && entries.some(o => o.f !== f && o.net === e.net)) { add(f, { ...C, missing: 'Netz mit mehreren Anschlüssen: Anteil dieses Steckers nicht bekannt' }); continue }
        const all = Math.min(c.amps(e.net)!, back ?? Infinity), i = all / (r.total ? 1 : Math.max(1, e.pins)); add(f, { ...C, value: i, inputs: as, detail: `${show(all, 'A')} an ${c.name(e.net)} über ${e.pins} ${e.pins === 1 ? 'Kontakt' : 'Kontakte'} von ${f.ref}: ${show(i, 'A')} je ${r.total ? 'Stecker' : 'Kontakt'}, zulässig ${show(r.a, 'A')} (${r.from}).`, todo: 'Mehr Kontakte parallel belegen oder einen stärkeren Stecker nehmen.' }) }
    // Der Rückstrom fließt über Masse: Dort braucht es genauso viele Kontakte
    if (known.length && !r.total && es[0].gndPins && known.every(e => e.role === 'ein' || !entries.some(o => o.f !== f && o.net === e.net))) { const i = sum / es[0].gndPins; if (i > r.a * c.prof.contact) add(f, { ...C, what: 'Rückstrom je Massekontakt', value: i, inputs: as, detail: `Zusammen ${show(sum, 'A')} kommen über ${es[0].gndPins} ${es[0].gndPins === 1 ? 'Massekontakt' : 'Massekontakte'} von ${f.ref} zurück: ${show(i, 'A')} je Kontakt, zulässig ${show(r.a, 'A')} (${r.from}).`, todo: 'Mehr Massekontakte vorsehen.' }) }
  }

  // ---------- Rückspeisung: mehrere Versorgungen am selben Netz ----------
  const B = { rule: 'supply-backfeed', what: 'Rückspeisung zwischen Versorgungen', unit: 'V', source: 'USB 2.0, Abschnitt 7.2.1: Ein Gerät darf keinen Strom in VBUS zurückspeisen; Lithium-Zellen nur über einen Laderegler laden (CC/CV)' }
  const byRoot = new Map<number, PowerEntry[]>(); for (const e of entries) { const r = root(e.net), l = byRoot.get(r); if (l) { if (!l.some(q => q.f === e.f)) l.push(e) } else byRoot.set(r, [e]) }
  for (const [r, l] of byRoot) {
    const src = l.filter(e => e.role === 'ein'), reg = regs.filter(q => q.g.out && root(q.g.out) === r && !(q.g.inp && root(q.g.inp) === r)), refs = (x: PowerEntry[]) => x.map(e => e.f.ref), hosts = src.filter(e => e.kind === 'usb')
    const dv = (x: number[]) => x.length > 1 ? Math.max(...x) - Math.min(...x) : undefined
    const nom = (e: PowerEntry) => c.volts.get(e.net)?.sources.find(s => s.refs?.includes(e.f.ref))?.nom ?? e.v
    if (src.length > 1) {
      const bat = src.some(e => e.kind === 'batterie'), u = dv(src.map(nom).filter((x): x is number => x !== undefined))
      add(src[0].f, { ...B, refs: refs(src), value: u, state: bat && u !== undefined && u > 0.3 ? 'error' : 'warn', title: `${refs(src).join(' und ')}: zwei Versorgungen ohne Trennung am selben Netz`, detail: `${src.map(label).join(' und ')} sind direkt verbunden. Sind beide angesteckt, treibt die höhere Spannung Strom in die andere Quelle${bat ? '; ein Akku wird dabei ungeregelt geladen' : hosts.length ? '; ein Rechner am USB-Anschluss kann dadurch beschädigt werden' : ''}.`, todo: 'Je Quelle eine Schottky-Diode, einen MOSFET als ideale Diode oder einen Umschalter (Power-Mux) vorsehen.' })
    } else if (src.length && reg.length) add(src[0].f, { ...B, refs: [src[0].f.ref, ...reg.map(q => q.f.ref)], state: 'warn', title: `${src[0].f.ref} und ${reg.map(q => q.f.ref).join(', ')}: Regler und Anschluss speisen dasselbe Netz`, detail: `${label(src[0])} hängt ohne Trennung am Ausgang von ${reg.map(q => `${q.f.ref} (${q.f.value})`).join(', ')}. Mit beiden Versorgungen fließt Strom vom Regler in den Anschluss oder umgekehrt rückwärts durch den Regler.`, todo: 'Diode, ideale Diode oder Umschalter zwischen Anschluss und Reglerausgang.' })
    // Leisten mit Versorgung: Ob dort eingespeist wird, weiß nur der Nutzer
    const open = l.filter(e => e.role === 'offen'); if (open.length && (src.length || reg.length)) add(open[0].f, { ...B, refs: refs(open), missing: 'ob an diesem Anschluss auch eingespeist wird, ist nicht erkennbar', detail: `${open.map(label).join(', ')} liegt ohne Trennung an ${src.length ? label(src[0]) : `Ausgang von ${reg[0].f.ref}`}.` })
  }
  let unsureCharge = false
  for (const [e, s] of stages) for (const b of inputs) {
    if (b === e || b.kind !== 'batterie' || root(b.net) === root(e.net)) continue
    // Quelle erreicht den Akku in Durchlassrichtung einer Diode: ungeregeltes Laden. Es zählt die Spannung der Zelle, nicht die über die Diode gerechnete
    const cell = c.volts.get(b.net)?.sources.find(x => x.kind === 'batterie')?.v ?? b.v
    if (s.nets.some(n => root(n) === root(b.net)) && e.v !== undefined && cell !== undefined && e.v - 0.3 > cell) { unsureCharge ||= !!s.guessed?.length; add(e.f, { ...B, refs: [e.f.ref, b.f.ref, ...s.diodes.map(d => d.ref)], value: e.v - cell, ...(s.guessed?.length ? { missing: `Richtung von ${s.guessed.map(d => d.ref).join(', ')} nicht erkennbar (keine Pinnamen)` } : { state: 'error' as const }), title: `${e.f.ref} lädt ${b.f.ref} ungeregelt über ${s.diodes.map(d => d.ref).join(', ')}`, detail: `${label(e)} erreicht ${label(b)} nur über eine Diode. Der Akku wird ohne Strom- und Spannungsbegrenzung geladen.`, todo: 'Laderegler einsetzen und den Akku mit eigener Diode oder MOSFET auf die Last schalten.' }) }
  }
  const apart = inputs.filter(e => byRoot.get(root(e.net))!.filter(x => x.role === 'ein').length === 1)
  if (new Set(apart.map(e => e.f)).size > 1 && !unsureCharge && !out.some(x => x.rule === B.rule && (x.state === 'error' || x.state === 'warn'))) add(apart[0].f, { ...B, state: 'ok', refs: apart.map(e => e.f.ref), detail: `${apart.map(label).join(', ')} liegen an getrennten Netzen.` })

  // ---------- Verpolschutz und Schutz an langen Leitungen ----------
  const seen = new Set<string>()
  for (const e of inputs) {
    if (e.kind === 'usb') continue
    const r = root(e.net), key = `${r}|${e.f.ref}`; if (seen.has(key)) continue; seen.add(key)
    const nets = [...new Set(c.parts.flatMap(f => c.nets(f)))].filter(n => root(n) === r), on = [...new Set(nets.flatMap(n => c.on(n).map(q => q.f)))].filter(f => f !== e.f)
    const two = (f: Footprint) => c.nets(f).length === 2, toGnd = (f: Footprint) => c.nets(f).some(c.gnd)
    const inline = on.filter(f => isDiode(f) && !isTvs(f) && two(f) && !toGnd(f)), blind = inline.filter(f => cathodeNet(c, f) === undefined), series = inline.filter(f => !blind.includes(f) && !nets.includes(cathodeNet(c, f)!)), pfet = on.filter(f => nets.some(n => polarityFet(c, f, n) !== undefined)), ideal = on.filter(f => IDEAL.test(c.text(f))), bridge = on.filter(f => !/^(JP|SJ|R|TP|U|IC)$/.test(prefix(f)) && (BRIDGE.test(f.value) || /bridge.?rect|rectifier|(^|:)Diode_Bridge/i.test(f.lib)))
    // Diode gegen Masse hinter einer Sicherung: leitet bei falscher Polung und löst die Sicherung aus
    const fuse = on.filter(f => /^(F|FU)$/.test(prefix(f))), shunt = on.filter(f => (isDiode(f) || isTvs(f)) && two(f) && toGnd(f) && nets.includes(cathodeNet(c, f) ?? -1) && !/\d+CA(_|$|\W)/i.test(f.value))
    // N-Kanal-MOSFET in der Masseleitung: Minus des Anschlusses liegt nicht an der Platinenmasse
    const minus = c.nets(e.f).filter(n => n !== e.net && !c.gnd(n)).flatMap(n => c.on(n).map(q => q.f)).filter((f, i, l) => l.indexOf(f) === i && isFet(c, f) && c.nets(f).some(c.gnd))
    // Was bei falscher Polung trotz der Schutzbauteile leitet: hinter ihnen hängende Teile erreicht die Suche nicht
    const loads = reverseLoads(c, [e.net, ...nets.filter(n => n !== e.net)], new Set([...ideal, ...pfet, ...bridge])), load = loads.map(l => l.f), hard = loads.filter(l => l.hard)
    const R = { rule: 'reverse-polarity', what: 'Verpolschutz', unit: 'V', refs: [e.f.ref, ...load.map(f => f.ref)].slice(0, 8), source: 'Entwurfsregel: Bei vertauschten Anschlüssen leiten die Schutz- und Body-Dioden aller Halbleiter, Elkos werden verpolt' }
    const keyed = e.kind === 'stecker' || e.kind === 'batterie' && c.pk(e.f).kind === 'battery'
    // Diese beiden schützen alles an der Klemme; die übrigen nur, was hinter ihnen liegt
    const whole = [...minus.map(f => `${f.ref} (MOSFET in der Masseleitung)`), ...(fuse.length && shunt.length ? [`${shunt[0].ref} mit Sicherung ${fuse[0].ref}`] : [])]
    const part = [...pfet.map(f => `${f.ref} (P-Kanal-MOSFET)`), ...ideal.map(f => `${f.ref} (${f.value})`), ...bridge.map(f => `${f.ref} (Gleichrichter)`), ...(load.length ? [] : series.map(f => `${f.ref} (Diode in Reihe)`))], prot = [...whole, ...part]
    const behind = [...new Set([...pfet.flatMap(f => nets.map(n => polarityFet(c, f, n)))].filter((n): n is number => !!n && !nets.includes(n)).map(c.name))]
    const how = hard.length ? ` Bei vertauschten Anschlüssen fließt ein Kurzschlussstrom, den nur Quelle und Leitung begrenzen: ${hard.slice(0, 2).map(l => l.path).join('; ')}${hard.length > 2 ? ` und ${hard.length - 2} weitere Wege` : ''}.` : ''
    const bare = `ohne Schutz ${[...new Set(load.map(f => f.ref))].slice(0, 8).join(', ')}`, battery = e.kind === 'batterie' || /BAT|AKKU|LIPO/i.test(`${c.name(e.net)} ${e.f.value}`)
    if (whole.length || part.length && !load.length) add(e.f, { ...R, state: 'ok', refs: [e.f.ref], detail: `Verpolschutz an ${label(e)}: ${prot.join(', ')}.` })
    else if (part.length && (!keyed || hard.length)) add(e.f, { ...R, state: 'warn', title: `${e.f.ref}: Verpolschutz schützt nur ${behind.join(', ') || 'einen Teil der Platine'}`, detail: `${part.join(', ')} ${part.length === 1 ? 'sperrt' : 'sperren'} zwar bei falscher Polung. Direkt an ${label(e)} hängen aber ${bare}.${how}${hard.length ? '' : ' Werden Plus und Minus vertauscht, sind sie wahrscheinlich zerstört.'}`, todo: `Den Schutz direkt hinter ${e.f.ref} setzen, vor alle Abzweige: P-Kanal-MOSFET für den ganzen Strom, Drain am Anschluss.` })
    else if (part.length) add(e.f, { ...R, missing: `${part.join(', ')} schützt nur ${behind.join(', ') || 'einen Teil'}; für den Rest hängt es davon ab, ob Stecker oder Halter die Polung erzwingen`, detail: `Direkt an ${label(e)} hängen ${bare}.` })
    else if (keyed && hard.length && battery) add(e.f, { ...R, state: 'warn', title: `${e.f.ref}: kein Verpolschutz an ${c.name(e.net)}`, detail: `Direkt an ${label(e)} hängen ${bare}.${how} Akkustecker sind je nach Hersteller verschieden belegt.`, todo: 'P-Kanal-MOSFET direkt hinter den Anschluss setzen, oder Polung auf dem Bestückungsdruck kennzeichnen und jeden Akku vor dem Anstecken messen.' })
    else if (!load.length && blind.length) add(e.f, { ...R, refs: [e.f.ref, ...blind.map(f => f.ref)], missing: `Richtung von ${blind.map(f => f.ref).join(', ')} nicht erkennbar (keine Pinnamen) – sitzt die Kathode auf der Seite der Schaltung, schützt sie vor Verpolung` })
    else if (!load.length) add(e.f, { ...R, missing: 'keine Verbraucher direkt am Eingang erkannt' })
    else if (keyed) add(e.f, { ...R, missing: 'kein Schutz auf der Platine; hängt davon ab, ob Stecker oder Halter die Polung erzwingen', detail: label(e) })
    else add(e.f, { ...R, state: 'warn', title: `${e.f.ref}: kein Verpolschutz an ${c.name(e.net)}`, detail: `An ${label(e)} hängen ohne Schutz ${load.slice(0, 6).map(f => f.ref).join(', ')}. ${how.trim() || 'Werden Plus und Minus vertauscht, sind sie wahrscheinlich zerstört.'}${shunt.length && !fuse.length ? ` ${shunt[0].ref} leitet zwar bei falscher Polung, aber ohne Sicherung brennt sie nur mit durch.` : fuse.length ? ` Die Sicherung ${fuse[0].ref} löst dabei aus, begrenzt den Strom durch die Halbleiter aber nicht sicher rechtzeitig.` : ''}`, todo: 'Schottky-Diode oder P-Kanal-MOSFET in die Plusleitung, oder Sicherung mit Diode gegen Masse.' })
    const T = { rule: 'cable-tvs', what: 'Überspannungsschutz am Eingang', unit: 'V', refs: [e.f.ref], source: 'Entwurfsregel; Störgrößen auf Versorgungsleitungen: IEC 61000-4-4 (Burst), IEC 61000-4-5 (Stoßspannung)' }
    // Akku an der Klemme: keine Leitung nach außen, auf der Störungen ankommen
    if (e.kind !== 'klemme' && e.kind !== 'buchse' || /BAT|AKKU/i.test(`${c.name(e.net)} ${e.f.value}`) || c.volts.get(e.net)?.sources.some(s => s.kind === 'batterie')) continue
    const s = stages.get(e)!, tvs = [...new Set(s.nets.flatMap(n => c.on(n).map(q => q.f)))].filter(isTvs)
    if (tvs.length) add(e.f, { ...T, rule: 'tvs-clamp', refs: [e.f.ref, ...tvs.map(f => f.ref)], ...clampCheck(c, s.nets, tvs, e.v, label(e)) })
    else if (e.kind === 'klemme') add(e.f, { ...T, state: 'warn', title: `${e.f.ref}: keine Schutzdiode an ${c.name(e.net)}`, detail: `An die Schraubklemme ${label(e)} kommt eine Leitung von außen, auf der Netzteil- und Schaltspitzen ankommen. Zwischen Eingang und Masse sitzt weder TVS-Diode noch Varistor.`, todo: 'TVS-Diode mit VRWM knapp über der Betriebsspannung direkt an die Klemme setzen. Bei kurzen Leitungen im selben Gehäuse kann das entfallen.' })
    else add(e.f, { ...T, missing: 'kein Schutz vorhanden; ob nötig, hängt vom Netzteil ab', detail: label(e) })
  }
  // Signale, die von einer Klemme oder Feldbus-Buchse direkt an einen Baustein gehen. Gemeldet wird nur bei Bausteinen mit empfindlichen
  // Ein- und Ausgängen (Controller, Logik, Bustreiber, Wandler); Leistungsausgänge (Motor, Halbbrücke) brauchen hier nichts.
  const LOGIC = /STM32|ESP(32|8266)|ATMEGA|ATTINY|ATSAM|RP2(040|350)|NRF5|(^|[^A-Z])PIC\d|CH32|GD32|LPC\d|MSP430|485|SN65HVD|TJA1|MCP2[35]\d|MAX3?232|SP3232|75176|(^|[^0-9])74[A-Z]{2,}\d|(CD|HEF|HCF)4\d{3}|PCF8|ADS1\d|ADS7|LM(358|324|393|339)|MCP(3|4|6)\d/i
  const POWER_OUT = /^((3PH|SH|PH|PHASE|MOT|MOTOR|M|COIL|SW|LX|OUT|[AB]?OUT)_?[-+A-DUVW\d]*(_\d)?|[UVW]\d?|[LRAB]_?[AB1-4]?[+-]?|V?DC_?(BUS|LINK)|.*(OUT|OUTPUT)\d?)$/i
  for (const f of c.parts) {
    if (!isConnector(f)) continue
    const k = c.pk(f).kind, field = k === 'terminal' || /terminal.?block|klemme|M12|M8_|DSUB|D-SUB|RJ(11|12|25|45)/i.test(`${f.value} ${f.lib}`); if (!field) continue
    const bad: string[] = [], good: string[] = [], open: string[] = []
    for (const n of c.nets(f)) {
      if (c.v(n) !== undefined || entries.some(e => e.f === f && e.net === n)) continue
      const near = [n, ...c.on(n).filter(q => prefix(q.f) === 'R' && c.nets(q.f).length === 2 && (ohmOf(q.f) ?? 0) < 1000).flatMap(q => c.far(q.f, n))].filter(m => !c.gnd(m) && c.v(m) === undefined)
      const ic = near.flatMap(m => c.on(m).map(q => q.f)).find(q => c.isIC(q) && !isTvs(q) && !isFet(c, q)); if (!ic) continue
      if (near.some(m => c.on(m).some(q => isTvs(q.f) || /D1213|TPD|SP05|RCLAMP|SM712|NUP/i.test(q.f.value)))) good.push(c.name(n)); else if (near.some(m => c.on(m).some(q => isFet(c, q.f))) || POWER_OUT.test(netLeaf(board.nets[n]))) continue; else (LOGIC.test(c.text(ic)) ? bad : open).push(`${c.name(n)} (${ic.ref})`)
    }
    const T = { rule: 'cable-tvs', what: 'Schutz der Leitungen an der Klemme', unit: 'V', source: 'Entwurfsregel; Entladung und Burst auf Leitungen: IEC 61000-4-2, IEC 61000-4-4' }
    if (bad.length) add(f, { ...T, state: 'warn', title: `${f.ref}: ${bad.length} ${bad.length === 1 ? 'Leitung geht' : 'Leitungen gehen'} ungeschützt an einen Baustein`, detail: `${bad.slice(0, 6).join(', ')}${bad.length > 6 ? ' …' : ''} liegen an ${f.ref} (${f.value}) und direkt oder über weniger als 1 kΩ an einem Baustein, ohne Schutzdiode. Eine Entladung beim Anschließen kann ihn zerstören.`, todo: 'Schutzdioden (TVS-Array) an den Stecker setzen; bei kurzen Leitungen im selben Gehäuse kann das entfallen.' })
    if (open.length) add(f, { ...T, missing: 'Leitungen ohne Schutzdiode an einem Baustein, dessen Empfindlichkeit nicht bekannt ist', detail: open.join(', ') })
    if (good.length && !bad.length && !open.length) add(f, { ...T, state: 'ok', detail: `${good.join(', ')} mit Schutzdiode.` })
  }

  // ---------- Reglerreserve, Mindestspannung und Stützung der Controller ----------
  /** niedrigste Betriebsspannung eines Netzes: leerer Akku, USB am Kabelende, Netzteil −5 % */
  const lowest = (n: number): { v: number; how: string } | undefined => {
    const nv = c.volts.get(n); if (!nv) return undefined
    if (nv.min !== undefined && nv.min > 0) return { v: Math.min(nv.min, nv.nom), how: 'untere Grenze laut Entwurfsplan oder Angabe' }
    const l = inputs.filter(e => stages.get(e)!.nets.includes(n) || root(e.net) === root(n)), bat = l.find(e => e.kind === 'batterie'), usb = l.find(e => e.kind === 'usb'), nom = Math.min(...nv.sources.filter(s => !s.doubt).map(s => s.nom), nv.nom)
    if (bat) { const m = batteryModel(`${bat.f.value} ${bat.f.lib}`)?.par.U, f = m?.min ? m.min / m.typ : 3 / 3.7; return { v: nom * f, how: `Batterie ${bat.f.ref} leer (${pct(f)} der Nennspannung)` } }
    return usb ? { v: nom * 0.9, how: 'USB am Kabelende, 4,5 statt 5 V' } : { v: nom * 0.95, how: 'Netzteil −5 %' }
  }
  const supplyOf = (f: Footprint) => { const r = c.roles(f), p = f.pads.filter(x => x.net && !c.gnd(x.net) && (c.v(x.net) ?? 0) > 0), named = p.filter(x => /^(VDD\w*|VCC\w*|3V3|IOVDD|VBAT|AVCC|\+?3\.?3V)$/.test(r.get(x.num) ?? '') && r.get(x.num) !== 'VBAT'); return [...new Set((named.length ? named : p).map(x => x.net))] }
  const railMin = new Map<number, { v: number; how: string }>()
  for (const r of regs) {
    const d = c.data(r.f), { inp, out: on } = r.g; if (!inp || !on || d?.cls === 'switcher' || r.g.topo && r.g.topo !== 'linear') continue
    const vi = c.volts.get(inp), vo = c.volts.get(on)?.nom ?? r.g.v, lo = lowest(inp)
    const S = { rule: 'reg-headroom', what: 'Spannungsreserve des Linearreglers', unit: 'V', dir: 'min' as const, limit: d?.dropout, source: `${d?.mpn ? `Bauteildatenbank ${d.mpn}` : 'Datenblatt nötig'}: Dropout-Spannung bei Nennstrom, bei kleiner Last weniger` }
    if (!vi || !vo || vi.nom <= 0 || !lo) { add(r.f, { ...S, missing: 'Eingangsspannung nicht bekannt' }); continue }
    if (!d?.dropout) { add(r.f, { ...S, value: vi.nom - vo, missing: 'Dropout-Spannung nicht bekannt' }); continue }
    // Spannungsabfall beim Strom dieser Schiene, wenn die Kennlinie bekannt ist (sim/models.ts); sonst der Datenblattwert bei Nennstrom
    const row = regRow(c.text(r.f)), load = railLoad(c, on, r.f), usb = /USB/.test(lo.how), amps = load?.a ?? Math.min(d.ioutMax ?? 1, usb ? 0.5 : Infinity), byLoad = row?.kind === 'ldo' && row.drop0 !== undefined && row.rdrop !== undefined
    const head = vi.nom - vo, low = lo.v - vo, drop = byLoad ? Math.min(d.dropout, row!.drop0! + row!.rdrop! * amps) : d.dropout, left = lo.v - drop
    if (low < drop) railMin.set(root(on), { v: Math.min(vo, left), how: `${r.f.ref} ohne Reserve: ${lo.how}` })
    add(r.f, { ...S, value: low, limit: drop, ...(byLoad ? { source: `Spannungsabfall ${show(row!.drop0!, 'V')} + ${show(row!.rdrop!, 'Ω')} · Strom: ${row!.src}` } : {}), state: low >= drop - 0.02 ? 'ok' : head < 0.5 * drop ? 'error' : 'warn', inputs: [guess('niedrigste Eingangsspannung', show(lo.v, 'V'), lo.how)], detail: `${r.f.ref} (${r.f.value}) macht ${show(vo, 'V')} aus ${show(vi.nom, 'V')}: Reserve ${show(head, 'V')}, im ungünstigsten Fall ${show(low, 'V')} (${lo.how}). Er braucht ${byLoad ? `bei ${show(amps, 'A')}${load ? '' : ' (angenommen)'}` : 'bei Nennstrom'} ${show(drop, 'V')}, sonst sinkt der Ausgang auf etwa ${show(Math.min(vo, left), 'V')}.`, todo: 'Regler mit kleinerer Dropout-Spannung oder einen Auf-/Abwärtswandler nehmen.' })
  }
  for (const f of c.parts) {
    if (!c.isIC(f) && c.pk(f).kind !== 'module') continue
    const t = `${f.value} ${f.props.LibRef ?? ''} ${mpnOf(f.props)}`, m = MCU.find(x => x.re.test(t)), avr = !m && /ATMEGA(48|88|168|328)/i.test(t); if (!m && !avr) continue
    const sup = supplyOf(f), n = sup.sort((a, b) => c.v(a)! - c.v(b)!).at(-1), V = { rule: 'mcu-undervoltage', what: 'niedrigste Versorgungsspannung des Controllers', unit: 'V', dir: 'min' as const }
    let vmin = m?.vmin, src = m?.src ?? ''
    if (avr) {
      const q = c.nets(f).flatMap(x => c.on(x).map(y => y.f)).find(x => /^crystal/.test(c.pk(x).kind) || /^(Y|X|XTAL)$/.test(prefix(x)) && /MHz/i.test(x.value)), mhz = q && +(/(\d+(?:[.,]\d+)?)\s*M/i.exec(q.value)?.[1].replace(',', '.') ?? NaN)
      if (mhz) { vmin = avrVmin(mhz); src = `Microchip ATmega48/88/168/328P, „Speed Grades": ${show(mhz * 1e6, 'Hz')} (${q!.ref}) erst ab ${show(vmin, 'V')}` } else { vmin = 1.8; src = 'Microchip ATmega48/88/168/328P: ab 1,8 V bis 4 MHz, 2,7 V bis 10 MHz, 4,5 V bis 20 MHz' }
    }
    if (!n) { add(f, { ...V, limit: vmin, source: src, missing: 'Versorgungsnetz nicht erkannt' }); continue }
    const fed = regs.some(r => r.g.out && root(r.g.out) === root(n)), nom = c.volts.get(n)!.nom, lo = railMin.get(root(n)) ?? (fed ? { v: nom * 0.97, how: 'Regler −3 %' } : lowest(n)!)
    add(f, { ...V, value: lo.v, limit: vmin, source: src, state: lo.v >= vmin! ? 'ok' : nom < vmin! ? 'error' : 'warn', inputs: [guess('niedrigste Versorgung', show(lo.v, 'V'), lo.how)], detail: `${c.name(n)} führt ${show(nom, 'V')}, im ungünstigsten Fall ${show(lo.v, 'V')} (${lo.how}). ${f.ref} arbeitet erst ab ${show(vmin!, 'V')} sicher; darunter startet er neu (Brownout) oder läuft falsch.`, todo: 'Versorgung mit mehr Reserve vorsehen, Unterspannungserkennung (Brownout) einschalten oder den Takt senken.' })
    if (!m?.wifi) continue
    // Entwicklungsmodul mit eigenem Regler: Die 3,3 V kommen vom Modul, dort sitzen auch seine Kondensatoren
    if (DEVBOARD.test(`${t} ${f.lib}`) || /ESP32.?CAM/i.test(t) || f.pads.some(p => p.type === 'thru') && !fed && !inputs.some(e => stages.get(e)!.nets.includes(n))) { add(f, { rule: 'mcu-bulk', what: 'Stützkapazität am Funkmodul', unit: 'F', source: m.src, missing: 'Modul vermutlich mit eigenem Regler, Speisung auf der Platine nicht erkannt' }); continue }
    const caps = c.on(n).filter(q => /^(C|CE|TC|EC|CP)$/.test(prefix(q.f)) && c.nets(q.f).length === 2 && c.nets(q.f).some(c.gnd)), sum = caps.reduce((a, q) => a + (faradOf(q.f) ?? 0), 0)
    if (sum < 10e-6 && caps.some(q => faradOf(q.f) === undefined)) add(f, { rule: 'mcu-bulk', what: 'Stützkapazität am Funkmodul', unit: 'F', source: m.src, missing: 'Kondensatorwert nicht lesbar' })
    else add(f, { rule: 'mcu-bulk', what: 'Stützkapazität am Funkmodul', unit: 'F', dir: 'min', value: sum, limit: 10e-6, state: sum >= 10e-6 ? 'ok' : 'warn', source: 'Espressif, ESP Hardware Design Guidelines, „Power Supply": 10 µF und 100 nF an der 3,3-V-Versorgung', detail: `An ${c.name(n)} stehen ${show(sum, 'F')} (Nennwerte). Beim Senden springt der Strom auf mehrere 100 mA; ohne Stützkondensator bricht die Spannung ein und der Controller startet neu.`, todo: '10 bis 22 µF Keramik dicht an das Modul setzen.' })
    for (const r of regs) if (r.g.out && root(r.g.out) === root(n)) { const max = c.data(r.f)?.ioutMax, S = { rule: 'mcu-supply', what: 'Strom der Versorgung für das Funkmodul', unit: 'A', dir: 'min' as const, value: max, limit: 0.5, refs: [f.ref, r.f.ref], source: m.src }; if (!max) add(f, { ...S, missing: `Ausgangsstrom von ${r.f.ref} nicht bekannt` }); else add(f, { ...S, state: max >= 0.5 ? 'ok' : 'warn', detail: `${r.f.ref} (${r.f.value}) liefert höchstens ${show(max, 'A')}, empfohlen sind 500 mA für ${f.ref}. Beim Senden bricht die Spannung sonst ein.`, todo: 'Regler mit mindestens 500 mA nehmen.' }) }
  }
  return out
}

/** Auslastung und Energiepfad als Befunde der Entwurfsprüfung. done = schon vorhandene Befunde (gegen doppelte Meldungen). */
export function limitRules(board: Board, volts: Map<number, NetVoltage>, done: { rule: string; refs?: string[] }[] = [], lib?: PartLibrary): PhysFinding[] {
  const ctx = limitCtx(board, { volts, lib })
  const odd = sheetClashes(ctx).map((x): PhysFinding => ({ severity: 'info', category: 'Schaltung', rule: 'sheet-clash', title: x.ambient ? `${x.ref} (${x.value}): Temperaturbereich im Datenblatt meint vermutlich die Umgebung` : `${x.ref} (${x.value}): Datenblatt und hinterlegte Daten weichen stark ab`, detail: x.ambient ? `${x.text}.` : `${x.text}. Prüfen, ob das geladene Datenblatt zu genau dieser Ausführung gehört; sonst eigene Werte am Bauteil eintragen.`, source: 'Vergleich des geladenen Datenblatts mit Bauteildatenbank und Katalog', refs: [x.ref] }))
  return [...odd, ...limitFindings(deratingChecks(board, { ctx }), { id: 'derating', name: 'Auslastung der Bauteile' }, done), ...limitFindings(powerChecks(board, { ctx }), { id: 'power', name: 'Energiepfad' }, done)]
}
