// Meldungen an Leistungsplatinen, die es nur bei einem wirklichen Mangel geben darf: Stromanteil am Messwiderstand, Hals am schmalen Anschluss,
// Stromschiene als Bauteil, Masse eines Steuersteckers, Kanalart, Reserve ohne Spitzen, Größen im Wertfeld, Speisung aus einem Lader.
//   npx tsx tests/leistungsmeldungen.ts
import { netCurrents, trackLoads } from '../src/core/current/ampacity'
import { drawAmps } from '../src/core/current/loadPath'
import { barAmps, busBars, shareOf } from '../src/core/current/viaShare'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { checkOrderedPart } from '../src/core/export/orderedPart'
import type { Board, Footprint, Track } from '../src/core/model'
import { classify } from '../src/core/packages'
import { soundness } from '../src/core/quality/sound'
import { designReview } from '../src/core/review/review'
import { padRoles } from '../src/core/review/voltages'
import { rulesOf } from '../src/core/rules'
import { ercCheck } from '../src/core/schematic/erc'
import { autoPowers } from '../src/core/thermal/autoPower'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric', SOT = 'Package_TO_SOT_SMD:SOT-23', J = (net: string, ref = 'J1'): P => [ref, 'Klemme', 'TerminalBlock', `1:${net} 2:GND`]
const volts = (b: Board, l: [string, number, number?, number?][]) => l.reduce((s, [net, v, min, max]) => setNetVoltageTool(s, { net, volts: v, ...(min !== undefined ? { min, max } : {}) }).board, b)
const at = (b: Board, ref: string, num: string) => b.footprints.find(f => f.ref === ref)!.pads.find(p => p.num === num)!.at
const sev = (b: Board, rule: string) => designReview(b).filter(f => f.rule === rule).map(f => f.severity).join()

