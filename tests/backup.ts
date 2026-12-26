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

console.log('Zwei Fenster, ein Sicherungsordner')
{
  const { writeBackup, readBackup, clearBackup, readShelf, shelve, shelf, dropShelf, openPlace, watchShelf } = await import('../src/main/backupStore')
  const dir = await mkdtemp(join(tmpdir(), 'boardlab-plaetze-')), text = (n: string) => saveProject(emptyBoard(n)), names = async () => (await shelf(dir)).map(x => x.name).sort()
  try {
    // Sicherung einer früheren Version: gleiche Namen wie immer
    writeFileSync(join(dir, 'stand.boardlab'), text('Alt')); writeFileSync(join(dir, 'stand.json'), JSON.stringify({ name: 'Alt', time: 5 }))
    const a = await openPlace(dir), b = await openPlace(dir)
    ok((await readBackup(dir, 'last', a.at))?.name === 'Alt' && await readBackup(dir, 'last', b.at) === null, 'Sicherung einer früheren Version: das erste Fenster bietet sie an, das zweite nicht noch einmal')
    await writeBackup(dir, 'last', 'Alpha', 'A', a.at); await writeBackup(dir, 'last', 'Beta', 'B', b.at); await writeBackup(dir, 'parked', 'Geparkt', text('Geparkt'), b.at)
    ok((await readBackup(dir, 'last', a.at))?.text === 'A' && (await readBackup(dir, 'last', b.at))?.text === 'B', 'keines überschreibt die Sicherung des anderen')
    // beide weg, das zweite mit Ungespeichertem; das nächste Fenster nimmt den ersten Platz und findet auch das andere
    await a.close(); await b.close(); const c = await openPlace(dir)
    ok((await readBackup(dir, 'last', c.at))?.name === 'Alpha' && (await names()).join() === 'Beta,Geparkt', 'verwaiste Plätze stehen beim nächsten Start in der Ablage')
    // abgestürzt: Der Prozess, der den Platz hielt, lebt nicht mehr
    await c.close(); writeFileSync(join(dir, 'stand-2.lebt'), JSON.stringify({ pid: 999_999_99, id: 'x' })); const d = await openPlace(dir); ok(d.at === '-2' && (await readBackup(dir, 'last', d.at))?.name === 'Alpha', 'nach einem Absturz gehört der Platz dem nächsten')
    const many = await Promise.all(Array.from({ length: 5 }, () => openPlace(dir))); ok(new Set([d, ...many].map(x => x.at)).size === 6, 'gleichzeitig gestartet: jedes bekommt einen eigenen Platz'); for (const x of many) await x.close()
    // jemand hat den Platz übernommen (Rechner schlief): Es wird nichts überschrieben
    writeFileSync(join(dir, 'stand-2.lebt'), JSON.stringify({ pid: process.pid, id: 'jemand' })); await d.check(); ok(d.at !== '-2', 'Platz inzwischen von einem anderen übernommen: ab jetzt ein neuer'); await writeBackup(dir, 'last', 'Gamma', 'G', d.at); ok((await readBackup(dir, 'last', '-2'))?.name === 'Alpha', 'der andere behält seine Sicherung'); await d.close()

    // Den Platz ohne Endung benutzt 0.8.1, vielleicht läuft es gerade daneben: nur lesen
    const alt = await mkdtemp(join(tmpdir(), 'boardlab-alt-')), f = (n: string) => join(alt, n), old = text('Aus 0.8.1'); writeFileSync(f('stand.boardlab'), old); writeFileSync(f('stand.json'), JSON.stringify({ name: 'Aus 0.8.1', time: 5 })); writeFileSync(f('geparkt.boardlab'), text('Geparkt 0.8.1'))
    const p = await openPlace(alt); ok(p.at !== '' && (await readBackup(alt, 'last', p.at))?.name === 'Aus 0.8.1' && readFileSync(f('stand.boardlab'), 'utf8') === old, 'Sicherung von 0.8.1 wird angeboten, und seine Datei bleibt unberührt')
    ok([(await readBackup(alt, 'parked', p.at))?.text, ...await Promise.all((await shelf(alt)).map(async x => (await readShelf(alt, x.id))?.text))].includes(text('Geparkt 0.8.1')), 'das geparkte Projekt ebenso')
    await writeBackup(alt, 'last', 'Neu', text('Neu'), p.at); writeFileSync(f('stand.boardlab'), text('0.8.1 weiter')); ok((await readBackup(alt, 'last', p.at))?.name === 'Neu', '0.8.1 schreibt daneben weiter: Unsere Sicherung bleibt'); await clearBackup(alt, 'last', p.at); ok(readFileSync(f('stand.boardlab'), 'utf8') === text('0.8.1 weiter'), 'und unser Aufräumen lässt seine liegen'); await p.close()
    writeFileSync(f('stand.boardlab'), old); for (const n of await shelf(alt)) await dropShelf(alt, n.id); const q = await openPlace(alt); ok(await readBackup(alt, 'last', q.at) === null && !(await shelf(alt)).length, 'schon angeboten und erledigt: nicht noch einmal'); await q.close()
    writeFileSync(f('stand.boardlab'), text('Später')); const s = await openPlace(alt); ok((await readBackup(alt, 'last', s.at))?.text === text('Später'), 'neue Arbeit in 0.8.1: wird wieder angeboten'); await s.close(); await rm(alt, { recursive: true, force: true })
    let seen = 0; const stop = watchShelf(dir, () => { seen++ }, 100); await new Promise(r => setTimeout(r, 200)); await shelve(dir, 'Neu', text('Neu')); await new Promise(r => setTimeout(r, 500)); const n = seen; const x = (await shelf(dir)).find(x => x.name === 'Neu')!; await dropShelf(dir, x.id); await new Promise(r => setTimeout(r, 500))
    ok(n > 0 && seen > n, 'ein anderes Fenster ändert die Ablage: Dieses erfährt es'); stop()
  } catch (e) { ok(false, 'Plätze: ' + (e as Error).message) } finally { await rm(dir, { recursive: true, force: true }) }
}

