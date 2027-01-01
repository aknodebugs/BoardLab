// MCP-Werkzeuge für den letzten Schliff und zum Nachmessen: Text, Vias im Raster, Tropfen, Längen, echte Maße, Rückstromwege, Strom & Wärme.
// Die Rechnungen sind dieselben wie in der App; hier nur Ein- und Ausgabe.
import { z } from 'zod'
import type { Session } from './session'
import type { ToolFn } from './calcTools'
import type { Board, Pad, Vec2 } from '../core/model'
import { addTeardrops, addText, newlyOpen, newText, SILK_MIN, stitchCount, stitchVias } from '../core/edit/finish'
import { lengthReport, matchLengths, netLengths } from '../core/edit/lengths'
import { gapOk, gapWanted, pairGap } from '../core/edit/pairRun'
import { analyzeCopper, checkLayout, segSeg } from '../core/edit/copper'
import { refillZones } from '../core/edit/pour'
import { padOutline, pointInPoly } from '../core/geom'
import { runDrc } from '../core/drc'
import { missingChars, textLines } from '../core/export/strokeFont'
import { netRules, rulesOf, skewLimit } from '../core/rules'
import { analyzeEmc, RETURN_VIA, SLOT_DETOUR } from '../core/emc/analyze'
import { fastNets } from '../core/emc/planes'
import { netCurrents } from '../core/current/ampacity'
import { simulateCoupled } from '../core/current/coupled'
import { busBars } from '../core/current/viaShare'
import { measuredOf, mergeMeasured, tightJudge, type CopperNote, type Tight } from '../core/current/measured'
import type { CurrentTerminal } from '../core/current/solver'
import { defaultThermalSettings } from '../core/thermal/solver'
import { calibSettings, powerAssumptions } from '../core/thermal/partPower'
import { withCalib } from '../core/thermal/measure'
import { isGround } from '../core/netNames'
import { boardPowers } from './checks3'
import { cuts } from './fit'
import { applyPlugs, treeReport } from '../core/current/plugAsk'
import { powerTree } from '../core/current/tree'
import { treeAmps, treeTerms } from '../core/current/treeUse'

const r = (v: number, d = 3) => +v.toFixed(d), at = (p: Vec2) => ({ x: r(p.x, 2), y: r(p.y, 2) })
const de = (v: number, d = 2) => String(+v.toFixed(d)).replace('.', ',')
/** nur melden, was neu hinzukam */
const clashText = (b: Board) => new Set(checkLayout(b, 'rules').clashes.map(c => `${c.what} (${c.layer}, x ${de(c.at.x)}, y ${de(c.at.y)})`))

/** Kasten um die gezeichnete Schrift */
const boxOf = (t: Board['texts'][number]) => { const l = textLines(t), x = l.flatMap(q => q.pts.map(p => p.x)), y = l.flatMap(q => q.pts.map(p => p.y)), m = (l[0]?.w ?? 0) / 2; return { x0: Math.min(...x) - m, x1: Math.max(...x) + m, y0: Math.min(...y) - m, y1: Math.max(...y) + m } }
/** Fehler der Regelprüfung ohne offene Verbindungen (die prüft newlyOpen), je Wortlaut gezählt */
const drcErrors = (b: Board): Map<string, number> => { const m = new Map<string, number>(); for (const v of runDrc(b).violations) if (v.severity === 'error' && v.kind !== 'open') { const k = `${v.text}`; m.set(k, (m.get(k) ?? 0) + 1) } return m }

