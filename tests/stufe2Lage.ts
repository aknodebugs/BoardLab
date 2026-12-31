// Regeln am Kupfer: Messabgriff am Messwiderstand, Platz des Temperaturfühlers, Engstelle zwischen Leistungsteilen, Trennstrecke, Breite der HF-Leitung.
//   npx tsx tests/stufe2Lage.ts
import { lineZ } from '../src/core/calc/impedance'
import { rulesOf } from '../src/core/rules'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { limitCtx } from '../src/core/review/derating'
import { bottleneck } from '../src/core/current/bottleneck'
import { kelvin } from '../src/core/quality/kelvin'
import { k0, sensorPlace } from '../src/core/quality/sensorPlace'
import { isoGap } from '../src/core/review/isoGap'
import { rfPath } from '../src/core/review/rfPath'
import { Bench } from './fixtures/bench'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
type Out = ReturnType<Bench['run']>
const found = (o: Out, re: RegExp, m: string) => ok(o.hits.some(h => re.test(h)), `${m}: ${o.hits.find(h => re.test(h)) ?? `nichts (${o.hits.join(' | ') || o.open.join(' | ')})`}`)
const quiet = (o: Out, m: string) => ok(!o.hits.length, `still, ${m}${o.hits.length ? `: ${o.hits.join(' | ')}` : ''}`)
/** Dritter Ausgang: kein Befund, aber mit Grund unter „nicht geprüft" */
const dark = (o: Out, re: RegExp, m: string) => ok(!o.hits.length && o.open.some(h => re.test(h)), `offen, ${m}: ${o.hits.join(' | ') || (o.open.find(h => re.test(h)) ?? (o.open.length ? `anderer Grund: ${o.open.join(' | ')}` : 'nichts, auch nicht offen')).slice(0, 190)}`)
const clean = (o: Out, m: string) => ok(!o.hits.length && !o.open.length, `in Ordnung, ${m}${o.hits.length + o.open.length ? `: ${[...o.hits, ...o.open].join(' | ')}` : ''}`)
learnCatalog([{ code: 'C910001', descr: '24A 2P 7.62mm Screw Terminal Blocks', category: 'Screw Terminal Blocks' }, { code: 'C910002', descr: '60V 100A 3mΩ@10V N-channel MOSFETs', category: 'MOSFETs' }])

console.log('--- Messabgriff')
// Laststrom von Q1 über RS1 (1 mΩ) nach Masse; der Messverstärker sitzt rechts. tap = Stelle, an der die Messleitung ansetzt
const shunt = (tap: [number, number], ohm = '1mΩ', ic = 'INA180A1', src = 'Q1', type = 'BSC028N06NS') => new Bench()
  .part(src, type, 'TDSON-8', 20, 30, [['1', 'S', 'SH', 0, 0, 4, 5], ['4', 'G', 'G', 0, -4, 0.6, 0.6], ['5', 'D', 'VM', 0, 6, 4, 4]])
  .part('RS1', ohm, 'R_2512', 38, 30, [['1', '', 'SH', -3, 0, 1.5, 3], ['2', '', 'GND', 3, 0, 1.5, 3]]).part('J1', 'Klemme', 'TB', 60, 30, [['1', '', 'GND', 0, 0, 4, 4], ['2', '', 'VM', 0, 8, 4, 4]])
  .part('U1', ic, 'SOT-23-5', 38, 12, [['1', 'OUT', 'MESS', -1, -1.3, 0.6, 1], ['2', 'GND', 'GND', 0, -1.3, 0.6, 1], ['3', 'IN+', 'SH', -1, 1.3, 0.6, 1], ['4', 'IN-', 'GND', 1, 1.3, 0.6, 1]])
  .box('SH', 'F.Cu', 17, 27, 36, 33).box('GND', 'F.Cu', 40, 27, 63, 33).track('SH', 0.2, ...(tap[0] > 30 ? [[37, 13.3], [37, tap[1]], tap] : [[37, 13.3], [tap[0], 20], tap]) as [number, number][]).track('GND', 0.2, [39, 13.3], [39, 30], [41, 30])
