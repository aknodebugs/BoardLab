// Online-Bauteilquellen: Antworten von JLCPCB (Suche), LCSC (Katalogdaten), EasyEDA (Footprint, Pins, 3D-Modell)
// und DigiKey (Suche) in ein gemeinsames Format bringen. UI-frei; das Abrufen selbst macht src/net/ext.ts.
import type { Board, Footprint, Graphic, Model3D, Pad, Vec2 } from '../model'
import { add, rotate } from '../geom'
import type { LibFootprint } from './kicadLib'

export interface OnlinePart {
  source: 'lcsc' | 'digikey'
  code: string            // LCSC-Nummer (C…) bzw. DigiKey-Bestellnummer
  mpn: string; manufacturer: string; descr: string; pkg: string; category: string
  /** Obergruppe im Katalog (z. B. „Resistors"), soweit bekannt. */
  group?: string
  stock: number
  price: number           // Stückpreis der kleinsten Staffel
  currency: string
  prices: { qty: number; price: number }[]
  /** JLCPCB-Bestückung: „Basic" ohne Rüstkosten, „Extended" mit. */
  jlc?: 'basic' | 'preferred' | 'extended'
  datasheet: string; image: string; url: string
  params: { name: string; value: string }[]
}

const S = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
const N = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
type Rec = Record<string, unknown>
const R = (v: unknown): Rec => v && typeof v === 'object' ? v as Rec : {}
const A = (v: unknown): unknown[] => Array.isArray(v) ? v : []

/** Trefferliste der JLCPCB-Teilesuche. */
export function parseJlcSearch(j: unknown): { hits: OnlinePart[]; total: number } {
  const info = R(R(R(j).data).componentPageInfo)
  const hits = A(info.list).map((x): OnlinePart => {
    const i = R(x), prices = A(i.componentPrices).map(p => ({ qty: N(R(p).startNumber), price: N(R(p).productPrice) }))
    return {
      source: 'lcsc', code: S(i.componentCode), mpn: S(i.componentModelEn), manufacturer: S(i.componentBrandEn), descr: S(i.describe) || S(i.erpComponentName), pkg: S(i.componentSpecificationEn),
      category: S(i.componentTypeEn), group: S(i.secondSortName) || S(i.firstSortName), stock: N(i.stockCount), price: prices[0]?.price ?? 0, currency: '$', prices,
      jlc: i.componentLibraryType === 'base' ? 'basic' : i.preferredComponentFlag === true ? 'preferred' : 'extended',
      datasheet: S(i.dataManualUrl), image: S(i.minImage) || S(i.componentImageUrl), url: S(i.lcscGoodsUrl), params: []
    }
  }).filter(h => /^C\d+$/.test(h.code))
  return { hits, total: N(info.total) }
}

/** Katalogdaten eines Bauteils von LCSC (Parameter, Preisstaffel, Datenblatt). */
export function parseLcscPart(d: unknown): OnlinePart | null {
  const i = R(d)
  if (!S(i.productCode)) return null
  const prices = A(i.productPriceList).map(p => ({ qty: N(R(p).ladder), price: N(R(p).usdPrice) || N(R(p).currencyPrice) }))
  return {
    source: 'lcsc', code: S(i.productCode), mpn: S(i.productModel), manufacturer: S(i.brandNameEn), descr: S(i.productIntroEn) || S(i.productNameEn) || S(i.productDescEn), pkg: S(i.encapStandard),
    category: S(i.catalogName), stock: N(i.stockNumber), price: prices[0]?.price ?? 0, currency: '$', prices,
    datasheet: S(i.pdfUrl), image: S(A(i.productImages)[0]), url: `https://www.lcsc.com/product-detail/${S(i.productCode)}.html`,
    params: A(i.paramVOList).map(p => ({ name: S(R(p).paramNameEn), value: S(R(p).paramValueEn) })).filter(p => p.name && p.value && p.value !== '-')
  }
}

