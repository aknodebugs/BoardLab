// Werte aus Bauteil-Texten lesen: Widerstand in Ohm („4k7", „2R2", „10 kΩ"), Kapazität in Farad („100n", „4u7", „10µF/16V").
// Kurzform der gemeinsamen Werterkennung (circuit/values.ts) für Rechner, MCP, Simulation und den JLC-Optimierer.
import { parseOhm, readValue } from '../circuit/values'

/** Eingetippter Widerstandswert in Ohm: „285" sind 285 Ω. Auf einem Bauteil könnte das auch ein Aufdruck sein (28·10⁵ Ω) – dafür
 *  ohmOf aus parts/resolve.ts bzw. parseOhm aus circuit/values.ts nehmen, die hier keinen Wert liefern. */
export const parseOhms = (text: string): number | undefined => parseOhm(text) ?? (/^\s*[1-9]\d{2}\s*$/.test(text) ? +text : undefined)
/** Nennleistung als Bruch („1/4W", „1/16 W") ausgeschrieben, damit die Zahlensuche sie liest. „1 1/2W" bleibt stehen: Ob die 1 dazugehört, ist nicht sicher. */
export const plainWatts = (text: string): string => text.replace(/(?<![\d.,/])(?<!(?:^|[^\d.,])\d\s)(\d+)\/(\d+)(?=\s*W(?![A-Za-z]))/g, (all, a: string, b: string) => +b ? String(+a / +b) : all)
/** Kapazität in Farad; dazu die Spannung, wenn sie im Wert steht. */
export function parseFarads(text: string): { value: number; volts?: number } | undefined {
  const v = readValue(text, 'F').value
  return v && { value: v.v, volts: v.volts }
}
