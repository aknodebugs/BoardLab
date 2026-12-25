// Texte auf der Platine: Maße, Auszeichnung, Negativschrift, Umrisse aus der Datei – gezeichnet, gefertigt und geprüft
//   npx tsx tests/text.ts
import { missingChars, textLines, textStrokes } from '../src/core/export/strokeFont'
import { exportGerbers, fabOptionsFor } from '../src/core/export/gerber'
import { renderGerber } from '../src/core/export/gerberRead'
import { verifyFab } from '../src/core/export/verify'
import { refillZones } from '../src/core/edit/pour'
import { runDrc } from '../src/core/drc'
import { defaultRules } from '../src/core/rules'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { circlePoints, keyhole, pointInPoly, polyArea } from '../src/core/geom'
import { Raster } from '../src/core/raster'
import { importBoard } from '../src/core/importBoard'
import type { Board, Pour, TextItem, Track, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 0.01) => a !== undefined && Math.abs(a - b) <= tol
const T = (text: string, more: Partial<TextItem> = {}): TextItem => ({ layer: 'F.SilkS', text, at: { x: 10, y: 10 }, rot: 0, size: 3, thickness: 0.3, mirror: false, justify: 'left', vAlign: 'bottom', ...more })
const span = (pts: Vec2[]) => { const x = pts.map(p => p.x), y = pts.map(p => p.y); return { x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) } }
const ink = (t: TextItem) => span(textStrokes(t).lines.flat())
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]

console.log('Maße und Lage')
{
  const e = ink(T('E'))
  ok(near(e.y1, 10) && near(e.y0, 7) && near(e.x0, 10) && near(e.x1, 12), 'Großbuchstabe: so hoch wie angegeben, auf der Grundlinie, am Anker')
  const at = (v: TextItem['vAlign'], j: TextItem['justify']) => ink(T('EE', { vAlign: v, justify: j }))
  ok(near(at('top', 'left').y0, 10) && near((at('middle', 'left').y0 + at('middle', 'left').y1) / 2, 10) && near(at('bottom', 'right').x1, 10) && near((at('bottom', 'center').x0 + at('bottom', 'center').x1) / 2, 10), 'Ausrichtung oben, mittig, rechts')
  const r = ink(T('E', { rot: 90 })), m = ink(T('E', { mirror: true }))
  ok(near(r.x1, 10) && near(r.x0, 7) && near(r.y0, 8) && near(r.y1, 10) && near(m.x0, 8) && near(m.x1, 10), '90° liest sich nach oben, gespiegelt läuft es nach links')
  const two = ink(T('E\nE')), wide = ink(T('E\nE', { pitch: 2 })), crlf = ink(T('E\r\nE'))
  ok(near(two.y1, 10) && near(two.y0, 10 - 1.6 * 3 - 3) && near(wide.y0, 10 - 2 * 3 - 3) && near(crlf.y0, two.y0), 'zwei Zeilen: unterste auf der Grundlinie, Zeilenabstand 1,6 oder nach Vorgabe; CR/LF ist ein Umbruch')
  const mid = ink(T('E\nE\nE', { vAlign: 'middle', pitch: 1.5 }))
  ok(near((mid.y0 + mid.y1) / 2, 10) && near(mid.y1 - mid.y0, 3 + 2 * 4.5), 'mehrzeilig mittig')
  const w1 = ink(T('EMMA', { wscale: 1 })), w2 = ink(T('EMMA', { wscale: 0.5 }))
  ok(near((w2.x1 - 10) / (w1.x1 - 10), 0.5, 0.02), 'Breite je Höhe staucht die Schrift')
  ok(near(textStrokes(T('E', { thickness: 0 })).width, 0.36) && near(textStrokes(T('E', { size: 0.4, thickness: 0 })).width, 0.08), 'ohne Strichbreite 12 % der Höhe, nie unter 0,08 mm')
}

