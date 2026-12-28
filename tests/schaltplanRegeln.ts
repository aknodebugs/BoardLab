// Regeln ohne Simulation (review/systemRules.ts): Programmierweg des Controllers, Dämpfung am Quarz, HF-Weg je Richtung, Baugröße im Wert,
// Kapazität am Motortreiber. Je Regel die richtige Schaltung ohne und die falsche mit Meldung.   npx tsx tests/schaltplanRegeln.ts
import { schaltung, type P } from './fixtures/schaltung'
import { designReview, RULE_INFO, reviewWaivable } from '../src/core/review/review'
import { addWaiver, makeWaiver } from '../src/core/review/waivers'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const run = (p: P[]) => designReview(schaltung(p)), of = (p: P[], rule: string) => run(p).filter(f => f.rule === rule)
const R = (r: string, v: string, a: string, b: string): P => [r, v, 'R_0402', `1:${a} 2:${b}`], C = (r: string, v: string, a: string, b = 'GND'): P => [r, v, 'C_0402', `1:${a} 2:${b}`], L = (r: string, v: string, a: string, b: string): P => [r, v, 'L_0402', `1:${a} 2:${b}`]
const still = (p: P[], rule: string, m: string) => { const l = of(p, rule); ok(!l.length, `${m}${l.length ? ` – gemeldet: ${l.map(f => f.title).join(' | ')}` : ''}`) }
const red = (p: P[], rule: string, re: RegExp, m: string, sev = 'warn') => { const l = of(p, rule); ok(l.some(f => re.test(f.title) && f.severity === sev && f.checked && f.limit && f.source), `${m}: ${l.map(f => f.title).join(' | ') || 'keine Meldung'}`) }
const open = (p: P[], re: RegExp) => run(p).some(f => f.rule === 'review-offen' && re.test(f.detail))
const supply: P[] = [C('C1', '10uF', '+3V3'), C('C2', '100nF', '+3V3'), ['J9', 'Klemme', 'TerminalBlock', '1:+3V3 2:GND']]

