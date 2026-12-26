// Belastungsprobe: Gegenproben mit Erkennungsrate, von Hand nachgerechnete Werte, „nicht geprüft" bei fehlenden Angaben, Urteil und Bericht.
//   npx tsx tests/stress.ts
import { stressMarkdown, stressSummary, stressTest, type Probe } from '../src/core/quality/stress'
import { releaseState } from '../src/core/quality/release'
import { releaseView, stressView } from '../src/mcp/quality'
import { hasMark } from '../src/core/parts/origin'
import { chipMarkdown, chipTable } from '../src/core/review/chipReview'
import { muster } from './golden/boards'
import { rulesOf } from '../src/core/rules'
import type { Board } from '../src/core/model'
import { schaltung, type P } from './golden/chips'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number | undefined, b: number, tol = 0.02) => a !== undefined && Math.abs(a - b) <= tol * Math.abs(b)
const probe = (b: Board, re: RegExp): Probe | undefined => stressTest(b).probes.find(p => re.test(p.title))
const auf = (n: string, tu?: (b: Board) => void) => { const b = muster(n).board; tu?.(b); return b }
const fp = (b: Board, r: string) => b.footprints.find(f => f.ref === r)!
const amps = (b: Board, net: string, a: number) => { const r = rulesOf(b); b.rules = { ...r, classes: [...r.classes.filter(c => !c.nets.includes(net)), { name: 'Strom ' + net, nets: [net], current: a }] } }
const schmal = (b: Board, net: string, w: number) => { const n = b.nets.indexOf(net); for (const t of b.tracks) if (t.net === n) t.w = w; b.zones = b.zones.filter(z => z.net !== n) }

console.log('Gegenproben')
const PAARE: [was: string, re: RegExp, gut: Board, schlecht: Board][] = [
  ['Sicherung 5 A vor einer 0,3-mm-Bahn', /^Kurzschluss an VBUS/, auf('usbc'), auf('usbc', b => { fp(b, 'F1').value = '5A 16V'; schmal(b, 'VBUS', 0.3); schmal(b, '+5V', 0.3) })],
  ['Kurzschluss am Schaltregler über eine zu schmale Bahn', /^Kurzschluss an \+5V/, auf('buck'), auf('buck', b => schmal(b, '+5V', 0.1))],
  ['Motorstrom über eine 0,2-mm-Bahn', /^Motor an OUT1/, auf('motor'), auf('motor', b => { schmal(b, 'OUT1', 0.2) })],
  ['10-V-Elko am 12-V-Eingang', /^Höchste Eingangsspannung/, auf('buck'), auf('buck', b => { fp(b, 'C1').value = '220uF 10V' })],
  ['Regler für 1 A mit 1,5 A belastet', /^Strom an \+3V3/, auf('usbc', b => amps(b, '+3V3', 0.3)), auf('usbc', b => amps(b, '+3V3', 1.5))],
  ['4 A aus einer USB-C-Buchse', /^Strom aus J1/, auf('usbc', b => amps(b, 'VBUS', 0.4)), auf('usbc', b => amps(b, 'VBUS', 4))],
  ['Linearregler mit 0,9 A an 12 V', /^Temperatur/, auf('usbc', b => amps(b, '+3V3', 0.05)), auf('usbc', b => { amps(b, '+3V3', 0.9); for (const n of ['+5V', 'VBUS']) b.nets[b.nets.indexOf(n)] = n === '+5V' ? '+12V' : 'V_EIN'; fp(b, 'J1').value = 'Buchse' })],
  ['Versorgungsbahn für 5 A zu schmal', /^Bahnen (der Versorgung|von \+12V)/, auf('motor'), auf('motor', b => { amps(b, '+12V', 5); schmal(b, '+12V', 0.3) })]
]
let found = 0
for (const [was, re, gut, schlecht] of PAARE) { const g = stressTest(gut).probes.filter(p => re.test(p.title)), s = stressTest(schlecht).probes.filter(p => re.test(p.title)), hit = s.some(p => p.state === 'hält nicht'); if (hit) found++; ok(hit && g.length > 0 && !g.some(p => p.state === 'hält nicht'), `${was}${hit ? '' : ` – nicht gefunden: ${s.map(p => `${p.title} ${p.state} ${p.value}/${p.limit} ${p.missing ?? ''}`).join(' | ') || 'keine Probe'}`}${g.length ? '' : ' – Gegenstück ohne Probe'}`) }
console.log(`  Erkennungsrate ${found} von ${PAARE.length}`)

