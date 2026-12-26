// Auswahl unter mehreren Anordnungen: Erst nach den Anordnungskosten, dann werden die besten verlegt. Es gewinnt, was am wenigsten
// harte Sperren hat (offen, Regelfehler, Strompfade, Vias – design/blocked.ts); erst danach zählen Layoutnote (ein Punkt wiegt wie 60 mm
// Bahn, Richtwert), Vias und Bahnlänge. Wie viele Anordnungen drankommen, bestimmt der Rechenaufwand, nicht die Uhr: Derselbe Wunsch
// gibt auch auf einem ausgelasteten Rechner dieselbe Platine. Der Router kommt als Funktion herein.
import type { Board } from '../../model'
import type { LayoutResult } from './index'

export interface RoutedVariant<T> { layout: LayoutResult; board: Board; open: number; /** harte Sperren, gewichtet (0 = keine) */ hard: number; quality: number; vias: number; length: number; score: number; info: T }
export const trackLength = (b: Board) => b.tracks.reduce((s, t) => s + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0)
/** kleiner = besser: ein Via zählt so viel wie 4 mm Bahn (Richtwert) */
export const routedScore = (vias: number, length: number, area: number) => vias * 4 + length + 0.04 * area
/** Eine Sperre wiegt schwerer als jede Note, Bahnlänge und Größe */
const HARD = 1e5
/** Ab dieser Layoutnote genügen die ersten `most` Varianten; darunter kommen weitere dran, solange der Aufwand reicht */
const GOOD = 90

export interface RouteTry<T> { board: Board; open: number; /** harte Sperren, gewichtet; ohne Angabe zählen die offenen Verbindungen */ hard?: number; /** Layoutnote 0–100 (quality.ts) */ quality?: number; /** Rechenaufwand des Versuchs */ work?: number; info: T }
/**
 * Die besten Anordnungen verlegen: `most` Stück, solange der Aufwand reicht; mindestens eine immer. Bleibt eine Sperre, dürfen die
 * übrigen auch noch ran, mit bis zu `extra` zusätzlichem Aufwand.
 */
export function routeBest<T>(list: LayoutResult[], route: (l: LayoutResult) => RouteTry<T>, o: { most: number; work?: number; extra?: number; onProgress?: (t: string) => void; /** Abbruch oder Notbremse */ shouldStop?: () => boolean }): RoutedVariant<T> | null {
  let best: RoutedVariant<T> | null = null, used = 0, longest = 0, done = 0
  for (const l of list) {
    if (best) {
      const limit = (o.work ?? Infinity) + (best.hard ? o.extra ?? 0 : 0)
      if (o.shouldStop?.() || used + longest > limit || (done >= o.most && !best.hard && best.quality >= GOOD) || (!l.clean && best.layout.clean)) break
    }
    o.onProgress?.(`Variante ${done + 1} verlegen (${l.w} × ${l.h} mm)`)
    const r = route(l), length = trackLength(r.board), hard = r.hard ?? r.open
    used += r.work ?? 0; longest = Math.max(longest, r.work ?? 0); done++
    const v: RoutedVariant<T> = { layout: l, board: r.board, open: r.open, hard, quality: r.quality ?? 100, vias: r.board.vias.length, length, score: HARD * hard + routedScore(r.board.vias.length, length, l.w * l.h) - 60 * (r.quality ?? 0) + (l.clean ? 0 : 1e9), info: r.info }
    if (!best || v.score < best.score) best = v
  }
  return best
}
