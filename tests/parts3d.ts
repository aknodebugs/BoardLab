// Erzeugte 3D-Bauteilkörper: Maße, Anschlüsse, Aufdruck, Unterseite, gemeinsame Geometrien
//   npx tsx tests/parts3d.ts
// Alle Bauformen hier sind selbst gebaut (nur Name + Pads). Geprüft wird gegen die Angaben der Gehäuseerkennung (PkgInfo).
import * as THREE from 'three'
import type { Board, Footprint, Pad } from '../src/core/model'
import { classify, type PkgInfo, type PkgKind, type PkgStyle } from '../src/core/packages'

// Zeichenfläche ohne Browser: merkt sich, was aufgedruckt wird
interface Druck { text: string; x: number; y: number; px: number; W: number; H: number }
const drucke: Druck[] = []
const canvas = () => {
  const c = { width: 300, height: 150, getContext: () => ({ font: '', fillStyle: '', textAlign: '', textBaseline: '', fillRect() {}, measureText(t: string) { return { width: t.length * 0.56 * parseFloat(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? '10') } }, fillText(t: string, x: number, y: number) { drucke.push({ text: t, x, y, px: parseFloat(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? '10'), W: c.width, H: c.height }) } }) }
  return c
}
;(globalThis as Record<string, unknown>).document = { createElement: canvas, createElementNS: canvas }
const { buildPart, partContext, releaseParts } = await import('../src/renderer/src/three/parts')
const { capText, henryCode, ohmCode, ohmRings } = await import('../src/renderer/src/three/bodies/part')

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const warnungen: string[] = []; console.warn = (...a: unknown[]) => { warnungen.push(a.map(String).join(' ')) }

// ---------- Bauformen ----------
type Q = [x: number, y: number, w: number, h: number, drill?: number]
const pad = ([x, y, w, h, d]: Q, i: number): Pad => ({
  num: String(i + 1), type: d ? 'thru' : 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, net: i,
  layers: d ? ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : ['F.Cu', 'F.Mask', 'F.Paste'], ...(d ? { drill: { d } } : {})
})
const fp = (pads: Q[], o: Partial<Footprint> = {}): Footprint => ({
  ref: 'U1', value: 'TEST', lib: 'X:TEIL', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: pads.map(pad), graphics: [], texts: [], models: [], props: {}, localGraphics: [],
  dnp: false, excludeFromBom: false, excludeFromPos: false, tht: pads.some(p => p[4]), ...o
})
const two = (c: number, w: number, h: number, d?: number): Q[] => [[-c / 2, 0, w, h, d], [c / 2, 0, w, h, d]]
const dual = (n: number, pitch: number, row: number, w: number, h: number, d?: number, ...more: Q[]): Q[] => {
  const m = n / 2, y = (i: number) => (i - (m - 1) / 2) * pitch
  return [...Array.from({ length: m }, (_, i): Q => [-row / 2, y(i), w, h, d]), ...Array.from({ length: m }, (_, i): Q => [row / 2, y(m - 1 - i), w, h, d]), ...more]
}
const quad = (n: number, pitch: number, row: number, w: number, h: number, ...more: Q[]): Q[] => {
  const m = n / 4, y = (i: number) => (i - (m - 1) / 2) * pitch, q = Array.from({ length: m }, (_, i) => i)
  return [...q.map((i): Q => [-row / 2, y(i), w, h]), ...q.map((i): Q => [y(i), row / 2, h, w]), ...q.map((i): Q => [row / 2, -y(i), w, h]), ...q.map((i): Q => [-y(i), -row / 2, h, w]), ...more]
}
/** Reihe entlang x, mittig; y = Lage der Reihe */
const row = (n: number, pitch: number, w: number, d?: number, y = 0, h = w): Q[] => Array.from({ length: n }, (_, i): Q => [(i - (n - 1) / 2) * pitch, y, w, h, d])
const grid = (nx: number, ny: number, pitch: number, w: number, d?: number): Q[] => Array.from({ length: nx * ny }, (_, i): Q => [(i % nx - (nx - 1) / 2) * pitch, (Math.floor(i / nx) - (ny - 1) / 2) * pitch, w, w, d])

const T = 1.6
interface Fall { f: Footprint; pk: PkgInfo; name: string }
const faelle: Fall[] = []
/** Fall aufnehmen: Bauform:Aussehen[/f = liegend], Maße l × w × h, Pads, Rest (open, label, pitch, cy …) */
function fall(art: string, l: number, w: number, h: number, pads: Q[], o: Partial<PkgInfo> & { lib?: string; value?: string; ref?: string } = {}): void {
  const [a, flach] = art.split('/'), [kind, style] = a.split(':') as [PkgKind, PkgStyle | undefined], { lib, value, ref, ...pk } = o
  faelle.push({ name: art + (lib ? ` (${lib.split(':')[1]})` : ''), f: fp(pads, { lib: lib ?? 'X:TEIL', value: value ?? 'TEST', ref: ref ?? 'U1' }), pk: { kind, ...(style ? { style } : {}), cx: 0, cy: 0, l, w, h, theta: 50, label: o.label ?? '', ...(flach ? { flat: true } : {}), ...pk } })
}

