// Was eine Leiterbahn außer Länge kostet. Alle Aufpreise sind Richtwerte in „Zusatzlänge": 1,0 je Schritt heißt, der Weg darf
// doppelt so lang werden, um die Stelle zu meiden. Verboten ist nichts davon – nur unattraktiv.
import { isBanned, type Board, type Footprint, type Vec2 } from '../../model'
import { padOutline } from '../../geom'

export interface CostGrid { pitch: number; x0: number; y0: number; nx: number; ny: number }
export const COST = {
  /** Knick um 45° und um 90° (mm) */
  bend: 0.8, corner: 3,
  /** Faktor auf schräge Schritte: bei gleichem Weg lieber gerade und an der Kante entlang als quer über die Platine */
  diag: 1,
  /** Aufpreis je mm auf schräge Stücke über 10 mm, wenn beim Nachbessern zwei fertige Wege verglichen werden */
  across: 0.8,
  /** Lagenwechsel (mm) */
  via: 4,
  /** Faktor darauf für Netze, deren Strom kein einzelnes Via trägt */
  heavyVia: 12,
  /** Pad schräg oder an der langen Seite verlassen (mm) */
  exitDiag: 3, exitSide: 1.6,
  /** je Schritt: zwischen den Pads zweipoliger Teile, unter kleinen Gehäusen, unter ICs und Modulen */
  between: 6, underSmall: 1.5, under: 1.2,
  /** je Schritt: zwischen den Anschlüssen von Reglern und Schaltern, unter Drosseln (Schaltknoten); zwischen den Stiften eines Steckers */
  power: 12, pins: 5,
  /** je Schritt: unter einem großen Modul und im Streifen (mm) am Sperrbereich seiner Antenne */
  module: 1.8, antenna: 2.5, antennaW: 2.5,
  /** je Schritt: Unterseite mit Massefläche, Innenlage mit Fläche */
  back: 0.7, plane: 3,
  /** je Schritt: dicht an der Kante, vor fremden Pads (deren Ausweg), enger als der Wunschabstand */
  edge: 0.5, escape: 0.5, tight: 0.25,
  /** je Schritt: enger als der Wunschabstand einer Antennenleitung */
  tightRf: 1.5,
  /** je Schritt ohne parallelen Nachbarn (nur beim Nachbessern): lieber neben eine andere Bahn legen */
  alone: 0.3
}
/** Abstand, den Bahnen halten, wo Platz ist: Regelabstand + dieser Zuschlag (mm) */
export const WISH_EXTRA = 0.06

const box = (f: Footprint, layer: string) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0
  for (const p of f.pads) if (p.type === 'smd' && p.layers.includes(layer)) { n++; x0 = Math.min(x0, p.at.x); y0 = Math.min(y0, p.at.y); x1 = Math.max(x1, p.at.x); y1 = Math.max(y1, p.at.y) }
  return { x0, y0, x1, y1, n }
}

/** Auswege der Pads mehrpoliger Teile auf einer Lage: 0,9 mm gerade nach außen */
export function escapes(b: Board, layer: string): { net: number; x0: number; y0: number; x1: number; y1: number }[] {
  const out: { net: number; x0: number; y0: number; x1: number; y1: number }[] = [], m = 0.9
  for (const f of b.footprints) {
    const q = box(f, layer); if (q.n < 5) continue
    for (const p of f.pads) {
      if (p.type !== 'smd' || p.net <= 0 || !p.layers.includes(layer)) continue
      const o = padOutline(p), xs = o.map(v => v.x), ys = o.map(v => v.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), w = x1 - x0, h = y1 - y0
      if (Math.max(w, h) < 1.3 * Math.min(w, h)) continue
      if (w > h) { const r = p.at.x > (q.x0 + q.x1) / 2; out.push({ net: p.net, x0: r ? x1 : x0 - m, y0, x1: r ? x1 + m : x0, y1 }) }
      else { const d = p.at.y > (q.y0 + q.y1) / 2; out.push({ net: p.net, x0, y0: d ? y1 : y0 - m, x1, y1: d ? y1 + m : y0 }) }
    }
  }
  return out
}

