// Funde der KI gehören zur Prüfung, nicht zum Stand der Platine: Kein Weg, der einen anderen Stand derselben Platine holt, nimmt sie mit weg. Was dort
// anders liegt, heißt „Stelle geändert"; ein anderes Projekt bekommt sie nicht.   npx tsx tests/pruefspur.ts
import './fixtures/heim'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { carryOver, inputsOf, keepOwn, withInputs } from '../src/core/easyeda/wechsel'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board } from '../src/core/model'
import { boardRelease } from '../src/core/quality/verdict'
import { addFindings, reviewReport, withdrawFindings } from '../src/core/review/boardSteps'
import { guidedState } from '../src/core/review/guided'
import { carryJudged, JudgeTrail, stepTo } from '../src/core/review/reviewTrail'
import { renameMentions } from '../src/core/schematic/refs'
import { Session } from '../src/mcp/session'
import { Sitzung } from '../src/mcp/sitzung'
import { schaltung } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric', K = 'TerminalBlock:TerminalBlock_bornier-2_P5.08mm', dir = mkdtempSync(join(tmpdir(), 'boardlab-spur-')), path = (n: string) => join(dir, n)
process.env.BOARDLAB_MCP_DIRS = dir
const mk = (r1 = '100k', name = 'Spur'): Board => ({ ...setNetVoltageTool(schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ['U1', 'XY9000', 'Package_SO:SOIC-8', '1/VIN:VIN 2/EN:EN 3/GND:GND'], ['R1', r1, R, '1:VIN 2:EN'], ['R2', '10k', R, '1:EN 2:GND']]), { net: 'VIN', volts: 24 }).board, name })
const find = (b: Board, place = 'U1.2', date = '2027-01-01T10:00:00.000Z'): Board => addFindings(b, [{ place, cause: 'Der Pegel an dieser Stelle ist falsch gewählt', proof: 'Fachwissen', state: 'Fehler', kind: 'Spannung', should: 'höchstens 1 V' }], { date }).board
/** Der Fund zählt noch: gültig oder als geänderte Stelle, und die Schlussprüfung hat ihn als offenen Punkt */
const kept = (b: Board | null, changed = false) => !!b && guidedState(b).faults.length === (changed ? 0 : 1) && guidedState(b).gone.length === (changed ? 1 : 0) && boardRelease(b).todo.some(t => /KI beurteilt/.test(t) && (!changed || /Stelle geändert/.test(t))) && /Der Pegel an dieser Stelle/.test(reviewReport(b))
const file = (n: string, b: Board) => { writeFileSync(path(n), saveProject(b)); return path(n) }
const setR1 = (b: Board, v: string): Board => ({ ...b, footprints: b.footprints.map(f => f.ref === 'R1' ? { ...f, value: v } : f) })

console.log('Zwischenstände')
{
  const s = new Session(); s.board = mk(); s.snapshot({ action: 'save', name: 'a' }); s.board = find(s.need()); s.snapshot({ action: 'restore', name: 'a' }); ok(kept(s.board), 'snapshot restore: gleiche Schaltung, der Fund gilt weiter')
  s.board = setR1(mk(), '47k'); s.snapshot({ action: 'save', name: 'b' }); s.board = find(mk(), 'U1.2', '2027-01-01T11:00:00.000Z'); s.snapshot({ action: 'restore', name: 'b' }); ok(kept(s.board, true), 'am alten Stand ist die Stelle anders: „Stelle geändert"')
  const t = new Session(); t.board = find(mk()); t.snapshot({ action: 'save', name: 'mit' }); t.board = withdrawFindings(t.need(), [{ place: 'U1.2', why: 'Der Typ verträgt diesen Pegel' }], { date: '2027-01-01T12:00:00.000Z' }).board; t.snapshot({ action: 'restore', name: 'mit' }); ok(!guidedState(t.need()).faults.length && guidedState(t.need()).back.length === 1, 'eine jüngere Rücknahme gilt auch am älteren Stand, mit Spur')
  const m = s.mark(), u = new Session(); u.reset(JSON.parse(JSON.stringify({ ...m, snaps: [] })) as never); ok((JSON.parse(JSON.stringify(m.trail)) as unknown[]).length > 0 && u.mark().trail!.length > 0, 'die Spur übersteht einen Neustart des Rechenteils')
}

console.log('Dateien')
{
  const a = file('a.boardlab', mk()), s = new Session(); s.openProject({ path: a }); s.board = find(s.need()); s.openProject({ path: a }); ok(kept(s.board) && s.savedBoard !== s.board, 'dieselbe Datei neu geöffnet: Der Fund kommt mit, der Stand gilt als nicht gespeichert')
  const other = file('fremd.boardlab', mk('100k', 'Anderes')); s.openProject({ path: other }); ok(!s.need().judged?.length, 'ein anderes Projekt bekommt ihn nicht'); s.openProject({ path: a }); ok(kept(s.board), 'zurück in der ersten Datei ist er wieder da')
  s.saveProject({ path: path('kopie.boardlab') }); s.board = withdrawFindings(s.need(), [{ place: 'U1.2', why: 'nur zum Aufräumen der Probe' }]).board; s.board = find(s.need(), 'U1.1', '2027-01-01T13:00:00.000Z'); s.openProject({ path: path('kopie.boardlab') }); ok(guidedState(s.need()).faults.some(j => j.lines![0].place!.startsWith('U1.1')), 'unter anderem Namen gespeichert und geöffnet'); s.openProject({ path: a }); ok(guidedState(s.need()).faults.some(j => j.lines![0].place!.startsWith('U1.1')), 'und in der ursprünglichen Datei ebenso')
  const v = new Session(), p = file('wechsel.boardlab', mk()); v.openProject({ path: p }); v.snapshot({ action: 'save', name: 'alt' }); v.board = find(v.need()); v.openProject({ path: other }); v.snapshot({ action: 'restore', name: 'alt' }); ok(kept(v.board), 'Zwischenstand aus einem anderen Projekt heraus zurückgeholt')
  const w = new Session(), q = file('aussen.boardlab', mk()); w.openProject({ path: q }); w.snapshot({ action: 'save', name: 'alt' }); await new Promise(r => setTimeout(r, 30)); writeFileSync(q, saveProject(setR1(mk(), '47k'))); w.openProject({ path: q }); w.board = find(w.need()); w.snapshot({ action: 'restore', name: 'alt' }); ok(kept(w.board, true), 'Zwischenstand, der älter ist als die Datei: „Stelle geändert"')
}

