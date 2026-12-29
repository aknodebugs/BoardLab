// Entwurfsregeln: Fertigungsprofil (was der Hersteller kann) + eigene Regeln + Netzklassen.
// Alle Maße in mm. Die DRC (drc.ts) prüft die Platine gegen diese Regeln.
import type { Board, Pad } from './model'
import { kindOfPair } from './edit/pairKinds'
import { wild } from './wildcard'

/** Was ein Hersteller fertigen kann. Werte sind Untergrenzen, sofern nicht anders genannt. */
export interface FabProfile {
  id: string; name: string
  /** Woher die Zahlen stammen und wann sie abgelesen wurden. */
  source: string; checked: string
  multilayer: boolean; copperOz: number
  track: number; space: number
  viaDrill: number; viaDia: number; viaRing: number
  pthRing: number; pthRingGood: number
  drillMin: number; drillMax: number; npthMin: number
  holeToHoleVia: number; holeToHolePad: number
  viaToTrack: number; pthToTrack: number; npthToTrack: number
  edge: number
  maskBridge: number
  silkWidth: number; silkHeight: number; silkToPad: number
  /** schmalstes gefrästes Langloch mit und ohne Kupfer */
  slotPlated: number; slotNpth: number
  minSize: number; maxSize: [number, number]
  /** mittlere Kupferdicke der Hülse in Bohrungen (Vias, Durchsteck-Pads) in mm – für Strom und Wärme durch die Hülse */
  holePlating: number
}

/** Hülsendicke ab Werk: JLCPCB nennt „Average Hole Plating Thickness 18 μm" (jlcpcb.com/capabilities/pcb-capabilities,
 *  abgelesen 2026-12-09). Zum Vergleich IPC-6012 Mindest-Durchschnitt: Klasse 2 20 µm, Klasse 3 25 µm (Sekundärquelle
 *  jlcpcb.com/blog/ipc-6012-standards, 2026-12-09; Normtext nicht eingesehen). */
export const JLC_HOLE_PLATING = 0.018
export const HOLE_PLATING_SOURCE = 'JLCPCB „Average Hole Plating Thickness 18 μm" (jlcpcb.com/capabilities/pcb-capabilities, abgelesen 2026-12-09)'

const JLC_SOURCE = 'jlcpcb.com/capabilities/pcb-capabilities'
const JLC_CHECKED = '2026-12'
const jlc = (id: string, name: string, multilayer: boolean, copperOz: number, track: number): FabProfile => ({
  id, name, source: JLC_SOURCE, checked: JLC_CHECKED, multilayer, copperOz,
  track, space: track,
  viaDrill: 0.15, viaDia: 0.25, viaRing: 0.05,
  pthRing: copperOz >= 2 ? 0.254 : multilayer ? 0.15 : 0.18, pthRingGood: copperOz >= 2 ? 0.254 : multilayer ? 0.2 : 0.25,
  drillMin: 0.15, drillMax: 6.3, npthMin: 0.5,
  holeToHoleVia: 0.2, holeToHolePad: 0.45,
  viaToTrack: 0.2, pthToTrack: 0.28, npthToTrack: 0.2,
  edge: 0.2,
  maskBridge: copperOz >= 2 ? 0.2 : 0.1,
  silkWidth: 0.15, silkHeight: 1.0, silkToPad: 0.15,
  slotPlated: multilayer ? 0.35 : 0.5, slotNpth: 1,
  minSize: 3, maxSize: multilayer ? [663, 593] : [670, 600],
  holePlating: JLC_HOLE_PLATING
})

export const FAB_PROFILES: FabProfile[] = [
  jlc('jlc-2l-1oz', 'JLCPCB 1–2 Lagen, 1 oz', false, 1, 0.10),
  jlc('jlc-2l-2oz', 'JLCPCB 2 Lagen, 2 oz', false, 2, 0.16),
  jlc('jlc-ml-1oz', 'JLCPCB Multilayer, 1 oz', true, 1, 0.09),
  jlc('jlc-ml-2oz', 'JLCPCB Multilayer, 2 oz', true, 2, 0.15)
]

