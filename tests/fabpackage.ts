// Fertigungspaket ohne Oberfläche prüfen (Gerber/Bohr/BOM/CPL im ZIP, Rückleseprüfung, Bestellampel, Preis):  npx tsx tests/fabpackage.ts
import JSZip from 'jszip'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { fabFiles, fabPackage } from '../src/core/export/fabPackage'
import { checkPackage } from '../src/core/export/packageCheck'
import { exportGerbers, fabOptionsFor } from '../src/core/export/gerber'
import { jlcBomCsv, bomLines } from '../src/core/export/jlc'
import { boardForFab } from '../src/core/export/fabPackage'
import { nextRev, openPackage, releaseBundle, releaseDiff, releaseState, sha256 } from '../src/core/export/bundle'
import { fileStem } from '../src/core/export/fileName'
import { assemblyPlan, polarityOf } from '../src/core/export/assemblyPlan'
import { svgPdf } from '../src/core/export/svgPdf'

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

// Paket als Ganzes zurückgelesen, Dateiliste für die Checkliste
{
  const area = p.order.areas.find(a => a.id === 'files')
  ok(p.contents.length > 10 && !p.contents.some(c => c.state === 'fail') && area?.state === 'pass' && area.checked >= 10, `Paket zurückgelesen: ${p.contents.length} Prüfungen, Bestellampel „${area?.text}"`)
  const l = fabFiles(p.board, { checks: p.contents }), of = (list: typeof l, id: string) => list.find(e => e.id === id)
  ok(p.files.filter(n => !/_CPL_bitte_pruefen/.test(n)).every(n => l.some(e => e.name === n)), 'Liste nennt jede Datei des Pakets')
  ok(l.filter(e => e.group === 'fab').every(e => e.state === 'ready' && !e.reason && (e.need === 'none' || (e.size ?? 0) > 100)), 'geprüfte Fertigungsdateien: bereit, mit Größe')
  const buf = await zip.file(of(l, 'Kupfer oben')!.name)!.async('uint8array')
  ok(of(l, 'Kupfer oben')!.size === buf.length && /Leiterbahnen/.test(of(l, 'Kupfer oben')!.purpose), `Größe wie im Paket (${buf.length} Byte)`)
  ok(of(l, 'bom')?.state === 'notes' && /ohne LCSC-Nummer: C1/.test(of(l, 'bom')!.reason) && of(l, 'cpl')?.state === 'notes' && /Drehung von 9/.test(of(l, 'cpl')!.reason), 'Stückliste und Bestückungsliste: mit Hinweisen und Grund')
  ok(of(l, 'kicad')?.state === 'notes' && (of(l, 'step')?.size ?? 0) > 1e5 && /Quader/.test(of(l, 'step')!.reason) && of(l, 'case')?.state === 'missing', 'KiCad-Projekt, STEP mit Hinweisen, Gehäuse fehlt')
  ok(fabFiles(p.board, { cad: false }).filter(e => e.need !== 'none').every(e => e.state !== 'ready'), 'ohne Gegenprüfung steht keine Datei als bereit da')
  // eine Datei von einem anderen Stand der Platine
  const moved = { ...p.board, tracks: p.board.tracks.slice(5) }, mixed = [...exportGerbers(p.board, fabOptionsFor(p.board)).filter(f => f.role !== 'Kupfer oben'), ...exportGerbers(moved, fabOptionsFor(p.board)).filter(f => f.role === 'Kupfer oben')]
  ok(of(fabFiles(p.board, { checks: checkPackage(p.board, mixed, fabOptionsFor(p.board), 0.1), cad: false }), 'Kupfer oben')?.state === 'wrong', 'Kupferlage von einem anderen Stand: passt nicht zur Platine')
  // ohne Umriss gibt es keine Fertigungsdaten, mit Grund
  const open = fabFiles({ ...p.board, outline: [] }, { checks: p.contents })
  ok(open.filter(e => e.group === 'fab' && e.need === 'required').every(e => e.state === 'missing' && /Platinenkontur/.test(e.reason)) && of(open, 'step')?.state === 'missing', 'ohne Umriss: Angaben fehlen, mit Grund')
  // je Spanne der Sacklöcher eine eigene Bohrdatei
  const L = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], four = { ...p.board, copperLayers: L, vias: p.board.vias.map((v, i) => i === 0 ? { ...v, span: ['F.Cu', 'In1.Cu'] as [string, string] } : i === 1 ? { ...v, span: ['In1.Cu', 'In2.Cu'] as [string, string] } : v) }
  const spans = fabFiles(four, { cad: false }).filter(e => /^Bohrungen Lage/.test(e.id)).map(e => e.name.replace(/^.*-(L\d-L\d)/, '$1'))
  ok(spans.join() === 'L1-L2.DRL,L2-L3.DRL', `eigene Bohrdatei je Spanne (${spans.join(', ')})`)
}

