// Startpins und Grundbeschaltung der Controller (review/strapping.ts, parts/mcuPins.ts):  npx tsx tests/strapping.ts
// Sollwerte aus den in mcuPins.ts genannten Datenblättern; je Regel ein gutes und ein schlechtes Beispiel.
import { ESP_RULES, isMcuName, MCU_SPECS, mcuSpec, pinIs, srcText } from '../src/core/parts/mcuPins'
import { limitCtx } from '../src/core/review/derating'
import { esp32Rules, espChip } from '../src/core/review/esp32'
import { designReview } from '../src/core/review/review'
import { levelAtReset, strapChecks } from '../src/core/review/strapping'
import { netVoltages } from '../src/core/review/voltages'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type PartDef = [ref: string, value: string, pads: Record<string, string>, opt?: { lib?: string; pins?: Record<string, string> }]
let y = 0
function build(parts: PartDef[]): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['']
  const net = (n: string) => { if (!n) return 0; let i = b.nets.indexOf(n); if (i < 0) { i = b.nets.length; b.nets.push(n) } return i }
  for (const [ref, value, pads, opt] of parts) {
    y += 4
    const ps: Pad[] = Object.entries(pads).map(([num, n], i) => ({ num, type: 'smd', shape: 'rect', at: { x: 5 + 1.27 * i, y }, local: { x: 1.27 * i, y: 0 }, rot: 0, size: { x: 0.6, y: 1 }, layers: ['F.Cu'], net: net(n), ...(opt?.pins?.[num] ? { pin: opt.pins[num] } : {}) }) as Pad)
    b.footprints.push({ ref, value, lib: opt?.lib ?? '', at: { x: 5, y }, rot: 0, side: 'top', pads: ps, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false } as unknown as Footprint)
  }
  return b
}
/** Baustein mit Pinname = Schlüssel: { 'VDD.1': '+3V3', NRST: '' } – der Teil hinter dem Punkt unterscheidet gleichnamige Pins */
const ic = (value: string, pins: Record<string, string>, ref = 'U1', lib = 'Package_QFP:TEST'): PartDef => { const p: Record<string, string> = {}, n: Record<string, string> = {}; Object.entries(pins).forEach(([k, v], i) => { p[i + 1] = v; n[i + 1] = k.split('#')[0] }); return [ref, value, p, { lib, pins: n }] }
const two = (ref: string, value: string, a: string, b: string): PartDef => [ref, value, { 1: a, 2: b }]
const all = (b: Board, rule: string) => strapChecks(b).filter(x => x.rule === rule)
const is = (b: Board, rule: string, state: string, msg: string, what = '') => { const l = all(b, rule).filter(x => !what || x.what.includes(what) || x.title?.includes(what)); ok(l.length > 0 && l.some(x => x.state === state), `${msg}${l.some(x => x.state === state) ? '' : ` – bekam ${l.map(x => `${x.state}: ${x.title ?? x.what} ${x.missing ?? ''}`).join(' | ') || 'nichts'}`}`) }

