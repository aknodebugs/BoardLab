// Nichts geht verloren: Zwischenstände gehören zu ihrem Projekt, Export und Projektwechsel ersetzen keine fremde Arbeit, und eine
// Änderung des Nutzers während einer Rechnung des Assistenten bleibt.
//   npx tsx tests/projektwechsel.ts
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { givenBoards, replacesProject } from '../src/assistant/entwurf'
import { liveToolRunner, startLiveServer, type LiveBridge } from '../src/assistant/live'
import { loadProject } from '../src/core/edit/project'
import type { Board } from '../src/core/model'
import { Files } from '../src/mcp/files'
import { AUTO_SNAPS, Session } from '../src/mcp/session'
import { closeSession, Sitzung } from '../src/mcp/sitzung'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const dir = mkdtempSync(join(tmpdir(), 'boardlab-wechsel-')), nameIn = (p: string) => loadProject(readFileSync(p, 'utf8')).name
const throws = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
const start = () => { const s = new Session(); s.files = new Files([dir]); return s }
const draw = (s: Session, ref = 'R1') => s.schematicAddPart({ symbol: 'Device:R', ref, value: '10k', footprint: 'Resistor_SMD:R_0603_1608Metric' })

try {
  console.log('Zwischenstand eines anderen Projekts')
  const a = join(dir, 'A.boardlab'), b = join(dir, 'B.boardlab')
  let s = start()
  s.newProject({ name: 'A' }); draw(s); s.saveProject({ path: a }); s.snapshot({ action: 'save', name: 'a1' })
  s.newProject({ name: 'B' }); draw(s); s.saveProject({ path: b })
  const list = s.snapshot({ action: 'list' }) as { snapshots: { other_project?: string }[] }
  ok(list.snapshots[0].other_project === 'A', 'die Liste nennt das andere Projekt')
  const back = s.snapshot({ action: 'restore', name: 'a1' }) as { switched?: string }
  ok(/anderen Projekt/.test(back.switched ?? '') && s.file === a, 'zurückgeholt gehört er wieder zu seiner Datei')
  s.saveProject({})
  ok(nameIn(a) === 'A' && nameIn(b) === 'B', 'Speichern trifft A, B bleibt B')
  ok(!('switched' in s.snapshot({ action: 'restore', name: 'a1' })), 'danach ist es wieder das offene Projekt')

  console.log('Ungespeichertes beim Projektwechsel')
  s = start(); s.newProject({ name: 'Lampe' })
  ok(!('previous_project' in s.newProject({ name: 'Lampe' })), 'leeres Projekt: nichts zu melden')
  draw(s); const parts = s.sch().symbols.length
  const n1 = s.newProject({ name: 'Neu' }) as { previous_project?: string }
  ok(/nicht gespeichert: Lampe/.test(n1.previous_project ?? ''), 'new_project meldet den ungespeicherten Stand')
  draw(s); const n2 = s.openProject({ path: a }) as { previous_project?: string }
  ok(/nicht gespeichert: Neu/.test(n2.previous_project ?? ''), 'open_project ebenso')
  s.snapshot({ action: 'restore', name: 'nicht gespeichert: Lampe' })
  ok(s.board!.name === 'Lampe' && s.sch().symbols.length === parts && s.file === '', 'der Stand lässt sich zurückholen')
  ok(!('previous_project' in s.openProject({ path: a })) || s.board!.name === 'A', 'geöffnet und unverändert')
  ok(!('previous_project' in s.openProject({ path: b })), 'unverändert geöffnetes Projekt: nichts zu melden')
  let gone = ''
  for (let i = 0; i < AUTO_SNAPS + 2; i++) { gone += (s.newProject({ name: 'V' + i }) as { previous_project?: string }).previous_project ?? ''; draw(s) }
  ok((s.snapshot({ action: 'list' }) as { snapshots: { name: string }[] }).snapshots.filter(x => /^nicht gespeichert/.test(x.name)).length === AUTO_SNAPS && /weggefallen/.test(gone), 'die Zahl solcher Stände ist begrenzt; fällt einer weg, steht es in der Antwort')
  s = start(); s.newProject({ name: 'A' }); draw(s); s.snapshot({ action: 'save' }); s.newProject({ name: 'B' }); draw(s)
  const same = s.snapshot({ action: 'save' }) as { note?: string }
  ok(/vorher \(A\)/.test(same.note ?? '') && (s.snapshot({ action: 'restore', name: 'vorher (A)' }), s.board!.name === 'A'), 'gleicher Name in zwei Projekten: Der erste Stand bleibt')
  s = start(); s.openProject({ path: a }); draw(s, 'R5'); s.openProject({ path: a }); s.snapshot({ action: 'restore', name: 'nicht gespeichert: A' })
  ok(!throws(() => s.saveProject({})) && loadProject(readFileSync(a, 'utf8')).schematic!.symbols.length === 2, 'dieselbe Datei neu geöffnet, Stand zurückgeholt: Speichern geht')

  console.log('Sitzungsende und „letzte"')
  {
    const root = join(dir, 'sitzungen'), names = (x: Session) => (x.snapshot({ action: 'list' }) as { snapshots: { name: string }[] }).snapshots.map(y => y.name)
    const open = (id: string) => { const x = start(), z = new Sitzung(x, id, '0', root); x.earlier = z as never; return { x, z, end: () => { z.save('t'); closeSession(id, root) } } }
    let q = open('sitzung-1'); q.x.newProject({ name: 'Uhr' }); draw(q.x); q.x.newProject({ name: 'Box' }); draw(q.x); q.x.saveProject({ path: join(dir, 'Box.boardlab') }); q.end()
    q = open('sitzung-2'); ok(/„Uhr"/.test(q.z.hint()) && !/„Box"/.test(q.z.hint()), 'beiseitegelegtes, nie gespeichertes Projekt überlebt das Sitzungsende, das gespeicherte wird nicht angeboten')
    q.x.newProject({ name: 'X' }); draw(q.x); q.x.newProject({ name: 'Neu' }); draw(q.x); q.x.snapshot({ action: 'save', name: 'Variante 1' })
    q.x.openProject({ path: 'letzte' }); const l = names(q.x)
    ok(q.x.board!.name === 'Uhr' && q.x.file === '' && l.includes('Variante 1') && l.includes('nicht gespeichert: X'), '„letzte" öffnet es und behält die Stände der laufenden Sitzung: ' + l.join(', '))
    q.x.snapshot({ action: 'restore', name: 'Variante 1' }); ok(q.x.board!.name === 'Neu' && q.x.file === '', 'die Stände gehören weiter zu ihrem Projekt')
    q.x.snapshot({ action: 'restore', name: names(q.x).find(n => /Uhr/.test(n))! }); q.x.saveProject({ path: join(dir, 'Uhr.boardlab') }); q.z.save('save_project')
    const after = open('sitzung-3').z.hint(); ok(!/„Uhr"/.test(after), 'gespeichert wird es nicht noch einmal angeboten' + after)
    q = open('sitzung-4'); q.x.newProject({ name: 'Garten' }); draw(q.x); q.x.snapshot({ action: 'save', name: 'vor dem Umbau' }); q.x.newProject({ name: 'Zwei' }); draw(q.x); q.x.saveProject({ path: join(dir, 'Zwei.boardlab') }); q.end()
    ok(/„Garten"/.test(open('sitzung-5').z.hint()), 'auch mit eigenem Zwischenstand überlebt ein ungespeichertes Projekt das Sitzungsende')
    const y = start(); y.newProject({ name: 'Rolle' }); draw(y); y.snapshot({ action: 'save', name: 'eins' }); draw(y, 'R2'); draw(y, 'R3')
    const r = y.snapshot({ action: 'restore', name: 'eins' }) as { previous_state?: string }, n1 = y.sch().symbols.length; y.snapshot({ action: 'restore', name: 'vor dem Zurückholen' })
    ok(!!r.previous_state && n1 === 1 && y.sch().symbols.length === 3, 'Zurückholen verwirft den Stand davor nicht')
    y.snapshot({ action: 'restore', name: 'eins' }); draw(y, 'R7'); y.snapshot({ action: 'restore', name: 'eins' })
    y.snapshot({ action: 'restore', name: 'vor dem Zurückholen' }); ok(y.sch().symbols.length === 3, 'auch beim zweiten Mal bleibt der erste Stand')
  }

  console.log('Gleicher Name, anderes Projekt')
  s = start(); s.newProject({ name: 'Entwurf' }); draw(s); const p1 = (s.saveProject({}) as { saved: string }).saved
  s.newProject({ name: 'Entwurf' }); draw(s); draw(s, 'R2'); const p2 = (s.saveProject({}) as { saved: string }).saved
  ok(p1 !== p2 && loadProject(readFileSync(p1, 'utf8')).schematic!.symbols.length === 1, 'das zweite Projekt bekommt einen eigenen Dateinamen')
  ok(/anderes Projekt/.test(throws(() => s.saveProject({ path: p1 }))), 'ausdrücklich auf die Datei des anderen: abgelehnt')
  ok((s.saveProject({}) as { saved: string }).saved === p2 && !throws(() => s.saveProject({ path: p1, overwrite: true })), 'eigene Datei ohne Rückfrage, fremde nur mit overwrite')

  console.log('Export in den Projektordner')
  s = start(); s.openProject({ path: 'demo' }); s.board = { ...s.need(), name: 'Demo' }
  const own = join(dir, 'Demo.boardlab'); s.saveProject({ path: own }); const before = readFileSync(own, 'utf8')
  s.board = { ...s.need(), name: 'Demo', edited: true, texts: [] }
  await s.exportFab({ folder: dir })
  ok(readFileSync(own, 'utf8') === before && existsSync(join(dir, 'Demo_Fertigung.boardlab')), 'das gespeicherte Projekt bleibt, der Export hat eine eigene Datei')

  s.openProject({ path: join(dir, 'Demo_Fertigung.boardlab') }); s.board = { ...s.need(), edited: true }; s.saveProject({}); const mine = readFileSync(join(dir, 'Demo_Fertigung.boardlab'), 'utf8')
  s.openProject({ path: own }); await s.exportFab({ folder: dir })
  ok(readFileSync(join(dir, 'Demo_Fertigung.boardlab'), 'utf8') === mine && existsSync(join(dir, 'Demo_Fertigung-2.zip')), 'ein geöffneter und geänderter Fertigungsstand wird nicht ersetzt')
  s.openProject({ path: 'demo' }); s.board = { ...s.need(), name: 'Demo' }; const zip = readFileSync(join(dir, 'Demo_Fertigung-2.zip')); await s.exportFab({ folder: dir })
  ok(readFileSync(join(dir, 'Demo_Fertigung-2.zip')).equals(zip), 'gleich benanntes anderes Projekt: Die Fertigungsdaten des ersten bleiben')

  console.log('Sicherung der Sitzung')
  const root = join(dir, 'sitzungen'); s = start(); const k = new Sitzung(s, 'test-sitzung-1', '1', root)
  s.newProject({ name: 'A' }); draw(s); s.saveProject({ path: a, overwrite: true }); s.snapshot({ action: 'save', name: 'a1' }); s.newProject({ name: 'B' }); draw(s); k.save('schematic_add_part')
  const t = start(); new Sitzung(t, 'test-sitzung-1', '1', root).resume(); t.snapshot({ action: 'restore', name: 'a1' })
  ok(t.board!.name === 'A' && t.file === a, 'auch nach einem Neustart gehört der Zwischenstand zu seiner Datei')

  t.newProject({ name: 'C' }); draw(t)
  ok(/anderes Projekt/.test(throws(() => t.saveProject({ path: a }))), 'nach dem Neustart bleibt die Datei des anderen Projekts geschützt')

  console.log('Nutzer ändert während der Rechnung')
  const ui = { board: null as Board | null, version: 0, doc: 'd1', hidden: null as Board | null }, given = givenBoards(), sets: { tool: string; fresh: boolean }[] = []
  let during: (() => void) | null = null
  const bridge: LiveBridge = {
    get: async have => { given.give(ui.version, ui.board); const r = have === ui.version ? { version: ui.version } : { version: ui.version, board: ui.board, doc: ui.doc }; const d = during; during = null; setTimeout(() => d?.(), 0); return r },
    set: async (board, info) => { await new Promise(r => setTimeout(r, 5)); const stale = given.stale(info.base, ui.version, ui.hidden ?? ui.board), swap = replacesProject(info); if (stale && !swap) return { conflict: true }; sets.push(info); ui.board = structuredClone(board); if (info.tool === 'new_project' || info.fresh) ui.doc += 'x'; ui.version++; return stale ? { version: ui.version, replaced: true as const } : ui.version }
  }
  const live = await startLiveServer(bridge), tools = await liveToolRunner(live), call = async (n: string, x: object = {}) => (await tools.call(n, x as Record<string, unknown>)).text
  await call('new_project', { name: 'App', width: 50, height: 30 })
  during = () => { ui.board = { ...ui.board!, name: 'vom Nutzer' }; ui.version++ }
  const r = await call('set_board_size', { width: 70, height: 30 })
  ok(/Nicht übernommen/.test(r) && ui.board!.name === 'vom Nutzer' && ui.board!.bbox.maxX - ui.board!.bbox.minX === 50, 'seine Änderung bleibt, das Werkzeug meldet es')
  await call('set_board_size', { width: 70, height: 30 })
  ok(ui.board!.name === 'vom Nutzer' && ui.board!.bbox.maxX - ui.board!.bbox.minX === 70, 'der zweite Aufruf rechnet mit dem neuen Stand')
  during = () => { ui.version++ }
  ok(!/Nicht übernommen/.test(await call('set_board_size', { width: 72, height: 30 })) && ui.board!.bbox.maxX - ui.board!.bbox.minX === 72, 'nur etwas angesehen, nichts geändert: Das Ergebnis kommt an')
  await call('snapshot', { action: 'save', name: 'app' })
  await call('snapshot', { action: 'restore', name: 'app' })
  ok(!sets.at(-1)!.fresh, 'Zwischenstand desselben Projekts: kein Projektwechsel')
  ui.board = { ...ui.board!, name: 'andere Datei' }; ui.version++; ui.doc = 'd2'
  const sw = await call('snapshot', { action: 'restore', name: 'app' })
  ok(/anderen Projekt/.test(sw) && sets.at(-1)!.fresh, 'nach dem Öffnen einer anderen Datei: Die Oberfläche löst den Dateibezug')
  during = () => { ui.board = { ...ui.board!, name: 'noch geändert' }; ui.version++ }
  ok(/user_changes/.test(await call('new_project', { name: 'Neu', width: 40, height: 40 })) && ui.board!.name === 'Neu', 'neues Projekt, während der Nutzer am alten arbeitet: Die Antwort sagt es')
  during = () => { ui.hidden = { ...ui.board!, name: 'geändert, dann Vorschau' }; ui.version++ }
  ok(/Nicht übernommen/.test(await call('set_board_size', { width: 45, height: 40 })), 'geändert und dann eine Vorschau geöffnet: nichts überschrieben'); ui.hidden = null
  during = () => { ui.board = null; ui.version++ }
  ok(/Nicht übernommen/.test(await call('set_board_size', { width: 46, height: 40 })) && !ui.board, 'Projekt geschlossen: Es geht nicht von selbst wieder auf')
  await tools.close(); await live.close()
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
console.log(failed ? `\n${failed} FEHLER` : '\nProjektwechsel: alles in Ordnung')
process.exit(failed ? 1 : 0)
