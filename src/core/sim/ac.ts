// Kleinsignalrechnung um den Arbeitspunkt: Frequenzgang, Schleifenverstärkung der Verstärkerschaltungen (Phasen- und Amplitudenreserve)
// und Innenwiderstand der Knoten. Grundlage ist die Newton-Matrix des Lösers im Arbeitspunkt (engine.ts, linearize) – dieselben Kennlinien
// wie im Zeitverlauf; dazu kommen Kondensatoren, Spulen und der Pol der Verstärker als frequenzabhängige Einträge.
import type { SimNetlist } from './netlist'
import { compile } from './netlist'
import { linearize, packOptions, type Linear } from './engine'
import { signalOf, statusText, type Probe } from './analysis'
import { LIMITS, simBasis } from './origin'
import type { Basis } from '../calc/basis'

const TWO_PI = 6.283185307179586
export interface AcPoint { f: number; mag: number; /** 20·lg des Betrags */ db: number; /** Grad, fortlaufend (ohne Sprünge um 360°) */ phase: number }
export interface AcSpan { from: number; to: number; perDecade?: number }

/** Netz im Arbeitspunkt; wirft mit Klartext, wenn es keinen gibt */
export function linearAt(nl: SimNetlist): Linear {
  const l = linearize(compile(nl), packOptions({ tstop: 0 }))
  if (l.status !== 0) throw new Error(`Ohne Gleichstrom-Arbeitspunkt keine Kleinsignalrechnung. ${statusText({ status: l.status, stats: l.stats }, nl)}`)
  return l
}

