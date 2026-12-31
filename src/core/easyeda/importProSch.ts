// EasyEDA Pro: Schaltplan (SCH_PAGE-Dokumente der .epru/.epro2/.eprj2 bzw. .esch2 im Projektordner) → BoardLab-Schaltplan.
//
// Aufbau (an echten Projekten nachvollzogen):
//   - Blatt (SCH_PAGE): COMPONENT (Lage x/y, rotation, isMirror, partId) mit ATTR-Kindern (parentId = Bauteil):
//     Symbol (uuid des SYMBOL-Dokuments), Device (uuid des DEVICE-Dokuments), Designator, Name, Value, Footprint (uuid),
//     Supplier Part, Manufacturer Part, Add into BOM, Convert to PCB …
//   - WIRE mit LINE-Stücken (lineGroup = WIRE) und ATTR „NET" (Netzname, oft leer).
//   - ATTR „NO_CONNECT" mit parentId „<Bauteil>-<Pin>".
//   - SYMBOL-Dokument: META.docType 2 = Bauteil, 18 = Netzfahne (Versorgung/Masse), 19 = Netzport, 25 = Seitenverbinder,
//     20 = Zeichnungsrahmen, 22 = Kurzschlusszeichen, 17 = Schaltungsblock. PART je Teil eines mehrteiligen Bauteils, PIN (x/y = Anschlusspunkt, rotation = Richtung
//     zum Körper, length) mit ATTR „Pin Number"/„Pin Name"/„Pin Type"; Grafik RECT, POLY, CIRCLE, ELLIPSE, ARC, TEXT.
// Einheit: 10 mil = 0,254 mm (belegt: in einem aus KiCad übernommenen Projekt ergeben 137,79528 Einheiten genau 35,0 mm).
// y-Richtung: Dateien mit „yAxisDirection": „up" zählen y nach oben, ältere (ohne die Angabe) nach unten – erkennbar an
// den Rechtecken (erste Ecke oben links: dotY1 < dotY2 bei älteren, > bei neueren Dateien) und den Pin-Beschriftungen.
// Bauteile drehen gegen den Uhrzeigersinn und werden danach gespiegelt; an den Drähten jedes Blatts wird das gegengeprüft.
import { originOf } from './proShapes'
import { docIndex, jsonUuid, type Doc, type Obj, type Rec } from './importPro'
import type { LibSymbol, SymPin, SymShape } from '../library/kicadLib'
import type { Vec2 } from '../model'
import { powerDef, powerKey, type SchLabel, type SchNote, type SchSheet, type SchSymbol, type SchWire, type Schematic } from '../schematic/schematic'
import { distToSegment } from '../geom'
import { overbar as overline, PinTable } from '../pinNames'

export const SCH_UNIT = 0.254
const num = (v: unknown, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d }
const str = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
const r2 = (v: number) => Math.round(v * 100) / 100
/**
 * Text auf dem Blatt → Notiz. Die Notiz nennt die Grundlinie der ersten Zeile links und läuft mit 1,25 Zeilenhöhen nach unten. In der
 * Datei bezieht sich der Punkt auf den ganzen Block; ohne Angabe ist es unten links (so liegen die Texte neben den Drähten statt darauf).
 */
function noteOf(d: Rec, at: Vec2): SchNote {
  const text = str(d.value).trim(), size = Math.max(1, r2(num(d.fontSize, 7) * SCH_UNIT)), rows = text.split('\n'), o = originOf(d.align)
  const below = (rows.length - 1) * 1.25 * size, w = Math.max(...rows.map(t => [...t].reduce((n, c) => n + (c > '\u2e7f' ? 1 : 0.55), 0))) * size // chinesische Zeichen sind so breit wie hoch
  return { at: { x: r2(at.x - (o.h === 'center' ? w / 2 : o.h === 'right' ? w : 0)), y: r2(at.y + (o.v === 'bottom' ? -below : o.v === 'top' ? 0.7 * size : 0.35 * size - below / 2)) }, text, size }
}
const k2 = (p: Vec2) => Math.round(p.x * 100) + ':' + Math.round(p.y * 100)
const yes = (v: unknown) => /^(yes|true|1)$/i.test(str(v))
const no = (v: unknown) => /^(no|false|0)$/i.test(str(v))

/** Footprint-Name wie beim Platinenimport (damit Schaltplan und Platine dieselbe Bauform nennen). */
export function footprintName(fpDoc: Doc | undefined): string {
  return str(fpDoc?.objs.find(x => x.type === 'ATTR' && x.d.key === 'Footprint')?.d.value) || str(fpDoc?.objs.find(x => x.type === 'META')?.d.title)
}

/** Bauteile, bei denen „nicht in die Stückliste" in EasyEDA üblicherweise „bleibt unbestückt" heißt (Optionswiderstände und Ähnliches) */
const OPTION_PART = /^(R|C|L|FB|RN|RP|CN?P)\d/i
/** Felder eines Bauteils wie beim Platinenimport: Wert, Teilenummern, nicht bestücken. EasyEDA kennt „nicht bestücken" nicht;
 *  „Add into BOM: no" setzen viele auch bei Steckern, Modulen und Schrauben, die sie selbst einsetzen – die bleiben sichtbar. */
