// Lagenaufbau → Querschnitt für die Impedanzrechnung:  npx tsx tests/stackup.ts
import { setLayerCount } from '../src/core/edit/layers'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board } from '../src/core/model'
import { ETCH_RATIO, impedanceOrderHint, lineGeometry, SOLDERMASK, STACKUPS, stackupOf } from '../src/core/stackup'
import { rulesOf } from '../src/core/rules'
import { lineZ, sectionOf, widthFor, type LineGeom } from '../src/core/calc/impedance'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, d = 1e-9) => a !== undefined && Math.abs(a - b) <= d
const f = (v: number, d = 3) => v.toFixed(d).replace('.', ',')
const layers = (n: number): Board => ({ ...setLayerCount(emptyBoard('t'), { n }).board, nets: ['', 'GND', 'SIG'] })
const track = (layer: string) => ({ layer, a: { x: 5, y: 5 }, b: { x: 20, y: 5 }, w: 0.2, net: 2 })
const plane = (layer: string) => ({ layer, net: 1, polys: [[{ x: 1, y: 1 }, { x: 70, y: 1 }, { x: 70, y: 50 }, { x: 1, y: 50 }]], filled: true })

console.log('Bezug und Masse daneben')
{
  // 72 x 52 mm große Platine: Fläche 4 x 4 mm auf In1 ist keine Bezugsfläche für die ganze Lage
  const b = { ...layers(4), bbox: { minX: 0, minY: 0, maxX: 72, maxY: 52 } }, sq = (layer: string, w: number, net = 1) => ({ layer, net, polys: [[{ x: 1, y: 1 }, { x: 1 + w, y: 1 }, { x: 1 + w, y: 5 }, { x: 1, y: 5 }]], filled: true })
  const small = lineGeometry({ ...b, zones: [sq('In1.Cu', 4)] }, 'F.Cu'), big = lineGeometry({ ...b, zones: [plane('In1.Cu')] }, 'F.Cu')
  ok(small.kind === 'micro' && /bedeckt nur 0 % der Platine/.test(small.warn ?? '') && big.kind === 'micro' && !big.warn, 'kleine Fläche auf In1: Hinweis, dass der Wert nur direkt darüber gilt; ganze Fläche: keiner')
  const two = lineGeometry({ ...layers(2), bbox: b.bbox, zones: [plane('B.Cu'), plane('F.Cu')] }, 'F.Cu')
  if (two.kind !== 'micro') throw new Error('Mikrostreifen erwartet')
  const ask = (coplanar?: number) => lineZ({ ...two, ...(coplanar ? { coplanar } : {}) }, 1).basis!.inputs!.filter(i => /Masse daneben/.test(i.name))
  ok(/um bis zu 70 %/.test(two.warn!) && ask()[0].trust === 'fehlt' && !!ask()[0].ask && ask(0.2).length === 1 && ask(0.2)[0].trust === 'eingabe', 'Masse auf derselben Lage: Abstand fehlt und wird erfragt, mit Angabe nicht mehr')
  // Randelementrechnung (Gesamtladungen, Spiegelbild in der Fläche, eigenes Prüfprogramm 12/2026): 82,55 Ω ohne, 48,42 Ω mit Masse in 0,2 mm
  const g: LineGeom = { kind: 'micro', h: 1.53, er: 4.5, t: 0.035, etch: 0.035 * ETCH_RATIO, mask: SOLDERMASK }, z0 = lineZ(g, 1).z, z1 = lineZ({ ...g, coplanar: 0.2 }, 1).z
  ok(near(z0, 82.55, 0.2) && near(z1, 48.42, 0.15), `2 Lagen, 1 mm Bahn: ${f(z0, 2)} Ω ohne, ${f(z1, 2)} Ω mit Masse daneben (Randelemente 82,55 / 48,42)`)
}

console.log('Außenlage')
{
  const b = layers(4), g = lineGeometry(b, 'F.Cu')
  if (g.kind !== 'micro') throw new Error('Mikrostreifen erwartet')
  ok(g.mask === SOLDERMASK && near(g.etch, g.t * ETCH_RATIO) && near(0.0406 * ETCH_RATIO, 0.0127, 1e-4), `Lötstopplack und Ätzprofil dabei (oben ${f(g.etch! * 1000, 1)} µm schmaler)`)
  const st = g.src!.find(i => i.name === 'Lagenaufbau')!, pl = g.src!.find(i => i.name === 'Bezugsfläche')
  ok(st.trust === 'geschaetzt' && !!st.ask && !!pl?.ask, 'angenommener Aufbau und noch nicht angelegte Fläche: als geschätzt gekennzeichnet, mit Frage')
  const real = lineGeometry({ ...b, stackup: { id: 'JLC04161H-3313' }, zones: [plane('In1.Cu')] }, 'F.Cu')
  ok(real.kind === 'micro' && real.src![0].trust === 'richtwert' && /jlcpcb/.test(real.src![0].source!) && !real.src!.some(i => i.ask), 'gewählter Aufbau mit Fläche: Quelle genannt, keine Frage')
  const own = lineGeometry({ ...b, stackup: { id: 'custom', diel: stackupOf(b).diel } }, 'F.Cu'), kc = lineGeometry({ ...b, stackup: { id: 'kicad', diel: stackupOf(b).diel } }, 'F.Cu')
  ok(own.kind === 'micro' && own.src![0].trust === 'eingabe' && kc.kind === 'micro' && kc.src![0].trust === 'platine', 'eigene Werte = eingegeben, eingelesener Aufbau = aus der Platine')
  const w = widthFor(g, 50)!, bare = widthFor({ kind: 'micro', h: g.h, er: g.er, t: g.t }, 50)!
  ok(w.w < bare.w - 0.01 && w.res.basis!.inputs!.some(i => i.name === 'Lagenaufbau' && !!i.ask), `50 Ω auf F.Cu: ${f(w.w)} mm, ohne Lack gerechnet wären es ${f(bare.w)} mm`)
}