console.log('Frühere Sitzung')
{
  const root = path('sitzungen'), a = file('frueher.boardlab', mk()), s1 = new Session(), k1 = new Sitzung(s1, 'aaaaaaaa1', 't', root); s1.openProject({ path: a }); k1.save('open_project'); s1.board = setR1(s1.need(), '99k'); k1.save('x'); await new Promise(r => setTimeout(r, 200)); writeFileSync(join(root, 'aaaaaaaa1', 'lebt'), '999999')
  const s2 = new Session(), k2 = new Sitzung(s2, 'bbbbbbbb2', 't', root); s2.earlier = k2; s2.openProject({ path: a }); s2.board = find(s2.need()); let why = ''; try { s2.openProject({ path: 'letzte' }) } catch (e) { why = (e as Error).message }
  ok(kept(s2.board, true), `Stand einer früheren Sitzung derselben Datei: Der Fund kommt mit${why ? ` (${why.slice(0, 160)})` : ''}`)
}

console.log('EasyEDA')
{
  const now = find(mk()), fresh = (b: Board): Board => { const { judged: _, netVolts: _v, ...rest } = b; return rest as Board }
  ok(kept(carryOver(now, fresh(mk()))), 'Abgleich: Stand aus EasyEDA übernommen'); ok(kept(carryOver(now, fresh(setR1(mk(), '47k'))), true), 'Sicherung mit anderem Wert zurückgespielt und gelesen: „Stelle geändert"')
  ok(kept(carryOver(now, { ...fresh(mk()), judged: [] })), 'auch wenn der gelesene Stand selbst eine leere Liste trägt'); const i = inputsOf(now, fresh(mk())); ok(kept(withInputs({ ...fresh(mk()), judged: [] }, i).board), 'Projekt neu geöffnet: aus den gemerkten Vorgaben')
  const older = find(mk(), 'U1.1', '2026-12-01T00:00:00.000Z'), both = withInputs({ ...older }, i).board; ok(guidedState(both).finds.length === 2, 'gemerkte und vorhandene Funde kommen zusammen'); ok(kept({ ...keepOwn(now, fresh(mk())), netVolts: now.netVolts }), 'nach easyeda_push')
}

console.log('Fenster')
{
  const b0 = mk(), b1 = find(b0), back = stepTo(b1, b0); ok(kept(back), 'Rückgängig: Der Fund bleibt'); ok(stepTo(back, b1) === b1, 'Wiederholen: unverändert dieselbe Platine'); ok(kept(stepTo(b1, setR1(b0, '47k')), true), 'Rückgängig zu einem anderen Wert: „Stelle geändert"')
  const map = { refs: new Map([['U1', 'U7']]), nets: new Map<string, string>() }, ren = renameMentions({ ...b1, footprints: b1.footprints.map(f => f.ref === 'U1' ? { ...f, ref: 'U7' } : f) }, map), late = find({ ...ren, judged: [] }, 'U7.2', '2027-01-01T15:00:00.000Z'); ok(kept(stepTo(late, b0, map, true)), 'Rückgängig über eine Umnummerierung: Der Fund findet sein Teil unter dem alten Namen'); ok(kept(stepTo(ren, b1)) && kept(carryJudged(ren.judged, b1)), 'und wird nicht doppelt')
  const t = new JudgeTrail(); t.keep('C:\\x\\A.boardlab', b1); ok(kept(t.take('c:/x/a.boardlab', loadProject(saveProject(b0)))) && !t.take('c:/x/b.boardlab', b0).judged?.length, 'dieselbe Datei neu geöffnet, eine andere bekommt nichts'); t.keep('c:/x/E.eprj2', b1); ok(!t.take('c:/x/E.eprj2', { ...b0, name: 'Zweite' }).judged?.length, 'zweite Platine derselben EasyEDA-Datei bekommt nichts')
  const r = new JudgeTrail(); r.keep(null, b1); ok(kept(r.recover(loadProject(saveProject(b0)))) && kept(r.recover(setR1(b0, '47k')), true), 'Sicherung oder aufgehobene Fassung ohne Dateinamen zurückgeholt'); ok(!r.recover({ ...b0, name: 'Anderes' }).judged?.length && !r.recover({ ...b0, footprints: b0.footprints.map(f => ({ ...f, ref: 'X' + f.ref })) }).judged?.length, 'ein anderes Projekt bekommt nichts')
  const app = readFileSync('src/renderer/src/App.tsx', 'utf8'); ok(/stepTo\(board, to, mine\?\.map, true\)/.test(app) && /stepTo\(board, to, mine\?\.map\)/.test(app) && /judgeTrail\.current\.take\(path, b\)/.test(app) && /judgeTrail\.current\.keep\(/.test(app) && app.split('judgeTrail.current.recover(').length === 5, 'das Fenster geht für Rückgängig, Wiederholen, Öffnen und Sicherungen diesen Weg')
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
