// Schaltplan/Netzliste → Simulationsnetz. Es wird nur simuliert, was ein Modell hat; alles andere steht in `parts`
// mit Status „nicht simuliert“ und Grund – nichts wird stillschweigend weggelassen oder angenommen. Werte, die nicht aus
// dem Schaltplan stammen, tragen Wert, Bereich und Herkunft (meta.est, Vorsatz „Datenblatt:“, „Richtwert:“ oder „geschätzt:“).
// Die Kennwerte je Bauteiltyp stehen in models.ts.
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import { classify, type PkgInfo, type PkgKind, type PkgStyle } from '../packages'
import { parseFarads } from '../export/passiveValues'
import { parseHenry, partOhm, partValue, type ValueUnit } from '../circuit/values'
import { arrayPairs, isEsdArray, isSwitchPart, jumperOf, passiveOf, refPrefix as prefixOf, switchOf, twoEnds } from '../circuit/kinds'
import { ADJ_PIN, adjVout, dividerOf, FB_PIN, fbVout, type Divider } from '../circuit/feedback'
import { sheetVref } from '../circuit/vref'
import { findSeed, type PartData } from '../parts/db'
import { railVoltage } from '../parts/resolve'
import { coreNetsOf } from '../parts/corePins'
import { GND_RE, isEarthName, mainsName, netRole } from '../netNames'
import { caseSize, DC_BIAS, dielectricOf, mlccRetention, type Dielectric } from '../review/physics'
import { netIndex, padOneIsK, padRoles, regulatorOut, regulatorSeed, netVoltages } from '../review/voltages'
import { dcWave, VT_DEFAULT, type SimElem, type SimNetlist, type Wave, type Meta } from './netlist'
import * as M from './models'

/** Ein Bauteil in der Form, die der Übersetzer braucht (aus Platine/Schaltplan oder von Hand für Tests) */
export interface SimPart {
  ref: string; value: string; lib?: string; props?: Record<string, string>
  pads: { num: string; net: string }[]
  dnp?: boolean
  /** Pinname je Pad-Nummer in Großbuchstaben (z. B. { '1': 'K', '2': 'A' }, { '1': 'VIN' }) */
  roles?: Record<string, string>
  /** Datenbankeintrag (Regler, MOSFET, Diode …) */
  seed?: PartData
  /** Referenz des Reglers aus dem geladenen Datenblatt, wenn die Tabelle keine kennt */
  vref?: M.VrefRow
  /** Gehäuseart und Bauform (packages.ts), nur bei Teilen einer Platine */
  kind?: PkgKind; style?: PkgStyle
  /** Widerstandsnetzwerk aus getrennten Widerständen: Pad-Nummern je Widerstand */
  pairs?: [string, string][]
  /** Diode ohne Pinnamen aus einer Quelle, die Pad 1 als Anode zählt (KiCad und EasyEDA: Kathode) */
  anodeFirst?: boolean
}
/** to: Bezugsnetz (ohne Angabe die Masse am selben Stecker, sonst die Hauptmasse) */
export interface SimSource { net: string; v: number; rs?: number; wave?: Wave; to?: string }
export interface SimLoad { net: string; r?: number; i?: number; to?: string }
export interface TranslateOptions {
  /** Einspeisungen. Fehlt die Angabe, werden sie aus Netzname und Steckern abgeleitet (und als angenommen gekennzeichnet). */
  sources?: SimSource[]
  /** Lasten für Netze, an denen nicht simulierte Bausteine hängen (ohne sie fehlt deren Strom) */
  loads?: SimLoad[]
  /** Taster/Schalter geschlossen (Kennung → true) */
  closed?: Record<string, boolean>
  /** Spannungen aus der Spannungsverfolgung (Netz → V, Herkunft) für die Auto-Einspeisung */
  hints?: Record<string, { v: number; how: string }>
  /** Stellung der Potentiometer: Anteil vom Anschluss mit der kleineren Nummer zum Schleifer (0 … 1); ohne Angabe Mittelstellung */
  pots?: Record<string, number>
  /** nach Auto-Einspeisung suchen (Standard: nur ohne eigene Einspeisungen) */
  auto?: boolean
  /** Bausteine ohne eigenes Modell als Stromverbraucher rechnen, wenn ihre Aufnahme bekannt ist (Standard: ja) */
  icLoads?: boolean
}
/** Verbindung zwischen zwei Platinen (system/merge.ts): Widerstand und zulässiger Strom eines Kontakts oder einer Kabelader, als Angabe am Bauteil */
export const LINK_PROP = 'BoardLab-Verbindung'
export interface LinkData { ohm: number; amps: number; what: 'Kontakt' | 'Ader'; /** Herkunft des zulässigen Stroms */ from: string; est: string }
export const linkOf = (props: Record<string, string> | undefined): LinkData | undefined => { const t = props?.[LINK_PROP]; if (!t) return undefined; try { const l = JSON.parse(t) as LinkData; return l.ohm > 0 ? l : undefined } catch { return undefined } }
export type PartStatus = 'simuliert' | 'angenommen' | 'nicht simuliert' | 'ohne Wirkung' | 'nicht bestückt'
export interface PartReport {
  ref: string; value: string; status: PartStatus
  /** was gerechnet wird, bzw. warum nicht */
  model: string
  /** geschätzte Parameter mit Begründung */
  est?: Record<string, string>
}
export interface Translation {
  netlist: SimNetlist
  parts: PartReport[]
  /** angewandte Einspeisungen mit Herkunft */
  sources: { net: string; v: number; how: string; assumed: boolean }[]
  warnings: string[]
  /** Netz → Bauteile ohne Modell, die daran hängen (Stecker zählen nicht): Dort kann ein fehlender Baustein treiben oder Strom ziehen */
  open?: Record<string, string[]>
}

/** Wert aus zusammengesetzten Bezeichnungen wie „R1206_10K_1%_0.25W“ oder „CC1206_100NF_50V_X7R“: genau ein Teil sieht wie ein Wert aus */
const partOf = (text: string, re: RegExp): string => { const l = text.split(/[_\s]+/).filter(x => re.test(x)); return l.length === 1 ? l[0] : text }
const ohms = (text: string) => partOhm(text) ?? partOhm(partOf(text, /^\d+([.,]\d+)?(R|K|M|MEG|OHM|Ω)\d*$/i))
const farads = (text: string) => parseFarads(text) ?? parseFarads(partOf(text, /^\d+([.,]\d+)?[pnuµ]F$/i).replace(/[PNU]F$/, u => u[0].toLowerCase() + 'F'))
/** Steht der Wert nicht im Wertfeld, zählen die Datenfelder der Bibliothek (Resistance, Capacitance, Inductance), dann die Beschreibung */
const fromFields = (p: SimPart, unit: ValueUnit): { v?: number; from?: string; why?: string } => { const r = partValue({ ref: p.ref, value: p.value, props: p.props ?? {}, descr: '' }, unit); return r.value && !r.value.hz ? { v: r.value.v, from: r.from ?? 'Wertfeld' } : { why: r.why } }
/** Schaltregler und davon Aufwärtswandler an der Typnummer oder am Text, falls kein Datenbankeintrag da ist */
const BOOST = /boost|aufwärts|step[- ]?up|MT3608|TPS61\d|XL6009|SX1308/i
const SWITCHER = /buck|step[- ]?down|switching|schaltregler|LM259\d|XL(1509|4015|4016)|MP(1584|2307|2315)|TPS5\d{3}|TLV62\d|SY80\d\d|AP63\d|LMR\d/i
/** Bipolartransistoren an der Typnummer (2N7002 ist keiner) */
const BJT = /NPN|PNP|BJT|\b(PN|MMBTA?|PMBTA?|SMBTA?|KST|KSP|KS[ABCD]|KT[ACD]|MPSA?|PZTA?|BCP|BCX|BCW|BC|BD[XWV]?|BU|TIP|MJ[ED]?|FMMT|FZT|ZTX|D4[45]H|SS?80|SS?85|SS?90(?=1[1-8])|D882|B772|2S[ABCD])-?\d|(?<![A-Z0-9])(A|C)(733|945|1008|1013|1015|1815|1959|2383|5198|1943)(?!\d)|\b2N(1613|1711|2219|2222|2369|290[4-7]|305[35]|390[3-6]|440[0-3]|508[6-9]|540[01]|555[01])/i
/** Transformator: Ausführung „230V/12V“, „5 VA“, Trafo, Übertrager */
const TRAFO = /trafo|transform|übertrager|flyback|\d\s*VA\b|\d\s*V\s*(AC)?\s*[\/:-]+\s*(2\s*[x×]\s*)?\d+([.,]\d+)?\s*V/i
/** Ladebausteine: regeln Strom und Spannung am Akku, kein Festspannungsregler */
const CHARGER = /TP405[46]|MCP7383|TP5100|BQ2\d{3}|CN3\d{3}|LTC40\d\d/i
const BRIDGE = /\bMB\d+[SFM]|DB1\d\d|KBP|KBL|GBU|GBJ|ABS\d+|DF\d+|W0[0-9]M|BRIDGE|GLEICHRICHTER/i
const ISOLATED = /B\d{4}S|[AF]\d{4}S-|HLK|IRM-|ISO\d{3}|ADUM|SI86|isoliert|isolated/i
const num = (s: string) => parseFloat(s.replace(',', '.'))
const de = (v: number) => String(+v.toPrecision(3)).replace('.', ',')

/** Induktivität in Henry aus „10u", „4.7uH", „100µH", „2m2" */
export const parseHenries = (text: string): number | undefined => parseHenry(text)

/** Kennwert als Text mit Herkunft im Vorsatz (origin.ts liest den Vorsatz) */
const estOf = (p: M.Par) => `${p.trust === 'datenblatt' ? 'Datenblatt' : p.trust === 'richtwert' ? 'Richtwert' : 'geschätzt'}: ${M.parText({ ...p, trust: 'datenblatt' })}`
const estAll = (p: Record<string, M.Par>) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, estOf(v)]))
/** Status aus der Herkunft: nur Schaltplan- und Datenblattwerte = simuliert, sonst angenommen */
const statusOf = (est: Record<string, string>): PartStatus => Object.values(est).every(v => /^Datenblatt/.test(v)) ? 'simuliert' : 'angenommen'

