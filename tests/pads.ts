// PADS-Layout-Import prüfen:  npx tsx tests/pads.ts
// Alle Platinen sind hier selbst gebaut. Dieselbe Platine wird in jeder Maßeinheit und mehreren Dateiversionen geschrieben
// und muss jedes Mal dieselben Maße ergeben. Angaben in den Bauplänen: mm, y nach oben, Winkel gegen den Uhrzeigersinn.
import { importBoard } from '../src/core/importBoard'
import { importPads, isPadsAscii } from '../src/core/pads/importPads'
import { mergeTracks, pouredAreas } from '../src/core/pads/padsCopper'
import { checkLayout } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import { loadProject, saveProject } from '../src/core/edit/project'
import { distToLoop, padOutline, pointInPoly, polyArea, rotate, sideView } from '../src/core/geom'
import type { Board, Footprint, Pad, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number | undefined, b: number, e = 2e-3) => a !== undefined && Math.abs(a - b) < e
const at = (p: Vec2 | undefined, x: number, y: number, e = 2e-3) => !!p && near(p.x, x, e) && near(p.y, y, e)
const fails = (fn: () => unknown): string => { try { fn(); return '' } catch (e) { return (e as Error).message } }

// ---------- Schreiber für Testdateien ----------
type Unit = 'BASIC' | 'MILS' | 'INCHES' | 'METRIC'
const PER_MM: Record<Unit, number> = { BASIC: 1.5e6, MILS: 1 / 0.0254, INCHES: 1 / 25.4, METRIC: 1 }
interface Form { unit?: Unit; version?: string; /** Einheit der Bauformen, wo sie frei ist */ decal?: 'I' | 'M'; remarks?: boolean; tail?: string }
class Writer {
  readonly k: number; readonly v: number; readonly style: boolean; readonly corner: boolean; readonly font: boolean; readonly unit: Unit; readonly du: number; readonly dec: 'I' | 'M'
  constructor(readonly form: Form) {
    this.unit = form.unit ?? 'BASIC'; this.k = PER_MM[this.unit]; this.dec = form.decal ?? 'M'
    const n = parseFloat(form.version ?? '9.5'); this.v = n >= 1000 ? 5 + (n - 2000) / 10 : n
    this.style = this.v >= 9.4; this.corner = this.v >= 9; this.font = this.v >= 5.4
    this.du = this.unit === 'BASIC' ? this.k : this.dec === 'M' ? 1 : this.unit === 'INCHES' ? 1 / 25.4 : 1 / 0.0254
  }
  n(v: number, k = this.k) { const x = v * k; return this.unit === 'BASIC' ? String(Math.round(x)) : String(+x.toFixed(6)) }
  /** Länge in der Einheit der Bauform */
  d(v: number) { return this.n(v, this.du) }
  head() { return `!PADS-POWERPCB-V${this.form.version ?? '9.5'}-${this.unit}${this.form.tail ?? ''}! DESIGN DATABASE ASCII FILE 1.0` }
  /** Teilstück; pts: [x, y] oder [x, y, Anfangswinkel, Bogenwinkel, Mitte x, Mitte y, r] */
  piece(kind: string, w: number, level: number, pts: number[][], ext = '', f = (v: number) => this.n(v)) {
    return [`${kind} ${pts.length} ${f(w)} ${this.style ? '0 ' : ''}${level}${ext ? ' ' + ext : ''}`, ...pts.map(p => p.length < 4 ? `${f(p[0])} ${f(p[1])}` : `${f(p[0])} ${f(p[1])} ${p[2] * 10} ${p[3] * 10} ${f(p[4] - p[6])} ${f(p[5] - p[6])} ${f(p[4] + p[6])} ${f(p[5] + p[6])}`)].join('\n')
  }
  text(x: number, y: number, ori: number, level: number, h: number, w: number, m: 'M' | 'N', s: string, o: { hj?: string; vj?: string; font?: string; pre?: string; post?: string; f?: (v: number) => string } = {}) {
    const f = o.f ?? ((v: number) => this.n(v))
    return [`${o.pre ? o.pre + ' ' : ''}${f(x)} ${f(y)} ${ori.toFixed(3)} ${level} ${f(h)} ${f(w)} ${m} ${o.hj ?? 'LEFT'} ${o.vj ?? 'DOWN'}${o.post ? ' ' + o.post : ''}`, ...(this.font ? [o.font ?? 'Regular <Romansim Stroke Font>'] : []), s].join('\n')
  }
  misc() { return this.unit === 'BASIC' ? 'PARENT' : this.unit }
}
const block = (key: string, kids: (string | string[])[]): string => [key, '{', ...kids.flat(), '}'].join('\n')
const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]

/** Lagentabelle mit frei nummerierten Zeichenlagen; core: Dicke des Isolierstoffs in mm */
const layerTable = (w: Writer, copper: number, core: number, o: { plane?: Record<number, string[]>; type?: Record<number, string> } = {}) => {
  const n = (v: number) => w.n(v), draw: [number, string, string][] = [[21, 'Lack oben', 'SOLDER_MASK'], [22, 'Paste unten', 'PASTE_MASK'], [23, 'Paste oben', 'PASTE_MASK'], [26, 'Druck oben', 'SILK_SCREEN'], [27, 'Plan oben', 'ASSEMBLY'], [28, 'Lack unten', 'SOLDER_MASK'], [29, 'Druck unten', 'SILK_SCREEN'], [30, 'Plan unten', 'ASSEMBLY'], [40, 'Notizen', 'UNASSIGNED']]
  return block('LAYER ' + (w.unit === 'BASIC' ? 'DATA' : w.unit), [
    block('LAYER 0', ['LAYER_THICKNESS 0']),
    ...Array.from({ length: copper }, (_, i) => i + 1).map(l => block('LAYER ' + l, [
      `LAYER_NAME Kupfer ${l}`, `LAYER_TYPE ${o.type?.[l] ?? 'ROUTING'}`, `PLANE ${o.plane?.[l] ? 'CAM' : 'NONE'}`, ...(o.plane?.[l] ?? []).map(x => 'NET ' + x),
      ...(l === 1 || l === copper ? ['SILK_SCREEN Druck', 'SOLDER_MASK Lack', 'PASTE_MASK Paste', 'ASSEMBLY Plan'].map(x => `ASSOCIATED_${x} ${l === 1 ? 'oben' : 'unten'}`) : []),
      `LAYER_THICKNESS ${l < copper ? n(core) : 0}`, `COPPER_THICKNESS ${n(0.035)}`, 'DIELECTRIC 4.400000'
    ])),
    ...draw.map(([no, name, type]) => block('LAYER ' + no, [`LAYER_NAME ${name}`, `LAYER_TYPE ${type}`, 'PLANE NONE']))
  ])
}
const RULE = ['TRACK_TO_TRACK', 'VIA_TO_TRACK', 'VIA_TO_VIA', 'PAD_TO_TRACK', 'PAD_TO_VIA', 'PAD_TO_PAD', 'SMD_TO_TRACK', 'SMD_TO_VIA', 'SMD_TO_PAD', 'SMD_TO_SMD', 'COPPER_TO_TRACK', 'COPPER_TO_VIA', 'COPPER_TO_PAD', 'COPPER_TO_SMD', 'COPPER_TO_COPPER']
const ruleSet = (w: Writer, no: number, who: string[], against: string[], gap: number, o: { edge?: number; min?: number; std?: number; layer?: number; own?: Record<string, number> } = {}) => block(`RULE_SET (${no})`, [
  block('FOR :', who.length ? who : ['DEFAULT :']), block('AGAINST :', against.length ? against : ['DEFAULT :']), `LAYER ${o.layer ?? 0}`,
  block('CLEARANCE_RULE :', [...RULE.map(r => `${r} ${w.n(o.own?.[r] ?? gap)}`), ...['TRACK', 'VIA', 'PAD', 'SMD', 'COPPER'].map(r => `OUTLINE_TO_${r} ${w.n(o.edge ?? gap)}`), `MIN_TRACK_WIDTH ${w.n(o.min ?? 0.2)}`, `REC_TRACK_WIDTH ${w.n(o.std ?? o.min ?? 0.2)}`])
])

