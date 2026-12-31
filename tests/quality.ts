// Kennzahlen der Verlegung und Anordnung an selbst gebauten Platinen mit bekanntem Ergebnis:  npx tsx tests/quality.ts
import { placeMetrics } from '../src/core/quality/placeMetrics'
import { layoutQuality } from '../src/core/quality/quality'
import { pairRun, routeMetrics, type RouteMetrics } from '../src/core/quality/routeMetrics'
import { isSlowPair, isUsb2Pair, pairsOf } from '../src/core/quality/common'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { Mini } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number | null, b: number, t = 0.02) => a !== null && Math.abs(a - b) <= t
const two = (m: Mini, net: string, x0: number, y0: number, x1: number, y1: number, i: number) => m.part(`U${i}`, { x: x0, y: y0 }, [{ n: '1', x: 0, y: 0, net }]).part(`U${i + 1}`, { x: x1, y: y1 }, [{ n: '1', x: 0, y: 0, net }])

console.log('Weg, Knicke, Vias')
{
  const m = new Mini(); two(m, 'A', 5, 10, 25, 10, 1); m.track('A', [[5, 10], [25, 10]])
  const r = routeMetrics(m.board)
  ok(near(r.detour.value, 1) && r.bends.value === 0 && r.vias.value === 0 && r.padDiag.value === 0 && r.looseEnds.value === 0, 'gerade Bahn: kein Umweg, kein Knick, gerader Austritt, kein loses Ende')
  ok(r.pairCoupling.value === null && r.pairCoupling.ok === null && r.railOhm.value === null, 'ohne Paar und Versorgung: nicht gemessen statt „in Ordnung"')
  const u = new Mini(); two(u, 'A', 5, 10, 25, 10, 1); u.track('A', [[5, 10], [5, 20], [25, 20], [25, 10]])
  const q = routeMetrics(u.board)
  ok(near(q.detour.value, 2) && q.bends.value === 2 && q.detour.ok === false && /40 mm statt 20 mm/.test(q.detour.worst[0].text) && q.detour.worst[0].refs.join() === 'U1,U2', `Umweg 2,0 mit zwei Knicken, Stelle genannt (${q.detour.worst[0]?.text})`)
  const v = new Mini(); two(v, 'A', 5, 10, 25, 10, 1); v.track('A', [[5, 10], [10, 10]]).via('A', 10, 10).track('A', [[10, 10], [20, 10]], 0.2, 'B.Cu').via('A', 20, 10).track('A', [[20, 10], [25, 10]])
  const w = routeMetrics(v.board); ok(w.vias.value === 2 && near(w.detour.value, 1) && w.looseEnds.value === 0, 'Lagenwechsel: 2 Vias, Weg über beide Lagen gefunden')
  const t = new Mini(); two(t, 'A', 5, 10, 25, 10, 1); t.part('U3', { x: 15, y: 20 }, [{ n: '1', x: 0, y: 0, net: 'A' }]).track('A', [[5, 10], [25, 10]]).track('A', [[15, 20], [15, 10]])
  ok(routeMetrics(t.board).looseEnds.value === 0 && routeMetrics(t.board).measured === 2 && near(routeMetrics(t.board).detour90.value, 1.41, 0.05), 'Abzweig mitten auf einer Bahn: verbunden, kein loses Ende')
}
console.log('Pad-Austritt, Bündel, zwischen Pads, unter Bausteinen')
{
  const m = new Mini(); m.part('U1', { x: 5, y: 10 }, [{ n: '1', x: 0, y: 0, w: 2, h: 0.6, net: 'A' }, { n: '2', x: 0, y: 5, w: 2, h: 0.6, net: 'B' }]).part('U2', { x: 25, y: 10 }, [{ n: '1', x: 0, y: 0, w: 2, h: 0.6, net: 'A' }, { n: '2', x: 0, y: 5, w: 2, h: 0.6, net: 'B' }])
  m.track('A', [[5, 10], [25, 10]]).track('B', [[5, 15], [7, 17], [23, 17], [25, 15]])
  const r = routeMetrics(m.board)
  ok(r.padDiag.value === 50 && r.padSide.value === 50, `zwei von vier Austritten schräg an der langen Seite (${r.padDiag.value} %, ${r.padSide.value} %)`)
  const b = new Mini(); for (let i = 0; i < 3; i++) two(b, 'D' + i, 5, 10 + i * 0.5, 25, 10 + i * 0.5, 1 + 2 * i).track('D' + i, [[5, 10 + i * 0.5], [25, 10 + i * 0.5]])
  ok(near(routeMetrics(b.board).bundle.value, 100, 1), 'drei Bahnen nebeneinander: voll gebündelt')
  const z = new Mini(); two(z, 'A', 5, 10, 25, 10, 1); z.two('R1', 15, 10, 'X', 'Y', { up: true, dx: 1.2 }).track('A', [[5, 10], [25, 10]])
  const q = routeMetrics(z.board); ok(q.between.worst.length === 1 && q.between.worst[0].refs[0] === 'R1' && q.between.ok === false, 'Bahn zwischen den Pads von R1 gemeldet')
  // breite Bahnen und große Teile dicht an einer Zellgrenze des Suchrasters (2 mm)
  const w = new Mini(); for (let i = 0; i < 2; i++) two(w, 'P' + i, 5, 11.95 + i * 5.1, 45, 11.95 + i * 5.1, 1 + 2 * i).track('P' + i, [[5, 11.95 + i * 5.1], [45, 11.95 + i * 5.1]], 1.5)
  ok(near(routeMetrics(w.board).bundle.value, 100, 1), `zwei 1,5-mm-Bahnen mit 3,6 mm Lücke: gebündelt (${routeMetrics(w.board).bundle.value} %)`)
  const big = new Mini(); two(big, 'A', 5, 12, 25, 12, 1); big.two('R1', 15, 9.95, 'X', 'Y', { up: true, dx: 2.4 }).track('A', [[5, 12], [25, 12]])
  ok(routeMetrics(big.board).between.worst.length === 1, 'Bahn nahe an einem Pad eines großen zweipoligen Teils: gemeldet')
  const pins = Array.from({ length: 16 }, (_, i) => ({ n: String(i + 1), x: i < 8 ? -4 : 4, y: (i % 8) * 1.27 - 4.4, w: 1.5, h: 0.6, net: 'P' + i }))
  const g = new Mini(); g.part('U9', { x: 15, y: 12 }, pins); two(g, 'A', 15, 2, 15, 25, 1); g.track('A', [[15, 2], [15, 25]])
  const u = routeMetrics(g.board); ok(near(u.under.value, 100 * 7.3 / 23, 2) && u.under.worst[0].refs[0] === 'U9', `Bahn unter U9: ${u.under.value} % der Länge`)
}
{
  // dieselbe Bahn über die Padkante, einmal an einem Signal, einmal an der Masse mit Fläche: Im Nenner stehen nur die Signalverbindungen
  const messy = (net: string) => {
    const m = new Mini(40, 40), big = [{ n: '1', x: 0, y: 0, w: 2.3, h: 4.5, net }], small = [{ n: '1', x: 0, y: 0, w: 1, h: 1, net }]
    m.part('BT1', { x: 10, y: 30 }, big).part('U1', { x: 20, y: 10 }, small); two(m, 'A', 30, 5, 30, 35, 5); m.track('A', [[30, 5], [30, 35]]).track(net, [[10, 30], [10.6, 30], [11.15, 29.45], [11.15, 18.85], [20, 10]])
    const b = m.board, n = b.nets.indexOf(net), zone = { layer: 'B.Cu', net: n, polys: [[{ x: 1, y: 1 }, { x: 39, y: 1 }, { x: 39, y: 39 }, { x: 1, y: 39 }]], filled: true }
    return routeMetrics(net === 'GND' ? { ...b, zones: [...b.zones, zone] } : b).untidy
  }
  const s = messy('S'), g = messy('GND')
  ok(s.value === 50 && s.worst.length === 1 && g.value === 0 && g.worst.length === 1, `unsaubere Stelle am Signal zählt (${s.value} je 100), an der Massefläche wird sie nur genannt (${g.value})`)
}
console.log('Paare, Versorgung, lose Enden')
{
  const pair = (gap: number, dm = 'USB_DM') => { const m = new Mini(); two(m, 'USB_DP', 5, 10, 25, 10, 1); two(m, dm, 5, 10 + gap, 25, 10 + gap, 3); return m.track('USB_DP', [[5, 10], [25, 10]]).track(dm, [[5, 10 + gap], [25, 10 + gap]]).board }
  const a = routeMetrics(pair(0.4)), b = routeMetrics(pair(5)), c = routeMetrics(pair(5, 'USB_DN'))
  ok(near(a.pairCoupling.value, 1, 0.05) && a.pairs[0].listed === false, 'enges USB-Paar ohne Eintrag in den Regeln: gekoppelt')
  ok(b.pairCoupling.value === 0 && b.pairCoupling.ok === false && c.pairCoupling.value === 0, 'getrennt geführtes Paar erkannt (auch DP/DN)')
  const arms = (lib: string, ref: string) => { const m = new Mini(); two(m, 'RS485_A', 5, 10, 25, 10, 1); two(m, 'RS485_B', 5, 16, 25, 16, 3); m.track('RS485_A', [[5, 10], [25, 10]]).track('RS485_B', [[5, 16], [25, 16]]); for (const [i, n, y] of [[1, 'RS485_A', 10], [2, 'RS485_B', 16]] as const) m.part(ref + i, { x: 15, y }, [{ n: '1', x: 0, y: 0, net: n }, { n: '2', x: 3, y: 0, net: 'GND' }], { lib }); return routeMetrics(m.board).pairs[0] }
  ok(!arms('Diode_SMD:D_SMA', 'D').apart && !arms('Diode_SMD:D_SMB', 'TVS').apart && !!arms('Connector_Coaxial:SMA_Amphenol_EdgeMount', 'J').apart, 'je eine Schutzdiode im SMA-Gehäuse macht aus dem Paar keine zwei Koaxleitungen, je eine SMA-Buchse schon')
  const coax = (more: number, names = ['TD_P', 'TD_N'], lib = 'Connector_Coaxial:SMA_Amphenol_EdgeMount') => { const m = new Mini(80, 50); names.forEach((n, i) => { const y = 10 + 15 * i, d = i ? more / 2 : 0; m.part('U' + (i + 1), { x: 10, y }, [{ n: '1', x: 0, y: 0, net: n }]).part('J' + (i + 1), { x: 50, y }, [{ n: '1', x: 0, y: 0, net: n }, { n: '2', x: 3, y: 0, net: 'GND' }], { lib }).track(n, d ? [[10, y], [20, y], [20, y + d], [30, y + d], [30, y], [50, y]] : [[10, y], [50, y]]) }); return layoutQuality(m.board).parts.find(p => p.key === 'pairs')! }
  const even = coax(0), odd = coax(10), slow = coax(0, ['CANH', 'CANL'], 'T:J')
  ok(even.score! >= 95 && odd.score !== null && odd.score < 80 && /Läng/.test(odd.detail) && slow.score === null && /nur langsame Paare/.test(slow.detail), `schnelles Paar über zwei Koaxbuchsen: Länge und Vias zählen (gleich ${even.score}, 10 mm verschieden ${odd.score}: ${odd.detail}); CAN allein bleibt ohne Note`)
  const l = new Mini(); two(l, 'LOAD1_P', 5, 10, 25, 10, 1); two(l, 'LOAD1_N', 5, 15, 25, 15, 3); two(l, 'CANH', 5, 20, 25, 20, 5); two(l, 'CANL', 5, 25, 25, 25, 7)
  ok(pairsOf(l.board).map(p => p.pair.name).join() === 'CAN', 'Lastausgang P/N ist kein Paar, CAN ist eines')
  const rail = (w: number) => { const m = new Mini(); two(m, '+3V3', 5, 10, 45, 10, 1); return m.track('+3V3', [[5, 10], [45, 10]], w).board }
  const t = routeMetrics(rail(0.2)), k = routeMetrics(rail(1))
  ok(near(t.railOhm.value, 0.0172 * 40 / (0.2 * 0.035), 1) && t.railOhm.ok === false && t.railThin.value === 100, `dünne 3,3-V-Bahn: ${t.railOhm.value} mΩ gerechnet`)
  ok(near(k.railOhm.value, 0.0172 * 40 / 0.035, 1) && k.railOhm.ok === true && k.railThin.value === 0, `breite Bahn: ${k.railOhm.value} mΩ`)
  const e = new Mini(); two(e, 'A', 5, 10, 25, 10, 1); e.track('A', [[5, 10], [25, 10]]).track('A', [[15, 10], [15, 18]]).via('A', 15, 10)
  const x = routeMetrics(e.board).looseEnds; ok(x.value === 2 && x.worst.some(s => s.at.y === 18) && x.worst.some(s => /Via/.test(s.text)), 'loses Bahnende und nutzloses Via gefunden')
  e.zone('A', 'F.Cu', 10, 15, 20, 20); const e2 = { ...e.board, zones: [...e.board.zones] }; ok(routeMetrics(e2).looseEnds.value === 1, 'Ende in der eigenen Fläche zählt nicht')
  const s = new Mini(); two(s, 'A', 5, 10, 25, 10, 1); s.track('A', [[5, 10], [25, 10]]).track('A', [[10, 10], [10, 15], [20, 15], [20, 10]]); const ring = routeMetrics(s.board).loops
  ok(ring.value === 1 && near(ring.worst[0].value, 50, 0.5), 'Schleife mit 50 mm² erkannt')
}
console.log('Anordnung')
{
  const mk = (cx: number) => { const m = new Mini(40, 30); m.part('U1', { x: 20, y: 15 }, [{ n: '1', x: -3, y: 0, net: '+3V3' }, { n: '2', x: 3, y: 0, net: 'GND' }, { n: '3', x: 0, y: 3, net: 'SIG' }, { n: '4', x: 0, y: -3 }, { n: '5', x: 3, y: 3, net: 'GND' }], { value: 'ESP32-C3-WROOM', body: [8, 8] }); return m.two('C1', cx, 15, 'GND', '+3V3', { value: '100nF' }) }
  const a = placeMetrics(mk(15.4).board), b = placeMetrics(mk(5).board)
  ok(near(a.decap.value, 0) && a.decaps[0].cap === 'C1' && a.decap.ok === true, `Kondensator am Modul: ${a.decap.value} mm`)
  ok(near(b.decap.value, 10.4, 0.05) && b.decap.ok === false && b.decap.worst[0].refs.join() === 'C1,U1', `entfernter Kondensator auch am Modul gemeldet (${b.decap.worst[0].text})`)
  const m = mk(15.4); m.two('D9', 30, 5, 'GND', 'BUS', { value: 'SMAJ24CA' }).part('J1', { x: 4, y: 5 }, [{ n: '1', x: 0, y: 0, net: 'BUS' }, { n: '2', x: 0, y: 3, net: 'GND' }], { lib: 'Connector:Klemme', body: [6, 6] })
  const p = placeMetrics(m.board); ok(p.protect.ok === false && p.protect.worst[0].refs.join() === 'D9,J1' && p.edge.value === 100, `Schutz weit vom Stecker (${p.protect.value} mm), Stecker an der Kante`)
  ok(b.empty.value! > 20 && b.holes.value === 0 && b.labels.ok === false, `leere Fläche ${b.empty.value} %, keine Löcher, kein Text`)
  // Kreuzform 40 × 40 mm mit 10 mm breiten Armen: die leeren Ecken gehören nicht zur Platine, der Stecker am Mittelteil sitzt an der Kante
  const pts = (l: number[][]) => l.map(([x, y]) => ({ x, y })), cross = pts([[15, 0], [25, 0], [25, 15], [40, 15], [40, 25], [25, 25], [25, 40], [15, 40], [15, 25], [0, 25], [0, 15], [15, 15]]), broad = pts([[10, 0], [30, 0], [30, 10], [40, 10], [40, 30], [30, 30], [30, 40], [10, 40], [10, 30], [0, 30], [0, 10], [10, 10]])
  const arms = (y: number, free: boolean, outline = cross) => { const k = new Mini(40, 40); k.part('J1', { x: 20, y }, [{ n: '1', x: -1, y: 0, net: 'BUS' }, { n: '2', x: 1, y: 0, net: 'GND' }], { lib: 'Connector:Klemme', body: [6, 4] }); two(k, 'A', 5, 20, 35, 20, 1); return placeMetrics(free ? { ...k.board, outline: [outline] } : k.board) }
  ok(arms(37.5, true).edge.value === 100 && arms(20, true, broad).edge.value === 0, 'Umriss mit Armen: Abstand zur wirklichen Kante')
  ok(arms(37.5, true).empty.value! > 35 && arms(37.5, true).empty.value! <= 58, `leeres Rechteck nur auf der Platine (${arms(37.5, true).empty.value} % von 700 mm²)`)
  const x = new Mini(); two(x, 'A', 5, 5, 25, 25, 1); two(x, 'B', 25, 5, 5, 25, 3); ok(placeMetrics(x.board).crossings.value === 0.5, 'zwei gekreuzte Luftlinien: 0,5 je Verbindung')
}
console.log('Strompfad, Beschriftung, Paare nach Länge')
{
  const relay = (dy: number, lab = false) => { const m = new Mini(60, 40); m.part('Q1', { x: 30, y: 20 }, [{ n: '1', x: -1, y: 1, net: 'GATE' }, { n: '2', x: 1, y: 1, net: 'GND' }, { n: '3', x: 0, y: -1, net: 'LAST' }]).two('D1', 30, 17 - dy, 'LAST', '+24V', { value: 'SS54' }).part('J1', { x: 50, y: 20 }, [{ n: '1', x: 0, y: 0, net: 'LAST' }, { n: '2', x: 0, y: 5, net: '+24V' }, { n: '3', x: 0, y: 10, net: 'GND' }], { lib: 'Connector:Klemme', body: [8, 14], thru: 1.2 }); if (lab) m.board.texts.push({ text: '24V', at: { x: 50, y: 11 }, layer: 'F.SilkS', size: 1, thickness: 0.15, rot: 0, justify: 'center' } as never); return placeMetrics({ ...m.board }) }
  ok(relay(0).flyback.ok === true && relay(10).flyback.ok === false && relay(10).flyback.worst[0].refs.join() === 'D1,Q1', `Freilaufdiode: ${relay(0).flyback.value} mm gut, ${relay(10).flyback.value} mm gemeldet`)
  ok(relay(0).powerIn.ok === false && /J1.*24V/.test(relay(0).powerIn.worst[0].text), `Versorgungsstecker weit weg: ${relay(0).powerIn.worst[0]?.text}`)
  const bus = new Mini(60, 40); bus.part('J1', { x: 50, y: 20 }, [{ n: '1', x: 0, y: 0, net: 'GND' }, { n: '2', x: 0, y: 2.5, net: '+3V3' }, { n: '3', x: 0, y: 5, net: 'SDA' }], { lib: 'Connector:Klemme', body: [6, 6] }).two('C1', 10, 20, '+3V3', 'GND')
  ok(placeMetrics(bus.board).powerIn.worst.length === 0, 'Anschluss für Display oder Fühler ist kein Versorgungseingang')
  ok(relay(0).conLabels.value === 0 && relay(0, true).conLabels.value === 100, 'Stecker ohne und mit Text im Druck')
  const reg = new Mini(); reg.part('U1', { x: 20, y: 20 }, [{ n: '1', x: -2.3, y: 3, net: 'GND' }, { n: '2', x: 0, y: 3, net: 'V' }, { n: '3', x: 2.3, y: 3, net: 'W' }, { n: '4', x: 0, y: -3, net: 'V' }]); two(reg, 'S', 5, 20, 35, 20, 2); reg.track('S', [[5, 20], [35, 20]]); const up = routeMetrics(reg.board)
  ok(near(up.underPower.value, 4.6, 0.3) && up.underPower.ok === false && up.underPower.worst[0].refs.join() === 'U1', `Bahn quer unter dem Regler: ${up.underPower.worst[0]?.text}`)
  const run = (len: number, coupled: number, p = 'USB_DP') => pairRun({ p, lenP: len, lenN: len, coupled })
  ok(run(12, 0.16) > 0.5 && run(12, 0.16) < 0.8 && run(5, 0) > 0.9 && run(60, 0.8) === 1, 'USB kurz und halb gekoppelt: mittel; sehr kurz oder lang und gekoppelt: gut')
  ok(pairRun({ p: 'USB_DP', lenP: 14, lenN: 14, coupled: 0.2, given: 3.3 }) > run(14, 0.2) + 0.08 && pairRun({ p: 'USB_DP', lenP: 40, lenN: 40, coupled: 0, given: 3.3 }) === 0, 'Strecke im Schutzbaustein und zwischen doppelten Kontakten zählt nicht als Führungsfehler')
  ok(run(10, 0.02) <= 0.5 && run(24, 0.44) > 0.8 - 0.2, 'USB 10 mm lang, aber getrennt geführt: höchstens halbe Note')
  ok(run(23, 0) === 0 && run(28.7, 0.06) < 0.05 && run(56, 0.03) === 0, 'über 20 mm getrenntes USB-Paar: schlecht')
  ok(run(12, 0.1, 'HDMI_D0_P') < 0.2 && isSlowPair('RS485_A') && !isSlowPair('USB_DP') && isUsb2Pair('MCU/USB_D+') && !isUsb2Pair('USBSS_TX1_P') && !isUsb2Pair('HDMI_D0_P'), 'schnellere Paare zählen weiter nach Anteil, RS-485 ist wie CAN langsam')
}
console.log('Beispielplatine')
{
  const b = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb(false))); let t = performance.now(); const r = routeMetrics(b); const a = performance.now() - t; t = performance.now(); placeMetrics(b); const p = performance.now() - t
  ok(a < 300 && p < 300, `${b.footprints.length} Teile: Verlegung ${a.toFixed(0)} ms, Anordnung ${p.toFixed(0)} ms`)
  ok(routeMetrics(b) === r, 'dieselbe Platine wird nur einmal gerechnet')
  const all = Object.values(r).filter(x => x && typeof x === 'object' && 'worst' in x) as RouteMetrics['detour'][]
  ok(all.every(m => m.worst.every(s => Number.isFinite(s.at.x) && s.text.length > 5)) && all.length === 23, `${all.length} Kennzahlen, jede Stelle mit Ort und Text`)
}
if (failed) { console.log(`${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('Alles in Ordnung')
