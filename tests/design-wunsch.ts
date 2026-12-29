// Wünsche in Worten → Anforderungen: Jede Zeile ist ein Auftrag, wie ihn jemand schreibt, mit dem erwarteten Ergebnis.
// Eine falsch gelesene Zahl führt zu einer falschen Platine; was offen ist, muss als Frage herauskommen.
//   npx tsx tests/design-wunsch.ts
import { applyAnswerEx, checkRequirements, coerceRequirements, defaultRequirements, openQuestions, parseRequirements, REQUIREMENTS_SCHEMA, sensorWishes, type Requirements } from '../src/core/design/requirements'
import { diffRequirements, REVISE_SCHEMA, reviseRequirements } from '../src/core/design/revise'
import { controllerFromValue } from '../src/core/design/controllers'

let fails = 0
const ok = (c: boolean, m: string) => { if (!c) { console.log(' FEHLER ' + m); fails++ } }

interface Want {
  /** Versorgung: 'usb', 'akku', '24' (Netzteil ±10 %), '12-24' (genau dieser Bereich), 'pack 7.4' (Li-Ion-Pack), '?' (offen, wird gefragt) */
  p?: string
  load?: number; led?: number; motor?: number; button?: number; input?: number
  /** Strom je Last, je Motor (A); '?' = nicht gelesen */
  lc?: number | '?'; mc?: number | '?'; mv?: number; lv?: number
  mcu?: string; has?: string; not?: string
  /** Stichwörter unter „fehlt im Baukasten"; '' = nichts darf fehlen */
  miss?: string
  /** Fragen, die gestellt werden müssen bzw. nicht gestellt werden dürfen */
  q?: string; nq?: string
  b?: [number, number] | null; layers?: number; qty?: number; ac?: number; rails?: string; x?: string; blocks?: boolean
}
const T: [string, Want][] = [
  // --- Verneinung und Gegensatz
  ['Steuerung ohne Akku mit 230 V und 2 Relais', { miss: 'Netzspannung', load: 2, not: 'lipo' }],
  ['ESP32 ohne WLAN mit Relais, 24 V', { p: '24', load: 1, not: 'wifi' }],
  ['kein CAN mit RS485, Netzteil 12 V', { p: '12', has: 'rs485', not: 'can' }],
  ['kein RS485 sondern CAN an 24 V', { p: '24', has: 'can', not: 'rs485' }],
  ['kein RS485, sondern CAN an 24 V', { p: '24', has: 'can', not: 'rs485' }],
  ['nicht nur WLAN sondern auch CAN, 12 V Netzteil', { p: '12', has: 'wifi can' }],
  ['ohne WLAN und Bluetooth, 3 Relais, 24 V', { load: 3, not: 'wifi' }],
  ['weder WLAN noch CAN, nur RS485, 24 V', { has: 'rs485', not: 'wifi can' }],
  ['ohne Display aber mit 2 Tastern, USB', { p: 'usb', miss: '', button: 2 }],
  ['4 Relais, keine Motoren, 12 V', { load: 4, motor: 0, not: 'motor' }],
  ['Schaltung ohne Netzspannung, 24 V, 4 Relais', { p: '24', miss: '', load: 4 }],
  ['nicht für 230 V gedacht, 12 V Eingang mit 2 Relais', { p: '12', miss: '', load: 2 }],
  ['kein Betrieb mit 230 V, nur 24 V DC, 2 Relais', { p: '24', miss: '', load: 2 }],
  ['WLAN ist nicht nötig 4 Relais an 24 V', { load: 4, not: 'wifi', p: '24' }],
  ['4 Relais und WLAN ist nicht nötig, 24 V', { load: 4, not: 'wifi' }],
  ['4 Relais an 24 V, WLAN brauche ich nicht', { load: 4, not: 'wifi' }],
  ['without WiFi with CAN, 12 V supply', { p: '12', has: 'can', not: 'wifi' }],
  ['24 V statt 12 V, 2 Relais', { p: '24', load: 2 }],
  ['nicht 12 V sondern 24 V, 4 Relais', { p: '24', load: 4 }],
  ['RS485 statt CAN, 24 V', { has: 'rs485', not: 'can' }],
  ['Motoren statt Relais, 9 V', { has: 'motor', not: 'load' }],
  ['ohne SD-Karte mit Display, USB', { miss: 'Display' }],
  ['kein Schrittmotor, sondern 2 DC-Motoren an 9 V', { motor: 2, miss: '' }],
  // --- 2S (Akku) gegen 2 s (Zeit)
  ['Akku-Platine, schaltet nach 2 s ab', { p: 'akku' }],
  ['Akku-Sensor, sendet alle 10 s per WLAN', { p: 'akku', has: 'wifi' }],
  ['Akku, Relais fällt nach 5s ab', { p: 'akku', load: 1 }],
  ['Li-Ion-Akku, Taster 3 s drücken zum Ausschalten, ESP32', { p: 'akku' }],
  ['2S LiPo mit 2 Motoren', { p: 'pack 7.4', motor: 2 }],
  ['2s LiPo, 2 LEDs', { p: 'pack 7.4', led: 2 }],
  ['2 S Akku mit 4 LEDs', { p: 'pack 7.4', led: 4 }],
  ['LiPo 3S, 2 Relais', { p: 'pack 11.1', load: 2 }],
  ['3S2P Li-Ion Akku, LED-Streifen', { p: 'pack 11.1' }],
  ['Li-Ion-Akku 1S mit ESP32', { p: 'akku' }],
  ['zwei Li-Ion-Zellen in Reihe, ESP32', { p: 'pack 7.4', nq: 'cells' }],
  ['2 Li-Ion-Zellen parallel, ESP32', { p: 'akku', nq: 'cells' }],
  ['2x 18650 in Reihe mit ESP32', { p: 'pack 7.4' }],
  ['2x 18650 parallel mit ESP32', { p: 'akku' }],
  ['zwei 18650 und ESP32', { q: 'cells' }],
  ['4S LiFePO4, 2 Relais', { p: '10-14.6' }],
  ['eine LiFePO4-Zelle, ESP32', { miss: 'LiFePO4-Zelle' }],
  ['Bleiakku 12 V, 2 Relais', { p: '10.5-14.7' }],
  ['12 V Kfz-Bordnetz, 2 Relais', { p: '9-16' }],
  ['4 AA-Batterien, ESP32 mit 2 LEDs', { p: '3.6-6.4', not: 'lipo', led: 2 }],
  // --- Strom: Netzteil, Last oder Motor
  ['24 V 3 A Netzteil mit 4 Relais', { p: '24', load: 4, lc: 0.2 }],
  ['24 V 3 A Versorgung und 4 Ventile', { p: '24', load: 4, lc: '?', q: 'loadCurrent' }],
  ['Versorgung mit 24 V 3 A für 4 Ventile', { p: '24', load: 4, lc: '?', q: 'loadCurrent' }],
  ['Netzteil 12 V/5 A, 2 LED-Streifen', { p: '12', load: 2, lc: '?', q: 'loadCurrent' }],
  ['Netzteil 24 V, 3 A, 4 Ventile', { p: '24', load: 4, lc: '?' }],
  ['4 Ventile je 1 A am 24-V-Netzteil mit 5 A', { p: '24', load: 4, lc: 1 }],
  ['LED-Streifen 12 V 3 A, Netzteil 12 V', { p: '12', load: 1, lc: 3 }],
  ['Eingang 24 V 10 A, 4 Ausgänge je 2 A', { p: '24', load: 4, lc: 2 }],
  ['2 Lüfter mit 500 mA, 12 V', { p: '12', load: 2, lc: 0.5 }],
  ['2 Pumpen 1,5 A, 12 V Netzteil 5 A', { p: '12', load: 2, lc: 1.5 }],
  ['4 Lastausgänge, zusammen 5 A, 24 V', { load: 4, lc: '?', q: 'loadCurrent' }],
  ['Sicherung 3 A, 24 V, 2 Ventile', { load: 2, lc: '?', x: 'protect' }],
  ['2 Motoren mit 6 V, Netzteil 12 V 4 A', { p: '12', motor: 2, mv: 6, mc: '?' }],
  ['2 Motoren je 800 mA an 9 V', { p: '9', motor: 2, mc: 0.8 }],
  ['12V 2A power supply, 3 fans at 300 mA each', { p: '12', load: 3, lc: 0.3 }],
  ['2 Ventile je 0,5 A und 1 Pumpe mit 2 A, 24 V', { load: 3, lc: 2 }],
  ['4 Relais, Kontakte 10 A, 24 V', { load: 4, lc: 0.2 }],
  ['24 V, 2 Lampen, 1.500 mA je Lampe', { load: 2, lc: 1.5 }],
  ['5-V-Ausgang mit 2 A und 4 Relais, Eingang 24 V', { p: '24', load: 4, lc: 0.2, rails: '5 3.3' }],
  ['Ladestrom 500 mA, Akku, 2 LED-Streifen', { p: 'akku', load: 2, lc: '?' }],
  // --- Spannungen
  ['Eingang 12-24 V, 2 Relais', { p: '12-24' }],
  ['12/24 V Eingang, 2 Relais', { p: '12-24' }],
  ['läuft mit 12 oder 24 V, 2 Relais', { p: '12-24' }],
  ['24 V ±20 %, 2 Relais', { p: '19.2-28.8' }],
  ['Eingang bis 30 V, 2 Relais', { p: '?', q: 'power' }],
  ['LED-Streifen 12 V, Netzteil 24 V', { p: '24', lv: 12 }],
  ['24VDC, 4 Relais', { p: '24', load: 4 }],
  ['12 VDC Netzteil, ESP32', { p: '12' }],
  ['Versorgung 7,5 V, 2 LEDs', { p: '7.5', led: 2 }],
  ['zwölf Volt Netzteil, zwei Relais', { p: '12', load: 2 }],
  ['vierundzwanzig Volt, vier Relais', { p: '24', load: 4 }],
  ['sechzehn Volt Netzteil, zwei Relais', { p: '16', load: 2 }],
  ['Versorgung 5V0 an Klemme, ESP32', { p: '5' }],
  ['230V Steuerung mit 2 Relais', { miss: 'Netzspannung' }],
  ['220 V Lampe schalten', { miss: 'Netzspannung' }],
  ['400 V Drehstrommotor schalten, 24 V Steuerspannung', { miss: 'Netzspannung', p: '24' }],
  ['24 V AC vom Klingeltrafo, 1 Relais', { ac: 24, q: 'acSupply' }],
  ['Eingang 72 V, 2 Relais', { p: '?', miss: '72 V' }],
  ['±12 V Versorgung für eine Messschaltung', { miss: 'Symmetrische Spannung' }],
  ['ohne USB, Netzteil 5 V, ESP32', { p: '5' }],
  ['Spannungsregler von 24 V auf 5 V', { p: '24', rails: '5', mcu: 'none' }],
  ['Spannungsregler 12 V auf 9 V', { miss: 'Ausgangsspannung 9 V' }],
  ['USB-C, ESP32 und 2 LEDs', { p: 'usb', led: 2 }],
  ['USB-C PD mit 20 V, LED-Streifen', { miss: 'USB Power Delivery' }],
  ['12 V, äh nein, 24 V, 2 Relais', { p: '24' }],
  ['2 Eingänge 0-10 V, 24 V', { p: '24', miss: '' }],
  ['Netzteil, ESP32, 2 LEDs', { p: '?', q: 'power' }],
  // --- mehrere Lasten, Anzahlen
  ['2 Relais und 3 Ventile, 24 V', { load: 5 }],
  ['2 Lüfter, 1 Pumpe und 4 LED-Streifen an 12 V', { load: 7, led: 0 }],
  ['4 Relais für 4 Pumpen, 24 V', { load: 4 }],
  ['4 Relais für 2 Pumpen und 2 Ventile, 24 V', { load: 4 }],
  ['1 Lastausgang für eine Pumpe, 12 V', { load: 1 }],
  ['2 Ausgänge: 1 Pumpe, 1 Lüfter, 12 V', { load: 2 }],
  ['ein Relais und zwei Lüfter, 12 V', { load: 3 }],
  ['zwei Lüfter und Pumpe an 12 V', { load: 3, q: 'counts.load' }],
  ['mehrere Ventile an 24 V', { q: 'counts.load' }],
  ['zwei 24-V-Relais und 3 LEDs', { p: '24', load: 2, led: 3 }],
  ['4 Stück Relais, 24 V', { load: 4, qty: 5 }],
  ['20 Relais an 24 V', { miss: '20 Lastausgänge' }],
  ['6 Motoren an 9 V', { motor: 6, blocks: true }],
  ['Zwei 6-V-Motoren und Netzteil 12 V', { motor: 2, mv: 6, p: '12' }],
  ['2 DC-Motoren und 1 Getriebemotor an 9 V', { motor: 3 }],
  ['2 Motoren und 4 LEDs an 6 V', { motor: 2, led: 4 }],
  ['3 rote und 2 grüne LEDs, USB', { led: 5 }],
  ['ein paar LEDs, USB', { q: 'counts.led' }],
  ['Pflichtenheft: ESP32 an 24 V', { load: 0 }],
  ['Tageslichtsensor mit ESP32, USB', { load: 0 }],
  ['geschützt gegen Verpolung, ESP32, 12 V', { load: 0 }],
  ['5 LEDs sollen leuchten, USB', { load: 0, led: 5 }],
  ['Achtung Relais mit 24 V', { load: 1 }],
  ['nach 2 min Pumpe aus, 12 V', { load: 1 }],
  ['alle 10 Minuten Relais schalten, 24 V', { load: 1 }],
  ['Funk mit 2,4 GHz, LED an USB', { led: 1, has: 'wifi' }],
  ['2 Schütze ansteuern, 24 V', { load: 2 }],
  ['Relais 1 bis 4 über Taster, 24 V', { load: 4 }],
  ['3-Phasen-Motor über Schütz schalten, Steuerspannung 24 V', { p: '24', load: 1, not: 'motor', miss: '' }],
  ['Motor an 9 V', { p: '?', motor: 2, mv: 9, q: 'counts.motor' }],
  ['Status-LEDs, ESP32, USB', { q: 'counts.led' }],
  ['Dimmer 24 V 5 A, 4 Kanäle, max. 1,25 A pro Kanal', { p: '24', load: 4, lc: 1.25 }],
  ['2 Pumpen (12 V, je 3,5 A) und 1 Heizung 12 V 5 A', { load: 3, lc: 5 }],
  ['4x LED-Streifen je 60 W bei 24 V', { p: '24', load: 4, lc: 2.5 }],
  ['Eingang 10-30 V DC, 2 Ausgänge 24 V/2 A', { p: '10-30', load: 2, lc: 2, lv: 24 }],
  ['schaltet ab, wenn die 12-V-Batterie unter 11,5 V fällt', { p: 'pack 12' }],
  ['Sirene 12 V 1 A und Akkupufferung', { p: '?', load: 1, lc: 1, q: 'power' }],
  ['Türöffner 12 V 500 mA über RS485 ansteuern, Klemme 24 V', { p: '24', load: 1, lc: 0.5, lv: 12 }],
  ['Heizpatrone 24 V 40 W, Lüfter 24 V 0,1 A', { p: '24', load: 2, lc: 1.67 }],
  ['2 Heizungen mit 40 W, 1 Lüfter 0,1 A, 24 V', { load: 3, lc: '?', q: 'loadCurrent' }],
  ['Fahrradlicht mit 1S2P 18650 und USB-C laden', { p: 'akku', has: 'lipo' }],
  ['8 Kanäle, 24 V, je Kanal 500 mA, gemeinsame Masse', { p: '24', load: 8, lc: 0.5 }],
  ['Eingangsspannung zwischen 18 und 30 Volt, 2 Ventile', { p: '18-30', load: 2 }],
  // --- Mikrocontroller
  ['Raspberry Pi Pico 2 Steuerung, 24 V, 2 Relais', { mcu: 'rp2350', load: 2, q: 'mcuAlt' }],
  ['Raspberry Pi Pico 2W mit USB', { mcu: 'rp2350', q: 'mcuAlt' }],
  ['Raspberry Pi Pico mit 2 Relais, 12 V', { mcu: 'pico', load: 2, nq: 'mcu' }],
  ['Raspberry Pi Pico, 2 Relais, 12 V', { mcu: 'pico', load: 2, nq: 'mcu' }],
  ['Raspberry Pi Pico 2 Relais, 12 V', { q: 'mcu' }],
  ['NodeMCU ESP32 mit 2 Relais, USB', { mcu: 'esp32wroom32' }],
  ['Wemos D1 mini, USB', { mcu: 'esp8266' }],
  ['STM32F4 an 24 V, 2 Relais', { mcu: 'stm32', q: 'mcuAlt' }],
  ['kein ESP32 sondern ESP8266, USB', { mcu: 'esp8266' }],
  ['ohne Mikrocontroller, 2 LEDs, USB', { mcu: 'none', led: 2 }],
  ['2 Relais an 24 V', { q: 'mcu' }],
  // --- Platine und Stückzahl
  ['Platine 80 x 60 mm, ESP32, USB', { b: [80, 60] }],
  ['ESP32, USB, 100x80x1,6 mm', { b: [100, 80] }],
  ['8 x 6 cm Platine, ESP32, USB', { b: [80, 60] }],
  ['80 mm x 60 mm, ESP32, USB', { b: [80, 60] }],
  ['Platine 80x60, ESP32, USB', { b: [80, 60] }],
  ['Gehäuse 100 x 60 mm, ESP32, USB', { b: null, q: 'board' }],
  ['Feinsicherung 5x20 mm, 24 V, 2 Relais', { b: null, nq: 'board', x: 'protect' }],
  ['4-lagig, ESP32, USB', { layers: 4, miss: '' }],
  ['6 Lagen, ESP32, USB', { miss: '6 Lagen' }],
  ['5 Stück, ESP32, USB', { qty: 5 }],
  ['Stückzahl 25, ESP32, USB', { qty: 25 }],
  ['1.000 Stück, ESP32, USB', { qty: 1000 }]
]
const near = (a: number, b: number) => Math.abs(a - b) < 0.051
for (const [text, w] of T) {
  const { req: r, known } = parseRequirements(text), qs = openQuestions(r, known).map(q => q.field), bad: string[] = []
  const eq = (n: string, got: unknown, want: unknown) => { if (want !== undefined && got !== want) bad.push(`${n} ${String(got)} statt ${String(want)}`) }
  if (w.p === '?') { if (known.includes('power')) bad.push(`Versorgung ${r.power.vMin}–${r.power.vMax} V gilt als bekannt`) }
  else if (w.p) {
    const pk = w.p.startsWith('pack ') ? Number(w.p.slice(5)) : 0, rg = w.p.split('-').map(Number)
    const [src, lo, hi] = w.p === 'usb' ? ['usb', 4.5, 5.5] : w.p === 'akku' ? ['battery', 3, 4.2] : pk ? ['dc', pk * 0.75, pk * 4.2 / 3.7] : rg.length === 2 ? ['dc', rg[0], rg[1]] : ['dc', rg[0] * 0.9, rg[0] * 1.1]
    if (!known.includes('power') || r.power.source !== src || !near(r.power.vMin, lo as number) || !near(r.power.vMax, hi as number)) bad.push(`Versorgung ${r.power.source} ${r.power.vMin}–${r.power.vMax} V statt ${w.p}`)
  }
  for (const k of ['led', 'load', 'motor'] as const) eq(k, r.counts[k], w[k])
  for (const k of ['button', 'input'] as const) eq(k, r.counts[k] ?? 0, w[k])
  eq('Laststrom', known.includes('loadCurrent') ? r.loadCurrent : '?', w.lc); eq('Motorstrom', r.motorCurrent ?? '?', w.mc)
  eq('Motorspannung', r.motorVoltage, w.mv); eq('Lastspannung', r.loadVoltage, w.lv); eq('Controller', r.mcu, w.mcu); eq('Wechselspannung', r.acInput, w.ac)
  eq('Lagen', r.board.layers, w.layers); eq('Stückzahl', r.qty, w.qty); eq('Schienen', r.rails.join(' '), w.rails)
  if (w.b !== undefined) eq('Größe', r.board.w === undefined ? 'null' : `${r.board.w}x${r.board.h}`, w.b ? w.b.join('x') : 'null')
  for (const f of w.has?.split(' ') ?? []) if (!r.features.includes(f as 'can')) bad.push(`${f} fehlt`)
  for (const f of w.not?.split(' ') ?? []) if (r.features.includes(f as 'can')) bad.push(`${f} zu viel`)
  if (w.x && !r.extras?.includes(w.x as 'protect')) bad.push(`${w.x} fehlt`)
  if (w.miss === '' ? r.missing?.length : w.miss && !r.missing?.some(m => m.startsWith(w.miss!))) bad.push(`fehlt-Liste: ${(r.missing ?? []).map(m => m.split(':')[0]).join(', ') || '–'}`)
  if (w.q && !qs.includes(w.q)) bad.push(`Frage ${w.q} nicht gestellt (${qs.join(', ') || 'keine'})`)
  if (w.nq && qs.includes(w.nq)) bad.push(`Frage ${w.nq} überflüssig`)
  if (w.blocks && !checkRequirements(r).some(i => i.blocking)) bad.push('Prüfung hält nicht an')
  ok(!bad.length, `„${text}": ${bad.join(' · ')}`)
}
ok(new Set(T.map(x => x[0])).size === T.length && T.length >= 80, 'Tabelle: mindestens 80 verschiedene Wünsche')

