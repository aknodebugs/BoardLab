// EasyEDA Pro (Version 3): Projektdatei .epro2 (Zip) bzw. die darin liegende .epru.
// Aufbau der .epru: je Zeile  {Kopf}||{Daten}|  – ein DOCHEAD beginnt ein neues Dokument (PCB, FOOTPRINT, DEVICE, SCH_PAGE …).
// Zeilen ohne Daten sind gelöschte Objekte. Maße in mil, y nach oben, Winkel gegen den Uhrzeigersinn.
// Formen und Texte: proShapes.ts, Regeln und Lagenaufbau: proRules.ts, Schaltplan: importProSch.ts.
import { unzipSync, strFromU8 } from 'fflate'
import type { Ban, Board, Cutout, Footprint, FreeBody, Graphic, Pad, Pour, Shape, TextItem, Track, Vec2, Via, Zone } from '../model'
import { viaOn, viaSpan } from '../model'
import { add, arcPoints, circlePoints, customPad, distToLoop, distToSegment, emptyBBox, evenOdd, offsetLoops, pointInPoly, polyArea, rotate, shapeBBox, uniteAreas } from '../geom'
import { footprintName, importEasyedaProSchematic, noBomNote, partFields, partGroup, symbolPins } from './importProSch'
import { besideNote, mainsNote } from '../import/boardNotes'
import { looseEdge } from '../import/looseEdge'
import type { PinTable } from '../pinNames'
import type { Schematic } from '../schematic/schematic'
import { compareLines, compareSchematicBoard } from '../schematic/compare'
import { emptyBoard } from '../schematic/toBoard'
import { dropUnusable } from '../import/usable'
import { refillZones } from '../edit/pour'
import { contourOf } from './contour'
import { P, arcTo, dimension, fontTable, imageAreas, inTenths, mm, norm, num, pathAreas, pathLoops, pathOutline, placeText, solid, spokeRects, str, type Area, type FontTable, type Rec } from './proShapes'
import { freeBody, modelSpec } from './modell'
import { readProRules, readProStackup } from './proRules'
import { addPartVias, blankFootprint, isTht, lostNote, othersNote, padPart, pickBoard, refNote, refPoint, type Lost } from './parts'

export { pathLoops } from './proShapes'
export type { Rec } from './proShapes'
export interface Obj { type: string; id: string; d: Rec }
/** src = Datei, aus der das Dokument stammt (nur bei Projekten aus mehreren Dateien) */
export interface Doc { docType: string; uuid: string; objs: Obj[]; src?: string }

export const isEasyedaPro = (head: string) => /^\s*\{"type":"DOCHEAD"/.test(head)
export const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4
export const isSqlite = (head: string) => head.startsWith('SQLite format 3')

/**
 * Zerlegt den Text in Dokumente. Die Datei ist ein Protokoll: Ein Dokument kann mehrmals beginnen (in der .eprj2 je
 * Speicherstand, beim gemeinsamen Arbeiten je Rechner), und je Kennung gilt die Zeile mit der höchsten laufenden Nummer
 * („ticket"), bei Gleichstand die des größeren Rechnerkürzels – nicht die letzte in der Datei. Ohne Nummer zählt die Reihenfolge.
 * Eine Zeile ohne Daten löscht das Objekt, DELETE_DOC das ganze Dokument. Dieselbe uuid kann für verschiedene Dokumentarten vorkommen.
 * lost zählt unlesbare Zeilen (abgeschnittene oder beschädigte Datei).
 */
export function parseDocs(text: string, lost: Lost = { n: 0 }): Doc[] {
  interface Row { o: Obj | null; ticket: number; client: string }
  interface Open { docType: string; uuid: string; rows: Row[]; at: Map<string, number> }
  const docs = new Map<string, Open>(), newer = (a: Row, b: Row) => a.ticket < 0 || b.ticket < 0 || a.ticket > b.ticket || (a.ticket === b.ticket && a.client >= b.client)
  let doc: Open | null = null, client = ''
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('||'); if (i < 0) { if (line.trim()) lost.n++; continue }
    let rest = line.slice(i + 2); if (rest.endsWith('|')) rest = rest.slice(0, -1)
    let head: Rec, d: Rec | null = null
    try { head = JSON.parse(line.slice(0, i)) as Rec; if (rest && rest !== '""') d = JSON.parse(rest) as Rec } catch { lost.n++; continue }
    if (head.type === 'DOCHEAD') {
      if (!d) continue
      const uuid = str(d.uuid), docType = str(d.docType), key = docType + '|' + uuid
      client = str(d.client)
      doc = docs.get(key) ?? null
      if (!doc) { doc = { docType, uuid, rows: [], at: new Map() }; docs.set(key, doc) }
      continue
    }
    if (!doc) continue
    const id = str(head.id), row: Row = { o: d ? { type: str(head.type), id, d } : null, ticket: num(head.ticket, -1), client }
    if (!id) { if (d) doc.rows.push(row); continue }
    const k = doc.at.get(id)
    if (k === undefined) { doc.at.set(id, doc.rows.length); doc.rows.push(row) } else if (newer(row, doc.rows[k])) doc.rows[k] = row
  }
  return [...docs.values()].map(({ docType, uuid, rows }) => ({ docType, uuid, objs: rows.flatMap(r => r.o ? [r.o] : []) })).filter(x => !x.objs.some(o => o.type === 'DELETE_DOC' && o.d.isDelete))
}

/** Dokument nach Art und uuid. Bei Projekten aus mehreren Dateien bringt jede ihre Bauformen und Symbole selbst mit: Das eigene (src) geht vor. */
export function docIndex(docs: Doc[], src?: string): (type: string, uuid: string) => Doc | undefined {
  const m = new Map<string, Doc>()
  for (const d of docs) { const k = d.docType + '|' + d.uuid; if (!m.has(k) || (src !== undefined && d.src === src)) m.set(k, d) }
  return (type, uuid) => uuid ? m.get(type + '|' + uuid) : undefined
}
/** uuid aus Angaben wie {"name": …, "uuid": …} (neuere Dateien nennen Bauteil und Bauform nur noch so) */
export const jsonUuid = (v: unknown): string => { try { return str((JSON.parse(str(v) || '{}') as Rec).uuid) } catch { return '' } }

const LAYERS: Record<string, string> = {
  TOP: 'F.Cu', BOTTOM: 'B.Cu', TOP_SILK: 'F.SilkS', BOT_SILK: 'B.SilkS', TOP_SOLDER_MASK: 'F.Mask', BOT_SOLDER_MASK: 'B.Mask',
  TOP_PASTE_MASK: 'F.Paste', BOT_PASTE_MASK: 'B.Paste', TOP_ASSEMBLY: 'F.Fab', BOT_ASSEMBLY: 'B.Fab', OUTLINE: 'Edge.Cuts',
  DOCUMENT: 'Dwgs.User', MECHANICAL: 'Cmts.User', COMPONENT_SHAPE: 'F.Fab', COMPONENT_MARKING: 'F.Fab', MULTI: '*'
}
const flip = (l: string) => l.startsWith('F.') ? 'B.' + l.slice(2) : l.startsWith('B.') ? 'F.' + l.slice(2) : l
const isCu = (l: string) => l.endsWith('.Cu')
const layerId = (o: Obj): number => { const id = num(o.d.layerId); if (id) return id; try { return num((JSON.parse(o.id || '[0,0]') as unknown[])[1]) } catch { return 0 } }

/** Grafik eines POLY/FILL auf einer Nicht-Kupferlage */
function shapesOf(d: Rec, fill: boolean, T: (p: Vec2) => Vec2): Shape[] {
  if (fill) return pathAreas(d.path).map(a => ({ t: 'poly', pts: solid(a).map(T), w: 0, fill: true }))
  const w = Math.max(mm(d.width), 0.01)
  return pathLoops(d.path).flatMap((lp): Shape[] => {
    const pts = lp.pts.map(T)
    return lp.closed ? [{ t: 'poly', pts, w, fill: false }] : pts.slice(1).map((p, k) => ({ t: 'line', a: pts[k], b: p, w }))
  })
}

/** Lage eines Bauteils: Unterseite gespiegelt an der x-Achse des Bauteils (y umgekehrt), dann um rot gedreht und verschoben */
interface Place {
  L: (id: unknown) => string; copperLayers: string[]
  at: Vec2; rot: number; back: boolean
  /** Bezugspunkt der Bauform in ihrer Zeichnung (mm); fehlt = 0/0 */
  org?: Vec2
  fonts: FontTable
  /** Netze des Bauteils: 'e:' + Objekt oder 'n:' + Pad-Nummer */
  pn?: Map<string, number>
  /** Lötstopp-Aufweitung der Vias auf der Bestückungsseite und der Gegenseite, wenn das Via keine eigene hat (mm) */
  viaMask?: [number, number]
  /** Rand der Pastenöffnung oben und unten auf der Platine, wenn das Pad keinen eigenen hat (mil) */
  paste?: [number, number]
}
const NONE = -100 // mil: so weit verkleinert EasyEDA eine Öffnung, um sie wegzulassen (−1000, −3937)
/**
 * Ringe einer gespeicherten Füllung → Kupferstücke mit Löchern. Üblich ist ein Umriss mit lauter Löchern nebeneinander. Liegt ein Ring
 * ganz in einem Loch, ist er wieder Kupfer (Insel), darin das nächste Loch und so weiter. Löcher, die sich nur überschneiden, bleiben
 * Löcher: Mit „gerade/ungerade" entstünde dort Kupfer, das es nicht gibt. Alles andere (mehrere Umrisse) geht nach gerade/ungerade.
 */
