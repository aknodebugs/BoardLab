// EasyEDA Pro (Version 3): Projektdatei .epro2 (Zip) bzw. die darin liegende .epru.
// Aufbau der .epru: je Zeile  {Kopf}||{Daten}|  – ein DOCHEAD beginnt ein neues Dokument (PCB, FOOTPRINT, DEVICE, SCH_PAGE …).
// Zeilen ohne Daten sind gelöschte Objekte. Maße in mil, y nach oben, Winkel gegen den Uhrzeigersinn.
import { unzipSync, strFromU8 } from 'fflate'
import type { Board, Footprint, Graphic, Pad, Pour, Shape, TextItem, Track, Vec2, Via, Zone } from '../model'
import { chainLoops, circlePoints, emptyBBox, polyArea, rotate, shapeBBox } from '../geom'
import { defaultRules } from '../rules'
import { footprintName, importEasyedaProSchematic } from './importProSch'
import type { Schematic } from '../schematic/schematic'
import { compareLines, compareSchematicBoard } from '../schematic/compare'
import { emptyBoard } from '../schematic/toBoard'

const MIL = 0.0254
export type Rec = Record<string, unknown>
export interface Obj { type: string; id: string; d: Rec }
export interface Doc { docType: string; uuid: string; objs: Obj[] }

const num = (v: unknown, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d }
const str = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
const mm = (v: unknown) => num(v) * MIL
/** Punkt aus der Datei (mil, y nach oben) → mm, y nach unten */
const P = (x: unknown, y: unknown): Vec2 => ({ x: mm(x), y: -mm(y) })

export const isEasyedaPro = (head: string) => /^\s*\{"type":"DOCHEAD"/.test(head)
export const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4
export const isSqlite = (head: string) => head.startsWith('SQLite format 3')

/**
 * Zerlegt den Text in Dokumente. Die Datei ist ein fortlaufendes Protokoll: Ein Dokument kann mehrmals beginnen
 * (in der .eprj2 je Speicherstand), eine spätere Zeile mit derselben Kennung ersetzt die frühere, eine Zeile ohne
 * Daten löscht das Objekt.
 */
export function parseDocs(text: string): Doc[] {
  const docs = new Map<string, Doc & { at: Map<string, number> }>()
  let doc: (Doc & { at: Map<string, number> }) | null = null
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    const i = line.indexOf('||'); if (i < 0) continue
    let rest = line.slice(i + 2); if (rest.endsWith('|')) rest = rest.slice(0, -1)
    let head: Rec
    try { head = JSON.parse(line.slice(0, i)) as Rec } catch { continue }
    const id = str(head.id)
    if (!rest) { // gelöschtes Objekt
      const k = doc && id ? doc.at.get(id) : undefined
      if (doc && k !== undefined) { doc.objs[k] = null as unknown as Obj; doc.at.delete(id) }
      continue
    }
    let d: Rec
    try { d = JSON.parse(rest) as Rec } catch { continue }
    if (head.type === 'DOCHEAD') {
      const uuid = str(d.uuid)
      doc = docs.get(uuid) ?? null
      if (!doc || doc.docType !== str(d.docType)) { doc = { docType: str(d.docType), uuid, objs: [], at: new Map() }; docs.set(uuid + (docs.has(uuid) ? '#' + docs.size : ''), doc) }
      continue
    }
    if (!doc) continue
    const o: Obj = { type: str(head.type), id, d }
    const k = id ? doc.at.get(id) : undefined
    if (k !== undefined) doc.objs[k] = o
    else { if (id) doc.at.set(id, doc.objs.length); doc.objs.push(o) }
  }
  return [...docs.values()].map(({ docType, uuid, objs }) => ({ docType, uuid, objs: objs.filter(Boolean) }))
}

