// STEP-Export: Datei mit OpenCascade (occt-import-js) wieder einlesen und Geometrie prüfen
//   npx tsx tests/step.ts [Platine] [--save]
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createRequire } from 'node:module'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { boardStep, modelPlacement, parseStepData, boardLoops, rotZYX, type StepInstance } from '../src/core/export/step'
import { kicadModelRel, kicadPlacements, KICAD_3D_DIR } from '../src/core/library/kicadLib'
import { easyedaPlacements, matchEasyedaModel } from '../src/core/library/online'
import { fitPads } from '../src/core/library/padFit'
import { transferModel } from '../src/core/library/modelChain'
import { flipFootprint, rotateFootprint } from '../src/core/edit/edit'
import { add, rotate, sideView } from '../src/core/geom'
import type { Board, Footprint, ModelRef, Pad, Vec2 } from '../src/core/model'
import { bodyPrisms } from '../src/core/partBody'
import { classify } from '../src/core/packages'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const require = createRequire(import.meta.url)
type Mesh = { name?: string; attributes: { position: { array: number[] } }; index: { array: number[] } }
const occt = await (require('occt-import-js') as () => Promise<{ ReadStepFile(d: Uint8Array, p: unknown): { success: boolean; meshes: Mesh[]; root: unknown } }>)()
const read = (text: string) => occt.ReadStepFile(new TextEncoder().encode(text), { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.002, angularDeflection: 0.3 })
const bbox = (ms: Mesh[]) => {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (const m of ms) { const p = m.attributes.position.array; for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], p[i + k]); b[k + 3] = Math.max(b[k + 3], p[i + k]) } }
  return b
}
/** Volumen eines geschlossenen Dreiecksnetzes (Divergenzsatz). */
const volume = (m: Mesh) => { const p = m.attributes.position.array, ix = m.index.array; let v = 0; for (let i = 0; i < ix.length; i += 3) { const [a, b, c] = [ix[i], ix[i + 1], ix[i + 2]].map(k => [p[3 * k], p[3 * k + 1], p[3 * k + 2]]); v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6 } return v }
const near = (a: number, b: number, tol = 0.05) => Math.abs(a - b) <= tol

