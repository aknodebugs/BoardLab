// Mitgelieferte Grundbibliothek (resources/grundbibliothek, erzeugt mit tools/grundbibliothek.ts):
//  1. jede Kennung, die Bausteine, Entwurf, Prüfpunkte, Passermarken und Demo-Platinen verwenden, ist darin auflösbar,
//  2. mit ihr allein laufen typische Aufträge über die Sitzung durch: plan_design → build_design → score_design,
//  3. ohne BOARDLAB_LIB, ohne Einstellungen und ohne volle Bibliothek liefert libraryDir() die Grundbibliothek.
//   npx tsx tests/grundbibliothek.ts
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import {
  fpFromRow, fpPath, KICAD_FP_DIR, KICAD_SYM_DIR, mergeExtends, parseKicadFootprint, parseKicadSymbols, symFromRow, symPath,
  type FpRow, type LibIndexFile, type LibSymbol, type SymEntry, type SymRow
} from '../src/core/library/kicadLib'
import { BLOCKS, insertBlock, type CircuitBlock } from '../src/core/schematic/blocks'
import { emptySchematic } from '../src/core/schematic/schematic'
import { busProtectBlock, buttonBlock, inputBlock, preampBlock, protectBlock, pwrledBlock, signalBlock, smaBlock, vsenseBlock } from '../src/core/design/extras'
import { connectorBlock } from '../src/core/design/plan'
import { collectRefs, ROOT } from '../tools/grundbibliothekRefs'
import { reduceSymbolFile } from '../tools/grundbibliothek'
import { findGrundbibliothek, GRUND_MARKER, isGrundbibliothek, libraryDataDir } from '../src/net/grundbibliothek'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const GRUND = resolve(ROOT, 'resources', 'grundbibliothek')
if (!existsSync(join(GRUND, 'index', 'symbols.json'))) { console.log('FEHLER: Grundbibliothek fehlt – npx tsx tools/grundbibliothek.ts'); process.exit(1) }

// ---------- Aufbau ----------
const symIdx = JSON.parse(readFileSync(join(GRUND, 'index', 'symbols.json'), 'utf8')) as LibIndexFile<SymRow>
const fpIdx = JSON.parse(readFileSync(join(GRUND, 'index', 'footprints.json'), 'utf8')) as LibIndexFile<FpRow>
const du = (d: string): number => readdirSync(d, { withFileTypes: true }).reduce((n, f) => n + (f.isDirectory() ? du(join(d, f.name)) : statSync(join(d, f.name)).size), 0)
const size = du(GRUND)
console.log(`Grundbibliothek: ${symIdx.items.length} Symbole, ${fpIdx.items.length} Footprints, ${(size / 1024 / 1024).toFixed(2)} MB`)
ok(symIdx.v === 1 && fpIdx.v === 1 && symIdx.items.every(r => r.length === 9) && fpIdx.items.every(r => r.length === 8), 'Suchindex im Format der vollen Bibliothek (v1, Zeilen mit 9 bzw. 8 Feldern)')
ok(!!symIdx.grund && !!fpIdx.grund && symIdx.grund.symbols > 10000 && fpIdx.grund.footprints > 10000, `Index trägt die Kennzeichnung „grund" mit dem Umfang der vollen Bibliothek (${symIdx.grund?.symbols} Symbole)`)
ok(isGrundbibliothek(GRUND) && existsSync(join(GRUND, GRUND_MARKER)) && existsSync(join(GRUND, 'LIESMICH.md')), 'Kennzeichen-Datei und LIESMICH.md vorhanden')
ok(existsSync(join(GRUND, KICAD_SYM_DIR, 'LICENSE.md')) && existsSync(join(GRUND, KICAD_FP_DIR, 'LICENSE.md')) && /CC-BY-SA 4\.0/.test(readFileSync(join(GRUND, KICAD_SYM_DIR, 'LICENSE.md'), 'utf8')), 'KiCad-Lizenz (CC-BY-SA 4.0 mit Ausnahme) liegt bei')
ok(fpIdx.items.every(r => r[7] === 0) && !existsSync(join(GRUND, 'kicad-packages3D-master')), 'keine 3D-Modelle (has3d = 0, kein 3D-Ordner)')
ok(size < 5 * 1024 * 1024, `kleiner als 5 MB (${(size / 1024 / 1024).toFixed(2)} MB)`)

