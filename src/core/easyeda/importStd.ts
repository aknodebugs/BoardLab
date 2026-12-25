// EasyEDA Standard: Platine als .json („Datei → Exportieren → EasyEDA-Quelldatei") oder Zip mit mehreren solchen Dateien.
// Aufbau: { head: { docType: "3", … }, shape: ["TRACK~…", "LIB~…#@$PAD~…#@$TRACK~…", …], layers, DRCRULE: {…} }
// Maße in 10 mil (0,254 mm), y nach unten. Bauteile (LIB) tragen ihre Teile bereits in Platinenkoordinaten.
// Einzelne Zeichenelemente liest stdShapes.ts, den Umriss contour.ts.
import { strFromU8 } from 'fflate'
import type { Board, Footprint, Graphic, Pad, Pour, Shape, TextItem, Track, Vec2, Via, Zone } from '../model'
import { emptyBBox, evenOdd, keyhole, polyArea, rotate, shapeBBox, sideView } from '../geom'
import { fileRules, mostCommon, type DesignRules, type NetClass } from '../rules'
import { INNER_CU, OUTER_CU } from '../edit/layers'
import { dropUnusable } from '../import/usable'
import { refillZones } from '../edit/pour'
import { importEasyedaProDocs, isSqlite, listProPcbs, parseDocs, unzip, type Doc, type ProImportOptions } from './importPro'
import { addPartVias, blankFootprint, isTht, lostNote, othersNote, padPart, pickBoard, refNote, refPoint, type Lost } from './parts'
import { isEproV2, readEproV2 } from './eproV2'
import { readEprj2 } from './eprj2'
import { contourOf } from './contour'
import { besideNote, mainsNote } from '../import/boardNotes'
import { looseEdge } from '../import/looseEdge'
import { areasOf, halfCircles, loopsOf, N, norm, ptsOf, S, size, stdArc, stdHole, stdNode, stdPad, stdText, toMm, U, type PadNotes } from './stdShapes'

type Rec = Record<string, unknown>
const P = toMm()
const rec = (v: unknown): Rec => v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {}

/** 99 = Körper, 101 = Pin-1-Marke des Bauteils: Sie gelten für die Seite, auf der es sitzt */
const LAYER: Record<string, string> = {
  '1': 'F.Cu', '2': 'B.Cu', '3': 'F.SilkS', '4': 'B.SilkS', '5': 'F.Paste', '6': 'B.Paste', '7': 'F.Mask', '8': 'B.Mask',
  '10': 'Edge.Cuts', '11': '*', '12': 'Dwgs.User', '13': 'F.Fab', '14': 'B.Fab', '15': 'Cmts.User', '99': 'F.Fab', '101': 'F.Fab'
}
/** Anschlussflächen der Bauteilzeichnung, 3D-Lage, Luftlinien, Bohrungen und Prüfmarken: nichts davon wird gefertigt */
const HELPER = /^(9|19|100|Hole|DRCError)$/

