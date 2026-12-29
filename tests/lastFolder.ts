// Dateidialoge fangen im zuletzt benutzten Ordner an (src/main/lastFolder.ts)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findLibraryPlace, isThere, stampOf } from '../src/main/erreichbar'
import { keepFolder, startAt } from '../src/main/lastFolder'
let bad = 0
const ok = (c: boolean, t: string) => { console.log((c ? 'ok      ' : 'FEHLER  ') + t); if (!c) bad++ }
const tmp = mkdtempSync(join(tmpdir(), 'boardlab-ordner-')), set = join(tmp, 'settings.json'), dir = join(tmp, 'Meine Platinen')
try {
  mkdirSync(dir); writeFileSync(set, JSON.stringify({ libraryDir: 'X' }))
  ok(await startAt(set) === undefined && await startAt(set, 'a.boardlab') === 'a.boardlab', 'ohne gemerkten Ordner bleibt der Vorschlag, wie er ist')
  keepFolder(set, join(dir, 'b.boardlab'))
  ok(await startAt(set) === dir && await startAt(set, 'a.boardlab') === join(dir, 'a.boardlab'), 'Öffnen und Speichern beginnen im letzten Ordner')
  ok(await startAt(set, join(tmp, 'c.zip')) === join(tmp, 'c.zip'), 'ein ganzer Pfad geht vor')
  ok(JSON.parse(readFileSync(set, 'utf8')).libraryDir === 'X', 'andere Einstellungen bleiben')
  keepFolder(set, undefined); keepFolder(set, 'nur-name.txt')
  ok(await startAt(set) === dir, 'Abbruch und bloßer Name ändern nichts')
  rmSync(dir, { recursive: true })
  ok(await startAt(set, 'a.boardlab') === 'a.boardlab', 'gelöschter Ordner oder fehlendes Laufwerk: wieder der bloße Name')
  const main = readFileSync(join(import.meta.dirname, '..', 'src', 'main', 'index.ts'), 'utf8')
  ok((main.match(/dialog\.show(Open|Save)Dialog\(/g) ?? []).length === 4 && /startAt\(settingsFile/.test(main), 'alle Dialoge des Hauptfensters gehen über denselben Weg')
} finally { rmSync(tmp, { recursive: true, force: true }) }
{
  // Netzlaufwerk, das nicht antwortet: Das Programm wartet eine kurze Frist und startet mit der mitgelieferten Bibliothek
  const dead = '\\\\server\\weg', asked: string[] = [], ask = (p: string) => { asked.push(p); return p.startsWith(dead) ? new Promise<boolean>(r => { setTimeout(() => r(true), 400) }) : Promise.resolve(p.startsWith('C:\\da')) }
  const at = (p: string) => isThere(p, 80, ask), t0 = Date.now(), lib = await findLibraryPlace({ saved: dead + '\\Bib', usual: [dead + '\\x', 'C:\\nix'], grund: 'G' }, at), took = Date.now() - t0
  if (process.platform === 'win32') {
    ok(lib.dir === 'G' && lib.waiting === dead + '\\Bib' && !lib.remember && took < 300, `eingestellter Ordner antwortet nicht: mitgelieferte Bibliothek, der Ordner bleibt eingestellt (${took} ms)`)
    ok(asked.filter(p => p.startsWith(dead)).length === 1, 'je Laufwerk nur eine wartende Nachfrage')
    await new Promise(r => setTimeout(r, 400)); ok(await isThere(dead + '\\Bib', 600, ask) === true, 'antwortet es wieder, wird es gefunden')
    const f = await findLibraryPlace({ saved: 'C:\\weg', usual: ['C:\\da'], grund: 'G' }, at), k = await findLibraryPlace({ saved: 'C:\\da', usual: ['C:\\nix'], grund: 'G' }, at), n = await findLibraryPlace({ saved: '', usual: ['C:\\nix'], grund: '' }, at), e = await findLibraryPlace({ fixed: dead, saved: '', usual: ['C:\\nix'], grund: 'G' }, () => Promise.resolve(null))
    ok(f.dir === 'C:\\da' && f.remember === true && k.dir === 'C:\\da' && !k.remember && n.dir === 'C:\\nix' && e.dir === 'G' && e.waiting === dead, 'sonst wie bisher: eingestellt, üblicher Ort, Vorschlag')
  }
}
{
  // Verbund auf Freigaben, die nicht antworten: jede Runde endet nach der Frist, und je Rechner wartet nur ein Zugriff
  let n = 0; const never = () => { n++; return new Promise<boolean>(() => undefined) }, t0 = Date.now()
  const stumm = async () => ({ mtimeMs: +await never() })
  const got = [await stampOf('\\\\stumm\\a\\x.boardlab', 60, stumm), await stampOf('\\\\stumm\\b\\y.boardlab', 60, stumm), await stampOf('\\\\STUMM\\a\\x.boardlab', 60, stumm)]
  if (process.platform === 'win32') ok(got.every(t => t === null) && n === 1 && Date.now() - t0 < 1000, `zwei Freigaben eines stummen Rechners: keine Antwort, ${n} wartender Zugriff`)
  { let k = 0; const still = async () => { k++; return new Promise<{ mtimeMs: number }>(() => undefined) }; const l = [await stampOf('\\\\?\\UNC\\still1\\a\\x.boardlab', 40, still), await stampOf('\\\\?\\UNC\\still2\\a\\x.boardlab', 40, still)]; if (process.platform === 'win32') ok(l.every(t => t === null) && k === 2, 'lange Netzpfade: Jeder Rechner zählt für sich') }
  ok((await stampOf(import.meta.filename))! > 0 && await stampOf(import.meta.filename + '.weg') === null, 'Zeitstempel: vorhandene Datei, fehlende Datei')
}
console.log(bad ? `${bad} Fehler` : 'Letzter Ordner: alles in Ordnung'); process.exit(bad ? 1 : 0)
