// Automatische Sicherung: im Browser darf sie der 3D-Modellbibliothek nicht in die Quere kommen, auf der Platte muss sie
// Abbrüche und gleichzeitige Aufträge überstehen.
//   npx tsx tests/backup.ts
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProject, saveProject } from '../src/core/edit/project'
import { emptyBoard } from '../src/core/schematic/toBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const src = (f: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', f), 'utf8')
const dbNames = (text: string) => [...text.matchAll(/indexedDB\.open\('([^']+)'/g)].map(m => m[1])

console.log('Sicherung')
const backupDb = dbNames(src('renderer/src/platform.ts')), modelDb = dbNames(src('renderer/src/modelLibrary.ts'))
ok(backupDb.length === 1 && modelDb.length >= 1 && !modelDb.includes(backupDb[0]), `eigene Datenbank für die Sicherung (${backupDb[0]}), getrennt von der Modellbibliothek (${modelDb[0]}) – gleiche Namen mit verschiedenen Tabellen legen sich gegenseitig lahm`)
const b = { ...emptyBoard('Sicherungstest'), edited: true }
const back = loadProject(saveProject(b))
ok(back.name === 'Sicherungstest' && back.copperLayers.join() === b.copperLayers.join() && back.edited === true, 'der gesicherte Text ist ein vollständiges Projekt und lässt sich wieder öffnen')

console.log('Ablage: nichts überschreiben, nichts verlieren')
{
  const { writeBackup, readBackup, clearBackup, putAside, shelve, shelf, readShelf, dropShelf, SHELF_CLAUDE } = await import('../src/main/backupStore')
  const dir = await mkdtemp(join(tmpdir(), 'boardlab-ablage-')), names = async () => (await shelf(dir)).map(x => x.name)
  try {
    await writeBackup(dir, 'last', 'Gerettet', 'ALT')
    // ohne zu warten, wie aus der Oberfläche: beiseite, neuer Stand, löschen nach dem Speichern
    await Promise.all([putAside(dir), writeBackup(dir, 'last', 'Von Claude', 'NEU'), clearBackup(dir, 'last')])
    const [x] = await shelf(dir); ok(x?.name === 'Gerettet' && (await readShelf(dir, x.id))?.text === 'ALT' && await readBackup(dir, 'last') === null, 'nicht zurückgeholte Sicherung bleibt, auch wenn das neue Projekt gesichert und gespeichert wird')
    await putAside(dir); ok((await names()).length === 1, 'nichts da: nichts beiseitezulegen')
    for (let i = 0; i < 8; i++) { await shelve(dir, 'Claude ' + i, 'C' + i, true); await new Promise(r => setTimeout(r, 3)) }
    for (let i = 0; i < 7; i++) await shelve(dir, 'Nutzer ' + i, 'N' + i)
    const all = await names(); ok(all.filter(n => /Claude/.test(n)).length === SHELF_CLAUDE && all.includes('Claude 7') && !all.includes('Claude 0') && all.filter(n => /Nutzer/.test(n)).length === 7 && all.includes('Gerettet'), 'begrenzt wird nur, woran allein Claude gearbeitet hat')
    await dropShelf(dir, x.id); ok(!(await names()).includes('Gerettet') && await readShelf(dir, x.id) === null, 'einzeln verwerfen')
    ok(await dropShelf(dir, '../stand').then(() => false, () => true) && await readShelf(dir, '..\\x').then(() => false, () => true), 'keine fremden Pfade')
  } finally { await rm(dir, { recursive: true, force: true }) }
}

console.log('Tutorial: eigener Platz für das geparkte Projekt')
{
  const { writeBackup, readBackup, clearBackup, slotOf } = await import('../src/main/backupStore')
  const dir = await mkdtemp(join(tmpdir(), 'boardlab-sicherung-'))
  try {
    await writeBackup(dir, 'parked', 'Mein Projekt', 'GEPARKT')
    await writeBackup(dir, 'last', 'Demo', 'DEMO')
    await writeBackup(dir, 'last', 'Demo', 'DEMO2')        // Auto-Sicherung schreibt weiter in 'last'
    ok((await readBackup(dir, 'parked'))?.text === 'GEPARKT', 'Auto-Sicherung (Platz „last“) überschreibt das geparkte Projekt nicht')
    await clearBackup(dir, 'last')                          // Speichern der Demo
    ok((await readBackup(dir, 'last')) === null && (await readBackup(dir, 'parked'))?.name === 'Mein Projekt', 'Speichern (Löschen von „last“) lässt das geparkte Projekt stehen')
    ok(slotOf(undefined) === 'last' && slotOf('x') === 'last' && slotOf('parked') === 'parked', 'unbekannter Platz → „last“ (ältere Aufrufe ohne Platz)')
    await clearBackup(dir, 'parked')
    ok((await readBackup(dir, 'parked')) === null, 'geparktes Projekt lässt sich einzeln löschen')

    console.log('Sicherung auf der Platte: Reihenfolge und Abbrüche')
    const big = (c: string) => c.repeat(3_000_000), file = (n: string) => join(dir, n)
    void writeBackup(dir, 'last', 'Netzteil', big('a')); void writeBackup(dir, 'last', 'Netzteil', big('b'))
    const done = clearBackup(dir, 'last'), after = readBackup(dir, 'last')
    ok((await after) === null && (await done, !readdirSync(dir).some(n => n.startsWith('stand'))), 'Löschen (Projekt gespeichert) überholt laufende Sicherungen nicht: danach ist keine mehr da')
    const both = await Promise.all([writeBackup(dir, 'last', 'Netzteil', big('c')), writeBackup(dir, 'last', 'Netzteil', big('d')), readBackup(dir, 'last')])
    ok(both[2]?.text === big('d'), 'zwei Sicherungen zugleich: die letzte steht vollständig da')
    // Fassungen bis 0.7.3 schrieben beide über dieselbe stand.tmp – ein Hindernis dort darf nicht mehr stören
    mkdirSync(file('stand.tmp'))
    await writeBackup(dir, 'last', 'Netzteil', 'STAND')
    ok((await readBackup(dir, 'last'))?.text === 'STAND' && !readdirSync(dir).some(n => /\.\d+\.\d+\.tmp$/.test(n)), 'eigene Zwischendatei je Schreibvorgang, keine bleibt liegen')
    rmSync(file('stand.tmp'), { recursive: true }); writeFileSync(file('stand.tmp'), 'Rest einer älteren Fassung')
    for (const [text, what] of [['', 'leer'], ['{"name":"Netz', 'abgeschnitten'], ['null', 'ohne Inhalt'], [null, 'fehlt']] as const) {
      if (text === null) rmSync(file('stand.json')); else writeFileSync(file('stand.json'), text)
      const r = await readBackup(dir, 'last')
      ok(r?.text === 'STAND' && r.name === 'Unbenanntes Projekt' && Math.abs(Date.now() - r.time) < 60000, `Angaben zur Sicherung ${what}: der Stand selbst kommt trotzdem zurück`)
    }
    await clearBackup(dir, 'last')
    ok(!readdirSync(dir).length, 'Löschen räumt alles auf, auch die Zwischendatei älterer Fassungen')
    writeFileSync(file('stand.json'), '{"name":"Alt","time":1}')
    ok((await readBackup(dir, 'last')) === null && (writeFileSync(file('stand.boardlab'), ''), (await readBackup(dir, 'last')) === null), 'nur die Angaben oder ein leerer Stand: keine Sicherung')
    ok(await writeBackup(join(file('stand.json'), 'unmöglich'), 'last', 'x', 'y').then(() => false, () => true) && await writeBackup(dir, 'last', 'Neu', 'GUT').then(() => true, () => false), 'ein Fehler wird gemeldet und hält die nächsten Aufträge nicht auf')
  } finally { await rm(dir, { recursive: true, force: true }) }
  const app = src('renderer/src/App.tsx')
  ok(/backupWrite\(own\.name, projectText\(own\), 'parked'\)/.test(app), 'Tutorial-Start sichert das ungespeicherte Projekt in den Platz „parked“')
  ok(/const backupDirty = dirty && !onTourDemo/.test(app) && /dirtyBoard\.current = backupDirty \?/.test(app), 'während des Tutorials sichert die Auto-Sicherung die Demo nicht')
  ok(/st\?\.parked\) void backupWrite\(st\.board\.name, projectText\(st\.board\), 'parked'\)/.test(app) && /st\?\.parked\) await backupWriteStrict\(st\.board\.name, projectText\(st\.board\), 'parked'\)/.test(app), 'Schließen und Update-Neustart sichern das geparkte Projekt')
  ok(/backupRead\('parked'\)\.then\(setParked\)/.test(app) && /onClick=\{restoreParked\}/.test(app), 'der nächste Start bietet das geparkte Projekt zum Wiederherstellen an')
  ok(/else void backupClear\(\)\r?\n/.test(app), 'Speichern löscht nur „last“ (backupClear ohne Platz)')
  const plat = src('renderer/src/platform.ts')
  ok(/s\.put\([^\n]*, slot\)\)/.test(plat), 'Browser: eigener Schlüssel je Platz in der Sicherungsdatenbank')
}

console.log(failed ? `\n${failed} Fehler` : '\nSicherung: alles in Ordnung')
if (failed) process.exit(1)
