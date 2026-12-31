// Engstelle zwischen Leistungsteilen ohne eingetragenen Strom: Beide Teile sitzen in breitem Kupfer, dazwischen bleibt nur ein schmaler Steg. Gerechnet wird
// das Stromfeld im echten Kupfer. Ein kurzer Steg kühlt über seine Enden (Kohlrausch: ΔT = U² / 8ρk, unabhängig von seiner Form), ein langer über seine Oberfläche
// (IPC-2221, wie die Breitenprüfung). Beide Wege wirken zugleich, darum gilt der größere Strom. Verglichen wird mit der Eingabe, sonst mit den Nennströmen der
// Teile an beiden Enden; fehlt beides, bleibt der Punkt mit dem gerechneten Strom offen. Masse ist ausgenommen: Dort fließt der Strom über viele Wege.
import { isPin, type Board, type Footprint, type Pad, type Vec2 } from '../model'
import { padOutline, pointInPoly } from '../geom'
import { catalogLimits } from '../parts/catalog'
import { shuntWatts } from '../parts/stageParts'
import { ohmOf } from '../parts/resolve'
import { coilOf } from '../export/partNumber'
import { ipc2221Current } from '../checks'
import { isInner } from '../edit/layers'
import { isFet, prefix } from '../review/derating'
import { judged } from '../review/outcome'
import { mpnOf } from '../export/jlc'
import { de, tools, type ValueCtx } from '../review/valueRules'
import { copperKey } from '../quality/kelvin'
import { netCurrents } from './ampacity'
import { foil } from './barrel'
import { ipc2221Rise } from './flow'
import { loadPaths } from './loadPath'
import { simulateCurrent } from './solver'

/** Zusätzliche Erwärmung des Stegs gegenüber dem Kupfer an seinen Enden, bis zu der er als tragfähig gilt (K, Richtwert) */
export const NECK_DT = 20
/** 8·ρ·k von Kupfer bei 40 °C (V²/K): ρ = 1,85·10⁻⁸ Ω·m, k = 390 W/(m·K). */
const KOHL = 8 * 1.85e-8 * 390
/** Der Steg muss den Vergleichsstrom nur zu diesem Teil tragen: Nennströme von Klemmen und Transistoren sind Höchstwerte (Richtwert) */
const SHARE = 0.7
/** Trägt der Steg gegenüber den Geschwisternetzen weniger als diesen Teil, ist er ungleich */
const SIBLING = 0.25
/** Kleinste Lötfläche eines Leistungsteils am Netz (mm²) */
const BIG_PAD = 3

/** w: wirksame Breite (mm) des Stegs, t: Kupferdicke (mm) aller Lagen, die dort Strom führen, r: Widerstand (Ω) */
interface Neck { w: number; t: number; outer: boolean; at: Vec2; r: number; layer: string }
const carryOf = (n: Neck, dT: number) => Math.max(Math.sqrt(dT * KOHL) / n.r, ipc2221Current(n.w, n.t, dT, n.outer)), riseOf = (n: Neck, i: number) => Math.min((i * n.r) ** 2 / KOHL, ipc2221Rise(i, n.w, n.t, n.outer))
/** Gerechnete Engstellen der letzten Platinen, nach der Kennung des Kupfers */
const kept = new Map<string, Neck | null>(), KEEP = 128
interface End { f: Footprint; pads: Pad[]; area: number }

