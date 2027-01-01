// Fertigungsdaten: Gerber RS-274X (mit X2-Attributen) je Lage und Excellon-Bohrdaten.
// Koordinaten in mm mit 6 Nachkommastellen, y nach oben (Board-y wird negiert).
// Kupferflächen mit Aussparungen werden als ein Kantenzug mit Schlitzen geschrieben, nicht mit heller Polarität:
// Eine helle Aussparung löscht alles, was vorher dort lag – also auch eine Kupferinsel eines anderen Netzes, die in
// der Aussparung sitzt (bis 0.7.3 fehlten solche Inseln in der Datei).
import { maskGrowOf, viaLayers, viaOn, type Board, type Pad, type Shape, type TextItem, type Vec2, type Via } from '../model'
import { arcPoints, circlePoints, drillAxis, drillOutline, drillPos, HAIR, keyhole, padOutline } from '../geom'
import { textStrokes } from './strokeFont'
import { checkLayout } from '../edit/copper'
import { restoreRings, viaRing } from '../edit/barrels'
import { fabSilk } from '../edit/silkWidth'
import { pasteApertures } from './paste'
import { exportIpc356 } from './ipc356'
import { BOARDLAB_VERSION, exportGbrJob, isoDate } from './gbrjob'
import { guessedOutline } from '../contour'
import { roundCutsAsHoles } from './roundHoles'
import { fileStem } from './fileName'

export interface FabFile { name: string; content: string; role: string }
export interface FabOptions {
  /** Bestückungsdruck in der gezeichneten Breite, auch wenn der Fertiger ihn so nicht druckt (Vergleich mit älteren Paketen) */ silkAsDrawn?: boolean
  maskExpansion: number; baseName?: string
  /** Lotpasten-Rand je Seite in mm (negativ = kleiner als das Pad), Standard 0 */
  pasteMargin?: number
  /** Zeitstempel für X2 (TF.CreationDate), Netzliste und Jobdatei; Standard: jetzt */
  date?: Date
  /** IPC-D-356A-Netzliste und Gerber-Jobdatei weglassen (nur Gerber und Bohrdaten) */
  gerberOnly?: boolean
  /** Oberfläche für die Jobdatei; fehlt, solange sie nicht gewählt ist */
  finish?: string
}
export const defaultFabOptions: FabOptions = { maskExpansion: 0.05 }
export const IPC356_ROLE = 'Prüfnetzliste (IPC-D-356A)'
export const GBRJOB_ROLE = 'Gerber-Jobdatei'

const co = (v: number) => String(Math.round(v * 1e6))
const fx = (v: number) => (Math.round(v * 1e6) / 1e6).toFixed(6)

