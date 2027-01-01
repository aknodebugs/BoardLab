// Engstelle zwischen Leistungsteilen, gerechnet mit dem Stromfeld im echten Kupfer. Der ganze Weg wird entlang der Spannung in Abschnitte geteilt, jeder mit seinem
// Querschnitt und seiner Länge. Jeder heizt mit I²R, kühlt über seine Oberfläche (IPC-2221, wie die Breitenprüfung) und gibt Wärme an seine Nachbarn weiter. Ein kurzer
// Steg wird deshalb nur entlastet, wenn das Kupfer daneben selbst kühl bleibt; tragfähig ist der Weg, solange sein wärmster Abschnitt unter der Grenze liegt.
// Verglichen wird mit der Eingabe, sonst mit den Nennströmen der Teile an beiden Enden; fehlt beides, bleibt der Punkt mit dem gerechneten Strom offen.
// Masse ist ausgenommen: Dort fließt der Strom über viele Wege.
import { buildKey, forgetful } from '../memo'
import { isPin, type Board, type Footprint, type Pad, type Vec2 } from '../model'
import { padOutline, pointInPoly } from '../geom'
import { catalogLimits } from '../parts/catalog'
import { shuntWatts } from '../parts/stageParts'
import { ohmOf } from '../parts/resolve'
import { coilOf } from '../export/partNumber'
import { ipc2221Current } from '../checks'
import { INNER_CU, isInner, OUTER_CU } from '../edit/layers'
import { isFet, prefix } from '../review/derating'
import { judged } from '../review/outcome'
import { copperNets, LOADED } from '../review/subjects'
import { mpnOf } from '../export/jlc'
import { de, tools, type ValueCtx } from '../review/valueRules'
import { copperKey } from '../quality/kelvin'
import { netCurrents, trackLoads, viaCurrent } from './ampacity'
import { foil } from './barrel'
import { drawAmps, loadPaths } from './loadPath'
import { simulateCurrent } from './solver'

/** Zusätzliche Erwärmung des Stegs gegenüber dem Kupfer an seinen Enden, bis zu der er als tragfähig gilt (K, Richtwert) */
export const NECK_DT = 20
/** Kupfer bei 40 °C: spezifischer Widerstand (Ω·mm) und Wärmeleitung (W/(mm·K)) */
const RHO = 1.85e-5, KAPPA = 0.39
/** Zahl der Abschnitte: Jeder trägt denselben Teil des Spannungsabfalls */
const PARTS = 80
/** Exponent der IPC-2221: Erwärmung wächst mit I^(1/0,44) */
const IPC_EXP = 1 / 0.44
/** Der Steg muss den Vergleichsstrom nur zu diesem Teil tragen: Nennströme von Klemmen und Transistoren sind Höchstwerte (Richtwert) */
const SHARE = 0.5
/** Ist der Vergleichsstrom nur aus Nennströmen geschätzt, wird erst ab dieser Erwärmung gewarnt (K, Richtwert) */
const GUESS_DT = 50
/** Trägt der Weg weniger als diesen Teil dessen, was gleich bestückte Netze tragen (mittleres Netz), ist er ungleich; ebenso unter THIN der Breite und der Hälfte des Stroms */
const SIBLING = 0.25, THIN = 1 / 3
/** So viele Anschlüsse gehen höchstens in die Rechnung ein, die größten zuerst */
const MOST = 8
/** Bis zu diesem Teil des stärksten Anschlusses ist ein Teil mit belegter Obergrenze ein Nebenverbraucher (Richtwert) */
const SIDE = 0.1
/** Nichts begrenzt das Teil: Dann schätzt seine Lötfläche, wofür es gebaut ist (A je mm², Richtwert) */
const PAD_AMPS = 5
/** Kleinste Lötfläche eines Leistungsteils am Netz (mm²) */
const BIG_PAD = 3