/** Die Testplatine: 40 × 30 mm mit einer runden Ecke, einem Loch, vier Kupferlagen und Bauteilen auf beiden Seiten */
function board(form: Form = {}): string {
  const w = new Writer(form), n = (v: number) => w.n(v), d = (v: number) => w.d(v), D = (v: number) => w.d(v)
  const own = w.unit === 'BASIC' ? 'I' : w.dec, c = (r: number) => w.corner ? ' ' + d(r) : ''
  const line = (kind: string, wd: number, level: number, pts: number[][], ext = '') => w.piece(kind, wd, level, pts, ext, D)
  const label = (vis: string, x: number, y: number, ori: number, level: number, name: string, m: 'M' | 'N' = 'N', dec = true) => w.text(x, y, ori, level, 1.6, 0.15, m, name, { pre: vis, hj: 'CENTER', vj: 'CENTER', ...(dec ? { f: D } : {}) })
  const decal = (name: string, pieces: string[], labels: string[], terms: [number, number, string?][], stacks: string[]) => [`${name} ${own} 0 0 ${pieces.length} ${terms.length} ${stacks.length} 0 ${labels.length}`, ...pieces, ...labels, ...terms.map(([x, y, no], i) => `T${d(x)} ${d(y)} ${d(x)} ${d(y)} ${no ?? i + 1}`), ...stacks, ''].join('\n')
  const pad = (pin: number, ls: string[]) => [`PAD ${pin} ${ls.length}`, ...ls].join('\n')
  const smd = (pin: number, x: number, y: number, r = 0) => pad(pin, [`-2 ${d(y)} RF 0.000 ${d(x)} 0${c(r)}`, '-1 0 R', '0 0 R'])
  const part = (ref: string, type: string, x: number, y: number, ori: number, side: 'N' | 'M', labels: string[] = [], glue = 'U') => [`${ref} ${type} ${n(x)} ${n(y)} ${ori.toFixed(3)} ${glue} ${side} 0 -1 0 -1 ${labels.length}`, ...labels].join('\n')
  const pt = (x: number, y: number, l: number, wd: number, extra = '') => `${n(x)} ${n(y)} ${l} ${n(wd)} 1792${extra ? ' ' + extra : ''}`
  const poly = (wd: number, level: number, pts: number[][], arcs = 0) => [`POLY ${pts.length - arcs} ${arcs} ${n(wd)} ${level}`, ...pts.map(p => `${n(p[0])} ${n(p[1])}${p.length > 2 ? ` ${p[2] * 10} ${p[3] * 10}` : ''}`)].join('\n')
  const T = 0.035
  return [
    w.head(), '', '*PCB*        GENERAL PARAMETERS OF THE PCB DESIGN', '', 'UNITS 0', 'MAXIMUMLAYER 4 Maximum routing layer', `THERLINEWID ${n(0.3)}`, `THERSMDWID ${n(0.3)}`, 'THERFLAGS 0', `HATCHGRID ${n(0.1)}`, 'PLANEFLAGS ALL ALL Y Y Y N N Y Y Y N N Y N N N Y N N N', 'TEARDROP 0', '',
    '*REUSE*', '', '*TEXT*', '',
    w.text(5, 27, 0, 26, 1.6, 0.2, 'N', 'Muster 1'), w.text(8, 27, 30, 29, 1.6, 0.2, 'M', 'unten', { hj: 'RIGHT', vj: 'UP', font: 'Bold Italic "Arial"' }), w.text(12, 27, 0, 1, 1.6, 0.2, 'N', 'L1'), w.text(20, 5, 0, 0, 1, 0.1, 'N', 'überall'), '',
    '*LINES*', '',
    // Umriss mit Ursprung (100, 50), Ecke rechts oben rund (Mitte 38, 28, Radius 2)
    `UMRISS BOARD ${n(100)} ${n(50)} 2 0`, w.piece('CLOSED', 0.1, 0, [[-100, -50], [-60, -50], [-60, -22, 0, 90, -62, -22, 2], [-62, -20], [-100, -20], [-100, -50]]), w.piece('BRDCIR', 0.1, 0, [[-68.5, -25], [-65.5, -25]]), '',
    `KUPFER COPPER ${n(0)} ${n(0)} 2 0 0 GND`, w.piece('COPCLS', 0.2, 1, box(24, 20, 30, 26)), w.piece('COPCUT', 0.2, 1, box(26, 22, 28, 24)), '',
    `ZUG COPPER ${n(0)} ${n(0)} 1 0 0 VCC`, w.piece('COPOPN', 0.5, 4, [[30, 16], [33, 16], [33, 18]]), '',
    `SPERRE KEEPOUT ${n(0)} ${n(0)} 2 0 0`, w.piece('KPTCLS', 0.1, 1, box(2, 2, 5, 5), 'RC'), w.piece('KPTCIR', 0.1, 0, [[1, 26], [3, 26]], 'VH'), '',
    `FREI COPCUT ${n(0)} ${n(0)} 1 0 0`, w.piece('COPCLS', 0.1, 4, box(33, 8, 36, 11)), '',
    `LOGO LINES ${n(20)} ${n(27)} 2 0 1`, w.piece('OPEN', 0.2, 26, [[0, 0, 180, -90, 1, 0, 1], [1, 1], [3, 1]]), w.piece('CIRCLE', 0.15, 40, [[4, 0], [6, 0]]), w.text(1, -1, 0, 26, 1, 0.1, 'N', 'Logo'), '',
    '*CLUSTER*', '', '*VIA*', '',
    `STANDARD ${n(0.3)} 3`, `-2 ${n(0.6)} R`, `-1 ${n(0.6)} R`, `0 ${n(0.6)} R`, '',
    `SACK ${n(0.15)} 3 1 2`, `-2 ${n(0.35)} R`, `-1 ${n(0.35)} R`, `0 ${n(0.35)} R`, '',
    `MESS 0 3`, `-2 ${n(1.2)} R`, '-1 0 R', '0 0 R', '',
    `ECKIG ${n(0.3)} 3`, `-2 ${n(0.7)} S${w.corner ? ' 0' : ''}`, `-1 ${n(0.6)} R`, `0 ${n(0.7)} S${w.corner ? ' 0' : ''}`, '',
    '*PARTDECAL*', '',
    decal('R0603', [line('CLOSED', 0.15, 1, box(-1.4, -0.7, 1.4, 0.7)), line('OPEN', 0.1, 27, [[-0.8, -0.4], [0.8, -0.4]])], [label('VALUE', 0, 1.5, 0, 1, 'Ref.Des.'), label('VALUE', 0, -1.5, 0, 1, 'Part Type')], [[-0.75, 0], [0.75, 0]], [smd(0, 0.9, 0.8, 0.2)]),
    decal('SCHIEF', [line('CIRCLE', 0.15, 1, [[-1.6, 0], [-1.4, 0]])], [], [[-1, 0], [1, 0.5]], [smd(0, 0.6, 0.4)]),
    decal('STIFT', [], [], [[0, 0], [2.54, 0], [5.08, 0]], [pad(0, [`-2 ${d(1.7)} R ${d(1)} P`, `-1 ${d(1.7)} R`, `0 ${d(1.7)} R`]), pad(1, [`-2 ${d(1.7)} S${c(0)} ${d(1)} P`, `-1 ${d(1.6)} R`, `0 ${d(1.7)} S${c(0)}`])]),
    decal('LANG', [], [], [[0, 0], [5, 0], [10, 0]], [
      pad(0, [`-2 ${d(1.4)} OF 0.000 ${d(2.4)} 0 ${d(0.8)} P 0.000 ${d(1.6)} 0`, `-1 ${d(1.4)} OF 0.000 ${d(2.4)} 0`, `0 ${d(1.4)} OF 0.000 ${d(2.4)} 0`]),
      pad(2, [`-2 ${d(1.4)} OF 90.000 ${d(2.4)} 0 ${d(0.8)} P 90.000 ${d(1.6)} 0`, `-1 ${d(1.4)} OF 90.000 ${d(2.4)} 0`, `0 ${d(1.4)} OF 90.000 ${d(2.4)} 0`]),
      pad(3, [`-2 ${d(2.6)} R ${d(0.8)} P 30.000 ${d(1.6)} 0`, `-1 ${d(2.6)} R`, `0 ${d(2.6)} R`])]),
    decal('LOCH', [], [], [[0, 0]], [pad(0, [`-2 0 R ${d(3.2)} N`, '-1 0 R', '0 0 R'])]),
    decal('RING', [], [], [[0, 0]], [pad(0, [`-2 ${d(4)} A ${d(3)}`, '-1 0 R', '0 0 R'])]),
    decal('VERSATZ', [], [], [[0, 0]], [pad(0, [`-2 ${d(1)} RF 90.000 ${d(3)} ${d(0.5)}${c(0)}`, '-1 0 R', '0 0 R', `21 ${d(1.2)} RF 90.000 ${d(3.2)} ${d(0.5)}${c(0)}`, `23 ${d(0.8)} RF 90.000 ${d(2.8)} ${d(0.5)}${c(0)}`])]),
    decal('FAHNE', [line('TAG', 0, 1, []), line('COPCLS', 0, 1, box(-2, -1, 2, 1), '0'), line('COPCUT', 0, 1, box(1, -0.5, 1.5, 0.5), '0'), line('TAG', 0, 0, [])], [], [[0, 0]], [smd(0, 1, 1)]),
    decal('MARKE', [], [], [[0, 0]], [pad(0, [`-2 ${d(1)} R`, '-1 0 R', '0 0 R'])]),
    '*PARTTYPE*', '', 'R0603 R0603 RES 0 0 0 0 Y', '', 'DIODE SCHIEF DIO 1 0 2 0 Y', 'G 1 2', 'A.0.U K.0.U', 'A K', '', 'STIFT STIFT CON 0 0 0 0 Y', '', 'LANG LANG CON 0 0 0 0 Y', '', 'LOCH LOCH UND 0 0 0 0 N', '', 'RING RING UND 0 0 0 0 Y', '', 'VERSATZ VERSATZ UND 0 0 0 0 Y', '', 'FAHNE FAHNE UND 0 0 0 0 Y', '', 'MARKE MARKE FID 0 0 0 0 N', '',
    '*PART*', '',
    part('R1', 'R0603', 10, 10, 0, 'N', [label('VALUE', 0, 1.5, 0, 1, 'Ref.Des.', 'N', false), label('VALUE', 0, -1.5, 0, 1, 'Wert', 'N', false)]), part('R2', 'R0603', 20, 10, 90, 'N', [], 'G'),
    part('D1', 'DIODE', 10, 20, 90, 'M', [label('VALUE', 0, 1.5, 0, 1, 'Ref.Des.', 'N', false), label('VALUE', 2, 0, 0, 29, 'Part Type', 'M', false)]), part('D2', 'DIODE', 16, 20, 30, 'M'),
    part('J1', 'STIFT', 24, 14, 0, 'N'), part('J2', 'LANG', 5, 5.5, 0, 'N'), part('H1', 'LOCH', 37, 3, 0, 'N'), part('E1', 'RING', 36, 15, 0, 'N'), part('E2', 'VERSATZ', 3, 14, 0, 'N'), part('E3', 'FAHNE', 34, 20, 0, 'N'), part('FD1', 'MARKE', 2.5, 22, 0, 'N'), '',
    '*ROUTE*', '',
    // VCC: R1.2 → R2.1 auf Lage 1, danach dieselbe Strecke noch einmal in einer zweiten Verbindung und weiter über ein Via
    '*SIGNAL* VCC 0 -2', 'R1.2 R2.1', pt(10.75, 10, 1, 0.3), pt(20, 10, 1, 0.3), pt(20, 9.25, 65, 0.3), '', 'R1.2 J1.1', pt(10.75, 10, 1, 0.3), pt(16, 10, 1, 0.3, 'STANDARD THERMAL'), pt(16, 10, 4, 0.4), pt(24, 10, 4, 0.4), pt(24, 14, 65, 0.4), '',
    // GND: Bogen auf Lage 1 (Mitte 10, 14; von rechts nach oben gegen den Uhrzeigersinn), Sackloch und Messpunkt
    '*SIGNAL* GND 0 -2', 'R1.1 R2.2', pt(9.25, 10, 1, 0.25), pt(9.25, 14, 1, 0.25), pt(7.25, 14, 1, 0.25, 'CCW'), pt(7.25, 16, 1, 0.25, 'SACK'), pt(7.25, 16, 2, 0.2), pt(14, 16, 2, 0.2, 'MESS'), pt(14, 16, 0, 0.2), pt(20, 10.75, 65, 0.2), '',
    '*SIGNAL* NETZ_D 0 -2', 'D1.A D2.K', pt(10, 19, 0, 0.2), pt(16, 20, 65, 0.2), '',
    '*POUR*', '',
    `FL1 POUROUT ${n(0)} ${n(0)} 1 0 FL1 GND ${n(0.1)} 0 2`, poly(0.2, 4, box(1, 1, 39, 13)), '',
    `FU1 HATOUT ${n(0)} ${n(0)} 1 0 FL1`, poly(0.2, 4, box(1.1, 1.1, 38.9, 12.9)), '',
    `LO1 VOIDOUT ${n(0)} ${n(0)} 1 128 FU1`, `CIRCLE 2 0 ${n(0.2)} 4`, `${n(35.1)} ${n(3)}`, `${n(38.9)} ${n(3)}`, '',
    `LO2 VOIDOUT ${n(0)} ${n(0)} 1 128 FU1`, poly(0.2, 4, box(15.2, 9.2, 24.8, 13.5)), '',
    `ST1 PADTHERM ${n(0)} ${n(0)} 1 0 FL1`, `SEG 2 0 ${n(0.4)} 4`, `${n(18)} ${n(9.5)}`, `${n(18)} ${n(8.8)}`, '',
    `FL2 POUROUT ${n(0)} ${n(0)} 1 0 FL2 GND ${n(0.1)} 0 1`, poly(0.2, 2, box(1, 1, 30, 29)), '',
    '*MISC*      MISCELLANEOUS PARAMETERS', '',
    layerTable(w, 4, 0.4 - T),
    block('RULES_SECTION ' + w.misc(), [
      block('NET_CLASS DATA', [block('NET_CLASS LEISTUNG', ['NET VCC', 'NET GND']), block('NET_CLASS SIGNALE', ['NET NETZ_D'])]), block('GROUP DATA', []),
      block('DESIGN RULES', [ruleSet(w, 1, [], [], 0.2, { edge: 0.3, min: 0.15, std: 0.25 }), ruleSet(w, 2, ['NET_CLASS LEISTUNG'], [], 0.3, { min: 0.2, std: 0.25 }), ruleSet(w, 3, ['NET NETZ_D'], [], 0.25, { min: 0.15, std: 0.25 }), ruleSet(w, 4, ['NET_CLASS LEISTUNG'], ['NET_CLASS SIGNALE'], 0.6), block('DIF_PAIR PAAR', ['NET GND', 'NET VCC', `GAP ${n(0.18)}`, `WIDTH ${n(0.22)}`])])
    ]),
    block('ATTRIBUTE VALUES', [
      block('PART R1', ['Wert 10k', '"Supplier Part" C25804', 'Manufacturer Muster', '"Part Number" MR-10K', 'Geometry.Height 0.5mm', 'Rules.Fanout 1']),
      block('PARTTYPE R0603', ['Wert 1k', 'Description Widerstand 0603']), block('DECAL SCHIEF', ['Geometry.Height 40mil']), block('PART R2', ['"Add into BOM" No', 'Tolerance DNP'])
    ]), '', '*END*     OF ASCII OUTPUT FILE', ''
  ].join('\n')
}

