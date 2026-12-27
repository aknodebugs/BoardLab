// Was die Oberfläche von der Platte lesen lassen und auf die Platte schreiben darf – ohne Electron, damit es sich
// testen lässt (tests/ext.ts).
import { dirname, resolve, sep } from 'node:path'
import { absPath, loadSystem } from '../core/system/system'
import { readSettings, updateSettings } from '../net/settings'

/** Gleiche Datei, gleicher Schlüssel (Windows unterscheidet Groß- und Kleinschreibung nicht) */
export const fileKey = (p: string) => { const r = resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r }

/**
 * Gegenplatinen (Steckverbinder-Prüfung) stehen mit ihrem Pfad im Projekt und werden später ohne Dialog gelesen. Die
 * Einstellungen merken sich darum, welche der Nutzer selbst gewählt hat – nur die gibt es ohne Dialog. Sonst ließe sich über
 * den Pfad in einem fremden Projekt jede .json auf diesem Rechner lesen oder eine fremde Netzwerkadresse ansprechen.
 */
const MATES_MAX = 300
const mates = (l: unknown) => Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : []
export const knownMate = (settingsFile: string, path: unknown): path is string => typeof path === 'string' && mates(readSettings(settingsFile).matingBoards).includes(fileKey(path))
export const rememberMate = (settingsFile: string, path: string) => updateSettings(settingsFile, s => {
  const k = fileKey(path)
  s.matingBoards = [...mates(s.matingBoards).filter(x => x !== k), k].slice(-MATES_MAX)
})

/** Platinen aus einer Verbund-Datei, die ohne Rückfrage gelesen werden dürfen: im selben Ordner oder darunter */
export function nearBoards(file: string, text: string, isBoard: (p: string) => boolean): string[] {
  const dir = fileKey(dirname(file)), inside = dir.endsWith(sep) ? dir : dir + sep
  return loadSystem(text).boards.map(b => absPath(file, b.path)).filter(p => isBoard(p) && fileKey(p).startsWith(inside))
}

/**
 * Inhalt einer Datei, die der Nutzer speichert: Text oder Data-URL (Bilder, ZIP, STEP). Nur Tabellen bekommen eine Kennung (BOM) –
 * ohne sie zeigt Excel Umlaute falsch. KiCad, Autorouter und Simulationsprogramme stolpern dagegen darüber.
 */
export function fileContent(name: string, content: string, isDataUrl: boolean): string | Uint8Array {
  if (!isDataUrl) return /\.(csv|tsv)$/i.test(name) ? '\uFEFF' + content : content
  const m = /^data:[^,]*?(;base64)?,/i.exec(content)
  if (!m) throw new Error('Speichern nicht möglich: Der Inhalt ist unvollständig.')
  const data = content.slice(m[0].length)
  if (m[1]) return Buffer.from(data, 'base64')
  try { return Buffer.from(decodeURIComponent(data)) } catch { throw new Error('Speichern nicht möglich: Der Inhalt ist beschädigt (Prozentkodierung).') }
}
