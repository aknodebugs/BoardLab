// Belastungsprobe: Gegenproben mit Erkennungsrate, von Hand nachgerechnete Werte, „nicht geprüft" bei fehlenden Angaben, Urteil und Bericht.
//   npx tsx tests/stress.ts
import { stressMarkdown, stressSummary, stressTest, type Probe } from '../src/core/quality/stress'
import { releaseState } from '../src/core/quality/release'
import { acceptRisk } from '../src/core/quality/verdict'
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
  const eta = auf('buck'); eta.rules = { ...rulesOf(eta), classes: [], netCurrent: { '+5V': 1 } }; ok(stressTest(eta).assumptions.some(a => /85 % Wirkungsgrad \(geschätzt\)/.test(a)), 'geschätzter Wirkungsgrad des Schaltreglers steht bei den Annahmen')
  const o = probe(auf('buck'), /^Kurzschluss an \+12V/)!; ok(o.state === 'nicht geprüft' && /Netzteil/.test(o.missing!) && o.limit! > 1, 'Eingang ohne Sicherung: nicht geprüft, mit dem Strom, ab dem es eng wird')
  const leer = stressTest(schaltung([])); ok(!leer.probes.length && /nicht „in Ordnung"/.test(stressSummary(leer)), 'leere Platine: ausdrücklich kein „in Ordnung"')
}

