// Gehäuse nachgemessen: zehn verschiedene Platinen × Einstellungen. Gemessen wird am fertigen Körper und an den ausgegebenen
// Dateien, unabhängig von den Prüfungen im Programm; danach müssen auch diese Prüfungen ohne Fehler sein. Dazu die Gegenprobe:
// An absichtlich beschädigten Körpern schlägt jede Prüfung an.
//   npx tsx tests/gehaeuseMass.ts [Ordner für Bilder]
import './fixtures/heim'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import type { Manifold } from 'manifold-3d'
import { hooks, lidPath, pieces, seats, skin } from '../src/core/case/bodyChecks'
import { caseBom } from '../src/core/case/bom'
import { buildCase, toMesh, type CaseBuild } from '../src/core/case/build'
import { checkCase, type CaseCheck } from '../src/core/case/checks'
import { export3mfPlates, exportCaseStep, stepDiffers } from '../src/core/case/export'
import { loadManifold } from '../src/core/case/manifold'
import { CLIP, dinClip } from '../src/core/case/mounts'
import { arrange } from '../src/core/case/plates'
import { defaultCase, normalizeCase, type CaseSettings, type CaseText } from '../src/core/case/types'
import { importBoard } from '../src/core/importBoard'
import type { Board } from '../src/core/model'
import { drawCase } from '../src/mcp/casePicture'
import { ELL_SCHMAL, TASTER, USB, brett, klemme, loch, platine, platinen, rect } from './fixtures/gehaeusePlatinen'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
// Zwischenkörper gibt erst eine neue Instanz wieder frei
let w = await loadManifold()
const fresh = async () => { w = await loadManifold() }
const fmt = (v: number, n = 2) => v.toLocaleString('de-DE', { maximumFractionDigits: n })
type Set = Partial<CaseSettings>
const make = async (b: Board, s: Set = {}) => { const c = await buildCase(w, b, normalizeCase({ ...defaultCase(), ...s })); return { c, checks: checkCase(c, b) } }
const errs = (l: CaseCheck[]) => l.filter(c => c.level === 'error').map(c => `${c.title}: ${c.detail}`)
const has = (l: { level: string; detail: string }[], level: string, re: RegExp) => l.some(c => c.level === level && re.test(c.detail))

// ---------- eigenes Maß ----------
/** Deckel in kleinen Schritten von oben bis zur Endlage: überschneidet er dabei etwas? Nasen der Haken zählen nicht. */
function lidHits(c: CaseBuild): string[] {
  const out = new Set<string>(), L = c.derived.levels
  let lid: Manifold = c.solids.lid
  for (const n of c.snaps) lid = lid.subtract(w.Manifold.cube([3, 2 * n.hw + 1, 4]).translate([n.t + 0.01, -n.hw - 0.5, n.z0 - 0.5]).transform(n.m))
  const pcb = new w.CrossSection([c.derived.outline.map(p => [p.x, p.y] as [number, number])], 'NonZero').extrude(L.T - 0.04).translate([0, 0, -L.T + 0.02])
  const things: [string, Manifold][] = [['Unterschale', c.solids.base], ['Platine', pcb], ...c.derived.boxes.map(x => [x.ref, w.Manifold.cube([2 * x.hl, 2 * x.hw, x.z1 - x.z0 - 0.04], true).rotate([0, 0, x.rot]).translate([x.c.x, x.c.y, (x.z0 + x.z1) / 2])] as [string, Manifold])]
  for (let dz = 0; dz <= L.zTop - L.z0; dz += dz < 8 ? 0.5 : 2) { const m = lid.translate([0, 0, dz]); for (const [name, t] of things) if (m.intersect(t).volume() > 0.05) out.add(`${name} bei ${dz} mm`) }
  return [...out]
}
const parts = (m: Manifold) => m.decompose().filter(x => x.volume() > 0.02).length
/** Punkte der 3MF-Datei je Platte: Grenzen in x und y */
function plateBounds(u: Uint8Array): number[] {
  const x = strFromU8(unzipSync(u)['3D/3dmodel.model']), obj = new Map<string, { p: number[][]; sub: string[] }>(), lim = [Infinity, Infinity, -Infinity, -Infinity]
  for (const m of x.matchAll(/<object id="(\d+)"[^>]*>([\s\S]*?)<\/object>/g)) obj.set(m[1], { p: [...m[2].matchAll(/<vertex x="([^"]+)" y="([^"]+)"/g)].map(v => [+v[1], +v[2]]), sub: [...m[2].matchAll(/component objectid="(\d+)"/g)].map(q => q[1]) })
  for (const m of x.matchAll(/<item objectid="(\d+)" transform="([^"]+)"/g)) {
    const t = m[2].split(' ').map(Number), o = obj.get(m[1])!
    for (const q of [o, ...o.sub.map(i => obj.get(i)!)]) for (const [a, b] of q.p) { const X = a * t[0] + b * t[3] + t[9], Y = a * t[1] + b * t[4] + t[10]; lim[0] = Math.min(lim[0], X); lim[1] = Math.min(lim[1], Y); lim[2] = Math.max(lim[2], X); lim[3] = Math.max(lim[3], Y) }
  }
  return lim
}
const demo = () => importBoard('demo.kicad_pcb', new Uint8Array(readFileSync(join(import.meta.dirname, '../resources/demo.kicad_pcb')))) as Board

