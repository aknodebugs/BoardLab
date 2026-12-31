// Sicheres Schreiben einer Datei: erst vollständig daneben, dann tauschen – und je Zieldatei immer nur ein
// Schreibvorgang zur selben Zeit. Reine Node-Funktionen ohne Electron, damit sie sich testen lassen (tests/project.ts).
import { access, constants, open, readdir, rename, rm, stat } from 'node:fs/promises'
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

const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? ''
/** So lange auf ein anderes Programm warten, das die Datei gerade liest (Virenscanner, Datensicherung, Abgleich) */
const BUSY_MS = 2000
async function swap(tmp: string, file: string, check?: () => void) {
  // performance.now läuft auch weiter, wenn jemand die Uhr verstellt
  for (const t0 = performance.now(); ;) try { check?.(); await rename(tmp, file); return } catch (e) {
    // Schreibgeschützt bleibt schreibgeschützt: nicht warten
    if (!/^(EPERM|EACCES|EBUSY)$/.test(codeOf(e)) || performance.now() - t0 > BUSY_MS || !await access(file, constants.W_OK).then(() => true, () => false)) throw e
    await new Promise(r => setTimeout(r, 40))
  }
}
/** Der Grund in Worten statt „EPERM: operation not permitted, rename …" mit zwei Pfaden; code bleibt für den Aufrufer */
async function inWords(e: unknown, file: string, swapping: boolean): Promise<Error> {
  const c = codeOf(e), n = `„${basename(file)}"`, busy = /^(EPERM|EACCES|EBUSY)$/.test(c)
  const why = c === 'ENOSPC' ? 'Auf dem Laufwerk ist kein Platz mehr.' : c === 'ENOENT' ? `Der Ordner ${dirname(file)} ist nicht erreichbar oder gelöscht.` : c === 'EROFS' ? 'Das Laufwerk ist schreibgeschützt.'
    : busy && swapping ? await access(file, constants.W_OK).then(() => true, () => false) ? `${n} ist gerade in einem anderen Programm offen. Kurz warten und noch einmal speichern.` : `${n} ist schreibgeschützt.`
    : busy ? `In den Ordner ${dirname(file)} darf BoardLab nicht schreiben.` : ''
  return why ? Object.assign(new Error(why, { cause: e }), { code: c }) : e as Error
}
/**
 * Rechte der neuen Datei (Linux, macOS): die der bisherigen. Sonst wäre eine Einstellungsdatei mit Zugangsdaten, die nur ihr Besitzer lesen
 * durfte, nach dem Tausch für alle lesbar. Unter Windows erbt sie die Rechte des Ordners.
 */
export const modeFor = (had: { mode: number } | null, fresh?: number, platform: NodeJS.Platform = process.platform): number | undefined => platform === 'win32' ? undefined : had ? had.mode & 0o777 : fresh
async function writeOnce(file: string, data: string | Uint8Array, check?: () => void, fresh?: number) {
  const tmp = tempNameOf(file); let swapping = false
  try {
    const mode = modeFor(await stat(file).catch(() => null), fresh), h = await open(tmp, 'w', mode)
    try {
      // was die Voreinstellung (umask) beim Anlegen weggenommen hat
      if (mode !== undefined) await h.chmod(mode)
      await h.writeFile(data)
      // Auf den Datenträger zwingen, bevor getauscht wird: sonst kann nach Stromausfall oder Absturz des Dateiservers die
      // Umbenennung schon gelten, der Inhalt aber fehlen (leere Datei unter dem Projektnamen). Kann ein Laufwerk das
      // nicht (manche Netzfreigaben), geht es ohne weiter – wie bisher.
      await h.sync().catch(() => {})
    } finally { await h.close() }
    swapping = true; await swap(tmp, file, check)
  } catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw await inWords(e, file, swapping) }
  await cleanTemps(file)
}

/**
 * Erst daneben vollständig schreiben (und auf den Datenträger zwingen), dann tauschen: bricht etwas ab (Netzlaufwerk
 * weg, Platte voll, Strom weg), bleibt die alte Datei heil. Mehrere Aufrufe für dieselbe Datei laufen hintereinander
 * in der Reihenfolge der Aufrufe – der letzte gewinnt, nie stehen zwei Stände gemischt in der Datei. Ein Fehler trifft
 * nur den eigenen Aufruf, nicht die folgenden.
 * check läuft unmittelbar vor jedem Tauschversuch, auch nach dem Warten auf ein anderes Programm: Wirft es, bleibt die Datei,
 * wie sie ist. So fällt auf, wenn sie sich inzwischen geändert hat. fresh = Rechte, falls es die Datei noch nicht gibt (Linux, macOS).
 */
export function writeAtomic(file: string, data: string | Uint8Array, check?: () => void, fresh?: number): Promise<void> {
  const k = keyOf(file)
  const run = (queues.get(k) ?? Promise.resolve()).then(() => writeOnce(file, data, check, fresh))
  const tail = run.catch(() => {})
  queues.set(k, tail)
  void tail.then(() => { if (queues.get(k) === tail) queues.delete(k) })
  return run
}
