// Stellen, an denen Schweigen oder „in Ordnung" falsch wäre: Netzspannung hinter Schaltern, Spannungen über 60 V im Wunsch, Gate-Spannung,
// Polung fremder Bauformen, Bestätigungen vor dem Bestellen, Fortsetzen nach abgebrochenem Autorouter.
//   npx tsx tests/falschesOk.ts
import { checkRequirements, parseRequirements } from '../src/core/design/requirements'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readDemo } from '../src/core/demos'
import { divide, highVolt } from '../src/core/design/division'
import { handFor } from '../src/core/design/questions'
import { runDrc } from '../src/core/drc'
import { badNets, easeCopper } from '../src/core/easyeda/kupfer'
import { polarityOf } from '../src/core/export/assemblyPlan'
import { otherKind } from '../src/core/export/partNumber'
import { loadProject, saveProject } from '../src/core/edit/project'
import { cleanSignoff, sign, signedBy, signoffText, signStates, signSum } from '../src/core/export/signoff'
import type { Board, Footprint, Pad } from '../src/core/model'
import { deratingChecks } from '../src/core/review/derating'
import { rulesOf } from '../src/core/rules'
import { mainsChecks, mainsOf } from '../src/core/safety/mains'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { dirOf } from '../src/easyeda/stand'
import { registerEasyTools } from '../src/mcp/easyedaTools'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }

