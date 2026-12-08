// Sicheres Schreiben einer Datei: erst vollständig daneben, dann tauschen – und je Zieldatei immer nur ein
// Schreibvorgang zur selben Zeit. Reine Node-Funktionen ohne Electron, damit sie sich testen lassen (tests/project.ts).
import { open, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

let counter = 0
/** Name der Zwischendatei neben file: Prozess und laufende Nummer – zwei Schreibvorgänge teilen sich nie eine */
export const tempNameOf = (file: string) => `${file}.${process.pid}.${++counter}.tmp`
/** Zwischendateien fremder Prozesse gelten erst nach dieser Zeit als liegengeblieben (ein anderer Rechner schreibt vielleicht gerade) */
export const TEMP_MAX_AGE = 3600 * 1000

const keyOf = (file: string) => { const r = resolve(file); return process.platform === 'win32' ? r.toLowerCase() : r }
/** je Zieldatei das Ende der Warteschlange (wirft nie) */
const queues = new Map<string, Promise<void>>()

/**
 * Liegengebliebene Zwischendateien von file entfernen („<Datei>.<pid>.<n>.tmp" – bleibt zurück, wenn beim Abbruch auch
 * das Aufräumen scheitert, z. B. Netz weg). Die eigenen dieses Prozesses sofort – je Datei läuft nur ein
 * Schreibvorgang, es ist also keine in Arbeit –, die anderer Prozesse erst, wenn sie älter als eine Stunde sind.
 * Fehler gehen still durch. Rückgabe: Zahl der entfernten Dateien.
 */
export async function cleanTemps(file: string, now = Date.now()): Promise<number> {
  const dir = dirname(file), prefix = basename(file).toLowerCase() + '.'
  let names: string[]
  try { names = await readdir(dir) } catch { return 0 }
  let n = 0
  for (const name of names) {
    const m = name.toLowerCase().startsWith(prefix) ? /^(\d+)\.\d+\.tmp$/.exec(name.slice(prefix.length)) : null
    if (!m) continue
    const f = join(dir, name)
    try {
      if (Number(m[1]) !== process.pid && now - (await stat(f)).mtimeMs <= TEMP_MAX_AGE) continue
      await rm(f, { force: true }); n++
    } catch { /* Netz weg oder gesperrt: beim nächsten Speichern */ }
  }
  return n
}

async function writeOnce(file: string, data: string | Uint8Array) {
  const tmp = tempNameOf(file)
  try {
    const h = await open(tmp, 'w')
    try {
      await h.writeFile(data)
      // Auf den Datenträger zwingen, bevor getauscht wird: sonst kann nach Stromausfall oder Absturz des Dateiservers die
      // Umbenennung schon gelten, der Inhalt aber fehlen (leere Datei unter dem Projektnamen). Kann ein Laufwerk das
      // nicht (manche Netzfreigaben), geht es ohne weiter – wie bisher.
      await h.sync().catch(() => {})
    } finally { await h.close() }
    await rename(tmp, file)
  } catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw e }
  await cleanTemps(file)
}

/**
 * Erst daneben vollständig schreiben (und auf den Datenträger zwingen), dann tauschen: bricht etwas ab (Netzlaufwerk
 * weg, Platte voll, Strom weg), bleibt die alte Datei heil. Mehrere Aufrufe für dieselbe Datei laufen hintereinander
 * in der Reihenfolge der Aufrufe – der letzte gewinnt, nie stehen zwei Stände gemischt in der Datei. Ein Fehler trifft
 * nur den eigenen Aufruf, nicht die folgenden.
 */
export function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const k = keyOf(file)
  const run = (queues.get(k) ?? Promise.resolve()).then(() => writeOnce(file, data))
  const tail = run.catch(() => {})
  queues.set(k, tail)
  void tail.then(() => { if (queues.get(k) === tail) queues.delete(k) })
  return run
}
