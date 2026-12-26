// Anschlüsse für Anlagen und Bedienung (core/design/io.ts): Rechnung gegen die Grenzen der Controller, Belegung, Not-Aus ohne Firmware, Absagen, Wortlaut.
//   npx tsx tests/io.ts
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { availableControllers, controllerSpec } from '../src/core/design/controllers'
import { anaDivider, anaFeedBlock, anaInBlock, encoderBlock, estopBlock, estopGateBlock, FAN_A, fan4Block, IO_IDS, ntcOhm, ntcPull, STEPPERS, stepperBlock, type AnaRange, type StepperType } from '../src/core/design/io'
import { countsInText } from '../src/core/design/built'
import { planDesign } from '../src/core/design/plan'
import { parseRequirements } from '../src/core/design/requirements'
import type { CircuitBlock } from '../src/core/schematic/blocks'
import { finishBoard } from '../src/core/design/finish'
import type { Footprint } from '../src/core/model'
import { powerChecks } from '../src/core/review/power'
import { Session } from '../src/mcp/session'

process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const de = (v: number, d = 2) => v.toFixed(d).replace('.', ',')
const net = (b: CircuitBlock, pin: string) => b.nets.find(n => n.pins.includes(pin))?.name
const P = (t: string) => parseRequirements(t).req
const plan = (t: string) => planDesign(P(t))

console.log('1. Analogeingang')
const adcs = [...new Set(availableControllers().map(c => Math.min(3.3, controllerSpec(c.id)?.adc.vMax ?? 3.3)))].filter(v => v > 0)
for (const range of [3.3, 5, 10] as AnaRange[]) for (const v of adcs) {
  const d = anaDivider(range, v), out = range * d.ratio
  ok(out <= v && (out > v * 0.8 || range === 3.3 && out > v * 0.8), `0–${range} V an ${v} V: Endwert ${de(out)} V`)
  // Fehlerfall 24 V: Klemmdiode bei 1 mA höchstens 0,32 V, Sperrspannung der ESD-Diode 24 V
  ok((24 - 3.3) / d.r1 <= 0.001, `  24 V an der Klemme: ${de((24 - 3.3) / d.r1 * 1000)} mA in die Klemmdiode, Pin höchstens 3,62 V`)
}
{ const b = anaInBlock(10, 3.1); ok(net(b, 'D2.2') === '+3V3' && net(b, 'D2.1') === 'GND' && net(b, 'D2.3') === 'AIN' && net(b, 'D1.1') === 'AIN_X', 'BAT54S: 1 Masse, 2 Plus, 3 Signal; ESD-Diode vor dem Reihenwiderstand') }

{
  const f = anaFeedBlock(); ok(net(f, 'D.K') === 'ANA_3V3' && net(f, 'D.A') !== '+3V3' && f.nets.find(n => n.name === '+3V3')!.pins.join() === 'F.1' && f.parts.find(p => p.key === 'D')!.value === 'SS14', 'Speiseklemme: Diode sperrt Fremdspannung (40 V) zur 3,3-V-Schiene')
}

console.log('2. NTC')
ok(Math.abs(ntcOhm(25) - 10000) < 1 && Math.abs(ntcOhm(0) - 33621) < 60, `B = 3950 K: ${Math.round(ntcOhm(0))} Ω bei 0 °C`)
for (const v of adcs) { for (const r25 of [10000, 100000] as const) { const p = ntcPull(v, r25); ok(v < 1.5 ? !p : !!p && p.cold <= v && p.hot >= 0.1 && p.min <= (r25 === 10000 ? -10 : 5) && p.max >= (r25 === 10000 ? 95 : 120), `${r25 / 1000} kΩ, Messbereich ${v} V: ${p ? `${p.r} Ω, ${p.min} bis ${p.max} °C` : 'abgesagt'}`) } }
ok(P('Heizbett 24 V 5 A, NTC 100k, ESP32').ntcR === 100000 && P('ESP32 mit 100 kOhm NTC, USB-C').ntcR === 100000 && P('ESP32 mit NTC 10k, USB-C').ntcR === 10000 && P('ESP32 mit NTC, USB-C').ntcR === undefined && P('Hotend 24 V 2 A mit Thermistor').ntcR === 100000, 'Fühlerwert aus dem Wunsch')
{ const b = plan('Heizbett 24 V 5 A, NTC 100k, ESP32').blocks.find(b => b.block.id === 'ntc_in')!.block; ok(b.parts.find(p => p.key === 'R1')!.value === '22k' && /100 kΩ/.test(b.title), `100-kΩ-Fühler: ${b.title}, R1 ${b.parts.find(p => p.key === 'R1')!.value}`) }