/** Netzklasse: Netze (genaue Namen oder Muster mit *) mit eigenen Regeln. Fehlende Werte = Grundregel. */
export interface NetClass {
  name: string
  nets: string[]
  clearance?: number
  /** Abstand zwischen Netzen derselben Klasse (z. B. L gegen N), wenn er von clearance abweicht. */
  inner?: number
  /** Trennstrecke: clearance gilt in der Draufsicht über alle Lagen – kein fremdes Kupfer über oder unter diesen Netzen */
  allLayers?: boolean
  trackWidth?: number
  viaDrill?: number; viaDia?: number
  /** Breite, mit der neue Bahnen verlegt werden, wenn sie über dem Minimum trackWidth liegt */
  trackStd?: number
  /** Via, mit dem neue Bahnen dieser Klasse die Lage wechseln; geprüft wird gegen viaDrill und viaDia */
  viaStd?: { d: number; drill: number }
  /** Dauerstrom in A, den die Netze dieser Klasse tragen sollen (für „Strom je Leiterbahn"). */
  current?: number
  /** Farbe der Klasse im Layout, '#rrggbb' */
  color?: string
}
/** Längengruppe: Netze (Namen oder Muster mit *) sollen auf ±tol gleich lang sein; target 0/leer = längstes Netz der Gruppe. */
export interface LengthGroup { name: string; nets: string[]; tol: number; target?: number }
/** Differenzpaar: positives und negatives Netz, freier Abstand zwischen den Bahnen, erlaubter Längenunterschied (ohne Vorgabe gilt der Richtwert SKEW_STD). */
export interface DiffPair { name: string; p: string; n: string; gap: number; /** Spalt, der nur aus einer Voreinstellung der Datei stammt; solange gap ihm gleicht, ist er keine Vorgabe */ stdGap?: number; width?: number; skew?: number; /** Schnittstelle (pairKinds), wenn der Netzname sie nicht verrät */ kind?: string }
/** Richtwert für den Längenunterschied in mm, wenn weder Datei noch Nutzer eine Grenze nennen (0,25 mm sind auf FR4 rund 1,5 bis 1,8 ps) */
export const SKEW_STD = 0.25
/** bei langsamen Bussen (CAN, RS-485): 25 mm sind rund 0,17 ns gegen Flanken von einigen ns */
export const SKEW_SLOW = 25
export const skewLimit = (p: DiffPair): number => p.skew ?? (kindOfPair(p)?.slow ? SKEW_SLOW : SKEW_STD)
export interface DesignRules {
  fab: string
  clearance: number      // Kupfer verschiedener Netze
  trackWidth: number     // schmalste erlaubte Leiterbahn
  viaDrill: number; viaDia: number
  edge: number           // Kupfer zur Platinenkante
  classes: NetClass[]
  /** Maße für neue Bahnen und Vias, wenn sie über den Untergrenzen oben liegen (viele Programme führen Minimum und
   *  Standardwert getrennt). Geprüft wird immer gegen die Untergrenzen. */
  trackStd?: number; viaStd?: { d: number; drill: number }
  /** Vorgaben der Datei, die strenger sein können als der Fertiger (siehe limitsOf): Ringbreite, Bohrung zu Bohrung, Bohrung zu Kupfer */
  viaRing?: number; holeToHole?: number; holeToCopper?: number
  /** Abstand beim Verlegen, wenn er über dem Minimum clearance liegt; das Minimum nur, wo es sonst keinen Weg gibt */
  clearanceStd?: number
  /** Abstand zu Kante und Ausschnitten beim Verlegen, wenn die Datei für Bahnen mehr verlangt als edge (EasyEDA: Flächen 0,25, Bahnen 0,3 mm) */
  edgeStd?: number
  /** Abweichender Kupferabstand an den Pads einzelner Bauteile (Bezeichner → mm), z. B. für Feinraster-Stecker. */
  partClearance?: Record<string, number>
  /** Dauerstrom je Netz in A (Netzname → A); geht der Angabe in der Netzklasse vor. */
  netCurrent?: Record<string, number>
  /** Netze, die gleich lang sein sollen (z. B. Datenbus), siehe edit/lengths.ts */
  lengthGroups?: LengthGroup[]
  /** Differenzpaare (z. B. USB D+/D−): gemeinsam verlegt, Längenunterschied begrenzt */
  diffPairs?: DiffPair[]
  /** Leiterbahnen in beliebigem Winkel zulassen (Standard: nur waagerecht, senkrecht und 45°) */
  anyAngle?: boolean
  /** Der Router darf Signale durch innere Masseebenen legen (Standard: gesperrt, siehe edit/route/planes.ts) */
  planeTracks?: boolean
  /** Woher die Regeln stammen, z. B. "aus der Altium-Datei". */
  origin?: string
  /** Farbe je Netz (Netzname ohne '/', ohne Groß-/Kleinschreibung); geht der Klassenfarbe vor */
  netColors?: Record<string, string>
  /** Kupferdicke der Hülse in Vias und Durchsteck-Pads in mm (Strom je Via, Belastbarkeit, Wärme durch die Platine);
   *  fehlt sie, gilt der Wert des Fertigungsprofils (holePlating) */
  viaPlating?: number
  /** Überspannungskategorie für Netzspannung (IEC 60664-1): 2 = Gerät mit Stecker (Vorgabe), 3 = fest angeschlossen */
  mainsOvc?: 2 | 3
}

