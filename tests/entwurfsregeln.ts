// Regeln aus der Schlussprüfung der Entwürfe: Pegel am Fertigmodul, Relaisspule, Lüfter-PWM, Steckmodule, Servos, NTC. Je Regel ein Fehler und die
// richtige Schaltung daneben, die still bleiben muss.  npx tsx tests/entwurfsregeln.ts
// Sollwerte: RP2040 IOVDD + 0,5 V = 3,8 V (Absolute Maximum Ratings); Teiler U·R2/(R1+R2); Relaisspule 75 bis 135 % der Nennspannung.
import './fixtures/heim'
import { pickPtc } from '../src/core/design/extras'
import { chargeHours, chargerBlock } from '../src/core/design/modules'
import { planDesign } from '../src/core/design/plan'
import { parseRequirements } from '../src/core/design/requirements'
import { rfidBlock } from '../src/core/design/sense'
import { soundness } from '../src/core/quality/sound'
import { stressTest } from '../src/core/quality/stress'
import { designReview } from '../src/core/review/review'
import type { CircuitBlock } from '../src/core/schematic/blocks'
import { Session } from '../src/mcp/session'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const finds = (p: P[], rule: string, wish = '', amps: Record<string, number> = {}) => designReview(schaltung(p, amps, wish)).filter(f => f.rule === rule && f.severity !== 'ok' && f.severity !== 'info')
const kurz = (l: { severity: string; title: string }[]) => l.map(f => `${f.severity}: ${f.title}`).join(' | ') || 'nichts'
const still = (l: { severity: string; title: string }[], msg: string) => ok(!l.length, `${msg}: ${l.length ? kurz(l) : 'still'}`)
const rot = (l: { severity: string; title: string; refs?: string[] }[], msg: string, sev: 'error' | 'warn', ref: string) => ok(l.length === 1 && l[0].severity === sev && !!l[0].refs?.includes(ref), `${msg}: ${kurz(l)}`)

