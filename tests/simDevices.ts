// Simulation: Bauteilmodelle gegen geschlossene Lösungen und Datenblattwerte (Fundstellen am jeweiligen Test). Selbst gebaute Netze.
//   npx tsx tests/simDevices.ts
import { compile, dcWave, injectFault, toSpice, VT_DEFAULT, type SimElem, type SimNetlist } from '../src/core/sim/netlist'
import { packOptions, runSimTs, type SimOptions, type SimRun } from '../src/core/sim/engine'
import { runCompiled } from '../src/core/sim/analysis'
import * as M from '../src/core/sim/models'
import { DC_BIAS, mlccRetention } from '../src/core/review/physics'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300), pct = (a: number, b: number) => ((a / b - 1) * 100).toFixed(2).replace('.', ',') + ' %'
const n = (v: number, d = 4) => v.toFixed(d).replace('.', ',')
type E = SimElem extends infer X ? X extends SimElem ? Omit<X, 'ref'> & { ref?: string } : never : never
/** Netz aus Elementen, Knoten 0 … max */
const net = (elems: E[]): SimNetlist => {
  let mx = 0; for (const e of elems) for (const k of ['a', 'b', 'k', 'g', 'cp', 'cn', 'in', 'out', 'gnd', 'vcc', 'fb', 'en']) { const v = (e as Record<string, unknown>)[k]; if (typeof v === 'number' && !(k === 'k' && e.t === 'M')) mx = Math.max(mx, v) }
  return { nodes: Array.from({ length: mx + 1 }, (_, i) => i ? 'n' + i : '0'), elems: elems.map((e, i) => ({ ref: 'X' + i, ...e }) as SimElem) }
}
const pool: { nl: SimNetlist; o: SimOptions }[] = []
/** rechnen; alle Netze gehen am Ende in den Vergleich Rust gegen TypeScript */
const run = (elems: E[], o: Partial<SimOptions> = {}) => {
  const nl = net(elems), opt: SimOptions = { tstop: 0, ...o }; pool.push({ nl, o: opt })
  const nn = nl.nodes.length, pr = Int32Array.from({ length: nn + elems.length }, (_, i) => i), r = runCompiled(compile(nl), packOptions(opt), pr) as SimRun
  const w = nn + elems.length, last = r.t.length - 1
  return { r, st: r.status, t: r.t, v: (k: number, i = last) => r.data[i * w + k], i: (e: number, i = last) => r.data[i * w + nn + e] }
}
const V = (a: number, v: number, b = 0): E => ({ t: 'V', a, b, wave: dcWave(v), rs: 0 }), R = (a: number, b: number, r: number): E => ({ t: 'R', a, b, r }), I = (a: number, b: number, i: number): E => ({ t: 'I', a, b, wave: dcWave(i) })
const bis = (f: (x: number) => number, lo: number, hi: number) => { for (let k = 0; k < 200; k++) { const m = (lo + hi) / 2; if (f(m) > 0) hi = m; else lo = m } return (lo + hi) / 2 }
const D = (a: number, k: number, d: M.DiodeEl): E => ({ t: 'D', a, k, ...d, vt: VT_DEFAULT })
/** Spannung an einer Diode bei eingeprägtem Strom, aus dem Löser */
const vAt = (d: M.DiodeEl, i: number) => run([I(0, 1, i), D(1, 0, d)]).v(1)

console.log('=== Dioden: Kennlinien der Datenblätter an Punkten, die nicht zur Anpassung dienten')
{
  // Vektorkurven der Hersteller-PDFs numerisch abgelesen (25 °C). Anpassung durch drei andere Punkte (models.ts)
  const cases: [string, M.DiodeEl, [number, number][], string, number][] = [
    ['1N4148', M.diodeModel('1N4148').el, [[1e-6, 0.261]], 'Vishay 81857 Abb. 2', 0.04],
    ['1N4007', M.diodeModel('1N4007').el, [[0.0105, 0.624], [0.03, 0.682], [0.3, 0.815], [10, 1.356]], 'Vishay 88503 Abb. 4', 0.03],
    ['SS14', M.diodeModel('SS14').el, [[0.0105, 0.255], [0.3, 0.361]], 'Vishay 88746 Abb. 3', 0.03],
    ['SS34', M.diodeModel('SS34').el, [[0.0105, 0.226], [0.3, 0.316], [10, 0.5515]], 'Vishay 88751 Abb. 3', 0.04],
    ['LED rot', M.ledModel('red').el, [[2e-4, 1.692], [2e-3, 1.817], [5e-3, 1.87]], 'Würth 150060RS75000', 0.01],
    ['LED gelb', M.ledModel('yellow').el, [[2e-4, 1.807], [5e-3, 1.943]], 'Würth 150060YS75000', 0.01],
    ['LED grün', M.ledModel('green').el, [[2e-4, 2.366], [2e-3, 2.765], [5e-3, 2.945]], 'Würth 150060GS75000', 0.02],
    ['LED blau', M.ledModel('blue').el, [[2e-4, 2.19], [2e-3, 2.603], [5e-3, 2.791]], 'Würth 150060BS75000', 0.02]
  ]
  for (const [name, el, pts, src, tol] of cases) {
    const got = pts.map(([i, u]) => [i, u, vAt(el, i)] as const), worst = Math.max(...got.map(g => rel(g[2], g[1])))
    ok(worst < tol, `${name}: ${got.map(g => `${g[0] * 1000 < 1 ? g[0] * 1e6 + ' µA' : +(g[0] * 1000).toPrecision(3) + ' mA'} → ${n(g[2], 3)} V (Kurve ${n(g[1], 3)}, ${pct(g[2], g[1])})`).join('; ')} – ${src}`)
  }
  // LED an 5 V über 330 Ω: Knotengleichung mit Bahnwiderstand, unabhängig per Bisektion
  const el = M.ledModel('red').el, i0 = bis(i => 330 * i + el.n * VT_DEFAULT * Math.log(i / el.is + 1) + el.rs * i - 5, 0, 0.015), x = run([V(1, 5), R(1, 2, 330), D(2, 0, el)])
  ok(rel(x.i(2), i0) < 1e-6, `LED-Strom über 330 Ω: ${n(x.i(2) * 1000, 5)} mA (Bisektion ${n(i0 * 1000, 5)} mA)`)
}