/** Kehrwert des größten Eintrags je Zeile: Pivotwahl wie im Löser (hochohmige Knoten blieben sonst nicht genau) */
function rowScale(re: Float64Array, n: number, im?: Float64Array): Float64Array {
  const s = new Float64Array(n)
  for (let r = 0; r < n; r++) { let m = 0; for (let k = 0; k < n; k++) m = Math.max(m, Math.abs(re[r * n + k]), im ? Math.abs(im[r * n + k]) : 0); s[r] = m > 0 ? 1 / m : 0 }
  return s
}
/** komplexes Gleichungssystem A·x = b, Spaltenpivotisierung; false = singulär */
function solve(re: Float64Array, im: Float64Array, br: Float64Array, bi: Float64Array, n: number): boolean {
  const rs = rowScale(re, n, im)
  for (let c = 0; c < n; c++) {
    let p = c, m = Math.hypot(re[c * n + c], im[c * n + c]) * rs[c]
    for (let r = c + 1; r < n; r++) { const v = Math.hypot(re[r * n + c], im[r * n + c]) * rs[r]; if (v > m) { m = v; p = r } }
    if (!(Math.hypot(re[p * n + c], im[p * n + c]) > 1e-18)) return false
    if (p !== c) {
      rs[p] = rs[c]
      for (let k = c; k < n; k++) { let t = re[c * n + k]; re[c * n + k] = re[p * n + k]; re[p * n + k] = t; t = im[c * n + k]; im[c * n + k] = im[p * n + k]; im[p * n + k] = t }
      let t = br[c]; br[c] = br[p]; br[p] = t; t = bi[c]; bi[c] = bi[p]; bi[p] = t
    }
    const pr = re[c * n + c], pi = im[c * n + c], d = pr * pr + pi * pi
    for (let r = c + 1; r < n; r++) {
      const ar = re[r * n + c], ai = im[r * n + c]
      if (ar === 0 && ai === 0) continue
      const fr = (ar * pr + ai * pi) / d, fi = (ai * pr - ar * pi) / d
      for (let k = c + 1; k < n; k++) { const x = re[c * n + k], y = im[c * n + k]; if (x === 0 && y === 0) continue; re[r * n + k] -= fr * x - fi * y; im[r * n + k] -= fr * y + fi * x }
      br[r] -= fr * br[c] - fi * bi[c]; bi[r] -= fr * bi[c] + fi * br[c]
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let sr = br[r], si = bi[r]
    for (let k = r + 1; k < n; k++) { const x = re[r * n + k], y = im[r * n + k]; sr -= x * br[k] - y * bi[k]; si -= x * bi[k] + y * br[k] }
    const pr = re[r * n + r], pi = im[r * n + r], d = pr * pr + pi * pi
    br[r] = (sr * pr + si * pi) / d; bi[r] = (si * pr - sr * pi) / d
  }
  return true
}

/** Matrix bei der Frequenz f; cut = Verstärker, dessen gesteuerte Quelle abgeschaltet ist (Auftrennen der Schleife) */
function matrixAt(l: Linear, f: number, cut = -1): { re: Float64Array; im: Float64Array } {
  const n = l.size, w = TWO_PI * f, re = l.A.slice(), im = new Float64Array(n * n)
  for (const c of l.caps) {
    // Y = jωC / (1 + jωC·ESR); dazu der winzige Nebenschluss, der schwebende Gruppen lösbar hält (wie im Löser)
    const y = w * c.c, d = 1 + y * y * c.esr * c.esr, g = y * y * c.esr / d, b = y / d, s = Math.hypot(g, b) * 1e-12, a = c.a - 1, k = c.b - 1
    if (a >= 0) { re[a * n + a] += g + s; im[a * n + a] += b }
    if (k >= 0) { re[k * n + k] += g + s; im[k * n + k] += b }
    if (a >= 0 && k >= 0) { re[a * n + k] -= g; im[a * n + k] -= b; re[k * n + a] -= g; im[k * n + a] -= b }
  }
  for (const c of l.coils) im[c.row * n + c.row] -= w * c.l
  for (const a of l.amps) {
    const x = w * a.tau, d = 1 + x * x, hr = a.ei === cut ? -1 : 1 / d - 1, hi = a.ei === cut ? 0 : -x / d
    for (const e of a.dep) { re[e.row * n + e.col] += e.g * hr; im[e.row * n + e.col] += e.g * hi }
  }
  return { re, im }
}

const span = (s: AcSpan): number[] => {
  if (!(s.from > 0) || !(s.to > s.from)) throw new Error('Frequenzbereich: Anfang größer als 0 und Ende größer als der Anfang angeben.')
  const n = Math.min(2000, Math.max(2, Math.ceil(Math.log10(s.to / s.from) * (s.perDecade ?? 20)) + 1)), q = Math.log(s.to / s.from) / (n - 1)
  return Array.from({ length: n }, (_, i) => i === n - 1 ? s.to : s.from * Math.exp(q * i))
}
const point = (f: number, re: number, im: number, prev?: number): AcPoint => {
  const mag = Math.hypot(re, im); let phase = Math.atan2(im, re) * 360 / TWO_PI
  if (prev !== undefined) phase += 360 * Math.round((prev - phase) / 360)
  return { f, mag, db: 20 * Math.log10(Math.max(mag, 1e-300)), phase }
}
/** Schnittstelle y = ziel zwischen zwei Punkten, in lg f gesucht (Bisektion mit nachgerechneten Punkten) */
function cross(at: (f: number, prev: number) => AcPoint, a: AcPoint, b: AcPoint, of: (p: AcPoint) => number, goal: number): AcPoint {
  let lo = a, hi = b
  for (let i = 0; i < 50 && hi.f / lo.f > 1 + 1e-9; i++) { const m = at(Math.sqrt(lo.f * hi.f), lo.phase); if ((of(m) - goal) * (of(lo) - goal) > 0) lo = m; else hi = m }
  return hi
}

export interface AcResult {
  /** speisendes Element und Messort */
  source: string; label: string
  /** Verhältnis Messgröße / Quelle (V je V bzw. V je A) */
  points: AcPoint[]
  /** Frequenzen, bei denen der Betrag 3 dB (Faktor 1/√2) unter dem größten Wert liegt */
  f3dB: number[]
  peak: { f: number; db: number }
  basis: Basis
}
const AC_LIMITS = [
  'Kleinsignal: gilt für kleine Änderungen um den Arbeitspunkt. Große Sprünge (Anstiegsgeschwindigkeit, Begrenzung) zeigt nur der Zeitverlauf.',
  'Linear- und Schaltregler sind ideal geregelt (ohne Regelbandbreite): Ausgangsimpedanz, Störunterdrückung und Stabilität von Reglern folgen hieraus nicht.',
  'Dioden und Transistoren ohne Kapazitäten, Kondensatoren ohne Anschlussinduktivität, Leiterbahnen ohne Induktivität: über etwa 1 MHz nur ein Anhalt.'
]

/** Frequenzgang von einer Quelle (Kennung, z. B. „Quelle IN“) zu einer Knotenspannung. Alle anderen Quellen bleiben auf ihrem Gleichwert. */
export function acSweep(nl: SimNetlist, o: { source: string; probe: Probe } & AcSpan): AcResult {
  const ei = nl.elems.findIndex(e => e.ref === o.source && (e.t === 'V' || e.t === 'I')), src = nl.elems[ei], sig = signalOf(nl, o.probe)
  if (!src || (src.t !== 'V' && src.t !== 'I')) throw new Error(`„${o.source}“ ist keine Quelle im Simulationsnetz.`)
  if (!sig || o.probe.kind !== 'v') throw new Error('Der Frequenzgang braucht ein Netz des Simulationsnetzes als Messort.')
  const l = linearAt(nl), n = l.size, row = sig.idx - 1, pts: AcPoint[] = []
  const at = (f: number, prev?: number): AcPoint => {
    const { re, im } = matrixAt(l, f), br = new Float64Array(n), bi = new Float64Array(n)
    if (src.t === 'V') br[l.branch[ei]] = 1; else { if (src.a > 0) br[src.a - 1] -= 1; if (src.b > 0) br[src.b - 1] += 1 }
    if (!solve(re, im, br, bi, n)) throw new Error(`Bei ${f} Hz ist das Netz nicht lösbar.`)
    return point(f, row >= 0 ? br[row] : 0, row >= 0 ? bi[row] : 0, prev)
  }
  for (const f of span(o)) pts.push(at(f, pts[pts.length - 1]?.phase))
  const top = pts.reduce((a, b) => b.mag > a.mag ? b : a), goal = top.db - 20 * Math.log10(Math.SQRT2), f3: number[] = []
  for (let i = 1; i < pts.length; i++) if ((pts[i].db - goal) * (pts[i - 1].db - goal) < 0) f3.push(cross(at, pts[i - 1], pts[i], p => p.db, goal).f)
  return { source: o.source, label: sig.label, points: pts, f3dB: f3, peak: { f: top.f, db: top.db }, basis: simBasis(nl, 'Frequenzgang: Netz im Arbeitspunkt linearisiert und je Frequenz als komplexes Gleichungssystem gelöst.', { limits: [...AC_LIMITS, ...LIMITS] }) }
}

export interface LoopResult {
  ref: string; /** laufende Nummer des Verstärkers im Bauteil (1 = erster Kanal) */ channel: number
  /** geschlossene Regelschleife vorhanden und auswertbar */
  state: 'stabil' | 'knapp' | 'schwingt' | 'kippt' | 'keine Schleife' | 'übersteuert'
  /** Schleifenverstärkung (Rückführverhältnis) über der Frequenz */
  points: AcPoint[]
  /** Durchtrittsfrequenz in Hz, Phasenreserve in Grad, Amplitudenreserve in dB */
  fc?: number; pm?: number; gm?: number
  note: string
}
export interface LoopReport { loops: LoopResult[]; basis: Basis }
const de = (v: number, d = 3) => String(+v.toPrecision(d)).replace('.', ',')

/**
 * Schleifenverstärkung jedes Operationsverstärkers: Seine gesteuerte Quelle wird durch eine Prüfquelle ersetzt und gemessen, was über die
 * Schaltung zurückkommt (Rückführverhältnis nach Bode). Belastung durch Rückführung und Last ist damit genau enthalten; die übrigen Schleifen
 * bleiben geschlossen. Phasenreserve = 180° + Phase bei Betrag 1.
 */
export function loopGains(nl: SimNetlist, s: Partial<AcSpan> = {}): LoopReport {
  const l = linearAt(nl), n = l.size, loops: LoopResult[] = [], count = new Map<string, number>()
  for (const a of l.amps) {
    const e = nl.elems[a.ei]
    if (e.t !== 'OP' || a.comp) continue
    const channel = (count.get(e.ref) ?? 0) + 1; count.set(e.ref, channel)
    if (!a.active) { loops.push({ ref: e.ref, channel, state: 'übersteuert', points: [], note: 'Der Ausgang steht im Arbeitspunkt an einer Grenze (Aussteuerung, Strom oder fehlende Versorgung): Es regelt nichts, eine Reserve gibt es nicht.' }); continue }
    const at = (f: number, prev?: number): AcPoint => {
      const { re, im } = matrixAt(l, f, a.ei), br = new Float64Array(n), bi = new Float64Array(n)
      br[l.branch[a.ei]] = 1
      if (!solve(re, im, br, bi, n)) throw new Error(`Bei ${f} Hz ist das Netz nicht lösbar.`)
      const vr = (a.cp > 0 ? br[a.cp - 1] : 0) - (a.cn > 0 ? br[a.cn - 1] : 0), vi = (a.cp > 0 ? bi[a.cp - 1] : 0) - (a.cn > 0 ? bi[a.cn - 1] : 0)
      const x = TWO_PI * f * a.tau, d = 1 + x * x, hr = a.dy / d, hi = -a.dy * x / d
      return point(f, -(vr * hr - vi * hi), -(vr * hi + vi * hr), prev)
    }
    const pts: AcPoint[] = [], fs = span({ from: s.from ?? 0.01, to: s.to ?? Math.max(1e7, 30 * e.gbw), perDecade: s.perDecade ?? 20 })
    for (const f of fs) pts.push(at(f, pts[pts.length - 1]?.phase))
    const first = pts[0], res: LoopResult = { ref: e.ref, channel, state: 'keine Schleife', points: pts, note: '' }
    loops.push(res)
    const mc = pts.reduce((x, y) => Math.max(x, y.mag), 0)
    if (mc < 1e-3) { res.note = 'Vom Ausgang führt kein Weg auf die Eingänge zurück.'; continue }
    if (Math.abs(first.phase) > 90 && first.mag > 1) { res.state = 'kippt'; res.note = 'Die Rückführung wirkt schon bei Gleichspannung mitkoppelnd: Der Arbeitspunkt ist nicht haltbar, der Ausgang kippt an eine Grenze (Schmitt-Trigger oder vertauschte Eingänge).'; continue }
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i]
      if ((p.mag - 1) * (q.mag - 1) < 0) { const c = cross(at, p, q, x => x.db, 0), pm = 180 + c.phase; if (res.pm === undefined || pm < res.pm) { res.pm = pm; res.fc = c.f } }
      if ((p.phase + 180) * (q.phase + 180) < 0) { const c = cross(at, p, q, x => x.phase, -180); if (res.gm === undefined || -c.db < res.gm) res.gm = -c.db }
    }
    if (res.pm === undefined) { res.state = 'stabil'; res.note = first.mag > 1 ? 'Kein Durchtritt im gerechneten Bereich – Frequenzbereich erweitern.' : 'Die Schleifenverstärkung bleibt unter 1: kann nicht schwingen, regelt aber auch kaum.'; if (first.mag > 1) res.state = 'knapp'; continue }
    res.state = res.pm <= 0 || (res.gm !== undefined && res.gm <= 0) ? 'schwingt' : res.pm < 45 ? 'knapp' : 'stabil'
    res.note = `Phasenreserve höchstens ${de(res.pm)}° bei ${de(res.fc!)} Hz${res.gm !== undefined ? `, Amplitudenreserve ${de(res.gm)} dB` : ''}. ${res.state === 'schwingt' ? 'Die Schaltung schwingt.' : res.state === 'knapp' ? 'Zu wenig: üblich sind mindestens 45°, besser 60°.' : 'Der wirkliche Verstärker hat weitere Pole, die Reserve ist kleiner als gerechnet.'}`
  }
  return { loops, basis: simBasis(nl, 'Schleifenverstärkung je Verstärker als Rückführverhältnis im linearisierten Netz; Phasenreserve beim Durchtritt durch den Betrag 1.', { limits: [
    'Der Verstärker hat im Modell nur einen Pol (Bandbreite) und einen Ausgangswiderstand: Die Phasenreserve ist eine Obergrenze. Viele Typen haben als Folger laut Datenblatt nur 45° bis 60°.',
    'Bei verschachtelten Schleifen gilt jeder Wert nur für die eine aufgetrennte Schleife; die anderen müssen für sich stabil sein.', ...AC_LIMITS.slice(1), ...LIMITS] }) }
}

