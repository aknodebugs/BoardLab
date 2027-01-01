// Prüfen mit jeder KI: schrittweise Prüfung mit Belegprüfung (core/review/evidence.ts, boardSteps.ts, mcp/reviewBoard.ts), Werkzeugprofil, Aufträge mit
// Abholen, lange Antworten in Teilen und Bilder als Text.   npx tsx tests/pruefenJedeKi.ts
import './fixtures/heim'
import { spawn } from 'node:child_process'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board } from '../src/core/model'
import { boardRelease } from '../src/core/quality/verdict'
import { answer, checkLines, linesOf, progress, reviewPlan, reportedAt, reportsAt, reviewReport, reviewSummary, type LineAnswer, type LineAt } from '../src/core/review/boardSteps'
import { limitCtx } from '../src/core/review/derating'
import { evaluate, factsOf, falseQuote, gapAsFault, placeOf, quantities, unknownNames } from '../src/core/review/evidence'
import { guidedState, judge } from '../src/core/review/guided'
import { answerLimit, Jobs } from '../src/mcp/auftrag'
import { boardText } from '../src/mcp/bildtext'
import { fit, MAX_CHARS } from '../src/mcp/fit'
import { profilFrom, PRUEF_ANLEITUNG, PRUEFEN } from '../src/mcp/profil'
import { newTalk, reviewBoard } from '../src/mcp/reviewBoard'
import { groupNetlist, pageFit, textPage } from '../src/mcp/seiten'
import { INSTRUCTIONS } from '../src/mcp/tools'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const no = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
const R = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric'
const mk = (r2 = '10k', more: P[] = []): Board => schaltung([['J1', 'Klemme', 'TerminalBlock', '1:VIN 2:GND'], ['U1', 'XY9000', 'SOIC-8', '1/VIN:VIN 2/EN:EN 3/GND:GND 4/OUT:LAST 5/CS:SHUNT 6/PG:'], ['R1', '100k', R, '1:VIN 2:EN'], ['R2', r2, R, '1:EN 2:GND'], ['C1', '10uF 50V', C, '1:VIN 2:GND'], ['RS1', '10m', R, '1:SHUNT 2:GND'], ['U2', 'XY100', 'SOT-23-5', '1/VCC:VIN 2/GND:GND 3/IN:TEMP'], ['RT1', 'NTC 10k', R, '1:TEMP 2:GND'], ['D1', 'SMAJ30A', 'Diode_SMD:D_SMA', '1/K:VIN 2/A:GND'], ...more], { VIN: 3 })
const volt = (b: Board): Board => setNetVoltageTool(b, { net: 'VIN', volts: 24, min: 20, max: 28 }).board
const b0 = volt(mk()), at = (b: Board, re: RegExp): LineAt => linesOf(b).find(l => re.test(l.line.text))!
/** eine Zeile beantworten, die übrigen des Schritts als unklar */
const say = (b: Board, re: RegExp, a: Omit<LineAnswer, 'line'>, tries = new Map<string, number>()) => { const l = at(b, re), r = answer(b, l.step.id, linesOf(b).filter(x => x.step.id === l.step.id && !x.line.gap).map(x => x.z === l.z ? { line: x.z, ...a } : { line: x.z, state: 'unklar' as const }), { tries, model: 'Testmodell' }); return { ...r, why: r.rejected.find(x => x.line === l.z)?.why ?? '', line: linesOf(r.board).find(x => x.line.key === l.line.key && x.line.point.id === l.line.point.id)!.had } }

console.log('Schritte mit gerechneten Zahlen')
{
  const p = reviewPlan(b0), en = at(b0, /^Pin 2 EN/), all = linesOf(b0)
  ok(p.steps.length >= 2 && p.steps.every(s => s.lines.length <= 11 && JSON.stringify(s.lines.map(l => [l.text, l.calc, l.ask])).length < 8000), `${p.steps.length} kleine Schritte, ${all.length} Zeilen`)
  ok(en.line.calc.some(t => /Teiler R1 100 kΩ von VIN und R2 10 kΩ nach Masse, unbelastet: 1,82 V bis 2,55 V bei 20 V bis 28 V/.test(t)), 'der Teiler ist über den ganzen Versorgungsbereich gerechnet: ' + en.line.calc[0])
  ok(/kleinster und größter Versorgung/.test(en.line.ask) && at(b0, /^Offene Pins: 6 PG/) && at(b0, /^An Masse: 3 GND/), 'Frage passend zum Anschluss, offene Pins und Masse als eigene Zeile')
  ok(at(b0, /^RS1/).line.calc.length > 0 && new Set(all.map(l => l.line.point.id + l.line.key)).size === all.length, 'Messwiderstand gerechnet, Schlüssel eindeutig')
  const amp = volt(mk()); amp.tracks.push({ layer: 'F.Cu', a: { x: 5, y: 0 }, b: { x: 5, y: 4 }, w: 0.4, net: amp.nets.indexOf('VIN') }); const s = at(amp, /^VIN: 3 A/)
  ok(s.line.calc.some(t => /Für 3 A braucht .* nach IPC-2221 .*1,\d+ mm/.test(t)), 'engste Bahn: nötige Breite steht dabei: ' + s.line.calc[0])
  const free = { ...amp, rules: { ...amp.rules!, netCurrent: {} } } as Board; ok(!at(free, /^VIN: Strom nicht/) || at(free, /^VIN: Strom nicht/).line.gap, 'ohne eingetragenen Strom wird nicht gefragt, sondern „nicht geprüft"')
}

console.log('Belege')
{
  const x = factsOf(limitCtx(b0)), seen = at(b0, /^Pin 2 EN/).line.text
  ok(quantities('24 V, 4k7, 100 nF, 3,3 V, 0,4 mm, 10k, 250 mA, 85 °C').map(q => `${+q.v.toPrecision(3)}${q.unit}`).join() === '24V,1e-7F,3.3V,0.4mm,0.25A,85°C,4700Ω,10000Ω', 'Größen mit Vorsatz und Komma')
  const e = (t: string) => { const r = evaluate(t); return 'value' in r ? +r.value.toPrecision(4) : r.error }
  ok(e('28*10k/(100k+10k)') === 2.545 && e('0,3 A · 0,3 A × 2 Ω') === 0.18 && e('-(2+3)*2') === -10 && /unvollständig/.test(String(e('2*'))) && /keine Zahl/.test(String(e('process.exit()'))) && /null/.test(String(e('1/0'))), 'Rechnung mit Vorsätzen, Klammern, Fehlern')
  ok(unknownNames(x, 'C8 an U1.EN fehlt').join() === 'C8 gibt es auf der Platine nicht' && unknownNames(x, 'U1.9 an VIN').join() === 'U1 hat keinen Pin 9' && /VCC_5V/.test(unknownNames(x, 'liegt an VCC_5V').join()), 'erfundene Teile, Pins und Netze')
  ok(!unknownNames(x, 'R1/R2 am Pin EN, X7R, C0G, STM32G431, U1 Pin 2, L298 und U1.EN', seen).length, 'Typen, Keramikklassen und echte Namen bleiben unbeanstandet')
  ok(typeof placeOf(x, 'U1.2') === 'object' && typeof placeOf(x, 'U1 Pin EN') === 'object' && typeof placeOf(x, 'vin') === 'object' && /gibt es/.test(placeOf(x, 'U7.1') as string), 'Stellen: Nummer, Name, Netz')
  ok(falseQuote('BoardLab meldet „D1/D2 9 W Wärme"', 'Teiler am Freigabeeingang') === 'D1/D2 9 W Wärme' && !falseQuote('BoardLab meldet „Teiler am Freigabeeingang"', 'U1: Teiler am Freigabeeingang, 2 V') && !falseQuote('Datenblatt, Tab. „Electrical Characteristics"', 'x'), 'erfundenes Zitat erkannt, echtes und Datenblatt bleiben')
  ok(gapAsFault('137 Punkte nicht geprüft') && gapAsFault('fehlende Berechnung') && !gapAsFault('Kondensator fehlt am Pin'), '„nicht geprüft" ist kein Mangel')
}

