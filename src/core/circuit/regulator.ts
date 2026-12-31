// Ein- und Ausgang eines Spannungsreglers aus der Beschaltung finden: Linearregler, Abwärtswandler (Buck) und Aufwärtswandler (Boost).
// Reihenfolge der Belege: Anschlussnamen (Pad, Schaltplan, Platinendatei, Datenblatt-Belegung) → Drossel am Schaltknoten → bekannte Netzspannungen.
// Reicht das nicht, gibt es keinen Regler in der Rechnung, sondern den Grund: vertauschte Seiten wären schlimmer als eine Lücke.
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import { pinoutFor, seedOrigin, type PartData } from '../parts/db'
import { negativeRail, netLeaf } from '../netNames'
import { autoNet, railOf } from './connectors'
import { partValue } from './values'
import { statedVolts } from '../parts/resolve'
import { ADJ_PIN, adjVout, boardDivider, FB_PIN, fbVout } from './feedback'
import { regPins, regRow } from '../sim/models'
import { vrefFor } from './vref'

export interface RegNets {
  topo: 'linear' | 'buck' | 'boost'
  /** Auf-/Abwärtswandler (TPS6303x, topo = boost): hält den Ausgang bei höherem und tieferem Eingang; die Drossel liegt zwischen zwei Schaltknoten */
  bb?: boolean
  /** Netznummern */
  inp: number; out: number
  vset: number; vsetFrom: string
  /** Spannung am Fuß des Rückführteilers, wenn er nicht an Masse liegt */
  foot?: number
  /** woran Ein- und Ausgang erkannt sind */
  how: string
  /** Drossel des Wandlers */
  coil?: string
  /** Widerspruch zwischen Netznamen und Reglerart */
  warn?: string
}

const IN = /^[PA]?V?IN(\d|PUT)?\+?$|^VI$/, IN2 = /^[PA]?V(CC|DD|SUP|SUPPLY)$/, OUT = /^V?O(UT)?(\d|PUT)?$|^VOUT\d?[+]?$/, SW = /^(SW|LX|PH|PHASE|VSW|SWITCH|L)\d?$/

/**
 * Anschlussfolge nach Datenblatt (Pin 1, 2, 3 …) für Regler der Teileliste. Gilt nur, wenn die GND-Anschlüsse der Tabelle auf der
 * Platine auch auf Masse liegen – so fällt eine andere Bauform mit anderer Belegung auf.
 */
const PINS: Record<string, [src: string, pins: string]> = {
  AMS1117: ['Datenblatt LM1117, Pin Functions (SOT-223, TO-220, TO-252, TO-263 gleich)', 'GND OUT IN'],
  LM2596: ['Datenblatt LM2596, Pin Functions', 'IN SW GND FB EN'], LM2576: ['Datenblatt LM2576, Connection Diagrams', 'IN SW GND FB EN'],
  XL4015: ['Datenblatt XL4015, Pin Configurations', 'GND FB SW VC IN'], XL1509: ['Datenblatt XL1509, Pin Configurations', 'IN SW FB EN GND GND GND GND'],
  MP1584: ['Datenblatt MP1584, Pin Functions', 'SW EN COMP FB GND FREQ IN BST'], MP2307: ['Datenblatt MP2307, Pin Functions', 'BST IN SW GND FB COMP EN SS'],
  TPS54331: ['Datenblatt TPS54331, Pin Functions', 'BST IN EN SS FB COMP GND SW'], TPS5430: ['Datenblatt TPS5430, Pin Functions', 'BST NC NC FB EN GND IN SW'],
  LMR33630: ['Datenblatt LMR33630, Pin Functions (HSOIC)', 'GND IN EN PG FB REG BST SW'], AP63203: ['Datenblatt AP63203, Pin Descriptions', 'FB EN IN GND SW BST'],
  SY8089: ['Datenblatt SY8089, Pin Description', 'EN GND SW IN FB'], MT3608: ['Datenblatt MT3608, Pin Description', 'SW GND FB EN IN NC'],
  'K78xx-1000R3': ['Datenblatt K78xx-1000R3, Pin-Out', 'IN GND OUT'], 'K78xx-500R3': ['Datenblatt K78xx-500R3, Pin-Out', 'IN GND OUT'], 'R-78E': ['Datenblatt R-78E, Pin Connections', 'IN GND OUT']
}

