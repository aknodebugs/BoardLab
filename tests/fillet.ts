// Ecken der Platine abrunden:  npx tsx tests/fillet.ts
import { filletCorner, filletAll, cornerInfo, roundBoardCorner, roundAllCorners, boardCornerAt } from '../src/core/edit/fillet'
import { rectOutline, roundedOutline } from '../src/core/edit/edit'
import { importBoard } from '../src/core/importBoard'
import { boardStep } from '../src/core/export/step'
import type { Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const area = (p: Vec2[]) => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y }, 0) / 2)
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol
/** größter Abstand eines Bogenpunkts vom Kreis um c mit Radius r */
const offCircle = (pts: Vec2[], c: Vec2, r: number) => Math.max(...pts.map(p => Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - r)))

console.log('Einzelne Ecke')
const rect = rectOutline(0, 0, 50, 30)
{
  const f = filletCorner(rect, 0, 5)
  ok(f.ok && f.corner?.kind === 'sharp' && near(f.corner.angle, 90, 1e-9), 'rechte Ecke erkannt (90°)')
  // Fläche: Rechteck minus (r² − πr²/4)
  ok(near(area(f.pts), 1500 - (25 - Math.PI * 25 / 4), 0.05), `Fläche stimmt (${area(f.pts).toFixed(3)} mm²)`)
  const arc = f.pts.filter(p => p.x < 5 - 1e-9 && p.y < 5 - 1e-9 || (near(p.x, 5, 1e-9) && near(p.y, 0, 1e-9)) || (near(p.x, 0, 1e-9) && near(p.y, 5, 1e-9)))
  ok(offCircle(arc, { x: 5, y: 5 }, 5) < 1e-9, 'alle Bogenpunkte liegen auf dem Kreis um (5|5), R 5')
  ok(f.pts.some(p => near(p.x, 5, 1e-9) && near(p.y, 0, 1e-9)) && f.pts.some(p => near(p.x, 0, 1e-9) && near(p.y, 5, 1e-9)), 'Bogen setzt tangential an beiden Kanten an')
  const chords = f.pts.map((p, i) => Math.hypot(f.pts[(i + 1) % f.pts.length].x - p.x, f.pts[(i + 1) % f.pts.length].y - p.y)).filter(d => d < 1)
  ok(Math.max(...chords) <= 0.151, 'Sehnen höchstens 0,15 mm (glatt in Gerber und STEP)')
}
{
  const f = filletCorner(rect, 1, 31)
  ok(!f.ok && /höchstens 30 mm/.test(f.why ?? ''), `zu großer Radius wird abgelehnt: ${f.why}`)
  const g = filletCorner(rect, 1, 30)
  ok(g.ok, 'Radius = kürzere Kante passt gerade noch')
}
{
  // spitze Ecke 60° (Dreieck) und stumpfe 135° (abgeschrägtes Rechteck)
  const tri = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 20 * Math.sqrt(3) }]
  const f = filletCorner(tri, 0, 3)
  ok(f.ok && near(f.corner!.angle, 60, 1e-6), 'Dreiecksecke 60° gerundet')
  const t = 3 / Math.tan(Math.PI / 6)
  ok(f.pts.some(p => near(p.x, t, 1e-9) && near(p.y, 0, 1e-9)), `Tangentenpunkt bei ${t.toFixed(3)} mm von der Spitze`)
  const cham = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 30, y: 30 }, { x: 0, y: 30 }]
  const g = filletCorner(cham, 2, 2)
  ok(g.ok && near(g.corner!.angle, 135, 1e-6), 'stumpfe Ecke 135° gerundet')
}
{
  // Innenecke (L-Form)
  const L = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 15 }, { x: 15, y: 15 }, { x: 15, y: 30 }, { x: 0, y: 30 }]
  const f = filletCorner(L, 3, 4)
  ok(f.ok && near(area(f.pts), area(L) + (16 - Math.PI * 4), 0.05), 'Innenecke: Hohlkehle füllt Material auf (Fläche wächst um r² − πr²/4)')
  ok(offCircle(f.pts.filter(p => p.x > 15 + 1e-9 && p.y > 15 + 1e-9 && p.x < 19 + 1e-9 && p.y < 19 + 1e-9), { x: 19, y: 19 }, 4) < 1e-9, 'Mittelpunkt der Hohlkehle bei (19|19)')
}

