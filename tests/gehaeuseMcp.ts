// Gehäuse aus dem Claude-Chat: Werkzeug „enclosure" über einen echten MCP-Client. Gerechnet wird wie im Schritt „Gehäuse",
// gespeichert in Board.case. Geprüft wird an den Körpern selbst, nicht nur an der Antwort.
//   npx tsx tests/gehaeuseMcp.ts [Ordner für Bilder]
import './fixtures/heim'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { closedMesh } from '../src/core/case/checks'
import { exportCaseStep } from '../src/core/case/export'
import { loadManifold } from '../src/core/case/manifold'
import { computeCase, type CaseResult } from '../src/core/case/studio'
import { CASE_MATERIAL_IDS, defaultCase, normalizeCase } from '../src/core/case/types'
import { loadProject, saveProject } from '../src/core/edit/project'
import { meshStep } from '../src/core/export/stepMesh'
import { importBoard } from '../src/core/importBoard'
import type { Board } from '../src/core/model'
import { Files } from '../src/mcp/files'
import { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'boardlab-gehaeuse-'))), work = join(root, 'Projekte'), away = join(root, 'fremd'), pics = process.argv[2]
mkdirSync(work); mkdirSync(away)
const srv = new McpServer({ name: 'b', version: '0' }), s = new Session(), c = new Client({ name: 't', version: '1' }); s.files = new Files([work], true); registerTools(srv, s)
{ const [a, b] = InMemoryTransport.createLinkedPair(); await srv.connect(a); await c.connect(b) }
type Out = { error: boolean; text: string; json: any; png?: Buffer }
const box = async (args: object): Promise<Out> => {
  const r = await c.callTool({ name: 'enclosure', arguments: args as never }) as { isError?: boolean; content: { type: string; text?: string; data?: string }[] }, img = r.content.find(x => x.type === 'image')
  const text = r.content.find(x => x.type === 'text')?.text ?? ''; let json: any = null; try { json = JSON.parse(text) } catch { /* Meldung */ }
  return { error: !!r.isError, text, json, ...(img ? { png: Buffer.from(img.data!, 'base64') } : {}) }
}
const set = (settings: object) => box({ action: 'change', settings })
const body = () => computeCase(s.need(), s.need().case)
const open = async () => { await c.callTool({ name: 'open_project', arguments: { path: 'demo' } }); s.files.project = '' }
/** Körper dicht, Platine passt, kein Fehler der Prüfungen */
const sound = (r: CaseResult) => r.parts.length >= 2 && r.parts.every(p => p.status === 'NoError' && p.volume > 0 && closedMesh(p.mesh)) && r.checks.find(x => x.id === 'pcbfit')?.level === 'ok' && !r.checks.some(x => x.level === 'error')
/** Liegt der Punkt (Gehäuse-Lage) im Kunststoff? Strahl nach oben, Schnitte zählen */
const inside = (r: CaseResult, x: number, y: number, z: number) => r.parts.some(({ mesh: { position: p, index: ix } }) => {
  let n = 0
  for (let i = 0; i < ix.length; i += 3) {
    const [a, b, e] = [3 * ix[i], 3 * ix[i + 1], 3 * ix[i + 2]], d = (p[b] - p[a]) * (p[e + 1] - p[a + 1]) - (p[e] - p[a]) * (p[b + 1] - p[a + 1]); if (Math.abs(d) < 1e-12) continue
    const u = ((x - p[a]) * (p[e + 1] - p[a + 1]) - (p[e] - p[a]) * (y - p[a + 1])) / d, v = ((p[b] - p[a]) * (y - p[a + 1]) - (x - p[a]) * (p[b + 1] - p[a + 1])) / d
    if (u >= 0 && v >= 0 && u + v <= 1 && p[a + 2] + u * (p[b + 2] - p[a + 2]) + v * (p[e + 2] - p[a + 2]) > z) n++
  }
  return n % 2 === 1
})

