// Prüfungen rund um Pads und Lot: Druck und Lack, Vias am Pad, Lotpaste, Wärmeanbindung, spitze Winkel.
import { netShown } from '../netNames'
import type { Footprint, Pad, Shape, Side, Vec2 } from '../model'
import { isFiducial, isPin, isTestPoint, viaOn } from '../model'
import { circlePoints, distToSegment, padOutline, pointInPoly, polyArea } from '../geom'
import { shapeSegs } from '../edit/copper'
import { textLines } from '../export/strokeFont'
import { isThermalPad, padArea, pasteApertures } from '../export/paste'
import { isPadVia } from '../drc'
import { AREA_RATIO, SRC, STENCIL, STENCIL_THIN } from './limits'
import { boxOf, perimeter, pointGap, polyGap, segGap, walk } from './shapes'
import { isLeg, listRefs, many, mm, nameOf, type Contact, type Ctx, type DfmItem, type DfmSpot, type Open, viaDepth } from './types'

const SIDES = ['top', 'bottom'] as const, sideName = (s: Side) => s === 'top' ? 'oben' : 'unten'
const maskL = (s: Side) => s === 'top' ? 'F.Mask' : 'B.Mask', silkL = (s: Side) => s === 'top' ? 'F.SilkS' : 'B.SilkS'
const cu = (p: Pad) => isPin(p)
/** Stellen je Bauteil zusammenziehen: die engste bleibt */
function perPart(s: DfmSpot[], low = true): DfmSpot[] {
  const m = new Map<string, DfmSpot>()
  for (const x of s) { const k = (x.refs ?? []).join('|'), o = m.get(k); if (!o || (low ? x.value! < o.value! : x.value! > o.value!)) m.set(k, x) }
  return [...m.values()].sort((a, b) => low ? a.value! - b.value! : b.value! - a.value!)
}
/** Wärmepad: auch dann, wenn die Bibliothek es aus mehreren Pads derselben Nummer zusammensetzt */
function heatPad(f: Footprint, p: Pad): boolean {
  if (isThermalPad(f, p)) return true
  const all = f.pads.filter(q => q.type === 'smd' && cu(q)), same = all.filter(q => q.num === p.num), rest = all.filter(q => q.num !== p.num)
  if (same.length < 2 || rest.length < 4) return false
  const area = rest.map(padArea).sort((a, b) => a - b)[rest.length >> 1], b = boxOf(rest.map(q => q.at))
  return same.reduce((s, q) => s + padArea(q), 0) > 3 * area && p.at.x > b[0] && p.at.x < b[2] && p.at.y > b[1] && p.at.y < b[3]
}
const refsOf = (s: DfmSpot[], n = 8) => listRefs(s.map(x => x.refs?.[0] ?? '?'), n)

export function silkCheck(c: Ctx, out: DfmItem[]) {
  const b = c.board; let lines = 0; const before = out.length
  for (const side of SIDES) {
    const layer = silkL(side), all: { pts: Vec2[]; w: number }[] = []
    const shape = (s: Shape) => { for (const q of shapeSegs(s).segs) all.push({ pts: [q.a, q.b], w: 2 * q.r }) }
    for (const g of b.graphics) if (g.layer === layer) shape(g.shape)
    for (const t of b.texts) if (t.layer === layer && t.text.trim()) all.push(...textLines(t))
    b.footprints.forEach((f, i) => { if (!c.inside[i]) return; for (const g of f.graphics) if (g.layer === layer) shape(g.shape); for (const t of f.texts) if (t.layer === layer && t.text.trim()) all.push(...textLines(t)) })
    lines += all.length
    const hit = new Map<Open, number>()
    for (const l of all) for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1], e = l.pts[i]
      for (const o of c.openGrid[side].near(boxOf([a, e], l.w / 2))) {
        const g = segGap(a, e, o.poly).d
        // nur echte Überdeckung: Druck, der bloß an die Öffnung stößt, bleibt
        const deep = l.w / 2 - g
        if (deep > 0.03) hit.set(o, Math.max(hit.get(o) ?? 0, deep))
      }
    }
    if (!hit.size) continue
    const s = perPart([...hit].map(([o, v]) => ({ at: o.pad.at, refs: [nameOf(b.footprints[o.fp])], value: v })), false)
    out.push({ id: 'silkPad', key: `on|${side}`, level: 'info', state: 'finding', at: s[0].at, layer, refs: s[0].refs, spots: s, limit: 'kein Druck in der Lötstopp-Öffnung, 0,15 mm Abstand zum Pad', source: SRC.jlcPcb, drc: 'silk', text: `Bestückungsdruck ${sideName(side)} liegt auf ${many(hit.size, 'einem Pad', 'Pads')} (${refsOf(s)}). Der Fertiger schneidet ihn dort weg, Linien und Schrift sind dann unterbrochen.` })
  }
  if (out.length === before) out.push(lines ? { id: 'silkPad', key: 'ok', level: 'info', state: 'ok', text: 'Kein Bestückungsdruck liegt auf einem Pad.', limit: 'kein Druck in der Lötstopp-Öffnung', source: SRC.jlcPcb } : { id: 'silkPad', key: 'open', level: 'info', state: 'open', text: 'Nicht geprüft: Die Datei enthält keinen Bestückungsdruck.' })
}