export interface TextArgs { items?: { text: string; x: number; y: number; size?: number; side?: 'top' | 'bottom'; rotation?: number }[]; remove?: string[]; dry_run?: boolean }
export function addTextTool(s: Session, a: TextArgs) {
  let b = s.need(); const low: string[] = [], over: string[] = [], near: string[] = [], lost: string[] = [], gone = (a.remove ?? []).map(t => t.trim())
  const had = b.texts.length, silk = (t: Board['texts'][number]) => /\.Silk/i.test(t.layer) && gone.includes(t.text.trim())
  if (gone.length) { const none = gone.filter(t => !b.texts.some(x => silk(x) && x.text.trim() === t)); if (none.length) throw new Error(`Diesen Text gibt es nicht: ${none.join(', ')}. Vorhanden: ${[...new Set(b.texts.map(t => t.text))].slice(0, 30).join(', ') || 'keiner'}.`); b = { ...b, texts: b.texts.filter(t => !silk(t)), edited: true } }
  if (!a.items?.length && !gone.length) throw new Error('items oder remove angeben.')
  const removed = had - b.texts.length
  a.items?.forEach((t, i) => {
    if (!t.text.trim()) throw new Error(`items[${i}]: Der Text ist leer.`)
    if (!b.outline[0] || !pointInPoly(t.x, t.y, b.outline[0]) || b.outline.slice(1).some(h => pointInPoly(t.x, t.y, h))) throw new Error(`items[${i}] „${t.text}": x ${de(t.x)}, y ${de(t.y)} liegt nicht auf der Platine.`)
    const size = t.size ?? 1, layer = t.side === 'bottom' ? 'B.SilkS' : 'F.SilkS'; if (size < SILK_MIN.height) low.push(t.text)
    const item = newText(t.text.trim(), { x: t.x, y: t.y }, size, layer, t.rotation ?? 0), ink = textLines(item).flatMap(l => l.pts), m = item.thickness / 2, side = t.side ?? 'top', none = missingChars(item); if (none) lost.push(`${none} in „${t.text.trim()}"`)
    // Rand mit den Strichen der Schrift selbst: Mehrere Zeilen und schmale Zeichen brauchen ihren wirklichen Platz
    if (ink.some(p => [[-m, -m], [m, -m], [m, m], [-m, m]].some(([i, j]) => !pointInPoly(p.x + i, p.y + j, b.outline[0]) || b.outline.slice(1).some(h => pointInPoly(p.x + i, p.y + j, h))))) { const q = boxOf(newText(t.text.trim(), { x: 0, y: 0 }, size, layer)); throw new Error(`„${t.text}" ragt über den Platinenrand (rund ${de(q.x1 - q.x0, 1)} × ${de(q.y1 - q.y0, 1)} mm). Weiter nach innen setzen oder kleiner schreiben.`) }
    const own = boxOf(item), W = (own.x1 - own.x0) / 2, H = (own.y1 - own.y0) / 2, cx = (own.x0 + own.x1) / 2, cy = (own.y0 + own.y1) / 2
    // auch auf den Bezeichnern und Werten der Bauteile
    const clash = [...b.texts, ...b.footprints.flatMap(f => f.texts)].find(o => { if (o.layer !== layer || !o.text.trim()) return false; const q = boxOf(o); return q.x0 < own.x1 && q.x1 > own.x0 && q.y0 < own.y1 && q.y1 > own.y0 }); if (clash) near.push(`„${t.text}" und „${clash.text}"`)
    const hit = b.footprints.flatMap(f => f.pads.filter(p => p.type !== 'smd' || (f.side === side)).filter(p => { const o = padOutline(p), xs = o.map(v => v.x), ys = o.map(v => v.y); return Math.min(...xs) < cx + W && Math.max(...xs) > cx - W && Math.min(...ys) < cy + H && Math.max(...ys) > cy - H }).map(p => `${f.ref}.${p.num}`))
    if (hit.length) over.push(`„${t.text}" liegt auf ${hit.slice(0, 4).join(', ')}`)
    b = addText(b, item)
  })
  if (over.length) throw new Error(`Nichts gesetzt: ${over.join('; ')}. Der Fertiger schneidet Druck auf Pads weg, den Text daneben setzen.`)
  if (!a.dry_run) s.commit(b)
  return { ...(a.dry_run ? { dry_run: true } : {}), added: a.items?.length ?? 0, ...(removed ? { removed } : {}), ...(near.length ? { overlaps: near } : {}), ...(lost.length ? { not_printable: `Diese Zeichen hat die Schrift nicht, gedruckt würde ein Fragezeichen: ${lost.join(', ')}` } : {}), ...(low.length ? { too_small: `Unter ${de(SILK_MIN.height)} mm Höhe nicht sicher lesbar: ${low.join(', ')}` } : {}) }
}

