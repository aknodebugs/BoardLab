// Fertigungs- und Bestückungsprüfung: Was ein Platinenfertiger oder Bestücker beanstanden würde, mit Grenze und Fundstelle.
// Jede Prüfung liefert mindestens eine Zeile: in Ordnung, Befund oder „nicht geprüft" mit Grund. Kurzschlüsse, Breiten und
// Abstände von Kupfer prüft die Regelprüfung (drc.ts); wo sich beide überschneiden, steht deren Art im Feld drc.
import type { Board } from '../model'
import { conveyorCheck, partChecks, polarityCheck, screwCheck, solderAccess } from './parts'
import { edgeAndPanel, fiducialCheck, holeCheck } from './plate'
import { acidCheck, heatPadCheck, maskCheck, pasteCheck, silkCheck, tombstoneCheck, viaPadCheck } from './solder'
import { buildCtx, DFM_LABEL, DFM_ORDER, type DfmId, type DfmItem } from './types'

export { DFM_LABEL, DFM_ORDER, type DfmId, type DfmItem, type DfmSpot, type DfmState } from './types'
export interface DfmResult {
  items: DfmItem[]
  warnings: number; hints: number; ok: number; open: number
  /** Fertigungsprofil, mit dem geprüft wurde */
  fab: string; ms: number
}
const RANK = { finding: 0, open: 1, ok: 2 } as const, LEVEL = { error: 0, warn: 1, info: 2 } as const

export function runDfm(board: Board): DfmResult {
  const t0 = performance.now(), c = buildCtx(board), items: DfmItem[] = []
  for (const f of [partChecks, solderAccess, screwCheck, silkCheck, polarityCheck, maskCheck, viaPadCheck, holeCheck, edgeAndPanel, tombstoneCheck, heatPadCheck, acidCheck, pasteCheck, conveyorCheck, fiducialCheck]) f(c, items)
  for (const id of DFM_ORDER) if (!items.some(i => i.id === id)) items.push({ id, key: 'open', level: 'info', state: 'open', text: `${DFM_LABEL[id as DfmId]}: nicht geprüft.` })
  items.sort((a, b) => RANK[a.state] - RANK[b.state] || LEVEL[a.level] - LEVEL[b.level] || DFM_ORDER.indexOf(a.id) - DFM_ORDER.indexOf(b.id))
  const n = (f: (i: DfmItem) => boolean) => items.filter(f).length
  return { items, warnings: n(i => i.state === 'finding' && i.level !== 'info'), hints: n(i => i.state === 'finding' && i.level === 'info'), ok: n(i => i.state === 'ok'), open: n(i => i.state === 'open'), fab: c.fab.name, ms: performance.now() - t0 }
}
