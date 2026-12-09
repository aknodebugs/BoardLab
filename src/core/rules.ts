// Entwurfsregeln: Fertigungsprofil (was der Hersteller kann) + eigene Regeln + Netzklassen.
// Alle Maße in mm. Die DRC (drc.ts) prüft die Platine gegen diese Regeln.
import type { Board } from './model'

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
  trackWidth?: number
  viaDrill?: number; viaDia?: number
  /** Dauerstrom in A, den die Netze dieser Klasse tragen sollen (für „Strom je Leiterbahn"). */
  current?: number
  /** Farbe der Klasse im Layout, '#rrggbb' */
  color?: string
}
/** Längengruppe: Netze (Namen oder Muster mit *) sollen auf ±tol gleich lang sein; target 0/leer = längstes Netz der Gruppe. */
export interface LengthGroup { name: string; nets: string[]; tol: number; target?: number }
/** Differenzpaar: positives und negatives Netz, freier Abstand zwischen den Bahnen, erlaubter Längenunterschied. */
export interface DiffPair { name: string; p: string; n: string; gap: number; width?: number; skew: number }
export interface DesignRules {
  fab: string
  clearance: number      // Kupfer verschiedener Netze
  trackWidth: number     // schmalste erlaubte Leiterbahn
  viaDrill: number; viaDia: number
  edge: number           // Kupfer zur Platinenkante
  classes: NetClass[]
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
  /** Woher die Regeln stammen, z. B. "aus der Altium-Datei". */
  origin?: string
  /** Farbe je Netz (Netzname ohne '/', ohne Groß-/Kleinschreibung); geht der Klassenfarbe vor */
  netColors?: Record<string, string>
  /** Kupferdicke der Hülse in Vias und Durchsteck-Pads in mm (Strom je Via, Belastbarkeit, Wärme durch die Platine);
   *  fehlt sie, gilt der Wert des Fertigungsprofils (holePlating) */
  viaPlating?: number
}

/** Passendes Profil nach Lagenzahl und Kupferdicke der Platine. */
export function fabFor(board: Board): FabProfile {
  const multi = board.copperLayers.length > 2
  const outer = Math.max(board.copperThickness[board.copperLayers[0]] ?? 0.035, board.copperThickness[board.copperLayers[board.copperLayers.length - 1]] ?? 0.035)
  const oz = outer >= 0.06 ? 2 : 1
  return FAB_PROFILES.find(p => p.multilayer === multi && p.copperOz === oz)!
}
export const fabById = (id: string): FabProfile | undefined => FAB_PROFILES.find(p => p.id === id)

/** Grundregeln: neue Entwürfe bekommen bequeme Werte, eingelesene Platinen werden gegen die Fertigungsgrenze geprüft. */
export function defaultRules(board: Board): DesignRules {
  const fab = fabFor(board), own = board.source === 'boardlab'
  return {
    fab: fab.id,
    clearance: own ? Math.max(0.15, fab.space) : fab.space,
    trackWidth: own ? Math.max(0.15, fab.track) : fab.track,
    viaDrill: own ? 0.3 : fab.viaDrill, viaDia: own ? 0.6 : fab.viaDia,
    edge: fab.edge, classes: []
  }
}

/** Regeln der Platine, ergänzt um Vorgaben. Werte unter der Fertigungsgrenze bleiben stehen – die DRC meldet sie eigens. */
export function rulesOf(board: Board): DesignRules {
  const d = defaultRules(board), r = board.rules
  if (!r) return d
  return { ...d, ...r, fab: fabById(r.fab) ? r.fab : d.fab, classes: r.classes ?? [] }
}
export const fabOf = (rules: DesignRules, board: Board): FabProfile => fabById(rules.fab) ?? fabFor(board)

/** Hülsendicke in mm für Strom- und Wärmerechnung: eigene Regel, sonst der Wert des Fertigungsprofils. */
export function viaPlatingOf(board: Board, rules: DesignRules = rulesOf(board)): { mm: number; source: string } {
  if (rules.viaPlating !== undefined && rules.viaPlating > 0) return { mm: rules.viaPlating, source: 'eigene Regel' }
  const f = fabOf(rules, board)
  return { mm: f.holePlating, source: f.source === JLC_SOURCE ? HOLE_PLATING_SOURCE : f.source }
}
/** Querschnitt der Hülse in mm² (Kupferring innen an der Bohrwand: Außendurchmesser = Bohrung). */
export const barrelArea = (drill: number, plating: number) => Math.PI * Math.max(plating, drill - plating) * plating

