// Bau von Hand über die MCP-Werkzeuge (schematic_apply, place_parts, set_outline, add_hole, set_net_rules, reroute_nets):  npx tsx tests/hand.ts
// Geprüft wird über einen echten MCP-Client, so wie Claude die Werkzeuge aufruft. Alle Platinen sind selbst gebaut.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Files } from '../src/mcp/files'
import { Session, setAppLibraryDir } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'
import { REPLACED } from '../src/mcp/handTools'
import { runDrc } from '../src/core/drc'
import { loopCurves } from '../src/core/sketch/build'
import { exportKicadPcb } from '../src/core/kicad/exportPcb'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
setAppLibraryDir(resolve('resources/grundbibliothek'))
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'boardlab-hand-')))
const srv = new McpServer({ name: 'b', version: '0' }), s = new Session(); s.files = new Files([root], true); registerTools(srv, s)
const [a, b] = InMemoryTransport.createLinkedPair(); await srv.connect(a); const c = new Client({ name: 't', version: '1' }); await c.connect(b)
type Out = { error: boolean; text: string; json: any }
const call = async (name: string, args: object = {}): Promise<Out> => {
  const r = await c.callTool({ name, arguments: args as never }) as { isError?: boolean; content: { type: string; text?: string }[] }
  const text = r.content.find(x => x.type === 'text')?.text ?? ''; let json: unknown = null; try { json = JSON.parse(text) } catch { /* Fehlertext */ }
  return { error: !!r.isError, text, json }
}
const fp = (ref: string) => s.need().footprints.find(f => f.ref === ref)!
const netOf = (ref: string, pad: string) => s.need().nets[fp(ref).pads.find(p => p.num === pad)!.net]
const near = (x: number, y: number, tol = 0.02) => Math.abs(x - y) <= tol

console.log('Werkzeugliste')
const tools = (await c.listTools()).tools, names = new Set(tools.map(t => t.name))
ok(['schematic_apply', 'place_parts', 'set_outline', 'add_hole', 'set_net_rules', 'reroute_nets'].every(n => names.has(n)), 'Handwerkzeuge sind angemeldet')
ok(Object.entries(REPLACED).every(([old, neu]) => !names.has(old) && names.has(neu)), 'ersetzte Einzelwerkzeuge stehen nicht in der Liste, ihr Ersatz schon')
// ohne die Werkzeuge für EasyEDA: Sie stehen nur da, wo das Programm installiert ist
const listed = JSON.stringify(tools.filter(t => !t.name.startsWith('easyeda_'))).length
ok(listed < 46_800, `Liste ${listed} Zeichen (höchstens 46 800)`)