console.log('=== Z- und Schutzdioden')
{
  const z = M.zenerModel('BZX84C5V1')!.el, i0 = bis(i => 470 * i + z.bv! + z.nvz! * Math.log(i / z.ibv! + Math.exp(-z.bv! / z.nvz!)) + z.rs * i - 12, 1e-9, 0.02)
  const x = run([V(1, 12), R(1, 2, 470), D(0, 2, z)])
  ok(rel(-x.i(2), i0) < 1e-5, `BZX84C5V1 an 12 V über 470 Ω: ${n(-x.i(2) * 1000, 4)} mA, ${n(x.v(2), 4)} V (Bisektion ${n(i0 * 1000, 4)} mA)`)
  // Diodes Inc. DS18001: Uz 4,8…5,4 V bei 5 mA, Zzt ≤ 60 Ω (5 mA), Zzk ≤ 480 Ω (1 mA); gemessen über ±2 % Strom
  for (const [t, izt, lo, hi, zt, zk] of [['BZX84C3V3', 5e-3, 3.1, 3.5, 95, 600], ['BZX84C5V1', 5e-3, 4.8, 5.4, 60, 480], ['BZX84C12', 5e-3, 11.4, 12.7, 25, 150], ['BZX84C24', 5e-3, 22.8, 25.6, 70, 250]] as const) {
    const m = M.zenerModel(t)!.el, u = (i: number) => run([I(0, 1, i), D(0, 1, m)]).v(1), dz = (i: number) => (u(1.02 * i) - u(0.98 * i)) / (0.04 * i)
    ok(u(izt) > lo && u(izt) < hi && dz(izt) < zt * 1.03 && dz(1e-3) < zk * 1.01, `${t}: ${n(u(izt), 3)} V bei 5 mA (${lo}…${hi}), ${n(dz(izt), 1)} Ω (≤ ${zt}), ${n(dz(1e-3), 0)} Ω bei 1 mA (≤ ${zk})`)
  }
  // Vishay 88390: SMAJ5.0A UBR 6,40…7,07 V bei 10 mA, Uc 9,2 V bei 43,5 A (Höchstwert, gehört zum größten UBR); Modell mit mittlerem UBR → 9,2 − 0,335 V
  for (const [t, it, lo, hi, ipp, uc] of [['SMAJ5.0A', 0.01, 6.4, 7.07, 43.5, 9.2], ['SMAJ12A', 1e-3, 13.3, 14.7, 20.1, 19.9], ['SMAJ24A', 1e-3, 26.7, 29.5, 10.3, 38.9]] as const) {
    const m = M.tvsModel(t)!.el, u = (i: number) => run([I(0, 1, i), D(0, 1, m)]).v(1), want = uc - (hi - lo) / 2
    ok(u(it) > lo && u(it) < hi && rel(u(ipp), want) < 0.005, `${t}: ${n(u(it), 2)} V bei ${it * 1000} mA (${lo}…${hi}), klemmt bei ${ipp} A auf ${n(u(ipp), 2)} V (aus der Tabelle ${n(want, 2)} V)`)
  }
}