export function maskCheck(c: Ctx, out: DfmItem[]) {
  const b = c.board, dark = /^(black|white|schwarz|wei(ß|ss))/i.test(b.look?.mask ?? ''), lim = dark && c.fab.copperOz < 2 ? Math.max(0.13, c.fab.maskBridge) : c.fab.maskBridge
  const src = `${SRC.jlcPcb} (1 oz: 0,10 mm, schwarz und weiß 0,13 mm; 2 oz: 0,20 mm); ${SRC.pcbway} (4 bis 5 mil)`
  // Netze mit einem einzigen Pad (unbeschaltete Halterungen) kann Lot nicht falsch verbinden
  const pads: number[] = []; for (const f of b.footprints) for (const p of f.pads) if (p.net) pads[p.net] = (pads[p.net] ?? 0) + 1
  let pairs = 0, bare = 0, opens = 0; const before = out.length
  for (const side of SIDES) {
    const list = c.opens[side], idx = new Map(list.map((o, i) => [o, i])), none: DfmSpot[] = [], thin: DfmSpot[] = []
    const lay = c.outer[side], show = new Map<Open, number>()
    opens += list.length
    for (const o of list) {
      const f = b.footprints[o.fp]
      if (!cu(o.pad) || f.netTie || /JUMPER|SOLDER_?BRIDGE|NETTIE/i.test(f.lib)) continue
      for (const q of c.openGrid[side].near(boxOf(o.poly, lim))) {
        if (idx.get(q)! <= idx.get(o)! || !cu(q.pad) || q.pad.net === o.pad.net && (q.pad.net || q.pad.num === o.pad.num)) continue
        const web = polyGap(o.poly, q.poly, lim), cuGap = polyGap(o.copper, q.copper, 2)
        pairs++
        if (web.d >= lim - 0.005 || cuGap.d < 0.02) continue
        const g = b.footprints[q.fp], s = { at: web.at, refs: q.fp === o.fp ? [nameOf(f)] : [nameOf(f), nameOf(g)], value: web.d };
        (web.d < 0.005 ? none : thin).push(s)
      }
      // Kupfer eines anderen Netzes, das in der Öffnung blank liegt
      if (!o.pad.net || pads[o.pad.net] < 2 || isFiducial(f)) continue
      let deep = 0
      for (const i of c.tracks(lay).near(o.box)) { const t = b.tracks[i]; if (t.net && t.net !== o.pad.net && !t.m) { const d = segGap(t.a, t.b, o.poly).d; if (d < t.w / 2) deep = Math.max(deep, Math.min(t.w, t.w / 2 - d)) } }
      const area = c.area(lay); let hits = 0
      for (const q of walk(o.poly, 0.15)) { const n = area.at(q.x, q.y); if (n && n !== o.pad.net) hits++ }
      if (hits > 1) deep = Math.max(deep, 0.03)
      if (deep > 0.02) { show.set(o, deep); bare++ }
    }
    for (const [s0, key] of [[none, 'none'], [thin, 'thin']] as const) {
      if (!s0.length) continue
      const s = perPart(s0)
      out.push({ id: 'maskWeb', key: `${key}|${side}`, level: key === 'none' ? 'warn' : 'info', state: 'finding', at: s[0].at, layer: maskL(side), refs: s[0].refs, value: s[0].value, min: lim, spots: s, limit: `Steg mindestens ${mm(lim)} mm${dark ? ' (dunkler oder weißer Lack)' : ''}`, source: src, drc: 'mask',
        text: key === 'none' ? `Zwischen Pads verschiedener Netze bleibt ${sideName(side)} an ${many(s0.length, 'einer Stelle', 'Stellen')} gar kein Lötstopplack stehen (${refsOf(s)}). Dort können sich Lötbrücken bilden.` : `Der Lötstoppsteg ist ${sideName(side)} an ${many(s0.length, 'einer Stelle', 'Stellen')} schmaler als ${mm(lim)} mm (${refsOf(s)}, kleinster ${mm(s[0].value!, 3)} mm). Der Fertiger lässt ihn dort weg oder verkleinert die Öffnungen.` })
    }
    if (show.size) {
      const s = perPart([...show].map(([o, v]) => ({ at: o.pad.at, refs: [nameOf(b.footprints[o.fp])], value: v })), false)
      out.push({ id: 'maskCopper', key: `bare|${side}`, level: 'warn', state: 'finding', at: s[0].at, layer: maskL(side), refs: s[0].refs, value: s[0].value, spots: s, limit: 'kein fremdes Kupfer in der Öffnung, 0,09 mm Abstand', source: SRC.jlcPcb, text: `In der Lötstopp-Öffnung von ${many(show.size, 'einem Pad', 'Pads')} liegt ${sideName(side)} Kupfer eines anderen Netzes blank (${refsOf(s)}). Lot kann beide verbinden.` })
    }
  }
  if (!out.slice(before).some(o => o.id === 'maskWeb')) out.push(opens ? { id: 'maskWeb', key: 'ok', level: 'info', state: 'ok', text: `Alle Stege zwischen Pads verschiedener Netze sind mindestens ${mm(lim)} mm breit (${pairs} enge Nachbarn).`, limit: `mindestens ${mm(lim)} mm`, source: src } : { id: 'maskWeb', key: 'open', level: 'info', state: 'open', text: 'Nicht geprüft: Die Datei enthält keine Lötstopp-Öffnungen.' })
  if (!bare) out.push(opens ? { id: 'maskCopper', key: 'ok', level: 'info', state: 'ok', text: `In ${opens} Lötstopp-Öffnungen liegt kein Kupfer eines anderen Netzes blank.`, source: SRC.jlcPcb } : { id: 'maskCopper', key: 'open', level: 'info', state: 'open', text: 'Nicht geprüft: Die Datei enthält keine Lötstopp-Öffnungen.' })
}

