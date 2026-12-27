// Projektdatei (.boardlab): Rundlauf, Formatversionen mit Umstellung, die Sperrdatei für das Netzlaufwerk und das sichere Schreiben.
//   npx tsx tests/project.ts
import { spawn } from 'node:child_process'
import { chmodSync, closeSync, ftruncateSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROJECT_VERSION, isProject, loadProject, migrateProject, saveProject, type ProjectDoc } from '../src/core/edit/project'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { buildNetlist } from '../src/core/schematic/schematic'
import { importBoard } from '../src/core/importBoard'
import { LOCK_MAX_AGE, LOCK_REFRESH, acquireLock, foreignLock, judgeLock, lockFileOf, parseLock, refreshLock, releaseLock, releaseLockSync } from '../src/main/lock'
import { loadBoardFile, readBoardFile } from '../src/mcp/boardFile'
import { TEMP_MAX_AGE, cleanTemps, tempNameOf, writeAtomic } from '../src/main/atomic'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const err = (f: () => unknown): string => { try { f(); return '' } catch (e) { return (e as Error).message } }

console.log('Projektdatei')
const step = new Uint8Array([0, 1, 2, 250, 255, 128, 7])
const b = { ...emptyBoard('Rundlauf'), edited: true, stepData: { 'modell': step } }
const text = saveProject(b)
ok(isProject(text) && isProject('﻿' + text), 'die Datei wird am Anfang als Projekt erkannt (auch mit BOM)')
const back = loadProject(text)
ok(back.name === 'Rundlauf' && back.copperLayers.join() === b.copperLayers.join() && back.edited === true, 'Rundlauf: Name, Lagen und Felder kommen unverändert zurück')
const u8 = back.stepData?.['modell']
ok(u8 instanceof Uint8Array && u8.length === step.length && u8.every((v, i) => v === step[i]), 'Rundlauf: Binärdaten (Uint8Array) kommen Byte für Byte zurück')
ok(loadProject('﻿' + text).name === 'Rundlauf', 'BOM am Anfang (so schreibt die Desktop-Anwendung) wird toleriert')

// Feld „app": wird geschrieben, beim Laden übergangen
const withApp = saveProject(b, '9.8.7')
const raw = JSON.parse(withApp) as Record<string, unknown>
ok(raw.app === '9.8.7' && raw.boardlab === PROJECT_VERSION && withApp.startsWith('{"boardlab":'), '„app" steht in der Datei, „boardlab" bleibt vorne')
ok(!('app' in JSON.parse(saveProject(b))), 'ohne Angabe kein Feld „app"')
const lb = loadProject(withApp) as unknown as Record<string, unknown>
ok(lb.name === 'Rundlauf' && !('app' in lb), '„app" wird beim Laden übergangen (gehört nicht zur Platine)')
ok(PROJECT_VERSION === 1, 'Formatversion bleibt 1 – ältere BoardLab-Versionen öffnen die Dateien weiter')

// Fehler
const newer = JSON.stringify({ boardlab: PROJECT_VERSION + 1, app: '99.0.0', board: JSON.parse(text).board })
const eNewer = err(() => loadProject(newer))
ok(/neueren BoardLab-Version/.test(eNewer) && /99\.0\.0/.test(eNewer), `Datei aus neuerer Version: verständlicher Fehler („${eNewer}")`)
ok(/beschädigt/.test(err(() => loadProject('{"boardlab":1,'))), 'abgeschnittene Datei: „beschädigt"')
ok(/keine BoardLab-Projektdatei/.test(err(() => loadProject('{"foo":1}'))), 'fremdes JSON: „keine BoardLab-Projektdatei"')
ok(/keine BoardLab-Projektdatei/.test(err(() => loadProject('{"boardlab":"x","board":{}}'))), 'Version kein Zahlwert: abgelehnt')
const partial = JSON.parse(text) as { board: Record<string, unknown> }
delete partial.board.tracks
const ePart = err(() => loadProject(JSON.stringify(partial)))
ok(/unvollständig/.test(ePart) && /tracks/.test(ePart), `unvollständige Datei nennt das Feld („${ePart}")`)

