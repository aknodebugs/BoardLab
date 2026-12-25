// Schaltungslöser gegen unabhängige Referenzen: geschlossene Lösungen (Herleitung jeweils im Kommentar) und eigene Rechnungen, die
// den Löser nicht benutzen. Dazu: Unabhängigkeit von der Schrittweite, kein stiller Wert ohne Konvergenz, Rust = TypeScript.
//   npx tsx tests/simRef.ts
import { lnd } from '../src/core/sim/math'
import { compile, dcWave, squareWave, type SimElem, type SimNetlist, type Wave } from '../src/core/sim/netlist'
import { packOptions, runSimTs, type SimOptions, type SimRun } from '../src/core/sim/engine'
import { runSim } from '../src/core/sim/run'
import { evaluate, faultAnalysis, metricOf, monteCarlo, periodOf, windowOf } from '../src/core/sim/analysis'
import { runTraces } from '../src/core/sim/service'
import { kernels, simNative } from '../src/core/native/kernels'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300)
const pct = (a: number, b: number) => `${((a / b - 1) * 100).toFixed(4)} %`
const throws = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }

type N = (s: string) => number
const net = (nodes: string[], f: (n: N) => SimElem[]): SimNetlist => { const all = ['0', ...nodes]; return { nodes: all, elems: f(s => s === '0' ? 0 : all.indexOf(s)) } }
const V = (ref: string, a: number, b: number, wave: Wave | number, rs = 0): SimElem => ({ t: 'V', ref, a, b, wave: typeof wave === 'number' ? dcWave(wave) : wave, rs })
const R = (ref: string, a: number, b: number, r: number): SimElem => ({ t: 'R', ref, a, b, r })
const C = (ref: string, a: number, b: number, c: number): SimElem => ({ t: 'C', ref, a, b, c })
const L = (ref: string, a: number, b: number, l: number, rs = 0): SimElem => ({ t: 'L', ref, a, b, l, rs })
const D = (ref: string, a: number, k: number, is = 1e-14, n = 1, vt = 0.025852): SimElem => ({ t: 'D', ref, a, k, is, n, vt })
const PWM = (ref: string, a: number, b: number, f: number, duty: number, delay = 0, ron = 0.05): SimElem => ({ t: 'SW', ref, a, b, cp: 0, cn: 0, ron, roff: 1e12, vth: 0, mode: 'pwm', f, duty, delay, pmos: false })
const REG = (ref: string, i: number, o: number, vset: number, kind: 'ldo' | 'buck' | 'boost' = 'ldo', eff = 1, iq = 0, dropout = 0.3): SimElem => ({ t: 'REG', ref, in: i, out: o, gnd: 0, vset, dropout, iq, eff, kind, rout: 0.05 })
const sine = (va: number, f: number, td = 0): Wave => ({ kind: 'sin', vo: 0, va, f, td })
/** größte Abweichung einer Spalte von der Referenzfunktion */
const worst = (r: SimRun, np: number, col: number, f: (t: number) => number) => { let m = 0; for (let k = 0; k < r.t.length; k++) m = Math.max(m, Math.abs(r.data[k * np + col] - f(r.t[k]))); return m }

console.log('=== RC, RL, RLC am Spannungssprung (geschlossene Lösung), Schrittweite 20/200/2000 Schritte')
{
  // Sprung bei t = 0: Start mit entladenen Speichern (uic) an einer Gleichquelle
  const rc = net(['in', 'out'], n => [V('V1', n('in'), 0, 5), R('R1', n('in'), n('out'), 1000), C('C1', n('out'), 0, 1e-6)])
  const rl = net(['in', 'x'], n => [V('V1', n('in'), 0, 5), R('R1', n('in'), n('x'), 10), L('L1', n('x'), 0, 10e-3)])
  const l = 1e-3, c = 1e-6, w0 = 1 / Math.sqrt(l * c)
  const rlc = (r: number) => net(['in', 'x', 'out'], n => [V('V1', n('in'), 0, 1), R('R1', n('in'), n('x'), r), L('L1', n('x'), n('out'), l), C('C1', n('out'), 0, c)])
  // u'' + (R/L) u' + u/(LC) = 1/(LC), u(0) = 0, u'(0) = 0; α = R/2L
  const uRlc = (r: number) => (t: number) => {
    const a = r / (2 * l), d = a * a - w0 * w0
    if (Math.abs(d) < 1e-6 * w0 * w0) return 1 - Math.exp(-a * t) * (1 + a * t)
    if (d < 0) { const w = Math.sqrt(-d); return 1 - Math.exp(-a * t) * (Math.cos(w * t) + a / w * Math.sin(w * t)) }
    const q = Math.sqrt(d), s1 = -a + q, s2 = -a - q; return 1 - (s1 * Math.exp(s2 * t) - s2 * Math.exp(s1 * t)) / (s1 - s2)
  }
  const cases: [string, SimNetlist, number, number, number, (t: number) => number, number][] = [
    ['RC 1 kΩ/1 µF, U(C)', rc, 2, 5e-3, 5, t => 5 * (1 - Math.exp(-t / 1e-3)), 2e-4],
    ['RL 10 Ω/10 mH, I(L)', rl, rl.nodes.length + 2, 5e-3, 0.5, t => 0.5 * (1 - Math.exp(-t / 1e-3)), 2e-4],
    ['RLC schwingend (20 Ω), U(C)', rlc(20), 3, 5e-4, 1, uRlc(20), 5e-4],
    ['RLC aperiodischer Grenzfall (63,2 Ω), U(C)', rlc(2 * Math.sqrt(l / c)), 3, 5e-4, 1, uRlc(2 * Math.sqrt(l / c)), 3e-4],
    ['RLC gedämpft (200 Ω), U(C)', rlc(200), 3, 1e-3, 1, uRlc(200), 3e-4]
  ]
  for (const [name, nl, sig, tstop, full, f, tol] of cases) {
    const e = [20, 200, 2000].map(k => { const r = runSim(nl, { tstop, uic: true, dtMax: tstop / k }, [sig]); return { st: r.status, err: worst(r, 1, 0, f) / full, n: r.stats[0] } })
    ok(e.every(x => x.st === 0 && x.err < tol), `${name}: größte Abweichung ${e.map(x => (x.err * 1e6).toFixed(0) + ' ppm (' + x.n + ' Schritte)').join(', ')}; Grenze ${tol * 1e6} ppm`)
  }
  // feste Schrittweite: Trapez ist 2. Ordnung – halber Schritt, ein Viertel des Fehlers; Backward-Euler 1. Ordnung
  const fix = (method: 1 | 2, k: number) => worst(runSim(rc, { tstop: 5e-3, uic: true, adaptive: false, dtMax: 5e-3 / k, method }, [2]), 1, 0, cases[0][5])
  const o2 = Math.log2(fix(2, 100) / fix(2, 200)), o1 = Math.log2(fix(1, 100) / fix(1, 200))
  ok(Math.abs(o2 - 2) < 0.1 && Math.abs(o1 - 1) < 0.1, `Konvergenzordnung: Trapez ${o2.toFixed(2)} (soll 2), Backward-Euler ${o1.toFixed(2)} (soll 1)`)
}

