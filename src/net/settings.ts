// Einstellungen im Benutzerprofil (settings.json): Bibliotheksordner, Freerouting, DigiKey-Zugang, Adresse eigener Modelle …
// Mehrere Stellen ändern dieselbe Datei (Hauptprozess, /ext). Darum immer über updateSettings: lesen, ändern und tauschen
// in einem Zug, ohne dass im selben Programm etwas dazwischenkommt. Nur für Node/Electron.
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { homeDir } from './heim'

export interface Settings {
  libraryDir?: string
  /** zuletzt geprüfte EasyEDA-Projekte (.eprj3), das jüngste zuerst */
  easyProjects?: string[]
  freeroutingPath?: string
  /** DigiKey-Zugang der Desktop-Anwendung, verschlüsselt für dieses Benutzerkonto (Electron safeStorage) */
  digikeySafe?: string
  /** DigiKey-Zugang der Browser-Fassung, die safeStorage nicht hat; ältere Fassungen der Anwendung legten ihn auch so ab */
  digikeyId?: string
  digikeySecret?: string
  /** true = Online-Abfragen ausgeschaltet (net/offline.ts) */
  offline?: boolean
  [other: string]: unknown
}

/** Einstellungen liegen im Benutzerprofil, nicht im Bibliotheksordner. */
export const defaultSettingsFile = () => join(process.env.APPDATA ?? homedir(), 'BoardLab', 'settings.json')

export const parseSettings = (file: string): Settings => {
  // ein Editor kann eine Kennung (BOM) davorsetzen – JSON.parse mag sie nicht
  const s = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Settings
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('kein Objekt')
  return s
}
/** Einstellungen lesen; fehlt die Datei oder ist sie kaputt: leer */
export function readSettings(file: string): Settings { try { return parseSettings(file) } catch { return {} } }

/** Der Online-Schalter liegt zusätzlich am gemeinsamen Ort: Aus einem Store-Paket heraus gestartet, sähe ein KI-Programm in AppData womöglich nur eine alte Kopie. '' = eigene Einstellungsdatei (Tests, Testvariante) */
export const switchFile = (file: string): string => resolve(file).toLowerCase() === resolve(defaultSettingsFile()).toLowerCase() ? join(homeDir(), 'netz.json') : ''
/** true = aus, false = an, undefined = dort steht nichts. Unlesbares wirft */
export function readSwitch(file: string): boolean | undefined {
  const f = switchFile(file); if (!f) return undefined
  let t: string; try { t = readFileSync(f, 'utf8') } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw e }
  const v = (JSON.parse(t) as { offline?: unknown } | null)?.offline; if (typeof v !== 'boolean') throw new Error('netz.json ist beschädigt')
  return v
}

/** Steht am gemeinsamen Ort etwas Neueres als in dieser Datei? Bei gleicher Zeit nicht: Dann gilt im Zweifel „aus“ */
export const outdated = (file: string): boolean => statSync(file).mtimeMs < statSync(switchFile(file)).mtimeMs

/** Einstellungen ändern. Alles, was change nicht anfasst, bleibt stehen; eine unlesbare Datei wird vorher beiseitegelegt. */
export function updateSettings(file: string, change: (s: Settings) => void): Settings {
  let s: Settings = {}
  try {
    s = parseSettings(file)
    // Ein überholtes „aus“ nicht mitschleppen: Neu gespeichert sähe es aus wie gerade eingestellt
    if (s.offline) try { if (readSwitch(file) === false && outdated(file)) delete s.offline } catch { /* unklar: bleibt aus */ }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    // Gesperrt oder nicht erreichbar heißt nicht kaputt: Überschrieben wären alle Einstellungen weg
    if (code && code !== 'ENOENT') throw e
    if (!code) {
      try { copyFileSync(file, file + '.defekt') } catch { /* nur Sicherung */ }
      // Ob hier „offline" stand, ist verloren: Im Zweifel bleibt es aus. Der Schalter selbst (change) kann das aufheben
      let known: boolean | undefined; try { known = readSwitch(file) } catch { /* auch kaputt */ }
      if (known !== false) s.offline = true
    }
  }
  change(s)
  const text = JSON.stringify(s, null, 2), tmp = `${file}.${process.pid}.tmp`
  mkdirSync(dirname(file), { recursive: true })
  let whole = false
  try { writeFileSync(tmp, text, { mode: 0o600 }); whole = true; renameSync(tmp, file) } catch (e) {
    rmSync(tmp, { force: true })
    // Platte voll oder defekt: Direkt geschrieben bliebe von den bisherigen Einstellungen (samt Zugangsdaten) nur ein Bruchstück
    if (!whole && !/^(EACCES|EPERM|EBUSY)$/.test((e as NodeJS.ErrnoException).code ?? '')) throw e
    writeFileSync(file, text, { mode: 0o600 })   // Tauschen gesperrt (Virenscanner liest gerade) oder Ordner schreibgeschützt: direkt schreiben
  }
  return s
}
