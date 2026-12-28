// Befunde einer Platine als flache Liste, aus der sich zwei Runden vergleichen lassen (compareRounds). Fenster und Werkzeuge zählen damit gleich.
import { runDrc } from '../drc'
import type { Board, Vec2 } from '../model'
import { designReviewSplit } from '../review/review'
import { buildNetlist } from '../schematic/schematic'
import type { Point } from './wechsel'

const r2 = (v: number) => Math.round(v * 100) / 100
export const spot = (p: Vec2): Vec2 => ({ x: r2(p.x), y: r2(p.y) })
export function boardPoints(b: Board): Point[] {
  return [
    ...runDrc(b).violations.map((v): Point => ({ from: 'Regelprüfung', level: v.severity === 'error' ? 'error' : 'warn', text: v.text, at: spot(v.at) })),
    ...designReviewSplit(b).open.filter(f => f.severity === 'error' || f.severity === 'warn').map((f): Point => ({ from: 'Schaltung', level: f.severity as 'error' | 'warn', text: f.title, ...(f.at ? { at: spot(f.at) } : {}) })),
    ...(b.schematic ? buildNetlist(b.schematic).issues.filter(i => i.level === 'error').map((i): Point => ({ from: 'Schaltplan', level: 'error', text: i.text })) : [])
  ]
}