console.log('Rundung ändern')
{
  const a = filletCorner(rect, 2, 5).pts
  const k = a.findIndex(p => p.x > 46 && p.y > 26 && p.x < 50 && p.y < 30)
  const c = cornerInfo(a, k)
  ok(c?.kind === 'arc' && near(c.radius!, 5, 0.01) && near(c.tip.x, 50, 1e-6) && near(c.tip.y, 30, 1e-6), `Klick auf den Bogen erkennt die Rundung (R ${c?.radius?.toFixed(3)}, Spitze 50|30)`)
  const b = filletCorner(a, k, 8)
  ok(b.ok && near(area(b.pts), 1500 - (64 - Math.PI * 16), 0.05), 'neuer Radius 8 ersetzt den alten')
  const k2 = b.pts.findIndex(p => p.x > 44 && p.y > 24 && p.x < 50 && p.y < 30 && !(near(p.x, 50, 1e-9) || near(p.y, 30, 1e-9)))
  const sharp = filletCorner(b.pts, k2, 0)
  ok(sharp.ok && sharp.pts.length === 4 && near(area(sharp.pts), 1500, 1e-6), 'Radius 0 macht die Ecke wieder spitz – Rechteck wie vorher')
  // Rechteck mit runden Ecken aus „Rechteck setzen“ wird ebenfalls erkannt
  const rr = roundedOutline(0, 0, 50, 30, 3)
  const ci = cornerInfo(rr, 5)
  ok(ci?.kind === 'arc' && near(ci.radius!, 3, 0.01), `abgerundetes Rechteck: Rundung R 3 erkannt (${ci?.radius?.toFixed(3)})`)
  ok(filletCorner(rr, 5, 0).pts.length === rr.length - (rr.length / 4) + 1, 'eine Ecke davon wieder spitz, die anderen bleiben rund')
}

console.log('Alle Ecken')
{
  const f = filletAll(rect, 2)
  ok(f.done === 4 && f.skipped === 0 && near(area(f.pts), area(roundedOutline(0, 0, 50, 30, 2)), 0.02), 'alle vier Ecken mit R 2 – gleich wie das abgerundete Rechteck')
  const again = filletAll(f.pts, 2)
  ok(again.done === 0, 'schon gerundete Ecken werden nicht doppelt gerundet')
  const thin = filletAll(rectOutline(0, 0, 50, 3), 2)
  ok(thin.done === 0 && thin.skipped === 4, 'schmaler Steg (3 mm): R 2 passt nicht, Ecken bleiben (nicht kaputt gerundet)')
}

console.log('Auf der Platine')
{
  const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts"))
  (gr_rect (start 15 10) (end 25 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  const b = importBoard('f.kicad_pcb', new TextEncoder().encode(pcb))
  ok(b.outline.length === 2, 'Platine mit Umriss und Ausschnitt')
  const hit = boardCornerAt(b, { x: 25.2, y: 19.9 }, 0.5)
  ok(hit?.loop === 1, 'Klick neben die Ecke des Ausschnitts trifft den Ausschnitt')
  const r1 = roundBoardCorner(b, hit!.loop, hit!.i, 2)
  const onArc = r1.board.outline[1], mid = onArc[Math.floor(onArc.length / 2)]
  const arcHit = boardCornerAt(r1.board, { x: 23 + Math.SQRT1_2 * 2 + 0.02, y: 18 + Math.SQRT1_2 * 2 - 0.03 }, 0.1)
  ok(!!arcHit && cornerInfo(r1.board.outline[1], arcHit.i)?.kind === 'arc' && !!mid, 'Klick irgendwo auf den Bogen (zwischen zwei Stützpunkten) trifft die Rundung')
  ok(r1.ok && r1.board.outline[1].length > 4 && r1.board.outline[0].length === 4, `Ausschnittecke gerundet: „${r1.text}“`)
  const tipHit = boardCornerAt(r1.board, { x: 24.7, y: 19.7 }, 0.3)
  ok(!!tipHit && tipHit.loop === 1 && roundBoardCorner(r1.board, 1, tipHit.i, 0).board.outline[1].length === 4, 'Klick auf die frühere Spitze (neben dem Bogen) trifft die Rundung; R 0 macht sie wieder spitz')
  const all = roundAllCorners(b, 3)
  ok(all.done === 8 && all.board.bbox.maxX === 40, `alle 8 Ecken (Umriss und Ausschnitt) mit R 3 gerundet, Größe bleibt`)
  const st = boardStep(all.board, {})
  ok(/CLOSED_SHELL/.test(st.text) && st.text.length > 1000, 'STEP-Export der gerundeten Platine läuft')
}

console.log(failed ? `\n${failed} FEHLER` : '\nEcken runden: alles in Ordnung')
process.exit(failed ? 1 : 0)
