// Befunde zur Leitungsführung (lose Enden, Paare, dünne Versorgung, Kondensator am Modul) an selbst gebauten Platinen:  npx tsx tests/layoutChecks.ts
import { layoutChecks } from '../src/core/quality/layoutChecks'
import { runChecks } from '../src/core/checks'
import { rulesOf } from '../src/core/rules'
import { Mini } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const ends = (m: Mini, net: string, y: number, i: number, x1 = 45) => m.part(`U${i}`, { x: 5, y }, [{ n: '1', x: 0, y: 0, net }]).part(`U${i + 1}`, { x: x1, y }, [{ n: '1', x: 0, y: 0, net }])
const find = (m: Mini, re: RegExp) => layoutChecks({ ...m.board }).find(f => re.test(f.title))

{
  const m = new Mini(); ends(m, 'A', 10, 1).track('A', [[5, 10], [45, 10]])
  ok(layoutChecks({ ...m.board }).length === 0, 'saubere Verbindung: kein Befund')
  m.track('A', [[20, 10], [20, 10.3]]); ok(!find(m, /Lose/), 'Stummel unter 0,5 mm wird nicht gemeldet')
  m.track('A', [[30, 10], [30, 16]]); const f = find(m, /Lose/)
  ok(f?.at?.y === 16 && f.severity === 'info' && /x 30, y 16/.test(f.detail), 'loses Ende mit Ort gemeldet')
}
{
  const pair = (gap: number, a = 'USB_DP', b = 'USB_DM', len = 45) => { const m = new Mini(80, 40); ends(m, a, 10, 1, len).track(a, [[5, 10], [len, 10]]); ends(m, b, 10 + gap, 3, len).track(b, [[5, 10 + gap], [len, 10 + gap]]); return m }
  const f = find(pair(5), /^Paar/)
  ok(f?.severity === 'warn' && /in den Regeln ist es kein Paar/.test(f.detail), 'getrenntes USB-Paar ohne Regel: Warnung, die das fehlende Paar nennt')
  ok(!find(pair(0.4), /^Paar/) && !find(pair(5, 'USB_DP', 'USB_DM', 12), /^Paar/), 'gekoppelt oder sehr kurz: kein Befund')
  ok(!find(pair(5, 'CANH', 'CANL'), /^Paar/) && find(pair(5, 'CANH', 'CANL', 75), /^Paar/)?.severity === 'info', 'CAN: erst ab 60 mm ein Hinweis')
  const l = pair(5); l.board = { ...l.board, rules: { ...rulesOf(l.board), diffPairs: [{ name: 'USB', p: 'USB_DP', n: 'USB_DM', gap: 0.2 }] } }
  ok(!/in den Regeln ist es kein Paar/.test(find(l, /^Paar/)!.detail), 'Paar aus den Regeln: ohne diesen Zusatz')
}
{
  const rail = (w: number, amps?: number) => { const m = new Mini(); ends(m, '+3V3', 10, 1).track('+3V3', [[5, 10], [45, 10]], w); if (amps) m.board = { ...m.board, rules: { ...rulesOf(m.board), netCurrent: { '+3V3': amps } } }; return m }
  ok(find(rail(0.15), /^Versorgung/)?.severity === 'info' && !find(rail(0.5), /^Versorgung/), 'ohne Stromangabe: 0,15 mm auf 40 mm ein Hinweis, 0,5 mm nicht')
  ok(find(rail(0.08), /^Versorgung/)?.severity === 'warn', 'über 200 mΩ eine Warnung')
  const f = find(rail(0.3, 2), /^Versorgung/); ok(f?.severity === 'warn' && /131 mV \(4 % von 3,3 V\)/.test(f.detail), `mit 2 A: Abfall gerechnet (${f?.detail.match(/Bei[^.]*\./)?.[0]})`)
  ok(!find(rail(0.15, 0.05), /^Versorgung/), 'mit 50 mA ist dieselbe dünne Bahn unauffällig')
}
{
  const mod = (cx: number, value: string, pin = 'VDD') => { const m = new Mini(); m.part('U1', { x: 20, y: 15 }, [{ n: '1', x: -4, y: 0, net: '+3V3' }, { n: '2', x: 4, y: 0, net: 'GND' }, { n: '3', x: 0, y: 4, net: 'S' }, { n: '4', x: 0, y: -4, net: 'T' }, { n: '5', x: 4, y: 4, net: 'GND' }], { value }); m.board.footprints[0].pads[0].pin = pin; return m.two('C1', cx, 15, 'GND', '+3V3', { value: '10uF' }) }
  ok(find(mod(3, 'ESP32-C3-WROOM-02'), /Kondensator C1 weit/)?.refs?.join() === 'C1,U1', 'Kondensator 11 mm vom Funkmodul: Warnung')
  ok(!find(mod(14, 'ESP32-C3-WROOM-02'), /Kondensator/) && !!find(mod(3, 'AP2112K-3.3', 'VIN'), /Kondensator C1 weit/), 'nah am Modul in Ordnung, am Regler gilt dasselbe')
  ok(!find(mod(3, 'AP63203', 'FB'), /Kondensator/), 'Rückführungspin eines Reglers zählt nicht')
  ok(runChecks({ ...mod(3, 'ESP32-C3-WROOM-02').board }).some(f => f.category === 'Layout'), 'Befunde stehen in der Prüfliste der App')
}
if (failed) { console.log(`${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('Alles in Ordnung')
