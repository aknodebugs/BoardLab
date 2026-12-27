// Online-Bauteilquellen: Antworten von JLCPCB (Suche), LCSC (Katalogdaten), EasyEDA (Footprint, Pins, 3D-Modell)
// und DigiKey (Suche) in ein gemeinsames Format bringen. UI-frei; das Abrufen selbst macht src/net/ext.ts.
import type { Board, Footprint, Graphic, Model3D, Shape } from '../model'
import { FIT, fitPads } from './padFit'
import { transferModel } from './modelChain'
import { add, keyhole, rotate, sideView } from '../geom'
import type { LibFootprint } from './kicadLib'
import { addPartVias, blankFootprint, isTht, type PartVia } from '../easyeda/parts'
import { areasOf, N, ptsOf, S, size, stdArc, stdHole, stdNode, stdPad, stdText, toMm, type StdModel } from '../easyeda/stdShapes'

export { svgArcMid } from '../easyeda/stdShapes'

export interface OnlinePart {
  source: 'lcsc' | 'digikey'
  code: string            // LCSC-Nummer (C…) bzw. DigiKey-Bestellnummer
  mpn: string; manufacturer: string; descr: string; pkg: string; category: string
  /** Obergruppe im Katalog (z. B. „Resistors"), soweit bekannt. */
  group?: string
  stock: number
  /** Tag des Stands, wenn die Quelle nicht geantwortet hat und eine ältere Antwort gilt */
  asOf?: string
  price: number           // Stückpreis der kleinsten Staffel
  currency: string
  prices: { qty: number; price: number }[]
  /** JLCPCB-Bestückung: „Basic" ohne Rüstkosten, „Extended" mit. */
  jlc?: 'basic' | 'preferred' | 'extended'
  datasheet: string; image: string; url: string
  params: { name: string; value: string }[]
}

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

export type EeModel = StdModel
export interface EePin { num: string; name: string }
export interface EasyedaPart { lf: LibFootprint | null; model: EeModel | null; pins: EePin[]; pkgName: string; notes: string[] }

