// Ergebnisse von „Strom & Wärme" für das Gesamturteil. Das Feld rechnet nur, wer Quelle und Last angibt (power_thermal, Fenster); was dabei
// auffällt, muss trotzdem im Urteil stehen. Festgehalten wird je Netz die engste Stelle mit der Kennung des Kupfers: Solange es gleich
// bleibt, gilt der Befund, danach ist er offen, bis neu gerechnet ist.
import type { Board, Footprint } from '../model'
import { copperKey } from '../quality/kelvin'
import type { Marks } from '../quality/settled'
import type { ScoreGate } from '../design/score'
import { classify } from '../packages'
import { rulesOf } from '../rules'
import { sinkLikely } from '../parts/heatsink'
import { resolvePart } from '../parts/resolve'
import { netCurrents, trackLoads } from './ampacity'
import type { CoupledResult } from './coupled'
import { trackFlows } from './flow'
import { mergeSim, sanitizeSim, type SimNote, type SimRun } from '../review/simNotes'
import { busBars } from './viaShare'

const de = (v: number, n = 1) => v.toFixed(n).replace('.', ',')
/** Stromdichte im Kupfer (A/mm²): bis DENSE unauffällig, über HOT auch als kurze Engstelle zu viel. Richtwerte: Fläche und Bahn für 10 K liegen bei 20 bis 60 A/mm² */
const DENSE = 60, HOT = 150
/** So viel Mal so dicht wie das ruhigste Netz mit gleichem Strom fällt eine Engstelle auf */
const ODD = 5
/** So viel (K) darf eine kurze Engstelle über dem Mittel ihres Netzes liegen, ohne dass sie „zu hoch" heißt (Richtwert, doppelt so viel wie die 10 K der Bahn) */
const LOCAL = 20

export interface Tight { net: string; j: number; amps: number; /** Engste Stelle über dem Mittel des Netzes, K; fehlt ohne stabilen Endzustand */ rise?: number }
/** Urteil zur engsten Stelle: gegen die Richtwerte und gegen die Netze mit demselben Strom (Phasen, Halbbrücken). stop: sperrt das Gesamturteil */
export function tightJudge(q: Tight, all: readonly Tight[]): { state: 'unauffällig' | 'prüfen' | 'zu hoch'; why: string; stop: boolean; like?: { net: string; j: number } } {
  const near = all.filter(x => x.net !== q.net && q.amps > 0 && Math.abs(x.amps - q.amps) <= 0.1 * q.amps).sort((x, y) => x.j - y.j)[0], odd = !!near && q.j > ODD * near.j && q.j > DENSE / 2, like = odd ? { net: near.net, j: near.j } : undefined
  const cmp = odd ? ` ${near.net} mit demselben Strom kommt auf ${de(near.j, 0)} A/mm²: Hier fehlt vermutlich Kupfer.` : '', stop = q.j > HOT && (odd || q.j > 2 * HOT), x = { ...(like ? { like } : {}) }
  if (q.j > HOT && !stop && q.rise !== undefined && q.rise <= LOCAL) return { state: 'prüfen', stop, ...x, why: `${de(q.j, 0)} A/mm² an einer kurzen Engstelle, dort nur ${de(q.rise, 0)} K wärmer als das übrige Kupfer des Netzes. Breiter wäre besser, nötig ist es dafür nicht.` }
  return q.j > HOT ? { state: 'zu hoch', stop, ...x, why: `${de(q.j, 0)} A/mm², als kurze Engstelle sind höchstens ${HOT} A/mm² vertretbar (Richtwert).${cmp} Breiter verbinden oder über mehrere Lagen führen.` }
    : q.j > DENSE || odd ? { state: 'prüfen', stop, ...x, why: `${de(q.j, 0)} A/mm², dauerhaft üblich sind bis ${DENSE} A/mm² (Richtwert).${cmp} In Ordnung nur, wenn die Stelle kurz ist und copper_max_c passt.` } : { state: 'unauffällig', stop, why: `${de(q.j, 0)} A/mm² liegt unter ${DENSE} A/mm² (Richtwert).` }
}

