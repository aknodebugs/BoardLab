// Schaltungssimulation (src/core/sim): Löser gegen geschlossene Lösungen, Rust-Kern gegen TypeScript, Übersetzer, Monte-Carlo, Fehlerliste.
//   npx tsx tests/sim.ts
import { expd, lnd, sinTurn, Rng } from '../src/core/sim/math'
import { dcWave, squareWave, toSpice, injectFault, type SimNetlist, type SimElem } from '../src/core/sim/netlist'
import { runSim } from '../src/core/sim/run'
import { evaluate, monteCarlo, faultAnalysis, metricOf, type Spec } from '../src/core/sim/analysis'
import { translate, parseHenries, type SimPart } from '../src/core/sim/translate'
import { kernels } from '../src/core/native/kernels'
import { Session } from '../src/mcp/session'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300)

/** Netz aus Knotennamen und Elementen (Namen statt Nummern) */
const net = (nodes: string[], f: (n: (s: string) => number) => SimElem[]): SimNetlist => { const all = ['0', ...nodes]; return { nodes: all, elems: f(s => s === '0' || s === 'GND' ? 0 : all.indexOf(s)) } }
const step = (v: number) => ({ kind: 'pulse', v1: 0, v2: v, td: 0, tr: 1e-9, tf: 1e-9, pw: 1e9, per: 0 }) as const

console.log('=== Mathe')
{
  let me = 0, ml = 0, ms = 0
  for (let x = -60; x <= 60; x += 0.37) me = Math.max(me, rel(expd(x), Math.exp(x)))
  for (let x = 1e-9; x < 1e9; x *= 1.7) ml = Math.max(ml, Math.abs(lnd(x) - Math.log(x)) / Math.max(1, Math.abs(Math.log(x))))
  for (let p = 0; p < 1; p += 0.0137) ms = Math.max(ms, Math.abs(sinTurn(p) - Math.sin(2 * Math.PI * p)))
  ok(me < 1e-14, `exp: größte relative Abweichung ${me.toExponential(1)} (< 1e-14)`)
  ok(ml < 1e-14, `ln: größte Abweichung ${ml.toExponential(1)} (< 1e-14)`)
  ok(ms < 1e-14, `sin: größte Abweichung ${ms.toExponential(1)} (< 1e-14)`)
  const a = new Rng(42), b = new Rng(42), c = new Rng(43)
  const sa = Array.from({ length: 5 }, () => a.uniform()), sb = Array.from({ length: 5 }, () => b.uniform()), sc = Array.from({ length: 5 }, () => c.uniform())
  ok(sa.join() === sb.join() && sa.join() !== sc.join(), 'Zufall: gleicher Seed gleiche Folge, anderer Seed andere')
  const g = new Rng(7); const xs = Array.from({ length: 40000 }, () => g.gauss())
  const m = xs.reduce((s, x) => s + x, 0) / xs.length, sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1))
  ok(Math.abs(m) < 0.02 && Math.abs(sd - 1) < 0.02, `Normalverteilung: Mittel ${m.toFixed(4)}, σ ${sd.toFixed(4)} (n = 40000)`)
  ok(rel(parseHenries('4u7')!, 4.7e-6) < 1e-12 && rel(parseHenries('10uH')!, 10e-6) < 1e-12 && rel(parseHenries('2m2')!, 2.2e-3) < 1e-12 && rel(parseHenries('100µH')!, 100e-6) < 1e-12, 'Induktivität aus dem Wert gelesen')
}