// ---------- 1. Jede verwendete Kennung ist auflösbar ----------
const sym = new Map<string, SymEntry>(symIdx.items.map(r => { const e = symFromRow(r); return [`${e.lib}:${e.name}`, e] }))
const fps = new Set(fpIdx.items.map(r => { const e = fpFromRow(r); return `${e.lib}:${e.name}` }))
const symCache = new Map<string, LibSymbol>()
function loadSym(id: string): LibSymbol {
  if (symCache.has(id)) return symCache.get(id)!
  const e = sym.get(id) as SymEntry | undefined
  if (!e) throw new Error('nicht im Index')
  const f = join(GRUND, symPath(e))
  if (!existsSync(f)) throw new Error('Datei fehlt: ' + symPath(e))
  let s = parseKicadSymbols(readFileSync(f, 'utf8')).find(x => x.name === e.name)
  if (!s) throw new Error('nicht in ' + symPath(e))
  if (s.extends) s = mergeExtends(s, loadSym(`${e.lib}:${s.extends}`))
  symCache.set(id, s); return s
}
function fpOk(id: string): string {
  const i = id.indexOf(':'), lib = id.slice(0, i), name = id.slice(i + 1), f = join(GRUND, fpPath(lib, name))
  if (!fps.has(id)) return 'nicht im Index'
  if (!existsSync(f)) return 'Datei fehlt'
  try { return parseKicadFootprint(readFileSync(f, 'utf8'), lib).footprint.pads.length ? '' : 'keine Pads' } catch (e) { return (e as Error).message }
}
const symOk = (id: string) => { try { const s = loadSym(id); return s.pins.length ? '' : 'keine Pins' } catch (e) { return (e as Error).message } }

const refs = collectRefs()
const badSym = [...refs.symbols].map(id => [id, symOk(id)]).filter(x => x[1])
const badFp = [...refs.footprints].map(id => [id, fpOk(id)]).filter(x => x[1])
const badLoose = [...refs.loose].filter(id => symOk(id) && fpOk(id))
ok(badSym.length === 0, `${refs.symbols.size} Symbole aus Bausteinen und Entwurf auflösbar (samt Elternsymbolen)` + badSym.map(([id, w]) => ` · ${id}: ${w} (${refs.origin.get(id)})`).join(''))
ok(badFp.length === 0, `${refs.footprints.size} Footprints aus Bausteinen, Entwurf, Prüfpunkten, Passermarken und Demo-Platinen auflösbar` + badFp.map(([id, w]) => ` · ${id}: ${w} (${refs.origin.get(id)})`).join(''))
ok(badLoose.length === 0, `${refs.loose.size} weitere Kennungen aus dem Quelltext auflösbar (${[...refs.loose].join(', ')})` + badLoose.map(id => ` · ${id} (${refs.origin.get(id)})`).join(''))
const power = symIdx.items.filter(r => r[0] === 'power')
ok(power.length > 50 && ['GND', 'VCC', '+3V3', '+5V', '+12V', '+24V', 'VBUS', 'PWR_FLAG'].every(n => !symOk('power:' + n)), `Versorgungssymbole vollständig (${power.length}, u. a. GND, +3V3, +5V, +24V, VBUS, PWR_FLAG)`)
// Elternsymbole liegen im Index (Bibliotheksfenster und Sitzung lösen „extends" über den Index auf)
const orphans = [...sym.values()].filter(e => e.ext && !sym.has(`${e.lib}:${e.ext}`))
ok(orphans.length === 0, 'jedes Elternsymbol (extends) steht selbst im Index' + orphans.map(e => ` · ${e.lib}:${e.name} → ${e.ext}`).join(''))
// Vorgesehene Footprints der Symbole: wo die volle Bibliothek einen nennt, bringt die Grundbibliothek ihn mit
const fpOfSym = [...sym.values()].filter(e => e.footprint && !fps.has(e.footprint) && e.lib !== 'power')
ok(fpOfSym.length === 0, 'vorgesehene Footprints der enthaltenen Symbole sind dabei' + fpOfSym.map(e => ` · ${e.lib}:${e.name} → ${e.footprint}`).join(''))

