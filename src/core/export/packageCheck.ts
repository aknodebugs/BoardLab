// Fertigungspaket zurücklesen und gegen die Platine halten: jede Datei nur aus ihrem Inhalt – so, wie der Fertiger sie bekommt.
// Welche Datei was enthält, sagt ihre eigene Kennzeichnung (sonst Name und Inhalt), nicht der Export. Verbindungen werden aus den
// gezeichneten Kupferbildern und den Bohrdateien neu ermittelt. Was sich nicht prüfen lässt, steht als „nicht geprüft" da.
// Dateien aus BoardLab werden punktgenau verglichen, Dateien anderer Programme zur selben Platine nach dem, worauf es ankommt
// (fabForeign.ts). Mängel, die schon im Layout stecken, stehen für sich: Das Paket kann richtig sein und die Platine trotzdem nicht.
import { isPin, viaLayers, type Board, type Footprint, type Vec2 } from '../model'
import { arcPoints, drillPos, padOutline, pointInPoly } from '../geom'
import { rulesOf } from '../rules'
import { analyzeCopper } from '../edit/copper'
import { restoreRings, viaRing } from '../edit/barrels'
import { unpack, zipEntries, ZIP_LIMITS } from '../import/archive'
import type { Raster } from '../raster'
import { exportGerbers, fabOptionsFor, GBRJOB_ROLE, IPC356_ROLE, type FabOptions } from './gerber'
import { drawGerber, readGerber, type GerberFile, type ReadHole } from './gerberRead'
import { fabFileInfo, fileFunction, infoByName, isDrillText, isGerberText, roleOfInfo, type FabFileInfo } from './fabFiles'
import { bomLines, cplParts, csvText, jlcCplCsv } from './jlc'
import { readIpc356 } from './ipc356'
import { checkForeignHoles, checkForeignImage, diagnose, holesOf, isOwnFile, padPoint, programOf, shifted, shiftOf, voteShift, type NeedHole, type PoolHole } from './fabForeign'
import { asDrawn, checkDrill, checkImage, checkJob, checkNetlist, expectedRaster, layoutBox, makeRaster, neededRoles, sameFrame, wantedHoles, where, type FileResult } from './verify'

export interface PackageFile { name: string; content: string }
export interface PackageCheck {
  /** was geprüft ist, z. B. „Kupfer oben" */
  area: string
  /** Art des Bereichs, wo andere Prüfungen danach entscheiden: Verbindungen, doppelte Bezeichner, Drehung der Bauteile, Prüfsummen */
  kind?: 'nets' | 'names' | 'rotation' | 'sums'
  /** ok = geprüft und richtig, fail = falsch oder fehlt, unknown = nicht prüfbar */
  state: 'ok' | 'fail' | 'unknown'
  /** wie viele Dinge verglichen (ok, unknown) bzw. zu beanstanden sind (fail) */
  count: number
  text: string
  file?: string
  /** Der Mangel steckt schon im Layout; die Dateien geben es richtig wieder */
  layout?: true
}

const list = (l: string[], n = 6) => l.slice(0, n).join(', ') + (l.length > n ? ` und ${l.length - n} weitere` : '')
const f2 = (v: number) => v.toFixed(2).replace('.', ',')
const byName = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
const mod360 = (v: number) => ((v % 360) + 360) % 360, turn = (a: number, b: number) => { const d = mod360(a - b); return Math.min(d, 360 - d) }
const median = (l: number[]) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0 }

/** Paket aus einem ZIP: Name und Text jeder Datei. Listen in UTF-16 (EasyEDA) und alten Zeichensätzen werden richtig gelesen. */
export function packageFiles(zip: Uint8Array): PackageFile[] {
  const budget = { left: ZIP_LIMITS.total }
  return zipEntries(zip).filter(f => !f.name.endsWith('/') && !/(^|\/)(__MACOSX\/|\._)/.test(f.name)).map(f => ({ name: f.name, content: fileText(unpack(zip, f, budget)) }))
}
export function fileText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('windows-1252').decode(b) }
}

/** Tabelle mit Kopfzeile; Trennzeichen , ; oder Tabulator, Felder in Anführungszeichen dürfen es enthalten */
export function readCsv(text: string): { head: string[]; rows: string[][] } {
  const t = text.replace(/^\uFEFF/, ''), first = t.slice(0, (t.search(/[\r\n]/) + 1 || t.length + 1) - 1), sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]
  const rows: string[][] = [[]]
  let cur = '', quoted = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (quoted) { if (c !== '"') cur += c; else if (t[i + 1] === '"') { cur += '"'; i++ } else quoted = false }
    else if (c === '"' && !cur) quoted = true
    else if (c === sep) { rows[rows.length - 1].push(cur); cur = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; rows[rows.length - 1].push(cur); cur = ''; rows.push([]) }
    else cur += c
  }
  rows[rows.length - 1].push(cur)
  const real = rows.filter(r => r.some(x => x.trim()))
  return { head: (real[0] ?? []).map(h => h.trim().toLowerCase()), rows: real.slice(1) }
}
const column = (head: string[], re: RegExp) => head.findIndex(h => re.test(h))

// ---------- Listen für die Bestückung ----------

/** Vergleich zweier Listen von Bezeichnern. Mehrfach vergebene stehen auf der Platine selbst so und werden getrennt genannt. */
function compareRefs(want: string[], got: string[]) {
  const n = (l: string[]) => { const m = new Map<string, number>(); for (const r of l) m.set(r, (m.get(r) ?? 0) + 1); return m }, w = n(want), g = n(got)
  return { dup: [...w].filter(([, k]) => k > 1).map(([r]) => r).sort(byName), missing: [...w].filter(([r, k]) => (g.get(r) ?? 0) < k).map(([r]) => r).sort(byName), extra: [...g.keys()].filter(r => !w.has(r)).sort(byName), twice: [...g].filter(([r, k]) => w.has(r) && k > w.get(r)!).map(([r]) => r).sort(byName) }
}
const repeatNote = (area: string, dup: string[], file?: string): PackageCheck[] => dup.length ? [{ area: `${area} – Bezeichner`, kind: 'names', state: 'fail', count: dup.length, layout: true, text: `${list(dup)}: schon auf der Platine mehrfach vergeben, der Bestücker kann die Teile nicht auseinanderhalten. Im Layout eindeutig benennen.`, file }] : []
const plainValue = (s: string) => s.trim().toLowerCase().replace(/[µμ]/g, 'u').replace(/[Ωω]|\bohms?\b/g, '').replace(/,/g, '.').replace(/\s+/g, '')

