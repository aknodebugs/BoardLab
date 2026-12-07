// Autonomer Entwurf, Phasen 1–3: Anforderungen lesen → Architektur planen → Schaltplan bauen (braucht die Bibliothek
// für den Bau-Teil):  npx tsx tests/design.ts [Bibliotheksordner]
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { KICAD_SYM_DIR, fpPath, mergeExtends, parseKicadFootprint, parseKicadSymbols, type LibSymbol } from '../src/core/library/kicadLib'
import { applyAnswer, coerceRequirements, defaultRequirements, openQuestions, parseRequirements, REQUIREMENTS_SCHEMA, validateRequirements, type Requirements } from '../src/core/design/requirements'
import { connectorBlock, decisionText, planDesign, SAFE_GPIO, type DesignPlan } from '../src/core/design/plan'
import { buildFromPlan, planFootprints, planSymbols } from '../src/core/design/build'
import { buildNetlist, emptySchematic } from '../src/core/schematic/schematic'
import { emptyBoard, syncToBoard } from '../src/core/schematic/toBoard'
import type { Footprint } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const has = (p: DesignPlan, id: string) => p.blocks.some(b => b.block.id === id)

console.log('Anforderungen lesen')
const A = parseRequirements('ESP32 Steuerung mit CAN und 2 Relais, 24 V Versorgung')
ok(A.req.mcu === 'esp32s3' && A.known.includes('mcu'), 'ESP32 erkannt')
ok(A.req.power.source === 'dc' && A.req.power.vMin <= 24 && A.req.power.vMax >= 24 && A.known.includes('power'), `24 V Netzteil: ${A.req.power.source} ${A.req.power.vMin}–${A.req.power.vMax} V`)
ok(A.req.features.includes('can') && A.req.features.includes('load') && A.req.counts.load === 2, `CAN und 2 Lasten: ${A.req.features.join(',')} load=${A.req.counts.load}`)
ok(A.req.loadCurrent === 0.2 && A.known.includes('loadCurrent'), 'Relaisspule: kleiner Strom angenommen, keine Stromfrage')
ok(openQuestions(A.req, A.known).length === 0, 'nichts nachzufragen: ' + openQuestions(A.req, A.known).map(q => q.field).join(','))
const B = parseRequirements('USB-C betriebene LED-Anzeige mit ESP32 und I2C Sensor')
ok(B.req.power.source === 'usb' && B.known.includes('power'), 'USB-C-Versorgung erkannt')
ok(B.req.features.includes('led') && B.req.counts.led >= 1 && B.req.features.includes('i2c'), `LEDs (${B.req.counts.led}) und I²C erkannt`)
ok(!B.req.features.includes('can'), 'kein CAN in „Anzeige"')
const C = parseRequirements('Motorsteuerung 2 DC-Motoren 9 V Akku')
ok(C.req.counts.motor === 2 && C.req.features.includes('motor') && C.req.name === 'Motorsteuerung', `2 Motoren erkannt (${C.req.counts.motor}), Name „${C.req.name}"`)
ok(C.req.power.source === 'dc' && C.req.power.vMin < 9 && C.req.power.vMax >= 9 && C.req.power.vMax <= 10.8, `9-V-Akku als Gleichspannungseingang: ${C.req.power.vMin}–${C.req.power.vMax} V`)
ok(!C.req.features.includes('lipo'), '9-V-Akku ist keine Li-Ion-Zelle')
ok(openQuestions(C.req, C.known).length === 0, 'Motorspannung aus dem Eingang – keine Frage')
const E = parseRequirements('Battery powered ESP32 sensor node with I2C and 3 status LEDs, LiPo')
ok(E.req.power.source === 'battery' && E.req.features.includes('lipo') && E.req.counts.led === 3 && E.req.features.includes('i2c'), `englisch: Akku, 3 LEDs, I²C (${E.req.power.source}, ${E.req.counts.led})`)
const en = parseRequirements('A board that can switch 4 relays and talks over the CAN bus, 12V supply')
ok(en.req.features.includes('can') && en.req.counts.load === 4 && en.req.power.vMax >= 12, `englisch: CAN-Bus, 4 Relais, 12 V (${en.req.counts.load})`)
ok(!parseRequirements('A sensor that can measure temperature over I2C, USB powered').req.features.includes('can'), '„can" als Verb ist kein CAN-Bus')
const F = parseRequirements('RS485 Modbus Knoten mit ESP32, 12 V Netzteil, 5 V Ausgang und 2 Lastausgänge je 2 A')
ok(F.req.features.includes('rs485') && F.req.rails.includes(5) && F.req.counts.load === 2 && F.req.loadCurrent === 2, `RS-485, 5-V-Schiene, 2 Lasten je 2 A (${F.req.rails.join('/')}, ${F.req.loadCurrent} A)`)

console.log('Nachfragen und Antworten')
const Q = parseRequirements('Steuerung für 2 Magnetventile und eine Status-LED')
const qs = openQuestions(Q.req, Q.known)
const pq = qs.find(q => q.field === 'power')
ok(!!pq && pq.question === 'Wie wird die Platine versorgt?' && pq.options.join('|') === 'USB-C (5 V)|Netzteil 12 V|Netzteil 24 V|Akku (Li-Ion)', 'Versorgung unbekannt: Frage mit deutschen Optionen')
ok(qs.some(q => q.field === 'loadCurrent') && qs.length <= 4, `Ventilstrom unbekannt: nachgefragt (${qs.map(q => q.field).join(', ')})`)
let r = applyAnswer(Q.req, 'power', 'Netzteil 24 V')
ok(r.power.source === 'dc' && r.power.vMin < 24 && r.power.vMax > 24, 'Option „Netzteil 24 V" übernommen')
ok(applyAnswer(Q.req, 'power', 'USB-C (5 V)').power.source === 'usb', 'Option „USB-C (5 V)"')
const bat = applyAnswer(Q.req, 'power', 'Akku (Li-Ion)')
ok(bat.power.source === 'battery' && bat.features.includes('lipo'), 'Option „Akku (Li-Ion)" bringt den Laderegler mit')
ok(applyAnswer(Q.req, 'power', 'über ein 12V Steckernetzteil').power.vMax >= 12, 'freier Text: 12-V-Steckernetzteil')
r = applyAnswer(r, 'loadCurrent', 'bis 1 A')
ok(r.loadCurrent === 1, 'Option „bis 1 A"')
ok(applyAnswer(r, 'loadCurrent', 'etwa 300 mA').loadCurrent === 0.3, 'freier Text in mA')
ok(applyAnswer(r, 'mcu', 'Nein, ohne Mikrocontroller').mcu === 'none' && applyAnswer(r, 'mcu', 'Ja, ESP32-S3').mcu === 'esp32s3', 'Mikrocontroller ja/nein')
ok(applyAnswer(r, 'motorVoltage', '3,7 V (Li-Ion)').motorVoltage === 3.7, 'Motorspannung mit Komma')
ok(applyAnswer(r, 'features', 'und noch CAN-Bus dazu').features.includes('can'), 'unbekanntes Feld: freier Text ergänzt Funktionen')