console.log('=== Gleichstrom')
{
  // Spannungsteiler 10 V, 1k/3k
  const nl = net(['in', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: dcWave(10), rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('out'), r: 1000 }, { t: 'R', ref: 'R2', a: n('out'), b: 0, r: 3000 }])
  const e = evaluate(nl, { probe: { kind: 'v', net: 'out' }, metric: 'dc' })
  ok(Math.abs(e.value - 7.5) < 1e-8, `Spannungsteiler: ${e.value.toFixed(9)} V (soll 7,5 V, Toleranz 1e-8)`)
  const i = evaluate(nl, { probe: { kind: 'i', ref: 'V1' }, metric: 'dc' })
  ok(Math.abs(i.value - 10 / 4000) < 1e-9, `Quellenstrom ${(i.value * 1000).toFixed(6)} mA (soll 2,5 mA)`)
  // Diode + R: 5 V, 1 kΩ, Is = 1e-14, n = 1 → Gleichung I = (5 − U)/R = Is(e^{U/nVt} − 1) per Bisektion
  const VT = 0.025852, Is = 1e-14
  let lo = 0, hi = 1; for (let k = 0; k < 200; k++) { const mid = (lo + hi) / 2; if (Is * (Math.exp(mid / VT) - 1) > (5 - mid) / 1000) hi = mid; else lo = mid }
  const dn = net(['in', 'd'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: dcWave(5), rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('d'), r: 1000 }, { t: 'D', ref: 'D1', a: n('d'), k: 0, is: Is, n: 1, vt: VT }])
  const d = evaluate(dn, { probe: { kind: 'v', net: 'd' }, metric: 'dc' })
  ok(Math.abs(d.value - lo) < 1e-7, `Diode + R: ${d.value.toFixed(7)} V (soll ${lo.toFixed(7)} V per Bisektion, Toleranz 1e-7)`)
  // LED ohne Konvergenzhilfe aus 24 V über 100 Ω (starke Nichtlinearität)
  const dn2 = net(['in', 'd'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: dcWave(24), rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('d'), r: 100 }, { t: 'D', ref: 'D1', a: n('d'), k: 0, is: 1e-19, n: 2, vt: VT }])
  const d2 = evaluate(dn2, { probe: { kind: 'v', net: 'd' }, metric: 'dc' })
  let l2 = 0, h2 = 24; for (let k = 0; k < 200; k++) { const mid = (l2 + h2) / 2; if (1e-19 * (Math.exp(mid / (2 * VT)) - 1) > (24 - mid) / 100) h2 = mid; else l2 = mid }
  ok(d2.ok && Math.abs(d2.value - l2) < 1e-6, `Diode aus 24 V über 100 Ω: ${d2.value.toFixed(6)} V (soll ${l2.toFixed(6)}); Newton mit Begrenzung konvergiert`)
  // Regler 5 V → 3,3 V, Last 100 Ω
  const rg = net(['in', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: dcWave(5), rs: 0 }, { t: 'REG', ref: 'U1', in: n('in'), out: n('out'), gnd: 0, vset: 3.3, dropout: 1, iq: 0.005, eff: 1, kind: 'ldo', rout: 0.05 }, { t: 'R', ref: 'RL', a: n('out'), b: 0, r: 100 }])
  const ro = evaluate(rg, { probe: { kind: 'v', net: 'out' }, metric: 'dc' }), ri = evaluate(rg, { probe: { kind: 'i', ref: 'V1' }, metric: 'dc' })
  ok(Math.abs(ro.value - 3.3 * 100 / 100.05) < 1e-6 && Math.abs(ri.value - (3.3 / 100.05 + 0.005)) < 1e-6, `LDO: Ausgang ${ro.value.toFixed(5)} V, Eingangsstrom ${(ri.value * 1000).toFixed(3)} mA (= Last + Ruhestrom)`)
  const rg2 = { ...rg, elems: rg.elems.map(x => x.t === 'V' ? { ...x, wave: dcWave(3.8) } : x) }
  const ro2 = evaluate(rg2 as SimNetlist, { probe: { kind: 'v', net: 'out' }, metric: 'dc' })
  ok(Math.abs(ro2.value - (3.8 - 1) * 100 / 100.05) < 1e-6, `LDO unter Mindest-Eingang (3,8 V, Abfall 1 V): Ausgang folgt mit ${ro2.value.toFixed(4)} V`)
}

