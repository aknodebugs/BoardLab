// Zahlen in Eingabefeldern: Dezimalkomma, keine Tausenderpunkte (sonst würde aus „1.234,5" beim Zurücklesen 1,234)
export const deNum = (v: number, digits = 4): string => v.toLocaleString('de-DE', { maximumSignificantDigits: digits, useGrouping: false })
/** Komma oder Punkt; undefined, wenn der Text keine Zahl ist */
export const parseDe = (s: string): number | undefined => { const t = s.trim().replace(',', '.'); return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t) ? +t : undefined }

/** Wärmebild ausrichten: Ecken der Platine in der Reihenfolge, die core/thermal/measure.ts erwartet, in Blickrichtung */
export const CORNER_NAMES: Record<2 | 4, string[]> = { 2: ['oben links', 'unten rechts'], 4: ['oben links', 'oben rechts', 'unten rechts', 'unten links'] }