console.log('Programmierweg')
const rp = (x: P[], pins = ''): P[] => [...supply, ['U1', 'RP2040', 'QFN-56', `1/IOVDD:+3V3 2/GND:GND 3/SWCLK:SWCLK 4/SWDIO:SWDIO 5/QSPI_SS:QSPI_SS 6/USB_DP:DP 7/USB_DM:DM 8/RUN:RUN 9/GPIO0:G0 10/GPIO1:G1${pins}`], ['U2', 'W25Q16JV', 'SOIC-8', '1/CS:QSPI_SS 2/DO:A 4/GND:GND 8/VCC:+3V3'], ...x]
const usb: P[] = [['J1', 'USB-Buchse', 'USB_Micro', '1/VBUS:+5V 2/D-:DM_C 3/D+:DP_C 5/GND:GND'], R('R1', '27', 'DP', 'DP_C'), R('R2', '27', 'DM', 'DM_C')], bootsel: P[] = [['SW1', 'Taster', 'SW_SMD', '1:BS 2:GND'], R('R3', '1k', 'BS', 'QSPI_SS')], run_: P = ['TP3', 'TP', 'TestPoint', '1:RUN'], swd: P[] = [['TP1', 'TP', 'TestPoint', '1:SWCLK'], ['TP2', 'TP', 'TestPoint', '1:SWDIO']]
still(rp([...usb, ...bootsel, run_]), 'mcu-access', 'RP2040 mit USB und BOOTSEL'); still(rp([...swd, run_]), 'mcu-access', 'RP2040 mit SWD an Testpunkten')
red(rp([...usb, run_]), 'mcu-access', /SWCLK.*auf keinem Stecker|SWDIO.*auf keinem Stecker/, 'RP2040 nur mit USB, ohne BOOTSEL'); red(rp([...bootsel, run_]), 'mcu-access', /auf keinem Stecker/, 'RP2040 mit BOOTSEL, aber ohne USB'); red(rp([...swd]), 'mcu-access', /RUN ist von außen nicht erreichbar/, 'RUN ohne Taster', 'info')
const stm = (x: P[]): P[] => [...supply, ['U1', 'STM32F103C8T6', 'LQFP-48', '7/NRST:NRST 8/VSSA:GND 9/VDDA:+3V3 23/VSS:GND 24/VDD:+3V3 34/PA13:SWDIO 37/PA14:SWCLK 44/BOOT0:BOOT0 10/PA0:X 11/PA1:Y'], R('R1', '10k', 'BOOT0', 'GND'), ...x]
still(stm([...swd, ['SW1', 'Taster', 'SW_SMD', '1:NRST 2:GND']]), 'mcu-access', 'STM32 mit SWD und Reset-Taster'); red(stm([]), 'mcu-access', /auf keinem Stecker/, 'STM32 ohne SWD und ohne BOOT0'); still(stm([['JP1', 'Boot', 'PinHeader', '1:+3V3 2:BOOT0 3:GND'], ['TP4', 'TP', 'TestPoint', '1:NRST']]), 'mcu-access', 'STM32 mit umsteckbarem BOOT0')
const nrf = (x: P[]): P[] => [...supply, ['U1', 'NRF52832-QFAA', 'QFN-48', '13/VDD:+3V3 25/SWDCLK:SWCLK 26/SWDIO:SWDIO 31/VSS:GND 2/P0.00:A 3/P0.01:B'], ...x]
red(nrf([]), 'mcu-access', /auf keinem Stecker/, 'nRF52 ohne SWD'); still(nrf(swd), 'mcu-access', 'nRF52 mit SWD')
const esp = (v: string, pins: string, x: P[]): P[] => [...supply, ['U1', v, 'WIRELM-SMD', `1/GND:GND 2/3V3:+3V3 3/EN:EN ${pins}`], R('R1', '10k', 'EN', '+3V3'), C('C3', '1uF', 'EN'), ...x], uart: P = ['J2', 'UART', 'PinHeader', '1:TXD 2:RXD 3:GND'], keys: P[] = [['SW1', 'Taster', 'SW_SMD', '1:EN 2:GND'], ['SW2', 'Taster', 'SW_SMD', '1:IO0 2:GND']]
const e32 = '25/IO0:IO0 35/TXD0:TXD 34/RXD0:RXD 26/IO4:A'
still(esp('ESP32-WROOM-32E', e32, [uart, ...keys]), 'mcu-access', 'ESP32 mit UART und Tastern'); red(esp('ESP32-WROOM-32E', e32, [uart, keys[0]]), 'mcu-access', /Boot-Pin IO0 nicht erreichbar/, 'ESP32 ohne Boot-Taster'); red(esp('ESP32-WROOM-32E', e32, []), 'mcu-access', /kein Weg zum Programmieren/, 'ESP32 ohne alles')
const s3 = '27/IO0:IO0 13/IO19:DM 14/IO20:DP 37/TXD0:TXD 36/RXD0:RXD'
still(esp('ESP32-S3-WROOM-1-N8', s3, [['J1', 'USB-Buchse', 'USB_Micro', '1/VBUS:+5V 2/D-:DM 3/D+:DP 5/GND:GND']]), 'mcu-access', 'ESP32-S3 mit eingebautem USB, ohne Taster'); still([...supply, ['U1', 'ESP32-S3 DevKitC-1', 'Module', '1/GND:GND 2/3V3:+3V3 3/EN:EN 27/IO0: 4/IO4:A 5/IO5:B']], 'mcu-access', 'fertiges Board')

