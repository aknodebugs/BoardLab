// Schaltplan: Modell, Bearbeitungsfunktionen und Netzliste.
// Einheiten: Millimeter, Raster 1,27 mm (50 mil, wie in den KiCad-Symbolen). Blattkoordinaten: x nach rechts, y nach unten.
// Symbole aus der Bibliothek sind mit y nach oben gezeichnet – toSheet rechnet um.
// Alle Bearbeitungsfunktionen sind rein: Sie geben einen neuen Schaltplan zurück.
import { ercCheck } from './erc'
import type { Vec2 } from '../model'
import { isEarthName, netRole } from '../netNames'
import { isGnd } from './powerNames'
import { distToSegment } from '../geom'
import type { LibSymbol, SymPin } from '../library/kicadLib'
import { LCSC_KEY, MAN_KEY, MPN_KEY } from '../export/jlc'

export const SCH_GRID = 1.27

export interface SchSymbol {
  def: string                 // Schlüssel in Schematic.defs, z. B. „Device:R"
  ref: string; value: string
  footprint: string           // „Bibliothek:Name" oder leer
  at: Vec2; rot: number; mirror: boolean
  unit: number                // Teil eines mehrteiligen Bauteils (1 = A)
  /** Zusatzangaben, die mit auf die Platine gehen (z. B. LCSC-Nummer). */
  props?: Record<string, string>
  /** nicht bestücken – bleibt in Schaltplan und Platine, fehlt in BOM/CPL. Fehlt das Feld, wird bestückt. */
  dnp?: boolean
  /** Vorgeschlagene Lage auf der Platine innerhalb einer Gruppe (Schaltungsbaustein): mm relativ zum Gruppenursprung. */
  place?: SchPlace
}
export interface SchPlace { group: string; x: number; y: number; rot: number }
export interface SchWire { a: Vec2; b: Vec2 }
export interface SchLabel { at: Vec2; text: string }
export interface Schematic {
  /** Symbolzeichnungen, je Typ einmal – so ist die Projektdatei ohne Bibliothek lesbar. */
  defs: Record<string, LibSymbol>
  symbols: SchSymbol[]
  wires: SchWire[]
  labels: SchLabel[]
  /** „Nicht angeschlossen"-Marken auf Pins. */
  nc: Vec2[]
  /** Blätter eines importierten mehrseitigen Schaltplans, nebeneinander gelegt (nur Anzeige: Rahmen und Name). */
  sheets?: SchSheet[]
  /** Freie Texte aus dem Import (nur Anzeige, verbinden nichts). */
  notes?: SchNote[]
  /** Bauformen aus der importierten Projektdatei (z. B. „EasyEDA:C0805"), die in keiner Bibliothek stehen – „Auf die Platine" nimmt sie von hier. */
  footprints?: Record<string, import('../model').Footprint>
}
export interface SchSheet { name: string; x0: number; y0: number; x1: number; y1: number }
export interface SchNote { at: Vec2; text: string; size: number }
export const emptySchematic = (): Schematic => ({ defs: {}, symbols: [], wires: [], labels: [], nc: [] })

export type SchPick = { k: 'sym' | 'wire' | 'label' | 'nc'; i: number }
export const sameSchPick = (a: SchPick, b: SchPick) => a.k === b.k && a.i === b.i

const r2 = (v: number) => Math.round(v * 100) / 100
const key = (p: Vec2) => Math.round(p.x * 100) + ':' + Math.round(p.y * 100)
const same = (a: Vec2, b: Vec2) => key(a) === key(b)
export const snapGrid = (p: Vec2, g = SCH_GRID): Vec2 => ({ x: r2(Math.round(p.x / g) * g), y: r2(Math.round(p.y / g) * g) })