console.log('=== Zeitverlauf gegen geschlossene Lösungen')
{
  // RC-Ladekurve U = U0 (1 − e^{−t/RC})
  const rc = net(['in', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: step(5), rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('out'), r: 1000 }, { t: 'C', ref: 'C1', a: n('out'), b: 0, c: 1e-6 }])
  for (const [method, tolV] of [[2, 1e-3], [1, 0.03]] as const) {
    const r = runSim(rc, { tstop: 5e-3, method }, [2])
    let me = 0; for (let k = 0; k < r.t.length; k++) me = Math.max(me, Math.abs(r.data[k] - 5 * (1 - Math.exp(-r.t[k] / 1e-3))))
    ok(me < tolV, `RC-Ladekurve ${method === 2 ? 'Trapez' : 'Backward-Euler'}: größte Abweichung ${(me * 1000).toFixed(3)} mV bei ${r.t.length} Schritten (Toleranz ${tolV * 1000} mV)`)
  }
  // RL: i = U/R (1 − e^{−tR/L})
  const rl = net(['in', 'x'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: step(5), rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('x'), r: 10 }, { t: 'L', ref: 'L1', a: n('x'), b: 0, l: 10e-3, rs: 0 }])
  { const r = runSim(rl, { tstop: 5e-3, method: 2 }, [rl.nodes.length + 2])
    let me = 0; for (let k = 0; k < r.t.length; k++) me = Math.max(me, Math.abs(r.data[k] - 0.5 * (1 - Math.exp(-r.t[k] * 10 / 10e-3))))
    ok(me < 1e-4, `RL-Anstieg: größte Stromabweichung ${(me * 1e6).toFixed(1)} µA von 500 mA (Toleranz 100 µA)`) }
  // LC-Schwingung: gedämpfte Eigenfrequenz ω_d = √(1/LC − (R/2L)²), Anstoß durch Spannungssprung
  const L = 1e-3, C = 1e-6, R = 1
  const lc = net(['in', 'x', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: step(1), rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('x'), r: R }, { t: 'L', ref: 'L1', a: n('x'), b: n('out'), l: L, rs: 0 }, { t: 'C', ref: 'C1', a: n('out'), b: 0, c: C }])
  { const r = runSim(lc, { tstop: 1e-3, method: 2, dtMax: 5e-7 }, [3])
    // Maxima der Kondensatorspannung: Abstand = Periodendauer
    const pk: number[] = []; for (let k = 1; k < r.t.length - 1; k++) if (r.data[k] > r.data[k - 1] && r.data[k] >= r.data[k + 1] && r.data[k] > 1) {
      // parabolische Verfeinerung
      const a = r.data[k - 1], b = r.data[k], c = r.data[k + 1], t0 = r.t[k - 1], t1 = r.t[k], t2 = r.t[k + 1]
      const h1 = t1 - t0, h2 = t2 - t1, d = (c - b) / h2 - (b - a) / h1, sl = ((c - b) / h2 * h1 + (b - a) / h1 * h2) / (h1 + h2)
      pk.push(t1 - sl / (d / ((h1 + h2) / 2) || 1)) }
    const wd = Math.sqrt(1 / (L * C) - (R / (2 * L)) ** 2), f0 = wd / (2 * Math.PI)
    const f = pk.length >= 3 ? (pk.length - 1) / (pk[pk.length - 1] - pk[0]) : NaN
    ok(pk.length >= 4 && rel(f, f0) < 0.01, `LC-Schwingung: ${f.toFixed(1)} Hz gegen ${f0.toFixed(1)} Hz (gedämpfte Eigenfrequenz, Toleranz 1 %, ${pk.length} Maxima)`)
    ok(Math.max(...Array.from(r.data)) > 1.9 && Math.max(...Array.from(r.data)) < 2.0, `LC: Überschwingen auf ${Math.max(...Array.from(r.data)).toFixed(3)} V (< 2 V wegen Dämpfung)`) }
  // Wechselquelle auf RC: Betrag und Phase im eingeschwungenen Zustand, f = fc
  const ac = net(['in', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: { kind: 'sin', vo: 0, va: 1, f: 159.1549, td: 0 }, rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('out'), r: 1000 }, { t: 'C', ref: 'C1', a: n('out'), b: 0, c: 1e-6 }])
  { const r = runSim(ac, { tstop: 0.05, method: 2, dtMax: 2e-5 }, [2]); const amp = metricOf(r.t, r.data, 1, 0, 'max', 0.3)
    ok(Math.abs(amp - Math.SQRT1_2) < 0.01, `RC-Tiefpass bei Grenzfrequenz: Amplitude ${amp.toFixed(4)} V (soll 0,7071, Toleranz 0,01)`) }
  // Haltepunkte: Rechteckflanken werden genau getroffen
  const sq = net(['in', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: squareWave(0, 5, 1000, 0.25), rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('out'), r: 100 }, { t: 'R', ref: 'R2', a: n('out'), b: 0, r: 100 }])
  { const r = runSim(sq, { tstop: 3e-3 }, [1])
    const rise = Array.from(r.t).filter((t, k) => k > 0 && r.data[k] > 4.99 && r.data[k - 1] < 4.99)
    ok(rise.length === 3 && rise.every((t, k) => Math.abs(t - (k * 1e-3 + 1e-9)) < 1e-8), `Rechteck 1 kHz: ${rise.length} Flanken exakt auf dem Takt (${rise.map(t => (t * 1e3).toFixed(4)).join(', ')} ms)`) }
  // Abwärtswandler (Takt, Spule, Freilaufdiode): Ausgangsmittel ≈ D·Uein abzüglich Diodenspannung
  const buck = net(['in', 'sw', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: dcWave(12), rs: 0 }, { t: 'SW', ref: 'Q1', a: n('in'), b: n('sw'), cp: 0, cn: 0, ron: 0.05, roff: 1e9, vth: 0, mode: 'pwm', f: 100e3, duty: 0.5, delay: 0, pmos: false },
    { t: 'D', ref: 'D1', a: 0, k: n('sw'), is: 1e-14, n: 1, vt: 0.025852 }, { t: 'L', ref: 'L1', a: n('sw'), b: n('out'), l: 100e-6, rs: 0.02 }, { t: 'C', ref: 'C1', a: n('out'), b: 0, c: 22e-6 }, { t: 'R', ref: 'RL', a: n('out'), b: 0, r: 10 }])
  { const r = runSim(buck, { tstop: 2e-3, method: 2, dtMax: 1e-6, uic: true }, [3, buck.nodes.length + 3])
    const vm = metricOf(r.t, r.data, 2, 0, 'mean', 0.2), vp = metricOf(r.t, r.data, 2, 0, 'pp', 0.2)
    // erwartet: Uaus ≈ D·(Uein − I·Rds) − (1 − D)·Uf  mit Uf ≈ 0,5 V → 5,5 … 6 V
    ok(vm > 5.4 && vm < 6.0 && vp < 0.2, `Abwärtswandler 12 V → ${vm.toFixed(3)} V (D = 0,5, erwartet 5,4–6,0 V), Welligkeit ${(vp * 1000).toFixed(1)} mV`)
    ok(r.status === 0, `Abwärtswandler: Konvergenzbericht in Ordnung (Schritte ${r.stats[0]}, abgelehnt ${r.stats[1]}, Newton-Ausfälle ${r.stats[2]})`) }
  // Transistor als Schalter: Gate-Spannung steuert
  const sw = net(['vcc', 'g', 'd'], n => [{ t: 'V', ref: 'V1', a: n('vcc'), b: 0, wave: dcWave(5), rs: 0 }, { t: 'V', ref: 'VG', a: n('g'), b: 0, wave: squareWave(0, 5, 1000, 0.5), rs: 0 }, { t: 'R', ref: 'R1', a: n('vcc'), b: n('d'), r: 100 },
    { t: 'SW', ref: 'Q1', a: n('d'), b: 0, cp: n('g'), cn: 0, ron: 0.1, roff: 1e9, vth: 2, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos: false }])
  { const r = runSim(sw, { tstop: 2e-3 }, [3]); const lo = metricOf(r.t, r.data, 1, 0, 'min', 1), hi = metricOf(r.t, r.data, 1, 0, 'max', 1)
    ok(Math.abs(lo - 5 * 0.1 / 100.1) < 1e-4 && Math.abs(hi - 5) < 1e-4, `MOSFET-Schalter: Drain ${lo.toFixed(4)} V (an) / ${hi.toFixed(4)} V (aus)`) }
}

