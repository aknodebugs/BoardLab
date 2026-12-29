// Was die Oberfläche von der Platte lesen lassen und auf die Platte schreiben darf – ohne Electron, damit es sich
// testen lässt (tests/ext.ts).
import { realpathSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { absPath, loadSystem, relPath, saveSystem } from '../core/system/system'
import { readShared } from '../net/heim'
import { readSettings, switchFile, updateSettings } from '../net/settings'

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
/** Dasselbe für die KI-Werkzeuge: Sie lesen den gemeinsamen Ort, in AppData sähen sie womöglich eine alte Kopie */
export const sharedMate = (path: string, settingsFile: string): boolean => { const l = switchFile(settingsFile) ? readShared().matingBoards : undefined; return l ? mates(l).includes(fileKey(path)) : knownMate(settingsFile, path) }
export const rememberMate = (settingsFile: string, path: string) => updateSettings(settingsFile, s => {
  const k = fileKey(path)
  s.matingBoards = [...mates(s.matingBoards).filter(x => x !== k), k].slice(-MATES_MAX)
})

/** Wirklicher Ort: Ein verlinkter Ordner oder eine verlinkte Datei führt womöglich woandershin. Was es nicht gibt, behält seinen Namen */
const realFile = (p: string) => { try { return realpathSync(p) } catch { return p } }
/** Platinen aus einer Verbund-Datei, die ohne Rückfrage gelesen werden dürfen: im selben Ordner oder darunter, auch nach dem Auflösen von Verweisen */
export function nearBoards(file: string, text: string, isBoard: (p: string) => boolean): string[] {
  const within = (dir: string) => { const d = fileKey(dir), inside = d.endsWith(sep) ? d : d + sep; return (p: string) => fileKey(p).startsWith(inside) }, named = within(dirname(file)), real = within(realFile(dirname(file)))
  return loadSystem(text).boards.map(b => absPath(file, b.path)).filter(p => isBoard(p) && named(p) && (realFile(p) === p || real(realFile(p)) && isBoard(realFile(p))))
}
/** Verbund für diesen Speicherort: Platinen daneben stehen relativ darin, damit der Ordner wandern kann */
export const systemFor = (file: string, text: string): string => { const s = loadSystem(text); return saveSystem({ ...s, boards: s.boards.map(b => ({ ...b, path: relPath(file, b.path) })) }) }

/**
 * Inhalt einer Datei, die der Nutzer speichert: Text oder Data-URL (Bilder, ZIP, STEP). Nur Tabellen bekommen eine Kennung (BOM) –
 * ohne sie zeigt Excel Umlaute falsch. KiCad, Autorouter und Simulationsprogramme stolpern dagegen darüber.
 */
export function fileContent(name: string, content: string, isDataUrl: boolean): string | Uint8Array {
  if (!isDataUrl) return /\.(csv|tsv)$/i.test(name) && !content.startsWith('\uFEFF') ? '\uFEFF' + content : content
  const m = /^data:[^,]*?(;base64)?,/i.exec(content)
  if (!m) throw new Error('Speichern nicht möglich: Der Inhalt ist unvollständig.')
  const data = content.slice(m[0].length)
  if (m[1]) return Buffer.from(data, 'base64')
  try { return Buffer.from(decodeURIComponent(data)) } catch { throw new Error('Speichern nicht möglich: Der Inhalt ist beschädigt (Prozentkodierung).') }
}