/** Punkt aus der Symbolzeichnung (y nach oben) auf das Blatt. Drehung in 90°-Schritten gegen den Uhrzeigersinn. */
export function toSheet(s: { at: Vec2; rot: number; mirror: boolean }, p: Vec2): Vec2 {
  let x = s.mirror ? -p.x : p.x, y = -p.y
  for (let k = ((Math.round(s.rot / 90) % 4) + 4) % 4; k > 0; k--) { const t = x; x = y; y = -t }
  return { x: r2(s.at.x + x), y: r2(s.at.y + y) }
}
/** Ende des Pin-Strichs am Symbolkörper (in Symbolkoordinaten). */
export function pinEnd(p: SymPin): Vec2 {
  const a = p.rot * Math.PI / 180
  return { x: p.at.x + Math.round(Math.cos(a)) * p.len, y: p.at.y + Math.round(Math.sin(a)) * p.len }
}
export const isPowerDef = (d: LibSymbol | undefined) => !!d && (d.props.Reference ?? '').startsWith('#')
export const unitPins = (d: LibSymbol, unit: number) => d.pins.filter(p => p.unit === 0 || p.unit === unit)
export const unitShapes = (d: LibSymbol, unit: number) => d.shapes.filter(p => p.unit === 0 || p.unit === unit)
export const unitName = (u: number) => String.fromCharCode(64 + Math.max(1, Math.min(26, u)))

// ---------- Versorgungssymbole (eingebaut, unabhängig von der Bibliothek) ----------

/** Massezeichen: dieselbe Namensregel wie Prüfung und Rechnung (netNames.ts), dazu Schutzleiter */
const isGround = (name: string) => isGnd(name) || isEarthName(name) || /^(VSS|Earth)/i.test(name)
export const powerKey = (name: string) => isGround(name) ? 'power:GND' : 'power:VCC'
/** Masse-Symbol bzw. Versorgungspfeil. Der Netzname steht im Wert des platzierten Symbols. */
export function powerDef(name: string): LibSymbol {
  const pin: SymPin = { num: '1', name: 'PWR', type: 'power_in', at: { x: 0, y: 0 }, rot: 90, len: 0, unit: 0, hidden: true }
  const line = (a: [number, number], b: [number, number]) => ({ unit: 0, t: 'poly' as const, pts: [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }], fill: 'none' })
  const shapes = isGround(name)
    ? [line([0, 0], [0, -1.27]), line([-1.27, -1.27], [1.27, -1.27]), line([-0.76, -1.78], [0.76, -1.78]), line([-0.25, -2.29], [0.25, -2.29])]
    : [line([0, 0], [0, 1.9]), line([-1.0, 1.9], [1.0, 1.9])]
  return { name: isGround(name) ? 'GND' : 'VCC', extends: '', props: { Reference: '#PWR', Value: name }, pins: [pin], shapes, units: 1 }
}

// ---------- Bearbeiten ----------

/** Nächster freier Bezeichner im Schaltplan, z. B. „R" → „R3". taken: weitere belegte Bezeichner (Bauteile nur auf der Platine). */
export function nextSchRef(s: Schematic, prefix: string, taken?: Iterable<string>): string {
  const pre = prefix.replace(/[?\d]+$/, '') || 'U'
  let max = 0
  for (const ref of [...s.symbols.map(y => y.ref), ...(taken ?? [])]) if (ref.startsWith(pre)) { const n = ref.slice(pre.length); if (/^\d+$/.test(n)) max = Math.max(max, +n) }
  return pre + (max + 1)
}
/** Setzt ein Symbol. id = „Bibliothek:Name"; bei mehrteiligen Bauteilen ist unit das Teil und ref der gemeinsame Bezeichner. */
export function addSymbol(s: Schematic, id: string, def: LibSymbol, at: Vec2, o: { rot?: number; mirror?: boolean; footprint?: string; unit?: number; ref?: string; value?: string; taken?: Iterable<string> } = {}): Schematic {
  const power = isPowerDef(def)
  const sym: SchSymbol = {
    def: id, ref: o.ref ?? nextSchRef(s, def.props.Reference || 'U', o.taken), value: o.value ?? (def.props.Value || def.name),
    footprint: power ? '' : o.footprint ?? def.props.Footprint ?? '', at: snapGrid(at), rot: o.rot ?? 0, mirror: !!o.mirror, unit: o.unit ?? 1
  }
  return { ...s, defs: s.defs[id] ? s.defs : { ...s.defs, [id]: def }, symbols: [...s.symbols, sym] }
}
export function addPower(s: Schematic, name: string, at: Vec2, rot = 0): Schematic {
  const n = name.trim()
  return n ? addSymbol(s, powerKey(n), powerDef(n), at, { rot, value: n }) : s
}
export const symbolPins = (s: Schematic, y: SchSymbol): { pin: SymPin; at: Vec2 }[] => {
  const d = s.defs[y.def]
  return d ? unitPins(d, y.unit).map(pin => ({ pin, at: toSheet(y, pin.at) })) : []
}
/** Umriss eines platzierten Symbols auf dem Blatt: [x0, y0, x1, y1]. */
export function symbolBox(s: Schematic, y: SchSymbol): [number, number, number, number] {
  const d = s.defs[y.def]
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const grow = (p: Vec2, m = 0) => { const q = toSheet(y, p); x0 = Math.min(x0, q.x - m); x1 = Math.max(x1, q.x + m); y0 = Math.min(y0, q.y - m); y1 = Math.max(y1, q.y + m) }
  if (d) {
    for (const sh of unitShapes(d, y.unit)) { if (sh.t === 'rect') { grow(sh.a); grow(sh.b) } else if (sh.t === 'poly') sh.pts.forEach(p => grow(p)); else if (sh.t === 'circle') grow(sh.c, sh.r); else grow(sh.at, 0.8) }
    for (const p of unitPins(d, y.unit)) { grow(p.at); grow(pinEnd(p)) }
  }
  if (!Number.isFinite(x0)) return [y.at.x - 2, y.at.y - 2, y.at.x + 2, y.at.y + 2]
  const m = 0.6
  return [x0 - m, y0 - m, x1 + m, y1 + m]
}

