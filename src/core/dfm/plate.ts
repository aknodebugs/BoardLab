// Prüfungen an der Platine selbst: Bohrung zu Dicke, Langlöcher, Randbohrungen, Kante und V-Nut, Nutzen, Passermarken.
import type { Vec2 } from '../model'
import { isPin } from '../model'
import { arcPoints, distToLoop, drillAxis, padOutline, pointInPoly } from '../geom'
import { fiducialNeed } from '../edit/fiducials'
import { segSeg } from '../edit/copper'
import { SRC } from './limits'
import { boxOf, Grid } from './shapes'
import { listRefs, many, mm, nameOf, viaDepth, type Ctx, type DfmItem, type DfmSpot } from './types'

export function holeCheck(c: Ctx, out: DfmItem[]) {
  const b = c.board, src = `${SRC.pcbway} (bis 8:1 normal, bis 10:1 mittel, bis 12:1 hoch, darüber nicht zugesagt)`
  let worst = 0; const bad: DfmSpot[] = [], mid: DfmSpot[] = []
  let blank = 0
  const add = (d: number, depth: number, at: Vec2, ref: string) => { if (!(d > 0.05)) { blank++; return } const r = depth / d; worst = Math.max(worst, r); if (r > 12.01) bad.push({ at, refs: [ref], value: r }); else if (r > 8.01) mid.push({ at, refs: [ref], value: r }) }
  for (const v of b.vias) add(v.drill, viaDepth(c, v), v.at, (b.nets[v.net] ?? '').replace(/^\//, '') || 'Via')
  b.footprints.forEach((f, i) => { if (c.inside[i]) for (const p of f.pads) if (p.type === 'thru' && p.drill) add(Math.min(p.drill.d, p.drill.w ?? p.drill.d), c.T, p.at, nameOf(f)) })
  for (const [s, lvl] of [[bad, 'warn'], [mid, 'info']] as const) if (s.length) {
    s.sort((x, y) => y.value! - x.value!)
    out.push({ id: 'holes', key: lvl, level: lvl, state: 'finding', at: s[0].at, value: s[0].value, min: lvl === 'warn' ? 12 : 8, spots: s, limit: 'Platinendicke höchstens 8-mal so groß wie die Bohrung', source: src, text: `${many(s.length, 'Eine Bohrung ist', 'Bohrungen sind')} für die Platinendicke ${mm(c.T)} mm sehr klein (Verhältnis bis ${mm(s[0].value!, 1)}:1). ${lvl === 'warn' ? 'Die Hülse wird innen dünn, viele Fertiger lehnen das ab oder berechnen einen Aufpreis. Größer bohren oder dünnere Platine.' : 'Fertigbar, liegt aber über dem Normalbereich von 8:1 und kostet oft Aufpreis.'}` })
  }
  if (blank) out.push({ id: 'holes', key: 'blank', level: 'info', state: 'open', text: `${many(blank, 'Eine Bohrung hat', 'Bohrungen haben')} in der Datei keinen Durchmesser und ${blank === 1 ? 'wurde' : 'wurden'} nicht geprüft.` })
  if (!bad.length && !mid.length && (worst || !blank)) out.push(worst ? { id: 'holes', key: 'ok', level: 'info', state: 'ok', text: `Die kleinste Bohrung steht im Verhältnis ${mm(worst, 1)}:1 zur Platinendicke.`, value: worst, min: 8, limit: 'höchstens 8:1', source: src } : { id: 'holes', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Es gibt keine durchkontaktierten Bohrungen.' })

  // Langlöcher und halbe Bohrungen am Rand
  const f0 = c.fab, narrow: DfmSpot[] = [], tight: DfmSpot[] = [], short: DfmSpot[] = [], half: DfmSpot[] = []; let slots = 0
  b.footprints.forEach((f, i) => {
    if (!c.inside[i]) return
    for (const p of f.pads) {
      if (!p.drill) continue
      const w = Math.min(p.drill.d, p.drill.w ?? p.drill.d), l = Math.max(p.drill.d, p.drill.w ?? p.drill.d), refs = [nameOf(f)], plated = p.type === 'thru'
      if (l > w + 0.02) {
        slots++
        const min = plated ? f0.slotPlated : f0.slotNpth, hard = plated ? f0.slotPlated : 0.8
        if (w < hard - 0.005) narrow.push({ at: p.at, refs, value: w }); else if (w < min - 0.005) tight.push({ at: p.at, refs, value: w })
        if (l < 2 * w - 0.02 && plated) short.push({ at: p.at, refs, value: l / w })
      }
      if (plated && c.outline) { const a = drillAxis(p), d = Math.min(distToLoop(a.a, c.outline), distToLoop(a.b, c.outline)); if (d < a.r - 0.05) half.push({ at: p.at, refs, value: 2 * a.r }) }
    }
  })
  const n0 = out.length, lim = `Breite mindestens ${mm(f0.slotPlated)} mm mit Kupfer, ${mm(f0.slotNpth)} mm ohne Kupfer`, sSrc = `${SRC.jlcPcb}; ${SRC.pcbway} (0,5 und 0,8 mm, Länge mindestens 2 × Breite)`
  if (narrow.length) out.push({ id: 'slots', key: 'narrow', level: 'warn', state: 'finding', at: narrow[0].at, refs: narrow[0].refs, value: narrow[0].value, spots: narrow, limit: lim, source: sSrc, text: `${many(narrow.length, 'Ein Langloch ist', 'Langlöcher sind')} schmaler, als die Fräser der Fertiger es zulassen (${listRefs(narrow.map(s => `${s.refs![0]} ${mm(s.value!)} mm`), 4)}).` })
  if (tight.length) out.push({ id: 'slots', key: 'tight', level: 'info', state: 'finding', at: tight[0].at, refs: tight[0].refs, value: tight[0].value, min: f0.slotNpth, spots: tight, limit: lim, source: sSrc, text: `Langlöcher ohne Kupfer unter ${mm(f0.slotNpth)} mm Breite (${listRefs(tight.map(s => `${s.refs![0]} ${mm(s.value!)} mm`), 4)}): PCBWay nennt 0,8 mm als Grenze, JLCPCB ${mm(f0.slotNpth)} mm.` })
  if (short.length) out.push({ id: 'slots', key: 'short', level: 'info', state: 'finding', at: short[0].at, refs: short[0].refs, value: short[0].value, min: 2, spots: short, limit: 'Länge mindestens 2 × Breite', source: sSrc, text: `Kurze Langlöcher (${listRefs(short.map(s => s.refs![0]), 6)}): Unter der doppelten Breite verläuft der Bohrer, die Lage kann um einige Hundertstel abweichen.` })
  if (half.length) { const small = half.filter(s => s.value! < 0.5 - 0.005); out.push({ id: 'slots', key: 'half', level: small.length ? 'warn' : 'info', state: 'finding', at: half[0].at, refs: half[0].refs, value: half[0].value, min: 0.5, spots: half, limit: 'Randbohrungen mindestens 0,5 mm, Platine ab 10 × 10 mm und 0,6 mm Dicke', source: SRC.jlcPcb, text: `${many(half.length, 'Eine durchkontaktierte Bohrung liegt', 'Durchkontaktierte Bohrungen liegen')} auf der Platinenkante (${listRefs(half.map(s => s.refs![0]), 4)}). Halbe Bohrungen am Rand sind eine Sonderfertigung mit Aufpreis und gehören in die Bestellung${small.length ? `; unter 0,5 mm fertigt sie JLCPCB nicht` : ''}.` }) }
  if (out.length === n0) out.push(slots ? { id: 'slots', key: 'ok', level: 'info', state: 'ok', text: `${slots} Langlöcher halten Breite und Länge ein.`, limit: lim, source: sSrc } : { id: 'slots', key: 'open', level: 'info', state: 'open', na: true, text: 'Nichts zu prüfen: Es gibt weder Langlöcher noch Bohrungen auf der Kante.' })
}

const VCUT = /V[- ]?(CUT|SCOR|GROOVE|NUT|RITZ)|RITZ(EN|LINIE)|KERBFR/i
/** So nah (mm, Lochrand bis Fräskante) sitzt wenigstens ein Loch einer Abbrechreihe an der Kontur (Richtwert): Der Steg endet beidseits an einem gefrästen Schlitz */
const BITE_EDGE = 1
/**
 * Abbrechsteg: alle Löcher auf einer Geraden oder auf zwei parallelen Reihen links und rechts des Stegs, je mindestens vier.
 * Runde Lochkränze und Lochfelder (Lautsprecher, Mikrofon, Lüftung) sind keiner, auch nicht ein Feld aus nur zwei Reihen: Dort ist der
 * Abstand der Reihen gleich dem der Löcher. Am Abbrechsteg liegt dazwischen der Steg.
 */
function isRow(p: Vec2[]): boolean {
  return p.some((q, i) => {
    if (!i) return false
    const L = Math.hypot(q.x - p[0].x, q.y - p[0].y); if (L < 1e-6) return false
    const off = p.map(r => ((r.x - p[0].x) * (q.y - p[0].y) - (r.y - p[0].y) * (q.x - p[0].x)) / L).sort((a, b) => a - b), rows: number[][] = []
    for (const v of off) { const r = rows[rows.length - 1]; if (r && v - r[0] < 0.15) r.push(v); else rows.push([v]) }
    if (rows.length > 2 || !rows.every(r => r.length >= 4)) return false
    if (rows.length === 1) return true
    const pitch = Math.min(...p.flatMap((r, k) => p.slice(k + 1).map(s => Math.hypot(s.x - r.x, s.y - r.y)))), apart = rows[1][0] - rows[0][0]
    return Math.abs(apart - pitch) > 0.1
  })
}
interface Panel { cuts: { a: Vec2; b: Vec2 }[]; bites: { at: Vec2; d: number }[][]; label: boolean }
/** Merkmale eines Nutzens: V-Nut-Linien quer über die Platte, Lochreihen zum Abbrechen */
export function findPanel(c: Ctx): Panel {
  const b = c.board, cuts: Panel['cuts'] = [], bites: Panel['bites'] = []
  const labels = [...b.texts, ...b.footprints.flatMap(f => f.texts)].filter(t => VCUT.test(t.text)), layers = new Set([...labels.map(t => t.layer), ...b.graphics.map(g => g.layer).filter(l => VCUT.test(l))])
  if (!c.outline) return { cuts, bites, label: !!labels.length }
  const ob = boxOf(c.outline), W = ob[2] - ob[0], H = ob[3] - ob[1]
  for (const g of [...b.graphics, ...b.footprints.flatMap(f => f.graphics)]) {
    if (g.shape.t !== 'line' || !layers.has(g.layer)) continue
    const { a, b: e } = g.shape, dx = Math.abs(a.x - e.x), dy = Math.abs(a.y - e.y)
    if (dy < 0.05 && dx > 0.95 * W && a.y > ob[1] + 0.5 && a.y < ob[3] - 0.5 || dx < 0.05 && dy > 0.95 * H && a.x > ob[0] + 0.5 && a.x < ob[2] - 0.5) if (!cuts.some(q => Math.abs(q.a.x - a.x) + Math.abs(q.a.y - a.y) < 0.2 || Math.abs(q.a.x - e.x) + Math.abs(q.a.y - e.y) < 0.2)) cuts.push({ a, b: e })
  }
  // Lochreihen: kleine runde Löcher ohne Kupfer in gerader Reihe mit weniger als 1,3 mm Abstand, an einer Fräskante. Mitten auf der Platine sind es Lochfelder
  const loops = [c.outline, ...c.holes], atEdge = (q: { at: Vec2; d: number }) => loops.some(l => distToLoop(q.at, l) - q.d / 2 <= BITE_EDGE)
  const small = b.footprints.flatMap(f => f.pads).filter(p => p.type === 'np_thru' && p.drill && !p.drill.w && p.drill.d >= 0.3 && p.drill.d <= 1).map(p => ({ at: p.at, d: p.drill!.d })), used = new Set<number>()
  small.forEach((_, i) => {
    if (used.has(i)) return
    const row = [i], todo = [i]; used.add(i)
    while (todo.length) { const k = todo.pop()!; small.forEach((q, j) => { if (!used.has(j) && Math.hypot(q.at.x - small[k].at.x, q.at.y - small[k].at.y) < 1.3) { used.add(j); row.push(j); todo.push(j) } }) }
    if (row.length >= 4 && isRow(row.map(k => small[k].at)) && row.some(k => atEdge(small[k]))) bites.push(row.map(k => small[k]))
  })
  return { cuts, bites, label: !!labels.length }
}

export function edgeAndPanel(c: Ctx, out: DfmItem[]) {
  const b = c.board, P = findPanel(c), isPanel = P.cuts.length > 0 || P.bites.length >= 2
  if (!c.outline) { for (const id of ['edgeCopper', 'panel'] as const) out.push({ id, key: 'open', level: 'info', state: 'open', text: 'Nicht geprüft: Die Platine hat keine geschlossene Kontur.' }); return }
  const V = 0.4, segs = new Grid<{ a: Vec2; b: Vec2; cut: boolean }>(2)
  const put = (l: Vec2[], cut: boolean) => { for (let i = 0; i < l.length; i++) { const a = l[i], e = l[(i + 1) % l.length]; if (cut && i) break; segs.add(boxOf([a, e], V + 0.1), { a, b: e, cut }) } }
  put(c.outline, false); for (const h of c.holes) put(h, false); for (const v of P.cuts) put([v.a, v.b], true)
  // kleinster Abstand von Kupfer zu Kante und V-Nut
  const fresh = () => ({ edge: Infinity, at: undefined as Vec2 | undefined, layer: '', who: '', refs: undefined as string[] | undefined })
  const low = fresh(), lowPad = fresh(), hits: DfmSpot[] = []
  const test = (a: Vec2, e: Vec2, r: number, layer: string, who: string, to = low, refs?: string[]) => { for (const s of segs.near(boxOf([a, e], r))) { const d = segSeg(a, e, s.a, s.b), g = d.d - r; if (s.cut) { if (g < V - 0.01) hits.push({ at: d.p, refs: [who], value: g }) } else if (g < to.edge) Object.assign(to, { edge: g, at: d.p, layer, who, refs }) } }
  const net = (n: number) => (b.nets[n] ?? '').replace(/^\//, '') || 'ohne Netz'
  for (const t of b.tracks) { const p = t.m ? arcPoints(t.a, t.m, t.b, 0.3) : [t.a, t.b]; for (let i = 1; i < p.length; i++) test(p[i - 1], p[i], t.w / 2, t.layer, `Leiterbahn ${net(t.net)}`) }
  for (const v of b.vias) test(v.at, v.at, v.d / 2, b.copperLayers[0], `Via ${net(v.net)}`)
  for (const z of b.zones) if (z.filled) for (const p of z.polys) for (let i = 0, j = p.length - 1; i < p.length; j = i++) test(p[j], p[i], 0, z.layer, `Fläche ${net(z.net)}`)
  // Pads aller Bauteile, auch nicht bestückter und der Passermarken: Das Kupfer ist auch dort da
  const outline = c.outline
  b.footprints.forEach((f, k) => {
    if (!c.inside[k]) return
    for (const q of f.pads) {
      if (!isPin(q)) continue
      const o = padOutline(q), who = nameOf(f), layer = q.layers.find(l => l.endsWith('.Cu') && !l.startsWith('*')) ?? c.outer[f.side], n = hits.length
      for (let i = 0, j = o.length - 1; i < o.length; j = i++) test(o[j], o[i], 0, layer, who, lowPad, [who])
      // ein Pad ist eine Stelle, nicht jede seiner Kanten
      if (hits.length > n + 1) hits.push(hits.splice(n).reduce((x, y) => y.value! < x.value! ? y : x))
      if (!pointInPoly(q.at.x, q.at.y, outline) && lowPad.edge > 0) Object.assign(lowPad, { edge: 0, at: q.at, layer, who, refs: [who] })
    }
  })
  if (hits.length) { hits.sort((x, y) => x.value! - y.value!); out.push({ id: 'edgeCopper', key: 'vcut', level: 'warn', state: 'finding', at: hits[0].at, refs: hits[0].refs, value: hits[0].value, min: V, spots: hits, limit: 'mindestens 0,4 mm, empfohlen 1 mm zur Mitte der V-Nut', source: SRC.jlcVcut, text: `Kupfer liegt an ${many(hits.length, 'einer Stelle', 'Stellen')} näher als 0,4 mm an einer V-Nut (${listRefs(hits.map(s => s.refs![0]), 4)}, kleinster ${mm(Math.max(0, hits[0].value!))} mm). Beim Ritzen wird es angeschnitten.` }) }
  const e = Math.min(low.edge, lowPad.edge), near = low.edge <= lowPad.edge ? low : lowPad
  if (lowPad.edge < c.fab.edge - 0.005) out.push({ id: 'edgeCopper', key: 'pad', level: 'warn', state: 'finding', at: lowPad.at, layer: lowPad.layer, refs: lowPad.refs, value: lowPad.edge, min: c.fab.edge, limit: `mindestens ${mm(c.fab.edge)} mm zur gefrästen Kante`, source: `${SRC.jlcPcb}; ${SRC.pcbway} (0,20 bis 0,25 mm)`, drc: 'edge', text: `Ein Pad von ${lowPad.who} reicht bis ${mm(Math.max(0, lowPad.edge))} mm an die gefräste Kante, der Fertiger braucht ${mm(c.fab.edge)} mm. Bei Randsteckern und halben Bohrungen ist das gewollt.` })
  if (low.edge < c.fab.edge - 0.005) out.push({ id: 'edgeCopper', key: 'edge', level: 'warn', state: 'finding', at: low.at, layer: low.layer, value: low.edge, min: c.fab.edge, limit: `mindestens ${mm(c.fab.edge)} mm zur gefrästen Kante`, source: `${SRC.jlcPcb}; ${SRC.pcbway} (0,20 bis 0,25 mm)`, drc: 'edge', text: `Kupfer reicht bis ${mm(Math.max(0, low.edge))} mm an die gefräste Kante (${low.who}), der Fertiger braucht ${mm(c.fab.edge)} mm.` })
  if (e >= c.fab.edge - 0.005 && !hits.length) out.push({ id: 'edgeCopper', key: 'ok', level: 'info', state: 'ok', value: Number.isFinite(e) ? e : undefined, min: c.fab.edge, at: near.at, limit: `mindestens ${mm(c.fab.edge)} mm gefräst, 0,4 mm an einer V-Nut`, source: `${SRC.jlcPcb}; ${SRC.jlcVcut}`,
    text: Number.isFinite(e) && e < V - 0.005 ? `Kupfer hält ${mm(e)} mm zur gefrästen Kante. Für einen Nutzen mit V-Nut reicht das nicht (0,4 mm), dann bitte fräsen lassen.` : `Kupfer hält mindestens 0,4 mm zur Kante${P.cuts.length ? ' und zu den V-Nuten' : ''}, das reicht für Fräsen und V-Nut.` })

  if (!isPanel) { out.push({ id: 'panel', key: 'open', level: 'info', state: 'open', na: true, text: `Nicht geprüft: Kein Nutzen erkannt (weder V-Nut-Linien quer über die Platte noch Lochreihen zum Abbrechen)${P.label ? '. Eine Beschriftung nennt eine V-Nut, die Linie dazu fehlt oder reicht nicht von Kante zu Kante' : ''}.` }); return }
  const ob = boxOf(c.outline), W = ob[2] - ob[0], H = ob[3] - ob[1], bad: string[] = [], hint: string[] = [], n0 = out.length
  if (P.cuts.length) {
    if (c.T < 0.6 - 0.01) bad.push(`V-Nut geht erst ab 0,6 mm Dicke (hier ${mm(c.T)} mm)`)
    if (Math.min(W, H) < 70 - 0.05 || Math.max(W, H) > 475) bad.push(`Nutzen mit V-Nut müssen 70 × 70 bis 475 × 475 mm groß sein (hier ${mm(W, 1)} × ${mm(H, 1)} mm)`)
    for (const dir of ['x', 'y'] as const) { const l = P.cuts.filter(q => Math.abs(q.a[dir] - q.b[dir]) < 0.05).map(q => q.a[dir]).sort((x, y) => x - y); for (let i = 1; i < l.length; i++) if (l[i] - l[i - 1] > 0.05 && l[i] - l[i - 1] < 2 - 0.01) { bad.push(`zwei V-Nuten liegen nur ${mm(l[i] - l[i - 1])} mm auseinander (mindestens 2 mm)`); break } }
    const near: DfmSpot[] = []
    for (const p of c.parts) { let d = Infinity, at = p.f.at; for (const s of [...p.body, ...p.pads]) for (const v of P.cuts) s.poly.forEach((q, i) => { const g = segSeg(q, s.poly[(i + 1) % s.poly.length], v.a, v.b); if (g.d < d) { d = g.d; at = g.p } }); if (d < 2 - 0.01) near.push({ at, refs: [p.name], value: d }) }
    if (near.length) { near.sort((x, y) => x.value! - y.value!); out.push({ id: 'panel', key: 'stress', level: near[0].value! < 0.5 ? 'warn' : 'info', state: 'finding', at: near[0].at, refs: near[0].refs, value: near[0].value, min: 2, spots: near, limit: 'hohe und bruchempfindliche Teile 2 mm von der V-Nut', source: SRC.jlcVcut, text: `Neben einer V-Nut stehen Bauteile näher als 2 mm (${listRefs(near.map(s => `${s.refs![0]} ${mm(s.value!)} mm`), 5)}). Beim Trennen biegt sich die Platine, Keramikkondensatoren können dabei brechen.` }) }
  }
  for (const r of P.bites) {
    // Löcher einer Reihe können verschieden groß sein: genannt wird das zu kleine oder das größte, der Steg zählt zwischen den Rändern
    const ds = r.map(q => q.d), lo = Math.min(...ds), hi = Math.max(...ds), d = lo < 0.5 - 0.01 ? lo : hi
    const web = Math.min(...r.map((q, i) => Math.min(...r.filter((_, k) => k !== i).map(s => Math.hypot(s.at.x - q.at.x, s.at.y - q.at.y) - (s.d + q.d) / 2))))
    if (lo < 0.5 - 0.01 || hi > 0.8 + 0.01) hint.push(`Abbrechlöcher mit ${mm(d)} mm (empfohlen 0,5 bis 0,8 mm)`)
    if (web < 0.2 - 0.01) bad.push(`Abbrechlöcher mit nur ${mm(Math.max(0, web))} mm Steg (mindestens 0,2 bis 0,3 mm)`)
    if (r.length < 5) hint.push(`Abbrechsteg mit nur ${r.length} Löchern (empfohlen 5 bis 8)`)
  }
  // Transportrand: Streifen ohne Bauteile an zwei gegenüberliegenden Seiten
  const free = [Infinity, Infinity, Infinity, Infinity]
  for (const p of c.parts) [p.box[0] - ob[0], p.box[1] - ob[1], ob[2] - p.box[2], ob[3] - p.box[3]].forEach((d, k) => { free[k] = Math.min(free[k], d) })
  const rail = Math.max(Math.min(free[0], free[2]), Math.min(free[1], free[3]))
  if (c.parts.length && rail < 5 - 0.05) (rail < 3 ? bad : hint).push(`freier Rand zum Einspannen nur ${mm(Math.max(0, rail), 1)} mm (für die Bestückung 5 mm)`)
  const fid = b.footprints.filter(f => f.role === 'fiducial' || /FIDUCIAL/i.test(f.lib) || /^FID\d+$/i.test(f.ref)).length
  if (fid < 3) hint.push(`${fid} Passermarken (3 bis 4 auf dem Rand empfohlen)`)
  const src = `${SRC.jlcPcb}; ${SRC.jlcVcut}; ${SRC.jlcMouse}; ${SRC.jlcRail}`, what = `Nutzen ${mm(W, 1)} × ${mm(H, 1)} mm mit ${[P.cuts.length && many(P.cuts.length, 'einer V-Nut', 'V-Nuten'), P.bites.length && many(P.bites.length, 'einer Lochreihe', 'Lochreihen')].filter(Boolean).join(' und ')}`
  if (bad.length) out.push({ id: 'panel', key: 'bad', level: 'warn', state: 'finding', text: `${what}: ${[...new Set(bad)].join('; ')}.`, limit: 'Maße für Nutzen', source: src })
  if (hint.length) out.push({ id: 'panel', key: 'hint', level: 'info', state: 'finding', text: `${what}: ${[...new Set(hint)].join('; ')}.`, limit: 'Empfehlungen für Nutzen', source: src })
  if (out.length === n0) out.push({ id: 'panel', key: 'ok', level: 'info', state: 'ok', text: `${what}: Maße, Rand, Trennstellen und Passermarken passen.`, source: src })
}

export function fiducialCheck(c: Ctx, out: DfmItem[]) {
  const need = fiducialNeed(c.board), src = `${SRC.jlcRail} (1 mm Pad, 2 mm Öffnung, 3 bis 4 Stück)`
  if (!need.length) { out.push({ id: 'fiducials', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Es gibt keine Teile für den Automaten.' }); return }
  const miss = need.filter(n => n.have < 3 && n.fine)
  if (miss.length) out.push({ id: 'fiducials', key: 'few', level: 'info', state: 'finding', refs: miss.flatMap(n => n.fineRefs), limit: '3 Passermarken je bestückter Seite', source: src, text: `Feine Raster (${listRefs(miss.flatMap(n => n.fineRefs), 5)}), aber ${miss.map(n => `${n.side === 'top' ? 'oben' : 'unten'} ${n.have ? `nur ${n.have}` : 'keine'}`).join(', ')} Passermarken. Setzt der Fertiger einen Rand an, bringt er sie dort an; ohne Rand gehören sie auf die Platine.` })
  else out.push({ id: 'fiducials', key: 'ok', level: 'info', state: 'ok', text: need.some(n => n.fine) ? 'Auf jeder Seite mit feinem Raster liegen mindestens drei Passermarken.' : 'Keine Teile mit feinem Raster, Passermarken sind nicht zwingend.', limit: '3 je Seite mit feinem Raster', source: src })
}
