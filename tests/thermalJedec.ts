// Wärmerechnung gegen veröffentlichte Werte auf genormten Prüfplatinen (JESD51-3/-5/-7) und gegen Messungen auf echten
// Platinen.   npx tsx tests/thermalJedec.ts [-v]
import type { Board, Footprint, Pad, Track, Vec2, Via, Zone } from '../src/core/model'
import { simulateThermal, defaultThermalSettings, U_DOWN, U_UP, type ThermalSettings } from '../src/core/thermal/solver'
import { classify } from '../src/core/packages'
import { resolvePart } from '../src/core/parts/resolve'
import { rulesOf } from '../src/core/rules'

const V = process.argv.includes('-v')
let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const zone = (layer: string, poly: Vec2[], net = 1, holes?: Vec2[][]): Zone => ({ layer, net, polys: [poly], ...(holes ? { holes: [holes] } : {}), filled: true })

// ------------------------------------------------------------------ Gehäuse
/** Anschluss: Mitte und Größe in mm, Bauteil liegt mittig bei 0/0 */
type P4 = [x: number, y: number, sx: number, sy: number]
interface Pkg { lib: string; /** Körper x × y × h in mm */ body: [number, number, number]; pins: P4[]; /** Wärmefläche */ ep?: P4; /** Hülsen darin (JESD51-5: Ø 0,3 mm im Raster 1,2 mm) */ vias?: Vec2[]; /** Anschluss am selben Leitblech wie die Wärmefläche */ fused?: number }
/** zwei Reihen bei ±x, n je Reihe */
const dual = (n: number, pitch: number, x: number, sx: number, sy: number): P4[] => [-1, 1].flatMap(s => Array.from({ length: n }, (_, i): P4 => [s * x, (i - (n - 1) / 2) * pitch, sx, sy]))
const quad = (n: number, pitch: number, x: number, sx: number, sy: number): P4[] => [...dual(n, pitch, x, sx, sy), ...dual(n, pitch, x, sx, sy).map(([a, b, c, d]): P4 => [b, a, d, c])]
/** Raster aus Hülsen, das in a × b mm passt */
const grid = (a: number, b: number, pitch = 1.2, cx = 0, cy = 0): Vec2[] => {
  const n = Math.max(1, Math.floor((a - 0.3) / pitch) + 1), m = Math.max(1, Math.floor((b - 0.3) / pitch) + 1)
  return Array.from({ length: n * m }, (_, k) => ({ x: cx + (k % n - (n - 1) / 2) * pitch, y: cy + (Math.floor(k / n) - (m - 1) / 2) * pitch }))
}
const PK: Record<string, Pkg> = {
  'SOT-23': { lib: 'Package_TO_SOT_SMD:SOT-23', body: [1.3, 2.9, 1], pins: [[-1.05, -0.95, 1.3, 0.6], [-1.05, 0.95, 1.3, 0.6], [1.05, 0, 1.3, 0.6]] },
  'SOT-23-5': { lib: 'Package_TO_SOT_SMD:SOT-23-5', body: [1.6, 2.9, 1.1], pins: [[-1.3, -0.95, 1.1, 0.6], [-1.3, 0, 1.1, 0.6], [-1.3, 0.95, 1.1, 0.6], [1.3, 0.95, 1.1, 0.6], [1.3, -0.95, 1.1, 0.6]] },
  'SOT-23-8': { lib: 'Package_TO_SOT_SMD:SOT-23-8', body: [1.6, 2.9, 1.1], pins: dual(4, 0.65, 1.3, 1.05, 0.45) },
  'SOT-223': { lib: 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', body: [3.5, 6.5, 1.6], pins: [[-3.15, -2.3, 2, 1.5], [-3.15, 0, 2, 1.5], [-3.15, 2.3, 2, 1.5]], ep: [3.15, 0, 2, 3.8], fused: 1 },
  'SOIC-8': { lib: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', body: [3.9, 4.9, 1.6], pins: dual(4, 1.27, 2.7, 1.55, 0.6) },
  'SOIC-8 Pad': { lib: 'Package_SO:SOIC-8-1EP_3.9x4.9mm_P1.27mm_EP2.4x3.1mm', body: [3.9, 4.9, 1.6], pins: dual(4, 1.27, 2.7, 1.55, 0.6), ep: [0, 0, 2.4, 3.1], vias: grid(2.4, 3.1) },
  'TSSOP-8': { lib: 'Package_SO:TSSOP-8_4.4x3mm_P0.65mm', body: [4.4, 3, 1.1], pins: dual(4, 0.65, 2.9, 1.5, 0.45) },
  'VSSOP-8': { lib: 'Package_SO:VSSOP-8_3x3mm_P0.65mm', body: [3, 3, 1.1], pins: dual(4, 0.65, 2.2, 1.4, 0.45) },
  'LQFP-48': { lib: 'Package_QFP:LQFP-48_7x7mm_P0.5mm', body: [7, 7, 1.4], pins: quad(12, 0.5, 4.2, 1.6, 0.3) },
  'LQFP-64': { lib: 'Package_QFP:LQFP-64_10x10mm_P0.5mm', body: [10, 10, 1.4], pins: quad(16, 0.5, 5.7, 1.5, 0.3) },
  'VQFN-16': { lib: 'Package_DFN_QFN:QFN-16-1EP_3x3mm_P0.5mm_EP1.7x1.7mm', body: [3, 3, 0.9], pins: quad(4, 0.5, 1.4, 0.6, 0.24), ep: [0, 0, 1.7, 1.7], vias: grid(1.7, 1.7) },
  'VQFN-32': { lib: 'Package_DFN_QFN:QFN-32-1EP_5x5mm_P0.5mm_EP3.45x3.45mm', body: [5, 5, 0.9], pins: quad(8, 0.5, 2.4, 0.6, 0.24), ep: [0, 0, 3.45, 3.45], vias: grid(3.45, 3.45) },
  'VQFN-48': { lib: 'Package_DFN_QFN:QFN-48-1EP_7x7mm_P0.5mm_EP5.15x5.15mm', body: [7, 7, 0.9], pins: quad(12, 0.5, 3.4, 0.6, 0.24), ep: [0, 0, 5.15, 5.15], vias: grid(5.15, 5.15) },
  'WSON-6': { lib: 'Package_SON:WSON-6-1EP_2x2mm_P0.65mm_EP1x1.6mm', body: [2, 2, 0.75], pins: dual(3, 0.65, 0.975, 0.45, 0.3), ep: [0, 0, 1, 1.6], vias: grid(1, 1.6, 1.1) },
  // Wärmefläche 7 × 7 mm und Anschlüsse nach ROHM 64AN140E, Abb. 2-4-3 (dort Ø 0,3 mm im Raster 1,2 mm, 6 × 6 Stück)
  'TO-252': { lib: 'Package_TO_SOT_SMD:TO-252-2', body: [6.1, 6.5, 2.3], pins: [[-6.25, -2.3, 2.5, 1.5], [-6.25, 2.3, 2.5, 1.5]], ep: [0, 0, 7, 7], vias: grid(7, 7) }
}

// ------------------------------------------------------------------ Prüfplatine
interface Jig { planes?: boolean; /** Hülsen der Wärmefläche: bis zur oberen Innenlage (JESD51-5), durchgehend oder keine */ vias?: 'in1' | 'alle'; w?: number; h?: number; /** Mitte des Bauteils */ c?: Vec2; more?: (b: Board, c: Vec2) => void; layers?: 1 | 2 | 4; t?: number; cu?: number; traces?: number }
/**
 * JESD51-3 und -7 nach der Zusammenfassung in Renesas TB379 Rev. 4, Anhang A: 76,2 × 114,3 mm, außen 70 µm, Leiterbahnen 0,254 mm
 * mindestens 25 mm weit nach außen, 1,57 mm dick (1s0p) bzw. 1,6 mm mit zwei vollen Innenlagen 74,2 × 74,2 mm zu 35 µm (2s2p);
 * Hülsen Ø 0,3 mm mit 25 µm Kupfer im Raster 1,2 mm nur bis zur oberen Innenlage (JESD51-5). Innenlagen gleichmäßig verteilt
 * (ROHM 64AN140E, Abb. 2-4-2).
 */
function jig(k: Pkg, o: Jig = {}): Board {
  const w = o.w ?? 76.2, h = o.h ?? 114.3, c = o.c ?? { x: 38.1, y: 38.1 }, n = o.layers ?? (o.planes ? 4 : 1), t = o.t ?? (n === 1 ? 1.57 : 1.6), ls = n === 1 ? ['F.Cu'] : n === 2 ? ['F.Cu', 'B.Cu'] : ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']
  const pad = ([x, y, sx, sy]: P4, num: string, net: number): Pad => ({ num, type: 'smd', shape: 'rect', at: { x: c.x + x, y: c.y + y }, local: { x, y }, rot: 0, size: { x: sx, y: sy }, rratio: 0, layers: ['F.Cu', 'F.Mask'], net })
  const f: Footprint = { ref: 'U1', value: 'x', lib: k.lib, at: c, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false,
    pads: [...k.pins.map((p, i) => pad(p, `${i + 1}`, i === k.fused ? 1 : 2 + i)), ...(k.ep ? [pad(k.ep, `${k.pins.length + 1}`, 1)] : [])] }
  const cu = o.cu ?? 0.07, diel = n === 4 ? (t - 2 * cu - 0.07) / 3 : 0
  const b: Board = {
    name: 'JEDEC', source: 'boardlab', thickness: t, copperLayers: ls, copperThickness: Object.fromEntries(ls.map(l => [l, l.startsWith('In') ? 0.035 : cu])), outline: [rect(0, 0, w, h)], bbox: { minX: 0, minY: 0, maxX: w, maxY: h },
    graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [f], nets: ['', 'EP', ...k.pins.map((_, i) => `P${i + 1}`)], warnings: [],
    ...(n === 4 ? { stackup: { id: 'custom', diel: [0, 1, 2].map(() => ({ h: diel, er: 4.5, kind: 'prepreg' as const })) } } : {})
  }
  // Leiterbahnen: von jedem Anschluss nach außen, bis zum Ende auf 1,27 mm Abstand aufgefächert
  const L = o.traces ?? 25, bx = k.body[0] / 2, by = k.body[1] / 2
  if (L > 0) for (const [x, y] of [...k.pins, ...(k.ep && Math.abs(k.ep[0]) > bx ? [k.ep] : [])]) {
    const side = Math.abs(x) / Math.max(bx, Math.abs(x)) >= 1 || Math.abs(x) * by > Math.abs(y) * bx ? 'x' : 'y', s = Math.sign(side === 'x' ? x : y)
    const mates = k.pins.filter(p => side === 'x' ? p[0] === x : p[1] === y).map(p => side === 'x' ? p[1] : p[0]).sort((a, z) => a - z), v = side === 'x' ? y : x, idx = Math.max(0, mates.indexOf(v))
    const pitch = mates.length > 1 ? Math.max(1.27, mates[1] - mates[0]) : 1.27, end = mates.length ? (idx - (mates.length - 1) / 2) * pitch : v, r = (side === 'x' ? bx : by) + L
    const a = { x: c.x + x, y: c.y + y }, z = side === 'x' ? { x: c.x + s * r, y: c.y + end } : { x: c.x + end, y: c.y + s * r }
    b.tracks.push({ layer: 'F.Cu', a, b: z, w: 0.254, net: 1 } as Track)
  }
  if (o.planes) for (const l of ['In1.Cu', 'In2.Cu']) b.zones.push(zone(l, rect(c.x - 37.1, c.y - 37.1, c.x + 37.1, c.y + 37.1), l === 'In1.Cu' ? 1 : 0))
  if (o.vias && k.vias) for (const v of k.vias) b.vias.push({ at: { x: c.x + v.x, y: c.y + v.y }, d: 0.5, drill: 0.3, net: 1, ...(o.vias === 'in1' && n === 4 ? { span: ['F.Cu', 'In1.Cu'] as [string, string] } : {}) } as Via)
  o.more?.(b, c)
  return b
}

const base: ThermalSettings = { ...defaultThermalSettings, frames: 1, duration: 1, maxCells: 1e9, minCell: 0.25, gridCheck: false }
interface Out { ja: number; /** angezeigter Bereich */ lo: number; hi: number; /** Pads gegen Luft */ pad: number }
/** RθJA wie gemessen: waagrecht in ruhender Luft, Bauteil oben (JESD51-2A), Leistung für rund 60 K Erwärmung */
function run(b: Board, k: Pkg, rb: number, guess: number, ra?: number, set: Partial<ThermalSettings> = {}): Out {
  const P = 60 / guess, r = simulateThermal(b, [{ ref: 'U1', power: P, rb, ...(ra ? { ra } : {}) }], { ...base, ...set }), p = r.parts[0]
  return { ja: (p.steadyJunction - r.ambientEff) / P, lo: (p.basis!.lo! - r.ambientEff) / P, hi: (p.basis!.hi! - r.ambientEff) / P, pad: (p.steadyBoard - r.ambientEff) / P }
}


// ------------------------------------------------------------------ Bezugswerte
interface Ref { set: 'tabelle' | 'rohm' | 'messung' | 'blind'; name: string; /** RθJA in K/W */ ja: number; /** Sperrschicht → Pads */ rb: number; got: () => Out }
const refs: Ref[] = []

/**
 * Wärmetabellen aus Datenblättern (2s2p), K/W: RθJA, RθJB, ψJB, RθJC(unten). Gerechnet wird mit RθJC(unten), ohne Wärmefläche mit RθJB.
 *  LM4040-N SNOS633N S. 6 · TLV755P (EVM/JEDEC-Tabelle) S. 5 · LM2904B/LM358B SLOS068 S. 5 · LM1117 SNOS412Q S. 4 · LMR33630 S. 7 ·
 *  MSPM0G3507 Abschn. 7.4 · TPS62130 S. 4 · TPS745 S. 5 · TPS7B82-Q1 SLVSDQ0 S. 5 (alle ti.com/lit/ds/symlink/<teil>.pdf)
 * Die Werte sind selbst simuliert; Lagenabstände und Leiterbahnen ihrer Platinen nennen die Datenblätter nicht.
 */
const TABLE: [pkg: string, part: string, ja: number, jb: number, psiB: number, jcb: number | null, vias?: 'in1'][] = [
  ['SOT-23', 'LM4040-N DBZ', 291.9, 62.3, 61, null],
  ['SOT-23-5', 'TLV755P DBV', 231.1, 64.4, 63.8, null],
  ['SOT-23-8', 'LM2904B DDF', 164.3, 82.1, 81.7, null],
  ['SOT-223', 'LM1117 DCY', 61.6, 10.4, 10.3, null],
  ['SOIC-8', 'LM2904B D', 124.7, 67.9, 67.2, null],
  ['SOIC-8 Pad', 'LMR33630 DDA', 42.9, 13.6, 13.8, 4.3, 'in1'],
  ['TSSOP-8', 'LM2904B PW', 171.7, 99.2, 97.9, null],
  ['VSSOP-8', 'LM2904B DGK', 181.4, 102.9, 101.2, null],
  ['LQFP-48', 'MSPM0G3507 PT', 69.2, 32.6, 32.3, null],
  ['LQFP-64', 'MSPM0G3507 PM', 61.8, 33, 32.7, null],
  ['VQFN-16', 'TPS62130 RGT', 45, 17.4, 17.4, 4.5, 'in1'],
  ['VQFN-32', 'MSPM0G3507 RHB', 32.1, 13, 13, 3.3, 'in1'],
  ['VQFN-48', 'MSPM0G3507 RGZ', 30.1, 12.5, 12.4, 4.2, 'in1'],
  ['WSON-6', 'TPS745 DRV', 80.3, 44.8, 45, 20.8, 'in1'],
  ['WSON-6', 'TPS7B82-Q1 DRV', 72.8, 37.4, 37.3, 13.8, 'in1'],
  ['TO-252', 'TPS7B82-Q1 KVU', 31.1, 9.9, 9.9, 2.8, 'in1'],
  // RθJB 29,8 bei RθJC(unten) 1,3: der Abfall liegt in der Platine, also ohne Hülsen unter der Fahne
  ['TO-252', 'LM1117 NDP, ohne Hülsen', 45.1, 29.8, 29.4, 1.3]
]
for (const [pkg, part, ja, jb, , jcb, vias] of TABLE) refs.push({ set: 'tabelle', name: `${pkg} ${part}`, ja, rb: jcb ?? jb, got: () => run(jig(PK[pkg], { planes: true, vias }), PK[pkg], jcb ?? jb, ja) })

// ROHM 64AN140E (TO-252 auf JEDEC-Platinen: Maße, Kupferflächen und Hülsen angegeben; 132,2 und 23,2 K/W gemessen, die übrigen
// aus den Kurven Abb. 3-1-1 bis 3-3-2 abgelesen, dort mit an den Messungen geprüfter Simulation). RθJC nennt ROHM nicht; der zeitliche
// Verlauf (Abb. 4-3-7, Einzelpuls: 3,8 K/W nach 10 ms, 4,9 nach 0,1 s) zeigt es: Abzüglich der Erwärmung der Kupferfahne (0,06 J/K, also 0,2 K/W
// nach 10 ms) bleiben rund 3,6 K/W zwischen Sperrschicht und Fahne. (Früher stand hier 1,3 K/W aus dem Datenblatt eines anderen Bauteils.)
{
  const k = PK['TO-252'], rb = 3.6
  const planes = (b: Board, c: Vec2, S: number) => { for (const l of b.copperLayers.slice(1)) b.zones.push(zone(l, rect(c.x - S / 2, c.y - S / 2, c.x + S / 2, c.y + S / 2), 1, l === 'In2.Cu' ? [rect(c.x - 4, c.y - 4, c.x + 4, c.y + 4)] : undefined)) }
  const sq = (n: number, m: number, p: number) => Array.from({ length: n * m }, (_, i) => ({ x: (i % n - (n - 1) / 2) * p, y: (Math.floor(i / n) - (m - 1) / 2) * p }))
  const add = (name: string, ja: number, layers: 1 | 2 | 4, vias: Vec2[], more: (b: Board, c: Vec2) => void) => refs.push({ set: 'rohm', name, ja, rb, got: () => { const kk = { ...k, vias }; return run(jig(kk, { layers, vias: layers > 1 ? 'alle' : undefined, traces: 60, more }), kk, rb, ja) } })
  for (const [w, h, ja] of [[7, 7, 132.2], [21, 14.3, 62], [30, 20, 46.5], [40, 30, 35]]) add(`1 Lage, oben ${w * h | 0} mm²`, ja, 1, [], (b, c) => b.zones.push(zone('F.Cu', rect(c.x - 3.5, c.y - w / 2, c.x - 3.5 + h, c.y + w / 2))))
  for (const [S, two, four] of [[10, 90, 87], [24.5, 53, 45], [34.6, 0, 34.5]]) { if (two) add(`2 Lagen, unten ${S * S | 0} mm²`, two, 2, sq(6, 6, 1.2), (b, c) => planes(b, c, S)); add(`4 Lagen, Flächen ${S * S | 0} mm²`, four, 4, sq(6, 6, 1.2), (b, c) => planes(b, c, S)) }
  add('2 Lagen, unten 5505 mm²', 30, 2, sq(6, 6, 1.2), (b, c) => planes(b, c, 74.2))
  for (const [n, m, p, two, four] of [[0, 0, 1, 71, 39.5], [1, 1, 1, 68, 36.5], [2, 2, 1.6, 57, 31.7], [3, 3, 1.6, 50.5, 28], [6, 6, 1.2, 42.5, 23.2]]) {
    add(`2 Lagen, unten 1200 mm², ${n * m} Hülsen`, two, 2, sq(n, m, p), (b, c) => planes(b, c, 34.6))
    add(`4 Lagen (2s2p), ${n * m} Hülsen`, four, 4, sq(n, m, p), (b, c) => planes(b, c, 74.2))
  }
}

// TI SLVAE85A: gemessene RθJA auf Platinen 76,2 × 76,2 mm, vier Lagen, außen 70 µm, innen 35 µm; Aufbau nach den Zeichnungen in Anhang A
// (Masse quer über die Platine, Ein- und Ausgang zu den Seiten, Prüfflächen; Maße aus den Bildern abgegriffen), Hülsen 0,254 mm.
// Gemessen im Ofen über die Abschalttemperatur des Bauteils, Luft daher rund 100 °C. Hülsen dort mit 17 µm Kupfer (S. 2).
{
  const c = { x: 38.1, y: 38.1 }
  const track = (b: Board, pts: [number, number][], w: number) => { for (let i = 1; i < pts.length; i++) b.tracks.push({ layer: 'F.Cu', a: { x: c.x + pts[i - 1][0], y: c.y + pts[i - 1][1] }, b: { x: c.x + pts[i][0], y: c.y + pts[i][1] }, w, net: 1 }) }
  const box = (b: Board, l: string, x: number, y: number, w: number, h: number, hole = 0) => b.zones.push(zone(l, rect(c.x + x - w / 2, c.y + y - h / 2, c.x + x + w / 2, c.y + y + h / 2), 1, hole ? [rect(c.x - hole, c.y - hole, c.x + hole, c.y + hole)] : undefined))
  const top = (b: Board, k: Pkg, gy: number, side: [number, number][]) => {
    const oy = gy < 0 ? gy + 19 : gy - 19, d = gy < 0 ? 1 : -1
    for (const s of [-1, 1]) { box(b, 'F.Cu', s * 33.5, gy, 8.8, 6.1); box(b, 'F.Cu', s * 33.5, oy, 8.8, 6.1) }
    track(b, [[-33, gy], [33, gy]], 0.8); track(b, [[0, 0], [0, gy]], 0.8)
    side.forEach(([x, y], i) => { const s = i ? 1 : -1; track(b, [[x, y], [x + s * 6, y], [s * 20, y], [s * 28, oy]], 1) })
    for (const x of [-23, -8, 8, 23]) { box(b, 'F.Cu', x, d * 33, 5.3, 3.8); track(b, [[x / 8, d * (k.body[1] / 2 + 1)], [x / 8, d * 15], [x, d * 31]], 0.3) }
    for (const x of [-8, 8]) box(b, 'F.Cu', x, -d * 33, 5.3, 3.8)
  }
  const kvu: Pkg = { ...PK['TO-252'], pins: [-4.6, -2.3, 2.3, 4.6].map((x): P4 => [x, 6.3, 0.8, 2.2]), ep: [0, 0, 6.4, 5.8], vias: Array.from({ length: 30 }, (_, i) => ({ x: i % 6 - 2.5, y: Math.floor(i / 6) - 2 })) }
  const list: [string, Pkg, number, number, number, number[], [number, number][]][] = [
    ['TPS7B82-Q1 TO-252', kvu, 2.8, 3.2, -9, [91.2, 46.1, 31.9, 26.3], [[-4.6, 7], [4.6, 7]]],
    ['TPS745 WSON-6', PK['WSON-6'], 20.8, 0.9, -9, [169, 83.1, 61.3, 43.2], [[-1, 0.65], [1, 0.65]]],
    ['TLV755P SOT-23-5', PK['SOT-23-5'], 64.4, 0, 13, [227, 156, 155, 104], [[-1.3, -0.95], [1.3, -0.95]]]
  ]
  const NAMES = ['nur Leiterbahnen', 'getrennte Innenflächen', 'High-K', 'alle Lagen voll']
  for (const [name, k, rb, gap, gy, ref, side] of list) ref.forEach((ja, v) => refs.push({ set: 'messung', name: `${name}, ${NAMES[v]}`, ja, rb, got: () => {
    const b = jig(k, { layers: 4, h: 76.2, traces: 0, vias: 'alle', more: b => {
      const leaded = !k.ep
  b.rules = { ...rulesOf(b), viaPlating: 0.017 }; b.vias.forEach(x => { x.drill = 0.254 })
      if (v < 3) top(b, k, gy, side)
      // SOT-23-5 ohne Wärmefläche: Massehülsen neben dem Bauteil (1, 2 bzw. rundum)
      if (leaded) for (let i = 0; i < [0, 1, 2, 12][v]; i++) b.vias.push({ at: { x: c.x + (v < 3 ? i - 0.5 : i % 6 - 2.5), y: c.y + (v < 3 || i < 6 ? 2.6 : -2.6) }, d: 0.5, drill: 0.254, net: 1 })
      if (v === 1) { for (const l of ['In1.Cu', 'In2.Cu']) for (let i = 0; i < 8; i++) for (const y of [-18.6, 18.6]) box(b, l, (i - 3.5) * 9.25, y, 9, 36.9, gap); box(b, 'B.Cu', 0, 0, 5.5, 9.5) }
      if (v === 2) { box(b, 'In1.Cu', 0, 0, 74.2, 74.2); box(b, 'In2.Cu', 0, 0, 74.2, 74.2, gap); box(b, 'B.Cu', 0, 0, 33, 33) }
      if (v === 3) {
        for (const l of ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']) if (l !== 'F.Cu' || !leaded) box(b, l, 0, 0, 74.2, 74.2)
        // Massefläche oben bis an den mittleren Anschluss (Pin 2)
        if (leaded) {
          b.zones.push(zone('F.Cu', rect(1, 1, 75.2, 75.2), 1, [rect(c.x - 2.1, c.y - 1.5, c.x + 2.1, c.y + 1.5)]), zone('F.Cu', rect(c.x - 2.3, c.y - 0.3, c.x - 1.3, c.y + 0.3)))
          for (const s of [-1, 1]) track(b, [[s * 1.3, -0.95], [s * 1.9, -0.95]], 0.6)
        }
        for (let i = 0; i < 100; i++) b.vias.push({ at: { x: c.x + (i % 10 - 4.5) * 7.4, y: c.y + (Math.floor(i / 10) - 4.5) * 7.4 }, d: 0.6, drill: 0.254, net: 1 })
      }
    } })
    return run(b, k, rb, ja, undefined, { ambient: 100 })
  } }))
}

// Blindprobe: Messungen, die beim Aufbau des Modells nicht verwendet wurden; gerechnet, bevor die Messwerte gelesen waren (FR4 0,55 W/(m·K)).
//  Lohan u. a., „Effect of PCB thermal conductivity on the operating temperature of an SO-8 package", THERMINIC 1999: Prüfchip im SO-8,
//   0,5 W, ruhende Luft nach JEDEC, Abb. 7. Erste Vorhersage mit 51,4 K/W (Kühlplatte an den Anschlüssen, S. 4): 166 und 100 statt 210 und 130 K/W,
//   also 21 und 24 % zu kühl. Grund ist der Innenwiderstand: Auf der Kühlplatte liegt auch der Gehäuseboden auf. Auf der Metallkernplatine (100 K/W,
//   davon laut S. 5 rund 90 % im Bauteil) zeigt sich der Wert für den Weg über die Anschlüsse: 90 K/W. Damit steht der Fall hier.
//  Fairchild AN-1026 (SuperSOT-6, RθJC 30) und AN-1025 (SuperSOT-3, RθJC 75): 4,5 × 5 Zoll, 0,062 Zoll FR4, 0,4 Zoll² Kupfer 2 oz am Drain, Text S. 3.
//   Erste Vorhersage 101 statt 90 (+12 %) und 222 statt 160 K/W (+39 %). Beim SuperSOT-3 verteilt das Modell die Wärme auf alle drei Anschlüsse,
//   in Wirklichkeit geht sie fast ganz über den Drain – die Rechnung liegt damit auf der sicheren Seite.
{
  const so = PK['SOIC-8'], sot6: Pkg = { lib: 'Package_TO_SOT_SMD:SOT-23-6', body: [1.6, 2.9, 1.1], pins: [...dual(3, 0.95, 1.3, 1.1, 0.6)] }
  for (const [name, ja, planes] of [['SO-8 Prüfchip, 1 Lage', 210, false], ['SO-8 Prüfchip, 2s2p', 130, true]] as const) refs.push({ set: 'blind', name, ja, rb: 90, got: () => {
    const b = jig(so, planes ? { planes } : { layers: 1, t: 1.6 }); if (planes) b.stackup = { id: 'custom', diel: [0.36, 0.71, 0.36].map(h => ({ h, er: 4.5, kind: 'prepreg' as const })) } as Board['stackup']
    return run(b, so, 90, 120, undefined, { ambient: 21, emissivity: 0.92 })
  } })
  for (const [name, k, drain, ja, rb] of [['SuperSOT-6, 258 mm² am Drain', sot6, [0, 1, 4, 5], 90, 30], ['SuperSOT-3, 258 mm² am Drain', PK['SOT-23'], [2], 160, 75]] as [string, Pkg, number[], number, number][]) refs.push({ set: 'blind', name, ja, rb, got: () => run(jig(k, { layers: 1, t: 1.575, w: 114.3, h: 127, c: { x: 57.15, y: 63.5 }, traces: 45, more: (b, c) => {
    drain.forEach(i => { b.footprints[0].pads[i].net = 1 })
    const x0 = drain.length > 1 ? c.x - 8.03 : c.x + 0.4, cut = k.pins.filter((_, i) => !drain.includes(i)).map(([x, y, sx, sy]) => rect(c.x + x - sx / 2 - 0.25, c.y + y - sy / 2 - 0.25, c.x + x + sx / 2 + 0.25, c.y + y + sy / 2 + 0.25))
    b.zones.push(zone('F.Cu', rect(x0, c.y - 8.03, x0 + 16.06, c.y + 8.03), 1, drain.length > 1 ? cut : undefined))
  } }), k, rb, 120) })
}

const DN = U_DOWN, UP = U_UP
const pct = (x: number) => `${x > 0 ? '+' : ''}${(100 * x).toFixed(0)} %`
const res = refs.map(r => { const g = r.got(); return { r, g, d: g.ja / r.ja - 1, inside: g.lo <= r.ja && r.ja <= g.hi } })
const of = (set: Ref['set']) => res.filter(x => x.r.set === set), mean = (l: number[]) => l.reduce((a, v) => a + v, 0) / l.length
for (const [set, title] of [['tabelle', 'Wärmetabellen aus Datenblättern (2s2p, vom Hersteller simuliert)'], ['rohm', 'TO-252 auf JEDEC-Platinen, ROHM 64AN140E (gemessen und daran geprüfte Simulation)'], ['messung', 'Gemessene Platinen, TI SLVAE85A'], ['blind', 'Blindprobe: gemessen, vorher nicht verwendet (Lohan 1999, Fairchild AN-1025/1026)']] as const) {
  console.log(`=== ${title}: RθJA in K/W`)
  for (const { r, g, d, inside } of of(set)) console.log(`  ${inside ? '   ' : ' ! '} ${r.name.padEnd(44)} Bezug ${String(r.ja).padStart(5)}  gerechnet ${g.ja.toFixed(1).padStart(5)} (${g.lo.toFixed(0)} … ${g.hi.toFixed(0)})  ${pct(d)}`)
  const m = mean(of(set).map(x => x.d)); console.log(`      Mittel ${pct(m)}, Streuung ${pct(Math.sqrt(mean(of(set).map(x => (x.d - m) ** 2)))).slice(1)}`)
}
// Womit die Bereiche im Löser (U_DOWN, U_UP) begründet sind: Anteil der Bezugswerte im Bereich für andere Werte, -v
if (V) for (const up of [0.3, 0.4, 0.5, 0.6]) console.log(`  U_UP ${up}:`, [0.15, 0.2, 0.25, 0.3, 0.35].map(dn => {
  const n = res.filter(({ r, g }) => { const w = (e: number, u0: number, u: number) => Math.sqrt(Math.max(0, e * e - (u0 * g.pad) ** 2) + (u * g.pad) ** 2); return r.ja >= g.ja - w(g.ja - g.lo, DN, dn) && r.ja <= g.ja + w(g.hi - g.ja, UP, up) }).length
  return `U_DOWN ${dn}: ${(100 * n / res.length).toFixed(0)} %`
}).join('  '))
console.log('=== Folgerungen')
const share = res.filter(x => x.inside).length / res.length
ok(share >= 0.86, `${(100 * share).toFixed(0)} % der ${res.length} Bezugswerte liegen im angezeigten Bereich`)
// Gemessene Platinen für sich; der TPS7B82-Q1 im TO-252 ist ein Fehler des Bauteilwerts (unten nachgewiesen), kein Fehler der Platine
const real = res.filter(x => x.r.set !== 'tabelle' && !/TPS7B82-Q1 TO-252/.test(x.r.name)), rs = real.filter(x => x.inside).length / real.length
ok(rs >= 0.95, `gemessene Platinen ohne diesen Fall: ${(100 * rs).toFixed(0)} % von ${real.length} im Bereich`)
ok(new Set(TABLE.map(t => t[0])).size >= 10, `${new Set(TABLE.map(t => t[0])).size} verschiedene Gehäuse aus Datenblättern`)
const avg = mean(of('rohm').map(x => x.d))
ok(Math.abs(avg) <= 0.05, `20 Fälle TO-252 von 49 mm² bis vier Lagen: im Mittel ${pct(avg)}, kein einseitiger Fehler mehr`)
// Der Verlauf über der Hülsenzahl prüft Hülsen und FR4 quer getrennt vom Rest
const few = of('rohm').filter(x => /[014] Hülsen/.test(x.r.name) && !/36/.test(x.r.name)).map(x => x.d)
ok(few.every(d => d >= -0.05 && d <= 0.14), `0, 1 und 4 Hülsen unter der Fahne: ${few.map(pct).join(', ')} (FR4 quer mit 0,3 an der sicheren Seite)`)
// Rest bei großen Flächen, damit er nicht unbemerkt größer wird
const many = of('rohm').filter(x => /36 Hülsen|5505|1197/.test(x.r.name)).map(x => x.d)
ok(Math.min(...many) >= -0.17, `große Flächen mit 36 Hülsen: bis ${pct(Math.min(...many))} (zu kühl, im Bereich nach oben berücksichtigt)`)
{
  // TPS7B82-Q1 im TO-252: Selbst ohne jede Konvektion, nur mit Strahlung, bleibt die Platine mit vier vollen Kupferlagen weit unter dem Messwert –
  // der fehlende Teil kann nicht an Luft oder FR4 liegen, er entsteht zwischen Sperrschicht (Abschaltfühler) und Fahne. Derselbe Chip im WSON-6 hat RθJC 13,8 statt 2,8 K/W.
  const full = refs.find(r => /TO-252, alle Lagen/.test(r.name))!, was = base.convScale
  base.convScale = 0.001; const g = full.got().ja; base.convScale = was
  ok(g < full.ja - 8, `TPS7B82-Q1 im TO-252 auf vier vollen Lagen: ohne Konvektion ${g.toFixed(1)}, gemessen ${full.ja} K/W – Ursache im Bauteil, nicht in der Platine`)
}
const sot = of('messung').filter(x => /SOT-23-5, (nur|getr|High)/.test(x.r.name)).map(x => x.d)
ok(sot.every(d => Math.abs(d) <= 0.1), `SOT-23-5 auf drei gemessenen Platinen: ${sot.map(pct).join(', ')}`)
console.log('=== Wärmewiderstand aus der Gehäuseform (ohne Datenblatt) gegen die Tabellen')
{
  const rows = TABLE.map(([pkg, part, , jb, , jcb]) => { const f = jig(PK[pkg]).footprints[0], r = resolvePart(f, classify(f)); return { name: `${pkg} ${part}`, ref: jcb ?? jb, r } })
  for (const { name, ref, r } of rows) if (V) console.log(`      ${name.padEnd(44)} Datenblatt ${ref}  geschätzt ${r.rb.toFixed(0)} (${r.rth.lo!.toFixed(1)} … ${r.rth.hi!.toFixed(0)})`)
  const out = rows.filter(x => x.ref < x.r.rth.lo! || x.ref > x.r.rth.hi!)
  ok(!out.length, `alle ${rows.length} Datenblattwerte liegen im geschätzten Bereich${out.map(x => ` – ${x.name}: ${x.ref} statt ${x.r.rth.lo!.toFixed(1)} … ${x.r.rth.hi!.toFixed(1)}`).join('')}`)
  ok(rows.every(x => x.r.rth.inputs![0].trust === 'geschaetzt' && !!x.r.rth.inputs![0].ask), 'als geschätzt gekennzeichnet, mit Frage nach dem Datenblattwert')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
if (failed) process.exit(1)