/**
 * Grenzen, die JLCPCB nach der Lagenzahl unterscheidet (jlcpcb.com/capabilities/pcb-capabilities, abgelesen 25.12.2026):
 * einlagig „1-layer: 0.3 – 6.3 mm" Bohrung, „1-layer (NPTH only): 0.3 mm hole size / 0.5 mm via diameter", höchstens
 * 606 × 510 mm; ab 6 Lagen höchstens 656 × 586 mm.
 */
function byLayers(f: FabProfile, board: Board): FabProfile {
  const n = board.copperLayers.length
  if (f.source !== JLC_SOURCE) return f
  if (n === 1 && !f.multilayer) return { ...f, viaDrill: 0.3, viaDia: 0.5, drillMin: 0.3, maxSize: [606, 510] }
  return n >= 6 && f.multilayer ? { ...f, maxSize: [656, 586] } : f
}
/** Passendes Profil nach Lagenzahl und Kupferdicke der Platine. */
export function fabFor(board: Board): FabProfile {
  const multi = board.copperLayers.length > 2
  const outer = Math.max(board.copperThickness[board.copperLayers[0]] ?? 0.035, board.copperThickness[board.copperLayers[board.copperLayers.length - 1]] ?? 0.035)
  const oz = outer >= 0.06 ? 2 : 1
  return byLayers(FAB_PROFILES.find(p => p.multilayer === multi && p.copperOz === oz)!, board)
}
export const fabById = (id: string): FabProfile | undefined => FAB_PROFILES.find(p => p.id === id)

/** Häufigster Wert einer Liste (bei Gleichstand der zuerst gefundene) */
export function mostCommon<T>(list: Iterable<T>): T | undefined {
  const m = new Map<T, number>(); let best: T | undefined, n = 0
  for (const v of list) { const k = (m.get(v) ?? 0) + 1; m.set(v, k); if (k > n) { n = k; best = v } }
  return best
}
const USUAL = new WeakMap<object, { vias: object; res: { track: number; via: { d: number; drill: number } } }>()
/** Übliche Maße für neue Bahnen und Vias, wenn die Datei keine Regeln mitbringt: was auf der Platine am häufigsten
 *  vorkommt, sonst 0,25 mm und 0,6/0,3 mm. Die Fertigungsgrenze (0,1 mm) taugt dafür nicht. */
export function usualSizes(board: Board): { track: number; via: { d: number; drill: number } } {
  const hit = USUAL.get(board.tracks)
  if (hit?.vias === board.vias) return hit.res
  const track = mostCommon(board.tracks.filter(t => t.net > 0).map(t => t.w)) ?? 0.25
  const drill = mostCommon(board.vias.filter(v => v.net > 0).map(v => v.drill)) ?? 0.3
  const d = mostCommon(board.vias.filter(v => v.net > 0 && Math.abs(v.drill - drill) < 1e-3).map(v => v.d)) ?? 0.6
  const res = { track, via: { d, drill } }
  USUAL.set(board.tracks, { vias: board.vias, res })
  return res
}