console.log('=== Bipolartransistor')
{
  // Ubc = 0: qb = (1+√(1+4x))/2 mit x = Icc/Ikf, daraus exakt β = Bf/(1 + Ic/Ikf)
  const q: E = { t: 'Q', a: 1, b: 0, g: 2, is: 1e-14, bf: 200, br: 2, vaf: 80, ikf: 0.05, vt: VT_DEFAULT, pnp: false }
  let worst = 0
  for (const u of [0.66, 0.7, 0.75, 0.8]) { const x = run([V(1, u), V(2, u), q]), ic = -x.i(0), ib = -x.i(1); worst = Math.max(worst, rel(ic / ib, 200 / (1 + ic / 0.05))) }
  ok(worst < 1e-6, `Verstärkungsabfall bei großem Strom: β = Bf/(1+Ic/Ikf), größte Abweichung ${worst.toExponential(1)}`)
  // Sättigung ohne Early und Stromrückgang (Ebers-Moll): Uce = Ut·ln[(1 + (βz+1)/Br)/(1 − βz/Bf)], βz = Ic/Ib
  for (const pnp of [false, true]) {
    const s = pnp ? -1 : 1, x = run([I(0, 1, s * 0.01), I(0, 2, s * 1e-3), { ...q, vaf: 0, ikf: 0, pnp } as E]), want = VT_DEFAULT * Math.log((1 + 11 / 2) / (1 - 10 / 200))
    ok(rel(s * x.v(1), want) < 1e-5, `${pnp ? 'PNP' : 'NPN'} Sättigungsspannung bei Ic/Ib = 10: ${n(s * x.v(1) * 1000, 3)} mV (Ebers-Moll ${n(want * 1000, 3)} mV)`)
  }
  // Datenblätter: BC847B (Diodes DS11108 Rev. 28) hFE 290 typ und Ube 0,66 V bei 2 mA/5 V, UceSat typ 90 mV (10/0,5 mA) und 200 mV (100/5 mA)
  const el = (t: string, c: number, e: number, b: number): E[] => { const m = M.bjtModel(t); return [{ t: 'Q', a: 9, b: e, g: b, ...m.el, pnp: m.pnp }, R(c, 9, m.rc)] }
  const hfe = (t: string, ic: number, uce: number) => { const f = (ib: number) => -run([V(1, uce), I(0, 2, ib), ...el(t, 1, 0, 2)]).i(0); const ib = bis(b => f(b) - ic, 0, ic); return { h: ic / ib, u: run([V(1, uce), I(0, 2, ib), ...el(t, 1, 0, 2)]).v(2) } }
  const sat = (t: string, ic: number, ib: number) => { const x = run([I(0, 1, ic), I(0, 2, ib), ...el(t, 1, 0, 2)]); return { ce: x.v(1), be: x.v(2) } }
  const a = hfe('BC847B', 2e-3, 5), s1 = sat('BC847B', 10e-3, 0.5e-3), s2 = sat('BC847B', 0.1, 5e-3)
  ok(rel(a.h, 290) < 2e-3 && Math.abs(a.u - 0.66) < 1e-3, `BC847B: hFE ${n(a.h, 1)} (typ 290), Ube ${n(a.u, 4)} V (typ 0,66 V) bei 2 mA, 5 V`)
  ok(rel(s1.ce, 0.09) < 0.15 && rel(s2.ce, 0.2) < 0.15 && rel(s1.be, 0.7) < 0.03, `BC847B Sättigung: ${n(s1.ce * 1000, 0)} mV (typ 90), ${n(s2.ce * 1000, 0)} mV (typ 200), Ube ${n(s1.be, 3)} V (typ 0,700); bei 100 mA Ube ${n(s2.be, 3)} statt 0,900 V, der Basisbahnwiderstand fehlt`)
  // onsemi 2N3903/D Rev. 9: hFE ≥ 100…300 (10 mA), ≥ 60 (50 mA), ≥ 30 (100 mA) bei 1 V; UceSat ≤ 0,2 V (10/1 mA), ≤ 0,3 V (50/5 mA); UbeSat 0,65…0,85 V
  const h = [10e-3, 50e-3, 0.1].map(i => hfe('2N3904', i, 1).h), t1 = sat('2N3904', 10e-3, 1e-3), t2 = sat('2N3904', 50e-3, 5e-3)
  ok(h[0] > 100 && h[0] < 300 && h[1] > 60 && h[2] > 30 && t1.ce < 0.2 && t2.ce < 0.3 && t1.be > 0.65 && t1.be < 0.85, `2N3904 in den Grenzen: hFE ${h.map(x => n(x, 0)).join('/')} bei 10/50/100 mA, UceSat ${n(t1.ce, 3)}/${n(t2.ce, 3)} V, UbeSat ${n(t1.be, 3)} V`)
}

