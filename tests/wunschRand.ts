// Randfälle beim Lesen des Wunsches: Mengen „je Stück", Regler, Motorspannungen, Angaben der Funktionsliste:  npx tsx tests/wunschRand.ts
import { escCount } from '../src/core/design/esc'
import { feedFns } from '../src/core/design/feed'
import type { Fn } from '../src/core/design/functions'
import { planDesign } from '../src/core/design/plan'
import { parseRequirements } from '../src/core/design/requirements'
import { spread } from '../src/core/design/spread'
import { fullCoverage } from '../src/core/design/wish'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

console.log('Mengen je Stück')
for (const [t, want] of [['4 Rolläden, je Rolladen 2 Relais und Je 2 Taster', / 8 Relais und 8 Taster$/], ['Projekt: 4 Räume, je Raum 2 Relais, JE 3 Taster', /^Projekt: .* 8 Relais, 12 Taster$/], ['4 Rolläden, je Rolladen 2 Relais und je 2 Taster', / 8 Relais und 8 Taster$/]] as [string, RegExp][]) { const s = spread(t).text; ok(want.test(s), `„${t}" → „${s}"`) }

console.log('Zahl der Regler')
ok(escCount('Platine für sieben ESC an 12 V') === 7 && escCount('7 ESC') === 7 && escCount('acht bürstenlose Motoren') === 8, '„sieben ESC" sind sieben')

console.log('Spannung des Motors, die nicht über die Platine läuft')
{
  const cov = (t: string, more = {}) => { const r = { ...parseRequirements(t).req, ...more }; return fullCoverage(r, planDesign(r)) }
  const s = cov('ESP32 mit Schrittmotor 12 V an 24 V Netzteil'); ok(!s.unmet?.length && s.assumed.some(a => /^12 V .*Schrittmotor/.test(a)), 'Schrittmotor 12 V an 24 V: der Treiber begrenzt den Strom, keine Sperre')
  const p = cov('ESP32 mit Schrittmotor 36 V an 24 V Netzteil'); ok(!!p.unmet?.length, 'mehr Spannung als die Versorgung hat bleibt offen')
  const r = parseRequirements('Drohne mit 4 bürstenlosen Motoren 14,8 V, ESP32').req, e = { ...r, features: r.features.filter(f => f !== 'motor'), counts: { ...r.counts, motor: 0 }, motorVoltage: 14.8, missing: undefined, esc: 4 }, c = fullCoverage(e, planDesign(e))
  ok(planDesign(e).blocks.some(b => b.block.id === 'j_esc1') && !c.open.some(o => /^14,8 V/.test(o)) && c.assumed.some(a => /^14,8 V/.test(a)), 'fertige Regler: Die Motorspannung liegt am Akku, kein fehlender Treiber')
}

console.log('Funktionsliste: Abweichungen gehen in die Freigabe')
{
  const base = parseRequirements('ESP32 an 12 V'), fed = (...f: Partial<Fn>[]) => feedFns(base.req, base.known, f as Fn[], 'ESP32 an 12 V').assume.map(a => a.text).join(' | ')
  ok(/nicht für das genannte TMC2208/.test(fed({ kind: 'stepper', name: 'NEMA17 mit TMC 2208', count: 1 })) && !fed({ kind: 'stepper', name: 'NEMA17 mit TMC2209', count: 1 }), 'TMC2208 wird nicht still zum TMC2209')
  ok(/2 Relais neben anderen Lasten.*externes Relais/.test(fed({ kind: 'relay', name: 'Relais', count: 2, amps: 5 }, { kind: 'load', name: 'Pumpe', count: 1, amps: 1 })) && !fed({ kind: 'relay', name: 'Relais', count: 2, amps: 5 }), 'Relais neben Lasten: dass keines auf der Platine sitzt, steht da')
}
console.log(failed ? `\n${failed} FEHLER` : '\nAlles bestanden'); process.exit(failed ? 1 : 0)
