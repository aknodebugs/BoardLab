// Strom je Leiterbahn: trägt jedes Stück eines Netzes den Strom, der für das Netz angegeben ist?
//
// Der Strom kommt aus den Regeln (je Netz oder aus der Netzklasse). Gerechnet wird nach IPC-2221 für eine
// zulässige Erwärmung; angenommen wird der ungünstigste Fall: der volle Netzstrom fließt durch jedes Stück.
// Wo sich der Strom verzweigt, ist das zu streng – die genaue Verteilung zeigt der Schritt „Strom & Wärme".
//
// Vias: Ist für ein Netz die Stromverteilung gerechnet (Strom & Wärme), zählt der tatsächliche Strom je Via. Ohne sie
// ist der volle Netzstrom je Via nur der ungünstigste Fall (Abschätzung, „viaRisk"); als zu schwach (weakVias) gilt ein
// Via dann erst, wenn selbst sein ganzer Verbund (Vias desselben Netzes in VIA_GROUP mm Abstand) zusammen den Netzstrom
// nicht trägt – das einzelne Via als Lagenwechsel einer Bahn, nicht das Via-Feld unter einer Fläche.
import type { Board, Vec2 } from '../model'
import { ipc2221Current, ipc2221Width } from '../checks'
import { rulesOf, viaPlatingOf, type DesignRules } from '../rules'
import { neckSegments } from '../drc'

/** Reserve, unter der ein Stück als „knapp" gilt (trägt weniger als 1,25 × Netzstrom). */
export const TIGHT = 1.25
/** Standard-Hülsendicke in mm (JLCPCB-Mittelwert, Quelle in rules.ts); je Platine gilt viaPlatingOf(board) */
export { JLC_HOLE_PLATING as VIA_PLATING } from '../rules'
/** Abstand in mm, bis zu dem Vias eines Netzes als ein Verbund (Via-Feld) gelten */
export const VIA_GROUP = 2.5

export type LoadLevel = 'ok' | 'tight' | 'weak'
export interface NetLoad {
  net: number; name: string
  current: number; from: 'net' | 'class'
  /** nötige Breite auf Außen- und Innenlagen (mm) */
  needOuter: number; needInner: number
  /** schmalstes Stück und was es trägt */
  minWidth: number; minCap: number
  level: LoadLevel
  /** Indizes in board.tracks */
  weak: number[]; tight: number[]
  weakLen: number
  /** Vias, die zu schwach sind (Indizes in board.vias): mit Stromverteilung tatsächlicher Strom > Belastbarkeit, ohne sie
   *  trägt selbst der ganze Verbund zusammen den Netzstrom nicht */
  weakVias: number[]; viaCap: number
  /** ohne Stromverteilung: Vias, die einzeln den vollen Netzstrom nicht trügen (Worst Case, nur Abschätzung) */
  viaRisk: number[]
  /** Stromverteilung für dieses Netz gerechnet: Via-Bewertung aus dem tatsächlichen Strom je Via */
  viaSolved: boolean
  /** mit Stromverteilung: höchster Strom durch ein Via (A), welches (Index in board.vias) und was es trägt (A) */
  viaMax?: { i: number; amps: number; cap: number }
  at?: Vec2
  /** Das Netz hat eine Leistungsfläche (Pour.firm): Sie trägt den Strom, Leiterbahnen und Vias sind Abgriffe und werden hier
   *  nicht bewertet. Ob die Fläche reicht, prüft design/powerStage.ts (powerPaths). */
  area?: boolean
}

const clean = (n: string) => n.replace(/^\//, '')
const pattern = (p: string) => new RegExp('^' + clean(p.trim()).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i')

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
const thick = (board: Board, layer: string) => board.copperThickness[layer] ?? 0.035
const trackLen = (t: { a: Vec2; b: Vec2 }) => Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y)

/** Was ein Via nach IPC-2221 trägt (Hülse als abgewickelter Streifen). Ohne plating: JLCPCB-Mittelwert. */
export const viaCurrent = (drill: number, dT = 10, plating = 0.018) => ipc2221Current(Math.PI * drill, plating, dT, true)

/** Gerechneter Strom je Via aus „Strom & Wärme": Netze (Index wie board.nets), deren Verteilung vorliegt, und Strom je Via. */
export interface ViaFlowInput { nets: Set<number>; amps: Map<number, number> }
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
  for (const p of board.pours ?? []) if (p.firm) { const n = out.get(p.net); if (n) n.area = true }
  // Einschnürungen direkt am Pad (kurze schmale Stücke ab der Padmitte, wie sie Router und Editor an kleinen Pads anlegen):
  // Breiter geht es am Pad oft nicht, und auf so kurzer Strecke führt das Pad die Wärme ab. Sie gelten als knapp, nicht
  // als zu schmal – sonst zeigte „schmalste Stelle" auf den Hals am SOT-23-Pad statt auf das echte Nadelöhr.
  const needOf = (t: Board['tracks'][number]) => { const n = out.get(t.net); return n && !n.area ? ipc2221Width(n.current, thick(board, t.layer), dT, isOuter(board, t.layer)) : 0 }
  const necks = out.size ? neckSegments(board, rules.trackWidth, needOf) : new Set<number>()
  board.tracks.forEach((t, i) => {
    const n = out.get(t.net); if (!n || n.area) return
    const cap = ipc2221Current(t.w, thick(board, t.layer), dT, isOuter(board, t.layer))
    if (necks.has(i)) { if (cap < n.current * TIGHT) n.tight.push(i); return }
    if (cap < n.minCap) { n.minCap = cap; n.minWidth = t.w; n.at = { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 } }
    if (cap < n.current - 1e-9) { n.weak.push(i); n.weakLen += trackLen(t) }
    else if (cap < n.current * TIGHT) n.tight.push(i)
  })
  const plating = viaPlatingOf(board, rules).mm
  const caps = board.vias.map(v => viaCurrent(v.drill, dT, plating))
  // Verbund je Via (nur ohne Stromverteilung gebraucht): Vias desselben Netzes, über Abstände ≤ VIA_GROUP verkettet
  let group: Int32Array | undefined
  const groupCap = new Map<number, number>()
  board.vias.forEach((v, i) => {
    const n = out.get(v.net); if (!n || n.area) return
    const cap = caps[i]
    n.viaCap = Math.min(n.viaCap, cap)
    if (n.viaSolved) {
      const a = flows!.amps.get(i) ?? 0
      if (!n.viaMax || a > n.viaMax.amps) n.viaMax = { i, amps: a, cap }
      if (a > cap + 1e-9) n.weakVias.push(i)
      return
    }
    if (cap >= n.current - 1e-9) return
    n.viaRisk.push(i)
    if (!group) group = viaGroups(board)
    const g = group[i]
    if (!groupCap.has(g)) { let s = 0; board.vias.forEach((_, k) => { if (group![k] === g) s += caps[k] }); groupCap.set(g, s) }
    if (groupCap.get(g)! < n.current - 1e-9) n.weakVias.push(i)
  })
  for (const n of out.values()) {
    const viaTight = n.viaSolved && !!n.viaMax && n.viaMax.amps * TIGHT > n.viaMax.cap
    n.level = n.weak.length ? 'weak' : n.tight.length || n.weakVias.length || viaTight ? 'tight' : 'ok'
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
export function widenWeak(board: Board, net?: number, dT = 10): { board: Board; changed: number } {
  const loads = trackLoads(board, dT).filter(n => net === undefined || n.net === net)
  const todo = new Map<number, number>()
  for (const n of loads) for (const i of n.weak) todo.set(i, n.current)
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
