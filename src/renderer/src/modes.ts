// Arbeitsmodi: blenden Schritte der linken Leiste aus, sonst nichts. Verworfen oder neu gerechnet wird beim Wechsel nichts.
import type { Tab } from './tabs'

export type Mode = 'order' | 'develop' | 'all'
export const MODES: { id: Mode; label: string; about: string }[] = [
  { id: 'order', label: 'Prüfen & Bestellen', about: 'Fertige Platine öffnen, ansehen, prüfen und bestellen' },
  { id: 'develop', label: 'Entwickeln & Layout', about: 'Dazu Schaltplan, Layout, Gehäuse, Strom & Wärme' },
  { id: 'all', label: 'Experte / Alles', about: 'Alle Schritte, auch EMV' }
]
const HIDDEN: Record<Mode, readonly Tab[]> = { order: ['schematic', 'layout', 'case', 'flow', 'emc'], develop: ['emc'], all: [] }
export const MODE_KEY = 'boardlab:mode'
export const isMode = (m: unknown): m is Mode => m === 'order' || m === 'develop' || m === 'all'

/** Ein ausgeblendeter Schritt steht trotzdem da, solange man in ihm ist oder er einen Fehler meldet */
export const stepShown = (mode: Mode, tab: Tab, now: Tab, bad: boolean): boolean => !HIDDEN[mode].includes(tab) || tab === now || bad

/** Modus beim Start: gemerkt, sonst „alles". Gefragt wird nur, wer BoardLab noch nie benutzt hat (keine gemerkten Einstellungen) oder die Frage offen ließ */
export function startMode(stored: string | null, used: boolean): { mode: Mode; ask: boolean } {
  return isMode(stored) ? { mode: stored, ask: false } : { mode: 'all', ask: stored === 'ask' || !used }
}
