// Zurufe des Nutzers aus dem BoardLab-Fenster (src/net/liveView.ts): Hinweise, Pause, Anhalten. Läuft im Haupt-Thread des Servers,
// damit sie auch ankommen, während ein Werkzeug rechnet. Claude erfährt davon über einen Vermerk in jeder Antwort und holt sie mit
// get_user_feedback ab.
import type { LiveNote, LiveState } from '../net/liveView'

/** So lange wartet ein Aufruf höchstens auf „Fortsetzen", bevor er mit einer Erklärung zurückkommt (ms) */
export const HOLD_MS = 40_000
type Hold = LiveState['hold']

interface Feedback { notes: { text: string; selected_parts?: string[]; selected_nets?: string[]; at_mm?: { x: number; y: number } }[]; state: string; next: string }

export class Zurufe {
  private notes: LiveNote[] = []
  private seen = new Set<string>()
  private waiters = new Set<() => void>()
  hold: Hold = ''
  constructor(private readonly o: { got: (ids: string[]) => void }) {}

  /** Neuer Hinweis; ein nach einem Neustart noch einmal geschickter zählt nur einmal */
  add(n: LiveNote) { if (this.seen.has(n.id)) return; this.seen.add(n.id); this.notes.push(n); this.wake() }
  setHold(on: Hold) { if (on === this.hold) return; this.hold = on; this.wake() }
  private wake() { for (const w of [...this.waiters]) w() }

  /** Vermerk für die nächste Antwort eines Werkzeugs, '' = nichts offen */
  hint(): string {
    const n = this.notes.length, parts = [n ? `${n === 1 ? 'Ein neuer Hinweis' : n + ' neue Hinweise'} des Nutzers aus dem BoardLab-Fenster` : '', this.hold ? this.hold === 'stop' ? 'der Nutzer hat angehalten' : 'der Nutzer hat pausiert' : ''].filter(Boolean)
    return parts.length ? `nutzer_hinweis: ${parts.join('; ')}. Vor dem nächsten Schritt get_user_feedback aufrufen.` : ''
  }
  /** Antwort auf einen Aufruf, der wegen Pause oder Anhalten nicht ausgeführt wurde */
  refusal(name: string): string {
    return `${name} wurde nicht ausgeführt: Der Nutzer hat im BoardLab-Fenster ${this.hold === 'stop' ? 'angehalten' : 'pausiert'}. An der Platine hat sich nichts geändert. Mit get_user_feedback (wait_s 40) warten, bis er fortsetzt oder schreibt, was er möchte – oder ihn im Gespräch fragen.`
  }
  /** get_user_feedback; abgebrochen: null, die Hinweise bleiben liegen */
  feedback(wait: number): Promise<Feedback>
  feedback(wait: number, stop: AbortSignal): Promise<Feedback | null>
  async feedback(wait: number, stop?: AbortSignal): Promise<Feedback | null> {
    const s0 = this.hold
    if (!this.notes.length && wait > 0) await new Promise<void>(done => {
      const end = () => { if (!stop?.aborted && !this.notes.length && this.hold === s0 && Date.now() < until) return; clearTimeout(t); this.waiters.delete(end); done() }
      const until = Date.now() + wait * 1000 - 5, t = setTimeout(end, wait * 1000)
      this.waiters.add(end); stop?.addEventListener('abort', end)
    })
    if (stop?.aborted) return null
    const notes = this.notes.splice(0)
    if (notes.length) this.o.got(notes.map(n => n.id))
    return {
      notes: notes.map(({ text, refs, nets, at }) => ({ text, ...(refs ? { selected_parts: refs } : {}), ...(nets ? { selected_nets: nets } : {}), ...(at ? { at_mm: at } : {}) })),
      state: this.hold === 'stop' ? 'angehalten' : this.hold === 'pause' ? 'pausiert' : 'läuft',
      next: this.hold ? 'Der Nutzer hat noch nicht fortgesetzt: nichts ändern. Noch einmal mit wait_s warten oder ihn im Gespräch fragen.' : notes.length ? 'Die Hinweise jetzt umsetzen; ist etwas unklar, nachfragen.' : 'Keine neuen Hinweise, weiterarbeiten.'
    }
  }
}
