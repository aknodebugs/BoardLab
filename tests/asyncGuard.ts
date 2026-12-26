// Fehler, die erst nach einem await entstehen, und fremde Adressen:  npx tsx tests/asyncGuard.ts
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint } from '../src/core/model'
import { errText, Hush, landOn, Latest, Once, sameDoc } from '../src/renderer/src/asyncGuard'
import { webLink } from '../src/renderer/src/links'
import { PdfCache } from '../src/renderer/src/pdfCache'
import { learnedOf, localKey, localName, setupChoice, stepBefore, stepState, type SetupStep } from '../src/renderer/src/localModels'
import { swapMate } from '../src/renderer/src/mateSwap'
import { readRadius } from '../src/renderer/src/radiusInput'
import { landed, savePlan } from '../src/renderer/src/ownPartsRules'
import type { MateRef } from '../src/core/review/mate'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const later = <T,>(v: T, ms: number) => new Promise<T>(r => setTimeout(() => r(v), ms))

const conn = (ref: string, n: number, pitch = 2.54): Footprint => ({
  ref, value: 'Stecker', lib: 'Connector_PinHeader:X', at: { x: 10, y: 10 }, rot: 0, side: 'top', graphics: [], models: [],
  pads: Array.from({ length: n }, (_, i) => ({ num: String(i + 1), type: 'thru', shape: 'circle', at: { x: 10 + i * pitch, y: 10 }, local: { x: i * pitch, y: 0 }, size: { x: 1.7, y: 1.7 }, rot: 0, layers: ['*.Cu'], net: 0, drill: { d: 1 } }))
}) as unknown as Footprint
const withParts = (name: string, ...f: Footprint[]): Board => ({ ...emptyBoard(name), footprints: f })

