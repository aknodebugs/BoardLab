// Entwurfsregeln und Netzklassen aus KiCad: Projektdatei (.kicad_pro), alte Platinendatei, eigene Regeldatei
// (.kicad_dru) und der Rückweg als Projektdatei.  npx tsx tests/kicadRules.ts
// Erwartete Werte nach den Regeln, mit denen KiCad selbst Klassen, Muster und Differenzpaare auflöst.
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { netPattern, readKicadProject } from '../src/core/kicad/pcbRules'
import { exportKicadPcb, exportKicadReport } from '../src/core/kicad/exportPcb'
import { exportKicadProject, kicadProjectReport } from '../src/core/kicad/exportProject'
import { fabOf, netRules, pairClearance, rulesOf, type DesignRules } from '../src/core/rules'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, t = 1e-6) => a !== undefined && Math.abs(a - b) <= t

const board = (nets: string[], body = '', v = 20241229, setup = '(pad_to_mask_clearance 0)') => `(kicad_pcb (version ${v}) (generator "test") (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (setup ${setup}) (net 0 "") ${nets.map((n, i) => `(net ${i + 1} "${n}")`).join(' ')}
  (gr_line (start 0 0) (end 60 0) (layer "Edge.Cuts") (width 0.1)) (gr_line (start 60 0) (end 60 40) (layer "Edge.Cuts") (width 0.1)) (gr_line (start 60 40) (end 0 40) (layer "Edge.Cuts") (width 0.1)) (gr_line (start 0 40) (end 0 0) (layer "Edge.Cuts") (width 0.1)) ${body})`
type Cls = Record<string, unknown> & { name: string }
const DEF: Cls = { name: 'Default', clearance: 0.2, track_width: 0.25, via_diameter: 0.8, via_drill: 0.4, microvia_diameter: 0.3, microvia_drill: 0.1, diff_pair_width: 0.2, diff_pair_gap: 0.25 }
interface Pro { classes?: Cls[]; patterns?: [string, string][]; assign?: Record<string, unknown>; rules?: Record<string, number>; more?: Record<string, unknown>; net?: Record<string, unknown> }
const pro = (o: Pro = {}) => JSON.stringify({ board: { design_settings: { rules: { min_clearance: 0, min_track_width: 0.2, min_via_diameter: 0.5, min_through_hole_diameter: 0.3, min_copper_edge_clearance: 0.5, ...o.rules } } }, net_settings: { classes: [DEF, ...(o.classes ?? [])], netclass_patterns: (o.patterns ?? []).map(([pattern, netclass]) => ({ pattern, netclass })), netclass_assignments: o.assign ?? null, ...o.net }, ...o.more })
const load = (nets: string[], o: Pro = {}, body = '') => importKicadPcb(board(nets, body), 'test', { project: pro(o) })
/** Klassen als „Name: Netze" */
const cls = (b: Board) => (b.rules?.classes ?? []).map(c => `${c.name}: ${c.nets.join(' ')}`).join(' | ')
const of = (b: Board, net: string) => b.rules?.classes.find(c => c.nets.includes(net))
const warned = (b: Board, re: RegExp) => b.warnings.some(w => re.test(w))

