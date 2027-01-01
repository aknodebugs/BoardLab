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
import { acceptPoints, boardRelease } from '../src/core/quality/verdict'
import { addFindings, answer, linesOf, progress, reviewReport, withdrawFindings } from '../src/core/review/boardSteps'
import { guidedState } from '../src/core/review/guided'
import { carryJudged, formerLines, JudgeTrail, settleFormer, stepTo } from '../src/core/review/reviewTrail'
import { renameMentions } from '../src/core/schematic/refs'
import { learnCatalog } from '../src/core/parts/catalog'
import { releaseView } from '../src/mcp/quality'
import { newTalk, reviewBoard } from '../src/mcp/reviewBoard'
import { Session } from '../src/mcp/session'
import { Sitzung } from '../src/mcp/sitzung'
import { schaltung } from './fixtures/schaltung'

/** Der dauerhafte Lauf ist kurz, zum Suchen BOARDLAB_ZUFALL=200 */
const RUNS = Number(process.env.BOARDLAB_ZUFALL) || 30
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
  const r = new JudgeTrail(); r.keep(null, b1); ok(kept(r.recover(loadProject(saveProject(b0)))) && kept(r.recover(setR1(b0, '47k')), true), 'Sicherung oder aufgehobene Fassung ohne Dateinamen zurückgeholt'); ok(!r.recover({ ...b0, name: 'Anderes' }).judged?.length , 'ein anderes Projekt bekommt nichts'); ok(guidedState(r.recover({ ...b0, footprints: b0.footprints.map(f => ({ ...f, ref: 'X' + f.ref })) })).gone.length === 1, 'gleicher Name, aber andere Teile: „Stelle geändert"')
  const app = readFileSync('src/renderer/src/App.tsx', 'utf8'); ok(/stepTo\(board, to, mine\?\.map, true\)/.test(app) && /stepTo\(board, to, mine\?\.map\)/.test(app) && /judgeTrail\.current\.take\(path, b\)/.test(app) && /judgeTrail\.current\.keep\(/.test(app) && app.split('judgeTrail.current.recover(').length === 5, 'das Fenster geht für Rückgängig, Wiederholen, Öffnen und Sicherungen diesen Weg')
}
console.log('Entlastet nur am Stand der Entlastung')
{
  const A = '100k', B = '2k', gone = (b: Board) => guidedState(b).gone.length === 1 && boardRelease(b).todo.some(t => /Stelle geändert/.test(t)), free = (b: Board) => { const s = guidedState(b); return !s.faults.length && !s.gone.length && !boardRelease(b).todo.some(t => /KI beurteilt/.test(t)) }
  const done = (b: Board) => withdrawFindings(b, [{ place: 'U1.2', why: 'ist behoben, der Wert passt jetzt' }]).board, bad = find(mk(A)), fixed = done(setR1(bad, B))
  ok(free(fixed), 'repariert und zurückgenommen: erledigt'); ok(kept(setR1(fixed, A)), 'von Hand wieder falsch: Der Fund gilt wieder'); ok(gone(setR1(fixed, '3k')), 'ein dritter Wert: „Stelle geändert"')
  const s = new Session(), p = file('behoben.boardlab', bad); s.openProject({ path: p }); s.snapshot({ action: 'save', name: 'falsch' }); s.board = done(setR1(s.need(), B)); s.snapshot({ action: 'save', name: 'gut' }); s.snapshot({ action: 'restore', name: 'falsch' }); ok(kept(s.board), 'snapshot restore holt den Fehler und den Fund zurück'); s.snapshot({ action: 'restore', name: 'gut' }); ok(free(s.need()), 'zurück am reparierten Stand ist er erledigt'); s.openProject({ path: p }); ok(kept(s.board), 'Datei mit dem Fehler neu geöffnet')
  ok(kept(stepTo(fixed, bad)) && free(stepTo(stepTo(fixed, bad), fixed)), 'Rückgängig im Fenster, und wieder vor'); ok(kept(carryOver(fixed, { ...mk(A) })), 'Abgleich mit EasyEDA bringt den alten Wert')
  ok(kept(loadProject(saveProject(setR1(loadProject(saveProject(fixed)), A)))), 'übersteht Speichern und Laden'); const lost = { ...bad, footprints: bad.footprints.filter(f => f.ref !== 'U1') }, off = done(lost); ok(gone(lost) && free(off) && kept(stepTo(off, bad)), 'Teil entfernt und erledigt, dann zurückgeholt')
  const take = (b: Board) => acceptPoints(b, boardRelease(b).decide.filter(q => /KI beurteilt/.test(q.text)), 'so gewollt, am Muster geprüft').board, third = take(setR1(bad, '3k')); ok(!boardRelease(third).todo.some(t => /KI beurteilt/.test(t)) && boardRelease(setR1(third, '4k')).todo.some(t => /KI beurteilt/.test(t)) && boardRelease(setR1(third, A)).todo.some(t => /KI beurteilt/.test(t)), 'hingenommen gilt ebenso nur am Stand des Hinnehmens')
  // Schrittweise Prüfung: dasselbe je Punkt
  const at = (b: Board) => linesOf(b).find(q => /^Pin 2/.test(q.line.text) && q.line.refs[0] === 'U1')!, all = (b: Board, state: 'ok' | 'unklar') => { const l = at(b); return answer(b, l.step.id, linesOf(b).filter(q => q.step.id === l.step.id && !q.line.gap).map(q => ({ line: q.z, state, why: 'mit der üblichen Beschaltung verglichen', source: 'Fachwissen' })), { tries: new Map() }).board }
  const l = at(mk(A)), st = answer(mk(A), l.step.id, [{ line: l.z, state: 'Fehler', kind: 'Spannung', place: 'U1.2', should: 'höchstens 1 V', why: 'Der Freigabepegel ist zu hoch für diesen Typ', source: 'Fachwissen' }], { tries: new Map() }).board, stB = all(setR1(st, B), 'ok')
  ok(free(stB) && !free(setR1(stB, A)) && !free(stepTo(stB, st)), 'Urteil aus der Schrittfolge: am reparierten Stand „ok", am alten wieder Fehler'); ok(!free(all(setR1(st, B), 'unklar')), '„unklar" nach der Reparatur entlastet nicht'); const w = withdrawFindings(setR1(st, B), [{ place: 'U1.2', why: 'ist behoben, der Wert passt jetzt' }]).board; ok(free(w) && !free(setR1(w, A)), 'withdraw am Punkt der Schrittfolge ebenso')
  const q = file('tausch.boardlab', bad), v = new Session(); v.openProject({ path: q }); v.board = find(v.need(), 'U1.1'); const other = { ...setNetVoltageTool(schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ['U1', 'XY9000', 'Package_SO:SOIC-8', '1/VIN:VIN 2/EN:EN 3/GND:GND'], ['R1', '100k', R, '1:VIN 2:EN'], ['Q1', 'Z', R, '1:EN 2:GND'], ['Q2', 'Z', R, '1:EN 2:GND'], ['Q3', 'Z', R, '1:EN 2:GND']]), { net: 'VIN', volts: 24 }).board, name: 'Wolke' }; file('tausch.boardlab', other); v.openProject({ path: q }); ok(!v.need().judged?.length && formerLines(v.need()).length > 0, 'anderes Projekt unter demselben Dateinamen erbt nichts')
  const t = new JudgeTrail(); t.keep(q, bad); ok(!t.take(q, other).judged?.length, 'im Fenster ebenso')
}

