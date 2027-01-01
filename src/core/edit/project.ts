// BoardLab-Projektdatei (.boardlab): die Platine im eigenen Modell als JSON – damit Änderungen aus dem
// Layout-Editor gespeichert und wieder geöffnet werden können. Binärdaten (eingebettete STEP-Modelle) stehen als Base64 darin.
import { viaSpan, type Board, type Footprint, type Pad, type Shape, type TextItem, type Track, type Vec2, type Via, type Zone } from '../model'
import { emptyBBox, shapeBBox } from '../geom'
import { dropEmptyPours, dropUnusable, trimSpecs } from '../import/usable'
import { addOuterLayer, outerLayerNote } from '../import/outerLayers'
import { sanitizeChecks } from '../review/expect'
import { sanitizeJudged } from '../review/guided'
import { sanitizeFormer } from '../review/reviewTrail'
import { sanitizeMeasured } from '../current/measured'
import { sanitizeWaivers } from '../review/waivers'
import { sanitizeDatasheets } from '../datasheet/store'
import { sanitizeFabCompare } from '../export/fabCompare'
import { sanitizeThermalMeasure } from '../thermal/measure'
import { cleanLoss } from '../thermal/partPower'
import { sanitizeMates } from '../review/mate'
import { sanitizeRules } from '../rules'
import { cleanExtras } from './projectExtras'
import type { Schematic, SchSymbol } from '../schematic/schematic'
import type { LibSymbol } from '../library/kicadLib'

export const PROJECT_EXT = 'boardlab'
/**
 * Formatversion der Projektdatei. Nur erhöhen, wenn ältere BoardLab-Versionen eine neue Datei wirklich falsch lesen
 * würden – sie lehnen jede höhere Version ab. Zusätzliche Felder brauchen keine neue Version (ältere übergehen sie).
 */
const VERSION = 1
export const PROJECT_VERSION = VERSION

/** Projektdatei, wie sie gelesen wurde: Formatversion, BoardLab-Version, die sie geschrieben hat, und die Platine */
export interface ProjectDoc { boardlab: number; app?: string; board: Record<string, unknown> }
/** Umstellung einer Projektdatei auf die nächste Formatversion; Schlüssel = Ausgangsversion (n → n + 1) */
export type Migrations = Readonly<Record<number, (doc: ProjectDoc) => ProjectDoc>>
/** Alle Umstellungen alter Dateien, der Reihe nach angewandt – bisher keine (es gibt nur Version 1). */
export const MIGRATIONS: Migrations = {}

function toB64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s), out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** {$u8: Base64} überall im Baum durch die Binärdaten ersetzen (viel schneller als ein Umwandler, den JSON.parse je Wert aufruft) */
function unpackBytes(root: unknown): void {
  const open: Record<string, unknown>[] = root && typeof root === 'object' ? [root as Record<string, unknown>] : []
  for (let o = open.pop(); o; o = open.pop()) for (const k of Object.keys(o)) {
    const v = o[k] as Record<string, unknown> | null
    if (!v || typeof v !== 'object') continue
    if (typeof v.$u8 === 'string') Object.defineProperty(o, k, { value: fromB64(v.$u8), writable: true, enumerable: true, configurable: true }); else open.push(v)
  }
}

