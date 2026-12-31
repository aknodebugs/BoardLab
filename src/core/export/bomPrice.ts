// Preise in der Stückliste: Stückpreis je Position (JLC-Staffel für die ganze Bestellmenge), Summe der Position
// (Anzahl im Projekt × Stückpreis), Summe je Platine und für die Bestellung. Die Preise kommen von außen
// (eingebaute Preistabelle, JLC-Sortiment der Bibliothek oder LCSC online) – hier wird gerechnet und entschieden,
// welche Quelle gilt und zu welcher JLC-Klasse (Basic / Preferred / Extended) ein Teil gehört.
import type { BomLine } from './jlc'
import { JLC_PRICES } from './price'
import { JLC_PART_PRICES, JLC_PRICES_BUILT } from '../design/prices.gen'
import { parseJlcSearch, type OnlinePart } from '../library/online'
import { learnCatalog } from '../parts/catalog'

/** JLC-Bestückungsklasse: Basic und Preferred (Economic) ohne Rüstgebühr, Extended mit einmaliger Rüstgebühr je Teil. */
export type JlcClass = 'basic' | 'preferred' | 'extended'

export interface PriceSource {
  /** Staffel: ab Stückzahl qty gilt price (US-Dollar je Stück); leer = kein Preis, nur die Klasse ist bekannt */
  prices: { qty: number; price: number }[]
  /** fehlt = Klasse unbekannt (JLC-Sortiment nicht geladen und Teil nicht in der Tabelle) */
  jlc?: JlcClass
  stock?: number
  /** Herkunft des Preises: eingebaute Tabelle, JLC-Sortiment der Bibliothek, JLCPCB online (Einzelabfrage) oder LCSC online */
  from?: 'tabelle' | 'sortiment' | 'jlc' | 'online'
  /** Stand der Preisdaten (JJJJ-MM-TT) */
  asOf?: string
  /** LCSC liefert zu der Nummer keinen Katalogeintrag (Tippfehler, abgekündigt): keine JLC-Klasse, keine Rüstgebühr */
  notAtLcsc?: true
}
export interface BomPriceLine extends BomLine {
  /** Stück je Platine (= Anzahl Bezeichner) */
  perBoard: number
  /** Stück für die ganze Bestellung */
  order: number
  /** Stück dieses Teils (LCSC-Nummer) in der ganzen Bestellung über alle Positionen – danach richten sich Staffel und Lager */
  codeOrder: number
  /** Stückpreis bei dieser Menge; fehlt ohne Preis */
  unit?: number
  /** ab welcher Menge dieser Stückpreis gilt */
  tier?: number
  /** Summe der Position je Platine (perBoard × unit) */
  lineBoard?: number
  /** Summe der Position für die Bestellung (order × unit) */
  lineOrder?: number
  jlc?: JlcClass
  stock?: number
  /** Lagerbestand reicht nicht für codeOrder */
  short?: boolean
  from?: PriceSource['from']
  asOf?: string
  /** LCSC kennt die Nummer nicht – so bestückt JLCPCB das Teil nicht */
  notAtLcsc?: true
}
export interface BomPrice {
  lines: BomPriceLine[]
  boards: number
  /** Bauteilkosten je Platine (nur Positionen mit Preis) */
  perBoard: number
  /** Bauteilkosten der Bestellung (Staffelpreise für die ganze Menge) */
  order: number
  /** einmalige Rüstgebühr der Bestückung für Extended-Teile (je Teil, nicht je Position) */
  extendedFee: number
  /** verschiedene Extended-Teile (LCSC-Nummern) */
  extended: number
  /** verschiedene Teile mit LCSC-Nummer, deren JLC-Klasse unbekannt ist – Rüstgebühr möglich, nicht in extendedFee */
  unknownClass: number
  /** verschiedene LCSC-Nummern ohne Katalogeintrag bei LCSC – weder Klasse noch Rüstgebühr, nicht bestückbar */
  notAtLcsc: number
  priced: number
  /** Positionen mit LCSC-Nummer, aber ohne Preis */
  unpriced: number
  /** Positionen ohne LCSC-Nummer */
  noCode: number
  /** Teile (LCSC-Nummern) mit zu wenig Lagerbestand für die ganze Bestellung */
  short: number
}

