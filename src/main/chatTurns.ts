// Ein Gespräch zur selben Zeit. Bis ein Auftrag wirklich läuft, vergehen Sekunden (Server suchen, Arbeits-Thread starten):
// „Anhalten" in dieser Zeit muss ihn genauso verhindern, und zwei Aufträge dürfen nie nebeneinander am Projekt arbeiten –
// der ältere ließe sich dann nicht mehr anhalten. Ohne Electron, damit es sich testen lässt (tests/hardening.ts).
export interface Run { stop(): void; done: Promise<unknown> }
export class ChatTurns {
  private seq = 0
  private run: Run | null = null
  private starting: (() => void) | null = null
  /** Läuft ein Gespräch oder startet gerade eins? */
  get busy(): boolean { return !!this.run || !!this.starting }
  /**
   * prepare bereitet vor (darf warten) und liefert den Start, null = geht nicht. halted: „Anhalten" kam vor dem Start.
   * drop räumt auf, was prepare schon geöffnet hat. Rückgabe false nur, wenn prepare null liefert.
   */
  async start(prepare: () => Promise<{ launch: () => Run; drop?: () => void } | null>, halted: () => void): Promise<boolean> {
    const my = ++this.seq
    this.run?.stop(); this.run = null; this.starting = halted
    let p: Awaited<ReturnType<typeof prepare>>
    try { p = await prepare() } catch (e) { if (my !== this.seq) return true; this.starting = null; throw e }
    if (my !== this.seq) { p?.drop?.(); return true }
    this.starting = null
    if (!p) return false
    const r = this.run = p.launch()
    void r.done.catch(() => undefined).then(() => { if (this.run === r) this.run = null })
    return true
  }
  stop(): void {
    this.seq++
    const halted = this.starting, r = this.run
    this.starting = null; this.run = null
    halted?.(); r?.stop()
  }
}