export const pattern = (p: string) => new RegExp('^' + p.trim().replace(/^\//, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i')

/** Aufgelöste Regeln je Netz (Index wie board.nets). Die erste passende Klasse gilt. */
export interface NetRules { cls: string; inner?: number; /** Dauerstrom der Klasse in A */ current?: number; clearance: number; trackWidth: number; viaDrill: number; viaDia: number; /** Farbe im Layout: eigene Netzfarbe vor Klassenfarbe */ color?: string }
export function netRules(board: Board, rules: DesignRules = rulesOf(board)): NetRules[] {
  const compiled = rules.classes.map(c => ({ c, res: c.nets.filter(n => n.trim()).map(pattern) }))
  const own = ownColors(rules)
  return board.nets.map(name => {
    const n = name.replace(/^\//, '')
    const hit = compiled.find(k => k.res.some(re => re.test(n)))?.c
    return {
      cls: hit?.name ?? '', inner: hit?.inner, current: hit?.current,
      clearance: hit?.clearance ?? rules.clearance, trackWidth: hit?.trackWidth ?? rules.trackWidth,
      viaDrill: hit?.viaDrill ?? rules.viaDrill, viaDia: hit?.viaDia ?? rules.viaDia,
      color: (n ? own.get(n.toLowerCase()) : undefined) ?? (isNetColor(hit?.color) ? hit!.color : undefined)
    }
  })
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
  const strip = (r: DesignRules) => JSON.stringify({ ...r, netColors: undefined, classes: r.classes.map(c => ({ ...c, color: undefined })) })
  return strip(a) === strip(b)
}

/**
 * „Mit Reserve": bequeme Grundwerte (0,15 mm Bahn und Abstand, Via 0,6/0,3 mm, Kantenabstand des Herstellers).
 * Alles andere – Klassen, Farben, Netzströme, Längengruppen, Paare, Bauteilabstände – bleibt stehen.
 */
export function withReserve(board: Board, rules: DesignRules): DesignRules {
  const d = defaultRules({ ...board, source: 'boardlab' })
  return { ...rules, clearance: d.clearance, trackWidth: d.trackWidth, viaDrill: d.viaDrill, viaDia: d.viaDia, edge: d.edge, fab: rules.fab, origin: undefined }
}

/** Ein Netz wurde umbenannt: Netzfarbe und Netzstrom ziehen vom alten auf den neuen Namen um. */
export function renameNetKeys(rules: DesignRules, from: string, to: string): DesignRules {
  const f = plainNet(from).toLowerCase(), t = plainNet(to)
  if (f === t.toLowerCase()) return rules
  const move = <T,>(o: Record<string, T> | undefined): Record<string, T> | undefined => {
    if (!o) return o
    const hit = Object.keys(o).find(k => plainNet(k).toLowerCase() === f)
    if (hit === undefined) return o
    const out: Record<string, T> = {}
    for (const [k, v] of Object.entries(o)) if (k !== hit && plainNet(k).toLowerCase() !== t.toLowerCase()) out[k] = v
    out[t] = o[hit]
    return out
  }
  const netColors = move(rules.netColors), netCurrent = move(rules.netCurrent)
  return netColors === rules.netColors && netCurrent === rules.netCurrent ? rules : { ...rules, netColors, netCurrent }
}

/** Stellen, an denen die eigenen Regeln unter dem liegen, was der Hersteller fertigt. */
export function rulesBelowFab(rules: DesignRules, fab: FabProfile): string[] {
  const out: string[] = []
  const chk = (who: string, what: string, v: number | undefined, min: number) => { if (v !== undefined && v < min - 1e-9) out.push(`${who}: ${what} ${v} mm liegt unter der Fertigungsgrenze ${min} mm`) }
  const one = (who: string, r: Partial<NetClass & DesignRules>) => {
    chk(who, 'Abstand', r.clearance, fab.space); chk(who, 'Leiterbahnbreite', r.trackWidth, fab.track)
    chk(who, 'Via-Bohrung', r.viaDrill, fab.viaDrill); chk(who, 'Via-Durchmesser', r.viaDia, fab.viaDia)
  }
  one('Grundregel', rules); chk('Grundregel', 'Kantenabstand', rules.edge, fab.edge)
  for (const c of rules.classes) one(`Klasse ${c.name}`, c)
  return out
}
