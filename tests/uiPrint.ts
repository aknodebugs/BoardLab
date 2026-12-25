// Liste der Beschriftung im Schritt „Ansicht" (labelList), Ausblenden, Bezeichner drucken und ordnen:  npx tsx tests/uiPrint.ts
import type { Board, Footprint, Pad, TextItem } from '../src/core/model'
import { newText } from '../src/core/edit/finish'
import { allLabels, arrangeRefs, hideLabels, isOff, labelAt, labelText, printRef, setLabelLock, textBox, type Label } from '../src/core/edit/labels'
import { bodyBoxes, filterRows, labelList, partBodies, sortRows } from '../src/core/edit/labelList'
import type { PkgInfo } from '../src/core/packages'
import { layerArt } from '../src/renderer/src/three/art'
import { exportKicadPcb } from '../src/core/kicad/exportPcb'
import { importBoard } from '../src/core/importBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

// Platine 60 × 40 mm mit gebauten Bauteilen: zwei Pads je Teil, Bezeichner nach Wunsch
const pad = (num: string, x: number, y: number, net: number, side: 'F' | 'B' = 'F'): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x: 0, y: 0 }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: [`${side}.Cu`, `${side}.Mask`, `${side}.Paste`], net })
const part = (ref: string, value: string, x: number, y: number, texts: TextItem[], more: Partial<Footprint> = {}): Footprint => ({
  ref, value, lib: 'Test:' + value, at: { x, y }, rot: 0, side: 'top', pads: [pad('1', x - 1.5, y, 1), pad('2', x + 1.5, y, 2)].map(p => ({ ...p, local: { x: p.at.x - x, y: p.at.y - y } })),
  graphics: [], localGraphics: [], texts, models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...more
})
const t = (s: string, x: number, y: number, more: Partial<TextItem> = {}): TextItem => ({ ...newText(s, { x, y }, 1, 'F.SilkS'), ...more })
const board = (footprints: Footprint[], texts: TextItem[] = [], more: Partial<Board> = {}): Board => ({
  name: 'Test', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 40 }, graphics: [], texts, tracks: [], vias: [], zones: [], footprints, nets: ['', 'VBAT', 'GND'], warnings: [], ...more
})
/** Körper 2 × 1,6 mm um die Mitte; Stecker heißen J… */
const pk = (f: Footprint): PkgInfo => ({ kind: f.ref.startsWith('J') ? 'terminal' : 'chipR', cx: 0, cy: 0, l: 2, w: 1.6, h: 1, theta: 0, label: '' } as PkgInfo)
const list = (b: Board) => labelList(b, pk), row = (b: Board, id: string) => list(b).rows.find(r => r.id === id)!

console.log('Liste und Gruppen')
{
  const b = board([
    part('R1', '10k', 10, 10, [t('R1', 10, 7.5)]), part('J1', 'Klemme', 30, 30, [t('J1', 30, 26), t('+', 28.5, 27.6), t('Klemme', 30, 33)]),
    part('R2', '4k7', 20, 10, []), part('R10', '1k', 40, 10, [{ ...t('R10', 40, 7), layer: 'F.Fab' }])
  ], [t('Rev. A', 34.5, 32.5), t('VBAT', 25.5, 30), t('EINGANG', 35.5, 30.2), { ...t('unten', 5, 35), layer: 'B.SilkS', mirror: true }, { ...t('Maß', 5, 5), layer: 'Dwgs.User' }])
  const l = list(b), g = (k: string) => l.rows.filter(r => r.group === k).map(r => r.text).sort().join()
  ok(g('board') === 'Rev. A,unten', `eigene Texte: ${g('board')}`)
  ok(g('names') === '+,EINGANG,Klemme,VBAT', `Namen und Anschlüsse: ${g('names')}`)
  ok(l.rows.find(r => r.text === 'VBAT')!.sub === 'J1 · Pin 1' && l.rows.find(r => r.text === '+')!.sub === 'J1 · Pin 1' && l.rows.find(r => r.text === 'EINGANG')!.sub === 'J1' && l.rows.find(r => r.text === 'Klemme')!.sub === 'J1 · Wert', 'zugehöriger Anschluss: über Netzname, Lage am Pad, Lage am Stecker, Wert')
  ok(!l.rows.some(r => r.text === 'Maß'), 'Zeichnungslagen gehören nicht zum Druck')
  ok(l.parts === 4 && l.printed === 2, `gedruckt ${l.printed} von ${l.parts}: Bezeichner nur auf F.Fab gilt als nicht gedruckt`)
  ok(l.rows.find(r => r.text === 'R2')!.hidden && !l.rows.find(r => r.text === 'R2')!.label && l.rows.find(r => r.text === 'R2')!.sub === '4k7', 'Bauteil ohne Bezeichner steht als ausgeblendet in der Liste')
  ok(sortRows(l.rows).filter(r => r.group === 'refs').map(r => r.text).join() === 'J1,R1,R2,R10', 'Bezeichner natürlich sortiert')
  ok(filterRows(l.rows, 'bottom', '').map(r => r.text).join() === 'unten' && filterRows(l.rows, 'hidden', '').length === 2 && filterRows(l.rows, 'all', '4K7').length === 1 && filterRows(l.rows, 'all', 'pin 1').length === 2, 'Filter und Suche (Wert, Anschluss)')
}

