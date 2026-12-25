// Simulation ganzer Schaltungen aus Bauteilen mit Pinnamen: Übersetzer und Modelle zusammen, Sollwerte aus Handrechnung. Selbst gebaute Schaltungen.
//   npx tsx tests/simBoards.ts
import { evaluate, faultAnalysis, monteCarlo } from '../src/core/sim/analysis'
import { operatingPoint, powerByPart, prepare, runTraces, startup } from '../src/core/sim/service'
import { originOf } from '../src/core/sim/origin'
import { partsFromBoard, translate, type SimPart, type TranslateOptions } from '../src/core/sim/translate'
import { findSeed } from '../src/core/parts/db'
import { importKicadPcb } from '../src/core/kicad/importPcb'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300), n = (v: number, d = 3) => v.toFixed(d).replace('.', ',')
/** Pins als „NAME=Netz“ oder „Netz“, durch Leerzeichen getrennt, Nummern der Reihe nach („–“ = offen) */
const part = (ref: string, value: string, pads: string, o: Partial<SimPart> = {}): SimPart => {
  const list = pads.split(' ').map((x, i) => { const k = x.indexOf('='), role = k > 0 ? x.slice(0, k) : '', net = k > 0 ? x.slice(k + 1) : x; return { num: String(i + 1), role, net: net === '-' ? '' : net } })
  return { ref, value, pads: list.map(({ num, net }) => ({ num, net })), roles: Object.fromEntries(list.filter(x => x.role).map(x => [x.num, x.role])), seed: findSeed(value, '', ''), ...o }
}
type T = ReturnType<typeof translate>
const volt = (t: T, net: string) => evaluate(t.netlist, { probe: { kind: 'v', net }, metric: 'dc' }).value, amp = (t: T, ref: string) => evaluate(t.netlist, { probe: { kind: 'i', ref }, metric: 'dc' }).value
const rep = (t: T, ref: string) => t.parts.find(p => p.ref === ref)!
const src = (net: string, v: number): TranslateOptions => ({ sources: [{ net, v, rs: 0 }] })