/** Vias in und neben SMD-Pads: Lot läuft in die Bohrung */
export function viaPadCheck(c: Ctx, out: DfmItem[]) {
  const b = c.board, exp = b.maskExpansion ?? 0.05
  const filled = b.copperLayers.length >= 6 && /^jlc/.test(c.fab.id)
  const bad: DfmSpot[] = [], fine: DfmSpot[] = [], cut: DfmSpot[] = [], raw: DfmSpot[] = [], close: DfmSpot[] = []
  let smd = 0; const loss = (d: number, depth: number, o: Open, th: boolean) => Math.PI / 4 * d * d * depth / (padArea(o.pad) * STENCIL * 0.5 * (th ? 0.57 : 1))
  for (const side of SIDES) {
    const lay = c.outer[side]
    smd += c.opens[side].filter(o => o.pad.type === 'smd' && cu(o.pad)).length
    const inPad = new Map<Open, number>()
    for (const v of b.vias) {
      if (!viaOn(v, lay, b)) continue
      const r = v.drill / 2
      for (const o of c.openGrid[side].near([v.at.x - r - 0.5, v.at.y - r - 0.5, v.at.x + r + 0.5, v.at.y + r + 0.5])) {
        const f = b.footprints[o.fp]; if (o.pad.type !== 'smd' || !cu(o.pad) || isFiducial(f) || isTestPoint(f) || f.dnp) continue
        if (pointInPoly(v.at.x, v.at.y, o.copper)) { inPad.set(o, (inPad.get(o) ?? 0) + loss(v.drill, viaDepth(c, v), o, heatPad(f, o.pad))); continue }
        const hole = pointGap(v.at, o.poly) - r, refs = [nameOf(f)], open = (side === 'top' ? v.tentTop : v.tentBottom) === false
        if (hole < -0.05) cut.push({ at: v.at, refs, value: hole, layer: lay })
        else if (open && hole + r - v.d / 2 - exp < c.fab.maskBridge - 0.005) raw.push({ at: v.at, refs, value: Math.max(0, hole + r - v.d / 2 - exp), layer: lay })
        else { const g = pointGap(v.at, o.copper) - r; if (g < 0.25 - 0.01) close.push({ at: v.at, refs, value: Math.max(0, g), layer: lay }) }
      }
    }
    for (const o of c.opens[side]) {
      const f = b.footprints[o.fp]; if (f.dnp || o.pad.type !== 'smd' || !cu(o.pad)) continue
      const th = heatPad(f, o.pad)
      for (const p of f.pads) if (p.num === o.pad.num && isPadVia(f, p) && pointInPoly(p.at.x, p.at.y, o.copper)) inPad.set(o, (inPad.get(o) ?? 0) + loss(p.drill!.d, c.T, o, th))
    }
    for (const [o, share] of inPad) { const f = b.footprints[o.fp], s = { at: o.pad.at, refs: [nameOf(f)], value: share, layer: lay }; (heatPad(f, o.pad) || share < 1 || padArea(o.pad) > 4 ? fine : bad).push(s) }
  }
  const pof = 'Abhilfe: Via neben das Pad setzen oder „gefüllt und überkupfert" bestellen (Aufpreis bei 2 und 4 Lagen, bei JLCPCB ab 6 Lagen Standard).'
  const src = `${SRC.ecWick}; ${SRC.jlcPcb}`, lim = 'keine offenen Vias in SMD-Pads'
  if (filled && (bad.length || fine.length)) out.push({ id: 'viaInPad', key: 'filled', level: 'info', state: 'ok', text: `Vias in ${many(bad.length + fine.length, 'einem SMD-Pad', 'SMD-Pads')}: JLCPCB füllt und überkupfert sie bei ${b.copperLayers.length} Lagen ohne Zusatzbestellung. Bei einem anderen Fertiger bitte ausdrücklich bestellen.`, limit: lim, source: src })
  else {
    if (bad.length) { const s = perPart(bad, false); out.push({ id: 'viaInPad', key: 'small', level: 'warn', state: 'finding', at: s[0].at, layer: s[0].layer, refs: s[0].refs, spots: s, limit: lim, source: src, text: `Vias liegen in ${many(bad.length, 'einem SMD-Pad', 'SMD-Pads')}, in deren Bohrung das ganze Lot verschwinden kann (${refsOf(s)}; gerechnet mit ${mm(STENCIL)} mm Schablone, geschätzt). Ist das Via nicht gefüllt, fehlt das Lot am Bauteil. ${pof}` }) }
    if (fine.length) { const s = perPart(fine, false); out.push({ id: 'viaInPad', key: 'large', level: 'info', state: 'finding', at: s[0].at, layer: s[0].layer, refs: s[0].refs, spots: s, limit: lim, source: src, text: `Vias in ${many(fine.length, 'einem großen Pad oder Wärmepad', 'großen Pads oder Wärmepads')} (${refsOf(s)}). Sie führen Wärme und Strom ab, ein Teil des Lots läuft aber in die Bohrungen. Ob es genug sind, beurteilt die Schaltungsprüfung (nur bei Kühlpads von ICs). Bohrungen bis 0,3 mm und Lack auf der Gegenseite halten den Verlust klein.` }) }
    if (!bad.length && !fine.length) out.push(smd ? { id: 'viaInPad', key: 'ok', level: 'info', state: 'ok', text: `Kein Via liegt in einem der ${smd} SMD-Pads.`, limit: lim, source: src } : { id: 'viaInPad', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Es gibt keine SMD-Pads.' })
  }
  const n0 = out.length
  if (cut.length && !filled) { const s = perPart(cut); out.push({ id: 'viaNearPad', key: 'cut', level: 'warn', state: 'finding', at: s[0].at, layer: s[0].layer, refs: s[0].refs, value: s[0].value, min: 0, spots: s, limit: 'Bohrung ganz unter Lötstopplack', source: src, text: `Die Lötstopp-Öffnung von ${many(cut.length, 'einem Pad schneidet eine Via-Bohrung', 'Pads schneidet eine Via-Bohrung')} an (${refsOf(s)}). Das Loch lässt sich dort nicht mit Lack verschließen, Lot läuft hinein. Via vom Pad wegrücken.` }) }
  if (raw.length && !filled) { const s = perPart(raw); out.push({ id: 'viaNearPad', key: 'open', level: 'warn', state: 'finding', at: s[0].at, layer: s[0].layer, refs: s[0].refs, value: s[0].value, min: c.fab.maskBridge, spots: s, limit: `Lacksteg zwischen Pad und offenem Via mindestens ${mm(c.fab.maskBridge)} mm`, source: src, text: `Zwischen ${many(raw.length, 'einem Pad und einem offenen Via', 'Pads und offenen Vias')} hält kein Lötstoppsteg (${refsOf(s)}). Lot kann vom Pad in das Via laufen. Via abdecken oder wegrücken.` }) }
  if (close.length) { const s = perPart(close); out.push({ id: 'viaNearPad', key: 'near', level: 'info', state: 'finding', at: s[0].at, layer: s[0].layer, refs: s[0].refs, value: s[0].value, min: 0.25, spots: s, limit: 'mindestens 0,25 mm von der Padkante zur Bohrung', source: SRC.ecTomb, text: `${many(close.length, 'Ein Via liegt', 'Vias liegen')} näher als 0,25 mm neben einem SMD-Pad (${refsOf(s)}, kleinster ${mm(s[0].value!)} mm). Mit Lack abgedeckt geht das meist, Eurocircuits empfiehlt mehr Abstand.` }) }
  if (out.length === n0) out.push(smd && b.vias.length ? { id: 'viaNearPad', key: 'ok', level: 'info', state: 'ok', text: filled ? 'Vias neben SMD-Pads sind bei JLCPCB ab 6 Lagen gefüllt, es läuft kein Lot hinein.' : 'Alle Vias haben mindestens 0,25 mm Abstand zu SMD-Pads.', limit: 'mindestens 0,25 mm', source: SRC.ecTomb } : { id: 'viaNearPad', key: 'none', level: 'info', state: 'open', na: true, text: `Nicht geprüft: Es gibt keine ${smd ? 'Vias' : 'SMD-Pads'}.` })
}

/** Wie viel des Padumfangs hängt auf einer Lage an Kupfer desselben Netzes? */
export function contact(c: Ctx, p: Pad, layer: string): Contact {
  // je Pad gemerkt, nicht je Lage und Größe: Übereinanderliegende Pads verschiedener Form haben verschiedene Umrisse
  let mine = c.touch.get(p); if (!mine) c.touch.set(p, mine = new Map())
  const had = mine.get(layer); if (had) return had
  const ring = padOutline(p, 0.06), pts = walk(ring, 0.1), b = c.board, area = c.area(layer), near = c.tracks(layer).near(boxOf(ring)).map(i => b.tracks[i]).filter(t => t.net === p.net)
  let z = 0, t = 0, runs = 0
  const on = pts.map(q => { const a = area.at(q.x, q.y) === p.net, k = near.some(s => distToSegment(q, s.a, s.b) <= s.w / 2); if (a) z++; else if (k) t++; return a || k })
  on.forEach((v, i) => { if (v && !on[(i + on.length - 1) % on.length]) runs++ })
  const n = pts.length || 1, r = { frac: (z + t) / n, zone: z / n, tracks: t / n, runs: runs || (on[0] ? 1 : 0), per: perimeter(ring), solid: z / n > 0.7 }
  mine.set(layer, r); return r
}

/** Kleine Zweipoler, von denen ein Pad voll an einer Fläche hängt und das andere nur an einer Leiterbahn */
export function tombstoneCheck(c: Ctx, out: DfmItem[]) {
  const s: DfmSpot[] = [], small: DfmSpot[] = []; let n = 0
  for (const p of c.parts) {
    if (!['chipR', 'chipC', 'chipL', 'chipLED', 'chipF'].includes(p.pk.kind) || p.pk.style === 'array') continue
    const pads = p.f.pads.filter(q => q.type === 'smd' && cu(q)), L = Math.max(p.pk.l, p.pk.w); if (pads.length !== 2 || L > 1.75) continue
    n++
    const lay = c.outer[p.f.side], [a, b] = pads.map(q => contact(c, q, lay)), hi = a.frac > b.frac ? a : b, lo = hi === a ? b : a
    // breites Kupfer an einem Pad (Fläche ohne Wärmefalle), höchstens eine Leiterbahn oder Wärmefalle am anderen
    if (hi.zone > 0.7 && lo.frac < 0.35) (L < 1.2 ? small : s).push({ at: p.f.at, refs: [p.name], value: hi.frac - lo.frac, layer: lay })
  }
  const src = `${SRC.ecTomb}: beide Pads gleich anbinden`, lim = 'beide Pads ähnlich stark ans Kupfer gebunden'
  for (const [x, lvl, size] of [[small, 'warn', '0402 oder kleiner'], [s, 'info', '0603']] as const) if (x.length) { const y = perPart(x, false); out.push({ id: 'tombstone', key: size, level: lvl, state: 'finding', at: y[0].at, layer: y[0].layer, refs: y[0].refs, spots: y, limit: lim, source: src, text: `${many(x.length, 'Ein Bauteil', 'Bauteile')} der Größe ${size} ${x.length === 1 ? 'hängt' : 'hängen'} mit einem Pad ohne Wärmefalle in einer Kupferfläche, mit dem anderen nur an einer Leiterbahn (${refsOf(y)}). Beim Löten schmilzt das Lot ungleich, das Teil kann sich aufstellen.` }) }
  if (!s.length && !small.length) out.push(n ? { id: 'tombstone', key: 'ok', level: 'info', state: 'ok', text: `${n} Zweipoler bis Größe 0603 hängen mit beiden Pads ähnlich am Kupfer.`, limit: lim, source: src } : { id: 'tombstone', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Es gibt keine Zweipoler bis Größe 0603.' })
}

/** Beine ohne Wärmefalle in großen Flächen (kalte Lötstelle) und große Pads, die nur an einem Steg hängen */
export function heatPadCheck(c: Ctx, out: DfmItem[]) {
  const cold: DfmSpot[] = [], one: DfmSpot[] = []; let legs = 0, big = 0
  const viaIn = (q: Pad, lay: string) => { const o = padOutline(q), b = boxOf(o); return c.board.vias.some(v => v.net === q.net && v.at.x > b[0] && v.at.x < b[2] && v.at.y > b[1] && v.at.y < b[3] && viaOn(v, lay, c.board) && pointInPoly(v.at.x, v.at.y, o)) }
  for (const p of c.parts) {
    if (p.pk.kind === 'mech') continue
    let worst = 0, at: Vec2 | undefined
    for (const q of p.f.pads) {
      if (!q.net || !cu(q)) continue
      if (isLeg(q)) { legs++; const n = c.board.copperLayers.filter(l => q.layers.includes(l) && contact(c, q, l).solid).length; if (n > worst) { worst = n; at = q.at } }
      else if (q.type === 'smd' && padArea(q) > 4) {
        const lay = c.outer[p.f.side], k = contact(c, q, lay); big++
        // nur ein schmaler Steg, keine Vias im Pad
        if (k.runs === 1 && k.zone > 0 && k.frac * k.per < 0.6 && !viaIn(q, lay)) one.push({ at: q.at, refs: [p.name], value: k.frac * k.per, layer: lay })
      }
    }
    if (worst) cold.push({ at: at!, refs: [p.name], value: worst })
  }
  const src = SRC.own
  if (cold.length) { const s = perPart(cold, false), top = s[0].value!; out.push({ id: 'heatPads', key: 'solid', level: top >= 3 ? 'warn' : 'info', state: 'finding', at: s[0].at, refs: s[0].refs, spots: s, limit: 'Wärmefalle an Beinen, die von Hand oder in der Welle gelötet werden', source: src, text: `Beine von ${many(s.length, 'einem Durchsteckteil liegen', 'Durchsteckteilen liegen')} ohne Wärmefalle in Kupferflächen (${refsOf(s)}${top > 1 ? `, bis zu ${top} Lagen` : ''}). Für hohen Strom ist das richtig, beim Handlöten zieht die Fläche aber die Wärme weg: kräftiger Kolben oder Vorwärmen.` }) }
  if (one.length) { const s = perPart(one); out.push({ id: 'heatPads', key: 'one', level: 'info', state: 'finding', at: s[0].at, refs: s[0].refs, value: s[0].value, spots: s, limit: 'große Pads an mehr als einer Seite angebunden', source: src, text: `Große Pads hängen nur an einem schmalen Steg an ihrer Fläche (${refsOf(s)}, schmalster ${mm(s[0].value!)} mm). Strom und Wärme laufen dort durch eine Engstelle.` }) }
  if (!cold.length && !one.length) out.push(legs + big ? { id: 'heatPads', key: 'ok', level: 'info', state: 'ok', text: `${legs} Beine und ${big} große Pads geprüft: keine Lötstelle ohne Wärmefalle, kein großes Pad an nur einem Steg.`, source: src } : { id: 'heatPads', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Es gibt weder Durchsteckbeine noch große Pads mit Netz.' })
}

/** Zwei Leiterbahnen, die spitz aufeinandertreffen */
export function acidCheck(c: Ctx, out: DfmItem[]) {
  const b = c.board, at = new Map<string, number[]>(), key = (l: string, p: Vec2) => `${l}|${Math.round(p.x * 1000)}|${Math.round(p.y * 1000)}`, s: DfmSpot[] = []
  b.tracks.forEach((t, i) => { for (const p of [t.a, t.b]) { const k = key(t.layer, p), l = at.get(k); if (l) l.push(i); else at.set(k, [i]) } })
  const outer = new Set(Object.values(c.outer))
  for (const l of at.values()) {
    if (l.length !== 2) continue
    const [t, u] = l.map(i => b.tracks[i]); if (t.m || u.m || t.net !== u.net) continue
    const p = [t.a, t.b].find(q => [u.a, u.b].some(r => Math.hypot(q.x - r.x, q.y - r.y) < 0.002)); if (!p) continue
    const far = (x: typeof t) => Math.hypot(x.a.x - p.x, x.a.y - p.y) > Math.hypot(x.b.x - p.x, x.b.y - p.y) ? x.a : x.b, f = far(t), g = far(u)
    const l1 = Math.hypot(f.x - p.x, f.y - p.y), l2 = Math.hypot(g.x - p.x, g.y - p.y), w = Math.max(t.w, u.w); if (l1 < 1.5 * w || l2 < 1.5 * w) continue
    const deg = Math.acos(Math.max(-1, Math.min(1, ((f.x - p.x) * (g.x - p.x) + (f.y - p.y) * (g.y - p.y)) / l1 / l2))) * 180 / Math.PI
    if (deg > 80 || deg < 1) continue
    // Pad, Via oder Fläche decken die Ecke zu
    if (outer.has(t.layer) && c.openGrid[t.layer === c.outer.top ? 'top' : 'bottom'].near([p.x, p.y, p.x, p.y]).some(o => pointInPoly(p.x, p.y, o.poly)) || b.vias.some(v => Math.hypot(v.at.x - p.x, v.at.y - p.y) < v.d / 2) || c.area(t.layer).at(p.x, p.y) === t.net) continue
    s.push({ at: p, refs: [netShown(b, t.net) || '?'], value: deg })
  }
  if (s.length) { s.sort((x, y) => x.value! - y.value!); out.push({ id: 'acid', key: 'bend', level: 'info', state: 'finding', at: s[0].at, value: s[0].value, spots: s, limit: 'Knick mindestens 90°', source: SRC.own, text: `${many(s.length, 'Eine Leiterbahn knickt', 'Leiterbahnen knicken')} spitzer als 80° ab (${listRefs(s.map(x => `${x.refs![0]} ${mm(x.value!, 0)}°`), 4)}). In solchen Ecken kann Ätzmittel stehen bleiben; heutige Fertiger beherrschen das meist, sauberer ist ein Knick mit 45°.` }) }
  else out.push(b.tracks.length ? { id: 'acid', key: 'ok', level: 'info', state: 'ok', text: `Keine Leiterbahn knickt spitzer als 80° ab (${b.tracks.length} Stücke).`, source: SRC.own } : { id: 'acid', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Es gibt keine Leiterbahnen.' })
}

/** Lotpaste: löst sie sich aus der Schablone, und wie viel liegt auf Wärmepads? */
export function pasteCheck(c: Ctx, out: DfmItem[]) {
  const thin: DfmSpot[] = [], tiny: DfmSpot[] = [], full: DfmSpot[] = [], few: DfmSpot[] = []; let n = 0

  for (const a of pasteApertures(c.board)) {
    const f = a.f, refs = [a.ref || '?']
    let worst = Infinity
    for (const q of a.apertures) { n++; const o = q.shape === 'circle' && !q.poly && Math.abs(q.size.x - q.size.y) < 1e-6 ? circlePoints(q.at, q.size.x / 2) : padOutline(q); worst = Math.min(worst, Math.abs(polyArea(o)) / perimeter(o)) }
    if (worst / STENCIL_THIN < AREA_RATIO - 0.01) tiny.push({ at: a.pad.at, refs, value: worst / STENCIL_THIN }); else if (worst / STENCIL < AREA_RATIO - 0.01) thin.push({ at: a.pad.at, refs, value: worst / STENCIL })
    if (f && isThermalPad(f, a.pad) && c.parts.some(p => p.f === f && (p.pk.kind === 'qfn' || p.pk.kind === 'gullwing'))) { if (a.coverage > 0.85) full.push({ at: a.pad.at, refs, value: a.coverage }); else if (a.coverage < 0.3) few.push({ at: a.pad.at, refs, value: a.coverage }) }
  }
  const lim = `Öffnungsfläche mindestens ${mm(AREA_RATIO)} der Wandfläche (IPC-7525B)`
  if (tiny.length) { const s = perPart(tiny); out.push({ id: 'paste', key: 'tiny', level: 'info', state: 'finding', at: s[0].at, refs: s[0].refs, spots: s, limit: lim, source: SRC.jlcStencil, text: `Pastenöffnungen von ${many(s.length, 'einem Bauteil', 'Bauteilen')} sind auch für eine ${mm(STENCIL_THIN)} mm dünne Schablone klein (${refsOf(s)}, Verhältnis ${mm(s[0].value!)}). Die Paste löst sich dort unzuverlässig; Bestücker vergrößern solche Öffnungen gern.` }) }
  if (thin.length) { const s = perPart(thin); out.push({ id: 'paste', key: 'thin', level: 'info', state: 'finding', at: s[0].at, refs: s[0].refs, spots: s, limit: lim, source: SRC.jlcStencil, text: `Für ${refsOf(s)} ist eine Schablone mit ${mm(STENCIL_THIN)} mm statt ${mm(STENCIL)} mm nötig, damit sich die Paste sauber löst (Verhältnis ${mm(s[0].value!)}).` }) }
  if (full.length) { const s = perPart(full, false); out.push({ id: 'paste', key: 'full', level: 'warn', state: 'finding', at: s[0].at, refs: s[0].refs, spots: s, limit: 'rund 50 bis 80 % der Padfläche', source: SRC.own, text: `Das Wärmepad von ${refsOf(s)} bekommt Paste auf ${mm(s[0].value! * 100, 0)} % seiner Fläche. Das Bauteil kann aufschwimmen und die Beine verlieren den Kontakt. Öffnung in Felder teilen.` }) }
  if (few.length) { const s = perPart(few); out.push({ id: 'paste', key: 'few', level: 'info', state: 'finding', at: s[0].at, refs: s[0].refs, spots: s, limit: 'rund 50 bis 80 % der Padfläche', source: SRC.own, text: `Das Wärmepad von ${refsOf(s)} bekommt nur auf ${mm(s[0].value! * 100, 0)} % seiner Fläche Paste. Die Wärme fließt dann schlechter in die Platine.` }) }
  if (!tiny.length && !thin.length && !full.length && !few.length) out.push(n ? { id: 'paste', key: 'ok', level: 'info', state: 'ok', text: `${n} Pastenöffnungen lassen sich mit einer ${mm(STENCIL)} mm dicken Schablone drucken.`, limit: lim, source: SRC.jlcStencil } : { id: 'paste', key: 'open', level: 'info', state: 'open', na: !c.parts.some(p => p.smd) || undefined, text: 'Nicht geprüft: Es gibt keine Pastenöffnungen.' })
}
