// Strom je Leiterbahn: trägt jedes Stück eines Netzes den Strom, der für das Netz angegeben ist?
//
// Der Strom kommt aus den Regeln (je Netz oder aus der Netzklasse). Gerechnet wird nach IPC-2221 für eine
// zulässige Erwärmung; angenommen wird der ungünstigste Fall: der volle Netzstrom fließt durch jedes Stück.
// Wo sich der Strom verzweigt, ist das zu streng – die genaue Verteilung zeigt der Schritt „Strom & Wärme".
//
// Vias: Ist für ein Netz die Stromverteilung gerechnet (Strom & Wärme), zählt der tatsächliche Strom je Via. Ohne sie
// ist der volle Netzstrom je Via nur der ungünstigste Fall (Abschätzung, „viaRisk"); als zu schwach (weakVias) gilt ein
// Via dann erst, wenn selbst sein Verbund (Vias desselben Netzes in VIA_GROUP mm Abstand, höchstens VIA_REACH mm um eine
// Stelle) zusammen den Netzstrom nicht trägt – das einzelne Via als Lagenwechsel einer Bahn, nicht das Via-Feld unter einer
// Fläche. Zuerst wird aber die Aufteilung im Widerstandsnetz des Kupfers gerechnet (viaShare.ts); der Verbund nach Abstand gilt nur,
// wo Speisung und Last nicht zu erkennen sind.
import { PINCH_CALM, thinTracks } from '../edit/route/pinch'
import { inOwnPad, loadPaths } from './loadPath'
import { withProps, type Board, type Vec2 } from '../model'
import { ipc2152Rise, ipc2221Current, ipc2221Limits, ipc2221Width } from '../checks'
import type { Basis } from '../calc/basis'
import { rulesOf, viaPlatingOf, type DesignRules } from '../rules'
import { neckSegments } from '../drc'
import { pointInPoly } from '../geom'
import { wild } from '../wildcard'
import { trackLen } from '../edit/lengths'
import { barrelCopper, foil as thick } from './barrel'
import { rhoCu } from '../calc/copper'
import { relieved, viaShare } from './viaShare'

/** Reserve, unter der ein Stück als „knapp" gilt (trägt weniger als 1,25 × Netzstrom). */
export const TIGHT = 1.25
/** Der Strom je Via aus dem Widerstandsnetz ist der ungünstigste Fall: Bis 10 % darüber (etwa 12 statt 10 K) ist das Via knapp, nicht zu schwach (Richtwert) */
const NET_SLACK = 1.1
/** Ab diesem Vielfachen des Tabellenwerts steht ein Via, das nur die Flächen kühlen, als Hinweis da: Eine dünnere Hülse hat dann keine Reserve mehr (Richtwert) */
const LEAN = 2
/** In diesem Abstand (mm) muss ringsum an wenigstens 3 von 8 Stellen Kupfer sein, damit eine Fläche ein Via kühlt, und in diesem Umkreis wärmen sich Vias gegenseitig (Richtwerte) */
const PLANE_R = 2, HEAT_R = 6
/** Bis zu diesem Radius (mm) zählt die Fläche als Kühlung eines Vias: kleiner als die meisten Leistungsflächen, also vorsichtig */
export const SPREAD_R = 15
/** Wärmeleitfähigkeit von Kupfer, W/(mm·K) */
const K_CU = 0.39
/** Standard-Hülsendicke in mm (JLCPCB-Mittelwert, Quelle in rules.ts); je Platine gilt viaPlatingOf(board) */
export { JLC_HOLE_PLATING as VIA_PLATING } from '../rules'
/** Abstand in mm, bis zu dem Vias eines Netzes als ein Verbund (Via-Feld) gelten */
export const VIA_GROUP = 2.5
/**
 * So weit um eine Stelle zählen Vias eines Verbunds zusammen, in mm (Richtwert). Zwischen zwei Lagen wechselt der Strom nicht
 * gleichmäßig über das ganze Feld: Mit dem Flächenwiderstand Rs beider Lagen und Vias vom Widerstand R im Abstand p klingt er
 * mit λ = p·√(R/(2·Rs)) ab – bei 35 µm Kupfer und Vias 0,3 mm (1,5 mΩ) etwa 1,2·p, bei 2,5 mm Abstand also 3 mm. Eine 30 mm
 * lange Via-Reihe trägt darum nicht das Zwölffache eines Vias, nur die Vias in der Nähe des Übergangs arbeiten mit.
 */