export interface CopperNote { net: string; amps: number; j: number; layer: string; x: number; y: number; /** Kennung des Kupfers beim Rechnen */ key: string; rise?: number; like?: { net: string; j: number }; /** kein stabiler Endzustand */ loose?: true }
export interface PartNote { ref: string; w: number; chip: number; /** ungünstigster Fall der Rechnung, wenn nur er über der Grenze liegt */ up?: number; limit: number; key: string; /** gehört dem Einbau nach an einen Kühlkörper, der nicht eingetragen ist */ sink?: true; /** woher die Leistung kam: eigens angegeben oder aus den Strömen dieser Rechnung */ from?: 'powers' | 'nets' }
/** Befund eines Werkzeugs, das mehr braucht als die Platine (Sketch, Gegenplatine). from + ref ersetzt die vorige Prüfung derselben Sache */
export interface ToolNote { from: string; ref: string; text: string; level: 'warn' | 'error'; key: string }
export interface Measured { copper: CopperNote[]; parts: PartNote[]; notes?: ToolNote[]; /** Befunde der Schaltungssimulation (review/simNotes.ts) */ sim?: SimNote[] }
/** Ergebnis einer Rechnung, dazu alle Teile mit gerechneter Temperatur, auch die unauffälligen */
export interface Fresh extends Measured { done?: Pick<PartNote, 'ref' | 'w' | 'from'>[]; /** neue Simulation */ ran?: SimRun }

/** Lage des Teils und das Kupfer seiner Netze */
export const partKey = (b: Board, f: Footprint): string => `${f.value}|${f.lib}|${f.side}|${f.at.x.toFixed(2)},${f.at.y.toFixed(2)}|${[...new Set(f.pads.map(p => p.net))].filter(n => n > 0).slice(0, 8).map(n => copperKey(b, n)).join('.')}`

/** Dazu, was die Temperatur sonst bestimmt: Grenztemperatur und Wärmewiderstände. Beides kann mit einem Datenblatt oder Kühlkörper dazukommen oder wegfallen */
export const heatKey = (b: Board, f: Footprint): string => { const r = resolvePart(f, classify(f)), n = (v: number) => Number.isFinite(v) ? v.toFixed(1) : '-'; return `${partKey(b, f)}|${n(r.tMax)}/${n(r.rb)}/${n(r.ra)}` }

/** Was aus einer Rechnung festzuhalten ist */
export function measuredOf(board: Board, c: Pick<CoupledResult, 'results' | 'converged' | 'temps'> & Partial<Pick<CoupledResult, 'thermal'>>, /** Teile mit eigens angegebener Leistung */ powers: readonly string[] = []): Fresh {
  const valid = c.converged || !c.results.length, live = c.results.filter(q => q.loads.some(l => l.connected) && q.totalCurrent > 0), rise = (net: string) => { const t = c.temps.filter(x => x.net === net); return valid && t.length ? Math.max(...t.map(x => x.max - x.mean)) : undefined }
  // maxJ lässt die obersten 0,5 % der Fläche weg (Ecken). Auf großen Flächen liegt ein kurzer Hals genau darin: Dann zählt die Dichte in der Mitte dieser Bahn
  const flows = trackFlows(board, live), peak = live.map(q => { const t = flows.filter(f => f.net === q.net && Math.hypot(board.tracks[f.i].b.x - board.tracks[f.i].a.x, board.tracks[f.i].b.y - board.tracks[f.i].a.y) >= f.w / 2).reduce<(typeof flows)[number] | undefined>((a, f) => !a || f.j > a.j ? f : a, undefined); if (!t || t.j <= q.maxJ) return { j: q.maxJ, layer: q.maxJLayer, at: q.maxJAt }; const w = board.tracks[t.i]; return { j: t.j, layer: t.layer, at: { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 } } })
  const all = live.map((q, i): Tight => ({ net: q.net, j: peak[i].j, amps: q.totalCurrent }))
  const copper = live.flatMap((q, i): CopperNote[] => {
    const n = board.nets.indexOf(q.net); if (n < 1) return []
    const up = rise(q.net), t = tightJudge({ ...all[i], rise: up }, all)
    return [{ net: q.net, amps: q.totalCurrent, j: peak[i].j, layer: peak[i].layer, x: peak[i].at.x, y: peak[i].at.y, key: copperKey(board, n), ...(up !== undefined ? { rise: up } : {}), ...(t.like ? { like: t.like } : {}), ...(valid ? {} : { loose: true as const }) }]
  })
  const nets = new Set(c.results.map(q => q.net)), fromOf = (f: Footprint): Pick<PartNote, 'from'> => powers.includes(f.ref) ? { from: 'powers' } : f.pads.some(p => p.net > 0 && nets.has(board.nets[p.net])) ? { from: 'nets' } : {}
  const parts = (c.thermal?.parts ?? []).flatMap((p): PartNote[] => { const f = board.footprints.find(f => f.ref === p.ref), sink = f && sinkLikely(board, f); return f && p.power > 0 && (!valid && sink || valid) ? [{ ref: p.ref, w: p.power, chip: valid ? p.steadyJunction : 0, ...(valid && p.steadyJunction <= p.tMax && (p.basis?.hi ?? 0) > p.tMax ? { up: p.basis!.hi! } : {}), limit: p.tMax, key: heatKey(board, f), ...(sink ? { sink: true as const } : {}), ...fromOf(f) }] : [] })
  return { copper, parts: parts.filter(p => p.sink || p.up || p.chip > p.limit), done: valid ? parts.map(({ ref, w, from }) => ({ ref, w, ...(from ? { from } : {}) })) : [] }
}
/** Neue Ergebnisse ersetzen die alten derselben Netze und Teile. Ein zu heißes Teil bleibt stehen, solange es nicht mit derselben Angabe neu gerechnet ist: Fehlt sie
 *  in der neuen Rechnung (Leistung nicht noch einmal genannt, anderes Netz), ist es dort nur deshalb kühl */
