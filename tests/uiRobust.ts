// Was die Oberfläche bei Fehlern im Hintergrund tut: Aufträge an Threads, Antworten auf schnelle Klicks, leere Platinen.
//   npx tsx tests/uiRobust.ts
import './fixtures/heim'
import { Asked, sendJob } from '../src/renderer/src/workerJob'
import { recall, remember } from '../src/renderer/src/store'
import { plainShape } from '../src/renderer/src/three/layers'
import { docTracker } from '../src/assistant/entwurf'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }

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
  let threw = false; try { remember('a', 'b') } catch { threw = true }
  ok(!threw && recall('a') === null, 'voller oder gesperrter Speicher hält nichts auf')
  if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete g.localStorage
}
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
