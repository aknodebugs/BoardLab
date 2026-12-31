// Zahlen und Einheiten aus Datenblatt-Text lesen und in Basiseinheiten umrechnen.
import type { Art } from './types'

/** Minuszeichen und Gedankenstriche, wie sie in PDFs vorkommen */
const DASH = /[–−—‒‑‐]/g
export const normUnit = (u: string): string => u.replace(/[;,]$/, '')
  // U+2126 (Ohm-Zeichen) und U+03A9 (Omega) sehen gleich aus; „Vdc“/„mAdc“ schreibt onsemi für V und mA
  .replace(/μ/g, 'µ').replace(/\u2126/g, 'Ω').replace(/^([mµnk]?[VA])dc$/, '$1').replace(/℃/g, '°C').replace(/℉/g, '°F').replace(/Ohms?$/i, 'Ω').replace(/^ohms?$/i, 'Ω').replace(/^deg\.?C$/i, '°C').replace(/^deg\.?F$/i, '°F')
  .replace(/^u(?=[AVFHsWΩ])/, 'µ').replace(/^K(?=Ω|Hz)/, 'k').replace(/\s+/g, '')

/** erkannte Einheit → Faktor zur Basiseinheit und Art */
const U: Record<string, { f: number; base: string; art: Art; /** Nullpunkt: Basiswert = (v − off) · f */ off?: number }> = {}
for (const [p, f] of [['', 1], ['m', 1e-3], ['µ', 1e-6], ['n', 1e-9], ['p', 1e-12], ['k', 1e3], ['M', 1e6]] as const) {
  U[p + 'V'] = { f, base: 'V', art: 'spannung' }
  U[p + 'A'] = { f, base: 'A', art: 'strom' }
  U[p + 'W'] = { f, base: 'W', art: 'leistung' }
  U[p + 'Ω'] = { f, base: 'Ω', art: 'sonst' }
  U[p + 'F'] = { f, base: 'F', art: 'sonst' }
  U[p + 'H'] = { f, base: 'H', art: 'sonst' }
  U[p + 's'] = { f, base: 's', art: 'sonst' }
}
for (const [p, f] of [['', 1], ['k', 1e3], ['M', 1e6], ['G', 1e9]] as const) U[p + 'Hz'] = { f, base: 'Hz', art: 'frequenz' }
U['°C'] = { f: 1, base: '°C', art: 'temperatur' }
U['°F'] = { f: 5 / 9, off: 32, base: '°C', art: 'temperatur' }
U['K'] = { f: 1, base: 'K', art: 'temperatur' }
U['%'] = { f: 1, base: '%', art: 'sonst' }
U['dB'] = { f: 1, base: 'dB', art: 'sonst' }
U['°C/W'] = { f: 1, base: '°C/W', art: 'sonst' }
U['K/W'] = { f: 1, base: 'K/W', art: 'sonst' }
U['V/V'] = { f: 1, base: 'V/V', art: 'sonst' }
U['V/µs'] = { f: 1, base: 'V/µs', art: 'sonst' }
U['ppm'] = { f: 1, base: 'ppm', art: 'sonst' }
U['mW/°C'] = { f: 1, base: 'mW/°C', art: 'sonst' }
U['mV/°C'] = { f: 1, base: 'mV/°C', art: 'sonst' }
U['%/V'] = { f: 1, base: '%/V', art: 'sonst' }
U['dBc'] = { f: 1, base: 'dBc', art: 'sonst' }

export const isUnit = (u: string) => normUnit(u) in U
export const unitKind = (u: string): Art => U[normUnit(u)]?.art ?? 'sonst'
/** Wert in der Einheit unit → Basiseinheit (V, A, W, Hz, °C …); undefined bei unbekannter Einheit */
export function toBase(v: number, unit: string): { v: number; base: string } | undefined {
  const e = U[normUnit(unit)]
  return e ? { v: (v - (e.off ?? 0)) * e.f, base: e.base } : undefined
}

export interface NumTok { v: number; pm?: boolean; unit?: string; /** Bereich „a bis b“ in einem Wort */ to?: number; rangeEnd?: boolean }

/** Zahl in einem Wort: „-0.3“, „±40“, „70V“, „150°C“, „-55~+150“, „–65“ – sonst null. Kein Treffer bei Bezeichnungen wie „2N7000“. */
export function numTok(raw: string): NumTok | null {
  let s = raw.replace(DASH, '-').replace(/[,;:]+$/, '')
  if (!s) return null
  let rangeEnd = false
  if (s[0] === '~') { rangeEnd = true; s = s.slice(1) }
  let m = s.match(/^(±)?([+-]?)(\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+,\d+|\.\d+)([A-Za-zµμΩ\u2126°℃℉%\/]+)?$/)
  if (m) {
    const num = m[3].includes(',') ? (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(m[3]) ? m[3].replace(/,/g, '') : m[3].replace(',', '.')) : m[3]
    const v = (m[2] === '-' ? -1 : 1) * Number(num)
    if (!Number.isFinite(v)) return null
    const unit = m[4]
    if (unit && !isUnit(unit)) return null
    return { v, pm: m[1] ? true : undefined, unit: unit ? normUnit(unit) : undefined, rangeEnd: rangeEnd || undefined }
  }
  // Bereich in einem Wort: -55~+150, -55-150, 0.3~7V
  m = s.match(/^([+-]?\d+(?:\.\d+)?)(?:~|(?<=\d)-)([+-]?\d+(?:\.\d+)?)([A-Za-zµμΩ\u2126°℃℉%\/]+)?$/)
  if (m) {
    const unit = m[3]
    if (unit && !isUnit(unit)) return null
    return { v: Number(m[1]), to: Number(m[2]), unit: unit ? normUnit(unit) : undefined }
  }
  return null
}
/** Strich als Platzhalter für „kein Wert“ in einer Tabellenspalte */
export const isDash = (s: string) => /^[-–−—‒‑‐]+$/.test(s)

export const fmtNum = (v: number | undefined): string => v === undefined ? '' : String(+v.toPrecision(6)).replace('.', ',')
