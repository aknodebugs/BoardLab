// Prüfpunkte: ein rundes Pad an einem Netz, an das später eine Messspitze oder ein Prüfadapter greift.
// Der Vorschlag sucht auf der Messseite freie Stellen – direkt auf einer Leiterbahn des Netzes, in seiner
// Kupferfläche oder am Ende einer kurzen Stichleitung (nur 0°/45°/90°) – und sortiert sie nach Nähe, Art und Platz.
// Prüfpunkte stehen nur auf der Platine: nicht in Stückliste und Bestückungsliste.
import type { Board, Footprint, Graphic, Side, Vec2 } from '../model'
import { isTestPoint, viaOn } from '../model'
import { addTracks, flipFootprint, nextRef, placeFootprint, usualWidth } from './edit'
import { buildRouteGrid, pathFree } from './pathfind'
import { spotChecker } from './freeSpot'
import { distToLoop, pointInPoly } from '../geom'
import { rulesOf } from '../rules'
import { cplParts } from '../export/jlc'

/** angebotene Pad-Durchmesser in mm (Messspitze bis Prüfadapter) */
export const TP_SIZES = [1, 1.5, 2] as const
export const tpLibId = (d: number) => `TestPoint:TestPoint_Pad_D${d.toFixed(1)}mm`
const tpName = (d: number) => `TestPoint_Pad_D${d.toFixed(1)}mm`