console.log('Prüfen und Modell-JSON')
ok(validateRequirements(A.req).length === 0, 'Beispiel 1 widerspruchsfrei: ' + validateRequirements(A.req).join(' | '))
ok(validateRequirements({ ...C.req, motorVoltage: 24 }).some(t => /DRV8833/.test(t)), 'Motor 24 V: DRV8833-Grenze gemeldet')
ok(validateRequirements({ ...A.req, power: { source: 'dc', vMin: 30, vMax: 36 } }).some(t => /32 V/.test(t)), 'Eingang 36 V: Reglergrenze gemeldet')
ok(validateRequirements({ ...E.req, rails: [5, 3.3] }).some(t => /Aufwärtswandler/.test(t)), '5 V aus einer Zelle: gemeldet')
ok(validateRequirements({ ...A.req, loadCurrent: 5 }).some(t => /AO3400A/.test(t)), 'Laststrom 5 A: gemeldet')
ok(JSON.parse(JSON.stringify(REQUIREMENTS_SCHEMA)).properties.power.properties.source.enum.length === 3, 'Schema ist reines JSON')
const fb = defaultRequirements('x')
const co = coerceRequirements({ name: '  Ventilsteuerung  ', power: { source: 'DC', vMin: '24 V', vMax: 500 }, rails: ['3,3', 5, 99], mcu: 'ESP32-S3', features: ['CAN', 'relay', 'quatsch', 'i2c'], counts: { led: -3, load: 2.6, motor: 'zwei' }, board: { layers: 3 }, qty: 0 }, fb)
ok(co.name === 'Ventilsteuerung' && co.power.source === 'dc' && co.power.vMin === 24 && co.power.vMax === 60, `Modell-JSON: Spannungen begrenzt (${co.power.vMin}–${co.power.vMax})`)
ok(co.rails.includes(3.3) && co.rails.includes(5) && !co.rails.includes(99), 'Schienen bereinigt: ' + co.rails.join('/'))
ok(co.features.includes('can') && co.features.includes('load') && co.features.includes('i2c') && !co.features.includes('quatsch' as never), 'Funktionen bereinigt: ' + co.features.join(','))
ok(co.counts.led === 0 && co.counts.load === 3 && co.counts.motor === 0 && co.qty === 1 && co.board.layers === undefined, 'Anzahlen gerundet und begrenzt, ungültige Lagen verworfen')
const txt = coerceRequirements('Hier ist das Ergebnis:\n```json\n{"power":{"source":"usb"},"features":["led"],"counts":{"led":2}}\n```', fb)
ok(txt.power.source === 'usb' && txt.counts.led === 2 && txt.features.includes('led'), 'JSON-Text im Codezaun gelesen')
ok(coerceRequirements('kein json', fb).mcu === fb.mcu && coerceRequirements(null, fb).power.source === fb.power.source, 'Unbrauchbares: Rückfallwerte')

console.log('Architektur')
const pA = planDesign(A.req)
ok(has(pA, 'pwr_in') && has(pA, 'revpol_z') && has(pA, 'buck3v3') && !has(pA, 'ldo3v3'), '24 V: Klemme, Verpolschutz mit Z-Diode, Schaltregler')
ok(pA.blocks.filter(b => b.block.id === 'lowside').length === 2 && has(pA, 'can') && has(pA, 'j_can'), '2 Lastschalter, CAN mit Klemme')
ok(pA.gpio.every(g => SAFE_GPIO.includes(g.pin)) && new Set(pA.gpio.map(g => g.pin)).size === pA.gpio.length, 'GPIOs eindeutig und aus der sicheren Liste')
ok(!pA.gpio.some(g => /^IO(0|3|19|20|45|46)$/.test(g.pin)), 'keine Strapping- oder USB-Pins')
ok(pA.netCurrents.VIN >= 0.5 && pA.netCurrents.LOAD1_N === 0.2, `Ströme: VIN ${pA.netCurrents.VIN} A, LOAD1_N ${pA.netCurrents.LOAD1_N} A`)
ok(pA.board.w >= 30 && pA.board.h >= 25 && pA.board.w % 5 === 0 && pA.board.h % 5 === 0 && pA.board.layers === 2, `Startgröße ${pA.board.w} × ${pA.board.h} mm, ${pA.board.layers} Lagen`)
const dt = decisionText(pA.decisions[0])
ok(/\*\*Empfehlung:\*\*/.test(dt) && /\*\*Warum:\*\*/.test(dt) && /\*\*Alternativen:\*\*/.test(dt) && /\*\*Risiken:\*\*/.test(dt), 'Entscheidungsformat Empfehlung/Warum/Alternativen/Risiken')
ok(pA.decisions.every(d => d.choice && d.why && d.alternatives.length > 0), `${pA.decisions.length} Entscheidungen, alle begründet mit Alternativen`)
ok(pA.decisions.some(d => /AP63203/.test(d.choice) && /3,8–32 V/.test(d.choice)), 'Reglertext passt zu den Bausteindaten (3,8–32 V)')
const pB = planDesign(B.req)
ok(has(pB, 'usbc') && has(pB, 'ldo3v3') && pB.blocks.find(b => b.block.id === 'ldo3v3')!.rename['+5V'] === 'VBUS', 'USB: Längsregler aus VBUS')
const pC = planDesign(C.req)
ok(pC.blocks.find(b => b.block.id === 'motor')?.rename.VMOT === 'VIN' && pC.netCurrents.VIN >= 3, `Motoren aus dem 9-V-Eingang, VIN ${pC.netCurrents.VIN} A`)
const pE = planDesign(E.req)
ok(has(pE, 'lipo') && has(pE, 'j_bat') && has(pE, 'ldo3v3_lp') && !has(pE, 'ldo3v3'), 'Akku: Laderegler, Zellenklemme, LDO mit kleinem Abfall statt AMS1117')
const pF = planDesign(F.req)
ok(has(pF, 'buck5v') && has(pF, 'buck3v3') && pF.decisions.some(d => /Direkt aus dem Eingang/.test(d.why)), '12 V mit 5 V: AP63205 und AP63203 direkt, begründet')
const p1m = planDesign(parseRequirements('Ein DC-Motor mit ESP32, 6 V Netzteil').req)
ok(p1m.blocks.some(b => b.block.id === 'motor_1') && p1m.gpio.filter(g => /^M\d_IN/.test(g.signal)).length === 2, 'ein Motor: Treiber mit stillgelegtem Kanal B, zwei Steuerpins')
const p6m = planDesign({ ...C.req, motorVoltage: 6, power: { source: 'dc', vMin: 21.6, vMax: 26.4 } })
ok(p6m.blocks.some(b => b.block.id === 'j_vmot') && p6m.blocks.find(b => b.block.id === 'motor')?.rename.VMOT === 'VMOT' && p6m.warnings.some(w => /VMOT/.test(w)), 'Motor 6 V an 24 V: eigene Motorklemme und Warnung')
ok(p6m.netCurrents.VMOT === 3 && Math.abs(p6m.netCurrents.GND - (p6m.netCurrents.VIN + 3)) < 0.02, `GND = Summe aus VIN und VMOT (${p6m.netCurrents.GND} A)`)

