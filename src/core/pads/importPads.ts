// Import von PADS Layout ASCII (.asc, „Datei → Exportieren"). Gelesen wird in Stufen: Datei (padsFile) → Lagentabelle und
// Fertigungsausgaben (padsLayers), Pad-Stapel (padsStacks), Regeln (padsRules) → hier entsteht daraus die Platine.
// PADS rechnet mit y nach oben. Bauteile oben werden gedreht, Bauteile unten zuerst gedreht und dann an der senkrechten
// Achse gespiegelt – in Bauteilkoordinaten der Unterseite ist das eine Drehung um 180° − Winkel.
import { viaOn, viaSpan } from '../model'
import type { Ban, Board, Cutout, Footprint, Graphic, Pad, Pour, Shape, TextItem, Track, Vec2, Via, Zone } from '../model'
import { add, arcPoints, boardOutline, capsule, chainLoops, circlePoints, customPad, dist, emptyBBox, keyhole, padOutline, pointInPoly, polyArea, rotate, shapeAreas, shapeBBox, uniteAreas } from '../geom'
import { trimRings } from '../edit/barrels'
import { wildTurn } from '../import/number'
import { usableTrack } from '../import/usable'
import { besideNote, mainsNote } from '../import/boardNotes'
import { looseEdge } from '../import/looseEdge'
import { PinTable } from '../pinNames'
import { cutAreas, fillEmpty, fillPlanes, mergeTracks, pouredAreas, tieCopper, tieNote, type Area, type Stroke } from './padsCopper'
import { isNum, num, readPads, type Decal, type PadsFile, type Part, type Piece, type RawLabel, type RawText } from './padsFile'
import { readAttributes, readLayers, type Plot, type SideCh } from './padsLayers'
import { readRules } from './padsRules'
import { padsOf, resolveStack, type Place, type Resolved } from './padsStacks'

export { isPadsAscii } from './padsFile'

const norm = (a: number) => { if (wildTurn(a)) return a; const r = ((a % 360) + 360) % 360; return Math.abs(r - 360) < 1e-6 ? 0 : Math.round(r * 1000) / 1000 }
const r4 = (v: number) => Math.round(v * 1e4) / 1e4
/** Platinen- bzw. Bibliothekskoordinate: y nach unten */
const flat = (p: Vec2): Vec2 => ({ x: p.x, y: -p.y })
type Map2 = (p: Vec2) => Vec2

// ---------- Linienzüge ----------
const turn = (p: Vec2, c: Vec2, deg: number): Vec2 => { const a = deg * Math.PI / 180, x = p.x - c.x, y = p.y - c.y; return { x: c.x + x * Math.cos(a) - y * Math.sin(a), y: c.y + x * Math.sin(a) + y * Math.cos(a) } }
const isCircle = (p: Piece) => /^(CIRCLE|COPCIR|COPCCO|KPTCIR|BRDCIR|BRDCCO|CIRCUR|CIRCUT)$/.test(p.kind) && p.pts.length >= 2
/** Ein Kreis ist durch die Enden seines waagerechten Durchmessers beschrieben */
const circleOf = (p: Piece, T: Map2) => ({ c: T({ x: (p.pts[0].x + p.pts[1].x) / 2, y: (p.pts[0].y + p.pts[1].y) / 2 }), r: dist(p.pts[0], p.pts[1]) / 2 })
/** Strecken und Bögen eines Zugs */
function strokes(p: Piece, T: Map2): Shape[] {
  if (isCircle(p)) return [{ t: 'circle', ...circleOf(p, T), w: p.w, fill: false }]
  const out: Shape[] = []
  p.pts.forEach((a, i) => {
    const b = p.pts[i + 1]; if (!b) return
    if (!a.arc || Math.abs(a.arc.sweep) < 0.05) { if (dist(a, b) > 1e-6) out.push({ t: 'line', a: T(a), b: T(b), w: p.w }); return }
    const { c, sweep } = a.arc, n = Math.abs(sweep) > 300 ? 2 : 1
    for (let k = 0; k < n; k++) out.push({ t: 'arc', a: T(turn(a, c, sweep * k / n)), m: T(turn(a, c, sweep * (k + 0.5) / n)), b: k + 1 < n ? T(turn(a, c, sweep * (k + 1) / n)) : T(b), w: p.w })
  })
  return out
}
/** Geschlossener Kantenzug, Bögen als Sehnen */
function loopOf(p: Piece, T: Map2): Vec2[] {
  if (isCircle(p)) { const { c, r } = circleOf(p, T); return circlePoints(c, r) }
  const out: Vec2[] = []
  for (const s of strokes(p, T)) if (s.t === 'line') { if (!out.length) out.push(s.a); out.push(s.b) } else if (s.t === 'arc') { const q = arcPoints(s.a, s.m, s.b); out.push(...(out.length ? q.slice(1) : q)) }
  if (out.length > 1 && dist(out[0], out[out.length - 1]) < 1e-6) out.pop()
  return out
}
/** Drehwinkel eines Leiterbahnbogens von a nach b um c */
const sweepOf = (a: Vec2, b: Vec2, c: Vec2, dir: 'CW' | 'CCW') => { const d = (Math.atan2(b.y - c.y, b.x - c.x) - Math.atan2(a.y - c.y, a.x - c.x)) * 180 / Math.PI, up = ((d % 360) + 360) % 360 || 360; return dir === 'CCW' ? up : up - 360 || -360 }

// ---------- Text ----------
/** Schrifthöhe in PADS: die ganze Zeile. Bei den Strichschriften sind es 25 Teile über und 7 unter der Grundlinie, Großbuchstaben
 *  haben 21; ihre Zeichen laufen schmaler als in der Hershey-Schrift (gemessen an den Aussparungen, die PADS um Kupfertexte lässt). */
const STROKE = { cap: 21 / 32, wide: 0.8 }, OUTLINE = { cap: 0.716, wide: 0.9 }
function textItem(t: RawText, text: string, layer: string, at: Vec2, rot: number, mirror: boolean): TextItem {
  const stroke = !t.font || /stroke/i.test(t.font), f = stroke ? STROKE : OUTLINE, size = t.h * f.cap
  return {
    layer, text, at, rot: norm(rot), size: r4(size), thickness: r4(stroke && t.w > 0 ? t.w : size * (/bold/i.test(t.font) ? 0.2 : 0.13)), mirror, wscale: f.wide,
    justify: t.hj === 'RIGHT' ? 'right' : t.hj === 'CENTER' ? 'center' : 'left', vAlign: t.vj === 'UP' ? 'top' : t.vj === 'CENTER' ? 'middle' : 'bottom', ...(/italic/i.test(t.font) ? { italic: true } : {})
  }
}
/** Text, der nie auf dem Kopf steht: um 180° gedreht, dabei bleibt er an derselben Stelle */
const upright = (t: TextItem): TextItem => {
  const a = t.mirror ? norm(-t.rot) : t.rot
  return a <= 90.5 || a > 270.5 ? t : { ...t, rot: norm(t.rot + 180), justify: t.justify === 'left' ? 'right' : t.justify === 'right' ? 'left' : t.justify, vAlign: t.vAlign === 'top' ? 'bottom' : t.vAlign === 'bottom' ? 'top' : t.vAlign }
}

