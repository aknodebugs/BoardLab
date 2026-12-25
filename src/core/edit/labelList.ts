// Liste aller aufgedruckten Texte: freie Texte und Logos, Namen an Anschlüssen, Bezeichner der Bauteile. Je Eintrag Seite, Sperre,
// ausgeblendet oder nicht, und was dem Druck im Weg steht (Pad, Platinenkante, Bauteilkörper, anderer Text, zu klein).
import type { Board, Footprint, Side, TextItem, Vec2 } from '../model'
import { isPin, maskGrowOf } from '../model'
import { distToLoop, padOutline, pointInPoly, rotate } from '../geom'
import { textLines } from '../export/strokeFont'
import { netLeaf } from '../netNames'
import type { PkgInfo } from '../packages'
import { bodyPrisms } from '../partBody'
import { fabOf, rulesOf } from '../rules'
import { boxCenter, isOff, isRefLabel, labelBox, labelLayer, onL, textBox, type Box, type Label, type SideBox } from './labels'

export type LabelGroup = 'board' | 'names' | 'refs'
export const GROUPS: { k: LabelGroup; label: string }[] = [
  { k: 'board', label: 'Platine und eigene Texte' }, { k: 'names', label: 'Namen und Anschlüsse' }, { k: 'refs', label: 'Bauteil-Bezeichner' }
]
export interface LabelWarn { k: 'pad' | 'small' | 'edge' | 'body' | 'text'; text: string }
export interface LabelRow {
  id: string
  /** fehlt bei Bauteilen, deren Bezeichner nirgends gedruckt ist */
  label?: Label
  /** Platz des Bauteils in board.footprints */
  fp?: number
  ref?: string
  group: LabelGroup
  text: string
  /** Wert, Teilenummer oder Anschluss, zu dem der Text gehört */
  sub: string
  side: Side
  kind: 'SilkS' | 'Cu' | 'Mask'
  hidden: boolean; locked: boolean
  warns: LabelWarn[]
  at: Vec2
  box?: Box
}
export interface LabelList {
  rows: LabelRow[]
  /** Bauteile mit Bezeichner und wie viele davon gedruckt sind */
  parts: number; printed: number
}
export type LabelFilter = 'all' | 'top' | 'bottom' | 'hidden' | 'warn'

const mm = (v: number, d = 2) => String(+v.toFixed(d)).replace('.', ',')
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9+]/g, '')
const sideOf = (layer: string): Side => layer.startsWith('B.') ? 'bottom' : 'top'
const kindOf = (layer: string): LabelRow['kind'] => { const l = onL(layer); return l.endsWith('.Cu') ? 'Cu' : l.endsWith('.Mask') ? 'Mask' : 'SilkS' }
/** Wird der Text überhaupt auf der Platine sichtbar? Fab, Courtyard und Benutzerlagen gehören zur Zeichnung. */
const printed = (layer: string) => /^[FB]\.(SilkS|Cu|Mask)$/.test(onL(layer))
const over = (a: Box, b: Box, m = 0) => a.minX < b.maxX + m && a.maxX > b.minX - m && a.minY < b.maxY + m && a.maxY > b.minY - m
/** Abstand eines Punkts zu einem Rechteck (0 = darin) */
const toBox = (p: Vec2, b: Box) => Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minY - p.y, 0, p.y - b.maxY))

const apart = (a: Box, b: Box) => Math.hypot(Math.max(a.minX - b.maxX, 0, b.minX - a.maxX), Math.max(a.minY - b.maxY, 0, b.minY - a.maxY))

export interface PartBody { fp: number; ref: string; side: Side; box: Box; hit: (p: Vec2) => boolean }
/** Körper der bestückten Bauteile in Platinenkoordinaten; pk liefert die erkannte Bauform. */
export function partBodies(b: Board, pk: (f: Footprint) => PkgInfo | undefined): PartBody[] {
  const out: PartBody[] = []
  b.footprints.forEach((f, fp) => {
    const info = f.dnp || f.noBody ? undefined : pk(f); if (!info) return
    const shapes = bodyPrisms(f, info).filter(p => p.z1 > 0.3).map(p => {
      const put = (q: Vec2): Vec2 => { const r = rotate(q, f.rot); return { x: f.at.x + r.x, y: f.at.y + r.y } }
      return p.c ? { c: put(p.c), r: p.r ?? 0 } : { poly: (p.poly ?? []).map(put) }
    }).filter(s => 'c' in s || s.poly.length > 2)
    if (!shapes.length) return
    const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    for (const s of shapes) for (const q of 'c' in s ? [{ x: s.c!.x - s.r!, y: s.c!.y - s.r! }, { x: s.c!.x + s.r!, y: s.c!.y + s.r! }] : s.poly) { box.minX = Math.min(box.minX, q.x); box.minY = Math.min(box.minY, q.y); box.maxX = Math.max(box.maxX, q.x); box.maxY = Math.max(box.maxY, q.y) }
    out.push({ fp, ref: f.ref, side: f.side, box, hit: p => shapes.some(s => 'c' in s ? Math.hypot(p.x - s.c!.x, p.y - s.c!.y) <= s.r! : pointInPoly(p.x, p.y, s.poly)) })
  })
  return out
}
export const bodyBoxes = (l: PartBody[]): SideBox[] => l.map(x => ({ ...x.box, side: x.side, fp: x.fp }))

