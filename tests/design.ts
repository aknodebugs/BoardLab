// Autonomer Entwurf, Phasen 1–3: Anforderungen lesen → Architektur planen → Schaltplan bauen (braucht die Bibliothek
// für den Bau-Teil):  npx tsx tests/design.ts [Bibliotheksordner]
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { KICAD_SYM_DIR, fpPath, mergeExtends, parseKicadFootprint, parseKicadSymbols, type LibSymbol } from '../src/core/library/kicadLib'
import { applyAnswer, applyAnswerEx, blockQuestion, checkRequirements, coerceRequirements, coverage, coverageGaps, defaultRequirements, LOAD_SWITCH, mergeMissing, openQuestions, parseRequirements, REQUIREMENTS_SCHEMA, validateRequirements, wantsSensor, type Requirements } from '../src/core/design/requirements'
import { connectorBlock, decisionText, planDesign, SAFE_GPIO, vsenseDesign, type DesignPlan } from '../src/core/design/plan'
import { flybackDiode, highSideDesign, highSideMaxAmps, loadKind, lowsideFet, PFET, pfetRth, terminalFor } from '../src/core/design/loads'
import { supplyRails } from '../src/core/design/supply'
import { availableControllers, controllerById } from '../src/core/design/controllers'
import { buildFromPlan, planFootprints, planSymbols } from '../src/core/design/build'
import { buildNetlist, emptySchematic } from '../src/core/schematic/schematic'
import { fullCoverage } from '../src/core/design/wish'
import { hazards } from '../src/core/design/hazards'
import { costLabel, costOf, fmtCost } from '../src/core/design/suggest'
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
// „ESP32" ohne Variante: Der Hinweis auf den ESP32-S3 ist erwünscht, eine Sperre nicht
ok(checkRequirements(A.req).every(i => !i.blocking && i.text.includes('ESP32-S3')), 'Beispiel 1 widerspruchsfrei: ' + validateRequirements(A.req).join(' | '))
// 24 V treibt jetzt der DRV8871; Schluss ist bei 30 V
ok(!validateRequirements({ ...C.req, motorVoltage: 24 }).length && validateRequirements({ ...C.req, motorVoltage: 33 }).some(t => /2,7–30 V/.test(t)), 'Motor 24 V geht, 33 V: Treibergrenze gemeldet')
ok(validateRequirements({ ...A.req, power: { source: 'dc', vMin: 30, vMax: 36 } }).some(t => /32 V/.test(t)), 'Eingang 36 V: Reglergrenze gemeldet')
ok(validateRequirements({ ...E.req, rails: [5, 3.3] }).some(t => /Aufwärtswandler/.test(t)), '5 V aus einer Zelle: gemeldet')
ok(validateRequirements({ ...A.req, loadCurrent: 8 }).some(t => /Low-Side-Schalter/.test(t)) && !validateRequirements({ ...A.req, loadCurrent: 5 }).some(t => /Low-Side-Schalter/.test(t)), 'Laststrom 8 A: gemeldet, 5 A gehen mit dem Schalter im TO-252')
ok(JSON.parse(JSON.stringify(REQUIREMENTS_SCHEMA)).properties.power.properties.source.enum.length === 3, 'Schema ist reines JSON')
const fb = defaultRequirements('x')
const co = coerceRequirements({ name: '  Ventilsteuerung  ', power: { source: 'DC', vMin: '24 V', vMax: 500 }, rails: ['3,3', 5, 99], mcu: 'ESP32-S3', features: ['CAN', 'relay', 'quatsch', 'i2c'], counts: { led: -3, load: 2.6, motor: 'zwei' }, board: { layers: 3 }, qty: 0 }, fb)
ok(co.name === 'Ventilsteuerung' && co.power.source === 'dc' && co.power.vMin === 24 && co.power.vMax === 500 && checkRequirements(co).some(i => i.blocking && i.text.includes('500 V')), `Modell-JSON: zu hohe Spannung nicht still auf 60 V gekürzt, sondern gesperrt (${co.power.vMin}–${co.power.vMax})`)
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
ok(pA.decisions.some(d => /TPS54360B/.test(d.choice) && /4,5–60 V/.test(d.choice) && /45,4 V/.test(d.why)), 'Regler an 24 V: 60-V-Typ, weil die TVS erst bei 45,4 V klemmt')
const pB = planDesign(B.req)
// seit die Prüfung mit dem Sendestrom rechnet, käme der AMS1117 an 5,5 V auf über 120 °C – Funkmodule bekommen den Schaltregler
ok(has(pB, 'usbc') && has(pB, 'buck3v3') && !has(pB, 'ldo3v3') && pB.blocks.find(b => b.block.id === 'buck3v3')!.rename.VIN === 'VBUS', 'USB mit Funkmodul: Schaltregler aus VBUS')
const pC = planDesign(C.req)
// an der Klemme mit 9 V klemmt die TVS über den 11,8 V des DRV8833: je Motor ein DRV8871
ok(pC.blocks.filter(b => b.block.id === 'motor_hv' && b.rename.VMOT === 'VIN').length === pC.req.counts.motor && pC.netCurrents.VIN >= 3, `Motoren aus dem 9-V-Eingang, VIN ${pC.netCurrents.VIN} A`)
const pE = planDesign(E.req)
ok(has(pE, 'lipo') && has(pE, 'j_bat') && has(pE, 'bat_guard') && has(pE, 'buckboost3v3') && !has(pE, 'ldo3v3_lp') && !has(pE, 'ldo3v3'), 'Akku mit ESP32: Laderegler, Zellenstecker, Tiefentladeschutz und Auf-/Abwärtsregler (der AP2112K käme beim Laden auf 137 °C)')
const pF = planDesign(F.req)
ok(has(pF, 'buck5v') && has(pF, 'buck3v3') && pF.decisions.some(d => /Direkt aus dem Eingang/.test(d.why)), '12 V mit 5 V: AP63205 und AP63203 direkt, begründet')
const p1m = planDesign(parseRequirements('Ein DC-Motor mit ESP32, 6 V Netzteil').req)
ok(p1m.blocks.some(b => b.block.id === 'motor_1') && p1m.gpio.filter(g => /^M\d_IN/.test(g.signal)).length === 2, 'ein Motor: Treiber mit stillgelegtem Kanal B, zwei Steuerpins')
const p6m = planDesign({ ...C.req, motorVoltage: 6, power: { source: 'dc', vMin: 21.6, vMax: 26.4 } })
ok(p6m.blocks.some(b => b.block.id === 'j_vmot') && p6m.blocks.find(b => b.block.id === 'motor')?.rename.VMOT === 'VMOT' && p6m.warnings.some(w => /VMOT/.test(w)), 'Motor 6 V an 24 V: eigene Motorklemme und Warnung')
ok(p6m.netCurrents.VMOT === 3 && Math.abs(p6m.netCurrents.GND - (p6m.netCurrents.VIN + 3)) < 0.02, `GND = Summe aus VIN und VMOT (${p6m.netCurrents.GND} A)`)