// ---------- Angaben zu Bauteilen ----------
/** Angaben, die für die Platine nichts sagen */
const NOISE = /^(rules|strategy|dft|sim|fanout|routing|design|geometry|associatednet\w*|placement)\.|^(associatednet|spice|unique id|oldname|convert to pcb|3d model$|3d model transform|source_path|created|modified|pkg_type|assembly_options|symbol$)/i
const VALUE = /^(value|wert|comment)$/i, DESCR = /^(description|beschreibung|code_description)$/i
const MPN = /^(mpn|(mfr|mfg|manufacturer|hersteller)[ _.#]*\d*[ _.]*(part.*|p\/?n)|part[ _]?(number|no\.?|code|#)|id-nr\.?)$/i, MAN = /^(manufacturer|mfr|mfg|hersteller)[ _.#]*1?$/i
const DNP = /^(dnp|dni|dnf|do not (populate|place|install|fit|mount).*|not (fitted|populated|mounted|installed)|nicht best(ü|ue)ck(t|en))$/i
/** „50.00mil", „1500000dbunit", „1.1 mm" → mm */
const measure = (v: string | undefined): number => { const m = /^\s*(-?[\d.]+)\s*(dbunit|mils?|mm|cm|inch|in|")?/i.exec(v ?? ''); return m ? num(m[1]) * ({ dbunit: 1 / 1.5e6, mil: 0.0254, mils: 0.0254, mm: 1, cm: 10, inch: 25.4, in: 25.4, '"': 25.4 } as Record<string, number>)[(m[2] ?? 'mil').toLowerCase()] : 0 }

export function importPads(text: string, name = 'Board'): Board {
  const f = readPads(text)
  if (f.parts.length && !f.decals.size && !f.routes.length && !f.lines.length) throw new Error('Das ist nur eine Netzliste für PADS (Bauteile und Verbindungen ohne Maße), keine Platine. Bitte in PADS Layout die Platine öffnen und über „Datei → Exportieren" als .asc schreiben, dabei alle Abschnitte ankreuzen.')
  const lay = readLayers(f), rules = readRules(f), attrs = readAttributes(f.misc), warnings: string[] = [...lay.warnings], CU = lay.copper
  if (f.version < 5) warnings.push(`Die Datei stammt aus PADS ${f.version.toLocaleString('de-DE')}. Geprüft ist der Import ab Version 5 – bitte Maße und Lagen vergleichen.`)
  const lost = new Map<string, number>(), miss = (what: string, n = 1) => { if (n) lost.set(what, (lost.get(what) ?? 0) + n) }

  // ---------- Netze ----------
  const nets: string[] = [''], netIdx = new Map<string, number>(), pinNet = new Map<string, number>()
  const net = (n: string): number => { if (!n) return 0; let i = netIdx.get(n); if (i === undefined) { i = nets.length; nets.push(n); netIdx.set(n, i) } return i }
  for (const [n, pins] of f.pins) { const i = net(n); for (const p of pins) pinNet.set(p, i) }

  const graphics: Graphic[] = [], texts: TextItem[] = [], tracks: Track[] = [], vias: Via[] = [], zones: Zone[] = [], pours: Pour[] = [], cutouts: Cutout[] = [], footprints: Footprint[] = []
  const maskGrow = lay.plot.mask.F?.grow ?? lay.plot.mask.B?.grow

  /**
   * Lagen, auf denen ein Zeichenobjekt der Lage level erscheint: Druck, Lack und Schablone so, wie es die Fertigungsausgaben
   * der Datei sagen, ohne sie nach der Art der Lage. pick wählt die passende Spalte der Ausgabe.
   */
  const shownOn = (level: number, pick: (p: Plot) => Set<number>): string[] => {
    const k = lay.kind(level), out: string[] = []
    for (const [w, s] of [['silk', 'SilkS'], ['mask', 'Mask'], ['paste', 'Paste']] as const) for (const x of ['F', 'B'] as const) {
      const p = lay.plot[w][x]; if (p ? pick(p).has(level) : k.kind === w && (k.side ?? 'F') === x) out.push(`${x}.${s}`)
    }
    return out
  }
  /** Zeichenlage für alles, was in keiner Fertigungsausgabe steht */
  const plain = (level: number) => { const k = lay.kind(level); return k.kind === 'silk' || k.kind === 'fab' ? `${k.side ?? 'F'}.Fab` : k.kind === 'draw' ? lay.name(level) : 'Cmts.User' }
  const drawn = (level: number, pick: (p: Plot) => Set<number>) => { const l = shownOn(level, pick); return l.length ? l : [plain(level)] }

  // ---------- Kupferformen (Zeichnung und Bauteil) ----------
  /** Gefüllte Kupferstücke samt Ausschnitten, je Lage. Der Umriss ist der Rand des Kupfers; die Strichbreite liegt innen. */
  const copperAreas = (ps: Piece[], T: Map2): Area[] => cutAreas(ps.filter(p => /^COP(CLS|CIR)$/.test(p.kind)).map(p => loopOf(p, T)), ps.filter(p => /^COP(CUT|CCO)$/.test(p.kind)).map(p => loopOf(p, T)))
  const keep = (p: Piece, T: Map2, layers: string[], part?: string) => {
    const e = p.ext.toUpperCase(), bans = ([['R', 'track'], ['V', 'via'], ['C', 'pour'], ['P', 'part']] as [string, Ban][]).filter(([c]) => e.includes(c)).map(([, b]) => b), poly = loopOf(p, T)
    if (e.includes('H')) miss('Sperrbereich(e) für die Bauteilhöhe')
    if (/[^RVCPH]/.test(e)) miss('Verbot(e) für Testpunkte, Bauteilbohrungen oder Längenausgleich in Sperrbereichen')
    if (bans.length && poly.length > 2) for (const layer of layers) cutouts.push({ layer, poly, bans, ...(part ? { part } : {}) })
  }
  const inner = CU.slice(1, -1)

  // ---------- Zeichnungen, Umriss, Kupfer, Sperrbereiche ----------
  /** Punkte von Zeichnungen auf „allen Lagen" */
  const every: Vec2[] = []
  const edge: Shape[] = []
  for (const it of f.lines) {
    if (it.type === 'BOARD') { for (const p of it.pieces) if (isCircle(p) || p.kind !== 'OPEN') edge.push(isCircle(p) ? { t: 'circle', ...circleOf(p, flat), w: 0, fill: false } : { t: 'poly', pts: loopOf(p, flat), w: 0, fill: false }); else edge.push(...strokes(p, flat)) }
    else if (it.type === 'KEEPOUT') { for (const p of it.pieces) keep(p, flat, p.level === 0 ? ['*'] : p.level === -2 ? inner : [lay.cu(p.level) ?? ''].filter(Boolean)) }
    else if (it.type === 'COPCUT') { for (const p of it.pieces) { const c = p.level === 0 ? '*' : lay.cu(p.level); if (c) cutouts.push({ layer: c, poly: loopOf(p, flat), bans: ['pour'] }); else miss('Kupferausschnitt(e) außerhalb der Kupferlagen') } }
    else if (it.type === 'COPPER') {
      const n = net(it.net)
      for (const level of new Set(it.pieces.map(p => p.level))) {
        const ps = it.pieces.filter(p => p.level === level), c = lay.cu(level), areas = copperAreas(ps, flat)
        for (const p of ps) if (p.kind === 'COPOPN') for (const s of strokes(p, flat)) {
          if (c && s.t !== 'circle' && s.t !== 'poly') tracks.push({ layer: c, a: s.a, b: s.b, w: s.w, net: n, ...(s.t === 'arc' ? { m: s.m } : {}) }); else for (const layer of drawn(level, q => q.copper)) graphics.push({ layer, shape: s })
        }
        if (!areas.length) continue
        if (c) zones.push({ layer: c, net: n, polys: areas.map(a => a.outer), holes: areas.map(a => a.holes), filled: true })
        else for (const layer of drawn(level, q => q.copper)) for (const a of areas) graphics.push({ layer, shape: { t: 'poly', pts: keyhole(a.outer, a.holes), w: 0, fill: true } })
      }
    } else for (const p of it.pieces) {
      if (p.kind === 'BASPNT' || p.kind === 'TAG') continue
      // Bemaßung ist Zeichnung, auch wenn sie auf einer Kupferlage steht
      if (/^(ARW|EXT)/.test(p.kind)) { for (const shape of strokes(p, flat)) graphics.push({ layer: 'Dwgs.User', shape }); continue }
      const c = lay.cu(p.level), silk = shownOn(p.level, q => q.lines)
      // Linien auf einer Kupferlage sind Kupfer ohne Netz, außer die Fertigungsausgabe lässt sie weg
      const on = c ? [...silk, ...(lay.noLines.has(p.level) ? [] : [c])] : p.level === 0 ? ['Dwgs.User'] : silk.length ? silk : [plain(p.level)]
      for (const layer of on.length ? on : ['Cmts.User']) for (const shape of strokes(p, flat)) graphics.push({ layer, shape })
      if (p.level === 0 && p.pts.length) every.push(flat(p.pts[0]))
    }
    for (const t of it.texts) board(t, it.pieces.some(p => /^(ARW|EXT)/.test(p.kind)))
  }
  function board(t: RawText, drawing = false) {
    if (!t.text) return
    const c = lay.cu(t.level), silk = shownOn(t.level, q => q.text), on = drawing || t.level === 0 ? ['Dwgs.User'] : c ? [...silk, ...(lay.noText.has(t.level) ? [] : [c])] : silk.length ? silk : [plain(t.level)]
    for (const layer of on.length ? on : ['Cmts.User']) texts.push(textItem(t, t.text, layer, flat(t.at), t.ori, t.mirror))
    if (t.level === 0) every.push(flat(t.at))
  }
  for (const t of f.texts) board(t)

  // ---------- Bauteile ----------
  const stacks = new Map<string, Resolved>(), odd = new Set<number>(), noDecal: string[] = [], variants = new Set<string>(), inStack = new Set<string>()
  let bald = 0, noStack = 0
  const buildPart = (part: Part): Footprint => {
    const type = f.types.get(part.type), dn = part.decal || type?.decals[part.alt] || type?.decals[0] || part.type, d: Decal | undefined = f.decals.get(dn) ?? f.decals.get(part.type), back = part.mirror && CU.length > 1, rot = norm(back ? 180 - part.ori : part.ori), at = flat(part.at)
    const place: Place = { at, rot, back }, L: Map2 = back ? p => ({ x: p.x, y: p.y }) : flat, W: Map2 = p => add(at, rotate(L(p), rot)), S: SideCh = back ? 'B' : 'F'
    const pads: Pad[] = [], gr: Graphic[] = [], local: Graphic[] = [], tx: TextItem[] = []
    const put = (layer: string, p: Piece, make: (T: Map2) => Shape[]) => { for (const shape of make(L)) local.push({ layer, shape }); for (const shape of make(W)) gr.push({ layer, shape }) }
    // Lage 1 heißt im Bauteil „Bestückungsseite"; unten tauschen die Lagen mit ihrem Gegenstück
    const level = (l: number) => l === 0 ? (back ? lay.bottom : 1) : l === -1 ? (back ? 1 : lay.bottom) : back ? lay.flip(l) : l

    // Pinnamen des Bauteiltyps (A, K …) gehen denen der Bauform vor; auf sie beziehen sich auch die Netze
    const own1 = type && d && type.pins.length === d.terms.length && new Set(type.pins).size === type.pins.length, names = d?.terms.map((t, i) => own1 ? type.pins[i] : t.name || String(i + 1)) ?? []
    const netAt = (i: number) => pinNet.get(`${part.ref}.${names[i]}`) ?? (d!.terms[i].name ? pinNet.get(`${part.ref}.${d!.terms[i].name}`) : undefined) ?? (names.includes(String(i + 1)) ? 0 : pinNet.get(`${part.ref}.${i + 1}`) ?? 0)
    d?.terms.forEach((t, i) => {
      const st = d.stacks.find(s => s.pin === i + 1) ?? d.stacks.find(s => s.pin === 0); if (!st) { noStack++; return }
      const key = `${dn}|${st.pin}|${back}`; let r = stacks.get(key); if (!r) stacks.set(key, r = resolveStack(st.lines, lay, back))
      if (!inStack.has(dn + '|' + st.pin)) { inStack.add(dn + '|' + st.pin); r.odd.forEach(l => odd.add(l)) }
      const res = padsOf({ num: names[i], net: netAt(i), at: L(t.at) }, st, r, lay, place, maskGrow)
      if (res.bald) bald++
      pads.push(...res.pads)
    })

    // ---------- Zeichnung und Kupfer der Bauform ----------
    let group: Piece[] | undefined; const groups: Piece[][] = []
    for (const p of d?.pieces ?? []) {
      if (p.kind === 'TAG') { if (p.level) groups.push(group = []); else group = undefined; continue }
      if (p.kind.startsWith('COP')) { if (group) group.push(p); else groups.push([p]); continue }
      if (p.kind.startsWith('KPT')) { keep(p, W, p.level === 0 ? ['*'] : p.level === -2 ? inner : [lay.cu(level(p.level)) ?? ''].filter(Boolean), part.ref); continue }
      if (p.kind.startsWith('BRD')) { edge.push(isCircle(p) ? { t: 'circle', ...circleOf(p, W), w: 0, fill: false } : { t: 'poly', pts: loopOf(p, W), w: 0, fill: false }); continue }
      if (!/^(OPEN|CLOSED|CIRCLE)$/.test(p.kind)) { miss(`Zeichenelement(e) „${p.kind}" in Bauformen`); continue }
      const n = level(p.level), c = lay.cu(n), k = lay.kind(n)
      // Umrisslinien auf Kupferlagen sind in PADS die Bauteilkontur, nie Kupfer. Auf den Druck kommen sie, wenn die Ausgabe es sagt.
      const hasPlot = !!lay.plot.silk[S], silk = shownOn(n, q => q.outline[S]), on = silk.length ? silk : c ? [hasPlot ? `${S}.Fab` : `${S}.SilkS`] : [plain(n)]
      const loop = k.kind === 'draw' && p.kind === 'CLOSED' && d!.terms.length ? loopOf(p, flat) : []
      // Rahmen um alle Anschlüsse auf einer freien Lage: der Platzbedarf des Bauteils
      const yard = loop.length > 2 && d!.terms.every(t => pointInPoly(t.at.x, -t.at.y, loop))
      for (const layer of yard ? [`${S}.CrtYd`] : on) put(layer, p, T => { const s = strokes(p, T); return p.kind === 'CLOSED' && s.every(x => x.t === 'line') ? [{ t: 'poly', pts: loopOf(p, T), w: p.w, fill: false }] : s })
    }
    for (const g of groups) for (const lv of new Set(g.map(p => p.level))) {
      const ps = g.filter(p => p.level === lv), n = level(lv), c = lay.cu(n), solid = ps.some(p => /^COP(CLS|CIR|OPN)$/.test(p.kind))
      if (!solid) { // Ausschnitt ohne Kupfer: Hier wird keine Fläche gegossen
        for (const p of ps) if (c) cutouts.push({ layer: c, poly: loopOf(p, W), bans: ['pour'] })
        continue
      }
      const lines = ps.filter(p => p.kind === 'COPOPN'), make = (T: Map2) => { const a = copperAreas(ps, T), l = lines.flatMap(p => strokes(p, T).flatMap(s => shapeAreas(s))); return l.length ? uniteAreas(a, l) : a }
      const pin = g.map(p => p.ext).find(isNum), i = pin === undefined ? -1 : num(pin)
      if (c && d!.terms[i]) {
        // Kupfer eines Anschlusses: eigene Umrissform des Pads um den Anschlusspunkt
        const o = L(d!.terms[i].at), x = c === 'F.Cu' ? 'F' : c === 'B.Cu' ? 'B' : undefined, m = x && lay.plot.mask[x], pa = x && lay.plot.paste[x], drill = pads.some(p => p.num === names[i] && p.drill)
        for (const a of make(L)) pads.push({
          num: names[i], type: drill ? 'connect' : 'smd', ...customPad(keyhole(a.outer, a.holes).map(p => ({ x: p.x - o.x, y: p.y - o.y }))), rratio: 0, at: add(at, rotate(o, rot)), local: o, rot, net: netAt(i),
          layers: [c, ...(x && (!m || m.pads.has(n)) ? [x + '.Mask'] : []), ...(x && !drill && (!pa || pa.pads.has(n)) ? [x + '.Paste'] : [])], ...(m && m.pads.has(n) && Math.abs(m.grow - (maskGrow ?? Infinity)) > 1e-4 ? { maskGrow: m.grow } : {})
        })
        continue
      }
      for (const layer of c ? [c] : drawn(n, q => q.copper)) put(layer, ps[0], T => make(T).map(a => ({ t: 'poly', pts: keyhole(a.outer, a.holes), w: 0, fill: true })))
    }

    // Gatter nennen den Pin mit Nummer oder mit seiner Bezeichnung (A1, K)
    const pins = new PinTable(); for (const [k, v] of type?.func ?? []) pins.add(names.includes(k) ? k : names[num(k) - 1] ?? '', v)
    pins.put(pads)

    // ---------- Angaben ----------
    const own = attrs.get('PART ' + part.ref) ?? [], ofType = attrs.get('PARTTYPE ' + part.type) ?? [], all = [...own, ...ofType], get = (re: RegExp) => all.find(([k, v]) => re.test(k) && v && !/^\?+$/.test(v))?.[1] ?? ''
    const props: Record<string, string> = {}, value = get(VALUE) || part.type, man = get(MAN), mpn = get(MPN)
    if (mpn) props.MPN = mpn
    if (man && !/^IPC/i.test(man)) props.Manufacturer = man
    const lcsc = all.find(([k, v]) => /^C\d{3,}$/i.test(v) && /lcsc|jlc|supplier/i.test(k))?.[1]; if (lcsc) props.LCSC = lcsc.toUpperCase()
    if (part.type !== value) props['Part Type'] = part.type
    // Was schon als Wert, Hersteller oder Bauform geführt wird, steht nicht noch einmal unter seinem alten Namen
    const known = (k: string, v: string) => (VALUE.test(k) && v === value) || (MAN.test(k) && v === man) || (MPN.test(k) && v === mpn) || (/^decal$/i.test(k) && v.toLowerCase() === dn.toLowerCase())
    for (const [k, v] of all) if (v && v.length <= 200 && !(k in props) && !NOISE.test(k) && !known(k, v) && !/^(\?+)$/.test(v) && Object.keys(props).length < 40) props[k] = v
    const height = measure(get(/^Geometry\.Height$/i) || (attrs.get('DECAL ' + dn) ?? []).find(([k]) => /^Geometry\.Height$/i.test(k))?.[1])
    const opts = get(/^ASSEMBLY_OPTIONS$/i).split(';').map(o => o.split(',').map(x => x.trim())).filter(o => o.length > 1), off = opts.filter(o => o[1] === 'U').length
    if (off && off < opts.length) variants.add(part.ref)
    const dnp = (opts.length > 0 && off === opts.length) || all.some(([k, v]) => DNP.test(v) && !MPN.test(k) && !MAN.test(k)) || DNP.test(value)

    // ---------- Beschriftungen ----------
    const shows = (l: RawLabel): string => {
      if (l.vis === 'NONE') return ''
      const k = l.text, v = /^Ref\.?\s*Des/i.test(k) ? part.ref : /^Part\s*Type$/i.test(k) ? part.type : [...own, ...ofType].find(([n]) => n === k)?.[1] ?? '', short = k.split('.').pop()!
      return l.vis === 'VALUE' ? v : l.vis === 'NAME' ? short : l.vis === 'FULL_NAME' ? k : v ? `${l.vis === 'BOTH' ? short : k} = ${v}` : ''
    }
    /** Text aus dem Bauteil auf die Platine setzen. Gespiegelt angegebene stehen schon so da, wie man sie von unten sieht. */
    const locate = (t: RawText, s: string, layer: string) => {
      const abs = back && t.mirror
      return textItem(t, s, layer, abs ? add(at, rotate(flat(t.at), part.ori)) : W(t.at), abs ? part.ori + t.ori : back ? -(part.ori + t.ori) : part.ori + t.ori, back ? true : t.mirror)
    }
    for (const l of part.labels.length ? part.labels : d?.labels ?? []) {
      const s = shows(l); if (!s) continue
      const n = back && !l.mirror ? level(l.level) : l.level || (back ? lay.bottom : 1), k = lay.kind(n), ref = /^Ref/i.test(l.text), what = ref ? 'ref' : /^Part\s*Type$/i.test(l.text) ? 'type' : 'attr'
      const doc = lay.plot.silk[S], silk = (['F', 'B'] as const).filter(x => { const p = lay.plot.silk[x]; return p ? p[what].has(n) && !p.skip.some(q => part.ref.startsWith(q)) : (k.kind === 'silk' && (k.side ?? 'F') === x) || (k.kind === 'cu' && ref && k.side === x) }).map(x => x + '.SilkS')
      for (const layer of silk.length ? silk : [k.kind === 'cu' ? `${S}.Fab` : doc && k.kind === 'silk' ? `${k.side ?? S}.Fab` : plain(n)]) { const t = locate(l, s, layer); tx.push(l.upright ? upright(t) : t) }
    }
    for (const t of d?.texts ?? []) if (t.text) { const n = level(t.level), c = lay.cu(n), silk = shownOn(n, q => new Set([...q.text, ...q.outline[S]])); for (const layer of silk.length ? silk : [c ? `${S}.Fab` : plain(n)]) tx.push(locate(t, t.text, layer)) }

    if (!d) noDecal.push(part.ref)
    const smd = new Set(pads.filter(p => p.type === 'smd' && p.num).map(p => p.num)), thru = new Set(pads.filter(p => p.type === 'thru' && !smd.has(p.num)).map(p => p.num)), out = /^(no|nein)$/i.test(get(/^Add into BOM$/i)) || type?.eco === false
    const fid = pads.length === 1 && pads[0].type === 'smd' && (type?.kind === 'FID' || /FIDUC|(^|[^A-Z])FID([^A-Z]|$)/i.test(dn)), descr = get(DESCR)
    return {
      ref: part.ref, value, lib: dn, ...(descr ? { descr } : {}), at, rot, side: back ? 'bottom' : 'top', pads, graphics: gr, localGraphics: local, texts: tx, models: [], props,
      dnp, excludeFromBom: out || fid, excludeFromPos: out && !pads.some(p => p.type !== 'np_thru' && p.net) || fid, tht: thru.size > 0 && thru.size >= smd.size, ...(height > 0.02 && height < 200 ? { height: r4(height) } : {}), ...(fid ? { role: 'fiducial' as const } : {})
    }
  }
  for (const p of f.parts) footprints.push(buildPart(p))

  // ---------- Leiterbahnen und Vias ----------
  const seen = new Set<string>(), viaAt = new Set<string>(), noVia = new Map<string, number>(), ringless = new Set<string>()
  let mixed = 0, square = 0, offLayer = 0, tp = 0
  const viaInfo = new Map<string, { d: number; bare: string[]; span?: [string, string]; open: { F: boolean; B: boolean }; mixed: boolean; square: boolean; res: Resolved } | null>()
  const viaOf = (n: string) => {
    const hit = viaInfo.get(n); if (hit !== undefined) return hit
    const v = f.vias.get(n); if (!v) { viaInfo.set(n, null); return null }
    const from = v.from !== undefined ? lay.cu(v.from) : undefined, to = v.to !== undefined ? lay.cu(v.to) : undefined, span = from && to ? viaSpan(from, to, CU).span : undefined, a = span ? CU.indexOf(span[0]) : 0, b = span ? CU.indexOf(span[1]) : CU.length - 1
    const res = resolveStack(v.lines, lay, false, [a, b]), on = CU.slice(a, b + 1).map(l => { const q = res.cu.get(l); return { l, d: q ? Math.min(q.w, q.h) : 0, sq: q?.kind === 'rect' } }), rings = on.filter(x => x.d > v.drill + 0.002)
    const d = rings.length ? Math.min(...rings.map(x => x.d)) : v.drill
    // Lack über dem Via: offen nur, wenn die Ausgabe die Vias zeichnet; ohne Ausgabe, wenn der Stapel selbst eine Öffnung nennt
    const open = (s: SideCh) => { const p = lay.plot.mask[s]; return p ? p.vias.has(s === 'F' ? 1 : lay.bottom) || res.mask[s].some(e => p.vias.has(e.level)) : res.mask[s].length > 0 }
    if (!rings.length && v.drill > 0) ringless.add(n)
    const info = { d, bare: rings.length ? on.filter(x => x.d <= v.drill + 0.002).map(x => x.l) : [], span, open: { F: open('F'), B: open('B') }, mixed: rings.some(x => x.d - d > 0.005), square: rings.some(x => x.sq), res }
    viaInfo.set(n, info); return info
  }
  const refs = new Set(footprints.map(p => p.ref))
  const putVia = (at: Vec2, n: string, nt: number) => {
    const here = `${Math.round(at.x * 1e4)},${Math.round(at.y * 1e4)}`, v = f.vias.get(n), i = viaOf(n), key = `${here}|${i?.span?.join() ?? (i ? '' : n)}`; if (seen.has(key)) return
    // Jede Verbindung nennt ihre Vias noch einmal; Sacklöcher dürfen aber übereinander liegen
    seen.add(key); viaAt.add(here)
    if (!v || !i) { noVia.set(n, (noVia.get(n) ?? 0) + 1); return }
    const p = flat(at)
    if (!(v.drill > 0)) {
      // „Via" ohne Bohrung: ein Messpunkt auf einer Seite
      let ref = ''; do ref = `TP${++tp}`; while (refs.has(ref)); refs.add(ref)
      const top = i.res.cu.has('F.Cu'), st = { pin: 0, lines: v.lines, drill: 0, plated: true }, pads = padsOf({ num: '1', net: nt, at: { x: 0, y: 0 } }, st, i.res, lay, { at: p, rot: 0, back: false }, maskGrow).pads
      if (pads.length) footprints.push({ ref, value: 'Messpunkt', lib: n, at: p, rot: 0, side: top ? 'top' : 'bottom', pads: pads.map(q => ({ ...q, layers: q.layers.filter(l => !l.endsWith('.Paste')) })), graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: false, role: 'test' })
      return
    }
    if (i.mixed) mixed++
    if (i.square) square++
    vias.push({ at: p, d: i.d, drill: v.drill, net: nt, ...(i.open.F ? { tentTop: false } : {}), ...(i.open.B ? { tentBottom: false } : {}), ...(i.span ? { span: i.span } : {}), ...(i.bare.length ? { bare: i.bare } : {}) })
  }
  const segs: Track[] = [], jumps = new Map<string, Vec2>()
  for (const r of f.routes) {
    const n = net(r.net)
    let before = ''
    r.pts.forEach((p, i) => {
      // Der erste Punkt ist immer ein Pin. Beginnt der Zug dort mit einer offenen Strecke, gehört das genannte Via an deren
      // Ende (so schreiben es andere Programme; PADS selbst nennt am Pin nie ein Via).
      if (p.via) putVia(i === 0 && p.layer === 0 && r.pts[1] ? r.pts[1].at : p.at, p.via, n)
      // Wechselt der Leiterzug hier die Lage, ohne dass ein Via genannt ist? (ein Stück der Länge null zählt nicht)
      const now = lay.cu(p.layer) ?? '', next = r.pts[i + 1], here = `${Math.round(p.at.x * 1e4)},${Math.round(p.at.y * 1e4)}`
      if (next && dist(p.at, next.at) > 1e-6) { if (before && now && before !== now && !p.via) jumps.set(here, flat(p.at)); before = now }
      const q = r.pts[i + 1]; if (!q || p.turn) return
      const layer = lay.cu(p.layer); if (!layer) { if (p.layer > 0 && p.layer < 65 && p.layer !== 31) offLayer++; return }
      if (!q.turn) { if (dist(p.at, q.at) > 1e-6) segs.push({ layer, a: flat(p.at), b: flat(q.at), w: p.w, net: n }); return }
      const e = r.pts[i + 2]; if (!e) return
      const sweep = sweepOf(p.at, e.at, q.at, q.turn), k = Math.abs(sweep) > 300 ? 2 : 1
      for (let j = 0; j < k; j++) segs.push({ layer, a: flat(turn(p.at, q.at, sweep * j / k)), m: flat(turn(p.at, q.at, sweep * (j + 0.5) / k)), b: j + 1 < k ? flat(turn(p.at, q.at, sweep * (j + 1) / k)) : flat(e.at), w: p.w, net: n })
    })
  }
  // Gemeinsame Stücke stehen in jeder Verbindung noch einmal
  // Unbrauchbare Zahlen nicht mit gesunden Stücken zusammenfassen: Sie fallen am Ende weg und werden genannt
  tracks.push(...mergeTracks(segs.filter(t => t.w > 0 && usableTrack(t))), ...segs.filter(t => !usableTrack(t)))
  miss('Leiterbahnstück(e) ohne Breite', segs.filter(t => !(t.w > 0)).length)
  // An einem Durchsteckpad braucht der Lagenwechsel kein Via
  const holes = footprints.flatMap(x => x.pads.filter(p => p.type === 'thru')), noJump = [...jumps].filter(([k, v]) => !viaAt.has(k) && !holes.some(p => dist(p.at, v) < Math.max(p.size.x, p.size.y) / 2)).length

  // ---------- Umriss ----------
  const loose: Vec2[][] = []
  let { outline, other } = boardOutline(chainLoops(edge, 0.02, loose))
  warnings.push(...looseEdge(loose))
  if (other) warnings.push(`Die Datei enthält ${other} weitere geschlossene Kontur(en) außerhalb der Platine. BoardLab zeigt und exportiert nur die größte.`)
  const bbox = emptyBBox()
  if (!outline.length) {
    for (const t of tracks) shapeBBox({ t: 'line', a: t.a, b: t.b, w: 0 }, bbox)
    for (const x of footprints) for (const p of x.pads) for (const q of padOutline(p)) shapeBBox({ t: 'line', a: q, b: q, w: 0 }, bbox)
    if (!Number.isFinite(bbox.minX)) throw new Error('Die PADS-Datei enthält weder einen Umriss noch Bauteile mit Pads oder Leiterbahnen – nichts darzustellen.')
    outline = [[{ x: bbox.minX - 2, y: bbox.minY - 2 }, { x: bbox.maxX + 2, y: bbox.minY - 2 }, { x: bbox.maxX + 2, y: bbox.maxY + 2 }, { x: bbox.minX - 2, y: bbox.maxY + 2 }]]
    warnings.push('Kein Platinenumriss in der Datei – Rechteck um alle Elemente angenommen.')
  }
  for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)
  const onAll = every.filter(p => pointInPoly(p.x, p.y, outline[0])).length

  // ---------- Kupferflächen ----------
  const par = (k: string) => num(f.params.get(k)?.[0]) * f.mm, flags = num(f.params.get('THERFLAGS')?.[0]), pf = f.params.get('PLANEFLAGS') ?? []
  const pourOf = new Map<string, number>(), hatOf = new Map<string, number>(), parts = new Map<number, (Stroke & { name: string })[]>(), voids = new Map<string, Stroke[]>(), spokes = new Map<number, Vec2[][]>()
  const connect = (smd: boolean): Pour['connect'] => {
    if (flags & (smd ? 0x200 : 0x100)) return 'none'
    // je Pad-Form ein Bit; steht auch das zwölfte Bit darüber, läuft die Fläche voll über das Pad
    const k = smd ? [4, 5, 6, 7] : [0, 1, 2, 3]; return k.filter(b => (flags >> b & 1) && (flags >> (b + 12) & 1)).length > 1 ? 'solid' : 'relief'
  }
  const gapsFor = (n: string, level: number): Pick<Pour, 'clearance' | 'netClearance'> => {
    const clearance = rules.pourGap(n, '', level) || 0.2, own: Record<number, number> = {}
    nets.forEach((o, i) => { if (i && o !== n) { const c = rules.pourGap(n, o, level); if (c && Math.abs(c - clearance) > 1e-4) own[i] = c } })
    return { clearance, ...(Object.keys(own).length ? { netClearance: own } : {}) }
  }
  let hatched = 0
  for (const p of f.pours) {
    const a = p.pieces[0]; if (!a) continue
    const layer = lay.cu(a.level)
    if (p.type === 'POUROUT') {
      const outlineOf = loopOf(a, flat); if (!layer || outlineOf.length < 3) { miss('Kupferfläche(n) außerhalb der Kupferlagen'); continue }
      const grid = p.grid > 0 ? p.grid : par('HATCHGRID'); if (grid > a.w + 0.02) hatched++
      const tht = connect(false), smd = connect(true), w = par('THERLINEWID') || 0.25
      pourOf.set(p.name, pours.length)
      pours.push({
        layer, net: net(p.net), outline: outlineOf, ...gapsFor(p.net, a.level), edgeClearance: rules.pourEdge || 0.25, minWidth: Math.max(0.05, r4(a.w)), connect: tht, ...(smd !== tht ? { connectSmd: smd } : {}),
        thermalGap: rules.pourGap('', '', a.level) || 0.25, spokeWidth: r4(w), removeIslands: pf[2] !== 'N', priority: -p.prio
      })
    } else if (p.type === 'HATOUT') { const i = pourOf.get(p.owner); if (i === undefined) { miss('Füllung(en) ohne Fläche'); continue } hatOf.set(p.name, i); for (const q of p.pieces) (parts.get(i) ?? parts.set(i, []).get(i)!).push({ loop: loopOf(q, flat), w: q.w, name: p.name }) }
    else if (p.type === 'VOIDOUT') { const l = voids.get(p.owner) ?? []; voids.set(p.owner, l); for (const q of p.pieces) l.push({ loop: loopOf(q, flat), w: q.w }) }
    else { const i = pourOf.get(p.owner) ?? hatOf.get(p.owner); if (i === undefined) { miss('Wärmesteg(e) ohne Fläche'); continue } const l = spokes.get(i) ?? []; spokes.set(i, l); for (const q of p.pieces) if (q.pts.length > 1 && q.w > 0) l.push(capsule(flat(q.pts[0]), flat(q.pts[1]), q.w / 2)) }
  }
  /** Kupfer des eigenen Netzes auf einer Lage (Pads und Vias) als Vielecke mit Hüllrechteck */
  const ownCopper = (layer: string, n: number) => !n ? [] : [...footprints.flatMap(x => x.pads.filter(p => p.net === n && p.layers.includes(layer)).map(p => padOutline(p, 0.005))), ...vias.filter(v => v.net === n && !v.bare?.includes(layer) && viaOn(v, layer, { copperLayers: CU })).map(v => circlePoints(v.at, v.d / 2 + 0.005))]
    .map(l => ({ l, x0: Math.min(...l.map(p => p.x)), x1: Math.max(...l.map(p => p.x)), y0: Math.min(...l.map(p => p.y)), y1: Math.max(...l.map(p => p.y)) }))
  for (const [i, hats] of parts) {
    // Zwischen den Stegen bleibt unter dem Pad eine Lücke: Dort liegt das Kupfer des Pads selbst
    const own = ownCopper(pours[i].layer, pours[i].net), under = (h: Vec2[]) => own.some(o => h.every(p => p.x >= o.x0 && p.x <= o.x1 && p.y >= o.y0 && p.y <= o.y1 && pointInPoly(p.x, p.y, o.l)))
    const areas = uniteAreas(hats.flatMap(h => pouredAreas(h, voids.get(h.name) ?? [])), spokes.get(i) ?? []).filter(a => Math.abs(polyArea(a.outer)) > 1e-3)
    if (areas.length) zones.push({ layer: pours[i].layer, net: pours[i].net, polys: areas.map(a => a.outer), holes: areas.map(a => a.holes.filter(h => !under(h))), filled: true, pour: i })
  }
  const tie = tieCopper(zones, footprints); if (tie.refs.length) warnings.push(tieNote(tie.refs))
  let out: Board = {
    ...(maskGrow !== undefined ? { maskExpansion: r4(maskGrow) } : {}), name, source: 'pads', thickness: lay.thickness, copperLayers: CU, copperThickness: lay.copperThickness, ...(lay.stackup ? { stackup: lay.stackup } : {}),
    outline, bbox, graphics, texts, tracks, vias, zones: tie.zones, pours: pours.length ? pours : undefined, pourCutouts: cutouts.length ? cutouts : undefined, footprints: tie.footprints, nets, warnings
  }
  const design = rules.design(out); if (design) out.rules = design
  warnings.push(...rules.warnings)
  const fresh = fillEmpty(out); out = fresh.board
  if (fresh.filled) warnings.push(`${fresh.filled} Kupferfläche(n) stehen ohne Füllung in der Datei. BoardLab hat sie nach ihren Regeln gefüllt; mit „Alle Daten der Flächen speichern" in PADS käme die Füllung mit.`)
  // Auf Lagen mit gemischten Flächen lässt PADS Ringe ohne Anschluss weg, wenn die Datei das so festlegt
  const mixedPlanes = pf[13] === 'Y' ? mixedLayers(f).map(n => lay.cu(n)).filter((l): l is string => !!l && inner.includes(l)) : []
  if (mixedPlanes.length) out = trimRings(out, { via: () => mixedPlanes, pad: () => mixedPlanes })
  if (lay.planes.length) {
    // Freistellungen stehen in den Pad-Stapeln
    const anti = [...f.vias.values()].map(v => { const a = viaOf(v.name)?.res.anti; return a ? (a - v.drill) / 2 : 0 }).filter(v => v > 0.02)
    const planes: Pour[] = lay.planes.map(p => ({ layer: p.layer, net: net(p.nets[0] ?? ''), outline: outline[0], clearance: r4(anti.length ? Math.min(...anti) : 0.3), edgeClearance: Math.max(rules.pourEdge, 0.25), minWidth: 0.1, connect: 'relief', thermalGap: 0.25, spokeWidth: r4(par('THERLINEWID') || 0.25), removeIslands: true, priority: 0 }))
    out = fillPlanes(out, planes)
    warnings.push(`${planes.length} Versorgungslage(n) (CAM-Plane) stehen als Negativ in der Datei. BoardLab hat sie nach den Freistellungen der Pads gefüllt; wo der Fertiger mehr Abstand zur Bohrung braucht, ist er größer.`)
    if (lay.planes.some(p => p.nets.length > 1)) warnings.push('Einer Versorgungslage sind mehrere Netze zugeordnet; ihre Aufteilung nennt die Datei nicht. BoardLab nimmt das erste Netz – bitte prüfen.')
  }

  // ---------- Hinweise ----------
  const bottom = footprints.filter(x => x.side === 'bottom' && x.pads.length > 0).length
  if (noDecal.length) warnings.push(`${noDecal.length} Bauteil(e) haben keine Bauform in der Datei und fehlen mit ihren Pads: ${noDecal.slice(0, 12).join(', ')}${noDecal.length > 12 ? ' …' : ''}. Beim Exportieren in PADS bitte alle Abschnitte ankreuzen.`)
  if (noStack) warnings.push(`${noStack} Anschluss/Anschlüsse haben keinen Pad-Stapel und fehlen.`)
  for (const [n, k] of noVia) warnings.push(`${k} Via(s) vom Typ „${n}" fehlen: Die Datei nennt weder Bohrung noch Durchmesser.`)
  if (f.hollow.size) { const l = [...f.hollow]; warnings.push(`Zu ${l.length} Netz(en) nennt die Datei Leiterbahn-Einträge ohne Anschlüsse: ${l.slice(0, 8).join(', ')}${l.length > 8 ? ' …' : ''}. Dort fehlen Verbindungen, und Pads auf diesen Leiterbahnen können ohne Netz sein.`) }
  if (noJump) warnings.push(`An ${noJump} Stelle(n) wechselt eine Leiterbahn die Lage, ohne dass die Datei dort ein Via nennt. Diese Verbindungen sind offen – bitte Vias setzen.`)
  if (bald) warnings.push(`${bald} Bohrung(en) ohne Kupferring und ohne Netz gelten als Löcher ohne Hülse (NPTH).`)
  if (ringless.size) warnings.push(`Vias vom Typ ${[...ringless].map(n => `„${n}"`).join(', ')} haben auf keiner Lage einen Kupferring.`)
  if (mixed) warnings.push(`${mixed} Via(s) haben je Lage einen anderen Durchmesser. BoardLab nimmt überall den kleinsten.`)
  if (square) warnings.push(`${square} eckige Via(s) sind rund mit derselben Weite übernommen.`)
  if (offLayer) warnings.push(`${offLayer} Leiterbahnstück(e) liegen auf einer Lage, die kein Kupfer trägt, und fehlen.`)
  if (hatched) warnings.push(`${hatched} Kupferfläche(n) sind in PADS schraffiert. BoardLab zeigt und rechnet sie voll.`)
  if (onAll) warnings.push(`${onAll} Linie(n) und Text(e) auf der Platine stehen in PADS auf „allen Lagen", also auch auf Kupfer und Lack. BoardLab zeigt sie nur auf der Zeichenlage.`)
  if (odd.size) warnings.push(`Pad-Formen auf Lage ${[...odd].sort((a, b) => a - b).join(', ')} sind nicht übernommen: Die Datei sagt nicht, wofür die Lage steht.`)
  if (variants.size) warnings.push(`${variants.size} Bauteil(e) sind nur in einem Teil der Bestückungsvarianten vorgesehen: ${[...variants].slice(0, 12).join(', ')}${variants.size > 12 ? ' …' : ''}. BoardLab zeigt sie bestückt.`)
  const glued = f.parts.filter(p => p.glued).length; if (glued) warnings.push(`${glued} Bauteil(e) sind in PADS gegen Verschieben gesperrt. BoardLab kennt diese Sperre nicht – sie lassen sich hier bewegen.`)
  if (f.jumpers) warnings.push(`${f.jumpers} Drahtbrücke(n) sind nicht übernommen: Die Verbindung über den Draht fehlt.`)
  if (num(f.params.get('TEARDROP')?.[0]) & 1) warnings.push('In PADS sind Teardrops (tropfenförmige Übergänge an Pads und Vias) eingeschaltet. BoardLab zeigt die Leiterbahnen ohne sie.')
  if (f.tests) miss('Kennzeichnung(en) als Testpunkt', f.tests)
  if (f.fromLibrary) miss('Zeichnung(en), die nur in der PADS-Bibliothek stehen,', f.fromLibrary)
  for (const [k, n] of lost) warnings.push(`${n} × ${k} nicht übernommen.`)
  if (f.unknown.length) warnings.push(`Abschnitt(e) ${[...new Set(f.unknown)].map(s => `*${s}*`).join(', ')} kennt BoardLab nicht; ihr Inhalt fehlt.`)
  for (const [s, b] of f.bad) warnings.push(`${b.n} Zeile(n) im Abschnitt *${s}* sind nicht lesbar (die erste ist Zeile ${b.at}). Was dort steht, fehlt auf der Platine.`)
  if (!f.end) warnings.push('Der Datei fehlt die Schlusszeile *END*. Vermutlich ist sie abgeschnitten – bitte neu exportieren oder kopieren und auf Vollständigkeit prüfen.')
  if (!lay.stackup && bottom && CU.length === 1) warnings.push('Die Datei nennt nur eine Kupferlage; Bauteile auf der Unterseite liegen deshalb oben.')
  if ((attrs.get('PCB DEFAULT') ?? []).some(([k, v]) => k === 'Single Sided Board' && v === 'Yes')) warnings.push('Die Platine ist in PADS als einseitig gekennzeichnet. BoardLab führt sie mit zwei Kupferlagen.')
  if (!footprints.some(x => x.pads.length) && !out.tracks.length) warnings.push('Die Platine ist leer: keine Bauteile mit Pads und keine Leiterbahnen gefunden.')
  warnings.push(...besideNote(out, other), ...mainsNote(out))
  return out
}
/** Nummern der Kupferlagen, die PADS als gemischte Flächenlage führt */
const mixedLayers = (f: PadsFile): number[] => (f.misc.find(n => /^LAYER\s/.test(n.key))?.kids ?? []).filter(n => n.kids.some(k => k.key === 'PLANE MIXED')).map(n => num(/^LAYER\s+(\d+)/.exec(n.key)?.[1]))
