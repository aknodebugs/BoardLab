// Strompfade ganzer Entwürfe: Strommessung mit Last, LED-Streifen an 5 V, Akku über dem Strom des Zellenschutzes, trockene Kontakte, Motorstrom:
//   npx tsx tests/strompfad.ts
import { stressTest } from '../src/core/quality/stress'
import { releaseState } from '../src/core/quality/release'
import { driverTemp, uvloOn } from '../src/core/design/modules'
import { lowsideFet, NFETS } from '../src/core/design/loads'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planDesign, type DesignPlan } from '../src/core/design/plan'
import { parseRequirements, type Requirements } from '../src/core/design/requirements'
import { BAT_FUSES, batFuseFor, DRV8871, GUARD_A, motorDriver, UVLO } from '../src/core/design/modules'
import { buckHvBlock } from '../src/core/design/entry'
import { briefing, catalogAnswer } from '../src/core/design/questions'
import { isolatedSides } from '../src/core/design/isolation'
import { runDrc } from '../src/core/drc'
import { Session } from '../src/mcp/session'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { rulesOf } from '../src/core/rules'
import { viaClusters } from '../src/core/edit/route/viaCluster'
import { viaCurrent } from '../src/core/current/ampacity'
import type { Board, Track, Via } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
process.env.BOARDLAB_LIB = resolve(process.argv[2] ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..', 'resources', 'grundbibliothek'))
const P = (t: string, more: Partial<Requirements> = {}) => { const q = parseRequirements(t); return { ...q, plan: planDesign({ ...q.req, ...more }) } }
/** Netze eines Bausteins mit den Namen im Entwurf */
const netsOf = (p: DesignPlan, id: string) => { const b = p.blocks.find(x => x.block.id === id); return new Map(b?.block.nets.map(n => [b.rename[n.name] ?? n.name, n.pins]) ?? []) }
const has = (p: DesignPlan, id: string) => p.blocks.some(b => b.block.id === id)

console.log('Strommessung')
{
  const m = P('Strommessung bis 10 A bei 12 V mit INA219 und ESP32-C3'), c = m.plan.netCurrents, out = netsOf(m.plan, 'j_sense')
  ok(m.req.senseCurrent === 10 && ['VIN_RAW', 'VIN_S', 'VIN', 'GND'].every(n => c[n] >= 10) && out.has('VIN') && out.has('GND'), '10 A: eigene Lastklemme hinter dem Messwiderstand, der Strom gilt für den ganzen Weg')
  ok(P('Strommessung bis 15 A bei 12 V mit ESP32-C3').plan.blocking.some(t => /Strommessung: 15 A/.test(t)), '15 A trägt der Messwiderstand nicht: gesperrt')
  const l = P('ESP32-S3 mit Strommessung an 24 V und 2 Lastausgängen je 2 A')
  ok(l.req.senseCurrent === undefined && !has(l.plan, 'j_sense') && l.plan.netCurrents.VIN_S >= 4, 'mit Lastausgängen: keine zweite Klemme, gemessen wird deren Strom')
}
console.log('Kupfer im Strompfad')
{
  const b = P('Regler 24 V auf 5 V, 3,5 A, Klemme').plan
  ok(b.netCurrents.SW === 3.5, 'Schaltknoten des Reglers führt den Spulenstrom, nicht 0,2 mm Signalbahn')
  const i = P('Strommessung INA226 bis 10 A bei 12 V mit ESP32-S3')
  ok(i.plan.warnings.some(t => /Gewünscht ist der INA226, eingesetzt wird der INA219/.test(t)) && i.req.name === 'Strommessung INA226', 'anderer Messbaustein als gewünscht wird gesagt')
  // 10 A wechseln die Lage auf einer 3,6-mm-Bahn: Gruppe statt eines Vias
  const via: Via = { at: { x: 10, y: 10 }, d: 1.5, drill: 1, net: 1 }, tr = (layer: string, x: number, w: number): Track => ({ layer, a: { x: 10, y: 10 }, b: { x, y: 10 }, w, net: 1 })
  const board = (w: number): Board => { const e = emptyBoard('x'); return { ...e, nets: ['', 'VIN'], tracks: [tr('F.Cu', 20, w), tr('B.Cu', 0, w)], vias: [via], rules: { ...rulesOf(e), netCurrent: { VIN: 10 } } } }
  const many = viaClusters(board(3.6), new Set()).vias, cap = many.reduce((s, v) => s + viaCurrent(v.drill), 0)
  ok(many.length > 1 && cap >= 10 && many.every(v => Math.hypot(v.at.x - 10, v.at.y - 10) + v.d / 2 <= 1.8 + 1e-6), `10 A: ${many.length} Vias (${cap.toFixed(1)} A) ganz innerhalb der 3,6-mm-Bahn`)
  ok(viaClusters(board(1), new Set()).vias.length === 1 && viaClusters(board(3.6), new Set([1])).vias.length === 1, 'schmale Bahn oder Flächennetz: unverändert')
}
console.log('LED-Streifen an 5 V')
{
  const a = P('ESP32-S3 mit WS2812B Streifen, 5 A, Versorgung 12 V'), b = P('ESP32-S3 mit WS2812B Streifen, 5 A, Netzteil 5 V')
  ok(a.req.pixelCurrent === 5 && a.plan.blocking.some(t => /^LED-Streifen: 5 A/.test(t)), '5 A über den Regler: gesperrt statt still kleiner gebaut')
  ok(!b.plan.blocking.length && b.plan.netCurrents.VIN >= 5 && !has(b.plan, 'buck5v'), '5 A am 5-V-Netzteil: gebaut, ohne Regler im Weg')
  const r = catalogAnswer(a.req, 'exit.led', 'Netzteil 5 V: der Strom geht direkt zum Streifen (bis 10 A)')
  ok(!!r?.understood && !planDesign(r.req).blocking.length, 'Ausweg „Netzteil 5 V" löst die Sperre')
  const open = parseRequirements('LED-Streifen WS2812B mit ESP32-S3'), q = briefing(open.req, open.known, 'LED-Streifen WS2812B mit ESP32-S3').questions.find(x => x.field === 'power')
  ok(q?.suggest === 'Netzteil 5 V', `adressierbarer Streifen: Vorschlag ${q?.suggest}`)
  ok(parseRequirements('ESP32 WS2812B Streifen').req.counts.pixel === undefined, '„ESP32 WS2812B" sind nicht 32 LEDs')
  const d = buckHvBlock(5).parts.find(p => p.key === 'D')!
  // Freilaufdiode bei 24 V → 5 V und 3,5 A: 79 % der Zeit, Uf höchstens 0,53 V, 60 K/W auf kleinster Kupferfläche
  const dT = (1 - 5 / 24) * 3.5 * 0.53 * 60
  ok(d.value === 'SBR8U60P5' && 60 + dT < 150, `Diode des 3,5-A-Reglers: höchstens ${dT.toFixed(0)} K über der Umgebung, auch bei 60 °C unter 150 °C`)
}
console.log('Akku über dem Strom des DW01A')
{
  const p = P('ESP32-C3 am Akku mit 1 Lastausgang 3 A').plan, bb = netsOf(p, 'buckboost3v3'), f = p.blocks.find(b => b.block.id === 'bat_fuse')
  ok(!has(p, 'bat_guard') && !!f && netsOf(p, 'j_bat').has('V_BAT_IN') && netsOf(p, 'bat_rev').has('V_BAT_RAW') && !netsOf(p, 'j_bat').has('V_BAT_RAW'), `${p.netCurrents.VBAT} A: ${f?.block.parts[0].value} zwischen Akkuklemme und Verpolschutz`)
  ok(bb.get('BB_EN')?.join() === 'U.EN' && netsOf(p, 'bat_watch').get('BB_EN')?.join() === 'U.~{RESET},RH.2' && netsOf(p, 'bat_watch').has('VSYS_BAT') && !bb.get('VSYS_BAT')?.includes('U.EN') && UVLO.lo >= 2.8, 'Spannungswächter MAX809S schaltet den Regler unter 2,93 V ab')
  const small = P('Akku-Sensor mit ESP32-C3, LiPo').plan
  ok(has(small, 'bat_guard') && !has(small, 'bat_fuse') && !netsOf(small, 'buckboost3v3').has('BB_EN') && small.netCurrents.VBAT <= GUARD_A, 'kleiner Strom: weiter DW01A, kein zweiter Wächter')
  ok(BAT_FUSES.every(x => batFuseFor(x.amps * 0.75) === x) && batFuseFor(12) === undefined, 'Sicherung dauernd höchstens zu 75 % ausgelastet')
  const drone = P('Drohne mit ESP32-S3, 4 kleine Bürstenmotoren, Akku', { board: { frame: { motor: 8.5 } } }).plan
  ok(!has(drone, 'bat_fuse') && drone.warnings.some(t => /^Akkuleitung absichern: Schmelzsicherung/.test(t)), 'Drohnenrahmen: Sicherung gehört in die Akkuleitung und steht als offener Punkt da')
}
console.log('Eingänge')
{
  const w = 'ESP32-C3 an 24 V mit 2 Endschaltern', dry = P(w, { inputKind: 'dry' }).plan, sig = P(w, { inputKind: 'signal' }).plan
  ok([...netsOf(dry, 'j_di').keys()].join() === 'DI_FUSED,DI1_IN,DI2_IN,GND' && netsOf(dry, 'di_feed').has('VIN') && !netsOf(dry, 'input').has('DI_COM'), 'trockener Kontakt: Speisung, Eingänge und Masse an einer Klemme')
  ok(netsOf(sig, 'j_di').has('DI_COM') && !netsOf(sig, 'j_di').has('GND') && !has(sig, 'di_feed'), 'fremde Signale: weiter getrennt mit eigenem Bezug')
  ok(P('ESP32-S3 an 24 V mit 8 potentialfreien Kontakteingängen', { inputKind: 'dry', extras: ['inputs'], counts: { led: 0, load: 0, motor: 0, input: 8 } }).plan.blocks.filter(b => /^j_di/.test(b.block.id)).length === 2, '8 Kontakte: zwei Klemmen, jede mit Speisung und Masse')
  const q = parseRequirements(w), g = briefing(q.req, q.known, w).effective.get('eingang.art')
  ok(/^trockene Kontakte/.test(g ?? '') && parseRequirements('ESP32-S3 mit 4 SPS-Eingängen 24 V').req.inputKind === 'signal', 'Endschalter im Wunsch: trockener Kontakt ohne Rückfrage; SPS: getrennt')
}
console.log('Motoren, Busse')
{
  ok(motorDriver(10.8, 13.2, true, 2, 1.5) === 'drv8871' && motorDriver(10.8, 13.2, true, 2) === 'vnh5019' && motorDriver(10.8, 13.2, true, 2.5, 1) === 'vnh5019' && motorDriver(21.6, 26.4, true, 2, 1.5) === 'drv8871', `bis ${DRV8871.peak} A Anlaufstrom und 1,5 A dauernd DRV8871, darüber VNH5019`)
  const m = P('ESP32-S3 mit 2 Motoren, USB').plan, pull = netsOf(m, 'mot_pull')
  ok(pull.has('MOT_FAULT') && pull.has('+3V3'), 'Fehlermeldung des DRV8833 mit Pull-up auf der Platine')
  ok(P('ESP32-S3 mit CAN und RS-485 an 12 V').plan.blocks.filter(b => b.block.id === 'busprotect').length === 2, 'CAN und RS-485 bekommen ihre TVS von selbst')
}
console.log('Motorstrom: dauernd oder beim Anlaufen')
{
  const drv = (t: string) => { const p = parseRequirements(t), d = planDesign(p.req); return { r: p.req, d, ids: d.blocks.map(b => b.block.id).filter(x => /^motor/.test(x)).join(), ask: briefing(p.req, p.known, t).questions.map(q => q.field) } }
  for (const t of ['2 A Dauerstrom', '1,8 A Nennstrom', 'dauernd 2 A']) { const x = drv(`ESP32-S3 an 12 V mit 2 DC-Motoren, ${t}`); ok(x.ids === 'motor_big,motor_big' && x.r.motorRun === x.r.motorCurrent && !x.ask.includes('motor.strom'), `${t}: VNH5019, nie der DRV8871`) }
  const peak = drv('ESP32-S3 an 12 V mit 2 Motoren je 2 A Anlaufstrom'); ok(peak.ids === 'motor_hv,motor_hv' && peak.r.motorPeak === 2, '2 A Anlaufstrom: DRV8871')
  const both = drv('ESP32-S3 an 12 V, 2 Motoren, Nennstrom 1,2 A, Blockierstrom 5 A'); ok(both.r.motorRun === 1.2 && both.r.motorPeak === 5 && both.r.motorCurrent === 5, 'beide Zahlen getrennt gelesen')
  const open = drv('ESP32-S3 an 12 V mit 2 Motoren je 2 A'); ok(open.ask.includes('motor.strom') && open.ids === 'motor_big,motor_big' && /gerechnet als Dauerstrom/.test(open.d.decisions.find(d => d.topic === 'Motoren')!.why), 'nur „2 A": gefragt, bis dahin als Dauerstrom gerechnet')
  const hv = drv('ESP32-S3 an 24 V mit 2 Motoren je 2 A'), as = (a: string) => planDesign(catalogAnswer(hv.r, 'motor.strom', a)!.req)
  ok(hv.d.blocking.length > 0 && hv.ask.includes('motor.strom') && !hv.ask.includes('exit.motor') && as('nur beim Anlaufen oder Blockieren').blocking.length === 0 && as('dauernd (Nennstrom)').blocking.length > 0, '24 V, 2 A: als Anlaufstrom baubar, dauernd gesperrt')
  ok(driverTemp('drv8871', 1.5) <= 130 && driverTemp('drv8871', 2) > 150 && driverTemp('drv8833', 1.5, 2) > 130 && driverTemp('drv8833', 1.5) <= 130 && driverTemp('vnh5019', 8) <= 130, 'gerechnete Temperaturen: 20 K Reserve entscheidet')
  ok(drv('ESP32-S3 an 9 V mit 2 Motoren 6 V je 1,5 A dauernd').ids === 'motor_1,motor_1', '2 × 1,5 A dauernd: je Motor ein eigener DRV8833')
}
console.log('Lastschalter nach Temperatur')
ok(NFETS.small.amps === 2 && NFETS.small60.amps === 0.5 && lowsideFet(13.2, 2).type === 'AO3400A' && lowsideFet(13.2, 2.5).type === 'IRLR3636' && lowsideFet(4.2, 3, 3) === NFETS.pair, 'SOT-23 dauernd bis 2 A, darüber DPAK; an einer Zelle zwei parallel statt eines Treibers unter 4,5 V')
{
  const p = P('ESP32-C3 am LiPo-Akku mit 1 Lastausgang 3 A').plan, n = netsOf(p, 'lowside')
  ok(n.get('LOAD1_N')?.includes('Q2.D') === true && n.get('GND')?.includes('Q2.S') === true && !p.blocking.length, 'zweiter MOSFET liegt wirklich parallel')
  ok(planDesign(parseRequirements('ESP32-C3 am LiPo-Akku mit 1 Lastausgang 5 A').req).blocking.some(b => /etwa 4 A/.test(b)), '5 A aus einer Zelle: gesperrt mit Grenze 4 A')
  ok(netsOf(p, 'bat_watch').get('BB_EN')?.includes('RH.2') === true && uvloOn() > 3.5 && uvloOn() < 3.65 && p.warnings.some(w => /startet erst wieder über rund 3,57 V/.test(w)), 'Spannungswächter: Hysterese bis 3,57 V, steht in den Hinweisen')
}
console.log('Diode am Regler: Sperrstrom')
ok(['ESP32-S3 mit 24-V-Netzteil und 5-V-Ausgang 3 A', 'ESP32 mit WS2812 Streifen 3 A und 24-V-Netzteil'].every(t => { const p = planDesign(parseRequirements(t).req); return !p.blocking.length && p.blocks.some(b => b.block.id === 'buck5v' && b.block.parts.some(q => /^TPS54360/.test(q.value))) }), '24 auf 5 V mit 3 A: aus gewöhnlichen Wünschen baubar')
ok([...netsOf(planDesign(parseRequirements('ESP32-S3 mit 24-V-Netzteil und 5-V-Ausgang 3 A').req), 'j_out').keys()].join() === '+5V,GND', 'der 5-V-Ausgang hat eine Klemme, auch neben einem Controller')
console.log('Fertige Regler (ESC)')
{
  const t = 'Drohne mit ESP32-S3 und 4 ESC, bürstenlose Motoren, 3S LiPo', q = parseRequirements(t), a = catalogAnswer(q.req, 'drohne.motor', 'Bürstenlose Motoren mit fertigen Reglern (ESC)')!.req, p = planDesign(a)
  ok(a.esc === 4 && !p.blocking.length && [1, 2, 3, 4].every(k => [...netsOf(p, `j_esc${k}`).keys()].join() === `ESC${k},GND`) && p.gpio.filter(g => /^ESC\d$/.test(g.signal)).length === 4, '4 Stecker mit Signal und Masse, 5 V offen, 4 PWM-Pins')
  ok(!has(p, 'motor_ls') && p.decisions.some(d => /nicht über die Platine verteilt/.test(d.risks.join())), 'kein Motorstrom über die Platine, und das steht da')
  const b = planDesign(catalogAnswer(a, 'esc.bec', 'BEC von ESC 1 (5 V) versorgt die Platine')!.req)
  ok(!has(b, 'pwr_in') && netsOf(b, 'j_esc1').get('VIN_RAW')?.join() === 'J.2' && !netsOf(b, 'j_esc2').has('VIN_RAW') && has(b, 'revpol') && !b.blocking.length, 'BEC als Quelle: nur ESC 1 speist, hinter TVS und Verpolschutz')
}
console.log('Gebaut')
for (const [t, more] of [['Strommessung bis 10 A bei 12 V mit INA219 und ESP32-C3', {}], ['ESP32-C3 an 24 V mit 2 Endschaltern reed', {}], ['ESP32-C3 am Akku mit 1 Lastausgang 3 A', {}], ['Regler 24 V auf 5 V, 3,5 A, Klemme', {}], ['ESP32-S3 mit 24-V-Netzteil und 5-V-Ausgang 3 A', {}], ['ESP32 an 12 V, Pumpe 3 A dauernd', {}], ['Drohne mit ESP32-S3 und 4 ESC, bürstenlose Motoren, 3S LiPo', {}]] as [string, object][]) {
  const s = new Session(), r = s.buildDesign({ text: t, approval: 'decide', ...more }) as unknown as { routing: { open_after: number } }
  const e = runDrc(s.board!).violations.filter(v => v.severity === 'error').map(v => v.text)
  ok(r.routing.open_after === 0 && !e.length, `${t}: ${r.routing.open_after} offen, ${e.length} Fehler ${e.slice(0, 2).join(' | ')}`)
  if (/reed/.test(t)) ok(!isolatedSides(s.board!).some(x => x.kind === 'input'), 'trockene Kontakte: keine Trennung vorgetäuscht')
  if (/Pumpe/.test(t)) { const x = stressTest(s.board!).probes; ok(s.board!.footprints.some(f => f.value === 'IRLR3636') && !x.some(p => p.tight || p.state === 'hält nicht'), 'Pumpe 3 A: DPAK, keine Temperatur an der Grenze') }
  if (/^Regler/.test(t)) ok(releaseState(s.board!).todo.some(x => /Temperatur von D\d knapp/.test(x)), 'knappe Temperatur steht in den offenen Punkten der Freigabe')
  if (/^Regler|Ausgang 3 A/.test(t)) { const bad = stressTest(s.board!).probes.filter(p => p.state === 'hält nicht'); ok(!bad.length && s.board!.copperThickness?.['F.Cu'] === 0.07, `${t}: 70 µm Kupfer, Belastungsprobe hält (${bad.map(p => p.how).join(' ') || 'keine Überschreitung'})`) }
  if (/10 A/.test(t)) ok(s.board!.copperThickness?.['F.Cu'] === 0.07, '10 A: 70 µm Kupfer')
}
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