/** Verschiebt die gewählten Elemente. Drahtenden, die an Pins verschobener Symbole hängen, gehen mit. */
export function moveItems(s: Schematic, picks: SchPick[], d: Vec2): Schematic {
  if (!picks.length || (!d.x && !d.y)) return s
  const has = (k: SchPick['k']) => new Set(picks.filter(p => p.k === k).map(p => p.i))
  const sy = has('sym'), wi = has('wire'), la = has('label'), nc = has('nc')
  const mv = (p: Vec2): Vec2 => ({ x: r2(p.x + d.x), y: r2(p.y + d.y) })
  const pinPts = new Set<string>()
  for (const i of sy) for (const p of symbolPins(s, s.symbols[i])) pinPts.add(key(p.at))
  // Versorgungssymbole, die direkt an einem verschobenen Pin sitzen, gehören dazu
  s.symbols.forEach((y, i) => { if (!sy.has(i) && isPowerDef(s.defs[y.def]) && pinPts.has(key(y.at))) sy.add(i) })
  return {
    ...s,
    symbols: s.symbols.map((y, i) => sy.has(i) ? { ...y, at: mv(y.at) } : y),
    wires: s.wires.map((w, i) => wi.has(i) ? { a: mv(w.a), b: mv(w.b) } : { a: pinPts.has(key(w.a)) ? mv(w.a) : w.a, b: pinPts.has(key(w.b)) ? mv(w.b) : w.b }),
    labels: s.labels.map((l, i) => la.has(i) || pinPts.has(key(l.at)) ? { ...l, at: mv(l.at) } : l),
    nc: s.nc.map((p, i) => nc.has(i) || pinPts.has(key(p)) ? mv(p) : p)
  }
}
export const patchSymbol = (s: Schematic, i: number, patch: Partial<SchSymbol>): Schematic =>
  s.symbols[i] ? { ...s, symbols: s.symbols.map((y, k) => k === i ? { ...y, ...patch } : y) } : s
