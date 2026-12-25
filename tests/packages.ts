// Gehäuseerkennung: Bauform, Körpermaße und Höhe aus Namen, Referenz und Anordnung der Pads
//   npx tsx tests/packages.ts
// Alle Bauformen hier sind selbst gebaut (nur Name + Pads), Sollmaße nach JEDEC/EIA/IPC-7351 bzw. Datenblatt der Bauform.
import type { Footprint, Pad, Graphic } from '../src/core/model'
import { classify, type PkgKind } from '../src/core/packages'
import { bodySig } from '../src/core/modelBody'
import { bodySpan } from '../src/core/partBody'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

type P = [x: number, y: number, w: number, h: number, drill?: number]
const pad = ([x, y, w, h, d]: P, i: number, num = String(i + 1)): Pad => ({
  num, type: d ? 'thru' : 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, net: 0,
  layers: d ? ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : ['F.Cu', 'F.Mask', 'F.Paste'], ...(d ? { drill: { d } } : {})
})
const fp = (lib: string, ref: string, value: string, pads: P[], fab?: [number, number, number, number], extra: Partial<Footprint> = {}): Footprint => ({
  ref, value, lib, at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: pads.map((p, i) => pad(p, i)), graphics: [], texts: [], models: [], props: {},
  localGraphics: fab ? [{ layer: 'F.Fab', shape: { t: 'poly', w: 0.1, fill: false, pts: [{ x: fab[0], y: fab[1] }, { x: fab[2], y: fab[1] }, { x: fab[2], y: fab[3] }, { x: fab[0], y: fab[3] }] } } satisfies Graphic] : [],
  dnp: false, excludeFromBom: false, excludeFromPos: false, tht: pads.some(p => p[4]), ...extra
})
/** zwei Pads auf der x-Achse: Mittenabstand, Pad längs × quer */
const two = (c: number, w: number, h: number, d?: number): P[] => [[-c / 2, 0, w, h, d], [c / 2, 0, w, h, d]]
/** zwei senkrechte Reihen: n Pads gesamt, Raster, Mittenabstand der Reihen, Pad quer × längs */
const dual = (n: number, pitch: number, row: number, w: number, h: number, d?: number, ep?: P): P[] => {
  const m = n / 2, y = (i: number) => (i - (m - 1) / 2) * pitch
  return [...Array.from({ length: m }, (_, i): P => [-row / 2, y(i), w, h, d]), ...Array.from({ length: m }, (_, i): P => [row / 2, y(m - 1 - i), w, h, d]), ...(ep ? [ep] : [])]
}
const quad = (n: number, pitch: number, row: number, w: number, h: number, ep?: P): P[] => {
  const m = n / 4, y = (i: number) => (i - (m - 1) / 2) * pitch, q = Array.from({ length: m }, (_, i) => i)
  return [...q.map((i): P => [-row / 2, y(i), w, h]), ...q.map((i): P => [y(i), row / 2, h, w]), ...q.map((i): P => [row / 2, -y(i), w, h]), ...q.map((i): P => [-y(i), -row / 2, h, w]), ...(ep ? [ep] : [])]
}
const row = (n: number, pitch: number, w: number, d?: number): P[] => Array.from({ length: n }, (_, i): P => [i * pitch, 0, w, w, d])
const grid = (nx: number, ny: number, pitch: number, w: number, d?: number): P[] => Array.from({ length: nx * ny }, (_, i): P => [(i % nx) * pitch, Math.floor(i / nx) * pitch, w, w, d])

/** Soll: Bauform[:Aussehen], Maße längs x × y × Höhe (0 = nicht geprüft), erlaubte Abweichung in mm */
function soll(name: string, f: Footprint, kind: PkgKind | `${PkgKind}:${string}`, l = 0, w = 0, h = 0, tol = 0.25): void {
  const p = classify(f), is = p.kind + (kind.includes(':') ? ':' + (p.style ?? '') : '')
  const near = (a: number, b: number) => !b || Math.abs(a - b) <= tol
  ok(is === kind && near(p.l, l) && near(p.w, w) && near(p.h, h), `${name}: ${is} ${p.l}×${p.w}×${p.h}` + (is === kind && near(p.l, l) && near(p.w, w) && near(p.h, h) ? '' : ` – erwartet ${kind} ${l}×${w}×${h}`))
}

