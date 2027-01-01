// „bestellfertig" gibt es nur nach einer abgeschlossenen Prüfung durch eine KI, überall gleich; nach einer Änderung ist nur das Geänderte nachzuprüfen.
//   npx tsx tests/kiPflicht.ts        BOARDLAB_ZUFALL=200 für mehr zufällige Änderungen
import './fixtures/heim'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readDemo } from '../src/core/demos'
import { loadProject, saveProject } from '../src/core/edit/project'
import { orderCheck, type OrderResult } from '../src/core/export/order'
import { signoffText } from '../src/core/export/signoff'
import { learnCatalog } from '../src/core/parts/catalog'
import { isPin, type Board } from '../src/core/model'
import { layoutQuality } from '../src/core/quality/quality'
import { releaseState } from '../src/core/quality/release'
import { acceptPoints, boardRelease } from '../src/core/quality/verdict'
import { addFindings, answer, linesOf, progress, type LineAnswer } from '../src/core/review/boardSteps'
import { aiLine, aiMarkdown, AI_REVIEW, reviewCheck, reviewOrder } from '../src/core/review/reviewDone'
import { stepTo } from '../src/core/review/reviewTrail'
import { renumber } from '../src/core/schematic/annotate'
import { textRenamer } from '../src/core/schematic/refs'
import { newTalk, reviewBoard, type ReviewArgs } from '../src/mcp/reviewBoard'
import { Session } from '../src/mcp/session'
import { buildWish, WISHES } from '../tools/bench-design'
import { geprueft } from './fixtures/geprueft'
import { zufall } from './fixtures/zufall'

const RUNS = Number(process.env.BOARDLAB_ZUFALL) || 60
let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const aiPoint = (b: Board) => boardRelease(b).todo.find(t => t.startsWith(AI_REVIEW)), demo = (n: string) => readDemo(readFileSync(`src/renderer/public/demos/${n}.boardlab.gz`))
type Out = { step?: string; lines?: { line: string }[]; next: string; not_complete?: string; report?: string; next_call?: { arguments: { step?: string } } }

// Eine Platine, an der sonst nichts fehlt: Bestellung ohne Befund, gutes Layout, Auftrag erfüllt
const s0 = buildWish(WISHES['usb-led']), roh: Board = { ...s0.board!, rules: { ...s0.board!.rules!, classes: s0.board!.rules!.classes.map(k => k.current ? { ...k, current: Math.min(k.current, 0.25) } : k) } }
const q = layoutQuality(roh), layout = { ...q, score: 90, parts: q.parts.map(p => ({ ...p, score: p.score === null ? null : 90 })) }, o = orderCheck(roh), order: OrderResult = { ...o, level: 'ok', items: [], areas: o.areas.map(a => ({ ...a, state: 'pass' as const })) }
const urteil = (b: Board) => releaseState(b, { order, layout, task: { complete: true, open: [], text: 'alles' } })

console.log('Ohne KI nie bestellfertig')
{
  const r = urteil(roh), fertig = geprueft(roh); ok(r.verdict === 'fast fertig' && r.todo.length === 1 && /^KI-Prüfung fehlt: Noch nicht von einer KI geprüft/.test(r.todo[0]) && /fehlt/.test(r.text), `nichts anderes offen, trotzdem: ${r.text}`)
  const f = urteil(fertig); ok(f.verdict === 'bestellfertig' && f.ai.by[0] === 'Testmodell' && /Testmodell/.test(f.ai.text), `nach der Prüfung: ${f.text} ${f.ai.text}`)
  const acc = (() => { try { return acceptPoints(roh, r.points, 'ich will das so bestellen').board } catch { return roh } })(), forced: Board = { ...roh, settled: [{ key: AI_REVIEW, reason: 'weg damit' }, { key: r.todo[0], reason: 'weg damit', text: r.todo[0], way: 'risk' }] }
  ok(urteil(acc).verdict === 'fast fertig' && urteil(forced).verdict === 'fast fertig' && !r.decide.some(p => p.key === AI_REVIEW), 'hinnehmen, freigeben oder ein Eintrag in der Datei ändern daran nichts')
  ok(urteil(loadProject(saveProject(fertig))).verdict === 'bestellfertig' && urteil(loadProject(saveProject(roh))).verdict === 'fast fertig', 'gilt auch nach Speichern und Laden; ein Projekt ohne Prüfung lädt sauber')
  const s = new Session(); s.board = roh; const gate = [s.runChecks({}), s.releaseCheck({}), s.scoreDesign({})] as { verdict?: string; grade?: string; next?: string; next_call?: { tool: string }; ai_review?: { state: string; note: string } }[]
  ok(gate.every(x => (x.verdict ?? x.grade) !== 'bestellfertig') && gate[1].ai_review?.state === 'fehlt' && /starkes, aktuelles Modell/.test(gate[1].ai_review.note) && /kann nicht feststellen/.test(gate[1].ai_review.note), 'run_checks, release_check und score_design sagen dasselbe, mit Empfehlung und ehrlicher Grenze')
}

