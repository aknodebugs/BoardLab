// EMV-Analyse aus der Layoutgeometrie.
//
// Keine Feldsimulation: geprüft wird, was erfahrungsgemäß über Bestehen oder Durchfallen entscheidet –
// hat jede Leiterbahn eine durchgehende Bezugsfläche für ihren Rückstrom, wie groß sind die Stromschleifen,
// sitzen die Abblockkondensatoren nah genug, passt der Lagenaufbau. Dazu ein Abstands-Check zwischen
// Netzspannung und Kleinspannung (Sicherheit).
import type { Board, Footprint, Vec2 } from '../model'
import type { Finding } from '../checks'
import { Raster } from '../raster'
import { arcPoints, padPolygon, polyArea } from '../geom'
import { railVoltage } from '../parts/resolve'
import { findSeed } from '../parts/db'
import { analyzeHotLoops, type HotLoop } from './hotLoop'

export type RefStatus = 'ok' | 'far' | 'none' | 'mains'
export interface EmcSegment { layer: string; a: Vec2; b: Vec2; w: number; net: number; status: RefStatus }
export interface NetEmc {
  net: number; name: string
  length: number          // mm Leiterbahnlänge
  unref: number           // mm ohne Bezugsfläche in der Nähe
  gaps: number            // Anzahl Unterbrechungen der Bezugsfläche entlang der Bahn
  loopArea: number        // mm² Schleifenfläche Hin-/Rückleiter
  loopIdeal: number       // mm² mit durchgehender Masselage 0,2 mm unter der Bahn
  layerChanges: number
}
export interface DecapInfo { ref: string; value: string; rail: string; pad: string; at: Vec2; cap?: string; capAt?: Vec2; capValue?: string; distance: number; bulkOnly: boolean }
export interface LayerInfo { name: string; coverage: number; trackLength: number; role: 'Fläche' | 'Signal' | 'gemischt'; refNets: string[] }
export interface MainsInfo { nets: string[]; minClearance: number; a: Vec2; b: Vec2; layer: string; other: string }
export interface EmcResult {
  dx: number; ox: number; oy: number; nx: number; ny: number
  returnNets: string[]
  segments: EmcSegment[]
  nets: NetEmc[]
  totalLength: number; unrefLength: number; gaps: number
  loopArea: number; loopIdeal: number
  layers: LayerInfo[]
  stackVerdict: { level: 'ok' | 'warn' | 'error'; title: string; text: string }
  decaps: DecapInfo[]
  mains?: MainsInfo
  /** Schaltschleifen der Schaltregler (Hot-Loop, siehe hotLoop.ts) */
  hotLoops: HotLoop[]
  findings: Finding[]
  ms: number
}

const GND_RE = /^\/?(GND|AGND|DGND|PGND|SGND|VSS|0V|EARTH|MASSE)/i
const f1 = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })

/** Exakte euklidische Distanztransformation (Felzenszwalb): Abstand jeder Zelle zur nächsten gesetzten Zelle, in Zellen. */
export function distanceTransform(mask: Uint8Array, nx: number, ny: number): Float32Array {
  const INF = 1e20
  const n = Math.max(nx, ny)
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n)
  const out = new Float64Array(nx * ny)
  const edt1 = (len: number) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF
    for (let q = 1; q < len; q++) {
      let s: number
      do { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p) } while (s <= z[k] && --k >= 0)
      k++; v[k] = q; z[k] = s; z[k + 1] = INF
    }
    k = 0
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p] }
  }
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) f[j] = mask[j * nx + i] ? 0 : INF
    edt1(ny)
    for (let j = 0; j < ny; j++) out[j * nx + i] = d[j]
  }
  const res = new Float32Array(nx * ny)
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) f[i] = out[j * nx + i]
    edt1(nx)
    for (let i = 0; i < nx; i++) res[j * nx + i] = Math.sqrt(d[i])
  }
  return res
}

