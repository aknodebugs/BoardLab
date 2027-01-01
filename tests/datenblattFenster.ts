// Datenblätter im Fenster: neu gelesene Werte und anderswo entfernte Blätter kommen an, auch bei gleichem Datum. Der Hauptprozess ist nachgestellt.
//   npx tsx tests/datenblattFenster.ts
import { readdirSync, readFileSync } from 'node:fs'
import { takeSheets, sheetOf, type SheetFacts } from '../src/core/datasheet/facts'
import { deratingChecks } from '../src/core/review/derating'
import { schaltung } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
let tick = () => {}, state: 'da' | 'fehlt' = 'da', fact: SheetFacts
const g = globalThis as unknown as { window: unknown; fetch: unknown }
g.window = { setTimeout: (f: () => void) => { tick = f; return 1 }, clearTimeout: () => {} }
g.fetch = async (u: string) => ({ ok: true, status: 200, json: async () => /facts/.test(u) ? { facts: state === 'da' ? [fact] : [] } : { list: [{ key: fact.key, mpn: fact.mpn, refs: ['Q1'], state, at: fact.at }], total: 1, have: 1, running: false, busy: 0, unnamed: 0, auto: true } })
const { watchSheets } = await import('../src/renderer/src/sheetStore')
const b = schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+24V 2:GND'], ['Q1', 'ZXN4711', 'Package_TO_SOT_SMD:SOT-23', '1/G:G 2/S:GND 3/D:+24V']]); b.footprints[1].props = { MPN: 'ZXN4711' }
const blatt = (at: string, max: number): SheetFacts => ({ key: 'ZXN4711', mpn: 'ZXN4711', sha: 'a'.repeat(64), source: 'hersteller', at, match: { level: 'genau', found: 'ZXN4711', page: 1 }, values: [{ q: 'vds', unit: 'V', name: 'vds', max, page: 2, quote: 'VDS', conf: 'hoch', sec: 'abs' }] })
const wait = () => new Promise(r => setTimeout(r, 40)), limit = () => { const x = deratingChecks(b).find(x => x.rule === 'derate-vds')!; return x.state === 'unknown' ? undefined : x.limit }
fact = blatt('T1', 60); watchSheets(b); await wait(); ok(limit() === 60, 'Blatt kommt nach dem Öffnen: Grenze 60 V')
fact = blatt('T2', 20); tick(); await wait(); ok(limit() === 20, 'neu gelesen: Grenze 20 V')
state = 'fehlt'; tick(); await wait(); ok(limit() === undefined, 'anderswo entfernt: Der Wert gilt nicht weiter')
state = 'da'; fact = blatt('T2', 20); tick(); await wait(); ok(limit() === 20, 'wieder da, gleiches Datum: gilt wieder')

console.log('Bauteildaten an die Hintergrund-Threads')
{
  // Jeder Thread, der die Nachricht mit den Bauteildaten bekommen kann, muss sie als Erstes selbst abfangen: Sonst hielte er sie für einen Auftrag
  const dir = new URL('../src/renderer/src/', import.meta.url), files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f)), text = (f: string) => readFileSync(new URL(f.replace(/\\/g, '/'), dir), 'utf8'), fed = new Set<string>(), all = new Set<string>()
  for (const f of files) { const t = text(f), l = [...t.matchAll(/new Worker\(new URL\('[./]*(\w+)\.ts'/g)].map(m => m[1]); for (const w of l) { all.add(w); if (/\bfeed\(/.test(t)) fed.add(w) } }
  const first = (w: string) => text(w + '.ts').match(/^import (?!type )[^\n]*/m)?.[0] ?? '', bad = [...fed].filter(w => !/^import '\.\/partDataIn'/.test(first(w)))
  ok(fed.size >= 9 && !bad.length, `${fed.size} von ${all.size} Threads bekommen Bauteildaten, alle nehmen sie zuerst entgegen${bad.length ? `: nicht ${bad.join(', ')}` : ''}`)
  const t = Object.assign(new EventTarget(), {}), jobs: unknown[] = []; (globalThis as unknown as { self: unknown }).self = t; takeSheets([])
  await import('../src/renderer/src/partDataIn'); t.addEventListener('message', e => jobs.push((e as MessageEvent).data))
  t.dispatchEvent(new MessageEvent('message', { data: { partData: { notes: [], sheets: [blatt('T3', 40)] } } })); ok(!jobs.length && sheetOf(b.footprints[1])?.at === 'T3', 'die Nachricht erreicht den Auftragsempfänger nicht, das Blatt ist da')
  t.dispatchEvent(new MessageEvent('message', { data: { id: 1 } })); t.dispatchEvent(new MessageEvent('message', { data: null })); ok(jobs.length === 2, 'Aufträge kommen unverändert an')
}
console.log(failed ? `${failed} FEHLER` : 'alles in Ordnung'); process.exit(failed ? 1 : 0)
