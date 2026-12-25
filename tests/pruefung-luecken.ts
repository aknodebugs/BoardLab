// Fehler, die früher unbemerkt blieben: verpolte Freilaufdiode, getauschter Regler, Dauerspannung über der Reglergrenze, Sicherung am
// Stromnetz, halbe Pull-ups, „5V_VIN" als Schiene, abgebrochene Teilprüfungen.  npx tsx tests/pruefung-luecken.ts
// Sollwerte: AMS1117 höchstens 15 V am Eingang (Bauteildatenbank mit Quelle); Netz 230/400 V (IEC 60038); Pull-up mindestens (VDD − 0,4 V)/3 mA (UM10204, 7.1)
import { designReview } from '../src/core/review/review'
import { netVoltages, findMuxes } from '../src/core/review/voltages'
import { coveredByReview, deratingChecks } from '../src/core/review/derating'
import { powerChecks } from '../src/core/review/power'
import { orderCheck } from '../src/core/export/order'
import { partChecks } from '../src/core/parts/partChecks'
import { classify } from '../src/core/packages'
import { schematicLint } from '../src/core/schematic/connect'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad } from '../src/core/model'
import type { Schematic } from '../src/core/schematic/schematic'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type P = [ref: string, value: string, lib: string, pads: string]
/** pads: „Nummer/Name:Netz …"; ohne Netz bleibt der Pad offen */
function build(parts: P[]): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['']
  const net = (n: string) => { if (!n) return 0; const i = b.nets.indexOf(n); return i >= 0 ? i : b.nets.push(n) - 1 }
  parts.forEach(([ref, value, lib, pads], k) => {
    const l = pads.split(' ').map((t, i): Pad => { const [, num, pin, n] = /^([^/:]+)(?:\/([^:]+))?:(.*)$/.exec(t)!; return { num, ...(pin ? { pin } : {}), type: 'smd', shape: 'rect', at: { x: 5 + i, y: 3 * k }, local: { x: i, y: 0 }, rot: 0, size: { x: 0.5, y: 0.5 }, rratio: 0, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net: net(n) } })
    b.footprints.push({ ref, value, lib, at: { x: 5, y: 3 * k }, rot: 0, side: 'top', pads: l, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false } as unknown as Footprint)
  })
  return b
}
const finds = (p: P[], rule: string) => designReview(build(p)).filter(f => f.rule === rule && f.severity !== 'ok')
const kurz = (l: { severity: string; title: string }[]) => l.map(f => `${f.severity}: ${f.title}`).join(' | ') || 'nichts'

console.log('Freilaufdiode an einer geschalteten Last')
{
  const last = (d: string, q = '1/G:TOR 2/S:GND 3/D:AUS', v = '2N7002'): P[] => [['J1', 'Luefter', 'x:PinHeader_1x02', '1:+5V 2:AUS'], ['D1', '1N4148W', 'x:D_SOD-123', d], ['Q1', v, 'x:SOT-23', q], ['R1', '10k', 'x:R_0603', '1:TOR 2:GND']]
  const f = finds(last('1/K:AUS 2/A:+5V'), 'relay-diode'); ok(f.length === 1 && f[0].severity === 'error' && !!f[0].refs?.includes('D1'), `verpolt am MOSFET: ${kurz(f)}`)
  ok(finds(last('1/K:+5V 2/A:AUS'), 'relay-diode').length === 0, 'richtig herum: still')
  ok(finds(last('1/K:AUS 2/A:+5V', '1/B:TOR 2/E:GND 3/C:AUS', 'BC817'), 'relay-diode').length === 1, 'verpolt am NPN-Transistor')
  ok(finds(last('1/K:AUS 2/A:+5V', '1/G:TOR 2/S:+12V 3/D:AUS', 'AO3401'), 'relay-diode').length === 0, 'P-Kanal-Schalter an Plus: Diode als Oder-Verknüpfung, still')
  ok(finds(last('1:AUS 2:+5V'), 'relay-diode').length === 0, 'ohne Pinnamen wird nichts behauptet')
  const relais = finds([...last('1/K:AUS 2/A:+5V'), ['K1', 'G5V-1', 'x:Relay', '1:+5V 2:AUS 3:A 4:B']], 'relay-diode'); ok(relais.length === 1, `am Relais nur eine Meldung: ${relais.length}`)
}

