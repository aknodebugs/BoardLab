// Umriss aus SVG/DXF prüfen:  npx tsx tests/outline.ts [Dateien ...]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { applyOutline, importLoops, importOutline, svgPath } from '../src/core/import/outlineFile'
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

{ // Gruppen gehen nicht auf
  const svg = (s: string) => importOutline(`<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">${s}</svg>`), r = '<rect x="10" y="10" width="40" height="20"/>'
  const a = svg(`<g></g></g></g></g>${r}`), b = svg(`<g transform="scale(2)"></defs></g>${r}`), c = svg(`<g transform="scale(2)"><g></g></g>${r}`)
  ok(near(a.width, 40) && near(a.height, 20) && a.notes.some(n => /fehlerhaft aufgebaut \(3 schließende/.test(n)), 'überzähliges </g>: Kontur stimmt, mit Hinweis')
  ok(near(b.width, 40) && b.notes.some(n => /fehlerhaft/.test(n)) && near(c.width, 40) && !c.notes.some(n => /fehlerhaft/.test(n)), 'fremdes schließendes Element schließt keine Gruppe; saubere Datei ohne Hinweis')
}

console.log('SVG: Pfade in Kurzschreibweise')
const same = (a: { x: number; y: number }[][], b: { x: number; y: number }[][]) => a.length === b.length && a.every((l, i) => l.length === b[i].length && l.every((p, k) => near(p.x, b[i][k].x, 1e-9) && near(p.y, b[i][k].y, 1e-9)))
ok(same(svgPath('M0 0a10 10 0 0110 10'), svgPath('M 0 0 a 10 10 0 0 1 10 10')), 'Bogenschalter ohne Trennzeichen')
ok(same(svgPath('M0 0a10 10 0 0110 10 5 5 0 01-5 5z'), svgPath('M0 0 a10 10 0 0 1 10 10 a5 5 0 0 1 -5 5 Z')), 'mehrere Bögen hintereinander ohne neuen Befehl')
ok(same(svgPath('M1 2 3.5.5'), [[{ x: 1, y: 2 }, { x: 3.5, y: 0.5 }]]) && same(svgPath('M1-2.5L.5-1e1'), [[{ x: 1, y: -2.5 }, { x: 0.5, y: -10 }]]), 'Zahlen ohne Trennzeichen')
{
  const a = svgPath('M0 0A25 25 0 0 1 50 0')[0], e = Math.max(...a.slice(1).map((p, i) => 25 - Math.hypot((p.x + a[i].x) / 2 - 25, (p.y + a[i].y) / 2)))
  ok(e > 0 && e < 0.0011, `Bogen r = 25 mm: Sehnen weichen höchstens ${e.toFixed(4)} mm ab`)
  const big = svgPath('M0 0A1 1 0 0 1 2 0', 100)[0], eb = Math.max(...big.slice(1).map((p, i) => 100 - 100 * Math.hypot((p.x + big[i].x) / 2 - 1, (p.y + big[i].y) / 2)))
  ok(eb < 0.0011, `auch wenn eine Einheit 100 mm sind (${eb.toFixed(4)} mm)`)
}
ok(svgPath('M0 0L10 0A5 5 0 0 1 10 0L10 10Z')[0].every(p => Number.isFinite(p.x) && Number.isFinite(p.y)) && svgPath('M0 0L10 0A5 5 0 0 1 10 0L10 10Z')[0].length === 4, 'Bogen mit gleichem Anfang und Ende entfällt, keine ungültigen Punkte')
ok(svgPath('M0 0L10 0L10 10L7')[0].length === 3 && svgPath('M0 0L5 5Z 7 7').length === 1 && svgPath('').length === 0 && svgPath('M0 0L5 0A5 5 0 0 1')[0].length === 2, 'Fehler im Pfad: alles davor gilt, keine Endlosschleife')
ok(same(svgPath('M0 0Q5 5 10 0S15 5 20 0'), svgPath('M0 0Q5 5 10 0C10 0 15 5 20 0')) && same(svgPath('M0 0Q5 5 10 0T20 0'), svgPath('M0 0Q5 5 10 0Q15-5 20 0')), 'S knüpft nicht an eine Q-Kurve an, T schon')

console.log('SVG: Größe')
const size = (attr: string) => importOutline(`<svg xmlns="http://www.w3.org/2000/svg" ${attr}><rect width="100" height="50"/></svg>`)
{
  const a = size('width="100%" height="50mm" viewBox="0 0 100 50"'), c = size('height="25mm" viewBox="0 0 100 50"'), d = size('width="80mm" viewBox="0 0 100 50"')
  ok(near(a.width, 100) && near(a.height, 50) && near(c.width, 50) && near(c.height, 25) && near(d.width, 80) && near(d.height, 40), 'nur Höhe oder nur Breite in mm: das andere Maß folgt')
  const e = size('width="100mm" height="100mm" viewBox="0 0 100 50"'), n = size('width="100mm" height="100mm" preserveAspectRatio="none" viewBox="0 0 100 50"')
  ok(near(e.width, 100) && near(e.height, 50) && near(n.height, 100), 'anderes Seitenverhältnis: unverzerrt, außer die Datei verlangt es')
  ok([size('viewBox="0 0 100 50"'), size('width="100" height="50" viewBox="0 0 100 50"'), size('width="100px" height="50px" viewBox="0 0 100 50"')].every(x => near(x.width, 25.4 * 100 / 96) && x.notes.some(q => /96 Punkte/.test(q))) && [a, c, d, e].every(x => !x.notes.length), 'ohne Maß in mm steht immer die Annahme dabei, sonst nie')
  const u = importOutline('<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="40mm" viewBox="0 0 80 40"><rect width="80" height="40"/><svg x="10" y="10" width="20" height="10" viewBox="0 0 200 100"><rect x="0" y="0" width="100" height="50"/></svg><use href="#x"/></svg>')
  ok(u.cutouts.length === 1 && near(area(u.cutouts[0]), 50) && near(Math.min(...u.cutouts[0].map(p => p.x)), 10) && u.notes.some(q => /Verweis/.test(q)), 'Zeichnung in der Zeichnung wird richtig eingepasst, Verweise werden gemeldet')
}

console.log('Konturen')
const svg = (inner: string, k = 0) => importOutline(`<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">${inner}</svg>`, k)
{
  const B = '<rect width="50" height="40"/>'
  const dup = svg(B + B + '<rect x="10" y="10" width="5" height="5"/>'.repeat(2)); ok(dup.outline.length === 4 && dup.cutouts.length === 1 && !dup.notes.length, 'doppelt gezeichnete Konturen zählen einmal')
  const over = svg(B + '<rect x="10" y="10" width="10" height="5"/><rect x="15" y="10" width="10" height="5"/>'); ok(over.cutouts.length === 1 && near(area(over.cutouts[0]), 75), 'zwei sich überdeckende Ausschnitte werden eine Öffnung')
  const notch = svg(B + '<rect x="45" y="10" width="10" height="5"/>'); ok(notch.cutouts.length === 0 && near(area(notch.outline), 2000 - 25) && near(notch.width, 50), 'Ausschnitt über den Rand wird eine Kerbe statt zu verschwinden')
  const far = svg(B + '<rect x="60" y="0" width="10" height="10"/><path d="M10 10L20 10"/>'); ok(far.cutouts.length === 0 && far.open === 1 && far.notes.some(n => /außerhalb/.test(n)) && far.notes.some(n => /10,00 \/ 10,00 mm/.test(n)), 'fremde Kontur und loser Strich werden mit Ort gemeldet: ' + far.notes.join(' '))
  const gap = (k: number) => svg(`<path d="M0 0H10V8H0V0.1"/>`, k); let e = ''; try { gap(100) } catch (x) { e = (x as Error).message }
  ok(near(area(gap(0).outline), 80, 0.6) && gap(0).open === 0 && /keine geschlossene/.test(e), 'Lücke von 0,1 mm wird geschlossen; auf das Zehnfache vergrößert (1 mm) nicht')
  const c = svg('<circle cx="50" cy="50" r="50"/>'); ok(Math.abs(area(c.outline) - Math.PI * 2500) < 1.2, `Kreis Ø 100 mm: Fläche ${area(c.outline).toFixed(2)} statt ${(Math.PI * 2500).toFixed(2)} mm² mit ${c.outline.length} Ecken`)
  const l = importLoops(`<svg viewBox="0 0 10 10" width="10mm"><rect width="10" height="10"/><rect width="10" height="10"/><rect x="2" y="2" width="3" height="3"/></svg>`, 20); ok(l.loops.length === 2 && near(l.width, 20) && near(area(l.loops[1]), 36), 'Logo: doppelte Kontur hebt sich nicht mehr auf')
}

console.log('DXF')
const dxf = (ent: string, units = '4') => `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${units}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ent}0\nENDSEC\n0\nEOF\n`
const d1 = importOutline(dxf('0\nLWPOLYLINE\n90\n4\n70\n1\n10\n0\n20\n0\n10\n40\n20\n0\n42\n1\n10\n40\n20\n20\n10\n0\n20\n20\n0\nCIRCLE\n10\n10\n20\n10\n40\n3\n'))
ok(near(d1.width, 50) && near(d1.height, 20) && near(area(d1.outline), 800 + Math.PI * 50, 1) && d1.cutouts.length === 1 && near(area(d1.cutouts[0]), Math.PI * 9, 0.2), 'geschlossene Polylinie mit Bogen (Halbkreis rechts) und Kreis als Ausschnitt')
const d2 = importOutline(dxf('0\nLINE\n10\n0\n20\n0\n11\n1\n21\n0\n0\nLINE\n10\n1\n20\n0\n11\n1\n21\n1\n0\nLINE\n10\n1\n20\n1\n11\n0\n21\n1\n0\nLINE\n10\n0\n20\n1\n11\n0\n21\n0\n', '1'))
ok(near(d2.width, 25.4) && near(d2.height, 25.4), 'Einheit Zoll wird umgerechnet')

const sq = '0\nLWPOLYLINE\n90\n4\n70\n1\n10\n0\n20\n0\n10\n1000\n20\n0\n10\n1000\n20\n500\n10\n0\n20\n500\n'
ok([['9', 25.4], ['13', 1], ['14', 100000], ['3', 1609344000], ['10', 914400]].every(([u, w]) => near(importOutline(dxf(sq, u as string)).width / Number(w), 1, 1e-6)), 'Einheiten mil (9), µm (13), dm (14), Meile (3), Yard (10)')
ok(near(importOutline(dxf(sq, '9')).height, 12.7) && !importOutline(dxf(sq, '9')).notes.length, '1000 × 500 mil = 25,4 × 12,7 mm, ohne Hinweis')
ok(/Kennzahl 77/.test(importOutline(dxf(sq, '77')).notes.join()) && /keine Einheit/.test(importOutline(dxf(sq, '0')).notes.join()) && /in Zoll/.test(importOutline(dxf(sq, '0').replace('9\n$INS', '9\n$MEASUREMENT\n70\n0\n9\n$INS')).notes.join()), 'unbekannte oder fehlende Einheit wird gesagt')
{
  // gespiegeltes Teil: Bögen und Polylinien stehen mit umgekehrter x-Achse (Extrusion 0,0,−1), Linien nicht
  const m = importOutline(dxf('0\nLINE\n10\n0\n20\n0\n11\n0\n21\n10\n0\nLINE\n10\n0\n20\n10\n11\n20\n21\n10\n0\nLINE\n10\n0\n20\n0\n11\n20\n21\n0\n0\nARC\n10\n-20\n20\n5\n40\n5\n50\n90\n51\n270\n210\n0\n220\n0\n230\n-1\n'))
  ok(near(m.width, 25) && near(area(m.outline), 200 + Math.PI * 12.5, 0.1), 'gespiegelter Bogen schließt an die Linien an')
  const pap = importOutline(dxf(sq.replace(/1000/g, '10').replace(/500/g, '5') + '0\nLWPOLYLINE\n67\n1\n90\n4\n70\n1\n10\n0\n20\n0\n10\n297\n20\n0\n10\n297\n20\n210\n10\n0\n20\n210\n'))
  ok(near(pap.width, 10), 'Rahmen im Papierbereich zählt nicht als Umriss')
  const bu = importOutline(dxf('0\nLWPOLYLINE\n90\n5\n70\n1\n10\n0\n20\n0\n10\n10\n20\n0\n42\n1\n10\n10\n20\n0\n10\n10\n20\n5\n10\n0\n20\n5\n'))
  ok(bu.outline.every(p => Number.isFinite(p.x + p.y)) && near(area(bu.outline), 50), 'Bogen ohne Länge in der Polylinie stört nicht')
}

console.log('Ausgeblendete Ebenen')
{
  const svg = (b: string) => importOutline(`<svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="30mm" viewBox="0 0 50 30">${b}</svg>`)
  const teil = '<rect x="1" y="1" width="40" height="20"/>', klein = '<rect x="5" y="5" width="4" height="4"/>', gross = '<rect x="0" y="0" width="50" height="30"/>'
  const only = (o: ReturnType<typeof importOutline>, n: number) => near(o.width, 40) && near(o.height, 20) && !o.cutouts.length && o.notes.some(x => (n === 1 ? /^Ein Element ist .*ausgeblendet/ : new RegExp(`^${n} Elemente sind `)).test(x))
  ok(only(svg(teil + `<g inkscape:groupmode="layer" style="opacity:1;display:none">${klein}</g>`), 1) && only(svg(`<g style="display:none"><g>${gross}${klein}</g></g>${teil}`), 2), 'ausgeblendete Ebene (style an der Gruppe) ist weder Ausschnitt noch Umriss')
  ok(only(svg(`${teil}<g display="none">${klein}</g>`), 1) && only(svg(`${teil}<g visibility="hidden">${klein}</g>`), 1), 'ebenso als Attribut display oder visibility')
  ok(only(svg(`<style>.st0{fill:none} .aus, #b7 { display : none; }</style>${teil}<rect class="st0 aus" x="5" y="5" width="4" height="4"/><g id="b7">${klein}</g>`), 2) && only(svg(`<style><![CDATA[.x{visibility:hidden}]]></style>${teil}<g class="x">${klein}</g>`), 1), 'ebenso über eine Formatvorlage')
  ok(svg(`${teil}<g visibility="hidden"><rect x="5" y="5" width="4" height="4" visibility="visible"/></g>`).cutouts.length === 1 && svg(`<style>.x{display:none}</style>${teil}<rect class="x" style="display:inline" x="5" y="5" width="4" height="4"/>`).cutouts.length === 1, 'wieder sichtbar Gemachtes zählt')
  const none = svg(teil + klein); ok(none.cutouts.length === 1 && !none.notes.length, 'ohne Ausgeblendetes kein Hinweis')
  // DXF: Ebene ausgeschaltet (Farbe negativ), gefroren (70, Bit 1), einzelnes Element unsichtbar (60)
  const box = (x: number, y: number, w: number, h: number, l: string, more = '') => `0\nLWPOLYLINE\n8\n${l}\n${more}90\n4\n70\n1\n10\n${x}\n20\n${y}\n10\n${x + w}\n20\n${y}\n10\n${x + w}\n20\n${y + h}\n10\n${x}\n20\n${y + h}\n`
  const tab = (l: [string, number, number][]) => `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n${l.map(([n, flag, color]) => `0\nLAYER\n2\n${n}\n70\n${flag}\n62\n${color}\n`).join('')}0\nENDTAB\n0\nENDSEC\n`
  const file = tab([['Teil', 0, 7], ['Hilfe', 0, -3], ['Rahmen', 1, 7]]) + dxf(box(0, 0, 40, 20, 'Teil') + box(5, 5, 4, 4, 'HILFE') + box(-5, -5, 60, 40, 'Rahmen') + box(20, 5, 4, 4, 'Teil', '60\n1\n'))
  ok(only(importOutline(file), 3), 'DXF: ausgeschaltete und gefrorene Ebenen und unsichtbare Elemente zählen nicht')
}

console.log('Auf die Platine')
const b = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const nb = applyOutline(b, s1, { x: b.bbox.minX, y: b.bbox.minY })
ok(nb.outline.length === 3 && near(nb.bbox.maxX - nb.bbox.minX, 50) && near(nb.outline[0][0].x - b.bbox.minX, s1.outline[0].x) && b.outline.length !== 3 && nb.edited === true, 'Umriss und Ausschnitte gesetzt, an der bisherigen Ecke; alte Platine unverändert')
for (const f of process.argv.slice(2)) { try { const o = importOutline(readFileSync(f, 'utf8')); console.log(`  ${basename(f)}: ${o.width.toFixed(2)} × ${o.height.toFixed(2)} mm, ${o.outline.length} Ecken, ${o.cutouts.length} Ausschnitte${o.notes.length ? ' – ' + o.notes.join(' ') : ''}`) } catch (e) { console.log(`  ${basename(f)}: ${(e as Error).message}`) } }
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