/** Stückpreis aus der Staffel: die höchste Stufe, deren Mindestmenge erreicht ist (darunter die kleinste). */
export function tierPrice(prices: { qty: number; price: number }[], qty: number): { unit: number; tier: number } | undefined {
  const ps = prices.filter(p => p.price > 0).sort((a, b) => a.qty - b.qty)
  if (!ps.length) return undefined
  let best = ps[0]
  for (const p of ps) if (qty >= p.qty) best = p
  return { unit: best.price, tier: best.qty }
}

const r4 = (v: number) => Math.round(v * 10000) / 10000

export function priceBom(lines: BomLine[], boards: number, lookup: (code: string) => PriceSource | undefined): BomPrice {
  const n = Math.max(1, Math.round(boards))
  // Staffel, Lagerbestand und Rüstgebühr gelten je Teil (LCSC-Nummer), nicht je Position: dieselbe Nummer kann auf
  // mehreren Positionen stehen (‚100n' und ‚100nF', Footprint-Varianten nach einem Import).
  const want = new Map<string, number>()
  for (const l of lines) if (l.lcsc) want.set(l.lcsc, (want.get(l.lcsc) ?? 0) + l.refs.length * n)
  const parts = new Map<string, { src?: PriceSource; t?: { unit: number; tier: number }; short: boolean }>()
  let extended = 0, unknownClass = 0, notAtLcsc = 0, short = 0
  for (const [code, qty] of want) {
    const src = lookup(code)
    const t = src ? tierPrice(src.prices, qty) : undefined
    const isShort = src?.stock !== undefined && src.stock < qty
    if (src?.notAtLcsc) notAtLcsc++
    else if (src?.jlc === 'extended') extended++
    else if (!src?.jlc) unknownClass++
    if (isShort) short++
    parts.set(code, { src, t, short: isShort })
  }
  let perBoard = 0, order = 0, priced = 0, unpriced = 0, noCode = 0
  const out = lines.map((l): BomPriceLine => {
    const per = l.refs.length, total = per * n
    if (!l.lcsc) { noCode++; return { ...l, perBoard: per, order: total, codeOrder: total } }
    const { src, t, short: isShort } = parts.get(l.lcsc)!
    const base: BomPriceLine = {
      ...l, perBoard: per, order: total, codeOrder: want.get(l.lcsc)!,
      ...(src?.jlc ? { jlc: src.jlc } : {}), ...(src?.stock !== undefined ? { stock: src.stock } : {}), ...(isShort ? { short: true } : {}),
      ...(src?.from ? { from: src.from } : {}), ...(src?.asOf ? { asOf: src.asOf } : {}), ...(src?.notAtLcsc ? { notAtLcsc: true as const } : {})
    }
    if (!t) { unpriced++; return base }
    priced++
    const lineBoard = r4(per * t.unit), lineOrder = r4(total * t.unit)
    perBoard += lineBoard; order += lineOrder
    return { ...base, unit: t.unit, tier: t.tier, lineBoard, lineOrder }
  })
  return { lines: out, boards: n, perBoard: r4(perBoard), order: r4(order), extendedFee: extended * JLC_PRICES.extendedFee, extended, unknownClass, notAtLcsc, priced, unpriced, noCode, short }
}

// ---------------------------------------------------------------- Preisquellen

type TableEntry = { basic: boolean; preferred?: boolean; tiers: [number, number][] }

/**
 * Preis aus der eingebauten Tabelle (prices.gen.ts, Bausteine des Entwurfs). Die Klasse steht in der Tabelle:
 * basic = Grundsortiment, preferred = Preferred Extended (beide ohne Rüstgebühr bei Economic-Bestückung),
 * weder noch = Extended. basic: false allein heißt also nicht Extended, wenn preferred gesetzt ist.
 */
export function tablePrice(code: string, table: Record<string, TableEntry> = JLC_PART_PRICES, built = JLC_PRICES_BUILT): PriceSource | undefined {
  const t = table[code]
  if (!t) return undefined
  return { prices: t.tiers.map(([qty, price]) => ({ qty, price })), jlc: t.basic ? 'basic' : t.preferred ? 'preferred' : 'extended', from: 'tabelle', asOf: built }
}

/** JLC-Sortiment der Bibliothek: alle Basic- und Preferred-Teile mit JLC-Staffel und Lagerbestand. */
export interface Sortiment {
  map: Map<string, PriceSource>
  /** Zeitpunkt des Abrufs bei JLCPCB (ISO), soweit die Datei ihn trägt */
  built?: string
  /** die Teile selbst mit Beschreibung, Gehäuse und Hersteller (für den JLC-Optimierer) */
  parts?: OnlinePart[]
}