/** Grundregeln: neue Entwürfe bekommen bequeme Werte, eingelesene Platinen werden gegen die Fertigungsgrenze geprüft. */
export function defaultRules(board: Board): DesignRules {
  const fab = fabFor(board), own = board.source === 'boardlab'
  const usual = own ? null : usualSizes(board)
  return {
    ...(usual && usual.track > fab.track ? { trackStd: usual.track } : {}),
    ...(usual && usual.via.drill >= fab.viaDrill && usual.via.d >= fab.viaDia ? { viaStd: usual.via } : {}),
    ...(usual && fab.space < 0.15 ? { clearanceStd: 0.15 } : {}),
    fab: fab.id,
    clearance: own ? Math.max(0.15, fab.space) : fab.space,
    trackWidth: own ? Math.max(0.15, fab.track) : fab.track,
    viaDrill: own ? 0.3 : fab.viaDrill, viaDia: own ? 0.6 : fab.viaDia,
    edge: fab.edge, classes: []
  }
}

/** Untergrenzen, die nur größer als 0 einen Sinn haben – 0 heißt in Dateien „nicht eingestellt" und prüfte sonst nichts mehr */
const MINIMA = ['clearance', 'trackWidth', 'viaDrill', 'viaDia'] as const
/** Regeln aus einer Datei, ergänzt um Vorgaben: Nennt sie keine Standardbreite, gelten die üblichen Maße der Platine */
export function fileRules(board: Board, given: Partial<DesignRules> & { origin: string }): DesignRules {
  const { clearanceStd, trackStd, viaStd, ...d } = defaultRules(board), r = { ...given }
  for (const k of MINIMA) if (!(r[k]! > 0)) delete r[k]
  const out: DesignRules = { ...d, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) }
  if (r.clearance === undefined && clearanceStd) out.clearanceStd = clearanceStd
  if (!r.trackStd && trackStd && trackStd > out.trackWidth) out.trackStd = trackStd
  if (!r.viaStd && viaStd && viaStd.d >= out.viaDia && viaStd.drill >= out.viaDrill) out.viaStd = viaStd
  return out
}

/** Regeln aus einer Projektdatei: Unbrauchbare Werte fallen weg (dann gelten die Vorgaben), kaputte Klassen und Paare ebenso. */
export function sanitizeRules(raw: unknown): DesignRules | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = { ...raw } as Record<string, unknown>
  const list = (v: unknown) => Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []
  const names = (v: unknown) => Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string') : []
  /** Maße, die eine Zahl größer 0 sein müssen (edge und skew dürfen auch 0 sein) */
  const sizes = (o: Record<string, unknown>, keys: string[]) => { for (const k of keys) { const v = o[k]; if (v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && (v > 0 || (v === 0 && (k === 'edge' || k === 'skew' || k === 'tol'))))) delete o[k] } return o }
  sizes(r, [...MINIMA, 'edge', 'edgeStd', 'trackStd', 'clearanceStd', 'viaPlating', 'viaRing', 'holeToHole', 'holeToCopper'])
  const via = (o: Record<string, unknown>) => { const v = o.viaStd as { d?: unknown; drill?: unknown } | undefined; if (o.viaStd !== undefined && !(v && typeof v.d === 'number' && typeof v.drill === 'number' && v.drill > 0 && v.d > v.drill && Number.isFinite(v.d))) delete o.viaStd; return o }
  via(r)
  if (r.mainsOvc !== 2 && r.mainsOvc !== 3) delete r.mainsOvc
  r.classes = list(r.classes).map(c => via(sizes({ ...c, name: typeof c.name === 'string' ? c.name : 'Klasse', nets: names(c.nets) }, ['clearance', 'inner', 'trackWidth', 'viaDrill', 'viaDia', 'trackStd', 'current'])))
  if (r.lengthGroups !== undefined) r.lengthGroups = list(r.lengthGroups).filter(g => typeof g.name === 'string').map(g => ({ tol: 1, ...sizes({ ...g, nets: names(g.nets) }, ['tol', 'target']) }))
  if (r.diffPairs !== undefined) r.diffPairs = list(r.diffPairs).filter(p => [p.name, p.p, p.n].every(v => typeof v === 'string') && typeof p.gap === 'number' && Number.isFinite(p.gap) && p.gap > 0).map(({ kind, ...p }) => sizes({ ...p, ...(typeof kind === 'string' ? { kind } : {}) }, ['width', 'skew']))
  for (const k of ['partClearance', 'netCurrent', 'netColors']) if (r[k] !== undefined) {
    const o = r[k], good = (v: unknown) => k === 'netColors' ? isNetColor(v) : typeof v === 'number' && Number.isFinite(v) && v > 0
    r[k] = o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).filter(([, v]) => good(v))) : undefined
  }
  return r as unknown as DesignRules
}