export const rotateSymbol = (s: Schematic, i: number, deg = 90) => s.symbols[i] ? patchSymbol(s, i, { rot: (((s.symbols[i].rot + deg) % 360) + 360) % 360 }) : s
export const mirrorSymbol = (s: Schematic, i: number) => s.symbols[i] ? patchSymbol(s, i, { mirror: !s.symbols[i].mirror }) : s
/** Bezeichner ändern; alle Teile desselben Bauteils (gleicher alter Bezeichner, gleicher Typ) gehen mit. */
export function renameSymbol(s: Schematic, i: number, ref: string): Schematic {
  const y = s.symbols[i], n = ref.trim()
  if (!y || !n || n === y.ref) return s
  return { ...s, symbols: s.symbols.map(o => o.ref === y.ref && o.def === y.def ? { ...o, ref: n } : o) }
}
export function removeSchItems(s: Schematic, picks: SchPick[]): Schematic {
  if (!picks.length) return s
  const has = (k: SchPick['k']) => new Set(picks.filter(p => p.k === k).map(p => p.i))
  const sy = has('sym'), wi = has('wire'), la = has('label'), nc = has('nc')
  const symbols = s.symbols.filter((_, i) => !sy.has(i))
  const used = new Set(symbols.map(y => y.def))
  return {
    ...s, defs: Object.fromEntries(Object.entries(s.defs).filter(([k]) => used.has(k))), symbols,
    wires: s.wires.filter((_, i) => !wi.has(i)), labels: s.labels.filter((_, i) => !la.has(i)), nc: s.nc.filter((_, i) => !nc.has(i))
  }
}
/** Drahtzug durch die Punkte; Stücke ohne Länge entfallen. */
export function addWires(s: Schematic, pts: Vec2[]): Schematic {
  const w: SchWire[] = []
  for (let i = 1; i < pts.length; i++) if (!same(pts[i - 1], pts[i])) w.push({ a: { x: r2(pts[i - 1].x), y: r2(pts[i - 1].y) }, b: { x: r2(pts[i].x), y: r2(pts[i].y) } })
  return w.length ? { ...s, wires: [...s.wires, ...w] } : s
}
export const addLabel = (s: Schematic, at: Vec2, text: string): Schematic => text.trim() ? { ...s, labels: [...s.labels, { at: { x: r2(at.x), y: r2(at.y) }, text: text.trim() }] } : s
/** Setzt oder entfernt eine „Nicht angeschlossen"-Marke. */
export const toggleNc = (s: Schematic, at: Vec2): Schematic =>
  s.nc.some(p => same(p, at)) ? { ...s, nc: s.nc.filter(p => !same(p, at)) } : { ...s, nc: [...s.nc, { x: r2(at.x), y: r2(at.y) }] }

/** Was liegt unter dem Punkt? Marken und Beschriftungen vor Drähten, Drähte vor Symbolen. */
export function pickSchAt(s: Schematic, p: Vec2, tol: number): SchPick | null {
  for (let i = s.nc.length - 1; i >= 0; i--) if (Math.hypot(s.nc[i].x - p.x, s.nc[i].y - p.y) <= Math.max(tol, 0.7)) return { k: 'nc', i }
  for (let i = s.labels.length - 1; i >= 0; i--) { const l = s.labels[i], w = l.text.length * 0.85 + 1; if (p.x >= l.at.x - 0.4 && p.x <= l.at.x + w && p.y >= l.at.y - 2.1 && p.y <= l.at.y + 0.5) return { k: 'label', i } }
  let best = -1, bd = Infinity
  s.wires.forEach((w, i) => { const d = distToSegment(p, w.a, w.b); if (d <= tol && d < bd) { bd = d; best = i } })
  if (best >= 0) return { k: 'wire', i: best }
  let fb = -1, area = Infinity
  s.symbols.forEach((y, i) => { const [x0, y0, x1, y1] = symbolBox(s, y); if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && (x1 - x0) * (y1 - y0) < area) { area = (x1 - x0) * (y1 - y0); fb = i } })
  return fb >= 0 ? { k: 'sym', i: fb } : null
}
/** Fangpunkt beim Verdrahten: Pin, Drahtende oder Beschriftung; sonst der nächste Punkt auf einem Draht. */
export function snapSch(s: Schematic, p: Vec2, tol: number): { at: Vec2; kind: 'pin' | 'end' | 'wire' } | null {
  let hit: { at: Vec2; kind: 'pin' | 'end' | 'wire' } | null = null, bd = Infinity
  const take = (at: Vec2, kind: 'pin' | 'end' | 'wire', bias = 0) => { const d = Math.hypot(at.x - p.x, at.y - p.y) + bias; if (d <= tol + bias && d < bd) { bd = d; hit = { at, kind } } }
  for (const y of s.symbols) for (const q of symbolPins(s, y)) if (!q.pin.hidden || isPowerDef(s.defs[y.def])) take(q.at, 'pin')
  for (const w of s.wires) { take(w.a, 'end'); take(w.b, 'end') }
  if (hit) return hit
  for (const w of s.wires) {
    if (distToSegment(p, w.a, w.b) > tol) continue
    const g = snapGrid(p)
    const at = Math.abs(w.a.x - w.b.x) < 1e-6 ? { x: w.a.x, y: g.y } : Math.abs(w.a.y - w.b.y) < 1e-6 ? { x: g.x, y: w.a.y } : null
    if (at && distToSegment(at, w.a, w.b) < 1e-3) take(at, 'wire')
  }
  return hit
}