/** Antwort von /ext/jlc/stock bzw. Inhalt von online/jlc-sortiment.json → Preisquellen je LCSC-Nummer. */
export function sortimentPrices(j: unknown): Sortiment {
  const b = j && typeof j === 'object' ? (j as { built?: unknown }).built : undefined
  const built = typeof b === 'string' && b ? b : undefined
  const asOf = built?.slice(0, 10)
  const map = new Map<string, PriceSource>()
  const parts = parseJlcSearch(j).hits
  for (const h of parts) map.set(h.code, { prices: h.prices, ...(h.jlc ? { jlc: h.jlc } : {}), stock: h.stock, from: 'sortiment', ...(asOf ? { asOf } : {}) })
  return { map, ...(built ? { built } : {}), parts }
}

/** Name des Fenster-Ereignisses, mit dem eine Ansicht meldet, dass sie das Sortiment neu geholt hat (?refresh=1). */
export const SORTIMENT_EVENT = 'boardlab:jlc-sortiment'
/** Meldet offenen Ansichten (Stückliste), dass das Sortiment neu geholt wurde; im Renderer ist target = window. */
export function announceSortiment(target: EventTarget): void {
  target.dispatchEvent(new Event(SORTIMENT_EVENT))
}
/** Hört auf announceSortiment; liefert die Abmeldung. */
export function onSortiment(target: EventTarget, listener: () => void): () => void {
  target.addEventListener(SORTIMENT_EVENT, listener)
  return () => target.removeEventListener(SORTIMENT_EVENT, listener)
}

/**
 * Lädt das Sortiment bei jedem Aufruf von load() neu (höchstens ein Abruf zur Zeit) und merkt sich den letzten Stand
 * für die sofortige Anzeige. So kommt eine Aktualisierung (wöchentlich oder „Jetzt aktualisieren" im Reiter LCSC)
 * beim nächsten Öffnen der Stückliste an. Bleibt der Stand gleich, liefert load() dasselbe Objekt wie vorher.
 * load(true) nach einer gemeldeten Aktualisierung: ein schon laufender Abruf kann den alten Stand bringen, daher danach
 * noch einmal holen.
 */
export function sortimentLoader(fetch: () => Promise<unknown>): { last(): Sortiment | undefined; load(again?: boolean): Promise<Sortiment> } {
  let last: Sortiment | undefined, running: Promise<Sortiment> | undefined
  const load = (again = false): Promise<Sortiment> => {
    if (running && again) return running.catch(() => undefined).then(() => load())
    return running ??= fetch().then(j => {
      const s = sortimentPrices(j)
      if (!last || !s.built || s.built !== last.built || s.map.size !== last.map.size) last = s
      return last
    }).finally(() => { running = undefined })
  }
  return { last: () => last, load }
}

/** LCSC-Katalogdaten → Preisquelle; undefined, wenn LCSC keinen brauchbaren Preis nennt (kein Teil, leere Staffel). */
export function onlinePrice(part: OnlinePart | null | undefined): PriceSource | undefined {
  if (!part || !tierPrice(part.prices, 1)) return undefined
  return { prices: part.prices, stock: part.stock, ...(part.jlc ? { jlc: part.jlc } : {}), from: 'online', ...(part.asOf ? { asOf: part.asOf } : {}) }
}

/** Was die Stückliste aus den LCSC-Abfragen weiß (bleibt für die offene Ansicht erhalten). */
export interface LcscAnswers {
  /** Teile mit brauchbarer LCSC-Staffel */
  online: Map<string, PriceSource>
  /** LCSC hat geantwortet, nennt aber keinen Preis (leere Staffel oder gar kein Katalogeintrag) – nicht erneut abfragen */
  noData: Set<string>
  /** davon: LCSC liefert keinen Katalogeintrag – Tippfehler, nie vergeben oder entfernt; nicht bestückbar */
  notAtLcsc: Set<string>
}

/**
 * Trägt die Antwort zu einer Nummer ein: Teil mit Preis → Preisquelle; Teil ohne Preis → noData; kein Teil (LCSC kennt
 * die Nummer nicht, auch wenn EasyEDA sie kennt) → noData und notAtLcsc. Eine gescheiterte Abfrage (Netz) trägt nichts
 * ein – die Nummer bleibt offen und lässt sich erneut abfragen.
 */
export function noteLcscAnswer(a: LcscAnswers, code: string, part: OnlinePart | null | undefined): void {
  const src = onlinePrice(part)
  if (src) { a.online.set(code, src); a.noData.delete(code); a.notAtLcsc.delete(code); return }
  a.online.delete(code)
  a.noData.add(code)
  if (part) a.notAtLcsc.delete(code)
  else a.notAtLcsc.add(code)
}

