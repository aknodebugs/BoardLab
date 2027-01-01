// Netzspannung auf der Platine: Welche Netze hängen galvanisch am Stromnetz, und halten sie Luft- und Kriechstrecken?
// Grenzwerte nach IEC 60664-1 für FR4 (Werkstoffgruppe IIIb), Verschmutzungsgrad 2, bis 2000 m Höhe.
// Hinweise mit Normstelle, keine Freigabe.
import { kindPrefix } from '../model'
import { isPin } from '../model'
import type { Board, Footprint, Vec2 } from '../model'
import type { Violation } from '../drc'
import { analyzeCopper, type Copper, type Owner } from '../edit/copper'
import { Surface, closestPoints, distToPrims, primsOf, type Prim } from '../calc/creepage'
import { GND_RE, isEarthName, mainsName, netLeaf, type MainsRole } from '../netNames'
import { railVoltage } from '../parts/resolve'
import { unitPins } from '../schematic/schematic'
import { rulesOf } from '../rules'

/** Überspannungskategorie: 2 = Gerät mit Stecker, 3 = fest angeschlossen (Schaltschrank, Hutschiene) */
export type Ovc = 2 | 3
export interface MainsLimits { creepBasic: number; creepReinforced: number; airBasic: number; airReinforced: number }
/** Frässchlitz ab dieser Breite unterbricht die Kriechstrecke (IEC 60664-1, Verschmutzungsgrad 2) */
export const SLOT_MIN = 1.0
/**
 * Luftstrecke: Bemessungs-Stoßspannung für 230/400-V-Netze 2500 V (Kategorie II) bzw. 4000 V (III) → 1,5 / 3,0 mm; verstärkt
 * eine Stufe höher → 3,0 / 5,5 mm. Kriechstrecke: 250 V → 2,5 mm, 400 V → 4,0 mm, verstärkt das Doppelte; nie kleiner als
 * die Luftstrecke. Darüber steigt die Kriechstrecke der Tabelle (Verschmutzungsgrad 2, Werkstoffgruppe III) bis 1000 V gleichmäßig
 * um 1 mm je 100 V: 320 V → 3,2 mm, 500 V → 5,0 mm, 800 V → 8,0 mm; Zwischenwerte darf man geradlinig bilden.
 */
export function mainsLimits(ovc: Ovc = 2, volts = 250): MainsLimits {
  const airBasic = ovc === 3 ? 3.0 : 1.5, airReinforced = ovc === 3 ? 5.5 : 3.0, creep = Math.max(2.5, volts / 100)
  return { creepBasic: Math.max(creep, airBasic), creepReinforced: Math.max(2 * creep, airReinforced), airBasic, airReinforced }
}
export const MAINS_LIMITS = { ...mainsLimits(2), slotMin: SLOT_MIN }

export interface HotNet { role: MainsRole; sure: boolean; why: string; /** Gleichspannung hinter Gleichrichter und Elko; volts nur, wenn der Netzname sie nennt */ dc?: { volts?: number } }
export interface MainsMap {
  /** Netze, die galvanisch am Stromnetz hängen */
  hot: Map<number, HotNet>
  /** Schutzleiter: keine Netzspannung, aber berührbar geerdet */
  earth: Set<number>
  /** Kleinspannungsnetze ohne Trennung vom Stromnetz, mit dem Bauteil, über das sie dranhängen */
  live: { net: number; from: number; ref: string }[]
  /** Netze, die wie Netzleiter heißen (L1, N …), ohne dass sonst etwas für Netzspannung spricht: nicht als solche behandelt, aber nachzufragen */
  unclear: { net: number; why: string }[]
}

