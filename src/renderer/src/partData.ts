// Bauteildaten für die Hintergrund-Threads: Katalogtexte und gelesene Datenblätter kennt nur das Fenster. Jeder Thread bekommt sie vor seinem
// Auftrag, sonst rechnete er mit anderen Werten als das Fenster. Gegenstück im Thread: partDataIn.ts.
import { knownSheets, sheetsVersion, type SheetFacts } from '@core/datasheet/facts'
import { catalogNotes, type CatalogNote } from '@core/parts/catalog'

export interface PartData { partData: { notes: CatalogNote[]; sheets: SheetFacts[] } }
type W = Pick<Worker, 'postMessage'>
const sent = new WeakMap<W, string>()
/** Unmittelbar vor dem Auftrag aufrufen; ein Thread, der den Stand schon hat, bekommt nichts */
export function feed<T extends W>(w: T): T {
  const now = `${sheetsVersion()}|${catalogNotes().length}`
  if (sent.get(w) !== now) { w.postMessage({ partData: { notes: catalogNotes(), sheets: knownSheets() } } satisfies PartData); sent.set(w, now) }
  return w
}