// Chips
fall('chipR', 1.6, 0.8, 0.45, two(1.65, 0.8, 0.95), { value: '4k7', ref: 'R1' }); fall('chipR:melf', 5.8, 2.2, 2.2, two(4.8, 1.8, 2.4), { value: '100k', ref: 'R1' }); fall('chipR:array', 1.6, 3.2, 0.6, dual(8, 0.8, 1.6, 0.8, 0.5), { value: '33R', ref: 'RN1' }); fall('chipR:power', 6.3, 3.2, 0.6, two(5.8, 1.6, 3.4), { value: '10m', ref: 'R1' })
fall('chipC', 3.2, 1.6, 1.6, two(3, 1.2, 1.8), { value: '10u', ref: 'C1' }); fall('chipF', 3.2, 1.6, 0.6, two(3, 1.2, 1.8), { value: '2A', ref: 'F1' }); fall('chipLED', 2, 1.25, 0.8, two(2, 0.9, 1.3), { value: 'rot', ref: 'D1' })
fall('chipL', 2, 1.25, 1, two(2, 0.9, 1.3), { value: '10uH', ref: 'L1' }); fall('chipL:power', 7, 6.6, 4, two(5.8, 2, 3), { value: '4u7', ref: 'L1' }); fall('chipL:drum', 8, 8, 5, two(6, 2, 6), { value: '100uH', ref: 'L1' }); fall('chipL:antenna', 9, 2, 1.2, two(8.6, 1, 2), { value: '868MHz', ref: 'AE1' })
fall('diode', 4.3, 2.6, 2.3, two(4.4, 2, 1.8), { value: 'SS14', ref: 'D1' }); fall('diode:melf', 3.5, 1.5, 1.5, two(3.4, 1.2, 1.7), { value: 'LL4148', ref: 'D1' }); fall('tantal', 3.5, 2.8, 1.9, two(3, 1.6, 2.4), { value: '10u 16V', ref: 'C1' }); fall('elecSMD', 6.6, 6.6, 7.7, two(5.4, 3.4, 1.6), { value: '47uF/25V', ref: 'C1' })
fall('led5050:plcc', 5, 5, 1.6, dual(4, 3.3, 4.9, 1.5, 1), { value: 'WS2812B', ref: 'D1' }); fall('led5050:dome', 3.5, 3.5, 2, two(3, 1, 3), { value: 'weiss', ref: 'D1' }); fall('led5050:side/f', 4, 1.2, 0.9, two(3.6, 1, 1), { value: 'weiss', ref: 'D1', open: 270 })
fall('crystalSMD', 3.2, 2.5, 0.8, dual(4, 1.7, 2.2, 1.2, 1), { value: '16MHz', ref: 'Y1' }); fall('crystalSMD:ceramic', 3.2, 1.3, 0.9, two(2.4, 0.8, 1.6), { value: '8MHz', ref: 'Y1' }); fall('crystalSMD:hc49', 11.4, 4.7, 4.2, two(9.6, 5, 2), { value: '12MHz', ref: 'Y1' })
// ICs und Leistung
fall('gullwing', 3.9, 4.9, 1.75, dual(8, 1.27, 5.4, 1.6, 0.6), { value: 'LM358' }); fall('gullwing', 7, 7, 1.2, quad(48, 0.5, 8.3, 1.4, 0.3), { value: 'STM32F103C8T6' }); fall('gullwing', 1.3, 2.9, 1.1, [[-1.1, -0.95, 1, 0.6], [-1.1, 0.95, 1, 0.6], [1.1, 0, 1, 0.6]], { value: 'BC847', ref: 'Q1' })
fall('gullwing:tab', 3.5, 6.5, 1.7, [[-3.1, -2.3, 2, 1.3], [-3.1, 0, 2, 1.3], [-3.1, 2.3, 2, 1.3], [3.1, 0, 2, 3.6]], { value: 'AMS1117' }); fall('gullwing:transformer', 9, 12.7, 6, dual(16, 1.27, 9.6, 1.6, 0.7), { value: 'H1102' }); fall('gullwing:bridge', 6.4, 8.3, 2.6, dual(4, 5, 7.6, 1.6, 1.4), { value: 'DF10S', ref: 'D1' })
fall('gullwing:jlead', 7.6, 10.2, 3.5, dual(16, 1.27, 7.4, 2, 0.6), { value: 'SOJ' }); fall('gullwing:dip', 6.4, 9.6, 3.6, dual(8, 2.54, 9, 2, 1.7), { value: 'PC817' })
fall('qfn', 5, 5, 0.9, quad(32, 0.5, 5, 0.8, 0.28, [0, 0, 3.4, 3.4]), { value: 'CP2102N' }); fall('qfn:metal', 6, 5, 1.6, dual(12, 0.8, 5.2, 0.9, 0.5), { value: 'IMU' }); fall('qfn:power', 5, 6, 1.05, [[-1.9, 2.7, 0.7, 1.2], [-0.64, 2.7, 0.7, 1.2], [0.64, 2.7, 0.7, 1.2], [1.9, 2.7, 0.7, 1.2], [0, -1.2, 4.6, 4]], { value: 'BSC014N04', ref: 'Q1' }); fall('qfn:lga', 4, 4, 0.9, grid(4, 4, 0.8, 0.45), { value: 'LGA' })
fall('bga', 13, 13, 1.4, grid(15, 15, 0.8, 0.4), { value: 'XC7A35T' })
fall('dpak', 9.2, 6.6, 2.3, [[-4.2, -2.28, 2.2, 1.2], [-4.2, 2.28, 2.2, 1.2], [2.1, 0, 6, 6]], { value: 'IRLR024', ref: 'Q1' }); fall('dpak', 13, 10.2, 4.4, [...Array.from({ length: 7 }, (_, i): Q => [-7.2, (i - 3) * 1.27, 3, 0.8]), [2, 0, 9.6, 10]], { value: 'BTS50', ref: 'Q1', label: 'D2PAK-7' })
const drei = (p: number, d = 1.2): Q[] => row(3, p, 1.9, d, 0, 2.2)
fall('to220:to220', 10.2, 4.6, 19.5, drei(2.54), { value: 'IRF540N', ref: 'Q1', cy: -0.6 }); fall('to220:full', 10.2, 4.7, 19.5, drei(2.54), { value: 'STP10NK60ZFP', ref: 'Q1', cy: -0.6 }); fall('to220:to247', 15.9, 5, 24, drei(5.45, 1.5), { value: 'IGBT', ref: 'Q1', cy: -0.6 }); fall('to220:to264', 20, 5, 29, drei(5.45, 1.6), { value: 'IXFK', ref: 'Q1', cy: -0.6 }); fall('to220:to126', 7.8, 2.8, 16, drei(2.28, 1), { value: 'BD139', ref: 'Q1' }); fall('to220:to251', 6.6, 2.3, 16, drei(2.28, 1), { value: 'IRFU', ref: 'Q1' })
fall('to220:to220/f', 10.2, 19.5, 4.6, row(3, 2.54, 1.9, 1.2, 12, 2.2), { value: 'L7805', ref: 'U1' })
fall('to92', 4.8, 3.6, 7.5, row(3, 1.27, 1, 0.7, 0.6, 1.4), { value: 'BC547', ref: 'Q1' }); fall('to92/f', 4.8, 5.5, 3.9, row(3, 1.27, 1, 0.7, 5.6, 1.4), { value: 'BC547', ref: 'Q1' })
fall('tht:dip', 6.6, 9.6, 3.9, dual(8, 2.54, 7.62, 1.6, 1.6, 0.8), { value: 'NE555' }); fall('tht:sip', 20, 3.4, 8, row(8, 2.54, 1.6, 0.8), { value: '10k', ref: 'RN1' }); fall('tht:can', 8.5, 8.5, 6.6, [[2.54, 0, 1.4, 1.4, 0.8], [0, 2.54, 1.4, 1.4, 0.8], [-2.54, 0, 1.4, 1.4, 0.8]], { value: '2N2219', ref: 'Q1' }); fall('tht:bridge', 9.2, 9.2, 5.6, [[-2.5, -2.5, 2, 2, 1], [2.5, -2.5, 2, 2, 1], [2.5, 2.5, 2, 2, 1], [-2.5, 2.5, 2, 2, 1]], { value: 'W10M', ref: 'D1' })
fall('tht:box', 12, 10, 8, two(7.5, 2, 2, 1), { value: 'NTC' }); fall('tht:glass', 14, 14, 40, [[-4, 0, 2, 2, 1], [4, 0, 2, 2, 1], [0, 4, 2, 2, 1], [0, -4, 2, 2, 1]], { value: 'ECC83', ref: 'V1' }); fall('tht:seg7', 12.6, 19, 8, [...row(5, 2.54, 1.6, 0.8, -7.62), ...row(5, 2.54, 1.6, 0.8, 7.62)], { value: 'SC56', ref: 'U1' }); fall('tht:display', 80, 36, 11, row(16, 2.54, 1.8, 1, -15.5), { value: 'LCD 16x2' })
fall('tht:psu', 34, 20.2, 15, [[-14.7, -2.5, 2.4, 2.4, 1.2], [-14.7, 2.5, 2.4, 2.4, 1.2], [14.7, -5, 2.4, 2.4, 1.2], [14.7, 5, 2.4, 2.4, 1.2]], { value: 'HLK-PM01', ref: 'PS1' }); fall('tht:transformer', 32, 27, 22, [[-10, -10, 2.4, 2.4, 1.2], [-5, -10, 2.4, 2.4, 1.2], [-10, 10, 2.4, 2.4, 1.2], [10, 10, 2.4, 2.4, 1.2]], { value: '230V/12V', ref: 'T1' }); fall('tht:dipSocket', 10.2, 12.7, 4.3, dual(8, 2.54, 7.62, 1.6, 1.6, 0.8), { value: 'DIP-8' }); fall('tht:dipSocket', 27.9, 50.9, 8.5, dual(40, 2.54, 25.4, 2.4, 1.6, 0.8), { value: 'Z80', label: 'DIP im Sockel' })
// bedrahtet
fall('axial/f', 6.3, 2.5, 2.5, two(10.16, 1.6, 1.6, 0.8), { value: '4k7', ref: 'R1', label: 'Widerstand' }); fall('axial', 2.5, 2.5, 8, two(2.54, 1.6, 1.6, 0.8), { value: '4k7', ref: 'R1', label: 'Widerstand' }); fall('axial:can', 5, 5, 11, [[0, 0, 2, 2, 1.2], [5.08, 0, 2, 2, 1.2]], { value: '1N5408', ref: 'D1', label: 'Diode' }); fall('axial:glass/f', 3.9, 1.9, 1.9, two(7.62, 1.6, 1.6, 0.8), { value: '1N4148', ref: 'D1', label: 'Diode' }); fall('axial:cement/f', 22, 9.5, 9.5, two(30, 2.4, 2.4, 1.2), { value: '0R1 5W', ref: 'R1', label: 'Widerstand' }); fall('axial:loop', 12.4, 4.8, 6, two(11.4, 3, 3, 1.5), { value: '5m', ref: 'R1', label: 'Shunt' })
fall('radial:disc', 5, 2.5, 6, two(5, 1.6, 1.6, 0.8), { value: '100n', ref: 'C1' }); fall('radial:film', 18, 7.5, 13.5, two(15, 2, 2, 1), { value: '100n X2', ref: 'C1' }); fall('radial:toroid', 20, 9, 20, two(10, 2, 2, 1), { value: '100uH', ref: 'L1' }); fall('radial:toroid/f', 20, 20, 9, two(16, 2, 2, 1), { value: '100uH', ref: 'L1' }); fall('radial:choke', 18, 16, 20, dual(4, 10, 13, 2, 2, 1), { value: '10mH', ref: 'L1' }); fall('radial:drum', 8, 8, 9, two(5, 1.8, 1.8, 0.9), { value: '100uH', ref: 'L1' }); fall('radial:box', 9, 7, 9, two(5, 1.8, 1.8, 0.9), { value: 'X', ref: 'U1' })
fall('elecTHT', 10, 10, 20, two(5, 2, 2, 1), { value: '1000uF/35V', ref: 'C1' }); fall('elecTHT/f', 20, 10, 10, two(25, 2, 2, 1), { value: '47uF', ref: 'C1' }); fall('ledTHT', 5.8, 5.8, 8.6, two(2.54, 1.8, 1.8, 0.9), { value: 'gruen', ref: 'D1' }); fall('ledTHT/f', 5.8, 11, 5.4, two(2.54, 1.8, 1.8, 0.9).map((p): Q => [p[0], 8, p[2], p[3], p[4]]), { value: 'rot', ref: 'D1', open: 90 }); fall('ledTHT:box', 5, 2.5, 7, two(2.54, 1.8, 1.8, 0.9), { value: 'gelb', ref: 'D1' })
fall('fuseTHT', 22, 6.5, 7, two(22, 3, 3, 1.3), { value: 'T2A', ref: 'F1' }); fall('fuseTHT:clip', 26, 7, 9, [[-11, -2.5, 2.5, 2.5, 1.3], [-11, 2.5, 2.5, 2.5, 1.3], [11, -2.5, 2.5, 2.5, 1.3], [11, 2.5, 2.5, 2.5, 1.3]], { value: '5x20', ref: 'F1' }); fall('fuseTHT:holder', 23, 10, 12, two(22.5, 3, 3, 1.3), { value: '5x20', ref: 'F1' }); fall('fuseTHT:blade', 15, 6, 14, two(9.9, 3, 3, 1.5), { value: '10A', ref: 'F1' })
fall('crystalTHT:hc49', 11, 4.7, 13.1, two(4.88, 1.5, 1.5, 0.8), { value: '16MHz', ref: 'Y1' }); fall('crystalTHT:cylinder', 2, 2, 7.2, two(0.7, 0.6, 1, 0.3), { value: '32.768kHz', ref: 'Y1' }); fall('crystalTHT:ceramic', 10, 5, 9.5, row(3, 2.5, 1.5, 0.8), { value: '8MHz', ref: 'Y1' }); fall('crystalTHT:osc', 12.8, 12.8, 5.9, [[-3.81, 3.81, 1.6, 1.6, 0.8], [3.81, 3.81, 1.6, 1.6, 0.8], [3.81, -3.81, 1.6, 1.6, 0.8], [-3.81, -3.81, 1.6, 1.6, 0.8]], { value: '20MHz', ref: 'X1' })
fall('relay', 19, 15.5, 15.5, [[-8, 0, 2.5, 2.5, 1.3], [-6, -6, 2.5, 2.5, 1.3], [-6, 6, 2.5, 2.5, 1.3], [6, -6, 2.5, 2.5, 1.3], [6, 6, 2.5, 2.5, 1.3]], { value: 'SRD-05VDC', ref: 'K1' }); fall('buzzer', 12, 12, 9.5, two(7.6, 2, 2, 1), { value: 'TMB12A05', ref: 'BZ1' }); fall('buzzer:box', 14, 10, 6, two(9, 2, 2, 1), { value: 'X', ref: 'BZ1' })
// Stecker
const usbC: Q[] = [...row(12, 0.5, 0.3, undefined, -3.8, 1.1), [-4.32, -3.1, 1, 2.1, 0.6], [4.32, -3.1, 1, 2.1, 0.6], [-4.32, 1.1, 1, 1.8, 0.6], [4.32, 1.1, 1, 1.8, 0.6]]
fall('usb/f', 8.9, 7.3, 3.2, usbC, { lib: 'X:USB_C_Receptacle', ref: 'J1', open: 270 }); fall('usb/f', 13.1, 14, 7, [...row(4, 2.3, 1.5, 0.9, -5.5), [-6.57, -2.8, 2.6, 2.6, 2.3], [6.57, -2.8, 2.6, 2.6, 2.3]], { lib: 'X:USB_A_Horizontal', ref: 'J1', open: 270 }); fall('usb/f', 7.5, 5, 2.6, [...row(5, 0.65, 0.4, undefined, -2.4, 1.4), [-3.3, 0.4, 1.8, 1.9], [3.3, 0.4, 1.8, 1.9]], { lib: 'X:USB_Micro-B', ref: 'J1', open: 270 }); fall('usb', 12, 11, 11, [[-1.25, -2, 1.7, 1.7, 0.9], [1.25, -2, 1.7, 1.7, 0.9], [-1.25, 0, 1.7, 1.7, 0.9], [1.25, 0, 1.7, 1.7, 0.9], [-6, 2.7, 3, 3, 2.3], [6, 2.7, 3, 3, 2.3]], { lib: 'X:USB_B_Vertical', ref: 'J1' })
fall('connector:hdmi/f', 15, 11.5, 6, [...row(19, 0.5, 0.3, undefined, -5.2, 1.8), [-7.2, -3, 1.4, 2.2, 0.8], [7.2, -3, 1.4, 2.2, 0.8], [-7.2, 3, 1.4, 2.2, 0.8], [7.2, 3, 1.4, 2.2, 0.8]], { lib: 'X:HDMI_A', ref: 'J1', open: 270, label: 'HDMI-Buchse' }); fall('connector:dsub/f', 30.8, 18, 12.5, [...row(5, 2.77, 1.7, 1, -6), ...row(4, 2.77, 1.7, 1, -8.84), [-12.5, -3, 4, 4, 3.2], [12.5, -3, 4, 4, 3.2]], { lib: 'X:DSUB-9_Female', ref: 'J1', open: 270 }); fall('connector:audio/f', 14, 12, 5.5, [[-5, -4, 2, 2.4], [0, -5, 2, 2.4], [5, -4, 2, 2.4], [5, 5, 2, 2.4]], { ref: 'J1', open: 0 })
fall('connector:ufl', 2.6, 2.6, 1.25, [[0, -1.5, 1, 1], [-1.5, 0, 1, 2.2], [1.5, 0, 1, 2.2]], { ref: 'J1' }); fall('connector:sma', 6.4, 6.4, 9.6, [[0, 0, 2, 2, 1.3], [-2.54, -2.54, 2, 2, 1.3], [2.54, -2.54, 2, 2, 1.3], [-2.54, 2.54, 2, 2, 1.3], [2.54, 2.54, 2, 2, 1.3]], { ref: 'J1' }); fall('connector:bnc/f', 14.5, 33, 14.5, [[0, -12, 2, 2, 1], [2.54, -12, 2, 2, 1], [-5, -8, 3, 3, 2], [5, -8, 3, 3, 2]], { ref: 'J1', open: 270 })
fall('connector:b2b', 20, 5, 4, dual(40, 0.8, 4, 1.4, 0.4).map((p): Q => [p[1], p[0], p[3], p[2]]), { ref: 'J1', pitch: 0.8 }); fall('connector:sata', 16, 6, 8, row(7, 1.27, 1.2, 0.7), { ref: 'J1' }); fall('connector:din', 28, 10, 11, [...row(8, 2.54, 1.6, 1, -2.54), ...row(8, 2.54, 1.6, 1, 2.54)], { ref: 'J1', lib: 'X:DIN41612_B_16' }); fall('connector:iec/f', 28, 30, 24, [[-7, -11, 3, 3, 1.6], [7, -11, 3, 3, 1.6], [0, -7, 3, 3, 1.6]], { ref: 'J1', open: 270 }); fall('connector:pogo', 6, 2, 4, row(2, 2.54, 1.5), { ref: 'J1' }); fall('connector:blade', 6.6, 1, 8, two(5, 2.4, 2.4, 1.4), { ref: 'J1' })
fall('connector:fpc/f', 14, 5.5, 2, [...row(20, 0.5, 0.3, undefined, -2.6, 1.3), [-6.4, 0.6, 1.6, 2.4], [6.4, 0.6, 1.6, 2.4]], { ref: 'J1', open: 270, pitch: 0.5 }); fall('connector:jst', 12.4, 5.75, 7, row(4, 2.5, 1.7, 0.95), { lib: 'X:JST_XH_4', ref: 'J1', pitch: 2.5 }); fall('connector:jst/f', 6, 4.25, 2.95, [...row(4, 1, 0.6, undefined, -2.1, 1.5), [-2.8, 1.8, 1.2, 1.8], [2.8, 1.8, 1.2, 1.8]], { lib: 'X:JST_SH_4', ref: 'J1', open: 270, pitch: 1 }); fall('connector:jst', 7.2, 8.8, 9.9, [[0, -4.7, 1.3, 2.5], [0, 4.7, 1.3, 2.5]], { lib: 'X:Micro-Fit_2x01', ref: 'J1', pitch: 3 }); fall('connector:box', 21, 18, 12, [[-8, -6, 2, 2, 1], [8, -6, 2, 2, 1], [8, 6, 2, 2, 1]], { ref: 'J1' })
fall('rj45:rj/f', 16, 21, 13.3, [...row(8, 1.27, 1.5, 0.9, -8), [-5.7, 0, 3.3, 3.3, 3.2], [5.7, 0, 3.3, 3.3, 3.2]], { ref: 'J1', open: 270 }); fall('jack/f', 9, 14, 11, [[0, -6.5, 3.5, 1.6, 1], [0, -0.5, 3.5, 1.6, 1], [4.5, -3.5, 1.6, 3.5, 1]], { ref: 'J1', open: 270 }); fall('sdcard:card/f', 14, 15, 1.9, [...row(8, 1.1, 0.7, undefined, -6.6, 1.6), [-7, 5, 1.2, 2], [7, 5, 1.2, 2]], { ref: 'J1', open: 270 }); fall('xt', 16, 8, 16, two(7.2, 4, 4, 2.7), { lib: 'X:XT60', ref: 'J1' }); fall('xt/f', 16, 20, 8, two(7.2, 4, 4, 2.7).map((p): Q => [p[0], -8, p[2], p[3], p[4]]), { lib: 'X:XT60PW', ref: 'J1', open: 270 })
fall('terminal:screw', 15, 8, 10.2, row(3, 5.08, 2.4, 1.3), { ref: 'J1', pitch: 5.08, value: 'L/N/PE' }); fall('terminal:plug', 15.5, 8.6, 12, row(3, 5.08, 2.4, 1.3), { ref: 'J1', pitch: 5.08 }); fall('terminal:plug/f', 15.5, 12, 8.6, row(3, 5.08, 2.4, 1.3, -4), { ref: 'J1', pitch: 5.08, open: 270 }); fall('terminal:spring', 15, 14, 16, [...row(3, 5, 2.4, 1.3, -2.5), ...row(3, 5, 2.4, 1.3, 2.5)], { ref: 'J1', pitch: 5 })
fall('header', 12.7, 2.54, 8.54, row(5, 2.54, 1.7, 1), { ref: 'J1', pitch: 2.54 }); fall('header/f', 12.7, 10.4, 2.54, row(5, 2.54, 1.7, 1, -4.5), { ref: 'J1', pitch: 2.54, open: 270 }); fall('header/f', 12.7, 10.4, 2.54, row(5, 2.54, 1, undefined, -4.5, 2.5), { ref: 'J1', pitch: 2.54, open: 270, lib: 'X:SMD_Horizontal' }); fall('header:shroud', 20.3, 8.9, 9.1, [...row(5, 2.54, 1.7, 1, -1.27), ...row(5, 2.54, 1.7, 1, 1.27)], { ref: 'J1', pitch: 2.54 }); fall('header:shroud/f', 20.3, 13, 9.1, [...row(5, 2.54, 1.7, 1, -6), ...row(5, 2.54, 1.7, 1, -3.46)], { ref: 'J1', pitch: 2.54, open: 270 })
fall('socket', 12.7, 2.54, 8.5, row(5, 2.54, 1.7, 1), { ref: 'J1', pitch: 2.54 }); fall('socket/f', 12.7, 10, 2.54, row(5, 2.54, 1.7, 1, -4.6), { ref: 'J1', pitch: 2.54, open: 270 })
// Bedienteile, Module, Mechanik
fall('switch:tact', 6, 6, 5, dual(4, 4.5, 6.5, 2, 2, 1), { ref: 'SW1' }); fall('switch:dipSwitch', 9.8, 11.7, 6.8, dual(8, 2.54, 7.62, 1.6, 1.6, 0.8), { ref: 'SW1', pitch: 2.54 }); fall('switch:dipSwitch', 12.6, 11.7, 10.2, dual(8, 2.54, 7.62, 1.6, 1.6, 0.8), { ref: 'SW1', pitch: 2.54, lib: 'X:SW_DIP_x04_Piano' }); fall('switch:glass', 14, 2.3, 2.9, two(17, 2, 2, 1), { ref: 'SW1' }); fall('switch:key', 14, 14, 11.6, [[-3.81, -2.54, 2.3, 2.3, 1.5], [2.54, -5.08, 2.3, 2.3, 1.5]], { ref: 'SW1' }); fall('switch:rotary', 10, 10, 5, [[-2.54, -3.8, 1.6, 1.6, 0.8], [0, -3.8, 1.6, 1.6, 0.8], [2.54, -3.8, 1.6, 1.6, 0.8], [0, 3.8, 1.6, 1.6, 0.8]], { ref: 'SW1' }); fall('switch:toggle', 13, 8, 12, row(3, 4.7, 2.4, 1.5), { ref: 'SW1' }); fall('switch:slide', 8.6, 4.4, 5.5, row(3, 2.5, 1.7, 0.9), { ref: 'SW1' }); fall('switch:slide/f', 6.7, 4, 1.5, [...row(3, 2.25, 0.7, undefined, -2.2, 1.5), [-3.6, 0, 1, 0.8], [3.6, 0, 1, 0.8]], { ref: 'SW1', open: 270 })
fall('pot:encoder', 13.4, 14, 20, [[-2.5, -7.5, 2, 2, 1], [0, -7.5, 2, 2, 1], [2.5, -7.5, 2, 2, 1], [-2.5, 7, 2, 2, 1], [2.5, 7, 2, 2, 1]], { ref: 'SW1' }); fall('pot:fader', 60, 9, 7, [[-28, -2, 2, 2, 1.2], [28, -2, 2, 2, 1.2], [28, 2, 2, 2, 1.2]], { ref: 'RV1', value: '10k' }); fall('pot:trim', 9.5, 4.8, 10, row(3, 2.54, 1.5, 0.8), { ref: 'RV1', value: '10k' }); fall('pot:knob', 16, 13, 12, row(3, 5, 2, 1, 5), { ref: 'RV1', value: '10k' })
fall('battery:cell', 77, 21, 19.5, two(72, 3, 3, 1.5), { ref: 'BT1', value: '18650' }); fall('battery:coin', 23, 16, 5, two(21, 3, 4), { ref: 'BT1', value: 'CR2032' })
fall('module', 18, 40, 6, dual(28, 2.54, 15.24, 1.6, 1.6, 0.9), { value: 'Nano' }); fall('module:castellated', 18, 25.5, 3.1, dual(28, 1.27, 17.5, 1.5, 0.9), { value: 'ESP32-WROOM-32', lib: 'X:ESP32-WROOM-32' }); fall('module:antenna', 14, 20, 2.5, dual(20, 1.27, 13.6, 1.5, 0.9), { value: 'BLE' }); fall('module:box', 60, 40, 12, [[-25, -15, 4, 4, 2], [25, -15, 4, 4, 2], [-25, 15, 4, 4, 2], [25, 15, 4, 4, 2]], { value: 'IGBT' })
fall('mech:standoff', 5, 5, 6, [[0, 0, 6, 6, 4.2]], { ref: 'H1', value: 'M3' }); fall('mech:heatsink', 30, 25, 25, two(20, 3, 3, 1.5), { ref: 'HS1' }); fall('mech:shield', 30, 25, 3, [[-14.5, 0, 1, 20], [14.5, 0, 1, 20], [0, -12, 20, 1], [0, 12, 20, 1]], { ref: 'SH1' }); fall('mech:loop', 2.6, 1.4, 4, two(2.54, 1.6, 1.6, 0.9), { ref: 'TP1' }); fall('mech:screw', 5.5, 5.5, 2.4, [[0, 0, 6, 6, 3.2]], { ref: 'H1', value: 'M3' })
fall('generic', 8, 6, 3, dual(6, 2, 7, 1.5, 1), { value: 'ABC123' })