console.log('3. Lüfter nach Intel-Spezifikation')
{
  const b = fan4Block(13.2), hold = Number(/PTC ([\d,]+)A/.exec(b.parts.find(p => p.key === 'F')!.value)![1].replace(',', '.'))
  ok(net(b, 'J.1') === 'GND' && net(b, 'J.2') === 'FAN_12V' && net(b, 'J.3') === 'FAN_SENSE' && net(b, 'J.4') === 'FAN_CTRL', 'Stecker: 1 Masse, 2 +12 V, 3 Tacho, 4 PWM')
  ok(b.nets.find(n => n.name === 'FAN_CTRL')!.pins.length === 2, 'kein Pull-up an der PWM-Leitung')
  ok(hold >= FAN_A * 1.25, `Sicherung hält ${hold} A bei ${FAN_A} A`)
  ok(plan('4-poliger PC-Lüfter an 24 V, ESP32').blocking.some(x => /12 V/.test(x)) && plan('4-poliger Lüfter, ESP32, USB-C').blocking.some(x => /12 V/.test(x)), '24 V und USB: abgesagt statt 24 V auf den Lüfter')
}

console.log('4. Drehgeber und Schrittmotor')
{
  const e = encoderBlock(); ok(net(e, 'S.C') === 'GND' && net(e, 'S.S2') === 'GND' && ['A', 'B', 'S'].every(k => net(e, `RP${k}.1`) === '+3V3' && net(e, `C${k}.2`) === 'GND'), 'Drehgeber: Mitte an Masse, Pull-up und Filter je Kontakt')
  for (const t of Object.keys(STEPPERS) as StepperType[]) {
    const b = stepperBlock(t)
    ok([['1', 'GND'], ['2', '+3V3'], ['3', 'ST_A2'], ['4', 'ST_A1'], ['5', 'ST_B1'], ['6', 'ST_B2'], ['7', 'GND'], ['8', 'VMOT'], ['9', 'ST_NEN'], ['15', 'STEP'], ['16', 'DIR']].every(([p, n]) => net(b, 'U.' + p) === n) && (t === 'TMC2209' ? net(b, 'U.14') === 'GND' && !net(b, 'U.13') : net(b, 'U.13') === 'RUN' && net(b, 'U.14') === 'RUN') && net(b, 'R1.1') === '+3V3', `${t}: Belegung, beim Start aus`)
    ok(['10', '11', '12'].every((p, i) => net(b, 'U.' + p) === (STEPPERS[t].modes[i] ? '+3V3' : 'GND')), `${t}: ${STEPPERS[t].step}`)
  }
  ok(plan('ESP32 mit Schrittmotor NEMA17 über USB-C').blocking.some(x => /Schrittmotor/.test(x)) && plan('Schrittmotor 3 A, 24 V, ESP32').blocking.some(x => /externer Treiber/.test(x)) && plan('Schrittmotor mit TMC2209, 36 V, ESP32').blocking.some(x => /28 V/.test(x)), 'USB, 3 A und TMC2209 an 36 V: abgesagt')
  ok(['TMC2209', 'A4988'].every(m => plan(`Schrittmotor mit ${m}, 24 V, ESP32`).blocking.some(x => /45,4 V/.test(x)) && !plan(`Schrittmotor mit ${m}, 12 V, ESP32`).blocking.length) && !plan('Schrittmotor mit DRV8825, 24 V, ESP32').blocking.length, 'TMC2209 und A4988 halten den Stoß an 24 V nicht aus: abgesagt; an 12 V und als DRV8825 baubar')
  { const q = new Session().planDesign({ text: 'ESP32 mit Schrittmotor NEMA17 und TMC2209, 24 V' } as never) as unknown as { open_questions: { field: string; options?: string[] }[] }, e = q.open_questions.find(x => x.field === 'exit.stepper'); ok(!!e?.options?.some(x => /DRV8825/.test(x)), `Ausweg angeboten: ${e?.options?.join(' | ')}`) }
  { const s = new Session(), c = (s.planDesign({ text: 'CNC mit ESP32-S3, 3 Schrittmotoren NEMA17 mit DRV8825 1,5 A, 24 V, Not-Aus und 3 Endschaltern', approval: 'decide', detail: true } as never) as unknown as { coverage: { open: string[] } }).coverage; ok(!c.open.length, `CNC: jeder Teil des Wunsches zugeordnet ${c.open.join('; ')}`) }
  const p = plan('ESP32-S3 mit 2 Schrittmotoren NEMA17, 24 V'); ok(p.blocks.filter(b => b.block.id === 'stepper').length === 2 && p.blocks.filter(b => /^loadcap|Pufferkondensator .* Motortreiber/.test(b.block.title)).length === 2, 'zwei Motoren: je Modul ein Pufferkondensator')
}

