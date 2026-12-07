// Plausibilitätsprüfung der Bauteilauswahl: Datenblatt-Grenzwerte gegen die Spannungen der
// Versorgungsnetze (aus den Netznamen) und gegen die eingetragenen Verlustleistungen.
import type { Board, Footprint } from '../model'
import type { PkgInfo } from '../packages'
import type { Finding } from '../checks'
import { partRails, railVoltage, resolvePart, type PartLibrary } from './resolve'
import { netVoltages } from '../review/voltages'

const f1 = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** Netz an einem Anschluss, gesucht über mögliche Pad-Namen. */
function padNet(board: Board, f: Footprint, names: string[]): string | undefined {
  const p = f.pads.find(p => names.includes(p.num.toUpperCase()))
  return p && p.net ? board.nets[p.net] : undefined
}

export function partChecks(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary, powers: Record<string, number>): Finding[] {
  const out: Finding[] = []
  let unknownPowered = 0
  const volts = netVoltages(board)
  const vOf = (net: string) => { const i = board.nets.indexOf(net); return i > 0 ? volts.get(i)?.v ?? railVoltage(net) : railVoltage(net) }
  for (const f of board.footprints) {
    const pk = pkgs.get(f.ref)
    if (!f.ref || !pk || pk.kind === 'none') continue
    const r = resolvePart(f, pk, lib)
    const d = r.data
    const rails = partRails(board, f, volts)
    const span = rails.max !== undefined && rails.min !== undefined ? rails.max - rails.min : undefined
    const P = powers[f.ref] ?? 0
    const name = `${f.ref} (${d?.mpn ?? f.value})`
    const limit = (what: string, actual: number | undefined, max: number | undefined, unit = 'V', warnAt = 0.8) => {
      if (actual === undefined || max === undefined || actual <= 0) return
      if (actual > max) out.push({ severity: 'error', category: 'Bauteile', title: `${name}: ${what} überschritten`, detail: `Anliegend ${f1(actual)} ${unit} (Netze ${rails.nets.join(', ')}), zulässig ${f1(max)} ${unit}.`, refs: [f.ref] })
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
      limit('Drain-Source-Spannung', span, d.vdsMax)
      // Standardbelegung: TO-220/DPAK 1=G 2=D 3=S, SOT-23 1=G 2=S 3=D
      const sot23 = pk.kind === 'gullwing' && f.pads.length === 3
      const src = padNet(board, f, ['S', sot23 ? '2' : '3']), drn = padNet(board, f, ['D', sot23 ? '3' : '2'])
      const vs = src ? vOf(src) : undefined, vd = drn ? vOf(drn) : undefined
      if (d.channel === 'P' && vs === 0) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: P-Kanal-MOSFET mit Source an Masse`, detail: `Source liegt an ${src}. Ein P-Kanal-MOSFET schaltet üblicherweise die Plusleitung (Source an +). Hier ist vermutlich ein N-Kanal-Typ gemeint – oder Drain und Source sind vertauscht.`, refs: [f.ref] })
      if (d.channel === 'N' && vs !== undefined && vs > 0 && rails.max !== undefined && vs >= rails.max && vd === undefined) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: N-Kanal-MOSFET mit Source an der Plusschiene`, detail: `Source liegt an ${src}. Als High-Side-Schalter braucht ein N-Kanal-MOSFET eine Gate-Spannung oberhalb der Schiene (Treiber/Bootstrap). Vermutlich ist ein P-Kanal-Typ gemeint – oder Drain und Source sind vertauscht.`, refs: [f.ref] })
      if (d.channel === 'P' && vd !== undefined && vs !== undefined && vd > vs) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: Drain liegt höher als Source`, detail: `P-Kanal: Drain an ${drn} (${f1(vd)} V), Source an ${src} (${f1(vs)} V). Die Body-Diode leitet dann dauerhaft – Drain und Source vermutlich vertauscht.`, refs: [f.ref] })
      if (d.channel === 'N' && vd !== undefined && vs !== undefined && vd < vs) out.push({ severity: 'warn', category: 'Bauteile', title: `${name}: Source liegt höher als Drain`, detail: `N-Kanal: Drain an ${drn} (${f1(vd)} V), Source an ${src} (${f1(vs)} V). Die Body-Diode leitet dann dauerhaft – Drain und Source vermutlich vertauscht.`, refs: [f.ref] })
    }
    if (d.cls === 'bjt') limit('Kollektor-Emitter-Spannung', span, d.vceMax)
    if (d.cls === 'diode') limit('Sperrspannung', span, d.vrrm)
    if (d.cls === 'ldo' || d.cls === 'switcher') limit('Eingangsspannung', rails.max, d.vinMax, 'V', 0.9)
    if (d.cls === 'ic' || d.cls === 'mcu') limit('Versorgungsspannung', rails.max, d.vccMax, 'V', 1.01)
    if (d.cls === 'bjt' && d.ptot && P > d.ptot) out.push({ severity: 'error', category: 'Bauteile', title: `${name}: Verlustleistung über Ptot`, detail: `${f1(P)} W eingetragen, zulässig ${f1(d.ptot)} W.`, refs: [f.ref] })
  }
  if (unknownPowered) out.push({ severity: 'info', category: 'Bauteile', title: `${unknownPowered} Bauteil(e) mit Verlustleistung ohne Datenblattwerte`, detail: 'Für diese Bauteile rechnet die Thermik mit Schätzwerten je Gehäusetyp. Im Reiter „Thermik" das Bauteil anklicken und RθJA / RθJC / Tj max aus dem Datenblatt eintragen.' })
  return out
}
