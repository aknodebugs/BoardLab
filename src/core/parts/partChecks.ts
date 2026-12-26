// Plausibilitätsprüfung der Bauteilauswahl: Datenblatt-Grenzwerte gegen die Spannungen der
// Versorgungsnetze (aus den Netznamen) und gegen die eingetragenen Verlustleistungen.
import { isPin, type Board, type Footprint } from '../model'
import type { PkgInfo } from '../packages'
import type { Finding } from '../checks'
import { partRails, resolvePart, type PartLibrary } from './resolve'
import { findSeed } from './db'
import { espChip } from './mcuPins'
import { netVoltages, padRoles, regulatorNets } from '../review/voltages'

/** Entwicklungsplatinen und Steckmodule mit eigenem Regler: Der 5-V-Anschluss ist dort richtig */
const DEVBOARD = /DEV-?KIT|NODE-?MCU|D1[_ ]?MINI|SUPER-?MINI|WEMOS|XIAO|FEATHER|LOLIN|BOARD|HC-?0[56]/i
const f1 = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** Drain, Gate und Source: Pinnamen, Datenblatt-Belegung oder Pad-Namen; sonst die übliche Belegung der Bauform. Bei TO-92 gibt es keine (2N7000: S G D, BS170: D G S). */
function fetNets(board: Board, f: Footprint, pk: PkgInfo): { d?: number; g?: number; s?: number } {
  const roles = padRoles(board, f), pads = f.pads.filter(p => isPin(p) && p.net > 0)
  const by = (re: RegExp) => pads.find(p => re.test(roles.get(p.num) || p.num.toUpperCase()))?.net
  const named = { d: by(/^(D\d?|DRAIN)$/), g: by(/^(G|GATE)$/), s: by(/^(S\d?|SOURCE)$/) }
  if (named.d || named.s) return named
  const at = (...n: number[]) => { const l = [...new Set(pads.filter(p => n.includes(+p.num)).map(p => p.net))]; return l.length === 1 ? l[0] : undefined }
  if (pk.kind === 'gullwing' && f.pads.filter(isPin).length === 3) return { g: at(1), s: at(2), d: at(3) }
  if (pk.kind === 'to220' || pk.kind === 'dpak') return { g: at(1), d: at(2), s: at(3) }
  // Leistungs-MOSFET im SO-8-Raster: 1–3 Source, 4 Gate, 5–8 Drain – nur, wenn die Netze dazu passen
  if (new Set(pads.map(p => p.num)).size >= 8 && at(1, 2, 3) && at(5, 6, 7, 8)) return { s: at(1, 2, 3), g: at(4), d: at(5, 6, 7, 8) }
  return {}
}
/** Versorgungsanschlüsse eines ICs nach Namen (VCC, VDD, AVDD, VM, V+ …); VREF, VOUT, VFB und VSS gehören nicht dazu */
const SUPPLY = /^(?:[ADP]?V(?:CC|DD|BB|MOT|M|S|IN|BAT|SUP|IO|P)(?!S)[A-Z]{0,3}\d{0,2}|V\+|\+V|VS\+|\d{1,2}V\d?|REGIN|IOVDD|USB(IO|OTP)?VDD|ADCAVDD|VREG(IN|VIN|AVDD))$/, NEG = /^(V-|-V|VEE|VS-|VCC-|VSS)$/