console.log('Projektdatei')
{
  const b = load(['A'])
  const r = b.rules!
  ok(near(r.clearance, 0.2) && near(r.trackWidth, 0.2) && near(r.viaDia, 0.5) && near(r.viaDrill, 0.3) && near(r.edge, 0.5), `Untergrenzen der Platine: ${r.clearance} / ${r.trackWidth} / ${r.viaDia} / ${r.viaDrill} / ${r.edge} mm`)
  ok(near(r.trackStd, 0.25) && near(r.viaStd?.d, 0.8) && near(r.viaStd?.drill, 0.4), 'Maße der Klasse „Default" sind der Vorschlag für neue Bahnen und Vias')
  ok(near(load(['A'], { rules: { min_clearance: 0.3 } }).rules?.clearance, 0.3), 'der Mindestabstand der Platine geht über den der Klasse')
  ok(importKicadPcb(board(['A']), 'test').rules === undefined, 'ohne Projektdatei keine erfundenen Regeln')
  const bad = importKicadPcb(board(['A']), 'test', { project: '{ kaputt' })
  ok(bad.rules === undefined && warned(bad, /Projektdatei.*ließ sich nicht lesen/), 'unlesbare Projektdatei wird genannt')
  ok(near(load(['A'], { rules: { min_copper_edge_clearance: -0.01 } }, '(zone (net 1) (net_name "A") (layer "F.Cu") (connect_pads (clearance 0.2)) (min_thickness 0.2) (filled_areas_thickness no) (fill yes) (polygon (pts (xy 0.3 0.3) (xy 59.7 0.3) (xy 59.7 39.7) (xy 0.3 39.7))) (filled_polygon (layer "F.Cu") (pts (xy 0.3 0.3) (xy 59.7 0.3) (xy 59.7 39.7) (xy 0.3 39.7))))').pours?.[0].edgeClearance, 0.3), 'Randabstand −0,01 heißt „keine Angabe": dann zählt, was die Füllung zeigt')
}

console.log('Klassen eines Netzes')
{
  // KiCad 9: mehrere Klassen, kleinster Rang geht vor, je Wert zählt die erste Klasse, die ihn nennt
  const classes: Cls[] = [{ name: 'Strom', priority: 1, clearance: 0.5, track_width: 1.5 }, { name: 'Kurz', priority: 0, track_width: 0.6 }]
  const b = load(['VBUS', 'X'], { classes, patterns: [['VBUS', 'Strom'], ['V*', 'Kurz']] }), c = of(b, 'VBUS')
  ok(near(c?.trackStd, 0.6) && near(c?.clearance, 0.5) && c?.name === 'Kurz, Strom' && !of(b, 'X'), `nach Rang zusammengeführt: ${cls(b)}, Breite ${c?.trackStd}, Abstand ${c?.clearance}`)
  const same = load(['N'], { classes: [{ name: 'b', priority: 3, clearance: 0.4 }, { name: 'a', priority: 3, clearance: 0.7 }], patterns: [['N', 'b'], ['N', 'a']] })
  ok(near(of(same, 'N')?.clearance, 0.7), 'gleicher Rang: nach dem Alphabet')
  // KiCad 7 und 8: die erste passende Klasse, auch wenn die Werte darin fehlen; eine feste Zuweisung geht vor
  const old = classes.map(({ priority: _, ...k }) => k as Cls)
  ok(of(load(['VBUS'], { classes: old, patterns: [['VBUS', 'Strom'], ['V*', 'Kurz']] }), 'VBUS')?.name === 'Strom', 'vor KiCad 9 gilt das erste passende Muster')
  ok(of(load(['VBUS'], { classes: old, patterns: [['VBUS', 'Strom']], assign: { VBUS: 'Kurz' } }), 'VBUS')?.name === 'Kurz', 'eine Zuweisung aus dem Schaltplan geht dem Muster vor')
  ok(of(load(['VBUS'], { classes: old, patterns: [['VBUS', 'Fehlt'], ['V*', 'Kurz']] }), 'VBUS') === undefined, 'zeigt das erste Muster auf eine unbekannte Klasse, gilt die Grundregel')
  ok(of(load(['VBUS'], { classes: old.map(k => ({ ...k, nets: k.name === 'Strom' ? ['VBUS'] : [] })) }), 'VBUS')?.name === 'Strom', 'KiCad 6: Netze stehen in der Klasse')
  ok(cls(load(['VBUS'], { classes, assign: { VBUS: ['Strom', 'Kurz'] } })) === 'Kurz, Strom: VBUS', 'KiCad 9: Zuweisung als Liste')
  ok(near(of(load(['A'], { classes: [{ name: 'Eng', priority: 0, clearance: 0 }], patterns: [['A', 'Eng']], rules: { min_clearance: 0.1 } }), 'A')?.clearance, 0.1), 'Abstand 0 in einer Klasse: es bleibt der Mindestabstand der Platine')
  ok(of(load(['A'], { classes: [{ name: 'Gleich', priority: 0, clearance: 0.2, track_width: 0.25 }], patterns: [['A', 'Gleich']] }), 'A')?.clearance === undefined, 'gleicher Abstand wie die Grundregel wird nicht wiederholt')
}