// Umstellungen
console.log('Umstellung alter Dateien')
const old: ProjectDoc = { boardlab: 0, board: { ...(JSON.parse(text).board as Record<string, unknown>), traces: [{ layer: 'F.Cu', a: { x: 1, y: 1 }, b: { x: 5, y: 1 }, w: 0.3, net: 0 }] } }
delete (old.board as Record<string, unknown>).tracks
const calls: number[] = []
const m01 = { 0: (d: ProjectDoc): ProjectDoc => { calls.push(0); const { traces, ...rest } = d.board; return { ...d, board: { ...rest, tracks: traces } } } }
const up = migrateProject(old, m01)
ok(up.boardlab === 1 && Array.isArray(up.board.tracks) && !('traces' in up.board) && calls.join() === '0', 'Test-Umstellung 0 → 1 wird angewandt und setzt die Version')
ok(loadProject(JSON.stringify(old), m01).tracks.length === 1, 'loadProject wendet die Umstellung beim Laden an')
ok(/altes Format \(0\)/.test(err(() => loadProject(JSON.stringify(old)))), 'ohne passende Umstellung: verständlicher Fehler statt halber Platine')
const order: string[] = []
const chain = {
  1: (d: ProjectDoc): ProjectDoc => { order.push('1→2'); return { ...d, board: { ...d.board, a: 1 } } },
  2: (d: ProjectDoc): ProjectDoc => { order.push('2→3'); return { ...d, board: { ...d.board, b: (d.board.a as number) + 1 } } },
}
const three = migrateProject({ boardlab: 1, board: {} }, chain, 3)
ok(three.boardlab === 3 && three.board.b === 2 && order.join(' ') === '1→2 2→3', 'künstliche Liste 1 → 2 → 3: der Reihe nach, jede sieht das Ergebnis der vorigen')
ok(migrateProject({ boardlab: 1, board: { x: 1 } }).board.x === 1, 'aktuelle Version: nichts zu tun')
ok(/fehlgeschlagen/.test(err(() => migrateProject({ boardlab: 0, board: {} }, { 0: () => ({ boardlab: 0 } as unknown as ProjectDoc) }))), 'kaputte Umstellung (ohne Platine): Fehler')

// Sperrdatei
console.log('Sperrdatei')
const me = { host: 'WERKSTATT-PC', user: 'anna', pid: 4242 }
const now = Date.UTC(2026, 11, 8, 10, 0, 0)
const lock = (o: Partial<{ host: string; user: string; pid: number; since: number }>) => JSON.stringify({ host: 'BUERO-PC', user: 'ben', pid: 77, since: now - 3600e3, ...o })
const alive = (pids: number[]) => (p: number) => pids.includes(p)
ok(lockFileOf(join('X:', 'Projekte', 'Netzteil.boardlab')) === join('X:', 'Projekte', '.~Netzteil.boardlab.lock'), 'Sperrdatei liegt neben dem Projekt als .~<Name>.lock')
ok(judgeLock(null, me, now).take, 'keine Sperre: übernehmen')
const fresh = judgeLock(lock({}), me, now, alive([]))
ok(!fresh.take && fresh.foreign?.host === 'BUERO-PC' && fresh.foreign.user === 'ben', 'frisch, anderer Rechner: nicht übernehmen, Rechner und Benutzer bekannt')
ok(judgeLock(lock({ since: now - LOCK_MAX_AGE - 1000 }), me, now, alive([])).take, 'älter als 24 h: übernehmen')
ok(judgeLock(lock({ host: 'werkstatt-pc', pid: 4242 }), me, now, alive([4242])).take, 'eigene Sperre (Rechnername ohne Groß/Klein): übernehmen')
ok(!judgeLock(lock({ host: 'WERKSTATT-PC', pid: 5000 }), me, now, alive([5000])).take, 'gleicher Rechner, anderer laufender Prozess: nicht übernehmen')
ok(judgeLock(lock({ host: 'WERKSTATT-PC', pid: 5000 }), me, now, alive([])).take, 'gleicher Rechner, Prozess läuft nicht mehr: übernehmen')
ok(judgeLock('{kaputt', me, now).take && judgeLock('', me, now).take && judgeLock('{"host":"X"}', me, now).take, 'kaputter oder unvollständiger Inhalt: übernehmen')
ok(parseLock('﻿' + lock({}))?.pid === 77, 'Inhalt mit BOM wird gelesen')