console.log('Ohne Fläche im Stapel (A-127)')
{
  const b = { ...layers(4), tracks: [track('In1.Cu'), track('In2.Cu')] }, g = lineGeometry(b, 'F.Cu'), d = stackupOf(b).diel
  // Kondensatoren in Reihe: εr = Σh/Σ(h/εr) nur über die Dielektrika, das Kupfer dazwischen zählt nur zur Höhe
  const dh = d.reduce((s, x) => s + x.h, 0), er = dh / d.reduce((s, x) => s + x.h / x.er, 0), cu = b.copperThickness['In1.Cu'] + b.copperThickness['In2.Cu']
  ok(g.kind === 'micro' && near(g.er, er) && near(g.h, dh + cu, 1e-9) && g.er < Math.max(...d.map(x => x.er)), `εr ${g.kind === 'micro' ? f(g.er) : '?'} = Reihenschaltung ${f(er)}, h ${g.kind === 'micro' ? f(g.h, 4) : '?'} mm`)
}

console.log('JLC-Aufbauten')
{
  // Schichtdicken in mm von oben nach unten: jlcpcb.com/impedance, „4-Layer/6-Layer Impedance Control Stackup", 1,6 mm, 1 oz außen, 0,5 oz innen (Stand 24.12.2026)
  const page: Record<string, [number[], string]> = {
    'JLC04161H-7628': [[0.2104, 1.065, 0.2104], 'JLC04161H-7628'], 'JLC04161H-3313': [[0.0994, 1.265, 0.0994], 'JLC04161H-3313'], 'JLC04161H-2116': [[0.1164, 1.265, 0.1164], 'JLC04161H-2116'], 'JLC04161H-1080': [[0.0764, 1.265, 0.0764], 'JLC04161H-1080'],
    'JLC06161H': [[0.0994, 0.55, 0.1088, 0.55, 0.0994], 'JLC06161H-3313'], 'JLC06161H-7628': [[0.2104, 0.4, 0.2028, 0.4, 0.2104], 'JLC06161H-7628'], 'JLC06161H-1080': [[0.0764, 0.55, 0.2028, 0.55, 0.0764], 'JLC06161H-1080']
  }, er: Record<string, number> = { 7628: 4.4, 3313: 4.1, 1080: 3.91, 2116: 4.16, Kern: 4.6 }
  for (const [id, [h, name]] of Object.entries(page)) { const s = STACKUPS[id]; ok(s.name === name && s.diel.length === h.length && s.diel.every((d, i) => near(d.h, h[i]) && d.er === er[d.material!]) && s.cuOuter === 0.035 && s.cuInner === 0.0152, `${name}: ${s.diel.map(d => f(d.h, 4)).join(' / ')} mm`) }
  ok(/JLC06161H-3313 wählen/.test(impedanceOrderHint({ ...layers(6), stackup: { id: 'JLC06161H' } }, rulesOf(layers(6)))!.detail), 'Bestellhinweis nennt den Namen, den die JLC-Seite führt')
}

console.log('Innenlagen')
{
  const b = layers(6), g = lineGeometry(b, 'In2.Cu')
  if (g.kind !== 'strip') throw new Error('Streifenleiter erwartet')
  const s = sectionOf(g, 0.15)
  ok(near(g.er1, 4.6) && g.er2! < g.er1! && g.base === 1 && near(s.below[0].h, g.h1) && s.below[0].er === g.er1 && near(s.above![0].h, g.h2) && s.mask === undefined, `oben Kern εr ${f(g.er1!, 2)}, unten ${f(g.er2!, 2)}; die breite Seite liegt auf dem Kern, kein Lack`)
  const up = lineGeometry({ ...layers(4), tracks: [track('In2.Cu')], zones: [plane('In1.Cu')] }, 'In2.Cu')
  if (up.kind !== 'micro') throw new Error('Bahn über einer Fläche erwartet')
  ok(up.ref === 'In1.Cu' && near(up.cover?.h, 0.2104) && near(up.cover?.er, 4.4) && !up.mask && !!up.warn, 'nur eine Fläche: Dielektrikum der anderen Seite zählt mit')
  const { cover, ...open } = up
  ok(!!cover && lineZ(up, 0.3).z < lineZ(open as LineGeom, 0.3).z, `eingebettet ${f(lineZ(up, 0.3).z, 1)} Ω, frei in Luft wären es ${f(lineZ(open as LineGeom, 0.3).z, 1)} Ω`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen ok')
process.exit(failed ? 1 : 0)
