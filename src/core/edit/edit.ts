// Bearbeitungsfunktionen des Layout-Editors. Alle Funktionen sind rein: Sie geben eine neue Platine zurück und
// lassen die alte unverändert – so funktioniert Rückgängig einfach über eine Liste früherer Stände.
import type { Board, Cutout, Footprint, Pad, Pour, Shape, Track, Vec2, Via } from '../model'
import { isFiducial, isTestPoint, viaLayers, viaOn } from '../model'
import { add, angleOff, arcPoints, distToSegment, padOutline, pointInPoly, rotate } from '../geom'
import { ownOutline } from '../contour'
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })

export type Pick = { k: 'fp' | 'track' | 'via'; i: number }
export const samePick = (a: Pick, b: Pick) => a.k === b.k && a.i === b.i

const mapShape = (s: Shape, f: (p: Vec2) => Vec2): Shape =>
  s.t === 'line' ? { ...s, a: f(s.a), b: f(s.b) } : s.t === 'arc' ? { ...s, a: f(s.a), m: f(s.m), b: f(s.b) }
    : s.t === 'circle' ? { ...s, c: f(s.c) } : { ...s, pts: s.pts.map(f) }

/** Bauteil samt Pads, Grafik, Texten und 3D-Modell um den Punkt f.at drehen (deg) und danach verschieben (d). */
function transformFootprint(b: Board, i: number, d: Vec2, deg: number): Board {
  const f = b.footprints[i]
  if (!f) return b
  const tf = (p: Vec2): Vec2 => add(add(f.at, rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, deg)), d)
  const nf: Footprint = {
    ...f, at: add(f.at, d), rot: f.rot + deg,
    pads: f.pads.map(p => ({ ...p, at: tf(p.at), rot: p.rot + deg })),
    graphics: f.graphics.map(g => ({ ...g, shape: mapShape(g.shape, tf) })),
    texts: f.texts.map(t => ({ ...t, at: tf(t.at), rot: t.rot + deg }))
  }
  const footprints = b.footprints.slice(); footprints[i] = nf
  const models3d = f.ref && b.models3d ? b.models3d.map(m => m.ref === f.ref ? { ...m, at: tf(m.at), rot: m.rot + deg } : m) : b.models3d
  return { ...b, footprints, models3d, ...ownAreas(b, f, tf), edited: true }
}
/** Sperrbereiche, die zu einem Bauteil gehören. Auf einem Nutzen gibt es denselben Bezeichner mehrmals: dann zählt das nächste Bauteil dieses Namens. */
function ownArea(b: Board, f: Footprint): (c: Cutout) => boolean {
  if (!f.ref || !b.pourCutouts?.some(c => c.part === f.ref)) return () => false
  const twins = b.footprints.filter(q => q !== f && q.ref === f.ref)
  return c => {
    if (c.part !== f.ref || !twins.length) return c.part === f.ref
    const n = c.poly.length || 1, x = c.poly.reduce((s, p) => s + p.x, 0) / n, y = c.poly.reduce((s, p) => s + p.y, 0) / n, d = (q: Footprint) => Math.hypot(q.at.x - x, q.at.y - y), mine = d(f)
    return twins.every(q => mine <= d(q))
  }
}
/** Sperrbereiche, die zu einem Bauteil gehören (Antennenfeld eines Moduls), ziehen mit ihm mit */
const ownAreas = (b: Board, f: Footprint, to: (p: Vec2) => Vec2, layer = (l: string) => l): Partial<Board> => { const own = ownArea(b, f); return b.pourCutouts?.some(own) ? { pourCutouts: b.pourCutouts.map(c => own(c) ? { ...c, layer: layer(c.layer), poly: c.poly.map(to) } : c) } : {} }
export const moveFootprint = (b: Board, i: number, d: Vec2) => d.x || d.y ? transformFootprint(b, i, d, 0) : b
export const rotateFootprint = (b: Board, i: number, deg: number) => transformFootprint(b, i, { x: 0, y: 0 }, deg)

export function removeItems(b: Board, picks: Pick[]): Board {
  const idx = (k: Pick['k']) => new Set(picks.filter(p => p.k === k).map(p => p.i))
  const fp = idx('fp'), tr = idx('track'), vi = idx('via')
  if (!fp.size && !tr.size && !vi.size) return b
  const refs = new Set([...fp].map(i => b.footprints[i]?.ref).filter(Boolean)), gone = [...fp].flatMap(i => b.footprints[i] ? [ownArea(b, b.footprints[i])] : [])
  return {
    ...b, edited: true,
    footprints: fp.size ? b.footprints.filter((_, i) => !fp.has(i)) : b.footprints,
    models3d: fp.size && b.models3d ? b.models3d.filter(m => !m.ref || !refs.has(m.ref)) : b.models3d,
    ...(b.pourCutouts?.some(c => gone.some(own => own(c))) ? { pourCutouts: b.pourCutouts.filter(c => !gone.some(own => own(c))) } : {}),
    tracks: tr.size ? b.tracks.filter((_, i) => !tr.has(i)) : b.tracks,
    vias: vi.size ? b.vias.filter((_, i) => !vi.has(i)) : b.vias
  }
}
export const addTracks = (b: Board, tracks: Track[]): Board => {
  const t = tracks.filter(t => Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) > 1e-6)
  return t.length ? { ...b, tracks: [...b.tracks, ...t], edited: true } : b
}
export const addVia = (b: Board, via: Via): Board => ({ ...b, vias: [...b.vias, via], edited: true })