/** Name am Bauteil, der ein Wert ist: „120R“, „4k7“, „10uF“, „2,2 µH“ */
const PLAIN_VALUE = /^\d+([.,]\d+)?\s*[pnuµμmkMRΩ]?\d*\s*(F|H|Hz|R|Ω|ohm)?$/i
/** Diese Deutung ist eine Annahme und wird deshalb genannt */
export const noBomNote = (refs: string[]) => `Als „nicht bestückt" übernommen, weil in EasyEDA „Add into BOM: no" steht: ${refs.slice(0, 20).join(', ')}${refs.length > 20 ? ' …' : ''}. Wird ein Teil doch bestückt, im Bauteil „nicht bestücken" ausschalten.`
const HEIGHTS = ['Height Above Board', 'Height', 'Height (Max)', 'Height - Seated (Max)', 'Body Height', 'Body Height (Max)', 'Maximum Body Height', 'Switch Height']
/** Warengruppe des Bauteils aus der Bibliothek („Connectors, Pin Headers“) als Hinweis für die Gehäuseerkennung */
export const partGroup = (devMeta: Rec): string => (Array.isArray(devMeta.tags) ? devMeta.tags : []).map(str).filter(Boolean).join(', ')
export function partFields(av: (k: string) => string, da: Rec, devMeta: Rec, ref = ''): { value: string; props: Record<string, string>; dnp: boolean; noPcb: boolean; noBom: boolean } {
  const props: Record<string, string> = {}
  const pick = (k: string) => av(k) || str(da[k])
  if (pick('Supplier Part')) props.LCSC = pick('Supplier Part')
  else if (/^C\d+$/i.test(pick('LCSC'))) props.LCSC = pick('LCSC').toUpperCase()
  if (pick('Manufacturer Part')) props.MPN = pick('Manufacturer Part')
  if (pick('Manufacturer')) props.Manufacturer = pick('Manufacturer')
  if (pick('Datasheet')) props.Datasheet = pick('Datasheet')
  if (pick('JLCPCB Part Class')) props['JLCPCB Part Class'] = pick('JLCPCB Part Class')
  if (pick('3D Model Title')) props['3D Model Title'] = pick('3D Model Title') // Name des EasyEDA-Modells, trägt oft die Höhe
  // Bauhöhe aus dem Katalog, je nach Warengruppe unter anderem Namen; daraus wird das Feld, das die Gehäuseerkennung kennt
  const tall = HEIGHTS.map(pick).find(v => /^\s*\d+([.,]\d+)?\s*mm\s*$/i.test(v)); if (tall) props.Height = tall.trim()
  // Am Bauteil steht der Wert oft nur als „Name“ (so zeigt ihn EasyEDA), während Bauteiltyp und Titel noch den der Bibliothek
  // tragen: R39 heißt 120R, sein Typ 1K5. „={…}“ ist eine Vorlage, kein eigener Name.
  const name = av('Name').trim(), own = name && !name.startsWith('=') ? name : ''
  // Bei Funkmodulen steht im Wertfeld der Bibliothek nur die Frequenz („2.4GHz"): Das sagt nicht, welches Teil es ist
  const freq = /^(U|IC|MOD|RF|WL)\d*/i.test(ref.trim()) && /^[\d.,\s]+[GMk]?Hz$/i.test((av('Value') || str(da.Value)).trim()) ? pick('Manufacturer Part') : ''
  const value = freq || av('Value') || (PLAIN_VALUE.test(own) ? own : '') || str(da.Value) || own || str(devMeta.title) || pick('Manufacturer Part') || pick('LCSC Part Name')
  const noPcb = no(pick('Convert to PCB')), noBom = no(pick('Add into BOM'))
  return { value, props, dnp: noPcb || (noBom && OPTION_PART.test(ref)), noPcb, noBom }
}

const PIN_TYPES: [RegExp, string][] = [
  [/^(in|input)$/i, 'input'], [/^(out|output)$/i, 'output'], [/^(bi|bidirectional|i\/o|io)$/i, 'bidirectional'],
  [/^(pwr|power|power ?in)$/i, 'power_in'], [/^power ?out$/i, 'power_out'], [/^(oc|open ?collector|open ?drain)$/i, 'open_collector'],
  [/^(oe|open ?emitter)$/i, 'open_emitter'], [/^(hiz|tri-?state)$/i, 'tri_state'], [/^passive$/i, 'passive'], [/^(nc|no ?connect)$/i, 'no_connect']
]
const pinType = (t: string) => PIN_TYPES.find(([re]) => re.test(t.trim()))?.[1] ?? 'unspecified'
/** Pinnamen eines SYMBOL-Dokuments je Pin-Nummer (die Nummer ist auch die des Pads) */
export function symbolPins(doc: Doc): PinTable {
  const t = new PinTable(), at = new Map<string, Rec>()
  for (const o of doc.objs) if (o.type === 'ATTR' && /^Pin (Name|Number)$/.test(str(o.d.key))) { const k = str(o.d.parentId), r = at.get(k) ?? {}; r[str(o.d.key)] = o.d.value; at.set(k, r) }
  for (const o of doc.objs) if (o.type === 'PIN') { const r = at.get(o.id); if (r) t.add(str(r['Pin Number']), overline(str(r['Pin Name']))) }
  return t
}

interface SymInfo {
  def: LibSymbol; key: string; kind: number; title: string
  /** Netzname einer Versorgungs- oder Netzfahne, wie er in der Bibliothek steht */
  net: string
  /** Pins je Teil: Kennung des PIN-Objekts → Pin */
  parts: string[]; pinById: Map<string, { pin: SymPin; part: string }>
}

