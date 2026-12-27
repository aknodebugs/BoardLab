// Preise der Stückliste: welche Quelle gilt (JLC-Sortiment vor Tabelle vor LCSC online), JLC-Klasse und Rüstgebühr,
// Staffel, Lager und Rüstgebühr je Teil statt je Position, Stand der Daten, LCSC-Antworten ohne Preis.
//   npx tsx tests/bomprice.ts [Bibliotheksordner]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { announceSortiment, bomPriceSource, codesToAsk, emptyAnswers, fetchOnlinePrices, gapReason, importClasses, JLC_CHUNK, noteLcscAnswer, onlinePrice, onSortiment, priceBom, priceGaps, SORTIMENT_EVENT, sortimentLoader, sortimentPrices, tablePrice, tierPrice, type LcscAnswers, type PriceSource, type Sortiment } from '../src/core/export/bomPrice'
import { easyedaBlocked, resetEasyedaThrottle, handleExt, partAnswer } from '../src/net/ext'
import { bomLines, jlcClassOf, lcscOf } from '../src/core/export/jlc'
import type { Board, Footprint } from '../src/core/model'
import { JLC_PART_PRICES, JLC_PRICES_BUILT } from '../src/core/design/prices.gen'
import { JLC_PRICES } from '../src/core/export/price'
import { parseJlcSearch, parseLcscPart, type OnlinePart } from '../src/core/library/online'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const FEE = JLC_PRICES.extendedFee
const line = (lcsc: string, n: number, value = 'X', footprint = 'F') => ({ value, refs: Array.from({ length: n }, (_, i) => `${value}${i + 1}`), footprint, lcsc })
type Item = { code: string; type: 'base' | 'expand'; pref?: boolean; prices: [number, number][]; stock: number }
const jlcJson = (built: string | undefined, items: Item[]) => ({
  ...(built ? { built } : {}),
  data: { componentPageInfo: { total: items.length, list: items.map(i => ({ componentCode: i.code, componentModelEn: 'M' + i.code, componentLibraryType: i.type, ...(i.pref ? { preferredComponentFlag: true } : {}), stockCount: i.stock, componentPrices: i.prices.map(([q, p]) => ({ startNumber: q, productPrice: p })) })) } }
})
const onlineSrc = (prices: [number, number][], stock = 1e6): PriceSource => ({ prices: prices.map(([qty, price]) => ({ qty, price })), stock, from: 'online' })
const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
const realFile = join(lib, 'online', 'jlc-sortiment.json')
const real: Sortiment | null = existsSync(realFile) ? sortimentPrices(JSON.parse(readFileSync(realFile, 'utf8'))) : null
const cachedPart = (code: string): OnlinePart | null => {
  const f = join(lib, 'online', 'parts', code + '.json')
  return existsSync(f) ? parseLcscPart((JSON.parse(readFileSync(f, 'utf8')) as { lcsc: unknown }).lcsc) : null
}
if (!real) console.log('  (JLC-Sortiment der Bibliothek nicht gefunden – Prüfungen mit echten Daten übersprungen)')

// Kleines Sortiment: C1 Basic, C2 Preferred (Stand 2026-12-10, neuer als die Tabelle)
const mini = sortimentPrices(jlcJson('2026-12-10T05:00:00.000Z', [
  { code: 'C1', type: 'base', prices: [[1, 0.01], [500, 0.005]], stock: 500 },
  { code: 'C2', type: 'expand', pref: true, prices: [[1, 0.2]], stock: 1e5 }
]))

// ---------- bom#1: Tabelle kennt Preferred – kein Extended, keine Rüstgebühr ----------
{
  ok(tablePrice('C19077542')?.jlc === 'preferred', `SMAJ24CA (C19077542) aus der Tabelle: ${tablePrice('C19077542')?.jlc} statt Extended`)
  ok(tablePrice('C14663')?.jlc === 'basic', 'C14663 aus der Tabelle: Basic')
  const nonBasic = Object.keys(JLC_PART_PRICES).filter(c => !JLC_PART_PRICES[c].basic)
  ok(nonBasic.length > 0 && nonBasic.every(c => tablePrice(c)?.jlc === 'preferred'), `alle ${nonBasic.length} Nicht-Basic-Einträge der Tabelle sind Preferred`)
  const t = { A: { basic: false, preferred: true, tiers: [[1, 1]] as [number, number][] }, B: { basic: false, tiers: [[1, 1]] as [number, number][] } }
  ok(tablePrice('A', t)?.jlc === 'preferred' && tablePrice('B', t)?.jlc === 'extended', 'basic: false + preferred → Preferred, weder noch → Extended')
  // nur die Tabelle (Sortiment fehlt / lädt noch): D1 = SMAJ24CA
  const b = priceBom([line('C19077542', 1, 'D'), line('C14663', 4, 'C')], 5, code => bomPriceSource(code, { sortiment: null }))
  ok(b.extended === 0 && b.extendedFee === 0 && b.lines[0].jlc === 'preferred' && b.unknownClass === 0, `nur Tabelle: SMAJ24CA ohne Rüstgebühr (extended ${b.extended}, Gebühr ${b.extendedFee})`)
  if (real) {
    const diff = Object.keys(JLC_PART_PRICES).filter(c => real.map.get(c)?.jlc !== tablePrice(c)?.jlc)
    ok(diff.length === 0, `Klasse der Tabelle stimmt für alle ${Object.keys(JLC_PART_PRICES).length} Einträge mit dem Sortiment überein${diff.length ? ': ' + diff.join(', ') : ''}`)
  }
}