export const isEasyedaStd = (head: string) => /^\uFEFF?\s*\{\s*"(head|canvas|shape|layers|objects|BBox|preference|DRCRULE)"/.test(head) || /^\uFEFF?\s*\{[\s\S]{0,300}\\?"docType\\?"\s*:/.test(head)

const parse = (d: unknown): Rec | null => { if (typeof d !== 'string') return d && typeof d === 'object' ? d as Rec : null; try { return JSON.parse(d) as Rec } catch { return null } }
/** Dokumentart: 1 Schaltplan, 2 Symbol, 3 Platine, 4 Footprint, 5 Schaltplan-Projekt; sehr alte Dateien haben den Kopf als Text */
const docTypeOf = (doc: Rec) => typeof doc.head === 'string' ? doc.head.split('~')[0] : S(rec(doc.head).docType) || S(doc.docType)

export interface StdPcb { id: string; title: string; doc: Rec; parts: number; objects: number }
/** Platinen einer Standard-Datei, die umfangreichste zuerst (ein Projekt-Export enthält mehrere Dokumente) */
export function stdPcbs(root: Rec): StdPcb[] {
  const entry = (doc: Rec, id: string, title: string): StdPcb => { const s = (doc.shape as unknown[]).filter(x => typeof x === 'string') as string[]; return { id, title, doc, parts: s.filter(x => x.startsWith('LIB~')).length, objects: s.length } }
  if (Array.isArray(root.shape)) return [entry(root, '', S(root.title))]
  const list = [root.dataStr, ...(Array.isArray(root.pcbs) ? root.pcbs as unknown[] : []), ...(Array.isArray(root.documents) ? root.documents as unknown[] : [])]
  return list.flatMap((d, i) => {
    const x = parse(d), doc = x && !Array.isArray(x.shape) && x.dataStr ? parse(x.dataStr) : x
    return doc && Array.isArray(doc.shape) && docTypeOf(doc) === '3' ? [entry(doc, S(x!.uuid) || String(i), S(x!.title) || S(doc.title) || `Platine ${i + 1}`)] : []
  }).sort((a, b) => b.objects - a.objects)
}
export function importEasyedaStdText(text: string, name: string, opts: Pick<ProImportOptions, 'pcb' | 'warnings'> = {}): Board {
  let root: Rec
  try { root = JSON.parse(text.replace(/^\uFEFF/, '')) as Rec } catch { throw new Error('Die EasyEDA-Datei ist kein gültiges JSON.') }
  const list = stdPcbs(root), pick = pickBoard(list, opts.pcb, p => p.id)
  if (!pick) throw new Error('In dieser EasyEDA-Datei liegt keine Platine.')
  const dt = docTypeOf(pick.doc)
  if (dt === '1' || dt === '5') throw new Error('Das ist ein EasyEDA-Schaltplan. Bitte die Platine (PCB) als EasyEDA-Quelldatei exportieren.')
  if (dt === '2' || dt === '4') throw new Error('Das ist ein einzelnes EasyEDA-Bibliotheksteil, keine Platine.')
  return stdBoard(pick.doc, name, [...(opts.warnings ?? []), ...(list.length > 1 ? [othersNote(list, pick)] : [])])
}

/** Bauteil, dessen Teile gerade gelesen werden: Lage, Drehung und Seite in BoardLabs System */
interface Part { f: Footprint; inv: (p: Vec2) => Vec2; ref: string; value: string; vias: Via[] }

function stdBoard(doc: Rec, name: string, warnings: string[]): Board {
  const shapes = (doc.shape as unknown[]).filter((s): s is string => typeof s === 'string'), all = shapes.flatMap(s => s.startsWith('LIB~') ? s.split('#@$') : [s])
  // „S$12" ist ein selbst vergebener Name ohne Netz, solange kein Pad oder Via ihn trägt (bei Flächen und Kreisen nur eine Gruppe)
  const realNets = new Set(all.flatMap(s => { const f = s.split('~', 8); return f[0] === 'PAD' ? [f[7]] : f[0] === 'VIA' ? [f[4]] : [] }))
  const nets: string[] = [''], netIdx = new Map<string, number>([['', 0]])
  const net = (n: unknown): number => { const s = S(n); if (!s || (/^S\$\d+$/.test(s) && !realNets.has(s))) return 0; let i = netIdx.get(s); if (i === undefined) { i = nets.length; nets.push(s); netIdx.set(s, i) } return i }

  // Innenlagen: eingeschaltet in der Lagenliste oder benutzt; „Plane" = Versorgungsebene
  const inner = new Set<number>(), planes = new Set<number>(), layerRows = (Array.isArray(doc.layers) ? doc.layers : []).map(l => S(l).split('~'))
  for (const l of layerRows) { const n = Number(l[0]); if (n >= 21 && n <= 52 && l[5] === 'true') { inner.add(n); if (/plane/i.test(l[7] ?? '')) planes.add(n) } }
  const isInner = (id: string) => { const n = Number(id); return n >= 21 && n <= 52 }
  for (const s of all) { const f = s.split('~', 7), id = f[0] === 'TRACK' || f[0] === 'ARC' || f[0] === 'COPPERAREA' ? f[2] : f[0] === 'SOLIDREGION' || f[0] === 'PLANEZONE' ? f[1] : f[0] === 'PAD' ? f[6] : ''; if (id && isInner(id)) inner.add(Number(id)) }
  const innerList = [...inner].sort((a, b) => a - b), copperLayers = ['F.Cu', ...innerList.map((_, i) => `In${i + 1}.Cu`), 'B.Cu']
  const innerName = (id: string) => { const i = innerList.indexOf(Number(id)); return i < 0 ? '' : `In${i + 1}.Cu` }
  const L = (id: string, part?: Part | null): string => {
    const l = isInner(id) ? innerName(id) : LAYER[id] ?? ''
    return part?.f.side === 'bottom' && (id === '99' || id === '101') ? 'B.Fab' : l
  }
  const isCu = (l: string) => l.endsWith('.Cu')

  const graphics: Graphic[] = [], texts: TextItem[] = [], tracks: Track[] = [], vias: Via[] = [], zones: Zone[] = [], footprints: Footprint[] = [], freePads: Pad[] = []
  const pours: Pour[] = [], stored: { outer: Vec2[]; holes: Vec2[][] }[][] = [], pourCutouts: NonNullable<Board['pourCutouts']> = [], edge: Shape[] = [], cutouts: Vec2[][] = []
  const skipped = new Map<string, number>(), skip = (t: string) => skipped.set(t, (skipped.get(t) ?? 0) + 1)
  const movedRef: string[] = []
  let odd = 0, bad = 0, unfilled = 0, grid = 0, teiler = 0
  const note: PadNotes = { oddSlot: () => { odd++ }, badShape: () => { bad++ } }
  const dr = rec(rec(doc.DRCRULE).Default), mm = (v: unknown) => N(v) > 0 ? Math.round(N(v) * U * 1000) / 1000 : undefined, clr0 = mm(dr.clearance) ?? 0.2

  const local = (part: Part, s: Shape): Shape => {
    const i = part.inv
    return s.t === 'line' ? { ...s, a: i(s.a), b: i(s.b) } : s.t === 'arc' ? { ...s, a: i(s.a), m: i(s.m), b: i(s.b) } : s.t === 'circle' ? { ...s, c: i(s.c) } : { ...s, pts: s.pts.map(i) }
  }
  const draw = (layer: string, shape: Shape, part: Part | null) => { if (!part) graphics.push({ layer, shape }); else { part.f.graphics.push({ layer, shape }); part.f.localGraphics.push({ layer, shape: local(part, shape) }) } }
  /** Linienzug auf einer beliebigen Lage: Leiterbahn, Umriss oder Zeichnung */
  const line = (lay: string, q: Vec2[], w: number, n: unknown, part: Part | null) => {
    for (let i = 0; i + 1 < q.length; i++) {
      if (Math.hypot(q[i].x - q[i + 1].x, q[i].y - q[i + 1].y) < 1e-6 && q.length > 2) continue
      if (isCu(lay)) tracks.push({ layer: lay, a: q[i], b: q[i + 1], w, net: net(n) })
      else if (lay === 'Edge.Cuts') edge.push({ t: 'line', a: q[i], b: q[i + 1], w: 0 })
      else if (lay && lay !== '*') draw(lay, { t: 'line', a: q[i], b: q[i + 1], w }, part)
    }
  }
  /** Gefüllte Flächen: Kupfer mit Netz und Löchern, sonst Zeichnung (dort hängen Löcher über einen Schlitz am Rand) */
  const fill = (lay: string, as: { outer: Vec2[]; holes: Vec2[][] }[], n: unknown, part: Part | null, tear = false) => {
    if (!as.length) return
    if (isCu(lay)) zones.push({ layer: lay, net: net(n), polys: as.map(a => a.outer), ...(as.some(a => a.holes.length) ? { holes: as.map(a => a.holes) } : {}), filled: true, ...(tear ? { tear: true } : {}) })
    else if (lay === 'Edge.Cuts') for (const a of as) edge.push({ t: 'poly', pts: a.outer, w: 0, fill: false }, ...a.holes.map((h): Shape => ({ t: 'poly', pts: h, w: 0, fill: false })))
    else if (lay && lay !== '*') for (const a of as) draw(lay, { t: 'poly', pts: keyhole(a.outer, a.holes), w: 0, fill: true }, part)
  }
  const cut = (pts: Vec2[], part: Part | null) => part ? draw('Edge.Cuts', { t: 'poly', pts, w: 0.05, fill: false }, part) : void cutouts.push(pts)

  /** Ein Zeichenelement – frei auf der Platine (part = null) oder Teil eines Bauteils */
  const one = (s: string, part: Part | null) => {
    const f = s.split('~'), k = f[0], w = (i: number) => Math.max(size(f[i]), 0.01)
    if (k === 'TRACK') line(L(f[2], part), ptsOf(f[4], P), w(1), f[3], part)
    else if (k === 'ARC') {
      const lay = L(f[2], part), a = stdArc(f[4], P)
      if (!a) { skip('Bogen'); return }
      if (Array.isArray(a)) line(lay, a, w(1), f[3], part)
      else if (isCu(lay)) tracks.push({ layer: lay, ...a, w: w(1), net: net(f[3]) })
      else if (lay === 'Edge.Cuts') edge.push({ t: 'arc', ...a, w: 0 })
      else if (lay && lay !== '*') draw(lay, { t: 'arc', ...a, w: w(1) }, part)
    } else if (k === 'CIRCLE') {
      const lay = L(f[5], part), c = P(f[1], f[2]), r = N(f[3]) * U; if (!(r > 0)) return
      if (lay === 'Edge.Cuts') edge.push({ t: 'circle', c, r, w: 0, fill: false })
      else if (isCu(lay)) for (const h of halfCircles(c, r)) tracks.push({ layer: lay, ...h, w: w(4), net: net(f[8]) })
      else if (lay && lay !== '*') draw(lay, { t: 'circle', c, r, w: w(4), fill: false }, part)
    } else if (k === 'RECT') {
      // ohne Angabe gefüllt; „none" = nur der Rand
      const lay = L(f[5], part), a = P(f[1], f[2]), bw = N(f[3]) * U, bh = N(f[4]) * U, sw = N(f[8]) * U
      const q = [a, { x: a.x + bw, y: a.y }, { x: a.x + bw, y: a.y + bh }, { x: a.x, y: a.y + bh }]
      if (lay === 'Edge.Cuts') { edge.push({ t: 'poly', pts: q, w: 0, fill: false }); return }
      if (!/^none$/i.test(f[9] ?? '')) fill(lay, [{ outer: q, holes: [] }], f[11], part)
      if (sw > 0 || /^none$/i.test(f[9] ?? '')) line(lay, [...q, q[0]], Math.max(sw, 0.05), f[11], part)
    } else if (k === 'PAD') {
      const p = stdPad(f, P, part?.f.rot ?? 0, note, innerName); if (!p) return
      p.net = net(f[7]); if (p.drill && p.type === 'thru') p.layers = [...copperLayers, ...p.layers.filter(l => !isCu(l))]
      if (part) part.f.pads.push({ ...p, local: part.inv(p.at) }); else freePads.push(p)
    } else if (k === 'HOLE') { const p = stdHole(f, P); if (part) part.f.pads.push({ ...p, local: part.inv(p.at), rot: part.f.rot }); else freePads.push(p) }
    else if (k === 'VIA') (part ? part.vias : vias).push({ at: P(f[1], f[2]), d: size(f[3]), drill: size(2 * N(f[5])), net: net(f[4]) })
    else if (k === 'TEXT') {
      if (part && f[1] === 'P') part.ref = f[10] ?? part.ref
      if (part && f[1] === 'N') part.value = f[10] ?? part.value
      const lay = L(f[7], part), t = lay && lay !== '*' && lay !== 'Edge.Cuts' ? stdText(f, lay, P) : null
      if (t) (part ? part.f.texts : texts).push(t)
    } else if (k === 'SOLIDREGION') {
      const lay = L(f[1], part), kind = f[4], as = areasOf(f[3], P)
      if (HELPER.test(f[1]) || !as.length) return
      // Ausfräsung, Aussparung nur für gegossenes Kupfer (auf anderen Lagen ohne Bedeutung) oder gefüllte Fläche
      if (kind === 'npth' || (lay === 'Edge.Cuts' && kind !== 'cutout')) for (const a of as) cut(a.outer, part)
      else if (kind === 'cutout') { if (isCu(lay) || lay === '*') for (const a of as) pourCutouts.push({ layer: lay, poly: keyhole(a.outer, a.holes), bans: ['pour'] }) }
      else if (lay === '*') skip('Fläche auf der Mehrlagen-Lage')
      else if (f[1] === '99') for (const a of as) draw(lay, { t: 'poly', pts: a.outer, w: 0.1, fill: false }, part)
      else fill(lay, as, f[2], part, !!f[6])
    } else if (k === 'COPPERAREA') {
      const lay = L(f[2], part), a = areasOf(f[4], P).sort((x, y) => Math.abs(polyArea(y.outer)) - Math.abs(polyArea(x.outer)))[0]
      if (!isCu(lay) || !a) { skip('Kupferfläche'); return }
      // gegossene Fläche der Datei: je Eintrag eine Insel mit ihren Löchern
      let as: { outer: Vec2[]; holes: Vec2[][] }[] = []
      try { as = (JSON.parse(f[10] || '[]') as unknown[]).flat(2).filter((p): p is string => typeof p === 'string').flatMap(p => areasOf(p, P)) } catch { /* ohne gespeicherte Füllung */ }
      if (/^none$/i.test(f[6] ?? '') && !as.length) { unfilled++; return }
      if (/^grid$/i.test(f[6] ?? '')) grid++
      const c = N(f[5]) * U, gap = c > 0 ? c : clr0, toEdge = (f[16] ?? '').trim()
      pours.push({
        layer: lay, net: net(f[3]), outline: keyhole(a.outer, a.holes), clearance: gap, edgeClearance: toEdge ? N(toEdge) * U : gap,
        // „Fertigung verbessern" entfernt Kupfer unter 0,2 mm; der Spalt der Wärmefalle ist der Abstand der Fläche
        minWidth: f[17] === 'yes' ? 0.2 : 0.1, connect: /^direct$/i.test(f[8] ?? '') ? 'solid' : 'relief', thermalGap: gap, spokeWidth: N(f[18]) > 0 ? N(f[18]) * U : 0.254,
        removeIslands: f[9] !== 'yes', priority: -N(f[13])
      })
      stored.push(as)
    } else if (k === 'SVGNODE') {
      const n = stdNode(s, P); if (!n) { skip('Grafik'); return }
      if (n.model && part) {
        const m = n.model, v = sideView(part.f, part.inv(m.center)), own = part.f.side === 'bottom' ? part.f.rot - 180 : part.f.rot
        // Drehung um z gehört in der Datei zur Platine: Der Anteil des Bauteils kommt wieder heraus, unten zählt sie gespiegelt
        part.f.models = [{ path: 'easyeda:' + m.uuid, offset: [v.x, -v.y, m.z], scale: [1, 1, 1], rotate: [m.rot[0], m.rot[1], norm(part.f.side === 'bottom' ? own - m.rot[2] : m.rot[2] - own)] }]
        if (m.title) part.f.props['3D Model Title'] = m.title
      } else if (n.areas.length) fill(L(n.layer, part), n.areas, '', part)
    } else if (k === 'DIMENSION' || k === 'PROTRACTOR') {
      const lay = L(f[1], part) || 'Dwgs.User', sw = Math.max(N(f[k === 'DIMENSION' ? 7 : 3]) * U, 0.1)
      for (const l of loopsOf(f[2], P)) line(isCu(lay) ? 'Dwgs.User' : lay, l.closed ? [...l.pts, l.pts[0]] : l.pts, sw, '', part)
    } else if (k === 'SHEET') skip('Zeichnungsrahmen')
    else if (k && k !== 'LIB' && k !== 'PLANEZONE') skip(k)
  }
  /** Versorgungsebene: Kopf Lage~Netz~Art~Kennung, danach je Teil Kennung~Pfad mit der fertigen Fläche samt Aussparungen */
  const planeZone = (parts: string[]) => {
    const h = parts[0].split('~'), lay = L(h[1]), as = evenOdd(parts.slice(1).flatMap(p => loopsOf(p.split('~')[1], P).map(l => l.pts)).filter(l => l.length > 2))
    if (!isCu(lay) || !as.length) { skip('Versorgungsebene'); return }
    const big = as.reduce((a, b) => Math.abs(polyArea(b.outer)) > Math.abs(polyArea(a.outer)) ? b : a)
    pours.push({ layer: lay, net: net(h[2]), outline: big.outer, clearance: clr0, edgeClearance: 0.2, minWidth: 0.2, connect: 'relief', thermalGap: clr0, spokeWidth: 0.254, removeIslands: true, priority: 0 })
    stored.push(as)
  }

  for (const s of shapes) {
    if (s.startsWith('PLANEZONE~')) { planeZone(s.split('#@$')); continue }
    if (!s.startsWith('LIB~')) { one(s, null); continue }
    const subs = s.split('#@$'), h = subs[0].split('~'), th = norm(N(h[4])), set = P(h[1], h[2])
    const at = refPoint(set, subs.filter(x => x.startsWith('PAD~')).map(x => x.split('~', 4)).map(f => P(f[2], f[3])), subs.filter(x => x.startsWith('TRACK~')).flatMap(x => ptsOf(x.split('~')[4], P)))
    const cp: Record<string, string> = {}; { const kv = (h[3] ?? '').split('`'); for (let i = 0; i + 1 < kv.length; i += 2) cp[kv[i]] = kv[i + 1] }
    const smd = subs.filter(x => x.startsWith('PAD~')).map(x => x.split('~', 10)).filter(f => f[6] !== '11' && !(N(f[9]) > 0))
    const back = h[7] ? h[7] === '2' : smd.length > 0 && smd.every(f => f[6] === '2')
    // EasyEDA spiegelt ein Bauteil auf der Unterseite an seiner y-Achse, BoardLab an der x-Achse: Das ist um 180° gedreht
    // dasselbe (an gleichen Bauformen mit verschiedenen Drehungen nachgemessen). Die Lage der Teile ändert sich dadurch nicht.
    const rot = back ? norm(th + 180) : th
    const props: Record<string, string> = {}, val = (...ks: string[]) => ks.map(k => cp[k]?.trim()).find(Boolean) ?? ''
    const lcsc = val('BOM_Supplier Part', 'Supplier Part', 'SupplierPart'), mpn = val('BOM_Manufacturer Part', 'Manufacturer Part'), man = val('BOM_Manufacturer', 'Manufacturer')
    if (/^C\d+$/i.test(lcsc)) props.LCSC = lcsc.toUpperCase()
    if (mpn) props.MPN = mpn
    if (man) props.Manufacturer = man
    if (cp['BOM_JLCPCB Part Class']) props['JLCPCB Part Class'] = cp['BOM_JLCPCB Part Class']
    if (cp['3DModel']) props['3D Model Title'] = cp['3DModel']
    const f: Footprint = { ...blankFootprint('', cp.package ? 'EasyEDA:' + cp.package : ''), at, rot, side: back ? 'bottom' : 'top', props, excludeFromBom: /^no$/i.test(h[12] ?? '') }
    const part: Part = { f, inv: p => rotate({ x: p.x - at.x, y: p.y - at.y }, -rot), ref: '', value: '', vias: [] }
    for (const sub of subs.slice(1)) one(sub, part)
    f.ref = part.ref; f.value = part.value || cp.nameAlias || cp.name || mpn; f.tht = isTht(f.pads)
    vias.push(...addPartVias(f, part.vias, copperLayers))
    footprints.push(f)
    if (at !== set) movedRef.push(f.ref || '?')
  }
  if (!footprints.length && !freePads.length && !tracks.length && !edge.length) throw new Error('Die EasyEDA-Platine ist leer.')
  // Pads und Löcher ohne Bauteil: eigene kleine Bauteile mit eindeutigem Bezeichner
  const used = new Set(footprints.map(f => f.ref)), count = { PAD: 0, MH: 0 }
  for (const p of freePads) {
    const hole = p.type === 'np_thru', k = hole ? 'MH' : 'PAD'
    let ref: string; do ref = `${k}${++count[k]}`; while (used.has(ref))
    footprints.push(padPart(p, ref, hole || (p.type === 'thru' && !p.net && (p.drill?.d ?? 0) >= 2.5) ? 'hole' : 'pad'))
  }

  // ---------- Umriss ----------
  for (const f of footprints) for (const g of f.graphics) if (g.layer === 'Edge.Cuts' && g.shape.t === 'poly') cutouts.push(g.shape.pts)
  const { outline, other, split, open } = contourOf(edge, cutouts)
  if (!outline.length) {
    const bb = emptyBBox()
    for (const t of tracks) shapeBBox({ t: 'line', a: t.a, b: t.b, w: t.w }, bb)
    for (const f of footprints) for (const p of f.pads) shapeBBox({ t: 'circle', c: p.at, r: Math.max(p.size.x, p.size.y) / 2, w: 0, fill: false }, bb)
    if (!Number.isFinite(bb.minX)) throw new Error('Die EasyEDA-Platine ist leer.')
    outline.push([{ x: bb.minX - 1, y: bb.minY - 1 }, { x: bb.maxX + 1, y: bb.minY - 1 }, { x: bb.maxX + 1, y: bb.maxY + 1 }, { x: bb.minX - 1, y: bb.maxY + 1 }], ...cutouts)
    warnings.push('Kein geschlossener Platinenumriss gefunden – ein Rechteck um alle Bauteile wird angenommen.')
  }
  for (const l of split) { teiler++; for (let i = 0; i + 1 < l.length; i++) graphics.push({ layer: 'Cmts.User', shape: { t: 'line', a: l[i], b: l[i + 1], w: 0.1 } }) }
  if (teiler) warnings.push(`${teiler === 1 ? 'Eine Linie im Umriss teilt' : `${teiler} Linien im Umriss teilen`} die Platine (mehrere Platinen Kante an Kante). BoardLab zeigt und exportiert sie als ein Stück; die Trennlinie steht nicht in den Fertigungsdaten – beim Bestellen angeben oder nachträglich trennen.`)
  if (other) warnings.push(`Die Datei enthält ${other} weitere geschlossene Kontur(en) außerhalb der Platine (mehrere Platinen in einem Blatt?). BoardLab zeigt und exportiert nur die größte.`)
  warnings.push(...looseEdge(open))
  const bbox = emptyBBox()
  for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)

  if (odd) warnings.push(`${odd} Langloch/Langlöcher stehen schräg zum Pad und sind auf 0° oder 90° gerundet.`)
  if (movedRef.length) warnings.push(refNote(movedRef))
  if (bad) warnings.push(`${bad} Pad(s) mit freier Form haben in der Datei keinen Umriss und sind als Rechteck ihrer Größe übernommen.`)
  if (unfilled) warnings.push(`${unfilled} Kupferfläche(n) stehen in EasyEDA auf „nicht gefüllt" und sind weggelassen.`)
  if (grid) warnings.push(`${grid} Kupferfläche(n) sind in EasyEDA als Gitter angelegt, BoardLab zeigt sie voll gefüllt.`)
  for (const [k, n] of skipped) warnings.push(`${n} × ${k} nicht übernommen.`)
  const pn = rec(doc.panelize), rows = N(pn.row) || 1, cols = N(pn.column) || 1
  if (rows * cols > 1) warnings.push(`In der Datei ist ein Nutzen aus ${cols} × ${rows} Platinen eingestellt – BoardLab zeigt die einzelne Platine.`)
  warnings.push(`Dicke und Kupfer stehen nicht in Dateien von EasyEDA Standard. BoardLab nimmt 1,6 mm, 35 µm außen${innerList.length ? ' und 17,5 µm innen' : ''} an.`)

  // Lötstopp: der häufigste Wert aller Pads gilt für die Platine, nur Abweichungen bleiben am Pad stehen
  const cuPads = footprints.flatMap(f => f.pads).filter(p => p.type !== 'np_thru'), std = mostCommon(cuPads.flatMap(p => p.maskGrow === undefined ? [] : [p.maskGrow])) ?? 0.0508
  for (const f of footprints) for (const p of f.pads) if (p.maskGrow !== undefined && Math.abs(p.maskGrow - std) < 1e-3) delete p.maskGrow

  let board: Board = {
    name, source: 'easyeda', thickness: 1.6, copperLayers, copperThickness: Object.fromEntries(copperLayers.map((l, i) => [l, i && i < copperLayers.length - 1 ? INNER_CU : OUTER_CU])),
    maskExpansion: std, outline, bbox, graphics, texts, tracks, vias, zones, ...(pours.length ? { pours } : {}), ...(pourCutouts.length ? { pourCutouts } : {}), footprints, nets, warnings
  }
  board.rules = stdRules(doc, board, warnings)
  warnings.push(...besideNote(board, other), ...mainsNote(board))

  // ---------- Kupferflächen: die Füllung der Datei gilt, nur fehlende wird hier gegossen ----------
  if (pours.length) {
    const missing = new Set(pours.flatMap((_, i) => stored[i].length ? [] : [i]))
    pours.forEach((p, i) => { if (stored[i].length) zones.push({ layer: p.layer, net: p.net, polys: stored[i].map(a => a.outer), holes: stored[i].map(a => a.holes), filled: true, pour: i }) })
    if (missing.size) {
      try {
        const r = refillZones(dropUnusable(board)).board.zones.filter(z => z.pour !== undefined && missing.has(z.pour))
        board = { ...board, zones: [...zones, ...r] }
        warnings.push(`${missing.size} von ${pours.length} Kupferfläche(n) waren in der Datei nicht gefüllt. BoardLab hat sie nach Umriss, Abstand und Wärmefallen der Datei gegossen.`)
      } catch (e) { warnings.push(`${missing.size} Kupferfläche(n) mit Umriss übernommen, aber nicht gefüllt (${(e as Error).message}).`) }
    }
  }
  // Versorgungsebene ohne Fläche: nicht als leere Lage durchgehen lassen – ungefüllt gemerkt sperrt sie den Export
  for (const id of planes) { const l = innerName(String(id)); if (!board.zones.some(z => z.layer === l)) { board.zones = [...board.zones, { layer: l, net: 0, polys: [outline[0]], filled: false }]; warnings.push(`Innenlage ${l.slice(2, -3)} ist in EasyEDA eine Versorgungsebene ohne gespeicherte Fläche. Bitte dort neu aufbauen lassen und noch einmal exportieren; so lange ist der Export gesperrt.`) } }
  return board
}

/** Entwurfsregeln: Vorgabe, weitere Regeln mit ihren Netzen, Sonderbreiten des Autorouters und Netzfarben */
function stdRules(doc: Rec, board: Board, warnings: string[]): DesignRules | undefined {
  const rule = rec(doc.DRCRULE), mm = (v: unknown) => N(v) > 0 ? Math.round(N(v) * U * 1000) / 1000 : undefined
  // sehr alte Dateien: Werte ohne „Default", Abstände je Paar einzeln
  const d = Object.keys(rec(rule.Default)).length ? rec(rule.Default) : rule, old = [d.track2Track, d.track2Pad, d.pad2Pad].map(mm).filter((v): v is number => !!v)
  const clearance = mm(d.clearance) ?? (old.length ? Math.min(...old) : undefined), trackWidth = mm(d.trackWidth), viaDia = mm(d.viaHoleDiameter), viaDrill = mm(d.viaHoleD)
  const classes: NetClass[] = []
  for (const [k, v] of Object.entries(rule)) {
    const r = rec(v); if (k === 'Default' || (!mm(r.trackWidth) && !mm(r.clearance))) continue
    // Netze stehen an der Regel oder in einer Zuordnung Netz → Regelname
    const nets = [...new Set([...(Array.isArray(r.nets) ? r.nets.map(S) : []), ...Object.values(rule).flatMap(m => Object.entries(rec(m)).filter(([n, x]) => x === k && board.nets.includes(n)).map(([n]) => n))])].filter(Boolean)
    if (nets.length) classes.push({ name: k, nets, trackWidth: mm(r.trackWidth), clearance: mm(r.clearance), viaDia: mm(r.viaHoleDiameter), viaDrill: mm(r.viaHoleD) })
    else warnings.push(`Die Entwurfsregel „${k}" der Datei nennt keine Netze und ist nicht übernommen.`)
  }
  // Autorouter: Breite einzelner Netze, soweit sie von der Vorgabe abweicht – als Breite für neue Bahnen, nicht als Prüfgrenze
  const rr = rec(doc.routerRule), unit = rr.unit === 'mm' ? 1 : rr.unit === 'inch' ? 25.4 : 0.0254
  const lenOf = (v: unknown) => { const m = /^\s*([\d.]+)\s*(px|mil|mm|inch)?/.exec(S(v)); return m ? Math.round(Number(m[1]) * (m[2] === 'px' ? U : m[2] === 'mm' ? 1 : m[2] === 'inch' ? 25.4 : m[2] === 'mil' ? 0.0254 : unit) * 1000) / 1000 : 0 }
  const usual = lenOf(rr.trackWidth) || trackWidth || 0, byWidth = new Map<number, string[]>()
  for (const s of Array.isArray(rr.specialNets) ? rr.specialNets.map(rec) : []) {
    const w = lenOf(s.width), n = S(s.net); if (!n || !board.nets.includes(n) || !(w > 0) || Math.abs(w - usual) < 0.002 || classes.some(c => c.nets.includes(n)) || w < (trackWidth ?? 0)) continue
    byWidth.set(w, [...(byWidth.get(w) ?? []), n])
  }
  for (const [w, nets] of byWidth) classes.push({ name: `Autorouter ${String(w).replace('.', ',')} mm`, nets, trackStd: w })
  const colors = Object.entries(rec(doc.netColors)).flatMap(([n, c]) => { const x = S(rec(c).color); return /^#[0-9a-f]{6}$/i.test(x) && board.nets.includes(n) ? [[n.replace(/^\//, '').toLowerCase(), x.toLowerCase()]] : [] })
  if (!clearance && !trackWidth && !viaDia && !classes.length && !colors.length) return undefined
  return fileRules(board, { trackWidth, clearance, viaDia, viaDrill, ...(classes.length ? { classes } : {}), ...(colors.length ? { netColors: Object.fromEntries(colors) } : {}), origin: 'aus der EasyEDA-Datei' })
}

// ---------- Archive ----------

interface Archive { docs?: Doc[]; std?: { file: string; root: Rec }[]; title?: string; opts: ProImportOptions }
type Sheets = NonNullable<ProImportOptions['sheetTitles']>
/** Inhalt eines Zips aus EasyEDA: Pro-Projekt (.epru, .epcb2/.esch2, ältere .epro) oder Standard-Export (.json) */
function readArchive(bytes: Uint8Array): Archive {
  // ältere EasyEDA-Pro-Projektdatei .epro (V2): project.json plus ein Ordner je Dokumentart
  const v2 = unzip(bytes, /^(project\.json$|(SHEET|SYMBOL|FOOTPRINT|PCB|POUR|FONT)\/)/), lost: Lost = { n: 0 }
  if (isEproV2(Object.keys(v2))) { const r = readEproV2(v2); return { docs: r.docs, title: r.title, opts: { sheetTitles: r.sheetTitles, warnings: r.warnings } } }
  const files = unzip(bytes, /\.(epru|json|epcb2|esch2|ecfg|eprj3)$/i), names = Object.keys(files), textOf = (k: string) => strFromU8(files[k])
  const epru = names.find(k => /\.epru$/i.test(k))
  if (epru) { const docs = parseDocs(textOf(epru), lost); return { docs, opts: { warnings: lostNote(lost) } } }
  // EasyEDA-Pro-Ordnerprojekt (.eprj3) als Zip: Platinen in pcb/<Name>.epcb2, Schaltplanblätter in sch/<Schaltplan>/<Blatt>.esch2.
  // Jede Datei bringt ihre Bauformen und Symbole selbst mit; Zuordnung und Reihenfolge stehen in der .eprj3.
  const pcbs = names.filter(k => /\.epcb2$/i.test(k)).sort((x, y) => files[y].length - files[x].length), rest = names.filter(k => /\.(esch2|ecfg)$/i.test(k)).sort()
  if (pcbs.length || rest.some(k => /\.esch2$/i.test(k))) {
    const proj = names.find(k => /\.eprj3$/i.test(k))
    let profile: { sheets?: Sheets & Record<string, { schematic_uuid?: string }>; schematics?: Record<string, { name?: string; board?: string }>; pcbs?: Record<string, { title?: string; board?: string }> } = {}
    if (proj) try { profile = (JSON.parse(textOf(proj)) as { profile?: typeof profile }).profile ?? {} } catch { /* ohne Blattnamen */ }
    const docs: Doc[] = []
    for (const k of [...pcbs, ...rest]) {
      const file = k.replace(/^.*\//, '').replace(/\.\w+$/, '')
      for (const d of parseDocs(textOf(k), lost)) {
        d.src = k
        const meta = d.objs.find(o => o.type === 'META')
        if (d.docType === 'PCB' || d.docType === 'SCH_PAGE') {
          const p = d.docType === 'PCB' ? profile.pcbs?.[d.uuid] : undefined, sh = d.docType === 'SCH_PAGE' ? profile.sheets?.[d.uuid] : undefined, own: Rec = meta?.d ?? {}
          const m: Rec = { ...own, title: S(own.title) || p?.title || sh?.title || file, ...(p?.board && !own.board ? { board: p.board } : {}), ...(sh?.schematic_uuid && !own.schematic ? { schematic: sh.schematic_uuid } : {}) }
          if (meta) meta.d = m; else d.objs.push({ type: 'META', id: 'META', d: m })
        }
        docs.push(d)
      }
    }
    // Schaltpläne stehen nur in der Projektbeschreibung – ohne sie ließen sich die Blätter keiner Platine zuordnen
    for (const [uuid, s] of Object.entries(profile.schematics ?? {})) if (!docs.some(d => d.docType === 'SCH' && d.uuid === uuid)) docs.push({ docType: 'SCH', uuid, objs: [{ type: 'META', id: 'META', d: { title: s.name ?? '', board: s.board ?? '' } }] })
    return { docs, title: proj?.replace(/^.*\//, '').replace(/\.eprj3$/i, ''), opts: { sheetTitles: profile.sheets, warnings: lostNote(lost) } }
  }
  const std = names.flatMap(file => { const t = textOf(file); if (!isEasyedaStd(t.slice(0, 400))) return []; const root = parse(t.replace(/^\uFEFF/, '')); return root && !Array.isArray(root) ? [{ file, root }] : [] })
  return { std, opts: {} }
}
/** Platinen aus allen Standard-Dateien eines Zips, die umfangreichste zuerst; Kennung = Datei und Dokument */
const archivePcbs = (std: { file: string; root: Rec }[]): StdPcb[] => std.flatMap(s => { const l = stdPcbs(s.root).filter(p => docTypeOf(p.doc) === '3' || !docTypeOf(p.doc)); return l.map(p => ({ ...p, id: s.file + '#' + p.id, title: p.title || s.file.replace(/^.*\//, '').replace(/\.json$/i, '') })) }).sort((a, b) => b.objects - a.objects)

/** Zip aus EasyEDA: Pro-Projekt oder Standard-Export; bei mehreren Platinen die mit opts.pcb gewählte, sonst die umfangreichste. */
export function importEasyedaArchive(bytes: Uint8Array, name: string, opts: ProImportOptions = {}): Board {
  const a = readArchive(bytes)
  if (a.docs) return importEasyedaProDocs(a.docs, a.title || name, { ...a.opts, ...opts, warnings: [...(a.opts.warnings ?? []), ...(opts.warnings ?? [])] })
  const list = archivePcbs(a.std ?? []), pick = pickBoard(list, opts.pcb, p => p.id)
  if (pick) return stdBoard(pick.doc, name, [...(opts.warnings ?? []), ...(list.length > 1 ? [othersNote(list, pick)] : [])])
  // nur Schaltpläne oder Bibliotheksteile: die passende Meldung holen
  for (const s of a.std ?? []) importEasyedaStdText(JSON.stringify(s.root), name)
  throw new Error('In diesem Archiv liegt kein EasyEDA-Projekt (.epru, .epcb2 oder .json).')
}

export interface EasyedaBoard { id: string; title: string; parts: number }
/** Platinen einer EasyEDA-Datei zur Auswahl, die umfangreichste zuerst; id ist die Angabe für `pcb` beim Öffnen. Leer, wenn es keine EasyEDA-Datei ist. */
export function listEasyedaBoards(bytes: Uint8Array): EasyedaBoard[] {
  const short = (l: { title: string; parts: number }[], id: (i: number) => string): EasyedaBoard[] => l.map((p, i) => ({ id: id(i), title: p.title, parts: p.parts }))
  const pro = (docs: Doc[]) => { const l = listProPcbs(docs); return short(l, i => l[i].uuid) }
  try {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) { const a = readArchive(bytes); if (a.docs) return pro(a.docs); const l = archivePcbs(a.std ?? []); return short(l, i => l[i].id) }
    if (isSqlite(new TextDecoder('latin1').decode(bytes.subarray(0, 16)))) return pro(parseDocs(readEprj2(bytes).text))
    const text = new TextDecoder('utf-8').decode(bytes)
    if (/^\uFEFF?\s*\{"type":"DOCHEAD"/.test(text.slice(0, 200))) return pro(parseDocs(text))
    const root = isEasyedaStd(text.slice(0, 400)) ? parse(text.replace(/^\uFEFF/, '')) : null
    if (root) { const l = stdPcbs(root).filter(p => docTypeOf(p.doc) === '3' || !docTypeOf(p.doc)); return short(l, i => l[i].id) }
  } catch { /* keine lesbare EasyEDA-Datei */ }
  return []
}