export interface FinishArgs { stitch?: { net: string; pitch?: number }; teardrops?: boolean; match_lengths?: { max_amplitude?: number }; dry_run?: boolean }
export function finishCopper(s: Session, a: FinishArgs) {
  if (!a.stitch && !a.teardrops && !a.match_lengths) throw new Error('Angeben, was getan werden soll: match_lengths, stitch oder teardrops.')
  const b0 = s.need(), before = clashText(b0); let b = b0; const out: Record<string, unknown> = {}
  // Reihenfolge: erst die Bahnen, dann Vias, zuletzt die Übergänge an deren Enden
  if (a.match_lengths) {
    const m = matchLengths(b, { maxAmp: a.match_lengths.max_amplitude ?? 3 }); b = m.board
    out.match_lengths = { nets: m.tuned.map(t => ({ net: t.name, before_mm: r(t.before, 2), after_mm: r(t.after, 2), reached: t.reached, ...(t.reason ? { reason: t.reason } : {}) })), ...(m.tooLong.length ? { too_long: m.tooLong } : {}), ...(!m.tuned.length && !m.tooLong.length ? { note: 'Kein verlegtes Paar und keine Gruppe außerhalb der Toleranz.' } : {}) }
  }
  if (a.stitch) {
    const net = s.net(a.stitch.net), via = netRules(b)[net]?.via ?? { d: rulesOf(b).viaDia, drill: rulesOf(b).viaDrill }
    const v = stitchVias(b, { net, pitch: a.stitch.pitch ?? 5, d: via.d, drill: via.drill, stagger: true, through: true }), old = stitchCount(b, net)
    // Das neue Raster ersetzt das alte: Weniger Vias als vorher wären ein Rückschritt
    const fine = v.board.vias.length > b.vias.length; if (fine) b = v.board
    out.stitch = { added: fine ? v.added : 0, ...(old ? { before: old } : {}), ...(!fine ? { reason: v.added ? `Mit diesem Raster wären es nur ${v.added} statt ${old} Vias. Kleineres Raster angeben.` : v.reason ?? '' } : {}) }
  }
  if (a.teardrops) { const t = addTeardrops(b); if (t.added) b = t.board; out.teardrops = { added: t.added, no_room: t.skipped } }
  if (b !== b0 && b.pours?.length) b = refillZones(b).board
  const fresh = b === b0 ? [] : [...clashText(b)].filter(x => !before.has(x))
  const cut = b === b0 ? [] : newlyOpen(b0, b).map(n => s.netName(n))
  if (cut.length) return { changed: false, opened: cut, note: 'Nicht übernommen, diese Netze wären danach nicht mehr ganz verbunden.', tried: out }
  // Verstößt das Ergebnis gegen die Regeln, bleibt die Platine, wie sie war: Abstände, dazu Bohrungen, Ränder, Sperrflächen und was die Regelprüfung sonst kennt
  if (b !== b0 && !fresh.length) { const was = drcErrors(b0); for (const [k, n] of drcErrors(b)) if (n > (was.get(k) ?? 0)) fresh.push(k) }
  if (fresh.length) return { changed: false, problems: fresh.slice(0, 10), note: 'Nicht übernommen, es entstünden neue Fehler in der Regelprüfung.', tried: out }
  if (b !== b0 && !a.dry_run) s.commit(b)
  return { changed: b !== b0 && !a.dry_run, ...(a.dry_run ? { dry_run: true } : {}), ...out }
}