// Jeder Baustein lässt sich mit den Symbolen der Grundbibliothek einsetzen (Pinnamen passen)
{
  const all: CircuitBlock[] = [...BLOCKS, pwrledBlock(), buttonBlock(), signalBlock(), preampBlock(), smaBlock(), inputBlock(12), inputBlock(24), busProtectBlock(),
    protectBlock(5, 0.5), protectBlock(24, 0.5), protectBlock(24, 3), vsenseBlock(24), connectorBlock('j', 'J', 'terminal', ['A', 'B', 'GND']), connectorBlock('h', 'H', 'header', ['A', 'B', 'C', 'GND'])]
  const bad: string[] = []
  for (const b of all) {
    try {
      const defs = new Map(b.parts.map(p => [p.symbol, loadSym(p.symbol)] as const))
      insertBlock(emptySchematic(), b, defs)
    } catch (e) { bad.push(`${b.id}: ${(e as Error).message}`) }
  }
  ok(bad.length === 0, `${all.length} Bausteine mit den Symbolen der Grundbibliothek eingesetzt` + bad.map(x => ' · ' + x).join(''))
}

// Verkleinerte Symboldatei (für große Sammeldateien): parseKicadSymbols liest sie, nur die gewünschten Symbole bleiben
{
  const r = readFileSync(join(GRUND, symPath(sym.get('Device:R')!)), 'utf8'), c = readFileSync(join(GRUND, symPath(sym.get('Device:C')!)), 'utf8')
  const body = (t: string) => t.slice(t.indexOf('\t(symbol '), t.lastIndexOf(')')).trimEnd()
  const lib = r.slice(0, r.indexOf('\t(symbol ')) + body(r) + '\n' + body(c) + '\n)\n'
  ok(parseKicadSymbols(lib).map(s => s.name).join(',') === 'R,C', 'Sammeldatei aus zwei Symbolen gelesen')
  const small = reduceSymbolFile(lib, new Set(['C'])), got = parseKicadSymbols(small)
  ok(got.length === 1 && got[0].name === 'C' && got[0].pins.length === 2 && small.startsWith('(kicad_symbol_lib'), 'reduceSymbolFile: gültige .kicad_sym mit nur Device:C (2 Pins)')
}

// ---------- 3. Rückfall ----------
const tmp = mkdtempSync(join(tmpdir(), 'grund-'))
const savedEnv = process.env.BOARDLAB_LIB
delete process.env.BOARDLAB_LIB
const { libraryDir, setAppLibraryDir, Session } = await import('../src/mcp/session')
{
  const settings = join(tmp, 'BoardLab', 'settings.json'), near = join(tmp, 'BoardLab-Bibliothek')
  ok(resolve(libraryDir({ settingsFile: settings, near })) === GRUND, 'ohne BOARDLAB_LIB, ohne Einstellungen und ohne volle Bibliothek: Grundbibliothek')
  // Reihenfolge bleibt: gemerkter Ordner und volle Bibliothek neben dem Projekt gehen vor
  const fake = join(tmp, 'Voll')
  for (const f of ['symbols.json', 'footprints.json']) { mkdirp(join(fake, 'index')); writeFileSync(join(fake, 'index', f), '{"v":1,"built":"","items":[]}') }
  ok(resolve(libraryDir({ settingsFile: settings, near: fake })) === resolve(fake), 'volle Bibliothek neben dem Projekt hat Vorrang vor der Grundbibliothek')
  mkdirp(join(tmp, 'BoardLab')); writeFileSync(settings, JSON.stringify({ libraryDir: fake }))
  ok(resolve(libraryDir({ settingsFile: settings, near })) === resolve(fake), 'gemerkter Ordner hat Vorrang vor der Grundbibliothek')
  process.env.BOARDLAB_LIB = near
  ok(resolve(libraryDir({ settingsFile: settings, near: fake })) === resolve(near), 'BOARDLAB_LIB hat weiterhin Vorrang')
  delete process.env.BOARDLAB_LIB
  // Desktop-Anwendung: der Ordner des Hauptprozesses gilt auch für den Assistenten (gleiche Sitzung im selben Prozess)
  setAppLibraryDir(fake)
  ok(resolve(libraryDir({ settingsFile: settings, near })) === resolve(fake), 'Ordner des Hauptprozesses (setAppLibraryDir) gilt für die Sitzung')
  setAppLibraryDir('')
  ok(findGrundbibliothek(ROOT) === GRUND && findGrundbibliothek(join(tmp, 'nirgends')) === '', 'findGrundbibliothek: im Projekt gefunden, anderswo nicht')
  const data = libraryDataDir(GRUND, settings)
  ok(!resolve(data).startsWith(GRUND) && resolve(data) === resolve(join(tmp, 'BoardLab', 'bibliothek-daten')) && libraryDataDir(fake, settings) === fake,
    'Online-Zwischenspeicher und eigene Bauteile bei der Grundbibliothek neben den Einstellungen, bei der vollen Bibliothek wie bisher')
  const full = resolve(ROOT, '..', 'BoardLab-Bibliothek')
  if (existsSync(join(full, 'index', 'symbols.json'))) ok(!isGrundbibliothek(full), 'die volle Bibliothek gilt nicht als Grundbibliothek')
}
if (savedEnv === undefined) delete process.env.BOARDLAB_LIB; else process.env.BOARDLAB_LIB = savedEnv