found(shunt([21, 28]).run(kelvin), /^warn kelvin RS1/, 'Messleitung am Transistor statt am Widerstand')
quiet(shunt([35, 30]).run(kelvin), 'Messleitung am Pad des Widerstands')
quiet(shunt([35, 32.2]).run(kelvin), 'knapp daneben: 0,7 mm neben dem Pad')
quiet(shunt([21, 28], '50mΩ').run(kelvin), 'dieselbe Leitung an 50 mΩ: unter 1 % Fehler')
const kf = new Bench().part('RS1', '10mΩ', 'R_2512', 38, 30, [['1', '', 'SH', -3, 0, 1.5, 3], ['2', '', 'GND', 3, 0, 1.5, 3]]).part('Q1', 'AO3400A', 'SOT-23', 25, 30, [['1', 'G', 'G', 0, -3, 1, 1], ['2', 'S', 'SH', 0, 0, 2, 2], ['3', 'D', 'VM', 0, 3, 1, 1]]).part('J1', 'Klemme', 'TB', 60, 30, [['1', '', 'GND', 0, 0, 4, 4]])
  .part('R5', '100', 'R_0402', 35, 22, [['1', '', 'SH', 0, 0.5, 0.5, 0.5], ['2', '', 'CS', 0, -0.5, 0.5, 0.5]]).part('U1', 'UC3843', 'SOIC-8', 35, 12, [['3', 'ISENSE', 'CS', 0, 2, 0.6, 1.5], ['5', 'GND', 'GND', 3, 2, 0.6, 1.5]])
  .box('SH', 'F.Cu', 23, 28.5, 36, 31.5).box('GND', 'F.Cu', 40, 27, 63, 33).track('SH', 0.2, [35, 22.5], [35, 30]).track('CS', 0.2, [35, 21.5], [35, 14])
quiet(kf.run(kelvin), 'Abgriff über Filterwiderstand, Leitung am Pad')
const two = shunt([21, 28]); two.part('RS2', '1mΩ', 'R_2512', 38, 36, [['1', '', 'SH', -3, 0, 1.5, 3], ['2', '', 'GND', 3, 0, 1.5, 3]]); const t2 = two.run(kelvin); ok(!t2.hits.length && t2.open.some(o => /mehrere Messwiderstände/.test(o)), 'zwei parallele Messwiderstände: nicht geprüft, mit Grund')

// Woher der Laststrom kommt, ist gleich: Endstufe im Baustein, Lastwiderstand. Ist die Quelle nicht zu erkennen, heißt das nicht „in Ordnung"
found(shunt([21, 28], '1mΩ', 'INA180A1', 'U9', 'DRV8871').run(kelvin), /^warn kelvin RS1/, 'Motortreiber als Baustein statt Transistor'); found(shunt([21, 28], '1mΩ', 'INA180A1', 'RL1', 'Lastwiderstand').run(kelvin), /^warn kelvin RS1/, 'Lastwiderstand RL1')
dark(shunt([21, 28], '1mΩ', 'INA180A1', 'Z1', 'Sonderteil').run(kelvin), /woher der Laststrom/, 'Stromquelle nicht zu erkennen'); clean(shunt([35, 30]).run(kelvin), 'Abgriff am Pad'); clean(shunt([21, 28], '150mΩ').run(kelvin), '0,15 Ω: das Kupfer fällt nicht ins Gewicht')

