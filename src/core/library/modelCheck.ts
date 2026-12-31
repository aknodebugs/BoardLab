// Passt ein geladenes 3D-Modell überhaupt zu seinem Bauteil? Verglichen wird, was die Netzpunkte hergeben: Größe und Lage mit den Angaben
// der Quelldatei (modelSpec.ts), die Beine mit den Bohrungen, die Höhe mit der genannten Bauhöhe – und ohne solche Angaben, ob Maße und
// Lage zu den Pads in einer sinnvollen Größenordnung stehen. Ein Modell, das deutlich danebenliegt, wird nicht gezeigt: Es meldet den
// Grund, und an seiner Stelle steht der gezeichnete Ersatzkörper. Von Hand zugewiesene Modelle prüft niemand nach.
import type { Footprint, Model3D } from '../model'
import { classify, type PkgInfo } from '../packages'
import { rotate } from '../geom'
import { modelExtent, modelPoints, type Box3, type Doubt } from './partModels'
import { specOf, tilted, type SpecBox } from './modelSpec'

const de = (v: number, d = 1) => v.toFixed(d).replace('.', ',')
/** Was über die Netzpunkte hinaus für die Prüfung gebraucht wird, einmal je Bauform und Modell gerechnet */
export interface ModelFacts { box: Box3; /** Bohrungen mit einem Bein darin und Bohrungen insgesamt */ hit: number; holes: number; /** Anteil der Beine, die neben den Bohrungen durch die Platine gingen */ stray: number }

/** Beine zählen: Alles, was unter der Oberfläche der Platine liegt, steckt bei einem bedrahteten Teil in seinen Bohrungen. */
function legsOf(f: Footprint, pl: Model3D, points: Iterable<ArrayLike<number>>): Pick<ModelFacts, 'hit' | 'holes' | 'stray'> {
  const holes = f.pads.filter(p => p.drill && (p.type === 'thru' || p.type === 'np_thru')).map(p => {
    const o = p.drill!.off ? rotate(p.drill!.off, p.rot - f.rot) : { x: 0, y: 0 }
    return { x: p.local.x + o.x, y: p.local.y + o.y, r: Math.max(p.drill!.d, p.drill!.w ?? 0, p.type === 'thru' ? Math.min(p.size.x, p.size.y) : 0) / 2 + 0.25, num: p.num, thru: p.type === 'thru', hit: false }
  })
  let n = 0, out = 0
  if (holes.length) modelPoints(f, pl, points, (x, y, z) => {
    if (z > -0.35) return
    n++
    const h = holes.find(q => Math.hypot(x - q.x, y - q.y) <= q.r)
    if (h) h.hit = true; else out++
  })
  // Mehrere Bohrungen mit derselben Nummer sind Wahlmöglichkeiten (Elko mit zwei Rastern): Eine davon genügt
  const nums = new Map<string, boolean>(); holes.forEach((h, i) => { if (h.thru) { const k = h.num || `#${i}`; nums.set(k, h.hit || !!nums.get(k)) } })
  const wired = [...nums.values()]
  return { holes: wired.length, hit: wired.filter(Boolean).length, stray: n ? out / n : 0 }
}
/** Maße, Lage und Beine eines platzierten Modells; undefined ohne brauchbare Punkte */
export function modelFacts(f: Footprint, pl: Model3D, points: Iterable<ArrayLike<number>>): ModelFacts | undefined {
  const box = modelExtent(f, pl, points)
  return box && { box, ...legsOf(f, pl, points) }
}

/** Bauarten, bei denen das „H" im Namen nicht die Höhe über der Platine nennt (Körperlänge beim TO-220, Stiftlänge, Rastermaß) */
const LOOSE_H = new Set<PkgInfo['kind']>(['to220', 'axial', 'header', 'socket', 'usb', 'xt', 'terminal'])
const side = (a: number, b: number) => ({ mid: (a + b) / 2, len: b - a })
/**
 * Grund, warum das Modell nicht zum Bauteil passt; undefined = nichts einzuwenden. alone: Es ist das einzige des Bauteils – von mehreren
 * (Sockel und Baustein) sagt eines allein weder über die Größe noch über die Beine etwas.
 */
