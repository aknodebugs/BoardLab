// Netzübersicht: je Netz Klasse, Farbe, Pads, Leiterbahnlänge (gesamt und je Lage), Vias und Stand der Verbindung.
// Grundlage sind die Luftlinien der Regelprüfung (dieselben wie im Layout), die Längen aus lengths.ts und die
// aufgelösten Netzregeln. Nichts davon wird gespeichert – die Übersicht wird bei jeder Änderung neu berechnet.
import type { Board, Vec2 } from '../model'
import { netRules, ownNetColor, pattern, rulesOf, type DesignRules } from '../rules'
import type { Airwire } from './copper'
import { netLengths } from './lengths'

/** routed = alle Pads verbunden, open = Luftlinien offen, single = nur ein Anschluss, empty = ohne Anschluss */
export type NetState = 'routed' | 'open' | 'single' | 'empty'
export const NET_STATE_LABEL: Record<NetState, string> = { routed: 'fertig', open: 'offen', single: 'nur ein Anschluss', empty: 'ohne Anschluss' }

export interface NetRow {
  net: number
  /** Name ohne führendes '/' */
  name: string
  cls: string
  color?: string
  /** Farbe stammt vom Netz selbst oder aus der Klasse */
  colorFrom?: 'net' | 'class'
  pads: number
  /** Länge aller Leiterbahnstücke in mm (Summe aller Äste) */
  tracks: number
  byLayer: Record<string, number>
  vias: number
  /** Bahnen plus je Via die Platinendicke */
  total: number
  /** Kupferlagen mit eigener gefüllter Fläche des Netzes (Teardrops zählen nicht) */
  planes: string[]
  /** Anzahl offener Verbindungen (Luftlinien) und deren Gesamtlänge */
  open: number
  openLen: number
  /** schmalste und breiteste Bahn; NaN ohne Bahn */
  minW: number
  maxW: number
  /** KiCad-Netz eines freien Pins („unconnected-(U1-Pad9)") – gewollt ohne Verbindung */
  nc: boolean
  state: NetState
}

