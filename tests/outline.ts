// Umriss aus SVG/DXF prüfen:  npx tsx tests/outline.ts [Dateien ...]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { applyOutline, importOutline, svgPath } from '../src/core/import/outlineFile'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { polyArea } from '../src/core/geom'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 0.02) => Math.abs(a - b) < e
const area = (p: { x: number; y: number }[]) => Math.abs(polyArea(p))

console.log('SVG')
const s1 = importOutline('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="30mm" viewBox="0 0 500 300"><rect x="0" y="0" width="500" height="300" rx="50"/><circle cx="100" cy="150" r="20"/><g transform="translate(350 100)"><path d="M0 0 h60 v60 h-60 z"/></g><text x="5" y="5">Hallo</text></svg>')
ok(near(s1.width, 50) && near(s1.height, 30) && s1.cutouts.length === 2, 'Größe aus width/viewBox (50 × 30 mm), zwei Ausschnitte')
ok(near(area(s1.outline), 50 * 30 - (4 - Math.PI) * 25, 0.5) && near(area(s1.cutouts[0]), 36, 0.1) && near(area(s1.cutouts[1]), Math.PI * 4, 0.1), 'gerundete Ecken, Rechteck in verschobener Gruppe und Kreis stimmen in der Fläche')
ok(s1.notes.some(n => /Text/.test(n)), 'Text wird gemeldet statt stillschweigend ausgelassen')
const heart = importOutline('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100mm" height="100mm"><path d="M50 90 C 10 60, 0 30, 25 15 C 40 5, 50 20, 50 30 C 50 20, 60 5, 75 15 C 100 30, 90 60, 50 90 Z"/></svg>', 40)
ok(near(heart.width, 40) && heart.outline.length > 40 && heart.cutouts.length === 0 && Math.min(...heart.outline.map(p => p.x)) === 0 && Math.min(...heart.outline.map(p => p.y)) === 0, 'Freiform (Herz) aus Kurven, auf 40 mm Breite skaliert, Ecke im Ursprung')
const px = importOutline('<svg xmlns="http://www.w3.org/2000/svg"><polygon points="0,0 96,0 96,48 0,48"/></svg>')
ok(near(px.width, 25.4) && near(px.height, 12.7) && px.notes.some(n => /96 Punkte/.test(n)), 'ohne Größenangabe: 96 Punkte je Zoll, mit Hinweis')
const lines = importOutline('<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><line x1="0" y1="0" x2="20" y2="0"/><line x1="20" y1="0" x2="20" y2="10"/><path d="M20 10 L0 10"/><line x1="0" y1="10" x2="0" y2="0"/></svg>')
ok(near(area(lines.outline), 200, 0.01), 'einzelne Linien werden zu einer Kontur verkettet')
const rot = importOutline('<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><rect x="10" y="10" width="40" height="20" transform="rotate(90 10 10)"/></svg>')
ok(near(rot.width, 20) && near(rot.height, 40), 'Drehung wird angewandt')
const arc = svgPath('M0 0 A10 10 0 0 1 20 0')[0]
ok(near(Math.min(...arc.map(p => p.y)), -10, 0.05) && near(arc[arc.length - 1].x, 20), 'Bogen im Pfad')
let msg = ''; try { importOutline('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="5" y2="5"/></svg>') } catch (e) { msg = (e as Error).message }
ok(/keine geschlossene Kontur/.test(msg), 'offene Zeichnung wird abgelehnt')

console.log('DXF')
const dxf = (ent: string, units = '4') => `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${units}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ent}0\nENDSEC\n0\nEOF\n`
const d1 = importOutline(dxf('0\nLWPOLYLINE\n90\n4\n70\n1\n10\n0\n20\n0\n10\n40\n20\n0\n42\n1\n10\n40\n20\n20\n10\n0\n20\n20\n0\nCIRCLE\n10\n10\n20\n10\n40\n3\n'))
ok(near(d1.width, 50) && near(d1.height, 20) && near(area(d1.outline), 800 + Math.PI * 50, 1) && d1.cutouts.length === 1 && near(area(d1.cutouts[0]), Math.PI * 9, 0.2), 'geschlossene Polylinie mit Bogen (Halbkreis rechts) und Kreis als Ausschnitt')
const d2 = importOutline(dxf('0\nLINE\n10\n0\n20\n0\n11\n1\n21\n0\n0\nLINE\n10\n1\n20\n0\n11\n1\n21\n1\n0\nLINE\n10\n1\n20\n1\n11\n0\n21\n1\n0\nLINE\n10\n0\n20\n1\n11\n0\n21\n0\n', '1'))
ok(near(d2.width, 25.4) && near(d2.height, 25.4), 'Einheit Zoll wird umgerechnet')

console.log('Auf die Platine')
const b = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const nb = applyOutline(b, s1, { x: b.bbox.minX, y: b.bbox.minY })
ok(nb.outline.length === 3 && near(nb.bbox.maxX - nb.bbox.minX, 50) && near(nb.outline[0][0].x - b.bbox.minX, s1.outline[0].x) && b.outline.length !== 3 && nb.edited === true, 'Umriss und Ausschnitte gesetzt, an der bisherigen Ecke; alte Platine unverändert')
for (const f of process.argv.slice(2)) { try { const o = importOutline(readFileSync(f, 'utf8')); console.log(`  ${basename(f)}: ${o.width.toFixed(2)} × ${o.height.toFixed(2)} mm, ${o.outline.length} Ecken, ${o.cutouts.length} Ausschnitte${o.notes.length ? ' – ' + o.notes.join(' ') : ''}`) } catch (e) { console.log(`  ${basename(f)}: ${(e as Error).message}`) } }
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