console.log('5. Not-Aus schaltet ohne Firmware ab')
{
  const b = estopBlock(24); ok(net(b, 'V.4') === 'ESTOP_OK' && net(b, 'R4.1') === 'ESTOP_OK' && net(b, 'R4.2') === 'ESTOP_MCU' && b.parts.find(p => p.key === 'R4')!.value === '10k' && /WIEDERANLAUF/.test(b.notes!.join()) && net(b, 'V.2') === 'ESTOP_N' && /KEINE zertifizierte/.test(b.notes![0]), 'Eingang: Optokoppler, Schmitt-Trigger, Hinweis')
  ok(net(estopGateBlock('and'), 'U.4') === 'GATED' && net(estopGateBlock('and'), 'R.2') === 'GND', 'Gatter: ohne Controller aus')
  for (const [t, cut] of [['ESP32-S3 24 V, 3 Lastausgänge 1 A, Not-Aus', 3], ['ESP32-S3 mit 2 Schrittmotoren, 24 V, Not-Aus', 1], ['ESP32 Motor 24 V 1 A, Not-Aus', 2], ['ESP32, 2 Motoren 6 V 0,8 A, Netzteil 6 V, Not-Aus', 1]] as [string, number][]) {
    const s = new Session(); let err = ''; try { s.buildDesign({ text: t, approval: 'decide', route: false } as never) } catch (e) { err = (e as Error).message.slice(0, 160) }
    const fps = s.board?.footprints ?? [], pin = (f: typeof fps[number], n: string) => f.pads.find(x => x.num === n)?.net
    const gates = fps.filter(f => /1G0[08]$/.test(f.value)), ctl = fps.find(f => /ESP32/.test(f.value)), mcu = new Set<number | undefined>(ctl?.pads.map(x => x.net))
    const okNet = fps.find(f => f.value === '74LVC1G14' && gates.some(g => pin(g, '2') === pin(f, '4')))
    ok(!err && gates.length === cut && !!okNet && gates.every(g => pin(g, '2') === pin(okNet, '4') && mcu.has(pin(g, '1')) && !mcu.has(pin(g, '4')) && !mcu.has(pin(g, '2'))), `${t}: ${gates.length} Gatter, kein Ausgang am Controller vorbei ${err}`)
  }
}

console.log('6. USB-Einschaltstrom')
for (const t of ['ESP32-S3 mit 30 WS2812 LEDs, USB-C', 'ESP32-C3 mit LED-Streifen 5 V 1 A dimmen, USB-C']) {
  const s = new Session(); s.buildDesign({ text: t, approval: 'decide', route: false } as never); const c = powerChecks(s.board!).find(x => x.rule === 'usb-inrush')
  ok(c?.state === 'ok' && c.value! <= 12e-6, `${t}: ${((c?.value ?? 0) * 1e6).toFixed(1)} µF an VBUS`)
}
ok(plan('ESP32-S3 mit 100 WS2812 LEDs, 5 V Netzteil').blocks.some(b => b.block.id === 'loadcap'), 'am Netzteil bleibt der Elko')