// ---------- Prüfung eines Körpers ----------
interface Netz { m: THREE.Mesh; druck: boolean }
const netze = (g: THREE.Object3D): Netz[] => { const l: Netz[] = []; g.traverseVisible(o => { const m = o as THREE.Mesh; if (m.isMesh) l.push({ m, druck: (m.material as THREE.Material).name === 'aufdruck' }) }); return l }
const punkte = (m: THREE.Mesh, f: (x: number, y: number, z: number) => void) => { const q = m.geometry.attributes.position; for (let i = 0; i < q.count; i++) f(q.getX(i), q.getY(i), q.getZ(i)) }
const drill = (p: Pad) => Math.max(p.drill?.d ?? 0, p.drill?.w ?? 0)

/** Teile, die ihr Rechteck von Natur aus nicht ausfüllen (Drahtbügel, Ringkern mit Wicklungslücke, abgeflachter LED-Rand) … */
const LUFTIG = /^(?:mech:loop|radial:toroid|ledTHT:)$/
/** … und Kragen mit Lasche: Das Rechteck gilt für den runden Becher */
const LASCHE = /^tht:can$/

function pruefe(f: Footprint, pk: PkgInfo, g: THREE.Group): string[] {
  const bad: string[] = [], b = new THREE.Box3(), v = new THREE.Vector3(), l = netze(g)
  if (!l.length) return ['kein Netz']
  const nah = f.pads.map(() => false), durch = f.pads.map(() => false)
  let nan = false, unten = false, druckDaneben = false
  for (const { m, druck } of l) {
    const ix = m.geometry.index, n = m.geometry.attributes.position.count
    if (!ix || ix.count < 3 || !n) { bad.push('leeres Netz'); continue }
    for (let i = 0; i < ix.count; i++) if (ix.getX(i) >= n) { bad.push('Index außerhalb'); break }
    punkte(m, (x, y, z) => {
      if (!Number.isFinite(x + y + z)) { nan = true; return }
      if (druck) { if (Math.abs(x - pk.cx) > pk.l / 2 + 0.05 || Math.abs(z - pk.cy) > pk.w / 2 + 0.05 || y > pk.h + 0.05 || y < 0) druckDaneben = true }
      if (y < -0.06 && !f.pads.some(p => p.drill && Math.hypot(p.local.x - x, p.local.y - z) < Math.max(drill(p), p.size.x, p.size.y) / 2 + 0.35)) unten = true
      if (y > -0.02) b.expandByPoint(v.set(x, y, z))
      f.pads.forEach((p, i) => { const dx = Math.abs(p.local.x - x), dz = Math.abs(p.local.y - z); if (p.drill) { if (y < -T && Math.hypot(dx, dz) < p.drill.d) durch[i] = true } else if (y < 0.45 && dx <= p.size.x / 2 + 0.02 && dz <= p.size.y / 2 + 0.02) nah[i] = true })
    })
  }
  if (nan) bad.push('NaN'); if (unten) bad.push('ragt neben den Bohrungen in die Platine'); if (druckDaneben) bad.push('Aufdruck außerhalb des Körpers')
  if (pk.kind !== 'mech') { 
    // was ganz unter dem Körper liegt (Kühlfläche, innere Kugeln), ist nicht zu sehen und wird nicht gebaut
    const verdeckt = (p: Pad) => !p.drill && Math.abs(p.local.x - pk.cx) + p.size.x / 2 < pk.l / 2 + 0.1 && Math.abs(p.local.y - pk.cy) + p.size.y / 2 < pk.w / 2 + 0.1
    const ohne = f.pads.filter((p, i) => !(p.drill ? durch[i] : nah[i] || verdeckt(p))); if (ohne.length) bad.push(`ohne Anschluss: Pad ${ohne.map(p => p.num).slice(0, 4).join(', ')}`) }
  let x0 = pk.cx - pk.l / 2, x1 = pk.cx + pk.l / 2, z0 = pk.cy - pk.w / 2, z1 = pk.cy + pk.w / 2; const tol = 0.12 + 0.02 * Math.max(pk.l, pk.w), art = `${pk.kind}:${pk.style ?? ''}`
  if (Math.abs(b.max.y - pk.h) > 0.08 + 0.02 * pk.h) bad.push(`Höhe ${b.max.y.toFixed(2)} statt ${pk.h}`)
  if ([b.min.x - x0, x1 - b.max.x, b.min.z - z0, z1 - b.max.z].some(d => d > tol) && !LUFTIG.test(art)) bad.push(`zu klein: ${(b.max.x - b.min.x).toFixed(2)}×${(b.max.z - b.min.z).toFixed(2)} statt ${pk.l}×${pk.w}`)
  for (const p of f.pads) { x0 = Math.min(x0, p.local.x - p.size.x / 2); x1 = Math.max(x1, p.local.x + p.size.x / 2); z0 = Math.min(z0, p.local.y - p.size.y / 2); z1 = Math.max(z1, p.local.y + p.size.y / 2) }
  if ([x0 - b.min.x, b.max.x - x1, z0 - b.min.z, b.max.z - z1].some(d => d > tol + (LASCHE.test(art) ? 0.8 : 0))) bad.push(`ragt über: ${b.min.x.toFixed(2)}…${b.max.x.toFixed(2)} × ${b.min.z.toFixed(2)}…${b.max.z.toFixed(2)} statt ${pk.l}×${pk.w}`)
  return bad
}