console.log('Auszeichnung')
{
  const lines = (t: string, more = {}) => textStrokes(T(t, more)).lines, plain = lines('RST').length
  const bar = lines('~{RST}')
  ok(bar.length === plain + 1 && near(bar.at(-1)![0].y, bar.at(-1)![1].y) && bar.at(-1)![0].y < 7 && near(span(bar.at(-1)!).x1 - span(bar.at(-1)!).x0, 5.4 * 3 / 6 * 3 - 0.6, 0.05), 'Strich über ~{RST}, oberhalb der Buchstaben und so breit wie das Wort')
  ok(near(ink(T('RST')).x1, span(lines('~{RST}').slice(0, -1).flat()).x1), 'die Klammern kosten keinen Platz')
  ok(lines('A~{B}C~{DE}').length === lines('ABCDE').length + 2, 'zwei Striche in einer Zeile')
  const sup = span(lines('E^{E}').slice(2).flat()), sub = span(lines('E_{E}').slice(2).flat())
  ok(near(sup.y1 - sup.y0, 2.4) && near(sup.y1, 10 - 0.28 * 3) && near(sub.y1, 10 + 0.12 * 3), 'hoch- und tiefgestellt: 80 % groß, versetzt')
  ok(lines('x~{y').length === lines('x').length + lines('~').length + lines('{').length + lines('y').length && lines('~').length === 1, 'ohne schließende Klammer bleibt der Text, wie er ist')
  ok(lines('~{A^{2}}').length === lines('A2').length + 1, 'verschachtelt')
  const it = textStrokes(T('I', { italic: true })).lines.flat(), up = textStrokes(T('I')).lines.flat()
  ok(it.every((p, i) => near(p.x - up[i].x, (10 - p.y) / 8, 1e-9) && near(p.y, up[i].y, 1e-9)), 'kursiv: um 1/8 nach rechts geneigt, Grundlinie bleibt')
  const mi = textStrokes(T('I', { italic: true, mirror: true })).lines.flat()
  ok(mi.every((p, i) => near(p.x, 20 - it[i].x, 1e-9)), 'gespiegelt neigt es sich zur anderen Seite')
}

console.log('Zeichenvorrat')
ok(missingChars(T('Größe ±5 % Ø3,2 → 10 µF 4,7 kΩ ©')) === '' && missingChars(T('μ Ω é Ñ ＡＢ：（１）')) === '' && missingChars(T('电源 5V 电')) === '电源' && missingChars(T('A\tB\r\nC')) === '', 'Umlaute, Einheiten, Akzente und breite Schreibweisen sind darstellbar, chinesische Zeichen werden genannt')
ok(textStrokes(T('é')).lines.length === textStrokes(T('e')).lines.length && JSON.stringify(textStrokes(T('μ'))) === JSON.stringify(textStrokes(T('µ'))) && textStrokes(T('A\tB')).lines.length === textStrokes(T('AB')).lines.length, 'und werden sinnvoll gezeichnet')

