// Gegenprüfung vor 0.9: Sicherheitsforderungen gelten nur mit Nachweis als erfüllt; eine Freigabe trifft genau das Gezeigte, in dem Ausmaß von damals,
// und lässt sich einzeln erteilen und zurücknehmen. Dazu falsche Sperren und Fehldeutungen.   npx tsx tests/sicherheit.ts
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deviations, wishDeviations } from '../src/core/design/built'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board } from '../src/core/model'
import { covers } from '../src/core/quality/settled'
import { acceptPoints, acceptRisk, boardRelease, revokePoints } from '../src/core/quality/verdict'
import { rulesOf } from '../src/core/rules'
import { Session } from '../src/mcp/session'
import { verdictView } from '../src/renderer/src/verdictJob'
import { muster } from './golden/boards'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
type Plan = { main_missing?: { what: string; how: string }[]; coverage: { open: string[]; done: string[]; assumed: string[]; complete?: boolean }; requirements: { extras?: string[]; power: { source: string } }; open_questions: { field: string }[] }
const plan = (text: string, more: object = {}) => new Session().planDesign({ text, approval: 'decide', detail: true, ...more } as never) as unknown as Plan
const lack = (p: Plan) => (p.main_missing ?? []).map(g => g.what).join(' | ')
const WHY = 'im Test so entschieden'

console.log('1. Verlangte Stromlosigkeit ist mit einer Eingangssperre nicht erfüllt')
{
  const T = 'Förderband mit 24V Motor 1A, Start und Stopp Taster, Not-Aus Pilztaster der den Motor wirklich stromlos macht, ESP32'
  const F = [{ kind: 'motor', name: 'Förderbandmotor', count: 1, volts: 24, amps: 1 }, { kind: 'button', name: 'Start und Stopp', count: 2 }, { kind: 'estop', name: 'Not-Aus Pilztaster', count: 1 }, { kind: 'supply_in', volts: 24 }], p = plan(T, { functions: F })
  ok(/Sichere Trennung der Versorgung/.test(lack(p)) && /Sicherheitsrelais oder Schütz/.test(p.main_missing![0].how), `fehlt, mit Weg: ${lack(p)}`)
  const s = new Session(); s.buildDesign({ text: T, functions: F, approval: 'decide', route: false } as never); const r = boardRelease(s.board!)
  ok(r.blockers.some(b => /Sichere Trennung/.test(b.detail)) && r.task.state === 'offen', 'sperrt die Bestellung')
  ok(r.points.some(x => x.way === 'risk' && /Versorgung der Antriebe bleibt an/.test(x.text)), '„Versorgung der Antriebe bleibt an" steht im Urteil')
  for (const w of ['Not-Aus der die Versorgung trennt', 'Not-Aus schaltet den Motor spannungsfrei', 'Not-Aus nimmt dem Motor den Strom weg', 'Not-Aus soll den Motor sicher abschalten']) ok(/Sichere Trennung/.test(lack(plan(`Förderband mit 24V Motor 1A, ESP32, ${w}`))), w)
  const q = new Session(); q.buildDesign({ text: 'Förderband mit 24V Motor 1A, Not-Aus, ESP32', approval: 'decide', route: false } as never); const rq = boardRelease(q.board!)
  ok(!rq.blockers.some(b => /Trennung/.test(b.detail)) && rq.points.some(x => /Versorgung der Antriebe bleibt an/.test(x.text)), 'schlichter Not-Aus: keine Sperre, aber der Hinweis bleibt')
  ok(!/Trennung/.test(lack(plan('Magnetventil 24 V stromlos geschlossen mit ESP32 schalten'))) && !plan('Magnetventil 24 V stromlos geschlossen mit ESP32 schalten').coverage.open.some(o => /stromlos/i.test(o)), '„stromlos geschlossen" ist eine Bauart')
}