/** Teile aus einer Platine (Footprints mit Pads und Netzen) */
export function partsFromBoard(board: Board): SimPart[] {
  return board.footprints.filter(f => f.ref).map(f => simPartOf(board, f))
}
export function simPartOf(board: Board, f: Footprint, pk: Pick<PkgInfo, 'kind' | 'style'> = classify(f)): SimPart {
    // Pinnamen der Platinendatei gehen vor der allgemeinen Gehäusebelegung der Bauteildatenbank, der Schaltplan geht vor beiden
    const own = !board.schematic?.symbols.some(s => s.ref === f.ref) && f.pads.some(p => p.pin), roles = own ? new Map<string, string>() : padRoles(board, f), seen = new Set<string>(), pads: SimPart['pads'] = []
    for (const p of f.pads) {
      if (!isPin(p)) continue
      const net = board.nets[p.net] ?? '', id = p.num + '|' + net
      if (!net && /^(MP\d*)?$/i.test(p.num)) continue // Befestigungslaschen (Potentiometer, Spulen) sind kein Anschluss
      if (!seen.has(id)) { seen.add(id); pads.push({ num: p.num, net }) } // mehrere Pads derselben Nummer sind ein Anschluss
      // Pinname aus der Datei, aus dem Netznamen oder die Pad-Bezeichnung selbst („G“, „D“, „S“, „K“ …)
      // (die Nummer, die KiCad 10 an den Namen hängt, nimmt schon der Import weg)
      const name = p.pin || pinInNet(net, f.ref) || (/^[A-Za-z]{1,5}$/.test(p.num) ? p.num : '')
      if (name && !roles.has(p.num)) roles.set(p.num, name.toUpperCase().replace(/~\{|\}|[\s_]/g, ''))
    }
    const pairs = arrayPairs(f.pads.filter(p => isPin(p)), pk)?.map(([a, b]): [string, string] => [a.num, b.num])
    return { ref: f.ref, value: f.value, lib: f.lib, props: f.props, dnp: f.dnp, pads, roles: Object.fromEntries(roles), seed: findSeed(f.value, f.props.LibRef ?? '', f.lib), ...(sheetVref(f) ? { vref: sheetVref(f) } : {}), kind: pk.kind, ...(pk.style ? { style: pk.style } : {}), ...(pairs ? { pairs } : {}), ...(!/^(kicad|easyeda|boardlab)$/.test(board.source) && !padOneIsK(f.lib) ? { anodeFirst: true } : {}) }
}
/** KiCad benennt Netze ohne Beschriftung nach einem Anschluss: „Net-(Q3-B)“ ist Pin B von Q3. „Pad2“ heißt nur: Der Pin hat keinen Namen. */
function pinInNet(net: string, ref: string): string | undefined {
  const m = /^(?:Net-|unconnected-)\((.+)\)$/.exec(net)?.[1]
  if (!m?.startsWith(ref + '-')) return undefined
  const name = m.slice(ref.length + 1).replace(/-Pad[^-]*$/, '')
  return name && !/^Pad/.test(name) ? name : undefined
}
/** Drei Anschlüsse, zwei Namen bekannt: Der dritte folgt. Fehlen die Namen ganz, gilt die übliche Belegung des Gehäuses (als Annahme gekennzeichnet). */
function transistorPins(p: SimPart, bjt: boolean): { pins: [SimPart['pads'][0], SimPart['pads'][0], SimPart['pads'][0]]; how?: string } | undefined {
  const re = bjt ? [/^B(ASE)?$/, /^C(OLLECTOR)?\d?$/, /^E(MITTER)?\d?$/] : [/^G(ATE)?$/, /^D(RAIN)?\d?$/, /^S(OURCE)?\d?$/], role = (q: { num: string }) => (p.roles?.[q.num] ?? '').toUpperCase()
  const hit = re.map(r => p.pads.find(q => r.test(role(q)))), miss = hit.filter(x => !x).length
  if (miss === 0) return { pins: hit as [SimPart['pads'][0], SimPart['pads'][0], SimPart['pads'][0]] }
  const rest = p.pads.filter(q => !hit.includes(q)), at = (n: string) => p.pads.find(q => q.num === n)
  if (miss === 1 && p.pads.length === 3) { hit[hit.indexOf(undefined)] = rest[0]; return { pins: hit as [SimPart['pads'][0], SimPart['pads'][0], SimPart['pads'][0]] } }
  if (miss < 3) return undefined
  if (p.pads.length === 3 && /SOT-?_?(23|323)(?!-?[568])|SC-?70(?!-?[56])|TO-?236/i.test(p.lib ?? '') && at('1') && at('2') && at('3'))
    return { pins: [at('1')!, at('3')!, at('2')!], how: `geschätzt: übliche SOT-23-Belegung (1 ${bjt ? 'Basis, 2 Emitter, 3 Kollektor' : 'Gate, 2 Source, 3 Drain'}), keine Pinnamen` }
  // Leistungsgehäuse (SO-8, LFPAK, PowerPAK): 1–3 Source, 4 Gate, Rest Drain – nur, wenn die Netze dazu passen
  const n = (k: string) => at(k)?.net, drain = p.pads.filter(q => !['1', '2', '3', '4'].includes(q.num))
  if (!bjt && n('1') && n('1') === n('2') && n('1') === n('3') && n('4') && n('4') !== n('1') && drain.length && drain[0].net && drain.every(q => q.net === drain[0].net) && drain[0].net !== n('4'))
    return { pins: [at('4')!, drain[0], at('1')!], how: 'geschätzt: übliche Belegung der Leistungsgehäuse (1–3 Source, 4 Gate, übrige Drain), passt zu den Netzen; keine Pinnamen' }
  return undefined
}
/** Text eines Bauteils, an dem Typ und Bauart erkannt werden */
const textOf = (p: SimPart) => `${p.value} ${p.lib ?? ''} ${p.props?.LibRef ?? ''} ${p.props?.Description ?? ''}`
/** Bauart nach den Pinnamen (B/C/E, G/D) und der Typnummer */
function transistorKind(p: SimPart, text: string): { bjt: boolean; bce: boolean; gds: boolean } {
  const named = (re: RegExp) => p.pads.some(q => re.test((p.roles?.[q.num] ?? '').toUpperCase())), bce = named(/^B(ASE)?$/) && named(/^C(OLLECTOR)?\d?$/) && named(/^E(MITTER)?\d?$/), gds = named(/^G(ATE)?$/) && named(/^D(RAIN)?\d?$/)
  return { bjt: p.seed?.cls === 'bjt' || (p.seed?.cls !== 'mosfet' && !gds && (bce || BJT.test(text))), bce, gds }
}
/** Ist das Teil ein einzelner Transistor? Pad-Nummern in der Folge B C E bzw. G D S; how = Belegung angenommen */
export function transistorOf(p: SimPart): { bjt: boolean; pins: [string, string, string]; how?: string } | undefined {
  const text = textOf(p), k = transistorKind(p, text)
  if (p.pads.length < 3 || !k.bce && !k.gds && (TRAFO.test(text) || p.pads.length > 3 && /^(T|TR|TRAFO)$/.test(prefixOf(p.ref)))) return undefined
  // Weder Pinnamen noch ein Typ, der als Transistor zu erkennen ist: „Q1 XYZ“ im SOT-23 kann alles sein
  if (!k.bce && !k.gds && !k.bjt && !/MOSFET|[NP]-?(CH|FET|MOS)/i.test(text) && /unbekannt/.test(M.mosfetModel(text, p.seed).name)) return undefined
  const t = transistorPins(p, k.bjt); if (!t) return undefined
  return { bjt: k.bjt, pins: [t.pins[0].num, t.pins[1].num, t.pins[2].num], ...(t.how ? { how: t.how } : {}) }
}
/**
 * Netz, aus dem ein Baustein seinen Strom zieht: Versorgungspin nach dem Pinnamen. Nennt die Platine keine Pinnamen, zählt bei Controllern das
 * Versorgungsnetz mit der kleinsten Spannung im Namen (byName) – so rechnet auch circuit/build.ts.
 */
export function supplyNet(p: SimPart, isGnd: (n: string) => boolean, nominal: (n: string) => number | undefined): { net: string; byName?: boolean } | undefined {
  const inner = coreNetsOf(p.pads.map(q => ({ name: p.roles?.[q.num] ?? '', net: q.net })))
  const vp = p.pads.filter(q => q.net && !inner.has(q.net) && !isGnd(q.net) && /^(VDD|VCC|VS|VIN|IN|VBUS|VBAT|DVDD|AVDD|IOVDD|VDDIO|VCCIO|VDDA|3V3|3\.3V|5V|V\+|VM|VMOT|VDD\d+|VDD3P3\w*|REGIN)\d?$/.test((p.roles?.[q.num] ?? '').toUpperCase()))
  const net = [...new Set(vp.map(q => q.net))].sort((x, y) => Number(nominal(y) !== undefined) - Number(nominal(x) !== undefined))[0]
  if (net) return { net }
  if (p.seed?.cls !== 'mcu' || p.pads.some(q => /[A-Z]{2}/i.test(p.roles?.[q.num] ?? ''))) return undefined
  const rail = [...new Set(p.pads.map(q => q.net))].filter(n => n && !inner.has(n) && !isGnd(n) && (nominal(n) ?? 0) > 0).sort((x, y) => nominal(x)! - nominal(y)!)[0]
  return rail ? { net: rail, byName: true } : undefined
}
/** Übersetzen direkt aus einer Platine inkl. Spannungsverfolgung als Hinweis für die Einspeisung */
export function translateBoard(board: Board, o: TranslateOptions = {}): Translation {
  const hints: Record<string, { v: number; how: string }> = {}
  for (const [n, nv] of netVoltages(board)) if (board.nets[n] && (/^(USB-VBUS|Akku)/.test(nv.how) || netRole(board.nets[n]).load && /^Netzname/.test(nv.how))) hints[board.nets[n]] = { v: nv.v, how: nv.how }
  for (const [k, x] of Object.entries(board.netVolts ?? {})) { const n = netIndex(board, k); if (n > 0) hints[board.nets[n]] = { v: x.nom, how: x.source === 'plan' ? 'Entwurfsplan' : 'Angabe des Nutzers' } }
  return translate(partsFromBoard(board), { hints, ...o })
}