console.log('Schaltplan in einem Aufruf')
await call('new_project', { name: 'Handprobe' })
const parts = [{ refs: ['U1'], symbol: 'Timer:NE555D' }, { refs: ['R1-R2'], symbol: 'R', value: '10k', footprint: '0603' }, { refs: ['C1', 'C2'], symbol: 'C', value: '100n', footprint: '0603' }]
const nets = { GND: ['U1:GND', 'C1.2', 'C2.2'], VCC: ['U1:VCC', 'U1.4', 'R1.1', 'C1.1'], DIS: ['U1.7', 'R1.2', 'R2.1'], THR: ['U1.6', 'U1.2', 'R2.2', 'C2.1'] }
const stand = () => JSON.stringify([s.board])
let was = stand(), r = await call('schematic_apply', { parts: [...parts, { refs: ['X1'], symbol: 'Device:GibtEsNicht' }], nets: { ...nets, FALSCH: ['U1.99', 'Q9.1', 'kaputt'] } })
ok(r.error && r.text.startsWith('Nichts geändert') && ['GibtEsNicht', '„99"', 'Q9', '„kaputt"'].every(x => r.text.includes(x)), 'alle Fehler auf einmal genannt')
ok(stand() === was, 'ganz oder gar nicht: nichts geändert')
r = await call('schematic_apply', { parts, nets, dry_run: true })
ok(!r.error && r.json.dry_run === true && stand() === was, 'dry_run rechnet nur vor')
r = await call('schematic_apply', { parts, nets })
ok(!r.error && r.json.parts === 5 && r.json.board.placed === 5, 'fünf Teile im Schaltplan und neben der Platine')
ok(JSON.stringify(r.json.open_pins) === JSON.stringify({ U1: r.json.open_pins.U1 }) && /3/.test(JSON.stringify(r.json.open_pins.U1)) && /5/.test(JSON.stringify(r.json.open_pins.U1)), 'nicht belegte Pins 3 und 5 gemeldet')
ok(netOf('U1', '1') === 'GND' && netOf('U1', '8') === 'VCC' && netOf('U1', '6') === 'THR', 'Pins nach Name und Nummer verbunden')
ok(/R_0603_1608Metric/.test(JSON.stringify(s.sch().symbols.find(y => y.ref === 'R2'))), 'Kurzform 0603 aufgelöst')
r = await call('schematic_apply', { nc: ['U1.*'] })
ok(!r.error && !Object.keys(r.json.open_pins).length && /3/.test(JSON.stringify(r.json.left_open)), 'nc "U1.*" gibt die übrigen Pins frei und nennt sie')
was = stand(); r = await call('schematic_apply', { nets: { GND: ['R1.1'] } })
ok(r.error && /R1\.1.*VCC/.test(r.text) && stand() === was, 'Pin an fremdem Netz wird abgelehnt')
r = await call('schematic_apply', { disconnect: ['R2.2'], nets: { CTL: ['R2.2'] } })
ok(!r.error && netOf('R2', '2') === 'CTL' && netOf('U1', '6') === 'THR', 'Pin umgehängt')
await call('schematic_apply', { disconnect: ['R2.2'], nets: { THR: ['R2.2'] } })

console.log('Umriss')
r = await call('set_outline', { shape: 'rect', width: 50, height: 40, radius: 3 })
ok(!r.error && loopCurves(s.need().outline[0]).filter(q => q.t === 'arc').length === 4, 'vier echte Eckbögen')
ok((exportKicadPcb(s.need()).match(/gr_arc/g) ?? []).length >= 4, 'Bögen bleiben im KiCad-Export')
r = await call('set_outline', { shape: 'rect', width: 30, height: 20, radius: 15 }); ok(r.error && /höchstens 10/.test(r.text), 'zu großer Radius nennt den größten erlaubten')
was = stand(); r = await call('set_outline', { shape: 'polygon', points: [{ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 20, y: 0 }, { x: 0, y: 20 }] }); ok(r.error && stand() === was, 'überschlagener Umriss abgelehnt')

