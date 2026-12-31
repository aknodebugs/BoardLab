// Kurze Engstellen einer Versorgung: Die Sollbreite nach IPC-2221 gilt für lange Bahnen. Ein kurzes schmales Stück zwischen
// breitem Kupfer gibt seine Wärme an die Enden ab. Gerechnet wird nur diese Wärmeleitung im Kupfer, ohne Kühlung durch Luft und
// Träger, und in jedem Stück mit dem vollen Strom des Netzes (auch in Abzweigen, die weniger führen) – beides rechnet zu warm:
//   Wärme je Stück q = I² · ρ · l / (w · t), Leitwert G = k · w · t / l, je zur Hälfte an seinen Enden; Knoten am breiten
//   Kupfer (Bahn oder Fläche ringsum) bleiben kalt, die übrigen folgen aus der Wärmebilanz; in der Mitte eines Stücks kommen q / (8 · G) dazu
import type { Board, Track, Vec2 } from '../../model'
import { arcPoints, distToSegment, padOutline, pointInPoly } from '../../geom'
import { rhoCu } from '../../calc/copper'
import { ipc2221Current, ipc2221Width } from '../../checks'
import { netCurrents, planesAt, SPREAD_R } from '../../current/ampacity'
import { barrelCopper, foil } from '../../current/barrel'
import { layerDepths } from '../../stackup'
import { K_FR4_Z } from '../../thermal/solver'
import { inOwnPad, loadPaths } from '../../current/loadPath'
import { SPARE_SLACK, shareOf } from '../../current/viaShare'
import { neckSegments } from '../../drc'
import { rulesOf, viaPlatingOf, type DesignRules } from '../../rules'
import { stripWidth } from './trunk'

/** Zulässige Erwärmung (K) einer Engstelle: dieselben 10 K, aus denen die Strombreite der Netzklasse kommt */
export const PINCH_DT = 10
/** Bis hierher (K) ist eine zu schmale Bahn eine Warnung, darüber ein Fehler: Beide Rechnungen lassen einen Teil der Kühlung weg und liegen darum zu hoch (Richtwert) */
const SOFT_DT = 15
const outside = (board: Board, layer: string) => layer === board.copperLayers[0] || layer === board.copperLayers[board.copperLayers.length - 1]
const longRise = (i: number, w: number, t: number, outer: boolean) => (i / ipc2221Current(w, t, 1, outer)) ** (1 / 0.44)
/** Bis hierher (K) ist eine kurze Engstelle keine Meldung wert: die Hälfte des Zulässigen, gerechnet mit dem vollen Netzstrom (Richtwert) */
const PINCH_CALM = 5
/** Keine Meldung wert. Verlässt die Bahn einen Anschluss, der selbst nicht breiter ist, geht es dort nicht breiter: Dann zählen die vollen 10 K der kurzen Engstelle */
export const pinchCalm = (x: Pick<Thin, 'heat' | 'pin'>): boolean => !!x.heat && x.heat.dT <= (x.pin && !x.heat.alone ? PINCH_DT : PINCH_CALM)
/** Endet die Bahn in einem SMD-Anschluss ihres Netzes, der schmaler als die verlangte Breite und nicht breiter als sie selbst ist? */
const atPin = (board: Board, t: Track, need: number): boolean => board.footprints.some(f => f.pads.some(p => p.net === t.net && p.type === 'smd' && p.layers.includes(t.layer) && Math.min(p.size.x, p.size.y) < Math.min(need, t.w + 0.05) && (o => pointInPoly(t.a.x, t.a.y, o) || pointInPoly(t.b.x, t.b.y, o))(padOutline(p))))
/** Wärmeleitfähigkeit von Leiterplattenkupfer, W/(m·K) (Graebner, siehe thermal/solver.ts) */
const K_CU = 385

