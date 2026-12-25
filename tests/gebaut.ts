// Abgleich nach dem Bau: Wünsche in vielen Formulierungen, gewünscht gegen an der Platine gezählt (design/built.ts).
//   npx tsx tests/gebaut.ts
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Board } from '../src/core/model'
import { COMMON, DEVICES, wantsFromAnswers } from '../src/core/design/questions'
import { fullCoverage } from '../src/core/design/wish'
import { pinText } from '../src/core/design/finish'
import { builtFacts, countsInText, deviations, relayPlanned, settledBy, strayCount, wantsOf, wishDeviations, type Want } from '../src/core/design/built'
import { parseRequirements } from '../src/core/design/requirements'
import { loadProject, saveProject } from '../src/core/edit/project'
import { Session } from '../src/mcp/session'

process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
type Q = { field: string; options: string[]; suggest: string | null }
type Plan = { open_questions: Q[]; next: string; assumptions?: { text: string }[] }
/** Baut Schaltplan und Netze ohne Anordnung – zum Zählen genügt das. Rückfragen werden mit dem Vorschlag beantwortet. */
function quick(text: string): { board: Board; wants: Want[]; s: Session } {
  const s = new Session(), x = s as unknown as { placeList: unknown }, real = x.placeList
  let p = s.planDesign({ text }) as unknown as Plan
  const fields: string[] = []
  for (let i = 0; i < 4 && p.open_questions.length; i++) { fields.push(...p.open_questions.map(q => q.field)); p = s.planDesign({ text, answers: Object.fromEntries(p.open_questions.map(q => [q.field, q.suggest ?? q.options[0]])) }) as unknown as Plan }
  x.placeList = () => { throw new Error('bis hier') }
  try { s.buildDesign({ text, approval: 'confirmed', route: false }) } catch (e) { if ((e as Error).message !== 'bis hier') throw e } finally { x.placeList = real }
  const off = settledBy(fields), y = s as unknown as { requirementsOf: (a: object) => { req: unknown; known: unknown; kept: unknown }; brief: (...a: unknown[]) => { effective: Map<string, string> } }, got = y.requirementsOf({ text })
  const said = wantsFromAnswers(y.brief(got.req, got.known, text, got.kept).effective)
  return { board: s.board!, wants: wantsOf(s.plan!.req, countsInText(text).filter(w => !off.has(w.key)), said), s }
}

