// Auswahl unter mehreren Anordnungen: Erst nach den Anordnungskosten, dann werden die besten verlegt, und es gewinnt, was am
// wenigsten offen lässt, dann nach Layoutnote (ein Punkt wiegt wie 8 mm Bahn, Richtwert), Vias und Bahnlänge. Der Router kommt als Funktion herein.
import type { Board } from '../../model'
import type { LayoutResult } from './index'

export interface RoutedVariant<T> { layout: LayoutResult; board: Board; open: number; vias: number; length: number; score: number; info: T }
export const trackLength = (b: Board) => b.tracks.reduce((s, t) => s + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0)
/** kleiner = besser: eine offene Verbindung wiegt schwerer als alles andere, ein Via so viel wie 4 mm Bahn (Richtwert) */
export const routedScore = (open: number, vias: number, length: number, area: number) => open * 1000 + vias * 4 + length + 0.04 * area

/**
 * Die besten Anordnungen verlegen, bis `most` erreicht oder die Zeit um ist; mindestens eine immer. Bleibt nach `most`
 * Versuchen etwas offen, dürfen die übrigen auch noch ran.
 */
export function routeBest<T>(list: LayoutResult[], route: (l: LayoutResult, /** so lange darf dieser Versuch höchstens dauern (ms) */ maxMs: number) => { board: Board; open: number; /** Regelfehler, die vom Verlegen kommen (zu schmal, zu eng) */ errors?: number; /** Layoutnote 0–100 (quality.ts) */ quality?: number; info: T }, o: { most: number; budgetMs: number; onProgress?: (t: string) => void; shouldStop?: () => boolean }): RoutedVariant<T> | null {
  const t0 = Date.now()
  let best: RoutedVariant<T> | null = null, longest = 0, done = 0
  // Klemmt in der ersten Anordnung eine Leitung, darf der Router nicht die ganze Zeit an ihr verbrauchen: je Versuch höchstens drei Viertel vom Rest
  const share = () => Math.max(4000, 0.75 * (o.budgetMs - Date.now() + t0))
  for (const l of list) {
    if (best) {
      if (o.shouldStop?.() || Date.now() - t0 + (best.open ? Math.min(longest, 5000) : longest) > o.budgetMs) break
      if (done >= o.most && best.open === 0) break
      if (!l.clean && best.layout.clean) break
    }
    o.onProgress?.(`Variante ${done + 1} verlegen (${l.w} × ${l.h} mm)`)
    const t = Date.now(), r = route(l, share()), length = trackLength(r.board)
    longest = Math.max(longest, Date.now() - t); done++
    const v: RoutedVariant<T> = { layout: l, board: r.board, open: r.open, vias: r.board.vias.length, length, score: routedScore(r.open, r.board.vias.length, length, l.w * l.h) + 15 * (r.errors ?? 0) - 8 * (r.quality ?? 0) + (l.clean ? 0 : 1e6), info: r.info }
    if (!best || v.score < best.score) best = v
  }
  return best
}