/** Nächster freier Bezeichner mit diesem Präfix, z. B. „R" → „R18". Zählt Platine und Schaltplan, damit nichts doppelt vergeben wird. */
export function nextRef(b: Board, prefix: string): string {
  let max = 0
  for (const f of b.footprints) { const m = new RegExp('^' + prefix.replace(/[^A-Za-z]/g, '') + '(\\d+)$').exec(f.ref); if (m) max = Math.max(max, +m[1]) }
  for (const y of b.schematic?.symbols ?? []) { const m = new RegExp('^' + prefix.replace(/[^A-Za-z]/g, '') + '(\\d+)$').exec(y.ref); if (m) max = Math.max(max, +m[1]) }
  return prefix + (max + 1)
}
/**
 * Bezeichner der Prüfpunkte und Passermarken, die nur auf der Platine stehen (nicht im Schaltplan). Andere Bauteile nur auf
 * der Platine (z. B. einer eingelesenen) zählen nicht: Ein Schaltplan-Bauteil mit gleichem Bezeichner verbindet sich mit ihnen.
 */
export function boardOnlyRefs(b: Board): string[] {
  const sch = new Set((b.schematic?.symbols ?? []).map(y => y.ref))
  return b.footprints.filter(f => f.ref && !sch.has(f.ref) && (isTestPoint(f) || isFiducial(f))).map(f => f.ref)
}
/** Setzt einen Footprint aus der Bibliothek (im Ursprung, unverdreht) auf die Platine. Die Pads haben noch kein Netz. */
export function placeFootprint(b: Board, src: Footprint, at: Vec2, rot: number, ref: string, value = ''): Board {
  const cu = (layers: string[]) => layers.filter(l => l.endsWith('.Cu'))
  const fp: Footprint = {
    ...src, ref, value: value || src.value,
    // Durchsteck-Pads liegen auf allen Kupferlagen dieser Platine, nicht nur auf denen der Bibliotheksdatei
    pads: src.pads.map(p => ({ ...p, net: 0, layers: cu(p.layers).length > 1 ? [...b.copperLayers, ...p.layers.filter(l => !l.endsWith('.Cu'))] : p.layers })),
    texts: src.texts.map(t => ({ ...t, text: src.ref && t.text === src.ref ? ref : t.text.replace(/REF\*\*|\$\{REFERENCE\}/g, ref) }))
  }
  const placed = transformFootprint({ ...b, footprints: [...b.footprints, fp] }, b.footprints.length, { x: at.x - src.at.x, y: at.y - src.at.y }, rot)
  return { ...placed, ...(b.pourCutouts ? { pourCutouts: b.pourCutouts } : {}), edited: true }
}
/** Legt ein Netz an (oder findet es) und gibt seinen Index zurück. */
export function addNet(b: Board, name: string): { board: Board; net: number } {
  const n = name.trim(), i = b.nets.findIndex((x, k) => k > 0 && x.toUpperCase() === n.toUpperCase())
  if (!n) return { board: b, net: 0 }
  if (i > 0) return { board: b, net: i }
  return { board: { ...b, nets: [...b.nets, n], edited: true }, net: b.nets.length }
}
/** Frei gezogene Leiterbahnen (ohne Start auf Kupfer mit Netz) bekommen ein eigenes Netz „Frei-1", „Frei-2" … */
export const FREE_NET = /^Frei-\d+$/i
export const isFreeNet = (b: Board, net: number) => net > 0 && FREE_NET.test(b.nets[net] ?? '')
/** Name für eine frei gezogene Leiterbahn: der erste „Frei-n", den kein Kupfer benutzt (ungenutzte Namen werden wiederverwendet). */
export function freeNetName(b: Board): string {
  const used = new Set<number>([...b.tracks.map(t => t.net), ...b.vias.map(v => v.net), ...b.zones.map(z => z.net), ...(b.pours ?? []).map(p => p.net), ...b.footprints.flatMap(f => f.pads.map(p => p.net))])
  for (let k = 1; ; k++) {
    const n = `Frei-${k}`, i = b.nets.findIndex((x, j) => j > 0 && x.toUpperCase() === n.toUpperCase())
    if (i < 0 || !used.has(i)) return n
  }
}
/** Alles Kupfer eines Netzes gehört ab jetzt zu einem anderen (frei gezogene Bahn erreicht ein Netz). Der alte Name bleibt ungenutzt stehen. */
export function mergeNet(b: Board, from: number, into: number): Board {
  if (!from || !into || from === into) return b
  const m = <T extends { net: number }>(x: T): T => x.net === from ? { ...x, net: into } : x
  return {
    ...b, tracks: b.tracks.map(m), vias: b.vias.map(m), zones: b.zones.map(m), ...(b.pours ? { pours: b.pours.map(m) } : {}),
    footprints: b.footprints.map(f => f.pads.some(p => p.net === from) ? { ...f, pads: f.pads.map(m) } : f), edited: true
  }
}
/** Netzlose Leiterbahnen und Vias, die an einem Punkt hängen (über gemeinsame Endpunkte), bekommen ein Netz. */
export function adoptNet(b: Board, at: Vec2, layer: string | undefined, net: number): Board {
  const key = (p: Vec2) => Math.round(p.x * 1000) + ':' + Math.round(p.y * 1000)
  const tracks = b.tracks.slice(), vias = b.vias.slice(), seen = new Set<string>()
  const todo: { k: string; layer?: string }[] = [{ k: key(at), ...(layer ? { layer } : {}) }]
  let changed = false
  while (todo.length) {
    const { k, layer: L } = todo.pop()!, id = k + '|' + (L ?? '*')
    if (seen.has(id)) continue
    seen.add(id)
    // ein Sackloch verbindet nur die Lagen, durch die es geht
    vias.forEach((v, i) => { if (!v.net && key(v.at) === k && (!L || viaOn(v, L, b))) { vias[i] = { ...v, net }; changed = true; for (const layer of v.span ? viaLayers(v, b.copperLayers) : [undefined]) todo.push({ k, layer }) } })
    tracks.forEach((t, i) => {
      if (t.net || (L && t.layer !== L)) return
      const ka = key(t.a), kb = key(t.b)
      if (ka !== k && kb !== k) return
      tracks[i] = { ...t, net }; changed = true
      todo.push({ k: ka === k ? kb : ka, layer: t.layer })
    })
  }
  return changed ? { ...b, tracks, vias, edited: true } : b
}
/** Weist einem Pad ein Netz zu (0 = kein Netz). */
export function setPadNet(b: Board, fi: number, pi: number, net: number): Board {
  const f = b.footprints[fi]
  if (!f?.pads[pi] || f.pads[pi].net === net) return b
  const footprints = b.footprints.slice()
  footprints[fi] = { ...f, pads: f.pads.map((p, k) => k === pi ? { ...p, net } : p) }
  return { ...b, footprints, edited: true }
}