console.log('=== Schwingkreis: Energie, Frequenz')
{
  // Spule führt 1 A aus einer Stromquelle, die bei t = 1 µs abschaltet: E = ½ L I² = 0,5 mJ pendelt verlustfrei zwischen L und C, û = I √(L/C) = 31,62 V
  const l = 1e-3, c = 1e-6, w = 1 / Math.sqrt(l * c)
  const nl = net(['a'], n => [{ t: 'I', ref: 'I1', a: 0, b: n('a'), wave: { kind: 'pulse', v1: 1, v2: 0, td: 1e-6, tr: 1e-9, tf: 1e-9, pw: 1, per: 0 } }, L('L1', n('a'), 0, l), C('C1', n('a'), 0, c)])
  const r = runSim(nl, { tstop: 50 * 2 * Math.PI / w }, [1, 2 + 1])
  const E = (k: number) => 0.5 * c * r.data[k * 2] ** 2 + 0.5 * l * r.data[k * 2 + 1] ** 2
  let lo = Infinity, hi = 0; for (let k = 0; k < r.t.length; k++) if (r.t[k] > 1.01e-6) { lo = Math.min(lo, E(k)); hi = Math.max(hi, E(k)) }
  ok(r.status === 0 && Math.abs(lo / 0.5e-3 - 1) < 2e-4 && Math.abs(hi / 0.5e-3 - 1) < 2e-4, `LC über 50 Perioden: Energie ${(lo * 1e3).toFixed(6)} … ${(hi * 1e3).toFixed(6)} mJ (soll 0,5 mJ), ${r.stats[0]} Schritte`)
  // Frequenz aus Nulldurchgängen
  const z: number[] = []; for (let k = 1; k < r.t.length; k++) { const a = r.data[(k - 1) * 2], b = r.data[k * 2]; if (r.t[k] > 2e-6 && a < 0 && b >= 0) z.push(r.t[k - 1] + (r.t[k] - r.t[k - 1]) * -a / (b - a)) }
  const f = (z.length - 1) / (z[z.length - 1] - z[0]), f0 = w / (2 * Math.PI)
  ok(z.length > 45 && rel(f, f0) < 5e-4, `LC-Frequenz ${f.toFixed(2)} Hz, soll ${f0.toFixed(2)} Hz (${pct(f, f0)})`)
}

console.log('=== Diodengleichung (Lambert W)')
{
  // I = Is (e^{(U − I R)/(n UT)} − 1)  →  I = n UT/R · W( Is R/(n UT) · e^{(U + Is R)/(n UT)} ) − Is. W über w + ln w = ln x (kein Überlauf).
  const lamW = (lnx: number) => { let w = lnx > 1 ? lnx - Math.log(lnx) : Math.exp(lnx); for (let k = 0; k < 100; k++) { const g = w + Math.log(w) - lnx; const d = g / (1 + 1 / w); w = w - d > 0 ? w - d : w / 2; if (Math.abs(d) < 1e-16 * w) break } return w }
  let m = 0, cnt = 0, bad = 0, at = ''
  for (const u of [0.3, 0.7, 2, 5, 24, 325]) for (const r of [1, 100, 1e4, 1e6]) for (const [is, n] of [[1e-14, 1], [1e-19, 2], [1e-6, 1.05]] as const) {
    const nl = net(['in', 'd'], q => [V('V1', q('in'), 0, u), R('R1', q('in'), q('d'), r), D('D1', q('d'), 0, is, n)])
    const nvt = n * 0.025852
    const want = nvt / r * lamW(Math.log(is * r / nvt) + (u + is * r) / nvt) - is
    const e = evaluate(nl, { probe: { kind: 'i', ref: 'D1' }, metric: 'dc' })
    if (!e.ok) bad++
    // gmin (1 pS je Knoten und Diode) lässt bis 1 pA je Volt an der Diode vorbei – nur dort zählt der absolute Fehler
    const d = Math.max(0, Math.abs(e.value - want) - 3e-12) / want
    cnt++; if (d > m) { m = d; at = `${u} V, ${r} Ω, Is ${is}` }
  }
  ok(bad === 0 && m < 2e-6, `${cnt} Arbeitspunkte 0,3 V … 325 V, 1 Ω … 1 MΩ: größte Stromabweichung ${(m * 1e6).toFixed(3)} ppm (${at}), alle konvergiert`)
}