const WISHES: [string, Record<string, number | boolean>][] = [
  ['ESP32-S3 an 12 V mit 4 Plus schaltenden Ausgängen je 4 A für LED-Lampen mit PWM, 2 Lagen', { load: 4, high: 4, led: 0 }],
  ['vier Relais an 24 V, ESP32', { load: 4 }],
  ['Steuerung mit ESP32-C3 für 3 Magnetventile, 24 V, je 500 mA', { load: 3 }],
  ['ich will 2 Pumpen und 1 Lüfter schalten, 12V netzteil, esp32', { load: 3 }],
  ['8-Kanal Relaiskarte mit ESP32, 24 V', { load: 8 }],
  ['8fach Relaisausgang, 24V, wlan', { load: 8 }],
  ['LED-Dimmer 4 Kanäle, 24 V, 2 A pro Kanal, WLAN', { load: 4, led: 0 }],
  ['pwm dimmer mit vier kanälen à 3 A für 12 V led streifen, esp32', { load: 4, led: 0 }],
  ['ESP32 mit sechs Ausgängen für 24-V-Ventile, pro Kanal 1 A', { load: 6 }],
  ['mach mir ne platine mit nem esp32 und vier stück relais, netzteil 12v', { load: 4 }],
  ['ESP32-S3, 24 V, zwei Ausgänge je 2 A für Lampen und acht Eingänge 24 V', { load: 2, input: 8 }],
  ['ATmega328 mit 12 V Versorgung, 8 Optokoppler-Eingänge, RS-485 und 2 Status-LEDs', { input: 8, rs485: true, led: 2 }],
  ['ESP32-C3 mit USB-C, drei LEDs und zwei Tastern', { led: 3, button: 2 }],
  ['usb-c platine mit esp32-c3, 5 leds, 3 taster', { led: 5, button: 3 }],
  ['ESP32 mit einem Taster und einer LED, USB-C', { led: 1, button: 1 }],
  ['ESP32-S3 mit 2 DC-Motoren 9 V je 1 A, Netzteil 9 V', { motor: 2 }],
  ['Roboter mit zwei Motoren 6 V, 1 A je Motor, ESP32, Netzteil 9 V', { motor: 2 }],
  ['vier motoren mit 6 V je 0,8 A, Raspberry Pi Pico, 12 V', { motor: 4 }],
  ['ESP32-WROOM-32E mit USB-C und USB-Seriell-Wandler, I2C, CAN und 2 Status-LEDs', { usbserial: true, i2c: true, can: true, led: 2 }],
  ['ESP8266 mit USB-C und USB-Seriell-Wandler, 1 Lastausgang 1 A 5 V für LED-Streifen', { usbserial: true, load: 1, led: 0 }],
  ['esp8266 board mit ch340 und usb c', { usbserial: true }],
  ['ATmega328 mit USB-Seriell und 3 Tastern, USB-C', { usbserial: true, button: 3 }],
  ['ESP32 WROOM mit CP2102 zum Flashen, 24 V, 2 Relais', { usbserial: true, load: 2 }],
  ['5-V-Regler von 12 V mit Schraubklemmen, 1 A, ohne Mikrocontroller', { rail5: true }],
  ['Spannungsregler 24 V auf 5 V, max 1,5 A, ohne Mikrocontroller', { rail5: true }],
  ['aus 12V mach 3,3V mit 800mA, kein controller', { rail33: true }],
  ['CAN-Knoten mit ESP32-S3, 12 V bis 24 V, 2 Status-LEDs', { can: true, led: 2 }],
  ['modbus knoten rs485 mit esp32, 24v, 4 eingänge', { rs485: true, input: 4 }],
  ['ESP32-S3 mit CAN und RS485, 24 V, vier Relais, zwei Eingänge', { can: true, rs485: true, load: 4, input: 2 }],
  ['Sensorplatine mit I2C, USB-C, ESP32-C3, 1 LED', { i2c: true, led: 1 }],
  ['Raspberry Pi Pico W mit 2 Tastern und 2 LEDs, Versorgung über USB', { button: 2, led: 2 }],
  ['ESP32-C3 mit LiPo-Akku, I2C-Stecker und einer Status-LED', { i2c: true, led: 1 }],
  ['Steuerung für ein Dutzend LEDs mit ESP32-S3, USB-C', { led: 12 }],
  ['ESP32-S3 24V, 2x Relais, 4x Taster, 3x LED', { load: 2, button: 4, led: 3 }],
  ['24 V, ESP32-S3: Relais ×3, Taster ×2', { load: 3, button: 2 }],
  ['Ich brauche fünf Ausgänge für Pumpen (12 V, je 1,2 A) und WLAN', { load: 5 }],
  ['zwei Ventile mit je 24 V und 0,3 A sowie drei Endschalter, ESP32', { load: 2, input: 3 }],
  ['relais 4 stück, 12 volt, esp32', { load: 4 }],
  ['Esp32 mit 4 Relaise und 2 Tastren, 24 V', { load: 4, button: 2 }],
  ['EPS32 mit zwei Lastausgägnen je 2 A, 12 V', { load: 2 }],
  ['2-Kanal-Schalter für Heizmatten 12 V 3 A je Kanal mit ESP32-C3', { load: 2 }],
  ['Lüftersteuerung für 3 Lüfter 12 V 0,3 A mit ESP32-C3, PWM', { load: 3 }],
  ['ESP32 schaltet 4 Heizungen je 3 A, 24 V Versorgung', { load: 4 }],
  ['ESP32-S3 an 24 V mit CAN, RS-485, I2C, USB-C, 4 Lastausgänge je 2 A für Relais, 4 Taster, 3 Status-LEDs, 4 Lagen', { can: true, rs485: true, i2c: true, load: 4, button: 4, led: 3 }],
  ['6 Eingänge 24 V und 6 Ausgänge 24 V 0,5 A, ESP32-S3, RS485', { input: 6, load: 6, rs485: true }],
  ['kleine platine: esp32-c3, usb-c, ne led', { led: 1 }],
  ['mit zwei Kanälen je 5 A LED-Streifen dimmen, 24 V, ESP32-S3', { load: 2, led: 0 }],
  ['Türsteuerung: 1 Relais, 2 Taster, 12 V, ESP32', { load: 1, button: 2 }],
  ['ESP32, 12V: drei LED-Streifen einzeln schalten, jeder zieht 2 A', { load: 3, led: 0 }],
  ['ESP32-S3 mit 10 LEDs Lauflicht, USB-C', { led: 10 }],
  ['Bewässerung für vier Beete mit je einem Ventil 24 V, ESP32', { load: 4 }],
  ['zwei bis drei Relais an 12 V mit ESP32', { load: 3 }],
  ['Relaisplatine 24 V, Relais 1 bis 6, ESP32', { load: 6 }],
  ['ESP32-S3 mit 2 roten und 3 grünen LEDs, USB-C', { led: 5 }],
  ['ESP32-C3 mit BME280 und OLED, USB-C', { i2c: true }],
  ['Datenlogger mit SD-Karte, ESP32-S3 und USB-C, 2 LEDs', { led: 2 }],
  ['WS2812-Streifen mit 30 LEDs am ESP32-C3, 5 V Netzteil', { led: 0, load: 0 }],
  ['Pico mit 2 Motoren 5 V 0,5 A und 2 Endschaltern, 12 V', { motor: 2, input: 2 }],
  ['Steuerung mit 2 Hupen, 1 Blitzlampe an 12 V, Atmega328', { load: 3 }],
  ['ESP32-S3 24 V, je 2 Eingänge und Ausgänge', { load: 2, input: 2 }],
  ['24V Schaltausgänge x 4, 1A, highside, ESP32-S3', { load: 4, high: 4 }],
  ['Lampen am Plus schalten, 3 Stück je 2 A bei 24 V, ESP32-S3', { load: 3, high: 3 }],
  ['four relays, two buttons and one led, 24 V, ESP32', { load: 4, button: 2, led: 1 }],
  ['ESP32 mit 3 Relais, davon eins als Reserve, 24 V', { load: 3 }],
  ['ESP32 24V 4 Relais, ohne LED, ohne Taster', { load: 4, led: 0, button: 0 }],
  ['Kleine Drohne mit ESP32-S3, 4 Motoren, 1S LiPo', { motor: 4, imu: true }],
  ['ESP32-S3 Steuerung an 24 V mit 4 Lastausgängen je 2 A für Relais', { load: 4, relay: 0 }],
  ['STM32F103 mit CAN, USB-C und USB-Seriell-Wandler, 2 LEDs', { can: true, usbserial: true, led: 2 }],
  ['ESP32 mit RC522 RFID Leser, 1 Relais, 12 V', { load: 1 }],
  ['ESP32-S3 mit INA219 Strommessung, 24 V, 2 Lastausgänge', { load: 2 }],
  ['24-V-Relaisplatine mit CAN, 4 Relais auf der Platine', { relay: 4, load: 4, can: true, led: 0 }],
  ['ESP32 mit 2 potentialfreien Relais auf der Platine, 12 V, Kontakte bis 5 A', { relay: 2, load: 2 }],
  ['Ich brauche eine Steuerung für mein Garagentor', { relay: 1, load: 1, input: 2, button: 1 }],
  ['Akkubetriebener Temperatursensor mit WLAN, soll 1 Jahr laufen', { i2c: true }],
  ['24-V-Relaisplatine mit CAN, 4 Relais, für den Schaltschrank', { load: 4, can: true }],
  ['kannst du mir ne uhr mit wecker bauen', { button: 2, load: 1 }],
  ['RFID Leser für die haustür', { load: 1 }],
  ['ladegerät für 18650 zellen', {}],
  ['CAN-Knoten fürs Auto mit ESP32', { can: true }],
  ['will mein led streifen im wohnzimmer übers handy dimmen', { load: 1, led: 0 }],
  ['ESP32-WROOM-32 mit USB-C und 2 LEDs', { usbserial: true, led: 2 }],
  ['Raspberry Pi Pico, zwei Motoren mit 6 V je 0,8 A, 12 V Netzteil', { motor: 2 }],
  ['ESP32 mit zwo Ventilen 12 Volt anderthalb Ampere', { load: 2 }],
  ['Schaltbox: zwei Relais für Licht, eins für den Lüfter, 24 V, ESP32', { load: 3 }],
  ['24V Steuerung, ausgänge: 6 (je 500mA), eingänge: 4, esp32-s3', { load: 6, input: 4 }],
  ['Ich hätte gerne 3 Taster, 3 LEDs (rot, grün, gelb) und USB-C mit ESP32-C3', { button: 3, led: 3 }],
  ['ESP32 der 2 12V Pumpen steuert', { load: 2 }],
  ['bitte 4 24-V-Relais mit ESP32 und RS485', { load: 4, rs485: true }],
  ['2x2 Relais an 24V, ESP32-S3', { load: 4 }],
  ['ein ESP32-S3 mit fünf (5) Relais, 24 V', { load: 5 }],
  ['Heizungssteuerung: drei Pumpen und zwei Mischventile, 24 V DC, max. 1 A, ESP32', { load: 5 }],
  ['ESP32-Board, 12V, welches 6 LED-Strips mit jeweils 1,5A dimmen kann', { load: 6, led: 0 }],
  ['Platine für 4 Rolladenrelais 24 V mit ESP32-C3', { load: 4 }],
  ['ESP32-S3: Ausgänge 4x 24V/2A, Eingänge 8x 24V', { load: 4, input: 8 }],
  ['2 getrennte Kanäle mit 3 A pro Kanal an 24 V, ESP32-S3, dimmbar', { load: 2 }],
  ['für mein Terrarium: 1 Heizmatte, 2 Lampen und 1 Nebler schalten, 12 V, ESP32', { load: 4 }],
  ['4 Lüfter mit 12 V und 0,25 A, einzeln regelbar über WLAN', { load: 4 }],
  ['Raspberry Pi Pico, 24 V, 8 Lastausgänge 0,5 A, 1 Taster', { load: 8, button: 1 }],
  ['Schaltaktor 24 V mit 2 Kanälen, ESP32-C3, Status LED pro Kanal', { load: 2, led: 2 }],
  ['CAN-Bus Relaismodul, sechs Relais, zwei Status LEDs, 24 V, ESP32', { can: true, load: 6, led: 2 }],
  ['Ansteuerung von zwei Magneten 24 V 1 A und einem Summer, ESP32', { load: 3 }],
  ['drei DC-Motoren mit 6V und max 1A, ESP32-S3, 7,5 V Netzteil', { motor: 3 }],
  ['ESP32 mit einem Motor 12 V 1 A und zwei Endschaltern', { motor: 1, input: 2 }],
  ['ESP32-S3 24 V: Eingänge für 5 Lichtschranken, Ausgänge für 3 Ventile', { input: 5, load: 3 }]
]
console.log(`Gewünscht gegen gebaut (${WISHES.length} Wünsche)`)
{
  const wrong: string[] = [], alarm: string[] = [], missed: string[] = [], mute: string[] = [], seen = new Set<string>()
  for (const [t, want] of WISHES) try {
    const { board, wants } = quick(t), f = builtFacts(board), got: Record<string, unknown> = { ...f, imu: board.footprints.some(x => /LSM6/.test(x.value)), rail5: f.rails.includes(5), rail33: f.rails.includes(3.3) }
    const off = Object.entries(want).filter(([k, v]) => got[k] !== v).map(([k, v]) => `${k} ${v}, gebaut ${got[k]}`), dev = deviations(board, wants)
    // jeder Anschluss an Klemmen und Steckern hat einen kurzen, lesbaren Namen für den Bestückungsdruck
    for (const c of board.footprints) if (/^J\d/.test(c.ref) && !/USB_C|Pico/i.test(c.lib)) for (const p of c.pads) if (p.net > 0 && p.num && !/^MP|^SH/.test(p.num)) { const x = pinText(board, p.net); seen.add(x); if (!x || x.length > 8 || /^Net|unconnected|_RAW/i.test(x)) mute.push(`${t}: ${c.ref}.${p.num} ${board.nets[p.net]} „${x}"`) }
    if (off.length) { wrong.push(`${t}: ${off.join('; ')}`); if (!dev.length) missed.push(t) } else if (dev.length) alarm.push(`${t}: ${dev.map(d => d.text).join('; ')}`)
  } catch (e) { wrong.push(`${t}: ${(e as Error).message.slice(0, 200)}`) }
  const list = (l: string[]) => l.map(x => '\n         ' + x).join('')
  ok(!wrong.length, 'jeder Wunsch wird so gebaut, wie er dasteht' + list(wrong))
  ok(!missed.length, 'keine Abweichung bleibt unbemerkt' + list(missed))
  ok(!mute.length && ['GND', '+24V', 'SDA', 'CANH', 'AUS1-', 'E1', 'COM', 'NO'].every(x => seen.has(x)), `Beschriftung für alle Stecker: ${[...seen].sort().join(' ')}` + list(mute.slice(0, 8)))
  ok(!alarm.length, 'kein Fehlalarm bei richtig gebauten Platinen' + list(alarm))
}