function nested(loops: Vec2[][]): Area[] {
  const size = loops.map(l => Math.abs(polyArea(l))), box = loops.map(l => [Math.min(...l.map(p => p.x)), Math.min(...l.map(p => p.y)), Math.max(...l.map(p => p.x)), Math.max(...l.map(p => p.y))])
  if (!loops.slice(1).every((l, i) => size[i + 1] < size[0] && pointInPoly(l[0].x, l[0].y, loops[0]))) return evenOdd(loops)
  const within = (i: number, j: number) => size[i] < size[j] && box[i][0] >= box[j][0] && box[i][1] >= box[j][1] && box[i][2] <= box[j][2] && box[i][3] <= box[j][3] && loops[i].every(p => pointInPoly(p.x, p.y, loops[j]))
  const up = loops.map((_, i) => i ? loops.map((_, j) => j).filter(j => j && j !== i && within(i, j)) : [])
  if (up.every(u => !u.length)) return [{ outer: loops[0], holes: loops.slice(1) }]
  // Tiefe: 0 = Umriss, 1 = Loch, 2 = Insel …; ein Loch gehört zum kleinsten Kupferring um es herum
  const depth = up.map((u, i) => i ? u.length + 1 : 0), at = new Map<number, Area>()
  depth.forEach((d, i) => { if (d % 2 === 0) at.set(i, { outer: loops[i], holes: [] }) })
  depth.forEach((d, i) => { if (d % 2) { const home = up[i].filter(j => depth[j] % 2 === 0).sort((a, b) => size[a] - size[b])[0] ?? 0; at.get(home)!.holes.push(loops[i]) } })
  return [...at.values()]
}
/** Stück einer Versorgungsebene, wie es in der Datei steht */
interface PlanePiece { layer: string; layerId: number; net: number; areas: Area[] }
/**
 * Stücke der Versorgungsebenen → Kupferflächen. Ist die Ebene in EasyEDA aufgebaut, steht das fertige Kupfer in der Datei: das Gebiet
 * mit den Löchern um fremde Bohrungen, dazu jeder Wärmesteg als eigenes Stück. Dann gilt es so (fill), die Stege gehören zur Fläche.
 * Liegt eine fremde Bohrung mitten im Kupfer (noch nicht oder nicht neu aufgebaut), ist nur das Gebiet brauchbar und wird gegossen;
 * die Löcher fallen dabei weg, sonst blieben sie stehen, wo gar kein Via mehr liegt.
 */
function planeFills(pieces: PlanePiece[], drills: { at: Vec2; net: number; on(layer: string): boolean }[]): { layer: string; layerId: number; net: number; area: Vec2[]; fill?: Area[] }[] {
  const has = (a: Area, p: Vec2) => pointInPoly(p.x, p.y, a.outer) && !a.holes.some(h => pointInPoly(p.x, p.y, h))
  // In dem Loch liegt ein anderes Gebiet, durch eine Trennlinie abgeteilt (es füllt das Loch fast aus, ein Wärmesteg nicht)
  const parted = (h: Vec2[]) => pieces.some(q => q.areas.some(b => pointInPoly(b.outer[0].x, b.outer[0].y, h) && Math.abs(polyArea(b.outer)) > 0.5 * Math.abs(polyArea(h))))
  return [...new Set(pieces.map(p => p.layer))].flatMap(layer => {
    const all = pieces.filter(p => p.layer === layer), here = drills.filter(d => d.on(layer))
    const over = here.flatMap(d => { const q = all.filter(p => (p.net !== d.net || !d.net) && p.areas.some(a => pointInPoly(d.at.x, d.at.y, a.outer))); return q.length ? [q.some(p => p.areas.some(a => has(a, d.at)))] : [] })
    const ready = over.length > 0 && !over.includes(true)
    return [...new Set(all.map(p => p.net))].flatMap(net => {
      const own = all.filter(p => p.net === net), base = { layer, layerId: own[0].layerId, net }
      if (!ready) return uniteAreas(own.flatMap(p => p.areas.map(a => ({ outer: a.outer, holes: a.holes.filter(parted) }))), []).map(a => ({ ...base, area: solid(a) }))
      // Inseln innerhalb einer Fläche gehören zu ihr
      const out: { area: Vec2[]; fill: Area[] }[] = []
      for (const a of uniteAreas(own.flatMap(p => p.areas), []).sort((a, b) => Math.abs(polyArea(b.outer)) - Math.abs(polyArea(a.outer)))) {
        const g = out.find(o => pointInPoly(a.outer[0].x, a.outer[0].y, o.area)); if (g) g.fill.push(a); else out.push({ area: a.outer, fill: [a] })
      }
      return out.map(o => ({ ...base, ...o }))
    })
  })
}
/** edges: geschlossene Linien, die Bauformen auf die Umrisslage zeichnen (auf der Platine → im Bauteil) */
interface Note { offsetPads: number; oddSlots: number; special: number; fonts?: Map<string, number>; edges?: Map<Shape, Shape>; /** Sperrbereiche mit mehreren Umrissen, gelesen ist nur der erste */ bans?: number }
/** Fläche oder Sperrbereich mit mehreren Umrissen in einem Stück */
const manyLoops = (path: unknown) => Array.isArray(path) && Array.isArray(path[0]) && path.length > 1
const noFont = (note: Note, t: { font?: string }) => { if (t.font && note.fonts) note.fonts.set(t.font, (note.fonts.get(t.font) ?? 0) + 1) }
/** Angabe der Datei in mil, „nicht gesetzt" bleibt undefined */
const nOr = (v: unknown) => v === null || v === undefined || v === '' ? undefined : num(v)
/** Via offen (nicht vom Lötstopp bedeckt)? Bleibt mit der Aufweitung etwas vom Kupfer frei, ist es offen. */
const viaOpen = (dia: number, own: unknown, rule: number) => dia + 2 * (nOr(own) === undefined ? rule : mm(own)) > 0.05

/** Punkt der Bauform → Bauteilsystem (Bezugspunkt abgezogen, auf der Unterseite gespiegelt) */
const inPart = (c: Place) => (p: Vec2): Vec2 => { const x = p.x - (c.org?.x ?? 0), y = p.y - (c.org?.y ?? 0); return { x, y: c.back ? -y : y } }

/** Bezugspunkt einer Bauform (Leinwand-Ursprung) und wie weit er versetzt werden musste, siehe refPoint */
function refOf(fpDoc: Doc | undefined): { org: Vec2; moved: Vec2 } {
  const objs = fpDoc?.objs ?? [], canvas = objs.find(o => o.type === 'CANVAS')?.d, set = P(canvas?.originX, canvas?.originY)
  const org = refPoint(set, objs.filter(o => o.type === 'PAD').map(o => P(o.d.centerX, o.d.centerY)), objs.filter(o => o.type === 'POLY' || o.type === 'FILL').flatMap(o => pathLoops(o.d.path).flatMap(l => l.pts)))
  return { org, moved: { x: org.x - set.x, y: org.y - set.y } }
}

