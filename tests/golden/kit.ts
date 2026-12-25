// Baukasten für selbst gebaute Musterplatinen: Bauteile, Bahnen, Vias und Flächen als Code. Aus den Bauteilangaben entsteht der
// Schaltplan gleich mit, dazu ein kleiner erfundener Teilekatalog. Kein Autorouter und keine fremde Datei: Jede Platine steht
// so da, wie sie hier geschrieben ist, unabhängig davon, was das Programm selbst verlegen würde.
import type { Board, Footprint, Graphic, Pad, Vec2 } from '../../src/core/model'
import { genFootprint, type FpSpec, type FpSpecPad } from '../../src/core/library/fpgen'
import { boxSymbol, dipSides } from '../../src/core/library/symgen'
import { flipFootprint, placeFootprint } from '../../src/core/edit/edit'
import { refillZones } from '../../src/core/edit/pour'
import { emptySchematic, toSheet } from '../../src/core/schematic/schematic'
import { emptyBoard, withPinNames } from '../../src/core/schematic/toBoard'
import { rulesOf, type DesignRules } from '../../src/core/rules'
import type { PartInfo } from '../../src/core/export/order'
import { cplCorrection, cplKey } from '../../src/core/export/jlc'

export type Katalog = Record<string, PartInfo | null>