console.log('Abweichungen werden erkannt')
{
  const { board } = quick('ESP32-WROOM-32E mit USB-C und USB-Seriell-Wandler, I2C, CAN, 24 V, 3 Relais, 2 Tastern und 2 Status-LEDs')
  const all: Want[] = [{ key: 'load', n: 3 }, { key: 'button', n: 2 }, { key: 'led', n: 2 }, { key: 'can' }, { key: 'i2c' }, { key: 'usbserial' }, { key: 'mcu', id: 'esp32' }, { key: 'vin', v: 24 }]
  ok(!deviations(board, all).length, 'Ausgangslage ohne Abweichung')
  const cut = (net: RegExp, ref: RegExp): Board => { const n = board.nets.findIndex(x => net.test(x)); return { ...board, footprints: board.footprints.map(f => ref.test(f.ref) ? { ...f, pads: f.pads.map(p => p.net === n ? { ...p, net: 0 } : p) } : f) } }
  const without = (re: RegExp): Board => ({ ...board, footprints: board.footprints.filter(f => !re.test(f.value)) })
  const texts = (b: Board, w: Want[] = all) => deviations(b, w).map(d => d.text).join(' | ')
  ok(/4 Lastausgänge gewünscht, 3 gebaut/.test(texts(board, [{ key: 'load', n: 4 }])), 'zu wenige Ausgänge')
  ok(/2 Lastausgänge gewünscht, 3 gebaut/.test(texts(board, [{ key: 'load', n: 2 }])), 'zu viele Ausgänge')
  ok(/USB-Seriell gewünscht/.test(texts(without(/CH340/))) && /Leitung ohne Gegenstelle: .*USB_D/.test(texts(without(/CH340/))), 'Wandler fehlt: gemeldet, dazu die blind endenden Datenleitungen')
  ok(/CAN-Bus gewünscht/.test(texts(without(/HVD230/))), 'Transceiver fehlt')
  ok(/3 Lastausgänge gewünscht, 2 gebaut/.test(texts(cut(/^(?:LOAD|REL|RELAY)2$/, /^U/))), 'Ausgang ohne Steuerleitung zählt nicht')
  ok(/RS-485 gewünscht/.test(texts(board, [{ key: 'rs485' }])) && /ESP32-C3 gewünscht/.test(texts(board, [{ key: 'mcu', id: 'esp32c3' }])) && /12 V gewünscht/.test(texts(board, [{ key: 'vin', v: 12 }])), 'Schnittstelle, Controller, Eingangsspannung')
}
{
  const r = quick('Regler 12 V auf 5 V, 1 A, ohne Mikrocontroller')
  ok(r.s.plan!.req.railCurrent === 1 && r.wants.some(w => w.key === 'railAmps' && w.v === 1), '„1 A" gehört zur 5-V-Schiene')
}

