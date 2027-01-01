// Beschädigte Projektdatei: Jedes Feld einer reich gefüllten Platine wird der Reihe nach leer, falsch oder unsinnig. Danach müssen
// Einlesen, 3D-Ansicht, Layoutansicht und Prüfungen durchlaufen – sonst stünde statt der Platine nur die Absturzseite da.
// Jedes Feld bekommt null, die leere Liste und reihum einen weiteren Wert; mit „alles" jeden (rund 5 Minuten).
//   npx tsx tests/kaputteDatei.ts [Feld | alles]
import { fakePage } from './fixtures/webgl'
const page = fakePage(600, 400)
import { drawnParts, printedOnly } from '../src/core/drawnParts'
import { runDrc } from '../src/core/drc'
import { loadProject, saveProject } from '../src/core/edit/project'
import { planModels, withBodies } from '../src/core/library/partModels'
import { modelJudge } from '../src/core/library/modelCheck'
import { specOf } from '../src/core/library/modelSpec'
import type { Board, Footprint, Pad } from '../src/core/model'
import { classify } from '../src/core/packages'
import { normalizeCase } from '../src/core/case/types'
import { approvalsOf } from '../src/core/review/approvals'
import { sanitizeBench } from '../src/core/review/benchState'
import { designReview } from '../src/core/review/review'
import { defaultRules } from '../src/core/rules'
import { compareSchematicBoard } from '../src/core/schematic/compare'
import { buildNetlist } from '../src/core/schematic/schematic'
import { syncToBoard } from '../src/core/schematic/toBoard'
import { stackupOf } from '../src/core/stackup'
import { readInputs } from '../src/renderer/src/boardInputs'
import { modelSummary, standCount } from '../src/renderer/src/modelRows'
import { looseBodies } from '../src/renderer/src/three/bodies/loose'
import { silkArt } from '../src/renderer/src/three/art'
import { buildScene } from '../src/renderer/src/schematic/scene'

let bad = 0
const ok = (c: boolean, t: string) => { console.log(`  ${c ? 'ok ' : 'FEHLER'}  ${t}`); if (!c) bad++ }
const full = process.argv[2] === 'alles', only = full ? undefined : process.argv[2]

