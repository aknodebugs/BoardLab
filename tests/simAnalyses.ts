// Auswertungen über dem Löser: Frequenzgang, Schleifenverstärkung, Leistung je Bauteil, Kennlinie, Anlauf, Arbeitspunkttabelle.
// Sollwerte aus geschlossenen Lösungen, die jeweils im Kommentar stehen; die Rechnung des Programms dient nie als Sollwert.
//   npx tsx tests/simAnalyses.ts
import { acSweep, loopGains, operatingPoint, powerByPart, runTraces, startup, sweep, evaluate } from '../src/core/sim/service'
import { linearAt, nodeResistance } from '../src/core/sim/ac'
import { withValue } from '../src/core/sim/studies'
import { dcWave, squareWave, VT_DEFAULT, type SimElem, type SimNetlist } from '../src/core/sim/netlist'
import { diodeModel } from '../src/core/sim/models'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300), n = (v: number, d = 3) => v.toFixed(d).replace('.', ','), ppm = (v: number) => `${(v * 1e6).toPrecision(2)} ppm`
const net = (names: string[], f: (k: (s: string) => number) => SimElem[]): SimNetlist => { const nodes = ['0', ...names]; return { nodes, elems: f(s => nodes.indexOf(s)) } }
const throws = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
const V = (a: number, v: number, rs = 0, ref = 'Quelle in'): SimElem => ({ t: 'V', ref, a, b: 0, wave: dcWave(v), rs }), R = (ref: string, a: number, b: number, r: number): SimElem => ({ t: 'R', ref, a, b, r }), C = (ref: string, a: number, b: number, c: number, esr = 0): SimElem => ({ t: 'C', ref, a, b, c, ...(esr ? { esr } : {}) })
const A0 = 1e5, GBW = 1e6, TAU = A0 / (2 * Math.PI * GBW), W = 2 * Math.PI
const OP = (ref: string, out: number, cp: number, cn: number, vcc: number, vee: number, o: Partial<Extract<SimElem, { t: 'OP' }>> = {}): SimElem => ({ t: 'OP', ref, a: out, b: vee, cp, cn, vcc, a0: A0, gbw: GBW, sr: 1e6, rout: 0, hi: 0.1, lo: 0.1, isrc: 0.05, isink: 0.05, ...o })