console.log('Nachgerechnet')
{
  const m = probe(auf('motor'), /^Motor an/)!; ok(near(m.value, 64 / 33), `DRV8871 mit 33 kΩ: 64 kV / 33 kΩ = 1,94 A (${m.value})`)
  const u = probe(auf('usbc'), /^Kurzschluss an VBUS/)!; ok(near(u.value, 1) && u.state === 'hält', 'PTC 500 mA: trennt bei 1 A')
  const l = probe(auf('usbc'), /^Kurzschluss an \+3V3/)!; ok(l.state === 'hält' && near(l.value, 1.2) && / 6 W/.test(l.how), `AMS1117 an 5 V: 5 V · 1,2 A = 6 W (${l.how.slice(0, 160)})`)
  const k = probe(auf('netz'), /^Spule/)!; ok(near(k.value, 5 / 70) && k.state === 'hält', 'Relais 5 V an 70 Ω: 71 mA')
  const f = probe(schaltung([['U1', 'ADS1115', 'x:MSOP-10', '1/AIN0:ADC_1 2/GND:GND 3/VDD:+3V3'], ['R1', '10k', 'x:R_0603', '1:MESS 2:ADC_1'], ['C1', '100nF', 'x:C_0603', '1:ADC_1 2:GND'], ['J1', 'Leiste', 'Connector:Conn_01x03', '1:MESS 2:GND 3:+3V3']] as P[]), /^Tiefpass/)!
  ok(near(f.value, 159.2) && f.state === 'nicht geprüft' && /Bandbreite/.test(f.missing!), '10 kΩ und 100 nF: 159 Hz, ohne nötige Bandbreite nicht geprüft')
}

{
  // 0,45-mm-Hals am Pad einer breiten Bahn ist kein Nadelöhr (Fehlalarm an eigenen Entwürfen, 25.12.2026)
  const b = auf('motor', x => amps(x, '+12V', 3.5)), n = b.nets.indexOf('+12V'), j = fp(b, 'J1').pads.find(p => p.net === n)!, vor = probe(b, /^Bahnen/)!.limit!
  const c = auf('motor', x => amps(x, '+12V', 3.5)), t = c.tracks.find(q => q.net === n && Math.hypot(q.a.x - j.at.x, q.a.y - j.at.y) < 0.01)!, l = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), m = { x: t.a.x + (t.b.x - t.a.x) / l, y: t.a.y + (t.b.y - t.a.y) / l }
  c.tracks.push({ ...t, a: { ...t.a }, b: m, w: 0.45 }); t.a = { ...m }
  ok(near(probe(c, /^Bahnen/)?.limit, vor, 0.1), `kurzer Hals am Pad zählt nicht als Engstelle (${vor.toFixed(2)} A, mit Hals ${probe(c, /^Bahnen/)?.limit?.toFixed(2)} A)`)
}

