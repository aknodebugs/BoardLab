// Laststromweg (current/loadPath.ts), Schutzschaltungen, Logikpegel und Kühlpads (review/guardRules.ts), Fühler am Lader, Belegung und Schwellen, Urteil von
// power_thermal, gescheitertes Öffnen. Je Punkt ein Fund und ein knapper Fall ohne.   npx tsx tests/schutz.ts
import { trackLoads } from '../src/core/current/ampacity'
import { thinTracks } from '../src/core/edit/route/pinch'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board, Pad, Vec2 } from '../src/core/model'
import { ownSink, sinkLikely } from '../src/core/parts/heatsink'
import { stressTest } from '../src/core/quality/stress'
import { designReview } from '../src/core/review/review'
import { powerEntries } from '../src/core/review/power'
import { limitCtx } from '../src/core/review/derating'
import { netVoltages } from '../src/core/review/voltages'
import { tightJudge } from '../src/core/current/measured'
import { Session } from '../src/mcp/session'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric', SOT = 'Package_TO_SOT_SMD:SOT-23', J = (net: string, ref = 'J1'): P => [ref, 'Klemme', 'TerminalBlock', `1:${net} 2:GND`]
const alle = (b: Board, rule: string) => designReview(b).filter(f => f.rule === rule)
const offen = (b: Board, re: RegExp) => designReview(b).some(f => f.rule === 'review-offen' && re.test(f.detail))
const is = (b: Board, rule: string, want: string | undefined, m: string) => { const f = alle(b, rule)[0]; ok(f?.severity === want, `${m} → ${f ? `${f.severity}: ${f.title}` : 'still'}`) }
const volts = (b: Board, l: [string, number, number?, number?][]) => l.reduce((s, [net, v, min, max]) => setNetVoltageTool(s, { net, volts: v, ...(min !== undefined ? { min, max } : {}) }).board, b)

console.log('Laststromweg: Der Netzstrom gilt zwischen Quelle und Last, nicht für Abzweige')
{
  const at = (b: Board, ref: string, num: string) => b.footprints.find(f => f.ref === ref)!.pads.find(p => p.num === num)!.at
  /** Klemme J1 → Schalter Q1 mit 10 A, dazu ein Abzweig zu einem Teiler */
  const mk = (main: number, tap: number) => {
    const b = schaltung([J('BUS'), ['Q1', 'AO3400A', SOT, '1/G:G 2/S:OUT 3/D:BUS'], J('OUT', 'J2'), ['R1', '100k', R, '1:BUS 2:MESS'], ['R2', '10k', R, '1:MESS 2:GND']], { BUS: 10, OUT: 10 }), n = b.nets.indexOf('BUS')
    const seg = (a: Vec2, z: Vec2, w: number) => b.tracks.push({ layer: 'F.Cu', a, b: z, w, net: n }); seg(at(b, 'J1', '1'), at(b, 'Q1', '3'), main); seg(at(b, 'J1', '1'), at(b, 'R1', '1'), tap); return b
  }
  const need = () => 6, wide = (b: Board) => thinTracks(b, need).map(t => t.t.w)
  const a = mk(6, 0.2), z = mk(0.5, 0.2)
  ok(!wide(a).length, `Messabzweig 0,2 mm neben 6 mm Hauptweg: still (${wide(a)})`); ok(wide(z).includes(0.5) && !wide(z).includes(0.2), `Hauptweg 0,5 mm wird gemeldet, der Abzweig nicht (${wide(z)})`)
  const lv = (b: Board) => trackLoads(b).find(l => l.name === 'BUS'); ok(lv(a)!.minWidth === 6 && lv(z)!.minWidth === 0.5 && lv(z)!.level === 'weak', `Ampel nennt den Hauptweg als schmalstes Stück (${lv(a)!.minWidth}, ${lv(z)!.minWidth} mm)`)
}

