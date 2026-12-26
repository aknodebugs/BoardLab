// Das Fenster geht erst zu, wenn die Oberfläche fertig ist: Ein laufendes Speichern ist geschrieben, und nach Ungespeichertem ist gefragt.
// Antwortet sie nicht (abgestürzt, hängt), entscheidet der Nutzer in einem Windows-Fenster. Ohne Electron, für tests/schliessen.ts.

export interface ClosePorts {
  /** die Oberfläche fragen */
  send(): void
  /** Sie antwortet nicht: trotzdem schließen? */
  stuck(): Promise<boolean>
  close(): void
  quit(): void
}
export class CloseGate {
  /** Die Oberfläche läuft und kann gefragt werden */
  private ready = false
  private free = false
  private asking = false
  /** Das ganze Programm sollte enden, nicht nur das Fenster */
  private quitting = false
  private timer: ReturnType<typeof setTimeout> | null = null
  constructor(private p: ClosePorts, private ms = 4000) {}
  /** Darf das Fenster jetzt zugehen? Sonst kommt die Antwort später, und dann schließt es von selbst */
  request(): boolean {
    if (this.free || !this.ready) return true
    // Noch einmal gedrückt: Lebt die Oberfläche noch, bleibt es bei der einen Frage. Hängt sie inzwischen, muss man trotzdem herauskommen
    this.asking = true; this.watch(); this.p.send(); return false
  }
  private watch() {
    this.stop(); this.timer = setTimeout(() => { void this.p.stuck().then(yes => { if (!this.asking) return; if (yes) this.go(); else this.watch() }) }, this.ms)
  }
  private stop() { if (this.timer) clearTimeout(this.timer); this.timer = null }
  private go() { this.stop(); this.asking = false; this.free = true; if (this.quitting) this.p.quit(); else this.p.close() }
  /** Die Oberfläche hat die Bitte bekommen und kümmert sich, egal wie lange der Nutzer überlegt */
  heard() { this.stop() }
  answer(yes: boolean) { if (!this.asking) return; if (yes) this.go(); else { this.stop(); this.asking = false; this.quitting = false } }
  /** Das Programm soll enden (Menü, letztes Fenster, Update) */
  quit() { this.quitting = true }
  /** ohne Frage, weil alles schon gesichert ist (Neustart für ein Update) */
  release() { this.free = true }
  /** Oberfläche da oder weg (geladen, abgestürzt). Stürzt sie während der Frage ab, bleibt das Fenster für die Meldung dazu stehen (absturz.ts) */
  alive(on: boolean) { this.ready = on; if (!on) { this.stop(); this.asking = this.quitting = false } }
}
