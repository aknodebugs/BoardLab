// Eingaben im Gehäuse-Schritt und Maß-Umschaltung der Skizze.
//   npx tsx tests/caseFields.ts
import { emptySketch, measure, type SkConstraint } from '../src/core/sketch/sketch'
import { readNum } from '../src/renderer/src/caseFields'
import { switchDriven } from '../src/renderer/src/sketchMode'

let failed = 0
const ok = (c: boolean, m: string) => { if (c) console.log('  ok  ' + m); else { failed++; console.log('  FEHLER  ' + m) } }
ok(readNum('0,5') === 0.5 && readNum(' 12.25 ') === 12.25 && readNum('-3') === -3, 'Komma und Punkt werden gelesen')
ok([ '', '-', 'abc', '1,2,3', '5 W', 'NaN'].every(t => readNum(t) === undefined), 'Unfertiges und Unlesbares ergibt keine Zahl (nie NaN)')
const s = { ...emptySketch(), points: [{ id: 1, x: 0, y: 0 }, { id: 2, x: 12, y: 0 }] } as ReturnType<typeof emptySketch>
const c = { id: 5, t: 'distance', p: 1, q: 2, dir: 'h', v: 7, driven: true, off: { x: 0, y: 0 }, expr: '=a' } as unknown as SkConstraint
const n = switchDriven(s, c) as SkConstraint & { v: number; driven?: boolean; expr?: string }
ok(Math.abs(measure(s, c)) === 12 && Math.abs(n.v) === 12 && !n.driven && n.expr === undefined, `festlegend gilt das gezeigte Maß (${n.v} statt 7)`)
ok((switchDriven(s, n) as { driven?: boolean }).driven === true, 'und zurück zum Anzeigemaß')
if (failed) { console.log(`\n${failed} FEHLER`); process.exit(1) }
console.log('\nEingaben: alles in Ordnung')