// ---------- Netzliste ----------

export interface NetPin { sym: number; ref: string; num: string; name: string; type: string; at: Vec2; unit?: number }
export interface SchNet { name: string; named: boolean; pins: NetPin[] }
export interface SchIssue { level: 'error' | 'warn'; text: string; at?: Vec2; /** einzelner Pin, der an nichts hängt */ lone?: { ref: string; num: string; name: string; type: string } }
export interface SchPart { ref: string; value: string; footprint: string; def: string; props?: Record<string, string>; place?: SchPlace; /** nicht bestücken (ein Teil genügt) */ dnp?: boolean }
export interface Netlist {
  nets: SchNet[]
  /** Netz je Draht (Index in nets, -1 = ohne Anschluss). */
  wireNet: number[]
  /** Netzname je Pin, Schlüssel „R1:2"; leer = nicht angeschlossen. */
  pinNet: Map<string, string>
  parts: SchPart[]
  issues: SchIssue[]
}
const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
/** Verbundene Netznamen als Kurzschluss: Masse an einer Schiene oder zwei Schienen verschiedener Spannung. AGND an GND oder VCC an +5V
 *  ist oft Absicht und bleibt ein Hinweis. */
export function railShort(names: string[]): boolean {
  const r = names.map(netRole), rails = r.filter(x => x.role === 'rail' && !x.kind), volts = rails.map(x => x.volts).filter((v): v is number => v !== undefined)
  return rails.length > 0 && r.some(x => x.role === 'gnd') || volts.length > 1 && Math.max(...volts) - Math.min(...volts) > 0.05
}
/** Teilenummern aus der Symbolzeichnung (z. B. Online-Symbole) – nur, wenn die Instanz den Schlüssel nicht selbst hat, auch nicht leer. */
export function partProps(y: SchSymbol, d: LibSymbol | undefined): Record<string, string> | undefined {
  const own = y.props ?? {}, add: Record<string, string> = {}
  for (const [key, re] of [['LCSC', LCSC_KEY], ['MPN', MPN_KEY], ['Manufacturer', MAN_KEY]] as const) {
    if (Object.keys(own).some(k => re.test(k.trim()))) continue
    const hit = Object.entries(d?.props ?? {}).find(([k, v]) => re.test(k.trim()) && v.trim())
    if (hit) add[key] = hit[1].trim()
  }
  return Object.keys(add).length ? { ...add, ...own } : y.props
}
/**
 * Felder eines mehrteiligen Bauteils: Was an irgendeinem Teil steht, gilt für das ganze Bauteil (die LCSC-Nummer kann auch an
 * Teil B hängen). Bei Widersprüchen gilt der erste Teil mit einem Wert. Die Nummern der Symbolzeichnung kommen erst danach –
 * sonst brächte ein Teil ohne Eintrag eine Nummer zurück, die am anderen Teil bewusst gelöscht wurde.
 */
export function unitProps(ys: SchSymbol[], defs: Schematic['defs']): Record<string, string> | undefined {
  if (ys.length < 2 || !ys.some(y => y.props)) return ys.length ? partProps(ys[0], defs[ys[0].def]) : undefined
  const own = new Map<string, [string, string]>() // Feld (Teilenummern unabhängig von der Schreibweise) → Schlüssel, Wert
  for (const y of ys) for (const [k, v] of Object.entries(y.props ?? {})) {
    const id = LCSC_KEY.test(k.trim()) ? '\0lcsc' : MPN_KEY.test(k.trim()) ? '\0mpn' : MAN_KEY.test(k.trim()) ? '\0man' : k, have = own.get(id)
    if (!have || (!have[1].trim() && v.trim())) own.set(id, [k, v])
  }
  return partProps({ ...ys[0], props: Object.fromEntries(own.values()) }, defs[ys[0].def])
}
const onSeg = (p: Vec2, w: SchWire) => distToSegment(p, w.a, w.b) < 0.02

/**
 * Ermittelt die Netze: Was sich an einem Punkt trifft, ist verbunden – Pins, Drahtenden und Beschriftungen, auch wenn
 * sie mitten auf einem Draht liegen. Zwei Drähte, die sich nur kreuzen, sind nicht verbunden. Gleich benannte
 * Beschriftungen und Versorgungssymbole verbinden über das ganze Blatt.
 */