console.log('Achtung')
{
  const f = [part('R1', '10k', 10, 10, [t('R1', 10, 7.5)]), part('U1', 'IC', 30, 20, [])]
  const warn = (x: TextItem, more: Partial<Board> = {}) => row(board(f, [x], more), 't0').warns.map(w => w.k).join()
  ok(warn(t('X', 20, 30)) === '', 'frei stehender Text ohne Warnung')
  ok(warn(t('X', 8.5, 10)) === 'pad' || warn(t('X', 8.5, 10)) === 'pad,body', 'auf einem Pad')
  ok(warn({ ...t('X', 8.5, 10), layer: 'B.SilkS' }) === '', 'das SMD-Pad der anderen Seite stört nicht')
  ok(warn(t('X', 30, 20)) === 'body', 'unter dem Bauteilkörper')
  ok(row(board([{ ...f[1], dnp: true }], [t('X', 30, 20)]), 't0').warns.length === 0, 'nicht bestücktes Bauteil verdeckt nichts')
  ok(warn(t('RAND', 59.5, 30)) === 'edge', 'über die Kante')
  ok(warn(t('X', 20, 30), { outline: [board([]).outline[0], [{ x: 18, y: 28 }, { x: 22, y: 28 }, { x: 22, y: 32 }, { x: 18, y: 32 }]] }) === 'edge', 'im Ausschnitt')
  ok(warn({ ...t('X', 20, 30), size: 0.5, thickness: 0.15 }) === 'small' && warn({ ...t('X', 20, 30), thickness: 0.08 }) === 'small', 'zu klein bzw. zu dünn')
  const via = { at: { x: 20, y: 30 }, d: 1, drill: 0.4, net: 1 }
  ok(warn(t('X', 20, 30), { vias: [via] }) === '' && warn(t('X', 20, 30), { vias: [{ ...via, tentTop: false }] }) === 'pad', 'nur das offene Via stört den Druck')
  const two = list(board(f, [t('AB', 20, 30), t('CD', 20.5, 30.2), t('EF', 20, 34)])).rows.filter(r => r.warns.some(w => w.k === 'text')).map(r => r.text)
  ok(two.join() === 'AB,CD', 'zwei Texte übereinander, der dritte nicht')
}

console.log('Ausblenden')
{
  const b = board([part('R1', '10k', 10, 10, [t('R1', 10, 7.5)])], [t('Rev. A', 50, 36), { ...t('Kupfer', 20, 30), layer: 'F.Cu' }])
  const all: Label[] = [{ k: 'text', i: 0 }, { k: 'text', i: 1 }, { k: 'ref', fp: 0, t: 0 }], h = hideLabels(b, all, true)
  ok(all.every(l => isOff(labelText(h, l)!.layer)) && allLabels(h).length === 0 && !labelAt(h, { x: 50, y: 36 }, 1), 'ausgeblendet: im Layout nicht mehr anklickbar')
  const n = (x: Board, layer: string) => JSON.stringify(layerArt(x, layer)).length
  ok(n(h, 'F.SilkS') < n(b, 'F.SilkS') && n(h, 'F.SilkS') === n(board([part('R1', '10k', 10, 10, [])]), 'F.SilkS'), 'ausgeblendet: der Bestückungsdruck der 3D-Ansicht ist leer')
  const r = list(h).rows
  ok(r.length === 3 && r.every(x => x.hidden && !x.warns.length) && r.find(x => x.text === 'Kupfer')!.kind === 'Cu' && list(h).printed === 0, 'Liste zeigt sie als ausgeblendet, Kupferschrift bleibt Kupferschrift')
  const back = hideLabels(h, all, false)
  ok(JSON.stringify(back.texts) === JSON.stringify(b.texts) && JSON.stringify(back.footprints[0].texts) === JSON.stringify(b.footprints[0].texts), 'einblenden stellt Lage und Maße genau wieder her')
  ok(hideLabels(b, all, false) === b, 'nichts zu tun: dieselbe Platine')
  const k = importBoard('x.kicad_pcb', new TextEncoder().encode(exportKicadPcb(h))), kl = labelList(k, pk)
  ok(!k.texts.some(x => /SilkS|\.Cu/.test(x.layer)) && !k.footprints[0].texts.some(x => /SilkS/.test(x.layer)), 'über KiCad und zurück bleibt es ungedruckt')
  ok(kl.rows.some(x => x.text === 'Rev. A' && x.hidden), 'und steht weiter als ausgeblendet in der Liste')
}