console.log('Alle Bauformen: Maße wie erkannt, Anschlüsse auf den Pads, nichts in der Platine')
for (const { name, f, pk } of faelle) {
  const e = pruefe(f, pk, buildPart(f, pk, { thickness: T })); ok(!e.length, name + (e.length ? ': ' + e.join('; ') : ''))
}

{
  // jede Bauform und jedes Aussehen, das die Erkennung kennt, kommt oben vor (fehlt hier ein neues, meldet es der Typprüfer)
  const arten: Record<PkgKind, 1> = { chipR: 1, chipC: 1, chipL: 1, chipLED: 1, chipF: 1, diode: 1, tantal: 1, gullwing: 1, qfn: 1, bga: 1, dpak: 1, to220: 1, elecSMD: 1, elecTHT: 1, crystalSMD: 1, crystalTHT: 1, header: 1, socket: 1, usb: 1, connector: 1, terminal: 1, module: 1, switch: 1, axial: 1, radial: 1, tht: 1, none: 1, generic: 1, ledTHT: 1, to92: 1, fuseTHT: 1, xt: 1, led5050: 1, battery: 1, buzzer: 1, pot: 1, jack: 1, rj45: 1, sdcard: 1, relay: 1, mech: 1 }
  const da = new Set(faelle.map(f => f.pk.kind as string)), fehlt = Object.keys(arten).filter(k => k !== 'none' && !da.has(k))
  ok(!fehlt.length, 'jede Bauform geprüft' + (fehlt.length ? ', es fehlt: ' + fehlt.join(', ') : ` (${faelle.length} Fälle)`))
  ok(!warnungen.length, 'kein Bauteil musste auf den neutralen Körper ausweichen' + (warnungen.length ? ': ' + warnungen.slice(0, 3).join(' | ') : ''))
  ok(!netze(buildPart(fp([[0, 0, 1, 1]]), { kind: 'none', cx: 0, cy: 0, l: 1, w: 1, h: 0, theta: 0, label: '' }, { thickness: T })).length, 'ohne Körper bleibt leer')
}

