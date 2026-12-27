// Dateizugriff und falsche Angaben der MCP-Werkzeuge:  npx tsx tests/mcpSafe.ts
// Eine KI nennt Pfade und Zahlen – hier wird geprüft, dass nichts außerhalb der freigegebenen Ordner gelesen oder geschrieben
// wird, fremde Dateien stehen bleiben und unsinnige Angaben eine Meldung statt einer Zahl ergeben. Alle Dateien sind selbst erzeugt.
import './fixtures/heim'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { rememberMate } from '../src/main/userFiles'
import { defaultSettingsFile } from '../src/net/settings'
import { badPath, defaultRoot, Files, rootsFrom, tooWide } from '../src/mcp/files'
import { fit, MAX_CHARS } from '../src/mcp/fit'
import { calcClearance, calcImpedance, calcResistors, calcTrace } from '../src/mcp/calc'
import { connectorCheck, thermalCompare } from '../src/mcp/checks3'
import { simMonteCarlo, simRun } from '../src/mcp/sim'
import { Session, setAppLibraryDir } from '../src/mcp/session'
import { registerTools, type ToolHooks } from '../src/mcp/tools'
import { loadProject } from '../src/core/edit/project'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const err = (f: () => unknown): string => { try { f(); return '' } catch (e) { return (e as Error).message } }
const errA = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return '' } catch (e) { return (e as Error).message } }
setAppLibraryDir(resolve('resources/grundbibliothek'))

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'boardlab-safe-'))), free = join(root, 'Freigabe ä'), out = join(root, 'privat')
mkdirSync(free); mkdirSync(out)
const kicad = (name: string, w: number) => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") (net 1 "GND") (gr_text "${name}" (at 5 5) (layer "F.Cu") (effects (font (size 1 1) (thickness 0.15)))) (gr_rect (start 0 0) (end ${w} 20) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts")))`
const win = process.platform === 'win32'

console.log('Schreibweisen von Pfaden')
if (win) {
  for (const p of ['\\\\.\\C:\\x.boardlab', '\\\\?\\C:\\x.boardlab', '//?/C:/x.boardlab', '\\??\\C:\\x', 'C:x.boardlab', 'C:\\a\\x.txt:y.boardlab', 'C:\\a\\CON.boardlab', 'C:\\nul\\x.boardlab', 'C:\\a\\com1.boardlab', 'C:\\a \\x.boardlab', 'C:\\a.\\x.boardlab', 'C:\\a\\x*.boardlab', 'C:\\a\u0000b', '']) ok(badPath(p, true) !== null, `abgelehnt: ${JSON.stringify(p)}`)
}
for (const p of ['C:\\Projekte\\Netzteil 24 V\\x.boardlab', 'D:/Ordner/../Ordner/ä ß.kicad_pcb', 'x.boardlab', '.\\unter\\x.boardlab', 'X:\\Projekte\\con-Leiste.boardlab']) ok(badPath(p, true) === null, `erlaubt: ${p}`)
ok(rootsFrom([], '')[0] === defaultRoot() && rootsFrom(['${user_config.ordner}', ''], '')[0] === defaultRoot(), 'ohne Angabe oder mit leerem Feld gilt Dokumente/BoardLab')
ok(rootsFrom([free], `"${out}";relativ`).join('|') === [free, out].map(p => resolve(p)).join('|'), 'Ordner aus Startargument und BOARDLAB_MCP_DIRS, relative Angaben zählen nicht')

console.log('Lesen')
const f = new Files([free], true), strict = new Files([free], false)
writeFileSync(join(out, 'fremd.kicad_pcb'), kicad('A', 30)); writeFileSync(join(out, 'rechnung.pdf'), '%PDF-1.4'); writeFileSync(join(out, 'geheim.txt'), 'x'); writeFileSync(join(free, 'gut.pdf'), '%PDF-1.4')
ok(f.read(join(out, 'fremd.kicad_pcb'), 'board') !== '', 'Platinendatei außerhalb: darf Claude öffnen, wenn der Nutzer sie nennt')
ok(/außerhalb der freigegebenen Ordner.*Freigegeben:.*BOARDLAB_MCP_DIRS/s.test(err(() => strict.read(join(out, 'fremd.kicad_pcb'), 'board'))), 'in der App nicht – die Meldung nennt Ordner und Ausweg')
ok(strict.read(join(out, 'fremd.kicad_pcb'), 'board', true) !== '', 'vom Nutzer gewählte Gegenplatine bleibt lesbar')
ok(/außerhalb/.test(err(() => f.read(join(out, 'rechnung.pdf'), 'pdf'))) && f.read(join(free, 'gut.pdf'), 'pdf') !== '', 'PDF nur aus freigegebenen Ordnern')
ok(/Dateiart/.test(err(() => f.read(join(out, 'geheim.txt'), 'board'))) && /Dateiart/.test(err(() => f.read(join(free, 'gut.pdf'), 'board'))), 'andere Dateiarten nie')
ok(/außerhalb/.test(err(() => strict.read(join(free, '..', 'privat', 'fremd.kicad_pcb'), 'board'))), 'kein Ausbruch über ..')
if (win) ok(/Netzwerkpfade/.test(err(() => f.read('\\\\fremder-rechner\\frei\\x.kicad_pcb', 'board'))) && /Netzwerkpfade/.test(err(() => f.read('//fremder-rechner/frei/x.kicad_pcb', 'board'))), 'Netzwerkpfad wird abgelehnt, ohne den Rechner anzusprechen')
ok(/nicht gefunden/.test(err(() => f.read('gibtsnicht.pdf', 'pdf'))) && err(() => f.read('gibtsnicht.pdf', 'pdf')).includes(free), 'relativer Name gilt im freigegebenen Ordner, nicht im Startordner')
let link = false; try { symlinkSync(out, join(free, 'bruecke'), 'junction'); link = true } catch { console.log('  (Verknüpfung lässt sich hier nicht anlegen)') }
if (link) {
  ok(/außerhalb/.test(err(() => f.read(join(free, 'bruecke', 'rechnung.pdf'), 'pdf'))), 'Lesen über eine Ordner-Verknüpfung nach draußen: abgelehnt')
  ok(/nicht freigegeben/.test(err(() => f.target(join(free, 'bruecke', 'neu.boardlab'), ['.boardlab']))) && /nicht freigegeben/.test(err(() => f.folder(join(free, 'bruecke', 'neu')))), 'Schreiben ebenso')
}
// Der Name einer Verknüpfung verspricht eine Dateiart, die ihr Ziel nicht hat. Datei-Verknüpfungen brauchen unter Windows ein Recht, das nicht jeder hat – dann nachgestellt.
{
  const at = join(free, 'getarnt.kicad_pcb'), pdf = join(free, 'getarnt.pdf'), same = join(free, 'verweis.kicad_pcb'), secret = join(out, 'geheim.txt'), real = realpathSync.native
  let made = true; try { symlinkSync(secret, at, 'file'); symlinkSync(secret, pdf, 'file'); symlinkSync(join(out, 'fremd.kicad_pcb'), same, 'file') } catch { made = false; for (const p of [at, pdf, same]) { rmSync(p, { force: true }); writeFileSync(p, 'x') } }
  if (!made) { realpathSync.native = ((p: string) => p === at || p === pdf ? secret : p === same ? join(out, 'fremd.kicad_pcb') : real(p)) as typeof real; }
  try {
    ok([err(() => f.read(at, 'board')), err(() => f.read(pdf, 'pdf')), err(() => strict.read(at, 'board', true))].every(m => /Verknüpfung auf eine andere Dateiart/.test(m)), `Verknüpfung mit erlaubter Endung auf eine andere Dateiart: abgelehnt${made ? '' : ' (nachgestellt)'}`)
    ok(f.read(same, 'board') === same, 'Verknüpfung auf eine Platinendatei bleibt lesbar')
  } finally { realpathSync.native = real; for (const p of [at, pdf, same]) rmSync(p, { force: true }) }
}

console.log('Schreiben')
ok(/nicht freigegeben/.test(err(() => f.target(join(out, 'x.boardlab'), ['.boardlab']))), 'außerhalb: abgelehnt')
ok(/nicht freigegeben/.test(err(() => f.target(free + '2' + '\\x.boardlab'.replace(/\\/g, win ? '\\' : '/'), ['.boardlab']))), 'Ordner mit gleichem Anfang ist nicht derselbe Ordner')
ok(/schreibt nur/.test(err(() => f.target(join(free, 'x.bat'), ['.boardlab']))), 'nur die eigene Dateiart')
const own = join(free, 'unter', 'eigen.boardlab'); f.write(f.target(own, ['.boardlab']), 'eins')
ok(readFileSync(own, 'utf8') === 'eins' && readdirSync(join(free, 'unter')).length === 1, 'neuer Unterordner, keine Reste daneben')
f.write(f.target(own, ['.boardlab']), 'zwei'); ok(readFileSync(own, 'utf8') === 'zwei', 'eigene Datei darf wieder gespeichert werden')
writeFileSync(own, 'vom Nutzer'); utimesSync(own, new Date(), new Date(Date.now() + 5000))
ok(/inzwischen außerhalb geändert/.test(err(() => f.target(own, ['.boardlab']))) && readFileSync(own, 'utf8') === 'vom Nutzer', 'inzwischen in BoardLab gespeichert: wird nicht überschrieben')
writeFileSync(join(free, 'alt.boardlab'), 'alt')
ok(/overwrite: true/.test(err(() => f.target(join(free, 'alt.boardlab'), ['.boardlab']))) && f.target(join(free, 'alt.boardlab'), ['.boardlab'], true) !== '', 'fremde Datei nur mit overwrite: true')

/** Werkzeuge über das echte Protokoll, im selben Prozess */
async function link2(s: Session, hooks: ToolHooks = {}) {
  const srv = new McpServer({ name: 'b', version: '0' }); registerTools(srv, s, hooks)
  const [a, b] = InMemoryTransport.createLinkedPair(), c = new Client({ name: 't', version: '0' }); await Promise.all([srv.connect(a), c.connect(b)])
  return async (name: string, args: Record<string, unknown> = {}) => { const r = await c.callTool({ name, arguments: args }) as { isError?: boolean; content: { type: string; text?: string }[] }; const text = r.content.map(x => x.text ?? '').join(''); if (r.isError) throw new Error(text); return JSON.parse(text) }
}

console.log('Projekt öffnen und speichern')
const s = new Session(); s.files = new Files([free], true)
const call = await link2(s)
writeFileSync(join(out, 'zwei.zip'), zipSync({ 'a/klein.kicad_pcb': strToU8(kicad('K', 30)), 'b/gross.kicad_pcb': strToU8(kicad('G', 90)) }))
ok(/board/.test(await errA(() => call('open_project', { path: join(out, 'zwei.zip') }))), 'ZIP mit zwei Platinen: Meldung nennt den Parameter board')
ok((await call('open_project', { path: join(out, 'zwei.zip'), board: 'gross' })).board.width === 90, 'board wählt die Platine')
const sv = await call('save_project'); ok(sv.saved === join(out, 'zwei.boardlab') && loadProject(readFileSync(sv.saved, 'utf8')).bbox.maxX > 80, 'gespeichert neben der geöffneten Datei, das Original bleibt')
for (const e of ['brd', 'fbrd', 'PcbDoc', 'pcb', 'asc', 'epro2']) { const p = (await call('save_project', { path: join(out, `Name ${e}.${e}`) })).saved as string; ok(p === join(out, `Name ${e}.boardlab`), `x.${e} → x.boardlab`) }
await call('new_project', { name: 'Neu: 24 V/5 V' })
ok(/nicht freigegeben/.test(await errA(() => call('save_project', { path: join(out, 'neu.boardlab') }))), 'neues Projekt: der Ordner des vorigen ist nicht mehr freigegeben')
const nv = await call('save_project'); ok(nv.saved === join(free, 'Neu_24_V_5_V.boardlab'), `ohne Pfad: ${nv.saved.slice(root.length)}`)
await call('new_project', { name: 'Neu: 24 V/5 V' })
s.files = new Files([free], true)
const first = readFileSync(nv.saved, 'utf8'), again = await call('save_project')
ok(again.saved === join(free, 'Neu_24_V_5_V-2.boardlab') && readFileSync(nv.saved, 'utf8') === first, 'gleicher Name in einer neuen Sitzung: daneben gespeichert, nichts ersetzt')
ok(/overwrite/.test(await errA(() => call('save_project', { path: nv.saved }))), '… und ausdrücklich auf die alte Datei nur mit overwrite')
ok(/außerhalb/.test(await errA(() => call('datasheet_import', { path: join(out, 'rechnung.pdf') }))), 'datasheet_import liest nur freigegebene Ordner')

console.log('Export')
ok(/nicht freigegeben/.test(await errA(() => call('export_fab', { folder: join(out, 'fab') }))) && !existsSync(join(out, 'fab')), 'export_fab außerhalb: nichts angelegt')
const e1 = await call('export_fab'), e2 = await call('export_fab'); ok(e1.folder !== e2.folder && e2.folder.startsWith(free) && existsSync(e2.zip), 'zweiter Export am selben Tag bekommt einen eigenen Ordner')
mkdirSync(join(free, 'voll')); writeFileSync(join(free, 'voll', 'Bericht.md'), 'meine Notizen')
ok(/Bericht\.md wird nicht überschrieben/.test(await errA(() => call('export_fab', { folder: join(free, 'voll'), report: 'neu' }))) && readFileSync(join(free, 'voll', 'Bericht.md'), 'utf8') === 'meine Notizen' && readdirSync(join(free, 'voll')).length === 1, 'fremder Bericht bleibt, und kein halber Export entsteht')

console.log('In der App (live)')
const live = new Session(), lc = await link2(live, { live: true, around: async (_n, _c, run) => await run() })
await lc('new_project', { name: 'Live' })
ok(live.files.roots?.[0] === defaultRoot() || !!process.env.BOARDLAB_MCP_DIRS, 'ohne eigene Vorgabe gelten sofort die engen Regeln')
live.files = new Files([free], false, [out])
ok(/außerhalb/.test(await errA(() => lc('connector_check', { other_path: join(out, 'fremd.kicad_pcb') }))), 'connector_check: fremder Ordner abgelehnt')
ok((await errA(() => lc('connector_check', { other_path: 'package.json' }))).includes(free), 'relativer Pfad gilt im freigegebenen Ordner, nicht im Startordner des Programms')
ok(/außerhalb/.test(await errA(() => lc('datasheet_import', { path: join(out, 'rechnung.pdf') }))), 'datasheet_import ebenso')

{ // mit Rückfrage an den Nutzer: nur ein ausdrückliches Ja gibt genau diese Datei frei
  const q: string[] = []; let answer = 'mach mal'
  const w = new Session(); w.files = new Files([free], false); const wc = await link2(w, { live: true, ask: async (t, o) => { q.push(t); return answer === 'ja' ? o[0] : answer } })
  await wc('new_project', { name: 'W' }); const p = join(out, 'fremd.kicad_pcb'), p2 = join(out, 'zwei.boardlab')
  ok(/außerhalb/.test(await errA(() => wc('connector_check', { other_path: p }))) && q.length === 1 && q[0].includes(p), 'App fragt nach; alles außer „Ja" heißt nein')
  answer = 'ja'; const m1 = await errA(() => wc('connector_check', { other_path: p })); const n = q.length; await errA(() => wc('connector_check', { other_path: p }))
  ok(!/außerhalb/.test(m1) && q.length === n, '„Ja" gibt die Datei für diese Sitzung frei, ohne erneute Frage'); answer = 'Nein'
  ok(/außerhalb/.test(await errA(() => wc('connector_check', { other_path: p2 }))), 'andere Dateien im selben Ordner bleiben gesperrt')
}
{ // Ein Projekt aus fremder Hand nennt eine Gegenplatine irgendwo auf dem Rechner: Der Pfad darin ist keine Freigabe
  const was = process.env.APPDATA; process.env.APPDATA = join(free, 'einstellungen')
  const q: string[] = [], w = new Session(); w.files = new Files([free], false); let answer = 'Nein'; const wc = await link2(w, { live: true, ask: async (t, o) => { q.push(t); return answer === 'ja' ? o[0] : answer } })
  await wc('new_project', { name: 'M' }); const p = join(out, 'fremd.kicad_pcb')
  w.board = { ...w.board!, mates: [{ path: p, ref: 'J1', otherRef: 'J2', mode: 'straight' }] }
  ok(/außerhalb/.test(await errA(() => wc('connector_check', { other_path: p }))) && /außerhalb/.test(await errA(() => wc('connector_check', {}))) && q.length === 2 && q.every(t => t.includes(p)), 'Gegenplatine nur im Projekt genannt: erst fragen, bei „Nein" nicht lesen')
  rememberMate(defaultSettingsFile(), p)
  ok(!/außerhalb/.test(await errA(() => wc('connector_check', { other_path: p }))) && q.length === 2, 'vom Nutzer in der App gewählte Gegenplatine: ohne Rückfrage')
  if (was === undefined) delete process.env.APPDATA; else process.env.APPDATA = was
}
ok(existsSync((await lc('export_fab', { folder: join(out, 'entwurf') })).zip), 'Ausgabeordner der App: Fertigungsdaten dürfen hin, gelesen wird dort nichts')

console.log('Gleichzeitige Änderungen')
{ // ein Werkzeug ändert das Projekt, während ein PDF gelesen wird
  const p = new Session(); p.newProject({ name: 'P' }); writeFileSync(join(free, 'T1.pdf'), pdf('T1 Absolute Maximum Ratings'))
  const job = p.datasheetImport({ path: join(free, 'T1.pdf'), mpn: 'T1' }); p.setRules({ clearance: 0.33 }); await job
  ok(p.board!.rules?.clearance === 0.33 && !!Object.keys(p.board!.datasheets ?? {}).length, 'Regel und Datenblatt sind beide da')
}

console.log('Regeln der Platine beim Umbau der Lagen')
{
  const p = new Session(); p.newProject({ name: 'L', width: 50, height: 40, layers: 4 }); p.placeBlock({ id: 'ldo3v3' }); p.syncToBoard(); p.autoPlace({})
  p.setRules({ track_width: 0.4, via_drill: 0.4, via_diameter: 0.9 }); p.routeAll({})
  p.board = { ...p.board!, tracks: p.board!.tracks.map(t => ({ ...t, layer: 'In1.Cu' })), pours: [], zones: [] }
  const r = p.setLayers({ count: 2, content: 'reroute' })
  ok(r.rerouted_nets!.length > 0 && p.board!.tracks.length > 0 && p.board!.tracks.every(t => t.w >= 0.4 - 1e-9) && p.board!.vias.every(v => v.drill >= 0.4 - 1e-9 && v.d >= 0.9 - 1e-9), `neu verlegt mit 0,4 mm und Vias 0,9/0,4 aus den Regeln (${p.board!.tracks.length} Bahnen, ${p.board!.vias.length} Vias)`)
  ok(/schräg/.test(err(() => p.addTrack({ net: p.board!.nets[1], layer: 'top', points: [{ x: 1, y: 1 }, { x: 4, y: 2 }] }))), 'schräge Leiterbahn wird abgelehnt')
  const v = p.board!.vias.length; p.addVia({ net: p.board!.nets[1], x: 2, y: 2 }); const last = p.board!.vias.slice(v).find(x => !(x as { auto?: boolean }).auto)!; ok(last.drill === 0.4 && last.d === 0.9, 'add_via ohne Maße nimmt die Regeln')
}

console.log('Unsinnige Angaben')
ok(/temp_rise/.test(err(() => calcTrace(null, { current: 1, temp_rise: 0 }))) && /temp_rise/.test(err(() => calcTrace(null, { current: 1, temp_rise: -5 }))) && /current/.test(err(() => calcTrace(null, { current: NaN }))) && /length_mm/.test(err(() => calcTrace(null, { current: 1, length_mm: -1 }))), 'calc_trace')
ok(/vref/.test(err(() => calcResistors({ vref: -1, vout: 5 }))) && /vref/.test(err(() => calcResistors({ vref: 0, vout: 5 }))) && /nicht beides/.test(err(() => calcResistors({ vref: 1, vin: 12, vout: 5 }))) && /sum_ohm/.test(err(() => calcResistors({ vref: 1, vout: 5, sum_ohm: 0 }))), 'calc_resistors')
ok(/gap/.test(err(() => calcImpedance(null, { height: 0.2, width: 0.3, gap: 0, differential: true }))) && /er/.test(err(() => calcImpedance(null, { height: 0.2, width: 0.3, er: 0.5 }))) && /volts/.test(err(() => calcClearance({ volts: Infinity }))), 'calc_impedance, calc_clearance')
{
  const p = new Session(); p.newProject({ name: 'S' }); p.placeBlock({ id: 'ldo3v3' }); p.syncToBoard(); const b = p.board!, ref = b.footprints[0].ref
  ok(calcTrace(p.board, { current: 1 }).via.plating_um === 18 && (p.setRules({ via_plating_um: 25 }), calcTrace(p.board, { current: 1 }).via.plating_um === 25), 'calc_trace nimmt die Hülsendicke des Projekts')
  for (const a of [{ tstop_ms: -1 }, { tstop_ms: 1e9 }, { sources: [{ net: '+5V', volts: NaN }] }, { loads: [{ net: '+5V' }] }, { closed: ['SW99'] }]) ok(err(() => simRun(b, { nets: ['+3V3'], ...a })) !== '', `sim_run ${JSON.stringify(a)}`)
  ok(/GIBTSNICHT/.test(err(() => simRun(b, { nets: ['GIBTSNICHT'] }))) && /GIBTSNICHT/.test(err(() => simMonteCarlo(b, { ref: 'GIBTSNICHT' }))), 'unbekannte Messorte sind ein Fehler')
  const pt = { temp_c: 60, ambient_c: 25 }
  ok(/Bauteil XX gibt es nicht/.test(err(() => thermalCompare(b, { points: [{ ref: 'XX', ...pt }] }))) && /powers: Bauteil YY/.test(err(() => thermalCompare(b, { points: [{ ref, ...pt }], powers: { YY: 1 } }))) && /temp_c/.test(err(() => thermalCompare(b, { points: [{ ref, temp_c: 9999, ambient_c: 25 }] }))) && /x \(mm/.test(err(() => thermalCompare(b, { points: [{ x: 900, y: 5, ...pt }] }))), 'thermal_compare: unbekanntes Bauteil, falsche Temperatur, Punkt neben der Platine')
  const stored = { ...b, thermalMeasure: { points: [{ id: 'm1', side: 'top' as const, t: 50, ambient: 25, ref }] } }
  ok(/save_points: true/.test(err(() => thermalCompare(stored, { points: [{ ref, ...pt }], apply_calibration: true, powers: { [ref]: 0.5 } }))), 'Kalibrierung nennt nie eine Punktzahl, die nicht zu den gespeicherten Punkten passt')
  const j = new Session(); j.newProject({ name: 'J' }); j.schematicAddPart({ symbol: 'Connector_Generic:Conn_01x04', footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical' }); j.syncToBoard()
  ok(/Stecker J9 gibt es auf dieser Platine nicht.*J1/.test(err(() => connectorCheck(j.board!, { other_path: 'x', ref: 'J9' }, () => j.board!))) && /Stecker J8 gibt es auf der Gegenplatine nicht.*J1/.test(err(() => connectorCheck(j.board!, { other_path: 'x', ref: 'J1', other_ref: 'J8' }, () => j.board!))) && /map/.test(err(() => connectorCheck(j.board!, { other_path: 'x', ref: 'J1', other_ref: 'J1', mode: 'custom' }, () => j.board!))), 'connector_check: unbekannte Stecker hier und dort, custom ohne map')
}

console.log('Länge der Antworten')
{
  const big = fit(Array.from({ length: 5000 }, (_, i) => ({ ref: 'R' + i, value: '10k', x: i, y: i }))), j = JSON.parse(big)
  ok(big.length <= MAX_CHARS && j.total === 5000 && j.items.length > 500 && j.items[0].ref === 'R0' && j.shortened[0].total === 5000, `Liste gekürzt auf ${j.items.length} von 5000, mit Hinweis`)
  const t = JSON.parse(fit({ kurz: 1, text: 'x'.repeat(300_000), liste: [1, 2, 3] })); ok(t.kurz === 1 && t.liste.length === 3 && /gekürzt/.test(t.text) && t.text.length < MAX_CHARS, 'langer Text gekürzt, der Rest bleibt')
  ok(fit({ a: 1 }) === '{"a":1}' && fit(undefined) === '{}', 'kurze Antworten unverändert')
}

function pdf(text: string): string {
  const st = `BT /F1 12 Tf 40 700 Td (${text}) Tj ET`, objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${st.length}>>stream\n${st}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let o = '%PDF-1.4\n'; const at: number[] = []; objs.forEach((x, i) => { at.push(o.length); o += `${i + 1} 0 obj${x}endobj\n` })
  const x = o.length; return o + `xref\n0 6\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`
}
console.log('Speichern und zu weite Ordner')
{
  const w = new Files([free], true), p = join(free, 'rest.boardlab'), old = `${p}.999999.1.tmp`, fresh = `${p}.999999.2.tmp`
  // Rest eines abgebrochenen Speicherns, auch unter den nächsten Namen dieses Prozesses
  for (let i = 1; i < 12; i++) writeFileSync(`${p}.${process.pid}.${i}.tmp`, 'halb'); writeFileSync(old, 'halb'); writeFileSync(fresh, 'halb'); utimesSync(old, 1e9, 1e9)
  w.write(w.target(p, ['.boardlab']), 'ganz'); ok(readFileSync(p, 'utf8') === 'ganz' && !existsSync(old) && existsSync(fresh), 'liegengebliebene Zwischendateien stören nicht; alte räumt das Speichern weg')
  ok(tooWide(homedir()) && tooWide(dirname(homedir())) && tooWide(parse(homedir()).root) && tooWide(parse(free).root) && !tooWide(join(homedir(), 'Documents')) && !tooWide(free), 'Laufwerkswurzel, Benutzerordner und alles darüber gelten als zu weit')
  w.project = homedir(); let no = ''; try { w.target(join(homedir(), 'x.boardlab'), ['.boardlab']) } catch (e) { no = (e as Error).message }
  ok(/nicht freigegeben/.test(no) && w.folders().join() === free, 'Platine direkt im Benutzerordner: Er wird nicht zum Schreiben frei'); w.project = join(free, 'unter'); ok(w.folders().length === 2, 'ein gewöhnlicher Projektordner schon')
}
try { rmSync(join(free, 'bruecke'), { force: true }) } catch { /* Verknüpfung */ }
rmSync(root, { recursive: true, force: true })
console.log('Platine mit unbrauchbaren Maßen')
for (const x of [NaN, 1e9]) {
  const srv = new McpServer({ name: 'b', version: '0' }), s = new Session(), dir = mkdtempSync(join(tmpdir(), 'boardlab-mass-')); s.files = new Files([dir], true); registerTools(srv, s)
  const [a, b] = InMemoryTransport.createLinkedPair(), cl = new Client({ name: 'c', version: '0' }); await srv.connect(a); await cl.connect(b)
  await cl.callTool({ name: 'open_project', arguments: { path: 'demo' } })
  const bad = s.board = { ...s.board!, tracks: s.board!.tracks.map((t, i) => i ? t : { ...t, b: { x, y: t.b.y } }) }
  for (const name of ['project_summary', 'run_drc', 'check_layout', 'run_checks', 'design_review', 'net_overview', 'view_board', 'route_all', 'export_fab']) {
    s.board = bad; const r = await cl.callTool({ name, arguments: name === 'export_fab' ? { folder: join(dir, 'fab') } : {} }) as { isError?: boolean; content: { text?: string }[] }
    ok(r.isError === true && /nicht möglich: .*unbrauchbare/.test(r.content[0].text ?? ''), `${x}, ${name}: ${String(r.content[0].text).slice(0, 70)}`)
  }
  ok(!(await cl.callTool({ name: 'list_nets', arguments: {} })).isError, `${x}: der Server läuft danach weiter`); ok(!existsSync(join(dir, 'fab')) || !readdirSync(join(dir, 'fab')).length, `${x}: keine Fertigungsdatei geschrieben`); await cl.close(); rmSync(dir, { recursive: true, force: true })
}
console.log(failed ? `\n${failed} Fehler` : '\nDateizugriff und Angaben: alles in Ordnung'); process.exit(failed ? 1 : 0)
