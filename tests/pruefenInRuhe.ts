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
import { progress, reviewReport, reviewSummary } from '../src/core/review/boardSteps'
import { guidedState } from '../src/core/review/guided'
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
  const g = go({ step: 'G', lines: [{ line: f.lines[0].line, state: 'Fehler', why: 'Der Grenzwert gilt für diesen Typ' }, { line: f.lines[1].line, state: 'unklar', why: 'Die Referenz dieses Typs ist nicht angegeben' }] }); ok(g.accepted?.length === 2 && !g.step && /report/.test(g.next), `danach kein Schritt, sondern der Weg zum Bericht (${g.next})`)
  const rep = reviewReport(b), sum = reviewSummary(b); ok(/1\. Fehler: U1\.1 \(VIN\): 20 V bis 28 V an VIN/.test(rep) && /Folge: Der Baustein wird zerstört/.test(rep) && /zuletzt|zuerst „Risiko"/.test(rep) && /nicht angesehen/.test(rep) && /niemand einzeln angesehen/.test(sum), 'Bericht: Fund mit Ist-Wert und Folge, zurückgenommener Fund, und dass Zeile für Zeile niemand geprüft hat')
  const end = go({ report: 1 }); ok(end.answer_for_user && /U7\.3|U1\.1/.test(end.not_to_report ?? ''), 'der Bericht lässt sich abrufen, Zurückgewiesenes gehört nicht hinein')
  ok(JSON.stringify(boardRelease(b)).includes('20 V bis 28 V an VIN') && guidedState(b).faults.some(x => /U1\.1/.test(x.reason)), 'der Fund zählt in der Schlussprüfung'); const back = loadProject(saveProject(b)); ok(guidedState(back).finds.length === 1, 'und übersteht Speichern und Laden')
  const moved = setNetVoltageTool(b, { net: 'VIN', volts: 12 }).board; ok(!guidedState(moved).faults.length && /Nicht mehr gültige Funde/.test(reviewReport(moved)) && guidedState(moved).gone.length === 1, 'ändert sich die Spannung dort, gilt er nicht mehr und steht als überholt da')
  ok(go({ findings: [{ place: 'U1.1', cause: 'Die Versorgung liegt über dem Grenzwert dieses Typs', proof: 'Datenblatt S. 4', state: 'Fehler', kind: 'Spannung', should: 'höchstens 18 V' }] }).step !== 'G', 'derselbe Fund noch einmal: keine zweite Gegenprobe'); ok(go({}).step?.startsWith('S'), 'ohne Angaben geht es Zeile für Zeile weiter')
}

{
  const b = demos.find(d => d[0] === 'steuerung')![1], talk = newTalk(), want = new Set(b.footprints.filter(f => f.ref).map(f => f.ref)), n = want.size; let pages = 0, most = 0
  for (let o: number | undefined = 0; o !== undefined;) { const r = reviewBoard(b, { read: 'alle', offset: o }, talk, () => []).out as { total: number; items: (string | { ref: string })[]; next_offset?: number }; if (r.total !== n) break; r.items.forEach(x => want.delete(typeof x === 'string' ? x.split(' ')[0] : x.ref)); most = Math.max(most, JSON.stringify(r).length); pages++; o = r.next_offset }
  ok(!want.size && most < 24_000 && pages < 12, `große Platine: alle ${n} Bauteile in ${pages} Seiten, größte ${most} Zeichen`)
  const none = reviewBoard(b, { findings: [] }, talk, () => []).out as { next: string; step?: string }; ok(!none.step && /kein Nachweis/.test(none.next), 'keine Funde: kein „in Ordnung", sondern der Hinweis, was offen bleibt')
}

console.log('Pauschal „unklar" ist keine Prüfung')
{
  let b = klemmen; const talk = newTalk(); let r = reviewBoard(b, {}, talk, () => []).out as Record<string, any>, hint = false // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let i = 0; i < 200 && r.step; i++) { const q = reviewBoard(b, { step: r.step, lines: r.lines.map((l: { line: string }) => ({ line: l.line, state: 'unklar', why: 'Nur zum Lesen der Daten' })) }, talk, () => []); if (q.board) b = q.board; r = q.out; hint ||= /nichts beurteilt/.test(String(r.attention)) && /read/.test(String(r.attention)) }
  ok(!progress(b).open.length && /\*\*Nichts beurteilt: Die KI hat \d+ von \d+/.test(r.report) && /^Nichts beurteilt/.test(r.answer_for_user) && /^Nichts beurteilt/.test(r.next), `Bericht, Kurzfassung und nächster Schritt sagen es zuerst (${String(r.next).slice(0, 120)})`)
  ok(hint, 'schon unterwegs steht da, dass Lesen ohne Antwort geht'); ok(JSON.stringify(boardRelease(b)).includes('Nichts beurteilt'), 'auch die Schlussprüfung sagt es')
}

console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