console.log('=== Schaltregler mit vielen Pins (Belegungen aus den Datenblättern der Hersteller)')
{
  // TLV62568DBV: 1 EN, 2 GND, 3 SW, 4 VIN, 5 FB. Teiler 450k/100k mit 0,6 V: 3,3 V. Der Schaltknoten ist nicht der Ausgang.
  const t = translate([part('U1', 'TLV62568DBVR', 'EN=+5V GND=GND SW=SWN VIN=+5V FB=FB'), part('L1', '2.2uH', 'SWN +3V3'), part('R1', '450k', '+3V3 FB'), part('R2', '100k', 'FB GND'), part('C1', '22u', '+3V3 GND'), part('R3', '33', '+3V3 GND')], src('+5V', 5))
  const reg = t.netlist.elems.find(e => e.t === 'REG')!, i = (3.3 / 33 + 0.6 / 1e5), u = volt(t, '+3V3')
  ok(reg.t === 'REG' && t.netlist.nodes[reg.out] === '+3V3' && rel(u, 3.3) < 2e-3 && rel(amp(t, 'U1'), i) < 2e-3 && /echtem Rückführteiler/.test(rep(t, 'U1').model) && /Mittelwertmodell von U1/.test(rep(t, 'L1').model), `TLV62568: ${n(u, 4)} V hinter der Spule aus dem Teiler 450k/100k (früher am Schaltknoten)`)
  // Eingangsstrom aus der Leistungsbilanz mit 85 % und 35 µA Ruhestrom
  ok(rel(amp(t, 'Quelle +5V'), u * i / (0.85 * 5) + 35e-6) < 5e-3, `Eingangsstrom ${n(amp(t, 'Quelle +5V') * 1000, 2)} mA (Leistungsbilanz ${n((u * i / (0.85 * 5) + 35e-6) * 1000, 2)} mA)`)
  // Teiler falsch bestückt: 560k statt 450k → 3,96 V, Netz heißt +3V3
  const w = translate([part('U1', 'TLV62568DBVR', 'EN=+5V GND=GND SW=SWN VIN=+5V FB=FB'), part('L1', '2.2uH', 'SWN +3V3'), part('R1', '560k', '+3V3 FB'), part('R2', '100k', 'FB GND')], src('+5V', 5))
  ok(rel(volt(w, '+3V3'), 0.6 * 6.6) < 2e-3 && w.warnings.some(x => /U1 stellt nach dem Rückführteiler 3,96 V ein, das Netz heißt aber \+3V3/.test(x)), `falscher Teiler wird gerechnet und gemeldet: ${n(volt(w, '+3V3'), 3)} V`)
  // Fehlerliste: Unterbrechung im Teiler treibt den Ausgang hoch
  const fa = faultAnalysis(t.netlist, { probe: { kind: 'v', net: '+3V3' }, metric: 'dc' }, { only: ['R1', 'R2'] }), r1 = fa.rows.find(r => r.ref === 'R1' && r.fault === 'open')!, r2 = fa.rows.find(r => r.ref === 'R2' && r.fault === 'open')!
  ok(r1.value > 4.3 && rel(r2.value, 0.6) < 0.01, `Teiler unterbrochen: R1 offen → ${n(r1.value, 2)} V am 3,3-V-Netz, R2 offen → ${n(r2.value, 2)} V`)
  // Monte-Carlo: Streuung der Widerstände wirkt über den Teiler (σ_R = 1 %/3, σ_ref = 2 %/3): σ/U = √((2·(0,818·0,333 %)²) + 0,667 %²)
  const mc = monteCarlo(t.netlist, { probe: { kind: 'v', net: '+3V3' }, metric: 'dc' }, { runs: 1500, seed: 5, tol: { 'Quelle +5V': 0 }, only: ['U1', 'R1', 'R2'] }), sg = Math.sqrt(2 * (450 / 550 / 300) ** 2 + (1 / 150) ** 2)
  ok(mc.failed === 0 && rel(mc.stats.std / 3.3, sg) < 0.08, `Monte-Carlo über Referenz und Teiler: σ ${n(mc.stats.std / 3.3 * 100, 3)} % (Fortpflanzung ${n(sg * 100, 3)} %)`)
  // TPS61088RHL: 1 VCC (interne Hilfsspannung), 4–7 SW, 9 VIN, 14–16 VOUT, 17 FB: 1,204·(1 + 560/75) = 10,194 V
  const b = translate([part('U2', 'TPS61088RHLR', 'VCC=VCCI EN=VBAT FSW=FSW SW=SW SW=SW SW=SW SW=SW BOOT=BST VIN=VBAT SS=SS NC=- NC=- MODE=- VOUT=VOUT VOUT=VOUT VOUT=VOUT FB=FB2 COMP=CMP ILIM=IL AGND=GND PGND=GND'), part('L2', '1.2uH', 'VBAT SW'), part('R4', '560k', 'VOUT FB2'), part('R5', '75k', 'FB2 GND'), part('R6', '100', 'VOUT GND'), part('C2', '100n', 'VCCI GND')], src('VBAT', 3.7))
  ok(rep(b, 'U2').status !== 'nicht simuliert' && rel(volt(b, 'VOUT'), 1.204 * (1 + 560 / 75)) < 3e-3, `TPS61088 mit VCC und VIN: ${n(volt(b, 'VOUT'), 3)} V (früher abgelehnt)`)
  // Eingang aus: über Spule und Synchrondiode bleibt der Ausgang mit dem Eingang verbunden
  const off = translate([part('U2', 'MT3608', 'SW=LX GND=GND FB=FB EN=ENX IN=VBAT -'), part('L1', '22uH', 'VBAT LX'), part('D1', 'SS34', 'K=VO A=LX'), part('R1', '30k', 'VO FB'), part('R2', '10k', 'FB GND'), part('R3', '1k', 'VO GND'), part('R9', '10k', 'ENX GND')], src('VBAT', 3.7))
  ok(volt(off, 'VO') > 3.3 && volt(off, 'VO') < 3.7, `Aufwärtswandler gesperrt (EN auf Masse): am Ausgang bleiben ${n(volt(off, 'VO'), 2)} V über Spule und Diode`)
  // Anschluss „G“ (Gate) vor dem Masseanschluss: Bezug ist trotzdem GND
  const g = translate([part('U3', 'MP1584', 'G=GATE IN=+12V SW=SW3 GND=GND FB=F3'), part('L3', '10uH', 'SW3 +5V'), part('R7', '52.5k', '+5V F3'), part('R8', '10k', 'F3 GND'), part('Q1', 'AO3400', 'G=GATE S=GND D=X')], src('+12V', 12)), ge = g.netlist.elems.find(e => e.t === 'REG')!
  ok(ge.t === 'REG' && ge.gnd === 0 && rel(volt(g, '+5V'), 5) < 3e-3, 'Pin „G“ (Gate) gilt nicht als Masse')
  const two = translate([part('U4', 'TPS5430', 'VIN=+12V GND=GND PH=PH1 PH=PH2 VSENSE=F'), part('L4', '15u', 'PH1 +5V')], src('+12V', 12))
  ok(rep(two, 'U4').status === 'nicht simuliert' && /mehrere Schaltknoten/.test(rep(two, 'U4').model) && /liegt auf 0 V/.test(rep(two, 'U4').model), 'zwei Schaltknoten: nicht simuliert, mit Folge für die Rechnung')
}

