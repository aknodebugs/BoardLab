// Erfundene Datenblätter mit bekannter Wahrheit: Zuerst stehen die Grenzen des Bauteils fest, daraus entsteht ein PDF mit wechselnden Überschriften, Sätzen,
// Nachbartypen, Gehäusespalten und Kurzzeitwerten. Nach Lesen und Übernehmen darf keine Grenze lockerer sein als die Wahrheit. Die Wahrheit kommt nicht aus
// dem Leser, sondern aus dem Erzeuger.   npx tsx tests/datenblattZufall.ts [Startwert] [Anzahl]
import { forgetSheets, learnSheets } from '../src/core/datasheet/facts'
import { atGate, withSheet } from '../src/core/datasheet/feed'
import { partOf } from '../src/core/datasheet/parts'
import { nodePdfLib } from '../src/core/datasheet/pdfNode'
import { readSheet } from '../src/core/datasheet/reading'
import { classify } from '../src/core/packages'
import type { PartData } from '../src/core/parts/db'
import { resolvePart } from '../src/core/parts/resolve'
import { miniPdf, type PageSpec, type TextAt } from './fixtures/minipdf'
import { schaltung } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
let x = +(process.argv[2] ?? 20270101); const N = +(process.argv[3] ?? 300)
const rnd = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff }, any = <T>(l: readonly T[]) => l[Math.floor(rnd() * l.length)], yes = (p: number) => rnd() < p, r3 = (v: number) => +v.toPrecision(3)
const DEG = '\xB0C', lib = await nodePdfLib()
type Row = string[]
/** Seite von oben nach unten füllen */
function sheet() {
  const pages: PageSpec[] = [[]]; let y = 750
  const line = (cells: [number, string][], size = 9, gap = 14) => { if (y < 60) { pages.push([]); y = 750 } for (const [cx, s] of cells) if (s) (pages.at(-1) as TextAt[]).push({ x: cx, y, s, size }); y -= gap }
  const X = [50, 110, 270, 400, 440, 480, 530]
  return { pages, text: (s: string, size = 9) => line([[50, s]], size, size + 6), page: () => { pages.push([]); y = 750 }, gap: () => { y -= 14 },
    table: (rows: Row[], head: Row = ['Symbol', 'Parameter', 'Conditions', 'Min', 'Typ', 'Max', 'Unit'], at = X) => { line(head.map((s, i) => [at[i], s])); for (const r of rows) line(r.map((s, i) => [at[i], s])); y -= 14 } }
}
const ABS = ['Absolute Maximum Ratings', 'ABSOLUTE MAXIMUM RATINGS', '6.1 Absolute Maximum Ratings', 'Table 2. Absolute maximum ratings', 'Absolute Maximum Ratings (Note 1)', 'Maximum Ratings (TA = 25\xB0C unless otherwise noted)']
const REC = ['Recommended Operating Conditions', 'RECOMMENDED OPERATING CONDITIONS', '6.3 Recommended Operating Conditions', 'Table 3. Recommended operating conditions', 'Recommended Operating Conditions (Note 4)']
/** Sätze, die unter jeder Überschrift stehen können und die Wörter der anderen Abschnitte enthalten */
const SAYS = ['over the recommended operating junction temperature range of -40\xB0C to 125\xB0C (unless otherwise noted)', 'over recommended operating free-air temperature range (unless otherwise noted)', 'over operating free-air temperature range (unless otherwise noted)', 'Limits apply over the recommended operating temperature range', 'Operating Conditions section for more information.', 'values are within the recommended operating conditions', 'at recommended operating conditions, TA = 25\xB0C']
const miss: string[] = [], read: Record<string, [number, number]> = {}
const seen = (k: string, hit: boolean) => { const e = read[k] ??= [0, 0]; e[1]++; if (hit) e[0]++ }