/** PAD-Datensatz → Pad (Koordinaten im Bauteil und auf der Platine). null: ohne Kupfer und ohne Bohrung. */
function padOf(d: Rec, c: Place, note: Note): Pad | null {
  const mir = inPart(c)
  const lay = c.L(d.layerId), hole = (d.hole ?? null) as Rec | null, dp = (d.defaultPad ?? {}) as Rec, kind = str(dp.padType).toUpperCase()
  let hw = hole ? mm(hole.width) : 0, hh = hole ? mm(hole.height) : 0
  const drilled = hw > 0.01 || hh > 0.01
  if (drilled) { hw = hw || hh; hh = hh || hw; if (hole?.holeType === 'ROUND') hw = hh } // beim Rundloch gilt die Höhe
  // centerX/Y ist die Mitte des Kupfers, die Bohrung kann dagegen versetzt sein (im System des Pads)
  const off = P(d.padOffsetX, d.padOffsetY), ang = num(d.padAngle), origin = P(d.centerX, d.centerY)
  const hasOff = drilled && Math.hypot(off.x, off.y) > 0.01, holeAt = hasOff ? add(origin, rotate(off, ang)) : origin
  let centre = origin
  let size = { x: mm(dp.width), y: mm(dp.height) }, shape: Pad['shape'] = 'circle', rratio = 0, rot = c.back ? -ang : ang, poly: Vec2[] | undefined
  if (kind === 'RECT') { rratio = Math.min(0.5, Math.max(0, num(dp.radius) / 100)); shape = rratio > 0 ? 'roundrect' : 'rect' }
  else if (kind === 'OVAL') shape = 'oval'
  else if (kind === 'ELLIPSE' && Math.abs(size.x - size.y) > 1e-3) poly = circlePoints({ x: 0, y: 0 }, 1, 96).map(p => ({ x: p.x * size.x / 2, y: p.y * size.y / 2 }))
  else if (kind === 'NGON') {
    const n = Math.max(3, Math.round(num(dp.sides ?? dp.edges ?? dp.edgeNum, 8))), r = mm(dp.diameter ?? dp.width) / 2
    if (r > 0) poly = circlePoints({ x: 0, y: 0 }, r, n)
  } else if (kind === 'POLYGON') {
    // Umriss in Koordinaten der Bauform; als Bezugspunkt bleibt die Pad-Mitte der Datei
    const area = pathAreas(dp.path).sort((a, b) => Math.abs(polyArea(b.outer)) - Math.abs(polyArea(a.outer)))[0]
    if (area) {
      const o = solid(area)
      if (!drilled && !pointInPoly(centre.x, centre.y, area.outer)) { // Bezugspunkt außerhalb (etwa 0/0): Mitte der Ausdehnung
        const xs = o.map(p => p.x), ys = o.map(p => p.y)
        centre = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
      }
      const z = mir(centre)
      poly = o.map(p => { const q = mir(p); return { x: q.x - z.x, y: q.y - z.y } })
      rot = 0
    }
  }
  if (poly) { const cp = customPad(poly); shape = cp.shape; size = cp.size }
  if (!poly && !(size.x > 0 && size.y > 0)) { if (!drilled) return null; size = { x: Math.max(hw, 0.01), y: Math.max(hh, 0.01) }; shape = Math.abs(hw - hh) > 0.01 ? 'oval' : 'circle' }
  // Bohrung: Breite entlang der x-Achse des Pads; relativeAngle dreht sie gegen das Pad, bei eigener Form gilt der Winkel zur Bauform
  let drill: Pad['drill']
  if (drilled) {
    const rel = norm(num(d.relativeAngle) + (kind === 'POLYGON' ? ang : 0)) % 180, swap = rel >= 45 && rel < 135
    if (Math.abs(hw - hh) > 0.01 && Math.min(rel % 90, 90 - rel % 90) > 1) note.oddSlots++
    const [x, y] = swap ? [hh, hw] : [hw, hh]
    drill = Math.abs(x - y) > 0.01 ? { d: x, w: y } : { d: Math.max(x, y) }
    const local = mir(centre), h = mir(holeAt), dv = rotate({ x: h.x - local.x, y: h.y - local.y }, -rot)
    if (Math.hypot(dv.x, dv.y) > 0.01) { drill.off = dv; if (hasOff) note.offsetPads++ }
  }
  if (Array.isArray(d.specialPad) && d.specialPad.length) note.special++
  const np = drilled && d.plated === false, all = drilled || lay === '*', side = c.back ? flip(lay) : lay, pre = side === 'B.Cu' ? 'B' : 'F'
  // Ein Loch ohne Kupfer ist nur im Lötstopp offen; Innenlagen, auf denen der Ring ausgeblendet ist, tragen nur die Hülse
  const bare = np || !drilled || !Array.isArray(d.unusedInnerLayers) ? [] : d.unusedInnerLayers.map(c.L).filter(l => l.startsWith('In') && c.copperLayers.includes(l))
  const layers = np ? ['F.Mask', 'B.Mask'] : all ? [...c.copperLayers.filter(l => !bare.includes(l)), 'F.Mask', 'B.Mask'] : isCu(side) && !/^[FB]\./.test(side) ? [side] : [pre + '.Cu', pre + '.Mask', pre + '.Paste']
  const drop = (l: string) => { const i = layers.indexOf(l); if (i >= 0) layers.splice(i, 1) }
  // Lötstopp und Paste: eigene Aufweitung des Pads in mil je Seite der Datei; stark negativ = keine Öffnung
  const sides: [string, number | undefined, number | undefined][] = [
    [c.back ? 'B' : 'F', nOr(d.topSolderExpansion), nOr(d.topPasteExpansion)], [c.back ? 'F' : 'B', nOr(d.bottomSolderExpansion), nOr(d.bottomPasteExpansion)]]
  let grow: number | undefined, paste: number | undefined
  for (const [s, mask, ownPaste] of sides) {
    if (!all && s !== pre) continue
    const pst = ownPaste ?? (all ? undefined : c.paste?.[s === 'F' ? 0 : 1])
    if (mask !== undefined) { if (mask <= NONE) drop(s + '.Mask'); else grow = Math.max(grow ?? -Infinity, mm(mask)) }
    if (pst !== undefined) { if (pst <= NONE) drop(s + '.Paste'); else if (pst) paste = mm(pst) }
  }
  if (str(d.padType) === 'TEST' || str(d.padType) === 'MARKER') { drop('F.Paste'); drop('B.Paste') }
  // eigener Anschluss an Kupferflächen (sonst gilt die Regel der Fläche)
  const mode = str(d.connectMode), gap = nOr(d.spokeSpace), width = nOr(d.spokeWidth)
  const join: Pad['join'] = mode === 'DIRECT' ? { how: 'solid' } : mode === 'NON_CONNECT' ? { how: 'none' } : mode === 'DIVERGENCE' ? { how: 'relief', ...(gap ? { gap: mm(gap) } : {}), ...(width ? { width: mm(width) } : {}) } : undefined
  const local = mir(centre)
  return {
    num: str(d.num), type: drilled ? (np ? 'np_thru' : 'thru') : 'smd', shape, at: add(c.at, rotate(local, c.rot)), local, rot: norm(rot + c.rot),
    size, rratio, ...(drill ? { drill } : {}), ...(poly ? { poly } : {}), layers, ...(grow !== undefined ? { maskGrow: grow } : {}), ...(paste !== undefined ? { pasteMargin: paste } : {}),
    ...(join ? { join } : {}), ...(bare.length ? { bare } : {}), net: 0
  }
}

/** Verbote eines Sperrbereichs. Ältere Dateien nennen Nummern: 1 Bahnen und Flächen, 2 Bauteile, 3 Vias, 4 Kupferflächen und Ebenen, 5 Bahnen, 6 gezeichnete Flächen, 7 Kupferflächen, 8 Ebenen */
function bansOf(d: Rec, layer: string, copperLayers: string[], planes: Set<string>): { layer: string; bans: Ban[] }[] {
  const kinds = (Array.isArray(d.prohibitType) ? d.prohibitType : [d.prohibitType]).map(k => str(k).toUpperCase()), has = (...k: string[]) => k.some(x => kinds.includes(x))
  const rest: Ban[] = [...(has('TRACK', 'WIRE', 'LINE', '1', '5') ? ['track' as const] : []), ...(has('VIA', '3') ? ['via' as const] : []), ...(has('COMPONENT', 'DEVICE', '2') ? ['part' as const] : [])]
  // Kupferflächen auf Signallagen und Versorgungsebenen sperrt EasyEDA getrennt
  const pour = has('COPPER', 'POUR', '4', '7'), plane = has('PLANE', '4', '8'), hit = (layer === '*' ? copperLayers : [layer]).filter(l => planes.has(l) ? plane : pour)
  if (!hit.length) return rest.length ? [{ layer, bans: rest }] : []
  if (layer !== '*' || hit.length === copperLayers.length) return [{ layer, bans: [...rest, 'pour'] }]
  return [...(rest.length ? [{ layer, bans: rest }] : []), ...hit.map(l => ({ layer: l, bans: ['pour' as const] }))]
}

/** Pads, Grafik und Texte eines FOOTPRINT-Dokuments an ein Bauteil hängen. Ausfräsungen der Bauform liegen danach auf Edge.Cuts.
 *  Zurück kommen die Vias der Bauform, die in keinem Pad liegen, ihre Sperrbereiche und offene Linien des Platinenumrisses (Steckkante). */
