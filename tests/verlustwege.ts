// Eine Obergrenze für die Verlustleistung gibt es nur aus einem belegten Weg: Relaiskontakt, Z-Diode in Flussrichtung, Optokoppler ohne
// Vorwiderstand und Regler zwischen Spannungen mit verschiedenem Vorzeichen bleiben sonst offen. Dazu das Ergebnis der Wärmerechnung ohne Kupferweg.
//   npx tsx tests/verlustwege.ts
import { netCurrents } from '../src/core/current/ampacity'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board } from '../src/core/model'
import { classify } from '../src/core/packages'
import { autoPowers } from '../src/core/thermal/autoPower'
import { powerThermal } from '../src/mcp/layoutTools'
import { Session } from '../src/mcp/session'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R = 'Resistor_SMD:R_0805_2012Metric', SOT = 'Package_TO_SOT_SMD:SOT-23', J = (net: string, ref = 'J1'): P => [ref, 'Klemme', 'TerminalBlock', `1:${net} 2:GND`]
const loss = (l: P[], volts: Record<string, number>, ref: string) => {
  let b = schaltung(l); for (const [net, v] of Object.entries(volts)) b = setNetVoltageTool(b, { net, volts: v }).board
  const p = autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])), currents: netCurrents(b) } as never).find(x => x.ref === ref)!
  return { ...p, open: p.how === 'offen' || !!p.vague, hi: p.basis?.hi, says: `${p.how}${p.vague ? ` (${p.vague})` : ''}, ${p.w?.toFixed(4) ?? '–'} W: ${String(p.note).slice(0, 110)}` }
}

