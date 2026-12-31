// Ausgangsspannung einstellbarer Regler aus dem Rückführteiler. Ein Rechenweg für beide Simulationen, Spannungsverfolgung und Prüfungen;
// die Referenzspannungen mit Fundstelle stehen in sim/models.ts (vrefOf).
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import { partValue } from './values'

/** Anschlussnamen des Rückführpins (in Großbuchstaben, ohne Leerzeichen und Unterstriche) */
export const FB_PIN = /^(V?FB\+?|FEEDBACK|VSENSE|SENSE|VFB\d?|FB\d)$/, ADJ_PIN = /^(ADJ|ADJUST|ADJ\/GND|GND\/ADJ)$/

export interface Divider { /** U(fb)/U(out) ohne Pinstrom */ k: number; /** Innenwiderstand am Rückführpin in Ω */ rth: number }
/**
 * Verhältnis U(fb)/U(out) des Widerstandsnetzes am Rückführpin (Masse 0 V, sonst nichts angeschlossen), Kanten = [Netz, Netz, Ω].
 * undefined, wenn der Pin nicht an beiden Seiten hängt oder das Netz an eine weitere Versorgung (other) reicht.
 */
export function dividerOf<K>(edges: [K, K, number][], fb: K, out: K, isGnd: (n: K) => boolean, other: (n: K) => boolean): Divider | undefined {
  const idx = new Map<K, number>([[fb, 0]]), list = [fb]
  let toOut = false, toGnd = false
  for (let i = 0; i < list.length; i++) for (const [a, b] of edges) {
    if (a !== list[i] && b !== list[i]) continue
    const n = a === list[i] ? b : a
    if (!n || n === out) { toOut ||= n === out; continue }
    if (isGnd(n)) { toGnd = true; continue }
    if (other(n) || list.length > 20) return undefined
    if (!idx.has(n)) { idx.set(n, list.length); list.push(n) }
  }
  if (!toOut || !toGnd) return undefined
  const n = list.length, A = list.map(() => new Float64Array(n + 1))
  for (const [a, b, r] of edges) for (const [x, y] of [[a, b], [b, a]]) {
    const i = idx.get(x); if (i === undefined || !y) continue
    A[i][i] += 1 / r
    if (y === out) A[i][n] += 1 / r; else if (idx.has(y)) A[i][idx.get(y)!] -= 1 / r
  }
  for (let c = n - 1; c >= 0; c--) { // Leitwertmatrix ist diagonaldominant, Pivotsuche unnötig; Knoten 0 (fb) bleibt übrig
    if (!(A[c][c] > 0)) return undefined
    for (let r = 0; r < c; r++) { const f = A[r][c] / A[c][c]; if (f) for (let j = 0; j <= n; j++) A[r][j] -= f * A[c][j] }
  }
  const k = A[0][n] / A[0][0]
  return k > 0 && k <= 1 ? { k, rth: 1 / A[0][0] } : undefined
}
/** FB-Pin: Die Referenz liegt zwischen Rückführpin und Masse, U = Uref / k */
export const fbVout = (vref: number, d: Divider): number => vref / d.k
/** ADJ-Pin (LM317, 1117-ADJ): Die Referenz liegt zwischen Ausgang und ADJ, der Pinstrom iadj fließt durch den unteren Widerstand: U = Uref·(1 + Ru/Ro) + iadj·Ru */
export const adjVout = (vref: number, d: Divider, iadj: number): number => (vref + iadj * d.rth) / (1 - d.k)

/** Widerstände der Platine als Kanten; ein Einstellwiderstand am Rückführnetz macht die Spannung unbestimmt (pot) */
export function boardDivider(board: Board, fb: number, out: number, isGnd: (n: number) => boolean, other: (n: number) => boolean): Divider | undefined {
  const edges: [number, number, number][] = [], pots: number[][] = []
  for (const f of board.footprints) {
    if (f.dnp || !/^(R|RV|VR|POT|TRIM|RP)\d/i.test(f.ref)) continue
    const nets = f.pads.filter((p: Footprint['pads'][number]) => isPin(p) && p.net > 0).map(p => p.net), r = partValue(f, 'Ω').value
    if (nets.length === 2 && /^R\d/i.test(f.ref)) { if (r && !r.hz && r.v > 0) edges.push([nets[0], nets[1], r.v]); else if (!r) pots.push(nets) } // Wert nicht lesbar: ebenso unbestimmt
    else if (nets.length > 1) pots.push(nets)
  }
  const reach = new Set([fb]), list = [fb]
  for (const n of list) for (const [a, b] of edges) { const m = a === n ? b : b === n ? a : 0; if (m && m !== out && !isGnd(m) && !reach.has(m)) { reach.add(m); list.push(m) } }
  if (pots.some(l => l.some(n => reach.has(n)))) return undefined
  // Ein Knoten des Teilers hat wenige Anschlüsse. Hängt die halbe Platine daran, ist es eine Versorgung ohne erkennbaren Namen (Richtwert 10 Pads)
  const pads = (n: number) => board.footprints.reduce((s, f) => s + (f.dnp ? 0 : f.pads.filter(p => p.net === n).length), 0)
  if ([...reach].some(n => n !== fb && pads(n) > 10)) return undefined
  return dividerOf(edges, fb, out, isGnd, other)
}