/** Knickpunkt einer 45°-geführten Verbindung von a nach b (erst gerade, dann schräg – oder umgekehrt). */
export function corner45(a: Vec2, b: Vec2, diagFirst: boolean): Vec2 {
  const dx = b.x - a.x, dy = b.y - a.y, sx = Math.sign(dx), sy = Math.sign(dy), m = Math.min(Math.abs(dx), Math.abs(dy))
  if (diagFirst) return { x: a.x + sx * m, y: a.y + sy * m }
  return { x: b.x - sx * m, y: b.y - sy * m }
}

/** Häufigste Leiterbahnbreite eines Netzes (sonst der ganzen Platine, sonst 0,25 mm). */
export function usualWidth(b: Board, net: number): number {
  const count = (ts: Track[]) => { const m = new Map<number, number>(); for (const t of ts) m.set(t.w, (m.get(t.w) ?? 0) + 1); return [...m].sort((x, y) => y[1] - x[1])[0]?.[0] }
  return count(b.tracks.filter(t => t.net === net)) ?? count(b.tracks) ?? b.rules?.trackStd ?? 0.25
}
export function usualVia(b: Board): { d: number; drill: number } {
  const m = new Map<string, number>(); for (const v of b.vias) { const k = v.d + '/' + v.drill; m.set(k, (m.get(k) ?? 0) + 1) }
  const k = [...m].sort((x, y) => y[1] - x[1])[0]?.[0]
  if (!k) return b.rules?.viaStd ?? { d: 0.6, drill: 0.3 }
  const [d, drill] = k.split('/').map(Number); return { d, drill }
}

const trackDist = (t: Track, p: Vec2) => {
  if (!t.m) return distToSegment(p, t.a, t.b)
  const pts = arcPoints(t.a, t.m, t.b, 0.2); let d = Infinity
  for (let k = 1; k < pts.length; k++) d = Math.min(d, distToSegment(p, pts[k - 1], pts[k]))
  return d
}
const padHit = (f: Footprint, p: Vec2, layers: Set<string> | null) => f.pads.findIndex(pd => pd.type !== 'np_thru' && (!layers || pd.layers.some(l => layers.has(l)))
  && pointInPoly(p.x, p.y, padOutline(pd)))

/** Umriss eines Bauteils (Pads und Grafik) als Rechteck – zum Anklicken und Hervorheben. */
export function footprintBox(f: Footprint): [number, number, number, number] { return fpBox(f, /SilkS|Fab|CrtYd/) }
/** Körper und Pads eines Bauteils (Fab-Umriss), ohne Hof und Bestückungsdruck */
export function bodyBox(f: Footprint): [number, number, number, number] { return fpBox(f, /Fab/) }
function fpBox(f: Footprint, layers: RegExp): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const ext = (p: Vec2) => { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
  for (const p of f.pads) for (const q of padOutline(p)) ext(q)
  for (const g of f.graphics) {
    if (!layers.test(g.layer)) continue
    const s = g.shape
    if (s.t === 'line') { ext(s.a); ext(s.b) } else if (s.t === 'arc') { ext(s.a); ext(s.m); ext(s.b) }
    else if (s.t === 'circle') { ext({ x: s.c.x - s.r, y: s.c.y - s.r }); ext({ x: s.c.x + s.r, y: s.c.y + s.r }) } else s.pts.forEach(ext)
  }
  if (x0 > x1) return [f.at.x - 0.5, f.at.y - 0.5, f.at.x + 0.5, f.at.y + 0.5]
  return [x0, y0, x1, y1]
}