/** Kreisbogen von a nach b mit eingeschlossenem Winkel (Grad, Dateisystem: positiv = gegen den Uhrzeigersinn bei y nach oben). */
function arcTo(a: Vec2, b: Vec2, angle: number, maxSeg = 0.15): Vec2[] {
  const chord = Math.hypot(b.x - a.x, b.y - a.y), th = Math.abs(angle) * Math.PI / 180
  if (chord < 1e-9 || th < 1e-6 || th >= 2 * Math.PI) return [b]
  const r = chord / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2)
  // Hier ist y bereits nach unten gedreht: gegen den Uhrzeigersinn (Datei) heißt am Bildschirm ebenfalls gegen den Uhrzeigersinn,
  // rechnerisch aber mit umgekehrtem Vorzeichen. Mittelpunkt liegt links der Sehne in Laufrichtung (Datei) = rechts in unseren Koordinaten.
  const ux = (b.x - a.x) / chord, uy = (b.y - a.y) / chord, s = angle > 0 ? 1 : -1
  const c = { x: (a.x + b.x) / 2 + uy * h * s, y: (a.y + b.y) / 2 - ux * h * s }
  const a0 = Math.atan2(a.y - c.y, a.x - c.x), n = Math.max(2, Math.ceil(r * th / maxSeg))
  const out: Vec2[] = []
  for (let k = 1; k <= n; k++) { const t = a0 - s * th * k / n; out.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }) }
  out[out.length - 1] = b
  return out
}

/** Pfad der Datei → Punktzüge. Formen: x y "L" x y …, "ARC" Winkel x y, ["CIRCLE", cx, cy, r], ["R", x, y, b, h, Drehung, Rundung]. */
export function pathLoops(path: unknown): { pts: Vec2[]; closed: boolean }[] {
  if (!Array.isArray(path)) return []
  if (path.length && path.every(Array.isArray)) return (path as unknown[]).flatMap(pathLoops)
  const out: { pts: Vec2[]; closed: boolean }[] = []
  if (path[0] === 'CIRCLE') { const c = P(path[1], path[2]); return [{ pts: circlePoints(c, mm(path[3]), 48), closed: true }] }
  if (path[0] === 'R') {
    const x = mm(path[1]), y = -mm(path[2]), w = mm(path[3]), h = mm(path[4]), rot = num(path[5]), rr = Math.min(mm(path[6]), w / 2, h / 2)
    let pts: Vec2[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
    if (rr > 1e-6) {
      pts = []
      const corner = (cx: number, cy: number, a0: number) => { for (let k = 0; k <= 8; k++) { const a = (a0 + k * 90 / 8) * Math.PI / 180; pts.push({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) }) } }
      corner(rr, rr, 180); corner(w - rr, rr, 270); corner(w - rr, h - rr, 0); corner(rr, h - rr, 90)
    }
    return [{ pts: pts.map(p => { const q = rotate(p, rot); return { x: x + q.x, y: y + q.y } }), closed: true }]
  }
  let cur: Vec2[] = [], i = 0, mode = 'L'
  const flush = () => { if (cur.length > 1) { const closed = cur.length > 2 && Math.hypot(cur[0].x - cur[cur.length - 1].x, cur[0].y - cur[cur.length - 1].y) < 1e-6; out.push({ pts: closed ? cur.slice(0, -1) : cur, closed }) } cur = [] }
  while (i < path.length) {
    const t = path[i]
    if (typeof t === 'string') { mode = t; i++; continue }
    if (mode === 'ARC' || mode === 'CARC') {
      const ang = num(path[i]), b = P(path[i + 1], path[i + 2]); i += 3
      if (cur.length) cur.push(...arcTo(cur[cur.length - 1], b, ang)); else cur.push(b)
      continue
    }
    cur.push(P(path[i], path[i + 1])); i += 2
  }
  flush()
  return out
}

const LAYERS: Record<string, string> = {
  TOP: 'F.Cu', BOTTOM: 'B.Cu', TOP_SILK: 'F.SilkS', BOT_SILK: 'B.SilkS', TOP_SOLDER_MASK: 'F.Mask', BOT_SOLDER_MASK: 'B.Mask',
  TOP_PASTE_MASK: 'F.Paste', BOT_PASTE_MASK: 'B.Paste', TOP_ASSEMBLY: 'F.Fab', BOT_ASSEMBLY: 'B.Fab', OUTLINE: 'Edge.Cuts',
  DOCUMENT: 'Dwgs.User', MECHANICAL: 'Cmts.User', COMPONENT_SHAPE: 'F.Fab', COMPONENT_MARKING: 'F.Fab'
}
const flip = (l: string) => l.startsWith('F.') ? 'B.' + l.slice(2) : l.startsWith('B.') ? 'F.' + l.slice(2) : l