export function mergeMeasured(old: Measured | undefined, now: Fresh, /** für Befunde der Simulation: die Vorgaben von heute */ b?: Board): Measured | undefined {
  const done = new Map((now.done ?? []).map(p => [p.ref, p])), again = (p: PartNote) => { const q = done.get(p.ref); return !!q && (!p.from || q.from === 'powers' || q.from === p.from || q.w >= p.w * 0.98) }
  const seen = new Set(now.parts.map(p => p.ref)), parts = [...(old?.parts ?? []).filter(p => !again(p) && !(seen.has(p.ref) && p.sink)), ...now.parts].filter((p, i, l) => l.findIndex(q => q.ref === p.ref) === i).slice(0, 400)
  const fresh = new Set(now.copper.map(q => q.net)), copper = [...(old?.copper ?? []).filter(q => !fresh.has(q.net)), ...now.copper].slice(-60)
  const kept = now.ran && b ? mergeSim(b, old?.sim, now.ran) : old?.sim, sim = now.sim?.length ? [...(kept ?? []).filter(n => !now.sim!.some(x => x.id === n.id)), ...now.sim] : kept
  return copper.length || parts.length || old?.notes?.length || sim?.length ? { copper, parts, ...(old?.notes?.length ? { notes: old.notes } : {}), ...(sim?.length ? { sim } : {}) } : undefined
}
/** Ergebnisse, die das Fenster neben dem Projekt hält: weiß auch, was schon unauffällig neu gerechnet ist, damit ein gespeicherter Befund dazu verschwindet */
export function addFresh(old: Fresh | null, now: Fresh, b: Board): Fresh {
  const m = mergeMeasured(old ?? undefined, now, b) ?? { copper: [], parts: [] }, done = new Set((now.done ?? []).map(p => p.ref)), ran = now.ran ?? old?.ran
  return { ...m, done: [...(now.done ?? []), ...(old?.done ?? []).filter(p => !done.has(p.ref))], ...(ran ? { ran } : {}) }
}
/** Ergebnis einer solchen Prüfung ablegen; ohne Befund verschwindet die vorige */
export function noteTool(board: Board, from: string, ref: string, found: readonly { text: string; level: 'warn' | 'error' }[]): Board {
  const f = board.footprints.find(f => f.ref === ref), rest = (board.measured?.notes ?? []).filter(n => n.from !== from || n.ref !== ref), notes = [...rest, ...(f ? found.slice(0, 20).map(x => ({ from, ref, ...x, key: partKey(board, f) })) : [])].slice(-60)
  if (!notes.length && !board.measured?.notes) return board
  const { notes: _, ...m } = board.measured ?? { copper: [], parts: [] }, next: Measured = { ...m, ...(notes.length ? { notes } : {}) }
  return { ...board, measured: next.copper.length || next.parts.length || next.notes || next.sim ? next : undefined }
}

/** Trägt mit den Schienen jede Bahn und jedes Via dieses Netzes den Strom? */
const bridged = (b: Board, n: number, amps: number): boolean => { const rules = rulesOf(b), l = trackLoads({ ...b, rules: { ...rules, netCurrent: { ...rules.netCurrent, [b.nets[n]]: amps } } }).find(x => x.net === n); return !!l && !l.weak.length && !l.weakVias.length }

