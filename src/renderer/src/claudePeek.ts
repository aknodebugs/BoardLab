// Zwischenstände, während Claude im Fenster an einem langen Schritt rechnet (bauen, anordnen, verlegen): reine Anzeige über dem echten
// Stand. Der bleibt dabei, was er ist – für Rückgängig, Speichern, Sicherung und für die Frage, ob der Nutzer etwas geändert hat.
import type { Board } from '@core/model'

/** base = Version des echten Stands, aus der Claude rechnet; text '' = Anzeige vorbei */
export interface PeekFrame { id: number; base: number; text: string }

/** Wann wird gezeigt? Greift der Nutzer ein, ist bis zum Ende dieses Schritts Schluss. */
export class PeekGate {
  private muted = false
  /** same: Der echte Stand ist noch der, aus dem Claude rechnet */
  take(text: string, same: boolean): 'zeigen' | 'weg' | 'nichts' {
    if (!text) { this.muted = false; return 'weg' }
    if (this.muted) return 'nichts'
    if (!same) { this.muted = true; return 'weg' }
    return 'zeigen'
  }
  stop() { this.muted = true }
}

const LISTS = ['footprints', 'tracks', 'vias', 'zones', 'pours', 'texts', 'graphics', 'outline', 'nets', 'copperLayers'] as const
/** Stammt next aus dem gezeigten Zwischenstand? Bearbeiten ersetzt nur, was sich ändert; alles andere bleibt dasselbe Objekt. */
export function fromPeek(next: Board, peek: Board): boolean {
  const a = next as unknown as Record<string, unknown>, b = peek as unknown as Record<string, unknown>
  if (next === peek || LISTS.some(k => !!a[k] && typeof a[k] === 'object' && a[k] === b[k])) return true
  const mine = new Set<unknown>([...LISTS.flatMap(k => Array.isArray(b[k]) ? b[k] as unknown[] : []), ...(peek.schematic?.symbols ?? []), ...(peek.schematic?.wires ?? [])].filter(x => x && typeof x === 'object'))
  return [...LISTS.flatMap(k => Array.isArray(a[k]) ? a[k] as unknown[] : []), ...(next.schematic?.symbols ?? []), ...(next.schematic?.wires ?? [])].some(x => mine.has(x))
}
