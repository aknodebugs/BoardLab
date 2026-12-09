// Prüfungen auf Board-Ebene: Fertigbarkeit (JLCPCB-Richtwerte), Stromtragfähigkeit, Datenqualität.
import type { Board, Vec2 } from './model'
import { dist, arcPoints } from './geom'
import { runDrc, drcSummary, type DrcResult } from './drc'

export type Severity = 'error' | 'warn' | 'info' | 'ok'
export interface Finding {
  severity: Severity
  category: 'Fertigung' | 'Strom' | 'Thermik' | 'Daten' | 'Bauteile' | 'EMV' | 'Sicherheit' | 'Schaltung'
  title: string
  detail: string
  at?: Vec2
  refs?: string[]
  /** Woher die Regel oder der Grenzwert stammt (Norm, Spezifikation, Datenblatt). */
  source?: string
  /** Sammelzeile einer Art der Regelprüfung (DrcKind): freigegeben wird über die einzelnen Verstöße */
  drc?: string
}
export interface NetStat { net: number; name: string; minWidth: number; length: number; vias: number; pads: number; maxCurrent: number; power: boolean }

/** IPC-2221: zulässiger Dauerstrom für gegebene Erwärmung. w, t in mm. */
export function ipc2221Current(w: number, t: number, dT = 10, outer = true): number {
  const areaMil2 = (w / 0.0254) * (t / 0.0254)
  return (outer ? 0.048 : 0.024) * Math.pow(dT, 0.44) * Math.pow(areaMil2, 0.725)
}
/** Benötigte Leiterbahnbreite (mm) für Strom I. */
export function ipc2221Width(I: number, t: number, dT = 10, outer = true): number {
  const areaMil2 = Math.pow(I / ((outer ? 0.048 : 0.024) * Math.pow(dT, 0.44)), 1 / 0.725)
  return areaMil2 / (t / 0.0254) * 0.0254
}

const POWER_RE = /^(\+?\d+V\d*|\+?\d+\.\d+V|V(CC|DD|IN|BUS|BAT|SYS|MOT|M|PP|OUT|S)\w*|GND\w*|[AD]GND|PGND|VSS\w*|PWR\w*|\+BATT?|BAT[+-]?|HV\w*|\+\w+)$/i

export function netStats(board: Board): NetStat[] {
  const stats: NetStat[] = board.nets.map((name, net) => ({ net, name, minWidth: Infinity, length: 0, vias: 0, pads: 0, maxCurrent: 0, power: POWER_RE.test(name.replace(/^\//, '')) }))
  const minT: number[] = board.nets.map(() => 0.035)
  const minOuter: boolean[] = board.nets.map(() => true)
  for (const t of board.tracks) {
    const s = stats[t.net]; if (!s || !t.net) continue
    const len = t.m ? arcPoints(t.a, t.m, t.b, 0.3).reduce((acc, p, i, a) => i ? acc + dist(a[i - 1], p) : 0, 0) : dist(t.a, t.b)
    s.length += len
    if (t.w < s.minWidth) { s.minWidth = t.w; minT[t.net] = board.copperThickness[t.layer] ?? 0.035; minOuter[t.net] = t.layer === 'F.Cu' || t.layer === 'B.Cu' }
  }
  for (const v of board.vias) if (stats[v.net]) stats[v.net].vias++
  for (const f of board.footprints) for (const p of f.pads) if (stats[p.net]) stats[p.net].pads++
  for (const s of stats) if (Number.isFinite(s.minWidth)) s.maxCurrent = ipc2221Current(s.minWidth, minT[s.net], 10, minOuter[s.net])
  return stats.filter(s => s.net > 0)
}

export function runChecks(board: Board, drcResult?: DrcResult): Finding[] {
  const out: Finding[] = []
  for (const w of board.warnings) out.push({ severity: 'warn', category: 'Daten', title: 'Import-Hinweis', detail: w })

  // --- Regelprüfung (DRC): je Art eine Zeile, die Einzelstellen stehen im Reiter Layout ---
  const drc = drcResult ?? runDrc(board)
  for (const s of drcSummary(drc)) {
    const all = drc.violations.filter(v => v.kind === s.kind), first = all[0], n = all.length
    out.push({ severity: s.errors ? 'error' : 'warn', category: 'Fertigung', title: n === 1 ? s.label : s.label + ': ' + n + ' Stellen', detail: first.text + (n > 1 ? ' – und ' + (n - 1) + ' weitere. Alle Stellen zeigt der Reiter Layout unter „Regelprüfung".' : ''), at: first.at, drc: s.kind })
  }
  if (!drc.violations.length) out.push({ severity: 'ok', category: 'Fertigung', title: 'Regelprüfung ohne Befund', detail: 'Abstände, Breiten, Bohrungen, Restringe, Kanten, Lötstopp und Bestückungsdruck liegen innerhalb von ' + drc.fab.name + ' (Werte von ' + drc.fab.source + ', abgelesen ' + drc.fab.checked + ').' })

  // --- Platinengröße ---
  const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY
  if (w > 100 || h > 100) out.push({ severity: 'info', category: 'Fertigung', title: `Platine ${w.toFixed(1)} × ${h.toFixed(1)} mm`, detail: 'Größer als 100 × 100 mm – der günstige Prototypenpreis bei JLCPCB entfällt.' })

  // --- Stromtragfähigkeit der Versorgungsnetze ---
  for (const s of netStats(board)) {
    if (!s.power || !Number.isFinite(s.minWidth)) continue
    if (s.minWidth < 0.3) out.push({ severity: 'warn', category: 'Strom', title: `Versorgungsnetz ${s.name}: Engstelle ${s.minWidth} mm`, detail: `Die schmalste Leiterbahn trägt dauerhaft nur ca. ${s.maxCurrent.toFixed(2)} A (IPC-2221, +10 °C). Prüfen, ob das zum Laststrom passt.` })
  }

  // --- Bauteildaten ---
  const dup = new Map<string, number>()
  for (const f of board.footprints) if (f.ref && !f.ref.includes('*')) dup.set(f.ref, (dup.get(f.ref) ?? 0) + 1)
  const dups = [...dup].filter(([, c]) => c > 1).map(([r]) => r)
  if (dups.length) out.push({ severity: 'error', category: 'Daten', title: 'Doppelte Bauteilbezeichner', detail: dups.slice(0, 12).join(', '), refs: dups })
  const noNet = board.footprints.filter(f => f.pads.length >= 2 && f.pads.every(p => !p.net) && f.pads.some(p => p.type !== 'np_thru'))
  if (noNet.length) out.push({ severity: 'warn', category: 'Daten', title: `${noNet.length} Bauteil(e) ohne Netzanschluss`, detail: noNet.slice(0, 12).map(f => f.ref || '?').join(', '), refs: noNet.map(f => f.ref) })
  const dnp = board.footprints.filter(f => f.dnp)
  if (dnp.length) out.push({ severity: 'info', category: 'Daten', title: `${dnp.length} Bauteil(e) als „nicht bestücken" markiert`, detail: dnp.map(f => f.ref).join(', '), refs: dnp.map(f => f.ref) })

  return out
}
