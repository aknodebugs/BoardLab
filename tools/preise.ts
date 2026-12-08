// Erzeugt src/core/design/prices.gen.ts: JLC-Preise (Staffel, Basic/Preferred/Extended) für alle LCSC-Nummern, die die Bausteine
// und Ergänzungen verwenden – aus dem JLC-Sortiment der Bibliothek (online/jlc-sortiment.json). Die Vorschläge im Entwurf
// rechnen damit ihre Mehrkosten aus, ohne Netz.   npx tsx tools/preise.ts [Bibliotheksordner]
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BLOCKS } from '../src/core/schematic/blocks'
import { busProtectBlock, buttonBlock, inputBlock, preampBlock, protectBlock, pwrledBlock, R0603, signalBlock, smaBlock, TVS_SMAJ, vsenseBlock } from '../src/core/design/extras'

const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
const file = join(lib, 'online', 'jlc-sortiment.json')
const j = JSON.parse(readFileSync(file, 'utf8')) as { built: string; data: { componentPageInfo: { list: { componentCode: string; componentModelEn: string; componentLibraryType: string; preferredComponentFlag?: boolean; componentPrices: { startNumber: number; productPrice: number }[] }[] } } }
const all = new Map(j.data.componentPageInfo.list.map(p => [p.componentCode, p]))

const blocks = [...BLOCKS, protectBlock(24, 1), vsenseBlock(5), pwrledBlock(), buttonBlock(), signalBlock(), preampBlock(), smaBlock(), inputBlock(24), inputBlock(12), busProtectBlock()]
const codes = new Set<string>([...blocks.flatMap(b => b.parts.map(p => p.lcsc ?? '')), ...TVS_SMAJ.map(t => t[2]), ...R0603.map(r => r[1]),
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
