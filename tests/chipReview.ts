// Prüfung Chip für Chip: Gegenproben mit Erkennungsrate, Tabelle, Regeln mit Quelle.  npx tsx tests/chipReview.ts
import { designReview, RULE_INFO } from '../src/core/review/review'
import { CHIP_RULES, chipReview, chipSummary, chipTable } from '../src/core/review/chipReview'
import { CTL, logicInputs, PIN_CAPS } from '../src/core/review/chipTables'
import { hasMark } from '../src/core/parts/origin'
import { PAARE, schaltung } from './golden/chips'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

console.log('Gegenproben: richtige Schaltung ohne, falsche mit Meldung')
let found = 0, clean = 0
for (const p of PAARE) {
  const own = (l: ReturnType<typeof designReview>) => l.filter(f => CHIP_RULES.has(f.rule) && f.severity !== 'info').map(f => `${f.severity}:${f.rule}:${f.title}`)
  const a = own(designReview(schaltung(p.falsch))), b = own(designReview(schaltung(p.richtig))), hit = a.some(x => p.soll.test(x)); if (hit) found++; if (!b.length) clean++
  ok(hit && a.length === 1 && !b.length, `${p.was}${hit ? '' : ` – nicht gefunden: ${a.join(' | ') || 'keine Meldung'}`}${a.length > 1 ? ` – mehrfach: ${a.join(' | ')}` : ''}${b.length ? ` – Fehlalarm: ${b.join(' | ')}` : ''}`)
}
console.log(`  Erkennungsrate ${found} von ${PAARE.length}, ohne Fehlalarm ${clean} von ${PAARE.length}`)
ok([...CHIP_RULES].every(r => PAARE.some(p => p.soll.source.includes(r))), 'jede Regel hat eine Gegenprobe')

console.log('Tabelle')
{
  const p = PAARE.find(x => /EN des/.test(x.was))!, b = schaltung(p.falsch), t = chipTable(b, designReview(b)), u = t.find(r => r.ref === 'U3')!, en = u.items.find(i => i.name === 'EN')!
  ok(u.pins === 8 && u.ok + u.bad + u.unknown === u.pins, `jeder Anschluss genau einmal gezählt (${u.pins})`)
  ok(en.state === 'error' && /12 V/.test(en.text), 'EN mit Befund und Messwert')
  ok(u.items.find(i => i.name === 'SS')!.state === 'unknown', 'Anschluss ohne Regel: nicht geprüft, nicht in Ordnung')
  ok(/1 Chip, 8 Anschlüsse: \d in Ordnung, \d mit Befund, \d nicht geprüft/.test(chipSummary(t)), chipSummary(t))
  const x = schaltung([['U9', 'XYZ123', 'Package_SO:SOIC-8', '1:A 2:B 3:GND 4:+5V'], ['J1', 'Leiste', 'Connector:Conn_01x04', '1:A 2:B 3:GND 4:+5V']]), r = chipTable(x)[0]
  ok(r.items.filter(i => i.net === 'A' || i.net === 'B' || i.net === '+5V').every(i => i.state === 'unknown'), 'unbekannter Baustein ohne Pinnamen: Signale und Versorgung bleiben nicht geprüft')
  ok(!chipReview(schaltung([])).table.length, 'leere Platine: leere Tabelle')
}
{
  // Befund einer anderen Regel steht in der Tabelle, wird aber nicht noch einmal gemeldet
  const b = schaltung([['U1', 'NE555', 'Package_SO:SOIC-8', '1/GND:+5V 2/TR:A 3/Q:B 8/VCC:GND'], ['J1', 'Leiste', 'Connector:Conn_01x04', '1:A 2:B 3:GND 4:+5V']]), l = designReview(b), r = chipTable(b, l)[0]
  ok(r.bad >= 1 && !l.some(f => CHIP_RULES.has(f.rule) && f.severity !== 'info'), 'vertauschte Versorgung: in der Tabelle, gemeldet nur von power-pin')
}

console.log('Zurückhaltung')
ok(!logicInputs('SN74LVCH245A', 20) && !logicInputs('74LS00', 14) && !logicInputs('SN74HC00', 16) && logicInputs('SN74HC00DR', 14)?.pins.length === 8, 'Bus-Hold, TTL und falsche Pinzahl: keine Aussage zu offenen Eingängen')
{
  const host = designReview(schaltung([['J1', 'USB_A', 'Connector_USB:USB_A_Receptacle', '1/VBUS:VBUS 2/D-:DM 3/D+:DP 4/GND:GND'], ['J2', 'Netzteil', 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', '1:+5V 2:GND'], ['D1', 'SS14', 'Diode_SMD:D_SMA', '1/K:VBUS 2/A:+5V']]))
  ok(!host.some(f => f.rule === 'vbus-backfeed'), 'USB-A-Buchse als Ausgang: VBUS darf gespeist werden')
}
console.log('Quellen')
ok([...CHIP_RULES].every(r => RULE_INFO[r]?.[1]), 'jede Regel nennt, was sie womit vergleicht')
ok([...CTL, ...PIN_CAPS].every(x => hasMark(x.src)), 'jede Tabellenzeile trägt ihren Herkunftsvermerk')
console.log(failed ? `\n${failed} Fehler` : '\nChip für Chip: alles in Ordnung')
process.exit(failed ? 1 : 0)