console.log('Unterseite: gleiche Maße, gespiegelt; Schrift bleibt lesbar')
{
  // auf der Unterseite sind die Koordinaten der Bibliothek an der x-Achse gespiegelt; der Viewer klappt den Körper mit scale.y = −1 um
  const bad: string[] = []
  for (const { name, f, pk } of faelle) {
    const open = pk.open === 90 ? 270 : pk.open === 270 ? 90 : pk.open, pk2 = { ...pk, cy: -pk.cy, ...(open !== undefined ? { open } : {}) }
    const f2: Footprint = { ...f, side: 'bottom', pads: f.pads.map(p => ({ ...p, at: { x: p.at.x, y: -p.at.y }, local: { x: p.local.x, y: -p.local.y } })) }
    const e = pruefe(f2, pk2, buildPart(f2, pk2, { thickness: T })); if (e.length) bad.push(name + ': ' + e.join('; '))
  }
  ok(!bad.length, bad.length ? bad.slice(0, 5).join(' | ') : `${faelle.length} Bauformen auch unten in Ordnung`)
  const ic = faelle.find(x => x.name === 'gullwing')!, uv = (g: THREE.Group) => netze(g).find(n => n.druck)!.m.geometry
  const o = uv(buildPart(ic.f, ic.pk, { thickness: T })), u = uv(buildPart({ ...ic.f, side: 'bottom' }, ic.pk, { thickness: T }))
  /** Umlaufsinn der Schrift, von oben gesehen: +1 richtig herum, −1 Spiegelschrift */
  const sinn = (g: THREE.BufferGeometry) => { const p = g.attributes.position, t = g.attributes.uv, d = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number, k: 'x' | 'y' | 'z') => (k === 'x' ? a.getX(i) - a.getX(0) : k === 'y' ? a.getY(i) - a.getY(0) : a.getZ(i) - a.getZ(0)); return Math.sign(d(p, 1, 'x') * -d(p, 2, 'z') + d(p, 1, 'z') * d(p, 2, 'x')) * Math.sign(d(t, 1, 'x') * d(t, 2, 'y') - d(t, 1, 'y') * d(t, 2, 'x')) }
  ok(sinn(o) === 1 && sinn(u) === -1, 'Aufdruck unten gespiegelt gezeichnet, nach dem Umklappen lesbar')
}

