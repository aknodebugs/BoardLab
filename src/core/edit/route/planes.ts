// Innere Masseebenen gehören der Masse: Jede fremde Bahn schneidet einen Schlitz hinein, und der Rückstrom der Leitungen darüber
// muss außen herum. Beim automatischen Verlegen sind sie deshalb für alle anderen Netze gesperrt; Vias gehen weiter hindurch.
// Bahnen von Hand bleiben erlaubt, die Sperre lässt sich in den Regeln aufheben (rules.planeTracks).
import type { Board, Cutout } from '../../model'
import { polyArea } from '../../geom'
import { netInfo } from '../../quality/common'

/** Ab diesem Anteil der Platine ist die Masse auf einer Innenlage eine Ebene und nicht nur ein Flicken (Richtwert) */
export const PLANE_SHARE = 0.4

/**
 * Innenlagen mit Masseebene (supply: auch mit Versorgungsebene). Liegen dort schon mehr fremde Bahnen als Breite plus Höhe der
 * Platine (Richtwert), ist es eine Signallage, die nur mit Masse aufgefüllt ist.
 */
export function groundPlanes(board: Board, supply = false): string[] {
  const inner = board.copperLayers.slice(1, -1); if (!inner.length || !board.pours?.length) return []
  const { ground, area } = netInfo(board), bb = board.bbox, room = bb.maxX - bb.minX + bb.maxY - bb.minY, counts = (n: number) => supply && n > 0 || ground.has(n)
  return inner.filter(l => {
    const mine = board.pours!.filter(p => p.layer === l && !p.firm && counts(p.net)), own = new Set(mine.map(p => p.net))
    return mine.reduce((s, p) => s + Math.abs(polyArea(p.outline)), 0) / area >= PLANE_SHARE && board.tracks.reduce((s, t) => s + (t.layer === l && !own.has(t.net) ? Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) : 0), 0) <= room
  })
}
export interface PlaneLock { board: Board; /** Zahl der gesperrten Flächen */ cuts: number; /** gesperrte Masseebenen */ ground: string[]; unlock: (b: Board) => Board }
/** Platine mit Sperrflächen für Bahnen auf ihren Ebenen – nur für die Dauer des Verlegens, unlock nimmt sie wieder heraus. Nichts zu sperren: dieselbe Platine */
export function lockPlanes(board: Board, supply = false): PlaneLock {
  const ground = board.rules?.planeTracks ? [] : groundPlanes(board), layers = supply ? groundPlanes(board, true) : ground, gnd = netInfo(board).ground
  // Mit aufgehobener Sperre gelten Masse und Versorgung gleich: beide sind nur letzte Wahl
  const cuts = (board.pours ?? []).filter(p => p.net > 0 && !p.firm && p.outline.length >= 3 && (supply ? layers.includes(p.layer) : ground.includes(p.layer) && gnd.has(p.net))).map((p): Cutout => ({ layer: p.layer, poly: p.outline, bans: ['track'], own: p.net }))
  if (!cuts.length) return { board, cuts: 0, ground, unlock: b => b }
  const held: Board = { ...board, pourCutouts: [...(board.pourCutouts ?? []), ...cuts] }
  return { board: held, cuts: cuts.length, ground, unlock: b => { if (b === held) return board; const { pourCutouts: _, ...rest } = b; return { ...rest, ...(board.pourCutouts ? { pourCutouts: board.pourCutouts } : {}) } } }
}
/** Ein Satz dazu, wenn etwas offen blieb */
export const lockedText = (layers: string[]) => `${layers.join(' und ')} ${layers.length > 1 ? 'sind Masseebenen und bleiben' : 'ist Masseebene und bleibt'} dabei frei von anderen Netzen.`