/** Bezeichnung eines Anschlusses: Pad-Name, Pinname im Schaltplan, Pinname der Platinendatei oder Datenblatt-Belegung, in Großbuchstaben */
function pinNames(board: Board, f: Footprint, d: Partial<PartData>, isGnd: (n: number) => boolean): Map<string, string> {
  const m = new Map<string, string>(), norm = (s: string) => s.toUpperCase().replace(/~\{|\}|[\s_]/g, '').replace(/\(.*\)$|\/.*$/, '')
  // MT3608L hat trotz gleichen Namens eine andere Belegung (Pin 5/6), darum ohne Tabelle
  const mpn = /MT3608L/i.test(f.value) ? '' : d.mpn ?? '', std = regPins(f.value, [...new Set(f.pads.filter(p => isPin(p) && p.num).map(p => p.num))])
  const tab = pinoutFor(d as PartData, f.lib)?.pins ?? PINS[mpn]?.[1].split(' ') ?? (std ? Object.keys(std).sort((a, b) => +a - +b).map(n => std[n]) : [])
  // nur mit durchnummerierten Pads und Masse an der richtigen Stelle; ADJ/GND liegt bei einstellbaren Reglern am Teiler
  const at = (n: number) => f.pads.filter(p => p.num === String(n) && p.net > 0)
  const adj = /ADJ/i.test(f.value) || !/\d/.test(f.value.replace(mpn, ''))
  if (tab.length && tab.every((n, i) => !at(i + 1).length || (n === 'GND' ? adj && i === 0 || at(i + 1).some(p => isGnd(p.net)) : !at(i + 1).some(p => isGnd(p.net)) || !/^(IN|OUT|SW)$/.test(n)))) tab.forEach((n, i) => m.set(String(i + 1), n))
  for (const p of f.pads) if (p.pin && /[A-Z]/i.test(p.pin)) m.set(p.num, norm(p.pin))
  const s = board.schematic
  if (s) for (const y of s.symbols) if (y.ref === f.ref) for (const p of s.defs[y.def]?.pins ?? []) if (p.unit === 0 || p.unit === y.unit) if (/[A-Z]/i.test(p.name)) m.set(p.num, norm(p.name))
  for (const p of f.pads) if (/^[A-Z]{2,}/i.test(p.num)) m.set(p.num, norm(p.num))
  return m
}

/** Ausgangsspannung aus der Typenbezeichnung: 7805, K7805, 1117-3.3, „-5.0", „33" bei HT7333/XC6206P332. */
export function fixedVout(value: string): number | undefined {
  const s = value.toUpperCase().replace(/\s+/g, '')
  if (/AP63203|TPS630[0-3]1/.test(s)) return 3.3; if (/AP63205|TPS63002/.test(s)) return 5
  let m = /^(\d{1,2})[.V,](\d{1,2})V?$/.exec(s); if (m) return parseFloat(`${m[1]}.${m[2]}`)
  m = /(?:^|[^0-9])(?:K)?7[89][LMS]?(05|06|08|09|10|12|15|18|24)(?!\d)/.exec(s); if (m) return (/79[LMS]?\d\d/.test(m[0]) ? -1 : 1) * +m[1]
  m = /(?:R-?|^)78E?(\d{1,2}(?:\.\d)?)-/.exec(s); if (m) return +m[1]
  m = /1117[A-Z]{0,3}[-_ ]?(\d)[.,V](\d)/.exec(s) ?? /-(\d{1,2})[.,V](\d{1,2})(?![\d.A])/.exec(s); if (m) return parseFloat(`${m[1]}.${m[2]}`)
  m = /(?:1117[A-Z]?-?|HT7[35]|XC6206P|ME6211C|AP2112K-|LP2985-?|MCP170[023]T?-?)(\d)(\d)(?=\D|\d{1,2}[A-Z]|$)/.exec(s); if (m) return parseFloat(`${m[1]}.${m[2]}`)
  m = /(?:1117|2596S?|2576[A-Z]*|2940[A-Z]*|2937[A-Z]*|1085|1086)[A-Z]*-(5|12|15|3|9)(?:\.0)?(?![\d.])/.exec(s); if (m) return +m[1]
  return undefined
}