console.log('Gleiche Bauteile teilen sich die Geometrie')
{
  releaseParts()
  const c = faelle.find(x => x.name === 'chipR')!, ctx = { thickness: T }, geo = (g: THREE.Group) => netze(g).map(n => n.m.geometry)
  const a = buildPart({ ...c.f, ref: 'R1' }, c.pk, ctx), b = buildPart({ ...c.f, ref: 'R2', at: { x: 30, y: 5 }, rot: 0 }, c.pk, ctx)
  ok(a !== b && geo(a).length > 1 && geo(a).every((g, i) => g === geo(b)[i]), 'zwei gleiche Widerstände: eigene Gruppe, dieselben Geometrien')
  const mat = (g: THREE.Group) => netze(g).find(n => n.druck)?.m.material
  ok(geo(buildPart({ ...c.f, value: '10k' }, c.pk, ctx)).every((g, i) => g !== geo(a)[i]) && mat(buildPart({ ...c.f, value: '10k' }, c.pk, ctx)) !== mat(a), 'anderer Wert: anderer Aufdruck')
  const led = faelle.find(x => x.name === 'chipLED')!, farbe = (v: string) => { const q = netze(buildPart({ ...led.f, value: v }, led.pk, ctx)).map(n => n.m.geometry.attributes.color?.array).filter(Boolean); return q.map(x => Array.from(x!).map(z => z.toFixed(2)).join()).join('/') }
  ok(farbe('rot') !== farbe('blau'), 'andere LED-Farbe: anderes Bauteil')
  let frei = 0; for (const g of geo(a)) g.addEventListener('dispose', () => { frei++ })
  releaseParts(); ok(frei === geo(a).length, 'releaseParts gibt alle Geometrien frei')
  ok(geo(buildPart(c.f, c.pk, ctx))[0] !== geo(a)[0], 'danach wird neu gebaut')
  const t0 = performance.now(); for (let i = 0; i < 5000; i++) buildPart(c.f, c.pk, ctx)
  ok(performance.now() - t0 < 2500, `5000 gleiche Bauteile in ${(performance.now() - t0).toFixed(0)} ms`)
}

