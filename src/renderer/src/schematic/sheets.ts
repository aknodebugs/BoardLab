// Druck und PDF: Schaltplan auf A4- oder A3-Blättern mit Feldeinteilung und Schriftfeld, alles als Vektorgrafik (SVG in HTML).
// Gedruckt wird über platform.ts (printHtml/savePdf). Maßstab und kleinste Schrift werden ausgerechnet und angezeigt.
import type { LightPalette } from './printColors'
import { SCH_FONT, textBox, type Box, type Ink, type Scene } from './scene'

export interface SheetOpts {
  format: 'A4' | 'A3'
  /** auto: die Lage mit dem größeren Maßstab */
  turn: 'auto' | 'quer' | 'hoch'
  /** sheets: je Blatt des Schaltplans eine Seite; one: alles auf eine Seite; tiles: 1:1 auf mehrere Seiten verteilt */
  split: 'sheets' | 'one' | 'tiles'
  color: boolean
  project: string; date: string; rev: string; author: string
}
export interface SheetPage { area: Box; title: string; scale: number; w: number; h: number; clip: boolean }
const SIZE = { A4: [210, 297], A3: [297, 420] } as const
/** Rand, Feldeinteilung und Schriftfeld in mm */
const EDGE = 7, ZONE = 5, BLOCK = 16
const room = (w: number, h: number) => ({ w: w - 2 * (EDGE + ZONE) - 4, h: h - 2 * (EDGE + ZONE) - BLOCK - 4 })
const hits = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
/** Kleinste Schriftgröße im Schaltplan (Pin-Nummern, Teilenummern), die gerade noch sicher zu lesen ist, in mm auf dem Papier */
export const READABLE = 0.75
export const smallestText = (sc: Scene): number => { const l = sc.texts.map(t => t.size).sort((a, b) => a - b); return l[Math.floor(l.length * 0.02)] ?? 1 }

