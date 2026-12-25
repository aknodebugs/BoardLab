// Eingetippter Radius: nur eine Zahl zwischen 0 und dem, was an den gewählten Ecken Platz hat. Alles andere wird nicht still
// zurechtgebogen, sondern gesagt.
export function readRadius(text: string, max: number): { r: number } | { why: string; use?: number } {
  const t = text.trim().replace(',', '.')
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return { why: 'Bitte einen Radius in mm eingeben.' }
  const v = parseFloat(t)
  if (v < 0) return { why: 'Ein Radius kann nicht negativ sein.' }
  // höchstens auf 0,01 mm abgerundet anbieten, damit der Vorschlag selbst sicher passt
  if (v > max + 1e-6) return { why: 'zu groß', use: Math.max(0, Math.floor(max * 100 + 1e-6) / 100) }
  return { r: v }
}