/** Trefferliste der DigiKey-Produktsuche (API v4). */
export function parseDigikeySearch(j: unknown): { hits: OnlinePart[]; total: number } {
  const hits = A(R(j).Products).map((x): OnlinePart => {
    const i = R(x), v = R(A(i.ProductVariations)[0]), d = R(i.Description)
    const prices = A(v.StandardPricing).map(p => ({ qty: N(R(p).BreakQuantity), price: N(R(p).UnitPrice) }))
    const params = A(i.Parameters).map(p => ({ name: S(R(p).ParameterText), value: S(R(p).ValueText) })).filter(p => p.name && p.value && p.value !== '-')
    return {
      source: 'digikey', code: S(v.DigiKeyProductNumber) || S(i.ManufacturerProductNumber), mpn: S(i.ManufacturerProductNumber), manufacturer: S(R(i.Manufacturer).Name),
      descr: S(d.DetailedDescription) || S(d.ProductDescription), pkg: params.find(p => /geh.use|package \/ case|supplier device package/i.test(p.name))?.value ?? '', category: S(R(i.Category).Name),
      stock: N(i.QuantityAvailable), price: N(i.UnitPrice) || (prices[0]?.price ?? 0), currency: '€', prices,
      datasheet: S(i.DatasheetUrl).replace(/^\/\//, 'https://'), image: S(i.PhotoUrl).replace(/^\/\//, 'https://'), url: S(i.ProductUrl), params
    }
  })
  return { hits, total: N(R(j).ProductsCount) || hits.length }
}

// ---------- EasyEDA: Footprint, Pins, 3D-Modell ----------

export interface EeModel { uuid: string; title: string; rot: [number, number, number]; center: Vec2; z: number }
export interface EePin { num: string; name: string }
export interface EasyedaPart { lf: LibFootprint | null; model: EeModel | null; pins: EePin[]; pkgName: string; notes: string[] }

const U = 0.254 // EasyEDA rechnet in 10 mil
const LAYER: Record<string, string> = { '1': 'F.Cu', '2': 'B.Cu', '3': 'F.SilkS', '4': 'B.SilkS', '5': 'F.Paste', '6': 'B.Paste', '7': 'F.Mask', '8': 'B.Mask', '12': 'Dwgs.User', '13': 'F.Fab', '14': 'B.Fab', '15': 'Dwgs.User', '99': 'F.Fab' }

/** Endpunkt-Darstellung eines SVG-Bogens → Punkt in der Bogenmitte (für die Dreipunkt-Darstellung des Board-Modells). */
export function svgArcMid(a: Vec2, b: Vec2, rx: number, ry: number, large: boolean, sweep: boolean): Vec2 {
  // Kreisbögen genügen: EasyEDA-Footprints verwenden rx = ry
  const r = Math.max(Math.abs(rx), Math.abs(ry), Math.hypot(b.x - a.x, b.y - a.y) / 2)
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(b.x - a.x, b.y - a.y)
  if (d < 1e-9) return { x: a.x + r, y: a.y }
  const h = Math.sqrt(Math.max(0, r * r - d * d / 4)), ux = -(b.y - a.y) / d, uy = (b.x - a.x) / d
  const sg = large !== sweep ? 1 : -1
  const c = { x: mx + sg * h * ux, y: my + sg * h * uy }
  let a0 = Math.atan2(a.y - c.y, a.x - c.x), a1 = Math.atan2(b.y - c.y, b.x - c.x)
  if (sweep) { while (a1 < a0) a1 += 2 * Math.PI } else { while (a1 > a0) a1 -= 2 * Math.PI }
  const am = (a0 + a1) / 2
  return { x: c.x + r * Math.cos(am), y: c.y + r * Math.sin(am) }
}

/** Wandelt die EasyEDA-Antwort zu einer LCSC-Nummer in Footprint, Pinliste und Modellverweis. */
export function parseEasyeda(result: unknown): EasyedaPart {
  const res = R(result), notes: string[] = []
  // Pins aus dem Schaltsymbol
  const pins: EePin[] = []
  for (const s of A(R(res.dataStr).shape)) {
    if (typeof s !== 'string' || !s.startsWith('P~')) continue
    const seg = s.split('^^')
    const name = (seg[3] ?? '').split('~')[4] ?? '', num = (seg[4] ?? '').split('~')[4] ?? ''
    if (num) pins.push({ num, name })
  }
  const pd = R(res.packageDetail), data = R(pd.dataStr), head = R(data.head)
  const pkgName = S(pd.title)
  const shapes = A(data.shape).filter((s): s is string => typeof s === 'string')
  if (!shapes.length) return { lf: null, model: null, pins, pkgName, notes: ['EasyEDA liefert zu diesem Bauteil keinen Footprint.'] }
  const ox = N(head.x), oy = N(head.y)
  const P = (x: unknown, y: unknown): Vec2 => ({ x: (N(x) - ox) * U, y: (N(y) - oy) * U })
  const pts = (s: string): Vec2[] => { const n = s.trim().split(/[\s,]+/).map(Number); const o: Vec2[] = []; for (let i = 0; i + 1 < n.length; i += 2) o.push(P(n[i], n[i + 1])); return o }
  const pads: Pad[] = [], graphics: Graphic[] = []
  let model: EeModel | null = null, polyPads = 0, skipped = 0
  for (const s of shapes) {
    const f = s.split('~')
    if (f[0] === 'PAD') {
      const at = P(f[2], f[3]), layer = f[6], hole = N(f[9]) * 2 * U, slot = N(f[13]) * U, plated = f[15] !== 'N'
      let w = N(f[4]) * U, h = N(f[5]) * U, rot = N(f[11])
      let shape: Pad['shape'] = f[1] === 'RECT' ? 'rect' : f[1] === 'OVAL' ? 'oval' : f[1] === 'ELLIPSE' ? (Math.abs(w - h) < 1e-6 ? 'circle' : 'oval') : 'rect'
      if (f[1] === 'POLYGON') {
        // freie Form: als Rechteck um die Eckpunkte genähert
        const q = pts(f[10]); polyPads++
        if (q.length) { const xs = q.map(p => p.x), ys = q.map(p => p.y); w = Math.max(...xs) - Math.min(...xs); h = Math.max(...ys) - Math.min(...ys); rot = 0 }
      }
      let drill: Pad['drill']
      if (hole > 0) {
        if (slot > 0) { const mx = Math.max(hole, slot); drill = h - mx >= w - mx ? { d: hole, w: slot } : { d: slot, w: hole } } else drill = { d: hole }
      }
      const thru = layer === '11' || hole > 0
      const side = layer === '2' ? 'B' : 'F'
      pads.push({
        num: f[8] ?? '', type: thru ? (plated ? 'thru' : 'np_thru') : 'smd', shape, at, local: at, rot, size: { x: w, y: h }, rratio: 0.25, drill,
        layers: thru ? ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : [`${side}.Cu`, `${side}.Mask`, `${side}.Paste`], net: 0
      })
    } else if (f[0] === 'HOLE') {
      const at = P(f[1], f[2]), d = N(f[3]) * 2 * U
      pads.push({ num: '', type: 'np_thru', shape: 'circle', at, local: at, rot: 0, size: { x: d, y: d }, rratio: 0, drill: { d }, layers: ['F.Mask', 'B.Mask'], net: 0 })
    } else if (f[0] === 'TRACK') {
      const layer = LAYER[f[2]], q = pts(f[4]), w = N(f[1]) * U
      if (layer) for (let i = 0; i + 1 < q.length; i++) graphics.push({ layer, shape: { t: 'line', a: q[i], b: q[i + 1], w } })
    } else if (f[0] === 'CIRCLE') {
      const layer = LAYER[f[5]]
      if (layer) graphics.push({ layer, shape: { t: 'circle', c: P(f[1], f[2]), r: N(f[3]) * U, w: N(f[4]) * U, fill: false } })
    } else if (f[0] === 'RECT') {
      const layer = LAYER[f[5]], a = P(f[1], f[2]), w = N(f[3]) * U, h = N(f[4]) * U
      if (layer) graphics.push({ layer, shape: { t: 'poly', pts: [a, { x: a.x + w, y: a.y }, { x: a.x + w, y: a.y + h }, { x: a.x, y: a.y + h }], w: 0.1, fill: false } })
    } else if (f[0] === 'ARC') {
      const layer = LAYER[f[2]], m = /M\s*([-\d.]+)[\s,]+([-\d.]+)\s*A\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)[\s,]+([01])[\s,]+([01])[\s,]+([-\d.]+)[\s,]+([-\d.]+)/i.exec(f[4] ?? '')
      if (layer && m) { const a = P(m[1], m[2]), b = P(m[8], m[9]); graphics.push({ layer, shape: { t: 'arc', a, m: svgArcMid(a, b, N(m[3]) * U, N(m[4]) * U, m[6] === '1', m[7] === '1'), b, w: N(f[1]) * U } }) } else if (layer) skipped++
    } else if (f[0] === 'SOLIDREGION') {
      // 99 = Bauteilkörper: als Umriss übernehmen (daran erkennt BoardLab die Bauform); Anschlussflächen (100) auslassen
      if (f[1] === '99' && f[4] !== 'cutout' && /^[MLZ\s\d.,-]+$/i.test(f[3] ?? '')) { const q = pts((f[3] ?? '').replace(/[MLZ]/gi, ' ')); if (q.length > 2) graphics.push({ layer: 'F.Fab', shape: { t: 'poly', pts: q, w: 0.1, fill: false } }) }
    } else if (f[0] === 'SVGNODE') {
      try {
        const node = R(JSON.parse(s.slice(8))), a = R(node.attrs)
        if (a.c_etype === 'outline3D' && /^[0-9a-f]{32}$/i.test(S(a.uuid))) {
          const rot = S(a.c_rotation).split(',').map(Number)
          // Lage: Mitte des mitgelieferten Umrisses; nur wenn der fehlt oder entartet ist, der Ursprungswert
          const n = A(node.childNodes).map(c => S(R(R(c).attrs).points)).join(' ').trim().split(/\s+/).map(Number).filter(Number.isFinite)
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
          for (let i = 0; i + 1 < n.length; i += 2) { x0 = Math.min(x0, n[i]); x1 = Math.max(x1, n[i]); y0 = Math.min(y0, n[i + 1]); y1 = Math.max(y1, n[i + 1]) }
          const o = S(a.c_origin).split(',').map(Number)
          const good = Number.isFinite(x0) && (x1 - x0) * U > 0.2 && (y1 - y0) * U > 0.2
          model = { uuid: S(a.uuid), title: S(a.title), rot: [rot[0] || 0, rot[1] || 0, rot[2] || 0], center: good ? P((x0 + x1) / 2, (y0 + y1) / 2) : P(o[0], o[1]), z: N(a.z) * U }
        }
      } catch { /* unlesbarer Knoten */ }
    } else if (f[0] !== 'TEXT' && f[0] !== 'VIA') skipped++
  }
  if (polyPads) notes.push(`${polyPads} Pad(s) mit freier Form sind als Rechteck genähert.`)
  if (skipped) notes.push(`${skipped} Zeichenelement(e) des Footprints wurden nicht übernommen.`)
  if (!pads.length) return { lf: null, model, pins, pkgName, notes: [...notes, 'Der Footprint enthält keine Pads.'] }
  const footprint: Footprint = {
    ref: 'REF**', value: S(res.title), lib: `EasyEDA:${pkgName}`, at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, graphics, localGraphics: graphics, texts: [],
    models: model ? [{ path: 'easyeda:' + model.uuid, offset: [model.center.x, -model.center.y, model.z], scale: [1, 1, 1], rotate: model.rot }] : [],
    props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: pads.some(p => p.type === 'thru')
  }
  return { lf: { footprint, descr: pkgName, tags: '' }, model, pins, pkgName, notes }
}