/** Aufpreis je Zelle und Lage, der für alle Netze gleich ist (Lage 0 zuerst) */
export function softCosts(b: Board, g: CostGrid): Float32Array {
  const L = b.copperLayers, NL = L.length, N = g.nx * g.ny, s = new Float32Array(N * NL)
  const cx = (x: number) => Math.min(g.nx - 1, Math.max(0, Math.floor((x - g.x0) / g.pitch))), cy = (y: number) => Math.min(g.ny - 1, Math.max(0, Math.floor((y - g.y0) / g.pitch)))
  const rect = (l: number, x0: number, y0: number, x1: number, y1: number, v: number) => { for (let y = cy(y0); y <= cy(y1); y++) for (let x = cx(x0), i = l * N + y * g.nx + x; x <= cx(x1); x++, i++) if (s[i] < v) s[i] = v }
  // Kante: ein Streifen von 0,8 mm (nur Rechteck der Platine – Ausschnitte sperrt das Raster)
  const bb = b.bbox
  for (let l = 0; l < NL; l++) { rect(l, bb.minX, bb.minY, bb.maxX, bb.minY + 0.8, COST.edge); rect(l, bb.minX, bb.maxY - 0.8, bb.maxX, bb.maxY, COST.edge); rect(l, bb.minX, bb.minY, bb.minX + 0.8, bb.maxY, COST.edge); rect(l, bb.maxX - 0.8, bb.minY, bb.maxX, bb.maxY, COST.edge) }
  for (const layer of [L[0], L[NL - 1]]) for (const e of escapes(b, layer)) rect(L.indexOf(layer), e.x0, e.y0, e.x1, e.y1, COST.escape)
  for (const f of b.footprints) for (const layer of [L[0], L[NL - 1]]) {
    const l = L.indexOf(layer), q = box(f, layer); if (q.n < 2) continue
    if (q.n === 2) { const h = 0.5, tx = q.x1 - q.x0 < 1 ? h : 0, ty = q.y1 - q.y0 < 1 ? h : 0; rect(l, q.x0 - tx, q.y0 - ty, q.x1 + tx, q.y1 + ty, /^L\d/i.test(f.ref) ? COST.power : COST.between) }
    else rect(l, q.x0, q.y0, q.x1, q.y1, q.n <= 7 && /^(U|IC|Q|T|VR|REG)\d/i.test(f.ref) ? COST.power : q.n < 8 ? COST.underSmall : Math.min(q.x1 - q.x0, q.y1 - q.y0) > 12 ? COST.module : COST.under)
  }
  // Stiftreihen: quer durch die Lücke zwischen zwei Nachbarstiften; der eigene Stift bleibt von vorn und hinten frei erreichbar
  for (const f of b.footprints) {
    const p = f.pads.filter(q => q.type === 'thru' && q.net >= 0 && q.num); if (p.length < 2 || p.length > 60) continue
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
      const dx = Math.abs(p[i].at.x - p[j].at.x), dy = Math.abs(p[i].at.y - p[j].at.y); if (Math.min(dx, dy) > 0.1 || Math.max(dx, dy) > 5.5) continue
      const r = Math.min(p[i].size.x, p[i].size.y, p[j].size.x, p[j].size.y) / 2, x0 = Math.min(p[i].at.x, p[j].at.x), y0 = Math.min(p[i].at.y, p[j].at.y)
      for (let l = 0; l < NL; l++) if (dx > dy) rect(l, x0 + r, y0 - r, x0 + dx - r, y0 + dy + r, COST.pins); else rect(l, x0 - r, y0 + r, x0 + dx + r, y0 + dy - r, COST.pins)
    }
  }
  // Rand des Sperrbereichs einer Antenne
  for (const k of b.pourCutouts ?? []) if (k.poly.length >= 3 && isBanned(k, 'track') && isBanned(k, 'pour')) {
    const xs = k.poly.map(q => q.x), ys = k.poly.map(q => q.y); for (let l = 0; l < NL; l++) rect(l, Math.min(...xs) - COST.antennaW, Math.min(...ys) - COST.antennaW, Math.max(...xs) + COST.antennaW, Math.max(...ys) + COST.antennaW, COST.antenna)
  }
  // Lagen mit Fläche: Jede Bahn dort schneidet die Fläche. Bei zwei Lagen mit Masse auf beiden bleibt die Unterseite ganz.
  const soft = (b.pours ?? []).filter(p => !p.firm), has = (l: number) => soft.some(p => p.layer === L[l])
  for (let l = 0; l < NL; l++) {
    const inner = l > 0 && l < NL - 1, v = inner ? (has(l) ? COST.plane : 0) : NL === 2 && l === 1 ? COST.back : NL === 2 && l === 0 && has(0) && !has(1) ? COST.back : 0
    if (v) for (let i = l * N; i < (l + 1) * N; i++) s[i] += v
  }
  return s
}

/** Austritts-Hinweis je Zelle rund um die eigenen Pads: 1 = waagerecht, 2 = senkrecht erwünscht, 4 = lange Seite, 8 = im Pad */
export function exitHints(pads: { at: Vec2; size: Vec2; rot: number; layers: number[]; round: boolean }[], g: CostGrid, put: (l: number, c: number, code: number) => void) {
  for (const p of pads) {
    if (p.round || Math.abs(p.rot % 90) > 0.1) continue
    const r = Math.abs(p.rot % 180) > 45, hx = (r ? p.size.y : p.size.x) / 2, hy = (r ? p.size.x : p.size.y) / 2, m = 0.3
    const x0 = Math.max(0, Math.floor((p.at.x - hx - m - g.x0) / g.pitch)), x1 = Math.min(g.nx - 1, Math.floor((p.at.x + hx + m - g.x0) / g.pitch))
    const y0 = Math.max(0, Math.floor((p.at.y - hy - m - g.y0) / g.pitch)), y1 = Math.min(g.ny - 1, Math.floor((p.at.y + hy + m - g.y0) / g.pitch))
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = Math.abs(g.x0 + (x + 0.5) * g.pitch - p.at.x) - hx, dy = Math.abs(g.y0 + (y + 0.5) * g.pitch - p.at.y) - hy
      const code = dx < 0 && dy < 0 ? 8 : dx > dy ? 1 | (hx < hy / 1.5 ? 4 : 0) : 2 | (hy < hx / 1.5 ? 4 : 0)
      for (const l of p.layers) put(l, y * g.nx + x, code)
    }
  }
}
