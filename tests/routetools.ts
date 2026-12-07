// Paralleles Verlegen und Mäander prüfen:  npx tsx tests/routetools.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { bundleRoutes, meanderForLength, meanderPoints, meanderTrack, offsetPolyline, pathLength, routesToTracks } from '../src/core/edit/routeTools'
import { addTracks } from '../src/core/edit/edit'
import { distToSegment } from '../src/core/geom'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) < e
type P = { x: number; y: number }
/** kleinster Abstand zweier Linienzüge (Mitte zu Mitte), grob abgetastet */
const gapOf = (a: P[], b: P[]) => { let d = Infinity; for (let i = 1; i < a.length; i++) for (let s = 0; s <= 20; s++) { const p = { x: a[i - 1].x + (a[i].x - a[i - 1].x) * s / 20, y: a[i - 1].y + (a[i].y - a[i - 1].y) * s / 20 }; for (let k = 1; k < b.length; k++) d = Math.min(d, distToSegment(p, b[k - 1], b[k])) } return d }

console.log('Versetzen')
const path = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 15, y: 5 }, { x: 15, y: 12 }]
const o1 = offsetPolyline(path, 1)
ok(o1.length === 4 && near(o1[0].x, 0) && near(o1[0].y, 1) && near(o1[3].x, 14) && near(o1[3].y, 12), 'Anfang und Ende liegen senkrecht neben dem Weg')
ok(near(gapOf(o1.slice(0, 2), path.slice(0, 2)), 1, 1e-3) && near(distToSegment(o1[1], path[1], path[2]), 1, 1e-6) && near(distToSegment(o1[2], path[2], path[3]), 1, 1e-6), 'Gehrung: der Abstand bleibt auch im 45°-Knick gleich')

console.log('Bündel')
const starts = [0, 1, 2, 3].map(i => ({ at: { x: 0, y: i * 2.54 }, net: i + 1, layer: 'F.Cu', w: 0.25 }))
const mid = [{ x: 8, y: 3.81 }, { x: 20, y: 3.81 }, { x: 26, y: 9.81 }]
const br = bundleRoutes(starts, mid, 0.2)
ok(br.length === 4 && br.every((r, i) => r.net === i + 1 && near(r.pts[0].x, 0) && near(r.pts[0].y, i * 2.54)), 'jede Bahn beginnt an ihrem Startpunkt und behält ihr Netz')
let minGap = Infinity; for (let i = 0; i < 4; i++) for (let k = i + 1; k < 4; k++) minGap = Math.min(minGap, gapOf(br[i].pts, br[k].pts))
ok(minGap > 0.45 - 1e-3, `nichts kreuzt, Mittenabstand überall mindestens Breite + Abstand (kleinster: ${minGap.toFixed(3)} mm)`)
const ends = br.map(r => r.pts[r.pts.length - 1])
ok(ends.every((e, i) => !i || near(Math.hypot(e.x - ends[i - 1].x, e.y - ends[i - 1].y), 0.45, 1e-6)), 'am Ende liegen die Bahnen im Raster Breite + Abstand nebeneinander')
ok(br.every(r => r.pts.slice(1).every((p, i) => { const dx = Math.abs(p.x - r.pts[i].x), dy = Math.abs(p.y - r.pts[i].y); return dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6 })), 'alle Stücke laufen waagrecht, senkrecht oder unter 45°')
const mixed = bundleRoutes([{ ...starts[0], w: 1 }, starts[1]], mid, 0.2), me = mixed.map(r => r.pts[r.pts.length - 1])
ok(near(Math.hypot(me[0].x - me[1].x, me[0].y - me[1].y), 0.5 + 0.2 + 0.125, 1e-4), 'unterschiedliche Breiten: freier Abstand zwischen den Kanten stimmt')
ok(bundleRoutes(starts, [{ x: 8, y: 3.81 }], 0.2).every(r => r.pts.length >= 2) && routesToTracks(br).length === br.reduce((s, r) => s + r.pts.length - 1, 0), 'schon der Sammelpunkt allein ergibt Bahnen; Umwandlung in Leiterbahnstücke')

