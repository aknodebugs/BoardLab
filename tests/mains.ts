// Netzspannung: Kriech- und Luftstrecken (IEC 60664-1, 250 V, VG 2, FR4) in der Regelprüfung
//   npx tsx tests/mains.ts [datei.PcbDoc]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { runDrc, mainsChecks } from '../src/core/drc'
import { mainsClosest, mainsOf } from '../src/core/safety/mains'
import { GND_RE, mainsName } from '../src/core/netNames'
import { railVoltage } from '../src/core/parts/resolve'
import { rulesOf } from '../src/core/rules'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

/** L/N-Pads links, Kleinspannung (+5V) rechts im Abstand gap; optional ein Frässchlitz dazwischen. */
const pcb = (gap: number, slot = false, ln = 6) => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "L") (net 2 "N") (net 3 "+5V")
  (footprint "T:P" (layer "F.Cu") (at 10 10) (property "Reference" "J1") (property "Value" "AC") (attr smd)
    (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu") (net 1 "L")))
  (footprint "T:P" (layer "F.Cu") (at 10 ${10 + ln}) (property "Reference" "J3") (property "Value" "AC") (attr smd)
    (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu") (net 2 "N")))
  (footprint "T:P" (layer "F.Cu") (at ${11 + gap + 1} 10) (property "Reference" "J2") (property "Value" "DC") (attr smd)
    (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu") (net 3 "+5V")))
  ${slot ? `(gr_rect (start ${11 + gap / 2 - 0.6} 5) (end ${11 + gap / 2 + 0.6} 20) (stroke (width 0.05) (type default)) (fill none) (layer "Edge.Cuts"))` : ''}
  (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
const load = (t: string) => importBoard('m.kicad_pcb', new TextEncoder().encode(t))
const mains = (gap: number, slot = false, ln = 6) => mainsChecks(load(pcb(gap, slot, ln)))

console.log('Netzspannung ↔ Kleinspannung')
const a = mains(1.5).filter(v => /L ↔ \+5V/.test(v.text))
ok(a.length === 1 && a[0].severity === 'error' && /Basisisolierung/.test(a[0].text), '1,5 mm Kriechstrecke: Fehler – ' + (a[0]?.text ?? '–'))
const b = mains(3.5)
ok(b.length === 1 && b[0].severity === 'warn' && /verstärkte/.test(b[0].text), '3,5 mm: Hinweis auf verstärkte Isolierung')
ok(mains(6).length === 0, '6 mm: in Ordnung')
const unk = mainsChecks(load(pcb(1.5).replace(/"\+5V"/g, '"HV_DC"')))
ok(unk.length > 0 && unk.every(v => v.severity === 'warn') && /Gleichrichter/.test(unk[0].text), 'unklares Netz (HV_DC) nur als Hinweis')
const c = mains(2.0, true).filter(v => /\+5V/.test(v.text) && /L ↔/.test(v.text))
ok(c.length === 1 && c[0].severity === 'warn' && /Schlitz/.test(c[0].text), '2 mm mit 1,2-mm-Schlitz: als Luftstrecke gerechnet, nur Hinweis – ' + (c[0]?.text ?? '–'))
ok(mains(1.2, true).some(v => v.severity === 'error'), '1,2 mm mit Schlitz: trotzdem zu wenig Luftstrecke')

console.log('Zwischen L und N')
const d = mains(8, false, 3.5)
ok(d.length === 1 && d[0].severity === 'warn' && /L ↔ N/.test(d[0].text), 'L–N 1,5 mm: Hinweis – ' + (d[0]?.text ?? '–'))
ok(mains(8, false, 6).length === 0, 'L–N 4 mm: in Ordnung')

/** Zwei SMD-Pads mit freien Netzen, dazu beliebige weitere Kanten und Bauteile */
interface P { ref: string; x: number; y: number; net: string; w?: number; h?: number; side?: 'F' | 'B' }
const plate = (pads: P[], extra = '', nets: string[] = []) => {
  const names = [...new Set([...pads.map(p => p.net), ...nets])], n = (s: string) => names.indexOf(s) + 1
  return load(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") ${names.map((s, i) => `(net ${i + 1} "${s}")`).join(' ')}
  ${pads.map(p => `(footprint "T:P" (layer "${p.side ?? 'F'}.Cu") (at ${p.x} ${p.y}) (property "Reference" "${p.ref}") (property "Value" "X") (attr smd)
    (pad "1" smd rect (at 0 0) (size ${p.w ?? 2} ${p.h ?? 2}) (layers "${p.side ?? 'F'}.Cu") (net ${n(p.net)} "${p.net}")))`).join('\n')}
  ${extra.replace(/\{(.+?)\}/g, (_, s: string) => `(net ${n(s)} "${s}")`)}
  (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`)
}
const cut = (pts: [number, number][]) => pts.map((p, i) => { const q = pts[(i + 1) % pts.length]; return `(gr_line (start ${p[0]} ${p[1]}) (end ${q[0]} ${q[1]}) (stroke (width 0.05) (type default)) (layer "Edge.Cuts"))` }).join('\n')
const box = (x0: number, y0: number, x1: number, y1: number) => cut([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])
const hot = (x: number, y: number): P => ({ ref: 'J1', x, y, net: 'AC_L' }), low = (x: number, y: number, o: Partial<P> = {}): P => ({ ref: 'J2', x, y, net: '+5V', ...o })
const only = (v: ReturnType<typeof mainsChecks>) => v.length === 1 ? v[0] : undefined
const near = (a: number | undefined, b: number, tol = 0.02) => a !== undefined && Math.abs(a - b) <= tol

console.log('Kriechwege um Schlitze')
{
  // Pads 2 × 2 mm, Lücke 2 mm (x 11…13), Schlitz 1,2 mm breit nur 0,1 mm länger als die Pads
  const short = only(mainsChecks(plate([hot(10, 10), low(14, 10)], box(11.4, 8.9, 12.6, 11.1))))
  const around = 2 * Math.hypot(0.4, 0.1) + 1.2
  ok(short?.severity === 'error' && near(short.value, around) && /Kriechstrecke um den Schlitz/.test(short.text), `kurzer Schlitz: Weg um sein Ende (${short?.value?.toFixed(2)} statt ${around.toFixed(2)} mm) – Fehler`)
  const thin = only(mainsChecks(plate([hot(10, 10), low(14, 10)], box(11.6, 4, 12.4, 26))))
  ok(thin?.severity === 'error' && near(thin.value, 2), '0,8 mm schmaler Schlitz zählt nicht: 2 mm Kriechstrecke')
  // schräger Schlitz: das Hüllrechteck deckt beide Pads ab, der Weg ist trotzdem gerade frei
  const diag = only(mainsChecks(plate([hot(10, 10), low(14, 10)], cut([[4, 14], [5, 13.2], [20, 24], [19, 25]]))))
  ok(diag?.severity === 'error' && near(diag.value, 2), 'schräger Schlitz daneben: hilft nicht')
  const across = mainsChecks(plate([hot(10, 10), low(14, 10)], cut([[8.4, 16], [15.0, 3.0], [16.1, 3.5], [9.5, 16.5]].map(([x, y]) => [x, y] as [number, number]))))
  ok(across.length === 1 && across[0].severity === 'warn' && /über den Schlitz/.test(across[0].text), 'schräger Schlitz zwischen den Pads: Luftstrecke zählt')
  // gefräster Schlitz als unbeschichtetes Langloch im Bauteil
  const slot = (len: number) => `(footprint "T:Slot" (layer "F.Cu") (at 12 10) (property "Reference" "H1") (property "Value" "") (pad "" np_thru_hole oval (at 0 0) (size 1.2 ${len}) (drill oval 1.2 ${len}) (layers "*.Cu" "*.Mask")))`
  const mill = only(mainsChecks(plate([hot(10, 10), low(14, 10)], slot(14))))
  ok(mill?.severity === 'warn' && /über den Schlitz/.test(mill.text), 'Langloch im Bauteil wirkt wie ein Frässchlitz')
}

console.log('Überdeckte und doppelte Fräsungen')
{
  const two = [hot(10, 10), low(14, 10)], v = (extra: string) => mainsChecks(plate(two, extra)), S = box(11.4, 8.9, 12.6, 11.1), one = v(S)[0].value!
  ok(near(v(S + S)[0].value, one), `doppelt gezeichneter Schlitz wirkt wie einer (${v(S + S)[0].value!.toFixed(2)} mm)`)
  // direkt auf der Platine, ohne den Umweg über den Import: Kopie des Schlitzes als zweiter Ausschnitt
  const raw = plate(two, S), dup = { ...raw, outline: [...raw.outline, raw.outline[1].slice().reverse()] }; ok(near(mainsChecks(dup)[0].value, one), 'auch wenn der Umriss ihn zweimal enthält')
  // zwei Schlitze über Kreuz: der senkrechte 1,2 × 12 mm trennt, der waagrechte 6 × 1,2 mm hebt die Mitte nicht auf
  const x = v(box(11.4, 4, 12.6, 16) + box(9.2 + 2, 13, 15, 14.2)), y = v(box(11.4, 4, 12.6, 16))
  ok(x.length === y.length && x.every((q, i) => q.severity === y[i].severity && near(q.value, y[i].value!)) && /über den Schlitz/.test(x[0].text), 'gekreuzte Schlitze: gemeinsame Öffnung, kein Steg in der Mitte')
  // zwei Schlitze à 0,7 mm, die sich zu 1,2 mm Breite ergänzen
  const w = only(v(box(11.4, 4, 12.1, 16) + box(11.9, 4, 12.6, 16))); ok(w?.severity === 'warn' && /über den Schlitz/.test(w.text), 'zwei schmale Schlitze nebeneinander zählen als ein breiter')
  // Bohrung Ø 1,8 mm mittig zwischen 0,6 mm schmalen Pads: von der Pad-Ecke (−1 | 0,3) tangential an den Kreis, um ihn herum und zurück.
  // Abstand zur Mitte √1,09, Tangente √(1,09 − 0,81), Bogen 0,9 · 2 · (90° − atan(0,3) − acos(0,9 / √1,09))
  const drill = (yy: number, d: number, n: number) => `(footprint "T:H" (layer "F.Cu") (at 12 ${yy}) (property "Reference" "H${n}") (property "Value" "") (pad "" np_thru_hole circle (at 0 0) (size ${d} ${d}) (drill ${d}) (layers "*.Cu" "*.Mask")))`
  const flat = [{ ...hot(10, 10), h: 0.6 }, { ...low(14, 10), h: 0.6 }], single = mainsChecks(plate(flat, drill(10, 1.8, 1)))[0], want = 2 * Math.sqrt(1.09 - 0.81) + 1.8 * (Math.PI / 2 - Math.atan(0.3) - Math.acos(0.9 / Math.sqrt(1.09)))
  ok(single?.severity === 'error' && near(single.value, want), `Bohrung Ø 1,8 mm zwischen den Pads: Weg um sie herum ${single?.value?.toFixed(3)} mm, von Hand ${want.toFixed(3)} mm`)
  const small = only(v(drill(10, 0.8, 1))); ok(near(small?.value, 2), 'Bohrung Ø 0,8 mm unterbricht den Weg nicht')
  const none = plate(flat, drill(10, 1.8, 1)); none.outline = []; ok(near(mainsChecks(none).find(q => !/kante/.test(q.text))?.value, single!.value!), 'Platine ohne Umriss: Bohrungen zählen trotzdem')
}

console.log('Vias, die nicht durchgehen, und Hülsen ohne Ring')
{
  const four = (vias: string, extra = '') => load(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (1 "In1.Cu" signal) (2 "In2.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "AC_L") (net 2 "+5V") ${vias} ${extra} (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`)
  const via = (x: number, net: string, from = 'F.Cu', to = 'B.Cu', y = 10) => `(via ${from === 'F.Cu' && to === 'B.Cu' ? '' : 'blind '}(at ${x} ${y}) (size 0.8) (drill 0.4) (layers "${from}" "${to}") (net ${net}))`
  const seg = (layer: string, x0: number, x1: number, y = 10) => `(segment (start ${x0} ${y}) (end ${x1} ${y}) (width 0.4) (layer "${layer}") (net 2))`
  const thru = mainsChecks(four(via(10, '1') + via(12, '2'))), pair = (b: ReturnType<typeof four>) => mainsChecks(b).filter(v => !/kante/.test(v.text))
  ok(thru.some(v => near(v.value, 1.2)), 'zwei durchgehende Vias 1,2 mm auseinander: Meldung')
  const a = pair(four(via(10, '1', 'F.Cu', 'In1.Cu') + via(12, '2', 'In2.Cu', 'B.Cu'))); ok(a.length === 0, 'Sackloch-Vias auf verschiedenen Lagen liegen nicht nebeneinander')
  const c = pair(four(via(10, '1', 'F.Cu', 'In1.Cu') + seg('In1.Cu', 12, 20))); ok(c.length === 1 && c[0].layer === 'In1.Cu' && near(c[0].value, 1.4), 'auf der Lage, bis zu der das Via reicht, wird gemessen')
  ok(pair(four(via(10, '1', 'F.Cu', 'In1.Cu') + seg('B.Cu', 12, 20))).length === 0 && pair(four(via(10, '1') + seg('B.Cu', 12, 20))).length === 1, 'darunter nicht, beim durchgehenden schon')
  // ohne Ring zählt die Hülse: 0,2 statt 0,4 mm Halbmesser
  const b0 = four(via(10, '1') + seg('In1.Cu', 12, 20)), b1 = { ...b0, vias: b0.vias.map(v => ({ ...v, bare: ['In1.Cu'] })) }
  ok(near(pair(b0)[0].value, 1.4) && near(pair(b1)[0].value, 1.6) && mainsClosest(b1)!.gap > 1.59, 'Innenlage ohne Ring: gemessen wird bis zur Hülse')
  // Kante: Sackloch-Via oben L, unten +5V – nur Kupfer auf den Außenlagen kriecht um die Kante
  const edge = (from: string, to: string) => mainsChecks(four(via(1, '1', from, to) + seg('B.Cu', 1, 5, 20) + seg('B.Cu', 1, 1.2, 10))).filter(v => /kante/.test(v.text)).length
  ok(edge('F.Cu', 'In1.Cu') === 1 && edge('In1.Cu', 'In2.Cu') === 0, 'über die Kante zählt nur ein Via, das an die Oberfläche reicht')
}

console.log('Über die Platinenkante')
{
  // oben L 0,3 mm vor der Kante, unten +5V 0,3 mm vor der Kante: 0,3 + 1,6 + 0,3 = 2,2 mm
  const wrap = mainsChecks(plate([hot(1.3, 10), low(1.3, 10, { side: 'B' })]))
  ok(wrap.length === 1 && wrap[0].severity === 'error' && near(wrap[0].value, 2.2) && /Platinenkante/.test(wrap[0].text), `oben/unten an derselben Kante: ${wrap[0]?.value?.toFixed(2)} mm`)
  ok(mainsChecks(plate([hot(6, 10), low(6, 10, { side: 'B' })])).length === 0, 'mitten auf der Platine übereinander: getrennt durch FR4, keine Meldung')
  const slotWrap = mainsChecks(plate([hot(10, 10), low(10, 10, { side: 'B' })], box(11.2, 4, 12.4, 16)))
  ok(slotWrap.some(v => near(v.value, 2.0) && /Platinenkante/.test(v.text)), 'durch einen Schlitz auf die andere Seite')
}

console.log('Leiter und Schutzleiter')
{
  const ph = only(mainsChecks(plate([{ ref: 'J1', x: 10, y: 10, net: 'AC_L1' }, { ref: 'J2', x: 15, y: 10, net: 'AC_L2' }])))
  ok(ph?.severity === 'warn' && ph.limit === 4 && /400 V/.test(ph.text), '3 mm zwischen L1 und L2: 4 mm empfohlen (400 V)')
  const pe = only(mainsChecks(plate([hot(10, 10), low(13.5, 10, { net: 'PE' })])))
  ok(pe?.severity === 'error' && /Schutzleiter/.test(pe.text), '1,5 mm zum Schutzleiter: Fehler (Basisisolierung)')
  ok(mainsChecks(plate([{ ref: 'J1', x: 10, y: 10, net: 'PE' }, low(13, 10)])).length === 0, 'Schutzleiter allein ist keine Netzspannung')
  const b3 = plate([hot(10, 10), low(16, 10)]); b3.rules = { ...rulesOf(b3), mainsOvc: 3 }
  const o3 = only(mainsChecks(b3))
  ok(o3?.severity === 'warn' && o3.limit === 5.5 && /kategorie III/.test(o3.text) && mainsChecks(plate([hot(10, 10), low(17, 10)])).length === 0, 'Überspannungskategorie III: 5,5 mm Luftstrecke für verstärkte Isolierung')
}

console.log('Erkennung')
{
  const nets = (names: string[], extra = '') => [...mainsOf(plate(names.map((net, i) => ({ ref: 'J' + (i + 1), x: 3 + 5 * i, y: 10, net })), extra)).hot.keys()].length
  ok(nets(['L1', 'L2', 'L_SW', 'N_SLEEP', 'PE_EN', 'L_LED']) === 0, 'L1, L2, L_SW, N_SLEEP, PE_EN, L_LED: keine Netzspannung')
  ok(nets(['PHASE_A', 'LINE_IN', 'AC_COUPLED', 'NETZTEIL_5V', 'DAC_OUT']) === 0, 'PHASE_A, LINE_IN, AC_COUPLED, NETZTEIL_5V: keine Netzspannung')
  ok(nets(['L', 'N']) === 2 && nets(['AC_L']) === 1 && nets(['230V_L', '230V_N']) === 2 && nets(['MAINS']) === 1, 'L/N nebeneinander, AC_L, 230V_L, MAINS: erkannt')
  const part = (ref: string, value: string, a: string, b: string, y = 20) => `(footprint "T:X" (layer "F.Cu") (at 20 ${y}) (property "Reference" "${ref}") (property "Value" "${value}") (attr smd) (pad "1" smd rect (at -6 0) (size 1 1) (layers "F.Cu") {${a}}) (pad "2" smd rect (at 6 0) (size 1 1) (layers "F.Cu") {${b}}))`
  const of = (extra: string, names: string[]) => { const b = plate([], extra, names), m = mainsOf(b); return { hot: [...m.hot.keys()].map(i => b.nets[i]).sort().join(','), live: m.live.map(l => b.nets[l.net] + '/' + l.ref).join(',') } }
  ok(of(part('C1', '100nF 250V', 'VBUS_HV', 'GND') + part('F1', '2A 125V', 'VIN_RAW', 'VIN_F', 25), ['VBUS_HV', 'GND', 'VIN_RAW', 'VIN_F']).hot === '', 'Bemessungsspannung eines Kondensators oder einer Sicherung ist keine Netzspannung')
  ok(of(part('F1', '1A', 'AC_L', 'NetF1_2') + part('L1', '1mH', 'NetF1_2', 'NetL1_2', 25), ['AC_L', 'NetF1_2', 'NetL1_2']).hot === 'AC_L,NetF1_2,NetL1_2', 'weiter durch Sicherung und Drossel')
  ok(of(part('M1', 'V275LA20AP', 'NetM1_1', 'NetM1_2'), ['NetM1_1', 'NetM1_2']).hot === 'NetM1_1,NetM1_2' && of(part('M1', 'V22ZA2P', 'NetM1_1', 'NetM1_2'), ['NetM1_1', 'NetM1_2']).hot === '', 'Varistor für 275 V Wechselspannung hängt am Netz, einer für 22 V nicht')
  ok(of(part('C1', '10nF X2', 'NetC1_1', 'NetC1_2'), ['NetC1_1', 'NetC1_2']).hot === 'NetC1_1,NetC1_2', 'X2-Kondensator hängt am Netz')
  ok(of(part('C1', '2.2nF Y1', 'AC_L', 'SEK'), ['AC_L', 'SEK']).hot === 'AC_L' && of(part('OK1', 'PC817', 'AC_L', 'SENSE'), ['AC_L', 'SENSE']).hot === 'AC_L', 'Y-Kondensator und Optokoppler trennen')
  const live = of(part('R1', '1M', 'AC_L', '+5V'), ['AC_L', '+5V'])
  ok(live.hot === 'AC_L' && live.live === '+5V/R1', 'Kleinspannung über einen Widerstand am Netz: nicht getrennt')
  ok(mainsChecks(plate([], part('R1', '1M', 'AC_L', '+5V'), ['AC_L', '+5V'])).some(v => v.refs?.[0] === 'R1' && /nicht vom Stromnetz getrennt/.test(v.text)), 'dafür gibt es einen Hinweis')
}

console.log('Kurze Namen (L1, L2, N, PE): Netzspannung nur mit Beleg, sonst Rückfrage')
{
  type Pins = Record<string, [net: string, pin?: string]>
  /** Bauteile mit Pinnamen; jedes Netz bekommt Pads auf eigenem Platz */
  const mk = (parts: [ref: string, value: string, pins: Pins][], names: string[] = []) => {
    const nets = ['', ...new Set([...names, ...parts.flatMap(p => Object.values(p[2]).map(x => x[0]))])], b = plate([], '', nets.slice(1))
    b.nets = nets
    b.footprints = parts.map(([ref, value, pins], i) => ({ ref, value, lib: 'T:X', at: { x: 5 + 8 * (i % 4), y: 5 + 8 * Math.floor(i / 4) }, rot: 0, side: 'top' as const, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false,
      pads: Object.entries(pins).map(([num, [net, pin]], j) => { const at = { x: 5 + 8 * (i % 4) + (j % 2) * 1.5, y: 5 + 8 * Math.floor(i / 4) + Math.floor(j / 2) * 1.5 }; return { num, type: 'smd' as const, shape: 'rect' as const, at, local: { x: 0, y: 0 }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu'], net: nets.indexOf(net), ...(pin ? { pin } : {}) } }) }))
    return b
  }
  const see = (b: ReturnType<typeof mk>) => { const m = mainsOf(b); return [[...m.hot.keys()].map(i => b.nets[i]).sort().join(','), m.unclear.map(u => b.nets[u.net]).sort().join(',')].join(' | ') }
  const says = (b: ReturnType<typeof mk>) => mainsChecks(b)
  const ic = (pins: Pins): [string, string, Pins] => ['U1', 'TPS63020', { ...pins, 8: ['+5V', 'VIN'], 9: ['GND', 'GND'] }]

  console.log(' Kleinspannung')
  // Auf-/Abwärtswandler: L1 und L2 sind die Enden der Spule, N ein Signal am Controller
  const buck = mk([ic({ 1: ['L1', 'L1'], 2: ['L2', 'L2'] }), ['L5', '1uH', { 1: ['L1'], 2: ['L2'] }], ['U2', 'STM32F103', { 1: ['N', 'PA3'], 2: ['+3V3', 'VDD'], 3: ['GND', 'VSS'] }], ['J1', 'Buchse', { 1: ['+5V'], 2: ['GND'], 3: ['PE'] }]])
  ok(see(buck) === ' | ' && says(buck).length === 0, 'L1/L2 an Spule und Wandler, N am Logikpin, PE am Stecker: weder Netzspannung noch Rückfrage – ' + see(buck))
  const sw = mk([['U1', 'AP63203', { 1: ['L1', 'SW'], 2: ['+12V', 'VIN'], 3: ['GND', 'GND'] }], ['L1', '10uH', { 1: ['L1'], 2: ['+3V3'] }], ['J1', 'Motor', { 1: ['N'], 2: ['GND'] }]])
  ok(see(sw) === ' | N' && says(sw).length === 1 && says(sw)[0].severity === 'warn', 'L1 am Schaltknoten, N aber an einer Klemme: Rückfrage zu N – ' + see(sw))
  const bare = mk([], ['GND', 'L1', 'N', 'PE'])
  ok(see(bare) === ' | L1,N' && /Offene Frage/.test(says(bare)[0].text) && /NICHT geprüft/.test(says(bare)[0].text), 'nur die Namen GND, L1, N, PE: nicht als Netzspannung behandelt, aber nachgefragt')
  const inner = mk([['U1', 'LM358', { 1: ['L1', 'OUTA'], 2: ['N', 'INA-'] }], ['R1', '10k', { 1: ['L1'], 2: ['N'] }], ['J1', 'Ein', { 1: ['+12V'], 2: ['GND'] }]])
  ok(see(inner) === ' | L1,N', 'L1 und N ohne Weg zu einem Anschluss: Rückfrage – ' + see(inner))
  ok(see(mk([['J1', 'X', { 1: ['L1'], 2: ['L2'] }]])) === ' | ', 'L1 und L2 allein: keine Rückfrage (wie bisher)')

  console.log(' Netzspannung')
  const term = mk([['J1', 'Klemme', { 1: ['L1'], 2: ['N'], 3: ['PE'] }], ['J2', 'DC', { 1: ['+5V'], 2: ['GND'] }]])
  ok(see(term) === 'L1,N | ' && [...mainsOf(term).hot.values()].every(h => h.sure), 'L1, N, PE an einer Klemme: Netzspannung')
  const fused = mk([['J1', 'Klemme', { 1: ['IN_A'], 2: ['IN_B'] }], ['F1', '1A', { 1: ['IN_A'], 2: ['L'] }], ['R1', '10', { 1: ['IN_B'], 2: ['N'] }], ['BR1', 'DB107', { 1: ['L'], 2: ['N'], 3: ['HV+'], 4: ['HV-'] }]])
  ok(see(fused).startsWith('HV+,HV-,IN_A,IN_B,L,N'), 'L hinter der Sicherung, N hinter einem Widerstand: Netzspannung samt Zuleitung – ' + see(fused))
  for (const [ref, value] of [['K1', 'Relais'], ['T1', 'Trafo'], ['TP1', ''], ['PS1', 'Netzteil'], ['U7', 'HLK-PM01'], ['XY9', '?'], ['RV1', 'MOV']]) ok(see(mk([[ref, value, { 1: ['L'], 2: ['N'] }]])).startsWith('L,N'), `L und N an ${ref} ${value}: Netzspannung`)
  // Nichtisoliertes Gerät: Messchip hängt mit seiner Masse an N und über Widerstände an L; Stromsensor liegt mit 5 V versorgt in L
  const meter = mk([['J1', 'Klemme', { 1: ['L'], 2: ['N'] }], ['U1', 'ACS712', { 1: ['L', 'IP+'], 2: ['L_OUT', 'IP-'], 3: ['+5V', 'VCC'], 4: ['GND', 'GND'] }], ['U2', 'HLW8012', { 1: ['N', 'GND'], 2: ['VS', 'V2P'] }], ['R1', '1M', { 1: ['L'], 2: ['VS'] }]])
  ok(['L', 'L_OUT', 'N', 'VS'].every(n => mainsOf(meter).hot.has(meter.nets.indexOf(n))), 'Energiemesser ohne Trennung: L, N und Messteiler sind Netzspannung')
  // Spule eines Wandlers heißt L1, dazu kommt echte Netzspannung auf die Platine: nur diese zählt, und zwar ganz
  const mixed = mk([ic({ 1: ['L1', 'L1'], 2: ['L2', 'L2'] }), ['L5', '1uH', { 1: ['L1'], 2: ['L2'] }], ['J1', 'Klemme', { 1: ['L'], 2: ['N'] }]])
  ok(see(mixed) === 'L,N | ', 'Netzklemme und Wandlerspule L1/L2 auf einer Platine: nur L und N – ' + see(mixed))
  ok(see(mk([['J1', 'X', { 1: ['AC_L', 'SW'], 2: ['N', 'SW'] }]])) === 'AC_L,N | ', 'eindeutiger Name schlägt jeden Pin')

  console.log(' Rückfrage statt Schweigen')
  // L1 kann auch ein LED-Strang oder das Ende einer Drossel sein: neben N allein kein Beleg, aber auch kein Freispruch
  const l1n = mk([['J1', 'Klemme', { 1: ['L1'], 2: ['N'] }], ['J2', 'DC', { 1: ['+5V'], 2: ['GND'] }]])
  ok(see(l1n) === ' | L1,N' && says(l1n).length === 1 && says(l1n)[0].severity === 'warn' && /NICHT geprüft/.test(says(l1n)[0].text), 'L1 und N an einem Stecker ohne weiteren Beleg: Rückfrage – ' + see(l1n))
  // Schutzleiter an einem anderen Stecker (Gehäuse, Schirm) belegt nichts über L1 und N
  const fremd = mk([['J1', 'Klemme', { 1: ['L1'], 2: ['N'] }], ['J2', 'Gehäuse', { 1: ['PE'], 2: ['GND'] }]]); ok(see(fremd) === ' | L1,N' && /Offene Frage/.test(says(fremd)[0].text), 'Schutzleiter nur an einem anderen Stecker: Rückfrage – ' + see(fremd))
  ok(see(mk([['J1', 'X', { 1: ['L1'], 2: ['L2'], 3: ['L3'], 4: ['N'] }]])) === 'L1,L2,L3,N | ', 'L1, L2, L3 und N: Drehstrom')
  ok(see(mk([['J1', 'X', { 1: ['L1'], 2: ['N'] }], ['BR1', 'DB107', { 1: ['L1'], 2: ['N'], 3: ['HV+'], 4: ['HV-'] }]])).startsWith('HV+,HV-,L1,N'), 'L1 und N an einer Gleichrichterbrücke: Netzspannung')
  ok(see(mk([['J1', 'X', { 1: ['L1'], 2: ['N'] }], ['U1', 'HLK-PM01', { 1: ['L1'], 2: ['N'], 3: ['+5V'], 4: ['GND'] }]])) === 'L1,N | ', 'L1 und N an einem Netzteilmodul: Netzspannung')
  ok(see(mk([['J1', 'X', { 1: ['L1'], 2: ['L2'], 3: ['L3'] }]])) === ' | L1,L2,L3', 'drei Außenleiter an einer Klemme ohne N (400 V oder Motor)')
  ok(see(mk([['J1', 'X', { 1: ['L'], 2: ['PE'] }]])) === ' | L', 'L mit Schutzleiter, ohne N')
  ok(see(mk([['J1', 'X', { 1: ['230V'], 2: ['GND'] }]])) === ' | 230V', 'Netz „230V" allein')
}

console.log('Netznamen')
ok(['GND', '/GND', '/Netzteil/AGND', 'PGND_2', 'GNDA', 'VSS', '0V', 'GND@1'].every(n => GND_RE.test(n)) && ['0V9', '0V5', 'PERIPH_3V3', 'GNDSENSE_A', 'PERM_12V'].every(n => !GND_RE.test(n)), 'Masse am Namen')
const rails: [string, number | undefined][] = [['PERIPH_3V3', 3.3], ['PERM_12V', 12], ['0V9', 0.9], ['0V5', 0.5], ['DAC_3V3', 3.3], ['BACKUP_5V', 5], ['BACKLIGHT_12V', 12], ['TACH_12V', 12], ['+3V3', 3.3], ['-12V', -12], ['GND', 0], ['/PWR/5V0', 5], ['24VAC', undefined], ['AC_L', undefined], ['N', undefined]]
for (const [n, v] of rails) if (railVoltage(n) !== v) ok(false, `${n}: ${railVoltage(n)} statt ${v} V`)
ok(rails.every(([n, v]) => railVoltage(n) === v), 'Schienenspannung aus dem Netznamen')
ok(mainsName('AC_L_F')?.sure === true && mainsName('L_OUT')?.sure === false && mainsName('LX') === null, 'Außenleiter am Namen')

console.log('Einbindung')
const full = runDrc(load(pcb(1.5)))
ok(full.violations.some(v => v.kind === 'mains' && v.severity === 'error'), 'erscheint in der Regelprüfung (sperrt damit die Bestellung)')
const plain = load(pcb(1.5).replace(/"L"/g, '"SIG_A"').replace(/"N"/g, '"SIG_B"'))
ok(mainsChecks(plain).length === 0, 'ohne Netzspannungsnetze keine Meldung')

const file = process.argv[2]
if (file) {
  const bd = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  const v = mainsChecks(bd)
  console.log(`\n${basename(file)}: ${v.length} Meldung(en)`)
  for (const x of v) console.log(`   [${x.severity}] ${x.layer} ${x.text}`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nNetzspannung: alles in Ordnung')
process.exit(failed ? 1 : 0)