function fillFootprint(f: Footprint, fpDoc: Doc | undefined, c: Place, note: Note, planes = new Set<string>()): { vias: Via[]; regions: Cutout[]; edge: Vec2[][] } {
  const mir = inPart(c), T = (p: Vec2): Vec2 => add(c.at, rotate(mir(p), c.rot)), lin = (v: Vec2): Vec2 => rotate(c.back ? { x: v.x, y: -v.y } : v, c.rot)
  const side = (l: string) => c.back ? flip(l) : l
  const put = (layer: string, local: Shape[], abs: Shape[]) => { for (const shape of local) f.localGraphics.push({ layer, shape }); for (const shape of abs) f.graphics.push({ layer, shape }) }
  const vias: (Via & { openTop?: boolean; openBottom?: boolean })[] = [], regions: Cutout[] = [], edge: Vec2[][] = []
  let test = 0, marker = 0
  for (const e of fpDoc?.objs ?? []) {
    const d = e.d
    if (e.type === 'PAD') {
      const p = padOf(d, c, note); if (!p) continue
      p.net = c.pn?.get('e:' + e.id) ?? c.pn?.get('n:' + p.num) ?? 0
      if (str(d.padType) === 'TEST') test++
      if (str(d.padType) === 'MARKER') marker++
      f.pads.push(p)
    } else if (e.type === 'VIA') {
      const dia = mm(d.viaDiameter), [front, rear] = c.viaMask ?? [-25.4, -25.4], a = viaOpen(dia, d.topSolderExpansion, front), b = viaOpen(dia, d.bottomSolderExpansion, rear)
      const openTop = c.back ? b : a, openBottom = c.back ? a : b
      vias.push({ at: T(P(d.centerX, d.centerY)), d: dia, drill: mm(d.holeDiameter), net: c.pn?.get('e:' + e.id) ?? 0, ...(openTop ? { openTop, tentTop: false } : {}), ...(openBottom ? { openBottom, tentBottom: false } : {}) })
    } else if (e.type === 'POLY' || e.type === 'FILL') {
      const lay = c.L(d.layerId), fill = e.type === 'FILL'; if (!lay) continue
      if (lay === '*' || lay === 'Edge.Cuts') { // Ausfräsung in der Bauform
        const all = pathLoops(d.path), loops = all.filter(l => l.closed && l.pts.length > 2)
        if (lay === 'Edge.Cuts') edge.push(...all.filter(l => !l.closed && l.pts.length > 1).map(l => l.pts.map(T)))
        const cut = (g: (p: Vec2) => Vec2): Shape[] => loops.map(l => ({ t: 'poly', pts: l.pts.map(g), w: 0.05, fill: false }))
        if (fill || lay === 'Edge.Cuts') { const a = cut(mir), b = cut(T); put('Edge.Cuts', a, b); if (!fill) b.forEach((q, i) => note.edges?.set(q, a[i])) }
        continue
      }
      put(side(lay), shapesOf(d, fill, mir), shapesOf(d, fill, T))
    } else if (e.type === 'REGION') {
      const lay = c.L(d.layerId), o = pathOutline(d.path); if (!o || (!isCu(lay) && lay !== '*') || str(d.regionType) === 'CONSTRAINT') continue
      if (manyLoops(d.path)) note.bans = (note.bans ?? 0) + 1
      for (const b of bansOf(d, side(lay), c.copperLayers, planes)) regions.push({ ...b, poly: o.map(T), ...(f.ref ? { part: f.ref } : {}) })
    } else if (e.type === 'STRING' || e.type === 'IMAGE') {
      const lay = c.L(d.layerId); if (!lay || lay === '*') continue
      const bottom = lay.startsWith('B.')
      if (e.type === 'IMAGE') { const as = imageAreas(d, bottom); const s = (g: (p: Vec2) => Vec2): Shape[] => as.map(a => ({ t: 'poly', pts: solid(a).map(g), w: 0, fill: true })); put(side(lay), s(mir), s(T)); continue }
      const t = placeText(d, str(d.text), side(lay), T(P(d.x, d.y)), bottom, c.fonts, lin); noFont(note, t)
      if (t.item) f.texts.push(t.item)
      for (const a of t.areas ?? []) f.graphics.push({ layer: side(lay), shape: { t: 'poly', pts: solid(a), w: 0, fill: true } })
    }
  }
  const rest = addPartVias(f, vias, c.copperLayers).map(({ openTop: _t, openBottom: _b, ...v }): Via => v)
  f.tht = isTht(f.pads)
  // einzelner Prüf-Kontakt oder Passermarke (ältere Dateien nennen auch „Mark-Point" einen Prüfpunkt)
  if (test + marker && test + marker === f.pads.length) f.role = marker || /mark|fid/i.test(f.lib.split(':').pop() + ' ' + f.ref) ? 'fiducial' : 'test'
  return { vias: rest, regions, edge }
}

/** Lagen eines Footprint-Dokuments (eigene LAYER-Zeilen, sonst die üblichen Nummern) */
function fpLayers(fpDoc: Doc): (id: unknown) => string {
  const m = new Map<number, string>([[1, 'F.Cu'], [2, 'B.Cu'], [3, 'F.SilkS'], [4, 'B.SilkS'], [5, 'F.Mask'], [6, 'B.Mask'], [7, 'F.Paste'], [8, 'B.Paste'], [9, 'F.Fab'], [10, 'B.Fab'], [11, 'Edge.Cuts'], [12, '*'], [13, 'Dwgs.User'], [48, 'F.Fab'], [49, 'F.Fab']])
  for (const o of fpDoc.objs) if (o.type === 'LAYER') { const l = LAYERS[str(o.d.layerType)]; if (l) m.set(layerId(o), l) }
  return (id: unknown) => m.get(num(id)) ?? ''
}

/** Footprint aus der Projektdatei als Bibliotheksteil (Ursprung 0/0, oben, ohne Netze) – für „Auf die Platine". */
export function libFootprintFromDoc(fpDoc: Doc, lib: string): Footprint {
  const f = blankFootprint('', lib)
  fillFootprint(f, fpDoc, { L: fpLayers(fpDoc), copperLayers: ['F.Cu', 'B.Cu'], at: { x: 0, y: 0 }, org: refOf(fpDoc).org, back: false, rot: 0, fonts: new Map() }, { offsetPads: 0, oddSlots: 0, special: 0 })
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
  /** Kennung (siehe listEasyedaBoards) oder Name der Platine, wenn die Datei mehrere enthält; sonst die umfangreichste */
  pcb?: string
}

/** dünnster Stift, mit dem EasyEDA Kupferflächen zeichnet (8 mil) */
const PEN_MIN = 8 * 0.0254
/**
 * Gespeicherte Füllung einer Kupferfläche → Kupfer. Die Datei nennt die Linie, auf der EasyEDA den Rand mit einem runden Stift
 * nachzieht (so breit wie die kleinste Stegbreite der Fläche, mindestens 8 mil); das Kupfer reicht eine halbe Stiftbreite weiter.
 * Nachgemessen am Vorschaubild des Programms und an den Abständen in sieben Projekten: Der Rand der Datei liegt um 0,1 mm weiter
 * von fremdem Kupfer weg als die Regel verlangt, mit dem Stift stimmt es genau. Liegt er schon im Regelabstand, ist nichts zu tun.
 * Der sicherste Zeuge ist der gezeichnete Umriss: Die Linie bleibt genau eine halbe Stiftbreite innerhalb (nachgemessen: 4,00 mil bei
 * 8 mil, 5,00 mil bei 10 mil) – das gilt auch, wenn die Abstandsregel erst nach dem Gießen geändert wurde.
 */
function inked(areas: { outer: Vec2[]; holes: Vec2[][] }[], pour: Pour, fine: number, board: Board): { outer: Vec2[]; holes: Vec2[][] }[] {
  const pen = Math.max(fine, PEN_MIN) / 2, rings = areas.flatMap(a => [a.outer, ...a.holes])
  const rand = Math.min(...areas.flatMap(a => a.outer.map(p => distToLoop(p, pour.outline))))
  if (Math.abs(rand - pen) < 0.1 * pen) return evenOdd(offsetLoops(rings, pen))
  const round = [...board.vias.filter(v => v.net !== pour.net && viaOn(v, pour.layer, board)).map(v => ({ at: v.at, r: v.d / 2 })), ...board.tracks.filter(t => t.layer === pour.layer && t.net !== pour.net).map(t => ({ at: t.a, r: t.w / 2 }))]
  const step = Math.max(1, Math.floor(round.length / 80)), near = round.filter((_, i) => i % step === 0).map(o => Math.min(...rings.map(l => distToLoop(o.at, l))) - o.r).filter(d => d > 0 && d < pour.clearance + pen + 0.1).sort((a, b) => a - b)
  if (near.length && near[near.length >> 1] < pour.clearance + pen / 2) return areas
  return evenOdd(offsetLoops(rings, pen))
}

/** Leiterbahnen und Vias, deren Kupfer der Platinenkante näher kommt als limit (mm) */
function nearEdge(board: Board, limit: number): number {
  const loops = board.outline.filter(l => l.length > 2), gap = (a: Vec2, b: Vec2) => { let d = Infinity; for (const l of loops) { d = Math.min(d, distToLoop(a, l), distToLoop(b, l)); for (const p of l) d = Math.min(d, distToSegment(p, a, b)) } return d }
  const close = (pts: Vec2[], w: number) => pts.slice(1).some((p, i) => gap(pts[i], p) - w / 2 < limit - 1e-3)
  return board.tracks.filter(t => close(t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b], t.w)).length + board.vias.filter(v => close([v.at, v.at], v.d)).length
}