class Gerber {
  private body: string[] = []
  private aps = new Map<string, number>()
  private cur = 0
  /** attrs: weitere Dateiattribute (TF.CreationDate, TF.SameCoordinates …) */
  constructor(private fileFunction: string, private positive = true, private attrs: string[] = []) {}
  private ap(def: string): void {
    let d = this.aps.get(def)
    if (!d) { d = 10 + this.aps.size; this.aps.set(def, d) }
    if (d !== this.cur) { this.body.push(`D${d}*`); this.cur = d }
  }
  private xy(p: Vec2) { return `X${co(p.x)}Y${co(-p.y)}` }
  /** Linienzug mit runder Blende. */
  stroke(pts: Vec2[], w: number, close = false) {
    if (pts.length < 1) return
    this.ap(`C,${fx(Math.max(w, HAIR))}`)
    this.body.push(`${this.xy(pts[0])}D02*`)
    if (pts.length === 1) { this.body.push(`${this.xy(pts[0])}D01*`); return }
    for (let i = 1; i < pts.length; i++) this.body.push(`${this.xy(pts[i])}D01*`)
    if (close) this.body.push(`${this.xy(pts[0])}D01*`)
  }
  circle(c: Vec2, d: number) { if (d > 0) { this.ap(`C,${fx(d)}`); this.body.push(`${this.xy(c)}D03*`) } }
  rect(c: Vec2, w: number, h: number) { if (w > 0 && h > 0) { this.ap(`R,${fx(w)}X${fx(h)}`); this.body.push(`${this.xy(c)}D03*`) } }
  oval(c: Vec2, w: number, h: number) { if (w > 0 && h > 0) { this.ap(`O,${fx(w)}X${fx(h)}`); this.body.push(`${this.xy(c)}D03*`) } }
  region(pts: Vec2[]) {
    if (pts.length < 3) return
    this.body.push('G36*', `${this.xy(pts[0])}D02*`)
    for (let i = 1; i < pts.length; i++) this.body.push(`${this.xy(pts[i])}D01*`)
    this.body.push(`${this.xy(pts[0])}D01*`, 'G37*')
  }
  /** Pad mit optionaler Aufweitung (Lötstopp). Einfache Formen als Blitz, gedrehte/abgerundete als Fläche. */
  pad(p: Pad, grow = 0) {
    const w = p.size.x + 2 * grow, h = p.size.y + 2 * grow
    if (w <= 0 || h <= 0) return
    const r = ((p.rot % 180) + 180) % 180, ortho = Math.abs(r) < 0.01 || Math.abs(r - 90) < 0.01 || Math.abs(r - 180) < 0.01
    const swap = Math.abs(r - 90) < 0.01
    if (p.poly) this.region(padOutline(p, grow))
    else if (p.shape === 'circle' && Math.abs(p.size.x - p.size.y) < 1e-6) this.circle(p.at, w)
    else if (p.shape === 'rect' && ortho) this.rect(p.at, swap ? h : w, swap ? w : h)
    else if (p.shape === 'oval' && ortho) this.oval(p.at, swap ? h : w, swap ? w : h)
    else this.region(padOutline(p, grow))
  }
  shape(s: Shape, minW = 0.1) {
    const w = s.w > 0 ? s.w : minW
    if (s.t === 'line') this.stroke([s.a, s.b], w)
    else if (s.t === 'arc') this.stroke(arcPoints(s.a, s.m, s.b, 0.05), w)
    else if (s.t === 'circle') { if (s.fill) this.circle(s.c, 2 * s.r + (s.w > 0 ? s.w : 0)); else this.stroke(circlePoints(s.c, s.r), w, true) }
    else { if (s.fill) this.region(s.pts); if (s.w >= HAIR || !s.fill) this.stroke(s.pts, w, true) }
  }
  text(t: TextItem) { const { lines, width, areas } = textStrokes(t); for (const l of lines) this.stroke(l, width); for (const a of areas) this.region(a) }
  toString(): string {
    const head = [`%TF.GenerationSoftware,BoardLab,BoardLab,${BOARDLAB_VERSION}*%`, ...this.attrs.map(a => `%${a}*%`), `%TF.FileFunction,${this.fileFunction}*%`, `%TF.FilePolarity,${this.positive ? 'Positive' : 'Negative'}*%`, '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', 'G01*', 'G75*']
    const ads = [...this.aps].map(([def, d]) => `%ADD${d}${def}*%`)
    return [...head, ...ads, ...this.body, 'M02*', ''].join('\n')
  }
}

/** Kleinere Löcher (mm) kann niemand bohren – solche Werte sind Platzhalter in der Quelldatei */
const MIN_HOLE = 0.05

