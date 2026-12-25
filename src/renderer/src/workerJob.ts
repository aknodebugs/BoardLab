// Einen Auftrag an einen Hintergrund-Thread geben, ohne dass die Anzeige „rechnet …" hängen bleibt: Scheitert das Senden (Inhalt nicht
// übertragbar, zu groß), stürzt der Thread ab oder kommt seine Antwort beschädigt an, endet er, und fail erfährt genau einmal den Grund.
// Fehler, die der Thread selbst meldet, kommen wie bisher über onmessage. Ohne Zugriff auf das Fenster (tests/uiRobust.ts).
type W = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>
export function sendJob(w: W, msg: unknown, fail: (why: string) => void): void {
  const no = (why: string) => { w.onmessage = w.onerror = w.onmessageerror = null; w.terminate(); fail(why) }
  w.onerror = e => { e.preventDefault?.(); no(e.message || 'Die Rechnung im Hintergrund ist gescheitert.') }
  w.onmessageerror = () => no('Die Antwort aus dem Hintergrund kam beschädigt an.')
  try { w.postMessage(msg) } catch (e) { no(`Der Auftrag ließ sich nicht übergeben (${(e as Error)?.message || 'unbekannter Fehler'}).`) }
}

/**
 * Offene Fragen an einen Thread, jede mit eigener Nummer. Nur das Neueste zählt je Art – außer bei keepAll: Dort bekommt jede Frage ihre
 * eigene Antwort (zwei schnelle Klicks auf „Speichern" dürfen nie den Inhalt der einen Datei unter dem Namen der anderen ablegen).
 */
export class Asked<R> {
  private n = 0
  private open = new Map<number, { kind: string; got: (r: R) => void }>()
  get size(): number { return this.open.size }
  add(kind: string, got: (r: R) => void, keepAll = false): number {
    if (!keepAll) for (const [id, o] of this.open) if (o.kind === kind) this.open.delete(id)
    this.open.set(++this.n, { kind, got })
    return this.n
  }
  /** Antwort zustellen; false = darauf wartet niemand mehr */
  answer(id: number, r: R): boolean {
    const o = this.open.get(id); if (!o) return false
    this.open.delete(id); o.got(r); return true
  }
  clear(): void { this.open.clear() }
}
