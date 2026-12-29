// Bestückungsplan je Seite als Zeichnung (SVG in mm, A4 oder A3): Umriss, Bauteile mit Bezeichner, Anschluss 1 und Polung.
// Gepolt wird nur gekennzeichnet, was die Platine belegt; sonst steht das Bauteil in den Hinweisen des Blatts.
import { isFiducial, isPin, type Board, type Footprint, type Pad, type Shape, type Side, type Vec2 } from '../model'
import { padOutline } from '../geom'
import { classify } from '../packages'
import { KICAD_CP, KICAD_K } from '../pkgNames'
import { footprintBox } from '../edit/edit'
import { assemblyKind } from './order'
import { bomLines } from './jlc'

export interface PlanInfo { project: string; rev: string; date: string; author?: string }
export interface AssemblyPlan { svg: string; parts: number; /** Offenes zum Blatt: Polung unbekannt, Schrift sehr klein … */ notes: string[] }
/** Kathode bzw. Pluspol eines gepolten Bauteils mit zwei Anschlüssen */
export type Polarity = { pad: Pad; mark: 'K' | '+' } | 'unknown' | undefined

/** Anschluss 1 nur, wenn ein Pad so heißt – das erste Pad der Datei ist keiner (Transistor mit B, C, E) */
export const pinOne = (f: Footprint) => f.pads.find(p => isPin(p) && p.num === '1') ?? f.pads.find(p => isPin(p) && /^A0?1(B12)?$/i.test(p.num))
const prefix = (f: Footprint) => /^[A-Za-z]+/.exec(f.ref)?.[0].toUpperCase() ?? ''
/** Belegt ist die Polung durch Pin- oder Padnamen (K, +) oder durch die Vereinbarung der KiCad-Bibliothek: Pad 1 = Kathode bzw. Pluspol */
export function polarityOf(f: Footprint): Polarity {
  const pads = f.pads.filter(isPin), nums = new Set(pads.map(p => p.num))
  if (nums.size !== 2) return undefined
  const named = (re: RegExp) => pads.find(p => re.test((p.pin ?? '').trim()) || re.test(p.num.trim()))
  // Der Bezeichner allein genügt nicht: LEDs heißen auch „PWR1" oder „ST2". Stecker, Widerstände usw., die nur „LED" im Wert tragen, zählen nicht.
  const kind = classify(f).kind, pre = prefix(f), other = /^(R|C|L|FB|F|J|JP|P|X|CN|CON|K|SW|S|TP|H)$/.test(pre)
  const diode = /^(D|LED|CR|ZD|TVS|VD)$/.test(pre) || /^(Diode_|LED_)/i.test(f.lib) || !other && (/^(diode|chipLED|ledTHT)$/.test(kind) || /(^|[^A-Z])(CHIP)?LED(?![A-RT-Z])/i.test(`${f.lib} ${f.value}`))
  const cap = /elec|tant/i.test(kind) || /^C$/.test(pre) && ( /(^|[:_-])CP(_|EL|-)|elko|tantal|electrolytic|polari[sz]ed|CASE-[A-E]_|(^|[:_-])C_?Pol/i.test(`${f.lib} ${f.descr ?? ''} ${f.value}`)), cell = /^(BAT|BT|BATT)$/.test(pre)
  if (diode) {
    // zweiseitig wirkende Schutzdioden haben keine Polung
    if (/bidir|bi-?directional/i.test(`${f.value} ${f.descr ?? ''}`) || pads.every(p => /^A[12]$/i.test((p.pin ?? '').trim())) || /^(P?\d?SM[A-DFJ]*\d|SMAJ|SMBJ|SMCJ|P6KE|1\.5KE)[\d.]*CA/i.test(f.value.trim())) return undefined
    const k = named(/^(K|C|KATHODE|CATHODE|-)$/i); if (k) return { pad: k, mark: 'K' }
    const a = named(/^(A|ANODE|\+)$/i); if (a) { const o = pads.find(p => p.num !== a.num); if (o) return { pad: o, mark: 'K' } }
    const one = pads.find(p => p.num === '1'); return one && KICAD_K.test(f.lib) ? { pad: one, mark: 'K' } : 'unknown'
  }
  if (cap || cell) { const p = named(/^(\+|P|PLUS|POS)$/i) ?? (KICAD_CP.test(f.lib) ? pads.find(x => x.num === '1') : undefined); return p ? { pad: p, mark: '+' } : 'unknown' }
  return undefined
}