console.log('Nachbesserungen aus dem Review')
// über 30 V: kein Treiber, harte Warnung, Entscheidung mit Risiko, blocking für den Ablauf (12 und 24 V kann der DRV8871)
const p12m = planDesign({ ...C.req, motorVoltage: 33, power: { source: 'dc', vMin: 21.6, vMax: 26.4 } })
ok(!p12m.blocks.some(b => /^(motor|motor_1|motor_hv|j_vmot|j_m\d)$/.test(b.block.id)) && !p12m.gpio.some(g => /^M\d_|^MOT_/.test(g.signal)), 'Motor 33 V: kein Treiber, keine Motorklemmen, keine Motorpins')
ok(p12m.warnings.some(w => /Motortreiber nicht eingesetzt/.test(w)) && p12m.blocking.some(w => /Motortreiber nicht eingesetzt/.test(w)), 'Motor 33 V: harte Warnung und blocking')
ok(p12m.decisions.some(d => d.topic === 'Motoren' && /Kein Motortreiber/.test(d.choice) && d.risks.length > 0), 'Motor 33 V: Entscheidung mit Risiko')
ok(p12m.blocking.every(b => p12m.warnings.includes(b)), 'blocking ist Teil der Warnungen')
ok(pA.blocking.length === 0 && pB.blocking.length === 0 && pE.blocking.length === 0, 'stimmige Entwürfe: nichts blockiert')
for (const txt of ['ESP32 mit 2 Motoren 12 V, Netzteil 12 V', 'ESP32 mit 2 Motoren, 12 V Netzteil', 'ESP32, 2 DC-Motoren, 24 V Versorgung']) {
  const p = planDesign(parseRequirements(txt).req)
  const hi = p.req.power.vMax, hv = p.blocks.filter(b => b.block.id === 'motor_hv' && b.rename.VMOT === 'VIN').length
  const bad = p.blocks.filter(b => /^motor(_1)?$/.test(b.block.id) && (b.block.nets.some(n => n.name === 'VMOT') && (b.rename.VMOT ?? 'VMOT') === 'VIN' && hi > 10.8))
  ok(bad.length === 0 && hv === 2 && !p.blocking.length, `„${txt}": DRV8833 nie an mehr als 10,8 V, dafür ${hv} × DRV8871`)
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
ok(pC.netCurrents.VIN > 3 && pC.blocking.length === 0 && pC.blocks.some(b => /^revpol/.test(b.block.id) && b.block.parts.some(p => p.value === 'SUD50P04-08')), `2 Motoren am 9-V-Eingang: ${pC.netCurrents.VIN} A, Verpolschutz im TO-252 trägt sie`)
const p5m = planDesign({ ...F.req, features: [...F.req.features, 'motor'], counts: { ...F.req.counts, load: 0, motor: 2 }, motorVoltage: 5 })
ok(p5m.blocks.find(b => b.block.id === 'motor')?.rename.VMOT === '+5V' && p5m.netCurrents['+5V'] >= 3.5 && p5m.blocks.some(b => b.block.id === 'buck5v' && b.block.parts.some(p => p.value === 'TPS54360BDDA')), `Motoren an +5V: ${p5m.netCurrents['+5V']} A, dafür der Regler bis 3,5 A`)
ok(p5m.netCurrents.VIN > 5 * 3.5 / (0.85 * p5m.req.power.vMin) - 0.01, `Motorstrom an +5V im Eingang enthalten (VIN ${p5m.netCurrents.VIN} A)`)
const pUm = planDesign(parseRequirements('ESP32 mit 2 DC-Motoren, USB-C versorgt').req)
ok(pUm.netCurrents.VBUS > 3 && pUm.warnings.some(w => /USB-C liefert/.test(w)), `2 Motoren an USB: ${pUm.netCurrents.VBUS} A, USB-Grenze gewarnt`)
// 6: GPIO-Zählung wie im Plan (2 je Motor + SLEEP/FAULT)
const g23: Requirements = { ...A.req, features: [...A.req.features, 'motor', 'led'], counts: { led: 9, load: 2, motor: 4 }, motorVoltage: 6, power: { source: 'dc', vMin: 5.4, vMax: 6.6 } }
const pg = planDesign(g23)
ok(pg.gpio.length === 23 && !validateRequirements(g23).some(t => /sichere GPIOs/.test(t)) && !pg.warnings.some(t => /sichere GPIOs/.test(t)), `23 Signale passen genau (Plan ${pg.gpio.length}, Prüfung ohne Meldung)`)
ok(validateRequirements({ ...g23, counts: { led: 10, load: 2, motor: 4 } }).some(t => /24 Signale/.test(t)), 'ein Signal mehr: Prüfung meldet 24')
// 8: Mittel (geschätzt) und Sendespitze getrennt genannt, die Wahl fällt nach der Spitze
const ams = pB.decisions.find(d => /AP63200/.test(d.choice))!
ok(/Mittel rund 0,15 A \(geschätzt\)/.test(ams.why) && /bis 0,5 A/.test(ams.why) && /0,33 W im Mittel/.test(ams.why) && /1,1 W, solange/.test(ams.why) && /3,8 V/.test(ams.why), 'Schaltregler an USB: Mittel 0,15 A und Spitze 0,5 A getrennt begründet: ' + ams.why.slice(0, 80))
const pAt = planDesign(parseRequirements('ATmega328 mit USB').req)
ok(has(pAt, 'ldo3v3') && !has(pAt, 'buck3v3') && pAt.decisions.some(d => /AMS1117/.test(d.choice) && /auch das dauernd zulässig/.test(d.why)), 'ATmega328 an USB: 0,1 A – der Längsregler bleibt kühl und wird behalten')
// 10: Li-Ion-Pack voll = 4,2/3,7 × Nennspannung
ok(parseRequirements('Motorsteuerung 2 DC-Motoren 7,4 V Akku').req.power.vMax === 8.4, '7,4-V-Akku voll geladen 8,4 V')
// 11: Uhrenquarz an IO15/IO16 – belegte Pins genannt
const px = planDesign({ ...A.req, features: [...A.req.features, 'crystal', 'led'], counts: { ...A.req.counts, led: 10 } })
const tk = px.decisions.find(d => d.topic === 'Takt')!
ok(/GPIO-Vergabe/.test(tk.alternatives[0]) && tk.risks.some(r => /IO15/.test(r)), 'Uhrenquarz: IO15/IO16 freimachen, belegte Pins genannt')
// 12: Formulierung zur Zellspannung
const lp = pE.decisions.find(d => /TPS63001/.test(d.choice))!
ok(/zwischen 3,0 und 4,2 V/.test(lp.why) && /braucht mindestens 3 V/.test(lp.why) && /AP2112K/.test(lp.why), 'TPS63001: begründet mit Zellspannung, Bedarf des Controllers und Wärme des Längsreglers')
// LCSC-Nummern: nur geprüfte
ok(pA.blocks.find(b => b.block.id === 'revpol_z')!.block.parts.find(p => p.key === 'R')!.lcsc === 'C25819', 'C25819 (47 kΩ 0603) bleibt – im JLC-Sortiment geprüft')
ok(/^C\d+$/.test(pE.blocks.find(b => b.block.id === 'buckboost3v3')!.block.parts.find(p => p.key === 'U')!.lcsc ?? ''), 'TPS63001 mit LCSC-Nummer')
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
    // Arbeitspaket C: High-Side-Schalter in allen Varianten und Low-Side ohne Freilaufdiode
    ['4 × High-Side mit Gate-Treiber (PWM, 6 A), 12 V', parseRequirements('ESP32 dimmt 4 LED-Stränge je 6 A per PWM, gemeinsame Masse, 12 V').req],
    ['4 × High-Side mit Pegelwandler und Freilaufdiode (Ventile 2 A), 12 V', parseRequirements('ESP32 schaltet 4 Magnetventile 12 V je 2 A, Plus schalten').req],
    ['2 × High-Side mit Z-Diode (Lampen 4 A), 24 V', parseRequirements('ESP32 schaltet 2 Lampen 24 V je 4 A, High-Side').req],
    ['2 × Low-Side ohne Freilaufdiode (LED-Streifen 2 A), 12 V', parseRequirements('ESP32 dimmt 2 LED-Streifen 12 V je 2 A per PWM, Minus schalten').req],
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
      // der Ausgang eines Schaltreglers mit Rückkopplungsteiler ist die Spule
      const reg = res.refs.ldo3v3?.U ?? res.refs.ldo3v3_lp?.U ?? res.refs.buck3v3?.L ?? res.refs.buckboost3v3?.U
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
  ok(P('Schrittmotortreiber für 2 NEMA17, 24 V').counts.stepper === 2 && !P('Schrittmotortreiber für 2 NEMA17, 24 V').missing && !P('Schrittmotortreiber für 2 NEMA17, 24 V').features.includes('motor'), 'Schrittmotoren: zwei Steckplätze (io.ts), kein DC-Motor')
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
  // niemand hat eine PTC verlangt: kein unerfüllter Wunsch, aber weiter eine Gefahr, die der Nutzer entscheidet
  const cBig = fullCoverage({ ...pBig.req, summary: 'zwei Motoren an 8 V' }, pBig), hBig = hazards(pBig, cBig.open).filter(t => /PTC/.test(t)), fused = { ...pBig, req: { ...pBig.req, summary: 'zwei Motoren mit Sicherung' } }
  ok(!cBig.open.some(o => /PTC/.test(o)) && hBig.length === 1 && !/PTC: Eingangsschutz/.test(hBig[0]), 'fehlende PTC zählt nicht als offener Wunsch, steht aber einmal bei den Risiken')
  const cFused = fullCoverage(fused.req, fused); ok(cFused.open.some(o => /PTC/.test(o)) && !cFused.by_hand.some(h => h.how.startsWith(h.what)), 'verlangt der Auftrag eine Sicherung, bleibt es offen')
  const none = costOf(pBig.req, pBig.req); ok(costLabel(none) === 'ohne Mehrkosten' && fmtCost(none) === 'ohne Mehrkosten' && !!none.detail && costLabel({ perBoard: -0.17 }) === '−0,17 $' && costLabel({ perBoard: 0.003 }) === 'unter 0,01 $' && costLabel({ perBoard: 1, perBoardHi: 3 }) === '1,00–3,00 $', 'Kosten in Worten statt „+0,00 $"')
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
  ok(/Keine Sicherung vorgesehen/.test(risks(pOff, 'Versorgung')) && has(pOff, 'tvs') && !has(pOff, 'protect') && pOff.blocks.filter(b => b.block.id === 'busprotect').length === 2 && !/Kein Überspannungsschutz/.test(risks(pOff, 'CAN-Bus')), 'ohne Ergänzungen: Hinweis auf die Sicherung bleibt, die Busse haben ihre TVS, die TVS an der Klemme gehört trotzdem dazu (alles dahinter ist auf ihre Klemmspannung ausgelegt)')
  // Sicherheitsprüfung 25.12.2026: Alles hinter der TVS hält ihre Klemmspannung aus, der Verpolschutz Klemm- plus Betriebsspannung, und alle
  // Lasten hängen dahinter. Grenzen hier unabhängig aus den Datenblättern: UDS bzw. größte Eingangsspannung; Klemmspannung Vishay 88390.
  const UC: Record<string, number> = { 'SMAJ6.0CA': 10.3, SMAJ10CA: 17, SMAJ15CA: 24.4, SMAJ18CA: 29.2, SMAJ20CA: 32.4, SMAJ24CA: 38.9, SMAJ26CA: 42.1, SMAJ28CA: 45.4, SMAJ33CA: 53.3 }
  const VMAX: [RegExp, number][] = [[/^AP6320/, 32], [/^TPS54360/, 60], [/^AMS1117/, 15], [/^AO3400A/, 30], [/^SSM3K2615R/, 60], [/^MMBT3904/, 40], [/^MMBT5551/, 160], [/^IRLR3636/, 60], [/^SUD50P04/, 40], [/^SQD50P06/, 60], [/^SS[135]4$/, 40], [/^SS[135]6$/, 60]]
  const REV: Record<string, number> = { AO3401A: 30, 'SUD50P04-08': 40, 'SQD50P06-15L': 60, 'SQD50P08-25L': 80 }
  for (const v of [5, 9, 12, 15, 18, 20, 22, 24]) for (const switchSide of ['low', 'high'] as const) for (const [amps, load] of [[0.5, 1], [2, 2], [3, 3]] as const) {
    if (v === 5 && switchSide === 'high') continue
    const p = planDesign({ ...busReq, power: { source: 'dc', vMin: v * 0.9, vMax: v * 1.1 }, rails: [3.3, 5], features: ['load'], counts: { led: 0, load, motor: 0 }, loadCurrent: amps, switchSide, pwm: v < 15 })
    const parts = p.blocks.flatMap(b => b.block.parts.map(q => ({ ...q, id: b.block.id }))), tvs = parts.find(q => /^SMAJ/.test(q.value))!.value, vc = UC[tvs]
    const weak = parts.filter(q => !/^revpol/.test(q.id)).filter(q => (VMAX.find(([re]) => re.test(q.value))?.[1] ?? Infinity) < vc).map(q => q.value)
    const rev = parts.filter(q => /^revpol/.test(q.id) && /^Q/.test(q.key)), before = p.blocks.filter(b => !/^(pwr_in|protect|revpol|revpol_z)$/.test(b.block.id) && b.block.nets.some(n => (b.rename[n.name] ?? n.name) === 'VIN_RAW')).map(b => b.block.id)
    const caps = parts.filter(q => q.id === 'loadcap').every(q => +/\/(\d+)V/.exec(q.value)![1] * 1.15 >= vc)
    ok(!weak.length && !before.length && caps && rev.length >= 1 && rev.every(q => REV[q.value] >= vc + v * 1.1 - 0.01) && p.netCurrents.VIN_RAW === p.netCurrents.VIN && p.netCurrents.VIN >= amps * load && !/Spannungsgrenze/.test(risks(p, 'Versorgung')) && (p.blocking.length === 0 || p.blocking.every(t => /^Verpolschutz: .* parallel/.test(t))),
      `${v} V, ${load} × ${amps} A ${switchSide}: ${tvs} klemmt bei ${vc} V, Verpolschutz ${rev.length} × ${rev[0]?.value}${weak.length ? ', zu schwach: ' + weak.join(', ') : ''}${before.length ? ', vor dem Schutz: ' + before.join(', ') : ''}${p.blocking.length ? ' – ' + p.blocking.join(' | ') : ''}`)
  }
  const p24 = planDesign({ ...busReq, power: { source: 'dc', vMin: 21.6, vMax: 26.4 } }), d24 = p24.decisions.find(d => d.topic === 'Versorgung')!
  ok(/SQD50P08-25L \(80 V\)/.test(d24.choice) && /45,4 V plus 26,4 V Betriebsspannung = 71,8 V/.test(d24.why) && /alle Bauteile dahinter vertragen die Klemmspannung/.test(d24.risks.join()), '24 V: Verpolschutz mit 80 V, Rechnung steht in der Begründung')
  ok(planDesign({ ...busReq, power: { source: 'dc', vMin: 21.6, vMax: 26.4 }, features: ['load'], counts: { led: 0, load: 4, motor: 0 }, loadCurrent: 6, switchSide: 'low' }).blocking.some(t => /^Laststrom zusammen 24 A: Der Verpolschutz .*höchstens 4 MOSFETs/.test(t)), '24 V mit 4 × 6 A: mehr, als der Verpolschutz trägt – Sperre statt Lasten davor')
  ok(planDesign({ ...busReq, power: { source: 'dc', vMin: 21.6, vMax: 26.4 }, features: ['load'], counts: { led: 0, load: 1, motor: 0 }, loadCurrent: 2 }).blocks.find(b => b.block.id === 'protect')!.block.parts.every(q => q.key !== 'F'), '24 V, 2 A: keine PTC, denn im Gehäuse 1812 gibt es für diese Spannung nur bis 1,5 A')
  const p9 = planDesign({ ...busReq, power: { source: 'dc', vMin: 8.1, vMax: 9.9 }, features: ['motor'], counts: { led: 0, load: 0, motor: 2 }, motorVoltage: 9 })
  const s9 = risks(p9, 'Versorgung')
  ok(p9.blocks.some(b => b.block.id === 'motor_hv') && !p9.blocks.some(b => b.block.id === 'motor') && !/Spannungsgrenze/.test(s9), '9 V mit Motoren am Eingang: DRV8871 (50 V) statt DRV8833, den die Klemmspannung zerstören würde')
  const pLi = planDesign({ ...busReq, power: { source: 'dc', vMin: 4.5, vMax: 5.5 }, features: ['lipo'] })
  ok(!/Laderegler/.test(risks(pLi, 'Versorgung')), '5 V mit Laderegler am Eingang: Der BQ24074 (28 V am Eingang) übersteht die Klemmspannung')
  ok(!/Spannungsgrenze/.test(risks(pOn, 'Versorgung')), '12 V: Klemmspannung unter allen Grenzen – kein Hinweis')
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

console.log('Ehrlichkeit: fehlt im Baukasten, Versorgungsplatine, Abdeckung')
{
  const miss = (t: string) => (parseRequirements(t).req.missing ?? []).map(m => m.split(':')[0])
  const hit: [string, string][] = [
    ['ESP32 mit Kamera, USB-C', 'Kamera'], ['ESP32 mit TFT-Display', 'Display'],
    ['ESP32 mit Ethernet, 12 V', 'Ethernet/LAN'], ['Steuerung mit LAN-Anschluss (RJ45)', 'Ethernet/LAN'],
    ['Sensor mit Solarzelle und Akku', 'Solar'], ['Anzeige mit E-Paper-Display', 'E-Paper'], ['Namensschild mit E-Ink', 'E-Paper'],
    ['Shield für den Arduino Nano mit 2 Relais', 'Aufsteckplatine (Shield, HAT)'],
    ['Blinker mit NE555', 'Timer- und Logikschaltungen (NE555, Kippstufen, Logik-ICs)'], ['astabiler Multivibrator, 9 V', 'Timer- und Logikschaltungen (NE555, Kippstufen, Logik-ICs)'],
    ['Wechselblinker mit zwei Transistoren', 'Transistorstufen'], ['ESP32 mit LoRa, USB-C', 'LoRa'], ['Tracker mit GPS und Akku', 'GPS']
  ]
  // der Anschluss für das Lesemodul ist ein Baustein geworden
  ok(!miss('Türöffner mit RFID-Leser und Relais').length && !!parseRequirements('Türöffner mit RFID-Leser und Relais').req.extras?.includes('rfid'), 'RFID-Leser: im Baukasten')
  for (const [t, want] of hit) ok(miss(t).includes(want), `fehlt im Baukasten erkannt: „${t}" → ${want} (${miss(t).join(', ') || '–'})`)
  // Ein anderer Mikrocontroller ist kein „fehlt"-Satz mehr: Das Feld mcu trägt ihn (Katalog), die Prüfung hält den Plan an
  // und nennt die echte Auswahl – so lässt sich die Sperre mit einer Antwort auflösen, statt für immer im Text zu stecken
  for (const [t, id] of [['STM32F4-Entwicklungsboard, USB-C', 'stm32'], ['Steuerung mit Arduino Nano und 2 Relais', 'arduino'], ['ATtiny85 Blinker', 'attiny']] as const) {
    const pr = parseRequirements(t), blk = planDesign(pr.req).blocking
    ok(pr.req.mcu === id && pr.known.includes('mcu') && !pr.req.missing?.length && blk.some(b => b.startsWith('Mikrocontroller ') && /Verfügbar: ESP32-S3/.test(b)), `anderer Controller erkannt und ehrlich blockiert: „${t}" → ${pr.req.mcu} (${blk.map(b => b.slice(0, 40)).join(' | ') || '–'})`)
    ok(openQuestions(pr.req, pr.known).some(q => q.field === 'mcuAlt' && q.options.includes('ESP32-S3 stattdessen') && q.options.includes('Ohne Mikrocontroller')), `… mit Rückfrage und echten Alternativen: „${t}"`)
  }
  // Arbeitspaket B: Diese Controller gibt es jetzt als Baustein – erkannt, ohne Controller-Sperre und ohne Ersatzfrage
  for (const [t, id] of [['RP2040 mit USB', 'rp2040'], ['Dimmer mit ESP8266, 12 V', 'esp8266'], ['Wetterstation mit ESP-12F und I2C', 'esp8266'], ['Sensor mit ESP32-C3, USB-C', 'esp32c3'], ['Platine mit ESP32-WROOM-32E und 4 Tastern, USB-C', 'esp32wroom32'], ['Pico W mit 2 LEDs, USB', 'picow'], ['Steuerung mit ATmega328P und 2 Relais, 12 V', 'atmega328']] as const) {
    const pr = parseRequirements(t), pl = planDesign(pr.req)
    ok(pr.req.mcu === id && pr.known.includes('mcu') && !pr.req.missing?.length && !pl.blocking.some(b => b.startsWith('Mikrocontroller ')) && pl.blocks.some(b => b.block.id === id), `Controller aus dem Katalog baubar: „${t}" → ${pr.req.mcu} (${pl.blocking.map(b => b.slice(0, 40)).join(' | ') || 'keine Sperre'})`)
    ok(!openQuestions(pr.req, pr.known).some(q => q.field === 'mcuAlt'), `… ohne Ersatzfrage: „${t}"`)
  }
  ok(miss('Anzeige mit E-Paper-Display').join() === 'E-Paper', 'E-Paper-Display: ein Eintrag, nicht zusätzlich „Display"')
  const clean = ['ESP32 Logger ohne SD-Karte, USB-C', 'ESP32 mit CAN, kein Display, 12 V', 'kein STM32, sondern ESP32 mit 2 LEDs', 'ESP32 mit WLAN und 2 Relais, 12 V', 'Ethernet brauche ich nicht, WLAN reicht, ESP32',
    'ESP32 mit 555 mA Laststrom am Relais, 12 V', 'Relais über den ESP32 schalten, Planung für 2 Kanäle', 'ESP32 Steuerung mit CAN und 2 Relais, 24 V Versorgung', 'Wetterstation mit BME280 per I2C, WLAN, LiPo', 'ohne GPS und ohne LoRa, nur WLAN, ESP32']
  for (const t of clean) ok(miss(t).length === 0, `nichts fehlt: „${t}" (${miss(t).join(', ') || '–'})`)
  ok(planDesign(parseRequirements('ESP32 mit Kamera, USB-C').req).blocking.some(b => b.startsWith('Kamera')), 'Kamera hält den Plan an')
  // SD-Karte und OLED gibt es jetzt als Baustein
  for (const t of ['Datenlogger mit SD-Karte, ESP32', 'ESP32 mit microSD-Slot', 'Logger mit TF-Karte, ESP32']) { const q = parseRequirements(t).req, p = planDesign(q); ok(!q.missing && p.blocks.some(b => b.block.id === 'sdcard') && !p.blocking.length, `Speicherkarte wird gebaut: „${t}"`) }

  // Lauflicht ist keine Last; Licht, Lichtsteuerung und Beleuchtung bleiben Lasten
  const feat = (t: string) => parseRequirements(t).req
  ok(!feat('LED-Lauflicht mit 8 LEDs an USB-C').features.includes('load') && feat('LED-Lauflicht mit 8 LEDs an USB-C').counts.led === 8, 'Lauflicht: 8 LEDs, kein Lastausgang')
  ok(!feat('Blinklicht mit 3 LEDs, USB').features.includes('load'), 'Blinklicht: kein Lastausgang')
  for (const t of ['Licht schalten per WLAN, 12 V Netzteil', 'Lichtsteuerung mit ESP32, 24 V', 'Beleuchtung schalten, 12 V, ESP32', 'Front- und Rücklicht schalten, ESP32, 12 V'])
    ok(feat(t).features.includes('load'), `Last erkannt: „${t}" (${feat(t).counts.load})`)
  ok(feat('Lichtsteuerung für Frontlicht und Rücklicht, ESP32, 12 V').counts.load === 2, 'Lichtsteuerung zählt nicht als eigene Last neben Front- und Rücklicht')

  // Spannungen: Reglerausgang ist eine Schiene, „von/aus/an … V" und „… V Eingang" der Eingang
  const reg = parseRequirements('einfacher 5-V-Spannungsregler von 12 V')
  ok(reg.req.power.source === 'dc' && reg.req.power.vMin < 12 && reg.req.power.vMax > 12 && reg.req.rails.join() === '5' && reg.req.mcu === 'none' && reg.known.includes('mcu'), `5-V-Regler von 12 V: Eingang ${reg.req.power.vMin}–${reg.req.power.vMax} V, Schiene ${reg.req.rails.join('/')}, mcu ${reg.req.mcu}`)
  const rp = planDesign(reg.req)
  ok(has(rp, 'buck5v') && has(rp, 'j_out') && !has(rp, 'esp32s3') && !has(rp, 'usbc') && !rp.blocking.length, `Versorgungsplatine: ${rp.blocks.map(b => b.block.id).join(', ')}`)
  ok(openQuestions(reg.req, reg.known).length === 0, 'Versorgungsplatine: nichts nachzufragen')
  const va = parseRequirements('ESP32-Platine, von 24 V auf 5 V für Servos')
  ok(va.req.power.vMax > 24 && va.req.rails.includes(5) && va.req.mcu === 'esp32s3', `von 24 V auf 5 V: Eingang bis ${va.req.power.vMax} V, Schienen ${va.req.rails.join('/')}`)
  ok(parseRequirements('ESP32 mit 2 LEDs, 12 V Eingang').req.power.vMax > 12 && parseRequirements('ESP32 mit 2 Relais an 12 V').req.power.source === 'dc', '„12 V Eingang" und „an 12 V" sind der Eingang')
  ok(parseRequirements('Relais an 12 V, Netzteil 24 V, ESP32').req.power.vMax > 24, 'ein danebenstehendes „Netzteil 24 V" bleibt der Eingang')
  ok(parseRequirements('Die Pumpe läuft auf 12 V, ESP32, Netzteil 24 V').req.power.vMax > 24 && !parseRequirements('Die Pumpe läuft auf 12 V, ESP32, Netzteil 24 V').req.missing, '„läuft auf 12 V" ist kein Reglerausgang')
  const sd = parseRequirements('Step-down von 24 V auf 12 V')
  ok(!!sd.req.missing?.some(m => m.startsWith('Ausgangsspannung 12 V')) && sd.req.power.vMax > 24, 'Regler auf 12 V: fehlt im Baukasten (nur 3,3 V und 5 V)')

  // Mikrocontroller: ohne Stichwort wird gefragt, statt ihn still einzuplanen
  const tl = parseRequirements('Temperaturlogger mit Akku')
  ok(!tl.known.includes('mcu') && openQuestions(tl.req, tl.known).some(q => q.field === 'mcu'), 'kein Controller im Text: Frage nach dem Mikrocontroller')

  // Schema und Zusammenführen von „fehlt"
  const props = (REQUIREMENTS_SCHEMA as { properties: Record<string, unknown>; required: string[] })
  ok('missing' in props.properties && props.required.includes('missing'), 'Modell-Schema hat missing')
  const mm = mergeMissing(['SD-Karte: Parser-Satz'], ['sd-karte: nochmal', 'CAN: fehlt', 'Echtzeituhr: fehlt', 'Temperatursensor: fehlt', 'Ethernet: fehlt', 'A: 1', 'B: 2', 'C: 3', 'D: 4'])
  ok(mm[0] === 'SD-Karte: Parser-Satz' && mm.filter(m => /^sd-karte/i.test(m)).length === 1 && !mm.some(m => /^CAN|^Temperatursensor/.test(m)) && mm.some(m => m.startsWith('Ethernet/LAN: PHY')) && mm.length === 5, `mergeMissing: ${mm.map(m => m.split(':')[0]).join(', ')}`)

  // Abdeckung
  const cr = parseRequirements('ESP32 mit CAN, 2 Relais und Kamera, 24 V')
  const cp = planDesign(cr.req), cov = coverage(cr.req, cp.blocks.map(b => b.block.id))
  ok(!cov.complete && cov.covered === 4 && cov.total === 5 && coverageGaps(cov) === 'Kamera' && /^Auftrag abgedeckt: 4 von 5 – nicht umgesetzt: Kamera/.test(cov.text), cov.text)
  const full = parseRequirements('ESP32 mit CAN und 2 Relais, 24 V'), fc = coverage(full.req, planDesign(full.req).blocks.map(b => b.block.id))
  ok(fc.complete && fc.covered === fc.total && fc.done.some(d => d === '2 Lastausgänge'), fc.text)
  ok(!coverage(full.req, ['pwr_in', 'esp32s3', 'can', 'lowside']).complete && coverage(full.req, [], ['GPS: Ein Empfänger fehlt']).open.some(o => /^GPS .*weggelassen/.test(o)), 'zu wenige Bausteine im Plan und Weggelassenes zählen als nicht umgesetzt')
  const ws = parseRequirements('Raumluftmesser mit CO2-Sensor SCD41, WLAN, USB-C')
  ok(wantsSensor(ws.req.summary) && !wantsSensor('ESP32 ohne Sensor, 2 LEDs') && coverage(ws.req, planDesign(ws.req).blocks.map(b => b.block.id)).open.some(o => /^Sensor/.test(o)), 'Sensor ohne I²C-Stecker: nicht umgesetzt')
  const wi = { ...ws.req, features: [...ws.req.features, 'i2c' as const] }
  ok(coverage(wi, planDesign(wi).blocks.map(b => b.block.id)).complete, 'Sensor mit I²C-Stecker: umgesetzt (Sensor extern)')
}


// ---------- Schlussreview: Regeln statt Einzelsätze (jeweils mit Gegenprobe) ----------
{
  const P = (t: string) => parseRequirements(t)
  /** Auftrag lesen, Rückfragen mit ans beantworten (Feld → Antwort; ohne Antwort endet es dort), planen, Abdeckung */
  const flow = (t: string, ans: Record<string, string> = {}) => {
    let { req, known } = P(t)
    const asked: string[] = []
    for (let i = 0; i < 6; i++) {
      const q = openQuestions(req, known)[0]
      if (!q) break
      asked.push(q.field)
      if (ans[q.field] === undefined) break
      req = applyAnswer(req, q.field, ans[q.field]); known = [...known, q.field]
    }
    const plan = planDesign(req), ids = plan.blocks.map(b => b.block.id)
    return { req, known, asked, plan, ids, cov: coverage(req, ids) }
  }
  const lbl = (t: string) => (P(t).req.missing ?? []).map(m => m.split(':')[0]).join('|')

  // 1 Ausgangsspannung hinter dem Reglerwort; Bereich als Eingang; ohne genannte Ausgangsspannung wird gefragt
  for (const t of ['Spannungsregler 5 V 1 A', 'Linearregler 5 V aus 9 V Batterie', 'Step-Down-Regler 5V 3A von 12-24V', 'DC/DC-Wandler auf 5 V, Eingang 24 V', 'Schaltregler mit 5 V Ausgangsspannung, 12 V Netzteil', 'Festspannungsregler für 5 V an 12 V', 'Platine mit geregelten 5 V aus 12 V, Spannungsregler']) {
    const r = P(t)
    ok(r.req.rails.join() === '5' && r.req.mcu === 'none' && !(r.known.includes('power') && r.req.power.vMax <= 5.5), `Reglerwort vor der Spannung: 5 V sind der Ausgang – „${t}" (Schienen ${r.req.rails.join('/')}, Eingang ${r.known.includes('power') ? r.req.power.vMin + '–' + r.req.power.vMax : 'offen'})`)
  }
  const lr = flow('Linearregler 5 V aus 9 V Batterie')
  ok(lr.req.power.vMax > 9 && lr.ids.includes('buck5v') && lr.ids.includes('j_out') && !lr.ids.some(i => /3v3/.test(i)), `Linearregler 5 V aus 9 V: ${lr.ids.join(', ')}`)
  const sr = P('Step-Down-Regler 5V 3A von 12-24V').req.power
  ok(sr.source === 'dc' && sr.vMin === 12 && sr.vMax === 24, `Bereich 12-24 V ist der Eingang (${sr.vMin}–${sr.vMax})`)
  for (const [t, lo, hi] of [['ESP32 mit CAN, 12 V bis 24 V', 12, 24], ['ESP32 mit 2 Relais, Eingang 9–30 V', 9, 30], ['ESP32 mit 2 LEDs, 7...12V Netzteil', 7, 12]] as [string, number, number][]) {
    const pw = P(t).req.power
    ok(pw.vMin === lo && pw.vMax === hi, `Bereich als Eingang: „${t}" (${pw.vMin}–${pw.vMax})`)
  }
  // Gegenproben: kein Bereich, kein Reglerausgang
  ok(P('ESP32 mit 2 Relais - 12 V').req.power.vMin < 12 && P('Labornetzteil 0-24 V mit ESP32').req.power.vMin > 20 && P('ESP32-12V Platine mit 2 LEDs').req.power.vMin < 12, 'Gegenprobe: „2 Relais - 12 V", „0-24 V", „ESP32-12V" sind kein Bereich')
  const d12 = P('ESP32 mit Drehzahlregler 12 V für einen Motor')
  ok(!d12.req.missing && !d12.req.rails.includes(5), 'Gegenprobe: „Drehzahlregler 12 V" ist kein Spannungsregler-Ausgang')
  ok(P('Spannungsregler mit 12 V Netzteil').req.power.vMax > 12 && !P('Spannungsregler mit 12 V Netzteil').req.missing, 'Gegenprobe: „Regler mit 12 V Netzteil" – die 12 V sind der Eingang')
  ok(/^Ausgangsspannung 12 V/.test(lbl('Spannungsregler 12 V aus 24 V')), 'Regler 12 V: Ausgang, den der Baukasten nicht hat – hält an')
  for (const t of ['Spannungsregler von 12 V', 'Step-down-Modul, 24 V Netzteil', 'Spannungsregler mit 12 V Netzteil']) {
    const f = flow(t)
    ok(f.asked.join() === 'vout', `Regler ohne Ausgangsspannung: nachgefragt statt still 3,3 V – „${t}" (${f.asked.join()})`)
  }
  const v5 = flow('Spannungsregler von 12 V', { vout: '5 V' }), v33 = flow('Spannungsregler von 12 V', { vout: '3,3 V' }), v9 = flow('Spannungsregler von 12 V', { vout: '9 V' })
  ok(v5.req.rails.join() === '5' && v5.ids.includes('buck5v') && !v5.ids.some(i => /3v3/.test(i)) && v33.req.rails.join() === '3.3' && !v33.ids.includes('buck5v'), `Antwort auf die Ausgangsspannung gilt: 5 V → ${v5.ids.join(' ')}; 3,3 V → ${v33.ids.join(' ')}`)
  ok(!!v9.req.missing?.some(m => m.startsWith('Ausgangsspannung 9 V')) && v9.plan.blocking.length > 0, 'Antwort „9 V": fehlt im Baukasten, Plan hält an')
  ok(flow('5-V-Spannungsregler von 12 V').asked.length === 0 && flow('ESP32 mit Spannungsregler, 12 V Netzteil').asked.length === 0, 'Gegenprobe: genannte Ausgangsspannung oder Mikrocontroller – keine Frage nach der Ausgangsspannung')

  // 2 W-LAN ist WLAN, kein Ethernet
  for (const t of ['ESP32 mit W-LAN und 2 Relais, 24 V', 'Steuerung mit Wireless LAN, USB-C', 'ESP32 mit Wireless-LAN und 2 LEDs']) {
    const r = P(t)
    ok(!r.req.missing && r.req.features.includes('wifi') && r.req.mcu === 'esp32s3', `W-LAN: WLAN, kein Ethernet – „${t}" (${lbl(t) || 'nichts fehlt'}; ${r.req.features.join(',')})`)
  }
  ok(P('Sensorknoten mit W-LAN').known.includes('mcu'), 'W-LAN allein nennt schon den Mikrocontroller')
  ok(lbl('ESP32 mit LAN und W-LAN') === 'Ethernet/LAN' && lbl('ESP32 mit LAN-Buchse, 12 V') === 'Ethernet/LAN', 'Gegenprobe: echtes LAN neben W-LAN hält weiter an')
  const nw = P('ESP32 mit 2 LEDs, ohne W-LAN, USB-C')
  ok(!nw.req.features.includes('wifi') && nw.known.includes('not:wifi') && !nw.req.missing, '„ohne W-LAN": kein WLAN, kein Ethernet, als ausgeschlossen vermerkt')

  // 4 Sensor-Wunsch: Art des Sensors entscheidet, welcher Anschluss ihn erfüllt
  ok(flow('ESP32 mit 4 Eingängen für Näherungssensoren 24 V').cov.complete && flow('ESP32 Drehzahlmesser mit Hallsensor am Signaleingang, USB-C').cov.complete && flow('ESP32 mit 2 Optokoppler-Eingängen für Sensoren, 24 V').cov.complete, 'schaltende Sensoren an Optokoppler- oder Signaleingang: umgesetzt')
  const ns = flow('ESP32 mit 4 Eingängen für Näherungssensoren 24 V').cov
  ok(ns.done.some(d => /^Sensor an den Optokoppler-Eingängen/.test(d)), `Text nennt den passenden Eingang: ${ns.done.filter(d => /^Sensor/.test(d)).join()}`)
  const tsn = flow('ESP32 mit Temperatursensor und 4 Optokoppler-Eingängen für Endschalter, 24 V').cov
  ok(!tsn.complete && tsn.open.some(o => /^Sensor .*I²C/.test(o)), 'Gegenprobe: Temperatursensor ist mit Optokoppler-Eingängen nicht umgesetzt')
  const hs = flow('ESP32 mit Hallsensor, USB-C').cov
  ok(!hs.complete && hs.open.some(o => /^Sensor \(kein Eingang eingeplant/.test(o)) && !hs.open.some(o => /nur/.test(o)), `Gegenprobe: schaltender Sensor ohne Eingang bleibt offen, ohne „nur I²C" (${hs.open.join()})`)
  // Bis 0.9 galt die Stiftleiste als umgesetzter Sensor; ein Ersatz zählt jetzt erst, wenn der Auftrag einen Anschluss verlangt (tests/mengen.ts)
  ok(!flow('ESP32 mit Temperatursensor über I2C, USB-C').cov.complete && flow('ESP32 mit Anschluss für einen Temperatursensor über I2C, USB-C').cov.complete && !flow('ESP32 mit 2 LEDs, ohne Sensor, USB-C').cov.open.length, 'I²C-Sensor: der Stecker allein ist kein Sensor; „ohne Sensor" ist kein Wunsch')

  // 5 Regler- und Eingangsangaben sind nie die Motorspannung
  const m1 = P('Motorsteuerung mit 5-V-Regler von 12 V, 2 Motoren')
  ok(m1.req.motorVoltage === undefined && m1.req.rails.includes(5) && m1.req.power.vMax > 12, `„5-V-Regler von 12 V" neben Motoren: Schiene 5 V, Eingang 12 V, Motorspannung offen (${m1.req.motorVoltage})`)
  const m2 = P('Motortreiber für 2 Motoren, von 12 V auf 5 V')
  ok(m2.req.motorVoltage === undefined && m2.req.rails.includes(5) && m2.req.power.vMax > 12, '„von 12 V auf 5 V" neben Motoren: keine Motorspannung')
  const m3 = P('Motorsteuerung an 12 V mit zwei 6-V-Motoren')
  ok(m3.req.motorVoltage === 6 && m3.req.power.vMax > 12, `„an 12 V" ist der Eingang, „6-V-Motoren" die Motorspannung (${m3.req.motorVoltage} V, Eingang bis ${m3.req.power.vMax})`)
  // Gegenproben: echte Motorspannungen bleiben
  ok(P('ESP32 mit 2 DC-Motoren 6 V, USB-C').req.motorVoltage === 6 && P('ESP32, 2 Motoren an 6 V, Netzteil 12 V').req.motorVoltage === 6 && P('ESP32 mit 2 Motoren mit je 9 V, Netzteil 24 V').req.motorVoltage === 9, 'Gegenprobe: „Motoren 6 V", „Motoren an 6 V", „Motoren mit je 9 V" bleiben Motorspannung')

  // 6 „Regler auf 5 V" neben anderen Funktionen; lose 5 V werden nachgefragt
  for (const t of ['ESP32 mit 2 Relais, 24 V, Regler auf 5 V', 'ESP32 mit CAN, Netzteil 24 V, heruntergeregelt auf 5 V', 'ESP32 mit 2 Relais, 24 V Netzteil, dazu geregelte 5 V'])
    ok(P(t).req.rails.includes(5) && P(t).req.power.vMax > 24, `5-V-Wunsch neben anderen Funktionen bleibt: „${t}" (${P(t).req.rails.join('/')})`)
  const l5 = flow('ESP32 mit CAN, Netzteil 24 V, dazu 5 V', { rail5: 'Ja, 5 V bereitstellen' }), l5n = flow('ESP32 mit CAN, Netzteil 24 V, dazu 5 V', { rail5: 'Nein, nicht nötig' })
  ok(l5.asked.join() === 'rail5' && l5.req.rails.includes(5) && l5.ids.includes('buck5v') && !l5n.req.rails.includes(5), `lose 5 V: nachgefragt; „Ja" baut den 5-V-Regler, „Nein" nicht (${l5.asked.join()})`)
  for (const t of ['ESP32 mit 2 Relais (5 V Spule), 24 V Netzteil', 'ESP32 mit 2 LEDs, Netzteil 5 V', 'ESP32 mit 2 LEDs, USB 5 V', 'ESP32 mit Drehzahlregler auf Motorwelle, 24 V', 'ESP32 mit Lüfter 5 V, Netzteil 12 V'])
    ok(!openQuestions(P(t).req, P(t).known).some(q => q.field === 'rail5') && !P(t).req.rails.includes(5), `Gegenprobe: keine 5-V-Schiene und keine Frage – „${t}"`)

  // 7 Lauflicht/Blinklicht ohne „LED": LED-Wunsch, Anzahl wird nachgefragt
  const ll = flow('ESP32 mit Lauflicht und 2 Relais 12 V', { 'counts.led': '6' })
  ok(ll.asked.join() === 'counts.led' && ll.req.counts.led === 6 && ll.req.counts.load === 2 && ll.ids.filter(i => i === 'led').length === 6 && ll.cov.done.some(d => d === '6 Status-LEDs'), `Lauflicht: LEDs, Anzahl nachgefragt (${ll.asked.join()}; ${ll.cov.text})`)
  const bl = P('ESP32 mit Blinklicht, Netzteil 12 V')
  ok(bl.req.features.join() === 'led' && openQuestions(bl.req, bl.known).some(q => q.field === 'counts.led'), 'Blinklicht allein: LED-Wunsch, keine Last, Anzahl offen')
  const l8 = P('ESP32 Lauflicht mit 8 LEDs, 12 V')
  ok(l8.req.counts.led === 8 && l8.req.features.join() === 'led' && !openQuestions(l8.req, l8.known).length, 'Gegenprobe: „Lauflicht mit 8 LEDs" – Anzahl steht da, keine Frage')
  ok(!P('ESP32 mit 2 Relais, ohne Lauflicht, 12 V').req.features.includes('led') && P('ESP32 mit Rücklicht, 12 V').req.features.join() === 'load', 'Gegenprobe: „ohne Lauflicht" ist kein Wunsch; „Rücklicht" bleibt eine Last')

  // 8 Versorgungsplatine: Schutz und Betriebs-LED brauchen keinen Controller; +5 V kommen immer an einen Anschluss
  const fs = flow('5-V-Spannungsregler von 12 V mit Sicherung')
  ok(fs.asked.length === 0 && fs.req.mcu === 'none' && fs.req.rails.join() === '5' && fs.ids.join() === 'pwr_in,protect,revpol_z,buck5v,j_out', `Regler mit Sicherung: reine Versorgungsplatine ohne 3,3 V (${fs.ids.join(', ')})`)
  const fl = flow('5-V-Regler von 12 V mit einer Status-LED', { mcu: 'Nein, ohne Mikrocontroller' })
  ok(fl.asked.join() === 'mcu' && fl.req.rails.join() === '5' && !fl.ids.some(i => /3v3/.test(i)) && fl.ids.includes('j_ctrl1') && fl.ids.includes('j_out') && fl.cov.complete, `Regler mit Status-LED, Antwort „ohne Mikrocontroller": keine 3,3 V, +5 V an der Klemme (${fl.ids.join(', ')})`)
  const fe = flow('5-V-Regler von 12 V mit einer Status-LED, ohne Mikrocontroller')
  ok(fe.req.rails.join() === '5' && fe.ids.includes('j_out') && /5V/.test(fe.plan.blocks.find(b => b.block.id === 'j_out')!.block.descr) && !/3V3/.test(fe.plan.blocks.find(b => b.block.id === 'j_out')!.block.descr), 'ausdrücklich ohne Mikrocontroller: die +5 V liegen auf j_out')
  const ft = flow('5-V-Regler von 12 V mit Taster', { mcu: 'Ja, ESP32-S3' })
  ok(ft.asked.join() === 'mcu' && ft.req.mcu === 'esp32s3' && ft.req.rails.includes(3.3) && ft.ids.includes('esp32s3'), 'Gegenprobe: Taster braucht Steuerung – es wird gefragt, „Ja" baut den ESP32 mit 3,3 V')
  ok(!coverage(fe.req, fe.ids.filter(i => i !== 'j_out')).complete && coverage(fe.req, fe.ids.filter(i => i !== 'j_out')).open.some(o => /^5-V-Versorgung .*kein Anschluss/.test(o)), 'Abdeckung: 5-V-Regler ohne Anschluss nach außen zählt ohne Mikrocontroller nicht')
  const led12 = flow('2 Status-LEDs ohne Mikrocontroller, 12 V Netzteil')
  ok(led12.req.rails.includes(3.3) && !led12.ids.includes('j_out'), 'Gegenprobe: kein Regler-Auftrag – Vorgabe 3,3 V bleibt, keine Ausgangsklemme')

  // 10 Modell-Eintrag gegen den Auftrag: Verneintes und bewusst Ausgenommenes kommt nicht zurück
  ok(mergeMissing(undefined, ['Display: kein Display im Baukasten'], 'ESP32 mit Relais, ohne Display').length === 0 && mergeMissing(undefined, ['OLED-Display: nicht im Baukasten'], 'ESP32 mit OLED über I2C').length === 0, 'Modell meldet Display trotz „ohne Display" bzw. I²C-OLED: verworfen')
  ok(mergeMissing(undefined, ['Kamera: fehlt', 'Echtzeituhr: fehlt'], 'ESP32 mit 2 LEDs, keine Kamera, keine Echtzeituhr').length === 0, 'verneinte Stichworte des Modells (auch unbekannte): verworfen')
  const mk = mergeMissing(undefined, ['Display: fehlt', 'Ethernet: fehlt'], 'ESP32 mit Anzeige und Netzwerkanschluss per Kabel')
  ok(mk.length === 2 && mk[0].startsWith('Display: Dieser Displayanschluss') && mk[1].startsWith('Ethernet/LAN'), 'Gegenprobe: was der Auftrag in anderen Worten verlangt, bleibt (Satz des Parsers)')

  // 13 Zielgerät ist kein Controller auf der Platine
  for (const t of ['Spannungsregler 12 V auf 5 V für Raspberry Pi', 'Lüftersteuerung für den Raspberry Pi, 5 V USB', '5-V-Versorgung für einen Arduino Uno aus 12 V, Spannungsregler', 'ESP32 mit UART zum Arduino Nano, USB-C'])
    ok(!P(t).req.missing, `Zielgerät: kein „Anderer Mikrocontroller" – „${t}" (${lbl(t)})`)
  const rp = flow('Spannungsregler 12 V auf 5 V für Raspberry Pi')
  ok(rp.plan.blocking.length === 0 && rp.ids.join() === 'pwr_in,tvs,revpol_z,buck5v,j_out' && rp.cov.complete, `5 V für den Raspberry Pi: baubar (${rp.ids.join(', ')})`)
  ok(!P('Relaisplatine für Arduino Uno, 12 V').known.includes('mcu'), 'Zielgerät „für Arduino" entscheidet den Mikrocontroller nicht (wird gefragt)')
  // der Controller auf der Platine steht jetzt im Feld mcu (Katalog) und hält über die Prüfung an, nicht mehr als „fehlt"-Satz
  const mcuOf = (t: string) => P(t).req.mcu
  ok(mcuOf('Platine mit Raspberry Pi Pico und 2 LEDs') === 'pico' && mcuOf('Programmieradapter für ATmega328') === 'atmega328' && mcuOf('Platine mit STM32F4 und 2 LEDs') === 'stm32' && lbl('Platine mit Raspberry Pi und 2 Relais') === 'Raspberry Pi' && lbl('HAT für den Raspberry Pi mit 2 Relais') === 'Aufsteckplatine (Shield, HAT)'
    && !planDesign(P('Platine mit Raspberry Pi Pico und 2 LEDs').req).blocking.some(b => b.startsWith('Mikrocontroller ')) && planDesign(P('Platine mit STM32F4 und 2 LEDs').req).blocking.some(b => b.startsWith('Mikrocontroller ')),
    `Gegenprobe: Controller auf der Platine steht im Feld mcu (Pico baubar, STM32 hält an), Raspberry Pi als Steuerung und Aufsteckplatine halten an (${[mcuOf('Platine mit Raspberry Pi Pico und 2 LEDs'), mcuOf('Programmieradapter für ATmega328'), lbl('Platine mit Raspberry Pi und 2 Relais'), lbl('HAT für den Raspberry Pi mit 2 Relais')].join(' / ')})`)
  ok(!P('Die Platine hat für jeden Kanal ein Relais, ESP32, 12 V').req.missing, 'Gegenprobe: „hat für" als Verb ist keine Aufsteckplatine')
}

console.log('Dimmer, Schaltseite, PWM, Controller-Wahl und eigene Antworten')
{
  // Seit Arbeitspaket C gibt es den High-Side-Schalter (LOAD_SWITCH.high = true). Die Abläufe „Schaltseite/Strom nicht baubar →
  // Rückfrage, Wunsch bleibt vermerkt" gelten weiter für einen Baukasten ohne diesen Baustein und werden hier mit
  // ausgeschaltetem Schalter geprüft; was der Dimmer-Auftrag jetzt wirklich ergibt, steht im Abschnitt darunter.
  LOAD_SWITCH.high = false
  const P = (t: string) => parseRequirements(t)
  // Rückmeldung des Nutzers: Der Auftrag wird vollständig verstanden – Controller, 4 Kanäle, 6 A, Plus schalten, PWM, 12 V DC
  // 8 A: seit dem Schalter im TO-252 (bis 6,5 A) wären 6 A am Minus baubar
  const T = 'pwm dimmer per esp8266, 4 unabhängige kanäle, max 8A pro strang. eine gemeinsame masse, 12V dc'
  const d = P(T)
  ok(d.req.mcu === 'esp8266' && d.req.features.join() === 'load' && d.req.counts.load === 4 && d.req.loadCurrent === 8 && d.req.switchSide === 'high' && d.req.pwm === true
    && d.req.power.source === 'dc' && d.req.power.vMin === 10.8 && d.req.power.vMax === 13.2 && !d.req.missing,
    `Dimmer-Auftrag ganz verstanden (${d.req.mcu}, ${d.req.counts.load} × ${d.req.loadCurrent} A, ${d.req.switchSide}, pwm ${d.req.pwm}, ${d.req.power.vMin}–${d.req.power.vMax} V)`)
  ok(['mcu', 'counts.load', 'loadCurrent', 'switchSide', 'pwm', 'power'].every(k => d.known.includes(k)), 'alle Angaben gelten als bekannt – die Stromfrage „bis 3 A" kommt nicht mehr')
  const dq = openQuestions(d.req, d.known)
  // seit Arbeitspaket B gibt es den ESP8266 als Baustein: Es bleiben nur die beiden Sperren zur Last
  ok(dq.map(q => q.field).join() === 'switchSideAlt' && !dq.some(q => q.field === 'loadCurrent'), `Rückfragen nur zu dem, was nicht baubar ist (${dq.map(q => q.field).join(', ')})`)
  const dblk = planDesign(d.req).blocking
  ok(dblk.length === 2 && !dblk.some(b => b.startsWith('Mikrocontroller ')) && dblk.some(b => b.startsWith('Laststrom 8 A')) && dblk.some(b => b.startsWith('Plus schalten')), `ehrlich blockiert: 8 A, High-Side – der ESP8266 selbst ist baubar (${dblk.map(b => b.slice(0, 24)).join(' | ')})`)
  // derselbe Auftrag mit einem Controller, den es weiterhin nicht gibt: drei Sperren, Ersatzfrage mit der echten Auswahl
  const ds = P(T.replace('esp8266', 'stm32f4'))
  const sq = openQuestions(ds.req, ds.known), sblk = planDesign(ds.req).blocking
  ok(ds.req.mcu === 'stm32' && sq.map(q => q.field).join() === 'mcuAlt,switchSideAlt' && sblk.length === 3 && sblk.some(b => b.startsWith('Mikrocontroller STM32') && /Verfügbar: ESP32-S3, .*ESP8266.*ATmega328P/.test(b)),
    `nicht baubarer Controller (STM32): ehrlich blockiert, Auswahl nennt die echten Bausteine (${sblk.map(b => b.slice(0, 24)).join(' | ')})`)
  ok(sq.find(q => q.field === 'mcuAlt')!.options.includes('ESP8266 stattdessen') && sq.find(q => q.field === 'mcuAlt')!.options.includes('ATmega328P stattdessen'), 'Ersatzfrage bietet alle baubaren Controller an')
  ok(!dblk.some(b => /STM32|ATmega|RP2040/.test(b)), 'Sperrsätze nennen keine Controller, die es nicht gibt, als wären sie eine Auswahl')

  // weitere Formulierungen: [Text, Lasten, Strom, Schaltseite, PWM]
  const cases: [string, number, number | undefined, 'low' | 'high' | undefined, boolean][] = [
    ['4-Kanal-Dimmer für LED-Streifen, je 2 A, 24 V Netzteil, ESP32', 4, 2, undefined, true],
    ['LED-Dimmer mit 3 Strängen je 1,5 A, 12 V, WLAN', 3, 1.5, undefined, true],
    ['Dimmer für 2 LED-Stränge bis 2 A, gemeinsames Plus, 24 V', 2, 2, 'low', true],
    ['ESP32 schaltet 4 Ventile high-side mit P-Kanal-MOSFET, 24 V, je 0,5 A', 4, 0.5, 'high', false],
    ['6 PWM-Ausgänge je 500 mA für LED-Leisten, 12 V, ESP32', 6, 0.5, undefined, true],
    ['Lüftersteuerung mit PWM, 2 Lüfter 12 V je 0,3 A, ESP32', 2, 0.3, undefined, true],
    ['ESP32, 3 Lasten, Plus geschaltet, max. 1 A pro Kanal, 12 V', 3, 1, 'high', false],
    ['RGB-Controller ESP32 3 Kanäle low-side N-Kanal je 2A 12V', 3, 2, 'low', false],
    ['Dimmer mit Wemos D1 mini, 2 Kanäle, 5 A pro Kanal, 12 V DC', 2, 5, undefined, true],
    ['ESP32 mit 2 Relais, 24 V', 2, 0.2, undefined, false],
    ['ESP32 mit 3 Status-LEDs und LED-Dimmer 2 Kanäle je 1 A, 12 V', 2, 1, undefined, true]
  ]
  for (const [t, n, a, side, pwm] of cases) {
    const r = P(t).req
    ok(r.counts.load === n && r.loadCurrent === a && r.switchSide === side && !!r.pwm === pwm, `„${t}" → ${r.counts.load} Lasten, ${r.loadCurrent ?? '–'} A, ${r.switchSide ?? 'ohne Angabe'}, PWM ${!!r.pwm}`)
  }
  ok(P('LED-Dimmer mit 3 Strängen je 1,5 A, 12 V, WLAN').req.counts.led === 0 && P('ESP32 mit 3 Status-LEDs und LED-Dimmer 2 Kanäle je 1 A, 12 V').req.counts.led === 3, '„LED-Dimmer"/„LED-Stränge" sind keine Status-LEDs; echte Status-LEDs daneben zählen')
  ok(!P('ESP32 mit CAN und 2 LEDs, 24 V').req.pwm && P('ESP32 mit CAN und 2 LEDs, 24 V').req.switchSide === undefined && !P('Motorsteuerung 2 DC-Motoren 6 V mit PWM, ESP32').req.features.includes('load'), 'Gegenprobe: ohne Last weder Schaltseite noch PWM-Lastausgang')
  ok(P('kein STM32, lieber ESP32, 2 LEDs, USB').req.mcu === 'esp32s3' && P('ESP32-S3 mit 2 LEDs, USB').req.mcu === 'esp32s3' && P('Platine mit ESP32-WROOM-32E und 4 Tastern, USB-C').req.mcu === 'esp32wroom32' && P('ESP32 mit UART zum Arduino Nano, USB-C').req.mcu === 'esp32s3',
    'Controller: Verneintes und Zielgeräte zählen nicht, „ESP32" allgemein bleibt die Vorgabe, WROOM-32E ist ein eigener Controller')

  // Antworten: Controller wählbar, eigene Antwort wird gelesen, Unverständliches ehrlich gemeldet
  const a1 = applyAnswerEx(ds.req, 'mcuAlt', 'ESP32-S3 stattdessen')
  ok(a1.understood && a1.req.mcu === 'esp32s3' && a1.req.mcuWish === 'stm32', 'Ersatzfrage: „ESP32-S3 stattdessen" übernommen, der Wunsch STM32 bleibt vermerkt')
  const a2 = applyAnswerEx(ds.req, 'mcuAlt', 'STM32F4')
  ok(!a2.understood && a2.req.mcu === 'stm32' && /STM32 gibt es im Baukasten noch nicht.*ESP32-S3/.test(a2.note ?? ''), `eigene Antwort „STM32": nicht still ersetzt, ehrlich gemeldet (${a2.note})`)
  const a2b = applyAnswerEx(ds.req, 'mcuAlt', 'ESP8266'), a2c = applyAnswerEx(ds.req, 'mcuAlt', 'Raspberry Pi Pico W stattdessen')
  ok(a2b.understood && a2b.req.mcu === 'esp8266' && a2b.req.mcuWish === 'stm32' && a2c.understood && a2c.req.mcu === 'picow', 'eigene Antwort „ESP8266" und die Auswahl „Raspberry Pi Pico W stattdessen" werden übernommen')
  const a3 = applyAnswerEx(ds.req, 'mcuAlt', 'Ohne Mikrocontroller')
  ok(a3.understood && a3.req.mcu === 'none' && a3.req.mcuWish === 'stm32', '„Ohne Mikrocontroller" übernommen')
  const a4 = applyAnswerEx(ds.req, 'mcuAlt', 'nimm halt irgendwas')
  ok(!a4.understood && a4.req.mcu === 'stm32' && /kenne ich nicht als Mikrocontroller/.test(a4.note ?? ''), 'unverständliche Antwort: nichts geändert, mit Begründung')
  const noMcu = P('Platine mit 2 Relais, 24 V')
  const a5 = applyAnswerEx(noMcu.req, 'mcu', 'stm32f4')
  ok(a5.understood && a5.req.mcu === 'stm32' && /noch nicht/.test(a5.note ?? '') && openQuestions(a5.req, [...noMcu.known, 'mcu']).some(q => q.field === 'mcuAlt'), 'Frage nach dem Mikrocontroller, eigene Antwort „stm32": übernommen als Wunsch, danach Ersatzfrage statt stillem ESP32-S3')
  const a6 = applyAnswerEx(noMcu.req, 'mcu', 'esp8266')
  ok(a6.understood && a6.req.mcu === 'esp8266' && !a6.note && !openQuestions(a6.req, [...noMcu.known, 'mcu']).some(q => q.field === 'mcuAlt'), 'eigene Antwort „esp8266": baubar, ohne Ersatzfrage')
  ok(applyAnswerEx(noMcu.req, 'mcu', 'Ja, ESP32-S3').req.mcu === 'esp32s3' && applyAnswerEx(noMcu.req, 'mcu', 'kein ESP8266, nimm den ESP32-S3').req.mcu === 'esp32s3' && applyAnswerEx(noMcu.req, 'mcu', 'Nein').req.mcu === 'none', 'Mikrocontroller: Ja / verneinter anderer / Nein')
  const s1 = applyAnswerEx(d.req, 'switchSideAlt', 'Ja, Minus schalten (Low-Side)'), s2 = applyAnswerEx(d.req, 'switchSideAlt', 'Nein, es muss Plus sein (nicht baubar)'), s3 = applyAnswerEx(d.req, 'switchSideAlt', 'N-Channel MOSFET (DPAK)')
  ok(s1.understood && s1.req.switchSide === 'low' && s1.req.switchWish === 'high' && s2.understood && s2.req.switchSide === 'high' && s3.understood && s3.req.switchSide === 'low', 'Schaltseite: Ja → Low-Side (Wunsch bleibt vermerkt), Nein → bleibt Plus, eigene Antwort „N-Channel MOSFET" → Low-Side')
  const c1 = applyAnswerEx(d.req, 'loadCurrent', 'bis 3 A'), c2 = applyAnswerEx(d.req, 'loadCurrent', 'weiß nicht')
  ok(c1.understood && c1.req.loadCurrent === 3 && c1.req.loadCurrentWish === 8 && !c2.understood && c2.req.loadCurrent === 8, 'Strom: „bis 3 A" übernommen (8 A bleiben als Wunsch vermerkt), „weiß nicht" ändert nichts')
  // alles entschieden: baubar, und die Abdeckung sagt ehrlich, was vom Wunsch nicht umgesetzt ist
  let r = ds.req
  for (const [f, a] of [['mcuAlt', 'ESP32-S3 stattdessen'], ['switchSideAlt', 'Ja, Minus schalten (Low-Side)'], ['loadCurrent', 'bis 3 A']] as const) r = applyAnswerEx(r, f, a).req
  const pl = planDesign(r), cov = coverage(r, pl.blocks.map(b => b.block.id))
  ok(pl.blocking.length === 0 && pl.blocks.filter(b => b.block.id === 'lowside').length === 4 && !cov.complete && cov.open.some(o => /STM32.*ersetzt durch ESP32-S3/.test(o)) && cov.open.some(o => /High-Side/.test(o)) && cov.open.some(o => /^8 A je Lastausgang/.test(o)),
    `nach drei Entscheidungen baubar; Abdeckung nennt die ersetzten Wünsche (${cov.text})`)
  // der Auftrag des Nutzers mit dem ESP8266: nach zwei Entscheidungen baubar, die vier PWM-Ausgänge liegen auf PWM-fähigen Pins
  let r8 = d.req
  for (const [f, a] of [['switchSideAlt', 'Ja, Minus schalten (Low-Side)'], ['loadCurrent', 'bis 3 A']] as const) r8 = applyAnswerEx(r8, f, a).req
  const p8 = planDesign(r8), c8 = coverage(r8, p8.blocks.map(b => b.block.id)), g8 = p8.decisions.find(x => x.topic === 'GPIO-Belegung')?.choice ?? ''
  ok(p8.blocking.length === 0 && p8.blocks.some(b => b.block.id === 'esp8266') && p8.blocks.filter(b => b.block.id === 'lowside').length === 4 && !c8.open.some(o => /ersetzt durch/.test(o)) && g8 === 'LOAD1 → GPIO4, LOAD2 → GPIO5, LOAD3 → GPIO12, LOAD4 → GPIO13',
    `Dimmer mit dem gewünschten ESP8266 baubar, kein Ersatz-Controller (${g8})`)
  ok(validateRequirements({ ...r, loadCurrent: 2 }).some(w => w.startsWith('PWM-Dimmen')) && lowsideFet(r.power.vMax, 3).type === 'IRLR3636', 'PWM bis 2 A direkt vom GPIO (darüber sitzt seit der Temperaturauswahl ein Gate-Treiber davor): Hinweis, dass Schaltverluste nicht nachgerechnet sind')
  // Rückfrage zur Sperre mit echten Alternativen
  const bq = sblk.map(b => blockQuestion(ds.req, b))
  ok(bq.every(q => !!q) && bq.map(q => q!.field).sort().join() === 'loadCurrent,mcuAlt,switchSideAlt' && bq.find(q => q!.field === 'loadCurrent')!.options[0] === 'bis 6,5 A', 'jede der drei Sperren hat eine Rückfrage mit Antworten, die wirklich baubar sind')
  ok(dblk.map(b => blockQuestion(d.req, b)?.field).sort().join() === 'loadCurrent,switchSideAlt', 'ESP8266-Auftrag: zwei Sperren, zwei Rückfragen')
  // Modell-JSON: Controller-Kennung aus dem Katalog, Schaltseite und PWM bleiben erhalten
  const co = coerceRequirements({ mcu: 'ESP-12F', switchSide: 'high', pwm: true, features: ['load'], counts: { led: 0, load: 2, motor: 0 } }, defaultRequirements('x'))
  ok(co.mcu === 'esp8266' && co.switchSide === 'high' && co.pwm === true && coerceRequirements({ mcu: 'esp32' }, defaultRequirements('x')).mcu === 'esp32s3' && coerceRequirements({ mcu: 'quatsch' }, defaultRequirements('x')).mcu === 'esp32s3', 'coerce: „ESP-12F" → esp8266, „esp32" → Vorgabe, Unbekanntes → Vorgabe')
  const en = (REQUIREMENTS_SCHEMA as { properties: { mcu: { enum: string[] } } }).properties.mcu.enum
  ok(en.includes('esp32s3') && en.includes('esp8266') && en.includes('none'), 'Schema: mcu ist eine Kennung aus dem Katalog')
  // alte Projekte/Anforderungen ('esp32s3' | 'none') bleiben gültig
  ok(planDesign({ ...defaultRequirements('alt'), mcu: 'esp32s3' }).blocking.length === 0 && planDesign({ ...defaultRequirements('alt'), mcu: 'none', rails: [5], power: { source: 'dc', vMin: 10.8, vMax: 13.2 } }).blocking.length === 0, 'bisherige Werte esp32s3/none planen wie zuvor')
  // Schaltseite wird gefragt, sobald es beide Bausteine gibt (Schalter LOAD_SWITCH.high – hier nur die Frage geprüft)
  LOAD_SWITCH.high = true
  const both = P('ESP32 mit 2 Ventilen je 1 A, 24 V')
  ok(openQuestions(both.req, both.known).some(q => q.field === 'switchSide' && q.options.length === 2) && !openQuestions(d.req, d.known).some(q => q.field === 'switchSideAlt'), 'mit High-Side-Baustein: Schaltseite wird gefragt, wenn der Auftrag sie nicht nennt; ein genannter Wunsch wird nicht mehr in Frage gestellt')
}

// ---------- Arbeitspaket C: High-Side/PWM-Lastausgang, Versorgungsbaum, Spannungsteiler, Wechselspannung ----------
console.log('High-Side-Lastausgang, Versorgungsbaum, Spannungsteiler, Wechselspannung')
{
  LOAD_SWITCH.high = true
  const P = (t: string) => parseRequirements(t)
  // der Auftrag des Nutzers: ohne Rückfrage und ohne Sperre baubar – ESP8266, 4 × High-Side mit PWM, 6 A je Ausgang
  const d = P('pwm dimmer per esp8266, 4 unabhängige kanäle, max 6A pro strang. eine gemeinsame masse, 12V dc')
  const dp = planDesign(d.req), dl = dp.decisions.find(x => x.topic === 'Lastausgänge')!
  ok(openQuestions(d.req, d.known).length === 0 && dp.blocking.length === 0 && dp.blocks.filter(b => b.block.id === 'highside').length === 4 && has(dp, 'esp8266') && !has(dp, 'lowside'),
    `Dimmer-Auftrag: keine Rückfrage, keine Sperre, 4 High-Side-Schalter am ESP8266 (${dp.blocking.join(' | ') || 'baubar'})`)
  ok(coverage(d.req, dp.blocks.map(b => b.block.id)).complete, 'Dimmer-Auftrag ganz abgedeckt (kein ersetzter Wunsch)')
  // Auslegung nachgerechnet: 6² A² × 8,1 mΩ × 1,5 = 0,437 W Leitverlust; Erwärmung = Verlust × Wärmewiderstand für die Kühlfläche des Layouts
  // (rund 1,5 cm² → 75 K/W angenommen statt 50 K/W auf 6,5 cm² – das Layout legt keine 6,5 cm² an)
  const hd = highSideDesign(10.8, 13.2, 6, true)
  ok(hd.kind === 'driver' && Math.abs(hd.rds - 0.0081) < 1e-9 && Math.abs(hd.pCond - 36 * 0.0081 * 1.5) < 1e-9 && Math.abs(hd.dT - hd.pTot * pfetRth()) < 1e-9 && pfetRth() === 75 && pfetRth(6.45) === PFET.rthJA && pfetRth(0.3) === 80 && hd.pSw > 0 && hd.pSw < hd.pCond && hd.dT < 40 && hd.fMax >= 1000 && !hd.problems.length,
    `6 A an 12 V mit PWM: RDS(on) 8,1 mΩ, ${hd.pCond.toFixed(3)} W Leit- + ${hd.pSw.toFixed(3)} W Schaltverlust, ${hd.dT.toFixed(1)} K, PWM bis ${hd.fMax} Hz`)
  ok(/SUD50P04-08/.test(dl.choice) && /MCP1415/.test(dl.choice) && /Freilaufdiode B560C \(wegen PWM/.test(dl.choice) && /Pufferkondensator 470µF\/25V an VIN,/.test(dl.choice) && /75 K\/W \(Annahme/.test(dl.why) && /8,1 mΩ/.test(dl.why) && /= 0,44 W Leitverlust/.test(dl.why) && /Schaltverlust bei 1000 Hz/.test(dl.why) && /K über die Umgebung/.test(dl.why) && /Hz sinnvoll/.test(dl.why) && /ESP8266/.test(dl.why),
    'Entscheidung „Lastausgänge" nennt MOSFET, Treiber, Freilaufdiode und Pufferkondensator (PWM), RDS(on), Verlustleistung, Erwärmung, PWM-Grenze und den PWM-Hinweis des Controllers')
  // PWM: Pufferkondensator an der Lastversorgung, hinter dem Verpolschutz
  const capB = dp.blocks.find(b => b.block.id === 'loadcap'), supD = dp.decisions.find(x => x.topic === 'Versorgung')!
  ok(!!capB && capB.rename.V_LOAD === 'VIN' && capB.block.parts[0].value === '470µF/25V' && !!capB.block.parts[0].lcsc && dl.risks.some(t => /Pufferkondensator/.test(t) && /Richtwert/.test(t)), 'Pufferkondensator 470 µF/25 V an VIN (Richtwert, mit LCSC-Nummer)')
  const revB = dp.blocks.find(b => b.block.id === 'revpol_z')!.block
  ok(revB.parts.filter(p => p.value === 'SUD50P04-08').length === 4 && /4 × SUD50P04-08/.test(supD.choice) && /auch vor den Lastausgängen/.test(supD.why) && !dp.warnings.concat(dl.risks, supD.risks).some(t => /vor dem Verpolschutz angeschlossen/.test(t)), 'Verpolschutz trägt den ganzen Strom: 4 MOSFETs parallel, alle Lasten dahinter')
  ok(dp.warnings.some(t => /^Große Ströme: VIN_RAW bis 24,18 A|^Große Ströme: VIN bis 24,18 A/.test(t)), '24 A brauchen Kupferflächen: gesagt')
  const hb = dp.blocks.find(b => b.block.id === 'highside')!
  ok(hb.block.parts.some(p => p.key === 'Q' && p.value === 'SUD50P04-08' && /TO-252/.test(p.footprint)) && hb.block.parts.some(p => p.key === 'U' && p.value === 'MCP1415') && hb.block.parts.some(p => p.key === 'D' && p.value === 'B560C') // bei 6 A und halbem Tastgrad 1,65 W: im SMA der SS56 zu heiß
    && hb.rename.V_LOAD === 'VIN' && hb.block.parts.some(p => p.key === 'DV' && p.value === 'BZT52C18') && hb.block.parts.some(p => p.key === 'DZ' && p.value === 'BZT52C18') && hb.rename.LOAD_P === 'LOAD1_P',
    'Baustein: P-MOSFET im TO-252 mit Gate-Treiber, Freilaufdiode auch bei LED-Last (PWM: Abschaltspitze der Zuleitung); Z-Dioden schützen Treiber und Gate beim Stoß')
  ok(dp.netCurrents.VIN_RAW === 24.18 && dp.netCurrents.VIN === 24.18 && dp.netCurrents.LOAD1_P === 6 && dp.netCurrents.GND === 24.18, `Strombilanz: 4 × 6 A + Logik am Eingang, alles über den Verpolschutz (${JSON.stringify(dp.netCurrents)})`)
  const jin = dp.blocks.find(b => b.block.id === 'pwr_in')!.block, jl = dp.blocks.find(b => b.block.id === 'j_load1')!.block
  ok(/MKDS-3-4-5\.08/.test(jin.parts[0].footprint) && jin.nets.find(n => n.name === 'GND')!.pins.length === 2 && /MKDS-1,5-2-5\.08/.test(jl.parts[0].footprint) && jl.nets.map(n => n.name).join() === 'LOAD1_P,GND',
    'Klemmen nach Strom: Eingang 24,5 A über MKDS 3 mit doppeltem Plus und doppelter Masse, Last 6 A über MKDS 1,5 (geschaltetes Plus / Masse)')
  ok(terminalFor(6).series === 'MKDS-1,5' && terminalFor(10.8).series === 'MKDS-1,5' && terminalFor(11).series === 'MKDS-3' && terminalFor(30).series === 'MKDS-3', 'terminalFor: bis 10,8 A (80 % von 13,5 A) MKDS 1,5, darüber MKDS 3')
  ok(dp.gpio.filter(g => /^LOAD\d$/.test(g.signal)).length === 4, 'vier PWM-Signale auf Pins des ESP8266 gelegt')
  // Versorgungsbaum: Quelle → Schienen → Verbraucher, mit Bereich, Strom und Herkunft
  const tree = dp.supply, rails = supplyRails(tree)
  ok(/Schraubklemme: 10,8–13,2 V Gleichspannung \(Nennwert 12 V\)/.test(tree.source) && /Angenommen ist Gleichspannung/.test(tree.source) && rails.map(r => r.net).join() === 'VIN_RAW,VIN,+3V3'
    && rails[0].amps === 24.18 && /Verpolschutz/.test(rails[1].from) && /AP63200 aus VIN/.test(rails[2].from) && rails[2].vMin === 3.3 && rails[2].users.some(u => /ESP8266/.test(u)) && tree.lines.length === 4,
    `Versorgungsbaum: ${tree.lines.slice(1).map(l => l.trim().split(' – ')[0]).join(' → ')}`)
  const tu = planDesign(P('USB-C betriebene LED-Anzeige mit ESP32 und I2C Sensor').req).supply
  ok(/^USB: 5 V Gleichspannung/.test(tu.source) && supplyRails(tu).some(r => r.net === 'VBUS') && supplyRails(tu).some(r => r.net === '+3V3' && /aus (VBUS|\+5V)/.test(r.from)), 'Versorgungsbaum bei USB: VBUS → 3,3 V')
  // High-Side ohne PWM: NPN-Pegelwandler; induktive Last bekommt die Freilaufdiode nach Strom; über 16 V mit Z-Diode
  const v = planDesign(P('ESP32 schaltet 4 Magnetventile 12 V je 2 A, Plus schalten').req), vb = v.blocks.find(b => b.block.id === 'highside')!.block
  ok(v.blocking.length === 0 && vb.parts.some(p => p.key === 'T' && p.value === 'MMBT3904') && !vb.parts.some(p => p.key === 'U') && vb.parts.some(p => p.key === 'D' && p.value === 'SS34' && p.lcsc === 'C8678'),
    'Ventile (induktiv, 2 A) am Plus geschaltet: NPN-Pegelwandler, Freilaufdiode SS34')
  const l24 = planDesign(P('ESP32 schaltet 2 Lampen 24 V je 4 A, High-Side').req), lb = l24.blocks.find(b => b.block.id === 'highside')!.block
  ok(l24.blocking.length === 0 && lb.parts.some(p => p.key === 'DZ' && p.value === 'BZT52C10') && lb.parts.some(p => p.key === 'R4' && /1206/.test(p.footprint)) && !lb.parts.some(p => p.key === 'D'),
    '24 V, Lampen: Z-Diode 10 V am Gate (UGS ±20 V), Vorwiderstand 1206, keine Freilaufdiode')
  // PWM am High-Side-Schalter über 16 V: ehrlich gesperrt (Gate-Treiber bis 18 V), mit Begründung
  const p24 = planDesign(P('ESP32 dimmt 2 LED-Streifen 24 V je 2 A per PWM, gemeinsame Masse').req)
  ok(p24.blocking.some(b => /^Plus schalten \(High-Side\): PWM am High-Side-Schalter geht nur bis 16 V/.test(b)), `PWM + High-Side an 24 V: gesperrt mit Grund (${p24.blocking.map(b => b.slice(0, 60)).join(' | ')})`)
  // Grenzen aus der Erwärmung gerechnet, nicht geschätzt
  const m12 = highSideMaxAmps(10.8, 13.2, false), m12p = highSideMaxAmps(10.8, 13.2, true)
  ok(m12 >= 6 && m12 <= 8 && m12p >= 6 && m12p <= m12 && highSideDesign(10.8, 13.2, m12 + 0.5, false).dT > 40 && highSideMaxAmps(3, 4.2, false) === 0, `Grenzstrom High-Side an 12 V: ${m12} A, mit PWM ${m12p} A (40 K Erwärmung); an 3–4,2 V gar nicht`)
  const big = planDesign({ ...d.req, loadCurrent: 12 })
  ok(big.blocking.some(b => /^Laststrom 12 A je Ausgang/.test(b) && /höchstens/.test(b)), '12 A je Ausgang: gesperrt mit dem gerechneten Höchstwert')
  // Low-Side: Freilaufdiode nur bei induktiver oder unbekannter Last
  ok(loadKind('4 LED-Streifen dimmen') === 'resistive' && loadKind('2 Relais und LED-Streifen') === 'inductive' && loadKind('3 Lastausgänge') === 'unknown' && loadKind('Pumpe 12 V') === 'inductive', 'Lastart aus dem Text: LED ohmsch, Relais/Pumpe induktiv, sonst unbekannt')
  ok(flybackDiode(0.5).type === 'SS14' && flybackDiode(2).type === 'SS34' && flybackDiode(4).type === 'SS56', 'Freilaufdiode nach Strom: SS14 bis 1 A, SS34 bis 3 A, SS56 darüber')
  const led = planDesign(P('ESP32 dimmt 2 LED-Streifen 12 V je 1 A per PWM, Minus schalten').req), rel = planDesign(P('ESP32 mit 2 Relais, 24 V').req)
  const ledOn = planDesign(P('ESP32 schaltet 2 LED-Streifen 12 V je 1 A, Minus schalten').req)
  ok(ledOn.blocks.filter(b => b.block.id === 'lowside').length === 2 && ledOn.blocks.filter(b => b.block.id === 'lowside').every(b => !b.block.parts.some(p => p.key === 'D')) && !ledOn.blocks.some(b => b.block.id === 'loadcap')
    && rel.blocks.filter(b => b.block.id === 'lowside').every(b => b.block.parts.some(p => p.key === 'D' && p.value === 'SS16') && b.block.parts.some(p => p.key === 'Q' && p.value === 'SSM3K2615R')),
    'Low-Side: LED-Streifen nur geschaltet ohne Freilaufdiode und ohne Pufferkondensator, Relais an 24 V mit SS16 und SSM3K2615R (60 V)')
  // mit PWM bekommt auch die ohmsche Last eine Freilaufdiode (Zuleitungsinduktivität) und die Lastversorgung einen Elko
  const ledDec = led.decisions.find(x => x.topic === 'Lastausgänge')!
  ok(led.blocks.filter(b => b.block.id === 'lowside').every(b => b.block.parts.some(p => p.key === 'D' && p.value === 'SS14')) && led.blocks.filter(b => b.block.id === 'loadcap').length === 1
    && /wegen PWM/.test(ledDec.choice) && /Pufferkondensator/.test(ledDec.choice) && /Abschaltspitze der Zuleitung/.test(ledDec.why) && !/entstehen nur/.test(ledDec.why),
    'Low-Side mit PWM: LED-Streifen mit Freilaufdiode SS14 und Pufferkondensator; Text ohne „nur"')
  // Spannungsteiler: aus der echten Eingangsspannung (höchster Wert + 15 %) und der Grenze des Analogeingangs gerechnet
  for (const mcu of ['esp32s3', 'esp8266']) for (const [source, vMin, vMax] of [['usb', 4.75, 5.25], ['dc', 10.8, 13.2], ['dc', 21.6, 26.4]] as const) {
    const req: Requirements = { ...defaultRequirements('teiler'), mcu, power: { source, vMin, vMax }, extras: ['vsense'] }
    const pl = planDesign(req), vs = pl.blocks.find(b => b.block.id === 'vsense')!, dec = pl.decisions.find(x => x.topic === 'Spannungsmessung')!, vd = vsenseDesign(req)
    const kOhm = (s: string) => { const m = /^([\d.]+)(k?)(\d*)$/.exec(s)!; return m[2] ? +(m[1] + '.' + (m[3] || '0')) * 1000 : +m[1] }
    const rs = vs.block.parts.filter(p => p.symbol === 'Device:R').map(p => kOhm(p.value)).sort((a, b) => b - a)
    const lim = Math.min(2.5, controllerById(mcu)!.spec!.adc.vMax), pin = vMax * 1.15 * rs[1] / (rs[0] + rs[1])
    ok(rs.length === 2 && rs[0] === vd.r1 && rs[1] === vd.r2 && pin <= lim + 1e-9 && pin > lim * 0.5 && vs.rename.VMEAS === vd.net && vd.net === (source === 'usb' ? 'VBUS' : 'VIN')
      && dec.why.includes(`Gemessen wird ${vd.net}`) && dec.why.includes(`Ausgelegt ist der Teiler auf ${String(Math.round(vMax * 1.15 * 10) / 10).replace('.', ',')} V`) && /R1 = 100 kΩ/.test(dec.why) && /Am Pin liegen damit/.test(dec.why),
      `Teiler ${mcu} an ${vMin}–${vMax} V: 100 kΩ / ${rs[1]} Ω → ${pin.toFixed(2)} V am Pin bei ${(vMax * 1.15).toFixed(1)} V (Grenze ${lim} V), misst ${vd.net}`)
  }
  // Wechselspannung am Eingang: erkannt, nachgefragt, nie still als Gleichspannung gebaut
  const ac = P('Dimmer mit ESP32, 2 Kanäle je 1 A, 12 V AC vom Klingeltrafo')
  const aq = openQuestions(ac.req, ac.known), ap = planDesign(ac.req)
  ok(ac.req.acInput === 12 && aq.some(q => q.field === 'acSupply' && q.options.length === 4) && ap.blocking.some(b => /^Wechselspannung am Eingang \(12 V AC\)/.test(b) && /rund 15,57 V/.test(b)),
    `„12 V AC vom Klingeltrafo": Wechselspannung erkannt, Rückfrage, Plan hält an (${ap.blocking.map(b => b.slice(0, 40)).join(' | ')})`)
  ok(blockQuestion(ac.req, ap.blocking.find(b => b.startsWith('Wechselspannung'))!)?.field === 'acSupply', 'die Sperre hat ihre Rückfrage')
  const a1 = applyAnswerEx(ac.req, 'acSupply', 'Externes Netzteil 24 V DC'), a2 = applyAnswerEx(ac.req, 'acSupply', 'Es ist Gleichspannung (kein Trafo)'), a3 = applyAnswerEx(ac.req, 'acSupply', 'keine Ahnung')
  ok(a1.understood && a1.req.acInput === undefined && a1.req.power.source === 'dc' && a1.req.power.vMax >= 24 && !planDesign(a1.req).blocking.some(b => /Wechselspannung/.test(b)) && (a1.req.todo ?? []).some(t => /Netzteil extern/.test(t))
    && a2.understood && a2.req.acInput === undefined && a2.req.power.vMax === ac.req.power.vMax && !a3.understood && a3.req.acInput === 12,
    'Antworten: externes Netzteil 24 V DC übernommen (vorgemerkt), „ist Gleichspannung" hebt die Sperre auf, „keine Ahnung" ändert nichts')
  ok(P('ESP32 mit 2 Relais, 24 V DC').req.acInput === undefined && P('ESP32 mit 2 LEDs, 12 V Netzteil').req.acInput === undefined && P('Sensor am Halogentrafo, ESP32').req.acInput === 0, 'Gegenprobe: Gleichspannung und Netzteil lösen nichts aus; „Trafo" ohne Zahl fragt nach')
  ok(!!planDesign(P('Steckdosenleiste mit 4 Steckdosen an 230 V, per App schaltbar').req).blocking.some(b => /^Netzspannung/.test(b)), 'Netzspannung bleibt gesperrt (kein stilles Ausweichen auf ein Netzteil)')
}

console.log('Nachtrag: Controller, eigene Antworten, Ausgänge, Motorstrom, Taster (Fehler aus dem Nachtlauf)')
{
  const R = (t: string) => parseRequirements(t), blk = (t: string) => planDesign(R(t).req).blocking
  // Controller im Auftragstext: Schreibweisen mit Leerzeichen, Kurzformen – nie stillschweigend der Standard
  ok(R('esp32 c3 mit 2 relais 12V').req.mcu === 'esp32c3' && R('dimmer mit esp 8266, 2 kanäle 12V 1A').req.mcu === 'esp8266' && R('atmega 328 mit 2 relais 12V').req.mcu === 'atmega328' && R('esp32 wroom mit 2 relais 12V').req.mcu === 'esp32wroom32',
    'Controller mit Leerzeichen geschrieben (esp32 c3, esp 8266, atmega 328, esp32 wroom) werden erkannt')
  const ard = R('arduino mit 2 relais 12V')
  ok(ard.req.mcu !== 'esp32s3' && (blk('arduino mit 2 relais 12V').length > 0 || openQuestions(ard.req, ard.known).some(q => /mcu/.test(q.field))), '„arduino" ohne Typ: Rückfrage oder Sperre statt stillschweigend ESP32-S3')
  // eigene Antwort auf die Controller-Frage
  const base = R('steuerung mit 2 relais 24V').req
  const A = (ans: string, field = 'mcu', req = base) => applyAnswerEx(req, field, ans)
  ok(A('nimm den esp 8266').req.mcu === 'esp8266' && A('kein esp32 sondern esp8266').req.mcu === 'esp8266' && A('kein esp32, lieber esp 8266').req.mcu === 'esp8266' && A('Pico').req.mcu === 'pico' && A('pico w').req.mcu === 'picow' && A('esp 32 c3').req.mcu === 'esp32c3',
    'eigene Antworten: „nimm den esp 8266", „kein esp32 sondern esp8266", „Pico", „pico w", „esp 32 c3" werden richtig gelesen')
  ok(!A('kein esp32').understood && !A('blabla').understood, '„kein esp32" und Unverständliches gelten als nicht verstanden (keine stille Vorgabe)')
  const stm = R('steuerung mit stm32f4 und 2 relais 24V').req, keep = applyAnswerEx(stm, 'mcuAlt', 'Bei STM32 bleiben (nicht baubar)')
  ok(/bleibst bei|wird nichts gebaut/.test(keep.note ?? '') && applyAnswerEx(stm, 'mcuAlt', 'ESP8266 stattdessen').req.mcu === 'esp8266', '„Bei STM32 bleiben": klare Auskunft; „ESP8266 stattdessen" wechselt')
  // Schaltseite aus eigener Antwort
  const lamp = R('esp32 schaltet 4 lampen je 2 A, 12 V').req, S = (ans: string) => applyAnswerEx(lamp, 'switchSide', ans).req.switchSide
  ok(S('gemeinsamer plus') === 'low' && S('gemeinsame masse') === 'high' && S('nicht minus, sondern plus') === 'high' && S('plus, nicht minus') === 'high' && S('Minus schalten (Low-Side)') === 'low' && S('Plus schalten (High-Side)') === 'high',
    'Schaltseite: „gemeinsamer Plus" = Minus schalten, „gemeinsame Masse" = Plus schalten, Verneinungen richtig')
  // „2 Ausgänge je 1 A" sind Lastausgänge – nicht stillschweigend weggelassen; analoge Ausgänge und Reglerausgang nicht
  const o1 = R('ESP32-C3 mit 2 Ausgängen je 1 A, 12 V').req, o2 = R('ESP32 mit 4 Schaltausgängen 2 A, 24 V').req
  ok(o1.features.includes('load') && o1.counts.load === 2 && o1.loadCurrent === 1 && o2.features.includes('load') && o2.counts.load === 4 && o2.loadCurrent === 2, '„2 Ausgänge je 1 A" / „4 Schaltausgänge 2 A" werden Lastausgänge mit Strom')
  ok(R('ESP32 mit 1 Lastausgang 3 A für eine Pumpe, 12 V').req.counts.load === 1, '„1 Lastausgang für eine Pumpe" ist eine Last, nicht zwei')
  // Motorstrom: 6 A je Motor sprengt den DRV8833. Zwischen 8 und 16 V übernimmt seit Runde 2 der VNH5019A, sonst bleibt es gesperrt; „9 V DC" ist die Versorgung, nicht die Motorspannung
  const m6 = R('ESP32-S3 mit 2 Motoren je 6 A, 9 V DC')
  ok(m6.req.motorCurrent === 6 && m6.req.power.source === 'dc' && planDesign(m6.req).blocks.filter(b => b.block.id === 'motor_big').length === 2 && !blk('ESP32-S3 mit 2 Motoren je 6 A, 9 V DC').length && blk('ESP32-S3 mit 2 Motoren je 6 A, 24 V DC').some(b => /^Motorstrom 6 A je Motor/.test(b) && /dauerhaft höchstens 1,5 A/.test(b) && /12-V-Motoren/.test(b)), '2 Motoren je 6 A: an 9 V mit VNH5019A, an 24 V gesperrt mit Begründung, 9 V DC als Versorgung gelesen')
  ok(!blk('ESP32 mit 2 Motoren je 1 A, 9 V DC').some(b => /^Motorstrom/.test(b)), '2 Motoren je 1 A: keine Motorstrom-Sperre')
  // mehr Taster als der Baukasten kann: nicht stillschweigend gekürzt
  const t6 = planDesign(R('ESP32, 12V DC, 6 Taster').req)
  ok(t6.blocking.some(b => /6 Taster|Taster/.test(b)) || (R('ESP32, 12V DC, 6 Taster').req.missing ?? []).some(m => /Taster/.test(m)), '6 Taster: als nicht umsetzbar gemeldet statt auf 4 gekürzt')
  ok((R('ESP8266 misst die Eingangsspannung, 12V DC, 1 LED').req.extras ?? []).includes('vsense'), '„misst die Eingangsspannung" wird als Spannungsmessung erkannt')
  // ATmega328P: 16 MHz ab rund 3,8 V (nicht 4,5 V)
  const at = availableControllers().find(c => c.id === 'atmega328')!
  ok(!/4,5 V/.test(at.spec!.why) && /3,8 V/.test(at.spec!.why), 'ATmega328P: 16 MHz „ab rund 3,8 V" (früher fälschlich 4,5 V)')
  // Low-Side über 3 A: MOSFET im TO-252 mit Gate-Treiber
  const big3 = planDesign({ ...R('ESP32 schaltet 2 Heizungen je 5 A, 12 V, Minus schalten').req })
  const d3 = big3.decisions.find(x => x.topic === 'Lastausgänge')
  ok(big3.blocking.length === 0 && /IRLR3636 \(TO-252\) mit Gate-Treiber/.test(d3!.choice) && big3.blocks.filter(b => b.block.id === 'lowside').every(b => b.block.parts.some(p => p.value === 'MCP1416') && b.block.parts.some(p => p.value === 'IRLR3636')), 'Low-Side mit 5 A: IRLR3636 mit Gate-Treiber MCP1416')
}

console.log(failed ? `\n${failed} FEHLER` : '\nEntwurf: alles in Ordnung')
process.exit(failed ? 1 : 0)