console.log('Chips: Größe aus dem Code, aus IPC-7351-Namen und nur aus den Pads')
soll('KiCad R_0603', fp('Resistor_SMD:R_0603_1608Metric', 'R1', '10k', two(1.65, 0.8, 0.95)), 'chipR', 1.6, 0.8, 0.45, 0.06)
soll('C 0805 im Wert „CR0805"', fp('LIB:C0805', 'C1', '10uF', two(1.9, 1.0, 1.45)), 'chipC', 2, 1.25, 1.35, 0.1)
soll('Widerstand mit Wert „CR1206-FX" ist keine CR1206-Knopfzelle', fp('X:R1206', 'R7', 'CR1206-FX-47R0ELF', two(2.9, 1.1, 1.7)), 'chipR', 3.2, 1.6, 0.6, 0.1)
soll('IPC-Name RESC1608X55N', fp('X:RESC1608X55N', 'R2', '22R', two(1.6, 0.9, 0.95)), 'chipR', 1.6, 0.8, 0.55, 0.06)
soll('ohne Namen, Pads wie 0402', fp('X:NONAME', 'C9', '100n', two(0.96, 0.56, 0.62)), 'chipC', 1, 0.5, 0.55, 0.1)
soll('ohne Referenz: nur der Name', fp('X:C0805', '', '100nF', two(1.9, 1.0, 1.45)), 'chipC', 2, 1.25, 0)
soll('MELF', fp('Diode_SMD:D_MiniMELF', 'D1', 'LL4148', two(3.5, 1.3, 1.6)), 'diode:melf', 3.6, 1.45, 1.5)
soll('Widerstandsnetzwerk 4 × 0603', fp('Resistor_SMD:R_Array_Convex_4x0603', 'RN1', '10k', dual(8, 0.8, 1.7, 0.8, 0.5)), 'chipR:array', 1.6, 3.2, 0.55, 0.2)
soll('Kondensator 3216 im IPC-Namen mit Klammern', fp('X:CAPC1206(3216)110_L', 'C1', '4u7', two(2.9, 1.1, 1.7)), 'chipC', 3.2, 1.6, 1.1, 0.12)

console.log('Dioden, Tantal, Elkos, Drosseln')
soll('SMA', fp('Diode_SMD:D_SMA', 'D1', 'SS34', two(4, 2.5, 1.8)), 'diode', 4.3, 2.6, 2.4)
soll('SOD-323', fp('Diode_SMD:D_SOD-323', 'D1', '1N4148WS', two(2.1, 0.6, 0.45)), 'diode', 1.7, 1.25, 1.1)
soll('Steckverbinder „SMA" ist keine Diode', fp('Connector_Coaxial:SMA_Vertical', 'J1', 'SMA', [[0, 0, 2.1, 2.1, 1.5], [-2.54, -2.54, 2.3, 2.3, 1.7], [2.54, -2.54, 2.3, 2.3, 1.7], [-2.54, 2.54, 2.3, 2.3, 1.7], [2.54, 2.54, 2.3, 2.3, 1.7]]), 'connector:sma')
soll('Tantal Bauform B', fp('X:CP_EIA-3528-21_Kemet-B', 'C1', '100uF', two(3.1, 1.6, 2.3)), 'tantal', 3.5, 2.8, 2.1)
soll('Tantal CAPMP6032', fp('X:CAPMP6032X280N', 'C1', '100uF', two(5, 2.3, 2.3)), 'tantal', 6, 3.2, 2.8)
soll('SMD-Elko nach Name', fp('Capacitor_SMD:CP_Elec_6.3x5.4', 'C1', '100uF', two(5.6, 3.5, 1.6)), 'elecSMD', 6.6, 6.6, 5.4)
soll('SMD-Elko nur an den Pads (lang und schmal)', fp('X:CASE', 'C1', '220uF', two(6.2, 3.6, 2.4)), 'elecSMD')
soll('Elko stehend', fp('Capacitor_THT:CP_Radial_D10.0mm_P5.00mm', 'C1', '1000uF', [[0, 0, 2, 2, 1], [5, 0, 2, 2, 1]]), 'elecTHT', 10, 10, 16)
soll('Folienkondensator', fp('Capacitor_THT:C_Rect_L18.0mm_W7.0mm_P15.00mm_FKS3_FKP3', 'C1', '100n', [[0, 0, 2.4, 2.4, 1.2], [15, 0, 2.4, 2.4, 1.2]]), 'radial:film', 18, 7, 14, 0.6)
soll('Scheibenkondensator', fp('Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm', 'C1', '1n', [[0, 0, 1.6, 1.6, 0.8], [5, 0, 1.6, 1.6, 0.8]]), 'radial:disc', 5, 2.5, 7, 0.4)
soll('Leistungsdrossel 6028 = 6 × 6 × 2,8', fp('X:SRN6028', 'L1', '10uH', two(4.4, 1.9, 5.7)), 'chipL', 6, 6, 2.8)
soll('Leistungsdrossel 0630 = 6 × 6 × 3', fp('X:IHLP-0630', 'L1', '4u7', two(5.6, 1.6, 3.6)), 'chipL', 6, 6, 3)
soll('Drossel 1206 im Namen bleibt ein Chip', fp('X:L1206', 'FB1', '500R', two(2.9, 1.1, 1.7)), 'chipL', 3.2, 1.6)
soll('Axialwiderstand', fp('Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', 'R1', '1k', [[0, 0, 1.6, 1.6, 0.8], [10.16, 0, 1.6, 1.6, 0.8]]), 'axial', 6.3, 2.5, 2.6, 0.15)
soll('Diode DO-41: Körper ohne Drähte', fp('Diode_THT:D_DO-41_SOD81_P12.70mm_Horizontal', 'D1', '1N4007', [[0, 0, 2, 2, 1.1], [12.7, 0, 2, 2, 1.1]], [0, -1.35, 12.7, 1.35]), 'axial', 5.2, 2.7, 2.8, 0.15)

