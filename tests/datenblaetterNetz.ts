// Datenblätter wirklich aus dem Internet laden: je Weg (Hersteller, Teilekatalog) ein Beispiel. Braucht Internet, läuft darum nicht im normalen Lauf.
//   npx tsx tests/datenblaetterNetz.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SheetPart } from '../src/core/datasheet/parts'
import { SheetLoader } from '../src/net/sheetLoader'
import { SheetStore } from '../src/net/sheetStore'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const dir = mkdtempSync(join(tmpdir(), 'boardlab-blattnetz-')), file = join(dir, 'settings.json'); writeFileSync(file, '{}')
const part = (mpn: string, more: Partial<SheetPart>): SheetPart => ({ key: mpn.toUpperCase().replace(/[^A-Z0-9]/g, ''), mpn, refs: ['U1'], rank: 0, ...more })
try {
  const load = async (name: string, ps: SheetPart[], o: object) => { const l = new SheetLoader({ libDir: join(dir, 'lib'), settingsFile: file }, { store: new SheetStore(join(dir, name)), ...o }); l.ensure(ps); await l.done(); return { l, s: l.status(ps) } }
  const maker = await load('hersteller', [part('TPS54202DDCR', { maker: 'Texas Instruments' }), part('BAT54', { maker: 'STMicroelectronics' })], { catalog: async () => null })
  for (const x of maker.s.list) ok(x.state === 'da' && x.source === 'hersteller', `${x.mpn}: ${x.why ?? `${x.url}, ${x.pages} Seiten, ${x.values} Werte`}`)
  const vref = maker.l.store.get('TPS54202DDCR')?.values?.find(v => v.q === 'vref'); ok(!!vref?.typ && vref.page > 1 && !!vref.quote, `Referenzspannung mit Seite: ${vref?.typ} V, S. ${vref?.page}`)
  const cat = await load('katalog', [part('AO3400A', { lcsc: 'C20917' })], { makerUrls: () => [] })
  for (const x of cat.s.list) ok(x.state === 'da' && x.source === 'katalog', `${x.mpn} über den Teilekatalog: ${x.why ?? `${x.pages} Seiten, ${x.values} Werte`}`)
  const wrong = await load('falsch', [part('LM358', { maker: 'Texas Instruments' })], { catalog: async () => null, makerUrls: () => ['https://www.ti.com/lit/gpn/tps54202'] })
  ok(wrong.s.list[0].state === 'fehlt' && /Passt nicht/.test(wrong.s.list[0].why ?? ''), `fremdes PDF verworfen: ${wrong.s.list[0].why}`)
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung')
process.exit(failed ? 1 : 0)
