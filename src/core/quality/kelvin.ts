// Messabgriff am Messwiderstand: Die Messleitungen müssen an seinen Pads abgehen. Greifen sie woanders ab, liegt ein Stück Kupfer des Laststroms mit im
// Messkreis, und der Verstärker misst zu viel. Gerechnet wird der Spannungsabfall im echten Kupfer zwischen Pad und Abgriff, bezogen auf den Widerstand.
import { buildKey, forgetful } from '../memo'
import { isPin, type Board, type Footprint, type Pad, type Vec2 } from '../model'
import { simulateCurrent, type CurrentTerminal } from '../current/solver'
import { foil } from '../current/barrel'
import { analyzeCopper } from '../edit/copper'
import { faradOf, ohmOf } from '../parts/resolve'
import { prefix } from '../review/derating'
import { judged } from '../review/outcome'
import { fourPole, isShunt, MINUS, PLUS, THROUGH } from '../review/shunts'
import { tapped } from '../review/subjects'
import { de, tools, type ValueCtx } from '../review/valueRules'

/** Messfehler durch das Kupfer, ab dem gewarnt bzw. hingewiesen wird. Messwiderstand und Verstärker zusammen haben üblich 1 bis 2 % (Richtwerte) */
const WARN = 0.1, NOTE = 0.05
/** Bleibt der Widerstand bis zum Abgriff selbst bei ungünstigster Strombahn unter diesem Teil der Hinweisgrenze, wird das Feld nicht gerechnet */
const NEAR = 0.5
/** Filterwiderstand vor dem Messeingang (Ω) */
const FILTER: [number, number] = [0.5, 1e5]
/** Kennzeichen des Kanals: SPB und SNB gehören zusammen */
const chan = (r: string) => /[A-D1-4](?=$)|\d/.exec(r.replace(/^(SP|SN|CSP|CSN|INP|INN|IN_P|IN_N|ISENP|ISENN|SENSE_?[PN]|IS_?[PN])/, ''))?.[0] ?? ''

/** Gerechnete Abgriffe der letzten Platinen: Dieselbe Lage muss bei der nächsten Prüfung nicht noch einmal gelöst werden */
const kept = forgetful(new Map<string, Reach>()), KEEP = 64
const num = (v: number) => v.toFixed(3)
/** Kennung des Kupfers eines Netzes samt seinen Pads */
export function copperKey(b: Board, net: number): string {
  let h = 0x811c9dc5, k = 0x01000193; const eat = (t: string) => { for (let i = 0; i < t.length; i++) { h = Math.imul(h ^ t.charCodeAt(i), 0x01000193); k = Math.imul(k ^ t.charCodeAt(i), 0x85ebca6b) } }
  for (const t of b.tracks) if (t.net === net) eat(`t${t.layer}${num(t.a.x)},${num(t.a.y)},${num(t.b.x)},${num(t.b.y)},${num(t.w)}`)
  for (const v of b.vias) if (v.net === net) eat(`v${num(v.at.x)},${num(v.at.y)},${num(v.drill)}`)
  for (const z of b.zones) if (z.net === net) for (const p of [...z.polys, ...(z.holes ?? []).flat()]) { eat(`z${z.layer}${p.length}`); for (const q of p) eat(`${num(q.x)},${num(q.y)}`) }
  for (const f of b.footprints) for (const p of f.pads) if (p.net === net) eat(`p${f.ref}.${p.num}${num(p.at.x)},${num(p.at.y)}`)
  return `${(h >>> 0).toString(36)}${(k >>> 0).toString(36)}${b.copperLayers.map(l => b.copperThickness?.[l] ?? '').join()}`
}

interface Tap { pad: Pad; f: Footprint; ic: Footprint; role: string }
interface Side { net: number; r: number; tap: Tap; far: number; by?: string }
/** Was sich am Abgriff ergab: gerechneter Widerstand, Beginn am Pad (r = 0) oder ein Grund, warum nichts zu rechnen war */
type Reach = { far: number; by?: string; r: number } | { why: string }