console.log('Einfache Platine mit Bohrungen')
{
  const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "")
  (footprint "T:H" (layer "F.Cu") (at 10 10) (property "Reference" "H1") (property "Value" "M3") (attr through_hole)
    (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask")))
  (footprint "T:J" (layer "F.Cu") (at 30 10) (property "Reference" "J1") (property "Value" "X") (attr through_hole)
    (pad "1" thru_hole oval (at 0 0) (size 2 3) (drill oval 1 2) (layers "*.Cu" "*.Mask")))
  (gr_rect (start 0 0) (end 40 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts"))
  (gr_rect (start 18 4) (end 22 16) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  const b = importBoard('t.kicad_pcb', new TextEncoder().encode(pcb))
  const s = boardStep(b, { boxes: false })
  ok(s.holes === 3, `Löcher: Ausschnitt, Rundloch, Langloch (${s.holes})`)
  const r = read(s.text)
  ok(r.success && r.meshes.length === 1, 'OpenCascade liest die Datei: ein Körper')
  const bb = bbox(r.meshes)
  ok(near(bb[0], 0) && near(bb[3], 40) && near(bb[1], -20) && near(bb[4], 0) && near(bb[2], -1.6) && near(bb[5], 0), `Maße 40 × 20 × 1,6 mm, Oberseite bei z = 0 (${bb.map(v => v.toFixed(2)).join(' ')})`)
  const v = Math.abs(volume(r.meshes[0])), want = (800 - 48 - Math.PI * 1.6 * 1.6 - (Math.PI * 0.25 + 1 * 1)) * 1.6
  ok(Math.abs(v - want) / want < 0.01, `Volumen ${v.toFixed(1)} mm³ (erwartet ${want.toFixed(1)}): Löcher sind wirklich ausgespart`)
}

console.log('Langlöcher dicht am Rand und nebeneinander')
{
  // 3,5 × 1 mm längs mit 0,7 mm Steg zur Kante, zwei 3 × 1 mm mit 1,5 mm Steg, ein Rundloch 1,2 mm daneben, eins über den Rand
  const P = (n: string, x: number, y: number, dx: number, rot = 0) => `(pad "${n}" thru_hole oval (at ${x} ${y} ${rot}) (size ${dx + 0.6} 1.6) (drill oval ${dx} 1) (layers "*.Cu" "*.Mask"))`
  const pcb = (pads: string) => importBoard('t.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "")
  (footprint "T:J" (layer "F.Cu") (at 0 0) (property "Reference" "J1") (attr through_hole) ${pads}) (gr_rect (start 0 0) (end 40 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
  const s = boardStep(pcb(P('1', 20, 1.2, 3.5) + P('2', 20, 10, 3) + P('3', 20, 12.5, 3) + P('4', 32, 10, 3, 45) + '(pad "5" thru_hole circle (at 20 14.7) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))'), { boxes: false })
  ok(s.holes === 5 && !s.skipped.length, `alle ${s.holes} Löcher im Körper`)
  const r = read(s.text), slot = (l: number) => Math.PI * 0.25 + l - 1, v = Math.abs(volume(r.meshes[0])), want = (800 - slot(3.5) - 3 * slot(3) - Math.PI * 0.25) * 1.6
  ok(r.success && r.meshes.length === 1 && Math.abs(v - want) < 0.5, `Volumen ${v.toFixed(1)} mm³ (erwartet ${want.toFixed(1)})`)
  const bad = boardLoops(pcb(P('1', 20, 0.4, 3.5) + P('2', 20, 10, 3) + P('3', 20, 10.9, 3)))
  ok(bad.holes.length === 1 && bad.skipped === 2, 'Langloch über dem Rand und zwei ineinander: weiter ausgelassen')
}

console.log('Demo-Platine mit Ersatzkörpern')
const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
{
  const s = boardStep(demo)
  const r = read(s.text)
  const bodies = demo.footprints.reduce((n, f) => n + bodyPrisms(f, classify(f)).length, 0)
  ok(r.success && r.meshes.length === 1 + bodies && s.boxes > 10 && bodies >= s.boxes, `${s.boxes} Bauteile (${bodies} Körper) + Platine (${r.meshes.length} gelesen)`)
  const bb = bbox(r.meshes.filter(m => { const x = bbox([m]); return near(x[2], -demo.thickness) && near(x[5], 0) && x[3] - x[0] > 20 }))
  ok(near(bb[0], demo.bbox.minX, 0.2) && near(bb[3], demo.bbox.maxX, 0.2) && near(-bb[4], demo.bbox.minY, 0.2), 'Lage stimmt mit der Platine überein (y gespiegelt)')
  const all = bbox(r.meshes)
  ok(all[5] > 1, `Bauteile stehen auf der Oberseite (höchstes ${all[5].toFixed(1)} mm)`)
  const loops = boardLoops(demo)
  ok(loops.skipped === 0, 'keine Bohrung musste entfallen')
}

console.log('Echte Modelle sitzen auf Ober- und Unterseite richtig herum')
{
  // Unsymmetrische Bauform (Draufsicht, y nach unten); das Modell trägt je einen Punkt genau über jedem Pad
  const lib: [string, number, number][] = [['1', -1.5, -2], ['2', -1.5, 1], ['3', 2, 0.5]]
  const pad = (num: string, v: Vec2): Pad => ({ num, type: 'smd', shape: 'rect', at: v, local: v, rot: 0, rratio: 0, size: { x: 0.6, y: 0.4 }, layers: ['F.Cu'], net: 0 })
  const part = (side: 'top' | 'bottom', rot: number, m: ModelRef, view: (v: Vec2) => Vec2 = v => v): Footprint => {
    const f: Footprint = { ref: 'U1', value: '', lib: 'T:X', at: { x: 30, y: 12 }, rot, side, pads: [], graphics: [], localGraphics: [], texts: [], models: [m], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false }
    f.pads = lib.map(([n, x, y]) => { const l = sideView(f, view({ x, y })); return { ...pad(n, l), at: add(f.at, rotate(l, rot)), rot } })
    return f
  }
  const T = 1.6, base = importBoard('m.kicad_pcb', new TextEncoder().encode('(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal)) (net 0 "") (gr_rect (start 0 0) (end 60 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))'))
  const mul = (p: { r: number[]; t: number[] }, v: number[]) => [0, 1, 2].map(i => p.r[i] * v[0] + p.r[3 + i] * v[1] + p.r[6 + i] * v[2] + p.t[i])
  /** größte Abweichung der Modellpunkte von ihren Pads; pts = Punkte im Modell (y nach oben), z = Höhe über der Platine */
  const off = (f: Footprint, pl: ReturnType<typeof kicadPlacements>[number], pts: number[][], z: number) =>
    Math.max(...f.pads.map((p, i) => { const w = mul(modelPlacement(pl, T), pts[i]); return Math.hypot(w[0] - p.at.x, w[1] + p.at.y, w[2] - (f.side === 'top' ? z : -T - z)) }))
  const kic: ModelRef = { path: 'A.3dshapes/B.step', offset: [0.5, -0.25, 0.1], scale: [1, 1, 1], rotate: [0, 0, 90] }
  // Modellpunkt so, dass er nach KiCads Drehung (−90° um z) und dem Versatz über dem Pad liegt
  const kicPts = lib.map(([, x, y]) => mul({ r: rotZYX(0, 0, 90), t: [0, 0, 0] }, [x - 0.5, -y + 0.25, 0.4]))
  const ee: ModelRef = { path: 'easyeda:' + '0'.repeat(32), offset: [0.5, -0.25, 0.1], scale: [1, 1, 1], rotate: [0, 0, 0] }
  const eePts = lib.map(([, x, y]) => [x - 0.5, -y + 0.25, 0.4])
  const on = (f: Footprint): Board => ({ ...base, footprints: [f] })
  let kMax = 0, eMax = 0, fMax = 0
  for (const side of ['top', 'bottom'] as const) for (const rot of [0, 37, 90, 180, 270]) {
    const a = part(side, rot, kic), b = part(side, rot, ee)
    kMax = Math.max(kMax, off(a, kicadPlacements(on(a), () => true, new Set())[0], kicPts, 0.5))
    eMax = Math.max(eMax, off(b, easyedaPlacements(on(b), () => true, new Set())[0], eePts, 0.5))
    const fl = rotateFootprint(flipFootprint(on(a), 0), 0, 33), g = fl.footprints[0]
    ok(g.pads.every(p => { const q = add(g.at, rotate(p.local, g.rot)); return near(q.x, p.at.x, 1e-6) && near(q.y, p.at.y, 1e-6) }), `gewendet (${side}, ${rot}°): lokale Lage und Drehung passen zu den Pads`)
    fMax = Math.max(fMax, off(g, kicadPlacements(fl, () => true, new Set())[0], kicPts, 0.5))
  }
  ok(kMax < 1e-6, `KiCad-Modell: jeder Anschluss über seinem Pad, oben und unten, fünf Drehungen (größte Abweichung ${kMax.toExponential(1)} mm)`)
  ok(eMax < 1e-6, `EasyEDA-Modell: ebenso (${eMax.toExponential(1)} mm)`)
  ok(fMax < 1e-6, `in BoardLab gewendetes und gedrehtes Bauteil: Modell folgt (${fMax.toExponential(1)} mm)`)
  // Bauform liegt in der Bibliothek um 90° anders: Modell mitdrehen, auch für Bauteile auf der Unterseite
  const std = part('top', 0, ee); std.at = { x: 0, y: 0 }; std.pads = lib.map(([n, x, y]) => pad(n, { x, y }))
  let tMax = 0
  for (const side of ['top', 'bottom'] as const) for (const k of [0, 90, 180, 270]) {
    const f = part(side, 0, ee, v => add(rotate(v, k), { x: 0.3, y: -0.7 })), m = matchEasyedaModel(f, std)
    // Der Leser dreht das Modell um +rz (EasyEDA), danach folgt die Lage
    const pts = eePts.map(p => mul({ r: rotZYX(0, 0, m?.rotate[2] ?? 0), t: [0, 0, 0] }, p)), g = { ...f, models: m ? [m] : [] }
    tMax = Math.max(tMax, m ? off(g, easyedaPlacements(on(g), () => true, new Set())[0], pts, 0.5) : 99)
    const fit = fitPads(f.pads.map(p => ({ ...p, local: sideView(f, p.local) })), std.pads), h = { ...f, models: fit ? [transferModel(kic, fit)] : [] }
    tMax = Math.max(tMax, fit ? off(h, kicadPlacements(on(h), () => true, new Set())[0], kicPts, 0.5) : 99)
  }
  ok(tMax < 1e-6, `Bibliothek um 90° anders gezeichnet: Modell dreht richtig mit, oben und unten (${tMax.toExponential(1)} mm)`)
}

console.log('Zahlen und Schreibweise der Datei')
{
  // ISO 10303-21: Eine Kommazahl braucht immer einen Dezimalpunkt, auch mit Exponent („1.E-7", nicht „1E-7")
  const b: Board = importBoard('d.kicad_pcb', new TextEncoder().encode(demoKicadPcb())), model = boardStep(b, { boxes: true }).text
  const inst = (t: [number, number, number]): StepInstance => ({ ref: 'U1', key: 'm', name: 'M', place: { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t } })
  const reals = (s: string) => [...s.slice(s.indexOf('DATA;')).replace(/'(?:[^']|'')*'/g, '').matchAll(/(?<=[(,\s])[-+]?[\d.]+(?:E[-+]?\d+)?(?=[,)\s])/gi)].map(m => m[0]).filter(x => /[.E]/i.test(x))
  const tiny = boardStep(b, { models: { m: model }, instances: [inst([1e-7, -2.5e-9, 123456789.125])] }).text, all = reals(tiny)
  ok(all.length > 200 && all.every(x => /^[-+]?\d+\.\d*(?:E[-+]?\d+)?$/.test(x)) && all.includes('1.E-7') && all.includes('-2.5E-9'), `alle ${all.length} Kommazahlen mit Dezimalpunkt, auch 1.E-7`)
  ok(read(tiny).success, 'OpenCascade liest die Datei')
  // Abschnittsnamen klein geschrieben und Text dahinter
  const src = "iso-10303-21;\nheader;\nendsec;\ndata;\n#1=product('endsec;','a','',(#2));\n#2=product_context('',#3,'m');\nendsec;\nend-iso-10303-21;\n/* Rest */ #9=X();"
  const p = parseStepData(src); ok(p.ents.length === 2 && p.ents[1].id === 2 && p.ents[0].body.startsWith('product('), 'Abschnitte klein geschrieben: alle Einträge gelesen, nichts dahinter')
  ok(parseStepData(src.replace(/\nendsec;\nend-iso[^]*$/, '')).ents.length === 2 && parseStepData('leer').ents.length === 0, 'abgeschnittene Datei: gelesen wird, was vollständig ist')
}

console.log('Derselbe Bezeichner mehrmals (Nutzen)')
{
  const b: Board = importBoard('d.kicad_pcb', new TextEncoder().encode(demoKicadPcb())), i = b.footprints.findIndex(f => f.ref && classify(f).kind !== 'none' && boardStep({ ...b, footprints: [f] }).boxes === 1), f = b.footprints[i]
  const model = boardStep({ ...b, footprints: [] }).text, twin = { ...f, at: { x: f.at.x + 50, y: f.at.y }, pads: f.pads.map(p => ({ ...p, at: { x: p.at.x + 50, y: p.at.y } })) }, two = { ...b, footprints: [f, twin] }
  const inst = (x: number, fp?: number): StepInstance => ({ ref: f.ref, key: 'm', name: 'M', place: { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [x, -f.at.y, 0] }, ...(fp !== undefined ? { fp } : {}) })
  const boxAt = (s: { text: string }) => read(s.text).meshes.map(m => bbox([m])).filter(q => q[2] > -0.1 && q[3] - q[0] < 30).map(q => Math.round(((q[0] + q[3]) / 2 - f.at.x) / 50))
  ok(i >= 0 && boardStep(two, {}).boxes === 2, 'zwei gleiche Bezeichner ohne Modell: zwei Ersatzkörper')
  const one = boardStep(two, { models: { m: model }, instances: [inst(f.at.x + 0.3)] })
  ok(one.boxes === 1 && one.embedded === 1 && boxAt(one).length > 0 && boxAt(one).every(k => k === 1), 'nur das erste hat ein Modell: das zweite behält seinen Ersatzkörper')
  const idx = boardStep(two, { models: { m: model }, instances: [inst(f.at.x + 0.3, 1)] })
  ok(idx.boxes === 1 && boxAt(idx).every(k => k === 0), 'mit Index gilt genau das genannte Bauteil')
}

console.log('Eingebettete Modelle')
{
  const parsedOk = parseStepData(`ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=PRODUCT('a;b','x''#2',' ',(#2));\n#2=PRODUCT_CONTEXT('',#3,'m');\nENDSEC;\nEND-ISO-10303-21;`)
  ok(parsedOk.ents.length === 2 && parsedOk.ents[0].body.includes("'a;b'"), 'Zerleger beachtet Semikolon und # in Zeichenketten')
  const lib = process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
  const relOf = (f: Board['footprints'][number]) => f.models[0] ? kicadModelRel(f.models[0].path) : `${f.lib.split(':')[0]}.3dshapes/${f.lib.split(':').pop()}`
  const u = demo.footprints.find(f => f.ref && existsSync(join(lib, KICAD_3D_DIR, relOf(f) + '.step')) && f.side === 'top' && /^U/.test(f.ref))
  if (!u) console.log('  (Bibliothek mit 3D-Modellen nicht gefunden – übersprungen)')
  else {
    const rel = relOf(u), m = u.models[0] ?? { offset: [0, 0, 0], rotate: [0, 0, 0] }
    const text = readFileSync(join(lib, KICAD_3D_DIR, rel + '.step'), 'utf8')
    const alone = bbox(read(text).meshes)
    const pl = { at: { x: u.at.x + m.offset[0], y: u.at.y - m.offset[1] }, rot: u.rot, rx: -m.rotate[0], ry: -m.rotate[1], rz: -m.rotate[2], dz: m.offset[2], side: u.side }
    const inst: StepInstance = { ref: u.ref, key: 'k', name: rel, place: modelPlacement(pl, demo.thickness) }
    const twice: StepInstance = { ...inst, ref: u.ref + 'b', place: modelPlacement({ ...pl, at: { x: pl.at.x + 100, y: pl.at.y } }, demo.thickness) }
    const s = boardStep(demo, { models: { k: text }, instances: [inst, twice], boxes: false })
    const r = read(s.text)
    ok(r.success && s.embedded === 2, `${u.ref} (${rel.split('/').pop()}) eingebettet, zweimal verwendet`)
    const sizeA = [alone[3] - alone[0], alone[4] - alone[1]].sort((a, b) => a - b)
    const extra = r.meshes.slice(-Math.max(1, r.meshes.length - 1))
    const far = extra.filter(x => bbox([x])[0] > demo.bbox.maxX + 50)
    const bf = bbox(far)
    ok(far.length > 0 && Math.abs((bf[3] - bf[0]) + (bf[4] - bf[1]) - sizeA[0] - sizeA[1]) < 0.3, 'Modell behält seine Maße')
    ok(Math.abs((bf[0] + bf[3]) / 2 - (u.at.x + 100)) < 3 && Math.abs(-(bf[1] + bf[4]) / 2 - u.at.y) < 3, `Modell sitzt am Bauteil (Mitte ${((bf[0] + bf[3]) / 2).toFixed(1)} / ${(-(bf[1] + bf[4]) / 2).toFixed(1)}, Bauteil ${(u.at.x + 100).toFixed(1)} / ${u.at.y.toFixed(1)})`)
    ok(bf[2] > -0.05 && bf[2] < 0.6, `Unterkante auf der Platine (${bf[2].toFixed(2)} mm)`)
  }
}

const file = process.argv.slice(2).find(a => !a.startsWith('--'))
if (file) {
  const b: Board = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  const s = boardStep(b)
  const r = read(s.text)
  console.log(`\n${basename(file)}: ${s.boxes} Ersatzkörper, ${s.holes} Löcher, ${(s.text.length / 1024).toFixed(0)} kB, OpenCascade: ${r.success ? r.meshes.length + ' Körper' : 'FEHLER'}`)
  for (const n of s.skipped) console.log('   ' + n)
  if (process.argv.includes('--save')) writeFileSync(basename(file).replace(/\.\w+$/, '') + '.step', s.text)
}
console.log(failed ? `\n${failed} FEHLER` : '\nSTEP-Export: alles in Ordnung')
process.exit(failed ? 1 : 0)
