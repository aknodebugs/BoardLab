// Das Urteil sagt, wie viel es geprüft hat: Anteil der Grenzwerte, ungeprüfte Leistungsteile, Netzspannung.   npx tsx tests/urteilAnteil.ts
import { setNetCurrentTool } from '../src/mcp/calc'
import type { Board } from '../src/core/model'
import { inputsOf, withInputs } from '../src/core/easyeda/wechsel'
import { valueCoverage } from '../src/core/quality/coverage'
import { boardRelease } from '../src/core/quality/verdict'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric', FET = 'Package_TO_SOT_SMD:SOT-23'
const last = (n: number): Board => schaltung([['J1', 'Klemme', 'TB', '1:+12V 2:GND'], ...Array.from({ length: n }, (_, i): P[] => [[`Q${i + 1}`, 'AO3400A', FET, `1/G:G${i} 2/S:GND 3/D:LAST${i}`], [`J${i + 2}`, 'Klemme', 'TB', `1:+12V 2:LAST${i}`], [`R${i + 1}`, '10k', R, `1:G${i} 2:GND`]]).flat()])
const flow = (b: Board, n: number) => { for (let i = 0; i < n; i++) b = setNetCurrentTool(b, { net: `LAST${i}`, current: 1 }).board; return b }

console.log('Anteil des Geprüften')
{
  const c = valueCoverage(last(4)), d = valueCoverage(flow(last(4), 4)), few = valueCoverage(last(2))
  ok(c.power.open.join() === 'Q1,Q2,Q3,Q4' && !!c.doubt && /Strom nicht eingetragen/.test(c.text), c.text); ok(d.share > c.share && !d.power.open.length && !d.doubt, `mit Strömen: ${d.text}`); ok(few.power.open.length === 2 && !few.doubt, 'zwei offene Teile: genannt, aber sie halten nicht auf')
  const r = boardRelease(last(4)), s = boardRelease(flow(last(4), 4))
  ok(r.verdict !== 'bestellfertig' && r.decide.some(p => p.key === 'Leistungsteile nicht geprüft' && p.single) && /nur zu \d+ % geprüft/.test(r.text) && r.notChecked.some(t => /Grenzwerte der Bauteile zu/.test(t)), `Urteil nennt den Anteil: ${r.text}`)
  ok(!s.decide.some(p => p.key === 'Leistungsteile nicht geprüft') && !/nur zu/.test(s.text) && s.coverage.checked > r.coverage.checked, 'mit Strömen fällt der Punkt weg')
}
console.log('Netzspannung im Urteil')
{
  const n = boardRelease(schaltung([['J1', '230VAC', 'TB', '1:AC_L 2:AC_N'], ['F1', 'T1A 250V', 'Fuse', '1:AC_L 2:AC_LF'], ['PS1', 'IRM-05-5', 'PSU', '1/ACL:AC_LF 2/ACN:AC_N 3/-VO:GND 4/+VO:+5V']]))
  ok(n.confirm.some(t => /Netzspannung \(230 V\).*Elektrofachkraft/.test(t)), n.confirm.find(t => /Netzspannung/.test(t)) ?? 'fehlt'); ok(!boardRelease(last(1)).confirm.some(t => /Netzspannung/.test(t)), 'Kleinspannung: kein Wort davon')
}
console.log('Vorgaben, die zum Projekt gehören')
{
  const base = last(1), own = { ...flow(base, 1), netVolts: { '+12V': { min: 11, nom: 12, max: 15 } }, stackup: { id: 'JLC04161H-7628' } } as unknown as Board, i = inputsOf(own, base), back = withInputs(base, i)
  ok(i?.layers === 2 && !!i.rules?.netCurrent && Object.keys(i.rules).length <= 2 && back.board.rules?.netCurrent?.LAST0 === 1 && JSON.stringify(back.board.netVolts) === JSON.stringify(own.netVolts), `nur Abweichungen gemerkt: ${back.said.join(', ')}`); ok(inputsOf(base, base) === undefined, 'nichts eingetragen: nichts gemerkt')
  const four = withInputs({ ...base, copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'] }, i); ok(!four.board.stackup && !!four.board.netVolts && !four.said.includes('Lagenaufbau'), 'andere Lagenzahl: Aufbau gilt nicht mehr, Spannungen schon')
}
console.log(failed ? `\n${failed} FEHLER` : '\nUrteil und Vorgaben: alles in Ordnung'); process.exit(failed ? 1 : 0)
