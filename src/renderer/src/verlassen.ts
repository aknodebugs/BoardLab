// Das offene Projekt verlassen: die eine Stelle, durch die jeder Weg geht, auf dem ein anderes Projekt an seine Stelle tritt (Öffnen,
// Neu, Claude, Strg+Z über einen Projektwechsel, Schließen …). Hier entscheidet sich, was mit Ungespeichertem geschieht und dass eine
// noch nicht zurückgeholte Sicherung nicht überschrieben wird. Wer ein Projekt zeigen will, braucht dafür einen Schein (Left), und
// den gibt es nur hier: Ein neuer Weg, der nicht fragt, lässt sich nicht übersetzen. tests/verlassen.ts geht alle Wege durch.
import type { Board } from '../../core/model'

/**
 * fragen: Speichern / Nicht speichern / Abbrechen, „Nicht speichern" legt den Stand in die Ablage. ablage: ohne Frage in die Ablage.
 * parken: Das Projekt kommt gleich wieder, solange in einem eigenen Platz. offen: Es bleibt daneben offen (hinter der Vorschau) und wird
 * weiter gesichert. sichern: nur auf die Platte, der nächste Start bietet es an.
 */
type Rule = 'fragen' | 'ablage' | 'parken' | 'offen' | 'sichern'
export const WAYS = {
  oeffnen: 'fragen', ziehen: 'fragen', start: 'fragen', neu: 'fragen', demo: 'fragen', projektZu: 'fragen', zusehen: 'fragen',
  sicherung: 'fragen', geparkt: 'fragen', ablage: 'fragen', fassung: 'fragen', fenster: 'fragen',
  neuladen: 'ablage', claude: 'ablage', assistent: 'ablage', rueckgaengig: 'ablage', wiederholen: 'ablage', zurueckholen: 'ablage', tutorialEnde: 'ablage',
  tutorial: 'parken', vorschau: 'offen', vorschauEnde: 'offen', update: 'sichern'
} as const satisfies Record<string, Rule>
export type Way = keyof typeof WAYS
/** Auf diesen Wegen bleibt eine nicht zurückgeholte Sicherung, wo sie ist: Sie wird gerade geholt oder das Fenster geht zu */
const KEEPS: readonly Way[] = ['sicherung', 'fenster', 'tutorial']
/** Hier hat der Nutzer sich gegen das Speichern entschieden: In der Ablage bleiben davon nur die jüngsten */
const UNWANTED: readonly Way[] = ['neuladen']

declare const ticket: unique symbol
/** Schein: Das bisherige Projekt ist versorgt */
export type Left = { readonly way: Way; readonly [ticket]: true }
const left = (way: Way) => ({ way }) as Left

export type Answer = 'save' | 'drop' | 'stay'
/** Warum noch einmal gefragt wird: Die Ablage nimmt nichts an bzw. das Speichern hängt */
export type Trouble = '' | 'ablage' | 'haengt'

export interface Ports {
  /** offenes Projekt mit ungespeicherten Änderungen, auch hinter einer Vorschau */
  dirty(): Board | null
  same(a: Board | null, b: Board | null): boolean
  /** Kennung des offenen Projekts */
  doc(): number
  /** Sicherungen vom letzten Mal sind gelesen */
  known(): Promise<unknown>
  /** ein laufendes Speichern abwarten; false = es hängt */
  settle(): Promise<boolean>
  /** aus der Vorschau zurück, damit zu sehen ist, wonach gefragt wird */
  front(): Promise<void>
  ask(b: Board, trouble: Trouble, way: Way): Promise<Answer>
  /** haengt: Seit Sekunden kommt vom Laufwerk nichts, und es steht auch kein Fenster vor dem Nutzer. Das Schreiben läuft dann weiter */
  save(): Promise<boolean | 'haengt'>
  /** in die Ablage; unwanted: „Nicht speichern". Scheitert es, eine Ausnahme */
  shelve(b: Board, unwanted: boolean, way: Way): Promise<void>
  park(b: Board): Promise<void>
  /** Die nicht zurückgeholte Sicherung in die Ablage; ohne eine geschieht nichts */
  aside(way: Way): Promise<void>
  /** Der Platz der laufenden Sicherung ist frei: Was dort lag, ist gespeichert oder in der Ablage */
  clear(): Promise<void>
  /** Vor einem Neustart: alles Ungespeicherte auf die Platte. Scheitert es, eine Ausnahme */
  secure(): Promise<void>
  /** Es ging nicht, und niemand wurde gefragt; b null: die nicht zurückgeholte Sicherung */
  failed(way: Way, b: Board | null, e: unknown): void
}

