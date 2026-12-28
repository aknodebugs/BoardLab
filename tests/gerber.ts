// Fertigungsdaten prüfen:  npx tsx tests/gerber.ts [datei.PcbDoc referenzordner]
// Ohne Argumente: Demo-Platine. Mit Referenzordner: Vergleich gegen Gerber-Dateien des Layoutprogramms.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Board } from '../src/core/model'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { exportGerbers, fabBlockers, defaultFabOptions, fabOptionsFor } from '../src/core/export/gerber'
import { readGerber, renderGerber, readExcellon } from '../src/core/export/gerberRead'
import { profileLoops, verifyFab, compareWithReference } from '../src/core/export/verify'
import { checkPackage } from '../src/core/export/packageCheck'
import { roundLoop } from '../src/core/export/roundHoles'
import { runDrc } from '../src/core/drc'
import { circlePoints } from '../src/core/geom'
import { textStrokes } from '../src/core/export/strokeFont'
import { Raster } from '../src/core/raster'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }

// ---------- Leser: Grundformen ----------
{
  const g = '%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,1.000000*%\n%ADD11R,2.000000X1.000000*%\nD10*\nX0Y0D02*\nX10000000Y0D01*\nD11*\nX5000000Y-5000000D03*\nG36*\nX0Y-8000000D02*\nX2000000Y-8000000D01*\nX2000000Y-10000000D01*\nX0Y-10000000D01*\nX0Y-8000000D01*\nG37*\n%LPC*%\nD10*\nX1000000Y-9000000D03*\nM02*\n'
  const r = new Raster(300, 300, -2, -2, 20)
  renderGerber(g, r)
  let a = 0; for (const v of r.data) a += v
  const area = a / 400, want = 10 * 1 + Math.PI * 0.25 + 2 * 1 + (4 - Math.PI * 0.25)
  ok(Math.abs(area - want) < 0.15, `Leser: Linie, Rechteck-Blitz, Fläche und helle Polarität → ${area.toFixed(2)} mm² (soll ${want.toFixed(2)})`)
  const arc = '%FSLAX44Y44*%\n%MOMM*%\n%ADD10C,0.2000*%\nD10*\nG75*\nX100000Y0D02*\nG03X0Y100000I-100000J0D01*\nM02*\n'
  const r2 = new Raster(300, 300, -2, -12, 20); const st = renderGerber(arc, r2)
  let b = 0; for (const v of r2.data) b += v
  ok(Math.abs(b / 400 - (Math.PI / 2 * 10 * 0.2 + Math.PI * 0.01)) < 0.12 && st.minY > -10.2 && st.maxX < 10.2, `Leser: Kreisbogen im Format 4.4 → ${(b / 400).toFixed(2)} mm² (soll ${(Math.PI / 2 * 10 * 0.2 + 0.03).toFixed(2)})`)
  const ex = readExcellon('M48\n;FILE_FORMAT=4:4\nMETRIC,LZ\nT01F00S00C0.3048\n%\nT01\nX0003048Y0022606\nY00381\nM30\n')
  ok(ex.length === 2 && Math.abs(ex[0].x - 3.048) < 1e-6 && Math.abs(ex[0].y + 22.606) < 1e-6 && Math.abs(ex[1].y + 38.1) < 1e-6 && Math.abs(ex[0].d - 0.3048) < 1e-6, 'Leser: Altium-Bohrdatei (führende Nullen, modale Koordinaten)')
}
// ---------- Schrift ----------
{
  const s = textStrokes({ layer: 'F.SilkS', text: 'R12', at: { x: 10, y: 10 }, rot: 0, size: 1.2, thickness: 0.15, mirror: false, justify: 'left', vAlign: 'bottom' })
  const xs = s.lines.flat().map(p => p.x), ys = s.lines.flat().map(p => p.y)
  ok(Math.min(...xs) >= 10 - 1e-9 && Math.max(...xs) < 10 + 3 * 1.2 && Math.abs(Math.min(...ys) - (10 - 1.2)) < 1e-9 && Math.abs(Math.max(...ys) - 10) < 1e-9, `Schrift: „R12" 1,2 mm hoch, ${(Math.max(...xs) - Math.min(...xs)).toFixed(2)} mm breit, auf der Grundlinie`)
  const m = textStrokes({ layer: 'B.SilkS', text: 'R12', at: { x: 10, y: 10 }, rot: 90, size: 1.2, thickness: 0.15, mirror: true, justify: 'left', vAlign: 'bottom' })
  ok(m.lines.flat().every(p => Number.isFinite(p.x) && Math.abs(p.x - 10) < 2 && Math.abs(p.y - 10) < 4), 'Schrift: gedreht und gespiegelt bleibt am Anker')
}

