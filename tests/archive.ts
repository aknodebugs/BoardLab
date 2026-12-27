// Platinen aus Zip-Archiven (src/core/import/archive.ts), alle Dateien hier selbst gebaut.  npx tsx tests/archive.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { BoardChoice, openArchive, ZIP_LIMITS, zipEntries } from '../src/core/import/archive'
import { BOARD_EXTENSIONS, boardName, importBoard, type SideFiles } from '../src/core/importBoard'
import { loadBoardFile } from '../src/mcp/boardFile'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const fails = (f: () => unknown): Error => { try { f(); return new Error('') } catch (e) { return e as Error } }
const says = (f: () => unknown, re: RegExp) => { const m = fails(f).message; if (!re.test(m)) console.log('       Meldung:', m.slice(0, 200)); return re.test(m) }

// ---------- Baukasten ----------
type Files = Record<string, string | Uint8Array>
const zip = (f: Files) => zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])))
/** KiCad-Platine w × 20 mm mit einem Pad */
const kicad = (w = 30) => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") (net 1 "A")
  (gr_rect (start 0 0) (end ${w} 20) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))
  (footprint "Lib:R" (layer "F.Cu") (at 10 10) (property "Reference" "R1" (at 0 0) (layer "F.SilkS")) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A"))))`
const project = JSON.stringify({ board: { design_settings: { rules: { min_clearance: 0.33, min_track_width: 0.4 } } }, net_settings: { classes: [{ name: 'Default', clearance: 0.33, track_width: 0.44, via_diameter: 0.9, via_drill: 0.45 }] } })
const eagle = (w = 40) => `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE eagle SYSTEM "eagle.dtd"><eagle version="9.6.2"><drawing><layers><layer number="1" name="Top"/><layer number="16" name="Bottom"/><layer number="20" name="Dimension"/></layers><board><plain>${[[0, 0, w, 0], [w, 0, w, 20], [w, 20, 0, 20], [0, 20, 0, 0]].map(([a, b, c, d]) => `<wire x1="${a}" y1="${b}" x2="${c}" y2="${d}" width="0" layer="20"/>`).join('')}</plain><libraries/><elements/><signals><signal name="N1"><wire x1="1" y1="1" x2="9" y2="1" width="0.3" layer="1"/></signal></signals></board></drawing></eagle>`
const PADS = '!PADS-POWERPCB-V9.5-METRIC! DESIGN DATABASE ASCII FILE 1.0\r\n*PCB*\r\n'
/** EasyEDA Standard, w mm breit (Einheit 10 mil); type 3 = Platine, 1 = Schaltplan. late: die Art steht erst weit hinten in der Datei */
const std = (w: number, type = 3, late = false) => {
  const x = 4000 + w / 0.254, layers = ['1~TopLayer~#FF0000~true~true~true~', '10~BoardOutLine~#FF00FF~true~false~true~'], head = { docType: String(type) }
  const shape = [`TRACK~1~10~~4000 3000 ${x} 3000 ${x} 3080 4000 3080 4000 3000~gge1~0`, 'PAD~RECT~4020~3020~6~6~1~N1~1~0~4017 3017 4023 3017 4023 3023 4017 3023~0~gge2~0~~Y~0']
  return late ? { layers: [...layers, '11~' + 'x'.repeat(5000)], shape, head } : { head, shape, layers }
}
const PCAD = 'ACCEL_ASCII "Leer.pcb"\r\n\r\n(asciiHeader\r\n  (asciiVersion 3 0)\r\n  (fileUnits Mil)\r\n)\r\n'
const wide = (b: Board) => Math.round(b.bbox.maxX - b.bbox.minX)
const open = (f: Files, side?: SideFiles, name = 'Paket.zip') => importBoard(name, zip(f), side)
/** nur nachsehen, welche Datei mit welchen Beilagen geöffnet würde */
const peek = (bytes: Uint8Array, side: SideFiles = {}) => { let got: { name: string; side?: SideFiles } | undefined; openArchive('Paket.zip', bytes, side, (name, _b, s) => { got = { name, side: s }; return { name, warnings: [] } as unknown as Board }); return got! }
/** Angaben im Verzeichnis eines Zips fälschen */
function forge(z: Uint8Array, name: string, o: { size?: number; packed?: number; flags?: number; method?: number }): Uint8Array {
  const b = z.slice(), v = new DataView(b.buffer)
  let at = v.getUint32(b.length - 6, true)
  for (let n = v.getUint16(b.length - 12, true); n-- > 0;) {
    const l = v.getUint16(at + 28, true), s = new TextDecoder().decode(b.subarray(at + 46, at + 46 + l))
    if (s === name) { if (o.flags !== undefined) v.setUint16(at + 8, o.flags, true); if (o.method !== undefined) v.setUint16(at + 10, o.method, true); if (o.packed !== undefined) v.setUint32(at + 20, o.packed, true); if (o.size !== undefined) v.setUint32(at + 24, o.size, true); return b }
    at += 46 + l + v.getUint16(at + 30, true) + v.getUint16(at + 32, true)
  }
  throw new Error('nicht im Zip: ' + name)
}

console.log('Eine Platine im Archiv')
{
  const plain = importBoard('Regler.kicad_pcb', strToU8(kicad()), { project }), z = open({ 'Regler/Regler.kicad_pro': project, 'Regler/Regler.kicad_pcb': kicad(), 'Regler/Regler.kicad_sch': '(kicad_sch)', 'Regler/gerber/x.gbr': 'G04*' })
  ok(z.source === 'kicad' && z.name === 'Regler' && JSON.stringify(z) === JSON.stringify(plain), 'KiCad: Projektdatei daneben wird mitgelesen, Ergebnis wie beim direkten Öffnen')
  ok(JSON.stringify(z.rules) !== JSON.stringify(open({ 'Regler.kicad_pcb': kicad() }).rules), '… und ihre Regeln gelten wirklich')
  ok(peek(zip({ 'a/X.KICAD_PCB': kicad(), 'a/x.kicad_pro': '\uFEFF{"a":1}', 'b/x.kicad_pro': '{}' })).side?.project === '{"a":1}', 'Projektdatei aus demselben Ordner, Groß- und Kleinschreibung egal')
  const e = open({ 'v3/Motor.brd': eagle(), 'v3/Motor.sch': eagle(), 'v3/liesmich.txt': 'Hallo' })
  ok(e.source === 'eagle' && e.name === 'Motor' && wide(e) === 40, 'EAGLE neben Schaltplan und Text')
  ok(peek(zip({ 'lib/doc.asc': 'nur ein Text', 'Netzteil.asc': PADS })).name === 'Netzteil.asc' && peek(zip({ 'x.pcb': 'anderes Programm', 'Alt.PCB': PCAD })).name === 'Alt.PCB', 'PADS und P-CAD: nur echte .asc und .pcb zählen')
  ok(peek(zip({ 'Pult.PcbDoc': 'x' })).name === 'Pult.PcbDoc' && peek(zip({ 'p.boardlab': '{}' })).name === 'p.boardlab' && peek(zip({ 'p.epro2': 'x' })).name === 'p.epro2', 'Altium, BoardLab und EasyEDA Pro')
}
console.log('Fusion-Behälter und Zip im Zip')
{
  const blob = 'PCB Document Asset[Active]/electron.BlobParts/ExtFile.0a1b.brd', fbrd = zip({ 'Manifest.dat': 'x', [blob]: eagle(50), 'PCB Document Asset[Active]/Previews/small.png': 'x' })
  const f = importBoard('Lader.fbrd', fbrd)
  ok(f.source === 'eagle' && f.name === 'Lader' && wide(f) === 50 && importBoard('Lader.fbrd', strToU8(eagle(45))).name === 'Lader', '.fbrd als Behälter und als XML, der Name kommt von der äußeren Datei')
  const two = importBoard('Lader.fbrd', zip({ [blob]: eagle(50), [blob.replace('0a1b', '0c')]: eagle(60).replace('</drawing>', '<!-- länger --></drawing>') }))
  ok(wide(two) === 60 && two.warnings.some(w => /2 Fassungen/.test(w)), 'mehrere Fassungen im Behälter: die größte, mit Hinweis')
  ok(open({ 'x/Lader.fbrd': fbrd }).name === 'Lader' && wide(open({ 'innen.zip': zip({ 'p/Tief.brd': eagle(33) }), 'text.zip': zip({ 'a.txt': 'x' }) })) === 33, 'Fusion-Datei im Zip, Zip im Zip')
  let nest = zip({ 'Ende.brd': eagle() }); for (let i = 0; i < 6; i++) nest = zip({ 'weiter.zip': nest })
  ok(says(() => importBoard('n.zip', nest), /keine Platine/), 'zu tief verschachtelte Archive werden nicht verfolgt')
}
console.log('Mehrere Platinen')
{
  const many: Files = { 'Ober/Haupt.kicad_pcb': kicad(31), 'Unter/Anzeige.brd': eagle(41), 'Alt/Haupt.kicad_pcb': kicad(32) }, e = fails(() => open(many))
  ok(e instanceof BoardChoice && e.boards.map(b => b.name).join() === Object.keys(many).join() && e.boards.map(b => b.kind).join() === 'KiCad,EAGLE,KiCad' && e.boards.every(b => b.size > 0), 'Fehler nennt die Platinen auch zum Weiterverarbeiten')
  ok(/liegen 3 Platinen: „Ober\/Haupt\.kicad_pcb" \(KiCad\), „Unter\/Anzeige\.brd" \(EAGLE\)/.test(e.message) && /entpacken/.test(e.message), 'Meldung auf Deutsch mit Liste und Ausweg')
  ok(wide(open(many, { board: 'Unter/Anzeige.brd' })) === 41 && wide(open(many, { board: 'anzeige' })) === 41 && wide(open(many, { board: 'ANZEIGE.BRD' })) === 41 && wide(open(many, { board: 'Alt\\Haupt.kicad_pcb' })) === 32, 'gewählt nach Pfad, Dateiname oder Name ohne Endung')
  ok(says(() => open(many, { board: 'Haupt' }), /„Haupt" gibt es in diesem Archiv nicht eindeutig.*3 Platinen/) && says(() => open(many, { board: 'Foo' }), /„Foo"/) && says(() => open({ 'a.brd': eagle() }, { board: 'b' }), /„b" gibt es.*nicht\. Darin liegt nur „a\.brd"/), 'mehrdeutige und falsche Wahl')
  ok(peek(zip({ 'a.brd': eagle(), 'b.brd': eagle() }), { board: 'b', project: 'P' }).side?.project === 'P', 'andere Beilagen bleiben erhalten')
  const list = fails(() => open(Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`p${i}.brd`, eagle()])))).message
  ok(/und 3 weitere/.test(list), 'lange Liste wird gekürzt')
}
console.log('EasyEDA im Archiv')
{
  const j = (x: unknown) => JSON.stringify(x), mix: Files = { 'a.brd': eagle(41), 'PCB.json': j(std(33)), 'Plan.json': j(std(20, 1)), 'package.json': '{"name":"x"}', 'gross.json': j(std(34, 3, true)) }, e = fails(() => open(mix))
  ok(e instanceof BoardChoice && e.boards.map(b => b.name).join() === 'a.brd,PCB.json,gross.json' && e.boards[1].kind === 'EasyEDA', 'EasyEDA Standard neben anderen Platinen zählt mit, Schaltplan und fremde .json nicht')
  ok(wide(open(mix, { board: 'PCB' })) === 33 && wide(open(mix, { board: 'gross.json' })) === 34 && wide(open({ 'PCB.json': j(std(33)), 'Plan.json': j(std(20, 1)) })) === 33, '… und lässt sich wählen; allein öffnet sie wie bisher')
  const two = j({ docType: '5', pcbs: [{ uuid: 'u1', title: 'Haupt', dataStr: std(50) }, { uuid: 'u2', title: 'Anzeige', dataStr: std(25) }] })
  ok(wide(importBoard('P.json', strToU8(two), { board: 'Anzeige' })) === 25 && wide(open({ 'P.json': two }, { board: 'anzeige' })) === 25 && open({ 'P.json': two }).warnings.some(w => /2 Platinen/.test(w)), 'Projekt mit mehreren Platinen: Auswahl nach Name, auch im Zip')
  ok(says(() => open({ 'P.json': two }, { board: 'Foo' }), /„Foo" gibt es in diesem Projekt nicht/), '… falscher Name wird gemeldet')
}
console.log('Beiwerk und Pfade')
{
  const more: Files = { 'P/P.kicad_pcb': kicad(35), '__MACOSX/P/._P.kicad_pcb': 'x', 'P/P-backups/P-1.kicad_pcb': kicad(1), 'P/_autosave-P.kicad_pcb': kicad(2), 'P/History/P.~(1).PcbDoc': 'x', 'P/.history/P.kicad_pcb': kicad(3) }
  ok(wide(open(more)) === 35, 'Sicherungen, Verlauf und Beiwerk von macOS zählen nicht als Platine')
  ok(wide(open({ '../böse.brd': eagle(1), '/etc/x.brd': eagle(2), 'C:/x.brd': eagle(3), 'a/../../y.brd': eagle(4), '..\\z.brd': eagle(5), 'gut.brd': eagle(6) })) === 6, 'Pfade, die aus dem Archiv hinausführen, werden übergangen')
  ok(says(() => open({ '../x.brd': eagle() }), /keine Platine/) && wide(open({ 'Prüf..stand/a..b.brd': eagle(22) })) === 22, '… auch wenn es die einzigen sind; Punkte im Namen stören nicht')
}
console.log('Nichts zum Öffnen')
{
  ok(says(() => open({ 'g/top.gtl': 'G04*', 'g/b.drl': 'M48' }), /nur Fertigungsdaten/) && says(() => open({ 'a.kicad_sch': 'x' }), /nur ein Schaltplan/) && says(() => open({ 'a.txt': 'x' }), /keine Platine, die BoardLab lesen kann/), 'Gerber, Schaltplan oder etwas anderes: klare Meldung')
  ok(says(() => importBoard('leer.zip', zip({})), /leer/), 'leeres Archiv')
  ok(says(() => importBoard('a.rar', strToU8('Rar!\x1a\x07\x00')), /RAR- und 7z/) && says(() => importBoard('a.7z', new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4])), /RAR- und 7z/), 'RAR und 7z')
  ok(says(() => open({ 'plan.txt': 'x', 'Platine.pcb': 'II\x02\x04 \r\n\r\n;P-CAD 2006 PCB V19.02' }), /P-CAD-Platine ist im Binärformat.*ASCII/), 'P-CAD-Binärdatei im Zip: Meldung nennt den Ausweg')
  const e = says(() => importBoard('x.xyz', strToU8('foo')), /EAGLE \(\.brd ab Version 6\), Fusion Electronics \(\.fbrd\).*PADS als Textdatei \(\.asc\), P-CAD als Textdatei \(\.pcb\) und Zip-Archive/)
  ok(e, 'Meldung für unbekannte Formate nennt alle lesbaren')
  ok(!/noch nicht unterstützt/.test(fails(() => importBoard('leer.asc', strToU8(PADS))).message) && !/noch nicht unterstützt/.test(fails(() => importBoard('leer.pcb', strToU8(PCAD))).message), 'PADS- und P-CAD-Dateien gehen an ihren Import')
  ok(['brd', 'fbrd', 'asc', 'pcb', 'zip'].every(x => BOARD_EXTENSIONS.includes(x)) && boardName('Regler.v2.FBRD') === 'Regler.v2' && boardName('a.asc') === 'a' && boardName('b.txt') === 'b.txt', 'Endungen für Dateidialoge und Namen')
}
console.log('Beschädigte und böswillige Archive')
{
  const z = zip({ 'a.brd': eagle(), 'rest.txt': 'x'.repeat(5000) })
  ok(says(() => importBoard('a.zip', z.slice(0, z.length - 30)), /beschädigt/) && says(() => importBoard('a.zip', z.slice(0, 200)), /beschädigt/) && says(() => importBoard('a.zip', strToU8('PK\x03\x04' + 'x'.repeat(40))), /beschädigt/), 'abgeschnittenes Archiv')
  const hole = z.slice(); hole.fill(0xff, 60, 200)
  ok(says(() => importBoard('a.zip', hole), /beschädigt|XML|unvollständig|weder/), 'zerstörte Daten')
  ok(says(() => importBoard('a.zip', forge(z, 'a.brd', { flags: 1 })), /Passwort/) && says(() => importBoard('a.zip', forge(z, 'a.brd', { method: 14 })), /Verfahren/), 'Passwort und fremdes Packverfahren')
  ok(says(() => importBoard('a.zip', forge(z, 'a.brd', { size: 3e9 })), /zu groß \(3\.000 MB\)/) && says(() => importBoard('a.zip', forge(z, 'a.brd', { size: 300e6 })), /So stark ist keine Platine gepackt/), 'angekündigte Riesendatei wird gar nicht erst ausgepackt')
  const zeros = zip({ 'a.brd': new Uint8Array(20e6) }), t0 = performance.now()
  ok(says(() => importBoard('a.zip', forge(zeros, 'a.brd', { size: 500 })), /beschädigt/) && performance.now() - t0 < 500, 'gelogene Größe: abgelehnt statt endlos ausgepackt')
  ok(wide(importBoard('a.zip', z)) === 40 && zipEntries(z).map(f => f.size).join() === `${strToU8(eagle()).length},5000`, 'das unveränderte Archiv geht auf')
  const keep = { ...ZIP_LIMITS }
  ZIP_LIMITS.files = 5
  ok(says(() => open(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i}.txt`, 'x']))), /enthält 6 Dateien/), 'zu viele Dateien')
  Object.assign(ZIP_LIMITS, keep, { total: 1500 })
  ok(says(() => open({ 'x.zip': new Uint8Array(1200), 'y.zip': zip({ 'c.brd': eagle() }) }), /„y\.zip" ist ausgepackt zu groß/), 'Grenze zählt über alle Dateien zusammen, auch in Archiven im Archiv')
  // EasyEDA Standard neben einer anderen Platine, die Art steht erst hinter dem Anfang der Datei: ausgepackt wird sie trotzdem nur einmal
  const late = JSON.stringify({ head: { x: ' '.repeat(3000), docType: '3' }, canvas: 'CA~1000~1000', shape: ['TRACK~1~10~~0 0 100 0 100 100 0 100 0 0~g1~0'], layers: ['1~TopLayer~#FF0000~true~true~true~'] })
  Object.assign(ZIP_LIMITS, keep, { total: 1.5 * late.length + eagle().length })
  { const f = fails(() => importBoard('two.zip', zip({ 'a.brd': eagle(), 'b.json': late }))); ok(f instanceof BoardChoice, 'zwei Platinen im Archiv, die zweite EasyEDA Standard')
    ok(importBoard('two.zip', zip({ 'a.brd': eagle(), 'b.json': late }), { board: 'b.json' }).source === 'easyeda', 'Größe einer Datei zählt nur einmal gegen die Grenze des Archivs') }
  Object.assign(ZIP_LIMITS, keep)
  // Zip64: Zahl und Lage des Verzeichnisses stehen in einem eigenen Block
  const v = new DataView(z.buffer, z.byteOffset, z.byteLength), dir = v.getUint32(z.length - 6, true), n = v.getUint16(z.length - 12, true), big = new Uint8Array(z.length + 76), w = new DataView(big.buffer), end = z.length - 22
  big.set(z.subarray(0, end)); w.setUint32(end, 0x06064b50, true); w.setUint32(end + 4, 44, true); w.setUint32(end + 24, n, true); w.setUint32(end + 32, n, true); w.setUint32(end + 48, dir, true)
  w.setUint32(end + 56, 0x07064b50, true); w.setUint32(end + 64, end, true); w.setUint32(end + 72, 1, true)
  big.set(z.subarray(end), end + 76); w.setUint16(end + 76 + 10, 0xffff, true); w.setUint32(end + 76 + 16, 0xffffffff, true)
  ok(wide(importBoard('gross.zip', big)) === 40, 'großes Archiv (Zip64)')
}
console.log('Über den Dateipfad')
{
  const dir = mkdtempSync(join(tmpdir(), 'boardlab-zip-')), p = join(dir, 'Zwei.zip'), k = join(dir, 'K.kicad_pcb')
  try {
    writeFileSync(p, zip({ 'A.brd': eagle(11), 'B.brd': eagle(12) })); writeFileSync(k, kicad()); writeFileSync(join(dir, 'K.kicad_pro'), project)
    ok(fails(() => loadBoardFile(p)) instanceof BoardChoice && wide(loadBoardFile(p, 'B')) === 12 && loadBoardFile(p, 'A').name === 'A', 'loadBoardFile: Auswahl über den zweiten Wert')
    ok(JSON.stringify(loadBoardFile(k).rules) === JSON.stringify(importBoard('K.kicad_pcb', strToU8(kicad()), { project }).rules), '… KiCad mit Projektdatei wie bisher')
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
{ // Ein gekipptes Bit in der Koordinate: Die Platine läse sich still 100 mm versetzt
  for (const level of [0, 6] as const) {
    const z = zipSync({ 'a.kicad_pcb': strToU8(kicad()) }, { level }), bad = z.slice(), at = level ? 30 + 'a.kicad_pcb'.length + 200 : new TextDecoder('latin1').decode(z).indexOf('(at 10 10)') + 4
    bad[at] ^= 1
    ok(wide(importBoard('a.zip', z)) === 30 && says(() => importBoard('a.zip', bad), /Zip-Archiv ist beschädigt/), level ? 'Bit im gepackten Teil gekippt: Meldung' : 'Bit in einer Koordinate gekippt: Meldung statt falscher Lage')
  }
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
