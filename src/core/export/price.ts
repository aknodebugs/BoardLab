// Grobe Preisschätzung für JLCPCB: Platine und Bestückungslohn. Die Werte sind abgelesene Staffel- und Gebührenwerte,
// kein Angebot – JLCPCB ändert Preise und Aktionen laufend. Verbindlich ist nur der Preis im Bestellformular.
import type { Board } from '../model'
import { polyArea } from '../geom'
import { assemblyKind } from './assembly'

/** Gebühren und Staffelwerte in US-Dollar. Quelle: jlcpcb.com (Preisseite, Hilfe „PCB assembly price"), abgelesen 12/2026. */
export const JLC_PRICES = {
  checked: '2026-12',
  /** Kleinformat-Aktion: bis 100 × 100 mm (1–2 Lagen) bzw. 50 × 50 mm (4 Lagen), 5 Stück */
  promo2L: 2, promo2L10: 5, promo4L: 2, small4L: 7,
  /** Grundbetrag und Flächenpreis je m² außerhalb der Aktion */
  base: { 2: 8, 4: 20, 6: 45 } as Record<number, number>,
  perM2: { 2: 60, 4: 180, 6: 400 } as Record<number, number>,
  /** Bestückung „Economic" (eine Seite) und „Standard" */
  setupEconomic: 8, setupStandard: 25, setupStandardBoth: 50,
  stencil: 1.5, stencilStandard: 8,
  joint: 0.0017,
  extendedFee: 3,
  handSolder: 3.5
}

export interface BoardPrice { usd: number; areaCm2: number; w: number; h: number; layers: number; promo: boolean; note: string }
export interface AssemblyPrice { kind: 'economic' | 'standard'; setup: number; stencil: number; joints: number; jointFee: number; usd: number; parts: number; note: string }
export interface PriceEstimate { qty: number; board: BoardPrice; assembly?: AssemblyPrice }

/** Platinenpreis für qty Stück. Gerechnet wird mit dem umschließenden Rechteck (so rechnet auch JLCPCB). */
export function boardPrice(board: Board, qty: number): BoardPrice {
  const P = JLC_PRICES
  const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY
  const layers = board.copperLayers.length <= 2 ? 2 : board.copperLayers.length <= 4 ? 4 : 6
  const m2 = Math.max(0, w * h) * 1e-6 * qty
  const fits = (lim: number) => Math.max(w, h) <= lim + 1e-3
  const outline = board.outline[0] ? Math.abs(polyArea(board.outline[0])) : w * h
  let usd: number, promo = false, note = ''
  if (layers === 2 && fits(100) && qty <= 10) { usd = qty <= 5 ? P.promo2L : P.promo2L10; promo = true; note = 'Kleinformat-Preis bis 100 × 100 mm' }
  else if (layers === 4 && fits(50) && qty <= 5) { usd = P.promo4L; promo = true; note = 'Kleinformat-Preis bis 50 × 50 mm' }
  else if (layers === 4 && fits(100) && qty <= 5) { usd = P.small4L; note = '4 Lagen bis 100 × 100 mm' }
  else { usd = P.base[layers] + m2 * P.perM2[layers]; note = `${layers} Lagen, ${(m2 * 1e4).toFixed(0)} cm² zusammen` }
  if (board.copperLayers.length > 6) note += ' – mehr als 6 Lagen: deutlich teurer, hier nicht hinterlegt'
  const oz = Math.max(...board.copperLayers.map(l => board.copperThickness[l] ?? 0.035))
  if (oz >= 0.06) { usd = usd * 1.6 + 10; promo = false; note += ', 2 oz Kupfer mit Aufschlag' }
  // Sacklöcher gibt es nur im HDI-Auftrag, dessen Preis hier nicht hinterlegt ist
  if (board.vias.some(v => v.span)) { promo = false; note += ' – ohne den Aufpreis für Sacklöcher oder verdeckte Vias (HDI-Auftrag, deutlich teurer, hier nicht hinterlegt)' }
  return { usd: Math.round(usd * 100) / 100, areaCm2: outline / 100, w, h, layers, promo, note }
}

/** Bestückungslohn (ohne Bauteile) für qty Platinen. extended = Zahl der Extended-Positionen, soweit bekannt. */
export function assemblyPrice(board: Board, qty: number, extended = 0): AssemblyPrice | undefined {
  const P = JLC_PRICES
  const smd = board.footprints.filter(f => assemblyKind(f) === 'smd')
  if (!smd.length) return undefined
  const top = smd.filter(f => f.side === 'top').length, both = top > 0 && top < smd.length
  const kind = both ? 'standard' : 'economic'
  const joints = smd.reduce((s, f) => s + f.pads.filter(p => p.type === 'smd').length, 0)
  const setup = both ? P.setupStandardBoth : P.setupEconomic, stencil = both ? P.stencilStandard * 2 : P.stencil
  const jointFee = joints * qty * P.joint
  const usd = setup + stencil + jointFee + extended * P.extendedFee
  return {
    kind, setup, stencil, joints, jointFee: Math.round(jointFee * 100) / 100, usd: Math.round(usd * 100) / 100, parts: smd.length,
    note: both ? 'beidseitig: nur als „Standard PCBA"' : 'eine Seite: günstige „Economic"-Bestückung'
  }
}

export function priceEstimate(board: Board, qty: number, extended = 0): PriceEstimate {
  return { qty, board: boardPrice(board, qty), assembly: assemblyPrice(board, qty, extended) }
}