console.log('Antworten brauchen einen Nachweis')
{
  const all = [...DEVICES.flatMap(d => d.questions), ...COMMON].flatMap(q => q.options.map(o => ({ q, o })))
  const loose = all.filter(({ o }) => !o.set && !o.open && !o.want && !o.info).map(({ q, o }) => `${q.field}: ${o.text}`)
  ok(!loose.length, `alle ${all.length} Antworten: Wirkung, Nachweis, offener Punkt oder reine Angabe ${loose.join(', ')}`)
  const t = 'Steuerung für mein Garagentor, entscheide selbst', s = new Session(), p = s.planDesign({ text: t }) as unknown as { coverage: { open: string[]; done: string[] } }
  ok(p.coverage.open.some(o => /^Relais mit potentialfreiem Kontakt/.test(o)) || relayPlanned(s.plan!.blocks) > 0, 'Garagentor: Der potentialfreie Kontakt steht schon vor dem Bau als offen da')
  const b = quick(t), cov = fullCoverage(b.s.plan!.req, b.s.plan!, [], new Map([['relais.aufgabe', 'Tastereingang des Antriebs: 1 Relais, potentialfreier Kontakt']]), b.board)
  ok(builtFacts(b.board).relay >= 1 || cov.open.some(o => /^Relais mit potentialfreiem Kontakt/.test(o)) && cov.by_hand.some(h => /nie direkt an einen fremden Tastereingang/.test(h.how)), 'und nach dem Bau, mit dem Weg von Hand')
  // Platine mit Relais aus eigenen Daten: Spule am Transistor, Kontakte an der Klemme
  const pad = (num: string, net: number) => ({ num, type: 'smd', shape: 'rect', at: { x: 0, y: 0 }, size: { x: 1, y: 1 }, rot: 0, layers: ['F.Cu'], net })
  const fp = (ref: string, value: string, lib: string, nets: number[]) => ({ ref, value, lib, at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: nets.map((n, i) => pad(String(i + 1), n)), texts: [], props: {} })
  const rel = (com: number) => ({ ...b.board, nets: ['', 'GND', 'VIN', 'REL1', 'REL_G', 'REL_COIL', 'K_COM', 'K_NO'], footprints: [fp('U1', 'ESP32-S3', 'RF_Module:ESP32-S3-WROOM-1', [3, 1]), fp('R1', '100', 'R', [3, 4]), fp('R2', '10k', 'R', [4, 1]), fp('Q1', 'NMOS', 'SOT-23', [4, 1, 5]), fp('K1', 'Relais', 'Relay_THT:X', [2, 5, com, 7]), fp('J1', 'Kontakt', 'TerminalBlock:X', [com, 7])] }) as unknown as Board
  ok(builtFacts(rel(6)).relay === 1 && builtFacts(rel(6)).load === 1 && builtFacts(rel(6)).safeoff && builtFacts(rel(2)).relay === 0, 'Relais mit freien Kontakten zählt, mit einem Kontakt an der Versorgung nicht')
  const rf = quick('ESP32 mit RC522 RFID Leser und INA219 Strommessung, 1 Lastausgang, 24 V').board, none = { ...rf, footprints: rf.footprints.filter(f => !/^INA/.test(f.value) && !f.pads.some(p => /RFID_/.test(rf.nets[p.net]) && /^J/.test(f.ref))) }
  ok(!deviations(rf, [{ key: 'isense' }, { key: 'rfid' }]).length && ['isense', 'rfid'].every(k => deviations(none, [{ key: 'isense' }, { key: 'rfid' }]).some(d => d.key === k)), 'Strommessung und RFID-Anschluss: Nachweis gefunden, Fehlen gemeldet')
  const m = quick('ESP32-S3 mit 2 Relais und CAN, 24 V'), w = wantsFromAnswers(new Map([['relais.ausfall', 'alle Ausgänge aus'], ['bus.abschluss', 'egal'], ['sensor.schutz', 'nein, der Schutz auf der Platine genügt']]))
  const d = deviations(m.board, w).map(x => x.key); ok(d.join() === 'cellguard', `Pull-down und Lötbrücke gefunden, fehlender Zellenschutz gemeldet (${d.join()})`)
}

