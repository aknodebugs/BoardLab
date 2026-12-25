// Schaltungssimulator gegen Handrechnungen prüfen:  npx tsx tests/circuit.ts
import { CircuitSim, runTransient, dc, type Circuit, type Elem, type Wave } from '../src/core/circuit/sim'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol
const mk = (nodes: string[], elems: Elem[]): Circuit => ({ nodes: ['0', ...nodes], elems })
const V = (ref: string, a: number, v: number | Wave): Elem => ({ t: 'V', ref, a, b: 0, wave: typeof v === 'number' ? dc(v) : v, rs: 0.001 })
const R = (ref: string, a: number, b: number, r: number): Elem => ({ t: 'R', ref, a, b, r })
const op = (c: Circuit) => { const s = new CircuitSim(c); const conv = s.operatingPoint(); return { s, conv } }

// 1) Spannungsteiler
{
  const { s, conv } = op(mk(['in', 'mid'], [V('V1', 1, 12), R('R1', 1, 2, 10e3), R('R2', 2, 0, 5e3)]))
  ok(conv && near(s.v(2), 4, 1e-3) && near(s.cur[1], 0.8e-3, 1e-6), `Spannungsteiler: ${s.v(2).toFixed(4)} V (soll 4), ${(s.cur[1] * 1e3).toFixed(3)} mA`)
  ok(near(s.pow[0], 12 * 0.8e-3, 1e-5) && near(s.pow[1] + s.pow[2], 9.6e-3, 1e-5), 'Leistungsbilanz Quelle = Widerstände')
}
// 2) RC-Aufladung: nach τ auf 63,2 %
{
  const pulse: Wave = { kind: 'pwm', v0: 0, v1: 5, f: 10, duty: 0.9, tr: 1e-6 }
  const c = mk(['in', 'out'], [V('V1', 1, pulse), R('R1', 1, 2, 1e3), { t: 'C', ref: 'C1', a: 2, b: 0, c: 1e-6 }])
  const r = runTransient(c, { duration: 5e-3, samples: 2001 })
  const at = (ms: number) => r.v[2][Math.round(ms / 5 * 2000)]
  console.log(`RC (τ = 1 ms): nach 1 ms ${at(1).toFixed(3)} V (soll 3,161), nach 3 ms ${at(3).toFixed(3)} V (soll 4,751), ${r.ms} ms Rechenzeit`)
  ok(near(at(1), 5 * (1 - Math.exp(-1)), 0.03) && near(at(3), 5 * (1 - Math.exp(-3)), 0.02), 'RC-Ladekurve stimmt')
}
// 3) RL-Stromanstieg
{
  const pulse: Wave = { kind: 'pwm', v0: 0, v1: 10, f: 10, duty: 0.9, tr: 1e-6 }
  const c = mk(['in', 'x'], [V('V1', 1, pulse), R('R1', 1, 2, 10), { t: 'L', ref: 'L1', a: 2, b: 0, l: 10e-3, rs: 0 }])
  const r = runTransient(c, { duration: 5e-3, samples: 2001 })
  const i1 = r.i[2][Math.round(1 / 5 * 2000)]
  ok(near(i1, 1 * (1 - Math.exp(-1)), 0.01), `RL (τ = 1 ms): Strom nach 1 ms ${i1.toFixed(3)} A (soll 0,632)`)
}
// 4) Diode und LED mit Vorwiderstand
{
  const d = op(mk(['in', 'a'], [V('V1', 1, 5), R('R1', 1, 2, 1e3), { t: 'D', ref: 'D1', a: 2, k: 0, is: 2.5e-9, n: 1.75, rs: 0 }]))
  ok(d.conv && d.s.v(2) > 0.55 && d.s.v(2) < 0.75, `Diode: ${d.s.v(2).toFixed(3)} V Flussspannung bei ${(d.s.cur[2] * 1e3).toFixed(2)} mA`)
  const l = op(mk(['in', 'a'], [V('V1', 1, 5), R('R1', 1, 2, 330), { t: 'D', ref: 'D1', a: 2, k: 0, is: 1e-18, n: 1.9, rs: 0 }]))
  ok(l.conv && l.s.v(2) > 1.7 && l.s.v(2) < 2.0 && near(l.s.cur[2], (5 - l.s.v(2)) / 330, 1e-5), `LED rot: ${l.s.v(2).toFixed(2)} V, ${(l.s.cur[2] * 1e3).toFixed(1)} mA`)
  const rev = op(mk(['in', 'a'], [V('V1', 1, 5), R('R1', 1, 2, 1e3), { t: 'D', ref: 'D1', a: 0, k: 2, is: 2.5e-9, n: 1.75, rs: 0 }]))
  ok(rev.conv && near(rev.s.v(2), 5, 0.01), 'Diode in Sperrrichtung sperrt')
}
// 5) NPN als Schalter (BC547): gesättigt und gesperrt
{
  const q = (vb: number) => op(mk(['vcc', 'c', 'b', 'drv'], [V('V1', 1, 12), V('V2', 4, vb), R('RC', 1, 2, 1e3), R('RB', 4, 3, 10e3), { t: 'Q', ref: 'Q1', c: 2, b: 3, e: 0, pnp: false, bf: 200, is: 1e-14 }]))
  const on = q(3.3), off = q(0)
  console.log(`NPN: ein → Uce ${on.s.v(2).toFixed(3)} V, Ube ${on.s.v(3).toFixed(3)} V, Ic ${(on.s.cur[4] * 1e3).toFixed(2)} mA · aus → Uce ${off.s.v(2).toFixed(2)} V`)
  ok(on.conv && on.s.v(2) < 0.3 && on.s.v(3) > 0.6 && on.s.v(3) < 0.8 && near(on.s.cur[4], 11.9e-3, 0.4e-3), 'NPN gesättigt: Uce klein, Ic ≈ 12 mA')
  ok(off.conv && near(off.s.v(2), 12, 0.01), 'NPN gesperrt: Uce = 12 V')
}
// 6) P-Kanal-High-Side-Schalter wie auf dem Sternenhimmel-Board: BC547 zieht das Gate des IRF4905 nach Masse
{
  const kp = 1 / (0.02 * (12 - 3)) // Rds(on) 20 mΩ bei den 12 V, die das Gate wirklich bekommt
  const build = (vdrv: number) => mk(['v12', 'gate', 'out', 'b', 'drv'], [
    V('V1', 1, 12), V('V2', 5, vdrv),
    R('Rpull', 1, 2, 10e3), R('Rb', 5, 4, 1e3), R('Rload', 3, 0, 4),
    { t: 'Q', ref: 'Q1', c: 2, b: 4, e: 0, pnp: false, bf: 200, is: 1e-14 },
    { t: 'M', ref: 'Q5', d: 3, g: 2, s: 1, p: true, vth: 3, kp }
  ])
  const on = op(build(3.3)), off = op(build(0))
  const iLoad = on.s.v(3) / 4
  console.log(`P-Kanal ein: Ausgang ${on.s.v(3).toFixed(3)} V, Laststrom ${iLoad.toFixed(3)} A, Verlust im MOSFET ${(on.s.pow[6] * 1e3).toFixed(0)} mW (I²·Rds = ${(iLoad * iLoad * 0.02 * 1e3).toFixed(0)} mW bei voller Ansteuerung) · aus: Ausgang ${off.s.v(3).toFixed(4)} V`)
  ok(on.conv && on.s.v(3) > 11.9 && near(iLoad, 3, 0.03), 'P-Kanal eingeschaltet: 12 V an der Last, 3 A')
  ok(near(on.s.pow[6], iLoad * iLoad * 0.02, 0.01), 'Verlustleistung = I²·Rds(on) bei der anliegenden Gate-Spannung')
  ok(off.conv && off.s.v(3) < 0.01, 'P-Kanal ausgeschaltet: Last stromlos')
}
// 7) N-Kanal mit PWM: Mittelwert folgt dem Tastgrad
{
  const kp = 1 / (0.0033 * (10 - 2))
  const pwm: Wave = { kind: 'pwm', v0: 0, v1: 10, f: 1000, duty: 0.3, tr: 2e-6 }
  const c = mk(['v12', 'd', 'g'], [V('V1', 1, 12), V('VG', 3, pwm), R('RL', 1, 2, 6), { t: 'M', ref: 'Q1', d: 2, g: 3, s: 0, p: false, vth: 2, kp }])
  const r = runTransient(c, { duration: 5e-3, samples: 2001, maxStep: 1e-6 })
  let sum = 0; for (let k = 0; k < r.t.length; k++) sum += r.i[2][k]
  const iAvg = sum / r.t.length
  console.log(`PWM 30 %: mittlerer Laststrom ${iAvg.toFixed(3)} A (soll 0,3 × 2 A = 0,600), mittlere Verlustleistung im MOSFET ${(r.pAvg[3] * 1e3).toFixed(1)} mW, ${r.ms} ms, nicht konvergiert: ${r.failed}`)
  ok(near(iAvg, 0.6, 0.02) && r.failed === 0, 'PWM-Mittelwert stimmt')
  ok(r.pAvg[3] > 0.003 && r.pAvg[3] < 0.02, 'MOSFET-Verlust: Leitverlust 4 mW plus Schaltanteil')
}
// 8) Linearregler und Schaltregler
{
  const reg = (switching: boolean, vin: number) => op(mk(['in', 'out'], [V('V1', 1, vin), R('RL', 2, 0, 10), { t: 'REG', ref: 'U1', in: 1, out: 2, gnd: 0, vset: 5, dropout: switching ? 1.5 : 2, iq: 0.005, eff: 0.9, switching }]))
  const lin = reg(false, 12), sw = reg(true, 12), drop = reg(false, 6)
  console.log(`Linearregler 12 → 5 V an 10 Ω: Ausgang ${lin.s.v(2).toFixed(3)} V, Eingangsstrom ${(-lin.s.cur[0]).toFixed(3)} A, Verlust ${lin.s.pow[2].toFixed(2)} W (soll (12−5)·0,5 + 12·0,005 = 3,56) · Schaltregler: Eingangsstrom ${(-sw.s.cur[0]).toFixed(3)} A, Verlust ${sw.s.pow[2].toFixed(3)} W (soll 2,5·(1/0,9−1)+0,06 = 0,34)`)
  ok(lin.conv && near(lin.s.v(2), 5, 0.03) && near(lin.s.pow[2], 3.56, 0.08), 'Linearregler: Ausgang und Verlust')
  ok(sw.conv && near(-sw.s.cur[0], 2.5 / 0.9 / 12 + 0.005, 0.01) && near(sw.s.pow[2], 0.34, 0.04), 'Schaltregler: Eingangsstrom über Wirkungsgrad')
  ok(drop.conv && near(drop.s.v(2), 4, 0.05), `Dropout: bei 6 V Eingang nur ${drop.s.v(2).toFixed(2)} V am Ausgang`)
}
// 9) Schalter und Taster
{
  const c = mk(['v', 'x'], [V('V1', 1, 3.3), R('Rpu', 1, 2, 10e3), { t: 'SW', ref: 'SW1', a: 2, b: 0, closed: false, ron: 0.05 }])
  const s = new CircuitSim(c); s.operatingPoint()
  const open = s.v(2)
  ;(c.elems[2] as Extract<Elem, { t: 'SW' }>).closed = true
  s.step(1e-4)
  ok(near(open, 3.3, 0.01) && s.v(2) < 0.001, `Taster: offen ${open.toFixed(2)} V, gedrückt ${s.v(2).toFixed(4)} V`)
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