const fp = (b: Board, ref: string) => b.footprints.find(f => f.ref === ref)!
const pad = (b: Board, ref: string, no: string, type?: Pad['type']) => fp(b, ref)?.pads.find(p => p.num === no && (!type || p.type === type))
const area = (z: { polys: Vec2[][]; holes?: Vec2[][][] }) => z.polys.reduce((s, p) => s + Math.abs(polyArea(p)), 0) - (z.holes ?? []).flat().reduce((s, p) => s + Math.abs(polyArea(p)), 0)
const says = (b: Board, re: RegExp) => b.warnings.some(w => re.test(w))

// ================================================================================
console.log('Dateikopf')
ok(isPadsAscii('!PADS-POWERPCB-V9.5-MILS! DESIGN DATABASE ASCII FILE 1.0') && isPadsAscii('\uFEFF!PADS-LAYOUT-V10.0-METRIC!') && isPadsAscii('*PADS-PCB*'), 'PADS-Dateien am Kopf erkannt')
ok(!isPadsAscii('(kicad_pcb (version 20240108)') && !isPadsAscii('ACCEL_ASCII "x.pcb"') && !isPadsAscii(''), 'andere Formate nicht')
ok(/nur eine Netzliste/.test(fails(() => importPads('*PADS-PCB*\n*PART*\nR1 R0603\nR2 R0603\n*NET*\n*SIGNAL* GND\nR1.1 R2.1\n*END*\n', 'x'))), 'Netzliste: Meldung sagt, was fehlt')
ok(/nur eine Netzliste/.test(fails(() => importPads('*PADS2000*\n*PART*\nR1 R0603\n*NET*\n*SIGNAL* GND\nR1.1 R1.2\n*END*\n', 'x'))), 'auch mit älterem Netzlistenkopf')
ok(/Schaltplan/.test(fails(() => importPads('!PADS-LOGIC-V9.0! DESIGN EXPORT FILE\n*SIGNAL*\n', 'x'))), 'Schaltplan: eigene Meldung')
ok(/Bibliothek/.test(fails(() => importPads('!PADS-LIBRARY-PCB-DECALS-V9! LIBRARY ASCII FILE 1.0\n', 'x'))), 'Bibliothek: eigene Meldung')
ok(/Maßeinheit/.test(fails(() => importPads('!PADS-POWERPCB-V9.5-ELLEN! X\n*PCB*\n', 'x'))), 'unbekannte Maßeinheit wird abgelehnt statt geraten')

