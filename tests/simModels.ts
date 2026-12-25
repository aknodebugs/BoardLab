// Simulation: Übersetzung der Bauteile in Modelle, SPICE-Netzliste, Herkunft der Werte. Selbst gebaute Netze, keine fremden Daten.
//   npx tsx tests/simModels.ts
import { checkNetlist, dcWave, toSpice, type SimElem, type SimNetlist } from '../src/core/sim/netlist'
import { evaluate, faultAnalysis, monteCarlo, type Spec } from '../src/core/sim/analysis'
import { runTraces } from '../src/core/sim/service'
import { translate, type SimPart } from '../src/core/sim/translate'
import { findSeed } from '../src/core/parts/db'
import { questions } from '../src/core/calc/basis'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300)
const part = (ref: string, value: string, pads: string, o: Partial<SimPart> = {}): SimPart => {
  const list = pads.split(' ').map((x, i) => { const [role, net] = x.includes('=') ? x.split('=') : ['', x]; return { num: String(i + 1), role, net: net === '-' ? '' : net } })
  return { ref, value, pads: list.map(({ num, net }) => ({ num, net })), roles: Object.fromEntries(list.filter(x => x.role).map(x => [x.num, x.role])), seed: findSeed(value, '', ''), ...o }
}
const volt = (t: ReturnType<typeof translate>, net: string) => evaluate(t.netlist, { probe: { kind: 'v', net }, metric: 'dc' })
const amp = (t: ReturnType<typeof translate>, ref: string) => evaluate(t.netlist, { probe: { kind: 'i', ref }, metric: 'dc' })

console.log('=== MOSFET: Kanaltyp')
{
  // Low-Side-Schalter: Gate 5 V. N-Kanal leitet (Drain ≈ 0), P-Kanal würde sperren (Drain 5 V)
  const low = (value: string, seed = true) => translate([part('R1', '1k', '+5V D'), part('Q1', value, 'G=+5V S=GND D=D', seed ? {} : { seed: undefined })], { sources: [{ net: '+5V', v: 5 }] })
  for (const [v, seed] of [['SI2302', true], ['SI2302', false], ['AO3400', true], ['IRLML6344', false]] as const) { const e = volt(low(v, seed), 'D'); ok(e.ok && e.value < 0.01, `${v} (${seed ? 'Datenbank' : 'nur Typnummer'}) ist N-Kanal: Drain ${e.value.toFixed(4)} V bei Gate 5 V`) }
  // High-Side: Source an 5 V, Gate auf Masse → P-Kanal leitet
  for (const [v, seed] of [['SI2301', true], ['SI2305', false], ['AO3401', false], ['IRLML6402', false]] as const) {
    const t = translate([part('Q1', v, 'G=GND S=+5V D=OUT', seed ? {} : { seed: undefined }), part('R1', '1k', 'OUT GND')], { sources: [{ net: '+5V', v: 5 }] }), e = volt(t, 'OUT')
    ok(e.ok && e.value > 4.99, `${v} (${seed ? 'Datenbank' : 'nur Typnummer'}) ist P-Kanal: Ausgang ${e.value.toFixed(4)} V bei Gate 0 V`)
  }
  // Verpolschutz mit P-Kanal: Eingang am Drain, Gate auf Masse; verpolt fließt nichts
  const rev = (u: number) => amp(translate([part('Q1', 'AO3401', 'G=GND S=VS D=VIN'), part('R1', '10', 'VS GND')], { sources: [{ net: 'VIN', v: u }] }), 'R1').value
  ok(rel(rev(12), 12 / 10) < 0.03 && Math.abs(rev(-12)) < 1e-6, `Verpolschutz: ${rev(12).toFixed(3)} A richtig gepolt, ${(rev(-12) * 1e9).toFixed(1)} nA verpolt`)
}