/** SYMBOL-Dokument → Symbolzeichnung (mm, y nach oben). */
function symbolOf(doc: Doc, up: boolean, warn: (t: string) => void): SymInfo {
  const meta = doc.objs.find(o => o.type === 'META')?.d ?? {}
  const title = str(meta.title) || doc.uuid, kind = num(meta.docType, 2)
  const parts = doc.objs.filter(o => o.type === 'PART').map(o => o.id)
  const unitOf = (pid: unknown) => parts.length > 1 ? Math.max(1, parts.indexOf(str(pid)) + 1) : 0
  const yUp = up || doc.objs.some(o => o.d.yAxisDirection === 'up')
  // Bezugspunkt des Symbols: Verschobene Zeichnungen nennen ihn im CANVAS, sonst lägen alle Pins neben ihren Drähten
  const U = SCH_UNIT, ys = yUp ? 1 : -1, canvas = doc.objs.find(o => o.type === 'CANVAS')?.d ?? {}, ox = num(canvas.originX), oy = num(canvas.originY)
  const pt = (x: unknown, y: unknown): Vec2 => ({ x: r2((num(x) - ox) * U), y: r2(ys * (num(y) - oy) * U) })
  const attrs = new Map<string, Rec[]>()
  for (const o of doc.objs) if (o.type === 'ATTR') { const l = attrs.get(str(o.d.parentId)) ?? []; l.push(o.d); attrs.set(str(o.d.parentId), l) }
  const aval = (id: string, key: string) => str(attrs.get(id)?.find(a => a.key === key)?.value)
  const shapes: SymShape[] = [], skipped = new Map<string, number>()
  const fillOf = (d: Rec, def: string) => /solid/i.test(str(d.fillStyle)) && d.fillColor !== 'none' ? 'outline' : d.fillColor ? 'background' : def
  for (const o of doc.objs) {
    const d = o.d, unit = unitOf(d.partId)
    if (o.type === 'RECT') {
      const a = pt(d.dotX1, d.dotY1), b = pt(d.dotX2, d.dotY2), rot = num(d.rotation)
      if (Math.abs(rot % 360) < 1e-6) shapes.push({ unit, t: 'rect', a: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, b: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) }, fill: fillOf(d, kind === 2 ? 'background' : 'none') })
      else {
        const c = Math.cos(ys * rot * Math.PI / 180), s = Math.sin(ys * rot * Math.PI / 180)
        const R = (p: Vec2) => ({ x: r2(a.x + (p.x - a.x) * c - (p.y - a.y) * s), y: r2(a.y + (p.x - a.x) * s + (p.y - a.y) * c) })
        shapes.push({ unit, t: 'poly', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a].map(R), fill: fillOf(d, 'none') })
      }
    } else if (o.type === 'POLY' || o.type === 'POLYLINE' || o.type === 'POLYGON') {
      const raw = Array.isArray(d.points) ? d.points as unknown[] : []
      const pts: Vec2[] = typeof raw[0] === 'number' ? raw.filter((_, i) => i % 2 === 0).map((x, i) => pt(x, raw[2 * i + 1])) : raw.map(p => pt((p as Rec).x, (p as Rec).y))
      if (pts.length < 2) continue
      if ((d.closed || o.type === 'POLYGON') && k2(pts[0]) !== k2(pts[pts.length - 1])) pts.push(pts[0])
      shapes.push({ unit, t: 'poly', pts, fill: fillOf(d, 'none') })
    } else if (o.type === 'CIRCLE') {
      shapes.push({ unit, t: 'circle', c: pt(d.centerX, d.centerY), r: r2(Math.abs(num(d.radius)) * U), fill: fillOf(d, 'none') })
    } else if (o.type === 'ELLIPSE') {
      const rx = Math.abs(num(d.radiusX)) * U, ry = Math.abs(num(d.radiusY)) * U, c = pt(d.centerX, d.centerY)
      if (Math.abs(rx - ry) < 0.02) shapes.push({ unit, t: 'circle', c, r: r2((rx + ry) / 2), fill: fillOf(d, 'none') })
      else {
        const rot = ys * num(d.rotation) * Math.PI / 180, pts: Vec2[] = []
        for (let k = 0; k <= 32; k++) { const t = k / 32 * 2 * Math.PI, x = rx * Math.cos(t), y = ry * Math.sin(t); pts.push({ x: r2(c.x + x * Math.cos(rot) - y * Math.sin(rot)), y: r2(c.y + x * Math.sin(rot) + y * Math.cos(rot)) }) }
        shapes.push({ unit, t: 'poly', pts, fill: fillOf(d, 'none') })
      }
    } else if (o.type === 'ARC') {
      const a = pt(d.startX, d.startY), m = pt(d.referX, d.referY), b = pt(d.endX, d.endY)
      shapes.push({ unit, t: 'poly', pts: arc3(a, m, b), fill: 'none' })
    } else if (o.type === 'BEZIER') {
      const raw = Array.isArray(d.points) ? d.points as Rec[] : []
      const pts = raw.map(p => pt(p.x, p.y))
      if (pts.length >= 2) shapes.push({ unit, t: 'poly', pts, fill: 'none' })
    } else if (o.type === 'TEXT') {
      const t = str(d.value); if (t) shapes.push({ unit, t: 'text', at: pt(d.x, d.y), text: t, size: Math.max(0.8, r2(num(d.fontSize, 7) * U)) })
    } else if (!/^(PIN|ATTR|META|CANVAS|PART|ELE_PLACEHOLDER)$/.test(o.type)) skipped.set(o.type, (skipped.get(o.type) ?? 0) + 1)
  }
  if (kind !== 20) for (const [t, n] of skipped) warn(`Symbol ${title}: ${n} × ${t} nicht gezeichnet`) // der Zeichnungsrahmen selbst wird nicht gezeigt
  // Pins: Anschlusspunkt, Richtung zum Körper (bei älteren Dateien je nach Zeichnung) und Länge
  const pinObjs = doc.objs.filter(o => o.type === 'PIN')
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity
  for (const s of shapes) { const ps = s.t === 'rect' ? [s.a, s.b] : s.t === 'poly' ? s.pts : s.t === 'circle' ? [s.c] : []; for (const p of ps) { bx0 = Math.min(bx0, p.x); bx1 = Math.max(bx1, p.x); by0 = Math.min(by0, p.y); by1 = Math.max(by1, p.y) } }
  const center = Number.isFinite(bx0) ? { x: (bx0 + bx1) / 2, y: (by0 + by1) / 2 } : null
  // Drehsinn der Pins: gegen den Uhrzeigersinn in den Dateikoordinaten oder sichtbar gegen den Uhrzeigersinn – was näher am Körper endet
  let vote = 0
  if (center && !yUp) for (const o of pinObjs) {
    const at = pt(o.d.x, o.d.y), a = num(o.d.rotation) * Math.PI / 180, L = num(o.d.length) * U
    if (Math.abs(Math.sin(a)) < 0.5 || L <= 0) continue
    const e1 = { x: at.x + Math.cos(a) * L, y: at.y + Math.sin(a) * L }, e2 = { x: at.x + Math.cos(a) * L, y: at.y - Math.sin(a) * L }
    vote += Math.sign(Math.hypot(e2.x - center.x, e2.y - center.y) - Math.hypot(e1.x - center.x, e1.y - center.y))
  }
  const pinRotSign = yUp ? 1 : vote < 0 ? -1 : 1
  const pins: SymPin[] = [], pinById = new Map<string, { pin: SymPin; part: string }>()
  // „IN" an jedem Pin (auch an Ausgängen und Versorgungen) ist die Vorgabe beim Anlegen eines Symbols und sagt nichts aus:
  // Bauteile mit zwei Anschlüssen gelten dann als passiv, alle anderen als „ohne Angabe" – als Eingang gäbe es falschen Alarm.
  const noType = pinObjs.every(o => /^(in|input|undefined|)$/i.test(aval(o.id, 'Pin Type').trim())) ? pinObjs.length > 2 ? 'unspecified' : 'passive' : ''
  for (const o of pinObjs) {
    const rot = ((pinRotSign * num(o.d.rotation)) % 360 + 360) % 360
    const pin: SymPin = {
      num: aval(o.id, 'Pin Number') || aval(o.id, 'Pin Name') || o.id, name: overline(aval(o.id, 'Pin Name')) || '~',
      type: noType || pinType(aval(o.id, 'Pin Type')), at: pt(o.d.x, o.d.y), rot, len: r2(Math.max(0, num(o.d.length) * U)),
      unit: unitOf(o.d.partId), hidden: o.d.display === false
    }
    pins.push(pin); pinById.set(o.id, { pin, part: str(o.d.partId) })
  }
  const prefix = (aval('', 'Designator') || str(doc.objs.find(o => o.type === 'ATTR' && o.d.key === 'Designator')?.d.value)).replace(/[?\d.]+$/, '')
  // Ausgeblendet gelten Pinnamen bzw. -nummern nur, wenn sie es im Symbol an jedem sichtbaren Pin sind
  const ids = new Set(pinObjs.filter(o => o.d.display !== false).map(o => o.id)), off = (key: string) => { const l = doc.objs.filter(o => o.type === 'ATTR' && o.d.key === key && ids.has(str(o.d.parentId)) && str(o.d.value)); return l.length > 0 && l.every(o => o.d.valueVisible === false) }
  const def: LibSymbol = { name: title, extends: '', props: { Reference: prefix || 'U', Value: title }, pins, shapes, units: Math.max(1, parts.length), ...(off('Pin Name') ? { hideNames: true } : {}), ...(off('Pin Number') ? { hideNumbers: true } : {}) }
  return { def, key: 'EasyEDA:' + title + (doc.uuid ? '#' + doc.uuid.slice(0, 6) : ''), kind, title, net: aval('', 'Global Net Name') || aval('', 'Name'), parts, pinById }
}