/** Schmalste Stelle zwischen src und den übrigen Teilen: Breite, Lage, Widerstand des Stegs (Ω, auf den ganzen Strom bezogen) */
function neckOf(board: Board, net: number, src: End, loads: End[]): Neck | undefined {
  const key = `${copperKey(board, net)}|${src.f.ref}|${loads.map(l => l.f.ref)}`, had = kept.get(key); if (had !== undefined) return had ?? undefined
  const got = solve(); if (kept.size >= KEEP) kept.delete(kept.keys().next().value!); kept.set(key, got ?? null); return got
  function solve(): Neck | undefined {
    let r; try {
      r = simulateCurrent(board, board.nets[net], [...src.pads.map(p => ({ ref: src.f.ref, pad: p.num, role: 'source' as const, current: 0 })), ...loads.flatMap(l => l.pads.map(p => ({ ref: l.f.ref, pad: p.num, role: 'load' as const, current: 1 / loads.length / l.pads.length })))], { maxCells: 12000, copperTemp: 40, gridCheck: false })
    } catch { return undefined }
    if (!r.loads.every(l => l.connected)) return undefined // Lücke im Kupfer: Das meldet die Prüfung auf offene Verbindungen
    // Unter und dicht an den Anschlüssen drängt sich der Strom immer: Dort bestimmt das Pad die Breite, nicht die Verlegung
    const { nx, ny, dx, ox, oy } = r, cu = r.layers.map(l => foil(board, l.layer)), under = new Uint8Array(nx * ny), sheet = new Float64Array(nx * ny)
    for (const l of [src, ...loads]) for (const p of l.pads) { const o = padOutline(p, 0), x0 = Math.min(...o.map(q => q.x)) - dx, x1 = Math.max(...o.map(q => q.x)) + dx, y0 = Math.min(...o.map(q => q.y)) - dx, y1 = Math.max(...o.map(q => q.y)) + dx; for (let j = Math.max(0, Math.floor((y0 - oy) / dx)); j <= Math.min(ny - 1, Math.floor((y1 - oy) / dx)); j++) for (let i = Math.max(0, Math.floor((x0 - ox) / dx)); i <= Math.min(nx - 1, Math.floor((x1 - ox) / dx)); i++) under[j * nx + i] = 1 }
    let top = -1
    for (let k = 0; k < sheet.length; k++) { if (under[k]) continue; r.layers.forEach((l, m) => { if (l.j[k] > 0) sheet[k] += l.j[k] * cu[m] }); if (sheet[k] > 0 && (top < 0 || sheet[k] > sheet[top])) top = k }
    if (top < 0) return undefined
    const seen = new Set([top]), queue = [top]; let ohm = 0
    for (const k of queue) { ohm += r.heat[k]; for (const d of [1, -1, nx, -nx, nx + 1, nx - 1, 1 - nx, -nx - 1]) { const z = k + d; if (z >= 0 && z < sheet.length && !seen.has(z) && !under[z] && sheet[z] > sheet[top] / 2) { seen.add(z); queue.push(z) } } }
    const most = r.layers.reduce((a, l, m) => l.j[top] * cu[m] > r.layers[a].j[top] * cu[a] ? m : a, 0)
    // An Ecken drängt sich der Strom; die Breite des Stegs zeigt der mittlere Strombelag über seine Fläche
    const mid = [...seen].map(k => sheet[k]).sort((p, q) => p - q)[seen.size >> 1], t = r.layers.reduce((s, l, m) => s + (l.j[top] * cu[m] > 0.05 * sheet[top] ? cu[m] : 0), 0)
    return { w: 1 / mid, t, outer: !isInner(r.layers[most].layer), at: { x: ox + (top % nx + 0.5) * dx, y: oy + (Math.floor(top / nx) + 0.5) * dx }, r: ohm, layer: r.layers[most].layer }
  }
}