console.log('=== Brückengleichrichter mit Siebkondensator')
{
  // Referenz ohne den Löser: Zustand u (Kondensator); solange |us| > u leitet ein Diodenpaar, der Strom folgt aus
  // |us| − u = 2 n UT ln(i/Is + 1) + Ri·i (Newton auf ln i), du/dt = (i − u/R)/C, Runge-Kutta 4 mit 0,5 µs
  const f = 50, um = 12 * Math.SQRT2, ri = 0.5, c = 1000e-6, rl = 100, is = 1e-9, n = 1.8, nvt = n * 0.025852
  const cur = (d: number) => { if (d <= 0) return 0; let i = Math.min(d / ri, is * (Math.exp(Math.min(d / (2 * nvt), 40)) - 1)); let lo = 0, hi = d / ri; for (let k = 0; k < 60; k++) { const g = 2 * nvt * Math.log(i / is + 1) + ri * i - d; if (g > 0) hi = i; else lo = i; let nx = i - g / (2 * nvt / (i + is) + ri); if (!(nx > lo && nx < hi)) nx = (lo + hi) / 2; if (Math.abs(nx - i) < 1e-13) return nx; i = nx } return i }
  const du = (t: number, u: number) => (cur(Math.abs(um * Math.sin(2 * Math.PI * f * t)) - u) - u / rl) / c
  let u = 0, lo = Infinity, hi = 0, sum = 0, cnt = 0
  const h = 1e-6, tEnd = 0.2
  for (let k = 0; k < Math.round(tEnd / h); k++) {
    const t = k * h, k1 = du(t, u), k2 = du(t + h / 2, u + h / 2 * k1), k3 = du(t + h / 2, u + h / 2 * k2), k4 = du(t + h, u + h * k3)
    if (t >= tEnd - 0.02) { lo = Math.min(lo, u); hi = Math.max(hi, u); sum += u; cnt++ }
    u += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
  }
  const mean = sum / cnt, pp = hi - lo
  const nl = net(['p', 'm', 'dc'], q => [V('V1', q('p'), q('m'), sine(um, f), ri), D('D1', q('p'), q('dc'), is, n), D('D2', q('m'), q('dc'), is, n), D('D3', 0, q('p'), is, n), D('D4', 0, q('m'), is, n), C('C1', q('dc'), 0, c), R('RL', q('dc'), 0, rl)])
  for (const k of [50, 200, 2000]) {
    const r = runSim(nl, { tstop: tEnd, uic: true, dtMax: tEnd / k }, [3])
    const m = metricOf(r.t, r.data, 1, 0, 'mean', 0.1), p = metricOf(r.t, r.data, 1, 0, 'pp', 0.1)
    ok(r.status === 0 && rel(m, mean) < 3e-4 && rel(p, pp) < 5e-3, `höchstens tstop/${k} je Schritt: Mittel ${m.toFixed(4)} V (soll ${mean.toFixed(4)}, ${pct(m, mean)}), Welligkeit ${(p * 1000).toFixed(2)} mV (soll ${(pp * 1000).toFixed(2)}, ${pct(p, pp)}), ${r.stats[0]} Schritte`)
  }
  // Faustformel ΔU = I/(2 f C) ist die Obergrenze (Entladung über die ganze Halbperiode)
  const rule = mean / rl / (2 * f * c)
  ok(pp < rule && pp > 0.7 * rule, `Faustformel I/(2fC) = ${(rule * 1000).toFixed(0)} mV liegt wie erwartet über der gerechneten Welligkeit`)
  // Drehstrombrücke 400 V: Mittelwert 3√3/π · Û(Strang) = 1,3505 · 400 V, abzüglich zweier Durchlassspannungen
  const us = 400 * Math.SQRT2 / Math.sqrt(3)
  const b6 = net(['a', 'b', 'c', 'p', 'm'], q => [V('VA', q('a'), 0, sine(us, 50)), V('VB', q('b'), 0, sine(us, 50, 1 / 150)), V('VC', q('c'), 0, sine(us, 50, -1 / 150)),
    ...['a', 'b', 'c'].flatMap((x, i) => [D(`D${i}p`, q(x), q('p'), 1e-12), D(`D${i}m`, q('m'), q(x), 1e-12)]), R('RL', q('p'), q('m'), 100), R('RS', q('m'), 0, 1e6)])
  const r3 = runSim(b6, { tstop: 0.06 }, [4, 5]), dm = metricOf(r3.t, r3.data, 2, 0, 'mean', 1 / 3) - metricOf(r3.t, r3.data, 2, 1, 'mean', 1 / 3)
  const vf = 0.025852 * Math.log(5.4 / 1e-12), want = 3 * Math.sqrt(3) / Math.PI * us - 2 * vf
  ok(r3.status === 0 && rel(dm, want) < 1e-3, `Drehstrombrücke 400 V: ${dm.toFixed(2)} V, soll ${want.toFixed(2)} V (${pct(dm, want)}); ohne Konvergenzausfall trotz 540 V`)
}