/** Wärmster Abschnitt des Wegs. w: seine wirksame Breite (mm), at: Lage, r: Widerstand (Ω) der Abschnitte, die ähnlich eng sind, carry: Strom (A) für NECK_DT, via: Strom, den die am stärksten belastete Durchkontaktierung zulässt */
interface Neck { w: number; at: Vec2; r: number; layer: string; carry: number; via?: number }
const riseOf = (n: Neck, i: number) => NECK_DT * (i / n.carry) ** IPC_EXP
/** Wärmeübergang beider Seiten der Platine zusammen (W/(mm²·K)): 20 W/m²K, Richtwert. Daraus folgt, wie weit eine warme Stelle ihre Umgebung im Kupfer mitheizt */
const COOL = 20e-6
/** Zwei Hälften, die abwechselnd leiten, heizen dasselbe Kupfer. Führt jede für sich den Strom i, gilt höchstens die Summe, mit dem Abstand der Engstellen abklingend */
const riseBoth = (a: Neck, b: Neck, i: number, cu: number) => riseOf(a, i) + riseOf(b, i) * Math.exp(-Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) / Math.sqrt(KAPPA * cu / COOL))
/** Kupferdicke der Lagen, auf denen dieses Netz liegt, und woher sie stammt */
function copperNote(board: Board, net: number): string {
  const um = (l: string) => `${de(foil(board, l) * 1e3, 1)} µm`, used = board.copperLayers.filter(l => board.zones.some(z => z.net === net && z.layer === l && z.polys.length) || board.tracks.some(t => t.net === net && t.layer === l)), by = new Map<string, string[]>(); for (const l of used) (by.get(um(l)) ?? by.set(um(l), []).get(um(l))!).push(l)
  const plain = used.every(l => Math.abs(foil(board, l) - (isInner(l) ? INNER_CU : OUTER_CU)) < 1e-3), from = board.stackup ? 'laut Lagenaufbau der Platine' : plain ? 'übliche Dicke, ein eigener Lagenaufbau ist nicht eingetragen' : 'in der Platine eingetragen'
  return `${[...by].map(([t, l]) => `${t} auf ${l.join(' und ')}`).join(', ')} (${from})`
}
/** Ein Abschnitt: Querschnitt (mm²), Länge (mm), Anteil des Gesamtstroms */
export interface Piece { area: number; len: number; share: number; outer: boolean }
/** Erwärmung (K) je Abschnitt bei 1 A Gesamtstrom: Heizung, Kühlung über die Oberfläche (bei NECK_DT aus der IPC-2221) und Wärmeleitung zu den Nachbarn; die Enden sind nicht gekühlt */
export function heatAlong(l: Piece[]): number[] {
  const n = l.length, g = l.map((p, i) => i + 1 < n ? 2 * KAPPA / (p.len / p.area + l[i + 1].len / l[i + 1].area) : 0), q = l.map(p => p.share ** 2 * RHO * p.len / p.area), h = l.map(p => { const i = ipc2221Current(p.area, 1, NECK_DT, p.outer); return i * i * RHO * p.len / p.area / NECK_DT })
  // Dreibandmatrix (Thomas-Verfahren)
  const cp: number[] = [], dp: number[] = []
  for (let i = 0; i < n; i++) { const a = i ? -g[i - 1] : 0, b = h[i] + (i ? g[i - 1] : 0) + g[i], m = b - a * (i ? cp[i - 1] : 0); cp.push(-g[i] / m); dp.push((q[i] - a * (i ? dp[i - 1] : 0)) / m) }
  const t = Array<number>(n).fill(0); for (let i = n - 1; i >= 0; i--) t[i] = dp[i] - cp[i] * (i + 1 < n ? t[i + 1] : 0); return t
}
/** Gerechnete Engstellen der letzten Platinen, nach der Kennung des Kupfers */
const kept = forgetful(new Map<string, Neck | null>()), KEEP = 128
interface End { f: Footprint; pads: Pad[]; area: number }