console.log('Platine')
const b = importPads(board(), 'Muster')
ok(b.source === 'pads' && b.name === 'Muster', 'Herkunft und Name')
ok(near(b.bbox.maxX - b.bbox.minX, 40) && near(b.bbox.maxY - b.bbox.minY, 30) && near(b.bbox.minY, -30), 'Umriss 40 × 30 mm, y zeigt nach unten')
ok(b.outline.length === 2 && [22.5, 45, 67.5].every(w => distToLoop({ x: 38 + 2 * Math.cos(w * Math.PI / 180), y: -28 - 2 * Math.sin(w * Math.PI / 180) }, b.outline[0]) < 0.02) && !pointInPoly(39.9, -29.9, b.outline[0]), 'runde Ecke und Loch')
ok(near(Math.abs(polyArea(b.outline[1])), Math.PI * 1.5 ** 2, 0.05) && pointInPoly(33, -25, b.outline[1]), 'Loch sitzt richtig')
ok(b.copperLayers.join() === 'F.Cu,In1.Cu,In2.Cu,B.Cu' && near(b.thickness, 1.2, 1e-6), `vier Lagen, Dicke aus dem Aufbau: 1,2 mm (ist ${b.thickness})`)
ok(near(b.copperThickness['F.Cu'], 0.035) && !!b.stackup, 'Kupferdicke und Lagenaufbau übernommen')

console.log('Bauteile oben')
ok(at(pad(b, 'R1', '1')?.at, 9.25, -10) && at(pad(b, 'R1', '2')?.at, 10.75, -10), 'R1 bei 0°')
ok(at(pad(b, 'R2', '1')?.at, 20, -9.25) && at(pad(b, 'R2', '2')?.at, 20, -10.75), 'R2 um 90° gegen den Uhrzeigersinn: Pin 1 unten')
const r1 = pad(b, 'R1', '1')!
ok(r1.shape === 'roundrect' && near(r1.size.x, 0.9) && near(r1.size.y, 0.8) && near(r1.rratio, 0.25) && r1.layers.join() === 'F.Cu,F.Mask,F.Paste', 'Finger mit runden Ecken: Maße, Eckenradius, Lack und Paste')
ok(fp(b, 'R1').value === '10k' && fp(b, 'R2').value === '1k', 'Wert vom Bauteil, sonst vom Bauteiltyp')
ok(fp(b, 'R1').props.LCSC === 'C25804' && fp(b, 'R1').props.MPN === 'MR-10K' && fp(b, 'R1').props.Manufacturer === 'Muster' && !('Rules.Fanout' in fp(b, 'R1').props), 'LCSC-Nummer, Hersteller und Teilenummer; Programminterna bleiben weg')
ok(near(fp(b, 'R1').height, 0.5) && near(fp(b, 'D1').height, 1.016) && fp(b, 'R1').descr === 'Widerstand 0603', 'Bauhöhe vom Bauteil (mm) und von der Bauform (mil), Beschreibung')
ok(fp(b, 'R2').excludeFromBom && fp(b, 'R2').dnp && !fp(b, 'R1').dnp, '„nicht in die Stückliste" und „DNP" erkannt')
const silk = fp(b, 'R1').graphics.filter(g => g.layer === 'F.SilkS'), local = fp(b, 'R1').localGraphics.filter(g => g.layer === 'F.SilkS')
ok(silk.length === 1 && local.length === 1 && fp(b, 'R1').graphics.some(g => g.layer === 'F.Fab'), 'Kontur auf der Bestückungsseite wird Bestückungsdruck, Bestückungsplan bleibt getrennt')
const t1 = fp(b, 'R1').texts.find(t => t.text === 'R1')!, t10 = fp(b, 'R1').texts.find(t => t.text === '10k')!
ok(t1 && t1.layer === 'F.SilkS' && at(t1.at, 10, -11.5) && t1.justify === 'center' && t1.vAlign === 'middle' && !t1.mirror, 'Bezeichner auf dem Druck')
ok(t10 && t10.layer === 'F.Fab', 'Wert steht ohne Fertigungsausgabe auf dem Bestückungsplan')
ok(fp(b, 'R2').texts.some(t => t.text === 'R2' && at(t.at, 18.5, -10) && t.rot === 90), 'ohne eigene Beschriftung gilt die der Bauform, mit dem Bauteil gedreht')

console.log('Bauteile unten')
const d1 = fp(b, 'D1')
ok(d1.side === 'bottom' && at(pad(b, 'D1', 'A')?.at, 10, -19) && at(pad(b, 'D1', 'K')?.at, 10.5, -21), 'erst um 90° gedreht, dann gespiegelt')
{ // 30°: (1; 0,5) → (0,616; 0,933) → gespiegelt (−0,616; 0,933)
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), x = 1 * c - 0.5 * s, y = 1 * s + 0.5 * c, p = pad(b, 'D2', 'K')!
  ok(at(p.at, 16 - x, -20 - y) && near(((p.rot % 180) + 180) % 180, 150), 'schräg um 30°: Lage und Drehung des Pads')
}
ok(b.footprints.every(f => f.pads.every(p => { const q = rotate(p.local, f.rot); return at(p.at, f.at.x + q.x, f.at.y + q.y, 1e-6) })), 'Bauteilsystem: Ort = Bauteil + gedrehter Pad-Ort, auch unten')
ok(at(sideView(d1, { x: 1, y: -0.5 }), pad(b, 'D1', 'K')!.local.x, pad(b, 'D1', 'K')!.local.y), 'Bauteil unten ist die gespiegelte Draufsicht')
ok(pad(b, 'D1', 'A')!.layers.join() === 'B.Cu,B.Mask,B.Paste' && d1.graphics.every(g => g.layer.startsWith('B.')), 'Pads, Lack, Paste und Kontur liegen unten')
ok(b.nets[pad(b, 'D1', 'A')!.net] === 'NETZ_D' && b.nets[pad(b, 'D2', 'K')!.net] === 'NETZ_D' && pad(b, 'D1', 'K')!.net === 0, 'Pinnamen des Bauteiltyps (A, K) und ihre Netze')
const ta = d1.texts.find(t => t.text === 'D1')!, tb = d1.texts.find(t => t.text === 'DIODE')!
ok(ta && ta.mirror && ta.rot === 270 && at(ta.at, 11.5, -20) && ta.layer === 'B.SilkS', 'Beschriftung unten: mit dem Bauteil gedreht und gespiegelt')
ok(tb && tb.mirror && tb.rot === 90 && at(tb.at, 10, -22), 'gespiegelt angegebene Beschriftung unten steht schon so da')