console.log('=== Abwärtswandler: exakter eingeschwungener Zustand')
{
  // Synchronwandler mit gleichen Schaltern: in beiden Takthälften dieselbe Matrix, nur die Quelle wechselt.
  // x = (i, u): di/dt = (Us − (Ron + Rs) i − u)/L, du/dt = (i − u/R)/C. Mittelwert exakt: D·Uein·R/(R + Ron + Rs).
  // Welligkeit: periodische Lösung aus der Matrix-Exponentialfunktion, x(T) = x(0).
  const vin = 12, d = 0.4, f = 100e3, l = 22e-6, c = 22e-6, rl = 10, ron = 0.05, rs = 0.02, T = 1 / f
  const A = [-(ron + rs) / l, -1 / l, 1 / c, -1 / (rl * c)]
  const mul = (a: number[], b: number[]) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3]]
  const expm = (t: number) => { const h = A.map(x => x * t / 1024); let s = [1, 0, 0, 1], p = [1, 0, 0, 1]; for (let k = 1; k < 14; k++) { p = mul(p, h).map(x => x / k); s = s.map((x, i) => x + p[i]) } for (let k = 0; k < 10; k++) s = mul(s, s); return s }
  const xs = [vin / (ron + rs + rl), vin / (ron + rs + rl) * rl] // Endwert bei dauernd ein
  const ap = (m: number[], x: number[]) => [m[0] * x[0] + m[1] * x[1], m[2] * x[0] + m[3] * x[1]]
  const on = (x: number[], t: number) => { const y = ap(expm(t), [x[0] - xs[0], x[1] - xs[1]]); return [y[0] + xs[0], y[1] + xs[1]] }
  // x0 = E2 (E1 (x0 − xs) + xs) → (1 − E) x0 = E2 (xs − E1 xs)
  const E1 = expm(d * T), E2 = expm((1 - d) * T), E = mul(E2, E1), e1 = ap(E1, xs), b = ap(E2, [xs[0] - e1[0], xs[1] - e1[1]])
  const m = [1 - E[0], -E[1], -E[2], 1 - E[3]], det = m[0] * m[3] - m[1] * m[2]
  const x0 = [(m[3] * b[0] - m[1] * b[1]) / det, (m[0] * b[1] - m[2] * b[0]) / det], x1 = on(x0, d * T)
  let uLo = Infinity, uHi = -Infinity
  for (let k = 0; k <= 2000; k++) for (const u of [on(x0, d * T * k / 2000)[1], ap(expm((1 - d) * T * k / 2000), x1)[1]]) { uLo = Math.min(uLo, u); uHi = Math.max(uHi, u) }
  const nl = net(['in', 'sw', 'out'], n => [V('V1', n('in'), 0, vin), PWM('Q1', n('in'), n('sw'), f, d, 0, ron), PWM('Q2', n('sw'), 0, f, 1 - d, d * T, ron), L('L1', n('sw'), n('out'), l, rs), C('C1', n('out'), 0, c), R('RL', n('out'), 0, rl)])
  const want = d * vin * rl / (rl + ron + rs)
  for (const dt of [undefined, 1e-6]) {
    const r = runSim(nl, { tstop: 6e-3, uic: true, dtMax: dt }, [3, nl.nodes.length + 3])
    const w = 20 * T / 6e-3, mu = metricOf(r.t, r.data, 2, 0, 'mean', w), pu = metricOf(r.t, r.data, 2, 0, 'pp', w), pi = metricOf(r.t, r.data, 2, 1, 'pp', w)
    ok(r.status === 0 && rel(mu, want) < 3e-4 && rel(pu, uHi - uLo) < 0.02 && rel(pi, x1[0] - x0[0]) < 2e-3, `${dt ? 'Schritt ≤ 1 µs' : 'Schrittweite automatisch'}: U ${mu.toFixed(5)} V (soll ${want.toFixed(5)}, ${pct(mu, want)}), Welligkeit ${(pu * 1000).toFixed(3)} mV (soll ${((uHi - uLo) * 1000).toFixed(3)}, ${pct(pu, uHi - uLo)}), Spulenstrom ${(pi * 1000).toFixed(2)} mA Spitze-Spitze (soll ${((x1[0] - x0[0]) * 1000).toFixed(2)}, ${pct(pi, x1[0] - x0[0])}), ${r.stats[0]} Schritte`)
  }
  // Lückbetrieb mit Freilaufdiode: die Trapezregel darf hinter der sperrenden Diode nicht schwingen und nicht in der Schrittgrenze enden.
  // Verlustfrei gilt im Lückbetrieb Uaus/Uein = 2/(1 + √(1 + 4K/D²)) mit K = 2 L f/R; fast ideale Diode (n = 0,02, Uf ≈ 6 mV)
  const rD = 200, K = 2 * l * f / rD, wantD = vin * 2 / (1 + Math.sqrt(1 + 4 * K / (0.2 * 0.2)))
  const dcm = net(['in', 'sw', 'out'], n => [V('V1', n('in'), 0, vin), PWM('Q1', n('in'), n('sw'), f, 0.2, 0, 1e-3), D('D1', 0, n('sw'), 1e-6, 0.02), L('L1', n('sw'), n('out'), l), C('C1', n('out'), 0, 10e-6), R('RL', n('out'), 0, rD)])
  const rr = runSim(dcm, { tstop: 0.02, uic: true, maxSteps: 400000 }, [3]), ud = metricOf(rr.t, rr.data, 1, 0, 'mean', 0.05)
  ok(rr.status === 0 && rel(ud, wantD) < 5e-3, `Lückbetrieb: ${ud.toFixed(4)} V, soll ${wantD.toFixed(4)} V (${pct(ud, wantD)}), ${rr.stats[0]} Schritte für 2000 Takte`)
}