export interface ProPcb { uuid: string; title: string; parts: number; objects: number }
/** Platinen des Projekts, die umfangreichste zuerst; leere bleiben weg. */
export function listProPcbs(docs: Doc[]): ProPcb[] {
  return docs.filter(d => d.docType === 'PCB' && d.objs.some(o => /^(COMPONENT|LINE|POLY|VIA|PAD)$/.test(o.type)))
    .map(d => ({ uuid: d.uuid, title: str(d.objs.find(o => o.type === 'META')?.d.title), parts: d.objs.filter(o => o.type === 'COMPONENT').length, objects: d.objs.length }))
    .sort((a, b) => b.objects - a.objects)
}

/** Liest eine .epru (Text) – das Dokument mit der Platine wird zum Board, der Schaltplan zu Board.schematic. */
export function importEasyedaProText(text: string, name: string, opts: ProImportOptions = {}): Board {
  const lost: Lost = { n: 0 }, docs = parseDocs(text, lost)
  return importEasyedaProDocs(docs, name, { ...opts, warnings: [...lostNote(lost), ...(opts.warnings ?? [])] })
}

const BOARD_COLORS: Record<string, string> = { green: 'green', blue: 'blue', red: 'red', black: 'black', white: 'white', yellow: 'yellow', purple: 'purple' }