const other: P = ['U5', 'STM32F103C8T6', 'LQFP-48', '10/PA0:SWCLK 11/PA1:SWDIO 23/VSS:GND 24/VDD:+3V3 34/PA13:D1 37/PA14:D2 12/PA2:X 13/PA3:Y'], hub: P = ['U5', 'USB2514B', 'QFN-36', '1/USBDM_DN1:DM 2/USBDP_DN1:DP 3/GND:GND 4/VDD33:+3V3']
still(rp([other, run_, ['J2', 'SWD2', 'PinHeader', '1:D1 2:D2']]), 'mcu-access', 'SWD an einem zweiten Controller: keine Behauptung'); ok(open(rp([other, run_]), /Programmierweg.*anderen Baustein.*U1/), '… sondern „nicht geprüft"')
still(rp([hub, ...bootsel, run_]), 'mcu-access', 'RP2040 am USB-Hub der Platine')
{ const b = schaltung(rp([['J2', 'SWD', 'PinHeader', '1:SWCLK 2:SWDIO 3:RUN']])); b.footprints[b.footprints.length - 1].dnp = true; ok(!designReview(b).some(f => f.rule === 'mcu-access'), 'nicht bestückter SWD-Stecker: Lötflächen sind da') }
ok(open(stm([['JP1', 'Boot', 'PinHeader', '1:+3V3 2:BOOT0 3:GND']]), /BOOT0 ist erreichbar, eine Leitung/), 'BOOT0 ohne Leitung für den Bootloader: nicht geprüft')

console.log('Fertige ESP32-Boards an EN')
const dev = (v: string): P[] => [['U1', v, 'Module', '1/GND:GND 2/3V3:+3V3 3/EN:EN_X 4/IO4:A 5/IO5:B'], ['J3', 'Kopf', 'PinHeader', '1:EN_X 2:A 3:B 4:GND']]
still(dev('ESP32 DevKitC'), 'esp32-en', 'DevKit mit EN am Stecker: Pull-up sitzt auf dem Board'); still(dev('XIAO ESP32C3'), 'esp32-en', 'XIAO'); red(dev('ESP32-WROOM-32E'), 'esp32-en', /EN ohne Pull-up/, 'nacktes Modul meldet weiter')

console.log('Dämpfung am Quarz')
const y = (x: P[], q = 'XO'): P[] => [...rp([...swd, run_], ' 20/XIN:XIN 21/XOUT:XOUT'), ['Y1', '12MHz', 'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm', `1:XIN 2:GND 3:${q} 4:GND`], C('C5', '15pF', 'XIN'), C('C6', '15pF', q), ...x]
still(y([R('R5', '1k', 'XOUT', 'XO')]), 'xtal-damping', '1 kΩ in XOUT'); red(y([], 'XOUT'), 'xtal-damping', /Y1: kein Dämpfungswiderstand.*XOUT/, 'Quarz direkt an XOUT'); red(y([R('R5', '0', 'XOUT', 'XO')]), 'xtal-damping', /Y1/, '0 Ω in XOUT')
still(y([R('R5', '470', 'XOUT', 'XO')]), 'xtal-damping', '470 Ω in XOUT'); red(y([R('R5', '10', 'XOUT', 'XO')]), 'xtal-damping', /Y1: Dämpfungswiderstand R5 mit 10 Ω statt 1 kΩ/, '10 Ω in XOUT: Hinweis', 'info')
{ const p = y([R('R5', 'DNF?', 'XOUT', 'XO')]); still(p, 'xtal-damping', 'Widerstand ohne lesbaren Wert: keine Behauptung'); ok(open(p, /Dämpfungswiderstand am Quarz.*R5 nicht lesbar/), '… sondern „nicht geprüft"') }

ok(open([...supply, ['U1', 'RP2040', 'LQFN-56', '1:+3V3 57:GND 20:XIN 21:XOUT 24:A 25:B'], ['Y1', '12MHz', 'Crystal_3225', '1:XIN 2:GND 3:XOUT 4:GND']], /Dämpfungswiderstand am Quarz.*Pinnamen fehlen.*U1/), 'ohne Pinnamen: nicht geprüft')