/** Grafik eines POLY/FILL auf einer Nicht-Kupferlage */
const shapesOf = (d: Rec, fill: boolean, T: (p: Vec2) => Vec2): Shape[] => pathLoops(d.path).flatMap(lp => {
  const pts = lp.pts.map(T), w = Math.max(mm(d.width), 0.01)
  if (fill || lp.closed) return [{ t: 'poly', pts, w: fill ? 0 : w, fill } as Shape]
  return pts.slice(1).map((p, k) => ({ t: 'line', a: pts[k], b: p, w } as Shape))
})
const textOf = (d: Rec, layer: string, T: (p: Vec2) => Vec2, rot: number, text: string, mirror: boolean): TextItem => ({
  layer, text, at: T(P(d.x, d.y)), rot: ((num(d.angle) + rot) % 360 + 360) % 360, size: Math.max(0.3, mm(d.fontSize) * 0.75), thickness: Math.max(0.05, mm(d.strokeWidth)),
  mirror: mirror !== !!d.mirror, justify: 'left', vAlign: 'bottom'
})

/** Pads, Grafik und Texte eines FOOTPRINT-Dokuments an ein Bauteil hängen (T: Bauteil-lokal → Platine). Liefert die Zahl frei geformter Pads. */
function fillFootprint(f: Footprint, fpDoc: Doc | undefined, c: { L: (id: unknown) => string; copperLayers: string[]; T: (p: Vec2) => Vec2; back: boolean; rot: number; pn?: Map<string, number> }): number {
  const { L, copperLayers, T, back, rot, pn } = c
  let polyPads = 0
  const isCu = (l: string) => l.endsWith('.Cu')
  const side = (l: string) => back ? flip(l) : l
  for (const e of fpDoc?.objs ?? []) {
    const d = e.d
    if (e.type === 'PAD') {
      const lay = L(d.layerId), hole = (d.hole ?? null) as Rec | null, hw = hole ? mm(hole.width) : 0, hh = hole ? mm(hole.height) : 0
      const dp = (d.defaultPad ?? {}) as Rec, kind = str(dp.padType)
      let size = { x: mm(dp.width), y: mm(dp.height) }, local = P(d.centerX, d.centerY), shape: Pad['shape'] = kind === 'RECT' ? 'rect' : kind === 'OVAL' ? 'oval' : 'circle', rratio = 0
      if (kind === 'ELLIPSE' && Math.abs(size.x - size.y) > 1e-4) shape = 'oval'
      if (kind === 'RECT' && num(dp.radius) > 0) { shape = 'roundrect'; rratio = Math.min(0.5, num(dp.radius) > 1 ? num(dp.radius) / 100 : num(dp.radius)) }
      if (kind === 'POLYGON') {
        // frei geformtes Pad: als Rechteck über seine Ausdehnung
        const pts = pathLoops(dp.path).flatMap(l => l.pts)
        if (pts.length) { const xs = pts.map(p => p.x), ys = pts.map(p => p.y); size = { x: Math.max(...xs) - Math.min(...xs), y: Math.max(...ys) - Math.min(...ys) }; local = { x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 }; shape = 'rect'; polyPads++ }
      }
      const drilled = hw > 0.01 || hh > 0.01, thru = drilled
      const drill: Pad['drill'] = drilled ? (Math.abs(hw - hh) > 0.01 && hh > 0.01 ? { d: Math.min(hw, hh), w: Math.max(hw, hh) } : { d: Math.max(hw, hh) }) : undefined
      const padRot = (((kind === 'POLYGON' ? 0 : num(d.padAngle)) * (back ? -1 : 1) + rot) % 360 + 360) % 360
      const cu = thru || lay === '*' ? [...copperLayers, 'F.Mask', 'B.Mask'] : side(lay) === 'B.Cu' ? ['B.Cu', 'B.Mask', 'B.Paste'] : ['F.Cu', 'F.Mask', 'F.Paste']
      if (thru) f.tht = true
      f.pads.push({
        num: str(d.num), type: thru ? (d.plated === false ? 'np_thru' : 'thru') : 'smd', shape, at: T(local), local, rot: padRot, size, rratio, drill, layers: cu,
        net: pn?.get('e:' + e.id) ?? pn?.get('n:' + str(d.num)) ?? 0
      })
    } else if (e.type === 'POLY' || e.type === 'FILL') {
      const lay = L(d.layerId); if (!lay || lay === '*' || isCu(lay)) continue
      for (const s of shapesOf(d, e.type === 'FILL', p => p)) { f.localGraphics.push({ layer: lay, shape: s }) }
      for (const s of shapesOf(d, e.type === 'FILL', T)) f.graphics.push({ layer: side(lay), shape: s })
    } else if (e.type === 'STRING') {
      const lay = L(d.layerId); if (lay && lay !== '*') f.texts.push(textOf(d, side(lay), T, rot, str(d.text), back))
    }
  }
  return polyPads
}