// ---------------------------------------------------------------- Bauformen
type Form = Partial<FpSpec> & { kind: FpSpec['kind'] }
const spec = (name: string, f: Form): FpSpec => ({ name, descr: '', n: 2, rows: 1, pitch: 0, span: 0, padW: 1, padH: 1, drill: 0, ep: 0, bodyW: 0, bodyH: 0, pads: [], ...f })
const smd = (num: string, x: number, y: number, w: number, h: number): FpSpecPad => ({ num, x, y, w, h, shape: 'rect', drill: 0 })
const tht = (num: string, x: number, y: number, d: number, drill: number): FpSpecPad => ({ num, x, y, w: d, h: d, shape: 'circle', drill })
const chip = (span: number, padW: number, padH: number, bodyW: number, bodyH: number): Form => ({ kind: 'chip', span, padW, padH, bodyW, bodyH })
const free = (bodyW: number, bodyH: number, pads: FpSpecPad[]): Form => ({ kind: 'free', n: pads.length, bodyW, bodyH, pads })
const usbPads = () => {
  const y = -4.05, x: [string, number, number][] = [['A1', -3.25, 0.6], ['A4', -2.45, 0.6], ['B8', -1.75, 0.3], ['A5', -1.25, 0.3], ['B7', -0.75, 0.3], ['A6', -0.25, 0.3], ['A7', 0.25, 0.3], ['B6', 0.75, 0.3], ['A8', 1.25, 0.3], ['B5', 1.75, 0.3], ['A9', 2.45, 0.6], ['A12', 3.25, 0.6]]
  return [...x.map(([n, px, w]) => smd(n, px, y, w, 1.45)), ...[-4.32, 4.32].flatMap(px => [-3.13, 1.05].map((py): FpSpecPad => ({ num: 'S1', x: px, y: py, w: 1.1, h: 2.1, shape: 'oval', drill: 0.6 })))]
}
/** Bauform → Maße. Die Namen folgen der üblichen Schreibweise, damit die Gehäuseerkennung sie einordnen kann; die Maße sind Datenblattmaße. */
export const FORM: Record<string, Form> = {
  R_0603_1608Metric: chip(1.65, 0.8, 0.95, 1.6, 0.8), C_0603_1608Metric: chip(1.55, 0.9, 0.95, 1.6, 0.8), C_0805_2012Metric: chip(1.9, 1, 1.45, 2, 1.25), C_1206_3216Metric: chip(2.95, 1.15, 1.8, 3.2, 1.6),
  R_1206_3216Metric: chip(2.925, 1.125, 1.75, 3.2, 1.6), LED_0805_2012Metric: chip(1.875, 0.975, 1.4, 2, 1.25), D_SMA: chip(4, 2.5, 1.8, 4.3, 2.6), 'D_SOD-123': chip(3.3, 0.9, 1.2, 2.7, 1.6),
  CP_Elec_8x10: chip(6.5, 3.5, 1.6, 8.3, 8.3), L_12x12mm_H8mm: chip(9.9, 2.9, 5.4, 12, 12), L_0603_1608Metric: chip(1.575, 0.875, 0.95, 1.6, 0.8), Fuse_1206_3216Metric: chip(2.8, 1.25, 1.75, 3.2, 1.6),
  'SOT-23': free(1.3, 2.9, [smd('1', -0.94, -0.95, 1.475, 0.6), smd('2', -0.94, 0.95, 1.475, 0.6), smd('3', 0.94, 0, 1.475, 0.6)]),
  'SOT-23-5': free(1.6, 2.9, [smd('1', -1.1375, -0.95, 1.325, 0.6), smd('2', -1.1375, 0, 1.325, 0.6), smd('3', -1.1375, 0.95, 1.325, 0.6), smd('4', 1.1375, 0.95, 1.325, 0.6), smd('5', 1.1375, -0.95, 1.325, 0.6)]),
  'LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm': free(5, 5, [smd('1', -2.45, -1.6, 1.5, 1), smd('2', -2.45, 1.6, 1.5, 1), smd('3', 2.45, 1.6, 1.5, 1), smd('4', 2.45, -1.6, 1.5, 1)]),
  'SOT-223-3_TabPin2': free(3.5, 6.5, [smd('1', -3.15, -2.3, 2, 1.5), smd('2', -3.15, 0, 2, 1.5), smd('3', -3.15, 2.3, 2, 1.5), smd('2', 3.15, 0, 2, 3.8)]),
  'TO-263-5_TabPin3': free(9, 10, [...[1, 2, 3, 4, 5].map(i => smd(String(i), -7.65, (i - 3) * 1.7, 4.6, 1.1)), smd('3', 3.025, 0, 9.4, 10.8)]),
  'SOIC-8_3.9x4.9mm_P1.27mm': { kind: 'dual', n: 8, pitch: 1.27, span: 4.95, padW: 1.95, padH: 0.6, bodyW: 3.9, bodyH: 4.9 },
  'SOIC-8-1EP_3.9x4.9mm_P1.27mm_EP2.41x3.3mm': { kind: 'dual', n: 8, pitch: 1.27, span: 4.95, padW: 1.95, padH: 0.6, ep: 2.4, bodyW: 3.9, bodyH: 4.9 },
  'TQFP-32_7x7mm_P0.8mm': { kind: 'quad', n: 32, pitch: 0.8, span: 8.35, padW: 1.5, padH: 0.55, bodyW: 7, bodyH: 7 },
  'Crystal_SMD_3225-4Pin_3.2x2.5mm': free(3.2, 2.5, [smd('1', -1.1, 0.85, 1.4, 1.2), smd('2', 1.1, 0.85, 1.4, 1.2), smd('3', 1.1, -0.85, 1.4, 1.2), smd('4', -1.1, -0.85, 1.4, 1.2)]),
  'PinHeader_1x02_P2.54mm_Vertical': { kind: 'header', n: 2, pitch: 2.54, span: 2.54, padW: 1.7, padH: 1.7, drill: 1 }, 'PinHeader_1x03_P2.54mm_Vertical': { kind: 'header', n: 3, pitch: 2.54, span: 2.54, padW: 1.7, padH: 1.7, drill: 1 },
  'PinHeader_1x04_P2.54mm_Vertical': { kind: 'header', n: 4, pitch: 2.54, span: 2.54, padW: 1.7, padH: 1.7, drill: 1 },
  'TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal': free(10.16, 9.8, [tht('1', -2.54, 0, 2.6, 1.3), tht('2', 2.54, 0, 2.6, 1.3)]),
  'TerminalBlock_Phoenix_GMKDS-3-2-7.62_1x02_P7.62mm_Horizontal': free(15.24, 11.2, [tht('1', -3.81, 0, 2.8, 1.4), tht('2', 3.81, 0, 2.8, 1.4)]),
  'Fuseholder_Clip-5x20mm_Horizontal_Open': free(22.6, 6.5, [tht('1', -11.25, 0, 2.8, 1.3), tht('2', 11.25, 0, 2.8, 1.3)]),
  'Converter_ACDC_HiLink_HLK-PMxx': free(34, 20.2, [tht('1', -14.7, -2.65, 2.3, 1), tht('2', -14.7, 2.65, 2.3, 1), tht('3', 14.7, -7.7, 2.3, 1), tht('4', 14.7, 7.7, 2.3, 1)]),
  'Relay_SPST_Omron-G5RL-1A': free(29, 12.7, [tht('1', -10, -3.75, 2.2, 1.2), tht('2', -10, 3.75, 2.2, 1.2), tht('3', 10, -3.75, 2.5, 1.3), tht('4', 10, 3.75, 2.5, 1.3)]),
  'USB_C_Receptacle_HRO_TYPE-C-31-M-12': free(8.94, 7.3, usbPads()),
  'ESP32-C3-WROOM-02': free(18, 20, [...Array.from({ length: 9 }, (_, i) => smd(String(i + 1), -8.75, -4 + i * 1.5, 1.5, 0.9)), ...Array.from({ length: 9 }, (_, i) => smd(String(i + 10), 8.75, 8 - i * 1.5, 1.5, 0.9)), smd('19', 0, 1.5, 2.9, 2.9)]),
  MountingHole_3_2mm: free(3.2, 3.2, []), Fiducial_1mm_Mask2mm: free(1, 1, [{ num: '', x: 0, y: 0, w: 1, h: 1, shape: 'circle', drill: 0 }]),
  Randkontakt_1x04_P2mm: { kind: 'header', n: 4, pitch: 2, span: 2, padW: 1.4, padH: 1.4, drill: 0.8 }
}
/** Footprint einer Bauform im Ursprung (Langlöcher der USB-Buchse von Hand: der Generator kennt nur runde Bohrungen) */
export function form(name: string, lib = 'Muster'): Footprint {
  const f = genFootprint(spec(name, FORM[name]))
  const pads = f.pads.map((p): Pad => p.num === 'S1' ? { ...p, drill: { d: 0.6, w: 1.6 } } : p)
  // Der Generator hält den Druck 0,175 mm vom Pad ab, geprüft wird gegen die Lötstopp-Öffnung (Pad + 0,05 mm): Enden etwas kürzen
  const graphics = f.graphics.filter(g => !(pads.some(p => p.num === 'S1') && g.shape.t === 'circle')).map((g): Graphic => {
    if (g.layer !== 'F.SilkS' || g.shape.t !== 'line') return g
    const { a, b, w } = g.shape, l = Math.hypot(b.x - a.x, b.y - a.y), k = 0.08 / l, d = { x: (b.x - a.x) * k, y: (b.y - a.y) * k }
    return { ...g, shape: { t: 'line', a: { x: a.x + d.x, y: a.y + d.y }, b: { x: b.x - d.x, y: b.y - d.y }, w } }
  })
  // Polung sichtbar neben Pad 1: Balken an der Kathode, Pluszeichen am Elko
  const p1 = /^(LED|D|CP)_/.test(name) ? pads.find(p => p.num === '1') : undefined
  if (p1) {
    const x = p1.local.x - p1.size.x / 2 - 0.35, y = p1.local.y, strich = (a: Vec2, b: Vec2): Graphic => ({ layer: 'F.SilkS', shape: { t: 'line', a, b, w: 0.15 } })
    if (/^CP_/.test(name)) graphics.push(strich({ x: x - 0.7, y }, { x, y }), strich({ x: x - 0.3, y: y - 0.4 }, { x: x - 0.3, y: y + 0.4 }))
    else graphics.push(strich({ x, y: y - p1.size.y / 2 }, { x, y: y + p1.size.y / 2 }))
  }
  // Bezeichner auf die Zeichnungslage: im Bestückungsdruck lägen sie bei enger Bestückung auf fremden Pads
  return { ...f, lib: `${lib}:${name}`, pads, graphics, localGraphics: graphics, texts: f.texts.map(t => ({ ...t, layer: 'F.Fab' })) }
}

