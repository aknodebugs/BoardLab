// Schaltungen, wie sie ein Elektriker baut: Erwartungswerte von Hand gerechnet (Rechnung steht jeweils dabei), dazu Typerkennung und
// die Frage, ob ein fehlendes Modell als solches zu sehen ist statt als „0 V, 0 A“.
import { translate, type SimPart, type TranslateOptions, type Translation } from '../src/core/sim/translate'
import { findSeed } from '../src/core/parts/db'
import { operatingPoint, powerByPart, runTraces } from '../src/core/sim/service'
import { bjtModel, diodeModel, ledModel, mosfetModel, regRow, relayModel, zenerModel } from '../src/core/sim/models'
import { compile, dcWave, squareWave, toSpice, VT_DEFAULT, type SimNetlist } from '../src/core/sim/netlist'
import { packOptions, runSimTs } from '../src/core/sim/engine'
import { runSim } from '../src/core/sim/run'

let bad = 0
const ok = (c: boolean, t: string) => { console.log(`${c ? '  ok ' : ' FAIL'}  ${t}`); if (!c) bad++ }
const near = (name: string, v: number, soll: number, rel: number, unit = '') => ok(Math.abs(v - soll) <= rel * Math.abs(soll), `${name}: ${+v.toPrecision(5)} ${unit} (von Hand ${+soll.toPrecision(5)} ${unit}, erlaubt ${rel * 100} %)`)
/** Bauteil aus „Pin:NAME=Netz“ */
const P = (ref: string, value: string, pins: string, lib = '', props: Record<string, string> = {}): SimPart => {
  const pads: SimPart['pads'] = [], roles: Record<string, string> = {}
  for (const x of pins.split(' ')) { const m = /^([^:=]+)(?::([^=]*))?=(.*)$/.exec(x)!; pads.push({ num: m[1], net: m[3] }); if (m[2]) roles[m[1]] = m[2] }
  return { ref, value, lib, props, pads, roles, seed: findSeed(value, '', lib) }
}
const T = (parts: SimPart[], o: TranslateOptions = {}) => translate(parts, o)
const op = (t: Translation) => { const o = operatingPoint(t.netlist, t.open); return { v: (n: string) => o.nets.find(x => x.net === n)?.volts ?? NaN, s: (n: string) => o.nets.find(x => x.net === n)?.state, i: (r: string) => o.currents.find(x => x.ref === r)?.amps, notes: o.notes } }
const rep = (t: Translation, ref: string) => t.parts.find(p => p.ref === ref)!