console.log('Regler: Eingang und Ausgang')
{
  const reg = (i: string, o: string, v = 'AMS1117-3.3'): P[] => [['U1', v, 'x:SOT-223-3_TabPin2', `1/GND:GND 2/VOUT:${o} 3/VIN:${i}`], ['C1', '10uF 25V', 'x:C_0805', `1:${i} 2:GND`], ['C2', '10uF 25V', 'x:C_0805', `1:${o} 2:GND`]]
  const f = finds(reg('+3V3', '+5V'), 'reg-swapped'); ok(f.length === 1 && f[0].severity === 'error' && f[0].title.includes('vertauscht'), `getauscht: ${kurz(f)}`)
  ok(!finds(reg('+5V', '+3V3'), 'reg-swapped').length && !finds(reg('+4V', '+3V3'), 'reg-swapped').length && !finds(reg('VIN', '+3V3'), 'reg-swapped').length, 'richtig, knapp versorgt und mit unbekanntem Eingang: still')
  ok(!finds([['U1', 'MT3608', 'x:SOT-23-6', '1/SW:SW 2/GND:GND 3/FB:FB 4/EN:+5V 5/IN:+5V 6/VOUT:+12V']], 'reg-swapped').length, 'Aufwärtswandler darf am Ausgang höher liegen')
  const vin = finds(reg('+24V', '+3V3'), 'derate-vin'); ok(vin.length === 1 && vin[0].severity === 'error' && /24 V bei höchstens 15 V/.test(vin[0].title), `24 V am AMS1117: ${kurz(vin)}`)
  ok(!finds(reg('+12V', '+3V3'), 'derate-vin').length && !finds(reg('+5V', '+3V3'), 'derate-vin').length, '12 V und 5 V am AMS1117: still')
  const b = build(reg('+24V', '+3V3')), rv = designReview(b), pk = partChecks(b, new Map(b.footprints.map(f => [f.ref, classify(f)])), {}, {}).filter(f => /Eingangsspannung/.test(f.title))
  ok(pk.length === 1 && coveredByReview(rv, pk[0]), 'gleiche Meldung der Bauteilprüfung gilt als schon gemeldet')
}

console.log('Regler ohne bekannte Eingangsgrenze')
for (const v of ['LT1930', 'LT1373', 'LT3481', 'AP3441', 'LM3490', 'MT3608L']) {
  const b = build([['U1', v, 'x:SOT-23-5', '1/IN:+12V 2/GND:GND 3/EN:+12V 4/OUT:+5V 5/SW:SW']]), c = deratingChecks(b).filter(x => x.rule === 'derate-vin'), open = designReview(b).find(f => f.rule === 'derating-offen')
  ok(c.length === 1 && c[0].state === 'unknown' && /größte Eingangsspannung nicht bekannt/.test(open?.detail ?? '') && !!open?.unknown, `${v}: nicht geprüft, größte Eingangsspannung nicht bekannt`)
}

console.log('Sicherung am Stromnetz')
{
  const s = (v: string, nets = ['L', 'L_F'], more: P[] = []) => powerChecks(build([['J1', 'Netz 230V', 'x:TerminalBlock_1x02', `1:${nets[0]} 2:N`], ['F1', v, 'x:Fuse_5x20', `1:${nets[0]} 2:${nets[1]}`], ['PS1', 'HLK-PM01', 'x:HLK-PM01', `1/AC:${nets[1]} 2/AC:N 3/-V:GND 4/+V:+5V`], ...more])).filter(x => x.rule === 'fuse-voltage')
  const a = s('T2A 32V'); ok(a.length === 1 && a[0].state === 'error' && a[0].value === 230 && a[0].limit === 32, `32 V an 230 V: ${a[0]?.state} ${a[0]?.value}/${a[0]?.limit}`)
  ok(s('T2A 250V')[0]?.state === 'ok', '250 V an 230 V in Ordnung')
  ok(s('T2A')[0]?.state === 'unknown', 'ohne Nennspannung: nicht geprüft')
  const d = s('T2A 250V', ['L1', 'L1_F'], [['J2', 'Netz', 'x:TerminalBlock_1x02', '1:L2 2:L3']]); ok(d[0]?.state === 'unknown', `mehrere Außenleiter, 250 V: ${d[0]?.state} (${d[0]?.missing})`)
}

