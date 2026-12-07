// MCP-Server über das echte Protokoll durchspielen:  npx tsx tests/mcp.ts
// Startet den Server als Kindprozess und baut darüber einen kleinen Entwurf (NE555 treibt eine LED).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { importBoard } from '../src/core/importBoard'
import { buildNetlist } from '../src/core/schematic/schematic'
import { libraryDir } from '../src/mcp/session'
import { isGrundbibliothek } from '../src/net/grundbibliothek'

if (!existsSync(join(libraryDir(), 'index', 'symbols.json'))) { console.log('(Bauteilbibliothek nicht gefunden – MCP-Test übersprungen)'); process.exit(0) }
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const client = new Client({ name: 'test', version: '1' })
// Mit dem Argument "cmd" läuft der Test über das Startskript boardlab-mcp.cmd aus einem fremden Arbeitsordner – so wie Claude es startet
const viaCmd = process.argv[2] === 'cmd'
// Ohne „env" reicht das SDK nur eine Grundumgebung (PATH, APPDATA …) durch – BOARDLAB_LIB käme beim Server nicht an,
// und der Test prüfte eine andere Bibliothek als die, nach der oben gefragt wird.
const env = Object.fromEntries(Object.entries(process.env).filter((kv): kv is [string, string] => kv[1] !== undefined))
await client.connect(new StdioClientTransport(viaCmd
  ? { command: 'cmd', args: ['/c', join(process.cwd(), 'boardlab-mcp.cmd')], cwd: tmpdir(), env, stderr: 'ignore' }
  : { command: process.execPath, args: ['--import', 'tsx', 'src/mcp/server.ts'], env, stderr: 'ignore' }))
type Res = { isError?: boolean; content: { type: string; text: string }[] }
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await client.callTool({ name, arguments: args }) as Res
  if (r.isError) throw new Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}
const fails = async (name: string, args: Record<string, unknown>) => { try { await call(name, args); return '' } catch (e) { return (e as Error).message } }

console.log('Werkzeuge')
const tools = (await client.listTools()).tools
ok(tools.length >= 20 && tools.every(t => t.description && t.inputSchema), `${tools.length} Werkzeuge mit Beschreibung und Schema`)
ok(/kein Projekt/i.test(await fails('project_summary', {})), 'ohne Projekt kommt eine verständliche Meldung')

console.log('Bibliothek')
const hits = await call('search_library', { query: 'NE555', kind: 'symbol', limit: 5 })
ok(hits.hits.some((h: { id: string }) => h.id === 'Timer:NE555D'), 'Suche findet Timer:NE555D')
// Server und Test benutzen dieselbe Bibliothek: nur bei der Grundbibliothek trägt das Suchergebnis den Hinweis auf die volle Bibliothek
ok(Boolean(hits.note) === isGrundbibliothek(libraryDir()), `Server nutzt dieselbe Bibliothek wie der Test (${isGrundbibliothek(libraryDir()) ? 'Grundbibliothek, mit Hinweis' : 'volle Bibliothek, ohne Hinweis'})`)
const ne = await call('get_symbol', { id: 'Timer:NE555D' })
ok(ne.pins.length === 8 && ne.pins.find((p: { number: string }) => p.number === '3').name === 'Q' || ne.pins.find((p: { number: string }) => p.number === '3').name === 'OUT', `NE555D: 8 Pins, Pin 3 = ${ne.pins.find((p: { number: string }) => p.number === '3').name}, Footprint ${ne.footprint}`)
ok(/search_library/.test(await fails('get_symbol', { id: 'Gibt:EsNicht' })), 'unbekanntes Symbol: Meldung nennt den Ausweg')
const fp = await call('get_footprint', { id: 'Resistor_SMD:R_0603_1608Metric' })
ok(fp.pads.length === 2 && fp.mounting === 'SMD', 'Footprint 0603: zwei SMD-Pads')

