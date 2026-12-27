// Was die Oberfläche bei Fehlern im Hintergrund tut: Aufträge an Threads, Antworten auf schnelle Klicks, leere Platinen.
//   npx tsx tests/uiRobust.ts
import './fixtures/heim'
import { readdirSync, readFileSync } from 'node:fs'
import { Later, loadRest } from '../src/renderer/src/later'
import { brokenParts, dropBroken, exportBlockers, safeDrc } from '../src/renderer/src/safeDrc'
import { stepCounts } from '../src/renderer/src/statusJob'
import { verdictView } from '../src/renderer/src/verdictJob'
import { swapSaving } from '../src/renderer/src/swapText'
import { Asked, sendJob } from '../src/renderer/src/workerJob'
import { recall, remember } from '../src/renderer/src/store'
import { readInputs, withInputs, writeInputs } from '../src/renderer/src/boardInputs'
import { boardOrigin } from '../src/renderer/src/layout/origin'
import { faceGeometry, plainShape } from '../src/renderer/src/three/layers'
import { docTracker } from '../src/assistant/entwurf'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const thrown = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }

console.log('Auftrag an einen Thread')
{
  const fake = (post: () => void) => ({ ended: 0, onmessage: (() => undefined) as Worker['onmessage'], onerror: null as Worker['onerror'], onmessageerror: null as Worker['onmessageerror'], postMessage: post, terminate() { this.ended++ } })
  const whys: string[] = [], tell = (t: string) => { whys.push(t) }
  const clone = fake(() => { throw new DOMException('could not be cloned', 'DataCloneError') }); sendJob(clone, {}, tell)
  ok(whys.length === 1 && /nicht übergeben.*could not be cloned/.test(whys[0]) && clone.ended === 1 && !clone.onmessage, 'nicht übertragbar: gemeldet, Thread beendet')
  const crash = fake(() => undefined); sendJob(crash, {}, tell)
  ok(whys.length === 1 && crash.ended === 0 && !!crash.onmessage, 'läuft: keine Meldung')
  const err = crash.onerror as unknown as (e: { message: string }) => void, bad = crash.onmessageerror as unknown as () => void
  err({ message: '' })
  ok(whys.length === 2 && /gescheitert/.test(whys[1]) && crash.ended === 1 && !crash.onerror && !crash.onmessageerror, 'Absturz ohne Text: genau eine Meldung, danach keine mehr')
  const broken = fake(() => undefined); sendJob(broken, {}, tell); (broken.onmessageerror as unknown as () => void)(); void bad
  ok(whys.length === 3 && /beschädigt/.test(whys[2]) && broken.ended === 1, 'unlesbare Antwort: gemeldet')
}

console.log('Fragen und Antworten')
{
  const a = new Asked<string>(), got: string[] = []
  const one = a.add('file', r => got.push('A.gbr=' + r), true), two = a.add('file', r => got.push('B.gbr=' + r), true)
  a.answer(one, 'Inhalt A'); a.answer(two, 'Inhalt B')
  ok(got.join() === 'A.gbr=Inhalt A,B.gbr=Inhalt B' && a.size === 0, 'zwei schnelle Klicks auf „Speichern": jede Datei bekommt ihren eigenen Inhalt')
  const old = a.add('preview', () => got.push('alt')), now = a.add('preview', () => got.push('neu'))
  ok(!a.answer(old, '') && a.answer(now, '') && !a.answer(now, '') && got.at(-1) === 'neu', 'Vorschau: nur die jüngste zählt, und nur einmal')
  a.add('x', () => got.push('nie')); a.clear(); ok(a.size === 0 && !a.answer(5, ''), 'nach dem Aufräumen kommt nichts mehr an')
}

console.log('Prüfstand: zu welchem Projekt gehört das Ausprobierte?')
{
  const load = () => importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())), d = docTracker('t'), a = load(), b = load()
  const edited: Board = { ...a, footprints: a.footprints.map((f, i) => i ? f : { ...f, value: 'anders' }) }
  const first = d.seen(a)
  ok(a.name === b.name && a.footprints.length === b.footprints.length && d.seen(edited) === first && d.seen(b) !== first, 'Bearbeiten bleibt dasselbe Projekt, ein zweites mit gleichem Namen und gleich vielen Bauteilen ist ein anderes')
}