console.log('Muster')
{
  const hit = (pattern: string, nets: string[]) => (load(nets, { classes: [{ name: 'K', priority: 0, clearance: 0.5 }], patterns: [[pattern, 'K']] }).rules?.classes[0]?.nets ?? []).join(' ')
  ok(hit('GND', ['GND', 'gnd', 'AGND', 'GND_2']) === 'GND', `Groß und Klein zählen, ein Name ohne Platzhalter passt nur auf sich selbst (${hit('GND', ['GND', 'gnd', 'AGND', 'GND_2'])})`)
  ok(hit('/USB*', ['/USB_DP', '/USB', 'USB_DP', '/X/USB']) === '/USB_DP /USB', 'Stern')
  ok(hit('+?V?', ['+3V3', '+1V8', '+12V', '+5V']) === '+3V3 +1V8', 'Fragezeichen steht für genau ein Zeichen')
  ok(hit('in\\d+', ['in1', 'in12', 'in', 'min1']) === 'in1 in12', 'regulärer Ausdruck, am Anfang und Ende verankert')
  ok(hit('/BUS[0-3]', ['/BUS0', '/BUS3', '/BUS4']) === '/BUS0 /BUS3', 'Zeichenklasse')
  // KiCad setzt ^ und $ nur außen an: „VCC|GND" passt auf alles, was mit VCC beginnt, und auf GND
  ok(hit('VCC|GND', ['VCC', 'VCC_IO', 'GND', 'AGND']) === 'VCC VCC_IO GND', `Alternative wie in KiCad (${hit('VCC|GND', ['VCC', 'VCC_IO', 'GND', 'AGND'])})`)
  ok(hit('Net-(C1-Pad1)', ['Net-(C1-Pad1)', 'Net-(C2-Pad1)']) === 'Net-(C1-Pad1)' && hit('/D+', ['/D+', '/D-']) === '/D+', 'Klammern und Plus im Namen')
  ok(hit('D[0..3]', ['D0', 'D1', 'D3', 'D4', 'D']) === 'D0 D1 D3', `Bus D[0..3] steht für D0 bis D3 (${hit('D[0..3]', ['D0', 'D1', 'D3', 'D4', 'D'])})`)
  ok(hit('/MEM{A[0..1] CLK}', ['A0', 'A1', 'CLK', '/MEM']) === 'A0 A1 CLK', 'Busgruppe')
  const slow = load(['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab'], { classes: [{ name: 'K', priority: 0, clearance: 0.5 }], patterns: [['(a+)+$', 'K']] })
  ok(!slow.rules?.classes.length && warned(slow, /Muster.*\(a\+\)\+/), 'verschachtelte Wiederholung hält den Rechner nicht fest und wird genannt')
}