console.log('=== MOSFET')
{
  const m = (o: Partial<Extract<SimElem, { t: 'M' }>> = {}): E => ({ t: 'M', a: 2, b: 0, g: 3, k: 0.4, vt0: 2, lambda: 0, nvt: 0.02, pmos: false, ...o })
  // Sättigung: I = k/2·(Ugs−Ut)²; Widerstandsbereich: k(Uv·u − u²/2) = (U−u)/R → quadratische Gleichung
  const x = run([V(1, 20), R(1, 2, 20), V(3, 4), m()]), want = 20 - 20 * 0.2 * 4
  const y = run([V(1, 20), R(1, 2, 100), V(3, 6), m()]), A = 0.2, B = -(0.4 * 4 + 0.01), C = 0.2, u = (-B - Math.sqrt(B * B - 4 * A * C)) / (2 * A)
  ok(rel(x.v(2), want) < 1e-9 && rel(y.v(2), u) < 1e-9, `Arbeitspunkt: Sättigung ${n(x.v(2), 6)} V (soll ${n(want, 6)}), Widerstandsbereich ${n(y.v(2), 6)} V (soll ${n(u, 6)})`)
  const p = run([V(1, 20), R(2, 0, 100), V(3, 14), m({ a: 2, b: 1, pmos: true })])
  ok(rel(20 - p.v(2), y.v(2)) < 1e-7, `P-Kanal spiegelbildlich: ${n(20 - p.v(2), 6)} V über dem Transistor`)
  const rev = run([V(1, -1), V(3, 6), R(1, 2, 0.001), m()]) // Ugd = 7 V, Uds = −1 V: Strom Source → Drain
  ok(rel(-rev.i(3), 0.4 * ((6 + 0.998 - 2 + 0.002) * 1 - 0.5)) < 5e-3, `Rückwärts leitend (Verpolschutz): ${n(rev.i(3), 3)} A bei −1 V`)
  // AO3400A Rev. 3.1: Rds(on) typ 18/19/24 mΩ bei 10/4,5/2,5 V; AO3401A: 41/47/60 mΩ. Der Wert bei 4,5 V dient nicht zur Anpassung.
  const ron = (t: string, ug: number) => { const q = M.mosfetModel(t), s = q.pmos ? -1 : 1, z = run([I(0, 1, s * 0.1), R(1, 2, Math.max(q.el.r0, 1e-6)), V(3, s * ug), { t: 'M', a: 2, b: 0, g: 3, k: q.el.k, vt0: q.el.vt0, lambda: q.el.lambda, nvt: q.el.nvt, pmos: q.pmos }]); return s * z.v(1) / 0.1 * 1000 }
  for (const [t, r10, r45, r25] of [['AO3400', 18, 19, 24], ['AO3401', 41, 47, 60]] as const) { const g = [10, 4.5, 2.5, 3.3].map(v => ron(t, v)); ok(rel(g[0], r10) < 0.005 && rel(g[1], r45) < 0.04 && rel(g[2], r25) < 0.01, `${t}: ${g.slice(0, 3).map(v => n(v, 1)).join('/')} mΩ bei 10/4,5/2,5 V (Tabelle ${r10}/${r45}/${r25}, bei 4,5 V ${pct(g[1], r45)}); bei 3,3 V ${n(g[3], 1)} mΩ`) }
  // Schwelle: Uds = Ugs, Id = 250 µA laut Tabelle (AO3400A typ 1,05 V; IRLML6344 typ 0,8 V bei 10 µA)
  for (const [t, ut, i] of [['AO3400', 1.05, 250e-6], ['IRLML6344', 0.8, 10e-6]] as const) { const q = M.mosfetModel(t), z = run([V(1, ut), { t: 'M', a: 1, b: 0, g: 1, k: q.el.k, vt0: q.el.vt0, lambda: q.el.lambda, nvt: q.el.nvt, pmos: false }]); ok(rel(-z.i(0), i) < 0.02, `${t}: ${n(-z.i(0) * 1e6, 1)} µA an der Schwelle ${n(ut, 2)} V (Tabelle ${i * 1e6} µA)`) }
  ok(ron('IRFZ44N', 3.3) > 200 && ron('IRLZ44N', 5) < 32, `Gate-Spannung zählt: IRFZ44N bei 3,3 V ${n(ron('IRFZ44N', 3.3), 0)} mΩ (früher wie voll durchgesteuert), IRLZ44N bei 5 V ${n(ron('IRLZ44N', 5), 1)} mΩ (Tabelle höchstens 25)`)
}