{
  // dünne Bahn neben breitem Kupfer, das dieselben Anschlüsse verbindet
  const at = (b: Board, ref: string, num: string) => b.footprints.find(f => f.ref === ref)!.pads.find(p => p.num === num)!.at
  const mk = (wide: boolean, q = 'AO3400A') => {
    const b = schaltung([J('BUS'), ['Q1', q, 'TO-252', '1/G:G 2/S:OUT 3/D:BUS']], { BUS: 10 }), n = b.nets.indexOf('BUS'), a = at(b, 'J1', '1'), z = at(b, 'Q1', '3'), m = { x: a.x, y: z.y }
    b.tracks.push({ layer: 'F.Cu', a, b: z, w: 0.5, net: n }); if (wide) b.tracks.push({ layer: 'F.Cu', a, b: m, w: 6, net: n }, { layer: 'F.Cu', a: m, b: z, w: 6, net: n }); return b
  }
  const w = (b: Board) => thinTracks(b, () => 6).map(t => t.t.w); ok(!w(mk(true)).length && w(mk(false)).includes(0.5), `0,5 mm neben 6 mm: still; allein: gemeldet (${w(mk(false))})`)
}

console.log('Zellenschutz')
{
  const g = (od: string, oc: string, vss = 'BAT_N') => schaltung([['U1', 'DW01A', SOT, `1/OD:OD 2/CS:CS 3/OC:OC 4/TD:TD 5/VCC:VC 6/GND:${vss}`], ['Q1', 'FS8205A', 'TSSOP-8', `1/D:MID 2/S1:BAT_N 3/S1:BAT_N 4/G1:${od} 5/G2:${oc} 6/S2:GND 7/S2:GND 8/D:MID`], ['BT1', '18650', 'BatteryHolder', '1/+:VBAT 2/-:BAT_N'], ['R1', '100', R, '1:VBAT 2:VC'], ['R2', '1k', R, '1:CS 2:GND']])
  is(g('OD', 'OC'), 'cell-guard', undefined, 'OD am Schalter der Zelle'); is(g('OC', 'OD'), 'cell-guard', 'error', 'OD und OC vertauscht')
  ok(offen(g('X', 'Y'), /Zellenschutz – Gate und Source/), 'Schalter nicht zuzuordnen: nicht geprüft')
  const how = (b: Board) => stressTest(b, { thermal: false }).probes.map(r => r.how).join(' ')
  ok(/schützt die Zelle; die Zuordnung/.test(how(g('OD', 'OC'))) && /falsch verdrahtet/.test(how(g('OC', 'OD'))), 'Belastungsprobe nennt den Schutz nur, wenn die Schalter richtig hängen')
}
console.log('Logikeingang über Pull-up und Reihenwiderstand')
{
  const g = (typ: string, pull: string) => schaltung([J('+5V'), J('+3V3', 'J2'), ['U1', typ, 'VSSOP-8', '1/1A:EIN 2/3Y:Y 3/2A:GND 4/GND:GND 8/VCC:+3V3'], ['R1', '1k', R, '1:EIN 2:HALL'], ['R2', '10k', R, `1:HALL 2:${pull}`], ['J3', 'Stecker', 'PinHeader', '1:HALL 2:GND']])
  is(g('SN74AUP3G17', '+5V'), 'logic-input', 'error', 'AUP an 5 V, erlaubt sind 4,6 V'); is(g('SN74AUP3G17', '+3V3'), 'logic-input', undefined, 'AUP an 3,3 V'); is(g('SN74LVC3G17', '+5V'), 'logic-input', undefined, 'LVC verträgt 5,5 V')
  // Dieselbe Spannung ohne Widerstand dazwischen
  const d = (typ: string, net: string, vcc = '+3V3', extra: P[] = []) => schaltung([J(net), J(vcc, 'J2'), ['U1', typ, 'VSSOP-8', `1/1A:${net} 2/3Y:Y 3/2A:GND 4/GND:GND 8/VCC:${vcc}`], ...extra])
  is(d('SN74AUP3G17', '+5V'), 'logic-input', 'error', 'AUP-Eingang direkt an 5 V'); is(d('SN74AUP3G17', '+3V3'), 'logic-input', undefined, 'AUP-Eingang fest an der eigenen Versorgung'); is(d('SN74LVC3G17', '+5V'), 'logic-input', undefined, 'LVC-Eingang direkt an 5 V'); is(d('SN74LVC3G17', '+12V'), 'logic-input', 'error', 'LVC-Eingang direkt an 12 V')
  is(d('74HC14', '+5V'), 'logic-input', 'error', '74HC an 3,3 V, Eingang direkt an 5 V: nichts begrenzt den Strom'); is(d('74HC14', '+5V', '+5V'), 'logic-input', undefined, '74HC an 5 V, Eingang an 5 V'); is(d('74AHC14', '+5V'), 'logic-input', undefined, 'AHC verträgt 5,5 V auch an 3,3 V')
}
console.log('Analogschalter')
{
  const s = (typ: string, pads: string, vcc = '+3V3', sup = 'VCC') => schaltung([J('+5V'), J('+3V3', 'J2'), J('+12V', 'J4'), J('VX', 'J5'), ['U1', typ, 'SOT-23-6', `${pads} 8/GND:GND 9/${sup}:${vcc}`], ['R1', '10k', R, '1:SIG 2:GND'], ['R2', '1k', R, '1:+5V 2:HOCH'], ['J3', 'Stecker', 'PinHeader', '1:HOCH 2:SIG']])
  for (const [typ, pads] of [['SN74LVC1G66DBVR', '1/A:+5V 2/B:SIG 4/C:+3V3'], ['SN74LVC2G66DCUR', '1/1A:SIG 2/1B:+5V 7/1C:+3V3'], ['SN74LVC1G3157DBVR', '1/B2:SIG 3/B1:+5V 4/A:X 6/S:+3V3'], ['74LVC1G3157GW', '1/Y1:SIG 3/Y0:+5V 4/Z:X 6/S:+3V3'], ['CD74HC4066M', '1/1Y:SIG 2/1Z:+5V 13/1E:+3V3']]) { is(s(typ, pads), 'logic-input', 'error', `${typ}: Schaltanschluss an 5 V bei 3,3 V`); is(s(typ, pads, '+5V'), 'logic-input', undefined, `${typ} an 5 V`) }
  is(s('SN74LVC1G66DBVR', '1/A:SIG 2/B:X 4/C:+5V'), 'logic-input', undefined, 'Steuereingang verträgt 5 V auch bei 3,3 V'); is(s('SN74LVC1G66DBVR', '1/A:SIG 2/B:X 4/C:+12V'), 'logic-input', 'error', 'Steuereingang an 12 V')
  is(s('SN74LVC1G66DBVR', '1/A:HOCH 2/B:X 4/C:+3V3'), 'logic-input', 'warn', 'über 1 kOhm an 5 V: Strom über die Schutzdiode')
  is(s('SN74LVC1G66DBVR', '1/A:+5V 2/B:X 4/C:+3V3', 'VX'), 'logic-input', undefined, 'Versorgung ohne Wert: kein Befund'); ok(offen(s('SN74LVC1G66DBVR', '1/A:+5V 2/B:X 4/C:+3V3', 'VX'), /Schaltanschluss/), 'sondern nicht geprüft')
  for (const [typ, pads, sup] of [['CD74HC4051', '1/A4:X 13/A0:+5V 3/COM:SIG 11/S0:GND', 'VCC'], ['ADG884', '1/S1A:+5V 2/D1:SIG 3/IN1:GND', 'VDD'], ['DG419', '1/D:SIG 2/S1:+5V 3/IN:GND', 'V+']] as const) { const b = s(typ, pads, '+3V3', sup); is(b, 'logic-input', undefined, `${typ}: Grenzwert nicht nachgelesen, kein Befund`); ok(offen(b, /Schaltanschluss/), `${typ}: sondern nicht geprüft`); ok(!offen(s(typ, pads, '+5V', sup), /Schaltanschluss/), `${typ} an 5 V: still`) }
}
console.log('Überspannungsabschaltung aus Z-Diode und Transistor')
{
  const g = (z: string, coil = true) => volts(schaltung([J('EIN'), ['Q1', 'AO3401A', SOT, '1/G:SPERR 2/S:EIN 3/D:NACH'], ['Q2', 'MMBT3906', SOT, '1/B:BAS 2/E:EIN 3/C:SPERR'], ['R1', '10k', R, '1:EIN 2:BAS'], ['R2', '1k', R, '1:BAS 2:ZEN'], ['D1', z, 'Diode_SMD:D_SOD-123', '1/K:ZEN 2/A:GND'], ['R3', '100k', R, '1:SPERR 2:GND'], ['U1', coil ? 'TPS54202DDCR' : 'XY123', 'SOT-23-6', '1/GND:GND 2/SW:SW 3/VIN:NACH 4/FB:FB 5/EN:NACH 6/BOOT:BST'], ...(coil ? [['L1', '10uH', 'Inductor_SMD:L_7x7', '1:SW 2:+5V'], ['R5', '100k', R, '1:+5V 2:FB'], ['R6', '13.3k', R, '1:FB 2:GND']] as P[] : [])]), [['EIN', 24, 20, 36], ['NACH', 24, 20, 28]])
  is(g('BZT52C24'), 'trip-level', undefined, '24 V: greift vor der Grenze von 28 V'); is(g('BZT52C30'), 'trip-level', 'warn', '30 V: greift erst über der Grenze'); ok(offen(g('BZT52C30', false), /Überspannungsabschaltung – Grenzwert/), 'Grenzwert dahinter unbekannt: nicht geprüft')
}
{
  // dieselbe Abschaltung mit einstellbarer Referenz: 2,495 V · (1 + R1/R2)
  const g = (r: string) => volts(schaltung([J('EIN'), ['Q1', 'AO3401A', SOT, '1/G:SPERR 2/S:EIN 3/D:NACH'], ['Q2', 'MMBT3906', SOT, '1/B:BAS 2/E:EIN 3/C:SPERR'], ['R1', '10k', R, '1:EIN 2:BAS'], ['R2', '4.7k', R, '1:BAS 2:KAT'], ['U2', 'TL431', SOT, '1/REF:REF 2/K:KAT 3/A:GND'], ['R3', r, R, '1:EIN 2:REF'], ['R4', '1k', R, '1:REF 2:GND'], ['C1', '10uF 28V', C, '1:NACH 2:GND']]), [['EIN', 20, 18, 36], ['NACH', 20, 18, 28]])
  is(g('9.1k'), 'trip-level', undefined, '9,1 kΩ: greift bei 25,2 V, dahinter 28 V'); is(g('12k'), 'trip-level', 'warn', '12 kΩ: greift erst bei 32,4 V')
}
console.log('Kondensator an EN gegen die Programmierautomatik')
{
  const g = (c: string, auto = true) => schaltung([J('+3V3'), ['U1', 'ESP32-WROOM-32', 'RF_Module:ESP32-WROOM-32', '1/GND:GND 2/3V3:+3V3 3/EN:EN 25/IO0:BOOT'], ['R1', '10k', R, '1:EN 2:+3V3'], ['C1', c, C, '1:EN 2:GND'], ...(auto ? [['Q1', 'MMBT3904', SOT, '1/B:DTR 2/E:RTS 3/C:EN'] as P] : [])])
  is(g('1uF'), 'en-delay', undefined, '1 µF: 14 ms'); is(g('10uF'), 'en-delay', 'info', '10 µF: 139 ms, der zweite Versuch der Programmierautomatik mit 0,55 s reicht'); is(g('100uF'), 'en-delay', 'warn', '100 µF: über eine Sekunde'); is(g('10uF', false), 'en-delay', undefined, 'ohne Automatik nur ein langsamer Start')
}
console.log('Durchkontaktierungen unter dem Kühlpad')
{
  const g = (n: number, typ = 'TPA3118D2') => {
    const b = schaltung([J('+24V'), ['U1', typ, 'HTSSOP-32', `${Array.from({ length: 16 }, (_, i) => `${i + 1}/${i ? 'NC' : 'PVCC'}:${i ? `N${i}` : '+24V'}`).join(' ')} 33/EP:GND`]]), f = b.footprints[1]
    f.pads.forEach((p, i) => { p.at = i < 16 ? { x: 20 + (i < 8 ? 0 : 8), y: 20 + (i % 8) } : { x: 24, y: 23.5 }; if (i === 16) p.size = { x: 4, y: 5 } })
    const gnd = b.nets.indexOf('GND'); for (let i = 0; i < n; i++) b.vias.push({ at: { x: 23 + (i % 3), y: 22.5 + Math.floor(i / 3) }, d: 0.5, drill: 0.3, net: gnd } as Board['vias'][number]); return b
  }
  is(g(1), 'heat-vias', 'warn', '1 Via unter 20 mm²'); is(g(4), 'heat-vias', undefined, '4 Vias'); is(g(1, 'ESP32-S3'), 'heat-vias', 'info', 'kleine Verlustleistung: nur ein Hinweis')
}
console.log('Fühler am Ladebaustein')
{
  const g = (ntc: string) => schaltung([J('+5V'), ['U1', 'BQ24074', 'QFN-16', '1/TS:NTC 2/BAT:VBAT 8/VSS:GND 13/IN:+5V'], ['RT1', ntc, R, '1:NTC 2:GND']])
  is(g('NTC0603/10KF3950'), 'charge-ts', undefined, '10 kΩ'); is(g('NTC0603/100KF3950'), 'charge-ts', 'error', '100 kΩ'); ok(offen(g('NTC'), /Temperaturfühler – Widerstand des Fühlers/), 'ohne Wert: nicht geprüft')
}
console.log('Belegung, Freigabe, Referenz')
{
  const l = (pins: string, typ = 'MCP1703T-3302E/DB') => schaltung([J('+5V'), ['U1', typ, 'Package_TO_SOT_SMD:SOT-223-3', pins], ['C1', '10uF', C, '1:+3V3 2:GND']])
  is(l('1/IN:+5V 2/GND:GND 3/OUT:+3V3'), 'pinout', 'ok', 'Belegung laut Datenblatt'); is(l('1/GND:GND 2/OUT:+3V3 3/IN:+5V'), 'pinout', 'error', 'Belegung eines 1117 an einem MCP1703')
  // Zwei Freigabe-Eingänge: geprüft wird der mit dem Teiler
  const e = (down: string) => volts(schaltung([J('VM'), ['U1', 'DRV8323RS', 'QFN-48', '1/ENABLE:EN 2/VM:VM 3/GND:GND 47/VIN:VM 48/NSHDN:ENB'], ['U2', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 3/PA0:EN'], ['R1', '499k', R, '1:VM 2:ENB'], ['R2', down, R, '1:ENB 2:GND']]), [['VM', 24, 12, 30]])
  is(e('82k'), 'enable-divider', undefined, '82 kΩ: läuft ab 10 V an'); is(e('33k'), 'enable-divider', 'warn', '33 kΩ: erst ab 22,7 V bei 12 V Eingang')
  const f = (r: string) => schaltung([J('VSYS'), ['U1', 'TPS63802DLAR', 'VSON-10', '10/VIN:VSYS 9/L1:LX1 8/GND:GND 7/L2:LX2 6/VOUT:3V3 4/FB:FB 1/EN:VSYS'], ['L1', '470nH', 'Inductor_SMD:L_4x4', '1:LX1 2:LX2'], ['R1', '511k', R, '1:3V3 2:FB'], ['R2', r, R, '1:FB 2:GND'], ['U2', 'ESP32-C6-MINI-1', 'RF_Module:ESP32-C6-MINI-1', '1/GND:GND 3/3V3:3V3']])
  is(f('91k'), 'fb-range', undefined, '91 kΩ: 3,31 V'); is(f('82k'), 'fb-range', 'warn', '82 kΩ: 3,62 V, erlaubt sind 3,6 V')
}
console.log('Dämpfungsglied an einem Baustein mit eingebauter Endstufe')
{
  const g = (c: string) => volts(schaltung([J('PVCC'), ['U1', 'TPA3118D2', 'HTSSOP-32', '1/PVCC:PVCC 2/GND:GND 3/OUTPL:SW_LP 4/BSPL:BS'], ['C9', '220nF', C, '1:BS 2:SW_LP'], ['L1', '10uH', 'Inductor_SMD:L_7x7', '1:SW_LP 2:SPK'], ['R1', '18', R, '1:SW_LP 2:SN'], ['C1', c, C, '1:SN 2:GND']]), [['PVCC', 24, 20, 25]])
  is(g('330pF 50V'), 'snubber-power', undefined, '330 pF: 78 mW'); is(g('3.3nF 50V'), 'snubber-power', 'warn', '3,3 nF: 0,78 W im 0805')
}
console.log('Gleichrichter zwischen zwei Schienen')
{
  const D2 = (ref: string, typ: string): P => [ref, typ, 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/A1:W1 2/K:VP 3/A2:W2']
  const g = (typ: string) => volts(schaltung([D2('D1', typ), ['D2', typ, 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/A1:VN 2/K:W1 3/A2:VN'], ['D3', typ, 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/A1:VN 2/K:W2 3/A2:VN'], ['T1', 'Trafo', 'Trafo', '1:W1 2:GND 3:W2'], ['J1', 'Klemme', 'TB', '1:VP 2:GND 3:VN']]), [['VP', 35, 27, 40], ['VN', -35, -40, -27]])
  is(g('STPS30H60CT'), 'rectifier-reverse', 'error', '60 V zwischen ±40 V'); is(g('MBR2090CT'), 'rectifier-reverse', 'warn', '90 V: unter 20 % Reserve'); is(g('STPS30150CT'), 'rectifier-reverse', undefined, '150 V')
  // Gemeinsame Anode: Beide Kathoden zählen, nicht nur die erste
  const ca = (k1: string, k2: string) => volts(schaltung([['D2', 'STPS30H60CT', 'Package_TO_SOT_THT:TO-220-3_Vertical', `1/K1:${k1} 2/A:VN 3/K2:${k2}`], ['D1', 'STPS30H60CT', 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/A:W2 2/K:VP'], ['T1', 'Trafo', 'Trafo', '1:W1 2:GND 3:W2'], ['J1', 'Klemme', 'TB', '1:VP 2:GND 3:VN']]), [['VP', 35, 27, 40], ['VN', -35, -40, -27]])
  is(ca('W1', 'W2'), 'rectifier-reverse', 'error', 'gemeinsame Anode, Wechselknoten an der zweiten Kathode'); is(ca('W2', 'W1'), 'rectifier-reverse', 'error', 'an der ersten')
  // Zwei getrennte Dioden im Gehäuse: A1 gehört zu K1, nicht zu K2
  const duo = (a: string) => volts(schaltung([['D2', 'STPS30H60CT', 'TO-247-4', a], ['D1', 'STPS30H60CT', 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/A:W2 2/K:VP'], ['T1', 'Trafo', 'Trafo', '1:W1 2:GND 3:W2'], ['J1', 'Klemme', 'TB', '1:VP 2:GND 3:VN 4:X']]), [['VP', 35, 27, 40], ['VN', -35, -40, -27]])
  is(duo('1/A1:VN 2/K1:W2 3/A2:GND 4/K2:X'), 'rectifier-reverse', 'error', 'getrennte Dioden: A1 zu K1'); is(duo('1/A1:VN 2/K1:X 3/A2:GND 4/K2:W2'), 'rectifier-reverse', undefined, 'getrennte Dioden: A1 gehört nicht zu K2')
  ok(offen(g('XY1'), /Sperrspannung im Gleichrichter – 80 V/), 'unbekannter Typ: Spannung genannt, nicht geprüft')
}
console.log('Vorwiderstand der Z-Diode an der negativen Schiene')
{
  const g = (r: string) => volts(schaltung([['J1', 'Klemme', 'TB', '1:VN 2:GND'], ['R1', r, 'Resistor_SMD:R_1206_3216Metric', '1:VN 2:ZN'], ['D1', 'BZT52C13', 'Diode_SMD:D_SOD-123', '1/K:GND 2/A:ZN']]), [['VN', -35, -40, -27]])
  is(g('4.7k'), 'zener-feed', undefined, '4,7 kΩ: 155 mW im 1206'); is(g('1k'), 'zener-feed', 'warn', '1 kΩ: 729 mW im 1206')
}
console.log('Spannungen um 0 V')
{
  const b = schaltung([J('SW'), ['R1', '1k', R, '1:SW 2:PGND']]), no = (f: () => unknown) => { try { f(); return false } catch { return true } }
  ok(!no(() => volts(b, [['SW', 0, -40, 40]])) && no(() => volts(b, [['SW', 0, 0, 40]])) && !no(() => volts(b, [['PGND', 0]])), 'Schaltknoten ±40 V und 0 V für eine Masse gehen, 0 V mit Bereich nur nach oben nicht')
}
console.log('Kühlkörper')
{
  const row = (n: number, y: number, sink = '') => { const b = schaltung([...Array.from({ length: n }, (_, i): P => [`Q${i + 1}`, 'IRFB4110', 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/G:G 2/D:VM 3/S:OUT'])]); b.footprints.forEach((f, i) => { f.at = { x: 10 + 12 * i, y }; f.pads.forEach(p => { p.type = 'thru' }); if (sink) f.props['Kühlkörper'] = sink }); return b }
  const l = (b: Board) => sinkLikely(b, b.footprints[0]); ok(l(row(3, 4)) && !l(row(2, 4)) && !l(row(3, 30)) && !l(row(3, 4, '2,5 K/W')), 'drei in einer Reihe am Rand: Kühlkörper vermutet, sonst nicht')
  ok(ownSink(row(1, 4, '2,5 K/W').footprints[0]) === 2.5 && ownSink(row(1, 4, 'ja').footprints[0]) === undefined, 'Feld „Kühlkörper" gelesen, ohne Zahl nicht')
}
console.log('Klemmen an Motorphasen sind keine Einspeisung')
{
  const b = volts(schaltung([J('VM'), ['Q1', 'AO3400A', SOT, '1/G:GH 2/S:AUS 3/D:VM'], ['Q2', 'AO3400A', SOT, '1/G:GL 2/S:GND 3/D:AUS'], J('AUS', 'J2')]), [['VM', 24, 12, 30], ['AUS', 24, 0, 30]]), c = limitCtx(b, { volts: netVoltages(b) }), role = (r: string) => powerEntries(c).find(e => e.f.ref === r)?.role
  ok(role('J1') === 'ein' && role('J2') !== 'ein', `J1 speist ein, J2 an der Brückenmitte nicht, auch mit eingetragener Spannung (${role('J1')}, ${role('J2')})`)
}
console.log('CAN: Der Fehler steht am Treiber')
{
  const b = (d: string, r: string) => schaltung([J('+3V3'), ['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 33/PA11:CAN_RX 34/PA12:CAN_TX'], ['U2', 'SN65HVD230', 'SOIC-8', `1/D:${d} 2/GND:GND 3/VCC:+3V3 4/R:${r} 6/CANL:CANL 7/CANH:CANH 8/RS:GND`], ['J2', 'Klemme', 'TB', '1:CANH 2:CANL']])
  const f = alle(b('CAN_RX', 'CAN_TX'), 'pin-function'); ok(f.length === 1 && f[0].severity === 'error' && f[0].refs?.[0] === 'U2', `vertauscht: ${f.map(x => x.title).join(' | ')}`); ok(!alle(b('CAN_TX', 'CAN_RX'), 'pin-function').length, 'richtig: still')
}
console.log('power_thermal urteilt über die engste Stelle')
{
  const l = (j: number) => [{ net: 'A', j, amps: 15 }, { net: 'B', j: 25, amps: 15 }], s = (j: number) => tightJudge(l(j)[0], l(j))
  ok(s(30).state === 'unauffällig' && s(100).state === 'prüfen' && s(437).state === 'zu hoch', '30 / 100 / 437 A/mm²'); ok(/B mit demselben Strom/.test(s(437).why) && !/demselben Strom/.test(s(60).why), 'Vergleich mit dem Schwesternetz ab dem Fünffachen')
}
console.log('Gescheitertes Öffnen')
{
  const s = new Session(), err = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
  const first = err(() => s.openProject({ path: 'C:/gibt/es/nicht.kicad_pcb' })), next = err(() => s.need()); ok(first && /Das letzte Öffnen ist gescheitert: C:\/gibt/.test(next), `ohne Platine nennt der nächste Aufruf den Grund: ${next.slice(0, 160)}`)
  s.openProject({ path: 'demo' }); ok(/Offen bleibt „/.test(err(() => s.openProject({ path: 'C:/gibt/es/nicht.kicad_pcb' }))), 'mit offener Platine sagt die Meldung, dass die alte offen bleibt')
}
if (failed) { console.error(`\n${failed} Prüfungen fehlgeschlagen`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