console.log('Schaltplan')
await call('new_project', { name: 'Blinker', width: 40, height: 30 })
const u1 = await call('schematic_add_part', { symbol: 'Timer:NE555D' })
const r1 = await call('schematic_add_part', { symbol: 'Device:R', value: '330', footprint: 'Resistor_SMD:R_0603_1608Metric' })
const d1 = await call('schematic_add_part', { symbol: 'Device:LED', value: 'rot', footprint: 'LED_SMD:LED_0603_1608Metric' })
const c1 = await call('schematic_add_part', { symbol: 'Device:C', value: '100n' })
ok([u1.ref, r1.ref, d1.ref, c1.ref].join() === 'U1,R1,D1,C1' && !!u1.footprint && !c1.footprint && !!c1.note, 'vier Bauteile, Bezeichner automatisch, fehlender Footprint wird angemerkt')
ok(/schon vergeben/.test(await fails('schematic_add_part', { symbol: 'Device:R', ref: 'R1' })), 'doppelter Bezeichner wird abgelehnt')
await call('schematic_set_part', { ref: 'C1', footprint: 'Capacitor_SMD:C_0603_1608Metric' })
const gnd = await call('schematic_connect', { net: 'GND', pins: ['U1.1', 'D1.1', 'C1.2'] })
await call('schematic_connect', { net: '+5V', pins: ['U1.8', 'U1.4', 'C1.1'] })
const out = await call('schematic_connect', { net: 'OUT', pins: ['U1.3', 'R1.1'] })
const led = await call('schematic_connect', { pins: ['R1.2', 'D1.2'] })
ok(gnd.pins.join() === 'C1.2,D1.1,U1.1' && out.pins.join() === 'R1.1,U1.3', 'Netze GND und OUT wie verlangt')
ok(led.net === 'N_R1_2' && led.pins.length === 2, 'Netz ohne Namen bekommt einen: ' + led.net)
ok(/hängt schon am Netz OUT/.test(await fails('schematic_connect', { net: 'GND', pins: ['U1.3'] })), 'versehentliches Kurzschließen zweier Netze wird abgelehnt')
ok(/keinen Pin 9.*Pins:/.test(await fails('schematic_connect', { net: 'X', pins: ['U1.9'] })), 'falsche Pinnummer: Meldung listet die Pins')
const again = await call('schematic_connect', { net: 'OUT', pins: ['U1.3'] })
ok(again.unchanged?.length === 1, 'nochmal verbinden ändert nichts')
let nl = await call('schematic_netlist')
ok(nl.issues.filter((i: { text: string }) => /nicht angeschlossen/.test(i.text)).length === 4, `offene Pins werden gemeldet (${nl.issues.length} Hinweise)`)
await call('schematic_mark_unconnected', { pins: ['U1.2', 'U1.5', 'U1.6', 'U1.7'] })
nl = await call('schematic_netlist')
ok(nl.issues.length === 1 && /Netz \+5V hat keine Quelle/.test(nl.issues[0].text) && nl.nets.length === 4 && nl.parts.length === 4, 'danach bleibt ein Hinweis: +5V hat noch keine Quelle (kein Stecker im Entwurf); 4 Netze, 4 Bauteile')
const dis = await call('schematic_disconnect', { pins: ['C1.1'] })
ok(!dis.nets.find((n: { name: string }) => n.name === '+5V').pins.some((p: string) => p.startsWith('C1.1')), 'Lösen entfernt den Pin aus dem Netz')
await call('schematic_connect', { net: '+5V', pins: ['C1.1'] })

