// Ein Urteil für Fenster und Werkzeuge, Kritik in Klartext, Spannungen und Stufen im Fenster:  npx tsx tests/urteil.ts
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerHooks } from 'node:module'
import type { Board } from '../src/core/model'
import { deviations } from '../src/core/design/built'
import { blockTitle } from '../src/core/design/blockTitles'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { alikeFindings } from '../src/core/checkList'
import type { Finding } from '../src/core/checks'
import { loadProject, saveProject } from '../src/core/edit/project'
import { critiqueAdvice, userCoords } from '../src/core/quality/critiqueText'
import { failedTitle } from '../src/core/quality/gateText'
import { originFrame } from '../src/renderer/src/layout/origin'
import { acceptWish, boardRelease, confirmAssumptions, wishOpen } from '../src/core/quality/verdict'
import { buildNetlist } from '../src/core/schematic/schematic'
import { symbolBox } from '../src/core/schematic/schematic'
import { STAGES } from '../src/mcp/stages'
import { Session } from '../src/mcp/session'

registerHooks({ load: (url, ctx, next) => url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx) })
;(globalThis as { window?: unknown }).window ??= {}
process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
const { voltRows } = await import('../src/renderer/src/voltPanel'), { verdictView } = await import('../src/renderer/src/verdictJob'), { STAGE_NAMES, stageNow, stepText } = await import('../src/renderer/src/claudeViewRules')
let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }

const s = new Session(), text = 'ESP32-S3 mit 2 Status-LEDs, USB-C'
s.buildDesign({ text, approval: 'decide' }); s.routeAll({})
const board = s.board!

console.log('Dasselbe Urteil im Fenster und bei den Werkzeugen')
const same = (b: Board) => { const w = verdictView({ board: b, order: { qty: 5 } }), t = new Session(); t.board = b; const m = t.releaseCheck({ qty: 5 }) as { verdict: string }; return { w, m, eq: w.verdict === m.verdict } }
{
  const a = same(board); ok((board.design?.unseen?.length ?? 0) > 0 && a.eq && a.w.verdict !== 'bestellfertig', `selbst Angenommenes ist unbestätigt: ${a.w.verdict}`)
  const back = loadProject(saveProject(board)), b = same(back)
  ok(b.eq && b.w.verdict === a.w.verdict && back.design?.unseen?.length === board.design?.unseen?.length, 'nach Speichern und Öffnen dasselbe Urteil')
  const c = confirmAssumptions(back), d = same(c)
  ok(!c.design?.unseen && c.design?.assumptions.length === board.design?.assumptions.length && d.eq, `bestätigt: Annahmen bleiben stehen, Urteil ${d.w.verdict}`)
  ok(!d.w.todo.concat(d.w.text).some(x => /Annahme/.test(x)) && a.w.todo.concat(a.w.text).some(x => /Annahme/.test(x)), 'nur Unbestätigtes steht als offener Punkt da')
  ok(boardRelease({ ...c, design: { ...c.design!, open: ['SD-Karte: von Hand'] } }).task.state === 'offen', 'nicht Umgesetztes bleibt nach dem Öffnen offen')
  ok(boardRelease({ ...c, design: undefined }).task.state === 'unbekannt', 'ohne Auftrag: unbekannt, nicht „umgesetzt“')
}

console.log('Abweichung vom Wunsch freigeben')
{
  const want = [{ key: 'led', n: 4 }] as NonNullable<Board['design']>['want'], off: Board = { ...confirmAssumptions(board), design: { ...confirmAssumptions(board).design!, want } }
  ok(deviations(off, want!).length > 0 && wishOpen(off).length === 1 && verdictView({ board: off, order: { qty: 5 } }).verdict === 'nicht fertig', `sperrt: ${wishOpen(off)[0]}`)
  let err = ''; try { acceptWish(off, ' ') } catch (e) { err = (e as Error).message }
  ok(/Begründung/.test(err), 'ohne Begründung keine Freigabe')
  const r = acceptWish(off, 'zwei reichen')
  ok(!wishOpen(r.board).length && r.board.design!.assumptions.some(x => /zwei reichen/.test(x)), 'mit Begründung frei, sie steht bei den Annahmen')
  err = ''; try { acceptWish(r.board, 'noch einmal') } catch (e) { err = (e as Error).message }; ok(!!err, 'nichts mehr freizugeben: Meldung')
}

