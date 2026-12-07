// Fertigungspaket ohne Oberfläche prüfen (Gerber/Bohr/BOM/CPL im ZIP, Rückleseprüfung, Bestellampel, Preis):  npx tsx tests/fabpackage.ts
import JSZip from 'jszip'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { fabPackage } from '../src/core/export/fabPackage'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }

ok(typeof (globalThis as { document?: unknown }).document === 'undefined', 'läuft in reinem Node (kein DOM)')

const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
console.log(`Demo: ${demo.footprints.length} Bauteile, ${demo.tracks.length} Bahnen, ${demo.zones.length} Zonen, ${(demo.pours ?? []).length} Vorgaben`)

const t0 = Date.now()
const p = await fabPackage(demo, { qty: 10 })
const ms = Date.now() - t0
console.log(`fabPackage (dx 0,05): ${ms} ms, ${p.files.length} Dateien, ZIP ${p.zip.length} Byte`)
for (const c of p.checks) if (!c.ok) console.log(`   ${c.file}: ${c.detail}`)
for (const b of p.blockers) console.log('   Sperre: ' + b)

ok(p.zip.length > 0, `ZIP nicht leer (${p.zip.length} Byte)`)
const zip = await JSZip.loadAsync(p.zip)
const names = Object.keys(zip.files)
for (const ext of ['.GTL', '.GBL', '.GKO', '.DRL']) ok(names.some(n => n.toUpperCase().endsWith(ext)), `ZIP enthält ${ext}`)
ok(names.includes('Demo_BOM_JLC.csv') || names.some(n => /_BOM_JLC\.csv$/.test(n)), 'ZIP enthält BOM')
ok(names.some(n => /_CPL_JLC\.csv$/.test(n)), 'ZIP enthält CPL')
ok(names.length === p.files.length && p.files.every(f => names.includes(f)), `files = Inhalt des ZIP (${names.length})`)
{
  const bom = await zip.file(names.find(n => /_BOM_JLC\.csv$/.test(n))!)!.async('uint8array')
  ok(bom[0] === 0xef && bom[1] === 0xbb && bom[2] === 0xbf, 'BOM-CSV beginnt mit UTF-8-BOM wie im Renderer')
}
ok(p.checks.length > 0 && p.checks.every(c => c.ok), `alle ${p.checks.length} Rückleseprüfungen ok`)
ok(p.blockers.length === 0, 'keine Sperren')
ok(p.ok, 'Paket ok')
ok(['ok', 'info', 'warn', 'stop'].includes(p.order.level), `Bestellampel vorhanden: ${p.order.level} (${p.order.items.length} Punkte)`)
ok(p.price.qty === 10 && p.price.board.usd > 0, `Preis für 10 Stück: ${p.price.board.usd.toFixed(2)} USD Platine${p.price.assembly ? `, ${p.price.assembly.usd.toFixed(2)} USD Bestückung` : ''}`)

// Grobes Raster für Zwischenstände
{
  const t1 = Date.now()
  const q = await fabPackage(demo, { dx: 0.1 })
  console.log(`fabPackage (dx 0,1): ${Date.now() - t1} ms`)
  ok(q.checks.length === p.checks.length && q.zip.length > 0, 'dx gröber: gleiche Prüfungen, ZIP erzeugt')
  ok(q.price.qty === 5, 'Standardstückzahl 5')
}

// Ungefüllte Flächen mit Vorgabe: vorher neu füllen statt sperren
if ((demo.pours ?? []).length) {
  const unfilled = { ...demo, zones: demo.zones.filter(z => z.pour === undefined) }
  const u = await fabPackage(unfilled, { dx: 0.1 })
  ok(u.blockers.length === 0 && u.checks.every(c => c.ok), 'Vorgaben ohne Füllung werden neu gefüllt, keine Sperre')
} else console.log('  (Demo ohne Flächenvorgaben – Neufüll-Test übersprungen)')
{
  // Ungefüllte Zone ohne Vorgabe: Neufüllen hilft nicht → Sperre bleibt, ok = false
  const z = demo.zones.find(z => z.layer.endsWith('.Cu'))
  if (z) {
    const bad = { ...demo, pours: [], zones: [...demo.zones.filter(x => x !== z), { ...z, pour: undefined, filled: false }] }
    const u = await fabPackage(bad, { dx: 0.1 })
    ok(!u.ok && u.blockers.some(b => /nicht gefüllt/.test(b)), 'ungefüllte Zone ohne Vorgabe sperrt')
  }
}