/** Sackloch oder verdecktes Via nur anfassen, wenn wenigstens eine seiner Lagen eingeblendet ist */
const viaSeen = (b: Board, v: Via, visible: Set<string>) => !v.span || viaLayers(v, b.copperLayers).some(l => visible.has(l))
/** Was liegt unter dem Punkt? Reihenfolge: Via, Leiterbahn (sichtbare Lagen, aktive zuerst), Bauteil. */
export function pickAt(b: Board, p: Vec2, tol: number, visible: Set<string>, active: string): Pick | null {
  for (let i = b.vias.length - 1; i >= 0; i--) if (Math.hypot(b.vias[i].at.x - p.x, b.vias[i].at.y - p.y) <= b.vias[i].d / 2 + tol && viaSeen(b, b.vias[i], visible)) return { k: 'via', i }
  let best = -1, bestD = Infinity
  b.tracks.forEach((t, i) => {
    if (!visible.has(t.layer)) return
    const d = trackDist(t, p) - t.w / 2
    if (d <= tol && d - (t.layer === active ? 1000 : 0) < bestD) { bestD = d - (t.layer === active ? 1000 : 0); best = i }
  })
  if (best >= 0) return { k: 'track', i: best }
  for (let i = b.footprints.length - 1; i >= 0; i--) if (padHit(b.footprints[i], p, null) >= 0) return { k: 'fp', i }
  let fb = -1, area = Infinity
  b.footprints.forEach((f, i) => {
    const [x0, y0, x1, y1] = footprintBox(f)
    if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && (x1 - x0) * (y1 - y0) < area) { area = (x1 - x0) * (y1 - y0); fb = i }
  })
  return fb >= 0 ? { k: 'fp', i: fb } : null
}

export interface SnapHit { at: Vec2; net: number; layer?: string; kind: 'pad' | 'via' | 'track'; pad?: [number, number] }
/** Fangpunkt für das Verlegen: Pad-Mitte, Via-Mitte, Leiterbahnende oder ein Punkt auf einer Leiterbahn. */
export function snapAt(b: Board, p: Vec2, tol: number, visible: Set<string>, net?: number, freePads = false): SnapHit | null {
  const ok = (n: number) => net === undefined || !net || n === net
  let hit: SnapHit | null = null, bestD = Infinity
  const take = (h: SnapHit, d: number) => { if (d < bestD) { bestD = d; hit = h } }
  for (let fi = 0; fi < b.footprints.length; fi++) for (let pi = 0; pi < b.footprints[fi].pads.length; pi++) {
    const pd = b.footprints[fi].pads[pi]
    if (pd.type === 'np_thru' || !(ok(pd.net) || (freePads && !pd.net))) continue
    const cu = pd.layers.filter(l => l.endsWith('.Cu'))
    if (!cu.some(l => visible.has(l))) continue
    const d = Math.hypot(pd.at.x - p.x, pd.at.y - p.y)
    if (d <= tol || pointInPoly(p.x, p.y, padOutline(pd))) take({ at: pd.at, net: pd.net, layer: cu.length === 1 ? cu[0] : undefined, kind: 'pad', pad: [fi, pi] }, d * 0.5)
  }
  for (const v of b.vias) { if (!ok(v.net) || !viaSeen(b, v, visible)) continue; const d = Math.hypot(v.at.x - p.x, v.at.y - p.y); if (d <= Math.max(tol, v.d / 2)) take({ at: v.at, net: v.net, kind: 'via' }, d * 0.5) }
  for (const t of b.tracks) {
    if (!visible.has(t.layer) || !ok(t.net)) continue
    for (const e of [t.a, t.b]) { const d = Math.hypot(e.x - p.x, e.y - p.y); if (d <= Math.max(tol, t.w / 2)) take({ at: e, net: t.net, layer: t.layer, kind: 'track' }, d * 0.7) }
    if (!t.m && distToSegment(p, t.a, t.b) <= t.w / 2 + tol * 0.5) {
      const dx = t.b.x - t.a.x, dy = t.b.y - t.a.y, l2 = dx * dx + dy * dy, u = l2 ? Math.max(0, Math.min(1, ((p.x - t.a.x) * dx + (p.y - t.a.y) * dy) / l2)) : 0
      take({ at: { x: t.a.x + u * dx, y: t.a.y + u * dy }, net: t.net, layer: t.layer, kind: 'track' }, distToSegment(p, t.a, t.b) + tol)
    }
  }
  return hit
}