/** Steckt der Punkt in einer Fläche des Netzes, die ringsum reicht (mindestens 6 von 8 Richtungen auf 2 mm), nimmt sie die Wärme auf wie breites Kupfer */
const inPlane = (board: Board, net: number, layer: string, p: Vec2): boolean => planesAt(board, net, p).some(x => x.l === layer && x.part >= 0.75)
/** Bis zu diesem Radius (mm) gilt der Umkreis auf 2 mm, darüber der auf 6 mm */
const FAR_R = 3.5
/**
 * Ein Via am Ende führt die Wärme in die nächste Fläche des Netzes: Wärmewiderstand R (K/W) aus Hülse und Fläche (ln(R/r)/(2·π·λ·t), nah und
 * fern je mit dem Anteil des Umkreises, in dem dort Kupfer liegt), dazu die eigenen Verluste q (W) von Hülse und Fläche beim Strom I. undefined = kein Via oder keine Fläche
 */
function viaSink(board: Board, net: number, layer: string, p: Vec2, I: number): { g: number; q: number } | undefined {
  const v = board.vias.find(v => v.net === net && Math.hypot(v.at.x - p.x, v.at.y - p.y) <= v.d / 2); if (!v) return undefined
  const depth = layerDepths(board), z = (l: string) => depth[board.copperLayers.indexOf(l)] ?? 0, l = planesAt(board, net, v.at).filter(x => x.l !== layer).sort((a, b) => Math.abs(z(a.l) - z(layer)) - Math.abs(z(b.l) - z(layer)))[0]; if (!l) return undefined
  const A = barrelCopper(v.drill, viaPlatingOf(board).mm) * 1e-6, L = Math.abs(z(l.l) - z(layer)) / 1000, far = Math.max(1 / 16, planesAt(board, net, v.at, 6, 0).find(x => x.l === l.l)?.part ?? 0), t = foil(board, l.l) / 1000, ln = Math.log(FAR_R / (v.drill / 2)) / l.part + Math.log(SPREAD_R / FAR_R) / far, rho = rhoCu(60); if (!(A > 0)) return undefined
  return { g: 1 / (L / (K_CU * A) + ln / (2 * Math.PI * K_CU * t)), q: I * I * rho * (L / A + ln / (4 * Math.PI * t)) }
}
/**
 * Liegt die Bahn auf ganzer Länge über einer gefüllten Fläche eines anderen Netzes auf der Nachbarlage (eine des eigenen führt selbst Strom und ist warm), leitet das FR4 dazwischen ihre Wärme dorthin:
 * λ·w/h je Meter (W/(m·K)), ohne die Streuung am Rand, also zu wenig. Die Fläche selbst gilt als kalt: Eine kurze Engstelle setzt einige zehn Milliwatt um
 */
function intoPlane(board: Board, t: Track, w: number): number {
  const L = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), i = board.copperLayers.indexOf(t.layer); if (t.m || L < 1e-6 || i < 0) return 0
  const depth = layerDepths(board), ux = (t.b.x - t.a.x) / L, uy = (t.b.y - t.a.y) / L, n = Math.max(2, Math.ceil(L / 0.4)), spots = Array.from({ length: n + 1 }, (_, k) => k / n * L).flatMap(s => [-w / 2, 0, w / 2].map(d => ({ x: t.a.x + ux * s - uy * d, y: t.a.y + uy * s + ux * d })))
  return [i - 1, i + 1].reduce((sum, k) => {
    const l = board.copperLayers[k]; if (!l) return sum
    const fills = board.zones.filter(z => z.layer === l && z.filled && z.net > 0 && z.net !== t.net), in1 = (p: Vec2) => fills.some(z => z.polys.some((q, j) => pointInPoly(p.x, p.y, q) && !z.holes?.[j]?.some(h => pointInPoly(p.x, p.y, h))))
    const h = Math.abs(depth[k] - depth[i]) - (foil(board, l) + foil(board, t.layer)) / 2; return h > 0.03 && spots.every(in1) ? sum + K_FR4_Z * w / h : sum
  }, 0)
}
/**
 * Erwärmung je zusammenhängender Engstelle. weak: zu schmale Bahnen mit ihrer nutzbaren Breite; amps: Strom des Netzes.
 * Fehlt einer Bahn der Eintrag im Ergebnis, ist nichts gerechnet: kein Strom bekannt oder kein breites Kupfer angeschlossen.
 */