export const VIA_REACH = 5

/** Lagen, auf denen ein Via in einer Fläche des Netzes steckt, mit dem Anteil des Umkreises (Radius r, mindestens min von 8 Stellen), in dem dort Kupfer liegt */
export function planesAt(board: Board, net: number, p: Vec2, r = PLANE_R, min = 3): { l: string; part: number }[] {
  const has = (z: Board['zones'][number], x: number, y: number) => z.polys.some((q, k) => pointInPoly(x, y, q) && !z.holes?.[k]?.some(h => pointInPoly(x, y, h)))
  const mine = board.zones.filter(z => z.net === net && z.filled); return [...new Set(mine.map(z => z.layer))].flatMap(l => { const zs = mine.filter(z => z.layer === l), at = (x: number, y: number) => zs.some(z => has(z, x, y)); if (!at(p.x, p.y)) return []; const n = Array.from({ length: 8 }, (_, k) => k * Math.PI / 4).filter(a => at(p.x + r * Math.cos(a), p.y + r * Math.sin(a))).length; return n >= min ? [{ l, part: n / 8 }] : [] })
}

export type LoadLevel = 'ok' | 'tight' | 'weak'
export interface NetLoad {
  net: number; name: string
  current: number; from: 'net' | 'class'
  /** nötige Breite auf Außen- und Innenlagen (mm) */
  needOuter: number; needInner: number
  /** schmalstes Stück und was es trägt */
  minWidth: number; minCap: number
  /** Lage dieses Stücks: Innenlagen brauchen mehr Breite als Außenlagen */
  minLayer?: string
  level: LoadLevel
  /** Indizes in board.tracks */
  weak: number[]; tight: number[]
  weakLen: number
  /** Vias, die zu schwach sind (Indizes in board.vias): mit Stromverteilung tatsächlicher Strom > Belastbarkeit, ohne sie
   *  trägt selbst der ganze Verbund zusammen den Netzstrom nicht */
  weakVias: number[]; viaCap: number
  /** ohne Stromverteilung: Vias, die einzeln den vollen Netzstrom nicht trügen (Worst Case, nur Abschätzung) */
  viaRisk: number[]
  /** ohne Stromverteilung: was der schwächste dieser Verbünde zusammen trägt (A), wenn sich der Strom gleichmäßig aufteilt */
  viaGroupCap?: number
  /** Einschnürungen direkt am Pad (Indizes in board.tracks): zählen als knapp, nicht als zu schmal */
  necks?: number[]
  /** Stromverteilung für dieses Netz gerechnet: Via-Bewertung aus dem tatsächlichen Strom je Via */
  viaSolved: boolean
  /** Strom je Via aus dem Widerstandsnetz (viaShare.ts, ungünstigster Fall), nicht aus „Strom & Wärme" */
  viaNet?: boolean
  /** Strom je Via (Index in board.vias) dazu */
  viaAmps?: Map<number, number>
  /** weakVias sind nur zu schwach, wenn kleine Verbraucher ihren Höchststrom wirklich ziehen: Warnung, kein Hindernis */
  viaSoft?: true
  /** mit Stromverteilung: höchster Strom durch ein Via (A), welches (Index in board.vias) und was es trägt (A) */
  viaMax?: { i: number; amps: number; cap: number }
  /** Vias (Index in board.vias), die mehr als das Doppelte ihres Tabellenwerts führen und nur durch die Flächen kühl bleiben, mit Strom (A), Tabellenwert (A) und gerechneter Erwärmung (K) */
  viaLean?: { i: number; amps: number; cap: number; rise: number }[]
  at?: Vec2
  /** Das Netz hat eine Leistungsfläche (Pour.firm): Sie trägt den Strom, Leiterbahnen und Vias sind Abgriffe und werden hier
   *  nicht bewertet. Ob die Fläche reicht, prüft design/powerStage.ts (powerPaths). */
  area?: boolean
  /** Leistungsfläche (area) ohne Stromverteilung: Stücke außerhalb der Fläche und Vias, die den ganzen Netzstrom allein nicht
   *  trügen. Wie viel sie wirklich führen, ist nicht bekannt – nicht bewertet heißt nicht „in Ordnung" (Indizes wie oben). */
  open?: { tracks: number[]; vias: number[] }
  /** gerechneter Strom je Stück (Index in board.tracks); damit gelten weak, tight, minWidth und minCap für diesen Strom */
  flow?: Map<number, number>
  /** Verfahren und Grenzen des Urteils */
  basis?: Basis
}