/** Wärmste Stelle zwischen src und den übrigen Teilen, wenn sich der Strom gleichmäßig auf sie verteilt */
function neckOf(board: Board, net: number, src: End[], loads: End[]): Neck | undefined {
  const key = `${copperKey(board, net)}|${buildKey(board)}|${src.map(q => q.f.ref)}|${loads.map(l => l.f.ref)}`, had = kept.get(key); if (had !== undefined) return had ?? undefined
  const got = solve(); if (kept.size >= KEEP) kept.delete(kept.keys().next().value!); kept.set(key, got ?? null); return got
  function solve(): Neck | undefined {
    let r; try {
      r = simulateCurrent(board, board.nets[net], [...src.flatMap(q => q.pads.map(p => ({ ref: q.f.ref, pad: p.num, role: 'source' as const, current: 0 }))), ...loads.flatMap(l => l.pads.map(p => ({ ref: l.f.ref, pad: p.num, role: 'load' as const, current: 1 / loads.length / l.pads.length })))], { maxCells: 12000, copperTemp: 40, gridCheck: false })
    } catch { return undefined }
    if (!r.loads.every(l => l.connected)) return undefined // Lücke im Kupfer: Das meldet die Prüfung auf offene Verbindungen
    // Unter und dicht an den Anschlüssen drängt sich der Strom immer: Dort bestimmt das Pad die Breite, nicht die Verlegung
    const { nx, ny, dx, ox, oy } = r, cu = r.layers.map(l => foil(board, l.layer)), under = new Uint8Array(nx * ny), sheet = under
    for (const l of [...src, ...loads]) for (const p of l.pads) { const o = padOutline(p, 0), x0 = Math.min(...o.map(q => q.x)) - dx, x1 = Math.max(...o.map(q => q.x)) + dx, y0 = Math.min(...o.map(q => q.y)) - dx, y1 = Math.max(...o.map(q => q.y)) + dx; for (let j = Math.max(0, Math.floor((y0 - oy) / dx)); j <= Math.min(ny - 1, Math.floor((y1 - oy) / dx)); j++) for (let i = Math.max(0, Math.floor((x0 - ox) / dx)); i <= Math.min(nx - 1, Math.floor((x1 - ox) / dx)); i++) under[j * nx + i] = 1 }
    // Abschnitte gleicher Spannung: Querschnitt = Strom durch mittlere Stromdichte, mit dem Strom gewichtet. Totes Kupfer daneben zählt so nicht mit
    const end = Math.max(...r.loads.map(l => l.drop)); if (!(end > 0)) return undefined
    interface Cut { i: number; jj: number; far: number; top: number; at: number; m: number }
    const cut = Array.from({ length: PARTS }, (): Cut => ({ i: 0, jj: 0, far: 0, top: 0, at: 0, m: 0 })), at = (k: number): Vec2 => ({ x: ox + (k % nx + 0.5) * dx, y: oy + (Math.floor(k / nx) + 0.5) * dx })
    r.layers.forEach((l, m) => { for (let k = 0; k < sheet.length; k++) { const v = Math.abs(l.v[k]); if (under[k] || !(l.j[k] > 0) || !(v >= 0)) continue; const c = cut[Math.min(PARTS - 1, Math.floor(v / end * PARTS))], vol = cu[m]; c.i += l.j[k] * vol; c.jj += l.j[k] ** 2 * vol; if (l.j[k] > c.top) Object.assign(c, { top: l.j[k], at: k, m }) } })
    // In einem Steg von einer Zelle Breite springt die Spannung über mehrere Abschnitte hinweg: Sie bekommen den engeren Nachbarn. Spannung in einer Durchkontaktierung gehört zu keinem Kupfer
    const holes = r.vias.map(v => { const k = Math.floor((v.at.y - oy) / dx) * nx + Math.floor((v.at.x - ox) / dx), l = r.layers.map(q => Math.abs(q.v[k])).filter(q => q >= 0); return [Math.min(...l), Math.max(...l)] }), dens = (c?: Cut) => c ? c.jj / c.i : 0
    const got = cut.flatMap((c, i) => { if (c.jj > 0) return [{ c, i }]; const mid = end * (i + 0.5) / PARTS; if (holes.some(([lo, hi]) => mid > lo && mid < hi)) return []; const a = cut.slice(0, i).reverse().find(q => q.jj > 0), b = cut.slice(i + 1).find(q => q.jj > 0), n = dens(a) > dens(b) ? a : b; return n ? [{ c: n, i }] : [] }); if (!got.length) return undefined
    const share = (i: number) => r.loads.reduce((s, l) => s - (l.drop < end * i / PARTS ? l.current : 0), 1), pieces = got.map(({ c, i }): Piece => { const j = c.jj / c.i, s = Math.max(share(i), 1e-3); return { area: s / j, len: end / PARTS / (RHO * j), share: s, outer: !isInner(r.layers[c.m].layer) } })
    const hot = heatAlong(pieces), worst = hot.reduce((a, t, i) => t > hot[a] ? i : a, 0), carry = Math.sqrt(NECK_DT / hot[worst]), here = got[worst].c
    // Genannt wird die engste Stelle in der Nähe des wärmsten Abschnitts, und was ebenso eng ist
    let a = worst, b = worst; const tight = pieces[worst].area * 1.5; while (a > 0 && pieces[a - 1].area < tight) a--; while (b + 1 < pieces.length && pieces[b + 1].area < tight) b++
    const t = r.layers.reduce((s, l, m) => s + (l.j[here.at] > 0.05 * here.top ? cu[m] : 0), 0), via = Math.min(...r.vias.filter(v => v.kind === 'via' && v.amps > 0.02).map(v => viaCurrent(v.drill, NECK_DT, r.plating) / v.amps))
    return { w: pieces[worst].area / t, at: at(here.at), r: pieces.slice(a, b + 1).reduce((s, p) => s + RHO * p.len / p.area, 0), layer: r.layers[here.m].layer, carry, ...(Number.isFinite(via) ? { via } : {}) }
  }
}