export type TpHow = 'track' | 'zone' | 'stub'
export interface TpSpot {
  at: Vec2; side: Side; layer: string; how: TpHow
  /** Stichleitung vom Anschluss zum Prüfpunkt (zwei Punkte) und ihre Breite */
  stub?: Vec2[]; w?: number
  /** kleiner = besser */
  score: number
  text: string
}
export interface TpPlan { net: number; netName: string; d: number; side: Side; ref: string; spots: TpSpot[]; notes: string[] }
export interface TpOptions {
  /** Pad-Durchmesser in mm (Standard 1) */
  d?: number
  /** Messseite; 'auto' nimmt die Seite ohne Bauteile und weicht bei Platzmangel auf die andere aus */
  side?: 'auto' | Side
  /** Wunschort (Klickpunkt): Vorschläge in der Nähe zuerst */
  near?: Vec2
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const P = (x: number, y: number): Vec2 => ({ x: r4(x), y: r4(y) })
const f1 = (v: number) => String(+v.toFixed(2)).replace('.', ',')
const ringR = (d: number, exp: number) => d / 2 + exp + 0.25
const SILK_W = 0.15

/** Eingebauter Prüfpunkt (falls die Bibliothek fehlt): rundes SMD-Pad, Ring im Bestückungsdruck, Bezeichner auf der Fab-Lage. */
export function testPointFootprint(d = 1): Footprint {
  const c = { x: 0, y: 0 }, r = ringR(d, 0.05)
  const g: Graphic[] = [
    { layer: 'F.SilkS', shape: { t: 'circle', c, r, w: SILK_W, fill: false } },
    { layer: 'F.CrtYd', shape: { t: 'circle', c, r: d / 2 + 0.5, w: 0.05, fill: false } },
    { layer: 'F.Fab', shape: { t: 'circle', c, r: d / 2, w: 0.1, fill: false } }
  ]
  return {
    ref: 'TP', value: tpName(d), lib: tpLibId(d), at: c, rot: 0, side: 'top',
    pads: [{ num: '1', type: 'smd', shape: 'circle', at: c, local: c, rot: 0, size: { x: d, y: d }, rratio: 0.25, layers: ['F.Cu', 'F.Mask'], net: 0 }],
    graphics: g, localGraphics: g.map(x => ({ ...x })),
    texts: [{ layer: 'F.Fab', text: 'REF**', at: { x: 0, y: -(d / 2 + 0.9) }, rot: 0, size: 0.5, thickness: 0.08, mirror: false }],
    models: [], props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: false, role: 'test'
  }
}

/** Seite, von der gemessen wird: unten, außer die Platine hat nur eine Lage oder unten sitzen schon SMD-Bauteile. */
export function probeSide(board: Board): Side {
  if (board.copperLayers.length < 2) return 'top'
  return cplParts(board).some(f => f.side === 'bottom') ? 'top' : 'bottom'
}

const sideWord = (s: Side) => s === 'top' ? 'oben' : 'unten'
const layerOf = (board: Board, s: Side) => s === 'top' ? board.copperLayers[0] : board.copperLayers[board.copperLayers.length - 1]
const DIRS: Vec2[] = [0, 45, 90, 135, 180, 225, 270, 315].map(a => ({ x: Math.round(Math.cos(a * Math.PI / 180) * 1e6) / 1e6, y: Math.round(Math.sin(a * Math.PI / 180) * 1e6) / 1e6 }))

/** Mitte der Pads eines Netzes (sonst seiner Leiterbahnen) – Anker, wenn kein Wunschort genannt ist. */
function netCentre(board: Board, net: number): Vec2 {
  let x = 0, y = 0, n = 0
  for (const f of board.footprints) for (const p of f.pads) if (p.net === net && p.type !== 'np_thru') { x += p.at.x; y += p.at.y; n++ }
  if (!n) for (const t of board.tracks) if (t.net === net) { x += (t.a.x + t.b.x) / 2; y += (t.a.y + t.b.y) / 2; n++ }
  if (!n) return { x: (board.bbox.minX + board.bbox.maxX) / 2, y: (board.bbox.minY + board.bbox.maxY) / 2 }
  return { x: x / n, y: y / n }
}

/** Freie Plätze auf einer Seite. */
function spotsOn(board: Board, net: number, d: number, side: Side, anchor: Vec2): TpSpot[] {
  const L = layerOf(board, side), rules = rulesOf(board), exp = board.maskExpansion ?? 0.05
  const chk = spotChecker(board, { side, layer: L, r: d / 2, net, edge: Math.max(rules.edge, 0.5) + d / 2, courtyard: d / 2 + 0.5, mask: d / 2 + exp, silk: ringR(d, exp) + SILK_W / 2 })
  const raw: TpSpot[] = []
  const dist = (p: Vec2) => Math.hypot(p.x - anchor.x, p.y - anchor.y)
  const add = (at: Vec2, how: TpHow, kind: number, text: string, stub?: Vec2[], w?: number) => raw.push({ at, side, layer: L, how, score: 0.15 * dist(at) + kind, text, ...(stub ? { stub, w } : {}) })
  const where = sideWord(side)

  // eigene gegossene Flächen auf dieser Lage (für die Einordnung „in der Fläche"); eine Fläche mit „Pads anschließen:
  // gar nicht" schneidet beim Neufüllen einen Spalt um das Pad – dort hielte nur eine Leiterbahn den Prüfpunkt am Netz
  const zones = board.zones.filter(z => z.net === net && z.layer === L && z.filled && z.pour !== undefined && board.pours?.[z.pour]?.connect !== 'none')
  const inZone = (p: Vec2, m: number) => zones.some(z => z.polys.some((pl, i) => {
    if (!pointInPoly(p.x, p.y, pl) || (z.holes?.[i] ?? []).some(h => pointInPoly(p.x, p.y, h))) return false
    return [pl, ...(z.holes?.[i] ?? [])].every(l => distToLoop(p, l) >= m)
  }))

  // (a) gerade Leiterbahnen des Netzes, alle 0,25 mm, mit 0,6 mm Abstand zu den Enden
  for (const t of board.tracks) {
    if (t.net !== net || t.layer !== L || t.m) continue
    const len = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y)
    if (len < 1.2) continue
    for (let s = 0.6; s <= len - 0.6 + 1e-9; s += 0.25) {
      const p = P(t.a.x + (t.b.x - t.a.x) * s / len, t.a.y + (t.b.y - t.a.y) * s / len)
      if (!chk.ok(p)) continue
      if (zones.length && inZone(p, d / 2 + 0.3)) add(p, 'zone', 0.3, `Kupferfläche ${where}`)
      else add(p, 'track', 0, `auf der Leiterbahn ${where}`)
    }
  }
  // (b) eigene Kupferflächen im 0,5-mm-Raster, das Pad ganz in der Fläche; die nächsten Punkte zuerst
  if (zones.length) {
    const pts: Vec2[] = []
    for (const z of zones) z.polys.forEach((pl, i) => {
      const loops = [pl, ...(z.holes?.[i] ?? [])]
      let y0 = Infinity, y1 = -Infinity
      for (const q of pl) { y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y) }
      for (let y = Math.ceil(y0 / 0.5) * 0.5; y <= y1; y += 0.5) {
        const xs: number[] = []
        for (const l of loops) for (let a = 0, b = l.length - 1; a < l.length; b = a++) { const u = l[b], v = l[a]; if ((u.y <= y) !== (v.y <= y)) xs.push(u.x + (y - u.y) / (v.y - u.y) * (v.x - u.x)) }
        xs.sort((p, q) => p - q)
        for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.ceil(xs[k] / 0.5) * 0.5; x <= xs[k + 1]; x += 0.5) pts.push(P(x, y))
      }
    })
    pts.sort((p, q) => dist(p) - dist(q) || p.x - q.x || p.y - q.y)
    let found = 0
    for (const p of pts) {
      if (found >= 60) break
      if (!chk.ok(p) || !inZone(p, d / 2 + 0.3)) continue
      add(p, 'zone', 0.3, `Kupferfläche ${where}`); found++
    }
  }
  // (c) Stichleitungen 1–3 mm von Vias, Pads und Bahnenden des Netzes in 8 Richtungen
  const w = Math.min(usualWidth(board, net), d)
  const anchors: { at: Vec2; what: string }[] = []
  const addAnchor = (at: Vec2, what: string) => { if (!anchors.some(a => Math.hypot(a.at.x - at.x, a.at.y - at.y) < 0.05)) anchors.push({ at, what }) }
  for (const v of board.vias) if (v.net === net && viaOn(v, L, board)) addAnchor(v.at, 'vom Via')
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.net !== net || p.type === 'np_thru' || !(p.type === 'thru' || p.layers.includes(L))) continue
    addAnchor(p.at, `von ${f.ref || 'Pad'}${f.ref ? '.' + (p.num || '?') : ''}`)
  }
  for (const t of board.tracks) if (t.net === net && t.layer === L) { addAnchor(t.a, 'vom Bahnende'); addAnchor(t.b, 'vom Bahnende') }
  if (anchors.length) {
    const sg = buildRouteGrid(board, net, w, undefined, 6e5)
    for (const a of anchors) for (const dir of DIRS) for (const len of [1, 1.5, 2, 2.5, 3]) {
      const end = P(a.at.x + dir.x * len, a.at.y + dir.y * len)
      if (!chk.ok(end) || !pathFree(sg, L, [a.at, end])) continue
      add(end, 'stub', 1 + 0.5 * len, `Stich ${f1(len)} mm ${a.what} (${where})`, [a.at, end], w)
      break
    }
  }

  // vorsortieren, Dubletten weg, dann Platz ringsum und Nähe zu anderen Prüfpunkten bewerten
  const order = (a: TpSpot, b: TpSpot) => a.score - b.score || a.at.x - b.at.x || a.at.y - b.at.y
  const dedupe = (list: TpSpot[], max: number) => {
    const out: TpSpot[] = []
    for (const s of list.sort(order)) { if (out.length >= max) break; if (!out.some(o => Math.hypot(o.at.x - s.at.x, o.at.y - s.at.y) < 0.5)) out.push(s) }
    return out
  }
  const others = board.footprints.filter(isTestPoint).map(f => f.at)
  const best = dedupe(raw, 120).map(s => {
    const crowd = 2 * (1 - chk.free(s.at, d / 2 + 1))
    const close = others.some(o => Math.hypot(o.x - s.at.x, o.y - s.at.y) < 2.54) ? 3 : 0
    return { ...s, score: Math.round((s.score + crowd + close) * 1000) / 1000 }
  })
  return dedupe(best, 40)
}