console.log('=== Linearregler, Freigabe, Kette 24 V → 5 V → 3,3 V')
{
  // LM317: Uaus = 1,25·(1 + R2/R1) + 50 µA·R2
  const t = translate([part('U1', 'LM317', 'ADJ=ADJ OUT=VOUT IN=+12V'), part('R1', '240', 'VOUT ADJ'), part('R2', '720', 'ADJ GND'), part('R3', '100', 'VOUT GND')], src('+12V', 12))
  ok(rel(volt(t, 'VOUT'), 5.036) < 1e-3, `LM317 mit 240/720 Ω: ${n(volt(t, 'VOUT'), 4)} V (Formel 5,0360 V)`)
  // EN am Spannungsteiler: AP2112 braucht 1 V; 5 V · 10/(10+100) = 0,45 V sperrt, an VIN frei, an einem Mikrocontroller „eingeschaltet angenommen“
  const en = (o: SimPart[], net: string) => translate([part('U2', 'AP2112K-3.3', `VIN=+5V GND=GND EN=${net} NC=- VOUT=+3V3`), part('R3', '33', '+3V3 GND'), ...o], src('+5V', 5))
  const a = en([part('R1', '100k', '+5V E'), part('R2', '10k', 'E GND')], 'E'), b = en([], '+5V'), c = en([part('U9', 'XYZ123', 'IO1=E GND=GND VX=+5V')], 'E')
  ok(volt(a, '+3V3') < 1e-6 && rel(volt(b, '+3V3'), 3.3) < 1e-3 && rel(volt(c, '+3V3'), 3.3) < 1e-3 && /als eingeschaltet gerechnet/.test(rep(c, 'U2').est!.ven), 'Freigabepin: Teiler sperrt, VIN gibt frei, an einem Baustein ohne Modell gilt „eingeschaltet“ und wird genannt')
  // 24 V über LM2596-5.0 (η 0,8) auf 5 V, 1117-3.3, ESP32 als Verbraucher mit 100 mA; Handrechnung der Ströme
  const parts = [part('J1', 'Klemme', '+24V GND'), part('U3', 'LM2596S-5.0', 'VIN=+24V OUT=SW1 GND=GND FB=+5V ON/OFF=GND'), part('L1', '33uH 5A', 'SW1 +5V'), part('D1', 'SS34', 'K=SW1 A=GND'), part('U4', 'AMS1117-3.3', 'GND=GND VOUT=+3V3 VIN=+5V'), part('U5', 'ESP32-WROOM-32', 'GND=GND 3V3=+3V3 EN=ENE IO0=IO0'), part('C1', '22u', '+3V3 GND', { lib: 'Capacitor_SMD:C_0805_2012Metric' })]
  const k = translate(parts), i33 = 0.1, i5 = i33 + 5e-3, i24 = (5 * i5) / (0.8 * 24) + 5e-3
  ok(rel(amp(k, 'U4'), i33) < 2e-3 && rel(amp(k, 'Quelle +24V'), i24) < 5e-3 && k.sources[0].assumed, `Kette mit ESP32 als Verbraucher: 24-V-Seite ${n(amp(k, 'Quelle +24V') * 1000, 2)} mA (Handrechnung ${n(i24 * 1000, 2)} mA)`)
  ok(rep(k, 'U5').status === 'angenommen' && /nur als Stromverbraucher gerechnet: 100 mA an \+3V3/.test(rep(k, 'U5').model) && k.warnings.some(w => /U5: nur als Stromverbraucher/.test(w)) && /halbe Kapazität/.test(rep(k, 'C1').est!.Uhalb), 'Baustein ohne Modell steht als Stromverbraucher mit Herkunft, der 22-µF-Kondensator mit Kapazitätsverlust')
  const l = translate(parts, { loads: [{ net: '+3V3', i: 0.35 }] }), none = translate(parts, { icLoads: false })
  ok(rel(amp(l, 'U4'), 0.35) < 2e-3 && /durch die vorgegebene Last/.test(rep(l, 'U5').model) && rep(none, 'U5').status === 'nicht simuliert' && Math.abs(amp(none, 'U4')) < 1e-6, 'eine vorgegebene Last ersetzt den Verbraucher (kein doppelter Strom); abschaltbar')
  // Überlast: 1117 begrenzt bei 1,2 A, danach bricht die Spannung ein statt dass 3 A fließen
  const o = translate([part('U4', 'AMS1117-3.3', 'GND=GND VOUT=+3V3 VIN=+5V'), part('R1', '1', '+3V3 GND')], src('+5V', 5)); ok(rel(volt(o, '+3V3'), 1.2) < 1e-3, `1117 an 1 Ω: Strombegrenzung 1,2 A, ${n(volt(o, '+3V3'), 2)} V (ohne Begrenzung 3,3 V bei 3,3 A)`)
}