/** Regeln der Platine, ergänzt um Vorgaben. Werte unter der Fertigungsgrenze bleiben stehen – die DRC meldet sie eigens. */
export function rulesOf(board: Board): DesignRules {
  const d = defaultRules(board), r = board.rules
  if (!r) return d
  // abgeleitete Standardmaße gelten nur, solange es keine eigenen Regeln gibt
  return { ...d, trackStd: undefined, viaStd: undefined, clearanceStd: undefined, edgeStd: undefined, ...r, fab: fabById(r.fab) ? r.fab : d.fab, classes: r.classes ?? [] }
}
/** Platine mit den Regeln fürs Verlegen: Standardabstand statt Minimum (Netzklassen behalten ihren eigenen Abstand). */
export function forRouting(board: Board): Board {
  const r = rulesOf(board), clearance = Math.max(r.clearance, r.clearanceStd ?? 0), edge = Math.max(r.edge, r.edgeStd ?? 0)
  return clearance > r.clearance + 1e-9 || edge > r.edge + 1e-9 ? { ...board, rules: { ...r, clearance, edge } } : board
}
/** Lötstoppsteg bei schwarzem und weißem Lack, 1 oz: JLCPCB nennt 0,13 statt 0,10 mm (jlcpcb.com/capabilities/pcb-capabilities, abgelesen 25.12.2026) */
const DARK_BRIDGE = 0.13
export const fabOf = (rules: DesignRules, board: Board): FabProfile => {
  const f = byLayers(fabById(rules.fab) ?? fabFor(board), board)
  return /^(black|white)$/i.test(board.look?.mask ?? '') && f.maskBridge < DARK_BRIDGE ? { ...f, maskBridge: DARK_BRIDGE } : f
}
/** Grenzen für Prüfung und neues Kupfer: die des Fertigers, wo die Datei mehr verlangt, deren Wert */
export function limitsOf(rules: DesignRules, board: Board): FabProfile {
  const f = fabOf(rules, board), hh = rules.holeToHole ?? 0, hc = rules.holeToCopper ?? 0, up = Math.max
  if (!rules.viaRing && !hh && !hc) return f
  return { ...f, viaRing: up(f.viaRing, rules.viaRing ?? 0), holeToHoleVia: up(f.holeToHoleVia, hh), holeToHolePad: up(f.holeToHolePad, hh), viaToTrack: up(f.viaToTrack, hc), pthToTrack: up(f.pthToTrack, hc), npthToTrack: up(f.npthToTrack, hc) }
}

/** Hülsendicke in mm für Strom- und Wärmerechnung: eigene Regel, sonst der Wert des Fertigungsprofils. */
export function viaPlatingOf(board: Board, rules: DesignRules = rulesOf(board)): { mm: number; source: string } {
  if (rules.viaPlating !== undefined && rules.viaPlating > 0) return { mm: rules.viaPlating, source: 'eigene Regel' }
  const f = fabOf(rules, board)
  return { mm: f.holePlating, source: f.source === JLC_SOURCE ? HOLE_PLATING_SOURCE : f.source }
}
/** Querschnitt der Hülse in mm²: fertiges Loch, Kupferwand außen herum, π·(d + t)·t wie barrelCopper (current/barrel.ts, dort die Quellen) */
export const barrelArea = (drill: number, plating: number) => drill > 0 && plating > 0 ? Math.PI * (drill + plating) * plating : 0

