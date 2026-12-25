// Schilder und Kennzahl des Wärmebilds, ohne React und 3D (tests/uiKopf.ts)
import type { PartResult, ThermalResult } from '@core/thermal/solver'
import type { Tag, Tone } from './three/tags'
import { tjState } from './thermalText'
import { fmt } from './util'

export const hottestPart = (r: Pick<ThermalResult, 'parts'>): PartResult | undefined => r.parts.reduce<PartResult | undefined>((a, p) => !a || p.steadyJunction > a.steadyJunction ? p : a, undefined)
/** Bauteil, das am weitesten über seiner eigenen Grenze liegt – das muss nicht das wärmste sein */
export const worstPart = (r: Pick<ThermalResult, 'parts'>): PartResult | undefined => r.parts.filter(p => p.steadyJunction > p.tMax).sort((a, b) => (b.steadyJunction - b.tMax) - (a.steadyJunction - a.tMax))[0]
const TONE: Record<string, Tone> = { error: 'error', warn: 'warn' }
/** Die wärmsten Bauteile, heißestes zuerst. frame = null: Endzustand; sonst das Bild zu diesem Zeitpunkt.
 *  Teile, die kaum über der Umgebung liegen, bekommen kein Schild – außer es wären sonst weniger als drei. */
export function tagList(r: Pick<ThermalResult, 'parts' | 'ambientEff'>, frame: number | null, max = 8): Tag[] {
  const at = (p: PartResult) => frame === null ? p.steadyJunction : p.junction[Math.min(frame, p.junction.length - 1)]
  // Auswahl und Rang nach dem Endzustand, damit beim Abspielen kein Schild wechselt
  return [...r.parts].filter(p => p.ref && Number.isFinite(at(p))).sort((a, b) => b.steadyJunction - a.steadyJunction).filter((p, i) => i < 3 || p.steadyJunction - r.ambientEff >= 5).slice(0, max)
    .map(p => ({ ref: p.ref, text: `${p.ref} · ${fmt(at(p), 0)} °C`, tone: (frame === null ? TONE[tjState(p).cls] : at(p) > p.tMax ? 'error' as const : undefined) ?? 'neutral' }))
}