// ---------- Runde Ausschnitte ----------
{
  // Führungslöcher einer Buchse als Kreis im Bauteil (so liefert sie EasyEDA), ein freies Loch, ein großer runder und ein eckiger Ausschnitt
  const demo = importKicadPcb(demoKicadPcb(), 'Rund'), f = demo.footprints.find(x => x.ref === 'J1')!, ring = (x: number, y: number, d: number, n = 40) => circlePoints({ x, y }, d / 2, n)
  const box = [{ x: 60, y: 20 }, { x: 62, y: 20 }, { x: 62, y: 22 }, { x: 60, y: 22 }], pins = [ring(20, 20, 0.6), ring(26, 20, 0.6)]
  const b: Board = { ...demo, tracks: [], vias: [], zones: [], pours: undefined, texts: [], graphics: [], outline: [demo.outline[0], ...pins, ring(40, 20, 3.2), ring(50, 20, 8), box], footprints: [{ ...f, pads: f.pads.filter(p => p.type !== 'np_thru').map(p => ({ ...p, net: 0 })), graphics: pins.map(pts => ({ layer: 'Edge.Cuts', shape: { t: 'poly' as const, pts, w: 0.05, fill: false } })) }] }
  const files = exportGerbers(b), npth = files.find(x => x.role === 'Bohrungen nicht durchkontaktiert'), holes = npth ? readExcellon(npth.content) : []
  ok(holes.map(h => h.d.toFixed(2)).join() === '0.60,0.60,3.20', `runde Löcher bis 6,3 mm stehen in der Bohrdatei ohne Hülse: ${holes.map(h => `Ø ${h.d}`).join(', ')}`)
  { // Loch im Umriss und als Bohrung an derselben Stelle: einmal bohren
    const pad = { ...f.pads[0], num: '', type: 'np_thru' as const, shape: 'circle' as const, at: { x: 40, y: 20 }, size: { x: 3.2, y: 3.2 }, drill: { d: 3.2 }, layers: [], net: 0 }, both: Board = { ...b, footprints: b.footprints.map(x => ({ ...x, pads: [...x.pads, pad] })) }, out = exportGerbers(both)
    const d = readExcellon(out.find(x => x.role === 'Bohrungen nicht durchkontaktiert')!.content); ok(d.filter(h => Math.abs(h.d - 3.2) < 0.01).length === 1 && d.length === 3 && profileLoops(readGerber(out.find(x => x.role === 'Platinenkontur')!.content)).loops.length === 3, `Loch im Umriss und als Bohrung steht einmal in der Datei (${d.length})`)
  }
  const loops = profileLoops(readGerber(files.find(x => x.role === 'Platinenkontur')!.content)).loops.length
  ok(loops === 3, `in der Kontur bleiben Umriss, Ø 8 mm und das Rechteck (${loops} Linienzüge)`)
  const bad = [...verifyFab(b, files, fabOptionsFor(b)).filter(r => !r.ok).map(r => `${r.role}: ${r.detail}`), ...checkPackage(b, files).filter(c => c.state === 'fail').map(c => `${c.area}: ${c.text}`)]
  ok(!bad.length, `Gegenprüfung besteht ${bad.join(' | ')}`)
  // eine Datei, die die Löcher als Kreis im Umriss führt (andere Programme), gilt weiter
  const old = files.filter(x => x !== npth).map(x => x.role === 'Platinenkontur' ? { ...x, content: x.content.replace('M02*', b.outline.slice(1, 4).flatMap(l => [...l, l[0]].map((p, i) => `X${Math.round(p.x * 1e6)}Y${Math.round(-p.y * 1e6)}D0${i ? 1 : 2}*`)).join('\n') + '\nM02*') } : x).map(x => ({ ...x, content: x.content.replace(/BoardLab,BoardLab,[\d.]+/, 'BoardLab,BoardLab,0.1.0') }))
  ok(!checkPackage(b, old).some(c => /Kontur|Bohrungen/.test(c.area) && c.state === 'fail'), 'Paket mit Kreisen im Umriss: Umriss und Bohrungen gelten als richtig')
  ok(verifyFab(b, files.filter(x => x !== npth), fabOptionsFor(b)).some(r => !r.ok && r.role === 'Bohrungen nicht durchkontaktiert'), 'fehlende Bohrdatei fällt auf')
  const kinds = runDrc({ ...b, outline: [demo.outline[0], ring(40, 20, 0.4)] }).violations.filter(v => /rundes Loch/.test(v.text))
  ok(kinds.length === 1 && /nur 0,4 mm groß.* ab 0,5 mm/.test(kinds[0].text), 'rundes Loch unter dem Mindestmaß meldet die Regelprüfung')
  ok(!roundLoop(ring(0, 0, 3, 8)) && !roundLoop([...ring(0, 0, 3, 40).slice(0, 30)]) && Math.abs(roundLoop(ring(5, 7, 3, 33))!.at.x - 5) < 1e-6, 'Achteck und abgeflachter Kreis sind keine Bohrung')
}