const padOf = (b: Board, name: string): { ref: string; pad: Pad } => {
  const k = name.lastIndexOf('.'), f = b.footprints.find(x => x.ref === name.slice(0, k)), pad = f?.pads.find(p => p.num === name.slice(k + 1))
  if (!f || !pad) throw new Error(`Pad ${name} gibt es nicht. Schreibweise: "U1.3".`)
  return { ref: f.ref, pad }
}
/** Abstand zweier Pads von Kante zu Kante; 0 bei Überdeckung */
function padGap(a: Pad, b: Pad): number {
  const A = padOutline(a), B = padOutline(b); if (pointInPoly(A[0].x, A[0].y, B) || pointInPoly(B[0].x, B[0].y, A)) return 0
  let d = Infinity; A.forEach((p, i) => B.forEach((q, j) => { d = Math.min(d, segSeg(p, A[(i + 1) % A.length], q, B[(j + 1) % B.length]).d) })); return d
}
/** Zwei Pads ohne gemeinsame Kupferlage: Der Abstand gilt nur in der Draufsicht */
const apart = (b: Board, p: Pad, q: Pad): string[] => { const on = (x: Pad) => x.type === 'thru' ? b.copperLayers : b.copperLayers.filter(l => x.layers.includes(l)), a = on(p), z = on(q); return a.length && z.length && !a.some(l => z.includes(l)) ? [`Auf verschiedenen Lagen (${a.join('/')} und ${z.join('/')}): Der Abstand gilt nur in der Draufsicht, dazwischen liegt die Platine.`] : [] }
export interface MeasureArgs { nets?: string[]; pads?: string[][] }
/** Suchweite für das nächste fremde Kupfer (mm) */
const REACH = 1
export function measureLayout(s: Session, a: MeasureArgs) {
  const b = s.need(), rules = rulesOf(b), out: Record<string, unknown> = {}; let gaps: Set<number> | undefined
  const unfinished = () => gaps ??= new Set(checkLayout(b).airwires.map(w => w.net))
  if (a.nets?.length) {
    const ids = [...new Set(a.nets.map(n => s.net(n)))], set = new Set(ids), L = netLengths(b, set), open = unfinished()
    const { owners, pairs } = analyzeCopper(b, REACH, true, n => set.has(n) ? REACH : 0, true, (p, q) => p.net !== q.net && (set.has(p.net) || set.has(q.net)))
    out.nets = ids.map(n => {
      const T = b.tracks.filter(t => t.net === n), widths = [...new Set(T.map(t => r(t.w)))].sort((x, y) => x - y)
      let c: (typeof pairs)[number] | undefined; for (const p of pairs) if (owners[p.a].net !== owners[p.b].net && (owners[p.a].net === n || owners[p.b].net === n) && (!c || p.gap < c.gap)) c = p
      const other = c && owners[owners[c.a].net === n ? c.b : c.a]
      return { net: s.netName(n), ...(L[n].pads < 2 ? { routed: null, note: 'weniger als zwei Pads, nichts zu verbinden' } : { routed: !open.has(n) }), length_mm: r(L[n].total, 2), ...(L[n].path ? { measured: `${L[n].path!.from} → ${L[n].path!.to}` } : { measured: 'Summe aller Bahnen und Vias' }), widths_mm: widths, vias: b.vias.filter(v => v.net === n).length, by_layer_mm: Object.fromEntries(Object.entries(L[n].byLayer).map(([k, v]) => [k, r(v, 2)])),
        nearest_copper: c && other ? { gap_mm: r(Math.max(0, c.gap)), to: other.net ? s.netName(other.net) : 'Kupfer ohne Netz', layer: b.copperLayers[c.layer], at: at(c.at) } : `keines näher als ${REACH} mm` }
    })
  }
  const list = lengthReport(b, { ...rules, lengthGroups: [] }, unfinished()).pairs.filter(p => p.p && p.n && (!a.nets?.length || [p.p.net, p.n.net].some(n => a.nets!.some(x => s.net(x) === n))))
  if (list.length && !(a.pads?.length && !a.nets?.length)) out.pairs = list.map(p => {
    if (!p.p || !p.n || p.p.state === 'open' || p.n.state === 'open') return { name: p.pair.name, note: 'noch nicht verlegt' }
    const g = pairGap(b, p.pair, p.p.net, p.n.net)
    return { name: p.pair.name, nets: [p.p.name, p.n.name], length_mm: [r(p.p.length, 2), r(p.n.length, 2)], skew_mm: r(p.skew, 2), skew_limit_mm: skewLimit(p.pair), vias: [p.p.vias, p.n.vias], gap_wanted_mm: p.pair.gap,
      ...(g.avg !== undefined ? { gap_min_mm: r(g.min!), gap_avg_mm: r(g.avg), gap_max_mm: r(g.max!) } : { note: 'Läuft abseits der Pads nirgends parallel, der Spalt ist nicht messbar.' }), parallel_percent: Math.round(100 * Math.min(1, g.parallel / g.total)), off_gap_mm: r(g.off, 1), ...(g.apart > 0 ? { apart_mm: r(g.apart, 1) } : {}), gap_ok: gapOk(b, p.pair, g) ?? null, ...(gapWanted(b, p.pair) ? {} : { gap_wanted_note: 'Voreinstellung, keine Vorgabe: Eine Abweichung wird nicht gemeldet. Die Impedanz mit calc_impedance prüfen.' }), ...(g.worst ? { worst: { gap_mm: r(g.worst.gap), layer: g.worst.layer, at: at(g.worst.at) } } : {}) }
  })
  if (a.pads?.length) out.pads = a.pads.map(([x, y]) => { const all = (k: string) => { const f = padOf(b, k), l = b.footprints.filter(o => o.ref === f.ref).flatMap(o => o.pads.filter(z => z.num === f.pad.num)); return l.map(pad => ({ pad })) }, P = all(x), Q = all(y), best = P.flatMap(p => Q.filter(q => q.pad !== p.pad).map(q => ({ p, q, d: padGap(p.pad, q.pad) }))).sort((m, n) => m.d - n.d)[0]; if (!best) throw new Error(`${x} und ${y} sind dasselbe Pad.`); const { p, q } = best; return { from: x, to: y, edge_mm: r(padGap(p.pad, q.pad), 2), center_mm: r(Math.hypot(p.pad.at.x - q.pad.at.x, p.pad.at.y - q.pad.at.y), 2), ...(notes => notes.length ? { note: notes.join(' ') } : {})([...(P.length > 1 || Q.length > 1 ? ['Pads mit gleicher Nummer: Gemessen ist das nächste Paar.'] : []), ...apart(b, p.pad, q.pad)]), same_net: !!p.pad.net && p.pad.net === q.pad.net } })
  if (!Object.keys(out).length) throw new Error('Nichts zu messen: nets oder pads angeben. Differenzpaare sind keine angelegt.')
  return out
}

