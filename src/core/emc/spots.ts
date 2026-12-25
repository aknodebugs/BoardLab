// Stellen der EMV-Analyse, die sich im Bild zeigen lassen, und die Ordnung der Befunde für die Anzeige.
// Eine Auswahl ist ein Text: der Bezeichner eines Schaltreglers („U3") oder Art und Nummer in der Ergebnisliste
// („f:2" Befund, „g:0" Lücke, „s:1" Schlitz, „d:4" Kondensator).
import type { Board, Pad, Side, Vec2 } from '../model'
import type { Finding } from '../checks'
import type { DecapInfo, EmcResult } from './analyze'
import { copperPath, type CopperPath } from './copperPath'

export type SpotKind = 'f' | 'g' | 's' | 'd'
export const spotKey = (k: SpotKind, i: number) => `${k}:${i}`
/** Name einer Marke in der Liste. Im Bild steht nur die Nummer am Ring (Lücke) oder an der Raute (Schlitz): „L1" und „S1" wären dort mit Spulen und Tastern zu verwechseln. */
export const markName = (k: 'g' | 's', i: number) => `${k === 'g' ? 'Lücke' : 'Schlitz'} ${i + 1}`

export interface Spot {
  /** umschließendes Rechteck der Stelle */
  box: { minX: number; minY: number; maxX: number; maxY: number }
  /** Platinenseite; fehlt bei Innenlagen und wenn die Seite nicht feststeht */
  side?: Side
}
const boxOf = (p: Vec2[]): Spot['box'] => ({ minX: Math.min(...p.map(q => q.x)), minY: Math.min(...p.map(q => q.y)), maxX: Math.max(...p.map(q => q.x)), maxY: Math.max(...p.map(q => q.y)) })
export const sideOf = (layer: string): Side | undefined => layer === 'F.Cu' ? 'top' : layer === 'B.Cu' ? 'bottom' : undefined

/** Stelle zu einer Auswahl; null, wenn es sie in diesem Ergebnis nicht gibt (z. B. nach einer neuen Analyse) */
export function spotOf(board: Board, res: EmcResult, sel: string | null): Spot | null {
  if (!sel) return null
  const loop = res.hotLoops.find(l => l.ref === sel)
  if (loop) return loop.poly.length ? { box: boxOf(loop.poly), side: board.footprints.find(f => f.ref === loop.ref)?.side } : null
  const m = /^([fgsd]):(\d+)$/.exec(sel), i = m ? +m[2] : -1
  if (m?.[1] === 'f') { const f = res.findings[i]; return f?.at ? { box: boxOf([f.at]), side: board.footprints.find(x => x.ref === f.refs?.[0])?.side } : null }
  if (m?.[1] === 'g') { const g = res.gapList?.[i]; return g ? { box: boxOf([g.at]), side: sideOf(g.layer) } : null }
  if (m?.[1] === 's') { const s = res.slots?.[i]; return s ? { box: boxOf([s.at]), side: sideOf(s.layer) } : null }
  if (m?.[1] === 'd') { const d = res.decaps[i]; return d ? { box: boxOf(d.capAt ? [d.at, d.capAt] : [d.at]), side: board.footprints.find(f => f.ref === d.ref)?.side } : null }
  return null
}

const paths = new WeakMap<DecapInfo, CopperPath | null>()
/** Der gemessene Weg vom Versorgungspin zum Kondensator durch das Kupfer; null ohne verlegte Verbindung */
export function decapPath(board: Board, d: DecapInfo): CopperPath | null {
  const had = paths.get(d)
  if (had !== undefined) return had
  const near = (ref: string | undefined, at: Vec2 | undefined): Pad | undefined => at && board.footprints.find(f => f.ref === ref)?.pads.find(p => Math.hypot(p.at.x - at.x, p.at.y - at.y) < 1e-6 && p.net > 0)
  const a = near(d.ref, d.at), b = near(d.cap, d.capAt)
  let way: CopperPath | null = null
  if (d.routed && a && b && a.net === b.net) try { way = copperPath(board, a.net, a, b) ?? null } catch { /* ohne Weg bleibt die Luftlinie */ }
  paths.set(d, way)
  return way
}

/** Urteil über einen Kondensator als Ampelfarbe. Nicht Beurteiltes ist nie grün. */
export const decapTone = (d: DecapInfo): 'ok' | 'info' | 'warn' | 'error' => !d.cap ? d.level === 'info' ? 'info' : 'error' : d.level === 'ok' ? 'ok' : d.level === 'warn' || d.level === 'error' ? d.level : 'info'

export interface FindingGroups<T> { act: T[]; note: T[]; open: T[]; fine: T[] }
/** Befunde ordnen: zu tun, Hinweise, nicht geprüft, in Ordnung. „Nicht geprüft" steht für sich und nie bei den guten Ergebnissen. */
export function groupFindings(list: Finding[]): FindingGroups<{ f: Finding; i: number }> {
  const g: FindingGroups<{ f: Finding; i: number }> = { act: [], note: [], open: [], fine: [] }
  list.forEach((f, i) => {
    const open = /nicht (geprüft|bestimmbar|bewertet)|nur nach Luftlinie geprüft/i.test(f.title)
    const k = f.severity === 'error' || f.severity === 'warn' ? 'act' : open ? 'open' : f.severity === 'ok' ? 'fine' : 'note'
    g[k].push({ f, i })
  })
  return g
}

/** Seit der Analyse wurde Kupfer, Umriss, Bestückung oder Lagenaufbau geändert: Das Ergebnis gehört zu einem älteren Stand */
export const emcStale = (then: Board, now: Board): boolean => then !== now && ((['tracks', 'vias', 'zones', 'outline', 'copperLayers', 'copperThickness', 'stackup', 'nets', 'thickness'] as const).some(k => then[k] !== now[k]) || !samePlacement(then, now))
/** Dieselben Bauteile am selben Ort und Netz. Zugeordnete 3D-Modelle und ergänzte Pinnamen zählen nicht als Änderung. */
const samePlacement = (a: Board, b: Board): boolean => a.footprints === b.footprints || a.footprints.length === b.footprints.length && a.footprints.every((f, i) => {
  const g = b.footprints[i]
  return f === g || f.ref === g.ref && f.value === g.value && f.side === g.side && !f.dnp === !g.dnp && (f.pads === g.pads || f.pads.length === g.pads.length && f.pads.every((p, k) => p === g.pads[k] || p.at.x === g.pads[k].at.x && p.at.y === g.pads[k].at.y && p.net === g.pads[k].net && p.size.x === g.pads[k].size.x && p.size.y === g.pads[k].size.y))
})