console.log('=== Netzgleichrichter, Schutz- und Z-Diode')
{
  // 230 V, Brücke, 100 µF, 1 kΩ: unabhängig mit festem Schritt 2 µs und zwei Diodenspannungen aus der Kennlinie nachgerechnet
  const t = translate([part('J1', 'Klemme', 'L N'), part('BR1', 'DB107S', '~=L ~=N +=+HV -=GND'), part('C1', '100u 400V', '+HV GND', { lib: 'Capacitor_THT:CP_Radial_D18' }), part('R1', '1k', '+HV GND')])
  const r = runTraces(t.netlist, [{ kind: 'v', net: '+HV' }], { tstop: 0.2, zero: true }), s = r.stats[0]
  let v = 0, lo = 1e9, hi = 0; const esr = 0.35; for (let k = 0; k < 100000; k++) { const u = Math.abs(325.27 * Math.sin(2 * Math.PI * 50 * k * 2e-6)) - 1.75; if (u > v) v += (u - v) * 2e-6 / (100e-6 * (0.5 + esr + 0.066)); v -= v / 1000 * 2e-6 / 100e-6; if (k > 60000) { lo = Math.min(lo, v); hi = Math.max(hi, v) } }
  ok(r.status === 0 && t.sources.some(x => /230 V, 50 Hz/.test(x.how)) && rel(s.max, hi) < 0.01 && rel(s.min, lo) < 0.01, `Netzspannung am Stecker erkannt: ${n(s.min, 0)}…${n(s.max, 0)} V an 100 µF (Nachrechnung ${n(lo, 0)}…${n(hi, 0)} V)`)
  // Schutzdiode an 24 V stört im Betrieb nicht und begrenzt eine 60-V-Überspannung hinter 2 Ω
  const tvs = (u: number) => translate([part('D1', 'SMBJ24A', 'K=+24V A=GND'), part('R1', '1k', '+24V GND'), part('R2', '2', 'IN +24V')], src('IN', u))
  ok(amp(tvs(24), 'R2') < 0.0245 && volt(tvs(60), '+24V') < 38.9 && volt(tvs(60), '+24V') > 28, `SMBJ24A: bei 24 V kein Strom, bei 60 V hinter 2 Ω geklemmt auf ${n(volt(tvs(60), '+24V'), 1)} V`)
  const cr = translate([part('BT1', 'CR2032', '+=VB -=GND'), part('R1', '285R', 'VB GND')]); ok(rel(volt(cr, 'VB'), 3 * 285 / 300) < 1e-6, `Knopfzelle mit 15 Ω Innenwiderstand: ${n(volt(cr, 'VB'), 3)} V bei 10 mA`)
}