/** Zusammenhängender Leiterbahnzug: alle Leiterbahnen desselben Netzes, die über gemeinsame Endpunkte an i hängen (bis zu Pads, Vias und Abzweigen). */
export function trackRun(b: Board, i: number): number[] {
  const t0 = b.tracks[i]; if (!t0) return []
  const key = (p: Vec2) => Math.round(p.x * 1000) + ':' + Math.round(p.y * 1000)
  const ends = new Map<string, number[]>()
  b.tracks.forEach((t, k) => { if (t.net !== t0.net || t.layer !== t0.layer) return; for (const e of [t.a, t.b]) { const a = ends.get(key(e)); if (a) a.push(k); else ends.set(key(e), [k]) } })
  const stop = new Set(b.vias.map(v => key(v.at)))
  for (const f of b.footprints) for (const p of f.pads) stop.add(key(p.at))
  const run = new Set([i]), todo = [i]
  while (todo.length) {
    const t = b.tracks[todo.pop()!]
    for (const e of [t.a, t.b]) {
      const at = ends.get(key(e)) ?? []
      if (stop.has(key(e)) || at.length !== 2) continue // Abzweig oder Ende
      for (const k of at) if (!run.has(k)) { run.add(k); todo.push(k) }
    }
  }
  return [...run]
}

/**
 * Ganzer Pfad einer Leiterbahn: alle Stücke desselben Netzes, die ohne Abzweig zusammenhängen – auch über Vias
 * hinweg auf die andere Lage. Endet an Pads, an Abzweigen und an offenen Enden. Liefert Bahnen und die Vias dazwischen.
 */
export function trackPath(b: Board, i: number): { tracks: number[]; vias: number[] } {
  const t0 = b.tracks[i]; if (!t0) return { tracks: [], vias: [] }
  const key = (p: Vec2) => Math.round(p.x * 1000) + ':' + Math.round(p.y * 1000)
  const ends = new Map<string, number[]>()
  b.tracks.forEach((t, k) => { if (t.net !== t0.net) return; for (const e of [t.a, t.b]) { const a = ends.get(key(e)); if (a) a.push(k); else ends.set(key(e), [k]) } })
  const viaAt = new Map<string, number[]>()
  b.vias.forEach((v, k) => { if (v.net === t0.net) { const l = viaAt.get(key(v.at)); if (l) l.push(k); else viaAt.set(key(v.at), [k]) } })
  /** Vias an der Stelle, die von dieser Lage aus erreichbar sind (auch übereinander gesetzte Sacklöcher), und ihre Lagen */
  const through = (k: string, layer: string): { vias: number[]; on: Set<string> } | null => {
    const all = viaAt.get(k); if (!all) return null
    const on = new Set([layer]), got = new Set<number>()
    for (let grew = true; grew;) { grew = false; for (const v of all) { const l = viaLayers(b.vias[v], b.copperLayers); if (!got.has(v) && l.some(x => on.has(x))) { got.add(v); l.forEach(x => on.add(x)); grew = true } } }
    return got.size ? { vias: [...got], on } : null
  }
  const pads = new Set<string>()
  for (const f of b.footprints) for (const p of f.pads) pads.add(key(p.at))
  const run = new Set([i]), vias = new Set<number>(), todo = [i]
  while (todo.length) {
    const t = b.tracks[todo.pop()!]
    for (const e of [t.a, t.b]) {
      const k = key(e), v = through(k, t.layer), at = (ends.get(k) ?? []).filter(j => !v || v.on.has(b.tracks[j].layer))
      if (pads.has(k)) continue
      // an einem Via: weiter, wenn höchstens eine Bahn je Lage dort endet (Lagenwechsel ohne Abzweig)
      if (v) {
        const perLayer = new Map<string, number>()
        for (const j of at) perLayer.set(b.tracks[j].layer, (perLayer.get(b.tracks[j].layer) ?? 0) + 1)
        if ([...perLayer.values()].some(n => n > 1) || at.length > 2) continue
        v.vias.forEach(i => vias.add(i))
      } else if (at.filter(j => b.tracks[j].layer === t.layer).length !== 2) continue // Abzweig oder Ende
      for (const j of at) if (!run.has(j) && (v || b.tracks[j].layer === t.layer)) { run.add(j); todo.push(j) }
    }
  }
  return { tracks: [...run], vias: [...vias] }
}

// ---------- Mehrfachauswahl, Verschieben, Seitenwechsel ----------

/** Alles, was vollständig im Rechteck liegt (Bauteile mit ihrem Umriss, Leiterbahnen sichtbarer Lagen, Vias). */
export function picksInRect(b: Board, p: Vec2, q: Vec2, visible: Set<string>): Pick[] {
  const x0 = Math.min(p.x, q.x), x1 = Math.max(p.x, q.x), y0 = Math.min(p.y, q.y), y1 = Math.max(p.y, q.y)
  const inside = (v: Vec2, r = 0) => v.x - r >= x0 && v.x + r <= x1 && v.y - r >= y0 && v.y + r <= y1
  const out: Pick[] = []
  // Bauteile nach Körper und Pads (Fab-Umriss), nicht nach Hof und Bestückungsdruck: Die ragen bei Klemmen und Modulen
  // weit hinaus, und ein Rahmen um das sichtbare Bauteil wählte es dann nicht
  b.footprints.forEach((f, i) => { const [a, c, d, e] = bodyBox(f); if (a >= x0 && d <= x1 && c >= y0 && e <= y1) out.push({ k: 'fp', i }) })
  b.tracks.forEach((t, i) => { if (visible.has(t.layer) && inside(t.a) && inside(t.b) && (!t.m || inside(t.m))) out.push({ k: 'track', i }) })
  b.vias.forEach((v, i) => { if (inside(v.at, v.d / 2)) out.push({ k: 'via', i }) })
  return out
}