// Eingaben prüfen
for (const [o, what] of [[{ qty: 0 }, 'qty 0'], [{ qty: -3 }, 'qty negativ'], [{ qty: 2.5 }, 'qty gebrochen'], [{ qty: NaN }, 'qty NaN'],
  [{ dx: 0 }, 'dx 0'], [{ dx: -0.1 }, 'dx negativ'], [{ dx: NaN }, 'dx NaN'], [{ dx: Infinity }, 'dx unendlich'], [{ dx: 0.001 }, 'dx zu fein'], [{ dx: 5 }, 'dx zu grob']] as const) {
  let threw = false
  try { await fabPackage(demo, o) } catch (e) { threw = e instanceof RangeError }
  ok(threw, `${what} wird mit RangeError abgelehnt`)
}


{ // Dateinamen bleiben lesbar: „Lüfter Größe" ist nicht „L_fter_Gr_e"
  const names = ['Lüfter Größe', 'Lu\u0308fter', 'Café/2', '10µF Ω', 'Über-Öl_1.2'].map(fileStem)
  ok(names.join('|') === 'Luefter_Groesse|Luefter|Cafe_2|10uF_|Ueber-Oel_1.2', `Umlaute im Dateinamen: ${names.join(', ')}`)
  ok(exportGerbers({ ...demo, name: 'Öl-Fühler' }).every(f => /^[\w.-]+$/.test(f.name)) && exportGerbers({ ...demo, name: 'Öl-Fühler' }).some(f => f.name.startsWith('Oel-Fuehler')), 'auch in den Fertigungsdaten')
}
console.log('Freigabebündel')
{
  const day = new Date('2027-01-05T10:00:00Z'), info = { rev: 'A', date: day, project: 'Demo & Test <1>' }
  const b1 = await releaseBundle(p, info), z = await JSZip.loadAsync(b1.zip), inZip = Object.keys(z.files).filter(n => !n.endsWith('/'))
  ok(b1.name === 'Demo_RevA_Freigabe.zip' || /_RevA_Freigabe\.zip$/.test(b1.name), `Name mit Revision (${b1.name})`)
  for (const re of [/^Fertigung\/.*_Gerber\.zip$/, /^Bestueckung\/.*_BOM_JLC\.csv$/, /^Bestueckung\/.*_CPL_JLC\.csv$/, /_Bestueckung_oben\.pdf$/, /_Bestueckung_unten\.pdf$/, /^Pruefbericht\.md$/, /^Importhinweise\.txt$/, /^Aenderungen\.txt$/, /^SHA256SUMS\.txt$/]) ok(inZip.some(n => re.test(n)), `Bündel enthält ${re.source}`)
  const sums = (await z.file('SHA256SUMS.txt')!.async('string')).trim().split('\n')
  let good = 0; for (const l of sums) { const [h, n] = [l.slice(0, 64), l.slice(66)]; if (h === await sha256(await z.file(n)!.async('uint8array'))) good++ }
  ok(good === sums.length && sums.length === inZip.length - 1, `Prüfsummen für alle ${sums.length} Dateien richtig`)
  const inner = await JSZip.loadAsync(await z.file(inZip.find(n => /_Gerber\.zip$/.test(n))!)!.async('uint8array'))
  ok(Object.keys(inner.files).length === p.data.filter(f => f.role).length && !Object.keys(inner.files).some(n => /csv$/.test(n)), 'ZIP zum Hochladen: nur Fertigungsdateien, keine Listen')
  ok(/Erstes Bündel/.test(await z.file('Aenderungen.txt')!.async('string')), 'erstes Bündel nennt keinen Unterschied')

  // Zurück in die Paketprüfung: gleiches Ergebnis wie das Paket selbst
  const o = await openPackage(b1.zip), again = checkPackage(p.board, o.files)
  ok(o.sums?.state === 'ok' && o.state?.rev === 'A', 'Bündel geöffnet: Prüfsummen stimmen, Revision A erkannt')
  ok(!again.some(c => c.state === 'fail' && !c.layout) && again.length === p.contents.length, `Bündel gegen die Platine: ${again.length} Bereiche wie beim Paket`)
  z.file('Pruefbericht.md', 'geändert'); const bent = await openPackage(await z.generateAsync({ type: 'uint8array' }))
  ok(bent.sums?.state === 'fail' && /Pruefbericht\.md/.test(bent.sums.text), 'nachträglich geänderte Datei fällt auf')
  z.remove('Stand.json'); const noState = await openPackage(await z.generateAsync({ type: 'uint8array' }))
  ok(noState.sums?.state === 'fail' && /Stand\.json \(fehlt\)/.test(noState.sums.text), 'Stand herausgenommen: Prüfsummen zählen trotzdem')
  const y = await JSZip.loadAsync(b1.zip); y.remove('SHA256SUMS.txt'); const noSums = await openPackage(await y.generateAsync({ type: 'uint8array' }))
  ok(noSums.state?.rev === 'A' && noSums.sums?.state === 'unknown' && /nicht geprüft: SHA256SUMS\.txt fehlt/.test(noSums.sums.text), 'Prüfsummen herausgenommen: „nicht geprüft", nicht stillschweigend in Ordnung')

  // Unterschied: gleiche Platine zu anderer Zeit = kein Unterschied; Änderungen werden benannt
  const later = await fabPackage(p.board, { dx: 0.1, date: new Date('2027-02-01T12:34:56Z') }), s1 = b1.state, s2 = await releaseState(later.board, later, 'B', day)
  ok(releaseDiff(s1, s2).length === 0, `gleiche Platine, anderer Tag: kein Unterschied ${releaseDiff(s1, s2).join(' | ')}`)
  const [r1, r2] = p.board.footprints.filter(f => f.ref && f.pads.length)
  const other = { ...p.board, thickness: 1.0, footprints: p.board.footprints.filter(f => f !== r2).map(f => f === r1 ? { ...f, value: '47k', at: { x: f.at.x + 1.5, y: f.at.y } } : f) }
  const s3 = await releaseState(other, p, 'B', day), d = releaseDiff(s1, s3)
  ok(d.some(t => t.startsWith('Plattendicke: 1,6 mm → 1 mm')) && d.some(t => t.includes(`${r1.ref} ${r1.value || 'ohne'} → 47k`)) && d.some(t => t.includes(`${r1.ref} um 1,5 mm`)) && d.some(t => t.startsWith('Entfallene') && t.includes(r2.ref)), `Änderungen in Worten: ${d.join(' | ')}`)
  const b2 = await releaseBundle(p, { ...info, rev: 'B', last: s1 }); ok(b2.diff.length === 0 && /Kein Unterschied/.test(await (await JSZip.loadAsync(b2.zip)).file('Aenderungen.txt')!.async('string')), 'zweites Bündel ohne Änderung sagt das')
  ok(['', 'A', 'Z', '1.9', '09', 'x-B'].map(nextRev).join() === 'A,B,AA,1.10,10,x-C', 'nächste Revision')

  // PDF: gültiger Aufbau, nichts verloren, alle Bezeichner als Text
  const plan = assemblyPlan(p.board, 'top', { project: 'Demo & Test <1>', rev: 'A', date: '05.01.2027' }), pdf = svgPdf([plan.svg], 'Plan'), text = new TextDecoder('latin1').decode(pdf.bytes)
  ok(pdf.lost.length === 0, `PDF ohne verlorene Teile ${pdf.lost.join(', ')}`)
  const at = +/startxref\n(\d+)/.exec(text)![1], refs = [...text.matchAll(/(\d{10}) 00000 n/g)].map(m => +m[1])
  ok(text.startsWith('%PDF-1.4') && text.slice(at, at + 4) === 'xref' && refs.every((o, i) => text.startsWith(`${i + 1} 0 obj`, o)), 'PDF: Verzeichnis zeigt auf jedes Objekt')
  const hex = (t: string) => [...t].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
  ok(p.board.footprints.filter(f => f.side === 'top' && f.ref && f.pads.length && !/^(FID|MH|H|TP)\d/.test(f.ref)).every(f => text.includes(`<${hex(f.ref)}>`)), 'PDF: jeder Bezeichner der Oberseite steht darin')
  ok(svgPdf(["<svg viewBox='0,0,10,10'><ellipse cx='1'/><text x='1' y='1'>漢 Ω</text></svg>"]).lost.length === 2, 'Unbekanntes wird genannt, Ω ist darstellbar')

  // Polung nur, wenn sie belegt ist
  const base = p.board.footprints.find(f => new Set(f.pads.map(x => x.num)).size === 2)!, as = (ref: string, lib: string, pins: [string?, string?] = []) => ({ ...base, ref, lib, value: '', descr: '', pads: base.pads.map((x, i) => ({ ...x, num: String(i + 1), pin: pins[i] })) }), mark = (f: typeof base) => { const q = polarityOf(f); return q && q !== 'unknown' ? `${q.mark}${q.pad.num}` : q ?? '-' }
  ok([mark(as('D1', 'Diode_SMD:D_SMA')), mark(as('D2', 'Fremd:SMA')), mark(as('D3', 'Fremd:SMA', ['A', 'K'])), mark(as('C1', 'Capacitor_SMD:CP_Elec_5x5')), mark(as('C2', 'Capacitor_SMD:C_0603')), mark(as('R1', 'Resistor_SMD:R_0603'))].join() === 'K1,unknown,K2,+1,-,-', 'Polung: KiCad-Bibliothek und Pinnamen belegt, fremde Bauform „unbekannt"')
}
{
  // Lötstopp-Aufweitung: Eingabe wirkt und Unsinn wird abgewiesen
  const m = await fabPackage(demo, { dx: 0.1, mask: 0.1 }), mask = (x: typeof m) => x.data.find(f => /Lötstopp oben/.test(f.role ?? ''))!.content
  ok(m.checks.every(c => c.ok) && mask(m) !== mask(p), 'eigene Lötstopp-Aufweitung steht in der Datei und wird damit geprüft')
  for (const bad of [NaN, -0.1, 5]) ok(await fabPackage(demo, { mask: bad }).then(() => false, e => e instanceof RangeError), `Aufweitung ${bad} abgewiesen`)
  // Checkliste aus dem geprüften Paket, ohne es noch einmal zu erzeugen
  const kept: string[] = [], l = fabFiles(p.board, { checks: p.contents, data: p.data, keep: (_i, n) => kept.push(n) })
  ok(l.filter(r => r.group === 'fab' && r.name).every(r => p.data.some(f => f.name === r.name)) && kept.length === 3, `Checkliste gehört zum geprüften Paket, KiCad und STEP fallen mit an (${kept.join(', ')})`)
}
{
  // Werkzeug check_fab_package: eigenes Paket stimmt, ein Paket ohne Kupferlage nicht; ändert nichts
  const { Session } = await import('../src/mcp/session'), { mkdtempSync, rmSync, writeFileSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'bl-paket-')), s = new Session(); s.board = p.board
  try {
    const file = join(dir, 'gut.zip'), bad = join(dir, 'ohne.zip'); writeFileSync(file, p.zip)
    const z = await JSZip.loadAsync(p.zip); z.remove(names.find(n => /\.GTL$/i.test(n))!); writeFileSync(bad, await z.generateAsync({ type: 'uint8array' }))
    const a = await s.checkFabPackage({ path: file }), b = await s.checkFabPackage({ path: bad })
    ok(!a.errors.length && a.matches.includes('Kupfer oben') && a.ok === (!a.not_checked.length && !a.board_defects.length), `check_fab_package: ${a.matches.length} stimmen, ${a.not_checked.length} nicht geprüft, ok = ${a.ok}`)
    ok(!b.ok && b.errors.some(e => /Kupfer oben/.test(e)) && s.board === p.board, 'check_fab_package: fehlende Kupferlage ist ein Fehler, Platine unverändert')
    // Platine aus einem anderen Programm: Dessen Füllung sieht anders aus als die eigene. Eine andere Kupferdicke füllt nicht neu, eine Leiterbahn schon
    const fill = p.board.zones.findIndex(z => z.pour !== undefined && z.polys.length), q0 = p.board.zones[fill].polys[0][0], notch = [0, 1.5, 1.5].map((d, i) => ({ x: q0.x + (i ? d : 0), y: q0.y + (i === 2 ? d : 0) }))
    const theirs = { ...p.board, edited: undefined, zones: p.board.zones.map((z, i) => i === fill ? { ...z, polys: [...z.polys, notch.map(v => ({ x: v.x - 3, y: v.y - 3 }))] } : z) }, pk = join(dir, 'fremd.zip')
    const { exportGerbers } = await import('../src/core/export/gerber'), { fabOptionsFor } = await import('../src/core/export/gerber'), zf = new JSZip(); for (const f of exportGerbers(theirs, { ...fabOptionsFor(theirs), date: new Date(2026, 0, 2) })) zf.file(f.name, f.content); writeFileSync(pk, await zf.generateAsync({ type: 'uint8array' }))
    const t = new Session(), cu = async () => (await t.checkFabPackage({ path: pk })).errors.filter(e => /^Kupfer/.test(e)).length; t.board = theirs; t.inWindow(false, true)
    ok(await cu() === 0, 'fremde Füllung: wie gelesen stimmt das Paket'); t.setStackup({ outer_um: 70 }); ok(t.board !== theirs && await cu() === 0 && (await t.checkFabPackage({ path: pk })).board_defects.some(e => /^Restring/.test(e)), 'nach set_stackup mit 70 µm: weiter keine Abweichung, die zu schmalen Restringe stehen als Mangel der Platine da')
    t.board = { ...t.board!, tracks: [...t.board!.tracks], edited: true }; ok(await cu() > 0, 'nach einer Änderung am Kupfer: neu gefüllt und verglichen')
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
{ // Was sich nur in Stück- oder Bestückungsliste ändert, ist ein anderer Stand – dieselbe Revision darf das nicht verschweigen
  const D = new Date(2026, 0, 2), r1 = demo.footprints.findIndex(f => f.ref === 'R1'), u1 = demo.footprints.find(f => f.ref === 'U1')!
  const st = async (b: typeof demo) => { const q = await fabPackage(b, { dx: 0.3, date: D }); return releaseState(q.board, q, 'A', D) }
  const set = (c: object): typeof demo => ({ ...demo, footprints: demo.footprints.map((f, i) => i === r1 ? { ...f, ...c } : f) }), s0 = await st(demo)
  for (const [what, b, re] of [['aus der Stückliste genommen', set({ excludeFromBom: true }), /Stückliste/], ['aus der Bestückungsliste genommen', set({ excludeFromPos: true }), /Bestückungsliste/], ['eigene Drehkorrektur', { ...demo, cplRot: { [u1.lib.split(':').pop()!]: 90 } }, /Bestückungsliste/], ['Hersteller-Teilenummer', set({ props: { MPN: 'ABC-1' } }), /Teilenummer geändert \(1\): R1 ohne → ABC-1/], ['zweites Teil mit demselben Bezeichner', { ...demo, footprints: [demo.footprints[r1], ...demo.footprints] }, /Neue Bauteile \(1\): R1 \(2\)/], ['Kupferdicke', { ...demo, copperThickness: { ...demo.copperThickness, 'F.Cu': 0.07 } }, /Kupferdicke: 35 µm → 70 µm/]] as [string, typeof demo, RegExp][]) {
    const d = releaseDiff(s0, await st(b)); ok(d.some(x => re.test(x)), `Unterschied genannt: ${what} (${d.join(' | ').slice(0, 120)})`)
  }
}
{ // Stückliste: zwei Teilenummern unter demselben Wert, Formeln, Zeilenumbrüche
  const named = (o: Record<string, object>): typeof demo => ({ ...demo, footprints: demo.footprints.map(f => o[f.ref] ? { ...f, ...o[f.ref] } : f) })
  const m = named({ R4: { props: { MPN: 'TEIL-1' } }, R5: { props: { 'Manufacturer Part Number': 'TEIL-2' } } }), rows = jlcBomCsv(m).split('\r\n')
  ok(bomLines(m).filter(l => l.refs.some(r => r === 'R4' || r === 'R5')).length === 2 && rows[0].endsWith('Manufacturer Part Number') && rows.some(r => /R4,.*TEIL-1$/.test(r)) && rows.some(r => /R5,.*TEIL-2$/.test(r)), 'gleicher Wert, zwei Teilenummern: zwei Zeilen, und die Nummer steht dabei')
  const same = named({ R4: { props: { MPN: 'X', LCSC: 'C1' } }, R5: { props: { LCSC: 'C1' } } }); ok(bomLines(same).some(l => l.refs.join() === 'R4,R5') && /"R4,R5",[^\r\n]*,C1,X\r?$/m.test(jlcBomCsv(same)), 'mit LCSC-Nummer entscheidet nur sie: eine Zeile; die Herstellernummer steht zur Kontrolle dahinter')
  const x = named({ R4: { value: '=1+1' }, R5: { value: '+5V' }, R6: { value: '10k\nzweite "Zeile"' }, R7: { value: '-1+1|x!A0' } }), csv = jlcBomCsv(x)
  ok(csv.includes("\r\n'=1+1,R4") && csv.includes('\r\n+5V,R5') && csv.includes('\r\n"10k zweite ""Zeile""",R6') && csv.includes("\r\n'-1+1|x!A0,R7"), 'Formeln entschärft, +5V bleibt, jede Position eine Zeile')
  ok(!checkPackage(x, [...exportGerbers(x, fabOptionsFor(x)), { name: 'x_BOM_JLC.csv', content: csv }]).some(c => c.state === 'fail' && /Stückliste/.test(c.area)), 'die Gegenprüfung liest dieselben Werte')
  const gap = named({ R4: { ref: 'R 4' } }); ok(!checkPackage(gap, [...exportGerbers(gap, fabOptionsFor(gap)), { name: 'x_BOM_JLC.csv', content: jlcBomCsv(gap) }]).some(c => c.state === 'fail' && /Stückliste/.test(c.area)), 'Leerzeichen im Bezeichner teilt ihn nicht')
}
{ // einmal übernommen, heißt es nicht wieder „neu gefüllt"
  const e = boardForFab({ ...demo, edited: true }), twice = { ...e, edited: true }
  ok(boardForFab(twice) === twice && boardForFab(demo) === demo, 'Füllung schon aktuell: dieselbe Platine')
}
{ // Bestückungsplan: Anschluss 1 und Polung nur, wo sie belegt sind
  const F = demo.footprints.find(f => f.ref === 'D1')!, Q = demo.footprints.find(f => f.ref === 'Q2')!, as = (f: typeof F, o: object, nums?: string[], pin?: string[]) => ({ ...f, ...o, pads: f.pads.map((p, i) => ({ ...p, num: nums?.[i] ?? p.num, pin: pin?.[i] })) }) as typeof F, mark = (f: typeof F) => { const p = polarityOf(f); return p && p !== 'unknown' ? p.mark + p.pad.num : String(p) }
  ok(mark(as(F, { ref: 'PWR1', lib: 'x:Fremd_0603', value: 'LED_G_0603' })) === 'unknown' && mark(as(F, { ref: 'ST2', lib: 'x:CHIPLED_0603', value: '' }, ['A', 'C'])) === 'KC', 'LED mit anderem Bezeichner wird erkannt, nicht übergangen')
  ok(mark(as(F, { ref: 'R9', lib: 'x:R_0603', value: 'LED 1k' })) === 'undefined', 'Vorwiderstand mit „LED" im Wert ist nicht gepolt')
  ok(mark(as(F, { ref: 'D1', lib: 'Diode_SMD:D_SMA', value: 'SMAJ24CA' })) === 'undefined' && mark(as(F, { ref: 'D1', lib: 'Diode_SMD:D_0402', value: 'TVS' }, undefined, ['A1', 'A2'])) === 'undefined', 'zweiseitige Schutzdiode bekommt kein K')
  const letters = { ...demo, footprints: [as(Q, { ref: 'Q9' }, ['B', 'C', 'E', 'C', 'C'])] }, plan = assemblyPlan(letters, 'top', { project: 'x', rev: 'A', date: '' })
  ok(!/fill='#000' stroke='#fff'/.test(plan.svg) && plan.notes.some(t => /Ohne Punkt.*Q9/.test(t)), 'Pads B, C, E: kein erfundener Punkt für Anschluss 1')
}

console.log(failed ? `\n${failed} Fehler` : '\nalles ok')
process.exit(failed ? 1 : 0)