console.log('=== Kondensator mit Serienwiderstand und Gleichspannungsverlust, Spule mit Sättigung')
{
  // Einschalten von 10 V auf R + (ESR, C): i = U/(R+ESR)·e^{−t/τ}, Klemmenspannung = U − R·i
  const tau = (10 + 0.5) * 100e-6, x = run([{ t: 'V', a: 1, b: 0, wave: { kind: 'pulse', v1: 0, v2: 10, td: 0, tr: 1e-9, tf: 1e-9, pw: 1, per: 2 }, rs: 0 }, R(1, 2, 10), { t: 'C', a: 2, b: 0, c: 100e-6, esr: 0.5 }], { tstop: 3e-3, dtMax: 1e-5 })
  let w = 0; x.t.forEach((t, k) => { if (t > 2e-9) w = Math.max(w, Math.abs(x.v(2, k) - (10 - 10 * 10 / 10.5 * Math.exp(-t / tau)))) })
  ok(x.st === 0 && w < 2e-3, `Serienwiderstand 0,5 Ω: Klemmenspannung springt auf ${n(10 * 0.5 / 10.5, 3)} V, größter Fehler ${n(w * 1000, 2)} mV von 10 V`)
  // Laden mit Konstantstrom: I·t = Q(U) = ∫C(u)du (Simpson, 2000 Stützen); Verlustkurve wie review/physics.ts: 4,7 µF X7R 0805
  const bias = { u0: M.biasHalf(u => mlccRetention(4.7e-6, '0805', 'X7R', u), DC_BIAS.X7R.n)!, un: DC_BIAS.X7R.n }, cv = (u: number) => 4.7e-6 / (1 + Math.pow(u / bias.u0, bias.un))
  let wr = 0; for (const u of [1, 3, 6, 12, 25]) wr = Math.max(wr, rel(cv(u) / 4.7e-6, mlccRetention(4.7e-6, '0805', 'X7R', u)!))
  const Q = (u: number) => { const h = u / 2000; let s = cv(0) + cv(u); for (let k = 1; k < 2000; k++) s += (k % 2 ? 4 : 2) * cv(k * h); return s * h / 3 }
  const y = run([I(0, 1, 1e-3), { t: 'C', a: 1, b: 0, c: 4.7e-6, ...bias }], { tstop: 40e-3, dtMax: 1e-4, uic: true })
  let we = 0; y.t.forEach((t, k) => { if (t > 1e-3) we = Math.max(we, rel(Q(y.v(1, k)), 1e-3 * t)) })
  ok(y.st === 0 && wr < 1e-9 && we < 1e-4, `4,7 µF X7R 0805: bei 12 V bleiben ${n(100 * cv(12) / 4.7e-6, 1)} % (Median der Herstellerdaten 47 %, switchmode.io), Ladung auf ${(we * 1e6).toFixed(0)} ppm genau`)
  // Beide zusammen, Entladung über R: Ladungserhaltung, Endwert 0
  const z = run([V(1, 5), R(1, 2, 1), { t: 'C', a: 2, b: 0, c: 10e-6, esr: 0.01, ...bias }], { tstop: 1e-3, uic: true }); ok(z.st === 0 && Math.abs(z.v(2) - 5) < 1e-6, `Verlust und Serienwiderstand zusammen: Endwert ${n(z.v(2), 6)} V`)
  // Spule an fester Spannung: λ(i) = U·t; bei Isat ist die differentielle Induktivität auf 70 % gefallen
  const L = 10e-6, is = M.satParam(3), lam = (i: number) => L * (0.99 * i / Math.sqrt(1 + (i / is) ** 2) + 0.01 * i), ld = (i: number) => (lam(i + 1e-5) - lam(i - 1e-5)) / 2e-5
  const s = run([V(1, 5), { t: 'L', a: 1, b: 0, l: L, rs: 0, is }], { tstop: 12e-6, dtMax: 5e-8, uic: true })
  let wl = 0; s.t.forEach((t, k) => { if (t > 1e-7) wl = Math.max(wl, rel(lam(s.i(1, k)), 5 * t)) })
  ok(s.st === 0 && wl < 1e-4 && Math.abs(ld(3) / L - 0.7) < 1e-4, `Sättigung ab 3 A: Fluss auf ${(wl * 1e6).toFixed(0)} ppm genau, nach 12 µs ${n(s.i(1), 2)} A (ideale Spule 6,00 A), Ld(Isat) = ${n(100 * ld(3) / L, 1)} %`)
}