console.log('Differenzpaare')
{
  const usb: Cls = { name: 'USB', priority: 0, clearance: 0.3, track_width: 0.2, diff_pair_width: 0.35, diff_pair_gap: 0.15 }
  const b = load(['/USB_D+', '/USB_D-', 'CLK_P', 'CLK_N', 'TX1P_0', 'TX1N_0', 'SPI_P', 'GND'], { classes: [usb], patterns: [['/USB*', 'USB'], ['CLK*', 'USB'], ['TX*', 'USB']] }), d = b.rules!.diffPairs ?? []
  ok(d.map(p => p.p + '/' + p.n).join() === '/USB_D+//USB_D-,CLK_P/CLK_N,TX1P_0/TX1N_0', `Namen auf +/−, P/N, auch mit Ziffern dahinter: ${d.map(p => p.name).join(', ')}`)
  ok(d.every(p => near(p.gap, 0.15) && near(p.width, 0.35)), 'Abstand und Breite aus der Klasse')
  const nr = netRules(b), i = b.nets.indexOf('/USB_D+'), j = b.nets.indexOf('/USB_D-'), g = b.nets.indexOf('GND')
  ok(near(pairClearance(nr, i, j, 0.2), 0.15) && near(pairClearance(nr, i, g, 0.2), 0.3), 'das Paar darf enger liegen als der Abstand der Klasse, zu anderen Netzen gilt dieser')
  ok(near(load(['/USB_D+', '/USB_D-'], { classes: [usb], patterns: [['/USB*', 'USB']], rules: { min_clearance: 0.18 } }).rules?.diffPairs?.[0].gap, 0.18), 'nie enger als der Mindestabstand der Platine')
  ok(load(['OUT+', 'OUT-']).rules?.diffPairs === undefined, 'die Vorgabewerte jeder neuen Klasse machen aus OUT+/OUT− kein Paar')
  ok(load(['OUT+', 'OUT-'], { net: { classes: [{ ...DEF, clearance: 0.3 }] } }).rules?.diffPairs?.length === 1, 'liegt der Paarabstand unter dem Abstand der Klasse, zählt er auch dort')
  // Zwischenkreis DC+/DC−: Der Name macht daraus in KiCad ein Paar mit 0,25 mm. Bei Abständen für Spannung gilt das hier nicht.
  const hv = load(['DC+', 'DC-', 'GND'], { classes: [{ name: 'HV', priority: 0, clearance: 6, track_width: 2, diff_pair_gap: 0.25, diff_pair_width: 0.2 }], patterns: [['DC*', 'HV']] }), hr = netRules(hv)
  ok(hv.rules?.diffPairs === undefined && near(pairClearance(hr, 1, 2, 0.2), 6), `DC+ gegen DC− bleibt bei 6 mm (${pairClearance(hr, 1, 2, 0.2)} mm)`)
  ok(warned(hv, /DC\+ und DC- \(0,25 statt 6 mm\)/), 'und der Unterschied zu KiCad wird genannt')
}

console.log('Vias, Farben, weitere Vorgaben')
{
  const b = load(['PWR', 'A'], { classes: [{ name: 'Power', priority: 0, clearance: 0.2, track_width: 1, via_diameter: 1.2, via_drill: 0.7, pcb_color: 'rgb(200, 52, 52)' }], patterns: [['PWR', 'Power']], net: { net_colors: { A: 'rgba(0, 194, 255, 1.000)', B: 'rgba(0, 0, 0, 0.000)' } } })
  const c = of(b, 'PWR') as (NonNullable<ReturnType<typeof of>> & { viaStd?: { d: number; drill: number } }) | undefined, r = rulesOf(b)
  ok(c?.viaDrill === undefined && c?.viaDia === undefined && near(c?.viaStd?.d, 1.2) && near(c?.viaStd?.drill, 0.7), 'Via der Klasse ist ein Vorschlag, keine geprüfte Untergrenze')
  ok(near(netRules(b)[1].viaDrill, 0.3) && near(netRules(b)[1].width, 1), 'geprüft wird gegen die Untergrenze der Platine')
  ok(c?.color === '#c83434' && r.netColors?.A === '#00c2ff' && !('B' in (r.netColors ?? {})), `Farben: Klasse ${c?.color}, Netz ${r.netColors?.A}; ganz durchsichtig heißt „keine"`)
  // Restring, Bohrabstand, Kupfer zu Bohrung: strenger als der Fertiger verlangt → gespeichert und geprüft (limitsOf)
  const s = load(['A'], { rules: { min_via_annular_width: 0.15, min_hole_to_hole: 0.5, min_hole_clearance: 0.25 } }).rules!
  ok(near(s.viaRing, 0.15) && near(s.holeToHole, 0.5) && near(s.holeToCopper, 0.25), 'Restring, Bohrabstand und Abstand Kupfer zu Bohrung sind übernommen')
  ok(s.origin === 'aus der KiCad-Projektdatei', `die Prüfung kennt sie, also steht auch nichts von „ohne deren Vorgaben" da: „${s.origin}"`)
  const v = readKicadProject(pro({ more: { text_variables: { KUNDE: 'Muster', NR: 7 } } }))
  ok(v?.vars.KUNDE === 'Muster' && !('NR' in v.vars), 'Textvariablen, nur Texte')
}