export function modelDoubt(f: Footprint, m: ModelFacts, alone = true, pk: PkgInfo = classify({ ...f, body: undefined })): string | undefined {
  if (!alone || pk.kind === 'none' || pk.kind === 'mech') return undefined
  const s = specOf(f), first = doubtBy(f, m, pk, s)
  return first && f.model3d && tilted(f.model3d) && !doubtBy(f, m, pk, specOf(f, true)) ? undefined : first
}
/** Vergleich mit einer Lesart der Angaben (s); fehlen sie, zählen nur Beine, Bauhöhe und grobe Fehler */
function doubtBy(f: Footprint, m: ModelFacts, pk: PkgInfo, s: SpecBox | undefined): string | undefined {
  const { box } = m, x = side(box.minX, box.maxX), y = side(box.minY, box.maxY)
  if (s) {
    const a = side(s.minX, s.maxX), b = side(s.minY, s.maxY), size = (p: number, q: number) => Math.abs(p - q) > 0.4 + 0.12 * q, off = (p: number, q: number, l: number) => Math.abs(p - q) > 0.25 + 0.04 * l
    if (s.xKnown && size(x.len, a.len) || s.yKnown && size(y.len, b.len)) return `Das gefundene Modell ist ${de(x.len)} × ${de(y.len)} mm groß, laut Platinendatei misst es ${s.xKnown && s.yKnown ? `${de(a.len)} × ${de(b.len)} mm` : `${de(s.xKnown ? a.len : b.len)} mm in ${s.xKnown ? 'x' : 'y'}`}.`
    if (s.xKnown && off(x.mid, a.mid, a.len) || s.yKnown && off(y.mid, b.mid, b.len)) return `Das gefundene Modell säße ${de(Math.hypot(x.mid - a.mid, y.mid - b.mid))} mm neben der Stelle, die die Platinendatei nennt.`
  }
  // Bauhöhe, wenn Datei oder Name sie nennen
  const h = s?.zKnown ? s.z1 : (pk.hFrom === 'file' || pk.hFrom === 'name') && !LOOSE_H.has(pk.kind) ? pk.h : 0
  // An der Platinenkante sitzende Teile (Koaxbuchse) reichen auf beide Seiten; ihre Höhe nennt das ganze Teil
  const wrongH = (v: number) => Math.abs(v - h) > 0.8 + 0.3 * h
  if (h > 0.5 && box.z1 > 0.3 && wrongH(box.z1) && wrongH(box.z1 - box.z0)) return `Das gefundene Modell ist ${de(box.z1)} mm hoch, das Bauteil ${de(h)} mm.`
  if (m.holes >= 2 && box.z0 < -0.8) {
    if (m.hit <= m.holes / 2) return m.hit ? `Von ${m.holes} Anschlüssen treffen die Beine des Modells nur ${m.hit}.` : 'Die Beine des Modells treffen keine der Bohrungen.'
    if (m.hit < m.holes && m.stray > 0.35) return 'Die Beine des Modells liegen neben den Bohrungen.'
  }
  if (s) {
    // Fehlt die Höhe, ist nach dem Kippen eine Seite unbekannt. Ihre Länge muss trotzdem zum Rest passen, und das Modell muss die Stelle treffen, die die Datei nennt
    const known = [s.xKnown ? s.maxX - s.minX : 0, s.yKnown ? s.maxY - s.minY : 0, s.zKnown ? s.z1 - s.z0 : 0], most = 3 * Math.max(...known) + 2
    for (const [ok, l, at, name] of [[s.xKnown, x, (s.minX + s.maxX) / 2, 'x'], [s.yKnown, y, (s.minY + s.maxY) / 2, 'y']] as const) {
      if (ok) continue
      if (l.len > most) return `Das gefundene Modell ist in ${name} ${de(l.len)} mm lang, das passt nicht zu den übrigen Maßen der Platinendatei.`
      const away = Math.abs(at - l.mid) - l.len / 2; if (away > 0.5) return `Das gefundene Modell säße ${de(away)} mm neben der Stelle, die die Platinendatei nennt.`
    }
    return undefined
  }
  // Ohne Angaben der Datei: nur grobe Fehler – falsche Einheit, weit neben den Pads, in der Luft
  const px = side(Math.min(...f.pads.map(p => p.local.x - p.size.x / 2)), Math.max(...f.pads.map(p => p.local.x + p.size.x / 2))), py = side(Math.min(...f.pads.map(p => p.local.y - p.size.y / 2)), Math.max(...f.pads.map(p => p.local.y + p.size.y / 2)))
  if (!f.pads.length || !(px.len > 0.2) || !(py.len > 0.2)) return undefined
  const both = (t: (a: number, b: number) => boolean) => t(x.len, px.len) && t(y.len, py.len)
  if (both((a, b) => a < b / 8)) return `Das Modell ist mit ${de(x.len, 2)} × ${de(y.len, 2)} mm viel zu klein für seine Pads – vermutlich eine falsche Maßeinheit.`
  if (both((a, b) => a > b * 15 && a > 20)) return `Das Modell ist mit ${de(x.len, 0)} × ${de(y.len, 0)} mm viel zu groß für seine Pads – vermutlich eine falsche Maßeinheit.`
  const gap = Math.max(Math.abs(x.mid - px.mid) - (x.len + px.len) / 2, Math.abs(y.mid - py.mid) - (y.len + py.len) / 2)
  if (gap > 1) return `Das Modell säße ${de(gap)} mm neben den Pads des Bauteils.`
  if (box.z0 > 3) return `Das Modell schwebte ${de(box.z0)} mm über der Platine.`
  return undefined
}

/** Prüfung für planModels: rechnet gleiche Bauformen mit gleichem Modell nur einmal. points: Netzpunkte je Schlüssel */
export function modelJudge(points: (key: string) => Iterable<ArrayLike<number>> | undefined, cache = new Map<string, string | undefined>()): Doubt {
  return (f, m, alone) => {
    const l = rotate({ x: m.at.x - f.at.x, y: m.at.y - f.at.y }, -f.rot), pads = f.pads.reduce((s, p) => s + Math.abs(p.local.x) * 3 + Math.abs(p.local.y) * 7 + p.size.x + p.size.y + (p.drill?.d ?? 0), 0)
    const id = [m.key, f.lib, f.side, m.side, ((m.rot - f.rot) % 360 + 360) % 360, l.x.toFixed(3), l.y.toFixed(3), m.rx, m.ry, m.rz, m.dz, alone, f.pads.length, pads.toFixed(2), f.height ?? '', f.props.Height ?? '', f.props['3D Model Title'] ?? '', JSON.stringify(f.model3d ?? '')].join('|')
    if (cache.has(id)) return cache.get(id)
    const pts = points(m.key), facts = pts && modelFacts(f, m, pts), why = facts && modelDoubt(f, facts, alone)
    cache.set(id, why); return why
  }
}