const n = (v: number) => String(Math.round(v * 1000) / 1000)
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Rand, Kopf und Platz für drei Hinweiszeilen unten, in mm */
const EDGE = 10, HEAD = 18, FOOT = 11
/** Kleinste Schrift auf dem Papier in mm, die ohne Lupe lesbar ist */
const MIN_TEXT = 1.1

export function assemblyPlan(board: Board, side: Side, info: PlanInfo): AssemblyPlan {
  const parts = board.footprints.filter(f => f.side === side && f.pads.length && !f.noBody && (assemblyKind(f) !== 'none' || (f.dnp && f.ref))), notes: string[] = []
  // Stecker und Buchsen dürfen über den Rand ragen – sie gehören mit auf das Blatt
  const bb = { ...board.bbox }; for (const f of parts) { const [x0, y0, x1, y1] = footprintBox(f); bb.minX = Math.min(bb.minX, x0); bb.minY = Math.min(bb.minY, y0); bb.maxX = Math.max(bb.maxX, x1); bb.maxY = Math.max(bb.maxY, y1) }
  const w = bb.maxX - bb.minX, h = bb.maxY - bb.minY
  // Maßstab: das Format und die Lage, in der die Platine am größten erscheint; A3 nur, wenn A4 sie verkleinern müsste
  const fit = (W: number, H: number) => Math.min((W - 2 * EDGE - 4) / w, (H - 2 * EDGE - HEAD - 4 - FOOT) / h, 12)
  const pages: [number, number][] = [[297, 210], [210, 297]], big: [number, number][] = [[420, 297], [297, 420]]
  const best = (l: [number, number][]) => l.reduce((a, b) => fit(...b) > fit(...a) + 1e-9 ? b : a)
  let [W, H] = best(pages); if (fit(W, H) < 1) [W, H] = best(big)
  const k = fit(W, H), ox = (W - w * k) / 2, oy = EDGE + HEAD + 2 + (H - 2 * EDGE - HEAD - 4 - FOOT - h * k) / 2
  const X = (x: number) => ox + (side === 'top' ? x - bb.minX : bb.maxX - x) * k, Y = (y: number) => oy + (y - bb.minY) * k
  const line = (l: Vec2[], close = true) => l.map((p, i) => `${i ? 'L' : 'M'}${n(X(p.x))},${n(Y(p.y))}`).join('') + (close ? 'Z' : '')
  const shape = (s: Shape): string => {
    if (s.t === 'line') return line([s.a, s.b], false)
    if (s.t === 'poly') return line(s.pts)
    if (s.t === 'circle') { const r = s.r * k, x = X(s.c.x), y = Y(s.c.y); return `M${n(x + r)},${n(y)}A${n(r)},${n(r)},0,1,0,${n(x - r)},${n(y)}A${n(r)},${n(r)},0,1,0,${n(x + r)},${n(y)}Z` }
    // Bogen über den Mittelpunkt auf dem Bogen: zwei Teilbögen durch dieselbe Kreislinie
    const [a, m, b] = [s.a, s.m, s.b].map(p => ({ x: X(p.x), y: Y(p.y) })), d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y))
    if (Math.abs(d) < 1e-9) return `M${n(a.x)},${n(a.y)}L${n(b.x)},${n(b.y)}`
    const q = (p: Vec2) => p.x * p.x + p.y * p.y, cx = (q(a) * (m.y - b.y) + q(m) * (b.y - a.y) + q(b) * (a.y - m.y)) / d, cy = (q(a) * (b.x - m.x) + q(m) * (a.x - b.x) + q(b) * (m.x - a.x)) / d
    const r = n(Math.hypot(a.x - cx, a.y - cy)), sweep = (m.x - a.x) * (b.y - m.y) - (m.y - a.y) * (b.x - m.x) > 0 ? 1 : 0
    return `M${n(a.x)},${n(a.y)}A${r},${r},0,0,${sweep},${n(m.x)},${n(m.y)}A${r},${r},0,0,${sweep},${n(b.x)},${n(b.y)}`
  }
  const out: string[] = [], silk = (side === 'top' ? 'F' : 'B') + '.SilkS', unknown: string[] = [], nameless: string[] = [], dnp: string[] = []
  let small = 0
  out.push(`<path d='${board.outline.map(l => line(l)).join('')}' fill='none' stroke='#000' stroke-width='.35'/>`)
  const marks: string[] = [], names: string[] = [], boxes: string[] = []
  for (const f of parts) {
    const [x0, y0, x1, y1] = footprintBox(f), bx = Math.min(X(x0), X(x1)), by = Math.min(Y(y0), Y(y1)), bw = Math.abs(x1 - x0) * k, bh = Math.abs(y1 - y0) * k
    const pads = f.pads.filter(isPin).map(p => line(padOutline(p))).join(''), drawn = f.graphics.filter(g => g.layer === silk).map(g => shape(g.shape)).join('')
    boxes.push(`<rect x='${n(bx)}' y='${n(by)}' width='${n(bw)}' height='${n(bh)}' fill='${f.dnp ? 'none' : '#f3f3f3'}' stroke='#777' stroke-width='.12'${f.dnp ? ` stroke-dasharray='.8,.6'` : ''}/>`)
    if (pads) out.push(`<path d='${pads}' fill='#cfcfcf' stroke='none'/>`)
    if (drawn) out.push(`<path d='${drawn}' fill='none' stroke='#555' stroke-width='.15'/>`)
    if (f.dnp) { dnp.push(f.ref); marks.push(`<path d='M${n(bx)},${n(by)}L${n(bx + bw)},${n(by + bh)}M${n(bx + bw)},${n(by)}L${n(bx)},${n(by + bh)}' fill='none' stroke='#999' stroke-width='.15'/>`) }
    const pol = polarityOf(f), one = pinOne(f), pins = f.pads.filter(isPin).length, r = Math.max(0.45, Math.min(1, Math.min(bw, bh) * 0.1))
    if (pol === 'unknown' && !f.dnp) unknown.push(f.ref)
    if (!one && pins > 2 && !f.dnp && f.ref) nameless.push(f.ref)
    if (pol && pol !== 'unknown') marks.push(`<circle cx='${n(X(pol.pad.at.x))}' cy='${n(Y(pol.pad.at.y))}' r='${n(Math.max(0.9, r))}' fill='#c00000' stroke='#fff' stroke-width='.1'/><text x='${n(X(pol.pad.at.x))}' y='${n(Y(pol.pad.at.y) + Math.max(0.9, r) * 0.55)}' font-size='${n(Math.max(0.9, r) * 1.55)}' font-weight='700' text-anchor='middle' fill='#fff'>${pol.mark}</text>`)
    else if (one && (pins > 2 || pol === 'unknown')) marks.push(`<circle cx='${n(X(one.at.x))}' cy='${n(Y(one.at.y))}' r='${n(r)}' fill='#000' stroke='#fff' stroke-width='.1'/>`)
    if (f.ref) {
      // Bezeichner in die Mitte, hochkant bei hohen schmalen Bauteilen; nie kleiner als lesbar – dann ragt er über das Bauteil hinaus
      const up = bh > bw * 1.4, len = up ? bh : bw, wide = up ? bw : bh, size = Math.min(3.2, wide * 0.7, len / Math.max(2, f.ref.length) * 1.35), s = Math.max(MIN_TEXT, size), cx = bx + bw / 2, cy = by + bh / 2
      if (size < MIN_TEXT) small++
      const a = `font-size='${n(s)}' font-weight='700' text-anchor='middle'`
      names.push(up ? `<text transform='translate(${n(cx + s * 0.35)},${n(cy)})rotate(-90)' ${a}>${esc(f.ref)}</text>` : `<text x='${n(cx)}' y='${n(cy + s * 0.35)}' ${a}>${esc(f.ref)}</text>`)
    }
  }
  for (const f of board.footprints.filter(x => x.side === side && isFiducial(x))) out.push(`<circle cx='${n(X(f.at.x))}' cy='${n(Y(f.at.y))}' r='${n(0.5 * k)}' fill='none' stroke='#777' stroke-width='.15'/>`)
  const list = (l: string[]) => l.slice(0, 14).join(', ') + (l.length > 14 ? ` und ${l.length - 14} weitere` : '')
  if (unknown.length) notes.push(`Polung nicht aus den Daten zu entnehmen: ${list(unknown)} – ein Punkt ist nur Anschluss 1, vor dem Bestücken mit Datenblatt prüfen.`)
  if (nameless.length) notes.push(`Ohne Punkt, kein Pad heißt „1": ${list(nameless)} – Lage mit dem Datenblatt vergleichen.`)
  if (dnp.length) notes.push(`Nicht bestücken (durchkreuzt): ${list(dnp)}.`)
  if (small) notes.push(`${small} ${small === 1 ? 'Bezeichner ist' : 'Bezeichner sind'} breiter als das Bauteil und ${small === 1 ? 'ragt' : 'ragen'} darüber hinaus.`)
  const cut = (t: string, m: number) => t.length > m ? t.slice(0, m - 1) + '…' : t, on = parts.filter(f => !f.dnp).length
  const refs = new Set(parts.map(f => f.ref)), pos = bomLines(board).filter(l => l.refs.some(r => refs.has(r))).length
  const frame = `<rect x='${EDGE}' y='${EDGE}' width='${W - 2 * EDGE}' height='${H - 2 * EDGE}' fill='none' stroke='#000' stroke-width='.4'/><path d='M${EDGE},${EDGE + HEAD}H${W - EDGE}' stroke='#000' stroke-width='.3'/>`
    + `<text x='${EDGE + 3}' y='${EDGE + 6.5}' font-size='4.6' font-weight='700'>${esc(cut(`Bestückungsplan ${side === 'top' ? 'Oberseite' : 'Unterseite (von unten gesehen)'}`, Math.floor(W / 3.4)))}</text>`
    + `<text x='${EDGE + 3}' y='${EDGE + 11.5}' font-size='3'>${esc(cut(`${info.project} · Revision ${info.rev || 'nicht angegeben'} · ${info.date}${info.author ? ' · ' + info.author : ''}`, Math.floor(W / 1.75)))}</text>`
    + `<text x='${EDGE + 3}' y='${EDGE + 15.6}' font-size='2.4' fill='#444'>${esc(`${on} Bauteile, ${pos} Positionen · Maßstab ${k >= 1 ? `${k.toFixed(2).replace('.', ',')} : 1` : `1 : ${(1 / k).toFixed(2).replace('.', ',')}`} · schwarzer Punkt = Anschluss 1 · rot K = Kathode, rot + = Pluspol`)}</text>`
    + notes.slice(0, 3).map((t, i) => `<text x='${EDGE + 3}' y='${n(H - EDGE - 2 - (Math.min(3, notes.length) - 1 - i) * 2.9)}' font-size='2.2' fill='#7a3b00'>${esc(cut(t, Math.floor(W / 1.2)))}</text>`).join('')
  return { svg: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0,0,${W},${H}' width='${W}mm' height='${H}mm' font-family='Helvetica,Arial,sans-serif'><rect width='${W}' height='${H}' fill='#fff'/>${frame}<g stroke-linecap='round' stroke-linejoin='round'>${boxes.join('')}${out.join('')}</g>${marks.join('')}${names.join('')}</svg>`, parts: on, notes }
}
