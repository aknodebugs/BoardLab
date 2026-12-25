// Mitlaufender Schaltungssimulator (circuit/sim.ts) gegen exakte Lösungen, eigene Integrationen und den Löser in core/sim:  npx tsx tests/circuitRef.ts
import { CircuitSim, runTransient, dc, type Circuit, type Elem, type SimResult, type Wave } from '../src/core/circuit/sim'
import { measure } from '../src/core/circuit/measure'
import { runSim } from '../src/core/sim/run'
import { VT_DEFAULT, type SimElem, type SimNetlist, type Wave as W2 } from '../src/core/sim/netlist'
import { diodeModel, ledModel, mosfetModel, bjtModel, zenerModel } from '../src/core/sim/models'

let bad = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) bad++ }
/** Vergleich mit einem Sollwert; tol relativ */
const eq = (what: string, got: number, want: number, tol: number, unit = '') => ok(Math.abs(got - want) <= tol * Math.abs(want), `${what}: ${+got.toPrecision(6)} ${unit} (soll ${+want.toPrecision(6)}, Abweichung ${((got / want - 1) * 100).toFixed(3)} %, erlaubt ${tol * 100} %)`)
const mk = (n: number, elems: Elem[]): Circuit => ({ nodes: Array.from({ length: n }, (_, i) => i ? `N${i}` : 'GND'), elems })
const V = (a: number, w: number | Wave, rs = 0, b = 0): Elem => ({ t: 'V', ref: 'V', a, b, wave: typeof w === 'number' ? dc(w) : w, rs })
const R = (a: number, b: number, r: number, ref = 'R'): Elem => ({ t: 'R', ref, a, b, r })
const C = (a: number, b: number, c: number): Elem => ({ t: 'C', ref: 'C', a, b, c })
const L = (a: number, b: number, l: number, rs = 0): Elem => ({ t: 'L', ref: 'L', a, b, l, rs })
const pwm = (v0: number, v1: number, f: number, duty: number, tr = 1e-6 / f): Wave => ({ kind: 'pwm', v0, v1, f, duty, tr })
const sine = (vp: number, f: number): Wave => ({ kind: 'sine', v0: -vp, v1: vp, f, duty: 0.5, tr: 0 })
const op = (c: Circuit) => { const s = new CircuitSim(c); const conv = s.operatingPoint(); ok(conv && s.failed === 0, 'Arbeitspunkt gefunden'); return s }
/** größte Abweichung eines Verlaufs von der exakten Kurve, bezogen auf scale */
const worst = (r: SimResult, y: ArrayLike<number>, f: (t: number) => number, scale: number) => { let e = 0; for (let k = 1; k < r.t.length; k++) e = Math.max(e, Math.abs(y[k] - f(r.t[k]))); return e / scale }
/** Sprung bei t = 0: PWM mit so langer Periode, dass nur die erste Flanke zählt. Anstieg 1 µs, Mitte bei 0,5 µs */
const step = (u: number): Wave => pwm(0, u, 1, 0.9), T0 = 0.5e-6

