// EasyEDA Standard: Platine als .json („Datei → Exportieren → EasyEDA-Quelldatei") oder Zip mit mehreren solchen Dateien.
// Aufbau: { head: { docType: "3", … }, shape: ["TRACK~…", "LIB~…#@$PAD~…#@$TRACK~…", …], DRCRULE: {…} }
// Maße in 10 mil (0,254 mm), y nach unten. Bauteile (LIB) tragen ihre Teile bereits in Platinenkoordinaten.
import { unzipSync, strFromU8 } from 'fflate'
import type { Board, Footprint, Graphic, Pad, Pour, Shape, TextItem, Track, Vec2, Via, Zone } from '../model'
import { chainLoops, circlePoints, emptyBBox, polyArea, rotate, shapeBBox } from '../geom'
import { defaultRules } from '../rules'
import { svgPath } from '../import/outlineFile'
import { svgArcMid } from '../library/online'
import { refillZones } from '../edit/pour'
import { importEasyedaProDocs, importEasyedaProText } from './importPro'
import { isEproV2, readEproV2 } from './eproV2'

const U = 0.254
type Rec = Record<string, unknown>
const N = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const S = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
const P = (x: unknown, y: unknown): Vec2 => ({ x: N(x) * U, y: N(y) * U })
const pts = (s: string): Vec2[] => { const n = (s ?? '').trim().split(/[\s,]+/).map(Number); const o: Vec2[] = []; for (let i = 0; i + 1 < n.length; i += 2) if (Number.isFinite(n[i]) && Number.isFinite(n[i + 1])) o.push(P(n[i], n[i + 1])); return o }
const norm = (a: number) => { const r = ((a % 360) + 360) % 360; return Math.abs(r - 360) < 1e-6 ? 0 : Math.round(r * 1000) / 1000 }
/** SVG-Pfad der Datei → Züge in mm; closed = Anfang und Ende fallen zusammen */
const loopsOf = (d: string): { pts: Vec2[]; closed: boolean }[] => svgPath(d ?? '', U).map(l => {
  const q = l.map(p => ({ x: p.x * U, y: p.y * U })), closed = q.length > 3 && Math.hypot(q[0].x - q[q.length - 1].x, q[0].y - q[q.length - 1].y) < 1e-6
  return { pts: closed ? q.slice(0, -1) : q, closed }
})

const LAYER: Record<string, string> = {
  '1': 'F.Cu', '2': 'B.Cu', '3': 'F.SilkS', '4': 'B.SilkS', '5': 'F.Paste', '6': 'B.Paste', '7': 'F.Mask', '8': 'B.Mask',
  '10': 'Edge.Cuts', '11': '*', '12': 'Dwgs.User', '13': 'F.Fab', '14': 'B.Fab', '15': 'Cmts.User', '99': 'F.Fab'
}

