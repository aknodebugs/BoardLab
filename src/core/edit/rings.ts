// Restring der Durchsteckpads an das Fertigungsprofil anheben (z. B. bei 70 µm Kupfer).
// JLCPCB verlangt bei 2 oz Außenkupfer für Durchsteckpads einen Restring von mindestens 0,254 mm
// (jlcpcb.com/capabilities/pcb-capabilities, „PTH annular ring", abgelesen 2026-12). Viele Bibliotheks-Footprints sind
// für 1 oz gezeichnet (z. B. die Schirmlaschen der USB-C-Buchse HRO TYPE-C-31-M-12: Pad 1,0 × 2,1 mm, Langloch
// 0,6 × 1,7 mm, also 0,2 mm Ring). Hier wird nur das Kupfer um die Bohrung vergrößert – Bohrung, Lage und Bein bleiben,
// wie das Datenblatt sie vorgibt. Ob das vergrößerte Pad überall Abstand hält, prüft danach die DRC.
import type { Board, Pad } from '../model'
import { isPadVia } from '../drc'
import type { FabProfile } from '../rules'

/** Pad-Abmessung auf 0,01 mm aufgerundet, damit der verlangte Ring sicher erreicht wird. */
const up = (v: number) => Math.ceil(v * 100 - 1e-6) / 100

/** Restring eines Durchsteckpads wie in der DRC: der engste Steg zwischen Bohrung und Padrand. */
export function padRing(p: Pad): number {
  if (p.type !== 'thru' || !p.drill) return Infinity
  const hw = p.drill.w ?? p.drill.d
  return Math.min(Math.max(p.size.x, p.size.y) - Math.max(p.drill.d, hw), Math.min(p.size.x, p.size.y) - Math.min(p.drill.d, hw)) / 2
}

export interface RingLift { board: Board; changed: { ref: string; pad: string; from: number; to: number }[] }

/**
 * Vergrößert Durchsteckpads, deren Restring unter fab.pthRing liegt, gerade so weit, dass er reicht. Vias im Pad
 * (Wärmevias, siehe isPadVia) bleiben unverändert – für sie gelten die Via-Grenzen.
 */
export function liftRings(board: Board, fab: FabProfile): RingLift {
  const changed: RingLift['changed'] = []
  const footprints = board.footprints.map(f => {
    let touched = false
    const pads = f.pads.map(p => {
      if (p.type !== 'thru' || !p.drill || isPadVia(f, p)) return p
      const before = padRing(p)
      if (before >= fab.pthRing - 1e-6) return p
      // Bohrung in Pad-Richtung: d gehört zur x-Ausdehnung, w (Langloch) zur y-Ausdehnung
      const dx = p.drill.d, dy = p.drill.w ?? p.drill.d
      const size = { x: Math.max(p.size.x, up(dx + 2 * fab.pthRing)), y: Math.max(p.size.y, up(dy + 2 * fab.pthRing)) }
      const q = { ...p, size }
      changed.push({ ref: f.ref, pad: p.num || '?', from: before, to: padRing(q) })
      touched = true
      return q
    })
    return touched ? { ...f, pads } : f
  })
  return { board: changed.length ? { ...board, footprints, edited: true } : board, changed }
}