type P = [ref: string, value: string, nets: string[], o?: { lib?: string; pins?: string[]; nums?: string[] }]
/** Platine aus Teilen mit Pads in einer Reihe, jedes Teil in eigener Zeile */
function make(parts: P[]): Board {
  const b = emptyBoard('t', 120, 200), id = (n: string) => { if (!n) return 0; const i = b.nets.indexOf(n); return i > 0 ? i : b.nets.push(n) - 1 }
  b.nets = ['']
  b.footprints = parts.map(([ref, value, nets, o], k) => ({ ref, value, lib: o?.lib ?? 'x:y', at: { x: 5, y: 5 + k * 12 }, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false,
    pads: nets.map((n, i) => ({ num: o?.nums?.[i] ?? String(i + 1), ...(o?.pins?.[i] ? { pin: o.pins[i] } : {}), type: 'smd', shape: 'rect', at: { x: 5 + i * 10, y: 5 + k * 12 }, local: { x: i * 10, y: 0 }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu', 'F.Mask'], net: id(n) }) as Pad) }) as Footprint)
  return b
}
const hot = (parts: P[]) => { const b = make(parts), m = mainsOf(b); return { b, names: [...m.hot.keys()].map(i => b.nets[i]).sort().join(), of: (n: string) => m.hot.get(b.nets.indexOf(n)) } }
const J: P = ['J1', '230VAC', ['AC_L', 'AC_N']]

console.log('Spannungen über 60 V')
{
  ok(['480 V', '277 V', '72 V', '100 VAC', '1,5 kV', '400/690 V', 'Steckdose', '230-V-Relais', '230 Volt', '115 V Netzteil', '480 V Motor', 'Schuko Dose', 'Starkstrom', '1.000 V', '1 000 V', '110 kV Leitung', 'misst isoliert 1,5 kV', 'lädt Kondensator auf 2 kV', 'schaltet per MOSFET eine 100 V Last', 'Zündung über Entladung mit 5 kV', 'ESD-Schutz für 480 V Eingang'].every(highVolt), 'jede Spannung über 60 V, nicht nur die üblichen Netzspannungen')
  ok(!['24 V', '60 V', '48 VDC', '12-24 V', 'MOSFET 100 V', 'Isolation 2,5 kV', 'ESD 8 kV', 'Motor 2300 KV', '2300 KV', '100 mV', '400 Volumen', 'Elko 470 µF 100 V', '100-V-MOSFET', '3.3 V', 'Motor 110 KV', '920KV', '48\u00a0V'].some(highVolt), 'Kleinspannung, Festigkeiten und Motorkennwerte zählen nicht')
  { const l = ['110 KV', '380 KV', '300 KV Leitung', '1\u00a0000 V', '1\u202f000 V', '1 050 V', '10 000 000 V', '230\u00a0V']; ok(l.every(highVolt), 'Hochspannung in anderer Schreibweise: ' + (l.filter(x => !highVolt(x)).join(' | ') || 'erkannt')) }
  { const said = (t: string) => checkRequirements(parseRequirements(t).req).map(i => i.text).join(' '); ok(['Laderegler 1\u00a0000 V', 'Laderegler 1\u202f000 V', 'Laderegler 1 000 V'].every(t => /^1000 V:/.test(said(t))) && /^1050 V:/.test(said('Messgerät für 1 050 V')), 'Tausendertrennung mit jedem Leerzeichen: 1 050 V sind nicht 50 V') }
  { const slow = ['mosfet ' + '-'.repeat(27), 'esd ' + '1.'.repeat(14), 'mosfet ' + ' ,'.repeat(14), 'kondensator ' + 'mit '.repeat(9), 'isolation ' + '(/:'.repeat(12)].map(p => { const t0 = Date.now(); highVolt(p + 'x 100 V'); return Date.now() - t0 }); ok(Math.max(...slow) < 200, `lange Strich- und Zeichenreihen vor einer Spannung bremsen nicht (${Math.max(...slow)} ms)`) }
  ok(!['ESD-TVS-Diode 100 V', 'MOSFET mit max. 100 V', 'Kondensator 2,2 nF 100 V', 'ESD nach IEC 61000-4-2, 8 kV', 'Kondensatoren für bis 100 V'].some(highVolt), 'Festigkeiten mit Beiwerk bleiben Festigkeiten')
  { const l = ['1.000,5 V', '1 050,5 V', '1\u00a0050,5 V', "1'000 V", "1'050,5 V", '1.000.000,25 V']; ok(l.every(highVolt), 'Tausendertrennung mit Nachkommastellen: ' + (l.filter(x => !highVolt(x)).join(' | ') || 'erkannt')) }
  ok(!['12,5 V', '48.05 V', '1,05 V', '0 050,5 mV'].some(highVolt), 'Kleinspannung mit Nachkommastellen bleibt Kleinspannung')
  { const l = ['MOSFET 250 V', 'Elko 400 V', 'Isolation 250 V', 'Elko 470 µF 400 V', '400-V-MOSFET', 'IGBT mit max. 400 V'], said = (t: string) => parseRequirements(`Lüftersteuerung 24 V mit ${t}`).req.missing?.filter(m => /^Netzspannung/.test(m)) ?? []; ok(!l.some(highVolt) && !l.some(t => said(t).length), 'Nennspannung eines Teils oder einer Prüfung ist keine Netzspannung: ' + (l.filter(t => highVolt(t) || said(t).length).join(' | ') || 'erkannt')) }
  { const l = ['MOSFET schaltet 250 V', 'Kondensator für 250 V', 'X2-Kondensator 250 V', 'Varistor 250 VAC', 'Varistor 230 V', 'Elko an 400 V', 'Isolation 250 V zum Stromnetz', 'MOSFET 400 V an 230 V', 'MOSFET 400 V Last', 'Relais 250 V']; ok(l.every(highVolt), 'Netzspannung neben einem Bauteil bleibt Netzspannung: ' + (l.filter(x => !highVolt(x)).join(' | ') || 'erkannt')) }
  ok(!divide({ blocks: [] }, [{ what: '480 V', how: 'Teil suchen' }])!.add.length, 'die Aufteilung schlägt sie nie zum Ergänzen vor')
  type Plan = { division?: { add: { what: string }[]; not_possible: { what: string }[] }; blocking?: string[] }
  const plan = (text: string) => new Session().planDesign({ text } as never) as unknown as Plan
  for (const [t, what] of [['Schaltung mit ESP32 für 480 V Versorgung', '480 V'], ['ESP32 mit 100 VAC Versorgung', '100 V'], ['ESP32 mit 72 VDC Eingang', '72 V'], ['ESP32 misst Solarstring mit 1,5 kV', '1500 V'], ['ESP32 mit 24 V Eingang, misst Solarstring mit 1.000 V', '1000 V'], ['ESP32 mit 12 V, Überwachung einer 110 kV Leitung', '110'], ['ESP32 mit 12 V, misst isoliert 1,5 kV', '1500 V'], ['ESP32 mit 12 V, lädt Kondensator auf 2 kV', '2000 V'], ['ESP32 mit 12 V, schaltet per MOSFET eine 100 V Last', '100 V'], ['24 V Motorsteuerung mit Not-Aus und sicherer Trennung der Versorgung', 'Sichere Trennung'], ['12 V Motorsteuerung mit zertifizierter Sicherheitsfunktion', 'Zertifizierte'], ['24 V Motorsteuerung, zweikanalig redundant, mit Not-Aus', 'Redundante']] as const) {
    const d = plan(t).division; ok(d?.not_possible.some(x => x.what.startsWith(what)) && !d.add.some(x => x.what.startsWith(what)), `„${t}": ${what} geht nicht`)
  }
  for (const t of ['ESP32 mit 12 V Eingang und MOSFET 100 V', 'ESP32 mit 12 V und Elko 100 V', 'ESP32 mit 12 V und Isolation 2500 V', 'ESP32 mit 12 V und zertifiziertem Funkmodul', 'ESP32 mit 12 V und redundanter Datenspeicherung', 'Drohne mit ESP32 und Motoren 2300 KV']) ok(!plan(t).division?.not_possible.length && !plan(t).blocking?.some(b => /60 V/.test(b)), `„${t}" wird nicht gesperrt`)
  ok(/^Mit 4 Lagen/.test(handFor('3 Lagen')) && !/set_layers/.test(handFor('3 Lagen')) && /^Mit 2 Lagen.*count 1/.test(handFor('1 Lage')) && /count 6/.test(handFor('5 Lagen')), 'Lagenzahl: drei werden vier, nicht sechs')
  ok(plan('ESP32 mit LiFePO4-Akku').division?.add.some(x => x.what.startsWith('LiFePO4')) && !plan('ESP32 mit 12 VDC Netzteil').division, 'was von Hand geht, bleibt unter „ergänzen"')
}

console.log('Netzspannung hinter Bauteilen')
{
  ok(['SW1', 'S1', 'JP1'].every(r => hot([J, [r, '', ['AC_L', 'X']], ['J2', '', ['GND', '+3V3']]]).of('X')?.role === 'L'), 'Schalter und Lötbrücke führen den Leiter weiter')
  ok(hot([J, ['SW1', '', ['AC_L', 'LX', 'AC_N', 'NX']]]).of('NX')?.sure === true && hot([J, ['SW1', '', ['AC_L', 'A', 'B']]]).of('B')?.sure === false, 'zweipoliger Netzschalter sicher, Umschalter an einem Leiter als Verdacht')
  ok(!hot([J, ['SW1', '', ['BTN1', 'GND']]]).of('BTN1'), 'Taster in der Kleinspannung bleibt unberührt')
  const k1 = hot([J, ['K1', 'Relais', ['AC_L', 'OUT', 'SPULE', '+5V'], { pins: ['COM', 'NO', 'COIL1', 'COIL2'] }]]), k2 = hot([J, ['K1', 'Relais', ['AC_L', 'OUT', 'SPULE', '+5V'], { nums: ['11', '14', 'A1', 'A2'] }]]), k3 = hot([J, ['K1', 'Relais', ['AC_L', 'A', 'B', 'C'], { nums: ['11', '12', '13', '14'] }]])
  ok(k1.names === 'AC_L,AC_N,OUT' && k2.names === 'AC_L,AC_N,OUT', 'Relaiskontakt leitet weiter, die Spule nicht: ' + k1.names)
  ok(k3.names === 'AC_L,AC_N', 'bloße Zählung eines Gehäuses gilt nicht als Kontaktbelegung')
  const nc = 'unconnected-(K1-NC-Pad5)', sureOf = (p: P[], n: string) => hot(p).of(n)?.sure, K: P = ['K1', '', ['AC_L', 'SOFT', nc], { pins: ['COM', 'NO', 'NC'] }], N: P = ['NTC1', '', ['AC_L', 'SOFT']]
  ok(sureOf([J, K], 'SOFT') && sureOf([J, ['SW1', '', ['AC_L', 'LAMPE', nc]]], 'LAMPE'), 'freier Kontakt macht den anderen nicht unsicher')
  const W: P = ['SW1', '', ['AC_L', 'SOFT', 'X']], B: P = ['BR1', '', ['SOFT', 'AC_N', '+325V', 'NEG']]; ok([[J, W, N, B], [J, B, N, W], [J, N, W, B]].every(p => sureOf(p, 'SOFT') && sureOf(p, '+325V')), 'sicher bleibt sicher, gleich in welcher Reihenfolge die Teile stehen')
  const meld = make([J, ['SW1', '', ['AC_L', 'AC_L_SW', 'MELD', 'GND']], ['R1', '1k', ['MELD', '+3V3']]]), mm = mainsOf(meld); ok(mm.hot.get(meld.nets.indexOf('MELD'))?.sure === false && !mm.live.some(l => meld.nets[l.net] === 'GND') && !mainsChecks(meld).some(v => v.severity === 'error' && /MELD/.test(v.text)), 'Meldekontakt am Netzschalter ist eine Frage, kein Fehler')
  ok(hot([J, ['K1', '', ['AC_L', 'O1', 'O2', '+5V'], { pins: ['COM', 'NO1', 'NO2', 'COIL'] }]]).names === 'AC_L,AC_N,O1,O2' && hot([J, ['K1', '', ['AC_L', 'O1', 'S', '+5V'], { nums: ['13', '14', 'A1', 'A2'] }]]).names === 'AC_L,AC_N,O1', 'ein COM für zwei Schließer, und Kontakte 13/14')
  const br: P = ['BR1', 'MB6S', ['AC_L', 'AC_N', '+400V', 'BUS_N']], z = hot([J, br, ['R1', '0R1', ['BUS_N', 'SENSE']], ['Q1', '', ['G', 'SENSE', 'DRAIN']]])
  ok(['BUS_N', 'SENSE', 'DRAIN'].every(n => z.of(n)?.dc?.volts === 400) && !z.of('AC_L')?.dc, 'Zwischenkreisspannung gilt auch hinter Messwiderstand und Transistor, nicht auf der Wechselspannungsseite')
  const near = (gap: number) => { const b = make([J, br, ['J2', 'USB', ['GND']]]), n = (x: string) => b.nets.indexOf(x), y = 170; b.tracks = [{ layer: 'F.Cu', net: n('+400V'), w: 0.4, a: { x: 60, y }, b: { x: 80, y } }, { layer: 'F.Cu', net: n('GND'), w: 0.4, a: { x: 60, y: y + 0.4 + gap }, b: { x: 80, y: y + 0.4 + gap } }]; return mainsChecks(b).filter(v => /↔/.test(v.text)) }
  ok(near(5.5).some(v => /400 V Gleichspannung/.test(v.text)) && !near(8.1).length, 'bei 400 V zählen 8 mm, und die Meldung nennt 400 V')
  const edge = (top: number, bottom: number) => { const b = make([J, br, ['J2', 'USB', ['GND']]]), n = (x: string) => b.nets.indexOf(x), Y = Math.min(...b.outline.flat().map(p => p.y)); b.thickness = 1.6; b.tracks = [{ layer: 'F.Cu', net: n('+400V'), w: 0.4, a: { x: 60, y: Y + top + 0.2 }, b: { x: 80, y: Y + top + 0.2 } }, { layer: 'B.Cu', net: n('GND'), w: 0.4, a: { x: 60, y: Y + bottom + 0.2 }, b: { x: 80, y: Y + bottom + 0.2 } }]; return mainsChecks(b).filter(v => /Platinenkante/.test(v.text)).length }
  ok(edge(4, 1) === 1 && edge(4, 2.6) === 0, 'Weg über die Platinenkante: 6,6 mm gemeldet, 8,2 mm nicht')
}

console.log('Gate-Spannung')
{
  const lib = 'Package_TO_SOT_SMD:SOT-23', vgs = (p: P[]) => deratingChecks(make(p)).find(x => x.rule === 'derate-vgs')
  const n = (r: string) => vgs([['Q1', 'AO3400', ['G', 'GND', 'OUT'], { lib }], ['R1', '10k', ['+5V', 'K']], ['R2', '1k', ['G', '-24V']], ['R3', r, ['K', 'G']], ['U1', 'LM393', ['K', '', '', 'GND', '', '', '', '+5V']]])
  ok(n('0R')?.state === 'error' && Math.abs(n('0R')!.value! - 21.36) < 0.05 && n('100')?.state === 'error', '0 Ω vor dem Gate: Die negative Schiene zählt voll')
  ok(n('TBD')?.state === 'unknown', 'unlesbarer Gatewiderstand: nicht geprüft statt in Ordnung')
  const p = (a: string, b: string) => vgs([['Q1', 'AO3401', ['G', '+24V', 'OUT'], { lib }], ['R1', '100k', ['+24V', 'G']], ['R2', a, ['G', 'K1']], ['R3', b, ['G', 'K2']], ['Q2', 'MMBT3904', ['B1', 'GND', 'K1'], { lib }], ['Q3', 'MMBT3904', ['B2', 'GND', 'K2'], { lib }]])
  ok(p('220k', '1k')?.state === 'error' && p('1k', '220k')?.value === p('220k', '1k')?.value, 'P-Kanal: alle Wege nach unten zählen, gleich in welcher Reihenfolge')
  const more = (x: P[]) => vgs([['Q1', 'AO3401', ['G', '+24V', 'OUT'], { lib }], ['R1', '10k', ['+24V', 'G']], ['R2', '100k', ['G', 'GND']], ...x])?.state
  ok(more([]) === 'ok' && [[['R3', '1k', ['G', 'M']], ['R4', '1k', ['M', 'K']], ['Q2', 'MMBT3904', ['B', 'GND', 'K'], { lib }]], [['D1', '1N4148', ['K', 'G']], ['Q2', 'MMBT3904', ['B', 'GND', 'K'], { lib }]], [['R3', '1k', ['G', 'EXT']], ['J2', '', ['EXT', 'GND']]]].every(x => more(x as P[]) === 'unknown'), 'P-Kanal: Hängt noch etwas Unbekanntes am Gate, heißt es nicht geprüft')
  ok(p('TBD', '220k')?.state === 'unknown' && p('220k', '220k')?.state !== 'unknown', 'P-Kanal: ein unlesbarer Weg heißt nicht geprüft')
}

console.log('Polung und Bestellnummern')
{
  const pol = (ref: string, lib: string, pins?: string[]) => { const x = polarityOf(make([[ref, '', ['A', 'B'], { lib, ...(pins ? { pins } : {}) }]]).footprints[0]); return x && x !== 'unknown' ? x.mark + x.pad.num : String(x) }
  ok(['LED_0603', 'Diode_SMA', 'LED_eigene:LED_0603'].every(l => pol('D1', l) === 'unknown') && pol('C1', 'CP_Elec_6.3x5.4') !== '+1', 'ähnlicher Name allein belegt keine Polung')
  ok(pol('D1', 'LED_SMD:LED_0603_1608Metric') === 'K1' && pol('D1', 'Diode_THT:D_DO-35') === 'K1' && pol('C1', 'Capacitor_SMD:CP_Elec_5x5') === '+1' && pol('D1', 'LED_0603', ['A', 'K']) === 'K2', 'KiCad-Bibliothek und Pinnamen schon')
  ok(['100nF (0-5V)', '100nF 0-10V', '100nF 0%', '100nF (0 V)', '1uF 0…5V'].every(v => otherKind('C1', v, 'R1', '0R')), 'Spannungsbereich am Kondensator ist keine 0-Ω-Brücke')
  ok(['0', '0R', '0-Ohm', '0 Ω 1%', 'Jumper 0', '0 1/8W'].every(v => !otherKind('C1', v, 'R1', '0R')), 'eine wirkliche 0-Ω-Brücke schon')
}

console.log('Bohrungen zu dicht')
{
  // Raster aus Vias; nur zwei liegen zu dicht, weiter außen liegen andere spiegelbildlich dazu
  const b = make([]), via = (x: number, y: number, n: string) => ({ at: { x, y }, d: 0.45, drill: 0.3, net: b.nets.push(n) - 1 }) as Board['vias'][number]
  b.vias = [via(50, 50, 'A'), via(50.4, 50, 'B'), via(48, 50, 'C'), via(52.4, 50, 'D'), via(50.2, 48, 'E'), via(50.2, 52, 'F')]
  const l = badNets(b).sort().join(); ok(l === 'A,B', 'nur die beiden Netze an der Stelle: ' + l)
}

console.log('Rundungsreste beim Verlegen')
{
  const b = make([['R1', '10k', ['A']]]), at = b.footprints[0].pads[0].at, B = b.nets.push('B') - 1
  b.rules = { ...rulesOf(b), clearance: 0.2, trackWidth: 0.15 }
  b.tracks = [{ layer: 'F.Cu', net: B, w: 0.3, a: { x: at.x - 2, y: at.y - 0.845 }, b: { x: at.x + 2, y: at.y - 0.845 } }, { layer: 'F.Cu', net: 1, w: 0.3, a: { ...at }, b: { x: at.x, y: at.y + 5 } }]
  const w = (x: Board) => x.tracks.map(t => t.w).join(), near = (x: Board) => runDrc(x).violations.filter(v => v.kind === 'clearance').length
  ok(near(b) === 1 && w(easeCopper(b)) === '0.289,0.3' && near(easeCopper(b)) === 0, 'nur die Bahn, die zu dicht liegt, wird schmaler: ' + w(easeCopper(b)))
  ok(w(easeCopper(b, new Set([B]))) === '0.3,0.3', 'gesperrte Bahn: Die andere gibt nicht an ihrer Stelle nach')
}

async function bestaetigungen(): Promise<void> {
  console.log('Bestätigungen vor dem Bestellen')
  const T = 'Drehung in der Bestückungsvorschau ansehen: ', dir = new URL('../src/renderer/public/demos/', import.meta.url), all = await Promise.all(readdirSync(dir).filter(f => f.endsWith('.boardlab.gz')).map(f => readDemo(new Uint8Array(readFileSync(new URL(f, dir)))))), b = all.find(x => x.schematic?.symbols.length)!, s = sign(b, T + 'U1, U2', true, 1), at = (x: Board, t: string) => signStates(x, [T + t])[0]
  ok(at(s, 'U2').at === 1 && at(s, 'U1, U2').at === 1 && !at(s, 'U2, U3').at, 'kürzere Liste bleibt bestätigt, ein neues Teil nicht')
  ok(!at(sign(s, T + 'U2', false), 'U2').at, 'und lässt sich wieder abwählen')
  ok(!signStates(sign(b, T + 'U1, U2 …', true, 1), [T + 'U2'])[0].at, 'gekürzte Liste wird nicht geraten')
  const d = (pins: string[]) => ({ ...b, footprints: [...b.footprints, make([['D99', '1N4148', ['', ''], { pins }]]).footprints[0]] })
  ok(signSum(d(['A', 'K'])) !== signSum(d(['K', 'A'])), 'vertauschte Kathode öffnet die Haken')
  const y = b.schematic?.symbols[0]; ok(y && signSum(b) !== signSum({ ...b, schematic: { ...b.schematic!, symbols: [{ ...y, value: y.value + 'x' }, ...b.schematic!.symbols.slice(1)] } }), 'geänderter Schaltplan auch')
  ok(all.length && all.every(x => signSum(loadProject(saveProject(x))) === signSum(x)), `${all.length} Beispielplatinen: Prüfsumme bleibt über Speichern und Öffnen gleich`)
  ok([{ rules: { ...rulesOf(b), clearance: 0.31 } }, { netVolts: { X: { min: 1, nom: 1, max: 1, source: 'nutzer' as const } } }, { pairTargets: { X: { ohm: 77 } } }].every(o => signSum({ ...b, ...o }) !== signSum(b)), 'geänderte Regeln und Spannungen öffnen die Haken')
  const list = (x: Board) => signoffText('P', 'A', new Date(0), { verdict: 'v', states: signStates(x, ['Eins', 'Zwei']), by: x.signoff?.by, blockers: [], todo: [], notChecked: [] }), two = sign(signedBy(sign(signedBy(b, 'Anna'), 'Eins', true, 1), 'Ben'), 'Zwei', true, 2)
  ok(/Freigegeben von: Anna, Ben/.test(list(two)) && /Eins \(.*, Anna\)/.test(list(two)) && /Zwei \(.*, Ben\)/.test(list(two)), 'jeder Haken behält den Namen, unter dem er gesetzt wurde')
  ok(/Freigegeben von: Anna\r/.test(list(signedBy(sign(b, 'Eins', true, 1), 'Anna'))) && signStates(loadProject(saveProject(two)), ['Eins'])[0].by === 'Anna', 'Name nach dem Anhaken eingetragen gilt auch, und er übersteht das Speichern')
  ok(!/[\u202e\x1b]/.test(list(sign(signedBy(b, 'A\u202eB\x1b[1m'), 'Eins', true, 1))) && cleanSignoff({ items: [{ text: 'x'.repeat(9000), at: 1, sum: 's' }] })!.items[0].text.length === 2000, 'Steuerzeichen und überlange Texte kommen nicht in Freigabe.txt')
  const again = loadProject(saveProject(s)), third = loadProject(saveProject(again)); ok(at(again, 'U1, U2').at === 1 && at(third, 'U1, U2').at === 1, 'Speichern und Öffnen öffnet sie nicht')
}

async function autorouter(): Promise<void> {
  console.log('Autorouter nach der Zeitgrenze')
  const tmp = mkdtempSync(join(tmpdir(), 'bl-spaet-')), dir = join(tmp, 'M'), path = join(dir, 'M.eprj3'); mkdirSync(join(dir, 'pcb'), { recursive: true }); mkdirSync(join(dir, 'sch'))
  writeFileSync(path, JSON.stringify({ name: 'M', format: 'folder', profile: { boards: { b: { title: 'Board1', pcb: 'pc' } }, pcbs: { pc: { title: 'PCB1' } } } }))
  let tick = 0; const row = (type: string, id: string, d: object) => JSON.stringify({ type, id, ticket: ++tick }) + '||' + JSON.stringify(d) + '|', head = (docType: string, uuid: string) => JSON.stringify({ type: 'DOCHEAD' }) + '||' + JSON.stringify({ docType, uuid, client: '' }) + '|'
  const pad = (num: string, x: number) => row('PAD', 'p' + num, { layerId: 1, num, centerX: x, centerY: 0, padAngle: 0, hole: null, defaultPad: { padType: 'RECT', width: 30, height: 30, radius: 0 } })
  const part = (id: string, ref: string, x: number) => [row('COMPONENT', id, { layerId: 1, x, y: -500, angle: 0 }), row('ATTR', id + 'f', { parentId: id, key: 'Footprint', value: 'fp' }), row('ATTR', id + 'd', { parentId: id, key: 'Designator', value: ref }), ...['A', 'B'].map((n, i) => row('PAD_NET', `["PAD_NET","${id}","${i + 1}","p${i + 1}"]`, { padNet: n }))]
  writeFileSync(join(dir, 'pcb', 'PCB1.epcb2'), [head('FOOTPRINT', 'fp'), pad('1', -40), pad('2', 40), head('PCB', 'pc'), ...([[1, 'TOP'], [2, 'BOTTOM'], [11, 'OUTLINE'], [12, 'MULTI']] as const).map(([i, t]) => row('LAYER', `["LAYER",${i}]`, { layerId: i, layerType: t, use: true })), row('POLY', 'rand', { layerId: 11, width: 10, path: ['R', 0, 0, 2000, 1400, 0, 0] }), row('NET', '["NET","A"]', {}), row('NET', '["NET","B"]', {}), ...part('c1', 'R1', 500), ...part('c2', 'R2', 1000)].join('\n'))
  // Nachgestelltes EasyEDA: Der Auftrag rechnet, bis er abgebrochen wird; danach meldet es ihn als abgebrochen
  const mock = join(tmp, 'easy.mjs'); writeFileSync(mock, `import { createInterface } from 'node:readline'
import { existsSync, writeFileSync } from 'node:fs'
const off = ${JSON.stringify(join(tmp, 'aus'))}, say = (id, data) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, data }) }] } }) + '\\n')
createInterface({ input: process.stdin }).on('line', l => { const m = JSON.parse(l); if (m.method === 'initialize') return process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }) + '\\n'); if (m.method !== 'tools/call') return
  const { path, input } = m.params.arguments, c = input?.code || '', a = input?.args || {}
  if (path === 'session.list') return say(m.id, [{ sessionId: 's1', status: 'alive', headless: false, path: ${JSON.stringify(path)}, title: '' }]); if (path === 'activate') return say(m.id, true); if (path !== 'invoke') return say(m.id, {})
  if (c.includes('boards:')) return say(m.id, { boards: [{ name: 'Board1', schematic: true, pcb: true }] }); if (c.includes('edge:')) return say(m.id, { parts: [], tracks: 0, vias: 0, pours: [], inner: [], edge: [0, -1400, 2000, 0] })
  if (!c.includes('let job = A.job')) return say(m.id, { cut: 0, made: 0, tracks: 0, vias: 0 }); if (a.stop) { writeFileSync(off, ''); return say(m.id, { job: a.job, state: 'abgebrochen' }) }
  say(m.id, existsSync(off) ? { job: a.job, state: 'cancelled' } : { job: a.job || 'j1', state: 'läuft', progress: 50 }) })`)
  const was = { e: process.env.BOARDLAB_EASYEDA, h: process.env.BOARDLAB_HOME }, now = Date.now; process.env.BOARDLAB_EASYEDA = mock; process.env.BOARDLAB_HOME = join(tmp, 'heim')
  type Tool = (a: never) => Promise<Record<string, unknown>>
  const open = async () => { const t = new Map<string, Tool>(); registerEasyTools(((n: string, _d: unknown, _s: unknown, f: Tool) => { t.set(n, f) }) as never, new Session()); await t.get('easyeda_project')!({ action: 'open', path } as never); return t.get('easyeda_board')! }
  try {
    await open(); const stand = dirOf(path), file = join(stand, 'stand.json')
    for (const f of readdirSync(stand).filter(x => /^stand.*json$/.test(x)).map(x => join(stand, x))) writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), job: { id: 'j1', planes: [], pairs: [], round: 1, fast: true, at: now() - 1_300_000, since: now() - 1_300_000 } }))
    const board = await open(); let calls = 0, skip = 0
    // Die Wartezeit des Aufrufs ist fast verbraucht, wenn die Zeitgrenze greift
    Date.now = () => { if (++calls === 4) skip = 88_500; return now() + skip }
    const a = await board({ route: {} } as never); Date.now = now
    ok(/Feinschliff/.test(String(a.unfinished)) && JSON.parse(readFileSync(file, 'utf8')).job?.after === 0, 'der erste Aufruf merkt sich, dass nur noch der Feinschliff fehlt'); ok(/nach 20 Minuten abgebrochen/.test(String(a.unfinished)) && !/Verlegt ist alles/.test(String(a.unfinished)), 'und behauptet nicht, alles sei verlegt')
    const b = await board({ route: {} } as never).catch((e: Error) => ({ routing: e.message })) as Record<string, unknown>; ok(b.routing === 'abgebrochen' && Number(b.open) > 0, 'der nächste macht dort weiter, statt nach dem abgebrochenen Auftrag zu fragen: ' + b.routing)
  } finally { Date.now = now; for (const [k, v] of [['BOARDLAB_EASYEDA', was.e], ['BOARDLAB_HOME', was.h]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v; rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}
void bestaetigungen().then(autorouter).catch(e => { console.error(e); failed++ }).then(() => { console.log(failed ? `\n${failed} FEHLER` : '\nKein falsches „in Ordnung": alles in Ordnung'); process.exit(failed ? 1 : 0) })