console.log('Der Weg über MCP')
{
  const s = new Session(); s.board = roh; const rel = s.releaseCheck({}) as { layout: { ok: boolean }; blockers: string[]; next: string; next_call?: { tool: string; arguments: object } }
  if (rel.layout.ok && !rel.blockers.length) ok(rel.next_call?.tool === 'review_board' && /review_board/.test(rel.next), 'release_check nennt review_board als nächsten Aufruf'); else ok(false, `Beispiel taugt nicht: ${rel.blockers.join()}`)
  // Eine KI, die nur next_call folgt, kommt ans Ziel
  let b = roh, r = { next_call: rel.next_call } as Out, n = 0; const talk = newTalk(), call = (a: ReviewArgs) => { const x = reviewBoard(b, { model: 'Probe-KI', ...a }, talk, () => []); if (x.board) b = x.board; n++; return x.out as Out }
  r = call(rel.next_call?.arguments ?? {}); while (r.step && n < 200) r = call({ step: r.step, lines: r.lines!.map((l): LineAnswer => ({ line: l.line, state: 'ok', why: 'mit der üblichen Beschaltung verglichen, passt' })) })
  ok(reviewCheck(b).state === 'fertig' && !r.not_complete && urteil(b).verdict === 'bestellfertig', `nur den Aufrufen gefolgt: nach ${n} Runden fertig`)
  // „unklar" ohne Grund und Schweigen zählen nicht, werden noch einmal vorgelegt, und die Lücke bleibt genannt
  let c = roh; const t2 = newTalk(), lazy = (a: ReviewArgs) => { const x = reviewBoard(c, { model: 'Faul', ...a }, t2, () => []); if (x.board) c = x.board; return x.out as Out }
  let y = lazy({}), again = 0; for (let i = 0; i < 300 && y.step; i++) { if (/zählen noch nicht/.test(y.next)) again++; y = lazy({ step: y.step, lines: y.lines!.map((l, k): LineAnswer => k ? { line: l.line, state: 'ok', why: 'mit der üblichen Beschaltung verglichen, passt' } : { line: l.line, state: 'unklar', why: 'nicht geprüft' }) }) }
  const z = reviewCheck(c); ok(again > 0 && z.state === 'teilweise' && !!y.not_complete && urteil(c).verdict === 'fast fertig', `„unklar" ohne Grund: ${again} Schritte noch einmal vorgelegt, danach ${z.text}`)
  ok(!!z.redo, 'und der Schritt zum Nachholen ist genannt'); for (let i = 0; i < 300 && reviewCheck(c).redo; i++) { const step = reviewCheck(c).redo!, x = lazy({ step }); lazy({ step, lines: x.lines!.map((l): LineAnswer => ({ line: l.line, state: 'ok', why: 'mit der üblichen Beschaltung verglichen, passt' })) }) }
  ok(reviewCheck(c).state === 'fertig', 'nachgeholt: abgeschlossen')
  const ehrlich = (() => { let e = geprueft(roh); const l = linesOf(e).find(x => !x.line.gap)!; e = answer(e, l.step.id, [{ line: l.z, state: 'unklar', why: 'Der Strom des angeschlossenen Motors ist nirgends angegeben' }], { tries: new Map() }).board; return e })(); ok(reviewCheck(ehrlich).state === 'fertig', 'ein einzelnes „unklar" mit Grund ist eine Antwort')
  const fund = addFindings(geprueft(roh), [{ place: roh.footprints.find(f => /^R\d/.test(f.ref))!.ref, cause: 'Der Wert passt nicht zur Aufgabe an dieser Stelle', proof: 'Fachwissen', state: 'Risiko' }]).board; ok(reviewCheck(fund).state === 'teilweise' && reviewCheck(fund).checks === 1 && /Gegenprobe/.test(reviewCheck(fund).text), 'ein Fund ohne Gegenprobe hält auf')
}

