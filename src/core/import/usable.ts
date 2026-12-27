// Unbrauchbare Zahlen einer Datei (keine Zahl, unendlich, weiter als 100 m weg): Die Rechenkerne lehnen sie mit einem Fehler
// ab, die Oberfläche ließe sich dann nicht mehr öffnen. Deshalb fallen solche Teile beim Einlesen weg – gezählt und genannt.
import { arcPoints, emptyBBox, shapeBBox } from '../geom'
import type { Board, Graphic, Pad, Shape, TextItem, Track, Vec2 } from '../model'

/** Größte Lage in mm und größte Breite bzw. größter Durchmesser in mm (wie edit/copper.ts und native/kernels/src/copper.rs) */
const MAX_POS = 1e5, MAX_SIZE = 2e4

const pos = (v: number) => Math.abs(v) <= MAX_POS // NaN fällt durch
const pt = (p: Vec2 | undefined | null) => !!p && pos(p.x) && pos(p.y)
const all = (l: Vec2[]) => l.every(pt)
const size = (v: number) => v >= 0 && v <= MAX_SIZE
/** Winkel in Grad: mehr als ein paar hundert Umdrehungen sind keine Angabe, sondern eine begrenzte Unzahl (number.ts) */
const ang = (v: number) => Math.abs(v) <= MAX_POS
/** wahr, wenn die Angabe fehlt oder eine brauchbare Zahl ist */
const opt = (v: number | undefined | null) => v === undefined || v === null || pos(v)
/** Auch der Bogen selbst muss im Bereich bleiben: Drei fast gerade liegende Punkte können einen riesigen Kreis beschreiben */
const arc = (a: Vec2, m: Vec2, b: Vec2) => pt(a) && pt(m) && pt(b) && all(arcPoints(a, m, b, 1e3))
const shape = (s: Shape) => size(s.w ?? 0) && (s.t === 'line' ? pt(s.a) && pt(s.b) : s.t === 'arc' ? arc(s.a, s.m, s.b) : s.t === 'circle' ? pt(s.c) && size(s.r) : all(s.pts))
export const usableTrack = (t: Track) => size(t.w) && (t.m ? arc(t.a, t.m, t.b) : pt(t.a) && pt(t.b))
const graphic = (g: Graphic) => shape(g.shape)
const text = (t: TextItem) => pt(t.at) && ang(t.rot ?? 0) && size(t.size) && size(t.thickness ?? 0)
const pad = (p: Pad) => pt(p.at) && pt(p.local) && ang(p.rot ?? 0) && size(p.size?.x) && size(p.size?.y) && opt(p.pasteMargin) && opt(p.maskGrow) && opt(p.clearance) && (!p.poly || all(p.poly)) &&
  (!p.drill || (size(p.drill.d) && size(p.drill.w ?? 0) && (!p.drill.off || pt(p.drill.off))))

/** Einträge an Ort und Stelle entfernen: Die Importer halten dieselben Listen auch unter eigenem Namen */
const weed = <T>(l: T[], good: (x: T) => boolean): number => { let k = 0; const n = l.length; for (const x of l) if (good(x)) l[k++] = x; l.length = k; return n - k }

/**
 * Entfernt alles mit unbrauchbaren Maßen aus der Platine und nennt Zahl und Art in den Hinweisen. Ändert die Platine selbst; ist
 * nichts zu tun, bleibt sie unberührt. Läuft am Ende jedes Einlesens und schon vorher, wo ein Importer selbst Flächen füllt.
 * Kupferflächen verlieren dabei nur ihren Umriss, damit die Verweise der Füllungen (Zone.pour) stimmen; siehe dropEmptyPours.
 */
export function dropUnusable(b: Board): Board {
  const lost: string[] = [], note = (n: number, what: string) => { if (n) lost.push(`${n} ${what}`) }

  note(b.outline.reduce((n, l) => n + weed(l, pt), 0), 'Punkt(e) des Platinenumrisses')
  // ohne Außenkontur sind auch die Ausschnitte nichts wert
  if (lost.length) { if (b.outline[0].length < 3) b.outline.length = 0; else weed(b.outline, l => l.length > 2) }
  note(weed(b.tracks, usableTrack), 'Leiterbahn(en)')
  note(weed(b.vias, v => pt(v.at) && size(v.d) && size(v.drill)), 'Via(s)')
  note(weed(b.footprints, f => pt(f.at) && ang(f.rot ?? 0)), 'Bauteil(e)')
  let pads = 0, draw = weed(b.graphics, graphic), words = weed(b.texts, text), fills = 0, pours = 0
  for (const f of b.footprints) { pads += weed(f.pads, pad); draw += Math.max(weed(f.graphics, graphic), weed(f.localGraphics, graphic)); words += weed(f.texts, text) }
  note(pads, 'Pad(s)')
  for (const p of b.pours ?? []) if (!all(p.outline) || ![p.clearance, p.edgeClearance, p.minWidth, p.thermalGap, p.spokeWidth].every(opt)) { p.outline = []; pours++ }
  note(pours, 'Kupferfläche(n)')
  for (const z of b.zones) {
    const good = z.polys.map((p, i) => all(p) && (z.holes?.[i] ?? []).every(all)), n = good.filter(x => !x).length; if (!n) continue
    fills += n; if (z.holes) z.holes = z.polys.flatMap((_, i) => good[i] ? [z.holes![i] ?? []] : []); z.polys = z.polys.filter((_, i) => good[i])
  }
  note(fills, 'gefüllte Teilfläche(n)')
  note(weed(b.pourCutouts ?? [], c => all(c.poly)), 'Sperrfläche(n) oder Ausschnitt(e)')
  note(draw, 'Zeichnungselement(e)'); note(words, 'Text(e)')
  note(weed(b.models3d ?? [], m => pt(m.at) && [m.rot, m.rx, m.ry, m.rz].every(ang) && pos(m.dz)), '3D-Modell(e)')

  const bb = b.bbox
  if (lost.length || ![bb.minX, bb.minY, bb.maxX, bb.maxY].every(pos)) {
    const n = emptyBBox(), dot = (p: Vec2) => shapeBBox({ t: 'line', a: p, b: p, w: 0 }, n)
    if (b.outline[0]) b.outline[0].forEach(dot); else { b.footprints.forEach(f => { dot(f.at); f.pads.forEach(p => dot(p.at)) }); b.tracks.forEach(q => { dot(q.a); dot(q.b) }) }
    Object.assign(bb, Number.isFinite(n.minX) ? n : { minX: 0, minY: 0, maxX: 0, maxY: 0 })
  }
  if (lost.length) b.warnings.push(`Unbrauchbare Maße in der Datei (keine Zahl oder mehr als 100 m): Weggelassen sind ${lost.join(', ')}. Bitte mit der Quelldatei vergleichen und dort berichtigen.`)
  return b
}

/** Kupferflächen ohne Umriss entfernen. Ihre Füllung ist weiter Kupfer, nur ohne Vorgabe; die Verweise der übrigen rücken nach. */
export function dropEmptyPours(b: Board): Board {
  const pours = b.pours; if (!pours?.some(p => !p.outline.length)) return b
  let k = 0; const at = pours.map(p => p.outline.length ? k++ : undefined)
  b.pours = pours.filter(p => p.outline.length)
  b.zones = b.zones.filter(z => z.polys.length).map(z => { if (z.pour === undefined) return z; const { pour, ...rest } = z; return at[pour] === undefined ? rest : { ...rest, pour: at[pour] } })
  return b
}