export function buildNetlist(s: Schematic): Netlist {
  const parent: number[] = []
  const make = () => { parent.push(parent.length); return parent.length - 1 }
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
  const union = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) parent[b] = a }
  const pts = new Map<string, { id: number; at: Vec2 }>()
  const point = (p: Vec2) => { const k = key(p); let e = pts.get(k); if (!e) { e = { id: make(), at: p }; pts.set(k, e) } return e.id }
  const names = new Map<string, number>()
  const named = (n: string) => { const k = n.toUpperCase(); let id = names.get(k); if (id === undefined) { id = make(); names.set(k, id) } return id }
  const nameOf = new Map<number, string[]>() // Knoten → Namen (Beschriftung/Versorgung)
  const tag = (id: number, n: string, power: boolean) => { const a = nameOf.get(id) ?? []; a.push((power ? '0' : '1') + n); nameOf.set(id, a) }

  const wireId = s.wires.map(w => { const id = make(); union(id, point(w.a)); union(id, point(w.b)); return id })
  const pins: (NetPin & { id: number; nc: boolean })[] = []
  const issues: SchIssue[] = []
  s.symbols.forEach((y, si) => {
    const d = s.defs[y.def]
    if (!d) { issues.push({ level: 'error', text: `${y.ref}: Symbolzeichnung fehlt`, at: y.at }); return }
    const power = isPowerDef(d)
    for (const { pin, at } of symbolPins(s, y)) {
      if (power) { const id = point(at); union(id, named(y.value)); tag(id, y.value, true); continue }
      if (pin.hidden && pin.type === 'power_in') { const id = make(); union(id, named(pin.name)); tag(id, pin.name, true); pins.push({ sym: si, ref: y.ref, num: pin.num, name: pin.name, type: pin.type, unit: y.unit, at, id, nc: false }); continue }
      pins.push({ sym: si, ref: y.ref, num: pin.num, name: pin.name, type: pin.type, unit: y.unit, at, id: point(at), nc: false })
    }
  })
  const labelId = s.labels.map(l => { const id = point(l.at); union(id, named(l.text)); tag(id, l.text, false); return id })
  // Punkte, die auf einem Draht liegen (T-Abzweig, Pin oder Beschriftung mitten auf dem Draht)
  for (const e of pts.values()) for (let i = 0; i < s.wires.length; i++) if (onSeg(e.at, s.wires[i])) union(e.id, wireId[i])
  for (const p of pins) p.nc = s.nc.some(q => same(q, p.at))

  const groups = new Map<number, { pins: typeof pins; names: string[] }>()
  const group = (id: number) => { const r = find(id); let g = groups.get(r); if (!g) { g = { pins: [], names: [] }; groups.set(r, g) } return g }
  for (const p of pins) group(p.id).pins.push(p)
  for (const [id, ns] of nameOf) group(id).names.push(...ns)

  const nets: SchNet[] = [], netOfRoot = new Map<number, number>()
  const order = [...groups].map(([root, g]) => {
    g.pins.sort((a, b) => natural(a.ref, b.ref) || natural(a.num, b.num))
    const ns = [...new Set(g.names)].sort((a, b) => natural(a, b))
    // verschiedene Namen ohne Rücksicht auf Groß/klein: „GND" und „gnd" sind hier überall dasselbe Netz, kein Zusammenschluss
    const clash = [...new Map(ns.map(n => n.slice(1)).reverse().map(n => [n.toUpperCase(), n])).values()].reverse()
    return { root, g, name: ns[0]?.slice(1) ?? '', clash }
  }).filter(e => e.g.pins.length > 0)
  for (const e of order) {
    const name = e.name || `Net-(${e.g.pins[0].ref}-${e.g.pins[0].num})`
    netOfRoot.set(e.root, nets.length)
    nets.push({ name, named: !!e.name, pins: e.g.pins.map(({ id: _i, nc: _n, ...p }) => p) })
    if (e.clash.length > 1) issues.push({ level: railShort(e.clash) ? 'error' : 'warn', text: `Die Netze ${e.clash.join(' und ')} sind miteinander verbunden`, at: e.g.pins[0].at })
    const real = e.g.pins
    if (real.length === 1) {
      const p = real[0]
      const lone = { ref: p.ref, num: p.num, name: p.name, type: p.type }
      if (p.nc || p.type === 'no_connect') { /* gewollt offen */ }
      else if (e.name) issues.push({ lone, level: 'warn', text: `Netz ${e.name} hat nur einen Anschluss (${p.ref} Pin ${p.num})`, at: p.at })
      else issues.push({ lone, level: 'warn', text: `${p.ref} Pin ${p.num}${p.name && p.name !== '~' ? ' (' + p.name + ')' : ''} ist nicht angeschlossen`, at: p.at })
    } else {
      for (const p of real) if (p.nc) issues.push({ level: 'warn', text: `${p.ref} Pin ${p.num} ist als „nicht angeschlossen" markiert, hängt aber an ${name}`, at: p.at })
    }
  }
  // Pin-Arten gegeneinander, Versorgung ohne Quelle, Netze nur aus Eingängen (erc.ts)
  issues.push(...ercCheck(order.map(e => ({ name: e.name || `Net-(${e.g.pins[0].ref}-${e.g.pins[0].num})`, pins: e.g.pins.map(p => ({ ...p, value: s.symbols[p.sym].value })) }))))
  // sortiert ausgeben, Indizes mitführen
  const idx = nets.map((_, i) => i).sort((a, b) => natural(nets[a].name, nets[b].name))
  const pos = new Map(idx.map((old, neu) => [old, neu]))
  const sorted = idx.map(i => nets[i])
  const netIdx = (id: number) => { const n = netOfRoot.get(find(id)); return n === undefined ? -1 : pos.get(n)! }
  const wireNet = wireId.map(netIdx)
  const loose = new Set([...nameOf.keys()].map(find)) // je zusammenhängendem Drahtstück nur eine Meldung
  wireNet.forEach((n, i) => { const r = find(wireId[i]); if (n < 0 && !loose.has(r)) { loose.add(r); issues.push({ level: 'warn', text: 'Draht ohne Anschluss', at: s.wires[i].a }) } })
  s.labels.forEach((l, i) => { if (netIdx(labelId[i]) < 0) issues.push({ level: 'warn', text: `Beschriftung ${l.text} hängt an keinem Pin`, at: l.at }) })

  const pinNet = new Map<string, string>()
  for (const p of pins) { const n = sorted[netIdx(p.id)]; pinNet.set(p.ref + ':' + p.num, n && (n.pins.length > 1 || n.named) ? n.name : '') }

  // Bauteile: Teile eines mehrteiligen Bauteils zählen einmal
  const parts = new Map<string, SchPart>()
  const seen = new Map<string, SchSymbol[]>()
  for (const y of s.symbols) {
    if (isPowerDef(s.defs[y.def])) continue
    const others = seen.get(y.ref) ?? []
    if (others.some(o => o.def !== y.def || o.unit === y.unit)) issues.push({ level: 'error', text: `Bezeichner ${y.ref} ist doppelt vergeben`, at: y.at })
    others.push(y); seen.set(y.ref, others)
    if (/\?$/.test(y.ref)) issues.push({ level: 'error', text: `${y.ref}: Bezeichner fehlt`, at: y.at })
    const have = parts.get(y.ref)
    if (!have) parts.set(y.ref, { ref: y.ref, value: y.value, footprint: y.footprint, def: y.def, ...(y.place ? { place: y.place } : {}), ...(y.dnp ? { dnp: true } : {}) })
    else { if (!have.footprint && y.footprint) have.footprint = y.footprint; if (!have.place && y.place) have.place = y.place; if (y.dnp) have.dnp = true }
  }
  for (const p of parts.values()) {
    // nur die Teile desselben Bauteils – ein doppelt vergebener Bezeichner (oben gemeldet) mischt keine Nummern
    const props = unitProps(seen.get(p.ref)!.filter((y, i, a) => y.def === p.def && a.findIndex(o => o.def === y.def && o.unit === y.unit) === i), s.defs)
    if (props) p.props = props
  }
  for (const p of parts.values()) if (!p.footprint) issues.push({ level: 'warn', text: `${p.ref} (${p.value}) hat noch keinen Footprint`, at: s.symbols.find(y => y.ref === p.ref)?.at })
  issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1))
  return { nets: sorted, wireNet, pinNet, parts: [...parts.values()].sort((a, b) => natural(a.ref, b.ref)), issues }
}