console.log('Bezeichner drucken und ordnen')
{
  const b = board([part('R1', '10k', 10, 10, [t('R1', 10, 7.5, { size: 1.2, thickness: 0.18 })]), part('R2', '4k7', 20, 10, [])])
  const p = printRef(b, 1, bodyBoxes(partBodies(b, pk))), x = p.board.footprints[1].texts[0]
  ok(!p.stuck && x.text === 'R2' && x.size === 1.2 && x.thickness === 0.18 && !row(p.board, 'r1.0').warns.length, 'fehlender Bezeichner: Größe wie die anderen, freie Stelle')
  ok(printRef(b, 0).board === b, 'vorhandener Bezeichner bleibt')
  // R1 liegt auf seinem Pad, darüber steht ein Körper: dorthin darf er nicht
  const c = board([part('R1', '10k', 10, 10, [t('R1', 11.5, 10)]), part('U1', 'IC', 10, 7.6, [t('U1', 10, 5)])]), bodies = bodyBoxes(partBodies(c, pk)), a = arrangeRefs(c, undefined, bodies)
  const boxOf = (z: Board, i: number) => textBox(z.footprints[i].texts[0]), hit = (q: ReturnType<typeof textBox>, o: typeof bodies[number]) => q.minX < o.maxX && q.maxX > o.minX && q.minY < o.maxY && q.maxY > o.minY
  ok(a.moved >= 1 && !a.stuck.length && list(a.board).rows.every(r => !r.warns.length) && !bodies.some(o => hit(boxOf(a.board, 0), o)), 'weicht Pads und Körpern aus')
  ok(arrangeRefs(a.board, undefined, bodies).moved === 0, 'zweites Ordnen ändert nichts mehr')
  const l = arrangeRefs(setLabelLock(c, [{ k: 'ref', fp: 0, t: 0 }], true), undefined, bodies)
  ok(l.locked === 1 && l.board.footprints[0].texts[0].at.x === 11.5, 'gesperrter Bezeichner bleibt stehen und wird gezählt')
  ok(arrangeRefs(c, [0], bodies).board.footprints[1].texts[0] === c.footprints[1].texts[0], 'nur die auffälligen: der andere bleibt')
  // Loch in der Platine rechts, Rand links: Der Umriss zählt, nicht das umschließende Rechteck
  const L: Board = { ...c, outline: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 11 }, { x: 0, y: 11 }]] }, m = arrangeRefs(L, undefined, bodies)
  ok(list(m.board).rows.every(r => !r.warns.some(w => w.k === 'edge')), 'bleibt innerhalb des wirklichen Umrisses')
}

console.log('Große Platine')
{
  const fs = Array.from({ length: 500 }, (_, i) => part('R' + (i + 1), '10k', 5 + (i % 25) * 8, 5 + Math.floor(i / 25) * 8, [t('R' + (i + 1), 5 + (i % 25) * 8, 5 + Math.floor(i / 25) * 8 - 2.2)]))
  const b = board(fs, [], { outline: [[{ x: 0, y: 0 }, { x: 210, y: 0 }, { x: 210, y: 170 }, { x: 0, y: 170 }]], bbox: { minX: 0, minY: 0, maxX: 210, maxY: 170 } })
  list(b); const t0 = performance.now(), l = list(b), ms = performance.now() - t0
  ok(l.rows.length === 500 && ms < 400, `500 Bezeichner geprüft in ${ms.toFixed(0)} ms`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nBeschriftungsliste: alles in Ordnung'); if (failed) process.exit(1)