console.log('2. Eigenschaften mit Sicherheitsbezug nur mit Nachweis')
{
  const M = 'Förderband mit 24V Motor 1A, ESP32, zwei Eingänge, '
  for (const w of ['zertifizierter Not-Aus', 'redundanter Not-Aus', 'zweikanaliger Not-Aus', 'eigensichere Ausführung']) { const p = plan(M + w); ok(!!p.main_missing?.length, `${w}: sperrt (${lack(p)})`) }
  for (const w of ['kurzschlussfeste Ausgänge', 'wasserdichtes Gerät', 'spritzwassergeschützt', 'selbsthemmender Antrieb', 'berührungssichere Klemmen', 'Überhitzungsschutz', 'hitzebeständig', 'einbruchsicher', 'feuchtigkeitsgeschützt', 'FI Schutz', 'überlastsicher', 'isolierter CAN Bus', 'Tiefentladeschutz'])
  { const p = plan(M + w), all = [...p.coverage.done, ...p.coverage.assumed].join(' | '); ok(p.coverage.open.length > plan(M.replace(/, $/, '')).coverage.open.length && !new RegExp(w.split(' ')[0].slice(0, 9), 'i').test(all), `${w}: offen`) }
  const v = plan(M + 'verpolsicher'); ok(!v.coverage.open.some(o => /verpol/i.test(o)), 'verpolsicher: der Verpolschutz ist gebaut')
  ok(!plan('Lampe 12 V 1 A mit ESP32 schalten, Sonnenschutz').coverage.open.some(o => /Nachweis/.test(o)), 'Sonnenschutz ist keine Sicherheitseigenschaft')
}

console.log('3. Freigabe trifft genau die gezeigte Forderung')
{
  const s = new Session(); s.buildDesign({ text: 'Lüftersteuerung mit ATmega328, 12V Lüfter 4-polig, Temperatur mit NTC messen, 12V Netzteil', approval: 'decide', route: false } as never)
  const b0 = s.board!, b: Board = { ...b0, design: { ...b0.design!, want: [...b0.design!.want!, { key: 'io', id: 'encoder', n: 1 }] } }, off = (x: Board): Board => ({ ...x, nets: x.nets.map(n => /^NTC1$/.test(n) ? 'X_WEG' : n) })
  ok(wishDeviations(b)!.some(d => /Drehgeber/.test(d.text)), 'fehlender Drehgeber gemeldet')
  const a = acceptPoints(b, boardRelease(b).decide.filter(p => p.way === 'wish'), WHY).board
  ok(!wishDeviations(a)!.some(d => /Drehgeber/.test(d.text)) && wishDeviations(off(a))!.some(d => /NTC/.test(d.text)) && boardRelease(off(a)).verdict === 'nicht fertig', 'danach abgeklemmter NTC sperrt trotzdem')
  ok(a.design!.want!.length === b.design!.want!.length && deviations(a, a.design!.want!).length > 0, 'die Forderung selbst bleibt stehen')
}

console.log('4. Schlechter als beim Freigeben: wieder offen')
{
  const amps = (b: Board, net: string, a: number): Board => { const r = rulesOf(b); return { ...b, rules: { ...r, classes: [...r.classes.filter(c => !c.nets.includes(net)), { name: 'Strom', nets: [net], current: a }] } } }
  const m = muster('usbc').board, P = /^Belastungsprobe, Strom an \+3V3/, at = (b: Board, a: number) => boardRelease(amps(b, '+3V3', a)).points.filter(p => P.test(p.text)), one = amps(m, '+3V3', 1.5), t = acceptPoints(one, boardRelease(one).decide.filter(p => P.test(p.text)), WHY).board
  ok(at(m, 1.5).length === 1 && !at(t, 1.5).length, 'Strom 1,5 A hingenommen'); ok(!at(t, 1.51).length && !at(t, 1.2).length, 'gerundet anders oder besser: bleibt'); ok(at(t, 1.8).length === 1 && !boardRelease(amps(t, '+3V3', 1.8)).taken.some(x => P.test(x.text)), '1,8 A: wieder offen und nicht mehr „hingenommen"')
  const mb = muster('motor').board, n = mb.nets.indexOf('+12V'), w = (b: Board, x: number): Board => ({ ...b, tracks: b.tracks.map(q => q.net === n ? { ...q, w: x } : q), zones: b.zones.filter(z => z.net !== n) }), T = /^Leiterbahn zu schmal/
  const thin = w(amps(mb, '+12V', 5), 0.4), tb = acceptRisk(thin, WHY).board, on = (b: Board) => boardRelease(b).points.some(p => T.test(p.text))
  ok(on(thin) && !on(tb) && on(w(tb, 0.2)) && on(w(loadProject(saveProject(tb)), 0.2)), 'Bahn 0,4 mm hingenommen, 0,2 mm fragt neu, auch nach Speichern und Laden')
  ok(covers({ key: 'k', reason: 'x', marks: { a: 1 } }, 'k', { a: 1.019 }) && !covers({ key: 'k', reason: 'x', marks: { a: 1 } }, 'k', { a: 1.03 }) && !covers({ key: 'k', reason: 'x', marks: { a: 1 } }, 'k', { a: 1, b: 1 }), '2 % Schwankung zählt nicht, ein neues Netz schon')
}