export function pinchHeat(board: Board, weak: Map<Track, number>, amps: (t: Track) => number | undefined, necks: Set<Track>, /** Originale der gekürzten Stücke in weak: kein breites Kupfer */ same: ReadonlySet<Track> = new Set()): Map<Track, { dT: number; len: number }> {
  const out = new Map<Track, { dT: number; len: number }>(), left = new Set(weak.keys())
  const near = (t: Track, p: Vec2) => distToSegment(p, t.a, t.b) <= t.w / 2, touch = (s: Track, t: Track) => s.net === t.net && s.layer === t.layer && (near(s, t.a) || near(s, t.b) || near(t, s.a) || near(t, s.b))
  for (const first of weak.keys()) {
    if (!left.delete(first)) continue
    const part = [first]; for (const t of part) for (const s of left) if (touch(s, t)) { left.delete(s); part.push(s) }
    if (part.some(t => !amps(t))) continue
    const h = foil(board, first.layer) / 1000, rho = rhoCu(60)
    // Knoten: Enden der Stücke und Stellen, an denen ein anderes Stück einmündet
    const nodes: Vec2[] = [], node = (p: Vec2) => { let i = nodes.findIndex(q => Math.hypot(q.x - p.x, q.y - p.y) < 0.02); if (i < 0) i = nodes.push(p) - 1; return i }
    const edges: { a: number; b: number; g: number; q: number }[] = [], down = new Map<number, number>(); let len = 0
    for (const t of part) {
      const L = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y); if (L < 1e-6) continue
      // ein Bogen ist länger als seine Sehne und wird entsprechend wärmer
      const bow = t.m ? arcPoints(t.a, t.m, t.b, 0.05).reduce((s, p, i, q) => i ? s + Math.hypot(p.x - q[i - 1].x, p.y - q[i - 1].y) : 0, 0) / L : 1; len += L * bow
      const at = (p: Vec2) => Math.max(0, Math.min(1, ((p.x - t.a.x) * (t.b.x - t.a.x) + (p.y - t.a.y) * (t.b.y - t.a.y)) / L / L)), cuts = [t.a, t.b, ...part.flatMap(s => s === t ? [] : [s.a, s.b].filter(p => near(t, p)))].map(p => ({ p, f: at(p) })).sort((p, q) => p.f - q.f)
      const A = weak.get(t)! / 1000 * h, I = amps(t)!, out1 = intoPlane(board, t, weak.get(t)!)
      // Mit Wärmeabfluss nach unten fällt die Temperatur nicht mehr als Parabel ab: feiner teilen
      if (out1) for (let i = cuts.length - 1; i > 0; i--) { const f0 = cuts[i - 1].f, f1 = cuts[i].f, n = Math.ceil((f1 - f0) * L / 0.25); for (let k = n - 1; k > 0; k--) { const f = f0 + (f1 - f0) * k / n; cuts.splice(i, 0, { p: { x: t.a.x + (t.b.x - t.a.x) * f, y: t.a.y + (t.b.y - t.a.y) * f }, f }) } }
      for (let i = 1; i < cuts.length; i++) { const a = node(cuts[i - 1].p), b = node(cuts[i].p), l = (cuts[i].f - cuts[i - 1].f) * L * bow / 1000; if (a !== b) { edges.push({ a, b, g: K_CU * A / Math.max(l, 1e-6), q: I * I * rho * l / A }); if (out1) for (const n of [a, b]) down.set(n, (down.get(n) ?? 0) + out1 * l / 2) } }
    }
    // breites Kupfer: eine Bahn in Sollbreite oder eine, die in der Leistungsfläche breit genug ist (nicht der Hals am Pad)
    const others = board.tracks.filter(t => t.net === first.net && t.layer === first.layer && !weak.has(t) && !same.has(t) && !necks.has(t)), cold = nodes.map(p => others.some(t => near(t, p)) || inPlane(board, first.net, first.layer, p))
    const top = Math.max(...part.map(t => amps(t)!)), sink = nodes.map((p, i) => cold[i] ? undefined : viaSink(board, first.net, first.layer, p, top))
    if (!cold.includes(true) && !sink.some(Boolean)) continue
    const T = nodes.map(() => 0), G = nodes.map(() => 0), Q = nodes.map(() => 0); sink.forEach((s, i) => { if (s) { G[i] += s.g; Q[i] += s.q } }); for (const [i, g] of down) G[i] += g; for (const e of edges) { G[e.a] += e.g; G[e.b] += e.g; Q[e.a] += e.q / 2; Q[e.b] += e.q / 2 }
    for (let k = 0; k < 4000; k++) { let d = 0; const S = Q.slice(); for (const e of edges) { S[e.a] += e.g * T[e.b]; S[e.b] += e.g * T[e.a] } for (let i = 0; i < T.length; i++) if (!cold[i] && G[i]) { const v = S[i] / G[i]; d = Math.max(d, Math.abs(v - T[i])); T[i] = v } if (d < 1e-4) break }
    // ohne Weg zum breiten Kupfer ist nichts gerechnet
    const seen = new Set(nodes.map((_, i) => i).filter(i => cold[i] || sink[i])); for (let more = true; more;) { more = false; for (const e of edges) if (seen.has(e.a) !== seen.has(e.b)) { seen.add(e.a); seen.add(e.b); more = true } }
    if (seen.size < nodes.length) continue
    const dT = Math.max(...edges.map(e => Math.max(T[e.a], T[e.b]) + e.q / (8 * e.g)))
    for (const t of part) out.set(t, { dT, len })
  }
  return out
}