const plain = (n: string) => n.replace(/^\//, '')

/** Übersicht aller Netze außer Netz 0 (kein Netz). airwires: offene Verbindungen, z. B. runDrc(b).airwires. */
export function netOverview(board: Board, airwires: Airwire[], rules: DesignRules = rulesOf(board)): NetRow[] {
  const L = netLengths(board), nr = netRules(board, rules)
  const open = new Map<number, { n: number; len: number }>()
  for (const a of airwires) { const o = open.get(a.net) ?? { n: 0, len: 0 }; o.n++; o.len += Math.hypot(a.a.x - a.b.x, a.a.y - a.b.y); open.set(a.net, o) }
  const w = new Map<number, [number, number]>()
  for (const t of board.tracks) { const m = w.get(t.net); if (m) { m[0] = Math.min(m[0], t.w); m[1] = Math.max(m[1], t.w) } else w.set(t.net, [t.w, t.w]) }
  const planes = new Map<number, Set<string>>()
  for (const z of board.zones) if (!z.tear && z.filled && z.net && z.layer.endsWith('.Cu') && z.polys.length) { const s = planes.get(z.net) ?? new Set(); s.add(z.layer); planes.set(z.net, s) }
  const order = (l: string) => { const i = board.copperLayers.indexOf(l); return i < 0 ? 99 : i }
  const rows: NetRow[] = []
  board.nets.forEach((raw, net) => {
    if (!net) return
    const l = L[net], o = open.get(net), name = plain(raw) || `Netz ${net}`, r = nr[net]
    const st: NetState = l.pads === 0 ? 'empty' : l.pads === 1 ? 'single' : o && o.n > 0 ? 'open' : 'routed'
    rows.push({
      net, name, cls: r?.cls ?? '', color: r?.color, colorFrom: r?.color ? (ownNetColor(rules, raw) ? 'net' : 'class') : undefined,
      pads: l.pads, tracks: l.tracks, byLayer: l.byLayer, vias: l.vias, total: l.total,
      planes: [...(planes.get(net) ?? [])].sort((a, b) => order(a) - order(b)),
      open: o?.n ?? 0, openLen: o?.len ?? 0,
      minW: w.get(net)?.[0] ?? NaN, maxW: w.get(net)?.[1] ?? NaN,
      nc: /^unconnected-/i.test(name), state: st
    })
  })
  return rows
}

export type NetSortKey = 'name' | 'cls' | 'pads' | 'length' | 'vias' | 'state' | 'open'
const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
/** Rang für die Sortierung nach Stand: offen zuerst, dann nur ein Anschluss (frei gewollte danach), ohne Anschluss, fertig. */
const stateRank = (r: NetRow) => r.state === 'open' ? 0 : r.state === 'single' ? (r.nc ? 2 : 1) : r.state === 'empty' ? 3 : 4

/** Sortiert natürlich (N2 vor N10). Bei Gleichstand entscheidet immer der Name aufsteigend – auch bei absteigender Sortierung. */
export function sortNets(rows: NetRow[], key: NetSortKey, desc = false): NetRow[] {
  const val = (r: NetRow): number => key === 'pads' ? r.pads : key === 'length' ? r.tracks : key === 'vias' ? r.vias : key === 'open' ? r.open : 0
  const cmp = (a: NetRow, b: NetRow): number => {
    if (key === 'name') return natural(a.name, b.name)
    if (key === 'cls') return (a.cls ? 0 : 1) - (b.cls ? 0 : 1) || natural(a.cls, b.cls)
    if (key === 'state') return stateRank(a) - stateRank(b) || b.open - a.open
    return val(a) - val(b)
  }
  return [...rows].sort((a, b) => {
    const c = cmp(a, b)
    if (c) return desc ? -c : c
    return natural(a.name, b.name)
  })
}

export interface NetFilter {
  /** Teil des Namens (ohne Groß-/Kleinschreibung) oder Muster mit * */
  text?: string
  /** Klassenname; '' = ohne Klasse; null/undefined = alle */
  cls?: string | null
  state?: NetState | 'all'
}
export function filterNets(rows: NetRow[], f: NetFilter): NetRow[] {
  const t = (f.text ?? '').trim(), re = t.includes('*') ? pattern(t) : null, low = t.toLowerCase()
  const cls = f.cls == null ? null : f.cls.toLowerCase()
  return rows.filter(r =>
    (!t || (re ? re.test(r.name) : r.name.toLowerCase().includes(low))) &&
    (cls === null || r.cls.toLowerCase() === cls) &&
    (!f.state || f.state === 'all' || r.state === f.state))
}

/**
 * Klassenfilter der Netztafel: gilt nur, solange es die Klasse (genau so geschrieben) noch gibt. Nach Umbenennen oder
 * Löschen der Klasse – oder wenn gar keine Klasse mehr übrig ist – wieder null (alle Netze), statt die Tabelle leer zu halten.
 */
export function classFilter(cls: string | null, classes: readonly { name: string }[]): string | null {
  if (cls === null || !classes.length) return null
  return cls === '' || classes.some(c => c.name === cls) ? cls : null
}

/** Netzindex zu einem Namen: genau, sonst ohne '/' und ohne Groß-/Kleinschreibung; 0, wenn es das Netz nicht gibt. */
export function netIndexByName(board: Board, name: string): number {
  if (!name) return 0
  const i = board.nets.indexOf(name)
  if (i > 0) return i
  const k = plain(name).toLowerCase()
  return Math.max(0, board.nets.findIndex((n, j) => j > 0 && plain(n).toLowerCase() === k))
}

/** Umgebendes Rechteck eines Netzes aus Pad- und Via-Mitten und Bahnenden; null ohne Kupfer. */
export function netBox(board: Board, net: number): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (!net) return null
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const add = (p: Vec2) => { bb.minX = Math.min(bb.minX, p.x); bb.minY = Math.min(bb.minY, p.y); bb.maxX = Math.max(bb.maxX, p.x); bb.maxY = Math.max(bb.maxY, p.y) }
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net && p.type !== 'np_thru') add(p.at)
  for (const v of board.vias) if (v.net === net) add(v.at)
  for (const t of board.tracks) if (t.net === net) { add(t.a); add(t.b) }
  return Number.isFinite(bb.minX) ? bb : null
}

/**
 * Nur das Kupfer eines Netzes (für die Hervorhebung): seine Bahnen, Vias und Flächen, Bauteile nur mit seinen Pads.
 * Grafik, Texte und Umriss fallen weg; nets bleibt, damit die Netzindizes stimmen. Die Platine selbst bleibt unverändert.
 */
export function netOnly(board: Board, net: number): Board {
  return {
    ...board,
    graphics: [], texts: [], outline: [],
    tracks: board.tracks.filter(t => t.net === net),
    vias: board.vias.filter(v => v.net === net),
    zones: board.zones.filter(z => z.net === net),
    footprints: board.footprints.map(f => ({ ...f, pads: f.pads.filter(p => p.net === net), graphics: [], texts: [], localGraphics: [] })).filter(f => f.pads.length)
  }
}