const what = 'Engstellen zwischen Leistungsteilen', amp = (i: number) => `${de(i, i < 10 ? 1 : 0)} A`, wide = (n: Neck) => `${de(n.w, n.w < 1 ? 2 : 1)} mm`
/** So viele Netze nennt der offene Punkt, die schwächsten zuerst */
const NAMED = 5
export const bottleneck = judged([{ what, rules: [], of: copperNets }], x => {
  const { limits: c, add, open, prove, hit } = x, board: Board = c.board, { names } = tools(c), wanted = copperNets(x), idOf = (net: number) => `Netz ${c.name(net)}`; if (!board.zones.some(z => z.polys.length) && !wanted.length) return
  const nets = new Set(board.nets.map((_, i) => i).filter(n => n > 0 && !c.gnd(n) && c.on(n).length > 1)), say = (net: number, ref: string, why: string) => open.push({ what, why, ref, id: idOf(net) })
  const given = netCurrents(board), cap = (f: Footprint): number | undefined => {
    if (isFet(c, f)) return c.data(f)?.idMax
    if (/^R/.test(prefix(f))) { const o = ohmOf(f), w = shuntWatts(f)?.w; return o && w ? Math.sqrt(w / o) : undefined }
    return (/^L$/.test(prefix(f)) ? coilOf(mpnOf(f.props))?.amps : undefined) ?? catalogLimits(f)?.amps
  }
  const door = (f: Footprint) => /^(J|P|CN|X[A-Z]?|BT|TB)$/.test(prefix(f))
  interface Row { net: number; ends: End[]; /** parallele Teile gleicher Art speisen gemeinsam ein, sie versorgen sich nicht gegenseitig */ src: End[]; loads: End[]; neck: Neck; carry: number; amps?: number; /** voller Nennstrom des schwächeren Endes */ full?: number; from?: string; sign: string; fill: boolean; /** Leistungsteile, die in der Rechnung fehlen */ minor: Footprint[]; /** Fläche oder eingetragener Strom: Hier wird eine Antwort erwartet */ must: boolean; /** die ungünstigste Gruppe: zwischen ihr und der Gegenseite liegt der Engpass */ near: { a: End[]; b: End[] }; /** abwechselnd leitende Hälften: Erwärmung (K) beim Strom i, wenn jede ihn für sich führt */ both?: (i: number) => number }
  /** Transistoren gleicher Art, die nicht an denselben Netzen hängen, leiten abwechselnd (Brücke, Gegentakt): Jede Gruppe muss den ganzen Strom allein führen */
  const turns = (l: End[]): End[][] => { const by = new Map<string, End[]>(), rest = l.filter(e => !isFet(c, e.f)); for (const e of l) if (!rest.includes(e)) { const k = `${e.f.value}|${[...new Set(e.f.pads.filter(p => !/^G\d?$|GATE/i.test(p.pin ?? '')).map(p => p.net))].sort((a, b) => a - b).join()}`; (by.get(k) ?? by.set(k, []).get(k)!).push(e) }
    return by.size < 2 ? [l] : [...by.values()].map(g => [...g, ...rest]) }
  const rows: Row[] = [], cand: Omit<Row, 'neck' | 'carry' | 'near'>[] = [], lost: typeof cand = [], blank: Row[] = []
  const paths = loadPaths(board, nets)
  for (const net of nets) {
    const path = paths.get(net) // fehlt, wenn an diesem Netz nur Lastanschlüsse hängen: Dann zählen alle
    const by = new Map<Footprint, Pad[]>(); for (const f of c.parts) for (const p of f.pads) if (p.net === net && isPin(p) && (!path || path.pads.has(`${f.ref}.${p.num}`))) (by.get(f) ?? by.set(f, []).get(f)!).push(p)
    // Nebenverbraucher, die nachweislich höchstens ein Zehntel des stärksten Teils führen (Dämpfungsglied, kleiner Baustein), bestimmen die Engstelle nicht: Ihr dünner Abzweig ist gewollt. Eine Freilaufdiode führt trotz kleinem Nennstrom den vollen Strom und bleibt dabei
    const draw = new Map([...by].map(([f, l]) => [f, l.reduce((q, p) => q + drawAmps(board, f, c.roles(f), p), 0)])), top = Math.min(given.get(net)?.current ?? Infinity, Math.max(0, ...[...draw].map(([f, a]) => Number.isFinite(a) ? a : PAD_AMPS * by.get(f)!.reduce((q, p) => q + p.size.x * p.size.y, 0)))), aside = (f: Footprint, a: number) => a < SIDE * top && !(prefix(f) === 'D' && a >= 1); if ([...draw].filter(([f, a]) => !aside(f, a)).length > 1) for (const [f, a] of draw) if (aside(f, a)) by.delete(f)
    // Sitzen die Anschlüsse in einer Kupferfläche des Netzes? Wer eine Fläche gießt, will Strom führen. Eine reine Leiterbahn misst die Breitenprüfung am
    // eingetragenen Strom; hier zählt sie nur, wenn ein gleich bestücktes Netz an derselben Stelle eine Fläche hat
    const fills = board.zones.filter(z => z.net === net), inFill = (p: Pad) => fills.some(z => (p.type === 'thru' || p.layers.includes(z.layer)) && z.polys.some(q => pointInPoly(p.at.x, p.at.y, q)))
    const ends = [...by].map(([f, pads]) => ({ f, pads, area: pads.reduce((s, p) => s + p.size.x * p.size.y, 0) })).sort((p, q) => +door(q.f) - +door(p.f) || q.area - p.area), power = ends.filter(e => LOADED.test(prefix(e.f)) || /^R/.test(prefix(e.f)) && (ohmOf(e.f) ?? 9) < 1), big = ends.filter(e => e.area >= BIG_PAD)
    // Zwei große Anschlüsse bestimmen den Weg. Sonst zählen an Flächen und Netzen mit eingetragenem Strom auch kleine: Reglerbausteine und Spulen haben oft unter 3 mm²
    const must = wanted.find(q => q.net === net), kinds = new Set(big.map(e => `${prefix(e.f)}|${e.f.value}`)), use = big.length > 1 ? power.filter(e => big.includes(e) || kinds.has(`${prefix(e.f)}|${e.f.value}`)).concat(big.filter(e => !power.includes(e))) : must ? power.slice(0, MOST) : []; if (use.length < 2) { if (must) say(net, must.ref, `in ${c.name(net)} nur ein Anschluss erkannt, der Strom führt`); continue }
    const fill = use.filter(e => e.pads.some(inFill)).length > 1
    // Vergleichsstrom: Eingabe, sonst das schwächere Ende. Beide Enden müssen bekannt sein, und eine Klemme allein sagt nichts über den Strom der Schaltung
    const own = given.get(net)?.current, groups = new Map<string, End[]>(); for (const e of use) { const k = `${prefix(e.f)}|${e.f.value}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(e) }
    const caps = [...groups.values()].map(g => ({ g, i: cap(g[0].f) })).flatMap(q => q.i ? [{ e: q.g, i: q.i * (door(q.g[0].f) || isFet(c, q.g[0].f) ? 1 : q.g.length) }] : []), inside = caps.some(q => !door(q.e[0].f)), low = caps.sort((p, q) => p.i - q.i)[0]
    const amps = own ?? (groups.size === caps.length && inside && caps.length > 1 ? low.i * SHARE : undefined), from = own ? `eingetragen sind ${de(own, 1)} A` : amps ? `${names(low.e.map(e => e.f))} (${low.e[0].f.value}) ist für ${de(low.i, 1)} A gebaut` : undefined
    const lead = [...groups.values()].find(g => g.includes(use[0]))!, src = groups.size > 1 ? lead : [use[0]], loads = use.filter(e => !src.includes(e))
    cand.push({ net, must: !!must, ends: [...src, ...loads], src, loads, minor: power.filter(e => !use.includes(e)).map(e => e.f), amps, ...(own ? {} : amps ? { full: low.i } : {}), from, sign: [...groups].map(([k, g]) => `${k}×${g.length}`).sort().join(), fill })
  }
  for (const q of cand) {
    const peers = cand.filter(o => o !== q && o.sign === q.sign); if (!q.fill && !peers.some(o => o.fill) && !q.must) continue
    const ways = turns(q.src).flatMap(a => turns(q.loads).map(b => ({ a, b, neck: neckOf(board, q.net, a, b) }))), bad = ways.some(w => !w.neck || !(w.neck.r > 0)), low = ways.reduce((s, w) => Math.min(w.neck?.carry ?? 0, w.neck?.via ?? Infinity) < Math.min(s.neck?.carry ?? 0, s.neck?.via ?? Infinity) ? w : s)
    if (bad || !low.neck) { lost.push(q); continue }
    // Zu jeder Hälfte ihr ungünstigster Weg; die Seite mit den abwechselnd leitenden Teilen gibt die Hälften vor
    const side = turns(q.src).length > 1 ? 'a' : 'b', key = (w: (typeof ways)[number]) => w[side].map(e => e.f.ref).join(), other = ways.filter(w => key(w) !== key(low) && w.neck).sort((p, o) => p.neck!.carry - o.neck!.carry)[0]?.neck, main = low.neck
    rows.push({ ...q, near: low, neck: main, carry: main.carry, ...(other ? { both: (i: number) => riseBoth(main, other, i, foil(board, main.layer)) } : {}) })
  }
  let narrow: Set<string> | undefined
  const most = (q: Row) => Math.min(q.carry, q.neck.via ?? Infinity)
  for (const q of rows) {
    const twins = rows.filter(o => o !== q && o.sign === q.sign && o.fill), twin = [...twins].sort((a, b) => most(a) - most(b))[(twins.length - 1) >> 1] as Row | undefined, slim = twins.map(o => o.neck.w).sort((a, b) => a - b)[(twins.length - 1) >> 1], odd = !!twin && (most(q) < SIBLING * most(twin) || q.neck.w < THIN * slim && most(q) < most(twin) / 2), weak = (q.fill || odd || given.has(q.net)) && q.amps !== undefined && (q.full ? riseOf(q.neck, q.amps) > GUESS_DT : q.carry < q.amps)
    if (!weak && !odd) {
      if (q.amps === undefined) { blank.push(q); continue }
      // Wie sich der Strom auf mehrere Abnehmer verteilt, sagt die Platine nicht: Sicher ist es erst, wenn jeder allein alles führen dürfte
      const need = q.full ?? q.amps, single = q.ends.length < 3 || q.carry < need ? q.carry : Math.min(q.carry, ...q.src.flatMap(a => q.loads.map(b => neckOf(board, q.net, [a], [b])?.carry ?? 0))), s = { ref: q.ends[0].f.ref, id: idOf(q.net) }, n = c.name(q.net)
      prove(s, [[q.carry >= need, `${n} trägt etwa ${amp(q.carry)}, ${q.from}`], [!q.neck.via || q.neck.via >= need, `Durchkontaktierungen in ${n} tragen zusammen nur etwa ${amp(q.neck.via ?? 0)}, ${q.from}`], [single >= need, `${n} trägt bei gleicher Verteilung ${amp(q.carry)}, führt ein Teil allein den ganzen Strom nur ${amp(single)}; ${q.from}`], [!q.both || q.both(need) <= NECK_DT, `${n} trägt ${amp(q.carry)} je Hälfte; führen beide abwechselnd leitenden Hälften je ${amp(need)}, heizen sie dieselbe Fläche zusammen um bis zu ${de(q.both?.(need) ?? 0, 0)} K`], [!q.minor.length, `Anteil von ${names(q.minor.slice(0, 3))} am Strom in ${n} nicht bekannt`]]); continue
    }
    // Reine Leiterbahn, die schon die Breitenprüfung am selben Strom meldet: ein Befund genügt
    if (!q.fill && !odd && (narrow ??= new Set(trackLoads(board).filter(n => n.level === 'weak').map(n => n.name))).has(c.name(q.net))) { hit(idOf(q.net)); continue }
    const between = `${names(q.near.a.slice(0, 4).map(e => e.f))} und ${names(q.near.b.slice(0, 4).map(e => e.f))}`, same = odd && twin ? ` Das gleich bestückte Netz ${c.name(twin.net)} hat an seiner engsten Stelle ${de(twin.neck.w, 1)} mm.` : '', rise = riseOf(q.neck, q.amps ?? 0)
    if (q.amps === undefined) blank.push(q); else hit(idOf(q.net))
    add(weak ? 'warn' : 'info', 'bottleneck', `${c.name(q.net)}: zwischen ${between} nur ${wide(q.neck)} Kupfer, trägt etwa ${amp(q.carry)}`, `${q.fill ? 'Beide Seiten sitzen in Kupferflächen, dazwischen' : 'Dazwischen'} liegt bei x ${de(q.neck.at.x, 1)}, y ${de(q.neck.at.y, 1)} ein Engpass mit wirksam ${wide(q.neck)} Breite und ${de(q.neck.r * 1e3, 2)} mΩ. Mehr als ${amp(q.carry)} machen ihn über ${NECK_DT} K wärmer als seine Umgebung.${weak ? ` Zum Vergleich: ${q.from}${rise < 500 ? `; bei ${amp(q.amps!)} wären es rund ${de(rise, 0)} K` : `; bei ${amp(q.amps!)} brennt er durch`}${q.both && rise < 500 && q.both(q.amps!) > 1.1 * rise ? `. Dabei ist nur eine der beiden abwechselnd leitenden Hälften gerechnet: Führt jede für sich ${amp(q.amps!)}, heizen sie dieselbe Fläche zusammen um bis zu ${de(q.both(q.amps!), 0)} K` : ''}.` : ''}${same} Gerechnet mit ${copperNote(board, q.net)}; wird dickeres Kupfer bestellt, gehört es in den Lagenaufbau. Fläche dort verbreitern oder mit Durchkontaktierungen auf einer zweiten Lage überbrücken.`, `Stromfeld im Kupfer der Platine gerechnet, Weg in Abschnitte geteilt; Kühlung über die Oberfläche nach IPC-2221, dazu Wärmeleitung zu den Nachbarabschnitten; ${NECK_DT} K Richtwert${q.from && weak && !given.has(q.net) ? `; Nennstrom des schwächeren Endes, davon ${100 * SHARE} %` : ''}${weak && q.both ? '; zweite Hälfte: Summe beider Erwärmungen als obere Grenze, Wärmeübergang 20 W/m²K (Richtwert)' : ''}`, [...new Set([...q.near.a.slice(0, 3), ...q.near.b.slice(0, 3)].map(e => e.f.ref))], q.neck.at)
  }
  // Gerechnet, aber ohne Vergleich: Der Nutzer kennt den Strom, die Platine nennt ihn nicht
  if (blank.length) { const l = blank.sort((p, q) => most(p) - most(q)), why = `Strom nicht bekannt: ${l.slice(0, NAMED).map(q => `${c.name(q.net)} trägt etwa ${amp(most(q))} (${q.neck.via && q.neck.via < q.carry ? 'Durchkontaktierungen' : `${wide(q.neck)} bei x ${de(q.neck.at.x, 1)}, y ${de(q.neck.at.y, 1)}`})`).join(', ')}${l.length > NAMED ? `, ${l.length - NAMED} weitere Netze ab ${amp(most(l[NAMED]))}` : ''}`; for (const q of l) for (const e of q.ends.slice(0, 2)) say(q.net, e.f.ref, why) }
  for (const q of lost) say(q.net, q.ends[0].f.ref, `Stromfeld in ${c.name(q.net)} nicht gerechnet, das Kupfer hängt nicht zusammen`)
})

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const NECK_INFO: Record<string, [checked: string, limit: string]> = {
  bottleneck: ['Engste Stelle zwischen Leistungsteilen, mit dem Stromfeld gerechnet und in Abschnitte geteilt, dazu die Durchkontaktierungen; Masse ist nicht dabei', `höchstens ${NECK_DT} K wärmer als die Umgebung, beim eingetragenen Strom; bei ${100 * SHARE} % des kleineren Nennstroms Warnung erst ab ${GUESS_DT} K (Richtwerte); Hinweis, wenn gleich bestückte Netze viermal so viel tragen; ohne beides bleibt der Punkt mit dem gerechneten Strom offen`]
}
