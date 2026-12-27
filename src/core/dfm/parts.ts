// Prüfungen rund um den Körper der Bauteile: Abstand und Kollision, Höhe, Handlöten, Schrauben, Polung, Rand für den Transport.
import type { Board, Footprint, Shape, Side, TextItem, Vec2 } from '../model'
import { add, circlePoints, padOutline, pointInPoly, rotate } from '../geom'
import { viaRing } from '../edit/barrels'
import { shapeSegs } from '../edit/copper'
import { textLines } from '../export/strokeFont'
import { mountHoles } from '../case/derive'
import type { CaseSettings } from '../case/types'
import { isGround } from '../netNames'
import { ecGap, jlcGap, screwFor, SRC } from './limits'
import { boxHit, boxOf, Grid, overlapDepth, pointGap, polyGap, segGap, walk, type Box } from './shapes'
import { isLeg, listRefs, many, mm, type Ctx, type DfmItem, type DfmSpot, type Part, type Solid } from './types'

const meetZ = (a: Solid, b: Solid) => Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0)
const mid = (b: Box): Vec2 => ({ x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 })
const common = (a: Box, b: Box): Vec2 => ({ x: (Math.max(a[0], b[0]) + Math.min(a[2], b[2])) / 2, y: (Math.max(a[1], b[1]) + Math.min(a[3], b[3])) / 2 })
/** Teile, die andere mit Absicht überdecken oder auf ihnen sitzen */
const covers = (p: Part) => p.pk.kind === 'mech' || p.pk.kind === 'battery' && p.pk.style !== 'holder' || /SHIELD|CAGE|FRAME|COVER|HEAT ?SINK|SOCKET|JUMPER|ABSCHIRM/i.test(p.f.lib)
/** Eindringtiefe, ab der zwei Körper als Kollision gelten (Rundung der Maße) */
const DEEP = 0.1