console.log('ICs: Reihenabstand, Polzahl und Exposed Pad')
soll('SOIC-8 ohne Namen', fp('X:U_PKG', 'U1', 'LM358', dual(8, 1.27, 4.95, 1.95, 0.6)), 'gullwing', 3.9, 4.9, 1.75)
soll('SOIC-14, Umriss enthält die Beine', fp('X:D0014A_M', 'U1', 'SN74HCT125DR', dual(14, 1.27, 5.4, 1.55, 0.6), [-3, -4.3, 3, 4.3]), 'gullwing', 0, 0, 1.75)
soll('TSSOP-16 mit Exposed Pad', fp('X:HTSSOP-16', 'U1', 'X', dual(16, 0.65, 5.8, 1.5, 0.45, undefined, [0, 0, 3.4, 5])), 'gullwing', 4.4, 5, 1.2)
soll('SOT-23', fp('X:Q_PKG', 'Q1', 'BSS138', [[-1, -0.95, 1, 0.6], [-1, 0.95, 1, 0.6], [1, 0, 1, 0.6]]), 'gullwing', 1.3, 2.9, 1.12, 0.35)
soll('SOT-223', fp('Package_TO_SOT_SMD:SOT-223-3_TabPin2', 'U1', '3V3', [[-3.15, -2.3, 2, 1.5], [-3.15, 0, 2, 1.5], [-3.15, 2.3, 2, 1.5], [3.15, 0, 2, 3.8]]), 'gullwing:tab', 3.5, 6.5, 1.8)
soll('LQFP-64', fp('X:lqfp64_pad_mod', 'U1', 'STM32', quad(64, 0.5, 11.4, 1.5, 0.3)), 'gullwing', 10, 10, 1.6)
soll('QFN-32 ohne Namen', fp('X:IC32', 'U1', 'X', quad(32, 0.5, 4.9, 0.8, 0.25, [0, 0, 3.45, 3.45])), 'qfn', 5, 5, 0.95)
soll('DFN-8 mit breiter Kühlfläche ist kein BGA', fp('X:DFN-8-1EP_3x3mm_P0.65mm_EP1.55x2.4mm', 'U1', 'X', dual(8, 0.65, 2.9, 0.6, 0.35, undefined, [0, 0, 1.55, 2.4])), 'qfn', 3, 3, 0.95)
soll('BGA nach Raster', fp('X:FPGA', 'U1', 'X', grid(10, 10, 0.8, 0.4)), 'bga', 8, 8, 0, 0.6)
soll('DPAK ohne Namen: große Fahne, kleine Beine', fp('X:Q_POWER', 'Q1', 'IRLR', [[-4.2, -2.28, 2.2, 1.2], [-4.2, 2.28, 2.2, 1.2], [2.1, 0, 6.4, 5.8]]), 'dpak', 9.9, 6.5, 2.35)
soll('D2PAK', fp('Package_TO_SOT_SMD:TO-263-3_TabPin2', 'U1', 'LM317', [[-7.65, -2.54, 4.6, 1.1], [-7.65, 0, 4.6, 1.1], [-7.65, 2.54, 4.6, 1.1], [1.5, 0, 9.4, 10.8]]), 'dpak', 0, 0, 4.5)
soll('DIP-8', fp('Package_DIP:DIP-8_W7.62mm', 'U1', 'NE555', dual(8, 2.54, 7.62, 1.6, 1.6, 0.8)), 'tht:dip', 6.3, 9.8, 3.9, 0.4)
soll('TO-220 stehend', fp('Package_TO_SOT_THT:TO-220-3_Vertical', 'Q1', 'IRF540', row(3, 2.54, 1.9, 1.1)), 'to220:to220', 0, 0, 18.8)
soll('TO-92', fp('X:TO-92_Inline', 'Q1', 'BC547', row(3, 1.27, 1.05, 0.75)), 'to92', 0, 0, 7.3)