console.log('=== Frequenzgang gegen geschlossene Lösungen')
{
  // RC-Tiefpass: H = 1/(1 + jωRC), fg = 1/(2πRC) = 159,155 Hz, dort −45°
  const rc = net(['in', 'out'], k => [V(k('in'), 5), R('R1', k('in'), k('out'), 1e3), C('C1', k('out'), 0, 1e-6)]), a = acSweep(rc, { source: 'Quelle in', probe: { kind: 'v', net: 'out' }, from: 1, to: 1e5 }), fg = 1 / (W * 1e-3)
  let dm = 0, dp = 0; for (const p of a.points) { const x = p.f / fg; dm = Math.max(dm, rel(p.mag, 1 / Math.hypot(1, x))); dp = Math.max(dp, Math.abs(p.phase + Math.atan(x) * 360 / W)) }
  ok(dm < 1e-9 && dp < 1e-6 && a.f3dB.length === 1 && rel(a.f3dB[0], fg) < 1e-4, `RC-Tiefpass: Betrag auf ${ppm(dm)}, Phase auf ${dp.toExponential(1)}°, Grenzfrequenz ${n(a.f3dB[0], 2)} Hz (Formel ${n(fg, 2)} Hz)`)
  // Reihenschwingkreis L 100 µH mit 0,5 Ω, C 1 µF mit 0,1 Ω, R 2 Ω, Ausgang am Kondensator samt Serienwiderstand
  const L = 1e-4, c = 1e-6, rl = 0.5, esr = 0.1, r = 2
  const s = net(['in', 'x', 'out'], k => [V(k('in'), 0), R('R1', k('in'), k('x'), r), { t: 'L', ref: 'L1', a: k('x'), b: k('out'), l: L, rs: rl }, C('C1', k('out'), 0, c, esr)]), b = acSweep(s, { source: 'Quelle in', probe: { kind: 'v', net: 'out' }, from: 100, to: 1e6, perDecade: 50 })
  let e = 0; for (const p of b.points) { const w = W * p.f, zr = esr, zi = -1 / (w * c), tr = r + rl + esr, ti = w * L + zi, d = tr * tr + ti * ti, hr = (zr * tr + zi * ti) / d, hi = (zi * tr - zr * ti) / d; e = Math.max(e, Math.hypot(p.mag * Math.cos(p.phase * W / 360) - hr, p.mag * Math.sin(p.phase * W / 360) - hi) / Math.hypot(hr, hi)) }
  ok(e < 1e-8, `Schwingkreis mit ESR und Wicklungswiderstand: komplexer Verlauf auf ${ppm(e)}, Überhöhung ${n(b.peak.db, 2)} dB bei ${n(b.peak.f / 1000, 2)} kHz`)
  // Diode: differentieller Widerstand n·Ut/(I + Is); Teiler mit 1 kΩ. I aus der Kennlinie selbst (ohne Bahnwiderstand)
  const d1 = diodeModel('1N4148').el, d = net(['in', 'k'], k => [V(k('in'), 5), R('R1', k('in'), k('k'), 1e3), { t: 'D', ref: 'D1', a: k('k'), k: 0, is: d1.is, n: d1.n, vt: VT_DEFAULT }])
  const i = (5 - evaluate(d, { probe: { kind: 'v', net: 'k' }, metric: 'dc' }).value) / 1e3, rd = d1.n * VT_DEFAULT / (i + d1.is), h = acSweep(d, { source: 'Quelle in', probe: { kind: 'v', net: 'k' }, from: 1, to: 10 }).points[0].mag
  ok(rel(h, rd / (1e3 + rd)) < 1e-6, `Diode bei ${n(i * 1000, 2)} mA: Kleinsignalwiderstand ${n(rd, 2)} Ω, Teiler auf ${ppm(rel(h, rd / (1e3 + rd)))}`)
  // Verstärkerstufe mit MOSFET: Verstärkung = Steigung der Gleichstromkennlinie (zentraler Differenzenquotient ±1 mV)
  const st = (ug: number) => net(['vdd', 'g', 'd'], k => [V(k('vdd'), 10, 0, 'Quelle vdd'), V(k('g'), ug, 0, 'Quelle g'), R('RD', k('vdd'), k('d'), 1e3), { t: 'M', ref: 'Q1', a: k('d'), b: 0, g: k('g'), k: 0.05, vt0: 2, lambda: 0.02, nvt: 0.04, pmos: false }]), vd = (u: number) => evaluate(st(u), { probe: { kind: 'v', net: 'd' }, metric: 'dc' }).value
  const g = acSweep(st(2.4), { source: 'Quelle g', probe: { kind: 'v', net: 'd' }, from: 1, to: 10 }).points[0], slope = (vd(2.401) - vd(2.399)) / 0.002
  ok(rel(g.mag * Math.cos(g.phase * W / 360), slope) < 1e-4, `MOSFET-Stufe: Verstärkung ${n(g.mag, 2)} mit ${n(Math.abs(g.phase), 0)}° gegen Kennliniensteigung ${n(slope, 2)}`)
  ok(/keine Quelle/.test(throws(() => acSweep(rc, { source: 'R1', probe: { kind: 'v', net: 'out' }, from: 1, to: 10 }))) && /Frequenzbereich/.test(throws(() => acSweep(rc, { source: 'Quelle in', probe: { kind: 'v', net: 'out' }, from: 0, to: 10 }))), 'falsche Quelle oder Frequenz 0: verständliche Meldung')
}