console.log('Nachbesserungen aus dem Review')
// DRV8833 über 10,8 V: kein Treiber, harte Warnung, Entscheidung mit Risiko, blocking für den Ablauf
const p12m = planDesign({ ...C.req, motorVoltage: 12, power: { source: 'dc', vMin: 21.6, vMax: 26.4 } })
ok(!p12m.blocks.some(b => /^(motor|motor_1|j_vmot|j_m\d)$/.test(b.block.id)) && !p12m.gpio.some(g => /^M\d_|^MOT_/.test(g.signal)), 'Motor 12 V: kein DRV8833, keine Motorklemmen, keine Motorpins')
ok(p12m.warnings.some(w => /Motortreiber nicht eingesetzt/.test(w)) && p12m.blocking.some(w => /Motortreiber nicht eingesetzt/.test(w)), 'Motor 12 V: harte Warnung und blocking')
ok(p12m.decisions.some(d => d.topic === 'Motoren' && /Kein Motortreiber/.test(d.choice) && d.risks.length > 0), 'Motor 12 V: Entscheidung mit Risiko')
ok(p12m.blocking.every(b => p12m.warnings.includes(b)), 'blocking ist Teil der Warnungen')
ok(pA.blocking.length === 0 && pB.blocking.length === 0 && pE.blocking.length === 0, 'stimmige Entwürfe: nichts blockiert')
for (const txt of ['ESP32 mit 2 Motoren 12 V, Netzteil 12 V', 'ESP32 mit 2 Motoren, 12 V Netzteil', 'ESP32, 2 DC-Motoren, 24 V Versorgung']) {
  const p = planDesign(parseRequirements(txt).req)
  const hi = p.req.power.vMax
  const bad = p.blocks.filter(b => /^motor/.test(b.block.id) && (b.block.nets.some(n => n.name === 'VMOT') && (b.rename.VMOT ?? 'VMOT') === 'VIN' && hi > 10.8))
  ok(bad.length === 0 && p.blocking.length > 0, `„${txt}": DRV8833 nie an mehr als 10,8 V, blocking: ${p.blocking.length}`)
}
const p1v = planDesign({ ...C.req, motorVoltage: 1.5 })
ok(!p1v.blocks.some(b => /^motor/.test(b.block.id)) && p1v.blocking.some(w => /unter/.test(w)), 'Motor 1,5 V: unter 2,7 V ebenfalls nicht eingesetzt')
// 1: Zahlen mit Einheit sind keine Anzahl, Anzahlen begrenzt
const u1 = parseRequirements('ESP32 Steuerung, 12 V Motor, Netzteil 12 V')
ok(u1.req.counts.motor !== 12 && u1.req.counts.motor <= 4 && !u1.known.includes('counts.motor'), `„12 V Motor" sind keine 12 Motoren (${u1.req.counts.motor})`)
const u2 = parseRequirements('ESP32 mit 24V Relais, 24 V Netzteil')
ok(u2.req.counts.load === 1 && !u2.known.includes('counts.load'), `„24V Relais" ist kein 24-fach-Relais (${u2.req.counts.load})`)
ok(parseRequirements('ESP32 mit Lüfter 1,5 A und 12 V Netzteil').req.counts.load === 1, '„1,5 A" ist keine Anzahl')
ok(parseRequirements('ESP32 mit 40 LEDs, USB versorgt').req.counts.led === 16, 'Anzahl begrenzt (40 LEDs → 16)')
ok(parseRequirements('ESP32 mit 2 Relais und 2 Motoren 6 V, 6 V Netzteil').req.counts.load === 2, 'echte Anzahlen bleiben erkannt')
// 2: „Funktion" ist kein Funk; ausdrückliches „ohne Mikrocontroller" bleibt
const fu = parseRequirements('Platine mit Blinkfunktion für 2 LEDs, USB versorgt, ohne Mikrocontroller')
ok(!fu.req.features.includes('wifi') && fu.req.mcu === 'none', `„Funktion" ist kein Funk (${fu.req.features.join(',')}, mcu ${fu.req.mcu})`)
ok(parseRequirements('Sensor mit Funkmodul und I2C').req.features.includes('wifi'), '„Funkmodul" bleibt Funk')
const wn = coerceRequirements({ mcu: 'none', features: ['wifi', 'led'], counts: { led: 1, load: 0, motor: 0 } }, fb)
ok(wn.mcu === 'none' && planDesign(wn).blocking.some(t => /WLAN/.test(t)), 'WLAN ohne Mikrocontroller: nicht still überschrieben, sondern blocking')
ok(applyAnswer(parseRequirements('WLAN Sensor mit I2C, USB versorgt').req, 'mcu', 'Nein').mcu === 'none', 'Antwort „Nein" zum Mikrocontroller bleibt trotz WLAN')
// 3: Lasten nur mit Wortanfang
ok(!parseRequirements('ESP32 board that uploads data over WiFi, USB powered').req.features.includes('load'), '„uploads" ist keine Last')
ok(!parseRequirements('Modell vom Palast mit 3 LEDs, USB versorgt').req.features.includes('load'), '„Palast" ist keine Last')
// 4: Eingang = Spannung am nächsten Versorgungs-Stichwort
const vi = parseRequirements('ESP32 mit 2 LED-Streifen 12 V, Netzteil 24 V')
ok(vi.req.power.vMin > 20 && vi.req.power.vMax >= 24, `Eingang 24 V statt der ersten Zahl (${vi.req.power.vMin}–${vi.req.power.vMax} V)`)
// 5: Eingangsströme gegen die Bauteilgrenzen, Motoren an +5V gehen in den Eingang ein
ok(pC.netCurrents.VIN > 3 && pC.warnings.some(w => /AO3401A/.test(w)), `2 Motoren am 9-V-Eingang: ${pC.netCurrents.VIN} A, Verpolschutz gewarnt`)
const p5m = planDesign({ ...F.req, features: [...F.req.features, 'motor'], counts: { ...F.req.counts, load: 0, motor: 2 }, motorVoltage: 5 })
ok(p5m.blocks.find(b => b.block.id === 'motor')?.rename.VMOT === '+5V' && p5m.netCurrents['+5V'] >= 3.5 && p5m.warnings.some(w => /AP63205/.test(w)), `Motoren an +5V: ${p5m.netCurrents['+5V']} A, AP63205-Grenze gewarnt`)
ok(p5m.netCurrents.VIN > 5 * 3.5 / (0.85 * p5m.req.power.vMin) - 0.01, `Motorstrom an +5V im Eingang enthalten (VIN ${p5m.netCurrents.VIN} A)`)
const pUm = planDesign(parseRequirements('ESP32 mit 2 DC-Motoren, USB-C versorgt').req)
ok(pUm.netCurrents.VBUS > 3 && pUm.warnings.some(w => /USB-C liefert/.test(w)), `2 Motoren an USB: ${pUm.netCurrents.VBUS} A, USB-Grenze gewarnt`)
// 6: GPIO-Zählung wie im Plan (2 je Motor + SLEEP/FAULT)
const g23: Requirements = { ...A.req, features: [...A.req.features, 'motor', 'led'], counts: { led: 9, load: 2, motor: 4 }, motorVoltage: 6, power: { source: 'dc', vMin: 5.4, vMax: 6.6 } }
const pg = planDesign(g23)
ok(pg.gpio.length === 23 && !validateRequirements(g23).some(t => /sichere GPIOs/.test(t)) && !pg.warnings.some(t => /sichere GPIOs/.test(t)), `23 Signale passen genau (Plan ${pg.gpio.length}, Prüfung ohne Meldung)`)
ok(validateRequirements({ ...g23, counts: { led: 10, load: 2, motor: 4 } }).some(t => /24 Signale/.test(t)), 'ein Signal mehr: Prüfung meldet 24')
// 8: AMS1117-Wärme aus dem Mittelwert, Spitze getrennt genannt
const ams = pB.decisions.find(d => /AMS1117/.test(d.choice))!
ok(/0,15 A/.test(ams.why) && /Sendespitzen bis 0,5 A/.test(ams.why) && /0,33 W/.test(ams.why), 'AMS1117: Mittel 0,15 A → 0,33 W bei 5,5 V, Spitze getrennt: ' + ams.why.slice(0, 80))
// 10: Li-Ion-Pack voll = 4,2/3,7 × Nennspannung
ok(parseRequirements('Motorsteuerung 2 DC-Motoren 7,4 V Akku').req.power.vMax === 8.4, '7,4-V-Akku voll geladen 8,4 V')
// 11: Uhrenquarz an IO15/IO16 – belegte Pins genannt
const px = planDesign({ ...A.req, features: [...A.req.features, 'crystal', 'led'], counts: { ...A.req.counts, led: 10 } })
const tk = px.decisions.find(d => d.topic === 'Takt')!
ok(/GPIO-Vergabe/.test(tk.alternatives[0]) && tk.risks.some(r => /IO15/.test(r)), 'Uhrenquarz: IO15/IO16 freimachen, belegte Pins genannt')
// 12: Formulierung zur Zellspannung
const lp = pE.decisions.find(d => /AP2112K/.test(d.choice))!
ok(!/läuft bis 3,0 V weiter/.test(lp.why) && /mindestens 3,0 V an seinem 3V3-Pin/.test(lp.why) && /Brownout/.test(lp.why), 'AP2112K: 3,0 V am 3V3-Pin, nicht an der Zelle')
// LCSC-Nummern: nur geprüfte
ok(pA.blocks.find(b => b.block.id === 'revpol_z')!.block.parts.find(p => p.key === 'R')!.lcsc === 'C25819', 'C25819 (47 kΩ 0603) bleibt – im JLC-Sortiment geprüft')
ok(pE.blocks.find(b => b.block.id === 'ldo3v3_lp')!.block.parts.find(p => p.key === 'U')!.lcsc === 'C51118', 'AP2112K mit geprüfter LCSC-Nummer C51118')
ok(connectorBlock('x', 'x', 'terminal', ['A', 'GND']).parts[0].footprint === 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', 'Klemmen-Footprint aus der Bibliothek')

// ---------- Bau mit der echten Bibliothek ----------
const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
if (!existsSync(join(lib, KICAD_SYM_DIR))) {
  console.log('Bibliothek nicht gefunden – Bau übersprungen: ' + lib)
} else {
  const symCache = new Map<string, LibSymbol>()
  const loadSym = (id: string): LibSymbol => {
    if (symCache.has(id)) return symCache.get(id)!
    const [l, name] = id.split(':')
    const dirFile = join(lib, KICAD_SYM_DIR, l + '.kicad_symdir', name + '.kicad_sym'), one = join(lib, KICAD_SYM_DIR, l + '.kicad_sym')
    let s = parseKicadSymbols(readFileSync(existsSync(dirFile) ? dirFile : one, 'utf8')).find(x => x.name === name)
    if (!s) throw new Error('Symbol fehlt: ' + id)
    if (s.extends) s = mergeExtends(s, loadSym(l + ':' + s.extends))
    symCache.set(id, s); return s
  }
  const fpCache = new Map<string, Footprint | null>()
  const loadFp = (id: string): Footprint | null => {
    if (fpCache.has(id)) return fpCache.get(id)!
    const [l, n] = id.split(':'), f = join(lib, fpPath(l, n))
    const fp = existsSync(f) ? parseKicadFootprint(readFileSync(f, 'utf8'), l).footprint : null
    fpCache.set(id, fp); return fp
  }

  const cases: [string, Requirements][] = [
    ['ESP32 + CAN + 2 Relais, 24 V', A.req],
    ['USB-C, LED-Anzeige, I²C', B.req],
    ['2 DC-Motoren, 9-V-Akku', C.req],
    ['LiPo, I²C, 3 LEDs (englisch)', E.req],
    ['RS-485, 12 V, 5 V, 2 Lasten', F.req],
    ['Ventile 24 V (nach Antworten)', r],
    ['ein Motor, 6 V', p1m.req],
    ['Motor extern 6 V, 24 V Eingang', p6m.req],
    ['Motor 12 V (Treiber weggelassen), 24 V Eingang', p12m.req],
    ['ohne Mikrocontroller, USB-Seriell', applyAnswer(parseRequirements('USB-Seriell-Adapter mit 2 LEDs, USB versorgt').req, 'mcu', 'Nein')],
    // Schaltungsfunde: Eingangsschutz ohne PTC (Klemme direkt auf VIN_RAW), Signaleingang mit Vorverstärker, Busschutz
    ['Eingangsschutz ohne PTC (3,3 A), 2 Motoren 8 V', { ...defaultRequirements('ptc'), name: 'PTC', power: { source: 'dc', vMin: 7.2, vMax: 8.8 }, features: ['motor'], counts: { led: 0, load: 0, motor: 2 }, motorVoltage: 8, extras: ['protect'] }],
    ['Signaleingang mit Vorverstärker, Schutz an CAN/RS-485, 12 V', { ...defaultRequirements('sig'), name: 'Sig', power: { source: 'dc', vMin: 10.8, vMax: 13.2 }, features: ['can', 'rs485'], counts: { led: 0, load: 0, motor: 0 }, extras: ['protect', 'busprotect', 'signal', 'preamp', 'sma'] }]
  ]
  for (const [title, req] of cases) {
    console.log('Bau: ' + title)
    const plan = planDesign(req)
    const defs = new Map(planSymbols(plan).map(id => [id, loadSym(id)]))
    const res = buildFromPlan(emptySchematic(), plan, defs)
    const nl = buildNetlist(res.sch)
    const errs = res.issues.filter(i => i.level === 'error')
    ok(errs.length === 0, `${plan.blocks.length} Bausteine, ${nl.parts.length} Bauteile, keine Netzlistenfehler` + errs.slice(0, 4).map(e => ' · ' + e.text).join(''))
    ok(Object.keys(res.refs).length === plan.blocks.length, 'jeder Baustein eingesetzt')
    const net = (n: string) => nl.nets.find(x => x.name.toUpperCase() === n.toUpperCase())
    const refsOn = (n: string) => new Set(net(n)?.pins.map(p => p.ref) ?? [])
    if (req.rails.includes(3.3)) {
      const reg = res.refs.ldo3v3?.U ?? res.refs.ldo3v3_lp?.U ?? res.refs.buck3v3?.U
      const users = [res.refs.esp32s3?.U, res.refs.can?.U, res.refs.rs485?.U, res.refs.j_i2c?.J].filter(Boolean) as string[]
      ok(!!reg && refsOn('+3V3').has(reg) && users.every(u => refsOn('+3V3').has(u)), `+3V3 vom Regler ${reg} an ${users.join(', ') || '–'}`)
    }
    if (plan.gpio.length) {
      const esp = res.refs.esp32s3.U
      const bad = plan.gpio.filter(g => { const on = refsOn(g.signal); return !on.has(esp) || on.size < 2 || !net(g.signal)!.pins.some(p => p.ref === esp && p.name === g.pin) })
      ok(bad.length === 0, `${plan.gpio.length} GPIO-Signale erreichen ESP32 (${esp}) und Peripherie` + (bad.length ? ': ' + bad.map(g => g.signal).join(', ') : ''))
    }
    const named = Object.keys(plan.netCurrents).filter(n => !net(n))
    ok(named.length === 0, 'Netze mit Stromangabe existieren' + (named.length ? ': fehlt ' + named.join(', ') : ''))
    const fps = new Map<string, Footprint>()
    for (const id of planFootprints(plan)) { const f = loadFp(id); if (f) fps.set(id, f) }
    const sync = syncToBoard(emptyBoard('t', plan.board.w, plan.board.h), nl, fps)
    const noPad = sync.noPad.filter(k => nl.pinNet.get(k))
    ok(sync.missing.length === 0 && noPad.length === 0 && sync.placed.length === nl.parts.length, `auf die Platine: ${sync.placed.length} Bauteile, fehlend ${sync.missing.length}` + (sync.missing.length ? ' (' + sync.missing.map(m => m.footprint).join(', ') + ')' : '') + (noPad.length ? ', ohne Pad: ' + noPad.join(', ') : ''))
    const warn = res.issues.filter(i => i.level === 'warn').map(i => i.text)
    // erwartbar: RX-Leitungen (Ausgang des Transceivers am bidirektionalen GPIO) – sonst soll die Netzliste ruhig sein
    const odd = warn.filter(t => !/ein Ausgang und ein bidirektionaler Pin/.test(t))
    ok(odd.length === 0, 'keine unerwarteten Warnungen (offene Pins, Netze ohne Quelle)' + (odd.length ? ': ' + odd.slice(0, 3).join(' · ') : ''))
    console.log(`      ${warn.length} Hinweise der Netzliste${warn.length ? ' (z. B. ' + warn.slice(0, 2).join(' · ') + ')' : ''}; Plan-Warnungen: ${plan.warnings.length}`)
    if (title.startsWith('ESP32 + CAN')) {
      console.log('      Bausteine: ' + plan.blocks.map(b => b.block.id + (Object.keys(b.rename).length ? '{' + Object.entries(b.rename).map(([k, v]) => k + '→' + v).join(',') + '}' : '')).join(' | '))
      console.log('      GPIO: ' + plan.gpio.map(g => `${g.signal}=${g.pin}`).join(', '))
      console.log('      Ströme: ' + Object.entries(plan.netCurrents).map(([k, v]) => `${k} ${v} A`).join(', '))
    }
  }
}
// Härtetest-Funde: Verneinung, fehlende Bausteine, Mengen, Zusammensetzungen, Korrektur im Satz
{
  const P = (t: string) => parseRequirements(t).req
  const a = P('Ich will KEINE Motoren und kein CAN, nur zwei Relais. Versorgung 5V über USB, Bluetooth statt WLAN.')
  ok(!a.features.includes('motor') && !a.features.includes('can') && a.counts.load === 2 && a.power.source === 'usb', 'Verneinung: keine Motoren, kein CAN')
  const b = parseRequirements('ESP32-Board mit USB-C und I2C-Anschluss. Kein WLAN nötig, ohne Status-LED.')
  ok(!b.req.features.includes('led') && b.known.includes('not:led'), 'Verneinung: ohne Status-LED, Modell darf sie nicht zurückbringen')
  ok((P('Steckdosenleiste an 230 V mit App').missing ?? []).some(m => /Netzspannung/.test(m)), '230 V: als fehlender Baustein erkannt')
  ok((P('Schrittmotortreiber für 2 NEMA17, 24 V').missing ?? []).some(m => /Schrittmotor/.test(m)) && !P('Schrittmotortreiber für 2 NEMA17, 24 V').features.includes('motor'), 'Schrittmotor: fehlt, kein DC-Motor')
  ok(P('Füllstandsanzeige mit einem Dutzend LEDs, USB').counts.led === 12, '„ein Dutzend" = 12')
  ok(P('Aquarium: 3 Dosierpumpen à 0,8 A, 24 V DC Netzteil').counts.load === 3 && P('Aquarium: 3 Dosierpumpen à 0,8 A, 24 V DC Netzteil').loadCurrent === 0.8, 'Zusammensetzung „Dosierpumpen" mit Strom')
  ok(P('Netzteil 12 V, äh nee, ist doch das 24-V-Teil. Drei Ventile, WLAN.').power.vMax > 20, 'Korrektur im Satz: 24 V statt 12 V')
  ok(P('Kleine Pumpe 5V an einem USB-Steckernetzteil, I2C').power.source === 'usb', 'USB-Steckernetzteil = USB')
  ok(parseRequirements('USB-UART-Wandler, rein Hardware, kein Prozessor drauf').req.mcu === 'none', 'kein Prozessor = ohne Mikrocontroller')
  ok(P('E-Bike, Akku 36V (10S), zwei Ausgänge').power.source === 'dc', '10S-Akku = Gleichspannung')
}

// Schaltungsfunde aus dem Review (circuits#0–2): Texte müssen zur gebauten Schaltung passen
console.log('Schaltungsfunde: Signaleingang, PTC-Auslegung, Schutz-Risiken')
{
  const val = (v: string) => { const m = /^(\d+)(?:k(\d*))?$/.exec(v); if (!m) throw new Error('Wert ' + v); return m[2] !== undefined ? (+m[1] + (m[2] ? +('0.' + m[2]) : 0)) * 1000 : +m[1] }
  const num = (t: string) => +t.replace(',', '.')
  const par = (a: number, b: number) => a * b / (a + b)
  type Blk = DesignPlan['blocks'][number]['block']
  const rOf = (b: Blk, key: string) => val(b.parts.find(p => p.key === key)!.value)
  const onNet = (b: Blk, net: string, pin: string) => b.nets.some(n => n.name === net && n.pins.includes(pin))
  // 74LVC1G14 an 3,3 V (TI, zwischen den Datenblattzeilen 3,0 V und 4,5 V): ungünstigste Schwellen und Mitte des Fensters
  const VT_UP_MAX = 2.04, VT_DOWN_MIN = 0.95, MID = ((1.63 + 2.04) / 2 + (0.95 + 1.27) / 2) / 2
  // Schaltet ein Signal von vpp (Spitze-Spitze am Pin, um bias) sicher beide Schwellen?
  const toggles = (bias: number, vpp: number) => bias + vpp / 2 >= VT_UP_MAX && bias - vpp / 2 <= VT_DOWN_MIN
  ok(!toggles(1.65, 1 * 5 / 6), 'Prüfmodell erkennt den alten Fehler: 10k/10k, 1 V an SIG_IN schaltet nicht')

  const sigReq: Requirements = { ...defaultRequirements('zaehler'), name: 'Zaehler', power: { source: 'usb', vMin: 4.5, vMax: 5.5 }, extras: ['signal'] }
  const pS = planDesign(sigReq), pP = planDesign({ ...sigReq, extras: ['signal', 'preamp'] })
  const sb = pS.blocks.find(b => b.block.id === 'signal')!.block
  ok(onNet(sb, '+3V3', 'R2.1') && onNet(sb, 'GND', 'R3.2') && onNet(sb, 'SIG_B', 'R1.2') && onNet(sb, 'SIG_B', 'U.2'), 'Signaleingang: R2 nach 3,3 V, R3 nach Masse, R1 in Reihe zum Pin')
  const rTop = rOf(sb, 'R2'), rBot = rOf(sb, 'R3'), rSer = rOf(sb, 'R1')
  const bias = 3.3 * rBot / (rTop + rBot), ratio = par(rTop, rBot) / (par(rTop, rBot) + rSer)
  ok(Math.abs(bias - MID) < 0.1, `Vorspannung ${bias.toFixed(2)} V in der Mitte des Schaltfensters (${MID.toFixed(2)} V), nicht bei 1,65 V`)
  ok(sb.parts.find(p => p.key === 'R2')!.lcsc === 'C22790' && rTop === 12000 && rBot === 10000, '12 kΩ (C22790, JLC-Basic) / 10 kΩ')
  const stS = /ab etwa ([\d,]+) V Spitze-Spitze/.exec(sb.descr), vS = stS ? num(stS[1]) : NaN
  ok(toggles(bias, vS * ratio), `ohne Vorverstärker: ${vS} V an SIG_IN → ${(vS * ratio).toFixed(2)} V am Pin um ${bias.toFixed(2)} V kreuzt ${VT_DOWN_MIN} und ${VT_UP_MAX} V`)
  ok(!toggles(bias, 1 * ratio), '1 V (alte Angabe) reicht für das ungünstigste Exemplar nicht – Angabe zu Recht größer')
  ok(sb.notes.some(t => t.includes(`ab etwa ${stS?.[1]} V Spitze-Spitze`)) && !sb.notes.some(t => /Mitte 1,65 V|26 Hz/.test(t)), 'Hinweise des Bausteins mit derselben Zahl, ohne 1,65 V / 26 Hz')
  // Vorverstärker: Arbeitspunkt und Verstärkung aus den Bauteilen, belastet mit dem Signaleingang
  const pb = pP.blocks.find(b => b.block.id === 'preamp')!.block
  ok(onNet(pb, '+3V3', 'R2.1') && onNet(pb, 'GND', 'R3.2') && onNet(pb, 'AMP_OUT', 'R4.2') && onNet(pb, 'AMP_E1', 'R5.1') && onNet(pb, 'AMP_E2', 'R6.1'), 'Vorverstärker: Teiler, Kollektor- und Emitterwiderstände wie angenommen')
  const beta = 100, rb = par(rOf(pb, 'R2'), rOf(pb, 'R3')), vb = 3.3 * rOf(pb, 'R3') / (rOf(pb, 'R2') + rOf(pb, 'R3'))
  const ie = (vb - 0.65) / (rOf(pb, 'R5') + rOf(pb, 'R6') + rb / (beta + 1)), re = 0.026 / (ie * beta / (beta + 1))
  const rLoad = rSer + par(rTop, rBot), rBase = par(rb, (beta + 1) * (re + rOf(pb, 'R5')))
  const gain = par(rOf(pb, 'R4'), rLoad) / (re + rOf(pb, 'R5')) * rBase / (rBase + rOf(pb, 'R1')), dB = 20 * Math.log10(gain)
  const stP = /ab etwa ([\d,]+) V Spitze-Spitze/.exec(pb.descr), vP = stP ? num(stP[1]) : NaN
  ok(toggles(bias, vP * gain * ratio), `mit Vorverstärker (× ${gain.toFixed(1)} belastet): ${vP} V → ${(vP * gain * ratio).toFixed(2)} V am Pin kreuzt beide Schwellen`)
  ok(!toggles(bias, 0.1 * gain * ratio), '0,1 V (alte Angabe) reicht für das ungünstigste Exemplar nicht')
  const fa = /rund (\d+)-fach/.exec(pb.descr)
  ok(!!fa && Math.abs(+fa[1] - gain) < 0.6 && /≈ 20 dB/.test(pb.title) && Math.abs(dB - 20) < 1, `Verstärkung im Text rund ${fa?.[1]}-fach, ≈ 20 dB (gerechnet ${gain.toFixed(1)}, ${dB.toFixed(1)} dB)`)
  ok(vS === 1.5 && vP === 0.15, `vereinbarte Angaben: ${vS} V ohne, ${vP} V mit Vorverstärker (wie in den Vorschlägen)`)
  // Entscheidungstexte des Plans mit denselben Zahlen
  const dS = pS.decisions.find(d => d.topic === 'Signaleingang')!, dP = pP.decisions.find(d => d.topic === 'Signaleingang')!
  ok(dS.why.includes(`ab etwa ${stS?.[1]} V Spitze-Spitze`) && !/Hysterese von rund 1 V/.test(dS.why) && /Hysterese von rund 0,7 V/.test(dS.why), 'Entscheidung ohne Vorverstärker: Empfindlichkeit und Hysterese wie gebaut')
  ok(dP.why.includes(`von etwa ${stS?.[1]} V auf rund ${stP?.[1]} V`) && /≈ 20 dB/.test(dP.choice) && !/22 dB|0,1 V/.test(dP.choice + dP.why), 'Entscheidung mit Vorverstärker: 1,5 V → 0,15 V, ≈ 20 dB')
  ok(/rund 11-fach/.test(pP.blocks.find(b => b.block.id === 'preamp')!.why) && dS.risks.some(t => /rund 25 Hz/.test(t)), 'Begründung des Bausteins und Grenzfrequenz passen zur Schaltung')

  // circuits#1: PTC zu klein → weglassen, TVS bleibt, Schmelzsicherung als Warnung (keine Sperre)
  const motorReq: Requirements = { ...defaultRequirements('ptc'), name: 'PTC', power: { source: 'dc', vMin: 7.2, vMax: 8.8 }, features: ['motor'], counts: { led: 0, load: 0, motor: 2 }, motorVoltage: 8, extras: ['protect'] }
  const pBig = planDesign(motorReq), prBig = pBig.blocks.find(b => b.block.id === 'protect')!
  ok(pBig.netCurrents.VIN > 3 && !prBig.block.parts.some(p => p.symbol === 'Device:Polyfuse') && prBig.block.parts.some(p => /^SMAJ/.test(p.value)), `${pBig.netCurrents.VIN} A Eingang: keine zu kleine PTC, TVS bleibt`)
  ok(pBig.blocks.find(b => b.block.id === 'pwr_in')!.rename.VIN_EXT === 'VIN_RAW' && !('VIN_EXT' in pBig.netCurrents) && !prBig.block.nets.some(n => n.name === 'VIN_EXT'), 'ohne PTC: Klemme direkt auf VIN_RAW, kein VIN_EXT')
  const dBig = pBig.decisions.find(d => d.topic === 'Eingangsschutz')!
  ok(!/1,25 ×/.test(dBig.why) && !/PTC-Sicherung \d/.test(dBig.choice) && /Schmelzsicherung/.test(dBig.choice) && dBig.risks.some(t => /Schmelzsicherung im Halter/.test(t)), 'Entscheidung behauptet keine 1,25-fache Auslegung, verlangt Schmelzsicherung')
  ok(pBig.warnings.some(w => /ohne PTC/.test(w) && /Schmelzsicherung/.test(w)) && !pBig.blocking.some(w => /PTC|Schmelzsicherung|Eingangsschutz/.test(w)), 'Schmelzsicherung als Warnung, nicht als Sperre')
  ok(pBig.decisions.find(d => d.topic === 'Versorgung')!.risks.some(t => /Keine Sicherung auf der Platine/.test(t)), 'Versorgung: fehlende Sicherung genannt')
  // Grenzfall 2,4–3 A: früher 3-A-PTC unter 1,25 × Strom, ohne dass der Verpolschutz warnte
  const loadReq: Requirements = { ...motorReq, features: ['load'], counts: { led: 0, load: 1, motor: 0 }, motorVoltage: undefined, loadCurrent: 2.5 }
  const pMid = planDesign(loadReq)
  ok(pMid.netCurrents.VIN > 2.4 && pMid.netCurrents.VIN <= 3 && !pMid.blocks.find(b => b.block.id === 'protect')!.block.parts.some(p => p.key === 'F'), `${pMid.netCurrents.VIN} A: keine 3-A-PTC unter 1,25 × Strom`)
  ok(pMid.decisions.find(d => d.topic === 'Lastausgänge')!.risks.some(t => /ungesichert/.test(t)), 'ohne PTC bleiben die Lasten als ungesichert gemeldet')
  // kleiner Strom: PTC bleibt, Haltestrom wirklich ≥ 1,25 × Strom
  const pSmall = planDesign({ ...loadReq, loadCurrent: 1 }), dSmall = pSmall.decisions.find(d => d.topic === 'Eingangsschutz')!
  const hold = num(/PTC-Sicherung ([\d,]+) A/.exec(dSmall.choice)?.[1] ?? 'NaN')
  ok(hold >= 1.25 * pSmall.netCurrents.VIN - 0.01 && /1,25 ×/.test(dSmall.why) && pSmall.netCurrents.VIN_EXT === pSmall.netCurrents.VIN, `${pSmall.netCurrents.VIN} A: PTC ${hold} A ≥ 1,25 × Strom, VIN_EXT bleibt`)
  ok(pSmall.decisions.find(d => d.topic === 'Lastausgänge')!.risks.some(t => /sichert nur die PTC/.test(t)) && !pSmall.decisions.find(d => d.topic === 'Lastausgänge')!.risks.some(t => /ungesichert/.test(t)), 'mit PTC: Lasten gemeinsam abgesichert statt „ungesichert"')

  // circuits#2: Risiken je nach Eingangs-/Busschutz
  const busReq: Requirements = { ...defaultRequirements('bus'), name: 'Bus', power: { source: 'dc', vMin: 10.8, vMax: 13.2 }, features: ['can', 'rs485'], counts: { led: 0, load: 0, motor: 0 }, extras: ['protect', 'busprotect'] }
  const risks = (p: DesignPlan, topic: string) => p.decisions.find(d => d.topic === topic)!.risks.join(' | ')
  const pOn = planDesign(busReq), pOff = planDesign({ ...busReq, extras: [] })
  ok(has(pOn, 'protect') && pOn.blocks.filter(b => b.block.id === 'busprotect').length === 2, 'Eingangsschutz und zweimal Busschutz eingesetzt')
  ok(!/Keine Sicherung vorgesehen|TVS-Diode an die Klemme setzen/.test(risks(pOn, 'Versorgung')) && /SMAJ15CA/.test(risks(pOn, 'Versorgung')), 'Versorgung mit Eingangsschutz: kein „Keine Sicherung"/„TVS setzen", TVS genannt')
  ok(!/Kein Überspannungsschutz/.test(risks(pOn, 'CAN-Bus')) && /PSM712/.test(risks(pOn, 'CAN-Bus')), 'CAN mit Busschutz: kein „Kein Überspannungsschutz"')
  ok(!/Kein Überspannungsschutz/.test(risks(pOn, 'RS-485')) && /PSM712/.test(risks(pOn, 'RS-485')), 'RS-485 mit Busschutz: kein „Kein Überspannungsschutz"')
  ok(/Keine Sicherung vorgesehen/.test(risks(pOff, 'Versorgung')) && /TVS-Diode an die Klemme/.test(risks(pOff, 'Versorgung')) && /Kein Überspannungsschutz/.test(risks(pOff, 'CAN-Bus')) && /Kein Überspannungsschutz/.test(risks(pOff, 'RS-485')), 'ohne Ergänzungen: die Hinweise bleiben')
  const p24 = planDesign({ ...busReq, power: { source: 'dc', vMin: 21.6, vMax: 26.4 } })
  ok(/SMAJ28CA/.test(risks(p24, 'Versorgung')) && /über den 30 V des MOSFETs/.test(risks(p24, 'Versorgung')), '24 V: TVS-Klemmspannung über 30 V ehrlich genannt')
  ok(!/über den 30 V/.test(risks(pOn, 'Versorgung')), '12 V: TVS klemmt unter 30 V – kein solcher Hinweis')

  // Nachprüfung: Bei richtiger Polung leitet der MOSFET – die Klemmspannung der TVS erreicht alles an VIN, nicht nur ihn
  const s24 = risks(p24, 'Versorgung')
  ok(/Schaltregler AP63203 \(32 V\)/.test(s24) && /erreicht VIN/.test(s24) && /Verpolschutz-MOSFET und Schaltregler AP63203 durch Typen mit mindestens 60 V/.test(s24) && !/einen Verpolschutz-MOSFET mit 60 V wählen/.test(s24), '24 V: auch der AP63203 (32 V) hinter dem MOSFET genannt, Abhilfe für beide')
  const p24b = planDesign({ ...busReq, power: { source: 'dc', vMin: 21.6, vMax: 26.4 }, rails: [3.3, 5], features: ['load'], counts: { led: 0, load: 2, motor: 0 }, loadCurrent: 0.5 })
  const s24b = risks(p24b, 'Versorgung')
  ok(/AP63205/.test(s24b) && /AP63203/.test(s24b) && /Lastschalter AO3400A \(30 V\)/.test(s24b) && /Spannungsgrenzen/.test(s24b), '24 V mit 5-V-Schiene und Lasten: beide Schaltregler und der Lastschalter genannt')
  // Nachprüfung: mehrere Bauteile je Baustein – die Freilaufdiode SS14 (Kathode an VIN) sperrt bei eingeschaltetem
  // Schalter die volle Eingangsspannung samt Spitze; 40 V liegen unter den rund 45 V der SMAJ28CA
  ok(/Freilaufdiode SS14 \(40 V\)/.test(s24b) && /Lastschalter AO3400A und Freilaufdiode SS14 durch Typen mit mindestens 60 V/.test(s24b), '24 V mit Lasten: auch die Freilaufdiode SS14 (40 V) genannt und in der Abhilfe')
  const l24b = risks(p24b, 'Lastausgänge')
  ok(/Die SS14 sperrt bis 40 V – bei 26,4 V Lastspannung ausreichend\. \| Eingangsspitzen bis rund 45 V \(Klemmspannung der TVS SMAJ28CA\) liegen über den Spannungsgrenzen von Lastschalter AO3400A \(30 V\) und Freilaufdiode SS14 \(40 V\) – Abhilfe siehe Versorgung/.test(l24b), '24 V: Lastausgänge stellen der „ausreichend"-Aussage die Eingangsspitze gegenüber')
  const p18 = planDesign({ ...busReq, power: { source: 'dc', vMin: 16.2, vMax: 19.8 }, rails: [3.3, 5], features: ['load'], counts: { led: 0, load: 2, motor: 0 }, loadCurrent: 0.5 })
  const s18 = risks(p18, 'Versorgung'), l18 = risks(p18, 'Lastausgänge')
  ok(/SMAJ20CA/.test(s18) && /rund 32 V/.test(s18) && /Lastschalter AO3400A \(30 V\)/.test(s18) && !/SS14/.test(s18) && /Lastschalter AO3400A durch Typen mit mindestens 40 V/.test(s18), '18 V: SMAJ20CA klemmt bei rund 32 V – AO3400A genannt, SS14 (40 V) nicht')
  ok(/über der Spannungsgrenze von Lastschalter AO3400A \(30 V\) – Abhilfe/.test(l18) && !/Freilaufdiode/.test(l18), '18 V: Lastausgänge nennen nur den AO3400A')
  const l12 = risks(planDesign({ ...busReq, features: ['load'], counts: { led: 0, load: 1, motor: 0 }, loadCurrent: 0.5 }), 'Lastausgänge')
  ok(!/Eingangsspitzen/.test(l12) && /Die SS14 sperrt bis 40 V – bei 13,2 V Lastspannung ausreichend\./.test(l12), '12 V: Klemmspannung unter 30 V – Lastausgänge ohne Spitzen-Hinweis, Satz zur SS14 unverändert')
  const lNo = risks(planDesign({ ...busReq, extras: [], power: { source: 'dc', vMin: 21.6, vMax: 26.4 }, features: ['load'], counts: { led: 0, load: 1, motor: 0 }, loadCurrent: 0.5 }), 'Lastausgänge')
  ok(!/Eingangsspitzen|Klemmspannung/.test(lNo), '24 V ohne Eingangsschutz: keine TVS, kein Spitzen-Satz bei den Lastausgängen')
  const p9 = planDesign({ ...busReq, power: { source: 'dc', vMin: 8.1, vMax: 9.9 }, features: ['motor'], counts: { led: 0, load: 0, motor: 2 }, motorVoltage: 9 })
  const s9 = risks(p9, 'Versorgung')
  ok(/Motortreiber DRV8833 \(10,8 V\)/.test(s9) && !/über den 30 V/.test(s9) && /mindestens 20 V/.test(s9), '9 V mit Motoren am Eingang: DRV8833 unter der Klemmspannung genannt, MOSFET nicht')
  const pLi = planDesign({ ...busReq, power: { source: 'dc', vMin: 4.5, vMax: 5.5 }, features: ['lipo'] })
  ok(/Laderegler MCP73831 \(6 V\)/.test(risks(pLi, 'Versorgung')), '5 V mit Laderegler am Eingang: MCP73831 (6 V) genannt')
  ok(!/Spannungsgrenze/.test(risks(pOn, 'Versorgung')), '12 V: Klemmspannung unter allen Grenzen – kein Hinweis')
  // allgemein: genannte Grenzen liegen unter der Klemmspannung, die empfohlene Klasse darüber; ein Schaltregler an VIN
  // wird genau dann genannt, wenn die Klemmspannung über seinen 32 V liegt
  for (const v of [5, 9, 12, 15, 18, 20, 22, 24]) {
    const p = planDesign({ ...busReq, power: { source: 'dc', vMin: v * 0.9, vMax: v * 1.1 }, rails: [3.3, 5], features: ['load'], counts: { led: 0, load: 1, motor: 0 }, loadCurrent: 0.5 })
    const t = risks(p, 'Versorgung'), vc = num(/klemmt sie aber erst bei rund ([\d,]+) V/.exec(t)?.[1] ?? '0')
    const tvsType = p.blocks.find(b => b.block.id === 'protect')!.block.parts.find(q => /^SMAJ/.test(q.value))!.value
    const vcPart = +/^SMAJ([\d.]+)CA$/.exec(tvsType)![1] * 1.62
    const limits = [...t.matchAll(/ \(([\d,]+) V\)/g)].map(m => num(m[1])), rating = num(/mindestens (\d+) V/.exec(t)?.[1] ?? 'NaN')
    const regs = p.blocks.filter(b => /^buck(3v3|5v)$/.test(b.block.id) && (b.rename.VIN ?? 'VIN') === 'VIN').map(b => b.block.id === 'buck3v3' ? 'AP63203' : 'AP63205')
    const regsOk = regs.every(r => (vcPart > 32) === new RegExp(r + '[^.]*\\(32 V\\)').test(t))
    // Lastschalter: AO3400A (30 V) und SS14 (40 V) genau dann genannt, wenn die Klemmspannung darüber liegt – in der
    // Versorgung und bei den Lastausgängen gleich
    const ld = risks(p, 'Lastausgänge'), lowOk = ([['Lastschalter AO3400A', 30], ['Freilaufdiode SS14', 40]] as const)
      .every(([n, vm]) => (vcPart > vm) === t.includes(`${n} (${vm} V)`) && (vcPart > vm) === ld.includes(`${n} (${vm} V)`))
    ok(t.includes(tvsType) && (vc === 0 ? vcPart <= 30 : Math.abs(vc - vcPart) < 0.6) && limits.every(l => l < vcPart) && (vc === 0 || rating > vcPart * 1.05) && regsOk && lowOk,
      `${v} V: TVS ${tvsType} klemmt bei ${vcPart.toFixed(1)} V – genannt: ${limits.join(', ') || 'nichts'}${vc ? `, Abhilfe ≥ ${rating} V` : ''}, Schaltregler an VIN ${regs.join('/') || '–'}`)
  }
}

// Nachprüfung: untere Grenzfrequenz des Vorverstärkers aus den Bauteilen, in Baustein und Plan dieselbe Zahl
console.log('Vorverstärker: untere Grenzfrequenz')
{
  type Blk = DesignPlan['blocks'][number]['block']
  const val = (v: string) => { const m = /^(\d+)(?:k(\d*))?$/.exec(v); if (!m) throw new Error('Wert ' + v); return m[2] !== undefined ? (+m[1] + (m[2] ? +('0.' + m[2]) : 0)) * 1000 : +m[1] }
  const cap = (v: string) => { const m = /^([\d.]+)\s*(µ|u|n|p)F?$/.exec(v); if (!m) throw new Error('Kapazität ' + v); return +m[1] * ({ µ: 1e-6, u: 1e-6, n: 1e-9, p: 1e-12 } as Record<string, number>)[m[2]] }
  const req: Requirements = { ...defaultRequirements('zaehler'), name: 'Zaehler', power: { source: 'usb', vMin: 4.5, vMax: 5.5 }, extras: ['signal', 'preamp'] }
  const p = planDesign(req)
  const pb = p.blocks.find(b => b.block.id === 'preamp')!.block, sb = p.blocks.find(b => b.block.id === 'signal')!.block
  const R = (b: Blk, k: string) => val(b.parts.find(q => q.key === k)!.value), C = (b: Blk, k: string) => cap(b.parts.find(q => q.key === k)!.value)
  // eigenes Modell (Hybrid-π, Knotengleichungen): gm aus dem Arbeitspunkt, rπ = β/gm; Quelle niederohmig an SIG_IN
  const beta = 100, rb = R(pb, 'R2') * R(pb, 'R3') / (R(pb, 'R2') + R(pb, 'R3')), vb = 3.3 * R(pb, 'R3') / (R(pb, 'R2') + R(pb, 'R3'))
  const ic = (vb - 0.65) / (R(pb, 'R5') + R(pb, 'R6') + rb / (beta + 1)) * beta / (beta + 1), gm = ic / 0.026, rpi = beta / gm
  const rLoad = R(sb, 'R1') + R(sb, 'R2') * R(sb, 'R3') / (R(sb, 'R2') + R(sb, 'R3'))
  type Z = { re: number; im: number }
  const z = (re: number, im = 0): Z => ({ re, im }), add = (a: Z, b: Z) => z(a.re + b.re, a.im + b.im), sub = (a: Z, b: Z) => z(a.re - b.re, a.im - b.im)
  const mul = (a: Z, b: Z) => z(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re)
  const inv = (a: Z) => { const d = a.re ** 2 + a.im ** 2; return z(a.re / d, -a.im / d) }
  const xc = (c: number, f: number) => z(0, -1 / (2 * Math.PI * f * c))
  const gain = (f: number) => {
    const zE = add(z(R(pb, 'R5')), inv(add(z(1 / R(pb, 'R6')), inv(xc(C(pb, 'C2'), f)))))           // R5 + (R6 ∥ C2)
    const yBE = z(1 / rpi + gm), kE = mul(yBE, inv(add(yBE, inv(zE))))                            // vE = kE · vB
    const yIn = inv(add(z(R(pb, 'R1')), xc(C(pb, 'C1'), f)))                                       // C1 + R1 zur Basis
    const vB = mul(yIn, inv(add(add(yIn, z(1 / rb)), mul(z(1 / rpi), sub(z(1), kE)))))            // Knoten B bei vS = 1
    const iC = mul(z(gm), mul(vB, sub(z(1), kE)))
    const zOut = add(xc(C(sb, 'C1'), f), z(rLoad)), zC = inv(add(z(1 / R(pb, 'R4')), inv(zOut)))   // R4 ∥ (C1 + Last)
    const v = mul(mul(iC, zC), mul(z(rLoad), inv(zOut)))
    return Math.hypot(v.re, v.im)
  }
  const ref = gain(1e9) / Math.SQRT2
  let lo = 1, hi = 1e5
  for (let i = 0; i < 60; i++) { const m = Math.sqrt(lo * hi); if (gain(m) < ref) lo = m; else hi = m }
  const f3 = Math.sqrt(lo * hi)
  const inNote = /Durchlassbereich etwa (\d+) Hz/.exec(pb.notes.join(' ')), inPlan = /mit Vorverstärker etwa (\d+) Hz/.exec(p.decisions.find(d => d.topic === 'Signaleingang')!.risks.join(' '))
  ok(!!inNote && !!inPlan && inNote[1] === inPlan[1], `Baustein und Plan nennen dieselbe Grenzfrequenz (${inNote?.[1]} / ${inPlan?.[1]} Hz)`)
  ok(!!inNote && Math.abs(+inNote[1] - f3) <= 0.05 * f3, `Grenzfrequenz im Text ${inNote?.[1]} Hz passt zum Modell aus den Bauteilen (${f3.toFixed(0)} Hz)`)
  ok(!/250 Hz/.test(pb.notes.join(' ') + p.decisions.map(d => d.risks.join(' ')).join(' ')), 'keine fest eingetragenen 250 Hz mehr')
  ok(/den Vorverstärker umgehen/.test(p.decisions.find(d => d.topic === 'Signaleingang')!.risks.join(' ')), 'Abhilfe für langsame Impulse nennt auch den Vorverstärker')
}

console.log(failed ? `\n${failed} FEHLER` : '\nEntwurf: alles in Ordnung')
process.exit(failed ? 1 : 0)