console.log('--- Temperaturfühler')
ok(Math.abs(k0(1) - 0.4210) < 1e-3 && Math.abs(k0(3) - 0.03474) < 1e-4, 'K0(1) = 0,4210, K0(3) = 0,0347')
const ntc = (d: number, net = 'NTC_FET') => { const t = new Bench(120, 60); t.box('GND', 'B.Cu', 0, 0, 120, 60).box('GND', 'F.Cu', 0, 40, 120, 60)
  return t.part('Q1', 'BSC028N06NS', 'TDSON-8_5x6mm', 20, 30, [['1', 'S', 'GND', -2.5, 0, 0.6, 4], ['4', 'G', 'G', -2.5, 3, 0.6, 0.6], ['5', 'D', 'PH', 1, 0, 4, 4.5]]).part('RT1', '10k NTC', 'R_0603', 20 + d, 30, [['1', '', net, -0.8, 0, 0.8, 0.8], ['2', '', 'GND', 0.8, 0, 0.8, 0.8]]).part('J1', 'Klemme', 'TB', 20, 10, [['1', '', 'PH', 0, 0, 4, 4]]) }
found(ntc(80).run(sensorPlace), /^warn sensor-place RT1/, '80 mm vom Transistor')
quiet(ntc(9).run(sensorPlace), '9 mm daneben'); quiet(ntc(12).run(sensorPlace), '12 mm daneben')
quiet(ntc(80, 'NTC_AMBIENT').run(sensorPlace), 'Fühler für die Umgebung darf weit weg sitzen'); quiet(ntc(80, 'TEMP').run(sensorPlace), 'Name sagt nicht, was er messen soll')

found(ntc(80, 'TEMP_ENDSTUFE').run(sensorPlace), /^warn sensor-place/, 'TEMP_ENDSTUFE'); found(ntc(80, 'NTC_POWER').run(sensorPlace), /^warn sensor-place/, 'NTC_POWER'); dark(ntc(80, 'TEMP_KUEHLKOERPER').run(sensorPlace), /Kühlkörper/, 'Fühler am Kühlkörper: anderer Wärmeweg')
const reg = new Bench(140, 60).box('GND', 'B.Cu', 0, 0, 140, 60); for (const [r, v, x] of [['U1', 'TPS54331D', 20], ['U2', 'STM32G431CBU6', 104]] as const) reg.part(r, v, 'SOIC-8', x, 30, r === 'U1' ? [['2', 'VIN', '+24V', -2, -1, 0.6, 1], ['7', 'GND', 'GND', 2, 1, 0.6, 1], ['8', 'PH', 'SW', 2, -1, 0.6, 1], ['5', 'VSENSE', 'FB', -2, 1, 0.6, 1]] : [['1', 'VDD', '+3V3', -2, -1, 0.6, 1], ['2', 'VSS', 'GND', 2, 1, 0.6, 1]])
found(reg.part('RT1', '10k NTC', 'R_0603', 110, 30, [['1', '', 'NTC_REGLER', -0.8, 0, 0.8, 0.8], ['2', '', 'GND', 0.8, 0, 0.8, 0.8]]).run(sensorPlace), /^warn sensor-place RT1.*U1/, 'NTC_REGLER neben dem Controller statt am Regler')

console.log('--- Engstelle')
// Klemme und Transistor in zwei Flächen, dazwischen ein Steg der Breite w
const neck = (w: number, props = true, y = 20, t = new Bench(100, 90), net = 'PH_A', n = '1') => t.part(`J${n}`, 'KF7.62-2P', 'TB', 20, y, [['1', '', net, 0, 0, 4, 4]], props ? { LCSC: 'C910001' } : {})
  .part(`Q${n}`, 'BSC028N06NS', 'TDSON-8', 60, y, [['1', 'S', 'GND', 4, 0, 1, 4], ['4', 'G', `G${n}`, 4, 3.5, 0.6, 0.6], ['5', 'D', net, 0, 0, 4, 5]], props ? { LCSC: 'C910002' } : {})
  .area(net, 'F.Cu', [14, y - 7], [38, y - 7], [38, y - w / 2], [43, y - w / 2], [43, y - 7], [63, y - 7], [63, y + 7], [43, y + 7], [43, y + w / 2], [38, y + w / 2], [38, y + 7], [14, y + 7])