const P = (x: number, y: number) => ({ x, y }), sq = (x: number, y: number, r: number) => [P(x - r, y - r), P(x + r, y - r), P(x + r, y + r), P(x - r, y + r)]
const pad = (num: string, x: number, y: number, at = P(20, 20), o: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', rratio: 0.1, at: P(at.x + x, at.y + y), local: P(x, y), rot: 0, size: P(1, 1), layers: ['F.Cu', 'F.Mask', 'F.Paste'], net: 1, ...o } as Pad)
const part = (ref: string, lib: string, at: { x: number; y: number }, pads: Pad[], o: Partial<Footprint> = {}): Footprint => ({ ref, value: '10 k', lib, at, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...o })
const text = (t: string, x: number, y: number) => ({ layer: 'F.SilkS', text: t, at: P(x, y), rot: 0, size: 1, thickness: 0.15, mirror: false })
/** Platine, auf der jedes Feld vorkommt, das Ansicht und Prüfung lesen */
function rich(): Board {
  const ref = { path: '${KICAD8_3DMODEL_DIR}/X.3dshapes/T.step', offset: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number], rotate: [0, 0, 0] as [number, number, number] }
  return {
    name: 'Voll', source: 'easyeda', thickness: 1.6, copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'In1.Cu': 0.0175, 'In2.Cu': 0.0175, 'B.Cu': 0.035 }, maskExpansion: 0.05, look: { mask: 'green', finish: 'enig' },
    outline: [[P(0, 0), P(120, 0), P(120, 80), P(0, 80)], sq(100, 60, 3)], bbox: { minX: 0, minY: 0, maxX: 120, maxY: 80 }, nets: ['', 'VCC', 'GND'], warnings: [], edited: true,
    graphics: [{ layer: 'F.SilkS', shape: { t: 'poly', pts: Array.from({ length: 24 }, (_, i) => P(80 + 20 * Math.cos(i * Math.PI / 12), 30 + 20 * Math.sin(i * Math.PI / 12))), w: 0.2, fill: false } }, { layer: 'F.SilkS', shape: { t: 'arc', a: P(1, 1), m: P(2, 2), b: P(3, 1), w: 0.2 } }, { layer: 'B.SilkS', shape: { t: 'circle', c: P(5, 5), r: 2, w: 0.2, fill: false } }, { layer: 'F.SilkS', shape: { t: 'line', a: P(1, 5), b: P(9, 5), w: 0.12 }, logo: 'L' }],
    logos: { L: { src: 'data:image/png;base64,AA==', name: 'Logo', width: 10, rot: 0 } } as unknown as Board['logos'],
    texts: [text('L3  15 uH', 80, 25), text('2x T157-2, 25 Wdg.', 80, 35), text('STROMSCHIENE Cu 12 x 3', 50, 70)],
    tracks: [{ layer: 'F.Cu', a: P(21, 20), b: P(40, 20), w: 0.3, net: 1 }, { layer: 'B.Cu', a: P(10, 40), m: P(12, 42), b: P(14, 40), w: 0.3, net: 2 }],
    vias: [{ at: P(40, 20), d: 0.6, drill: 0.3, net: 1 }, { at: P(42, 24), d: 0.6, drill: 0.3, net: 2, span: ['F.Cu', 'In1.Cu'], bare: ['In1.Cu'] }],
    pours: [{ layer: 'B.Cu', outline: sq(60, 40, 35), net: 2, clearance: 0.2, minWidth: 0.2 } as never], zones: [{ layer: 'B.Cu', net: 2, polys: [sq(60, 40, 30)], holes: [[sq(60, 40, 5)]], filled: true, pour: 0 } as never],
    pourCutouts: [{ layer: 'F.Cu', poly: sq(20, 60, 5), bans: ['track', 'part'] }],
    freeBodies: [{ side: 'top', outline: sq(30, 50, 4), z0: 0, z1: 6, color: '#804020' }, { side: 'bottom', outline: sq(30, 60, 4), z0: 1, z1: 3, color: '#cccccc' }],
    rules: { ...defaultRules({ copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, vias: [], tracks: [], footprints: [], pours: [], zones: [], nets: [''] } as unknown as Board), classes: [{ name: 'Power', nets: ['VCC'], trackWidth: 0.5, current: 2 } as never], netCurrent: { VCC: 1 }, diffPairs: [{ name: 'D', p: 'VCC', n: 'GND' } as never], lengthGroups: [{ name: 'G', nets: ['VCC'] } as never] },
    netVolts: { VCC: { min: 3.2, nom: 3.3, max: 3.4, source: 'nutzer' } }, pairTargets: { D: { ohm: 90, tol: 0.1 } }, cplRot: { X: 90 }, cplZero: { 'C1|X': 90 }, stackup: { id: 'eigen', diel: [{ h: 0.2, er: 4.4, kind: 'prepreg', material: 'x' } as never] },
    params: [{ name: 'a', expr: '1+1', note: 'x' }], textVars: { A: 'b' }, titleBlock: { title: 'T', rev: '1', author: 'A', date: '2026-01-01' },
    sketches: { 'Edge.Cuts': { points: [{ id: 1, x: 0, y: 0 }, { id: 2, x: 5, y: 0 }], entities: [{ id: 3, t: 'line', a: 1, b: 2 }], constraints: [{ id: 4, t: 'horizontal', l: 3 }], next: 5 } } as unknown as Board['sketches'],
    case: normalizeCase(undefined), bench: { sources: { VCC: 3.3 }, loads: [{ net: 'VCC', amps: 0.1 } as never], ambient: 25 }, bringup: { status: { a: 'ok' }, notes: { a: 'x' }, at: 'x' } as unknown as Board['bringup'],
    checks: [{ id: 'c', q: 'v', target: { kind: 'net', net: 'VCC' }, nom: 3.3, tolPct: 5 } as never], waivers: [{ key: 'k', area: 'review', kind: 'x', objs: ['U1'], at: P(1, 1), title: 't', reason: 'r', date: '2026-01-01' } as never],
    judged: [{ id: 'U1.x', verdict: 'ok', reason: 'r', source: 's', date: '2026-01-01', print: 'p', refs: ['U1'] } as never], design: { wish: 'w', assumptions: ['a'], open: ['o'], unseen: ['a'], want: [{ key: 'k', n: 1 } as never] }, settled: [{ key: 'k', reason: 'r', text: 't', way: 'wish', marks: { a: 1 } }],
    approvals: { layout: { at: 1, parts: { Netze: { a: 'b' } } } } as unknown as Board['approvals'], inputs: { t: 1, v: { power: '{"U1":0.1}' }, g: 'x' }, fabCompare: { finish: 'enig', lead: 'std', assembly: true }, thermalMeasure: { points: [{ id: 'p', x: 1, y: 1, side: 'top', t: 40 } as never] },
    release: { rev: '1', date: '2026-01-01', parts: { U1: ['a', 'b', 'c', 'top', 1, 1, 0, 0] }, files: { a: 'b' }, facts: { a: 'b' } }, signoff: { by: 'A', items: [{ text: 't', at: 1, sum: 's', by: 'A' }] }, mates: [{ path: 'x', ref: 'XG1', otherRef: 'J1', mode: 'straight', map: { 1: '1' } }],
    schematic: {
      defs: { 'X:R': { name: 'R', extends: '', props: { Reference: 'R' }, units: 1, pins: [-2.54, 2.54].map((x, i) => ({ num: String(i + 1), name: 'P', type: 'passive', at: P(x, 0), rot: i * 180, len: 1.27, unit: 0, hidden: false })), shapes: [{ unit: 0, t: 'rect', a: P(-1, 1), b: P(1, -1), fill: 'none' }, { unit: 0, t: 'poly', pts: [P(0, 0), P(1, 1)], fill: 'none' }, { unit: 0, t: 'circle', c: P(0, 0), r: 0.5, fill: 'none' }, { unit: 0, t: 'text', at: P(0, 0), text: 'x', size: 1 }] } },
      symbols: ['R1', 'U1'].map((ref, i) => ({ def: 'X:R', ref, value: '1k', footprint: 'X:R', at: P(20 * i, 0), rot: 0, mirror: false, unit: 1, props: { LCSC: 'C1' }, place: { group: 'g', x: 1, y: 1, rot: 0 } })), wires: [{ a: P(2.54, 0), b: P(17.46, 0) }], labels: [{ at: P(5, 0), text: 'VCC' }], nc: [P(-2.54, 0)], sheets: [{ name: 'Blatt', x0: -10, y0: -10, x1: 60, y1: 40 }], notes: [{ at: P(0, 20), text: 'Hinweis', size: 1.5 }], footprints: { 'X:R': part('R', 'X:R', P(0, 0), [pad('1', -1, 0, P(0, 0)), pad('2', 1, 0, P(0, 0))]) }
    } as unknown as Board['schematic'],
    models3d: [{ key: 'k', name: 'teil.step', ref: 'U1', at: P(20, 20), rot: 0, rx: 0, ry: 0, rz: 0, dz: 0, side: 'top' }], stepData: { k: new Uint8Array([1, 2, 3]) },
    footprints: [
      part('U1', 'Eigen:SOIC-8_L5-W4-H1.8', P(20, 20), [pad('1', -2, 0), pad('2', 2, 0, P(20, 20), { net: 2, poly: sq(22, 20, 0.5), shape: 'custom', pasteMargin: 0, maskGrow: 0.05, clearance: 0.2 })], {
        descr: 'Baustein', height: 1.8, solids: [{ pts: sq(0, 0, 2), z0: 0, z1: 1.8, color: '#202020', opacity: 1 }], model3d: { id: 'a', title: 'SOIC-8_H1.8', size: [5, 4, 1.8], rotate: [0, 0, 90], offset: [0, 0, 0] }, found: { ...ref, src: 'easyeda' }, models: [ref],
        body: { sig: 'x', minX: -2, minY: -2, maxX: 2, maxY: 2, z0: 0, z1: 1.8 }, props: { LCSC: 'C1234', Height: '1.8mm', '3D Model Title': 'SOIC-8_H1.8' }, texts: [text('U1', 20, 17)], graphics: [{ layer: 'F.SilkS', shape: { t: 'line', a: P(18, 18), b: P(22, 18), w: 0.15 } }], localGraphics: [{ layer: 'F.SilkS', shape: { t: 'line', a: P(-2, -2), b: P(2, -2), w: 0.15 } }]
      }),
      ...[30, 70].map((x, i) => part(`XG${i + 1}`, 'Eigen:TH-4_L11.0-W11.0', P(x, 70), [[-4, -4], [4, -4], [4, 4], [-4, 4]].map(([dx, dy], k) => pad(String(k + 1), dx, dy, P(x, 70), { type: 'thru', shape: 'circle', size: P(2.6, 2.6), drill: { d: 1.6, w: 1.8, off: P(0, 0) }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] })), { props: { Height: '9.6mm' }, tht: true })),
      part('R1', 'Resistor_SMD:R_0603_1608Metric', P(10, 60), [pad('1', -0.8, 0, P(10, 60)), pad('2', 0.8, 0, P(10, 60), { net: 2 })], { side: 'bottom', rot: 90 })
    ]
  }
}