console.log('Daten')
{
  const rows = MCU_SPECS.flatMap(m => [...m.start, ...m.supply, ...(m.core ?? []), ...(m.pullups ?? []), ...(m.pkgs ?? []), m.prog, ...[m.reset, m.crystal, m.io, m.usb, m.vddMax, m.bootSel].filter(x => !!x)].map(x => (x as { src: { doc: string; where: string; url: string; checked: string } }).src))
  ok(rows.length > 100 && rows.every(s => s.doc && s.where && /^https:\/\//.test(s.url) && /^\d{4}-\d\d-\d\d$/.test(s.checked)), `alle ${rows.length} Zeilen nennen Dokument, Stelle, Adresse und Prüfdatum`)
  ok(/nachgelesen 2026/.test(srcText(rows[0])), 'Quellentext mit Datum')
  const of = (v: string) => mcuSpec({ value: v, props: {}, lib: '', ref: 'U1' } as unknown as Footprint)?.id
  ok(of('STM32F103C8T6') === 'stm32f1' && of('STM32F405RGT6') === 'stm32f4' && of('STM32G431CBU6') === 'stm32g4' && of('STM32H743VIT6') === 'stm32h7' && of('ATSAMD21G18A-AU') === 'samd21' && of('ATmega32U4-AU') === 'atmega32u4' && of('nRF52840-QIAA') === 'nrf52840', 'Typen werden der richtigen Familie zugeordnet')
  ok(of('STM32L072CZT6') === undefined && of('nRF52833-QDXX') === undefined && of('CH32V208GBU6') === undefined && isMcuName({ value: 'STM32L072CZT6', props: {} } as unknown as Footprint), 'nicht nachgelesene Typen bekommen keine fremden Daten')
  ok(pinIs('PA14-BOOT0', /^BOOT0$/) && pinIs('~{RESET}/PC6', /^RESET$/) && !pinIs('PB80', /^PB8$/), 'Pinnamen mit mehreren Teilen')
}

console.log('Pegel beim Reset')
const f1 = (x: Record<string, string> = {}) => ic('STM32F103C8T6', { VBAT: '+3V3', NRST: 'NRST', VSSA: 'GND', VDDA: '+3V3', VSS: 'GND', VDD: '+3V3', 'VDD#2': '+3V3', 'VDD#3': '+3V3', BOOT0: 'BOOT0', PA13: 'SWDIO', PA14: 'SWCLK', PB0: 'SIG', ...x })
const caps: PartDef[] = [two('C1', '100n', '+3V3', 'GND'), two('C2', '100n', '+3V3', 'GND'), two('C3', '100n', '+3V3', 'GND'), two('C4', '10u', '+3V3', 'GND')], swd: PartDef = ['J1', 'SWD', { 1: '+3V3', 2: 'SWDIO', 3: 'SWCLK', 4: 'GND' }]
{
  const lv = (parts: PartDef[]) => { const b = build([f1(), ...parts]), c = limitCtx(b, { volts: netVoltages(b) }); return levelAtReset(c, b.nets.indexOf('BOOT0'), b.footprints[0], 3.3) }
  ok(lv([two('R1', '10k', 'BOOT0', 'GND')]).kind === 'low', '10 kΩ nach Masse: Low')
  ok(lv([two('R1', '10k', 'BOOT0', 'GND'), two('SW1', 'BOOT', 'BOOT0', '+3V3')]).kind === 'low', 'Taster nach Plus zählt offen')
  // Teiler von Hand: 3,3 V · 10k/(10k+10k) = 1,65 V
  const m = lv([two('R1', '10k', 'BOOT0', 'GND'), two('R2', '10k', 'BOOT0', '+3V3')]); ok(m.kind === 'gemischt' && Math.abs(m.volts! - 1.65) < 1e-6, 'Pull-up und Pull-down gleich groß: 1,65 V, kein sicherer Pegel')
  ok(lv([two('R1', '1k', 'BOOT0', 'N1'), two('R2', '10k', 'N1', 'GND')]).kind === 'low', 'Pull hinter Serienwiderstand')
  ok(lv([]).kind === 'offen' && lv([['U2', '74HC00', { 1: 'BOOT0', 2: 'GND', 3: '+3V3' }]]).kind === 'getrieben', 'offen und getrieben unterschieden')
}

console.log('STM32')
{
  const good = build([f1(), ...caps, swd, two('R1', '10k', 'BOOT0', 'GND')])
  const bad = strapChecks(good).filter(x => x.state !== 'ok'); ok(!bad.length, `richtige Grundbeschaltung ohne Befund ${bad.map(x => x.title ?? x.what + x.missing).join(' | ')}`)
  is(build([f1(), ...caps]), 'mcu-boot', 'warn', 'BOOT0 offen')
  is(build([f1({ BOOT0: '+3V3' }), ...caps]), 'mcu-boot', 'error', 'BOOT0 fest an Plus')
  is(build([f1({ BOOT0: 'GND' }), ...caps]), 'mcu-boot', 'ok', 'BOOT0 fest an Masse')
  is(build([f1(), ...caps, two('R9', '10k', 'NRST', 'GND')]), 'mcu-reset', 'error', 'NRST dauernd Low')
  is(build([f1({ VDDA: '' }), ...caps]), 'mcu-supply-pin', 'error', 'VDDA vergessen', 'VDDA')
  is(build([f1({ VBAT: '' }), ...caps]), 'mcu-supply-pin', 'warn', 'VBAT offen ist eine Warnung', 'VBAT')
  is(build([f1()]), 'mcu-decoupling', 'warn', 'kein Stützkondensator')
  is(build([f1(), caps[0]]), 'mcu-decoupling', 'warn', 'ein Kondensator für drei VDD-Pins', 'Stützkondensatoren')
  is(build([f1({ PB0: '+5V' }), ...caps]), 'mcu-io-level', 'unknown', '5 V an einem Pin: ohne FT-Angabe nicht geprüft, nicht in Ordnung')
  is(build([f1({ PB0: '+12V' }), ...caps]), 'mcu-io-level', 'error', '12 V an einem Pin: über VDD + 4 V')
  is(build([f1({ VBAT: '+5V', VDDA: '+5V', VDD: '+5V', 'VDD#2': '+5V', 'VDD#3': '+5V' }), ...caps]), 'mcu-supply-max', 'error', 'STM32 an 5 V')
  const g4 = (n: string, more: PartDef[]) => build([ic('STM32G431KBU6', { VDD: '+3V3', VDDA: '+3V3', VSS: 'GND', PB8: n, NRST: '', PA13: 'SWDIO', PA14: 'SWCLK', PA0: '' }), ...caps, swd, ...more])
  is(g4('SCL', [two('R1', '4k7', 'SCL', '+3V3')]), 'mcu-boot', 'warn', 'G4: I²C-Pull-up an PB8/BOOT0')
  // Manche Bibliotheken nennen den Reset nur nach dem GPIO: PG10 beim G4, PF2 beim G0
  for (const [chip, pin] of [['STM32G431CBT6', 'PG10'], ['STM32G031K8T6', 'PF2']]) {
    const b = (n: string) => build([ic(chip, { VDD: '+3V3', VDDA: '+3V3', VSS: 'GND', PB8: 'GND', [pin]: n, PA13: 'SWDIO', PA14: 'SWCLK', PA0: '' }), ...caps, swd])
    is(b('GND'), 'mcu-reset', 'error', `${chip}: ${pin} (NRST) fest an Masse`); is(b('RST'), 'mcu-reset', 'ok', `${chip}: ${pin} (NRST) frei`)
  }
  is(build([ic('STM32G431CBT6', { VDD: '+3V3', VDDA: '+3V3', VSS: 'GND', PB8: 'GND', PA13: 'SWDIO', PA14: 'SWCLK', PA0: '', PA1: '' }), ...caps, swd]), 'mcu-reset', 'unknown', 'Reset-Pin nicht gefunden: nicht geprüft')
  // BOOT0 heißt beim G4 PB8: Ein Taster daran ist ein Weg in den Bootloader
  { const b = (btn: PartDef[]) => designReview(build([ic('STM32G431CBT6', { VDD: '+3V3', VDDA: '+3V3', VSS: 'GND', PB8: 'BOOT', PG10: 'RST', PA13: '', PA14: '', PA9: 'TX', PA10: 'RX' }), ...caps, two('R1', '10k', 'BOOT', 'GND'), ['J7', 'UART', { 1: 'TX', 2: 'RX', 3: 'GND', 4: 'RST' }], ...btn])).filter(x => x.rule === 'mcu-access')
    ok(b([]).some(x => /SWDIO|PA13/.test(x.title)) && !b([two('SW1', 'BOOT', 'BOOT', '+3V3')]).some(x => /PA13/.test(x.title)), 'STM32G4 ohne SWD, aber mit Taster an PB8 und UART: programmierbar') }
  const g0 = build([ic('STM32G031G8U6', { 'VDD/VDDA': '+3V3', 'VSS/VSSA': 'GND', 'PF2-NRST': '', 'PA14-BOOT0': 'SWCLK', PA13: 'SWDIO', PA0: '', PA1: '', PA2: '' }), ...caps, swd])
  ok(!all(g0, 'mcu-boot').length && !strapChecks(g0).some(x => x.state === 'warn' || x.state === 'error'), 'G0: PA14-BOOT0 am SWD-Stecker ist kein Fehler (Auslieferung: Start über Options-Bits)')
  const f4 = (v1: string, v2: string, more: PartDef[]) => build([ic('STM32F405RGT6', { VBAT: '+3V3', VDD: '+3V3', VDDA: '+3V3', VSS: 'GND', VCAP_1: v1, VCAP_2: v2, BOOT0: 'GND', NRST: '' }), ...caps, ...more])
  is(f4('VC1', 'VC2', [two('C8', '2.2u', 'VC1', 'GND'), two('C9', '2.2u', 'VC2', 'GND')]), 'mcu-core-cap', 'ok', 'F4: 2 × 2,2 µF an VCAP')
  is(f4('VC1', 'VC2', [two('C8', '2.2u', 'VC1', 'GND')]), 'mcu-core-cap', 'error', 'F4: VCAP_2 ohne Kondensator')
  is(f4('VC1', 'VC2', [two('C8', '100n', 'VC1', 'GND'), two('C9', '2.2u', 'VC2', 'GND')]), 'mcu-core-cap', 'warn', 'F4: 100 nF statt 2,2 µF')
  is(f4('+3V3', 'VC2', [two('C9', '2.2u', 'VC2', 'GND')]), 'mcu-core-cap', 'error', 'F4: VCAP an der Versorgung')
  const at = (b: Board, rule: string, re: RegExp, m: string) => { const l = all(b, rule).filter(x => x.state === 'error'); ok(l.some(x => re.test(x.title ?? '')), `${m}: ${l.map(x => x.title).join(' | ') || 'nichts'}`) }
  at(f4('GND', 'GND', []), 'mcu-core-cap', /an Masse/, 'F4: beide VCAP an Masse ist ein Kurzschluss, kein fehlender Kondensator')
  at(f4('VC1', 'VC2', [two('R9', '0', 'VC1', 'GND'), two('C8', '2.2u', 'VC1', 'GND'), two('C9', '2.2u', 'VC2', 'GND')]), 'mcu-core-cap', /über R9 an Masse/, 'F4: VCAP über 0 Ω an Masse, trotz Kondensator')
  // ATmega32U4: Bei 3,3 V gehört UCAP an VCC, bei 5 V zerstört das den USB-Teil
  const u4 = (v: string, u: string, more: PartDef[] = []) => build([ic('ATmega32U4-AU', { VCC: v, 'VCC#2': v, AVCC: v, UVCC: v, UCAP: u, GND: 'GND', UGND: 'GND', RESET: '', PB1: '', PB2: '', PB3: '' }), two('C1', '100n', v, 'GND'), two('C2', '100n', v, 'GND'), two('C3', '100n', v, 'GND'), two('C4', '1u', v, 'GND'), ...more])
  const cap = (b: Board) => all(b, 'mcu-core-cap').map(x => x.state).join(); ok(cap(u4('+3V3', '+3V3')) === 'ok', `32U4 an 3,3 V, UCAP an VCC: in Ordnung (${cap(u4('+3V3', '+3V3'))})`)
  is(u4('+5V', '+5V'), 'mcu-core-cap', 'error', '32U4 an 5 V, UCAP an VCC'); is(u4('+5V', 'UC', [two('C5', '1u', 'UC', 'GND')]), 'mcu-core-cap', 'ok', '32U4 an 5 V, UCAP nur mit Kondensator')
  is(u4('VSYS_X', 'VSYS_X'), 'mcu-core-cap', 'unknown', '32U4, UCAP an VCC mit unbekannter Spannung: nicht geprüft')
}

console.log('Gehäusetabelle ohne Pinnamen')
{
  const pads = (over: Record<number, string> = {}): Record<string, string> => Object.fromEntries(Array.from({ length: 48 }, (_, i) => [i + 1, over[i + 1] ?? ({ 1: '+3V3', 7: 'NRST', 8: 'GND', 9: '+3V3', 23: 'GND', 24: '+3V3', 35: 'GND', 36: '+3V3', 47: 'GND', 48: '+3V3', 44: 'B0' } as Record<number, string>)[i + 1] ?? `N${i + 1}`]))
  is(build([['U1', 'STM32F103C8T6', pads(), { lib: 'Package_QFP:LQFP-48_7x7mm' }], ...caps, two('R1', '10k', 'B0', '+3V3')]), 'mcu-boot', 'error', 'BOOT0 über die Pinnummer gefunden (Pin 44)')
  is(build([['U1', 'STM32F103C8T6', pads({ 23: '+3V3', 24: 'GND' }), { lib: 'Package_QFP:LQFP-48_7x7mm' }], ...caps]), 'mcu-start', 'unknown', 'passt die Tabelle nicht zu den Massepins, wird nicht geprüft')
}

console.log('RP2040, SAMD21, ATmega, nRF52, CH32V003')
{
  for (const [n, z] of [['0 Ω', two('R9', '0', 'DV', 'GND')], ['Ferrit', two('FB1', '600R', 'DV', 'GND')], ['1 Ω', two('R9', '1', 'DV', 'GND')]] as const) { const l = strapChecks(build([ic('RP2040', { IOVDD: '+3V3', 'IOVDD#2': '+3V3', USB_VDD: '+3V3', ADC_AVDD: '+3V3', VREG_VIN: '+3V3', VREG_VOUT: '+1V1', DVDD: 'DV', GND: 'GND' }), two('C1', '1u', '+1V1', 'GND'), two('C2', '100n', 'DV', 'GND'), z])).filter(x => /DVDD/.test(x.title ?? x.what)); ok(l.some(x => x.state === 'error' && /an Masse/.test(x.title!)) && !l.some(x => x.rule === 'mcu-core-rail' && x.state === 'ok'), `DVDD über ${n} an Masse: ${l.filter(x => x.state === 'error').map(x => x.title).join(' | ') || 'kein Fehler'}`) }
  { const l = strapChecks(build([f1({ VDD: 'VX' }), ...caps, two('C9', '100n', 'VX', 'GND'), two('R9', '0', 'VX', 'GND')])); ok(l.some(x => x.state === 'error' && /VDD liegt über R9 an Masse/.test(x.title ?? '')), 'STM32: VDD-Pin über 0 Ω an Masse') }
  { const l = strapChecks(build([f1({ VDD: 'VX' }), ...caps, two('C9', '100n', 'VX', 'GND'), two('R9', '0', 'VX', '+3V3')])); ok(!l.some(x => /an Masse/.test(x.title ?? '')), 'STM32: VDD-Pin über 0 Ω an 3,3 V ist kein Kurzschluss') }
  const rp = (x: Record<string, string> = {}) => ic('RP2040', { IOVDD: '+3V3', 'IOVDD#2': '+3V3', USB_VDD: '+3V3', ADC_AVDD: '+3V3', VREG_VIN: '+3V3', VREG_VOUT: '+1V1', DVDD: '+1V1', QSPI_SS: 'SS', USB_DP: 'DP', USB_DM: 'DM', XIN: 'XI', XOUT: 'XO', SWCLK: 'SWCLK', SWDIO: 'SWDIO', GND: 'GND', ...x })
  const fl: PartDef = ['U2', 'W25Q16', { 1: 'SS', 8: '+3V3', 4: 'GND' }], c11 = two('C9', '1u', '+1V1', 'GND'), y12: PartDef = ['Y1', '12MHz', { 1: 'XI', 2: 'XO' }]
  is(build([rp(), fl, c11, ...caps, y12]), 'mcu-boot', 'ok', 'QSPI_SS nur am Flash')
  is(build([rp(), fl, c11, ...caps, two('R1', '10k', 'SS', 'GND')]), 'mcu-boot', 'error', 'QSPI_SS mit Pull-down')
  is(build([rp(), fl, c11, two('SW1', 'BOOT', 'SS', 'GND')]), 'mcu-bootsel', 'warn', 'BOOTSEL-Taster ohne 1 kΩ')
  ok(!all(build([rp(), fl, c11, two('SW1', 'BOOT', 'SB', 'GND'), two('R1', '1k', 'SS', 'SB')]), 'mcu-bootsel').length && all(build([rp(), fl, c11, two('SW1', 'BOOT', 'SB', 'GND'), two('R1', '1k', 'SS', 'SB')]), 'mcu-boot').every(x => x.state === 'ok'), 'BOOTSEL-Taster über 1 kΩ in Ordnung')
  is(build([rp(), fl, ...caps]), 'mcu-core-cap', 'error', 'VREG_VOUT ohne Kondensator')
  is(build([rp(), fl, c11, ['Y1', '16MHz', { 1: 'XI', 2: 'XO' }]]), 'mcu-crystal', 'warn', '16-MHz-Quarz am RP2040')
  is(build([rp(), fl, c11, y12]), 'mcu-crystal', 'ok', '12-MHz-Quarz')
  is(build([rp(), fl, c11, ['J1', 'USB', { 1: 'DP', 2: 'DM', 3: 'GND' }]]), 'mcu-usb', 'warn', 'USB ohne 27 Ω')
  const esd = (a: string, b: string, o = a, q = b): PartDef => ['U3', 'USBLC6-2SC6', { 1: a, 2: 'GND', 3: b, 4: q, 5: '+5V', 6: o }, { lib: 'Package_TO_SOT_SMD:SOT-23-6', pins: { 1: 'I/O1', 2: 'GND', 3: 'I/O2', 4: 'I/O2', 5: 'VBUS', 6: 'I/O1' } }]
  is(build([rp(), fl, c11, esd('DP', 'DM', 'JP', 'JM'), ['J1', 'USB', { 1: 'JP', 2: 'JM', 3: 'GND' }]]), 'mcu-usb', 'warn', 'USB nur über den Schutzbaustein, ohne 27 Ω: gemeldet')
  is(build([rp(), fl, c11, esd('DP', 'DM')]), 'mcu-usb', 'unknown', 'USB endet am Schutzbaustein: nicht geprüft statt in Ordnung')
  is(build([rp(), fl, c11, ['J1', 'USB', { 1: 'JP', 2: 'JM', 3: 'GND' }], two('R1', '1k', 'DP', 'JP'), two('R2', '1k', 'DM', 'JM')]), 'mcu-usb', 'warn', 'USB über 1 kΩ statt 27 Ω')
  is(build([rp(), fl, c11, ['J1', 'USB', { 1: 'DP', 2: 'DM', 3: 'GND' }], two('R1', '1k5', 'DP', '+3V3')]), 'mcu-usb', 'warn', 'ein Pull-up an D+ gilt nicht als Serienwiderstand')
  // Kernspannung: Datenblatt RP2040, Tab. 655: DVDD höchstens 1,16 V
  is(build([rp(), fl, c11]), 'mcu-core-rail', 'ok', 'DVDD am eingebauten Regler')
  is(build([rp({ DVDD: 'KERN', VREG_VOUT: 'KERN' }), fl, two('C9', '1u', 'KERN', 'GND')]), 'mcu-core-rail', 'ok', 'DVDD am eingebauten Regler, Netz ohne Spannung im Namen')
  is(build([rp({ DVDD: '+3V3' }), fl, c11]), 'mcu-core-rail', 'error', 'DVDD direkt an 3,3 V')
  is(build([rp({ DVDD: '+5V' }), fl, c11]), 'mcu-core-rail', 'error', 'DVDD an einer anderen Schiene (5 V)')
  is(build([rp({ DVDD: '+1V2' }), fl, c11]), 'mcu-core-rail', 'warn', 'DVDD an 1,2 V: über dem Bereich des Datenblatts')
  for (const [x, what] of [[two('FB1', '600R@100MHz', '+1V1', 'KERN'), 'einen Ferrit'], [two('R7', '0R', '+1V1', 'KERN'), '0 Ω']] as [PartDef, string][]) is(build([rp({ DVDD: 'KERN' }), fl, c11, x, two('C8', '100n', 'KERN', 'GND')]), 'mcu-core-rail', 'ok', `DVDD über ${what} am eingebauten Regler`)
  for (const x of [two('FB1', '600R@100MHz', 'REG', 'KERN'), two('R7', '0R', 'REG', 'KERN')]) is(build([rp({ DVDD: 'KERN', VREG_VOUT: 'REG' }), fl, two('C9', '1u', 'REG', 'GND'), x, two('C8', '100n', 'KERN', 'GND')]), 'mcu-core-rail', 'ok', `DVDD über ${x[0]} am Regler, Netze ohne Spannung im Namen`)
  for (const x of [two('FB1', '600R@100MHz', '+3V3', 'KERN'), two('R7', '0R', '+3V3', 'KERN')]) is(build([rp({ DVDD: 'KERN' }), fl, c11, x, two('C8', '100n', 'KERN', 'GND')]), 'mcu-core-rail', 'error', `DVDD über ${x[0]} an 3,3 V`)
  is(build([rp({ DVDD: 'EXT' }), fl, c11, two('C8', '100n', 'EXT', 'GND')]), 'mcu-core-rail', 'unknown', 'DVDD an unbekannter Quelle: nicht geprüft')
  is(build([rp({ DVDD: '+5V', VREG_VOUT: '+5V' }), fl, c11]), 'mcu-core-cap', 'error', 'Reglerausgang VREG_VOUT an 5 V')
  { const b = build([rp({ DVDD: '+3V3' }), fl, c11, ...caps, y12]), l = designReview(b); ok(l.some(x => x.severity === 'error' && /DVDD/.test(x.title)), 'DVDD an 3,3 V steht als Fehler in der Entwurfsprüfung') }
  is(build([rp(), fl, c11, ['J1', 'USB', { 1: 'JP', 2: 'JM', 3: 'GND' }], two('R1', '27', 'DP', 'JP'), two('R2', '27', 'DM', 'JM')]), 'mcu-usb', 'ok', 'USB mit 27 Ω')
  const d21 = (parts: PartDef[], core = 'VCORE') => build([ic('ATSAMD21G18A', { VDDIO: '+3V3', VDDIN: '+3V3', VDDANA: '+3V3', VDDCORE: core, GND: 'GND', PA30: 'SWCLK', PA31: 'SWDIO', RESETN: 'RST' }), ...caps, swd, ...parts])
  is(d21([two('C9', '1u', 'VCORE', 'GND')]), 'mcu-pullup', 'warn', 'SAMD21: SWCLK ohne Pull-up')
  is(d21([two('C9', '1u', '+5V', 'GND')], '+5V'), 'mcu-core-cap', 'error', 'SAMD21: VDDCORE an einer fremden Schiene (5 V)')
  is(d21([two('C9', '1u', '+1V2', 'GND')], '+1V2'), 'mcu-core-cap', 'ok', 'SAMD21: Netz +1V2 am Kernausgang ist richtig')
  is(d21([two('C9', '1u', 'VCORE', 'GND'), two('R1', '1k', 'SWCLK', '+3V3')]), 'mcu-pullup', 'ok', 'SAMD21: SWCLK mit 1 kΩ')
  const avr = (x: Record<string, string>, more: PartDef[] = []) => build([ic('ATmega328P-AU', { VCC: '+5V', 'VCC#2': '+5V', AVCC: '+5V', GND: 'GND', 'RESET/PC6': 'RST', 'PB3/MOSI': 'A', 'PB4/MISO': 'B', 'PB5/SCK': 'C', PD0: '', ...x }), two('C1', '100n', '+5V', 'GND'), ...more])
  is(avr({ AVCC: '' }), 'mcu-supply-pin', 'error', 'ATmega: AVCC offen', 'AVCC')
  is(avr({}, [two('R1', '1k', 'RST', '+5V')]), 'mcu-reset', 'warn', 'ATmega: 1 kΩ an RESET ist zu wenig')
  is(avr({}, [two('R1', '10k', 'RST', '+5V')]), 'mcu-reset', 'ok', 'ATmega: 10 kΩ an RESET')
  is(avr({ PD0: '+12V' }), 'mcu-io-level', 'error', 'ATmega: 12 V am Pin')
  const nrf = (p: string) => build([ic('nRF52832-QFAA', { VDD: '+3V3', 'VDD#2': '+3V3', DEC1: 'D1', DEC4: 'D4', VSS: 'GND', 'P0.21/nRESET': '', 'P0.02': p, SWDIO: 'SWDIO', SWDCLK: 'SWCLK' }), ...caps, two('C8', '100n', 'D1', 'GND')])
  is(nrf('+5V'), 'mcu-io-level', 'error', 'nRF52: 5 V am Pin'); is(nrf(''), 'mcu-core-cap', 'warn', 'nRF52: DEC4 ohne Kondensator', 'DEC4')
  const ch = (pin: string) => build([ic('CH32V003F4P6', { VDD: '+3V3', VSS: 'GND', 'PD7/NRST': '', 'PD1/SWIO': 'SW', 'PC1/SDA': pin === 'PC1' ? '+5V' : '', 'PC4/A2': pin === 'PC4' ? '+5V' : '', PD0: '', PD2: '' }), ...caps])
  is(ch('PC4'), 'mcu-io-level', 'warn', 'CH32V003: 5 V an PC4 (nicht FT)'); ok(!all(ch('PC1'), 'mcu-io-level').some(x => x.state === 'warn' || x.state === 'error'), 'CH32V003: 5 V an PC1 (FT) erlaubt')
}

console.log('nicht geprüft bleibt sichtbar')
{
  const b = build([ic('STM32L072CZT6', { VDD: '+3V3', VSS: 'GND', A: '', B: '', C: '', D: '', E: '', F: '' }), ...caps]), r = designReview(b)
  ok(r.some(x => x.rule === 'mcu-offen' && /STM32L072CZT6/.test(x.detail)) && !r.some(x => x.rule === 'mcu-ok'), 'Controller ohne Daten: „nicht geprüft", kein „in Ordnung"')
  is(build([ic('XIAO-nRF52840-Plus', { VDD: '+3V3', GND: 'GND', A: '', B: '', C: '', D: '', E: '', F: '' })]), 'mcu-start', 'unknown', 'Fertigmodul wird nicht wie der nackte Chip geprüft')
}

console.log('ESP32')
{
  const esp = (value: string, pins: Record<string, string>, more: PartDef[] = [], lib?: string) => { const b = build([ic(value, { '3V3': '+3V3', GND: 'GND', ...pins }, 'U1', lib), ...more]); return esp32Rules(b, netVoltages(b)) }
  ok(espChip({ value: 'ESP32-P4NRW32', props: {}, lib: '', ref: 'U1' } as unknown as Footprint) === 'esp32p4' && ESP_RULES.esp32p4.uart.join() === '37,38', 'ESP32-P4 bekannt')
  ok(esp('ESP32-WROOM-32E', { EN: 'E', IO5: 'B' }).some(x => x.rule === 'esp32-en') && ['ESP32_DEV_BOARD', 'HUZZAH32', 'TTGO LoRa32', 'ESP32-S3-Zero'].every(n => !esp(n, { EN: 'E', IO5: 'B' }).some(x => /nicht angeschlossen/.test(x.title))), 'offener EN-Pin: Fehler am Modul, nicht an fertigen Boards mit eigenem Pull-up')
  ok(esp('ESP32-P4', { GPIO35: 'B' }, [two('R1', '10k', 'B', 'GND')]).some(x => x.rule === 'esp32-strap' && x.severity === 'error'), 'P4: Pull-down an GPIO35 verhindert den Start')
  ok(!esp('ESP32-P4', { GPIO35: 'B' }, [two('R1', '10k', 'B', '+3V3')]).some(x => x.rule === 'esp32-strap'), 'P4: Pull-up an GPIO35 in Ordnung')
  ok(esp('ESP32-WROOM-32E', { IO5: 'B' }, [two('R1', '10k', 'B', 'GND')]).every(x => x.rule !== 'esp32-strap' || x.severity === 'info'), 'ESP32: Pull-down an GPIO5 ändert nur das SDIO-Timing – Hinweis, kein Fehler')
  ok(esp('ESP32-WROOM-32E', { IO12: 'B' }, [two('R1', '10k', 'B', '+3V3')]).some(x => x.rule === 'esp32-strap' && x.severity === 'error'), 'ESP32: Pull-up an GPIO12 bleibt ein Fehler')
  const fl: PartDef = ['U2', 'W25Q32', { 1: 'CS', 8: '+3V3', 4: 'GND' }]
  ok(!esp('ESP32-S3', { SPICS0: 'CS' }, [fl]).some(x => x.rule === 'esp32-flash'), 'Chip ohne Modul: Flash an den Flash-Pins ist richtig')
  ok(esp('ESP32-S3', { SPICS0: 'LED' }, [two('R1', '1k', 'LED', 'GND')]).some(x => x.rule === 'esp32-flash') && esp('ESP32-WROOM-32E', { CMD: 'CS' }, [fl]).some(x => x.rule === 'esp32-flash'), 'Last am Flash-Pin und Flash-Pin eines Moduls bleiben Fehler')
  const q = (mhz: string) => build([ic('ESP32-S3', { XTAL_P: 'XP', XTAL_N: 'XN', VDD: '+3V3', GND: 'GND', IO1: '', IO2: '', IO4: '', IO5: '' }), ['Y1', mhz, { 1: 'XP', 2: 'XN' }]])
  ok(esp('ESP32-C6-MINI-1-N4', { EN: 'E', IO4: 'A', IO8: 'H', IO9: 'H' }, [two('R1', '10k', 'H', '+3V3'), two('R2', '10k', 'A', 'GND')]).some(x => x.rule === 'esp32-strap' && x.severity === 'info' && /IO4/.test(x.title)), 'ESP32-C6: IO4 ist ein Startpin (Datenblatt Tab. 3-1), Hinweis ohne Fehler')
  is(q('26MHz'), 'mcu-crystal', 'warn', 'ESP32-S3: 26 MHz falsch'); is(q('40MHz'), 'mcu-crystal', 'ok', 'ESP32-S3: 40 MHz richtig')
}
console.log(failed ? `\n${failed} Fehler` : '\nalle Prüfungen bestanden'); process.exit(failed ? 1 : 0)