console.log('=== Schleifenverstärkung und Phasenreserve')
{
  const amp = (elems: (k: (s: string) => number) => SimElem[], names: string[]) => net(['vp', 'vn', ...names], k => [V(k('vp'), 5, 0, 'Quelle vp'), V(k('vn'), -5, 0, 'Quelle vn'), ...elems(k)])
  // nichtinvertierend ×11: T = A0/(1 + jωτ)·β, β = 1/11. Durchtritt fc = √((A0β)² − 1)/(2πτ), Reserve 180° − atan(2πfc·τ)
  const x11 = amp(k => [V(k('e'), 0.1, 0, 'Quelle e'), OP('U1', k('o'), k('e'), k('m'), k('vp'), k('vn')), R('R1', k('o'), k('m'), 1e4), R('R2', k('m'), 0, 1e3)], ['e', 'o', 'm']), l = loopGains(x11).loops[0], fc = Math.sqrt((A0 / 11) ** 2 - 1) / (W * TAU), pm = 180 - Math.atan(W * fc * TAU) * 360 / W
  ok(l.state === 'stabil' && rel(l.fc!, fc) < 1e-6 && Math.abs(l.pm! - pm) < 1e-4 && rel(l.points[0].mag, A0 / 11 / Math.hypot(1, W * 0.01 * TAU)) < 1e-6, `×11: Durchtritt ${n(l.fc! / 1000, 3)} kHz (Formel ${n(fc / 1000, 3)}), Phasenreserve ${n(l.pm!, 3)}° (Formel ${n(pm, 3)}°)`)
  // Folger mit 1 kΩ Ausgangswiderstand an C: T = A0/((1 + jωτ)(1 + jωRC)). Geschlossen: 2. Ordnung mit ω0 = √((1 + A0)/(τRC)), 2ζω0 = 1/τ + 1/(RC)
  const cl = 10e-9, rc = 1e3 * cl, load = (u: SimElem) => amp(k => [u, OP('U1', k('o'), k('e'), k('o'), k('vp'), k('vn'), { rout: 1e3, isrc: 1, isink: 1, sr: 1e8 }), C('C1', k('o'), 0, cl)], ['e', 'o'])
  const f1 = load(V(3, 0.1, 0, 'Quelle e')), m = loopGains(f1).loops[0]
  let lo = 1, hi = 1e7; for (let i = 0; i < 200; i++) { const f = Math.sqrt(lo * hi), t = A0 / Math.hypot(1, W * f * TAU) / Math.hypot(1, W * f * rc); if (t > 1) lo = f; else hi = f }
  const pm2 = 180 - (Math.atan(W * lo * TAU) + Math.atan(W * lo * rc)) * 360 / W
  ok(rel(m.fc!, lo) < 1e-6 && Math.abs(m.pm! - pm2) < 1e-4 && m.state === 'knapp', `Folger mit 1 kΩ an 10 nF: Phasenreserve ${n(m.pm!, 2)}° (Formel ${n(pm2, 2)}°) → „${m.state}“`)
  // Gegenprobe im Zeitverlauf: Überschwingen exp(−πζ/√(1−ζ²)) nach einem kleinen Sprung
  const w0 = Math.sqrt((1 + A0) / (TAU * rc)), z = (1 / TAU + 1 / rc) / 2 / w0, os = Math.exp(-Math.PI * z / Math.sqrt(1 - z * z))
  const step: SimElem = { t: 'V', ref: 'Quelle e', a: 3, b: 0, rs: 0, wave: { kind: 'pulse', v1: 0, v2: 0.01, td: 1e-6, tr: 1e-9, tf: 1e-9, pw: 1, per: 0 } }
  const tr = runTraces(load(step), [{ kind: 'v', net: 'o' }], { tstop: 1.5e-4, dtMax: 5e-8 }), got = tr.stats[0].peakHi / tr.stats[0].final - 1
  ok(tr.status === 0 && Math.abs(got - os) < 0.01, `Zeitverlauf dazu schwingt ${n(got * 100, 1)} % über (Formel zu dieser Reserve ${n(os * 100, 1)} %)`)
  // Zwei gleiche RC-Glieder im Rückweg: β = 1/(1 + 3jωRC − (ωRC)²); bei ω = 1/RC sind es −90° und 1/3. Mit A ≈ GBW/f (Phase −90° + 57,3°/(ωτ)) folgt die Amplitudenreserve 3·f0/GBW
  const ph = (f0: number) => { const r = 1e3, cc = 1 / (W * f0 * r); return amp(k => [V(k('e'), 0, 0, 'Quelle e'), OP('U1', k('o'), k('e'), k('m'), k('vp'), k('vn'), { sr: 1e9 }), R('R1', k('o'), k('y'), r), C('C1', k('y'), 0, cc), R('R2', k('y'), k('m'), r), C('C2', k('m'), 0, cc)], ['e', 'o', 'y', 'm']) }
  const good = loopGains(ph(1e6)).loops[0], bad = loopGains(ph(1e5)).loops[0], osc = runTraces({ nodes: ph(1e5).nodes, elems: ph(1e5).elems.map(e => e.ref === 'Quelle e' && e.t === 'V' ? { ...e, wave: { kind: 'pulse', v1: 0, v2: 0.01, td: 1e-6, tr: 1e-8, tf: 1e-8, pw: 1, per: 0 } } : e) }, [{ kind: 'v', net: 'o' }], { tstop: 2e-4, dtMax: 1e-7 }).stats[0]
  ok(Math.abs(good.gm! - 20 * Math.log10(3)) < 0.02 && good.state !== 'schwingt' && Math.abs(bad.gm! - 20 * Math.log10(0.3)) < 0.02 && bad.state === 'schwingt', `Amplitudenreserve ${n(good.gm!, 2)} dB (Formel ${n(20 * Math.log10(3), 2)}) und ${n(bad.gm!, 2)} dB (Formel ${n(20 * Math.log10(0.3), 2)}) → „${bad.state}“`)
  ok(osc.max - osc.min > 5, `der Zeitverlauf der instabilen Schaltung schwingt tatsächlich: ${n(osc.max - osc.min, 1)} V Spitze-Spitze aus 10 mV Anregung`)
  // vertauschte Eingänge: Mitkopplung; Ausgang am Anschlag: keine Reserve; offene Schleife
  const swap = loopGains(amp(k => [V(k('e'), 0, 0, 'Quelle e'), OP('U1', k('o'), k('p'), k('e'), k('vp'), k('vn')), R('R1', k('o'), k('p'), 1e4), R('R2', k('p'), 0, 1e4)], ['e', 'o', 'p'])).loops[0], sat = loopGains(amp(k => [V(k('e'), 2, 0, 'Quelle e'), OP('U1', k('o'), k('e'), k('m'), k('vp'), k('vn')), R('R1', k('o'), k('m'), 1e4), R('R2', k('m'), 0, 1e3)], ['e', 'o', 'm'])).loops[0], open = loopGains(amp(k => [V(k('e'), 5e-5, 0, 'Quelle e'), OP('U1', k('o'), k('e'), 0, k('vp'), k('vn')), R('R1', k('o'), 0, 1e4)], ['e', 'o'])).loops[0]
  ok((swap.state === 'kippt' || swap.state === 'übersteuert') && swap.pm === undefined && sat.state === 'übersteuert' && sat.pm === undefined && open.state === 'keine Schleife', `Mitkopplung → „${swap.state}“, Ausgang an der Grenze → „${sat.state}“, ohne Rückweg → „${open.state}“`)
}