console.log('=== Operationsverstärker, Komparator, Optokoppler, Relais')
{
  const op = (o: Partial<Extract<SimElem, { t: 'OP' }>> = {}): E => ({ t: 'OP', a: 2, b: 0, cp: 1, cn: 2, vcc: 3, a0: 1e6, gbw: 1e6, sr: 0.5e6, rout: 0, hi: 1.5, lo: 0, isrc: 0.03, isink: 0.02, ...o })
  // Spannungsfolger, Sprung U: y' = SR·tanh(ω(U−y)/SR) → sinh(ω(U−y)/SR) = sinh(ωU/SR)·e^{−ωt} (A0 → ∞)
  const w = 2 * Math.PI * 1e6, step = (u: number): E => ({ t: 'V', a: 1, b: 0, wave: { kind: 'pulse', v1: 0, v2: u, td: 0, tr: 1e-12, tf: 1e-12, pw: 1, per: 2 }, rs: 0 })
  for (const [u, T] of [[0.05, 1e-6], [5, 15e-6]] as const) {
    const x = run([step(u), V(3, 12), op({ a0: 1e9 })], { tstop: T, dtMax: T / 1000 })
    const asinh = Math.asinh, exact = (t: number) => { const s = w * u / 0.5e6; const ls = s > 30 ? s - Math.LN2 : Math.log(Math.sinh(s)), v = ls - w * t; return u - 0.5e6 / w * (v > 30 ? v + Math.LN2 : asinh(Math.exp(v))) }
    let e = 0; x.t.forEach((t, k) => { if (t > 1e-11) e = Math.max(e, Math.abs(x.v(2, k) - exact(t)) / u) })
    ok(x.st === 0 && e < 2e-3, `Folger, Sprung ${n(u, 2)} V: ${u < 1 ? 'Bandbreite 1 MHz' : 'Anstiegsgeschwindigkeit 0,5 V/µs'}, größter Fehler ${(e * 1e6).toFixed(0)} ppm der Sprunghöhe`)
  }
  // Nichtinvertierender Verstärker ×11 mit A0 = 1e5: Ua = Ue·A0/(1 + A0/11); Aussteuergrenze V+ − 1,5 V; Strombegrenzung 30 mA
  const amp = (u: number, rl = 1e4, o: Partial<Extract<SimElem, { t: 'OP' }>> = {}) => run([V(1, u), V(3, 12), op({ cn: 4, a0: 1e5, rout: 50, lo: 0.005, ...o }), R(2, 4, 1e5), R(4, 0, 1e4), R(2, 0, rl)])
  const io = (v: number) => v / 1e4 + v / 1.1e5, want = 0.5e5 / (1 + 1e5 / 11)
  ok(rel(amp(0.5, 1e4, { rout: 0 }).v(2), want) < 1e-8 && rel(amp(2).v(2) + 50 * io(amp(2).v(2)), 10.5) < 1e-7 && rel(amp(0.5, 100).v(2), 0.03 / (1 / 100 + 1 / 1.1e5)) < 1e-6, `Verstärker ×11: ${n(amp(0.5, 1e4, { rout: 0 }).v(2), 6)} V (soll ${n(want, 6)}), Grenze ${n(amp(2).v(2), 3)} V an 12 V, an 100 Ω begrenzt der Strom auf ${n(amp(0.5, 100).v(2), 3)} V`)
  const sup = amp(0.5, 1000)
  ok(rel(-sup.i(1), sup.v(2) / 1000 + sup.v(2) / 1.1e5) < 1e-6, `Laststrom kommt aus der Versorgung: ${n(-sup.i(1) * 1000, 4)} mA`)
  // LM393 (TI SLCS005AH): Ausgang unten typ 130…150 mV bei 4 mA, Ausgang sonst offen
  const c = M.opModel('LM393')!.el, cmp = (d: number) => run([V(1, 2.5 + d), V(4, 2.5), V(3, 5), R(3, 2, (5 - 0.15) / 4e-3), op({ cn: 4, ...c })])
  ok(Math.abs(cmp(-0.01).v(2) - 0.15) < 0.01 && Math.abs(cmp(0.01).v(2) - 5) < 1e-3, `LM393: ${n(cmp(-0.01).v(2) * 1000, 0)} mV bei 4 mA (typ 130–150 mV), offen ${n(cmp(0.01).v(2), 4)} V`)
  // Rechteckgenerator mit Komparator: Schwellen 1/3 und 2/3 (drei gleiche Widerstände), t = R·C·ln(…) mit Pull-up R/100; Periode = 2·RC·ln 2 bei starrem Ausgang
  const sch = run([V(3, 5), R(3, 1, 1e5), R(1, 0, 1e5), R(1, 2, 1e5), R(3, 2, 2000), R(2, 4, 1e5), { t: 'C', a: 4, b: 0, c: 1e-8 }, op({ cn: 4, ...c })], { tstop: 8e-3, dtMax: 5e-6, uic: true })
  const up: number[] = []; for (let k = 1; k < sch.t.length; k++) if (sch.v(2, k - 1) < 2.5 && sch.v(2, k) >= 2.5) up.push(sch.t[k])
  const per = (up[up.length - 1] - up[1]) / (up.length - 2), ideal = 2 * 1e5 * 1e-8 * Math.log(2); ok(sch.st === 0 && up.length > 3 && rel(per, ideal) < 0.05, `Rechteckgenerator: Periode ${n(per * 1000, 3)} ms (2·RC·ln 2 = ${n(ideal * 1000, 3)} ms bei starrem Ausgang)`)
  // Optokoppler: Ic = CTR·I_LED bei ausreichender Kollektorspannung
  const o = M.optoModel('PC817B')!, x = run([V(1, 5), R(1, 2, 750), { t: 'OC', a: 3, b: 0, cp: 2, cn: 0, is: o.led.is, n: o.led.n, vt: VT_DEFAULT, ctr: o.ctr, vs: o.vs }, V(4, 5), R(4, 3, 100)])
  ok(rel(x.i(2) / x.i(1), 1.9) < 1e-6 && Math.abs(x.v(2) - 1.14) < 0.03, `Optokoppler Klasse B: ${n(x.i(1) * 1000, 3)} mA LED → ${n(x.i(2) * 1000, 3)} mA (190 %)`)
  // Relais: Spulenstrom U/R·(1 − e^{−tR/L}), Anzug bei 75 % der Nennspannung (Songle SRD): t = −L/R·ln(1 − 0,75)
  const rl = M.relayModel('SRD-05VDC-SL-C')!, rel5 = (u: number): E[] => [step(u), { t: 'L', a: 1, b: 2, l: rl.l, rs: 0 }, R(2, 0, rl.r), V(3, 24), { t: 'SW', a: 3, b: 4, cp: 2, cn: 0, ron: 0.1, roff: 1e9, vth: rl.ion * rl.r, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos: false, hyst: (rl.ion - rl.ioff) * rl.r }, R(4, 0, 100)]
  const k1 = run(rel5(5), { tstop: 30e-3, dtMax: 1e-4 }); let tOn = 0; for (let k = 1; k < k1.t.length && !tOn; k++) if (k1.v(4, k) > 12) tOn = k1.t[k]
  ok(k1.st === 0 && rel(tOn, 5e-3 * Math.log(4)) < 0.005 && run(rel5(3.6), { tstop: 30e-3 }).v(4) < 1, `Relais 5 V: zieht nach ${n(tOn * 1000, 3)} ms an (soll ${n(5 * Math.log(4), 3)} ms), mit 3,6 V gar nicht`)
  const hy = (v0: number) => run([{ t: 'V', a: 1, b: 0, wave: { kind: 'pulse', v1: v0, v2: 2, td: 1e-3, tr: 1e-4, tf: 1e-4, pw: 1, per: 2 }, rs: 0 }, ...rel5(5).slice(1)], { tstop: 60e-3 }).v(4)
  ok(hy(5) > 20 && hy(0) < 1, 'Relais mit Hysterese: bei 2 V bleibt es angezogen, zieht aber nicht neu an')
}