console.log('=== Regler: Schaltknoten ist kein Ausgang')
{
  // Aufwärtswandler ohne eigenen Ausgangspin: Spule Eingang → SW, Diode SW → Ausgang
  const boost = [part('U1', 'MT3608', 'SW=LX GND=GND FB=FB EN=VBAT IN=VBAT -'), part('L1', '22uH', 'VBAT LX'), part('D1', 'SS34', 'K=+5V A=LX'), part('R1', '10', '+5V GND')]
  const t = translate(boost, { sources: [{ net: 'VBAT', v: 3.7 }] }), u = volt(t, '+5V'), i = amp(t, 'Quelle VBAT')
  // Leistungsbilanz: Iein = 5·Iaus/(η·Uein) + 1,6 mA mit η = 0,9 aus der Datenbank, Uein = 3,7 V − 50 mΩ·Iein, Ausgangswiderstand 10 mΩ
  const io = 5 / 10.01; let ii = 0; for (let k = 0; k < 50; k++) ii = 5 * io / (0.9 * (3.7 - 0.05 * ii)) + 0.0016
  ok(u.ok && rel(u.value, 50 / 10.01) < 1e-6 && rel(i.value, ii) < 1e-4, `MT3608 3,7 → 5 V an 10 Ω: ${u.value.toFixed(4)} V, Eingang ${(i.value * 1000).toFixed(1)} mA (soll ${(ii * 1000).toFixed(1)}; früher speiste der Regler den Schaltknoten und schloss sich über die Spule kurz)`)
  const no = translate(boost.filter(p => p.ref !== 'D1'), { sources: [{ net: 'VBAT', v: 3.7 }] })
  ok(no.parts.find(p => p.ref === 'U1')!.status === 'nicht simuliert' && /Ausgang nicht erkennbar/.test(no.parts.find(p => p.ref === 'U1')!.model), 'ohne Diode am Schaltknoten: nicht simuliert, mit Grund')
  // Abwärtswandler: Spannung aus dem Netz hinter der Spule
  const buck = translate([part('U2', 'MP1584', 'SW=SW1 IN=+12V GND=GND FB=FB'), part('L2', '10uH', 'SW1 +5V'), part('R2', '5', '+5V GND')], { sources: [{ net: '+12V', v: 12 }] })
  const ub = volt(buck, '+5V')
  ok(ub.ok && rel(ub.value, 5 * 5 / 5.01) < 1e-6 && /Mittelwertmodell von U2/.test(buck.parts.find(p => p.ref === 'L2')!.model), `MP1584 mit Schaltknoten „SW1“: ${ub.value.toFixed(4)} V hinter der Spule (Sollwert aus +5V)`)
  // Regler ohne Eingang an fremd gespeister Schiene
  const usb = translate([part('U3', 'AMS1117-3.3', 'GND=GND VOUT=+3V3 VIN=+5V'), part('R3', '33', '+3V3 GND'), part('R4', '1k', '+5V GND')], { sources: [{ net: '+3V3', v: 3.3 }] })
  ok(usb.warnings.some(w => /schon von U3 gespeist/.test(w)) || rel(volt(usb, '+3V3').value, 3.3 * 33 / 33.05) < 1e-6, 'zweite Einspeisung hinter dem Regler: gemeldet oder richtig gerechnet')
}

console.log('=== Diodenpolung ohne Pinnamen')
{
  // Freilaufdiode mit Pad 1 = Anode (ältere Bibliothek): als „Pad 1 = Kathode“ gelesen schlösse sie die Schiene über die Spule kurz
  const t = translate([part('L1', '22u', 'SWN +5V'), part('D4', 'DIODESCH', 'GND SWN'), part('R1', '10', '+5V GND')], { sources: [{ net: '+5V', v: 5 }] })
  const i = amp(t, 'Quelle +5V').value, d = t.parts.find(p => p.ref === 'D4')!
  ok(rel(i, 5 / 10.05) < 1e-3 && /Kathode an SWN/.test(d.est!.Polung), `Freilaufdiode sperrt: Einspeisung ${i.toFixed(4)} A (vorher 65 A); ${d.est!.Polung}`)
  const z = translate([part('D25', '5V', 'GND +5V'), part('R1', '10', '+5V GND')], { sources: [{ net: '+5V', v: 5 }] })
  // als Z-Diode 5 V an einer 5-V-Schiene mit 10 Ω Last: Kennlinie I = 5 mA·e^{(U−5)/0,3} sperrseitig, U folgt aus der Knotengleichung
  let lo = 4, hi = 5; for (let k = 0; k < 60; k++) { const u = (lo + hi) / 2, f = (5 - u) / 0.05 - u / 10 - 0.005 * Math.exp((u - 5) / 0.3); if (f > 0) lo = u; else hi = u }
  ok(/Z-Diode 5 V/.test(z.parts.find(p => p.ref === 'D25')!.model) && rel(volt(z, '+5V').value, lo) < 1e-5, `Diode mit Wert „5V“ ist eine Z-Diode mit Durchbruch: ${volt(z, '+5V').value.toFixed(5)} V (soll ${lo.toFixed(5)} V)`)
  const s = runTraces(translate([part('R1', '10m', '+5V GND')], { sources: [{ net: '+5V', v: 5 }] }).netlist, [{ kind: 'v', net: '+5V' }], { tstop: 0 })
  ok(s.notes.some(n => /bricht am Ende um mehr als 10 % ein \(83,3 A, der größte Teil fließt über R1\)/.test(n)), `Einbruch der Einspeisung wird genannt: ${s.notes[0]}`)
}

