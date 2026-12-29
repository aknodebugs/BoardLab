// MCP-Server über das echte Protokoll durchspielen:  npx tsx tests/mcp.ts
// Startet den Server als Kindprozess und baut darüber einen kleinen Entwurf (NE555 treibt eine LED).
import './fixtures/heim'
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
// Schreiben darf der Server nur in freigegebene Ordner – hier in einen eigenen Testordner
const dir = mkdtempSync(join(tmpdir(), 'boardlab-mcp-'))
const env = { ...Object.fromEntries(Object.entries(process.env).filter((kv): kv is [string, string] => kv[1] !== undefined)), BOARDLAB_MCP_DIRS: dir }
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
ok(nl.issues.length === 1 && /Versorgungsnetze ohne Quelle/.test(nl.issues[0].text) && /\+5V/.test(nl.issues[0].text) && /GND/.test(nl.issues[0].text) && nl.nets.length === 4 && nl.parts.length === 4, 'danach bleibt ein Hinweis: +5V und GND haben noch keine Quelle (kein Stecker im Entwurf); 4 Netze, 4 Bauteile')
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
ok(l2.layers.length === 2 && (await call('project_summary')).layout_check.open_connections <= re.layout_check.open_connections && l2.rerouted_nets.includes('GND'), 'zurück auf 2 Lagen: Netze der weggefallenen Flächen werden als Bahnen verlegt, keine Verbindung mehr offen als vorher')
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
ok(imR1.ref === 'R1' && imR2.ref === 'R10', `eingelesene Platine: R1 ausdrücklich, automatisch vergeben wird mit ${imR2.ref} ein freier Bezeichner – R2 der Platine bleibt unberührt`)
const n6 = await call('new_project', { name: 'Sechs', layers: 6 })
ok(n6.board.layers.length === 6, 'neues Projekt mit 6 Lagen')