/**
 * Verschiebt die Auswahl um d und hält dabei alles verbunden:
 * - Leiterbahnen, die an etwas Verschobenem hängen (Leiterbahn, Via, Pad eines verschobenen Bauteils), werden mitgezogen.
 * - Ein Leiterbahnende, das auf einem Pad oder Via sitzt, das NICHT mitwandert, bleibt dort – die Leiterbahn wird gedehnt statt abgerissen.
 */
export function moveItems(b: Board, picks: Pick[], d: Vec2, anyAngle = !!b.rules?.anyAngle): Board {
  if ((!d.x && !d.y) || !picks.length) return b
  let nb = b
  const fps = new Set(picks.filter(p => p.k === 'fp').map(p => p.i))
  for (const i of fps) nb = moveFootprint(nb, i, d)
  const tr = new Set(picks.filter(p => p.k === 'track').map(p => p.i)), vi = new Set(picks.filter(p => p.k === 'via').map(p => p.i))
  const k = (p: Vec2) => Math.round(p.x * 1000) + ':' + Math.round(p.y * 1000)
  // Woran hängt ein Leiterbahnende? Pad (Punkt liegt im Pad, gleiches Netz, gleiche Lage) oder Via (gleiche Stelle, gleiches Netz)
  const padsOf = new Map<number, { fi: number; pd: Pad; poly?: Vec2[] }[]>()
  b.footprints.forEach((f, fi) => { for (const pd of f.pads) if (pd.net > 0 && pd.type !== 'np_thru') { const l = padsOf.get(pd.net) ?? []; l.push({ fi, pd }); padsOf.set(pd.net, l) } })
  const viaAt = new Map<string, number[]>()
  b.vias.forEach((v, i) => { const key = v.net + '|' + k(v.at), l = viaAt.get(key); if (l) l.push(i); else viaAt.set(key, [i]) })
  const anchor = (t: Track, p: Vec2): 'moved' | 'fixed' | null => {
    const v = viaAt.get(t.net + '|' + k(p))?.filter(i => viaOn(b.vias[i], t.layer, b))
    if (v?.length) return v.some(i => vi.has(i)) ? 'moved' : 'fixed'
    for (const c of padsOf.get(t.net) ?? []) {
      if (c.pd.type !== 'thru' && !c.pd.layers.includes(t.layer)) continue
      const r = Math.max(c.pd.size.x, c.pd.size.y)
      if (Math.abs(p.x - c.pd.at.x) > r || Math.abs(p.y - c.pd.at.y) > r) continue
      c.poly ??= padOutline(c.pd)
      if (pointInPoly(p.x, p.y, c.poly) || Math.hypot(p.x - c.pd.at.x, p.y - c.pd.at.y) < 1e-3) return fps.has(c.fi) ? 'moved' : 'fixed'
    }
    return null
  }
  const anchors = b.tracks.map(t => [anchor(t, t.a), anchor(t, t.b)] as const)
  // Enden ausgewählter Leiterbahnen, die wirklich wandern – daran hängende Nachbarn ziehen mit
  const moved = new Set<string>()
  for (const i of tr) { const t = b.tracks[i]; if (!t) continue; if (anchors[i][0] !== 'fixed') moved.add(`${t.net}|${t.layer}|${k(t.a)}`); if (anchors[i][1] !== 'fixed') moved.add(`${t.net}|${t.layer}|${k(t.b)}`) }
  let changed = false
  const tracks: Track[] = [], extra: Track[] = []
  b.tracks.forEach((t, i) => {
    const goes = (p: Vec2, an: 'moved' | 'fixed' | null) => an === 'moved' || (an !== 'fixed' && (tr.has(i) || moved.has(`${t.net}|${t.layer}|${k(p)}`)))
    const ga = goes(t.a, anchors[i][0]), gb = goes(t.b, anchors[i][1])
    if (!ga && !gb) { tracks.push(t); return }
    changed = true
    const n: Track = ga && gb ? { ...t, a: add(t.a, d), b: add(t.b, d), m: t.m ? add(t.m, d) : undefined } : { ...t, a: ga ? add(t.a, d) : t.a, b: gb ? add(t.b, d) : t.b, m: undefined }
    if (Math.hypot(n.a.x - n.b.x, n.a.y - n.b.y) < 1e-6) return
    // gedehnte Leiterbahn im 45°-Raster halten: Knick einfügen; vom festen Ende aus bleibt die alte Richtung
    if (!(ga && gb) && !t.m && !anyAngle && angleOff(n.a, n.b) > 0.5 && angleOff(t.a, t.b) <= 0.5) {
      const fixed = ga ? n.b : n.a, free = ga ? n.a : n.b, old = ga ? sub(t.a, t.b) : sub(t.b, t.a)
      const knees = [corner45(fixed, free, false), corner45(fixed, free, true)]
      const par = (k: Vec2) => { const v = sub(k, fixed), l = Math.hypot(v.x, v.y), lo = Math.hypot(old.x, old.y); return l < 1e-9 || lo < 1e-9 ? 0 : (v.x * old.x + v.y * old.y) / l / lo }
      const knee = par(knees[1]) > par(knees[0]) + 1e-9 ? knees[1] : knees[0]
      // erstes Stück bleibt an seiner Stelle (Nummern der übrigen ändern sich nicht), das zweite kommt ans Ende
      const parts = ([[fixed, knee], [knee, free]] as const).filter(([p, q]) => Math.hypot(p.x - q.x, p.y - q.y) > 1e-6).map(([p, q]) => ({ ...n, a: p, b: q }))
      tracks.push(parts[0]); extra.push(...parts.slice(1))
      return
    }
    tracks.push(n)
  })
  if (!changed && !vi.size) return nb
  const vias = vi.size ? b.vias.map((v, i) => vi.has(i) ? { ...v, at: add(v.at, d) } : v) : b.vias
  return { ...nb, tracks: [...tracks, ...extra], vias, edited: true }
}