console.log('I²C: Pull-ups')
{
  const bus = (r: P[]): P[] => [['U1', 'STM32F103C8T6', 'x:LQFP-48', '1/VDD:+3V3 2/VSS:GND 3/PB6:SCL 4/PB7:SDA'], ['J1', 'I2C', 'x:PinHeader_1x04', '1:+3V3 2:GND 3:SCL 4:SDA'], ...r], r = (ref: string, v: string, n: string): P => [ref, v, 'x:R_0603', `1:+3V3 2:${n}`]
  const klein = finds(bus([r('R1', '330R', 'SCL'), r('R2', '4k7', 'SDA')]), 'i2c-pullup'); ok(klein.length === 1 && klein[0].severity === 'warn' && /zu klein/.test(klein[0].title), `330 Ω: ${kurz(klein)}`)
  const halb = finds(bus([r('R1', '4k7', 'SCL')]), 'i2c-pullup'); ok(halb.length === 1 && halb[0].severity === 'warn' && /SDA: Pull-up fehlt/.test(halb[0].title), `nur SCL hat einen: ${kurz(halb)}`)
  ok(finds(bus([]), 'i2c-pullup').every(f => f.severity === 'info'), 'gar keiner, Leitung geht zum Stecker: nur Hinweis')
  ok(!finds(bus([r('R1', '4k7', 'SCL'), r('R2', '4k7', 'SDA')]), 'i2c-pullup').length, 'beide 4,7 kΩ: still')
}

console.log('„5V_VIN" als Schiene oder als Eingang des 5-V-Wandlers')
{
  const at = (p: P[], n: string) => { const b = build(p); return netVoltages(b).get(b.nets.indexOf(n))?.v }
  const ldo = (v: string, o: string): P => ['U1', v, 'x:SOT-223-3_TabPin2', `1/GND:GND 2/VOUT:${o} 3/VIN:5V_VIN`]
  ok(at([ldo('AMS1117-3.3', '+3V3')], '5V_VIN') === 5, 'speist einen 3,3-V-Regler: 5 V')
  ok(at([ldo('AMS1117-5.0', '+5V')], '5V_VIN') === undefined, 'speist den 5-V-Regler: Spannung nicht bekannt')
  ok(at([ldo('AMS1117-3.3', '+3V3'), ['U2', 'AMS1117-5.0', 'x:SOT-223-3_TabPin2', '1/GND:GND 2/VOUT:+5V 3/VIN:5V_VIN']], '5V_VIN') === undefined, 'speist beide: nicht bekannt')
  ok(at([['J1', 'x', 'x:PinHeader_1x02', '1:5V_VIN 2:GND']], '5V_VIN') === undefined, 'ohne Regler daran: nicht bekannt')
}

console.log('Masse am Umschalter nach der gemeinsamen Regel')
{
  const b = build([['U1', 'TPS2121', 'x:VQFN', '1:PGND_1 2:PGND_1 3:+5V 4:VUSB 5:VOUT 6:VOUT'], ['J1', 'x', 'x:PinHeader_1x02', '1:VUSB 2:PGND_1']]), m = findMuxes(b)
  ok(m.length === 1 && b.nets[m[0].out] === 'VOUT' && !m[0].ins.some(n => /GND/.test(b.nets[n])), 'PGND_1 zählt als Masse')
}