// ---------- Antworten auf Rückfragen ----------
const base = parseRequirements('2 Ventile, ESP32, Netzteil 24 V').req
const A: [string, string, (r: Requirements) => unknown, unknown][] = [
  ['power', '2S LiPo', r => `${r.power.source} ${r.power.vMin}-${r.power.vMax}`, 'dc 5.6-8.4'],
  ['power', '12-24 V', r => `${r.power.vMin}-${r.power.vMax}`, '12-24'],
  ['power', '9 bis 36 V', r => `${r.power.vMin}-${r.power.vMax}`, '9-36'],
  ['power', '18650', r => r.power.source, 'battery'],
  ['power', 'Akku 2000 mAh', r => r.power.source, 'battery'],
  ['power', '12', r => `${r.power.source} ${r.power.vMax}`, 'dc 13.2'],
  ['power', 'USB-C (5 V)', r => r.power.source, 'usb'],
  ['power', 'Akku (Li-Ion)', r => r.power.source, 'battery'],
  ['power', '230 V', () => 'offen', undefined],
  ['power', 'zwei 18650', () => 'offen', undefined],
  ['power', 'bis 30 V', () => 'offen', undefined],
  ['power', '24 V AC', r => r.acInput, 24],
  ['loadCurrent', '2 Ausgänge je 500 mA', r => r.loadCurrent, 0.5],
  ['loadCurrent', 'bis 3 A', r => r.loadCurrent, 3],
  ['loadCurrent', '0,5', r => r.loadCurrent, 0.5],
  ['loadCurrent', '48 W', r => r.loadCurrent, 2],
  ['loadCurrent', '500', () => 'offen', undefined],
  ['loadCurrent', '25 A', r => r.loadCurrent, 25],
  ['motorVoltage', '2 Motoren mit 6 V', r => r.motorVoltage, 6],
  ['motorVoltage', '3,7 V (Li-Ion)', r => r.motorVoltage, 3.7],
  ['motorVoltage', '2S', r => r.motorVoltage, 7.4],
  ['counts.load', 'etwa 4', r => r.counts.load, 4],
  ['counts.load', '20', r => !!r.missing?.some(m => m.startsWith('20 Lastausgänge')), true],
  ['counts.load', 'keine', r => r.features.includes('load'), false],
  ['cells', 'in Reihe', r => r.power.vMax, 8.4],
  ['cells', 'Parallel (1S, 3,7 V)', r => r.power.source, 'battery'],
  ['board', '90 x 50', r => `${r.board.w}x${r.board.h}`, '90x50']
]
for (const [field, answer, get, want] of A) {
  const start = field === 'cells' ? parseRequirements('zwei 18650, ESP32').req : base, res = applyAnswerEx(start, field, answer)
  if (want === undefined) ok(!res.understood && !!res.note && JSON.stringify(res.req.power) === JSON.stringify(start.power), `Antwort „${answer}" (${field}): nicht still übernehmen, sondern nachfragen`)
  else ok(res.understood && get(res.req) === want, `Antwort „${answer}" (${field}): ${String(get(res.req))} statt ${String(want)}${res.understood ? '' : ' – ' + res.note}`)
}
ok(/24 V/.test(applyAnswerEx(base, 'loadCurrent', '48 W').note ?? ''), 'Leistung statt Strom: der Rechenweg steht in der Rückmeldung')

