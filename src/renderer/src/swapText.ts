// Ersparnis eines Tauschvorschlags in der Stückliste: Fehlt ein Preis, ist offen, ob der Tausch spart – die wegfallende
// Rüstgebühr allein steht dann nicht als Ersparnis da.
import type { OptCandidate } from '@core/export/jlcOptimize'

export function swapSaving(c: Pick<OptCandidate, 'partsDelta' | 'saving' | 'feeSaved' | 'unit'>, usd: (v: number) => string, oldKnown: boolean): { head: string; open?: string } {
  if (c.partsDelta !== undefined) return { head: usd(c.saving) }
  return { head: 'unbekannt', open: `${oldKnown ? 'Preis des Ersatzteils' : c.unit === undefined ? 'Beide Preise' : 'Preis bisher'} unbekannt${c.feeSaved ? `, ${usd(c.feeSaved)} Gebühr entfiele` : ''}` }
}