const check = (b: Board, label: string) => {
  console.log(`\n=== ${label}`)
  const blockers = fabBlockers(b)
  for (const x of blockers) console.log('   Sperre:', x)
  const files = exportGerbers(b)
  const res = verifyFab(b, files, fabOptionsFor(b))
  for (const r of res) console.log(`  ${r.ok ? ' ok ' : 'FAIL'} ${r.file.padEnd(34)} ${r.role.padEnd(34)} ${r.detail}`)
  ok(res.every(r => r.ok), `${label}: alle ${res.length} Dateien bestehen die Gegenprüfung`)
  return files
}

// ---------- Demo ----------
const demo = importKicadPcb(demoKicadPcb(), 'Demo')
const demoFiles = check(demo, 'Demo-Platine')
ok(fabBlockers(demo).length === 0, 'Demo: keine Exportsperre')
{
  // absichtlich beschädigte Datei muss durchfallen: eine Leiterbahn entfernen
  const gtl = demoFiles.find(f => f.name.endsWith('.GTL'))!
  const lines = gtl.content.split('\n')
  // den längsten zusammenhängenden Linienzug entfernen
  let best = 0, bestLen = 0
  for (let i = 0; i < lines.length; i++) { if (!/D02\*$/.test(lines[i])) continue; let n = 1; while (/D01\*$/.test(lines[i + n] ?? '')) n++; if (n > bestLen) { bestLen = n; best = i } }
  const broken = { ...gtl, content: [...lines.slice(0, best), ...lines.slice(best + bestLen)].join('\n') }
  const res = verifyFab(demo, [broken], defaultFabOptions)
  ok(!res[0].ok, `Gegenprobe: Datei mit einer entfernten Leiterbahn fällt durch (${res[0].detail})`)
  // Pad 3 der SWD-Leiste (geblitzt, frei liegend; unter breiten Leiterbahnen fiele eine Verschiebung nicht auf)
  const p1 = demo.footprints.find(f => f.ref === 'J2')!.pads.find(p => p.num === '3')!.at
  const flash = `X${Math.round(p1.x * 1e6)}Y${Math.round(-p1.y * 1e6)}D03*`
  ok(gtl.content.includes(flash), 'Pad 3 von J2 steht in der Kupferdatei oben')
  const shifted = { ...gtl, content: gtl.content.replace(flash, `X${Math.round(p1.x * 1e6) + 300000}Y${Math.round(-p1.y * 1e6)}D03*`) }
  ok(!verifyFab(demo, [shifted], defaultFabOptions)[0].ok, 'Gegenprobe: ein um 0,3 mm verschobenes Pad fällt durch')
  // In der Datei fehlende Füllungen ergänzt der Leser; eine geleerte Fläche sperrt den Export weiterhin
  const bare = importKicadPcb(demoKicadPcb(true), 'x')
  ok(!fabBlockers(bare).length && bare.zones.some(z => z.filled) && bare.warnings.some(w => /nicht gefüllt/.test(w)), 'ungefüllte Zone wird beim Öffnen gefüllt und gemeldet')
  const unfilled = { ...bare, zones: bare.zones.map(z => ({ ...z, filled: false })) }
  ok(fabBlockers(unfilled).length === 1, 'Platine mit ungefüllter Zone wird für den Export gesperrt')
}

// ---------- echte Platine + Referenzdateien ----------
const [file, refDir] = process.argv.slice(2)
if (file) {
  const b = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  const files = check(b, basename(file))
  const outDir = join(process.env.TEMP ?? '.', 'boardlab-gerber-' + b.name.replace(/\W+/g, '_'))
  mkdirSync(outDir, { recursive: true })
  for (const f of files) writeFileSync(join(outDir, f.name), f.content)
  console.log('   geschrieben nach', outDir)
  if (refDir) {
    console.log(`\n--- Vergleich mit Referenzdateien aus ${basename(refDir)}`)
    const refs = readdirSync(refDir).filter(n => /\.(g\w{2}|gbr|txt|drl|xln)$/i.test(n)).map(n => ({ name: n, text: readFileSync(join(refDir, n), 'latin1') }))
    const cmp = compareWithReference(b, files, refs)
    for (const c of cmp) console.log(`   ${c.layer.padEnd(16)} ${(c.agreement * 100).toFixed(2).padStart(6)} %  ${String(c.blobs).padStart(3)} Abweichung(en)${c.box ? ` in x ${c.box.x0.toFixed(1)}…${c.box.x1.toFixed(1)} / y ${c.box.y0.toFixed(1)}…${c.box.y1.toFixed(1)}` : ''} – ${c.note}  [${c.refFile}]`)
    ok(cmp.length >= 3, `${cmp.length} Referenzdateien zugeordnet`)
    ok(cmp.filter(c => /Kupfer/.test(c.layer)).every(c => c.agreement > 0.95), 'Kupferlagen stimmen zu über 95 % mit der Referenz überein (kein grober Fehler wie Spiegelung, Versatz oder Maßstab)')
  }
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