console.log('=== Transistor, Relais, Optokoppler, getrennte Massen')
{
  // 3,3-V-Signal → 1 kΩ → BC817-25 → Relais 5 V/70 Ω mit Freilaufdiode. Spulenstrom (5 − UceSat)/70, Kontakt schaltet 24 V auf 1 kΩ
  const rel5 = (u: number) => translate([part('R1', '1k', 'SIG B'), part('Q1', 'BC817-25', 'B=B E=GND C=C'), part('K1', 'SRD-05VDC-SL-C', 'COIL1=+5V COIL2=C COM=+24V NO=LAST NC=-'), part('D1', '1N4148', 'K=+5V A=C'), part('R2', '1k', 'LAST GND')], { sources: [{ net: '+5V', v: 5, rs: 0 }, { net: '+24V', v: 24, rs: 0 }, { net: 'SIG', v: u, rs: 0 }] })
  const t = rel5(3.3), ic = amp(t, 'K1'), uce = volt(t, 'C')
  ok(uce > 0.05 && uce < 0.3 && rel(ic, (5 - uce) / 70) < 1e-6 && rel(volt(t, 'LAST'), 24) < 1e-3 && volt(rel5(0), 'LAST') < 1e-3, `Relaistreiber: Spule ${n(ic * 1000, 1)} mA, UceSat ${n(uce, 3)} V, Kontakt schaltet ${n(volt(t, 'LAST'), 2)} V; ohne Signal aus`)
  // Abschalten: Freilaufdiode hält den Kollektor auf 5 V + Uf
  const ab = translate([part('R1', '1k', 'SIG B'), part('Q1', 'BC817-25', 'B=B E=GND C=C'), part('K1', 'SRD-05VDC-SL-C', 'COIL1=+5V COIL2=C COM=- NO=- NC=-'), part('D1', '1N4148', 'K=+5V A=C')], { sources: [{ net: '+5V', v: 5, rs: 0 }, { net: 'SIG', v: 3.3, rs: 0, wave: { kind: 'pulse', v1: 3.3, v2: 0, td: 1e-3, tr: 1e-6, tf: 1e-6, pw: 1, per: 2 } }] })
  const o = runTraces(ab.netlist, [{ kind: 'v', net: 'C' }], { tstop: 30e-3 }); ok(o.status === 0 && o.stats[0].peakHi > 5.5 && o.stats[0].peakHi < 6, `Abschaltspitze durch die Freilaufdiode begrenzt: ${n(o.stats[0].peakHi, 2)} V`)
  // Optokoppler zwischen GND und GND_ISO: zwei Potentiale, keine Verbindung erfunden
  const iso = translate([part('R1', '1k', '+5V A1'), part('U1', 'PC817C', 'A1 GND GND_ISO OUT'), part('R2', '10k', 'V_ISO OUT'), part('R3', '1k', '+5V GND'), part('R4', '1k', '+5V GND')], { sources: [{ net: '+5V', v: 5, rs: 0 }, { net: 'V_ISO', v: 24, rs: 0, to: 'GND_ISO' }] })
  ok(iso.warnings.some(w => /GND_ISO ist über U1 galvanisch von GND getrennt/.test(w)) && !iso.netlist.elems.some(e => e.ref === 'Masse GND_ISO') && volt(iso, 'OUT') - volt(iso, 'GND_ISO') < 0.3, 'Optokoppler: GND_ISO bleibt vom GND getrennt, der Ausgang schaltet gegen GND_ISO')
  // Analogmasse über Ferrit (100 mΩ): 100 mA heben sie um 10 mV an; ohne Verbindung im Schaltplan wird das gemeldet
  const ag = translate([part('R1', '50', '+5V AGND'), part('FB1', '600R', 'AGND GND'), part('R2', '1k', '+5V GND'), part('R3', '1k', '+5V GND')], src('+5V', 5)), no = translate([part('R1', '50', '+5V AGND'), part('R2', '1k', '+5V GND'), part('R3', '1k', '+5V GND')], src('+5V', 5))
  ok(rel(volt(ag, 'AGND'), 5 * 0.1 / 50.1) < 1e-6 && no.warnings.some(w => /Zwischen GND und AGND ist keine Verbindung/.test(w)) && volt(no, 'AGND') < 2e-4, `getrennte Massenetze: AGND liegt ${n(volt(ag, 'AGND') * 1000, 2)} mV über GND; fehlende Verbindung wird gemeldet`)
  // Gate nur an einem Baustein ohne Modell: gesperrt und genannt, nicht still angenommen
  const g = translate([part('U1', 'XYZ', 'IO=GATE GND=GND'), part('Q1', 'AO3400', 'G=GATE S=GND D=LED'), part('R1', '1k', '+5V LED')], src('+5V', 5)); ok(rel(volt(g, 'LED'), 5) < 1e-3 && g.warnings.some(w => /Gate von Q1 hängt an keinem simulierten Teil/.test(w)), 'Gate ohne Ansteuerung: Transistor gesperrt, mit Hinweis')
  const pg = powerByPart(g.netlist, { open: g.open }).parts; ok(/GATE liegt nicht fest/.test(pg.find(x => x.ref === 'Q1')!.doubt!) && Object.values(g.open!).flat().includes('U1'), `Leistung dieses Transistors (${n(pg.find(x => x.ref === 'Q1')!.watts * 1000, 3)} mW) steht unter Vorbehalt, weil das Gate nicht festliegt`)
  const ch = translate([part('U1', 'TP4056', 'TEMP=GND PROG=P GND=GND VCC=+5V BAT=VBAT STDBY=- CHRG=- CE=+5V')], src('+5V', 5)); ok(rep(ch, 'U1').status === 'nicht simuliert' && /Ladebaustein/.test(rep(ch, 'U1').model), 'Ladebaustein gilt nicht als Festspannungsregler')
}