console.log('Quarze, LEDs, Schalter')
soll('Quarz 3225 mit Referenz X', fp('X:CRYSTAL-SMD_4P-L3.2-W2.5-BL', 'X1', '25MHz', [[-1.1, 0.85, 1.4, 1.15], [1.1, 0.85, 1.4, 1.15], [1.1, -0.85, 1.4, 1.15], [-1.1, -0.85, 1.4, 1.15]]), 'crystalSMD', 3.2, 2.5, 0.8)
soll('Quarz ohne sprechenden Namen, Referenz X', fp('X:PCB-2YK91', 'X2', '7M-27.000MEEQ-T', [[-1.1, 0.85, 1.4, 1.15], [1.1, 0.85, 1.4, 1.15], [1.1, -0.85, 1.4, 1.15], [-1.1, -0.85, 1.4, 1.15]]), 'crystalSMD')
soll('IC mit MHz im Wert bleibt ein IC', fp('X:SO-8_L4.9-W3.9-P1.27-LS6.0-BL', 'U1', '13.56MHz', dual(8, 1.27, 4.95, 1.95, 0.6)), 'gullwing', 0, 0, 1.75)
soll('HC-49 liegend', fp('Crystal:Crystal_HC49-U_Horizontal', 'Y1', '8MHz', [[0, 0, 1.5, 1.5, 0.8], [4.9, 0, 1.5, 1.5, 0.8]], [-3.1, 2, 8, 15]), 'crystalTHT:hc49')
soll('LED 5 mm', fp('LED_THT:LED_D5.0mm', 'D1', 'rot', [[0, 0, 1.8, 1.8, 0.9], [2.54, 0, 1.8, 1.8, 0.9]]), 'ledTHT', 5.8, 5.8, 11.6, 0.5)
soll('WS2812B', fp('LED_SMD:LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm', 'D1', 'WS2812B', [[-2.45, -1.6, 1.5, 1], [-2.45, 1.6, 1.5, 1], [2.45, 1.6, 1.5, 1], [2.45, -1.6, 1.5, 1]]), 'led5050:plcc', 5, 5, 1.6)
soll('Drehgeber trotz „SW-TH" im Namen', fp('X:SW-TH_EC11XXXX', 'ENCODER1', 'EC11E', [[-7.5, -2.5, 1.8, 1.8, 1], [-7.5, 0, 1.8, 1.8, 1], [-7.5, 2.5, 1.8, 1.8, 1], [7, -2.5, 1.8, 1.8, 1], [7, 2.5, 1.8, 1.8, 1]]), 'pot:encoder')
soll('Tastenschalter', fp('X:KAILH_LOWPROFILE_MX', 'KEY1', 'Kailh', [[-3.8, -2.5, 2.5, 2.5, 1.5], [2.5, -5, 2.5, 2.5, 1.5]]), 'switch:key', 14, 14)