/** Lagen eines Footprint-Dokuments (eigene LAYER-Zeilen, sonst die üblichen Nummern) */
function fpLayers(fpDoc: Doc): (id: unknown) => string {
  const m = new Map<number, string>([[1, 'F.Cu'], [2, 'B.Cu'], [3, 'F.SilkS'], [4, 'B.SilkS'], [5, 'F.Mask'], [6, 'B.Mask'], [7, 'F.Paste'], [8, 'B.Paste'], [11, 'Edge.Cuts'], [12, '*'], [13, 'Dwgs.User']])
  for (const o of fpDoc.objs) {
    if (o.type !== 'LAYER') continue
    let id = num(o.d.layerId); if (!id) try { id = num((JSON.parse(o.id || '[0,0]') as unknown[])[1]) } catch { /* ohne Nummer */ }
    const t = str(o.d.layerType)
    if (t === 'MULTI') m.set(id, '*'); else if (LAYERS[t]) m.set(id, LAYERS[t]); else if (t === 'TOP' || t === 'BOTTOM') m.set(id, t === 'TOP' ? 'F.Cu' : 'B.Cu')
  }
  return (id: unknown) => m.get(num(id)) ?? ''
}

/** Footprint aus der Projektdatei als Bibliotheksteil (Ursprung 0/0, oben, ohne Netze) – für „Auf die Platine". */
export function libFootprintFromDoc(fpDoc: Doc, lib: string): Footprint {
  const f: Footprint = {
    ref: '', value: '', lib, at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: [], graphics: [], localGraphics: [], texts: [], models: [], props: {},
    dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false
  }
  fillFootprint(f, fpDoc, { L: fpLayers(fpDoc), copperLayers: ['F.Cu', 'B.Cu'], T: p => p, back: false, rot: 0 })
  return f
}

/** Bauformen der Schaltplan-Bauteile, die noch nicht auf der Platine liegen, aus der Projektdatei mitnehmen. */
function withFootprints(sch: Schematic, docs: Doc[]): Schematic {
  const want = new Set(sch.symbols.map(y => y.footprint).filter(id => id.startsWith('EasyEDA:')))
  const out: Record<string, Footprint> = {}
  for (const d of docs) {
    if (d.docType !== 'FOOTPRINT') continue
    const id = 'EasyEDA:' + footprintName(d)
    if (!want.has(id) || out[id]) continue
    const f = libFootprintFromDoc(d, id)
    if (f.pads.length) out[id] = f
  }
  return Object.keys(out).length ? { ...sch, footprints: out } : sch
}

export interface ProImportOptions {
  /** Blattnamen und Reihenfolge aus der Projektbeschreibung (.eprj3), Schlüssel = uuid des Blatts */
  sheetTitles?: Record<string, { title?: string; zIndex?: number }>
  /** zusätzliche Hinweise (z. B. vom Lesen der .eprj2) */
  warnings?: string[]
}

/** Liest eine .epru (Text) – das Dokument mit der Platine wird zum Board, der Schaltplan zu Board.schematic. */
export function importEasyedaProText(text: string, name: string, opts: ProImportOptions = {}): Board {
  return importEasyedaProDocs(parseDocs(text), name, opts)
}