// ---- dieselbe Schaltung für den Löser in core/sim
const wave2 = (w: Wave): W2 => {
  if (w.kind === 'dc' || !(w.f > 0)) return { kind: 'dc', v: w.v1 }
  if (w.kind === 'sine') return { kind: 'sin', vo: (w.v0 + w.v1) / 2, va: (w.v1 - w.v0) / 2, f: w.f, td: 0 }
  const T = 1 / w.f, tr = Math.max(1e-6, w.tr * w.f) * T
  return { kind: 'pulse', v1: w.v0, v2: w.v1, td: 0, tr, tf: tr, pw: w.duty * T - tr, per: T }
}
function toEngine(c: Circuit): SimNetlist {
  const elems = c.elems.flatMap((e): SimElem[] => {
    switch (e.t) {
      case 'V': return [{ t: 'V', ref: e.ref, a: e.a, b: e.b, wave: wave2(e.wave), rs: e.rs }]
      case 'D': return [{ ...e, vt: VT_DEFAULT }]
      case 'Q': return [{ t: 'Q', ref: e.ref, a: e.c, b: e.e, g: e.b, is: e.is, bf: e.bf, br: e.br ?? 1, vaf: e.vaf ?? 0, ikf: e.ikf ?? 0, vt: VT_DEFAULT, pnp: e.pnp }]
      // die eingebaute Body-Diode als eigenes Element (0,75 V bei 1 A, 1 pA)
      case 'M': return [{ t: 'M', ref: e.ref, a: e.d, b: e.s, g: e.g, k: e.kp, vt0: e.vth, lambda: e.lambda!, nvt: e.nvt!, pmos: e.p }]
      case 'REG': return [{ t: 'REG', ref: e.ref, in: e.in, out: e.out, gnd: e.gnd, vset: e.vset, dropout: e.dropout, iq: e.iq, eff: e.eff, kind: e.switching ? 'buck' : 'ldo', rout: 0.05 }]
      case 'R': case 'C': case 'L': return [e]
      default: throw new Error(e.t)
    }
  })
  c.elems.forEach(e => { if (e.t === 'M') elems.push({ t: 'D', ref: e.ref + 'b', a: e.p ? e.d : e.s, k: e.p ? e.s : e.d, is: 1e-12, n: 0.75 / Math.log(1e12) / VT_DEFAULT, vt: VT_DEFAULT }) })
  return { nodes: c.nodes, elems }
}
/** Mittel und Spitze-Spitze eines Signals der Vergleichsrechnung zwischen t1 und t2 */
function engine(c: Circuit, tstop: number, sig: number[], t1: number, dtMax: number) {
  const r = runSim(toEngine(c), { tstop, dtMax, dtMin: dtMax * 1e-4, maxSteps: 400000, reltol: 1e-5, vntol: 1e-6, abstol: 1e-9 }, sig)
  if (r.status !== 0) throw new Error('Vergleichslöser: Status ' + r.status)
  return sig.map((_, j) => {
    const y = (k: number) => r.data[k * sig.length + j]
    let s = 0, lo = Infinity, hi = -Infinity, T = 0
    for (let k = 1; k < r.t.length; k++) if (r.t[k - 1] >= t1 - 1e-12) { const h = r.t[k] - r.t[k - 1]; s += (y(k) + y(k - 1)) / 2 * h; T += h; lo = Math.min(lo, y(k)); hi = Math.max(hi, y(k)) }
    return { mean: s / T, pp: hi - lo }
  })
}
const part = (r: SimResult, y: Float32Array, from: number) => { const k = r.t.findIndex(t => t >= from); return measure(r.t.subarray(k), y.subarray(k)) }