console.log('Platine')
const sync = await call('sync_to_board')
ok(sync.placed.join() === 'C1,D1,R1,U1' && sync.missing_footprint.length === 0 && sync.pins_without_pad.length === 0, `übernommen: ${sync.placed.join()} – ${sync.pads_changed} Pads mit Netz`)
ok(sync.check.open_connections > 0, `offene Verbindungen im Layout: ${sync.check.open_connections}`)
let comps = await call('list_components')
ok(comps.length === 4 && comps.every((c: { outside_board?: boolean }) => c.outside_board), 'alle neuen Bauteile liegen neben der Platine')
await call('move_component', { ref: 'U1', x: 12, y: 15 })
await call('move_component', { ref: 'R1', x: 24, y: 12, rotation: 90 })
await call('move_component', { ref: 'D1', x: 32, y: 12 })
const cm = await call('move_component', { ref: 'C1', x: 12, y: 6 })
ok(cm.x === 12 && cm.y === 6 && !cm.outside_board, 'Bauteile auf die Platine gesetzt')
comps = await call('list_components')
const pad = (ref: string, n: string) => comps.find((c: { ref: string }) => c.ref === ref).pads.find((p: { number: string }) => p.number === n)
ok(pad('U1', '3').net === 'OUT' && pad('D1', '1').net === 'GND' && pad('R1', '2').net === 'N_R1_2', 'Pads tragen die Netze des Schaltplans')
const a = pad('R1', '2'), b = pad('D1', '2')
const before = (await call('check_layout')).open_total
const tr = await call('add_track', { net: 'N_R1_2', layer: 'top', points: [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }] })
const after = await call('check_layout')
ok(after.open_total === before - 1 && tr.check.shorts === 0, `eine Leiterbahn schließt eine Verbindung (${before} → ${after.open_total} offen), kein Kurzschluss`)
ok(/gibt es auf der Platine nicht/.test(await fails('add_track', { net: 'NIX', layer: 'top', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] })), 'unbekanntes Netz wird abgelehnt')
const nets = await call('list_nets', { name: 'gnd' })
ok(nets[0]?.pins.join() === 'C1.2,D1.1,U1.1', 'Netzliste der Platine: GND = ' + nets[0]?.pins.join())

console.log('Netzübersicht und Netzfarben')
type Ov = { name: string; pads: number; status: string; open: number; color: string | null }
const ov = await call('net_overview', {})
ok(ov.nets.find((n: Ov) => n.name === 'GND')?.pads === 3 && ov.nets.every((n: Ov) => ['routed', 'open', 'single', 'empty'].includes(n.status)), `Übersicht: ${ov.total} Netze, GND mit 3 Pads`)
ok(ov.nets.reduce((sum: number, n: Ov) => sum + n.open, 0) === after.open_total, `offene Verbindungen wie check_layout (${after.open_total})`)
const openOnly = await call('net_overview', { status: 'open' })
ok(openOnly.nets.length > 0 && openOnly.nets.every((n: Ov) => n.status === 'open'), 'Filter „open" liefert nur offene Netze')
await call('set_net_color', { net: 'OUT', color: '#ff8800' })
ok((await call('get_rules')).rules.netColors?.OUT === '#ff8800' && (await call('net_overview', { name: 'OUT' })).nets[0]?.color === '#ff8800', 'Netzfarbe OUT gesetzt und in der Übersicht sichtbar')
ok(/gibt es auf der Platine nicht/.test(await fails('set_net_color', { net: 'NIX', color: '#ff8800' })), 'Farbe für ein unbekanntes Netz wird abgelehnt')
ok((await fails('set_net_color', { net: 'OUT', color: '#ff88' })) !== '', 'ungültige Farbe wird abgelehnt')