console.log('Pad-Formen')
const j1 = fp(b, 'J1').pads, q1 = j1.filter(p => p.num === '1'), q2 = pad(b, 'J1', '2')!
ok(q2.type === 'thru' && q2.shape === 'circle' && near(q2.size.x, 1.7) && near(q2.drill?.d, 1) && q2.layers.filter(l => l.endsWith('.Cu')).length === 4 && q2.layers.includes('F.Mask') && q2.layers.includes('B.Mask') && !q2.layers.some(l => l.endsWith('.Paste')), 'Durchsteckpad: rund, Bohrung, alle Kupferlagen, Lack beidseitig offen, keine Paste')
ok(q1.filter(p => p.drill).length === 1 && near(q1.find(p => p.drill)!.size.x, 1.6) && ['F.Cu', 'B.Cu'].every(l => q1.some(p => p.type === 'connect' && p.shape === 'rect' && p.layers.includes(l) && near(p.size.x, 1.7))), 'außen eckig, innen rund: je Lage die richtige Form')
const l1 = pad(b, 'J2', '1')!, l2 = pad(b, 'J2', '2')!, l3 = pad(b, 'J2', '3')!
ok(l1.shape === 'oval' && near(l1.size.x, 2.4) && near(l1.size.y, 1.4) && near(l1.drill?.d, 1.6) && near(l1.drill?.w, 0.8), 'Langloch liegend')
ok(near(l2.drill!.d, 1.6) && near(l2.drill!.w, 0.8) && near(l2.rot, 90), 'Langloch stehend')
ok(near(l3.drill!.d, 1.6) && near(l3.drill!.w, 0.8) && near(((l3.rot % 180) + 180) % 180, 30) && padOutline(l3).every(p => near(Math.hypot(p.x - l3.at.x, p.y - l3.at.y), 1.3, 0.01)), 'Langloch um 30° schräg in einem runden Pad')
const h1 = fp(b, 'H1')
ok(h1.pads.length === 1 && h1.pads[0].type === 'np_thru' && near(h1.pads[0].drill?.d, 3.2) && h1.excludeFromBom, 'Loch ohne Hülse, nicht in der Stückliste')
const e1 = pad(b, 'E1', '1')!, e2 = pad(b, 'E2', '1')!
ok(e1.shape === 'custom' && near(Math.abs(polyArea(e1.poly!)), Math.PI * (4 - 2.25), 0.05), 'Ring-Pad ist innen offen')
ok(at(e2.at, 3, -14.5) && near(e2.size.x, 3) && near(e2.size.y, 1) && near(e2.rot, 90) && near(e2.maskGrow, 0.1) && near(e2.pasteMargin, -0.1), 'versetztes Pad; eigene Öffnung im Lack (+0,1 mm) und in der Schablone (−0,1 mm)')
const e3 = fp(b, 'E3').pads.filter(p => p.num === '1')
ok(e3.length === 2 && e3.some(p => p.shape === 'custom' && near(Math.abs(polyArea(p.poly!)), 8 - 0.5, 0.01) && p.layers.includes('F.Mask')), 'Kupfer am Anschluss wird Teil des Pads, der Ausschnitt darin bleibt frei')
ok(fp(b, 'FD1').role === 'fiducial' && fp(b, 'FD1').excludeFromPos, 'Passermarke erkannt')

console.log('Leiterbahnen und Vias')
const net = (n: string) => b.nets.indexOf(n), vcc = b.tracks.filter(t => t.net === net('VCC') && t.layer === 'F.Cu')
const len = (l: typeof b.tracks) => l.reduce((s, t) => s + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0)
ok(near(len(vcc), 9.25 + 0.75) && vcc.every(t => near(t.w, 0.3)), `doppelt genannte Strecke liegt einmal auf der Platine (${len(vcc).toFixed(3)} mm)`)
const arc = b.tracks.find(t => t.m)
ok(!!arc && at(arc.a, 9.25, -14) && at(arc.b, 7.25, -16) && at(arc.m, 7.25 + 2 * Math.SQRT1_2, -14 - 2 * Math.SQRT1_2) && near(arc.w, 0.25), 'Bogen: Anfang, Scheitel, Ende')
const std = b.vias.find(v => at(v.at, 16, -10)), sack = b.vias.find(v => at(v.at, 7.25, -16))
ok(b.vias.length === 2 && near(std?.d, 0.6) && near(std?.drill, 0.3) && !std?.span && b.nets[std!.net] === 'VCC', 'Durchgangs-Via mit Durchmesser, Bohrung und Netz')
ok(sack?.span?.join() === 'F.Cu,In1.Cu' && near(sack.d, 0.35), 'Sackloch von Lage 1 bis 2')
const tp = b.footprints.find(f => f.role === 'test')
ok(!!tp && at(tp.at, 14, -16) && tp.pads.length === 1 && near(tp.pads[0].size.x, 1.2) && b.nets[tp.pads[0].net] === 'GND' && tp.excludeFromBom && !tp.pads[0].layers.includes('F.Paste'), '„Via" ohne Bohrung wird ein Messpunkt')
const shorts = checkLayout(b, 0.03).clashes.filter(c => c.short)
ok(!shorts.length, `keine Kurzschlüsse${shorts.length ? ': ' + shorts.map(c => `${c.what} @${c.at.x.toFixed(2)},${c.at.y.toFixed(2)} ${c.layer}`).join('; ') : ''}`)

