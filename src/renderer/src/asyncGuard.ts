// Vier Fehlerquellen rund um „await", je ein kleines Werkzeug: die Platine hat sich inzwischen geändert (useNow, landOn), ein
// zweiter Klick läuft mit (Once), eine ältere Antwort überholt eine neuere (Latest), ein beendetes Gespräch meldet sich noch
// einmal (Hush). Dazu errText für Meldungen. Ohne Zugriff auf das Fenster, damit es sich testen lässt (tests/asyncGuard.ts).
import { useEffect, useRef } from 'react'
import type { Board } from '@core/model'
import { docTracker } from '../../assistant/entwurf'

/** Fehlermeldung für den Nutzer, ohne den technischen Vorspann von Electron */
export const errText = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '')

/** Gehören zwei Stände zum selben Dokument? Bearbeiten ersetzt nur Teile, eine geladene Datei teilt keins mit der vorigen. */
export function sameDoc(a: Board, b: Board): boolean {
  if (a === b) return true
  const t = docTracker('x')
  return t.seen(a) === t.seen(b)
}
/**
 * Ergebnis einer Arbeit, die an der Platine `from` begann, auf den heutigen Stand setzen. `now` = null: Ansicht zu.
 * Liefert den Stand, auf den geschrieben werden darf, oder warum nicht.
 */
export function landOn(from: Board, now: Board | null): { board: Board } | { why: string } {
  if (!now) return { why: 'Die Ansicht wurde inzwischen geschlossen.' }
  return sameDoc(from, now) ? { board: now } : { why: 'Inzwischen ist ein anderes Projekt geöffnet.' }
}
/** Der jeweils neueste Wert, auch nach einem await; null, sobald der Baustein nicht mehr zu sehen ist. */
export function useNow<T>(value: T): { readonly current: T | null } {
  const v = useRef(value), alive = useRef(true)
  v.current = value
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  return useRef({ get current(): T | null { return alive.current ? v.current : null } }).current
}

/** Eine Arbeit zur selben Zeit: Solange eine läuft, wird jede weitere verworfen (undefined) – nichts entsteht doppelt. */
export class Once {
  busy = false
  async run<T>(job: () => Promise<T> | T): Promise<T | undefined> {
    if (this.busy) return undefined
    this.busy = true
    try { return await job() } finally { this.busy = false }
  }
}
export const useOnce = (): Once => { const r = useRef<Once>(); return r.current ??= new Once() }

/**
 * Nur das Neueste zählt: Kam seit dem Start der Abfrage ein Ereignis (event) oder eine jüngere Abfrage, heißt die Antwort
 * `fresh = false` – sie zeigt dann einen überholten Stand. Nach close wird nichts mehr zugestellt.
 */
export class Latest {
  private n = 0
  private shut = false
  event(): void { this.n++ }
  close(): void { this.shut = true }
  async ask<T>(q: Promise<T>, got: (v: T, fresh: boolean) => void): Promise<void> {
    const my = ++this.n, v = await q
    if (!this.shut) got(v, my === this.n)
  }
}

/** Ein Gespräch beenden: Was vom alten noch eintrifft (Textrest, „Angehalten." samt alter Sitzung), gehört nicht ins neue. */
export class Hush {
  private p: Promise<void> | null = null
  constructor(private grace = 60) {}
  /** gerade am Beenden – Ereignisse nicht annehmen */
  get on(): boolean { return !!this.p }
  cut(stop: () => unknown): void {
    const p: Promise<void> = Promise.resolve().then(stop).catch(() => undefined)
      .then(() => new Promise<void>(r => setTimeout(r, this.grace))).then(() => { if (this.p === p) this.p = null })
    this.p = p
  }
  /** wartet, bis das alte Gespräch zu Ende ist */
  async settled(): Promise<void> { while (this.p) await this.p }
}
