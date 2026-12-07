// Bauteildatenbank, Wärmepfade, Kühlkörper und Plausibilitätsprüfung:  npx tsx tests/parts.ts [datei.PcbDoc]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { classify } from '../src/core/packages'
import { findSeed, seedCount } from '../src/core/parts/db'
import { resolvePart, suggestHeatsink, railVoltage, HEATSINKS } from '../src/core/parts/resolve'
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
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