/** Schlüssel eines EasyEDA-Modells samt seiner Drehung (dasselbe Modell kann verschieden gedreht eingebaut sein). */
export const easyedaKey = (m: { path: string; rotate: [number, number, number] }) => `${m.path}|${m.rotate.join(',')}`
export const isEasyedaModel = (path: string | undefined): path is string => !!path && /^easyeda:[0-9a-f]{32}$/i.test(path)

/**
 * Platzierungen der EasyEDA-Modelle. Voraussetzung: Das Netz wurde nach dem Einlesen gedreht und so verschoben,
 * dass seine Grundflächenmitte im Ursprung und seine Unterkante auf z = 0 liegt (macht der STEP-Leser).
 */
export function easyedaPlacements(board: Board, have: (key: string) => boolean, skip: Set<string>): Model3D[] {
  const out: Model3D[] = []
  for (const f of board.footprints) {
    const m = f.models[0]
    if (!f.ref || !m || !isEasyedaModel(m.path) || skip.has(f.ref) || !have(easyedaKey(m))) continue
    out.push({ key: easyedaKey(m), name: m.path, at: add(rotate({ x: m.offset[0], y: -m.offset[1] }, f.rot), f.at), rot: f.rot, rx: 0, ry: 0, rz: 0, dz: m.offset[2], side: f.side, ref: f.ref })
  }
  return out
}

