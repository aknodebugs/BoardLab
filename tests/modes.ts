// Arbeitsmodi: was sie ausblenden, was immer sichtbar bleibt, wer beim Start gefragt wird; Bereiche der Prüfung.
//   npx tsx tests/modes.ts
import { MODES, startMode, stepShown, type Mode } from '../src/renderer/src/modes'
import { STEPS, type Tab } from '../src/renderer/src/tabs'
import { areaOfDrc, stepCounts } from '../src/renderer/src/statusJob'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import { runDrc } from '../src/core/drc'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const ids = STEPS.flatMap(g => g.items.map(i => i[0])), shown = (m: Mode, now: Tab = 'view', bad: Tab[] = []) => ids.filter(t => stepShown(m, t, now, bad.includes(t))).join()
ok(shown('order') === 'view,checks,measure,bom', `Prüfen & Bestellen: ${shown('order')}`)
ok(shown('develop') === ids.filter(t => t !== 'emc').join() && shown('all') === ids.join(), 'Entwickeln ohne EMV, Experte mit allem')
ok(MODES.every(m => ids.every(t => stepShown(m.id, t, t, false) && stepShown(m.id, t, 'view', true))), 'der offene Schritt und jeder Schritt mit Fehler stehen in jedem Modus da')
ok(MODES.every(m => ['view', 'checks', 'bom'].every(t => stepShown(m.id, t as Tab, 'case', false))), 'Ansicht, Prüfung und Export blendet kein Modus aus')
const s = (a: string | null, b: boolean) => { const r = startMode(a, b); return r.mode + (r.ask ? '?' : '') }
ok(s(null, false) === 'all?' && s('ask', true) === 'all?', 'neu oder noch nicht beantwortet: fragen, bis dahin alles zeigen')
ok(s(null, true) === 'all' && s('order', true) === 'order' && s('quatsch', true) === 'all', 'wer BoardLab schon benutzt, behält alles; die Wahl bleibt gemerkt')

// Kein Verstoß geht beim Verteilen auf die Bereiche verloren
const b = importKicadPcb(demoKicadPcb(), 'Demo'), broken = { ...b, tracks: b.tracks.slice(6), vias: b.vias.map((v, i) => i ? v : { ...v, drill: v.d - 0.02 }) }, drc = runDrc(broken), c = stepCounts(broken)
const n = (id: string) => drc.violations.filter(v => areaOfDrc(v.kind) === id).length, m = (id: string) => { const x = c.marks.find(k => k.id === id)!; return x.errors + x.warns }
ok(drc.violations.length > 0 && n('conn') === m('conn') && n('rules') === m('rules') && n('fab') <= m('fab'), `Häkchen und Bereiche zählen dasselbe: ${['conn', 'rules', 'fab'].map(x => `${x} ${n(x)}`).join(', ')}`)
console.log(failed ? `\n${failed} Fehler` : '\nArbeitsmodi: alles in Ordnung'); process.exit(failed ? 1 : 0)