/** Dieselbe Bahn ohne das Stück in einem SMD-Pad ihres Netzes, wenn sie dort endet (keine andere Bahn führt von dort aus dem Pad); sonst die Bahn selbst */
function inPad(board: Board, t: Track): Track {
  const L = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y); let a = t.a, b = t.b
  const pads = L > 0.01 ? board.footprints.flatMap(f => f.pads.filter(p => p.net === t.net && p.type === 'smd' && p.layers.includes(t.layer) && Math.hypot(p.at.x - t.a.x, p.at.y - t.a.y) < L + 5).map(p => padOutline(p))) : []
  const alone = (p: Vec2, o: Vec2[]) => !board.tracks.some(s => s !== t && s.net === t.net && s.layer === t.layer && distToSegment(p, s.a, s.b) <= s.w / 2 && !(pointInPoly(s.a.x, s.a.y, o) && pointInPoly(s.b.x, s.b.y, o)))
  const trim = (p: Vec2, q: Vec2): Vec2 => { const o = pads.find(o => pointInPoly(p.x, p.y, o)); if (!o || !alone(p, o) || pointInPoly(q.x, q.y, o)) return p; let lo = 0, hi = 1; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (pointInPoly(p.x + (q.x - p.x) * m, p.y + (q.y - p.y) * m, o)) lo = m; else hi = m } return { x: p.x + (q.x - p.x) * lo, y: p.y + (q.y - p.y) * lo } }
  a = trim(a, b); b = trim(b, a)
  return a === t.a && b === t.b ? t : { ...t, a, b }
}

/** Dieselbe Bahn ohne die Stücke, die schon in einer breiten Bahn ihres Netzes liegen: Dort führt deren Kupfer den Strom */
function offWide(wide: Track[], t: Track): Track {
  // seitlich im breiten Stück, mindestens die halbe eigene Breite von dessen Enden weg: An den Enden läuft das Kupfer schon zusammen
  const inside = (p: Vec2, s: Track) => { const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, l = Math.hypot(dx, dy), f = l ? ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l : -1; return f >= t.w / 2 && f <= l - t.w / 2 && distToSegment(p, s.a, s.b) < s.w / 2 }
  const trim = (p: Vec2, q: Vec2): Vec2 => { const s = wide.find(s => inside(p, s)); if (!s || inside(q, s)) return p; let lo = 0, hi = 1; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (inside({ x: p.x + (q.x - p.x) * m, y: p.y + (q.y - p.y) * m }, s)) lo = m; else hi = m } return { x: p.x + (q.x - p.x) * lo, y: p.y + (q.y - p.y) * lo } }
  if (t.m) return t
  // bleibt fast nichts übrig, wäre das Stück von seinen Nachbarn getrennt: dann unverändert lassen
  const a = trim(t.a, t.b), b = trim(t.b, a); return a === t.a && b === t.b || Math.hypot(b.x - a.x, b.y - a.y) < 0.05 ? t : { ...t, a, b }
}