/** Symbolzeichnung um einen beliebigen Winkel gedreht (vorher an der y-Achse gespiegelt). Pin-Striche werden zu Linien, da Pins selbst nur in 90°-Schritten stehen. */
function turned(def: LibSymbol, deg: number, mirror: boolean): LibSymbol {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180)
  const T = (p: Vec2): Vec2 => { const x = mirror ? -p.x : p.x; return { x: r2(x * c - p.y * s), y: r2(x * s + p.y * c) } }
  const shapes = def.shapes.map((g): SymShape => g.t === 'rect' ? { unit: g.unit, t: 'poly', pts: [g.a, { x: g.b.x, y: g.a.y }, g.b, { x: g.a.x, y: g.b.y }, g.a].map(T), fill: g.fill } : g.t === 'poly' ? { ...g, pts: g.pts.map(T) } : g.t === 'circle' ? { ...g, c: T(g.c) } : { ...g, at: T(g.at) })
  const pins = def.pins.map((p): SymPin => {
    const a = p.rot * Math.PI / 180, end = { x: p.at.x + Math.cos(a) * p.len, y: p.at.y + Math.sin(a) * p.len }, at = T(p.at), e = T(end)
    if (p.len > 0 && !p.hidden) shapes.push({ unit: p.unit, t: 'poly', pts: [at, e], fill: 'none' })
    return { ...p, at, rot: ((Math.round(Math.atan2(e.y - at.y, e.x - at.x) * 2 / Math.PI) * 90) % 360 + 360) % 360, len: 0 }
  })
  return { ...def, pins, shapes }
}

/** Kreisbogen durch drei Punkte als Linienzug */
function arc3(a: Vec2, m: Vec2, b: Vec2): Vec2[] {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y))
  if (Math.abs(d) < 1e-9) return [a, b]
  const ux = ((a.x ** 2 + a.y ** 2) * (m.y - b.y) + (m.x ** 2 + m.y ** 2) * (b.y - a.y) + (b.x ** 2 + b.y ** 2) * (a.y - m.y)) / d
  const uy = ((a.x ** 2 + a.y ** 2) * (b.x - m.x) + (m.x ** 2 + m.y ** 2) * (a.x - b.x) + (b.x ** 2 + b.y ** 2) * (m.x - a.x)) / d
  const r = Math.hypot(a.x - ux, a.y - uy), t0 = Math.atan2(a.y - uy, a.x - ux), tm = Math.atan2(m.y - uy, m.x - ux), t1 = Math.atan2(b.y - uy, b.x - ux)
  const norm = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  let sweep = norm(t1 - t0)
  if (norm(tm - t0) > sweep) sweep -= 2 * Math.PI
  const n = Math.max(4, Math.ceil(Math.abs(sweep) * r / 0.2)), out: Vec2[] = []
  for (let k = 0; k <= n; k++) { const t = t0 + sweep * k / n; out.push({ x: r2(ux + r * Math.cos(t)), y: r2(uy + r * Math.sin(t)) }) }
  return out
}

export interface ProSchematicResult { schematic: Schematic | null; warnings: string[]; sheets: number }

/** da = Angaben des Bauteiltyps (DEVICE) */
interface PageItem { comp: Obj; a: Rec[]; sym: SymInfo | null; da: Rec }

/**
 * Liest den Schaltplan. pcbBoard: uuid der Platinengruppe (META.board der PCB), um bei mehreren Schaltplänen den
 * passenden zu wählen; ohne diese Angabe entscheiden die Bezeichner der Platine (refs). sheetTitles: Blattnamen aus der
 * Projektbeschreibung (.eprj3), falls die Blätter selbst keinen tragen.
 */