// ---------- bom#0: echte Extended-Teile kosten Rüstgebühr ----------
{
  const on = new Map([['C3', onlineSrc([[1, 5.5], [10, 4.8]])]])
  const src = (code: string) => bomPriceSource(code, { sortiment: mini, online: on })
  ok(src('C1')?.jlc === 'basic' && src('C2')?.jlc === 'preferred', 'aus dem Sortiment: Basic und Preferred')
  ok(src('C3')?.jlc === 'extended' && src('C3')?.from === 'online', 'online gefunden, nicht im Sortiment: Extended')
  ok(src('C4')?.jlc === 'extended' && src('C4')!.prices.length === 0, 'weder Sortiment noch Tabelle noch online: Extended ohne Preis')
  const b = priceBom([line('C1', 2, 'R'), line('C2', 1, 'D'), line('C3', 1, 'U'), line('C4', 1, 'Q')], 5, src)
  ok(b.extended === 2 && b.extendedFee === 2 * FEE && b.unknownClass === 0, `Rüstgebühr für C3 und C4: ${b.extended} Extended, ${b.extendedFee} $`)
  ok(b.lines[2].jlc === 'extended' && b.lines[3].jlc === 'extended' && b.unpriced === 1 && b.priced === 3, 'Extended-Kennzeichen an den Positionen, auch ohne Preis')
  // ohne Sortiment: Klasse unbekannt statt stillschweigend ohne Gebühr
  const nos = priceBom([line('C3', 1, 'U'), line('C4', 1, 'Q')], 5, code => bomPriceSource(code, { sortiment: null, online: on }))
  ok(nos.extended === 0 && nos.unknownClass === 2 && nos.lines.every(l => l.jlc === undefined), `ohne Sortiment: ${nos.unknownClass} Teile mit unbekannter Klasse, keine geratene Gebühr`)
  const empty = sortimentPrices({ built: '2026-12-10T00:00:00.000Z', data: { componentPageInfo: { list: [] } } })
  ok(bomPriceSource('C3', { sortiment: empty, online: on })?.jlc === undefined && bomPriceSource('C19077542', { sortiment: empty })?.jlc === 'preferred', 'leeres Sortiment: Klasse unbekannt bzw. aus der Tabelle, nicht pauschal Extended')
  if (real) {
    const esp = onlinePrice(cachedPart('C2913202')) ?? onlineSrc([[1, 5.5093]])
    const r = priceBom([line('C2913202', 1, 'U')], 5, code => bomPriceSource(code, { sortiment: real, online: new Map([['C2913202', esp]]) }))
    ok(r.extended === 1 && r.extendedFee === FEE && r.lines[0].jlc === 'extended' && r.lines[0].unit !== undefined, `ESP32-Modul C2913202 (online, nicht im Sortiment): Extended, Rüstgebühr ${r.extendedFee} $, Stückpreis ${r.lines[0].unit}`)
  }
}

// ---------- bom#2: LCSC-Händlerpreis überschreibt nie den JLC-Preis ----------
{
  const on = new Map([['C1', onlineSrc([[100, 0.02]])], ['C14663', onlineSrc([[100, 0.9]])]])
  const s = bomPriceSource('C1', { sortiment: mini, online: on })
  ok(s?.from === 'sortiment' && s.jlc === 'basic' && s.prices[0].qty === 1, 'Online-Eintrag vorhanden, Sortiment geladen: Sortiment gilt (Staffel ab 1, Basic)')
  ok(bomPriceSource('C1', { sortiment: null, online: on })?.from === 'online', 'ohne Sortiment und ohne Tabelleneintrag: online')
  ok(bomPriceSource('C14663', { sortiment: null, online: on })?.from === 'tabelle', 'Tabelle vor LCSC online')
  if (real) {
    const lc = onlinePrice(cachedPart('C107145')) ?? onlineSrc([[100, 0.006]])
    const b = priceBom([line('C107145', 2, 'C')], 5, code => bomPriceSource(code, { sortiment: real, online: new Map([['C107145', lc]]) }))
    ok(b.lines[0].from === 'sortiment' && b.lines[0].jlc === 'basic' && b.lines[0].tier === 1, `C107145 mit Online-Eintrag: ${b.lines[0].from}, ${b.lines[0].jlc}, ab ${b.lines[0].tier} St.`)
  }
}

// ---------- bom#3: Staffel, Lager und Rüstgebühr je LCSC-Nummer ----------
{
  // '100n' und '100nF' mit derselben Nummer: je 3 × 100 Platinen = 300, zusammen 600 (Staffel ab 500, Lager 500)
  const src = (code: string) => bomPriceSource(code, { sortiment: mini, online: new Map([['C3', onlineSrc([[1, 1]])]]) })
  const b = priceBom([line('C1', 3, '100n'), line('C1', 3, '100nF')], 100, src)
  ok(b.lines.every(l => l.unit === 0.005 && l.tier === 500 && l.codeOrder === 600 && l.order === 300), `Staffel nach der Gesamtmenge 600: ${b.lines.map(l => l.unit).join(' / ')} $ ab ${b.lines[0].tier}`)
  ok(b.short === 1 && b.lines.every(l => l.short === true), `Lager 500 reicht nicht für 600 (zwei Positionen à 300): short ${b.short}`)
  ok(b.order === 3 && b.priced === 2, `Bestellsumme 600 × 0,005 = ${b.order} $`)
  const e = priceBom([line('C3', 1, 'U'), line('C3', 2, 'U', 'G')], 5, src)
  ok(e.extended === 1 && e.extendedFee === FEE, `Extended-Teil auf zwei Positionen: Rüstgebühr einmal (${e.extendedFee} $)`)
  const u = priceBom([line('C9', 1, 'U'), line('C9', 1, 'V')], 5, () => undefined)
  ok(u.unknownClass === 1 && u.unpriced === 2, 'unbekannte Klasse je Teil gezählt, ohne Preis je Position')
  const one = priceBom([line('C1', 3, 'R')], 100, src)
  ok(one.short === 0 && one.lines[0].unit === 0.01 && !one.lines[0].short, 'eine Position mit 300: Lager reicht, Staffel ab 1')
}