console.log('Bauteile setzen')
r = await call('place_parts', { items: [{ refs: ['U1'], x: 25, y: 20 }, { refs: ['C1'], next_to: 'U1:VCC' }, { refs: ['R1', 'R2'], arrange: 'row', pitch: 4, x: 20, y: 32 }, { refs: ['C2'], next_to: 'U1.6' }] })
ok(!r.error && !r.json.problems.length && !r.json.failed, 'vier Einträge ohne Kollision')
ok(r.json.mm_to_pin.C1 < 3.5, `Stützkondensator ${r.json.mm_to_pin.C1} mm vom Pin`)
ok(near(fp('R2').at.x - fp('R1').at.x, 4) && near(fp('R1').at.y, fp('R2').at.y), 'Reihe mit Teilung 4 mm')
ok(!runDrc(s.need()).violations.some(v => v.kind === 'overlap'), 'Regelprüfung sieht auch keine Kollision')
const d0 = { x: fp('R2').at.x - fp('R1').at.x, y: fp('R2').at.y - fp('R1').at.y }
await call('place_parts', { items: [{ refs: ['R1', 'R2'], arrange: 'group', dx: 1, dy: -1 }] })
ok(near(fp('R2').at.x - fp('R1').at.x, d0.x) && near(fp('R2').at.y - fp('R1').at.y, d0.y), 'Gruppe behält ihre Lage zueinander')
r = await call('place_parts', { items: [{ refs: ['C2'], x: 25, y: 20 }], dry_run: true })
ok(!r.error && r.json.problems.some((t: string) => /C2/.test(t) && /U1/.test(t) && /mm verschieben/.test(t)), 'Kollision mit Weg, der sie löst')
await call('place_parts', { items: [{ refs: ['U1'], lock: true }] })
const at = JSON.stringify(fp('U1').at)
ok((await call('place_parts', { items: [{ refs: ['U1'], dx: 2 }] })).error && (await call('move_component', { ref: 'U1', x: 3 })).error && JSON.stringify(fp('U1').at) === at, 'festgesetztes Teil bleibt liegen, auch bei move_component')
{
  // auto_place ordnet um festgesetzte Teile und Löcher herum an, statt abzulehnen
  const save = s.need(); await call('add_hole', { size: 'M3', corners: 4 })
  const holes = () => JSON.stringify(s.need().footprints.filter(f => /^H\d/.test(f.ref)).map(f => f.at)), h0 = holes(); r = await call('auto_place')
  ok(!r.error && r.json.fixed.includes('U1') && r.json.fixed.length === 5 && JSON.stringify(fp('U1').at) === at && holes() === h0 && !runDrc(s.need()).violations.some(v => v.kind === 'overlap'), 'auto_place lässt festgesetzte Teile und Löcher stehen und ordnet den Rest ohne Überdeckung')
  const before = JSON.stringify(s.need().footprints.map(f => f.at)); s.cancelled = () => true; r = await call('auto_place'); s.cancelled = undefined
  ok(r.error && JSON.stringify(s.need().footprints.map(f => f.at)) === before, 'Abbruch: auto_place endet, die Platine bleibt, wie sie war')
  s.deadline = Date.now() + 3000; const t0 = Date.now(); r = await call('auto_place'); s.deadline = 0
  ok(!r.error && Date.now() - t0 < 6000, `knappe Restzeit: auto_place liefert trotzdem ein Ergebnis (${Date.now() - t0} ms)`)
  s.board = save
}
r = await call('place_parts', { items: [{ refs: ['C1'], nextto: 'U1' }] })
ok(r.error && /nextto/.test(r.text) && /next_to/.test(r.text) && !/Invalid arguments/.test(r.text), 'falscher Schlüssel: deutsch, mit den möglichen Namen')
r = await call('place_parts', { items: [{ refs: ['R1'], dx: 0.5 }, { refs: ['C2'], next_to: 'U7.1' }] })
ok(r.error || (r.json.failed.length === 1 && /U7/.test(r.json.failed[0])), 'unbekanntes Ziel wird benannt')