console.log('=== Übliche Schaltungen')
{
  // Relais 12 V, 400 Ω (Songle SRD) an BC547B: (12 − 0,15) / 400 = 29,6 mA; Basis (3,3 − 0,73) / 4,7 k = 0,547 mA
  const rel = (v = 3.3) => T([P('K1', 'SRD-12VDC-SL-C', '1:A1=+12V 2:A2=COL 3:COM=+12V 4:NO=LOAD 5:NC=NCN'), P('Q1', 'BC547B', '1:C=COL 2:B=B 3:E=GND'), P('R1', '4k7', '1=GPIO 2=B'), P('D1', '1N4148', '1:K=+12V 2:A=COL'), P('R2', '1k', '1=LOAD 2=GND')], { sources: [{ net: '+12V', v: 12 }, { net: 'GPIO', v, wave: { kind: 'pulse', v1: v, v2: 0, td: 5e-3, tr: 1e-6, tf: 1e-6, pw: 1, per: 0 } }] })
  const t = rel(), dc = runTraces(t.netlist, [{ kind: 'i', ref: 'K1' }, { kind: 'i', ref: 'R1' }, { kind: 'v', net: 'COL' }], { tstop: 0 })
  near('Relaisspule', dc.stats[0].final, (12 - 0.15) / 400, 0.01, 'A'); near('Basisstrom', dc.stats[1].final, (3.3 - 0.73) / 4700, 0.01, 'A'); ok(dc.stats[2].final < 0.25, `Kollektor gesättigt: ${dc.stats[2].final.toFixed(3)} V`)
  // Abschalten über die Freilaufdiode: i(t) = (I0 + Uf/R)·e^(−t·R/L) − Uf/R bis zum Abfallstrom 3 mA → t = 5 ms · ln((29,6 + 1,75) / (3 + 1,75)) = 9,4 ms (Uf ≈ 0,7 V)
  const r = runTraces(t.netlist, [{ kind: 'v', net: 'LOAD' }], { tstop: 30e-3 }), k = r.traces[0].y.findIndex((y, i) => r.t[i] > 5e-3 && y < 6)
  near('Relais fällt mit Freilaufdiode ab nach', (r.t[k] - 5e-3) * 1e3, 5 * Math.log((29.6 + 1.75) / (3 + 1.75)), 0.03, 'ms')
  // falscher Basiswiderstand 100 kΩ: Ib = (5 − 0,71) / 100 k = 42,9 µA, hFE 290 (typisch bei 2 mA) → rund 12,4 mA, Uce = 12 − 1,5 = 10,5 V, der Transistor heizt mit 0,13 W
  const f = T([P('Q1', 'BC547B', '1:C=C 2:B=B 3:E=GND'), P('R1', '100k', '1=+5V 2=B'), P('R2', '120R', '1=+12V 2=C')], { sources: [{ net: '+12V', v: 12 }, { net: '+5V', v: 5 }] })
  near('falscher Basiswiderstand, Uce', op(f).v('C'), 10.5, 0.02, 'V'); near('  Verlust', powerByPart(f.netlist).parts.find(p => p.ref === 'Q1')!.watts, 10.5 * 12.4e-3, 0.05, 'W')
  // Z-Diode 5,1 V: Uz = 5,1 + 0,3·ln(6,3/5) = 5,17 V (60 Ω bei 5 mA)
  near('Z-Referenz', op(T([P('R1', '1k', '1=+12V 2=VREF'), P('D1', 'BZX84C5V1', '1:K=VREF 2:A=GND'), P('R2', '10k', '1=VREF 2=GND')], { sources: [{ net: '+12V', v: 12 }] })).v('VREF'), 5.17, 0.003, 'V')
  // LM358 mit V = 10: 0,5 V → 5 V; bei 1,2 V endet er 1,5 V unter der Versorgung
  const amp = (vi: number) => op(T([P('U1', 'LM358', '1=OUT 2=FB 3=IN 4=GND 5=GND 6=O2 7=O2 8=+12V'), P('R1', '90k', '1=OUT 2=FB'), P('R2', '10k', '1=FB 2=GND')], { sources: [{ net: '+12V', v: 12 }, { net: 'IN', v: vi }] })).v('OUT')
  near('LM358, V = 10', amp(0.5), 5, 0.001, 'V'); near('LM358 am Anschlag', amp(1.2), 10.5, 0.001, 'V')
  // NTC 10k gegen 10k: halbe Spannung; Schreibweise „NTC 10k“ und „10k NTC B3950“
  for (const w of ['NTC 10k', '10k NTC', 'NTC 10K B3950', '10k']) { const n = T([P('RT1', w, '1=T 2=GND'), P('R1', '10k', '1=+5V 2=T')], { sources: [{ net: '+5V', v: 5 }] }); near(`Fühler „${w}“`, op(n).v('T'), 2.5, 0.001, 'V') }
  // Messwiderstand 0,5 mΩ bei 10 A: 5 mV (vorher wie eine 0-Ω-Brücke mit 1 mΩ gerechnet)
  const sh = op(T([P('R1', '0.5mR', '1=+12V 2=A'), P('R2', '1R2', '1=A 2=GND')], { sources: [{ net: '+12V', v: 12, rs: 0 }] })); near('Messwiderstand 0,5 mΩ', 12 - sh.v('A'), 12 / 1.2005 * 0.5e-3, 1e-3, 'V')
}
console.log('=== Schaltregler')
{
  const load = { sources: [{ net: 'VIN', v: 24 }] }
  // LM2596: Der Pin „Output“ ist der Schalterausgang, geregelt wird hinter der Spule. 1,23 V · (1 + 3k3/1k) = 5,289 V
  const adj = T([P('U1', 'LM2596S-ADJ', '1:VIN=VIN 2:OUT=SW 3:GND=GND 4:FB=FB 5:ON/OFF=GND'), P('L1', '33uH', '1=SW 2=VO'), P('D1', '1N5822', '1:K=SW 2:A=GND'), P('R1', '1k', '1=FB 2=GND'), P('R2', '3k3', '1=VO 2=FB')], { ...load, loads: [{ net: 'VO', i: 1 }] })
  near('LM2596-ADJ, Ausgang', op(adj).v('VO'), 1.23 * 4.3, 0.005, 'V'); near('  Eingangsstrom bei 80 %', op(adj).i('Quelle VIN')!, 5.289 / (0.8 * 24) + 5e-3, 0.02, 'A')
  const fix = T([P('U1', 'LM2596S-5.0', '1:VIN=VIN 2:OUTPUT=SW 3:GND=GND 4:FEEDBACK=VOUT 5:ON/OFF=GND'), P('L1', '33uH', '1=SW 2=VOUT'), P('D1', '1N5822', '1:K=SW 2:A=GND')], { ...load, loads: [{ net: 'VOUT', i: 3 }] })
  near('LM2596-5.0 bei 3 A, Rückführung hinter der Spule', op(fix).v('VOUT'), 5, 0.01, 'V')
  ok(/Freilaufdiode im Mittelwertmodell von U1/.test(rep(fix, 'D1').model) && !powerByPart(fix.netlist).parts.some(p => p.ref === 'D1'), 'Freilaufdiode steht nicht mit 0 W da, sondern als Teil des Reglers')
  // ein echter Ausgangspin mit Filterspule dahinter bleibt der Ausgang
  const mod = T([P('U1', 'LMR33630', '1:GND=GND 2:VIN=VIN 8:VOUT=+5V'), P('C1', '22uF', '1=+5V 2=GND'), P('L1', '1uH', '1=+5V 2=+5VF'), P('R1', '100', '1=+5VF 2=GND')], load)
  ok(/→ \+5V /.test(rep(mod, 'U1').model), `Filterspule hinter dem Ausgang: ${rep(mod, 'U1').model.slice(0, 40)}`)
  // Aufwärtswandler 5 → 12 V, 0,3 A: Eingang 12·0,3/(0,9·5) = 0,8 A. Durch die Spule fließt das im Modell nicht – dann darf dort auch keine Zahl stehen
  const up = T([P('U1', 'MT3608', '1:SW=SW 2:GND=GND 3:FB=FB 4:EN=VIN 5:IN=VIN 6:NC=NC1'), P('L1', '22uH', '1=VIN 2=SW'), P('D1', 'SS34', '1:K=VOUT 2:A=SW'), P('R1', '190k', '1=VOUT 2=FB'), P('R2', '10k', '1=FB 2=GND')], { sources: [{ net: 'VIN', v: 5 }], loads: [{ net: 'VOUT', i: 0.3 }] }), uo = op(up), pw = powerByPart(up.netlist).parts
  near('MT3608, Eingangsstrom', uo.i('Quelle VIN')!, 12 * 0.3 / (0.9 * 4.96), 0.02, 'A'); ok(uo.i('L1') === undefined && uo.i('D1') === undefined && !!pw.find(p => p.ref === 'L1')?.doubt && !!pw.find(p => p.ref === 'D1')?.doubt, 'Spule und Diode des Aufwärtswandlers: kein Strom, Leistung nur unter Vorbehalt')
  const tr = runTraces(up.netlist, [{ kind: 'i', ref: 'L1' }], { tstop: 0 }); ok(tr.notes.some(n => /I\(L1\).*Eingangsstrom von U1/.test(n)), 'Messort I(L1) nennt, dass es nicht der wirkliche Spulenstrom ist')
}
console.log('=== Fehlt ein Modell, steht das da')
{
  // Mikrocontroller schaltet über 100 Ω einen MOSFET, 10 kΩ nach Masse: Die Rechnung kennt den Pin nicht
  const mc = (o: TranslateOptions = {}) => T([P('U1', 'STM32F103', '1:VDD=+3V3 2:GND=GND 3:PA0=GPIO'), P('R1', '100', '1=GPIO 2=G'), P('R2', '10k', '1=G 2=GND'), P('Q1', 'AO3400', '1:G=G 2:S=GND 3:D=OUT'), P('D1', 'LED red', '1:K=OUT 2:A=A'), P('R3', '470', '1=+12V 2=A')], { sources: [{ net: '+12V', v: 12 }, { net: '+3V3', v: 3.3 }], ...o })
  const t = mc(), o = op(t), w = powerByPart(t.netlist, { open: t.open }).parts
  ok(['GPIO', 'G', 'OUT', 'A'].every(n => o.s(n) === 'unsicher') && o.s('+12V') === 'bestimmt' && o.s('+3V3') === 'bestimmt', `Netze hinter dem Mikrocontroller „unsicher“, Versorgungen bestimmt (${['GPIO', 'G', 'OUT', 'A', '+12V'].map(n => n + ' ' + o.s(n)).join(', ')})`)
  ok(['D1', 'R3', 'Q1'].every(r => w.find(p => p.ref === r)?.doubt), 'Leistung von LED, Widerstand und MOSFET nur unter Vorbehalt'); ok(t.warnings.some(x => /^Q1 wird von U1 \(ohne Modell\) über das Netz „GPIO“ gesteuert/.test(x)), 'Warnung nennt Q1, U1 und das Netz')
  // mit Einspeisung am Pin gilt das Ergebnis: (12 − 1,95) / 470 = 21,4 mA
  const on = op(mc({ sources: [{ net: '+12V', v: 12 }, { net: '+3V3', v: 3.3 }, { net: 'GPIO', v: 3.3 }] })); near('mit Einspeisung am Pin: LED-Strom', on.i('D1')!, (12 - 1.96) / 470, 0.01, 'A'); ok(on.s('OUT') === 'bestimmt', 'Netz ist dann bestimmt')
  // Wechselspannung: Der Arbeitspunkt ist ein Augenblickswert, keine Gleichspannung von 0 V
  const ac = op(T([P('D1', 'DB107', '1:~=AC1 2:~=AC2 3:+=VRAW 4:-=GND'), P('C1', '1000uF 25V', '1:+=VRAW 2:-=GND'), P('U1', 'L7805CV', '1:VI=VRAW 2:GND=GND 3:VO=+5V'), P('R1', '100', '1=+5V 2=GND')], { sources: [{ net: 'AC1', to: 'AC2', v: 9, wave: { kind: 'sin', vo: 0, va: 12.7, f: 50, td: 0 } }] }))
  ok(ac.s('VRAW') === 'unsicher' && ac.s('+5V') === 'unsicher' && ac.notes.some(n => /Zeitverlauf rechnen/.test(n)), 'Arbeitspunkt hinter einem Gleichrichter: 0 V stehen nicht als Ergebnis da')
  // SPICE-Datei: Eine schwebende Wechselspannungsquelle braucht einen Bezug zu Masse, sonst bleibt LTspice stehen, sobald alle Dioden sperren
  // (LTspice 26.2.1: 9 V~, Brücke, 1000 µF, 47 Ω → 9,9196 V Mittel, 1,5376 V Welligkeit bei 5 µs Schrittgrenze; ohne den Bezug kein Ende)
  const br = T([P('D1', 'DB107', '1:~=AC1 2:~=AC2 3:+=VRAW 4:-=GND'), P('C1', '1000uF 25V', '1:+=VRAW 2:-=GND', 'CP_Radial'), P('R1', '47R', '1=VRAW 2=GND')], { sources: [{ net: 'AC1', to: 'AC2', v: 9, rs: 0.5, wave: { kind: 'sin', vo: 0, va: 12.728, f: 50, td: 0 } }] }).netlist
  ok(/^R_gmin_\d+ n_AC1 0 1e12/m.test(toSpice(br)) && /^R_gmin_\d+ n_AC2 0 1e12/m.test(toSpice(br)), 'SPICE-Datei: schwebende Wechselspannungsquelle hat einen Bezug zu Masse')
  const rb = runTraces(br, [{ kind: 'v', net: 'VRAW' }], { tstop: 0.4, zero: true }).stats[0]; near('Brücke 9 V~, 47 Ω: Mittelwert gegen LTspice', rb.mean, 9.9196, 1e-3, 'V'); near('  Welligkeit gegen LTspice', rb.max - rb.min, 1.5376, 3e-3, 'V')
  const tr = T([P('J1', 'Netz', '1=L 2=N'), P('T1', '230V/12V 5VA', '1=L 2=N 3=S1 4=S2'), P('R1', '1k', '1=S1 2=GND')]); ok(/^Transformator: kein Modell/.test(rep(tr, 'T1').model), 'Transformator wird nicht als MOSFET gemeldet')
  ok(/^Z-Diode: Spannung/.test(rep(T([P('D1', 'DDZ9702', '1:K=A 2:A=GND'), P('R1', '1k', '1=+12V 2=A')]), 'D1').model), 'Z-Diode ohne lesbare Spannung: nicht simuliert statt sperrend')
  // Akku mit Trennschalter: Schalter offen, Regler mit Freigabe an seinem eigenen Eingang – hat jetzt einen Arbeitspunkt
  const cut = T([P('BT1', '18650 Li-Ion', '1:+=VBAT 2:-=GND'), P('Q1', 'AO3401', '1:G=GATE 2:S=VBAT 3:D=VSYS'), P('R1', '100k', '1=VBAT 2=GATE'), P('U3', 'ME6211C33', '1:VIN=VSYS 2:GND=GND 3:EN=VSYS 5:VOUT=+3V3')], { loads: [{ net: '+3V3', i: 0.05 }] })
  ok(runTraces(cut.netlist, [{ kind: 'v', net: 'VSYS' }], { tstop: 0 }).status === 0, 'Regler hinter offenem Trennschalter: Arbeitspunkt gefunden')
}
console.log('=== Typerkennung')
{
  const s = (t: string) => findSeed(t, '', ''), wrong = (l: string, f: (t: string) => boolean) => l.split(' ').filter(t => !f(t))
  let w = wrong('SI2333 SI2341DS SI2343 AO3403 AO3405 AO3409 AO3413 AO4435 IRLML5103 IRLML6302 IRLML6401 IRLML9301 IRLML2244 SI4435 IRF7416 IRF9530 IRFR9024 DMG3415U DMG2301L PMV65XP BSH205 SSM3J328R SUD50P06 FQP27P06 NX2301P FDN340P BSS84 BS250', t => mosfetModel(t, s(t)).pmos); ok(!w.length, `P-Kanal erkannt${w.length ? ', falsch: ' + w.join(' ') : ''}`)
  w = wrong('SI2300 SI2302 SI2304 SI2312 AO3400 AO3402 AO3404 AO3416 AO4404 AO4468 IRLML2502 IRLML2402 IRLML2803 IRLML6344 IRLML6246 IRLML0030 FDN337N IRF7413 IRFZ44N IRF3205 DMG2302 DMN2041 BSS138 2N7002 BSH103 SSM3K333R CSD17571 BSC010N04 IRLZ44N', t => !mosfetModel(t, s(t)).pmos); ok(!w.length, `N-Kanal erkannt${w.length ? ', falsch: ' + w.join(' ') : ''}`)
  w = wrong('BC557B BC560C BC327-40 BC177 BC212 BC307 BC636 BC640 BC807-25 BC857B BC860 2N3906 2N2907A 2N4403 MMBT4403 MMBTA56 MPSA92 S8550 S9012 S9015 A1015 2SA1015 A733 BD136 BD140 BD238 TIP32C TIP127 TIP147 TIP2955 MJE350 BCX17', t => bjtModel(t, s(t)).pnp); ok(!w.length, `PNP erkannt${w.length ? ', falsch: ' + w.join(' ') : ''}`)
  w = wrong('BC547B BC550C BC337-40 BC107 BC237 BC637 BC817-25 BC847B BC850C 2N3904 2N2222 2N4401 MMBTA06 MPSA42 S8050 S9013 S9014 C1815 C945 BD135 BD139 BD237 TIP31C TIP122 TIP3055 MJE340 BCX19', t => !bjtModel(t, s(t)).pnp); ok(!w.length, `NPN erkannt${w.length ? ', falsch: ' + w.join(' ') : ''}`)
  // S9013 und C1815 sind Bipolartransistoren, auch ohne Eintrag in der Teileliste
  for (const v of ['S9013', 'C1815', 'XYZ1']) ok(/^NPN-Transistor/.test(rep(T([P('Q1', v, '1:E=GND 2:B=B 3:C=C', 'SOT-23')]), 'Q1').model), `${v} mit Pinnamen B, C, E ist ein Bipolartransistor`)
  // Spulenspannung: nicht die erste Ziffer im Namen
  for (const [t, u] of [['JQC-3FF-S-Z 12VDC', 12], ['HF115F/012-1ZS3B', 12], ['OMRON G5LA-14 12VDC', 12], ['G6K-2F-Y DC5', 5], ['FINDER 40.52.9.024', 24], ['RT314024', 24], ['HF46F/5-HS1', 5], ['SRD-05VDC-SL-C', 5], ['G5Q-1A4 DC24', 24]] as const) ok(relayModel(t)?.name === `Relais ${u} V`, `${t}: ${relayModel(t)?.name}`)
  ok(!relayModel('FINDER 40.52.8.230') && !relayModel('G2R-1 230VAC') && !relayModel('JQC-3FF'), 'Wechselspannungsspule oder keine Angabe: keine geratene Spannung')
  for (const [t, u] of [['MM3Z12VT1G', 12], ['ZPD5.1', 5.1], ['UDZV5.1B', 5.1], ['1N5349B', 12], ['1N5256B', 30], ['BZG05C24', 24], ['ZMM12', 12], ['BZX84C3V3', 3.3]] as const) ok(zenerModel(t)?.el.bv === u, `Z-Diode ${t}: ${zenerModel(t)?.el.bv} V`)
  ok(zenerModel('1N4148') === undefined && zenerModel('MMSZ4689') === undefined, '1N4148 und MMSZ4689 (Typnummer, keine Spannung) nicht als Z-Spannung gelesen')
  // „Datenblatt“ nur am nachgeschlagenen Typ
  const tr = (t: string) => Object.values(diodeModel(t).par)[0].trust
  ok(tr('1N4007') === 'datenblatt' && tr('SS34') === 'datenblatt' && tr('M7') === 'richtwert' && tr('SS54') === 'richtwert' && tr('US1M') === 'geschaetzt' && diodeModel('BAS70').kind === 'schottky', 'Dioden: Herkunft „Datenblatt“ nur für den nachgeschlagenen Typ')
  ok(regRow('LM1117-3.3')?.trust === 'datenblatt' && regRow('AMS1117-3.3')?.trust === 'richtwert' && regRow('78M05')?.ilim?.[1] === 0.7 && regRow('LM317LZ')?.ilim?.[1] === 0.2 && regRow('MCP1700-3302')?.iq === 1.6e-6 && regRow('TPS54331')?.ilim?.[1] === 5.8, 'Regler: AMS1117 als Richtwert, 78M05, LM317L, MCP1700 und TPS54331 mit eigenen Werten')
  ok(ledModel('red').par.Vf.trust === 'richtwert' && ledModel('150060RS75000').par.Vf.trust === 'datenblatt' && !/rot$/.test(ledModel('Shared').name), 'LED: Farbe allein ist ein Richtwert')
}
console.log('=== Newton: Pendeln um Uds = 0')
{
  // MOSFET schaltet eine Spule: Beim Einschalten kreuzt die Drainspannung 0 V, die Kennlinie ist dort S-förmig. Newton sprang zwischen +23 und −26 mV
  // hin und her, bei großen Mindestschritten endete der Lauf nach 0,33 µs mit Status 2. Laststrom über ganze Takte: I = (D·U − (1 − D)·Uf) / R.
  const m = mosfetModel('AO3400A'), d = diodeModel('SS34').el
  const low = (l: number, r: number, f: number, rg: number): SimNetlist => ({ nodes: ['0', 'VIN', 'D', 'G', 'GI', 'X', 'DI'], elems: [
    { t: 'V', ref: 'V1', a: 1, b: 0, wave: dcWave(12), rs: 0.05 }, { t: 'V', ref: 'V2', a: 4, b: 0, wave: squareWave(0, 5, f, 0.4, 1e-8), rs: 0 }, { t: 'R', ref: 'RG', a: 4, b: 3, r: rg }, { t: 'R', ref: 'R1', a: 1, b: 5, r }, { t: 'L', ref: 'L1', a: 5, b: 2, l, rs: 0 },
    { t: 'D', ref: 'D1', a: 2, k: 1, ...d, vt: VT_DEFAULT }, { t: 'M', ref: 'Q1', a: 6, b: 0, g: 3, k: m.el.k, vt0: m.el.vt0, lambda: m.el.lambda, nvt: m.el.nvt, pmos: false }, { t: 'R', ref: 'Q1', a: 2, b: 6, r: m.el.r0 }, { t: 'D', ref: 'Q1', a: 0, k: 2, ...m.body, vt: VT_DEFAULT },
    { t: 'C', ref: 'Q1', a: 3, b: 0, c: m.cgs }, { t: 'C', ref: 'Q1', a: 3, b: 2, c: m.cgd }, { t: 'C', ref: 'Q1', a: 2, b: 0, c: m.cds }] })
  for (const [l, r, rg] of [[1e-3, 24, 1000], [1e-4, 6, 1000], [0.1, 6, 1000]]) {
    const nl = low(l, r, 100, rg), o = { tstop: 0.02, dtMin: 6e-10, dtMax: 3e-3 }, ts = runSimTs(compile(nl), packOptions(o), Int32Array.of(1)), ru = runSim(nl, o, [1])
    ok(ts.status === 0 && ru.status === 0 && ts.t.length === ru.t.length && ts.data.every((x, i) => Object.is(x, ru.data[i])), `${l * 1e3} mH, ${r} Ω, ${rg} Ω am Gate: Lauf bis zum Ende (Status ${ts.status}), Rust gleich TypeScript`)
  }
  const nl = low(1e-3, 6, 20e3, 100), r = runTraces(nl, [{ kind: 'i', ref: 'L1' }], { tstop: 2e-3 })
  near('20 kHz, Standardeinstellungen: Laststrom', r.status === 0 ? r.stats[0].mean : NaN, (0.4 * 12 - 0.6 * 0.36) / 6.03, 0.02, 'A')
}
console.log(bad ? `\n${bad} fehlgeschlagen` : '\nalle bestanden')
process.exit(bad ? 1 : 0)