export function regulatorOf(board: Board, f: Footprint, d: Partial<PartData>, isGnd: (n: number) => boolean): RegNets | { why: string } {
  const desc = d.desc ?? ''
  if (/lader|charger/i.test(desc)) return { why: 'Ladebaustein: seine Ausgangsspannung folgt dem Akku – nicht simuliert.' }
  if (/negativ/i.test(desc) || (d.vout ?? 0) < 0) return { why: 'Regler für negative Spannungen werden nicht simuliert.' }
  const pads = f.pads.filter(p => isPin(p) && p.net > 0)
  if (new Set(pads.map(p => p.net)).size < 2) return { why: 'Der Regler ist auf der Platine nicht angeschlossen.' }
  const stated = statedVolts(board), rv = (n: number) => stated(n) ?? railOf(board.nets[n]), minus = (n: number) => negativeRail(board.nets[n] ?? '', x => board.nets.some(y => netLeaf(y ?? '') === x)), vTxt = (v: number) => `${String(+v.toPrecision(4)).replace('.', ',')} V`
  if (!pads.some(p => isGnd(p.net)) && !/317|1117|1085|1086|ADJ/i.test(`${d.mpn} ${f.value}`)) return { why: 'Der Masseanschluss des Reglers liegt auf keinem Massenetz – nicht simuliert.' }
  const nets = [...new Set(pads.map(p => p.net))].filter(n => !isGnd(n))
  const names = pinNames(board, f, d, isGnd), byName = (re: RegExp) => [...new Set(pads.filter(p => re.test(names.get(p.num) ?? '') && !isGnd(p.net)).map(p => p.net))]
  const one = (l: number[]) => l.length === 1 ? l[0] : undefined
  const row = regRow(f.value), bb = d.cls !== 'ldo' && (/auf-?\s?\/\s?abw|buck-?boost/i.test(desc) || !!row?.bb)
  const topo: RegNets['topo'] = d.cls === 'ldo' ? 'linear' : bb ? 'boost' : /aufw(ä|ae)rts|boost|step-?up/i.test(desc) ? 'boost' : 'buck'

  // Drosseln (keine Ferrite) an einem Netz des Reglers: Bauteil und Netz auf der anderen Seite
  const coils = topo === 'linear' || bb ? [] : nets.flatMap(n => board.footprints.flatMap(g => {
    if (g === f || g.dnp || !/^L\d/i.test(g.ref)) return []
    const ps = g.pads.filter(p => isPin(p)), far = ps.find(p => p.net !== n)
    if (!ps.some(p => p.net === n) || !far?.net || isGnd(far.net) || ps.some(p => p.net !== n && p.net !== far.net)) return []
    return partValue(g, 'H').value || !partValue(g, 'Ω').value ? [{ n, far: far.net, ref: g.ref }] : []
  }))
  // Schaltknoten: so benannter Anschluss, sonst die einzige Drosselseite ohne bekannte Spannung. Eine Drossel vor dem Eingang
  // (Eingangsfilter) scheidet aus, weil dort der Anschluss IN liegt
  const swN = byName(SW), inN = byName(IN).length ? byName(IN) : byName(IN2), outN = byName(OUT)
  let cand = coils.filter(c => swN.length ? swN.includes(c.n) : rv(c.n) === undefined && !inN.includes(c.n))
  if (new Set(cand.map(c => c.n)).size > 1) { const sw = cand.filter(c => /(^|[^A-Z])(SW|LX|PH|PHASE)\d*([^A-Z]|$)/.test(netLeaf(board.nets[c.n])) || (autoNet(board.nets[c.n]) && !autoNet(board.nets[c.far]))); if (sw.length) cand = sw }
  const coil = new Set(cand.map(c => c.n)).size === 1 ? cand[0] : undefined

  const typeV = d.vout ?? fixedVout(f.value), named = nets.filter(n => (rv(n) ?? 0) > 0)
  let inp: number | undefined, out: number | undefined
  const how: string[] = [], say = (t: string) => { if (!how.includes(t)) how.push(t) }
  if (topo === 'buck') {
    if (coil) { out = coil.far; say(`Drossel ${coil.ref}`) } else if (!coils.length && one(outN) !== undefined) { out = one(outN); say('Anschlussnamen') }
    if (one(inN) !== undefined && one(inN) !== out) { inp = one(inN); say('Anschlussnamen') }
  } else if (topo === 'boost' && !bb) {
    if (coil) { inp = coil.far; say(`Drossel ${coil.ref}`) } else if (one(inN) !== undefined) { inp = one(inN); say('Anschlussnamen') }
    if (one(outN) !== undefined && one(outN) !== inp && one(outN) !== coil?.n) { out = one(outN); say('Anschlussnamen') }
    else if (coil) {
      const ds = board.footprints.filter(g => !g.dnp && /^(D|CR|V)\d/i.test(g.ref) && g.pads.some(p => p.net === coil.n)).map(g => ({ ref: g.ref, far: one([...new Set(g.pads.filter(p => isPin(p) && p.net > 0 && p.net !== coil.n && !isGnd(p.net)).map(p => p.net))]) }))
      const dd = ds.find(x => x.far !== undefined && x.far !== inp); if (dd) { out = dd.far; say(`Diode ${dd.ref}`) }
    }
  } else {
    if (one(inN) !== undefined) { inp = one(inN); say('Anschlussnamen') }
    if (one(outN) !== undefined && one(outN) !== inp) { out = one(outN); say('Anschlussnamen') }
  }
  // Netzspannungen: Ausgang = Netz mit der Spannung aus der Typenbezeichnung; sonst bei zwei bekannten Spannungen höher/niedriger
  const free = (n: number) => n !== inp && n !== out && n !== coil?.n
  if (out === undefined && typeV !== undefined) { out = one(named.filter(n => free(n) && Math.abs(rv(n)! - typeV) < 0.05)); if (out !== undefined) say('Netzspannung') }
  const two = named.filter(free).sort((a, b) => rv(a)! - rv(b)!)
  if (!bb && inp === undefined && out === undefined && two.length === 2 && rv(two[0])! < rv(two[1])! && (typeV === undefined)) { [out, inp] = topo === 'boost' ? [two[1], two[0]] : [two[0], two[1]]; say('Netzspannungen') }
  if (inp === undefined && out !== undefined) {
    const vo = typeV ?? rv(out), ok = (n: number) => bb || vo === undefined || (topo === 'boost' ? rv(n)! <= vo : rv(n)! >= vo)
    inp = one(named.filter(n => free(n) && ok(n))) ?? (nets.length === 2 && !coil ? one(nets.filter(free)) : undefined); if (inp !== undefined) say('Netzspannung')
  }
  if (out === undefined && inp !== undefined) {
    const vi = rv(inp), ok = (n: number) => bb || vi === undefined || (topo === 'boost' ? rv(n)! >= vi : rv(n)! <= vi)
    out = one(named.filter(n => free(n) && ok(n))) ?? (nets.length === 2 && !coil ? one(nets.filter(free)) : undefined); if (out !== undefined) say('Netzspannung')
  }
  const hint = 'Abhilfe: Netze nach ihrer Spannung benennen (z. B. +12V, +5V) oder die Pinnamen im Schaltplan mitliefern.'
  if (inp === undefined && out === undefined) return { why: `Eingang und Ausgang des Reglers sind nicht zu unterscheiden. ${hint}` }
  if (inp === undefined) return { why: `Der Eingang des Reglers ist nicht zu erkennen (Ausgang ${netLeaf(board.nets[out!])}). ${hint}` }
  if (out === undefined) return { why: `Der Ausgang des Reglers ist nicht zu erkennen (Eingang ${netLeaf(board.nets[inp])}). ${hint}` }

  // Einstellbare Ausführung: Rückführteiler mit bekannter Referenz. Beim Festspannungstyp gilt er nur, wenn er deutlich etwas anderes einstellt.
  const ref = vrefFor(f, f.value, d.mpn ?? ''), low = topo === 'linear' && ref?.iadj !== undefined
  // Der Festspannungstyp regelt den FB-Pin selbst auf seine Nennspannung: Ein Teiler davor treibt den Ausgang darüber
  const base = !low && typeV !== undefined && typeV > 0 && fixedVout(f.value) !== undefined ? typeV : ref?.typ
  const fb = base === undefined ? undefined : one([...new Set(pads.filter(p => p.net !== inp && p.net !== out && !isGnd(p.net) && ((low ? ADJ_PIN : FB_PIN).test(names.get(p.num) ?? '') || low && names.get(p.num) === 'GND')).map(p => p.net))])
  let div = fb === undefined ? undefined : boardDivider(board, fb, out, isGnd, n => rv(n) !== undefined || minus(n)), foot: number | undefined
  // LM317 gegen eine negative Schiene: Der Teiler endet dort statt an Masse, die Spannung zählt von dort. Kennt niemand die Schiene, bleibt der Ausgang offen
  if (low && fb !== undefined && !div) {
    const ends = [...new Set(board.footprints.filter(q => !q.dnp && /^R\d/i.test(q.ref)).flatMap(q => { const l = [...new Set(q.pads.filter(p => isPin(p) && p.net > 0).map(p => p.net))]; return l.length === 2 && l.includes(fb) ? l.filter(n => n !== fb && n !== out) : [] }))]
    if (ends.length === 1 && !isGnd(ends[0])) {
      const u = rv(ends[0]), d2 = boardDivider(board, fb, out, n => n === ends[0], n => isGnd(n) || rv(n) !== undefined)
      if (d2 && u === undefined) return { why: `Der Rückführteiler endet an ${netLeaf(board.nets[ends[0]])}. Ohne dessen Spannung ist der Ausgang nicht bekannt.` }
      if (d2) { div = d2; foot = u }
    }
  }
  const vDiv = base === undefined || !div ? undefined : (foot ?? 0) + (low ? adjVout(base, div, ref!.iadj!) : fbVout(base, div)), set = vDiv !== undefined && (typeV === undefined || Math.abs(vDiv / typeV - 1) > 0.03) ? vDiv : undefined
  const vo = rv(out), vset = set ?? typeV ?? vo
  if (vset === undefined || !(vset > 0) && foot === undefined) return { why: `Die Ausgangsspannung am Netz ${netLeaf(board.nets[out])} ist nicht bekannt – Netz nach der Spannung benennen (z. B. +5V).` }
  const vi = rv(inp), warn = set !== undefined && vo !== undefined && vo > 0 && Math.abs(vo - set) > 0.05 * set ? `Der Rückführteiler stellt ${vTxt(set)} ein, das Ausgangsnetz heißt ${netLeaf(board.nets[out])}. Teiler und Bestückung prüfen.`
    : set === undefined && typeV !== undefined && vo !== undefined && Math.abs(vo - typeV) > 0.1 * typeV ? `Die Typenbezeichnung nennt ${vTxt(typeV)}, das Ausgangsnetz heißt ${netLeaf(board.nets[out])}.`
    : !bb && vi !== undefined && vi > 0 && (topo === 'boost' ? vi > vset : vi < vset) ? `Eingang ${vTxt(vi)} und Ausgang ${vTxt(vset)} passen nicht zu einem ${topo === 'boost' ? 'Aufwärtswandler' : topo === 'buck' ? 'Abwärtswandler' : 'Linearregler'}.` : undefined
  return { topo, ...(bb ? { bb } : {}), inp, out, vset, ...(foot ? { foot } : {}), vsetFrom: set !== undefined ? base !== ref?.typ ? `Rückführteiler am Festspannungstyp, der seinen FB-Pin auf ${vTxt(base!)} regelt (Typbezeichnung)` : `Rückführteiler mit ${vTxt(ref!.typ)} Referenz (${ref!.trust === 'datenblatt' ? '' : 'Richtwert: '}${ref!.src})` : d.vout !== undefined ? seedOrigin(d, 'vout').trust === 'richtwert' ? 'Bauteildatenbank, Richtwert' : 'Datenblatt' : typeV !== undefined ? `Typenbezeichnung „${f.value}"` : `Netzname ${netLeaf(board.nets[out])}`, how: how.join(', '), ...(coil ? { coil: `Drossel ${coil.ref}` } : {}), ...(warn ? { warn } : {}) }
}