/** Stückliste: jedes Teil der Platine genau einmal, mit dem richtigen Wert; fremde Teile fallen auf */
function checkBom(board: Board, text: string, own: boolean, file: string): PackageCheck[] {
  const area = 'Stückliste (BOM)', t = readCsv(text), ref = column(t.head, /^(designator|reference|refs?\b|bezeichner)/), num = column(t.head, /lcsc|jlc|supplier part/), foot = column(t.head, /^(footprint|package|bauform)/), out = column(t.head, /^(dnp|do not (place|populate)|nicht best)/)
  const vals = t.head.map((h, i) => /^(comment|value|val|wert)\b/.test(h) ? i : -1).filter(i => i >= 0)
  if (ref < 0) return [{ area, state: 'unknown', count: 0, text: 'nicht geprüft: keine Spalte mit Bezeichnern gefunden', file }]
  const parts = bomLines(board).flatMap(l => l.refs.map(r => [r, l] as const)), want = new Map(parts), got: string[] = [], wrong: string[] = [], blank: string[] = [], onBoard = new Set(board.footprints.map(f => f.ref)), double = new Set(parts.map(p => p[0]).filter((r, i, l) => l.indexOf(r) !== i))
  for (const r of t.rows) {
    if (out >= 0 && /^(1|x|yes|true|ja|dnp)$/i.test((r[out] ?? '').trim())) continue
    for (const x of (r[ref] ?? '').split(own ? /,/ : /[,;\s]+/).map(q => q.trim()).filter(Boolean)) {
      got.push(x)
      const w = want.get(x); if (!w || double.has(x)) continue
      const same = own ? vals.some(i => (r[i] ?? '').trim() === csvText(w.value)) : vals.some(i => plainValue(r[i] ?? '') === plainValue(w.value))
      if (vals.length && !same) wrong.push(`${x}: „${(r[vals[0]] ?? '').trim()}" statt „${w.value}"`)
      if (num >= 0 && (own || (r[num] ?? '').trim()) && (r[num] ?? '').trim().toUpperCase() !== w.lcsc && (own || w.lcsc)) wrong.push(`${x}: Bestellnummer „${(r[num] ?? '').trim()}" statt „${w.lcsc}"`)
      if (own && foot >= 0 && (r[foot] ?? '').trim() !== csvText(w.footprint)) wrong.push(`${x}: Bauform „${(r[foot] ?? '').trim()}" statt „${w.footprint}"`)
      if (!w.lcsc) blank.push(x)
    }
  }
  const c = compareRefs(parts.map(p => p[0]), got), alien = own ? c.extra : c.extra.filter(r => !onBoard.has(r)), more = own ? [] : c.extra.filter(r => onBoard.has(r))
  const blind = [...(vals.length ? [] : ['Wert']), ...(own && num < 0 ? ['LCSC-Nummer'] : []), ...(own && foot < 0 ? ['Bauform'] : [])]
  const bad = [...(c.missing.length ? [`es fehlen ${list(c.missing)}`] : []), ...(alien.length ? [`nicht auf der Platine oder nicht zu bestellen: ${list(alien)}`] : []), ...(c.twice.length ? [`mehrfach: ${list(c.twice)}`] : []), ...(wrong.length ? [list(wrong, 3)] : [])]
  const note = (more.length ? `. Zusätzlich in der Liste, im Layout nicht zu bestellen: ${list(more)}` : '') + (blind.length ? `. Nicht geprüft, die Spalte fehlt: ${blind.join(', ')}` : '')
  const main: PackageCheck = bad.length ? { area, state: 'fail', count: c.missing.length + alien.length + c.twice.length + wrong.length, text: bad.join('; ') + note, file }
    : { area, state: blind.length ? 'unknown' : 'ok', count: got.length, text: `${got.length} Bauteile in ${t.rows.length} Zeilen, ${c.dup.length ? 'vollständig' : 'jedes genau einmal'}${vals.length ? ', Werte stimmen' : ''}${blank.length ? `. Ohne LCSC-Nummer: ${list(blank.sort(byName))} – beim Bestellen von Hand zuordnen` : ''}${note}`, file }
  return [main, ...repeatNote(area, c.dup, file)]
}

const sideOf = (s: string | undefined) => /^\s*[tf]/i.test(s ?? '') ? 'top' : /^\s*b/i.test(s ?? '') ? 'bottom' : ''
const LOOK = 'Wie der Bestücker ein Teil in seiner Bibliothek ausrichtet, steht in keiner Datei – beim Bestellen in der Vorschau ansehen, vor allem Pin 1 und Polung'

