// Bauteildatenbank, Wärmepfade, Kühlkörper und Plausibilitätsprüfung:  npx tsx tests/parts.ts [datei.PcbDoc]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { classify } from '../src/core/packages'
import { findSeed, seedCount } from '../src/core/parts/db'
import { capRating, ohmOf, resolvePart, suggestHeatsink, railVoltage, HEATSINKS } from '../src/core/parts/resolve'
import { mainsAdvice } from '../src/core/calc/clearance'
import { parseOhms } from '../src/core/export/passiveValues'
import { partChecks } from '../src/core/parts/partChecks'
import { simulateThermal, defaultThermalSettings } from '../src/core/thermal/solver'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }

console.log(`Datenbank: ${seedCount} Einträge`)
ok(findSeed('IRF4905')?.channel === 'P' && findSeed('irf 4905')?.rthJA === 62, 'IRF4905 als P-Kanal mit RθJA 62 K/W erkannt')
ok(findSeed('BC547')?.polarity === 'NPN' && findSeed('BC557B')?.polarity === 'PNP', 'BC547 / BC557 erkannt')
ok(findSeed('AMS1117-3.3')?.cls === 'ldo' && findSeed('LM7805CT')?.vinMax === 35 && findSeed('78L05')?.ioutMax === 0.1, 'Linearregler erkannt (1117, 7805, 78L05)')
ok(findSeed('K7805-1000R3')?.cls === 'switcher' && findSeed('IRM-30-12')?.cls === 'psu', 'Schaltregler-Modul und Netzteil erkannt')
ok(findSeed('ESP32-C3 SuperMini')?.mpn === 'ESP32-C3-Modul' && findSeed('ESP32 DevKit V1')?.mpn === 'ESP32-Modul', 'ESP32-Varianten unterschieden')
ok(findSeed('10k') === undefined && findSeed('100nF') === undefined && findSeed('Taster') === undefined, 'Passive Werte werden nicht fälschlich als Halbleiter erkannt')
ok(railVoltage('+12V') === 12 && railVoltage('3V3') === 3.3 && railVoltage('+3.3V') === 3.3 && railVoltage('VCC_5V') === 5 && railVoltage('GND') === 0 && railVoltage('NetR3_1') === undefined && railVoltage('230V_AC') === undefined, 'Schienenspannung aus Netznamen')

// ---------- Demo: Platinenpfad mit Datenblattwerten ----------
const demo = importKicadPcb(demoKicadPcb(), 'Demo')
const pk = new Map(demo.footprints.map(f => [f.ref, classify(f)]))
const fp = (ref: string) => demo.footprints.find(f => f.ref === ref)!
const q1 = resolvePart(fp('Q1'), pk.get('Q1')!)
ok(q1.source === 'eingebaut' && q1.path === 'board' && Math.abs(q1.rb - 2.05) < 0.01 && q1.tMax === 175, `Q1 IRLR7843: Platinenpfad, Rθ ${q1.rb} K/W, Tj max ${q1.tMax} °C`)
const u2 = resolvePart(fp('U2'), pk.get('U2')!)
ok(u2.data?.cls === 'ldo' && u2.rb === 16, `U2 AMS1117: RθJC + Lötstelle = ${u2.rb} K/W`)
const r1 = resolvePart(fp('R1'), pk.get('R1')!)
ok(r1.cls === 'resistor' && r1.ratedPower === 2 && r1.tMax === 155, `R1: Nennleistung ${r1.ratedPower} W aus dem Wert, Grenze ${r1.tMax} °C`)
ok(resolvePart(fp('R2'), pk.get('R2')!).ratedPower === 0.1, 'R2 (0603): 0,1 W aus der Baugröße')
ok(resolvePart(fp('C1'), pk.get('C1')!).ratedVoltage === 25, 'C1: 25 V Spannungsfestigkeit aus dem Wert')
const own = resolvePart(fp('Q1'), pk.get('Q1')!, { IRLR7843: { rthJB: 5, tjMax: 150 } })
ok(own.source === 'eigene' && own.rb === 5 && own.tMax === 150, 'Eigene Bibliothek überschreibt Datenbankwerte')
{
  const checks = partChecks(demo, pk, {}, { R1: 0.9, R2: 0.2 })
  ok(checks.some(c => c.severity === 'error' && /R2: Widerstand überlastet/.test(c.title)), 'überlasteter Widerstand wird gemeldet')
  ok(!checks.some(c => /R1/.test(c.title)), 'R1 mit 45 % Auslastung bleibt unauffällig')
  ok(!checks.some(c => /MOSFET|Spannungsfestigkeit|Eingangsspannung/.test(c.title)), 'keine Fehlalarme bei korrekter Beschaltung: ' + checks.map(c => c.title).join(' | '))
}
{
  // Fehlerfälle nachstellen: Elko mit zu geringer Spannungsfestigkeit, P-Kanal statt N-Kanal, Regler über Uein max
  const bad = importKicadPcb(demoKicadPcb().replace('220µF 25V', '220µF 10V').replace(/IRLR7843/, 'IRF4905').replace('"+12V"', '"+24V"').replaceAll('"+12V"', '"+24V"').replace('"SENSE"', '"GND"').replaceAll('"SENSE"', '"GND"'), 'Fehler')
  const pkb = new Map(bad.footprints.map(f => [f.ref, classify(f)]))
  const checks = partChecks(bad, pkb, {}, {})
  for (const c of checks) console.log(`     [${c.severity}] ${c.title} – ${c.detail}`)
  ok(checks.some(c => c.severity === 'error' && /C1.*Spannungsfestigkeit/.test(c.title)), 'Elko 10 V an 24 V → Fehler')
  ok(checks.some(c => /Q1.*P-Kanal-MOSFET mit Source an Masse/.test(c.title)), 'P-Kanal-MOSFET an N-Kanal-Position → Warnung')
  ok(!checks.some(c => /Q2/.test(c.title) && /Source/.test(c.title)), 'korrekter N-Kanal-MOSFET Q2 bleibt unauffällig')
  ok(checks.some(c => c.severity === 'error' && /U2.*Eingangsspannung/.test(c.title)), 'AMS1117 an 24 V → Fehler')
}

