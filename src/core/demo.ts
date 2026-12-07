// Erzeugt eine Demo-Platine als echten .kicad_pcb-Text (läuft durch denselben Importer wie echte Dateien).
import { rotate } from './geom'
import { DEMO_ROUTES } from './demoRoutes'

const OX = 100, OY = 60, BW = 72, BH = 46
const f = (v: number) => (Math.round(v * 10000) / 10000).toString()

/** `bare`: nur Bauteile, Kontur und Flächenumriss – Ausgangspunkt für tools/build-demo.ts */
export function demoKicadPcb(bare = false): string {
  const netNames = ['', 'GND', '+12V', '+3V3', 'VBUS', 'MOTA', 'MOTB', 'GATE_A', 'GATE_B', 'PWM_A', 'PWM_B', 'SENSE', 'USB_DP', 'USB_DM', 'XI', 'XO', 'LED1', 'LED2', 'BTN', 'NRST', 'SWDIO', 'SWCLK', 'LA1', 'LA2', 'CC1']
  const N = (n: string) => { const i = netNames.indexOf(n); if (i < 0) throw new Error('net ' + n); return i }
  const netStr = (n: string) => n ? `(net ${N(n)} "${n}")` : ''
  const out: string[] = []
  const padPos = new Map<string, { x: number; y: number; cx: number; cy: number; net: string; smd: boolean }>()

  interface P { num: string; x: number; y: number; w: number; h: number; net?: string; shape?: string; drill?: number; np?: boolean; rr?: number }
  const fp = (lib: string, ref: string, val: string, x: number, y: number, rot: number, pads: P[], body: [number, number, number, number], opt: { silk?: boolean; tht?: boolean; lcsc?: string; refAt?: [number, number]; extra?: string } = {}) => {
    const ax = OX + x, ay = OY + y
    const [x0, y0, x1, y1] = body
    const lines: string[] = []
    lines.push(`  (footprint "${lib}" (layer "F.Cu") (at ${f(ax)} ${f(ay)}${rot ? ' ' + rot : ''})`)
    lines.push(`    (attr ${opt.tht ? 'through_hole' : 'smd'})`)
    const ra = opt.refAt ?? [0, y0 - 0.9]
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
      else if (p.drill) lines.push(`    (pad "${p.num}" thru_hole ${p.shape ?? 'circle'} ${at} (size ${f(p.w)} ${f(p.h)}) (drill ${f(p.drill)}) (layers "*.Cu" "*.Mask") ${netStr(p.net ?? '')})`)
      else lines.push(`    (pad "${p.num}" smd ${p.shape ?? 'roundrect'} ${at} (size ${f(p.w)} ${f(p.h)}) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio ${p.rr ?? 0.2}) ${netStr(p.net ?? '')})`)
    }
    lines.push('  )')
    out.push(lines.join('\n'))
  }

  // --- Footprint-Bausteine ---
  const chip = (lib: string, ref: string, val: string, x: number, y: number, rot: number, L: number, W: number, n1: string, n2: string, lcsc?: string) =>
    fp(lib, ref, val, x, y, rot, [
      { num: '1', x: -(L / 2 + 0.03), y: 0, w: L * 0.5, h: W + 0.15, net: n1 },
      { num: '2', x: L / 2 + 0.03, y: 0, w: L * 0.5, h: W + 0.15, net: n2 }
    ], [-L / 2, -W / 2, L / 2, W / 2], { lcsc, silk: L > 2.5, refAt: [0, -W / 2 - 1.1] })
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
    fp(lib, ref, val, x, y, 0, pads, [-b, -b, b, b], { silk: false, refAt: [0, -s - 2.0], extra: `    (fp_circle (center ${f(-s - 1.0)} ${f(-s + 0.75)}) (end ${f(-s - 0.85)} ${f(-s + 0.75)}) (stroke (width 0.2) (type solid)) (fill solid) (layer "F.SilkS"))` })
  }
  const hole = (x: number, y: number) => fp('MountingHole:MountingHole_3.2mm_M3', '', 'M3', x, y, 0, [{ num: '', x: 0, y: 0, w: 3.2, h: 3.2, drill: 3.2, np: true }], [-3, -3, 3, 3], { silk: false })
  const terminal = (ref: string, x: number, y: number, rot: number, n1: string, n2: string) =>
    fp('TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', ref, 'Klemme 2p', x, y, rot, [
      { num: '1', x: -2.54, y: 0, w: 2.6, h: 2.6, drill: 1.3, net: n1, shape: 'rect' },
      { num: '2', x: 2.54, y: 0, w: 2.6, h: 2.6, drill: 1.3, net: n2 }
    ], [-5.08, -4.6, 5.08, 5.2], { tht: true, refAt: [0, -5.6] })
  const dpak = (ref: string, val: string, x: number, y: number, g: string, d: string, s: string) =>
    fp('Package_TO_SOT_SMD:TO-252-2', ref, val, x, y, 0, [
      { num: '1', x: -2.28, y: 4.5, w: 1.2, h: 2.4, net: g },
      { num: '2', x: 0, y: -1.7, w: 5.8, h: 6.2, net: d, rr: 0.05 },
      { num: '3', x: 2.28, y: 4.5, w: 1.2, h: 2.4, net: s }
    ], [-3.3, -4.7, 3.3, 1.4], { lcsc: 'C87453', refAt: [-4.4, 3.2] })

  // --- Bestückung ---
  hole(3.5, 3.5); hole(68.5, 3.5); hole(3.5, 42.5); hole(68.5, 42.5)
  // XT60 liegend, Stecköffnung zur linken Platinenkante
  fp('Connector_AMASS:AMASS_XT60PW-M_1x02_P7.20mm_Horizontal', 'J4', 'XT60', 7.5, 17, 90, [
    { num: '1', x: -3.6, y: 0, w: 4.4, h: 4.4, drill: 2.8, net: '+12V', shape: 'rect' },
    { num: '2', x: 3.6, y: 0, w: 4.4, h: 4.4, drill: 2.8, net: 'GND' }
  ], [-7.9, -9.6, 7.9, 2.6], { tht: true, silk: false, refAt: [0, 4.2] })
  terminal('J5', 64.5, 22, 270, 'MOTA', 'MOTB')
  fp('Capacitor_SMD:CP_Elec_6.3x7.7', 'C1', '220µF 25V', 18, 9, 0, [
    { num: '1', x: -2.7, y: 0, w: 3.5, h: 1.6, net: '+12V' }, { num: '2', x: 2.7, y: 0, w: 3.5, h: 1.6, net: 'GND' }
  ], [-3.3, -3.3, 3.3, 3.3], { lcsc: 'C134722' })
  dpak('Q1', 'IRLR7843', 37, 9, 'GATE_A', 'MOTA', 'SENSE')
  dpak('Q2', 'IRLR7843', 51, 9, 'GATE_B', 'MOTB', 'SENSE')
  R('R1', '10mΩ 2W', 44, 24, 0, 'SENSE', 'GND', '2512')
  R('R2', '10k', 33.2, 17.6, 90, 'GATE_A', 'GND')
  R('R3', '10k', 47.2, 17.6, 90, 'GATE_B', 'GND')
  dualRow('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', 'U3', 'TC4427', 27, 23, 0, 8, 1.27, 3.9, 4.9, 5.4, 1.55, 0.6,
    { 1: '', 2: 'PWM_A', 3: 'GND', 4: 'PWM_B', 5: 'GATE_B', 6: '+12V', 7: 'GATE_A', 8: '' })
  C('C8', '1µF', 27, 18.2, 0, '+12V', 'GND', '0805')
  fp('Diode_SMD:D_SMA', 'D3', 'SS34', 58.5, 9, 90, [
    { num: '1', x: -2.0, y: 0, w: 2.0, h: 1.8, net: '+12V' }, { num: '2', x: 2.0, y: 0, w: 2.0, h: 1.8, net: 'MOTB' }
  ], [-2.15, -1.3, 2.15, 1.3], { lcsc: 'C8678', refAt: [0, -2.6] })
  fp('Package_TO_SOT_SMD:SOT-223-3_TabPin2', 'U2', 'AMS1117-3.3', 17, 24, 0, [
    { num: '1', x: -3.15, y: -2.3, w: 2.0, h: 1.5, net: 'GND' },
    { num: '2', x: -3.15, y: 0, w: 2.0, h: 1.5, net: '+3V3' },
    { num: '3', x: -3.15, y: 2.3, w: 2.0, h: 1.5, net: '+12V' },
    { num: '2', x: 3.15, y: 0, w: 2.0, h: 3.8, net: '+3V3' }
  ], [-1.75, -3.25, 1.75, 3.25], { lcsc: 'C6186' })
  C('C2', '10µF', 12.5, 30.5, 0, '+12V', 'GND', '0805')
  C('C3', '22µF', 21.5, 30.5, 0, '+3V3', 'GND', '0805')
  qfp('Package_QFP:LQFP-48_7x7mm_P0.5mm', 'U1', 'STM32G431CBT6', 37, 35.5, 48, 0.5, 7, 8.4, {
    1: '+3V3', 5: 'XI', 6: 'XO', 7: 'NRST', 8: 'GND', 9: '+3V3', 10: 'SENSE',
    14: 'LED1', 15: 'LED2', 16: 'BTN', 23: 'GND', 24: '+3V3',
    29: 'PWM_B', 30: 'PWM_A', 32: 'USB_DM', 33: 'USB_DP', 34: 'SWDIO', 35: 'GND', 36: '+3V3', 37: 'SWCLK', 47: 'GND', 48: '+3V3'
  })
  fp('Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm', 'Y1', '8MHz', 26.5, 34.5, 90, [
    { num: '1', x: -1.1, y: 0.85, w: 1.4, h: 1.2, net: 'XI' }, { num: '2', x: 1.1, y: 0.85, w: 1.4, h: 1.2, net: 'GND' },
    { num: '3', x: 1.1, y: -0.85, w: 1.4, h: 1.2, net: 'XO' }, { num: '4', x: -1.1, y: -0.85, w: 1.4, h: 1.2, net: 'GND' }
  ], [-1.6, -1.25, 1.6, 1.25], { lcsc: 'C9002', silk: false, refAt: [0, -2.4] })
  C('C4', '100n', 30.6, 29.3, 0, '+3V3', 'GND', '0402')
  C('C5', '100n', 43.6, 30.2, 90, '+3V3', 'GND', '0402')
  C('C6', '100n', 43.6, 41.2, 90, 'GND', '+3V3', '0402')
  C('C7', '4.7µF', 30.4, 41.9, 0, '+3V3', 'GND', '0603')
  // USB-C: Öffnung zeigt nach lokal -y, mit rot=90 zur linken Platinenkante
  {
    const pads: P[] = []
    const sig: [string, number, string][] = [['A1', -3.2, 'GND'], ['A4', -2.4, 'VBUS'], ['A5', -1.25, 'CC1'], ['A6', -0.25, 'USB_DP'], ['A7', 0.25, 'USB_DM'], ['B5', 1.75, ''], ['A9', 2.4, 'VBUS'], ['A12', 3.2, 'GND']]
    for (const [num, px, net] of sig) pads.push({ num, x: px, y: 3.4, w: num.match(/A1$|A12|A4|A9/) ? 0.6 : 0.3, h: 1.3, net, rr: 0.1 })
    for (const [i, px, py] of [[0, -4.32, 2.6], [1, 4.32, 2.6], [2, -4.32, -1.6], [3, 4.32, -1.6]] as [number, number, number][]) pads.push({ num: 'S' + (i + 1), x: px, y: py, w: 1.2, h: 2.1, drill: 0.65, shape: 'oval', net: 'GND' })
    fp('Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12', 'J1', 'USB-C', 4.2, 31.5, 90, pads, [-4.47, -3.9, 4.47, 3.4], { lcsc: 'C165948', silk: false, refAt: [0, 5.3] })
  }
  R('R4', '1k', 52, 31.5, 0, 'LED1', 'LA1'); R('R5', '1k', 52, 34.5, 0, 'LED2', 'LA2')
  chip('LED_SMD:LED_0603_1608Metric', 'D1', 'grün', 56.5, 31.5, 180, 1.6, 0.8, 'GND', 'LA1', 'C72043')
  chip('LED_SMD:LED_0603_1608Metric', 'D2', 'rot', 56.5, 34.5, 180, 1.6, 0.8, 'GND', 'LA2', 'C2286')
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
    out.push(`  (zone (net ${N(net)}) (net_name "${net}") (layer "${layer}") (hatch edge 0.5) (connect_pads (clearance 0.3)) (min_thickness 0.25) (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5))\n    (polygon ${rectPoly(x0, y0, x1, y1)})\n${fills.map(p => `    (filled_polygon (layer "${layer}") ${ptsOf(p)})\n`).join('')}  )`)
  }
  zone('GND', 'B.Cu', 7, 0.6, 65, 45.4)

  // --- Kontur mit runden Ecken, Beschriftung ---
  const r = 3
  const L = (x0: number, y0: number, x1: number, y1: number) => out.push(`  (gr_line (start ${f(OX + x0)} ${f(OY + y0)}) (end ${f(OX + x1)} ${f(OY + y1)}) (stroke (width 0.1) (type solid)) (layer "Edge.Cuts"))`)
  const A = (sx: number, sy: number, mx: number, my: number, ex: number, ey: number) => out.push(`  (gr_arc (start ${f(OX + sx)} ${f(OY + sy)}) (mid ${f(OX + mx)} ${f(OY + my)}) (end ${f(OX + ex)} ${f(OY + ey)}) (stroke (width 0.1) (type solid)) (layer "Edge.Cuts"))`)
  const k = r * (1 - Math.SQRT1_2)
  L(r, 0, BW - r, 0); A(BW - r, 0, BW - k, k, BW, r); L(BW, r, BW, BH - r); A(BW, BH - r, BW - k, BH - k, BW - r, BH)
  L(BW - r, BH, r, BH); A(r, BH, k, BH - k, 0, BH - r); L(0, BH - r, 0, r); A(0, r, k, k, r, 0)
  out.push(`  (gr_text "BoardLab Demo · Motortreiber Rev A" (at ${f(OX + 24)} ${f(OY + 1.8)}) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))`)
  out.push(`  (gr_text "12V" (at ${f(OX + 13.6)} ${f(OY + 19.5)}) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))`)
  out.push(`  (gr_text "MOTOR" (at ${f(OX + 66.5)} ${f(OY + 30.2)}) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))`)

  const header = `(kicad_pcb (version 20221018) (generator boardlab_demo)
  (general (thickness 1.6))
  (paper "A4")
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (36 "B.SilkS" user) (37 "F.SilkS" user) (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user) (48 "B.Fab" user) (49 "F.Fab" user))
  (setup (pad_to_mask_clearance 0.05))
${netNames.map((n, i) => `  (net ${i} "${n}")`).join('\n')}
`
  return header + out.join('\n') + '\n)\n'
}