console.log('Netzregeln, verlegen, neu verlegen')
r = await call('set_net_rules', { rules: [{ nets: ['VCC'], current: 1 }, { nets: ['GND'], pour: ['bottom'] }] })
ok(!r.error && s.need().pours?.length === 1, 'Strom und Fläche in einem Aufruf')
{ const n = s.need().pours?.length; s.easyLock = t => t === 'add_pour' ? 'gesperrt' : undefined; const f = await call('set_net_rules', { rules: [{ nets: ['GND'], pour: ['top'] }] }), w = await call('set_net_rules', { rules: [{ nets: ['VCC'], width: 0.3 }], dry_run: true }); ok(f.error && /easyeda_board pours/.test(f.text) && s.need().pours?.length === n && !w.error, 'EasyEDA-Projekt: keine Fläche über die Netzregeln, Breite geht'); s.easyLock = undefined }
r = await call('set_net_rules', { rules: [{ nets: ['GIBTSNICHT'], width: 1 }] }); ok(r.error && /Vorhanden:/.test(r.text), 'unbekanntes Netz: vorhandene genannt')
r = await call('route_all'); ok(!r.error && r.json.open_after === 0, 'alles verbunden')
const others = () => JSON.stringify(s.need().tracks.filter(t => s.need().nets[t.net] !== 'DIS')); was = others()
r = await call('reroute_nets', { nets: ['DIS'] }); ok(!r.error && r.json.after.open === 0 && others() === was, 'nur das genannte Netz neu verlegt')
r = await call('reroute_nets', { nets: ['VCC'], width: 0.1 }); ok(r.error && /set_net_rules/.test(r.text), 'Breite unter der Netzregel abgelehnt')
// Bauteil auf eine fremde Bahn setzen: Bahn muss weg, sonst Kurzschluss
{
  const t = s.need().tracks.filter(x => s.need().nets[x.net] === 'DIS').sort((x, y) => Math.hypot(y.a.x - y.b.x, y.a.y - y.b.y) - Math.hypot(x.a.x - x.b.x, x.a.y - x.b.y))[0]
  await call('place_parts', { items: [{ refs: ['C2'], x: (t.a.x + t.b.x) / 2 - 0.775, y: (t.a.y + t.b.y) / 2, rotation: 0 }] })
  ok(!runDrc(s.need()).violations.some(v => v.kind === 'short'), 'fremde Bahn unter dem neuen Pad gelöst, kein Kurzschluss')
}

console.log('Löcher')
r = await call('add_hole', { size: 'M3', corners: 4 })
ok(!r.error && ['H1', 'H2', 'H3', 'H4'].every(h => fp(h)?.locked) && near(fp('H1').pads[0].drill!.d, 3.2), 'vier M3-Löcher, 3,2 mm, festgesetzt')
ok((s.need().pourCutouts ?? []).filter(q => /^H\d$/.test(q.part ?? '')).length === 4, 'je Loch eine Sperrzone, die zum Loch gehört')

console.log('Speichern und laden')
r = await call('save_project', { path: 'hand' }); ok(!r.error, 'gespeichert')
r = await call('open_project', { path: r.json.saved }); ok(!r.error && fp('U1').locked === true && !fp('C1').locked, 'Festsetzung übersteht Speichern und Laden')

console.log('Rahmen und gedrehte Bauteile')
await call('new_project', { name: 'Rahmen' })
r = await call('set_outline', { shape: 'frame', width: 40, height: 40, radius: 4, frame: { span: 100, arm_width: 9, motor_hole: 7 } })
ok(!r.error && s.need().outline.length === 5 && loopCurves(s.need().outline[1]).every(q => q.t !== 'line'), 'Rahmen mit vier runden Motorlöchern')
await call('schematic_apply', { parts: [{ refs: ['J1'], symbol: 'Connector_Generic:Conn_01x04', footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical' }, { refs: ['C1'], symbol: 'C', footprint: '0603' }], nets: { GND: ['J1.1', 'C1.2'], V: ['J1.2', 'C1.1'] } })
r = await call('place_parts', { items: [{ refs: ['J1'], x: 50, y: 50, rotation: 45 }, { refs: ['C1'], next_to: 'J1.2' }] })
ok(!r.error && !r.json.problems.length && r.json.mm_to_pin.C1 < 4 && Math.abs(((fp('C1').rot % 90) + 90) % 90 - 45) < 0.01, `am 45° gedrehten Stecker ausgerichtet, ${r.json?.mm_to_pin?.C1} mm`)

console.log('Alte Namen')
await call('new_project', { name: 'Alt' })
ok(!(await call('schematic_add_part', { symbol: 'Device:R', ref: 'R1' })).error, 'schematic_add_part geht weiter, ohne angeboten zu werden')
await c.close(); rmSync(root, { recursive: true, force: true })
console.log(failed ? `${failed} Fehler` : 'Alles in Ordnung')
process.exit(failed ? 1 : 0)