console.log('=== Schwebende Teilnetze')
{
  // Pins eines nicht simulierten Bausteins, nur über Kondensatoren verbunden: ohne Bezug zu Masse war die Matrix singulär
  const t = translate([part('C1', '10u', 'A B'), part('C2', '10u', 'B C'), part('L1', '10u', 'C D'), part('C3', '100n', '+5V GND'), part('R1', '1k', '+5V GND')], { sources: [{ net: '+5V', v: 5 }] })
  for (const zero of [true, false]) { const r = runTraces(t.netlist, [{ kind: 'v', net: '+5V' }, { kind: 'v', net: 'A' }], { tstop: 5e-3, zero }); ok(r.status === 0 && rel(r.stats[0].final, 5 * 1000 / 1000.05) < 1e-6 && Math.abs(r.stats[1].final) < 1e-6, `Start ${zero ? 'ab 0' : 'aus dem Arbeitspunkt'}: Status ${r.status}, +5V ${r.stats[0].final.toFixed(5)} V, schwebender Knoten ${r.stats[1].final.toFixed(6)} V`) }
}

console.log('=== Netzverbinder, Masse, negative Schienen')
{
  const nt = translate([part('NT1', 'NetTie', 'A B', { lib: 'NetTie:NetTie-2_SMD' }), part('R1', '100', 'B GND'), part('R2', '1M', 'A GND')], { sources: [{ net: 'A', v: 5, rs: 0 }] })
  ok(rel(amp(nt, 'R1').value, 5 / 100.001) < 1e-6 && nt.parts.find(p => p.ref === 'NT1')!.status === 'angenommen', `Netzverbinder leitet: ${(amp(nt, 'R1').value * 1000).toFixed(3)} mA (vorher „ohne Wirkung“, 0 mA)`)
  const g = translate([part('R1', '100', '+5V GND')], { sources: [{ net: 'GND', v: 5 }, { net: '+5V', v: 5 }] })
  ok(g.warnings.some(w => /Das ist Masse/.test(w)) && g.sources.length === 1, 'Einspeisung an Masse wird abgelehnt')
  const neg = translate([part('J1', 'Netzteil', '+12V GND -12V'), part('R1', '1k', '+12V GND'), part('R2', '1k', '-12V GND')])
  ok(rel(volt(neg, '-12V').value, -12 * 1000 / 1000.05) < 1e-6 && neg.sources.every(s => s.assumed), `negative Schiene am Stecker: ${volt(neg, '-12V').value.toFixed(3)} V, als angenommen gekennzeichnet`)
}

