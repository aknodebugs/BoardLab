// Merkt sich, wie eine Projektdatei beim Öffnen und nach jedem eigenen Speichern aussah. Steht vor dem nächsten Speichern etwas
// anderes darin, hat jemand dazwischen geschrieben – meist Claude, das an derselben Datei arbeitet –, und Strg+S darf das nicht still
// ersetzen. Reines Node ohne Electron, damit es sich testen lässt (tests/fileState.ts).
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { fileKey } from './userFiles'

export interface Known { mtime: number; size: number; hash: string }
const hashOf = (d: string | Uint8Array) => createHash('sha1').update(d).digest('hex')

export class FileStates {
  private states = new Map<string, Known>()
  /** Vor dem Lesen aufrufen und das Ergebnis danach mit dem Inhalt an set geben: Eine Änderung während des Lesens fällt so auf */
  async before(path: string) { const s = await stat(path).catch(() => null); return s ? { mtime: s.mtimeMs, size: s.size } : null }
  set(path: string, at: { mtime: number; size: number } | null, data: string | Uint8Array) { if (at) this.states.set(fileKey(path), { ...at, hash: hashOf(data) }); else this.states.delete(fileKey(path)) }
  /**
   * Eine Datei wird geöffnet, vom Nutzer oder von Claude: Es gilt der Stand, der gelesen wurde, nicht der jetzige der Platte – dazwischen
   * kann jemand geschrieben haben, und der Nutzer kann das Öffnen noch abbrechen. Vorgemerkt wird nur; erst commit (das Fenster hat das Projekt übernommen) ändert den Vergleichsstand.
   * Ohne Angabe des Servers gilt die Datei als geändert, dann entscheidet der Nutzer beim Speichern.
   */
  private offered = new Map<string, Known>()
  offer(path: string, at: Known | null) { this.offered.set(fileKey(path), at ?? { mtime: -1, size: -1, hash: '' }) }
  commit(path: string): boolean { const k = fileKey(path), o = this.offered.get(k); if (!o) return false; this.offered.delete(k); this.states.set(k, o); return true }
  known(at: { mtime: number; size: number }, data: string | Uint8Array): Known { return { ...at, hash: hashOf(data) } }
  /** Steht in der Datei inzwischen etwas anderes, als zum Öffnen gelesen wurde? */
  async stale(path: string): Promise<boolean> { const o = this.offered.get(fileKey(path)); return !!o && await this.differs(path, o) }
  withdraw(path: string) { this.offered.delete(fileKey(path)) }
  /** Vergleichsstand jetzt; null = keiner */
  at(path: string): Known | null { return this.states.get(fileKey(path)) ?? null }
  /** Strg+Z über einen Projektwechsel hinweg: Es gilt wieder der Vergleichsstand des Projekts davor, nicht der einer inzwischen geöffneten anderen Fassung */
  back(path: string, k: Known | null) { if (k) this.states.set(fileKey(path), k) }
  /** Nach dem eigenen Schreiben */
  async wrote(path: string, data: string | Uint8Array) { this.set(path, await this.before(path), data) }
  /**
   * Hat jemand anderes die Datei seitdem geändert? Rückgabe: wann, sonst null. Zeit und Größe allein genügen nicht: Netzlaufwerke
   * runden Zeiten, und Abgleichprogramme fassen Dateien an, ohne sie zu ändern – dann entscheidet der Inhalt.
   */
  async changed(path: string): Promise<Date | null> {
    const key = fileKey(path), k = this.states.get(key), r = await this.compare(path, k)
    if (k && r === 'gleich') { const s = await stat(path).catch(() => null); if (s) this.states.set(key, { ...k, mtime: s.mtimeMs }) }
    return r instanceof Date ? r : null
  }
  /** Steht in der Datei etwas anderes als in diesem Stand? */
  async differs(path: string, k: Known | null): Promise<boolean> { return !k || await this.compare(path, k) instanceof Date }
  private async compare(path: string, k: Known | undefined): Promise<Date | 'gleich' | null> {
    const s = await stat(path).catch(() => null)
    // unbekannt oder gelöscht: Es gibt nichts, was verloren gehen könnte bzw. womit sich vergleichen ließe
    if (!k || !s || (s.mtimeMs === k.mtime && s.size === k.size)) return null
    if (s.size === k.size) { const d = await readFile(path).catch(() => null); if (d && hashOf(d) === k.hash) return 'gleich' }
    return new Date(s.mtimeMs)
  }
}