const main = async () => {
  console.log('Alte Platine nach einem await')
  const a = withParts('A', conn('J1', 4), conn('J2', 2)), edited: Board = { ...a, footprints: [a.footprints[0], { ...a.footprints[1], ref: 'J9' }] }
  const other = withParts('A', conn('J1', 4))
  ok(sameDoc(a, a) && sameDoc(a, edited), 'bearbeitete Platine gilt als dasselbe Dokument')
  ok(!sameDoc(a, other), 'andere Datei mit gleichem Namen und gleichem Stecker gilt als anderes Dokument')
  const l = landOn(a, edited)
  ok('board' in l && l.board === edited, 'Ergebnis landet auf dem heutigen Stand, nicht auf dem beim Start')
  ok('why' in landOn(a, other) && 'why' in landOn(a, null), 'anderes Projekt oder geschlossene Ansicht: nicht schreiben, Grund nennen')

  console.log('Doppelter Klick')
  const once = new Once(); let n = 0
  const r = await Promise.all([once.run(async () => { await sleep(5); return ++n }), once.run(async () => ++n)])
  ok(n === 1 && r[0] === 1 && r[1] === undefined, 'der zweite Aufruf wird verworfen, solange der erste läuft')
  await once.run(() => { throw new Error('x') }).catch(() => undefined)
  ok(await once.run(() => 7) === 7, 'nach einem Fehler geht es wieder')

  console.log('Überholte Antworten')
  const q = new Latest(), got: string[] = []
  await Promise.all([q.ask(later('alt', 15), (v, f) => { if (f) got.push(v) }), q.ask(later('neu', 3), (v, f) => { if (f) got.push(v) })])
  ok(got.join() === 'neu', 'die langsame ältere Abfrage überschreibt die neuere nicht')
  const p = q.ask(later('Stand', 5), (v, f) => got.push(v + ':' + f)); q.event(); await p
  ok(got.at(-1) === 'Stand:false', 'ein Ereignis während der Abfrage ist neuer als ihre Antwort')
  const z = q.ask(later('zu', 3), v => got.push(v)); q.close(); await z
  ok(!got.includes('zu'), 'nach dem Schließen kommt nichts mehr')

  console.log('Beendetes Gespräch')
  const hush = new Hush(10); let session = 'alt'
  const event = (s: string) => { if (!hush.on) session = s }
  hush.cut(async () => { event('alt') }); session = ''   // „Angehalten." bringt die alte Sitzung mit
  await sleep(1); event('alt')
  ok(session === '' && hush.on, 'die letzte Meldung des alten Gesprächs bringt dessen Sitzung nicht zurück')
  await hush.settled(); event('neu')
  ok(session === 'neu' && !hush.on, 'danach zählt das neue Gespräch')
  hush.cut(() => { throw new Error('weg') }); await hush.settled()
  ok(!hush.on, 'ein Fehler beim Anhalten blockiert nichts')
  ok(errText(new Error("Error invoking remote method 'x:y': Error: Platte voll")) === 'Platte voll' && errText('nur Text') === 'nur Text', 'Fehlertext ohne technischen Vorspann')

  console.log('Fremde Adressen')
  ok(webLink('https://www.lcsc.com/a.pdf') === 'https://www.lcsc.com/a.pdf' && webLink('//x.example/a b') === 'https://x.example/a%20b', 'Webadresse, auch ohne Protokoll')
  ok(['javascript:alert(1)', ' JaVaScript:alert(1)', 'data:text/html,x', 'file:///c:/x', 'ms-settings:', 'https://www.lcsc.com@boese.example/', '', 'www.x.de', null, 7].every(u => webLink(u) === undefined), 'alles andere wird kein Verweis')
  const dir = join(import.meta.dirname, '../src/renderer/src'), mine = ['assistantPanel', 'onlinePanel', 'pdfPreview', 'wissenDialog', 'localSetup', 'datasheetPanel', 'libraryPanel', 'ownParts', 'matePanel']
  const open = mine.flatMap(f => [...readFileSync(join(dir, f + '.tsx'), 'utf8').matchAll(/href=\{([^}]+)\}/g)].map(m => m[1])).filter(h => !/^webLink\(|^link$/.test(h))
  ok(!open.length, `jeder Verweis aus Daten geht durch die Prüfung${open.length ? ': ' + open.join(' ') : ''}`)
  const raw = readdirSync(dir).filter(f => /\.tsx?$/.test(f) && f !== 'pdfLib.ts' && /from 'pdfjs-dist'/.test(readFileSync(join(dir, f), 'utf8')))
  ok(!raw.length && /isEvalSupported: false/.test(readFileSync(join(dir, 'pdfLib.ts'), 'utf8')), `PDF nur über die eine Stelle ohne Programmcode aus der Datei${raw.length ? ': ' + raw.join(' ') : ''}`)

  console.log('Geöffnete Datenblätter')
  const c = new PdfCache(100), pdf = (sha: string, size: number) => ({ sha, index: { pages: [] } as never, bytes: new Uint8Array(size) })
  c.put(pdf('rev-a', 40)); c.put(pdf('rev-b', 40))
  ok(c.get('rev-a')?.sha === 'rev-a' && !c.has('rev-c') && !c.get(undefined) && !c.has(''), 'nur dieselbe Datei (Prüfsumme) gilt als geladen, nicht dieselbe Teilenummer')
  c.put(pdf('rev-c', 40))
  ok(c.size === 2 && c.has('rev-a') && !c.has('rev-b'), 'am Limit fällt das am längsten ungenutzte weg')
  c.put(pdf('riese', 500)); ok(c.size === 1 && c.has('riese'), 'ein einzelnes großes bleibt nutzbar')

  console.log('Lokale Modelle: Server und Name')
  const s = (model: string, at: string) => ({ model, at }) as never
  ok(localKey('local:ollama:qwen3:4b') === 'ollama:qwen3:4b' && localName('local:ollama:qwen3:4b') === 'qwen3:4b' && localKey('sonnet') === '' && localName('') === '', 'Kennung aus der Auswahl')
  const view = { 'ollama:qwen3:4b': s('qwen3:4b', '2'), 'custom:qwen3:4b': s('qwen3:4b', '1'), 'qwen3:4b': s('qwen3:4b', '2'), 'alt:7b': s('alt:7b', '0') }
  ok(learnedOf(view, 'local:custom:qwen3:4b')?.at === '1', 'Lernstand dieses Servers, nicht der jüngste')
  ok(learnedOf(view, 'local:lmstudio:qwen3:4b') === undefined, 'Stand eines anderen Servers gilt hier nicht')
  ok(learnedOf(view, 'local:ollama:alt:7b')?.at === '0' && learnedOf(undefined, 'local:ollama:x') === undefined, 'Stand aus älterer Fassung (nur Modellname) gilt weiter')
  const srv = (id: string, ...models: string[]) => ({ id, name: id, base: '', models: models.map(name => ({ server: id, name, label: name })) })
  ok(setupChoice('qwen3:8b', [srv('ollama'), srv('custom', 'qwen3:8b')]) === 'local:custom:qwen3:8b', 'Ollama unter eigener Adresse wird als solche gewählt')
  ok(setupChoice('qwen3', [srv('custom', 'x'), srv('ollama', 'qwen3:latest')]) === 'local:ollama:qwen3:latest' && setupChoice('m', undefined) === 'local:ollama:m', 'üblicher Port und „:latest"')
  const steps: SetupStep[] = ['download', 'install', 'start', 'pull', 'test']; let at: SetupStep = 'check'
  for (const e of ['download', 'verify', 'install', 'start', 'pull', 'error'] as SetupStep[]) at = stepBefore(at, e)
  ok(steps.map(x => stepState(steps, x, at, 'error', true)).join() === 'ok,ok,ok,bad,', 'der fehlgeschlagene Schritt ist markiert, die davor sind erledigt')
  ok(steps.map(x => stepState(steps, x, at, 'done', false)).join() === 'ok,ok,ok,ok,ok' && stepState(steps, 'install', stepBefore('download', 'verify'), 'verify', false) === 'run', 'fertig und laufend')

  console.log('Gegenplatine tauschen')
  const here = withParts('Haupt', conn('J1', 4)), m: MateRef = { path: 'alt.kicad_pcb', name: 'Alt', ref: 'J1', otherRef: 'J5', mode: 'custom', map: { 1: '4', 2: '3' } }
  const same = swapMate(here, m, withParts('Neu', conn('J3', 4), conn('J5', 4)), 'neu.kicad_pcb', 'Neu')
  ok('mate' in same && same.mate.otherRef === 'J5' && same.mate.map === m.map && same.mate.path === 'neu.kicad_pcb' && !same.notes.length, 'neuere Fassung derselben Platine: Stecker und Zuordnung bleiben')
  const gone = swapMate(here, m, withParts('Neu', conn('J3', 4)), 'neu', 'Neu')
  ok('mate' in gone && gone.mate.otherRef === 'J3' && !gone.mate.map && gone.mate.mode === 'straight' && gone.notes.length === 2, 'Stecker gibt es nicht mehr: neuer Vorschlag, alte Zuordnung weg, beides gesagt')
  const small = swapMate(here, m, withParts('Neu', conn('J5', 3)), 'neu', 'Neu')
  ok('mate' in small && small.mate.otherRef === 'J5' && !small.mate.map, 'Zuordnung auf einen Pin, den es nicht gibt, fällt weg')
  ok('why' in swapMate(here, m, withParts('Leer'), 'x', 'Leer'), 'ohne Stecker: ablehnen statt alten Verweis behalten')

  console.log('Radius eintippen')
  const rad = (t: string, max = 5) => { const x = readRadius(t, max); return 'r' in x ? x.r : x.use ?? NaN }
  ok(rad('2,5') === 2.5 && rad('0') === 0 && rad(' 5 ') === 5, 'gültige Werte')
  ok(['', 'abc', '-2', '2,5x', '1..2', 'NaN', 'Infinity'].every(t => 'why' in readRadius(t, 5) && Number.isNaN(rad(t))), 'leer, Buchstaben und negativ werden abgelehnt')
  const big = readRadius('12', 3.4567)
  ok('why' in big && big.use === 3.45, 'zu groß: abgelehnt, das Höchste wird vorgeschlagen')

  console.log('Eigene Bauteile: Name')
  ok(savePlan('SOIC8', 'soic8', ['soic8']).replaces === undefined && savePlan('SOIC8', 'soic8', ['soic8']).drop === undefined && savePlan('SOIC-8', 'soic8', ['soic8']).drop === 'soic8', 'nur die Schreibweise geändert: kein fremdes Bauteil betroffen, und gelöscht wird nichts')
  ok(savePlan('SOIC8', '', ['soic8']).replaces === 'soic8' && savePlan('SOIC8', 'DIP8', ['DIP8', 'soic8']).replaces === 'soic8', 'neues oder umbenanntes auf vorhandenen Namen in anderer Schreibweise: vorher fragen')
  ok(!savePlan('X1', 'X1', ['X1', 'X2']).replaces && !savePlan('X1', 'X1', ['X1']).drop && savePlan('X2', 'X1', ['X1', 'X2']).replaces === 'X2', 'unverändert speichern fragt nicht, auf ein anderes umbenennen schon')
  ok(landed('SOIC8', ['SOIC8']) && !landed('SOIC8', ['soic8']), 'gespeichert ist es erst, wenn es in der Liste steht')
}
main().then(() => { console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0) })