found(neck(0.5).run(bottleneck), /^warn bottleneck PH_A/, 'Steg 0,5 × 5 mm zwischen Klemme (24 A) und Transistor')
quiet(neck(3).run(bottleneck), 'Steg 3 mm: trägt den Nennstrom'); quiet(neck(14).run(bottleneck), 'volle Fläche'); dark(neck(14, false).run(bottleneck), /PH_A trägt etwa 23 A/, '14 mm breite Fläche, Strom nicht eingetragen: offen mit der gerechneten Zahl (IPC-2221: 22 A)')
dark(neck(0.5, false).run(bottleneck), /Strom nicht bekannt: PH_A trägt etwa 4,9 A/, 'Nennströme unbekannt: gerechnet, aber ohne Vergleich')
// Langes, breites Kupfer kühlt über seine Fläche: Dieselbe Rechnung wie die Breitenprüfung (IPC-2221) gibt dort den höheren Strom
const strip = (w: number, len: number, amps: number) => { const y = 20, x1 = 38 + len, t = new Bench(160, 60).part('J1', 'KF7.62-2P', 'TB', 20, y, [['1', '', 'PH_A', 0, 0, 4, 4]]).part('Q1', 'BSC028N06NS', 'TDSON-8', x1 + 17, y, [['1', 'S', 'GND', 4, 0, 1, 4], ['4', 'G', 'G1', 4, 3.5, 0.6, 0.6], ['5', 'D', 'PH_A', 0, 0, 4, 5]])
  .area('PH_A', 'F.Cu', [14, y - 7], [38, y - 7], [38, y - w / 2], [x1, y - w / 2], [x1, y - 7], [x1 + 20, y - 7], [x1 + 20, y + 7], [x1, y + 7], [x1, y + w / 2], [38, y + w / 2], [38, y + 7], [14, y + 7]); t.b.rules = { ...rulesOf(t.b), netCurrent: { PH_A: amps } } as never; return t.run(bottleneck) }
clean(strip(2, 50, 4), '2 mm × 50 mm bei 4 A (IPC-2221: 10 K)'); clean(strip(3, 60, 5), '3 mm × 60 mm bei 5 A'); clean(strip(5, 80, 6), '5 mm × 80 mm bei 6 A'); found(strip(2, 50, 8), /^warn bottleneck PH_A.* nur 2 mm Kupfer, trägt etwa 5,\d A/, '2 mm × 50 mm bei 8 A')
const both = (a: number, b: number) => neck(b, false, 60, neck(a, false), 'PH_B', '2')
found(both(0.5, 14).run(bottleneck), /^info bottleneck PH_A/, 'ohne Nennströme: ungleich zum gleich bestückten Netz'); quiet(both(14, 10).run(bottleneck), 'zwei Phasen, fast gleich breit')
const thin = new Bench().part('J1', 'KF7.62-2P', 'TB', 20, 20, [['1', '', 'AUS', 0, 0, 4, 4]], { LCSC: 'C910001' }).part('Q1', 'AO3400A', 'SOT-23', 60, 20, [['1', 'G', 'G', 4, 0, 1, 1], ['2', 'S', 'GND', 4, 3, 1, 1], ['3', 'D', 'AUS', 0, 0, 2, 2]]).track('AUS', 0.5, [20, 20], [60, 20]).box('GND', 'B.Cu', 0, 0, 80, 60)
quiet(thin.run(bottleneck), 'große Klemme an einer dünnen Bahn: Die Klemme allein sagt nichts über den Strom')

