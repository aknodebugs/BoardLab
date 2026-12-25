// In dieser Sitzung geöffnete Datenblätter (Volltext und Bytes) – das Projekt speichert sie nicht. Schlüssel ist die Prüfsumme der
// Datei, nicht die Teilenummer: Ein anderes Projekt kann zum selben Bauteil eine andere Ausgabe des Datenblatts haben.
import type { PageIndex } from '@core/datasheet/search'

export interface LoadedPdf { sha: string; index: PageIndex; bytes: Uint8Array }
export class PdfCache {
  private all = new Map<string, LoadedPdf>()
  constructor(private max = 150e6) {}
  /** ohne Prüfsumme im Projekt ist nicht zu erkennen, ob es dieselbe Datei ist – dann gilt sie als nicht geladen */
  get(sha: string | undefined): LoadedPdf | undefined {
    const p = sha ? this.all.get(sha) : undefined
    if (p) { this.all.delete(p.sha); this.all.set(p.sha, p) }   // zuletzt benutzt = zuletzt verworfen
    return p
  }
  has(sha: string | undefined): boolean { return !!sha && this.all.has(sha) }
  put(p: LoadedPdf): void {
    this.all.delete(p.sha); this.all.set(p.sha, p)
    let sum = 0
    for (const x of this.all.values()) sum += x.bytes.length
    for (const [k, x] of this.all) { if (sum <= this.max || this.all.size === 1) break; this.all.delete(k); sum -= x.bytes.length }
  }
  drop(sha: string | undefined): void { if (sha) this.all.delete(sha) }
  get size(): number { return this.all.size }
}