/** Messunsicherheit in einer Fläche (mm): Ihre Rundungen bestehen aus Sehnen, die bis zu 0,01 mm je Seite innen liegen */
const AREA_TOL = 0.02
export interface Thin { t: Track; /** nutzbare Kupferbreite und verlangte Breite, mm */ w: number; limit: number; /** gerechneter Strom (A), wenn er unter dem des Netzes liegt, und die Breite, die er braucht (mm) */ share?: { amps: number; need: number }; /** Nur zu schmal, wenn kleine Verbraucher ihren Höchststrom wirklich ziehen */ soft?: true; /** kommt aus einem schmalen Anschluss */ pin?: true; /** kurze Engstelle, deren Erwärmung unter PINCH_DT bleibt */ short: boolean; heat?: { dT: number; len: number; /** kein breites Kupfer angeschlossen: gerechnet als lange Bahn in Luft */ alone?: boolean } }
/** Bahnen, an denen das Kupfer schmaler als die Netzregel ist; Hälse am Pad ausgenommen, Leistungsflächen mitgemessen */
export function thinTracks(board: Board, /** verlangte Breite, bei Bedarf je Lage: Innen ist das Kupfer dünner und kühlt schlechter */ needs: (net: number, layer: string) => number, rules: DesignRules = rulesOf(board), /** auch Engstellen, die keine Meldung wert sind */ all = false): Thin[] {
  const need = (t: Track) => needs(t.net, t.layer), necks = neckSegments(board, rules.trackWidth, need), thin = new Map<Track, number>()
  for (const [i, t] of board.tracks.entries()) {
    const limit = need(t); if (!t.layer.endsWith('.Cu') || t.w >= limit - 1e-6 || necks.has(i) || inOwnPad(board, t)) continue
    // in einer Leistungsfläche zählt das Kupfer quer zur Bahn, nicht die Bahn allein
    const w = stripWidth(board, t, limit); if (w < limit - (w > t.w + 1e-6 ? AREA_TOL : 1e-6)) thin.set(t, w)
  }
  if (!thin.size) return []
  // Mess- und Steuerabzweige führen den Netzstrom nicht. Das gilt nur, wenn die Sollbreite aus dem Strom kommt: Eine Breite, die jemand ausdrücklich verlangt, gilt überall
  const amps = netCurrents(board, rules), top = board.copperLayers[0], nets = new Set([...thin.keys()].map(t => t.net).filter(n => { const a = amps.get(n)?.current; return !!a && needs(n, top) <= ipc2221Width(a, foil(board, top), PINCH_DT, true) + 0.11 }))
  /** Strom durch das Stück: der volle Netzstrom, oder weniger, wo ihn das Widerstandsnetz im ungünstigsten Fall belegt */
  const part = new Map<Track, number>(), soft = new Set<Track>(), I0 = (n: number) => amps.get(n)?.current
  if (nets.size) {
    const paths = loadPaths(board, nets), at = new Map(board.tracks.map((t, i) => [t, i])), cap = (t: Track) => ipc2221Current(thin.get(t)!, foil(board, t.layer), PINCH_DT, outside(board, t.layer)), beside = new Set<Track>()
    // Ein Seitenzweig führt höchstens, was die kleinen Teile dahinter zusammen aufnehmen: Reicht die Bahn dafür, ist sie breit genug (wie in ampacity.ts)
    for (const t of [...thin.keys()]) { const p = paths.get(t.net), i = at.get(t)!; if (!p || p.tracks.has(i)) continue; const a = Math.min(I0(t.net)!, p.side.get(i) ?? 0); if (a <= cap(t)) thin.delete(t); else { beside.add(t); part.set(t, a); soft.add(t) } }
    // Liegt breites Kupfer daneben, das dieselben Anschlüsse verbindet, muss der Strom nicht durch das dünne Stück
    for (const n of nets) {
      const l = [...thin.keys()].filter(t => t.net === n && !beside.has(t)); if (!l.length) continue
      const got = shareOf(board, n, I0(n) ?? 0, amps, viaPlatingOf(board, rules).mm), share = got?.tracks; if (!share) continue
      for (const t of l) { const s = share.get(at.get(t)!); if (got.soft.tracks.has(at.get(t)!)) soft.add(t); if (s === undefined) continue; if (s <= SPARE_SLACK) thin.delete(t); else part.set(t, Math.min(I0(n)!, s * cap(t))) }
    }
    if (!thin.size) return []
  }
  const slim = new Map([...necks].map(i => board.tracks[i]).map(t => [t, stripWidth(board, t, need(t))] as const).filter(([t, w]) => w < need(t) - 1e-6))
  // Endet das Stück in einem Pad, trägt dort der Anschluss des Bauteils mit: Gerechnet wird nur bis zum Padrand, ebenso nur bis zum Rand einer breiten Bahn
  const broad = (t: Track) => board.tracks.filter(s => s.net === t.net && s.layer === t.layer && !thin.has(s) && !slim.has(s) && s.w >= need(t) - 1e-6)
  const short = new Map([...thin.keys(), ...slim.keys()].map(t => [t, offWide(broad(t), inPad(board, t))] as const)), from = new Map([...short].map(([t, s]) => [s, t] as const)), I = (s: Track) => { const t = from.get(s) ?? s; return part.get(t) ?? I0(t.net) }, cut = (m: Map<Track, number>) => new Map([...m].map(([t, w]) => [short.get(t)!, w] as const))
  const raw = pinchHeat(board, cut(thin), I, new Set(slim.keys()), new Set(thin.keys())), heat = new Map<Track, NonNullable<Thin['heat']>>([...raw].map(([t, h]) => [from.get(t) ?? t, h] as const))
  // liegt zwischen der Engstelle und dem breiten Kupfer noch ein Hals am Pad, wird er mitgerechnet
  if ([...thin.keys()].some(t => !heat.has(t))) for (const [t, h] of pinchHeat(board, cut(new Map([...thin, ...slim])), I, new Set(), new Set(short.keys()))) { const o = from.get(t) ?? t; if (thin.has(o) && !heat.has(o)) heat.set(o, h) }
  // Beide Rechnungen sind obere Grenzen, die kleinere gilt: Wärmeleitung ins breite Kupfer ohne Luft, oder die Erwärmung einer langen Bahn in ruhender Luft (IPC-2221), die obere Grenze
  for (const [t, w] of thin) { const i = I(t); if (!i) continue; const dT = longRise(i, w, foil(board, t.layer), outside(board, t.layer)); if (dT < (heat.get(t)?.dT ?? Infinity)) heat.set(t, { dT, len: Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), alone: true }) }
  return [...thin].map(([t, w]) => ({ t, w, heat: heat.get(t), ...(atPin(board, t, need(t)) ? { pin: true as const } : {}) })).filter(x => all || !(pinchCalm(x) && x.t.w >= rules.trackWidth - 1e-6)).map(({ t, w, heat: h, pin }) => { const a = part.get(t); return { t, w, limit: need(t), ...(pin ? { pin } : {}), ...(a && a < I0(t.net)! * 0.99 ? { share: { amps: a, need: ipc2221Width(a, foil(board, t.layer), PINCH_DT, outside(board, t.layer)) } } : {}), ...(soft.has(t) ? { soft: true as const } : {}), heat: h, short: !!h && h.dT <= SOFT_DT && t.w >= rules.trackWidth - 1e-6 } })
}