export function planPages(sc: Scene, o: SheetOpts): SheetPage[] {
  if (!sc.box) return []
  const sheets = sc.frames.filter(f => f.kind === 'sheet')
  const areas: { area: Box; title: string }[] = o.split === 'sheets' && sheets.length ? sheets.map(f => {
    // Beschriftungen dürfen über den Rahmen des Blatts hinausragen
    let b = f.box
    for (const t of sc.texts) { const q = textBox(t); if (hits(q, f.box)) b = [Math.min(b[0], q[0] - 1), Math.min(b[1], q[1] - 1), Math.max(b[2], q[2] + 1), Math.max(b[3], q[3] + 1)] }
    return { area: b, title: f.title }
  }) : [{ area: [sc.box[0] - 3, sc.box[1] - 3, sc.box[2] + 3, sc.box[3] + 3], title: 'Gesamter Schaltplan' }]
  const [a, b] = SIZE[o.format]
  const lay = (w: number, h: number): SheetPage[] => {
    const r = room(w, h)
    return areas.flatMap(({ area, title }) => {
      const aw = area[2] - area[0], ah = area[3] - area[1], fit = Math.min(1.5, r.w / aw, r.h / ah)
      if (o.split !== 'tiles' || fit >= 1) return [{ area, title, scale: fit, w, h, clip: false }]
      // Kacheln mit 8 mm Überlappung, leere entfallen
      const over = 8, nx = Math.max(1, Math.ceil((aw - over) / (r.w - over))), ny = Math.max(1, Math.ceil((ah - over) / (r.h - over))), out: SheetPage[] = []
      const x0 = area[0] - (nx * (r.w - over) + over - aw) / 2, y0 = area[1] - (ny * (r.h - over) + over - ah) / 2
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const t: Box = [x0 + i * (r.w - over), y0 + j * (r.h - over), x0 + i * (r.w - over) + r.w, y0 + j * (r.h - over) + r.h]
        if (sc.groups.some(g => g.lines.some(l => hits([Math.min(l.p[0], l.p[2]), Math.min(l.p[1], l.p[3]), Math.max(l.p[0], l.p[2]), Math.max(l.p[1], l.p[3])], t)))) out.push({ area: t, title: `Ausschnitt ${String.fromCharCode(65 + j)}${i + 1}`, scale: 1, w, h, clip: true })
      }
      return out
    })
  }
  const quer = lay(b, a), hoch = lay(a, b)
  if (o.turn !== 'auto') return o.turn === 'quer' ? quer : hoch
  const min = (l: SheetPage[]) => Math.min(...l.map(p => p.scale))
  return o.split === 'tiles' && quer.length !== hoch.length ? (quer.length < hoch.length ? quer : hoch) : min(quer) >= min(hoch) ? quer : hoch
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const n = (v: number) => String(Math.round(v * 100) / 100).replace(/^(-?)0\./, '$1.')
/** Pfad ohne Leerzeichen: Die Seite reist als Adresse zum Drucken, jedes gesparte Zeichen zählt dort dreifach */
function path(p: number[]): string {
  let d = `M${n(p[0])},${n(p[1])}`
  const m = p.length, closed = m > 6 && p[0] === p[m - 2] && p[1] === p[m - 1]
  for (let i = 2; i < (closed ? m - 2 : m); i += 2) d += p[i + 1] === p[i - 1] ? `H${n(p[i])}` : p[i] === p[i - 2] ? `V${n(p[i + 1])}` : `L${n(p[i])},${n(p[i + 1])}`
  return closed ? d + 'Z' : d
}
export function pageSvg(sc: Scene, pg: SheetPage, no: number, total: number, o: SheetOpts, pal: LightPalette): string {
  const { w, h, area, scale: k } = pg, r = room(w, h), ix = EDGE + ZONE, iy = EDGE + ZONE, iw = w - 2 * ix, ih = h - 2 * iy
  const S = pal, col = (i: Ink) => o.color ? S[i] : i === 'dim' || i === 'pinNum' || i === 'value' ? '#333' : '#000'
  const dx = ix + 2 + r.w / 2 - (area[0] + area[2]) / 2 * k, dy = iy + 2 + r.h / 2 - (area[1] + area[3]) / 2 * k
  const vis = (b: Box) => hits(b, area)
  const out: string[] = []
  const mm = (x: number) => n(x / k)
  for (const f of sc.frames) {
    if (!vis(f.box) || (f.kind === 'sheet' && o.split === 'sheets')) continue
    out.push(`<path d='${path([f.box[0], f.box[1], f.box[2], f.box[1], f.box[2], f.box[3], f.box[0], f.box[3], f.box[0], f.box[1]])}' fill='none' stroke='#888' stroke-width='${mm(0.15)}'${f.kind === 'block' ? ` stroke-dasharray='${mm(1.5)},${mm(1)}'` : ''}/><text x='${n(f.box[0])}' y='${n(f.box[1] - 0.9)}' font-size='2' font-weight='600' font-family='Segoe UI,sans-serif' fill='#222'>${esc(f.title)}</text>`)
  }
  for (const g of sc.groups) {
    let d = ''
    for (const l of g.lines) { let b: Box = [l.p[0], l.p[1], l.p[0], l.p[1]]; for (let i = 2; i < l.p.length; i += 2) b = [Math.min(b[0], l.p[i]), Math.min(b[1], l.p[i + 1]), Math.max(b[2], l.p[i]), Math.max(b[3], l.p[i + 1])]; if (vis([b[0] - 0.01, b[1] - 0.01, b[2] + 0.01, b[3] + 0.01])) d += path(l.p) }
    for (const c of g.circles) if (vis([c.x - c.r, c.y - c.r, c.x + c.r, c.y + c.r])) d += `M${n(c.x + c.r)},${n(c.y)}A${n(c.r)},${n(c.r)},0,1,0,${n(c.x - c.r)},${n(c.y)}A${n(c.r)},${n(c.r)},0,1,0,${n(c.x + c.r)},${n(c.y)}Z`
    if (!d) continue
    const c = col(g.ink)
    out.push(`<path d='${d}' fill='${g.fill ? c : 'none'}'${g.fill === 1 ? ` fill-opacity='${o.color ? '.1' : '.04'}'` : ''} stroke='${c}' stroke-width='${mm(g.w === 2 ? 0.25 : g.w === 1 ? 0.2 : 0.15)}'${g.pale ? ` opacity='.5'` : ''}/>`)
  }
  // Texte nach Farbe und Größe gebündelt
  const by = new Map<string, string[]>()
  for (const t of sc.texts) {
    if (!vis(textBox(t))) continue
    const a = `fill='${col(t.ink)}' font-size='${n(t.size)}'${t.bold ? ` font-weight='700'` : ''}${t.pale ? ` opacity='.6'` : ''}${t.a === 's' ? '' : ` text-anchor='${t.a === 'm' ? 'middle' : 'end'}'`}`
    const l = by.get(a) ?? []; by.set(a, l)
    l.push(t.up ? `<text transform='translate(${n(t.x)},${n(t.y)})rotate(-90)'>${esc(t.t)}</text>` : `<text x='${n(t.x)}' y='${n(t.y)}'>${esc(t.t)}</text>`)
  }
  for (const [a, l] of by) out.push(`<g ${a}>${l.join('')}</g>`)

  // Rahmen mit Feldeinteilung (Spalten 1…, Zeilen A…) und Schriftfeld
  const F: string[] = [], X = EDGE, Y = EDGE, fw = w - 2 * EDGE, fh = h - 2 * EDGE
  F.push(`<rect x='${X}' y='${Y}' width='${fw}' height='${fh}' fill='none' stroke='#000' stroke-width='.2'/><rect x='${ix}' y='${iy}' width='${iw}' height='${ih}' fill='none' stroke='#000' stroke-width='.5'/>`)
  const nx = Math.round(iw / 47), ny = Math.max(2, Math.round(ih / 47)), tx = (x: number, y: number, t: string, s = 2.6, more = '') => `<text x='${n(x)}' y='${n(y)}' font-size='${s}'${more}>${esc(t)}</text>`, mid = ` text-anchor='middle'`
  let ticks = ''
  for (let i = 0; i < nx; i++) { const x = ix + iw * i / nx; if (i) ticks += `M${n(x)},${Y}V${iy}M${n(x)},${n(Y + fh)}V${n(iy + ih)}`; for (const y of [Y + 3.5, Y + fh - 1.5]) F.push(tx(x + iw / nx / 2, y, String(i + 1), 2.6, mid)) }
  for (let j = 0; j < ny; j++) { const y = iy + ih * j / ny; if (j) ticks += `M${X},${n(y)}H${ix}M${n(X + fw)},${n(y)}H${n(ix + iw)}`; for (const x of [X + 2.5, X + fw - 2.5]) F.push(tx(x, y + ih / ny / 2 + 1, String.fromCharCode(65 + j), 2.6, mid)) }
  const by0 = iy + ih - BLOCK
  F.push(`<path d='${ticks}' stroke='#000' stroke-width='.2'/><path d='M${ix},${n(by0)}H${n(ix + iw)}' stroke='#000' stroke-width='.4'/>`)
  // Spalten des Schriftfelds: Anteile der Breite
  const cells: [string, string, number][] = [['Projekt', o.project || 'ohne Namen', 0.3], ['Blatt', pg.title, 0.24], ['Bearbeiter', o.author || '–', 0.14], ['Datum', o.date || '–', 0.1], ['Revision', o.rev || '–', 0.08], ['Maßstab', scaleText(k), 0.07], ['Seite', `${no} / ${total}`, 0.07]]
  let cx = ix
  cells.forEach(([label, val, part], i) => {
    const cw = iw * part, size = i === 0 ? 4.4 : 3.2, fitN = Math.max(3, Math.floor((cw - 3) / (size * 0.56)))
    if (i) F.push(`<path d='M${n(cx)},${n(by0)}V${n(iy + ih)}' stroke='#000' stroke-width='.2'/>`)
    F.push(tx(cx + 1.5, by0 + 3.6, label, 2.1, ` fill='#555'`), tx(cx + 1.5, by0 + 10.4, val.length > fitN ? val.slice(0, fitN - 1) + '…' : val, size, i === 0 ? ` font-weight='600'` : ''))
    cx += cw
  })
  F.push(tx(ix + 1.5, by0 + 14.4, 'Gezeichnet mit BoardLab', 2, ` fill='#777'`))
  const body = `<g transform='translate(${n(dx)},${n(dy)})scale(${Math.round(k * 1e4) / 1e4})' font-family='${SCH_FONT.replace(/"/g, '').replace(/, /g, ',')}' stroke-linecap='round' stroke-linejoin='round'>${out.join('')}</g>`
  const clip = pg.clip ? `<clipPath id='c${no}'><rect x='${ix}' y='${iy}' width='${iw}' height='${n(ih - BLOCK)}'/></clipPath>` : ''
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0,0,${w},${h}' width='${w}mm' height='${h}mm'><rect width='${w}' height='${h}' fill='#fff'/>${clip}${clip ? `<g clip-path='url(#c${no})'>${body}</g>` : body}<g font-family='Segoe UI,Arial,sans-serif' fill='#000'>${F.join('')}</g></svg>`
}
export const scaleText = (k: number) => Math.abs(k - 1) < 0.005 ? '1 : 1' : k < 1 ? `1 : ${(1 / k).toFixed(2).replace('.', ',')}` : `${k.toFixed(2).replace('.', ',')} : 1`

export function sheetsHtml(sc: Scene, pages: SheetPage[], o: SheetOpts, pal: LightPalette): string {
  const { w, h } = pages[0] ?? { w: 297, h: 210 }
  // eine Spur kürzer als das Papier, sonst schiebt die Rundung eine leere Seite dazwischen
  return `<!doctype html><html lang='de'><head><meta charset='utf-8'><title>${esc(o.project || 'Schaltplan')}</title><style>@page{size:${w}mm ${h}mm;margin:0}html,body{margin:0;background:#fff}svg{display:block;width:${w}mm;height:${h - 0.2}mm;break-after:page}svg:last-child{break-after:auto}</style></head><body>${pages.map((p, i) => pageSvg(sc, p, i + 1, pages.length, o, pal)).join('')}</body></html>`
}