console.log('Lineare Netze gegen die geschlossene Lösung')
{
  for (const n of [101, 2001]) { // Genauigkeit darf nicht an der Zahl der Bildpunkte hängen
    const rc = runTransient(mk(3, [V(1, step(5)), R(1, 2, 1e3), C(2, 0, 1e-6)]), { duration: 5e-3, samples: n })
    const e1 = worst(rc, rc.v[2], t => 5 * (1 - Math.exp(-(t - T0) / 1e-3)), 5), e2 = worst(rc, rc.i[2], t => 5e-3 * Math.exp(-(t - T0) / 1e-3), 5e-3)
    ok(e1 < 2e-3 && e2 < 2e-3 && rc.failed === 0, `RC-Ladekurve, ${n} Punkte: Spannung höchstens ${(e1 * 100).toFixed(3)} %, Kondensatorstrom ${(e2 * 100).toFixed(3)} % daneben (u = U·(1 − e^(−t/RC)), i = U/R·e^(−t/RC))`)
    const rl = runTransient(mk(3, [V(1, step(5)), R(1, 2, 10), L(2, 0, 10e-3)]), { duration: 5e-3, samples: n })
    const e3 = worst(rl, rl.i[2], t => 0.5 * (1 - Math.exp(-(t - T0) / 1e-3)), 0.5)
    ok(e3 < 2e-3, `RL-Strom, ${n} Punkte: höchstens ${(e3 * 100).toFixed(3)} % daneben (i = U/R·(1 − e^(−t·R/L)))`)
    const a = 1e4, wd = Math.sqrt(1e9 - a * a), rlc = runTransient(mk(4, [V(1, step(5)), R(1, 2, 20), L(2, 3, 1e-3), C(3, 0, 1e-6)]), { duration: 1e-3, samples: n })
    const e4 = worst(rlc, rlc.v[3], t => 5 * (1 - Math.exp(-a * (t - T0)) * (Math.cos(wd * (t - T0)) + a / wd * Math.sin(wd * (t - T0)))), 5)
    ok(e4 < 3e-3, `RLC gedämpft, ${n} Punkte: höchstens ${(e4 * 100).toFixed(3)} % daneben (Lösung der Schwingungsgleichung)`)
  }
  // LC ohne Verlust: Frequenz und Amplitude über 50 Perioden
  const lc = runTransient(mk(3, [V(1, step(5)), L(1, 2, 1e-3), C(2, 0, 1e-6)]), { duration: 10e-3, samples: 4001 }), m = measure(lc.t, lc.v[2])
  eq('LC-Schwingung, Frequenz', m.freq!, 1 / (2 * Math.PI * Math.sqrt(1e-9)), 1e-3, 'Hz')
  eq('LC-Schwingung, Spitze-Spitze der letzten 10 Perioden (kein Schwund)', part(lc, lc.v[2], 8e-3).pp, 10, 5e-3, 'V')
}
console.log('Teiler, Strom- und Spannungsmesser')
{
  const s = op(mk(3, [V(1, 12), R(1, 2, 10e3), R(2, 0, 5e3), R(2, 0, 10e3)])), p = 1 / (1 / 5e3 + 1 / 10e3)
  eq('Teiler 10k/5k mit 10k Last', s.v(2), 12 * p / (10e3 + p), 1e-5, 'V'); eq('Laststrom', s.cur[3], 12 * p / (10e3 + p) / 10e3, 1e-5, 'A')
  eq('hochohmiger Teiler 10 MOhm/10 MOhm', op(mk(3, [V(1, 5), R(1, 2, 1e7), R(2, 0, 1e7)])).v(2), 2.5, 1e-3, 'V')
  eq('Shunt 10 mOhm bei 1 A', op(mk(3, [V(1, 12), R(1, 2, 0.01), R(2, 0, 11.99)])).cur[1], 1, 1e-6, 'A')
}
console.log('Diode, LED und Z-Diode mit Vorwiderstand gegen die Nullstelle der Maschengleichung')
{
  const solve = (u: number, r: number, d: { is: number; n: number; rs: number }) => { let lo = 0, hi = u / r; for (let k = 0; k < 200; k++) { const i = (lo + hi) / 2; if (i * (r + d.rs) + d.n * VT_DEFAULT * Math.log(i / d.is + 1) > u) hi = i; else lo = i } return lo }
  for (const [name, el, u, r] of [['LED rot, 5 V, 330 Ohm', ledModel('LED red').el, 5, 330], ['LED blau, 12 V, 1 kOhm', ledModel('LED blue').el, 12, 1e3], ['1N4148, 5 V, 1 kOhm', diodeModel('1N4148').el, 5, 1e3], ['SS34, 12 V, 6 Ohm', diodeModel('SS34').el, 12, 6], ['1N4007, 325 V, 1 kOhm', diodeModel('1N4007').el, 325, 1e3]] as const) {
    const s = op(mk(3, [V(1, u), R(1, 2, r), { t: 'D', ref: 'D', a: 2, k: 0, ...el }]))
    eq(name, s.cur[2], solve(u, r, el), 1e-5, 'A')
  }
  const z = zenerModel('BZX84C5V1')!.el, s = op(mk(3, [V(1, 12), R(1, 2, 1e3), { t: 'D', ref: 'D', a: 0, k: 2, ...z }]))
  // Durchbruch: U = Uz + nz·ln((I − Is)/Izt) + Rs·I mit I = (12 V − U)/R
  let lo = 0, hi = 11.9; for (let k = 0; k < 100; k++) { const u = (lo + hi) / 2, i = (12 - u) / 1e3; if (u > z.bv! + z.nvz! * Math.log((i - z.is) / z.ibv!) + z.rs * i) hi = u; else lo = u }
  eq('Z-Diode 5,1 V an 12 V über 1 kOhm: Spannung', s.v(2), lo, 1e-4, 'V')
}
console.log('Gleichrichter')
{
  const d = diodeModel('1N4007').el, D = (a: number, k: number): Elem => ({ t: 'D', ref: 'D', a, k, ...d }), vp = 12 * Math.SQRT2, cap = 1e-3, rl = 100
  // Vergleich: eigene Integration (Runge-Kutta 4. Ordnung, 1 µs) von C·du/dt = Id(|u~| − u) − u/R; Id je Strang aus der Kennlinie (nd Dioden in Reihe)
  const rk = (full: boolean, T: number) => {
    const nd = full ? 2 : 1, h = 1e-6, a = nd * d.n * VT_DEFAULT, rs = nd * d.rs
    const id = (x: number) => { // Strom einer Diode mit Bahnwiderstand: Newton auf der Spannung am Übergang
      let v = Math.min(x, a * Math.log(1 + Math.max(x, 0) / Math.max(rs, 1e-3) / d.is) || 0)
      for (let k = 0; k < 30; k++) { const e = Math.exp(v / a), f = v + rs * d.is * (e - 1) - x, dv = f / (1 + rs * d.is * e / a); v -= dv; if (Math.abs(dv) < 1e-12) break }
      return d.is * (Math.exp(v / a) - 1)
    }
    const f = (t: number, u: number) => { const s = vp * Math.sin(2 * Math.PI * 50 * t); return (id((full ? Math.abs(s) : s) - u) - u / rl) / cap }
    let u = 0, sum = 0, min = 9e9, max = 0; const n = Math.round(T / h), from = Math.round((T - 0.02) / h)
    for (let k = 0; k < n; k++) {
      const t = k * h, k1 = f(t, u), k2 = f(t + h / 2, u + h / 2 * k1), k3 = f(t + h / 2, u + h / 2 * k2), k4 = f(t + h, u + h * k3)
      u += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
      if (k >= from) { sum += u; min = Math.min(min, u); max = Math.max(max, u) }
    }
    return { mean: sum / (n - from), pp: max - min }
  }
  const T = 0.2
  for (const [name, full, c] of [['Einweg', false, mk(3, [V(1, sine(vp, 50)), D(1, 2), R(2, 0, rl), C(2, 0, cap)])], ['Brücke', true, mk(4, [V(1, sine(vp, 50), 0, 3), D(1, 2), D(3, 2), D(0, 1), D(0, 3), R(2, 0, rl), C(2, 0, cap)])]] as const) {
    const r = runTransient(c, { duration: T, samples: 4001 }), m = part(r, r.v[2], T - 0.02), x = rk(full, T)
    ok(r.failed === 0, `${name}: alle Schritte gelöst`)
    eq(`${name}gleichrichter 12 V~, 1000 µF, 100 Ohm: Mittelwert`, m.mean, x.mean, 2e-3, 'V'); eq(`${name}gleichrichter: Brummspannung`, m.pp, x.pp, 1e-2, 'V')
  }
}
console.log('PWM mit Filter, Frequenz- und Tastgradmessung')
{
  const f = 1000, D = 0.3, tau = 1e-3, T = 1 / f, r = runTransient(mk(3, [V(1, pwm(0, 5, f, D)), R(1, 2, 1e3), C(2, 0, tau / 1e3)]), { duration: 20e-3, samples: 8001 }), m = part(r, r.v[2], 10e-3), q = part(r, r.v[1], 10e-3)
  // eingeschwungen: Uss = U·(1 − e^(−DT/τ))·(1 − e^(−(1−D)T/τ))/(1 − e^(−T/τ)), Mittel D·U
  eq('PWM 30 % hinter RC: Mittelwert', m.mean, D * 5, 2e-3, 'V')
  eq('PWM 30 % hinter RC: Welligkeit', m.pp, 5 * (1 - Math.exp(-D * T / tau)) * (1 - Math.exp(-(1 - D) * T / tau)) / (1 - Math.exp(-T / tau)), 5e-3, 'V')
  eq('Frequenzmessung', q.freq!, f, 1e-4, 'Hz'); eq('Tastgradmessung', q.duty!, D, 5e-3); eq('Effektivwert des PWM-Signals', q.rms, 5 * Math.sqrt(D), 3e-3, 'V')
  // Mittelwerte über ganze Perioden, auch wenn das Fenster mitten in einer Periode endet
  const w = runTransient(mk(2, [V(1, pwm(0, 5, f, 0.75)), R(1, 0, 1e3)]), { duration: 3.6e-3, samples: 3601 }), mw = measure(w.t, w.v[1])
  eq('Mittelwert über 3,6 Perioden', mw.mean, 3.75, 3e-3, 'V'); eq('Effektivwert über 3,6 Perioden', mw.rms, 5 * Math.sqrt(0.75), 3e-3, 'V')
  const sn = runTransient(mk(2, [V(1, sine(325, 50)), R(1, 0, 1e3)]), { duration: 0.053, samples: 2001 }), ms = measure(sn.t, sn.v[1])
  eq('Sinus 50 Hz über 53 ms: Effektivwert', ms.rms, 325 / Math.SQRT2, 1e-3, 'V'); eq('Sinus: Frequenz', ms.freq!, 50, 1e-4, 'Hz'); ok(Math.abs(ms.mean) < 0.3, `Sinus: Mittelwert ${ms.mean.toFixed(3)} V (soll 0)`)
  const slow = measure(w.t, w.v[1].map((v, k) => k === 5 ? NaN : v)); ok(Number.isNaN(slow.mean) && slow.freq === undefined, 'Lücke im Verlauf: kein Messwert')
  // Mittelwert-Aufzeichnung: exakt, auch wenn Flanken zwischen den Punkten liegen
  const a = runTransient(mk(2, [V(1, pwm(0, 5, f, 0.013)), R(1, 0, 1e3)]), { duration: 4e-3, samples: 160, mean: true })
  eq('PWM 1,3 % als Mittelwerte je Bildpunkt', a.v[1].reduce((x, y) => x + y, 0) / 160, 5 * 0.013, 1e-3, 'V')
}
console.log('Gegen den Löser in core/sim, gleiche Bauteilwerte')
{
  // MOSFET schaltet eine induktive Last nach Masse, Freilaufdiode, Gate-Widerstand, 20 kHz
  const m = mosfetModel('AO3400A'), fd = diodeModel('SS34').el, f = 20e3, T = 1 / f, tau = 1e-3 / 6
  const c = mk(7, [V(1, 12, 0.02), V(5, pwm(0, 10, f, 0.4, 20e-9), 0), R(5, 4, 100), { t: 'M', ref: 'Q', d: 3, g: 4, s: 0, p: false, vth: m.el.vt0, kp: m.el.k, lambda: m.el.lambda, nvt: m.el.nvt }, R(2, 3, m.el.r0),
    C(4, 0, m.cgs), C(4, 2, m.cgd), C(2, 0, m.cds), L(1, 6, 1e-3), R(6, 2, 6), { t: 'D', ref: 'D', a: 2, k: 1, ...fd }])
  const t1 = Math.ceil(8 * tau / T) * T, tE = t1 + 4 * T, r = runTransient(c, { duration: tE, samples: Math.round(tE / T * 200) + 1 }), k0 = r.t.findIndex(t => t >= t1 - 1e-9)
  const [il, vd, id] = engine(c, tE, [7 + 8, 2, 7 + 10], t1, T / 400), iL = measure(r.t.subarray(k0), r.i[8].subarray(k0)), v2 = measure(r.t.subarray(k0), r.v[2].subarray(k0)), iD = measure(r.t.subarray(k0), r.i[10].subarray(k0))
  ok(r.failed === 0, 'Low-Side-Schalter mit Spule: alle Schritte gelöst')
  eq('Laststrom, Mittel', iL.mean, il.mean, 5e-3, 'A'); eq('Laststrom, Welligkeit', iL.pp, il.pp, 1e-2, 'A'); eq('Drainspannung, Mittel', v2.mean, vd.mean, 1e-2, 'V'); eq('Diodenstrom, Mittel', iD.mean, id.mean, 1.5e-2, 'A')
  // Überschlag ohne Löser: I = (D·U − (1−D)·Uf)/R mit idealem Schalter; das Gate schaltet verzögert, daher 5 %
  eq('Laststrom gegen Überschlag', iL.mean, (0.4 * 12 - 0.6 * 0.36) / 6, 5e-2, 'A')
  // Verluste: Energiebilanz – was die Quellen abgeben, kommt in den Bauteilen an
  const sim = new CircuitSim(c); sim.operatingPoint(); const E = new Float64Array(c.elems.length), h = T / 200
  while (sim.time < t1 - h / 2) sim.step(h)
  for (let k = 0; k < 800; k++) { sim.step(h); for (let e = 0; e < E.length; e++) E[e] += sim.pow[e] / 800 }
  eq('Energiebilanz über vier Perioden', E[2] + E[3] + E[4] + E[9] + E[10], E[0] + E[1], 5e-3, 'W')

  // NPN mit Basisvorwiderstand
  const q = bjtModel('BC847B').el, npn = mk(5, [V(1, 12), V(4, 3.3), R(1, 2, 470), R(4, 3, 10e3), { t: 'Q', ref: 'Q', c: 2, b: 3, e: 0, pnp: false, ...q }])
  const s1 = op(npn), x = runSim(toEngine(npn), { tstop: 0 }, [2, 3, 5 + 4]).data
  eq('NPN BC847B: Kollektorspannung', s1.v(2), x[0], 1e-3, 'V'); eq('NPN: Basisspannung', s1.v(3), x[1], 1e-4, 'V'); eq('NPN: Kollektorstrom', s1.cur[4], x[2], 1e-3, 'A')
  // Reglerkette 12 V → 5 V (Schaltregler) → 3,3 V (linear), Quelle mit Innenwiderstand
  const reg = mk(5, [V(1, 12, 1), { t: 'REG', ref: 'U1', in: 1, out: 2, gnd: 0, vset: 5, dropout: 1.5, iq: 0.002, eff: 0.9, switching: true }, { t: 'REG', ref: 'U2', in: 2, out: 3, gnd: 0, vset: 3.3, dropout: 1, iq: 0.005, eff: 1, switching: false }, R(2, 0, 5), R(3, 0, 10)])
  const s2 = op(reg), y = runSim(toEngine(reg), { tstop: 0 }, [1, 2, 3]).data
  for (const n of [1, 2, 3]) eq(`Reglerkette, Knoten ${n}`, s2.v(n), y[n - 1], 1e-5, 'V')
  // Brücke am Kondensator
  const d = diodeModel('1N4007').el, D = (a: number, k: number): Elem => ({ t: 'D', ref: 'D', a, k, ...d }), br = mk(4, [V(1, sine(17, 50), 0.5, 3), D(1, 2), D(3, 2), D(0, 1), D(0, 3), R(2, 0, 47), C(2, 0, 470e-6)])
  const rb = runTransient(br, { duration: 0.1, samples: 2001 }), mb = part(rb, rb.v[2], 0.08), [eb] = engine(br, 0.1, [2], 0.08, 5e-5)
  eq('Brücke mit Quellenwiderstand: Mittelwert', mb.mean, eb.mean, 2e-3, 'V'); eq('Brücke mit Quellenwiderstand: Welligkeit', mb.pp, eb.pp, 1e-2, 'V')
}
console.log('Regler, Umschalten von außen, keine Lösung')
{
  // ein Regler nimmt keinen Strom auf: Fremdspeisung mit 4 V auf eine 3,3-V-Schiene
  const s = op(mk(3, [V(1, 5), { t: 'REG', ref: 'U', in: 1, out: 2, gnd: 0, vset: 3.3, dropout: 0.3, iq: 0, eff: 1, switching: false }, V(2, 4, 0.1), R(2, 0, 100)]))
  eq('Regler sperrt bei höherer Fremdspannung', s.v(2), 4 * 100 / 100.1, 1e-5, 'V'); ok(s.cur[1] === 0, 'Regler liefert dann keinen Strom')
  // stromloser Regler zieht die Schiene nicht herunter
  eq('stromloser Regler belastet die Schiene nicht', op(mk(3, [R(1, 0, 1e6), { t: 'REG', ref: 'U', in: 1, out: 2, gnd: 0, vset: 3.3, dropout: 0.3, iq: 0.005, eff: 1, switching: false }, V(2, 3.3, 0.1), R(2, 0, 100)])).v(2), 3.3 * 100 / 100.1, 1e-5, 'V')
  // Taster lädt ein RC-Glied um: exakt ab dem Umschaltzeitpunkt, egal wie grob der Schritt ist
  const c = mk(4, [V(1, 3.3), R(1, 2, 1e4), C(2, 0, 1e-6), { t: 'SW', ref: 'S', a: 2, b: 3, closed: false, ron: 0.05 }, R(3, 0, 1e3)]), q = new CircuitSim(c); q.operatingPoint()
  ;(c.elems[3] as Extract<Elem, { t: 'SW' }>).closed = true
  const rp = 1 / (1 / 1e4 + 1 / 1000.05), u8 = 3.3 * 1000.05 / 11000.05
  q.step(1e-3); eq('Taster entlädt Kondensator, ein grober Schritt', q.v(2), u8 + (3.3 - u8) * Math.exp(-1e-3 / (rp * 1e-6)), 2e-3, 'V')
  // steife Netze: große Kapazität direkt an der Quelle, große Spule – das Rundungsrauschen darf nicht als fehlende Lösung zählen
  const st1 = runTransient(mk(4, [V(1, pwm(0, 12, 1000, 0.5)), C(1, 0, 4.7e-3), { t: 'D', ref: 'D', a: 1, k: 2, ...diodeModel('1N4148').el }, R(2, 0, 1e6), L(1, 3, 10, 0), R(3, 0, 360)]), { duration: 4e-3, samples: 801 })
  ok(st1.failed === 0, '4,7 mF an der Quelle und 10-H-Spule: alle Schritte gelöst')
  // widersprüchliche Schaltung: zwei ideale Quellen auf einem Knoten
  const x = new CircuitSim(mk(2, [V(1, 5), V(1, 3), R(1, 0, 100)])); const conv = x.operatingPoint(); const st = x.step(1e-3)
  ok(!conv && !st && x.failed === 2 && x.x.every(Number.isFinite), 'keine Lösung: Arbeitspunkt und Schritt zählen als nicht konvergiert, die Werte bleiben endlich')
}
console.log(bad ? `\n${bad} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(bad ? 1 : 0)