const { Viewer } = await import('../src/renderer/src/three/viewer')
/* eslint-disable @typescript-eslint/no-explicit-any */
const v: any = new Viewer(page.host), points = () => [Float32Array.from([0, 0, 0, 1, 1, 1, 2, 0, 1])]
/** Alles, was beim Öffnen läuft; die Entwurfsprüfung nur bei Angaben neben der Geometrie, sie dauert zu lange für jeden Punkt */
const STEPS: [string, (b: Board) => void][] = [
  ['Bauformen', b => { for (const f of b.footprints) { classify(f); specOf(f) } }],
  ['Druckteile', b => { printedOnly(b) }],
  ['3D-Körper', b => { looseBodies(b, drawnParts(b)) }],
  ['Modelle', b => { const p = planModels(b, () => true, undefined, modelJudge(points)); standCount(modelSummary(p, new Map(), new Map(), false, undefined, drawnParts(b))); withBodies(b, p, points, new Map()) }],
  ['Druckbild', b => { silkArt(b, 'top') ; silkArt(b, 'bottom') }],
  ['3D-Ansicht', b => { v.setBoard(b, { mask: 'green', finish: 'enig' }); v.setPrinted(drawnParts(b)); v.dirty = true; page.frame() }],
  ['Schaltplan', b => { if (!b.schematic) return; const nl = buildNetlist(b.schematic); buildScene(b.schematic, nl); compareSchematicBoard(b, b.schematic, nl); syncToBoard(structuredClone(b), nl, new Map(Object.entries(b.schematic.footprints ?? {}))) }],
  ['Regelprüfung', b => { runDrc(b) }],
  ['Gehäuse und Prüfstand', b => { normalizeCase(b.case); sanitizeBench(b.bench); approvalsOf(b); readInputs(b); stackupOf(b) }],
  ['Speichern', b => { loadProject(saveProject(b)) }]
]
// Meldungen der Zeichenbibliothek (keine Zahl als Lage) und abgebrochene Bauteile gelten auch als Fehler: Das Teil fehlt dann im Bild
let said = ''; for (const k of ['error', 'warn'] as const) console[k] = (...a: unknown[]) => { said ||= a.map(x => x instanceof Error ? x.message : typeof x === 'object' ? '' : String(x)).join(' ').slice(0, 120) }
const GEO = /^(outline|bbox|graphics|texts|tracks|vias|zones|pours|pourCutouts|freeBodies|models3d|footprints)\./
const run = (b: Board, path = ''): string => { for (const [n, f] of GEO.test(path) ? STEPS : [...STEPS, ['Entwurfsprüfung', x => { designReview(x) }] as (typeof STEPS)[number]]) { said = ''; try { f(b) } catch (e) { return `${n}: ${(e as Error).message}` } if (said) return `${n} meldet: ${said}` } return '' }