console.log('Relais: Spule und Kontakt')
{
  // Q3 schaltet die Schiene auf SW, ein Taster steuert ihn. Dahinter hängt entweder die Spule oder der Kontakt des Relais
  const via = (pins: string, more: P[] = [J('AUS', 'J3')]) => loss([J('+24V'), ['Q3', 'AO3401A', SOT, '1/G:G3 2/S:+24V 3/D:SW'], ['SW1', 'Taster', 'Button', '1:G3 2:GND'], ['K1', 'SRD-24VDC-SL-C', 'Relay', pins], ...more], { '+24V': 24 }, 'Q3')
  const coil = via('A1/A1:SW A2/A2:GND 11/COM:X1 14/NO:X2'), out = via('A1/A1:+24V A2/A2:GND 11/COM:SW 14/NO:AUS'), num = via('A1:SW A2:GND 11:X1 14:X2'), numOut = via('A1:+24V A2:GND 11:SW 14:AUS'), plain = via('1:SW 2:GND 3:X1 4:X2')
  ok(!coil.open && coil.hi! < 0.3, `Schalter vor der Spule: ${coil.says}`); ok(!num.open, `Spule nur nach Pinnummer A1/A2: ${num.says}`)
  ok(out.open, `Schalter vor dem Kontakt, dahinter eine Klemme: ${out.says}`); ok(numOut.open, `Kontakt nur nach Pinnummer: ${numOut.says}`); ok(plain.open, `Spule nicht erkennbar: ${plain.says}`)
  const lamp = via('A1/A1:+24V A2/A2:GND 11/COM:SW 14/NO:AUS', [['R5', '2.4k', R, '1:AUS 2:GND']]); ok(!lamp.open, `hinter dem Kontakt nur 2,4 kΩ: der Weg geht weiter, ${lamp.says}`)
}
console.log('Z-Diode')
{
  const z = (r: string, pins: string, v = 12) => loss([J('+12V'), ['R1', r, R, '1:+12V 2:A'], ['D1', 'BZT52C5V6', 'Diode_SMD:D_SOD-123', pins]], { '+12V': v }, 'D1')
  const fwd = z('10Ω', '1/K:GND 2/A:A'), small = z('10k', '1/K:GND 2/A:A'), block = z('10k', '1/K:A 2/A:GND', 3.3), clamp = z('1k', '1/K:A 2/A:GND')
  ok(!/sperrt/.test(fwd.note) && (fwd.open || fwd.hi! > 0.5), `in Flussrichtung über 10 Ω an 12 V: ${fwd.says}`); ok(!/sperrt/.test(small.note) && !small.open && small.hi! > 0.0005, `in Flussrichtung über 10 kΩ: ${small.says}`)
  ok(/sperrt/.test(block.note), `3,3 V an 5,6 V in Sperrrichtung: ${block.says}`); ok(!/sperrt/.test(clamp.note) && clamp.hi! > 0.02, `klemmt an 12 V: ${clamp.says}`)
}
console.log('Optokoppler')
{
  const o = (pins: string, more: P[] = []) => loss([J('+24V'), J('+5V', 'J2'), ['U1', 'PC817', 'Package_DIP:DIP-4', pins], ['R2', '10k', R, '1:+5V 2:OUT'], ...more], { '+24V': 24, '+5V': 5 }, 'U1'), led: P = ['R1', '2.2k', R, '1:+24V 2:LED']
  const good = o('1/A:LED 2/K:GND 3/E:GND 4/C:OUT', [led]), bare = o('1/A:+24V 2/K:GND 3/E:GND 4/C:OUT'), noName = o('1:+24V 2:GND 3:GND 4:OUT'), swap = o('1/C:OUT 2/A:+24V 3/E:GND 4/K:GND'), hard = o('1/A:LED 2/K:GND 3/E:GND 4/C:+24V', [led])
  ok(!good.open && good.hi! < 0.05, `mit Vorwiderstand: ${good.says}`); ok(bare.open, `LED direkt an 24 V: ${bare.says}`); ok(noName.open, `Pins ohne Namen: ${noName.says}`); ok(swap.open, `Kollektor steht vor der Anode, LED direkt an 24 V: ${swap.says}`); ok(hard.open, `Transistor ohne Lastwiderstand an 24 V: ${hard.says}`)
}
console.log('Regler mit verschiedenen Vorzeichen')
{
  const reg = (v: Record<string, number>, inp: string, out: string) => loss([J(inp), ['U2', inp[0] === '-' && out[0] === '-' ? 'LM7905' : 'AMS1117-5.0', 'Package_TO_SOT_SMD:SOT-223', `1/GND:GND 2/VOUT:${out} 3/VIN:${inp}`], ['R1', '100Ω', R, `1:${out} 2:GND`]], v, 'U2')
  const wrong = reg({ '-15V': -15, '+5V': 5 }, '-15V', '+5V'), neg = reg({ '-15V': -15, '-5V': -5 }, '-15V', '-5V'), pos = reg({ '+15V': 15, '+5V': 5 }, '+15V', '+5V')
  ok(wrong.how === 'offen', `−15 V auf +5 V: ${wrong.says}`); ok(!pos.open && pos.w! > 0.1, `+15 V auf +5 V: ${pos.says}`); ok(!neg.open && Math.abs(neg.w! - pos.w!) < 0.3 * pos.w!, `−15 V auf −5 V: ${neg.says}`)
}
console.log('Wärmerechnung ohne Kupferweg')
{
  const board = (track: boolean): Board => { const b = schaltung([['C1', '10uF', R, '1:+5V 2:GND'], ['J2', 'Klemme', 'TB', '1:+5V 2:GND']]), [p, q] = b.footprints.map(f => f.pads[0]); p.at = { x: 10, y: 10 }; q.at = { x: 30, y: 10 }; b.outline = [[{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }]]; b.bbox = { minX: 0, minY: 0, maxX: 80, maxY: 60 }; if (track) b.tracks.push({ layer: 'F.Cu', a: p.at, b: q.at, w: 2, net: p.net }); return b }
  const run = (track: boolean) => { const s = new Session(); s.board = board(track); return powerThermal(s, { nets: [{ net: '+5V', from: ['C1.1'], to: [{ pads: ['J2.1'], amps: 2 }] }], powers: {} }) as { steady_state: unknown; board_max_c?: number | null; warning?: string } }
  const none = run(false), good = run(true); ok(none.steady_state !== true && none.board_max_c == null && /nicht verbunden/.test(none.warning ?? ''), `nicht verlegt: ${JSON.stringify([none.steady_state, none.board_max_c, none.warning])}`); ok(good.steady_state === true && good.board_max_c! > 25 && !good.warning, `verlegt: ${good.board_max_c} °C`)
}
console.log(failed ? `${failed} Fehler` : 'alles ok'); process.exit(failed ? 1 : 0)