export const isEasyedaStd = (head: string) => /^﻿?\s*\{\s*"(head|canvas|shape|layers|objects|BBox|preference|DRCRULE)"/.test(head) || /^﻿?\s*\{[\s\S]{0,300}"docType"\s*:/.test(head)

interface Sink { pads: Pad[]; graphics: Graphic[]; texts: TextItem[] }

export function importEasyedaStdText(text: string, name: string): Board {
  let doc: Rec
  try { doc = JSON.parse(text.replace(/^﻿/, '')) as Rec } catch { throw new Error('Die EasyEDA-Datei ist kein gültiges JSON.') }
  // Projekt-Export: mehrere Dokumente in einer Datei
  if (!Array.isArray(doc.shape)) {
    const inner = [doc.dataStr, ...(Array.isArray(doc.pcbs) ? doc.pcbs as unknown[] : []), ...(Array.isArray(doc.documents) ? doc.documents as unknown[] : [])]
      .map(d => typeof d === 'string' ? (() => { try { return JSON.parse(d) as Rec } catch { return null } })() : d as Rec | null)
      .map(d => d && !Array.isArray(d.shape) && d.dataStr ? (typeof d.dataStr === 'string' ? (() => { try { return JSON.parse(d.dataStr as string) as Rec } catch { return null } })() : d.dataStr as Rec) : d)
      .find(d => d && Array.isArray(d.shape) && S((d.head as Rec | undefined)?.docType) === '3')
    if (!inner) throw new Error('In dieser EasyEDA-Datei liegt keine Platine.')
    doc = inner
  }
  const head = (doc.head ?? {}) as Rec, dt = S(head.docType)
  if (dt === '1' || dt === '5') throw new Error('Das ist ein EasyEDA-Schaltplan. Bitte die Platine (PCB) als EasyEDA-Quelldatei exportieren.')
  if (dt === '2' || dt === '4') throw new Error('Das ist ein einzelnes EasyEDA-Bibliotheksteil, keine Platine.')
  const shapes = (doc.shape as unknown[]).filter((s): s is string => typeof s === 'string')

  const warnings: string[] = []
  const nets: string[] = [''], netIdx = new Map<string, number>([['', 0]])
  const net = (n: unknown): number => { const s = S(n); if (!s) return 0; let i = netIdx.get(s); if (i === undefined) { i = nets.length; nets.push(s); netIdx.set(s, i) } return i }
  const innerUsed = new Set<number>()
  const L = (id: string): string => { const n = Number(id); if (n >= 21 && n <= 52) { innerUsed.add(n); return `In${n - 20}.Cu` } return LAYER[id] ?? '' }
  const isCu = (l: string) => l.endsWith('.Cu')

  const graphics: Graphic[] = [], texts: TextItem[] = [], tracks: Track[] = [], vias: Via[] = [], zones: Zone[] = [], pours: Pour[] = [], footprints: Footprint[] = []
  const pourCutouts: { layer: string; poly: Vec2[] }[] = []
  const edge: Shape[] = [], cutouts: Vec2[][] = []
  const skipped = new Map<string, number>(), skip = (t: string) => skipped.set(t, (skipped.get(t) ?? 0) + 1)
  let polyPads = 0

  const padOf = (f: string[]): Pad => {
    const at = P(f[2], f[3]), layer = f[6], hole = N(f[9]) * 2 * U, slot = N(f[13]) * U, plated = f[15] !== 'N'
    let w = N(f[4]) * U, h = N(f[5]) * U, rot = norm(N(f[11]))
    let shape: Pad['shape'] = f[1] === 'RECT' ? 'rect' : f[1] === 'OVAL' ? 'oval' : f[1] === 'ELLIPSE' ? (Math.abs(w - h) < 1e-6 ? 'circle' : 'oval') : 'rect'
    const q = pts(f[10])
    if (f[1] === 'RECT' && q.length === 4) {
      // die vier Ecken stehen in der Datei: daraus Größe und Drehung (unabhängig davon, wie Breite/Höhe eingetragen sind)
      w = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y); h = Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y)
      rot = norm(-Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x) * 180 / Math.PI)
      if (rot >= 180) rot -= 180
    } else if (f[1] === 'POLYGON') {
      polyPads++
      if (q.length) { const xs = q.map(p => p.x), ys = q.map(p => p.y); w = Math.max(...xs) - Math.min(...xs); h = Math.max(...ys) - Math.min(...ys); rot = 0 }
    }
    let drill: Pad['drill']
    if (hole > 0) { if (slot > 0) { const mx = Math.max(hole, slot); drill = h - mx >= w - mx ? { d: hole, w: slot } : { d: slot, w: hole } } else drill = { d: hole } }
    const thru = layer === '11' || hole > 0, side = layer === '2' ? 'B' : 'F'
    return {
      num: f[8] ?? '', type: thru ? (plated ? 'thru' : 'np_thru') : 'smd', shape, at, local: at, rot, size: { x: w, y: h }, rratio: 0.25, drill,
      layers: thru ? ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : [`${side}.Cu`, `${side}.Mask`, `${side}.Paste`], net: net(f[7])
    }
  }
  const holeOf = (f: string[]): Pad => { const at = P(f[1], f[2]), d = N(f[3]) * 2 * U; return { num: '', type: 'np_thru', shape: 'circle', at, local: at, rot: 0, size: { x: d, y: d }, rratio: 0, drill: { d }, layers: ['F.Mask', 'B.Mask'], net: 0 } }
  const textOf = (f: string[], layer: string): TextItem => ({
    layer, text: f[10] ?? '', at: P(f[2], f[3]), rot: norm(-N(f[5])), size: Math.max(0.3, N(f[9]) * U * 0.7), thickness: Math.max(0.05, N(f[4]) * U),
    mirror: f[6] === '1' || layer.startsWith('B.'), justify: 'left', vAlign: 'bottom'
  })
  const arcOf = (f: string[]): { a: Vec2; m: Vec2; b: Vec2 } | null => {
    const m = /M\s*([-\d.eE]+)[\s,]+([-\d.eE]+)\s*A\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([01])[\s,]+([01])[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)/i.exec(f[4] ?? '')
    if (!m) return null
    const a = P(m[1], m[2]), b = P(m[8], m[9])
    return { a, m: svgArcMid(a, b, N(m[3]) * U, N(m[4]) * U, m[6] === '1', m[7] === '1'), b }
  }

  /** Ein Zeichenelement – entweder frei auf der Platine (part = null) oder als Teil eines Bauteils. */
  const one = (s: string, part: Sink | null) => {
    const f = s.split('~'), k = f[0]
    if (k === 'TRACK') {
      const lay = L(f[2]), q = pts(f[4]), w = Math.max(N(f[1]) * U, 0.01)
      for (let i = 0; i + 1 < q.length; i++) {
        if (isCu(lay)) tracks.push({ layer: lay, a: q[i], b: q[i + 1], w, net: net(f[3]) })
        else if (lay === 'Edge.Cuts') edge.push({ t: 'line', a: q[i], b: q[i + 1], w: 0 })
        else if (lay && lay !== '*') (part?.graphics ?? graphics).push({ layer: lay, shape: { t: 'line', a: q[i], b: q[i + 1], w } })
      }
    } else if (k === 'ARC') {
      const lay = L(f[2]), a = arcOf(f), w = Math.max(N(f[1]) * U, 0.01)
      if (!a) { skip('Bogen'); return }
      if (isCu(lay)) tracks.push({ layer: lay, a: a.a, b: a.b, m: a.m, w, net: net(f[3]) })
      else if (lay === 'Edge.Cuts') edge.push({ t: 'arc', ...a, w: 0 })
      else if (lay && lay !== '*') (part?.graphics ?? graphics).push({ layer: lay, shape: { t: 'arc', ...a, w } })
    } else if (k === 'CIRCLE') {
      const lay = L(f[5]), c = P(f[1], f[2]), r = N(f[3]) * U, w = Math.max(N(f[4]) * U, 0.01)
      if (lay === 'Edge.Cuts') { const q = circlePoints(c, r, 48); q.forEach((p, i) => edge.push({ t: 'line', a: p, b: q[(i + 1) % q.length], w: 0 })) }
      else if (isCu(lay)) { const q = circlePoints(c, r, 32); q.forEach((p, i) => tracks.push({ layer: lay, a: p, b: q[(i + 1) % q.length], w, net: net(f[8]) })) }
      else if (lay && lay !== '*') (part?.graphics ?? graphics).push({ layer: lay, shape: { t: 'circle', c, r, w, fill: false } })
    } else if (k === 'RECT') {
      const lay = L(f[5]), a = P(f[1], f[2]), w = N(f[3]) * U, h = N(f[4]) * U
      const q = [a, { x: a.x + w, y: a.y }, { x: a.x + w, y: a.y + h }, { x: a.x, y: a.y + h }]
      if (lay === 'Edge.Cuts') q.forEach((p, i) => edge.push({ t: 'line', a: p, b: q[(i + 1) % 4], w: 0 }))
      else if (isCu(lay)) zones.push({ layer: lay, net: net(f[10]), polys: [q], filled: true })
      else if (lay && lay !== '*') (part?.graphics ?? graphics).push({ layer: lay, shape: { t: 'poly', pts: q, w: Math.max(N(f[8]) * U, 0.1), fill: false } })
    } else if (k === 'PAD') {
      const p = padOf(f)
      if (part) part.pads.push(p)
      else footprints.push({ ref: '', value: '', lib: '', at: p.at, rot: 0, side: p.layers[0] === 'B.Cu' ? 'bottom' : 'top', pads: [{ ...p, local: { x: 0, y: 0 } }], graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: p.type === 'thru' })
    } else if (k === 'HOLE') {
      const p = holeOf(f)
      if (part) part.pads.push(p)
      else footprints.push({ ref: '', value: '', lib: '', at: p.at, rot: 0, side: 'top', pads: [{ ...p, local: { x: 0, y: 0 } }], graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: false })
    } else if (k === 'VIA') {
      vias.push({ at: P(f[1], f[2]), d: N(f[3]) * U, drill: N(f[5]) * 2 * U, net: net(f[4]) })
    } else if (k === 'TEXT') {
      const lay = L(f[7]); if (!lay || lay === '*' || f[12] === 'none' || !f[10]) return
      ;(part?.texts ?? texts).push(textOf(f, lay))
    } else if (k === 'SOLIDREGION') {
      const lay = L(f[1]), kind = f[4], loops = loopsOf(f[3]).filter(l => l.pts.length > 2)
      if (!loops.length) return
      if (f[1] === '100') return // Anschlussflächen der Bauteilzeichnung
      if (kind === 'npth' || lay === 'Edge.Cuts') { for (const l of loops) cutouts.push(l.pts); return }
      if (kind === 'cutout') { for (const l of loops) pourCutouts.push({ layer: lay === '*' || !isCu(lay) ? '*' : lay, poly: l.pts }); return }
      if (isCu(lay)) zones.push({ layer: lay, net: net(f[2]), polys: loops.map(l => l.pts), filled: true })
      else if (lay && lay !== '*') for (const l of loops) (part?.graphics ?? graphics).push({ layer: lay, shape: { t: 'poly', pts: l.pts, w: f[1] === '99' ? 0.1 : 0, fill: f[1] !== '99' } })
    } else if (k === 'COPPERAREA') {
      const lay = L(f[2]), loops = loopsOf(f[4]).filter(l => l.pts.length > 2)
      if (!isCu(lay) || !loops.length) { skip('Kupferfläche'); return }
      const c = N(f[5]) * U
      pours.push({ layer: lay, net: net(f[3]), outline: loops[0].pts, clearance: c > 0 ? c : 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: f[8] === 'direct' ? 'solid' : 'relief', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: f[9] !== 'yes', priority: 0 })
    } else if (k === 'SVGNODE' || k === 'DIMENSION' || k === 'PROTRACTOR' || k === 'SHEET') {
      if (!part && k !== 'SVGNODE') skip(k === 'DIMENSION' ? 'Bemaßung' : 'Hilfszeichnung')
    } else if (k && k !== 'LIB') skip(k)
  }

  let bottomParts = 0
  for (const s of shapes) {
    if (!s.startsWith('LIB~')) { one(s, null); continue }
    const parts = s.split('#@$'), h = parts[0].split('~')
    const at = P(h[1], h[2]), rot = norm(N(h[4]))
    const cp: Record<string, string> = {}; { const kv = (h[3] ?? '').split('`'); for (let i = 0; i + 1 < kv.length; i += 2) cp[kv[i]] = kv[i + 1] }
    const sink: Sink = { pads: [], graphics: [], texts: [] }
    let ref = '', value = ''
    for (const sub of parts.slice(1)) {
      const f = sub.split('~')
      if (f[0] === 'TEXT' && f[1] === 'P') ref = f[10] ?? ref
      if (f[0] === 'TEXT' && f[1] === 'N') value = f[10] ?? value
      one(sub, sink)
    }
    const smd = sink.pads.filter(p => p.type === 'smd')
    const back = h[7] === '2' || (smd.length > 0 && smd.every(p => p.layers[0] === 'B.Cu')); if (back) bottomParts++
    // Bauteil-lokal: Drehung und (unten) Spiegelung herausrechnen
    const inv = (p: Vec2): Vec2 => { const q = rotate({ x: p.x - at.x, y: p.y - at.y }, -rot); return { x: back ? -q.x : q.x, y: q.y } }
    const unflip = (l: string) => back ? (l.startsWith('B.') ? 'F.' + l.slice(2) : l.startsWith('F.') ? 'B.' + l.slice(2) : l) : l
    const invShape = (sh: Shape): Shape => sh.t === 'line' ? { ...sh, a: inv(sh.a), b: inv(sh.b) } : sh.t === 'arc' ? { ...sh, a: inv(sh.a), m: inv(sh.m), b: inv(sh.b) } : sh.t === 'circle' ? { ...sh, c: inv(sh.c) } : { ...sh, pts: sh.pts.map(inv) }
    const props: Record<string, string> = {}
    const lcsc = cp['BOM_Supplier Part'] || cp['Supplier Part'] || cp['SupplierPart'] || ''
    if (/^C\d+$/i.test(lcsc)) props.LCSC = lcsc.toUpperCase()
    const mpn = cp['BOM_Manufacturer Part'] || cp['Manufacturer Part'] || ''; if (mpn) props.MPN = mpn
    const man = cp['BOM_Manufacturer'] || cp['Manufacturer'] || ''; if (man) props.Manufacturer = man
    if (cp['BOM_JLCPCB Part Class']) props['JLCPCB Part Class'] = cp['BOM_JLCPCB Part Class']
    footprints.push({
      ref, value: value || cp.nameAlias || cp.name || mpn || '', lib: cp.package ? 'EasyEDA:' + cp.package : '', at, rot, side: back ? 'bottom' : 'top',
      pads: sink.pads.map(p => ({ ...p, local: inv(p.at) })), graphics: sink.graphics,
      localGraphics: sink.graphics.map(g => ({ layer: unflip(g.layer), shape: invShape(g.shape) })), texts: sink.texts, models: [], props,
      dnp: false, excludeFromBom: false, excludeFromPos: false, tht: sink.pads.some(p => p.type === 'thru')
    })
  }
  if (!footprints.length && !tracks.length && !edge.length) throw new Error('Die EasyEDA-Platine ist leer.')
  if (polyPads) warnings.push(`${polyPads} frei geformte Pads sind als Rechteck über ihre Ausdehnung übernommen.`)
  if (bottomParts) warnings.push(`${bottomParts} Bauteil(e) auf der Unterseite: Lage und Drehung in der Bestückungsliste bitte ansehen.`)
  for (const [k, n] of skipped) warnings.push(`${n} × ${k} nicht übernommen.`)

  const loops = chainLoops(edge, 0.05).sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))
  const outline: Vec2[][] = loops.length ? [loops[0], ...loops.slice(1), ...cutouts] : []
  if (!outline.length) {
    const bb = emptyBBox()
    for (const t of tracks) shapeBBox({ t: 'line', a: t.a, b: t.b, w: t.w }, bb)
    for (const f of footprints) for (const p of f.pads) shapeBBox({ t: 'line', a: p.at, b: p.at, w: Math.max(p.size.x, p.size.y) }, bb)
    if (!Number.isFinite(bb.minX)) throw new Error('Die EasyEDA-Platine ist leer.')
    outline.push([{ x: bb.minX - 1, y: bb.minY - 1 }, { x: bb.maxX + 1, y: bb.minY - 1 }, { x: bb.maxX + 1, y: bb.maxY + 1 }, { x: bb.minX - 1, y: bb.maxY + 1 }], ...cutouts)
    warnings.push('Kein geschlossener Platinenumriss gefunden – ein Rechteck um alle Bauteile wird angenommen.')
  }
  const bbox = emptyBBox()
  for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)

  const copperLayers = ['F.Cu', ...[...innerUsed].sort((a, b) => a - b).map(n => `In${n - 20}.Cu`), 'B.Cu']
  // Durchsteck-Pads liegen auf allen Kupferlagen
  if (copperLayers.length > 2) for (const f of footprints) for (const p of f.pads) if (p.type === 'thru') p.layers = [...copperLayers, 'F.Mask', 'B.Mask']
  let board: Board = {
    name, source: 'easyeda', thickness: 1.6, copperLayers, copperThickness: Object.fromEntries(copperLayers.map(l => [l, 0.035])),
    outline, bbox, graphics, texts, tracks, vias, zones, pours: pours.length ? pours : undefined, pourCutouts: pourCutouts.length ? pourCutouts : undefined, footprints, nets, warnings
  }
  const dr = ((doc.DRCRULE ?? {}) as Rec).Default as Rec | undefined
  if (dr) {
    const d = defaultRules(board), v = (x: unknown, alt: number) => N(x) > 0 ? Math.round(N(x) * U * 1000) / 1000 : alt
    board.rules = { ...d, trackWidth: v(dr.trackWidth, d.trackWidth), clearance: v(dr.clearance, d.clearance), viaDia: v(dr.viaHoleDiameter, d.viaDia), viaDrill: v(dr.viaHoleD, d.viaDrill), origin: 'aus der EasyEDA-Datei' }
  }
  if (pours.length) {
    try { board = { ...refillZones(board).board, edited: undefined }; warnings.push(`${pours.length} Kupferfläche(n) übernommen und neu gefüllt (Umriss und Abstand aus der Datei).`) }
    catch { warnings.push(`${pours.length} Kupferfläche(n) mit Umriss übernommen; die Füllung entsteht beim ersten Bearbeiten.`) }
  }
  return board
}