/** Grund einer Exportsperre. Entschieden wird am Feld id, nie am Text. */
export interface FabBlocker { id: 'unfilled' | 'planes' | 'outline-guessed' | 'outline-missing' | 'tiny-hole' | 'short'; text: string }
/** Sperren, die den Umriss der Platine betreffen */
export const isOutlineBlocker = (b: FabBlocker) => b.id === 'outline-guessed' || b.id === 'outline-missing'
/** Gründe, aus denen ein Export falsche Platinen ergeben würde. Leere Liste = Export zulässig. */
export const fabBlockers = (board: Board): string[] => fabBlockerList(board).map(b => b.text)
export function fabBlockerList(board: Board): FabBlocker[] {
  const list: FabBlocker[] = [], add = (id: FabBlocker['id'], text: string) => { list.push({ id, text }) }
  if (board.zones.some(z => !z.filled && z.layer.endsWith('.Cu'))) add('unfilled', 'Mindestens eine Kupferfläche ist in der Quelldatei nicht gefüllt. Der Export würde sie als Vollfläche schreiben und damit Kurzschlüsse erzeugen. In KiCad alle Zonen füllen (B) und speichern.')
  if (board.copperLayers.some(l => l.startsWith('InPlane'))) add('planes', 'Die Platine nutzt Versorgungsebenen (Internal Planes), deren Freistellungen nicht eingelesen werden. Diese Lagen können nicht korrekt exportiert werden.')
  const guess = guessedOutline(board)
  if (guess) add('outline-guessed', `Die Platinenkontur wurde nur geschätzt oder von einer Hilfslage übernommen: ${guess} Im Layout den Umriss selbst festlegen, dann ist der Export frei.`)
  if (!board.outline.length) add('outline-missing', 'Keine Platinenkontur vorhanden.')
  const tiny = board.vias.filter(v => !(v.drill >= MIN_HOLE)).length + board.footprints.reduce((n, f) => n + f.pads.filter(p => p.drill && !(Math.min(p.drill.d, p.drill.w ?? p.drill.d) >= MIN_HOLE)).length, 0)
  if (tiny) add('tiny-hole', `${tiny} ${tiny === 1 ? 'Bohrung ist' : 'Bohrungen sind'} in der Datei kleiner als 0,05 mm. So kleine Löcher gibt es nicht – die Lagen wären dort nicht verbunden. Bitte die Bohrung der Vias bzw. Pads eintragen.`)
  if (board.edited) {
    const shorts = checkLayout(board, 0.05).clashes.filter(c => c.short)
    if (shorts.length) add('short', (shorts.length === 1 ? 'Eine Stelle' : shorts.length + ' Stellen') + ' mit Kurzschluss nach Änderungen im Layout, z. B. ' + shorts[0].what + '. Im Schritt Layout beheben (dort lassen sich auch die Kupferflächen neu füllen).')
  }
  return list
}

/** Exporteinstellungen der Platine: Lötstopp-Aufweitung aus der Quelldatei, sonst 0,05 mm. */
export const fabOptionsFor = (board: Board): FabOptions => ({ maskExpansion: board.maskExpansion ?? defaultFabOptions.maskExpansion, ...(board.look?.finish ? { finish: { enig: 'ENIG', hasl: 'HAL lead-free' }[board.look.finish] } : {}) })