console.log('=== Wechselgrößen: Effektivwert, Filter, schnelle Quellen')
{
  // getaktete Last: Ueff = U √D, Mittel = U D – auch wenn die Rechnung mitten in einer Periode aufhört
  const nl = net(['in', 'out'], n => [V('V1', n('in'), 0, 10), PWM('Q1', n('in'), n('out'), 1000, 0.3, 0, 1e-3), R('RL', n('out'), 0, 10)])
  for (const ts of [10e-3, 7.37e-3]) {
    const s = (metric: 'rms' | 'mean') => evaluate(nl, { probe: { kind: 'v', net: 'out' }, metric, tstop: ts })
    const e = s('rms'), a = s('mean'), k = 10 / 10.001
    ok(e.ok && rel(e.value, 10 * Math.sqrt(0.3) * k) < 1e-4 && rel(a.value, 3 * k) < 1e-4, `PWM 30 %, Endzeit ${ts * 1e3} ms: ${e.value.toFixed(5)} V eff (soll ${(10 * Math.sqrt(0.3) * k).toFixed(5)}), Mittel ${a.value.toFixed(5)} V (soll ${(3 * k).toFixed(5)})`)
  }
  // 230 V, 50 Hz an 100 Ω über krumme Zeiten: 230 V effektiv, Mittel 0
  const ac = net(['in'], n => [V('V1', n('in'), 0, sine(230 * Math.SQRT2, 50)), R('R1', n('in'), 0, 100)])
  const tr = runTraces(ac, [{ kind: 'v', net: 'in' }], { tstop: 0.053 }).stats[0]
  ok(rel(tr.rms, 230) < 1e-3 && Math.abs(tr.mean) < 0.1, `Netzspannung über 53 ms: ${tr.rms.toFixed(2)} V effektiv, Mittel ${tr.mean.toFixed(3)} V (über ganze Perioden)`)
  // RC-Tiefpass bei fg: |H| = 1/√2, Phase −45°
  const f = 1 / (2 * Math.PI * 1e-3), lp = net(['in', 'out'], n => [V('V1', n('in'), 0, sine(1, f)), R('R1', n('in'), n('out'), 1000), C('C1', n('out'), 0, 1e-6)])
  const r = runSim(lp, { tstop: 12 / f }, [2]), amp = metricOf(r.t, r.data, 1, 0, 'pp', 2 / 12) / 2
  let err = 0; for (let k = 0; k < r.t.length; k++) if (r.t[k] > 10 / f) err = Math.max(err, Math.abs(r.data[k] - Math.SQRT1_2 * Math.sin(2 * Math.PI * f * r.t[k] - Math.PI / 4)))
  ok(rel(amp, Math.SQRT1_2) < 5e-4 && err < 5e-4, `RC-Tiefpass bei fg: Amplitude ${amp.toFixed(5)} (soll 0,70711), größte Abweichung von der phasenrichtigen Kurve ${(err * 1000).toFixed(3)} mV`)
  // Schritt = ganze Vielfache der Periode: früher sah der Löser an jeder Stützstelle 0 V
  const fast = (hz: number) => { const q = net(['in'], n => [V('V1', n('in'), 0, sine(1, hz)), R('R1', n('in'), 0, 100)]); const x = runSim(q, { tstop: 1 }, [1]); return { st: x.status, pp: metricOf(x.t, x.data, 1, 0, 'pp', 1) } }
  const a4 = fast(100), a5 = fast(100e3)
  ok(a4.st === 0 && Math.abs(a4.pp - 2) < 0.02 && a5.st === 3, `100 Hz über 1 s: ${a4.pp.toFixed(3)} V Spitze-Spitze (soll 2); 100 kHz über 1 s: Schrittgrenze gemeldet statt „0 V“`)
}