console.log('Nicht geprüft ist nicht in Ordnung')
{
  const all = ['led', 'buck', 'usbc', 'funk', 'motor', 'netz', 'pixel', 'lagen4'].flatMap(n => stressTest(auf(n)).probes)
  ok(all.filter(p => p.state === 'nicht geprüft').every(p => p.missing), 'jede offene Probe nennt die fehlende Angabe')
  ok(all.filter(p => p.state !== 'nicht geprüft').every(p => !p.missing && p.how && p.source), 'jede entschiedene Probe hat Rechenweg und Quelle')
  ok(all.filter(p => p.state !== 'nicht geprüft' && p.group === 'Kurzschluss').every(p => hasMark(p.source)), 'Kurzschluss: Quelle mit Herkunftsvermerk')
  const x = probe(auf('usbc', b => { fp(b, 'U1').value = 'XYZ-3.3' }), /^Kurzschluss an \+3V3/); ok(!x || x.state === 'nicht geprüft', 'unbekannter Regler: kein Urteil zum Kurzschluss')
  const o = probe(auf('buck'), /^Kurzschluss an \+12V/)!; ok(o.state === 'nicht geprüft' && /Netzteil/.test(o.missing!) && o.limit! > 1, 'Eingang ohne Sicherung: nicht geprüft, mit dem Strom, ab dem es eng wird')
  const leer = stressTest(schaltung([])); ok(!leer.probes.length && /nicht „in Ordnung"/.test(stressSummary(leer)), 'leere Platine: ausdrücklich kein „in Ordnung"')
}

console.log('Speiseklemme für Fühler')
{
  const TB = 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', M = 'RF_Module:ESP32-WROOM-32E'
  const base: P[] = [['U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', '1/GND:GND 2/VO:+3V3 3/VI:+5V'], ['U2', 'ESP32-WROOM-32E', M, '1/GND:GND 2/3V3:+3V3 3/EN:EN'], ['J1', 'Netzteil 5V', TB, '1:+5V 2:GND'], ['J4', 'Klemme', TB, '1:+3V0 2:GND'],
    ['F1', 'PTC 0,1A/24V', 'Fuse:Fuse_1812_4532Metric', '1:+3V3 2:VOR'], ['D5', 'SS14', 'Diode_SMD:D_SMA', '1/K:+3V0 2/A:VOR']]
  const last: P = ['U3', 'ESP32-WROOM-32E', M, '1/GND:GND 2/3V3:+3V0 3/EN:EN2'], pol = (x: P[], j = 'J4') => probe(schaltung([...base, ...x]), new RegExp(`vertauscht: ${j}`))
  ok(!pol([]), 'Diode mit Kathode zur Klemme: Abgang, keine Verpolungsprobe')
  ok(pol([last])?.state === 'hält nicht', 'hängt ein Verbraucher ungeschützt an der Klemme, bleibt die Meldung')
  ok(pol([], 'J1')?.state === 'hält nicht', 'der echte Eingang daneben wird weiter geprüft')
}

console.log('Urteil und Bericht')
{
  const b = PAARE[4][3], r = releaseState(b), g = releaseState(PAARE[4][2])
  ok(r.todo.some(t => /^Belastungsprobe, Strom an \+3V3/.test(t)) && r.verdict !== 'bestellfertig', 'was im Betrieb nicht hält, steht als offener Punkt')
  ok(!g.todo.some(t => /^Belastungsprobe/.test(t)) && g.notChecked.some(t => /^Belastungsprobe: \d+ von/.test(t)), 'offene Proben stehen unter „nicht geprüft", nicht als Mangel')
  const f = releaseState(PAARE[1][3]); ok(f.todo.some(t => /Kurzschluss an \+5V.*Fehlerfall, hinnehmen oder absichern/.test(t)) && f.verdict !== 'bestellfertig', 'Fehlerfall: Der Nutzer entscheidet, vorher nicht „bestellfertig"')
  // hingenommen oder an der Quelle freigegeben: gilt auch hier
  ok(!releaseState({ ...PAARE[1][3], settled: stressTest(PAARE[1][3]).probes.filter(p => /^Kurzschluss an \+5V/.test(p.title)).map(p => ({ key: `Belastungsprobe, ${p.title}`, reason: 'Labor' })) }).todo.some(t => /Kurzschluss an \+5V/.test(t)), 'mit Begründung hingenommen: kein offener Punkt mehr')
  const bekannt = stressTest(auf('motor')).probes.filter(p => p.known && p.state === 'hält nicht'); ok(bekannt.length > 0 && bekannt.every(p => releaseState(auf('motor')).todo.filter(t => t.startsWith(`Belastungsprobe, ${p.title}`)).length <= 1) && releaseState(auf('motor')).verdict !== 'bestellfertig', 'was die Entwurfsprüfung nur als Warnung meldet, hält „bestellfertig" trotzdem auf, einmal genannt')
  const v = releaseView(r) as { stress_test?: { fails: string[] } }; ok(v.stress_test!.fails.length > 0, 'release_check nennt die gescheiterten Proben')
  const s = stressTest(b), t = stressView(s); ok(t.fails.length === s.failed && t.not_checked.length === s.open && t.holds.length === s.held && t.not_checked.every(p => p.missing), 'stress_test: jede Probe genau einmal')
  const md = stressMarkdown(s); ok(md.split('\n').filter(l => /^\| (?!Probe|---)/.test(l)).length === s.probes.length && md.split('\n').filter(l => l.startsWith('|') && !l.startsWith('|--')).every(l => l.split('|').length === 7), 'Bericht: eine Tabellenzeile je Probe')
  ok(/\| Chip \| Anschlüsse geprüft \| in Ordnung \| Befund \| nicht geprüft \|/.test(chipMarkdown(chipTable(b))), 'Bericht: Tabelle Chip für Chip')
}
console.log(failed ? `\n${failed} Fehler` : '\nBelastungsprobe: alles in Ordnung')
process.exit(failed ? 1 : 0)