export function exportGerbers(board: Board, opts: FabOptions = fabOptionsFor(board)): FabFile[] {
  board = roundCutsAsHoles(restoreRings(board))
  // Zu dünner Druck geht in druckbarer Breite hinaus, das Projekt bleibt; fremde Platinen gehen so hinaus, wie sie gezeichnet sind
  if (!opts.silkAsDrawn) board = fabSilk(board)
  const base = fileStem(opts.baseName ?? board.name)
  const files: FabFile[] = []
  const pads = board.footprints.flatMap(f => f.pads)
  const L = board.copperLayers
  const date = opts.date ?? new Date()
  // X2: alle Dateien eines Pakets teilen dasselbe Koordinatensystem (TF.SameCoordinates) und denselben Zeitstempel
  const attrs = [`TF.CreationDate,${isoDate(date)}`, 'TF.SameCoordinates,Original']
  class G extends Gerber { constructor(fn: string, positive = true) { super(fn, positive, attrs) } }

  // ---------- Kupfer ----------
  L.forEach((layer, i) => {
    const side = i === 0 ? 'Top' : i === L.length - 1 ? 'Bot' : 'Inr'
    const g = new G(`Copper,L${i + 1},${side}`)
    for (const z of board.zones) if (z.layer === layer) z.polys.forEach((p, k) => g.region(keyhole(p, z.holes?.[k])))
    for (const gr of board.graphics) if (gr.layer === layer) g.shape(gr.shape)
    for (const f of board.footprints) for (const gr of f.graphics) if (gr.layer === layer) g.shape(gr.shape)
    for (const t of board.tracks) if (t.layer === layer) g.stroke(t.m ? arcPoints(t.a, t.m, t.b, 0.05) : [t.a, t.b], t.w)
    for (const v of board.vias) if (viaRing(v, layer, board)) g.circle(v.at, v.d)
    for (const p of pads) if (p.type !== 'np_thru' && p.layers.includes(layer)) g.pad(p)
    for (const t of board.texts) if (t.layer === layer) g.text(t)
    for (const f of board.footprints) for (const t of f.texts) if (t.layer === layer) g.text(t)
    files.push({ name: `${base}.${i === 0 ? 'GTL' : i === L.length - 1 ? 'GBL' : 'G' + i}`, content: g.toString(), role: i === 0 ? 'Kupfer oben' : i === L.length - 1 ? 'Kupfer unten' : `Kupfer innen ${i}` })
  })

  // ---------- Lötstopp, Paste, Bestückungsdruck ----------
  const pasteAps = pasteApertures(board, { pasteMargin: opts.pasteMargin })
  for (const [pre, sideName, top] of [['F', 'Top', true], ['B', 'Bot', false]] as const) {
    const mask = new G(`Soldermask,${sideName}`, false)
    for (const p of pads) if (p.layers.includes(`${pre}.Mask`)) {
      if (p.type === 'np_thru' && p.drill) { if (p.drill.w && p.drill.w !== p.drill.d) mask.region(drillOutline(p, maskGrowOf(p, opts.maskExpansion))); else mask.circle(drillPos(p), Math.max(p.size.x, p.drill.d) + 2 * maskGrowOf(p, opts.maskExpansion)) }
      else mask.pad(p, maskGrowOf(p, opts.maskExpansion))
    }
    // nicht abgedeckte Vias bekommen eine Öffnung
    for (const v of board.vias) if ((top ? v.tentTop : v.tentBottom) === false && viaOn(v, L[top ? 0 : L.length - 1], board)) mask.circle(v.at, v.d + 2 * opts.maskExpansion)
    for (const gr of board.graphics) if (gr.layer === `${pre}.Mask`) mask.shape(gr.shape)
    for (const f of board.footprints) for (const gr of f.graphics) if (gr.layer === `${pre}.Mask`) mask.shape(gr.shape)
    for (const t of [...board.texts, ...board.footprints.flatMap(f => f.texts)]) if (t.layer === `${pre}.Mask`) mask.text(t)
    files.push({ name: `${base}.${top ? 'GTS' : 'GBS'}`, content: mask.toString(), role: `Lötstopp ${top ? 'oben' : 'unten'}` })

    // Schablone: Paste-Regeln (Rand, Fenstergitter auf Wärmepads, nichts auf Passermarken/Prüfpunkten/DNP) in paste.ts
    const paste = new G(`Paste,${sideName}`)
    let nPaste = 0
    for (const a of pasteAps) if (a.side === pre) for (const ap of a.apertures) { paste.pad(ap); nPaste++ }
    if (nPaste) files.push({ name: `${base}.${top ? 'GTP' : 'GBP'}`, content: paste.toString(), role: `Lotpaste ${top ? 'oben' : 'unten'}` })

    const silk = new G(`Legend,${sideName}`)
    for (const gr of board.graphics) if (gr.layer === `${pre}.SilkS`) silk.shape(gr.shape, 0.12)
    for (const f of board.footprints) for (const gr of f.graphics) if (gr.layer === `${pre}.SilkS`) silk.shape(gr.shape, 0.12)
    for (const t of board.texts) if (t.layer === `${pre}.SilkS`) silk.text(t)
    for (const f of board.footprints) for (const t of f.texts) if (t.layer === `${pre}.SilkS`) silk.text(t)
    files.push({ name: `${base}.${top ? 'GTO' : 'GBO'}`, content: silk.toString(), role: `Bestückungsdruck ${top ? 'oben' : 'unten'}` })
  }

  // ---------- Kontur ----------
  const edge = new G('Profile,NP')
  for (const loop of board.outline) edge.stroke(loop, 0.1, true)
  files.push({ name: `${base}.GKO`, content: edge.toString(), role: 'Platinenkontur' })

  // ---------- Bohrdaten ----------
  files.push({ name: `${base}-PTH.DRL`, content: excellon(board, true, date), role: 'Bohrungen durchkontaktiert' })
  if (pads.some(p => p.type === 'np_thru' && p.drill)) files.push({ name: `${base}-NPTH.DRL`, content: excellon(board, false, date), role: 'Bohrungen nicht durchkontaktiert' })
  // Sacklöcher und verdeckte Vias: je Lagenspanne eine eigene Bohrdatei
  for (const s of viaSpans(board)) files.push({ name: `${base}-L${s.from}-L${s.to}.DRL`, content: excellon(board, true, date, s), role: `Bohrungen Lage ${s.from} bis ${s.to}` })
  if (opts.gerberOnly) return files

  // ---------- Prüfnetzliste und Jobdatei ----------
  files.push({ name: `${base}.ipc`, content: exportIpc356(board, { date, job: base }), role: IPC356_ROLE })
  files.push({ name: `${base}.gbrjob`, content: exportGbrJob(board, files, { date, ...(opts.finish ? { finish: opts.finish } : {}) }), role: GBRJOB_ROLE })
  return files
}