console.log('Platinen × Einstellungen')
const sets: Record<string, Set> = {
  Standard: {}, Schnapp: { lid: 'snap' }, 'Schnapp ohne Schrauben': { lid: 'snap', mount: 'none' }, Hutschiene: { lid: 'snap', mount: 'tapping', din: { on: true } },
  Wandlaschen: { tabs: { on: true, width: 14, hole: 4.5 }, shape: 'contour' }, 'dicke Wand': { wall: 3.15, floor: 3, cornerR: 6 }, 'Trennfuge oben': { split: 3, airTop: 4, lid: 'snap' }
}
let ms = 0, n = 0
for (const [name, get] of [...Object.entries(platinen), ['Demo', demo], ['schmales L', () => platine('schmal', ELL_SCHMAL, [loch('H1', 4, 4), loch('H2', 76, 4), loch('H3', 76, 14), loch('H4', 4, 56)])]] as [string, () => Board][]) {
  const bad: string[] = [], b = get()
  await fresh()
  for (const [k, s] of Object.entries(sets)) {
    const t0 = Date.now(), { c, checks } = await make(b, s); ms += Date.now() - t0; n++
    for (const [i, m] of [c.solids.base, c.solids.lid].entries()) if (parts(m) !== 1) bad.push(`${k}: ${c.parts[i].name} ${parts(m)} Stücke`)
    bad.push(...lidHits(c).map(x => `${k}: Deckel trifft ${x}`), ...errs(checks).map(x => `${k}: ${x}`))
    if (c.solids.base.intersect(c.solids.lid).volume() > 0.01) bad.push(`${k}: Schalen überschneiden sich`)
    try { const t = exportCaseStep(c.parts, name), d = stepDiffers(t, c.parts); if (d) bad.push(`${k}: STEP ${d}`) } catch (e) { bad.push(`${k}: ${(e as Error).message}`) }
    for (const [i, u] of export3mfPlates(c.parts, name).entries()) { const q = plateBounds(u); if (q[0] < 0 || q[1] < 0 || q[2] > 256 || q[3] > 256) bad.push(`${k}: Platte ${i + 1} reicht bis ${q.map(v => v.toFixed(0))}`) }
  }
  ok(!bad.length, `${name}: ${Object.keys(sets).length} Einstellungen, Schalen aus einem Stück, Deckel geht zu, STEP und 3MF stimmen${bad.length ? ' – ' + bad.slice(0, 4).join(' | ') : ''}`)
}
ok(ms / n < 2500, `Rechenzeit im Schnitt ${Math.round(ms / n)} ms je Gehäuse (mit allen Prüfungen)`)

console.log('Stecker über der Kante')
await fresh()
for (const [t, b] of [['USB-C 1 mm', brett([{ fp: USB, ref: 'J1', at: [30, 37.35] }])], ['USB-C 2 mm', brett([{ fp: USB, ref: 'J1', at: [30, 38.35] }])], ['Klemme 1 mm', brett([{ fp: klemme(2), ref: 'J1', at: [28, 36.4] }])], ['Hohlbuchse 1,5 mm', brett([{ fp: 'BarrelJack_CUI_PJ-102AH_Horizontal', ref: 'J1', at: [30, 28.3] }])]] as [string, Board][])
  for (const s of [{}, { lid: 'snap' }, { split: 5, airTop: 8 }, { split: -3 }] as Set[]) { const { c, checks } = await make(b, s), h = lidHits(c); ok(!h.length && !errs(checks).length, `${t}, ${JSON.stringify(s)}: ${h[0] ?? errs(checks)[0] ?? 'Deckel geht zu'}`) }

