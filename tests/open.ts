// Der Weg vom Öffnen-Knopf bis zur Platine: mehrere Platinen in einer Datei, Dateien daneben, Lesen im Hintergrund,
// Hinweise des Imports, Speichern für KiCad. Alle Dateien sind hier selbst gebaut.  npx tsx tests/open.ts
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { createElement } from 'react'
import 'react-dom/client' // vor dem nachgebauten Fenster laden: Mit einem halben document käme es nicht zurecht
import { renderToStaticMarkup } from 'react-dom/server'
import { ZIP_LIMITS } from '../src/core/import/archive'
import { importNotes } from '../src/core/import/notes'
import { BOARD_EXTENSIONS, importBoard, listBoards } from '../src/core/importBoard'
import { loadBoardFile, readBoardFile } from '../src/mcp/boardFile'
import type { Board } from '../src/core/model'
import type { ImportReply } from '../src/renderer/src/importWorker'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const fail = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
const wide = (b: Board) => Math.round(b.bbox.maxX - b.bbox.minX)

// ---------- Baukasten ----------
const zip = (f: Record<string, string | Uint8Array>) => zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])))
const kicad = (w = 30) => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") (net 1 "A") (net 2 "B")
  (gr_rect (start 0 0) (end ${w} 20) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))
  (footprint "Lib:R" (layer "F.Cu") (at 10 10) (property "Reference" "R1" (at 0 0) (layer "F.SilkS")) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A")))
  (segment (start 5 5) (end 9 5) (width 0.3) (layer "F.Cu") (net 1)) (segment (start 5 5.35) (end 9 5.35) (width 0.3) (layer "F.Cu") (net 2)))`
const project = JSON.stringify({ board: { design_settings: { rules: { min_clearance: 0.33 } } }, net_settings: { classes: [{ name: 'Default', clearance: 0.33, track_width: 0.44, via_diameter: 0.9, via_drill: 0.45 }] } })
const rules = '(version 1)\n(rule "Netz zu Kleinspannung" (constraint clearance (min 6mm)))'
/** EasyEDA Standard, w mm breit, mit n Leiterbahnen */
const std = (w: number, n = 1) => { const x = 4000 + w / 0.254; return JSON.stringify({ head: { docType: '3' }, shape: [`TRACK~1~10~~4000 3000 ${x} 3000 ${x} 3080 4000 3080 4000 3000~gge1~0`, ...Array.from({ length: n }, (_, i) => `TRACK~1~1~N1~4010 ${3010 + i * 5} 4030 ${3010 + i * 5}~t${i}~0`)], layers: ['1~TopLayer~#FF0000~true~true~true~', '10~BoardOutLine~#FF00FF~true~false~true~'] }) }
const bytes = strToU8

console.log('Mehrere Platinen in einer Datei')
{
  const z = zip({ 'Projekt/A/Platine.kicad_pcb': kicad(41), 'Projekt/B/Platine.kicad_pcb': kicad(42), 'Projekt/lies.txt': 'x' }), l = listBoards('Paket.zip', z)
  ok(l.length === 2 && l.every(b => b.kind === 'KiCad' && (b.size ?? 0) > 300) && l[0].name === 'Projekt/A/Platine.kicad_pcb', 'Archiv: beide mit Ordner, Art und Dateigröße genannt')
  ok(l.map(b => wide(importBoard('Paket.zip', z, { board: b.id }))).join() === '41,42', '… und jede Kennung öffnet genau ihre Platine, auch bei gleichem Dateinamen')
  ok(listBoards('a.zip', zip({ 'a.kicad_pcb': kicad() })).length === 1 && listBoards('a.kicad_pcb', bytes(kicad())).length === 0, 'eine Platine: nichts zu wählen')
  const e = zip({ 'Eins.json': std(50, 1), 'Zwei.json': std(60, 3) }), le = listBoards('easy.zip', e)
  ok(le.length === 2 && new Set(le.map(b => b.id)).size === 2 && le.map(b => wide(importBoard('easy.zip', e, { board: b.id }))).sort().join() === '50,60', 'EasyEDA-Archiv: die Platinen des Projekts, jede lässt sich öffnen')
  const nested = zip({ 'Ablage/Projekt.epro2': e }), ln = listBoards('Ablage.zip', nested)
  ok(ln.length === 2 && ln.map(b => wide(importBoard('Ablage.zip', nested, { board: b.id }))).sort().join() === '50,60', '… auch wenn das Projekt selbst gepackt in einem Archiv liegt')
  ok(/beschädigt/.test(fail(() => listBoards('defekt.zip', z.subarray(0, 60)))), 'beschädigtes Archiv: Meldung statt einer erfundenen Auswahl')
}

console.log('Dateien neben der Platine')
{
  const named = (b: Board) => b.warnings.some(w => /\.kicad_dru.*Netz zu Kleinspannung/.test(w))
  ok(named(importBoard('a.zip', zip({ 'x/K.kicad_pcb': kicad(), 'x/K.kicad_dru': rules, 'x/K.kicad_pro': project }))) && importBoard('a.zip', zip({ 'x/K.kicad_pcb': kicad(), 'x/K.kicad_pro': project })).rules?.clearance === 0.33, 'Archiv: Projektdatei gilt, eigene Regeln werden genannt')
  ok(!named(importBoard('a.zip', zip({ 'x/K.kicad_pcb': kicad(), 'y/K.kicad_dru': rules }))), 'Regeln aus einem anderen Ordner gehören nicht dazu')
  const dir = mkdtempSync(join(tmpdir(), 'boardlab-auf-')), p = join(dir, 'K.kicad_pcb')
  try {
    writeFileSync(p, kicad()); writeFileSync(join(dir, 'K.kicad_pro'), '\uFEFF' + project); writeFileSync(join(dir, 'K.kicad_dru'), rules)
    const f = await readBoardFile(p), b = importBoard(f.name, f.bytes, f)
    ok(f.rules === rules && f.project === project && named(b) && b.rules?.clearance === 0.33, 'Öffnen von der Platte: beide Dateien daneben werden mitgelesen')
    ok(named(loadBoardFile(p)), '… ebenso über den Dateipfad')
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

console.log('Größe von Archiven')
{
  const keep = { ...ZIP_LIMITS }, big = 'x'.repeat(5000)
  const total = (f: Record<string, string>) => { ZIP_LIMITS.total = 4000; try { return fail(() => importBoard('a.zip', zip(f))) } finally { Object.assign(ZIP_LIMITS, keep) } }
  ok(/ausgepackt zu groß/.test(total({ 'pcb/A.epcb2': '{}', 'sch/S/S.ecfg': big })), 'EasyEDA: Die .ecfg zählt zur Größe des Archivs')
  ZIP_LIMITS.total = 4000; ok(/ausgepackt zu groß/.test(fail(() => listBoards('a.zip', zip({ 'pcb/A.epcb2': '{}', 'sch/S/S.ecfg': big })))), '… und schon beim Nachsehen, welche Platinen darin liegen'); Object.assign(ZIP_LIMITS, keep)
  for (const d of ['POUR', 'FONT']) ok(/ausgepackt zu groß/.test(total({ 'project.json': '{}', 'PCB/a.epcb': '{}', [`${d}/b.x`]: big })), `… der Ordner ${d} auch`)
}

console.log('Hinweise des Imports')
{
  const n = importNotes([
    'EAGLE speichert bei Kupferflächen nur Umriss und Regeln, nicht die Füllung. BoardLab hat die 2 Kupferflächen nach den Regeln der Datei selbst gefüllt; Feinheiten am Rand können abweichen.',
    'Abgleich Schaltplan ↔ Platine: 3 Abweichung(en) bei 34 verglichenen Pins in 11 Netzen.', '  U1 Pin 4: im Schaltplan offen', '  nur auf der Platine: PAD1',
    'Schaltplan: 9 × Zeichnung/Grafik auf dem Blatt nicht übernommen.', 'Das hier kennt noch niemand.',
    '6 Langlöcher reichen auf den Innenlagen über den Kupferring des Pads hinaus. BoardLab hält beim Füllen Abstand zum ganzen Loch.',
    'Keine geschlossene Platinenkontur (Edge.Cuts) gefunden – Rechteck um alle Elemente angenommen.',
    '183 Via(s) haben in der Datei keine echte Bohrung (unter 0,05 mm). So kann sie niemand fertigen.'
  ])
  ok(n.map(x => x.level[0]).join('') === 'wwwbbbi', `Wichtiges zuerst: ${n.map(x => x.topic).join(', ')}`)
  const s = n.find(x => x.topic === 'Schaltplan' && x.level === 'wichtig')
  ok(s?.lines.length === 2 && s.raw.length === 3, 'eingerückte Zeilen sind Einzelheiten desselben Hinweises')
  ok(n.find(x => /niemand\.$/.test(x.text))?.level === 'beachten', 'Unbekanntes steht unter „Bitte beachten", nicht unter „Zur Kenntnis"')
  ok(n.find(x => /Langlöcher/.test(x.text))?.topic === 'Vias und Bohrungen' && n.find(x => /EAGLE/.test(x.text))?.topic === 'Kupferflächen', 'das Thema nennt der erste Satz')
  ok(importNotes(['Abgleich Schaltplan ↔ Platine: alle 142 Pins in 20 Netzen stimmen mit den Pad-Netzen überein.'])[0].level === 'info' && importNotes(['Für die Leiterbahnen fehlt eine Angabe.'])[0].level === 'wichtig', 'ein guter Abgleich ist nur zur Kenntnis, Fehlendes wichtig')
  ok(importNotes([]).length === 0 && importNotes(['  Zeile ohne Hinweis davor'])[0]?.text === 'Zeile ohne Hinweis davor', 'leer und ohne Kopfzeile')
}

// ---------- Oberfläche ohne Browser ----------
const clicks: { name: string; blob?: Blob }[] = []
const G = globalThis as unknown as Record<string, unknown>
G.window = globalThis; G.localStorage = { getItem: () => null, setItem: () => undefined }
G.document = { createElement: () => ({ href: '', download: '', click(this: { download: string; href: string }) { clicks.push({ name: this.download, blob: urls.get(this.href) }) } }) }
const urls = new Map<string, Blob>(); URL.createObjectURL = b => { const u = 'blob:' + urls.size; urls.set(u, b as Blob); return u }

console.log('Lesen im Hintergrund')
{
  const sent: ImportReply[] = []; G.self = { postMessage: (m: ImportReply) => sent.push(structuredClone(m)) }
  await import('../src/renderer/src/importWorker')
  const work = (d: object) => { sent.length = 0; (G.self as { onmessage: (e: { data: object }) => void }).onmessage({ data: { id: 7, side: {}, ...d } }); return sent }
  const [r] = work({ op: 'open', name: 'K.kicad_pcb', bytes: bytes(kicad()), side: { project } })
  let same = 'board' in r; if ('board' in r) try { assert.deepStrictEqual(r.board, importBoard('K.kicad_pcb', bytes(kicad()), { project })) } catch { same = false }
  ok(same && r.id === 7, 'der Thread liefert dieselbe Platine wie das direkte Lesen')
  const two = zip({ 'A.kicad_pcb': kicad(41), 'B.kicad_pcb': kicad(42) }), [c] = work({ op: 'open', name: 'z.zip', bytes: two })
  ok('choice' in c && c.choice.length === 2, 'mehrere Platinen: Auswahl statt Meldung')
  const [w] = work({ op: 'open', name: 'z.zip', bytes: two, side: { board: 'B.kicad_pcb' } }); ok('board' in w && wide(w.board) === 42, '… mit der Wahl die gewünschte')
  const f = work({ op: 'peek', name: 'z.zip', bytes: two, items: [...('choice' in c ? c.choice : []), { id: 'fehlt', name: 'fehlt', kind: 'KiCad' }] }).map(x => 'fact' in x ? x.fact : null)
  ok(f.length === 3 && f[0]?.parts === 1 && Math.round(f[1]?.w ?? 0) === 42 && !!f[2]?.error, 'Kenndaten je Platine; was sich nicht öffnen lässt, nennt den Grund')
  const [x] = work({ op: 'open', name: 'x.brd', bytes: bytes('nichts') }); ok('error' in x && /EAGLE/.test(x.error), 'Fehler kommen als Text zurück')

  const { readImport, findBoards, stopImport, ImportStopped } = await import('../src/renderer/src/importJob')
  const b = await readImport({ name: 'K.kicad_pcb', bytes: bytes(kicad(33)) }); ok('board' in b && wide(b.board) === 33, 'ohne Hintergrund-Thread liest das Fenster selbst')
  ok((await findBoards({ name: 'z.zip', bytes: two })).length === 2, '… und findet die Platinen eines Archivs')
  const p = readImport({ name: 'K.kicad_pcb', bytes: bytes(kicad()) }).then(() => null, e => e as Error); stopImport(); ok(await p instanceof ImportStopped, 'Abbrechen beendet das Lesen')
  const old = readImport({ name: 'alt.kicad_pcb', bytes: bytes(kicad(34)) }).then(() => null, e => e as Error), neu = await readImport({ name: 'neu.kicad_pcb', bytes: bytes(kicad(35)) })
  ok(await old instanceof ImportStopped && 'board' in neu && wide(neu.board) === 35, 'eine zweite Datei löst die erste ab')
}

console.log('Status der Schritte')
{
  const { countFindings, stepCounts } = await import('../src/renderer/src/statusJob'), b = importBoard('K.kicad_pcb', bytes(kicad())), c = stepCounts(b)
  ok(c.drc[0] > 0, `Verstoß gegen den Abstand zählt als Fehler (${c.drc.join(' / ')})`)
  // Nachgebauter Thread: Er antwortet erst, wenn der Test es sagt
  const jobs: (() => void)[] = []
  G.Worker = class { onmessage?: (e: { data: unknown }) => void; postMessage(m: { id: number; board: Board }) { if ('partData' in m) return /* nimmt im echten Thread partDataIn.ts entgegen */; jobs.push(() => this.onmessage?.({ data: { id: m.id, counts: stepCounts(structuredClone(m.board)) } })) } terminate() { /* nichts */ } }
  const a = countFindings(b), mid = countFindings({ ...b, tracks: [] }), last = countFindings({ ...b })
  jobs.shift()!(); ok(await a === null && await mid === null && jobs.length === 1, 'überholte Stände melden nichts, gerechnet wird nur der jüngste')
  jobs.shift()!(); assert.deepStrictEqual(await last, c); ok(true, '… und der bekommt sein Ergebnis')
  delete G.Worker
}

console.log('Dateien wählen und speichern')
{
  const { openedFiles, saveKicad, saveFile } = await import('../src/renderer/src/platform'), F = (n: string, t = 'x') => new File([t], n)
  const r = await openedFiles([F('lies.txt'), F('K.kicad_dru', rules), F('K.kicad_pro', project), F('K.kicad_pcb', kicad())])
  ok(r?.name === 'K.kicad_pcb' && r.project === project && r.rules === rules, 'aus mehreren Dateien: Platine, Projektdatei und Regeln')
  for (const e of BOARD_EXTENSIONS) if ((await openedFiles([F('a.txt'), F('b.' + e.toUpperCase())]))?.name !== 'b.' + e.toUpperCase()) ok(false, `Endung ${e} wird nicht als Platine erkannt`)
  ok(/Projektdatei/.test(await openedFiles([F('K.kicad_pro')]).then(() => '', e => (e as Error).message)) && /Regeldatei/.test(await openedFiles([F('K.kicad_dru')]).then(() => '', e => (e as Error).message)), 'nur Beiwerk von KiCad: verständliche Meldung')
  const s = await saveKicad('Platine', '(kicad_pcb)', '{}'), raw = async (i: number) => new Uint8Array(await clicks[i].blob!.arrayBuffer())
  ok(s?.project === true && clicks.map(c => c.name).join() === 'Platine.kicad_pcb,Platine.kicad_pro', 'im Browser zwei Downloads mit gleichem Namen')
  ok((await raw(0))[0] === 0x28 && (await raw(1))[0] === 0x7b, '… ohne Zeichenmarke am Anfang, die KiCad nicht liest')
  await saveFile('Liste.csv', 'ä;b'); ok((await raw(2))[0] === 0xef, 'Tabellen behalten sie für Excel')
}

console.log('Auswahl und Anzeige')
{
  const { BoardChoiceDialog, LoadingBox, fileSize } = await import('../src/renderer/src/boardChoice'), { ImportNotes } = await import('../src/renderer/src/importNotes')
  const items = [{ id: 'a', name: 'Ordner/A.kicad_pcb', kind: 'KiCad', size: 2.4e6 }, { id: 'b', name: 'B', kind: 'EasyEDA', parts: 1 }, { id: 'c', name: 'C.brd', kind: 'EAGLE', size: 300 }]
  const h = renderToStaticMarkup(createElement(BoardChoiceDialog, { file: 'x.zip', items, facts: { a: { id: 'a', parts: 12, w: 99.5, h: 72, layers: 4 }, c: { id: 'c', error: 'Datei <kaputt>' } }, onPick: () => undefined, onClose: () => undefined }))
  ok(/12 Bauteile · 99,5 × 72 mm · 4 Lagen/.test(h) && /KiCad · 2,4 MB/.test(h) && /<small>Ordner<\/small>/.test(h) && /1 Bauteil</.test(h), 'Name, Ordner, Zahl der Bauteile und Größe')
  ok(/nicht lesbar/.test(h) && /&lt;kaputt&gt;/.test(h) && (h.match(/role="option"/g) ?? []).length === 3 && /aria-modal="true"/.test(h), 'unlesbare Platine ist gekennzeichnet')
  ok(fileSize(300) === '1 kB' && fileSize(26.9e6) === '26,9 MB', 'Dateigrößen in Worten')
  ok(/disabled/.test(renderToStaticMarkup(createElement(LoadingBox, { name: 'a', size: 1, step: 'bauen' }))) && !/disabled/.test(renderToStaticMarkup(createElement(LoadingBox, { name: 'a', size: 1, step: 'lesen', stop: () => undefined }))), 'Abbrechen nur, solange gelesen wird')
  const long = 'Kupferfläche '.repeat(40) + 'Ende.', m = renderToStaticMarkup(createElement(ImportNotes, { warnings: ['Es fehlt ein Teil.', long, 'Schaltplan: Symbole ohne Anschluss: H1.'] }))
  ok((m.match(/<details/g) ?? []).length === 3 && /class="wichtig" open=""/.test(m) && !/class="info" open/.test(m) && !m.includes('Ende.') && /Mehr/.test(m), 'drei Gruppen, Harmloses eingeklappt, Langes gekürzt mit „Mehr"')
  ok(renderToStaticMarkup(createElement(ImportNotes, { warnings: [] })) === '', 'ohne Hinweise kein leerer Abschnitt')
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