console.log('--- Trennstrecke')
const iso = (gap: number, u = 'ISO7741', bridge?: string) => { const t = new Bench(80, 60); t.box('GND', 'F.Cu', 2, 2, 40 - gap / 2, 58).box('GND_ISO', 'F.Cu', 40 + gap / 2, 2, 78, 58).box('GND', 'B.Cu', 2, 2, 35, 58).box('GND_ISO', 'B.Cu', 45, 2, 78, 58)
  t.part('U1', u, 'SOIC-16W', 40, 30, [['1', 'VCC1', '+3V3', -4.7, -4, 2, 0.6], ['2', 'GND1', 'GND', -4.7, 0, 2, 0.6], ['3', 'INA', 'TX', -4.7, 4, 2, 0.6], ['16', 'VCC2', '3V3_ISO', 4.7, -4, 2, 0.6], ['15', 'GND2', 'GND_ISO', 4.7, 0, 2, 0.6], ['14', 'OUTA', 'TX_ISO', 4.7, 4, 2, 0.6]])
  return bridge ? t.part('R9', bridge, 'R_0805', 40, 50, [['1', '', 'GND', -1, 0, 1, 1.2], ['2', '', 'GND_ISO', 1, 0, 1, 1.2]]) : t }
found(iso(0.3).run(isoGap), /^warn iso-gap/, 'Flächen beider Massen 0,3 mm auseinander')
quiet(iso(7.4).run(isoGap), 'Trennung so breit wie der Baustein'); const mid = iso(4.2).run(isoGap); ok(!mid.hits.length && mid.open.some(o => /hängt an der Spannung/.test(o)), 'dazwischen: offen, weil die Spannung fehlt')
quiet(iso(0.3, 'ISO7741', '0').run(isoGap), 'Massen über 0 Ω verbunden: keine Trennung'); dark(iso(0.3, 'SN74LVC2G17').run(isoGap), /U1 dazwischen ist nicht als Isolator bekannt/, 'zwei Massen ohne Verbindung, unbekannter Baustein dazwischen')
found(iso(0.3, 'ISO7741', '1M').run(isoGap), /^warn iso-gap/, 'Ableitwiderstand 1 MΩ hebt die Trennung nicht auf')

for (const u of ['ISO3082', 'ISO5852S', 'CNY17-3', 'PS2501-1', 'H11L1', 'KB817']) found(iso(0.3, u).run(isoGap), /^warn iso-gap/, `${u} als Isolator erkannt`)
// Durch die Lagen: Masse der einen Seite läuft auf der Innenlage unter der anderen durch
const deep = iso(7.4); deep.b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; deep.b.thickness = 1.6; const dry = deep.run(isoGap); ok(!dry.hits.length && dry.open.some(o => /keine Überdeckung zwischen den Lagen/.test(o)), 'vier Lagen, Trennlinie überall frei'); found(deep.box('GND', 'In1.Cu', 2, 2, 78, 58).run(isoGap), /^warn iso-gap .*übereinander, nur 0,2/, 'Masse auf In1 unter der anderen Seite')
const none = iso(7.4); none.b.zones = []; const nc = none.run(isoGap); dark(nc, /noch nicht auf beiden Seiten Kupfer/, 'ohne Kupfer'); ok(!nc.open.some(o => /mindestens/.test(o)), '… und ohne ein Maß zu nennen')

console.log('--- Breite der HF-Leitung')
const hf = (w: number, len: number, d = 0.2) => { const t = new Bench(); t.b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; t.b.thickness = 1.6; for (const l of ['In1.Cu', 'In2.Cu', 'B.Cu']) t.box('GND', l, 0, 0, 80, 60); void d
  return t.part('U1', 'MAX-M10S', 'LCC-18', 10, 30, [['11', 'RF_IN', 'HF', 0, 0, 0.8, 0.8], ['12', 'GND', 'GND', 0, 2, 0.8, 0.8]]).part('J1', 'SMA', 'SMA', 10 + len, 30, [['1', 'SIG', 'HF', 0, 0, 1, 1], ['2', 'GND', 'GND', 0, 4, 2, 2]]).track('HF', w, [10, 30], [10 + len, 30]) }
found(hf(0.1, 25).run(rfPath), /^(warn|info) rf-width HF/, '0,1 mm über 25 mm'); quiet(hf(0.1, 1.5).run(rfPath), 'dieselbe Breite auf 1,5 mm: elektrisch kurz')
const ref = hf(0.35, 25).run(rfPath); ok(!ref.hits.some(h => h.startsWith('warn')), `0,35 mm: ${ref.hits.join() || 'still'}`)