// ---------- 2. Entwurf über die Sitzung allein mit der Grundbibliothek ----------
process.env.BOARDLAB_LIB = GRUND
{
  const cases: [string, string, string[]][] = [
    ['ESP32 + CAN + Relais 24 V', 'ESP32 mit CAN-Bus und 2 Relais, Versorgung 24 V', ['can', 'lowside']],
    ['USB-C + LDO + LED', 'USB-C-Versorgung, 3,3 V über LDO und 2 Status-LEDs', ['usbc', 'led']],
    ['Motortreiber', 'ESP32 mit Motortreiber für 2 DC-Motoren, Versorgung über USB-C', ['motor']],
    ['Akku + I²C', 'Li-Ion-Akku mit Laderegler, ESP32 und I²C-Sensor', ['lipo']]
  ]
  for (const [title, text, want] of cases) {
    const s = new Session(), t0 = Date.now()
    try {
      const plan = s.planDesign({ text, detail: true }) as unknown as { blocks: { id: string }[]; blocking?: string[] }
      const ids = plan.blocks.map(b => b.id)
      ok(want.every(w => ids.some(i => i === w || i.startsWith(w + '_'))) && !plan.blocking?.length, `${title}: Plan mit ${ids.length} Bausteinen (${ids.join(', ')})`)
      const built = s.buildDesign({ approval: 'decide' }) as unknown as { parts: number; routing?: { open_after: number } }
      const score = s.scoreDesign({}) as unknown as { score: number; grade: string; gates: unknown[] }
      ok(built.parts > 5 && typeof score.score === 'number',
        `${title}: gebaut (${built.parts} Bauteile, offen nach Verlegen ${built.routing?.open_after ?? '–'}), Bewertung ${score.score} (${score.grade}) in ${Math.round((Date.now() - t0) / 1000)} s`)
    } catch (e) { ok(false, `${title}: ${(e as Error).message}`) }
  }
  // Bausteine einzeln (place_block) und weitere Werkzeuge, die die Bibliothek brauchen
  const s = new Session()
  s.newProject({ name: 'Bausteine', width: 120, height: 100 })
  const placeBad: string[] = []
  for (const b of BLOCKS) try { s.placeBlock({ id: b.id }) } catch (e) { placeBad.push(`${b.id}: ${(e as Error).message}`) }
  ok(placeBad.length === 0, `place_block für alle ${BLOCKS.length} Bausteine` + placeBad.map(x => ' · ' + x).join(''))
  const sync = s.syncToBoard()
  ok(sync.missing_footprint.length === 0 && sync.placed.length > 40, `sync_to_board: ${sync.placed.length} Bauteile, kein Footprint fehlt`)
  const part = s.schematicAddPart({ symbol: 'Device:R', value: '10k', footprint: 'Resistor_SMD:R_0603_1608Metric' })
  ok(part.pins.length === 2, 'schematic_add_part Device:R mit Footprint')
  ok(s.getSymbol({ id: 'power:GND' }).pins.length === 1 && s.getFootprint({ id: 'TestPoint:TestPoint_Pad_D1.5mm' }).pads.length === 1, 'get_symbol power:GND, get_footprint Prüfpunkt')
  ok(s.searchLibrary({ query: 'ESP32', kind: 'symbol' }).total >= 1 && s.searchLibrary({ query: '0603', kind: 'footprint' }).total >= 2, 'search_library findet die Teile der Bausteine')
  let msg = ''
  try { s.getSymbol({ id: 'MCU_ST_STM32H7:STM32H743VITx' }) } catch (e) { msg = (e as Error).message }
  ok(/Grundbibliothek/.test(msg) && /volle/.test(msg), 'fehlendes Bauteil: Meldung nennt die Grundbibliothek und den Weg zur vollen Bibliothek')
}
if (savedEnv === undefined) delete process.env.BOARDLAB_LIB; else process.env.BOARDLAB_LIB = savedEnv
rmSync(tmp, { recursive: true, force: true })

function mkdirp(d: string) { mkdirSync(d, { recursive: true }) }

console.log(fails ? `\n${fails} Fehler` : '\nAlles in Ordnung.')
process.exit(fails ? 1 : 0)