console.log('=== SPICE-Netzliste')
{
  const nl: SimNetlist = { nodes: ['0', '+5V', '-5V', 'm', 'aus'], elems: [
    { t: 'V', ref: 'V1', a: 1, b: 0, wave: dcWave(5), rs: 0 }, { t: 'V', ref: 'V2', a: 2, b: 0, wave: dcWave(-5), rs: 0 }, { t: 'R', ref: 'R1', a: 1, b: 3, r: 1000 }, { t: 'R', ref: 'R2', a: 3, b: 2, r: 3000 },
    { t: 'REG', ref: 'U1', in: 1, out: 4, gnd: 0, vset: 3.3, dropout: 1, iq: 0.005, eff: 0.9, kind: 'buck', rout: 0.05 }] }
  const s = toSpice(nl, { tstop: 1e-3, probes: ['-5V', 'm'] })
  // „+5V“ und „−5V“ wurden beide zu n__5V: ein Kurzschluss zwischen den Schienen in der ausgegebenen Datei
  const n1 = /^V1 (\S+) 0/m.exec(s)![1], n2 = /^V2 (\S+) 0/m.exec(s)![1]
  ok(n1 !== n2 && new RegExp(`^R1 ${n1} n_m`, 'm').test(s) && new RegExp(`^R2 n_m ${n2} `, 'm').test(s) && s.includes(`.print tran V(${n2}) V(n_m)`), `Knotennamen bleiben verschieden: ${n1}, ${n2}`)
  // Regler: gegen ein SPICE-Programm gerechnet (9 V über 0,5 Ω → Abwärtswandler 5 V → Linearregler 3,3 V und Aufwärtswandler 12 V):
  // 8,744424 / 4,962156 / 3,283582 / 11,994003 V in beiden Programmen gleich auf 7 Stellen
  ok(!/[{}]/.test(s) && /^B_U1 B_U1_x 0 V=/m.test(s) && /^V_B_U1_m /m.test(s) && /^B_U1_in \S+ 0 I=.*I\(V_B_U1_m\)/m.test(s), 'Regler ohne geschweifte Klammern (darin rechnet SPICE nur mit Konstanten), Eingangsstrom aus der Messquelle')
  const chain: SimNetlist = { nodes: ['0', 'vin', 'a', 'b', 'c'], elems: [{ t: 'V', ref: 'V1', a: 1, b: 0, wave: dcWave(9), rs: 0.5 }, { t: 'REG', ref: 'U1', in: 1, out: 2, gnd: 0, vset: 5, dropout: 0.5, iq: 0.002, eff: 0.85, kind: 'buck', rout: 0.05 }, { t: 'REG', ref: 'U2', in: 2, out: 3, gnd: 0, vset: 3.3, dropout: 1, iq: 0.005, eff: 1, kind: 'ldo', rout: 0.05 },
    { t: 'REG', ref: 'U3', in: 2, out: 4, gnd: 0, vset: 12, dropout: 0, iq: 0.002, eff: 0.9, kind: 'boost', rout: 0.05 }, { t: 'R', ref: 'RA', a: 2, b: 0, r: 50 }, { t: 'R', ref: 'RB', a: 3, b: 0, r: 10 }, { t: 'R', ref: 'RC', a: 4, b: 0, r: 100 }] }
  const want = { vin: 8.744424, a: 4.962156, b: 3.283582, c: 11.994003 }
  const got = Object.keys(want).map(net => evaluate(chain, { probe: { kind: 'v', net }, metric: 'dc' }).value)
  ok(Object.values(want).every((w, i) => rel(got[i], w) < 2e-7), `Reglerkette wie im SPICE-Programm: ${got.map(v => v.toFixed(6)).join(' / ')} V`)
}

{
  // Schreibweise, die ngspice und LTspice annehmen: Titelzeile ohne Umbruch, Temperatur wie im Modell (300 K), keine 0-Ω-Teile, .print nur mit
  // TRAN, Taktflanken kürzer als der Takt; der Regler lässt keinen Strom zurück (Diode). Einmalig gegen LTspice gerechnet (Regler 3,3 V, von außen über
  // 100 Ω aus 9 V gespeist: 9 · 330/430 = 6,9070 V; LTspice 6,90697 V) sowie die Netze sechs echter Platinen (höchstens 3,3 mV Unterschied)
  const nl: SimNetlist = { nodes: ['0', 'in', 'o', 'x', 'y'], elems: [{ t: 'V', ref: 'V1', a: 1, b: 0, wave: dcWave(5), rs: 0 }, { t: 'V', ref: 'V2', a: 3, b: 0, wave: dcWave(9), rs: 0 }, { t: 'R', ref: 'R1', a: 3, b: 2, r: 100 }, { t: 'R', ref: 'R2', a: 2, b: 0, r: 330 }, { t: 'R', ref: 'R3', a: 1, b: 4, r: 0 },
    { t: 'SW', ref: 'S1', a: 4, b: 0, cp: 0, cn: 0, ron: 0, roff: 1e6, vth: 0, mode: 'pwm', f: 1e9, duty: 0.4, delay: 0, pmos: false }, { t: 'REG', ref: 'U1', in: 1, out: 2, gnd: 0, vset: 3.3, dropout: 1, iq: 0.005, eff: 1, kind: 'ldo', rout: 0.05 }] }
  const s = toSpice(nl, { title: 'Zeile 1\nR9 0 0 1', probes: ['o'] }), u = evaluate({ ...nl, elems: nl.elems.filter(e => e.t !== 'SW') }, { probe: { kind: 'v', net: 'o' }, metric: 'dc' }).value, edge = /PULSE\(0 1 0 (\S+) (\S+) (\S+) (\S+)\)/.exec(s)!.slice(1).map(Number)
  ok(/^\* Zeile 1 R9 0 0 1$/m.test(s) && /^\.temp 26\.85$/m.test(s) && !/^\.print/m.test(s) && /^R3 \S+ \S+ 0\.000001$/m.test(s) && /Ron=0\.000001/.test(s) && edge[0] <= 1e-11 && rel(edge[0] + edge[2], 0.4e-9) < 1e-6 && /^D_B_U1_r /m.test(s) && s.trimEnd().endsWith('.end'), 'SPICE-Datei: Titel in einer Zeile, Temperatur, keine 0 Ω, Flanken kürzer als der Takt, Regler mit Rückstromsperre')
  ok(rel(u, 9 * 330 / 430) < 1e-6, `fremdgespeister Reglerausgang: ${u.toFixed(4)} V (Teiler 6,9070 V), der Regler nimmt keinen Strom auf`)
}