console.log('Alte Platinendatei (KiCad 5)')
{
  const nc = '(net_class Default "Standard" (clearance 0.2) (trace_width 0.25) (via_dia 0.8) (via_drill 0.4) (uvia_dia 0.3) (uvia_drill 0.1) (add_net A)) (net_class Netz "230 V" (clearance 6) (trace_width 2) (via_dia 1.6) (via_drill 0.8) (uvia_dia 0.3) (uvia_drill 0.1) (diff_pair_width 0.3) (diff_pair_gap 0.15) (add_net L) (add_net N))'
  const b = importKicadPcb(board(['A', 'L', 'N'], nc, 20171130, '(trace_min 0.15) (via_min_size 0.45) (via_min_drill 0.25) (pad_to_mask_clearance 0)'), 'test'), r = b.rules!
  ok(cls(b) === 'Netz: L N' && near(of(b, 'L')?.clearance, 6) && near(of(b, 'L')?.trackStd, 2), `Klassen aus der Datei: ${cls(b)}, Abstand ${of(b, 'L')?.clearance} mm`)
  ok(near(r.trackWidth, 0.15) && near(r.viaDia, 0.45) && near(r.viaDrill, 0.25) && near(r.clearance, 0.2) && r.origin === 'aus der KiCad-Datei', 'Untergrenzen aus dem Abschnitt „setup"')
  const n = importKicadPcb(board(['A'], '(net_class Default "" (clearance 0.2) (trace_width 0.25) (via_dia 0.8) (via_drill 0.4) (add_net A))', 20200830, '(clearance_min 0.3) (trace_min 0.15) (via_min_annulus 0.2) (via_min_size 0.45) (through_hole_min 0.35) (hole_to_hole_min 0.6)'), 'test').rules! as ReturnType<typeof rulesOf> & { viaRing?: number; holeToHole?: number }
  ok(near(n.clearance, 0.3) && near(n.viaDrill, 0.35) && near(n.viaRing, 0.2) && near(n.holeToHole, 0.6), 'Zwischenstand vor KiCad 6: Untergrenzen stehen noch in der Platinendatei')
}

console.log('Eigene Regeldatei (.kicad_dru)')
{
  const dru = '(version 1)\n# Netzspannung\n(rule "HV zu SELV"\n  (constraint clearance (min 6mm))\n  (condition "A.NetClass == \'HV\'"))\n(rule Paste (constraint assertion "A.x"))\n'
  const b = importKicadPcb(board(['A']), 'test', { project: pro(), rules: dru })
  ok(warned(b, /\.kicad_dru.*2 eigene.*„HV zu SELV", „Paste".*nicht/), `Regeln daneben werden genannt: ${b.warnings.find(w => /kicad_dru/.test(w)) ?? '–'}`)
  ok(!warned(importKicadPcb(board(['A']), 'test', { project: pro(), rules: '(version 1)\n' }), /kicad_dru/), 'leere Regeldatei: kein Hinweis')
}

