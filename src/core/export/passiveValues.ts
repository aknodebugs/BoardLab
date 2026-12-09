// Werte aus Bauteil-Texten lesen: Widerstand in Ohm („4k7", „2R2", „10 kΩ"), Kapazität in Farad („100n", „4u7", „10µF/16V").
// Gemeinsame Grundlage für Rechner, MCP und den JLC-Optimierer.

const num = (s: string) => parseFloat(s.replace(',', '.'))
const R_MULT: Record<string, number> = { '': 1, r: 1, 'ω': 1, k: 1e3, m: 1e-3, M: 1e6 }
const C_MULT: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6 }

/** Widerstandswert in Ohm aus „10k", „4k7", „4,7 kΩ", „100R", „0R", „2R2", „1M" … */
export function parseOhms(text: string): number | undefined {
  const s = text.trim().replace(/ohm/i, 'Ω')
  const m = /^(\d+(?:[.,]\d+)?)\s*([RrΩkKmM]?)(\d*)(?:Ω|R)?(?![0-9A-Za-zµμ])/.exec(s)
  if (!m) return undefined
  const unit = m[2] === 'K' ? 'k' : m[2] === 'M' || m[2] === 'm' ? m[2] : m[2].toLowerCase()
  if (m[3] && (m[1].includes('.') || m[1].includes(',') || !m[2])) return undefined
  const mult = R_MULT[unit]; if (mult === undefined) return undefined
  return (m[3] ? num(m[1] + '.' + m[3]) : num(m[1])) * mult
}
/** Kapazität in Farad aus „100n", „0.1uF", „4u7", „10µF/16V" …; dazu die Spannung, wenn sie im Wert steht. */
export function parseFarads(text: string): { value: number; volts?: number } | undefined {
  const s = text.trim()
  const m = /^(\d+(?:[.,]\d+)?)\s*([pnuµμ])(\d*)F?(?![0-9A-Za-z])/.exec(s)
  if (!m || (m[3] && /[.,]/.test(m[1]))) return undefined
  const v = /(\d+(?:[.,]\d+)?)\s*(k?)V(?![A-Za-z])/.exec(s.slice(m[0].length))
  return { value: (m[3] ? num(m[1] + '.' + m[3]) : num(m[1])) * C_MULT[m[2]], volts: v ? num(v[1]) * (v[2] ? 1000 : 1) : undefined }
}