/** Vorschläge für einen Prüfpunkt am Netz `net` (Index in board.nets). Ändert nichts. */
export function testPointPlan(board: Board, net: number, o: TpOptions = {}): TpPlan {
  const d = o.d ?? 1, netName = board.nets[net] || `Netz ${net}`
  const notes: string[] = []
  const base = { net, netName, d, ref: nextRef(board, 'TP') }
  if (!net) return { ...base, side: 'top', spots: [], notes: ['Ein Prüfpunkt braucht ein Netz.'] }
  const anchor = o.near ?? netCentre(board, net)
  const two = board.copperLayers.length > 1
  let side: Side = o.side && o.side !== 'auto' ? o.side : probeSide(board)
  if (side === 'bottom' && !two) { side = 'top'; notes.push('Die Platine hat nur eine Kupferlage – Prüfpunkt oben.') }
  let spots = spotsOn(board, net, d, side, anchor)
  if (!spots.length && (o.side ?? 'auto') === 'auto' && two) {
    const other: Side = side === 'top' ? 'bottom' : 'top'
    const alt = spotsOn(board, net, d, other, anchor)
    if (alt.length) { notes.push(`${side === 'top' ? 'Oben' : 'Unten'} ist an ${netName} kein Platz – Vorschlag ${sideWord(other)}.`); side = other; spots = alt }
  }
  if (!spots.length) notes.push(`Kein freier Platz für einen Prüfpunkt an ${netName} ${(o.side ?? 'auto') === 'auto' && two ? 'auf beiden Seiten' : side === 'top' ? 'auf der Oberseite' : 'auf der Unterseite'} (Pad ${f1(d)} mm). Kleineren Prüfpunkt wählen oder Platz schaffen.`)
  return { ...base, side, spots, notes }
}