export function returnPaths(s: Session, a: { nets?: string[]; limit?: number }) {
  const b = s.need(), want = a.nets?.length ? new Set(a.nets.map(n => s.net(n))) : null, lim = a.limit ?? 40, e = analyzeEmc(b), on = <T extends { net: number }>(l: T[] | undefined) => (l ?? []).filter(x => !want || want.has(x.net))
  if (e.totalLength <= 0) return { checked: false, note: 'Keine Signalbahnen, der Rückweg ist nicht geprüft.' }
  const gaps = on(e.gapList), slots = on(e.slots), vias = on(e.returnVias), k = cuts(), first = <T>(l: T[], f: string) => k.take(f, l, lim, 'return_paths mit größerem limit (höchstens 200) oder nets')
  const quick = fastNets(b), not = want ? [...want].flatMap(n => { const name = s.netName(n); return e.nets.some(x => x.net === n) ? quick.has(n) ? [] : [`${name}: Lagenwechsel nicht, gilt als langsames Signal`] : [`${name}: ${!b.tracks.some(t => t.net === n) ? 'nicht verlegt' : e.returnNets.includes(b.nets[n]) ? 'ist selbst Bezugsfläche' : 'nicht geprüft (Bezugsfläche, Antenne oder Netzspannung)'}`] }) : []
  return {
    reference: e.returnNets, ...(not.length ? { not_checked: not } : {}),
    no_plane: first(gaps, 'no_plane').map(g => ({ net: s.netName(g.net), layer: g.layer, length_mm: r(g.length, 1), at: at(g.at) })), slots: first(slots, 'slots').map(q => ({ net: s.netName(q.net), fast: !!q.fast, layer: q.layer, plane: q.ref, width_mm: r(q.width, 2), detour_mm: q.detour === undefined ? `über ${SLOT_DETOUR}` : r(q.detour, 1), ...(q.split ? { between: q.split.map(n => s.netName(n)) } : {}), at: at(q.at) })),
    layer_changes: first(vias, 'layer_changes').map(v => ({ net: s.netName(v.net), planes: v.refs.map((l, i) => `${l} ${s.netName(v.planes[i])}`), missing: v.planes[0] === v.planes[1] ? 'Via im Netz der Flächen' : 'Kondensator zwischen den Flächen', nearest_mm: v.near === undefined ? null : r(v.near, 1), at: at(v.at) })), totals: { no_plane: gaps.length, slots: slots.length, layer_changes: vias.length, layer_changes_checked_whole_board: e.returnChecked ?? 0 }, ...k.out(),
    note: `Aus der Geometrie, keine Feldsimulation. Lagenwechsel nur für schnelle Signale, Verbindung der Flächen höchstens ${RETURN_VIA} mm entfernt (Richtwert).`
  }
}

export interface PowerArgs { connectors?: Record<string, string>; nets?: { net: string; from: string[]; to: { pads: string[]; amps: number }[] }[]; powers?: Record<string, number>; ambient_c?: number; /** so viele Netze überspringen, die größten Ströme zuerst */ offset?: number }
/** Zellen je Netz und für die Platine: genug für die engste Stelle, in wenigen Sekunden gerechnet */
const CELLS = 25_000
/** So viele Netze rechnet power_thermal auf einmal */
const NETS_MAX = 12
/** Urteil zur engsten Stelle für die Antwort; liegt eine Stromschiene darüber, ist nur das Kupfer der Platine gerechnet */
const tellTight = (q: Tight, bar: string | undefined, all: Tight[]): { state: string; why: string } => { const { state, why } = tightJudge(q, all); return bar && state !== 'unauffällig' ? { state: 'nicht beurteilt', why: `${why} Die Stromschiene ${bar} ist nicht mitgerechnet.` } : { state, why } }