export const pattern = (p: string) => wild(p.trim().replace(/^\//, ''))

/** Aufgelöste Regeln je Netz (Index wie board.nets). Die erste passende Klasse gilt. */
export interface NetRules { cls: string; inner?: number; /** Abstand gilt über alle Lagen (Trennstrecke) */ allLayers?: boolean; /** Dauerstrom der Klasse in A */ current?: number; clearance: number; trackWidth: number; viaDrill: number; viaDia: number; /** Breite und Via für neue Bahnen (nie unter dem Minimum) */ width: number; via: { d: number; drill: number }; /** Farbe im Layout: eigene Netzfarbe vor Klassenfarbe */ color?: string; /** Partnernetz im Differenzpaar und der Abstand der beiden Bahnen */ pair?: { net: number; gap: number } }
/** Verlangter Abstand zwischen zwei Netzen: innerhalb einer Klasse deren eigener Wert (`inner`), sonst der größere der beiden;
 *  die Bahnen eines Differenzpaars dürfen so eng liegen, wie das Paar es vorgibt. `std` gilt für unbekannte Netze. */
export function pairClearance(nr: (Pick<NetRules, 'cls' | 'inner' | 'clearance' | 'pair'> | undefined)[], a: number, b: number, std: number): number {
  const ra = nr[a], rb = nr[b]
  const need = ra?.cls && ra.cls === rb?.cls && ra.inner !== undefined ? ra.inner : Math.max(ra?.clearance ?? std, rb?.clearance ?? std)
  const gap = ra?.pair?.net === b ? ra.pair.gap : rb?.pair?.net === a ? rb.pair.gap : Infinity
  return Math.min(need, gap)
}
/** Abstand in der Draufsicht, den zwei Netze auf verschiedenen Lagen halten müssen (Trennstrecke); 0 = keine Vorgabe */
export function crossClearance(nr: (Pick<NetRules, 'cls' | 'allLayers' | 'clearance'> | undefined)[], a: number, b: number): number {
  const ra = nr[a], rb = nr[b]
  if (a === b || !(ra?.allLayers || rb?.allLayers) || (ra?.cls && ra.cls === rb?.cls)) return 0
  return Math.max(ra?.allLayers ? ra.clearance : 0, rb?.allLayers ? rb.clearance : 0)
}
/** Verlangter Abstand an einem Pad; need: der zwischen den beiden Netzen. Bauteile dürfen enger sein (partClearance), Pads
 *  mehr verlangen oder ihren eigenen Wert an die Stelle der Netzregel setzen (clearanceOnly). */
export function padClearance(rules: DesignRules, need: number, ref: string, p: Pick<Pad, 'clearance' | 'clearanceOnly'>): number {
  if (p.clearanceOnly && p.clearance) return p.clearance
  return Math.max(Math.min(need, rules.partClearance?.[ref] ?? Infinity), p.clearance ?? 0)
}
export function netRules(board: Board, rules: DesignRules = rulesOf(board)): NetRules[] {
  const compiled = rules.classes.map(c => ({ c, res: c.nets.filter(n => n.trim()).map(pattern) }))
  const own = ownColors(rules)
  const out = board.nets.map((name): NetRules => {
    const n = name.replace(/^\//, '')
    const hit = compiled.find(k => k.res.some(re => re.test(n)))?.c
    const trackWidth = hit?.trackWidth ?? rules.trackWidth, viaDrill = hit?.viaDrill ?? rules.viaDrill, viaDia = hit?.viaDia ?? rules.viaDia
    return {
      cls: hit?.name ?? '', inner: hit?.inner, ...(hit?.allLayers ? { allLayers: true } : {}), current: hit?.current,
      clearance: hit?.clearance ?? rules.clearance, trackWidth, viaDrill, viaDia,
      // eigene Breite der Klasse geht dem Standardwert der Platine vor
      width: Math.max(trackWidth, hit?.trackStd ?? (hit?.trackWidth !== undefined ? 0 : rules.trackStd ?? 0)),
      via: (std => std ? { d: Math.max(viaDia, std.d), drill: Math.max(viaDrill, std.drill) } : { d: viaDia, drill: viaDrill })(hit?.viaStd ?? (hit?.viaDrill !== undefined || hit?.viaDia !== undefined ? undefined : rules.viaStd)),
      color: (n ? own.get(n.toLowerCase()) : undefined) ?? (isNetColor(hit?.color) ? hit!.color : undefined)
    }
  })
  if (rules.diffPairs?.length) {
    const at = new Map(board.nets.map((n, i) => [plainNet(n).toLowerCase(), i] as const).filter(([n, i]) => i > 0 && n))
    for (const d of rules.diffPairs) {
      const p = at.get(plainNet(d.p).toLowerCase()), n = at.get(plainNet(d.n).toLowerCase())
      if (p && n && p !== n && d.gap > 0) { out[p].pair = { net: n, gap: d.gap }; out[n].pair = { net: p, gap: d.gap } }
      // Breite des Paars gilt auch für seine Stücke außerhalb des Paars, solange keine Netzklasse eine nennt
      if (p && n && p !== n && d.width && d.width > 0) for (const x of [p, n]) { const c = compiled.find(k => k.c.name === out[x].cls)?.c; if (c?.trackWidth === undefined && c?.trackStd === undefined) out[x].width = Math.max(out[x].trackWidth, d.width) }
    }
  }
  return out
}

// ---------- Netzfarben (nur Anzeige im Layout, ändern keine Fertigungsdaten) ----------

const plainNet = (n: string) => n.replace(/^\//, '')
/** Gültige Farbe: genau '#rrggbb'. Andere Werte (etwa aus einer von Hand bearbeiteten Datei) zählen nicht. */
export const isNetColor = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)
/** Zwölf Farben, die sich von den Lagenfarben (rot, blau, grün, orange, türkis, lila, pink) und den Markierungen
 *  (gelb, rot, weiß, Gold der Durchsteckpads, Grau der Vias) abheben. Die gut unterscheidbaren zuerst. */
export const NET_PALETTE: readonly string[] = ['#00c2ff', '#ff7eb6', '#9be15d', '#b392f0', '#ff9b71', '#5eead4', '#e879f9', '#e8c37a', '#7c83ff', '#d4e157', '#c08457', '#f4a3a3']
export const NET_PALETTE_NAMES: readonly string[] = ['Cyan', 'Rosa', 'Hellgrün', 'Flieder', 'Lachs', 'Mint', 'Magenta', 'Sand', 'Indigo', 'Gelbgrün', 'Braun', 'Altrosa']
/** Eigene Netzfarben (Schlüssel ohne '/', klein geschrieben), nur gültige Werte. */
function ownColors(rules: DesignRules): Map<string, string> {
  return new Map(Object.entries(rules.netColors ?? {}).filter(([, v]) => isNetColor(v)).map(([k, v]) => [plainNet(k).toLowerCase(), v]))
}
/** Eigene Farbe eines Netzes (ohne die der Klasse), falls gesetzt. */
export const ownNetColor = (rules: DesignRules, name: string): string | undefined => ownColors(rules).get(plainNet(name).toLowerCase())

/** Farbe eines Netzes setzen; undefined löscht sie (dann gilt wieder die Klassenfarbe). Schlüssel ohne '/'. */
export function setNetColor(rules: DesignRules, name: string, color: string | undefined): DesignRules {
  const nc = { ...(rules.netColors ?? {}) }, key = plainNet(name)
  for (const k of Object.keys(nc)) if (plainNet(k).toLowerCase() === key.toLowerCase()) delete nc[k]
  if (color && isNetColor(color)) nc[key] = color.toLowerCase()
  return { ...rules, netColors: Object.keys(nc).length ? nc : undefined }
}

/** Nächste freie Palettenfarbe: die erste, die weder eine Klasse noch ein Netz trägt; sind alle vergeben, reihum. */
export function nextColor(rules: DesignRules): string {
  const used = [...rules.classes.map(c => c.color), ...Object.values(rules.netColors ?? {})].filter(isNetColor).map(c => c.toLowerCase())
  return NET_PALETTE.find(c => !used.includes(c)) ?? NET_PALETTE[used.length % NET_PALETTE.length]
}

/** Klassen ohne Farbe bekommen der Reihe nach die nächste freie Palettenfarbe. */
export function colorClasses(rules: DesignRules): DesignRules {
  let r = rules
  for (let i = 0; i < r.classes.length; i++) {
    if (isNetColor(r.classes[i].color)) continue
    const color = nextColor(r)
    r = { ...r, classes: r.classes.map((c, k) => k === i ? { ...c, color } : c) }
  }
  return r
}

/** Unterscheiden sich zwei Regelstände nur in den Farben? (Dann bleiben Rechenergebnisse gültig.) */
export function colorsOnly(a: DesignRules, b: DesignRules): boolean {
  // Felder sortiert: Eine geladene und eine bearbeitete Fassung können dieselben Werte in anderer Reihenfolge tragen
  const sorted = (_: string, v: unknown) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x < y ? -1 : 1)) : v
  const strip = (r: DesignRules) => JSON.stringify({ ...r, netColors: undefined, classes: r.classes.map(c => ({ ...c, color: undefined })) }, sorted)
  return strip(a) === strip(b)
}

/**
 * „Mit Reserve": bequeme Grundwerte (0,15 mm Bahn und Abstand, Via 0,6/0,3 mm, Kantenabstand des Herstellers).
 * Alles andere – Klassen, Farben, Netzströme, Längengruppen, Paare, Bauteilabstände – bleibt stehen.
 */
export function withReserve(board: Board, rules: DesignRules): DesignRules {
  const d = defaultRules({ ...board, source: 'boardlab' })
  return { ...rules, clearance: d.clearance, trackWidth: d.trackWidth, viaDrill: d.viaDrill, viaDia: d.viaDia, edge: d.edge, fab: rules.fab, trackStd: undefined, viaStd: undefined, clearanceStd: undefined, edgeStd: undefined, viaRing: undefined, holeToHole: undefined, holeToCopper: undefined, origin: undefined }
}

/** Netzklassen, deren genau genannte Netze es auf der Platine nicht gibt (Tippfehler, umbenannt): Ihre Regel wirkt still
 *  nicht. Muster mit * dürfen ins Leere laufen, sie gelten oft für künftige Netze. */
export function classesWithoutNet(board: Board, rules: DesignRules): { cls: string; nets: string[]; all: boolean }[] {
  const names = board.nets.slice(1).map(n => n.replace(/^\//, ''))
  return rules.classes.flatMap(c => {
    const list = c.nets.filter(n => n.trim()), nets = list.filter(n => !n.includes('*') && !names.some(x => pattern(n).test(x)))
    return nets.length ? [{ cls: c.name, nets, all: nets.length === list.length }] : []
  })
}

/** Stellen, an denen die eigenen Regeln unter dem liegen, was der Hersteller fertigt. */
export function rulesBelowFab(rules: DesignRules, fab: FabProfile): string[] {
  const out: string[] = [], mm = (v: number) => String(Math.round(v * 1e4) / 1e4).replace('.', ',') + ' mm'
  const chk = (who: string, what: string, v: number | undefined, min: number) => { if (v !== undefined && v < min - 1e-9) out.push(`${who}: ${what} ${mm(v)} liegt unter der Fertigungsgrenze ${mm(min)}`) }
  const one = (who: string, r: Partial<NetClass & DesignRules>) => {
    chk(who, 'Abstand', r.clearance, fab.space); chk(who, 'Leiterbahnbreite', r.trackWidth, fab.track)
    chk(who, 'Via-Bohrung', r.viaDrill, fab.viaDrill); chk(who, 'Via-Durchmesser', r.viaDia, fab.viaDia)
    // Damit wird neu verlegt. Ringbreite und Abstände der Bohrungen fehlen hier mit Absicht: Dort gilt immer mindestens die Fertigergrenze (limitsOf)
    if (r.trackStd !== r.trackWidth) chk(who, 'Breite für neue Bahnen', r.trackStd, fab.track)
    if (r.viaStd?.drill !== r.viaDrill) chk(who, 'Bohrung für neue Vias', r.viaStd?.drill, fab.viaDrill)
    if (r.viaStd?.d !== r.viaDia) chk(who, 'Durchmesser für neue Vias', r.viaStd?.d, fab.viaDia)
  }
  one('Grundregel', rules); chk('Grundregel', 'Kantenabstand', rules.edge, fab.edge)
  for (const c of rules.classes) { one(`Klasse ${c.name}`, c); chk(`Klasse ${c.name}`, 'Abstand innerhalb der Klasse', c.inner, fab.space) }
  for (const p of rules.diffPairs ?? []) { chk(`Differenzpaar ${p.name}`, 'Abstand', p.gap, fab.space); chk(`Differenzpaar ${p.name}`, 'Leiterbahnbreite', p.width, fab.track) }
  for (const [ref, v] of Object.entries(rules.partClearance ?? {})) chk(`Bauteil ${ref}`, 'Abstand', v, fab.space)
  return out
}