console.log('Zeichnung, Kupfer und Sperrbereiche')
const cz = b.zones.find(z => z.pour === undefined)!
ok(cz.layer === 'F.Cu' && b.nets[cz.net] === 'GND' && near(area(cz), 36 - 4, 0.01), 'Kupferfläche aus der Zeichnung mit Ausschnitt: Der Umriss ist der Rand des Kupfers')
ok(b.tracks.filter(t => t.layer === 'B.Cu' && near(t.w, 0.5) && b.nets[t.net] === 'VCC').length === 2, 'offener Kupferzug wird Leiterbahn mit Netz')
const co = b.pourCutouts ?? []
ok(co.some(c => c.layer === 'F.Cu' && c.bans?.join() === 'track,pour') && co.some(c => c.layer === '*' && c.bans?.join() === 'via' && c.poly.length > 12) && co.some(c => c.layer === 'B.Cu' && c.bans?.join() === 'pour'), 'Sperrbereiche nach ihren Verboten, Kupferausschnitt')
ok(says(b, /1 × Sperrbereich\(e\) für die Bauteilhöhe/), 'Verbot für die Bauteilhöhe wird gemeldet, nicht verschluckt')
ok(b.graphics.some(g => g.layer === 'F.SilkS' && g.shape.t === 'arc' && at(g.shape.a, 20, -27) && at(g.shape.m, 21 - Math.SQRT1_2, -27 - Math.SQRT1_2) && at(g.shape.b, 21, -28)) && b.graphics.some(g => g.layer === 'F.SilkS' && g.shape.t === 'line' && at(g.shape.b, 23, -28)), 'Linienzug mit Bogen auf dem Druck')
ok(b.graphics.some(g => g.layer === 'Cmts.User' && g.shape.t === 'circle' && near(g.shape.r, 1) && at(g.shape.c, 25, -27)), 'Kreis auf freier Lage')
const tm = b.texts.find(t => t.text === 'Muster 1')!, tu = b.texts.find(t => t.text === 'unten')!
ok(tm.layer === 'F.SilkS' && at(tm.at, 5, -27) && near(tm.size, 1.6 * 21 / 32) && near(tm.thickness, 0.2), 'Text: Lage, Ort, Höhe der Großbuchstaben, Strichstärke')
ok(tu.layer === 'B.SilkS' && tu.mirror && tu.rot === 30 && tu.justify === 'right' && tu.vAlign === 'top' && tu.italic === true, 'gespiegelter Text mit Ausrichtung und Schriftart')
ok(b.texts.some(t => t.text === 'L1' && t.layer === 'F.Cu') && b.texts.some(t => t.text === 'Logo' && at(t.at, 21, -26)), 'Text auf einer Kupferlage ist Kupfer; Text einer Zeichnung sitzt relativ zu ihr')
ok(says(b, /1 Linie\(n\) und Text\(e\) .* „allen Lagen"/), 'Zeichnung auf allen Lagen wird gemeldet')

console.log('Kupferflächen')
const p1 = b.pours!.findIndex(p => p.layer === 'B.Cu'), p2 = b.pours!.findIndex(p => p.layer === 'In1.Cu'), z1 = b.zones.find(z => z.pour === p1)!, z2 = b.zones.find(z => z.pour === p2)
{ // gespeicherte Füllung: Umriss 37,8 × 11,8 als Strichmitte → 38 × 12 mm Kupfer; Loch r 1,9 → 1,8; Aussparung 9,6 × 3,7 (oben offen) → 9,4 × 3,7; Steg 0,4 breit ragt 0,2 + 0,2 hinein
  const soll = 38 * 12 - 0.043 * 0.2 ** 2 * 5 - Math.PI * 1.8 ** 2 - 9.4 * 3.7
  ok(near(area(z1), soll, 0.35), `gespeicherte Füllung samt Strichbreite: ${area(z1).toFixed(2)} mm² (erwartet ${soll.toFixed(2)})`)
}
ok(!z1.holes!.flat().some(h => pointInPoly(18, -9.35, h)) && z1.polys.some(p => pointInPoly(18, -9.35, p)) && !z1.polys.some(p => pointInPoly(18, -10.5, p)), 'Wärmesteg gehört zur Füllung')
ok(b.pours![p1].priority < b.pours![p2].priority, 'Rang: In PADS füllt die kleinere Zahl zuerst')
ok(near(b.pours![p1].clearance, 0.3) && near(b.pours![p1].edgeClearance, 0.3) && near(b.pours![p1].spokeWidth, 0.3) && near(b.pours![p1].minWidth, 0.2) && b.pours![p1].connect === 'relief', 'Abstände, Stege und Mindestbreite der Fläche aus den Regeln')
ok(near(b.pours![p1].netClearance?.[net('NETZ_D')], 0.6), 'Regel Klasse gegen Klasse gilt für die Fläche')
ok(!!z2 && area(z2) > 700 && says(b, /1 Kupferfläche\(n\) stehen ohne Füllung/), `Fläche ohne gespeicherte Füllung wird gefüllt und gemeldet (${z2 ? area(z2).toFixed(0) : 0} mm²)`)
ok(!!z2 && !z2.polys.some((p, i) => pointInPoly(16, -10, p) && !z2.holes![i].some(h => pointInPoly(16, -10, h))), 'fremdes Via bleibt darin frei')

console.log('Regeln')
const r = b.rules!
ok(near(r.clearance, 0.2) && near(r.trackWidth, 0.15) && r.origin === 'aus der PADS-Datei', 'Grundregel')
ok(r.classes?.some(c => near(c.clearance, 0.3) && near(c.trackWidth, 0.2) && c.nets.includes('VCC') && c.nets.includes('GND')) === true && r.classes?.some(c => near(c.clearance, 0.25) && c.nets.join() === 'NETZ_D') === true, 'Netzklasse und Regel für ein einzelnes Netz')
ok(r.diffPairs?.length === 1 && near(r.diffPairs[0].gap, 0.18) && near(r.diffPairs[0].width, 0.22), 'Differenzpaar mit Abstand und Breite')
ok(says(b, /1 Abstandsregel\(n\) .* „LEISTUNG" gegen „SIGNALE" 0,6 mm/), 'Regel zwischen zwei Klassen wird genannt')
ok(says(b, /1 Bauteil\(e\) sind in PADS gegen Verschieben gesperrt/), 'gesperrtes Bauteil wird genannt')
ok(!says(b, /nicht lesbar|kennt BoardLab nicht/), 'nichts blieb unlesbar')

console.log('Maßeinheiten und Dateiversionen')
/** Kurzfassung aller Maße, die in jeder Schreibweise gleich sein müssen */
const digest = (x: Board): number[] => [
  x.thickness, x.bbox.minX, x.bbox.minY, x.bbox.maxX, x.bbox.maxY, ...x.outline.flatMap(l => [polyArea(l)]),
  ...x.footprints.flatMap((f: Footprint) => [f.at.x, f.at.y, f.rot, f.height ?? 0, ...f.pads.flatMap(p => [p.at.x, p.at.y, p.size.x, p.size.y, p.drill?.d ?? 0, p.drill?.w ?? 0, p.maskGrow ?? 0, p.pasteMargin ?? 0]), ...f.texts.flatMap(t => [t.at.x, t.at.y, t.rot, t.size])]),
  ...x.tracks.flatMap(t => [t.a.x, t.a.y, t.b.x, t.b.y, t.w]), ...x.vias.flatMap(v => [v.at.x, v.at.y, v.d, v.drill]), ...x.texts.flatMap(t => [t.at.x, t.at.y, t.size, t.thickness]),
  ...(x.pours ?? []).flatMap(p => [polyArea(p.outline), p.clearance, p.edgeClearance, p.minWidth, p.spokeWidth, p.priority]), x.rules?.clearance ?? 0, x.rules?.trackWidth ?? 0
]
const ref = digest(b)
const same = (x: Board, e = 1.5e-3) => { const q = digest(x); return q.length === ref.length && q.every((v, i) => Math.abs(v - ref[i]) < (Math.abs(ref[i]) > 50 ? 0.05 : e)) }
for (const unit of ['MILS', 'INCHES', 'METRIC'] as const) for (const decal of ['I', 'M'] as const) ok(same(importPads(board({ unit, decal }), 'x')), `${unit}, Bauformen in ${decal === 'I' ? (unit === 'INCHES' ? 'Zoll' : 'mil') : 'mm'}: dieselben Maße`)
ok(same(importPads(board({ version: '10.0', tail: '-250L-CP1252' }), 'x')), 'Version 10 mit Zusätzen im Kopf')
for (const v of ['9.0', '2007.0', '2005.0', '5.0']) {
  const x = importPads(board({ version: v, unit: 'MILS' }), 'x')
  ok(x.footprints.length === b.footprints.length && x.tracks.length === b.tracks.length && x.vias.length === 2 && !says(x, /nicht lesbar/) && at(pad(x, 'D1', 'K')?.at, 10.5, -21) && x.texts.some(t => t.text === 'Muster 1') && (v === '9.0' ? pad(x, 'R1', '1')!.shape === 'roundrect' : pad(x, 'R1', '1')!.shape === 'rect'), `Version ${v}: andere Spalten, gleiche Platine`)
}

ok(says(importPads(board({ version: '4.0', unit: 'MILS' }), 'x'), /aus PADS 4\. Geprüft ist der Import ab Version 5/) && !says(b, /Geprüft ist/), 'ältere Version als geprüft: Hinweis')

console.log('Dateien ohne Lagentabelle und mit Lücken')
const bare = (body: string[], unit: Unit = 'METRIC') => [`!PADS-POWERPCB-V2005.0-${unit}! X`, '*PCB*', 'MAXIMUMLAYER 2', ...body, '*END*', ''].join('\n')
const rand = ['*LINES*', 'U BOARD 0 0 1 0', 'CLOSED 5 0.1 0', '0 0', '20 0', '20 10', '0 10', '0 0', '']
const RD = ['*PARTDECAL*', 'R M 0 0 1 2 1 0 0', 'OPEN 2 0.15 10', '-1 1', '1 1', 'T-0.75 0 -0.75 0 1', 'T0.75 0 0.75 0 2', 'PAD 0 3', '-2 0.8 S', '-1 0 R', '0 0 R', '', '*PARTTYPE*', 'R R UND 0 0 0 0 Y', '']
{
  const lab = (level: number, m: string) => [`VALUE 0 1.5 0 ${level} 1 0.1 ${m} CENTER CENTER`, 'Regular <Romansim Stroke Font>', 'Ref.Des.']
  const x = importPads(bare([...rand, ...RD, '*PART*', 'R1 R 5 5 0 U N 0 -1 0 -1 1', ...lab(10, 'N'), 'R2 R 12 5 0 U M 0 -1 0 -1 1', ...lab(11, 'M'), '']), 'x')
  ok(x.copperLayers.length === 2 && fp(x, 'R1').texts[0]?.layer === 'F.SilkS' && fp(x, 'R2').texts[0]?.layer === 'B.SilkS' && says(x, /Lagen 10 und 11 gelten als Bestückungsdruck oben und unten/), 'ohne Lagentabelle: Druck dort, wo die Bezeichner stehen – mit Hinweis')
  ok(fp(x, 'R1').graphics.some(g => g.layer === 'F.SilkS') && fp(x, 'R2').graphics.some(g => g.layer === 'B.SilkS') && says(x, /keine Dicke für den Lagenaufbau/), 'Konturen folgen der Seite; fehlende Dicke wird genannt')
}
{
  const x = importPads(bare([...rand, ...RD, '*PART*', 'R{1-3} R 5 5 0 U N 0 -1 0 -1 0', 'U9 FEHLT 12 5 0 U N 0 -1 0 -1 0', 'Unsinn', '', '*VIA*', 'V 0.3 3', '-2 0.6 R', '-1 0.6 R', '0 0.6 R', '', '*ROUTE*', '*SIG* N1', 'R1.2 U9.1', '5.75 5 1 0.2 1792', '8 5 1 0.2 1792 GIBTSNICHT', '9 5 2 0.2 1792', '10 5 65 0.2 1792', '', 'R1.1 R2.1', '4.25 5 0 0.2 1792 V', '3 7 1 0.2 1792', '4.25 7 65 0.2 1792', '', '*SIG* LEER', '*JUMPER*', 'JMP1 VX 0 0 0 0 N', '', '*TESTPOINT*', 'VIA 1 1 0', '', '*GEHEIM*', 'eins', 'zwei']), 'x')
  ok(['R1', 'R2', 'R3'].every(n => !!fp(x, n)) && says(x, /1 Bauteil\(e\) haben keine Bauform .*U9/), 'Bauteilreihe R{1-3}; fehlende Bauform wird genannt')
  ok(says(x, /1 Via\(s\) vom Typ „GIBTSNICHT" fehlen/) && says(x, /An 1 Stelle\(n\) wechselt eine Leiterbahn die Lage/), 'Via ohne Beschreibung und Lagenwechsel ohne Via werden gemeldet')
  ok(says(x, /Zu 1 Netz\(en\) nennt die Datei Leiterbahn-Einträge ohne Anschlüsse: LEER/) && !says(b, /ohne Anschlüsse/), 'Netz ohne Verbindungen wird genannt')
  ok(x.vias.length === 1 && at(x.vias[0].at, 3, -7), 'Via am Pin vor einer offenen Strecke gehört an deren Ende')
  ok(says(x, /\*GEHEIM\* kennt BoardLab nicht/) && says(x, /1 Zeile\(n\) im Abschnitt \*PART\* sind nicht lesbar \(die erste ist Zeile \d+\)/) && says(x, /1 Drahtbrücke\(n\)/) && says(x, /1 × Kennzeichnung\(en\) als Testpunkt/), 'unbekannter Abschnitt, unlesbare Zeile, Drahtbrücke und Testpunkt werden gezählt')
}
{
  const x = importPads(bare([...RD, '*PART*', 'R1 R 5 5 0 U N 0 -1 0 -1 0', '']), 'x')
  ok(says(x, /Kein Platinenumriss/) && near(x.bbox.maxX - x.bbox.minX, 2.3 + 4), 'ohne Umriss: Rechteck um alle Pads, mit Hinweis')
  ok(says(importPads(board().split('\n').slice(0, -60).join('\n'), 'x'), /fehlt die Schlusszeile \*END\*/) && !says(b, /Schlusszeile/), 'abgeschnittene Datei wird bemerkt')
  ok(/nichts darzustellen/.test(fails(() => importPads(bare(['*PARTTYPE*', '']), 'x'))), 'leere Datei wird abgelehnt')
}
{ // Der Abstand zwischen SMD-Pads (0,05 mm) darf nicht zur Grundregel für Leiterbahnen werden
  const tr = (y: number) => [`5 ${y} 1 0.2 1792`, `15 ${y} 65 0.2 1792`, ''], w = new Writer({ unit: 'METRIC', version: '9.5' })
  const file = (gap: number) => bare([...rand, ...RD, '*PART*', 'R1 R 5.75 5 0 U N 0 -1 0 -1 0', 'R2 R 15.75 5 0 U N 0 -1 0 -1 0', '', '*ROUTE*', '*SIGNAL* A', 'R1.1 R2.1', ...tr(5), '*SIGNAL* B', 'R1.2 R2.2', ...tr(5 + 0.2 + gap), '*MISC*', block('RULES_SECTION METRIC', [block('DESIGN', [ruleSet(w, 1, [], [], 0.2, { own: { SMD_TO_SMD: 0.05, SMD_TO_PAD: 0.05 } })])])])
  const x = importPads(file(0.1), 'x'), bad = (q: Board) => runDrc(q).violations.filter(v => v.kind === 'clearance' && v.severity === 'error' && /Leiterbahn A ↔ Leiterbahn B/.test(v.text)).length
  ok(near(x.rules?.clearance, 0.2) && bad(x) === 1 && bad(importPads(file(0.21), 'x')) === 0 && says(x, /erlaubt die Datei 0,05 mm.*mindestens 0,2 mm/), 'kleiner Abstand für SMD-Pads: zu enge Leiterbahnen fallen trotzdem auf')
}
{ // Bohrung mit angehängten Langloch-Spalten: Länge 0 heißt rund, nicht „Bohrung 0 mm"
  const dec = (slot: string) => ['*PARTDECAL*', 'J M 0 0 0 2 1 0 0', 'T-2 0 -2 0 1', 'T2 0 2 0 2', 'PAD 0 3', `-2 2 R 1 P ${slot}`, '-1 2 R', '0 2 R', '', '*PARTTYPE*', 'J J UND 0 0 0 0 Y', '', '*PART*', 'J1 J 8 5 0 U N 0 -1 0 -1 0', 'J2 J 40 5 0 U N 0 -1 0 -1 0', '']
  const x = importPads(bare([...rand, ...dec('0 0 0')]), 'x'), y = importPads(bare([...rand, ...dec('0 2.4 0')]), 'x'), d = pad(x, 'J1', '1')?.drill, e = pad(y, 'J1', '1')?.drill
  ok(near(d?.d, 1) && d?.w === undefined && near(e?.d, 2.4) && near(e?.w, 1), 'Langloch der Länge 0 ist eine runde Bohrung')
  ok(says(x, /^1 von 2 Bauteilen liegt vollständig neben der Platine \(J2\)/), 'Bauteil neben der Platine wird genannt')
}
{ // Kupfer ohne Netz über beiden Pads eines Teils: gewollte Netzbrücke. Dasselbe Kupfer über einem dritten Netz bleibt ein Kurzschluss.
  const file = (part: string[] = [], net: string[] = []) => bare([...rand, 'K COPPER 0 0 1 0', 'COPCLS 5 0.1 1', '3.5 4.4', '6.5 4.4', '6.5 5.6', '3.5 5.6', '3.5 4.4', '', ...RD, '*PART*', 'R1 R 5 5 0 U N 0 -1 0 -1 0', 'R2 R 12 5 0 U N 0 -1 0 -1 0', ...part, '', '*ROUTE*', '*SIGNAL* N1', 'R1.1 R2.1', '4.25 5 0 0.2 1792', '11.25 5 65 0.2 1792', '', '*SIGNAL* N2', 'R1.2 R2.2', '5.75 5 0 0.2 1792', '12.75 5 65 0.2 1792', '', ...net])
  const shorts = (q: Board) => runDrc(q).violations.filter(v => v.kind === 'short').length, x = importPads(file(), 'x'), y = importPads(file(['R3 R 5.75 5 0 U N 0 -1 0 -1 0'], ['*SIGNAL* N3', 'R3.1 R2.9', '5 5 0 0.2 1792', '12 5 65 0.2 1792', '']), 'x')
  ok(fp(x, 'R1').netTie === true && !x.zones.length && fp(x, 'R1').graphics.some(g => g.layer === 'F.Cu' && g.shape.t === 'poly') && says(x, /dem Bauteil R1 mehrere Netze/) && !shorts(x), 'Netzbrücke: Kupfer ohne Netz verbindet zwei Netze mit Absicht')
  ok(!fp(y, 'R1').netTie && y.zones.length === 1 && shorts(y) > 0 && !says(y, /Netzbrücke/), 'liegt ein drittes Netz auf demselben Kupfer, bleibt es ein Kurzschluss')
}
{ // Zeichensatz: Die Datei kommt als Latin-1 herein, der Kopf nennt Windows-1250
  const s = String.fromCharCode(...[0x9a, 0x74, 0x61, 0xf2]) // „štaň"
  const x = importPads(bare([...rand, '*TEXT*', '2 2 0 26 1 0.1 N LEFT DOWN', 'Regular Arial', s, '']).replace('-METRIC!', '-METRIC-CP1250!'), 'x')
  ok(x.texts[0]?.text === 'štaň', 'Zeichensatz aus dem Kopf (Windows-1250)')
  const y = importPads(bare([...rand, '*TEXT*', '2 2 0 26 1 0.1 N LEFT DOWN', 'Regular Arial', String.fromCharCode(...new TextEncoder().encode('Prüfgerät')), '']), 'x')
  ok(y.texts[0]?.text === 'Prüfgerät', 'UTF-8 wird erkannt')
}

console.log('Fertigungsausgaben, Versorgungslagen und Aufbau')
{
  const w = new Writer({ unit: 'METRIC', version: '9.5' }), N = Array(6).fill('None'), at1 = (on: number[]) => N.map((x, i) => on.includes(i) ? 'Black' : x).join(' ')
  /** Fertigungsausgabe über die Lagen ls; die Zahlen nennen die Spalten, die gezeichnet werden */
  const cam = (name: string, type: string, fab: number, ls: number[], o: { pads?: number[]; vias?: number[]; lines?: number[]; text?: number[]; ref?: number[]; outline?: number[]; grow?: number; skip?: string } = {}) => block('CAM_DOC_NAME ' + name, [
    `DOC_PLOT_TYPE ${type}`, `DOC_LAYER_NUMBERS ${[...ls, ...Array(6 - ls.length).fill(0)].join(' ')}`, `DOC_FABRICATION_LAYER_NUMBER ${fab}`, `DOC_OUTLINES ${o.outline ? (ls[0] === 1 ? 'Black None' : 'None Black') : 'None None'}`, `DOC_REFDES ${at1(o.ref ?? [])}`, `DOC_PARTTYPES ${at1([])}`, `DOC_ATTRIBUTES ${at1([])}`,
    `DOC_OUTLINE_LAYERS ${N.map((_, i) => o.outline?.includes(i) ? 'Y' : 'N').join(' ')}`, `DOC_PADS ${at1(o.pads ?? [])}`, `DOC_VIAS ${at1(o.vias ?? [])}`, `DOC_COPPER ${at1([1])}`, `DOC_LINES ${at1(o.lines ?? [])}`, `DOC_TEXT ${at1(o.text ?? [])}`, `DOC_PAD_OVERSIZE ${Math.round((o.grow ?? 0) * 1.5e6)}`, `DOC_SUPRESS_PREFIXES "${o.skip ?? ''}"`
  ])
  const src = [
    w.head(), '*PCB*', 'MAXIMUMLAYER 4', 'THERLINEWID 0.3', '', '*LINES*', 'U BOARD 0 0 1 0', w.piece('CLOSED', 0.1, 0, box(0, 0, 20, 12)), '', 'STRICH LINES 0 0 2 0', w.piece('OPEN', 0.2, 40, [[2, 10], [6, 10]]), w.piece('OPEN', 0.2, 4, [[2, 11], [6, 11]]), '',
    '*VIA*', 'V 0.3 5', '-2 0.6 R', '-1 0.6 R', '0 0.6 R', '-1 1.1 RA', '-1 0.7 RT 0.9 0 0.25 4', '', '*PARTDECAL*', 'R M 0 0 2 2 1 0 1', w.piece('CLOSED', 0.15, 1, box(-1.4, -0.7, 1.4, 0.7)), w.piece('OPEN', 0.15, 26, [[-1, 1], [1, 1]]), w.text(0, 1.6, 0, 1, 1, 0.1, 'N', 'Ref.Des.', { pre: 'VALUE' }),
    'T-0.75 0 -0.75 0 1', 'T0.75 0 0.75 0 2', 'PAD 0 3', '-2 0.8 S 0', '-1 0 R', '0 0 R', '', '*PARTTYPE*', 'R R UND 0 0 0 0 Y', '', '*PART*', 'R1 R 5 5 0.000 U N 0 -1 0 -1 0', 'C1 R 12 5 0.000 U N 0 -1 0 -1 0', '',
    '*ROUTE*', '*SIGNAL* GND 0 -2', 'R1.2 C1.1', '5.75 5 1 0.3 1792', '8 5 1 0.3 1792 V', '11.25 5 65 0.3 1792', '', '*SIGNAL* SIG 0 -2', 'R1.1 C1.2', '4.25 5 1 0.3 1792', '4.25 3 1 0.3 1792 V', '12.75 3 1 0.3 1792', '12.75 5 65 0.3 1792', '',
    '*MISC*', layerTable(w, 4, 0.254, { plane: { 2: ['GND'] } }), block('CAM_SECTION PARENT', [block('CAM_DOC_LIST PARENT', [
      cam('Druck', 'Silkscreen', 26, [1, 26, 40], { ref: [0], outline: [1], lines: [2], skip: 'C' }), cam('Lack', 'Solder_Mask', 21, [1, 21], { pads: [0], vias: [0], grow: 0.1 }), cam('LackU', 'Solder_Mask', 28, [4, 28], { pads: [0], grow: 0.1 }), cam('Lage4', 'Routing', 4, [4], { pads: [0] })
    ])]), '', '*END*'
  ].join('\n')
  const x = importPads(src, 'x'), rf = fp(x, 'R1')
  ok(near(x.maskExpansion, 0.05) && pad(x, 'R1', '1')!.maskGrow === undefined, 'Lack: „Pads vergrößern um 0,1" heißt 0,05 mm je Seite')
  ok(x.vias.every(v => v.tentTop === false && v.tentBottom === undefined), 'Vias sind nur dort offen, wo die Ausgabe sie zeichnet')
  ok(rf.graphics.filter(g => g.layer === 'F.SilkS').length === 1 && rf.graphics.some(g => g.layer === 'F.Fab'), 'Druck zeigt genau die Konturlagen der Ausgabe')
  ok(rf.texts.some(t => t.text === 'R1' && t.layer === 'F.SilkS') && fp(x, 'C1').texts.some(t => t.text === 'C1' && t.layer === 'F.Fab'), 'unterdrückte Bezeichner (C…) stehen nicht auf dem Druck')
  ok(x.graphics.some(g => g.layer === 'F.SilkS' && near(g.shape.t === 'line' ? g.shape.a.y : 0, -10)) && !x.graphics.some(g => g.layer === 'B.Cu'), 'freie Lage wird gedruckt, wenn die Ausgabe es sagt; Linien, die beim Kupfer fehlen, sind kein Kupfer')
  ok(says(x, /Vorgabewerten/) && near(x.thickness, 1.6) && !x.stackup, 'unveränderter Vorgabe-Aufbau (10 mil) wird nicht als echt ausgegeben')
  const pl = x.zones.find(z => z.layer === 'In1.Cu'), vs = x.vias.find(v => x.nets[v.net] === 'SIG')!
  ok(!!pl && x.nets[pl.net] === 'GND' && says(x, /1 Versorgungslage\(n\)/) && pl.holes!.flat().some(h => pointInPoly(vs.at.x, vs.at.y, h)), 'Versorgungslage aus dem Negativ gefüllt, fremdes Via frei')
  ok(!checkLayout(x, 0.03).clashes.some(c => c.short), 'ohne Kurzschluss')
}

console.log('Kupfer zusammenfassen')
{
  const t = (ax: number, ay: number, bx: number, by: number, w = 0.2, n = 1, layer = 'F.Cu') => ({ layer, a: { x: ax, y: ay }, b: { x: bx, y: by }, w, net: n })
  const L = (l: { a: Vec2; b: Vec2 }[]) => l.reduce((s, q) => s + Math.hypot(q.a.x - q.b.x, q.a.y - q.b.y), 0)
  const m = mergeTracks([t(0, 0, 10, 0), t(10, 0, 0, 0), t(4, 0, 12, 0, 0.4), t(0, 0, 10, 0, 0.2, 2), t(0, 0, 10, 0, 0.2, 1, 'B.Cu')])
  const one = m.filter(q => q.net === 1 && q.layer === 'F.Cu')
  ok(near(L(one), 12) && near(L(one.filter(q => q.w === 0.4)), 8) && near(L(m), 32), 'Überlappung einmal, das breitere Stück gilt; andere Netze und Lagen bleiben')
  const d = mergeTracks([t(0, 0, 5, 5), t(2, 2, 8, 8), t(0, 1, 5, 6)])
  ok(near(L(d), Math.hypot(8, 8) + Math.hypot(5, 5)), 'auch schräg; parallele Züge bleiben getrennt')
  const a = pouredAreas({ loop: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], w: 0.2 }, [{ loop: [{ x: 2, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }, { x: 2, y: 4 }], w: 0.2 }])
  ok(a.length === 1 && a[0].holes.length === 1 && near(Math.abs(polyArea(a[0].outer)), 10.2 ** 2, 0.02) && near(Math.abs(polyArea(a[0].holes[0])), 1.8 ** 2, 0.02), 'Strichbreite: Rand außen dazu, Aussparung kleiner')
}

console.log('Weiterverarbeitung')
const back = loadProject(saveProject(b))
ok(back.footprints.length === b.footprints.length && back.source === 'pads' && back.zones.length === b.zones.length, 'als BoardLab-Projekt gespeichert und wieder geöffnet')
const drc = runDrc(b)
ok(Number.isFinite(drc.errors) && !drc.violations.some(v => /NaN|undefined/.test(v.text)), `Regelprüfung läuft durch (${drc.errors} Fehler, ${drc.warnings} Hinweise)`)

{ // Leiterbahn und Via mit unbrauchbaren Zahlen
  const file = (x: string, w = '0.2') => bare([...rand, ...RD, '*PART*', 'R1 R 5.75 5 0 U N 0 -1 0 -1 0', 'R2 R 15.75 5 0 U N 0 -1 0 -1 0', '', '*ROUTE*', '*SIGNAL* A', 'R1.1 R2.1', '5 5 1 0.2 1792', '15 5 65 0.2 1792', '', '*SIGNAL* B', 'R1.2 R2.2', `6.5 5 1 ${w} 1792`, `${x} 8 1 0.2 1792`, '16.5 5 65 0.2 1792', ''])
  const read = (s: string) => importBoard('x.asc', new TextEncoder().encode(s)), hint = (q: Board) => q.warnings.filter(v => /^Unbrauchbare Maße/.test(v)).join(), good = read(file('10'))
  ok(good.tracks.length === 3 && !hint(good), 'gesunde Datei ohne Hinweis')
  ok(['1000000000', '1e300', '1e400'].every(v => { const q = read(file(v)); return q.tracks.length === 1 && /2 Leiterbahn\(en\)/.test(hint(q)) && q.bbox.maxX < 100 }) && /1 Leiterbahn/.test(hint(read(file('10', '1e400')))), 'Leiterbahnen weiter als 100 m oder ohne brauchbare Breite: weggelassen und genannt')
}

console.log(failed ? `\n${failed} FEHLER` : '\nAlles in Ordnung')
process.exit(failed ? 1 : 0)