console.log('Fehlende Spannung, Strom oder Hauptfunktion nur einzeln')
{
  const c = confirmAssumptions(board), off: Board = { ...c, design: { ...c.design!, want: [{ key: 'led', n: 4 }, { key: 'rail', rail: 5 }, { key: 'railAmps', v: 2, rail: 5 }, { key: 'missing', id: 'Servoausgang' }] as NonNullable<Board['design']>['want'] } }
  const s = new Session(); s.board = off
  const no = (keys: string[], reason = 'der Nutzer will es so') => { try { s.acceptWarning({ action: 'accept', keys, reason }); return '' } catch (e) { return (e as Error).message } }
  const r = s.acceptWarning({ action: 'accept', keys: ['wish'], reason: 'kleinere Anzeige reicht' }) as { accepted: string[]; still_open?: string[]; next?: string }
  ok(r.accepted.length === 1 && /LED/.test(r.accepted[0]) && r.still_open?.length === 3 && /accept_warning action "accept", keys \[/.test(r.next ?? ''), `„wish" nimmt nur Kleinigkeiten: offen ${r.still_open?.join(' | ')}`)
  ok(boardRelease(s.board!).verdict === 'nicht fertig' && /accept_warning/.test(no(['wish'])), 'Urteil bleibt „nicht fertig", die Meldung nennt den Weg')
  const keys = r.still_open!
  ok(/einzeln/.test(no(keys)) && boardRelease(s.board!).decide.filter(p => p.single).length === 3, 'mehrere auf einmal: abgelehnt, nichts freigegeben')
  ok(keys.every(k => no([k], `${k}: außen gelöst`) === '') && !boardRelease(s.board!).decide.some(p => p.single), 'einzeln mit Begründung geht')
  ok(boardRelease(s.board!).taken.length >= 4, 'jede Freigabe steht für sich')
}

console.log('Kritik ohne Werkzeugnamen')
{
  const v = verdictView({ board: { ...board, tracks: [], vias: [] }, order: { qty: 5 } }), all = [...v.items, ...verdictView({ board, order: { qty: 5 } }).items]
  ok(all.length > 0 && all.every(i => critiqueAdvice(i).every(t => !/\b[a-z]+_[a-z]+\b/.test(t.replace(/[A-Z0-9]+(?:_[A-Z0-9]+)+/g, '')))), `${all.length} Punkte in Klartext`)
  const m = critiqueAdvice({ fix: [{ tool: 'place_parts', args: { items: [{ refs: ['C3'], x: 12.5, y: 8, rotation: 90 }] } }, { tool: 'reroute_nets', args: { nets: ['GND'] } }], note: 'Texte ansehen. Sonst weird_tool benutzen.' })
  ok(m.length === 2 && m[0] === 'C3 versetzen, freier Platz bei x 12,5, y 8 mm, gedreht um 90°, danach GND neu verlegen' && m[1] === 'Texte ansehen.', 'Schritte als Satz, Satz mit unbekanntem Werkzeug fällt weg')
}

console.log('Überschriften und Stellen im Fenster')
{
  const src = ['design/score.ts', 'quality/sound.ts', 'quality/release.ts'].map(f => readFileSync(new URL('../src/core/' + f, import.meta.url), 'utf8')).join('\n')
  const titles = [...new Set([...src.matchAll(/(?:gates|blockers)\.push\(\{[^\n]*?title: '([^']+)'/g)].map(m => m[1])), 'Alle Hauptfunktionen gebaut'], none = titles.filter(t => /^Nicht erfüllt/.test(failedTitle(t)))
  ok(titles.length > 12 && !none.length, `jede verletzte Bedingung sagt, was nicht stimmt${none.length ? ': ' + none.join(', ') : ''}`)
  const b = { bbox: { minX: 100, minY: 50, maxX: 160, maxY: 90 } } as Board, t = 'C3 versetzen, freier Platz bei x 112,5, y 58 mm', to = (o: 'bl' | 'tl' | 'abs') => userCoords(t, originFrame(b, o).toUser)
  ok(/x 12,5, y 32 mm/.test(to('bl')) && /x 12,5, y 8 mm/.test(to('tl')) && to('abs') === t, 'Kritik zählt vom Nullpunkt des Layouts')
  ok(userCoords('(x -3,25, y 50)', originFrame(b, 'bl').toUser) === '(x -103,25, y 40)' && userCoords('Größe max 5, y', p => p) === 'Größe max 5, y', 'negative Werte ja, anderer Text nein')
  const s = new Session(); s.board = { ...board, design: undefined }
  ok(s.liveStage() === 0 && (s.board = board, !board.design || s.liveStage() > 0), 'Stufenleiste nur für einen Entwurf aus einem Wunsch')
}

console.log('Befunde, Bausteine, Spannungen, Stufen')
{
  const f = (ref: string, x: Partial<Finding> = {}) => ({ severity: 'warning', category: 'Strom', title: `${ref} zu nah`, detail: '', refs: [ref], ...x }) as Finding
  const g = alikeFindings([f('D2'), f('D3'), f('D4', { severity: 'error' }), f('D5', { title: 'D5 anders' })])
  ok(g.get(0)?.join() === '1' && g.get(1) === null && !g.has(2) && !g.has(3), 'gleiche Befunde einmal, Fehler immer einzeln')
  ok(['pwr_in', 'revpol_z', 'revpol'].every(i => /^Ver/.test(blockTitle(i))), 'Eingang und Verpolschutz haben Namen')
  ok(blockTitle('j_m1') === 'Anschluss M1' && blockTitle('env') === 'Klimasensor' && blockTitle('xyz') === 'xyz', 'Bausteinnamen statt Kennungen')
  const dir = new URL('../src/core/design/', import.meta.url), ids = readdirSync(dir).filter(f => f.endsWith('.ts') && f !== 'questions.ts').flatMap(f => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/\bid: '([a-z]\w*)', title: /g)].map(m => m[1])), bare = [...new Set(ids)].filter(i => blockTitle(i) === i)
  ok(ids.length > 30 && !bare.length, `jeder Baustein des Entwurfs hat einen Namen${bare.length ? ': ' + bare.join(', ') : ''}`)
  { // aus einer älteren Datei; eintragen lässt sich 0 V nicht
    const n = voltRows(board).free[0], z = { ...board, netVolts: { [n]: { min: 0, nom: 0, max: 0, source: 'nutzer' as const } } }
    ok(voltRows(z).known.some(k => k.net === n && k.nom === 0 && k.own) && !voltRows(z).free.includes(n), 'vorhandener Eintrag mit 0 V bleibt sichtbar und lässt sich ändern') }
  const r = voltRows(board), net = r.free[0], set = setNetVoltageTool(board, { net, volts: 12, max: 14 }).board, r2 = voltRows(set)
  ok(r.known.some(k => k.nom === 5) && r.known.some(k => k.nom === 3.3) && !r.known.some(k => k.name === 'GND'), 'hergeleitete Spannungen, ohne Masse')
  ok(r2.known[0].net === net && r2.known[0].own && r2.known[0].hi === 14 && !r2.free.includes(net), 'eigener Eintrag steht oben')
  ok(STAGE_NAMES.length === STAGES.length, 'so viele Stufen in der Leiste wie in design_status')
  ok(stepText('Variante 1 verlegen (89.9983123952244 × 68.5 mm)') === 'Variante 1 verlegen (90 × 68,5 mm)', 'Maße im Fortschritt gerundet')
  const at = (tool: string, step = '', stage = 1, running = true) => stageNow({ tool, step, stage, running })
  ok(at('auto_place', '', 0) === 0 && at('plan_design', '', 0) === 1, 'ohne Entwurf keine Stufe')
  ok(at('build_design', 'Anordnung: Variante 1 von 2') === 6 && at('build_design', 'Durchgang 1 von 3, Netz 4') === 7 && at('build_design') === 4 && at('', '', 8, false) === 8 && at('route_all', '', 9) === 9, 'Stufe folgt dem laufenden Schritt')
}

console.log('Schaltplan: Bausteine in Reihen')
{
  const y = board.schematic!, g = new Map<string, [number, number, number, number]>()
  for (const p of y.symbols) if (p.place?.group) { const b = symbolBox(y, p), o = g.get(p.place.group); g.set(p.place.group, o ? [Math.min(o[0], b[0]), Math.min(o[1], b[1]), Math.max(o[2], b[2]), Math.max(o[3], b[3])] : b) }
  const l = [...g.values()], w = Math.max(...l.map(b => b[2])) - Math.min(...l.map(b => b[0])), h = Math.max(...l.map(b => b[3])) - Math.min(...l.map(b => b[1]))
  ok(l.length > 3 && l.every((a, i) => l.every((b, k) => k <= i || a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1])), `${l.length} Bausteine ohne Überschneidung`)
  ok(w > h * 0.6, `kein schmaler Turm: ${Math.round(w)} × ${Math.round(h)} mm`)
  ok(!buildNetlist(y).issues.some(i => i.level === 'error'), 'keine Fehler im Schaltplan')
}
console.log(failed ? `${failed} FEHLER` : 'Alles in Ordnung'); process.exit(failed ? 1 : 0)