console.log('=== Leistung je Bauteil')
{
  // 9 V über 1N4148 → 78xx-artiger Linearregler 5 V (5 mA Ruhestrom) → 50 Ω; dazu NPN-Schalter mit Last, LED-Strang
  const d1 = diodeModel('1N4148').el
  const nl = net(['in', 'a', 'o', 'c', 'b', 'l'], k => [V(k('in'), 9, 0.2), { t: 'D', ref: 'D1', a: k('in'), k: k('a'), ...d1, vt: VT_DEFAULT }, { t: 'REG', ref: 'U1', in: k('a'), out: k('o'), gnd: 0, vset: 5, dropout: 1, iq: 0.005, eff: 1, kind: 'ldo', rout: 0 }, R('R1', k('o'), 0, 50),
    R('R2', k('o'), k('b'), 1e3), { t: 'Q', ref: 'Q1', a: k('c'), b: 0, g: k('b'), is: 1e-14, bf: 200, br: 1, vaf: 75, ikf: 0.1, vt: VT_DEFAULT, pnp: false }, R('R3', k('o'), k('c'), 470), { t: 'G', ref: 'Last o', a: k('o'), b: 0, cp: k('o'), cn: 0, gm: 1, lim: 0.02 }, C('C1', k('o'), 0, 1e-5, 0.1)])
  const p = powerByPart(nl), w = (r: string) => p.parts.find(x => x.ref === r)!.watts, u = (s: string) => evaluate(nl, { probe: { kind: 'v', net: s }, metric: 'dc' }).value
  const iq1 = (5 - u('c')) / 470, ib = (5 - u('b')) / 1e3, io = 0.1 + iq1 + ib + 0.02
  ok(rel(w('R1'), 0.5) < 1e-6 && rel(w('U1'), (u('a') - 5) * io + u('a') * 0.005) < 1e-5 && rel(w('Q1'), u('c') * iq1 + u('b') * ib) < 1e-5 && rel(p.loads[0].watts, 0.1) < 1e-5 && Math.abs(p.residual) < 1e-6, `Linearregler ${n(w('U1') * 1000, 2)} mW = (Ue − Ua)·I + Ue·Iq, Transistor ${n(w('Q1') * 1000, 2)} mW, Last 100 mW; Bilanz geht auf ${ppm(Math.abs(p.residual))} auf`)
  // Schaltregler: Verlust = Pout·(1/η − 1) + Uein·Iq
  const b = powerByPart(net(['in', 'o'], k => [V(k('in'), 12), { t: 'REG', ref: 'U1', in: k('in'), out: k('o'), gnd: 0, vset: 5, dropout: 0.5, iq: 0.002, eff: 0.9, kind: 'buck', rout: 0 }, R('R1', k('o'), 0, 5)]))
  ok(rel(b.parts.find(x => x.ref === 'U1')!.watts, 5 * (1 / 0.9 - 1) + 0.024) < 1e-6 && b.notes.some(x => /Drossel/.test(x)), `Abwärtswandler 12 → 5 V, 5 W, η 90 %: ${n(b.parts.find(x => x.ref === 'U1')!.watts, 4)} W (Formel ${n(5 / 9 + 0.024, 4)} W), mit Hinweis zur Drossel`)
  // Wechselstrom: 10 V Scheitel, 50 Hz, R 100 Ω in Reihe mit C 33 µF und 2 Ω ESR: P = Î²/2·R
  const ac = powerByPart({ nodes: ['0', 'in', 'x'], elems: [{ t: 'V', ref: 'Quelle in', a: 1, b: 0, rs: 0, wave: { kind: 'sin', vo: 0, va: 10, f: 50, td: 0 } }, R('R1', 1, 2, 100), C('C1', 2, 0, 33e-6, 2)] }, { tstop: 0.2 }), ii = 100 / (102 ** 2 + (1 / (W * 50 * 33e-6)) ** 2) / 2
  ok(rel(ac.parts.find(x => x.ref === 'R1')!.watts, ii * 100) < 1e-3 && rel(ac.parts.find(x => x.ref === 'C1')!.watts, ii * 2) < 1e-3 && rel(ac.parts[0].peak!, ii * 200) < 2e-3 && Math.abs(ac.residual) < 1e-3, `RC an 50 Hz: R ${n(ac.parts[0].watts * 1000, 2)} mW, Serienwiderstand des Kondensators ${n(ac.parts[1].watts * 1000, 2)} mW (Formel ${n(ii * 1e5, 2)} / ${n(ii * 2000, 2)}), Abweichung ${ppm(rel(ac.parts[0].watts, ii * 100))}`)
  // getakteter Schalter: 12 V, 10 Ω, 25 % Tastgrad, 100 mΩ → P_Schalter = D·I²·Ron
  const sw = powerByPart({ nodes: ['0', 'in', 'x', 'g'], elems: [V(1, 12), R('R1', 1, 2, 10), { t: 'V', ref: 'Quelle g', a: 3, b: 0, rs: 0, wave: squareWave(0, 5, 1000, 0.25, 1e-7) }, { t: 'SW', ref: 'Q1', a: 2, b: 0, cp: 3, cn: 0, ron: 0.1, roff: 1e9, vth: 2.5, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos: false }] }, { tstop: 0.02 }), is = 12 / 10.1
  ok(rel(sw.parts.find(x => x.ref === 'Q1')!.watts, 0.25 * is * is * 0.1) < 3e-3, `Schalter mit 25 % Tastgrad: ${n(sw.parts.find(x => x.ref === 'Q1')!.watts * 1000, 2)} mW (Formel ${n(0.25 * is * is * 100, 2)} mW)`)
  ok(/Keine Einspeisung/.test(throws(() => powerByPart(net(['x'], k => [R('R1', k('x'), 0, 1)])))), 'ohne Einspeisung keine Leistungsangabe, sondern eine Meldung')
}

