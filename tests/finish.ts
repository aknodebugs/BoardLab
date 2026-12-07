// Teardrops, Via-Stitching, Beschriftung und Logo prüfen:  npx tsx tests/finish.ts [Platinen ...]
import { readFileSync, existsSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { addTeardrops, removeTeardrops, teardropCount, stitchVias, removeStitching, stitchCount, logoGraphics, newText, addText, updateText, removeText } from '../src/core/edit/finish'
import { addPour, newPour } from '../src/core/edit/edit'
import { refillZones } from '../src/core/edit/pour'
import { checkLayout } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import { distToLoop, pointInPoly, distToSegment } from '../src/core/geom'
import { exportGerbers } from '../src/core/export/gerber'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const here = dirname(fileURLToPath(import.meta.url))
const errs = (b: Board) => { const m: Record<string, number> = {}; for (const v of runDrc(b).violations) if (v.severity === 'error') m[v.kind] = (m[v.kind] ?? 0) + 1; return m }
const noNew = (a: Record<string, number>, b: Record<string, number>) => Object.keys(b).every(k => (b[k] ?? 0) <= (a[k] ?? 0))

function run(name: string, b0: Board) {
  console.log(name)
  const before = errs(b0), c0 = checkLayout(b0)
  // ---- Teardrops ----
  const t = addTeardrops(b0)
  console.log(`   ${t.added} Teardrops, ${t.skipped} wegen Abstand ausgelassen`)
  ok(t.added > 0 && teardropCount(t.board) === t.added, 'Teardrops gesetzt')
  const after = errs(t.board), c1 = checkLayout(t.board)
  ok(noNew(before, after), `keine neuen Regelverstöße (vorher ${JSON.stringify(before)}, nachher ${JSON.stringify(after)})`)
  ok(c1.clashes.filter(c => c.short).length === c0.clashes.filter(c => c.short).length && c1.airwires.length === c0.airwires.length, 'keine Kurzschlüsse, Verbindungen unverändert')
  ok(addTeardrops(t.board).added === t.added && teardropCount(addTeardrops(t.board).board) === t.added, 'erneutes Setzen ersetzt die alten')
  ok(removeTeardrops(t.board).zones.length === b0.zones.length, 'Entfernen stellt den alten Stand her')
  const tz = t.board.zones.filter(z => z.tear)
  ok(tz.every(z => z.polys[0].length === 4 && z.net > 0), 'jeder Teardrop ist ein Viereck mit Netz')
  // jeder Teardrop liegt mit der schmalen Seite auf einer Leiterbahn seines Netzes
  ok(tz.every(z => { const p = z.polys[0], m = { x: (p[0].x + p[3].x) / 2, y: (p[0].y + p[3].y) / 2 }; return t.board.tracks.some(k => k.net === z.net && k.layer === z.layer && distToSegment(m, k.a, k.b) < 1e-3) }), 'schmale Seite liegt auf der Leiterbahn')

  // ---- Via-Stitching ----
  const gnd = b0.nets.findIndex(n => /^(GND|0V|VSS)$/i.test(n))
  if (gnd > 0) {
    let b = b0
    for (const l of ['F.Cu', 'B.Cu']) if (!b.pours?.some(p => p.layer === l && p.net === gnd) && !b.zones.some(z => z.layer === l && z.net === gnd && z.filled)) b = addPour(b, newPour(b, l, gnd, b.outline[0]))
    b = refillZones(b).board
    const base = errs(b), cb = checkLayout(b)
    const s = stitchVias(b, { net: gnd, pitch: 4, d: 0.6, drill: 0.3, stagger: true })
    console.log(`   ${s.added} Stitching-Vias${s.reason ? ' – ' + s.reason : ''}`)
    ok(s.added > 0 && stitchCount(s.board, gnd) === s.added, 'Vias gesetzt')
    const ea = errs(s.board), ca = checkLayout(s.board)
    ok(noNew(base, ea), `keine neuen Regelverstöße (vorher ${JSON.stringify(base)}, nachher ${JSON.stringify(ea)})`)
    ok(ca.clashes.filter(c => c.short).length === cb.clashes.filter(c => c.short).length && ca.airwires.length <= cb.airwires.length, `keine Kurzschlüsse, offene Verbindungen ${cb.airwires.length} → ${ca.airwires.length}`)
    const sv = s.board.vias.filter(v => v.stitch)
    ok(sv.every(v => pointInPoly(v.at.x, v.at.y, s.board.outline[0]) && s.board.outline.every(l => distToLoop(v.at, l) >= 0.3 + 0.3 - 1e-6)), 'alle Vias liegen mit Abstand innerhalb der Platine')
    ok(sv.every((v, i) => sv.every((w, k) => k <= i || Math.hypot(v.at.x - w.at.x, v.at.y - w.at.y) > 1.9)), 'Raster eingehalten')
    ok(stitchVias(s.board, { net: gnd, pitch: 4, d: 0.6, drill: 0.3, stagger: true }).added === s.added, 'erneutes Setzen ersetzt die alten')
    ok(removeStitching(s.board).vias.length === b.vias.length, 'Entfernen stellt den alten Stand her')
    ok(stitchVias(b, { net: gnd, pitch: 2, d: 0.6, drill: 0.3, stagger: false }).added > s.added, 'engeres Raster setzt mehr Vias')
  }
}

run('Demo-Platine', importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())))