/** Positionen ohne Preis nach dem Grund, je LCSC-Nummer einmal. */
export interface PriceGaps {
  /** noch nicht online gefragt oder ohne Antwort geblieben */
  ask: string[]
  /** LCSC hat geantwortet, nennt aber keinen Preis */
  lcscEmpty: string[]
  /** LCSC kennt die Nummer nicht (Kennzeichen notAtLcsc an der Position) */
  lcscUnknown: string[]
}

/**
 * Teilt die LCSC-Nummern ohne Preis auf die Hinweise der Stückliste auf – jede Nummer in genau einer Liste. Maßgeblich
 * ist, was die Preisberechnung den Positionen mitgegeben hat, nicht die Abfragemengen allein: Steht eine Nummer in
 * notAtLcsc, gewinnt aber eine andere Quelle (Sortiment ohne Preis), trägt die Position kein notAtLcsc-Kennzeichen und
 * die Nummer gehört zu „ohne Preisangabe", nicht zu „unbekannt" – und fällt nicht zwischen die Listen.
 */
export function priceGaps(p: BomPrice, noData: ReadonlySet<string>): PriceGaps {
  const unpriced = [...new Set(p.lines.filter(l => l.lcsc && l.unit === undefined).map(l => l.lcsc))]
  const unknown = new Set(p.lines.filter(l => l.lcsc && l.notAtLcsc).map(l => l.lcsc))
  return {
    ask: unpriced.filter(c => !unknown.has(c) && !noData.has(c)),
    lcscEmpty: unpriced.filter(c => !unknown.has(c) && noData.has(c)),
    lcscUnknown: unpriced.filter(c => unknown.has(c))
  }
}

export interface PriceData {
  /** JLC-Sortiment der Bibliothek; null = (noch) nicht geladen */
  sortiment: Sortiment | null
  /** Antworten von JLCPCB online zu einzelnen Nummern (/ext/jlc/parts): JLC-Staffel, Lager und aktuelle Klasse */
  jlc?: Map<string, PriceSource>
  /** JLC-Klasse aus dem Import (EasyEDA 'JLCPCB Part Class') – gilt nur, wenn weder Sortiment noch JLCPCB online sie nennen */
  partClass?: (code: string) => JlcClass | undefined
  /** Antworten von LCSC online (Händlerstaffel, keine JLC-Klasse) */
  online?: Map<string, PriceSource>
  /** eingebaute Tabelle (Standard: prices.gen.ts) und ihr Stand */
  table?: (code: string) => PriceSource | undefined
  tableBuilt?: string
  /** Nummern, zu denen LCSC geantwortet hat, aber keinen Katalogeintrag liefert (Tippfehler, abgekündigt) */
  notAtLcsc?: ReadonlySet<string>
}

/**
 * Preis und JLC-Klasse eines Teils. Reihenfolge: JLC-Sortiment (aktuelle JLC-Staffel, Lager, Klasse) vor der
 * eingebauten Tabelle vor JLCPCB online vor LCSC online – ein LCSC-Händlerpreis ersetzt nie einen JLC-Preis. Nennt das
 * Sortiment für ein Teil keinen Preis, gilt der Preis aus Tabelle bzw. online, Klasse und Lager aber bleiben die des
 * Sortiments. Die Klasse: Sortiment, sonst die Antwort von JLCPCB online (aktuell, je Teil). Ist das Sortiment geladen,
 * ist jedes Teil, das dort fehlt, bei JLCPCB weder Basic noch Preferred, also Extended (einmalige Rüstgebühr) – auch
 * ohne Preis. Ohne Sortiment gilt die Klasse der Tabelle bzw. aus dem Import ('JLCPCB Part Class'), sonst bleibt sie
 * unbekannt. Kennt LCSC die Nummer gar nicht, ist das Teil so nicht bestückbar: keine Klasse, keine Rüstgebühr, sondern notAtLcsc.
 */