const dir = mkdtempSync(join(tmpdir(), 'boardlab-sperre-'))
try {
  const file = join(dir, 'Netzteil.boardlab'), lf = lockFileOf(file)
  const read = () => parseLock(readFileSync(lf, 'utf8'))
  writeFileSync(file, '{}')
  const a = await acquireLock(file, me, now, alive([]))
  const content = read()
  ok(a.held && !a.foreign && content?.host === me.host && content.user === 'anna' && content.pid === me.pid && content.since === now && content.opened === now, 'anlegen: Sperre mit host, user, pid, since, opened')
  const other = { host: 'BUERO-PC', user: 'ben', pid: 77 }
  const b2 = await acquireLock(file, other, now + 60e3, alive([]))
  ok(!b2.held && b2.foreign?.host === me.host && read()?.pid === me.pid, 'zweiter Rechner: bekommt den Hinweis, die Sperre bleibt unverändert')
  ok((await foreignLock(file, other, now + 60e3, alive([])))?.host === me.host && await foreignLock(file, me, now + 60e3, alive([])) === null, 'Rückfrage vor „Speichern unter": fremde frische Sperre wird gemeldet, die eigene nicht')
  await releaseLock(file, other); releaseLockSync(file, other)
  ok(existsSync(lf), 'fremde Sperre wird beim Freigeben nicht gelöscht (asynchron und synchron)')

  // Auffrischen: Lebenszeichen nur in der eigenen Sperre
  const later = now + LOCK_REFRESH
  ok(await refreshLock(file, me, later) && read()?.since === later && read()?.opened === now && read()?.user === 'anna', 'auffrischen: eigene Sperre bekommt neues since, opened (seit wann offen) bleibt')
  const before = readFileSync(lf, 'utf8')
  ok(!await refreshLock(file, other, later + 5) && readFileSync(lf, 'utf8') === before, 'auffrischen: fremde Sperre (anderer Rechner) bleibt unangetastet')
  ok(!await refreshLock(file, { ...me, pid: 4243 }, later + 5) && readFileSync(lf, 'utf8') === before, 'auffrischen: fremde Sperre (gleicher Rechner, anderer Prozess) bleibt unangetastet')
  const longOpen = now + LOCK_MAX_AGE + 30 * 60e3
  ok(await refreshLock(file, me, longOpen - 3600e3) && !(await acquireLock(file, other, longOpen, alive([]))).held, 'aufgefrischte Sperre: nach über 24 h offenem Projekt übernimmt ein anderer Rechner sie nicht')
  const again = await acquireLock(file, me, longOpen, alive([]))
  ok(again.held && read()?.since === longOpen && read()?.opened === now, 'dieselbe Datei erneut übernommen: opened bleibt')
  writeFileSync(lf, JSON.stringify({ host: me.host, user: 'anna', pid: me.pid, since: now }))
  ok(await refreshLock(file, me, later) && read()?.opened === now, 'auffrischen: Sperre älterer Fassung (ohne opened) bekommt opened aus since')

  await releaseLock(file, me)
  ok(!existsSync(lf), 'eigene Sperre wird freigegeben')
  ok(!await refreshLock(file, me, later) && !existsSync(lf), 'auffrischen: ohne Sperrdatei wird keine angelegt')
  await acquireLock(file, me, now, alive([])); releaseLockSync(file, me)
  ok(!existsSync(lf), 'eigene Sperre wird synchron freigegeben (Beenden)')
  writeFileSync(lf, lock({ since: now - LOCK_MAX_AGE - 1 }))
  const c = await acquireLock(file, me, now, alive([]))
  ok(c.held && read()?.host === me.host, 'veraltete Sperre wird übernommen')
  writeFileSync(lf, 'Unsinn')
  ok(!await refreshLock(file, me, later) && readFileSync(lf, 'utf8') === 'Unsinn', 'auffrischen: kaputte Sperre bleibt unangetastet')
  ok((await acquireLock(file, me, now, alive([]))).held, 'kaputte Sperre wird übernommen')
  const gone = join(dir, 'fehlt', 'Projekt.boardlab')
  let threw = false
  try {
    const r = await acquireLock(gone, me, now)
    ok(!r.held && !r.foreign, 'Ordner fehlt: keine Sperre, kein Hinweis')
    ok(!await refreshLock(gone, me, now) && await foreignLock(gone, me, now) === null, 'Ordner fehlt: auffrischen und prüfen melden nichts')
    await releaseLock(gone, me); releaseLockSync(gone, me)
  } catch { threw = true }
  ok(!threw, 'Fehler beim Anlegen/Auffrischen/Löschen werfen nie (Öffnen und Speichern gehen weiter)')

  // Sicheres Schreiben
  console.log('Sicheres Schreiben')
  const target = join(dir, 'Platine.boardlab')
  const t1 = tempNameOf(target), t2 = tempNameOf(target)
  ok(t1 !== t2 && t1.startsWith(target + '.' + process.pid + '.') && t1.endsWith('.tmp'), 'Zwischendatei: je Schreibvorgang ein eigener Name neben dem Ziel')
  const big = (ch: string) => ch.repeat(2_000_000)
  const A = big('a'), B = big('b')
  const res = await Promise.allSettled([writeAtomic(target, A), writeAtomic(target, B)])
  const got = readFileSync(target, 'utf8')
  ok(res.every(r => r.status === 'fulfilled'), 'zwei gleichzeitige Schreibvorgänge: keiner meldet einen Fehler')
  ok(got === A || got === B, 'zwei gleichzeitige Schreibvorgänge: die Datei ist vollständig einer der beiden Stände')
  ok(got === B, 'hintereinander in Aufrufreihenfolge: der zuletzt begonnene Stand steht in der Datei')
  const many = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => writeAtomic(target, String(i).repeat(50_000))))
  ok(many.every(r => r.status === 'fulfilled') && readFileSync(target, 'utf8') === '11'.repeat(50_000), 'zwölf Schreibvorgänge auf einmal (gehaltene Taste): alle gelingen, der letzte gewinnt')
  ok(!readdirSync(dir).some(n => n.endsWith('.tmp')), 'keine Zwischendatei bleibt liegen')
  const bad = join(dir, 'fehlt', 'x.boardlab')
  const mixed = await Promise.allSettled([writeAtomic(bad, 'x'), writeAtomic(target, 'gut'), writeAtomic(bad, 'y')])
  ok(mixed[0].status === 'rejected' && mixed[2].status === 'rejected' && mixed[1].status === 'fulfilled' && readFileSync(target, 'utf8') === 'gut', 'Fehler (Ordner fehlt) trifft nur den eigenen Aufruf, andere Dateien und spätere Aufrufe laufen weiter')
  writeFileSync(target, 'alt')
  const dirAsFile = join(target, 'unter.boardlab')
  ok((await Promise.allSettled([writeAtomic(dirAsFile, 'neu')]))[0].status === 'rejected' && readFileSync(target, 'utf8') === 'alt', 'schlägt das Schreiben fehl, bleibt die vorhandene Datei unverändert')
  await writeAtomic(target, new Uint8Array([1, 2, 3]))
  ok(readFileSync(target).length === 3, 'Binärdaten werden unverändert geschrieben')

  // Ein anderes Programm liest die Datei gerade (Virenscanner, Datensicherung): kurz warten statt scheitern
  if (process.platform === 'win32') {
    const hold = (ms: number) => new Promise<void>(r => { const p = spawn('powershell.exe', ['-NoProfile', '-Command', `$h=[IO.File]::Open('${target}','Open','Read','ReadWrite');'auf';Start-Sleep -Milliseconds ${ms};$h.Close()`]); p.stdout.once('data', () => r()) })
    await hold(500); await writeAtomic(target, 'gewartet'); ok(readFileSync(target, 'utf8') === 'gewartet', 'Datei 0,5 s von einem anderen Programm gelesen: Speichern wartet und gelingt')
    await hold(3200); const e = await writeAtomic(target, 'x').then(() => null, (e: NodeJS.ErrnoException) => e)
    ok(!!e && /in einem anderen Programm offen/.test(e.message) && !!e.code && !/rename|operation/.test(e.message) && readFileSync(target, 'utf8') === 'gewartet', 'länger belegt: verständliche Meldung, die Datei bleibt')
    await new Promise(r => setTimeout(r, 1400))
  }
  chmodSync(target, 0o444); const t0 = Date.now(), ro = await writeAtomic(target, 'x').then(() => '', (e: Error) => e.message); chmodSync(target, 0o666)
  if (process.platform === 'win32') ok(/schreibgeschützt/.test(ro) && Date.now() - t0 < 1000, 'schreibgeschützte Datei: gleich gemeldet, ohne Warten')
  ok(/nicht erreichbar oder gelöscht/.test(await writeAtomic(bad, 'x').then(() => '', (e: Error) => e.message)), 'fehlender Ordner: in Worten')

  // Reste eines abgebrochenen Schreibens und Dateien, die keine Platine sein können
  writeFileSync(target, ''); const empty = await readBoardFile(target); ok(/ist leer \(0 Byte\).*Sicherung/.test(err(() => importBoard('x.boardlab', empty.bytes))) && /nur Nullen/.test(err(() => importBoard('x.boardlab', new Uint8Array(5000)))), 'leere Datei und Datei aus Nullen: gesagt, statt eine Liste der Formate zu nennen')
  { const h = openSync(target, 'w'); ftruncateSync(h, 410e6); closeSync(h); ok(/410 MB zu groß/.test(await readBoardFile(target).then(() => '', (e: Error) => e.message)) && /zu groß/.test(err(() => loadBoardFile(target))), 'zu große Datei: abgelehnt, bevor sie gelesen wird'); writeFileSync(target, 'x') }

  // Liegengebliebene Zwischendateien (Abbruch, bei dem auch das Aufräumen scheiterte)
  const mineOld = `${target}.${process.pid}.99999.tmp`          // eigener Prozess: sofort weg
  const otherOld = `${target}.1.7.tmp`, otherNew = `${target}.1.8.tmp`   // fremder Prozess: erst nach einer Stunde
  const neighbour = join(dir, `Andere.boardlab.${process.pid}.1.tmp`)   // gehört zu einer anderen Datei
  const lookalike = `${target}.notiz.tmp`                              // kein Name von BoardLab
  for (const f of [mineOld, otherOld, otherNew, neighbour, lookalike]) writeFileSync(f, 'rest')
  const old = new Date(Date.now() - TEMP_MAX_AGE - 60e3)
  utimesSync(otherOld, old, old)
  await writeAtomic(target, 'neu')
  ok(!existsSync(mineOld) && !existsSync(otherOld), 'aufräumen: eigene und über eine Stunde alte fremde Zwischendateien verschwinden beim nächsten Speichern')
  ok(existsSync(otherNew), 'aufräumen: frische Zwischendatei eines anderen Prozesses bleibt (er schreibt vielleicht gerade)')
  ok(existsSync(neighbour) && existsSync(lookalike) && readFileSync(target, 'utf8') === 'neu', 'aufräumen: andere Dateien im Ordner und die Projektdatei bleiben unberührt')
  ok(await cleanTemps(target, Date.now() + TEMP_MAX_AGE + 60e3) === 1 && !existsSync(otherNew), 'aufräumen: nach einer Stunde gilt auch die fremde als liegengeblieben')
  ok(await cleanTemps(join(dir, 'fehlt', 'x.boardlab')) === 0, 'aufräumen: fehlender Ordner wirft nicht')
} finally { rmSync(dir, { recursive: true, force: true }) }