console.log('5. Einzeln freigeben und zurücknehmen')
{
  const s = new Session(); s.buildDesign({ text: 'Förderband mit 24V Motor 1A, Not-Aus, ESP32', approval: 'decide', route: false } as never)
  const start = boardRelease(s.board!).decide, na = start.filter(p => /^Not-Aus/.test(p.key)); ok(na.length >= 3, `${na.length} Punkte zum Not-Aus`)
  s.acceptWarning({ action: 'accept', keys: [na[0].key.slice(0, 40)], reason: WHY })
  ok(boardRelease(s.board!).decide.length === start.length - 1 && verdictView({ board: s.board!, order: { qty: 5 } }).taken.length === 1, 'nur der eine Punkt ist hingenommen')
  const r = s.acceptWarning({ action: 'remove', keys: [na[0].key] }) as unknown as { removed: number }
  ok(r.removed === 1 && boardRelease(s.board!).decide.length === start.length && !s.board!.settled && !s.board!.design!.assumptions.some(x => x.includes(WHY)), 'zurückgenommen: wieder offen, Zeile bei den Annahmen weg')
  // Not-Aus ist Schutz: Die Sammelfreigabe „alle Risiken" nimmt ihn nicht mit, jeder Punkt braucht eine eigene Begründung
  let n = ''; try { s.acceptWarning({ action: 'accept', keys: ['risk'], reason: WHY }) } catch (x) { n = String(x) } ok(!!n && boardRelease(s.board!).decide.filter(p => /^Not-Aus/.test(p.key)).length === na.length, 'Not-Aus geht nicht in der Sammelfreigabe durch')
  let e = ''; try { s.acceptWarning({ action: 'remove', keys: ['risk'] }) } catch (x) { e = String(x) } ok(/Keine solche Freigabe/.test(e), 'nichts zurückzunehmen: Meldung')
  const h = new Session(); h.buildDesign({ text: 'Heizbett 24V 15A schalten mit MOSFET und ESP32', approval: 'decide', answers: { loadCurrent: 'bis 6,5 A' }, route: false } as never)
  const h0 = boardRelease(h.board!).decide.length; h.acceptWarning({ action: 'accept', keys: ['wish'], reason: WHY }); const h1 = boardRelease(h.board!).decide.length; h.acceptWarning({ action: 'remove', keys: ['wish'] }); ok(h1 < h0 && boardRelease(h.board!).decide.length === h0, 'alle einer Art freigeben und zurücknehmen')
  const a = acceptPoints(h.board!, boardRelease(h.board!).decide.filter(p => p.way === 'wish'), WHY).board, z = revokePoints(a, [a.settled!.find(x => !x.of)!.key]).board; ok(!z.settled && boardRelease(z).points.length === boardRelease(h.board!).points.length, 'mitentschiedene gleiche Punkte gehen mit zurück')
}