console.log('=== Herkunft der Werte, Monte-Carlo, Fehlerliste')
{
  const parts = [part('R1', '330', '+5V N1'), part('D1', 'LED red', 'K=GND A=N1', { lib: 'LED_SMD:LED_0603' })]
  const t = translate(parts, { sources: [{ net: '+5V', v: 5 }] })
  const r = runTraces(t.netlist, [{ kind: 'i', ref: 'D1' }], { tstop: 0 })
  const q = questions([r.basis])
  ok(r.status === 0 && !!r.basis!.method && r.basis!.limits!.length >= 3 && r.basis!.inputs!.some(i => i.ref === 'D1' && i.trust === 'richtwert' && /Würth/.test(i.source!) && /^1,91 V/.test(i.value)) && q.some(i => i.net === '+5V'), `Ergebnis nennt Verfahren, Grenzen und ${q.length} Rückfragen (${q.map(i => i.name).join(', ')})`)
  const spec: Spec = { probe: { kind: 'i', ref: 'D1' }, metric: 'dc' }
  const mc = monteCarlo(t.netlist, spec, { runs: 400, seed: 3 })
  ok(mc.failed === 0 && mc.basis!.lo! < mc.nominal && mc.basis!.hi! > mc.nominal && mc.basis!.lo === mc.stats.p.p1, `Monte-Carlo gibt den Bereich mit: ${(mc.basis!.lo! * 1000).toFixed(2)} … ${(mc.basis!.hi! * 1000).toFixed(2)} mA`)
  // Toleranz so groß, dass Widerstände negativ werden: diese Läufe sind ungültig und werden genannt, nicht mitgezählt
  const wild = monteCarlo(t.netlist, spec, { runs: 400, seed: 3, tol: { R1: 1.5, 'Quelle +5V': 0 }, dist: 'uniform' })
  ok(wild.failed > 40 && wild.failed < 95 && wild.stats.n === 400 - wild.failed && /ohne Lösung/.test(wild.assumptions[0]) && Number.isFinite(wild.stats.mean), `Läufe mit unmöglichen Werten: ${wild.failed} von 400 ausgelassen und genannt`)
  const fa = faultAnalysis(t.netlist, spec)
  ok(fa.unknown === 0 && fa.rows.find(x => x.ref === 'R1' && x.fault === 'open')!.value < 1e-7 && fa.rows.find(x => x.ref === 'D1' && x.fault === 'open') !== undefined && !!fa.basis, `Fehlerliste: ${fa.checked} Fälle, alle berechenbar`)
  // Sollwert 0 (Strom durch eine gesperrte Diode): Rundungsrauschen gilt nicht als Abweichung
  const z0 = faultAnalysis(translate([part('R1', '1k', '+5V GND'), part('R2', '1k', 'X GND'), part('R3', '10M', 'X GND')], { sources: [{ net: '+5V', v: 5 }] }).netlist, { probe: { kind: 'v', net: 'X' }, metric: 'dc' })
  ok(Math.abs(z0.nominal) < 1e-9 && z0.hi >= 1e-3 && z0.rows.every(x => !x.outside), `Sollwert 0 V: Band ±${(z0.hi * 1000).toFixed(0)} mV, keine Scheinfehler`)
  const bad: SimElem = { t: 'L', ref: 'L7', a: 0, b: 9, l: -1, rs: NaN }
  ok(checkNetlist({ nodes: ['0', 'x'], elems: [bad] }).length === 3 && checkNetlist(t.netlist).length === 0, `Eingabeprüfung: ${checkNetlist({ nodes: ['0', 'x'], elems: [bad] }).join('; ')}`)
}

console.log(failed ? `\n${failed} Fehler` : '\nalle bestanden')
process.exit(failed ? 1 : 0)
