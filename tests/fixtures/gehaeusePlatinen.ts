// Platinen für die Gehäuseprüfungen: echte Footprints der Grundbibliothek, frei angeordnet (rechteckig, rund, L-förmig,
// Stecker am Rand, überstehend und zurückgesetzt, bestückt oben und unten, mit und ohne Befestigungslöcher).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { importBoard } from '../../src/core/importBoard'
import type { Board } from '../../src/core/model'

const ROOT = join(import.meta.dirname, '../../resources/grundbibliothek/kicad-footprints-master'), files = new Map<string, { lib: string; path: string }>()
for (const d of readdirSync(ROOT)) if (d.endsWith('.pretty')) for (const f of readdirSync(join(ROOT, d))) files.set(f.replace('.kicad_mod', ''), { lib: d.replace('.pretty', ''), path: join(ROOT, d, f) })
export type P = [number, number]
export interface Part { fp: string; ref: string; at: P; rot?: number; val?: string; bottom?: boolean; nets?: Record<string, string> }
function footprint(p: Part, nets: string[]): string {
  const at = files.get(p.fp); if (!at) throw new Error('Footprint fehlt: ' + p.fp)
  let t = readFileSync(at.path, 'utf8').trim()
  t = t.slice(t.indexOf('\n') + 1).replace(/\)\s*$/, '').replace(/^\t\((version|generator|generator_version|layer) [^)]*\)\s*$/gm, '')
  if (p.bottom) t = t.replace(/\((at|start|end|center|mid|xy) (-?[\d.e-]+) (-?[\d.e-]+)( -?[\d.]+)?\)/g, (_, k, x, y, r) => `(${k} ${x} ${-+y}${r ? ' ' + -+r : ''})`).replace(/"F\./g, '"@.').replace(/"B\./g, '"F.').replace(/"@\./g, '"B.')
  t = t.replace(/\(pad "([^"]*)" (\w+) (\w+)\s*\(at (-?[\d.e-]+) (-?[\d.e-]+)( -?[\d.]+)?\)/g, (_, n, type, shape, x, y, r) => {
    const net = p.nets?.[n]; let k = 0; if (net && !type.startsWith('np')) { k = nets.indexOf(net); if (k < 0) k = nets.push(net) - 1 }
    return `(pad "${n}" ${type} ${shape} (at ${x} ${y} ${+(r ?? 0) + (p.rot ?? 0)})${k ? ` (net ${k} "${net}")` : ''}`
  }).replace(/\(property "Reference" "[^"]*"/, `(property "Reference" "${p.ref}"`).replace(/\(property "Value" "[^"]*"/, `(property "Value" "${p.val ?? p.fp}"`)
  return `(footprint "${at.lib}:${p.fp}" (layer "${p.bottom ? 'B.Cu' : 'F.Cu'}") (at ${p.at[0]} ${p.at[1]} ${p.rot ?? 0})\n${t})`
}
export function platine(name: string, loop: P[], parts: Part[], T = 1.6): Board {
  const nets = [''], fps = parts.map(p => footprint(p, nets))
  const b = importBoard(name + '.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness ${T})) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (36 "B.SilkS" user) (37 "F.SilkS" user) (44 "Edge.Cuts" user) (46 "B.CrtYd" user) (47 "F.CrtYd" user) (48 "B.Fab" user) (49 "F.Fab" user))
${nets.map((n, i) => `(net ${i} "${n}")`).join('\n')}
${fps.join('\n')}
${loop.map((a, i) => { const q = loop[(i + 1) % loop.length]; return `(gr_line (start ${a[0]} ${a[1]}) (end ${q[0]} ${q[1]}) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))` }).join('\n')})`)) as Board
  b.name = name; return b
}
export const rect = (w: number, h: number): P[] => [[0, 0], [w, 0], [w, h], [0, h]]
export const kreis = (r: number, n = 96): P[] => Array.from({ length: n }, (_, i) => [+(r + r * Math.cos(2 * Math.PI * i / n)).toFixed(4), +(r + r * Math.sin(2 * Math.PI * i / n)).toFixed(4)])
export const loch = (ref: string, x: number, y: number): Part => ({ fp: 'MountingHole_3.2mm_M3', ref, at: [x, y] })
export const vier = (w: number, h: number, e = 4) => [loch('H1', e, e), loch('H2', w - e, e), loch('H3', w - e, h - e), loch('H4', e, h - e)]
export const USB = 'USB_C_Receptacle_HRO_TYPE-C-31-M-12', TASTER = 'SW_SPST_TL3342'
export const klemme = (n: number) => `TerminalBlock_Phoenix_MKDS-1,5-${n}-5.08_1x0${n}_P5.08mm_Horizontal`
const led = (ref: string, x: number, y: number): Part => ({ fp: 'LED_0603_1608Metric', ref, at: [x, y] }), netz = (...n: string[]) => Object.fromEntries(n.map((x, i) => [i + 1, x]))
/** L-Form mit schmalem Schenkel */
export const ELL: P[] = [[0, 0], [80, 0], [80, 25], [35, 25], [35, 60], [0, 60]], ELL_SCHMAL: P[] = [[0, 0], [80, 0], [80, 18], [35, 18], [35, 60], [0, 60]]
export const platinen: Record<string, () => Board> = {
  klein: () => platine('klein', rect(22, 18), [{ fp: USB, ref: 'J1', at: [11, 14.35] }, led('D1', 4, 5), { fp: 'SOT-23-5', ref: 'U1', at: [11, 6] }]),
  usbled: () => platine('usbled', rect(50, 35), [...vier(50, 35), { fp: USB, ref: 'J1', at: [25, 31.35] }, led('D1', 15, 8), { fp: TASTER, ref: 'SW1', at: [42, 16] }, { fp: 'ESP32-C3-WROOM-02', ref: 'U1', at: [25, 14] }]),
  relais: () => platine('relais', rect(90, 60), [...vier(90, 60), { fp: 'Relay_SPDT_SANYOU_SRD_Series_Form_C', ref: 'K1', at: [45, 20], nets: netz('L_SW', '+5V', 'NO', 'NC', 'GND') }, { fp: klemme(3), ref: 'J1', at: [82, 25], rot: 90, val: 'Last', nets: netz('L', 'N', 'PE') }, { fp: klemme(2), ref: 'J2', at: [8, 25], rot: 270, val: 'Versorgung', nets: netz('+5V', 'GND') }, { fp: TASTER, ref: 'SW1', at: [30, 45] }, led('D1', 45, 45)]),
  gross: () => platine('gross', rect(200, 150), [...vier(200, 150, 5), ...[0, 1, 2, 3].map((i): Part => ({ fp: klemme(8), ref: 'J' + (i + 1), at: [15 + 46 * i, 143] })), { fp: 'BarrelJack_CUI_PJ-102AH_Horizontal', ref: 'J9', at: [14, 60] }, { fp: 'CP_Elec_10x10.5', ref: 'C1', at: [100, 60] }, { fp: 'TO-252-2', ref: 'Q1', at: [80, 60] }]),
  rund: () => platine('rund', kreis(30), [loch('H1', 30, 8), loch('H2', 12, 41), loch('H3', 48, 41), { fp: klemme(2), ref: 'J1', at: [27.5, 53] }, led('D1', 30, 30), { fp: TASTER, ref: 'SW1', at: [22, 24] }]),
  lform: () => platine('lform', ELL, [loch('H1', 4, 4), loch('H2', 76, 4), loch('H3', 76, 21), loch('H4', 4, 56), { fp: klemme(2), ref: 'J1', at: [30, 38], rot: 90 }, { fp: USB, ref: 'J2', at: [17, 56.35] }]),
  klemmen: () => platine('klemmen', rect(100, 70), [...vier(100, 70), ...[0, 1].flatMap((i): Part[] => [{ fp: klemme(6), ref: 'J' + (2 * i + 1), at: [15 + 38 * i, 63], nets: netz('A1', 'A2', 'A3', 'GND', '+12V', 'OUT') }, { fp: klemme(6), ref: 'J' + (2 * i + 2), at: [47 + 38 * i, 7], rot: 180 }])]),
  oled: () => platine('oled', rect(60, 40), [...vier(60, 40), { fp: 'PinHeader_1x04_P2.54mm_Vertical', ref: 'J1', at: [26, 3], rot: 90, val: 'OLED', nets: netz('GND', '+3V3', 'SCL', 'SDA') }, { fp: USB, ref: 'J2', at: [56.35, 20], rot: 90 }, { fp: 'RotaryEncoder_Alps_EC11E-Switch_Vertical_H20mm', ref: 'SW1', at: [20, 20] }]),
  antenne: () => platine('antenne', rect(55, 40), [{ fp: 'ESP32-S3-WROOM-1', ref: 'U1', at: [27, 6] }, { fp: USB, ref: 'J1', at: [27, 36.35] }, { fp: 'JST_PH_S2B-PH-K_1x02_P2.00mm_Horizontal', ref: 'J2', at: [6, 20], rot: 270 }]),
  unten: () => platine('unten', rect(60, 45), [...vier(60, 45), { fp: 'CP_Elec_8x10.5', ref: 'C1', at: [30, 15], bottom: true }, { fp: USB, ref: 'J1', at: [30, 41.35] }, { fp: klemme(2), ref: 'J2', at: [8, 20], rot: 270 }, { fp: 'SOIC-8_3.9x4.9mm_P1.27mm', ref: 'U1', at: [45, 25], bottom: true }])
}
/** Platine 60 × 40 mm mit vier Löchern und den genannten Teilen */
export const brett = (parts: Part[] = [], w = 60, h = 40) => platine('brett', rect(w, h), [...vier(w, h), ...parts])