const good = JSON.parse(saveProject(rich())) as { board: Record<string, unknown> }
const BAD: [string, unknown][] = [['null', null], ['fehlt', undefined], ['leere Liste', []], ['leeres Objekt', {}], ['Text', 'x'], ['leerer Text', ''], ['0', 0], ['-5', -5], ['1e300', 1e300], ['Liste mit null', [null]], ['wahr', true]]
type Node = Record<string, unknown>
/** jeder Pfad einmal; von gleichartigen Listeneinträgen die ersten beiden, von Punktlisten der erste */
function paths(o: unknown, at: string[] = [], out: string[][] = []): string[][] {
  if (!o || typeof o !== 'object') return out
  const keys = Object.keys(o), few = Array.isArray(o) ? keys.slice(0, o.length && typeof o[0] === 'object' && 'x' in (o[0] as object ?? {}) ? 1 : at.at(-1) === 'graphics' || at.at(-1) === 'footprints' ? 4 : 2) : keys
  for (const k of few) { out.push([...at, k]); paths((o as Node)[k], [...at, k], out) }
  return out
}
console.log('Unversehrte Platine'); { const b = loadProject(JSON.stringify(good)), e = run(b); ok(!e && !b.warnings.length && drawnParts(b).length === 2 && b.freeBodies!.length === 2, `läuft durch, nichts geht verloren ${e}${b.warnings.join(' ')}`) }