console.log('6. Falsche Sperren und Fehldeutungen')
{
  const z = plan('Zisterne: Füllstand mit Drucksensor 0-10V messen, Pumpe 24V 2A einschalten, Störung per RS485 melden, STM32, 24V Netzteil', { functions: [{ kind: 'analog', name: 'Drucksensor 0–10 V', count: 1, volts: 10 }, { kind: 'load', name: 'Pumpe', count: 1, volts: 24, amps: 2 }, { kind: 'rs485' }, { kind: 'supply_in', volts: 24 }] })
  ok(!z.main_missing && !z.coverage.open.some(o => /Füllstand|Störung/.test(o)), `Füllstand am Analogeingang ${lack(z)}`)
  const k = plan('Hühnerstall-Klappe: 12V Getriebemotor 2A auf und zu fahren, zwei Endschalter, Helligkeit mit LDR messen, ESP32, 12V Netzteil', { functions: [{ kind: 'motor', name: 'Klappenmotor', count: 1, volts: 12, amps: 2 }, { kind: 'input', name: 'Endschalter', count: 2 }, { kind: 'analog', name: 'LDR Helligkeit', count: 1 }] })
  ok(!k.main_missing && k.coverage.assumed.some(o => /LDR.*grob/.test(o)), `LDR am Analogeingang, mit Hinweis ${lack(k)}`)
  ok(!!plan('ESP32 schaltet eine 12 V Lampe, wenn es dunkel wird').main_missing, 'ohne Eingang fehlt der Lichtsensor weiter')
  ok(!/Raspberry/.test(lack(plan('Spannungswandler von 24V auf 5V 3A für einen Raspberry Pi, mit Schraubklemmen und Sicherung'))), 'Raspberry Pi als versorgtes Gerät sperrt nicht')
  const w = plan('Küchenwaage mit Wägezelle und HX711, OLED Anzeige, ein Taster für Tara, ESP32-C3 über USB-C'); ok(w.requirements.power.source !== 'battery' && !w.open_questions.some(q => q.field === 'power'), 'Wägezelle ist kein Akku')
  ok(plan('Sensor mit ESP32-C3 und einer 18650 Zelle').requirements.power.source === 'battery', 'eine Zelle bleibt ein Akku')
  for (const t of ['Aquarium: 2 Pumpen 12V 1A schalten, Wassertemperatur mit NTC 10k, OLED Anzeige, ESP32, 12V Netzteil', 'Gärschrank: Heizmatte 12V 3A schalten, Temperatur mit NTC 10k auf 28 Grad regeln, OLED, ESP32, 12V Netzteil']) { const p = plan(t); ok(!p.requirements.extras?.includes('env') && !p.coverage.open.some(o => /28 Grad/.test(o)), `kein BME280 neben dem NTC: ${t.slice(0, 11)}`) }
  ok(!!plan('Wetterstation mit OLED und ESP32, USB-C').requirements.extras?.includes('env'), 'Wetterstation behält den Klimasensor')
}
console.log('Motor über der Grenze: Weg nennt den Grund')
{
  const p = (volts: number, amps: number) => new Session().planDesign({ text: `Motorsteuerung ${volts} V ${amps} A`, functions: [{ kind: 'motor', count: 1, volts, amps }], approval: 'decide' } as never) as unknown as { main_missing?: { what: string; how: string }[] }
  const g = p(24, 2).main_missing?.find(x => /Motorausgang/.test(x.what))
  ok(!!g && /24 V und 2 A dauernd/.test(g.how) && /12-V-Motor/.test(g.how) && !/requirements/.test(g.how), `24 V, 2 A: ${g?.how}`); ok(!p(12, 2).main_missing && !p(24, 1.5).main_missing, '12 V 2 A und 24 V 1,5 A werden gebaut')
}
console.log('Not-Aus in Alltagsworten')
{
  const M = { functions: [{ kind: 'motor', count: 1, volts: 12, amps: 1 }, { kind: 'estop', count: 1 }] }, say = (x: string) => { const p = plan('Motorsteuerung 12 V 1 A mit ' + x, M); return lack(p) + ' | ' + p.coverage.open.join(' | ') }
  for (const w of ['Not-Aus Taster', 'Not-Aus Schalter', 'Not Aus Knopf']) { const s = say(w); ok(!/taster|schalter|knopf/i.test(s), `${w}: kein zweiter Bedientaster verlangt (${s})`) }
  ok(/taster|button/i.test(say('Not-Aus Taster und einem Taster zum Starten') + JSON.stringify(plan('Motorsteuerung 12 V 1 A mit Not-Aus Taster und einem Taster zum Starten', M).requirements)), 'ein echter Bedientaster daneben geht nicht unter')
  for (const w of ['Not-Aus, danach soll der Motor keinen Strom mehr bekommen', 'Not-Aus, dann muss die Spannung sicher weg sein']) { const s = say(w); ok(/Trennung der Versorgung/.test(s), `${w}: ${s}`) }
  ok(!/Trennung der Versorgung/.test(lack(plan('Lampe 12 V 1 A, nachts soll der Strom weg sein', { functions: [{ kind: 'load', count: 1, volts: 12, amps: 1 }] }))), 'ohne Not-Aus bleibt „Strom weg" ein Lastausgang')
  const d = plan('Dunkelkammer Timer mit 2 Relais 12 V', { functions: [{ kind: 'relay', count: 2 }] }); ok(!/Licht|Dunkel/i.test(lack(d) + d.coverage.open.join()), `Dunkelkammer verlangt keinen Lichtsensor (${lack(d)} | ${d.coverage.open.join()})`)
}
console.log(fails ? `${fails} Fehler` : 'sicherheit: alles bestanden'); process.exit(fails ? 1 : 0)
