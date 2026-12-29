// Controller-Katalog prüfen:  npx tsx tests/controllers.ts [Bibliotheksordner]
// Je baubarem Controller: Pinnamen des Katalogs gegen das KiCad-Symbol (nichts erfunden, nichts vergessen), Pads des
// Footprints, Pinvergabe nach Fähigkeiten, und ein ganzer Entwurf vom Text bis zur verlegten Platine ohne Regelverstoß.
// Ohne Angabe läuft der Test mit der mitgelieferten Grundbibliothek – sie muss für alle Controller reichen.
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { availableControllers, controllerById, controllerFromValue, controllerSpec, CONTROLLERS, gpioTable, type PinCap } from '../src/core/design/controllers'
import { expandPinNumbers, KICAD_SYM_DIR } from '../src/core/library/kicadLib'
import { parseRequirements, openQuestions } from '../src/core/design/requirements'
import { planDesign } from '../src/core/design/plan'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const lib = resolve(process.argv[2] ?? join(root, 'resources', 'grundbibliothek'))
if (!existsSync(join(lib, KICAD_SYM_DIR))) { console.log('Bibliothek nicht gefunden – Test übersprungen: ' + lib); process.exit(0) }
process.env.BOARDLAB_LIB = lib

interface SymPin { num: string; name: string; type: string }
const probe = new Session() as unknown as { loadSymbol(id: string): { pins: SymPin[] }; loadFootprint(id: string): { pads: { num: string }[] } | undefined }

console.log('Katalog')
{
  const ids = availableControllers().map(c => c.id).join()
  ok(ids === 'esp32s3,esp32c3,esp32c6,esp32wroom32,esp8266,picow,pico,rp2040,atmega328,stm32f103,stm32g431', `baubare Controller: ${ids}`)
  ok(availableControllers().every(c => !!c.spec) && CONTROLLERS.filter(c => !c.available).every(c => !controllerSpec(c.id)), 'jeder baubare Controller hat Pinregeln, die nicht baubaren keine')
  ok(controllerFromValue('ESP-12F')?.id === 'esp8266' && controllerFromValue('ESP32-C3')?.id === 'esp32c3' && controllerFromValue('Pico W')?.id === 'picow' && controllerFromValue('ATmega328P')?.id === 'atmega328' && controllerFromValue('Wemos D1 mini')?.id === 'esp8266' && controllerFromValue('quatsch') === undefined,
    'Namen aus Antworten und Modell-JSON führen auf die Katalogkennung')
  const P = (t: string) => parseRequirements(t).req.mcu
  ok(P('Wemos D1 mini mit 2 LEDs, USB') === 'esp8266' && P('NodeMCU mit Relais, 12 V') === 'esp8266' && P('ESP32-WROOM-32E mit 2 LEDs, USB') === 'esp32wroom32' && P('ESP32-C3 mit LED, USB-C') === 'esp32c3'
    && P('RP2040 mit 2 LEDs, USB') === 'rp2040' && P('Platine mit RP2040 Pico und LED, USB') === 'pico' && P('Pico mit RP2040 und LED, USB') === 'pico' && P('STM32G431 mit CAN, 12 V') === 'stm32g431' && P('STM32G474 mit CAN, 12 V') === 'stm32' && P('STM32 mit 2 LEDs, 12 V') === 'stm32f103' && P('ESP32-C6 mit LED, USB-C') === 'esp32c6' && P('Raspberry Pi Pico W mit LED, USB') === 'picow' && P('ATmega328P mit 2 Relais, 12 V') === 'atmega328' && P('Pico 2 W mit LED, USB') === 'rp2350' && P('Pi Pico mit 2 LEDs, USB') === 'pico',
    `Parser erkennt die Controller im Wunschtext (${['Wemos D1 mini mit 2 LEDs, USB', 'Pico 2 W mit LED, USB', 'Pi Pico mit 2 LEDs, USB'].map(P).join(', ')})`)
  ok(expandPinNumbers('[1,15,38,39]').join() === '1,15,38,39' && expandPinNumbers('7').join() === '7' && expandPinNumbers('[1-3,5]').join() === '1,2,3,5', 'gestapelte Pins der KiCad-9-Symbole („[1,15,38,39]") werden zu einzelnen Pins')
}