console.log('=== Rust-Kern gegen TypeScript (bitgleich)')
{
  const circuits: [string, SimNetlist, number[], number][] = []
  circuits.push(['RC', net(['in', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: step(5), rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('out'), r: 1000 }, { t: 'C', ref: 'C1', a: n('out'), b: 0, c: 1e-6 }]), [2], 5e-3])
  circuits.push(['Diode+Sinus', net(['in', 'd'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: { kind: 'sin', vo: 0, va: 5, f: 1000, td: 0 }, rs: 0.1 }, { t: 'D', ref: 'D1', a: n('in'), k: n('d'), is: 1e-14, n: 1.8, vt: 0.025852 }, { t: 'C', ref: 'C1', a: n('d'), b: 0, c: 10e-6 }, { t: 'R', ref: 'RL', a: n('d'), b: 0, r: 1000 }]), [2, 5], 5e-3])
  circuits.push(['Abwärtswandler', net(['in', 'sw', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: dcWave(12), rs: 0 }, { t: 'SW', ref: 'Q1', a: n('in'), b: n('sw'), cp: 0, cn: 0, ron: 0.05, roff: 1e9, vth: 0, mode: 'pwm', f: 100e3, duty: 0.5, delay: 0, pmos: false },
    { t: 'D', ref: 'D1', a: 0, k: n('sw'), is: 1e-14, n: 1, vt: 0.025852 }, { t: 'L', ref: 'L1', a: n('sw'), b: n('out'), l: 100e-6, rs: 0.02 }, { t: 'C', ref: 'C1', a: n('out'), b: 0, c: 100e-6 }, { t: 'R', ref: 'RL', a: n('out'), b: 0, r: 10 }]), [3, 7], 1e-3])
  circuits.push(['MOSFET+Regler', net(['vin', 'rail', 'g', 'd'], n => [{ t: 'V', ref: 'V1', a: n('vin'), b: 0, wave: dcWave(9), rs: 0.05 }, { t: 'REG', ref: 'U1', in: n('vin'), out: n('rail'), gnd: 0, vset: 5, dropout: 0.5, iq: 0.002, eff: 0.85, kind: 'buck', rout: 0.05 },
    { t: 'V', ref: 'VG', a: n('g'), b: 0, wave: squareWave(0, 5, 2000, 0.4), rs: 0 }, { t: 'R', ref: 'R1', a: n('rail'), b: n('d'), r: 47 }, { t: 'SW', ref: 'Q1', a: n('d'), b: 0, cp: n('g'), cn: 0, ron: 0.2, roff: 1e9, vth: 2, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos: false }, { t: 'C', ref: 'C1', a: n('rail'), b: 0, c: 22e-6 }]), [2, 4, 5 + 1], 3e-3])
  circuits.push(['Aufwärtswandler', net(['in', 'rail', 'out'], n => [{ t: 'V', ref: 'V1', a: n('in'), b: 0, wave: dcWave(3.7), rs: 0.1 }, { t: 'REG', ref: 'U1', in: n('in'), out: n('out'), gnd: 0, vset: 5, dropout: 0, iq: 0.002, eff: 0.9, kind: 'boost', rout: 0.05 }, { t: 'R', ref: 'RL', a: n('out'), b: 0, r: 20 }, { t: 'C', ref: 'C1', a: n('out'), b: 0, c: 10e-6 }]), [1, 2], 2e-3])
  for (const [name, nl, probes, tstop] of circuits) for (const method of [1, 2] as const) {
    const a = runSim(nl, { tstop, method }, probes, true), b = runSim(nl, { tstop, method }, probes, false)
    const same = (x: Float64Array, y: Float64Array) => x.length === y.length && x.every((v, i) => Object.is(v, y[i]))
    ok(a.engine === (kernels() ? 'rust' : 'ts') && b.engine === 'ts' && same(a.t, b.t) && same(a.data, b.data) && same(a.x, b.x) && same(a.cur, b.cur) && same(a.stats, b.stats) && a.status === b.status,
      `${name} (${method === 1 ? 'Euler' : 'Trapez'}): ${a.t.length} Zeitpunkte, ${a.engine} = ${b.engine} Bit für Bit`)
  }
  const a = runSim(circuits[2][1], { tstop: 0 }, [3], true), b = runSim(circuits[2][1], { tstop: 0 }, [3], false)
  ok(Object.is(a.data[0], b.data[0]) && a.t.length === 1, 'Arbeitspunkt allein: Rust = TypeScript')
}

