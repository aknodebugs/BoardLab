// Schalter „Online-Abfragen ausschalten": Danach geht von BoardLab selbst nichts mehr ins Internet. Geprüft wird direkt vor jedem Zugriff und
// jedes Mal aus der Einstellungsdatei, denn mehrere Programme teilen sie sich (Fenster, KI-Werkzeuge). Nur für Node/Electron.
import { AsyncLocalStorage } from 'node:async_hooks'
import { defaultSettingsFile, parseSettings } from './settings'

export const OFFLINE_TEXT = 'Online-Abfragen sind in BoardLab ausgeschaltet'
export class OfflineError extends Error { readonly status = 403; constructor(what = '') { super(OFFLINE_TEXT + (what ? `. ${what}` : '')) } }

const last = new Map<string, boolean>()
/** Ausgeschaltet? Lässt sich die Datei gerade nicht lesen, gilt der letzte bekannte Stand, sonst „ausgeschaltet": Im Zweifel geht nichts hinaus. */
export function isOffline(file: string): boolean {
  try { const v = parseSettings(file).offline === true; last.set(file, v); return v } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
    return last.get(file) ?? true
  }
}

const scope = new AsyncLocalStorage<string>()
let app: string | undefined
/** Einstellungsdatei der laufenden Anwendung (die Testvariante hat eine eigene) */
export const useOfflineFile = (file: string): void => { app = file }
/** Alles, was run anstößt, richtet sich nach dieser Einstellungsdatei */
export const withOfflineFile = <T>(file: string, run: () => T): T => scope.run(file, run)
export const offlineNow = (): boolean => isOffline(scope.getStore() ?? app ?? defaultSettingsFile())
/** Vor jedem Zugriff aufs Internet */
export function assertOnline(what?: string): void { if (offlineNow()) throw new OfflineError(what) }