const what = 'Messabgriff am Messwiderstand'
export const kelvin = judged([{ what, rules: ['kelvin'], of: tapped }], x => {
  const { limits: c, add, open, prove } = x, board: Board = c.board, { role, isR, isC, at } = tools(c)
  const shunt = (f: Footprint) => isShunt(c, f), bare = !board.tracks.length && !board.zones.some(z => z.polys.length)
  /** Messeingänge an diesem Netz, direkt oder hinter einem Filterwiderstand */
  const taps = (n: number, re: RegExp): Tap[] => c.on(n).flatMap(({ f, pad }): Tap[] => {
    if (c.isIC(f)) { const r = role(f, pad).replace(/\s/g, ''); return re.test(r) ? [{ pad, f, ic: f, role: r }] : [] }
    const o = isR(f) && !shunt(f) ? ohmOf(f) : undefined; if (o === undefined || o < FILTER[0] || o > FILTER[1]) return []
    const far = c.far(f, n)[0]; return c.on(far).flatMap(q => { const r = c.isIC(q.f) ? role(q.f, q.pad).replace(/\s/g, '') : ''; return r && re.test(r) ? [{ pad, f, ic: q.f, role: r }] : [] })
  })
  const seen = new Set<string>()
  for (const f of c.parts) {
    if (!shunt(f) || seen.has(f.ref)) continue
    const [a, b] = c.nets(f), group = at(a).filter(q => shunt(q) && c.nets(q).includes(b)); group.forEach(q => seen.add(q.ref))
    const R = ohmOf(f)!, all = [a, b].map(n => [...taps(n, PLUS), ...taps(n, MINUS)]), hot = c.gnd(a) ? 1 : 0, dark = (why: string) => group.forEach(q => open.push({ what, why, ref: q.ref })); let bad = false
    if (!all[hot].length) { dark('Messeingang nicht erkannt (Pinnamen)'); continue }
    if (bare) { dark('Die Platine ist noch nicht verlegt'); continue }
    // Parallele Messwiderstände: Der Abgriff sitzt an einem von ihnen, wie sich der Strom aufteilt, zeigt nur eine Messung
    if (group.length > 1) { dark('mehrere Messwiderstände parallel, die Stromteilung im Kupfer ist nicht gerechnet'); continue }
    if (all[hot].some(t => THROUGH.test(t.role))) { dark(`${all[hot][0].ic.value} misst an dem Anschluss, durch den der Laststrom fließt; das Kupfer bis ${f.ref} zählt ganz mit und ist nicht gerechnet`); continue }
    let single = false
    for (const t of all[hot]) {
      // Der zweite Eingang desselben Kanals auf der anderen Seite; an Masse zählt er nur, wenn es ihn wirklich gibt
      const all2 = all[1 - hot]
      // Plus an der Masseseite: Die Eingänge sind vertauscht, das meldet sense-swap
      if (MINUS.test(t.role) && !PLUS.test(t.role) && c.gnd(c.nets(f)[1 - hot]) && all2.some(q => q.ic === t.ic && chan(q.role) === chan(t.role) && PLUS.test(q.role))) { dark('Plus und Minus sind vertauscht angeschlossen, der Abgriff ist nicht gerechnet'); bad = true; continue }
      const mate = all2.find(q => q.ic === t.ic && chan(q.role) === chan(t.role) && PLUS.test(q.role) !== PLUS.test(t.role)), got = [offset(c.nets(f)[hot], f, t), ...(mate ? [offset(c.nets(f)[1 - hot], f, mate)] : [])], sides = got.filter((s): s is Side => !('why' in s)), lost = got.find((s): s is { why: string } => 'why' in s)
      if (!mate) single = true
      const err = sides.reduce((s, q) => s + q.r, 0) / R; if (lost) { dark(lost.why); bad = true } if (Math.abs(err) < NOTE) continue; bad = true
      const worst = sides.filter(s => s.r > 0.02 * R).sort((p, q) => q.r - p.r), say = worst.map(s => `Die Leitung zu ${s.tap.role} von ${s.tap.ic.ref} geht ${de(s.far, 1)} mm neben dem Pad von ${f.ref} ab${s.by ? `, bei ${s.by}` : ''}: ${de(1e3 * s.r, 2)} mΩ Laststromkupfer in ${c.name(s.net)} liegen mit im Messkreis`).join('. ')
      add(err >= WARN ? 'warn' : 'info', 'kelvin', `${f.ref}: Messleitung${worst.length > 1 ? 'en' : ''} von ${t.ic.ref} ${worst.length > 1 ? 'greifen' : 'greift'} nicht am Pad ab, Messung etwa ${de(100 * err, 0)} % zu hoch`, `${say}. Bei ${de(1e3 * R, 2)} mΩ Messwiderstand sind das zusammen rund ${de(100 * err, 0)} %, und der Fehler wächst mit der Temperatur um 0,39 % je Kelvin. Beide Messleitungen eng nebeneinander direkt an den beiden Pads von ${f.ref} beginnen lassen und nirgends mit der Fläche verbinden.`, 'Spannungsabfall im Kupfer der Platine gerechnet (Gleichstrom, 40 °C); Vierleitermessung: Strom- und Messanschluss getrennt am Widerstand', [f.ref, t.ic.ref, ...sides.filter(s => s.tap.f !== s.tap.ic).map(s => s.tap.f.ref)], f.at)
    }
    if (!bad) prove(f.ref, [[!single, `${all[hot][0].ic.value} misst gegen seine eigene Masse, der Weg zurück über das Massekupfer ist nicht gerechnet`]])
  }
  for (const f of tapped(x)) if (!shunt(f)) open.push({ what, why: fourPole(c, f) ? 'vierpoliger Messwiderstand: Messanschlüsse getrennt vorhanden, ihr Weg zum Messeingang ist nicht verfolgt' : `${de(ohmOf(f) ?? 0, 2)} Ω an ${c.name(c.nets(f).find(n => !c.gnd(n))!)}, aber kein Messeingang erkannt`, ref: f.ref })
  return

  /** Widerstand (Ω) des Laststromkupfers zwischen dem Pad des Messwiderstands und dem Abgriff */
  function offset(net: number, f: Footprint, t: Tap): Side | { why: string } {
    const key = `${copperKey(board, net)}|${buildKey(board)}|${f.ref}|${t.f.ref}.${t.pad.num}|${ohmOf(f)}`, had = kept.get(key), got = had ?? solve(net, f, t)
    if (!had) { if (kept.size >= KEEP) kept.delete(kept.keys().next().value!); kept.set(key, got) }
    return 'why' in got ? got : { net, tap: t, ...got }
  }
  function solve(net: number, f: Footprint, t: Tap): Reach {
    const own = f.pads.filter(p => p.net === net && isPin(p)), leave = tapPoint(net, f, t); if (!leave) return { why: `Messleitung zu ${t.ic.ref} im Kupfer nicht gefunden` }
    // Ungünstigster Fall: Der ganze Laststrom läuft in Padbreite vom Abgriff zum Pad
    const thick = Math.min(...board.copperLayers.map(l => foil(board, l))), side = Math.min(...own.map(p => Math.min(p.size.x, p.size.y))); if (1.85e-5 / thick * leave.far / Math.max(side, 0.1) <= NEAR * NOTE * ohmOf(f)!) return { far: leave.far, r: 0 }
    const pads = (l: Footprint[]) => l.flatMap(q => q.pads.filter(p => p.net === net && isPin(p)).map(p => ({ ref: q.ref, pad: p.num })))
    // Laststrom kommt aus allem außer Kondensatoren, Widerständen der Messung und reinen Messeingängen: auch aus Bausteinen mit Endstufe, Modulen und Lastwiderständen
    const power = (q: Footprint) => /^(Q|T|M|J|P|CN|XT|L|F|D|K|BT|TB|RL|VR|PS|MOD|X|A|H)$/.test(prefix(q)) || c.isIC(q) && q !== t.ic && q.pads.some(p => p.net === net && isPin(p) && !PLUS.test(role(q, p).replace(/\s/g, '')) && !MINUS.test(role(q, p).replace(/\s/g, '')) && !/^(P[A-K]\d+|A(DC)?\d+|AIN\d*|FB|COMP|I?SENSE)$/.test(role(q, p)))
    const big = at(net).filter(q => q !== f && q !== t.f && power(q) && !(isR(q) && !/^RL$/.test(prefix(q)))), caps = at(net).filter(q => isC(q) && (faradOf(q) ?? 0) >= 1e-6)
    // Wo der Strom zur Masse zurückfließt, steht nicht fest: Stecker mit großen Kondensatoren und nahe Kondensatoren werden getrennt gerechnet, es zählt der kleinere Fehler
    const near = [...caps].sort((p, q) => Math.hypot(p.at.x - f.at.x, p.at.y - f.at.y) - Math.hypot(q.at.x - f.at.x, q.at.y - f.at.y)).slice(0, 2), bulk = [...caps].sort((p, q) => faradOf(q)! - faradOf(p)!).slice(0, 3)
    const cases = c.gnd(net) ? [[...big.filter(q => /^(J|P|CN|XT|BT|TB)$/.test(prefix(q))).slice(0, 4), ...bulk], near] : [big.length ? big : caps], rs: number[] = []
    for (const l of cases) {
      const to = pads(l); if (!to.length) continue
      const term: CurrentTerminal[] = [...own.map(p => ({ ref: f.ref, pad: p.num, role: 'source' as const, current: 0 })), ...to.map(p => ({ ...p, role: 'load' as const, current: 1 / to.length })), { ref: t.f.ref, pad: t.pad.num, role: 'load', current: 1e-6 }]
      // Zwei Raster: Wo die dünne Messleitung an der Fläche vorbeiläuft, verschmilzt ein grobes Raster beide. Es zählt der kleinere Wert
      try { for (const maxCells of c.gnd(net) ? [40000, 24000] : [12000]) { const r = simulateCurrent(board, board.nets[net], term, { maxCells, copperTemp: 40, gridCheck: false }), z = r.loads[r.loads.length - 1]; if (r.loads.every(q => q.connected)) rs.push(z.drop); if (z.drop < NOTE * ohmOf(f)!) break } } catch { /* Netz ohne Kupfer: nichts gerechnet */ }
      if (rs.length && Math.min(...rs) < NOTE * ohmOf(f)!) break
    }
    return rs.length ? { r: Math.min(...rs), far: leave.far, by: leave.by } : { why: `Messleitung geht ${de(leave.far, leave.far < 2 ? 1 : 0)} mm neben dem Pad ab; woher der Laststrom in ${c.name(net)} kommt, ist nicht zu erkennen` }
  }
  /** Wo die Messleitung in das übrige Kupfer übergeht: erste Berührung mit einer Fläche oder einem fremden Pad, von ihrem Anschluss aus gesehen */
  function tapPoint(net: number, f: Footprint, t: Tap): { far: number; by?: string } | undefined {
    const cu = analyzeCopper(board, 0.01, false, undefined, false, undefined, net), n = cu.owners.length, adj: { to: number; at: Vec2 }[][] = Array.from({ length: n }, () => [])
    for (const p of cu.pairs) if (p.gap <= 1e-3 && cu.owners[p.a].net === net && cu.owners[p.b].net === net) { adj[p.a].push({ to: p.b, at: p.at }); adj[p.b].push({ to: p.a, at: p.at }) }
    cu.owners.forEach((o, i) => { if (o.link !== undefined) { const at = o.pts[0]; adj[i].push({ to: o.link, at }); adj[o.link].push({ to: i, at }) } })
    const isPadOf = (i: number, g: Footprint) => { const o = cu.owners[i]; return o.kind === 'pad' && board.footprints[o.i] === boardPart(g) }, start = cu.owners.map((_, i) => i).filter(i => isPadOf(i, t.f) && board.footprints[cu.owners[i].i].pads[cu.owners[i].j!].num === t.pad.num); if (!start.length) return undefined
    const own = f.pads.filter(p => p.net === net && isPin(p)), dist = (q: Vec2) => Math.max(0, Math.min(...own.map(p => Math.hypot(Math.max(0, Math.abs(q.x - p.at.x) - padHalf(p).x), Math.max(0, Math.abs(q.y - p.at.y) - padHalf(p).y)))))
    const seenAt = new Set(start), queue = [...start], hits: Vec2[] = []; let direct = false
    for (const i of queue) for (const { to, at: q } of adj[i]) {
      if (seenAt.has(to)) continue
      const o = cu.owners[to]; if (isPadOf(to, f)) { direct = true; continue }
      if (o.kind === 'zone' || o.kind === 'pad' && !isPadOf(to, t.f)) { hits.push(q); continue }
      seenAt.add(to); queue.push(to)
    }
    if (!hits.length) return direct ? { far: 0 } : undefined
    // Berührt sie die Fläche an mehreren Stellen, zählt die dem Messeingang nächste nicht mehr als die am Pad: gemessen wird die weiteste
    const far = hits.map(q => ({ q, d: dist(q) })).sort((p, q) => q.d - p.d)[0]
    const by = at(net).filter(q => q !== f && q !== t.f).flatMap(q => q.pads.filter(p => p.net === net && isPin(p)).map(p => ({ t: `${q.ref} Pad ${p.num}`, d: Math.hypot(p.at.x - far.q.x, p.at.y - far.q.y) }))).sort((p, q) => p.d - q.d)[0]
    return { far: far.d, by: by && by.d < 1.5 ? by.t : undefined }
  }
  function boardPart(g: Footprint): Footprint { return board.footprints.find(q => q.ref === g.ref) ?? g }
})
/** halbe Ausdehnung eines Pads in x und y, Drehung in 90°-Schritten; sonst der Umkreis */
function padHalf(p: Pad): Vec2 { const r = ((p.rot ?? 0) % 180 + 180) % 180; return Math.abs(r) < 1 || Math.abs(r - 180) < 1 ? { x: p.size.x / 2, y: p.size.y / 2 } : Math.abs(r - 90) < 1 ? { x: p.size.y / 2, y: p.size.x / 2 } : { x: Math.max(p.size.x, p.size.y) / 2, y: Math.max(p.size.x, p.size.y) / 2 } }

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const KELVIN_INFO: Record<string, [checked: string, limit: string]> = {
  kelvin: ['Kupfer des Laststroms zwischen den Pads des Messwiderstands und dem Abgriff der Messleitungen', 'unter 10 % des Messwiderstands, Hinweis ab 5 % (Richtwert)']
}