console.log('Aufdruck')
{
  ok(drucke.length > 40 && drucke.every(d => !/[\r\n]|\\n/.test(d.text)), `${drucke.length} Zeilen gezeichnet, nie ein Zeilenumbruch als Text`)
  ok(drucke.every(d => d.y - d.px * 0.4 >= -1 && d.y + d.px * 0.4 <= d.H + 1 && d.text.length * 0.56 * d.px <= d.W * 1.02), 'jede Zeile passt in ihr Feld')
  const doppelt = faelle.filter(({ f, pk }) => { releaseParts(); drucke.length = 0; buildPart(f, pk, { thickness: T }); const t = drucke.map(d => d.text).filter(x => x.length > 2); return new Set(t).size < t.length })
  ok(!doppelt.length, 'kein Text doppelt auf einem Teil' + (doppelt.length ? ': ' + doppelt.map(d => d.name).join(', ') : ''))
  const e = faelle.find(x => x.name === 'elecSMD')!; releaseParts(); drucke.length = 0; buildPart(e.f, e.pk, { thickness: T })
  ok(drucke.map(d => d.text).join('|') === '47|25V', 'SMD-Elko: 47 und 25V in zwei Zeilen')
  ok(ohmCode('4k7') === '472' && ohmCode('10k') === '103' && ohmCode('0R1') === 'R100' && ohmCode('10m') === 'R010', 'Widerstandscode 4k7 = 472, 10k = 103, 0,1 Ω = R100, 10 mΩ = R010')
  ok(henryCode('10uH') === '100' && henryCode('4u7') === '4R7' && henryCode('470nH') === 'R47', 'Spulencode 10 µH = 100, 4,7 µH = 4R7, 470 nH = R47')
  ok(ohmRings('4k7').length >= 3 && !ohmRings('NTC').length && !ohmCode('XYZ'), 'unlesbarer Wert: weder Code noch Farbringe')
  ok(capText('100n X2').length > 0, 'Kondensator bekommt seine Angaben')
}