console.log('Netznummer ohne Namen und abgebrochene Teilprüfungen')
{
  const teile: P[] = [['J1', 'Klemme', 'x:TerminalBlock_1x02', '1:+5V 2:GND'], ['U1', 'AMS1117-3.3', 'x:SOT-223-3_TabPin2', '1/GND:GND 2/VOUT:+3V3 3/VIN:+5V'], ['R1', '1k', 'x:R_0603', '1:+3V3 2:SIG'], ['F1', '1A', 'x:Fuse', '1:+5V 2:X']]
  const b = build(teile); for (const f of b.footprints) f.pads[0].net = 77
  let e = ''; let r: ReturnType<typeof orderCheck> | undefined; try { designReview(b); powerChecks(b); r = orderCheck(b) } catch (x) { e = (x as Error).message }
  ok(!e && !!r && !r.items.some(i => /Programmfehler/.test(i.detail)), `Pads an einer Netznummer ohne Namen${e ? ': ' + e : ''}`)
  // Kaputter Schaltplan: Die Entwurfsprüfung bricht ab, Regelprüfung und Teilenummern müssen trotzdem dastehen
  const k = build(teile); k.schematic = { symbols: [{ ref: 'U1', def: 'weg' }] } as unknown as Schematic
  const o = orderCheck(k), rev = o.areas.find(a => a.id === 'review')
  ok(rev?.state === 'unknown' && rev.unchecked > 0 && /Programmfehler/.test(rev.text), `Entwurfsprüfung abgebrochen: ${rev?.state}, „${rev?.text.slice(0, 60)}"`)
  ok(o.items.some(i => i.level === 'warn' && /nicht geprüft/.test(i.title) && !i.id) && o.level !== 'ok', 'als Warnung, die sich nicht freigeben lässt')
  ok(o.items.some(i => i.id === 'no-lcsc') && o.areas.some(a => a.id === 'connections'), 'die übrigen Prüfungen sind gelaufen')
  // Regelprüfung bricht ab: keine ihrer Aussagen darf als bestanden dastehen
  const d = build(teile); d.zones = [{ layer: 'F.Cu', net: 1, filled: true } as never]
  const q = orderCheck(d), st = (id: string) => q.areas.find(a => a.id === id)?.state
  ok(['rules', 'connections', 'outline'].every(x => st(x) === 'unknown' || st(x) === 'fail') && !q.items.some(i => i.level === 'ok' && /Regelprüfung/.test(i.title)), `Regelprüfung abgebrochen: ${['rules', 'connections', 'outline'].map(st).join(', ')}`)
}

console.log('Schaltplan: LED zwischen Plus und Masse')
{
  const zwei = (a: string, b: string) => ({ name: 'x', props: {}, pins: [{ num: '1', name: a, type: 'passive', at: { x: 0, y: 0 }, rot: 0, len: 0 }, { num: '2', name: b, type: 'passive', at: { x: 10, y: 0 }, rot: 0, len: 0 }], shapes: [], box: { x: 0, y: 0, w: 10, h: 2 } })
  const plan = (leds: [string, string, string][], rs: [string, string, string][]) => ({ defs: { 'x:LED': zwei('K', 'A'), 'x:R': zwei('1', '2') },
    symbols: [...leds.map(([ref], i) => ({ id: ref, ref, def: 'x:LED', value: 'LED rot', at: { x: 0, y: i * 10 }, rot: 0, props: {} })), ...rs.map(([ref], i) => ({ id: ref, ref, def: 'x:R', value: '1k', at: { x: 40, y: i * 10 }, rot: 0, props: {} }))],
    labels: [...leds.flatMap(([, k, a], i) => [{ at: { x: 0, y: i * 10 }, text: k }, { at: { x: 10, y: i * 10 }, text: a }]), ...rs.flatMap(([, k, a], i) => [{ at: { x: 40, y: i * 10 }, text: k }, { at: { x: 50, y: i * 10 }, text: a }])], wires: [], nc: [], junctions: [], texts: [] }) as unknown as Schematic
  const w = (s: Schematic) => schematicLint(s).filter(x => /LED ohne Vorwiderstand/.test(x.text)).map(x => x.text.split(':')[0]).join()
  ok(w(plan([['D1', 'GND', 'N1'], ['D3', 'GND', '+5V']], [['R1', '+5V', 'N1']])) === 'D3', 'D3 direkt an +5V wird gemeldet, D1 mit R1 nicht')
}
console.log(failed ? `\n${failed} Fehler` : '\nLücken der Prüfungen: alles in Ordnung')
process.exit(failed ? 1 : 0)