/** Innenwiderstand jedes Knotens gegen Masse im Arbeitspunkt (Index = Knotennummer, Masse 0). Sehr groß = der Knoten hängt gleichstrommäßig in der Luft. */
export const nodeResistance = (l: Linear): Float64Array => nodeInfluence(l).ohms
/** dazu gain(i, j): Um wie viel Volt ändert sich Knoten j, wenn etwas Fremdes Knoten i um 1 V verschiebt (Kleinsignal) */
export function nodeInfluence(l: Linear): { ohms: Float64Array; gain: (i: number, j: number) => number } {
  const n = l.size, out = new Float64Array(l.n1 + 1), M = l.A.slice(), I = new Float64Array(n * n)
  for (let i = 0; i < n; i++) I[i * n + i] = 1
  const rs = rowScale(M, n)
  for (let c = 0; c < n; c++) { // Gauß-Jordan mit Spaltenpivot
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]) * rs[r] > Math.abs(M[p * n + c]) * rs[p]) p = r
    if (!(Math.abs(M[p * n + c]) > 1e-18)) return { ohms: out.fill(NaN), gain: () => 0 }
    if (p !== c) rs[p] = rs[c]
    if (p !== c) for (let k = 0; k < n; k++) { let t = M[c * n + k]; M[c * n + k] = M[p * n + k]; M[p * n + k] = t; t = I[c * n + k]; I[c * n + k] = I[p * n + k]; I[p * n + k] = t }
    const d = M[c * n + c]
    for (let k = 0; k < n; k++) { M[c * n + k] /= d; I[c * n + k] /= d }
    for (let r = 0; r < n; r++) { const f = M[r * n + c]; if (r === c || f === 0) continue; for (let k = 0; k < n; k++) { M[r * n + k] -= f * M[c * n + k]; I[r * n + k] -= f * I[c * n + k] } }
  }
  for (let i = 0; i < l.n1; i++) out[i + 1] = Math.abs(I[i * n + i])
  return { ohms: out, gain: (i, j) => i > 0 && j > 0 ? I[(j - 1) * n + i - 1] / I[(i - 1) * n + i - 1] : 0 }
}
