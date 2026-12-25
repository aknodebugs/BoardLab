// Bauteile, die ineinander stehen:  npx tsx tests/bauteilkollision.ts
// Überlappt nur der Platzbedarf, bleibt es eine Warnung. Stecken zwei SMD-Körper ineinander oder liegt einer auf fremden Pads, ist es ein Fehler.
import { runDrc } from '../src/core/drc'
import type { Board, Footprint, Pad, Vec2 } from '../src/core/model'
import { emptyBoard } from '../src/core/schematic/toBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
/** Chip 0805: Körper 2,0 × 1,25 mm, Pads 1,0 × 1,45 mm bei ±0,95 mm, Platzbedarf 3,4 × 2,0 mm */
function chip(ref: string, x: number, y: number, net: number, o: Partial<Footprint> & { tht?: boolean; fab?: boolean } = {}): Footprint {
  const box = (layer: string, w: number, h: number) => ({ layer, width: 0.1, shape: { t: 'poly', pts: [[-w, -h], [w, -h], [w, h], [-w, h], [-w, -h]].map(([a, b]): Vec2 => ({ x: x + a / 2, y: y + b / 2 })), fill: false } })
  const pads = [-0.95, 0.95].map((d, i): Pad => ({ num: String(i + 1), type: o.tht ? 'thru' : 'smd', shape: 'rect', at: { x: x + d, y }, local: { x: d, y: 0 }, rot: 0, size: { x: 1, y: 1.45 }, rratio: 0, ...(o.tht ? { drill: { d: 0.4 } } : {}), layers: o.side === 'bottom' ? ['B.Cu', 'B.Mask', 'B.Paste'] : ['F.Cu', 'F.Mask', 'F.Paste'], net: net + i }) as unknown as Pad)
  const s = o.side === 'bottom' ? 'B' : 'F'
  return { ref, value: '100nF', lib: 'Capacitor_SMD:C_0805_2012Metric', at: { x, y }, rot: 0, side: 'top', pads, graphics: [box(`${s}.CrtYd`, 3.4, 2), ...(o.fab === false ? [] : [box(`${s}.Fab`, 2, 1.25)])], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: !!o.tht, ...o } as unknown as Footprint
}
function hits(...parts: Footprint[]): string[] {
  const b: Board = emptyBoard('t', 40, 30); b.nets = ['', 'A', 'B', 'C', 'D']; b.footprints = parts
  return runDrc(b).violations.filter(v => v.kind === 'overlap').map(v => `${v.severity}: ${v.text}`)
}
const one = (l: string[], re: RegExp, msg: string) => ok(l.length === 1 && re.test(l[0]), `${msg}: ${l.join(' | ') || 'nichts'}`)

ok(!hits(chip('C1', 10, 10, 1), chip('C2', 10, 12.1, 3)).length, 'mit Abstand: keine Meldung')
one(hits(chip('C1', 10, 10, 1), chip('C2', 10, 11.7, 3)), /^warn: .*Platzbedarf überlappt um 0,3 mm/, 'nur der Platzbedarf überlappt')
one(hits(chip('C1', 10, 10, 1), chip('C2', 10, 10.8, 3)), /^error: C1.* und C2.*stecken 0,45 mm ineinander|^error: .*auf Pads/, 'Körper ineinander')
one(hits(chip('C1', 10, 10, 1), chip('C2', 12.1, 10, 3)), /^error: .*Ein Körper liegt 0,35 mm weit auf Pads/, 'Körper auf fremden Pads')
one(hits(chip('C1', 10, 10, 1), chip('C2', 10, 10.8, 3, { dnp: true })), /^warn/, 'eines davon nicht bestückt: Warnung')
one(hits(chip('C1', 10, 10, 1), chip('C2', 10, 10.8, 3, { fab: false })), /^warn/, 'Körper nicht gezeichnet: Warnung, kein Fehler auf Verdacht')
one(hits(chip('C1', 10, 10, 1), chip('C2', 10, 10.8, 3, { tht: true })), /^warn/, 'bedrahtetes Teil über einem Chip: Warnung')
one(hits(chip('C1', 10, 10, 1), chip('SH1', 10, 10.8, 3, { lib: 'RF_Shielding:Shield_Can' })), /^warn/, 'Abschirmhaube: Warnung')
ok(!hits(chip('C1', 10, 10, 1), chip('C2', 10, 10.8, 3, { side: 'bottom' })).length, 'auf verschiedenen Seiten: keine Meldung')

if (failed) { console.log(`\n${failed} fehlgeschlagen`); process.exit(1) }
console.log('\nalles in Ordnung')