export function bomPriceSource(code: string, d: PriceData): PriceSource | undefined {
  // Ein leeres Sortiment (kaputte oder fremde Datei) sagt nichts über die Klasse – sonst wäre alles Extended
  const s = d.sortiment?.map.size ? d.sortiment : null
  const hit = s?.map.get(code)
  if (hit && tierPrice(hit.prices, 1)) return hit
  const t = (d.table ?? tablePrice)(code)
  const j = d.jlc?.get(code)
  const o = d.online?.get(code)
  const priced = (x: PriceSource | undefined) => !!x && !!tierPrice(x.prices, 1)
  if (hit) {
    // Im Sortiment, aber ohne brauchbare JLC-Staffel: Preis aus der Tabelle bzw. online; Klasse und Lager
    // bleiben die des Sortiments (JLCPCB bestückt aus dem eigenen Lager). Ohne andere Quelle: ohne Preis, mit Klasse.
    const p = [t, j, o].find(priced)
    return p ? { ...p, ...(hit.jlc ? { jlc: hit.jlc } : {}), ...(hit.stock !== undefined ? { stock: hit.stock } : {}) } : hit
  }
  if (t) {
    // Ein Sortiment, das neuer ist als die Tabelle und das Teil nicht mehr führt: zurückgestuft auf Extended –
    // es sei denn, JLCPCB online nennt die Klasse eben jetzt
    const newer = !!s?.built && s.built.slice(0, 10) > (d.tableBuilt ?? t.asOf ?? JLC_PRICES_BUILT)
    return j?.jlc ? { ...t, jlc: j.jlc } : newer ? { ...t, jlc: 'extended' } : t
  }
  // Klasse ohne Sortiment-Eintrag: JLCPCB online, sonst Extended bei geladenem Sortiment, sonst Import bzw. LCSC
  const imp = d.partClass?.(code)
  const jlc: JlcClass | undefined = j?.jlc ?? (s ? 'extended' : o?.jlc ?? imp)
  if (priced(j)) return { ...j!, ...(jlc ? { jlc } : {}) }
  if (o) return { ...o, ...(jlc ? { jlc } : {}), ...(o.stock === undefined && j?.stock !== undefined ? { stock: j.stock } : {}) }
  // JLCPCB führt das Teil (ohne Preis): bestückbar, also nicht „unbekannt bei LCSC"
  if (j) return { prices: [], ...(jlc ? { jlc } : {}), ...(j.stock !== undefined ? { stock: j.stock } : {}), from: 'jlc' }
  // LCSC kennt die Nummer nicht: JLCPCB kann das Teil so nicht bestücken – nicht als Extended mit Rüstgebühr rechnen
  if (d.notAtLcsc?.has(code)) return { prices: [], notAtLcsc: true }
  return jlc ? { prices: [], jlc } : undefined
}

// ---------------------------------------------------------------- Abfrage online (gebündelt)

/** Höchstzahl Nummern je Anfrage an /ext/jlc/parts (Grenze des Servers). */
export const JLC_PARTS_MAX = 40
/** So viele Nummern fragt die Stückliste je Anfrage – der Server fragt JLCPCB nacheinander (rund 1 s je Nummer), so bleibt der Fortschritt sichtbar. */
export const JLC_CHUNK = 10

/** Klassen aus dem Import je LCSC-Nummer (für PriceData.partClass). */
export function importClasses(lines: BomLine[]): (code: string) => JlcClass | undefined {
  const m = new Map<string, JlcClass>()
  for (const l of lines) if (l.lcsc && l.jlcClass && !m.has(l.lcsc)) m.set(l.lcsc, l.jlcClass)
  return code => m.get(code)
}

/** Alles, was die Stückliste online erfahren hat; bleibt über das Schließen der Ansicht hinaus erhalten. */
export interface OnlineAnswers extends LcscAnswers {
  /** JLCPCB online: Teile, die JLCPCB führt (mit Staffel, sofern genannt) */
  jlc: Map<string, PriceSource>
  /** bei JLCPCB schon gefragt (mit oder ohne Treffer) – nicht noch einmal */
  jlcAsked: Set<string>
  /** Abfrage ohne verwertbare Antwort (Netz, Server) – bleibt offen, „erneut abfragen" */
  failed: Set<string>
  /** Teiledaten (Beschreibung, Gehäuse, Hersteller) aus den Antworten – JLCPCB vor LCSC; für den JLC-Optimierer */
  info: Map<string, OnlinePart>
}
export const emptyAnswers = (): OnlineAnswers => ({ jlc: new Map(), jlcAsked: new Set(), online: new Map(), noData: new Set(), notAtLcsc: new Set(), failed: new Set(), info: new Map() })

/** Zugriff nach außen: JLCPCB gebündelt (Antwort wie /ext/jlc/parts), LCSC je Nummer (wie lcscPart; null = kein Katalogeintrag). */
export interface PriceIo {
  jlc(codes: string[]): Promise<unknown>
  lcsc(code: string): Promise<OnlinePart | null>
}

