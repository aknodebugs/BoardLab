// Regeln aus der Schlussprüfung der Entwürfe: Pegel am Fertigmodul, Relaisspule, Lüfter-PWM, Steckmodule, Servos, NTC. Je Regel ein Fehler und die
// richtige Schaltung daneben, die still bleiben muss.  npx tsx tests/entwurfsregeln.ts
// Sollwerte: RP2040 IOVDD + 0,5 V = 3,8 V (Absolute Maximum Ratings); Teiler U·R2/(R1+R2); Relaisspule 75 bis 135 % der Nennspannung.
import './fixtures/heim'
import { soundness } from '../src/core/quality/sound'
import { designReview } from '../src/core/review/review'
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
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
