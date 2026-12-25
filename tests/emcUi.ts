// Anzeige der EMV-Analyse: Stellen im Bild, Ordnung der Befunde, Weg der Kondensatoren, „veraltet":  npx tsx tests/emcUi.ts
import type { Board, Footprint, Pad, Vec2 } from '../src/core/model'
import { analyzeEmc } from '../src/core/emc/analyze'
import { decapPath, decapTone, emcStale, groupFindings, markName, spotKey, spotOf } from '../src/core/emc/spots'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const pad = (num: string, x: number, y: number, net: number, layers = ['F.Cu']): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers, net })
const fp = (ref: string, value: string, pads: Pad[], p: Partial<Footprint> = {}): Footprint => ({ ref, value, lib: '', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...p })

// Baustein links, Kondensator 10 mm weiter; die Bahn dazwischen macht einen Umweg über y = 14. Masse unten mit einem Loch unter dem Signal.
const tr = (ax: number, ay: number, bx: number, by: number, net: number, layer = 'F.Cu') => ({ layer, a: { x: ax, y: ay }, b: { x: bx, y: by }, w: 0.3, net })
const board: Board = {
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [rect(0, 0, 60, 40)], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 40 }, graphics: [], texts: [], vias: [], warnings: [],
  nets: ['', 'GND', 'SIG', '+3V3'],
  tracks: [tr(10, 10, 10, 14, 3), tr(10, 14, 20, 14, 3), tr(20, 14, 20, 10, 3), tr(5, 30, 55, 30, 2)],
  zones: [{ layer: 'B.Cu', net: 1, filled: true, polys: [rect(1, 1, 59, 39)], holes: [[rect(25, 22, 35, 38)]] }],
  footprints: [
    fp('U1', 'STM32F030', [pad('1', 10, 10, 3), pad('2', 10, 7, 1), pad('3', 13, 10, 2), pad('4', 13, 7, 0)]),
    fp('C1', '100n', [pad('1', 20, 10, 3), pad('2', 20, 7, 1)]),
    fp('U9', 'AMS1117-3.3', [pad('1', 40, 10, 1), pad('2', 42, 10, 3), pad('3', 44, 10, 0), pad('4', 42, 14, 3)], { side: 'bottom' })
  ]
}
const res = analyzeEmc(board)

console.log('Stellen im Bild')
const gap = res.gapList ?? []
ok(gap.length === 1 && markName('g', 0) === 'Lücke 1' && markName('s', 4) === 'Schlitz 5', 'eine Lücke; Marken tragen Art und Nummer')
{
  const s = spotOf(board, res, spotKey('g', 0))!
  ok(!!s && s.side === 'top' && s.box.minX > 24 && s.box.maxX < 36 && Math.abs(s.box.minY - 30) < 0.5, 'Lücke liegt über dem Loch in der Fläche, Oberseite')
  const i = res.decaps.findIndex(d => d.ref === 'U1'), d = res.decaps[i], q = spotOf(board, res, spotKey('d', i))!
  ok(q.box.minX === 10 && q.box.maxX === 20 && q.side === 'top', 'Kondensator: Rechteck umschließt Pin und Kondensator')
  ok(spotOf(board, res, 'g:7') === null && spotOf(board, res, 'U77') === null && spotOf(board, res, null) === null && spotOf(board, res, 'f:') === null, 'unbekannte oder veraltete Auswahl ergibt keine Stelle')
  const way = decapPath(board, d)
  ok(!!way && Math.abs(way.length - d.distance) < 0.15 && way.length > 16 && way.pts.some(p => p.y > 13.5), `gezeichnet wird der gemessene Weg mit Umweg (${way?.length.toFixed(1)} mm, Luftlinie ${d.air?.toFixed(1)} mm)`)
  ok(decapPath(board, d) === way, 'der Weg wird nur einmal gesucht')
  ok(decapTone(d) === 'warn', 'über 6 mm: Warnung')
  ok(decapTone({ ...d, level: 'offen' }) === 'info' && decapTone({ ...d, level: undefined }) === 'info' && decapTone({ ...d, cap: undefined, level: undefined }) === 'error', 'nicht Beurteiltes ist nie grün')
}

console.log('Ordnung der Befunde')
{
  const g = groupFindings(res.findings), n = g.act.length + g.note.length + g.open.length + g.fine.length
  ok(n === res.findings.length && g.act.every(x => x.f.severity === 'warn' || x.f.severity === 'error') && g.fine.every(x => x.f.severity === 'ok'), `jeder Befund steht genau einmal (${n})`)
  // hängt am Wortlaut der Analyse: Ändert er sich, darf „nicht geprüft" nicht unbemerkt bei den Hinweisen landen
  ok(g.open.some(x => /U9/.test(x.f.detail) && /nicht geprüft/.test(x.f.title)), 'der ausgelassene Regler U9 steht unter „nicht geprüft"')
  const s = (title: string, severity: 'info' | 'ok' | 'warn' = 'info') => ({ title, severity, category: 'EMV' as const, detail: '' })
  const h = groupFindings([s('U2: Schaltschleife nicht bestimmbar'), s('Antenne nicht bewertet: ANT'), s('Schaltschleifen nicht geprüft'), s('Abblockkondensatoren an 2 Baustein(en) nur nach Luftlinie geprüft'), s('2 Kreuzung(en) mit einem Schlitz'), s('Netz nicht geprüft', 'warn')])
  ok(h.open.length === 4 && h.note.length === 1 && h.act.length === 1, 'nicht bestimmbar, nicht bewertet, nur Luftlinie: eigene Gruppe; Warnungen bleiben Warnungen')
}

console.log('Ergebnis veraltet')
{
  ok(!emcStale(board, board) && !emcStale(board, { ...board, name: 'neu' }), 'dieselbe Platine und ein neuer Name: gültig')
  ok(!emcStale(board, { ...board, footprints: board.footprints.map(f => ({ ...f, models: [{ path: 'x.step', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] }] as never, pads: f.pads.map(p => ({ ...p })) })) }), 'zugeordnete 3D-Modelle ändern nichts')
  ok(emcStale(board, { ...board, tracks: board.tracks.slice(1) }), 'gelöschte Bahn: veraltet')
  ok(emcStale(board, { ...board, footprints: board.footprints.map((f, i) => i ? f : { ...f, pads: f.pads.map(p => ({ ...p, at: { x: p.at.x + 1, y: p.at.y } })) }) }), 'verschobenes Bauteil: veraltet')
  ok(emcStale(board, { ...board, stackup: { id: 'fr4-2l' } }), 'anderer Lagenaufbau: veraltet')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