const clean = (n: string) => n.replace(/^\//, '')
const pattern = (p: string) => wild(clean(p.trim()))

/** Angegebener Strom je Netz (Index wie board.nets). Eine Angabe am Netz geht der Netzklasse vor. */
export function netCurrents(board: Board, rules: DesignRules = rulesOf(board)): Map<number, { current: number; from: 'net' | 'class' }> {
  const out = new Map<number, { current: number; from: 'net' | 'class' }>()
  const own = new Map(Object.entries(rules.netCurrent ?? {}).map(([k, v]) => [clean(k).toLowerCase(), v]))
  const classes = rules.classes.filter(c => (c.current ?? 0) > 0).map(c => ({ c, res: c.nets.filter(n => n.trim()).map(pattern) }))
  board.nets.forEach((name, i) => {
    if (!i) return
    const n = clean(name), a = own.get(n.toLowerCase())
    if (a && a > 0) { out.set(i, { current: a, from: 'net' }); return }
    const hit = classes.find(k => k.res.some(re => re.test(n)))
    if (hit) out.set(i, { current: hit.c.current!, from: 'class' })
  })
  return out
}

const isOuter = (board: Board, layer: string) => layer === board.copperLayers[0] || layer === board.copperLayers[board.copperLayers.length - 1]

/** Was ein Via nach IPC-2221 trägt: Kupferwand um das fertige Loch als abgewickelter Streifen (Querschnitt wie im Widerstand,
 *  barrel.ts). Ohne plating: JLCPCB-Mittelwert. */
export const viaCurrent = (drill: number, dT = 10, plating = 0.018) => drill > 0 && plating > 0 ? ipc2221Current(barrelCopper(drill, plating) / plating, plating, dT, true) : 0

/** Gerechneter Strom je Via aus „Strom & Wärme": Netze (Index wie board.nets), deren Verteilung vorliegt, und Strom je Via. */
export interface ViaFlowInput { nets: Set<number>; amps: Map<number, number>
  /** gerechneter Strom je Leiterbahnstück (Index in board.tracks); fehlt er, gilt der volle Netzstrom */ tracks?: Map<number, number>
  /** Netze, deren Verteilung noch zu rechnen ist: kein Urteil statt „voller Netzstrom in jedem Stück" */ pending?: Set<number> }
/** Aus Ergebnissen der Stromverteilung (CurrentResult) die Eingabe für trackLoads bilden. */
export function viaFlowInput(board: Board, results: { net: string; vias: { kind: string; i?: number; amps: number }[] }[]): ViaFlowInput {
  const nets = new Set<number>(), amps = new Map<number, number>()
  for (const r of results) {
    const n = board.nets.indexOf(r.net); if (n <= 0) continue
    nets.add(n)
    for (const v of r.vias ?? []) if (v.kind === 'via' && v.i !== undefined) amps.set(v.i, v.amps)
  }
  return { nets, amps }
}

/** Bewertung aller Netze mit Stromangabe. dT = zulässige Erwärmung in K; flows = gerechnete Ströme je Via (optional). */
export function trackLoads(board: Board, dT = 10, rules: DesignRules = rulesOf(board), flows?: ViaFlowInput): NetLoad[] {
  withProps(board)
  const cur = netCurrents(board, rules)
  const out = new Map<number, NetLoad>()
  for (const [net, c] of cur) {
    const tOut = thick(board, board.copperLayers[0]), tIn = board.copperLayers.length > 2 ? thick(board, board.copperLayers[1]) : tOut
    out.set(net, {
      net, name: board.nets[net], current: c.current, from: c.from,
      needOuter: ipc2221Width(c.current, tOut, dT, true), needInner: ipc2221Width(c.current, tIn, dT, false),
      minWidth: Infinity, minCap: Infinity, level: 'ok', weak: [], tight: [], weakLen: 0, weakVias: [], viaCap: Infinity,
      viaRisk: [], viaSolved: !!flows?.nets.has(net)
    })
  }
  for (const p of board.pours ?? []) if (p.firm) { const n = out.get(p.net); if (n) { n.area = true; n.open = { tracks: [], vias: [] } } }
  for (const [i, n] of out) {
    if (flows?.pending?.has(i)) { n.area = true; n.open ??= { tracks: [], vias: [] } }
    if (flows?.tracks && flows.nets.has(i)) n.flow = new Map(board.tracks.flatMap((t, k) => t.net === i && flows.tracks!.has(k) ? [[k, flows.tracks!.get(k)!] as const] : []))
  }
  const worst = new Map<number, number>()
  /** dünne Bahnen neben breitem Kupfer, das dieselben Anschlüsse verbindet */
  const aside = new Map<number, Set<number>>()
  // Mess- und Steuerabzweige führen den Netzstrom nicht (loadPath.ts); mit gerechneter Verteilung zählt deren Strom
  const paths = loadPaths(board, new Set([...out.values()].filter(n => !n.flow).map(n => n.net))), idle = (net: number, i: number, k: 'tracks' | 'vias') => { const p = paths.get(net); return !!p && !p[k].has(i) }
  const firm = board.zones.filter(z => z.pour !== undefined && board.pours?.[z.pour]?.firm && out.has(z.net))
  const inFirm = (net: number, layer: string, p: Vec2) => firm.some(z => z.net === net && z.layer === layer && z.polys.some((q, i) => pointInPoly(p.x, p.y, q) && !z.holes?.[i]?.some(h => pointInPoly(p.x, p.y, h))))
  // Einschnürungen direkt am Pad (kurze schmale Stücke ab der Padmitte, wie sie Router und Editor an kleinen Pads anlegen):
  // Breiter geht es am Pad oft nicht, und auf so kurzer Strecke führt das Pad die Wärme ab. Sie gelten als knapp, nicht
  // als zu schmal – sonst zeigte „schmalste Stelle" auf den Hals am SOT-23-Pad statt auf das echte Nadelöhr.
  const needOf = (t: Board['tracks'][number]) => { const n = out.get(t.net); return n && !n.area ? ipc2221Width(n.current, thick(board, t.layer), dT, isOuter(board, t.layer)) : 0 }
  for (const n of out.values()) if (!n.area && !n.flow) { const l = new Set(board.tracks.flatMap((t, i) => t.net === n.net && ipc2221Current(t.w, thick(board, t.layer), dT, isOuter(board, t.layer)) < n.current - 1e-9 ? [i] : [])); if (l.size) aside.set(n.net, relieved(board, n.net, l, n.current, cur, viaPlatingOf(board, rules).mm, dT)) }
  const necks = out.size ? neckSegments(board, rules.trackWidth, needOf) : new Set<number>()
  board.tracks.forEach((t, i) => {
    const n = out.get(t.net); if (!n) return
    const cap = ipc2221Current(t.w, thick(board, t.layer), dT, isOuter(board, t.layer)), off = !n.flow && idle(t.net, i, 'tracks'), side = off ? Math.min(n.current, paths.get(t.net)!.side.get(i) ?? 0) : 0
    // Ein Seitenzweig führt höchstens, was seine kleinen Teile zusammen aufnehmen: Reicht die Bahn dafür, ist er unauffällig
    if (off ? side <= cap : !n.flow && aside.get(t.net)?.has(i)) return
    const amps = n.flow?.get(i) ?? (off ? side : n.current)
    if (n.area && !n.flow) {
      if (cap < n.current - 1e-9 && ![t.a, { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, t.b].every(p => inFirm(t.net, t.layer, p))) n.open!.tracks.push(i)
      return
    }
    if (necks.has(i)) { (n.necks ??= []).push(i); if (cap < amps * TIGHT) n.tight.push(i); return }
    // mit gerechnetem Strom zählt das am stärksten ausgelastete Stück, sonst das schmalste
    const less = n.flow ? amps / cap > (worst.get(t.net) ?? -1) : cap < n.minCap
    if (less) { worst.set(t.net, amps / cap); n.minCap = cap; n.minWidth = t.w; n.minLayer = t.layer; n.at = { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 } }
    if (cap < amps - 1e-9 && inOwnPad(board, t)) return
    if (cap < amps - 1e-9) { n.weak.push(i); n.weakLen += trackLen(t) }
    else if (cap < amps * TIGHT) n.tight.push(i)
  })
  // Kurze Engstelle zwischen breitem Kupfer, deren Erwärmung nachgerechnet klein bleibt (pinch.ts): knapp, nicht zu schmal
  if ([...out.values()].some(n => n.weak.length && !n.flow)) {
    const short = new Set(thinTracks(board, (n, l) => { const c = out.get(n)?.current; return c ? ipc2221Width(c, thick(board, l), dT, isOuter(board, l)) : 0 }, rules, true).filter(x => x.short && (x.heat?.dT ?? 99) <= PINCH_CALM).map(x => board.tracks.indexOf(x.t)))
    for (const n of out.values()) if (!n.flow && n.weak.some(i => short.has(i))) {
      const fine = n.weak.filter(i => short.has(i)); n.weak = n.weak.filter(i => !short.has(i)); n.tight.push(...fine); n.weakLen = n.weak.reduce((s, i) => s + trackLen(board.tracks[i]), 0)
    }
  }
  const plating = viaPlatingOf(board, rules).mm
  const caps = board.vias.map(v => viaCurrent(v.drill, dT, plating))
  // Verbund je Via (nur ohne Stromverteilung gebraucht): Vias desselben Netzes, über Abstände ≤ VIA_GROUP verkettet
  let group: Int32Array | undefined
  // Reicht ein einzelnes Via nicht für den ganzen Netzstrom, wird die Aufteilung im Widerstandsnetz gerechnet
  const share = new Map<number, Map<number, number>>(), soft = new Map<number, Set<number>>()
  for (const n of out.values()) if (!n.viaSolved && !flows?.pending?.has(n.net) && board.vias.some((v, i) => v.net === n.net && !idle(v.net, i, 'vias') && caps[i] < n.current - 1e-9)) {
    const r = viaShare(board, n.net, n.current, cur, plating, [], dT); if (r) { soft.set(n.net, r.soft.vias); share.set(n.net, r.vias); n.viaAmps = r.vias; n.viaSolved = n.viaNet = true }
  }
  const groupCap = new Map<number, number>()
  /**
   * Erwärmung (K) eines Vias, das in einer Fläche steckt; undefined, wenn es das nicht tut. Die Kurve der IPC-2221 gilt für eine freie Bahn,
   * hier führen die Flächen die Wärme ab: in der Hülse P·L/(8·λ·A), bei nur einer Fläche P·L/(2·λ·A), von dort radial in die Flächen P·ln(R/r)/(2·π·λ·Σt), am Rand nur über den Teil des Umkreises mit Kupfer. Nachbar-Vias desselben Netzes heizen dieselbe Stelle mit.
   */
  const planeRise = (v: Board['vias'][number], amps: Map<number, number>, i: number): number | undefined => {
    const l = planesAt(board, v.net, v.at); if (!l.length || l.length === 1 && l[0].part <= 0.5) return undefined   // nur eine Fläche: sie muss um mehr als die Hälfte reichen
    const A = barrelCopper(v.drill, plating), L = board.thickness || 1.6, rho = rhoCu(60) * 1e3, loss = (I: number, a = A) => I * I * rho * L / a, P = loss(amps.get(i) ?? 0)
    let around = P; for (const [k, I] of amps) if (k !== i) { const w = board.vias[k], d = Math.hypot(w.at.x - v.at.x, w.at.y - v.at.y); if (d < HEAT_R) around += loss(I, barrelCopper(w.drill, plating)) * Math.log(SPREAD_R / Math.max(d, 0.5)) / Math.log(SPREAD_R / (v.drill / 2)) }
    // In der Fläche läuft der Strom auf das Via zu und heizt dort selbst: I²·ρ·ln(R/r)/(2·π·t) je Fläche, die zwei dünnsten zählen. Weil die Wärme über den Weg verteilt entsteht, wirkt am Via die Hälfte
    const near = l.map(x => 1 / (thick(board, x.l) * x.part)).sort((a, b) => b - a).slice(0, 2).reduce((s, x) => s + x, 0); around += (amps.get(i) ?? 0) ** 2 * rho * Math.log(SPREAD_R / (v.drill / 2)) / (4 * Math.PI) * near
    return P * L / ((l.length > 1 ? 8 : 2) * K_CU * A) + around * Math.log(SPREAD_R / (v.drill / 2)) / (2 * Math.PI * K_CU * l.reduce((s, x) => s + thick(board, x.l) * x.part, 0))
  }
  board.vias.forEach((v, i) => {
    const n = out.get(v.net); if (!n || !flows?.nets.has(v.net) && idle(v.net, i, 'vias')) return
    const cap = caps[i]
    if (n.area && !n.viaSolved) { if (cap < n.current - 1e-9) n.open!.vias.push(i); return }
    n.viaCap = Math.min(n.viaCap, cap)
    if (n.viaSolved) {
      const a = (n.viaNet ? share.get(v.net)! : flows!.amps).get(i) ?? 0
      if (!n.viaMax || a > n.viaMax.amps) n.viaMax = { i, amps: a, cap }
      if (a > cap * (n.viaNet ? NET_SLACK : 1) + 1e-9) { const rise = n.viaNet ? planeRise(v, share.get(v.net)!, i) : undefined; if (rise === undefined || rise > dT * NET_SLACK ** (1 / 0.44)) n.weakVias.push(i); else if (a > LEAN * cap) (n.viaLean ??= []).push({ i, amps: a, cap, rise }) }
      return
    }
    if (cap >= n.current - 1e-9) return
    n.viaRisk.push(i)
    if (!group) group = viaGroups(board)
    const g = group[i]
    if (!groupCap.has(g)) {
      // die Stelle des Verbunds, an der im Umkreis VIA_REACH am meisten zusammenkommt
      const m = board.vias.flatMap((_, k) => group![k] === g ? [k] : []), d = (a: number, b: number) => Math.hypot(board.vias[a].at.x - board.vias[b].at.x, board.vias[a].at.y - board.vias[b].at.y)
      let best = 0
      for (const a of m) { let s = 0; for (const b of m) if (d(a, b) <= VIA_REACH) s += caps[b]; if (s > best) best = s }
      groupCap.set(g, best)
    }
    n.viaGroupCap = Math.min(n.viaGroupCap ?? Infinity, groupCap.get(g)!)
    if (groupCap.get(g)! < n.current - 1e-9) n.weakVias.push(i)
  })
  for (const n of out.values()) if (n.viaNet && n.weakVias.length && n.weakVias.every(i => soft.get(n.net)?.has(i))) n.viaSoft = true
  for (const n of out.values()) {
    const viaTight = n.viaSolved && !!n.viaMax && n.viaMax.amps * TIGHT > n.viaMax.cap
    n.level = n.weak.length ? 'weak' : n.tight.length || n.weakVias.length || viaTight ? 'tight' : 'ok'
  }
  for (const n of out.values()) {
    const k = board.tracks.findIndex(t => t.net === n.net && t.w === n.minWidth && !n.area && Math.abs((t.a.x + t.b.x) / 2 - n.at!.x) + Math.abs((t.a.y + t.b.y) / 2 - n.at!.y) < 1e-9)
    const t = board.tracks[k], outer = !!t && isOuter(board, t.layer), r = outer ? ipc2152Rise(n.current, t.w, thick(board, t.layer)) : 0, de = (v: number) => String(+v.toFixed(1)).replace('.', ',')
    n.basis = {
      method: `Tragfähigkeit nach IPC-2221 für ${de(dT)} K Erwärmung; ${n.flow ? 'Strom je Stück aus der gerechneten Verteilung im Kupfer (Bahnen, Flächen, Vias)' : 'durch jedes Stück fließt der volle Netzstrom'}`,
      inputs: [{ name: 'Strom', value: `${de(n.current)} A`, trust: 'eingabe', source: n.from === 'net' ? 'für dieses Netz angegeben' : 'aus der Netzklasse', net: n.name }],
      limits: [
        ...(n.area && !n.flow ? [`Leistungsfläche: ${n.open!.tracks.length} Bahnen und ${n.open!.vias.length} Vias außerhalb der Fläche sind nicht bewertet`] : []),
        ...(!n.flow && board.zones.some(z => z.net === n.net && z.filled) ? ['Ob die Flächen des Netzes selbst an jeder Stelle breit genug sind, ist hier nicht geprüft – das zeigt „Strom & Wärme"'] : []),
        ...(n.viaNet ? ['Strom je Via aus dem Widerstandsnetz, ungünstigste Speisung und Last; Flächen angenähert (geschätzt)'] : []),
        // Breite Bahnen: Die Kurven der IPC-2221 setzen Kupfer auf der Gegenseite voraus (coupled.ts, trackHeat)
        ...(n.level !== 'weak' && r > 1.5 * dT ? [`Schmalste Bahn ${de(t.w)} mm: Liegt keine Kupferfläche darunter, wird sie nach den Messungen der IPC-2152 rund ${r.toFixed(0)} K warm – „Strom & Wärme" rechnen`] : []),
        ...(t ? ipc2221Limits(n.current, t.w, thick(board, t.layer), dT) : []),
        'Einzelne Bahn in ruhender Luft: Nachbarbahnen und warme Bauteile heizen zusätzlich',
      ],
    }
  }
  const rank = { weak: 0, tight: 1, ok: 2 }
  return [...out.values()].sort((a, b) => rank[a.level] - rank[b.level] || b.current - a.current || a.net - b.net)
}

/** Verbund-Nummer je Via: Vias desselben Netzes, deren Mitten über Ketten von höchstens VIA_GROUP mm verbunden sind. */
export function viaGroups(board: Board): Int32Array {
  const n = board.vias.length, par = new Int32Array(n)
  for (let i = 0; i < n; i++) par[i] = i
  const find = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i] } return i }
  // Raster mit Zellweite VIA_GROUP: nur Nachbarzellen vergleichen
  const cell = new Map<string, number[]>()
  const key = (x: number, y: number) => `${x},${y}`
  board.vias.forEach((v, i) => { const k = key(Math.floor(v.at.x / VIA_GROUP), Math.floor(v.at.y / VIA_GROUP)); const l = cell.get(k); if (l) l.push(i); else cell.set(k, [i]) })
  board.vias.forEach((v, i) => {
    const cx = Math.floor(v.at.x / VIA_GROUP), cy = Math.floor(v.at.y / VIA_GROUP)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const k of cell.get(key(cx + dx, cy + dy)) ?? []) {
      if (k <= i || board.vias[k].net !== v.net) continue
      if (Math.hypot(board.vias[k].at.x - v.at.x, board.vias[k].at.y - v.at.y) <= VIA_GROUP) { const a = find(i), b = find(k); if (a !== b) par[a] = b }
    }
  })
  for (let i = 0; i < n; i++) par[i] = find(i)
  return par
}