console.log('Steckverbinder')
soll('Stiftleiste 1×5', fp('X:HDR1X5', 'J1', 'Header 5', row(5, 2.54, 1.7, 1)), 'header', 12.7, 2.54, 8.54)
soll('Buchsenleiste 2×10', fp('Connector_PinSocket_2.54mm:PinSocket_2x10_P2.54mm_Vertical', 'J1', 'X', dual(20, 2.54, 2.54, 1.7, 1.7, 1)), 'socket', 5.08, 25.4, 8.5)
soll('Wannenstecker', fp('Connector_IDC:IDC-Header_2x05_P2.54mm_Vertical', 'J1', 'X', dual(10, 2.54, 2.54, 1.7, 1.7, 1), [-3.2, -10, 5.7, 10]), 'header:shroud', 0, 0, 9.1)
soll('JST XH stehend', fp('Connector_JST:JST_XH_B4B-XH-A_1x04_P2.50mm_Vertical', 'J1', 'X', row(4, 2.5, 1.7, 0.95)), 'connector:jst', 0, 0, 7)
soll('JST SH liegend, Referenz U', fp('X:CONN-SMD_4P-P1.00_SM04B-SRSS-TB-LF-SN', 'U3', 'SM04B-SRSS-TB', [...row(4, 1, 0.6), [-1.3, 3.8, 1.2, 1.8], [4.3, 3.8, 1.2, 1.8]]), 'connector:jst')
soll('Schraubklemme ohne Namen: 5,08-mm-Raster, große Bohrung', fp('X:1704936', 'J1', '1704936', row(3, 5.08, 2.4, 1.3)), 'terminal:screw')
soll('Molex mit 3,96 mm ist keine Klemme', fp('Connector_Hirose:Hirose_DF63M-3P-3.96DSA_1x03_P3.96mm_Vertical', 'J1', 'X', row(3, 3.96, 2.6, 1.8)), 'connector:jst')
soll('USB-C-Buchse mit Normmaß', fp('X:USB-C-SMD_16P', 'J1', 'TYPE-C', [...Array.from({ length: 12 }, (_, i): P => [(i - 5.5) * 0.5, 0, 0.3, 1.1]), [-4.32, 0.5, 1, 2.1, 0.6], [4.32, 0.5, 1, 2.1, 0.6], [-4.32, 4.7, 1, 1.8, 0.6], [4.32, 4.7, 1, 1.8, 0.6]]), 'usb', 8.94, 7.35, 3.3)
soll('D-Sub mit „MountingHoles" im Namen', fp('Connector_Dsub:DSUB-9_Female_Horizontal_Housed_MountingHolesOffset11.32mm', 'J1', 'X', [...row(5, 2.77, 1.6, 1), ...row(4, 2.77, 1.6, 1).map((p): P => [p[0] + 1.385, 2.84, 1.6, 1.6, 1])]), 'connector:dsub')
soll('Klinkenbuchse', fp('X:CUI_SJ-3541AS-SMT', 'J1', 'SJ-3541', [[-5, -4, 2, 2.4], [-1, -4, 2, 2.4], [4, -4, 2, 2.4], [-3, 4, 2, 2.4], [4, 4, 2, 2.4]]), 'connector:audio')
soll('DisplayPort ist keine Anzeige', fp('X:DisplayPort-Mini_Receptacle', 'J1', 'DP', dual(20, 0.8, 3, 1.1, 0.8, 0.5)), 'connector:hdmi')