const prefix: (f: Footprint) => string = kindPrefix
const padNets = (f: Footprint) => [...new Set(f.pads.filter(p => isPin(p) && p.net > 0).map(p => p.net))]
/** Kleinspannung am Namen: Spannung bis 60 V oder typische Signal- und Versorgungsnamen */
function lowVoltage(name: string): boolean {
  const v = railVoltage(name)
  // „+325V" beginnt wie „+5V", ist aber keine Kleinspannung
  if (v !== undefined && Math.abs(v) > 60) return false
  return v !== undefined || GND_RE.test(name)
    || /^(VCC|VDD|VBUS|VBAT|VIN|USB|SDA|SCL|SCK|MOSI|MISO|TX|RX|LED|DATA|DIN|DOUT|GPIO|IO\d|EN\b|RST|RESET|BOOT|SWD|SWCLK|SWDIO|CAN|RS485|ADC|PWM|\+\d)/.test(netLeaf(name))
}
/** Bauteil, das nur am Stromnetz Sinn hat: Varistor für 230/400 V, X-Kondensator, Klemme mit Netzangabe */
function mainsPart(f: Footprint): boolean {
  const p = prefix(f), v = f.value + ' ' + (f.props?.['Description'] ?? '')
  if (padNets(f).length < 2 || f.pads.filter(q => isPin(q)).length > 4) return false
  if (/^(RV|VDR|MOV|R|U|Z|VR|M)$/.test(p) && /\bV(?:1[3-7][05]|[234]\d\d)LA\d|\b(?:0?[57]|1[04]|20)[DNK]?(?:391|431|471|511|561|621)K?|S(?:05|07|10|14|20)K(?:230|250|275|300|320|385)/i.test(v)) return true
  if (/^(C|CX|X)$/.test(p) && /\bX[12]\b/i.test(v)) return true
  return /^(J|X|K|P|CN|CON|JP|KL|TB|XF|F)$/.test(p) && /\bL\s*\/\s*N\b|\bMAINS\b|NETZSPANNUNG|\b(?:230|240|400|120|115|110)\s*V\s*(?:AC|~)/i.test(v)
}
/** Varistor ohne Typenangabe („MOV"): Er sitzt auch in Kleinspannung. Als Netzspannung zählt er nur an einem Netz, dessen Name
 *  nach Wechselspannung aussieht (ACIN1, AC_L), und auch dann nur als Verdacht. */
const varistor = (f: Footprint, board: Board) => /^(MOV|VDR|VARISTOR)\b/i.test(f.value.trim()) && f.pads.filter(isPin).length <= 4 && padNets(f).length >= 2 && padNets(f).some(n => !!mainsName(board.nets[n] ?? ''))
/** Kondensator über die Trennstelle (Y-Kondensator): verbindet nicht galvanisch */
const SWITCH = /^(SW|S|JP)$/, SERIES = /^(F|FU|NTC|RT|TH|L|FL|LF|CMC|DR|SW|S|JP)$/, LIVE = /^(R|D|BR|GR|ZD|Q|TR|TY|TRIAC|SCR)$/

/** Teile, über die nichts auf die Platine kommt. Alles andere (Klemme, Sicherung, Relais, Übertrager, Lötpunkt, unbekannt) kann Netzspannung zuführen. */
const INNER = /^(R|RN|RA|RP|C|CP|CE|CN?A|L|FB|D|ZD|DZ|LED|Q|U|IC|Y|XTAL|FID)$/
/** Netzteilmodule tragen oft U als Bezeichner und haben L und N als Pins */
const AC_MODULE = /HLK|IRM-?\d|RAC\d|TMLM|TMPS|\bAC[-/ ]?DC\b|S[23]\d\dS0?2|G3MB|SSR/i
const SW_PIN = /^(SW|LX|VSW|PHASE)\d?$/, COIL_PIN = /^L[XB]?[12][AB]?$/
const LOGIC_PIN = /^(P[A-K]\d{1,2}|P\d[._]\d{1,2}|(GP)?IO_?\d{1,2}|GP\d{1,2}|SDA|SCL|SCK|MISO|MOSI|TXD?\d?|RXD?\d?)(?![A-Z0-9])/
/**
 * Kurze Namen wie L1, L2 und N tragen auch Spulen, Phasen und Signale. Zwei Fragen an die Schaltung: Kommt das Netz irgendwo von
 * außen auf die Platine, und hängt es an einem Pin, der Netzspannung nicht überlebt (Schaltknoten eines Reglers, Logikpin)?
 */