console.log('=== Regler: Strombegrenzung, Anlauf, Unterspannung, Rückführteiler')
{
  const reg = (o: Partial<Extract<SimElem, { t: 'REG' }>> = {}): E => ({ t: 'REG', in: 1, out: 2, gnd: 0, vset: 3.3, dropout: 0, iq: 55e-6, eff: 1, kind: 'ldo', rout: 0, ...o })
  const dc = (vin: number, rl: number, o: Partial<Extract<SimElem, { t: 'REG' }>> = {}) => run([V(1, vin), reg(o), R(2, 0, rl)])
  ok(rel(dc(5, 2, { ilim: 0.9 }).v(2), 1.8) < 1e-9 && rel(dc(5, 10, { ilim: 0.9 }).v(2), 3.3) < 1e-9 && rel(-dc(5, 2, { ilim: 0.9 }).i(0), 0.9 + 55e-6) < 1e-9, 'Strombegrenzung 0,9 A: an 2 Ω nur 1,8 V, an 10 Ω volle 3,3 V')
  // AP2112 (Diodes DS39724): Abfall 125 mV bei 300 mA, 250 mV bei 600 mA. Uein 3,4 V an 5,5 Ω: I = 3,4/(5,5+0,41667)
  const d = dc(3.4, 5.5, { rdrop: 0.25 / 0.6 }); ok(rel(d.v(2), 3.4 * 5.5 / (5.5 + 0.25 / 0.6)) < 1e-9, `Abfall wächst mit dem Strom: ${n(d.v(2), 4)} V aus 3,4 V bei ${n(d.i(2), 3)} A`)
  ok(dc(2.9, 100, { uvlo: 3 }).v(2) < 1e-6 && rel(dc(3.1, 1e4, { uvlo: 3 }).v(2), 3.1) < 1e-6, 'Unterspannungsschwelle 3 V: bei 2,9 V aus, bei 3,1 V an')
  const en = (u: number) => run([V(1, 5), V(3, u), reg({ en: 3, ven: 1.2 }), R(2, 0, 100)]).v(2); ok(en(1.1) < 1e-6 && rel(en(1.3), 3.3) < 1e-9, 'Freigabepin: Schwelle 1,2 V')
  // Rückführteiler 73,2 k / 10 k mit 0,6 V: Uaus = 0,6·(1 + 7,32) = 4,992 V, unabhängig von der Last (rout auf den Ausgang bezogen)
  const fb = (o: Partial<Extract<SimElem, { t: 'REG' }>> = {}, r2 = 1e4, r1 = 73200, rl = 10): E[] => [V(1, 12), reg({ kind: 'buck', eff: 0.9, dropout: 0.5, vset: 4.992, vref: 0.6, fb: 3, iq: 0, ...o }), R(2, 3, r1), R(3, 0, r2), R(2, 0, rl)]
  const b1 = run(fb()), io = 4.992 / 10 + 0.6 / 1e4
  ok(rel(b1.v(2), 4.992) < 1e-7 && rel(-b1.i(0), 4.992 * io / (0.9 * 12)) < 1e-6, `Teiler am Rückführpin: ${n(b1.v(2), 5)} V, Eingang ${n(-b1.i(0) * 1000, 3)} mA aus der Leistungsbilanz`)
  const nl = net(fb()); for (const [i, kind, want, what] of [[3, 'open', 0.6, 'unterer Widerstand offen: Ausgang = Referenz'], [2, 'open', 11.5, 'oberer Widerstand offen: Ausgang läuft auf Eingang − Abfall'], [3, 'short', 11.5, 'unterer Widerstand kurzgeschlossen: Ausgang läuft hoch']] as const) {
    const f = injectFault(nl, 'X' + i, kind)!, r = runCompiled(compile(f), packOptions({ tstop: 0 }), Int32Array.of(2)); ok(r.status === 0 && rel(r.data[0], want) < 2e-3, `Fehler im Teiler, ${what}: ${n(r.data[0], 3)} V`) }
  // Sanftanlauf 4 ms an 1000 µF: Rampe 1,25 V/ms → Ladestrom C·dU/dt = 1,248 A; mit Strombegrenzung 1 A steigt der Ausgang mit I/C
  const ss = (ilim: number) => run([...fb({ tss: 4e-3, ...(ilim ? { ilim } : {}) }, 1e4, 73200, 1e6), { t: 'C', a: 2, b: 0, c: 1e-3 }], { tstop: 8e-3, dtMax: 2e-5, uic: true })
  const s0 = ss(0), s1 = ss(1), at = (x: typeof s0, t: number) => { let k = 0; while (x.t[k] < t) k++; const f = (t - x.t[k - 1]) / (x.t[k] - x.t[k - 1]); return x.v(2, k - 1) + f * (x.v(2, k) - x.v(2, k - 1)) }
  let ir = 0; s0.t.forEach((t, k) => { if (t > 1e-4 && t < 3.9e-3) ir = Math.max(ir, Math.abs(-s0.v(2, k) / 1e6 + s0.i(1, k) - 1.248)) })
  ok(ir < 5e-3, `Ladestrom im Anlauf 1,248 A ohne Schwingen der Trapezregel: größte Abweichung ${n(ir * 1000, 2)} mA`)
  ok(s0.st === 0 && Math.abs(at(s0, 2e-3) - 4.992 / 2) < 0.01 && Math.abs(at(s0, 7e-3) - 4.992) < 1e-3 && s1.st === 0 && Math.abs(at(s1, 3e-3) - at(s1, 1e-3) - 2) < 0.01, `Sanftanlauf 4 ms: ${n(at(s0, 2e-3), 3)} V zur Halbzeit; mit 1 A Begrenzung an 1000 µF ${n(at(s1, 3e-3) - at(s1, 1e-3), 3)} V in 2 ms (I/C = 2,000)`)
  // Konstantstromlast: exakter Strom an der Schiene, Kondensator entlädt sich linear
  const g: E = { t: 'G', a: 2, b: 0, cp: 2, cn: 0, gm: 6 * 0.1 / 5, lim: 0.1 }, ld = run([V(1, 5), { t: 'SW', a: 1, b: 2, cp: 0, cn: 0, ron: 1e-3, roff: 1e9, vth: 0, mode: 'pwm', f: 10, duty: 0.01, delay: 0, pmos: false }, { t: 'C', a: 2, b: 0, c: 1e-3 }, g], { tstop: 11e-3, dtMax: 1e-4 })
  ok(rel(run([V(2, 5), g]).i(1), 0.1) < 2e-5 && ld.st === 0 && Math.abs(ld.v(2) - 4) < 3e-3, `Konstantstromlast: 100 mA an 5 V, nach 10 ms Entladung an 1000 µF ${n(ld.v(2), 3)} V (5 − I·t/C = 4,000)`)
}