console.log('Rückfrage bei nicht zugeordneter Zahl')
{
  const t = 'Modellbahn: 8 Weichenantriebe schalten, 16 V DC Netzteil, RS485, ESP32', p = new Session().planDesign({ text: t }) as unknown as Plan
  ok(p.open_questions[0]?.field === 'anzahl' && p.open_questions[0].suggest === '8 Lastausgänge', '„8 Weichenantriebe": gefragt, Vorschlag 8 Lastausgänge')
  const r = quick(t); ok(builtFacts(r.board).load === 8, 'nach der Antwort sind es acht')
  ok(!strayCount('ESP32-S3 mit 2 LEDs, 4 Lagen, 3 Jahre Laufzeit, 24 V, Version 5', parseRequirements('ESP32-S3 mit 2 LEDs, 4 Lagen, 3 Jahre Laufzeit, 24 V, Version 5').req), 'Lagen, Jahre, Volt und Version sind keine Anzahl')
  const q = new Session().planDesign({ text: 'ESP32-S3 mit USB-C, 3 LEDs und 2 Tastern' }) as unknown as Plan
  ok(!!q.assumptions?.some(a => a.text === 'Anzahl: 2 Taster, 3 Status-LEDs'), 'gezählte Bauteile stehen bei den Annahmen')
}