console.log('Datei von außen neu geschrieben')
{
  // Fast jedes Teil in anderer Bauform, die Stelle selbst gleich: Der Name sagt, dass es dasselbe Projekt ist
  const more = (b: Board, lib: string): Board => ({ ...b, footprints: [...b.footprints, ...Array.from({ length: 12 }, (_, i) => ({ ...b.footprints.find(f => f.ref === 'R2')!, ref: `R${i + 50}`, lib, pads: [] }))] }), note = (b: Board) => boardRelease(b).todo.find(t => /früheren Fassung/.test(t))
  const p = file('aussen2.boardlab', more(mk(), R)), s = new Session(); s.openProject({ path: p }); s.board = find(s.need()); file('aussen2.boardlab', more(mk(), 'Resistor_SMD:R_0402_1005Metric')); const r1 = s.openProject({ path: p }) as { review_kept?: string }; ok(kept(s.board) && /1 Urteile und Funde/.test(r1.review_kept ?? ''), 'gleicher Name, 12 von 16 Teilen anders: Der Fund bleibt, und die Antwort sagt es')
  // Anderer Name und andere Teile: nicht übernehmen, aber sagen
  const other = { ...more(mk('47k'), 'Resistor_SMD:R_1206_3216Metric'), name: 'Wolke' }; file('aussen2.boardlab', other); const r2 = s.openProject({ path: p }) as { former_findings?: string }; ok(!s.need().judged?.length && /1 aus „Spur"/.test(note(s.need()) ?? '') && boardRelease(s.need()).verdict !== 'bestellfertig' && /1 Funde/.test(r2.former_findings ?? '') && /früheren Fassung/.test(reviewReport(s.need())), 'anderes Projekt: kein fremder Fund, aber ein offener Punkt')
  const talk = newTalk(), show = reviewBoard(s.need(), { former: 'zeigen' }, talk, () => []).out, take = reviewBoard(s.need(), { former: 'übernehmen' }, talk, () => []).board!; ok(/U1\.2/.test(JSON.stringify(show)) && kept(take, true) && !note(take), 'ansehen und übernehmen: „Stelle geändert"'); ok(/former/.test(JSON.stringify(releaseView(boardRelease(s.need())))) && !/former/.test(JSON.stringify(releaseView(boardRelease(take)))), 'release_check nennt den Weg')
  const drop = reviewBoard(s.need(), { former: 'verwerfen' }, talk, () => []).board!; s.board = drop; ok(!note(drop) && !drop.judged?.length && /übernommen oder verworfen/.test(reviewReport(drop)), 'verwerfen: weg, mit Satz im Bericht'); s.openProject({ path: p }); ok(!note(s.need()), 'dieselbe Datei noch einmal geöffnet, ohne zu speichern: keine Nachfrage')
  const u = new Session(); u.reset(JSON.parse(JSON.stringify({ ...s.mark(), snaps: [] })) as never); u.openProject({ path: p }); ok(!note(u.need()), 'auch nach einem Neustart nicht'); s.board = drop; s.saveProject({ path: p, overwrite: true }); const fresh = new Session(); fresh.openProject({ path: p }); ok(!note(fresh.need()) && !fresh.need().judged?.length, 'gespeichert und in neuer Sitzung geöffnet: auch nicht')
  file('aussen2.boardlab', more(mk(), R)); s.openProject({ path: p }); ok(kept(s.board), 'liegt das erste Projekt wieder dort, ist sein Fund wieder da')
  const t = new JudgeTrail(); t.keep(p, find(more(mk(), R))); const w = t.take(p, other); ok(!!note(w) && !note(settleFormer(w, false)) && (t.keep(p, settleFormer(w, false)), !note(t.take(p, other))), 'im Fenster ebenso'); ok(!note(acceptPoints(w, boardRelease(w).decide.filter(x => /früheren Fassung/.test(x.text)), 'gehört nicht hierher').board), 'Hinnehmen verwirft')
  ok(formerLines(loadProject(saveProject(w))).length === 1, 'der offene Punkt übersteht Speichern und Laden')
}

console.log('Nummer nachgetragen')
{
  const num = (b: Board, ref: string, props: Record<string, string>): Board => ({ ...b, footprints: b.footprints.map(f => f.ref === ref ? { ...f, props: { ...f.props, ...props } } : f) }), off = (b: Board) => { const s = guidedState(b); return !s.faults.length && !s.gone.length }, done = (b: Board) => withdrawFindings(b, [{ place: 'U1.2', why: 'ist behoben, der Wert passt jetzt' }]).board, fixed = done(setR1(find(mk()), '2k'))
  ok(off(num(fixed, 'R1', { LCSC: 'C4109' })) && off(num(num(fixed, 'R1', { LCSC: 'C4109', MPN: '0805W8F2001T5E' }), 'U1', { MPN: 'XY9000' })), 'LCSC- und Herstellernummer am reparierten Teil: bleibt erledigt'); ok(off(num(loadProject(saveProject(fixed)), 'R1', { LCSC: 'C4109' })), 'auch nach Speichern und Laden'); ok(!off(setR1(num(fixed, 'R1', { LCSC: 'C4109' }), '100k')), 'mit Nummer wieder falsch: Der Fund gilt')
  ok(!off(num(done(num(setR1(find(mk()), '2k'), 'R1', { LCSC: 'C4109' })), 'R1', { LCSC: 'C4110' })), 'eine andere statt der vorhandenen Nummer ist eine Änderung')
  learnCatalog([{ code: 'C990001', descr: '125mW ±1% 47kΩ 0805 Chip Resistor - Surface Mount ROHS', pkg: '0805', category: 'Chip Resistor - Surface Mount' }, { code: 'C990002', descr: '125mW ±1% 2kΩ 0805 Chip Resistor - Surface Mount ROHS', pkg: '0805', category: 'Chip Resistor - Surface Mount' }]); ok(!off(num(fixed, 'R1', { LCSC: 'C990001' })) && off(num(fixed, 'R1', { LCSC: 'C990002' })), 'laut Katalog ein anderer Wert: wieder offen; passender Wert: bleibt erledigt')
  const typ = withdrawFindings(addFindings(mk(), [{ place: 'U1', cause: 'Die Bestellnummer gehört zu einem anderen Typ', proof: 'Fachwissen', state: 'Fehler' }]).board, [{ place: 'U1', why: 'Die Nummer ist jetzt entfernt worden' }]).board; ok(off(typ) && !off(num(typ, 'U1', { LCSC: 'C12345' })), 'geht es dem Fund um die Nummer, zählt jede')
}

console.log('Zufällige Folgen')
{
  // Unabhängige Wahrheit: Der Wert von R1 und der von R3 sind je der Stand ihrer Stelle. Je Stelle ist gemeldet oder nicht, entlastet ist je Wert
  const VAL = ['100k', '2k', '3k'], SPOT = [['R1', 'U1.2'], ['R3', 'U2.2']] as const, look = (b: Board, i: number) => b.footprints.find(f => f.ref === SPOT[i][0])!.value, slips = new Map<string, string>(); let seed = 20270101, steps = 0, opens = 0, clears = 0, former = 0
  const two: Board = { ...setNetVoltageTool(schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ['U1', 'XY9000', 'Package_SO:SOIC-8', '1/VIN:VIN 2/EN:EN 3/GND:GND'], ['R1', '100k', R, '1:VIN 2:EN'], ['R2', '10k', R, '1:EN 2:GND'], ['U2', 'XY9001', 'Package_SO:SOIC-8', '1/VIN:VIN 2/EN:EN2 3/GND:GND'], ['R3', '100k', R, '1:VIN 2:EN2'], ['R4', '10k', R, '1:EN2 2:GND'], ...Array.from({ length: 8 }, (_, i): [string, string, string, string] => [`C${i + 1}`, '100nF', 'Capacitor_SMD:C_0805_2012Metric', '1:VIN 2:GND'])]), { net: 'VIN', volts: 24 }).board, name: 'Spur' }
  const put = (b: Board, i: number, v: string): Board => ({ ...b, footprints: b.footprints.map(f => f.ref === SPOT[i][0] ? { ...f, value: v } : f) }), libs = (b: Board, l: string): Board => ({ ...b, footprints: b.footprints.map(f => /^C/.test(f.ref) ? { ...f, lib: l } : f) })
  const rnd = (n: number) => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed ^ seed >>> 12) >>> 0) % n }, about = (t: string, i: number) => /KI beurteilt/.test(t) && t.includes(SPOT[i][1])
  for (let run = 0; run < RUNS; run++) {
    const s = new Session(), p = path(`zufall${run}.boardlab`); s.board = two; s.saveProject({ path: p, overwrite: true }); s.openProject({ path: p })
    let past: Board[] = [], future: Board[] = [], log: string[] = []; const found = [false, false], cleared = [new Set<string>(), new Set<string>()], snaps = new Set<string>(), set = (b: Board) => { past.push(s.need()); future = []; s.board = b }
    for (let n = 0; n < 16; n++) {
      const b = s.need(), i = rnd(2), val = look(b, i), act = ['Fund', 'Fund', 'Ändern', 'Ändern', 'withdraw', 'ok', 'Hinnehmen', 'Merken', 'Zurückholen', 'Rückgängig', 'Wiederholen', 'Speichern', 'Öffnen', 'Außen', 'Außen anders', 'Übernehmen', 'Verwerfen'][rnd(17)]
      if (act === 'Fund') { set(find(b, SPOT[i][1], new Date().toISOString())); found[i] = true; cleared[i].delete(val) }
      else if (act === 'Ändern') set(put(b, i, VAL[rnd(3)]))
      else if (act === 'withdraw') { const r = withdrawFindings(b, [{ place: SPOT[i][1], why: 'an diesem Stand in Ordnung' }]); if (!r.withdrawn.length) continue; set(r.board); cleared[i].add(val) }
      else if (act === 'ok') { const c = progress(b).again.find(x => x.had?.place?.startsWith(SPOT[i][1])); if (!c) continue; const r = answer(b, 'G', [{ line: c.z, state: 'ok', why: 'Der Typ verträgt diesen Pegel', source: 'Datenblatt S. 3' }], { tries: new Map() }); if (!r.accepted.length) continue; set(r.board); cleared[i].add(val) }
      else if (act === 'Hinnehmen') { const o = boardRelease(b).decide.filter(q => about(q.text, i)); if (!o.length) continue; set(acceptPoints(b, o, `so gewollt an ${SPOT[i][0]} bei ${val}`).board) }
      else if (act === 'Merken') { const k = 'z' + rnd(3); s.snapshot({ action: 'save', name: k }); snaps.add(k) }
      else if (act === 'Zurückholen') { const k = 'z' + rnd(3); if (!snaps.has(k)) continue; past.push(b); future = []; s.snapshot({ action: 'restore', name: k }) }
      else if (act === 'Rückgängig') { const to = past.pop(); if (!to) continue; future.push(b); s.board = stepTo(b, to) }
      else if (act === 'Wiederholen') { const to = future.pop(); if (!to) continue; past.push(b); s.board = stepTo(b, to) }
      else if (act === 'Speichern') s.saveProject({ path: p, overwrite: true })
      else if (act === 'Öffnen') { s.openProject({ path: p }); past = []; future = [] }
      // Ein anderes Programm schreibt die Datei neu: andere Werte, andere Bauformen, keine Urteile; beim zweiten heißt sie auch anders
      else if (act.startsWith('Außen')) { writeFileSync(p, saveProject({ ...libs(put(put(two, 0, VAL[rnd(3)]), 1, VAL[rnd(3)]), `Andere:C_${rnd(1000)}`), name: act === 'Außen' ? b.name : `Neu ${n}` })); s.openProject({ path: p }); past = []; future = [] }
      else { const l = formerLines(b); if (!l.length) continue; set(settleFormer(b, act === 'Übernehmen')); if (act === 'Verwerfen') SPOT.forEach(([, at], k) => { if (l.some(x => x.includes(at))) { found[k] = false; cleared[k].clear() } }) }
      steps++; const now = s.need(), rel = boardRelease(now), old = formerLines(now); log = [...log, `${act} ${SPOT[i][0]}:${look(now, 0)}/${look(now, 1)}`]
      SPOT.forEach(([ref, at], k) => {
        if (!found[k]) return
        const v = look(now, k), shown = rel.todo.some(t => about(t, k)), held = old.some(x => x.includes(at)) && rel.todo.some(t => /früheren Fassung/.test(t)); if (held) former++
        if (!cleared[k].has(v)) { if (now.settled?.some(x => x.reason === `so gewollt an ${ref} bei ${v}`)) return; opens++; if (!shown && !held || rel.verdict === 'bestellfertig') slips.set('still weg', log.join(' | ')) }
        else { clears++; if (shown) slips.set('hängt', log.join(' | ')) }
      })
    }
  }
  for (const [k, v] of slips) console.log('     ', k, v); ok(!slips.size && opens > RUNS * 3 && clears > RUNS / 2 && former > RUNS / 2, `${steps} Schritte in ${RUNS} Folgen mit zwei Funden: ${opens}-mal musste einer offen sein, ${clears}-mal war er erledigt, ${former}-mal stand er bei der früheren Fassung`)
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