console.log('Ablage: Weggefallenes nennen, Unlesbares zeigen')
{
  const { shelve, shelf, dropSame, SHELF_LEFT } = await import('../src/main/backupStore')
  const dir = await mkdtemp(join(tmpdir(), 'boardlab-ablage2-')), text = saveProject(emptyBoard('Heil'))
  try {
    const gone: unknown[] = []; for (let i = 0; i < 6; i++) { gone.push(await shelve(dir, 'C' + i, text + ' '.repeat(i), true)); await new Promise(r => setTimeout(r, 3)) }
    ok(JSON.stringify(gone) === '[[],[],[],[],[],["C0"]]', 'fällt wegen der Grenze ein Projekt weg, wird es genannt')
    ok(JSON.stringify(await shelve(dir, 'Vom Nutzer', text + '\n')) === '[]', 'eigene Projekte verdrängen nichts')
    const other = await mkdtemp(join(tmpdir(), 'boardlab-verlassen-')); await shelve(other, 'Behalten', text); for (let i = 0; i < SHELF_LEFT + 3; i++) { await shelve(other, 'L' + i, text + ' '.repeat(i + 1), false, true); await new Promise(r => setTimeout(r, 3)) }
    const left = await shelf(other); ok(left.filter(x => x.left).length === SHELF_LEFT && left[0].name === 'L' + (SHELF_LEFT + 2) && left.some(x => x.name === 'Behalten'), 'ohne Speichern verlassen: die jüngsten bleiben, anderes bleibt unberührt')
    // dieselbe Arbeit nur einmal: verlassen, wieder geholt, wieder verlassen
    const n = (await shelf(other)).length; await shelve(other, 'Behalten', text, false, true); const l2 = await shelf(other), b = l2.find(x => x.name === 'Behalten'); ok(l2.length === n && !!b && !b.left, 'derselbe Stand noch einmal: ein Eintrag, und er zählt weiter als gewollt')
    await dropSame(other, text); ok(!(await shelf(other)).some(x => x.name === 'Behalten') && (await shelf(other)).length === n - 1, 'wieder offen: Nur der gleiche Stand verschwindet aus der Ablage'); await rm(other, { recursive: true, force: true })
    writeFileSync(join(dir, 'ablage-kaputt01.boardlab'), '{"boardlab":1,"board":{"na'); writeFileSync(join(dir, 'ablage-kaputt01.json'), '{'); writeFileSync(join(dir, 'ablage-kaputt02.boardlab'), ''); writeFileSync(join(dir, 'ablage-kaputt02.json'), JSON.stringify({ name: 'War mal da', time: 3 })); writeFileSync(join(dir, 'ablage-ohneinfo.boardlab'), text)
    const l = await shelf(dir), at = (id: string) => l.find(x => x.id === id) as { name: string; bad?: boolean } | undefined
    ok(at('kaputt01')?.bad === true && at('kaputt01')?.name === '', 'beschädigte Datei: nicht lesbar, ohne erfundenen Namen')
    ok(at('kaputt02')?.bad === true && at('kaputt02')?.name === 'War mal da', 'leere Datei: nicht lesbar, mit dem bekannten Namen')
    ok(at('ohneinfo')?.name === 'Heil' && !at('ohneinfo')?.bad, 'nur die Angaben fehlen: Der Name kommt aus dem Projekt')
    ok(l.filter(x => !(x as { bad?: boolean }).bad).length === 7, 'die übrigen sind lesbar')
  } catch (e) { ok(false, 'Ablage: ' + (e as Error).message) } finally { await rm(dir, { recursive: true, force: true }) }
}