/** Wartet höchstens ms: Hängt der Ordner für Sicherungen, gilt das wie „ging nicht", sonst käme man nie mehr aus dem Projekt */
export function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((yes, no) => { const t = setTimeout(() => no(new Error('Der Ordner für Sicherungen antwortet nicht.')), ms); p.then(v => { clearTimeout(t); yes(v) }, e => { clearTimeout(t); no(e) }) })
}

export class Leaving {
  /** zuletzt versorgter Stand; gilt nur, bis das nächste Projekt da ist */
  private safe: Board | null = null
  private asking = false
  constructor(private p: Ports, /** so lange darf die Ablage brauchen */ private ms = 5000) {}
  private open() { const b = this.p.dirty(); return b && !this.p.same(b, this.safe) ? b : null }

  /** Seit leave ist nichts Neues dazugekommen */
  ready() { return !this.open() }

  /** Rückgabe null: Das Projekt bleibt offen */
  async leave(way: Way): Promise<Left | null> {
    const p = this.p, rule: Rule = WAYS[way]
    if (rule === 'offen') return left(way)
    if (rule === 'sichern') {
      await p.known(); await p.settle()
      try { if (p.dirty()) await p.aside(way); await p.secure(); return left(way) } catch (e) { p.failed(way, p.dirty(), e); return null }
    }
    const asks = rule === 'fragen'
    if (asks) { if (this.asking) return null; this.asking = true }
    try {
      // Nur beim Schließen geht es auch ohne: Dort wird nichts überschrieben
      if (way === 'fenster') await within(p.known(), this.ms).catch(() => undefined); else await p.known()
      this.safe = null
      // fresh: eben erst festgestellt, dass es hängt, also gleich fragen
      let trouble: Trouble = '', fresh = false
      // Hat die Ablage schon einmal nicht geantwortet, nur noch kurz probieren
      const ms = () => trouble === 'ablage' ? Math.min(1000, this.ms) : this.ms
      for (;;) {
        // Strg+S und gleich weiter: Das Speichern hat Vorrang vor der Frage
        if (asks && !fresh && this.open()) { const ok = await p.settle(); if (!ok) trouble = 'haengt'; else if (trouble === 'haengt') trouble = '' }
        fresh = false
        let b = this.open()
        if (b && asks) {
          await p.front(); b = this.open(); if (!b) continue
          const doc = p.doc(), a = await p.ask(b, trouble, way)
          if (a === 'stay') return null
          // inzwischen steht dort ein anderes Projekt: Dafür galt die Antwort nicht
          if (p.doc() !== doc) { trouble = ''; continue }
          if (a === 'save') { if (trouble === 'haengt') continue; const was = this.open(); if (!was) continue; const r = await p.save(); if (r === 'haengt') { trouble = r; fresh = true; continue } if (!r) return null; this.safe = was; continue }
          b = this.open()
        }
        if (b) {
          try { await within(rule === 'parken' ? p.park(b) : p.shelve(b, asks || UNWANTED.includes(way), way), ms()); this.safe = b } catch (e) {
            if (!asks) { p.failed(way, b, e); return null }
            // schon gesagt, dass es verloren geht, und trotzdem gewollt
            if (trouble === 'ablage') { this.safe = b; continue }
            // gleich fragen: Hängt auch das Speichern, ginge es sonst im Kreis
            trouble = 'ablage'; fresh = true; continue
          }
          continue
        }
        // Geht das nicht, sperrt die Ablage selbst den Platz (backupStore.ts); nur wo niemand gefragt wurde, bleibt es dann beim Alten
        if (!KEEPS.includes(way)) try { await within(p.aside(way), ms()) } catch (e) { if (!asks) { p.failed(way, null, e); return null } }
        // Bleibt der alte Stand liegen, wird er höchstens noch einmal angeboten
        if (this.safe && rule !== 'parken') await within(p.clear(), ms()).catch(() => undefined)
        // Während des Wartens kann jemand weitergearbeitet haben
        if (!this.open()) return left(way)
      }
    } finally { if (asks) this.asking = false }
  }

  /**
   * Ohne zu warten, für Wege, auf denen das Verlassene noch über Strg+Z oder Strg+Y erreichbar bleibt. done: wann es in der Ablage liegt
   * (false = es ging nicht).
   */
  now(way: Way, /** weitester Stand des Verlassenen, wenn schon Schritte davon zurückgenommen sind */ tip: Board | null = null): { left: Left; done: Promise<boolean> } {
    if (WAYS[way] === 'offen') return { left: left(way), done: Promise.resolve(true) }
    const p = this.p, b = tip ?? this.open(); this.safe = null
    const done = b ? p.shelve(b, false, way).then(() => true, e => { p.failed(way, b, e); return false }) : Promise.resolve(true)
    if (!KEEPS.includes(way)) void p.aside(way).catch(() => undefined)
    return { left: left(way), done }
  }
}