console.log('Stege, Bipolartransistoren, Rückleitung, Grenze des Motortreibers')
{
  const flaeche = (connect: 'relief' | 'solid' | undefined, spokeWidth = 0.3) => auf('usbc', b => { const n = b.nets.indexOf('+3V3'), o = [{ x: b.bbox.minX, y: b.bbox.minY }, { x: b.bbox.maxX, y: b.bbox.minY }, { x: b.bbox.maxX, y: b.bbox.maxY }, { x: b.bbox.minX, y: b.bbox.maxY }]
    b.zones = [...b.zones.filter(z => z.net !== n), { layer: 'F.Cu', net: n, polys: [o], filled: true }]; for (const m of ['+5V', 'VBUS'].map(x => b.nets.indexOf(x))) for (const t of b.tracks) if (t.net === m) t.w = 3
    b.pours = [...(b.pours ?? []).filter(p => p.net !== n), ...(connect ? [{ layer: 'F.Cu', net: n, outline: o, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect, thermalGap: 0.3, spokeWidth, removeIslands: true, priority: 0 }] : [])] })
  const s = (b: Board) => probe(b, /^Kurzschluss an \+3V3/)!
  if (/Kupferfläche/.test(s(flaeche(undefined)).how)) {
    ok(s(flaeche(undefined)).state === 'nicht geprüft' && /Stege/.test(s(flaeche(undefined)).missing!), 'Fläche ohne bekannte Anbindung: nicht geprüft statt „hält"'); ok(s(flaeche('solid')).state === 'hält', 'voll angebundene Pads: hält')
    ok(s(flaeche('relief', 0.02)).state === 'nicht geprüft', 'zu schmale Stege: nicht geprüft'); ok(s(flaeche('relief', 0.4)).state === 'hält' && /zwei Stege je Pad/.test(s(flaeche('relief', 0.4)).how), 'breite Stege tragen den Strom')
  } else ok(false, 'Fläche an +3V3 wird nicht erkannt: ' + s(flaeche(undefined)).how)
  const rel = (q: P): P[] => [['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', '1:+5V 2:GND'], ['K1', 'SRD-05VDC-SL-C', 'Relay_THT:Relay_SPDT', '1:COM 2:+5V 3:NO 4:NC 5:SP'], ['D1', '1N4148W', 'Diode_SMD:D_SOD-123', '1/K:+5V 2/A:SP'], q], S = 'Package_TO_SOT_SMD:SOT-23'
  const sp = (q: P) => probe(schaltung(rel(q)), /^Spule von K1/); ok(sp(['Q1', 'BC817', S, '1/B:B 2/E:GND 3/C:SP'])?.state === 'hält', 'Relais an BC817 (500 mA): hält'); ok(sp(['Q1', 'XYZ NPN', S, '1/B:B 2/E:GND 3/C:SP'])?.state === 'nicht geprüft', 'unbekannter Transistor: nicht geprüft')
  ok(sp(['U3', 'ULN2003A', 'x:SO-16', '1/1B:B 8/E:GND 9/COM:+5V 16/1C:SP'])?.state === 'hält', 'Relais am ULN2003: hält'); ok(sp(['TP1', '', 'x:TestPoint', '1:SP'])?.state === 'nicht geprüft', 'Schalter der Spule nicht erkennbar: nicht geprüft statt still')
  const m = probe(auf('motor', b => { for (const f of b.footprints) if (/^R/.test(f.ref) && f.pads.some(p => p.net && fp(b, 'U1').pads.some(q => q.net === p.net && q.pin === 'ILIM'))) f.value = '10k'; for (const t of b.tracks) t.w = 5 }), /^Motor an/)!
  ok(m.value! > 3.6 && m.state === 'hält nicht' && m.limit! <= 3.6, `DRV8871 mit 10 kΩ begrenzt erst bei 6,4 A, verträgt aber 3,6 A: ${m.state}, Grenze ${m.limit}`)
  const back = (w: number) => { const b = schaltung([['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', '1:+5V 2:GND'], ['U1', 'STM32F103', 'x:SO-8', '1/VDD:+5V 2/VSS:GND']] as P[]); amps(b, '+5V', 4); for (const [i, net] of ['+5V', 'GND'].entries()) b.tracks.push({ a: { ...fp(b, 'J1').pads[i].at }, b: { ...fp(b, 'U1').pads[i].at }, w: net === 'GND' ? w : 5, layer: 'F.Cu', net: b.nets.indexOf(net) } as Board['tracks'][number]); return probe(b, /^Rückleitung/) }
  ok(back(0.15)?.state === 'hält nicht' && back(5)?.state === 'hält', `4 A zurück über 0,15 mm: ${back(0.15)?.state ?? 'keine Probe'}, über 5 mm: ${back(5)?.state ?? 'keine Probe'}`)
  ok(!probe(auf('motor', b => amps(b, '+12V', 4)), /^Rückleitung/), 'mit Massefläche keine Meldung')
  const v = (u: string, vorgabe?: number) => { const b = schaltung([['J1', 'Netzteil', 'TerminalBlock:TerminalBlock_1x02', `1:${u} 2:GND`], ['C1', '100uF 25V', 'x:CP_Elec_8x10', `1:${u} 2:GND`]] as P[]); if (vorgabe) b.netVolts = { [u]: { min: vorgabe * 0.9, nom: vorgabe, max: vorgabe, source: 'nutzer' } }; return probe(b, /^Höchste Eingangsspannung/)! }
  ok(v('+24V').state === 'nicht geprüft' && /Netzteils/.test(v('+24V').missing!), '24 V an 25 V Grenze ohne Angabe zur Toleranz: nicht geprüft'); ok(v('+12V').state === 'hält' && v('+24V', 24).state === 'hält', '12 V, oder 24 V als eingetragener Höchstwert: hält')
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
  ok(!releaseState(acceptRisk(PAARE[1][3], 'Labor').board).todo.some(t => /Kurzschluss an \+5V/.test(t)), 'mit Begründung hingenommen: kein offener Punkt mehr')
  const bekannt = stressTest(auf('motor')).probes.filter(p => p.known && p.state === 'hält nicht'); ok(bekannt.length > 0 && bekannt.every(p => releaseState(auf('motor')).todo.filter(t => t.startsWith(`Belastungsprobe, ${p.title}`)).length <= 1) && releaseState(auf('motor')).verdict !== 'bestellfertig', 'was die Entwurfsprüfung nur als Warnung meldet, hält „bestellfertig" trotzdem auf, einmal genannt')
  const v = releaseView(r) as { stress_test?: { fails: string[] } }; ok(v.stress_test!.fails.length > 0, 'release_check nennt die gescheiterten Proben')
  const s = stressTest(b), t = stressView(s); ok(t.fails.length === s.failed && t.not_checked.length === s.open && t.holds.length === s.held && t.not_checked.every(p => p.missing), 'stress_test: jede Probe genau einmal')
  const md = stressMarkdown(s); ok(md.split('\n').filter(l => /^\| (?!Probe|---)/.test(l)).length === s.probes.length && md.split('\n').filter(l => l.startsWith('|') && !l.startsWith('|--')).every(l => l.split('|').length === 7), 'Bericht: eine Tabellenzeile je Probe')
  ok(/\| Chip \| Anschlüsse geprüft \| in Ordnung \| Befund \| nicht geprüft \|/.test(chipMarkdown(chipTable(b))), 'Bericht: Tabelle Chip für Chip')
}
console.log(failed ? `\n${failed} Fehler` : '\nBelastungsprobe: alles in Ordnung')
process.exit(failed ? 1 : 0)