export function powerThermal(s: Session, a: PowerArgs) {
  // Zu viele Netze auf einmal: die mit dem größten Strom zuerst, offset rechnet die nächsten
  const sum = (n: NonNullable<PowerArgs['nets']>[number]) => n.to.reduce((x, t) => x + t.amps, 0), from = a.offset ?? 0, mine = (a.nets ?? []).slice().sort((x, y) => sum(y) - sum(x))
  // Angaben je Stecker: Der Leistungsbaum rechnet daraus die Ströme aller Netze. Die offene Platine ändert sich nicht
  const b = a.connectors ? applyPlugs(s.need(), a.connectors) : s.need(), tree = b.plugs ? powerTree(b) : undefined, ambient = a.ambient_c ?? 25, terms: Record<string, CurrentTerminal[]> = {}
  for (const ref of Object.keys(a.powers ?? {})) if (!b.footprints.some(f => f.ref === ref)) throw new Error(`powers: Bauteil ${ref} gibt es nicht.`)
  for (const n of a.nets ?? []) {
    const net = s.net(n.net), key = b.nets[net], take = (name: string) => { const p = padOf(b, name); if (p.pad.net !== net) throw new Error(`Pad ${name} liegt nicht an ${n.net}, sondern an ${p.pad.net ? s.netName(p.pad.net) : 'keinem Netz'}.`); return { ref: p.ref, pad: p.pad.num } }
    if (terms[key]) throw new Error(`Netz ${n.net} steht zweimal in nets.`)
    terms[key] = [...n.from.map(p => ({ ...take(p), role: 'source' as const, current: 0 })), ...n.to.flatMap(t => t.pads.map(p => ({ ...take(p), role: 'load' as const, current: t.amps / t.pads.length })))]
    const both = n.to.flatMap(t => t.pads).find(p => n.from.includes(p)); if (both) throw new Error(`Pad ${both} steht in ${n.net} zugleich in from und to. So flösse kein Strom durch das Kupfer.`)
  }
  const derived = tree?.ready ? treeTerms(b, Infinity) : undefined, names = [...mine.map(n => b.nets[s.net(n.net)]), ...Object.keys(derived?.terms ?? {}).filter(n => !terms[n])], part = new Set(names.slice(from, from + NETS_MAX)), end = from + part.size
  if (from && !part.size) throw new Error(`offset ${from}: Es gibt nur ${names.length} Netze mit bekanntem Strom.`)
  for (const [n, l] of Object.entries(derived?.terms ?? {})) terms[n] ??= l
  for (const n of Object.keys(terms)) if (!part.has(n)) delete terms[n]
  // Die Ströme aus nets gelten auch für die Verluste der Bauteile an diesen Netzen, nicht nur für das Kupfer
  const own = rulesOf(b), amps = Object.fromEntries((a.nets ?? []).map(n => [b.nets[s.net(n.net)], n.to.reduce((x, t) => x + t.amps, 0)])), fed = { ...b, rules: { ...own, netCurrent: { ...own.netCurrent, ...amps } } }
  const { auto, eff, pp } = boardPowers(fed, a.powers ?? {}, ambient), nets = Object.keys(terms), report = tree ? treeReport(b, tree) : undefined, left = tree?.ready ? [] : [...netCurrents(b)].filter(([n]) => !terms[b.nets[n]]).map(([n, c]) => `${s.netName(n)} (${de(c.current)} A)`)
  if (report && !tree!.ready && !nets.length) return { ...report, note: 'Noch nichts gerechnet: Es fehlt eine Angabe, siehe ask_user.' }
  if (!nets.length && !pp.length) throw new Error('Weder Ströme noch Verlustleistungen bekannt: connectors (je Stecker, was anliegt) oder nets mit from und to angeben oder powers (W je Bauteil).')
  if (report && !b.outline[0]?.length) return { ...report, note: 'Nur der Leistungsbaum: Ohne Umriss (set_outline) lassen sich Kupfer und Wärme nicht rechnen.' }
  if (!b.outline[0]?.length) throw new Error('Die Platine hat noch keinen Umriss (set_outline).')
  const c = simulateCoupled(b, terms, nets, pp, { maxCells: CELLS, copperTemp: 40 }, withCalib(calibSettings({ ...defaultThermalSettings, ambient, maxCells: CELLS }, []), b.thermalMeasure?.calib)), t = c.thermal, stable = c.converged || !c.results.length
  // Fehlt das Kupfer zwischen Quelle und Last, fließt in der Rechnung nichts. Eine Temperatur ohne diesen Strom ist kein Ergebnis
  const cut = c.results.filter(q => q.loads.some(l => !l.connected)).map(q => q.net.replace(/^\//, '')), valid = stable && !cut.length
  // Für das Gesamturteil festhalten: Was hier auffällt, darf nicht nur in dieser Antwort stehen
  const seen = measuredOf(b, c, Object.keys(a.powers ?? {})), note = (n: CopperNote): Tight => ({ net: n.net.replace(/^\//, ''), j: n.j, amps: n.amps, ...(n.rise !== undefined ? { rise: n.rise } : {}) })
  let hot = -1; for (let k = 0; k < t.steady.length; k++) if (t.inside[k] && (hot < 0 || t.steady[k] > t.steady[hot])) hot = k
  const noReturn = nets.length > 0 && !nets.some(n => isGround(n)), dead = (q: (typeof c.results)[number]) => !q.loads.some(l => l.connected)
  /** Ist der Wärmewiderstand nur aus der Gehäuseform geschätzt, gehört das bei einem heißen Bauteil neben die Zahl */
  const guessed = (p: (typeof t.parts)[number]) => { const q = pp.find(x => x.ref === p.ref); return q?.rb && (q.uRb ?? 0) >= 0.5 && (p.basis?.hi ?? p.steadyJunction) > p.tMax ? { estimated: `Wärmewiderstand Chip zu Platine ${r(q.rb, 1)} K/W aus der Gehäuseform geschätzt, das sind ${r(p.steadyJunction - p.steadyBoard, 0)} K. RθJB aus dem Datenblatt macht chip_c genauer.` } : {} }
  const least = new Set(tree ? [...treeAmps(b)].filter(([n, x]) => !x.complete && !(a.nets ?? []).some(y => b.nets[s.net(y.net)] === n)).map(([n]) => n) : [])
  const lost = auto.filter(x => x.how === 'offen' || x.vague === 'offen').map(x => x.ref), small = auto.filter(x => x.vague === 'klein').length
  // Was nur mit einem Mindeststrom oder ohne bekannte Leistung gerechnet ist, ersetzt keinen schlechteren Befund. Die Angaben aus connectors bleiben außen vor
  const open = s.need(), was = new Map((open.measured?.copper ?? []).map(q => [q.net, q.j])), kept2 = mergeMeasured(open.measured, { ...seen, done: (seen.done ?? []).filter(p => !lost.includes(p.ref) || a.powers?.[p.ref] !== undefined), copper: seen.copper.filter(q => !least.has(q.net) || !((was.get(q.net) ?? 0) > q.j)) }); if (JSON.stringify(kept2) !== JSON.stringify(open.measured)) s.board = { ...open, measured: kept2 }
  return {
    ...report, ambient_c: ambient, steady_state: cut.length ? null : valid, ...(valid ? {} : { warning: [...(cut.length ? [`${cut.join(', ')}: Quelle und Last nicht verbunden. Der Strom fehlt in der Rechnung, deshalb keine Temperaturen. Erst verlegen oder Flächen füllen.`] : []), ...(stable ? [] : [...c.warnings, 'Die Temperaturen sind unbrauchbar.'])].join(' ') }), ...(b.thermalMeasure?.calib ? { calibrated: true } : {}),
    nets: c.results.map(q => ({ net: q.net.replace(/^\//, ''), amps: r(q.totalCurrent, 2), ...(least.has(q.net) ? { at_least: 'Mindestwert, nicht alle Lasten bekannt' } : {}), loss_w: r(q.power), worst_drop_mv: r(1000 * q.maxDrop, 1), loads: q.loads.map(l => ({ pad: `${l.ref}.${l.pad}`, amps: r(l.current, 2), drop_mv: l.connected ? r(1000 * l.drop, 1) : null, ...(l.connected ? {} : { problem: 'nicht verbunden' }) })),
      ...(dead(q) ? { problem: 'Quelle und Last sind nicht verbunden, nichts gerechnet.' } : { ...(n => n && { tightest: { a_per_mm2: r(n.j, 1), layer: n.layer, at: at(n), ...tellTight(note(n), busBars(b, b.nets.indexOf(n.net), n.amps)[0]?.ref, seen.copper.map(note)) } })(seen.copper.find(x => x.net === q.net)), ...(valid ? { copper_max_c: r(Math.max(...c.temps.filter(x => x.net === q.net).map(x => x.max)), 1) } : {}), vias: q.vias.slice().sort((x, y) => y.amps - x.amps).slice(0, 5).map(v => ({ amps: r(v.amps, 2), at: at(v.at) })) }), ...(q.warnings.length ? { warnings: q.warnings } : {}) })),
    ...(names.length > part.size ? { nets_page: { total: names.length, offset: from, returned: part.size, ...(end < names.length ? { next_offset: end, next: `Das sind ${part.size} von ${names.length} Netzen, die größten Ströme zuerst. Nicht gerechnet: ${names.slice(0, from).concat(names.slice(end)).map(n => s.netName(s.net(n))).join(', ')}. Weiter mit denselben Angaben und offset ${end}. Temperaturen enthalten nur die Stromwärme der gerechneten Netze.` } : {}) } } : {}),
    ...(c.errors.length ? { not_calculated: c.errors.map(x => `${x.net}: ${x.message}`) } : {}),
    ...(valid ? { board_max_c: hot < 0 ? null : r(t.steady[hot], 1), ...(hot < 0 ? {} : { board_max_at: at({ x: t.ox + (hot % t.nx + 0.5) * t.dx, y: t.oy + (Math.floor(hot / t.nx) + 0.5) * t.dx }) }),
      parts: t.parts.slice().sort((x, y) => y.steadyJunction - y.tMax - (x.steadyJunction - x.tMax)).slice(0, 15).map(p => ({ ref: p.ref, power_w: r(p.power), chip_c: r(p.steadyJunction, 0), ...(p.basis?.lo !== undefined && p.basis.hi !== undefined ? { at_least_c: r(p.basis.lo, 0) } : {}), ...(p.basis?.hi !== undefined ? { up_to_c: r(p.basis.hi, 0) } : {}), ...guessed(p), limit_c: r(p.tMax, 0), state: p.steadyJunction > p.tMax ? 'zu heiß' : (p.basis?.hi ?? p.steadyJunction) > p.tMax || lost.includes(p.ref) && a.powers?.[p.ref] === undefined ? 'unsicher' : 'ok' })), ...(t.parts.length > 15 ? { shortened: [{ field: 'parts', total: t.parts.length, returned: 15, next: 'gezeigt sind die heißesten im Verhältnis zu ihrer Grenze; einzelne mit powers' }] } : {}) } : {}),
    ...(noReturn ? { return_missing: 'Die Rückleitung über Masse ist nicht gerechnet. Auch sie erwärmt sich und hat einen Spannungsabfall: das Massenetz in nets dazunehmen.' } : {}),
    assumed: powerAssumptions(eff, a.powers ?? {}, auto), ...(lost.length ? { power_unknown: lost } : {}), ...(small ? { rough_small_parts: small } : {}), ...(left.length ? { currents_not_included: left, next: 'Für diese Netze from und to angeben, sonst fehlt ihre Stromwärme.' } : {}), note: 'Endzustand bei Dauerstrom, ruhende Luft, ohne Gehäuse. Leistungen ohne powers sind berechnet oder geschätzt.' + (tree ? ' Ströme aus connectors sind hergeleitet, Wirkungsgrade sind Richtwerte.' : '')
  }
}

export function registerLayoutTools(tool: ToolFn, s: Session) {
  const n = () => z.number(), dry = z.boolean().optional().describe('nur vorrechnen'), names = z.array(z.string()).max(100)
  tool('add_text', 'Text auf den Bestückungsdruck setzen: Klemmen beschriften, Polarität, Revision.¦ Text auf Pads wird abgelehnt.', {
    items: z.array(z.object({ text: z.string().max(80), x: n().describe('¦Mitte in mm'), y: n(), size: z.number().min(0.5).max(20).optional().describe('¦Höhe in mm, Standard 1'), side: z.enum(['top', 'bottom']).optional(), rotation: n().min(-360).max(360).optional() }).strict()).min(1).max(100).optional().describe('▸je Text text, x, y (Mitte, mm), size (Höhe, Standard 1), side, rotation'), remove: z.array(z.string()).max(100).optional().describe('¦Texte mit genau diesem Wortlaut entfernen (vor items)'), dry_run: dry
  }, a => addTextTool(s, a))
  tool('finish_copper', 'Letzter Schliff am Kupfer: Masse-Vias im Raster (stitch), gleiche Länge (match_lengths), Tropfen an Pads und Vias (teardrops).¦ Entstünden neue Fehler, bleibt alles wie vorher. Gesetzte Vias im Raster und Tropfen werden beim nächsten Aufruf ersetzt.', {
    stitch: z.object({ net: z.string(), pitch: z.number().min(0.5).max(50).optional().describe('¦Raster in mm, Standard 5') }).strict().optional(), match_lengths: z.object({ max_amplitude: z.number().min(0.2).max(20).optional().describe('¦größter Ausschlag der Schleifen in mm, Standard 3') }).strict().optional(), teardrops: z.boolean().optional(), dry_run: dry
  }, a => finishCopper(s, a))
  tool('measure_layout', 'Echte Maße des Layouts als Zahlen: je Netz Länge, Breiten und nächstes fremdes Kupfer, je Paar Spalt und Längenunterschied, Abstand zweier Pads.¦ Ohne Angabe alle Paare.', {
    nets: names.optional(), pads: z.array(z.array(z.string()).length(2)).max(100).optional().describe('[["C4.1", "U3.3"]]')
  }, a => measureLayout(s, a), true)
  tool('return_paths', 'Rückstromwege (EMV) mit Ort: Bahnen ohne Bezugsfläche, Schlitze darin, Lagenwechsel schneller Signale ohne Masse-Via.', { nets: names.optional(), limit: z.number().int().min(1).max(200).optional() }, a => returnPaths(s, a), true)
  tool('power_thermal', 'Strom & Wärme: Leistungsbaum, Spannungsabfall, Engstellen, Temperaturen.¦ Aus connectors folgen alle Ströme; nets geht vor. Verlustleistungen ohne powers berechnet oder geschätzt.', {
    connectors: z.record(z.string(), z.string()).optional().describe('{J1: "12 V", J2: "8 Ohm"}¦ je Stecker oder Netz V, A, W oder Ohm; "nichts", wenn dort nichts hängt; "=3V3": "0,4 A" gibt eine ganze Schiene vor'),
    nets: z.array(z.object({ net: z.string(), from: z.array(z.string()).min(1), to: z.array(z.object({ pads: z.array(z.string()).min(1), amps: z.number().positive().max(1000) }).strict()).min(1) }).strict()).max(100).optional().describe('▸je Netz net, from ["J1.1"] (Quelle), to [{pads: ["U1.3"], amps: 2}]'),
    powers: z.record(z.string(), z.number().min(0).max(1000)).optional().describe('W je Teil'), ambient_c: z.number().min(-60).max(150).optional(), offset: z.number().int().min(0).optional().describe('¦mehr als 12 Netze: die nächsten ab hier')
  }, a => powerThermal(s, a), 'note')
}
