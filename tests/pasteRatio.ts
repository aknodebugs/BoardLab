// Lotpasten-Schablone: Rand und Anteil je Achse, eigene Formen, gezeichnete Öffnungen, Wärmepads – und wo Passermarken helfen
//   npx tsx tests/pasteRatio.ts
import { isThermalPad, padArea, padsWithoutPaste, pasteApertures } from '../src/core/export/paste'
import { exportGerbers, fabOptionsFor } from '../src/core/export/gerber'
import { renderGerber } from '../src/core/export/gerberRead'
import { fiducialNeed } from '../src/core/edit/fiducials'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { customPad, keyhole } from '../src/core/geom'
import { Raster } from '../src/core/raster'
import type { Board, Footprint, Graphic, Pad, Shape, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 1e-6) => a !== undefined && Math.abs(a - b) <= tol
const P = (x: number, y: number): Vec2 => ({ x, y })
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]
const pad = (num: string, x: number, y: number, w: number, h: number, more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(0, 0), rot: 0, rratio: 0, size: P(w, h), layers: ['F.Cu', 'F.Paste', 'F.Mask'], net: 1, ...more })
const fp = (ref: string, lib: string, pads: Pad[], more: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib, at: P(20, 15), rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...more })
const board = (fps: Footprint[], more: Partial<Board> = {}): Board => ({ ...emptyBoard('Schablone', 40, 30), nets: ['', 'A'], footprints: fps, ...more })
const only = (p: Partial<Pad> & { w?: number; h?: number }, opts = {}) => pasteApertures(board([fp('U1', 'T:X', [pad('1', 20, 15, p.w ?? 2, p.h ?? 1, p)])]), opts)
const size = (l: ReturnType<typeof only>) => l[0]?.apertures.map(a => `${+a.size.x.toFixed(4)}×${+a.size.y.toFixed(4)}`).join(' ')
/** Öffnungen aus der geschriebenen Schablonendatei: Fläche und Ausdehnung */
const read = (b: Board, ext: string) => {
  const f = exportGerbers(b, fabOptionsFor(b)).find(x => x.name.endsWith(ext)); if (!f) return null
  const r = new Raster(1600, 1200, 0, 0, 40); renderGerber(f.content, r)
  let n = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  r.data.forEach((v, i) => { if (v) { n++; const x = (i % 1600) / 40, y = Math.floor(i / 1600) / 40; x0 = Math.min(x0, x); x1 = Math.max(x1, x + 0.025); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 0.025) } })
  return { mm2: n / 1600, w: x1 - x0, h: y1 - y0 }
}

console.log('Rand und Anteil')
ok(size(only({})) === '2×1' && size(only({ pasteRatio: -0.05 })) === '1.8×0.9', 'Anteil −5 % je Seite gilt je Achse: 2 × 1 mm → 1,8 × 0,9 mm')
ok(size(only({ pasteRatio: -0.05, pasteMargin: -0.02 })) === '1.76×0.86' && size(only({ pasteMargin: 0.03 })) === '2.06×1.06', 'fester Rand kommt dazu')
ok(size(only({}, { pasteMargin: -0.05 })) === '1.9×0.9' && size(only({ pasteMargin: 0 }, { pasteMargin: -0.05 })) === '2×1', 'Rand der Platine gilt, wenn das Pad keinen eigenen hat – auch 0 ist ein eigener')
ok(near(only({ pasteRatio: -0.05 })[0].coverage, 0.81), 'Bedeckung: Schablonenfläche durch Kupferfläche')
const gone = board([fp('U1', 'T:X', [pad('1', 20, 15, 2, 0.1, { pasteMargin: -0.05 }), pad('2', 20, 18, 2, 1)])])
ok(pasteApertures(gone).length === 1 && padsWithoutPaste(gone).length === 1 && padsWithoutPaste(gone)[0].pads[0].num === '1', 'Rand größer als das Pad: keine Öffnung, und die Prüfung sagt es')
{
  const r = read(board([fp('U1', 'T:X', [pad('1', 20, 15, 4, 1, { rot: 90, pasteRatio: -0.1 })])]), '.GTP')!
  ok(near(r.w, 0.8, 0.03) && near(r.h, 3.2, 0.03), `gedrehtes Pad in der Datei: ${r.w.toFixed(2)} × ${r.h.toFixed(2)} mm`)
  const d = read(board([fp('U1', 'T:X', [pad('1', 20, 15, 4, 1, { rot: 45, pasteRatio: -0.1 })])]), '.GTP')!
  ok(near(d.mm2, 3.2 * 0.8, 0.05) && near(d.w, 4 / Math.SQRT2, 0.05), 'schräges Pad: Achsen drehen sich mit')
}