console.log('HF-Weg')
const sma: P = ['J5', 'SMA', 'CONN-SMD_KH-SMA-KE8-G', '1:ANT_50 2:GND'], lora = (x: P[], choke = true): P[] => [...supply, ['U3', 'SX1262IMLTRT', 'QFN-24', '1/VDD_IN:+3V3 2/GND:GND 21/RFI_P:RFI 22/RFI_N:RFIN 23/RFO:RFO 24/VR_PA:VRPA'], ...(choke ? [L('L1', '47nH', 'VRPA', 'RFO')] : []), C('C7', '100nF', 'VRPA'), L('L2', '15nH', 'RFI', 'RFIN'), sma, ...x]
const sw = (r: string, a: string, b: string, c: string): P => [r, 'PE4259', 'SC-70-6', `1/RF1:${a} 2/GND:GND 3/RF2:${b} 4/CTRL:TXEN 5/RFC:${c} 6/VDD:+3V3`], pa = (i: string, o: string): P => ['U5', 'SKY65111 Power Amplifier', 'QFN-16', `1/RFIN:${i} 2/RFOUT:${o} 3/GND:GND 4/VCC:+3V3`]
const good = lora([C('C8', '47pF', 'RFO', 'TX1'), C('C9', '47pF', 'RFI', 'RX1'), sw('U4', 'TX1', 'RX1', 'ANT_50')])
still(good, 'rf-path', 'Umschalter an der Antenne'); still(good, 'rf-supply', 'Drossel an VR_PA vorhanden')
still(lora([pa('RFO', 'PAO'), C('C8', '47pF', 'PAO', 'TX1'), C('C9', '47pF', 'RFI', 'RX1'), sw('U4', 'TX1', 'RX1', 'ANT_50')]), 'rf-path', 'Verstärker nur im Sendezweig')
const dead = lora([sw('U4', 'RFO', 'RFI', 'COM1'), pa('COM1', 'PAO'), C('C8', '47pF', 'PAO', 'ANT_50')])
red(dead, 'rf-path', /U3: kein Empfangsweg zur Antenne, U5 arbeitet nur in die andere Richtung/, 'Umschalter vor dem Sendeverstärker: Empfang tot', 'error'); ok(of(dead, 'rf-path').length === 1, 'nur der Empfang, das Senden geht')
ok(open(dead, /Versorgungsdrossel am Leistungsverstärker.*U5/), 'Drossel am Verstärker mit eigenem Versorgungspin: nicht geprüft')
red(lora([C('C8', '47pF', 'RFO', 'TX1'), sw('U4', 'TX1', 'RX1', 'ANT_50')]), 'rf-path', /RFI_P\/RFI_N führt zu keiner Antenne/, 'Empfangszweig nicht verbunden')
still(lora([C('C8', '47pF', 'RFO', 'TX1'), C('C9', '47pF', 'RFI', 'RX1'), ['U4', 'QX99', 'QFN-8', '1:TX1 2:RX1 3:ANT_50 4:GND']]), 'rf-path', 'unbekannter Baustein im Weg: keine Behauptung'); ok(open(lora([C('C8', '47pF', 'RFO', 'TX1'), C('C9', '47pF', 'RFI', 'RX1'), ['U4', 'QX99', 'QFN-8', '1:TX1 2:RX1 3:ANT_50 4:GND']]), /HF-Weg zur Antenne.*U4/), '… sondern „nicht geprüft"')
red(lora([C('C8', '47pF', 'RFO', 'TX1'), C('C9', '47pF', 'RFI', 'RX1'), sw('U4', 'TX1', 'RX1', 'ANT_50')], false), 'rf-supply', /keine Drossel zwischen VR_PA und RFO/, 'Drossel an VR_PA fehlt')
const gnss = (cold: P[], flip = false): P[] => [...supply, ['U6', 'MAX-M10S GNSS', 'LCC-18', '1/GND:GND 8/VCC:+3V3 11/RF_IN:GIN 2/TXD:A 3/RXD:B'], ['U7', 'BGA725L6 LNA', 'TSLP-6', flip ? '1/RFIN:GIN 2/RFOUT:ANT_50 3/GND:GND 4/VCC:+3V3' : '1/RFIN:ANT_50 2/RFOUT:GIN 3/GND:GND 4/VCC:+3V3'], sma, L('L4', '27nH', 'ANT_50', 'VANT'), R('R8', '10', 'VANT', '+3V3'), ...cold]
still(gnss([C('C10', '100nF', 'VANT')]), 'rf-path', 'GNSS mit Empfangsverstärker'); still(gnss([C('C10', '100nF', 'VANT')]), 'rf-supply', 'Einspeisung mit Abblockkondensator')
red(gnss([]), 'rf-supply', /L4: Einspeisung in ANT_50 ohne Abblockkondensator/, 'Einspeisung ohne Abblockkondensator'); red(gnss([C('C10', '100nF', 'VANT')], true), 'rf-path', /kein Empfangsweg.*U7/, 'Empfangsverstärker verkehrt herum', 'error')
red([...supply, ['U6', 'MAX-M10S GNSS', 'LCC-18', '1/GND:GND 8/VCC:+3V3 11/RF_IN:GIN'], ['U7', 'SPF5043Z LNA', 'SOT-343', '1/RFIN:ANT_50 2/GND:GND 3/RFOUT:LO'], C('C11', '47pF', 'LO', 'GIN'), sma], 'rf-supply', /U7.*Verstärker ohne Versorgung/, 'Verstärker ohne Versorgungspin und ohne Drossel')

