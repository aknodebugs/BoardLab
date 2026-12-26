// Schnelle Fassung des Testsatzes tools/bench-design.ts: drei Entwürfe bauen und mit dem gespeicherten Stand vergleichen.
// Schlägt das fehl, ist die Güte der Entwürfe gesunken. Gewollte Änderung: npx tsx tools/bench-design.ts --speichern
import { buildWish, compare, measureWish, stored, WISHES } from '../tools/bench-design'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const old = stored()
ok(Object.keys(WISHES).length === 14 && Object.keys(WISHES).every(k => !!old[k]), 'für alle 14 Wünsche gibt es einen gespeicherten Stand')
ok(Object.values(old).every(r => r.misread === 0 && r.viaOver === 0), 'in allen 14: kein Aufdruck am falschen Anschluss, kein überlastetes Via')
for (const k of ['usb-led', 'akku', 'regler']) {
  const m = measureWish(buildWish(WISHES[k])), worse = compare(old[k], m).filter(c => c.worse)
  ok(!worse.length, `${k}: Note ${m.score}, offen ${m.open}, Regelfehler ${m.errors}${worse.length ? ' – schlechter: ' + worse.map(c => `${c.key} ${c.was} → ${c.now}`).join(', ') : ''}`)
}
const a = { open: 0, errors: 0, score: 60, railOhm: 50, pairRun: 0.8 }
ok(!compare(a, { ...a, score: 58 }).length && compare(a, { ...a, score: 50 })[0]?.worse === true && compare(a, { ...a, score: 70 })[0]?.worse === false, 'Vergleich: kleine Schwankung zählt nicht, Rückgang ja, Verbesserung ist keine Verschlechterung')
ok(compare(a, { ...a, open: 1 })[0]?.worse === true && compare(a, { ...a, pairRun: null })[0]?.worse === true, 'eine offene Verbindung oder ein nicht mehr messbarer Wert zählt sofort')
console.log(failed ? `\n${failed} FEHLER` : '\nAlles in Ordnung.'); process.exit(failed ? 1 : 0)