console.log('Parallele Messwiderstände teilen den Strom nach ihrem Leitwert')
{
  const b = (r2: string) => schaltung([J('IN'), ['RS1', '1mΩ', 'Resistor_SMD:R_2512_6332Metric', '1:SRC 2:GND'], ['RS2', r2, 'Resistor_SMD:R_2512_6332Metric', '1:SRC 2:GND'], ['Q1', 'IPT007N06N', 'TOLL', '1/G:G 2/S:SRC 3/D:IN']], { SRC: 60 })
  const w = (r2: string) => { const x = b(r2), r = autoPowers({ board: x, pkgs: new Map(x.footprints.map(f => [f.ref, classify(f)])), currents: netCurrents(x) } as never); return ['RS1', 'RS2'].map(n => r.find(p => p.ref === n)?.w ?? 0) }
  const un = w('0.5mΩ'), eq = w('1mΩ'), near = (a: number, c: number) => Math.abs(a - c) < 0.02 * c
  ok(near(un[0], 20 ** 2 * 1e-3) && near(un[1], 40 ** 2 * 0.5e-3), `1 mΩ und 0,5 mΩ an 60 A: 20 A und 40 A → ${un.map(x => x.toFixed(2)).join(' W, ')} W`); ok(near(eq[0], 0.9) && near(eq[1], 0.9), 'gleiche Werte: je die Hälfte, wie bisher')
}
console.log('Hals am schmalen Anschluss')
{
  /** Bahn von einem 0,35-mm-Anschluss bis zur 1,3-mm-Bahn: len mm lang */
  const neck = (len: number, amps: number, padW = 0.35, plane?: (x: number, y: number) => { x0: number; x1: number }) => {
    const b = schaltung([['U1', 'TPA3118D2', 'HTSSOP-32', '1/OUT:SW 2/GND:GND'], ['L1', '10uH 5A', 'L', '1:SW 2:OUT'], J('OUT')], { SW: amps }), n = b.nets.indexOf('SW'), p = b.footprints[0].pads[0], q = b.footprints[1].pads[0]; p.size = { x: padW, y: 1.7 }; q.size = { x: 3, y: 3 }
    q.at = { x: p.at.x + len + 6, y: p.at.y + 6 }; const m = { x: p.at.x + len, y: p.at.y }, k = { x: q.at.x, y: m.y }
    b.tracks.push(...([[p.at, m, 0.35], [m, k, 1.3], [k, q.at, 1.3]] as const).map(([a, c, w]): Track => ({ layer: 'F.Cu', a, b: c, w, net: n }))); if (plane) { const { x0, x1 } = plane(p.at.x, len), y = p.at.y; b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; b.zones.push({ net: b.nets.indexOf('GND'), layer: 'In1.Cu', filled: true, polys: [[{ x: x0, y: y - 4 }, { x: x1, y: y - 4 }, { x: x1, y: y + 4 }, { x: x0, y: y + 4 }]] } as never) }
    return trackLoads(b).find(l => l.name === 'SW')!
  }
  ok(!neck(2.2, 2.7).weak.length, 'gerechnet unter 10 K und nicht schmaler als der Anschluss: nicht zu schmal'); ok(neck(5, 2.7).weak.length > 0, '5 mm lang, über 10 K: gemeldet'); ok(neck(3.1, 2.7, 2).weak.length > 0, 'breiter Anschluss, schmale Bahn: gemeldet')
  ok(neck(3.3, 2.7).weak.length > 0 && !neck(3.3, 2.7, 0.35, (x, l) => ({ x0: x - 2, x1: x + l + 2 })).weak.length, 'Massefläche auf der Nachbarlage kühlt den Hals: nicht mehr zu schmal'); ok(neck(3.3, 2.7, 0.35, (x, l) => ({ x0: x - 2, x1: x + l - 0.5 })).weak.length > 0, 'Fläche reicht nicht unter den ganzen Hals: gemeldet')
}
console.log('Stromschiene: nur als Bauteil, das den Strom trägt')
{
  ok([[12, 2, 108], [15, 3, 162], [20, 5, 274], [30, 10, 573]].every(([w, t, a]) => Math.abs(barAmps(w, t) / 1.29 / a - 1) < 0.02), 'Formel trifft die Tabelle der DIN 43671 auf 2 %')
  /** Zwei Klemmen an w mm Kupfer, 40 A oder amps; bar: Wert der Schiene darüber, to: ihr zweites Ende sitzt an der Klemme (1) oder mitten auf der Strecke (0,5) */
  const b = (w: number, o: { bar?: string; to?: number; text?: string; amps?: number; bom?: boolean; dnp?: boolean } = {}) => {
    const x = schaltung([['X1', 'M5', 'TH-4', '1:PGND 2:PGND'], ['X2', 'M5', 'TH-4', '1:PGND 2:PGND'], ...(o.bar ? [['CU1', o.bar, 'Schiene', '1:PGND 2:PGND'] as P] : [])]), n = x.nets.indexOf('PGND'), put = (ref: string, l: number[]) => x.footprints.find(f => f.ref === ref)?.pads.forEach((p, i) => { p.type = 'thru'; p.drill = { d: 1.5 } as never; p.layers = ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask']; p.size = { x: 4, y: 4 }; p.at = { x: l[i], y: 20 } })
    put('X1', [10, 15]); put('X2', [80, 85]); put('CU1', [12.5, 12.5 + 70 * (o.to ?? 1)]); for (const f of x.footprints) if (f.ref === 'CU1') { f.excludeFromBom = o.bom === false; f.dnp = !!o.dnp }
    x.tracks.push({ layer: 'F.Cu', a: { x: 10, y: 20 }, b: { x: 47.5, y: 20 }, w, net: n }, { layer: 'F.Cu', a: { x: 47.5, y: 20 }, b: { x: 85, y: 20 }, w, net: n }); if (o.text) x.texts.push({ text: o.text, at: { x: 40, y: 25 }, size: 1, rot: 0, layer: 'F.SilkS' } as never)
    x.rules = { ...rulesOf(x), netCurrent: { PGND: o.amps ?? 40 } }; return x
  }
  const weak = (x: Board) => trackLoads(x).find(l => l.name === 'PGND')!.weak.length, cu = 'Stromschiene PGND Cu 12 × 3 × 80 mm', risk = (x: Board) => soundness(x, designReview(x)).risks.find(r => /Stromschiene/.test(r.key))
  ok(weak(b(3)) > 0, 'ohne Schiene: zu schmal'); ok(weak(b(3, { text: 'STROMSCHIENE PGND  Cu 12 x 3' })) > 0, 'Schiene nur im Aufdruck: bleibt zu schmal'); ok(!weak(b(3, { bar: cu })), 'Schiene als Bauteil von Klemme zu Klemme: genug')
  ok(weak(b(3, { bar: cu, to: 0.5 })) > 0, 'Schiene endet auf halber Strecke: der Rest bleibt zu schmal'); ok(weak(b(3, { bar: 'Stromschiene PGND' })) > 0, 'Querschnitt nicht angegeben: zählt nicht'); ok(weak(b(3, { bar: cu, dnp: true })) > 0, 'nicht bestückt: zählt nicht')
  ok(busBars(b(3, { bar: cu, amps: 170 }), b(3).nets.indexOf('PGND'), 170).length === 1 && weak(b(3, { bar: cu, amps: 180 })) > 0, '12 × 3 mm: 170 A trägt sie, 180 A nicht mehr')
  ok(!risk(b(3, { bar: cu })), 'steht in der Stückliste: kein eigener Punkt'); const out = risk(b(3, { bar: cu, bom: false })); ok(out?.single, `fehlt in der Stückliste: ${out?.text}`); ok(!risk(b(60, { bar: cu, bom: false })), 'Kupfer reicht auch ohne sie: nichts')
}
console.log('Fläche mit schmaler Lücke daneben: Der Strom jenseits der Lücke gehört nicht zum Hals')
{
  const b = schaltung([J('BUS'), J('BUS', 'J2')], { BUS: 20 }), n = b.nets.indexOf('BUS'), g = b.nets.indexOf('GND'); b.footprints.forEach((f, i) => { f.pads[0].at = { x: i ? 75 : 5, y: 20 }; f.pads[0].size = { x: 3, y: 30 }; f.pads[1].at = { x: 5 + i * 70, y: 55 } })
  const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
  // breite Fläche oben (y 5 bis 34) und ein 0,8 mm schmaler Streifen darunter, 0,3 mm getrennt
  b.zones.push({ net: n, layer: 'F.Cu', filled: true, polys: [box(4, 5, 76, 34), box(4, 34.3, 76, 35.1)] } as never); b.tracks.push({ layer: 'F.Cu', a: { x: 30, y: 34.7 }, b: { x: 50, y: 34.7 }, w: 0.5, net: n }); void g
  const s = shareOf(b, n, 20, netCurrents(b), 0.018), u = s?.tracks.get(b.tracks.length - 1) ?? 0; ok(!!s && u < 1, `0,8-mm-Streifen neben 29 mm Fläche an 20 A: Auslastung ${u.toFixed(2)}`)
}
console.log('Masseklemme eines Steuersteckers')
{
  const a = (b: Board, ref: string, num: string) => { const f = b.footprints.find(x => x.ref === ref)!; for (const [i, p] of f.pads.entries()) { p.type = 'thru'; p.at = { x: 5 + 5.08 * i, y: f.at.y } } return drawAmps(b, f, padRoles(b, f), f.pads.find(p => p.num === num)!) }
  const rem = schaltung([['J5', 'Klemme', 'TerminalBlock', '1:REM 2:GND'], ['R1', '10k', R, '1:REM 2:B1'], ['Q1', 'MMBT5551', SOT, '1/B:B1 2/E:GND 3/C:X']]), sup = schaltung([['J5', 'Klemme', 'TerminalBlock', '1:VIN 2:GND'], ['U1', 'XYZ9999', 'QFN', '1/VIN:VIN 2/GND:GND']])
  ok(a(rem, 'J5', '2') < 0.2, `neben einem Steuereingang mit 10 kΩ: ${a(rem, 'J5', '2').toFixed(3)} A`); ok(a(sup, 'J5', '2') >= 20, 'neben der Versorgung eines Bausteins ohne Datenblatt: volle Klemme'); ok(a(rem, 'J5', '1') >= 20, 'am Steuereingang selbst bleibt die Klemme die Grenze')
}
console.log('Kanalart, Kapazität und Reserve')
{
  const pol = (v: string) => volts(schaltung([J('VIN'), ['Q1', v, SOT, '1/G:G 2/S:VOUT 3/D:VIN'], ['R1', '100k', R, '1:G 2:GND'], J('VOUT', 'J2')]), [['VIN', 12], ['VOUT', 12]])
  const un = pol('XYZP99'), risk = soundness(un, designReview(un)).risks.find(r => /Kanalart/.test(r.key)); ok(sev(un, 'fet-channel') === 'info' && risk?.single, `unbekannter Typ: ${sev(un, 'fet-channel') || 'still'}, offener Punkt: ${risk?.text.slice(0, 80)}`); ok(/error|warn/.test(sev(pol('AO3400A'), 'fet-channel')), 'N-Kanal als Verpolschutz bleibt ein Fehler')
  const cap = (typ: string) => schaltung([J('+24V'), ['U1', typ, 'SOIC-8', '1/BOOT:BST 2/VIN:+24V 3/EN:+24V 5/FB:FB 7/GND:GND 8/SW:SW'], ['L1', '10uH 5A', 'L', '1:SW 2:+5V'], ['C1', '10uF 50V X5R', 'Capacitor_SMD:C_0805_2012Metric', '1:+24V 2:GND']])
  ok(sev(cap('TPS54360B'), 'mlcc-dc-bias') === 'warn', 'Mindestkapazität bekannt und verfehlt: Warnung'); ok(sev(cap('XYZ-REG'), 'mlcc-dc-bias') !== 'warn', 'Mindestkapazität nicht hinterlegt: Hinweis')
  const bjt = (load: P) => volts(schaltung([J('+36V'), ['Q1', 'MMBT3904', SOT, '1/B:B 2/E:GND 3/C:COL'], load, ['R2', '10k', R, '1:B 2:GND']]), [['+36V', 36]])
  const calm = volts(schaltung([J('+36V', 'J9'), ['R1', '10k', R, '1:+36V 2:COL'], ['Q1', 'MMBT3904', SOT, '1/B:B 2/E:GND 3/C:COL'], ['R2', '10k', R, '1:B 2:GND']]), [['+36V', 36], ['COL', 36]]), coil = volts(bjt(['K1', 'Relais 36V', 'Relay', '1:+36V 2:COL']), [['COL', 36]])
  ok(sev(calm, 'derate-vce') === 'info', `36 von 40 V an einem Pull-up: ${sev(calm, 'derate-vce') || 'still'}`); ok(/warn|error/.test(sev(coil, 'derate-vce')), `dieselben 36 V an einer Spule: ${sev(coil, 'derate-vce')}`)
  // Sicherung, Ferrit, Verpolschutz und kleiner Widerstand halten Spitzen der Zuleitung nicht ab: Dahinter gilt dieselbe Reserve wie an der Klemme
  const behind = (x?: [string, string, string]) => volts(schaltung([J(x ? '+28V' : 'VSYS', 'J9'), ...(x ? [[x[0], x[1], x[2], x[0][0] === 'D' ? '1/K:VSYS 2/A:+28V' : '1:+28V 2:VSYS'] as P] : []), ['Q1', 'AO3400A', SOT, '1/G:G 2/S:GND 3/D:VSYS'], ['R2', '10k', R, '1:G 2:GND']]), [...(x ? [['+28V', 28] as [string, number]] : []), ['VSYS', 28]])
  for (const [what, x] of [['an der Klemme', undefined], ['Sicherung', ['F1', '1A', 'Fuse:Fuse_1206']], ['Ferrit', ['FB1', '600R@100MHz', 'Inductor_SMD:L_0805']], ['Verpolschutz', ['D1', 'SS34', 'Diode_SMD:D_SMA']], ['0,1 Ω', ['R1', '0.1', R]]] as [string, [string, string, string] | undefined][]) ok(sev(behind(x), 'derate-vds') === 'warn', `28 V an 30 V, ${what}: ${sev(behind(x), 'derate-vds') || 'still'}`)
  ok(sev(behind(['R1', '10k', R]), 'derate-vds') !== 'warn', 'hinter 10 kΩ: keine Warnung')
}
console.log('Größe im Wertfeld und Speisung aus dem Lader')
{
  const x = (value: string, mpn: string, descr: string) => { const b = schaltung([['X1', value, 'Crystal_SMD_3225', '1:XI 2:GND 3:XO 4:GND']]); return checkOrderedPart(b, b.footprints[0], { code: 'C9002', mpn, category: 'Crystals', package: 'SMD3225-4P', descr } as never).issues.map(i => i.kind + ' ' + i.text) }
  ok(!x('32MHz', 'X322532MSB4SI', '32MHz 12pF ±10ppm').some(t => /^mpn/.test(t)), '„32MHz“ ist keine Teilenummer'); ok(x('32MHz', 'X322516MLB4SI', '16MHz 12pF').some(t => /auf der Platine, bestellt/.test(t)), '16 MHz statt 32 MHz bleibt gemeldet'); ok(x('ABM8W32', 'X322532MSB4SI', '32MHz').some(t => /^mpn/.test(t)), 'Teilenummer im Wertfeld wird weiter verglichen')
  const pin = (ref: string, num: string, type: string, name: string) => ({ ref, num, name, type, at: { x: 0, y: 0 } }), src = (name: string, type: string) => ercCheck([{ name: 'VSYS', pins: [pin('U5', '10', type, name), pin('U6', '10', 'power_in', 'VIN'), pin('C1', '1', 'passive', '1')] }]).some(i => /keine Quelle/.test(i.text))
  ok(!src('OUT', 'power_in'), 'Versorgungspin OUT speist'); ok(src('VDD', 'power_in'), 'Versorgungspin VDD speist nicht: Netz ohne Quelle')
}
if (failed) { console.error(`\n${failed} Prüfungen fehlgeschlagen`); process.exit(1) }