/** Punkte entlang der Striche, höchstens 0,15 mm auseinander, dazu die halbe Strichbreite */
function strokePoints(t: TextItem): { pts: Vec2[]; half: number } {
  const pts: Vec2[] = []; let half = 0
  for (const l of textLines(t)) {
    half = Math.max(half, l.w / 2)
    l.pts.forEach((q, i) => {
      const p = l.pts[i - 1]
      if (p) for (let k = 1, n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 0.15); k < n; k++) pts.push({ x: p.x + (q.x - p.x) * k / n, y: p.y + (q.y - p.y) * k / n })
      pts.push(q)
    })
  }
  return { pts, half }
}

/** Bauteile, neben denen ein freier Text meist ihr Name ist: Stecker, Taster, Leuchtdiode … */
const NAMED = /^(header|socket|usb|connector|terminal|button|switch|slide|led|chipLED|ledTHT|ledSMD|buzzer|battery|testpoint|relay|fuse|pot)/i

/** Stand, Urheber, Webadresse: gehört zur Platine, auch wenn der Text neben einem Stecker steht */
const IMPRINT = /\b(rev|ver|version|made|design|www|https?)\b|\bv\s?\d|©|\(c\)|\.(com|de|org|net|io)\b|\b(19|20)\d\d\b/i