/** Rückführteiler aus den Teilen (Rechnung in circuit/feedback.ts); Potentiometer in ihrer Stellung */
function dividerRatio(parts: SimPart[], fb: string, out: string, isGnd: (n: string) => boolean, other: (n: string) => boolean, pots?: Record<string, number>): Divider | undefined {
  const edges: [string, string, number][] = []
  for (const x of parts) {
    const r = x.dnp ? undefined : ohms(x.value), pads = [...x.pads].sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
    if (!r || !(r > 0)) continue
    if (pads.length === 2 && passiveOf(x) === 'R') edges.push([pads[0].net, pads[1].net, r])
    else if (pads.length === 3 && /^(RV|VR|POT|TRIM|RP|R)$/.test(prefixOf(x.ref))) { const s = pots?.[x.ref] ?? 0.5; edges.push([pads[0].net, pads[1].net, Math.max(r * s, 1)], [pads[1].net, pads[2].net, Math.max(r * (1 - s), 1)]) }
  }
  return dividerOf(edges, fb, out, isGnd, other)
}
/** Das Netz aus Teilen aufbauen. */
export function translate(parts: SimPart[], o: TranslateOptions = {}): Translation {
  const warnings: string[] = []
  const reports: PartReport[] = []
  const nodes = ['0']
  const nodeOf = new Map<string, number>()
  const isGnd = (net: string) => !!net && (GND_RE.test(net) || railVoltage(net) === 0)
  // Hauptmasse = Knoten 0: das Massenetz mit den meisten Anschlüssen (Schutzleiter nur, wenn es kein anderes gibt). Weitere Massenetze
  // bleiben eigene Knoten; ob und wie sie verbunden sind, klärt tieGrounds am Ende.
  const gndCount = new Map<string, number>()
  for (const p of parts) if (!p.dnp) for (const q of p.pads) if (isGnd(q.net)) gndCount.set(q.net, (gndCount.get(q.net) ?? 0) + 1)
  const mainGnd = [...gndCount].sort((x, y) => Number(isEarthName(x[0])) - Number(isEarthName(y[0])) || y[1] - x[1])[0]?.[0] ?? ''
  let priv = 0
  const node = (net: string, ref: string, pad: string): number => {
    if (net && net === mainGnd) return 0
    const name = net || `~${ref}.${pad}`
    let k = nodeOf.get(name)
    if (k === undefined) { k = nodes.length; nodes.push(name); nodeOf.set(name, k); if (!net) priv++ }
    return k
  }
  /** innerer Knoten eines Bauteils (Bahnwiderstand, Spule); zählt nicht als offener Anschluss */
  const inner = (ref: string, what: string): number => { const k = nodes.length; nodes.push(`~${ref}.${what}`); return k }
  /** Knoten, deren Bezug nachgeprüft werden muss: Hängt dort nur ein nicht simulierter Baustein, ist die Spannung unbekannt */
  const floating: { k: number; ref: string; then: () => void }[] = []
  const isolators: { ref: string; nodes: number[] }[] = []
  const elems: SimElem[] = []
  const closed = o.closed ?? {}
  const driven = new Map<string, string>() // Netz → was es speist (Regler, Netzteil)
  const hasGnd = parts.some(p => p.pads.some(q => isGnd(q.net)))
  if (!hasGnd) warnings.push('Kein Massenetz (GND, VSS, 0V …) gefunden – ohne Bezugspotential lässt sich nicht simulieren.')

  const report = (p: SimPart, status: PartStatus, model: string, est?: Record<string, string>) => reports.push({ ref: p.ref, value: p.value, status, model, ...(est && Object.keys(est).length ? { est } : {}) })
  const add = (e: SimElem) => { const s = inside.get(e.ref); elems.push(s ? { ...e, meta: { ...e.meta, inside: s } } : e) }

  const roleIn = (p: SimPart, q: { num: string }) => (p.roles?.[q.num] ?? '').toUpperCase()
  /** Massebezug eines Bauteils: sein eigener Masseanschluss, sonst die Hauptmasse */
  const gndOf = (p: SimPart): number => { const g = p.pads.find(q => isGnd(q.net) && !isEarthName(q.net)); return g ? node(g.net, p.ref, g.num) : 0 }
  /** Nennspannung eines Netzes: Vorgabe, Spannungsverfolgung, Netzname */
  const nominal = (net: string): number | undefined => o.sources?.find(s => s.net === net)?.v ?? railVoltage(net) ?? o.hints?.[net]?.v

  /** Baustein ohne eigenes Modell als Stromverbraucher an seinem Versorgungspin. Eine vorgegebene Last am selben Netz geht vor. */
  const supplyLoad = (p: SimPart, text: string): { model: string; est?: Record<string, string> } | undefined => {
    if (o.icLoads === false) return undefined
    const sup = supplyNet(p, isGnd, nominal), net = sup?.net, g = p.pads.find(q => isGnd(q.net))
    if (!net || !g) return undefined
    const v = nominal(net), m = M.icLoad(text, p.seed, v)
    if (!m) return undefined
    if (o.loads?.some(l => l.net === net)) return { model: `Funktion nicht simuliert; sein Strom ist durch die vorgegebene Last an ${net} ersetzt` }
    const i = m.i.typ / 1000, est = { Iv: estOf(m.i), ...(sup.byName ? { Versorgungspin: `geschätzt: ${net} am Netznamen erkannt (die Platine nennt keine Pinnamen)` } : {}) }
    // bis zur halben Nennspannung fast der volle Strom, darunter weniger (kein Verbraucher zieht bei 0 V Strom)
    add({ t: 'G', ref: p.ref, a: node(net, p.ref, ''), b: node(g.net, p.ref, ''), cp: node(net, p.ref, ''), cn: node(g.net, p.ref, ''), gm: 6 * i / (v && v > 0.5 ? v : 3.3), lim: i, meta: { what: `Stromaufnahme ${p.value}`, est } })
    return { model: `nur als Stromverbraucher gerechnet: ${de(m.i.typ)} mA an ${net}; seine Funktion (Ausgänge, Signale) fehlt in der Simulation`, est }
  }

  /** Ein Kontakt (Taster, Schalter, Brücke) nach Einstellung */
  const contact = (p: SimPart, a: SimPart['pads'][0], b: SimPart['pads'][0], on: boolean, model: string) => {
    const est = { ron: 'geschätzt: 50 mΩ' }
    add({ t: 'SW', ref: p.ref, a: node(a.net, p.ref, a.num), b: node(b.net, p.ref, b.num), cp: 0, cn: 0, ron: 0.05, roff: 1e9, vth: 0, mode: on ? 'closed' : 'open', f: 0, duty: 0, delay: 0, pmos: false, meta: { what: `Schalter ${on ? 'geschlossen' : 'offen'}`, est } })
    report(p, 'angenommen', model, est)
  }

  /** Teil eines Reglermodells: Diese Spule oder Freilaufdiode wird nicht einzeln gerechnet (Kennung → Klartext) */
  const inReg = new Map<string, string>()
  /** im Netz, aber mit unwirklichem Strom (siehe Meta.inside) */
  const inside = new Map<string, string>()
  /** Linear- und Schaltregler (Mittelwertmodell): Anschlüsse finden, Sollwert aus Typ, Rückführteiler oder Netzname */
  const regulator = (p0: SimPart, text: string, row: M.RegRow | undefined) => {
    // Platine ohne Pinnamen: genormte Belegung des Typs, sofern der Masseanschluss dazu passt
    const std = Object.keys(p0.roles ?? {}).length ? undefined : M.regPins(text, p0.pads.map(q => q.num)), stdOk = std && p0.pads.some(q => std[q.num] === 'GND' && isGnd(q.net)) && p0.pads.every(q => std[q.num] !== 'GND' || isGnd(q.net))
    const p: SimPart = stdOk ? { ...p0, roles: std } : p0
    const pads = p.pads, find = (re: RegExp) => [...new Set(pads.filter(q => q.net && re.test(roleIn(p, q))).map(q => q.net))]
    const est: Record<string, string> = stdOk ? { Belegung: 'Richtwert: übliche Pinbelegung des Typs, der Masseanschluss passt dazu (die Platine nennt keine Pinnamen)' } : {}, fail = (why: string) => report(p, 'nicht simuliert', `Regler: ${why}. Seine Ausgangsspannung fehlt in der Rechnung, alles dahinter liegt auf 0 V`)
    const bb = !!row?.bb // Auf-/Abwärtswandler: hält den Ausgang, egal ob der Eingang höher oder tiefer liegt
    const boost = row ? row.kind === 'boost' : p.seed?.cls !== 'ldo' && BOOST.test(`${text} ${p.seed?.desc ?? ''}`)
    const sw = row ? row.kind !== 'ldo' : p.seed?.cls === 'switcher' || boost || (!p.seed && SWITCHER.test(text)), kind = boost ? 'boost' : sw ? 'buck' : 'ldo'
    const name = bb ? 'Auf-/Abwärtswandler' : boost ? 'Aufwärtswandler' : sw ? 'Schaltregler' : 'Linearregler'
    // Eingang: VIN geht vor VCC/VDD (dort liegt bei vielen Schaltreglern nur die interne Hilfsspannung)
    let ins = find(/^(P?VIN|P?IN|VI|INPUT|VINA|AVIN|VS|VSUP|P?VIN\d|IN\d)$/).filter(n => !isGnd(n))
    if (!ins.length) ins = find(/^(VCC|VDD|VBUS|VBAT|BAT|V\+)\d?$/).filter(n => !isGnd(n))
    const swNets = find(/^(SW|LX|PH|PHASE|SW\d|LX\d|VSW)$/), adjPin = pads.find(q => ADJ_PIN.test(roleIn(p, q)))
    const gndPad = pads.find(q => q.net && /^(GND|VSS|PGND|AGND|GND\d|EP|PAD|EPAD)$/.test(roleIn(p, q)) && isGnd(q.net)) ?? pads.find(q => isGnd(q.net))
    const two = (re: RegExp, net: string) => parts.filter(x => !x.dnp && re.test(passiveOf(x) ?? prefixOf(x.ref)) && x.pads.length === 2 && x.pads.some(q => q.net === net)).map(x => ({ x, other: x.pads.find(q => q.net !== net)?.net ?? '' })).filter(y => y.other && !isGnd(y.other))
    // Ausgang: eigener Ausgangspin, sonst hinter der Spule (abwärts) bzw. hinter der Diode (aufwärts); der Schaltknoten selbst ist nie der Ausgang
    // LM2596, LM2575, XL1509 …: Der Pin „Output“ ist der Schalterausgang. Dahinter kommt die Spule, geregelt wird erst hinter ihr (dort hängt der Rückführpin)
    const outPin = sw && !boost && !swNets.length ? find(/^(V?OUT|OUTPUT|VO)$/).filter(n => !isGnd(n)) : [], outCoil = outPin.length === 1 ? two(/^L$/, outPin[0]) : []
    if (outCoil.length === 1) {
      const at = (re: RegExp, a: string, b: (n: string) => boolean) => parts.some(x => !x.dnp && re.test(passiveOf(x) ?? prefixOf(x.ref)) && x.pads.length === 2 && x.pads.some(q => q.net === a) && x.pads.some(q => q.net !== a && b(q.net)))
      if (at(/^(D|VD)$/, outPin[0], isGnd) || find(/^(V?FB\+?|FEEDBACK|VSENSE|SENSE)$/).includes(outCoil[0].other) || !at(/^C$/, outPin[0], isGnd)) swNets.push(outPin[0])
    }
    let outs = find(/^(P?VOUT|P?OUT|VO|OUTPUT|(V?OUT|VO)\d|TAB)$/).filter(n => !isGnd(n) && !ins.includes(n) && !swNets.includes(n))
    let coil: ReturnType<typeof two> = []
    if (sw && swNets.length === 1) {
      coil = two(/^L$/, swNets[0])
      if (!outs.length) outs = [...new Set((boost ? two(/^(D|VD)$/, swNets[0]) : coil).map(y => y.other))].filter(n => !ins.includes(n))
      // Vout-Pin manchmal nur Messanschluss: Dann entscheidet trotzdem die Spule
      else if (!boost && coil.length === 1 && outs.length > 1 && outs.includes(coil[0].other)) outs = [coil[0].other]
    } else if (sw && !outs.length && !swNets.length) outs = []
    if (swNets.length > 1) return fail(`mehrere Schaltknoten (${swNets.join(', ')}), nur einphasige Regler haben ein Modell`)
    if (ins.length > 1) { const v = ins.filter(n => nominal(n) !== undefined); if (v.length === 1) ins = v }
    if (ins.length !== 1) return fail(`Eingang nicht eindeutig an den Pinnamen erkennbar (${ins.join('/') || 'keiner'})`)
    if (outs.length !== 1) return fail(outs.length ? `Ausgang nicht eindeutig (${outs.join('/')})` : boost && swNets.length ? `Ausgang nicht erkennbar (keine einzelne Diode am Schaltknoten ${swNets[0]})` : sw && swNets.length ? `Ausgang nicht erkennbar (keine Spule am Schaltknoten ${swNets[0]})` : 'Ausgang an den Pinnamen nicht erkennbar')
    const inNet = ins[0], outNet = outs[0], adj = !sw && adjPin?.net && !isGnd(adjPin.net) && adjPin.net !== outNet ? adjPin.net : ''
    if (!gndPad && !adj) return fail('Masseanschluss nicht gefunden')
    const src = (what: string, key: string) => !row ? `geschätzt: ${what}` : row.rw?.includes(key) ? `Richtwert: ${what} (üblicher Wert, nicht nachgeschlagen)` : `${row.trust === 'datenblatt' ? 'Datenblatt' : 'Richtwert'}: ${what} (${row.src})`
    const ref = M.vrefOf(text) ?? (adj ? undefined : p.vref), refSrc = ref?.trust === 'datenblatt' ? 'Datenblatt' : 'Richtwert'
    // Sollwert: feste Ausführung, Rückführteiler mit bekannter Referenz, zuletzt der Netzname
    const fixed = p.seed?.vout ?? regulatorOut(p.value) ?? regulatorOut(p.props?.LibRef ?? '') ?? (/AP63203/i.test(text) ? 3.3 : /AP63205|TPS63002/i.test(text) ? 5 : /TPS630(31|21|01)/i.test(text) ? 3.3 : undefined), railV = railVoltage(outNet)
    const fbNet = adj || find(FB_PIN)[0] || ''
    // Teilerverhältnis über alle Widerstände und Potentiometer zwischen Ausgang, Rückführpin und Masse (auch mehrere in Reihe)
    const div = fbNet ? dividerRatio(parts, fbNet, outNet, isGnd, n => n !== outNet && nominal(n) !== undefined, o.pots) : undefined
    const vref = ref?.typ, divider = !adj && div !== undefined, up = divider ? 1 / div.k : 0
    let vset: number | undefined, useFb = false, iadj = 0
    if (adj && vref) iadj = M.I_ADJ
    if (adj && vref && div) { vset = adjVout(vref, div, iadj); est.vset = `${refSrc}: ${de(vset)} V aus dem Teiler am ADJ-Pin mit ${de(vref)} V Referenz (${ref.src})` }
    // Festspannungstyp mit Teiler: Er regelt den FB-Pin auf seine Nennspannung
    else if (divider && !ref && fixed !== undefined && fixed > 0 && div.k < 0.97) { vset = fbVout(fixed, div); est.vset = `${de(vset)} V: ${de(fixed)} V am Rückführpin des Festspannungstyps und Teiler davor` }
    else if (divider && vref && (fixed === undefined || Math.abs(vref * up / fixed - 1) > 0.03)) { useFb = true; vset = fbVout(vref, div); est.vset = `${refSrc}: ${de(vset)} V aus dem Rückführteiler mit ${de(vref)} V Referenz (${de(ref.min)}–${de(ref.max)} V; ${ref.src})` }
    else if (fixed !== undefined && fixed > 0) vset = fixed
    else if (railV !== undefined && railV > 0) { vset = railV; est.vset = `geschätzt: aus dem Netznamen ${outNet} (${divider ? `Referenzspannung des Reglers unbekannt; der Teiler passt zu ${de(railV / up)} V` : 'Rückführung nicht auswertbar'})` }
    if (vset === undefined || !(vset > 0)) return fail(fixed !== undefined && fixed < 0 ? 'negative Ausgangsspannung hat kein Modell' : 'Ausgangsspannung nicht bestimmbar (einstellbar, Netzname ohne Spannung)')
    if (railV && railV > 0 && Math.abs(vset / railV - 1) > 0.05) warnings.push(`${p.ref} stellt nach ${useFb || adj ? 'dem Rückführteiler' : 'seiner Typnummer'} ${de(vset)} V ein, das Netz heißt aber ${outNet}. Teiler und Bestückung prüfen.`)
    const { drop, rdrop, iq: iq0, rout, eff } = M.regElec(row, p.seed, sw, boost)
    if (boost) { /* kein Abfall */ }
    else if (row?.drop0 !== undefined && !row.rdrop && !sw && p.seed?.dropout) est.dropout = `Richtwert: ${de(p.seed.dropout)} V bei ${de(p.seed.ioutMax || 0.5)} A (Bauteildatenbank), fällt mit dem Strom`
    else if (row?.drop0 !== undefined) est.dropout = src(rdrop ? `${de(drop + rdrop * 0.5)} V bei 0,5 A` : `${de(drop)} V`, 'dropout')
    else est.dropout = p.seed?.dropout ? `Richtwert: ${de(drop)} V (Bauteildatenbank)` : `geschätzt: ${de(drop)} V Eingangs-Ausgangs-Differenz`
    if (sw) est.eff = p.seed?.efficiency ? `Richtwert: ${de(eff * 100)} % (Bauteildatenbank, vom Laststrom abhängig)` : 'geschätzt: Wirkungsgrad 85 %'
    let ilim = row?.ilim?.[1] ?? (p.seed?.ioutMax ? 1.5 * p.seed.ioutMax : undefined)
    if (ilim) est.Ilim = row?.ilim ? src(`${de(ilim)} A${sw ? ' Spitzenstrom im Schalter' : ''}`, 'Ilim') : `geschätzt: ${de(ilim)} A (1,5-facher Nennstrom)`
    else est.Ilim = 'geschätzt: Strombegrenzung unbekannt, nicht gerechnet'
    if (ilim && row?.isc) est.Isc = src(`${de(row.isc * 1000)} mA bei kurzgeschlossenem Ausgang, dazwischen fällt die Grenze geradlinig`, 'isc')
    if (bb && ilim) { ilim = Math.min(1, eff * (nominal(inNet) ?? vset) / vset) * ilim; est.Ilim += `, am Ausgang ${de(ilim)} A${nominal(inNet) ? '' : ' (Eingangsspannung unbekannt)'}` }
    else if (boost && ilim) { // Der Schalterstrom begrenzt den Eingang; am Ausgang bleibt I·η·Uein/Uaus
      const feed = parts.find(x => !x.dnp && x !== p0 && isReg(x) && x.pads.some(q => q.net === inNet && /^(P?VOUT|P?OUT|VO|OUTPUT)$/.test(roleIn(x, q)))), vi = nominal(inNet) ?? feed?.seed?.vout ?? (feed && regulatorOut(feed.value))
      if (vi && vi > 0 && vi < vset) { ilim = ilim * eff * vi / vset; est.Ilim += `, am Ausgang ${de(ilim)} A bei ${de(vi)} V Eingang` }
      // ohne Eingangsspannung bleibt die Obergrenze: mehr als Schalterstrom mal Wirkungsgrad kann am Ausgang nicht ankommen
      else { ilim = ilim * eff; est.Ilim = `geschätzt: am Ausgang höchstens ${de(ilim)} A (Schalterstrom mal Wirkungsgrad; Eingangsspannung unbekannt, wirklich weniger)` }
    }
    const iq = adj ? iadj : iq0, tss = row?.tss ?? (sw && !row ? 1e-3 : 0), uvlo = row?.uvlo
    est.iq = row?.iq ? src(`${de(iq * 1000)} mA`, 'iq') : `geschätzt: ${de(iq * 1000)} mA`
    est.rout = row?.rout ? src(`${de(rout * 1000)} mΩ Lastregelung`, 'rout') : `geschätzt: ${de(rout * 1000)} mΩ (Lastregelung)`
    if (tss) est.tss = row?.tss ? src(`${de(tss * 1000)} ms`, 'tss') : `geschätzt: ${de(tss * 1000)} ms`
    if (uvlo) est.uvlo = src(`${de(uvlo)} V${row?.uvhyst ? '' : ', 0,1 V Hysterese angenommen'}`, 'uvlo')
    const g = adj ? node(adj, p.ref, '') : node(gndPad!.net, p.ref, ''), oN = node(outNet, p.ref, ''), iN = node(inNet, p.ref, '')
    const e: Extract<SimElem, { t: 'REG' }> = { t: 'REG', ref: p.ref, in: iN, out: oN, gnd: g, vset: adj ? vref! : vset, dropout: drop, rdrop, iq, eff, kind, rout, ...(ilim ? { ilim } : {}), ...(ilim && row?.isc && !adj ? { isc: row.isc } : {}), ...(tss ? { tss } : {}), ...(uvlo ? { uvlo, uvhyst: row?.uvhyst ?? 0.1 } : {}), ...(useFb ? { vref, fb: node(fbNet, p.ref, '') } : {}), meta: { what: `${name} → ${de(vset)} V`, est } }
    // Freigabepin: nur, wenn ihn ein simuliertes Teil hält – sonst gilt der Regler als eingeschaltet
    const enPad = pads.find(q => /^(EN|CE|ENABLE|EN\/UVLO|RUN|EN\/SYNC|EN\/SS|EN\d)$/.test(roleIn(p, q)))
    if (enPad?.net) {
      const k = node(enPad.net, p.ref, '')
      e.en = k; e.ven = row?.ven ?? 1
      est.ven = row?.ven ? src(`Freigabe ab ${de(row.ven)} V an ${enPad.net}`, 'ven') : `geschätzt: Freigabe ab 1 V an ${enPad.net}`
      floating.push({ k, ref: p.ref, then: () => { delete e.en; delete e.ven; est.ven = `geschätzt: ${enPad.net} hängt an keinem simulierten Teil, Regler als eingeschaltet gerechnet` } })
    }
    add(e)
    if (boost && !bb && !two(/^(D|VD)$/, swNets[0] ?? '?').some(y => y.other === outNet) && swNets[0]) add({ t: 'D', ref: p.ref, a: node(swNets[0], p.ref, ''), k: oN, ...M.fitDiode([[1, 0.75]], 1.6), vt: VT_DEFAULT, meta: { what: 'Diode im Synchronschalter', aux: true } })
    driven.set(outNet, p.ref)
    if (!boost && coil.length === 1 && coil[0].other === outNet) inReg.set(coil[0].x.ref, `Speicherdrossel im Mittelwertmodell von ${p.ref} enthalten: Ihr mittlerer Strom ist der Ausgangsstrom I(${p.ref}), die Welligkeit kommt dazu`)
    // Freilaufdiode am Schaltknoten: einzeln gerechnet stünde sie mit 0 A und 0 W da, obwohl sie den größten Teil des Laststroms führt
    if (!boost && swNets.length === 1) for (const x of parts) if (!x.dnp && /^(D|VD)$/.test(prefixOf(x.ref)) && x.pads.length === 2 && x.pads.some(q => q.net === swNets[0]) && x.pads.some(q => isGnd(q.net))) inReg.set(x.ref, `Freilaufdiode im Mittelwertmodell von ${p.ref} enthalten: Sie leitet in der Sperrphase, im Mittel etwa I(${p.ref}) · (1 − Uaus/Uein); ihr Verlust steht bei ${p.ref}`)
    // Aufwärtswandler: Spule und Diode bleiben im Netz (über sie kommt der Eingang an den Ausgang, solange der Regler steht), ihr Strom ist aber nicht der wirkliche
    if (boost) for (const y of two(/^(L|D|VD)$/, swNets[0] ?? '?')) inside.set(y.x.ref, passiveOf(y.x) === 'L' ? `Spulenstrom fehlt: Im Mittelwertmodell von ${p.ref} fließt er durch den Regler. Wirklich ist es im Mittel der Eingangsstrom von ${p.ref}, dazu die Welligkeit` : `Diodenstrom fehlt: Im Mittelwertmodell von ${p.ref} liefert der Regler den Ausgang. Wirklich fließt im Mittel der Ausgangsstrom I(${p.ref}) durch die Diode, ihr Verlust steht bei ${p.ref}`)
    report(p, statusOf(est), `${name} ${inNet} → ${outNet} ${de(vset)} V, ${sw ? `Mittelwertmodell mit ${de(eff * 100)} % Wirkungsgrad (ohne Schaltwelligkeit)` : 'Eingangsstrom = Ausgangsstrom + Ruhestrom'}; mit ${[ilim && 'Strombegrenzung', tss && 'Sanftanlauf', uvlo && 'Unterspannungsschwelle', e.en !== undefined && 'Freigabepin', useFb && 'echtem Rückführteiler'].filter(Boolean).join(', ') || 'festem Sollwert'}; Regelschwingen wird nicht gerechnet`, est)
  }
  // Regler zuerst: Sie bestimmen, welche Spulen in ihrem Modell aufgehen
  const isReg = (p: SimPart) => !!regulatorSeed(p) || !!M.regRow(`${p.value} ${p.props?.LibRef ?? ''}`)
  const order = [...parts.filter(p => !p.dnp && isReg(p)), ...parts.filter(p => p.dnp || !isReg(p))]

  for (const p of order) {
    if (inReg.has(p.ref)) { report(p, 'simuliert', inReg.get(p.ref)!); continue }
    if (p.dnp) { report(p, 'nicht bestückt', 'nicht bestückt – wird nicht gerechnet'); continue }
    const pre = prefixOf(p.ref)
    const pads = p.pads
    const text = textOf(p)
    const twoPin = pads.length === 2
    const byNum = [...pads].sort((x, y) => x.num.localeCompare(y.num, undefined, { numeric: true }))
    const ends = twoEnds(p) // Zweipol, auch mit mehreren Lötflächen je Seite
    const N = (q: { num: string; net: string }) => node(q.net, p.ref, q.num)
    const roleOf = (q: { num: string }) => (p.roles?.[q.num] ?? '').toUpperCase()
    const meta = (what: string, est?: Record<string, string>): Meta => ({ what, ...(est ? { est } : {}) })

    const link = linkOf(p.props)
    if (link && twoPin) { const est = { R: link.est }; add({ t: 'R', ref: p.ref, a: N(byNum[0]), b: N(byNum[1]), r: link.ohm, meta: meta(link.what, est) }); report(p, 'angenommen', `${link.what} zwischen zwei Platinen als ${de(link.ohm * 1000)} mΩ`, est); continue }
    // ---------- Potentiometer (Schleifer an Pin 2) und temperaturabhängige Widerstände
    const rNum = ohms(p.value.replace(/\b(NTC|PTC|TRIM\w*|POT\w*|LIN|LOG|\d+\s*%).*$/i, '').trim()) ?? ohms(p.value.replace(/\b(NTC|PTC|THERMISTOR|TRIM\w*|POT\w*)\b[-_: ]*/gi, '').replace(/\bB?\s?\d{4}(\s?K)?\b.*$|\s\d+\s*%.*$/i, '').trim())
    if (/^(RV|VR|POT|TRIM|RP|R|P)$/.test(pre) && pads.length === 3 && rNum && /[a-zΩ\d]/i.test(p.value)) {
      const w = pads.find(q => /^(W|WIPER|S)$/.test(roleOf(q))) ?? byNum[1], [e1, e2] = byNum.filter(q => q !== w), pos = Math.min(1, Math.max(0, o.pots?.[p.ref] ?? 0.5)), given = o.pots?.[p.ref] !== undefined
      const est: Record<string, string> = given ? {} : { Stellung: 'geschätzt: Schleifer in Mittelstellung (50 %)' }
      add({ t: 'R', ref: p.ref, a: N(e1), b: N(w), r: Math.max(rNum * pos, 1), meta: meta(`Potentiometer ${de(rNum)} Ω, Anfang bis Schleifer`, est) }); add({ t: 'R', ref: p.ref, a: N(w), b: N(e2), r: Math.max(rNum * (1 - pos), 1), meta: { what: 'Schleifer bis Ende' } })
      report(p, given ? 'simuliert' : 'angenommen', `Potentiometer ${de(rNum)} Ω, Schleifer (Pin ${w.num}) bei ${de(pos * 100)} % vom Anschluss ${e1.num} aus`, est); continue
    }
    if ((/^(RT|TH|NTC|PTC)$/.test(pre) || (/^R/.test(pre) && /\b[NP]TC/i.test(p.value))) && twoPin && rNum) {
      const est = { R: `Richtwert: ${de(rNum)} Ω bei 25 °C; mit der Temperatur ändert sich der Wert stark, das wird nicht gerechnet` }
      add({ t: 'R', ref: p.ref, a: N(byNum[0]), b: N(byNum[1]), r: rNum, meta: meta('Temperaturfühler', est) })
      report(p, 'angenommen', `Temperaturabhängiger Widerstand als ${de(rNum)} Ω (Wert bei 25 °C)`, est); continue
    }
    // ---------- Brücken: Zustand aus der Bauform, sonst als offener Schalter
    const passive = passiveOf(p), jump = passive ? undefined : jumperOf(p)
    if (jump && pre !== 'NT' && !/net[-_ ]?tie/i.test(p.lib ?? '')) {
      const js = jump.join?.map(n => pads.find(q => q.num === n && q.net)).filter((q): q is SimPart['pads'][0] => !!q)
      if (js && js.length > 1) {
        const est = { R: 'geschätzt: geschlossene Brücke als 1 mΩ gerechnet' }
        for (const q of js.slice(1)) add({ t: 'R', ref: p.ref, a: N(js[0]), b: N(q), r: 1e-3, meta: meta('Brücke, geschlossen', est) })
        report(p, 'angenommen', `Brücke, geschlossen: ${jump.why}`, est); continue
      }
      if (!js && ends && ends[0].net && ends[1].net) { contact(p, ends[0], ends[1], !!closed[p.ref], `Brücke (${closed[p.ref] ? 'geschlossen' : 'offen'}): ${jump.why || 'ob sie gesteckt oder gelötet ist, steht nicht in den Platinendaten'}`); continue }
      report(p, 'nicht simuliert', 'Brücke mit mehreren Stellungen: Welche gilt, steht nicht in den Platinendaten; als offen gerechnet'); continue
    }
    // ---------- Widerstandsnetzwerk aus vier getrennten Widerständen
    const pair = passive || pre === 'RN' || pre === 'RA' || pre === 'RP' ? p.pairs : undefined, ro = pair && ohms(p.value)
    if (pair && ro !== undefined) {
      const est = { Belegung: 'geschätzt: vier getrennte Widerstände, Paare nach der Lage der Anschlüsse' }
      for (const [a, b] of pair) { const x = pads.find(q => q.num === a), y = pads.find(q => q.num === b); if (x && y) add({ t: 'R', ref: p.ref, a: N(x), b: N(y), r: Math.max(ro, 1e-3), meta: meta(`Widerstand ${de(ro)} Ω im Netzwerk`, est) }) }
      report(p, 'angenommen', `Widerstandsnetzwerk 4 × ${de(ro)} Ω`, est); continue
    }
    if (/^(RN|RA)$/.test(pre) && !ends) { report(p, 'nicht simuliert', 'Widerstandsnetzwerk: Welche Anschlüsse über welchen Widerstand verbunden sind, steht nicht in den Platinendaten; es fehlt in der Rechnung'); continue }
    // ---------- Zweipole
    if (passive === 'R') {
      const own = ohms(p.value), alt = own === undefined ? fromFields(p, 'Ω') : {}, r = own ?? alt.v
      if (!ends || r === undefined) { report(p, 'nicht simuliert', ends ? `Wert „${p.value}“ nicht lesbar${alt.why ? ` (${alt.why})` : ''}; das Bauteil fehlt in der Rechnung` : 'kein Zweipol (Netzwerk/Potentiometer)'); continue }
      const est: Record<string, string> = {}
      let rv = r
      if (r < 1e-6) { rv = 1e-3; est.R = '0-Ω-Brücke als 1 mΩ gerechnet' }
      if (alt.from) est.R = `geschätzt: ${de(r)} Ω aus ${alt.from}, im Wertfeld steht „${p.value}“`
      add({ t: 'R', ref: p.ref, a: N(ends[0]), b: N(ends[1]), r: rv, meta: meta(`Widerstand ${de(r)} Ω`, est) })
      report(p, est.R ? 'angenommen' : 'simuliert', `Widerstand ${de(r)} Ω`, est); continue
    }
    if (passive === 'C') {
      const own = farads(p.value)?.value, alt = own === undefined ? fromFields(p, 'F') : {}, c = own ?? alt.v
      if (!ends || c === undefined) { report(p, 'nicht simuliert', ends ? `Wert „${p.value}“ nicht lesbar${alt.why ? ` (${alt.why})` : ''}; das Bauteil fehlt in der Rechnung` : 'kein Zweipol'); continue }
      const kind = /tantal|CP_Tant/i.test(text) ? 'tantal' : /CP_|Elko|electrolytic|polymer|EEE-?F|CAP-(TH|SMD)_BD/i.test(text) || c >= 100e-6 ? 'elko' : /film|folie|MKP|MKT|WIMA|\bX2\b/i.test(text) ? 'film' : 'keramik'
      const vm = /(\d+(?:[.,]\d+)?)\s*V\b/i.exec(p.value.replace(/\d+V\d+/, '')), esr = M.esrModel(c, kind, vm ? num(vm[1]) : undefined)
      const est: Record<string, string> = { ESR: estOf(esr), ...(alt.from ? { C: `geschätzt: ${de(c * 1e6)} µF aus ${alt.from}, im Wertfeld steht „${p.value}“` } : {}) }
      // Kapazitätsverlust keramischer Kondensatoren bei Gleichspannung: nur mit bekannter Baugröße
      let bias: { u0: number; un: number } | undefined, note = ''
      if (kind === 'keramik' && c >= 100e-9) {
        const f = { lib: p.lib ?? '', value: p.value, props: p.props ?? {} } as unknown as Footprint
        const diel = dielectricOf(f), size = caseSize(f)
        if (diel !== 'C0G' && diel !== 'other') {
          const d: Dielectric = diel ?? 'X5R', u0 = size && M.biasHalf(u => mlccRetention(c, size, d, u), DC_BIAS[d].n)
          if (u0) { bias = { u0, un: DC_BIAS[d].n }; est.Uhalb = `Richtwert: halbe Kapazität bei ${de(u0)} V Gleichspannung (${d}${diel ? '' : ' angenommen'}, Baugröße ${size})`; note = ', mit Kapazitätsverlust bei Gleichspannung' }
          else { est.Uhalb = 'geschätzt: Kapazitätsverlust bei Gleichspannung nicht gerechnet (Baugröße unbekannt)'; note = ', ohne Kapazitätsverlust bei Gleichspannung (Baugröße unbekannt)' }
        }
      }
      add({ t: 'C', ref: p.ref, a: N(ends[0]), b: N(ends[1]), c, esr: esr.typ, ...bias, meta: meta(`Kondensator ${de(c * 1e6)} µF`, est) })
      report(p, 'simuliert', `Kondensator ${de(c * 1e6)} µF mit ${de(esr.typ * 1000)} mΩ Serienwiderstand${note}`, est); continue
    }
    if (passive === 'L') {
      const own = parseHenries(p.value), alt = own === undefined ? fromFields(p, 'H') : {}, l = own ?? alt.v
      if (!ends || l === undefined) { report(p, 'nicht simuliert', ends ? `Wert „${p.value}“ nicht lesbar${alt.why ? ` (${alt.why})` : ''}; die Spule ist in der Rechnung unterbrochen` : 'kein Zweipol (Übertrager): die Schaltung dahinter bekommt in der Rechnung keine Spannung'); if (!ends) isolators.push({ ref: p.ref, nodes: pads.map(N) }); continue }
      const prop = (re: RegExp) => Object.entries(p.props ?? {}).find(([k]) => re.test(k))?.[1] ?? '', est: Record<string, string> = {}
      const dm = /(\d+(?:[.,]\d+)?)\s*(m)?\s*(?:Ω|ohm|R)\b/i.exec(prop(/^(dcr|rdc)/i) || p.value.replace(/^\S+/, '')), im = /(\d+(?:[.,]\d+)?)\s*(m)?A\b/.exec(prop(/^i?sat/i) || p.value)
      const dcr = M.dcrModel(l), rs = dm ? num(dm[1]) * (dm[2] ? 1e-3 : 1) : dcr.typ, isat = im ? num(im[1]) * (im[2] ? 1e-3 : 1) : undefined
      if (!dm) est.rs = estOf(dcr)
      if (alt.from) est.L = `geschätzt: ${de(l * 1e6)} µH aus ${alt.from}, im Wertfeld steht „${p.value}“`
      est.Isat = isat ? `Richtwert: ${de(isat)} A aus dem Bauteilwert als Sättigungsstrom gelesen (30 % Verlust)` : 'geschätzt: Sättigung nicht gerechnet (kein Strom angegeben)'
      add({ t: 'L', ref: p.ref, a: N(ends[0]), b: N(ends[1]), l, rs, ...(isat ? { is: M.satParam(isat) } : {}), meta: meta(`Spule ${de(l * 1e6)} µH`, est) })
      report(p, 'angenommen', `Spule ${de(l * 1e6)} µH, ${de(rs * 1000)} mΩ, ${isat ? `Sättigung ab ${de(isat)} A` : 'ohne Sättigung'}`, est); continue
    }
    if (passive === 'FB' || passive === 'F') {
      if (!ends) { report(p, 'nicht simuliert', 'kein Zweipol'); continue }
      const est = { R: passive === 'F' ? 'Sicherung: Widerstand nicht angegeben, 50 mΩ angenommen (Auslösen wird nicht gerechnet)' : 'Ferrit: Gleichstromwiderstand nicht angegeben, 100 mΩ angenommen' }
      add({ t: 'R', ref: p.ref, a: N(ends[0]), b: N(ends[1]), r: passive === 'F' ? 0.05 : 0.1, meta: meta(passive === 'F' ? 'Sicherung' : 'Ferrit', est) })
      report(p, 'angenommen', passive === 'F' ? 'Sicherung als 50 mΩ' : 'Ferrit als 100 mΩ', est); continue
    }
    // ---------- ESD-Schutzdioden mit mehreren Leitungen: sperren im Betrieb, führen keinen Strom
    if (pads.length > 2 && isEsdArray(p)) { report(p, 'ohne Wirkung', 'ESD-Schutzdioden: sperren im Normalbetrieb, ihre Begrenzung bei Überspannung wird nicht gerechnet'); continue }
    // ---------- Einstellbare Z-Diode (TL431)
    const shunt = M.shuntRef(text)
    if (shunt && pads.length >= 3) {
      const at = (re: RegExp) => pads.find(q => q.net && re.test(roleOf(q))), rf = at(/^(REF|R|VREF|ADJ)$/), ka = at(/^(K|C|CATHODE|KATHODE)$/), an = at(/^(A|ANODE)$/)
      if (!rf || !ka || !an) { report(p, 'nicht simuliert', `Referenz ${shunt.name}: Anschlüsse REF, Kathode und Anode aus den Pinnamen nicht erkennbar; die Spannung dort steht in der Rechnung zu hoch`); continue }
      // Ein Netz, an dem mehr als Widerstände hängen, hat eine eigene Spannung: Über die Versorgung hinweg ist es kein Teiler von der Kathode
      const busy = (n: string) => n !== rf.net && n !== ka.net && parts.some(x => !x.dnp && x !== p && !(passiveOf(x) === 'R' && x.pads.length === 2) && x.pads.some(q => q.net === n))
      const d = rf.net === ka.net ? { k: 1, rth: 0 } : dividerRatio(parts, rf.net, ka.net, n => n === an.net, n => n !== ka.net && (nominal(n) !== undefined || busy(n)), o.pots)
      const legs = d ? [] : parts.filter(x => !x.dnp && passiveOf(x) === 'R' && x.pads.length === 2 && x.pads.some(q => q.net === rf.net)).map(x => ({ x, to: x.pads.find(q => q.net !== rf.net)?.net ?? '' })), up = legs.filter(l => l.to !== an.net && l.to !== ka.net)
      // Von einer Einspeisung gemessen, höchstens über Sicherung, Ferrit, Spule, Diode oder kleinen Widerstand: Dann hängt REF nicht an der eigenen Kathode, der Baustein schaltet
      const fed = (from: string) => { const l = [from]; for (const n of l) { if (nominal(n) !== undefined || o.sources?.some(s => s.net === n)) return true; for (const x of parts) if (!x.dnp && x.pads.length === 2 && x.pads.some(q => q.net === n) && (/^(F|FU|FB|L|D)$/.test(prefixOf(x.ref)) || passiveOf(x) === 'R' && (ohms(x.value) ?? 9) <= 1)) for (const q of x.pads) if (q.net && !isGnd(q.net) && !l.includes(q.net) && l.length < 8) l.push(q.net) } return false }
      if (!d && up.length && up.every(l => fed(l.to)) && legs.every(l => l.to !== ka.net)) {
        const s = M.shuntSwitch(shunt), est = estAll(s.par), vr = inner(p.ref, 'Vref'), x = inner(p.ref, 'K'), r1 = up.length === 1 ? ohms(up[0].x.value) : undefined, down = legs.filter(l => l.to === an.net), r2 = down.length === 1 ? ohms(down[0].x.value) : undefined
        const trip = r1 && r2 ? (v: number) => v * (1 + r1 / r2) : undefined, name = `Referenz ${shunt.name} als Komparator`
        add({ t: 'V', ref: p.ref, a: vr, b: N(an), wave: dcWave(shunt.vref), rs: 1, meta: { ...meta(name, est), aux: true } })
        add({ t: 'I', ref: p.ref, a: N(rf), b: N(an), wave: dcWave(shunt.iref), meta: { ...meta(name, est), aux: true } })
        add({ t: 'D', ref: p.ref, a: N(ka), k: x, ...s.low, vt: VT_DEFAULT, meta: meta(name, est) })
        add({ t: 'OP', ref: p.ref, a: x, b: N(an), cp: vr, cn: N(rf), vcc: vr, ...s.el, meta: { ...meta(name, est), aux: true } })
        report(p, 'angenommen', `${name}: schaltet, wenn REF über ${de(shunt.vref)} V steigt${trip ? `, also bei ${de(trip(shunt.vref))} V an ${up[0].to} (Streuung der Referenz: ${de(trip(shunt.min))} bis ${de(trip(shunt.max))} V)` : ''}; die Kathode fällt dann auf etwa ${de(M.shuntLow(shunt))} V`, est); continue
      }
      if (!d) { report(p, 'nicht simuliert', `Referenz ${shunt.name}: REF hängt nicht an einem Teiler von der eigenen Kathode (Regelkreis über einen anderen Baustein), dafür gibt es kein Modell. Alles, was er schaltet oder regelt, ist damit nicht geprüft`); continue }
      const m = M.shuntModel(shunt, d.k, d.rth), est = estAll(m.par)
      add({ t: 'D', ref: p.ref, a: N(an), k: N(ka), ...m.el, vt: VT_DEFAULT, meta: meta(m.name, est) })
      report(p, 'angenommen', `${m.name}: als Z-Diode gerechnet, ohne Regelschwingen`, est); continue
    }
    // ---------- Dioden und LEDs
    if (pads.length === 4 && BRIDGE.test(text)) {
      const at = (re: RegExp) => pads.filter(q => re.test(roleOf(q))), ac = at(/^(~|AC|AC1|AC2|~1|~2|AC~)$/), pl = at(/^(\+|DC\+|V\+|POS)$/)[0], mi = at(/^(-|DC-|V-|NEG)$/)[0]
      if (ac.length !== 2 || !pl || !mi) { report(p, 'nicht simuliert', 'Brückengleichrichter: Anschlüsse ~, + und − aus den Pinnamen nicht erkennbar; dahinter fehlt die Gleichspannung'); continue }
      const m = M.bridgeModel(), est = estAll(m.par)
      for (const [x, y] of [[ac[0], pl], [ac[1], pl], [mi, ac[0]], [mi, ac[1]]]) add({ t: 'D', ref: p.ref, a: N(x), k: N(y), ...m.el, vt: VT_DEFAULT, meta: meta('Brückengleichrichter', est) })
      report(p, 'angenommen', 'Brückengleichrichter aus vier Dioden (ohne Sperrverzögerung)', est); continue
    }
    if (pre === 'D' || pre === 'LED' || pre === 'ZD' || pre === 'TVS' || (p.seed && (p.seed.cls === 'diode' || p.seed.cls === 'led') && twoPin)) {
      const load = twoPin ? undefined : supplyLoad(p, text)
      if (load) { report(p, 'angenommen', load.model, load.est); continue }
      if (!twoPin) { report(p, 'nicht simuliert', 'mehr als zwei Anschlüsse (Mehrfachdiode, adressierbare LED oder IC): Funktion und Strom fehlen in der Rechnung'); continue }
      const isLed = /LED/i.test(text) || p.seed?.cls === 'led'
      const protect = !isLed && M.PROTECT_RE.test(text), z = isLed ? undefined : protect ? M.tvsModel(text) : M.ZENER_RE.test(text) || /^\s*\d+([.,]\d+)?\s*V\d*\s*$/i.test(p.value) ? M.zenerModel(p.value) ?? M.zenerModel(text) : undefined
      if (!isLed && !protect && !z && M.ZENER_RE.test(text)) { report(p, 'nicht simuliert', `Z-Diode: Spannung aus „${p.value}“ nicht erkennbar; ihre Begrenzung fehlt in der Rechnung, die Spannung dort steht zu hoch`); continue }
      if (protect && !z) { report(p, 'nicht simuliert', 'Schutzdiode mit unbekannten Kennwerten: ohne Einfluss, solange keine Überspannung anliegt; die Begrenzung fehlt in der Rechnung'); continue }
      // Anode/Kathode: Pinnamen A/K, sonst KiCad-Regel Pad 1 = Kathode, Pad 2 = Anode
      const pa = pads.find(q => /^(A|ANODE|\+)$/.test(roleOf(q))), pk = pads.find(q => /^(K|C|CATHODE|-)$/.test(roleOf(q)))
      let anode = pa, cath = pk, how = 'Pinnamen'
      if (!anode || !cath || anode === cath) { [cath, anode] = p.anodeFirst ? [byNum[1], byNum[0]] : [byNum[0], byNum[1]]; how = p.anodeFirst ? 'angenommen: Pad 1 = Anode, Pad 2 = Kathode (übliche Zählung dieses Dateiformats)' : 'angenommen: Pad 1 = Kathode, Pad 2 = Anode (KiCad-Regel)' }
      // Polung nur geraten und ein Anschluss an Masse: Eine Diode von der Schiene nach Masse wäre ein Kurzschluss, die Kathode liegt an der Schiene
      // (Freilauf- und Schutzdioden; ältere Bibliotheken zählen Pad 1 = Anode). An negativen Schienen umgekehrt.
      if (how !== 'Pinnamen' && !isLed && isGnd(anode.net) !== isGnd(cath.net)) {
        const other = isGnd(anode.net) ? cath : anode, gndPad = other === cath ? anode : cath, neg = (railVoltage(other.net) ?? 0) < 0
        cath = neg ? gndPad : other; anode = neg ? other : gndPad
        how = `angenommen: ${neg ? 'Anode' : 'Kathode'} an ${other.net || 'dem freien Anschluss'}, weil der andere Anschluss an Masse liegt (keine Pinnamen)`
      }
      const m = z ?? (isLed ? M.ledModel(`${p.value} ${p.props?.Description ?? ''} ${p.lib ?? ''}`) : M.diodeModel(text, p.seed)), est = estAll(m.par)
      if (how !== 'Pinnamen') est.Polung = how.replace(/^angenommen/, 'geschätzt')
      const what = `${m.name}${m.kind === 'led' || m.kind === 'silizium' || m.kind === 'schottky' ? `, Vf ${M.parText({ ...m.par.Vf, min: undefined, max: undefined, trust: 'datenblatt', src: '' }).replace(/ \(.*$/, '')}` : ''}`
      if (m.bidir) { // zwei gegensinnige Dioden: je eine leitet, die andere bricht durch
        const mid = inner(p.ref, 'm'), el = { ...m.el, bv: m.el.bv! - 0.7, rs: m.el.rs / 2 }
        add({ t: 'D', ref: p.ref, a: mid, k: N(cath), ...el, vt: VT_DEFAULT, meta: meta(what, est) }); add({ t: 'D', ref: p.ref, a: mid, k: N(anode), ...el, vt: VT_DEFAULT, meta: { ...meta(what), aux: true } })
        delete est.Polung
      } else add({ t: 'D', ref: p.ref, a: N(anode), k: N(cath), ...m.el, vt: VT_DEFAULT, meta: meta(what, est) })
      report(p, statusOf(est), `${what}: ${m.el.bv ? 'Kennlinie mit Durchbruch' : 'Kennlinie nach Shockley mit Bahnwiderstand'}, ohne Sperrschichtkapazität und Erwärmung`, est); continue
    }
    // ---------- MOSFET
    const { bjt: isBjt, bce, gds } = transistorKind(p, text)
    if (/^(T|TR|TRAFO)$/.test(pre) && pads.length >= 4 && p.seed?.cls !== 'mosfet' && (TRAFO.test(text) || (!bce && !gds))) {
      isolators.push({ ref: p.ref, nodes: pads.filter(q => q.net).map(N) })
      report(p, 'nicht simuliert', 'Transformator: kein Modell, die Schaltung dahinter bekommt in der Rechnung keine Spannung. Zum Rechnen die Sekundärspannung als Einspeisung (Wechselspannung) vorgeben'); continue
    }
    if ((pre === 'Q' || pre === 'T' || p.seed?.cls === 'mosfet') && !isBjt && pads.length >= 3) {
      const tp = transistorPins(p, false)
      if (!tp) { report(p, 'nicht simuliert', 'MOSFET: Gate/Drain/Source aus den Pinnamen nicht erkennbar (Pinbelegung fehlt); er sperrt in der Rechnung'); continue }
      const [g, d, s] = tp.pins, m = M.mosfetModel(text, p.seed), est = { ...estAll(m.par), ...(tp.how ? { Belegung: tp.how } : {}) }, dn = N(d), gn = N(g), sn = N(s), di = m.el.r0 > 0 ? inner(p.ref, 'd') : dn, aux = (what: string): Meta => ({ what, aux: true })
      add({ t: 'M', ref: p.ref, a: di, b: sn, g: gn, k: m.el.k, vt0: m.el.vt0, lambda: m.el.lambda, nvt: m.el.nvt, pmos: m.pmos, meta: meta(`${m.pmos ? 'P' : 'N'}-Kanal-MOSFET ${m.name}`, est) })
      if (di !== dn) add({ t: 'R', ref: p.ref, a: dn, b: di, r: m.el.r0, meta: aux('Bahnwiderstand') })
      add({ t: 'D', ref: p.ref, a: m.pmos ? dn : sn, k: m.pmos ? sn : dn, ...m.body, vt: VT_DEFAULT, meta: aux('Body-Diode') })
      for (const [c, x, y, w] of [[m.cgs, gn, sn, 'Gate-Source-Kapazität'], [m.cgd, gn, dn, 'Gate-Drain-Kapazität'], [m.cds, dn, sn, 'Drain-Source-Kapazität']] as const) if (c > 0) add({ t: 'C', ref: p.ref, a: x, b: y, c, meta: aux(w) })
      floating.push({ k: gn, ref: p.ref, then: () => warnings.push(`Gate von ${p.ref} hängt an keinem simulierten Teil (vermutlich an einem Baustein ohne Modell): ${p.ref} bleibt in der Rechnung ${m.pmos ? 'in einem zufälligen Zustand' : 'gesperrt'}. Zum Prüfen eine Einspeisung an das Netz „${g.net || 'Gate'}“ legen.`) })
      const best = Object.entries(m.par).filter(([k]) => /^Rds/.test(k)).map(([, v]) => `${de(v.typ)} ${v.unit}`)[0]
      report(p, statusOf(est), `${m.pmos ? 'P' : 'N'}-Kanal-MOSFET ${m.name}: Rds(on) ${best}, folgt der wirklichen Gate-Spannung ab ${de(m.par.Vth.typ)} V Schwelle; Body-Diode${m.cgs ? ' und Kapazitäten' : ', ohne Kapazitäten'}`, est); continue
    }
    if ((pre === 'Q' || pre === 'T' || pre === 'VT') && pads.length >= 3 && isBjt) {
      const tp = transistorPins(p, true)
      if (!tp) { report(p, 'nicht simuliert', 'Bipolartransistor: Basis/Kollektor/Emitter aus den Pinnamen nicht erkennbar (Pinbelegung fehlt); er sperrt in der Rechnung'); continue }
      const [bp, cp, ep] = tp.pins, m = M.bjtModel(text, p.seed), est = { ...estAll(m.par), ...(tp.how ? { Belegung: tp.how } : {}) }, cn = N(cp), en = N(ep), bn = N(bp), ci = inner(p.ref, 'c'), what = `${m.pnp ? 'PNP' : 'NPN'}-Transistor ${m.name}`
      if (m.darl) { // Darlington: zwei Transistoren mit den üblichen Ableitwiderständen 8 kΩ und 120 Ω
        const mid = inner(p.ref, 'm')
        add({ t: 'Q', ref: p.ref, a: ci, b: en, g: mid, ...m.el, pnp: m.pnp, meta: meta(what + ' (Darlington)', est) }); add({ t: 'Q', ref: p.ref, a: ci, b: mid, g: bn, ...m.el, pnp: m.pnp, meta: { what, aux: true } })
        add({ t: 'R', ref: p.ref, a: bn, b: mid, r: 8000, meta: { what, aux: true } }); add({ t: 'R', ref: p.ref, a: mid, b: en, r: 120, meta: { what, aux: true } })
      } else add({ t: 'Q', ref: p.ref, a: ci, b: en, g: bn, ...m.el, pnp: m.pnp, meta: meta(what, est) })
      add({ t: 'R', ref: p.ref, a: cn, b: ci, r: m.rc, meta: { what: 'Kollektorbahnwiderstand', aux: true } })
      floating.push({ k: bn, ref: p.ref, then: () => warnings.push(`Basis von ${p.ref} hängt an keinem simulierten Teil (vermutlich an einem Baustein ohne Modell): ${p.ref} bleibt in der Rechnung gesperrt.`) })
      report(p, statusOf(est), `${what}: Stromverstärkung ${de(m.par.hFE.typ)} mit Abfall bei großem Strom, ohne Kapazitäten und Schaltzeiten`, est); continue
    }
    // ---------- Regler
    if (CHARGER.test(text)) { report(p, 'nicht simuliert', 'Ladebaustein: regelt Ladestrom und Ladeschluss, dafür gibt es kein Modell; Akku- und Ladestrom fehlen in der Rechnung'); continue }
    const row = M.regRow(text)
    if (regulatorSeed(p) || (row && (pre === 'U' || pre === 'IC' || pre === 'VR' || pre === 'PS')) || (pre === 'U' && /regulator|regler|LDO|78\d\d|1117|AP2112|ME6211|MT3608|converter/i.test(text) && !/^(IC|MCU|MODULE)$/i.test(p.seed?.cls ?? ''))) { regulator(p, text, row); continue }
    // ---------- Netzteil-Baugruppen
    if (p.seed?.cls === 'psu') {
      const outs = [...new Set(pads.filter(q => q.net && !isGnd(q.net) && railVoltage(q.net) !== undefined && (railVoltage(q.net) ?? 0) > 0).map(q => q.net))]
      if (!outs.length) { report(p, 'nicht simuliert', 'Netzteil: Ausgangsspannung nicht erkennbar (Netz nach der Spannung benennen)'); continue }
      const est = { rs: 'geschätzt: Innenwiderstand 50 mΩ' }
      for (const n of outs) { add({ t: 'V', ref: p.ref, a: node(n, p.ref, ''), b: gndOf(p), wave: dcWave(railVoltage(n)!), rs: 0.05, meta: meta(`Netzteil ${n}`, est) }); driven.set(n, p.ref) }
      isolators.push({ ref: p.ref, nodes: pads.filter(q => q.net).map(N) })
      report(p, 'angenommen', `Netzteil als Spannungsquelle an ${outs.join(', ')} (Netzseite wird nicht simuliert)`, est); continue
    }
    // ---------- Schalter, Taster
    const swt = switchOf(p)
    if (swt?.type === 'umschalter') {
      const second = !!closed[p.ref], est = { ron: 'geschätzt: 50 mΩ', ...(swt.how ? { Belegung: swt.how } : {}) }
      for (const [q, on] of [[swt.a, !second], [swt.b, second]] as const) if (q.net) add({ t: 'SW', ref: p.ref, a: N(swt.com), b: N(q), cp: 0, cn: 0, ron: 0.05, roff: 1e9, vth: 0, mode: on ? 'closed' : 'open', f: 0, duty: 0, delay: 0, pmos: false, meta: meta(`Umschalter, Anschluss ${swt.com.num}–${q.num} ${on ? 'verbunden' : 'offen'}`, est) })
      const to = second ? swt.b : swt.a
      report(p, 'angenommen', `Umschalter in Stellung ${second ? 2 : 1}: ${swt.com.net || `Anschluss ${swt.com.num}`} liegt an ${to.net || `Anschluss ${to.num} (ohne Netz)`} (Einstellung, 50 mΩ geschätzt)`, est); continue
    }
    if (swt) { contact(p, swt.a, swt.b, !!closed[p.ref], `Schalter/Taster ${closed[p.ref] ? 'geschlossen' : 'offen'} (Einstellung, 50 mΩ geschätzt)`); continue }
    if (isSwitchPart(p)) { report(p, 'nicht simuliert', 'Schalter mit mehreren Kontakten: Welche Anschlüsse zusammengehören, steht nicht in den Platinendaten; alle Kontakte gelten als offen'); continue }
    // ---------- Operationsverstärker, Komparator, Optokoppler, Relais, Batterie
    const op = pads.length >= 5 ? M.opModel(text) : undefined
    if (op && (pads.length === 8 || pads.length === 14)) {
      const at = (n: string) => pads.find(q => q.num === n), vp = at(op.pins.vp), vn = at(op.pins.vn), est = estAll(op.par), what = `${op.comp ? 'Komparator' : 'Operationsverstärker'} ${op.name}`
      if (!vp?.net || !vn?.net) { report(p, 'nicht simuliert', `${what}: Versorgung nicht angeschlossen oder Belegung nicht genormt; Ausgänge fehlen in der Rechnung`); continue }
      let n = 0
      for (const [out, inv, non] of op.pins.ch) {
        const o1 = at(out), i1 = at(inv), i2 = at(non)
        if (!o1?.net || !i1?.net || !i2?.net) continue
        add({ t: 'OP', ref: p.ref, a: N(o1), b: N(vn), cp: N(i2), cn: N(i1), vcc: N(vp), ...op.el, meta: { ...meta(what, est), ...(n++ ? { aux: true } : {}) } })
      }
      add({ t: 'G', ref: p.ref, a: N(vp), b: N(vn), cp: N(vp), cn: N(vn), gm: op.iq * op.pins.ch.length, lim: op.iq * op.pins.ch.length, meta: { what: 'Ruhestrom', aux: true } })
      est.Belegung = 'geschätzt: genormte Belegung des Gehäuses (Versorgung an Pin ' + op.pins.vp + '/' + op.pins.vn + ')'
      report(p, 'angenommen', `${what}: ${n} von ${op.pins.ch.length} Kanälen gerechnet (${op.comp ? 'Antwortzeit, Ausgang zieht nur nach Masse' : 'Bandbreite, Anstiegsgeschwindigkeit, Aussteuergrenzen, Strombegrenzung'}); ohne Offset und Eingangsströme${op.note ? `; ${op.note}` : ''}`, est); continue
    }
    const opto = M.optoModel(text)
    if (opto && (pads.length === 4 || pads.length === 6)) {
      const at = (n: string) => pads.find(q => q.num === n), an = at('1'), ka = at('2'), em = at(pads.length === 4 ? '3' : '4'), co = at(pads.length === 4 ? '4' : '5')
      if (!an || !ka || !em || !co) { report(p, 'nicht simuliert', 'Optokoppler: Anschlüsse nicht nach der genormten Belegung nummeriert; der Ausgang fehlt in der Rechnung'); continue }
      const est = estAll(opto.par), li = inner(p.ref, 'a')
      est.Belegung = 'geschätzt: genormte Belegung (1 Anode, 2 Kathode, ' + em.num + ' Emitter, ' + co.num + ' Kollektor)'
      add({ t: 'OC', ref: p.ref, a: N(co), b: N(em), cp: li, cn: N(ka), is: opto.led.is, n: opto.led.n, vt: VT_DEFAULT, ctr: opto.ctr, vs: opto.vs, meta: meta(`Optokoppler ${opto.name}`, est) })
      add({ t: 'R', ref: p.ref, a: N(an), b: li, r: Math.max(opto.led.rs, 0.5), meta: { what: 'LED-Bahnwiderstand', aux: true } })
      isolators.push({ ref: p.ref, nodes: [an, ka, em, co].map(N) })
      report(p, 'angenommen', `Optokoppler ${opto.name}: Übertragungsverhältnis ${de(opto.ctr * 100)} % (konstant), ohne Schaltzeiten`, est); continue
    }
    if (/^(K|RL|RLY|REL)$/.test(pre) && M.relayModel(p.value) && pads.length >= 4 || /RELAIS|RELAY|\bSRD-|\bHFD\d|\bG5[A-Z]/i.test(text)) {
      const m = M.relayModel(`${p.value} ${p.props?.LibRef ?? ''} ${p.lib ?? ''}`), at = (re: RegExp) => pads.filter(q => re.test(q.num.toUpperCase()) || re.test(roleOf(q)))
      const coil = [...at(/^(A1|COIL\+?1?|COIL\+)$/), ...at(/^(A2|COIL-?2|COIL-)$/)], com = at(/^(11|21|COM\d?|C\d?|CO)$/), no = at(/^(14|24|NO\d?)$/), nc = at(/^(12|22|NC\d?)$/)
      isolators.push({ ref: p.ref, nodes: pads.filter(q => q.net).map(N) })
      if (!m || coil.length !== 2 || !com.length) { report(p, 'nicht simuliert', `Relais: ${!m ? 'Spulenspannung nicht erkennbar' : 'Spule und Kontakte aus den Pinnamen nicht erkennbar'}; Spulenstrom und Kontakte fehlen in der Rechnung`); continue }
      const est = estAll(m.par), x = inner(p.ref, 's'), kb = N(coil[1])
      add({ t: 'R', ref: p.ref, a: x, b: kb, r: m.r, meta: meta(m.name, est) }); add({ t: 'L', ref: p.ref, a: N(coil[0]), b: x, l: m.l, rs: 0, meta: { what: 'Spule', aux: true } })
      com.forEach((c, i) => {
        // Anzug und Abfall über den Spulenstrom (Spannung am Spulenwiderstand); Polung ist egal, darum zwei gegensinnige Schalter
        for (const [t2, closedAt] of [[no[i], true], [nc[i], false]] as const) if (t2?.net && c.net) for (const inv of [false, true]) {
          if (!closedAt && inv) continue
          add({ t: 'SW', ref: p.ref, a: N(c), b: N(t2), cp: inv ? kb : x, cn: inv ? x : kb, ron: closedAt ? 0.1 : 1e9, roff: closedAt ? 1e9 : 0.1, vth: m.ion * m.r, hyst: (m.ion - m.ioff) * m.r, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos: false, meta: { what: 'Relaiskontakt', aux: true } })
        }
      })
      report(p, 'angenommen', `${m.name}: Spule ${de(m.r)} Ω, zieht bei ${de(m.ion * 1000)} mA an und fällt bei ${de(m.ioff * 1000)} mA ab; ohne mechanische Verzögerung und Prellen`, est); continue
    }
    const bat = /^(BT|BAT|B)$/.test(pre) || /battery|batterie|akku/i.test(p.lib ?? '') ? M.batteryModel(text) : undefined
    if (bat) {
      const plus = pads.find(q => /^(\+|1\+|P|POS|BAT\+|B\+)$/.test(roleOf(q))) ?? byNum.find(q => q.net && !isGnd(q.net)), minus = pads.find(q => q !== plus && /^(-|N|NEG|BAT-|B-)$/.test(roleOf(q))) ?? byNum.find(q => q !== plus && isGnd(q.net))
      if (plus?.net && minus?.net && !driven.has(plus.net)) {
        const est = estAll(bat.par)
        add({ t: 'V', ref: p.ref, a: N(plus), b: N(minus), wave: dcWave(bat.v), rs: bat.ri, meta: meta(`Batterie ${bat.name}`, est) }); driven.set(plus.net, p.ref)
        report(p, 'angenommen', `Batterie ${bat.name}: ${de(bat.v)} V hinter ${de(bat.ri * 1000)} mΩ, Entladung wird nicht gerechnet`, est); continue
      }
    }
    // ---------- ohne Wirkung / ohne Modell
    if (pre === 'NT' || /net[-_ ]?tie/i.test(p.lib ?? '')) { // Netzverbinder: zwei Netze, ein Stück Kupfer
      const list = byNum.filter(q => q.net), first = list[0]
      const rest = [...new Set(list.map(q => q.net))].filter(n => first && n !== first.net && !(isGnd(n) && isGnd(first.net)))
      for (const n of rest) add({ t: 'R', ref: p.ref, a: node(first.net, p.ref, ''), b: node(n, p.ref, ''), r: 1e-3, meta: meta(`Verbindung ${first.net} – ${n}`, { R: 'Kupferbrücke als 1 mΩ gerechnet' }) })
      report(p, rest.length ? 'angenommen' : 'ohne Wirkung', rest.length ? `Netzverbinder ${first.net} – ${rest.join(', ')} als 1 mΩ` : 'Netzverbinder zwischen Massenetzen'); continue
    }
    if (p.kind === 'crystalSMD' || p.kind === 'crystalTHT' || /^(Y|XTAL|QZ)$/.test(pre)) { report(p, 'ohne Wirkung', 'Quarz oder Oszillator: Der Takt wird nicht nachgebildet, für Gleichspannungen und Ströme ohne Einfluss'); continue }
    if (p.kind === 'mech' || !/^(U|IC)$/.test(pre) && pads.every(q => !q.net)) { report(p, 'ohne Wirkung', 'an kein Netz angeschlossen, elektrisch ohne Wirkung'); continue }
    if (/^(TP|H|MH|FID|LOGO|G|MK)$/.test(pre)) { report(p, 'ohne Wirkung', 'Prüfpunkt, Bohrung oder Marke – elektrisch ohne Wirkung'); continue }
    if (/^(J|P|X|CN|USB|CON|BT|JP|SJ)$/.test(pre)) { report(p, 'nicht simuliert', 'Anschluss/Stecker: Einspeisung und Last unter „Versorgung“ vorgeben'); continue }
    const load = supplyLoad(p, text)
    if (load) { report(p, 'angenommen', load.model, load.est); continue }
    if (/^(U|IC)$/.test(pre) || pads.length > 3) { report(p, 'nicht simuliert', `Baustein ohne Modell (${p.value}): seine Funktion und sein Strom fehlen in der Simulation; die Versorgung wirkt dadurch zu gut`); continue }
    report(p, 'nicht simuliert', `kein Modell für ${p.value || p.ref}: das Bauteil fehlt in der Rechnung (wie nicht bestückt)`)
  }

  // ---------- Einspeisungen
  const sources: Translation['sources'] = []
  const srcs: SimSource[] = o.sources ?? []
  /** Bezugsknoten für Einspeisung oder Last an einem Netz: vorgegeben, sonst die Masse am selben Stecker, sonst die Hauptmasse */
  const refOf = (net: string, to?: string): number => {
    if (to) return nodeOf.get(to) ?? 0
    const c = parts.find(p => !p.dnp && /^(J|P|X|CN|USB|CON|BT)$/.test(prefixOf(p.ref)) && p.pads.some(q => q.net === net) && p.pads.some(q => isGnd(q.net) && !isEarthName(q.net)))
    return c ? gndOf(c) : 0
  }
  const addSource = (s: SimSource, how: string, assumed: boolean) => {
    const idx = nodeOf.get(s.net)
    if (idx === undefined && !isGnd(s.net)) { warnings.push(`Einspeisung an Netz „${s.net}“: Netz kommt in keinem simulierten Bauteil vor.`); return }
    if (idx === undefined || (isGnd(s.net) && !s.to)) { warnings.push(`Einspeisung an Netz „${s.net}“: Das ist Masse (Bezugspotential, 0 V); Einspeisung ignoriert.`); return }
    if (driven.has(s.net)) { warnings.push(`Netz „${s.net}“ wird schon von ${driven.get(s.net)} gespeist; Einspeisung ignoriert.`); return }
    add({ t: 'V', ref: 'Quelle ' + s.net, a: node(s.net, '', ''), b: refOf(s.net, s.to), wave: s.wave ?? dcWave(s.v), rs: s.rs ?? 0.05, meta: { what: `Einspeisung ${s.net}`, est: s.rs === undefined ? { rs: 'geschätzt: Innenwiderstand 50 mΩ' } : undefined } })
    driven.set(s.net, 'Quelle')
    sources.push({ net: s.net, v: s.wave?.kind === 'dc' || !s.wave ? s.v : NaN, how, assumed })
  }
  for (const s of srcs) addSource(s, 'vorgegeben', false)
  if (o.auto ?? !srcs.length) {
    const connNets = new Set<string>()
    for (const p of parts) if (!p.dnp && /^(J|P|X|CN|USB|CON|BT)$/.test(prefixOf(p.ref))) for (const q of p.pads) if (q.net) connNets.add(q.net)
    const cand = nodes.slice(1).filter(n => connNets.has(n) && !driven.has(n)), live = (n: string) => driven.has(n) || cand.includes(n) && ((o.hints?.[n]?.v ?? 0) > 0 || (railVoltage(n) ?? 0) > 0)
    /** hinter einer Diode an einer anderen Versorgung: wird von dort gespeist, eine zweite Quelle an dieser Stelle überdeckte Diode und Abfall */
    const behind = (net: string) => { const k = nodeOf.get(net)!; return elems.some(e => e.t === 'D' && e.k === k && e.a > 0 && !e.bv && !e.meta?.aux && !e.meta?.inside && nodes[e.a] !== net && live(nodes[e.a])) }
    for (const net of cand) {
      if (driven.has(net)) continue
      const hint = o.hints?.[net]
      if (!hint && behind(net)) continue
      if (hint && hint.v > 0) addSource({ net, v: hint.v }, `angenommen: ${hint.how}`, true)
      else {
        const v = railVoltage(net), usb = v === undefined && /(^|[/_])V_?BUS\d?$/i.test(net) // USB-Versorgung ohne Spannung im Namen
        if (v || usb) addSource({ net, v: v || 5 }, usb ? `angenommen: USB-Versorgung 5 V (Netz „${net}“ am Stecker)` : `angenommen: Netzname „${net}“ am Stecker`, true)
      }
    }
  }
  // Netzspannung: Außenleiter und Neutralleiter am Stecker speisen den Gleichrichter
  if (o.auto !== false) {
    // ein einzelnes „L“ oder „N“ kann alles heißen; beide am selben Stecker sind Außen- und Neutralleiter
    const at = (p: SimPart, r: RegExp) => p.pads.find(q => nodeOf.has(q.net) && r.test(mainsName(q.net)?.role ?? ''))?.net
    const j = parts.find(p => !p.dnp && /^(J|P|X|CN|CON|K|KL)$/.test(prefixOf(p.ref)) && at(p, /^L1?$/) && at(p, /^N$/)), ln = j && at(j, /^L1?$/), nn = j && at(j, /^N$/)
    if (ln && nn && !driven.has(ln)) addSource({ net: ln, to: nn, v: 230, rs: 0.5, wave: { kind: 'sin', vo: 0, va: 230 * Math.SQRT2, f: 50, td: 0 } }, 'angenommen: Netzspannung 230 V, 50 Hz am Stecker', true)
  }
  // ---------- Lasten
  for (const l of o.loads ?? []) {
    const idx = nodeOf.get(l.net)
    if (idx === undefined) { warnings.push(`Last an Netz „${l.net}“: Netz kommt in keinem simulierten Bauteil vor.`); continue }
    const r = l.r, to = refOf(l.net, l.to)
    if (r === undefined && l.i !== undefined && l.i > 0) {
      const reg = elems.find(e => e.t === 'REG' && e.out === idx) as Extract<SimElem, { t: 'REG' }> | undefined
      const sv = sources.find(s => s.net === l.net)?.v
      const vn = (reg && !reg.vref && reg.gnd === to ? reg.vset : undefined) ?? (sv && Number.isFinite(sv) ? Math.abs(sv) : undefined) ?? (railVoltage(l.net) || undefined) ?? reg?.vset
      // echte Konstantstromlast; unter der halben Nennspannung nimmt der Strom ab (kein Verbraucher zieht bei 0 V Strom)
      add({ t: 'G', ref: 'Last ' + l.net, a: idx, b: to, cp: idx, cn: to, gm: 6 * l.i / (vn ? Math.abs(vn) : 1), lim: l.i, meta: { what: `Last ${de(l.i)} A (konstant)` } })
      continue
    }
    if (!(r !== undefined && r > 0)) { warnings.push(`Last an „${l.net}“ ohne Wert.`); continue }
    add({ t: 'R', ref: 'Last ' + l.net, a: idx, b: to, r, meta: { what: `Last ${de(r)} Ω` } })
  }
  // ---------- Anschlüsse, die nur an nicht simulierten Teilen hängen
  const ends = (e: SimElem): number[] => e.t === 'D' ? [e.a, e.k] : e.t === 'REG' ? [e.in, e.out] : e.t === 'M' || e.t === 'Q' ? [e.a, e.b, ...(e.t === 'Q' ? [e.g] : [])] : [e.a, e.b]
  for (const f of floating) if (f.k !== 0 && !elems.some(e => e.t !== 'C' && e.ref !== f.ref && ends(e).includes(f.k))) f.then()
  // ---------- weitere Massenetze: über Bauteile verbunden, galvanisch getrennt oder ohne Verbindung im Schaltplan
  const up = nodes.map((_, i) => i), root = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }, join = (a: number, b: number) => { up[root(a)] = root(b) }
  // fest verbunden = über wenige Ohm (Netzverbinder, Brücke, Ferrit, Messwiderstand, Spule); ein gemeinsamer Verbraucher verbindet zwei Massen nicht
  const near = nodes.map((_, i) => i), nroot = (i: number): number => { while (near[i] !== i) i = near[i] = near[near[i]]; return i }
  for (const e of elems) {
    if ((e.t === 'R' && e.r <= 10) || e.t === 'L' || (e.t === 'SW' && e.mode === 'closed')) near[nroot(e.a)] = nroot(e.b)
    if (e.t === 'C' || (e.t === 'SW' && e.mode === 'open')) continue
    if (e.t === 'OC') { join(e.cp, e.cn); join(e.a, e.b); continue }
    const list = e.t === 'REG' ? [e.in, e.out, e.gnd] : e.t === 'OP' ? [e.a, e.b, e.vcc] : ends(e)
    for (const k of list) join(k, list[0])
  }
  const tied: string[] = []
  for (const net of gndCount.keys()) {
    const k = nodeOf.get(net)
    // schon fest verbunden, oder eine künstliche Masse aus Verstärker, Regler oder Quelle
    if (net === mainGnd || k === undefined || nroot(k) === nroot(0) || elems.some(e => ((e.t === 'OP' || e.t === 'V') && e.a === k) || (e.t === 'REG' && e.out === k))) continue
    const iso = root(k) === root(0) ? undefined : isolators.find(i => i.nodes.some(n => root(n) === root(k)) && i.nodes.some(n => root(n) !== root(k)))
    if (isEarthName(net)) { warnings.push(`Der Schutzleiter ${net} hat keine leitende Verbindung zu ${mainGnd} und bleibt in der Rechnung getrennt.`); continue }
    if (iso) { warnings.push(`${net} ist über ${iso.ref} galvanisch von ${mainGnd} getrennt und wird getrennt gerechnet; Spannungen dort gelten nur gegen ${net}.`); continue }
    add({ t: 'R', ref: `Masse ${net}`, a: k, b: 0, r: 1e-3, meta: { what: `Verbindung ${net} – ${mainGnd}`, aux: true } }); join(k, 0); near[nroot(k)] = nroot(0); tied.push(net)
  }
  if (tied.length) warnings.push(`Zwischen ${mainGnd} und ${tied.join(', ')} ist keine Verbindung im Schaltplan zu finden; als verbunden angenommen (1 mΩ).`)
  // ---------- Hinweise
  for (const r of reports) if (r.status === 'nicht simuliert' && /^(U|IC)/i.test(r.ref)) warnings.push(`${r.ref} (${r.value}) ist nicht simuliert – sein Strom fehlt, sofern er nicht über eine Last vorgegeben wird.`)
  // Jedes andere Teil an zwei Netzen, das in der Rechnung fehlt, verfälscht Ströme und Spannungen um sich herum
  const gone = reports.filter(r => r.status === 'nicht simuliert' && !/^(U|IC|J|P|X|CN|USB|CON|BT)$/.test(prefixOf(r.ref)) && new Set(parts.find(p => p.ref === r.ref)?.pads.map(q => q.net).filter(Boolean)).size > 1).map(r => `${r.ref}${r.value ? ` (${r.value})` : ''}`)
  if (gone.length) warnings.push(`${gone.slice(0, 8).join(', ')}${gone.length > 8 ? ` und ${gone.length - 8} weitere` : ''}: ohne Modell, ${gone.length === 1 ? 'das Teil fehlt' : 'die Teile fehlen'} in der Rechnung. Ströme und Spannungen an diesen Netzen können falsch sein.`)
  const eaters = reports.filter(r => /^nur als Stromverbraucher/.test(r.model))
  if (eaters.length) warnings.push(`${eaters.map(r => r.ref).join(', ')}: nur als Stromverbraucher mit typischer Aufnahme gerechnet, ihre Funktion fehlt. Genauer wird es mit einer Last je Versorgungsnetz.`)
  if (priv) warnings.push(`${priv} Anschluss${priv === 1 ? '' : 'e'} ohne Netz bleiben offen (schwebend).`)
  // über leitende Bauteile (nicht über Masse) mit einer Quelle verbunden: Diese Netze liegen nicht auf 0 V
  const fed = new Set(elems.flatMap(e => e.t === 'V' || e.t === 'I' ? [e.a, e.b] : e.t === 'REG' ? [e.out] : []).filter(k => k > 0))
  for (let grown = true; grown;) {
    grown = false
    for (const e of elems) {
      if (e.t === 'C' || e.t === 'G' || e.t === 'V' || e.t === 'I' || (e.t === 'SW' && e.mode === 'open')) continue
      const [x, y] = ends(e)
      if (x > 0 && y > 0 && fed.has(x) !== fed.has(y)) { fed.add(x); fed.add(y); grown = true }
    }
  }
  for (const n of nodes.slice(1)) {
    if (n.startsWith('~') || isGnd(n) || fed.has(nodeOf.get(n)!)) continue
    const rv = railVoltage(n)
    if (rv && !driven.has(n) && !(o.loads ?? []).some(l => l.net === n)) { /* Netz mit Namensspannung ohne Quelle */ if (!elems.some(e => e.t === 'REG' && (e.out === nodeOf.get(n)))) warnings.push(`Netz ${n} (nach dem Namen ${de(rv)} V) hat keine Quelle in der Simulation – es liegt auf 0 V, solange keine Einspeisung vorgegeben ist.`) }
  }
  // Ohne Einspeisung ist alles 0 V – das darf nicht wie ein Ergebnis aussehen
  if (elems.length && !elems.some(e => (e.t === 'V' || e.t === 'I') && !(e.wave.kind === 'dc' && e.wave.v === 0))) warnings.unshift('Keine Einspeisung: Kein Netz am Stecker trägt eine Spannung im Namen, und es ist keine vorgegeben. Alle Werte wären 0 – bitte unter „Versorgung“ mindestens eine Einspeisung angeben.')
  const open: Record<string, string[]> = {}
  for (const r of reports) if ((r.status === 'nicht simuliert' || /^nur als Stromverbraucher|^Funktion nicht simuliert/.test(r.model)) && !/^(J|P|X|CN|USB|CON|JP|SJ)$/.test(prefixOf(r.ref))) for (const q of parts.find(p => p.ref === r.ref)?.pads ?? []) if (q.net && !isGnd(q.net)) { const l = open[q.net] ??= []; if (!l.includes(r.ref)) l.push(r.ref) }
  // Gate, Basis oder Freigabe hängt über Widerstände an einem Baustein ohne Modell: Der Ruhezustand ist kein Ergebnis
  const hold = new Set(elems.flatMap(e => e.t === 'V' ? [e.a, e.b] : e.t === 'REG' ? [e.out] : [])), told = new Set<string>()
  for (const e of elems) {
    const c0 = (e.t === 'M' || e.t === 'Q') && !e.meta?.aux ? e.g : e.t === 'REG' && e.en !== undefined ? e.en : -1
    if (c0 <= 0 || told.has(e.ref)) continue
    const way = [c0], hit: string[] = []
    for (let i = 0; i < way.length && i < 12; i++) {
      if (hold.has(way[i])) continue
      if (open[nodes[way[i]]] && nominal(nodes[way[i]]) === undefined && !/V_?BUS/i.test(nodes[way[i]])) hit.push(nodes[way[i]])
      for (const x of elems) if (x.t === 'R' && (x.a === way[i] || x.b === way[i])) { const k = x.a === way[i] ? x.b : x.a; if (k > 0 && !way.includes(k)) way.push(k) }
    }
    if (hit.length) { told.add(e.ref); warnings.push(`${e.ref} wird von ${open[hit[0]].join(', ')} (ohne Modell) über das Netz „${hit[0]}“ gesteuert. In der Rechnung treibt dieser Baustein nichts: ${e.ref} steht so, wie es die übrigen Teile an diesem Netz vorgeben, meist im Ruhezustand. Ströme und Spannungen dahinter gelten nur dafür. Für den anderen Zustand eine Einspeisung an „${hit[0]}“ vorgeben (z. B. 3,3 V).`) }
  }
  const at = new Map(parts.map((p, i) => [p, i])), byRef = new Map(parts.map(p => [p.ref, at.get(p)!]))
  reports.sort((x, y) => (byRef.get(x.ref) ?? 0) - (byRef.get(y.ref) ?? 0))
  return { netlist: { nodes, elems }, parts: reports, sources, warnings: [...new Set(warnings)], open }
}