/** Zip aus EasyEDA: Pro-Projekt (.epru darin) oder Standard-Export (mehrere .json, die Platine wird herausgesucht). */
export function importEasyedaArchive(bytes: Uint8Array, name: string): Board {
  // ältere EasyEDA-Pro-Projektdatei .epro (V2): project.json plus ein Ordner je Dokumentart
  const all = unzipSync(bytes, { filter: f => f.name === 'project.json' || /^(SHEET|SYMBOL|FOOTPRINT|PCB)\//.test(f.name) })
  if (isEproV2(Object.keys(all))) {
    const v2 = readEproV2(all)
    const b = importEasyedaProDocs(v2.docs, v2.title || name, { sheetTitles: v2.sheetTitles, warnings: v2.hasPcb ? ['Die Platine in dieser .epro (älteres Format) wird noch nicht gelesen – übernommen ist der Schaltplan. Für die Platine in EasyEDA Pro als .epro2 speichern.'] : [] })
    return b
  }
  const files = unzipSync(bytes, { filter: f => /\.(epru|json|epcb2|esch2|eprj3)$/i.test(f.name) })
  const epru = Object.keys(files).find(k => /\.epru$/i.test(k))
  if (epru) return importEasyedaProText(strFromU8(files[epru]), name)
  // EasyEDA-Pro-Ordnerprojekt (.eprj3) als Zip: Platine liegt in pcb/<Name>.epcb2 (bei mehreren die größte),
  // die Schaltplanblätter in sch/<Schaltplan>/<Blatt>.esch2; Blattnamen und Reihenfolge stehen in der .eprj3
  const epcb = Object.keys(files).filter(k => /\.epcb2$/i.test(k)).sort((x, y) => files[y].length - files[x].length)
  const esch = Object.keys(files).filter(k => /\.esch2$/i.test(k)).sort()
  if (epcb.length || esch.length) {
    const proj = Object.keys(files).find(k => /\.eprj3$/i.test(k))
    let sheetTitles: Record<string, { title?: string; zIndex?: number }> | undefined
    if (proj) try { sheetTitles = (JSON.parse(strFromU8(files[proj])) as { profile?: { sheets?: Record<string, { title?: string; zIndex?: number }> } }).profile?.sheets } catch { /* ohne Blattnamen */ }
    const text = [...(epcb.length ? [strFromU8(files[epcb[0]])] : []), ...esch.map(k => strFromU8(files[k]))].join('\n')
    const b = importEasyedaProText(text, proj ? proj.replace(/^.*\//, '').replace(/\.eprj3$/i, '') : name, { sheetTitles })
    if (epcb.length > 1) b.warnings = [...(b.warnings ?? []), `Das Projekt enthält ${epcb.length} Platinen – geöffnet ist die umfangreichste (${epcb[0].replace(/^.*\//, '')}).`]
    return b
  }
  let last: Error | null = null, best: Board | null = null
  for (const k of Object.keys(files)) {
    const t = strFromU8(files[k]); if (!isEasyedaStd(t.slice(0, 400))) continue
    try { const b = importEasyedaStdText(t, name); if (!best || b.footprints.length + b.tracks.length > best.footprints.length + best.tracks.length) best = b } catch (e) { last = e as Error }
  }
  if (best) return best
  throw last ?? new Error('In diesem Archiv liegt kein EasyEDA-Projekt (.epru, .epcb2 oder .json).')
}