export interface DrillHit { at: Vec2; d: number; slotTo?: Vec2 }
/** Lagenspanne einer Bohrdatei (Lagen ab 1 gezählt, 1 = oben) */
export interface DrillSpan { from: number; to: number }
const spanOf = (board: Board, v: Via): DrillSpan | null => { if (!v.span) return null; const l = viaLayers(v, board.copperLayers), a = board.copperLayers.indexOf(l[0]) + 1; return l.length < board.copperLayers.length ? { from: a, to: a + l.length - 1 } : null }
/** Vorkommende Spannen von Sacklöchern und verdeckten Vias */
export function viaSpans(board: Board): DrillSpan[] {
  const m = new Map<string, DrillSpan>()
  for (const v of board.vias) { const s = v.drill > 0 ? spanOf(board, v) : null; if (s) m.set(s.from + '-' + s.to, s) }
  return [...m.values()].sort((a, b) => a.from - b.from || a.to - b.to)
}
/** Alle durchgehenden Bohrungen der Platine (für Export und Prüfung); mit `span` nur die Vias dieser Lagenspanne. */
export function drillHits(board: Board, plated: boolean, span?: DrillSpan): DrillHit[] {
  const hits: DrillHit[] = []
  if (plated) for (const v of board.vias) { const s = v.drill > 0 ? spanOf(board, v) : undefined; if (s !== undefined && s?.from === span?.from && s?.to === span?.to) hits.push({ at: v.at, d: v.drill }) }
  if (span) return hits
  for (const f of board.footprints) for (const p of f.pads) {
    if (!p.drill || (p.type === 'np_thru') === plated) continue
    // Langloch: Werkzeug = kurze Seite, Fräsweg entlang der langen Seite
    const { a, b, r } = drillAxis(p)
    hits.push(a === b ? { at: a, d: 2 * r } : { at: a, d: 2 * r, slotTo: b })
  }
  return hits
}

function excellon(board: Board, plated: boolean, date: Date, span?: DrillSpan): string {
  const hits = drillHits(board, plated, span), n = board.copperLayers.length
  const fn = span ? `Plated,${span.from},${span.to},${span.from > 1 && span.to < n ? 'Buried' : 'Blind'}` : `${plated ? 'Plated' : 'NonPlated'},1,${n},${plated ? 'PTH' : 'NPTH'}`
  // Durchmesser auf 0,001 mm; krumme Maße (Zoll) genauer, damit nichts verloren geht
  const dia = (d: number) => { const s = d.toFixed(3); return Math.abs(+s - d) < 1e-6 ? s : d.toFixed(6).replace(/0+$/, '') }
  const sizes = [...new Set(hits.map(h => dia(h.d)))].sort((a, b) => +a - +b)
  const xy = (p: Vec2) => `X${p.x.toFixed(3)}Y${(-p.y).toFixed(3)}`
  const out = ['M48', `; DRILL file BoardLab ${BOARDLAB_VERSION} - ${plated ? 'PLATED' : 'NON_PLATED'}`, '; FORMAT={-:-/ absolute / metric / decimal}',
    `; #@! TF.CreationDate,${isoDate(date)}`, `; #@! TF.GenerationSoftware,BoardLab,BoardLab,${BOARDLAB_VERSION}`, `; #@! TF.FileFunction,${fn}`, 'FMAT,2', 'METRIC']
  sizes.forEach((s, i) => out.push(`T${i + 1}C${s}`))
  out.push('%', 'G90', 'G05')
  sizes.forEach((s, i) => {
    out.push(`T${i + 1}`)
    for (const h of hits) {
      if (dia(h.d) !== s) continue
      if (h.slotTo) out.push(`G00${xy(h.at)}`, 'M15', `G01${xy(h.slotTo)}`, 'M16', 'G05')
      else out.push(xy(h.at))
    }
  })
  out.push('T0', 'M30', '')
  return out.join('\n')
}