{
  // Kennwerte des Verlaufs gelten für die zweite Hälfte (wie in der Oberfläche beschrieben), die Spitze beim Einschwingen wird eigens genannt.
  // RLC mit R = 20 Ω: Überschwingen 1 + e^{−πα/ωd}, eingeschwungen 1 V
  const nl = net(['in', 'x', 'out'], n => [V('V1', n('in'), 0, 1), R('R1', n('in'), n('x'), 20), L('L1', n('x'), n('out'), 1e-3), C('C1', n('out'), 0, 1e-6)])
  const r = runTraces(nl, [{ kind: 'v', net: 'out' }], { tstop: 2e-3, zero: true }), s = r.stats[0], a = 1e4, pk = 1 + Math.exp(-Math.PI * a / Math.sqrt(1e9 - a * a))
  ok(Math.abs(s.mean - 1) < 1e-4 && Math.abs(s.max - 1) < 1e-3 && rel(s.peakHi, pk) < 1e-3 && r.notes.some(x => /beim Einschwingen 1,35 V, danach höchstens 1,00 V/.test(x)), `Verlauf: Mittel ${s.mean.toFixed(5)} V, Spitze ${s.peakHi.toFixed(4)} V (soll ${pk.toFixed(4)}); ${r.notes[0]}`)
}

console.log('=== Regler')
{
  const val = (nl: SimNetlist, p: string) => evaluate(nl, { probe: nl.nodes.includes(p) ? { kind: 'v', net: p } : { kind: 'i', ref: p }, metric: 'dc' })
  // Regler ohne Eingangsspannung hängt an einer Schiene, die anders gespeist wird: er darf sie nicht nach Masse ziehen
  const off = net(['vin', 'v5'], n => [R('RP', n('vin'), 0, 1000), REG('U1', n('vin'), n('v5'), 5), V('V1', n('v5'), 0, 5, 0.05), R('RL', n('v5'), 0, 10)])
  ok(rel(val(off, 'v5').value, 5 * 10 / 10.05) < 1e-8 && Math.abs(val(off, 'U1').value) < 1e-9, `unversorgter Regler an fremder Schiene: ${val(off, 'v5').value.toFixed(5)} V (soll ${(50 / 10.05).toFixed(5)}), Reglerstrom 0`)
  // zwei Regler parallel, 3,30 und 3,35 V: nur der höhere liefert
  const two = net(['vin', 'o'], n => [V('V1', n('vin'), 0, 5), REG('U1', n('vin'), n('o'), 3.3), REG('U2', n('vin'), n('o'), 3.35), R('RL', n('o'), 0, 10)])
  ok(rel(val(two, 'U2').value, 3.35 / 10.05) < 1e-8 && Math.abs(val(two, 'U1').value) < 1e-9 && rel(val(two, 'V1').value, 3.35 / 10.05) < 1e-6, `zwei Regler parallel: I(U2) = ${(val(two, 'U2').value * 1000).toFixed(3)} mA (soll ${(3350 / 10.05).toFixed(3)}), U1 sperrt`)
  // … und bei so viel Last, dass der höhere einbricht, beide: Knoten u = (3,3 + 3,35)/0,05 / (2/0,05 + 1/RL)
  const both = { ...two, elems: two.elems.map(e => e.ref === 'RL' ? { ...e, r: 1 } as SimElem : e) }, uw = (6.65 / 0.05) / (40 + 1)
  ok(rel(val(both, 'o').value, uw) < 1e-8, `beide Regler unter Last: ${val(both, 'o').value.toFixed(5)} V (soll ${uw.toFixed(5)})`)
  // Schaltregler hinter Innenwiderstand: P = Uset·Iaus/η, Uein² − Uq Uein + P Ri = 0
  const p = 5 * (5 / 5.05) / 0.9, ue = 6 + Math.sqrt(36 - p * 1)
  const cp = net(['vin', 'o'], n => [V('V1', n('vin'), 0, 12, 1), REG('U1', n('vin'), n('o'), 5, 'buck', 0.9), R('RL', n('o'), 0, 5)])
  ok(rel(val(cp, 'vin').value, ue) < 2e-6, `Leistungsbilanz Schaltregler: Eingang ${val(cp, 'vin').value.toFixed(5)} V (soll ${ue.toFixed(5)})`)
}