console.log('Sperre im Urteil')
{
  const s = new Session(); s.buildDesign({ text: 'ESP32-C3 mit 2 LEDs, USB-C', approval: 'decide' })
  const b = s.board!, gate = () => (s.scoreDesign({}) as { gates: { ok: boolean; title: string; detail: string }[] }).gates.find(g => /Wunsch/.test(g.title))
  ok(!!b.design?.want?.some(w => w.key === 'led' && w.n === 2) && gate()?.ok === true, 'Forderungen gehören zur Platine, Prüfpunkt erfüllt')
  ok(wishDeviations(loadProject(saveProject(b)))?.length === 0, 'überstehen Speichern und Öffnen')
  s.board = { ...b, design: { ...b.design!, want: [...b.design!.want!.filter(w => w.key !== 'led'), { key: 'led', n: 3 }] } }
  const rel = s.releaseCheck({}) as unknown as { verdict: string }, st = s.designStatus() as { stage: number; next: { tool: string } }
  ok(gate()?.ok === false && rel.verdict === 'nicht fertig' && st.stage === 4, `Abweichung sperrt: ${gate()?.detail}`)
  let e = ''; try { s.acceptWarning({ action: 'accept', keys: ['wish'] }) } catch (x) { e = (x as Error).message }
  s.acceptWarning({ action: 'accept', keys: ['wish'], reason: 'Nutzer will nur zwei' })
  ok(/Begründung/.test(e) && gate()?.ok === true && s.board.design!.assumptions.some(a => /Geändert gegenüber dem Wunsch/.test(a)), 'will der Nutzer es anders: mit Begründung freigeben, die Änderung steht im Projekt')
}
console.log(fails ? `\n${fails} FEHLER` : '\nGewünscht gegen gebaut: alles in Ordnung')
process.exit(fails ? 1 : 0)