console.log('7. Aufdruck')
{
  const s = new Session(); s.buildDesign({ text: 'CNC mit ESP32-S3, 2 Schrittmotoren NEMA17 mit DRV8825, 24 V, Not-Aus, Poti und NTC', approval: 'decide', route: false } as never)
  const b = finishBoard(s.board!, { date: '2026-12-26' }).board, all = b.texts.filter(t => /SilkS$/.test(t.layer)).map(t => t.text), near = (w: string, ref: Footprint, num: string) => { const p = ref.pads.find(x => x.num === num)!; return b.texts.some(t => t.text === w && t.layer === 'F.SilkS' && Math.hypot(t.at.x - p.at.x, t.at.y - p.at.y) < 7 && ref.pads.every(q => Math.hypot(t.at.x - q.at.x, t.at.y - q.at.y) >= Math.hypot(t.at.x - p.at.x, t.at.y - p.at.y) - 0.01)) }
  const mods = b.footprints.filter(f => /^Modul /.test(f.value))
  ok(mods.length === 2 && mods.every(m => near('EN', m, '9') && near('VMOT', m, '8') && near('GND', m, '1')) && all.filter(t => t === 'DRV8825').length === 2, `Steckplatz: EN, VMOT, GND am Stift, Modulname (${mods.length} Plätze)`)
  ok(['NOT-AUS', 'NTC1', 'ANA1', '+3,3V', 'MOT1 A1', 'MOT2 B2'].every(w => all.includes(w)) && !all.some(t => /_/.test(t)), `Klemmen in Worten: ${['NOT-AUS', 'NTC1', 'ANA1', '+3,3V', 'MOT1 A1', 'MOT2 B2'].filter(w => !all.includes(w)).join(', ') || 'alle da'} ${all.filter(t => /_/.test(t)).join()}`)
}

console.log('8. Wortlaut')
for (const [t, want] of [
  ['Lüftersteuerung für 2 4-polige 12V PC-Lüfter mit NTC und ATmega328', { fan4: 2, ntc_in: 1, load: 0 }], ['Heizbett 24 V 10 A mit NTC Fühler und 2 Lüftern', { ntc_in: 1, load: 2 }],
  ['ESP32 an 24 V mit 2 analogen Eingängen 0-10 V und 4 Relais', { ana_in: 2, load: 4 }], ['CNC mit 3 Schrittmotoren NEMA17 1,5 A, 24 V, Not-Aus und 3 Endschaltern', { stepper: 3, estop: undefined, input: 3 }],
  ['Makro Tastatur mit Pico, 4 Tasten und Drehencoder', { encoder: 1, button: 4 }], ['Bewässerung mit 4 Ventilen 24 V und analogen Bodenfeuchtesensoren', { ana_in: 1, load: 4 }], ['Lüfter 24 V 1 A schalten, kein Poti', { load: 1 }]
] as [string, Record<string, number | undefined>][]) {
  const r = P(t), c = r.counts as Record<string, number | undefined>
  ok(Object.entries(want).every(([k, v]) => k === 'estop' ? !!r.extras?.includes('estop') : c[k] === v) && IO_IDS.every(id => k(want, id) === !!r.extras?.includes(id)) && !r.missing, `${t}: ${JSON.stringify(r.counts)}`)
}
function k(w: object, id: string) { return id in w }
ok(P('2 Eingänge 0-10 V, 24 V').anaRange === 10 && P('ESP32 mit Poti, USB-C').anaRange === undefined, 'Bereich 0–10 V gelesen, sonst 0–3,3 V')
ok(!countsInText('2 4-polige Lüfter').length && countsInText('4 Lüfter 12 V').some(w => w.n === 4), 'Nachzählen: 4-polige Lüfter sind keine Lastausgänge')
ok(!!P('4-20 mA Eingang mit STM32 an 24V').missing && !!P('2 Analogausgänge 0-10 V, ESP32, 24 V').missing, '4–20 mA und Analogausgänge stehen weiter als fehlend da')
console.log(fails ? `${fails} Fehler` : 'io: alles bestanden'); process.exit(fails ? 1 : 0)