// ---------- bom#4: Stand der Daten, neues Sortiment kommt an ----------
{
  const b = priceBom([line('C1', 1, 'R'), line('C14663', 1, 'C')], 5, code => bomPriceSource(code, { sortiment: mini }))
  ok(b.lines[0].asOf === '2026-12-10' && b.lines[1].asOf === JLC_PRICES_BUILT, `Stand: Sortiment ${b.lines[0].asOf}, Tabelle ${b.lines[1].asOf}`)
  if (real) {
    const j = JSON.parse(readFileSync(realFile, 'utf8')) as { built: string }
    ok(real.built === j.built && real.map.get('C14663')?.asOf === j.built.slice(0, 10), `echtes Sortiment trägt seinen Stand (${j.built.slice(0, 10)})`)
  }
  // Ein neueres Sortiment, das ein Tabellenteil nicht mehr führt: zurückgestuft. Ein älteres entscheidet nicht.
  const older = sortimentPrices(jlcJson('2026-11-01T00:00:00.000Z', [{ code: 'C1', type: 'base', prices: [[1, 0.01]], stock: 1 }]))
  // neuer als die Tabelle, egal wann tools/preise.ts zuletzt lief
  const later = sortimentPrices(jlcJson(`${+JLC_PRICES_BUILT.slice(0, 4) + 1}-01-01T00:00:00.000Z`, [{ code: 'C1', type: 'base', prices: [[1, 0.01]], stock: 1 }]))
  ok(bomPriceSource('C19077542', { sortiment: later })?.jlc === 'extended', 'neueres Sortiment ohne SMAJ24CA: Extended')
  ok(bomPriceSource('C19077542', { sortiment: older })?.jlc === 'preferred', 'älteres Sortiment ohne SMAJ24CA: Klasse aus der Tabelle')

  let n = 0, payload: unknown = jlcJson('2026-12-03T10:00:00.000Z', [{ code: 'C1', type: 'base', prices: [[1, 0.01]], stock: 10 }]), fail = false
  // Antwort = Stand der Datei beim Beginn des Abrufs
  const loader = sortimentLoader(async () => { n++; const p = payload, f = fail; await new Promise(r => setTimeout(r, 5)); if (f) throw new Error('offline'); return p })
  ok(loader.last() === undefined, 'vor dem ersten Laden kein Stand')
  const [a1, a2] = await Promise.all([loader.load(), loader.load()])
  ok(a1 === a2 && n === 1 && a1.built === '2026-12-03T10:00:00.000Z', 'gleichzeitige Aufrufe teilen einen Abruf')
  ok((await loader.load()) === a1 && n === 2, 'erneut geladen, gleicher Stand: dasselbe Objekt (keine neue Berechnung in der Ansicht)')
  payload = jlcJson('2026-12-10T10:00:00.000Z', [{ code: 'C1', type: 'base', prices: [[1, 0.02]], stock: 99 }])
  const a3 = await loader.load()
  ok(a3 !== a1 && a3.map.get('C1')?.stock === 99 && a3.map.get('C1')?.asOf === '2026-12-10' && loader.last() === a3, 'nach einer Aktualisierung: neuer Stand, neue Preise und neues Lager')
  fail = true
  let threw = false
  try { await loader.load() } catch { threw = true }
  ok(threw && loader.last() === a3, 'Abruf scheitert: letzter Stand bleibt erhalten')
  fail = false
  ok((await loader.load()) === a3, 'danach wieder ladbar')
  // Aktualisierung gemeldet, während noch ein Abruf mit dem alten Stand läuft: load(true) holt danach noch einmal
  const before = n
  const stale = loader.load()
  payload = jlcJson('2026-12-17T10:00:00.000Z', [{ code: 'C1', type: 'base', prices: [[1, 0.03]], stock: 5 }])
  const fresh = await loader.load(true)
  const old = await stale
  ok(old.built === '2026-12-10T10:00:00.000Z' && n === before + 2 && fresh.built === '2026-12-17T10:00:00.000Z' && loader.last() === fresh, 'load(true) während eines laufenden Abrufs (alter Stand): neuer Stand kommt danach an')
  ok(SORTIMENT_EVENT === 'boardlab:jlc-sortiment', `Ereignis für ein neu geholtes Sortiment: ${SORTIMENT_EVENT}`)

  // „Jetzt aktualisieren" bei offener Stückliste: Meldung → load(true) → neuer Stand (wie BomPanel mit window)
  const win = new EventTarget()
  let heard = 0
  const shown: Sortiment[] = []
  const off = onSortiment(win, () => { heard++; void loader.load(true).then(s => shown.push(s)) })
  payload = jlcJson('2026-12-24T10:00:00.000Z', [{ code: 'C1', type: 'base', prices: [[1, 0.04]], stock: 3 }])
  announceSortiment(win)
  await new Promise(r => setTimeout(r, 30))
  ok(heard === 1 && shown.length === 1 && shown[0].built === '2026-12-24T10:00:00.000Z' && shown[0].map.get('C1')?.asOf === '2026-12-24', `gemeldete Aktualisierung kommt in der offenen Stückliste an (Stand ${shown[0]?.map.get('C1')?.asOf})`)
  off()
  announceSortiment(win)
  ok(heard === 1, 'nach dem Schließen (Abmeldung) keine Meldung mehr')
  // Quelltextprüfung: jemand muss die Meldung auch senden – der Reiter LCSC nach „Jetzt aktualisieren"
  const src = (p: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'src', p), 'utf8')
  const online = src('onlinePanel.tsx'), panels = src('partPrices.ts')
  ok(/if \(refresh\) announceSortiment\(window\)/.test(online), 'Reiter LCSC meldet ein neu geholtes Sortiment (announceSortiment nach ?refresh=1)')
  ok(/onSortiment\(window,/.test(panels), 'Stückliste hört auf die Meldung')
}

// ---------- bom#5: LCSC antwortet ohne Preis ----------
{
  const base: OnlinePart = { source: 'lcsc', code: 'C5', mpn: 'M', manufacturer: '', descr: '', pkg: '', category: '', stock: 7, price: 0, currency: '$', prices: [], datasheet: '', image: '', url: '', params: [] }
  ok(onlinePrice(null) === undefined && onlinePrice(parseLcscPart(null)) === undefined, 'kein LCSC-Teil (lcsc: null): kein Preis')
  ok(onlinePrice(base) === undefined, 'leere Staffel: kein Preis')
  ok(onlinePrice({ ...base, prices: [{ qty: 1, price: 0 }] }) === undefined, 'Staffel nur mit 0 $: kein Preis')
  const p = onlinePrice({ ...base, prices: [{ qty: 1, price: 0.3 }] })
  ok(p?.from === 'online' && p.stock === 7 && p.prices.length === 1 && p.jlc === undefined, 'gültige Staffel: Preisquelle LCSC online, Klasse offen')
  if (real) { const e = cachedPart('C2913202'); if (e) ok(onlinePrice(e)?.prices[0].price === 5.5093, 'zwischengespeicherte LCSC-Antwort C2913202: 5,5093 $ ab 1') }
}

// ---------- Sortiment nennt für ein Teil keinen Preis: Preis aus Tabelle bzw. online, Klasse und Lager vom Sortiment ----------
{
  const s = sortimentPrices(jlcJson('2026-12-10T05:00:00.000Z', [
    { code: 'C1', type: 'base', prices: [[1, 0.01]], stock: 500 },
    { code: 'C7', type: 'base', prices: [], stock: 42 },
    { code: 'C8', type: 'expand', pref: true, prices: [[1, 0], [100, 0]], stock: 9 }
  ]))
  const table = (code: string): PriceSource | undefined => code === 'C8' ? { prices: [{ qty: 1, price: 0.5 }], jlc: 'extended', from: 'tabelle', asOf: '2026-11-01' } : undefined
  const on = new Map([['C7', onlineSrc([[1, 0.07], [100, 0.05]], 7777)], ['C8', onlineSrc([[1, 0.9]])]])
  const c7 = bomPriceSource('C7', { sortiment: s, online: on, table })
  ok(c7?.from === 'online' && c7.jlc === 'basic' && c7.stock === 42 && c7.prices[0].price === 0.07, `ohne JLC-Staffel, LCSC online mit Preis: ${c7?.from}, ${c7?.jlc}, Lager ${c7?.stock} (vom Sortiment)`)
  const c8 = bomPriceSource('C8', { sortiment: s, online: on, table })
  ok(c8?.from === 'tabelle' && c8.jlc === 'preferred' && c8.stock === 9 && c8.asOf === '2026-11-01' && c8.prices[0].price === 0.5, `Staffel nur mit 0 $: Tabelle vor online, Klasse Preferred vom Sortiment (${c8?.from}, ${c8?.jlc})`)
  const bare = bomPriceSource('C7', { sortiment: s, table })
  ok(bare?.from === 'sortiment' && bare.jlc === 'basic' && bare.stock === 42 && !tierPrice(bare.prices, 1), 'ohne andere Quelle: Sortiment-Eintrag ohne Preis, Klasse bleibt')
  ok(bomPriceSource('C1', { sortiment: s, online: new Map([['C1', onlineSrc([[1, 9]])]]), table })?.from === 'sortiment', 'Sortiment mit Preis gilt weiter vor online')
  // vor der LCSC-Abfrage ohne Preis (die Stückliste fragt dann online ab), danach mit Preis – der Klick wirkt
  const lines = [line('C7', 2, 'R'), line('C8', 1, 'D')]
  const before = priceBom(lines, 5, code => bomPriceSource(code, { sortiment: s, table: () => undefined }))
  ok(before.unpriced === 2 && before.extended === 0 && before.unknownClass === 0, `vorher: ${before.unpriced} Positionen ohne Preis, keine Rüstgebühr`)
  const after = priceBom(lines, 5, code => bomPriceSource(code, { sortiment: s, online: on, table: () => undefined }))
  ok(after.priced === 2 && after.lines[0].unit === 0.07 && after.lines[1].unit === 0.9 && after.extended === 0 && after.lines.every(l => l.jlc !== 'extended'), `nach der LCSC-Abfrage: ${after.priced} mit Preis (${after.lines.map(l => l.unit).join(' / ')} $), Basic/Preferred ohne Rüstgebühr`)
  const many = priceBom(lines, 50, code => bomPriceSource(code, { sortiment: s, online: on, table: () => undefined }))
  ok(after.lines[0].stock === 42 && !after.lines[0].short && many.lines[0].short === true && many.lines[0].unit === 0.05, `Lager vom Sortiment (42 statt LCSC 7777): reicht für 10, nicht für ${many.lines[0].codeOrder} St.; Staffel von LCSC`)
}