const LAYER: Record<string, string> = { '1': 'F.Cu', '2': 'B.Cu', '3': 'F.SilkS', '4': 'B.SilkS', '5': 'F.Paste', '6': 'B.Paste', '7': 'F.Mask', '8': 'B.Mask', '12': 'Dwgs.User', '13': 'F.Fab', '14': 'B.Fab', '15': 'Dwgs.User', '99': 'F.Fab', '101': 'F.Fab' }
/** Lötstopp-Aufweitung, die EasyEDA jedem Pad ohne eigene Angabe einträgt (0,2 × 10 mil) */
const MASK_STD = 0.0508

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
  // Zeichenelemente wie in einer Platinendatei, bezogen auf den Ursprung des Bauteils
  const P = toMm(N(head.x), N(head.y)), graphics: Graphic[] = [], vias: PartVia[] = []
  const footprint: Footprint = { ...blankFootprint('REF**', `EasyEDA:${pkgName}`), value: S(res.title), graphics, localGraphics: graphics }
  const put = (id: string, shape: Shape) => { const layer = LAYER[id]; if (layer) graphics.push({ layer, shape }) }
  let model: EeModel | null = null, bad = 0, slots = 0, skipped = 0, bans = 0
  const note = { badShape: () => { bad++ }, oddSlot: () => { slots++ } }
  for (const s of shapes) {
    const f = s.split('~'), k = f[0]
    if (k === 'PAD') {
      const p = stdPad(f, P, 0, note); if (!p) continue
      if (p.maskGrow !== undefined && Math.abs(p.maskGrow - MASK_STD) < 1e-3) delete p.maskGrow // die übliche: Dann gilt die Vorgabe der Platine
      footprint.pads.push(p)
    } else if (k === 'HOLE') footprint.pads.push(stdHole(f, P))
    else if (k === 'VIA') vias.push({ at: P(f[1], f[2]), d: size(f[3]), drill: size(2 * N(f[5])) })
    else if (k === 'TRACK') { const q = ptsOf(f[4], P); for (let i = 0; i + 1 < q.length; i++) put(f[2], { t: 'line', a: q[i], b: q[i + 1], w: size(f[1]) }) }
    else if (k === 'CIRCLE') put(f[5], { t: 'circle', c: P(f[1], f[2]), r: size(f[3]), w: size(f[4]), fill: false })
    else if (k === 'RECT') {
      const a = P(f[1], f[2]), w = size(f[3]), h = size(f[4]), fill = !/^none$/i.test(f[9] ?? '')
      put(f[5], { t: 'poly', pts: [a, { x: a.x + w, y: a.y }, { x: a.x + w, y: a.y + h }, { x: a.x, y: a.y + h }], w: fill ? size(f[8]) : Math.max(size(f[8]), 0.05), fill })
    } else if (k === 'ARC') {
      const a = stdArc(f[4], P), w = size(f[1])
      if (!a) skipped++
      else if (Array.isArray(a)) for (let i = 0; i + 1 < a.length; i++) put(f[2], { t: 'line', a: a[i], b: a[i + 1], w })
      else put(f[2], { t: 'arc', ...a, w })
    } else if (k === 'SOLIDREGION') {
      // 99 = Bauteilkörper: als Umriss übernehmen (daran erkennt BoardLab die Bauform); Anschlussflächen (100) auslassen
      const cut = f[4] === 'cutout'
      if (f[1] === '100' || (cut && !/^(1|2|11)$/.test(f[1]))) continue
      if (cut) bans++
      else for (const a of areasOf(f[3], P)) {
        if (f[4] === 'npth' || f[1] === '10') graphics.push({ layer: 'Edge.Cuts', shape: { t: 'poly', pts: a.outer, w: 0.05, fill: false } })
        else if (f[1] === '99') put('99', { t: 'poly', pts: a.outer, w: 0.1, fill: false })
        else put(f[1], { t: 'poly', pts: keyhole(a.outer, a.holes), w: 0, fill: true })
      }
    } else if (k === 'SVGNODE') {
      const n = stdNode(s, P)
      if (n?.model) model = n.model
      else for (const a of n?.areas ?? []) put(n!.layer, { t: 'poly', pts: keyhole(a.outer, a.holes), w: 0, fill: true })
    } else if (k === 'TEXT') { const t = f[1] === 'L' && LAYER[f[7]] ? stdText(f, LAYER[f[7]], P) : null; if (t) footprint.texts.push(t) } // Bezeichner und Wert setzt BoardLab selbst
    else skipped++
  }
  const lost = addPartVias(footprint, vias, ['F.Cu', 'B.Cu'])
  if (bad) notes.push(`${bad} Pad(s) mit freier Form haben bei EasyEDA keinen gespeicherten Umriss und sind als Rechteck ihrer Größe übernommen.`)
  if (slots) notes.push(`${slots} Langloch/Langlöcher stehen schräg zum Pad und sind auf 0° oder 90° gerundet.`)
  if (bans) notes.push(`${bans} Sperrbereich(e) für Kupferflächen am Bauteil sind nicht übernommen – bei Bedarf auf der Platine anlegen.`)
  if (lost.length) notes.push(`${lost.length} Via(s) außerhalb der Pads sind nicht übernommen.`)
  if (skipped) notes.push(`${skipped} Zeichenelement(e) des Footprints wurden nicht übernommen.`)
  if (!footprint.pads.length) return { lf: null, model, pins, pkgName, notes: [...notes, 'Der Footprint enthält keine Pads.'] }
  if (model) footprint.models = [{ path: 'easyeda:' + model.uuid, offset: [model.center.x, -model.center.y, model.z], scale: [1, 1, 1], rotate: model.rot }]
  footprint.tht = isTht(footprint.pads)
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
    out.push({ key: easyedaKey(m), name: m.path, at: add(rotate(sideView(f, { x: m.offset[0], y: -m.offset[1] }), f.rot), f.at), rot: f.rot, rx: 0, ry: 0, rz: 0, dz: m.offset[2], side: f.side, ref: f.ref })
  }
  return out
}

/**
 * Echtes EasyEDA-Modell für ein eingelesenes Bauteil (z. B. aus EasyEDA Pro, dessen Modellkennungen der Modellserver nicht kennt):
 * Modell und Lage stammen aus dem Bibliotheks-Footprint zur LCSC-Nummer. Der muss dieselben Pads tragen (Passprüfung padFit.ts,
 * notfalls um 90°-Schritte gedreht); seine Lage wird über die Pads auf das Bauteil übertragen. Passt nichts, gibt es kein Modell
 * (lieber erzeugter Körper als schief).
 */
export function matchEasyedaModel(f: Footprint, std: Footprint): Footprint['models'][number] | null {
  const m = std.models[0]
  if (!m || !isEasyedaModel(m.path)) return null
  // Das Teil steht über die LCSC-Nummer fest; die Pads bestimmen nur Lage und Drehung (die Bauform im Projekt darf leicht
  // abweichen, etwa ältere Fassung mit 0,2 mm längeren Eckpads) – keines weiter als FIT.max daneben.
  const fit = fitPads(f.side === 'bottom' ? f.pads.map(p => ({ ...p, local: sideView(f, p.local) })) : f.pads, std.pads, FIT.shareKnown)
  return fit ? transferModel(m, fit) : null
}