/** Nötige Breite eines Stücks auf seiner Lage, auf 0,05 mm aufgerundet. */
export function neededWidth(board: Board, layer: string, current: number, dT = 10): number {
  return roundUpWidth(ipc2221Width(current, thick(board, layer), dT, isOuter(board, layer)))
}
/** Breite auf das nächste Vielfache von 0,05 mm aufrunden (für Regeln und Verbreitern). */
export const roundUpWidth = (w: number) => +(Math.ceil(w / 0.05 - 1e-6) * 0.05).toFixed(2)

/** Verbreitert alle zu schmalen Stücke (eines Netzes oder aller) auf die nötige Breite. Abstände prüft danach die Regelprüfung. */
export function widenWeak(board: Board, net?: number, dT = 10, flows?: ViaFlowInput): { board: Board; changed: number } {
  const loads = trackLoads(board, dT, undefined, flows).filter(n => net === undefined || n.net === net)
  const todo = new Map<number, number>()
  for (const n of loads) for (const i of n.weak) todo.set(i, n.flow?.get(i) ?? n.current)
  if (!todo.size) return { board, changed: 0 }
  const tracks = board.tracks.map((t, i) => todo.has(i) ? { ...t, w: +Math.max(t.w, neededWidth(board, t.layer, todo.get(i)!, dT)).toFixed(2) } : t)
  return { board: { ...board, tracks }, changed: todo.size }
}

/** Stromangabe eines Netzes setzen (0 oder undefined löscht sie). */
export function setNetCurrent(rules: DesignRules, name: string, amps: number | undefined): DesignRules {
  const nc = { ...(rules.netCurrent ?? {}) }, key = clean(name)
  for (const k of Object.keys(nc)) if (clean(k).toLowerCase() === key.toLowerCase()) delete nc[k]
  if (amps && amps > 0) nc[key] = amps
  return { ...rules, netCurrent: Object.keys(nc).length ? nc : undefined }
}
