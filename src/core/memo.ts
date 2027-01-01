// Gemerkte Rechnungen: wann sie noch gelten. Ein Ergebnis hängt an der Platine und an dem, was BoardLab über die Bauteile weiß (gelesene Datenblätter,
// Katalogtexte). Letzteres steht nicht in der Platine: Kommt etwas dazu oder fällt etwas weg, gilt nichts Gemerktes mehr.
import type { Board } from './model'

let rev = 0
const maps = new Set<{ clear(): void }>()
/** Stand des Wissens über die Bauteile, für Schlüssel gemerkter Rechnungen */
export const knowledge = (): number => rev
/** Ein Datenblatt oder Katalogtext ist neu, geändert oder entfernt */
export const newKnowledge = (): void => { rev++; for (const m of maps) m.clear() }
/** Merker mit eigenem Schlüssel hier anmelden: Er wird bei neuem Wissen geleert */
export const forgetful = <T extends { clear(): void }>(m: T): T => { maps.add(m); return m }
/** Ergebnis je Platine. Wer Bahnen, Teile oder Angaben ändert, muss (wie überall) ein neues Board-Objekt übergeben */
export class BoardMemo<V> {
  private m = new WeakMap<Board, { rev: number; v: V }>()
  get(b: Board): V | undefined { const e = this.m.get(b); return e?.rev === rev ? e.v : undefined }
  set(b: Board, v: V): V { this.m.set(b, { rev, v }); return v }
}
/** Lagenaufbau als Werte: Kupfer- und Plattendicke werden auch an Ort und Stelle geändert */
export const buildKey = (b: Board): string => `${b.thickness}|${b.copperLayers.map(l => `${l}${b.copperThickness?.[l] ?? ''}`).join()}|${JSON.stringify(b.stackup ?? null)}`