// Koplanare Leitung mit Masse daneben und darunter, zwei Lagen 1,6 mm: 1,0 mm Bahn, 0,2 mm Spalt sind etwa 50 Ω, ohne Masse daneben 82 Ω
const cp = (gap?: number, right = gap) => { const t = new Bench(); t.b.thickness = 1.6; t.box('GND', 'B.Cu', 0, 0, 80, 60); if (gap) t.box('GND', 'F.Cu', 0, 0, 80, 29.5 - gap); if (right) t.box('GND', 'F.Cu', 0, 30.5 + right, 80, 60)
  return t.part('U1', 'MAX-M10S', 'LCC-18', 10, 30, [['11', 'RF_IN', 'HF', 0, 0, 0.8, 0.8], ['12', 'GND', 'GND', 0, 2, 0.8, 0.8]]).part('J1', 'SMA', 'SMA', 30, 30, [['1', 'SIG', 'HF', 0, 0, 1, 1], ['2', 'GND', 'GND', 0, 4, 2, 2]]).track('HF', 1, [10, 30], [30, 30]).run(rfPath) }
clean(cp(0.2), 'koplanar 1,0 mm mit 0,2 mm Spalt'); ok(!cp(0.15).hits.some(h => h.startsWith('warn')), 'koplanar 1,0 mm mit 0,15 mm Spalt: keine Warnung'); found(cp(), /^warn rf-width HF.*82 Ω/, 'dieselbe Bahn ohne Masse daneben'); dark(cp(0.15, 1.2), /verschieden weit/, 'Masse links und rechts verschieden weit weg')
const flat = (w: number) => lineZ({ kind: 'micro', h: 1.55, er: 4.4, t: 0.001, coplanar: 0.15 } as never, w).z; ok(Math.abs(flat(1) - 50.6) < 1, `Feldrechnung gegen die geschlossene Formel (elliptische Integrale, 50,6 Ω): ${flat(1).toFixed(1)} Ω`)

