// Strom & Wärme: eine Eingabe „was fließt wo" für Stromdichte und Thermik.
//
// Eingaben (beide Speicherformate wie bisher):
//   - Anschlüsse je Netz (boardlab:current:<name>): Pad als Quelle (optional mit Spannung) oder Last mit Strom in A
//   - Leistung je Bauteil (boardlab:power:<name>, eigene Werte in W; automatisch geschätzte aus autoPower.ts)
// Eine Bauteil-Angabe speist beides: ihre Verlustleistung (W) geht in die Thermik, ihr Strom (A) wird zur Last an
// dem Netz, aus dem das Bauteil versorgt wird – das ist das Netz mit einer Quelle an einem seiner Pads.
// Dazu: Rechnung aller Netze mit Vorgaben, Strom je Leiterbahn aus der Rasterlösung, Treffer unter dem Mauszeiger.
import type { Board, Vec2 } from '../model'
import { simulateCurrent, defaultCurrentSettings, type CurrentResult, type CurrentSettings, type CurrentTerminal } from './solver'
import { ampsFromWatts, type AutoPower } from '../thermal/autoPower'
import { ipc2221Current } from '../checks'
import { arcPoints } from '../geom'

/** Anschlüsse je Netzname (Speicherformat wie bisher) */
export type NetTerms = Record<string, CurrentTerminal[]>

/** Last, die aus der Leistungs- bzw. Stromangabe eines Bauteils entsteht */
export interface PartLoad {
  ref: string
  /** Verlustleistung in W (wirksamer Wert: eigener vor geschätztem) */
  w: number
  /** Strom am Versorgungsnetz in A; fehlt, wenn er sich nicht bestimmen lässt */
  amps?: number
  /** Versorgungsnetz (Name), an dem die Last angesetzt wird */
  net?: string
  pads: string[]
  /** Rechenweg bzw. Grund, warum keine Last entsteht (Klartext) */
  why: string
  /** true: Strom über Annahmen bestimmt (I = P/U oder Wirkungsgrad) – in der Oberfläche als geschätzt kennzeichnen */
  estimated: boolean
}

export interface FlowPlan {
  /** Anschlüsse je Netz für die Stromrechnung: eigene Vorgaben plus Bauteillasten (Feld part gesetzt) */
  terms: Record<string, (CurrentTerminal & { part?: string })[]>
  parts: PartLoad[]
  /** Netze mit Quelle und mindestens einer Last > 0 – diese werden gerechnet */
  ready: string[]
  /** Netze mit Vorgaben, die nicht rechenbar sind, mit Grund */
  open: { net: string; why: string }[]
}