function wiringOf(board: Board) {
  const on = new Map<number, Footprint[]>()
  for (const f of board.footprints) for (const n of padNets(f)) { const l = on.get(n); if (l) l.push(f); else on.set(n, [f]) }
  const keep = (n: number) => isEarthName(board.nets[n] ?? '') || lowVoltage(board.nets[n] ?? '')
  const enters = (n: number) => {
    const seen = new Set([n])
    for (const m of seen) for (const f of on.get(m) ?? []) {
      const p = prefix(f)
      if (!INNER.test(p) || (/^(U|IC)$/.test(p) && AC_MODULE.test(`${f.value} ${f.lib}`))) return true
      if (/^(R|L|FB|D|ZD)$/.test(p)) for (const k of padNets(f)) if (!keep(k)) seen.add(k)
    }
    return false
  }
  const lowPin = (n: number) => (on.get(n) ?? []).some(f => {
    if (!/^(U|IC|A|M|MOD)$/.test(prefix(f))) return false
    const name = new Map<string, string>()
    for (const s of board.schematic?.symbols ?? []) if (s.ref === f.ref) { const d = board.schematic!.defs[s.def]; if (d) for (const p of unitPins(d, s.unit)) name.set(p.num, p.name) }
    return f.pads.some(p => {
      if (p.net !== n) return false
      const r = (name.get(p.num) || p.pin || '').toUpperCase().replace(/[~{}\s]/g, '')
      // L1 und L2 heißen die Spulenpins eines Auf-/Abwärtswandlers, aber auch Netzeingänge: nur mit der Spule dazwischen
      return SW_PIN.test(r) || LOGIC_PIN.test(r) || (COIL_PIN.test(r) && (on.get(n) ?? []).some(c => prefix(c) === 'L' && padNets(c).some(k => k !== n && on.get(k)!.includes(f))))
    })
  })
  return { enters, lowPin }
}

/** Kontakte eines Relais je Pol: COM, NO, NC am Pinnamen oder 11, 12, 14 bzw. 13, 14 neben A1 und A2. Andere Zählungen bleiben unerkannt */
export function contacts(f: Footprint): number[][] {
  const iec = ['A1', 'A2'].every(x => f.pads.some(p => p.num.toUpperCase() === x)), pole = new Map<string, Set<number>>()
  for (const p of f.pads) {
    if (!isPin(p) || p.net <= 0) continue
    const m = /^(?:COM|NO|NC)[-_ ]?(\d?)$/i.exec((p.pin ?? '').trim()) ?? /^(?:COM|NO|NC)[-_ ]?(\d?)$/i.exec(p.num) ?? (iec ? /^([1-9])[1-8]$/.exec(p.num) : null)
    if (m) pole.set(m[1], (pole.get(m[1]) ?? new Set()).add(p.net))
  }
  // Ein COM ohne Nummer gehört zu allen Kontakten (COM, NO1, NO2)
  if (pole.has('') && pole.size > 1) for (const [k, l] of pole) if (k) { for (const n of l) pole.get('')!.add(n); pole.delete(k) }
  return [...pole.values()].filter(s => s.size > 1).map(s => [...s])
}