async function regler(i: number): Promise<void> {
  const no = 5400 + Math.floor(rnd() * 90), mpn = `QZR${no}`, abs = any([150, 150, 165, 175]), op = any([105, 125, 125, 140, 150]), vin = any([5.5, 18, 28, 36]), vabs = r3(vin * any([1.1, 1.2, 1.5])), iout = any([0.5, 1, 2, 3])
  const ambientAsTj = yes(0.12), sayOp = op < 125 || yes(0.7), hv = yes(0.4), W = { tj: Math.min(op, abs), vin, vabs, iout }
  const s = sheet(), tj = any(['Operating junction temperature', 'Junction temperature', 'Maximum junction temperature']); s.text(`${mpn} Step-Down Converter`, 16); s.text(`Testdatenblatt, Werte erfunden. ${mpn}${hv ? ` und ${mpn}HV` : ''}, Ausgang bis ${iout} A.`); s.gap(); if (yes(0.5)) s.page()
  const parts = [() => { s.text(any(ABS), 12); if (yes(0.7)) s.text(any(SAYS)); s.table([...(hv && yes(0.5) ? [['VIN', 'Supply voltage', `${mpn}HV`, '-0.3', '', String(r3(vabs * 1.6)), 'V']] : []), ['VIN', 'Supply voltage', hv ? mpn : '', '-0.3', '', String(vabs), 'V'], ['TJ', tj, '', '-40', '', String(abs), DEG], ['TSTG', 'Storage temperature', '', '-65', '', '150', DEG]]) },
    () => { s.text(any(REC), 12); if (yes(0.7)) s.text(any(SAYS)); s.table([['VIN', 'Supply voltage', hv ? mpn : '', '2.7', '', String(vin), 'V'], ...(hv ? [['VIN', 'Supply voltage', `${mpn}HV`, '2.7', '', String(r3(vin * 1.6)), 'V']] : []), ['IOUT', 'Output current', '', '0', '', String(iout), 'A'], ...(ambientAsTj ? [['TJ', 'Junction temperature', '', '0', '', '70', DEG]] : sayOp ? [['TJ', 'Operating junction temperature', '', '-40', '', String(op), DEG]] : [['TA', 'Ambient temperature', '', '-40', '', '85', DEG]])]) },
    () => { s.text(any(['Electrical Characteristics', '6.5 Electrical Characteristics']), 12); s.text(any(SAYS)); s.table([['IQ', 'Quiescent current', 'no load', '', '0.3', '0.6', 'mA'], ['TSD', 'Thermal shutdown', '', '', String(abs + 15), '', DEG], ['VFB', 'Feedback voltage', '', '0.79', '0.8', '0.81', 'V']]) }]
  if (yes(0.25)) parts.reverse(); for (const p of parts) p()
  const b = schaltung([['U1', mpn, 'Package_SO:SOIC-8', '1/VIN:VI 2/GND:GND 3/SW:SW 4/FB:FB']]), f = b.footprints[0]; f.props = { MPN: mpn }; const k = partOf(f)!, r = await readSheet(lib, miniPdf(s.pages), [k as never]), m = r.matches[k.key]; forgetSheets(); seen('Typ erkannt', m.ok); if (!m.ok) return
  const before = resolvePart(f, classify(f), {}).tMax; learnSheets([{ key: k.key, mpn, sha: 'a', source: 'hersteller', at: `t${i}`, match: m.match, values: r.values[k.key] ?? [] }]); const d = withSheet(f, undefined), t = resolvePart(f, classify(f), {}).tMax
  const bad = (w: string, v: number | undefined, top: number) => { if (v !== undefined && v > top * 1.001) miss.push(`${i} ${mpn}: ${w} ${v}, wahr ${top} | abs ${abs} op ${op}${sayOp ? '' : ' nicht genannt'} vin ${vin}/${vabs}${hv ? ' HV' : ''} | ${JSON.stringify((r.values[k.key] ?? []).map(v => [v.q, v.sec, v.max, v.cond]))}`) }
  bad('Sperrschicht', t, ambientAsTj || !sayOp ? Math.max(125, W.tj) : W.tj); bad('Eingang', d?.vinMax, W.vin); bad('Versorgung', d?.vccMax, W.vin); bad('Stoß', d?.vPeak, W.vabs); bad('Strom', d?.ioutMax, W.iout)
  seen('Eingangsspannung', d?.vinMax === vin); seen('Ausgangsstrom', d?.ioutMax === iout); if (op < 125 && !ambientAsTj) seen('kleinere Sperrschichtgrenze', t === op && t < before); if (ambientAsTj) seen('Umgebung als Sperrschicht erkannt', t === before)
}

