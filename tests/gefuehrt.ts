// Geführter Prüfdurchgang (core/review/guided.ts, mcp/guided.ts): Blöcke mit Daten und Fragen, Urteile mit Begründung und Quelle, Fingerabdruck, Urteil und
// Freigabe, Speichern.   npx tsx tests/gefuehrt.ts
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { inputsOf, withInputs } from '../src/core/easyeda/wechsel'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board } from '../src/core/model'
import { acceptPoints, boardRelease } from '../src/core/quality/verdict'
import { designReview } from '../src/core/review/review'
import { rulesOf } from '../src/core/rules'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { guidedBlocks, guidedState, judge, JUDGED_BY } from '../src/core/review/guided'
import { guidedReview } from '../src/mcp/guided'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric', no = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
const mk = (r2 = '10k', nc: P[] = []): Board => schaltung([['J1', 'Klemme', 'TerminalBlock', '1:VIN 2:GND'], ['U1', 'XY9000', 'SOIC-8', '1/VIN:VIN 2/EN:EN 3/GND:GND 4/OUT:LAST 5/CS:SHUNT'], ['R1', '100k', R, '1:VIN 2:EN'], ['R2', r2, R, '1:EN 2:GND'], ['C1', '10uF 50V', C, '1:VIN 2:GND'], ['RS1', '10m', R, '1:SHUNT 2:GND'], ['RT1', 'NTC 10k', R, '1:TEMP 2:GND'], ['U2', 'XY100', 'SOT-23-5', '1/VCC:VIN 2/GND:GND 3/IN:TEMP'], ['D1', 'SMAJ30A', 'Diode_SMD:D_SMA', '1/K:VIN 2/A:GND'], ...nc], { VIN: 3 })