// Unveränderte, gefüllte Platine wird nicht angefasst und unverändert zurückgegeben
ok(!!p.board && p.board.name === demo.name, 'board im Ergebnis vorhanden')
if ((demo.pours ?? []).length && !demo.edited && demo.zones.every(z => z.filled || !z.layer.endsWith('.Cu'))) ok(p.board === demo, 'gefüllte, unveränderte Platine: kein Neufüllen, board = Eingabe')

// Bearbeitete Platine mit Vorgaben: Füllungen könnten veraltet sein → immer neu füllen, gefüllte Platine zurückgeben
if ((demo.pours ?? []).length) {
  const edited = { ...demo, edited: true }
  const e = await fabPackage(edited, { dx: 0.1 })
  ok(e.board !== edited, 'bearbeitete Platine mit Vorgaben wird neu gefüllt (board ist die neu gefüllte Platine)')
  ok(e.board.zones.filter(z => z.layer.endsWith('.Cu')).every(z => z.filled), 'zurückgegebene Platine: alle Kupferflächen gefüllt')
  ok(e.blockers.length === 0 && e.checks.every(c => c.ok), 'bearbeitete Platine: keine Sperre, Prüfung ok')
}
// Ohne Vorgaben, aber bearbeitet: kein Neufüllen (hilft nicht), board = Eingabe
{
  const nop = { ...demo, pours: [], edited: true }
  const n = await fabPackage(nop, { dx: 0.1 })
  ok(n.board === nop, 'ohne Vorgaben kein Neufüllen, board = Eingabe')
}

// Dateinamen: BOM/CPL mit demselben bereinigten Stamm wie die Gerber
{
  const odd = { ...demo, name: 'Mein Board/v1 (ä)' }
  const r = await fabPackage(odd, { dx: 0.1 })
  ok(r.files.every(f => !/[\s/\\()]/.test(f)), `keine Leer-/Sonderzeichen oder Pfadtrenner in Dateinamen (${r.files.filter(f => /CSV$/i.test(f)).join(', ')})`)
  const stem = r.files.find(f => /\.GTL$/i.test(f))!.replace(/\.GTL$/i, '')
  ok(r.files.includes(`${stem}_BOM_JLC.csv`) && r.files.includes(`${stem}_CPL_JLC.csv`), `BOM/CPL mit Gerber-Stamm ${stem}`)
  const rz = await JSZip.loadAsync(r.zip)
  ok(Object.keys(rz.files).length === r.files.length && r.files.every(f => rz.files[f]), 'ZIP-Einträge = files (bereinigt)')
}

// Ein Zeitstempel je Aufruf: X2-CreationDate aller Gerber gleich, ZIP-Einträge gleich datiert
{
  const dates = new Set<string>()
  for (const n of names) {
    const txt = await zip.file(n)!.async('string')
    const m = /TF\.CreationDate,([^*]+)\*/.exec(txt)
    if (m) dates.add(m[1])
  }
  ok(dates.size === 1, `ein X2-CreationDate für alle Gerber (${[...dates].join(' | ')})`)
  const zd = new Set(names.map(n => Math.floor(zip.files[n].date.getTime() / 2000)))
  ok(zd.size === 1, 'alle ZIP-Einträge mit demselben Zeitstempel')
  const d = [...dates][0]
  const x2 = d ? new Date(d).getTime() : NaN
  const z0 = zip.files[names[0]].date.getTime()
  ok(Number.isFinite(x2) && Math.abs(x2 - z0) < 24 * 3600e3 + 2000, 'ZIP-Zeitstempel passt zum X2-Datum (Zeitzonenversatz toleriert)')
}

// Eingaben prüfen
for (const [o, what] of [[{ qty: 0 }, 'qty 0'], [{ qty: -3 }, 'qty negativ'], [{ qty: 2.5 }, 'qty gebrochen'], [{ qty: NaN }, 'qty NaN'],
  [{ dx: 0 }, 'dx 0'], [{ dx: -0.1 }, 'dx negativ'], [{ dx: NaN }, 'dx NaN'], [{ dx: Infinity }, 'dx unendlich'], [{ dx: 0.001 }, 'dx zu fein'], [{ dx: 5 }, 'dx zu grob']] as const) {
  let threw = false
  try { await fabPackage(demo, o) } catch (e) { threw = e instanceof RangeError }
  ok(threw, `${what} wird mit RangeError abgelehnt`)
}

console.log(failed ? `\n${failed} Fehler` : '\nalles ok')
process.exit(failed ? 1 : 0)
