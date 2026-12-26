// Die Oberfläche läuft in einem eigenen Prozess. Stürzt er ab oder antwortet er nicht mehr, bliebe sonst ein totes Fenster stehen: Der
// Nutzer wüsste nicht, ob seine Arbeit noch da ist, und Claude wartete auf Antworten. Neu gestartet wird nur auf seinen Klick, nie von
// selbst; eine Oberfläche, die gleich wieder abstürzt, dreht sich so nicht im Kreis.
import type { BrowserWindow, MessageBoxOptions } from 'electron'

/** Was der Schutz vom Fenster braucht (nachgebildet in tests/absturz.ts) */
export interface Guarded {
  on(ev: 'gone', cb: (reason: string) => void): void
  on(ev: 'hang' | 'back', cb: () => void): void
  ask(o: MessageBoxOptions & { signal: AbortSignal }): Promise<number>
  reload(): void
  /** eine Oberfläche beenden, die nicht mehr antwortet; meldet sich danach als gone */
  kill(): void
  close(): void
}
export interface GuardEvents { /** Es antwortet niemand: warum. dead = der Stand der Oberfläche ist verloren */ down(why: string, dead: boolean): void; /** antwortet wieder, ohne neu geladen zu haben */ back(): void }

export const CRASHED = 'Die Oberfläche von BoardLab ist abgestürzt. Der Nutzer sieht dort eine Meldung und kann „Oberfläche neu starten" wählen.'
export const HANGS = 'Die Oberfläche von BoardLab antwortet gerade nicht. Der Nutzer sieht dort eine Meldung und kann warten oder „Oberfläche neu starten" wählen.'
const SAVED = 'Dateien auf der Platte sind nicht verändert. Nicht gespeicherte Arbeit sichert BoardLab wenige Sekunden nach jeder Änderung; nach dem Neustart der Oberfläche steht sie auf der Startseite unter „Nicht gespeicherte Arbeit gefunden".'
/** So viele Abstürze in dieser Zeit: Ein weiterer Neustart hilft wohl nicht */
const MANY = 3, WITHIN = 5 * 60_000

export function guard(w: Guarded, o: GuardEvents, now = Date.now): void {
  let box: AbortController | null = null, restart = false
  let crashes: number[] = []
  const ask = async (opts: MessageBoxOptions): Promise<number | null> => {
    box?.abort(); const mine = box = new AbortController()
    const r = await w.ask({ title: 'BoardLab', noLink: true, ...opts, signal: mine.signal }).catch(() => null)
    // überholt: Die Oberfläche antwortet wieder oder ist inzwischen ganz abgestürzt
    if (mine.signal.aborted) return null
    box = null; return r
  }
  w.on('gone', reason => {
    if (reason === 'clean-exit') return
    o.down(CRASHED, true)
    if (restart) { restart = false; box?.abort(); box = null; w.reload(); return }
    const t = now(); crashes = [...crashes.filter(x => t - x < WITHIN), t]
    const often = crashes.length >= MANY
    void ask({
      type: 'error', buttons: ['Oberfläche neu starten', 'BoardLab schließen'], defaultId: often ? 1 : 0, cancelId: 1,
      message: often ? 'Die Oberfläche von BoardLab stürzt immer wieder ab.' : 'Die Oberfläche von BoardLab ist abgestürzt.',
      detail: SAVED + (often ? '\n\nAm besten BoardLab schließen und neu öffnen. Stürzt es beim Wiederherstellen desselben Projekts wieder ab, dieses Projekt zuerst liegen lassen: Die Sicherung bleibt, bis du sie verwirfst.' : '')
    }).then(r => { if (r === 0) w.reload(); else if (r === 1) w.close() })
  })
  w.on('hang', () => {
    if (box) return
    o.down(HANGS, false)
    void ask({
      type: 'warning', buttons: ['Weiter warten', 'Oberfläche neu starten', 'BoardLab schließen'], defaultId: 0, cancelId: 0,
      message: 'BoardLab antwortet gerade nicht.', detail: 'Vielleicht rechnet es nur lange; dann verschwindet diese Meldung von selbst.\n\n' + SAVED
    }).then(r => { if (r === 1) { restart = true; w.kill() } else if (r === 2) w.close() })
  })
  w.on('back', () => { if (box) { box.abort(); box = null } o.back() })
}

export function guardWindow(win: BrowserWindow, box: (win: BrowserWindow, o: MessageBoxOptions) => Promise<{ response: number }>, o: GuardEvents): void {
  const there = () => !win.isDestroyed()
  guard({
    on: (ev: string, cb: (reason: string) => void) => { if (ev === 'gone') win.webContents.on('render-process-gone', (_e, d) => cb(d.reason)); else win.on(ev === 'hang' ? 'unresponsive' : 'responsive' as 'unresponsive', () => cb('')) },
    ask: async x => (await box(win, x)).response,
    // erst nach dem Ereignis: Mittendrin geladen, geht das Fenster gleich wieder verloren
    reload: () => { setTimeout(() => { if (there()) win.webContents.reload() }, 50) },
    kill: () => { if (there()) win.webContents.forcefullyCrashRenderer() },
    close: () => { if (there()) win.destroy() }
  }, o)
}
