// Bestücken Schritt für Schritt: Reihenfolge, in der man eine Platine von Hand bestückt – erst die flachen SMD-Teile, dann die
// hohen, zuletzt die bedrahteten. Gleiche Teile (Wert und Bauform) kommen zusammen in einem Schritt.
import type { Board, Footprint, Side } from '@core/model'
import { classify, type PkgInfo } from '@core/packages'
import { bodySpan } from '@core/partBody'

export interface PopStep { side: Side; tht: boolean; value: string; lib: string; refs: string[]; /** Bauhöhe in mm */ h: number }

const natural = new Intl.Collator('de', { numeric: true })
/** Bestückungsschritte; nicht bestückte Teile und reine Kupferformen (Prüfpunkte, Passermarken) gehören nicht dazu. */
export function populationSteps(b: Board, pkgs?: Map<string, PkgInfo>): PopStep[] {
  const steps = new Map<string, PopStep>()
  for (const f of b.footprints) {
    if (f.dnp || !f.ref || f.role) continue
    const pk = pkgs?.get(f.ref) ?? classify(f), h = bodySpan(f, pk)?.z1 ?? 0
    if (pk.kind === 'none' && !f.solids?.length || h <= 0 && !f.pads.length) continue
    const tht = isTht(f), key = [f.side, tht, f.value, f.lib].join('\u0000')
    const s = steps.get(key)
    if (s) { s.refs.push(f.ref); s.h = Math.max(s.h, h) } else steps.set(key, { side: f.side, tht, value: f.value, lib: f.lib, refs: [f.ref], h })
  }
  for (const s of steps.values()) s.refs.sort(natural.compare)
  const rank = (s: PopStep) => s.tht ? 2 : s.side === 'top' ? 0 : 1
  return [...steps.values()].sort((a, c) => rank(a) - rank(c) || a.h - c.h || natural.compare(a.refs[0], c.refs[0]))
}
/** bedrahtet: Ein Durchsteckpad führt Strom, und es gibt keine SMD-Pads in Überzahl (USB-Buchsen haben nur Haltestifte) */
const isTht = (f: Footprint) => { const t = f.pads.filter(p => p.type === 'thru').length, s = f.pads.filter(p => p.type === 'smd' && p.num !== '').length; return t > 0 && t >= s }

/** Überschrift eines Schritts, z. B. „4 × 100 nF · C_0603_1608Metric" */
export const stepTitle = (s: PopStep) => `${s.refs.length} × ${s.value || 'ohne Wert'} · ${s.lib.replace(/^[^:]*:/, '')}`
