// Strom je Farbkanal einer adressierbaren LED (WS2812 und Verwandte). Die Blätter nennen ihn selten in einer ordentlichen Tabelle: mal als
// Ausgangsstrom des eingebauten Treibers, mal nur als Messstrom der Helligkeit, denn der Treiber regelt genau auf diesen Strom. Gelesen wird
// darum zeilenweise, und nur, wenn alle Fundstellen im Blatt dieselbe Zahl nennen.
import type { Page } from './text'
import type { DsValue } from './values'

const LED = /WS28[12]\d|SK68\d\d|APA10[2-6]|SK98\d\d|NEOPIXEL/i
export function ledCurrent(pages: Page[], mpn: string): DsValue | undefined {
  if (!LED.test(mpn)) return undefined
  const hits: { min?: number; typ: number; max?: number; page: number; quote: string; name: string }[] = []
  for (const pg of pages.slice(0, 30)) pg.lines.forEach((l, i) => {
    const t = l.text, near = [pg.lines[i - 1]?.text ?? '', t, pg.lines[i + 1]?.text ?? ''].join(' '), add = (typ: number, name: string, x: { min?: number; max?: number } = {}) => { if (typ >= 3 && typ <= 30) hits.push({ typ: typ / 1000, ...(x.min ? { min: x.min / 1000 } : {}), ...(x.max ? { max: x.max / 1000 } : {}), page: pg.page, quote: t.slice(0, 160), name }) }
    const row = /^\s*I\s?(?:D?OUT|OD|O?[Ll]1?|o[Ll]1?|[Ll]o[Ll]1?)\b|^\s*Lol1\b/.test(t) && /(?:RGB|[RGB]\s?\/\s?[RGB]\s?\/\s?[RGB])\s*(?:port\s+|channel\s+)?(?:output|drive|constant)[a-z\s]*current/i.test(near) ? [...t.replace(/^\s*\S+/, '').matchAll(/(\d+(?:\.\d+)?)(?=[\s\d.–—-]*mA\b)/g)].map(m => +m[1]) : []
    if (row.length === 3 && row[0] < row[1] && row[1] < row[2]) add(row[1], 'Output drive current', { min: row[0], max: row[2] }); else if (row.length === 1) add(row[0], 'Output drive current')
    const lum = /\bmcd\s+(\d{1,2}(?:\.\d+)?)\s*mA\b/.exec(t) ?? /(\d{1,2}(?:\.\d+)?)\s*mA\s*\/\s*(?:channel|通道)/i.exec(t); if (lum) add(+lum[1], 'Test current per colour')
  })
  if (!hits.length || Math.max(...hits.map(h => h.typ)) > 1.1 * Math.min(...hits.map(h => h.typ))) return undefined
  const h = hits.find(x => x.max !== undefined) ?? hits[0]
  return { q: 'iled', unit: 'A', name: h.name, typ: h.typ, ...(h.min !== undefined ? { min: h.min } : {}), ...(h.max !== undefined ? { max: h.max } : {}), page: h.page, quote: h.quote, conf: 'mittel', sec: 'elec' }
}