export function partChecks(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary, powers: Record<string, number>): Finding[] {
  const out: Finding[] = []
  let unknownPowered = 0
  const volts = netVoltages(board)
  const vAt = (n: number | undefined) => n ? volts.get(n)?.v : undefined
  // Netze mit Stützkondensator nach Masse: daran erkennt man ohne Pinnamen eine Versorgung (ein Statussignal hat keinen)
  const decoupled = new Set<number>()
  for (const c of board.footprints) if (/^C\d/i.test(c.ref) && !c.dnp) { const l = [...new Set(c.pads.filter(p => p.net > 0).map(p => p.net))]; if (l.length === 2 && l.some(n => vAt(n) === 0)) for (const n of l) if (vAt(n) !== 0) decoupled.add(n) }
  for (const f of board.footprints) {
    const pk = pkgs.get(f.ref)
    if (!f.ref || f.dnp || !pk || pk.kind === 'none') continue
    const r = resolvePart(f, pk, lib)
    const d = r.data
    const rails = partRails(board, f, volts)
    const span = rails.max !== undefined && rails.min !== undefined ? rails.max - rails.min : undefined
    const P = powers[f.ref] ?? 0
    const name = `${f.ref} (${d?.mpn && !findSeed(f.value) ? d.mpn : f.value || d?.mpn || ''})`
    const limit = (what: string, actual: number | undefined, max: number | undefined, unit = 'V', warnAt = 0.8, nets = rails.nets) => {
      if (actual === undefined || max === undefined || actual <= 0) return
      if (actual > max) out.push({ severity: 'error', category: 'Bauteile', title: `${name}: ${what} überschritten`, detail: `Anliegend ${f1(actual)} ${unit} (${nets.length === 1 ? 'Netz' : 'Netze'} ${nets.join(', ')}), zulässig ${f1(max)} ${unit}.`, refs: [f.ref] })
      else if (actual > max * warnAt) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: ${what} knapp`, detail: `Anliegend ${f1(actual)} ${unit}, zulässig ${f1(max)} ${unit} – nur ${Math.round((1 - actual / max) * 100)} % Reserve.`, refs: [f.ref] })
    }

    if (r.cls === 'resistor' && r.ratedPower && P > 0) {
      if (P > r.ratedPower) out.push({ severity: 'error', category: 'Bauteile', title: `${f.ref}: Widerstand überlastet`, detail: `${f1(P)} W Verlustleistung bei ${f1(r.ratedPower)} W Nennleistung (${pk.label}). Größere Bauform oder mehrere Widerstände parallel.`, refs: [f.ref] })
      else if (P > r.ratedPower * 0.6) out.push({ severity: 'warn', category: 'Bauteile', title: `${f.ref}: Widerstand zu ${Math.round(P / r.ratedPower * 100)} % ausgelastet`, detail: `${f1(P)} W bei ${f1(r.ratedPower)} W Nennleistung. Üblich sind höchstens 50–60 % für lange Lebensdauer.`, refs: [f.ref] })
    }
    if (r.cls === 'capacitor' && r.ratedVoltage) {
      const elko = pk.kind === 'elecSMD' || pk.kind === 'elecTHT' || pk.kind === 'tantal'
      limit('Spannungsfestigkeit', span, r.ratedVoltage, 'V', elko ? 0.8 : 0.9)
    }
    if (!d) { if (P > 0 && r.cls !== 'resistor') unknownPowered++; continue }

    if (d.cls === 'mosfet') {
      const t = fetNets(board, f, pk), src = t.s && board.nets[t.s], drn = t.d && board.nets[t.d], vs = vAt(t.s), vd = vAt(t.d)
      // Sperrend liegt zwischen Drain und Source höchstens die Differenz beider Netze; ist nur eines bekannt, dessen Spannung gegen Masse
      const uds = vd !== undefined && vs !== undefined ? Math.abs(vd - vs) : t.d || t.s ? Math.abs(vd ?? vs ?? 0) : span
      limit('Drain-Source-Spannung', uds, d.vdsMax, 'V', 0.8, t.d || t.s ? [t.d, t.s].filter(n => vAt(n) !== undefined).map(n => board.nets[n!]) : rails.nets)
      if (d.channel === 'P' && vs === 0) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: P-Kanal-MOSFET mit Source an Masse`, detail: `Source liegt an ${src}. Ein P-Kanal-MOSFET schaltet üblicherweise die Plusleitung (Source an +). Hier ist vermutlich ein N-Kanal-Typ gemeint – oder Drain und Source sind vertauscht.`, refs: [f.ref] })
      if (d.channel === 'N' && vs !== undefined && vs > 0 && rails.max !== undefined && vs >= rails.max - 1 && vd === undefined && vs > 3) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: N-Kanal-MOSFET mit Source an der Plusschiene`, detail: `Source liegt an ${src}. Als High-Side-Schalter braucht ein N-Kanal-MOSFET eine Gate-Spannung oberhalb der Schiene (Treiber/Bootstrap). Vermutlich ist ein P-Kanal-Typ gemeint – oder Drain und Source sind vertauscht.`, refs: [f.ref] })
      if (d.channel === 'P' && vd !== undefined && vs !== undefined && vd > vs) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: Drain liegt höher als Source`, detail: `P-Kanal: Drain an ${drn} (${f1(vd)} V), Source an ${src} (${f1(vs)} V). Die Body-Diode leitet dann dauerhaft – Drain und Source vermutlich vertauscht.`, refs: [f.ref] })
      if (d.channel === 'N' && vd !== undefined && vs !== undefined && vd < vs) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: Source liegt höher als Drain`, detail: `N-Kanal: Drain an ${drn} (${f1(vd)} V), Source an ${src} (${f1(vs)} V). Die Body-Diode leitet dann dauerhaft – Drain und Source vermutlich vertauscht.`, refs: [f.ref] })
    }
    if (d.cls === 'bjt' && d.polarity) {
      // Kollektor eines NPN an Masse bzw. eines PNP an der Plusschiene: Kollektor und Emitter vertauscht, oft nur ein Typ mit anderer Beinfolge (BC547 C-B-E, 2N3904 E-B-C)
      const roles = padRoles(board, f), at = (r: string) => f.pads.find(p => isPin(p) && p.net > 0 && roles.get(p.num) === r)?.net, c = at('C'), e = at('E'), vc = vAt(c)
      if (c && e && c !== e && (d.polarity === 'NPN' ? vc === 0 && !((vAt(e) ?? 0) < 0) : (vc ?? 0) > 0 && !((vAt(e) ?? 0) > vc!))) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: Kollektor liegt an ${d.polarity === 'NPN' ? 'Masse' : 'der Plusschiene'}`, detail: `Laut ${f.pads.some(p => p.pin) || board.schematic?.symbols.some(s => s.ref === f.ref) ? 'Pinnamen der Platine' : 'Beinfolge im Datenblatt'} liegt der Kollektor an ${board.nets[c]} und der Emitter an ${board.nets[e]}. Bei einem ${d.polarity}-Transistor gehört dort der Emitter hin – Kollektor und Emitter sind vertauscht, oder es ist ein Typ mit anderer Beinfolge eingetragen (BC547: C-B-E, 2N3904: E-B-C).`, refs: [f.ref] })
    }
    if (d.cls === 'bjt') limit('Kollektor-Emitter-Spannung', span, d.vceMax)
    if (d.cls === 'diode') limit('Sperrspannung', span, d.vrrm)
    if (d.cls === 'ldo' || d.cls === 'switcher') {
      // Grenze ist die Betriebsspannung laut Datenblatt. Bei 5,5-V-Typen ist der Betrieb an 5 V vorgesehen, dort erst ab 96 % warnen
      const g = regulatorNets(board, f), vi = vAt(g?.inp), neg = /negativ/i.test(d.desc ?? '') || (d.vout ?? 0) < 0, near = (d.vinMax ?? 0) <= 6 ? 0.96 : 0.9
      const boost = /aufw(ä|ae)rts|boost/i.test(d.desc ?? '')
      // Eingang bekannt → nur dessen Spannung (die höchste am Bauteil wäre beim Aufwärtswandler der Ausgang); negative Regler nach Betrag
      if (g?.inp) limit('Eingangsspannung', vi === undefined ? undefined : neg ? -vi : vi, d.vinMax, 'V', near, [board.nets[g.inp]])
      else if (!boost) limit('Eingangsspannung', neg ? -(rails.min ?? 0) : rails.max, d.vinMax, 'V', near)
    }
    // Module mit eigener Versorgungsgrenze (Funkchip auf Lochraster) und adressierbare LEDs zählen mit; Entwicklungsplatinen haben einen eigenen Regler
    if (d.vccMax && (d.cls === 'ic' || d.cls === 'mcu' || d.cls === 'led' || d.cls === 'module' && !espChip(f) && !DEVBOARD.test(`${f.value} ${f.lib} ${f.props.LibRef ?? ''}`))) {
      const roles = padRoles(board, f), pads = f.pads.filter(p => isPin(p) && p.net > 0), nets = (re: RegExp) => [...new Set(pads.filter(p => re.test(roles.get(p.num) ?? '')).map(p => p.net))]
      const esc = (t: string) => t.replace(/[+]/g, '\\+'), own = d.supplyPin ? new RegExp(`^${esc(d.supplyPin)}$`) : SUPPLY
      const sup = nets(own).filter(n => (vAt(n) ?? 0) > 0), named = nets(own).length > 0, high = (l: number[]) => l.reduce<number | undefined>((a, n) => a === undefined || vAt(n)! > vAt(a)! ? n : a, undefined)
      // Beidseitig gespeist (Operationsverstärker an ±12 V): Es zählt die Spannung zwischen beiden Schienen
      const bip = /Operationsverst|Komparator/i.test(d.desc ?? ''), low = Math.min(0, ...(named ? nets(NEG) : bip ? pads.map(p => p.net) : []).map(n => vAt(n) ?? 0))
      const all = [...new Set(pads.map(p => p.net))].filter(n => (vAt(n) ?? 0) > 0)
      const top = high(named ? sup : all), v = top === undefined ? undefined : vAt(top)! - low, show = [...(top ? [top] : []), ...(low < 0 ? pads.map(p => p.net).filter(n => vAt(n) === low).slice(0, 1) : [])].map(n => board.nets[n])
      if (named) limit('Versorgungsspannung', v, d.vccMax, 'V', 1.01, show)
      // zu niedrig: nur mit bekanntem Versorgungspin, oder wenn überhaupt nur eine Spannung am Baustein liegt
      const sole = named ? v : all.length === 1 ? v : undefined
      if (d.vccMin && sole !== undefined && sole < d.vccMin * 0.97) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: Versorgungsspannung zu niedrig`, detail: `Anliegend ${f1(sole)} V (Netz ${show.join(', ')}), das Datenblatt verlangt mindestens ${f1(d.vccMin)} V. Außerhalb davon ist die Funktion nicht zugesichert. Baustein für ${f1(sole)} V wählen oder anders versorgen.`, refs: [f.ref] })
      else if (v !== undefined && v > d.vccMax * 1.001) {
        // Ohne Pinnamen: Ist das Netz überhaupt eine Versorgung? Ein Messeingang oder ein 5-V-festes Signal wäre sonst ein falscher Fehler
        const rest = all.filter(n => vAt(n)! - low <= d.vccMax!)
        if (d.supplyPin) out.push({ severity: 'info', category: 'Bauteile', title: `${name}: Versorgungsspannung nicht geprüft`, detail: `Zulässig sind am Anschluss ${d.supplyPin} ${f1(d.vccMax)} V; am Bauteil liegen bis zu ${f1(v)} V (${show.join(', ')}). Ohne Pinnamen ist nicht zu erkennen, ob das der Versorgungs- oder ein Messanschluss ist. ${d.note ?? ''}`.trim(), refs: [f.ref] })
        else if (rest.length && top !== undefined && !decoupled.has(top)) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: Signal mit ${f1(vAt(top)!)} V`, detail: `${board.nets[top]} führt ${f1(vAt(top)!)} V, der Baustein ist nur bis ${f1(d.vccMax)} V ausgelegt (Versorgung ${board.nets[high(rest)!]}). Zulässig ist das nur an Anschlüssen, die das Datenblatt als spannungsfest ausweist (z. B. „5 V tolerant").`, refs: [f.ref] })
        else limit('Versorgungsspannung', v, d.vccMax, 'V', 1.01, show)
      }
    }
    if (d.pinMax) {
      const roles = padRoles(board, f), names = d.pinMax.pins.split(' '), n = [...new Set(f.pads.filter(p => p.net > 0 && names.includes((roles.get(p.num) ?? '').replace(/[–−]/g, '-'))).map(p => p.net))]
      const top = n.reduce((a, b) => Math.abs(vAt(b) ?? 0) > Math.abs(vAt(a) ?? 0) ? b : a, n[0] ?? 0)
      if (top) limit(d.pinMax.what, Math.abs(vAt(top) ?? 0), d.pinMax.v, 'V', 0.95, [board.nets[top]])
    }
    if (d.cls === 'bjt' && d.ptot && P > d.ptot) out.push({ severity: 'error', category: 'Bauteile', title: `${name}: Verlustleistung über Ptot`, detail: `${f1(P)} W eingetragen, zulässig ${f1(d.ptot)} W.`, refs: [f.ref] })
  }
  if (unknownPowered) out.push({ severity: 'info', category: 'Bauteile', title: `${unknownPowered === 1 ? 'Ein Bauteil' : `${unknownPowered} Bauteile`} mit Verlustleistung ohne Datenblattwerte`, detail: 'Die Wärmerechnung nimmt dafür Schätzwerte je Gehäusetyp. Im Schritt „Strom & Wärme“ das Bauteil anklicken und RθJA / RθJC / Tj max aus dem Datenblatt eintragen.' })
  return out
}