/** Kupfer eines oder mehrerer Netze auf einer Lage rastern. */
function rasterNets(board: Board, layer: string, r: Raster, pick: (net: number) => boolean, zonesOnly = false) {
  for (const z of board.zones) if (z.layer === layer && pick(z.net)) z.polys.forEach((p, i) => r.fillRings([p, ...(z.holes?.[i] ?? [])]))
  if (zonesOnly) return
  for (const t of board.tracks) {
    if (t.layer !== layer || !pick(t.net)) continue
    if (t.m) { const p = arcPoints(t.a, t.m, t.b, 0.2); for (let i = 1; i < p.length; i++) r.thickLine(p[i - 1], p[i], Math.max(t.w, r.ppm ? 1.2 / r.ppm : t.w)) }
    else r.thickLine(t.a, t.b, Math.max(t.w, 1.2 / r.ppm))
  }
  for (const v of board.vias) if (pick(v.net)) r.fillCircle(v.at, Math.max(v.d / 2, 0.6 / r.ppm))
  for (const f of board.footprints) for (const p of f.pads) if (p.type !== 'np_thru' && p.layers.includes(layer) && pick(p.net)) r.fillPoly(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, Math.max(0, 0.6 / r.ppm - Math.min(p.size.x, p.size.y) / 2)))
}

/** Lagenhöhen (mm ab Oberseite): außen 0,2 mm Prepreg bei Multilayer, sonst gleichmäßig. */
function layerZ(board: Board): number[] {
  const L = board.copperLayers.length, T = board.thickness
  if (L <= 1) return [0]
  if (L === 2) return [0, T]
  const z = [0, 0.2]
  const core = T - 0.4
  for (let i = 2; i < L - 2; i++) z.push(0.2 + core * (i - 1) / (L - 3))
  z.push(T - 0.2, T)
  return z.slice(0, L)
}

/** Netze, die Netzspannung führen: am Namen oder an Bauteilwerten erkannt, über Sicherungen/Varistoren fortgesetzt. */
export function mainsNets(board: Board): Set<number> {
  const set = new Set<number>()
  board.nets.forEach((n, i) => { if (i && /^\/?(L\d?|N|PE|AC[-_/]?[LN]?|LINE|NEUTRAL|MAINS|NETZ|PHASE|230V|240V|120V)(_|$|\b)/i.test(n)) set.add(i) })
  const isMainsPart = (f: Footprint) => /(1[12]0|2[34]0)\s*V|\bL\s*\/\s*N\b|MAINS|NETZSPANNUNG/i.test(f.value)
  for (const f of board.footprints) if (isMainsPart(f)) for (const p of f.pads) if (p.net) set.add(p.net)
  // Sicherungen, Varistoren, Entstörkondensatoren und Drosseln direkt am Netz reichen die Netzspannung weiter
  let grew = true
  while (grew) {
    grew = false
    for (const f of board.footprints) {
      if (!/^(F|RV|VDR|MOV|NTC|L|FL|CX)\d/i.test(f.ref) || f.pads.length > 4) continue
      if (f.pads.some(p => set.has(p.net))) for (const p of f.pads) if (p.net && !set.has(p.net) && !GND_RE.test(board.nets[p.net])) { set.add(p.net); grew = true }
    }
  }
  return set
}