const flipLayer = (l: string) => l.startsWith('F.') ? 'B.' + l.slice(2) : l.startsWith('B.') ? 'F.' + l.slice(2) : l
/**
 * Setzt ein Bauteil auf die andere Platinenseite: gespiegelt um die senkrechte Achse durch seinen Ursprung, Lagen getauscht.
 * Lokale Koordinaten und Drehung folgen der Vereinbarung von KiCad (siehe sideView): Die Bauform wird an ihrer x-Achse
 * gespiegelt und um 180° − Winkel gedreht – auf der Platine ist das dieselbe Spiegelung.
 */
export function flipFootprint(b: Board, i: number): Board {
  const f = b.footprints[i]
  if (!f) return b
  const mx = (p: Vec2): Vec2 => ({ x: 2 * f.at.x - p.x, y: p.y }), ly = (p: Vec2): Vec2 => ({ x: p.x, y: -p.y })
  const turn = (deg: number) => (((180 - deg) % 360) + 360) % 360
  const side = f.side === 'top' ? 'bottom' as const : 'top' as const
  const nf: Footprint = {
    ...f, side, rot: turn(f.rot),
    pads: f.pads.map(p => ({
      ...p, at: mx(p.at), local: ly(p.local), rot: turn(p.rot), layers: p.layers.map(flipLayer), ...(p.bare ? { bare: p.bare.map(flipLayer) } : {}),
      ...(p.poly ? { poly: p.poly.map(ly) } : {}), ...(p.drill?.off ? { drill: { ...p.drill, off: ly(p.drill.off) } } : {})
    })),
    graphics: f.graphics.map(g => ({ layer: flipLayer(g.layer), shape: mapShape(g.shape, mx) })),
    localGraphics: f.localGraphics.map(g => ({ layer: flipLayer(g.layer), shape: mapShape(g.shape, ly) })),
    ...(f.solids ? { solids: f.solids.map(s => ({ ...s, pts: s.pts.map(ly) })) } : {}),
    texts: f.texts.map(t => ({ ...t, layer: flipLayer(t.layer), at: mx(t.at), rot: -t.rot, mirror: !t.mirror })) // linksbündig bleibt linksbündig: Gespiegelte Schrift läuft vom Ankerpunkt aus schon in die andere Richtung
  }
  const footprints = b.footprints.slice(); footprints[i] = nf
  const models3d = f.ref && b.models3d ? b.models3d.map(m => m.ref === f.ref ? { ...m, at: mx(m.at), rot: turn(m.rot), side } : m) : b.models3d
  return { ...b, footprints, models3d, ...ownAreas(b, f, mx, flipLayer), edited: true }
}

// ---------- Platinenumriss ----------