console.log('Umrisse und Negativschrift')
{
  // „O" als Umriss mit Loch: Außenkreis 1 × 1, Loch 0,6 (je mm Schrifthöhe)
  const O = keyhole(circlePoints({ x: 0.5, y: -0.5 }, 0.5), [circlePoints({ x: 0.5, y: -0.5 }, 0.3)]), g = T('O', { glyphs: { text: 'O', polys: [O] } })
  const s = textStrokes(g)
  ok(!s.lines.length && s.areas.length === 1 && near(Math.abs(polyArea(s.areas[0])), Math.PI * 9 * (0.25 - 0.09), 0.02) && near(span(s.areas[0]).x0, 10) && near(span(s.areas[0]).y1, 10), 'Umrisse aus der Datei: skaliert mit der Schrifthöhe, am Anker')
  ok(textStrokes({ ...g, text: 'OX' }).lines.length > 0, 'geänderter Text: wieder die Strichschrift')
  const area = (a: Vec2[][]) => a.reduce((n, l) => n + Math.abs(polyArea(l)), 0)
  const k = textStrokes(T('II', { knockout: 0.5 })), b = span(k.areas.flat()), raw = ink(T('II'))
  ok(!k.lines.length && near(b.x0, raw.x0 - 0.65) && near(b.y1, raw.y1 + 0.65) && near(b.y0, raw.y0 - 0.65), 'Negativschrift: Kasten mit Rand um die gezeichnete Schrift')
  // Schriftfläche unabhängig gerastert
  const r = new Raster(1200, 800, 5, 3, 60); for (const l of textStrokes(T('II')).lines) for (let i = 1; i < l.length; i++) r.thickLine(l[i - 1], l[i], 0.3)
  let n = 0; for (const v of r.data) n += v
  ok(near(area(k.areas), (b.x1 - b.x0) * (b.y1 - b.y0) - n / 3600, 0.06), `Kasten minus Schrift: ${area(k.areas).toFixed(2)} mm²`)
  const kg = textStrokes({ ...g, knockout: 0.5 }), inHole = { x: 11.5, y: 8.5 }, inRing = { x: 10.3, y: 8.5 }
  const hit = (p: Vec2) => kg.areas.some(a => pointInPoly(p.x, p.y, a))
  ok(hit(inHole) && !hit(inRing) && near(area(kg.areas), 16 - Math.PI * 9 * 0.16, 0.03), 'mit Umrissen: Das Innere des „O" bleibt stehen, sein Ring ist ausgespart')
  // aus einer Datei: Buchstabe mit Innenraum und einer Insel darin („®"), Außenkontur und Loch als getrennte Züge
  const ring = (r: number) => `(pts ${circlePoints({ x: 20, y: 15 }, r).map(p => `(xy ${p.x.toFixed(6)} ${p.y.toFixed(6)})`).join(' ')})`
  const file = (more: string) => importBoard('t.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20240108) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (37 "F.SilkS" user) (44 "Edge.Cuts" user)) (net 0 "")
    (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts"))
    (gr_text "R" (at 20 15 0) (layer "F.SilkS"${more}) (effects (font (face "Arial") (size 4 4) (thickness 0.4))) (render_cache "R" 0 (polygon ${ring(3)} ${ring(2)}) (polygon ${ring(1)}))))`)).texts[0]
  const pos = textStrokes(file('')), neg = textStrokes(file(' knockout')), nb = span(neg.areas.flat()), on = (s: typeof neg, r: number) => s.areas.some(a => pointInPoly(20 + r, 15.01, a))
  ok(near(area(pos.areas), Math.PI * (9 - 4 + 1), 0.05) && on(pos, 0.5) && !on(pos, 1.5) && on(pos, 2.5), 'Schrift aus der Datei: Innenraum frei, Insel darin gefüllt')
  ok(near(area(neg.areas), (nb.x1 - nb.x0) * (nb.y1 - nb.y0) - Math.PI * 6, 0.05) && !on(neg, 0.5) && on(neg, 1.5) && !on(neg, 2.5) && on(neg, 3.1), 'dieselbe als Negativschrift: genau umgekehrt, der Innenraum bleibt stehen')
  ok(textLines(T('II', { knockout: 0.5 })).every(l => l.w === 0 && l.pts[0].x === l.pts.at(-1)!.x), 'textLines liefert die Flächen als geschlossene Umrisse')
  ok(textStrokes(T(' ', { knockout: 0.5 })).areas.length === 0, 'leerer Text: kein Kasten')
}

console.log('In den Fertigungsdaten')
{
  const plain: Board = { ...emptyBoard('Text', 40, 30), nets: ['', 'GND', 'A'] }, base = (more: Partial<Board>): Board => ({ ...plain, rules: defaultRules(plain), ...more })
  const read = (b: Board, ext: RegExp) => { const f = exportGerbers(b, fabOptionsFor(b)).find(x => ext.test(x.name))!, r = new Raster(1600, 1200, 0, 0, 40); renderGerber(f.content, r); return { f, on: (x: number, y: number) => !!r.data[Math.floor(y * 40) * 1600 + Math.floor(x * 40)] } }
  const t = (more: Partial<TextItem>) => T('I', { at: { x: 20, y: 16.5 }, justify: 'center', ...more })   // Strich bei x = 20, y 13,5…16,5
  const cu = read(base({ texts: [t({ layer: 'F.Cu' })] }), /\.GTL$/)
  ok(cu.on(20, 15) && !cu.on(21.2, 15), 'Text auf Kupfer steht in der Kupferdatei')
  // Negativschrift in einer Fläche: Die Aussparung darf nur die eigene Fläche betreffen, nicht Kupfer, das darunter liegt
  const bar: Track = { layer: 'F.Cu', a: { x: 15, y: 15 }, b: { x: 25, y: 15 }, w: 0.5, net: 0 }
  const neg = read(base({ texts: [t({ layer: 'F.Cu', knockout: 1 })], tracks: [bar] }), /\.GTL$/)
  ok(!neg.on(20, 14) && neg.on(20.5, 14) && neg.on(20, 15), 'Negativschrift: Schrift frei, Kasten gefüllt, eine Bahn darunter bleibt stehen')
  ok(!/%LPC/.test(neg.f.content), 'ohne helle Polarität – die Reihenfolge in der Datei spielt keine Rolle')
  const b = base({ texts: [t({ layer: 'F.Cu', knockout: 1 }), t({ layer: 'F.SilkS', at: { x: 8, y: 10 } }), t({ layer: 'B.SilkS', mirror: true, at: { x: 8, y: 20 } }), t({ layer: 'F.Mask', at: { x: 30, y: 10 } })] })
  const res = verifyFab(b, exportGerbers(b, fabOptionsFor(b)), fabOptionsFor(b))
  ok(res.every(r => r.ok), 'Gegenprüfung besteht' + res.filter(r => !r.ok).map(r => ` – ${r.role}: ${r.detail}`).join(''))

  const tr = (x: number, w = 0.2): Track => ({ layer: 'F.Cu', a: { x, y: 5 }, b: { x, y: 25 }, w, net: 2 })
  const drc = (b: Board, k: string) => runDrc(b).violations.filter(v => v.kind === k && v.severity === 'error').length
  // Strich der „I" mit 0,3 mm Breite: Rand bei 20,15
  const next = (x: number, more: Partial<TextItem> = {}) => base({ texts: [t({ layer: 'F.Cu', text: 'l', wscale: 1, ...more })], tracks: [tr(x), { ...tr(35), net: 1 }] })
  const edge = span(textStrokes(next(0).texts[0]).lines.flat()).x1 + 0.15
  ok(drc(next(edge + 0.1 + 0.05), 'clearance') === 1 && drc(next(edge + 0.1 + 0.2), 'clearance') === 0, 'Regelprüfung: Bahn 0,05 mm neben einem Kupfertext ist zu nah')
  const wall = span(textStrokes(next(0, { knockout: 1 }).texts[0]).areas.flat()).x1
  ok(drc(next(wall + 0.1 + 0.05, { knockout: 1 }), 'clearance') === 1 && drc(next(wall + 0.1 + 0.2, { knockout: 1 }), 'clearance') === 0, 'Regelprüfung: bei Negativschrift zählt der Kasten')
  const pour: Pour = { layer: 'F.Cu', net: 1, outline: box(0, 0, 40, 30), clearance: 0.3, edgeClearance: 0.3, minWidth: 0.2, connect: 'solid', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: false, priority: 0 }
  const f = refillZones(base({ texts: [t({ layer: 'F.Cu', knockout: 1, text: 'II' })], pours: [pour] })).board, k = span(textStrokes(f.texts[0]).areas.flat()), inPour = (x: number, y: number) => f.zones.some(z => z.polys.some((p, i) => pointInPoly(x, y, p) && !(z.holes?.[i] ?? []).some(h => pointInPoly(x, y, h))))
  ok(!inPour(k.x1 + 0.25, 15) && inPour(k.x1 + 0.35, 15) && !inPour(20, 15), 'Fläche weicht dem Kasten aus')
  ok(!runDrc(f).violations.some(v => v.severity === 'error'), 'und die Regelprüfung ist zufrieden')
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nTexte: alles in Ordnung')
process.exit(failed ? 1 : 0)