/** Bestückungsliste: jedes Teil genau einmal, auf der richtigen Seite, am richtigen Ort und richtig gedreht; shift = Nullpunkt der Bilddateien */
function checkCpl(board: Board, text: string, own: boolean, shift: Vec2 | null, file: string): PackageCheck[] {
  const area = 'Bestückungsliste (CPL)', cols = (h: string[]) => ({ ref: column(h, /^(designator|ref)/), x: column(h, /^(mid[- ]?x|pos[- ]?x|center[- ]?x|x)\b/), y: column(h, /^(mid[- ]?y|pos[- ]?y|center[- ]?y|y)\b/), rot: column(h, /^rot/), side: column(h, /^(layer|side|tb)/) })
  const t = readCsv(text), c = cols(t.head)
  if (Object.values(c).some(v => v < 0)) return [{ area, state: 'unknown', count: 0, text: 'nicht geprüft: Spalten für Bezeichner, Ort, Drehung oder Seite fehlen', file }]
  const unit = (h: string) => /\bmil\b/.test(h) ? 0.0254 : /\bin(ch)?\b/.test(h) ? 25.4 : 1
  const mm = (s: string | undefined, k: number) => { const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+))\s*(mm|mil|in)?\s*$/i.exec((s ?? '').replace(',', '.')); return m ? Number(m[1]) * (m[2] ? unit(m[2].toLowerCase()) : k) : NaN }
  const read = (rows: string[][], h: string[], q: ReturnType<typeof cols>) => rows.map(r => ({ ref: (r[q.ref] ?? '').trim(), x: mm(r[q.x], unit(h[q.x])), y: -mm(r[q.y], unit(h[q.y])), rot: /^\s*[-+]?[\d.,]+\s*$/.test(r[q.rot] ?? '') ? Number(r[q.rot].replace(',', '.')) : NaN, side: sideOf(r[q.side]) }))
  const rows = read(t.rows, t.head, c), parts = cplParts(board), want = new Map(parts.map(f => [f.ref, f] as const)), any = new Map(board.footprints.filter(f => f.ref).map(f => [f.ref, f] as const)), double = new Set(board.footprints.map(f => f.ref).filter((r, i, l) => l.indexOf(r) !== i))
  const wrong: string[] = [], notes: string[] = [], spin: string[] = []
  let unsure = 0
  const known = rows.flatMap(r => { const f = want.get(r.ref) ?? any.get(r.ref); return f && !double.has(r.ref) ? [{ r, f }] : [] })
  const boxOf = (f: Footprint) => { const p = f.pads.flatMap(q => padOutline(q)); return { x0: Math.min(...p.map(q => q.x), f.at.x), x1: Math.max(...p.map(q => q.x), f.at.x), y0: Math.min(...p.map(q => q.y), f.at.y), y1: Math.max(...p.map(q => q.y), f.at.y) } }
  // Eigener Nullpunkt der Liste: Sie muss denselben haben wie die Bilddateien, sonst sitzt in der Vorschau jedes Teil daneben
  let d = { x: 0, y: 0 }
  if (!own && known.length >= 3) {
    const v = voteShift(known.map(k => k.f.at), known.map(k => k.r)); d = v && v.share > 0.5 ? v.d : { x: median(known.map(k => k.r.x - k.f.at.x)), y: median(known.map(k => k.r.y - k.f.at.y)) }
    if (shift && Math.hypot(d.x - shift.x, d.y - shift.y) > 0.1) wrong.push(`die Liste hat einen anderen Nullpunkt als die Gerber-Dateien: alles ist um ${f2(d.x - shift.x)} / ${f2(shift.y - d.y)} mm versetzt`)
    else if (!shift) { notes.push('ob die Liste denselben Nullpunkt hat wie die Gerber-Dateien, ist nicht geprüft'); unsure++ }
  } else if (!own && shift) d = shift
  const group = (f: Footprint) => f.lib + '|' + f.side, off: { ref: string; far: boolean; g: string; u: Vec2; mm: number }[] = []
  for (const { r, f } of known) {
    const p = { x: r.x - d.x, y: r.y - d.y }, b = boxOf(f), e = own ? 0.01 : 0.1, on = p.x >= b.x0 - e && p.x <= b.x1 + e && p.y >= b.y0 - e && p.y <= b.y1 + e
    if (r.side !== f.side) wrong.push(`${r.ref} auf der falschen Seite`)
    if (Number.isNaN(r.rot)) wrong.push(`${r.ref} ohne Drehung`)
    if (!on) { wrong.push(`${r.ref} liegt laut Liste bei ${f2(r.x)} / ${f2(r.y)} mm, nicht auf dem Bauteil`); continue }
    if (own) continue
    // andere Programme nehmen als Bezugspunkt den Ursprung der Bauform, die Mitte der Pads oder etwas Eigenes – je Bauform aber dasselbe
    const m = Math.min(Math.hypot(p.x - f.at.x, p.y - f.at.y), Math.hypot(p.x - (b.x0 + b.x1) / 2, p.y - (b.y0 + b.y1) / 2)), a = f.rot * Math.PI / 180, dx = p.x - f.at.x, dy = p.y - f.at.y
    off.push({ ref: r.ref, far: m > 0.1, g: group(f), u: { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) }, mm: m })
  }
  for (const o of off) if (o.far) { const g = off.filter(x => x !== o && x.g === o.g), like = g.filter(x => Math.hypot(x.u.x - o.u.x, x.u.y - o.u.y) < 0.1).length; if (g.length >= 2 && !like) wrong.push(`${o.ref} sitzt ${f2(o.mm)} mm neben der Mitte, gleiche Teile nicht`); else { unsure++; if (unsure < 5) notes.push(`${o.ref} hat einen Bezugspunkt ${f2(o.mm)} mm neben der Mitte`) } }
  if (own) {
    // dieselbe Liste, wie BoardLab sie jetzt schreiben würde: findet auch kleine Verschiebungen und Drehungen
    const o = readCsv(jlcCplCsv(board)), now = new Map(read(o.rows, o.head, cols(o.head)).map(r => [r.ref, r]))
    for (const { r } of known) { const w = now.get(r.ref); if (!w) continue; if (Math.hypot(r.x - w.x, r.y - w.y) > 0.005 && !wrong.some(x => x.startsWith(r.ref + ' liegt'))) wrong.push(`${r.ref} liegt ${f2(Math.hypot(r.x - w.x, r.y - w.y))} mm neben seinem Platz`); if (turn(r.rot, w.rot) > 0.02) wrong.push(`${r.ref} ist auf ${r.rot}° gedreht statt ${w.rot}°`) }
  } else {
    // Drehung: gegen das Layout darf jede Bauform einen festen Versatz haben (andere Nulllage), aber nicht jedes Teil einen eigenen
    const groups = new Map<string, { ref: string; plus: number; minus: number }[]>()
    for (const { r, f } of known) if (!Number.isNaN(r.rot)) { const g = group(f), l = groups.get(g) ?? groups.set(g, []).get(g)!; l.push({ ref: r.ref, plus: mod360(r.rot - f.rot), minus: mod360(r.rot + f.rot) }) }
    for (const [g, l] of groups) { if (l.length < 3) continue; const best = (k: 'plus' | 'minus') => l.map(a => l.filter(b => turn(a[k], b[k]) < 1)).reduce((a, b) => b.length > a.length ? b : a), a = best('plus'), b = best('minus'), m = /bottom$/.test(g) && b.length > a.length ? b : a; if (m.length < l.length && m.length >= l.length * 2 / 3) spin.push(...l.filter(x => !m.includes(x)).map(x => x.ref)); else if (m.length < l.length) unsure++ }
    if (spin.length) wrong.push(`anders gedreht als gleiche Teile: ${list(spin)}`)
  }
  const k = compareRefs(parts.map(p => p.ref), rows.map(r => r.ref)), alien = own ? k.extra : k.extra.filter(r => !any.has(r)), more = own ? [] : k.extra.filter(r => any.has(r))
  if (more.length) notes.push(`zusätzlich in der Liste: ${list(more)}`)
  const bad = [...(k.missing.length ? [`es fehlen ${list(k.missing)}`] : []), ...(alien.length ? [`nicht zu bestücken: ${list(alien)}`] : []), ...(k.twice.length ? [`mehrfach: ${list(k.twice)}`] : []), ...(wrong.length ? [list(wrong, 3)] : [])], tail = notes.length ? '. ' + notes.join('; ') : ''
  const main: PackageCheck = bad.length ? { area, state: 'fail', count: k.missing.length + alien.length + k.twice.length + wrong.length, text: bad.join('; ') + tail, file } : { area, state: unsure ? 'unknown' : 'ok', count: rows.length, text: `${rows.length} Bauteile, ${k.dup.length ? 'vollständig' : 'jedes genau einmal'}, Seite und Ort stimmen${own ? ', Drehung wie im Layout' : ''}${tail}`, file }
  return [main, ...repeatNote(area, k.dup, file), ...(want.size ? [{ area: 'Drehung der Bauteile', kind: 'rotation' as const, state: 'unknown' as const, count: want.size, text: 'nicht geprüft: ' + LOOK, file }] : [])]
}

// ---------- Verbindungen ----------

/** Zusammenhängende Kupferstücke eines Bildes: Nummer je Bildpunkt (0 = frei), Nachbarn waagerecht und senkrecht */
function pieces(r: Raster): { at: Int32Array; n: number } {
  const { w, h, data } = r, at = new Int32Array(w * h), up = [0]
  const root = (i: number) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i] } return i }
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (!data[i]) continue
    const l = x && data[i - 1] ? at[i - 1] : 0, u = y && data[i - w] ? at[i - w] : 0
    if (!l && !u) { up.push(up.length); at[i] = up.length - 1; continue }
    at[i] = l || u
    if (l && u && l !== u) { const a = root(l), b = root(u); if (a !== b) up[Math.max(a, b)] = Math.min(a, b) }
  }
  for (let i = 0; i < at.length; i++) if (at[i]) at[i] = root(at[i])
  return { at, n: up.length }
}

/** Hülse zwischen zwei Lagen (ab 0) */
interface Barrel { h: ReadHole; from: number; to: number }
interface Links { shorts: number[][]; opens: Map<number, number>; bare: Set<string>; holes: number }
/** Stellen, deren Netz bekannt ist. drilled: durchgehendes Pad – jeder seiner Ringe muss am Netz hängen, das besorgt erst die Hülse */
interface NetSpot { net: number; at: Vec2; layers: number[]; pad?: string; drilled?: boolean }

const copperRoles = (board: Board) => board.copperLayers.map((_, i, l) => i === 0 ? 'Kupfer oben' : i === l.length - 1 ? 'Kupfer unten' : `Kupfer innen ${i}`)