console.log('Eigene Formen')
{
  const poly = (pts: Vec2[], more: Partial<Pad>) => only({ ...customPad(pts), ...more }), area = (l: ReturnType<typeof only>) => l[0].apertures.reduce((s, a) => s + padArea(a), 0)
  const cham = [P(-1, -0.5), P(0.7, -0.5), P(1, -0.2), P(1, 0.5), P(-1, 0.5)], a0 = 2 - 0.045
  ok(near(area(poly(cham, { pasteRatio: -0.05 })), a0 * 0.81, 1e-9) && near(poly(cham, { pasteRatio: -0.05 })[0].apertures[0].size.x, 1.8), 'Anteil verkleinert die Form im selben Verhältnis')
  const off = poly(cham, { pasteMargin: -0.1 })
  ok(near(off[0].apertures[0].size.x, 1.8, 1e-4) && near(area(off), a0 - 0.1 * (2 + 1 + 1.7 + 0.7 + 0.3 * Math.SQRT2) + 0.04, 0.012), 'fester Rand versetzt die Kontur nach innen')
  // Hantel: Der Steg ist schmaler als der doppelte Rand
  const bell = [P(-2, -0.5), P(-0.5, -0.5), P(-0.5, -0.05), P(0.5, -0.05), P(0.5, -0.5), P(2, -0.5), P(2, 0.5), P(0.5, 0.5), P(0.5, 0.05), P(-0.5, 0.05), P(-0.5, 0.5), P(-2, 0.5)]
  const two = poly(bell, { pasteMargin: -0.1 })
  ok(two[0].apertures.length === 2 && near(area(two), 2 * 1.3 * 0.8, 0.01), 'zerfällt die Form beim Verkleinern, bekommt jedes Stück seine Öffnung')
  const ring = poly(keyhole(box(-2, -2, 2, 2), [box(-1, -1, 1, 1)]), { num: '7', pasteMargin: -0.1 })
  ok(ring[0].apertures.length === 1 && near(area(ring), 3.8 ** 2 - 2.2 ** 2, 0.02), 'Rahmen bleibt ein Rahmen, sein Loch wird größer')
}

console.log('Beide Seiten')
{
  const pin = fp('J1', 'T:PinInPaste', [pad('1', 20, 15, 2, 2, { type: 'thru', shape: 'circle', drill: { d: 1 }, layers: ['F.Cu', 'B.Cu', 'F.Paste', 'B.Paste', 'F.Mask', 'B.Mask'] })]), l = pasteApertures(board([pin]))
  ok(l.length === 2 && l.map(a => a.side).sort().join() === 'B,F' && !!read(board([pin]), '.GTP') && !!read(board([pin]), '.GBP'), 'Pad mit Paste oben und unten: beide Schablonen')
}

console.log('Wärmepads')
{
  const row = (n: number, x: number, w: number, h: number, pitch: number) => Array.from({ length: n }, (_, i) => pad(String(i + 1), 20 + x, 15 + (i - (n - 1) / 2) * pitch, w, h))
  const so8 = (num: string) => fp('U1', 'EasyEDA:SO8', [...row(4, -2.7, 1.5, 0.6, 1.27), ...row(4, 2.7, 1.5, 0.6, 1.27), pad(num, 20, 15, 2.4, 3.3)])
  const windowed = (f: Footprint) => pasteApertures(board([f])).filter(a => a.windowed).map(a => a.pad.num).join()
  ok(windowed(so8('9')) === '9' && windowed(so8('')) === '' && pasteApertures(board([so8('')])).some(a => a.windowed) && pasteApertures(board([so8('0')])).some(a => a.windowed && a.pad.num === '0'), 'großes Pad zwischen den Beinen: Fenstergitter, gleich wie es heißt')
  // Stecker mit Haltelaschen außen: namenlos, als „0", als MP oder weitergezählt
  const conn = (a: string, b: string) => fp('J1', 'T:CONN-SMD_8P', [...Array.from({ length: 8 }, (_, i) => pad(String(i + 1), 20 + (i - 3.5) * 1.25, 13, 0.8, 1.8)), pad(a, 13.5, 16, 2, 3), pad(b, 26.5, 16, 2, 3)])
  ok([['', ''], ['0', '0'], ['MP', 'MP'], ['9', '10']].every(([a, b]) => !pasteApertures(board([conn(a, b)])).some(x => x.windowed)), 'Haltelaschen eines Steckers behalten volle Paste')
  ok(windowed(fp('R1', 'T:WSLP2726', [pad('1', 16, 15, 2.5, 5.5), pad('2', 24, 15, 2.5, 5.5), pad('3', 18, 12, 1, 1), pad('4', 22, 12, 1, 1)])) === '', 'Hauptanschlüsse eines Strommesswiderstands ebenso')
  ok(windowed(fp('Q1', 'T:D2PAK-7', [...row(6, -5, 3, 0.8, 1.27), pad('7', 24, 15, 8, 10)])) === '7' && windowed(fp('U2', 'T:SOT223', [...row(3, -3, 2, 1, 2.3), pad('4', 23, 15, 2, 3.5)])) === '4', 'die eine Fahne gegenüber den Beinen: Fenstergitter')
  ok(windowed(fp('C1', 'T:Elko', [pad('1', 17, 15, 3, 2), pad('2', 23, 15, 3, 2)])) === '' && windowed(fp('BT1', 'T:Halter', [pad('1', 10, 15, 4, 5), pad('2', 30, 15, 4, 5), pad('3', 20, 15, 2, 2)])) === '', 'zweipolige Teile und Batteriehalter: volle Paste')
  ok(isThermalPad(fp('U3', 'T:X', []), pad('EP', 0, 0, 3, 3)) && !isThermalPad(fp('U3', 'T:X', []), pad('EP', 0, 0, 1.5, 1.5)), 'eindeutiger Name genügt, kleine Pads bleiben voll')
}