// ---------------------------------------------------------------- Bauteiltypen
interface Typ {
  form: string; pkg: string; value?: string
  /** „Name/Pinart" je Pinnummer; fehlt die Art, ist der Pin passiv */
  pins: Record<string, string>
  /** Katalogtext; {v} = Wert */
  text?: string; cat?: string
}
const two = { 1: '~', 2: '~' }, atmega: Record<string, string> = {
  1: 'PD3/bidirectional', 2: 'PD4/bidirectional', 3: 'GND/power_in', 4: 'VCC/power_in', 5: 'GND/power_in', 6: 'VCC/power_in', 7: 'XTAL1/input', 8: 'XTAL2/output', 9: 'PD5/bidirectional', 10: 'PD6/bidirectional', 11: 'PD7/bidirectional',
  12: 'PB0/bidirectional', 13: 'PB1/bidirectional', 14: 'PB2/bidirectional', 15: 'PB3/bidirectional', 16: 'PB4/bidirectional', 17: 'PB5/bidirectional', 18: 'AVCC/power_in', 19: 'ADC6/input', 20: 'AREF/passive', 21: 'GND/power_in', 22: 'ADC7/input',
  23: 'PC0/bidirectional', 24: 'PC1/bidirectional', 25: 'PC2/bidirectional', 26: 'PC3/bidirectional', 27: 'PC4/bidirectional', 28: 'PC5/bidirectional', 29: 'RESET/input', 30: 'PD0/bidirectional', 31: 'PD1/bidirectional', 32: 'PD2/bidirectional'
}
export const TYP: Record<string, Typ> = {
  R: { form: 'R_0603_1608Metric', pkg: '0603', pins: two, text: '{v}Ω ±1% 100mW 0603 Chip Resistor', cat: 'Chip Resistor' },
  R1206: { form: 'R_1206_3216Metric', pkg: '1206', pins: two, text: '{v}Ω ±1% 250mW 1206 Chip Resistor', cat: 'Chip Resistor' },
  C: { form: 'C_0603_1608Metric', pkg: '0603', pins: two, text: '{v} ±10% X7R 0603 MLCC', cat: 'Multilayer Ceramic Capacitors MLCC' },
  C0805: { form: 'C_0805_2012Metric', pkg: '0805', pins: two, text: '{v} ±10% X7R 0805 MLCC', cat: 'Multilayer Ceramic Capacitors MLCC' },
  C1206: { form: 'C_1206_3216Metric', pkg: '1206', pins: two, text: '{v} ±10% X7R 1206 MLCC', cat: 'Multilayer Ceramic Capacitors MLCC' },
  ELKO: { form: 'CP_Elec_8x10', pkg: 'SMD,D8xL10mm', pins: { 1: '+', 2: '-' }, text: '{v} ±20% SMD Aluminum Electrolytic', cat: 'Aluminum Electrolytic Capacitors' },
  L: { form: 'L_12x12mm_H8mm', pkg: 'SMD,12x12mm', pins: two, text: '{v} ±20% 4A 40mΩ Power Inductor', cat: 'Power Inductors' },
  LED: { form: 'LED_0805_2012Metric', pkg: '0805', pins: { 1: 'K', 2: 'A' }, text: '{v} 0805 LED', cat: 'LED' },
  SMA: { form: 'D_SMA', pkg: 'SMA', pins: { 1: 'K', 2: 'A' }, text: '{v} SMA Diode', cat: 'Diodes' }, SOD: { form: 'D_SOD-123', pkg: 'SOD-123', pins: { 1: 'K', 2: 'A' }, text: '{v} SOD-123 Diode', cat: 'Diodes' },
  NMOS: { form: 'SOT-23', pkg: 'SOT-23', pins: { 1: 'G/input', 2: 'S', 3: 'D' }, text: '{v} N-Channel MOSFET SOT-23', cat: 'MOSFETs' },
  PEGEL: { form: 'SOT-23-5', pkg: 'SOT-23-5', value: 'SN74AHCT1G125', pins: { 1: 'OE/input', 2: 'A/input', 3: 'GND/power_in', 4: 'Y/output', 5: 'VCC/power_in' }, text: '{v} Buffer SOT-23-5', cat: 'Buffers' },
  ALED: { form: 'LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm', pkg: 'SMD5050-4P', value: 'WS2812B', pins: { 1: 'VDD/power_in', 2: 'DOUT/output', 3: 'VSS/power_in', 4: 'DIN/input' }, text: '{v} RGB LED', cat: 'RGB LEDs' },
  LDO: { form: 'SOT-223-3_TabPin2', pkg: 'SOT-223', value: 'AMS1117-3.3', pins: { 1: 'GND/power_in', 2: 'VO/power_out', 3: 'VI/power_in' }, text: '{v} 1A LDO SOT-223', cat: 'Voltage Regulators' },
  BUCK: { form: 'TO-263-5_TabPin3', pkg: 'TO-263-5', value: 'LM2596S-5.0', pins: { 1: 'VIN/power_in', 2: 'OUT/output', 3: 'GND/power_in', 4: 'FB/input', 5: 'ON/OFF/input' }, text: '{v} 3A 150kHz Buck TO-263-5', cat: 'DC-DC Converters' },
  MOT: { form: 'SOIC-8-1EP_3.9x4.9mm_P1.27mm_EP2.41x3.3mm', pkg: 'SOIC-8-EP', value: 'DRV8871DDA', pins: { 1: 'GND/power_in', 2: 'IN2/input', 3: 'IN1/input', 4: 'ILIM/passive', 5: 'VM/power_in', 6: 'OUT1/output', 7: 'PGND/power_in', 8: 'OUT2/output', 9: 'EP/passive' }, text: '{v} Motor Driver', cat: 'Motor Driver ICs' },
  MCU: { form: 'TQFP-32_7x7mm_P0.8mm', pkg: 'TQFP-32', value: 'ATmega328P-AU', pins: atmega, text: '{v} 8-bit MCU TQFP-32', cat: 'Microcontrollers' },
  EEP: { form: 'SOIC-8_3.9x4.9mm_P1.27mm', pkg: 'SOIC-8', value: 'AT24C02C', pins: { 1: 'A0/input', 2: 'A1/input', 3: 'A2/input', 4: 'GND/power_in', 5: 'SDA/bidirectional', 6: 'SCL/input', 7: 'WP/input', 8: 'VCC/power_in' }, text: '{v} EEPROM SOIC-8', cat: 'EEPROM' },
  WROOM: { form: 'ESP32-C3-WROOM-02', pkg: 'SMD,18x20mm', value: 'ESP32-C3-WROOM-02', pins: { 1: '3V3/power_in', 2: 'EN/input', 3: 'IO4/bidirectional', 4: 'IO5/bidirectional', 5: 'IO6/bidirectional', 6: 'IO7/bidirectional', 7: 'IO8/bidirectional', 8: 'IO9/bidirectional', 9: 'GND/power_in', 10: 'IO10/bidirectional', 11: 'RXD0/bidirectional', 12: 'TXD0/bidirectional', 13: 'IO18/bidirectional', 14: 'IO19/bidirectional', 15: 'IO3/bidirectional', 16: 'IO2/bidirectional', 17: 'IO1/bidirectional', 18: 'IO0/bidirectional', 19: 'EP/passive' }, text: '{v} WiFi Module', cat: 'WiFi Modules' },
  QUARZ: { form: 'Crystal_SMD_3225-4Pin_3.2x2.5mm', pkg: 'SMD3225-4P', pins: { 1: '1', 2: 'GND', 3: '3', 4: 'GND' }, text: '{v} 20pF SMD3225-4P Crystal', cat: 'Crystals' },
  USBC: { form: 'USB_C_Receptacle_HRO_TYPE-C-31-M-12', pkg: 'SMD', value: 'USB-C', pins: { A1: 'GND', A4: 'VBUS', A5: 'CC1', A6: 'D+', A7: 'D-', A8: 'SBU1', A9: 'VBUS', A12: 'GND', B5: 'CC2', B6: 'D+', B7: 'D-', B8: 'SBU2', S1: 'SHIELD' }, text: 'USB-C 16P Receptacle', cat: 'USB Connectors' },
  SI: { form: 'Fuse_1206_3216Metric', pkg: '1206', pins: two, text: '{v} 1206 PTC Resettable Fuse', cat: 'Resettable Fuses' },
  ST2: { form: 'PinHeader_1x02_P2.54mm_Vertical', pkg: 'Plugin', pins: two }, ST3: { form: 'PinHeader_1x03_P2.54mm_Vertical', pkg: 'Plugin', pins: { 1: '~', 2: '~', 3: '~' } }, ST4: { form: 'PinHeader_1x04_P2.54mm_Vertical', pkg: 'Plugin', pins: { 1: '~', 2: '~', 3: '~', 4: '~' } },
  KL: { form: 'TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', pkg: 'Plugin', pins: two }, NKL: { form: 'TerminalBlock_Phoenix_GMKDS-3-2-7.62_1x02_P7.62mm_Horizontal', pkg: 'Plugin', pins: two },
  HALTER: { form: 'Fuseholder_Clip-5x20mm_Horizontal_Open', pkg: 'Plugin', pins: two }, RELAIS: { form: 'Relay_SPST_Omron-G5RL-1A', pkg: 'Plugin', value: 'G5RL-1A 5V', pins: { 1: 'A1', 2: 'A2', 3: '13', 4: '14' } },
  NETZTEIL: { form: 'Converter_ACDC_HiLink_HLK-PMxx', pkg: 'Plugin', value: 'HLK-PM01', pins: { 1: 'AC/L', 2: 'AC/N', 3: '-Vo/power_out', 4: '+Vo/power_out' } },
  RAND: { form: 'Randkontakt_1x04_P2mm', pkg: 'Plugin', pins: { 1: '~', 2: '~', 3: '~', 4: '~' } }
}
const pinOf = (s: string) => { const m = /^(.*)\/(power_in|power_out|input|output|bidirectional|passive|open_collector|tri_state|no_connect)$/.exec(s); return m ? { name: m[1], type: m[2] } : { name: s, type: 'passive' } }