console.log('=== Rust-Kern gegen TypeScript (bitgleich) und SPICE-Ausgabe')
{
  let diff = 0, cnt = 0, ts = 0; const same = (a: Float64Array, b: Float64Array) => a.length === b.length && a.every((v, k) => Object.is(v, b[k]))
  for (const { nl, o } of pool) { if (cnt > 400) break; cnt++; const c = compile(nl), pr = Int32Array.from({ length: nl.nodes.length + nl.elems.length }, (_, i) => i), a = runCompiled(c, packOptions(o), pr), b = runSimTs(c, packOptions(o), pr); if (a.engine === 'ts') ts++; if (a.status !== b.status || !same(a.t, b.t) || !same(a.data, b.data) || !same(a.stats, b.stats)) diff++ }
  ok(diff === 0, `${cnt} Netze dieses Tests, ${cnt - ts} mit dem Rust-Kern: ${diff} Abweichungen`)
  const s = toSpice(net([V(1, 5), D(1, 0, M.zenerModel('BZX84C5V1')!.el), { t: 'M', a: 2, b: 0, g: 1, k: 1, vt0: 1, lambda: 0.01, nvt: 0.04, pmos: false }, { t: 'Q', a: 2, b: 0, g: 1, is: 1e-14, bf: 100, br: 1, vaf: 75, ikf: 0.1, vt: VT_DEFAULT, pnp: true }, { t: 'OP', a: 2, b: 0, cp: 1, cn: 2, vcc: 1, a0: 1e5, gbw: 1e6, sr: 5e5, rout: 50, hi: 1.5, lo: 0, isrc: 0.03, isink: 0.02 }]), { tstop: 1e-3 })
  ok(/Bv=5.1 Ibv=0.005 Nbv=/.test(s) && /NMOS\(Level=1 Kp=1 Vto=1/.test(s) && /PNP\(Is=1e-14/.test(s) && /tanh\(/.test(s) && !/undefined|NaN/.test(s), 'SPICE-Netzliste kennt Durchbruch, MOSFET, Transistor und Operationsverstärker')
}
console.log(failed ? `\n${failed} Fehler` : '\nalle bestanden')
process.exit(failed ? 1 : 0)
