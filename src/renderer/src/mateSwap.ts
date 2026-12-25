// Gegenplatine austauschen: Stecker und Pin-Zuordnung stammen von der bisherigen Datei. Weiter gelten sie nur, wenn es Stecker und
// Pins auf der neuen Platine auch gibt – sonst stünde eine Bewertung für einen Stecker da, der nicht existiert.
import type { Board } from '@core/model'
import { connectors, connInfo, MATE_MODES, suggestPartner, type MateRef } from '@core/review/mate'

export function swapMate(board: Board, m: MateRef, other: Board, path: string, name: string): { mate: MateRef; notes: string[] } | { why: string } {
  const there = connectors(other), here = connectors(board).find(f => f.ref === m.ref), notes: string[] = []
  let f = there.find(x => x.ref === m.otherRef)
  if (!f) {
    const ref = here ? suggestPartner(connInfo(board, here), other) : there[0]?.ref
    f = there.find(x => x.ref === ref)
    if (!f) return { why: `Auf ${name} ist kein Steckverbinder erkannt.` }
    notes.push(`${m.otherRef} gibt es dort nicht – ${f.ref} vorgeschlagen, bitte prüfen.`)
  }
  const next: MateRef = { ...m, path, name, otherRef: f.ref }
  if (m.map) {
    const pins = new Set(connInfo(other, f).pins.map(p => p.num))
    if (f.ref !== m.otherRef || Object.values(m.map).some(p => p && !pins.has(p))) {
      delete next.map
      if (m.mode === 'custom') { next.mode = 'straight'; notes.push(`Die eigene Pin-Zuordnung passt nicht mehr – jetzt gilt „${MATE_MODES.straight}", bitte prüfen.`) }
    }
  }
  return { mate: next, notes }
}
