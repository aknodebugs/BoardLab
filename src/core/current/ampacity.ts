// Strom je Leiterbahn: trägt jedes Stück eines Netzes den Strom, der für das Netz angegeben ist?
//
// Der Strom kommt aus den Regeln (je Netz oder aus der Netzklasse). Gerechnet wird nach IPC-2221 für eine
// zulässige Erwärmung; angenommen wird der ungünstigste Fall: der volle Netzstrom fließt durch jedes Stück.
// Wo sich der Strom verzweigt, ist das zu streng – die genaue Verteilung zeigt der Schritt „Strom & Wärme".
import type { Board, Vec2 } from '../model'
import { ipc2221Current, ipc2221Width } from '../checks'
import { rulesOf, type DesignRules } from '../rules'
import { neckSegments } from '../drc'

/** Reserve, unter der ein Stück als „knapp" gilt (trägt weniger als 1,25 × Netzstrom). */
export const TIGHT = 1.25
export const VIA_PLATING = 0.018 // mm, JLC-Mindestmaß der Hülse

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
  /** Vias, die einzeln weniger tragen als den Netzstrom (Indizes in board.vias) */
  weakVias: number[]; viaCap: number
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

/** Was ein Via nach IPC-2221 trägt (Hülse als abgewickelter Streifen). */
export const viaCurrent = (drill: number, dT = 10, plating = VIA_PLATING) => ipc2221Current(Math.PI * drill, plating, dT, true)

/** Bewertung aller Netze mit Stromangabe. dT = zulässige Erwärmung in K. */
export function trackLoads(board: Board, dT = 10, rules: DesignRules = rulesOf(board)): NetLoad[] {
  const cur = netCurrents(board, rules)
  const out = new Map<number, NetLoad>()
  for (const [net, c] of cur) {
    const tOut = thick(board, board.copperLayers[0]), tIn = board.copperLayers.length > 2 ? thick(board, board.copperLayers[1]) : tOut
    out.set(net, {
      net, name: board.nets[net], current: c.current, from: c.from,
      needOuter: ipc2221Width(c.current, tOut, dT, true), needInner: ipc2221Width(c.current, tIn, dT, false),
      minWidth: Infinity, minCap: Infinity, level: 'ok', weak: [], tight: [], weakLen: 0, weakVias: [], viaCap: Infinity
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
  board.vias.forEach((v, i) => {
    const n = out.get(v.net); if (!n || n.area) return
    const cap = viaCurrent(v.drill, dT)
    n.viaCap = Math.min(n.viaCap, cap)
    if (cap < n.current - 1e-9) n.weakVias.push(i)
  })
  for (const n of out.values()) n.level = n.weak.length ? 'weak' : n.tight.length || n.weakVias.length ? 'tight' : 'ok'
  const rank = { weak: 0, tight: 1, ok: 2 }
  return [...out.values()].sort((a, b) => rank[a.level] - rank[b.level] || b.current - a.current || a.net - b.net)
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
