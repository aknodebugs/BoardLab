// Lücken im Gesamturteil: einzelne große Schalter und Endstufen ohne Angaben, belegt kleine Lasten, Befunde der Simulation, Stromschiene über nur einem Teil der Strecke.
//   npx tsx tests/urteilLuecken.ts
import { copperKey } from '../src/core/quality/kelvin'
import { measuredState } from '../src/core/current/measured'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board } from '../src/core/model'
import { valueCoverage } from '../src/core/quality/coverage'
import { boardRelease } from '../src/core/quality/verdict'
import { rulesOf } from '../src/core/rules'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { stressTest } from '../src/core/quality/stress'
import { Session } from '../src/mcp/session'
import { registerSimTools } from '../src/mcp/simTools'
import { schaltung, type P } from './fixtures/schaltung'
import { zufall } from './fixtures/zufall'

let failed = 0
const ok = (c: unknown, t: string) => { if (c) console.log('  ok  ' + t); else { failed++; console.log('  FEHLER  ' + t) } }
const volts = (b: Board, l: Record<string, number>) => Object.entries(l).reduce((s, [net, v]) => setNetVoltageTool(s, { net, volts: v }).board, b), amps = (b: Board, l: Record<string, number>): Board => ({ ...b, rules: { ...rulesOf(b), netCurrent: { ...rulesOf(b).netCurrent, ...l } } })
const SOT = 'Package_TO_SOT_SMD:SOT-23', R = 'Resistor_SMD:R_0603_1608Metric', TO = 'Package_TO_SOT_THT:TO-220-3_Vertical', J = (r: string, ...n: string[]): P => [r, 'Klemme', 'TB', n.map((x, i) => `${i + 1}:${x}`).join(' ')]
const open = (p: P[], v: Record<string, number> = {}, a: Record<string, number> = {}) => valueCoverage(amps(volts(schaltung(p), v), a)).unjudged, say = (x?: string[]) => x?.join(' und ') ?? 'kein Einwand'
const must = (t: string, p: P[], v?: Record<string, number>, a?: Record<string, number>) => { const x = open(p, v, a); ok(x?.length, `${t}: ${say(x)}`) }, calm = (t: string, p: P[], v?: Record<string, number>, a?: Record<string, number>) => { const x = open(p, v, a); ok(!x, `${t}: ${say(x)}`) }