console.log('=== Kennlinie über einen Wert')
{
  const div = net(['in', 'o'], k => [V(k('in'), 5), R('R1', k('in'), k('o'), 1e4), R('R2', k('o'), 0, 1e4)]), spec = { probe: { kind: 'v' as const, net: 'o' }, metric: 'dc' as const }
  const s = sweep(div, spec, { ref: 'R2', from: 1e3, to: 1e5, steps: 21, log: true }), e = Math.max(...s.points.map(p => rel(p.value, 5 * p.x / (1e4 + p.x))))
  ok(s.points.length === 21 && e < 1e-6 && s.nominal.x === 1e4 && rel(s.nominal.value, 2.5) < 1e-6 && s.failed === 0, `Teiler über R2 von 1 bis 100 kΩ: auf ${ppm(e)} wie U·R2/(R1 + R2)`)
  // Linearregler über die Eingangsspannung: Ausgang = min(Uein − 1 V, 3,3 V)
  const reg = net(['in', 'o'], k => [V(k('in'), 5), { t: 'REG', ref: 'U1', in: k('in'), out: k('o'), gnd: 0, vset: 3.3, dropout: 1, iq: 0, eff: 1, kind: 'ldo', rout: 0 }, R('R1', k('o'), 0, 330)]), q = sweep(reg, spec, { ref: 'Quelle in', from: 2, to: 6, steps: 41 })
  ok(q.points.every(p => Math.abs(p.value - Math.min(p.x - 1, 3.3)) < 1e-5), 'Linearregler über die Eingangsspannung: folgt bis 4,3 V mit 1 V Abstand, danach 3,3 V')
  // Potentiometer: Gesamtwert ändern, Stellung behalten
  const pot = withValue(net(['a', 'w'], k => [V(k('a'), 1), R('RV1', k('a'), k('w'), 2500), R('RV1', k('w'), 0, 7500)]), 'RV1', 1e3)
  ok(pot.elems.filter(x => x.t === 'R').map(x => (x as { r: number }).r).join() === '250,750' && /keinen einstellbaren Wert/.test(throws(() => withValue(div, 'R9', 1))) && /nicht möglich/.test(throws(() => withValue(div, 'R1', -5))), 'Potentiometer behält seine Stellung; unbekanntes Bauteil und negativer Wert werden abgewiesen')
}