console.log('=== Übersetzer aus Bauteilen')
{
  const parts: SimPart[] = [
    { ref: 'J1', value: 'USB_C', pads: [{ num: '1', net: '+5V' }, { num: '2', net: 'GND' }] },
    { ref: 'R1', value: '330', pads: [{ num: '1', net: '+5V' }, { num: '2', net: 'N1' }] },
    { ref: 'D1', value: 'LED red', lib: 'LED_SMD:LED_0603', pads: [{ num: '1', net: 'GND' }, { num: '2', net: 'N1' }] },
    { ref: 'C1', value: '100n', pads: [{ num: '1', net: '+5V' }, { num: '2', net: 'GND' }] },
    { ref: 'U2', value: 'STM32F103', pads: [{ num: '1', net: '+5V' }, { num: '2', net: 'GND' }, { num: '3', net: 'N1' }, { num: '4', net: 'X' }] },
    { ref: 'TP1', value: 'TP', pads: [{ num: '1', net: '+5V' }] },
    { ref: 'D2', value: 'SMF5.0A', pads: [{ num: '1', net: 'GND' }, { num: '2', net: '+5V' }] },
    { ref: 'R9', value: '10k', dnp: true, pads: [{ num: '1', net: '+5V' }, { num: '2', net: 'GND' }] },
    { ref: 'Q9', value: 'BC847', pads: [{ num: '1', net: 'A' }, { num: '2', net: 'B' }, { num: '3', net: 'C' }] }
  ]
  const t = translate(parts)
  const st = (ref: string) => t.parts.find(p => p.ref === ref)!
  ok(st('R1').status === 'simuliert' && st('C1').status === 'simuliert' && st('D1').status === 'angenommen' && !!st('D1').est?.Vf, 'Widerstand/Kondensator simuliert, LED „angenommen“ mit geschätzter Vf')
  ok(st('U2').status === 'nicht simuliert' && st('D2').status === 'angenommen' && /Durchbruch/.test(st('D2').model) && st('Q9').status === 'nicht simuliert' && /Pinbelegung fehlt/.test(st('Q9').model) && st('R9').status === 'nicht bestückt' && st('TP1').status === 'ohne Wirkung' && st('J1').status === 'nicht simuliert', 'IC, Transistor ohne Pinbelegung und Stecker stehen als „nicht simuliert“, die Schutzdiode hat ein Modell, nicht bestückt und Prüfpunkt getrennt')
  ok(t.warnings.some(w => w.includes('U2') && w.includes('nicht simuliert')) && t.sources.length === 1 && t.sources[0].assumed && t.sources[0].net === '+5V', `Auto-Einspeisung +5V als „angenommen“ gekennzeichnet; Hinweis zum IC: ${t.warnings.find(w => w.includes('U2'))?.slice(0, 40)}…`)
  const e = evaluate(t.netlist, { probe: { kind: 'i', ref: 'D1' }, metric: 'dc' })
  // LED: Vf 2,0 V bei 10 mA (n = 2) → mit 330 Ω aus 5 V knapp 9 mA
  ok(e.ok && e.value > 0.0085 && e.value < 0.0095, `LED-Strom aus 5 V über 330 Ω: ${(e.value * 1000).toFixed(3)} mA (erwartet 8,5–9,5 mA bei Vf ≈ 2 V)`)
  const none = translate(parts, { auto: false })
  ok(none.sources.length === 0 && none.warnings.some(w => w.includes('keine Quelle')), 'ohne Einspeisung: Hinweis „Netz hat keine Quelle“, nichts wird still angenommen')
  const sp = toSpice(t.netlist, { tstop: 1e-3, probes: ['N1'] })
  ok(/^R1 n__5V n_N1 330/m.test(sp) && /\.model D_\d D\(Is=/.test(sp) && /\.tran/.test(sp) && /\.end/.test(sp) && /geschätzt: Vf/.test(sp), 'SPICE-Netzliste enthält Widerstand, Diodenmodell, .tran, .end und markiert geschätzte Werte')
}

console.log('=== Monte-Carlo, Fehler')
{
  const div = net(['in', 'out'], n => [{ t: 'V', ref: 'Quelle in', a: n('in'), b: 0, wave: dcWave(5), rs: 0 }, { t: 'R', ref: 'R1', a: n('in'), b: n('out'), r: 10000 }, { t: 'R', ref: 'R2', a: n('out'), b: 0, r: 10000 }])
  const spec: Spec = { probe: { kind: 'v', net: 'out' }, metric: 'dc' }
  const mc = monteCarlo(div, spec, { runs: 2000, seed: 1234, tol: { 'Quelle in': 0 } })
  // Gauß-Fortpflanzung: σ_U/U = 0,5·√(σ1² + σ2²), σi = 1 %/3
  const sigRel = 0.5 * Math.sqrt(2) * 0.01 / 3, sigAbs = 2.5 * sigRel
  ok(mc.failed === 0 && Math.abs(mc.stats.mean - 2.5) < 4 * sigAbs / Math.sqrt(2000), `Teiler-Monte-Carlo: Mittel ${mc.stats.mean.toFixed(5)} V (soll 2,5 V ± ${(4 * sigAbs / Math.sqrt(2000) * 1000).toFixed(2)} mV)`)
  ok(rel(mc.stats.std, sigAbs) < 0.06, `Streuung σ = ${(mc.stats.std * 1000).toFixed(3)} mV gegen ${(sigAbs * 1000).toFixed(3)} mV aus der Gauß-Fortpflanzung (Toleranz 6 % bei 2000 Läufen)`)
  ok(mc.influence.length === 2 && Math.abs(mc.influence[0].share - 0.5) < 0.1 && mc.stats.p.p5 < mc.stats.p.p50 && mc.stats.p.p50 < mc.stats.p.p95 && mc.hist.counts.reduce((a, b) => a + b, 0) === 2000, 'Einfluss je Widerstand ≈ 50 %, Perzentile geordnet, Histogramm vollständig')
  const mc2 = monteCarlo(div, spec, { runs: 300, seed: 99, tol: { 'Quelle in': 0 } }), mc3 = monteCarlo(div, spec, { runs: 300, seed: 99, tol: { 'Quelle in': 0 } }), mc4 = monteCarlo(div, spec, { runs: 300, seed: 100, tol: { 'Quelle in': 0 } })
  ok(mc2.stats.mean === mc3.stats.mean && mc2.stats.std === mc3.stats.std && mc2.stats.mean !== mc4.stats.mean, 'gleicher Seed → identisches Ergebnis, anderer Seed → anderes')
  const mcT = monteCarlo(div, { ...spec, ts: true }, { runs: 100, seed: 5, tol: { 'Quelle in': 0 } }), mcR = monteCarlo(div, spec, { runs: 100, seed: 5, tol: { 'Quelle in': 0 } })
  ok(mcT.stats.mean === mcR.stats.mean && mcT.stats.std === mcR.stats.std, 'Monte-Carlo mit Rust und mit TypeScript gleich')
  // Toleranz aus dem Wert
  const mcV = monteCarlo(div, spec, { runs: 600, seed: 3, tol: { 'Quelle in': 0 }, values: { R1: '10k 5%', R2: '10k 5%' } })
  ok(rel(mcV.stats.std, 2.5 * 0.5 * Math.sqrt(2) * 0.05 / 3) < 0.12, `Toleranz „5 %“ aus dem Wert gelesen: σ ${(mcV.stats.std * 1000).toFixed(2)} mV (soll ${(2.5 * 0.5 * Math.sqrt(2) * 0.05 / 3 * 1000).toFixed(2)} mV)`)
  // Fehlerliste
  const fa = faultAnalysis(div, spec, { rel: 0.05, tol: { 'Quelle in': 0 } })
  const row = (ref: string, f: string) => fa.rows.find(r => r.ref === ref && r.fault === f)!
  ok(Math.abs(row('R1', 'open').value - 0) < 1e-4 && Math.abs(row('R2', 'open').value - 5) < 1e-4 && Math.abs(row('R1', 'short').value - 5) < 1e-4 && Math.abs(row('R2', 'short').value) < 1e-4, 'Fehlerliste Teiler: R1 offen 0 V, R2 offen 5 V, R1 kurz 5 V, R2 kurz 0 V')
  ok(row('R1', 'open').outside && row('R2', 'short').outside && !row('R1', 'low').outside && !row('R2', 'high').outside && Math.abs(row('R1', 'low').value - 5 * 10000 / (9900 + 10000)) < 1e-6, 'Wert ±1 % liegt im Soll (±5 %), Totalausfälle außerhalb; ±1-%-Wert exakt')
  ok(fa.rows[0].fault === 'open' || fa.rows[0].fault === 'short', 'Liste nach Abweichung sortiert (größte zuerst)')
  const fi = injectFault(div, 'R1', 'open'); ok(fi !== undefined && fi.elems.find(e => e.ref === 'R1' && e.t === 'R' && e.r >= 1e9) !== undefined, 'Fehler-Einspeisung ändert nur eine Kopie')
}

console.log('=== MCP-Werkzeuge auf der Demo-Platine')
{
  const s = new Session(); s.board = importKicadPcb(demoKicadPcb(), 'Demo')
  const run = s.simRun({ nets: ['+3V3', '+12V'], currents: ['U2', 'D1'], loads: [{ net: '+3V3', amp: 0.1 }] })
  const get = (sig: string) => run.results.find(x => x.signal === sig)!
  ok(Math.abs(get('U(+3V3)').final! - 3.3 * 33 / 33.05) < 0.01 && get('U(+12V)').final! > 11.9 && Math.abs(get('I(U2)').final! - 0.1) < 0.01, `sim_run: +3V3 = ${get('U(+3V3)').final} V, +12V = ${get('U(+12V)').final} V, I(U2) = ${get('I(U2)').final} A bei 100 mA Last`)
  ok(run.model.simulated.some(p => p.ref === 'U1' && /Funktion nicht simuliert.*Last an \+3V3 ersetzt/.test(p.model)) && run.model.sources[0].assumed && run.convergence.ok && run.model.simulated.some(p => p.ref === 'D1' && p.estimated), 'Bericht sagt, dass der STM32 ohne Funktion und mit der vorgegebenen Last gerechnet ist, die Einspeisung als angenommen und die LED-Werte als geschätzt')
  const tv = s.simRun({ nets: ['+3V3'], tstop_ms: 5, start_from_zero: true, loads: [{ net: '+3V3', amp: 0.1 }] })
  ok(tv.waveforms!.length === 1 && tv.waveforms![0].points_t_s_value.length === 100 && Math.abs(tv.results[0].final! - 3.3 * 33 / 33.05) < 0.02, `sim_run Zeitverlauf ab 0: ${tv.waveforms![0].points_t_s_value.length} Punkte, Endwert ${tv.results[0].final} V`)
  const mc = s.simMonteCarlo({ net: '+3V3', runs: 200, seed: 7, loads: [{ net: '+3V3', amp: 0.1 }] })
  ok(mc.statistics.std! > 0.01 && mc.statistics.std! < 0.04 && mc.influence[0].ref === 'U2' && mc.assumptions.length >= 2, `sim_montecarlo: σ = ${(mc.statistics.std! * 1000).toFixed(1)} mV, Haupteinfluss ${mc.influence[0].ref} (Regler 2 % geschätzt)`)
  const fl = s.simFaults({ net: '+3V3', loads: [{ net: '+3V3', amp: 0.1 }] })
  ok(fl.faults_checked > 10 && fl.outside_range.some(x => x.ref === 'U2' && x.fault === 'Unterbrechung') && fl.not_faultable !== undefined, `sim_faults: ${fl.faults_checked} Fehler geprüft, ${fl.faults_outside_range} bringen +3V3 aus ±5 %; größter: ${fl.outside_range[0].ref} ${fl.outside_range[0].fault}`)
  const sp = s.simSpice({ tstop_ms: 1, nets: ['+3V3'] })
  ok(sp.spice.includes('.tran') && sp.spice.includes('.end') && /^B_U2/m.test(sp.spice), 'sim_spice liefert eine Netzliste mit Regler als Verhaltensquelle')
  let err = ''; try { s.simRun({}) } catch (e) { err = (e as Error).message }
  ok(/nets.*currents/.test(err), 'ohne Messort: verständliche Fehlermeldung')
}

console.log(failed ? `\n${failed} Fehler` : '\nalle bestanden')
process.exit(failed ? 1 : 0)