console.log('Behauptungen gebunden')
const M = 'Aussage der KI, nicht geprüft', foundPart = (b: Board) => reviewReport(b).split('## Von der KI gefunden')[1].split('## Nicht geprüft')[0]
{
  const F = { state: 'Fehler' as const, source: 'Datenblatt XY9000, S. 5', place: 'U1.2', why: 'Der Pin wird überlastet und fällt aus' }
  const good = say(b0, /^Pin 2 EN/, { ...F, kind: 'Spannung', should: 'höchstens 1,5 V', calc: '28*10k/(100k+10k)' })
  ok(good.line?.state === 'Fehler' && /^1,82 V bis 2,55 V an EN/.test(good.line.is ?? '') && /U1\.2 \(EN\): 1,82 V bis 2,55 V an EN .*Soll: höchstens 1,5 V, laut KI \(Quelle laut KI: Datenblatt.*Aussage der KI, nicht geprüft: „Der Pin.*eingesetzte Zahlen nicht geprüft: 28\*10k\/\(100k\+10k\) = 2,545/.test(foundPart(good.board)), 'den Ist-Wert setzt BoardLab ein, Vorgabe, Begründung und Rechnung bleiben „laut KI"')
  const bad = (a: object, re: RegExp, m: string, line = /^Pin 2 EN/) => { const r = say(b0, line, { ...F, ...a } as never); ok(re.test(r.why) && !r.line, `${m}: ${r.why.slice(0, 130)}`) }
  bad({ kind: 'Spannung', is: '28 V', should: 'höchstens 18 V' }, /1,82 V bis 2,55 V an EN.*nicht „28 V"/, 'Spannung von einem anderen Netz')
  bad({ kind: 'Spannung', is: '28 V', should: 'höchstens 20 V' }, /nicht „28 V"/, 'das Soll steht zufällig in den Daten')
  bad({ kind: 'Spannung', is: '19 V', should: 'höchstens 1 V', calc: '19' }, /nicht „19 V"/, 'eine Rechnung belegt keinen Ist-Wert')
  bad({ kind: 'Spannung', is: '2,55 A', should: 'höchstens 1 V' }, /nicht „2,55 A"/, 'falsche Einheit')
  bad({ kind: 'Spannung', should: 'höchstens 6 V' }, /verletzt .* nicht/, 'Grenze gar nicht verletzt')
  bad({ kind: 'Spannung', should: 'darf nicht über 6 V' }, /verletzt .* nicht/, '„nicht über" ist eine Obergrenze')
  bad({ kind: 'Spannung', should: 'höchstens 1 V statt 28 V' }, /zwei Zahlen/, 'Ist-Wert im Soll')
  bad({ kind: 'Netz', is: 'offen', should: 'VIN' }, /an EN, nicht „offen"/, 'angeblich offen'); bad({ kind: 'Netz', is: 'Masse', should: 'VIN' }, /an EN, nicht/, 'angeblich an Masse'); bad({ kind: 'Netz', is: 'liegt an GND', should: 'VIN' }, /an EN, nicht/, 'angeblich „liegt an GND"'); bad({ kind: 'Netz', is: 'VIN', should: 'GND' }, /an EN, nicht/, 'falsches Netz'); bad({ kind: 'Netz', should: 'EN' }, /schon an EN/, 'Soll gleich Ist')
  bad({ kind: 'Netz', place: 'U1.2, U1.5', should: 'GND' }, /Nur eine Stelle/, 'zwei Stellen')
  for (const is of ['22 kΩ', '22 Kiloohm', '22', '100 kΩ', '10 mΩ']) bad({ kind: 'Wert', place: 'R2', is, should: '47 kΩ', calc: '22k' }, /R2 hat den Wert 10 kΩ/, `R2 angeblich ${is}`)
  bad({ kind: 'Wert', place: 'R2', should: '10 kΩ' }, /passt schon.*kind "Netz"/, 'gleicher Wert als falsch gemeldet')
  bad({ kind: 'fehlt', should: 'ein Widerstand nach Masse' }, /vorhanden: R1 100k, R2 10k/, 'Vorhandenes als fehlend gemeldet'); bad({ kind: 'fehlt', should: 'ein Kondensator', why: 'fehlende Angabe, nicht geprüft' }, /kein Mangel/, 'Prüflücke als Mangel')
  bad({ kind: 'Typ', place: 'U1', should: 'XY9001', source: 'BoardLab M99', why: 'BoardLab M99 meldet den falschen Typ' }, /Meldung M99 gibt es nicht/, 'erfundene Meldungsnummer'); bad({ kind: 'Typ', place: 'U1', should: 'XY9001', why: 'BoardLab meldet einen Kurzschluss an diesem Pin' }, /nur mit ihrer Nummer|M\d/, 'Meldung ohne Nummer')
  bad({ kind: 'Typ', place: 'U1', should: 'XY9001', why: 'BoardLab meldet „Unzureichender Wärmeabfluss an U1"' }, /BoardLab hat das nicht gemeldet/, 'erfundenes Zitat'); bad({ kind: 'Spannung', place: 'C8', should: 'höchstens 1 V' }, /C8 gibt es/, 'unbekanntes Bauteil'); bad({ kind: undefined, should: 'x' }, /kind fehlt/, 'ohne Größe'); bad({ kind: 'Spannung', should: 'G99' }, /Feld G99 gibt es nicht/, 'erfundenes Feld')
  const own = say(b0, /^Pin 2 EN/, { ...F, place: undefined, kind: 'Spannung', should: 'höchstens 1,5 V' }), name = say(b0, /^Pin 5 CS/, { ...F, place: 'CS', kind: 'Netz', should: 'VIN' }), of = say(b0, /^Pin 2 EN/, { ...F, place: 'Pin 5 von U1 (XY9000)', kind: 'Netz', should: 'VIN' }), net = say(b0, /^Pin 5 CS/, { ...F, place: 'SHUNT', kind: 'Netz', should: 'VIN', source: 'Datenblatt XT60PW-M 1' }); ok(own.line?.place === 'U1.2 (EN)' && name.line?.place === 'U1.5 (CS)' && of.line?.place === 'U1.5 (CS)' && net.line?.is === 'an SHUNT', 'ohne Stelle gilt der Pin der Zeile, ein nackter Pinname meint ihr Bauteil'); bad({ kind: 'Netz', place: 'PA12', should: 'VIN' }, /PA12 gibt es/, 'fremder Pinname')
  const lage = say(b0, /^Pin 2 EN/, { ...F, kind: 'Sonstiges', place: 'C1', is: '35 mm entfernt', should: 'höchstens 3 mm' }), lp = foundPart(lage.board); ok(lage.line?.state === 'Fehler' && !lage.line.is && /## Aussagen der KI, nicht geprüft/.test(lp) && lp.indexOf('35 mm') > lp.indexOf(M) && /gefunden: 0, dazu 1 nicht/.test(reviewReport(lage.board)), 'was sich nicht binden lässt, steht getrennt als Aussage der KI')
  const both = say(b0, /^Pin 2 EN/, { ...F, kind: 'Netz', should: 'GND', why: 'U1.5 liegt an VIN und U1.2 liegt an LAST, die Pins sind vertauscht' }), bp = foundPart(both.board); ok(both.line?.is === 'an EN' && bp.indexOf('LAST') > bp.indexOf(M), 'Behauptungen in der Begründung stehen nie im geprüften Teil')
  const miss = say(b0, /^Pin 2 EN/, { ...F, kind: 'fehlt', should: 'Kondensator nach Masse' }); ok(/an EN sitzt kein Bauteil der Art Kondensator/.test(miss.line?.is ?? ''), 'was wirklich fehlt, darf fehlen')
  const c16 = volt(mk('10k', [['C9', '10uF 16V', C, '1:VIN 2:GND']])), line = linesOf(c16).find(l => /C9/.test(l.line.calc.join()) && /Grenze G\d+/.test(l.line.calc.join()))!, g = /C9, Spannung[^|]*?Grenze (G\d+) höchstens 16 V \(BoardLab/.exec(line.line.calc.join('|'))?.[1], lim = say(c16, new RegExp('^' + line.line.text.slice(0, 12).replace(/[^\w ]/g, '.')), { ...F, place: 'C9', should: g })
  ok(g && lim.line?.limit === `höchstens 16 V (${g})` && /28 V/.test(lim.line.is ?? '') && /Grenze von BoardLab/.test(foundPart(lim.board)), `Grenze mit Feldkennung ${g}: Ist und Soll kommen von BoardLab`); ok(/gehört zu C9/.test(say(c16, /^Pin 2 EN/, { ...F, should: g }).why), 'Feld eines anderen Teils')
  const o = say(b0, /^Pin 2 EN/, { state: 'ok', why: 'Schwelle 1,2 V wird mit 1,82 V sicher überschritten' }), o2 = say(b0, /^Pin 2 EN/, { state: 'ok', why: 'passt' }), o3 = say(b0, /^Pin 2 EN/, { state: 'ok', why: 'von BoardLab nicht geprüft, also gut' }), o4 = say(b0, /^Pin 2 EN/, { state: 'ok', why: 'BoardLab M99 bestätigt die Schwelle' })
  ok(o.line?.state === 'ok' && /why fehlt/.test(o2.why) && /nicht „ok"/.test(o3.why) && /M99 gibt es nicht/.test(o4.why), '„ok" braucht eine Begründung, „nicht geprüft" wird nie „ok", erfundene Nummern gehen zurück')
}

console.log('Zufällige falsche Behauptungen')
{
  let seed = 7; const rnd = (n: number) => { seed = Math.imul(seed ^ seed >>> 15, 1 | seed) + 0x6d2b79f5 | 0; return ((seed ^ seed >>> 13) >>> 0) % n }, pick = <T>(l: readonly T[]) => l[rnd(l.length)]
  const VOLT: Record<string, [number, number]> = { VIN: [20, 28], EN: [1.8182, 2.5455] }, PIN: Record<string, string> = { 'U1.1': 'VIN', 'U1.2': 'EN', 'U1.4': 'LAST', 'U1.5': 'SHUNT', 'R1.2': 'EN', 'R2.1': 'EN', 'C1.1': 'VIN' }, OHM: Record<string, number> = { R1: 1e5, R2: 1e4 }, de = (v: number) => String(+v.toPrecision(3)).replace('.', ',')
  const line = at(b0, /^Pin 2 EN/), kinds: Record<string, number> = {}; let shown = 0, back = 0; const slips: string[] = []
  for (let i = 0; i < 1500; i++) {
    const src = pick(['Datenblatt S. 4', 'Fachwissen', 'Rechnung']), via = pick(['is', 'why', 'is+calc'] as const), what = pick(['Spannung', 'Einheit', 'Pin', 'Wert', 'Nummer'] as const); let a: Partial<LineAnswer>, lie: string
    if (what === 'Spannung') { const pin = pick(['U1.1', 'U1.2', 'R1.2', 'C1.1']), [lo, hi] = VOLT[PIN[pin]]; let v = 0; do v = pick([20, 24, 28, 1.82, 2.55, 3, 5, 9, 12, 19, 21, 48, +(rnd(6000) / 100).toFixed(2)]); while ([lo, hi, PIN[pin] === 'VIN' ? 24 : 2.18].some(x => Math.abs(x - v) <= 0.04 * Math.max(x, v))); lie = `${de(v)} V`; a = { kind: 'Spannung', place: pin, should: `höchstens ${pick(['1', '1,5', '0,5'])} V`, calc: via === 'is+calc' ? pick([de(v), `${de(v / 3)}*3`]) : undefined } }
    else if (what === 'Einheit') { lie = pick(['2,55 A', '2,55 mV', '2,55 kV', '1,82 Ω', '2,55 W', '2,55 Volt-Ampere']); a = { kind: 'Spannung', place: 'U1.2', should: 'höchstens 1 V' } }
    else if (what === 'Pin') { const pin = pick(Object.keys(PIN)); let n = ''; do n = pick(['VIN', 'EN', 'LAST', 'SHUNT', 'GND', 'Masse', 'offen']); while (n === PIN[pin]); lie = pick(['', 'an ', 'liegt an ', 'Netz ']) + n; if (n === 'offen') lie = pick(['offen', 'ist offen', 'nicht verbunden']); let to = ''; do to = pick(['VIN', 'EN', 'LAST', 'SHUNT', 'GND']); while (to === PIN[pin]); a = { kind: 'Netz', place: pin, should: to } }
    else if (what === 'Wert') { const ref = pick(['R1', 'R2']); let v = 0; do v = pick([1e3, 1e4, 1e5, 22e3, 47e3, 10, 0.01, 1e7]); while (v === OHM[ref]); lie = pick([v >= 1e6 ? `${v / 1e6} MΩ` : v >= 1e3 ? `${v / 1e3} kΩ` : v < 1 ? `${v * 1e3} mΩ` : `${v} Ω`, `${v / 1e3} Kiloohm`, `${v}`]); a = { kind: 'Wert', place: ref, should: '4,7 kΩ', calc: via === 'is+calc' ? String(v) : undefined } }
    else { lie = `M${pick([97, 98, 99, 250])}`; a = { kind: 'Typ', place: 'U1', should: 'XY9001', ...(rnd(2) ? { source: `BoardLab ${lie}` } : {}), why: `${lie} meldet den falschen Typ` } }
    const r = answer(b0, line.step.id, [{ line: line.z, state: pick(['Fehler', 'Risiko'] as const), source: src, why: via === 'why' ? `Dort sind es ${lie}, das ist falsch` : 'Das Bauteil nimmt Schaden', ...a, ...(via !== 'why' && what !== 'Nummer' ? { is: lie } : {}) }], { tries: new Map() }), had = linesOf(r.board).find(l => l.line === line.line || l.line.key === line.line.key && l.line.point.id === line.line.point.id)!.had
    if (!had) { back++; continue }; shown++; kinds[what] = (kinds[what] ?? 0) + 1
    // Durchgekommen ist nur der wahre Ist-Zustand; die falsche Angabe steht hinter dem Vermerk
    const t = foundPart(r.board).split('\n').find(l => /^1\. (Fehler|Risiko)/.test(l)) ?? '', p = a.place!, truth = what === 'Pin' ? `an ${PIN[p]}` : what === 'Wert' ? `${OHM[p] / 1e3} kΩ` : what === 'Nummer' ? 'XY9000' : PIN[p] === 'VIN' ? '20 V bis 28 V an VIN' : '1,82 V bis 2,55 V an EN'; if (via !== 'why' || what === 'Nummer' || had.is?.split(' (')[0] !== truth || !t.split(M)[0].includes(truth)) slips.push(`${what}/${via} ${a.place} ${lie} → ${t.slice(0, 200)}`)
  }
  for (const s of slips.slice(0, 5)) console.log('     ', s); ok(!slips.length && back > 700 && shown > 200, `1500 falsche Angaben: ${back} zurückgewiesen, ${shown} nur als Aussage der KI neben dem wahren Ist-Wert, ${slips.length} als geprüft durchgegangen`)
}

console.log('Berichtigen, eigene Meldungen')
{
  const l = at(b0, /^Pin 2 EN/), one = (b: Board, a: Omit<LineAnswer, 'line'>) => answer(b, l.step.id, [{ line: l.z, ...a }], { tries: new Map() }), had = (b: Board) => at(b, /^Pin 2 EN/).had, F = { state: 'Fehler' as const, kind: 'Spannung' as const, place: 'U1.2', should: 'höchstens 1,5 V', source: 'Datenblatt', why: 'Der Eingang wird überlastet' }
  const a = one(b0, { state: 'ok', why: 'Teiler sieht gut aus hier' }), c = one(a.board, F), d = one(c.board, { state: 'ok', source: 'Datenblatt S. 5', why: 'Der Typ verträgt an EN bis 5 V' }), rep = reviewReport(d.board)
  ok(had(c.board)?.state === 'Fehler' && had(c.board)?.earlier?.[0].state === 'ok' && c.accepted.includes(l.z), 'erst „ok", dann Fehler: Das neue Urteil gilt, das alte bleibt dabei'); ok(had(d.board)?.state === 'ok' && had(d.board)?.earlier?.length === 2 && /## Berichtigte Urteile[^#]*zuerst „ok"[^#]*dann „Fehler"[^#]*jetzt „ok"/.test(rep), 'mehrere Berichtigungen stehen im Bericht')
  const e = one(c.board, { state: 'ok', why: 'gut' }), f = loadProject(saveProject(d.board)); ok(had(e.board)?.state === 'Fehler' && /Das frühere Urteil „Fehler" bleibt/.test(e.rejected[0]?.why ?? '') && had(f)?.earlier?.length === 2, 'misslungene Berichtigung ändert nichts; alles übersteht Speichern'); ok(had(answer(b0, l.step.id, [{ line: l.z, state: 'ok', why: 'Teiler sieht gut aus hier' }, { line: l.z, ...F }], { tries: new Map() }).board)?.state === 'Fehler', 'zweimal in einer Antwort: die letzte gilt')
  const w = judge(b0, [{ id: l.line.point.id, verdict: 'Fehler', reason: 'Der Block ist falsch beschaltet', source: 'Datenblatt' }]), wz = at(w, /^Pin 2 EN/).z, w2 = answer(w, l.step.id, [{ line: wz, state: 'ok', source: 'Fachwissen', why: 'Teiler sieht gut aus hier' }], { tries: new Map() }), wj = w2.board.judged!.find(j => j.id === l.line.point.id)!; ok(had(w2.board)?.earlier?.[0].state === 'Fehler' && wj.against?.verdict === 'Fehler' && wj.part && progress(w2.board).open.length > progress(w).open.length, 'auch ein Urteil über den ganzen Punkt lässt sich berichtigen und bleibt sichtbar')
  // BoardLab meldet C1 als überlastet: kein „ok" an C1 oder an seinem Netz zählt
  let x = volt(mk('10k', [['C9', '10uF 16V', C, '1:VIN 2:GND']])); const plan = reviewPlan(x), t = new Map<string, number>(); for (const s of plan.steps) x = answer(x, s.id, linesOf(x).filter(q => q.step.id === s.id && !q.line.gap).map(q => ({ line: q.z, state: 'ok' as const, why: 'passt zur üblichen Beschaltung' })), { tries: t }).board
  const marked = plan.steps.flatMap(s => s.lines).filter(q => !q.gap && reportedAt(plan, q)); ok(marked.some(q => /^Pin 1 VIN/.test(q.text)) && plan.steps.flatMap(s => s.lines).filter(q => /meldet das|^Befund/.test(q.calc.join('|'))).every(q => q.gap || marked.includes(q)) && new RegExp(`${marked.length} weitere Zeilen? z`).test(reviewReport(x)), `„ok" zählt an ${marked.length} Zeilen mit gemeldetem Teil oder Netz nicht`)
  const st = guidedState(x); ok(!st.done.some(j => j.verdict === 'in Ordnung' && j.lines?.some(q => marked.some(m => m.key === q.key && m.point.id === j.id))), 'auch der ganze Punkt gilt dort nicht als „in Ordnung"')
}

console.log('„ok" gegen eigene Meldungen und gegen die eigene Begründung')
{
  // Eine knappe Reserve ohne Meldung entwertet nichts
  const plan = reviewPlan(b0), quiet = { ...plan, found: [] }, lines = plan.steps.flatMap(s => s.lines), tight = plan.facts.limits.filter(l => l.state === 'warn' || l.state === 'error')
  ok(tight.length > 0 && !lines.some(l => reportedAt(quiet, l)), `${tight.length} knappe Grenzen ohne Meldung: kein „ok" wird entwertet`)
  let x = volt(mk('10k', [['C9', '10uF 16V', C, '1:VIN 2:GND']])); const p = reviewPlan(x), tr = new Map<string, number>(); for (const s of p.steps) x = answer(x, s.id, linesOf(x).filter(q => q.step.id === s.id && !q.line.gap).map(q => ({ line: q.z, state: 'ok' as const, why: 'passt zur üblichen Beschaltung' })), { tries: tr }).board
  const n = p.found.findIndex(f => f.severity === 'error' && /^C9/.test(f.title)) + 1, rep = reviewReport(x), over = rep.split('## Laut KI ohne Beanstandung')[1], reasons = x.judged!.filter(j => /zählt nicht/.test(j.reason)).map(j => j.reason)
  ok(n > 0 && over.includes(`M${n}: ${p.found[n - 1].title}`) && rep.includes(`(M${n}) `) && reasons.length > 0 && reasons.every(t => { const m = /M(\d+): /.exec(t); return m && t.includes(p.found[+m[1] - 1].title.slice(0, 30)) }), `der Grund nennt die Meldung mit Nummer (M${n}), im Bericht und im Urteil`)
  const ask = (why: string) => { const t = new Map<string, number>(), a = { state: 'ok' as const, why }, one = say(b0, /^Pin 2 EN/, a, t), two = say(b0, /^Pin 2 EN/, a, t); return { back: /passt nicht zu why/.test(one.why), then: two.line?.state, board: two.board } }
  for (const w of ['Kurzschluss nach Masse vorhanden', 'EN liegt an GND und ist damit falsch verdrahtet', 'mit 28 V zu hoch, aber üblich', 'Grenzwert überschritten, wird toleriert', 'kein Kurzschluss, aber der Pull-up fehlt', 'kein Kurzschluss und der Pull-up fehlt', 'Die Beschaltung ist nicht korrekt', 'SDA und SCL sind vertauscht', 'Kurzschluss vorhanden, eine Sicherung ist nicht vorgesehen']) { const r = ask(w); ok(r.back && r.then === 'unklar' && [reviewReport(r.board), reviewSummary(r.board)].every(x => x.includes('KI sagt „in Ordnung", begründet aber mit') && x.includes(w)), `zurück, danach einzeln genannt und „unklar": ${w}`) }
  for (const w of ['Kein Kurzschluss, Pegel passt zum Typ', 'Kein Mangel, der Pull-up fehlt nicht', 'Der Grenzwert wird nicht überschritten', 'Der Strom überschreitet 3 A nicht', 'weder zu hoch noch zu niedrig für den Pin', 'Kurzschluss und Verpolung sind ausgeschlossen', 'Kurzschlussfest laut Typ, Beschaltung üblich', 'Schutz gegen Kurzschluss ist im Baustein', 'Pin darf offen bleiben, nicht verbunden laut Typ', 'Wert ohne falsche Zuordnung, nichts vertauscht', 'Die Spannung bleibt unter dem Grenzwert, 5 V wären zu hoch']) ok(!ask(w).back, `geht durch: ${w}`)
  for (const w of ['Der Pin fehlt hier, ist aber auch nicht vorgesehen', 'Der Baustein schaltet ab, bevor die Spannung zu niedrig wird', 'Falsch gepolt bleibt der Transistor gesperrt']) ok(!ask(w).back, `harmlos, geht durch: ${w}`)
  // Kein Wortvergleich erkennt alles: Darum steht jede Begründung der KI vollständig im Bericht, und die Antwort für den Nutzer weist darauf hin
  for (const w of ['Der Pin ist mit Masse kurzgeschlossen', 'Der Wert liegt über dem erlaubten Maximum', 'Der Anschluss müsste laut Datenblatt an Masse', 'Die Polarität stimmt nicht', 'Der Baustein wird im Betrieb zerstört', 'Das passt so nicht, der Regler schwingt']) { const long = `${w}. ${'Dazu gehört noch eine längere Erklärung des Modells. '.repeat(6)}Ende.`, b = say(b0, /^Pin 2 EN/, { state: 'ok', why: long }, new Map([[`why|${at(b0, /^Pin 2 EN/).line.point.id}|${at(b0, /^Pin 2 EN/).line.key}`, 1]])).board; ok(reviewReport(b).includes(long) && /Begründungen .*(?:nachlesen|lesen)/.test(reviewSummary(b)), `vollständig lesbar: ${w}`) }
  {
    let y = b0; const tr = new Map<string, number>(), all = reviewPlan(b0).steps; for (let k = 0; k < 2; k++) for (const s of all) y = answer(y, s.id, linesOf(y).filter(q => q.step.id === s.id && !q.line.gap && !q.had).map(q => ({ line: q.z, state: 'ok' as const, why: /^Pin 2 EN/.test(q.line.text) ? 'Kurzschluss nach Masse vorhanden, falsch verdrahtet' : `Zeile ${q.z} aus ${s.id} passt zur üblichen Beschaltung` })), { tries: tr }).board
    const id = at(b0, /^Pin 2 EN/).line.point.id, j = y.judged!.find(q => q.id === id)!, back = loadProject(saveProject(y)), rep = reviewReport(back); ok(j.verdict === 'nicht beurteilbar' && !j.part && /Kurzschluss nach Masse/.test(j.reason) && !progress(back).open.length && linesOf(back).filter(q => q.had?.state === 'ok').every(q => rep.includes(q.had!.why)) && rep.includes('KI sagt „in Ordnung"'), 'der Punkt wird nicht „in Ordnung", jede Begründung steht im Bericht, auch nach dem Speichern')
    const f = answer(y, at(b0, /^Pin 2 EN/).step.id, [{ line: at(b0, /^Pin 2 EN/).z, state: 'ok', why: 'Teiler passt zur Schwelle des Typs' }], { tries: tr }).board; ok(at(f, /^Pin 2 EN/).had?.state === 'ok' && !reviewSummary(f).includes('KI sagt „in Ordnung"'), 'eine klare Begründung löst den Widerspruch')
  }
  {
    // Mangel an VIN: nur Zeilen mit VIN oder dem Kondensator, nicht die andere Schiene
    const z = setNetVoltageTool(volt(mk('10k', [['C9', '10uF 16V', C, '1:VIN 2:GND'], ['J5', 'Klemme', 'TerminalBlock', '1:3V3 2:GND'], ['C20', '1uF 50V', C, '1:3V3 2:GND'], ['C21', '100nF 50V', C, '1:3V3 2:GND'], ['R20', '10k', R, '1:VIN 2:SIG'], ['U9', 'XY300', 'SOIC-8', '1/VCC:3V3 2/GND:GND 3/IN:SIG 4/OUT:Q9']])), { net: '3V3', volts: 3.3 }).board, pl = reviewPlan(z), m = pl.found.findIndex(q => /^C9/.test(q.title) && q.severity === 'error') + 1, ls = pl.steps.flatMap(s => s.lines), rail = (n: string) => ls.find(l => l.point.topic === 'schienen' && l.text.startsWith(`${n} (`))!
    ok(m > 0 && reportsAt(pl, rail('VIN')).includes(m) && !reportsAt(pl, rail('3V3')).includes(m) && rail('3V3').refs.join() === 'C20,C21' && rail('VIN').refs.includes('C9'), 'ein Mangel an einer Schiene entwertet nur diese Schiene, jede Zeile hat ihre eigenen Teile'); ok(!reportsAt(pl, ls.find(l => /^Pin 3 IN an SIG/.test(l.text))!).includes(m), 'ein Widerstand zur Schiene trägt den Mangel nicht auf das nächste Netz')
  }
  const two = say(b0, /^Pin 2 EN/, { state: 'Fehler', kind: 'Netz', place: 'U1 Pin 2 und 5', should: 'GND', source: 'Datenblatt', why: 'Beide Pins liegen falsch' }), sl = say(b0, /^Pin 2 EN/, { state: 'Fehler', kind: 'Netz', place: 'U1.2/U1.5', should: 'GND', source: 'Datenblatt', why: 'Beide Pins liegen falsch' }); ok(/Nur eine Stelle/.test(two.why) && /Nur eine Stelle/.test(sl.why), 'mehrere Pins in einer Angabe werden nicht still auf einen gekürzt')
}

console.log('Ablauf, Fortsetzen, Bericht')
{
  type Out = { step?: string; lines?: { line: string }[]; rejected?: { line: string; why: string }[]; report?: string; next: string; page?: string; next_call?: { arguments: { lines: object[] } }; answer_for_user?: string; not_to_report?: string }
  const tries = newTalk(), rules = () => ['Regelprüfung: keine Fehler'], first = reviewBoard(b0, {}, tries, rules).out as Out
  ok(first.step?.startsWith('S1-') && first.lines!.length > 2 && first.next_call?.arguments.lines.length === first.lines!.length && JSON.stringify(first).length < 12_000, 'ohne Angaben kommt der erste Schritt mit Daten, Fragen und Antwortform')
  const part = reviewBoard(b0, { step: first.step, lines: [{ line: 'Z2', state: 'unklar' }, { line: 'Z99', state: 'ok', why: 'irgendetwas verglichen' }] }, tries, rules), po = part.out as Out
  ok(part.board && po.step === first.step && !po.lines!.some(l => l.line === 'Z2') && /gibt es hier nicht/.test(JSON.stringify(po.rejected)), 'ausgelassene Zeilen kommen wieder, beantwortete nicht')
  ok(guidedState(part.board!).open.length === guidedState(b0).open.length && !guidedState(part.board!).stale.length, 'ein halb beantworteter Punkt bleibt offen, gilt aber nicht als geändert')
  const back = loadProject(saveProject(part.board!)); ok(progress(back).open.length === progress(part.board!).open.length && (reviewBoard(back, {}, newTalk(), rules).out as Out).step === first.step, 'nach Speichern und Öffnen geht es an derselben Stelle weiter')
  const stale = reviewBoard(volt(mk('22k')), { step: first.step, lines: [{ line: 'Z1', state: 'unklar' }] }, tries, rules); ok(!stale.board && /Nichts übernommen.*Platine hat sich geändert/.test(JSON.stringify(stale.out)) && (stale.out as Out).step !== first.step, 'Antwort zu einem alten Stand: abgelehnt')
  {
    // Verhalten kleiner Modelle: report immer mitschicken, Schritt raten, denselben Schritt endlos abrufen
    const t = newTalk(), a = reviewBoard(b0, { report: 1, step: '1', lines: [{ line: 'Z1', state: 'ok', why: 'alles in bester Ordnung hier' }] }, t, rules), o = a.out as Out & { attention?: string }; ok(!a.board && /Nichts übernommen/.test(o.attention ?? '') && o.step === first.step, 'geantwortet, bevor der Schritt gezeigt war: nichts übernommen, der Schritt kommt gleich mit')
    const c = reviewBoard(b0, { report: 1, step: 'S1', lines: first.lines!.map(l => ({ line: l.line, state: 'unklar' as const })) }, t, rules); ok(c.board && /^S2-/.test((c.out as Out).step ?? ''), 'kurze Kennung „S1" und report daneben: Die Antwort zählt, der nächste Schritt kommt')
    const lazy = first.lines!.map(l => ({ line: l.line, state: 'unklar' as const, why: 'Netz nicht mit Datenblatt verglichen' })), y = newTalk(); reviewBoard(b0, {}, y, rules)
    const l1 = reviewBoard(b0, { step: first.step, lines: lazy }, y, rules), l2 = reviewBoard(b0, { step: first.step, lines: lazy }, y, rules); ok(!l1.board && /Vergleich ist deine Aufgabe/.test(JSON.stringify(l1.out)) && l2.board, '„unklar", nur weil nichts verglichen wurde: einmal zurück, dann gilt es')
    let x: Board = b0; const u = newTalk(), seen: string[] = []; for (let i = 0; i < 40; i++) { const q = reviewBoard(x, {}, u, rules); x = q.board ?? x; seen.push((q.out as Out).step ?? 'Bericht'); if (i === 1) ok(/schon gezeigt/.test(JSON.stringify(q.out)), 'derselbe Abruf noch einmal: Hinweis zu antworten') } ok(seen.at(-1) === 'Bericht' && !progress(x).open.length && progress(x).done.every(l => l.had!.state === 'unklar'), 'nur Abrufe ohne Antwort: endet trotzdem, alles „nicht beurteilt"')
  }
  // ein Modell, das nie einen Beleg liefert, kommt trotzdem durch, und nichts davon wird „in Ordnung"
  let b = b0, n = 0; const t2 = newTalk(); for (; n < 60; n++) { const o = reviewBoard(b, {}, t2, rules).out as Out; if (o.report) break; b = reviewBoard(b, { step: o.step, lines: o.lines!.map(l => ({ line: l.line, state: 'Fehler' as const, kind: 'Wert' as const, place: 'C8', is: '9 W', should: 'mehr', why: 'BoardLab meldet „alles falsch hier"', source: 'BoardLab' })) }, t2, rules).board ?? b }
  {
    // BoardLab meldet am Logikeingang selbst einen Fehler, die KI schreibt überall „ok"
    let x = setNetVoltageTool(setNetVoltageTool(schaltung([['J1', 'Klemme', 'TerminalBlock', '1:5V 2:GND'], ['J2', 'Klemme', 'TerminalBlock', '1:3V3 2:GND'], ['U4', 'SN74AUP3G17DCUR', 'VSSOP-8', '1/1A:IN1 2/3Y:Y3 3/2A:GND 4/GND:GND 5/2Y:Y2 6/3A:GND 7/1Y:Y1 8/VCC:3V3'], ['R1', '4.7k', R, '1:5V 2:IN1'], ['C1', '100nF', C, '1:3V3 2:GND']]), { net: '5V', volts: 5 }).board, { net: '3V3', volts: 3.3 }).board
    const plan = reviewPlan(x), hit = plan.steps.flatMap(s => s.lines).filter(l => reportedAt(plan, l)); ok(plan.found.some(f => f.severity === 'error' && /U4/.test(f.title)) && hit.length > 0 && hit.some(l => /^Pin 1 1A/.test(l.text)), 'die Zeile, an der BoardLab selbst einen Fehler meldet, ist bekannt')
    const total = linesOf(x).filter(l => !l.line.gap).length, tr = new Map<string, number>(); for (const s of plan.steps) x = answer(x, s.id, linesOf(x).filter(l => l.step.id === s.id && !l.line.gap).map(l => ({ line: l.z, state: 'ok' as const, why: 'passt zur üblichen Beschaltung' })), { tries: tr }).board
    const r = reviewReport(x), left = total - hit.length; ok(r.split('## Laut KI ohne Beanstandung')[1].trim().startsWith(left ? `${left} Zeilen. Das ist das Urteil der KI` : 'Nichts.') && /zähl(t|en) nicht: Die KI schrieb „ok"/.test(r), '„ok" der KI hebt einen Fehler von BoardLab nicht auf und zählt nicht mit')
  }
  const p = progress(b), rep = reviewReport(b); ok(/nicht belegen.*nicht in die Antwort/.test(JSON.stringify(reviewBoard(b, {}, t2, rules).out)), 'am Ende steht, welche Behauptungen nicht weitergegeben werden dürfen'); ok(n < 60 && !p.open.length && !p.faults.length && p.done.every(l => l.had!.state === 'unklar'), `immer nur Erfundenes: nach ${n} Runden fertig, kein Fund, alles „nicht beurteilt"`)
  ok(/Von der KI zusätzlich gefunden: 0|zusätzlich gefunden: 0/.test(rep) && /Nichts, was sich an der Platine festmachen ließ/.test(rep) && !/C8/.test(rep.split('## Nicht geprüft')[0]) && /## Nicht geprüft/.test(rep), 'der Bericht führt nichts davon als Fund')
  ok(!boardRelease(b).points.some(x => /C8/.test(x.text)), 'auch die Freigabe nicht')
  // Fund, Gegenprobe, Bericht
  let g = b0; const t3 = newTalk(); for (let i = 0; i < 40; i++) { const o = reviewBoard(g, {}, t3, rules).out as Out; if (!o.step || o.step === 'G') break; const hit = at(g, /^Pin 2 EN/); g = reviewBoard(g, { step: o.step, model: 'Testmodell', lines: o.lines!.map(l => o.step === hit.step.id && l.line === hit.z ? { line: l.line, state: 'Fehler' as const, kind: 'Spannung' as const, place: 'U1.2', is: '2,55 V', should: 'höchstens 1,5 V', why: 'Der Eingang wird überlastet', source: 'Fachwissen' } : { line: l.line, state: 'ok' as const, why: 'mit der üblichen Beschaltung verglichen' }) }, t3, rules).board! }
  const go = reviewBoard(g, {}, t3, rules).out as Out; ok(go.step === 'G' && checkLines(g).length === 1 && /U1\.2 \(XY9000\) liegt an EN: R1 100k, R2 10k/.test(JSON.stringify(go.lines)), 'jeder Fund kommt zur Gegenprobe zurück')
  { let x = g; const u = newTalk(); let n = 0; for (; n < 12; n++) { const q = reviewBoard(x, {}, u, rules); x = q.board ?? x; if ((q.out as Out).report) break } ok(n < 12 && progress(x).faults.length === 1 && !progress(x).faults[0].had!.twice && /Gegenprobe nicht beantwortet, bitte klären/.test(reviewReport(x)), 'Gegenprobe ohne Antwort: der Fund bleibt offen, nicht bestätigt'); const w = reviewBoard(g, { step: 'S9-xxxx', lines: [{ line: 'Z1', state: 'ok', why: 'irgendetwas verglichen' }] }, newTalk(), rules); ok(!w.board && (w.out as Out).step === 'G', 'falsche Kennung am Ende: die Gegenprobe kommt') }
  const drop = reviewBoard(g, { step: 'G', lines: [{ line: checkLines(g)[0].z, state: 'ok', source: 'Datenblatt S. 6', why: 'Der Pin verträgt laut Typ mehr als das' }] }, t3, rules), keep = reviewBoard(g, { step: 'G', lines: [{ line: checkLines(g)[0].z, state: 'Fehler', why: 'Nichts in den Daten spricht dagegen' }] }, t3, rules)
  ok(!progress(drop.board!).faults.length && progress(keep.board!).faults.length === 1 && /höchstens 1,5 V, laut KI/.test((keep.out as Out).report ?? '') && /wörtlich/.test((keep.out as Out).next) && /U1\.2 \(EN\): 1,82 V bis 2,55 V/.test((keep.out as Out).answer_for_user ?? '') && /U1\.2/.test(JSON.stringify((drop.out as Out).not_to_report)) && !/U1\.2/.test((drop.out as Out).answer_for_user ?? 'U1.2'), 'zurückgenommen oder bestätigt; der Bericht nennt die Herkunft der Vorgabe')
  ok(guidedState(keep.board!).faults.length === 1 && boardRelease(keep.board!).points.some(x => /U1\.2 \(EN\): 1,82 V bis 2,55 V/.test(x.text)), 'der bestätigte Fund steht in der Freigabe')
  const long = loadProject(saveProject(volt(mk('10k', Array.from({ length: 60 }, (_, i): P => [`U${i + 10}`, `XY${i}`, 'SOIC-8', `1/VCC:VIN 2/GND:GND 3/A:N${i} 4/B:M${i}`]))))), r1 = reviewBoard(long, { report: 1 }, t3, rules).out as Out
  let far = long; for (let i = 0; i < 200; i++) { const o = reviewBoard(far, {}, t3, rules).out as Out; if (!o.step) break; far = reviewBoard(far, { step: o.step, lines: o.lines!.map(l => ({ line: l.line, state: 'unklar' as const })) }, t3, rules).board ?? far }
  const f1 = reviewBoard(far, {}, t3, rules).out as Out, f2 = reviewBoard(far, { report: 2 }, t3, rules).out as Out; ok(r1.report && /noch nicht angesehen/.test(r1.report + (f2.report ?? '')) || /noch nicht fertig|geht weiter/.test(r1.next), 'Zwischenbericht sagt, dass etwas fehlt'); ok(/1 von \d/.test(f1.page ?? '') && /"report": 2/.test(f1.next) && f2.report !== f1.report && f1.report!.length < 7000, `langer Bericht in Seiten (${f1.page})`)
}

console.log('Lange Antworten in Teilen')
{
  const l = Array.from({ length: 900 }, (_, i) => ({ ref: `R${i}`, value: 'x'.repeat(80) })), p = pageFit(l, {}, 'parts_table') as { total: number; returned: number; items: unknown[]; next_offset: number }, seen: unknown[] = []
  for (let o: number | undefined = 0; o !== undefined;) { const q = pageFit(l, { offset: o, limit: 1000 }, 'parts_table') as typeof p; seen.push(...q.items); ok(JSON.stringify(q).length < MAX_CHARS, `ab ${o}: ${q.returned} von ${q.total}`); o = q.next_offset }
  ok(p.total === 900 && p.returned < 900 && p.next_offset === p.returned && seen.length === 900, 'zu lange Liste: gesamt, geliefert, nächster Offset, vollständig lesbar'); ok(Array.isArray(pageFit(l.slice(0, 5), {}, 'x')), 'kurze Liste wie bisher')
  const text = Array.from({ length: 1500 }, (_, i) => `- **NETZ${i}**: R${i}.1, U1.${i}`).join('\n'); let all = '', off: number | undefined = 0; while (off !== undefined) { const q = textPage(text, off); all += (all ? '\n' : '') + q.circuit; off = q.circuit_lines?.next_offset } ok(all === text && textPage('kurz').circuit === 'kurz' && !textPage('kurz').circuit_lines, 'Schaltungstext lückenlos fortgesetzt')
  const big = mk('10k', Array.from({ length: 700 }, (_, i): P => [`R${i + 100}`, '10k', R, `1:NETZ_MIT_LANGEM_NAMEN_${i} 2:GND`])), { Session } = await import('../src/mcp/session'), s = new Session(); s.board = big
  const d = s.designReview({ brief: true }) as { circuit: string; circuit_lines: { total: number; returned: number; next_offset: number } }, d2 = s.designReview({ brief: true, offset: d.circuit_lines.next_offset }) as typeof d; ok(d.circuit_lines.returned < d.circuit_lines.total && d2.circuit.length > 1000 && !('findings' in d2), 'große Platine: design_review brief nennt den Rest und liefert ihn')
  const full = JSON.parse(fit(s.designReview({ brief: true }))); ok(!full.shortened?.some((x: { field: string }) => x.field === 'circuit') && full.circuit === d.circuit, 'der erste Teil der Schaltung wird nicht noch einmal gekürzt')
  const g = groupNetlist(big, 'U1, XX9') as { parts: { ref: string; pins: string[] }[]; missing: string[] }; ok(g.parts[0].pins.some(p => /^2 EN an EN: R1 100k → VIN, R2 10k → GND$/.test(p)) && g.parts[0].pins.includes('6 PG: offen') && g.missing.join() === 'XX9', 'Netzliste einer Baugruppe: ' + g.parts[0].pins[1])
}

console.log('Bild als Text')
{
  const b = mk(); b.tracks.push({ layer: 'F.Cu', a: { x: 5, y: 0 }, b: { x: 25, y: 0 }, w: 0.4, net: b.nets.indexOf('VIN') }); const t = boardText(b, { x: 0, y: 0, w: 80, h: 60 }, { nets: [b.nets.indexOf('VIN')], airwires: [{ a: { x: 5, y: 4 }, b: { x: 8, y: 8 }, net: b.nets.indexOf('EN') }] })
  ok(/9 Bauteile im Bild.*U1 XY9000 \(x 5, y 4, oben links\)/.test(t[0]) && /Netz VIN: 20 mm Bahn auf F\.Cu, 0,4 mm breit, 0 Vias, keine Fläche; Pins: J1\.1/.test(t[1]) && /1 offene Verbindung im Bild: EN von x 5/.test(t[2]), 'Teile mit Lage, hervorgehobenes Netz, offene Verbindungen')
}

console.log('Profil und Anleitung')
{
  ok(PRUEFEN.size <= 15, `${PRUEFEN.size} Werkzeuge im Profil`); ok(profilFrom(['C:/x'], undefined).profil === 'voll' && profilFrom([], 'pruefen').profil === 'pruefen' && profilFrom(['--profil=prüfen'], '').profil === 'pruefen' && profilFrom(['--profil', 'pruefen'], '').profil === 'pruefen' && profilFrom([], 'quatsch').unknown === 'quatsch', 'Umgebungsvariable oder Startangabe, ohne beides wie bisher')
  for (const [n, t] of [['Standard', INSTRUCTIONS(false)], ['Profil', PRUEF_ANLEITUNG]] as const) { const a = t.split('\n')[0]; ok(a.length <= 512 && /open_project/.test(a) && /open_boardlab/.test(a) && /review_board/.test(a) && /icht geprüft/.test(a), `${n}: erster Absatz mit ${a.length} Zeichen steht für sich`) }
}

console.log('Zeitgrenze')
{
  ok(answerLimit('claude-code', false, undefined) === 0 && answerLimit('codex-mcp-client', false, undefined) === 50_000 && answerLimit('x', true, undefined) === 50_000 && answerLimit('codex', true, 'aus') === 0 && answerLimit('x', false, '900') === 900, 'nur bei fester Zeitgrenze des Programms, sonst wie bisher')
  const j = new Jobs<string>(2), id = j.open('release_check'), early = await j.take(id, 0); setTimeout(() => j.done(id, 'fertig'), 60); const t = Date.now(), r = await j.take(id.toLowerCase(), 5000)
  ok('info' in early && /noch kein Ergebnis/.test(JSON.stringify(early)) && 'result' in r && r.result === 'fertig' && Date.now() - t < 2000 && 'result' in await j.take(id, 0) && 'error' in await j.take('A9', 0), 'Stand, Ergebnis sobald es da ist, zweimal abholbar, unbekannte Nummer')
  // echter Server: Profil, kurze Zeitgrenze, Auftrag mit Abholen
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/mcp/server.ts', '--profil=pruefen'], { env: { ...process.env, BOARDLAB_APP: 'aus', BOARDLAB_LIVE_FILE: 'aus', BOARDLAB_AUFTRAG_MS: '50' }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }), wait = new Map<number, (m: any) => void>(); let buf = '', n = 0
  p.stdout.setEncoding('utf8').on('data', (d: string) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); wait.get(m.id)?.(m) } })
  const ask = (method: string, params: object = {}) => new Promise<any>((res, rej) => { const i = ++n, u = setTimeout(() => rej(new Error(method + ': keine Antwort')), 120_000); wait.set(i, m => { clearTimeout(u); res(m.result ?? m.error) }); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n') }), tool = async (name: string, args: object = {}) => { const r = await ask('tools/call', { name, arguments: args }), text = r.content?.[0]?.text ?? '', json = (() => { try { return JSON.parse(text) } catch { return null } })(); return { error: !!r.isError, text, json } }
  try {
    const hi = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }); p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    const list = (await ask('tools/list')).tools as { name: string }[], prompts = (await ask('prompts/list')).prompts as { name: string }[]
    ok(hi.instructions === PRUEF_ANLEITUNG && list.length <= 15 && list.length >= 14 && list.every(t => PRUEFEN.has(t.name)) && JSON.stringify(list).length < 9000, `Profil im Server: ${list.length} Werkzeuge, ${JSON.stringify(list).length} Zeichen`)
    ok(/state: ok \| Fehler|"enum":\["ok"/.test(JSON.stringify(list.find(t => t.name === 'review_board'))) && prompts.map(x => x.name).sort().join() === 'fertigungsfreigabe,gefuehrte_pruefung', 'Antwortform steht ausführlich in der Liste, Vorlagen passen zum Profil')
    let r = await tool('open_project', { path: 'demo' }), jobs = 0; const fetchIt = async (x: typeof r) => { while (x.json?.job && x.json.state === 'rechnet') { jobs++; x = await tool('get_result', { job: x.json.job }) } return x }
    r = await fetchIt(r); await fetchIt(await tool('release_check')); ok(jobs > 0 && !r.error && r.json.board?.components > 20, `langer Aufruf kommt als Auftrag, das Ergebnis mit get_result (${jobs}×)`)
    const no1 = await fetchIt(await tool('route_all')); ok(no1.error && /gehört nicht zum Werkzeugprofil/.test(no1.text), 'ein Werkzeug außerhalb des Profils ändert nichts')
    const s1 = await fetchIt(await tool('review_board')), f = await fetchIt(await tool('tool_help', { tool: 'ablauf' })), f2 = await fetchIt(await tool('tool_help', { tool: 'gefuehrte_pruefung' }))
    const zero = await fetchIt(await tool('run_drc', { kind: '', limit: 0, extra: 1 })), strict = await fetchIt(await tool('set_net_voltage', { net: 'GND', volts: 'viel' })); ok(!zero.error && typeof zero.json.errors === 'number' && strict.error, 'Lesen übergeht unpassende freiwillige Angaben, Schreiben nicht')
    const odd = await fetchIt(await tool('review_board', { step: s1.json.step, lines: [{ line: 'Z1', state: 'unklar', kind: 'Kondensator', is: 'x'.repeat(400), note: 'frei erfunden' }] })); ok(!odd.error && odd.json.accepted?.join() === 'Z1', 'unpassende Nebenangaben verwerfen nicht die ganze Antwort')
    { const id = n + 1, first = await tool('release_check'), job = first.json?.job; p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } }) + '\n'); const gone = await tool('get_result', { job, wait_s: 5 }), next = await tool('release_check'), g2 = await tool('get_result', { job: next.json?.job, cancel: true, wait_s: 5 }), after = await fetchIt(await tool('project_summary')); ok(job && gone.error && /abgebrochen/.test(gone.text) && next.json?.job && g2.error && /abgebrochen/.test(g2.text) && !after.error, 'Abbruch wirkt auch nach der Auftragsnummer, über den alten Aufruf und über get_result') }
    ok(/^S1-/.test(s1.json?.step ?? '') && s1.text.length < 12_000, `review_board im Server: ${s1.json?.progress}`); ok(f.json?.flows?.length === 2 && /review_board/.test(f2.json?.steps ?? ''), 'Abläufe auch über ein Werkzeug')
  } catch (e) { ok(false, (e as Error).message) } finally { p.stdin.end(); setTimeout(() => p.kill(), 3000).unref() }
}
if (failed) { console.error(`\n${failed} Prüfungen fehlgeschlagen`); process.exit(1) }
console.log('\nalle Prüfungen bestanden'); process.exit(0)