export function importEasyedaProSchematic(docs: Doc[], opts: { pcbBoard?: string; refs?: Set<string>; sheetTitles?: Record<string, { title?: string; zIndex?: number }> } = {}): ProSchematicResult {
  const warnings: string[] = [], bare = new Set<string>()
  const warnSet = new Set<string>()
  const warn = (t: string) => { if (!warnSet.has(t)) { warnSet.add(t); warnings.push(t) } }
  const metaOf = (d: Doc) => d.objs.find(o => o.type === 'META')?.d ?? {}
  let pages = docs.filter(d => d.docType === 'SCH_PAGE' && d.objs.some(o => o.type === 'COMPONENT' || o.type === 'WIRE'))
  // Mehrere Schaltpläne im Projekt: nur einen übernehmen – gleichnamige Netze verschiedener Schaltpläne gehören nicht zusammen
  const bySch = new Map<string, Doc[]>()
  for (const p of pages) { const k = str(metaOf(p).schematic), l = bySch.get(k); if (l) l.push(p); else bySch.set(k, [p]) }
  if (bySch.size > 1) {
    const meta = (id: string) => { const d = docs.find(x => x.docType === 'SCH' && x.uuid === id); return d ? metaOf(d) : {} }
    const shared = (l: Doc[]) => { const own = new Set(l.flatMap(p => p.objs.flatMap(o => o.type === 'ATTR' && o.d.key === 'Designator' ? [str(o.d.value)] : []))); return [...own].filter(r => opts.refs?.has(r)).length }
    const list = [...bySch].map(([id, l]) => ({ id, l, name: `„${str(meta(id).title) || str(meta(id).name) || 'ohne Namen'}"`, mine: !!opts.pcbBoard && str(meta(id).board) === opts.pcbBoard, same: shared(l), size: l.reduce((n, p) => n + p.objs.length, 0) }))
    const own = list.filter(x => x.mine), best = [...list].sort((a, b) => b.same - a.same || b.size - a.size)[0], sel = own.length ? own : [best]
    warn(`Das Projekt enthält ${list.length} Schaltpläne – übernommen ist ${own.length ? `der zur Platine gehörende (${sel.map(x => x.name).join(', ')})` : best.same ? `${best.name}, er hat die meisten Bezeichner mit der Platine gemeinsam` : `der umfangreichste, ${best.name}`}. Außerdem darin: ${list.filter(x => !sel.includes(x)).map(x => x.name).join(', ') || 'keine weiteren'}.`)
    pages = sel.flatMap(x => x.l)
  }
  const realParts = (p: Doc) => p.objs.filter(o => o.type === 'COMPONENT').length
  if (!pages.length || pages.every(p => realParts(p) <= 1 && !p.objs.some(o => o.type === 'WIRE'))) return { schematic: null, warnings: docs.some(d => d.docType === 'SCH_PAGE') ? ['Der Schaltplan im Projekt ist leer – nur die Platine übernommen.'] : [], sheets: 0 }
  const title = (p: Doc) => str(metaOf(p).title) || str(opts.sheetTitles?.[p.uuid]?.title) || 'Blatt'
  const zIdx = (p: Doc) => num(metaOf(p).zIndex ?? opts.sheetTitles?.[p.uuid]?.zIndex, 0)
  pages.sort((a, b) => zIdx(a) - zIdx(b) || title(a).localeCompare(title(b), 'de', { numeric: true }))

  // je Datei des Projekts eigene Symbole und Bauteiltypen (docIndex), gleiche Kennungen können verschiedene Fassungen sein
  const finders = new Map<string | undefined, ReturnType<typeof docIndex>>(), finder = (src: string | undefined) => { let f = finders.get(src); if (!f) { f = docIndex(docs, src); finders.set(src, f) } return f }
  const symCache = new Map<Doc, SymInfo>()
  const symOf = (d: Doc | undefined, up: boolean): SymInfo | null => {
    if (!d) return null
    let s = symCache.get(d); if (!s) { s = symbolOf(d, up, warn); symCache.set(d, s) }
    return s
  }

  const out: Schematic = { defs: {}, symbols: [], wires: [], labels: [], nc: [], sheets: [], notes: [] }
  const skip = new Map<string, number>()
  const skipped = (t: string, n = 1) => skip.set(t, (skip.get(t) ?? 0) + n)
  const noPins: string[] = []
  let offsetX = 0
  const multiRefs = new Map<string, Set<number>>()

  /** Zeichnung ablegen; steht unter dem Namen schon eine andere, bekommt sie einen eigenen */
  const addDef = (key: string, def: LibSymbol): string => {
    while (out.defs[key] && out.defs[key] !== def && JSON.stringify(out.defs[key]) !== JSON.stringify(def)) key += '+'
    out.defs[key] ??= def
    return key
  }

  for (const page of pages) {
    const find = finder(page.src)
    const up = page.objs.some(o => o.d.yAxisDirection === 'up')
    const U = SCH_UNIT, ys = up ? 1 : -1
    /** Blattpunkt (Datei) → Koordinaten mit y nach oben, mm */
    const P = (x: unknown, y: unknown): Vec2 => ({ x: num(x) * U, y: ys * num(y) * U })
    const attrs = new Map<string, Rec[]>()
    for (const o of page.objs) if (o.type === 'ATTR') { const l = attrs.get(str(o.d.parentId)) ?? []; l.push(o.d); attrs.set(str(o.d.parentId), l) }
    const items: PageItem[] = page.objs.filter(o => o.type === 'COMPONENT').map(comp => {
      // Das Symbol steht am Bauteil, in dessen Namensangabe oder (gemischt gespeicherte Projekte) nur beim Bauteiltyp
      const a = attrs.get(comp.id) ?? [], val = (k: string) => str(a.find(x => x.key === k)?.value), ca = (comp.d.attrs ?? {}) as Rec
      const dev = find('DEVICE', val('Device') || jsonUuid(ca.DeviceName)), da = ((dev ? metaOf(dev).attributes : null) ?? {}) as Rec
      let sym: SymInfo | null = null
      for (const id of [val('Symbol'), jsonUuid(ca.SymbolName), str(da.Symbol), jsonUuid(da.SymbolName)]) if (id && !sym) sym = symOf(find('SYMBOL', id), up)
      return { comp, a, sym, da }
    })
    // Drähte
    const lines = new Map<string, Rec[]>()
    for (const o of page.objs) if (o.type === 'LINE') { const g = str(o.d.lineGroup); const l = lines.get(g) ?? []; l.push(o.d); lines.set(g, l) }
    const wiresRaw: { id: string; segs: [Vec2, Vec2][]; net: string; netVisible: boolean; netAt: Vec2 | null }[] = []
    for (const o of page.objs) if (o.type === 'WIRE') {
      const segs = (lines.get(o.id) ?? []).map(d => [P(d.startX, d.startY), P(d.endX, d.endY)] as [Vec2, Vec2])
      const na = (attrs.get(o.id) ?? []).find(x => x.key === 'NET')
      wiresRaw.push({ id: o.id, segs, net: str(na?.value).trim(), netVisible: na?.valueVisible !== false, netAt: na && na.x !== null && na.y !== null ? P(na.x, na.y) : null })
      // ältere Dateien: Linienzug direkt am Draht
      if (!segs.length && Array.isArray(o.d.dots)) { const p = o.d.dots as number[]; for (let i = 0; i + 3 < p.length; i += 2) segs.push([P(p[i], p[i + 1]), P(p[i + 2], p[i + 3])]) }
    }
    // Linien, deren Draht es nicht mehr gibt, sind Reste gelöschter Drähte – EasyEDA zeigt sie auch nicht. Linien eines
    // Busses sind nur Zeichnung: Verbunden wird über die Netznamen der Drähte.

    // Deutungen prüfen: Drehsinn (+/−) und Spiegelung vor/nach der Drehung
    const pinTips = (it: PageItem, rs: number, mirAfter: boolean) => {
      const out2: { id: string; at: Vec2 }[] = []
      if (!it.sym) return out2
      const c = P(it.comp.d.x, it.comp.d.y), th = rs * num(it.comp.d.rotation) * Math.PI / 180, mir = !!it.comp.d.isMirror
      for (const [id, { pin, part }] of it.sym.pinById) {
        if (it.sym.parts.length > 1 && part && part !== str(it.comp.d.partId)) continue
        let x = pin.at.x, y = pin.at.y
        if (mir && !mirAfter) x = -x
        let rx = x * Math.cos(th) - y * Math.sin(th), ry = x * Math.sin(th) + y * Math.cos(th)
        if (mir && mirAfter) rx = -rx
        out2.push({ id, at: { x: c.x + rx, y: c.y + ry } })
      }
      return out2
    }
    const segAll = wiresRaw.flatMap(w => w.segs)
    const endKeys = new Set(segAll.flatMap(([a, b]) => [k2(a), k2(b)]))
    const score = (rs: number, mirAfter: boolean) => {
      let hit = 0
      for (const it of items) {
        if (!it.sym || it.sym.kind === 20) continue
        const rot = num(it.comp.d.rotation) % 180 !== 0
        if (!rot && !it.comp.d.isMirror) continue
        for (const t of pinTips(it, rs, mirAfter)) if (endKeys.has(k2(t.at)) || segAll.some(([a, b]) => distToSegment(t.at, a, b) < 0.02)) hit++
      }
      return hit
    }
    // Regel, an zehn Projekten nachgemessen: erst gegen den Uhrzeigersinn drehen (am Blatt gesehen), dann links/rechts spiegeln.
    // Eine andere Deutung gilt nur, wenn sie eindeutig mehr Pins trifft – ein gespiegelter Kondensator passt in jeder.
    const variants: [number, boolean][] = [[1, true], [-1, true], [1, false], [-1, false]]
    const scores = variants.map(([rs, ma]) => score(rs, ma)), top = Math.max(...scores)
    const [rs, mirAfter] = variants[top > scores[0] + 1 ? scores.indexOf(top) : 0]

    // Lage auf dem Gesamtblatt: Blätter nebeneinander, jedes beginnt bei offsetX
    const placed: { kind: 'sym' | 'pwr' | 'label' | 'nc'; data: unknown }[] = []
    const sheetPts: Vec2[] = []
    for (const it of items) {
      const d = it.comp.d, av = (k: string) => str(it.a.find(x => x.key === k)?.value).trim()
      if (!it.sym) { skipped('Bauteil ohne Symbol'); continue }
      const kind = it.sym.kind
      if (kind === 20) continue // Zeichnungsrahmen
      const tips = pinTips(it, rs, mirAfter)
      const theta = num(d.rotation)
      if (kind === 18 || kind === 19 || kind === 25) {
        // Der Name des Zeichens („Power-VCC") ist nicht unbedingt der des Netzes (VCC): der steht am Zeichen, beim Bauteiltyp oder im Symbol
        const name = av('Name') || av('Global Net Name') || str(it.da['Global Net Name']).trim() || str(it.da.Name).trim() || it.sym.net.trim() || str(it.sym.def.name)
        const tip = tips[0]?.at ?? P(d.x, d.y)
        sheetPts.push(tip)
        if (kind === 18) {
          // Richtung vom Anschluss zum Symbolkörper → Drehung des BoardLab-Symbols (Masse zeigt nach unten, Versorgung nach oben)
          const body = (() => { const all = it.sym.def.shapes.flatMap(s => s.t === 'poly' ? s.pts : s.t === 'rect' ? [s.a, s.b] : s.t === 'circle' ? [s.c] : []); if (!all.length) return null; const cx = all.reduce((s, p) => s + p.x, 0) / all.length, cy = all.reduce((s, p) => s + p.y, 0) / all.length; const th = rs * theta * Math.PI / 180, mir = !!d.isMirror; let x = mir && !mirAfter ? -cx : cx; const y = cy; let rx = x * Math.cos(th) - y * Math.sin(th); const ry = x * Math.sin(th) + y * Math.cos(th); if (mir && mirAfter) rx = -rx; x = rx; return { x, y: ry } })()
          const gnd = powerKey(name) === 'power:GND'
          // Grundrichtung des BoardLab-Symbols (y oben): Masse nach unten (0,−1), Versorgung nach oben (0,1)
          let rot = 0
          if (body) {
            const ang = Math.atan2(body.y, body.x) * 180 / Math.PI, base = gnd ? -90 : 90
            rot = ((Math.round((ang - base) / 90) * 90) % 360 + 360) % 360
          }
          placed.push({ kind: 'pwr', data: { name, at: tip, rot } })
        } else placed.push({ kind: 'label', data: { at: tip, text: name } })
        continue
      }
      if (kind === 22) {
        // Kurzschlusszeichen: verbindet zwei Netze mit Absicht – auf der Platine sind sie eines
        const [first, ...more] = tips.map(t => t.at)
        for (const t of more) wiresRaw.push({ id: it.comp.id, segs: [[first, t]], net: '', netVisible: false, netAt: null })
        continue
      }
      if (kind === 17) { skipped(`Schaltungsblock „${av('Name') || it.sym.title}" (seine Anschlüsse verbinden hier nichts)`); continue }
      if (kind !== 2) { skipped(`Sonderzeichen „${it.sym.title}"`); continue }
      // Bauteil
      // neuere Dateien: Device/Footprint leer, die uuid steht in attrs.DeviceName / attrs.FootprintName ({"name","uuid"})
      const ca = (d.attrs ?? {}) as Rec
      const dev = find('DEVICE', av('Device') || jsonUuid(ca.DeviceName)), devMeta = dev ? metaOf(dev) : {}
      const da = { ...((devMeta.attributes ?? {}) as Rec), ...Object.fromEntries(Object.entries(ca).filter(([k]) => !/^(DeviceName|FootprintName|Footprints|Devices|Symbols)$/.test(k))) } as Rec
      if (!av('Footprint') && jsonUuid(ca.FootprintName)) da.Footprint = jsonUuid(ca.FootprintName)
      let ref = av('Designator')
      const f = partFields(av, da, devMeta, ref)
      const multi = it.sym.parts.length > 1
      let unit = 1
      if (multi) {
        unit = Math.max(1, it.sym.parts.indexOf(str(d.partId)) + 1)
        const m = /^(.+?)[.](\d+|[A-Z])$/.exec(ref); if (m) ref = m[1]
        const s = multiRefs.get(ref) ?? new Set<number>(); s.add(unit); multiRefs.set(ref, s)
      }
      if (!ref) { skipped('Bauteil ohne Bezeichner'); continue }
      // Footprint am Bauteil, sonst vom Bauteiltyp (DEVICE: Footprint = uuid, FootprintName = {"name": …})
      const fpDoc = find('FOOTPRINT', av('Footprint') || str(da.Footprint))
      let fpName = footprintName(fpDoc)
      if (!fpName) try { fpName = str((JSON.parse(str(da.FootprintName) || '{}') as Rec).name) } catch { /* ohne Namen */ }
      if (!it.sym.def.pins.length) noPins.push(ref)
      const props = { ...f.props }
      if (f.dnp && !f.noPcb && !opts.refs?.has(ref)) bare.add(ref) // Teile der Platine nennt schon deren Einlesen
      if (f.noPcb) props['EasyEDA: Convert to PCB'] = 'no'
      for (const t of tips) sheetPts.push(t.at)
      placed.push({ kind: 'sym', data: { it, ref, unit, value: f.value, footprint: fpName ? 'EasyEDA:' + fpName : '', props, dnp: f.dnp, at: P(d.x, d.y), theta, mir: !!d.isMirror, tips } })
    }
    // Nicht-angeschlossen-Marken: parentId „<Bauteil>-<Pin>"
    const tipOf = new Map<string, Vec2>()
    for (const p of placed) if (p.kind === 'sym') { const s = p.data as { it: PageItem; tips: { id: string; at: Vec2 }[] }; for (const t of s.tips) tipOf.set(s.it.comp.id + '-' + t.id, t.at) }
    for (const o of page.objs) if (o.type === 'ATTR' && o.d.key === 'NO_CONNECT' && yes(o.d.value)) {
      const at = tipOf.get(str(o.d.parentId)); if (at) placed.push({ kind: 'nc', data: at }); else skipped('Nicht-angeschlossen-Marke ohne Pin')
    }
    // Pin-Nummern, die am platzierten Bauteil überschrieben sind (parentId „<Bauteil>-<Pin>")
    const pinOverride = new Map<string, string>()
    for (const o of page.objs) if (o.type === 'ATTR' && o.d.key === 'Pin Number' && str(o.d.parentId).includes('-') && str(o.d.value)) pinOverride.set(str(o.d.parentId), str(o.d.value))
    if (pinOverride.size) warn(`${pinOverride.size} Pin-Nummer(n) sind am platzierten Bauteil geändert – übernommen.`)
    for (const w of wiresRaw) for (const [a, b] of w.segs) sheetPts.push(a, b)
    // freie Texte und Rahmen auf dem Blatt
    const texts = page.objs.filter(o => o.type === 'TEXT' && str(o.d.value).trim())
    const other = page.objs.filter(o => /^(RECT|POLY|CIRCLE|ELLIPSE|ARC|BEZIER|IMAGE|OBJ|TABLE)$/.test(o.type))
    for (const _ of other) skipped('Zeichnung/Grafik auf dem Blatt')
    // Bus: Name als Notiz; ein Draht am Bus ohne eigenen Namen hätte hier keine Verbindung – das muss auffallen
    const busNotes: { at: Vec2; text: string }[] = []
    for (const o of page.objs) if (o.type === 'BUSENTRY') skipped('Busanschluss (gleichnamige Netze sind verbunden, andere bitte vergleichen)')
    for (const o of page.objs) if (o.type === 'BUS') {
      const na = (attrs.get(o.id) ?? []).find(x => x.key === 'NET'), name = str(na?.value).trim(), segs = (lines.get(o.id) ?? []).map(d => [P(d.startX, d.startY), P(d.endX, d.endY)] as [Vec2, Vec2])
      for (const [a, b] of segs) sheetPts.push(a, b)
      const at = na && na.x !== null && na.y !== null && na.x !== undefined ? P(na.x, na.y) : segs[0]?.[0]; if (at) busNotes.push({ at, text: `Bus ${name || 'ohne Namen'}` })
      const entry = Object.values((o.d.busEntry ?? {}) as Record<string, Rec>).map(e => P(e.pointX, e.pointY)), touches = (p: Vec2) => entry.some(e => Math.hypot(e.x - p.x, e.y - p.y) < 0.05) || segs.some(([a, b]) => distToSegment(p, a, b) < 0.05)
      const open = wiresRaw.filter(w => !w.net && w.segs.some(([a, b]) => touches(a) || touches(b))).length
      if (open) skipped(`Draht am Bus „${name || 'ohne Namen'}" ohne eigenen Netznamen: Die Verbindung über den Bus ist`, open)
    }
    if (!sheetPts.length) continue
    // Bereich des Blatts: in BoardLab-Blattkoordinaten (y nach unten) = (x, −y)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of sheetPts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, -p.y); y1 = Math.max(y1, -p.y) }
    for (const o of texts) { const p = P(o.d.x, o.d.y); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, -p.y); y1 = Math.max(y1, -p.y) }
    const G = 2.54, margin = 12.7
    const dx = Math.round((offsetX + margin - x0) / G) * G, dy = Math.round((margin - y0) / G) * G
    const S = (p: Vec2): Vec2 => ({ x: r2(p.x + dx), y: r2(-p.y + dy) })
    for (const p of placed) {
      if (p.kind === 'sym') {
        const s = p.data as { it: PageItem; ref: string; unit: number; value: string; footprint: string; props: Record<string, string>; dnp: boolean; at: Vec2; theta: number; mir: boolean; tips: { id: string; at: Vec2 }[] }
        const sym = s.it.sym!
        let def = sym.def
        // geänderte Pin-Nummern: eigene Zeichnung für dieses Bauteil
        const ov = [...sym.pinById].filter(([id]) => pinOverride.has(s.it.comp.id + '-' + id))
        let key = sym.key
        if (ov.length) {
          const pins = def.pins.map(pn => { const e = ov.find(([, v]) => v.pin === pn); return e ? { ...pn, num: pinOverride.get(s.it.comp.id + '-' + e[0])! } : pn })
          def = { ...def, pins }; key = sym.key + '@' + s.ref
        }
        // Drehung: siehe oben (rs, mirAfter); BoardLab rechnet Spiegelung vor der Drehung, Drehung gegen den Uhrzeigersinn
        let rot = rs * s.theta, mirror = s.mir
        if (s.mir && mirAfter) rot = -rot
        rot = (rot % 360 + 360) % 360
        if (Math.abs(rot - Math.round(rot / 90) * 90) > 0.01) {
          // schräg gedreht: eigene, schon gedrehte Zeichnung – sonst lägen die Pins neben ihren Drähten
          key = addDef(`${key}∠${r2(rot)}${mirror ? 'm' : ''}`, turned(def, rot, mirror)); rot = 0; mirror = false
        } else { rot = Math.round(rot / 90) * 90 % 360; key = addDef(key, def) }
        const y: SchSymbol = { def: key, ref: s.ref, value: s.value, footprint: s.footprint, at: S(s.at), rot, mirror, unit: sym.parts.length > 1 ? s.unit : 1 }
        if (Object.keys(s.props).length) y.props = s.props
        if (s.dnp) y.dnp = true
        out.symbols.push(y)
      } else if (p.kind === 'pwr') {
        const v = p.data as { name: string; at: Vec2; rot: number }
        const key = powerKey(v.name)
        if (!out.defs[key]) out.defs[key] = powerDef(v.name)
        out.symbols.push({ def: key, ref: '#PWR', value: v.name, footprint: '', at: S(v.at), rot: v.rot, mirror: false, unit: 1 })
      } else if (p.kind === 'label') {
        const v = p.data as { at: Vec2; text: string }
        out.labels.push({ at: S(v.at), text: v.text })
      } else out.nc.push(S(p.data as Vec2))
    }
    const wires: SchWire[] = []
    for (const w of wiresRaw) for (const [a, b] of w.segs) { const A = S(a), B = S(b); if (k2(A) !== k2(B)) wires.push({ a: A, b: B }) }
    // Netznamen der Drähte: je zusammenhängendem Drahtstück und Namen eine Beschriftung, an einem Drahtende
    const labels: SchLabel[] = []
    const groups = wireGroups(wiresRaw.map(w => w.segs.map(([a, b]) => [S(a), S(b)] as [Vec2, Vec2])))
    const done = new Set<string>()
    wiresRaw.forEach((w, i) => {
      if (!w.net || !w.segs.length) return
      const g = groups[i], k = g + '|' + w.net.toUpperCase()
      if (done.has(k)) return
      done.add(k)
      const ends = w.segs.flatMap(([a, b]) => [S(a), S(b)])
      const near = w.netAt ? S(w.netAt) : ends[0]
      const at = ends.reduce((best, p) => Math.hypot(p.x - near.x, p.y - near.y) < Math.hypot(best.x - near.x, best.y - near.y) ? p : best, ends[0])
      labels.push({ at, text: w.net })
    })
    out.wires.push(...wires); out.labels.push(...labels)
    for (const o of texts) out.notes!.push(noteOf(o.d, S(P(o.d.x, o.d.y))))
    for (const n of busNotes) out.notes!.push({ at: S(n.at), text: n.text, size: 1.27 })
    const sx0 = r2(x0 + dx - margin / 2), sx1 = r2(x1 + dx + margin / 2)
    out.sheets!.push({ name: title(page), x0: sx0, y0: r2(y0 + dy - margin / 2), x1: sx1, y1: r2(y1 + dy + margin / 2) } as SchSheet)
    offsetX = sx1 + 25.4 - margin / 2
  }
  // Drahtenden, die fast auf einem Pin enden (Rundung), genau auf den Pin legen
  snapWireEnds(out)
  for (const [ref, units] of multiRefs) if (units.size < Math.max(...[...out.symbols.filter(y => y.ref === ref).map(y => out.defs[y.def]?.units ?? 1)])) warn(`${ref}: nicht alle Teile des mehrteiligen Bauteils sind platziert.`)
  if (noPins.length) warn(`Symbole ohne Anschluss (etwa Befestigungslöcher oder Aufdrucke): ${noPins.join(', ')}.`)
  for (const [t, n] of skip) warn(`${n} × ${t} nicht übernommen.`)
  if (pages.length > 1) warn(`${pages.length} Schaltplanblätter nebeneinander gelegt (${pages.map(title).join(', ')}); gleichnamige Netze verbinden über alle Blätter.`)
  if (!out.notes!.length) delete out.notes
  if (out.sheets!.length < 2 && !pages.some(p => title(p) !== 'P1' && title(p) !== 'Blatt')) delete out.sheets
  if (bare.size) warn(noBomNote([...bare]))
  return { schematic: out, warnings, sheets: pages.length }
}