console.log('Berichte und Export')
{
  const sign = (b: Board) => signoffText('P', 'A', new Date(0), { ai: aiLine(b), verdict: urteil(b).verdict, states: [], blockers: [], todo: urteil(b).todo, notChecked: [] }), fertig = geprueft(roh)
  ok(/Noch nicht von einer KI geprüft\. Diese Platine ist nicht bestellfertig/.test(sign(roh)) && /beurteilt von Testmodell \(Name so gemeldet, nicht nachgeprüft\)/.test(sign(fertig)), 'Freigabe nennt es'); ok(/^## KI-Prüfung\n\n\*\*KI-Prüfung fehlt/.test(aiMarkdown(roh)) && !/\*\*/.test(aiMarkdown(fertig)), 'Bericht ebenso')
  process.env.BOARDLAB_MCP_DIRS = mkdtempSync(join(tmpdir(), 'boardlab-ki-')); const s = new Session(); s.board = roh; const e = await s.exportFab({ folder: join(process.env.BOARDLAB_MCP_DIRS, 'aus') }) as { ok: boolean; files: number; not_reviewed?: string; folder: string }, md = readdirSync(e.folder).find(f => f.endsWith('.md'))!
  ok(!e.ok && e.files > 0 && /Noch nicht von einer KI geprüft/.test(e.not_reviewed ?? '') && readFileSync(join(e.folder, md), 'utf8').startsWith('## KI-Prüfung'), 'export_fab schreibt die Dateien und sagt deutlich, dass keine KI geprüft hat'); ok(/review_board/.test(reviewOrder('X\ny')) && !/X\ny/.test(reviewOrder('X\ny')), 'Prüfauftrag zum Kopieren')
}

console.log('Nur Geändertes nachprüfen')
{
  // Wahrheit unabhängig von den Fingerabdrücken: Elektrisch geändert ist, wessen Wert, Anschluss oder Bestückung die Probe ändert. Betroffen sein darf nur, was an den Netzen dieses Teils oder einen Zweipoler weiter liegt
  const rnd = zufall(20270102), pick = <T,>(l: readonly T[]) => l[Math.floor(rnd() * l.length)], boards = [geprueft(roh)]; for (const n of ['sensorknoten', 'akku-notstrom', 'pi-feldbus', 'sfp-pruefadapter', 'steuerung']) boards.push(geprueft(await demo(n)))
  ok(boards.every(b => reviewCheck(b).state === 'fertig'), `${boards.length} Platinen geprüft, ${boards.map(b => reviewCheck(b).total).join(', ')} Zeilen`)
  const edit = (b: Board, ref: string, f: (x: Board['footprints'][number]) => Board['footprints'][number]): Board => ({ ...b, footprints: b.footprints.map(x => x.ref === ref ? f(x) : x) })
  const live = (b: Board) => b.footprints.filter(f => f.ref && !/^(TP|H|MH|FID|MK)\d/.test(f.ref) && !f.role && f.pads.filter(p => p.net && isPin(p)).length > 1)
  let hart = 0, weich = 0, zurueck = 0, viel = 0; const slips: string[] = []
  for (let i = 0; i < RUNS; i++) {
    const b = pick(boards), f = pick(live(b)), kind = pick(['Wert', 'Netz', 'weg', 'Bestückung', 'neu']), nets = b.nets.map((_, n) => n).filter(n => n > 0 && b.footprints.some(x => x.pads.some(p => p.net === n)))
    let x = b; const pads = f.pads.filter(p => p.net && isPin(p)), old = pads[0].net, to = nets.find(n => !f.pads.some(p => p.net === n)) ?? old
    if (kind === 'Wert') x = edit(b, f.ref, y => ({ ...y, value: `${y.value}X` })); else if (kind === 'Netz') x = edit(b, f.ref, y => ({ ...y, pads: y.pads.map(p => p.net === old ? { ...p, net: to } : p) })); else if (kind === 'weg') x = { ...b, footprints: b.footprints.filter(y => y.ref !== f.ref) }; else if (kind === 'Bestückung') x = edit(b, f.ref, y => ({ ...y, dnp: !y.dnp })); else x = { ...b, footprints: [...b.footprints, { ...f, ref: f.ref.replace(/\d+.*$/, '') + '987' }] }
    const c = reviewCheck(x); hart++
    if (c.state === 'fertig') slips.push(`${b.name}: ${kind} ${f.ref} ${f.value} nicht bemerkt`)
    else if (!aiPoint(x)) slips.push(`${b.name}: ${kind} ${f.ref} kein Punkt im Urteil`)
    if (c.done > 0) viel++
    // Nachgeprüft ist es wieder fertig, zurückgenommen auch
    if (i % 3 === 0) { if (reviewCheck(geprueft(x)).state !== 'fertig') slips.push(`${kind} ${f.ref}: nachgeprüft, aber nicht fertig`); const back = stepTo(x, b); if (reviewCheck(back).state !== 'fertig') slips.push(`${kind} ${f.ref}: rückgängig, aber nicht fertig`); zurueck++ }
  }
  ok(!slips.length && viel > RUNS * 0.8, `${hart} elektrische Änderungen, keine übersehen; ${viel}-mal blieb der Rest geprüft, ${zurueck}-mal nachgeprüft und rückgängig${slips.length ? `:\n    ${slips.slice(0, 12).join('\n    ')}` : ''}`)
  const ohneNummer = (b: Board): Board => { const { judged: _j, ...x } = b; return { ...x, footprints: b.footprints.map(f => ({ ...f, props: Object.fromEntries(Object.entries(f.props).filter(([k]) => !/LCSC|MPN|Manufacturer/i.test(k))) })) } }
  const soft: [string, (b: Board) => Board][] = [
    ['Aufdruck', b => ({ ...b, texts: [...b.texts, { ...(b.texts[0] ?? { layer: 'F.SilkS', at: { x: 1, y: 1 }, size: 1, rot: 0 }), text: 'Hallo' } as Board['texts'][number]] })], ['Lackfarbe', b => ({ ...b, look: { mask: 'blue' } })], ['Projektname', b => ({ ...b, name: b.name + ' 2', titleBlock: { ...b.titleBlock, title: 'Neu' } })],
    ['Beschriftung verschoben', b => edit(b, pick(live(b)).ref, f => ({ ...f, texts: f.texts.map(t => ({ ...t, at: { x: t.at.x + 1, y: t.at.y } })) }))], ['Testpunkt', b => { const f = pick(live(b)), p = f.pads.find(q => q.net)!; return { ...b, footprints: [...b.footprints, { ...f, ref: 'TP99', value: 'Testpunkt', lib: 'TestPoint:TestPoint_Pad_1.0mm', pads: [{ ...p, num: '1' }] }] } }],
    ['Bestellnummer', b0 => { const b = geprueft(ohneNummer(b0)); return edit(b, pick(live(b).filter(f => /^[RCL]\d/.test(f.ref))).ref, f => ({ ...f, props: { ...f.props, LCSC: 'C98765' } })) }], ['Umnummerieren', b => { const f = live(b).filter(x => /^[RCJUD]\d/.test(x.ref)), ch = [pick(f), pick(f)].filter((x, k, l) => l.indexOf(x) === k); return renumber(b, { parts: ch.length, changes: ch.map((x, k) => ({ from: x.ref, to: x.ref.replace(/\d+.*$/, '') + (700 + k) })) }).board }], ['zweimal umnummeriert und gespeichert', b => { let x = b; for (const k of [810, 20]) { const f = live(x).find(y => /^C\d/.test(y.ref))!; x = renumber(x, { parts: 1, changes: [{ from: f.ref, to: `C${k}5` }] }).board } return loadProject(saveProject(x)) }]]
  const bad: string[] = []; for (let i = 0; i < RUNS; i++) { const b = pick(boards), [n, f] = soft[i % soft.length], c = reviewCheck(f(b)); weich++; if (c.state !== 'fertig') bad.push(`${n} an ${b.name}: ${c.text}`) }
  ok(!bad.length, `${weich} kosmetische Änderungen entwerten nichts${bad.length ? `:\n    ${[...new Set(bad)].slice(0, 12).join('\n    ')}` : ''}`)
  // Umnummerieren allein, dicht: auch Bezeichner, die länger oder kürzer werden oder die Plätze tauschen. Jedes Urteil bleibt an seiner Zeile
  const schief: string[] = []
  for (let i = 0; i < RUNS; i++) {
    const b = pick(boards), f = live(b).filter(x => /^[RCJUD]\d/.test(x.ref)), x0 = pick(f), y0 = pick(f.filter(y => y.ref.replace(/\d.*/, '') === x0.ref.replace(/\d.*/, ''))), swap = x0 !== y0 && rnd() < 0.5, ch = swap ? [[x0.ref, y0.ref], [y0.ref, x0.ref]] : [[x0.ref, x0.ref.replace(/\d+.*$/, '') + pick(['999', '77', '5000'])]]
    const x = renumber(b, { parts: ch.length, changes: ch.map(([from, to]) => ({ from, to })) }).board, c = reviewCheck(x); if (c.state !== 'fertig') schief.push(`${b.name} ${ch[0].join('→')}${swap ? ' getauscht' : ''}: ${c.text}`)
    // Zurück umnummeriert trägt jede Zeile wieder genau ihr Urteil
    const back = renumber(x, { parts: ch.length, changes: ch.map(([from, to]) => ({ from: to, to: from })) }).board, sig = (z: Board) => (z.judged ?? []).map(j => `${j.id}|${(j.lines ?? []).map(l => `${l.key}=${l.state}`).sort().join()}`).sort().join('\n'); if (sig(back) !== sig(b)) schief.push(`${b.name} ${ch[0].join('→')}: hin und zurück ist nicht gleich`)
  }
  ok(!schief.length, `${RUNS}-mal umnummeriert oder getauscht, alles bleibt geprüft${schief.length ? ` (${schief.length} nicht):\n    ${[...new Set(schief)].slice(0, 10).join('\n    ')}` : ''}`)
  { const n = textRenamer({ refs: new Map([['C3', 'C4'], ['R1', 'R7'], ['R4', 'R8'], ['LED2', 'LED9']]), nets: new Map() }); ok(n('ESP32-C3-MINI mit C3, R1-R4, LED1-LED2 und Q1-C3') === 'ESP32-C3-MINI mit C4, R7-R8, LED1-LED9 und Q1-C4', 'Typnamen wie ESP32-C3 bleiben beim Umnummerieren stehen') }
  // Ein zweiter Rechner kennt andere Katalogtexte: Das Ergebnis darf nicht davon abhängen
  const before = boards.map(b => reviewCheck(b).state).join(); learnCatalog([...new Set(boards.flatMap(b => b.footprints.map(f => f.props.LCSC).filter(Boolean)))].map(code => ({ code, descr: '100mA 6V ±2% 3.3V 250mV@100mA Fixed Positive Linear Voltage Regulators', category: 'Linear Voltage Regulators (LDO)' }))); ok(boards.map(b => reviewCheck(b).state).join() === before, 'neues Katalogwissen ändert nichts an der abgeschlossenen Prüfung')
  // Vollständig heißt jede Zeile: Aus einer fertigen Prüfung fällt eine heraus
  const b = boards[1], part = { ...b, judged: b.judged!.map((j, i) => i ? j : { ...j, lines: j.lines!.slice(1), part: true }) }, c = reviewCheck(part); ok(c.state === 'teilweise' && c.total - c.done === 1 && progress(part).open.length === 1 && c.open.length === 1, `eine Zeile fehlt: ${c.text}`)
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