/**
 * Echtes EasyEDA-Modell für ein eingelesenes Bauteil (z. B. aus EasyEDA Pro, dessen Modellkennungen der Modellserver nicht kennt):
 * Modell und Lage stammen aus dem Bibliotheks-Footprint zur LCSC-Nummer. Der muss dieselben Pads tragen – notfalls um 90°-Schritte
 * gedreht –; seine Lage wird über die Padmitte auf das Bauteil übertragen. Passt nichts, gibt es kein Modell (lieber erzeugter Körper als schief).
 */
export function matchEasyedaModel(f: Footprint, std: Footprint): Footprint['models'][number] | null {
  const m = std.models[0]
  if (!m || !isEasyedaModel(m.path)) return null
  const own = f.pads.filter(p => p.type !== 'np_thru'), lib = std.pads.filter(p => p.type !== 'np_thru')
  if (!own.length || own.length !== lib.length) return null
  const mid = (ps: Pad[]) => { const xs = ps.map(p => p.local.x), ys = ps.map(p => p.local.y); return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 } }
  const co = mid(own), cl = mid(lib)
  const rel = (ps: Pad[], c: Vec2) => ps.map(p => ({ num: p.num, x: p.local.x - c.x, y: p.local.y - c.y }))
  const a = rel(own, co), b0 = rel(lib, cl)
  for (const k of [0, 90, 180, 270]) {
    const b = b0.map(p => ({ num: p.num, ...rotate({ x: p.x, y: p.y }, k) }))
    // Pads gleicher Nummer an gleicher Stelle; ohne Nummern genügt die Lage
    const fits = a.every(p => b.some(q => (q.num === p.num || !p.num || !q.num) && Math.hypot(q.x - p.x, q.y - p.y) < 0.15))
    if (!fits) continue
    const c = rotate({ x: m.offset[0] - cl.x, y: -m.offset[1] - cl.y }, k)
    return { ...m, offset: [co.x + c.x, -(co.y + c.y), m.offset[2]], rotate: [m.rotate[0], m.rotate[1], m.rotate[2] - k] }
  }
  return null
}