console.log('Projektdatei schreiben')
{
  // Platine mit eigenen Regeln: Klasse mit Netzspannung, Klasse mit Muster, Paar in einer Klasse, Paar ohne Klasse
  const base = load(['L', 'N', 'PE', '+12V', '/USB_D+', '/USB_D-', 'CLK_P', 'CLK_N', 'DC+', 'DC-', 'Net-(C1-Pad1)', 'A.B', 'AxB', 'SIG'])
  const rules: DesignRules = {
    fab: 'jlc-2l-1oz', clearance: 0.2, trackWidth: 0.15, viaDrill: 0.3, viaDia: 0.6, edge: 0.3, trackStd: 0.25, viaStd: { d: 0.8, drill: 0.4 },
    classes: [{ name: 'Netz', nets: ['L', 'N', 'DC*'], clearance: 6, trackStd: 2, color: '#c83434' }, { name: 'Versorgung', nets: ['+12V', 'A.B'], trackWidth: 0.5, viaDia: 1, viaDrill: 0.5, current: 3 }, { name: 'USB', nets: ['/USB_D*'], clearance: 0.3 }],
    diffPairs: [{ name: 'USB', p: '/USB_D+', n: '/USB_D-', gap: 0.15, width: 0.35, skew: 0.1 }, { name: 'CLK', p: 'CLK_P', n: 'CLK_N', gap: 0.12, width: 0.18 }], netColors: { sig: '#00c2ff' }
  }
  const a: Board = { ...base, name: 'Netzteil', rules, textVars: { KUNDE: 'Muster GmbH' } }, text = exportKicadProject(a), j = JSON.parse(text)
  const K = Object.fromEntries((j.net_settings.classes as Record<string, unknown>[]).map(c => [c.name, c])) as Record<string, Record<string, number | string>>, R = j.board.design_settings.rules
  ok(j.meta.filename === 'Netzteil.kicad_pro' && j.meta.version === 1 && j.net_settings.meta.version === 3 && j.board.design_settings.meta.version === 2, 'Kennung und Stand der Einträge')
  ok(R.min_track_width === 0.15 && R.min_through_hole_diameter === 0.3 && R.min_via_diameter === 0.6 && R.min_copper_edge_clearance === 0.3 && R.min_clearance <= 0.12 && R.min_via_annular_width === fabOf(rules, a).viaRing, `Untergrenzen; der Mindestabstand liegt nicht über dem engsten erlaubten (${R.min_clearance})`)
  ok(K.Default.clearance === 0.2 && K.Default.track_width === 0.25 && K.Default.via_diameter === 0.8 && K.Netz.clearance === 6 && K.Netz.track_width === 2 && K.Netz.pcb_color === 'rgb(200, 52, 52)' && K.Versorgung.via_diameter === 1 && K.Versorgung.via_drill === 0.5, 'Klassen mit Abstand, Breite, Via und Farbe')
  ok(['clearance', 'track_width', 'via_diameter', 'via_drill', 'diff_pair_gap', 'diff_pair_width'].every(k => Object.values(K).every(c => typeof c[k] === 'number')), 'jede Klasse nennt alle Werte (KiCad 8 ergänzt fehlende nicht aus „Default")')
  // Zuordnung nach KiCads Regel nachrechnen: Zuweisung, sonst erstes passendes Muster, sonst „Default"
  const pats = (j.net_settings.netclass_patterns as { pattern: string; netclass: string }[]).map(p => ({ c: p.netclass, m: netPattern(p.pattern) })), clsOf = (n: string) => (j.net_settings.netclass_assignments?.[n] as string | undefined) ?? pats.find(p => p.m.test(n))?.c ?? 'Default'
  const got = Object.fromEntries(a.nets.filter(Boolean).map(n => [n, clsOf(n)])), nr = netRules(a), gapOf = (n: string) => K[got[n]].clearance
  ok(a.nets.every((n, i) => !n || gapOf(n) === nr[i].clearance) && got['Net-(C1-Pad1)'] === 'Default', `jedes Netz landet in der Klasse mit seinem Abstand: ${Object.entries(got).map(([n, c]) => n + '→' + c).join(', ')}`)
  ok(got['A.B'] === 'Versorgung' && got.AxB === 'Default' && j.net_settings.netclass_assignments?.['A.B'] === 'Versorgung', 'ein Name, der als Muster auch andere Netze träfe, wird fest zugewiesen')
  ok(K[got['/USB_D+']].diff_pair_gap === 0.15 && K[got['/USB_D+']].diff_pair_width === 0.35 && got.CLK_P === got.CLK_N && got.CLK_P !== 'Default' && K[got.CLK_P].diff_pair_gap === 0.12 && K[got.CLK_P].clearance === 0.2, `Differenzpaare: Maße an der Klasse, ein Paar ohne Klasse bekommt eine eigene („${got.CLK_P}")`)
  ok(+K[got['DC+']].diff_pair_gap >= 6, `DC+ und DC− dürfen in KiCad nicht auf einen Paarabstand zusammen (${K[got['DC+']].diff_pair_gap} mm)`)
  ok(j.text_variables.KUNDE === 'Muster GmbH' && j.net_settings.net_colors.SIG === 'rgb(0, 194, 255)', 'Textvariablen und Netzfarben')
  // zurückgelesen gilt für jedes Netz dasselbe
  const b = importKicadPcb(exportKicadPcb(a), 'Netzteil', { project: text }), br = netRules(b), bad = a.nets.flatMap((n, i) => { const x = nr[i], y = br[b.nets.indexOf(n)], p = (q: typeof x, m: Board) => q.pair ? m.nets[q.pair.net] + q.pair.gap : ''; return near(x.clearance, y.clearance) && near(x.width, y.width) && near(x.via.d, y.via.d) && p(x, a) === p(y, b) ? [] : [`${n}: ${x.clearance}/${x.width}/${x.via.d}/${p(x, a)} → ${y.clearance}/${y.width}/${y.via.d}/${p(y, b)}`] })
  ok(bad.every(t => /^(\+12V|A\.B):/.test(t)) && near(rulesOf(b).trackWidth, 0.15) && near(rulesOf(b).edge, 0.3), `Rundlauf: Abstand, Breite und Paar je Netz gleich${bad.length ? ' (Via der Klasse ist dort nur Vorschlag: ' + bad.join(' | ') + ')' : ''}`)
  ok(b.textVars?.KUNDE === 'Muster GmbH' && !warned(b, /Paar/), 'Textvariablen kommen zurück')
  const r = kicadProjectReport(a), all = [...r.approximated, ...r.missing].join(' | ')
  ok(/Mindestbreite.*Versorgung/.test(all) && /Vias.*Versorgung/.test(all) && /Stromangaben/.test(all) && /Längenunterschied/.test(all), 'der Bericht nennt, was KiCad nicht kennt')
  ok(exportKicadReport(a).missing.some(m => /kicad_pro/.test(m)) && !exportKicadReport(a, true).missing.some(m => /kicad_pro/.test(m)) && exportKicadReport(a, true).written.some(m => /Projektdatei/.test(m)), 'ohne Projektdatei fehlen die Regeln, mit ihr nicht')
  const twice = JSON.parse(exportKicadProject({ ...base, rules: { ...rules, diffPairs: undefined, classes: [{ name: 'HV, PWR', nets: ['L'], clearance: 2 }, { name: 'HV', nets: ['N'], clearance: 1 }, { name: 'HV', nets: ['PE'], clearance: 3 }] } })).net_settings.classes.map((c: { name: string }) => c.name).join('|')
  ok(twice === 'Default|HV + PWR|HV|HV 2', `Klassennamen sind eindeutig und ohne Komma (${twice})`)
  ok(JSON.parse(exportKicadProject({ ...base, rules: undefined })).net_settings.classes.length === 1, 'auch eine Platine ohne eigene Regeln ergibt eine gültige Projektdatei')
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
