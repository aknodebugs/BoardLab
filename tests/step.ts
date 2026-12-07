// STEP-Export: Datei mit OpenCascade (occt-import-js) wieder einlesen und Geometrie prüfen
//   npx tsx tests/step.ts [Platine] [--save]
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createRequire } from 'node:module'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { boardStep, modelPlacement, parseStepData, boardLoops, type StepInstance } from '../src/core/export/step'
import { kicadModelRel, KICAD_3D_DIR } from '../src/core/library/kicadLib'
import type { Board } from '../src/core/model'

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

console.log('Demo-Platine mit Ersatzkörpern')
const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
{
  const s = boardStep(demo)
  const r = read(s.text)
  ok(r.success && r.meshes.length === 1 + s.boxes && s.boxes > 10, `${s.boxes} Bauteile + Platine als eigene Körper (${r.meshes.length} gelesen)`)
  const bb = bbox(r.meshes.filter(m => { const x = bbox([m]); return near(x[2], -demo.thickness) && near(x[5], 0) && x[3] - x[0] > 20 }))
  ok(near(bb[0], demo.bbox.minX, 0.2) && near(bb[3], demo.bbox.maxX, 0.2) && near(-bb[4], demo.bbox.minY, 0.2), 'Lage stimmt mit der Platine überein (y gespiegelt)')
  const all = bbox(r.meshes)
  ok(all[5] > 1, `Bauteile stehen auf der Oberseite (höchstes ${all[5].toFixed(1)} mm)`)
  const loops = boardLoops(demo)
  ok(loops.skipped === 0, 'keine Bohrung musste entfallen')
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
