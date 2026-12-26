// Strg+S und Claude an derselben Datei: fremde Änderungen erkennen, eigene und bloßes Anfassen nicht melden.
//   npx tsx tests/fileState.ts
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileStates } from '../src/main/fileState'
import { lockFileOf } from '../src/main/lock'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const dir = mkdtempSync(join(tmpdir(), 'boardlab-stand-')), file = join(dir, 'Netzteil.boardlab')
try {
  const s = new Session(); s.newProject({ name: 'Netzteil', width: 50, height: 40 }); s.saveProject({ path: file })
  const w = new FileStates(), { readFileSync } = await import('node:fs')
  ok(await w.changed(file) === null, 'nie geöffnete Datei: keine Meldung')
  w.set(file, await w.before(file), readFileSync(file)); ok(await w.changed(file) === null, 'geöffnet, unverändert')
  utimesSync(file, new Date(), new Date(Date.now() + 5000)); ok(await w.changed(file) === null, 'nur angefasst (Abgleich, gerundete Zeit): keine Meldung')
  s.setBoardSize({ width: 60, height: 40 }); s.saveProject({ path: file }); const at = await w.changed(file)
  ok(at !== null && Math.abs(at.getTime() - statSync(file).mtimeMs) < 2, 'Claude hat gespeichert: Änderung erkannt')
  ok(await w.changed(file.toUpperCase()) !== null || process.platform !== 'win32', 'andere Schreibweise des Pfads, dieselbe Datei')
  writeFileSync(file, 'meins'); await w.wrote(file, 'meins'); ok(await w.changed(file) === null, 'nach eigenem Speichern: ruhig')
  writeFileSync(file, 'deins'); utimesSync(file, new Date(), new Date(Date.now() + 9000)); ok(await w.changed(file) !== null, 'gleich lang, anderer Inhalt: erkannt')
  rmSync(file); ok(await w.changed(file) === null, 'gelöscht: Speichern legt sie wieder an')
  // Strg+Z zurück in das Projekt vor dem Öffnen einer fremden Fassung derselben Datei
  const x = join(dir, 'Vier.boardlab'); writeFileSync(x, 'meins'); const v = new FileStates(); v.set(x, await v.before(x), 'meins'); const mein = v.at(x)
  writeFileSync(x, 'fremde Fassung'); const z = new FileStates(); z.set(x, await z.before(x), 'fremde Fassung'); v.offer(x, z.at(x)); v.commit(x); const fremd = v.at(x); ok(await v.changed(x) === null, 'fremde Fassung geöffnet: gilt als bekannt')
  v.back(x, mein); ok(await v.changed(x) !== null, 'zurück im eigenen Stand: Die fremde Fassung steht noch in der Datei, also fragen'); v.back(x, fremd); ok(await v.changed(x) === null, 'wieder vor: keine Frage')
  // umgekehrt: Claude speichert eine Datei, die im Fenster offen ist
  const other = join(dir, 'Zwei.boardlab'); writeFileSync(lockFileOf(other), JSON.stringify({ host: hostname(), user: 'x', pid: process.ppid, since: Date.now() }))
  ok(/BoardLab-Fenster/.test((s.saveProject({ path: other }) as { also_open?: string }).also_open ?? '') && !(s.saveProject({ path: join(dir, 'Drei.boardlab') }) as { also_open?: string }).also_open, 'save_project nennt ein Fenster, das die Datei offen hat')
} catch (e) { ok(false, (e as Error).stack ?? String(e)) } finally { rmSync(dir, { recursive: true, force: true }) }
{
  const d = mkdtempSync(join(tmpdir(), 'boardlab-neu-')), f = join(d, 'Eins.boardlab')
  try {
    const { readFileSync } = await import('node:fs'); writeFileSync(f, 'alt'); const v = new FileStates()
    const z = new FileStates(); z.set(f, await z.before(f), readFileSync(f)); v.offer(f, z.at(f)); ok(!await v.stale(f), 'zum Öffnen gelesen, seitdem unverändert')
    writeFileSync(f, 'gespeichert, während gefragt wurde'); ok(await v.stale(f), 'nach „Speichern" steht dort etwas anderes: neu lesen')
    ok(!await v.stale(join(d, 'andere.boardlab')), 'nicht angebotene Datei: nichts zu tun')
  } catch (e) { ok(false, (e as Error).stack ?? String(e)) } finally { rmSync(d, { recursive: true, force: true }) }
}
console.log(failed ? `\n${failed} Fehler` : '\nStand der Datei: alles in Ordnung')
process.exit(failed ? 1 : 0)