console.log('Module, mechanische Teile, nichts Bestücktes')
soll('Funkmodul mit wenigen Pins', fp('X:RYLR993_Lite', 'U1', 'RYLR993', row(5, 2.54, 1.7, 1)), 'module')
soll('Abstandsbolzen', fp('X:Mounting_Wuerth_WA-SMSI-M3_H6mm_9774060360', 'H1', 'M3', [[0, 0, 6, 6, 4.2]]), 'mech:standoff', 0, 0, 6)
soll('Kühlkörper', fp('Heatsink:Heatsink_Fischer_SK104', 'HS1', 'SK104', [[-12.7, 0, 3, 3, 1.5], [12.7, 0, 3, 3, 1.5]]), 'mech:heatsink')
for (const [name, f] of [
  ['Befestigungsloch', fp('MountingHole:MountingHole_3.2mm_M3_Pad', 'H1', 'M3', [[0, 0, 6.4, 6.4, 3.2]])],
  ['Befestigungsloch nur am Wert erkennbar', fp('X:HOLE126MIL-COPPER', 'J1', 'MOUNTING_HOLE', [[0, 0, 6, 6, 3.2]])],
  ['Passermarke', fp('X:Mark-Point-1mm', 'MARK1', 'Mark-Point', [[0, 0, 1, 1]])],
  ['Prüfpunkt', fp('TestPoint:TestPoint_Pad_D1.5mm', 'TP1', '3V3', [[0, 0, 1.5, 1.5]])],
  ['Lötbrücke', fp('Jumper:SolderJumper-2_P1.3mm_Open', 'JP1', 'X', two(1.3, 1, 1.5))],
  ['Netzbrücke', fp('X:HEADER-1x2-SHORTED', 'NT1', 'X', two(2.54, 1.6, 1.6, 1))],
  ['Heftvia', fp('X:StitchingVia-0.3mm', 'STITCH1', 'X', [[0, 0, 0.6, 0.6, 0.3]])],
  ['Kontaktfinger am Platinenrand', fp('X:BUS_PCI', 'J1', 'X', [])],
] as [string, Footprint][]) soll(name + ' hat keinen Körper', f, 'none')