{
  // Klemmen dicht an dicht: Stege unter 1 mm zwischen den Ausschnitten fallen weg
  const bad: string[] = []
  for (const gap of [0, 0.5, 1, 1.5, 2, 3]) { const { c, checks } = await make(brett([{ fp: klemme(2), ref: 'J1', at: [18, 35.4] }, { fp: klemme(2), ref: 'J2', at: [18 + 10.16 + gap, 35.4] }, { fp: USB, ref: 'J3', at: [44 + gap, 36.35] }])); if (errs(checks).length || lidHits(c).length) bad.push(`${gap} mm: ${errs(checks)[0] ?? lidHits(c)[0]}`) }
  ok(!bad.length, `Stecker nebeneinander, 0 bis 3 mm Abstand${bad.length ? ': ' + bad.join(' | ') : ''}`)
}

console.log('Schnapphaken')
await fresh()
{
  const { c } = await make(platinen.usbled(), { lid: 'snap' }), usb = c.derived.openings.find(o => o.key === 'J1')!
  const gap = c.snaps.map(q => Math.abs(q.m[12] - usb.c.x)).filter((_, i) => c.snaps[i].m[1] < -0.9)[0]
  ok(c.snaps.length === 2 && gap > usb.pocket!.w / 2 + 4, `Haken steht ${gap?.toFixed(1)} mm neben der Mitte der USB-Öffnung`)
  for (const fit of [0, 0.15, 0.5, 0.9]) { const r = await make(brett(), { lid: 'snap', fit, wall: 3.6 }); ok(hooks(r.c, fmt).every(x => x.level === 'ok'), `Falzspiel ${fit}: ${hooks(r.c, fmt)[0].detail}`) }
  const round = await make(platinen.rund(), { lid: 'snap' })
  ok(round.c.unsnapped === true && round.c.columns.length === 4 && has(round.checks, 'warn', /verschraubt/) && !errs(round.checks).length, 'runde Platine: kein Platz für Haken, Deckel verschraubt mit Hinweis')
}

console.log('Falz und Boden')
await fresh()
for (const [t, b, s] of [['ohne Löcher, Boden 0,8', platine('q', rect(60, 40), [{ fp: 'SOIC-8_3.9x4.9mm_P1.27mm', ref: 'U1', at: [30, 20] }]), { lid: 'snap', floor: 0.8 }], ['Falz 9 mm', brett(), { lipH: 9 }], ['Trennfuge −4', brett(), { split: -4, lid: 'snap' }], ['Falz 10 mm, Schnapp', brett(), { lipH: 10, lid: 'snap' }]] as [string, Board, Set][]) {
  const { c, checks } = await make(b, s), z = c.derived.levels.z0 + 0.4, floor = c.solids.base.slice(z).area() / new w.CrossSection(c.outer.map(l => l.map(p => [p.x, p.y] as [number, number])), 'EvenOdd').area()
  ok(parts(c.solids.base) === 1 && !errs(checks).length && c.derived.levels.split - c.lip.h - 0.2 >= c.derived.levels.floorTop - 1e-6 && floor > 0.85, `${t}: Boden ganz (${Math.round(floor * 100)} %)${errs(checks)[0] ? ' – ' + errs(checks)[0] : ''}`)
}

console.log('Eingeschlossene Teile')
await fresh()
{
  for (const [t, y] of [['3 mm', 33], ['6 mm', 30]] as const) { const { c, checks } = await make(brett([{ fp: USB, ref: 'J7', at: [30, y] }])); ok(has(checks, 'warn', /J7 .*hinter der Platinenkante/) && c.derived.openings.some(o => o.key === 'J7' && !o.on), `USB ${t} hinter der Kante: Warnung mit Namen, Öffnung wählbar`) }
  const { c, checks } = await make(platinen.oled()), s = c.derived.shafts[0]
  const free = s && w.Manifold.cylinder(60, s.r, s.r, 32).translate([s.c.x, s.c.y, 0]).intersect(c.solids.lid).volume() < 0.01
  ok(free && s.z1 > c.derived.levels.zTop + 5 && !errs(checks).length, `Drehgeber: Achse geht durch den Deckel und steht ${(s.z1 - c.derived.levels.zTop).toFixed(1)} mm darüber`)
}

