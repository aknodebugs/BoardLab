// Eigene Bauteile als JSON-Dateien im Bibliotheksordner (/ext/user/save und /ext/user/delete, ext.ts): je Bauteil eine Datei mit
// seinem Namen. Windows unterscheidet bei Dateinamen Groß- und Kleinschreibung nicht: „soic8.json" und „SOIC8.json" sind dort
// eine Datei, auf anderen Systemen zwei. Hier geht darum nie ein Bauteil verloren, weil sich nur die Schreibweise ändert.
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeAtomic } from '../main/atomic'

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? ''

/** Speichern: erst daneben schreiben, dann tauschen – dabei bekommt die Datei auch die neue Schreibweise. from: bisheriger Name */
export async function saveUserPart(dir: string, spec: { name: string }, from?: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  const file = join(dir, spec.name + '.json'), text = JSON.stringify(spec, null, 1)
  for (let i = 0; ; i++) {
    try { await writeAtomic(file, text); break } catch (e) {
      // ein Virenscanner liest gerade: kurz warten
      if (i >= 5 || !/^(EPERM|EACCES|EBUSY)$/.test(codeOf(e))) throw e
      await new Promise(r => setTimeout(r, 100))
    }
  }
  // Nur die Schreibweise geändert: Wo beide Namen nebeneinander stehen können, bliebe das alte Bauteil sonst liegen
  if (from && from !== spec.name && same(from, spec.name)) {
    const names = await readdir(dir)
    if (names.includes(from + '.json') && names.includes(spec.name + '.json')) await rm(join(dir, from + '.json'), { force: true })
  }
}

/**
 * Löschen – nur, was wirklich so heißt: Steht in der Datei ein Bauteil anderer Schreibweise, gehört sie ihm. Lässt sie sich gerade
 * nicht lesen (gesperrt, Netz weg), ist nicht bekannt, was darin steht: dann bleibt sie, und es gibt eine Meldung.
 */
export async function deleteUserPart(dir: string, name: string): Promise<void> {
  const file = join(dir, name + '.json')
  let text: string
  try { text = await readFile(file, 'utf8') } catch (e) {
    if (codeOf(e) === 'ENOENT') return
    throw new Error(`„${name}“ ließ sich nicht löschen: Die Datei ist gerade nicht lesbar (${codeOf(e) || 'Fehler'}). Bitte noch einmal versuchen.`)
  }
  let inside: unknown = name
  try { inside = (JSON.parse(text) as { name?: unknown } | null)?.name ?? name } catch { /* kein gültiger Inhalt: weg damit */ }
  if (inside === name) await rm(file, { force: true })
}