export function analyzeEmc(board: Board, onProgress?: (f: number) => void): EmcResult {
  const t0 = Date.now()
  const pad = 1
  const W = board.bbox.maxX - board.bbox.minX + 2 * pad, H = board.bbox.maxY - board.bbox.minY + 2 * pad
  const dx = Math.max(0.1, Math.sqrt(W * H / 900000))
  const nx = Math.ceil(W / dx), ny = Math.ceil(H / dx), n2 = nx * ny
  const ox = board.bbox.minX - pad, oy = board.bbox.minY - pad
  const layers = board.copperLayers, L = layers.length
  const z = layerZ(board)
  const boardArea = Math.abs(polyArea(board.outline[0])) - board.outline.slice(1).reduce((s, h) => s + Math.abs(polyArea(h)), 0)
  const mains = mainsNets(board)
  const findings: Finding[] = []

  // ---------- Rückleiter bestimmen ----------
  const zoneArea = new Map<number, number>()
  for (const zn of board.zones) zn.polys.forEach((p, i) => { let a = Math.abs(polyArea(p)); for (const h of zn.holes?.[i] ?? []) a -= Math.abs(polyArea(h)); zoneArea.set(zn.net, (zoneArea.get(zn.net) ?? 0) + a) })
  const ret = new Set<number>()
  board.nets.forEach((n, i) => { if (i && (GND_RE.test(n) || railVoltage(n) === 0)) ret.add(i) })
  if (!ret.size) {
    const best = [...zoneArea].filter(([n]) => n > 0).sort((a, b) => b[1] - a[1])[0]
    if (best) { ret.add(best[0]); findings.push({ severity: 'info', category: 'EMV', title: `Kein Massenetz am Namen erkannt – „${board.nets[best[0]]}" als Rückleiter angenommen`, detail: 'Das Netz mit der größten Kupferfläche wird als Bezugspotential verwendet.' }) }
  }
  // Versorgungsflächen wirken hochfrequent ebenfalls als Bezug (über die Abblockkondensatoren)
  const ref = new Set(ret)
  for (const [n, a] of zoneArea) if (n > 0 && !mains.has(n) && a > boardArea * 0.15) ref.add(n)
  const returnNets = [...ret].map(n => board.nets[n])

  // ---------- Raster: Bezugskupfer je Lage und Abstand dazu ----------
  const mk = () => new Raster(nx, ny, ox, oy, 1 / dx)
  const dist: Float32Array[] = []
  const layerInfo: LayerInfo[] = []
  layers.forEach((layer, li) => {
    const all = mk(); rasterNets(board, layer, all, n => ref.has(n))
    dist.push(distanceTransform(all.data, nx, ny))
    const zn = mk(); rasterNets(board, layer, zn, n => n > 0 && !mains.has(n), true)
    let c = 0; for (let i = 0; i < n2; i++) c += zn.data[i]
    const coverage = Math.min(1, c * dx * dx / boardArea)
    const trackLength = board.tracks.filter(t => t.layer === layer && !ref.has(t.net)).reduce((s, t) => s + Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), 0)
    const refNets = [...new Set(board.zones.filter(q => q.layer === layer && ref.has(q.net)).map(q => board.nets[q.net]))]
    layerInfo.push({ name: layer, coverage, trackLength, role: coverage > 0.6 && trackLength < 0.15 * Math.sqrt(boardArea) * 4 ? 'Fläche' : coverage > 0.35 ? 'gemischt' : 'Signal', refNets })
    onProgress?.(0.5 * (li + 1) / L)
  })
  const hasRef = ref.size > 0

  // ---------- Leiterbahnen abtasten ----------
  const NEAR = 1.0 // mm: Bezugskupfer seitlich näher als das gilt als „unter der Bahn"
  const segments: EmcSegment[] = []
  const perNet = new Map<number, NetEmc>()
  const netOf = (n: number): NetEmc => {
    let e = perNet.get(n)
    if (!e) { e = { net: n, name: board.nets[n] || '(ohne Netz)', length: 0, unref: 0, gaps: 0, loopArea: 0, loopIdeal: 0, layerChanges: 0 }; perNet.set(n, e) }
    return e
  }
  const step = Math.max(dx, 0.15)
  const gapRun = new Map<number, number>()
  for (const t of board.tracks) {
    const li = layers.indexOf(t.layer)
    if (li < 0) continue
    const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.3) : [t.a, t.b]
    if (mains.has(t.net)) { for (let i = 1; i < pts.length; i++) segments.push({ layer: t.layer, a: pts[i - 1], b: pts[i], w: t.w, net: t.net, status: 'mains' }); continue }
    if (ref.has(t.net) || !t.net) continue
    const e = netOf(t.net)
    for (let s = 1; s < pts.length; s++) {
      const a = pts[s - 1], b = pts[s], len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len < 1e-6) continue
      const m = Math.max(1, Math.ceil(len / step)), ds = len / m
      let runStart = a, runStatus: RefStatus | null = null
      for (let k = 0; k < m; k++) {
        const tt = (k + 0.5) / m, x = a.x + (b.x - a.x) * tt, y = a.y + (b.y - a.y) * tt
        const ci = Math.min(nx - 1, Math.max(0, Math.floor((x - ox) / dx))), cj = Math.min(ny - 1, Math.max(0, Math.floor((y - oy) / dx)))
        const c = cj * nx + ci
        // bester Rückweg: Lage mit dem kleinsten Abstand aus Lagenabstand und seitlichem Versatz
        let best = Infinity, bestSide = Infinity
        for (let l = 0; l < L; l++) {
          const side = dist[l][c] * dx, h = Math.abs(z[l] - z[li])
          if (l === li && side < t.w / 2 + 0.05) continue
          const dd = Math.hypot(h, side)
          if (dd < best) best = dd
          if (l !== li && side < bestSide) bestSide = side
        }
        if (!Number.isFinite(best)) best = Math.sqrt(boardArea) / 2
        const status: RefStatus = !hasRef ? 'none' : bestSide <= NEAR ? 'ok' : bestSide <= 4 ? 'far' : 'none'
        e.length += ds; e.loopArea += ds * best; e.loopIdeal += ds * 0.2
        if (status !== 'ok') e.unref += ds
        // eine Unterbrechung zählt erst ab 2 mm Länge – kürzere Lücken (Pad-Freistellungen) überbrückt der Rückstrom problemlos
        if (status !== 'ok') { const before = gapRun.get(t.net) ?? 0; gapRun.set(t.net, before + ds); if (before < 2 && before + ds >= 2) e.gaps++ } else gapRun.set(t.net, 0)
        if (status !== runStatus) {
          const p = { x: a.x + (b.x - a.x) * k / m, y: a.y + (b.y - a.y) * k / m }
          if (runStatus) segments.push({ layer: t.layer, a: runStart, b: p, w: t.w, net: t.net, status: runStatus })
          runStart = p; runStatus = status
        }
      }
      if (runStatus) segments.push({ layer: t.layer, a: runStart, b, w: t.w, net: t.net, status: runStatus })
    }
  }
  for (const v of board.vias) if (perNet.has(v.net)) perNet.get(v.net)!.layerChanges++
  const nets = [...perNet.values()].sort((a, b) => b.loopArea - a.loopArea)
  const totalLength = nets.reduce((s, e) => s + e.length, 0), unrefLength = nets.reduce((s, e) => s + e.unref, 0)
  const gaps = nets.reduce((s, e) => s + e.gaps, 0)
  const loopArea = nets.reduce((s, e) => s + e.loopArea, 0), loopIdeal = nets.reduce((s, e) => s + e.loopIdeal, 0)
  onProgress?.(0.7)

  // ---------- Abblockkondensatoren ----------
  const decaps: DecapInfo[] = []
  const isRail = (n: number) => n > 0 && !ret.has(n) && !mains.has(n) && ((railVoltage(board.nets[n]) ?? 0) > 0 || /^\/?(VCC|VDD|VBUS|VIN|VBAT|AVCC|AVDD|VREF|\+)/i.test(board.nets[n]))
  const caps = board.footprints.filter(f => /^C\d/i.test(f.ref) && f.pads.length === 2)
  const capFarad = (v: string): number | undefined => { const m = v.replace(',', '.').match(/(\d+(?:\.\d+)?)\s*([pnuµm])F?/i); if (!m) return undefined; return +m[1] * ({ p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3 } as Record<string, number>)[m[2].toLowerCase()] }
  for (const f of board.footprints) {
    if (!/^(U|IC|A|MOD)\d/i.test(f.ref) || f.pads.length < 4) continue
    // Fertige Module und Controller-Boards bringen ihre Abblockkondensatoren selbst mit
    if (/ESP|DEVKIT|SUPERMINI|MODUL|ARDUINO|NANO|PICO|WROOM|D1.?MINI|K78\d\d|IRM-/i.test(f.value + ' ' + f.lib)) continue
    // Spannungsregler brauchen Ein-/Ausgangskondensatoren nach Datenblatt, keine HF-Abblockung am Pin
    const cls = findSeed(f.value)?.cls
    if (cls === 'ldo' || cls === 'switcher' || cls === 'psu') continue
    const byRail = new Map<number, DecapInfo>()
    for (const p of f.pads) {
      if (!isRail(p.net)) continue
      let bestD = Infinity, best: Footprint | undefined, bestAt: Vec2 | undefined, hf = false
      for (const c of caps) {
        const pr = c.pads.find(q => q.net === p.net), pg = c.pads.find(q => ret.has(q.net))
        if (!pr || !pg) continue
        const d = Math.hypot(pr.at.x - p.at.x, pr.at.y - p.at.y)
        const far = capFarad(c.value)
        const isHf = far === undefined || far <= 2.2e-6
        // ein HF-tauglicher Keramikkondensator in der Nähe zählt mehr als ein näherer Elko
        if ((isHf && (!hf || d < bestD)) || (!hf && d < bestD)) { if (isHf || !hf) { bestD = d; best = c; bestAt = pr.at; hf = isHf } }
      }
      const info: DecapInfo = { ref: f.ref, value: f.value, rail: board.nets[p.net], pad: p.num, at: p.at, cap: best?.ref, capAt: bestAt, capValue: best?.value, distance: bestD, bulkOnly: !!best && !hf }
      const cur = byRail.get(p.net)
      if (!cur || info.distance > cur.distance) byRail.set(p.net, info) // ungünstigster Versorgungspin je Schiene
    }
    for (const d of byRail.values()) decaps.push(d)
  }
  decaps.sort((a, b) => b.distance - a.distance)
  for (const d of decaps) {
    if (!d.cap) findings.push({ severity: 'error', category: 'EMV', title: `${d.ref}: kein Abblockkondensator an ${d.rail}`, detail: `${d.value || d.ref} hat an ${d.rail} keinen Kondensator gegen Masse. Je Versorgungspin 100 nF Keramik direkt am Pin vorsehen.`, at: d.at, refs: [d.ref] })
    else if (d.bulkOnly) findings.push({ severity: 'warn', category: 'EMV', title: `${d.ref}: an ${d.rail} nur ein großer Kondensator`, detail: `Nächster Kondensator ist ${d.cap} (${d.capValue}) in ${f1(d.distance)} mm. Große Kondensatoren wirken bei hohen Frequenzen kaum – zusätzlich 100 nF Keramik direkt am Pin.`, at: d.at, refs: [d.ref, d.cap] })
    else if (d.distance > 8) findings.push({ severity: 'warn', category: 'EMV', title: `${d.ref}: Abblockkondensator ${d.cap} ist ${f1(d.distance)} mm entfernt`, detail: `Pin ${d.pad} an ${d.rail}. Über 8 mm Zuleitung verliert der Kondensator bei hohen Frequenzen seine Wirkung – näher an den Pin setzen (Ziel unter 3 mm).`, at: d.at, refs: [d.ref, d.cap] })
    else if (d.distance > 4) findings.push({ severity: 'info', category: 'EMV', title: `${d.ref}: Abblockkondensator ${d.cap} in ${f1(d.distance)} mm`, detail: `Pin ${d.pad} an ${d.rail}. Funktioniert, näher wäre besser (Ziel unter 3 mm).`, at: d.at, refs: [d.ref, d.cap] })
  }

  // ---------- Netzspannung ↔ Kleinspannung ----------
  let mainsInfo: MainsInfo | undefined
  if (mains.size) {
    let min = Infinity, at: Vec2 = { x: 0, y: 0 }, lay = layers[0], other = 0
    for (const layer of layers) {
      const m = mk(); rasterNets(board, layer, m, n => mains.has(n))
      if (!m.data.some(v => v)) continue
      const d = distanceTransform(m.data, nx, ny)
      const o = new Uint16Array(n2) // Netznummer + 1 des fremden Kupfers
      const others = [...new Set([...board.tracks.filter(t => t.layer === layer).map(t => t.net), ...board.zones.filter(q => q.layer === layer).map(q => q.net), ...board.footprints.flatMap(f => f.pads.filter(p => p.layers.includes(layer)).map(p => p.net))])].filter(n => !mains.has(n))
      for (const n of others) { const r = mk(); rasterNets(board, layer, r, q => q === n); for (let i = 0; i < n2; i++) if (r.data[i]) o[i] = n + 1 }
      for (let i = 0; i < n2; i++) if (o[i] && d[i] < min) { min = d[i]; at = { x: ox + (i % nx + 0.5) * dx, y: oy + (Math.floor(i / nx) + 0.5) * dx }; lay = layer; other = o[i] - 1 }
    }
    if (Number.isFinite(min)) {
      const clearance = Math.max(0, (min - 1) * dx) // eine Zelle Sicherheitsabzug für die Rasterung
      // nächstgelegenen Punkt des Netzspannungskupfers für die Markierung suchen
      let b = at, bd = Infinity
      const near = (p: Vec2) => { const q = Math.hypot(p.x - at.x, p.y - at.y); if (q < bd) { bd = q; b = p } }
      for (const t of board.tracks) if (mains.has(t.net) && t.layer === lay) { near(t.a); near(t.b); near({ x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }) }
      for (const f of board.footprints) for (const p of f.pads) if (mains.has(p.net) && p.layers.includes(lay)) near(p.at)
      mainsInfo = { nets: [...mains].map(n => board.nets[n]), minClearance: clearance, a: at, b, layer: lay, other: board.nets[other] || 'unverbundenes Kupfer' }
      const where = `auf ${lay} bei x = ${f1(at.x)} / y = ${f1(at.y)} mm, zum Netz ${mainsInfo.other}`
      if (clearance < 3) findings.push({ severity: 'error', category: 'Sicherheit', title: `Netzspannung nur ${f1(clearance)} mm von Kleinspannung entfernt`, detail: `Engste Stelle ${where}. Für 230 V sind mindestens 3 mm (Basisisolierung) nötig, für berührbare Kleinspannung üblich 6 mm oder mehr. Abstand vergrößern oder Frässchlitz vorsehen.`, at })
      else if (clearance < 6) findings.push({ severity: 'warn', category: 'Sicherheit', title: `Netzspannung ${f1(clearance)} mm von Kleinspannung entfernt`, detail: `Engste Stelle ${where}. Reicht für Basisisolierung; ist die Kleinspannungsseite berührbar (USB, Stecker, Taster), sind üblich 6 mm oder mehr gefordert (verstärkte Isolierung).`, at })
      else findings.push({ severity: 'ok', category: 'Sicherheit', title: `Abstand Netzspannung ↔ Kleinspannung ${f1(clearance)} mm`, detail: `Engste Stelle ${where}. Liegt über den üblichen 6 mm.`, at })
    }
  }
  onProgress?.(0.9)

  // ---------- Bewertung ----------
  const unrefShare = totalLength > 0 ? unrefLength / totalLength : 0
  const factor = loopIdeal > 0 ? loopArea / loopIdeal : 1
  const fast = board.footprints.some(f => /STM32|ESP|ATMEGA|RP2040|NRF|USB|WROOM|SUPERMINI|DEVKIT|LM2596|MP1584|K78/i.test(f.value + ' ' + f.lib))
  if (!hasRef) findings.push({ severity: 'error', category: 'EMV', title: 'Keine Massefläche vorhanden', detail: 'Die Platine hat kein flächiges Bezugspotential. Jeder Signalstrom sucht sich seinen Rückweg über Leiterbahnen – große Schleifen, hohe Abstrahlung und Störempfindlichkeit. Mindestens eine Seite als durchgehende Massefläche gießen.' })
  else {
    if (unrefShare > 0.25) findings.push({ severity: unrefShare > 0.5 ? 'error' : 'warn', category: 'EMV', title: `${Math.round(unrefShare * 100)} % der Signalbahnlänge ohne Bezugsfläche`, detail: `${f1(unrefLength, 0)} von ${f1(totalLength, 0)} mm verlaufen nicht über einer Masse- oder Versorgungsfläche. Der Rückstrom muss einen Umweg nehmen. Im Bild rot bzw. orange markiert.` })
    else if (unrefShare > 0.08) findings.push({ severity: 'warn', category: 'EMV', title: `${Math.round(unrefShare * 100)} % der Signalbahnlänge ohne Bezugsfläche`, detail: `${f1(unrefLength, 0)} von ${f1(totalLength, 0)} mm. Im Bild rot bzw. orange markiert.` })
    else if (totalLength > 0) findings.push({ severity: 'ok', category: 'EMV', title: 'Signalbahnen laufen fast durchgehend über einer Bezugsfläche', detail: `Nur ${f1(unrefLength, 0)} von ${f1(totalLength, 0)} mm ohne Bezug.` })
    if (gaps > 0) findings.push({ severity: gaps > 6 ? 'warn' : 'info', category: 'EMV', title: `${gaps} Stelle(n), an denen eine Bahn die Bezugsfläche verlässt`, detail: 'Typisch sind Schlitze in der Massefläche, die durch Leiterbahnen auf der Gegenseite entstehen. Betroffen vor allem: ' + nets.filter(e => e.gaps).slice(0, 6).map(e => `${e.name} (${e.gaps})`).join(', ') + '.' })
  }
  for (const e of nets.slice(0, 3)) if (e.loopArea > 150 && e.loopArea > e.loopIdeal * 8) findings.push({ severity: 'warn', category: 'EMV', title: `Netz ${e.name}: große Stromschleife (${f1(e.loopArea, 0)} mm²)`, detail: `${f1(e.length, 0)} mm Bahnlänge, davon ${f1(e.unref, 0)} mm ohne Bezugsfläche. Mit durchgehender Masse direkt darunter wären es ${f1(e.loopIdeal, 0)} mm².` })

  let stackVerdict: EmcResult['stackVerdict']
  const best = Math.max(0, ...layerInfo.map(l => l.coverage))
  if (L <= 2) {
    if (!hasRef || best < 0.3) stackVerdict = { level: 'error', title: 'Massefläche fehlt', text: `Größte Flächenbelegung ${Math.round(best * 100)} %. Erst eine Seite als Massefläche gießen – das bringt mehr als jede zusätzliche Lage.` }
    else if (unrefShare > 0.15 || gaps > 6) stackVerdict = { level: 'warn', title: fast && unrefShare > 0.15 ? 'Zwei Lagen sind hier knapp – vier Lagen empfehlenswert' : 'Zwei Lagen reichen, die Massefläche hat aber Lücken', text: `Die Massefläche ist zu ${Math.round(best * 100)} % belegt, aber ${Math.round(unrefShare * 100)} % der Signallänge haben keinen Bezug. Mit einer durchgehenden Masselage direkt unter den Signalen (4 Lagen, 0,2 mm Abstand) sinkt die Schleifenfläche von ${f1(loopArea, 0)} auf ${f1(loopIdeal, 0)} mm² – Faktor ${f1(factor, 0)}.${fast ? ' Auf der Platine sitzen schnelle Bausteine (Controller, Funk, Schaltregler oder USB), bei denen sich das lohnt.' : ' Ohne schnelle Signale genügt es meist, die Schlitze in der Massefläche zu schließen.'}` }
    else stackVerdict = { level: 'ok', title: 'Zwei Lagen sind in Ordnung', text: `Die Massefläche ist zu ${Math.round(best * 100)} % belegt und liegt unter fast allen Signalen. Vier Lagen würden die Schleifenfläche weiter senken (Faktor ${f1(factor, 0)}, weil die Fläche dann 0,2 statt ${f1(board.thickness, 1)} mm unter den Bahnen liegt) – nötig ist das erst bei schnellen Schnittstellen oder wenn eine Messung Probleme zeigt.` }
  } else {
    const sigNoPlane = layerInfo.filter((l, i) => l.role !== 'Fläche' && l.trackLength > 0 && ![i - 1, i + 1].some(k => layerInfo[k]?.role === 'Fläche'))
    if (sigNoPlane.length) stackVerdict = { level: 'warn', title: 'Signallage ohne benachbarte Flächenlage', text: `${sigNoPlane.map(l => l.name).join(', ')} hat keine Masse- oder Versorgungsfläche direkt daneben. Lagenfolge so wählen, dass jede Signallage an einer durchgehenden Fläche liegt (z. B. Signal – Masse – Versorgung – Signal).` }
    else stackVerdict = { level: unrefShare > 0.15 ? 'warn' : 'ok', title: unrefShare > 0.15 ? 'Lagenfolge passt, die Flächen haben aber Lücken' : 'Lagenaufbau ist in Ordnung', text: `Jede Signallage liegt an einer Flächenlage. ${Math.round(unrefShare * 100)} % der Signallänge ohne Bezug, Schleifenfläche ${f1(loopArea, 0)} mm² (ideal ${f1(loopIdeal, 0)} mm²).` }
  }
  // ---------- Schaltschleifen der Schaltregler ----------
  let hotLoops: HotLoop[] = []
  try { const hl = analyzeHotLoops(board); hotLoops = hl.loops; findings.push(...hl.findings) }
  catch (e) { findings.push({ severity: 'info', category: 'EMV', title: 'Schaltschleifen nicht geprüft', detail: `Die Schleifenprüfung der Schaltregler ist fehlgeschlagen: ${(e as Error).message}` }) }
  onProgress?.(1)
  const order = { error: 0, warn: 1, info: 2, ok: 3 }
  findings.sort((a, b) => order[a.severity] - order[b.severity])
  return { dx, ox, oy, nx, ny, returnNets, segments, nets, totalLength, unrefLength, gaps, loopArea, loopIdeal, layers: layerInfo, stackVerdict, decaps, mains: mainsInfo, hotLoops, findings, ms: Date.now() - t0 }
}