/**
 * Fragt die Preise der Nummern online ab: zuerst JLCPCB gebündelt (JLC_CHUNK Nummern je Anfrage, der Server
 * fragt nacheinander und speichert zwischen), dann LCSC einzeln nur für das, was JLCPCB nicht mit Preis kennt. Führt
 * JLCPCB ein Teil, gilt es nie als „unbekannt bei LCSC" – auch wenn der LCSC-Katalog die Nummer nicht liefert.
 * Ändert a und gibt es zurück; onStep meldet den Fortschritt (für die Anzeige).
 */
export async function fetchOnlinePrices(codes: string[], a: OnlineAnswers, io: PriceIo, onStep?: (text: string) => void): Promise<OnlineAnswers> {
  const todo = [...new Set(codes)]
  for (const c of todo) a.failed.delete(c)
  const askJlc = todo.filter(c => !a.jlcAsked.has(c))
  for (let i = 0; i < askJlc.length; i += JLC_CHUNK) {
    const chunk = askJlc.slice(i, i + JLC_CHUNK)
    onStep?.(`Frage JLCPCB ab … ${Math.min(i + chunk.length, askJlc.length)} / ${askJlc.length}`)
    let r: unknown
    try { r = await io.jlc(chunk) } catch { for (const c of chunk) a.failed.add(c); continue }
    const hits = new Map(parseJlcSearch(r).hits.map(h => [h.code, h]))
    learnCatalog([...hits.values()])
    const stale = (r as { stale?: Record<string, string> }).stale ?? {}
    const failed = new Set(Array.isArray((r as { failed?: unknown }).failed) ? (r as { failed: string[] }).failed : [])
    for (const c of chunk) {
      if (failed.has(c)) { a.failed.add(c); continue }
      a.jlcAsked.add(c)
      const h = hits.get(c)
      if (h) { a.jlc.set(c, { prices: h.prices.filter(p => p.price > 0), ...(h.jlc ? { jlc: h.jlc } : {}), stock: h.stock, from: 'jlc', ...(typeof stale[c] === 'string' ? { asOf: stale[c] } : {}) }); a.info.set(c, typeof stale[c] === 'string' ? { ...h, asOf: stale[c] } : h) }
    }
  }
  const askLcsc = todo.filter(c => !a.failed.has(c) && !tierPrice(a.jlc.get(c)?.prices ?? [], 1) && !a.online.has(c) && !a.noData.has(c))
  for (let i = 0; i < askLcsc.length; i++) {
    const c = askLcsc[i]
    onStep?.(`Frage LCSC ab … ${i + 1} / ${askLcsc.length}`)
    try {
      const part = await io.lcsc(c)
      noteLcscAnswer(a, c, part)
      if (part && !a.info.has(c)) a.info.set(c, part)
      if (!part && a.jlc.has(c)) a.notAtLcsc.delete(c)
    } catch { a.failed.add(c) }
  }
  return a
}

/** Nummern, die online zu fragen sind: ohne Preis, noch nicht beantwortet und nicht gescheitert (das wiederholt nur ein Klick). */
export function codesToAsk(p: BomPrice, a: OnlineAnswers, retry = false): string[] {
  return [...new Set(p.lines.filter(l => l.lcsc && l.unit === undefined).map(l => l.lcsc))]
    .filter(c => (retry || !a.failed.has(c)) && !a.notAtLcsc.has(c) && !a.noData.has(c))
}

/** Warum eine Position keinen Preis hat – je Position für die Anzeige; '' = hat einen Preis. */
export function gapReason(l: BomPriceLine, a: OnlineAnswers, busy: boolean, off = false): string {
  if (l.unit !== undefined) return ''
  if (!l.lcsc) return 'keine LCSC-Nummer'
  if (l.notAtLcsc) return 'Nummer bei LCSC und JLCPCB unbekannt'
  if (off && !a.noData.has(l.lcsc)) return 'Online-Abfragen sind ausgeschaltet'
  if (a.failed.has(l.lcsc)) return 'Abfrage ohne Antwort – Verbindung prüfen'
  if (a.noData.has(l.lcsc)) return a.jlc.has(l.lcsc) ? 'JLCPCB und LCSC nennen keinen Preis' : 'LCSC nennt keinen Preis, JLCPCB führt das Teil nicht'
  return busy ? 'wird abgefragt …' : 'noch nicht abgefragt'
}
