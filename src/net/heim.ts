// Gemeinsamer Ort von Fenster, MCP-Server und Vermittler: %USERPROFILE%\.boardlab. Bewusst nicht AppData: Startet Claude ein Programm
// und ist selbst ein Store-Paket, leitet Windows neue Dateien in AppData in den Ordner des Pakets um – das Fenster sähe sie nie, und
// umgekehrt verdeckte dort eine alte Kopie die echte. Nur für Node/Electron.
//   BOARDLAB_HOME   anderer Ort (Tests)
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const homeDir = (env: NodeJS.ProcessEnv = process.env) => env.BOARDLAB_HOME?.trim() || join(env.USERPROFILE || homedir(), '.boardlab')

let count = 0
/** Datei in einem Zug ersetzen: daneben schreiben, auf den Datenträger zwingen, tauschen. Ein Abbruch lässt die alte ganz. */
export function replaceFile(file: string, data: string | Uint8Array, mode = 0o600) {
  mkdirSync(dirname(file), { recursive: true })
  let tmp = '', h = -1
  // Rest eines abgebrochenen Schreibens unter derselben Nummer: die nächste nehmen
  for (let i = 0; h < 0; i++) try { tmp = `${file}.${process.pid}.${++count}.tmp`; h = openSync(tmp, 'wx', mode) } catch (e) { if (i >= 20 || (e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
  try {
    try { const b = typeof data === 'string' ? Buffer.from(data) : data; for (let at = 0; at < b.length;) at += writeSync(h, b, at); try { fsyncSync(h) } catch { /* kann nicht jedes Laufwerk */ } } finally { closeSync(h) }
    for (let i = 0; ; i++) try { renameSync(tmp, file); return } catch (e) {
      // Virenscanner oder das andere Programm liest gerade: kurz warten
      if (i >= 8 || !/^(EPERM|EACCES|EBUSY)$/.test((e as NodeJS.ErrnoException).code ?? '')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (i + 1))
    }
  } catch (e) { rmSync(tmp, { force: true }); throw e }
}
export function readJson<T>(file: string): T | null { try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return null } }

/** Was der MCP-Server vom Fenster wissen muss (früher las er dessen Einstellungen in AppData). Nie Zugangsdaten. */
export interface Shared { libraryDir?: string; /** Ort des installierten Programms, damit Claude es öffnen kann (mcp/oeffnen.ts) */ app?: string; /** Gegenplatinen, die der Nutzer im Fenster selbst gewählt hat (main/userFiles.ts) */ matingBoards?: string[] }
const sharedFile = (env?: NodeJS.ProcessEnv) => join(homeDir(env), 'gemeinsam.json')
export const readShared = (env?: NodeJS.ProcessEnv): Shared => { const s = readJson<Shared>(sharedFile(env)); return s && typeof s === 'object' ? s : {} }
/** Ersetzt nur, was genannt ist; undefined nimmt eine Angabe heraus */
export function writeShared(part: Shared) { try { const s: Shared = { ...readShared(), ...part }; if (JSON.stringify(readShared()) !== JSON.stringify(s)) replaceFile(sharedFile(), JSON.stringify(s)) } catch (e) { console.error('Gemeinsame Angaben:', e) } }

/** Läuft der Prozess auf diesem Rechner noch? (EPERM: läuft, gehört aber jemand anderem) */
export function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}
/** Das Update läuft: So lange startet der Vermittler (native/bruecke) den Server nicht – er sperrte dem Installer sonst die Programmdateien. */
export const maintenanceFile = (env?: NodeJS.ProcessEnv) => join(homeDir(env), 'wartung.json')
