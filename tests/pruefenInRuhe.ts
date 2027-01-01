// Prüfen mit einer KI ohne Umwege: Jeder Vorschlag in einer Meldung wird auch angenommen, viele Netze gehen in einem Aufruf, gekürzte Listen sagen
// überall gleich, wie viel fehlt, und die Platine lässt sich lesen und mit Funden beantworten, ohne jede Zeile abzuhaken.
//   npx tsx tests/pruefenInRuhe.ts
import './fixtures/heim'
import { readdirSync, readFileSync } from 'node:fs'
import { applyPlugs, treeReport } from '../src/core/current/plugAsk'
import { plugRows } from '../src/core/current/plugs'
import { powerTree } from '../src/core/current/tree'
import { readDemo } from '../src/core/demos'
import type { Board } from '../src/core/model'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { loadProject, saveProject } from '../src/core/edit/project'
import { boardRelease } from '../src/core/quality/verdict'
import { answer, linesOf, progress, reviewPlan, reviewReport, reviewSummary } from '../src/core/review/boardSteps'
import { isReport } from '../src/core/review/evidence'
import { guidedState } from '../src/core/review/guided'
import { inputsOf, withInputs } from '../src/core/easyeda/wechsel'
import { renameMentions } from '../src/core/schematic/refs'
import { newTalk, reviewBoard, type ReviewArgs } from '../src/mcp/reviewBoard'
import { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'
import { schaltung } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const no = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
const R = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric', K = 'TerminalBlock:TerminalBlock_bornier-2_P5.08mm', HDR = 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical'
const demos: [string, Board][] = []; for (const f of readdirSync('src/renderer/public/demos').filter(f => f.endsWith('.boardlab.gz'))) demos.push([f.split('.')[0], await readDemo(readFileSync(`src/renderer/public/demos/${f}`))])
/** zwei Stecker an derselben Schiene, ein Stecker mit mehreren Ausgängen, einer nur mit Signalen */
const klemmen = schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ['J2', 'Klemme', K, '1:VIN 2:GND'], ['U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', '1/GND:GND 2/VOUT:3V3 3/VIN:VIN'], ['C1', '10uF', C, '1:VIN 2:GND'], ['C2', '10uF', C, '1:3V3 2:GND'],
  ['J3', 'Stecker', HDR, '1:3V3 2:GND 3:A 4:B'], ['J4', 'Stecker', HDR, '1:A 2:B 3:S1 4:S2'], ['J5', 'Stecker', HDR, '1:OUT1 2:OUT2 3:GND 4:VIN'],
  ['Q1', 'IRLML6344', 'Package_TO_SOT_SMD:SOT-23', '1/G:S1 2/S:GND 3/D:OUT1'], ['Q2', 'IRLML6344', 'Package_TO_SOT_SMD:SOT-23', '1/G:S2 2/S:GND 3/D:OUT2'], ['R1', '10k', R, '1:A 2:3V3'], ['R2', '10k', R, '1:B 2:3V3']])