console.log('=== Operationsverstärker aus der genormten Belegung, Herkunft der Werte')
{
  // LM358 an 12 V: Kanal A ×11 aus 0,5 V; Kanal B als Folger. Belegung 1 OUT, 2 −, 3 +, 4 V−, 5 +, 6 −, 7 OUT, 8 V+
  const t = translate([part('U1', 'LM358', 'O1 FB1 E GND E O2 O2 +12V'), part('R1', '100k', 'O1 FB1'), part('R2', '10k', 'FB1 GND'), part('R3', '10k', 'O2 GND')], { sources: [{ net: '+12V', v: 12, rs: 0 }, { net: 'E', v: 0.5, rs: 0 }] })
  ok(rel(volt(t, 'O1'), 5.5) < 2e-4 && rel(volt(t, 'O2'), 0.5) < 2e-4, `LM358: ${n(volt(t, 'O1'), 4)} V (×11 aus 0,5 V), Folger ${n(volt(t, 'O2'), 4)} V`)
  const a = originOf('Datenblatt: 0,904 V bei 1 A (höchstens 1,1 V bei 1 A; Vishay 88503 (29.04.2020), Abb. 4)'), b = originOf('geschätzt: 1 V Abstand (Annahme)')
  ok(a.trust === 'datenblatt' && a.value === '0,904 V bei 1 A (höchstens 1,1 V bei 1 A)' && a.source === 'Vishay 88503 (29.04.2020), Abb. 4' && b.trust === 'geschaetzt' && b.value === '1 V Abstand (Annahme)', 'Herkunft: Datenblattwert mit Bereich und Fundstelle, Schätzung bleibt Schätzung')
}
console.log('=== Platinen ohne Schaltplan: Pinnamen, übliche Belegungen, Bezeichnungen aus Bibliotheken')
{
  // Pinnamen aus dem Pad (KiCad hängt neuerdings die Nummer an), aus dem Netznamen „Net-(Q1-B)“ und aus Pads, die selbst „G“ heißen; doppelte Pads zählen einmal
  const fp = (ref: string, value: string, pads: [string, string][]) => `(footprint "Package_TO_SOT_THT:TO-92" (layer "F.Cu") (at 10 10) (property "Reference" "${ref}" (at 0 0) (layer "F.SilkS")) (property "Value" "${value}" (at 0 1) (layer "F.Fab")) ${pads.map(([num, n], i) => `(pad "${num}" thru_hole circle (at ${i * 2} 0) (size 1.5 1.5) (drill 0.8) (layers "*.Cu") (net ${nets.indexOf(n)} "${n}"))`).join(' ')})`
  const nets = ['', 'GND', '+12V', 'Net-(Q1-B)', 'Net-(D1-K)', 'GATE'], pcb = `(kicad_pcb (version 20240108) (generator "test") (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) ${nets.map((n, i) => `(net ${i} "${n}")`).join(' ')} ${fp('Q1', 'BC237', [['1', 'Net-(D1-K)'], ['2', 'Net-(Q1-B)'], ['3', 'GND']])} ${fp('Q2', 'IRLZ44N', [['G', 'GATE'], ['D', '+12V'], ['D', '+12V'], ['S', 'GND']])})`
  const b = importKicadPcb(pcb, 'Pins'), q1 = b.footprints.find(f => f.ref === 'Q1')!
  const only = partsFromBoard(b); q1.pads[0].pin = 'C'; q1.pads[2].pin = 'E'; q1.pads[1].pin = 'IO_2'; const full = partsFromBoard(b)
  ok(only[0].roles!['2'] === 'B' && !only[0].roles!['1'] && full[0].roles!['1'] === 'C' && full[0].roles!['3'] === 'E' && full[0].roles!['2'] === 'IO2' && only[1].pads.length === 3 && only[1].roles!.G === 'G', 'Pinnamen aus „Net-(Q1-B)“, aus dem Pad (eine Nummer im Namen bleibt) und aus Pads mit Namen G, D, S; doppelte Pads einmal')
  const t = translate([part('Q1', 'BC307', '+5V N1 N2', { roles: { '1': 'E', '2': 'B' } }), part('R1', '10k', 'N1 GND'), part('R2', '1k', 'N2 GND')], src('+5V', 5))
  ok(/PNP/.test(rep(t, 'Q1').model) && volt(t, 'N2') > 4.8, `BC307 ist ein PNP-Transistor (vorher „MOSFET“); dritter Pin aus den beiden bekannten: Kollektor ${n(volt(t, 'N2'), 2)} V`)
  // SOT-23 ohne Pinnamen: 1 Gate, 2 Source, 3 Drain, als Annahme genannt. BSS83P sperrt bei Ugs = 0 und leitet bei −5 V
  const p = (g: string) => translate([part('Q1', 'BSS83P', `${g} +5V OUT`, { lib: 'Package_TO_SOT_SMD:SOT-23' }), part('R1', '1k', 'OUT GND')], src('+5V', 5)), on = p('GND'), off = p('+5V')
  ok(/P-Kanal/.test(rep(on, 'Q1').model) && /übliche SOT-23-Belegung/.test(rep(on, 'Q1').est!.Belegung) && volt(on, 'OUT') > 4.9 && volt(off, 'OUT') < 0.01, 'BSS83P ohne Pinnamen: P-Kanal, SOT-23-Belegung als Annahme')
  // Leistungsgehäuse: nur, wenn die Netze zu 1–3 Source, 4 Gate, Rest Drain passen
  const so8 = (nets: string) => rep(translate([part('Q1', 'XY12N03', nets), part('R1', '1k', '+5V DR')], src('+5V', 5)), 'Q1').status
  ok(so8('GND GND GND GT DR DR DR DR') !== 'nicht simuliert' && so8('GND DR GND GT DR DR DR DR') === 'nicht simuliert', 'SO-8-Leistungstransistor: Belegung nur bei passenden Netzen angenommen')
  // Werte aus Bibliotheksnamen
  const v = translate([part('R1', 'R1206_10K_1%_0.25W_100PPM', '+12V VB'), part('R2', 'R1206_10K_1%_0.25W_100PPM', 'VB GND'), part('C1', 'CC1206_100NF_50V_10%_X7R', 'VB GND')], src('+12V', 12))
  ok(rel(volt(v, 'VB'), 6) < 1e-6 && /0,1 µF/.test(rep(v, 'C1').model), 'Werte in „R1206_10K_1%_0.25W“ und „CC1206_100NF_50V“ gelesen: Halbierer 6 V')
  // Einstellregler im Rückführteiler: 1,245 V · (62k + 1k + 6,2k)/(6,2k + 0,5k) = 12,859 V in Mittelstellung, 13,895 V am unteren Anschlag
  const prog = (o: TranslateOptions = {}) => translate([part('J1', 'Klemme', 'GND EIN'), part('D1', '1N4004', 'K=ROH A=EIN'), part('C2', '220u', 'ROH GND'), part('U3', '7805', 'IN=ROH GND=GND OUT=VCC'), part('C1', '100u', 'VCC GND'), part('U4', 'LT1373', 'VC=- FB+=FB FB-=- S/S=- VIN=VCC GND=GND GND_S=GND VSW=SW'), part('L1', '22uH', 'SW VCC'), part('D10', 'SCHOTTKY', 'K=VPP A=SW'), part('C3', '22uF/25V', 'VPP GND'),
    part('R16', '62K', 'P1 VPP'), part('RV1', '1K', 'P0 FB P1'), part('R15', '6.2K', 'P0 GND'), part('Q1', 'BC237', 'C=ST B=BB E=GND'), part('R8', '1K', 'BB OFFEN'), part('R11', '22K', 'ST VPP')], { ...src('EIN', 12), ...o })
  const m = prog(), lo = prog({ pots: { RV1: 0 } })
  ok(rel(volt(m, 'VPP'), 1.245 * 69.2 / 6.7) < 2e-3 && rel(volt(lo, 'VPP'), 1.245 * 69.2 / 6.2) < 2e-3 && /Mittelstellung/.test(rep(m, 'RV1').est!.Stellung) && !rep(lo, 'RV1').est, `Programmierspannung über Einstellregler: ${n(volt(m, 'VPP'), 2)} V in Mittelstellung, ${n(volt(lo, 'VPP'), 2)} V am Anschlag`)
  // Diese Schaltung ließ sich nicht hochfahren: Aufwärtswandler riss die eigene Versorgung ein, Rundung am offenen Basisanschluss
  const s = startup(m.netlist, {}), r = s.rails.find(x => x.net === 'VPP')!
  ok(s.status === 0 && r.settled !== undefined && rel(r.final, 12.859) < 5e-3 && s.inrush[0].peak > 3 && s.inrush[0].peak < 6, `Anlauf 12 V → 5 V → 12,9 V: nach ${n(r.settled! * 1000, 2)} ms eingeschwungen, Einschaltstrom ${n(s.inrush[0].peak, 1)} A`)
  const op = operatingPoint(m.netlist, m.open); ok(op.nets.find(x => x.net === 'OFFEN')!.state === 'schwebend' && op.nets.find(x => x.net === 'VPP')!.state === 'bestimmt', 'offener Basisanschluss steht als „schwebend“ in der Tabelle, nicht mit einer Spannung')
}

