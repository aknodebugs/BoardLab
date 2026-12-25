// Erzeugt eine Demo-Platine als echten .kicad_pcb-Text (läuft durch denselben Importer wie echte Dateien).
import { rotate } from './geom'
import { DEMO_ROUTES } from './demoRoutes'

const OX = 100, OY = 60, BW = 72, BH = 46
const f = (v: number) => (Math.round(v * 10000) / 10000).toString()

/** `bare`: nur Bauteile, Kontur und Flächenumriss – Ausgangspunkt für tools/build-demo.ts */
export function demoKicadPcb(bare = false): string {
  const netNames = ['', 'GND', '+12V', '+3V3', 'VBUS', 'MOTA', 'MOTB', 'GATE_A', 'GATE_B', 'PWM_A', 'PWM_B', 'SENSE', 'USB_DP', 'USB_DM', 'XI', 'XO', 'LED1', 'LED2', 'BTN', 'NRST', 'SWDIO', 'SWCLK', 'LA1', 'LA2', 'CC1', 'CC2', 'BOOT0']
  const N = (n: string) => { const i = netNames.indexOf(n); if (i < 0) throw new Error('net ' + n); return i }
  const netStr = (n: string) => n ? `(net ${N(n)} "${n}")` : ''
  const out: string[] = []
  const padPos = new Map<string, { x: number; y: number; cx: number; cy: number; net: string; smd: boolean }>()

  /** drillH: Langloch drill × drillH; paste: 'no' = Pad ohne, 'only' = Fenster nur für die Lotpaste */
  interface P { num: string; x: number; y: number; w: number; h: number; net?: string; shape?: string; drill?: number; drillH?: number; np?: boolean; rr?: number; paste?: 'no' | 'only' }
  const fp = (lib: string, ref: string, val: string, x: number, y: number, rot: number, pads: P[], body: [number, number, number, number], opt: { silk?: boolean; tht?: boolean; lcsc?: string; refAt?: [number, number]; extra?: string } = {}) => {
    const ax = OX + x, ay = OY + y
    const [x0, y0, x1, y1] = body
    const lines: string[] = []
    lines.push(`  (footprint "${lib}" (layer "F.Cu") (at ${f(ax)} ${f(ay)}${rot ? ' ' + rot : ''})`)
    lines.push(`    (attr ${opt.tht ? 'through_hole' : 'smd'})`)
    const ra = opt.refAt ?? [0, y0 - 0.85]
    if (ref) lines.push(`    (fp_text reference "${ref}" (at ${f(ra[0])} ${f(ra[1])}${rot ? ' ' + rot : ''}) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))`)
    lines.push(`    (fp_text value "${val}" (at 0 ${f(y1 + 1)}${rot ? ' ' + rot : ''}) (layer "F.Fab") (effects (font (size 0.8 0.8) (thickness 0.12))))`)
    lines.push(`    (fp_rect (start ${f(x0)} ${f(y0)}) (end ${f(x1)} ${f(y1)}) (stroke (width 0.1) (type solid)) (fill none) (layer "F.Fab"))`)
    if (opt.silk !== false) {
      // Ober- und Unterkante des Gehäuses; wo ein Pad (plus Abstand) im Weg liegt, bleibt die Linie offen
      const g = 0.15, keep = 0.25
      for (const y of [y0 - g, y1 + g]) {
        const cuts = pads.filter(p => Math.abs(y - p.y) < p.h / 2 + keep).map(p => [p.x - p.w / 2 - keep, p.x + p.w / 2 + keep]).sort((a, b) => a[0] - b[0])
        let x = x0 - g
        for (const [c0, c1] of [...cuts, [x1 + g, x1 + g]]) { const e = Math.min(c0, x1 + g); if (e - x > 0.3) lines.push(`    (fp_line (start ${f(x)} ${f(y)}) (end ${f(e)} ${f(y)}) (stroke (width 0.15) (type solid)) (layer "F.SilkS"))`); x = Math.max(x, c1) }
      }
    }
    if (opt.extra) lines.push(opt.extra)
    for (const p of pads) {
      const a = rotate({ x: p.x, y: p.y }, rot)
      padPos.set(`${ref}.${p.num}`, { x: x + a.x, y: y + a.y, cx: x, cy: y, net: p.net ?? '', smd: !p.drill })
      const at = `(at ${f(p.x)} ${f(p.y)}${rot ? ' ' + rot : ''})`
      if (p.np) lines.push(`    (pad "" np_thru_hole circle ${at} (size ${f(p.w)} ${f(p.h)}) (drill ${f(p.drill!)}) (layers "*.Cu" "*.Mask"))`)
      else if (p.drill) lines.push(`    (pad "${p.num}" thru_hole ${p.shape ?? 'circle'} ${at} (size ${f(p.w)} ${f(p.h)}) (drill ${p.drillH ? `oval ${f(p.drill)} ${f(p.drillH)}` : f(p.drill)}) (layers "*.Cu" "*.Mask") ${netStr(p.net ?? '')})`)
      else lines.push(`    (pad "${p.num}" smd ${p.shape ?? 'roundrect'} ${at} (size ${f(p.w)} ${f(p.h)}) (layers ${p.paste === 'only' ? '"F.Paste"' : p.paste === 'no' ? '"F.Cu" "F.Mask"' : '"F.Cu" "F.Paste" "F.Mask"'}) (roundrect_rratio ${p.rr ?? 0.2}) ${netStr(p.net ?? '')})`)
    }
    lines.push('  )')
    out.push(lines.join('\n'))
  }

  // --- Footprint-Bausteine ---
  const silkLine = (x0: number, y0: number, x1: number, y1: number) => `    (fp_line (start ${f(x0)} ${f(y0)}) (end ${f(x1)} ${f(y1)}) (stroke (width 0.15) (type solid)) (layer "F.SilkS"))`
  /** Strich an der Kathode (Pad 1): links neben dem Pad, bleibt nach dem Bestücken sichtbar */
  const cathode = (x: number, half: number) => silkLine(x, -half, x, half)
  const chip = (lib: string, ref: string, val: string, x: number, y: number, rot: number, L: number, W: number, n1: string, n2: string, lcsc?: string, extra?: string) =>
    fp(lib, ref, val, x, y, rot, [
      { num: '1', x: -(L / 2 + 0.03), y: 0, w: L * 0.5, h: W + 0.15, net: n1 },
      { num: '2', x: L / 2 + 0.03, y: 0, w: L * 0.5, h: W + 0.15, net: n2 }
    ], [-L / 2, -W / 2, L / 2, W / 2], { lcsc, silk: L > 2.5, refAt: [0, -W / 2 - 1.05], extra })
  const R = (ref: string, val: string, x: number, y: number, rot: number, n1: string, n2: string, size = '0603') => {
    const d: Record<string, [number, number, string]> = { '0402': [1.0, 0.5, '0402_1005Metric'], '0603': [1.6, 0.8, '0603_1608Metric'], '0805': [2.0, 1.25, '0805_2012Metric'], '2512': [6.3, 3.2, '2512_6332Metric'] }
    chip(`Resistor_SMD:R_${d[size][2]}`, ref, val, x, y, rot, d[size][0], d[size][1], n1, n2, 'C25804')
  }
  const C = (ref: string, val: string, x: number, y: number, rot: number, n1: string, n2: string, size = '0603') => {
    const d: Record<string, [number, number, string]> = { '0402': [1.0, 0.5, '0402_1005Metric'], '0603': [1.6, 0.8, '0603_1608Metric'], '0805': [2.0, 1.25, '0805_2012Metric'], '1206': [3.2, 1.6, '1206_3216Metric'] }
    chip(`Capacitor_SMD:C_${d[size][2]}`, ref, val, x, y, rot, d[size][0], d[size][1], n1, n2, 'C14663')
  }
  const dualRow = (lib: string, ref: string, val: string, x: number, y: number, rot: number, n: number, pitch: number, bw: number, bl: number, span: number, pl: number, pw: number, nets: Record<number, string>) => {
    const pads: P[] = []
    const half = n / 2
    for (let i = 0; i < half; i++) pads.push({ num: String(i + 1), x: -span / 2, y: (i - (half - 1) / 2) * pitch, w: pl, h: pw, net: nets[i + 1] })
    for (let i = 0; i < half; i++) pads.push({ num: String(half + i + 1), x: span / 2, y: ((half - 1) / 2 - i) * pitch, w: pl, h: pw, net: nets[half + i + 1] })
    fp(lib, ref, val, x, y, rot, pads, [-bw / 2, -bl / 2, bw / 2, bl / 2], { refAt: [0, bl / 2 + 1.1], extra: `    (fp_circle (center ${f(-span / 2 - 0.2)} ${f(-bl / 2 - 0.3)}) (end ${f(-span / 2 - 0.05)} ${f(-bl / 2 - 0.3)}) (stroke (width 0.2) (type solid)) (fill solid) (layer "F.SilkS"))` })
  }
  const qfp = (lib: string, ref: string, val: string, x: number, y: number, n: number, pitch: number, body: number, span: number, nets: Record<number, string>) => {
    const pads: P[] = []
    const q = n / 4, s = span / 2
    for (let i = 0; i < q; i++) pads.push({ num: String(i + 1), x: -s, y: (i - (q - 1) / 2) * pitch, w: 1.5, h: 0.28, net: nets[i + 1] })
    for (let i = 0; i < q; i++) pads.push({ num: String(q + i + 1), x: (i - (q - 1) / 2) * pitch, y: s, w: 0.28, h: 1.5, net: nets[q + i + 1] })
    for (let i = 0; i < q; i++) pads.push({ num: String(2 * q + i + 1), x: s, y: ((q - 1) / 2 - i) * pitch, w: 1.5, h: 0.28, net: nets[2 * q + i + 1] })
    for (let i = 0; i < q; i++) pads.push({ num: String(3 * q + i + 1), x: ((q - 1) / 2 - i) * pitch, y: -s, w: 0.28, h: 1.5, net: nets[3 * q + i + 1] })
    const b = body / 2
    fp(lib, ref, val, x, y, 0, pads, [-b, -b, b, b], { silk: false, refAt: [0, s + 2.0], extra: `    (fp_circle (center ${f(-s - 1.0)} ${f(-s + 0.75)}) (end ${f(-s - 0.85)} ${f(-s + 0.75)}) (stroke (width 0.2) (type solid)) (fill solid) (layer "F.SilkS"))` })
  }
  const hole = (x: number, y: number) => fp('MountingHole:MountingHole_3.2mm_M3', '', 'M3', x, y, 0, [{ num: '', x: 0, y: 0, w: 3.2, h: 3.2, drill: 3.2, np: true }], [-3, -3, 3, 3], { silk: false })
  // Klemme, Stecker und DPAK haben Pads, Nullpunkt und Drehlage der KiCad-Bibliothek – sonst säßen echte 3D-Modelle und
  // die Bestückungsdrehung falsch. Klemme: Nullpunkt = Pin 1, Drahteinführung nach unten (+y)
  const terminal = (ref: string, x: number, y: number, rot: number, ...nets: string[]) =>
    fp(`TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-${nets.length}-5.08_1x0${nets.length}_P5.08mm_Horizontal`, ref, `Klemme ${nets.length}p`, x, y, rot,
      nets.map((net, i) => ({ num: String(i + 1), x: i * 5.08, y: 0, w: 2.6, h: 2.6, drill: 1.3, net, shape: i ? 'circle' : 'rect' })),
      [-2.54, -5.2, nets.length * 5.08 - 2.54, 4.6], { tht: true, refAt: [(nets.length - 1) * 2.54, -6.2] })
  const dpak = (ref: string, val: string, x: number, y: number, g: string, d: string, s: string) =>
    fp('Package_TO_SOT_SMD:TO-252-2', ref, val, x, y, 90, [
      ...[[-0.415, -1.525], [-0.415, 1.525], [2.935, -1.525], [2.935, 1.525]].map(([px, py]) => ({ num: '', x: px, y: py, w: 3.05, h: 2.75, rr: 0.091, paste: 'only' as const })),
      { num: '1', x: -5.04, y: -2.28, w: 2.2, h: 1.2, net: g, rr: 0.208 },
      { num: '2', x: 1.26, y: 0, w: 6.4, h: 5.8, net: d, rr: 0.043, paste: 'no' },
      { num: '3', x: -5.04, y: 2.28, w: 2.2, h: 1.2, net: s, rr: 0.208 }
    ], [-3.11, -3.25, 4.11, 3.25], { lcsc: 'C87453', silk: false, refAt: [-3.6, -4.4] })

  // --- Bestückung ---
  hole(3.5, 3.5); hole(68.5, 3.5); hole(3.5, 42.5); hole(68.5, 42.5)
  // XT60 liegend, Stecköffnung zur linken Platinenkante
  fp('Connector_AMASS:AMASS_XT60PW-M_1x02_P7.20mm_Horizontal', 'J4', 'XT60', 7.5, 20.6, 90, [
    // Haltestifte: KiCad zeichnet 0,15 mm Restring, die Fertigung verlangt 0,18 mm – deshalb hier etwas größer
    { num: '', x: -3.15, y: -6, w: 1.1, h: 2.2, drill: 0.6, drillH: 1.7, shape: 'rect' },
    { num: '', x: 10.35, y: -6, w: 1.1, h: 2.2, drill: 0.6, drillH: 1.7, shape: 'rect' },
    { num: '1', x: 0, y: 0, w: 4.1, h: 4.1, drill: 2.7, net: '+12V', shape: 'rect' },
    { num: '2', x: 7.2, y: 0, w: 4.1, h: 4.1, drill: 2.7, net: 'GND' }
  ], [-4.15, -16.35, 11.35, 1.85], { tht: true, silk: false, refAt: [3.6, 4.2] })
  // zwei Motoren zwischen +12 V und den Low-Side-Schaltern Q1/Q2, je eine Freilaufdiode
  terminal('J5', 64.5, 28, 90, '+12V', 'MOTA', '+12V', 'MOTB')
  fp('Capacitor_SMD:CP_Elec_6.3x7.7', 'C1', '220µF 25V', 18, 9, 0, [
    { num: '1', x: -2.7, y: 0, w: 3.5, h: 1.6, net: '+12V' }, { num: '2', x: 2.7, y: 0, w: 3.5, h: 1.6, net: 'GND' }
  ], [-3.3, -3.3, 3.3, 3.3], { lcsc: 'C134722', extra: silkLine(-4.7, -1.95, -3.9, -1.95) + '\n' + silkLine(-4.3, -2.35, -4.3, -1.55) })
  dpak('Q1', 'IRLR7843', 37, 8.55, 'GATE_A', 'MOTA', 'SENSE')
  dpak('Q2', 'IRLR7843', 51, 8.55, 'GATE_B', 'MOTB', 'SENSE')
  R('R1', '10mΩ 2W', 44, 24, 0, 'SENSE', 'GND', '2512')
  R('R2', '10k', 33.2, 17.6, 90, 'GATE_A', 'GND')
  R('R3', '10k', 47.2, 17.6, 90, 'GATE_B', 'GND')
  dualRow('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', 'U3', 'TC4427', 27, 23, 0, 8, 1.27, 3.9, 4.9, 5.4, 1.55, 0.6,
    { 1: '', 2: 'PWM_A', 3: 'GND', 4: 'PWM_B', 5: 'GATE_B', 6: '+12V', 7: 'GATE_A', 8: '' })
  C('C8', '1µF', 32.6, 23.635, 0, '+12V', 'GND', '0805')
  fp('Diode_SMD:D_SMA', 'D3', 'SS34', 57, 9, 90, [
    { num: '1', x: -2.0, y: 0, w: 2.0, h: 1.8, net: '+12V' }, { num: '2', x: 2.0, y: 0, w: 2.0, h: 1.8, net: 'MOTB' }
  ], [-2.15, -1.3, 2.15, 1.3], { lcsc: 'C8678', refAt: [4.3, 0], extra: cathode(-3.35, 0.9) })
  fp('Diode_SMD:D_SMA', 'D4', 'SS34', 57, 25.4, 90, [
    { num: '1', x: -2.0, y: 0, w: 2.0, h: 1.8, net: '+12V' }, { num: '2', x: 2.0, y: 0, w: 2.0, h: 1.8, net: 'MOTA' }
  ], [-2.15, -1.3, 2.15, 1.3], { lcsc: 'C8678', refAt: [0, -2.6], extra: cathode(-3.35, 0.9) })
  fp('Package_TO_SOT_SMD:SOT-223-3_TabPin2', 'U2', 'AMS1117-3.3', 17, 24, 0, [
    { num: '1', x: -3.15, y: -2.3, w: 2.0, h: 1.5, net: 'GND' },
    { num: '2', x: -3.15, y: 0, w: 2.0, h: 1.5, net: '+3V3' },
    { num: '3', x: -3.15, y: 2.3, w: 2.0, h: 1.5, net: '+12V' },
    { num: '2', x: 3.15, y: 0, w: 2.0, h: 3.8, net: '+3V3' }
  ], [-1.75, -3.25, 1.75, 3.25], { lcsc: 'C6186' })
  C('C2', '10µF', 12.5, 30.5, 0, '+12V', 'GND', '0805')
  C('C3', '22µF', 21.5, 30.5, 0, '+3V3', 'GND', '0805')
  // Pinbelegung des STM32F103C8T6 im LQFP-48: 5/6 Quarz, 8/9 Analogversorgung, 10 PA0 (Strommessung), 32/33 USB, 34/37 SWD, 44 BOOT0
  qfp('Package_QFP:LQFP-48_7x7mm_P0.5mm', 'U1', 'STM32F103C8T6', 37, 35.5, 48, 0.5, 7, 8.4, {
    1: '+3V3', 5: 'XI', 6: 'XO', 7: 'NRST', 8: 'GND', 9: '+3V3', 10: 'SENSE',
    14: 'LED1', 15: 'LED2', 16: 'BTN', 23: 'GND', 24: '+3V3',
    29: 'PWM_B', 30: 'PWM_A', 32: 'USB_DM', 33: 'USB_DP', 34: 'SWDIO', 35: 'GND', 36: '+3V3', 37: 'SWCLK', 44: 'BOOT0', 47: 'GND', 48: '+3V3'
  })
  R('R8', '10k', 36.9, 28.5, 0, 'BOOT0', 'GND')          // startet immer aus dem Flash
  R('R9', '1.5k', 46.8, 33.9, 0, 'USB_DP', '+3V3')       // meldet das Gerät mit Full Speed an
  C('C11', '100n', 30.6, 39.8, 0, 'GND', 'NRST', '0402')
  fp('Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm', 'Y1', '8MHz', 26.5, 34.5, 90, [
    { num: '1', x: -1.1, y: 0.85, w: 1.4, h: 1.2, net: 'XI' }, { num: '2', x: 1.1, y: 0.85, w: 1.4, h: 1.2, net: 'GND' },
    { num: '3', x: 1.1, y: -0.85, w: 1.4, h: 1.2, net: 'XO' }, { num: '4', x: -1.1, y: -0.85, w: 1.4, h: 1.2, net: 'GND' }
  ], [-1.6, -1.25, 1.6, 1.25], { lcsc: 'C9002', silk: false, refAt: [0, -2.4] })
  C('C9', '18p', 27, 38.2, 270, 'XI', 'GND', '0402'); C('C10', '18p', 22.8, 33.4, 180, 'XO', 'GND', '0402')
  // Stützkondensatoren direkt an den Versorgungspins 48, 36, 24 und 9
  C('C4', '100n', 33.6, 29.5, 0, 'GND', '+3V3', '0402')
  C('C5', '100n', 43, 32, 270, 'GND', '+3V3', '0402')
  C('C6', '100n', 40.3, 41.4, 180, 'GND', '+3V3', '0402')
  C('C7', '100n', 30.9, 37, 0, 'GND', '+3V3', '0402')
  C('C12', '4.7µF', 30.4, 42.4, 0, '+3V3', 'GND', '0603')
  // USB-C: Öffnung zeigt nach lokal +y, mit rot=270 zur linken Platinenkante
  {
    const pads: P[] = []
    const sig: [string, number, string][] = [['A1', -3.25, 'GND'], ['A4', -2.45, 'VBUS'], ['A5', -1.25, 'CC1'], ['A6', -0.25, 'USB_DP'], ['A7', 0.25, 'USB_DM'], ['A8', 1.25, ''], ['A9', 2.45, 'VBUS'], ['A12', 3.25, 'GND'],
      ['B1', 3.25, 'GND'], ['B4', 2.45, 'VBUS'], ['B5', 1.75, 'CC2'], ['B6', 0.75, 'USB_DP'], ['B7', -0.75, 'USB_DM'], ['B8', -1.75, ''], ['B9', -2.45, 'VBUS'], ['B12', -3.25, 'GND']]
    for (const [num, px, net] of sig) pads.push({ num, x: px, y: -4.045, w: Math.abs(px) > 2 ? 0.6 : 0.3, h: 1.45, net, rr: 0.25 })
    // Haltelaschen je Seite 0,05 mm größer als in KiCad: 0,25 mm Restring statt 0,2 mm
    for (const [px, py, h, dh] of [[-4.32, -3.13, 2.2, 1.7], [-4.32, 1.05, 1.7, 1.2], [4.32, -3.13, 2.2, 1.7], [4.32, 1.05, 1.7, 1.2]]) pads.push({ num: 'SH', x: px, y: py, w: 1.1, h, drill: 0.6, drillH: dh, shape: 'oval', net: 'GND' })
    for (const px of [-2.89, 2.89]) pads.push({ num: '', x: px, y: -2.6, w: 0.65, h: 0.65, drill: 0.65, np: true })
    fp('Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12', 'J1', 'USB-C', 3.65, 31.5, 270, pads, [-4.47, -3.65, 4.47, 3.65], { lcsc: 'C165948', silk: false, refAt: [0, -5.9] })
  }
  R('R6', '5.1k', 10.4, 27.4, 0, 'CC1', 'GND'); R('R7', '5.1k', 11.6, 34.6, 0, 'CC2', 'GND')   // Rd: meldet sich am USB-C-Netzteil als Verbraucher
  R('R4', '1k', 52, 31.5, 0, 'LED1', 'LA1'); R('R5', '1k', 52, 34.5, 0, 'LED2', 'LA2')
  chip('LED_SMD:LED_0603_1608Metric', 'D1', 'grün', 56.5, 31.5, 180, 1.6, 0.8, 'GND', 'LA1', 'C72043', cathode(-1.55, 0.475))
  chip('LED_SMD:LED_0603_1608Metric', 'D2', 'rot', 56.5, 34.5, 180, 1.6, 0.8, 'GND', 'LA2', 'C2286', cathode(-1.55, 0.475))
  fp('Button_Switch_SMD:SW_SPST_TL3342', 'SW1', 'Taster', 63.5, 35.5, 0, [
    { num: '1', x: -3.1, y: -1.9, w: 1.4, h: 1.0, net: 'BTN' }, { num: '1', x: 3.1, y: -1.9, w: 1.4, h: 1.0, net: 'BTN' },
    { num: '2', x: -3.1, y: 1.9, w: 1.4, h: 1.0, net: 'GND' }, { num: '2', x: 3.1, y: 1.9, w: 1.4, h: 1.0, net: 'GND' }
  ], [-2.6, -2.6, 2.6, 2.6], { lcsc: 'C318884', silk: false, refAt: [0, -3.5] })
  {
    const nets = ['+3V3', 'SWDIO', 'SWCLK', 'NRST', 'GND']
    fp('Connector_PinHeader_2.54mm:PinHeader_1x05_P2.54mm_Vertical', 'J2', 'SWD', 53, 42.6, 90,
      nets.map((n, i) => ({ num: String(i + 1), x: 0, y: i * 2.54, w: 1.7, h: 1.7, drill: 1.0, net: n, shape: i ? 'oval' : 'rect' })),
      [-1.27, -1.27, 1.27, 4 * 2.54 + 1.27], { tht: true, silk: false, refAt: [-2.2, -2.2] })
  }

  // --- Leiterbahnen, Vias, Füllung ---
  // Nicht von Hand gezeichnet: tools/build-demo.ts verlegt die Platine mit den Werkzeugen der App (Anbinden an die
  // Massefläche, „Netz fertig verlegen", Fläche füllen) und legt das geprüfte Ergebnis in demoRoutes.ts ab.
  const rectPoly = (x0: number, y0: number, x1: number, y1: number) => `(pts (xy ${f(OX + x0)} ${f(OY + y0)}) (xy ${f(OX + x1)} ${f(OY + y0)}) (xy ${f(OX + x1)} ${f(OY + y1)}) (xy ${f(OX + x0)} ${f(OY + y1)}))`
  const ptsOf = (pts: number[]) => { const s: string[] = []; for (let i = 0; i < pts.length; i += 2) s.push(`(xy ${f(pts[i])} ${f(pts[i + 1])})`); return `(pts ${s.join(' ')})` }
  const R_ = bare ? null : DEMO_ROUTES
  if (R_) {
    for (const [ax, ay, bx, by, w, net, layer] of R_.tracks) out.push(`  (segment (start ${f(ax)} ${f(ay)}) (end ${f(bx)} ${f(by)}) (width ${f(w)}) (layer "${layer}") (net ${N(net)}))`)
    for (const [x, y, d, drill, net] of R_.vias) out.push(`  (via (at ${f(x)} ${f(y)}) (size ${f(d)}) (drill ${f(drill)}) (layers "F.Cu" "B.Cu") (net ${N(net)}))`)
  }
  const zone = (net: string, layer: string, x0: number, y0: number, x1: number, y1: number) => {
    const fills = R_ ? R_.fills.filter(z => z.net === net && z.layer === layer).flatMap(z => z.polys) : []
    out.push(`  (zone (net ${N(net)}) (net_name "${net}") (layer "${layer}") (hatch edge 0.5) (connect_pads (clearance 0.3)) (min_thickness 0.25) (filled_areas_thickness no) (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5))\n    (polygon ${rectPoly(x0, y0, x1, y1)})\n${fills.map(p => `    (filled_polygon (layer "${layer}") ${ptsOf(p)})\n`).join('')}  )`)
  }
  zone('GND', 'B.Cu', 0.5, 0.5, BW - 0.5, BH - 0.5)

  // --- Kontur mit runden Ecken, Beschriftung ---
  const r = 3
  const L = (x0: number, y0: number, x1: number, y1: number) => out.push(`  (gr_line (start ${f(OX + x0)} ${f(OY + y0)}) (end ${f(OX + x1)} ${f(OY + y1)}) (stroke (width 0.1) (type solid)) (layer "Edge.Cuts"))`)
  const A = (sx: number, sy: number, mx: number, my: number, ex: number, ey: number) => out.push(`  (gr_arc (start ${f(OX + sx)} ${f(OY + sy)}) (mid ${f(OX + mx)} ${f(OY + my)}) (end ${f(OX + ex)} ${f(OY + ey)}) (stroke (width 0.1) (type solid)) (layer "Edge.Cuts"))`)
  const k = r * (1 - Math.SQRT1_2)
  L(r, 0, BW - r, 0); A(BW - r, 0, BW - k, k, BW, r); L(BW, r, BW, BH - r); A(BW, BH - r, BW - k, BH - k, BW - r, BH)
  L(BW - r, BH, r, BH); A(r, BH, k, BH - k, 0, BH - r); L(0, BH - r, 0, r); A(0, r, k, k, r, 0)
  out.push(`  (gr_text "BoardLab Demo · Motortreiber Rev A" (at ${f(OX + 24)} ${f(OY + 1.8)}) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))`)
  out.push(`  (gr_text "12V" (at ${f(OX + 13.6)} ${f(OY + 19.5)}) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))`)
  ;['+12V', 'M1', '+12V', 'M2'].forEach((t, i) => out.push(`  (gr_text "${t}" (at ${f(OX + 70.5)} ${f(OY + 28 - i * 5.08)} 90) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))`))

  const header = `(kicad_pcb (version 20221018) (generator boardlab_demo)
  (general (thickness 1.6))
  (paper "A4")
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (36 "B.SilkS" user) (37 "F.SilkS" user) (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user) (48 "B.Fab" user) (49 "F.Fab" user))
  (setup (pad_to_mask_clearance 0.05))
${netNames.map((n, i) => `  (net ${i} "${n}")`).join('\n')}
`
  return header + out.join('\n') + '\n)\n'
}
