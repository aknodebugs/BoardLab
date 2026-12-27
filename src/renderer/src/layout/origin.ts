// Nullpunkt der Koordinaten: gemeinsam für die Felder im Layout und jeden Text, der eine Stelle nennt
import type { Board, Vec2 } from '@core/model'
import { recall } from '../store'

/** Platinenecke links unten (y nach oben, wie Fusion/Altium), links oben (y nach unten) oder absolut wie in der Datei */
export type Origin = 'bl' | 'tl' | 'abs'
export const boardOrigin = (): Origin => { const o = recall('boardlab:origin'); return o === 'tl' || o === 'abs' ? o : 'bl' }
export function originFrame(board: Pick<Board, 'bbox'>, origin: Origin): { toUser(p: Vec2): Vec2; fromUser(u: Vec2): Vec2 } {
  const b = Number.isFinite(board.bbox.minX) ? board.bbox : { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  return {
    toUser: p => origin === 'bl' ? { x: p.x - b.minX, y: b.maxY - p.y } : origin === 'tl' ? { x: p.x - b.minX, y: p.y - b.minY } : p,
    fromUser: u => origin === 'bl' ? { x: u.x + b.minX, y: b.maxY - u.y } : origin === 'tl' ? { x: u.x + b.minX, y: u.y + b.minY } : u
  }
}
