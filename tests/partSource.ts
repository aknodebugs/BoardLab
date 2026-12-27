// Bauteile holen mit nachgestellter Bibliothek: Aussetzer, Doppelpunkt im Namen, Erben im Kreis:  npx tsx tests/partSource.ts
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deleteUser, lcscPart, loadFootprint, loadSymbol, saveUser, splitId } from '../src/renderer/src/partSource'
import { defaultFpSpec } from '../src/core/library/fpgen'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const calls: { url: string; init?: RequestInit }[] = []
let answer: (url: string) => Response | Error = () => new Response('', { status: 404 })
globalThis.fetch = (async (u: string | URL, init?: RequestInit) => { calls.push({ url: String(u), init }); const r = answer(String(u)); if (r instanceof Error) throw r; return r }) as typeof fetch
const fpText = (name: string) => `(footprint "${name}" (version 20240108) (generator "x") (layer "F.Cu") (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask")))`
const symText = (...s: string[]) => `(kicad_symbol_lib (version 20231120) (generator "x") ${s.join(' ')})`
const why = (p: Promise<unknown>) => p.then(() => '', e => (e as Error).message)

const main = async () => {
  console.log('Footprint')
  answer = () => new TypeError('Failed to fetch')
  ok(await loadFootprint('R:A') === null, 'Netzlaufwerk weg: kein Footprint')
  answer = () => new Response('kaputt', { status: 503 })
  ok(await loadFootprint('R:A') === null, 'Bibliothek antwortet mit Fehler: kein Footprint')
  answer = () => new Response(fpText('A'))
  ok((await loadFootprint('R:A'))?.pads.length === 1, 'danach ist er wieder da – der Aussetzer hat sich nicht eingebrannt')
  answer = () => new Response('', { status: 404 }); calls.length = 0
  await loadFootprint('R:Fehlt'); await loadFootprint('R:Fehlt')
  ok(calls.length === 1, 'wirklich fehlend (404) wird nur einmal gefragt')
  ok(splitId('Lib:A:B').join('|') === 'Lib|A:B' && splitId('ohne').join('|') === '|ohne', 'nur am ersten Doppelpunkt geteilt')

  console.log('Symbol')
  answer = () => new Response(symText('(symbol "A" (extends "B"))', '(symbol "B" (extends "A"))'))
  ok(/erbt im Kreis \(A → B → A\)/.test(await why(loadSymbol('L:A'))), 'Erben im Kreis endet mit einer Meldung')
  answer = () => new TypeError('Failed to fetch')
  ok(/nicht erreichbar/.test(await why(loadSymbol('L:C'))), 'ohne Verbindung: verständlich auf Deutsch')
  answer = () => new Response('', { status: 500 })
  ok(/ließ sich nicht lesen \(Fehler 500\)/.test(await why(loadSymbol('L:C'))), 'Lesefehler heißt nicht „fehlt"')
  answer = () => new Response('', { status: 404 })
  ok(/fehlt in der Bibliothek/.test(await why(loadSymbol('L:C'))), 'fehlt nur, wenn es fehlt')

  console.log('Online und eigene')
  answer = () => new Response(JSON.stringify({ lcsc: null, easyeda: null })); calls.length = 0
  await lcscPart('C1&x=2#')
  ok(calls[0].url === '/ext/part?code=C1%26x%3D2%23', 'Bauteilnummer wird für die Adresse umgeschrieben')
  answer = () => new Response('{"ok":true}'); calls.length = 0
  await saveUser('fp', { ...defaultFpSpec('dual'), name: 'X' }); await deleteUser('fp', 'X')
  ok(calls.length === 2 && calls.every(c => c.init?.method === 'POST' && (c.init.headers as Record<string, string>)['Content-Type'] === 'application/json'), 'Aufträge tragen Content-Type: application/json')
  // Umbenannt: Unter dem alten Namen gibt es ihn nicht mehr, auch nicht bis zum Neustart
  let own = ['SOIC8']; answer = u => new Response(/user\/list/.test(u) ? JSON.stringify({ symbols: [], footprints: own.map(name => ({ ...defaultFpSpec('dual'), name })) }) : '{"ok":true}')
  await saveUser('fp', { ...defaultFpSpec('dual'), name: 'SOIC8' }); const had = await loadFootprint('Eigene:SOIC8')
  own = ['soic8']; await saveUser('fp', { ...defaultFpSpec('dual'), name: 'soic8' }, 'SOIC8')
  ok(!!had && await loadFootprint('Eigene:SOIC8') === null && !!await loadFootprint('Eigene:soic8'), 'umbenannter eigener Footprint: der alte Name liefert nichts mehr')
  // Ohne Angabe des alten Namens: Der Ordner kennt je Name nur eine Datei, gleich wie er geschrieben ist
  own = ['Buchse']; await saveUser('fp', { ...defaultFpSpec('dual'), name: 'Buchse' }); const alt = await loadFootprint('Eigene:Buchse')
  own = ['BUCHSE']; await saveUser('fp', { ...defaultFpSpec('dual'), name: 'BUCHSE' })
  ok(!!alt && await loadFootprint('Eigene:Buchse') === null && !!await loadFootprint('Eigene:BUCHSE'), 'überschrieben in anderer Schreibweise: der alte Stand ist weg')
  const dir = join(import.meta.dirname, '../src/renderer/src')
  const bare = readdirSync(dir).filter(f => /\.tsx?$/.test(f)).flatMap(f => readFileSync(join(dir, f), 'utf8').split('\n').filter(l => /method: 'POST'/.test(l) && !/Content-Type/.test(l)).map(l => f + ': ' + l.trim().slice(0, 80)))
  ok(!bare.length, `kein Auftrag der Oberfläche ohne diese Kopfzeile${bare.length ? ': ' + bare.join(' | ') : ''}`)
}
main().then(() => { console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0) })