/** Abstand und Kollision der Körper auf beiden Seiten, dazu die Höhe unter überstehenden Teilen */
export function partChecks(c: Ctx, out: DfmItem[]) {
  const g = new Grid<number>(4), P = c.parts
  // Einzelne Pads ohne Körper sind Mess- oder Lötpunkte, dort sitzt kein Teil
  P.forEach((p, i) => { if (p.body.length || p.f.pads.length > 1) g.add(p.box, i) })
  const under = new Map<Part, DfmSpot[]>(), size = (p: Part) => p.body.reduce((s, b) => s + (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]), 0)
  const near = { hard: [] as DfmSpot[], soft: [] as DfmSpot[] }, low: DfmSpot[] = []
  let pairs = 0, over = 0, tight = { v: Infinity, text: '' }
  P.forEach((A, i) => {
    if (!A.body.length && A.f.pads.length < 2) return
    for (const k of g.near([A.box[0] - 2, A.box[1] - 2, A.box[2] + 2, A.box[3] + 2])) {
      if (k <= i) continue
      const B = P[k], refs = [A.name, B.name]
      if (covers(A) || covers(B)) continue
      pairs++
      // Körper in Körper, Körper auf fremden Beinen oder Pads
      let deep = 0, what = '', at: Vec2 | undefined, gap = Infinity, gapAt: Vec2 | undefined, lift = Infinity
      const sa = [...A.body, ...A.pads, ...A.pins], sb = [...B.body, ...B.pads, ...B.pins]
      for (const a of sa) for (const b of sb) {
        if (a.what !== 'body' && b.what !== 'body' && !(A.f.side === B.f.side)) continue
        if (!boxHit(a.box, b.box, 2)) continue
        const z = meetZ(a, b), flat = a.what === 'body' && b.what === 'body'
        if (boxHit(a.box, b.box)) {
          const d = overlapDepth(a.poly, b.poly)
          if (d > DEEP && z > (flat ? 0.05 : 0.02) && !(a.what !== 'body' && b.what !== 'body')) {
            if (d > deep) { deep = d; at = common(a.box, b.box); what = flat ? 'body' : a.what === 'pin' || b.what === 'pin' ? 'pin' : 'pad' }
            continue
          }
          // Ein Teil ragt mit Luft über das andere
          if (d > DEEP && z <= 0 && flat && -z < 5) { over++; if (-z < lift) { lift = -z; at ??= common(a.box, b.box) } }
        }
        if (A.f.side !== B.f.side || a.what === 'pin' || b.what === 'pin' || z < -0.3) continue
        const e = polyGap(a.poly, b.poly, 2); if (e.d < gap) { gap = e.d; gapAt = e.at }
      }
      const guess = A.guess || B.guess
      if (deep > 0) {
        // Stecker und Klemmen in einer Reihe werden bündig gesetzt; ihre Hülle ist oft um Zehntel zu groß
        if (!A.smd && !B.smd && deep < 0.6) continue
        // Kleinteil unter einem großen, dessen Unterkante BoardLab nicht kennt (gestecktes Modul, liegender Elko, Drossel mit Fuß)
        const [big, tiny] = size(A) > size(B) ? [A, B] : [B, A], tc = mid(tiny.box)
        if (A.f.side === B.f.side && what !== 'pin' && (what !== 'body' || size(big) > 6 * size(tiny)) && !big.f.body && !big.f.solids?.length && big.body.some(s => pointInPoly(tc.x, tc.y, s.poly) || big.guessH && boxHit(s.box, tiny.box))) { const l = under.get(big) ?? []; l.push({ at: tc, refs: [tiny.name, big.name] }); under.set(big, l); continue }
        if ((guess || A.guessH || B.guessH) && deep <= 0.3) { near.soft.push({ at: at!, refs, value: 0, layer: c.outer[A.f.side] }); continue }
        const found = (A.found || B.found) && !guess && !A.guessH && !B.guessH, sure = !guess && !A.guessH && !B.guessH && !found && deep > 0.25
        out.push({
          id: 'partGap', key: `hit|${[...refs].sort().join('|')}`, level: sure ? 'warn' : 'info', state: 'finding', at, refs, value: -deep, min: 0, limit: 'Körper dürfen sich nicht durchdringen', source: 'Körper aus 3D-Modell, Datei oder Bauform',
          text: (what === 'body' ? `${A.name} und ${B.name} stecken ${mm(deep)} mm ineinander.` : `${A.name} und ${B.name}: Ein Körper liegt ${mm(deep)} mm weit auf ${what === 'pin' ? 'den Beinen' : 'den Pads'} des anderen Teils.`)
            + (guess || A.guessH || B.guessH ? ' Mindestens ein Körper ist nur geschätzt, bitte mit dem Datenblatt vergleichen.' : found ? ' Ein 3D-Modell wurde automatisch gesucht und kann eine andere Bauform zeigen, bitte mit dem Datenblatt vergleichen.' : deep <= 0.25 ? ' Das kann an der Toleranz der Maße liegen.' : '')
        })
        continue
      }
      if (lift < 0.3) low.push({ at: at!, refs, value: lift })
      if (gap > 2 || !gapAt || !(A.smd || B.smd)) continue
      const ec = ecGap({ pk: A.pk, g: A.group }, { pk: B.pk, g: B.group }), jl = jlcGap(A.group, B.group)
      const min = Math.min(ec, jl ?? 0.25), max = Math.max(ec, jl ?? ec)
      if (gap < tight.v) tight = { v: gap, text: `${A.name} und ${B.name}` }
      if (gap < min - 0.02) (guess || A.guessH || B.guessH ? near.soft : near.hard).push({ at: gapAt, refs, value: gap, layer: c.outer[A.f.side] })
      else if (gap < max - 0.02) near.soft.push({ at: gapAt, refs, value: gap, layer: c.outer[A.f.side] })
    }
  })
  const pairText = (s: DfmSpot[]) => listRefs(s.map(x => `${x.refs!.join('–')} (${mm(x.value!)} mm)`), 4)
  for (const [lvl, s] of [['warn', near.hard], ['info', near.soft]] as const) {
    if (!s.length) continue
    s.sort((a, b) => a.value! - b.value!)
    const say = (s: DfmSpot[]) => lvl === 'warn' ? `${many(s.length, 'Ein Bauteilpaar steht', 'Bauteilpaare stehen')} enger, als JLCPCB und Eurocircuits es für die Bestückung nennen: ${pairText(s)}.`
      : `${many(s.length, 'Ein Bauteilpaar steht', 'Bauteilpaare stehen')} enger, als einer der beiden Bestücker empfiehlt, oder ein Körper ist nur geschätzt: ${pairText(s)}. Das geht meist, erschwert aber Prüfung und Nacharbeit.`
    out.push({
      id: 'partGap', key: `near|${lvl}`, level: lvl, state: 'finding', at: s[0].at, layer: s[0].layer, refs: s[0].refs, value: s[0].value, spots: s,
      limit: 'JLCPCB: Chips 0,15 bis 0,35 mm, SOT 0,2 bis 0,4, SO 0,4 bis 0,5, QFP 0,5 bis 1,25, QFN 1, BGA 1 bis 2 mm; Eurocircuits: 0,25 mm, unter 0603 0,15, Stecker, Elkos und Quarze 0,5, BGA 1 mm', source: `${SRC.jlcGap}; ${SRC.ecGap}`,
      text: say(s), say
    })
  }
  const blind = c.board.footprints.filter((f, i) => c.inside[i] && !f.noBody && !f.role && !f.dnp && f.pads.length > 1 && !P.some(p => p.i === i && p.body.length)).map(f => f.ref || '?')
  if (!out.some(o => o.id === 'partGap')) out.push(P.length > 1 ? { id: 'partGap', key: 'ok', level: 'info', state: 'ok', text: `${pairs} benachbarte Bauteilpaare auf beiden Seiten geprüft${Number.isFinite(tight.v) ? `, engste Stelle ${tight.text} mit ${mm(tight.v)} mm` : ''}.`, source: `${SRC.jlcGap}; ${SRC.ecGap}` }
    : { id: 'partGap', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Es gibt keine zwei Bauteile mit bekanntem Körper.' })
  if (blind.length) out.push({ id: 'partGap', key: 'blind', level: 'info', state: 'open', refs: blind, text: `Ohne bekannten Körper und daher nur mit ihren Pads geprüft: ${listRefs(blind)}.` })
  if (low.length) { low.sort((a, b) => a.value! - b.value!); out.push({ id: 'partHeight', key: 'low', level: 'warn', state: 'finding', at: low[0].at, refs: low[0].refs, value: low[0].value, min: 0.3, spots: low, limit: 'mindestens 0,3 mm Luft in der Höhe', source: SRC.own, text: `Unter einem überstehenden Teil ist kaum Luft: ${pairText(low)}.` }) }
  for (const [p, s] of under) out.push({ id: 'partHeight', key: `under|${p.name}`, level: 'info', state: 'finding', at: s[0].at, refs: [p.name, ...s.map(x => x.refs![0])], spots: s, limit: 'Unterkante des großen Teils höher als die Teile darunter', source: 'Umriss aus Datei oder Bauform, Höhe nicht bekannt', text: `Im Umriss von ${p.name} ${s.length === 1 ? 'steht' : 'stehen'} ${listRefs(s.map(x => x.refs![0]), 8)}. BoardLab kennt die Unterkante von ${p.name} nicht. Bitte prüfen, ob darunter genug Luft ist oder der Umriss zu groß gezeichnet ist.` })
  if (!low.length && !under.size) out.push(over ? { id: 'partHeight', key: 'ok', level: 'info', state: 'ok', text: `${over} Stellen, an denen ein Körper über einem anderen steht, haben mindestens 0,3 mm Luft.`, limit: 'mindestens 0,3 mm Luft', source: SRC.own }
    : { id: 'partHeight', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Kein Körper ragt mit bekannter Unterkante über einen anderen. Bei gesteckten Modulen kennt BoardLab die Höhe nur mit 3D-Modell.' })
}

/** Handlöten: Abstand der Lochwand zu Teilen auf der Lötseite */
export function solderAccess(c: Ctx, out: DfmItem[]) {
  const LIM = 1.27, g = new Grid<Part>(4), s: DfmSpot[] = []
  for (const p of c.parts) g.add(p.box, p)
  const tht = c.parts.filter(p => p.pins.length && p.pk.kind !== 'mech' && !p.body.every(b => b.z1 < -c.T)); let legs = 0
  for (const A of tht) {
    let best = Infinity, at: Vec2 | undefined, who = ''
    const other = A.f.side === 'top' ? 'bottom' : 'top'
    for (const pin of A.pins) {
      legs++
      for (const B of g.near([pin.box[0] - LIM, pin.box[1] - LIM, pin.box[2] + LIM, pin.box[3] + LIM])) {
        if (B === A || B.f.side !== other || !B.smd) continue
        for (const b of [...B.body, ...B.pads]) { if (!boxHit(b.box, pin.box, LIM)) continue; const d = polyGap(b.poly, pin.poly, LIM); if (d.d < best) { best = d.d; at = d.at; who = B.name } }
      }
    }
    if (best < LIM - 0.02 && best > 0) s.push({ at: at!, refs: [A.name, who], value: best })
  }
  s.sort((a, b) => a.value! - b.value!)
  if (s.length) out.push({ id: 'solderAccess', key: 'near', level: s[0].value! < 0.5 ? 'warn' : 'info', state: 'finding', at: s[0].at, refs: s[0].refs, value: s[0].value, min: LIM, spots: s, limit: '1,3 bis 2,5 mm zwischen Lochwand und Nachbarteil', source: SRC.hand, text: `Auf der Lötseite steht neben ${many(s.length, 'einem Durchsteckteil', 'Durchsteckteilen')} ein SMD-Teil nah am Loch: ${listRefs(s.map(x => `${x.refs!.join('–')} (${mm(x.value!)} mm)`), 4)}. Mit Lötkolben oder Lötdüse wird es dort eng.` })
  else out.push(legs ? { id: 'solderAccess', key: 'ok', level: 'info', state: 'ok', text: `${legs} Lötstellen von ${tht.length} Durchsteckteilen haben auf der Lötseite genug Platz.`, limit: 'mindestens 1,3 mm', source: SRC.hand } : { id: 'solderAccess', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Es gibt keine Durchsteckteile zum Löten.' })
}

/** Schraubenkopf und Scheibe: Bauteile und fremdes Kupfer darunter */
export function screwCheck(c: Ctx, out: DfmItem[]) {
  const b = c.board, holes = mountHoles(b, { domes: {} } as CaseSettings).map(h => ({ at: { x: h.at.x, y: -h.at.y }, drill: h.drill, ref: h.ref }))
  // freie Bohrung mit einem einzigen Pad: aus Dateien ohne eigene Lochbibliothek
  for (const f of b.footprints) if (f.pads.length === 1 && f.pads[0].drill && f.pads[0].drill.d >= 2.6 && (f.pads[0].drill.w ?? f.pads[0].drill.d) === f.pads[0].drill.d && f.pads[0].type === 'np_thru' && !holes.some(h => Math.hypot(h.at.x - f.pads[0].at.x, h.at.y - f.pads[0].at.y) < 0.5)) holes.push({ at: f.pads[0].at, drill: f.pads[0].drill.d, ref: f.ref })
  // Loch unter einem Bauteil: Haltezapfen von Buchsen und Steckern, keine Schraube
  const pegs = holes.filter(h => c.parts.some(p => p.f.ref !== h.ref && p.pk.kind !== 'mech' && p.body.some(s => pointInPoly(h.at.x, h.at.y, s.poly))))
  let done = 0; const skip: string[] = []
  interface Hit extends DfmSpot { hard: boolean; text: string }
  const seen = new Set<string>(), before = out.length, parts: Hit[] = [], copper: Hit[] = []
  for (const h of holes) {
    const who = h.ref || `Loch bei ${mm(h.at.x, 1)} / ${mm(h.at.y, 1)}`, s = screwFor(h.drill), id = `${h.at.x.toFixed(1)},${h.at.y.toFixed(1)}`
    if (seen.has(id) || pegs.includes(h)) continue; seen.add(id)
    // Großes Loch ohne Bezeichner: eher Durchlass für Kabel, Achse oder Magnet als für eine Schraube
    if (!s || !h.ref && h.drill >= 5) { skip.push(`${who} (${mm(h.drill)} mm)`); continue }
    done++
    const hr = s.head / 2, wr = s.washer / 2, own = b.footprints.flatMap(f => f.pads.filter(p => Math.hypot(p.at.x - h.at.x, p.at.y - h.at.y) < (f.ref === h.ref && h.ref ? wr : 0.3)).map(p => p.net)), net = own.find(n => n > 0) ?? 0
    const box: Box = [h.at.x - wr, h.at.y - wr, h.at.x + wr, h.at.y + wr], disc = (r: number) => circlePoints(h.at, r, 32)
    for (const side of ['top', 'bottom'] as const) {
      const where = side === 'top' ? 'oben' : 'unten', layer = c.outer[side], z = side === 'top' ? [0, 6] : [-c.T - 6, -c.T]
      for (const r of [hr, wr]) {
        let deep = 0
        const hit = c.parts.filter(p => p.f.ref !== h.ref && p.pk.kind !== 'mech' && boxHit(p.box, box) && [...p.body, ...p.pads, ...p.pins].some(x => { const d = Math.min(x.z1, z[1]) - Math.max(x.z0, z[0]) > 0 && boxHit(x.box, box) ? overlapDepth(x.poly, disc(r)) : 0; if (d > 0.1 && !(p.guess && x.what === 'body')) deep = Math.max(deep, d); return d > 0.1 }))
        if (!hit.length) continue
        const hard = r === hr && deep > 0.25, R = hard ? hr : wr
        parts.push({ hard, at: h.at, layer, refs: [who, ...hit.map(p => p.name)], value: R, text: `${who} ${where} (${s.name}, Ø ${mm(2 * R)} mm: ${listRefs(hit.map(p => p.name), 4)})` })
        break
      }
      // Lötstopplack ist keine Isolierung: Unter dem Kopf darf kein anderes Netz liegen als das, an dem das Loch hängt
      for (const r of [hr, wr]) {
        const nets = new Map<number, 'Leiterbahn' | 'Fläche' | 'Via'>()
        for (const i of c.tracks(layer).near(box)) { const t = b.tracks[i]; if (t.net && t.net !== net && segGap(t.a, t.b, disc(r)).d < t.w / 2) nets.set(t.net, 'Leiterbahn') }
        for (const v of b.vias) if (v.net && v.net !== net && viaRing(v, layer, b) && Math.hypot(v.at.x - h.at.x, v.at.y - h.at.y) < r + v.d / 2) nets.set(v.net, 'Via')
        for (const rr of [h.drill / 2 + 0.3, (h.drill / 2 + r) / 2, r - 0.05]) for (const q of circlePoints(h.at, rr, 24)) { const n = c.area(layer).at(q.x, q.y); if (n && n !== net && !nets.has(n)) nets.set(n, 'Fläche') }
        // Masse unter einem Loch ohne Netz ist üblich
        const bad = [...nets].filter(([n]) => net || !isGround(b.nets[n] ?? ''))
        if (!bad.length) continue
        copper.push({ hard: r === hr, at: h.at, layer, refs: [who], value: r, text: `${who} ${where} (${s.name}, Ø ${mm(2 * r)} mm: ${listRefs(bad.map(([n, k]) => `${k} ${(b.nets[n] ?? '?').replace(/^\//, '')}`), 3)}${net ? `, das Loch hängt an ${(b.nets[net] ?? '?').replace(/^\//, '')}` : ''})` })
        break
      }
    }
  }
  for (const [list, kind] of [[parts, 'part'], [copper, 'cu']] as const) for (const hard of [true, false]) {
    const l = list.filter(x => x.hard === hard); if (!l.length) continue
    const what = hard ? 'dem Schraubenkopf' : 'der Unterlegscheibe', where = l.slice(0, 4).map(x => x.text).join('; ') + (l.length > 4 ? ` und ${l.length - 4} weitere` : '')
    out.push({ id: 'screw', key: `${kind}|${hard ? 'head' : 'washer'}`, level: hard ? 'warn' : 'info', state: 'finding', at: l[0].at, layer: l[0].layer, refs: l[0].refs, min: l[0].value, spots: l.map(({ at, layer, refs, value }) => ({ at, layer, refs, value })), limit: hard ? 'Fläche unter dem Schraubenkopf frei' : 'Fläche unter der Unterlegscheibe frei', source: SRC.screw,
      text: kind === 'part' ? `Unter ${what} steht ein Bauteil: ${where}.` : `Unter ${what} liegt Kupfer eines anderen Netzes: ${where}. Der Lötstopplack isoliert dort nicht verlässlich.` })
  }
  if (skip.length) out.push({ id: 'screw', key: 'size', level: 'info', state: 'open', text: `Nicht geprüft, weil nicht erkennbar ist, welche Schraube hier sitzt: ${listRefs(skip)}.` })
  if (!done && !skip.length) out.push({ id: 'screw', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: BoardLab hat keine Befestigungslöcher erkannt.' })
  else if (done && out.length === before + (skip.length ? 1 : 0)) out.push({ id: 'screw', key: 'ok', level: 'info', state: 'ok', text: `${many(done, 'Ein Befestigungsloch', 'Befestigungslöcher')}: unter Kopf und Scheibe stehen keine Teile und kein fremdes Kupfer.`, limit: 'Kopf und Scheibe M2 bis M6', source: SRC.screw })
}

const dots = (a: Vec2, b: Vec2): Vec2[] => { const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 0.05)); return Array.from({ length: n + 1 }, (_, k) => ({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n })) }
const strokes = (s: Shape): Vec2[] => shapeSegs(s).segs.flatMap(q => dots(q.a, q.b))
// auch Schrift in Punkte im festen Abstand: Ein „+", „1" oder „K" hat sonst nur eine Handvoll Eckpunkte und zählt nicht als Zeichen
const textPts = (t: TextItem): Vec2[] => textLines(t).flatMap(l => l.pts.slice(1).flatMap((p, i) => dots(l.pts[i], p)))
/** Länge des Musters in mm, die nach einer Drehung um deg kein Gegenstück hat (Punkte alle 0,05 mm) */
function odd(pts: Vec2[], o: Vec2, deg: number): Vec2[] {
  // eng vergleichen: Ein kleines Diodenzeichen liegt gedreht fast auf sich selbst
  const cell = 0.07, at = new Map<number, Vec2[]>(), key = (x: number, y: number) => (Math.floor(x / cell) + 50000) * 131072 + Math.floor(y / cell) + 50000
  for (const p of pts) { const k = key(p.x, p.y), l = at.get(k); if (l) l.push(p); else at.set(k, [p]) }
  return pts.filter(p => {
    const q = add(o, rotate({ x: p.x - o.x, y: p.y - o.y }, deg))
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (at.get(key(q.x + a * cell, q.y + b * cell))?.some(r => Math.hypot(r.x - q.x, r.y - q.y) < cell)) return false
    return true
  })
}
/** Kurze Zeichen („1“, „K“, „+“) und ausgeschriebene Namen für Pin 1 oder Polung */
const isMark = (t: string) => { const s = t.trim(); return s.length <= 2 || /^(PIN ?1|KATH?(ODE)?|CATH?(ODE)?|ANODE|PLUS|MINUS)$/i.test(s) }
const POLAR = new Set(['diode', 'chipLED', 'tantal', 'elecSMD', 'elecTHT', 'ledTHT']), CHIPS = new Set(['gullwing', 'qfn', 'bga'])
/** Teile, die verdreht auf ihre Pads passen, brauchen ein Zeichen im Bestückungsdruck */
export function polarityCheck(c: Ctx, out: DfmItem[]) {
  const b = c.board, none: DfmSpot[] = [], under: DfmSpot[] = []; let n = 0
  const silk = { top: new Grid<Vec2[]>(4), bottom: new Grid<Vec2[]>(4) }, sideOf = (l: string): Side | undefined => l === 'F.SilkS' ? 'top' : l === 'B.SilkS' ? 'bottom' : undefined
  for (const g of b.graphics) { const s = sideOf(g.layer); if (s) { const p = strokes(g.shape); if (p.length) silk[s].add(boxOf(p), p) } }
  // Bezeichner stehen in manchen Dateien als freier Text: „R1“ vom Nachbarn ist kein Zeichen für Pin 1
  const same = (t: string) => t.trim().toUpperCase(), refs = new Set(b.footprints.map(f => same(f.ref)))
  for (const t of b.texts) { const s = sideOf(t.layer); if (s && isMark(t.text) && !refs.has(same(t.text))) { const p = textPts(t); if (p.length) silk[s].add(boxOf(p), p) } }
  const drawn = (x: Pick<Board, 'graphics' | 'texts'>) => x.graphics.some(g => sideOf(g.layer)) || x.texts.some(t => sideOf(t.layer) && t.text.trim()), any = drawn(b) || b.footprints.some(drawn)
  for (const p of c.parts) {
    const { f, pk } = p, two = POLAR.has(pk.kind), cu = f.pads.filter(q => q.type !== 'np_thru' && q.layers.some(l => l.endsWith('.Cu')))
    if (!two && !CHIPS.has(pk.kind) || cu.length < 2 || /BIDIR|SM[ABCDF]J?[\d.]+CA|P6KE[\d.]+CA/i.test(`${f.value} ${f.lib}`)) continue
    const pb = boxOf(cu.flatMap(q => padOutline(q))), o = mid(pb), w = pb[2] - pb[0], h = pb[3] - pb[1]
    const turns = Math.abs(w - h) < 0.1 * Math.max(w, h) && !two ? [90, 180, 270] : [180]
    // Passt das Teil verdreht gar nicht auf die Pads, kann es niemand falsch setzen
    const fits = (deg: number) => cu.every(q => { const a = add(o, rotate({ x: q.at.x - o.x, y: q.at.y - o.y }, deg)); return cu.some(r => Math.hypot(r.at.x - a.x, r.at.y - a.y) < 0.12 && (r.shape === q.shape || f.tht === false) && Math.abs(r.size.x * r.size.y - q.size.x * q.size.y) < 0.15 * q.size.x * q.size.y) })
    const real = turns.filter(fits); if (!real.length) continue
    n++
    const G = 1.3, all = boxOf([...cu.flatMap(q => padOutline(q)), ...p.body.flatMap(s => s.poly)], G)
    const pts = [...f.graphics.filter(g => sideOf(g.layer) === f.side).flatMap(g => strokes(g.shape)),
      ...f.texts.filter(t => sideOf(t.layer) === f.side && !refs.has(same(t.text)) && same(t.text) !== same(f.value) && isMark(t.text)).flatMap(textPts),
      ...silk[f.side].near(all).flat().filter(q => q.x > all[0] && q.x < all[2] && q.y > all[1] && q.y < all[3])]
    const left = real.map(d => odd(pts, o, d)), seen = left.map(l => l.filter(q => !p.body.some(s => pointInPoly(q.x, q.y, s.poly) && -pointGap(q, s.poly) > 0.05)))
    const at = f.at, s = { at, refs: [p.name], layer: f.side === 'top' ? 'F.SilkS' : 'B.SilkS' }
    if (left.some(l => l.length < 6)) none.push(s); else if (seen.some(l => l.length < 6)) under.push(s)
  }
  if (!any) { out.push({ id: 'polarity', key: 'open', level: 'info', state: 'open', text: 'Nicht geprüft: Die Datei enthält keinen Bestückungsdruck.' }); return }
  const src = `${SRC.jlcFaq}: Balken an der Kathode, Punkt an Pin 1 empfohlen`
  if (none.length) out.push({ id: 'polarity', key: 'none', level: 'warn', state: 'finding', at: none[0].at, layer: none[0].layer, refs: none[0].refs, spots: none, limit: 'erkennbares Zeichen für Pin 1, Kathode oder Plus', source: src, text: `${many(none.length, 'Ein Teil passt', 'Teile passen')} auch verdreht auf die Pads, der Bestückungsdruck zeigt aber weder Pin 1 noch Polung: ${listRefs(none.map(x => x.refs![0]), 10)}.` })
  if (under.length) out.push({ id: 'polarity', key: 'under', level: 'info', state: 'finding', at: under[0].at, layer: under[0].layer, refs: under[0].refs, spots: under, limit: 'Zeichen auch nach dem Bestücken sichtbar', source: src, text: `Bei ${listRefs(under.map(x => x.refs![0]), 10)} liegt das Zeichen für Pin 1 oder Polung nur unter dem Körper. Nach dem Bestücken lässt sich die Lage nicht mehr am Druck prüfen.` })
  if (!none.length && !under.length) out.push(n ? { id: 'polarity', key: 'ok', level: 'info', state: 'ok', text: `${n} Teile, die verdreht auf ihre Pads passen, haben ein sichtbares Zeichen für Pin 1 oder Polung.`, source: src } : { id: 'polarity', key: 'open', level: 'info', state: 'open', na: true, text: 'Nicht geprüft: Kein Teil mit erkannter Polung oder Pin 1.' })
}

/** Freier Rand zum Klemmen im Transport der Bestückungslinie: ein Paar gegenüberliegender Seiten genügt */
export function conveyorCheck(c: Ctx, out: DfmItem[]) {
  const LIM = 3, smd = c.parts.filter(p => p.smd)
  if (!c.outline || !smd.length) { out.push({ id: 'conveyor', key: 'open', level: 'info', state: 'open', na: !!c.outline || undefined, text: `Nicht geprüft: ${c.outline ? 'keine SMD-Teile' : 'keine geschlossene Platinenkontur'}.` }); return }
  const ob = boxOf(c.outline), free = [Infinity, Infinity, Infinity, Infinity], who = ['', '', '', '']
  for (const p of c.parts) for (const s of [...p.body, ...p.pads]) [s.box[0] - ob[0], s.box[1] - ob[1], ob[2] - s.box[2], ob[3] - s.box[3]].forEach((d, k) => { if (d < free[k]) { free[k] = d; who[k] = p.name } })
  const lr = Math.min(free[0], free[2]), tb = Math.min(free[1], free[3]), best = Math.max(lr, tb), pair = lr >= tb ? [0, 2] : [1, 3], k = free[pair[0]] <= free[pair[1]] ? pair[0] : pair[1]
  const src = `${SRC.pcbwayEdge} (3 bis 5 mm); ${SRC.jlcRail} (Rand mindestens 5 mm)`
  if (best < LIM - 0.01) out.push({ id: 'conveyor', key: 'rail', level: 'info', state: 'finding', value: best, min: LIM, at: { x: k === 0 ? ob[0] : k === 2 ? ob[2] : (ob[0] + ob[2]) / 2, y: k === 1 ? ob[1] : k === 3 ? ob[3] : (ob[1] + ob[3]) / 2 }, refs: [who[k]], limit: 'an zwei gegenüberliegenden Seiten 3 bis 5 mm frei', source: src, text: `Zum Einspannen in der Bestückungslinie fehlt freier Rand: ${who[k]} steht ${best <= 0 ? 'bis an oder über die Kante' : `${mm(best, 1)} mm neben der Kante`}. Für die Bestückung braucht die Platine einen Rand von 5 mm (Nutzenrand), den der Fertiger auf Wunsch ansetzt.` })
  else out.push({ id: 'conveyor', key: 'ok', level: 'info', state: 'ok', text: `Zwei gegenüberliegende Seiten haben ${mm(best, 1)} mm freien Rand.`, value: best, min: LIM, limit: 'mindestens 3 mm', source: src })
}