console.log('Fassung vor Claudes Speichern')
{
  const { keepBefore, befores, readBefore, dropBefore, shelf, BEFORE_MAX } = await import('../src/main/backupStore')
  const dir = await mkdtemp(join(tmpdir(), 'boardlab-vorher-')), sic = join(dir, 'sicherung'), file = join(dir, 'Netzteil.boardlab'), text = '\ufeff' + saveProject(emptyBoard('Netzteil'))
  try {
    writeFileSync(file, text); await keepBefore(sic, file, 'neu'); const [x] = await befores(sic)
    ok(x?.name === 'Netzteil' && x.file === file && (await readBefore(sic, x.id))?.text === text, 'die alte Fassung liegt vollständig bereit, mit Name und Datei'); ok(!(await shelf(sic)).length && readdirSync(dir).length === 2, 'getrennt von der Ablage, nichts neben dem Projekt')
    await keepBefore(sic, file, text); await keepBefore(sic, join(dir, 'gibts nicht.boardlab'), 'x'); ok((await befores(sic)).length === 1, 'gleicher Inhalt oder neue Datei: nichts zu sichern')
    for (let i = 0; i < BEFORE_MAX + 2; i++) { writeFileSync(file, 'F' + i); await keepBefore(sic, file, 'neu'); await new Promise(r => setTimeout(r, 3)) } const l = await befores(sic); ok(l.length === BEFORE_MAX && (await readBefore(sic, l[0].id))?.text === 'F' + (BEFORE_MAX + 1), 'begrenzt, die jüngsten bleiben')
    await dropBefore(sic, l[0].id); ok((await befores(sic)).length === BEFORE_MAX - 1 && await dropBefore(sic, '../x').then(() => false, () => true), 'verwerfen, keine fremden Pfade')
    writeFileSync(join(dir, 'gesperrt'), ''); ok(await keepBefore(join(dir, 'gesperrt'), file, 'neu').then(() => false, () => true), 'geht es nicht, kommt der Fehler an')
  } catch (e) { ok(false, 'Vorher: ' + (e as Error).message) } finally { await rm(dir, { recursive: true, force: true }) }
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
  ok(/leave\('tutorial'\)/.test(app) && /park: async b => \{[\s\S]{0,400}backupWriteStrict\(b\.name, projectText\(b\), 'parked'\)/.test(app), 'Tutorial-Start sichert das ungespeicherte Projekt in den Platz „parked“')
  ok(/const backupDirty = dirty && !onTourDemo/.test(app) && /dirtyBoard\.current = backupDirty \?/.test(app), 'während des Tutorials sichert die Auto-Sicherung die Demo nicht')
  ok(/st\?\.parked\) void backupWrite\(st\.board\.name, projectText\(st\.board\), 'parked'\)/.test(app) && /st\?\.parked\) await backupWriteStrict\(st\.board\.name, projectText\(st\.board\), 'parked'\)/.test(app), 'Schließen und Update-Neustart sichern das geparkte Projekt')
  ok(/backupRead\('parked'\)[\s\S]{0,200}setParked\(parked\)/.test(app) && /onClick=\{\(\) => void restoreParked\(\)\}/.test(app), 'der nächste Start bietet das geparkte Projekt zum Wiederherstellen an')
  ok(/else void backupClear\(\)\r?\n/.test(app), 'Speichern löscht nur „last“ (backupClear ohne Platz)')
  const plat = src('renderer/src/platform.ts')
  ok(/s\.put\([^\n]*, slot\)\)/.test(plat), 'Browser: eigener Schlüssel je Platz in der Sicherungsdatenbank')
}

console.log(failed ? `\n${failed} Fehler` : '\nSicherung: alles in Ordnung')
if (failed) process.exit(1)
