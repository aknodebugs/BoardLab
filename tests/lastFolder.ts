// Dateidialoge fangen im zuletzt benutzten Ordner an (src/main/lastFolder.ts)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keepFolder, startAt } from '../src/main/lastFolder'
let bad = 0
const ok = (c: boolean, t: string) => { console.log((c ? 'ok      ' : 'FEHLER  ') + t); if (!c) bad++ }
const tmp = mkdtempSync(join(tmpdir(), 'boardlab-ordner-')), set = join(tmp, 'settings.json'), dir = join(tmp, 'Meine Platinen')
try {
  mkdirSync(dir); writeFileSync(set, JSON.stringify({ libraryDir: 'X' }))
  ok(startAt(set) === undefined && startAt(set, 'a.boardlab') === 'a.boardlab', 'ohne gemerkten Ordner bleibt der Vorschlag, wie er ist')
  keepFolder(set, join(dir, 'b.boardlab'))
  ok(startAt(set) === dir && startAt(set, 'a.boardlab') === join(dir, 'a.boardlab'), 'Öffnen und Speichern beginnen im letzten Ordner')
  ok(startAt(set, join(tmp, 'c.zip')) === join(tmp, 'c.zip'), 'ein ganzer Pfad geht vor')
  ok(JSON.parse(readFileSync(set, 'utf8')).libraryDir === 'X', 'andere Einstellungen bleiben')
  keepFolder(set, undefined); keepFolder(set, 'nur-name.txt')
  ok(startAt(set) === dir, 'Abbruch und bloßer Name ändern nichts')
  rmSync(dir, { recursive: true })
  ok(startAt(set, 'a.boardlab') === 'a.boardlab', 'gelöschter Ordner oder fehlendes Laufwerk: wieder der bloße Name')
  const main = readFileSync(join(import.meta.dirname, '..', 'src', 'main', 'index.ts'), 'utf8')
  ok((main.match(/dialog\.show(Open|Save)Dialog\(/g) ?? []).length === 4 && /startAt\(settingsFile/.test(main), 'alle Dialoge des Hauptfensters gehen über denselben Weg')
} finally { rmSync(tmp, { recursive: true, force: true }) }
console.log(bad ? `${bad} Fehler` : 'Letzter Ordner: alles in Ordnung'); process.exit(bad ? 1 : 0)
