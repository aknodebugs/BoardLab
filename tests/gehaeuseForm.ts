// Gehäuse um einspringende und runde Umrisse: Ein Ausschnitt durchstößt nur die eigene Wand, die Nachbarwand bleibt stehen.
// Dazu die Prüfungen, die offene Wände, unerreichbare Stecker und unsinnige Angaben melden.
//   npx tsx tests/gehaeuseForm.ts [Ordner für Bilder]
import './fixtures/heim'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { buildCase } from '../src/core/case/build'
import { checkCase, closedMesh } from '../src/core/case/checks'
import { loadManifold } from '../src/core/case/manifold'
import { computeCase, type CaseResult } from '../src/core/case/studio'
import { defaultCase, type CaseSettings } from '../src/core/case/types'
import { importBoard } from '../src/core/importBoard'
import type { Board, Vec2 } from '../src/core/model'
import { Files } from '../src/mcp/files'
import { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
type P = [number, number]
/** Umriss mit Klemmen (Phoenix MKDS, 5,08 mm): Lage der Pads, Drehung in Grad */
const board = (loops: P[][], terms: { ref: string; at: P; rot: number }[]): Board => importBoard('form.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "GND")
  ${terms.map(t => `(footprint "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal" (layer "F.Cu") (at ${t.at[0]} ${t.at[1]} ${t.rot}) (property "Reference" "${t.ref}") (property "Value" "X") (attr through_hole)
    (fp_rect (start -2.54 -5.2) (end 7.62 4.6) (stroke (width 0.1) (type default)) (fill none) (layer "F.Fab")) (fp_rect (start -2.54 -5.2) (end 7.62 4.6) (stroke (width 0.05) (type default)) (fill none) (layer "F.CrtYd"))
    (pad "1" thru_hole rect (at 0 0 ${t.rot}) (size 2.6 2.6) (drill 1.3) (layers "*.Cu" "*.Mask") (net 1 "A")) (pad "2" thru_hole circle (at 5.08 0 ${t.rot}) (size 2.6 2.6) (drill 1.3) (layers "*.Cu" "*.Mask") (net 2 "GND")))`).join('\n')}
  ${loops.map(l => l.map((a, i) => { const b = l[(i + 1) % l.length]; return `(gr_line (start ${a[0]} ${a[1]}) (end ${b[0]} ${b[1]}) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))` }).join('')).join('\n')})`)) as Board
const circle = (r: number, cx = r, cy = r, n = 96): P[] => Array.from({ length: n }, (_, i) => [+(cx + r * Math.cos(2 * Math.PI * i / n)).toFixed(4), +(cy + r * Math.sin(2 * Math.PI * i / n)).toFixed(4)])
const set = (p: Partial<CaseSettings> = {}): CaseSettings => ({ ...defaultCase(), lid: 'snap', ...p })
const inside = (r: { parts: CaseResult['parts'] }, x: number, y: number, z: number) => r.parts.some(({ mesh: { position: p, index: ix } }) => {
  let n = 0
  for (let i = 0; i < ix.length; i += 3) {
    const [a, b, e] = [3 * ix[i], 3 * ix[i + 1], 3 * ix[i + 2]], d = (p[b] - p[a]) * (p[e + 1] - p[a + 1]) - (p[e] - p[a]) * (p[b + 1] - p[a + 1]); if (Math.abs(d) < 1e-12) continue
    const u = ((x - p[a]) * (p[e + 1] - p[a + 1]) - (p[e] - p[a]) * (y - p[a + 1])) / d, v = ((p[b] - p[a]) * (y - p[a + 1]) - (x - p[a]) * (p[b + 1] - p[a + 1])) / d
    if (u >= 0 && v >= 0 && u + v <= 1 && p[a + 2] + u * (p[b + 2] - p[a + 2]) + v * (p[e + 2] - p[a + 2]) > z) n++
  }
  return n % 2 === 1
})
/** Offene Stellen der Wand auf Höhe z, in mm Wandlänge: vom Platinenrand nach außen steht kein Kunststoff */
const openWall = (b: Board, r: CaseResult, z: number, step = 1): Vec2[] => {
  const l = b.outline[0], area = l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p.x * q.y - q.x * p.y }, 0), out: Vec2[] = []
  l.forEach((p, i) => {
    const q = l[(i + 1) % l.length], L = Math.hypot(q.x - p.x, q.y - p.y), t = { x: (q.x - p.x) / L, y: (q.y - p.y) / L }, n = area > 0 ? { x: t.y, y: -t.x } : { x: -t.y, y: t.x }
    for (let s = Math.min(step, L) / 2; s < L; s += step) { if (L > 5 && (s < 1 || s > L - 1)) continue // Ecken: der Messpunkt läge genau auf der Kante
      let hit = false; for (let k = 0.2; k < 4 && !hit; k += 0.3) hit = inside(r, p.x + t.x * s + n.x * k + 1e-4, -(p.y + t.y * s + n.y * k) + 1e-4, z); if (!hit) out.push({ x: p.x + t.x * s, y: p.y + t.y * s }) }
  })
  return out
}
const of = (r: CaseResult, id: string) => r.checks.filter(c => c.id === id && c.level !== 'ok')
const errors = (r: CaseResult) => r.checks.filter(c => c.level === 'error').map(c => c.title + ': ' + c.detail)

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'boardlab-form-'))), pics = process.argv[2]
const L: P[] = [[0, 0], [80, 0], [80, 25], [35, 25], [35, 60], [0, 60]]
try {
  console.log('Nur die eigene Wand')
  const forms: { name: string; b: Board; refs: number }[] = [
    { name: 'L, Klemme in der inneren Ecke', b: board([L], [{ ref: 'J1', at: [30, 33.4], rot: 90 }]), refs: 1 },
    { name: 'T, Klemmen beidseits am Steg', b: board([[[0, 0], [90, 0], [90, 25], [65, 25], [65, 65], [25, 65], [25, 25], [0, 25]]], [{ ref: 'J1', at: [60, 33.4], rot: 90 }, { ref: 'J2', at: [30, 28.3], rot: 270 }]), refs: 2 },
    { name: 'U, Klemme in der Bucht', b: board([[[0, 0], [80, 0], [80, 60], [58, 60], [58, 22], [22, 22], [22, 60], [0, 60]]], [{ ref: 'J1', at: [17, 33], rot: 90 }]), refs: 1 },
    { name: 'Rechteck mit runden Ecken, Klemme an der Ecke', b: board([[...circle(8, 72, 42).slice(0, 25), ...circle(8, 8, 42).slice(24, 49), ...circle(8, 8, 8).slice(48, 73), ...circle(8, 72, 8).slice(72)]], [{ ref: 'J1', at: [73, 36], rot: 90 }]), refs: 1 },
    { name: 'Rechteck mit Ausschnitt innen', b: board([[[0, 0], [80, 0], [80, 50], [0, 50]], [[30, 15], [50, 15], [50, 35], [30, 35]]], [{ ref: 'J1', at: [73, 28], rot: 90 }]), refs: 1 },
    { name: 'rund, Klemmen links, rechts, schräg', b: board([circle(35)], [{ ref: 'J1', at: [62, 37.5], rot: 90 }, { ref: 'J2', at: [9, 27], rot: 270 }]), refs: 2 }
  ]
  for (const f of forms) {
    const r = await computeCase(f.b, set()), sides = r.openings.filter(o => o.kind === 'side' && o.on), free = openWall(f.b, r, 5)
    const far = free.filter(p => !sides.some(o => { const x = p.x - o.c.x, y = -p.y - o.c.y; return x * o.n!.x + y * o.n!.y > 0 && Math.abs(x * o.t!.x + y * o.t!.y) <= o.width! / 2 + 0.6 && x * o.n!.x + y * o.n!.y < 12 }))
    ok(sides.length === f.refs && r.parts.every(p => p.status === 'NoError' && closedMesh(p.mesh)) && free.length > 0 && !far.length && !errors(r).length, `${f.name}: ${sides.length} Öffnung(en), sonst Wand ringsum${far.length ? ` – offen auf ${far.length} mm bei ${far[0].x.toFixed(0)}/${far[0].y.toFixed(0)}` : ''}${errors(r).length ? ' – ' + errors(r).join(' | ') : ''}`)
    if (/rund,/.test(f.name)) for (const o of sides) {
      const x = r.boxes.find(q => q.ref === o.ref)!, a = x.rot * Math.PI / 180, wide = 2 * (Math.abs(Math.cos(a) * o.t!.x + Math.sin(a) * o.t!.y) * x.hl + Math.abs(-Math.sin(a) * o.t!.x + Math.cos(a) * o.t!.y) * x.hw)
      ok(o.width! - Math.min(wide, 2 * Math.max(x.hl, x.hw)) < 1.2 && Math.abs(Math.abs(o.n!.x)) > 0.999, `${o.ref}: Ausschnitt ${o.width!.toFixed(1)} mm für einen ${(2 * Math.max(x.hl, x.hw)).toFixed(1)} mm breiten Stecker, in Steckrichtung`)
    }
  }
  const lb = forms[0].b, w = await loadManifold()
  let r = await computeCase(lb, set())
  ok(of(r, 'access').some(c => c.level === 'warn' && /J1.*Nachbarwand/.test(c.detail)), 'L: Nachbarwand dicht vor der Öffnung steht als Warnung da')

  console.log('Prüfung „Wand ungewollt offen"')
  ok(r.checks.some(c => c.id === 'breach' && c.level === 'ok'), 'heile Wand: geprüft und in Ordnung')
  {
    const b = await buildCase(w, lb, set()), hole = w.Manifold.cube([40, 6, 6]).translate([38, -29, 2])
    const bad = checkCase({ ...b, solids: { ...b.solids, base: b.solids.base.subtract(hole), lid: b.solids.lid.subtract(hole) } }, lb).filter(c => c.id === 'breach')
    ok(bad[0]?.level === 'error' && /offen/.test(bad[0].detail), `aufgeschnittene Nachbarwand: ${bad[0]?.detail}`)
  }
  for (const [n, p] of [['Schlitze', { ventsOn: true, vents: [{ id: 'v', face: 'back', u: 0, v: 2, n: 4, w: 1.6, l: 20, pitch: 3.6, along: 'u' }] }], ['Lüfter', { fan: { on: true, size: 25, face: 'back', u: 0, v: 0, mount: 'outside' } }], ['verschraubt', { lid: 'screw' }]] as [string, Partial<CaseSettings>][]) {
    const q = await computeCase(lb, set(p)); ok(!of(q, 'breach').length, `${n}: gewollte Öffnung zählt nicht`)
  }

  console.log('Stecker weit hinter der Wand')
  r = await computeCase(lb, set({ shape: 'rect' })); ok(of(r, 'access').some(c => c.level === 'warn' && /J1.*4\d(,\d)? mm hinter/.test(c.detail)), 'Rechteck um das L: ' + of(r, 'access').map(c => c.detail).join(' | '))

  console.log('Unsinnige Angaben')
  const plain = board([[[0, 0], [80, 0], [80, 50], [0, 50]]], [{ ref: 'J1', at: [73, 28], rot: 90 }])
  r = await computeCase(plain, set()); ok(!r.checks.some(c => ['access', 'limits', 'vents', 'text'].includes(c.id) && c.level !== 'ok') && !errors(r).length, 'übliches Gehäuse: keiner der neuen Hinweise')
  r = await computeCase(plain, set({ split: 60 })); ok(of(r, 'limits').some(c => /Trennfuge.*60.*verwendet/.test(c.detail)), 'Trennfuge 60 mm: ' + of(r, 'limits').map(c => c.detail).join(' | '))
  r = await computeCase(plain, set({ wall: 9, clearance: 0 })); ok(of(r, 'limits').some(c => /Wand 9 mm/.test(c.detail)) && of(r, 'limits').some(c => /Spiel.*0 mm/.test(c.detail)) && of(r, 'access').some(c => /J1/.test(c.detail)), 'Wand 9 mm ohne Spiel: ' + [...of(r, 'limits'), ...of(r, 'access')].map(c => c.detail).join(' | '))
  r = await computeCase(plain, set({ ventsOn: true, vents: [{ id: 'v', face: 'top', u: 0, v: 0, n: 200, w: 20, l: 300, pitch: 3.6, along: 'u' }] })); ok(of(r, 'vents').some(c => c.level === 'error'), '200 Schlitze zu 300 mm: ' + of(r, 'vents').map(c => c.detail).join(' | '))
  r = await computeCase(plain, set({ ventsOn: true, vents: [{ id: 'v', face: 'top', u: 0, v: 0, n: 6, w: 1.6, l: 20, pitch: 3.6, along: 'u' }] })); ok(!of(r, 'vents').length, 'übliche Schlitzreihe: kein Hinweis')
  const text = (t: string, size: number, face = 'top') => set({ texts: [{ id: 't1', text: t, face: face as 'top', u: 0, v: 0, size, rot: 0, depth: 0.6, mode: 'engraved', separate: false }] })
  r = await computeCase(plain, text('Sehr langer Text der auf keinen Fall auf den Deckel passt', 60)); ok(of(r, 'text').some(c => /Sehr langer Text.*mm breit/.test(c.detail)), 'zu großer Text: ' + of(r, 'text').map(c => c.detail).join(' | '))
  r = await computeCase(plain, text('Pumpe', 6)); ok(!of(r, 'text').length, 'passender Text: kein Hinweis')
  // Die rechte Wand reicht beim L nur über die oberen 25 mm: Auf Flächenmitte hängt die Schrift zur Hälfte in der Luft
  r = await computeCase(lb, text('Pumpe', 8, 'right')); ok(of(r, 'text').some(c => /keine Wand/.test(c.detail)), 'L, Text rechts halb neben der Wand: ' + of(r, 'text').map(c => c.detail).join(' | '))
  { const t = text('Pumpe', 4, 'right'); r = await computeCase(lb, { ...t, texts: [{ ...t.texts[0], u: 17 }] }); ok(of(r, 'text').length === 0, 'L, Text rechts auf der Außenwand: kein Hinweis ' + of(r, 'text').map(c => c.detail).join(' | ')) }

  console.log('Über das Werkzeug: Fehler sperren die Datei')
  const srv = new McpServer({ name: 'b', version: '0' }), s = new Session(), c = new Client({ name: 't', version: '1' }); s.files = new Files([root], true); registerTools(srv, s)
  { const [a, b] = InMemoryTransport.createLinkedPair(); await srv.connect(a); await c.connect(b) }
  const box = async (args: object) => { const x = await c.callTool({ name: 'enclosure', arguments: args as never }) as { isError?: boolean; content: { type: string; text?: string; data?: string }[] }; return { error: !!x.isError, text: x.content.find(y => y.type === 'text')?.text ?? '', png: x.content.find(y => y.type === 'image')?.data } }
  s.board = plain; await box({ action: 'change', vents: [{ face: 'top', count: 200, width: 20, length: 300 }] })
  let x = await box({ action: 'export', path: join(root, 'x.3mf') }); ok(x.error && /hat Fehler.*Schlitz/.test(x.text) && !readdirSync(root).includes('x.3mf'), 'zerschnittener Deckel: keine Datei')
  if (pics) { mkdirSync(pics, { recursive: true }); for (const [i, f] of forms.entries()) { s.board = f.b; for (const from of ['iso', 'iso_back']) { x = await box({ action: 'view', from, size: 700 }); if (x.png) writeFileSync(join(pics, `gehaeuse-form-${i + 1}-${from}.png`), Buffer.from(x.png, 'base64')) } } }
  await c.close()
} finally { rmSync(root, { recursive: true, force: true }) }
console.log(failed ? `\n${failed} Fehler` : '\nGehäuseformen: alles in Ordnung')
process.exit(failed ? 1 : 0)