/** Zusammenhängende Drahtstücke (Enden gemeinsam oder Ende auf einem Draht) → Gruppennummer je Draht */
function wireGroups(wires: [Vec2, Vec2][][]): number[] {
  const parent = wires.map((_, i) => i)
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
  const ends = new Map<string, number>()
  wires.forEach((segs, i) => { for (const [a, b] of segs) for (const p of [a, b]) { const k = k2(p), j = ends.get(k); if (j === undefined) ends.set(k, i); else parent[find(i)] = find(j) } })
  wires.forEach((segs, i) => { for (const [a, b] of segs) for (const p of [a, b]) wires.forEach((s2, j) => { if (j !== i && find(i) !== find(j) && s2.some(([c, d]) => distToSegment(p, c, d) < 0.02)) parent[find(i)] = find(j) }) })
  return wires.map((_, i) => find(i))
}

function snapWireEnds(s: Schematic) {
  const pins: Vec2[] = []
  for (const y of s.symbols) {
    const d = s.defs[y.def]; if (!d) continue
    for (const p of d.pins) if (p.unit === 0 || p.unit === y.unit) {
      let x = y.mirror ? -p.at.x : p.at.x, yy = -p.at.y
      for (let k = ((Math.round(y.rot / 90) % 4) + 4) % 4; k > 0; k--) { const t = x; x = yy; yy = -t }
      pins.push({ x: r2(y.at.x + x), y: r2(y.at.y + yy) })
    }
  }
  const grid = new Map<string, Vec2>()
  for (const p of pins) grid.set(Math.round(p.x * 10) + ':' + Math.round(p.y * 10), p)
  const snap = (p: Vec2): Vec2 => {
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
      const q = grid.get((Math.round(p.x * 10) + dx) + ':' + (Math.round(p.y * 10) + dy))
      if (q && Math.hypot(q.x - p.x, q.y - p.y) < 0.03) return q
    }
    return p
  }
  s.wires = s.wires.map(w => ({ a: snap(w.a), b: snap(w.b) }))
  s.labels = s.labels.map(l => ({ ...l, at: snap(l.at) }))
}

export type { SchNote }