console.log('=== Unbrauchbare Eingaben, Läufe ohne Lösung')
{
  ok(Number.isFinite(lnd(Infinity)) && Math.abs(lnd(1.7e308) - Math.log(1.7e308)) < 1e-12 && lnd(NaN) === -745, 'ln(∞) kehrt zurück (Endlosschleife)')
  const rc = net(['in', 'out'], n => [V('V1', n('in'), 0, 5), R('R1', n('in'), n('out'), 1000), C('C1', n('out'), 0, 1e-6)])
  const st = (nl: SimNetlist, o: SimOptions = { tstop: 1e-3 }) => { const a = runSim(nl, o, [1]), b = runSim(nl, o, [1], false); return a.status === b.status ? a.status : -99 }
  const withE = (e: SimElem) => ({ ...rc, elems: [...rc.elems, e] })
  ok(st(withE(D('D1', 1, 0, 0))) === 4 && st(withE(D('D1', 1, 0, NaN))) === 4 && st(withE(R('R9', 1, 0, -5))) === 4 && st(withE(R('R9', 1, 7, 5))) === 4 && st(withE({ ...D('D1', 1, 0), a: undefined } as unknown as SimElem)) === 4 && st(withE(C('C9', 1, 0, Infinity))) === 4,
    'Is = 0, NaN, negativer Widerstand, unbekannter Knoten, C = ∞: Status 4, nichts gerechnet')
  ok(st(withE(D('D1', 1, 0, 5e-324))) === 0, 'winziger Sättigungsstrom (Überlauf in ln): läuft durch')
  const wv = evaluate(withE(R('R9', 1, 0, NaN)), { probe: { kind: 'v', net: 'out' }, metric: 'dc' })
  ok(!wv.ok && Number.isNaN(wv.value) && /R9: Widerstand fehlt/.test(wv.why!), `Grund in Klartext: ${wv.why}`)
  // Taktperiode unter der Zeitauflösung: Zyklenzähler jenseits 2^53 – früher Endlosschleife
  const q = (f: number) => runSim(withE(PWM('Q1', 1, 2, f, 0.5)), { tstop: 1, maxSteps: 300 }, [1]).status
  const pu = runSim(net(['a'], n => [V('V1', n('a'), 0, { kind: 'pulse', v1: 0, v2: 1, td: 0, tr: 1e-12, tf: 1e-12, pw: 1e-30, per: 1e-30 }), R('R1', n('a'), 0, 1)]), { tstop: 1, maxSteps: 300 }, [1]).status
  ok(q(1e20) === 3 && q(1e300) === 3 && pu === 3, 'Takt 1e20 Hz und Pulsperiode 1e-30 s: Schrittgrenze gemeldet, keine Endlosschleife')
  const base = runSim(rc, { tstop: 1e-3 }, [2]), z = runSim(rc, { tstop: 1e-3, dtMax: 0, dtInit: 0, dtMin: 0, maxSteps: NaN, maxIter: -1, reltol: NaN }, [2])
  ok(z.status === 0 && z.t.length === base.t.length, 'dtMax 0 heißt automatisch; maxSteps NaN, maxIter −1 → Standardwerte')
  ok(st(rc, { tstop: NaN }) === 4 && st(rc, { tstop: -1 }) === 4 && st(rc, { tstop: Infinity }) === 4, 'Endzeit NaN, negativ, unendlich: Status 4')
  ok(runSim(rc, { tstop: 0 }, [99]).status === 4 && runSim(rc, { tstop: 0 }, [-1]).status === 4, 'Signalnummer außerhalb: Status 4 (kein Absturz im Rust-Kern)')
  const c = compile(rc), o = packOptions({ tstop: 0 })
  ok(runSimTs({ ...c, nn: 0 }, o, new Int32Array(0)).status === 4 && (!kernels() || simNative({ ...c, nn: 0 }, o, new Int32Array(0))!.status === 4) && runSim(rc, { tstop: 0 }, [1]).status === 0, 'Netz ohne Knoten: Status 4, der Kern rechnet danach weiter')

  // zwei ideale Quellen parallel: keine Lösung – nirgends ein Zahlenwert
  const vv = net(['a', 'o'], n => [V('V1', n('a'), 0, 5), V('V2', n('a'), 0, 3.3), R('R1', n('a'), n('o'), 100), R('R2', n('o'), 0, 100)])
  const spec = { probe: { kind: 'v', net: 'o' }, metric: 'dc' } as const
  const e = evaluate(vv, spec), tt = runTraces(vv, [{ kind: 'v', net: 'o' }], { tstop: 1e-3 }), t0 = runTraces(vv, [{ kind: 'v', net: 'o' }], { tstop: 1e-3, zero: true })
  ok(!e.ok && Number.isNaN(e.value) && /nicht lösbar/.test(e.why!) && Number.isNaN(tt.stats[0].final) && /nicht lösbar/.test(tt.notes[0]) && tt.conv.dcMethod === 'nicht lösbar', `Quellen parallel: ${tt.notes[0]}`)
  ok(t0.status === 2 && t0.t.length === 1 && /keine Lösung/.test(t0.notes[0]), `… Start ab 0: ${t0.notes[0]}`)
  ok(/nicht lösbar/.test(throws(() => monteCarlo(vv, spec, { runs: 5, seed: 1 }))) && /nicht lösbar/.test(throws(() => faultAnalysis(vv, spec))), 'Monte-Carlo und Fehlerliste brechen mit Grund ab')
  // Schalter, der sich selbst abschaltet: kein eindeutiger Zustand
  const osc = net(['v', 'g'], n => [V('V1', n('v'), 0, 5), R('R1', n('v'), n('g'), 1000), { t: 'SW', ref: 'Q1', a: n('g'), b: 0, cp: n('g'), cn: 0, ron: 1, roff: 1e9, vth: 2, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos: false }])
  const eo = evaluate(osc, { probe: { kind: 'v', net: 'g' }, metric: 'dc' })
  ok(!eo.ok && eo.status === 2 && /pendeln/.test(eo.why!), `pendelnder Schalter: ${eo.why}`)
  const lim = evaluate(rc, { probe: { kind: 'v', net: 'out' }, metric: 'final', tstop: 1e-3, opts: { maxSteps: 10 } })
  ok(!lim.ok && lim.status === 3 && Number.isNaN(lim.value), 'Schrittgrenze: kein Endwert ausgegeben')
  // Fehlerfall ohne Lösung gilt nie als „im Soll“: mit R2 offen schaltet sich der Transistor über sein eigenes Gate ab und wieder ein
  const lx = net(['v', 'g'], n => [V('V1', n('v'), 0, 5), R('R1', n('v'), n('g'), 7000), R('R2', n('g'), 0, 3000), { t: 'SW', ref: 'Q1', a: n('g'), b: 0, cp: n('g'), cn: 0, ron: 1, roff: 1e9, vth: 2, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos: false }])
  const fa = faultAnalysis(lx, { probe: { kind: 'v', net: 'g' }, metric: 'dc' }), r2 = fa.rows.find(x => x.ref === 'R2' && x.fault === 'open')!
  ok(Math.abs(fa.nominal - 1.5) < 1e-5 && fa.unknown === 1 && fa.rows[0] === r2 && r2.outside && r2.unknown === true && Number.isNaN(r2.value) && /nicht berechenbar/.test(r2.note!), `Fehlerliste: R2 offen ohne eindeutige Lösung → steht oben, zählt als auffällig (${r2.note})`)
}