// Gespeichert wird mit UTF-8-BOM (wie project:save im Hauptprozess) – Öffnen läuft über importBoard und muss das lesen
{
  const dir2 = mkdtempSync(join(tmpdir(), 'boardlab-bom-'))
  try {
    const b0 = emptyBoard('BOM-Test')
    const file = join(dir2, 'BOM-Test.boardlab')
    await writeAtomic(file, '﻿' + saveProject(b0))
    const bytes = new Uint8Array(readFileSync(file))
    ok(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, 'BOM: Datei beginnt mit EF BB BF')
    let back: ReturnType<typeof importBoard> | null = null
    try { back = importBoard('BOM-Test.boardlab', bytes) } catch (e) { ok(false, 'BOM: importBoard wirft: ' + (e as Error).message) }
    ok(!!back && back.name === b0.name && back.copperLayers.length === b0.copperLayers.length, 'BOM: gespeichertes Projekt lässt sich wieder öffnen')
  } finally { rmSync(dir2, { recursive: true, force: true }) }
}

// Beschädigte Einträge: alles Lesbare bleibt, der Rest wird gezählt und gemeldet
{
  const { demoKicadPcb } = await import('../src/core/demo')
  const { runDrc } = await import('../src/core/drc')
  const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const raw = () => JSON.parse(saveProject(demo)) as { board: any }
  const same = loadProject(JSON.stringify(raw()))
  ok(same.warnings.length === demo.warnings.length && saveProject(same) === saveProject(demo), 'heile Datei: nichts verändert, keine Meldung')
  const d = raw(), b = d.board
  delete b.bbox; delete b.copperThickness; delete b.thickness; delete b.graphics; delete b.texts; delete b.warnings
  b.tracks[0].a = null; b.tracks[1].w = 'x'; b.tracks[2].net = 9999
  b.vias.push({ at: { x: 1 }, d: 0.6, drill: 0.3, net: 1 })
  b.footprints[0].pads[0].size = null; b.footprints[1].rot = null; b.footprints.push(null)
  b.zones.push({ layer: 'F.Cu', net: 1, polys: 'kaputt', filled: true })
  const r = loadProject(JSON.stringify(d))
  ok(r.tracks.length === demo.tracks.length - 2 && r.tracks[0].net === 0 && r.vias.length === demo.vias.length && r.footprints.length === demo.footprints.length && r.footprints[0].pads.length === demo.footprints[0].pads.length - 1, 'unlesbare Bahnen, Vias, Pads und Bauteile fallen weg, der Rest bleibt')
  ok(Math.abs(r.bbox.maxX - demo.bbox.maxX) < 0.2 && r.copperThickness['F.Cu'] === 0.035 && r.thickness === 1.6, 'fehlende Maße, Kupferdicken und Grenzen werden ergänzt')
  ok(/^7 Einträge/.test(r.warnings.at(-1) ?? ''), 'Verlust wird gemeldet: ' + r.warnings.at(-1))
  let worked = true; try { runDrc(r) } catch { worked = false }
  ok(worked, 'die Regelprüfung läuft auf der geretteten Platine')
}