console.log('Laschen und Hutschiene')
await fresh()
for (const [t, b] of [['L', platinen.lform()], ['schmales L', platine('s', ELL_SCHMAL, [loch('H1', 4, 4), loch('H2', 76, 4)])], ['60 × 20', platine('k', rect(60, 20), vier20())]] as [string, Board][]) {
  const { c, checks } = await make(b, { lid: 'snap', tabs: { on: true, width: 14, hole: 4.5 }, din: { on: true } }), clip = c.solids.extras[0]
  ok(parts(c.solids.base) === 1 && !!c.clip && !errs(checks).length && clip.intersect(c.solids.base).volume() < 0.5, `${t}: Laschen fest an der Wand, Clip unter dem Boden${errs(checks)[0] ? ' – ' + errs(checks)[0] : ''}`)
}
function vier20() { return [loch('H1', 4, 4), loch('H2', 56, 16)] }
{
  // Schiene TS 35: Schenkel 1 mm dick, 35 mm breit, liegt an der Unterseite der Platte
  const clip = dinClip(w), rail = (y: number) => w.Manifold.cube([30, 35, 1], true).translate([0, y, -3.52])
  ok(clip.intersect(rail(0)).volume() < 0.01 && clip.intersect(rail(0).translate([0, 0, -1.2])).volume() > 5, 'Schiene liegt frei an der Platte und wird nach unten auf beiden Seiten gehalten')
  const y0 = 18.7, room = Array.from({ length: 40 }, (_, i) => i * 0.1).find(d => clip.intersect(w.Manifold.cube([18, 0.02, 3], true).translate([0, y0 + 0.02 + d, -7])).volume() > 0.01) ?? 0
  ok(room >= CLIP.travel - 0.05, `Rasthaken hat ${room.toFixed(1)} mm Luft bis zur nächsten Lage (mindestens ${CLIP.travel})`)
  for (const [floor, len] of [[2, 5], [5, 8], [8, 12]] as const) { const { c } = await make(brett(), { floor, din: { on: true } }); ok(c.clip?.length === len && has(seats(c, fmt), 'ok', /./), `Boden ${floor} mm: Clip-Schraube M3 × ${c.clip?.length}`) }
}

console.log('Schrauben, Schrift, Kappen, Taschen')
await fresh()
{
  const big = brett(); for (const g of big.footprints) for (const p of g.pads) { p.drill!.d = 6.4; p.size = { x: 6.4, y: 6.4 } }
  const { c, checks } = await make(big), bom = caseBom(c)
  ok(!errs(checks).length && c.derived.washer?.od === 9 && bom.some(l => /Unterlegscheibe M3, Ø 9/.test(l.name) && l.qty === 4), 'Löcher 6,4 mm: Scheibe Ø 9 mm in Stückliste und Prüfung')
  const T = (face: CaseText['face'], depth: number): CaseText => ({ id: 't', text: 'AB0', face, u: 0, v: 0, size: 6, rot: 0, depth, mode: 'engraved', separate: false })
  for (const [f, d] of [['top', 2.5], ['bottom', 5], ['front', 2]] as const) { const r = await make(brett(), { texts: [T(f, d)] }); ok(parts(r.c.solids.lid) === 1 && parts(r.c.solids.base) === 1 && !errs(r.checks).length && has(r.checks, 'warn', /mm tief/), `Gravur ${d} mm in ${f}: bleibt in der Wand, mit Warnung`) }
  for (const airTop of [0, 1, 2]) { const r = await make(brett([{ fp: TASTER, ref: 'SW1', at: [30, 20] }]), { airTop, mount: 'none' }), o = r.c.derived.openings[0], q = r.c.solids.extras[0].boundingBox(); ok(q.max[0] - q.min[0] > o.d! + 0.6, `Luft ${airTop} mm: Tastenkappe ${(q.max[0] - q.min[0]).toFixed(1)} mm breit, Loch ${o.d} mm, fällt nicht heraus`) }
  const lid = await make(brett([{ fp: USB, ref: 'J1', at: [30, 36.35] }])), p = lid.c.derived.openings[0]
  ok(p.pocket!.depth > lid.c.s.wall && skin(lid.c, fmt)[0].level === 'ok', 'USB-Tasche geht bewusst ganz durch die Wand statt 0,3 mm Haut zu lassen')
  const { c: f } = await make(brett(), { airTop: 20, fan: { on: true, size: 40, face: 'top', u: 0, v: 0 } }), fan = caseBom(f).find(l => /Lüfter an/.test(l.spec))
  ok(fan?.qty === 4 && /M3 × 16/.test(fan.name), `Lüfterschrauben: ${fan?.qty} × ${fan?.name}`)
  const few = await make(platine('w', rect(12, 10), []))
  ok((caseBom(few.c).find(l => /Gummifuß/.test(l.name))?.qty ?? 0) === few.c.feet.length && few.c.feet.length < 4, `Stückliste nennt ${few.c.feet.length} Füße, so viele Mulden gibt es`)
  const r30 = await make(platinen.usbled(), { cornerR: 30 })
  ok(!errs(r30.checks).length && has(r30.checks, 'warn', /Eckenradius/), 'Eckenradius 30 mm: kleiner gebaut, mit Hinweis')
  const slots = await make(platinen.usbled(), { ventsOn: true, vents: [{ id: 'v', face: 'bottom', u: 0, v: 0, n: 12, w: 2, l: 50, pitch: 3.2, along: 'u' }, { id: 'l', face: 'left', u: 0, v: 0, n: 3, w: 1.6, l: 14, pitch: 3.6, along: 'u' }] })
  ok(!errs(slots.checks).length && slots.c.notes.filter(x => /schlitze enden/.test(x)).length === 2, `Schlitze unter Domen und auf der Trennfuge enden davor${errs(slots.checks)[0] ? ' – ' + errs(slots.checks)[0] : ''}`)
}