console.log('Leere Platine und gesperrter Speicher')
{
  const e = emptyBoard('leer'), none: Board = { ...e, outline: [], bbox: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity } }, some: Board = { ...e, outline: [], bbox: { minX: 2, minY: 3, maxX: 12, maxY: 8 } }
  ok(plainShape(none).getPoints().every(p => Number.isFinite(p.x) && Number.isFinite(p.y)) && Math.abs(Math.min(...plainShape(some).getPoints().map(p => p.y)) + 8) < 1e-9, '3D-Form ohne Umriss: umschließendes Rechteck statt Absturz')
  const g = globalThis as { localStorage?: unknown }, was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem() { throw new Error('gesperrt') }, setItem() { throw new Error('voll') } } })
  // Röntgenbild und Lagenauszug rechnen die Bildlage aus demselben Rechteck
  const flat: Board = { ...some, bbox: { minX: 2, minY: 3, maxX: 12, maxY: 3 } }
  const half = [NaN, Infinity, -Infinity].flatMap(v => (['minX', 'minY', 'maxX', 'maxY'] as const).map(k => ({ ...some, bbox: { ...some.bbox, [k]: v } }))); ok(half.every(b => [...faceGeometry(b).attributes.position.array, ...faceGeometry(b).attributes.uv.array].every(Number.isFinite)), 'eine unbrauchbare Seite des Hüllrechtecks genügt für die Ersatzfläche')
  ok([none, some, flat].every(b => [...faceGeometry(b).attributes.uv.array].every(Number.isFinite)) && [...faceGeometry(some).attributes.uv.array].every(v => v > -1e-6 && v < 1 + 1e-6), 'Bildlage auf der Platine bleibt eine Zahl, auch ohne Umriss und ohne Höhe')
  let threw = false; try { remember('a', 'b') } catch { threw = true }
  ok(!threw && recall('a') === null, 'voller oder gesperrter Speicher hält nichts auf')
  // ganz gesperrt (Browser mit abgeschalteten Webseitendaten): schon der Griff nach localStorage wirft
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('gesperrt', 'SecurityError') } })
  ok(!thrown(() => { readInputs(some); writeInputs(some, { power: '{"R1":1}' }, 1); withInputs(some); boardOrigin() }) && recall('a') === null, 'gesperrte Webseitendaten: Platine öffnen, Eingaben merken und speichern gehen trotzdem')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'quatsch' } }); ok(boardOrigin() === 'bl', 'unbekannter Nullpunkt: Ecke links unten')
  const dir = 'src/renderer/src', src = (readdirSync(dir, { recursive: true }) as string[]).map(f => f.replace(/\\/g, '/')).filter(f => /\.tsx?$/.test(f)).map(f => [f, readFileSync(`${dir}/${f}`, 'utf8')] as const)
  const raw = src.flatMap(([f, t]) => t.split(/\r?\n/).filter(l => /localStorage\.\w+Item\(/.test(l) && !/\btry\b/.test(l) && !/^const HERE: Store/.test(l)).map(l => f + ': ' + l.trim().slice(0, 80)))
  ok(!raw.length, `kein ungeschützter Zugriff auf den Speicher${raw.length ? ': ' + raw.join(' | ') : ''}`)
  // Strg+Z am Fenster: Jeder Schritt, der es selbst behandelt, muss offene Dialoge beachten
  const undo = src.filter(([, t]) => /window\.addEventListener\('keydown'/.test(t) && /k ===? 'z'|k !== 'z'|\[zy\]/.test(t)).filter(([f]) => f !== 'fieldTable.tsx'), blind = undo.filter(([, t]) => (t.match(/k ===? 'z'|k !== 'z'|\[zy\]/g) ?? []).length > (t.match(/querySelector\('\.dlgback'\)/g) ?? []).length)
  ok(undo.length >= 5 && !blind.length, `Strg+Z hinter einem offenen Dialog ändert nichts (${undo.length} Ansichten)${blind.length ? ': ' + blind.map(x => x[0]).join(', ') : ''}`)
  if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete g.localStorage
}
console.log('Ansichten nachladen')
{
  const n = { c: 0 }, l = new Later(async () => { if (!n.c++) throw new Error('Datei fehlt'); return 'da' })
  const both = await Promise.allSettled([l.get(), l.get()])
  ok(both.every(r => r.status === 'rejected') && Number(n.c) === 1 && l.value === undefined && await l.get() === 'da' && await l.get() === 'da' && l.value === 'da' && Number(n.c) === 2, 'Ladefehler: beim nächsten Mal ein neuer Versuch, danach nie wieder laden')
  const order: string[] = [], one = (k: string, bad = false) => new Later<unknown>(async () => { order.push(k); if (bad) throw new Error('x') })
  await loadRest([one('a'), one('b', true), one('c')], async () => { order.push('.') })
  ok(order.join('') === '.a.b.c', 'Rest nacheinander in Ruhe, ein Fehler hält die übrigen nicht auf')
  order.length = 0; const late = await loadRest([one('a')]).then(() => '', e => (e as Error).message)
  ok(!late && order.join('') === 'a', `Browser ohne requestIdleCallback lädt trotzdem nach${late ? ': ' + late : ''}`)
}
{
  // Eine CSS-Datei, die hier fehlt, käme erst mit ihrer Ansicht – hinter styles.css, mit anderem Aussehen je nach Reihenfolge des Öffnens
  const dir = 'src/renderer/src', list = [...readFileSync(`${dir}/allStyles.ts`, 'utf8').matchAll(/^import '\.\/(.+\.css)'/gm)].map(m => m[1])
  const there = (readdirSync(dir, { recursive: true }) as string[]).map(f => f.replace(/\\/g, '/')).filter(f => f.endsWith('.css'))
  ok(there.length > 20 && there.every(f => list.includes(f)) && list.length === there.length && list.at(-1) === 'styles.css', `alle ${there.length} CSS-Dateien stehen in fester Reihenfolge, styles.css zuletzt`)
  const eager = readFileSync(`${dir}/App.tsx`, 'utf8').split(/\r?\n/).filter(l => /^import (?!type)/.test(l) && /'\.\/(layoutView|schematicView|bomPanel|bench\/workbench|measurePanel|emcPanel|libraryPanel|calcPanel|help\/HelpView|help\/Tour|datasheetPanel)'/.test(l))
  ok(!eager.length, `nachgeladene Ansichten sind nirgends doch fest eingebunden${eager.length ? ': ' + eager.join(' ') : ''}`)
}
console.log('Ersparnis beim Tausch')
{
  const usd = (v: number) => v + ' $'
  ok(swapSaving({ partsDelta: -1, saving: 2, feeSaved: 3, unit: 1 }, usd, true).head === '2 $' && swapSaving({ saving: 3, feeSaved: 3, unit: 1 }, usd, false).head === 'unbekannt', 'ohne Preis steht „unbekannt" statt der Gebühr')
  ok(swapSaving({ saving: 3, feeSaved: 3, unit: 1 }, usd, false).open === 'Preis bisher unbekannt, 3 $ Gebühr entfiele' && swapSaving({ saving: 0, feeSaved: 0 }, usd, true).open === 'Preis des Ersatzteils unbekannt' && swapSaving({ saving: 0, feeSaved: 0 }, usd, false).open === 'Beide Preise unbekannt', 'genannt wird, welcher Preis fehlt')
}
console.log('Unbrauchbare Maße')
{
  const demo = await importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const layer = demo.copperLayers[0], net = demo.tracks[0].net, plus = (x: number): Board => ({ ...demo, tracks: [...demo.tracks, { layer, a: { x: 10, y: 10 }, b: { x, y: 12 }, w: 0.2, net }] })
  ok(!safeDrc(demo).failed && !brokenParts(demo).length && !stepCounts(demo).failed, 'heile Platine: Prüfung wie immer, nichts als unbrauchbar gemeldet')
  for (const x of [NaN, Infinity, 1e9]) {
    const b = plus(x), d = safeDrc(b), c = stepCounts(b), bad = brokenParts(b)
    ok(/unbrauchbare Lage/.test(d.failed ?? '') && d.errors === 1 && /^Nicht geprüft/.test(d.violations[0].text) && !!c.failed && c.marks.length === 4 && c.marks.every(m => m.state === 'bad' && m.text === 'Nicht geprüft'), `${x}: Meldung statt Absturz, kein Häkchen grün`)
    ok(bad.length === 1 && bad[0].list === 'tracks' && exportBlockers(b).length === 1 && !!thrown(() => verdictView({ board: b, order: { qty: 5 } })), `${x}: Export gesperrt, kein Gesamturteil`)
    const f = dropBroken(b); ok(f.tracks.length === demo.tracks.length && !safeDrc(f).failed && f.edited === true, `${x}: nach dem Löschen wieder prüfbar`)
  }
  const p = demo.footprints.find(f => f.ref)!, fp = { ...demo, footprints: demo.footprints.map(f => f === p ? { ...p, at: { x: NaN, y: 0 } } : f) }
  ok(brokenParts(fp)[0]?.what === `Bauteil ${p.ref}`, 'Bauteil ohne brauchbare Lage wird beim Namen genannt')
  const pour = (x: number) => ({ layer, net, poly: [{ x, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }] }), z = (n: number) => ({ layer, net, polys: [], filled: true, pour: n })
  const pz = dropBroken({ ...demo, pours: [pour(NaN), pour(1)], zones: [z(0), z(1)] } as unknown as Board)
  // Maße, an denen die Prüfung nicht abbricht, sondern still nichts findet
  const o0 = demo.outline[0], good = demo.pours![0], first = <T,>(l: T[], q: object) => l.map((x, i) => i ? x : { ...x, ...q })
  const odd: [string, Board, string][] = [
    ['Umriss', { ...demo, outline: [first(o0, { x: NaN }), ...demo.outline.slice(1)] }, 'Platinenumriss'], ['Ausschnitt', { ...demo, outline: [o0, [{ x: 10, y: 10 }, { x: Infinity, y: 10 }, { x: 12, y: 14 }]] }, 'Ausschnitt 1'],
    ['Drehung', { ...demo, footprints: first(demo.footprints, { rot: NaN }) }, `Bauteil ${demo.footprints[0].ref || 1}`], ['Drehung eines Textes', { ...demo, texts: first(demo.texts, { rot: Infinity }) }, 'Text 1'],
    ...(['clearance', 'edgeClearance', 'minWidth'] as const).map((k): [string, Board, string] => [k, { ...demo, pours: [{ ...good, [k]: NaN }] }, `Kupferfläche ${demo.nets[good.net]}`]), ['Abstand zu einem Netz', { ...demo, pours: [{ ...good, netClearance: { 2: Infinity } }] }, `Kupferfläche ${demo.nets[good.net]}`]]
  for (const [k, b, what] of odd) { const d = safeDrc(b), f = dropBroken(b); ok(brokenParts(b).map(x => x.what).join() === what && !!d.failed && d.errors === 1 && exportBlockers(b).length === 1 && !brokenParts(f).length && !safeDrc(f).failed, `${k} ohne brauchbare Zahl: nicht geprüft, Export gesperrt, löschbar (${brokenParts(b).map(x => x.what).join() || 'nicht erkannt'})`) }
  const noEdge = dropBroken({ ...demo, outline: [first(o0, { x: NaN }), [{ x: 10, y: 10 }, { x: 14, y: 10 }, { x: 12, y: 14 }]], bbox: { minX: NaN, minY: 0, maxX: NaN, maxY: 9 } })
  ok(!noEdge.outline.length && Object.values(noEdge.bbox).every(Number.isFinite) && exportBlockers(noEdge).some(t => /Platinenkontur/.test(t)), 'ohne Außenkontur wird kein Ausschnitt zur Platine, der Export bleibt gesperrt')
  ok(pz.pours!.length === 1 && pz.zones.length === 1 && pz.zones[0].pour === 0, 'gelöschte Kupferfläche: Füllungen zeigen weiter auf die richtige')
}
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