/** Kupferstücke je Lage, durch die Hülsen verbunden: Welche Netze berühren sich, welche zerfallen? draw zeichnet eine Lage. */
function links(spots: NetSpot[], barrels: Barrel[], n: number, frame: Raster, draw: (l: number, r: Raster) => void, tie: (i: number) => number): Links {
  const up: number[] = [], root = (i: number) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i] } return i }, join = (a: number, b: number) => { const x = root(a), y = root(b); if (x !== y) up[y] = x }
  const node = new Map<number, number>(), spotOn = spots.map((): number[] => []), barrelOn = barrels.map(() => -1), bare = new Set<string>()
  // Kupfer, das die Bohrungswand berührt, hängt zusammen
  const walls = barrels.map(({ h }) => {
    const e = h.slot ?? h, rad = Math.max(0, h.d / 2 - 0.5 / frame.ppm), k = Math.max(1, Math.ceil(Math.hypot(e.x - h.x, e.y - h.y) / 0.2))
    return Array.from({ length: k + 1 }, (_, i) => ({ x: h.x + (e.x - h.x) * i / k, y: h.y + (e.y - h.y) * i / k })).flatMap(c => [c, ...Array.from({ length: 16 }, (_, i) => ({ x: c.x + rad * Math.cos(i * Math.PI / 8), y: c.y + rad * Math.sin(i * Math.PI / 8) }))])
  })
  for (let l = 0; l < n; l++) {
    const r = sameFrame(frame); draw(l, r)
    const p = pieces(r), at = (q: Vec2) => { const x = Math.floor((q.x - r.ox) * r.ppm), y = Math.floor((q.y - r.oy) * r.ppm); return x < 0 || y < 0 || x >= r.w || y >= r.h ? 0 : p.at[y * r.w + x] }
    const id = (k: number) => { const key = k * n + l; let v = node.get(key); if (v === undefined) { node.set(key, v = up.length); up.push(v) } return v }
    spots.forEach((s, i) => { if (!s.layers.includes(l)) return; const k = at(s.at); if (!k) { if (s.pad) bare.add(s.pad); return } spotOn[i].push(id(k)) })
    barrels.forEach((b, i) => { if (l < b.from || l > b.to) return; for (const q of walls[i]) { const k = at(q); if (!k) continue; if (barrelOn[i] < 0) barrelOn[i] = id(k); else join(barrelOn[i], id(k)) } })
  }
  const on = new Map<number, Set<number>>(), of = new Map<number, Set<number>>()
  spots.forEach((s, i) => { if (s.net) spotOn[i].forEach((v, j) => { const k = root(v); (on.get(k) ?? on.set(k, new Set()).get(k)!).add(tie(s.net)); if (s.pad && (!j || s.drilled)) (of.get(s.net) ?? of.set(s.net, new Set()).get(s.net)!).add(k) }) })
  return { shorts: [...on.values()].filter(s => s.size > 1).map(s => [...s].sort((a, b) => a - b)), opens: new Map([...of].map(([i, s]) => [i, s.size])), bare, holes: barrels.length }
}

/** Vias und Pads mit Hülse, wie das Layout sie verlangt */
function layoutHoles(board: Board): NeedHole[] {
  const spans = new Map<string, { from: number; to: number }>()
  for (const v of board.vias) { const on = viaLayers(v, board.copperLayers), a = board.copperLayers.indexOf(on[0]) + 1; if (v.drill > 0 && on.length < board.copperLayers.length) spans.set(a + '-' + on.length, { from: a, to: a + on.length - 1 }) }
  return [...wantedHoles(board, true).map(h => ({ ...h, plated: true })), ...wantedHoles(board, false).map(h => ({ ...h, plated: false })), ...[...spans.values()].flatMap(s => wantedHoles(board, true, s).map(h => ({ ...h, plated: true, from: s.from, last: s.to })))]
}

/**
 * Verbindungen, wie sie aus den Dateien entstehen: Danach darf kein Kupferstück zwei Netze tragen, und alle Pads eines Netzes
 * müssen zusammenhängen. Was schon im Layout offen oder verbunden ist, steht als eigener Eintrag da.
 */