/** Druck-Texte auf die Fab-Lage, Druck-Grafik durch einen regelgerechten Ring ersetzen. */
function normalize(src: Footprint, exp: number): Footprint {
  const pad = src.pads.find(p => p.type !== 'np_thru')
  if (!pad) return src
  const r = ringR(Math.max(pad.size.x, pad.size.y), exp)
  const silk = (l: string) => /\.SilkS$/.test(l)
  const seen = new Set<string>()
  const texts = src.texts.map(t => silk(t.layer) ? { ...t, layer: t.layer.replace('SilkS', 'Fab') } : t).filter(t => { const k = t.layer + '\n' + t.text; if (seen.has(k)) return false; seen.add(k); return true })
  return {
    ...src, texts,
    graphics: [...src.graphics.filter(g => !silk(g.layer)), { layer: 'F.SilkS', shape: { t: 'circle', c: pad.at, r, w: SILK_W, fill: false } }],
    localGraphics: [...src.localGraphics.filter(g => !silk(g.layer)), { layer: 'F.SilkS', shape: { t: 'circle', c: pad.local, r, w: SILK_W, fill: false } }]
  }
}

/** Setzt den gewählten Vorschlag (Standard: den besten). fp = Footprint aus der Bibliothek, sonst der eingebaute. Füllt nicht neu. */
export function applyTestPoint(board: Board, plan: TpPlan, fp?: Footprint | null, pick = 0): Board {
  const s = plan.spots[pick]
  if (!s || !plan.net) return board
  const src = normalize(fp ?? testPointFootprint(plan.d), board.maskExpansion ?? 0.05)
  const ref = nextRef(board, 'TP')
  let b = placeFootprint(board, src, s.at, 0, ref, src.value || tpName(plan.d))
  const i = b.footprints.length - 1
  if (s.side === 'bottom') b = flipFootprint(b, i)
  b = { ...b, footprints: b.footprints.map((f, k) => k !== i ? f : { ...f, role: 'test' as const, excludeFromBom: true, excludeFromPos: true, pads: f.pads.map(p => p.type === 'np_thru' ? p : { ...p, net: plan.net }) }) }
  if (s.stub && s.w) b = addTracks(b, [{ layer: s.layer, a: s.stub[0], b: s.stub[1], w: s.w, net: plan.net }])
  return { ...b, edited: true }
}