const rxs = (amp: string, x: P[]): P[] => [...supply, ['U6', 'MAX-M10S', 'LCC-18', '1/GND:GND 8/VCC:+3V3 11/RF_IN:GIN 2/TXD:A 3/RXD:B'], ['U7', amp, 'SOT-343', '1/RFIN:LI 2/GND:GND 3/RFOUT:LO'], C('C8', '47pF', 'ANT_50', 'LI'), sma, L('L1', '100nH', 'M1', 'VLNA'), R('R9', '10', 'VLNA', '+3V3'), C('C10', '100nF', 'VLNA'), ...x]
still(rxs('BGA725 GNSS LNA', [C('C12', '47pF', 'LO', 'GIN'), L('L2', '100nH', 'LO', 'VLNA')]), 'rf-path', 'Verstärker mit GNSS im Namen ist kein Empfänger')
still(rxs('SPF5043Z LNA', [L('L2', '2n2', 'LO', 'M1'), C('C12', '47pF', 'M1', 'GIN')]), 'rf-supply', 'Anpassspule zwischen Verstärker und Drossel ist keine Einspeisung')
ok(!open([...supply, ['U8', 'MAXM17532', 'uSLIC', '1/IN:+5V 2/GND:GND 3/OUT:+3V3 4/EN:+5V']], /HF-Weg/), 'Wandlermodul MAXM17532 ist kein Funkbaustein')
red([...supply, ['U3', 'RFM95W', 'RFM95', '1/GND:GND 2/3.3V:+3V3 3/ANT:RF1'], pa('RF1', 'PAO'), C('C8', '47pF', 'PAO', 'ANT_50'), sma], 'rf-path', /kein Empfangsweg.*U5/, 'ein Anschluss für beide Richtungen: kann ein reiner Sender sein, freigebbar')

console.log('Baugröße')
const q = (v: string, lib: string): P[] => [['Y1', v, lib, '1:XA 2:GND 3:XB 4:GND']]
red(q('32MHz 5032', 'easyeda:CRYSTAL-SMD_4P-L3.2-W2.5-BL'), 'part-size', /5032.*3225/, 'Quarz 5032 auf 3225 (Länge und Breite im Namen)'); red(q('12MHz SMD5032', 'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm'), 'part-size', /5032.*3225/, 'Quarz im KiCad-Namen')
still(q('32MHz 3225', 'easyeda:CRYSTAL-SMD_4P-L3.2-W2.5-BL'), 'part-size', '3225 auf 3225'); still(q('X322532MOB4SI', 'Crystal_SMD_3225-4Pin_3.2x2.5mm'), 'part-size', 'Bestellnummer ohne Baugröße')
const chip = (v: string, lib: string): P[] => [['C1', v, lib, '1:+3V3 2:GND']]
red(chip('10uF 0805', 'Capacitor_SMD:C_0402_1005Metric'), 'part-size', /0805.*0402/, 'Kondensator 0805 auf 0402'); still(chip('100nF/0603', 'Capacitor_SMD:C_0603_1608Metric'), 'part-size', '0603 auf 0603'); still(q('16MHz 2016', 'CRYSTAL-SMD_4P-L2.1-W1.7'), 'part-size', 'Zehntel daneben ist dieselbe Baugröße'); still([['R1', '1210 1%', 'R_0402', '1:A 2:B']], 'part-size', 'Widerstandscode 1210'); still(chip('0402', 'C_0603'), 'part-size', 'nur eine Zahl als Wert: keine Baugröße')