console.log('Netzspannung')
await fresh()
{
  const { checks } = await make(platinen.relais(), { ventsOn: true, vents: [{ id: 'v', face: 'top', u: 0, v: 10, n: 4, w: 3, l: 30, pitch: 6, along: 'u' }] })
  ok(has(checks, 'warn', /Auf der Platine liegt Netzspannung/) && has(checks, 'warn', /Lüftungsschlitze.*Berührungsschutz/) && !(await make(platinen.usbled())).checks.some(c => c.id === 'mains'), 'Netzspannung und Schlitze darüber sind Warnungen, sonst keine')
  // Klemme mit L1 und N, ohne Schutzleiter: Nur die Namen sprechen für Netzspannung
  const led = platinen.relais(); led.nets = led.nets.map(n => ({ L: 'L1', PE: 'S3', L_SW: 'S1' })[n] ?? n)
  ok(has((await make(led)).checks, 'warn', /Offene Frage: .*(L1, N|N, L1).*NICHT geprüft/), 'L1 und N ohne Beleg: Rückfrage auch beim Gehäuse, kein Schweigen')
}

console.log('Druckplatte')
await fresh()
{
  const a = arrange([[216, 166], [216, 166], [20, 20]]); ok(a[0].plate === 0 && a[1].plate === 1 && arrange([[96, 76], [96, 76]])[1].plate === 0, 'zwei große Schalen auf zwei Platten, kleine zusammen')
  ok(arrange([[276, 76]])[0].rot === 45, '276 mm langes Teil liegt schräg')
  const { checks } = await make(platine('g', rect(400, 300), vier400()))
  ok(has(checks, 'warn', /passen nicht auf eine Druckplatte/), 'zu große Teile werden gemeldet')
  const inlay = await make(platinen.usbled(), { labels: { on: true, size: 4, depth: 0.6, separate: true } }), x = strFromU8(unzipSync(export3mfPlates(inlay.c.parts, 'x')[0])['3D/3dmodel.model'])
  ok(/<object id="\d+" type="model" name="Deckel"><components><component objectid="\d+"\/><component/.test(x), 'Schrift-Einlage steckt in der 3MF im Deckel')
}
function vier400() { return [loch('H1', 5, 5), loch('H2', 395, 5), loch('H3', 395, 295), loch('H4', 5, 295)] }

