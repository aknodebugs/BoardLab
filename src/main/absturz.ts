// Die Oberfläche läuft in einem eigenen Prozess. Stürzt er ab oder antwortet er nicht mehr, bliebe sonst ein totes Fenster stehen: Der
// Nutzer wüsste nicht, ob seine Arbeit noch da ist, und Claude wartete auf Antworten. Neu gestartet wird nur auf seinen Klick, nie von
// selbst; eine Oberfläche, die gleich wieder abstürzt, dreht sich so nicht im Kreis.
import type { BrowserWindow, MessageBoxOptions } from 'electron'

/** Was der Schutz vom Fenster braucht (nachgebildet in tests/absturz.ts) */
export interface Guarded {
  on(ev: 'gone', cb: (reason: string) => void): void
  on(ev: 'hang' | 'back', cb: () => void): void
  ask(o: MessageBoxOptions & { signal: AbortSignal }): Promise<number>
  /** die Oberfläche anfragen: Antwortet sie in angemessener Zeit? */
  alive(): Promise<boolean>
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
/** So lange darf eine Antwort dauern, während die Oberfläche nur rechnet oder zeichnet */
const ANSWER_MS = 3000
const MANY = 3, WITHIN = 5 * 60_000

export function guard(w: Guarded, o: GuardEvents, now = Date.now, every = 2000): void {
  let box: AbortController | null = null, restart = false
  /** hung: gemeldet, sie antwortet nicht. turn zählt jeden Wechsel: Eine Antwort auf eine ältere Nachfrage gilt nicht mehr */
  let hung = false, checking = false, turn = 0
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
    turn++; hung = checking = false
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
  const back = () => { turn++; checking = false; if (!hung) return; hung = false; box?.abort(); box = null; o.back() }
  // Electron sagt „antwortet nicht" auch dann, wenn nur ein Schließen aufgehalten wurde (nach 5 s), und meldet sich danach nicht immer
  // wieder. Darum zählt, ob sie auf Nachfrage antwortet
  w.on('hang', async () => {
    if (box || checking) return
    const n = ++turn; checking = true
    const yes = await w.alive().catch(() => false); if (n !== turn) return
    checking = false; if (yes) { back(); return }
    if (!hung) { hung = true; o.down(HANGS, false) }
    void (async () => { while (n === turn) { await new Promise(r => { setTimeout(r, every).unref?.() }); if (n === turn && await w.alive().catch(() => false) && n === turn) back() } })()
    void ask({
      type: 'warning', buttons: ['Weiter warten', 'Oberfläche neu starten', 'BoardLab schließen'], defaultId: 0, cancelId: 0,
      message: 'BoardLab antwortet gerade nicht.', detail: 'Vielleicht rechnet es nur lange; dann verschwindet diese Meldung von selbst.\n\n' + SAVED
    }).then(r => { if (r === 1) { restart = true; w.kill() } else if (r === 2) w.close() })
  })
  w.on('back', back)
}

export function guardWindow(win: BrowserWindow, box: (win: BrowserWindow, o: MessageBoxOptions) => Promise<{ response: number }>, o: GuardEvents): void {
  const there = () => !win.isDestroyed()
  let pings = 0; const open = new Map<number, (yes: boolean) => void>()
  win.webContents.ipc.on('app:pong', (_e, n: number) => open.get(n)?.(true))
  guard({
    on: (ev: string, cb: (reason: string) => void) => { if (ev === 'gone') win.webContents.on('render-process-gone', (_e, d) => cb(d.reason)); else win.on(ev === 'hang' ? 'unresponsive' : 'responsive' as 'unresponsive', () => cb('')) },
    ask: async x => (await box(win, x)).response,
    alive: () => new Promise(res => {
      if (!there() || win.webContents.isCrashed()) { res(false); return }
      const n = ++pings, end = (yes: boolean) => { clearTimeout(t); open.delete(n); res(yes) }, t = setTimeout(end, ANSWER_MS, false)
      open.set(n, end); win.webContents.send('app:ping', n)
    }),
    // erst nach dem Ereignis: Mittendrin geladen, geht das Fenster gleich wieder verloren
    reload: () => { setTimeout(() => { if (there()) win.webContents.reload() }, 50) },
    kill: () => { if (there()) win.webContents.forcefullyCrashRenderer() },
    close: () => { if (there()) win.destroy() }
  }, o)
}