/** app: Version der schreibenden Anwendung (nur zur Auskunft, ältere Versionen übergehen das Feld) */
export function saveProject(board: Board, app?: string): string {
  // „boardlab" muss vorne stehen – isProject erkennt die Datei am Anfang
  return JSON.stringify({ boardlab: VERSION, ...(app ? { app } : {}), board }, (_k, v) => v instanceof Uint8Array ? { $u8: toB64(v) } : v)
}
export const isProject = (head: string) => /^﻿?\s*\{\s*"boardlab"\s*:/.test(head)

/** Stellt eine ältere Projektdatei Schritt für Schritt auf die Version target um. */
export function migrateProject(doc: ProjectDoc, migrations: Migrations = MIGRATIONS, target = VERSION): ProjectDoc {
  let d = doc
  while (d.boardlab < target) {
    const step = migrations[d.boardlab]
    if (!step) throw new Error(`Diese Projektdatei hat ein altes Format (${d.boardlab}), das sich nicht mehr umstellen lässt.`)
    const next = step(d)
    if (!next || typeof next.board !== 'object' || !next.board) throw new Error(`Die Umstellung der Projektdatei von Format ${d.boardlab} ist fehlgeschlagen.`)
    d = { ...next, boardlab: d.boardlab + 1 }
  }
  return d
}

const SOURCES: readonly unknown[] = ['kicad', 'altium', 'easyeda', 'eagle', 'pads', 'pcad', 'boardlab'] satisfies Board['source'][]
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isPt = (p: unknown): p is Vec2 => !!p && typeof p === 'object' && fin((p as Vec2).x) && fin((p as Vec2).y)
const isLoop = (l: unknown): l is Vec2[] => Array.isArray(l) && l.length >= 3 && l.every(isPt)
const isShape = (s: Shape | undefined): boolean => !!s && typeof s === 'object' && (s.t === 'line' ? isPt(s.a) && isPt(s.b) : s.t === 'arc' ? isPt(s.a) && isPt(s.m) && isPt(s.b) : s.t === 'circle' ? isPt(s.c) && fin(s.r) : s.t === 'poly' && Array.isArray(s.pts) && s.pts.every(isPt))
/**
 * Schaltplan der Projektdatei: Ein kaputter Eintrag würde sonst Schaltplan und Netzliste beim Öffnen abbrechen. Unlesbares fällt weg
 * und wird gezählt; ein Symbol ohne Zeichnung bleibt stehen (seine Angaben sind noch da), nur ohne Pins.
 */
/** Weiter draußen liegt nichts auf einem Blatt (mm): Mit größeren Zahlen rechnete die Zeichnung, bis der Speicher voll ist. BODY: dasselbe für die Zeichnung eines Symbols */
const FAR = 1e5, BODY = 2000
function repairSchematic(raw: unknown): { sch?: Schematic; lost: number } {
  if (raw === undefined || raw === null) return { lost: 0 }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { lost: 1 }
  const s = raw as Partial<Schematic>
  const num = (v: unknown): v is number => fin(v) && Math.abs(v) <= FAR, isPt = (p: unknown): p is Vec2 => !!p && typeof p === 'object' && num((p as Vec2).x) && num((p as Vec2).y), size = (v: unknown) => num(v) && v > 0 && v <= 200, inBody = (p: unknown) => isPt(p) && Math.max(Math.abs(p.x), Math.abs(p.y)) <= BODY
  const words = (p: unknown): Record<string, string> => p && typeof p === 'object' && !Array.isArray(p) ? Object.fromEntries(Object.entries(p).flatMap(([k, v]): [string, string][] => typeof v === 'string' ? [[k, v]] : typeof v === 'number' && Number.isFinite(v) || typeof v === 'boolean' ? [[k, String(v)]] : (lost++, []))) : {}
  let lost = 0
  const keep = <T>(a: unknown, good: (x: T) => boolean): T[] => { if (!Array.isArray(a)) { lost++; return [] } const o = a.filter(x => !!x && typeof x === 'object' && good(x)); lost += a.length - o.length; return o }
  const str = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
  const defs: Schematic['defs'] = {}
  if (!s.defs || typeof s.defs !== 'object') lost++
  else for (const [k, d] of Object.entries(s.defs)) {
    if (!d || typeof d !== 'object') { lost++; continue }
    const pins = keep<LibSymbol['pins'][number]>(d.pins, p => inBody(p.at) && num(p.rot) && num(p.len) && Math.abs(p.len) <= BODY).map(p => typeof p.num === 'string' && typeof p.name === 'string' && typeof p.type === 'string' && num(p.unit) ? p : { ...p, num: str(p.num), name: str(p.name), type: str(p.type), unit: num(p.unit) ? p.unit : 0 })
    const shapes = keep<LibSymbol['shapes'][number]>(d.shapes, h => h.t === 'rect' ? inBody(h.a) && inBody(h.b) : h.t === 'poly' ? Array.isArray(h.pts) && h.pts.every(inBody) : h.t === 'circle' ? inBody(h.c) && num(h.r) && h.r >= 0 && h.r <= BODY : inBody(h.at) && typeof h.text === 'string' && size(h.size))
    defs[k] = { ...d, name: str(d.name), props: words(d.props), units: num(d.units) && d.units >= 1 && d.units <= 200 ? d.units : 1, pins, shapes }
  }
  const symbols = keep<SchSymbol>(s.symbols, y => typeof y.def === 'string' && isPt(y.at)).map(y => ({ ...y, ref: str(y.ref), value: str(y.value), footprint: str(y.footprint), rot: num(y.rot) ? y.rot : 0, mirror: !!y.mirror, unit: num(y.unit) ? y.unit : 1 }))
    .map(y => { const { props, place, ...o } = y, at = place && typeof place === 'object' && typeof place.group === 'string' && [place.x, place.y, place.rot].every(num); if (place && !at) lost++; return { ...o, ...(props === undefined ? {} : { props: words(props) }), ...(at ? { place } : {}) } })
  lost += symbols.filter(y => !defs[y.def]).length
  return { sch: {
    ...s, defs, symbols, wires: keep(s.wires, w => isPt(w.a) && isPt(w.b)), labels: keep(s.labels, l => isPt(l.at) && typeof l.text === 'string'), nc: keep<Vec2>(s.nc, isPt),
    ...(s.sheets === undefined ? {} : { sheets: keep(s.sheets, q => typeof q.name === 'string' && [q.x0, q.y0, q.x1, q.y1].every(num)) }), ...(s.notes === undefined ? {} : { notes: keep<NonNullable<Schematic['notes']>[number]>(s.notes, n => isPt(n.at) && typeof n.text === 'string').map(n => size(n.size) ? n : (lost++, { ...n, size: 1.27 })) })
  }, lost }
}
/**
 * Bringt eine gelesene Platine in einen Zustand, mit dem alles Weitere rechnen kann: Fehlendes wird ergänzt, einzelne
 * unlesbare Einträge fallen weg und werden gezählt. Eine unbemerkt halb gelesene Platine wäre schlimmer als die Meldung.
 */
function repairBoard(b: Board): void {
  let lost = 0, wide = 0
  /** Lagenliste, soweit es Kupferlagen dieser Platine sind; undefined, wenn nichts übrig bleibt */
  const onlyCopper = (l: unknown): string[] | undefined => { const o = Array.isArray(l) ? l.filter((x): x is string => b.copperLayers.includes(x)) : []; return o.length ? o : undefined }
  const keep = <T>(a: T[] | undefined, good: (x: T) => boolean): T[] => { const l = Array.isArray(a) ? a : [], r = l.filter(x => !!x && typeof x === 'object' && good(x)); lost += l.length - r.length; return r }
  const netOf = <T extends { net: number }>(x: T): T => Number.isInteger(x.net) && x.net >= 0 && x.net < b.nets.length ? x : (x.net !== undefined && lost++, { ...x, net: 0 })
  b.nets = b.nets.map(n => typeof n === 'string' ? n : String(n ?? ''))
  if (!b.nets.length) b.nets = ['']
  b.copperLayers = b.copperLayers.filter(l => typeof l === 'string' && l)
  if (!b.copperLayers.length) b.copperLayers = ['F.Cu', 'B.Cu']
  // ältere Projekte aus einer Datei, die nur die Unterseite nennt
  const added = addOuterLayer(b.copperLayers)
  b.name = typeof b.name === 'string' ? b.name : 'Platine'
  if (!SOURCES.includes(b.source)) b.source = 'boardlab'
  const rules = sanitizeRules(b.rules)
  if (rules) b.rules = rules; else delete b.rules
  // dicker als 50 mm ist keine Platine, sondern eine beschädigte Zahl
  if (!fin(b.thickness) || b.thickness <= 0 || b.thickness > 50) { if (b.thickness !== undefined) lost++; b.thickness = 1.6 }
  const cu = b.copperThickness && typeof b.copperThickness === 'object' ? b.copperThickness : {}
  b.copperThickness = Object.fromEntries(b.copperLayers.map(l => [l, fin(cu[l]) && cu[l] > 0 ? cu[l] : /^(F|B)\.Cu$/.test(l) ? 0.035 : 0.0175]))
  // ein neues Projekt hat noch keinen Umriss: leere Einträge zählen nicht als verloren
  // Ein unlesbarer Punkt kostet nur sich selbst, solange der Rest noch eine Fläche ergibt
  b.outline = (b.outline as unknown[]).map(l => { if (!Array.isArray(l) || l.every(isPt)) return l; const good = l.filter(isPt); if (good.length < 3) return l; lost += l.length - good.length; return good }) as Vec2[][]
  const rim = b.outline[0] as unknown
  b.outline = (b.outline as unknown[]).filter((l): l is Vec2[] => { const good = isLoop(l); if (!good && !(Array.isArray(l) && !l.length)) lost++; return good })
  // Ohne Außenkontur gälte der erste Ausschnitt als Platine
  if (rim && !isLoop(rim) && b.outline.length) { lost += b.outline.length; b.outline = [] }
  const text = (t: TextItem) => isPt(t.at) && typeof t.text === 'string' && fin(t.size), graphic = (g: { layer: string; shape: Shape }) => typeof g.layer === 'string' && isShape(g.shape)
  b.graphics = keep(b.graphics, graphic)
  b.texts = keep(b.texts, text)
  b.tracks = keep<Track>(b.tracks, t => typeof t.layer === 'string' && isPt(t.a) && isPt(t.b) && (t.m === undefined || t.m === null || isPt(t.m)) && fin(t.w) && t.w > 0).map(netOf)
  b.vias = keep<Via>(b.vias, v => isPt(v.at) && fin(v.d) && v.d > 0 && fin(v.drill) && v.drill >= 0).map(netOf)
    .map(v => {
      const { span, bare, ...rest } = v, on = onlyCopper(bare)
      // Eine Spanne mit unbekannter Lage lässt sich nicht deuten: Das Via gilt dann als durchgehend, und das wird gesagt
      const known = Array.isArray(span) && span.length === 2 && span.every(l => b.copperLayers.includes(l))
      if (span !== undefined && span !== null && !known) wide++
      return { ...rest, ...(known ? viaSpan(span[0], span[1], b.copperLayers) : {}), ...(on ? { bare: on } : {}) }
    })
  b.zones = keep<Zone>(b.zones, z => typeof z.layer === 'string' && Array.isArray(z.polys) && z.polys.every(p => Array.isArray(p) && p.every(isPt)) && (z.holes === undefined || (Array.isArray(z.holes) && z.holes.every(h => h === null || h === undefined || (Array.isArray(h) && h.every(l => Array.isArray(l) && l.every(isPt))))))).map(netOf)
  const list = <K extends keyof Board>(k: K): boolean => { if (b[k] === undefined || b[k] === null) { delete b[k]; return false } if (Array.isArray(b[k])) return true; lost++; delete b[k]; return false }
  if (list('pours')) b.pours = keep(b.pours, p => typeof p.layer === 'string' && isLoop(p.outline)).map(netOf)
  if (list('pourCutouts')) b.pourCutouts = keep(b.pourCutouts, c => typeof c.layer === 'string' && isLoop(c.poly) && (c.bans === undefined || Array.isArray(c.bans) && c.bans.every(x => typeof x === 'string')))
  const parts = (l: Footprint[] | undefined): Footprint[] => keep<Footprint>(l, f => isPt(f.at)).map(f => ({
    ...f, ref: typeof f.ref === 'string' ? f.ref : '', value: typeof f.value === 'string' ? f.value : '', lib: typeof f.lib === 'string' ? f.lib : '',
    rot: fin(f.rot) ? f.rot : 0, side: f.side === 'bottom' ? 'bottom' as const : 'top' as const,
    pads: keep<Pad>(f.pads, p => isPt(p.at) && isPt(p.local) && isPt(p.size) && Array.isArray(p.layers)).map(p => { const { bare, pin, ...q } = netOf(p), on = onlyCopper(bare)?.filter(l => !q.layers.includes(l)); return { ...q, num: typeof p.num === 'string' ? p.num : String(p.num ?? ''), rot: fin(p.rot) ? p.rot : 0, ...(on?.length ? { bare: on } : {}), ...(typeof pin === 'string' && pin ? { pin } : {}) } }),
    graphics: keep(f.graphics, graphic), localGraphics: keep(f.localGraphics, graphic), texts: keep(f.texts, text),
    models: Array.isArray(f.models) ? f.models : [], props: f.props && typeof f.props === 'object' ? f.props : {}
  }))
  b.footprints = parts(b.footprints)
  if (added) for (const f of b.footprints) for (const p of f.pads) if (p.type === 'thru' && !p.layers.includes(added) && !p.bare && p.layers.some(l => b.copperLayers.includes(l))) p.layers = [added, ...p.layers]
  lost += cleanExtras(b)
  const plan = repairSchematic(b.schematic)
  if (plan.sch?.footprints !== undefined) {
    const all = plan.sch.footprints as unknown, one = (f: Footprint): Footprint | undefined => { const x = { ...b, footprints: parts([f]) } as Board; lost += cleanExtras(x); return x.footprints[0] }
    if (all && typeof all === 'object' && !Array.isArray(all)) plan.sch.footprints = Object.fromEntries(Object.entries(all as Record<string, Footprint>).flatMap(([k, f]) => { const g = one(f); return g ? [[k, g]] : [] })); else { lost++; delete plan.sch.footprints }
  }
  if (plan.sch) b.schematic = plan.sch; else delete b.schematic
  const bb = b.bbox
  if (!bb || ![bb.minX, bb.minY, bb.maxX, bb.maxY].every(fin)) {
    const n = emptyBBox(), dot = (p: Vec2) => shapeBBox({ t: 'line', a: p, b: p, w: 0 }, n)
    if (b.outline[0]) b.outline[0].forEach(dot); else { b.footprints.forEach(f => { dot(f.at); f.pads.forEach(p => dot(p.at)) }); b.tracks.forEach(t => { dot(t.a); dot(t.b) }) }
    b.bbox = Object.values(n).every(fin) ? n : { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  }
  b.warnings = (Array.isArray(b.warnings) ? b.warnings : []).filter(w => typeof w === 'string')
  if (added) b.warnings.push(outerLayerNote(added, b.copperLayers))
  if (wide) b.warnings.push(`${wide} Via(s) nannten Lagen, die es auf dieser Platine nicht gibt. Sie gelten jetzt als durchgehend – bitte die Regelprüfung ansehen.`)
  if (plan.lost) b.warnings.push(`Schaltplan: In der Projektdatei ${plan.lost === 1 ? 'war ein Eintrag' : `waren ${plan.lost} Einträge`} unlesbar oder unvollständig. Bitte den Schaltplan mit einer Sicherung vergleichen, bevor du die Platine aktualisierst.`)
  if (lost) b.warnings.push(`${lost} Einträge der Projektdatei waren unlesbar und fehlen jetzt. Bitte die Platine mit einer Sicherung vergleichen, bevor du sie speicherst.`)
}

export function loadProject(text: string, migrations: Migrations = MIGRATIONS): Board {
  let doc: Partial<ProjectDoc> | null
  try { doc = JSON.parse(text.replace(/^﻿/, '')); if (text.includes('"$u8"')) unpackBytes(doc) }
  catch { throw new Error('Die Projektdatei ist beschädigt und lässt sich nicht lesen.') }
  if (!doc || typeof doc !== 'object' || typeof doc.boardlab !== 'number' || !Number.isInteger(doc.boardlab) || doc.boardlab < 0 || !doc.board || typeof doc.board !== 'object') throw new Error('Das ist keine BoardLab-Projektdatei.')
  if (doc.boardlab > VERSION) throw new Error(`Diese Projektdatei stammt aus einer neueren BoardLab-Version${typeof doc.app === 'string' ? ` (${doc.app})` : ''}. Bitte BoardLab aktualisieren.`)
  const b = migrateProject(doc as ProjectDoc, migrations).board as unknown as Board
  for (const k of ['copperLayers', 'tracks', 'vias', 'zones', 'footprints', 'nets', 'outline'] as const) if (!Array.isArray(b[k])) throw new Error(`Die Projektdatei ist unvollständig (${k} fehlt).`)
  repairBoard(b)
  dropEmptyPours(trimSpecs(dropUnusable(b)))
  // Prüfungen und Freigaben kamen mit 0.7.1 dazu: ältere Projekte haben sie nicht (bleibt leer), kaputte Einträge fallen weg
  const checks = sanitizeChecks(b.checks), waivers = sanitizeWaivers(b.waivers)
  if (checks) b.checks = checks; else delete b.checks
  if (waivers) b.waivers = waivers; else delete b.waivers
  const judged = sanitizeJudged(b.judged); if (judged) b.judged = judged; else delete b.judged
  const former = sanitizeFormer(b.former); if (former) b.former = former; else delete b.former
  const measured = sanitizeMeasured(b.measured); if (measured) b.measured = measured; else delete b.measured
  // Datenblätter (0.7.1): ältere Projekte haben keine, kaputte Einträge fallen weg
  const datasheets = sanitizeDatasheets(b.datasheets)
  if (datasheets) b.datasheets = datasheets; else delete b.datasheets
  // Fertiger-Vergleich (0.7.1): eigene Preise, kaputte Einträge fallen weg
  const fabCompare = sanitizeFabCompare(b.fabCompare)
  if (fabCompare) b.fabCompare = fabCompare; else delete b.fabCompare
  // Verlustdaten je Bauteil: Unlesbares fällt weg, sonst zeigt die Bauteilkarte etwas anderes, als gerechnet wird
  b.footprints = b.footprints.map(f => { if (f.loss === undefined) return f; const { loss, ...rest } = f, l = cleanLoss(loss); return l ? { ...rest, loss: l } : rest })
  // Wärme-Messpunkte und Steckverbinder zu anderen Platinen (0.7.3): ältere Projekte haben keine, kaputte Einträge fallen weg
  const tm = sanitizeThermalMeasure(b.thermalMeasure)
  if (tm) b.thermalMeasure = tm; else delete b.thermalMeasure
  const mates = sanitizeMates(b.mates)
  if (mates) b.mates = mates; else delete b.mates
  return b
}