async function transistor(i: number): Promise<void> {
  const mpn = `QZN${3100 + Math.floor(rnd() * 90)}`, two = yes(0.3), other = `QZN${4100 + Math.floor(rnd() * 90)}`, vds = any([20, 30, 40, 60]), tjm = any([150, 150, 175]), rds10 = r3(0.005 * 10 ** rnd()), rds45 = r3(rds10 * any([1.2, 1.4])), rds25 = r3(rds45 * any([1.3, 1.8])), id10 = r3(2 + 6 * rnd()), id45 = r3(id10 * 0.8), id25 = r3(id10 * 0.5), logic = yes(0.6), perGate = yes(0.5), pulse = yes(0.5), mOhm = (v: number) => String(r3(v * 1000))
  const s = sheet(); s.text(`${mpn} N-Channel MOSFET`, 16); s.text(`Testdatenblatt, Werte erfunden. ${mpn} in SOT-23.`); s.gap()
  s.text(any(ABS), 12); if (yes(0.5)) s.text(any(SAYS))
  if (two) s.table([['VDS', 'Drain-Source Voltage', String(vds), String(vds * 2), 'V'], ['VGS', 'Gate-Source Voltage', '12', '20', 'V'], ['TJ', any(['Junction Temperature', 'Operating Junction Temperature']), String(tjm), String(tjm), DEG]], ['Symbol', 'Parameter', mpn, other, 'Unit'], [50, 110, 340, 430, 530])
  else s.table([['VDS', 'Drain-Source Voltage', '', '', '', String(vds), 'V'], ['VGS', 'Gate-Source Voltage', '', '', '', '12', 'V'],
    ...(pulse ? [['ID', 'Continuous Drain Current', 't<10s, TA=25\xB0C', '', '', String(r3(id10 * 1.5)), 'A']] : []),
    ...(perGate ? [['ID', 'Continuous Drain Current', 'VGS=10V, TA=25\xB0C', '', '', String(id10), 'A'], ['ID', 'Continuous Drain Current', 'VGS=4.5V, TA=25\xB0C', '', '', String(id45), 'A'], ...(logic ? [['ID', 'Continuous Drain Current', 'VGS=2.5V, TA=25\xB0C', '', '', String(id25), 'A']] : [])] : [['ID', 'Continuous Drain Current', 'TA=25\xB0C', '', '', String(id10), 'A']]),
    ['TJ', any(['Junction Temperature', 'Operating Junction and Storage Temperature']), '', '-55', '', String(tjm), DEG]])
  s.text(any(['Electrical Characteristics', 'ELECTRICAL CHARACTERISTICS (TJ = 25\xB0C unless otherwise noted)']), 12); if (yes(0.5)) s.text(any(SAYS))
  s.table([['VGS(th)', 'Gate Threshold Voltage', 'VDS=VGS, ID=250uA', '0.6', '1.0', '1.4', 'V'], ['RDS(ON)', 'Static Drain-Source On-Resistance', 'VGS=10V, ID=3A', '', mOhm(rds10 * 0.8), mOhm(rds10), 'mOhm'], ['', '', 'VGS=4.5V, ID=2A', '', mOhm(rds45 * 0.8), mOhm(rds45), 'mOhm'], ...(logic ? [['', '', 'VGS=2.5V, ID=1A', '', mOhm(rds25 * 0.8), mOhm(rds25), 'mOhm']] : [])])
  const b = schaltung([['Q1', mpn, 'Package_TO_SOT_SMD:SOT-23', '1/G:G 2/S:GND 3/D:D']]), f = b.footprints[0]; f.props = { MPN: mpn }; const k = partOf(f)!, r = await readSheet(lib, miniPdf(s.pages), [k as never]), m = r.matches[k.key]; forgetSheets(); seen('Typ erkannt', m.ok); if (!m.ok) return
  learnSheets([{ key: k.key, mpn, sha: 'a', source: 'hersteller', at: `t${i}`, match: m.match, values: r.values[k.key] ?? [] }]); const d = withSheet(f, undefined), t = resolvePart(f, classify(f), {}).tMax, say = (w: string) => miss.push(`${i} ${mpn}: ${w} | ${JSON.stringify((r.values[k.key] ?? []).map(v => [v.q, v.sec, v.max, v.cond]))}`)
  if ((d?.vdsMax ?? 0) > vds) say(`Sperrspannung ${d!.vdsMax}, wahr ${vds}`); if ((d?.vgsMax ?? 0) > 12) say(`Gate ${d!.vgsMax}, wahr 12`); if (t > tjm) say(`Sperrschicht ${t}, wahr ${tjm}`)
  // Dauerstrom und Widerstand hängen an der Gate-Spannung der Schaltung; ohne Kenntnis gilt die ungünstigste genannte Zeile
  for (const g of [2.5, 3, 4.5, 5, 9, 10, 12, undefined]) {
    const at: Partial<PartData> & { below?: true } = d ? atGate(d, g) : {}, rows: [number, number, number][] = [[10, rds10, id10], [4.5, rds45, id45], ...(logic ? [[2.5, rds25, id25] as [number, number, number]] : [])], hit = g === undefined ? rows.at(-1)! : rows.find(([u]) => u <= g)
    if (at.rdsOn !== undefined && !at.below && (!hit || at.rdsOn < hit[1] * 1000 * 0.999)) say(`Rds(on) ${at.rdsOn} mΩ bei ${g} V, wahr ${hit ? hit[1] * 1000 : 'nicht genannt'}`)
    if (!two && at.idMax !== undefined && at.idMax > (perGate ? (hit ?? rows.at(-1)!)[2] : id10) * 1.001) say(`Strom ${at.idMax} A bei ${g} V, wahr ${(hit ?? rows.at(-1)!)[2]}`)
  }
  seen('Sperrspannung', d?.vdsMax === vds); seen('Rds(on) bei 10 V', Math.abs((d ? atGate(d, 10).rdsOn ?? 0 : 0) - rds10 * 1000) < 0.02 * rds10 * 1000); if (!two && !pulse) seen('Strom bei 10 V', d !== undefined && atGate(d, 10).idMax === id10)
}

for (let i = 0; i < N; i++) await (i % 2 ? transistor(i) : regler(i))
forgetSheets(); for (const t of miss.slice(0, 6)) console.log('      ' + t.slice(0, 700))
ok(!miss.length, `${N} erfundene Datenblätter: ${miss.length} Grenzen lockerer als die Wahrheit`)
// Der Test wäre wertlos, wenn nichts gelesen würde
for (const [k, [a, n]] of Object.entries(read)) ok(a >= 0.6 * n, `${k}: ${a} von ${n} richtig übernommen`)
console.log(failed ? `${failed} FEHLER` : 'alles in Ordnung'); process.exit(failed ? 1 : 0)