console.log('Große Leistungsteile ohne Angaben')
{
  const one = (value: string, lib: string, pins = '1/G:G 2/D:OUT 3/S:GND'): P[] => [J('J1', 'VIN', 'GND'), ['Q1', value, lib, pins], J('J2', 'VIN', 'OUT')]
  must('ein Lastschalter IRLB8721', one('IRLB8721', TO)); must('Spannung bekannt, Strom nicht', one('IRLB8721', TO), { VIN: 12, OUT: 12 }); calm('mit Spannung und Strom', one('IRLB8721', TO), { VIN: 12, OUT: 12 }, { VIN: 5, OUT: 5 })
  must('unbekannter Typ im TO-263', one('ZZ90N04', 'Package_TO_SOT_SMD:TO-263-2')); must('ein IGBT', [J('J1', 'DC', 'GND'), ['Q1', 'FGH40N60', 'Package_TO_SOT_THT:TO-247-3_Vertical', '1/G:G1 2/C:OUT 3/E:GND'], J('J2', 'DC', 'OUT')]); must('ein Triac', [J('J1', 'L', 'N'), ['Q1', 'BTA41-600B', TO, '1/MT1:N 2/MT2:LAST 3/G:G'], J('J2', 'L', 'LAST')])
  const amp = (value: string, pins: string, n = 2): P[] => [J('J1', 'PVCC', 'GND'), ['U1', value, 'HTSSOP-32', pins], J('J2', ...['OUTA', 'OUTB'].slice(0, n))]
  must('eine Endstufe', amp('TPA3118D2', '1/PVCC:PVCC 2/GND:GND 3/OUTPL:OUTA 4/OUTNL:OUTB')); must('ein unbekannter Motortreiber', amp('ABC8871', '1/VM:PVCC 2/GND:GND 3/OUT1:OUTA 4/OUT2:OUTB')); calm('dieselbe Endstufe mit Strom und Spannung', amp('TPA3118D2', '1/PVCC:PVCC 2/GND:GND 3/OUTPL:OUTA 4/OUTNL:OUTB'), { PVCC: 24, OUTA: 24, OUTB: 24 }, { PVCC: 4, OUTA: 4, OUTB: 4 })
  calm('Operationsverstärker an einer Klemme', [J('J1', '+5V', 'GND'), ['U1', 'LM358', 'SOIC-8', '8/VCC:+5V 4/GND:GND 1/OUT1:A 7/OUT2:B 2/IN1-:A 6/IN2-:B'], J('J2', 'A', 'B')]); calm('Bustreiber an einer Klemme', [J('J1', '+5V', 'GND'), ['U1', 'MAX3485', 'SOIC-8', '8/VCC:+5V 5/GND:GND 6/A:A 7/B:B 1/RO:RX'], J('J2', 'A', 'B')]); calm('ein unbekannter Transistor im SOT-23', one('XYZ', SOT))
}
console.log('Kleine Schalter mit belegt kleiner Last')
{
  const relay = (n: number, contact = false, diode = true, pins = 'A1/A1:+5V A2/A2:K'): P[] => [J('J1', '+5V', 'GND'), ...Array.from({ length: n }, (_, i) => i + 1).flatMap((i): P[] => [[`Q${i}`, 'AO3400A', SOT, `1/G:G${i} 2/S:GND 3/D:${contact ? `C${i}` : `K${i}`}`], [`K${i}`, 'SRD-05VDC-SL-C', 'Relay', `${pins.replace(/:K$/, `:K${i}`)} 11/COM:C${i} 14/NO:N${i}`], ...(diode ? [[`D${i}`, '1N4148W', 'SOD-123', `1/K:+5V 2/A:K${i}`] as P] : []), J(`J${i + 1}`, `N${i}`, 'GND')])]
  calm('acht Relaisspulen an 5 V', relay(8)); calm('Anschlüsse der Spule ohne Namen, Freilaufdiode darüber', relay(4, false, true, '1:+5V 2:K')); must('ohne Namen und ohne Diode: Spule nicht erkennbar', relay(4, false, false, '1:+5V 2:K')); must('Schalter am Kontakt statt an der Spule', relay(4, true))
  const sens = (src: P[], type = 'AO3401A'): P[] => [...src, ...Array.from({ length: 8 }, (_, i) => i + 1).flatMap((i): P[] => [[`Q${i}`, type, SOT, `1/G:G${i} 2/S:+3V3 3/D:S${i}`], J(`J${i + 1}`, `S${i}`, 'GND')])], ldo: P[] = [J('J1', '+5V', 'GND'), ['U1', 'AP2112K-3.3', 'SOT-23-5', '1/VIN:+5V 2/GND:GND 3/EN:+5V 5/VOUT:+3V3']]
  calm('acht AO3401A hinter einem Regler mit 0,6 A', sens(ldo)); must('acht AO3401A an einer Klemme, Strom offen', sens([J('J1', '+3V3', 'GND')])); calm('dort 0,8 A eingetragen', sens([J('J1', '+3V3', 'GND')]), { '+3V3': 3.3 }, { '+3V3': 0.8 }); must('dort 3,5 A eingetragen: zu viel für einen SOT-23', sens([J('J1', '+3V3', 'GND')]), {}, { '+3V3': 3.5 })
}
console.log('Leistungsbausteine an Art, Anschlüssen und Gehäuse')
{
  const SO8 = 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', two = (u: P, n: string[] = ['A', 'B']): P[] => [J('J1', 'VB', 'GND'), u, J('J2', ...n)]
  for (const [t, u, n] of [['Halbbrücke mit einem Ausgang', ['U1', 'BTS7960B', 'TO-263-7', '7/VS:VB 1/GND:GND 4/OUT:A']], ['Lastschalter mit einem Ausgang, Typ fremd', ['U1', 'XHS5004', 'TO-263-7', '4/VS:VB 1/GND:GND 5/OUT:A']], ['Schrittmotortreiber OA1/OA2', ['U1', 'TMC2209-LA', 'QFN-28', '22/VS:VB 24/OA1:A 26/OA2:B 18/GND:GND']], ['Endstufe ohne Pinnamen', ['U1', 'TPA3110D2', 'HTSSOP-28', '1:VB 2:GND 3:A 4:B']], ['kleine Klasse-D-Endstufe', ['U1', 'PAM8403', SO8, '4/PVDD:VB 1/+OUT_L:A 3/-OUT_L:B 2/PGND:GND']], ['Halbleiterrelais', ['K1', 'G3MB-202P', 'SSR', '1/A1:VB 2/A2:A 3/+:P 4/-:GND']], ['Transistor als U3', ['U3', 'IRFB4110', TO, '1/G:G 2/D:A 3/S:GND']], ['P-Kanal im SO-8', ['Q1', 'AO4407A', SO8, '1/S:VB 2/S:VB 3/S:VB 4/G:G 5/D:A 6/D:A 7/D:A 8/D:A']], ['unbekannter Transistor im SO-8', ['Q1', 'ZZ4410', SO8, '1/S:GND 2/S:GND 3/S:GND 4/G:G 5/D:A 6/D:A 7/D:A 8/D:A']]] as [string, P, string[]?][]) must(t, two(u, n))
  must('elektronische Sicherung', two(['U1', 'TPS25947', 'QFN-10', '1/IN:VB 2/OUT:A 3/GND:GND'], ['A'])); const uln = (...x: P[]): P[] => [J('J1', '+12V', 'GND'), ['U1', 'ULN2003A', 'SOIC-16', '1/IN1:I1 2/IN2:I2 16/OUT1:O1 15/OUT2:O2 8/E:GND 9/COM:+12V'], ...x]
  must('ULN2003A an einer Klemme', uln(J('J2', 'O1', 'O2')), { '+12V': 12 }); calm('ULN2003A an zwei Relaisspulen', uln(['K1', 'SRD-12VDC-SL-C', 'Relay', 'A1/A1:+12V A2/A2:O1'], ['K2', 'SRD-12VDC-SL-C', 'Relay', 'A1/A1:+12V A2/A2:O2']), { '+12V': 12 })
  // Die Art steht im Katalogtext des bestellten Teils
  learnCatalog([{ code: 'C880001', category: 'Motor Driver ICs', descr: '3A 8V~40V SOP-8 Brushed DC Motor Drivers' }, { code: 'C880002', category: 'Operational Amplifier', descr: '1MHz SOIC-8 Operational Amplifier' }])
  const cat = (code: string) => { const b = schaltung(two(['U1', 'QX77', SO8, '1:VB 2:GND 3:A 4:B'])); for (const f of b.footprints) if (f.ref === 'U1') f.props = { ...f.props, 'LCSC Part': code }; return valueCoverage(b).unjudged }
  ok(cat('C880001')?.length, 'Motortreiber laut Katalogtext, Pins ohne Namen'); ok(!cat('C880002'), 'Operationsverstärker laut Katalogtext: kein Einwand'); forgetCatalog()
  for (const [t, u] of [['Operationsverstärker mit VS und OUTA/OUTB', ['U1', 'XOP2134', SO8, '8/VS:VB 4/GND:GND 1/OUTA:A 7/OUTB:B']], ['Schieberegister', ['U1', 'SN74HC595', 'SOIC-16', '16/VCC:VB 8/GND:GND 15/QA:A 1/QB:B']], ['RS232-Wandler', ['U1', 'MAX3232', 'SOIC-16', '16/VCC:VB 15/GND:GND 14/T1OUT:A 7/T2OUT:B']], ['Sensor mit VS und OUT', ['U1', 'TMP36', SOT, '1/VS:VB 2/OUT:A 3/GND:GND']]] as [string, P][]) calm(t, two(u))
}
console.log('Belege für kleine Last, die keine sind')
{
  const three = (f: (i: number) => P[], src: P[] = [J('J1', '+12V', 'GND')]): P[] => [...src, ...[1, 2, 3].flatMap(f)], low = (i: number, ...x: P[]): P[] => [[`Q${i}`, 'AO3400A', SOT, `1/G:G${i} 2/S:GND 3/D:K${i}`], ...x], v = { '+12V': 12 }
  must('2,2 Ω an 12 V: 5,5 A', three(i => low(i, [`R${i}`, '2.2R', 'R_2512', `1:+12V 2:K${i}`])), v); calm('100 Ω an 12 V: 0,12 A', three(i => low(i, [`R${i}`, '100R', 'R_2512', `1:+12V 2:K${i}`])), v); must('100 Ω an einer Schiene ohne bekannte Spannung', three(i => low(i, [`R${i}`, '100R', 'R_2512', `1:VX 2:K${i}`]), [J('J1', 'VX', 'GND')]))
  calm('LED mit 470 Ω', three(i => low(i, [`R${i}`, '470R', R, `1:L${i} 2:K${i}`], [`LED${i}`, 'rot', 'LED_0603', `2/A:+12V 1/K:L${i}`])), v); must('LED-Kette ohne Widerstand', three(i => low(i, [`LED${i}`, 'rot', 'LED_0603', `2/A:+12V 1/K:K${i}`])), v)
  must('Schütz 20 W als K', three(i => low(i, [`K${i}`, 'Schütz 12V 20W', 'Contactor', `A1/A1:+12V A2/A2:K${i}`])), v); must('Motor', three(i => low(i, [`M${i}`, 'Motor 12V', 'Motor', `1:+12V 2:K${i}`])), v)
  const ldo: P[] = [J('J1', '+12V', 'GND'), ['U1', 'AMS1117-5.0', 'SOT-223', '1/GND:GND 2/VO:+5V 3/VI:+12V']], high = (i: number): P[] => [[`Q${i}`, 'AO3401A', SOT, `1/G:G${i} 2/S:+5V 3/D:O${i}`], J(`J${i + 3}`, `O${i}`, 'GND')], w = { '+12V': 12, '+5V': 5 }
  calm('hinter einem Regler mit 1 A', three(high, ldo), w); calm('dazu Diode von der Schiene weg', three(high, [...ldo, ['D9', 'SS34', 'SMA', '2/A:+5V 1/K:VX'], J('J9', 'VX', 'GND')]), w)
  const pfet = (d: string, gate: P[]): P[] => [['Q9', 'AO3401A', SOT, `1/G:G9 2/S:+5V 3/D:${d}`], ...gate, J('J9', d, 'GND')]
  calm('Regler und P-Kanal als Lastschalter mit Pull-up zur Schiene', three(high, [...ldo, ...pfet('V_SENS', [['R9', '10k', R, '1:G9 2:+5V']])]), w)
  for (const [t, x] of [['P-Kanal als ideale Diode von VBUS', pfet('VBUS', [['R9', '10k', R, '1:G9 2:GND']])], ['P-Kanal von VBUS, Gate vom Umschalter', pfet('VBUS', [])], ['P-Kanal von einer USB-Buchse trotz Pull-up', [['Q9', 'AO3401A', SOT, '1/G:G9 2/S:+5V 3/D:VU'], ['R9', '10k', R, '1:G9 2:+5V'], ['J9', 'USB-C', 'USB_C_Receptacle', '1/VBUS:VU 2/GND:GND']]], ['P-Kanal vom Akku', [['Q9', 'AO3401A', SOT, '1/G:G9 2/S:+5V 3/D:VB'], ['BT1', 'LiPo', 'Bat', '1/+:VB 2/-:GND']]], ['Diode von VBUS', [['D9', 'SS54', 'SMC', '1/K:+5V 2/A:VBUS'], J('J9', 'VBUS', 'GND')]], ['zweite Klemme', [J('J9', '+5V', 'GND')]], ['zweite Klemme hinter einer Sicherung', [['F1', '5A', 'Fuse', '1:+5V 2:VF'], J('J9', 'VF', 'GND')]], ['Schalttransistor von einer zweiten Quelle', [['Q9', 'AO3400A', SOT, '1/G:G9 2/S:+5V 3/D:VX'], J('J9', 'VX', 'GND')]], ['Akku', [['BT1', '18650', 'Bat', '1/+:+5V 2/-:GND']]], ['fremder Baustein am Ausgang', [['U9', 'XYZ1', 'QFN-16', '1/OUT:+5V 2/GND:GND 3/IN:VX']]]] as [string, P[]][]) must(`1-A-Regler und ${t}`, three(high, [...ldo, ...x]), w)
}
console.log('Zufallstest: Speisewege und Lastströme')
{
  /** Schalter, die ohne eingetragenen Strom als offen gelten */
  const asked = (p: P[], v: Record<string, number>) => valueCoverage(volts(schaltung(p), v)).power.open.filter(x => /^Q[123]$/.test(x))
  const rnd = zufall(11), pick = <T,>(l: readonly T[]): T => l[Math.floor(rnd() * l.length)], U = 12; let wrong = 0, small = 0, big = 0; const say2 = (t: string) => { if (++wrong <= 5) console.log('  FEHLER  ' + t) }
  /** harmlose Teile an der Schiene und Teile, die sie speisen können; die Wahrheit steht beim Erzeugen fest */
  const calmAt = [(n: string, i: number): P => [`C${i}`, '10uF', 'C_0805', `1:${n} 2:GND`], (n: string, i: number): P => [`R${i}`, '10k', R, `1:${n} 2:X${i}`], (n: string, i: number): P => [`U${i}`, 'STM32G030', 'LQFP-32', `4/VDD:${n} 5/VSS:GND`], (n: string, i: number): P => [`D${i}`, 'SMBJ5.0A', 'SMB', `1/K:${n} 2/A:GND`]]
  const feedAt = [(n: string, i: number): P[] => [[`D${i}`, 'SS54', 'SMC', `1/K:${n} 2/A:Y${i}`]], (n: string, i: number): P[] => [J(`J${i}`, n, 'GND')], (n: string, i: number): P[] => [[`BT${i}`, 'LiPo', 'Bat', `1/+:${n} 2/-:GND`]], (n: string, i: number): P[] => [[`Q${i}`, 'AO3400A', SOT, `1/G:Z${i} 2/S:${n} 3/D:Y${i}`]], (n: string, i: number): P[] => [[`U${i}`, 'FREMD1', 'QFN-16', `1/OUT:${n} 2/GND:GND 3/IN:Y${i}`]]]
  for (let k = 0; k < 250; k++) {
    // Schiene in ein bis drei Abschnitten, verbunden über Ferrit, Sicherung oder 0 Ω
    const nets = ['+5V', 'V5A', 'V5B'].slice(0, 1 + Math.floor(rnd() * 3)), p: P[] = [J('J1', '+12V', 'GND'), ['U1', 'AMS1117-5.0', 'SOT-223', '1/GND:GND 2/VO:+5V 3/VI:+12V']]; let i = 20
    nets.slice(1).forEach((n, j) => p.push(pick([[`FB${j + 1}`, '600R@100MHz', 'L_0805', `1:${nets[j]} 2:${n}`], [`F${j + 1}`, '5A', 'Fuse', `1:${nets[j]} 2:${n}`], [`R${j + 1}`, '0R', R, `1:${nets[j]} 2:${n}`]] as P[])))
    for (let j = Math.floor(rnd() * 4); j > 0; j--) p.push(pick(calmAt)(pick(nets), i++))
    const fed = rnd() < 0.5; if (fed) p.push(...pick(feedAt)(pick(nets), i++))
    const at = pick(nets); for (const q of [1, 2, 3]) p.push([`Q${q}`, 'AO3401A', SOT, `1/G:G${q} 2/S:${at} 3/D:O${q}`], J(`J${q + 1}`, `O${q}`, 'GND'))
    const got = !asked(p, { '+12V': 12, '+5V': 5 }).length; if (fed) big++; else small++
    if (got && fed) say2(`zweite Speisung übersehen: ${p.map(x => `${x[0]} ${x[3]}`).join(' · ')}`); if (!got && !fed) say2(`allein gespeist, trotzdem offen: ${p.map(x => `${x[0]} ${x[3]}`).join(' · ')}`)
  }
  ok(!wrong && small > 60 && big > 60, `${small} Schienen nur am Regler still, ${big} mit zweitem Speiseweg gemeldet`); const was = wrong; let under = 0, over = 0
  for (let k = 0; k < 250; k++) {
    // Lasten an einem Schalter gegen Masse: wahrer Strom aus U/R, Spule höchstens 0,5 W, LED mit Vorwiderstand
    const p: P[] = [J('J1', '+12V', 'GND')], amp: number[] = []
    for (const q of [1, 2, 3]) {
      let a = 0; p.push([`Q${q}`, 'AO3400A', SOT, `1/G:G${q} 2/S:GND 3/D:K${q}`])
      for (let j = 1 + Math.floor(rnd() * 3); j > 0; j--) { const i = `${q}${j}`, o = pick([2.2, 4.7, 10, 22, 47, 150, 1000]), t = Math.floor(rnd() * 3); if (t === 0) { p.push([`R${i}`, `${o}R`, 'R_2512', `1:+12V 2:K${q}`]); a += U / o } else if (t === 1) { p.push([`K${i}`, 'SRD-12VDC-SL-C', 'Relay', `A1/A1:+12V A2/A2:K${q}`]); a += 0.5 / U } else { p.push([`R${i}`, `${o}R`, R, `1:L${i} 2:K${q}`], [`LED${i}`, 'weiß', 'LED_2835', `2/A:+12V 1/K:L${i}`]); a += (U - 3) / o } }
      amp.push(a)
    }
const l = asked(p, { '+12V': U }); amp.forEach((a, j) => { const still = !l.includes(`Q${j + 1}`); if (still && a > 2) say2(`${a.toFixed(1)} A gelten als klein: ${p.map(x => `${x[0]} ${x[1]}`).join(' · ')}`); if (!still && a < 0.3) say2(`${a.toFixed(2)} A gelten als unbekannt`); if (still) under++; else over++ })
  }
  ok(wrong === was && under > 40 && over > 40, `${under + over} Schalter: ${under} still, ${over} gemeldet, keine über 2 A als klein und keine unter 0,3 A als unbekannt`)
}
console.log('Simulation im Gesamturteil')
{
  const s = new Session(), tools = new Map<string, (a: never) => unknown>(); registerSimTools(((name: string, _d: string, _s: object, run: (a: never) => unknown) => { tools.set(name, run) }) as never, s)
  const sim = (a: object, name = 'sim_analyze') => tools.get(name)!({ ...(name === 'sim_analyze' ? { kind: 'findings' } : {}), ...a } as never) as Record<string, unknown>
  const b0 = volts(schaltung([J('J1', '+5V', 'GND'), ['Q1', '2N7002', SOT, '1/G:+5V 2/S:GND 3/D:OUT'], ['R1', '5', 'Resistor_THT:R_Axial_Power_L20.0mm_W6.4mm', '1:+5V 2:OUT'], ['R9', '10k', R, '1:+5V 2:GND']]), { '+5V': 5 }), src = { sources: [{ net: '+5V', volts: 5 }] }
  const lines = (b = s.board!) => { const r = boardRelease(b); return { r, all: [...r.blockers.map(g => `${g.title}: ${g.detail}`), ...r.todo] } }, hot = (x: string[]) => x.find(t => /^Simulation: Q1/.test(t)), stale = (x: string[]) => x.find(t => /Simulation nach der Änderung nicht neu gerechnet/.test(t))
  s.board = b0; const f = sim(src) as { findings: { title: string; state: string }[] }; ok(f.findings.some(x => /Q1.*überlastet|Q1: etwa/.test(x.title)), `Simulation: ${f.findings.map(x => x.title).join(' | ')}`)
  const was = lines(); ok(hot(was.all) && was.r.verdict !== 'bestellfertig', `im Urteil: ${hot(was.all)}`); const b1 = s.board!
  const part = (ref: string, value: string): Board => ({ ...b1, footprints: b1.footprints.map(x => x.ref === ref ? { ...x, value } : x) }), less = lines(part('R1', '1k')); ok(stale(less.all) && !hot(less.all), `Lastwiderstand geändert: ${stale(less.all)}`)
  ok(stale(lines(part('Q1', 'AO3400A')).all), 'anderer Transistor: nicht neu gerechnet'); ok(hot(lines({ ...b1, footprints: b1.footprints.map(x => ({ ...x, at: { x: x.at.x + 1, y: x.at.y } })) }).all), 'nur verschoben: gilt weiter'); ok(hot(lines(part('R9', '10k')).all), 'nichts am Teil geändert: gilt weiter')
  ok(!lines({ ...b1, footprints: b1.footprints.filter(x => x.ref !== 'Q1') }).all.some(t => /Simulation/.test(t) && /Q1/.test(t)), 'Teil entfernt: erledigt')
  s.board = part('R1', '1k'); sim(src); ok(!lines().all.some(t => /Simulation.*Q1/.test(t)), 'mit 1 kΩ neu gerechnet: erledigt')
  s.board = b1; sim({ ...src, auto_sources: false, sources: [] }); ok(hot(lines().all), 'ohne die Quelle gerechnet: bleibt stehen')
  s.board = b1; sim({ nets: ['OUT'], ...src }, 'sim_run'); ok(hot(lines().all), 'sim_run mit denselben Angaben: bleibt zu heiß')
  s.board = b0; const t = sim({ sources: [{ net: '+5V', volts: 12 }] }); ok(/Versuch/.test(String(t.in_verdict)) && !hot(lines().all), `Versuch mit 12 V am 5-V-Netz zählt nicht, und die Antwort sagt es: ${t.in_verdict}`)
  // Last am Ausgang: Der Wert entscheidet, nicht nur das Netz
  const o0 = volts(schaltung([J('J1', '+12V', 'GND'), ['Q2', 'AO3401A', SOT, '1/G:GND 2/S:+12V 3/D:O2'], J('J3', 'O2', 'GND')]), { '+12V': 12 }), load = (amp: number) => ({ loads: [{ net: 'O2', amp }] }), at6 = (b = s.board!) => lines(b).all.some(t => /^Simulation: Q2: Drainstrom/.test(t)), old6 = (b = s.board!) => lines(b).all.some(t => /nicht neu gerechnet.*Q2: Drainstrom/.test(t))
  s.board = o0; sim(load(6)); const six = s.board!; ok(at6(), '6 A Last: im Urteil'); const mild = sim(load(0.01)); ok(at6() && /^Versuch/.test(String(mild.in_verdict)), `danach 0,01 A: bleibt, ${mild.in_verdict}`); ok(!('in_verdict' in sim(load(7))) && at6(), '7 A: strenger, weiter im Urteil')
  s.board = six; const soft = sim({ ...load(6), sources: [{ net: '+12V', volts: 12, series_ohm: 10 }] }); ok(at6() && /^Versuch/.test(String(soft.in_verdict)), `gleiche Last, Quelle mit 10 Ω Innenwiderstand: bleibt, ${String(soft.in_verdict).slice(0, 90)}`); s.board = six; sim({ ...load(6), ic_loads: false }); ok(at6(), 'Bausteine ohne Strom gerechnet: bleibt')
  s.board = amps(six, { O2: 6 }); const off = sim(load(0.01)); ok(at6() && /^Versuch/.test(String(off.in_verdict)), '6 A eingetragen, mit 0,01 A gerechnet: Versuch'); s.board = amps(six, { O2: 1 }); ok(old6() && !at6(), '1 A eingetragen: nicht neu gerechnet'); sim(load(1)); ok(!at6() && !old6(), 'mit 1 A neu gerechnet: erledigt')
  ok(stale(lines(volts(b1, { '+5V': 12 })).all), 'Netz auf 12 V gestellt: nicht neu gerechnet')
  // Zufällige Folge von Rechnungen, Einträgen und Lasten. Unabhängig mitgeführt: die größte Last, zu der noch keine gültige neue Rechnung vorliegt
  { const rnd = zufall(5), MAX = 4; let bad = 0, n = 0
    for (let k = 0; k < 12; k++) { s.board = o0; let entry: number | undefined, worst = 0
      for (let j = 0; j < 7; j++) {
        if (rnd() < 0.3) { entry = [0.5, 2, 5, 8][Math.floor(rnd() * 4)]; s.board = amps(s.board!, { O2: entry }) }
        const a = entry !== undefined && rnd() < 0.5 ? entry : [0.01, 0.5, 2, 5, 8][Math.floor(rnd() * 5)]; sim(load(a))
        if (entry === undefined || a === entry) { const gone = a >= worst || entry !== undefined && worst !== entry; if (gone) worst = a > MAX ? a : 0; else if (a > MAX && !worst) worst = a }
        n++; if ((at6() || old6()) !== worst > 0) { bad++; if (bad < 4) console.log(`  FEHLER  Folge ${k}.${j}: Last ${a} A, eingetragen ${entry}, erwartet ${worst}`) }
      } }
    ok(!bad, `${n} Schritte mit wechselnden Lasten: Der Befund geht nur mit gleicher, strengerer oder eingetragener Last`) }
  const back = loadProject(saveProject(b1)) as unknown as { board?: Board }; ok(hot(lines(back.board ?? back as unknown as Board).all), 'nach Speichern und Öffnen noch da')
}
console.log('Stromschiene über nur einem Teil der Strecke')
{
  /** 65 mm Bahn mit 4 mm, Schiene 12 × 3 mm von a bis z */
  const state = (a: number, z: number, w = 4) => {
    const b = schaltung([['X1', 'M5', 'TH-4', '1:PGND 2:PGND'], ['X2', 'M5', 'TH-4', '1:PGND 2:PGND'], ['CU1', 'Stromschiene PGND Cu 12 × 3 × 70 mm', 'Schiene', '1:PGND 2:PGND']]), n = b.nets.indexOf('PGND'), put = (ref: string, l: number[]) => b.footprints.find(f => f.ref === ref)!.pads.forEach((p, i) => { p.type = 'thru'; p.drill = { d: 1.5 } as never; p.layers = ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask']; p.size = { x: 4, y: 4 }; p.at = { x: l[i], y: 20 } })
    put('X1', [5, 5]); put('X2', [70, 70]); put('CU1', [a, z]); for (let x = 5; x < 70; x += 5) b.tracks.push({ layer: 'F.Cu', a: { x, y: 20 }, b: { x: x + 5, y: 20 }, w, net: n })
    const y = amps(b, { PGND: 80 }); return measuredState({ ...y, measured: { copper: [{ net: 'PGND', amps: 80, j: 320, layer: 'F.Cu', x: 50, y: 20, key: copperKey(y, n) }], parts: [] } })
  }
  const part = state(5, 30), all = state(5, 70), mid = state(30, 70); ok(part.gates.length === 1 && !part.open.some(t => /Stromschiene/.test(t)), `Schiene von 5 bis 30 mm: ${part.gates[0]?.detail.slice(0, 80) ?? 'entschuldigt'}`); ok(mid.gates.length === 1, 'Schiene von 30 bis 70 mm: sperrt'); ok(!all.gates.length && all.open.some(t => /CU1/.test(t)), 'Schiene über die ganze Strecke: nicht geprüft, sperrt nicht')
}
console.log('Belastungsprobe: Mindeststrom ist kein Beleg')
{
  // Der Transceiver ist der einzige bekannte Verbraucher; was an der Klemme hängt, weiß niemand
  const reg = (...x: P[]) => volts(schaltung([J('J1', 'VIN', 'GND'), ['U1', 'AMS1117-5.0', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', '1/GND:GND 2/VO:+5V 3/VI:VIN'], ['U2', 'MAX3485', 'SOIC-8', '8/VCC:+5V 5/GND:GND 6/A:A 7/B:B'], ...x]), { VIN: 6.5, '+5V': 5 })
  const heat = (b: Board) => stressTest(b).probes.filter(p => /Temperatur/.test(p.title)), tell = (l: ReturnType<typeof heat>) => l.map(p => `${p.state}, ${p.title}`).join(' | '), plug = heat(reg(J('J2', '+5V', 'GND')))
  ok(plug.length && !plug.some(p => p.state === 'hält' && p.refs.includes('U1')) && !plug.some(p => p.state === 'hält' && /übrigen/.test(p.title)) && plug.some(p => p.state === 'nicht geprüft' && p.refs.includes('U1')), `offene Klemme an +5V: ${tell(plug)}`)
  const known = heat(amps(reg(J('J2', '+5V', 'GND')), { '+5V': 0.02 })); ok(known.some(p => p.state === 'hält' && p.refs.includes('U1')), `0,02 A eingetragen: ${tell(known)}`)
}
console.log(failed ? `${failed} Prüfungen fehlgeschlagen` : 'alle Prüfungen bestanden'); process.exit(failed ? 1 : 0)