console.log('Pinbelegung gegen Symbol und Footprint der Bibliothek')
for (const c of availableControllers()) {
  const sp = c.spec!, sym = probe.loadSymbol(sp.symbol), fp = probe.loadFootprint(sp.footprint)
  const names = new Set(sym.pins.map(p => p.name)), free = sp.free.map(p => p.pin), fixed = sp.fixed.map(p => p.pin)
  const unknown = [...free, ...fixed].filter(n => !names.has(n))
  ok(unknown.length === 0, `${c.short}: alle ${free.length + fixed.length} Pinnamen des Katalogs stehen im Symbol ${sp.symbol}${unknown.length ? ' – fehlen: ' + unknown.join(', ') : ''}`)
  const twice = [...free, ...fixed].filter((n, i, a) => a.indexOf(n) !== i)
  ok(twice.length === 0 && sp.open.every(n => fixed.includes(n)), `${c.short}: kein Pin doppelt, offene Pins sind fest belegte${twice.length ? ' – doppelt: ' + twice.join(', ') : ''}`)
  // was nicht im Katalog steht, darf nur Versorgung, Masse oder „nicht angeschlossen" sein – sonst fehlt ein Pin in den Regeln
  const rest = sym.pins.filter(p => !free.includes(p.name) && !fixed.includes(p.name) && !(/^(GND|VDDA?|VSSA?|VBAT|VCC|AVCC|3V3|VSYS|VBUS|NC|IOVDD|DVDD|USB_VDD|ADC_AVDD|VREG_VIN|VREG_VOUT|VREF\+)$/.test(p.name) && /^(power_in|power_out|passive|no_connect|input)$/.test(p.type)))
  ok(rest.length === 0, `${c.short}: jeder Signalpin des Symbols ist im Katalog frei oder fest${rest.length ? ' – ohne Regel: ' + rest.map(p => p.name).join(', ') : ''}`)
  const noPad = sym.pins.filter(p => !fp?.pads.some(q => q.num === p.num)).map(p => `${p.name} (${p.num})`)
  ok(!!fp && noPad.length === 0, `${c.short}: jeder Pin hat ein Pad im Footprint ${sp.footprint}${noPad.length ? ' – ohne Pad: ' + noPad.join(', ') : ''}`)
  const strapFree = sp.fixed.filter(p => p.role === 'strap' || p.role === 'flash' || p.role === 'usb' || p.role === 'reset').filter(p => free.includes(p.pin))
  const inOnly = sp.free.filter(p => !p.caps.includes('out') && (p.caps.includes('pwm') || p.caps.includes('tx') || p.caps.includes('sda')))
  ok(strapFree.length === 0 && inOnly.length === 0 && sp.free.every(p => p.caps.length > 0), `${c.short}: Strapping-, Flash-, USB- und Reset-Pins werden nie vergeben; reine Eingänge tragen keine Ausgangsfunktion`)
  const tab = gpioTable(c.id)
  ok(tab.length === free.length + fixed.length && tab.filter(t => t.free).length === free.length && tab.every(t => t.can.length > 0) && tab.filter(t => !t.free).every(t => t.note.length > 0), `${c.short}: GPIO-Tabelle mit ${tab.filter(t => t.free).length} freien und ${tab.filter(t => !t.free).length} festen Pins, jeder feste mit Begründung`)
  ok(sp.adc.vMax > 0 && sp.adc.vMax <= 3.3 && sp.vMin >= 1.8 && sp.iPeak >= sp.iAvg && sp.source.length > 10 && sp.why.length > 20, `${c.short}: Grenzwerte und Quelle hinterlegt (ADC bis ${sp.adc.vMax} V, Spitze ${sp.iPeak} A, ${sp.source.slice(0, 40)}…)`)
}
{
  // Stichproben gegen die Datenblätter (die Namen stammen aus den Symbolen, die Regeln aus den genannten Quellen)
  const fixedOf = (id: string) => new Map(controllerSpec(id)!.fixed.map(p => [p.pin, p.role])), capsOf = (id: string, pin: string) => controllerSpec(id)!.free.find(p => p.pin === pin)?.caps ?? []
  ok(['GPIO0', 'GPIO2', 'GPIO15'].every(p => fixedOf('esp8266').get(p) === 'strap') && capsOf('esp8266', 'ADC').join() === 'adc' && !capsOf('esp8266', 'GPIO16').includes('pwm') && controllerSpec('esp8266')!.adc.vMax === 1,
    'ESP8266: GPIO0/2/15 sind Startpins, ADC nur analog bis 1,0 V, GPIO16 ohne PWM')
  ok(['IO34', 'IO35', 'SENSOR_VP', 'SENSOR_VN'].every(p => !capsOf('esp32wroom32', p).includes('out') && capsOf('esp32wroom32', p).includes('adc')) && !controllerSpec('esp32wroom32')!.free.some(p => /^IO(0|2|5|12|15)$/.test(p.pin))
    && !controllerSpec('esp32wroom32')!.free.some(p => /^IO(4|13|14|25|26|27)$/.test(p.pin) && p.caps.includes('adc')),
    'ESP32-WROOM-32E: IO34–39 nur Eingang, Strapping-Pins IO0/2/5/12/15 nie vergeben, ADC2-Pins nicht als Analogeingang (mit WLAN nicht nutzbar)')
  ok(['IO2', 'IO8', 'IO9'].every(p => fixedOf('esp32c3').get(p) === 'strap') && fixedOf('esp32c3').get('IO18') === 'usb' && fixedOf('esp32c3').get('IO19') === 'usb', 'ESP32-C3: IO2/8/9 Startpins, IO18/19 USB')
  ok(fixedOf('stm32g431').get('PB8') === 'strap' && ['PB4', 'PB6', 'PA15', 'PB3'].every(p => controllerSpec('stm32g431')!.open.includes(p)) && capsOf('stm32g431', 'PA12').includes('cantx') && capsOf('stm32g431', 'PA11').includes('canrx') && !capsOf('stm32g431', 'PB13').includes('adc') && !capsOf('stm32g431', 'PB10').includes('adc') && capsOf('stm32g431', 'PB2').includes('adc'), 'STM32G431: BOOT0 (PB8) nie vergeben, CAN auf PA11/PA12, PB10 und PB13 ohne Analogeingang (DS12589, Tab. 12)')
  ok(['IO4', 'IO5', 'IO8', 'IO9', 'IO15'].every(p => fixedOf('esp32c6').get(p) === 'strap') && fixedOf('esp32c6').get('IO12') === 'usb' && fixedOf('esp32c6').get('IO13') === 'usb' && ['IO18', 'IO23', 'IO6'].every(p => controllerSpec('esp32c6')!.free.find(x => x.pin === p)?.boot === 'high'), 'ESP32-C6: fünf Startpins, USB an IO12/IO13, SDIO-Pins und MTCK beim Start High')
  ok(controllerSpec('rp2040')!.free.length === 30 && controllerSpec('rp2040')!.free.filter(p => p.caps.includes('adc')).length === 4 && !controllerSpec('rp2040')!.can, 'RP2040: 30 freie GPIOs, vier davon analog, kein CAN')
  ok(['GPIO26_ADC0', 'GPIO27_ADC1', 'GPIO28_ADC2'].every(p => capsOf('pico', p).includes('adc')) && controllerSpec('pico')!.free.filter(p => p.caps.includes('adc')).length === 3 && controllerSpec('pico')!.supply === 'module', 'Pico: drei ADC-Pins (GPIO26–28), Steckmodul mit eigenem Regler')
  ok(capsOf('atmega328', 'ADC6').join() === 'adc' && capsOf('atmega328', 'ADC7').join() === 'adc' && ['PD3', 'PD5', 'PD6', 'PB1', 'PB2'].every(p => capsOf('atmega328', p).includes('pwm')) && !capsOf('atmega328', 'PD2').includes('pwm')
    && capsOf('atmega328', 'PC4').includes('sda') && capsOf('atmega328', 'PC5').includes('scl'), 'ATmega328P: ADC6/7 nur analog, PWM auf PD3/PD5/PD6/PB1/PB2, I²C auf PC4/PC5')
}