console.log('Regeln und Regelprüfung')
const cls = await call('set_net_class', { name: 'Versorgung', nets: ['+5V', 'GND'], track_width: 0.4, clearance: 0.25 })
ok(cls.class.trackWidth === 0.4 && !cls.note, 'Netzklasse Versorgung angelegt')
await call('set_net_class', { name: 'Versorgung', color: '#3366ff' })
ok((await call('get_rules')).rules.classes[0].color === '#3366ff' && (await call('net_overview', { name: 'GND' })).nets[0]?.color === '#3366ff', 'Klassenfarbe gesetzt, GND zeigt sie')
const rules = await call('get_rules')
ok(rules.rules.classes.length === 1 && rules.fab_limits.track === 0.1 && rules.rules.clearance === 0.15, 'Regeln lesbar: JLC-Grenze 0,1 mm, Grundregel 0,15 mm')
const drc = await call('run_drc')
ok(drc.errors > 0 && drc.summary.some((x: { kind: string }) => x.kind === 'open') && drc.violations.length > 0, 'Regelprüfung: ' + drc.summary.map((x: { label: string; errors: number; warnings: number }) => x.label + ' ' + (x.errors + x.warnings)).join(', '))
ok(/gibt es nicht/.test(await fails('set_rules', { fab: 'nix' })), 'unbekanntes Fertigungsprofil wird abgelehnt')