export interface MeasuredState { gates: ScoreGate[]; risks: { key: string; text: string; marks: Marks; single?: true }[]; confirm: string[]; open: string[] }
const some = (l: string[], n = 4) => l.slice(0, n).join(', ') + (l.length > n ? ` und ${l.length - n} weitere` : '')
/** Was davon am jetzigen Stand gilt. Der eingetragene Strom zählt: Die Stromdichte wächst mit ihm im selben Verhältnis */
export function measuredState(board: Board): MeasuredState {
  const out: MeasuredState = { gates: [], risks: [], confirm: [], open: [] }, m = board.measured; if (!m) return out
  const cur = netCurrents(board), stops: string[] = [], look: string[] = [], stale: string[] = [], loose: string[] = [], bars: string[] = [], name = (n: string) => n.replace(/^\//, '')
  let excused = m.parts.some(p => p.sink)
  for (const q of m.copper) {
    const n = board.nets.indexOf(q.net), own = n > 0 ? cur.get(n)?.current : undefined, k = own && q.amps > 0 ? own / q.amps : 1, j = q.j * k
    if (n < 1) continue
    const t = tightJudge({ net: q.net, j, amps: q.amps * k, ...(q.rise !== undefined ? { rise: q.rise * k * k } : {}) }, q.like ? [{ ...q.like, j: q.like.j * k, amps: q.amps * k }] : [])
    if (q.key !== copperKey(board, n)) { if (t.state === 'zu hoch' || q.loose) stale.push(name(q.net)); continue }
    // Die Rechnung kennt nur das Kupfer der Platine. Liegt eine Schiene darüber, die den Strom trägt, sagt die Dichte darunter nichts
    // aber nur dort, wo sie liegt: Bleibt mit ihr eine Bahn des Netzes zu schwach, entschuldigt sie nichts
    const bar = busBars(board, n, q.amps * k)[0]; if (bar && bridged(board, n, q.amps * k)) { excused = true; if (t.state !== 'unauffällig' || q.loose) bars.push(`${name(q.net)} (${bar.ref})`); continue }
    if (q.loose && j > DENSE) loose.push(name(q.net))
    const say = `${name(q.net)}: ${de(j, 0)} A/mm² bei ${de(q.amps * k, q.amps * k < 10 ? 1 : 0)} A auf ${q.layer}, x ${de(q.x)}, y ${de(q.y)}${t.like ? `; ${name(t.like.net)} mit demselben Strom nur ${de(t.like.j, 0)} A/mm², hier fehlt vermutlich Kupfer` : ''}`
    if (t.stop) stops.push(say)
    else if (t.state === 'zu hoch') out.risks.push({ key: `Stromdichte ${name(q.net)}`, text: `Stromdichte zu hoch, ${say} (als kurze Engstelle höchstens ${HOT}, Richtwert)`, marks: { [name(q.net)]: j } })
    else if (t.state === 'prüfen') look.push(`${name(q.net)} ${de(j, 0)} A/mm²`)
  }
  if (stops.length) out.gates.push({ ok: false, title: 'Kupfer trägt den Strom', detail: `${some(stops, 3)} (gerechnet mit „Strom & Wärme", als kurze Engstelle höchstens ${HOT} A/mm², Richtwert)` })
  if (loose.length && !stops.length) {
    if (!excused) out.gates.push({ ok: false, title: 'Kupfer trägt den Strom', detail: `Kein stabiler Endzustand, das Kupfer erwärmt sich immer weiter (${some(loose)})` })
    else out.open.push(`Erwärmung im Endzustand: ohne Kühlkörper oder Stromschiene gerechnet nicht stabil (${some(loose)}). Beides eintragen und neu rechnen`)
  }
  if (stale.length) out.risks.push({ key: 'Stromdichte nach der Änderung nicht neu gerechnet', text: `Stromdichte nach der Änderung nicht neu gerechnet: ${some(stale)} war zu hoch, „Strom & Wärme" noch einmal rechnen`, marks: Object.fromEntries(stale.map(n => [n, 1])) })
  if (bars.length) out.open.push(`Stromdichte mit Stromschiene: ${some(bars)}. Gerechnet ist nur das Kupfer der Platine`)
  if (look.length) out.confirm.push(`Engste Stellen im Kupfer ansehen: ${some(look, 6)} (über ${DENSE} A/mm² nur auf kurzer Strecke)`)
  for (const g of new Map((m.notes ?? []).map(n => [`${n.from} ${n.ref}`, n])).keys()) {
    const l = m.notes!.filter(n => `${n.from} ${n.ref}` === g), f = board.footprints.find(f => f.ref === l[0].ref); if (!f) continue
    if (partKey(board, f) !== l[0].key) { out.open.push(`${g}: seit der Änderung nicht neu geprüft`); continue }
    out.risks.push({ key: `${g}: Befund`, text: `${g}: ${some(l.map(n => n.text.replace(/\.$/, '')), 3)}`, marks: Object.fromEntries(l.map(n => [n.text.slice(0, 80), 1])), ...(l.some(n => n.level === 'error') ? { single: true as const } : {}) })
  }
  // Teil verschoben, Kupfer, Kühlung oder Grenze geändert: Der alte Befund bleibt offen, bis neu gerechnet ist
  const there = m.parts.flatMap(p => { const f = board.footprints.find(f => f.ref === p.ref && !f.dnp); return f ? [{ p, f, same: heatKey(board, f) === p.key }] : [] }), was = there.filter(x => !x.same && !(x.p.sink && sinkLikely(board, x.f))).map(x => x.p), old = was.filter(p => p.chip > p.limit)
  if (old.length) out.risks.push({ key: 'Temperatur nach der Änderung nicht neu gerechnet', single: true, text: `Nach der Änderung nicht neu gerechnet: ${some(old.map(p => `${p.ref} war zu heiß (${de(p.chip, 0)} von ${de(p.limit, 0)} °C bei ${de(p.w, 2)} W)`), 6)}. „Strom & Wärme" noch einmal rechnen`, marks: Object.fromEntries(old.map(p => [p.ref, p.chip])) })
  if (was.length > old.length) out.open.push(`Temperatur von ${some(was.filter(p => !old.includes(p)).map(p => p.ref), 6)}: seit der Änderung nicht neu gerechnet`)
  const hot = there.filter(x => x.p.sink ? sinkLikely(board, x.f) : x.same && (x.p.up || x.p.chip > x.p.limit)).map(x => x.p), bare = hot.filter(p => p.sink)
  const close = hot.filter(p => !p.sink && p.up).sort((a, b) => b.chip - b.limit - (a.chip - a.limit)); if (close.length) out.confirm.push(`Nahe an der Grenztemperatur, am Muster messen: ${some(close.map(p => `${p.ref} (${de(p.chip, 0)} von ${de(p.limit, 0)} °C)`), 6)}`)
  // Ein Leistungsteil ohne eingetragenen Kühlkörper heizt in der Rechnung die ganze Platine: Die Temperaturen daneben sagen dann nichts über das Gerät
  const over = hot.filter(p => !p.sink && !p.up), heated = bare.some(p => p.chip > p.limit)
  if (heated && over.length) out.open.push(`Temperatur von ${some(over.map(p => p.ref), 6)}: Leistungsteile ohne eingetragenen Kühlkörper heizen die Platine in der Rechnung mit`)
  else if (over.length > 3) { const l = over.sort((a, b) => b.chip - b.limit - (a.chip - a.limit)); out.risks.push({ key: 'Teile zu heiß', text: `Zu heiß, gerechnet mit „Strom & Wärme": ${some(l.map(p => `${p.ref} (${de(p.chip, 0)} von ${de(p.limit, 0)} °C)`), 6)}`, marks: Object.fromEntries(l.map(p => [p.ref, p.chip])) }) }
  else for (const p of over) out.risks.push({ key: `Zu heiß: ${p.ref}`, text: `Zu heiß: ${p.ref} mit ${de(p.w, 2)} W rund ${de(p.chip, 0)} °C, erlaubt ${de(p.limit, 0)} °C (gerechnet mit „Strom & Wärme")`, marks: { [p.ref]: p.chip } })
  if (bare.length) out.open.push(`Temperatur von ${some(bare.map(p => p.ref), 6)}: ohne Kühlkörper gerechnet, keiner eingetragen`)
  return out
}

/** Aus einem geladenen Projekt: Unlesbares fällt weg */
export function sanitizeMeasured(raw: unknown): Measured | undefined {
  const o = (raw ?? {}) as Partial<Measured>, s = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 2000, n = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
  const copper = (Array.isArray(o.copper) ? o.copper : []).filter(q => q && s(q.net) && s(q.key) && s(q.layer) && [q.amps, q.j, q.x, q.y].every(n) && (q.rise === undefined || n(q.rise)) && (q.like === undefined || q.like && s(q.like.net) && n(q.like.j))).slice(0, 60)
  const parts = (Array.isArray(o.parts) ? o.parts : []).filter(p => p && s(p.ref) && s(p.key) && [p.w, p.chip, p.limit].every(n) && (p.up === undefined || n(p.up))).slice(0, 400)
  const notes = (Array.isArray(o.notes) ? o.notes : []).filter(x => x && s(x.from) && s(x.ref) && s(x.text) && s(x.key) && (x.level === 'warn' || x.level === 'error')).slice(0, 60)
  const sim = sanitizeSim(o.sim)
  return copper.length || parts.length || notes.length || sim.length ? { copper, parts, ...(notes.length ? { notes } : {}), ...(sim.length ? { sim } : {}) } : undefined
}