console.log('Pinvergabe nach Fähigkeiten und ehrliche Grenzen')
{
  const plan = (t: string) => { const p = parseRequirements(t); return { p, pl: planDesign(p.req) } }
  const NEED: [RegExp, PinCap][] = [[/^LOAD\d/, 'out'], [/^LED\d/, 'out'], [/SENSE$/, 'adc'], [/^SDA$/, 'sda'], [/^SCL$/, 'scl'], [/_TX$/, 'out'], [/_RX$/, 'in'], [/^BTN\d/, 'in']]
  for (const t of ['ESP8266 mit Spannungsmessung, 2 LEDs und I2C, 24 V', 'ESP32-WROOM-32E mit Spannungsmessung, CAN und 4 Tastern, 24 V', 'ESP32-C3 mit Spannungsmessung, I2C und 2 LEDs, 12 V', 'Raspberry Pi Pico mit Spannungsmessung, RS485 und I2C, 12 V', 'ATmega328P mit Spannungsmessung, I2C, 2 Relais und 2 Tastern, 12 V']) {
    const { p, pl } = plan(t), sp = controllerSpec(p.req.mcu)!
    const bad = pl.gpio.filter(g => { const fp = sp.free.find(x => x.pin === g.pin); return !fp || NEED.some(([re, cap]) => re.test(g.signal) && !fp.caps.includes(cap)) })
    const dup = pl.gpio.filter((g, i, a) => a.findIndex(x => x.pin === g.pin) !== i)
    ok(pl.blocking.length === 0 && pl.gpio.length >= 4 && bad.length === 0 && dup.length === 0 && pl.gpio.some(g => /SENSE$/.test(g.signal)), `„${t}": jedes Signal auf einem freien Pin, der es kann (${pl.gpio.map(g => g.signal + '→' + g.pin).join(', ')})${bad.length ? ' – falsch: ' + bad.map(g => g.signal).join(', ') : ''}`)
  }
  // Spannungsteiler passt zum Analogeingang des Controllers (der ESP8266 misst nur bis 1,0 V)
  const vs = plan('ESP8266 mit Spannungsmessung und 2 LEDs, 24 V').pl.blocks.find(b => b.block.id === 'vsense')!.block
  const kOhm = (v: string) => parseFloat(v.replace(',', '.')) * (/M/.test(v) ? 1000 : /k/.test(v) ? 1 : 0.001)
  const r1 = kOhm(vs.parts.find(x => x.key === 'R1')!.value!), r2 = kOhm(vs.parts.find(x => x.key === 'R2')!.value!), vPin = 26.4 * 1.15 * r2 / (r1 + r2)
  ok(vPin > 0.5 && vPin <= 1.0, `ESP8266, 24 V: Teiler ${r1} kΩ / ${r2} kΩ – bei 26,4 V + 15 % liegen ${vPin.toFixed(2)} V am ADC (Grenze 1,0 V)`)
  const blockOf = (t: string) => plan(t).pl.blocking.join(' | ')
  ok(/^CAN-Bus: Der ESP8266 hat keinen CAN-Controller.*ESP32-S3, ESP32-C3, ESP32-C6, ESP32 \(WROOM-32\), STM32F103, STM32G431\.$/.test(blockOf('ESP8266 mit CAN-Bus und 2 LEDs, 12 V')) && /keinen CAN-Controller/.test(blockOf('Raspberry Pi Pico mit CAN, 12 V')) && /keinen CAN-Controller/.test(blockOf('ATmega328P mit CAN, 12 V')),
    'CAN an ESP8266, Pico und ATmega328P: ehrlich gesperrt, mit den Controllern, die CAN können')
  ok(/hat keinen Funk.*Raspberry Pi Pico W/.test(blockOf('Raspberry Pi Pico mit WLAN und 2 LEDs, USB')) && /hat keinen Funk/.test(blockOf('ATmega328P mit Bluetooth und LED, 12 V')) && plan('Raspberry Pi Pico W mit WLAN und 2 LEDs, USB').pl.blocking.length === 0,
    'WLAN/Bluetooth an Pico und ATmega328P: gesperrt; am Pico W baubar')
  ok(/RS-485: Der ESP8266 hat keinen freien UART/.test(blockOf('ESP8266 mit RS485, 12 V')) && plan('ATmega328P mit RS485, 12 V').pl.blocking.length === 0, 'RS-485 am ESP8266 gesperrt (der eine UART dient zum Programmieren), am ATmega328P baubar')
  const many = plan('ESP8266 mit 8 LEDs und 4 Tastern, 12 V').pl
  ok(many.blocking.some(b => /^12 Signale, aber der ESP8266 hat nur 7 frei vergebbare Pins/.test(b)) && new Set(many.gpio.map(g => g.pin)).size === many.gpio.length, 'zu viele Signale für den ESP8266: gesperrt mit Zahlen, kein Pin doppelt vergeben')
  ok(plan('ESP32-S3 mit 8 LEDs und 4 Tastern, 12 V').pl.blocking.length === 0, 'Gegenprobe: derselbe Auftrag mit dem ESP32-S3 ist baubar')
  // Programmierweg und Versorgung je Controller in den Entscheidungen
  const dec = (t: string, topic: string) => plan(t).pl.decisions.find(d => d.topic === topic)?.choice ?? ''
  const ids = (t: string) => plan(t).pl.blocks.map(b => b.block.id)
  ok(/Stiftleiste 5-polig/.test(dec('ESP8266 mit 2 LEDs, 12 V', 'Programmieranschluss')) && ids('ESP8266 mit 2 LEDs, 12 V').includes('j_prog') && ids('ESP32-WROOM-32E mit 2 LEDs, 12 V').includes('j_prog') && !ids('ESP32-C3 mit 2 LEDs, USB-C').includes('j_prog') && ids('ESP32-C3 mit 2 LEDs, USB-C').includes('usbc'),
    'ESP8266/WROOM-32E: Programmier-Stiftleiste (UART0); ESP32-C3: USB im Chip, USB-C-Buchse')
  const pico12 = ids('Raspberry Pi Pico mit 2 LEDs, 12 V'), picoUsb = ids('Raspberry Pi Pico mit 2 LEDs, USB')
  ok(pico12.includes('buck5v') && pico12.includes('vsys_feed') && !pico12.includes('buck3v3') && !pico12.includes('ldo3v3') && !picoUsb.includes('usbc') && !picoUsb.includes('vsys_feed'),
    `Pico: an 12 V über 5-V-Regler und Schottky-Diode an VSYS, kein eigener 3,3-V-Regler; an USB versorgt die Buchse des Moduls (${pico12.join(', ')} / ${picoUsb.join(', ')})`)
  ok(ids('ATmega328P mit 2 LEDs, 12 V').includes('atmega328') && /ISP/.test(dec('ATmega328P mit 2 LEDs, 12 V', 'Programmieranschluss')) && /8[- ]MHz/.test(dec('ATmega328P mit 2 LEDs, 12 V', 'Mikrocontroller') + dec('ATmega328P mit 2 LEDs, 12 V', 'Takt')),
    'ATmega328P: ISP-Stecker, 8-MHz-Quarz (an 3,3 V zulässig)')
  ok(!openQuestions(parseRequirements('ESP8266 mit 2 LEDs, 12 V').req, parseRequirements('ESP8266 mit 2 LEDs, 12 V').known).some(q => q.field === 'mcuAlt') && controllerById('esp8266')?.available === true, 'keine Ersatzfrage für einen baubaren Controller')
}