function checkNets(board: Board, copper: Map<string, GerberFile>, barrels: Barrel[], dx: number, opts: FabOptions): PackageCheck[] {
  const area = 'Verbindungen', cu = board.copperLayers, n = cu.length, roles = copperRoles(board), lost = roles.filter(r => !copper.has(r))
  const skip = (text: string): PackageCheck[] => [{ area, kind: 'nets', state: 'unknown', count: 0, text: 'nicht geprüft: ' + text }]
  if (lost.length) return skip(`${list(lost)} fehlt oder ist nicht lesbar`)
  const rs = rulesOf(board), tight = Math.min(rs.clearance, ...rs.classes.flatMap(c => [c.clearance ?? Infinity, c.inner ?? Infinity]), ...(rs.diffPairs ?? []).map(p => p.gap)), frame = makeRaster(board, Math.min(dx, tight / 3), layoutBox(board))
  if (1 / frame.ppm > tight / 2) return skip(`Die Platine ist zu groß, um Abstände von ${f2(tight)} mm im Bild zu trennen`)
  const spots: NetSpot[] = [], away: string[] = [], idx = (l: string) => cu.indexOf(l), all = cu.map((_, i) => i), inside = (p: Vec2) => p.x > frame.ox && p.y > frame.oy && p.x < frame.ox + frame.w / frame.ppm && p.y < frame.oy + frame.h / frame.ppm
  board.footprints.forEach((f, fi) => f.pads.forEach((p, pi) => {
    if (!isPin(p)) return
    const ls = p.layers.map(idx).filter(i => i >= 0), at = padPoint(p), name = `${f.ref || 'Bauteil'} Pad ${p.num || '–'}`
    if (!inside(at)) away.push(name); else if (ls.length) spots.push({ net: p.net, at, layers: ls, pad: `${name}\n${fi}.${pi}`, drilled: p.type === 'thru' && !!p.drill })
  }))
  for (const v of board.vias) { const ls = all.filter(i => viaRing(v, cu[i], board)); if (ls.length && v.d > v.drill) spots.push({ net: v.net, at: v.at, layers: ls }) }
  for (const t of board.tracks) if (idx(t.layer) >= 0) { const p = t.m ? arcPoints(t.a, t.m, t.b) : [t.a, t.b]; spots.push({ net: t.net, at: p.length > 2 ? p[p.length >> 1] : { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, layers: [idx(t.layer)] }) }
  // Netzbrücken und geschlossene Lötbrücken (Kupfer eines Bauteils zwischen seinen eigenen Pads) zählen als ein Netz, werden aber genannt
  const name = (i: number) => board.nets[i] || `Netz ${i}`, tied = new Set<string>(), tie = board.nets.map((_, i) => i), top = (i: number): number => tie[i] === i || tie[i] === undefined ? i : top(tie[i])
  for (const o of analyzeCopper(board, 0, true).owners) { const g = [...(o.allow ?? [])].filter(x => x > 0); if (g.length > 1) tied.add(g.map(name).sort(byName).join(' mit ')); for (const x of g.slice(1)) tie[top(x)] = top(g[0]) }
  const got = links(spots, barrels, n, frame, (l, r) => drawGerber(copper.get(roles[l])!, r), top)
  // Pads ohne Anschluss dürfen sich untereinander berühren (doppelte Pads desselben Beins)
  const real = (s: number[]) => s.some(i => !/^unconnected-/i.test(name(i)))
  const odd = got.shorts.some(real) || [...got.opens.values()].some(k => k > 1) || got.bare.size
  const plan: Links = odd ? links(spots, layoutHoles(board).filter(h => h.plated).map(h => ({ h: { x: h.at.x, y: h.at.y, d: h.d, ...(h.to ? { slot: h.to } : {}) }, from: (h.from ?? 1) - 1, to: (h.last ?? n) - 1 })), n, frame, (l, r) => { expectedRaster(board, roles[l], r, opts) }, top) : got
  const say = (s: number[]) => s.map(name).join(' mit '), known = (s: number[]) => plan.shorts.some(q => s.every(i => q.includes(i))), pad = (l: string[]) => list(l.map(p => p.split('\n')[0]).sort(byName))
  const shorts = got.shorts.filter(s => real(s) && !known(s)).map(say), opens = [...got.opens].filter(([i, k]) => k > 1 && k > (plan.opens.get(i) ?? 0)).map(([i, k]) => `${name(i)} (${k} Teile${(plan.opens.get(i) ?? 0) > 1 ? `, im Layout ${plan.opens.get(i)}` : ''})`).sort(byName), noCu = [...got.bare].filter(p => !plan.bare.has(p))
  const bad = [...(shorts.length ? [`Kurzschluss ${list(shorts, 3)}`] : []), ...(opens.length ? [`nicht durchgehend verbunden: ${list(opens)}`] : []), ...(noCu.length ? [`ohne Kupfer in der Datei: ${pad(noCu)}`] : [])], out: PackageCheck[] = []
  if (bad.length) out.push({ area, kind: 'nets', state: 'fail', count: shorts.length + opens.length + noCu.length, text: bad.join('; ') })
  else out.push({ area, kind: 'nets', state: 'ok', count: got.opens.size, text: `${got.opens.size} Netze mit ${spots.filter(s => s.pad).length} Pads über ${got.holes} Bohrungen nachgerechnet: wie im Layout${odd || away.length ? '' : ', durchgehend verbunden, kein Kurzschluss'}${tied.size ? `. Absichtlich verbunden durch Kupfer eines Bauteils: ${list([...tied], 3)}` : ''}` })
  // schon im Layout
  const s0 = plan.shorts.filter(real).map(say), o0 = [...plan.opens].filter(([, k]) => k > 1).map(([i, k]) => `${name(i)} (${k} Teile)`).sort(byName), b0 = [...plan.bare]
  const own = [...(s0.length ? [`Kurzschluss ${list(s0, 3)}`] : []), ...(o0.length ? [`nicht durchgehend verbunden: ${list(o0)}`] : []), ...(b0.length ? [`Pads ohne Kupfer: ${pad(b0)}`] : []), ...(away.length ? [`${away.length} Pads liegen weit neben der Platine, z. B. ${away[0]}`] : [])]
  if (own.length) out.push({ area: 'Verbindungen im Layout', kind: 'nets', state: 'fail', count: s0.length + o0.length + b0.length + away.length, layout: true, text: `schon im Layout: ${own.join('; ')}. Die Dateien geben das so wieder – vor dem Bestellen im Layout beheben oder prüfen, ob es Absicht ist.` })
  return out
}

/** Prüfnetzliste eines anderen Programms: Netznamen dürfen gekürzt oder anders geschrieben sein, die Zuordnung zu den Pads muss stimmen */
function checkForeignNetlist(board: Board, text: string): FileResult {
  const { records, end, unknown } = readIpc356(text)
  if (!end) return { state: 'fail', detail: 'Datei ist abgeschnitten (Endsatz 999 fehlt)' }
  if (!records.length) return { state: 'unknown', detail: 'nicht geprüft: keine Testpunkte erkannt' }
  const pads = board.footprints.flatMap(f => f.pads.filter(isPin).map(p => ({ key: f.ref + '\n' + p.num, net: p.net, l: padOutline(p, 0.05), c: p.drill ? drillPos(p) : p.at, name: `${f.ref} Pad ${p.num}` })))
  const by = new Map<string, typeof pads>(); for (const p of pads) { const l = by.get(p.key); if (l) l.push(p); else by.set(p.key, [p]) }
  const pairs = records.flatMap(r => { const l = by.get(r.ref + '\n' + r.pin); return l?.length === 1 ? [{ r, p: l[0] }] : [] })
  if (pairs.length < Math.min(3, pads.length)) return { state: 'unknown', detail: `nicht geprüft: Von ${records.length} Testpunkten lassen sich nur ${pairs.length} einem Pad zuordnen` }
  const d = { x: median(pairs.map(q => q.r.x - q.p.c.x)), y: median(pairs.map(q => q.r.y - q.p.c.y)) }, of = new Map<string, Map<number, string[]>>(), seen = new Set<object>(), far: string[] = []
  for (const r of records) {
    const x = r.x - d.x, y = r.y - d.y, l = by.get(r.ref + '\n' + r.pin), p = l?.find(q => pointInPoly(x, y, q.l)); if (!l) continue
    if (!p) { far.push(l[0].name); continue }
    seen.add(p); if (/^N\/?C$/i.test(r.net)) { if (board.footprints.length && pads.filter(q => q.net === p.net).length > 1 && p.net) far.push(`${p.name} ohne Netz`); continue }
    const m = of.get(r.net) ?? of.set(r.net, new Map()).get(r.net)!, n = m.get(p.net); if (n) n.push(p.name); else m.set(p.net, [p.name])
  }
  const mixed: string[] = [], split = new Map<number, string>(), torn: string[] = []
  for (const [net, m] of of) {
    if (m.size > 1) { const s = [...m].sort((a, b) => b[1].length - a[1].length); mixed.push(`${net}: ${s.slice(1).flatMap(x => x[1]).slice(0, 2).join(', ')} gehört im Layout zu ${board.nets[s[1][0]] || 'keinem Netz'}`) }
    for (const i of m.keys()) if (i) { const o = split.get(i); if (o && o !== net) torn.push(`${board.nets[i]} heißt ${o} und ${net}`); else split.set(i, net) }
  }
  const per = new Map<number, number>(); for (const p of pads) per.set(p.net, (per.get(p.net) ?? 0) + 1)
  const miss = pads.filter(p => p.net && per.get(p.net)! > 1 && !seen.has(p) && !far.includes(p.name)).map(p => p.name)
  const bad = [...(mixed.length ? [`falsches Netz: ${list(mixed, 2)}`] : []), ...(torn.length ? [`ein Netz unter zwei Namen: ${list(torn, 2)}`] : []), ...(far.length ? [`nicht auf dem Pad: ${list(far, 3)}`] : []), ...(miss.length ? [`ohne Testpunkt: ${list(miss, 3)}`] : [])]
  if (bad.length) return { state: 'fail', detail: bad.join('; ') }
  if (unknown.length) return { state: 'unknown', detail: `nicht vollständig geprüft: ${unknown.slice(0, 3).join(', ')}` }
  return { state: 'ok', detail: `${seen.size} Pads in ${of.size} Netzen – jedes Pad im richtigen Netz` }
}

// ---------- Das ganze Paket ----------

/** Gemeinsamer Anfang der Dateinamen (Platinenname): Er sagt nichts über die Lage und stört beim Erkennen („Desktop.GBL") */
function commonStart(names: string[]): number {
  if (names.length < 2) return 0
  let n = 0; while (names.every(s => n < s.length && s[n] === names[0][n])) n++
  let p = names[0].slice(0, n); p = p.slice(0, Math.max(p.lastIndexOf('-') + 1, p.lastIndexOf('_') + 1, p.lastIndexOf(' ') + 1, p.lastIndexOf('.'), 0)) // der Punkt vor der Endung bleibt
  return p.replace(/(^|[-_. ])[FB][._]$/, '$1').length
}
/** Dateifunktionen, die nicht zur nackten Platine gehören */
const EXTRA = /^(Other|Drawing|AssemblyDrawing|ArrayDrawing|Drillmap|FabricationDrawing|Component|Glue|Viafill|Vcut|Goldmask|Carbonmask|Peelablemask|Heatsinkmask|Silvermask|Tinmask|Depthrout|Keep-out|Pads|Scoring)\b/i
/**
 * Feiner als das Bild: dieselbe Datei, wie BoardLab sie jetzt schreiben würde, Form für Form. Gemeldet wird zuerst eine Form, die
 * ein Gegenstück der gleichen Art hat, aber bis 0,3 mm daneben sitzt oder anders groß ist. Stammt die Datei aus derselben Version,
 * muss jede Form Punkt für Punkt gleich sein; zwischen zwei Versionen darf sich der Aufbau unterscheiden.
 */
function nudged(file: GerberFile, now: GerberFile): string {
  interface Form { kind: string; c: number[]; sum: string }
  const forms = (g: GerberFile) => g.objects.map((o): Form => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sum = 0, n = 0
    for (const l of o.line ? [o.line] : (o.areas ?? []).map(r => r[0])) for (const p of l) { n++; sum = (sum * 31 + Math.round(p.x * 1e4) * 7 + Math.round(p.y * 1e4)) % 1e12; if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
    const w = (o.w ?? 0) / 2; return { kind: `${o.kind}${o.dark ? '' : '-'}${o.line ? 'r' : 'a'}`, c: [x0 - w, y0 - w, x1 + w, y1 + w], sum: n + ':' + sum }
  })
  const key = (f: Form) => f.kind + f.sum + ',' + f.c.map(v => Math.round(v * 1000)).join(), left = new Map<string, Form[]>(), rest: Form[] = []
  for (const f of forms(now)) { const l = left.get(key(f)); if (l) l.push(f); else left.set(key(f), [f]) }
  for (const f of forms(file)) { const l = left.get(key(f)); if (l?.length) l.pop(); else rest.push(f) }
  const open = [...left.values()].flat(), version = (g: GerberFile) => g.attrs['.GenerationSoftware'] ?? '', twin = version(file) === version(now)
  if (!rest.length && !open.length) return ''
  let n = 0, worst = 0, at: number[] = []
  if (rest.length <= 200) for (const f of rest) { let m = Infinity; for (const o of open) if (o.kind === f.kind) m = Math.min(m, Math.max(...o.c.map((v, i) => Math.abs(v - f.c[i])))); if (m > 0.005 && m < 0.3) { n++; if (m > worst) { worst = m; at = f.c } } }
  if (!n) return twin ? `Im Bild gleich, aber ${Math.max(rest.length, open.length) === 1 ? 'eine Form ist' : `${Math.max(rest.length, open.length)} Formen sind`} nicht genau wie im Layout, z. B. bei ${where({ x: ((rest[0] ?? open[0]).c[0] + (rest[0] ?? open[0]).c[2]) / 2, y: ((rest[0] ?? open[0]).c[1] + (rest[0] ?? open[0]).c[3]) / 2 })}. Layout geändert oder Datei bearbeitet? Neu exportieren` : ''
  return n ? `${n === 1 ? 'eine Form sitzt' : `${n} Formen sitzen`} neben ihrem Platz oder ${n === 1 ? 'ist' : 'sind'} anders groß, am meisten ${worst.toFixed(3).replace('.', ',')} mm bei ${where({ x: (at[0] + at[2]) / 2, y: (at[1] + at[3]) / 2 })}` : ''
}
/** Angaben der eigenen Jobdatei (Lagenaufbau, Abstände, Maße), die anders sind, als BoardLab sie jetzt schreiben würde. Namen und Zeit zählen nicht. */
function jobDiffers(text: string, now: string): string[] {
  const out: string[] = [], show = (v: unknown) => v === undefined ? 'nichts' : typeof v === 'object' ? 'eine Liste' : typeof v === 'number' ? String(v).replace('.', ',') : String(v)
  const walk = (a: unknown, b: unknown, path: string) => {
    if (typeof a === 'object' && typeof b === 'object' && a && b) { const p = a as Record<string, unknown>, q = b as Record<string, unknown>; for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) if (!/^(Header|FilesAttributes|ProjectId)$/.test(k)) walk(p[k], q[k], path ? `${path}.${k}` : k) }
    else if (a !== b && !(typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-6)) out.push(`${path}: ${show(a)} statt ${show(b)}`)
  }
  try { walk(JSON.parse(text), JSON.parse(now), '') } catch { /* unlesbar: meldet checkJob */ }
  return out
}
interface Entry { name: string; content: string; info: FabFileInfo; role?: string; own: boolean; gerber?: GerberFile }
const isImage = (e: Entry) => ['copper', 'mask', 'paste', 'silk', 'profile'].includes(e.info.kind) && isGerberText(e.content)

