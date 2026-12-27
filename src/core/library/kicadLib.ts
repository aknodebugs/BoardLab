// Bauteilbibliothek auf Basis der KiCad-Bibliotheken (Footprints .kicad_mod, Symbole .kicad_sym, 3D-Modelle .step).
// Dieses Modul ist UI-frei: Leser, Suchindex und die Vorschau-Platine für die 3D-Ansicht.
import type { Board, Footprint, Model3D, Vec2 } from '../model'
import { importKicadPcb, KICAD_10 } from '../kicad/importPcb'
import { kicadPlace } from '../kicad/pcbModels'
import { parseSExpr, child, children, num, str, hasAtom, type SExpr } from '../sexpr'
import { arcPoints, padOutline } from '../geom'
import { toEnglish, wordsFor } from './words'

// ---------- Footprints ----------

export interface LibFootprint { footprint: Footprint; descr: string; tags: string }

/** Liest eine .kicad_mod-Datei. Der Footprint liegt im Ursprung, unverdreht, auf der Oberseite. */
export function parseKicadFootprint(text: string, lib = ''): LibFootprint {
  const t = text.trimStart()
  if (!/^\((footprint|module)\s/.test(t)) throw new Error('Keine gültige .kicad_mod-Datei')
  // Der Platinen-Importer liest Footprints bereits vollständig – die Datei wird dafür in eine leere Platine gesetzt.
  // Ihr Formatstand gilt mit: Versatz der 3D-Modelle in Zoll (bis KiCad 4), Rand 0 = „wie Platine" (bis KiCad 8) …
  const v = Number(/^\((?:footprint|module)\s+(?:"(?:[^"\\]|\\.)*"|[^\s()]+)\s+\(version\s+(\d+)\)/.exec(t)?.[1] ?? (t.startsWith('(module') ? 20171130 : KICAD_10))
  const b = importKicadPcb(`(kicad_pcb (version ${Math.min(v, KICAD_10)}) (layers (0 "F.Cu" signal) (31 "B.Cu" signal))\n${t}\n)`, 'lib')
  const fp = b.footprints[0]
  if (!fp) throw new Error('Footprint konnte nicht gelesen werden')
  const name = fp.lib.split(':').pop() ?? fp.lib
  fp.lib = lib ? `${lib}:${name}` : name
  const grab = (k: string) => new RegExp(`\\(${k} "((?:[^"\\\\]|\\\\.)*)"`).exec(t)?.[1].replace(/\\(.)/g, '$1') ?? ''
  return { footprint: fp, descr: grab('descr'), tags: grab('tags') }
}

/** „${KICAD10_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603.step" → „Resistor_SMD.3dshapes/R_0603" (ohne Endung). */
export function kicadModelRel(path: string): string {
  const m = /([^/\\]+\.3dshapes)[/\\]([^/\\]+)\.(wrl|wrz|step|stp|stpz)$/i.exec(path)
  return m ? `${m[1]}/${m[2]}` : ''
}

/** Ordnernamen der entpackten KiCad-Bibliotheken unterhalb des Bibliotheksordners. */
export const KICAD_FP_DIR = 'kicad-footprints-master', KICAD_SYM_DIR = 'kicad-symbols-master', KICAD_3D_DIR = 'kicad-packages3D-master'

/** Platzierungen der Bibliotheksmodelle für alle Bauteile, deren Footprint auf ein vorhandenes KiCad-Modell verweist. */
export function kicadPlacements(board: Board, have: (key: string) => boolean, skip: Set<string>): Model3D[] {
  const out: Model3D[] = []
  for (const f of board.footprints) {
    if (!f.ref || skip.has(f.ref)) continue
    // ein Bauteil kann aus mehreren Modellen bestehen (Sockel und Modul, Kühlkörper und Transistor)
    for (const m of f.models) {
      const rel = m.hide ? '' : kicadModelRel(m.path)
      if (rel && have('kicad:' + rel)) out.push({ key: 'kicad:' + rel, name: rel.split('/').pop()!, ...kicadPlace(f, m) })
    }
  }
  return out
}

const REF_BY_LIB: [RegExp, string][] = [
  [/^Resistor|^Potentiometer|^Varistor/i, 'R'], [/^Capacitor/i, 'C'], [/^Inductor|^Transformer|^Ferrite/i, 'L'], [/^LED/i, 'D'], [/^Diode/i, 'D'],
  [/^Connector|^Jumper|^TerminalBlock|^Socket/i, 'J'], [/^Package_TO|^Transistor/i, 'Q'], [/^Crystal|^Oscillator/i, 'Y'], [/^Button|^Switch/i, 'SW'],
  [/^Fuse/i, 'F'], [/^Relay/i, 'K'], [/^Mounting/i, 'H'], [/^Battery/i, 'BT'], [/^TestPoint/i, 'TP'], [/^Buzzer/i, 'BZ'],
  [/^Fiducial/i, 'FID']
]
export const refPrefixFor = (lib: string) => REF_BY_LIB.find(([re]) => re.test(lib))?.[1] ?? 'U'

/** Kleine Platine, auf der genau dieser Footprint sitzt – damit zeigt die normale 3D-Ansicht ein Bibliotheksteil. */
export function previewBoard(lf: LibFootprint): Board {
  const src = lf.footprint
  const [libName, fpName] = src.lib.includes(':') ? src.lib.split(':') : ['', src.lib]
  const ref = refPrefixFor(libName) + '1'
  const fp: Footprint = { ...src, ref, value: fpName, texts: src.texts.map(t => ({ ...t, text: t.text.replace(/REF\*\*/g, ref) })) }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const grow = (p: Vec2, m = 0) => { if (p.x - m < x0) x0 = p.x - m; if (p.x + m > x1) x1 = p.x + m; if (p.y - m < y0) y0 = p.y - m; if (p.y + m > y1) y1 = p.y + m }
  for (const p of fp.pads) for (const q of padOutline(p)) grow(q)
  for (const g of fp.graphics) {
    if (!/CrtYd|Fab|SilkS/.test(g.layer)) continue
    const s = g.shape
    if (s.t === 'line') { grow(s.a); grow(s.b) } else if (s.t === 'arc') { grow(s.a); grow(s.m); grow(s.b) } else if (s.t === 'circle') grow(s.c, s.r); else s.pts.forEach(p => grow(p))
  }
  if (!Number.isFinite(x0)) { x0 = -3; y0 = -3; x1 = 3; y1 = 3 }
  const m = Math.max(2.5, 0.15 * Math.max(x1 - x0, y1 - y0))
  x0 -= m; y0 -= m; x1 += m; y1 += m
  // Pads bekommen eigene Netze, damit Prüfungen und Anzeigen wie bei einer echten Platine arbeiten
  const nets = ['']
  const byNum = new Map<string, number>()
  fp.pads = fp.pads.map(p => {
    if (!p.num || p.type === 'np_thru') return p
    let n = byNum.get(p.num)
    if (n === undefined) { n = nets.length; nets.push(`Pin ${p.num}`); byNum.set(p.num, n) }
    return { ...p, net: n }
  })
  return {
    name: fpName, source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
    outline: [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]], bbox: { minX: x0, minY: y0, maxX: x1, maxY: y1 },
    graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [fp], nets, warnings: []
  }
}

// ---------- Symbole ----------

export interface SymPin { num: string; name: string; type: string; at: Vec2; rot: number; len: number; unit: number; hidden: boolean }
export type SymShape = { unit: number } & (
  | { t: 'rect'; a: Vec2; b: Vec2; fill: string }
  | { t: 'poly'; pts: Vec2[]; fill: string }
  | { t: 'circle'; c: Vec2; r: number; fill: string }
  | { t: 'text'; at: Vec2; text: string; size: number })
export interface LibSymbol { name: string; extends: string; props: Record<string, string>; pins: SymPin[]; shapes: SymShape[]; units: number; hideNames?: boolean; hideNumbers?: boolean }

const xy = (e: SExpr[] | undefined): Vec2 => ({ x: num(e?.[1]), y: num(e?.[2]) })
const fillOf = (e: SExpr[]) => str(child(child(e, 'fill') ?? [], 'type')?.[1], 'none')
const hidden = (e: SExpr[]) => hasAtom(e, 'hide') || (!!child(e, 'hide') && str(child(e, 'hide')![1]) !== 'no')

/** Pin-Nummer aus der Datei → einzelne Nummern: „[1,15,38,39]" und „[3-6,A1-A3]" (zusammengefasste Pins, KiCad 9) werden aufgelöst, alles andere bleibt. */
export function expandPinNumbers(n: string): string[] {
  const m = /^\[(.+)\]$/.exec(n.trim())
  if (!m) return [n]
  const out: string[] = []
  for (const part of m[1].split(',').map(s => s.trim()).filter(Boolean)) {
    const r = /^([A-Za-z]*)(\d+)\s*-\s*([A-Za-z]*)(\d+)$/.exec(part)
    if (r && r[1] === r[3] && +r[4] >= +r[2] && +r[4] - +r[2] < 500) for (let k = +r[2]; k <= +r[4]; k++) out.push(r[1] + k)
    else out.push(part)
  }
  return out.length ? out : [n]
}

/** Liest eine .kicad_sym-Datei (ein oder mehrere Symbole). Koordinaten wie in der Datei: y nach oben. */
export function parseKicadSymbols(text: string): LibSymbol[] {
  const root = parseSExpr(text)[0]
  if (!Array.isArray(root) || root[0] !== 'kicad_symbol_lib') throw new Error('Keine gültige .kicad_sym-Datei')
  return children(root, 'symbol').map(s => {
    const props: Record<string, string> = {}
    for (const p of children(s, 'property')) props[str(p[1])] = str(p[2])
    const pins: SymPin[] = [], shapes: SymShape[] = []
    let units = 1
    for (const u of children(s, 'symbol')) {
      const m = /_(\d+)_(\d+)$/.exec(str(u[1]))
      const unit = m ? +m[1] : 0, style = m ? +m[2] : 1
      if (unit > units) units = unit
      if (style > 1) continue // De-Morgan-Darstellung auslassen
      for (let i = 2; i < u.length; i++) {
        const c = u[i]
        if (!Array.isArray(c)) continue
        const h = str(c[0])
        if (h === 'rectangle') shapes.push({ unit, t: 'rect', a: xy(child(c, 'start')), b: xy(child(c, 'end')), fill: fillOf(c) })
        else if (h === 'polyline' || h === 'bezier') {
          const pts = (child(c, 'pts') ?? []).filter((q): q is SExpr[] => Array.isArray(q) && q[0] === 'xy').map(q => xy(q))
          if (pts.length > 1) shapes.push({ unit, t: 'poly', pts, fill: fillOf(c) })
        } else if (h === 'circle') shapes.push({ unit, t: 'circle', c: xy(child(c, 'center')), r: num(child(c, 'radius')?.[1]), fill: fillOf(c) })
        else if (h === 'arc') {
          const mid = child(c, 'mid')
          if (mid) shapes.push({ unit, t: 'poly', pts: arcPoints(xy(child(c, 'start')), xy(mid), xy(child(c, 'end'))), fill: fillOf(c) })
        } else if (h === 'text') shapes.push({ unit, t: 'text', at: xy(child(c, 'at')), text: str(c[1]), size: num(child(child(child(c, 'effects') ?? [], 'font') ?? [], 'size')?.[1], 1.27) })
        else if (h === 'pin') {
          const at = child(c, 'at')
          // KiCad 9 fasst gleichnamige Pins als einen zusammen: Nummer „[1,15,38,39]" (auch Bereiche „[3-6]") – hier wieder
          // einzelne Pins am selben Punkt, damit jedes Pad sein Netz bekommt; nur der erste bleibt sichtbar
          const base = { name: str(child(c, 'name')?.[1]), type: str(c[1]), at: xy(at), rot: num(at?.[3]), len: num(child(c, 'length')?.[1]), unit }
          expandPinNumbers(str(child(c, 'number')?.[1])).forEach((n, k) => pins.push({ num: n, ...base, hidden: k > 0 || hidden(c) }))
        }
      }
    }
    const off = (k: string) => { const c = child(s, k); return !!c && hidden(c) }
    return { name: str(s[1]), extends: str(child(s, 'extends')?.[1]), props, pins, shapes, units, ...(off('pin_names') ? { hideNames: true } : {}), ...(off('pin_numbers') ? { hideNumbers: true } : {}) }
  })
}

/** Abgeleitetes Symbol: Grafik und Pins stammen vom Elternsymbol, die Eigenschaften vom Kind. */
export const mergeExtends = (sym: LibSymbol, parent: LibSymbol): LibSymbol => ({ ...sym, pins: parent.pins, shapes: parent.shapes, units: parent.units, hideNames: parent.hideNames, hideNumbers: parent.hideNumbers })

/** Nächste Stufe einer Ableitung (MAX485E → MAX481E → LTC2850xS8); undefined = fertig. chain beginnt beim gewünschten Symbol */
export function baseOf(chain: readonly LibSymbol[], lib: string): string | undefined {
  const next = chain[chain.length - 1].extends
  // eine beschädigte Bibliothek kann im Kreis erben
  if (next && chain.some(s => s.name === next)) throw new Error(`Symbol ${lib}:${chain[0].name} erbt im Kreis (${[...chain.map(s => s.name), next].join(' → ')}).`)
  return next || undefined
}
/** Kette vom gewünschten Symbol bis zum Ursprung zu einem Symbol: Zeichnung und Pins vom Ursprung, Eigenschaften vom ersten */
export const joinChain = (chain: readonly LibSymbol[]): LibSymbol => chain.slice(0, -1).reduceRight((base, s) => mergeExtends(s, base), chain[chain.length - 1])

export const PIN_TYPES: Record<string, string> = {
  input: 'Eingang', output: 'Ausgang', bidirectional: 'bidirektional', tri_state: 'Tri-State', passive: 'passiv', free: 'frei', unspecified: 'unbestimmt',
  power_in: 'Versorgung (Eingang)', power_out: 'Versorgung (Ausgang)', open_collector: 'Open Collector', open_emitter: 'Open Emitter', no_connect: 'nicht verbunden'
}

// ---------- Index und Suche ----------

export interface FpEntry { lib: string; name: string; descr: string; tags: string; pads: number; tht: boolean; model: string; has3d: boolean }
/** file: Dateiname ohne Endung, falls er vom Symbolnamen abweicht; „*" = Sammeldatei <Bibliothek>.kicad_sym */
export interface SymEntry { lib: string; name: string; descr: string; keywords: string; footprint: string; datasheet: string; pins: number; ext: string; file: string }
export type FpRow = [string, string, string, string, number, number, string, number]
export type SymRow = [string, string, string, string, string, string, number, string, string]
export const symPath = (e: { lib: string; name: string; file: string }) => e.file === '*' ? `${KICAD_SYM_DIR}/${e.lib}.kicad_sym` : `${KICAD_SYM_DIR}/${e.lib}.kicad_symdir/${e.file || e.name}.kicad_sym`
export const fpPath = (lib: string, name: string) => `${KICAD_FP_DIR}/${lib}.pretty/${name}.kicad_mod`
/** grund: nur in der mitgelieferten Grundbibliothek (tools/grundbibliothek.ts) – Anzahl in der vollen Bibliothek, aus der sie stammt. */
export interface LibIndexFile<R> { v: 1; built: string; items: R[]; grund?: { symbols: number; footprints: number } }

export const fpFromRow = (r: FpRow): FpEntry => ({ lib: r[0], name: r[1], descr: r[2], tags: r[3], pads: r[4], tht: !!r[5], model: r[6], has3d: !!r[7] })
export const symFromRow = (r: SymRow): SymEntry => ({ lib: r[0], name: r[1], descr: r[2], keywords: r[3], footprint: r[4], datasheet: r[5], pins: r[6], ext: r[7], file: r[8] ?? '' })

/** Ältere Verzeichnisse führen mehrstufig abgeleitete Symbole mit 0 Pins: aus der Kette nachtragen */
export function fillPins(items: SymEntry[]): SymEntry[] {
  const open = items.filter(e => e.ext && !e.pins); if (!open.length) return items
  const all = new Map(items.map(e => [`${e.lib}:${e.name}`, e]))
  for (const e of open) { let b: SymEntry | undefined = e; for (let i = 0; i < 20 && b?.ext && !b.pins; i++) b = all.get(`${e.lib}:${b.ext}`); e.pins = b?.pins ?? 0 }
  return items
}

/** hay: Text zum Durchsuchen; flat: derselbe ohne Trennzeichen in den Wörtern („usb_c_receptacle" → „usbcreceptacle") */
export interface Searchable<T> { items: T[]; hay: string[]; names: string[]; flat: string[] }
const bare = (t: string) => t.replace(/[^a-z0-9äöüß]+/g, ''), flatten = (t: string) => t.split(/\s+/).map(bare).join(' ')
export function searchable<T extends { lib: string; name: string }>(items: T[], extra: (t: T) => string): Searchable<T> {
  const hay = items.map(i => `${i.name} ${i.lib} ${extra(i)}`.toLowerCase())
  return { items, names: items.map(i => i.name.toLowerCase()), hay, flat: hay.map(flatten) }
}
/** Baugröße nach Zollmaß („0603" = 1,6 × 0,8 mm) in einem Footprint-Namen wie R_0603_1608Metric */
export function chipSize(name: string): { inch: string; metric: string } | undefined { const m = /(?:^|_)(\d{4,5})_(\d{4,5})Metric/i.exec(name); return m ? { inch: m[1], metric: m[2] } : undefined }
/** Wie gut passt ein Suchwort zum Eintrag? kleiner = besser, undefined = gar nicht. */
function rank(s: Searchable<unknown>, i: number, t: string, tb: string): number | undefined {
  const n = s.names[i], h = s.hay[i]
  // „0603" meint wie bei JLC das Zollmaß: R_0201_0603Metric ist ein viel kleineres Teil und kommt ans Ende
  if (/^\d{4,5}$/.test(t) && n.includes(t + 'metric') && chipSize(n)?.inch !== t) return 3
  if (h.includes(t)) {
    if (n === t) return -1
    if (n.startsWith(t)) return 0
    const at = n.indexOf(t); return at < 0 ? 2 : /[a-z0-9]/.test(n[at - 1]) ? 1 : 0.9
  }
  // Trennzeichen zählen nicht: „mpu6050" = MPU-6050, „usbc" = USB_C, „sot23" = SOT-23 (vor TSOT-23)
  if (tb.length < 3 || !s.flat[i].includes(tb)) return undefined
  const f = s.flat[i].slice(0, s.flat[i].indexOf(' ') + 1 || undefined); return f.startsWith(tb) ? 0.5 : f.includes(tb) ? 1.5 : 2.5
}
/** Alle Suchwörter müssen vorkommen, deutsche auch in ihrer englischen Entsprechung; Treffer im Namen stehen vorn, kurze Namen vor langen. */
export function searchLib<T>(s: Searchable<T>, query: string, limit = 300, lib = ''): { hits: T[]; total: number } {
  const toks = query.toLowerCase().split(/\s+/).filter(Boolean).map(w => wordsFor(w).map(t => ({ t, b: bare(t) })))
  const found: { i: number; score: number }[] = []
  for (let i = 0; i < s.items.length; i++) {
    if (lib && (s.items[i] as unknown as { lib: string }).lib !== lib) continue
    let score = s.names[i].length / 1000, ok = true
    for (const alt of toks) {
      let best: number | undefined
      for (const { t, b } of alt) { const r = rank(s, i, t, b); if (r !== undefined && (best === undefined || r < best)) best = r }
      if (best === undefined) { ok = false; break }
      score += best
    }
    if (ok) found.push({ i, score })
  }
  if (toks.length) found.sort((a, b) => a.score - b.score)
  return { hits: found.slice(0, limit).map(f => s.items[f.i]), total: found.length }
}
/** Wenn nichts alle Wörter enthält: Einträge mit möglichst vielen davon – Trennzeichen zählen nicht, lange Wörter auch mit ihrem Anfang */
export function similar<T>(s: Searchable<T>, query: string, limit: number): T[] {
  const strip = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const toks = toEnglish(query).split(/[\s/]+/).map(strip).filter(t => t.length > 1); if (!toks.length) return []
  const longest = Math.max(...toks.map(t => t.length))
  const found: { i: number; score: number }[] = []
  for (let i = 0; i < s.items.length; i++) {
    const name = strip(s.names[i]), hay = strip(s.hay[i])
    let score = 0, solid = false
    for (const t of toks) { const head = t.slice(0, Math.max(4, Math.ceil(t.length * 0.6))); const v = name.includes(t) ? 3 : hay.includes(t) ? 2 : t.length >= 5 && name.includes(head) ? 1.5 : 0; score += v; if (v && t.length >= Math.min(4, longest)) solid = true }
    if (solid) found.push({ i, score: score / toks.length - name.length / 1000 })
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit).map(f => s.items[f.i])
}