console.log('Je Controller ein Entwurf vom Text bis zur verlegten Platine')
{
  // Parser ohne Modell → Plan → Schaltplan → Platine → verlegt → Regelprüfung. Kleine Ströme: Es geht um den Controller,
  // nicht um breite Lastleitungen.
  const cases: [string, string][] = [
    ['esp32s3', 'ESP32-S3 mit CAN und 2 LEDs, 24 V'],
    ['esp32c3', 'ESP32-C3 mit I2C-Sensor und 2 LEDs, USB-C'],
    ['esp32wroom32', 'ESP32-WROOM-32E mit CAN-Bus, 2 Tastern und 2 LEDs an 24 V'],
    ['esp8266', 'ESP8266 mit 2 LEDs, I2C-Sensor und Spannungsmessung an 12 V'],
    ['picow', 'Raspberry Pi Pico W mit 2 LEDs über USB'],
    ['pico', 'Raspberry Pi Pico mit RS485, 3 LEDs und I2C an 12 V'],
    ['atmega328', 'ATmega328P mit 2 Relais, I2C und 2 Tastern an 12 V'],
    ['stm32f103', 'STM32F103 mit CAN, I2C und 2 LEDs an 24 V'],
    ['stm32g431', 'STM32G431 mit CAN, I2C und 2 LEDs an 24 V'],
    ['rp2040', 'RP2040 mit RS485, 3 LEDs und I2C an 12 V'],
    ['esp32c6', 'ESP32-C6 mit I2C-Sensor und 2 LEDs, USB-C']
  ]
  for (const [id, text] of cases) {
    const p = parseRequirements(text), plan = planDesign(p.req), sp = controllerSpec(id)!
    ok(p.req.mcu === id && plan.blocking.length === 0 && plan.blocks.some(b => b.block.id === id), `${id}: „${text}" – verstanden, Plan ohne Sperre (${plan.blocks.map(b => b.block.id).join(' ')})`)
    if (plan.blocking.length) continue
    const s = new Session()
    let out: { parts: number; routing: { open_after: number; still_open: string[] } }
    try { out = s.buildDesign({ requirements: p.req, text: '' }) as unknown as typeof out } catch (e) { ok(false, `${id}: build_design scheitert – ${(e as Error).message.slice(0, 300)}`); continue }
    const nl = s.schematicNetlist(), errs = nl.issues.filter(i => i.level === 'error'), drc = s.runDrc({}), sc = s.scoreDesign({}) as unknown as { score: number; grade: string; gates: { ok: boolean; title: string }[] }
    // Fehler der Schaltplanprüfung sind verboten; Hinweise gibt es nur von der Art, die auch der ESP32-S3 schon hat
    // (ein Bus-Empfänger treibt einen Pin, den das Symbol als bidirektional führt)
    const odd = nl.issues.filter(i => i.level !== 'error' && !/ein Ausgang und ein bidirektionaler Pin teilen sich das Netz/.test(i.text))
    ok(errs.length === 0 && odd.length === 0, `${id}: Netzliste und ERC ohne Fehler (${nl.parts.length} Bauteile, ${nl.nets.length} Netze, ${nl.issues.length} Hinweise)${errs.length ? ' – ' + errs.map(e => e.text).join(' · ').slice(0, 300) : ''}${odd.length ? ' – ' + odd.map(e => e.text).join(' · ').slice(0, 300) : ''}`)
    // der Controller hängt wirklich an Versorgung und Masse, und jedes vergebene Signal liegt am genannten Pin
    const u = nl.parts.find(x => x.symbol === sp.symbol)!
    const netOf = (pin: string) => nl.nets.find(n => n.pins.some(q => q.startsWith(u.ref + '.') && q.endsWith(`(${pin})`)))?.name
    // gebaut wird, was build_design meldet: Pins dürfen gegenüber dem Plan nach der Lage getauscht sein, aber nur auf erlaubte
    const gpio = (out as unknown as { gpio: { signal: string; pin: string }[] }).gpio
    const wrong = gpio.filter(g => netOf(g.pin) !== g.signal)
    ok(!!u && wrong.length === 0 && gpio.length === plan.gpio.length && gpio.every(g => { const p = plan.gpio.find(x => x.signal === g.signal); return !!p && (p.pin === g.pin || !p.allowed || p.allowed.includes(g.pin)) }) && nl.nets.some(n => n.name === 'GND' && n.pins.some(q => q.startsWith(u.ref + '.'))) && (sp.supply === 'module' || nl.nets.some(n => n.name === '+3V3' && n.pins.some(q => q.startsWith(u.ref + '.')))), `${id}: ${gpio.length} Signale liegen an den gemeldeten Pins (${gpio.map(g => g.signal + '→' + g.pin).join(', ')})${wrong.length ? ' – falsch: ' + wrong.map(g => `${g.signal} an ${netOf(g.pin)}`).join(', ') : ''}`)
    ok(out.routing.open_after === 0 && drc.errors === 0 && sc.gates.every(g => g.ok), `${id}: Platine fertig – 0 offene Verbindungen, 0 Regelverstöße, alle Sperren der Bewertung frei (${sc.score} Punkte, ${sc.grade})${drc.errors ? ' – ' + drc.violations.filter(v => v.severity !== 'warn').map(v => v.text).slice(0, 3).join(' · ') : ''}${out.routing.open_after ? ' – offen: ' + out.routing.still_open.slice(0, 5).join(', ') : ''}`)
  }
}

console.log(failed ? `\n${failed} Fehler` : '\nController: alles in Ordnung')
process.exit(failed ? 1 : 0)