const GND_NAME = /^\/?(GND\w*|[ADP]GND\w*|VSS\w*|0V|MASSE|EARTH|PE)$/i
const de = (v: number, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')

/** Masse-Netz: Spannung 0 aus der Spannungsverfolgung oder typischer Name. */
export function isGroundNet(name: string, volts?: Map<string, number>): boolean {
  return GND_NAME.test(name) || volts?.get(name) === 0
}

/**
 * Führt eigene Anschlüsse und Bauteilangaben zusammen.
 * @param own   eigene Anschlüsse je Netz
 * @param auto  automatisch geschätzte Leistungen (für die Umrechnung W → A)
 * @param eff   wirksame Leistung je Bauteil in W (effectivePowers)
 * @param volts bekannte Netzspannungen je Netzname (für I = P/U und Schaltregler)
 */
export function planFlow(board: Board, own: NetTerms, auto: AutoPower[], eff: Record<string, number>, volts: Map<string, number> = new Map()): FlowPlan {
  const terms: FlowPlan['terms'] = {}
  for (const [net, list] of Object.entries(own)) if (list?.length) terms[net] = list.map(t => ({ ...t }))
  const srcNets = new Set(Object.entries(own).filter(([, l]) => l?.some(t => t.role === 'source')).map(([n]) => n))
  const vNet = (net: string): number | undefined => {
    const s = own[net]?.find(t => t.role === 'source' && t.volts !== undefined && t.volts > 0)
    return s?.volts ?? volts.get(net)
  }
  const autoBy = new Map(auto.map(a => [a.ref, a]))
  const parts: PartLoad[] = []
  for (const [ref, w] of Object.entries(eff)) {
    if (!(w > 0)) continue
    const f = board.footprints.find(x => x.ref === ref && !x.dnp)
    if (!f) continue
    const a = autoBy.get(ref)
    // Versorgungsnetz: Netz des Bauteils mit einer Quelle, ohne Masse und ohne Netze, die das Bauteil selbst speist
    const cand = [...new Set(f.pads.filter(p => p.net && p.type !== 'np_thru').map(p => board.nets[p.net]))]
      .filter(n => srcNets.has(n) && !isGroundNet(n, volts) && !own[n].some(t => t.ref === ref && t.role === 'source'))
    if (!cand.length) { parts.push({ ref, w, pads: [], why: 'hängt an keinem Netz mit Quelle – zählt nur für die Wärme', estimated: false }); continue }
    cand.sort((x, y) => (vNet(y) ?? -1) - (vNet(x) ?? -1))
    const net = cand[0], v = vNet(net)
    // Geschätzter Wert aus dem Strom genau dieses Netzes (Bauteil in Reihe, ungünstig der ganze Netzstrom): Dieser Strom
    // steckt schon in den Lasten des Netzes – noch einmal angesetzt, zählte er doppelt.
    if (a?.currentNet !== undefined && board.nets[a.currentNet] === net && a.w !== undefined && Math.abs(eff[ref] - a.w) < 1e-12) {
      parts.push({ ref, w, net, pads: [], why: `Strom aus der Last von ${net} geschätzt – dort schon enthalten, zählt nur für die Wärme`, estimated: true })
      continue
    }
    let amps: number | undefined, why: string, estimated = true
    if (a?.amp) {
      const i = ampsFromWatts(a.amp, w)
      if (a.supply && v && v > 0) { amps = a.supply.vOut * i / a.supply.eta / v; why = `Eingangsstrom (Paus + Verlust)/Uein = ${de(a.supply.vOut)} V · ${de(i, 3)} A / ${de(a.supply.eta)} / ${de(v)} V` }
      else { amps = i; why = `Strom durch das Bauteil aus ${de(w, 3)} W (${a.amp.what})`; estimated = a.how !== 'berechnet' && a.how !== 'simulation' }
    } else if (v && v > 0) { amps = w / v; why = `I ≈ P/U = ${de(w, 3)} W / ${de(v)} V (geschätzt: gesamte Aufnahme wird zu Wärme)` }
    else why = `Spannung von ${net} unbekannt – Quelle mit Spannung angeben, dann wird aus ${de(w, 3)} W ein Strom`
    const taken = new Set((own[net] ?? []).filter(t => t.ref === ref).map(t => t.pad))
    const pads = [...new Set(f.pads.filter(p => p.net && board.nets[p.net] === net && p.num).map(p => p.num))].filter(p => !taken.has(p))
    if (!pads.length) { parts.push({ ref, w, amps, net, pads, why: 'eigene Vorgabe am Pin gilt', estimated }); continue }
    parts.push({ ref, w, amps, net, pads, why, estimated })
    if (amps === undefined || !(amps > 0)) continue
    const l = terms[net] ?? (terms[net] = [])
    for (const pad of pads) l.push({ ref, pad, role: 'load', current: amps / pads.length, part: ref })
  }
  const ready: string[] = [], open: FlowPlan['open'] = []
  for (const [net, list] of Object.entries(terms)) {
    const src = list.some(t => t.role === 'source'), load = list.some(t => t.role === 'load' && t.current > 0)
    if (src && load) ready.push(net)
    else if (list.length) open.push({ net, why: !src ? 'keine Quelle' : 'keine Last mit Strom' })
  }
  return { terms, parts, ready, open }
}

/** Ströme aller rechenbaren Netze; Fehler je Netz werden gesammelt, nicht geworfen. */
export function simulateNets(board: Board, terms: Record<string, CurrentTerminal[]>, nets: string[], settings: CurrentSettings = defaultCurrentSettings,
  onProgress?: (f: number) => void): { results: CurrentResult[]; errors: { net: string; message: string }[] } {
  const results: CurrentResult[] = [], errors: { net: string; message: string }[] = []
  nets.forEach((net, k) => {
    try { results.push(simulateCurrent(board, net, terms[net] ?? [], settings, f => onProgress?.((k + f) / nets.length))) }
    catch (e) { errors.push({ net, message: (e as Error).message }) }
  })
  onProgress?.(1)
  return { results, errors }
}

/** Strom einer Leiterbahn, aus der Rasterlösung gemittelt */
export interface TrackFlow {
  /** Index in board.tracks */
  i: number
  net: string; layer: string
  /** Stromdichte in A/mm² (Median längs der Bahn) */
  j: number
  /** Strom in A = j · Breite · Kupferdicke (Näherung) */
  amps: number
  /** Spannungsabfall gegen die Quelle in V (Mittel) */
  drop: number
  w: number; t: number; outer: boolean
  /** was die Bahn nach IPC-2221 bei 10 K Erwärmung trägt (A) */
  cap10: number
  /** Erwärmung nach IPC-2221 in K (geschätzt) */
  rise: number
}

/** Erwärmung in K, bei der die Bahn den Strom nach IPC-2221 trägt (Umkehrung von ipc2221Current). */
export function ipc2221Rise(I: number, w: number, t: number, outer = true): number {
  if (!(I > 0)) return 0
  const areaMil2 = (w / 0.0254) * (t / 0.0254)
  return Math.pow(I / ((outer ? 0.048 : 0.024) * Math.pow(areaMil2, 0.725)), 1 / 0.44)
}

export function trackFlows(board: Board, results: CurrentResult[], outerCopperOz?: number): TrackFlow[] {
  const byNet = new Map(results.map(r => [r.net, r]))
  const outerL = (l: string) => l === board.copperLayers[0] || l === board.copperLayers[board.copperLayers.length - 1]
  const out: TrackFlow[] = []
  board.tracks.forEach((tr, i) => {
    const r = byNet.get(board.nets[tr.net]); if (!r || !(tr.w > 0)) return
    const f = r.layers.find(l => l.layer === tr.layer); if (!f) return
    const outer = outerL(tr.layer)
    const t = outer && outerCopperOz ? outerCopperOz * 0.035 : board.copperThickness[tr.layer] ?? 0.035
    const pts = tr.m ? arcPoints(tr.a, tr.m, tr.b, Math.max(0.1, r.dx)) : [tr.a, tr.b]
    const js: number[] = [], vs: number[] = []
    let len = 0
    for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y)
    const n = Math.max(3, Math.min(60, Math.ceil(len / r.dx)))
    for (let s = 0; s < n; s++) {
      // Enden auslassen: dort mischt sich das Pad bzw. die Nachbarbahn ein
      const p = along(pts, len, 0.15 + 0.7 * (s + 0.5) / n)
      const ci = Math.floor((p.x - r.ox) / r.dx), cj = Math.floor((p.y - r.oy) / r.dx)
      if (ci < 0 || cj < 0 || ci >= r.nx || cj >= r.ny) continue
      const c = cj * r.nx + ci
      if (Number.isNaN(f.v[c])) continue
      js.push(f.j[c]); vs.push(-f.v[c])
    }
    if (!js.length) return
    js.sort((a, b) => a - b)
    const j = js[js.length >> 1], amps = j * tr.w * t
    out.push({ i, net: r.net, layer: tr.layer, j, amps, drop: vs.reduce((s, v) => s + v, 0) / vs.length, w: tr.w, t, outer, cap10: ipc2221Current(tr.w, t, 10, outer), rise: ipc2221Rise(amps, tr.w, t, outer) })
  })
  return out
}