console.log('=== Anlauf')
{
  // Rampe 0 → 5 V in T = 2 ms auf RC mit τ = 1 ms: u(t) = (U/T)·(t − τ(1 − e^(−t/τ))) bis T, danach Abklingen auf U; Strom am größten bei T: C·(U/T)·(1 − e^(−T/τ))
  const T = 2e-3, tau = 1e-3, nl = net(['in', 'o'], k => [V(k('in'), 5), R('R1', k('in'), k('o'), 100), C('C1', k('o'), 0, 1e-5)]), s = startup(nl, { nets: ['o'], ramp: T })
  const uT = 5 / T * (T - tau * (1 - Math.exp(-T / tau))), t = (g: number) => T + tau * Math.log((5 - uT) / (5 - g)), o = s.rails[0]
  ok(s.status === 0 && rel(o.t90!, t(4.5)) < 2e-3 && rel(o.settled!, t(4.9)) < 2e-3 && o.overshoot === 0 && rel(o.final, 5) < 1e-3, `RC an einer 2-ms-Rampe: 90 % nach ${n(o.t90! * 1000)} ms (Formel ${n(t(4.5) * 1000)} ms), eingeschwungen nach ${n(o.settled! * 1000)} ms (Formel ${n(t(4.9) * 1000)} ms)`)
  const pk = 1e-5 * 5 / T * (1 - Math.exp(-T / tau)); ok(rel(s.inrush[0].peak, pk) < 2e-3 && rel(s.inrush[0].at, T) < 0.02 && Math.abs(s.inrush[0].steady) < 1e-9, `Einschaltstrom ${n(s.inrush[0].peak * 1000, 2)} mA bei ${n(s.inrush[0].at * 1000, 2)} ms (Formel ${n(pk * 1000, 2)} mA bei 2 ms)`)
  // schnelles Einschalten auf L 10 µH, R 1 Ω, C 10 µF: Überschwingen exp(−πζ/√(1−ζ²)), ζ = R/2·√(C/L) = 0,5
  const r = startup(net(['in', 'x', 'o'], k => [V(k('in'), 12), R('R1', k('in'), k('x'), 1), { t: 'L', ref: 'L1', a: k('x'), b: k('o'), l: 1e-5, rs: 0 }, C('C1', k('o'), 0, 1e-5)]), { nets: ['o'], ramp: 1e-8, tstop: 5e-4 }), os = Math.exp(-Math.PI * 0.5 / Math.sqrt(0.75)) * 100
  ok(Math.abs(r.rails[0].overshoot - os) < 0.1, `Einstecken unter Spannung an 10 µH/10 µF: ${n(r.rails[0].overshoot, 2)} % Überschwingen (Formel ${n(os, 2)} %)`)
  // zu kurzer Zeitbereich wird gemeldet, statt einen Endwert vorzutäuschen
  const k = startup(nl, { nets: ['o'], ramp: T, tstop: 2.2e-3 }); ok(k.rails[0].settled === undefined && k.notes.some(x => /länger rechnen/.test(x)), 'zu kurzer Zeitbereich: keine Einschwingzeit, dafür ein Hinweis')
}

