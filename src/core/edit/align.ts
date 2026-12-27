// Bauteile ausrichten (gleiche Kante oder Mitte) und gleichmäßig verteilen. Gemessen wird am Körper samt Pads, nicht am
// Ursprung: Der liegt bei Steckern oft an Pin 1. Angeschlossene Bahnen gehen mit, festgesetzte Bauteile bleiben stehen.
import type { Board } from '../model'
import { bodyBox, moveItems } from './edit'

export type AlignTo = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'
export interface AlignResult { board: Board; moved: number; why?: string }

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const shift = (b: Board, i: number, x: number, y: number) => Math.hypot(x, y) < 1e-4 ? b : moveItems(b, [{ k: 'fp', i }], { x: r4(x), y: r4(y) })
const parts = (b: Board, list: number[]) => [...new Set(list)].filter(i => b.footprints[i]).map(i => { const x = bodyBox(b.footprints[i]); return { i, x, fest: !!b.footprints[i].locked } })

/**
 * Richtet die Bauteile an einer Kante oder Mittellinie aus (top = oben im Bild, kleinstes y). Maßgeblich ist ein festgesetztes
 * Bauteil der Auswahl, sonst das äußerste; bei den Mitten die Mitte über alle.
 */
export function alignParts(b: Board, list: number[], to: AlignTo): AlignResult {
  const l = parts(b, list), fest = l.filter(p => p.fest)
  if (l.length < 2) return { board: b, moved: 0, why: 'Zum Ausrichten mindestens zwei Bauteile wählen.' }
  if (fest.length === l.length) return { board: b, moved: 0, why: 'Alle gewählten Bauteile sind festgesetzt.' }
  const k = to === 'left' || to === 'centerX' || to === 'right' ? 0 : 1, at = (x: readonly number[]) => to === 'left' || to === 'top' ? x[k] : to === 'right' || to === 'bottom' ? x[k + 2] : (x[k] + x[k + 2]) / 2
  const all = l.map(p => at(p.x)), ref = fest.length ? at(fest[0].x) : to === 'left' || to === 'top' ? Math.min(...all) : to === 'right' || to === 'bottom' ? Math.max(...all) : (Math.min(...l.map(p => p.x[k])) + Math.max(...l.map(p => p.x[k + 2]))) / 2
  let out = b, moved = 0
  for (const p of l) { if (p.fest) continue; const d = ref - at(p.x), n = shift(out, p.i, k ? 0 : d, k ? d : 0); if (n !== out) { out = n; moved++ } }
  return { board: out, moved }
}

/** Verteilt die Bauteile zwischen dem ersten und dem letzten so, dass die Lücken zwischen den Körpern gleich groß sind. */
export function distributeParts(b: Board, list: number[], axis: 'x' | 'y'): AlignResult {
  const k = axis === 'x' ? 0 : 1, l = parts(b, list).sort((p, q) => p.x[k] + p.x[k + 2] - q.x[k] - q.x[k + 2])
  if (l.length < 3) return { board: b, moved: 0, why: 'Zum Verteilen mindestens drei Bauteile wählen.' }
  const mid = l.slice(1, -1), fest = mid.filter(p => p.fest)
  if (fest.length) return { board: b, moved: 0, why: `${b.footprints[fest[0].i].ref || 'Ein Bauteil'} in der Mitte ist festgesetzt – so lassen sich die Lücken nicht angleichen.` }
  const gap = (l[l.length - 1].x[k] - l[0].x[k + 2] - mid.reduce((s, p) => s + p.x[k + 2] - p.x[k], 0)) / (l.length - 1)
  if (gap < 0) return { board: b, moved: 0, why: 'Zwischen dem ersten und dem letzten Bauteil ist zu wenig Platz.' }
  let out = b, moved = 0, at = l[0].x[k + 2] + gap
  for (const p of mid) { const d = at - p.x[k], n = shift(out, p.i, k ? 0 : d, k ? d : 0); if (n !== out) { out = n; moved++ } at += p.x[k + 2] - p.x[k] + gap }
  return { board: out, moved }
}