export function labelList(b: Board, pk: (f: Footprint) => PkgInfo | undefined): LabelList {
  const rows: LabelRow[] = [], bodies = partBodies(b, pk), byFp = new Map(bodies.map(x => [x.fp, x]))
  const row = (id: string, label: Label, group: LabelGroup, text: string, sub: string, layer: string, locked: boolean, at: Vec2, more: Partial<LabelRow> = {}) =>
    rows.push({ id, label, group, text, sub, side: sideOf(layer), kind: kindOf(layer), hidden: isOff(layer), locked, warns: [], at, ...more })

  // ---------- Freie Texte und Logos ----------
  /** Anschluss, dessen Netz oder Pinname so heißt wie der Text */
  const pins = b.footprints.flatMap((f, fp) => f.ref ? f.pads.filter(p => p.num && isPin(p)).map(p => ({ f, fp, p, names: [p.pin, b.nets[p.net] && netLeaf(b.nets[p.net]), b.nets[p.net]].filter((x): x is string => !!x).map(norm) })) : [])
  const named = b.footprints.map((f, fp) => ({ f, fp, k: pk(f)?.kind ?? '', box: byFp.get(fp)?.box })).filter(x => x.f.ref && x.box && NAMED.test(x.k))
  const belongs = (t: TextItem, c: Vec2, bx: Box): { sub: string; ref: string; fp: number } | null => {
    if (t.text.length > 24 || /\n/.test(t.text.trim())) return null
    const n = norm(t.text)
    let best: typeof pins[number] | undefined, d = 6
    if (n) for (const x of pins) { if (!x.names.includes(n)) continue; const e = Math.hypot(x.p.at.x - c.x, x.p.at.y - c.y); if (e < d) { d = e; best = x } }
    if (best) return { sub: `${best.f.ref} · Pin ${best.p.num}`, ref: best.f.ref, fp: best.fp }
    if (IMPRINT.test(t.text)) return null
    let at: typeof named[number] | undefined, e = 2.5
    for (const x of named) { const q = apart(bx, x.box!); if (q < e) { e = q; at = x } }
    return at ? { sub: at.f.ref, ref: at.f.ref, fp: at.fp } : null
  }
  const KIND = { SilkS: '', Cu: 'Kupfer', Mask: 'Lack frei' }
  b.texts.forEach((t, i) => {
    if (!t.text.trim() || !printed(t.layer)) return
    const box = textBox(t), c = boxCenter(box), a = belongs(t, c, box), k = KIND[kindOf(t.layer)]
    row('t' + i, { k: 'text', i }, a ? 'names' : 'board', t.text, [a?.sub, k].filter(Boolean).join(' · '), t.layer, !!t.locked, c, { box, ...(a ? { ref: a.ref, fp: a.fp } : {}) })
  })
  for (const [id, l] of Object.entries(b.logos ?? {})) {
    const layer = labelLayer(b, { k: 'logo', id }), box = labelBox(b, { k: 'logo', id })
    if (layer && box && printed(layer)) row('l' + id, { k: 'logo', id }, 'board', l.name || 'Logo', ['Logo', KIND[kindOf(layer)]].filter(Boolean).join(' · '), layer, !!l.locked, boxCenter(box), { box })
  }

  // Gleiche Texte (A, B, + …) unterscheidet der Name des nächsten Bauteils
  const same = new Map<string, number>(); for (const r of rows) same.set(r.text, (same.get(r.text) ?? 0) + 1)
  for (const r of rows) if (!r.sub && same.get(r.text)! > 1) {
    let d = 10, near = ''
    b.footprints.forEach((f, fp) => { if (!f.ref || f.pads.length < 2 && !byFp.has(fp)) return; const x = byFp.get(fp)?.box, e = x ? toBox(r.at, x) : Math.hypot(f.at.x - r.at.x, f.at.y - r.at.y); if (e < d) { d = e; near = f.ref } })
    if (near) r.sub = `bei ${near}`
  }

  // ---------- Texte der Bauteile ----------
  let parts = 0, shown = 0
  b.footprints.forEach((f, fp) => {
    const refs = f.texts.map((t, k) => ({ t, k })).filter(x => isRefLabel(f.ref, x.t))
    f.texts.forEach((t, k) => {
      if (!t.text.trim() || !printed(t.layer) || refs.some(x => x.k === k)) return
      const box = textBox(t), c = boxCenter(box), label: Label = { k: 'ref', fp, t: k }
      if (!f.ref) { row(`p${fp}.${k}`, label, 'board', t.text, f.value || f.lib.split(':').pop() || '', t.layer, !!t.locked, c, { box, fp }); return }
      let pin = '', d = 2
      if (t.text !== f.value) for (const p of f.pads) { if (!p.num || !isPin(p)) continue; const e = Math.hypot(p.at.x - c.x, p.at.y - c.y) - Math.min(p.size.x, p.size.y) / 2; if (e < d) { d = e; pin = p.num } }
      row(`p${fp}.${k}`, label, 'names', t.text, t.text === f.value ? `${f.ref} · Wert` : pin ? `${f.ref} · Pin ${pin}` : f.ref, t.layer, !!t.locked, c, { box, fp, ref: f.ref })
    })
    if (!f.ref) return
    const sub = f.value || f.props.MPN || f.props['Manufacturer Part Number'] || ''
    for (const { t, k } of refs) { const box = textBox(t); row(`r${fp}.${k}`, { k: 'ref', fp, t: k }, 'refs', f.ref, sub, t.layer, !!t.locked, boxCenter(box), { box, fp, ref: f.ref }) }
    // Passermarken, Löcher und Druckbilder tragen üblicherweise keinen Bezeichner
    if (!refs.length && (f.noBody || !f.pads.some(isPin) || f.role === 'fiducial')) return
    parts++
    if (refs.some(x => !isOff(x.t.layer))) shown++
    if (!refs.length) rows.push({ id: `n${fp}`, fp, ref: f.ref, group: 'refs', text: f.ref, sub, side: f.side, kind: 'SilkS', hidden: true, locked: false, warns: [], at: f.at })
  })

  // ---------- Was dem Druck im Weg steht ----------
  const fab = fabOf(rulesOf(b), b), std = b.maskExpansion ?? 0.05, loops = b.outline.filter(l => l.length > 2), live = rows.filter(r => !r.hidden && r.box)
  const open: Record<Side, { box: Box; name: string; hit: (p: Vec2, half: number) => boolean }[]> = { top: [], bottom: [] }
  for (const [side, pre] of [['top', 'F'], ['bottom', 'B']] as const) {
    for (const f of b.footprints) for (const p of f.pads) {
      if (!p.layers.includes(`${pre}.Mask`)) continue
      const poly = padOutline(p, maskGrowOf(p, std)); if (poly.length < 3) continue
      const xs = poly.map(q => q.x), ys = poly.map(q => q.y)
      open[side].push({ box: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }, name: f.ref ? p.num ? `Pad ${f.ref}.${p.num}` : `einem Pad von ${f.ref}` : 'einem Pad', hit: (q, half) => pointInPoly(q.x, q.y, poly) || distToLoop(q, poly) < half })
    }
    for (const v of b.vias) {
      if ((side === 'top' ? v.tentTop : v.tentBottom) !== false || v.span && !v.span.includes(side === 'top' ? b.copperLayers[0] : b.copperLayers[b.copperLayers.length - 1])) continue
      const r = v.d / 2 + std
      open[side].push({ box: { minX: v.at.x - r, minY: v.at.y - r, maxX: v.at.x + r, maxY: v.at.y + r }, name: 'einem offenen Via', hit: (q, half) => Math.hypot(q.x - v.at.x, q.y - v.at.y) < r + half })
    }
  }
  live.sort((p, q) => p.box!.minX - q.box!.minX)
  live.forEach((r, i) => {
    const x = r.box!, t = r.label!.k === 'logo' ? null : r.label!.k === 'text' ? b.texts[(r.label as { i: number }).i] : b.footprints[(r.label as { fp: number }).fp].texts[(r.label as { t: number }).t]
    if (t) {
      const { pts, half } = strokePoints(t)
      if (r.kind === 'SilkS') {
        const hit = open[r.side].filter(o => over(o.box, x) && pts.some(p => o.hit(p, half)))
        if (hit.length) r.warns.push({ k: 'pad', text: `Auf ${hit[0].name}${hit.length > 1 ? ` und ${hit.length - 1} weiteren` : ''}: Dort fehlt der Druck.` })
        const lowH = t.size < fab.silkHeight - 1e-3, thin = half > 0 && 2 * half < fab.silkWidth - 1e-3
        if (lowH || thin) r.warns.push({ k: 'small', text: `Zu klein: ${lowH ? `${mm(t.size)} mm hoch (mindestens ${mm(fab.silkHeight)} mm)` : ''}${lowH && thin ? ', ' : ''}${thin ? `Strich ${mm(2 * half)} mm (mindestens ${mm(fab.silkWidth)} mm)` : ''}.` })
      }
      if (loops.length && pts.some(p => loops.some((l, k) => pointInPoly(p.x, p.y, l) !== (k === 0)))) r.warns.push({ k: 'edge', text: 'Ragt über die Platinenkante und wird abgeschnitten.' })
      if (r.kind === 'SilkS') for (const o of bodies) {
        if (o.side !== r.side || !over(o.box, x)) continue
        const n = pts.filter(o.hit).length / Math.max(1, pts.length)
        if (n >= 0.3) { r.warns.push({ k: 'body', text: `Zu ${Math.round(n * 100)} % unter ${o.ref || 'einem Bauteil'}, nach dem Bestücken verdeckt.` }); break }
      }
    }
    for (let k = i + 1; k < live.length && live[k].box!.minX < x.maxX - 0.05; k++) {
      const q = live[k]
      if (q.side !== r.side || q.kind !== r.kind || !over(q.box!, x, -0.05)) continue
      for (const [a, c] of [[r, q], [q, r]] as const) if (!a.warns.some(w => w.k === 'text')) a.warns.push({ k: 'text', text: `Überdeckt sich mit „${c.text.replace(/\s+/g, ' ').slice(0, 24)}“.` })
    }
  })
  return { rows, parts, printed: shown }
}

export function filterRows(rows: LabelRow[], f: LabelFilter, q: string): LabelRow[] {
  const s = q.trim().toLowerCase()
  return rows.filter(r => (f === 'all' || (f === 'hidden' ? r.hidden : f === 'warn' ? r.warns.length > 0 : !r.hidden && r.side === f)) && (!s || `${r.text} ${r.sub} ${r.ref ?? ''}`.toLowerCase().includes(s)))
}
/** Reihenfolge in der Liste: Gruppen, darin freie Texte alphabetisch, der Rest nach Bezeichner (R2 vor R10) */
export function sortRows(rows: LabelRow[]): LabelRow[] {
  const g = (r: LabelRow) => GROUPS.findIndex(x => x.k === r.group), cmp = new Intl.Collator('de', { numeric: true }).compare
  return [...rows].sort((a, b) => g(a) - g(b) || (a.group === 'names' ? cmp(a.sub, b.sub) : 0) || cmp(a.text, b.text) || cmp(a.id, b.id))
}