console.log('Verwechslungen, die an echten Platinen auffielen')
soll('Kfz-Sicherungshalter ist kein Flachstecker', fp('Fuse:Fuseholder_Blade_Mini_Keystone_3568', 'F1', '10A', [[-6.7, -1.7, 2.8, 2.8, 1.8], [-6.7, 1.7, 2.8, 2.8, 1.8], [6.7, -1.7, 2.8, 2.8, 1.8], [6.7, 1.7, 2.8, 2.8, 1.8]]), 'fuseTHT:blade')
soll('Antenne mit „868MHz" ist kein Quarz', fp('RF_Antenna:Johanson_2450AT43F0100', 'U1', '868MHz', two(6, 1, 2), [-3, -1, 3, 1]), 'chipL:antenna', 6, 2, 1.2)
soll('Klemme mit „2.54MM" im Wert ist kein Quarz', fp('SCREW-TERMINAL-2P-2.54MM', 'U14', 'SCREW-TERMINAL-2P-2.54MM', two(2.54, 1.8, 1.8, 1), [-2.8, -3.3, 2.8, 3.3]), 'terminal:screw')
soll('Oszillator mit „25M" bleibt einer', fp('X:SMD3225', 'U3', '25M', [[-1.1, 0.8, 1.2, 1], [1.1, 0.8, 1.2, 1], [1.1, -0.8, 1.2, 1], [-1.1, -0.8, 1.2, 1]]), 'crystalSMD')
soll('Klemme „CON_2_SCREW" mit Referenz AC_IN', fp('X:CON_2_SCREW', 'AC_IN', 'Netz', two(5.08, 2.4, 2.4, 1.3), [-5.4, -3.9, 5.4, 3.9]), 'terminal:screw')
soll('Relais an der Typnummer: Name „MX5_4PIN" ist keine Taste', fp('MX5_4PIN', 'K1', 'G6D-1A-ASI-DC5', [[-2.5, -7.6, 2, 2, 1], [2.5, -7.6, 2, 2, 1], [2.5, 2.5, 2, 2, 1], [2.5, 7.6, 2, 2, 1]], [-3.25, -8.75, 3.25, 8.75]), 'relay', 6.5, 17.5, 12.5)
soll('Relais „RLY_…"', fp('RLY_APAN', 'K1', 'APAN3103', row(4, 5.08, 1.8, 1), [-2.4, -2.5, 17.6, 2.5]), 'relay')
soll('Tastenschalter bleibt Tastenschalter', fp('Button_Switch_Keyboard:SW_Cherry_MX_1.00u_PCB', 'K1', 'KEY', [[-3.81, -2.54, 2.3, 2.3, 1.5], [2.54, -5.08, 2.3, 2.3, 1.5]]), 'switch:key')
soll('liegende SMD-Stiftleiste ist so hoch wie ihr Raster', fp('X:M20-890_1x04_P2.54mm_Horizontal', 'J1', 'PinHeader', [-3.81, -1.27, 1.27, 3.81].map((y): P => [-5.5, y, 2.5, 1]), [-1.5, -5.08, 1.1, 5.08]), 'header', 0, 10.16, 2.54)
soll('Buchsenleiste an der Endung „-V-F"', fp('EasyEDA:HDR-TH_4P-P2.54-V-F', 'J2', 'X', row(4, 2.54, 1.7, 1)), 'socket', 10.16, 2.54, 8.5)
soll('Stiftleiste an der Endung „-V-M"', fp('EasyEDA:HDR-TH_4P-P2.54-V-M', 'J2', 'X', row(4, 2.54, 1.7, 1)), 'header', 10.16, 2.54, 8.54)
soll('aufgesetztes Pico-Modul mit Kontaktrand', fp('X:RASPBERRY PI PICO W HOLES CASTELLATED', 'U3', 'Raspberry Pi Pico W', [...dual(40, 2.54, 17.78, 1.7, 1.7, 1), ...dual(40, 2.54, 21, 1.6, 1.6)], [-10.5, -25.5, 10.5, 25.5]), 'module', 21, 51)
for (const [name, f] of [
  ['Bauteil ohne Gehäuse laut Datei (Platinenumriss als Symbol)', fp('X:THING_PLUS', 'J5', 'THING_PLUS', dual(28, 2.54, 20.32, 1.8, 1.8, 1), [-11, -20, 11, 20], { noBody: true })],
  ['Leiterbahn-Antenne', fp('RF_Antenna:Texas_SWRA117D_2.4GHz_Left', 'AE1', '2.4GHz', [[0, 0, 0.5, 0.5], [2.1, 0, 0.9, 0.5, 0.4]], [-10, -6, 5.5, 0])],
  ['Kontaktrand „1X07_CASTEL"', fp('X:1X07_CASTEL', 'JP1', '', row(7, 2.54, 1.8, 1))],
  ['Befestigungsloch „MTHOLEAAAB"', fp('MTHOLEAAAB', 'M1', 'MTHOLE', [[0, 0, 6.35, 6.35, 3.2]])],
  ['Befestigungsloch „PAD_MTG_7R0_DRL3R5"', fp('PAD_MTG_7R0_DRL3R5', 'E1', '3.5MM HOLE', [[0, 0, 7, 7, 3.5]])],
  ['Befestigungsloch „MTG320-700"', fp('MTG320-700', 'X1', 'MTG320-700', [[0, 0, 7, 7, 3.2]])],
] as [string, Footprint][]) soll(name + ' hat keinen Körper', f, 'none')