/** Überschlag der Abstrahlung einer Stromschleife (Gegentakt) nach Ott: trapezförmiges Signal, Messabstand 3 m. */
export interface EmissionEstimate { worstFreq: number; worstLevel: number; limit: number; margin: number; maxArea: number }
export function estimateEmission(areaMm2: number, freqHz: number, currentA: number, riseNs: number, duty = 0.5): EmissionEstimate | undefined {
  if (!(areaMm2 > 0 && freqHz > 0 && currentA > 0)) return undefined
  const A = areaMm2 * 1e-6, r = 3, tr = Math.max(0.1, riseNs) * 1e-9
  const sinc = (x: number) => Math.abs(x) < 1e-9 ? 1 : Math.sin(x) / x
  let worst = -Infinity, wf = 0, wl = 40
  for (let n = 1; n * freqHz <= 1e9 && n <= 4000; n++) {
    const f = n * freqHz
    if (f < 30e6) continue
    // Einhüllende der Oberwellen: fällt mit 20 dB/Dekade ab 1/(π·τ), mit 40 dB/Dekade ab 1/(π·tr)
    const In = 2 * currentA * duty * Math.min(1, Math.abs(1 / (Math.PI * n * duty))) * Math.min(1, Math.abs(1 / (Math.PI * f * tr))) * (n === 1 ? Math.abs(sinc(Math.PI * duty)) / Math.min(1, 1 / (Math.PI * duty)) : 1)
    const E = 2.632e-14 * f * f * A * In / r // V/m, mit Bodenreflexion
    const level = 20 * Math.log10(E / 1e-6)
    const limit = f < 230e6 ? 40 : 47 // CISPR 32 Klasse B, 3 m
    if (level - limit > worst) { worst = level - limit; wf = f; wl = limit }
  }
  if (!Number.isFinite(worst)) return undefined
  return { worstFreq: wf, worstLevel: worst + wl, limit: wl, margin: -worst, maxArea: areaMm2 / Math.pow(10, worst / 20) }
}
