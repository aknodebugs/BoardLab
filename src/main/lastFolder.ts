// Dateidialoge fangen im zuletzt benutzten Ordner an. Windows merkte sich ihn früher selbst; seit Electron 43 beginnt jeder Dialog
// ohne eigene Angabe unter „Downloads", darum merkt BoardLab ihn sich.
import { dirname, isAbsolute, join } from 'node:path'
import { readSettings, updateSettings } from '../net/settings'
import { isThere } from './erreichbar'

/** Vorschlag des Dialogs: Eine Angabe mit Ordner gilt unverändert, ein bloßer Dateiname kommt in den gemerkten Ordner. Antwortet dessen Laufwerk nicht, geht es ohne ihn weiter */
export const startAt = async (settingsFile: string, given?: string, there: (dir: string) => Promise<boolean | null> = isThere): Promise<string | undefined> => {
  if (given && isAbsolute(given)) return given
  const dir = readSettings(settingsFile).lastFolder
  if (typeof dir !== 'string' || !isAbsolute(dir) || !await there(dir)) return given
  return given ? join(dir, given) : dir
}
/** Nach einem bestätigten Dialog: Ordner der gewählten Datei merken */
export const keepFolder = (settingsFile: string, file: string | undefined) => {
  if (!file || !isAbsolute(file)) return
  const dir = dirname(file)
  try { if (readSettings(settingsFile).lastFolder !== dir) updateSettings(settingsFile, s => { s.lastFolder = dir }) } catch { /* nur Komfort */ }
}