console.log('--- Ohne vollständigen Nachweis nie „in Ordnung"')
{ const bare = new Bench(); bare.b.thickness = 1.6; bare.part('U1', 'MAX-M10S', 'LCC-18', 10, 30, [['11', 'RF_IN', 'HF', 0, 0, 0.8, 0.8], ['12', 'GND', 'GND', 0, 2, 0.8, 0.8]]).part('J1', 'SMA', 'SMA', 30, 30, [['1', 'SIG', 'HF', 0, 0, 1, 1], ['2', 'GND', 'GND', 0, 4, 2, 2]]).track('HF', 2.9, [10, 30], [30, 30])
  const o = bare.run(rfPath); ok([...o.hits, ...o.open].some(h => /Masse/.test(h)), `HF-Leitung 2,9 mm ohne Masse darunter: ${[...o.hits, ...o.open].join(' | ').slice(0, 170)}`)
  // Bahnfläche 2,4 mm × 85 mm, darin 5 mm lang nur 1 mm: Der schmalste Abschnitt zählt, auch wenn er kurz ist
  const lane = (step: boolean, amps: number) => { const t = new Bench(200, 60).part('J1', 'KF', 'TB', 20, 20, [['1', '', 'PH_A', 0, 0, 4, 4]]).part('Q1', 'BSC', 'TDSON-8', 125, 20, [['1', 'S', 'GND', 9, 10, 1, 4], ['4', 'G', 'G1', 9, 15, 0.6, 0.6], ['5', 'D', 'PH_A', 0, 0, 4, 5]]).box('PH_A', 'F.Cu', 14, 13, 30, 27).box('PH_A', 'F.Cu', 114.5, 13, 135, 27)
    if (step) t.box('PH_A', 'F.Cu', 29.5, 18.8, 70, 21.2).box('PH_A', 'F.Cu', 69.5, 19.5, 75.5, 20.5).box('PH_A', 'F.Cu', 75, 18.8, 115, 21.2); else t.box('PH_A', 'F.Cu', 29.5, 18.8, 115, 21.2); t.b.rules = { ...rulesOf(t.b), netCurrent: { PH_A: amps } } as never; return t.run(bottleneck) }
  found(lane(true, 10), /^warn bottleneck PH_A/, '1-mm-Steg in einer 2,4-mm-Bahn bei 10 A'); found(lane(true, 5.8), /^warn bottleneck PH_A/, 'derselbe Steg bei 5,8 A: Die Bahn trüge sie, der Steg nicht'); clean(lane(false, 5), 'dieselbe Bahn ohne Steg bei 5 A')
  const big = new Bench(120, 60).part('J1', 'KF', 'TB', 20, 20, [['1', '', 'PH_A', 0, 0, 4, 4]]).part('Q1', 'BSC', 'TDSON-8', 80, 20, [['5', 'D', 'PH_A', 0, 0, 4, 5]]).box('PH_A', 'F.Cu', 16, 5, 84, 35); dark(big.run(bottleneck), /trägt etwa \d+ A/, 'Fläche 30 × 60 mm ohne eingetragenen Strom: Zahl statt „in Ordnung"')
  // Zwei gleiche Transistoren einer Halbbrücke leiten abwechselnd: Der untere hängt an einem 2-mm-Steg und muss den ganzen Strom allein führen. Parallel geschaltet teilen sie ihn
  const pair = (bridge: boolean) => { const t = new Bench(120, 80).part('J1', 'KF', 'TB', 20, 20, [['1', '', 'PH_A', 0, 0, 4, 4]]).part('Q1', 'BSC', 'TDSON-8', 60, 20, bridge ? [['1', 'S', 'PH_A', 0, 0, 4, 5], ['5', 'D', 'VM', 0, -9, 4, 4]] : [['5', 'D', 'PH_A', 0, 0, 4, 5], ['1', 'S', 'GND', 0, -9, 4, 4]]).part('Q2', 'BSC', 'TDSON-8', 60, 50, [['5', 'D', 'PH_A', 0, 0, 4, 5], ['1', 'S', 'GND', 0, 9, 4, 4]])
    t.box('PH_A', 'F.Cu', 14, 13, 66, 27).box('PH_A', 'F.Cu', 57, 26.5, 59, 45.5).box('PH_A', 'F.Cu', 54, 45, 66, 55); t.b.rules = { ...rulesOf(t.b), netCurrent: { PH_A: 12 } } as never; return t.run(bottleneck) }
  found(pair(true), /^warn bottleneck PH_A.*Q2/, 'Halbbrücke: Steg am unteren Transistor bei 12 A'); ok(!pair(false).hits.some(h => h.startsWith('warn')), 'dieselbe Anordnung parallel geschaltet: keine Warnung')
  // Beide Hälften heizen dieselbe Fläche: Die Meldung rechnet auch die zweite und nennt das Kupfer, mit dem gerechnet wurde
  const twin = (um: number, amps = 12, stack = false) => { const t = new Bench(120, 80).part('J1', 'KF', 'TB', 20, 30, [['1', '', 'PH_A', 0, 0, 4, 4]]).part('Q1', 'BSC', 'TDSON-8', 75, 24, [['1', 'S', 'PH_A', 0, 0, 4, 5], ['5', 'D', 'VM', 0, -9, 4, 4]]).part('Q2', 'BSC', 'TDSON-8', 75, 36, [['5', 'D', 'PH_A', 0, 0, 4, 5], ['1', 'S', 'GND', 0, 9, 4, 4]]).box('PH_A', 'F.Cu', 14, 20, 40, 40).box('PH_A', 'F.Cu', 39.5, 28, 60, 32).box('PH_A', 'F.Cu', 59.5, 20, 80, 40)
    t.b.copperThickness = { 'F.Cu': um / 1000, 'B.Cu': um / 1000 }; if (stack) t.b.stackup = { id: 'fr4-2l' } as never; t.b.rules = { ...rulesOf(t.b), netCurrent: { PH_A: amps } } as never; const say: string[] = [], open: { why: string }[] = []; bottleneck({ limits: limitCtx(t.b), open, isEsd: () => false, add: (s: string, _r: string, title: string, d: string) => { say.push(`${s} ${title} ${d}`) } } as never); return { say: say.join(' | '), open: open.map(o => o.why).join(' | ') } }
  const t35 = twin(35), t70 = twin(70, 20), t70s = twin(70, 40, true), t70w = twin(70, 40), sum = /rund (\d+) K.*zusammen um bis zu (\d+) K/.exec(t35.say); ok(sum && +sum[2] > 1.7 * +sum[1] && +sum[2] <= 2.1 * +sum[1], `zwei Hälften über denselben Steg: allein ${sum?.[1]} K, zusammen bis ${sum?.[2]} K`); ok(/Gerechnet mit 35 µm auf F\.Cu \(übliche Dicke/.test(t35.say), 'Kupferdicke mit Herkunft genannt'); ok(/70 µm auf F\.Cu \(in der Platine eingetragen\)/.test(t70w.say), '70 µm eingetragen'); ok(/laut Lagenaufbau/.test(t70s.say), 'Lagenaufbau als Herkunft'); ok(/warn/.test(t35.say) && !/warn/.test(t70.say) && /beide abwechselnd leitenden Hälften|beiden abwechselnd/.test(t70.say + t70.open), `mit 70 µm trägt eine Hälfte allein, beide zusammen bleiben offen: ${(t70.say || t70.open).slice(0, 230)}`)
  const hole = new Bench(120, 60).part('J1', 'KF', 'TB', 20, 20, [['1', '', 'PH_A', 0, 0, 4, 4]]).part('Q1', 'BSC', 'T', 70, 20, [['5', 'D', 'PH_A', 0, 0, 4, 5]]).box('PH_A', 'F.Cu', 14, 13, 45, 27).box('PH_A', 'B.Cu', 40, 13, 76, 27); hole.b.vias.push({ at: { x: 42, y: 20 }, d: 0.6, drill: 0.3, net: hole.net('PH_A') } as never); hole.b.footprints[1].pads[0].layers = ['B.Cu'] as never; hole.b.rules = { ...rulesOf(hole.b), netCurrent: { PH_A: 15 } } as never
  const v = hole.run(bottleneck); ok(v.hits.length + v.open.length > 0, `15 A durch ein einzelnes Via: ${[...v.hits, ...v.open].join(' | ').slice(0, 170)}`)
  const ntc = (net: string, d: number) => new Bench(140, 60).box('GND', 'B.Cu', 0, 0, 140, 60).part('Q1', 'BSC028N06NS', 'TDSON-8_5x6mm', 20, 30, [['1', 'S', 'GND', -2.5, 0, 0.6, 4], ['4', 'G', 'G', -2.5, 3, 0.6, 0.6], ['5', 'D', 'PH', 1, 0, 4, 4.5]]).part('RT1', '10k NTC', 'R_0603', 20 + d, 30, [['1', '', net, -0.8, 0, 0.8, 0.8], ['2', '', 'GND', 0.8, 0, 0.8, 0.8]]).run(sensorPlace)
  dark(ntc('TEMP_MOTOR', 90), /^Platz/, 'Fühler für den Motor, der nicht auf der Platine sitzt'); const q = ntc('TEMP_Q1', 90); ok(q.hits.some(h => /^(warn|error|info) .*(RT1|Q1)/.test(h)), `Fühler nennt Q1 und sitzt 90 mm entfernt: ${[...q.hits, ...q.open].join(' | ').slice(0, 170)}`) }

forgetCatalog()
if (failed) { console.error(`\n${failed} Prüfungen fehlgeschlagen`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
