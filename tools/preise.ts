// Erzeugt src/core/design/prices.gen.ts: JLC-Preise (Staffel, Basic/Preferred/Extended) für alle LCSC-Nummern, die die Bausteine
// und Ergänzungen verwenden – aus dem JLC-Sortiment der Bibliothek (online/jlc-sortiment.json). Die Vorschläge im Entwurf
// rechnen damit ihre Mehrkosten aus, ohne Netz.   npx tsx tools/preise.ts [Bibliotheksordner]
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectRefs } from './grundbibliothekRefs'
import { PTC_1812, R0603, TVS_SMAJ } from '../src/core/design/extras'

const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
const file = join(lib, 'online', 'jlc-sortiment.json')
const j = JSON.parse(readFileSync(file, 'utf8')) as { built: string; data: { componentPageInfo: { list: { componentCode: string; componentModelEn: string; componentLibraryType: string; preferredComponentFlag?: boolean; componentPrices: { startNumber: number; productPrice: number }[] }[] } } }
const all = new Map(j.data.componentPageInfo.list.map(p => [p.componentCode, p]))

const codes = new Set<string>([...collectRefs().codes, ...PTC_1812.map(p => p[3]), ...TVS_SMAJ.map(t => t[2]), ...R0603.map(r => r[1]),
  'C17936', 'C17944', 'C15849', 'C15850', 'C14663', 'C19077408', 'C25819',
  // Lastschalter aus loads.ts: Freilaufdioden SS34/SS54, Gate-Widerstand 22 Ω
  'C8678', 'C22452', 'C23345'].filter(Boolean))
const rows: string[] = [], missing: string[] = []
for (const c of [...codes].sort((a, b) => +a.slice(1) - +b.slice(1))) {
  const p = all.get(c)
  if (!p) { missing.push(c); continue }
  const tiers = p.componentPrices.map(t => `[${t.startNumber}, ${t.productPrice}]`).join(', ')
  // Preferred Extended (preferredComponentFlag): bei JLC Economic PCBA ohne Rüstgebühr wie Basic – nur „echte" Extended kosten sie
  const basic = p.componentLibraryType === 'base', preferred = !basic && p.preferredComponentFlag === true
  rows.push(`  ${c}: { mpn: ${JSON.stringify(p.componentModelEn)}, basic: ${basic}${preferred ? ', preferred: true' : ''}, tiers: [${tiers}] }`)
}
const out = `// Erzeugt von tools/preise.ts aus dem JLC-Sortiment der Bibliothek (Stand ${j.built.slice(0, 10)}) – nicht von Hand ändern.
// Preise in US-Dollar je Stück, Staffel ab Stückzahl. basic = JLC-Grundsortiment, preferred = Preferred Extended – beide ohne
// Rüstgebühr bei der Bestückung (Economic PCBA). Teile, die hier fehlen, stehen nicht im Sortiment: bei JLC echte Extended-Teile.
export interface JlcPrice { mpn: string; basic: boolean; preferred?: boolean; tiers: [number, number][] }
export const JLC_PRICES_BUILT = '${j.built.slice(0, 10)}'
export const JLC_PART_PRICES: Record<string, JlcPrice> = {
${rows.join(',\n')}
}
`
writeFileSync(fileURLToPath(new URL('../src/core/design/prices.gen.ts', import.meta.url)), out)
console.log(`${rows.length} Preise geschrieben, ohne Treffer im Sortiment: ${missing.join(', ') || '–'}`)

// Herstellernummer, Hersteller und Lagerstand je Bausteinteil (partMeta.gen.ts): aus dem Sortiment, sonst aus den einmal abgerufenen
// Teiledaten (online/parts). Der Lagerstand ist eine Momentaufnahme mit Datum – vor der Bestellung zählt die Abfrage der Stückliste.
const partFile = (c: string) => join(lib, 'online', 'parts', c + '.json'), today = new Date().toISOString().slice(0, 10)
const meta: string[] = [], unknown: string[] = []
for (const c of [...codes].sort((a, b) => +a.slice(1) - +b.slice(1))) {
  const p = all.get(c) as { componentModelEn: string; componentBrandEn?: string; stockCount?: number } | undefined
  let m: { mpn: string; maker: string; stock: number; at: string } | undefined
  if (existsSync(partFile(c))) {
    const l = JSON.parse(readFileSync(partFile(c), 'utf8')).lcsc
    if (l?.productModel) m = { mpn: l.productModel, maker: l.brandNameEn ?? '', stock: l.stockNumber ?? 0, at: statSync(partFile(c)).mtime.toISOString().slice(0, 10) }
  }
  // LCSC leer, JLCPCB nicht: Bestückt wird aus dem Lager von JLCPCB
  if (m && !m.stock && p?.stockCount) m = { ...m, stock: p.stockCount, at: j.built.slice(0, 10) }
  if (!m && p) m = { mpn: p.componentModelEn, maker: p.componentBrandEn ?? '', stock: p.stockCount ?? 0, at: j.built.slice(0, 10) }
  if (m) meta.push(`  ${c}: ${JSON.stringify(m)}`); else unknown.push(c)
}
writeFileSync(fileURLToPath(new URL('../src/core/design/partMeta.gen.ts', import.meta.url)), `// Erzeugt von tools/preise.ts am ${today} – nicht von Hand ändern.
// Herstellernummer, Hersteller und Lagerstand der Bausteinteile. stock ist eine Momentaufnahme vom Tag „at" (LCSC bzw. JLC-Sortiment).
export interface PartMeta { mpn: string; maker: string; stock: number; at: string }
export const PART_META: Record<string, PartMeta> = {
${meta.join(',\n')}
}
`)
console.log(`${meta.length} Teiledaten geschrieben, unbekannt: ${unknown.join(', ') || '–'}`)