// ---------- Prüfung und Modell-JSON ----------
{
  const strip = parseRequirements('LED-Streifen 12 V, Netzteil 24 V').req
  ok(checkRequirements(strip).some(i => i.text.includes('12-V-Netzteil')), 'Lasten für 12 V an 24 V: Hinweis, dass die Klemmen die Eingangsspannung führen')
  ok(!checkRequirements(parseRequirements('LED-Streifen 24 V, Netzteil 24 V').req).some(i => i.text.startsWith('Lasten für')), 'gleiche Spannung: kein Hinweis')
  const m = coerceRequirements({ features: ['load', 'motor', 'led'], counts: { load: 12, motor: 6, led: 40 } }, defaultRequirements('x'))
  ok(m.counts.load === 12 && m.counts.motor === 6 && checkRequirements(m).some(i => i.blocking && i.text.startsWith('6 Motoren')), `Modell-JSON: Lasten und Motoren nicht still gekürzt (${m.counts.load}, ${m.counts.motor})`)
  ok(m.counts.led === 16 && !!m.missing?.some(x => x.startsWith('40 Status-LEDs')), 'Modell-JSON: 40 LEDs werden gemeldet, nicht nur auf 16 gekürzt')
  const big = coerceRequirements({ board: { w: 600, h: 80 } }, defaultRequirements('x'))
  ok(checkRequirements(big).some(i => i.blocking && i.text.startsWith('Platinengröße')), 'Modell-JSON: 600 mm nicht still auf 500 mm gekürzt')
  const aa = checkRequirements(parseRequirements('2 AA-Batterien, ESP32').req)
  ok(aa.some(i => i.blocking && i.text.includes('Aufwärtswandler')), 'zwei Mignonzellen reichen nicht für 3,3 V')
  const s = sensorWishes('ohne Drucksensor sondern Temperatursensor')
  ok(s.bus, 'Sensorwunsch nach „sondern" zählt')
  // was der Parser nicht kennt, geht nicht still verloren
  const lost = (x: string) => checkRequirements(parseRequirements(x).req).find(i => i.text.includes('keinem Baustein zuordnen'))?.text ?? ''
  ok(lost('Modelleisenbahn: 16 LEDs und 4 Weichen, 12 V').includes('„4 Weichen"'), 'unbekannte Teile mit Anzahl werden genannt')
  ok(!lost('4 Relais, 2 Taster, 8 LEDs, 3 Sensoren, 5 Stück, 2 Lagen, 10 Sekunden, ESP32, 24 V'), 'bekannte Teile und Größen: keine Meldung')
  // Controller: was anstelle des genannten gebaut wird, steht offen da
  const e = parseRequirements('ESP32 mit 2 LEDs, USB').req
  ok(checkRequirements(e).some(i => !i.blocking && /ohne Variante.*ESP32-S3/.test(i.text)), '„ESP32" ohne Variante: Hinweis auf den ESP32-S3')
  ok(!checkRequirements(parseRequirements('ESP32-S3 mit 2 LEDs, USB').req).some(i => /ohne Variante/.test(i.text)), 'genannter ESP32-S3: kein Hinweis')
  ok(checkRequirements(parseRequirements('RP2040 mit 2 LEDs, USB').req).every(i => !i.text.startsWith('RP2040')) && parseRequirements('RP2040 mit 2 LEDs, USB').req.mcu === 'rp2040', 'RP2040: als einzelner Chip geplant')
  ok(controllerFromValue('Raspberry Pi Pico 2')?.id === 'rp2350' && controllerFromValue('Raspberry Pi Pico')?.id === 'pico', 'Modellwert „Raspberry Pi Pico 2" ist nicht der Pico')
}