/**
 * Ganzes Paket prüfen (Gerber, Bohrdateien, Prüfnetzliste, Jobdatei, Stückliste, Bestückungsliste). `files` = Name und Inhalt, wie
 * sie im Paket stehen (aus einem ZIP: packageFiles). dx = Bildpunkt in mm für den Vergleich der Lagen.
 */
export function checkPackage(board: Board, files: PackageFile[], opts: FabOptions = fabOptionsFor(board), dx = 0.05): PackageCheck[] {
  board = restoreRings(board)
  const nCu = board.copperLayers.length, parts = cplParts(board).length, lead: PackageCheck[] = [], out: PackageCheck[] = []
  const base = files.map(f => f.name.replace(/^.*[\\/]/, '')), start = commonStart(base.filter((_, i) => isGerberText(files[i].content) || isDrillText(files[i].content)))
  const all = files.map((f, i): Entry => { const name = base[i], info = fabFileInfo(name.slice(start) || name, f.content); return { name, content: f.content, info, own: isOwnFile(f.content), role: info.kind === 'netlist' ? IPC356_ROLE : info.kind === 'job' ? GBRJOB_ROLE : roleOfInfo(info, nCu) } })
  const images = all.filter(isImage), drills = all.filter(e => e.info.kind === 'drill' && (isDrillText(e.content) || isGerberText(e.content))), tech = [...images, ...drills], own = tech.some(e => e.own)
  for (const e of images) e.gerber = readGerber(e.content)
  board = asDrawn(board, images.find(e => e.role === 'Platinenkontur')?.gerber)
  const ext = layoutBox(board), roles = neededRoles(board)
  const add = (area: string, r: FileResult, file?: string, count = 1): PackageCheck => { const c: PackageCheck = { area, state: r.state, count, text: r.detail, ...(file ? { file } : {}) }; out.push(c); return c }

  // Name und Inhalt müssen dasselbe sagen: Viele Fertiger gehen nach dem Namen
  for (const e of tech) if (e.info.by === 'attribut') {
    const n = infoByName(e.name.slice(start) || e.name), role = n ? roleOfInfo({ ...n, by: 'name' }, nCu) : undefined, inner = (r?: string) => /^Kupfer innen/.test(r ?? '')
    if (role && e.role && role !== e.role && !(!e.own && inner(role) && inner(e.role)) && !(e.info.kind === 'drill' && /Lage/.test(e.role + role) && n!.plated !== false)) lead.push({ area: 'Dateiname', state: 'fail', count: 1, text: `${e.name}: Der Name steht für „${role}", in der Datei steht „${e.role}". Viele Fertiger gehen nach dem Namen – umbenennen.`, file: e.name })
  }
  // Innenlagen, die nur der Name nummeriert: Manche Programme zählen ab der ersten Innenlage, andere ab der obersten Lage
  const inner = images.filter(e => e.info.kind === 'copper' && e.info.by === 'name' && !e.info.side), named = inner.filter(e => e.info.layer !== undefined).sort((a, b) => a.info.layer! - b.info.layer!)
  if (named.length === nCu - 2 && named.length === inner.length && new Set(named.map(e => e.info.layer)).size === named.length) named.forEach((e, i) => { e.role = `Kupfer innen ${i + 1}` })
  const loose = inner.filter(e => !e.role)

  // Nullpunkt: BoardLab schreibt in Koordinaten der Platine; andere Programme dürfen einen eigenen haben, aber überall denselben
  const strange = images.filter(e => !e.own), prof = strange.find(e => e.role === 'Platinenkontur' && e.gerber!.objects.length)?.gerber
  const d = strange.length || drills.some(e => !e.own) ? own ? { x: 0, y: 0 } : shiftOf(board, strange.filter(e => e.info.kind === 'copper').map(e => e.gerber!), prof) : { x: 0, y: 0 }, shift = d ?? { x: 0, y: 0 }
  if (!own) for (const e of strange) e.gerber = shifted(e.gerber!, shift)
  if (own && tech.some(e => !e.own)) lead.push({ area: 'Herkunft der Dateien', state: 'unknown', count: tech.filter(e => !e.own).length, text: `gemischt: ${list(tech.filter(e => !e.own).map(e => e.name))} ${tech.filter(e => !e.own).length === 1 ? 'kommt' : 'kommen'} nicht aus BoardLab – gehört das zum selben Stand?` })
  else if (!own && tech.length) {
    const by = [...new Set(tech.map(e => programOf(e.content)).filter(Boolean))], from = by.length ? `Dateien von ${list(by, 3)}` : 'Dateien eines anderen Programms'
    lead.push(d ? { area: 'Herkunft der Dateien', state: by.length > 1 ? 'unknown' : 'ok', count: tech.length, text: `${from}: verglichen, worauf es ankommt, nicht Punkt für Punkt. ${shift.x || shift.y ? `Nullpunkt um ${f2(shift.x)} / ${f2(-shift.y)} mm versetzt, für den Fertiger ohne Bedeutung` : 'Gleicher Nullpunkt wie im Layout'}${by.length > 1 ? '. Mehrere Programme: gehört alles zum selben Stand?' : ''}` } : { area: 'Herkunft der Dateien', state: 'unknown', count: tech.length, text: `${from}: Der Nullpunkt ließ sich nicht ermitteln, verglichen wurde ohne Versatz` })
  }

  // Bilder
  const by = new Map<string, Entry[]>(), copper = new Map<string, GerberFile>()
  for (const e of images) if (e.role) { const l = by.get(e.role); if (l) l.push(e); else by.set(e.role, [e]) }
  const fresh = own ? new Map(exportGerbers(board, opts).map(f => [f.role, f.content])) : new Map<string, string>()
  const judge = (e: Entry): FileResult => {
    const r = e.own ? checkImage(board, e.role!, e.gerber!, opts, dx, ext) : checkForeignImage(board, e.role!, e.gerber!, opts, dx, ext)
    if (e.own && r.state === 'ok' && fresh.has(e.role!)) { let n = nudged(e.gerber!, readGerber(fresh.get(e.role!)!)); if (n && /^Bestückungsdruck/.test(e.role!)) { const drawn = exportGerbers(board, { ...opts, silkAsDrawn: true }).find(f => f.role === e.role); if (drawn && !nudged(e.gerber!, readGerber(drawn.content))) n = '' } if (n) return { state: 'fail', detail: n } }
    if (r.state !== 'fail' || !e.gerber!.end || !e.gerber!.objects.length || /^Bestückungsdruck/.test(e.role!)) return r
    const why = diagnose(board, e.role!, e.gerber!, opts, [...roles, 'Platinenkontur'].filter(x => !/^(Bohrungen|Bestückungsdruck)/.test(x)), ext)
    return why ? { ...r, detail: `${why}${why.endsWith('?') ? '' : '.'} ${r.detail[0].toUpperCase()}${r.detail.slice(1)}` } : r
  }
  for (const [role, l] of by) {
    const res = l.map(e => ({ e, r: judge(e) })), good = res.filter(x => x.r.state === 'ok'), pick = good[0] ?? res.find(x => x.e.gerber!.objects.length) ?? res[0]
    if (l.length > 1 && l.some(e => e.own)) { out.push({ area: role, state: 'fail', count: l.length, text: `zwei Dateien für dieselbe Lage: ${l.map(e => e.name).join(' und ')}` }) }
    else add(role, pick.r, pick.e.name)
    if (l.length > 1 && l.every(e => !e.own)) for (const x of res) if (x !== pick && x.e.gerber!.objects.length && x.r.state !== 'ok') out.push({ area: role, state: 'unknown', count: 1, text: `${x.e.name} beschreibt dieselbe Lage anders (${x.r.detail}) – vor dem Bestellen klären, welche gilt, und die andere weglassen`, file: x.e.name })
    if (/^Kupfer/.test(role) && pick.e.gerber!.end && !pick.e.gerber!.unknown.length && !/Negative/i.test(pick.e.gerber!.attrs['.FilePolarity'] ?? '')) copper.set(role, pick.e.gerber!)
  }
  for (const e of loose) out.push({ area: 'Kupfer innen', state: 'unknown', count: 1, text: `${e.name}: nicht geprüft, die Nummer der Innenlage ist nicht zu erkennen`, file: e.name })

  // Bohrungen
  const need = layoutHoles(board), barrels: Barrel[] = [], wantRole = (r: string) => { const s = /Lage (\d+) bis (\d+)/.exec(r); return wantedHoles(board, !/nicht/.test(r), s ? { from: +s[1], to: +s[2] } : undefined) }
  let drilled = false
  if (drills.length && drills.every(e => e.own && e.role)) {
    const seen = new Map<string, string>()
    for (const e of drills) {
      const f = holesOf(e.content), s = /Lage (\d+) bis (\d+)/.exec(e.role!)
      if (seen.has(e.role!)) { out.push({ area: e.role!, state: 'fail', count: 2, text: `zwei Dateien für dieselben Bohrungen: ${seen.get(e.role!)} und ${e.name}`, file: e.name }); continue }
      seen.set(e.role!, e.name); add(e.role!, checkDrill(wantRole(e.role!), e.content), e.name, Math.max(1, f.holes.length))
      if (!/nicht/.test(e.role!)) for (const h of f.holes) barrels.push({ h, from: s ? +s[1] - 1 : 0, to: s ? +s[2] - 1 : nCu - 1 })
    }
  } else if (drills.length) {
    drilled = true
    const pool: PoolHole[] = [], cut: string[] = [], odd: string[] = [], again: string[] = []
    // Manche Programme legen dieselben Bohrungen zweimal bei: einmal alle, einmal nur die Vias. Der Auszug zählt nicht noch einmal
    const spot = (h: { x: number; y: number; d: number; slot?: Vec2 }) => [h.x, h.y, h.d, h.slot?.x ?? '', h.slot?.y ?? ''].map(v => typeof v === 'number' ? v.toFixed(3) : v).join(':')
    const sets = drills.map(e => ({ e, all: new Set(holesOf(e.content).holes.map(spot)) })).sort((a, b) => b.all.size - a.all.size), full: typeof sets = []
    const span = (e: Entry) => `${e.info.from ?? 1}-${e.info.to ?? nCu}-${e.info.plated ?? '?'}`
    // Ein abgeschnittener Auszug ist trotzdem eine kaputte Datei: Er wird unten gemeldet
    for (const s of sets) if (s.all.size && holesOf(s.e.content).end && full.some(f => span(f.e) === span(s.e) && [...s.all].every(k => f.all.has(k)))) again.push(s.e.name); else full.push(s)
    for (const e of drills.filter(e => !again.includes(e.name))) {
      const f = holesOf(e.content), s = !e.own && !own ? shift : { x: 0, y: 0 }; if (!f.end) cut.push(e.name); if (f.unknown.length) odd.push(`${e.name}: ${f.unknown[0]}`)
      // Sacklöcher und verdeckte Vias haben immer eine Hülse
      const part = e.info.from !== undefined && e.info.to !== undefined && (e.info.from > 1 || e.info.to < nCu) ? { from: e.info.from, to: e.info.to } : {}
      for (const h of f.holes) pool.push({ ...h, x: h.x - s.x, y: h.y - s.y, ...(h.slot ? { slot: { x: h.slot.x - s.x, y: h.slot.y - s.y } } : {}), ...(h.plated === undefined && (e.info.plated !== undefined || part.from) ? { plated: e.info.plated ?? true } : {}), file: e.name, ...part })
    }
    const r = checkForeignHoles(need, pool), names = drills.map(e => e.name).join(', ')
    let why = ''
    if (r.state === 'fail') { const v = voteShift(need.map(h => h.at), pool); if (v && v.share > 0.9 && Math.hypot(v.d.x, v.d.y) > 0.03) why = `Alle Bohrungen sind gegenüber dem Kupfer um ${f2(v.d.x)} / ${f2(-v.d.y)} mm versetzt. ` }
    const res: FileResult = cut.length ? { state: 'fail', detail: `abgeschnitten (Ende M30 fehlt): ${list(cut)}. ${r.detail}` } : r.state !== 'fail' && odd.length ? { state: 'unknown', detail: `nicht vollständig geprüft, nicht verstanden: ${list(odd, 3)}` } : { state: r.state, detail: why + r.detail }
    if (again.length) res.detail += `. ${list(again)}: Auszug derselben Bohrungen, nicht doppelt gezählt`
    add('Bohrungen', res, drills.length === 1 ? names : undefined, Math.max(1, pool.length))
    for (const h of pool) { const w = r.hits.get(h), plated = h.plated ?? w?.plated ?? true; if (plated) barrels.push({ h, from: (h.from ?? w?.from ?? 1) - 1, to: (h.to ?? w?.last ?? nCu) - 1 }) }
  }

  // Netzliste, Jobdatei, Listen für die Bestückung
  let bom = false, cpl = false
  const job = (e: Entry): FileResult => {
    const r = checkJob(board, all, e.content, e.own ? 0.01 : 0.3), odd = r.state === 'ok' && e.own && fresh.has(GBRJOB_ROLE) ? jobDiffers(e.content, fresh.get(GBRJOB_ROLE)!) : []
    return odd.length ? { state: 'fail', detail: `anders als im Layout: ${list(odd, 3)}` } : r
  }
  const drawings: string[] = [], foreign: string[] = []
  for (const role of [IPC356_ROLE, GBRJOB_ROLE]) {
    const l = all.filter(e => e.role === role), name = role === IPC356_ROLE ? 'Prüfnetzliste' : 'Jobdatei'
    if (l.length > 1) out.push({ area: role, state: 'fail', count: l.length, text: `zwei Dateien: ${l.map(e => e.name).join(' und ')}` })
    else if (l.length) add(role, role === GBRJOB_ROLE ? job(l[0]) : l[0].own ? checkNetlist(board, l[0].content) : checkForeignNetlist(board, l[0].content), l[0].name)
    else out.push({ area: role, state: 'unknown', count: 0, text: `${name} nicht im Paket – für die Fertigung nicht zwingend` })
  }
  for (const e of all) {
    if (e.info.kind === 'bom') { if (bom) out.push({ area: 'Stückliste (BOM)', state: 'fail', count: 2, text: `zweite Stückliste: ${e.name}`, file: e.name }); else out.push(...checkBom(board, e.content, own, e.name)); bom = true }
    else if (e.info.kind === 'cpl') { if (cpl) out.push({ area: 'Bestückungsliste (CPL)', state: 'fail', count: 2, text: `zweite Bestückungsliste: ${e.name}`, file: e.name }); else out.push(...checkCpl(board, e.content, own, tech.length ? d : null, e.name)); cpl = true }
    else if (!e.role && !tech.includes(e)) (EXTRA.test(fileFunction(e.content)) ? drawings : foreign).push(e.name)
    else if (e.role && !tech.includes(e) && !/netlist|job/.test(e.info.kind) && !roles.includes(e.role)) out.push({ area: e.role, state: 'unknown', count: 1, text: `${e.name}: nicht geprüft, das ist keine Gerber- oder Bohrdatei`, file: e.name })
  }
  if (drawings.length) out.push({ area: 'Zusatzdateien', state: 'unknown', count: drawings.length, text: `Zeichnungen und Zusatzlagen, nicht geprüft: ${list(drawings)}` })
  if (foreign.length) out.push({ area: 'Datei nicht erkannt', state: 'unknown', count: foreign.length, text: `nicht geprüft, Inhalt nicht zuzuordnen: ${list(foreign)}` })
  if (parts && !bom) out.push({ area: 'Stückliste (BOM)', state: 'unknown', count: 0, text: 'nicht im Paket – für die Bestückung nötig, für die Platine allein nicht' })
  if (parts && !cpl) out.push({ area: 'Bestückungsliste (CPL)', state: 'unknown', count: 0, text: 'nicht im Paket – für die Bestückung nötig, für die Platine allein nicht' })

  // Was fehlt, sieht sonst niemand
  for (const role of roles) {
    if (by.has(role) || (/^Bohrungen/.test(role) && (drilled || drills.some(e => e.role === role)))) continue
    const guess = loose.length > 0 && /^Kupfer innen/.test(role), blank = !/^(Kupfer|Bohrungen|Platinenkontur)/.test(role) && !own && tech.length > 0 && (() => { const r = makeRaster(board, 0.2, ext); expectedRaster(board, role, r, opts); return !r.data.some(Boolean) })()
    if (blank) out.push({ area: role, state: 'ok', count: 0, text: 'nicht im Paket – im Layout ist dort auch nichts' })
    else if (guess) out.push({ area: role, state: 'unknown', count: 0, text: `keine Datei sicher zuzuordnen, vielleicht ${list(loose.map(e => e.name))}` })
    else if (/^Lotpaste/.test(role) && !own && tech.length) out.push({ area: role, state: 'unknown', count: 0, text: 'nicht im Paket – nur für Schablone und Bestückung nötig' })
    else { const e = all.find(x => x.role === role && !tech.includes(x)); out.push({ area: role, state: 'fail', count: 1, text: e ? `${e.name} ist ${e.content.trim() ? 'keine lesbare Fertigungsdatei' : 'leer'}` : 'Datei fehlt im Paket', ...(e ? { file: e.name } : {}) }) }
  }
  const nets = checkNets(board, copper, barrels, dx, opts), order = [...roles, 'Bohrungen', IPC356_ROLE, GBRJOB_ROLE], rank = (c: PackageCheck) => { const i = order.indexOf(c.area); return i < 0 ? 99 : i }
  const tail = out.filter(c => rank(c) === 99)
  return [...lead, ...out.filter(c => rank(c) < 99).sort((a, b) => rank(a) - rank(b)), ...nets, ...tail]
}