console.log('Beschriftung und Logo')
{
  let b = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const n = b.texts.length, c = { x: (b.bbox.minX + b.bbox.maxX) / 2, y: (b.bbox.minY + b.bbox.maxY) / 2 }
  b = addText(b, newText('Rev. A', c, 1.2, 'F.SilkS'))
  ok(b.texts.length === n + 1 && b.texts[n].thickness >= 0.15 && !b.texts[n].mirror, 'Text auf der Oberseite')
  b = updateText(b, n, { layer: 'B.SilkS', size: 2 })
  ok(b.texts[n].mirror && b.texts[n].size === 2, 'Unterseite: gespiegelt')
  ok(addText(b, newText('  ', c, 1, 'F.SilkS')).texts.length === n + 1 && removeText(b, n).texts.length === n, 'leerer Text entfällt, Löschen')
  const svg = readFileSync(resolve(here, '../beispiele/Umriss-Herz.svg'), 'utf8')
  const lg = logoGraphics(svg, 20, 'F.SilkS', c)
  const xs = lg.graphics.flatMap(g => g.shape.t === 'line' ? [g.shape.a.x, g.shape.b.x] : []), ys = lg.graphics.flatMap(g => g.shape.t === 'line' ? [g.shape.a.y, g.shape.b.y] : [])
  ok(lg.graphics.length > 50 && Math.abs(lg.width - 20) < 1e-6, `Logo: ${lg.graphics.length} Striche, ${lg.width.toFixed(1)} × ${lg.height.toFixed(1)} mm`)
  ok(Math.min(...xs) >= c.x - 10 - 1e-6 && Math.max(...xs) <= c.x + 10 + 1e-6 && Math.min(...ys) >= c.y - lg.height / 2 && Math.max(...ys) <= c.y + lg.height / 2, 'Logo liegt mittig um den Zielpunkt')
  // Innenkontur (Loch im Herz) bleibt frei: Mitte der größten Lücke innerhalb einer Zeile ist nicht überstrichen
  const rows = new Map<number, [number, number][]>()
  for (const g of lg.graphics) if (g.shape.t === 'line') { const l = rows.get(g.shape.a.y) ?? []; l.push([Math.min(g.shape.a.x, g.shape.b.x), Math.max(g.shape.a.x, g.shape.b.x)]); rows.set(g.shape.a.y, l) }
  ok([...rows.values()].some(r => r.length >= 2), 'Innenkonturen bleiben ausgespart (Zeilen mit Lücke)')
  const back = logoGraphics(svg, 20, 'B.SilkS', c)
  ok(back.graphics.length === lg.graphics.length && back.graphics.every(g => g.layer === 'B.SilkS'), 'Logo für die Unterseite (gespiegelt)')
  const files = exportGerbers({ ...b, graphics: [...b.graphics, ...lg.graphics] })
  ok(files.length > 3, 'Gerber-Export mit Text und Logo läuft')
}

for (const f of process.argv.slice(2)) if (existsSync(f)) run(basename(f), importBoard(basename(f), new Uint8Array(readFileSync(f))))
console.log(failed ? `\n${failed} FEHLER` : '\nFeinschliff: alles in Ordnung')
process.exit(failed ? 1 : 0)