const PICO = (x = ''): P => ['A1', 'Raspberry Pi Pico', 'Module:RaspberryPi_Pico_Common_THT', `3/GND:GND 36/3V3: 39/VSYS:+5V ${x}`.trim()]
console.log('Pegel an den Pins eines Fertigmoduls')
{
  const teiler = (v: string, r1: string, r2: string, pin = '31/GPIO26_ADC0:MESS'): P[] => [PICO(pin), ['J1', 'Messeingang', 'TerminalBlock:TerminalBlock_1x02', `1:${v} 2:GND`], ['R1', r1, 'R:R_0603', `1:${v} 2:MESS`], ['R2', r2, 'R:R_0603', '1:MESS 2:GND']]
  rot(finds(teiler('+15V', '10k', '56k'), 'pin-voltage'), '15 V über 10k/56k (12,7 V)', 'error', 'A1'); rot(finds(teiler('+15V', '10k', '22k'), 'pin-voltage'), '15 V über 10k/22k (10,3 V)', 'error', 'R1')
  rot(finds(teiler('+5V', '10k', '22k'), 'pin-voltage'), '5 V über 10k/22k (3,44 V) am Messeingang', 'warn', 'A1')
  still(finds(teiler('+15V', '100k', '22k'), 'pin-voltage'), '15 V über 100k/22k (2,7 V)'); still(finds(teiler('+5V', '10k', '10k'), 'pin-voltage'), '5 V halbiert')
  rot(finds([PICO('32/GPIO27_ADC1:SIG'), ['J1', 'Signal', 'TerminalBlock:TerminalBlock_1x02', '1:+12V 2:GND'], ['R1', '1k', 'R:R_0603', '1:+12V 2:SIG']], 'pin-voltage'), '12 V über 1k ohne Gegenwiderstand', 'warn', 'R1')
  rot(finds([PICO('4/GPIO2:+5V'), ['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', '1:+5V 2:GND']], 'pin-voltage'), '5 V direkt am Pin', 'error', 'A1')
  still(finds([PICO('4/GPIO2:SDA'), ['R1', '4k7', 'R:R_0603', '1:+3V3 2:SDA'], ['J1', 'I2C', 'x:PinHeader_1x04', '1:GND 2:+3V3 3:SDA 4:SCL']], 'pin-voltage'), 'Pull-up nach 3,3 V')
  still(finds([['A1', 'Raspberry Pi Pico 2', 'Module:RaspberryPi_Pico_Common_THT', '3/GND:GND 39/VSYS:+5V 4/GPIO2:+5V'], ['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', '1:+5V 2:GND']], 'pin-voltage'), 'Pico 2 (5-V-feste Pins): nichts behauptet')
}
console.log('Relaisspule hinter dem Verpolschutz')
{
  const r = (v: string, coil = '1:REL_NC 2:+12V 5:REL_COM 6:REL_COM 9:REL_COIL 10:REL_NO'): P[] => [['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', '1:+12V_IN 2:GND'], ['Q1', 'AO3401A', 'Package_TO_SOT_SMD:SOT-23', '1/G:RPG 2/S:+12V 3/D:+12V_IN'], ['R1', '100k', 'R:R_0603', '1:RPG 2:GND'],
    ['K1', v, 'Relay_THT:Relay_SPDT_Omron_G5V-1', coil], ['Q2', 'AO3400A', 'Package_TO_SOT_SMD:SOT-23', '1/G:REL_G 2/S:GND 3/D:REL_COIL'], ['D1', '1N4148W', 'Diode_SMD:D_SOD-123', '1/K:+12V 2/A:REL_COIL'], ['J2', 'Kontakt', 'TerminalBlock:TerminalBlock_1x03', '1:REL_COM 2:REL_NO 3:REL_NC']]
  rot(finds(r('G5V-1 DC5'), 'relay-coil'), '5-V-Spule an 12 V', 'error', 'K1'); rot(finds(r('G5V-1-5VDC'), 'relay-coil'), 'andere Schreibweise', 'error', 'K1'); rot(finds(r('G5V-1 DC24'), 'relay-coil'), '24-V-Spule an 12 V', 'warn', 'K1')
  still(finds(r('G5V-1 DC12'), 'relay-coil'), '12-V-Spule an 12 V'); rot(finds(r('G5V-1 DC5', '1:REL_NC 2:+12V 5:+12V 6:+12V 9:REL_COIL 10:REL_NO'), 'relay-coil'), 'Kontakt an derselben Schiene', 'error', 'K1')
  const punkt = (p: P[]) => { const b = schaltung(p); return soundness(b, designReview(b)).risks.filter(x => /Relaisspule/.test(x.text)) }
  ok(punkt(r('G5V-1')).length === 1, `ohne Spulenspannung im Wert: offener Punkt „${punkt(r('G5V-1'))[0]?.text.slice(0, 90)}"`); ok(!punkt(r('G5V-1 DC12')).length, 'erkannte Spule: kein offener Punkt')
}
console.log('Vierpoliger Lüfter mit PWM-Leitung')
{
  const l = (lib: string, pins: string, val = 'Lüfter 12 V'): P[] => [['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', '1:+12V 2:GND'], ['U1', 'ESP32-S3-WROOM-1', 'RF_Module:ESP32-S3-WROOM-1', '1/GND:GND 2/3V3:+3V3 4/IO4:FAN1_PWM 5/IO5:MOT_G'], ['J4', val, lib, pins], ['Q2', 'AO3400A', 'Package_TO_SOT_SMD:SOT-23', '1/G:FAN1_PWM 2/S:GND 3/D:FAN1_CTRL'], ['R2', '10k', 'R:R_0603', '1:FAN1_PWM 2:GND']]
  const w = 'Lüftersteuerung für PC-Lüfter 4-Pin 12 V'
  still(finds(l('Connector:FanPinHeader_1x04_P2.54mm_Vertical', '1:GND 2:+12V 3:TACHO 4:FAN1_CTRL'), 'load-diode', w), 'PWM-Leitung am Lüfterstecker braucht keine Freilaufdiode')
  rot(finds(l('TerminalBlock:TerminalBlock_1x02', '1:+12V 2:FAN1_CTRL'), 'load-diode', 'Lüfter 12 V schalten'), 'Lüfter wird wirklich geschaltet', 'warn', 'J4')
  rot(finds(l('Connector:FanPinHeader_1x04_P2.54mm_Vertical', '1:+12V 2:GND 3:TACHO 4:FAN1_CTRL'), 'connector-polarity', w), 'Plus und Masse am Lüfterstecker vertauscht', 'error', 'J4')
  still(finds(l('Connector:FanPinHeader_1x04_P2.54mm_Vertical', '1:GND 2:+12V 3:TACHO 4:FAN1_CTRL'), 'connector-polarity', w), 'Lüfterstecker richtig')
}
console.log('Schrittmotormodul')
{
  const m = (en: string, type = 'DRV8825', v = '+24V', more: P[] = []): P[] => [['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', `1:${v} 2:GND`], ['U1', 'ESP32-S3-WROOM-1', 'RF_Module:ESP32-S3-WROOM-1', '1/GND:GND 2/3V3:+3V3 4/IO4:ST_NEN 5/IO5:STEP1'], ['A1', `Modul ${type}`, 'Module:Pololu_Breakout-16_15.2x20.3mm', `1/GND:GND 2/VDD:+3V3 7/GND:GND 8/VMOT:${v} 9/ENABLE:${en} 15/STEP:STEP1 16/DIR:DIR1`], ...more]
  rot(finds(m('+3V3'), 'module-enable'), 'EN fest auf 3,3 V: Motor läuft nie', 'error', 'A1'); rot(finds(m('EN_X', 'DRV8825', '+24V', [['R1', '10k', 'R:R_0603', '1:+3V3 2:EN_X']]), 'module-enable'), 'EN nur mit Pull-up', 'error', 'R1'); rot(finds(m('GND'), 'module-enable'), 'EN fest auf Masse: dauernd aktiv', 'warn', 'A1')
  still(finds(m('ST_NEN', 'DRV8825', '+24V', [['R1', '10k', 'R:R_0603', '1:+3V3 2:ST_NEN']]), 'module-enable'), 'EN am Controller mit Pull-up')
  rot(finds(m('ST_NEN', 'TMC2209', '+36V'), 'module-voltage'), 'TMC2209 an 36 V', 'error', 'A1'); still(finds(m('ST_NEN', 'DRV8825', '+36V'), 'module-voltage'), 'DRV8825 an 36 V')
  const tvs: P[] = [['D9', 'SMAJ28CA', 'Diode_SMD:D_SMA', '1/A1:+24V 2/A2:GND']]
  ok(finds(m('ST_NEN', 'TMC2209', '+24V', tvs), 'tvs-clamp').some(f => f.refs?.includes('A1')), 'TMC2209 (28 V) hinter SMAJ28CA (klemmt bei 45,4 V)'); still(finds(m('ST_NEN', 'DRV8825', '+24V', tvs), 'tvs-clamp'), 'DRV8825 (47 V) an derselben Stelle')
}
console.log('Servos')
{
  const s = (v: string): P[] => [PICO('12/GPIO9:SERVO1'), ['J1', 'BEC', 'TerminalBlock:TerminalBlock_1x02', '1:+5V 2:GND'], ['J90', 'Servo', 'x:PinHeader_1x03', `1:SERVO1 2:${v} 3:GND`]]
  rot(finds(s('+3V3'), 'servo-supply'), 'Servo an 3,3 V', 'warn', 'J90'); still(finds(s('+5V'), 'servo-supply'), 'Servo an 5 V')
  const last = (a: number) => finds([['A1', 'Raspberry Pi Pico', 'Module:RaspberryPi_Pico_Common_THT', '3/GND:GND 36/3V3:+3V3 39/VSYS:+5V'], ['J2', 'Sensoren', 'x:PinHeader_1x02', '1:+3V3 2:GND']], 'module-output', '', { '+3V3': a })
  rot(last(1), '1 A aus dem 3,3-V-Ausgang des Pico', 'warn', 'A1'); still(last(0.2), '0,2 A')
}
console.log('NTC und Vorwiderstand')
{
  const n = (r: string, wish = 'Fühler NTC 10k an Kabeln'): P[] => [['J4', 'NTC1_X/GND', 'TerminalBlock:TerminalBlock_1x02', '1:NTC1_X 2:GND'], ['R9', r, 'R:R_0603', '1:+3V3 2:NTC1_X'], ['R10', '10k', 'R:R_0603', '1:NTC1_X 2:NTC1'], ['J1', wish, 'x:PinHeader_1x02', '1:+3V3 2:GND']]
  const f = (r: string, w = 'Fühler NTC 10k an Kabeln') => finds(n(r), 'ntc-pull', w)
  rot(f('1k'), '1k zu 10k-NTC', 'warn', 'R9'); rot(f('100k'), '100k zu 10k-NTC', 'warn', 'R9'); still(f('10k'), '10k zu 10k'); still(f('22k'), '22k zu 10k'); still(f('22k', 'Heizbett mit NTC 100k'), '22k zu 100k'); still(f('4k7'), '4,7k zu 10k'); still(f('1k', 'Temperaturfühler'), 'Fühlerwert unbekannt: nichts behauptet')
}
console.log('Umgebungstemperatur überall dieselbe')
{
  // PTC 3 A hält bei 40 °C 3·(1 − 0,008·17) = 2,59 A, bei 70 °C 3·(1 − 0,008·47) = 1,87 A
  const b = (v?: number, text?: string) => { const x = schaltung([['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', '1:+12V_IN 2:GND'], ['F1', 'PTC 3A/16V', 'Fuse:Fuse_1812', '1:+12V_IN 2:+12V'], ['J2', 'Last', 'TerminalBlock:TerminalBlock_1x02', '1:+12V 2:GND']], { '+12V_IN': 2.2, '+12V': 2.2 }, 'Pumpe'); if (v) x.design!.want = [{ key: 'ambient', v }]; if (text) x.design!.assumptions = [text]; return x }
  const s = (x: ReturnType<typeof b>) => designReview(x).filter(f => f.rule === 'fuse-load' && f.severity !== 'ok'), p = (x: ReturnType<typeof b>) => stressTest(x, { thermal: false }).probes.find(q => q.rule === 'fuse-load')!
  still(s(b()), '2,2 A über PTC 3 A bei 40 °C'); rot(s(b(70)), 'im Fahrzeug bei 70 °C', 'error', 'F1'); rot(s(b(undefined, 'Betrieb: im Fahrzeug, −20 bis 70 °C, feucht')), 'ältere Platine, Einsatzort nur als Annahme', 'error', 'F1')
  ok(p(b()).state === 'hält' && p(b(70)).state === 'hält nicht' && Math.abs(p(b(70)).limit! - 1.87) < 0.01, `Belastungsprobe rechnet mit derselben Grenze: ${p(b(70)).limit?.toFixed(2)} A`)
  ok(pickPtc(16, 1.5)!.hold < pickPtc(16, 1.5, 70)!.hold && pickPtc(16, 1.5, 70)!.hold * 0.624 >= 1.5, `Auswahl beim Bau: ${pickPtc(16, 1.5)!.hold} A bei 40 °C, ${pickPtc(16, 1.5, 70)!.hold} A bei 70 °C`)
}
console.log('Laderegler, Lesemodul, Relaiskontakte')
{
  // BQ24074: tMAXCHG = 10 · KTMR · RTMR, KTMR 36 bis 60 s/kΩ, RTMR 18 bis 72 kΩ (TI SLUS810)
  const l = chargerBlock(), r = l.parts.find(p => p.key === 'R5')!, k = parseFloat(r.value)
  ok(l.nets.some(n => n.pins.includes('U.TMR') && n.pins.includes('R5.1')) && k >= 18 && k <= 72 && 10 * 36 * k / 3600 > 2.5 / 0.49 * 1.2, `Zeitgrenze mindestens ${(10 * 36 * k / 3600).toFixed(1)} h, eine 2500-mAh-Zelle braucht ${chargeHours(2.5).toFixed(1)} h`)
  const plan = (t: string) => planDesign(parseRequirements(t).req).warnings.filter(w => /Zeitgrenze des Ladereglers/.test(w))
  ok(plan('ESP32-C3 mit BME280 und LiPo 5000 mAh, laden über USB-C').length === 1, '5000 mAh: Hinweis auf die Zeitgrenze'); ok(!plan('ESP32-C3 mit BME280 und LiPo 2500 mAh, laden über USB-C').length, '2500 mAh: still')
  const pin = (b: CircuitBlock, n: string) => b.nets.find(x => x.name === n)!.pins.find(p => p.startsWith('J.'))
  ok(pin(rfidBlock(), 'RFID_NSS') === 'J.1' && pin(rfidBlock(), 'RFID_MISO') === 'J.4' && rfidBlock().nc?.[0] === 'J.5', 'RC522 verbreitet: SDA an 1, IRQ an 5'); ok(pin(rfidBlock('irq1'), 'RFID_NSS') === 'J.2' && rfidBlock('irq1').nc?.[0] === 'J.1', 'RC522 von Joy-IT: IRQ an 1')
  ok(['GND', '+3V3', 'RFID_RST'].every(n => pin(rfidBlock(), n) === pin(rfidBlock('irq1'), n)), 'Masse, Reset und Plus liegen in beiden gleich')
  const note = (t: string) => planDesign(parseRequirements(t).req).warnings.filter(x => /^Lasten für/.test(x))
  ok(!note('ESP32, Netzteil 12 V, 2 Relais auf der Platine schalten Lampen 24 V 1 A').length, `Relaiskontakte schalten 24 V bei 12 V Eingang: kein Hinweis`); ok(note('ESP32, Netzteil 12 V, 2 Ausgänge für Lampen 24 V 1 A').length === 1, 'Lastausgang für 24 V an 12 V Eingang: Hinweis bleibt')
}
console.log('Versorgung der Bausteine')
{
  const bme = (n: string): P[] => [['J1', 'USB', 'Conn:X', `1:${n} 2:GND`], ['U1', 'BME280', 'Package_LGA:Bosch_LGA-8', `1/GND:GND 2/CSB:${n} 3/SDI:SDA 4/SCK:SCL 5/SDO:GND 6/VDDIO:${n} 7/GND:GND 8/VDD:${n}`]]
  const hoch = finds(bme('+5V'), 'chip-supply'), gut = finds(bme('+3V3'), 'chip-supply')
  ok(hoch.length === 1 && hoch[0].severity === 'error' && !gut.length, `BME280 an 5 V: ${kurz(hoch)}; an 3,3 V: ${kurz(gut)}`)
  const uhr = finds([['J1', 'USB', 'Conn:X', '1:VBUS 2:GND'], ['U1', 'DS3231', 'SO:SOIC-16', '2/VCC:VBUS 13/GND:GND 15/SDA:SDA 16/SCL:SCL']], 'chip-supply'); ok(!uhr.length, `DS3231 (bis 5,5 V) an USB: ${kurz(uhr)}`)
}
console.log('Was als Hauptfunktion fehlt')
{
  const offen = (text: string, functions: Record<string, unknown>[], answers: Record<string, string> = {}) => { const p = new Session().planDesign({ text, functions, answers, detail: true } as never) as unknown as { main_missing?: { what: string }[]; coverage: { open: string[] } }; return { haupt: (p.main_missing ?? []).map(x => x.what), rest: p.coverage.open } }
  const NTC = { kind: 'ntc', name: 'Fühler', count: 3 }, usb = { kind: 'supply_in', name: 'USB-C', volts: 5 }
  const a = offen('ESP32-S3, Temperatur für 3 Kühlschränke überwachen, NTC 10k an Kabeln, USB-C', [NTC, usb]); ok(!a.haupt.length && !a.rest.some(x => /Kühlschränke/.test(x)), `drei Fühler für 3 Kühlschränke: nichts fehlt ${a.haupt.join(', ')}`)
  const b = offen('ESP32-S3 mit 3 NTC 10k an Kabeln und 5 Weichen, USB-C', [NTC, usb]); ok(b.haupt.some(x => /Weichen/.test(x)) || b.rest.some(x => /Weichen/.test(x)), 'fünf Weichen ohne Ausgang: bleibt offen')
  const l = offen('ESP32-S3 mit Lichtsensor (LDR) am Analogeingang, USB-C', [{ kind: 'analog', name: 'Lichtsensor LDR', count: 1 }, usb]); ok(!l.haupt.some(x => /^Sensor/.test(x)), 'LDR am geplanten Analogeingang')
  const r = (t: string) => offen(t, [{ kind: 'relay', name: 'Schütz', count: 1, volts: 24 }, { kind: 'input', name: 'Kontakt', count: 1 }, { kind: 'supply_in', name: 'Netzteil', volts: 24 }], { 'relais.ort': 'auf der Platine', 'relais.kontakt': 'nur Kleinspannung bis 30 V' })
  ok(!r('ESP32, 24 V: potentialfreies Relais für ein Schütz 24 V auf der Platine, ein Eingang für einen potentialfreien Kontakt').haupt.some(x => /Trennung/.test(x)), 'potentialfreier Kontakt und Relais: keine Forderung nach Trennung')
  ok(r('ESP32, 24 V: Relais für ein Schütz 24 V auf der Platine, ein galvanisch getrennter Eingang und CAN-Bus galvanisch getrennt').rest.some(x => /Trennung/.test(x)), 'galvanisch getrennter Bus: bleibt offen')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
