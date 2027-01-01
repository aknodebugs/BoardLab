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
  const q = file('tausch.boardlab', bad), v = new Session(); v.openProject({ path: q }); v.board = find(v.need(), 'U1.1'); const other = { ...setNetVoltageTool(schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ['U1', 'XY9000', 'Package_SO:SOIC-8', '1/VIN:VIN 2/EN:EN 3/GND:GND'], ['R1', '100k', R, '1:VIN 2:EN'], ['Q1', 'Z', R, '1:EN 2:GND'], ['Q2', 'Z', R, '1:EN 2:GND'], ['Q3', 'Z', R, '1:EN 2:GND']]), { net: 'VIN', volts: 24 }).board, name: 'Wolke' }; file('tausch.boardlab', other); v.openProject({ path: q }); ok(!v.need().judged?.length, 'anderes Projekt unter demselben Dateinamen erbt nichts')
  const t = new JudgeTrail(); t.keep(q, bad); ok(!t.take(q, other).judged?.length, 'im Fenster ebenso')
}

console.log('Zufällige Folgen')
{
  // Unabhängige Wahrheit: Der Wert von R1 ist der Stand der Stelle. Gemeldet ist je Wert, entlastet ist je Wert
  const VAL = ['100k', '2k', '3k'], LOOK = (b: Board) => b.footprints.find(f => f.ref === 'R1')!.value, slips = new Map<string, string>(); let seed = 20270101, steps = 0, opens = 0, clears = 0
  const rnd = (n: number) => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed ^ seed >>> 12) >>> 0) % n }, points = (b: Board) => boardRelease(b).decide.filter(p => /KI beurteilt/.test(p.text))
  for (let run = 0; run < 50; run++) {
    const s = new Session(), p = path(`zufall${run}.boardlab`); s.board = mk(); s.saveProject({ path: p, overwrite: true }); s.openProject({ path: p })
    let past: Board[] = [], future: Board[] = [], found = false, log: string[] = []; const cleared = new Set<string>(), snaps = new Set<string>(), set = (b: Board) => { past.push(s.need()); future = []; s.board = b }
    for (let i = 0; i < 14; i++) {
      const b = s.need(), val = LOOK(b), act = ['Fund', 'Ändern', 'Ändern', 'withdraw', 'ok', 'Hinnehmen', 'Merken', 'Zurückholen', 'Rückgängig', 'Wiederholen', 'Speichern', 'Öffnen'][rnd(12)]
      if (act === 'Fund') { set(find(b, 'U1.2', new Date().toISOString())); found = true; cleared.delete(val) }
      else if (act === 'Ändern') set(setR1(b, VAL[rnd(3)]))
      else if (act === 'withdraw') { const r = withdrawFindings(b, [{ place: 'U1.2', why: 'an diesem Stand in Ordnung' }]); if (!r.withdrawn.length) continue; set(r.board); cleared.add(val) }
      else if (act === 'ok') { const c = progress(b).again[0]; if (!c) continue; const r = answer(b, 'G', [{ line: c.z, state: 'ok', why: 'Der Typ verträgt diesen Pegel', source: 'Datenblatt S. 3' }], { tries: new Map() }).board; if (r === b) continue; set(r); cleared.add(val) }
      else if (act === 'Hinnehmen') { const o = points(b); if (!o.length) continue; set(acceptPoints(b, o, `so gewollt bei ${val}`).board) }
      else if (act === 'Merken') { const n = 'z' + rnd(3); s.snapshot({ action: 'save', name: n }); snaps.add(n) }
      else if (act === 'Zurückholen') { const n = 'z' + rnd(3); if (!snaps.has(n)) continue; past.push(b); future = []; s.snapshot({ action: 'restore', name: n }) }
      else if (act === 'Rückgängig') { const to = past.pop(); if (!to) continue; future.push(b); s.board = stepTo(b, to) }
      else if (act === 'Wiederholen') { const to = future.pop(); if (!to) continue; past.push(b); s.board = stepTo(b, to) }
      else if (act === 'Speichern') s.saveProject({ path: p, overwrite: true })
      else { s.openProject({ path: p }); past = []; future = [] }
      log = [...log, `${act}:${LOOK(s.need())}`]; steps++
      const now = s.need(), v = LOOK(now), rel = boardRelease(now), shown = rel.todo.some(t => /KI beurteilt/.test(t)), must = found && !cleared.has(v)
      // Hingenommenes steht in der Platine und wandert mit ihr; es gilt nur für den Wert, bei dem es hingenommen wurde
      const covered = now.settled?.some(x => x.reason === `so gewollt bei ${v}`)
      if (must && !covered) { opens++; if (!shown || rel.verdict === 'bestellfertig') slips.set('still weg', log.join(' ')) }
      if (found && cleared.has(v)) { clears++; if (shown) slips.set('hängt', log.join(' ')) }
    }
  }
  for (const [k, v] of slips) console.log('     ', k, v); ok(!slips.size && opens > 100 && clears > 30, `${steps} Schritte in 50 Folgen: ${opens}-mal musste der Fund offen sein, ${clears}-mal erledigt`)
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