console.log('=== Einspeisung: was keine ist, und wenn sie fehlt')
{
  const none = translate([part('J1', 'Klemme', 'EIN GND'), part('R1', '1k', 'EIN GND')]); ok(/^Keine Einspeisung/.test(none.warnings[0]), 'ohne Einspeisung steht das als Erstes in den Hinweisen')
  const sig = translate([part('J1', 'Stecker', 'EN1V8 5V_PG SCL_5V Vpil_0_3,3V +5V GND'), part('R1', '1k', 'EN1V8 GND'), part('R2', '1k', '5V_PG GND'), part('R3', '1k', 'SCL_5V GND'), part('R4', '1k', 'Vpil_0_3,3V GND'), part('R5', '1k', '+5V GND')])
  ok(sig.sources.length === 1 && sig.sources[0].net === '+5V' && !sig.warnings.some(w => /keine Quelle/.test(w)), 'Signale mit einer Spannung im Namen (EN1V8, 5V_PG, SCL_5V, 0…3,3 V) werden nicht als Einspeisung angenommen')
  const usb = translate([part('J1', 'USB-C', 'VBUS GND'), part('R1', '1k', 'VBUS GND')]); ok(usb.sources[0]?.v === 5 && usb.sources[0].assumed && /USB-Versorgung/.test(usb.sources[0].how), 'Netz VBUS am Stecker: 5 V, als Annahme gekennzeichnet')
  const dio = translate([part('D1', '1N4007', 'K=+12V A=EXT'), part('R1', '1k', '+12V GND')], src('EXT', 12)); ok(volt(dio, '+12V') > 11 && !dio.warnings.some(w => /keine Quelle/.test(w)), '+12V hinter einer Diode wird gespeist: kein falscher Hinweis „liegt auf 0 V“')
  // Verstärker an hochlaufender ±-Versorgung: Der Zustand „versorgt“ kippte innerhalb eines Zeitschritts hin und her
  const dual = translate([part('U1', 'LM358N', 'O1 M1 E -5V E O2 O2 +12V'), part('R1', '100k', 'O1 M1'), part('R2', '10k', 'M1 GND'), part('C1', '15n', 'O2 GND'), part('R3', '470', 'O1 GND')], { sources: [{ net: '+12V', v: 12 }, { net: '-5V', v: -5 }, { net: 'E', v: 0.2 }] }), d = startup(dual.netlist, { nets: ['O1', 'O2'] })
  ok(d.status === 0 && rel(d.rails[0].final, 2.2) < 1e-3 && d.rails[0].settled !== undefined, `LM358 an hochlaufenden ±-Schienen: Ausgang ${n(d.rails[0].final, 3)} V`)
  const e = prepare(importKicadPcb('(kicad_pcb (version 20240108) (generator "test") (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 ""))', 'Leer')); ok(e.tr.netlist.elems.length === 0 && e.tr.warnings.some(w => /Kein Massenetz/.test(w)), 'leere Platine: Hinweis statt Absturz')
}
console.log(failed ? `\n${failed} Fehler` : '\nalle bestanden')
process.exit(failed ? 1 : 0)