console.log('Jeder Vorschlag wird angenommen')
{
  const TEXT = ['nichts', 'je nichts', '2 A', 'je 2 A', '12 V', '8 Ohm', '12 V, 2 A', 'Last 2 A', '12 V Last', '12 V Versorgung', '10 W', 'Signal', 'GND']
  let asked = 0, offers = 0, mute = 0; const bad: string[] = []
  for (const [name, b] of [['klemmen', klemmen], ...demos] as [string, Board][]) {
    const rows = plugRows(b), t0 = Date.now(), keys = [...new Set([...rows.flatMap(r => r.refs), ...rows.flatMap(r => r.nets.map(n => b.nets[n].replace(/^\//, '')))])].slice(0, b === klemmen ? 24 : 6)
    for (const k of keys) for (const t of TEXT) {
      asked++; const m = no(() => applyPlugs(b, { [k]: t })); if (!m) continue
      if (/nicht lesbar/.test(m)) bad.push(`${name} ${k} "${t}": ${m}`)
      const l = [...m.matchAll(/\{("(?:[^"\\]|\\.)*"): ("(?:[^"\\]|\\.)*")\}/g)].map(x => [JSON.parse(x[1]), JSON.parse(x[2])] as [string, string])
      for (const [a, v] of l) { offers++; const e = no(() => applyPlugs(b, { [a]: v })); if (e) bad.push(`${name} {${a}: ${v}} aus „${m}" → ${e}`) }
      if (/mehrere/.test(m) && !l.length) { mute++; bad.push(`${name} ${k} "${t}" ohne Ausweg: ${m}`) }
    }
    // Was die Antwort selbst fragt oder aufzählt, geht unter genau diesem Namen
    const told = applyPlugs(b, {}), rep = treeReport(told, powerTree(told)) as { connectors: string[]; ask_user?: string[]; not_specified?: string }
    for (const q of rep.ask_user ?? []) { const m = /\(([^()]*(?:\([^()]*\))?[^()]*): ([^():]+)\)$/.exec(q)!, unit = m[2].split(' oder ')[0], e = no(() => applyPlugs(told, { [m[1]]: `5 ${unit}` })); offers++; if (e) bad.push(`${name} ask_user ${q} → ${e}`) }
    for (const n of /Mindestwerte: (.*)\. "nichts"/.exec(rep.not_specified ?? '')?.[1].split(', ') ?? []) { offers++; const e = no(() => applyPlugs(told, { [n]: 'nichts' })); if (e) bad.push(`${name} ${n} nichts → ${e}`) }
    if (Date.now() - t0 > 60_000) console.log(`  … ${name} ${Date.now() - t0} ms`)
  }
  ok(!bad.length && offers > 20, `${asked} Angaben, ${offers} Vorschläge zurückgespielt, ${mute} ohne Ausweg${bad.length ? `, ${bad.length} schlecht:\n    ${bad.slice(0, 12).join('\n    ')}` : ''}`)
  ok(!no(() => applyPlugs(klemmen, { J4: 'nichts' })) && !no(() => applyPlugs(klemmen, { J4: 'je nichts' })), '„nichts" an einem Stecker nur mit Signalen geht, auch als „je nichts"')
  const m = no(() => applyPlugs(klemmen, { J5: '2 A' })); ok(/mehrere Möglichkeiten/.test(m) && /\{"OUT1": "2 A"\}/.test(m) && /\{"J5": "je 2 A"\}/.test(m), `mehrdeutiger Stecker: Auswege zum Abschreiben (${m})`)
}

/** Werkzeuge, wie eine KI sie aufruft */
type Reply = { content: { text?: string }[]; isError?: boolean }
function desk(b: Board) {
  const s = new Session(), t = new Map<string, (a: unknown) => Promise<Reply>>(); s.board = b
  registerTools({ registerTool: (n: string, _: unknown, run: (a: unknown) => Promise<Reply>) => { t.set(n, run); return {} }, server: { setRequestHandler() { /* nicht nötig */ }, _requestHandlers: new Map() } } as never, s)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { s, call: async (n: string, a: object = {}): Promise<any> => { const r = await t.get(n)!(a), x = r.content[0].text ?? ''; return r.isError ? { error: x } : JSON.parse(x) } }
}
/** viele Lasten an einer Schiene: mehr Netze und Bauteile, als eine Antwort zeigt */
const MANY = 18, lasten = schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ...Array.from({ length: MANY }, (_, i): [string, string, string, string] => [`F${i + 1}`, '2A', 'Fuse:Fuse_1206_3216Metric', `1:VIN 2:AUS${i + 1}`]), ...Array.from({ length: MANY }, (_, i): [string, string, string, string] => [`J${i + 2}`, 'Klemme', K, `1:AUS${i + 1} 2:GND`])])

console.log('Mehr als zwölf Netze')
{
  const { call } = desk({ ...lasten, netVolts: undefined }), a = { connectors: { J1: '12 V', ...Object.fromEntries(Array.from({ length: MANY }, (_, i) => [`J${i + 2}`, `${1 + i / 10} A`])) } }
  const r = await call('power_thermal', a), g = r.nets_page
  ok(g && g.total > 12 && g.returned === 12 && g.next_offset === 12 && /von \d+ Netzen/.test(g.next) && /AUS1\b/.test(g.next), `gesamt, gezeigt und der Weg zum Rest stehen da (${JSON.stringify(g ?? r).slice(0, 300)})`)
  const q = await call('power_thermal', { ...a, offset: 12 }); ok(q.nets_page?.offset === 12 && q.nets_page.returned === g.total - 12 && q.nets_page.next === undefined, 'offset rechnet die übrigen, danach kommt nichts mehr')
  ok(/Es gibt nur/.test((await call('power_thermal', { ...a, offset: 500 })).error ?? ''), 'offset hinter dem Ende: klare Meldung')
}

console.log('Viele Netze in einem Aufruf')
{
  const { s, call } = desk(klemmen); const r = await call('set_net_voltage', { nets: { VIN: 24, OUT1: [0, 24], A: 3.3 } })
  ok(r.set?.length === 3 && s.need().netVolts?.VIN.nom === 24 && s.need().netVolts?.OUT1.max === 24, 'drei Spannungen auf einmal, auch als Bereich')
  const e = (await call('set_net_voltage', { nets: { VIN: 12, NIX: 5, B: [1, 2, 3] } })).error; ok(/Nichts geändert\. 2 von 3/.test(e) && /NIX/.test(e) && /B: ein Bereich/.test(e) && s.need().netVolts?.VIN.nom === 24, 'ein falscher Name: nichts geändert, jeder falsche Eintrag genannt')
  ok((await call('set_net_voltage', { nets: { A: null } })).set[0].removed && !(await call('set_net_voltage', { net: 'VIN', volts: 12 })).error && s.need().netVolts?.VIN.nom === 12, 'null löscht, die alte Form geht weiter')
  ok(/Entweder net/.test((await call('set_net_voltage', {})).error) && /Entweder net/.test((await call('set_net_voltage', { net: 'VIN', nets: { A: 1 } })).error), 'weder noch und beides: klare Meldung')
  const d = (await call('set_net_voltage', { nets: { VIN: 7, '/vin': 9 } })).error; ok(/dasselbe Netz wie VIN/.test(d ?? '') && /Entweder net/.test((await call('set_net_voltage', { nets: { VIN: 7 }, volts: 5 })).error ?? '') && s.need().netVolts?.VIN.nom === 12, 'dasselbe Netz doppelt und volts neben nets: abgelehnt')
  ok(/dasselbe Netz wie VIN/.test((await call('set_net_rules', { currents: { VIN: 3, '/vin': 4 } })).error ?? '') && /wie in rules/.test((await call('set_net_rules', { currents: { VIN: 3 }, rules: [{ nets: ['VI*'], current: 2 }] })).error ?? ''), 'currents ebenso, auch gegen rules')
  const w = await call('set_net_rules', { currents: { VIN: 3, OUT1: 1 } }); ok(!w.error && s.need().rules?.netCurrent?.VIN === 3 && s.need().rules?.netCurrent?.OUT1 === 1, `set_net_rules: nur Ströme, mehrere Netze (${JSON.stringify(w).slice(0, 160)})`)
  ok(!(await call('set_net_rules', { rules: [{ nets: ['VIN', '3V3'], width: 1 }] })).error && /rules oder currents/.test((await call('set_net_rules', {})).error), 'die alte Form geht weiter, ohne Angabe klare Meldung')
}

console.log('Gekürzte Listen sagen überall gleich, was fehlt')
{
  const big = demos.find(d => d[0] === 'steuerung')![1], { call } = desk(big), n = big.footprints.filter(f => f.ref).length, same = (p: Record<string, unknown>, total: number) => p.total === total && p.returned === (p.items as unknown[]).length && p.next_offset === p.returned && /offset \d+/.test(p.next as string)
  const l = await call('list_components', { limit: 10 }), all = await call('list_components'); ok(same(l, n) && l.items.length === 10, 'list_components mit limit'); ok(all.total === n && all.returned <= n && (all.returned === n || all.next) && /weggelassen/.test(all.pads), `list_components ohne Angabe: ${all.returned} von ${all.total}, fehlende Pads genannt`)
  const seen = new Set<string>(); for (let o: number | undefined = 0; o !== undefined;) { const p: { items: { ref: string }[]; next_offset?: number } = await call('list_components', { offset: o }); p.items.forEach(x => seen.add(x.ref)); o = p.next_offset } ok(seen.size === n, 'seitenweise kommt jedes Bauteil')
  ok(same(await call('list_nets', { limit: 5 }), (await call('net_overview', { limit: 1000 })).total), 'list_nets ebenso'); const t = await call('parts_table', { limit: 7 }); ok(same(t.parts, t.count), 'parts_table ebenso')
  const g = await call('parts_table', { group: true, limit: 3 }); ok(g.groups.returned === 3 && g.groups.next_offset === 3, 'parts_table zusammengefasst ebenso')
  const o = await call('net_overview', { limit: 4 }); ok(o.shortened?.[0].field === 'nets' && o.shortened[0].total === o.total && o.shortened[0].returned === 4 && /limit/.test(o.shortened[0].next), 'net_overview: gesamt, gezeigt und der Weg zum Rest')
  const u = await call('list_components', { ref: big.footprints.find(f => /^U\d/.test(f.ref))!.ref }); ok(u[0].pads.some((p: { name?: string }) => p.name), 'mit ref stehen die Pinnamen dabei')
}

console.log('Lesen ohne zu antworten, Funde gesammelt abgeben')
{
  const P = 'Package_SO:SOIC-8', b0 = setNetVoltageTool(schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ['U1', 'XY9000', P, '1/VIN:VIN 2/EN:EN 3/GND:GND 4/OUT:LAST 5/CS:SHUNT 6/PG:'], ['R1', '100k', R, '1:VIN 2:EN'], ['R2', '10k', R, '1:EN 2:GND'], ['C1', '10uF', C, '1:VIN 2:GND'], ['U2', 'XY7000', P, '1/IN:LAST 2/GND:GND 3/FB:FB'], ['R3', '1k', R, '1:FB 2:GND']]), { net: 'VIN', volts: 24, min: 20, max: 28 }).board
  const talk = newTalk(); let b = b0; const go = (a: ReviewArgs) => { const r = reviewBoard(b, { model: 'Prüfer', ...a }, talk, () => []); if (r.board) b = r.board; return r.out as Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = go({ read: 'alle' }), text = JSON.stringify(r), refs = b0.footprints.map(f => f.ref)
  ok(r.total === refs.length && r.returned === refs.length && refs.every(x => r.items.some((i: { ref: string } | string) => (typeof i === 'string' ? i.split(' ')[0] : i.ref) === x)), 'alle Bauteile stehen da, gezählt')
  const u1 = r.items.find((i: { ref?: string }) => i.ref === 'U1'); ok(u1.pins.some((p: string) => /^2 EN an EN.*R1 100k → VIN/.test(p)) && u1.pins.includes('6 PG: offen') && /x [\d,-]+, y/.test(u1.at) && u1.nearest && u1.calculated.some((x: string) => /Teiler/.test(x)) && u1.datasheet, `U1 mit Pinnamen, Netzen, Nachbarn, Lage und Rechnung (${u1.pins[1]})`)
  ok(!progress(b).done.length && b === b0 && !/"step"/.test(text), 'dafür muss nichts beantwortet werden'); ok(go({ read: 'u2, R3, U9' }).missing[0] === 'U9' && /U9 gibt es nicht/.test(no(() => go({ read: 'U9' }))), 'einzelne Bausteine, Unbekanntes wird genannt')
  const f = go({ findings: [
    { place: 'U1.1', cause: 'Die Versorgung liegt über dem Grenzwert dieses Typs', effect: 'Der Baustein wird zerstört', proof: 'Datenblatt S. 4', state: 'Fehler', kind: 'Spannung', should: 'höchstens 18 V' },
    { place: 'U1.1', cause: 'Die Versorgung ist zu hoch für den Baustein', proof: 'Fachwissen', kind: 'Spannung', should: 'höchstens 40 V' },
    { place: 'U2.3', cause: 'Die Rückführung hat keinen Widerstand zum Ausgang', effect: 'Der Regler regelt nicht', proof: 'Fachwissen' },
    { place: 'U7.3', cause: 'Dieser Anschluss ist falsch verbunden', proof: 'Fachwissen' }, { place: 'R2', cause: 'Der untere Teilerwiderstand ist falsch', proof: '' }] })
  ok(f.accepted.length === 2 && /20 V bis 28 V/.test(f.accepted[0].is) && f.accepted[1].unproven && f.rejected.length === 3 && /verletzt .* nicht/.test(f.rejected[0].why) && /U7/.test(f.rejected[1].why) && /proof fehlt/.test(f.rejected[2].why), `gebunden, offen und zurückgewiesen getrennt (${JSON.stringify(f.accepted)} ${JSON.stringify(f.rejected)})`)
  ok(f.step === 'G' && f.lines.length === 2 && /Was in den Daten spricht dagegen/.test(f.lines[0].question) && /EN|VIN/.test(JSON.stringify(f.lines[0].boardlab)), 'die Gegenprobe kommt sofort, ohne dass vorher Zeilen beantwortet sind')
  for (const why of ['', 'kann ich gerade nicht sicher beurteilen', 'Die Referenz dieses Typs ist nicht angegeben', 'Der Fund war falsch, die Referenz liegt laut Datenblatt bei 2,5 V']) {
    const q = reviewBoard(b, { step: 'G', lines: [{ line: f.lines[1].line, state: 'unklar', why }] }, talk, () => []); ok(q.board && guidedState(q.board).faults.length === guidedState(b).faults.length && !guidedState(q.board).back.length && boardRelease(q.board).todo.some(t => /KI beurteilt/.test(t)) && (!why || reviewReport(q.board).includes(why)), `Gegenprobe „unklar" mit „${why}": Der Fund bleibt offen`)
  }
  { const q = reviewBoard(b, { step: 'G', lines: [{ line: f.lines[1].line, state: 'ok', why: 'Die Referenz dieses Typs liegt höher' }] }, talk, () => []); ok(guidedState(q.board ?? b).faults.length === guidedState(b).faults.length && /source fehlt/.test(JSON.stringify(q.out)), '„ok" ohne Beleg nimmt ihn auch nicht zurück') }
  const g = go({ step: 'G', lines: [{ line: f.lines[0].line, state: 'Fehler', why: 'Der Grenzwert gilt für diesen Typ' }, { line: f.lines[1].line, state: 'ok', source: 'Datenblatt S. 4', why: 'Die Referenz dieses Typs liegt höher' }] }); ok(g.accepted?.length === 2 && !g.step && /report/.test(g.next), `danach kein Schritt, sondern der Weg zum Bericht (${g.next})`)
  const rep = reviewReport(b), sum = reviewSummary(b); ok(/1\. Fehler: U1\.1 \(VIN\): 20 V bis 28 V an VIN/.test(rep) && /Folge: Der Baustein wird zerstört/.test(rep) && /zuletzt|zuerst „Risiko"/.test(rep) && /nicht angesehen/.test(rep) && /niemand einzeln angesehen/.test(sum), 'Bericht: Fund mit Ist-Wert und Folge, zurückgenommener Fund, und dass Zeile für Zeile niemand geprüft hat')
  const end = go({ report: 1 }); ok(end.answer_for_user && /U7\.3|U1\.1/.test(end.not_to_report ?? ''), 'der Bericht lässt sich abrufen, Zurückgewiesenes gehört nicht hinein')
  ok(JSON.stringify(boardRelease(b)).includes('20 V bis 28 V an VIN') && guidedState(b).faults.some(x => /U1\.1/.test(x.reason)), 'der Fund zählt in der Schlussprüfung'); const back = loadProject(saveProject(b)); ok(guidedState(back).finds.length === 1, 'und übersteht Speichern und Laden')
  const moved = setNetVoltageTool(b, { net: 'VIN', volts: 12 }).board; ok(!guidedState(moved).faults.length && /## Stelle geändert, neu beurteilen/.test(reviewReport(moved)) && guidedState(moved).gone.length === 1, 'ändert sich die Spannung dort, steht er als „Stelle geändert, neu beurteilen" da')
  ok(go({ findings: [{ place: 'U1.1', cause: 'Die Versorgung liegt über dem Grenzwert dieses Typs', proof: 'Datenblatt S. 4', state: 'Fehler', kind: 'Spannung', should: 'höchstens 18 V' }] }).step !== 'G', 'derselbe Fund noch einmal: keine zweite Gegenprobe'); ok(go({}).step?.startsWith('S'), 'ohne Angaben geht es Zeile für Zeile weiter')
}

{
  // Ein Fund verfällt nie durch Unbeteiligtes, und was sich an seiner Stelle ändert, lässt ihn offen
  const P = 'Package_SO:SOIC-8', base = setNetVoltageTool(schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ['U1', 'XY9000', P, '1/VIN:VIN 2/EN:EN 3/GND:GND 4/OUT:LAST 5/CS:SHUNT'], ['R1', '100k', R, '1:VIN 2:EN'], ['R2', '10k', R, '1:EN 2:GND'], ['R3', '1k', R, '1:SHUNT 2:GND'],
    ...Array.from({ length: 8 }, (_, i): [string, string, string, string] => [`C${i + 1}`, '10uF', C, '1:VIN 2:GND'])]), { net: 'VIN', volts: 24 }).board, proof = 'Fachwissen'
  const { s, call } = desk(base), rel = () => JSON.stringify(boardRelease(s.need())), st = () => guidedState(s.need()), n = (b: Board) => `${guidedState(b).faults.length + guidedState(b).risks.length} gültig, ${guidedState(b).gone.length} geändert`
  await call('review_board', { findings: [{ place: 'U1.1', cause: 'Die Versorgung liegt über dem Grenzwert', proof, state: 'Fehler', kind: 'Spannung', should: 'höchstens 18 V' }, { place: 'R2', cause: 'Der untere Widerstand ist zu groß', proof, state: 'Fehler', kind: 'Wert', should: 'höchstens 5 kOhm' }, { place: 'SHUNT', cause: 'Hier fehlt ein Filterkondensator', proof, kind: 'fehlt', should: 'Kondensator 100 nF' }, { place: 'U1', cause: 'Der Baustein sitzt zu weit vom Stecker weg', proof }] })
  const b0 = s.need(); ok(st().faults.length === 2 && st().risks.length === 2, 'vier Funde'); const all = (b: Board, want: number, m: string) => ok(guidedState(b).faults.length + guidedState(b).risks.length + guidedState(b).gone.length === 4 && guidedState(b).gone.length === want, `${m}: ${n(b)}`)
  const edit = (f: (b: Board) => void): Board => { const b = structuredClone(b0); f(b); return b }, fp = (b: Board, r: string) => b.footprints.find(f => f.ref === r)!
  const tp = await call('add_test_point', { net: 'GND' }); all(s.need(), 0, `Prüfpunkt an Masse${tp.error ? ` (${tp.error})` : ''}`); s.board = b0; await call('add_test_point', { net: 'EN' }); all(s.need(), 0, 'Prüfpunkt am Netz des Funds'); s.board = b0
  all(edit(b => { const f = structuredClone(fp(b, 'C1')); f.ref = 'C99'; b.footprints.push(f) }), 0, 'noch ein Kondensator an VIN und Masse'); all(edit(b => { fp(b, 'C3').at.x += 5; fp(b, 'R3').at.x += 5 }), 0, 'fremdes Teil verschoben')
  all(edit(b => { fp(b, 'U1').at.x += 5 }), 1, 'das Teil selbst verschoben: nur die Aussage ohne Ist-Wert ist neu zu beurteilen'); all(edit(b => { fp(b, 'R1').value = '47k' }), 2, 'Wert am Nachbarn geändert'); all(edit(b => { b.nets = b.nets.map(x => x && x !== 'GND' ? `$1N${x.length}${x}` : x); b.netVolts = { ['$1N3VIN']: b.netVolts!.VIN } }), 1, 'alle Netze umbenannt: nur der Fund am Netznamen selbst ist neu zu beurteilen')
  all(edit(b => { b.footprints = b.footprints.filter(f => f.ref !== 'R2') }), 2, 'Teil eines Funds entfernt: Er bleibt offen, ebenso der am Baustein daneben')
  const rn = renameMentions(edit(b => { fp(b, 'U1').ref = 'U7'; fp(b, 'R2').ref = 'R9' }), { refs: new Map([['U1', 'U7'], ['R2', 'R9']]), nets: new Map() }); all(rn, 0, 'neu nummeriert'); ok(/U7\.1/.test(reviewReport(rn)) && !/U1\.1/.test(reviewReport(rn).split('## Von der KI gefunden')[1].split('## Aussagen')[0]), 'der Bericht nennt die neuen Bezeichner')
  const fromEasy = withInputs(edit(b => { delete b.judged; delete b.netVolts; b.nets = b.nets.map(x => x === 'EN' ? '$1N42' : x) }), inputsOf(b0, { ...base, netVolts: undefined })).board; all(fromEasy, 0, 'Abgleich mit EasyEDA, Netz dort neu benannt'); all(loadProject(saveProject(b0)), 0, 'gespeichert und geladen')
  const moved = edit(b => { fp(b, 'R1').value = '47k' }); s.board = moved; ok(/Stelle geändert, neu beurteilen \(war Fehler\)/.test(rel()) && JSON.stringify((boardRelease(moved).todo)).includes('Stelle geändert'), 'geändert heißt offener Punkt der Schlussprüfung, kein „bestellfertig"'); ok(boardRelease(moved).verdict !== 'bestellfertig', String(boardRelease(moved).verdict))
  const x = await call('review_board', { withdraw: [{ place: 'U1.1', why: 'Der Typ verträgt laut Hersteller 40 V' }, { place: 'R2', why: 'kurz' }, { place: 'C4', why: 'Dort war nie ein Fund gemeldet' }] }); ok(x.withdrawn?.[0] === 'U1.1' && x.rejected.length === 2 && /why fehlt/.test(x.rejected[0].why) && /Offen: .*R2/.test(x.rejected[1].why), `zurücknehmen nur mit Grund und nur, was es gibt (${JSON.stringify(x).slice(0, 300)})`)
  const rep = reviewReport(s.need()); ok(st().faults.length + st().risks.length + st().gone.length === 3 && /## Berichtigte Urteile[\s\S]*Zurückgenommen: Der Typ verträgt laut Hersteller 40 V/.test(rep) && /zurückgenommen/.test(rel()), 'der Grund steht im Bericht und in der Schlussprüfung')
  await call('review_board', { withdraw: [{ place: 'R2', why: 'Der Wert ist nach dem Umbau richtig' }] }); ok(st().gone.length === 1 && st().back.length === 2, 'auch ein Fund an geänderter Stelle lässt sich zurücknehmen')
  // Dasselbe für die Schrittfolge: Ein Fehler dort verschwindet nicht durch eine Änderung
  const l = linesOf(base).find(q => /^Pin 2/.test(q.line.text))!, judged = answer(base, l.step.id, linesOf(base).filter(q => q.step.id === l.step.id && !q.line.gap).map(q => q.z === l.z ? { line: q.z, state: 'Fehler' as const, kind: 'Spannung' as const, place: 'U1.2', should: 'höchstens 1 V', why: 'Der Freigabepegel ist zu hoch für diesen Typ', source: 'Fachwissen' } : { line: q.z, state: 'ok' as const, why: 'Werte mit der üblichen Beschaltung verglichen' }), { tries: new Map() }).board
  const broken = structuredClone(judged); fp(broken, 'R2').value = '4k7'; ok(guidedState(judged).faults.length === 1 && guidedState(broken).gone.length === 1 && /Stelle geändert/.test(JSON.stringify(boardRelease(broken))), `auch der Fehler aus der Schrittfolge bleibt offen (${n(judged)} → ${n(broken)})`)
}

{
  // Kleine Teile: Was BoardLab meldet, steht auch in der Zeile
  const b = { ...setNetVoltageTool(schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ['C1', '10uF 6.3V', C, '1:VIN 2:GND'], ['C2', '100nF 50V', C, '1:VIN 2:GND'], ['U1', 'XY9000', 'Package_SO:SOIC-8', '1/VIN:VIN 3/GND:GND']]), { net: 'VIN', volts: 24 }).board }, r = reviewBoard(b, { read: 'alle' }, newTalk(), () => []).out as { items: (string | object)[]; without_part?: string[] }, text = JSON.stringify(r), plan = reviewPlan(b)
  const c1 = r.items.find(x => typeof x === 'string' && x.startsWith('C1 ')) as string, c2 = r.items.find(x => typeof x === 'string' && x.startsWith('C2 ')) as string; ok(/BoardLab meldet M\d+ (Fehler|Warnung)/.test(c1) && /Grenzen: G\d+/.test(c1) && /eingehalten, Werte mit read "C2"|Nicht geprüft/.test(c2), `C1: ${c1}`)
  for (const [name, d] of [['klein', b], ...demos] as [string, Board][]) { const pl = reviewPlan(d), t: string[] = []; for (let o: number | undefined = 0; o !== undefined;) { const q = reviewBoard(d, { read: 'alle', offset: o }, newTalk(), () => []).out as { next_offset?: number }; t.push(JSON.stringify(q)); o = q.next_offset } const a = t.join(''), miss = pl.found.flatMap((f, i) => isReport(f) && !a.includes(`M${i + 1} `) ? [i + 1] : []), low = pl.facts.limits.flatMap((g, i) => g.state !== 'ok' && !a.includes(`G${i + 1} `) ? [i + 1] : []), gap = pl.gaps.filter(([k]) => !a.includes(JSON.stringify(k).slice(1, -1))); if (miss.length || low.length || gap.length) ok(false, `${name}: fehlt M${miss} G${low} ${gap.length} Lücken`) } ok(!!text && !!plan, 'auf allen Beispielplatinen steht jede Meldung, jede knappe Grenze und jede Lücke da')
}

{
  const b = demos.find(d => d[0] === 'steuerung')![1], talk = newTalk(), want = new Set(b.footprints.filter(f => f.ref).map(f => f.ref)), n = want.size; let pages = 0, most = 0
  for (let o: number | undefined = 0; o !== undefined;) { const r = reviewBoard(b, { read: 'alle', offset: o }, talk, () => []).out as { total: number; items: (string | { ref: string })[]; next_offset?: number }; if (r.total !== n) break; r.items.forEach(x => want.delete(typeof x === 'string' ? x.split(' ')[0] : x.ref)); most = Math.max(most, JSON.stringify(r).length); pages++; o = r.next_offset }
  ok(!want.size && most < 24_000 && pages < 12, `große Platine: alle ${n} Bauteile in ${pages} Seiten, größte ${most} Zeichen`)
  const none = reviewBoard(b, { findings: [] }, talk, () => []).out as { next: string; step?: string }; ok(!none.step && /kein Nachweis/.test(none.next), 'keine Funde: kein „in Ordnung", sondern der Hinweis, was offen bleibt')
}

console.log('Gegenprobe nicht beantwortet')
{
  const base = setNetVoltageTool(schaltung([['J1', 'Klemme', K, '1:VIN 2:GND'], ['U1', 'XY9000', 'Package_SO:SOIC-8', '1/VIN:VIN 2/EN:EN 3/GND:GND'], ['R1', '100k', R, '1:VIN 2:EN'], ['R2', '10k', R, '1:EN 2:GND']]), { net: 'VIN', volts: 24 }).board, NOTE = 'Gegenprobe nicht beantwortet, bitte klären'
  const fund = { place: 'U1.1', cause: 'Die Versorgung liegt über dem Grenzwert', proof: 'Fachwissen', state: 'Fehler' as const, kind: 'Spannung' as const, should: 'höchstens 18 V' }
  const desk2 = () => { let b = base; const talk = newTalk(); return { get b() { return b }, set b(x: Board) { b = x }, go: (a: ReviewArgs) => { const r = reviewBoard(b, a, talk, () => []); if (r.board) b = r.board; return r.out as { step?: string; lines?: { line: string }[]; next?: string; report?: string } } } }
  const open = (b: Board) => guidedState(b).faults.length === 1 && boardRelease(b).todo.some(x => x.includes(NOTE) && /Fehler/.test(x)) && boardRelease(b).verdict !== 'bestellfertig' && reviewReport(b).includes(NOTE) && reviewSummary(b).includes(NOTE)
  const cut = desk2(); cut.go({ findings: [fund] }); ok(open(loadProject(saveProject(cut.b))), 'Verbindung nach dem Fund abgebrochen: offener Punkt mit gemeldeter Stufe')
  for (const [name, lines] of [['zweimal ohne Begründung', [{ line: '', state: 'Fehler', why: 'ja' }]], ['zweimal „unklar" ohne Grund', [{ line: '', state: 'unklar', why: '' }]], ['zweimal „nicht geprüft"', [{ line: '', state: 'unklar', why: 'Das habe ich nicht geprüft' }]]] as [string, NonNullable<ReviewArgs['lines']>][]) {
    const d = desk2(), g = d.go({ findings: [fund] }); for (let i = 0; i < 2 && progress(d.b).again.length; i++) d.go({ step: 'G', lines: lines.map(l => ({ ...l, line: g.lines![0].line })) }); ok(open(d.b) && !progress(d.b).again.length, `${name}: bleibt offen, keine Endlosschleife`)
  }
  // Schrittfolge bis zum Ende, dann wird die Gegenprobe nur noch abgerufen
  const w = desk2(); w.go({ findings: [fund] }); let r = w.go({}); for (let i = 0; i < 40 && r.step?.startsWith('S'); i++) r = w.go({ step: r.step, lines: r.lines!.map(l => ({ line: l.line, state: 'ok' as const, why: 'Werte mit der üblichen Beschaltung verglichen' })) })
  for (let i = 0; i < 12 && !r.report; i++) r = w.go({}); ok(r.report && open(w.b), 'immer nur abgerufen: Der Bericht kommt, der Fund bleibt offen')
  ok(w.go({ findings: [fund] }).step === 'G' , 'neu abgegeben kommt die Gegenprobe noch einmal'); const z = progress(w.b).again[0]; w.go({ step: 'G', lines: [{ line: z.z, state: 'Fehler', why: 'Der Grenzwert gilt auch für diesen Typ' }] }); ok(guidedState(w.b).faults.length === 1 && !reviewReport(w.b).includes(NOTE) && !JSON.stringify(boardRelease(w.b)).includes(NOTE), 'beantwortet ist er bestätigt, der Hinweis fällt weg')
  w.go({ withdraw: [{ place: 'U1.1', why: 'Der Typ verträgt laut Hersteller 40 V' }] }); ok(!guidedState(w.b).faults.length, 'und withdraw nimmt ihn zurück')
  // Mitten in der Schrittfolge abgebrochen: Der Punkt ist erst halb beantwortet, sein Fehler zählt trotzdem
  const l = linesOf(base).find(q => /^Pin 2/.test(q.line.text))!, half = answer(base, l.step.id, [{ line: l.z, state: 'Fehler', kind: 'Spannung', place: 'U1.2', should: 'höchstens 1 V', why: 'Der Freigabepegel ist zu hoch für diesen Typ', source: 'Fachwissen' }], { tries: new Map() }).board; ok(half.judged?.some(j => j.part) && open(half), 'mitten in der Schrittfolge abgebrochen: Der Fehler ist ein offener Punkt')
}

console.log('Pauschal „unklar" ist keine Prüfung')
{
  let b = klemmen; const talk = newTalk(); let r = reviewBoard(b, {}, talk, () => []).out as Record<string, any>, hint = false // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let i = 0; i < 200 && r.step; i++) { const q = reviewBoard(b, { step: r.step, lines: r.lines.map((l: { line: string }) => ({ line: l.line, state: 'unklar', why: 'Nur zum Lesen der Daten' })) }, talk, () => []); if (q.board) b = q.board; r = q.out; hint ||= /nichts beurteilt/.test(String(r.attention)) && /read/.test(String(r.attention)) }
  ok(!progress(b).open.length && /\*\*Nichts beurteilt: Die KI hat \d+ von \d+/.test(r.report) && /^Nichts beurteilt/.test(r.answer_for_user) && /^Nichts beurteilt/.test(r.next), `Bericht, Kurzfassung und nächster Schritt sagen es zuerst (${String(r.next).slice(0, 120)})`)
  ok(hint, 'schon unterwegs steht da, dass Lesen ohne Antwort geht'); ok(JSON.stringify(boardRelease(b)).includes('Nichts beurteilt'), 'auch die Schlussprüfung sagt es')
}

console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