// ---------- LCSC kennt die Nummer nicht (Tippfehler, abgekündigt): nicht Extended, keine Rüstgebühr ----------
{
  const gone = new Set(['C999999999'])
  const g = bomPriceSource('C999999999', { sortiment: mini, notAtLcsc: gone })
  ok(g?.notAtLcsc === true && g.jlc === undefined && g.prices.length === 0, 'Sortiment geladen, LCSC ohne Katalogeintrag: keine Klasse, gekennzeichnet')
  ok(bomPriceSource('C999999999', { sortiment: mini })?.jlc === 'extended', 'noch nicht bei LCSC gefragt: wie bisher Extended')
  const b = priceBom([line('C999999999', 1, 'U'), line('C999999999', 2, 'U', 'G'), line('C4', 1, 'Q')], 5, code => bomPriceSource(code, { sortiment: mini, notAtLcsc: gone }))
  ok(b.notAtLcsc === 1 && b.extended === 1 && b.extendedFee === FEE && b.unknownClass === 0, `eine unbekannte Nummer auf zwei Positionen: einmal gezählt, Rüstgebühr nur für C4 (${b.extendedFee} $)`)
  ok(b.lines[0].notAtLcsc === true && b.lines[1].notAtLcsc === true && b.lines[0].jlc === undefined && b.lines[2].notAtLcsc === undefined && b.unpriced === 3, 'Kennzeichen an den Positionen, keine Extended-Klasse')
  const nos = priceBom([line('C999999999', 1, 'U')], 5, code => bomPriceSource(code, { sortiment: null, notAtLcsc: gone }))
  ok(nos.notAtLcsc === 1 && nos.unknownClass === 0 && nos.extended === 0, 'ohne Sortiment: nicht als „Klasse unbekannt" (möglich Extended) gezählt')
  ok(bomPriceSource('C1', { sortiment: mini, notAtLcsc: new Set(['C1']) })?.jlc === 'basic' && bomPriceSource('C14663', { sortiment: null, notAtLcsc: new Set(['C14663']) })?.from === 'tabelle', 'Sortiment und Tabelle kennen das Teil: eine leere LCSC-Antwort ändert nichts')
  if (real) {
    const r = priceBom([line('C999999999', 1, 'U')], 5, code => bomPriceSource(code, { sortiment: real, notAtLcsc: gone }))
    ok(r.extendedFee === 0 && r.notAtLcsc === 1 && r.lines[0].jlc === undefined, `echtes Sortiment, C999999999 bei LCSC unbekannt: keine Rüstgebühr (${r.extendedFee} $)`)
  }
}