console.log('Nur das kaputte Stück fällt weg')
{
  const hurt = (f: (b: any) => void): Board => { const d = structuredClone(good); f(d.board); return loadProject(JSON.stringify(d)) }, seen = (b: Board) => b.warnings.some(w => /unlesbar/.test(w))
  let b = hurt(x => { x.outline[0].splice(2, 0, null) }); ok(b.outline.length === 2 && b.outline[0].length === 4 && seen(b), 'ein Punkt des Umrisses: Umriss und Ausschnitt bleiben')
  b = hurt(x => { x.outline[1][0] = { x: 'a' } }); ok(b.outline.length === 2 && b.outline[1].length === 3 && seen(b), 'ein Punkt eines Ausschnitts: der Rest bleibt')
  b = hurt(x => { x.outline[1] = [null] }); ok(b.outline.length === 1 && b.outline[0].length === 4, 'ein ganzer Ausschnitt: der Umriss bleibt'); b = hurt(x => { x.outline[0] = [null] }); ok(!b.outline.length, 'ohne Umriss gilt kein Ausschnitt als Platine')
  b = hurt(x => { const s = x.footprints[0].solids; x.footprints[0].solids = [s[0], { ...s[0], pts: [] }, { ...s[0], z1: 9 }] }); ok(b.footprints[0].solids?.length === 2 && seen(b), 'ein Festkörper von dreien: zwei bleiben')
  b = hurt(x => { x.schematic.notes[0].size = 0 }); ok(b.schematic?.notes?.[0].text === 'Hinweis' && b.schematic.notes[0].size > 0, 'Notiz ohne Schriftgröße: Text bleibt')
  b = hurt(x => { x.schematic.symbols[0].props.Leistung = 0.25; x.footprints[0].props.Leistung = 0.25 }); ok(b.schematic?.symbols[0].props?.Leistung === '0.25' && b.footprints[0].props.Leistung === '0.25', 'Zahl statt Text in den Angaben: übernommen')
}
console.log('Ein Feld beschädigt')
const all = paths(good.board).filter(p => !only || p.join('.').startsWith(only)), wrong = new Map<string, string[]>(); let n = 0, refused = 0; const t0 = Date.now()
for (const [i, p] of all.entries()) for (const [k, [name, val]] of BAD.entries()) {
  if (!full && !only && k !== 0 && k !== 2 && k !== 3 + i % (BAD.length - 3)) continue
  const d = structuredClone(good); let o = d.board as Node
  for (const k of p.slice(0, -1)) o = o[k] as Node
  if (val === undefined) { if (Array.isArray(o)) continue; delete o[p.at(-1)!] } else o[p.at(-1)!] = val
  n++
  let b: Board; try { b = loadProject(JSON.stringify(d)) } catch (e) { if (/Projektdatei/.test((e as Error).message)) { refused++; continue } const k = `Einlesen: ${(e as Error).message}`; wrong.set(k, [...wrong.get(k) ?? [], `${p.join('.')} = ${name}`]); continue }
  const e = run(b, p.join('.')); if (e) wrong.set(e, [...wrong.get(e) ?? [], `${p.join('.')} = ${name}`])
}
for (const [e, l] of wrong) console.log(`       ${e} ← ${l.slice(0, 4).join(', ')}${l.length > 4 ? ` … (${l.length})` : ''}`)
ok(n > 1000 || !!only, `${n} beschädigte Dateien aus ${all.length} Feldern, ${refused} als unlesbar abgelehnt, ${Math.round((Date.now() - t0) / 1000)} s`)
ok(!wrong.size, 'keine davon bricht Einlesen, Ansicht oder Prüfung ab')
console.log(bad ? `${bad} FEHLER` : 'alles in Ordnung')
process.exit(bad ? 1 : 0)