console.log('Kapazität an Controller und Motortreiber')
const drv = (caps: P[]): P[] => [['U2', 'DRV8871DDAR', 'HSOP-8', '1/GND:GND 2/IN2:A 3/IN1:B 4/ILIM:IL 5/VM:+12V 6/OUT1:M1 7/PGND:GND 8/OUT2:M2'], R('R1', '30k', 'IL', 'GND'), ['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND'], ...caps]
red(drv([C('C1', '1nF', '+12V')]), 'motor-bulk', /nur 1 nF.*\+12V, üblich sind 47 µF/, 'DRV8871 mit 1 nF'); still(drv([C('C1', '10uF', '+12V'), C('C2', '100nF', '+12V')]), 'motor-bulk', '10 µF: richtige Größenordnung'); still(drv([['C1', '220uF 25V', 'CP_Elec', '1:+12V 2:GND']]), 'motor-bulk', 'Elko')
ok(run(drv([])).some(f => /motor-bulk|supply-cap/.test(f.rule)), 'ganz ohne Kondensator gemeldet')
const wroom = (c: P[]): P[] => [['U1', 'ESP32-WROOM-32E', 'RF_Module:ESP32-WROOM-32E', '1/GND:GND 2/3V3:VDD_ESP 3/EN:EN 25/IO0:IO0 35/TXD0:TXD 34/RXD0:RXD'], R('R1', '10k', 'EN', 'VDD_ESP'), C('C3', '1uF', 'EN'), L('FB1', '600R', '+3V3', 'VDD_ESP'), ['J9', 'Kontakt', 'Pogo', '1:+3V3 2:GND'], ...c]
red(wroom([C('C1', '1nF', 'VDD_ESP')]), 'mcu-bulk', /1 nF/, 'ESP32-Modul mit 1 nF statt 10 µF, Speisung von außen'); still(wroom([C('C1', '10uF', 'VDD_ESP')]), 'mcu-bulk', '10 µF am Modul')

red([['U2', 'DRV8301DCA', 'HTSSOP-56', '1/GND:GND 2/PVDD1:+24V 3/PVDD2:+24V 4/DVDD:X 5/AVDD:Y'], C('C1', '100nF', '+24V'), ['J1', 'Klemme', 'TerminalBlock', '1:+24V 2:GND']], 'motor-bulk', /U2.*nur 100 nF/, 'DRV8301 mit PVDD1 und PVDD2')

console.log('Schaltbar und erklärt')
for (const r of ['mcu-access', 'xtal-damping', 'rf-path', 'rf-supply', 'part-size', 'motor-bulk']) ok(!!RULE_INFO[r]?.[1], `${r}: Prüfung und Grenze in der Regelliste`)
{ const b = schaltung(dead), f = designReview(b).find(x => x.rule === 'rf-path')!, w = schaltung(nrf([])), g = designReview(w).find(x => x.rule === 'mcu-access')!; ok(reviewWaivable(f).kind === 'rf-path' && !designReview({ ...w, waivers: addWaiver(w.waivers, makeWaiver(reviewWaivable(g), 'wird vor dem Bestücken programmiert')) } as typeof w).some(x => x.rule === 'mcu-access'), 'einzeln freigebbar') }
console.log(failed ? `\n${failed} Fehler` : '\nSchaltplanregeln: alles in Ordnung')
process.exit(failed ? 1 : 0)