/** Wie importEasyedaProText, aber mit schon zerlegten Dokumenten (auch aus der älteren .epro, siehe eproV2.ts). */
export function importEasyedaProDocs(docs: Doc[], name: string, opts: ProImportOptions = {}): Board {
  const pcbs = docs.filter(d => d.docType === 'PCB').sort((a, b) => b.objs.length - a.objs.length)
  const pcb = pcbs[0]
  if (!pcb || !pcb.objs.some(o => /^(COMPONENT|LINE|POLY|VIA|PAD)$/.test(o.type))) {
    // nur Schaltplan: leere Platine mit dem Schaltplan (Bauteile kommen mit „Auf die Platine" dazu)
    const sr = importEasyedaProSchematic(docs, { sheetTitles: opts.sheetTitles })
    if (!sr.schematic) throw new Error('Dieses EasyEDA-Projekt enthält keine Platine (nur Bibliotheksteile oder einen leeren Schaltplan).')
    const b = emptyBoard(name)
    b.source = 'easyeda'
    b.schematic = withFootprints(sr.schematic, docs)
    b.warnings = [...(opts.warnings ?? []), 'Das Projekt enthält nur einen Schaltplan – die Platine ist leer. Im Schaltplan mit „Auf die Platine" die Bauteile übernehmen.', ...sr.warnings.map(w => 'Schaltplan: ' + w)]
    return b
  }
  const byId = new Map(docs.map(d => [d.uuid, d]))
  const warnings: string[] = []
  if (pcbs.filter(d => d.objs.some(o => o.type === 'COMPONENT' || o.type === 'LINE')).length > 1) warnings.push('Das Projekt enthält mehrere Platinen – geöffnet ist die umfangreichste.')

  // Lagen
  const layerOf = new Map<number, string>(), copperIds: [number, string][] = []
  let inner = 0
  for (const o of pcb.objs) {
    if (o.type !== 'LAYER') continue
    const id = num(o.d.layerId ?? JSON.parse(o.id || '[0,0]')[1]), t = str(o.d.layerType)
    if (t === 'MULTI') { layerOf.set(id, '*'); continue }
    if (t === 'INNER' || t === 'SIGNAL' || t === 'PLANE') { if (o.d.use) { const n = `In${++inner}.Cu`; layerOf.set(id, n); copperIds.push([id, n]) } continue }
    if (LAYERS[t]) layerOf.set(id, LAYERS[t])
  }
  for (const [id, l] of [[1, 'F.Cu'], [2, 'B.Cu'], [3, 'F.SilkS'], [4, 'B.SilkS'], [11, 'Edge.Cuts'], [12, '*']] as [number, string][]) if (!layerOf.has(id)) layerOf.set(id, l)
  const copperLayers = ['F.Cu', ...copperIds.sort((a, b) => a[0] - b[0]).map(c => c[1]), 'B.Cu']
  const L = (id: unknown) => layerOf.get(num(id)) ?? ''
  const isCu = (l: string) => l.endsWith('.Cu')

  // Netze
  const nets: string[] = ['']
  const netIdx = new Map<string, number>([['', 0]])
  const net = (n: unknown): number => { const s = str(n); if (!s) return 0; let i = netIdx.get(s); if (i === undefined) { i = nets.length; nets.push(s); netIdx.set(s, i) } return i }
  for (const o of pcb.objs) if (o.type === 'NET') { try { net((JSON.parse(o.id) as unknown[])[1]) } catch { /* ohne Namen */ } }

  // Zuordnungen je Bauteil: Attribute und Pad-Netze
  const attrs = new Map<string, Rec[]>(), padNets = new Map<string, Map<string, number>>()
  for (const o of pcb.objs) {
    if (o.type === 'ATTR') { const p = str(o.d.parentId); if (p) { const l = attrs.get(p) ?? []; l.push(o.d); attrs.set(p, l) } }
    else if (o.type === 'PAD_NET') {
      let id: unknown[]; try { id = JSON.parse(o.id) as unknown[] } catch { continue }
      const m = padNets.get(str(id[1])) ?? new Map<string, number>(); padNets.set(str(id[1]), m)
      const n = net(o.d.padNet); m.set('e:' + str(id[3]), n); if (!m.has('n:' + str(id[2]))) m.set('n:' + str(id[2]), n)
    }
  }

  const graphics: Graphic[] = [], texts: TextItem[] = [], tracks: Track[] = [], vias: Via[] = [], zones: Zone[] = [], pours: Pour[] = [], footprints: Footprint[] = []
  const edge: Shape[] = [], cutouts: Vec2[][] = []
  const skipped = new Map<string, number>()
  const skip = (t: string) => skipped.set(t, (skipped.get(t) ?? 0) + 1)

  // ---------- Bauteile ----------
  let bottomParts = 0, polyPads = 0
  for (const o of pcb.objs) {
    if (o.type !== 'COMPONENT') continue
    const a = attrs.get(o.id) ?? [], av = (k: string) => str(a.find(x => x.key === k)?.value)
    const fpDoc = byId.get(av('Footprint')), dev = byId.get(av('Device'))
    const devMeta = dev?.objs.find(x => x.type === 'META')?.d ?? {}
    // Angaben am platzierten Bauteil (z. B. „Add into BOM: no") gehen denen des Bauteiltyps vor
    const da = { ...((devMeta.attributes ?? {}) as Rec), ...((o.d.attrs ?? {}) as Rec) } as Rec
    const back = L(o.d.layerId) === 'B.Cu'; if (back) bottomParts++
    const at = P(o.d.x, o.d.y), rot = ((num(o.d.angle) % 360) + 360) % 360
    // Bauteil-lokal (mil, y oben) → Platine: unten gespiegelt an der y-Achse des Bauteils
    const T = (p: Vec2): Vec2 => { const q = rotate({ x: back ? -p.x : p.x, y: p.y }, rot); return { x: at.x + q.x, y: at.y + q.y } }
    const fpName = str(fpDoc?.objs.find(x => x.type === 'ATTR' && x.d.key === 'Footprint')?.d.value) || str(fpDoc?.objs.find(x => x.type === 'META')?.d.title)
    const props: Record<string, string> = {}
    if (str(da['Supplier Part'])) props.LCSC = str(da['Supplier Part'])
    if (str(da['Manufacturer Part'])) props.MPN = str(da['Manufacturer Part'])
    if (str(da.Manufacturer)) props.Manufacturer = str(da.Manufacturer)
    if (str(da.Datasheet)) props.Datasheet = str(da.Datasheet)
    if (str(da['JLCPCB Part Class'])) props['JLCPCB Part Class'] = str(da['JLCPCB Part Class'])
    if (str(da['3D Model Title'])) props['3D Model Title'] = str(da['3D Model Title'])
    // Wert: eigener Wert, sonst Bauteilname bzw. Hersteller-Teilenummer – die LCSC-Bezeichnung ist oft eine chinesische Beschreibung
    const value = av('Value') || str(da.Value) || str(devMeta.title) || str(da['Manufacturer Part']) || str(da['LCSC Part Name'])
    const f: Footprint = {
      ref: av('Designator'), value, lib: fpName ? 'EasyEDA:' + fpName : '', at, rot, side: back ? 'bottom' : 'top',
      pads: [], graphics: [], localGraphics: [], texts: [], models: [], props,
      // Nicht in der Stückliste heißt bei EasyEDA: wird nicht bestückt – also auch nicht in der fertigen Platine (3D, Bestückung)
      dnp: /^no$/i.test(str(da['Convert to PCB'])) || /^no$/i.test(str(da['Add into BOM'])), excludeFromBom: /^no$/i.test(str(da['Add into BOM'])), excludeFromPos: false, tht: false
    }
    polyPads += fillFootprint(f, fpDoc, { L, copperLayers, T, back, rot, pn: padNets.get(o.id) })
    // sichtbare Beschriftung (Bezeichner) an ihrer Stelle auf der Platine
    for (const x of a) if (x.valueVisible && x.x !== null && x.y !== null && str(x.value) && x.key === 'Designator') {
      const lay = L(x.layerId) || (back ? 'B.SilkS' : 'F.SilkS')
      f.texts.push(textOf(x, lay, p => p, 0, str(x.value), lay.startsWith('B.')))
    }
    if (!fpDoc) warnings.push(`Bauteil ${f.ref || '?'}: Footprint fehlt in der Projektdatei.`)
    footprints.push(f)
  }
  if (bottomParts) warnings.push(`${bottomParts} Bauteil(e) auf der Unterseite: Pad-Lage und Drehung bitte ansehen – die Spiegelung konnte ohne Beispieldatei nicht gegengeprüft werden.`)
  if (polyPads) warnings.push(`${polyPads} frei geformte Pads sind als Rechteck über ihre Ausdehnung übernommen.`)

  // ---------- freie Objekte der Platine ----------
  const I = (p: Vec2) => p
  for (const o of pcb.objs) {
    const d = o.d, lay = L(d.layerId)
    if (o.type === 'LINE') {
      const a = P(d.startX, d.startY), b = P(d.endX, d.endY), w = Math.max(mm(d.width), 0.01)
      if (isCu(lay)) tracks.push({ layer: lay, a, b, w, net: net(d.netName) })
      else if (lay === 'Edge.Cuts') edge.push({ t: 'line', a, b, w: 0 })
      else if (lay && lay !== '*') graphics.push({ layer: lay, shape: { t: 'line', a, b, w } })
    } else if (o.type === 'ARC') {
      const a = P(d.startX, d.startY), b = P(d.endX, d.endY), w = Math.max(mm(d.width), 0.01)
      const pts = [a, ...arcTo(a, b, num(d.arcAngle ?? d.angle))], m = pts[Math.floor(pts.length / 2)]
      if (isCu(lay)) tracks.push({ layer: lay, a, b, m: pts.length > 2 ? m : undefined, w, net: net(d.netName) })
      else if (lay === 'Edge.Cuts') pts.slice(1).forEach((p, k) => edge.push({ t: 'line', a: pts[k], b: p, w: 0 }))
      else if (lay && lay !== '*') pts.slice(1).forEach((p, k) => graphics.push({ layer: lay, shape: { t: 'line', a: pts[k], b: p, w } }))
    } else if (o.type === 'VIA') {
      vias.push({ at: P(d.centerX, d.centerY), d: mm(d.viaDiameter), drill: mm(d.holeDiameter), net: net(d.netName) })
    } else if (o.type === 'POLY' || o.type === 'FILL') {
      const fill = o.type === 'FILL'
      if (lay === 'Edge.Cuts') { for (const lp of pathLoops(d.path)) { if (lp.closed) lp.pts.forEach((p, k) => edge.push({ t: 'line', a: p, b: lp.pts[(k + 1) % lp.pts.length], w: 0 })); else lp.pts.slice(1).forEach((p, k) => edge.push({ t: 'line', a: lp.pts[k], b: p, w: 0 })) } }
      else if (lay === '*' && fill) { for (const lp of pathLoops(d.path)) if (lp.closed) cutouts.push(lp.pts) } // Fräsbereich über alle Lagen
      else if (isCu(lay)) {
        if (fill) zones.push({ layer: lay, net: net(d.netName), polys: pathLoops(d.path).filter(l => l.closed).map(l => l.pts), filled: true })
        else for (const lp of pathLoops(d.path)) { const pts = lp.closed ? [...lp.pts, lp.pts[0]] : lp.pts; pts.slice(1).forEach((p, k) => tracks.push({ layer: lay, a: pts[k], b: p, w: Math.max(mm(d.width), 0.01), net: net(d.netName) })) }
      } else if (lay) for (const s of shapesOf(d, fill, I)) graphics.push({ layer: lay, shape: s })
    } else if (o.type === 'POUR') {
      const loops = pathLoops(d.path).filter(l => l.closed)
      if (isCu(lay) && loops.length) pours.push({ layer: lay, net: net(d.netName), outline: loops[0].pts, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: true, priority: num(d.pourPriority ?? d.priority) })
      else skip('Kupferfläche')
    } else if (o.type === 'STRING') {
      if (lay && lay !== '*') texts.push(textOf(d, lay, I, 0, str(d.text), lay.startsWith('B.')))
    } else if (o.type === 'PAD') {
      skip('freies Pad')
    } else if (o.type === 'REGION' || o.type === 'IMAGE' || o.type === 'TEARDROP' || o.type === 'OBJ') skip(o.type === 'IMAGE' || o.type === 'OBJ' ? 'Bild' : o.type === 'TEARDROP' ? 'Teardrop' : 'Sperrbereich')
  }
  for (const [k, n] of skipped) warnings.push(`${n} × ${k} nicht übernommen.`)
  if (pours.length) warnings.push(`${pours.length} Kupferfläche(n) mit Umriss übernommen; die Füllung wird beim ersten Bearbeiten neu berechnet (Abstände aus den Vorgaben, nicht aus der Datei).`)

  // Umriss
  const loops = chainLoops(edge, 0.05).sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))
  const outline: Vec2[][] = loops.length ? [loops[0], ...loops.slice(1), ...cutouts] : []
  if (!outline.length) {
    const bb = emptyBBox()
    for (const t of tracks) { shapeBBox({ t: 'line', a: t.a, b: t.b, w: t.w }, bb) }
    for (const f of footprints) for (const p of f.pads) shapeBBox({ t: 'line', a: p.at, b: p.at, w: Math.max(p.size.x, p.size.y) }, bb)
    if (!Number.isFinite(bb.minX)) throw new Error('Die EasyEDA-Platine ist leer.')
    outline.push([{ x: bb.minX - 1, y: bb.minY - 1 }, { x: bb.maxX + 1, y: bb.minY - 1 }, { x: bb.maxX + 1, y: bb.maxY + 1 }, { x: bb.minX - 1, y: bb.maxY + 1 }])
    warnings.push('Kein geschlossener Platinenumriss gefunden – ein Rechteck um alle Bauteile wird angenommen.')
  }
  const bbox = emptyBBox()
  for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)

  const board: Board = {
    name, source: 'easyeda', thickness: 1.6, copperLayers, copperThickness: Object.fromEntries(copperLayers.map(l => [l, 0.035])),
    outline, bbox, graphics, texts, tracks, vias, zones, pours: pours.length ? pours : undefined, footprints, nets, warnings
  }

  // Regeln aus der Datei (Maße dort in mil, auch wenn „mm" als Anzeigeeinheit eingetragen ist)
  const rule = (kind: string) => pcb.objs.filter(o => o.type === 'RULE' && o.id.includes(`"${kind}"`)).sort((a, b) => (a.d.ruleState === 'DEFAULT' ? 0 : 1) - (b.d.ruleState === 'DEFAULT' ? 0 : 1))[0]?.d.ruleContext as Rec | undefined
  const safe = rule('SAFE'), trk = rule('TRACK'), rad = rule('RADIUS')
  const clr = num((((safe?.safeSpacing as Rec[] | undefined)?.[0]?.content as number[][] | undefined)?.[0] ?? [])[0]) * MIL
  const tw = num((((trk?.track as Rec | undefined)?.content as Rec[] | undefined)?.[0] ?? {}).stroDef) * MIL
  const dflt = defaultRules(board)
  if (clr > 0 || tw > 0 || rad) {
    board.rules = {
      ...dflt, clearance: clr > 0 ? clr : dflt.clearance, trackWidth: tw > 0 ? tw : dflt.trackWidth,
      viaDia: rad && num(rad.defRadius) > 0 ? Math.round(num(rad.defRadius) * 2 * MIL * 1000) / 1000 : dflt.viaDia,
      viaDrill: rad && num(rad.defInner) > 0 ? Math.round(num(rad.defInner) * 2 * MIL * 1000) / 1000 : dflt.viaDrill,
      origin: 'aus der EasyEDA-Datei'
    }
  }
  // Schaltplan dazu und gleich gegen die Pad-Netze abgleichen
  try {
    const sr = importEasyedaProSchematic(docs, { pcbBoard: str(pcb.objs.find(o => o.type === 'META')?.d.board), sheetTitles: opts.sheetTitles })
    if (sr.schematic) {
      board.schematic = withFootprints(sr.schematic, docs)
      warnings.push(...sr.warnings.map(w => 'Schaltplan: ' + w))
      warnings.push(...compareLines(compareSchematicBoard(board), 8))
    } else warnings.push(...sr.warnings)
  } catch (e) { warnings.push(`Schaltplan nicht gelesen: ${(e as Error).message}`) }
  if (opts.warnings?.length) warnings.unshift(...opts.warnings)
  return board
}

/** .epro2 (Zip mit einer .epru) oder die .epru selbst. */
export function importEasyedaPro(bytes: Uint8Array, name: string): Board {
  if (!isZip(bytes)) return importEasyedaProText(new TextDecoder('utf-8').decode(bytes), name)
  const files = unzipSync(bytes, { filter: f => /\.epru$/i.test(f.name) })
  const key = Object.keys(files)[0]
  if (!key) throw new Error('In diesem Archiv liegt kein EasyEDA-Pro-Projekt (.epru).')
  return importEasyedaProText(strFromU8(files[key]), name)
}