// ---------- Luftpfad und Kühlkörper am echten Board ----------
for (const file of process.argv.slice(2)) {
  console.log(`\n=== ${basename(file)}`)
  const b = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  const pkm = new Map(b.footprints.map(f => [f.ref, classify(f)]))
  const res = (ref: string, sink?: string) => resolvePart(b.footprints.find(f => f.ref === ref)!, pkm.get(ref)!, {}, sink)
  for (const ref of ['Q5', 'Q1', 'MOD1', 'PS1', 'U1', 'R1', 'C1']) { const r = res(ref); console.log(`  ${ref.padEnd(5)} ${(r.data?.mpn ?? '–').padEnd(16)} ${r.source.padEnd(10)} ${r.path.padEnd(5)} rb ${r.rb.toFixed(1).padStart(7)}  ra ${Number.isFinite(r.ra) ? r.ra.toFixed(1) : '∞'}  Tmax ${r.tMax}  Kühlkörper: ${r.sinkFits ?? '–'}`) }
  const q5 = res('Q5')
  ok(q5.path === 'air' && q5.rthJA === 62 && q5.sinkFits === 'to220', 'Q5 IRF4905 stehend: Luftpfad mit RθJA 62 K/W')
  const run = (sink?: string) => {
    const r = res('Q5', sink)
    return simulateThermal(b, [{ ref: 'Q5', power: 2, rb: r.rb, ra: r.ra, tMax: r.tMax }], { ...defaultThermalSettings, frames: 8 }).parts[0]
  }
  const free = run()
  console.log(`  Q5 mit 2 W frei: Tj ${free.steadyJunction.toFixed(1)} °C (Datenblatt-Rechnung 25 + 2·62 = 149 °C), ${free.toBoard.toFixed(2)} W in die Platine, Platine darunter ${free.steadyBoard.toFixed(1)} °C`)
  ok(free.steadyJunction > 125 && free.steadyJunction < 152, 'Tj ohne Kühlkörper nahe der Datenblatt-Rechnung')
  ok(free.toBoard > 0.1 && free.toBoard < 0.5, 'nur ein kleiner Teil der Wärme geht in die Platine')
  const sug = suggestHeatsink(q5, 2, 25, free.steadyBoard)!
  console.log(`  Vorschlag: ${sug.sink.name} (${sug.sink.rth} K/W) → erwartet ${sug.tj.toFixed(0)} °C, ausreichend: ${sug.enough}`)
  const cooled = run(sug.sink.id)
  console.log(`  Q5 mit Kühlkörper: Tj ${cooled.steadyJunction.toFixed(1)} °C`)
  ok(sug.enough && cooled.steadyJunction < free.steadyJunction - 40 && Math.abs(cooled.steadyJunction - sug.tj) < 6, 'Kühlkörper senkt Tj wie vorhergesagt')
  ok(run(HEATSINKS.find(h => h.id === 'to220-xl')!.id).steadyJunction < cooled.steadyJunction + 0.01, 'größerer Kühlkörper ist nie schlechter')
  const checks = partChecks(b, pkm, {}, {})
  console.log('  Bauteilprüfung:', checks.length ? '' : 'keine Auffälligkeiten')
  for (const c of checks) console.log(`     [${c.severity}] ${c.title} – ${c.detail}`)
}
// ---------------------------------------------------------------- Grenzwerte am richtigen Anschluss
{
  type P = [ref: string, value: string, lib: string, pads: [num: string, net: string, pin?: string][]]
  const check = (parts: P[]) => {
    const nets = ['', ...new Set(parts.flatMap(q => q[3].map(x => x[1])))]
    const x = importBoard('p.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) ${nets.map((n, i) => `(net ${i} "${n}")`).join(' ')}
      ${parts.map(([ref, value, lib, pads], i) => `(footprint "${lib}" (layer "F.Cu") (at ${10 + i * 12} 20) (property "Reference" "${ref}") (property "Value" "${value}") (attr smd) ${pads.map(([num, net], k) => `(pad "${num}" smd rect (at ${(k % 4) * 1.27} ${Math.floor(k / 4) * 5}) (size 0.6 1.2) (layers "F.Cu") (net ${nets.indexOf(net)} "${net}"))`).join(' ')})`).join('\n')}
      (gr_rect (start 0 0) (end 90 40) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
    for (const [ref, , , pads] of parts) for (const [num, , pin] of pads) if (pin) for (const q of x.footprints.find(f => f.ref === ref)!.pads) if (q.num === num) q.pin = pin
    return partChecks(x, new Map(x.footprints.map(f => [f.ref, classify(f)])), {}, {})
  }
  const has = (l: ReturnType<typeof check>, sev: string, re: RegExp) => l.some(f => f.severity === sev && re.test(f.title))
  const SO8 = 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', TO92 = 'Package_TO_SOT_THT:TO-92_Inline', TO220 = 'Package_TO_SOT_THT:TO-220-3_Vertical', S236 = 'Package_TO_SOT_SMD:SOT-23-6', S238 = 'Package_TO_SOT_SMD:SOT-23-8'

  console.log('Messverstärker und Gate-Treiber: Versorgung und Messeingang getrennt')
  const ina = (vs: string, bus: string, lib = SO8): P[] => [['U1', 'INA219', lib, lib === SO8 ? [['1', 'GND'], ['2', 'GND'], ['3', 'SDA'], ['4', 'SCL'], ['5', vs], ['6', 'GND'], ['7', bus], ['8', bus]] : [['1', bus], ['2', bus], ['3', 'GND'], ['4', vs], ['5', 'SCL'], ['6', 'SDA'], ['7', 'GND'], ['8', 'GND']]]]
  ok(has(check(ina('+12V', '+12V')), 'error', /Versorgungsspannung überschritten/), 'INA219 mit VS an 12 V: Fehler (höchstens 5,5 V)')
  ok(!check(ina('+3V3', '+24V')).length && !check(ina('+3V3', '+24V', S238)).length, 'INA219 an 3,3 V misst 24 V: in Ordnung, SOIC-8 und SOT-23-8')
  ok(has(check(ina('+3V3', '+48V')), 'error', /Messspannung überschritten/), 'INA219 mit 48 V am Messeingang: Fehler (höchstens 26 V)')
  ok(has(check([['U1', 'INA226', 'Fremd:MODUL', [['1', '+3V3'], ['2', '+24V'], ['3', 'GND']]]]), 'info', /nicht geprüft/), 'INA226 ohne erkennbare Pins: „nicht geprüft" statt Fehler oder Schweigen')
  const drv = (vcc: string): P[] => [['U1', 'IR2104S', SO8, [['1', vcc], ['2', 'IN'], ['3', 'SD'], ['4', 'GND'], ['5', 'LO'], ['6', '+48V'], ['7', 'HO'], ['8', 'BOOT']]]]
  ok(has(check(drv('+24V')), 'error', /Versorgungsspannung überschritten/) && !check(drv('+12V')).length, 'IR2104: VCC an 24 V Fehler (höchstens 20 V), an 12 V mit 48 V auf der oberen Seite in Ordnung')
  const mcu: P[] = [['U1', 'STM32F103', 'Package_QFP:LQFP-48', [['1', '+3V3'], ['2', '+5V'], ['3', 'GND']]], ['C1', '100nF', 'Capacitor_SMD:C_0402_1005Metric', [['1', '+3V3'], ['2', 'GND']]]]
  ok(has(check(mcu), 'warn', /Signal mit 5 V/) && !has(check(mcu), 'error', /./), 'STM32 an 3,3 V mit 5-V-Signal: Hinweis auf 5-V-feste Pins, kein Fehler')
  ok(has(check([['U1', 'STM32F103', 'Package_QFP:LQFP-48', [['1', '+5V', 'VDD'], ['3', 'GND', 'VSS']]]]), 'error', /Versorgungsspannung überschritten/), 'STM32 mit VDD an 5 V: Fehler')

  console.log('Transistor-Belegung nach Datenblatt')
  // 2N7000 im TO-92: S G D. Als Schalter nach Masse: Source an GND, Drain an +12V-Last
  ok(!check([['Q1', '2N7000', TO92, [['1', 'GND'], ['2', 'G'], ['3', '+12V']]]]).length, '2N7000 (S G D) richtig herum: kein Befund')
  ok(has(check([['Q1', '2N7000', TO92, [['1', '+12V'], ['2', 'G'], ['3', 'GND']]]]), 'warn', /Source liegt höher als Drain/), '2N7000 verdreht: Source höher als Drain')
  ok(!check([['Q1', 'BS170', TO92, [['1', '+12V'], ['2', 'G'], ['3', 'GND']]]]).length && has(check([['Q1', 'BS170', TO92, [['1', 'GND'], ['2', 'G'], ['3', '+12V']]]]), 'warn', /Source liegt höher/), 'BS170 (D G S): richtig und verdreht unterschieden')
  const so8 = (s: string, d: string): P[] => [['Q1', 'AO4407A', SO8, [['1', s], ['2', s], ['3', s], ['4', 'G'], ['5', d], ['6', d], ['7', d], ['8', d]]]]
  ok(!check(so8('+12V', '+5V')).length && has(check(so8('+5V', '+12V')), 'warn', /Drain liegt höher als Source/), 'AO4407A im SO-8 (S S S G D D D D): richtig und verdreht unterschieden')
  ok(!check([['Q1', 'IRLML6402', 'Package_TO_SOT_SMD:SOT-23', [['1', 'G'], ['2', '+5V'], ['3', 'LAST']]]]).length && has(check([['Q1', 'IRLML6402', 'Package_TO_SOT_SMD:SOT-23', [['1', 'G'], ['2', '+24V'], ['3', 'LAST']]]]), 'error', /Drain-Source/), 'P-Kanal 20 V schaltet 24 V: Fehler, auch wenn die Lastseite keine bekannte Spannung hat')

  console.log('Regler und Operationsverstärker')
  const neg = (v: string): P[] => [['U1', 'LM7905', TO220, [['1', 'GND'], ['2', v], ['3', 'VNEG']]]]
  ok(has(check(neg('-40V')), 'error', /Eingangsspannung überschritten/) && !check(neg('-12V')).length, 'LM7905 an −40 V: Fehler (35 V), an −12 V in Ordnung')
  ok(has(check([['U1', 'LM337', TO220, [['1', 'ADJ'], ['2', '-48V'], ['3', 'VNEG']]]]), 'error', /Eingangsspannung überschritten/), 'LM337 an −48 V: Fehler (40 V)')
  const op = (p2: string, n2: string): P[] => [['U1', 'LM358', SO8, [['1', 'O1', 'OUT'], ['4', n2, 'V-'], ['8', p2, 'V+']]]]
  ok(has(check(op('+18V', '-18V')), 'error', /Versorgungsspannung überschritten/) && !check(op('+12V', '-12V')).length, 'LM358 an ±18 V = 36 V: Fehler (32 V); an ±12 V in Ordnung')
  const boost: P[] = [['U1', 'MT3608', S236, [['1', 'SWN'], ['2', 'GND'], ['3', 'FB'], ['4', '+5V'], ['5', '+5V'], ['6', 'NC']]], ['L1', '22uH', 'Inductor_SMD:L_0805', [['1', '+5V'], ['2', 'SWN']]], ['D1', 'SS34', 'Diode_SMD:D_SMA', [['1', '+28V'], ['2', 'SWN']]]]
  ok(!check(boost).some(f => /U1/.test(f.title)), 'MT3608 von 5 V auf 28 V: Die Ausgangsspannung zählt nicht als Eingangsspannung')
  ok(!check([['U1', 'RT9013-33', 'Package_TO_SOT_SMD:SOT-23-5', [['1', '+5V', 'VIN'], ['2', 'GND', 'GND'], ['3', '+5V', 'EN'], ['5', '+3V3', 'VOUT']]]]).length, '5,5-V-Regler an 5 V: vorgesehener Betrieb, keine Warnung')

  console.log('Datenbank')
  ok(findSeed('M7')?.vrrm === 1000 && findSeed('US1M')?.mpn === 'US1M' && findSeed('X1') === undefined, 'M7 wird gefunden, US1M ist die schnelle Diode')
  ok(findSeed('1N4001')?.vrrm === 50 && findSeed('SS16')?.vrrm === 60 && findSeed('BC546B')?.vceMax === 65 && findSeed('MCP1703-5002')?.vinMax === 16, 'Grenze nach Endziffer: 1N4001 50 V, SS16 60 V, BC546 65 V, MCP1703 16 V')
  ok(findSeed('MT3608')?.vinMax === 24 && findSeed('MT3608L')?.mpn === 'MT3608L' && findSeed('MT3608L')?.vinMax === undefined, 'MT3608L ist ein eigener Typ ohne ungeklärte Grenze')
  ok(!!findSeed('INA219')?.src && !!findSeed('TPS54360BDDA')?.src && findSeed('TLV75733PDBVR')?.vinMax === 5.5, 'neue Grenzwerte mit Datenblatt als Quelle')

  console.log('Texte: Netznamen, Kondensatorspannung, Netzspannungshinweis')
  ok(railVoltage('+3,3V') === 3.3 && railVoltage('+5,0V') === 5 && railVoltage('+1,2V') === 1.2 && railVoltage('-12V') === -12, 'Dezimalkomma im Netznamen')
  ok(railVoltage('5V_PG') === undefined && railVoltage('EN1V8') === undefined && railVoltage('5V_VIN') === undefined && railVoltage('VCC_5V') === 5 && railVoltage('5V_USB') === 5, 'Steuerleitungen nennen eine Schiene nur')
  const c = (value: string, props: Record<string, string> = {}) => capRating({ ref: 'C1', value, props })
  ok(c('10µF/16V') === 16 && c('2,2 µF 6,3V') === 6.3 && c('100n 1kV') === 1000 && c('100n', { Voltage: '50V' }) === 50 && c('100n') === undefined, 'Nennspannung: Wertfeld, Feld „Voltage", 1 kV; sonst keine')
  ok(parseOhms('0603') === undefined && parseOhms('10 кОм') === 10e3 && parseOhms('285') === 285 && ohmOf({ ref: 'R1', value: '103', props: {} }) === 10e3 && ohmOf({ ref: 'R1', value: '285', props: {} }) === undefined, 'Rechner und Prüfungen lesen Werte gleich: Baugröße 0603 ist kein Wert, „10 кОм" schon; Aufdruck 103 sind am Bauteil 10 kΩ, 285 bleibt mehrdeutig')
  ok(ohmOf({ ref: 'R10', value: 'R10', props: {} }) === undefined && ohmOf({ ref: 'R1', value: 'R1', props: { Resistance: '4k7' } }) === 4700, 'Wertfeld wiederholt nur den Bauteilnamen: kein Wert bzw. der aus dem Datenfeld')
  ok(mainsAdvice(-230, false).length > 0 && mainsAdvice(-400, false).length === 2 && mainsAdvice(-48, false).length === 0, '−230 V und −400 V Gleichspannung: derselbe Hinweis wie bei positiver Spannung')
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