console.log('Angaben von der Platine')
{
  const rahmen = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }], brett = { thickness: T, outline: [rahmen], footprints: [], source: 'kicad' } as unknown as Board
  const ctx = partContext(brett), kl = faelle.find(x => x.name === 'terminal:screw')!
  const kante = (x: number, y: number, rot = 0) => ctx({ ...kl.f, at: { x, y }, rot }, kl.pk).edge
  ok(kante(95, 30) === 0 && kante(50, 5) === 90 && kante(5, 30) === 180 && kante(50, 55) === 270, 'Klemme ohne bekannte Seite schaut zur nächsten Platinenkante')
  ok(kante(95, 30, 90) === 270, 'auch gedreht (Winkel im Bauteilsystem)')
  // Randbuchse nur aus Pads: Gewinde muss über die Kante zeigen, nicht in die Platine
  const sma = fp([[0, 0, 4.2, 1.8], [0, -3.5, 4.2, 2.7], [0, 3.5, 4.2, 2.7]], { lib: 'X:GSG-SMA-73251', ref: 'P1', value: 'ANTENNA' }), pk: PkgInfo = { kind: 'connector', style: 'sma', cx: 0, cy: 0, l: 5.4, w: 10.8, h: 7.5, theta: 60, label: 'Koaxbuchse' }
  const mitte = (x: number) => { const f = { ...sma, at: { x, y: 30 } }; let n = 0, s = 0; for (const { m } of netze(buildPart(f, pk, ctx(f, pk)))) punkte(m, a => { if (Math.abs(a) > 1.2) { s += Math.sign(a); n++ } }); return s / n }
  ok(ctx({ ...sma, at: { x: 97, y: 30 } }, pk).edge === 0 && ctx({ ...sma, at: { x: 3, y: 30 } }, pk).edge === 180 && mitte(97) > 0 && mitte(3) < 0, 'Koaxbuchse am Rand zeigt nach außen, links wie rechts')
  const mo = faelle.find(x => x.name === 'module')!, c2 = partContext(brett), f1 = { ...mo.f, at: { x: 40, y: 30 } }
  ok(!c2(f1, mo.pk).twin && c2({ ...f1, ref: 'U2' }, mo.pk).twin === true && !c2({ ...f1, ref: 'U3', at: { x: 70, y: 30 } }, mo.pk).twin, 'Modul aus zwei Footprints: nur ein Körper')
  const t = faelle.find(x => x.name === 'to220:to220')!, xt = faelle.find(x => x.pk.kind === 'xt')!
  ok(!!buildPart(t.f, t.pk, { thickness: T }).userData.sinkAnchor && !buildPart(kl.f, kl.pk, { thickness: T }).userData.sinkAnchor, 'Anlagefläche für den Kühlkörper nur am TO-220')
  const g = buildPart(xt.f, xt.pk, { thickness: T }).getObjectByName('plug'); ok(!!g && !g.visible, 'Gegenstecker vorhanden, aber ausgeblendet')
}

console.log('Ausweichen und Körper aus der Datei')
{
  warnungen.length = 0
  const krumm = { kind: 'gullwing', cx: 0, cy: 0, l: NaN, w: 4, h: 1, theta: 1, label: '' } as PkgInfo
  ok(!netze(buildPart(fp([]), krumm, { thickness: T })).length, 'unbrauchbare Maße: kein Netz statt NaN')
  const ohne = faelle.filter(({ f, pk }) => { const g = buildPart({ ...f, pads: [] }, pk, { thickness: T }); let nan = false; for (const { m } of netze(g)) punkte(m, (x, y, z) => { if (!Number.isFinite(x + y + z)) nan = true }); return nan || !netze(g).length })
  ok(!ohne.length, 'jede Bauform auch ganz ohne Pads' + (ohne.length ? ': ' + ohne.map(o => o.name).join(', ') : ''))
  const quader = { z0: 0, z1: 4, pts: [{ x: -5, y: -3 }, { x: 5, y: -3 }, { x: 5, y: 3 }, { x: -5, y: 3 }], color: '#3060c0' }
  const f = fp([[0, 0, 1, 1]], { solids: [quader] as Footprint['solids'], lib: 'X:Q7', ref: 'Z1' }), p = classify(f), b = new THREE.Box3()
  for (const { m } of netze(buildPart(f, p, { thickness: T }))) punkte(m, (x, y, z) => { b.expandByPoint(new THREE.Vector3(x, y, z)) })
  ok(Math.abs(b.max.x - b.min.x - 10) < 0.05 && Math.abs(b.max.y - 4) < 0.05, 'unbekanntes Teil zeigt den Körper aus der Datei')
}

console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