try {
  console.log('Ohne Projekt und ohne Umriss')
  ok(/kein Projekt geöffnet/.test((await box({ action: 'info' })).text), 'ohne Projekt: verständliche Meldung')
  await c.callTool({ name: 'new_project', arguments: { name: 'leer' } }); const empty = s.board!; s.board = { ...empty, outline: [] }
  ok(/noch keinen Umriss.*set_outline/.test((await box({ action: 'info' })).text), 'ohne Umriss: Meldung mit dem Weg')
  s.board = empty; let r = await box({ action: 'info' })
  ok(!r.error && r.json.checks.not_checked.length > 0 && r.json.heat.state === 'nicht geprüft', 'leere Platine: Gehäuse geht, Abstand und Wärme stehen als nicht geprüft da')

  console.log('Ansehen ändert nichts')
  await open(); const was = s.board!
  r = await box({ action: 'info' })
  ok(!r.error && r.json.saved_in_project === false && s.board === was && was.case === undefined, 'altes Projekt ohne Gehäuse: Startwerte gezeigt, Projekt unverändert')
  ok(r.json.size_mm.width > 80 && r.json.parts.length === 3 && r.json.checks.errors.length === 0 && r.json.holes.length === 4 && r.json.shopping.some((x: string) => /Gewindeeinsatz/.test(x)), `Maße, Teile, Löcher, Einkauf: ${r.json.size_mm.width} × ${r.json.size_mm.depth} × ${r.json.size_mm.height} mm`)
  ok(/Innenluft/.test(r.json.heat.summary) && r.json.heat.warnings.some((x: string) => /Ohne Leistung und deshalb nicht enthalten/.test(x)) && r.json.not_checked.some((x: string) => /Schutzart/.test(x)), 'Wärme mit Lücken genannt, Nichtgeprüftes steht dabei')
  const twin = await computeCase(was, undefined, {})
  ok(near(r.json.size_mm.height, twin.size.h, 0.06) && r.json.openings.length === twin.openings.length, 'gleiche Rechnung wie im Fenster')

  console.log('Jede Art')
  for (const lid of ['screw', 'snap']) for (const mount of ['insert', 'tapping', 'none']) for (const shape of ['auto', 'rect', 'contour']) {
    r = await set({ lid, mount, shape }); const g = await body()
    if (r.error || r.json.checks.errors.length || !sound(g) || s.need().case!.lid !== lid || s.need().case!.mount !== mount || s.need().case!.shape !== shape) ok(false, `${lid}, ${mount}, ${shape}: ${r.error ? r.text : r.json.checks.errors.join(' | ')}`)
  }
  ok(failed === 0, '2 Deckel × 3 Befestigungen × 3 Grundrisse: Körper dicht, Platine passt, keine Fehler')
  r = await box({ action: 'change', reset: true, settings: { wall_tabs: true, din_clip: true, feet: true, label_inlay: true }, vents: [{ face: 'back', count: 2, length: 10 }], openings: [{ key: 'J5', strain_relief: true }, { key: 'D1', mode: 'pipe' }, { key: 'SW1', mode: 'pass' }] })
  let g = await body()
  ok(!r.error && sound(g) && ['din', 'pipe:D1', 'labels'].every(id => g.parts.some(p => p.id === id)) && s.need().case!.openings.J5.strain === true && !g.parts.some(p => p.id === 'cap:SW1') && s.need().case!.vents.length > 0, `Wandlaschen, Hutschiene, Füße, Einlage, Schlitze, Lichtleiter: ${g.parts.map(p => p.id).join(', ')}`)
  r = await box({ action: 'change', reset: true, vents: 'suggest' }); ok(r.error && /kein warmes Bauteil bekannt/.test(r.text), 'ohne warmes Bauteil kein Vorschlag, mit Grund')
  const hot = Object.fromEntries(['U3', 'U2'].map(x => [x, 1.5])); s.board = { ...s.need(), inputs: { t: 1, v: { power: JSON.stringify(hot) } } }
  r = await box({ action: 'info' }); ok(r.json.heat.air_c > 30 || (console.log(r.json.heat), false), `im Projekt eingetragene Verlustleistung zählt: Innenluft ${r.json.heat.air_c} °C`)
  r = await box({ action: 'change', reset: true, vents: 'suggest' }); ok(!r.error && s.need().case!.ventsOn && s.need().case!.vents.some(v => v.face === 'top') && sound(await body()), 'Vorschlag für Lüftungsschlitze übernommen')
  r = await box({ action: 'change', reset: true, settings: { wall_tabs: true }, vents: 'suggest' }); ok(!r.error && s.need().case!.vents.every(v => v.face !== 'top'), 'Vorschlag beachtet die Wandmontage aus demselben Aufruf')
  s.board = { ...s.need(), inputs: undefined }
  for (const material of CASE_MATERIAL_IDS) { r = await set({ material }); if (r.error || s.need().case!.material !== material) ok(false, `Material ${material}`) }
  ok(true, `${CASE_MATERIAL_IDS.length} Kunststoffe durchgeschaltet`)

  console.log('Maße und Öffnungen')
  r = await box({ action: 'change', reset: true, settings: { wall: 3.15, air_top: 5, corner_radius: 5 } }); g = await body()
  ok(near(r.json.size_mm.height, twin.size.h + 3, 0.1) && near(g.levels.lidInner - g.levels.topParts, 5, 1e-6), 'mehr Luft oben: Gehäuse genau so viel höher')
  const next = (o: (typeof g.openings)[number], k: number) => g.openings.some(q => q !== o && q.on && q.kind === 'side' && q.n!.x * o.n!.x + q.n!.y * o.n!.y > 0.99 && Math.abs((q.c.x - o.c.x) * o.t!.x + (q.c.y - o.c.y) * o.t!.y - k * (o.width! / 2 + 4)) < Math.max(q.width!, q.pocket?.w ?? 0) / 2)
  for (const o of g.openings.filter(x => x.on && x.kind === 'side')) {
    // vom Stecker nach außen bis hinter die Wand: in der Mitte der Öffnung darf kein Kunststoff stehen, daneben schon
    const zm = (o.z0 + o.z1) / 2, hit = (side: number) => { for (let t = 0; t < 25; t += 0.2) if (inside(g, o.c.x + o.n!.x * t + o.t!.x * side + 1e-4, o.c.y + o.n!.y * t + o.t!.y * side + 1e-4, zm)) return true; return false }
    ok(!hit(0) && !hit(o.width! / 2 - 0.3) && !hit(-o.width! / 2 + 0.3) && (hit(o.width! / 2 + 4) || next(o, 1)), `${o.ref} (${o.label}): Öffnung sitzt am Stecker und geht durch, daneben steht die Wand`)
  }
  r = await box({ action: 'change', openings: [{ key: 'J1', label: 'LADEN', clearance: 0.8 }, { key: 'D2', on: false }] })
  ok(!r.error && r.json.openings.find((o: any) => o.key === 'J1').label === 'LADEN' && r.json.openings.find((o: any) => o.key === 'D2').on === false && s.need().case!.openings.J1.clearance === 0.8, 'Beschriftung, Spiel und An/Aus je Öffnung')
  await box({ action: 'change', openings: [{ key: 'J1', label: '' }] }); ok(!('label' in s.need().case!.openings.J1) && s.need().case!.openings.J1.clearance === 0.8, 'leere Beschriftung: wieder der Vorschlag, das Spiel bleibt')
  r = await box({ action: 'change', openings: [{ key: 'J1', on: false }] }); ok(r.json.checks.warnings.some((x: string) => /ausgeschaltet: J1/.test(x)), 'Stecker ohne Öffnung steht als Warnung da')
  await box({ action: 'change', openings: [{ key: 'J1', on: true }] })

  console.log('Beschriftung, Schlitze, Lüfter')
  r = await box({ action: 'change', texts: [{ text: 'Werkstatt', u: 0, v: 5 }] }); const id = r.json.texts[0].id; g = await body()
  ok(!r.error && sound(g) && s.need().case!.texts[0].face === 'top', 'neue Beschriftung auf dem Deckel')
  r = await box({ action: 'change', texts: [{ id, size: 9, inlay: true }] }); ok(r.json.texts.length === 1 && r.json.texts[0].size === 9 && r.json.texts[0].text === 'Werkstatt' && r.json.parts.some((p: any) => p.id === 'text:' + id), 'ändern über die id, der Rest bleibt; Einlage ist ein eigenes Teil')
  await box({ action: 'change', texts: [{ id, remove: true }] }); ok(s.need().case!.texts.length === 0, 'entfernen')
  r = await box({ action: 'change', vents: [{ face: 'top', count: 6, length: 20 }], fan: { size: 30, face: 'top', mount: 'outside', u: -20 } }); g = await body()
  ok(!r.error && g.parts.every(p => closedMesh(p.mesh)) && s.need().case!.vents[0].n === 6 && s.need().case!.fan!.on, 'eigene Schlitzreihe und Lüfter')
  await box({ action: 'change', vents: 'off', fan: { on: false } }); ok(!s.need().case!.ventsOn && s.need().case!.vents.length === 1 && !s.need().case!.fan!.on, 'ausgeschaltet, Angaben bleiben')
  r = await box({ action: 'change', settings: { cutouts: [{ face: 'front', v: 0, diameter: 5 }], heights: { J1: 6 } } }); g = await body()
  ok(!r.error && sound(g) && s.need().case!.cuts[0].shape === 'circle' && r.json.settings.cutouts.length === 1 && r.json.settings.heights.J1 === 6 && g.boxes.find((x: any) => x.ref === 'J1')!.z1 === 6, 'freier Ausschnitt und eigene Bauhöhe')
  await box({ action: 'change', settings: { cutouts: [], heights: { J1: 0 } } }); ok(!s.need().case!.cuts.length && !Object.keys(s.need().case!.heights).length, 'und wieder weg')

  console.log('Falsche Angaben')
  const still = s.board!, no = async (args: object, re: RegExp, what: string) => { const x = await box(args); ok(x.error && re.test(x.text) && s.board === still, `${what}: ${x.text.slice(0, 150)}`) }
  await no({ action: 'change', settings: { wall: 0.1 } }, /settings\.wall.*ab 0\.4 bis 10.*Wandstärke/s, 'zu dünne Wand')
  await no({ action: 'change', settings: { farbe: 'rot' } }, /farbe.*Mögliche Angaben in settings: lid, /s, 'unbekannte Einstellung')
  await no({ action: 'change', settings: { insert: 'M5' } }, /„M5" gibt es nicht\. Möglich: ck-m2x3/, 'unbekannter Gewindeeinsatz')
  await no({ action: 'change', settings: { colors: { lid: 'blau' } } }, /#rrggbb/, 'Farbe')
  await no({ action: 'change', openings: [{ key: 'J99', on: true }] }, /„J99" gibt es nicht\. Vorhanden: .*J1/, 'unbekannte Öffnung')
  await no({ action: 'change', openings: [{ key: 'J1', mode: 'pipe' }] }, /passt nicht/, 'Lichtleiter an der USB-Buchse')
  await no({ action: 'change', settings: { cutouts: [{ face: 'top', width: 5 }] } }, /diameter oder width und height/, 'Ausschnitt ohne Größe')
  await no({ action: 'change', settings: { heights: { X9: 5 } } }, /X9 hat keinen Körper/, 'Höhe für ein unbekanntes Bauteil')
  await no({ action: 'change', domes: { H9: false } }, /H9 gibt es nicht\. Vorhanden/, 'unbekanntes Loch')
  await no({ action: 'change', texts: [{ id: 't9', text: 'x' }] }, /„t9" gibt es nicht/, 'unbekannte Beschriftung')
  await no({ action: 'change' }, /mindestens eine Angabe/, 'change ohne Inhalt')
  await no({ action: 'view', settings: { lid: 'snap' } }, /gehört zu action "change"/, 'Änderung beim Ansehen')
  await no({ action: 'export', part: 'griff' }, /„griff" gibt es nicht\. Vorhanden: base, lid/, 'unbekanntes Teil')

  console.log('Bild')
  for (const [show, from] of [['closed', 'iso'], ['closed', 'iso_back'], ['open', 'iso'], ['board', 'top']] as const) {
    r = await box({ action: 'view', show, from, size: 900 })
    ok(!r.error && !!r.png && r.png.subarray(1, 4).toString() === 'PNG' && Math.max(r.png.readUInt32BE(16), r.png.readUInt32BE(20)) >= 880 && r.png.length > 8000, `${show}, ${from}: ${r.png?.readUInt32BE(16)} × ${r.png?.readUInt32BE(20)}, ${Math.round((r.png?.length ?? 0) / 1024)} KB`)
    if (pics && r.png) { mkdirSync(pics, { recursive: true }); writeFileSync(join(pics, `gehaeuse-${show}-${from}.png`), r.png) }
  }
  ok(s.board === still, 'Bilder ändern das Projekt nicht')

  console.log('Dateien')
  g = await body(); const vol = g.parts.reduce((m, p) => m + p.volume, 0)
  r = await box({ action: 'export' }); const f3 = r.json?.files?.[0] as string
  ok(!r.error && f3 === join(work, 'demo_Gehaeuse.3mf') && strFromU8(unzipSync(readFileSync(f3))['3D/3dmodel.model']).split('<object ').length - 1 >= g.parts.length, '3MF mit allen Teilen im freigegebenen Ordner')
  r = await box({ action: 'export', format: 'stl' })
  ok(!r.error && r.json.files.length === g.parts.length && r.json.files.every((f: string, i: number) => readFileSync(f).readUInt32LE(80) === g.parts[i].mesh.index.length / 3), `STL: ${r.json?.files?.length} Dateien, je Teil eine`)
  r = await box({ action: 'export', format: 'stl', part: 'lid', path: join(work, 'Deckel neu.stl') }); ok(r.json?.files?.[0] === join(work, 'Deckel neu.stl') && existsSync(r.json.files[0]), 'ein Teil unter eigenem Namen')
  r = await box({ action: 'export', part: 'test' }); ok(/Passstueck\.3mf$/.test(r.json?.files?.[0]) && /Bohrung/.test(r.json.info), 'Passstück')
  r = await box({ action: 'export', format: 'csv' }); ok(/Gewindeeinsatz/.test(readFileSync(r.json.files[0], 'utf8')), 'Stückliste')
  r = await box({ action: 'export', format: 'step' }); ok(!r.error && /ebene Facetten/.test(r.json.note), 'STEP geschrieben, die Facetten sind genannt')
  {
    const req = createRequire(import.meta.url), occt = await (req('occt-import-js') as () => Promise<{ ReadStepFile(d: Uint8Array, p: unknown): { success: boolean; meshes: { name: string; attributes: { position: { array: number[] } }; index: { array: number[] } }[] } }>)()
    const read = occt.ReadStepFile(readFileSync(r.json.files[0]), { linearUnit: 'millimeter' }), size = (m: typeof read.meshes[number]) => { const p = m.attributes.position.array, ix = m.index.array; let v = 0; for (let i = 0; i < ix.length; i += 3) { const [a, b, e] = [3 * ix[i], 3 * ix[i + 1], 3 * ix[i + 2]]; v += (p[a] * (p[b + 1] * p[e + 2] - p[b + 2] * p[e + 1]) - p[a + 1] * (p[b] * p[e + 2] - p[b + 2] * p[e]) + p[a + 2] * (p[b] * p[e + 1] - p[b + 1] * p[e])) / 6 } return v }
    const got = read.meshes.reduce((m, x) => m + size(x), 0)
    ok(read.success && read.meshes.length === g.parts.length && near(got, vol, vol * 0.001), `OpenCascade liest ${read.meshes.length} Körper mit ${(got / 1000).toFixed(2)} cm³ (Netz ${(vol / 1000).toFixed(2)})`)
    const w = await loadManifold()
    for (const more of [{ shape: 'contour' as const, cornerR: 5 }, { lid: 'snap' as const, tabs: { on: true, width: 14, hole: 4.5 }, din: { on: true } }]) {
      const q = await computeCase(was, { ...defaultCase(), ...more }), x = occt.ReadStepFile(new TextEncoder().encode(exportCaseStep(q.parts, 'Probe')), { linearUnit: 'millimeter' }), v = x.meshes.reduce((m, y) => m + size(y), 0), want = q.parts.reduce((m, y) => m + y.volume, 0)
      ok(x.success && x.meshes.length === q.parts.length && near(v, want, want * 0.001), `… auch ${Object.keys(more).join(', ')}: ${x.meshes.length} Körper, ${(v / 1000).toFixed(2)} cm³`)
    }
    let no = ''; try { meshStep([{ name: 'offen', color: '#000000', mesh: { position: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), index: Uint32Array.from([0, 1, 2]) } }], 'x') } catch (e) { no = (e as Error).message }
    ok(/nicht geschlossen/.test(no), 'ein offenes Netz wird kein STEP')
    // Sanduhr aus zwei Pyramidenstümpfen: Die drei Ecken der Taille liegen unter der Schreibgenauigkeit zusammen, lassen sich aber nicht verschmelzen
    const ring = (s: number, z: number) => [[s, 0, z], [-s, s, z], [-s, -s, z]].flat(), wall = (a: number, b: number) => [0, 1, 2].flatMap(i => { const j = (i + 1) % 3; return [a + i, a + j, b + j, a + i, b + j, b + i] })
    const waist = meshStep([{ name: 'taille', color: '#000000', mesh: { position: Float32Array.from([...ring(5, -5), ...ring(1e-6, 0), ...ring(5, 5)]), index: Uint32Array.from([0, 2, 1, ...wall(0, 3), ...wall(3, 6), 6, 7, 8]) } }], 'x').text
    ok(!/DIRECTION\('',\(0\.?0*,0\.?0*,0\.?0*\)\)/.test(waist), 'zusammenfallende Ecken: keine Richtung (0,0,0) in der STEP-Datei')
  }
  const strange = join(work, 'mein.3mf'); writeFileSync(strange, 'Handarbeit')
  r = await box({ action: 'export', path: strange }); ok(r.error && /wird nicht überschrieben/.test(r.text) && readFileSync(strange, 'utf8') === 'Handarbeit', 'fremde Datei bleibt stehen')
  r = await box({ action: 'export', path: strange, overwrite: true }); ok(!r.error && readFileSync(strange).length > 1000, 'nur mit overwrite')
  writeFileSync(join(away, 'x'), ''); r = await box({ action: 'export', path: away }); ok(r.error && /nicht freigegeben/.test(r.text) && readdirSync(away).length === 1, 'anderer Ordner: nicht freigegeben')
  r = await box({ action: 'export', path: join(work, 'x.step') }); ok(r.error && /format ist aber 3mf/.test(r.text), 'Endung passt nicht zum Format')
  // zwei von drei STL-Namen frei, einer fremd belegt: nichts schreiben
  const part = join(work, 'teil'); mkdirSync(part); writeFileSync(join(part, 'demo_Deckel.stl'), 'fremd'); r = await box({ action: 'export', format: 'stl', path: part }); ok(r.error && readdirSync(part).length === 1, 'ist ein Ziel belegt, entsteht keine Datei')
  await set({ wall: 0.9 }); r = await box({ action: 'export', path: join(work, 'duenn.3mf') }); ok(r.error && /hat Fehler: .*Wand 0,9 mm/.test(r.text) && !existsSync(join(work, 'duenn.3mf')), 'Gehäuse mit Fehlern wird nicht ausgegeben')
  r = await box({ action: 'export', path: join(work, 'duenn.3mf'), despite_errors: true }); ok(!r.error && r.json.errors.length > 0, 'auf Wunsch doch, mit den Fehlern in der Antwort')
  s.board = still

  console.log('Im Projekt gespeichert')
  await box({ action: 'change', reset: true, settings: { lid: 'snap', material: 'ASA' }, openings: [{ key: 'J1', label: 'LADEN' }] })
  const back = loadProject(saveProject(s.need())); ok(JSON.stringify(back.case) === JSON.stringify(s.need().case) && normalizeCase(back.case).lid === 'snap', 'übersteht Speichern und Laden')
  const old = loadProject(saveProject(was)); s.board = old; r = await box({ action: 'info' }); ok(!r.error && old.case === undefined && s.board === old, 'altes Projekt ohne Gehäuse bleibt ohne, bis etwas geändert wird')
  const { shape: _a, edge: _b, pockets: _c, rest: _d, labels: _e, ...older } = defaultCase(); s.board = { ...old, case: older as never }
  r = await set({ material: 'ABS' }); const kept = s.need().case!; ok(!r.error && kept.shape === 'contour' && kept.edge === 0 && !kept.pockets && !kept.labels.on && kept.material === 'ABS', 'vor dieser Fassung gespeichertes Gehäuse behält seine Form, gedruckte Teile passen weiter')

  console.log('Anbauteile und Netzspannung')
  s.board = { ...old, case: { ...defaultCase(), addons: [{ id: 'a', key: 'k', name: 'Halter', face: 'bottom', u: 0, v: 0, rot: 0, merge: true }] } }
  r = await box({ action: 'info' }); ok(r.json.notes.some((x: string) => /Halter.*nur das BoardLab-Fenster/.test(x)), 'Anbauteil aus STEP: als fehlend genannt')
  r = await box({ action: 'export', path: join(work, 'halter.3mf') }); ok(r.error && /im Fenster ausgeben/.test(r.text), '… und keine Datei ohne dieses Teil')
  await set({ wall: 2.7 }); ok(s.need().case!.addons.length === 1, 'eine Änderung lässt es im Projekt')
  const mains = importBoard('netz.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
    (net 0 "") (net 1 "L") (net 2 "N")
    (footprint "TerminalBlock:TerminalBlock_1x02_P5.08mm" (layer "F.Cu") (at 5 15 90) (property "Reference" "J1") (property "Value" "AC 230V") (attr through_hole)
      (pad "1" thru_hole circle (at 0 0) (size 2.4 2.4) (drill 1.3) (layers "*.Cu" "*.Mask") (net 1 "L")) (pad "2" thru_hole circle (at 5.08 0) (size 2.4 2.4) (drill 1.3) (layers "*.Cu" "*.Mask") (net 2 "N")))
    (gr_rect (start 0 0) (end 50 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`)) as Board
  s.board = mains; r = await box({ action: 'info' })
  ok(!r.error && r.json.not_checked.some((x: string) => /Netzspannung auf der Platine \(L, N\).*Schutz gegen Berühren ist nicht geprüft.*Fachkraft/.test(x)), 'Netzspannung: Berührungsschutz steht als nicht geprüft da')
  s.board = { ...mains, nets: ['', 'L1', 'N'], footprints: mains.footprints.map(f => ({ ...f, value: 'Klemme' })) }; r = await box({ action: 'info' })
  ok(!r.error && r.json.not_checked.some((x: string) => /Offene Frage: Führen L1, N Netzspannung.*Berühren ist dann nicht geprüft/.test(x)), 'L1 und N ohne Beleg: Rückfrage, auch zum Berührungsschutz')
} finally { await c.close(); rmSync(root, { recursive: true, force: true }) }
console.log(failed ? `\n${failed} Fehler` : '\nGehäuse aus dem Chat: alles in Ordnung')
process.exit(failed ? 1 : 0)