console.log('=== Arbeitspunkttabelle: was festliegt und was nicht')
{
  const nl = net(['in', 'o', 'fern', 'ic'], k => [V(k('in'), 5, 0.05), R('R1', k('in'), k('o'), 1e4), R('R2', k('o'), 0, 3e4), C('C1', k('fern'), 0, 1e-7), R('R3', k('ic'), 0, 1e4)]), op = operatingPoint(nl, { ic: ['U9'], in: ['U9'] }), at = (s: string) => op.nets.find(x => x.net === s)!
  ok(rel(nodeResistance(linearAt(nl))[2], 7500.04) < 1e-4 && rel(at('o').volts, 3.75) < 1e-4 && at('o').state === 'bestimmt', `Teiler: Innenwiderstand ${n(at('o').ohms, 1)} Ω (R1 ∥ R2 = 7500 Ω)`)
  ok(at('fern').state === 'schwebend' && Number.isNaN(at('fern').volts) && at('ic').state === 'unsicher' && /U9/.test(at('ic').why!) && at('in').state === 'bestimmt' && op.notes.some(x => /2 von 4 Netzen/.test(x)), 'nur ein Kondensator am Netz → „schwebend“ ohne Zahl; Baustein ohne Modell am Netz → „unsicher“')
  const off = operatingPoint(net(['x'], k => [R('R1', k('x'), 0, 1)])); ok(off.nets[0].state === 'schwebend' && Number.isNaN(off.nets[0].volts) && /Keine Einspeisung/.test(off.notes[0]) && runTraces(net(['x'], k => [R('R1', k('x'), 0, 1)]), [{ kind: 'v', net: 'x' }], { tstop: 0 }).notes.some(x => /Keine Einspeisung/.test(x)), 'ohne Einspeisung: keine 0 V als Ergebnis, sondern der Hinweis')
}
console.log(failed ? `\n${failed} Fehler` : '\nalle bestanden')
process.exit(failed ? 1 : 0)