function along(pts: Vec2[], len: number, f: number): Vec2 {
  let d = f * len
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k], l = Math.hypot(b.x - a.x, b.y - a.y)
    if (d <= l || k === pts.length - 1) { const u = l ? Math.min(1, d / l) : 0; return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u } }
    d -= l
  }
  return pts[0]
}

export type FlowHit =
  | { kind: 'pad'; ref: string; pad: string; net: string; at: Vec2 }
  | { kind: 'track'; i: number; net: string; flow?: TrackFlow }

/** Was liegt an der Stelle pt auf der Lage layer: zuerst Pads, dann Leiterbahnen. */
export function hitFlow(board: Board, flows: TrackFlow[], pt: Vec2, layer: string, tol = 0.15): FlowHit | null {
  let best: FlowHit | null = null, bd = Infinity
  for (const f of board.footprints) for (const p of f.pads) {
    if (!p.net || !p.num || !f.ref || !(p.layers.includes(layer) || p.type === 'thru')) continue
    // Abstand zum gedrehten Rechteck des Pads
    const c = Math.cos(-p.rot * Math.PI / 180), s = Math.sin(-p.rot * Math.PI / 180)
    const dx = pt.x - p.at.x, dy = pt.y - p.at.y
    const lx = Math.abs(dx * c - dy * s) - p.size.x / 2, ly = Math.abs(dx * s + dy * c) - p.size.y / 2
    const d = Math.hypot(Math.max(0, lx), Math.max(0, ly))
    if (d <= tol && d < bd) { bd = d; best = { kind: 'pad', ref: f.ref, pad: p.num, net: board.nets[p.net], at: p.at } }
  }
  if (best) return best
  const byTrack = new Map(flows.map(f => [f.i, f]))
  board.tracks.forEach((t, i) => {
    if (!t.net || t.layer !== layer) return
    const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k], ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey
      const u = l2 ? Math.max(0, Math.min(1, ((pt.x - a.x) * ex + (pt.y - a.y) * ey) / l2)) : 0
      const d = Math.hypot(pt.x - (a.x + u * ex), pt.y - (a.y + u * ey)) - t.w / 2
      if (d <= tol && d < bd) { bd = d; best = { kind: 'track', i, net: board.nets[t.net], flow: byTrack.get(i) } }
    }
  })
  return best
}

/** Rolle eines Pads in den eigenen Anschlüssen setzen (null = offen). Leere Netze verschwinden aus der Liste. */
export function setTerminal(own: NetTerms, net: string, ref: string, pad: string,
  t: { role: 'source'; volts?: number } | { role: 'load'; current: number } | null): NetTerms {
  const out: NetTerms = {}
  for (const [n, l] of Object.entries(own)) {
    const rest = (l ?? []).filter(x => !(n === net && x.ref === ref && x.pad === pad))
    if (rest.length || n !== net) out[n] = rest
  }
  if (t) {
    const term: CurrentTerminal = t.role === 'source' ? { ref, pad, role: 'source', current: 0, ...(t.volts !== undefined && t.volts > 0 ? { volts: t.volts } : {}) } : { ref, pad, role: 'load', current: Math.max(0, t.current) }
    out[net] = [...(out[net] ?? []), term]
  }
  for (const n of Object.keys(out)) if (!out[n].length) delete out[n]
  return out
}
