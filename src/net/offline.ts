// Schalter „Online-Abfragen ausschalten": Danach geht von BoardLab selbst nichts mehr ins Internet. Geprüft wird direkt vor jedem Zugriff und
// jedes Mal aus der Einstellungsdatei, denn mehrere Programme teilen sie sich (Fenster, KI-Werkzeuge). Nur für Node/Electron.
import { AsyncLocalStorage } from 'node:async_hooks'
import { replaceFile } from './heim'
import { defaultSettingsFile, outdated, parseSettings, readSwitch, switchFile, updateSettings } from './settings'

export const OFFLINE_TEXT = 'Online-Abfragen sind in BoardLab ausgeschaltet'
export class OfflineError extends Error { readonly status = 403; constructor(what = '') { super(OFFLINE_TEXT + (what ? `. ${what}` : '')) } }

const last = new Map<string, boolean>()
/** Ausgeschaltet? Lässt sich die Datei gerade nicht lesen, gilt der letzte bekannte Stand, sonst „ausgeschaltet": Im Zweifel geht nichts hinaus. */
export function isOffline(file: string): boolean {
  let both: boolean | undefined; try { both = readSwitch(file) } catch { return true }
  if (both) return true
  if (both === false) {
    // Dort steht „an". Aus ist es trotzdem, wenn ein älteres BoardLab danach nur seine eigene Datei umgestellt hat
    try { return parseSettings(file).offline === true && !outdated(file) } catch { return false }
  }
  try { const v = parseSettings(file).offline === true; last.set(file, v); return v } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return last.get(file) ?? false
    return last.get(file) ?? true
  }
}

/** Umlegen. Zuerst kommt, was sperrt: Bricht es dazwischen ab, bleibt es aus */
export function setOffline(file: string, off: boolean): void {
  const both = switchFile(file), mark = () => { if (both) replaceFile(both, JSON.stringify({ offline: off })) }
  if (off) mark()
  updateSettings(file, s => { if (off) s.offline = true; else delete s.offline })
  if (!off) mark()
  last.set(file, off)
}
/** Beim Start: den bisherigen Stand an den gemeinsamen Ort schreiben, falls dort noch nichts steht oder ein älteres BoardLab inzwischen ausgeschaltet hat */
export function shareSwitch(file: string): void {
  try {
    const both = switchFile(file); if (!both) return
    const there = readSwitch(file)
    if (there === undefined) {
      // Nur gerade gesperrt heißt nicht ausgeschaltet: Dann beim nächsten Start
      try { parseSettings(file) } catch (e) { const code = (e as NodeJS.ErrnoException).code; if (code && code !== 'ENOENT') return }
      replaceFile(both, JSON.stringify({ offline: isOffline(file) }))
    } else if (!there && isOffline(file)) replaceFile(both, JSON.stringify({ offline: true }))
  } catch (e) { console.error('Online-Schalter:', e) }
}

const scope = new AsyncLocalStorage<string>()
let app: string | undefined
/** Einstellungsdatei der laufenden Anwendung (die Testvariante hat eine eigene) */
export const useOfflineFile = (file: string): void => { app = file }
/** Alles, was run anstößt, richtet sich nach dieser Einstellungsdatei */
export const withOfflineFile = <T>(file: string, run: () => T): T => scope.run(file, run)
/** Einstellungsdatei, die hier gerade gilt */
export const settingsNow = (): string => scope.getStore() ?? app ?? defaultSettingsFile()
export const offlineNow = (): boolean => isOffline(settingsNow())
/** Vor jedem Zugriff aufs Internet */
export function assertOnline(what?: string): void { if (offlineNow()) throw new OfflineError(what) }
/** Ein längerer Zugriff (Download): Wird der Schalter unterwegs umgelegt, bricht er ab. check wirft, wenn nichts mehr hinausgehen darf */
export async function whileOnline<T>(signal: AbortSignal, run: (s: AbortSignal) => Promise<T>, check: () => void = assertOnline, every = 1000): Promise<T> {
  check()
  const ctl = new AbortController(), stop = () => ctl.abort(signal.reason); let why: unknown
  const t = setInterval(() => { try { check() } catch (e) { why = e; ctl.abort(e) } }, every)
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true })
  try { return await run(ctl.signal) } catch (e) { throw why && !signal.aborted ? why : e } finally { clearInterval(t); signal.removeEventListener('abort', stop) }
}