// ---------------------------------------------------------------- Platine
interface Teil { ref: string; typ: string; value: string; nets: Record<string, string>; props: Record<string, string>; dnp?: boolean }
export class Bau {
  b: Board
  katalog: Katalog = {}
  teile: Teil[] = []
  constructor(name: string, w: number, h: number, layers = 2) {
    this.b = emptyBoard(name, w, h)
    if (layers > 2) { const l = ['F.Cu', ...Array.from({ length: layers - 2 }, (_, i) => `In${i + 1}.Cu`), 'B.Cu']; this.b.copperLayers = l; this.b.copperThickness = Object.fromEntries(l.map((x, i) => [x, i && i < layers - 1 ? 0.0152 : 0.035])) }
  }
  net(name: string): number { if (!name || name === '-') return 0; const i = this.b.nets.indexOf(name); return i >= 0 ? i : this.b.nets.push(name) - 1 }
  fp(ref: string): Footprint { const f = this.b.footprints.find(x => x.ref === ref); if (!f) throw Error(`Kein Bauteil ${ref}`); return f }
  /** Pad „U1.3"; bei mehreren gleich nummerierten „U1.2#1" (zweites) */
  pad(s: string): Pad { const [, r, n, k] = /^([^.]+)\.([^#]+)(?:#(\d+))?$/.exec(s)!, l = this.fp(r).pads.filter(p => p.num === n); if (!l[+(k ?? 0)]) throw Error(`Kein Pad ${s}`); return l[+(k ?? 0)] }
  /**
   * Bauteil setzen. typ: Eintrag aus TYP, mit Wert als „R=10k". nets: Netze in der Reihenfolge der Pins, „-" = offen.
   * Die LCSC-Nummer ist erfunden (C99…) und steht samt Angaben im Katalog dieser Platine.
   */
  put(typ: string, ref: string, x: number, y: number, nets: string, o: { rot?: number; side?: 'bottom'; props?: Record<string, string>; dnp?: boolean } = {}): this {
    const [t, v] = typ.split('='), d = TYP[t]; if (!d) throw Error(`Typ ${t} fehlt`)
    const value = v ?? d.value ?? t, names = nets.trim().split(/\s+/), nums = Object.keys(d.pins).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    if (names.length !== nums.length) throw Error(`${ref}: ${nums.length} Pins, ${names.length} Netze`)
    const map = Object.fromEntries(nums.map((n, i) => [n, names[i] === '-' ? '' : names[i]]))
    let hash = 0; for (const c of `${t}=${value}`) hash = (hash * 31 + c.charCodeAt(0)) % 99991
    const code = `C99${String(hash).padStart(5, '0')}`, f0 = form(d.form), hand = d.pkg === 'Plugin'
    const props: Record<string, string> = hand ? { ...o.props } : { LCSC: code, ...o.props }
    if (!hand) this.katalog[props.LCSC] = { mpn: d.value ? value : `${t}-${value}`, descr: (d.text ?? '{v}').replace('{v}', t[0] === 'R' ? value.replace(/^(\d+)([kM])(\d+)$/, '$1.$3$2').replace(/R$/, '') : value), pkg: d.pkg, category: d.cat, stock: 50000, jlc: 'basic', price: 0.01, prices: [{ qty: 1, price: 0.01 }], currency: 'USD' }
    this.b = placeFootprint(this.b, f0, { x, y }, o.rot ?? 0, ref, value)
    const i = this.b.footprints.length - 1
    if (o.side === 'bottom') this.b = flipFootprint(this.b, i)
    this.b.footprints[i] = { ...this.b.footprints[i], props, ...(o.dnp ? { dnp: true } : {}), pads: this.b.footprints[i].pads.map(p => ({ ...p, net: this.net(map[p.num] ?? '') })) }
    this.teile.push({ ref, typ: t, value, nets: map, props, ...(o.dnp ? { dnp: true } : {}) })
    return this
  }
  /** Befestigungsloch ohne Kupfer */
  loch(ref: string, x: number, y: number, d = 3.2): this {
    this.b = placeFootprint(this.b, form('MountingHole_3_2mm', 'MountingHole'), { x, y }, 0, ref, 'M3')
    const f = this.fp(ref); f.excludeFromBom = f.excludeFromPos = true; f.graphics = f.localGraphics = []
    f.pads = [{ num: '', type: 'np_thru', shape: 'circle', at: { x, y }, local: { x: 0, y: 0 }, rot: 0, size: { x: d, y: d }, rratio: 0, drill: { d }, layers: ['F.Mask', 'B.Mask'], net: 0 }]
    return this
  }
  /** Passermarke 1 mm mit 2 mm freiem Lötstopp */
  marke(ref: string, x: number, y: number, side?: 'bottom'): this {
    this.b = placeFootprint(this.b, form('Fiducial_1mm_Mask2mm', 'Fiducial'), { x, y }, 0, ref, 'Passermarke')
    const i = this.b.footprints.length - 1
    if (side) this.b = flipFootprint(this.b, i)
    const f = this.b.footprints[i]
    this.b.footprints[i] = { ...f, role: 'fiducial', excludeFromBom: true, excludeFromPos: true, graphics: [], localGraphics: [], texts: [], pads: f.pads.map(p => ({ ...p, layers: p.layers.filter(l => !l.endsWith('.Paste')), maskGrow: 0.5, clearance: 0.5 })) }
    return this
  }
  /** Punkt aus „U1.3", „12,30" oder „+2,-1" (bezogen auf den letzten Punkt) */
  private at(s: string, last?: Vec2): Vec2 {
    const m = /^(\+?)(-?[\d.]+),(-?[\d.]+)$/.exec(s)
    if (!m) return this.pad(s).at
    const p = { x: +m[2], y: +m[3] }
    return m[1] && last ? { x: last.x + p.x, y: last.y + p.y } : p
  }
  /**
   * Bahn über mehrere Punkte. Liegt ein Stück nicht auf 0/45/90°, bekommt es einen Knick: erst schräg, dann gerade; mit „~" vor dem
   * Ziel erst gerade, dann schräg. „|" und „_" vor dem Ziel: rechtwinklig, zuerst senkrecht bzw. waagrecht.
   */
  way(layer: string, w: number, path: string, net?: string): this {
    const l = path.trim().split(/\s+/), n = net !== undefined ? this.net(net) : this.pad(l.find(s => /^[A-Za-z]/.test(s.replace(/^[~|_]/, '')))!.replace(/^[~|_]/, '')).net
    let a = this.at(l[0])
    const seg = (p: Vec2, q: Vec2) => { if (Math.hypot(p.x - q.x, p.y - q.y) > 1e-4) this.b.tracks.push({ layer, a: { ...p }, b: { ...q }, w, net: n }) }
    for (const raw of l.slice(1)) {
      const how = /^[~|_]/.exec(raw)?.[0], z = this.at(raw.replace(/^[~|_]/, ''), a), dx = z.x - a.x, dy = z.y - a.y, k = Math.min(Math.abs(dx), Math.abs(dy))
      let mid: Vec2 | undefined
      if (how === '|') mid = { x: a.x, y: z.y }
      else if (how === '_') mid = { x: z.x, y: a.y }
      else if (k > 1e-4 && Math.abs(Math.abs(dx) - Math.abs(dy)) > 1e-4) mid = how ? { x: z.x - Math.sign(dx) * k, y: z.y - Math.sign(dy) * k } : { x: a.x + Math.sign(dx) * k, y: a.y + Math.sign(dy) * k }
      if (mid) { seg(a, mid); seg(mid, z) } else seg(a, z)
      a = z
    }
    return this
  }
  via(net: string, ...pts: string[]): this { for (const s of pts) this.b.vias.push({ at: { ...this.at(s) }, d: 0.6, drill: 0.3, net: this.net(net) }); return this }
  /** Pad mit kurzer Bahn auf ein eigenes Via legen (dx, dy vom Pad aus) */
  tap(w: number, ...list: [pad: string, dx: number, dy: number][]): this {
    for (const [s, dx, dy] of list) { const p = this.pad(s), q = { x: p.at.x + dx, y: p.at.y + dy }, bottom = !p.layers.includes('F.Cu'); this.way(bottom ? 'B.Cu' : 'F.Cu', w, `${s} ${q.x},${q.y}`); this.b.vias.push({ at: q, d: 0.6, drill: 0.3, net: p.net }) }
    return this
  }
  /** Kupferfläche; ohne Umriss die ganze Platine */
  pour(layer: string, net: string, o: { x0?: number; y0?: number; x1?: number; y1?: number; pts?: Vec2[]; clearance?: number; connect?: 'relief' | 'solid'; priority?: number } = {}): this {
    const bb = this.b.bbox, x0 = o.x0 ?? bb.minX, y0 = o.y0 ?? bb.minY, x1 = o.x1 ?? bb.maxX, y1 = o.y1 ?? bb.maxY
    this.b.pours = [...(this.b.pours ?? []), { layer, net: this.net(net), outline: o.pts ?? [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], clearance: o.clearance ?? 0.25, edgeClearance: 0.5, minWidth: 0.2, connect: o.connect ?? 'relief', thermalGap: 0.3, spokeWidth: 0.4, removeIslands: true, priority: o.priority ?? 0 }]
    return this
  }
  regeln(r: Partial<DesignRules>): this { this.b.rules = { ...rulesOf(this.b), ...r }; return this }
  /** Schaltplan aus den Angaben der Bauteile: je Bauteil ein Kasten, an jedem Pin die Netzbeschriftung */
  plan(): this {
    const s = emptySchematic()
    this.teile.forEach((t, i) => {
      const d = TYP[t.typ], id = `Muster:${t.typ}`
      s.defs[id] ??= boxSymbol({ name: t.typ, prefix: /^[A-Za-z]+/.exec(t.ref)![0], footprint: '', descr: '', datasheet: '', pins: dipSides(Object.keys(d.pins).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(num => ({ num, ...pinOf(d.pins[num]) }))) })
      const y = { def: id, ref: t.ref, value: t.value, footprint: `Muster:${d.form}`, at: { x: 50.8 + (i % 6) * 63.5, y: 50.8 + Math.floor(i / 6) * 76.2 }, rot: 0, mirror: false, unit: 1, props: { ...t.props }, ...(t.dnp ? { dnp: true } : {}) }
      s.symbols.push(y)
      for (const p of s.defs[id].pins) { const at = toSheet(y, p.at), n = t.nets[p.num]; if (n) s.labels.push({ at, text: n }); else s.nc.push(at) }
    })
    this.b.schematic = s
    return this
  }
  /** Fertige Platine: Flächen gefüllt, Schaltplan dabei; die Nulllage jeder Bauform gilt als in der Bestellvorschau nachgesehen */
  fertig(): Board {
    this.plan()
    const b = withPinNames(refillZones({ ...this.b, edited: false }).board)
    b.cplZero = Object.fromEntries(b.footprints.filter(f => f.props.LCSC && !cplCorrection(b, f).sure).map(f => [cplKey(f), 0]))
    return b
  }
}