// Schaltplan in der Datei: kaputte Einträge dürfen Schaltplan und Netzliste nicht abbrechen, der Verlust wird gemeldet
{
  const pin = (num: string, x: number) => ({ num, name: num, type: 'passive', at: { x, y: 0 }, rot: 0, len: 1.27, unit: 0, hidden: false })
  const def = { name: 'R', extends: '', props: { Reference: 'R' }, units: 1, pins: [pin('1', -2.54), pin('2', 2.54)], shapes: [{ unit: 0, t: 'rect' as const, a: { x: -1, y: 1 }, b: { x: 1, y: -1 }, fill: 'none' }] }
  const sym = (ref: string, x: number) => ({ def: 'X:R', ref, value: '1k', footprint: '', at: { x, y: 0 }, rot: 0, mirror: false, unit: 1 })
  const board = { ...emptyBoard('sch'), schematic: { defs: { 'X:R': def }, symbols: [sym('R1', 0), sym('R2', 10.16)], wires: [{ a: { x: 2.54, y: 0 }, b: { x: 7.62, y: 0 } }], labels: [{ at: { x: 2.54, y: 0 }, text: 'A' }], nc: [{ x: -2.54, y: 0 }] } }
  const good = loadProject(saveProject(board))
  ok(JSON.stringify(good.schematic) === JSON.stringify(board.schematic) && !good.warnings.length, 'heiler Schaltplan kommt unverändert zurück')
  type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
  const harm: [string, (s: Any, b: Any) => void][] = [['nc fehlt', s => delete s.nc], ['labels fehlt', s => delete s.labels], ['defs fehlt', s => delete s.defs], ['Symbol null', s => { s.symbols[1] = null }], ['Symbol ohne Ort', s => delete s.symbols[1].at], ['Draht ohne Enden', s => { s.wires[0] = {} }],
    ['Zeichnung ohne Pins', s => delete s.defs['X:R'].pins], ['Beschriftung ohne Text', s => { s.labels[0].text = null }], ['Schaltplan ist ein Text', (_, b) => { b.schematic = 'x' }]]
  for (const [name, f] of harm) {
    const d = JSON.parse(saveProject(board)); f(d.board.schematic, d.board)
    let got = ''; try { const l = loadProject(JSON.stringify(d)); if (l.schematic) buildNetlist(l.schematic); got = l.warnings.at(-1) ?? '' } catch (e) { got = 'Absturz: ' + (e as Error).message }
    ok(/^Schaltplan: .*unlesbar/.test(got), `${name}: ${got.slice(0, 80)}`)
  }
}

console.log(failed ? `\n${failed} Fehler` : '\nProjektdatei: alles in Ordnung')
process.exit(failed ? 1 : 0)