console.log('Mäander')
const A = { x: 0, y: 0 }, B = { x: 20, y: 0 }
const m = meanderPoints(A, B, { amp: 2, pitch: 1, sides: 'both', chamfer: false })
ok(near(m[0].x, 0) && near(m[m.length - 1].x, 20) && Math.max(...m.map(p => p.y)) === 2 && Math.min(...m.map(p => p.y)) === -2 && m.every((p, i) => !i || p.x >= m[i - 1].x - 1e-9), 'läuft von a nach b, schlägt nach beiden Seiten gleich weit aus und nie zurück')
ok(pathLength(m) > 20 + 30 && near(pathLength(m), 20 + 2 * 2 + 18 * 4, 1e-6), `Länge wächst um den Ausschlag je Schenkel (${pathLength(m).toFixed(1)} mm statt 20)`)
const one = meanderPoints(A, B, { amp: 2, pitch: 1, sides: 'left', chamfer: false })
ok(Math.min(...one.map(p => p.y)) === 0 && Math.max(...one.map(p => p.y)) === 2 && near(one[one.length - 2].y, 0), 'eine Seite: bleibt auf seiner Seite und kommt auf die Linie zurück')
const ch = meanderPoints(A, B, { amp: 2, pitch: 1, sides: 'both', chamfer: true })
ok(ch.length > m.length && pathLength(ch) < pathLength(m) && ch.slice(1).every((p, i) => { const dx = Math.abs(p.x - ch[i].x), dy = Math.abs(p.y - ch[i].y); return dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6 }), 'abgeschrägte Ecken: nur 0°, 90° und 45°')
const diag = meanderPoints(A, { x: 10, y: 10 }, { amp: 1, pitch: 1, sides: 'both', chamfer: false })
ok(diag.length > 4 && near(diag[diag.length - 1].x, 10) && near(diag[diag.length - 1].y, 10), 'funktioniert auch auf schrägen Leiterbahnen')
ok(meanderPoints(A, { x: 1, y: 0 }, { amp: 2, pitch: 1, sides: 'both', chamfer: false }).length === 2, 'zu kurze Strecke bleibt, wie sie ist')
const fl = meanderForLength(A, B, { amp: 0, pitch: 1, sides: 'both', chamfer: true }, 50, 5)
ok(near(fl.length, 50, 0.05) && fl.amp > 0 && fl.amp < 5, `Ziellänge 50 mm wird getroffen (Ausschlag ${fl.amp} mm, ${fl.length.toFixed(2)} mm)`)
ok(meanderForLength(A, B, { amp: 0, pitch: 1, sides: 'both', chamfer: true }, 500, 2).amp === 2, 'unerreichbare Ziellänge: größter erlaubter Ausschlag')
const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const bd = addTracks(demo, [{ layer: 'F.Cu', a: { x: 200, y: 200 }, b: { x: 215, y: 200 }, w: 0.2, net: 3 }]), ti = bd.tracks.length - 1
const mt = meanderTrack(bd, ti, { amp: 1, pitch: 0.6, sides: 'both', chamfer: true })
ok(mt.added.length > 10 && mt.board.tracks.length === bd.tracks.length - 1 + mt.added.length && mt.added.every(i => mt.board.tracks[i].net === 3 && mt.board.tracks[i].w === 0.2 && mt.board.tracks[i].layer === 'F.Cu'), 'Leiterbahn wird durch die Mäanderstücke ersetzt (Netz, Breite, Lage bleiben)')
ok(near(mt.board.tracks[mt.added[0]].a.x, 200) && near(mt.board.tracks[mt.added[mt.added.length - 1]].b.x, 215) && bd.tracks.length === demo.tracks.length + 1, 'Anfang und Ende bleiben, wo sie waren; die alte Platine bleibt unverändert')
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