console.log('=== Messfenster')
{
  // Gerade von 10 auf 5 über 1 s: im letzten halben Fenster höchstens 7,5, Mittel 6,25
  const t = [0, 1], y = [10, 5], q = (m: 'max' | 'min' | 'mean' | 'pp' | 'rms') => metricOf(t, y, 1, 0, m, 0.5)
  ok(q('max') === 7.5 && q('min') === 5 && q('mean') === 6.25 && q('pp') === 2.5 && Math.abs(q('rms') - Math.sqrt((7.5 ** 2 + 7.5 * 5 + 25) / 3)) < 1e-14, `Fenster beginnt zwischen zwei Punkten: Maximum ${q('max')}, Mittel ${q('mean')} (vorher 10)`)
  const nl = (f2: number) => net(['a'], n => [V('V1', n('a'), 0, sine(1, 50)), { t: 'I', ref: 'I1', a: 0, b: n('a'), wave: squareWave(0, 1, f2) }])
  ok(periodOf(nl(150)) === 0.02 && periodOf(nl(77)) === undefined && Math.abs(windowOf(nl(150), 0.05, 0.5) - 0.4) < 1e-12 && windowOf(nl(150), 0.01, 0.5) === 0.5, 'gemeinsame Periode: 50/150 Hz → 20 ms, 50/77 Hz keine; Fenster auf ganze Perioden')
}

console.log('=== Rust = TypeScript auf zufälligen Netzen (auch unbrauchbaren)')
{
  let s = 12345; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)], lg = (a: number, b: number) => 10 ** (a + (b - a) * rnd())
  const same = (x: Float64Array, y: Float64Array) => x.length === y.length && x.every((v, i) => Object.is(v, y[i]))
  let diff = 0; const cnt: Record<number, number> = {}
  for (let k = 0; k < 150; k++) {
    const nn = 3 + Math.floor(rnd() * 4), nd = () => Math.floor(rnd() * nn), el: SimElem[] = [V('V0', 1, 0, pick<Wave | number>([5, 24, sine(325, 50), squareWave(0, 12, 2000, 0.3)]), pick([0, 0.05, 1]))]
    for (let j = 0; j < 7; j++) el.push(pick<() => SimElem>([
      () => R('R', nd(), nd(), lg(-1, 6)), () => R('R', nd(), 0, lg(0, 4)), () => C('C', nd(), nd(), lg(-9, -4)), () => L('L', nd(), nd(), lg(-6, -2), pick([0, 0.01])), () => D('D', nd(), nd(), lg(-15, -7), 1 + rnd()),
      () => REG('U', nd(), nd(), 3.3, pick(['ldo', 'buck', 'boost']), 0.9, 0.001), () => PWM('Q', nd(), nd(), lg(2, 4), rnd()),
      () => ({ t: 'SW', ref: 'S', a: nd(), b: nd(), cp: nd(), cn: nd(), ron: 0.1, roff: 1e9, vth: 2, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos: rnd() < 0.5 }), () => D('D', nd(), nd(), rnd() < 0.2 ? 0 : 1e-12)])())
    const nl: SimNetlist = { nodes: Array.from({ length: nn }, (_, i) => String(i)), elems: el }
    const o: SimOptions = { tstop: 5e-3, uic: rnd() < 0.3, method: pick([1, 2]), maxSteps: 3000 }
    const a = runSim(nl, o, [1, 2, nn + 1]), b = runSim(nl, o, [1, 2, nn + 1], false)
    cnt[b.status] = (cnt[b.status] ?? 0) + 1
    if (a.status !== b.status || !same(a.t, b.t) || !same(a.data, b.data) || !same(a.x, b.x) || !same(a.cur, b.cur) || !same(a.stats, b.stats)) diff++
    if (b.status === 0 && b.data.some(v => !Number.isFinite(v))) diff++
  }
  ok(diff === 0 && cnt[0] > 60, `150 Netze: ${diff} Unterschiede; Status 0: ${cnt[0]}, 1: ${cnt[1] ?? 0}, 2: ${cnt[2] ?? 0}, 3: ${cnt[3] ?? 0}, 4: ${cnt[4] ?? 0}${kernels() ? '' : ' (Rust-Kern nicht geladen, nur TypeScript)'}`)
}

console.log(failed ? `\n${failed} Fehler` : '\nalle bestanden')
process.exit(failed ? 1 : 0)