export function mainsOf(board: Board): MainsMap {
  const hot = new Map<number, HotNet>(), earth = new Set<number>(), live: MainsMap['live'] = []
  const named = board.nets.map((n, i) => i && n ? mainsName(n) : null)
  board.nets.forEach((n, i) => { if (i && isEarthName(n)) earth.add(i) })
  // Glaubhaft: ein eindeutiger Name, Außen- und Neutralleiter nebeneinander, oder ein Bauteil, das nur ans Stromnetz gehört
  const parts = board.footprints.filter(mainsPart), maybe = board.footprints.filter(f => !parts.includes(f) && varistor(f, board))
  const has = (r: (x: MainsRole) => boolean) => named.some(x => !!x && r(x.role))
  const names = has(r => r === 'N') && has(r => r !== 'N'), short = named.flatMap((x, i) => x && !x.sure ? [i] : [])
  const wire = short.length ? wiringOf(board) : undefined, low = new Set(short.filter(n => wire!.lowPin(n))), open = short.filter(n => !low.has(n))
  // L und N allein am Namen: beide müssen auch von außen kommen, sonst sind es Spulen- oder Signalnetze
  const fed = names ? named.flatMap((x, i) => x && !low.has(i) && (x.sure || wire!.enters(i)) ? [i] : []) : [], roles = new Set(fed.map(i => named[i]!.role))
  // L1 heißt auch eine Drossel, ein LED- oder Motorstrang. Neben N zählt es erst, wenn noch etwas für Netzspannung spricht: L2 und L3 daneben,
  // Schutzleiter am selben Anschluss, Gleichrichterbrücke oder Netzteilmodul. Sonst wird gefragt (doubtful), nicht behauptet.
  const backed = () => roles.has('L') || (['L1', 'L2', 'L3'] as const).every(r => roles.has(r)) || board.footprints.some(f => { const l = padNets(f), p = prefix(f)
    // Ein Schutzleiter an einem anderen Stecker (Gehäuse, Schirm) sagt nichts über diese Leiter
    return l.some(n => fed.includes(n)) && (l.some(n => earth.has(n)) && !INNER.test(p) || /^(BR|GR)$/.test(p) || AC_MODULE.test(`${f.value} ${f.lib}`)) })
  const pair = roles.has('N') && roles.size > 1 && backed()
  const sure = named.some(x => x?.sure), believed = sure || pair || parts.length > 0 || maybe.length > 0
  if (!believed) return { hot, earth: new Set(), live, unclear: doubtful() }
  named.forEach((x, i) => { if (x && !low.has(i)) hot.set(i, { role: x.role, sure: x.sure || names, why: `Netz „${netLeaf(board.nets[i])}"` }) })
  const keep = (n: number) => earth.has(n) || lowVoltage(board.nets[n] ?? '')
  for (const f of parts) for (const n of padNets(f)) if (!hot.has(n) && !keep(n)) hot.set(n, { role: 'L', sure: true, why: `${f.ref} (${f.value})` })
  for (const f of maybe) for (const n of padNets(f)) if (!hot.has(n) && !keep(n)) hot.set(n, { role: 'L', sure: false, why: `${f.ref} (${f.value})` })
  // Gleichrichter: Brücke, oder eine Diode, hinter der ein Kondensator puffert
  const buffered = new Set(board.footprints.filter(f => /^C$/.test(prefix(f))).flatMap(padNets))
  const rectifies = (f: Footprint, n: number) => /^(BR|GR)$/.test(prefix(f)) || (/^(D|DB)$/.test(prefix(f)) && (padNets(f).length >= 3 || buffered.has(n)))
  const dcOf = (n: number) => { const v = Math.abs(railVoltage(board.nets[n] ?? '') ?? 0); return { ...(v > 60 ? { volts: v } : {}) } }
  // Weiter durch Bauteile, die nicht trennen: Sicherung, Heißleiter, Drossel, geschlossener Schalter und Lötbrücke führen denselben Leiter; hinter
  // Widerstand, Diode, Brücke und Triac liegt die Netzseite. Optokoppler, Relaisspule, Übertrager, Netzteilmodule und Kondensatoren trennen.
  // „unconnected-(…)" nennt KiCad einen freien Anschluss: Dort hängt nichts weiter
  const wired = (l: number[]) => l.filter(n => !/^unconnected-\(/i.test(netLeaf(board.nets[n] ?? '')))
  const links = board.footprints.flatMap(f => {
    const p = prefix(f), same = SERIES.test(p), pins = f.pads.filter(q => isPin(q)).length
    if (/^(K|RL|RLY|REL)$/.test(p)) return contacts(f).map(l => ({ f, nets: wired(l), same: true, sw: false, rect: false }))
    // Kontrolllampe und Gehäusestifte: Netzschalter haben bis zu sechs Anschlüsse
    if ((!same && !LIVE.test(p)) || pins > (SWITCH.test(p) ? 6 : same ? 4 : 5)) return []
    const nets = wired(padNets(f)); return [{ f, nets, same, sw: SWITCH.test(p), rect: nets.some(n => rectifies(f, n)) }]
  })
  for (let grew = true; grew;) {
    grew = false
    for (const { f, nets, same, sw } of links) {
      const src = nets.filter(n => hot.has(n))
      if (!src.length) continue
      const from = hot.get(src.find(n => hot.get(n)!.dc) ?? src.find(n => hot.get(n)!.sure) ?? src[0])!, two = nets.length === 2
      // Schalter mit mehr als zwei Netzen: Welcher Anschluss zu welchem Pol gehört, steht nirgends. Sicher ist es nur, wenn Außen- und Neutralleiter daran liegen
      const clear = !sw || two || !nets.some(keep) && new Set(src.map(n => hot.get(n)!.role)).size > 1, sure = clear && src.some(n => hot.get(n)!.sure)
      for (const n of nets) {
        // Ein sicherer Weg hebt einen Verdacht auf, gleich in welcher Reihenfolge die Teile stehen
        const h = hot.get(n); if (h) { if (sure && !h.sure) { h.sure = true; h.why = `über ${f.ref} an ${from.why}`; grew = true } continue }
        if (earth.has(n) || !clear && keep(n)) continue
        if (keep(n)) { if (!live.some(l => l.net === n)) live.push({ net: n, from: src[0], ref: f.ref }); continue }
        hot.set(n, { role: same && two ? from.role : same ? 'L' : 'prim', sure, why: `über ${f.ref} an ${from.why}`, ...(rectifies(f, n) || from.dc ? { dc: dcOf(n) } : {}) })
        grew = true
      }
    }
  }
  // Nennt ein Netz des Zwischenkreises seine Spannung (+325V), gilt sie auch für die andere Seite des Gleichrichters und hinter Messwiderstand,
  // Diode und Transistor, solange ein Netz nicht selbst eine nennt
  const own = new Set([...hot].filter(([, x]) => x.dc?.volts).map(([n]) => n))
  for (let grew = true; grew;) {
    grew = false
    for (const { nets, rect } of links) {
      const volts = Math.max(0, ...nets.map(n => hot.get(n)?.dc?.volts ?? 0)); if (!volts) continue
      for (const n of nets) { const h = hot.get(n); if (!h || own.has(n) || (h.dc?.volts ?? 0) >= volts || !h.dc && (rect || h.role !== 'prim')) continue; h.dc = { volts }; grew = true }
    }
  }
  return { hot, earth, live, unclear: [] }

  /** Ohne Beleg für Netzspannung, aber mit Namen, bei denen Schweigen falsch sein könnte */
  function doubtful(): MainsMap['unclear'] {
    const role = (n: number) => named[n]!.role, volts = (n: number) => /(^|[-_ .])(1[0-2]|2[0-4]|27|38|4[018])\dV?([-_ .]|$)/.test(netLeaf(board.nets[n]))
    const three = (['L1', 'L2', 'L3'] as const).every(r => open.some(n => role(n) === r && wire!.enters(n)))
    const outer = open.some(n => /^L/.test(role(n)) && !/^AC/.test(netLeaf(board.nets[n])))
    const list = names || three || (outer && earth.size > 0) ? open : open.filter(volts)
    return list.map(net => ({ net, why: wire!.enters(net) ? 'kommt über einen Anschluss auf die Platine' : 'hängt an keinem Anschluss' }))
  }
}
/** Nur die Nummern der Netze, die am Stromnetz hängen */
export const mainsNets = (board: Board): Set<number> => new Set(mainsOf(board).hot.keys())

const EPS = 0.002
const mm = (v: number, d = 2) => (d ? v.toFixed(d).replace(/\.?0+$/, '') : v.toFixed(0)).replace('.', ',')

/** Kupferpaare rund um die Netzspannung, einmal gerechnet für Regelprüfung und EMV */
function mainsPairs(board: Board, hot: Map<number, HotNet>, reach: number): Copper {
  return analyzeCopper(board, reach, true, n => hot.has(n) ? reach : 0, true, (a, b) => a.net !== b.net && (hot.has(a.net) || hot.has(b.net)))
}

/** Engste Stelle zwischen Netzspannung und allem, was nicht dazugehört (ohne Schutzleiter); undefined = weiter weg als reach */
export interface MainsClosest { gap: number; /** Punkt am fremden Kupfer */ a: Vec2; /** Punkt an der Netzspannung */ b: Vec2; layer: string; hot: number; other: number }
export function mainsClosest(board: Board, map = mainsOf(board), reach = 12): MainsClosest | undefined {
  if (!map.hot.size) return undefined
  const cu = mainsPairs(board, map.hot, reach)
  let best: { gap: number; hot: number; other: number; layer: number } | undefined
  for (const p of cu.pairs) {
    const a = cu.owners[p.a].net, b = cu.owners[p.b].net, ha = map.hot.has(a)
    if (ha === map.hot.has(b)) continue
    if (map.earth.has(ha ? b : a)) continue
    if (!best || p.gap < best.gap) best = { gap: p.gap, hot: ha ? p.a : p.b, other: ha ? p.b : p.a, layer: p.layer }
  }
  if (!best) return undefined
  const H = cu.owners[best.hot], O = cu.owners[best.other], at = closestPoints(primsOf(board, O), primsOf(board, H))
  return { gap: Math.max(0, best.gap), a: at.a, b: at.b, layer: board.copperLayers[best.layer], hot: H.net, other: O.net }
}

/** Rückfrage zu Netzen, die wie Netzleiter heißen, ohne dass die Schaltung es bestätigt */
export const unclearText = (board: Board, l: MainsMap['unclear']) => {
  const some = l.slice(0, 6).map(u => board.nets[u.net]).join(', ') + (l.length > 6 ? ' …' : ''), one = l.length === 1
  return `Offene Frage: ${one ? 'Führt' : 'Führen'} ${some} Netzspannung? ${one ? 'Der Name passt' : 'Die Namen passen'} auf Netzleiter, die Schaltung belegt es nicht (${l.slice(0, 6).map(u => `${board.nets[u.net]} ${u.why}`).join(', ')}). Kriech- und Luftstrecken sind dort NICHT geprüft. Wenn ja, eindeutig benennen (z. B. AC_L, 230V_L1, 230V_N), dann rechnet die Prüfung damit.`
}
function unclearNote(board: Board, l: MainsMap['unclear']): Violation {
  const p = board.footprints.flatMap(f => f.pads).find(q => q.net === l[0].net)
  return { kind: 'mains', severity: 'warn', at: p?.at ?? { x: board.bbox.minX, y: board.bbox.minY }, text: unclearText(board, l) }
}

export function mainsChecks(board: Board): Violation[] {
  const map = mainsOf(board), { hot, earth } = map
  if (!hot.size) return map.unclear.length ? [unclearNote(board, map.unclear)] : []
  const ovc: Ovc = rulesOf(board).mainsOvc === 3 ? 3 : 2
  const L = mainsLimits(ovc), L400 = mainsLimits(ovc, 400), out: Violation[] = []
  const netName = (n: number) => board.nets[n] || 'ohne Netz'
  const norm = `IEC 60664-1, 250 V, VG 2, Überspannungskategorie ${ovc === 3 ? 'III' : 'II'}, FR4`
  /** Grenzen und Normstelle eines Paars: hinter dem Gleichrichter die Spannung, die der Netzname nennt */
  const at = (h: number, o: number) => { const v = Math.max(hot.get(h)?.dc?.volts ?? 0, hot.get(o)?.dc?.volts ?? 0); return v > 250 ? { L: mainsLimits(ovc, v), norm: norm.replace('250 V', mm(v, 0) + ' V Gleichspannung laut Netzname') } : { L, norm } }
  const phase = (n: number) => { const r = hot.get(n)?.role; return r === 'L1' || r === 'L2' || r === 'L3' ? r : undefined }
  const reach = Math.max(L.creepReinforced, ...[...hot.values()].map(x => x.dc?.volts ? mainsLimits(ovc, x.dc.volts).creepReinforced : 0)), copper = mainsPairs(board, hot, reach)
  const surface = new Surface(board, SLOT_MIN)
  const prims = new Map<number, Prim[]>()
  const prim = (i: number) => { let p = prims.get(i); if (!p) prims.set(i, p = primsOf(board, copper.owners[i])); return p }
  // Netze, die ein Widerstand, eine Diode usw. verbindet: ihren Abstand gibt das Bauteil vor
  const joined = new Set<string>()
  for (const f of board.footprints) if (SERIES.test(prefix(f)) || LIVE.test(prefix(f)) || /^(RV|VDR|MOV|C|CX)$/.test(prefix(f))) { const n = padNets(f); if (n.length <= 4) for (const a of n) for (const b of n) if (a < b) joined.add(a + '|' + b) }

  interface Need { air: number; creep: number; severity: 'error' | 'warn'; text: (what: string, need: number) => string }
  /** Anforderungen an ein Netzpaar, die strengste zuerst greifende Stufe zuerst */
  const needs = (h: number, o: number, sameHot: boolean): Need[] => {
    const H = netName(h), O = netName(o), { L, norm } = at(h, o)
    if (sameHot) {
      if (joined.has(Math.min(h, o) + '|' + Math.max(h, o)) && (hot.get(h)!.role === 'prim' || hot.get(o)!.role === 'prim')) return []
      const pa = phase(h), pb = phase(o), l = pa && pb && pa !== pb ? L400 : L
      return [{ air: l.airBasic, creep: l.creepBasic, severity: 'warn', text: (w, n) => `${H} ↔ ${O}: ${w}, empfohlen ${mm(n)} mm (${l === L400 ? norm.replace('250 V', '400 V zwischen den Außenleitern') : norm})` }]
    }
    if (earth.has(o)) return [{ air: L.airBasic, creep: L.creepBasic, severity: 'error', text: (w, n) => `Netzspannung ${H} ↔ Schutzleiter ${O}: ${w}, nötig mindestens ${mm(n)} mm (Basisisolierung, ${norm})` }]
    if (!lowVoltage(netName(o)) || !hot.get(h)!.sure) return [{ air: L.airBasic, creep: L.creepBasic, severity: 'warn', text: (w, n) => `Netzspannung ${H} ↔ ${O}: ${w}. Führt ${O} Kleinspannung${hot.get(h)!.sure ? '' : ` und ${H} wirklich Netzspannung`}, sind mindestens ${mm(n)} mm nötig (Basisisolierung) bzw. ${mm(w.includes('Luft') ? L.airReinforced : L.creepReinforced)} mm, wenn berührbar; gehört es zur Netzseite (z. B. hinter dem Gleichrichter), genügt die Funktion des Bauteils.` }]
    return [
      { air: L.airBasic, creep: L.creepBasic, severity: 'error', text: (w, n) => `Netzspannung ${H} ↔ ${O}: ${w}, nötig mindestens ${mm(n)} mm (Basisisolierung, ${norm})${w.includes('Schlitz') ? '' : ' – Abstand vergrößern oder Frässchlitz (≥ 1 mm) dazwischen'}` },
      { air: L.airReinforced, creep: L.creepReinforced, severity: 'warn', text: (w, n) => `Netzspannung ${H} ↔ ${O}: ${w} – reicht für Basisisolierung; ist ${O} berührbar (USB, Stecker, Taster), sind ${mm(n)} mm nötig (verstärkte Isolierung, ${norm})` }
    ]
  }
  const seen = new Map<string, Violation & { rank: number }>()
  const note = (key: string, v: Violation, rank: number) => { const old = seen.get(key); if (!old || rank > old.rank || (rank === old.rank && (v.value ?? 0) < (old.value ?? 0))) seen.set(key, { ...v, rank }) }
  const creepOf = new Map<string, { d: number; around: boolean }>()
  for (const p of copper.pairs) {
    const A = copper.owners[p.a], B = copper.owners[p.b], ma = hot.has(A.net), mb = hot.has(B.net)
    if (A.net === B.net || (!ma && !mb)) continue
    // Pads desselben Bauteils, beide auf der Netzseite: Abstand legt das Bauteil fest (Sicherung, Varistor)
    if (ma && mb && A.kind === 'pad' && B.kind === 'pad' && A.i === B.i) continue
    const h = ma ? A.net : B.net, o = ma ? B.net : A.net, layer = board.copperLayers[p.layer]
    for (const n of needs(h, o, ma && mb)) {
      // Luftstrecke: gerade, auch über einen Schlitz hinweg. Kriechstrecke: auf der Oberfläche um breite Schlitze herum.
      let c = { d: p.gap, around: false }
      if (p.gap < n.creep - EPS) { const k = p.a + '|' + p.b; c = creepOf.get(k) ?? surface.creep(prim(p.a), prim(p.b), Math.max(L400.creepReinforced, n.creep)); creepOf.set(k, c) }
      const air = p.gap < n.air - EPS, creep = c.d < n.creep - EPS
      if (!air && !creep) continue
      const slot = c.around || c.d > p.gap + EPS
      const what = air && slot ? `${mm(p.gap)} mm Luftstrecke über den Schlitz` : slot ? `${mm(c.d)} mm Kriechstrecke um den Schlitz herum` : `${mm(p.gap)} mm Kriechstrecke`
      const need = air && slot ? n.air : n.creep, value = air && slot ? p.gap : c.d
      note([Math.min(h, o), Math.max(h, o), p.layer].join('|'), { kind: 'mains', severity: n.severity, text: n.text(what, need), at: p.at, layer, value, limit: need }, n.severity === 'error' ? 1 : 0)
      break
    }
  }
  out.push(...[...seen.values()].map(({ rank, ...v }) => v), ...edgeWraps(board, copper, hot, needs, prim, reach))
  const open = [...hot].filter(([, x]) => x.dc && !x.dc.volts).map(([n]) => n)
  if (open.length) {
    const p = board.footprints.flatMap(f => f.pads).find(q => q.net === open[0])
    out.push({ kind: 'mains', severity: 'warn', at: p?.at ?? { x: board.bbox.minX, y: board.bbox.minY }, text: `Offene Frage: Welche Gleichspannung führt ${open.slice(0, 4).map(netName).join(', ')}${open.length > 4 ? ' …' : ''} hinter dem Gleichrichter? BoardLab kennt sie nicht und hat dort nur mit 250 V geprüft (Kriechstrecke ${mm(L.creepBasic)} mm Basisisolierung). An 230 V sind es mit Elko rund 325 V (nötig ${mm(mainsLimits(ovc, 325).creepBasic)} mm), mit Leistungsfaktorkorrektur meist um 400 V (nötig ${mm(L400.creepBasic)} mm). Steht die Spannung im Netznamen (z. B. +325V), rechnet die Prüfung damit.` })
  }
  for (const l of map.live) {
    const h = hot.get(l.from)!, at = board.footprints.find(f => f.ref === l.ref)?.at ?? { x: board.bbox.minX, y: board.bbox.minY }
    out.push({ kind: 'mains', severity: 'warn', at, refs: [l.ref], text: `${h.sure ? `${netName(l.net)} ist nicht vom Stromnetz getrennt` : `Offene Frage: Führt ${netName(l.from)} Netzspannung? Dann wäre ${netName(l.net)} nicht vom Stromnetz getrennt`}: ${l.ref} verbindet es mit ${netName(l.from)} (${h.why}). Alles, was daran hängt – auch USB, Stecker und Taster –, führt dann gefährliche Spannung gegen Erde und darf nicht berührbar sein.` })
  }
  return out
}

/** Kriechstrecken über den Rand der Platine (Kante, Ausschnitt, Bohrung) von der Ober- auf die Unterseite */
function edgeWraps(board: Board, copper: Copper, hot: Map<number, HotNet>, needs: (h: number, o: number, sameHot: boolean) => { creep: number; severity: 'error' | 'warn'; text: (w: string, n: number) => string }[], prim: (i: number) => Prim[], reach: number): Violation[] {
  const last = board.copperLayers.length - 1, T = board.thickness || 1.6
  if (last < 1) return []
  const max = Math.max(mainsLimits(3).creepReinforced, reach) - T
  if (max <= 0) return []
  const pts = Surface.rimPoints(board)
  // Kupferteile der beiden Außenlagen in Kantennähe, je Randpunkt der kleinste Abstand je Netz
  const C = 4, grid = new Map<number, number[]>(), key = (x: number, y: number) => (x + 20000) * 65536 + y + 20000
  copper.owners.forEach((o, i) => { if (!o.layers.includes(0) && !o.layers.includes(last)) return; for (let x = Math.floor((o.box[0] - max) / C); x <= Math.floor((o.box[2] + max) / C); x++) for (let y = Math.floor((o.box[1] - max) / C); y <= Math.floor((o.box[3] + max) / C); y++) { const k = key(x, y), g = grid.get(k); if (g) g.push(i); else grid.set(k, [i]) } })
  const best = new Map<string, { d: number; at: Vec2; h: number; o: number }>()
  for (const p of pts) {
    const near: { net: number; d: number; side: number }[][] = [[], []]
    for (const i of grid.get(key(Math.floor(p.x / C), Math.floor(p.y / C))) ?? []) {
      const o: Owner = copper.owners[i]
      if (o.box[0] - p.x > max || p.x - o.box[2] > max || o.box[1] - p.y > max || p.y - o.box[3] > max) continue
      const d = distToPrims(p, prim(i)); if (d > max) continue
      if (o.layers.includes(0)) near[0].push({ net: o.net, d, side: 0 })
      if (o.layers.includes(last)) near[1].push({ net: o.net, d, side: 1 })
    }
    for (const a of near[0]) for (const b of near[1]) {
      if (a.net === b.net || (!hot.has(a.net) && !hot.has(b.net))) continue
      const d = a.d + T + b.d, ha = hot.has(a.net), h = ha ? a.net : b.net, o = ha ? b.net : a.net, k = Math.min(h, o) + '|' + Math.max(h, o), old = best.get(k)
      if (d < max + T && (!old || d < old.d)) best.set(k, { d, at: p, h, o })
    }
  }
  const out: Violation[] = []
  for (const w of best.values()) for (const n of needs(w.h, w.o, hot.has(w.h) && hot.has(w.o))) {
    if (w.d >= n.creep - EPS) continue
    out.push({ kind: 'mains', severity: n.severity, text: n.text(`${mm(w.d)} mm Kriechstrecke über die Platinenkante (oben → unten)`, n.creep), at: w.at, value: w.d, limit: n.creep })
    break
  }
  return out
}