// ---------- Hinweise der Stückliste: jede Nummer ohne Preis in genau einer Liste, abgeleitet aus den Positionen ----------
{
  const s = sortimentPrices(jlcJson('2026-12-10T05:00:00.000Z', [
    { code: 'C1', type: 'base', prices: [[1, 0.01]], stock: 500 },
    { code: 'C7', type: 'base', prices: [], stock: 42 }
  ]))
  // Sortiment-Eintrag ohne Preis gewinnt vor notAtLcsc: nicht „unbekannt", sondern „ohne Preisangabe" – nicht verschluckt
  const c7 = priceBom([line('C7', 1, 'R')], 5, code => bomPriceSource(code, { sortiment: s, notAtLcsc: new Set(['C7']), table: () => undefined }))
  const g7 = priceGaps(c7, new Set(['C7']))
  ok(c7.unpriced === 1 && g7.ask.length === 0 && g7.lcscEmpty.join() === 'C7' && g7.lcscUnknown.length === 0, `Sortiment C7 ohne Preis, notAtLcsc und noData = {C7}: unter „ohne Preisangabe" (${JSON.stringify(g7)})`)
  // üblicher Ablauf: vor der Abfrage zu fragen, danach je nach Antwort genau eine Liste
  const lines = [line('C1', 2, 'R'), line('C4', 1, 'Q'), line('C4', 1, 'Q', 'G'), line('C5', 1, 'U'), line('C6', 1, 'D')]
  const a: LcscAnswers = { online: new Map(), noData: new Set(), notAtLcsc: new Set() }
  const run = () => priceBom(lines, 5, code => bomPriceSource(code, { sortiment: s, online: a.online, notAtLcsc: a.notAtLcsc, table: () => undefined }))
  const g0 = priceGaps(run(), a.noData)
  ok(g0.ask.join() === 'C4,C5,C6' && !g0.lcscEmpty.length && !g0.lcscUnknown.length, `vor der Abfrage: ${g0.ask.join(', ')} zu fragen, C4 auf zwei Positionen einmal`)
  const part = (code: string, prices: { qty: number; price: number }[]): OnlinePart => ({ source: 'lcsc', code, mpn: 'M', manufacturer: '', descr: '', pkg: '', category: '', stock: 9, price: prices[0]?.price ?? 0, currency: '$', prices, datasheet: '', image: '', url: '', params: [] })
  noteLcscAnswer(a, 'C4', part('C4', [{ qty: 1, price: 0.4 }]))
  noteLcscAnswer(a, 'C5', part('C5', []))
  noteLcscAnswer(a, 'C6', null)
  ok(a.online.has('C4') && a.noData.has('C5') && !a.notAtLcsc.has('C5') && a.noData.has('C6') && a.notAtLcsc.has('C6'), 'Antworten eingetragen: C4 mit Preis, C5 ohne Preis, C6 ohne Katalogeintrag')
  const b1 = run(), g1 = priceGaps(b1, a.noData)
  ok(!g1.ask.length && g1.lcscEmpty.join() === 'C5' && g1.lcscUnknown.join() === 'C6' && b1.notAtLcsc === 1, `nach der Abfrage: ohne Preisangabe ${g1.lcscEmpty.join()}, unbekannt ${g1.lcscUnknown.join()}`)
  ok(b1.extended === 2 && b1.extendedFee === 2 * FEE && b1.lines[4].jlc === undefined, `Rüstgebühr nur für C4 und C5 (${b1.extendedFee} $), nicht für die unbekannte C6`)
  noteLcscAnswer(a, 'C6', part('C6', [{ qty: 1, price: 1 }]))
  ok(!a.noData.has('C6') && !a.notAtLcsc.has('C6') && a.online.has('C6'), 'spätere Antwort mit Preis hebt „unbekannt" wieder auf')
  // Vollständigkeit: über alle Lagen der Quellen landet jede Nummer ohne Preis in genau einer Liste, eine mit Preis in keiner
  const codes = ['C1', 'C7', 'C14663', 'C40', 'C41', 'C42', 'C43']
  let bad = ''
  for (let mask = 0; mask < 64; mask++) {
    const on = new Map<string, PriceSource>(), nd = new Set<string>(), un = new Set<string>()
    codes.forEach((c, i) => {
      if (mask & (1 << (i % 6))) nd.add(c)
      if (mask & (1 << ((i + 2) % 6))) un.add(c)
      if ((mask >> 3) & 1 && i === 3) on.set(c, onlineSrc([[1, 0.3]]))
    })
    for (const sort of [s, null]) {
      const b = priceBom(codes.map(c => line(c, 1, 'X')), 5, code => bomPriceSource(code, { sortiment: sort, online: on, notAtLcsc: un }))
      const g = priceGaps(b, nd), all = [...g.ask, ...g.lcscEmpty, ...g.lcscUnknown]
      const unpriced = b.lines.filter(l => l.unit === undefined).map(l => l.lcsc)
      if (all.length !== new Set(all).size || unpriced.some(c => !all.includes(c)) || all.some(c => !unpriced.includes(c))) bad ||= `Maske ${mask}: ${JSON.stringify(g)} für ${unpriced.join(',')}`
      if (b.lines.some(l => l.notAtLcsc && !g.lcscUnknown.includes(l.lcsc))) bad ||= `Maske ${mask}: notAtLcsc nicht unter „unbekannt"`
    }
  }
  ok(!bad, `jede Nummer ohne Preis in genau einer Hinweisliste (128 Lagen)${bad ? ': ' + bad : ''}`)
  // Quelltextprüfung: die Stückliste nimmt Listen und Antworten aus diesen Funktionen, nicht aus eigenen Mengenfiltern
  const panels = ['bomPanel.tsx', 'partPrices.ts'].map(f => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'src', f), 'utf8')).join('\n')
  ok(/priceGaps\(price, answers\.noData\)/.test(panels) && /fetchOnlinePrices\(codes, answers, /.test(panels) && /gapReason\(l, answers/.test(panels) && !/notAtLcsc\.has\(/.test(panels), 'Stückliste: Hinweislisten aus priceGaps, Abfrage über fetchOnlinePrices (darin noteLcscAnswer), Grund je Position aus gapReason')
}

// ---------- Nummer, die weder LCSC noch EasyEDA kennt: Auskunft „unbekannt" statt Fehler, nicht Extended ----------
{
  const LCSC_NONE = '{"code":200,"msg":null,"result":null,"ok":true}'
  const EE_NONE = '{"success":false,"code":404,"message":"Component not found"}'
  const LCSC_PART = JSON.stringify({ code: 200, ok: true, result: { productCode: 'C25804', productModel: '0603WAF1002T5E', stockNumber: 1000, productPriceList: [{ ladder: 1, usdPrice: 0.0012 }] } })
  const EE_PART = '{"success":true,"code":0,"result":{"uuid":"b210af5a1436310a86e8b108e2e5a90b","title":"0603WAF1002T5E"}}'
  const yes = (v: string): PromiseSettledResult<string> => ({ status: 'fulfilled', value: v })
  const no: PromiseSettledResult<string> = { status: 'rejected', reason: new Error('offline') }
  const verdict = (l: PromiseSettledResult<string>, e: PromiseSettledResult<string>) => { try { return partAnswer('C999999999', l, e) } catch (x) { return (x as Error).message } }
  const u = verdict(yes(LCSC_NONE), yes(EE_NONE))
  ok(typeof u === 'object' && u.unknown === true && u.lcsc === null && u.easyeda === null, 'LCSC „ok, kein result" und EasyEDA 404: Nummer unbekannt, kein Fehler')
  const ee = verdict(yes(LCSC_NONE), yes(EE_PART))
  ok(typeof ee === 'object' && !ee.unknown && ee.lcsc === null && !!ee.easyeda, 'nur EasyEDA kennt das Teil: Daten von EasyEDA, LCSC ohne Eintrag')
  const both = verdict(yes(LCSC_PART), yes(EE_PART))
  ok(typeof both === 'object' && !both.unknown && !!both.lcsc && !!both.easyeda, 'beide kennen das Teil: beide Daten')
  // Ohne verwertbare Antwort lässt sich nichts entscheiden: weiter ein Fehler (Abfrage bleibt offen)
  const undecided: [string, PromiseSettledResult<string>, PromiseSettledResult<string>][] = [
    ['LCSC ok-leer, EasyEDA offline', yes(LCSC_NONE), no],
    ['LCSC offline, EasyEDA 404', no, yes(EE_NONE)],
    ['LCSC liefert eine Webseite', yes('<html>Bitte warten</html>'), yes(EE_NONE)],
    ['LCSC meldet Serverfehler', yes('{"code":500,"ok":false,"msg":"busy","result":null}'), yes(EE_NONE)],
    ['EasyEDA meldet Serverfehler', yes(LCSC_NONE), yes('{"success":false,"code":500,"message":"internal error"}')],
    ['beide offline', no, no]
  ]
  for (const [name, l, e] of undecided) { const v = verdict(l, e); ok(typeof v === 'string' && v.includes('Weder LCSC noch EasyEDA'), `${name}: Fehler wie bisher, nicht „unbekannt"`) }

  // Ende zu Ende über /ext/part (Server-Teil, Netz nachgestellt) → Auswertung wie lcscPart → Stückliste
  const ctx = { libDir: mkdtempSync(join(tmpdir(), 'boardlab-bom-')), settingsFile: join(mkdtempSync(join(tmpdir(), 'boardlab-set-')), 'settings.json') }
  const realFetch = globalThis.fetch
  let calls = 0, mode: 'none' | 'offline' | 'part' | 'eeblock' = 'none'
  globalThis.fetch = (async (input: string | URL | Request) => {
    calls++
    if (mode === 'offline') throw new TypeError('fetch failed')
    const lcsc = String(input instanceof Request ? input.url : input).includes('lcsc.com')
    if (mode === 'eeblock') return lcsc ? new Response(LCSC_PART, { status: 200 }) : new Response('<html>Request blocked</html>', { status: 403 })
    const body = mode === 'part' ? (lcsc ? LCSC_PART : EE_PART) : lcsc ? LCSC_NONE : EE_NONE
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const part = async (code: string) => { const r = await handleExt('GET', '/part?code=' + code, '', ctx); return { status: r.status, json: JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) as { lcsc: unknown; easyeda: unknown; unknown?: true; error?: string } } }
  const file = (code: string) => join(ctx.libDir, 'online', 'parts', code + '.json')
  try {
    const r = await part('C999999999')
    ok(r.status === 200 && r.json.unknown === true && parseLcscPart(r.json.lcsc) === null && r.json.easyeda === null, `/ext/part zu einer Nummer, die keiner kennt: Antwort 200 „unbekannt" statt Fehler (${r.status})`)
    ok(!existsSync(file('C999999999')), 'unbekannte Nummer wird nicht zwischengespeichert (ein neu gelistetes Teil kommt beim nächsten Mal an)')
    // die Stückliste: wie BomPanel.fetchOnline – part = null → bei LCSC unbekannt, nicht Extended, keine 3 $ in der Summe
    const a: LcscAnswers = { online: new Map(), noData: new Set(), notAtLcsc: new Set() }
    const lines = [line('C999999999', 1, 'U'), line('C4', 1, 'Q')]
    const before = priceBom(lines, 5, code => bomPriceSource(code, { sortiment: mini, online: a.online, notAtLcsc: a.notAtLcsc }))
    noteLcscAnswer(a, 'C999999999', parseLcscPart(r.json.lcsc))
    const after = priceBom(lines, 5, code => bomPriceSource(code, { sortiment: mini, online: a.online, notAtLcsc: a.notAtLcsc }))
    const g = priceGaps(after, a.noData)
    ok(before.extended === 2 && before.extendedFee + before.order === 2 * FEE, `vor der Abfrage: wie bisher Extended (Summe Bauteile ${before.extendedFee + before.order} $)`)
    ok(after.extended === 1 && after.extendedFee === FEE && after.notAtLcsc === 1 && after.lines[0].jlc === undefined && after.lines[0].notAtLcsc === true, `nach der Abfrage: unbekannt bei LCSC, Rüstgebühr nur noch für C4 (Summe Bauteile ${after.extendedFee + after.order} $)`)
    ok(g.lcscUnknown.join() === 'C999999999' && !g.ask.includes('C999999999') && !g.lcscEmpty.length, 'Hinweis „bei LCSC unbekannt", nicht mehr unter „abfragen"')
    if (real) {
      const rr = priceBom([line('C999999999', 1, 'U')], 5, code => bomPriceSource(code, { sortiment: real, online: a.online, notAtLcsc: a.notAtLcsc }))
      ok(rr.extendedFee === 0 && rr.notAtLcsc === 1 && rr.order + rr.extendedFee === 0, `echtes Sortiment: Summe Bauteile 0 $ statt ${FEE} $ für die unbekannte Nummer`)
    }
    // ohne Netz: Fehler wie bisher – die Nummer bleibt offen (zu fragen) und wird nicht als unbekannt gekennzeichnet
    mode = 'offline'
    const off = await part('C888888888')
    ok(off.status >= 500 && /Weder LCSC noch EasyEDA/.test(off.json.error ?? ''), `ohne Netz: Fehler (${off.status}), keine Auskunft „unbekannt"`)
    const b2 = priceBom([line('C888888888', 1, 'U')], 5, code => bomPriceSource(code, { sortiment: mini, online: a.online, notAtLcsc: a.notAtLcsc }))
    ok(priceGaps(b2, a.noData).ask.join() === 'C888888888' && b2.notAtLcsc === 0, 'gescheiterte Abfrage: Nummer bleibt unter „abfragen"')
    // bekanntes Teil: wie bisher geliefert und zwischengespeichert; ein frischer Stand kommt ohne Netz von der Platte
    mode = 'part'
    const k = await part('C25804')
    ok(k.status === 200 && !k.json.unknown && parseLcscPart(k.json.lcsc)?.code === 'C25804' && existsSync(file('C25804')), 'bekanntes Teil: Daten und Zwischenspeicher wie bisher')
    mode = 'offline'; calls = 0
    const k2 = await part('C25804')
    ok(k2.status === 200 && calls === 0 && parseLcscPart(k2.json.lcsc)?.code === 'C25804', 'frischer Zwischenspeicher: ohne Abfrage')
    // alter Stand auf der Platte, Netz weg: alter Stand gilt weiter; beide Quellen sagen jetzt „gibt es nicht": unbekannt
    utimesSync(file('C25804'), new Date(Date.now() - 30 * 864e5), new Date(Date.now() - 30 * 864e5))
    const k3 = await part('C25804')
    ok(k3.status === 200 && parseLcscPart(k3.json.lcsc)?.code === 'C25804', 'alter Stand, Netz weg: alter Stand statt Fehler (wie bisher)')
    mode = 'none'
    const k4 = await part('C25804')
    ok(k4.status === 200 && k4.json.unknown === true && existsSync(file('C25804')), 'alter Stand, beide Quellen führen das Teil nicht mehr: „unbekannt" gilt, Datei bleibt liegen')
    mkdirSync(dirname(file('C777777777')), { recursive: true })
    writeFileSync(file('C777777777'), JSON.stringify({ lcsc: null, easyeda: { uuid: 'x' } }))
    calls = 0
    const k5 = await part('C777777777')
    ok(k5.status === 200 && calls === 0 && !k5.json.unknown, 'frischer Stand nur mit EasyEDA-Daten: unverändert aus dem Zwischenspeicher')
    // EasyEDA sperrt (403), LCSC antwortet: Daten ja, aber nicht gespeichert; Drossel pausiert; danach wird nachgefragt
    mode = 'eeblock'; calls = 0
    const b1 = await part('C666666666')
    ok(b1.status === 200 && parseLcscPart(b1.json.lcsc)?.code === 'C25804' && !b1.json.easyeda && !existsSync(file('C666666666')), 'EasyEDA gesperrt: LCSC-Daten geliefert, halbes Ergebnis nicht gespeichert')
    ok(easyedaBlocked(), 'nach 403 fragt BoardLab EasyEDA eine Weile nicht mehr')
    calls = 0
    await part('C666666665')
    ok(calls === 1, 'während der Sperre nur LCSC gefragt, EasyEDA nicht')
    resetEasyedaThrottle(); mode = 'part'
    const b2b = await part('C666666666')
    ok(b2b.status === 200 && !!b2b.json.easyeda && existsSync(file('C666666666')), 'nach der Sperre: EasyEDA-Daten da und gespeichert')
    // alter Zwischenspeicher aus der Zeit vor der Unterscheidung (frisch, EasyEDA leer, ohne Vermerk): wird nachgefragt
    writeFileSync(file('C555555555'), JSON.stringify({ lcsc: JSON.parse(LCSC_PART).result, easyeda: null }))
    calls = 0
    const b3 = await part('C555555555')
    ok(calls === 1 && !!b3.json.easyeda, 'vergifteter alter Stand (EasyEDA leer ohne Vermerk): nur EasyEDA nachgefragt')
  } finally { globalThis.fetch = realFetch }
}

// ---------- Ursachen fehlender Preise (EasyEDA-Pro-Projekt mit 135 Bauteilen, 20 Positionen ohne Preis) ----------
{
  console.log('Ursachen fehlender Preise')
  const fp = (ref: string, value: string, props: Record<string, string>, extra: Partial<Footprint> = {}) =>
    ({ ref, value, lib: 'EasyEDA:SOT-23-5', props, pads: [{ num: '1', type: 'smd', net: 0, layers: ['F.Cu'] }], ...extra }) as unknown as Footprint
  const board = { footprints: [
    fp('U1', 'TLV62568DBVR', { LCSC: 'C163219', 'JLCPCB Part Class': 'Extended Part' }),
    fp('U2', 'TLV62568', { LCSC: 'C163219', 'JLCPCB Part Class': 'Extended Part' }),
    fp('R1', '10k', { 'LCSC Part #': 'c99001', 'JLCPCB Part Class': 'Basic Part' }),
    fp('J2', 'Stecker', { LCSC: 'C9900016709', 'JLCPCB Part Class': 'Extended Part' }, { dnp: true, excludeFromBom: true }),
    fp('M1', 'Loch', { LCSC: 'C52358689' }, { dnp: true })
  ] } as unknown as Board
  // 1) Nummer gelesen – auch andere Schreibweise und klein geschrieben
  ok(lcscOf({ LCSC: 'C163219' }) === 'C163219' && lcscOf({ 'LCSC Part #': 'c99001' }) === 'C99001' && lcscOf({ 'JLCPCB Part #': 'C1' }) === 'C1', 'LCSC-Nummer aus LCSC, „LCSC Part #" und „JLCPCB Part #"')
  // 2) Klasse aus dem Import
  ok(jlcClassOf({ 'JLCPCB Part Class': 'Basic Part' }) === 'basic' && jlcClassOf({ 'JLCPCB Part Class': 'Extended Part' }) === 'extended' && jlcClassOf({ 'JLC Part Class': 'Preferred Part' }) === 'preferred' && jlcClassOf({}) === undefined, "'JLCPCB Part Class' wird gelesen (Basic/Preferred/Extended)")
  const lines = bomLines(board)
  // 3) dnp-Teile fehlen in Stückliste und Preis
  ok(!lines.some(l => l.refs.includes('J2') || l.refs.includes('M1')) && lines.reduce((n, l) => n + l.refs.length, 0) === 3, 'nicht bestückte Teile (dnp) zählen nicht mit')
  // 4) gleiche Nummer auf zwei Positionen (verschiedener Wert): Staffel und Preis gelten für das Teil gesamt
  const two = lines.filter(l => l.lcsc === 'C163219')
  const jlcSrc: PriceSource = { prices: [{ qty: 1, price: 0.5 }, { qty: 10, price: 0.3 }], jlc: 'extended', stock: 1000, from: 'jlc' }
  const pb = priceBom(lines, 5, code => bomPriceSource(code, { sortiment: mini, jlc: new Map([['C163219', jlcSrc]]) }))
  const t2 = pb.lines.filter(l => l.lcsc === 'C163219')
  ok(two.length === 2 && t2.every(l => l.unit === 0.3 && l.codeOrder === 10), `getrennte Positionen derselben Nummer: beide mit Preis, Staffel für 10 Stück (${t2.map(l => l.unit).join(', ')})`)
  ok(t2.every(l => l.from === 'jlc' && l.jlc === 'extended') && pb.extended === 2 && pb.lines.find(l => l.lcsc === 'C99001')?.jlc === 'extended', 'JLCPCB online: Preis und Klasse; Teil außerhalb des geladenen Sortiments bleibt Extended')
  // 5) Klasse aus dem Import, wenn das Sortiment fehlt (vorher: „Klasse unbekannt", keine Rüstgebühr in der Summe)
  const cls = importClasses(lines)
  const noSort = priceBom(lines, 5, code => bomPriceSource(code, { sortiment: null, table: () => undefined, partClass: cls }))
  const without = priceBom(lines, 5, code => bomPriceSource(code, { sortiment: null, table: () => undefined }))
  ok(without.unknownClass === 2 && noSort.unknownClass === 0 && noSort.extended === 1 && noSort.lines.find(l => l.lcsc === 'C99001')?.jlc === 'basic', `ohne Sortiment: Klasse aus dem Import (unbekannt vorher ${without.unknownClass}, jetzt ${noSort.unknownClass}; Extended ${noSort.extended})`)
  ok(priceBom(lines, 5, code => bomPriceSource(code, { sortiment: mini, partClass: cls })).lines.find(l => l.lcsc === 'C99001')?.jlc === 'extended', 'mit Sortiment gilt das Sortiment, nicht der Import')
  ok(priceBom(lines, 5, code => bomPriceSource(code, { sortiment: null, table: () => undefined, partClass: cls, jlc: new Map([['C99001', { ...jlcSrc, jlc: 'basic' as const }]]) })).lines.find(l => l.lcsc === 'C99001')?.jlc === 'basic', 'JLCPCB online nennt die Klasse vor dem Import')

  // 6) Sortiment/Tabelle kennen die Nummer nicht → automatisch und gebündelt online: JLCPCB zuerst, LCSC nur für den Rest
  const a = emptyAnswers()
  const before = priceBom(lines, 5, code => bomPriceSource(code, { sortiment: mini, jlc: a.jlc, online: a.online, notAtLcsc: a.notAtLcsc }))
  const ask = codesToAsk(before, a)
  ok(ask.slice().sort().join() === 'C163219,C99001', `ohne Preis zu fragen: ${ask.join(', ')}`)
  const jlcCalls: string[][] = [], lcscCalls: string[] = []
  const io = {
    jlc: async (codes: string[]) => { jlcCalls.push(codes); return { ...jlcJson(undefined, codes.filter(c => c === 'C163219').map(c => ({ code: c, type: 'expand' as const, prices: [[1, 0.5], [10, 0.3]] as [number, number][], stock: 1000 }))), missing: codes.filter(c => c !== 'C163219'), failed: [] } },
    lcsc: async (code: string) => { lcscCalls.push(code); return code === 'C99001' ? { source: 'lcsc' as const, code, mpn: 'R', manufacturer: '', descr: '', pkg: '', category: '', stock: 5, price: 0.002, currency: '$', prices: [{ qty: 1, price: 0.002 }], datasheet: '', image: '', url: '', params: [] } : null }
  }
  await fetchOnlinePrices(ask, a, io)
  const after = priceBom(lines, 5, code => bomPriceSource(code, { sortiment: mini, jlc: a.jlc, online: a.online, notAtLcsc: a.notAtLcsc }))
  ok(jlcCalls.length === 1 && jlcCalls[0].length === 2 && lcscCalls.join() === 'C99001', `eine gebündelte JLCPCB-Anfrage für ${jlcCalls[0]?.length} Nummern, LCSC nur für ${lcscCalls.join(', ')}`)
  ok(after.unpriced === 0 && after.lines.find(l => l.lcsc === 'C163219')?.from === 'jlc' && after.lines.find(l => l.lcsc === 'C99001')?.from === 'online', 'danach hat jede Position mit Nummer einen Preis (JLCPCB vor LCSC)')
  ok(codesToAsk(after, a).length === 0, 'nichts mehr zu fragen – keine Schleife')
  // JLCPCB in Stücken: 25 Nummern → 3 Anfragen
  const many = Array.from({ length: 25 }, (_, i) => 'C9' + i), calls: number[] = []
  await fetchOnlinePrices(many, emptyAnswers(), { jlc: async c => { calls.push(c.length); return { data: { componentPageInfo: { list: [] } }, missing: c, failed: [] } }, lcsc: async () => null })
  ok(calls.length === Math.ceil(25 / JLC_CHUNK) && calls.every(n => n <= JLC_CHUNK), `25 Nummern in ${calls.length} Anfragen (${calls.join('/')})`)

  // 7) JLCPCB führt das Teil, der LCSC-Katalog liefert nichts (so bei C171665, C146258, C130283, C323793): nicht „unbekannt"
  const b2 = emptyAnswers()
  await fetchOnlinePrices(['C171665'], b2, { jlc: async () => ({ ...jlcJson(undefined, [{ code: 'C171665', type: 'expand', prices: [], stock: 0 }]), missing: [], failed: [] }), lcsc: async () => null })
  const p2 = priceBom([line('C171665', 1, 'C')], 5, code => bomPriceSource(code, { sortiment: mini, jlc: b2.jlc, online: b2.online, notAtLcsc: b2.notAtLcsc }))
  ok(p2.notAtLcsc === 0 && p2.lines[0].jlc === 'extended' && /keinen Preis/.test(gapReason(p2.lines[0], b2, false)), `JLCPCB ohne Preis, LCSC ohne Eintrag: Grund „${gapReason(p2.lines[0], b2, false)}", nicht „unbekannt"`)
  // 8) Netz weg: Nummer bleibt offen, Grund je Position, keine automatische Wiederholung
  const b3 = emptyAnswers()
  await fetchOnlinePrices(['C5'], b3, { jlc: async () => { throw new Error('offline') }, lcsc: async () => { throw new Error('offline') } })
  const p3 = priceBom([line('C5', 1, 'Y')], 5, code => bomPriceSource(code, { sortiment: mini, jlc: b3.jlc, online: b3.online, notAtLcsc: b3.notAtLcsc }))
  ok(b3.failed.has('C5') && codesToAsk(p3, b3).length === 0 && codesToAsk(p3, b3, true).join() === 'C5' && /ohne Antwort/.test(gapReason(p3.lines[0], b3, false)), 'gescheitert: Grund „Abfrage ohne Antwort", erneut nur auf Klick')
  ok(gapReason({ ...p3.lines[0], lcsc: '' }, b3, false) === 'keine LCSC-Nummer' && gapReason(p3.lines[0], emptyAnswers(), true) === 'wird abgefragt …', 'Grund ohne Nummer und während der Abfrage')

  // 9) Server: /ext/jlc/parts fragt nacheinander, speichert Treffer zwischen, Fehlendes nicht
  const ctx2 = { libDir: mkdtempSync(join(tmpdir(), 'boardlab-jlcparts-')), settingsFile: join(mkdtempSync(join(tmpdir(), 'boardlab-set-')), 'settings.json') }
  const realFetch = globalThis.fetch
  let n = 0, down = false
  globalThis.fetch = (async (_: unknown, init?: RequestInit) => {
    n++
    if (down) throw new TypeError('fetch failed')
    const kw = (JSON.parse(String(init?.body ?? '{}')) as { keyword?: string }).keyword ?? ''
    const items = kw === 'C163219' ? [{ code: 'C163219', type: 'expand' as const, prices: [[1, 0.5]] as [number, number][], stock: 7 }, { code: 'C1632190', type: 'expand' as const, prices: [[1, 9]] as [number, number][], stock: 1 }] : []
    return new Response(JSON.stringify(jlcJson(undefined, items)), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  try {
    const call = async (codes: string) => { const r = await handleExt('GET', '/jlc/parts?codes=' + codes, '', ctx2); return { status: r.status, j: JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) as { missing: string[]; failed: string[]; error?: string } } }
    const r1 = await call('C163219,C404')
    const h1 = parseJlcSearch(r1.j).hits
    ok(r1.status === 200 && n === 2 && h1.length === 1 && h1[0].code === 'C163219' && h1[0].prices[0].price === 0.5 && r1.j.missing.join() === 'C404', `zwei Nummern, ${n} Abfragen; nur der exakte Treffer zählt, C404 fehlt`)
    ok(existsSync(join(ctx2.libDir, 'online', 'jlc-parts', 'C163219.json')) && !existsSync(join(ctx2.libDir, 'online', 'jlc-parts', 'C404.json')), 'Treffer zwischengespeichert, fehlende Nummer nicht')
    n = 0
    const r2 = await call('C163219')
    ok(n === 0 && parseJlcSearch(r2.j).hits.length === 1, 'zweiter Abruf aus dem Zwischenspeicher, ohne Netz')
    down = true
    const r3 = await call('C777')
    ok(r3.j.failed.join() === 'C777' && !r3.j.missing.length, 'ohne Netz: als gescheitert gemeldet, nicht als „führt JLCPCB nicht"')
    const big = await call(Array.from({ length: 41 }, (_, i) => 'C' + (i + 1)).join(','))
    ok(big.status === 400, 'mehr als 40 Nummern je Anfrage abgelehnt')
  } finally { globalThis.fetch = realFetch }
}

console.log(fails ? `\n${fails} FEHLER` : '\nalle Prüfungen ok')
process.exit(fails ? 1 : 0)