console.log('Gegenprobe: beschädigte Körper')
await fresh()
{
  const { c } = await make(brett([{ fp: USB, ref: 'J1', at: [30, 37.35] }]), { lid: 'snap' }), L = c.derived.levels, M = w.Manifold
  const hurt = (o: Partial<CaseBuild['solids']>): CaseBuild => { const solids = { ...c.solids, ...o }; return { ...c, solids, parts: c.parts.map((p, i) => i === 0 ? { ...p, mesh: toMesh(solids.base) } : i === 1 ? { ...p, mesh: toMesh(solids.lid) } : p) } }
  ok([pieces, lidPath, hooks, skin, seats].every(f => f(c, fmt).every(x => x.level === 'ok')), 'unbeschädigt: alle Prüfungen in Ordnung')
  ok(has(pieces(hurt({ lid: c.solids.lid.add(M.cube([2, 2, 2]).translate([30, -20, 1])) }), fmt), 'error', /2 getrennten/), 'loses Stück im Deckel wird gemeldet')
  ok(has(lidPath(hurt({ lid: c.solids.lid.add(M.cube([10, 0.9, 0.8]).translate([25, -41.2, -3])) }), fmt), 'error', /J1/), 'Falzsteg unter dem Stecker wird gemeldet')
  ok(has(lidPath(hurt({ base: c.solids.base.add(M.cube([3, 1, 2]).translate([10, 0.2, -2])) }), fmt), 'error', /Unterschale/), 'Nase in der Unterschale, an der der Deckel hängen bleibt, wird gemeldet')
  const n0 = c.snaps[0]
  ok(has(hooks(hurt({ lid: c.solids.lid.subtract(M.cube([3, 10, 1]).translate([-0.5, -5, n0.root - 0.6]).transform(n0.m)) }), fmt), 'error', /hängt nicht fest/), 'abgetrennter Haken wird gemeldet')
  ok(has(hooks(hurt({ base: c.solids.base.subtract(M.cube([3, 12, 4]).translate([0, -6, n0.z1 - 1]).transform(n0.m)) }), fmt), 'error', /greift nur/), 'Haken ohne Gegenhalt wird gemeldet')
  ok(has(skin(hurt({ base: c.solids.base.subtract(M.cube([10, 10, 1.5]).translate([25, -25, L.z0 + 0.4])) }), fmt), 'error', /nur 0,/), 'ausgehöhlter Boden wird gemeldet')
  ok(has(seats(hurt({ base: c.solids.base.subtract(M.cube([5, 10, 5]).translate([4.5, -9, -6])) }), fmt), 'error', /H1/), 'aufgeschnittener Dom wird gemeldet')
  const step = exportCaseStep(c.parts, 'x'), other = await make(brett([{ fp: USB, ref: 'J1', at: [30, 37.35] }]), { lid: 'snap', lipH: 6 })
  ok(!stepDiffers(step, c.parts) && !!stepDiffers(step, other.c.parts), 'STEP, die nicht zum Netz passt, wird gemeldet')
}

if (process.argv[2]) {
  await fresh()
  mkdirSync(process.argv[2], { recursive: true })
  const box = (c: CaseBuild) => [...c.derived.boxes.map(x => ({ m: w.Manifold.cube([2 * x.hl, 2 * x.hw, x.z1 - x.z0], true).rotate([0, 0, x.rot]).translate([x.c.x, x.c.y, (x.z0 + x.z1) / 2]), color: '#a9b0bb' })), { m: new w.CrossSection([c.derived.outline.map(p => [p.x, p.y] as [number, number])], 'NonZero').extrude(c.derived.levels.T).translate([0, 0, -c.derived.levels.T]), color: '#1f7a45' }]
  const save = (name: string, c: CaseBuild, from: Parameters<typeof drawCase>[1], text: string, cut?: Manifold, only?: (id: string) => boolean) => {
    const all = [{ m: c.solids.base, color: '#3b6fb0', id: 'base' }, { m: c.solids.lid, color: '#c06030', id: 'lid' }, ...c.solids.extras.map((m, i) => ({ m, color: '#ffd24a', id: c.parts[i + 2].id })), ...box(c).map(x => ({ ...x, id: 'teil' }))]
    writeFileSync(join(process.argv[2], name + '.png'), drawCase(all.filter(x => !only || only(x.id)).map(x => ({ mesh: toMesh(cut ? x.m.subtract(cut) : x.m), color: x.color })), from, 1200, text).png)
  }
  { const { c } = await make(demo()), j = c.derived.openings.find(o => o.key === 'J4')!; save('schnitt-demo-J4', c, 'front', 'Demo, Schnitt durch J4: Deckel in Endlage', w.Manifold.cube([400, 400, 400]).translate([-100, j.c.y - 400, -200])) }
  { const { c } = await make(platinen.usbled(), { lid: 'snap' }); save('haken-neben-usb', c, 'iso', 'Schnapphaken neben der USB-Buchse, ohne Unterschale', undefined, id => id !== 'base'); save('haken-neben-usb-zu', c, 'front', 'dieselbe Seite geschlossen') }
  { const { c } = await make(platinen.lform(), { lid: 'snap', din: { on: true } }); save('L-hutschiene', c, 'bottom', 'L-Form, Hutschienen-Clip von unten'); save('L-hutschiene-schraeg', c, 'iso', 'L-Form mit Hutschienen-Clip') }
}
console.log(failed ? `\n${failed} Prüfungen fehlgeschlagen` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
