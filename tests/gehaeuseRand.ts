// Randfälle der Gehäuse-Prüfungen: Ausschnitte in der Platine, gleichnamige Teile, Schrift auf der Wand:  npx tsx tests/gehaeuseRand.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { loadManifold } from '../src/core/case/manifold'
import { buildCase, toMesh, type CaseBuild } from '../src/core/case/build'
import { passages, thinSpots } from '../src/core/case/bodyChecks'
import { checkCase, copperNear } from '../src/core/case/checks'
import { exportCaseStep, stepDiffers } from '../src/core/case/export'
import { defaultCase, type CaseSettings } from '../src/core/case/types'
import { stackNames } from '../src/core/edit/layers'
import type { Board, Vec2, Via } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const w = await loadManifold(), M = w.Manifold, board = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())), bb = board.bbox
const build = (b: Board, s: Partial<CaseSettings> = {}) => buildCase(w, b, { ...defaultCase(), ...s })
const fmt = (v: number) => v.toFixed(2), level = (b: CaseBuild, x: Board, id: string) => checkCase(b, x).filter(c => c.id === id).map(c => c.level).join()

console.log('Ausschnitt in der Platine')
{
  // Säule der Unterschale durch einen Ausschnitt: ohne ihn stieße sie an, mit ihm nicht
  const c: Vec2 = { x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2 }, r = 3, cut = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, y]) => ({ x: c.x + x, y: c.y + y }))
  const run = async (b: Board) => { const k = await build(b); k.solids.base = k.solids.base.add(M.cube([2, 2, 6], true).translate([c.x, -c.y, -k.derived.levels.T / 2])); return level(k, b, 'pcbfit') }
  ok(await run(board) === 'error' && await run({ ...board, outline: [board.outline[0], cut] }) === 'ok', 'Säule durch den Ausschnitt ist keine Kollision, durch die Platine schon')
}

console.log('Verdecktes Via unter dem Schraubenkopf')
{
  const L = stackNames(4), v: Via = { at: { x: 5, y: 5 }, d: 0.6, drill: 0.3, net: 1, span: [L[1], L[2]], tentTop: false }, b: Board = { ...board, copperLayers: L, footprints: [], tracks: [], zones: [], vias: [v] }
  ok(!copperNear(b, v.at, 3, 'top').length && copperNear({ ...b, vias: [{ ...v, span: [L[0], L[1]] }] }, v.at, 3, 'top').length === 1, 'ein Via nur auf Innenlagen liegt nicht unter dem Kopf, ein Sackloch von oben schon')
}

const plain = await build(board, { labels: { ...defaultCase().labels, on: false } })
console.log('STEP mit gleichnamigen Teilen')
{
  const cube = (a: number, x: number) => ({ ...plain.parts[0], name: 'Fuß', mesh: toMesh(M.cube([a, a, a]).translate([x, 0, 0])) }), text = exportCaseStep([cube(5, 0), cube(5, 20)], 'Test')
  ok(stepDiffers(text, [cube(5, 0), cube(5, 20)]) === undefined, 'zwei gleiche Namen, mit Umlaut: stimmt')
  ok(/statt/.test(stepDiffers(text, [cube(5, 0), cube(6, 20)]) ?? '') && /Außenmaße/.test(stepDiffers(text, [cube(5, 0), cube(5, 30)]) ?? ''), 'zwei gleiche Namen: falsches Volumen und falsche Lage fallen auf')
}

console.log('Dünne Stelle neben der Schrift')
{
  // Rippe von 0,3 mm zwischen zwei Nuten in der Vorderwand
  const text = { id: 't', text: 'AB', face: 'front' as const, u: -15, v: 0, rot: 0 as const, size: 4, depth: 0.6, mode: 'engraved' as const, separate: false }, b = await build(board, { labels: { ...defaultCase().labels, on: false }, texts: [text] }), f = b.faces.front
  const at = (u: number) => [0, 1, 2].map(k => f.o[k] + f.u[k] * u + f.v[k] * -4) as [number, number, number], slot = (u: number) => M.cube([0.8, 1.2, 14], true).translate(at(u)), rib = (u: number) => b.solids.base.subtract(slot(u - 0.55)).subtract(slot(u + 0.55))
  const thin = (u: number) => { const m = rib(u); return thinSpots(b, m, toMesh(m), 0.75) }
  ok(!thinSpots(b, b.solids.base, toMesh(b.solids.base), 0.75), 'die Stege der Schrift selbst zählen nicht'); ok(Math.abs((thin(14)?.min ?? 9) - 0.3) < 0.02, `Rippe weit neben der Schrift gemeldet: ${thin(14)?.min.toFixed(2)} mm`)
}

console.log('Ecke einer Öffnung verdeckt')
{
  const o = plain.derived.openings.find(o => o.ref === 'J5')!, L = plain.derived.levels, z0 = Math.max(o.z0, L.floorTop), a = 0.85, h = o.width! / 2
  const block = M.cube([a, a, 14]).translate([h - a, z0, -2]).transform([o.t!.x, o.t!.y, 0, 0, 0, 0, 1, 0, o.n!.x, o.n!.y, 0, 0, o.c.x, o.c.y, 0, 1])
  ok(passages(plain, fmt).every(x => x.level === 'ok'), 'Öffnungen der Demo-Platine sind frei')
  ok(passages({ ...plain, solids: { ...plain.solids, base: plain.solids.base.add(block) } }, fmt).some(x => x.level === 'error' && x.refs?.includes(o.ref)), `${o.ref}: Klotz in der Ecke wird gefunden`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nAlles bestanden'); process.exit(failed ? 1 : 0)