const thru = (_num: string, x: number, y: number): P => [x, y, 1.6, 1.6, 0.9]
console.log('Namen fremder Bibliotheken: Art, Maße und Höhe')
{
  const row = (n: number) => Array.from({ length: n }, (_, i) => thru('', i * 2.54, 0))
  const is = (what: string, f: Footprint, kind: string, style?: string, h?: number) => { const k = classify(f); ok(k.kind === kind && (style === undefined || k.style === style) && (h === undefined || Math.abs(k.h - h) < 0.01), `${what}: ${k.kind}:${k.style ?? ''} ${k.l}×${k.w}×${k.h}`) }
  is('ESP32-MINI heißt „QFN60", ist aber ein Funkmodul', fp('X:QFN60_ESP32-S2-MINI-1_EXP', 'U1', 'ESP32-S3-MINI-1', dual(60, 0.5, 14, 0.8, 0.4), [-7.7, -10, 7.7, 10]), 'module', 'castellated', 2.4)
  is('Sullins PPPC ist eine Buchsenleiste', fp('X:GSG-HEADER-1x6', 'P1', 'GPIO', row(6), undefined, { props: { 'Part Number': 'PPPC061LFBN-RC' } }), 'socket')
  is('… PRPC bleibt eine Stiftleiste', fp('X:GSG-HEADER-1x6', 'P1', 'GPIO', row(6), undefined, { props: { 'Part Number': 'PRPC006SAAN-RC' } }), 'header')
  is('HDR1X8-F ist eine Buchsenleiste', fp('X:HDR1X8-F', 'P9', 'Header', row(8)), 'socket')
  is('Codierschalter ist kein DIP-Baustein', fp('X:Code SW-2-DIP-2.54', 'S2', 'Code SW-2', [thru('1', -1.27, 3.81), thru('2', 1.27, 3.81), thru('3', 1.27, -3.81), thru('4', -1.27, -3.81)]), 'switch', 'dipSwitch')
  is('Tantal nach Baugröße ELK7343', fp('X:ELK7343', 'C1', 'TANTAL-7343-22UF', two(6, 2, 2.6)), 'tantal')
  is('AXIAL-0.3 mit fremdem Kennbuchstaben liegt flach', fp('X:AXIAL-0.3', 'RRX1', '10k', [thru('1', -3.81, 0), thru('2', 3.81, 0)]), 'axial')
  is('Lochfeld hat keinen Körper', fp('X:VIA_ARRAY_7X27_100', 'J28', 'VIA_ARRAY_7X27', row(27)), 'none')
  is('Lötpunkt hat keinen Körper', fp('X:PADPAD', 'GND', 'PAD', [thru('1', 0, 0)]), 'none')
  is('MKDS 5 mit 9,52 mm Raster ist 21,5 mm hoch', fp('X:Phoenix_Contact_MKDS_5-2-952', 'J2', 'MKDS_5-2_952', [thru('1', 0, 0), thru('2', 9.52, 0)]), 'terminal', 'screw', 21.5)
  is('Fertigplatine auf Stiftleiste', fp('X:ADS1115 PCB', 'ADC', 'ADS1115', row(10), undefined, { localGraphics: [{ layer: 'F.SilkS', shape: { t: 'poly', w: 0.1, fill: false, pts: [{ x: -1.5, y: -8.4 }, { x: 24.4, y: -8.4 }, { x: 24.4, y: 1.1 }, { x: -1.5, y: 1.1 }] } }] }), 'module')
}

console.log('Radial-Elko: das Einheitsmodell der Bibliothek sagt nichts über die Höhe')
{
  const cap = (name: string, file: string): Footprint => { const f = fp('X:' + name, 'C1', '680u', [thru('1', 0, 0), thru('2', 5, 0)], [-2.5, -5, 7.5, 5]); f.models = [{ path: file, offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] }]; return { ...f, body: { sig: bodySig(f), minX: -2.5, minY: -5, maxX: 7.5, maxY: 5, z0: -3, z1: 10 } } }
  const a = cap('CP_Radial_D10.0mm_P5.00mm', 'Capacitor_THT.3dshapes/CP_Radial_D10.0mm_P5.00mm.step'), k = classify(a)
  ok(k.h === 16 && k.hFrom !== 'model' && bodySpan(a, k)!.z1 === 16, `Becher 10 mm: übliche Bauhöhe statt 10 mm (${k.h}, ${k.hFrom})`)
  const b = cap('CP_Radial_D10.0mm_P5.00mm', 'eigene/elko_10x20.step'), kb = classify(b)
  ok(kb.h === 10 && kb.hFrom === 'model', 'anderes Modell: gemessene Höhe gilt')
}

console.log('Herkunft der Höhe')
{
  const f = fp('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', 'U1', 'X', dual(8, 1.27, 4.95, 1.95, 0.6))
  ok(classify(f).hFrom === 'std', 'Norm, wenn die Datei nichts sagt')
  ok(classify({ ...f, height: 1.6 }).h === 1.6 && classify({ ...f, height: 1.6 }).hFrom === 'file', 'Höhe aus der Datei hat Vorrang')
  const c = classify(fp('X:C1210X25', 'C1', '100u', two(2.9, 1.1, 2.6), undefined, { props: { '3D Model Title': 'CAP-TH_D12.5-H20.0-P5.00' } }))
  ok(c.h === 20 && c.hFrom === 'name', 'Höhe aus dem Titel des 3D-Modells')
}

console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