/** Wie importEasyedaProText, aber mit schon zerlegten Dokumenten (auch aus der älteren .epro, siehe eproV2.ts). */
export function importEasyedaProDocs(docs: Doc[], name: string, opts: ProImportOptions = {}): Board {
  const pcbs = listProPcbs(docs), pick = pickBoard(pcbs, opts.pcb, p => p.uuid)
  const pcb = pick && docs.find(d => d.docType === 'PCB' && d.uuid === pick.uuid), find = docIndex(docs, pcb?.src)
  if (!pcb) {
    // nur Schaltplan: leere Platine mit dem Schaltplan (Bauteile kommen mit „Auf die Platine" dazu)
    const sr = importEasyedaProSchematic(docs, { sheetTitles: opts.sheetTitles })
    if (!sr.schematic) throw new Error('Dieses EasyEDA-Projekt enthält keine Platine (nur Bibliotheksteile oder einen leeren Schaltplan).')
    const b = emptyBoard(name)
    b.source = 'easyeda'
    b.schematic = withFootprints(sr.schematic, docs)
    b.warnings = [...(opts.warnings ?? []), 'Das Projekt enthält nur einen Schaltplan – die Platine ist leer. Im Schaltplan mit „Auf die Platine" die Bauteile übernehmen.', ...sr.warnings.map(w => 'Schaltplan: ' + w)]
    return b
  }
  const warnings: string[] = pcbs.length > 1 ? [othersNote(pcbs, pick)] : []

  // ---------- Lagen ----------
  const layerOf = new Map<number, string>(), inner: { id: number; plane: boolean; name: string }[] = []
  for (const o of pcb.objs) {
    if (o.type !== 'LAYER') continue
    const id = layerId(o), t = str(o.d.layerType)
    if (t === 'INNER' || t === 'SIGNAL' || t === 'PLANE') { if (o.d.use) inner.push({ id, plane: t === 'PLANE', name: str(o.d.layerName) }) }
    else if (LAYERS[t]) layerOf.set(id, LAYERS[t])
  }
  for (const [id, l] of [[1, 'F.Cu'], [2, 'B.Cu'], [3, 'F.SilkS'], [4, 'B.SilkS'], [11, 'Edge.Cuts'], [12, '*']] as [number, string][]) if (!layerOf.has(id)) layerOf.set(id, l)
  inner.sort((a, b) => a.id - b.id).forEach((l, i) => layerOf.set(l.id, `In${i + 1}.Cu`))
  const copper: [number, string][] = [[1, 'F.Cu'], ...inner.map((l, i): [number, string] => [l.id, `In${i + 1}.Cu`]), [2, 'B.Cu']]
  const copperLayers = copper.map(c => c[1])
  const L = (id: unknown) => layerOf.get(num(id)) ?? '', planes = new Set(inner.flatMap(l => l.plane ? [layerOf.get(l.id)!] : []))

  // ---------- Netze ----------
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
    } else if (o.type === 'FOOTPRINT_NET') { // Netz eines Vias innerhalb der Bauform
      let id: unknown[]; try { id = JSON.parse(o.id) as unknown[] } catch { continue }
      const m = padNets.get(str(id[1])) ?? new Map<string, number>(); padNets.set(str(id[1]), m); m.set('e:' + str(id[2]), net(o.d.net))
    }
  }

  const rules = readProRules(pcb.objs), stack = readProStackup(pcb.objs, copper), fonts = fontTable(find('FONT', 'FONT')?.objs ?? [])
  warnings.push(...stack.warnings)
  const graphics: Graphic[] = [], texts: TextItem[] = [], tracks: Track[] = [], vias: Via[] = [], zones: Zone[] = [], footprints: Footprint[] = []
  const edge: Shape[] = [], cutouts: Vec2[][] = [], pourCutouts: NonNullable<Board['pourCutouts']> = []
  const skipped = new Map<string, number>()
  const skip = (t: string) => skipped.set(t, (skipped.get(t) ?? 0) + 1)
  const note: Note = { offsetPads: 0, oddSlots: 0, special: 0, fonts: new Map(), edges: new Map() }

  // ---------- Bauteile ----------
  /** ohne „Convert to PCB: no“: nicht bestückt nur wegen der fehlenden Stückliste */
  const assumed = new Set<Footprint>(), noBom: string[] = [], noFootprint: string[] = [], movedRef: string[] = [], pinsOf = new Map<Doc, PinTable>()
  for (const o of pcb.objs) {
    if (o.type !== 'COMPONENT') continue
    const a = attrs.get(o.id) ?? [], av = (k: string) => str(a.find(x => x.key === k)?.value)
    const ca = (o.d.attrs ?? {}) as Rec
    const dev = find('DEVICE', av('Device') || jsonUuid(ca.DeviceName)), devMeta = dev?.objs.find(x => x.type === 'META')?.d ?? {}
    // Angaben am platzierten Bauteil (z. B. „Add into BOM: no") gehen denen des Bauteiltyps vor
    const da = { ...((devMeta.attributes ?? {}) as Rec), ...ca } as Rec
    const fpDoc = find('FOOTPRINT', av('Footprint') || jsonUuid(ca.FootprintName) || str(da.Footprint))
    const back = L(o.d.layerId) === 'B.Cu', rot = norm(num(o.d.angle)), { org, moved } = refOf(fpDoc), at = add(P(o.d.x, o.d.y), rotate({ x: moved.x, y: back ? -moved.y : moved.y }, rot)), fpName = footprintName(fpDoc), ref = av('Designator')
    const pf = partFields(k => av(k) || str(ca[k]), da, devMeta, ref)
    const f: Footprint = {
      ...blankFootprint(ref, fpName ? 'EasyEDA:' + fpName : ''), value: pf.value, at, rot, side: back ? 'bottom' : 'top', props: pf.props,
      dnp: pf.dnp, excludeFromBom: pf.noBom, excludeFromPos: pf.noBom && !pf.dnp, ...(o.d.locked === true ? { locked: true } : {})
    }
    const group = partGroup(devMeta); if (group) f.descr = group
    const spec = modelSpec(av('3D Model') || str(da['3D Model']), av('3D Model Title') || str(da['3D Model Title']), av('3D Model Transform') || str(da['3D Model Transform']), org); if (spec) f.model3d = spec
    const own = fillFootprint(f, fpDoc, { L, copperLayers, at, org, back, rot, fonts, pn: padNets.get(o.id), paste: rules.paste, viaMask: back ? [rules.viaMaskBottom, rules.viaMaskTop] : [rules.viaMaskTop, rules.viaMaskBottom] }, note, planes)
    // Pinnamen stehen im Symbol des Bauteils; es gehört zum selben Eintrag wie die Bauform
    const sym = [av('Symbol'), jsonUuid(ca.SymbolName), str(da.Symbol), jsonUuid(da.SymbolName)].map(id => find('SYMBOL', id)).find(Boolean)
    if (sym) { let t = pinsOf.get(sym); if (!t) pinsOf.set(sym, t = symbolPins(sym)); t.put(f.pads) }
    if (pf.dnp && !pf.noPcb) assumed.add(f)
    vias.push(...own.vias); pourCutouts.push(...own.regions)
    for (const l of own.edge) l.slice(1).forEach((p, k) => edge.push({ t: 'line', a: l[k], b: p, w: 0 }))
    if (f.role) { f.excludeFromBom = true; f.excludeFromPos = true; f.dnp = false } else if (pf.noBom && !pf.dnp) noBom.push(f.ref || '?')
    // sichtbare Beschriftung (Bezeichner, Wert) an ihrer Stelle auf der Platine
    for (const x of a) if (x.valueVisible && x.x !== null && x.y !== null && x.x !== undefined && str(x.value)) {
      const lay = L(x.layerId) || (back ? 'B.SilkS' : 'F.SilkS'); if (lay === '*') continue
      const t = placeText(x, str(x.value), lay, P(x.x, x.y), lay.startsWith('B.'), fonts); noFont(note, t)
      if (t.item) f.texts.push(t.item)
      for (const s of t.areas ?? []) f.graphics.push({ layer: lay, shape: { t: 'poly', pts: solid(s), w: 0, fill: true } })
    }
    if (!fpDoc) noFootprint.push(f.ref || '?')
    if (moved.x || moved.y) movedRef.push(f.ref || '?')
    footprints.push(f)
  }
  if (noFootprint.length) warnings.push(`Ohne Bauform in der Projektdatei (${noFootprint.length}): ${noFootprint.slice(0, 20).join(', ')}${noFootprint.length > 20 ? ' …' : ''}`)
  if (movedRef.length) warnings.push(refNote(movedRef))
  if (noBom.length) warnings.push(`Nicht in der Stückliste, aber auf der Platine gezeigt (in EasyEDA „Add into BOM: no"): ${noBom.slice(0, 20).join(', ')}${noBom.length > 20 ? ' …' : ''}. Falls ein Teil nicht bestückt wird, im Bauteil „nicht bestücken" setzen.`)
  const guess = footprints.filter(f => f.dnp && assumed.has(f)).map(f => f.ref || '?'), dnp = footprints.filter(f => f.dnp && !assumed.has(f)).map(f => f.ref)
  if (guess.length) warnings.push(noBomNote(guess))
  if (dnp.length) warnings.push(`Als „nicht bestückt" übernommen: ${dnp.slice(0, 20).join(', ')}${dnp.length > 20 ? ' …' : ''}`)

  // ---------- freie Objekte der Platine ----------
  const I = (p: Vec2) => p, free: Place = { L, copperLayers, at: { x: 0, y: 0 }, rot: 0, back: false, fonts, paste: rules.paste }
  const usedRefs = new Set(footprints.map(f => f.ref)), padObjs = pcb.objs.filter(o => o.type === 'PAD')
  const pourIn: { id: string; area: Vec2[]; layer: string; layerId: number; net: number; order: number; island: boolean; fine: number; plane?: boolean; fill?: Area[] }[] = [], planeRaw: PlanePiece[] = []
  const poured = new Map<string, { areas: { outer: Vec2[]; holes: Vec2[][] }[]; spokes: Vec2[][] }>()
  let freePads = 0, blind = 0, grid = 0, ruleAreas = 0, multi = 0, boardLoop: Vec2[] | null = null
  const areaZone = (layer: string, n: number, as: { outer: Vec2[]; holes: Vec2[][] }[], more: Partial<Zone> = {}) => { if (as.length) zones.push({ layer, net: n, polys: as.map(x => x.outer), ...(as.some(x => x.holes.length) ? { holes: as.map(x => x.holes) } : {}), filled: true, ...more }) }
  const freeBodies: FreeBody[] = []
  const planeArea = (layer: string, id: number, n: unknown, path: unknown, tenth: boolean) => { const areas = pathAreas(path, undefined, tenth); if (areas.length) planeRaw.push({ layer, layerId: id, net: net(n), areas }) }
  const edgeLoop = (lp: { pts: Vec2[]; closed: boolean }) => { const pts = lp.closed ? [...lp.pts, lp.pts[0]] : lp.pts; pts.slice(1).forEach((p, k) => edge.push({ t: 'line', a: pts[k], b: p, w: 0 })) }
  for (const o of pcb.objs) {
    const d = o.d, lay = L(d.layerId), bottom = lay.startsWith('B.')
    if (o.type === 'LINE' || o.type === 'ARC') {
      const a = P(d.startX, d.startY), b = P(d.endX, d.endY), w = Math.max(mm(d.width), 0.01)
      const pts = o.type === 'ARC' ? [a, ...arcTo(a, b, num(d.arcAngle ?? d.angle))] : [a, b], m = pts.length > 2 ? pts[Math.floor(pts.length / 2)] : null
      if (planes.has(lay)) continue // Trennlinie der Versorgungsebene: dort ist gerade kein Kupfer
      // Krümel bis 0,1 mil lässt der Autorouter in der Datei liegen; EasyEDA selbst verwirft sie beim Laden (gemessen an 4.1.128)
      if (isCu(lay)) { if (m || Math.hypot(num(d.endX) - num(d.startX), num(d.endY) - num(d.startY)) > 0.1 + 1e-6) tracks.push({ layer: lay, a, b, ...(m ? { m } : {}), w, net: net(d.netName) }) }
      else if (lay && lay !== '*') { const g: Shape = m ? { t: 'arc', a, m, b, w } : { t: 'line', a, b, w }; if (lay === 'Edge.Cuts') edge.push(g); else graphics.push({ layer: lay, shape: g }) }
    } else if (o.type === 'VIA') {
      const dia = mm(d.viaDiameter), type = str(d.viaType)
      // Sackloch oder verdecktes Via: Anfangs- und Endlage stehen in der Via-Regel
      const range = /^BLIND$/i.test(type) ? rules.blind(str(d.ruleName)) : null, span = range ? viaSpan(L(range[0]), L(range[1]), copperLayers) : {}
      if (type && !/^(NORMAL|SUTURE)$/i.test(type) && !span.span) blind++
      const bare = (Array.isArray(d.unusedInnerLayers) ? d.unusedInnerLayers : []).map(L).filter(l => l.startsWith('In') && copperLayers.includes(l))
      vias.push({
        at: P(d.centerX, d.centerY), d: dia, drill: mm(d.holeDiameter), net: net(d.netName), ...(/^SUTURE$/i.test(type) ? { stitch: true } : {}), ...span, ...(bare.length ? { bare } : {}),
        ...(viaOpen(dia, d.topSolderExpansion, rules.viaMaskTop) ? { tentTop: false } : {}), ...(viaOpen(dia, d.bottomSolderExpansion, rules.viaMaskBottom) ? { tentBottom: false } : {})
      })
    } else if (o.type === 'POLY' || o.type === 'FILL') {
      const fill = o.type === 'FILL'
      if (lay === 'Edge.Cuts') pathLoops(d.path).forEach(edgeLoop)
      else if (lay === '*') { if (fill) for (const lp of pathLoops(d.path)) if (lp.closed) cutouts.push(lp.pts) } // Fräsbereich über alle Lagen
      else if (planes.has(lay)) { if (fill) planeArea(lay, num(d.layerId), d.netName, d.path, inTenths(d.path)) }
      else if (isCu(lay)) {
        if (fill) areaZone(lay, net(d.netName), pathAreas(d.path))
        else for (const lp of pathLoops(d.path)) { const pts = lp.closed ? [...lp.pts, lp.pts[0]] : lp.pts; pts.slice(1).forEach((p, k) => tracks.push({ layer: lay, a: pts[k], b: p, w: Math.max(mm(d.width), 0.01), net: net(d.netName) })) }
      } else if (lay) for (const s of shapesOf(d, fill, I)) graphics.push({ layer: lay, shape: s })
    } else if (o.type === 'BOARD') boardLoop = pathOutline(d.path)
    else if (o.type === 'SHELL') freeBodies.push(...freeBody(d))
    else if (o.type === 'TEARDROP') { if (isCu(lay)) areaZone(lay, net(d.netName), pathAreas(d.path), { tear: true }) }
    else if (o.type === 'POUR') {
      const area = pathOutline(d.path), kind = (d.pourType ?? {}) as Rec
      if (manyLoops(d.path)) multi++
      if (!isCu(lay) || !area) { skip('Kupferfläche'); continue }
      if (str(kind.pourType) && str(kind.pourType) !== 'SOLID') grid++
      pourIn.push({ id: o.id, area, layer: lay, layerId: num(d.layerId), net: net(d.netName), order: num(d.order, 1), island: !!d.keepIsland, fine: mm(kind.fineness) })
    } else if (o.type === 'POURED') {
      // Füllung wie in EasyEDA gegossen (Zahlen dort in 10 mil): Umriss mit Löchern, dazu die Wärmestege als offene Striche
      let id = ''; try { id = str((JSON.parse(o.id) as unknown[])[1]) } catch { /* ohne Zuordnung */ }
      const to = poured.get(id) ?? { areas: [], spokes: [] }, list = to.areas; poured.set(id, to)
      for (const p of Array.isArray(d.pourFill) ? d.pourFill as Rec[] : []) {
        const w = num(p.strokeWidth) * 0.254
        if (!p.fill) { if (w > 0.01) for (const l of pathLoops(p.path, 0.254)) to.spokes.push(...spokeRects(l.closed ? [...l.pts, l.pts[0]] : l.pts, w)); continue }
        const loops = pathLoops(p.path, 0.254).map(l => l.pts).filter(l => l.length > 2); if (!loops.length) continue
        list.push(...nested(loops))
      }
    } else if (o.type === 'LAYER_FILL') { // Gebiete einer Versorgungsebene, die Lage steht in der Kennung
      const id = layerId(o), l = L(id); if (isCu(l)) for (const f of Array.isArray(d.fill) ? d.fill as Rec[] : []) planeArea(l, id, f.netName, f.path, true)
    } else if (o.type === 'STRING') {
      if (!lay || lay === '*') continue
      const t = placeText(d, str(d.text), lay, P(d.x, d.y), bottom, fonts); noFont(note, t)
      if (t.item) texts.push(t.item)
      for (const x of t.areas ?? []) { if (isCu(lay)) zones.push({ layer: lay, net: 0, polys: [x.outer], holes: [x.holes], filled: true }); else graphics.push({ layer: lay, shape: { t: 'poly', pts: solid(x), w: 0, fill: true } }) }
    } else if (o.type === 'IMAGE') {
      const as = imageAreas(d, bottom); if (!lay || lay === '*' || !as.length) { skip('Bild'); continue }
      if (isCu(lay)) areaZone(lay, net(d.netName), as)
      else for (const x of as) graphics.push({ layer: lay, shape: { t: 'poly', pts: solid(x), w: 0, fill: true } })
    } else if (o.type === 'DIMENSION') {
      const to = !lay || lay === '*' || isCu(lay) || lay === 'Edge.Cuts' ? 'Dwgs.User' : lay, m = dimension(d, to, fonts)
      for (const l of m.lines) l.slice(1).forEach((b, k) => graphics.push({ layer: to, shape: { t: 'line', a: l[k], b, w: m.w } }))
      if (m.text) texts.push(m.text)
    } else if (o.type === 'PAD') {
      // einzelnes Pad ohne Bauteil: Prüfpunkt, Passermarke, Befestigungsloch oder Lötpad als eigenes kleines Bauteil
      const p = padOf(d, free, note); if (!p) continue
      const own = /^[A-Za-z]{1,6}\d+$/.test(p.num) && !usedRefs.has(p.num) && padObjs.filter(x => str(x.d.num) === p.num).length === 1
      let ref = own ? p.num : ''; while (!ref || usedRefs.has(ref)) ref = `PAD${++freePads}`
      usedRefs.add(ref); p.net = net(d.netName)
      const kind = str(d.padType)
      footprints.push(padPart(p, ref, kind === 'TEST' ? 'test' : kind === 'MARKER' ? 'fiducial' : p.type === 'np_thru' || (p.type === 'thru' && (p.drill?.d ?? 0) >= 2.5) ? 'hole' : 'pad'))
    } else if (o.type === 'REGION') {
      if (str(d.regionType) === 'CONSTRAINT' || (Array.isArray(d.prohibitType) && d.prohibitType.length === 1 && str(d.prohibitType[0]) === '9')) { ruleAreas++; continue }
      const area = pathOutline(d.path), bans = isCu(lay) || lay === '*' ? bansOf(d, lay, copperLayers, planes) : []
      if (area && bans.length) { if (manyLoops(d.path)) note.bans = (note.bans ?? 0) + 1; for (const b of bans) pourCutouts.push({ ...b, poly: area }) }
      else if (Array.isArray(d.prohibitType) && !d.prohibitType.length) continue // ohne angekreuztes Verbot ist der Bereich wirkungslos, EasyEDA gießt hindurch
      else skip(area && (isCu(lay) || lay === '*') ? 'Sperrbereich ohne lesbares Verbot' : 'Sperrbereich auf einer Lage ohne Kupfer')
    } else if (o.type === 'OBJ') skip('eingebettete Bilddatei')
    else if (o.type === 'FPC_FILL') skip('Versteifung (nur bei flexiblen Platinen)')
  }
  const drilled = [...vias.map(v => ({ at: v.at, net: v.net, on: (l: string) => viaOn(v, l, { copperLayers }) })), ...footprints.flatMap(f => f.pads.filter(p => p.drill).map(p => ({ at: p.drill!.off ? add(p.at, rotate(p.drill!.off, p.rot)) : p.at, net: p.type === 'np_thru' ? 0 : p.net, on: () => true })))]
  for (const p of planeFills(planeRaw, drilled)) pourIn.push({ id: '', ...p, order: 1, island: true, fine: 0, plane: true }) // auch Inseln bleiben Kupfer
  for (const [k, n] of skipped) warnings.push(`${n} × ${k} nicht übernommen.`)
  if (blind) warnings.push(`${blind} Via(s) sind in EasyEDA als Sack- oder verdeckte Vias angelegt, ihre Lagen sind in der Datei nicht lesbar. BoardLab rechnet mit durchgehenden Vias – Verbindung und Fertigungsdaten bitte prüfen.`)
  if (multi) warnings.push(`${multi} Kupferfläche(n) mit mehreren Umrissen in einem Stück: BoardLab gießt neu nur im ersten. Bitte mit EasyEDA vergleichen und fehlende Teile als eigene Fläche zeichnen.`)
  if (grid) warnings.push(`${grid} Kupferfläche(n) sind in EasyEDA als Gitter oder Schraffur angelegt, BoardLab zeigt sie voll gefüllt.`)
  if (ruleAreas) warnings.push(`${ruleAreas} Bereich(e) mit eigenen Entwurfsregeln („Constraint Region") nicht übernommen – dort prüft BoardLab mit den Regeln der ganzen Platine.`)
  if (note.fonts?.size) warnings.push(`Text in einer Schriftart, deren Umrisse nicht in der Datei liegen: ${[...note.fonts].map(([f, n]) => `${n} × „${f}"`).join(', ')}. BoardLab zeigt und druckt ihn in seiner Strichschrift – Breite und Aussehen weichen ab.`)
  if (note.bans) warnings.push(`${note.bans} Sperrbereich(e) mit mehreren Umrissen in einem Stück: BoardLab liest nur den ersten. Bitte mit EasyEDA vergleichen und fehlende Teile als eigenen Sperrbereich zeichnen.`)
  if (note.special) warnings.push(`${note.special} Pad(s) haben in EasyEDA je Lage eine andere Form. BoardLab zeigt überall die Grundform – Restring und Abstände auf den übrigen Lagen bitte ansehen.`)
  if (note.offsetPads) warnings.push(`${note.offsetPads} Pad(s) mit versetzter Bohrung: Diese Angabe kam in keinem Prüfprojekt vor – Lage der Bohrung bitte ansehen.`)
  if (note.oddSlots) warnings.push(`${note.oddSlots} Langloch/Langlöcher stehen schräg zum Pad und sind auf 0° oder 90° gerundet.`)

  // ---------- Umriss ----------
  // Eine Umrisslinie der Bauform rund um ihre eigenen Lötpads kann kein Ausschnitt sein (die Pads lägen in der Luft): Sie zeigt den
  // Rand eines aufgesteckten Moduls, und EasyEDA gießt innerhalb weiter. Ohne Umriss der Platine selbst ist sie dagegen deren Kontur.
  const around: string[] = [], hasEdge = edge.length > 2 || !!boardLoop
  for (const f of footprints) for (const g of f.graphics) if (g.layer === 'Edge.Cuts' && g.shape.t === 'poly') {
    const l = g.shape.pts, twin = note.edges?.get(g.shape)
    if (hasEdge && twin && f.pads.some(p => p.type !== 'np_thru' && pointInPoly(p.at.x, p.at.y, l))) { g.layer = 'Cmts.User'; for (const q of f.localGraphics) if (q.shape === twin) q.layer = 'Cmts.User'; around.push(f.ref || '?') } else cutouts.push(l)
  }
  if (around.length) warnings.push(`Umrisslinie rund um die eigenen Pads bei ${around.join(', ')}: BoardLab zeigt sie als Zeichnung, nicht als Ausschnitt – sonst lägen die Pads in der Luft. In den Fertigungsdaten von BoardLab wird dort nicht gefräst.`)
  if (!edge.length && boardLoop) edgeLoop({ pts: boardLoop, closed: true }) // Umriss als eigener Datensatz statt als Linien
  const { outline, other, split, open } = contourOf(edge, cutouts)
  warnings.push(...looseEdge(open))
  if (!outline.length) {
    const bb = emptyBBox()
    for (const t of tracks) shapeBBox({ t: 'line', a: t.a, b: t.b, w: t.w }, bb)
    for (const f of footprints) for (const p of f.pads) shapeBBox({ t: 'circle', c: p.at, r: Math.max(p.size.x, p.size.y) / 2, w: 0, fill: false }, bb)
    if (!Number.isFinite(bb.minX)) throw new Error('Die EasyEDA-Platine ist leer.')
    outline.push([{ x: bb.minX - 1, y: bb.minY - 1 }, { x: bb.maxX + 1, y: bb.minY - 1 }, { x: bb.maxX + 1, y: bb.maxY + 1 }, { x: bb.minX - 1, y: bb.maxY + 1 }], ...cutouts)
    warnings.push('Kein geschlossener Platinenumriss gefunden – ein Rechteck um alle Bauteile wird angenommen.')
  }
  if (other) warnings.push(`Die Datei enthält ${other} weitere geschlossene Kontur(en) außerhalb der Platine (mehrere Platinen in einem Blatt?). BoardLab zeigt und exportiert nur die größte.`)
  for (const l of split) for (let i = 0; i + 1 < l.length; i++) graphics.push({ layer: 'Cmts.User', shape: { t: 'line', a: l[i], b: l[i + 1], w: 0.1 } })
  if (split.length) warnings.push(`${split.length === 1 ? 'Eine Linie im Umriss teilt' : `${split.length} Linien im Umriss teilen`} die Platine. BoardLab zeigt und exportiert sie als ein Stück; die Trennlinie steht nicht in den Fertigungsdaten.`)
  const bbox = emptyBBox()
  for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)

  let board: Board = {
    name, source: 'easyeda', thickness: stack.thickness, copperLayers, copperThickness: stack.copperThickness, ...(stack.stackup ? { stackup: stack.stackup } : {}),
    maskExpansion: rules.mask, ...(freeBodies.length ? { freeBodies } : {}), outline, bbox, graphics, texts, tracks, vias, zones, ...(pourCutouts.length ? { pourCutouts } : {}), footprints, nets, warnings
  }
  const d3 = pcb.objs.find(o => o.type === 'D3_ATTRIBUTE')?.d
  if (d3) {
    const mask = BOARD_COLORS[str(d3.boardColor).toLowerCase()], spray = str(d3.sprayColor).toLowerCase()
    if (mask || spray) board.look = { ...(mask ? { mask } : {}), ...(/gold/.test(spray) ? { finish: 'enig' as const } : spray ? { finish: 'hasl' as const } : {}) }
  }
  board.rules = rules.design(board, pourIn.length ? Math.min(...pourIn.map(p => rules.pour(nets[p.net], p.layerId, p.plane).edgeClearance)) : undefined)
  const gaps = new Map<number, number | undefined>(), gapOf = (n: number) => { if (!gaps.has(n)) gaps.set(n, rules.padGap(n ? nets[n] : '')); return gaps.get(n) }
  for (const f of footprints) for (const p of f.pads) if (p.type !== 'np_thru') { const g = gapOf(p.net); if (g) p.clearance = g }
  if (rules.unused.length) warnings.push(`${rules.unused.length} Regel(n), die nur für einzelne Gebiete, Lagen, Bauteile oder Flächen gelten, nicht übernommen (${rules.unused.slice(0, 5).join(', ')}${rules.unused.length > 5 ? ' …' : ''}). Dort prüft BoardLab mit den Regeln des Netzes bzw. der ganzen Platine.`)
  const edgeRule = board.rules?.edge ?? 0, close = rules.trackEdge && edgeRule < rules.trackEdge - 1e-6 ? nearEdge(board, rules.trackEdge) : 0, de = (v: number) => String(Math.round(v * 1000) / 1000).replace('.', ',')
  if (close) warnings.push(`${close} Leiterbahn(en) oder Via(s) liegen näher als ${de(rules.trackEdge!)} mm an der Platinenkante. So viel verlangt die Datei für Leiterbahnen, für Kupferflächen genügen ihr ${de(edgeRule)} mm. BoardLab prüft alles Kupfer mit dem kleineren Wert und meldet diese Stellen deshalb nicht.`)

  // ---------- Kupferflächen ----------
  if (pourIn.length) {
    // niedrige Nummer = in EasyEDA zuerst gegossen
    const top = Math.max(...pourIn.map(p => p.order))
    board.pours = pourIn.map((p): Pour => { const r = rules.pour(nets[p.net], p.layerId, p.plane); return { layer: p.layer, net: p.net, outline: p.area, ...r, minWidth: p.fine > 0 ? Math.max(p.fine, PEN_MIN) : r.minWidth, removeIslands: !p.island, priority: top - p.order } })
    const missing = new Set<number>(), done = new Set<string>()
    pourIn.forEach((p, i) => {
      if (p.fill) { zones.push({ layer: p.layer, net: p.net, polys: p.fill.map(x => x.outer), holes: p.fill.map(x => x.holes), filled: true, pour: i }); return }
      const pf = poured.get(p.id)
      if (!pf?.areas.length) { missing.add(i); return }
      if (done.has(p.id)) return
      done.add(p.id)
      const copper = inked(pf.areas, board.pours![i], p.fine, board), fill = pf.spokes.length ? uniteAreas(copper, pf.spokes) : copper
      zones.push({ layer: p.layer, net: p.net, polys: fill.map(x => x.outer), holes: fill.map(x => x.holes), filled: true, pour: i })
    })
    if (missing.size) {
      // in EasyEDA nicht gegossen: hier füllen, damit die Platine vollständig ist
      try {
        const r = refillZones(dropUnusable(board)).board.zones.filter(z => z.pour !== undefined && missing.has(z.pour))
        board = { ...board, zones: [...zones, ...r] }
        warnings.push(`${missing.size} von ${pourIn.length} Kupferflächen waren in der Datei nicht gefüllt. BoardLab hat sie nach den Regeln der Datei gegossen.`)
      } catch (e) {
        board = { ...board, zones: [...zones, ...[...missing].map((i): Zone => ({ layer: pourIn[i].layer, net: pourIn[i].net, polys: [pourIn[i].area], filled: false, pour: i }))] }
        warnings.push(`${missing.size} Kupferfläche(n) sind nicht gefüllt (${(e as Error).message}).`)
      }
    }
  }
  const loose = [...inner.entries()].filter(([i, l]) => l.plane && pourIn.some(p => p.plane && p.layer === `In${i + 1}.Cu`) && !pourIn.some(p => p.layer === `In${i + 1}.Cu` && p.net)).map(([i]) => i + 1)
  if (loose.length) warnings.push(`Innenlage ${loose.join(' und ')}: Der Versorgungsebene ist in EasyEDA kein Netz zugewiesen – ihr Kupfer ist mit nichts verbunden.`)
  // Versorgungsebene ohne Fläche: nicht als leere Lage durchgehen lassen – ungefüllt gemerkt sperrt sie den Export
  for (const [i, l] of inner.entries()) if (l.plane && !board.zones.some(z => z.layer === `In${i + 1}.Cu`)) {
    board.zones = [...board.zones, { layer: `In${i + 1}.Cu`, net: 0, polys: [outline[0]], filled: false }]
    warnings.push(`Innenlage ${i + 1} („${l.name}") ist in EasyEDA eine Versorgungsebene ohne gespeicherte Fläche. Bitte dort als Signallage mit Kupferfläche anlegen; so lange ist der Export gesperrt.`)
  }

  // ---------- Schaltplan dazu und gleich gegen die Pad-Netze abgleichen ----------
  try {
    const sr = importEasyedaProSchematic(docs, { pcbBoard: str(pcb.objs.find(o => o.type === 'META')?.d.board), refs: new Set(footprints.map(f => f.ref).filter(Boolean)), sheetTitles: opts.sheetTitles })
    if (sr.schematic) {
      board.schematic = withFootprints(sr.schematic, docs)
      warnings.push(...sr.warnings.map(w => 'Schaltplan: ' + w))
      warnings.push(...compareLines(compareSchematicBoard(board), 8))
    } else warnings.push(...sr.warnings)
  } catch (e) { warnings.push(`Schaltplan nicht gelesen: ${(e as Error).message}`) }
  warnings.push(...besideNote(board, other), ...mainsNote(board))
  if (opts.warnings?.length) warnings.unshift(...opts.warnings)
  return board
}