const what = 'Engstellen zwischen Leistungsteilen', amp = (i: number) => `${de(i, i < 10 ? 1 : 0)} A`, wide = (n: Neck) => `${de(n.w, n.w < 1 ? 2 : 1)} mm`
/** So viele Netze nennt der offene Punkt, die schwächsten zuerst */
const NAMED = 5
/** Trägt die engste Stelle mehr, ist sie ohne eingetragenen Strom kein Engpass: So viel führt auf Platinen kaum ein Netz (A, Richtwert) */
const AMPLE = 100
export const bottleneck = judged(what, () => [], x => {
  const { limits: c, add, open } = x, board: Board = c.board, { names } = tools(c), fine: string[] = []; if (!board.zones.some(z => z.polys.length)) return fine
  const nets = new Set(board.nets.map((_, i) => i).filter(n => n > 0 && !c.gnd(n) && c.on(n).length > 1))
  const given = netCurrents(board), cap = (f: Footprint): number | undefined => {
    if (isFet(c, f)) return c.data(f)?.idMax
    if (/^R/.test(prefix(f))) { const o = ohmOf(f), w = shuntWatts(f)?.w; return o && w ? Math.sqrt(w / o) : undefined }
    return (/^L$/.test(prefix(f)) ? coilOf(mpnOf(f.props))?.amps : undefined) ?? catalogLimits(f)?.amps
  }
  const door = (f: Footprint) => /^(J|P|CN|X[A-Z]?|BT|TB)$/.test(prefix(f))
  interface Row { net: number; ends: End[]; neck: Neck; carry: number; amps?: number; from?: string; sign: string; fill: boolean }
  const rows: Row[] = [], cand: { net: number; ends: End[]; sign: string; amps?: number; from?: string; fill: boolean }[] = [], lost: typeof cand = [], blank: Row[] = []
  const paths = loadPaths(board, nets)
  for (const net of nets) {
    const path = paths.get(net) // fehlt, wenn an diesem Netz nur Lastanschlüsse hängen: Dann zählen alle
    const by = new Map<Footprint, Pad[]>(); for (const f of c.parts) for (const p of f.pads) if (p.net === net && isPin(p) && (!path || path.pads.has(`${f.ref}.${p.num}`))) (by.get(f) ?? by.set(f, []).get(f)!).push(p)
    // Sitzen die Anschlüsse in einer Kupferfläche des Netzes? Wer eine Fläche gießt, will Strom führen. Eine reine Leiterbahn misst die Breitenprüfung am
    // eingetragenen Strom; hier zählt sie nur, wenn ein gleich bestücktes Netz an derselben Stelle eine Fläche hat
    const fills = board.zones.filter(z => z.net === net), inFill = (p: Pad) => fills.some(z => (p.type === 'thru' || p.layers.includes(z.layer)) && z.polys.some(q => pointInPoly(p.at.x, p.at.y, q)))
    const ends = [...by].map(([f, pads]) => ({ f, pads, area: pads.reduce((s, p) => s + p.size.x * p.size.y, 0) })).filter(e => e.area >= BIG_PAD).sort((p, q) => +door(q.f) - +door(p.f) || q.area - p.area); if (ends.length < 2) continue
    const fill = ends.filter(e => e.pads.some(inFill)).length > 1
    // Vergleichsstrom: Eingabe, sonst das schwächere Ende. Beide Enden müssen bekannt sein, und eine Klemme allein sagt nichts über den Strom der Schaltung
    const own = given.get(net)?.current, groups = new Map<string, End[]>(); for (const e of ends) { const k = `${prefix(e.f)}|${e.f.value}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(e) }
    const caps = [...groups.values()].map(g => ({ g, i: cap(g[0].f) })).flatMap(q => q.i ? [{ e: q.g, i: q.i * (door(q.g[0].f) || isFet(c, q.g[0].f) ? 1 : q.g.length) }] : []), inside = caps.some(q => !door(q.e[0].f)), low = caps.sort((p, q) => p.i - q.i)[0]
    const amps = own ?? (groups.size === caps.length && inside && caps.length > 1 ? low.i * SHARE : undefined), from = own ? `eingetragen sind ${de(own, 1)} A` : amps ? `${names(low.e.map(e => e.f))} (${low.e[0].f.value}) ist für ${de(low.i, 1)} A gebaut` : undefined
    cand.push({ net, ends, amps, from, sign: [...groups].map(([k, g]) => `${k}×${g.length}`).sort().join(), fill })
  }
  for (const q of cand) {
    const peers = cand.filter(o => o !== q && o.sign === q.sign); if (!q.fill && !peers.some(o => o.fill)) continue
    const neck = neckOf(board, q.net, q.ends[0], q.ends.slice(1)); if (neck && neck.r > 0) rows.push({ ...q, neck, carry: carryOf(neck, NECK_DT) }); else if (q.fill) lost.push(q)
  }
  for (const q of rows) {
    const twins = rows.filter(o => o !== q && o.sign === q.sign && o.fill), twin = twins.length ? twins.reduce((s, o) => o.carry < s.carry ? o : s) : undefined, odd = !!twin && q.carry < SIBLING * twin.carry && q.neck.w < twin.neck.w / 2, weak = (q.fill || odd) && q.amps !== undefined && q.carry < q.amps
    if (!weak && !odd) { if (q.amps !== undefined) fine.push(...q.ends.map(e => e.f.ref)); else if (q.fill && q.carry < AMPLE) blank.push(q); else if (q.fill) fine.push(...q.ends.map(e => e.f.ref)); continue }
    const between = `${q.ends[0].f.ref} und ${names(q.ends.slice(1, 5).map(e => e.f))}`, same = odd && twin ? ` Das gleich bestückte Netz ${c.name(twin.net)} hat an seiner engsten Stelle ${de(twin.neck.w, 1)} mm.` : '', rise = riseOf(q.neck, q.amps ?? 0)
    if (q.amps === undefined && q.fill && q.carry < AMPLE) blank.push(q)
    add(weak ? 'warn' : 'info', 'bottleneck', `${c.name(q.net)}: zwischen ${between} nur ${wide(q.neck)} Kupfer, trägt etwa ${amp(q.carry)}`, `${q.fill ? 'Beide Seiten sitzen in Kupferflächen, dazwischen' : 'Dazwischen'} liegt bei x ${de(q.neck.at.x, 1)}, y ${de(q.neck.at.y, 1)} ein Engpass mit wirksam ${wide(q.neck)} Breite und ${de(q.neck.r * 1e3, 2)} mΩ. Mehr als ${amp(q.carry)} machen ihn über ${NECK_DT} K wärmer als seine Umgebung.${weak ? ` Zum Vergleich: ${q.from}${rise < 500 ? `; bei ${amp(q.amps!)} wären es rund ${de(rise, 0)} K` : `; bei ${amp(q.amps!)} brennt er durch`}.` : ''}${same} Fläche dort verbreitern oder mit Durchkontaktierungen auf einer zweiten Lage überbrücken.`, `Stromfeld im Kupfer der Platine gerechnet; Erwärmung aus Kohlrausch (Kühlung über die Enden) und IPC-2221 (über die Oberfläche), der günstigere Weg zählt; ${NECK_DT} K Richtwert${q.from && weak && !given.has(q.net) ? `; Nennstrom des schwächeren Endes, davon ${100 * SHARE} %` : ''}`, [...q.ends.slice(0, 5).map(e => e.f.ref)], q.neck.at)
  }
  // Gerechnet, aber ohne Vergleich: Der Nutzer kennt den Strom, die Platine nennt ihn nicht
  if (blank.length) { const l = blank.sort((p, q) => p.carry - q.carry), say = l.slice(0, NAMED).map(q => `${c.name(q.net)} trägt etwa ${amp(q.carry)} (${wide(q.neck)} bei x ${de(q.neck.at.x, 1)}, y ${de(q.neck.at.y, 1)})`).join(', '); for (const ref of new Set(l.flatMap(q => q.ends.slice(0, 2).map(e => e.f.ref)))) open.push({ what, why: `Strom nicht bekannt: ${say}${l.length > NAMED ? ` und ${l.length - NAMED} weitere Netze mit mehr` : ''}`, ref }) }
  for (const q of lost) open.push({ what, why: `Stromfeld in ${c.name(q.net)} nicht gerechnet, das Kupfer hängt nicht zusammen`, ref: q.ends[0].f.ref })
  return fine
})

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const NECK_INFO: Record<string, [checked: string, limit: string]> = {
  bottleneck: ['Engste Stelle zwischen Leistungsteilen in Kupferflächen, mit dem Stromfeld gerechnet; Masse ist nicht dabei', `höchstens ${NECK_DT} K wärmer als die Umgebung, beim eingetragenen Strom oder ${100 * SHARE} % des kleineren Nennstroms (Richtwert); Hinweis, wenn gleiche Netze viermal so viel tragen; ohne beides bleibt der Punkt unter ${AMPLE} A offen`]
}
