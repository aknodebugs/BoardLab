// Wärme des Abwärtsreglers AP63200/AP63205: Verlust und Wärmewiderstand laut Datenblatt, Warnung und Frage schon im Entwurf.
// Quellen: Diodes DS41326 Rev. 2-2 (Bild 4, 5, 24; RθJA 89 K/W), TI SLVSDG6C (TPS54302, gleiches Gehäuse, RθJB 35 K/W).
//   npx tsx tests/reglerwaerme.ts
import './fixtures/heim'
import { dcdcOf, etaAt, icLoss } from '../src/core/thermal/losses'
import { findSeed } from '../src/core/parts/db'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol: number) => a !== undefined && Math.abs(a - b) <= tol

console.log('Gegen das Datenblatt')
const row = dcdcOf('AP63205WU-7')!, p5 = icLoss(row, 12, 5, 2)!, p3 = icLoss(row, 12, 3.3, 2)!
ok(near(60 + 89 * p5, 125, 1) && near(70 + 89 * p3, 125, 1), `Bild 24: 2 A bei 5 V bis 60 °C, bei 3,3 V bis 70 °C Umgebung – ${p5.toFixed(2)} und ${p3.toFixed(2)} W im Baustein`)
const total = (v: number, eta: number) => v * 2 * (1 / eta - 1)
ok(p5 < total(5, etaAt(row, 5)!) && p3 < total(3.3, etaAt(row, 3.3)!), `weniger als der ganze Verlust laut Bild 4 (${total(5, 0.91).toFixed(2)} W mit Spule)`)
ok(near(icLoss(row, 24, 5, 2)! - p5, total(5, 0.876) - total(5, 0.91), 0.02), 'bei 24 V Eingang so viel mehr, wie der Wirkungsgrad in Bild 5 fällt')
const seed = findSeed('AP63205WU', '', '')!
ok(seed.rthJB! < seed.rthJA! / 2 && /TPS54302/.test(seed.note ?? ''), 'RθJB ist nicht mehr RθJA (die Platine zählte sonst doppelt), Herkunft steht dabei')

const buck = (volts: number, out: number, amps: number) => ({ text: `Ein Abwärtswandler von ${volts} V auf ${out} V mit ${amps} A, Schraubklemmen für Ein- und Ausgang.`, functions: [{ kind: 'supply_in', name: 'Eingang', volts }, { kind: 'supply_out', name: 'Ausgang', volts: out, amps }] })
type Any = any
console.log('Entwurf 12 V → 5 V / 2 A')
{
  const s = new Session() as Any, a = buck(12, 5, 2); let p = await s.planDesign(a); const q = p.open_questions.find((x: Any) => x.field === 'regler.waerme')
  ok(!!q && /sehr warm/.test(q.question) && !p.ready, 'fragt vor dem Bau nach Dauer und Umgebung')
  let no = ''; try { await s.buildDesign({ approval: 'confirmed' }) } catch (e) { no = (e as Error).message } ok(/regler\.waerme|sehr warm/.test(no), 'ohne Antwort wird nicht gebaut')
  p = await s.planDesign({ ...a, answers: { 'regler.waerme': 'dauernd im Gehäuse oder in warmer Umgebung' } }); ok(/Kühlung des Schaltreglers/.test(JSON.stringify(p.coverage)), 'im Gehäuse: Kühlung bleibt als offener Punkt stehen')
  p = await s.planDesign({ ...a, answers: { 'regler.waerme': 'dauernd, frei an der Luft bei Raumtemperatur' } })
  ok(!p.open_questions.length && p.warnings.some((x: string) => /AP63205: 2 A dauernd.*rund 11\d °C \(Grenze 125 °C/.test(x)), 'nach der Antwort bleibt die Warnung im Plan: ' + p.warnings[0]?.slice(0, 120))
  await s.buildDesign({ approval: 'confirmed' }); const t = JSON.stringify(await s.stressTest({})), m = /U1 \(AP63205WU\): (\d+) mW ergeben (\d+) °C innen \(mit Unsicherheit bis (\d+) °C\)/.exec(t)
  ok(!!m && near(+m[1], 773, 10) && +m[2] > 40 + 0.77 * 89 - 5 && +m[2] < 125 && +m[3] > 125, `Belastungsprobe: ${m?.[1]} mW, ${m?.[2]} °C (bis ${m?.[3]} °C) – wärmer als auf der Prüfplatine des Herstellers (${Math.round(40 + 0.773 * 89)} °C)`)
  ok(/"title":"Temperatur von U1"[^}]*"missing"/.test(t) || /Temperatur von U1[^}]*missing/.test(t), 'weil die Unsicherheit über die Grenze reicht: nicht geprüft, nicht „hält"')
}
console.log('Unkritisch')
for (const [v, o, a] of [[12, 5, 1], [12, 5, 0.5], [24, 5, 2]] as const) { const p = await (new Session() as Any).planDesign(buck(v, o, a)); ok(!p.open_questions.some((x: Any) => x.field === 'regler.waerme') && !(p.warnings ?? []).some((x: string) => /erwärmen den Baustein/.test(x)), `${v} V → ${o} V / ${a} A: keine Frage`) }
console.log(failed ? `\n${failed} Fehler` : '\nReglerwärme: alles in Ordnung')
process.exit(failed ? 1 : 0)