console.log('Gezeichnete Öffnungen')
{
  const g = (shape: Shape, layer = 'F.Paste'): Graphic => ({ layer, shape }), bare = { layers: ['F.Cu', 'F.Mask'] }
  const f = fp('U1', 'EasyEDA:X', [pad('1', 10, 10, 2, 2, bare), pad('2', 20, 10, 2, 2, bare), pad('3', 30, 10, 2, 2, bare)], { graphics: [g({ t: 'circle', c: P(10, 10), r: 0.8, w: 0, fill: true }), g({ t: 'line', a: P(19.5, 10), b: P(20.5, 10), w: 0.6 }), g({ t: 'poly', pts: box(29.2, 9.2, 30.8, 10.8), w: 0, fill: true })] })
  const l = pasteApertures(board([f])), of = (n: string) => l.filter(a => a.pad.num === n).flatMap(a => a.apertures).reduce((s, a) => s + padArea(a), 0)
  ok(l.length === 3 && near(of('1'), Math.PI * 0.64, 0.005) && near(of('2'), 0.6 + Math.PI * 0.09, 0.005) && near(of('3'), 2.56), 'Kreis, Strich und Fläche auf der Pastenlage gelten genau so, je Pad zugeordnet')
  const r = read(board([f]), '.GTP')!
  ok(near(r.mm2, of('1') + of('2') + of('3'), 0.06), `und stehen so in der Datei (${r.mm2.toFixed(2)} mm²)`)
  const both = pasteApertures(board([fp('U1', 'X:Y', [pad('1', 10, 10, 2, 2, bare)], { graphics: [g({ t: 'poly', pts: box(9, 9, 9.9, 11), w: 0, fill: true }), g({ t: 'poly', pts: box(10.1, 9, 11, 11), w: 0, fill: true })] })]))
  ok(both.length === 1 && both[0].apertures.length === 2 && near(both[0].coverage, 0.9), 'mehrere Öffnungen auf einem Pad zählen zusammen')
  ok(pasteApertures(board([{ ...f, side: 'bottom', pads: f.pads.map(p => ({ ...p, layers: ['B.Cu', 'B.Mask'] })), graphics: f.graphics.map(x => ({ ...x, layer: 'B.Paste' })) }])).every(a => a.side === 'B' && a.pad.num !== ''), 'auf der Unterseite ebenso')
  ok(!pasteApertures(board([{ ...f, dnp: true }])).length, 'nicht bestückt: keine Öffnung')
}

console.log('Passermarken: wo sie helfen')
{
  // USB-C: zwei Kontakte teilen sich ein Pad – deckungsgleiche Pads sind kein Rastermaß
  const usb = fp('J1', 'T:USB-C', Array.from({ length: 6 }, (_, i) => [pad('A' + i, 15 + i * 0.8, 10, 0.5, 1), pad('B' + i, 15 + i * 0.8, 10, 0.5, 1)]).flat())
  const ic = (pitch: number, n = 8, lib = 'T:IC') => fp('U1', lib, Array.from({ length: n }, (_, i) => pad(String(i + 1), 10 + i * pitch, 15, pitch * 0.6, 1)))
  const need = (...f: Footprint[]) => fiducialNeed(board(f))[0]
  ok(need(usb).fine === false && need(usb).pitch === undefined, 'deckungsgleiche Pads: 0,8 mm Raster, kein Feinraster')
  ok(need(ic(0.5)).fine && near(need(ic(0.5)).pitch, 0.5) && need(ic(0.65)).fine && !need(ic(0.8)).fine && !need(ic(0.5, 4)).fine, 'Feinraster ab 0,65 mm und sechs Pads')
  ok(need(ic(0.8, 16, 'T:BGA-16')).fine, 'BGA immer')
  const with2 = [usb, ic(0.5), ...[0, 1].map(i => fp('FID' + (i + 1), 'Fiducial:Fiducial_1mm', [pad('', 5 + i * 30, 5, 1, 1, { shape: 'circle', layers: ['F.Cu', 'F.Mask'] })]))]
  ok(need(...with2).have === 2 && need(...with2).fineRefs.join() === 'U1' && need(...with2).side === 'top' && fiducialNeed(board(with2)).length === 1, 'vorhandene Marken werden je Seite gezählt')
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nLotpaste: alles in Ordnung')
process.exit(failed ? 1 : 0)