const boxOf = (pts: Vec2[]) => { const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }; for (const p of pts) { bb.minX = Math.min(bb.minX, p.x); bb.minY = Math.min(bb.minY, p.y); bb.maxX = Math.max(bb.maxX, p.x); bb.maxY = Math.max(bb.maxY, p.y) } return bb }
/** Ersetzt die Außenkontur (mindestens drei Ecken). Ausschnitte bleiben erhalten. */
export function setOutline(b: Board, pts: Vec2[]): Board {
  if (pts.length < 3) return b
  return { ...ownOutline(b), outline: [pts, ...b.outline.slice(1)], bbox: boxOf(pts), edited: true }
}
export const rectOutline = (x: number, y: number, w: number, h: number): Vec2[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
/** Rechteck mit abgerundeten Ecken (Radius r) als Vieleck. */
export function roundedOutline(x: number, y: number, w: number, h: number, r: number): Vec2[] {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  if (r < 0.01) return rectOutline(x, y, w, h)
  const pts: Vec2[] = [], n = Math.max(4, Math.ceil(Math.PI / 2 * r / 0.15))
  const corner = (cx: number, cy: number, a0: number) => { for (let i = 0; i <= n; i++) { const a = a0 + Math.PI / 2 * i / n; pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }) } }
  corner(x + w - r, y + r, -Math.PI / 2); corner(x + w - r, y + h - r, 0); corner(x + r, y + h - r, Math.PI / 2); corner(x + r, y + r, Math.PI)
  return pts
}
/** Ecke der Außenkontur verschieben, einfügen (hinter Ecke i) oder entfernen. */
export const moveOutlinePoint = (b: Board, i: number, to: Vec2): Board => b.outline[0]?.[i] ? setOutline(b, b.outline[0].map((p, k) => k === i ? to : p)) : b
export const insertOutlinePoint = (b: Board, i: number, at: Vec2): Board => b.outline[0] ? setOutline(b, [...b.outline[0].slice(0, i + 1), at, ...b.outline[0].slice(i + 1)]) : b
export const removeOutlinePoint = (b: Board, i: number): Board => (b.outline[0]?.length ?? 0) > 3 ? setOutline(b, b.outline[0].filter((_, k) => k !== i)) : b
/** Ecke oder Kante der Außenkontur unter dem Punkt: { i, edge } – edge = Kante von Ecke i zur nächsten. */
export function outlineAt(b: Board, p: Vec2, tol: number): { i: number; edge: boolean } | null {
  const o = b.outline[0]; if (!o) return null
  let best = -1, bd = tol
  o.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= bd) { bd = d; best = i } })
  if (best >= 0) return { i: best, edge: false }
  o.forEach((q, i) => { const d = distToSegment(p, q, o[(i + 1) % o.length]); if (d <= bd) { bd = d; best = i } })
  return best >= 0 ? { i: best, edge: true } : null
}
/** Ausschnitt in der Platine anlegen bzw. entfernen (i ab 1). */
export const addCutout = (b: Board, pts: Vec2[]): Board => pts.length >= 3 && b.outline.length ? { ...b, outline: [...b.outline, pts], edited: true } : b
export const removeCutout = (b: Board, i: number): Board => i > 0 && b.outline[i] ? { ...b, outline: b.outline.filter((_, k) => k !== i), edited: true } : b

// ---------- Kupferflächen ----------

/** Vorrang für eine neue Fläche: über jeder größeren Fläche eines anderen Netzes, in die sie gezeichnet wird – sonst füllte die ältere zuerst und die neue bliebe leer */
function pourRank(b: Board, layer: string, net: number, outline: Vec2[]): number {
  const size = (l: Vec2[]) => { let s = 0; for (let i = 0, j = l.length - 1; i < l.length; j = i++) s += l[j].x * l[i].y - l[i].x * l[j].y; return Math.abs(s / 2) }
  const own = size(outline), meet = (q: Vec2[]) => outline.some(p => pointInPoly(p.x, p.y, q)) || q.some(p => pointInPoly(p.x, p.y, outline))
  return Math.max(0, ...(b.pours ?? []).filter(q => q.layer === layer && q.net !== net && q.outline.length >= 3 && size(q.outline) > own && meet(q.outline)).map(q => q.priority + 1))
}
/** Übliche Vorgaben für eine neue Kupferfläche. */
export function newPour(b: Board, layer: string, net: number, outline: Vec2[]): Pour {
  const c = Math.max(0.2, b.rules?.clearance ?? 0.2)
  return { layer, net, outline, clearance: c, edgeClearance: Math.max(0.3, b.rules?.edge ?? 0.3), minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: true, priority: pourRank(b, layer, net, outline) }
}
export const addPour = (b: Board, pour: Pour): Board => pour.outline.length >= 3 ? { ...b, pours: [...(b.pours ?? []), pour], edited: true } : b
export function updatePour(b: Board, i: number, p: Partial<Pour>): Board {
  if (!b.pours?.[i]) return b
  return { ...b, pours: b.pours.map((x, k) => k === i ? { ...x, ...p } : x), edited: true }
}
/** Entfernt eine Kupferfläche samt ihrer Füllung. */
export function removePour(b: Board, i: number): Board {
  if (!b.pours?.[i]) return b
  const pours = b.pours.filter((_, k) => k !== i)
  const zones = b.zones.filter(z => z.pour !== i).map(z => z.pour !== undefined && z.pour > i ? { ...z, pour: z.pour - 1 } : z)
  return { ...b, pours: pours.length ? pours : undefined, zones, edited: true }
}
/** Welche Kupferfläche (Vorgabe) liegt unter dem Punkt? Sichtbare Lagen, kleinste zuerst. */
export function pourAt(b: Board, p: Vec2, visible: Set<string>): number {
  let best = -1, area = Infinity
  b.pours?.forEach((q, i) => {
    if (!visible.has(q.layer) || !pointInPoly(p.x, p.y, q.outline)) return
    const bb = boxOf(q.outline), a = (bb.maxX - bb.minX) * (bb.maxY - bb.minY)
    if (a < area) { area = a; best = i }
  })
  return best
}