// ---------- Nachträge: jede Änderung muss in der Liste stehen ----------
{
  const a = parseRequirements('2 Motoren mit 6 V je 1 A, Netzteil 12 V, Platine 80 x 60 mm, ESP32').req
  const b: Requirements = { ...a, board: {} }; delete b.motorVoltage; delete b.motorCurrent
  const d = diffRequirements(a, b)
  ok(d.some(x => /^Motorspannung: 6 V → nicht angegeben/.test(x)), `weggefallene Motorspannung wird genannt (${d.join(' · ')})`)
  ok(d.some(x => /^Platinengröße: 80 × 60 mm → nicht vorgegeben/.test(x)), 'weggefallene Platinengröße wird genannt')
  ok(d.some(x => /^Strom je Motor: 1 A → nicht angegeben/.test(x)), 'weggefallener Motorstrom wird genannt')
  ok(diffRequirements(a, { ...a, board: { w: 90 } }).some(x => x === 'Platinengröße: 90 × offen mm'), 'nur eine Seite vorgegeben: auch das ist eine Änderung')
  ok(diffRequirements(a, a).length === 0, 'ohne Änderung keine Zeile')
  const m = reviseRequirements(a, 'die Motoren brauchen 2 A')
  ok(m.motorCurrent === 2 && diffRequirements(a, m).some(x => x === 'Strom je Motor: 2 A'), 'Nachtrag „Motoren brauchen 2 A" wird übernommen und gezeigt')
  const ac = reviseRequirements(a, 'Versorgung doch 24 V AC vom Trafo')
  ok(ac.acInput === 24 && checkRequirements(ac).some(i => i.blocking && i.text.startsWith('Wechselspannung')), 'Nachtrag „24 V AC": hält an, statt Gleichspannung anzunehmen')
  for (const [n, s] of [['REQUIREMENTS_SCHEMA', REQUIREMENTS_SCHEMA], ['REVISE_SCHEMA', REVISE_SCHEMA]] as const) {
    const { required, properties } = s as { required: string[]; properties: object }
    ok(new Set(required).size === required.length && required.every(k => k in properties), `${n}: Pflichtfelder einmalig und beschrieben (${required.join(', ')})`)
  }
}

console.log(fails ? `\n${fails} FEHLER` : `\nWünsche: ${T.length} Aufträge und ${A.length} Antworten richtig gelesen`)
process.exit(fails ? 1 : 0)