console.log('Speichern und wieder öffnen')
const dir = mkdtempSync(join(tmpdir(), 'boardlab-mcp-'))
const saved = await call('save_project', { path: join(dir, 'blinker') })
ok(saved.saved.endsWith('blinker.boardlab') && existsSync(saved.saved), 'Projektdatei geschrieben')
const board = importBoard('blinker.boardlab', new Uint8Array(readFileSync(saved.saved)))
ok(board.footprints.length === 4 && board.tracks.length === 2 && buildNetlist(board.schematic!).nets.length >= 4 && board.rules?.classes.length === 1, 'die Datei enthält Platine, Leiterbahn und Schaltplan')
ok(board.rules?.classes[0].color === '#3366ff' && board.rules?.netColors?.OUT === '#ff8800', 'Klassen- und Netzfarbe sind mitgespeichert')
const re = await call('open_project', { path: saved.saved })
ok(re.board.components === 4 && re.schematic.parts === 4 && re.schematic.errors === 0, 'der Server öffnet sie wieder')
console.log('Bauteiltabelle')
let pt = await call('parts_table')
const part = (ref: string) => pt.parts.find((p: { ref: string }) => p.ref === ref)
ok(['R1', 'D1', 'C1', 'U1'].every(r => part(r)) && pt.count === 4, 'parts_table: alle vier Bauteile')
const pre = await call('set_part_fields', { refs: ['R1', 'D1'], lcsc: 'C23138', preview: true })
pt = await call('parts_table')
ok(pre.preview && pre.changes.length === 2 && !part('R1').lcsc, 'Vorschau: zwei Änderungen, nichts geändert')
await call('set_part_fields', { refs: ['R1', 'D1'], lcsc: 'C23138' })
pt = await call('parts_table')
ok(part('R1').lcsc === 'C23138' && part('D1').lcsc === 'C23138', 'Nummer gesetzt')
await call('set_part_fields', { refs: ['C1'], dnp: true })
pt = await call('parts_table')
ok(part('C1').dnp === true && (await call('list_components', { ref: 'C1' }))[0].dnp === true, 'C1 „nicht bestücken" in Tabelle und Bauteilliste')
ok(pt.positions === 3 && pt.smd_without_lcsc.join() === 'U1', `Positionen wie die Stückliste (ohne C1): ${pt.positions}; ohne LCSC-Nummer wie die Bestellampel: ${pt.smd_without_lcsc.join()}`)
ok(/parts_table/.test(await fails('set_part_fields', { refs: ['X9'], value: '1' })), 'unbekannter Bezeichner: Meldung nennt parts_table')
ok(/search_library/.test(await fails('set_part_fields', { refs: ['R1'], footprint: 'Gibt:Nicht' })), 'unbekannter Footprint: Meldung nennt search_library')
ok(/Bauteiltabelle/.test(await fails('set_part_fields', { refs: ['R1'], footprint: 'LCSC:C1' })), 'LCSC-Footprint: Meldung verweist auf die Bauteiltabelle der App')
ok(/LCSC-Nummer/.test(await fails('set_part_fields', { refs: ['R1'], lcsc: 'X1' })), 'ungültige LCSC-Nummer wird abgelehnt')
console.log('Lagen')
const pv = await call('set_layers', { count: 4, preview: true })
ok(pv.to.length === 4 && pv.added.length === 2 && pv.from.length === 2 && re.board.layers.length === 2, `Vorschau 2 → 4: neu ${pv.added.join(', ')}, Flächen ${pv.suggested_planes.join(' / ')}, ändert nichts`)
const l4 = await call('set_layers', { count: 4 })
ok(l4.layers.length === 4 && (await call('project_summary')).board.layers.length === 4, `auf 4 Lagen umgestellt (${l4.planes.join(', ') || 'ohne Flächen'})`)
const l2 = await call('set_layers', { count: 2, content: 'move' })
ok(l2.layers.length === 2 && (await call('project_summary')).layout_check.open_connections === re.layout_check.open_connections, 'zurück auf 2 Lagen, Verbindungen unverändert')
ok(/gibt es nicht/.test(await fails('set_layers', { count: 2, remove: ['In9.Cu'], preview: true })), 'unbekannte Lage wird abgelehnt')
console.log('Prüfpunkte und Passermarken')
ok(['add_test_point', 'add_fiducials'].every(n => tools.some(t => t.name === n)), 'Werkzeuge add_test_point und add_fiducials vorhanden')
const sum0 = JSON.stringify(await call('project_summary'))
const tpv = await call('add_test_point', { net: 'GND', preview: true })
ok(tpv.candidates.length > 0 && JSON.stringify(await call('project_summary')) === sum0, `Vorschau: ${tpv.candidates.length} Plätze für einen Prüfpunkt an GND (${tpv.candidates[0]?.text}), nichts geändert`)
const tpa = await call('add_test_point', { net: 'GND' })
const tpc = (await call('list_components')).find((c: { ref: string }) => c.ref === tpa.ref)
ok(tpa.ref === 'TP1' && tpc?.role === 'test_point' && tpc.pads[0]?.net === 'GND' && tpa.check.shorts === 0, `${tpa.ref} gesetzt (${tpa.text}), list_components nennt die Rolle`)
ok(/Prüfpunkt/.test(await fails('schematic_add_part', { symbol: 'Device:R', ref: 'TP1' })) && /Prüfpunkt/.test(await fails('schematic_set_part', { ref: 'R1', new_ref: 'TP1' })), 'Bezeichner des Prüfpunkts: add_part und set_part lehnen beide ab')
const sum1 = JSON.stringify(await call('project_summary'))
const fv = await call('add_fiducials', { preview: true })
ok(Array.isArray(fv.fiducials) && JSON.stringify(await call('project_summary')) === sum1, `Passermarken-Vorschau: ${fv.fiducials.length} Vorschläge${fv.notes.length ? ' – ' + fv.notes.join(' ') : ''}, nichts geändert`)
// eingelesene Platine: Schaltplan-Bauteile verbinden sich am Bezeichner mit vorhandenen Bauteilen
await call('open_project', { path: join(process.cwd(), 'resources', 'demo.kicad_pcb') })
const imR1 = await call('schematic_add_part', { symbol: 'Device:R', ref: 'R1' })
const imR2 = await call('schematic_add_part', { symbol: 'Device:R' })
ok(imR1.ref === 'R1' && imR2.ref === 'R2', `eingelesene Platine: R1 ausdrücklich und ${imR2.ref} automatisch vergeben (wie vorhandene Bauteile)`)
const n6 = await call('new_project', { name: 'Sechs', layers: 6 })
ok(n6.board.layers.length === 6, 'neues Projekt mit 6 Lagen')
rmSync(dir, { recursive: true, force: true })
await client.close()

console.log(failed ? `\n${failed} Fehler` : '\nAlle MCP-Tests bestanden')
process.exit(failed ? 1 : 0)