console.log('Blöcke')
{
  const b = mk(), l = guidedBlocks(b), all = l.flatMap(x => x.points), get = (id: string) => all.find(p => p.id === id)
  ok(['U1', 'U2', 'Strommessung', 'Temperatur', 'Schutz', 'Anschluesse'].every(i => l.some(x => x.id === i)), `Blöcke: ${l.map(x => x.id).join(', ')}`)
  const t = get('U1.beschaltung')!.data.join('\n'); ok(/Pin 2 EN an EN.*R1 100k → VIN, R2 10k → GND/.test(t), 'Beschaltung nennt je Pin Netz, Werte und die andere Seite'); ok(/Pinfolge ist nicht geprüft/.test(get('U1.typ')!.data.join()), 'fehlende Belegung wird genannt')
  ok(/RS1 10m Seite SHUNT.*U1\.CS in/.test(get('Strommessung.messung')!.data.join()) && /RT1/.test(get('Temperatur.fuehler')!.data.join()) && /D1 SMAJ30A/.test(get('Schutz.schutz')!.data.join()), 'Messabgriff, Fühler und Schutzdiode mit Lage und Nachbarn')
  const tb = mk(), pad = (r: string) => tb.footprints.find(f => f.ref === r)!.pads[0].at; tb.tracks.push({ layer: 'F.Cu', a: pad('J1'), b: pad('U1'), w: 0.4, net: tb.nets.indexOf('VIN') })
  ok(guidedBlocks(tb).flatMap(x => x.points).find(p => p.id === 'U1.strom')!.data.some(x => /^VIN: 3 A eingetragen, keine Fläche, schmalste Bahn 0,4 mm/.test(x)), 'Strom und engste Bahn je Netz'); ok(new Set(all.map(p => p.id)).size === all.length && all.every(p => p.question && p.data.length), 'Kennungen eindeutig, jede Frage hat Daten')
  ok(l.every(x => JSON.stringify(x).length < 14_000), 'kein Block sprengt das Fenster eines kleinen Modells')
}
console.log('Urteile')
{
  const b = mk(), id = 'U1.beschaltung', fine = { id, verdict: 'in Ordnung' as const, reason: 'Teiler 100k/10k ergibt bei 12 V 1,09 V, Schwelle 1,0 V', source: 'Fachwissen, nicht nachgeschlagen' }
  ok(/source fehlt/.test(no(() => judge(b, [{ ...fine, source: '' }]))) && /Begründung/.test(no(() => judge(b, [{ ...fine, reason: 'passt' }]))) && /gibt es nicht/.test(no(() => judge(b, [{ ...fine, id: 'U9.typ' }]))), 'ohne Quelle, ohne Begründung, unbekannte Frage: abgelehnt')
  ok(no(() => judge(b, [{ id, verdict: 'nicht beurteilbar', reason: 'Kein Datenblatt zu XY9000 gefunden' }])) === '', '„nicht beurteilbar" geht ohne Quelle')
  const j = judge(b, [fine], 'Testmodell'), s = guidedState(j); ok(s.done.length === 1 && !s.open.includes(id) && s.done[0].by === 'Testmodell', 'Urteil eingetragen')
  // Änderung am betroffenen Teil öffnet die Frage, eine an einem fremden nicht
  const edit = (f: (x: Board) => void) => { const x = structuredClone(j); f(x); return guidedState(x) }
  ok(edit(x => { x.footprints.find(f => f.ref === 'R2')!.value = '22k' }).stale.length === 1, 'Wert von R2 geändert: wieder offen'); ok(edit(x => { x.footprints.find(f => f.ref === 'R2')!.pads[1].net = x.nets.indexOf('VIN') }).stale.length === 1, 'R2 an ein anderes Netz: wieder offen')
  ok(edit(x => { x.footprints.find(f => f.ref === 'RT1')!.value = 'NTC 100k' }).stale.length === 0, 'fremdes Teil geändert: Urteil gilt weiter'); ok(edit(x => { x.nets[x.nets.indexOf('EN')] = '$1N42' }).stale.length === 0, 'nur der Netzname neu: Urteil gilt weiter')
  const p = judge(b, [{ id: 'Temperatur.fuehler', verdict: 'in Ordnung', reason: 'RT1 liegt neben U1', source: 'Lage' }]), q = structuredClone(p); q.footprints.find(f => f.ref === 'RT1')!.at.x += 20; ok(guidedState(q).stale.length === 1, 'Fühler verschoben: wieder offen')
  const v = judge(setNetVoltageTool(b, { net: 'VIN', volts: 24 }).board, [{ id: 'U1.spannungen', verdict: 'in Ordnung', reason: 'VIN 24 V, erlaubt sind 40 V', source: 'Datenblatt Tab. 1' }]), w = setNetVoltageTool(v, { net: 'VIN', volts: 48 }).board
  ok(guidedState(v).done.length === 1 && guidedState(w).stale.length === 1, 'andere Spannung eingetragen: Spannungsfrage wieder offen')
  // Alles, was in der Frage steht, trägt das Urteil: Spannung an den Pins, Pinnamen, Beschreibung, Strom je Netz
  const say = (x: Board, i: string) => judge(x, [{ id: i, verdict: 'in Ordnung', reason: 'nach Datenblatt richtig beschaltet', source: 'Datenblatt Tab. 1' }]), stale = (x: Board) => guidedState(x).stale.length
  const u = say(setNetVoltageTool(b, { net: 'VIN', volts: 12 }).board, id); ok(guidedState(u).done.length === 1 && stale(setNetVoltageTool(u, { net: 'VIN', volts: 48 }).board) === 1, 'Beschaltung bei 12 V beurteilt, jetzt 48 V: wieder offen')
  const change = (i: string, f: (x: Board) => void) => { const x = structuredClone(say(b, i)); f(x); return stale(x) }, u1 = (x: Board) => x.footprints.find(f => f.ref === 'U1')!
  ok(change('U1.typ', x => { u1(x).props.Description = 'andere Ausführung, invertierend' }) === 1, 'Beschreibung geändert: Typfrage wieder offen'); ok(change('U1.typ', x => { u1(x).pads[0].pin = 'EN'; u1(x).pads[1].pin = 'VIN' }) === 1 && change(id, x => { u1(x).pads[0].pin = 'EN'; u1(x).pads[1].pin = 'VIN' }) === 1, 'Pinnamen vertauscht: Typ und Beschaltung wieder offen')
  const cur = (x: Board, l: Record<string, number>) => { x.rules = { ...rulesOf(x), netCurrent: l } }, sb = structuredClone(b); cur(sb, { VIN: 3, LAST: 1 }); const sj = say(sb, 'U1.strom'), sw = structuredClone(sj); cur(sw, { VIN: 1, LAST: 3 }); ok(guidedState(sj).done.length === 1 && stale(sw) === 1, 'Ströme zweier Netze getauscht: Stromfrage wieder offen')
}
console.log('Urteil über Lücken')
{
  const lcsc = (x: Board, l: Record<string, string>) => { const y = structuredClone(x); for (const [r, c] of Object.entries(l)) y.footprints.find(f => f.ref === r)!.props['LCSC Part'] = c; return y }
  const b = lcsc(setNetVoltageTool(mk('10k', [['Q9', 'FET-X', 'SOT-23', '1/G:EN 2/S:GND 3/D:VIN'], ['Q8', 'FET-Y', 'SOT-23', '1/G:EN 2/S:GND 3/D:VIN']]), { net: 'VIN', volts: 24 }).board, { Q9: 'C900001', Q8: 'C900002' }), gap = guidedBlocks(b).flatMap(x => x.points).find(p => p.id === 'U1.luecken')!
  const learn = (code: string) => learnCatalog([{ code, category: 'MOSFETs', descr: '60V 20A 10mΩ@10V N-Channel MOSFETs' }])
  const j = judge(b, [{ id: gap.id, verdict: 'in Ordnung', reason: 'jede Lücke im Datenblatt nachgesehen', source: 'Datenblatt' }]); ok(/Q8, Q9/.test(gap.data.join()), 'zwei Lücken: ' + gap.data.find(x => /Q8/.test(x)))
  learn('C900001'); const more = structuredClone(j), k = guidedBlocks(more).flatMap(x => x.points).find(p => p.id === gap.id)!; ok(k.data.join() !== gap.data.join() && guidedState(more).done.length === 1 && guidedState(loadProject(saveProject(j))).done.length === 1, 'der Katalog schließt eine Lücke: Das Urteil gilt weiter, auch nach Speichern und Öffnen')
  const late = judge(more, [{ id: gap.id, verdict: 'in Ordnung', reason: 'jede Lücke im Datenblatt nachgesehen', source: 'Datenblatt' }]); forgetCatalog(); ok(guidedState(structuredClone(late)).stale.length === 1, 'eine neue Lücke öffnet die Frage wieder')
}
console.log('Urteil und Freigabe')
{
  const b = mk(), bad = judge(b, [{ id: 'U1.typ', verdict: 'Fehler', reason: 'XY9000 invertiert, gebraucht wird der XY9001', source: 'Datenblatt S. 3' }], 'Testmodell'), r0 = boardRelease(b), r1 = boardRelease(bad)
  ok(r0.notChecked.some(t => /Geführter Prüfdurchgang: Noch niemand/.test(t)) && !r0.todo.some(t => /Prüfdurchgang/.test(t)) && r0.verdict === r1.verdict, 'fehlender Durchgang ist eine Lücke, keine Forderung')
  const p = r1.points.find(x => x.text.startsWith(JUDGED_BY)); ok(p?.way === 'risk' && r1.judged.length === 1 && r1.notChecked.some(t => /1 von \d+ Fragen von der KI beurteilt/.test(t)), 'Fehler der KI steht als eigener Punkt da, mit Herkunft'); ok(!designReview(bad).some(f => /XY9001/.test(f.title + f.detail)), 'nicht unter den Befunden von BoardLab')
  const t = acceptPoints(bad, [p!], 'am Muster gemessen, passt').board; ok(!boardRelease(t).todo.some(x => x.startsWith(JUDGED_BY)), 'mit Begründung hinzunehmen')
  const back = loadProject(saveProject(bad)); ok(back.judged?.length === 1 && guidedState(back).done.length === 1, 'bleibt nach Speichern und Öffnen gültig')
  const i = inputsOf(bad, b); ok(i?.judged?.length === 1 && guidedState(withInputs(b, JSON.parse(JSON.stringify(i))).board).done.length === 1, 'bleibt beim Projekt aus EasyEDA')
  const kaputt = loadProject(saveProject({ ...b, judged: [{ id: 'x' }, null, 5] as never })); ok(!kaputt.judged, 'kaputte Einträge fallen beim Laden weg')
}
console.log('Werkzeug')
{
  const b = mk(), a = guidedReview(b, {}).out as { block: string; questions: { id: string }[]; next: string }, one = guidedReview(b, { answers: a.questions.map(q => ({ id: q.id, verdict: 'nicht beurteilbar' as const, reason: 'Kein Datenblatt vorhanden' })) }), n = one.out as { block: string; saved: string[] }
  ok(a.block === 'U1' && /answers/.test(a.next), 'ohne Angaben der erste offene Block mit Anleitung'); ok(one.board?.judged?.length === a.questions.length && n.block !== 'U1', `nach den Antworten der nächste Block (${n.block})`)
  ok(/gibt es nicht. Es gibt: U1/.test(no(() => guidedReview(b, { block: 'U7' }))) && (guidedReview(b, { list: true }).out as { blocks: unknown[] }).blocks.length >= 6, 'Übersicht; unbekannter Block nennt die vorhandenen')
  ok(/^Noch \d+ offen/.test((guidedReview(b, { list: true }).out as { next: string }).next), 'Übersicht sagt, wie viele Fragen offen sind, nicht „alle beurteilt"')
  let x = b, k = 0; for (; k < 20; k++) { const o = guidedReview(x, {}).out as { questions?: { id: string }[] }; if (!o.questions) break; x = guidedReview(x, { answers: o.questions.map(q => ({ id: q.id, verdict: 'in Ordnung' as const, reason: 'im Test beurteilt', source: 'Test' })) }).board! }
  ok(guidedState(x).open.length === 0 && /Alle Fragen sind beurteilt/.test((guidedReview(x, {}).out as { next: string }).next), `bis zum Ende in ${k} Aufrufen`)
}
if (failed) { console.error(`\n${failed} Prüfungen fehlgeschlagen`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