/** Größte Datei, die aus einem Archiv ausgepackt wird – echte Projekte bleiben weit darunter, mehr ist eine Zip-Bombe */
const FILE_MAX = 400e6
/** Passende Dateien eines Zips auspacken */
export function unzip(bytes: Uint8Array, re: RegExp): Record<string, Uint8Array> {
  let big = ''
  try {
    return unzipSync(bytes, { filter: f => { if (!re.test(f.name)) return false; if (f.originalSize > FILE_MAX) { big = `„${f.name.replace(/^.*\//, '').slice(0, 80)}" ist ausgepackt zu groß (${Math.round(f.originalSize / 1e6)} MB).`; throw new Error(big) } return true } })
  } catch { throw new Error(big || 'Das Zip-Archiv ist beschädigt oder unvollständig. Bitte noch einmal herunterladen bzw. neu packen.') }
}

/** .epro2 (Zip mit einer .epru) oder die .epru selbst. */
export function importEasyedaPro(bytes: Uint8Array, name: string, opts: ProImportOptions = {}): Board {
  if (!isZip(bytes)) return importEasyedaProText(new TextDecoder('utf-8').decode(bytes), name, opts)
  const files = unzip(bytes, /\.epru$/i)
  const key = Object.keys(files)[0]
  if (!key) throw new Error('In diesem Archiv liegt kein EasyEDA-Pro-Projekt (.epru).')
  return importEasyedaProText(strFromU8(files[key]), name, opts)
}