console.log('Entwurf über MCP: Sperren, Rückfragen und Antworten')
{
  // Rückmeldung des Nutzers: Dimmer mit ESP8266, 4 × 6 A, gemeinsame Masse – build_design scheiterte dreimal, die Antworten
  // gingen verloren. Jetzt: plan_design nennt Sperren und Rückfragen zuerst, Antworten wirken und bleiben gemerkt.
  // Seit es den ESP8266 als Baustein gibt (Arbeitspaket B), prüft dieser Ablauf die Controller-Sperre mit dem STM32, den es weiterhin nicht gibt;
  // der Auftrag des Nutzers mit dem ESP8266 steht darunter als T8.
  const T = 'pwm dimmer per stm32f4, 4 unabhängige kanäle, max 6A pro strang. eine gemeinsame masse, 12V dc'
  const T8 = 'pwm dimmer per esp8266, 4 unabhängige kanäle, max 6A pro strang. eine gemeinsame masse, 12V dc'
  ok(tools.some(t => t.name === 'list_capabilities'), 'Werkzeug list_capabilities vorhanden')
  const cap = await call('list_capabilities')
  const capIds = cap.controllers_available.map((c: { id: string }) => c.id).join()
  ok(capIds === 'esp32s3,esp32c3,esp32c6,esp32wroom32,esp8266,picow,pico,rp2040,atmega328,stm32f103,stm32g431' && cap.controllers_not_available.includes('STM32') && !cap.controllers_not_available.includes('ESP8266') && cap.load_outputs.max_current_a === 6.5 && /Plus schalten \(High-Side/.test(cap.load_outputs.switch) && /SUD50P04-08.*bei 12 V bis \d/.test(cap.load_outputs.high_side) && /MCP1415/.test(cap.load_outputs.pwm) && /Wechselspannung/.test(cap.supply_tree) && JSON.stringify(cap).length < 6900,
    `list_capabilities: echte Controllerliste (${capIds}), Grenzen der Lastausgänge, kurz (${JSON.stringify(cap).length} Zeichen)`)
  const c8 = await call('list_capabilities', { controller: 'esp8266' })
  ok(c8.id === 'esp8266' && c8.pins.some((p: string) => /^GPIO4: frei – .*PWM/.test(p)) && c8.pins.some((p: string) => /^ADC: frei – ADC/.test(p)) && c8.pins.some((p: string) => /^GPIO15: fest – Startart/.test(p)) && /UART0/.test(c8.programming) && c8.can === false,
    `list_capabilities mit controller: Pinbelegung des ESP8266 mit Fähigkeiten (${c8.pins.length} Pins)`)
  ok(/gibt es im Baukasten nicht/.test(await fails('list_capabilities', { controller: 'stm32f4' })), 'list_capabilities mit nicht baubarem Controller: klare Meldung')
  const lb = await call('list_blocks')
  ok(JSON.stringify(lb).length < 6000 && lb.length >= 15 && lb.every((b: { id: string; ports: unknown[]; notes?: unknown }) => b.id && Array.isArray(b.ports) && b.notes === undefined) && (await call('list_blocks', { id: 'lowside' }))[0].notes.length > 0,
    `list_blocks kompakt (${JSON.stringify(lb).length} Zeichen, ${lb.length} Bausteine); ein Baustein ausführlich über id`)
  const p1 = await call('plan_design', { text: T })
  const keys = Object.keys(p1)
  // seit Arbeitspaket C sind High-Side und 6 A baubar: Es bleibt nur die Sperre zum Controller (STM32)
  ok(p1.buildable === false && p1.blocking.length === 1 && keys.indexOf('blocking') < 3 && keys.indexOf('open_questions') < 5 && keys.indexOf('next') < keys.indexOf('requirements') && /NICHT baubar/.test(p1.next),
    `plan_design: buildable/blocking/open_questions/next stehen vorn (${keys.slice(0, 5).join(', ')})`)
  const fields = p1.open_questions.map((q: { field: string }) => q.field).sort().join()
  ok(fields === 'mcuAlt' && p1.requirements.mcu === 'stm32' && p1.requirements.loadCurrent === 6 && p1.requirements.switchSide === 'high' && p1.requirements.pwm === true, `Rückfrage nur zur Sperre, die bleibt (${fields}); Anforderungen vollständig`)
  const e1 = await fails('build_design', {})
  ok(/Nicht gebaut/.test(e1) && /im Chat/.test(e1) && !/ask_user/.test(e1) && /field "mcuAlt"/.test(e1) && /Verfügbare Controller: ESP32-S3, .*ESP8266.*ATmega328P, STM32F103, STM32G431\./.test(e1) && !/ATtiny|Arduino|RP2350|nRF/.test(e1), 'build_design am blockierten Plan: klare Meldung mit Rückfragen und echter Controllerliste, keine erfundene Auswahl; ask_user wird nicht genannt, weil es hier nicht angemeldet ist')
  // eigene Antwort des Nutzers, die nicht baubar ist: ehrlich nicht übernommen
  const p2 = await call('plan_design', { text: T, answers: { mcuAlt: 'STM32F4' } })
  ok(p2.buildable === false && p2.answers_not_understood?.[0]?.field === 'mcuAlt' && /noch nicht/.test(p2.answers_not_understood[0].why) && p2.requirements.mcu === 'stm32', 'Antwort „STM32": nicht still ersetzt, als nicht übernommen gemeldet (mit Grund)')
  // ein Modell darf den Controller nicht still über requirements austauschen
  const p2b = await call('plan_design', { text: T, requirements: { mcu: 'esp32s3' } })
  ok(p2b.requirements.mcu === 'stm32' && p2b.notes?.some((n: string) => /nicht übernommen/.test(n)), 'requirements.mcu gegen den Wunschtext ohne Entscheidung des Nutzers: nicht übernommen, mit Hinweis')
  // Antworten wirken – auch die eigene („N-Channel MOSFET (DPAK)") – und die Sperren verschwinden eine nach der anderen
  const p3 = await call('plan_design', { text: T, answers: { mcuAlt: 'ESP32-S3 stattdessen', switchSideAlt: 'N-Channel MOSFET (DPAK)' } })
  // seit dem Low-Side-Schalter bis 6,5 A ist auch die Sperre zum Strom weg
  ok(p3.blocking.length === 0 && p3.requirements.loadCurrent === 6 && p3.requirements.mcu === 'esp32s3' && p3.requirements.switchSide === 'low' && p3.answers_applied.length === 2, `zwei Antworten übernommen, übrig: ${p3.blocking.map((b: string) => b.slice(0, 20)).join(' | ')}`)
  // derselbe Wunschtext noch einmal, ohne die Antworten zu wiederholen: Die Entscheidungen bleiben – die Sperre kommt nicht aus dem Text zurück
  const p4 = await call('plan_design', { text: T })
  ok(p4.blocking.length === 0 && p4.requirements.mcu === 'esp32s3' && p4.requirements.switchSide === 'low', 'Entscheidungen bleiben für diesen Wunsch gemerkt')
  // nur die letzte Antwort nachreichen (ohne text): gilt für den zuletzt geplanten Wunsch
  const p5 = await call('plan_design', { answers: { loadCurrent: 'bis 3 A' } })
  ok(p5.buildable === true && p5.blocking.length === 0 && p5.requirements.loadCurrent === 3 && p5.coverage.complete === false && /STM32/.test(p5.coverage.text) && Array.isArray(p5.supply) && /^Quelle – Schraubklemme: 10,8–13,2 V Gleichspannung/.test(p5.supply[0]) && p5.supply.some((l: string) => /\+3V3: 3,3 V/.test(l)),
    `nach der dritten Antwort baubar; coverage nennt die ersetzten Wünsche (${p5.coverage.text.slice(0, 90)} …)`)
  const b1 = await call('build_design', { route: false, approval: 'confirmed' })
  ok(b1.parts > 20 && b1.blocks.filter((t: string) => /Lastschalter/.test(t)).length === 4 && b1.coverage.complete === false, `build_design ohne Angaben baut den entschiedenen Plan (${b1.parts} Bauteile, 4 Lastschalter)`)
  // „fehlt im Baukasten" bewusst weglassen: bleibt in der Abdeckung offen, kommt nicht aus dem Text zurück
  const D = 'ESP32 mit TFT-Display und 2 LEDs, USB-C'
  const d1 = await call('plan_design', { text: D })
  const d2 = await call('plan_design', { text: D, drop_missing: ['Display'] })
  const d3 = await call('plan_design', { text: D })
  ok(d1.buildable === false && /drop_missing/.test(d1.next) && d2.buildable === true && d2.dropped_missing?.[0] === 'Display' && /Display \(fehlt im Baukasten, weggelassen\)/.test(d2.coverage.text) && d3.buildable === true,
    'drop_missing: Display weggelassen, Plan baubar, Abdeckung sagt es, bleibt gemerkt')
  // ask_user: die Antwort wird der offenen Frage zugeordnet und gilt beim nächsten Aufruf von selbst
  const { Session } = await import('../src/mcp/session')
  const s = new Session()
  s.planDesign({ text: T })
  const r1 = s.recordAnswer({ question: 'Welche Mikrocontroller-Variante?', answer: 'STM32F4' })
  ok(/nicht übernommen/.test(r1) && /noch nicht/.test(r1), `ask_user „STM32": dem Modell wird gesagt, dass das die Sperre nicht löst (${r1.slice(0, 70)} …)`)
  const r2 = s.recordAnswer({ field: 'mcuAlt', answer: 'ESP32-S3 stattdessen' })
  const after = s.planDesign({ text: T }) as unknown as { buildable: boolean; blocking: string[]; requirements: { mcu: string; switchSide?: string } }
  // Zuordnung über den Inhalt: seit Arbeitspaket C ist beim Dimmer keine Frage zur Schaltseite mehr offen (High-Side ist
  // baubar) – geprüft an einem Auftrag, der die Schaltseite nicht nennt und deshalb danach fragt
  const sv = new Session(), V = 'ESP32 mit 2 Ventilen je 1 A, 24 V'
  const v0 = sv.planDesign({ text: V }) as unknown as { open_questions: { field: string }[] }
  const r3 = sv.recordAnswer({ question: 'Wie sollen die Ventile geschaltet werden?', answer: 'N-Channel MOSFET (DPAK)' })
  const v1 = sv.planDesign({ text: V }) as unknown as { open_questions: { field: string }[]; requirements: { switchSide?: string } }
  ok(/übernommen/.test(r2) && after.requirements.mcu === 'esp32s3' && after.requirements.switchSide === 'high' && after.buildable === true && after.blocking.length === 0
    && v0.open_questions.some(q => q.field === 'switchSide') && /"switchSide" übernommen/.test(r3) && v1.requirements.switchSide === 'low' && !v1.open_questions.some(q => q.field === 'switchSide'),
    'ask_user-Antworten (mit field und über den Inhalt zugeordnet) gelten beim nächsten plan_design')
  ok(new Session().recordAnswer({ question: 'x', answer: 'y' }) === '', 'ohne Plan wird nichts zugeordnet (ask_user bleibt eine einfache Rückfrage)')
  // ein anderer Wunsch erbt die Entscheidungen nicht
  const other = s.planDesign({ text: 'Dimmer mit ESP8266, 2 Kanäle je 1 A, 12 V' }) as unknown as { requirements: { mcu: string } }
  ok(other.requirements.mcu === 'esp8266', 'Entscheidungen gelten nur für den Wunsch, zu dem sie gegeben wurden')
  // der Auftrag des Nutzers mit dem ESP8266: kein Ersatz-Controller mehr nötig, nur die beiden Fragen zur Last
  const s8 = new Session()
  const q1 = s8.planDesign({ text: T8, detail: true }) as unknown as { buildable: boolean; blocking: string[]; open_questions: { field: string }[]; requirements: { mcu: string }; blocks: { id: string }[]; decisions: string[]; supply: string[]; coverage: { complete: boolean } }
  // seit Arbeitspaket C: der Auftrag ist ohne Rückfrage baubar – 4 High-Side-Schalter mit gerechneter Verlustleistung, Versorgungsbaum
  const ld = q1.decisions.find(d => d.startsWith('**Lastausgänge**')) ?? ''
  ok(q1.buildable === true && q1.blocking.length === 0 && q1.open_questions.length === 0 && q1.requirements.mcu === 'esp8266' && q1.coverage.complete && q1.blocks.filter(b => b.id === 'highside').length === 4
    && /SUD50P04-08/.test(ld) && /0,44 W Leitverlust/.test(ld) && /K über die Umgebung/.test(ld) && q1.supply.some(l => /^VIN_RAW: 10,8–13,2 V, bis 24,18 A/.test(l)) && q1.supply.some(l => /VIN: 10,8–13,2 V, bis 24,18 A/.test(l)),
    `ESP8266-Dimmer: ohne Sperre und ohne Rückfrage baubar, 4 × High-Side mit Rechnung (${q1.blocking.map(b => b.slice(0, 20)).join(' | ') || 'baubar'})`)
  const q2 = s8.planDesign({ text: T8, answers: { switchSideAlt: 'Ja, Minus schalten (Low-Side)', loadCurrent: 'bis 3 A' } }) as unknown as { buildable: boolean; requirements: { mcu: string }; coverage: { text: string } }
  ok(q2.buildable === true && q2.requirements.mcu === 'esp8266' && !/ersetzt durch/.test(q2.coverage.text), 'ESP8266-Dimmer nach zwei Antworten baubar – mit dem gewünschten Controller')
}
console.log('Rückfragen, eigene Antworten und Neustart der Sitzung (Nachtrag)')
{
  const { Session } = await import('../src/mcp/session')
  // (ask_user selbst gibt es nur mit Oberfläche – geprüft wird, was es von der Sitzung bekommt: Frage und alle Vorschläge)
  const sA = new Session()
  const pA = sA.planDesign({ text: 'Platine mit STM32F4, 2 Tastern und USB' }) as unknown as { buildable: boolean; open_questions: { field: string; question: string; options: string[] }[] }
  const qm = pA.open_questions.find(q => q.field === 'mcuAlt' || q.field === 'mcu')
  ok(!pA.buildable && !!qm && qm.options.length > 6 && sA.questionFor(qm.field)?.options.length === qm.options.length, `Controller-Frage mit ${qm?.options.length} Vorschlägen kommt vollständig bei ask_user an (questionFor)`)
  // „Bei STM32 bleiben (nicht baubar)": keine Schleife – klare Auskunft, dass damit Schluss ist
  const keep = qm?.options.find(o => /bleiben/i.test(o)) ?? 'Bei STM32 bleiben (nicht baubar)'
  const rk = sA.recordAnswer({ field: qm!.field, question: qm!.question, answer: keep })
  const again = sA.planDesign({ text: 'Platine mit STM32F4, 2 Tastern und USB' }) as unknown as { buildable: boolean; open_questions: { field: string }[]; next: string }
  ok(/bleibt bei seiner Wahl/.test(rk) && !again.buildable && !again.open_questions.some(q => q.field === qm!.field), 'Antwort „bleiben": als Entscheidung gemerkt, dieselbe Frage kommt nicht noch einmal')
  let eK = ''; try { sA.buildDesign({}) } catch (e) { eK = (e as Error).message }
  ok(/Nicht gebaut|nicht gebaut|bleibt/.test(eK) && !sA.board?.footprints.length, 'build_design danach: gebaut wird nichts, mit Begründung')
  // requirements ohne text umgehen die Sperre nicht: Der Wunsch des letzten plan_design gilt weiter
  const sB = new Session()
  const pB = sB.planDesign({ text: 'Platine mit STM32F4, 2 Tastern und USB' }) as unknown as { requirements: Record<string, unknown> }
  let eB = ''; try { sB.buildDesign({ requirements: { ...pB.requirements, mcu: 'esp32s3' } } as never) } catch (e) { eB = (e as Error).message }
  ok(/Nicht gebaut/.test(eB), 'build_design mit requirements ohne text und stillschweigend getauschtem Controller: nicht gebaut')
  // Neustart des Arbeits-Threads (Anhalten/Abbrechen): die neue Sitzung übernimmt Wunsch und Antworten
  const sC = new Session()
  sC.planDesign({ text: 'ESP32 mit 2 Tastern und Status-LED, Versorgung über USB-C' })
  const sD = new Session(); sD.importMemo(structuredClone(sC.exportMemo()))
  const bD = sD.buildDesign({ route: false, approval: 'confirmed' }) as unknown as { parts: number }
  let eE = ''; try { new Session().buildDesign({}) } catch (e) { eE = (e as Error).message }
  ok(bD.parts > 5 && /Kein Plan/.test(eE) && /neu gestartet/.test(eE), `nach Neustart mit Gedächtnis: build_design ohne Angaben baut (${bD.parts} Bauteile); ohne Gedächtnis sagt die Meldung, warum der Plan fehlt`)
  // Pico W: Sperrfläche unter der Antenne (Vieleck aus dem KiCad-Footprint), Versorgung über die USB-Buchse des Moduls zählt als erfüllt
  const sP = new Session()
  sP.planDesign({ text: 'Raspberry Pi Pico W mit 2 Tastern, Versorgung über USB' }) // freigegeben wird nur eine vorher ausgegebene Liste
  const bP = sP.buildDesign({ text: 'Raspberry Pi Pico W mit 2 Tastern, Versorgung über USB', approval: 'confirmed' }) as unknown as { coverage: { done: string[]; open: string[] }; routing: { open_after: number } }
  const keepP = (sP.board!.pourCutouts ?? []).filter(c => c.keepout && c.layer === '*' && !c.part)   // ohne die Schraubenköpfe der Befestigungslöcher
  ok(keepP.length === 1 && keepP[0].poly.length === 8 && bP.routing.open_after === 0 && bP.coverage.done.some(t => /USB-Buchse des Moduls/.test(t)) && !bP.coverage.open.some(t => /USB/.test(t)),
    'Pico W: Antennen-Sperrfläche angelegt, verlegt; „Versorgung über USB" gilt mit der Buchse des Moduls als erfüllt')
  // Netze mit Stromangabe: kein Via, das weniger trägt als der Strom des Netzes (früher Laststrom durch ein 0,3-mm-Via)
  const { viaCurrent, netCurrents } = await import('../src/core/current/ampacity')
  const sV = new Session()
  sV.buildDesign({ text: 'ESP32-C3 mit 2 Lastausgängen je 1 A für Ventile, 24 V, RS485', approval: 'decide' })
  const bV = sV.board!, curV = netCurrents(bV), planeV = new Set((bV.pours ?? []).map(p => p.net))
  const smallV = bV.vias.filter(v => !planeV.has(v.net) && (curV.get(v.net)?.current ?? 0) > viaCurrent(v.drill) + 1e-9)
  ok(smallV.length === 0 && !(sV.scoreDesign({}) as unknown as { gates: { title: string }[] }).gates.some(g => g.title === 'Vias tragen den Strom'), `Vias in Stromnetzen tragen den Strom (${bV.vias.filter(v => v.drill > 0.3).length} vergrößert), keine Sperre „Vias tragen den Strom"`)
}
console.log('Eingelesene Platine ohne Schaltplan')
{
  await call('open_project', { path: 'demo' })
  const all = async () => await call('list_components') as { ref: string; pads: { net: string }[] }[]
  const before = new Map((await all()).map(c => [c.ref, c.pads.map(p => p.net).join()]))
  const chk = await call('run_checks')
  ok(chk.schematic.errors === undefined && /nicht geprüft/.test(chk.schematic.status), 'run_checks: ohne Schaltplan steht dort „nicht geprüft“ statt 0 Fehler')
  const r = await call('schematic_add_part', { symbol: 'Device:R', footprint: 'Resistor_SMD:R_0603_1608Metric', value: '10k' }), blk = await call('place_block', { id: 'led' })
  ok(!before.has(r.ref) && !r.warning && Object.values(blk.parts as Record<string, string>).every(x => !before.has(x)), `neue Bauteile bekommen freie Bezeichner: ${r.ref}, ${Object.values(blk.parts).join(', ')}`)
  await call('schematic_connect', { net: '+3V3', pins: [r.ref + '.1'] }); await call('schematic_connect', { net: 'GND', pins: [r.ref + '.2'] })
  const s = await call('sync_to_board'), now = new Map((await all()).map(c => [c.ref, c.pads.map(p => p.net).join()]))
  ok(s.check.shorts === 0 && [...before].every(([ref, n]) => now.get(ref) === n), 'sync_to_board lässt die vorhandenen Bauteile an ihren Netzen')
  const fab = await call('export_fab')
  ok(fab.ok === false && /Regelprüfung/.test(fab.do_not_order) && existsSync(fab.zip), 'export_fab mit offenen Verbindungen: Dateien ja, ok nein – ' + fab.do_not_order)
  {
    // Hingenommenes gehört auch in die Antwort des Exports; im Bericht steht es schon
    ok(!('accepted_not_solved' in fab), 'export_fab ohne Freigaben: nichts hingenommen')
    const ways = (await call('release_check')).how_to_close ?? {}
    if (ways.risk) { await call('accept_warning', { action: 'accept', keys: ['risk'], reason: 'im Test hingenommen' }); const x = await call('export_fab'); ok(x.accepted_not_solved?.length > 0 && x.accepted_not_solved.every((p: { reason: string }) => /im Test/.test(p.reason)), `export_fab nennt ${x.accepted_not_solved?.length} hingenommene Punkte`) } else ok(false, 'Beispielplatine hat keinen Punkt zum Hinnehmen: ' + Object.keys(ways).join())
  }
  ok(/liegt schon auf der Platine/.test((await call('schematic_add_part', { symbol: 'Device:R', ref: 'R2' })).warning), 'ein ausdrücklich genannter Bezeichner der Platine wird angenommen, mit Hinweis')
}
console.log('Bahnen entfernen')
{
  await call('open_project', { path: 'demo' })
  const lay = async () => { const c = await call('check_layout'); return [c.open_total, c.problems_total] as [number, number] }, len = async () => (await call('net_overview', { name: 'USB_DP' })).nets[0]
  const full = await len()
  ok((await call('add_track', { net: 'GND', layer: 'top', points: [{ x: 110, y: 70 }, { x: 120, y: 70 }] })).check.shorts > 0, 'falsche Bahn gibt einen Kurzschluss')
  const one = await call('remove_tracks', { net: 'GND', at: { x: 115, y: 70 } })
  ok(one.removed_tracks === 1 && one.removed_vias === 0 && (await lay()).join() === '0,0', 'remove_tracks an einem Punkt nimmt genau diese Bahn weg')
  const some = await call('remove_tracks', { net: 'USB_DP', area: { x: 140, y: 80, width: 40, height: 40 } })
  ok(some.removed_tracks > 0 && (await len()).length_mm < full.length_mm && some.segments.every((q: { from: { x: number }; to: { x: number } }) => q.from.x >= 140 && q.to.x >= 140), `im Rechteck: ${some.removed_tracks} Abschnitte`)
  await call('remove_tracks', { net: 'USB_DP' }); ok((await len()).length_mm === 0 && (await lay())[0] > 0, 'ganzes Netz entfernt, die Verbindungen gelten wieder als offen')
  ok(/keine Bahn/.test(await fails('remove_tracks', { net: 'USB_DP' })), 'nichts zu entfernen wird gesagt')
  await call('route_all'); ok((await lay()).join() === '0,0', 'neu verlegt')
}

rmSync(dir, { recursive: true, force: true })
await client.close()

console.log(failed ? `\n${failed} Fehler` : '\nAlle MCP-Tests bestanden')
process.exit(failed ? 1 : 0)
