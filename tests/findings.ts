// Prüfstand: Zustand, Lastfall, ausprobierte Änderungen und Befunde. Selbst gebaute Platinen, Sollwerte aus Handrechnung.
//   npx tsx tests/findings.ts
import type { Board, Footprint } from '../src/core/model'
import { buildBench, effects, keepTrials, maxOf, runBench, sanitizeBench, slimBoard, snapshot, supplyIdeas, trialText, withTrial, type BenchState, type Trial } from '../src/core/review/benchState'
import { benchFindings, copperRows, firmwareFindings, judgeBench, loopFindings, upE24, verdict, type BenchFinding } from '../src/core/review/findings'
import { exampleSketch, gpioOfPin, parseNum } from '../src/renderer/src/bench/input'
import { TARGETS } from '../src/core/firmware/target'
import { transpile } from '../src/core/firmware/transpile'
import type { BuiltCircuit } from '../src/core/circuit/build'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol: number) => a !== undefined && Math.abs(a - b) <= tol
/** Bauteil mit Pads „NAME=Netz“ */
const mk = (nets: string[]) => (ref: string, value: string, pads: string, lib = ''): Footprint => ({
  ref, value, lib, at: { x: 0, y: 0 }, rot: 0, side: 'top', layer: 'F.Cu', graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false,
  pads: pads.split(' ').map((x, i) => { const k = x.indexOf('='), name = k > 0 ? x.slice(0, k) : '', net = k > 0 ? x.slice(k + 1) : x; let n = nets.indexOf(net); if (n < 0) { nets.push(net); n = nets.length - 1 }
    return { num: String(i + 1), type: 'smd', shape: 'rect', at: { x: i, y: 0 }, local: { x: i, y: 0 }, size: { x: 1, y: 1 }, rot: 0, layers: ['F.Cu'], net: n, ...(name ? { pin: name } : {}) } })
} as unknown as Footprint)
const board = (list: [string, string, string, string?][], bench?: BenchState): Board => {
  const nets = ['', 'GND'], f = mk(nets), fps = list.map(x => f(...x))
  return { name: 'pruefstand', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: {}, outline: [], bbox: { minX: 0, minY: 0, maxX: 10, maxY: 10 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: fps, nets, warnings: [], ...(bench ? { bench } : {}) } as unknown as Board
}
const REG: [string, string, string, string?] = ['U1', 'AMS1117-3.3', 'GND=GND VOUT=+3V3 VIN=VIN', 'SOT-223']

console.log('=== Keine Einspeisung bekannt: Vorschlag statt stiller Annahme')
{
  const b = board([['J1', 'Klemme', 'VIN GND'], REG, ['R1', '330', '+3V3 GND']]), s = buildBench(b, {}), n = snapshot(b, s), f = benchFindings(n, { parts: s.tr.parts, noMax: s.noMax }, 'typ')
  ok(!!n.error && n.nets.length === 0 && verdict(f).state === 'unknown', `ohne Einspeisung kein Wert und nie „in Ordnung“ (${verdict(f).text})`)
  const i = supplyIdeas(b, s.tr)
  ok(i.length === 1 && i[0].net === 'VIN' && i[0].conn === 'J1' && i[0].volts === 5 && /kleinste übliche/.test(i[0].why), `Vorschlag ${i[0]?.volts} V an ${i[0]?.net} (${i[0]?.why})`)
  const d = board([['P2', 'Klemme', '/12Vext GND'], ['D1', '1N4007', 'A=/12Vext K=+12V'], ['U1', 'AMS1117-3.3', 'GND=GND VOUT=+3V3 VIN=+12V', 'SOT-223']]), j = supplyIdeas(d, buildBench(d, {}).tr)
  ok(j[0]?.net === '/12Vext' && j[0]?.volts === 12 && j[0]?.conn === 'P2', 'Weg über die Verpolschutzdiode bis zum Stecker, Spannung aus dem Netznamen')
  const a = board([['BT1', 'Akku', 'VBAT GND'], ['U1', 'AMS1117-1.8', 'GND=GND VOUT=+1V8 VIN=VBAT', 'SOT-223']]), k = supplyIdeas(a, buildBench(a, {}).tr)
  ok(buildBench(a, {}).tr.sources.length > 0 || k[0]?.volts === 3.7, 'Batterieanschluss: 3,7 V oder schon als Quelle erkannt')
}
console.log('=== Werte, fehlende Verbraucher, Lastfall')
{
  // Linearregler 12 V → 3,3 V, 330 Ω Last: 10 mA; dazu ein Baustein ohne Modell an +3V3
  const b = board([['J1', 'Klemme', 'VIN GND'], REG, ['R1', '330', '+3V3 GND'], ['U2', 'XYZ999', 'VDD=+3V3 GND=GND OUT=SIG']]), st: BenchState = { sources: { VIN: 12 } }
  const s = buildBench(b, st), n = snapshot(b, s), r = n.rails.find(x => x.ref === 'U1')!, v = n.rails.find(x => x.from === 'Einspeisung')!
  ok(near(r.volts, 3.3, 0.02) && near(r.amps, 0.01, 2e-4), `Regler 3,3 V und 10 mA: ${r.volts.toFixed(3)} V, ${(r.amps * 1000).toFixed(2)} mA`)
  ok(r.state === 'unknown' && r.missing?.join() === 'U2' && v.state === 'unknown' && v.missing?.join() === 'U2' && !!n.nets.find(x => x.net === 'VIN')?.atLeast, 'ohne Strom von U2 ist weder der Regler noch die Einspeisung „in Ordnung“, der Strom gilt als Mindestwert')
  const f = benchFindings(n, { parts: s.tr.parts, noMax: s.noMax }, 'typ')
  ok(f.some(x => x.id === 'missing' && x.state === 'unknown') && !f.some(x => x.state === 'ok'), 'Befund nennt den fehlenden Strom')
  // Strom eingetragen: 40 mA typisch, 200 mA höchstens
  const full: BenchState = { ...st, loads: [{ net: '+3V3', ref: 'U2', typ: 0.04, max: 0.2 }] }, t = snapshot(b, buildBench(b, full)), m = snapshot(b, buildBench(b, full, { load: 'max' })), rt = t.rails.find(x => x.ref === 'U1')!, rm = m.rails.find(x => x.ref === 'U1')!
  ok(near(rt.amps, 0.05, 5e-4) && near(rm.amps, 0.21, 2e-3) && rt.state === 'ok', `typisch ${(rt.amps * 1000).toFixed(1)} mA (soll 50), Volllast ${(rm.amps * 1000).toFixed(1)} mA (soll 210)`)
  // Verlust des Linearreglers: (12 − 3,3) V · 0,21 A = 1,83 W, dazu der Ruhestrom
  const h = m.heat.find(x => x.ref === 'U1')!
  ok(near(h.watts, 8.7 * 0.21, 0.08) && h.state === 'error', `Verlust bei Volllast ${h.watts.toFixed(2)} W (Handrechnung 1,83 W zuzüglich Ruhestrom), zu heiß: ${h.why}`)
  const nm = buildBench(b, { ...st, loads: [{ net: '+3V3', ref: 'U2', typ: 0.04 }] }, { load: 'max' })
  ok(nm.noMax.length === 1 && benchFindings(snapshot(b, nm), { parts: nm.tr.parts, noMax: nm.noMax }, 'max').some(x => x.id === 'nomax'), 'Volllast ohne Höchstwert wird gemeldet, nicht stillschweigend typisch gerechnet')
  ok(near(maxOf('Richtwert: 7 mA (höchstens 15 mA; Funk aktiv)'), 0.015, 1e-9) && maxOf('geschätzt: 5 mA') === undefined, 'Höchststrom aus dem Kennwerttext')
}
console.log('=== Zu kleine Eingangsspannung und überlasteter Widerstand')
{
  const b = board([['J1', 'Klemme', 'VIN GND'], REG, ['R1', '33', '+3V3 GND']]), n = snapshot(b, buildBench(b, { sources: { VIN: 3.6 } })), r = n.rails.find(x => x.ref === 'U1')!
  ok(r.volts < 3.2 && r.state !== 'ok' && /Eingang/.test(r.why), `3,6 V reichen nicht: ${r.volts.toFixed(2)} V, ${r.why}`)
  const o = board([['J1', 'Klemme', 'VIN GND'], ['R1', '100', 'VIN GND', 'R_0603_1608Metric']]), p = snapshot(o, buildBench(o, { sources: { VIN: 12 } })), h = p.heat.find(x => x.ref === 'R1')
  ok(!!h && near(h.watts, 1.44, 0.01) && (h.rated === undefined ? h.state === 'unknown' || h.state === 'error' : h.state === 'error'), `12 V an 100 Ω: 1,44 W am kleinen Widerstand (${h?.why})`)
}
console.log('=== Ausprobieren, behalten, zurück')
{
  const b = board([['J1', 'Klemme', 'VIN GND'], ['R1', '1k', 'VIN MID'], ['R2', '1k', 'MID GND'], ['C1', '100n', 'MID GND']], { sources: { VIN: 10 } })
  const T = (x: object): Trial => ({ id: JSON.stringify(x), from: 'vorher', ...x }) as Trial
  const list = [T({ kind: 'value', ref: 'R2', to: '3k' }), T({ kind: 'source', net: 'VIN', to: 20 }), T({ kind: 'value', ref: 'R1', to: 'quatsch' }), T({ kind: 'value', ref: 'C1', to: '1u' })]
  const r = runBench({ board: slimBoard(b), state: sanitizeBench(b.bench)!, trials: list, load: 'typ' }), mid = (s: typeof r.now) => s.nets.find(n => n.net === 'MID')?.volts
  ok(near(mid(r.base), 5, 0.01) && near(mid(r.now), 15, 0.02), `Teiler: vorher ${mid(r.base)?.toFixed(2)} V (soll 5), alles zusammen ${mid(r.now)?.toFixed(2)} V (soll 15)`)
  const e = r.tried[0].effects.find(x => x.net === 'MID')
  ok(near(e?.a, 5, 0.01) && near(e?.b, 7.5, 0.01), 'Wirkung von R2 allein: 5 V → 7,5 V')
  ok(!!r.tried[2].err && r.tried[2].effects.length === 0 && r.now.parts.some(p => p.ref === 'R1'), `unlesbarer Wert zählt nicht mit (${r.tried[2].err})`)
  ok(!r.tried[3].err && r.tried[3].effects.length === 0, 'Kondensator: im Arbeitspunkt keine Wirkung, aber kein Fehler')
  const k = keepTrials(b, [list[0], list[1]])
  ok(k.board !== b && k.board.footprints.find(f => f.ref === 'R2')!.value === '3k' && k.board.bench?.sources?.VIN === 20 && b.footprints.find(f => f.ref === 'R2')!.value === '1k' && b.bench?.sources?.VIN === 10, 'behalten ändert eine neue Platine, die alte bleibt für Rückgängig unberührt')
  ok(keepTrials(b, []).board === b, 'nichts behalten: dieselbe Platine')
  const w = withTrial(withTrial({}, T({ kind: 'load', net: 'A', to: 1 })), T({ kind: 'load', net: 'A', to: 0, max: 0 }))
  ok(w.loads?.length === 0, 'Last auf 0 entfernt sie')
  ok(trialText(T({ kind: 'load', net: '/x/VCC', ref: 'U1', to: 0.02, max: 0.06 })).to === '20 mA, höchstens 60 mA', 'Text einer Änderung')
  ok(effects(r.base, r.base).length === 0, 'gleicher Zustand, keine Wirkung')
}
console.log('=== Umgebungstemperatur, gespeicherter Zustand, Eingaben')
{
  const b = board([['J1', 'Klemme', 'VIN GND'], REG, ['R1', '33', '+3V3 GND']], { sources: { VIN: 5 } }), r = runBench({ board: b, state: b.bench!, trials: [{ id: 'a', from: '25 °C', kind: 'ambient', to: 60 }], load: 'typ', ambient: 25 })
  const t0 = r.base.heat.find(h => h.ref === 'U1')?.t, t1 = r.now.heat.find(h => h.ref === 'U1')?.t
  ok(t0 !== undefined && near(t1, t0 + 35, 0.01) && r.now.rails.find(x => x.ref === 'U1')!.volts === r.base.rails.find(x => x.ref === 'U1')!.volts, `35 K mehr Umgebung, 35 K mehr am Regler (${t0?.toFixed(1)} → ${t1?.toFixed(1)} °C), elektrisch unverändert`)
  const bad = sanitizeBench({ sources: { A: 'x', B: 5, C: Infinity, D: null }, loads: [{ net: '', typ: 1 }, { net: 'A', typ: -1 }, { net: 'A', typ: 0.1, max: NaN }], ambient: 1e9 })
  ok(JSON.stringify(bad) === JSON.stringify({ sources: { B: 5, D: null }, loads: [{ net: 'A', typ: 0.1 }] }) && sanitizeBench([]) === undefined && sanitizeBench(null) === undefined, 'Unbrauchbares aus der Projektdatei fällt weg')
  ok(near(parseNum('0,25', 'A'), 0.25, 0) && near(parseNum('250 mA', 'A'), 0.25, 1e-12) && near(parseNum('20', 'A', 1e-3), 0.02, 1e-12) && near(parseNum('4,7k', 'Ω'), 4700, 1e-9) && parseNum('5 V', 'A') === undefined && parseNum('1,2,3', 'A') === undefined, 'Eingaben: Komma, Vorsatz, falsche Einheit abgelehnt')
  ok(gpioOfPin('GPIO24', { id: 'rp2040' }) === 24 && gpioOfPin('IO5/ADC', { id: 'esp32' }) === 5 && gpioOfPin('PB5', { id: 'avr' }) === 13 && gpioOfPin('PC3', { id: 'avr' }) === 17 && gpioOfPin('PB5', { id: 'arm' }) === 149 && gpioOfPin('VDD', { id: 'arm' }) === undefined, 'GPIO-Nummer aus dem Pinnamen, beim ATmega die Arduino-Nummer, beim STM32 eine eigene, sonst nicht bekannt')
}
{
  const built = { pins: [{ key: 'U1.1', ref: 'U1', pad: '1', net: 'PWM_A', gpio: 9 }, { key: 'U1.2', ref: 'U1', pad: '2', net: 'BTN', gpio: 2 }] } as unknown as BuiltCircuit
  for (const t of [TARGETS.esp32, TARGETS.avr, TARGETS.rp2040, TARGETS.arm]) { const src = exampleSketch(built, t), x = transpile(src, t); ok(x.errors.length === 0 && /ledcWrite/.test(src) === (t.id === 'esp32') && /analogWrite/.test(src) === (t.id !== 'esp32'), `Beispiel für ${t.name} läuft ohne Fehler${x.errors.length ? ': ' + x.errors[0] : ''}`) }
}
console.log('=== Vorschläge mit nachgerechneter Wirkung')
{
  const rq = (b: Board, trials: Trial[] = []) => ({ board: b, state: b.bench ?? {}, trials, load: 'typ' as const }), of = (l: BenchFinding[], id: string) => l.find(f => f.id === id)
  // 0603 (0,1 W) mit 330 Ω an 12 V: 0,436 W. Ein größerer Typ mit 1 W ist zu 44 % ausgelastet; R = 330 · 0,436/0,055 = 2,62 kΩ → 2,7 kΩ: 53 mW = 53 %
  const b = board([['J1', 'Klemme', 'VIN GND'], ['R1', '330', 'VIN GND', 'R_0603_1608Metric']], { sources: { VIN: 12 } }); (b.footprints[1] as { lib: string }).lib = 'Resistor_SMD:R_0603_1608Metric'
  const j = judgeBench(rq(b)), f = of(j.findings, 'heat:R1'), n = snapshot(b, buildBench(b, b.bench!)).heat.find(h => h.ref === 'R1')
  if (n?.rated) {
    const big = f?.fixes?.find(x => x.change.kind === 'part'), val = f?.fixes?.find(x => x.change.kind === 'value')
    ok(f?.state === 'error' && !!f.value && !!f.limit && !!f.from && !!f.why, `Befund nennt Wert, Grenze, Herkunft und Folge: ${f?.value}, ${f?.limit}`)
    ok(big?.state === 'ok' && val?.state === 'ok' && !val.worse, `größere Bauform: ${big?.label} → ${big?.after}; anderer Wert: ${val?.label} → ${val?.after}`)
    const t = { id: '1', from: '', ...val!.change } as Trial, after = judgeBench(rq(b, [t]))
    ok(!of(after.findings, 'heat:R1'), 'nach dem Ausprobieren ist der Befund weg')
  } else ok(false, 'Bauform im Test ohne Nennbelastbarkeit')
  ok(upE24(2617) === 2700 && upE24(1000) === 1000 && upE24(9200) === 10000 && upE24(0.47) === 0.47, 'nächster E24-Wert nach oben')
  // Kondensator 10 V an 12 V: Grenze überschritten, 16 V sind zu 75 % ausgelastet
  const c = board([['J1', 'Klemme', 'VIN GND'], ['C1', '10uF 10V', 'VIN GND'], ['C2', '10uF', 'VIN GND'], ['R1', '10k', 'VIN GND']], { sources: { VIN: 12 } }), k = judgeBench(rq(c)), fc = k.findings.find(x => x.id.startsWith('stress:C1'))
  ok(fc?.state === 'error' && fc.fixes?.[0]?.change.kind === 'part' && fc.fixes[0].change.to === 16 && fc.fixes[0].state === 'ok', `Kondensator über seiner Nennspannung, Vorschlag: ${fc?.fixes?.[0]?.label}`)
  ok(of(k.findings, 'capvolt')?.state === 'unknown' && /C2/.test(of(k.findings, 'capvolt')!.text) && verdict(k.findings).text.includes('nicht beurteilt'), 'Kondensator ohne Nennspannung ist nicht beurteilt, nicht in Ordnung')
  // Linearregler 12 → 3,3 V mit 82 Ω: 40 mA. Mit 33 Ω (100 mA) an 12 V zu heiß: kleinere Eingangsspannung hilft und schafft keinen neuen Fehler
  const r = board([['J1', 'Klemme', 'VIN GND'], REG, ['R1', '16', '+3V3 GND', 'R_2512_6332Metric']], { sources: { VIN: 12 } }), l = judgeBench(rq(r)), fr = of(l.findings, 'heat:U1'), v = fr?.fixes?.find(x => x.change.kind === 'source')
  ok(fr?.state === 'error' && !!v && (v.change as { to: number }).to >= 4.8 && (v.change as { to: number }).to < 7 && !v.worse, `Regler zu heiß: ${v?.label}, ${v?.before} → ${v?.after}`)
}
console.log('=== Bahnbreite')
{
  // 2 A durch 0,2 mm, 35 µm außen: IPC-2221 bei 10 K: 0,048 · 10^0,44 · (7,874 · 1,378)^0,725 = 0,746 A. Mit einem Viertel Reserve (2,5 A) nötig: 0,2 · (2,5/0,746)^(1/0,725) = 1,06 mm → 1,1 mm
  const b = board([['J1', 'Klemme', 'VIN GND'], ['J2', 'Klemme', 'VIN GND'], ['R9', '100k', 'VIN GND']], { sources: { VIN: 12 }, loads: [{ net: 'VIN', typ: 2 }] }), vin = b.nets.indexOf('VIN')
  b.footprints[1].pads.forEach((p, i) => { p.at = { x: 30 + i, y: 0 } }); b.footprints[1].at = { x: 30, y: 0 }
  b.tracks = [{ a: { x: 0, y: 0 }, b: { x: 30, y: 0 }, w: 0.2, layer: 'F.Cu', net: vin }] as Board['tracks']; b.copperThickness = { 'F.Cu': 0.035, 'B.Cu': 0.035 }
  const j = judgeBench({ board: b, state: b.bench!, trials: [], load: 'typ' }), f = j.findings.find(x => x.id === 'copper:VIN'), row = j.copper.find(x => x.net === 'VIN'), fix = f?.fixes?.[0]
  ok(near(row?.cap, 0.746, 0.02) && !!f && f.state !== 'ok', `Bahn trägt ${row?.cap?.toFixed(3)} A (Handrechnung 0,746 A): ${f?.title}`)
  ok(fix?.change.kind === 'width' && near(fix.change.to, 1.1, 0.001) && fix.state === 'ok', `Vorschlag ${fix?.label}: ${fix?.before} → ${fix?.after}`)
  const t = { id: 'w', from: '0,2 mm', ...fix!.change } as Trial, w = judgeBench({ board: b, state: b.bench!, trials: [t], load: 'typ' })
  ok((w.widths.w?.[0]?.b ?? 0) >= 2 && !w.findings.some(x => x.id === 'copper:VIN' && /schmal/.test(x.title)), 'ausprobiert: Wirkung gerechnet, Befund „zu schmal“ weg')
  const k = keepTrials(b, [t]); ok(k.board.tracks[0].w === (t as { to: number }).to && b.tracks[0].w === 0.2 && /Regelprüfung/.test(k.notes[0]), '„behalten“ verbreitert die Bahn und nennt das Ergebnis der Regelprüfung')
  ok(copperRows(b, snapshot(b, buildBench(b, b.bench!)), ['VIN']).length === 1, 'einzelnes Netz rechenbar')
}
console.log('=== Eingebaute Fehler, die unbemerkt blieben')
{
  const rq = (b: Board, trials: Trial[] = []) => ({ board: b, state: b.bench ?? {}, trials, load: 'typ' as const }), run = (l: [string, string, string, string?][], bench: BenchState) => { const b = board(l, bench); return { b, r: runBench(rq(b)), j: judgeBench(rq(b)) } }
  // Verbraucher ohne Stromangabe hinter einer Entstördrossel: In der Rechnung fließen dort 0 A, bekannt ist der Strom aber nirgends
  const fe = run([['J1', 'Klemme', 'VIN GND'], ['D1', '1N4148W', 'A=VIN K=VREG', 'SOD-123'], ['U1', 'AMS1117-3.3', 'GND=GND VOUT=+3V3 VIN=VREG', 'SOT-223'], ['R1', '330', '+3V3 GND', 'R_0603_1608Metric'], ['L1', '10uH', '+3V3 VDDA'], ['U2', 'XYZ999', 'VDD=VDDA GND=GND OUT=SIG']], { sources: { VIN: 9 } })
  ok(fe.r.now.rails.every(x => x.state === 'unknown' && x.missing?.join() === 'U2') && fe.j.findings.some(x => x.id === 'missing' && x.refs?.includes('U2')) && !fe.j.findings.some(x => x.state === 'ok'), 'fehlender Strom hinter einer Drossel: Regler und Einspeisung nicht beurteilt, Baustein genannt')
  ok(fe.r.consumers.some(c => c.ref === 'U2' && c.net === 'VDDA' && c.from === 'fehlt'), 'und der Strom lässt sich dort eintragen')
  ok(fe.r.now.heat.filter(h => h.ref !== 'R1').every(h => h.state === 'unknown' && h.atLeast?.join() === 'U2') && fe.r.now.stress.find(x => x.ref === 'D1' && x.unit === 'A')?.state === 'unknown' && fe.r.now.parts.find(p => p.ref === 'U1')?.atLeast?.join() === 'U2', 'Erwärmung und Diodenstrom davor sind Mindestwerte, nie „in Ordnung“')
  ok(fe.r.now.heat.find(h => h.ref === 'R1')?.state === 'ok', 'der Widerstand an der festen Spannung bleibt beurteilt (33 mW an 0,1 W)')
  const given = runBench({ ...rq(fe.b), state: { ...fe.b.bench, loads: [{ net: 'VDDA', ref: 'U2', typ: 0.05 }] } })
  ok(near(given.now.rails.find(x => x.ref === 'U1')?.amps, 0.06, 1e-3) && !given.now.rails.some(x => x.missing), 'eingetragen: 10 + 50 mA am Regler, nichts fehlt mehr')
  // 24 V über 1 kΩ und 100 kΩ am Gate: 23,76 V, erlaubt sind beim AO3400A 12 V
  const g = run([['J1', 'Klemme', 'VIN GND'], ['R1', '1k', 'VIN G', 'R_0603_1608Metric'], ['R2', '100k', 'G GND', 'R_0603_1608Metric'], ['Q1', 'AO3400A', 'G=G S=GND D=D', 'SOT-23'], ['R3', '24k', 'VIN D', 'R_0603_1608Metric']], { sources: { VIN: 24 } }), fg = g.j.findings[0]
  ok(fg.id === 'stress:Q1:Spannung Gate–Source' && fg.state === 'error' && fg.limit === 'höchstens 12 V' && near(g.r.now.stress.find(x => /Gate/.test(x.what))?.value, 24 * 100 / 101, 0.02), `zu hohe Gate-Spannung steht als erster Befund: ${fg.title}`)
  const gx = run([['J1', 'Klemme', 'VIN GND'], ['Q1', '2N7002', 'G=VIN S=GND D=D', 'SOT-23'], ['R3', '24k', 'VIN D', 'R_0603_1608Metric']], { sources: { VIN: 24 } }).j.findings.find(x => /Gate/.test(x.title)), gy = run([['J1', 'Klemme', 'VIN GND'], ['Q1', '2N7002', 'G=VIN S=GND D=D', 'SOT-23'], ['R3', '24k', 'VIN D', 'R_0603_1608Metric']], { sources: { VIN: 10 } })
  ok(gx?.state === 'warn' && /Richtwert/.test(gx.from ?? '') && gy.j.findings.some(x => x.id === 'nolimit' && /Gate/.test(x.text)), 'ohne Datenblattwert: über 20 V gewarnt, darunter ausdrücklich nicht beurteilt')
  // Schottky-Diode 40 V sperrt 60 V
  const d = run([['J1', 'Klemme', 'VIN GND'], ['D1', '1N5819', 'K=VIN A=GND', 'SMA'], ['R1', '100k', 'VIN GND', 'R_1206_3216Metric']], { sources: { VIN: 60 } }).j.findings[0]
  ok(d.id === 'stress:D1:Sperrspannung' && d.state === 'error' && d.limit === 'höchstens 40 V', `Diode über ihrer Sperrspannung: ${d.title}`)
  ok(!run([['J1', 'Klemme', 'VIN GND'], ['R1', '1k', 'VIN Z', 'R_1206_3216Metric'], ['D1', 'BZX84C5V1', 'K=Z A=GND', 'SOT-23']], { sources: { VIN: 9 } }).r.now.stress.some(x => x.what === 'Sperrspannung'), 'Z-Diode im Durchbruch ist kein Fehler')
  // 0603: 0,1 W bis 70 °C, 0 W bei der Grenztemperatur. Bei 125 °C und 155 °C Grenze bleiben 0,1 · 30/85 = 35 mW; 7 V an 1 kΩ sind 49 mW
  const h = run([['J1', 'Klemme', 'VIN GND'], ['R1', '1k', 'VIN GND', 'R_0603_1608Metric']], { sources: { VIN: 7 }, ambient: 125 }).r.now.heat[0]
  ok(near(h.rated, 0.1 * 30 / 85, 1e-4) && h.state === 'error' && /125 °C/.test(h.why), `Widerstand in heißer Umgebung: ${h.why}`)
  // größere Bauform aus dem Vorschlag muss nach dem Einbau dieselbe Belastbarkeit haben
  const big = run([['J1', 'Klemme', 'VIN GND'], ['R1', '330', 'VIN GND', 'R_0603_1608Metric']], { sources: { VIN: 9 } }).j.findings.find(x => x.id === 'heat:R1')?.fixes, part = big?.find(x => x.change.kind === 'part')
  ok(!!part && /^R1 größer: 2010 mit 0,5 W/.test(part.label), `Vorschlag passt zur Belastbarkeit der Bauform: ${part?.label}`)
  ok(/von 27,3 mA auf/.test(big?.find(x => x.change.kind === 'value')?.note ?? ''), `anderer Wert nennt den geänderten Strom: ${big?.find(x => x.change.kind === 'value')?.note}`)
  // Gate an einem Treiber ohne Modell: 0 A im Transistor sind eine Folge der fehlenden Funktion, kein „in Ordnung“
  const dr = run([['J1', 'Klemme', 'VIN GND'], ['U9', 'XYZ999', 'OUT=G GND=GND'], ['R2', '100k', 'G GND', 'R_0603_1608Metric'], ['Q1', 'AO3400A', 'G=G S=GND D=D', 'SOT-23'], ['R3', '24k', 'VIN D', 'R_0603_1608Metric']], { sources: { VIN: 12 } }).r.now.stress.filter(x => x.ref === 'Q1')
  ok(dr.length === 3 && dr.every(x => x.state === 'unknown'), `Transistor am Treiber ohne Modell nicht beurteilt: ${dr.map(x => x.what + ' ' + x.state).join(', ')}`)
  // Schalter vor dem Regler offen: Es fehlt eine Angabe, die Schaltung selbst ist nicht falsch
  const sw = run([['J1', 'Klemme', 'VIN GND'], ['SW1', 'Schalter', 'VIN VS', 'SW_SPST'], ['U1', 'AMS1117-3.3', 'GND=GND VOUT=+3V3 VIN=VS', 'SOT-223'], ['R1', '330', '+3V3 GND', 'R_0603_1608Metric']], { sources: { VIN: 5 } }).j.findings
  ok(sw.some(x => x.id === 'unfed:U1:+3V3' && x.state === 'unknown') && !sw.some(x => x.state === 'error'), 'Regler ohne Eingangsspannung an einem offenen Netz: nicht beurteilt statt falscher Fehler')
  const no = run([['J1', 'Klemme', 'VIN GND'], ['U1', 'L7905CV', 'GND=GND IN=VIN OUT=-5V', 'TO-220-3_Vertical'], ['R1', '50', '-5V GND']], { sources: { VIN: -12 } }).j.findings
  ok(no[0].id === 'none' && /ist eingetragen/.test(no[0].text), `Einspeisung an einem Baustein ohne Modell: ${no[0].text}`)
  // Volllast darf nie unter dem typischen Strom liegen
  const l = withTrial({ loads: [{ net: 'A', typ: 0.1, max: 0.2 }] }, { id: 'x', from: '', kind: 'load', net: 'A', to: 0.5 }).loads![0]
  ok(l.typ === 0.5 && l.max === 0.5, 'Last über den alten Höchstwert gehoben: Volllast zieht mit')
}
console.log('=== Breitere Bahn neben fremdem Kupfer')
{
  const at = (y: number): Board => {
    const b = board([['J1', 'Klemme', 'VIN GND'], ['J2', 'Klemme', 'VIN GND'], ['R9', '100k', 'VIN SIG'], ['R8', '100k', 'SIG GND']], { sources: { VIN: 12 }, loads: [{ net: 'VIN', typ: 2 }] }), n = (x: string) => b.nets.indexOf(x)
    b.footprints.forEach((f, i) => { f.pads.forEach((p, k) => { p.at = { x: i === 1 ? 35 + k * 3 : 5 - k * 3, y: 10 * (i > 1 ? i : 1) }; p.size = { x: 0.5, y: 0.5 } }); f.at = f.pads[0].at })
    b.outline = [[{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 60 }, { x: 0, y: 60 }]] as unknown as Board['outline']; b.bbox = { minX: 0, minY: 0, maxX: 40, maxY: 60 }
    b.tracks = [{ a: { x: 5, y: 10 }, b: { x: 35, y: 10 }, w: 0.2, layer: 'F.Cu', net: n('VIN') }, { a: { x: 10, y: 10 + y }, b: { x: 30, y: 10 + y }, w: 0.2, layer: 'F.Cu', net: n('SIG') }] as Board['tracks']; b.copperThickness = { 'F.Cu': 0.035, 'B.Cu': 0.035 }; return b
  }, fix = (b: Board) => judgeBench({ board: b, state: b.bench!, trials: [], load: 'typ' }).findings.find(x => x.id === 'copper:VIN')?.fixes?.[0]
  // 1,1 mm statt 0,2 mm: Bei 0,5 mm Achsabstand liegen die Bahnen übereinander, bei 3 mm ist Platz
  const near5 = fix(at(0.5)), far = fix(at(3))
  ok(!!near5?.worse && /Regelprüfung/.test(near5.worse[0]) && !near5.note, `Nachbar im Weg: ${near5?.worse?.[0]}`)
  ok(!!far && !far.worse && /kein neuer Verstoß/.test(far.note ?? ''), `Platz genug: ${far?.note}`)
  const b = at(0.5), copy = JSON.stringify(b), k = keepTrials(b, [{ id: 'w', from: '', ...near5!.change } as Trial])
  ok(/Dadurch neu/.test(k.notes[0]) && JSON.stringify(b) === copy, '„behalten“ nennt den Verstoß, die alte Platine bleibt Zeichen für Zeichen gleich')
}
console.log('=== Regelschleifen und Firmware')
{
  const loop = (state: string, pm?: number) => loopFindings({ loops: [{ ref: 'U1', channel: 1, state, points: [], pm, note: 'n' }], basis: { method: '' } } as never)[0]
  ok(loop('schwingt', -5)?.state === 'error' && loop('knapp', 30)?.state === 'warn' && loop('stabil', 70) === undefined && loop('übersteuert')?.state === 'unknown', 'Verstärker: schwingt, knapp, stabil, nicht beurteilbar')
  const b = board([['U1', 'ESP32-WROOM-32', '3V3 GND']])
  ok(firmwareFindings(b)[0]?.state === 'unknown' && firmwareFindings(board([['R1', '1k', 'A GND']])).length === 0, 'Controller ohne Lauf: nicht geprüft; ohne Controller kein Eintrag')
  ok(firmwareFindings(b, { ran: { failed: 0, error: 'x is not defined', sketch: true, findings: [] } })[0]?.state === 'error' && firmwareFindings(b, { ran: { failed: 0, error: '', sketch: true, findings: [] } })[0]?.state === 'ok', 'Abbruch des Sketches ist ein Fehler, ein sauberer Lauf in Ordnung')
  ok(!firmwareFindings(b, { ran: { failed: 3, error: '', sketch: true, findings: [] } }).some(f => f.state === 'ok'), 'Lauf mit ungelösten Schritten ist nie in Ordnung')
}
console.log(failed ? `\n${failed} Tests fehlgeschlagen` : '\nAlle Tests bestanden'); process.exit(failed ? 1 : 0)
