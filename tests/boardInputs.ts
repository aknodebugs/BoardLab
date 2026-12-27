// Gemerkte Eingaben (Leistungen, Ströme …) gehören zum Inhalt der Platine, nicht zu ihrem Dateinamen
import { InputTrail, boardId, cleanInputs, readInputs, withInputs, writeInputs } from '../src/renderer/src/boardInputs'
import { loadProject, saveProject } from '../src/core/edit/project'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { emptyConfig } from '../src/core/circuit/build'

let failed = 0
const ok = (c: unknown, t: string) => { if (c) console.log('  ok', t); else { failed++; console.log('  FEHLER', t) } }
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) }, key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size } } }
const a = importBoard('main.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const other = { ...a, footprints: a.footprints.map(f => f.ref === 'U2' ? { ...f, value: 'LM7805' } : f) }

const s = store()
writeInputs(a, { power: '{"U2":0.8}', current: '{}', fw: '{"src":"geheim","on":false}' }, 1000, s)
ok(readInputs(a, s).v.power === '{"U2":0.8}' && !readInputs(a, s).old, 'gleiche Platine: Werte wieder da')
ok(!readInputs(other, s).v.power, 'andere Platine mit gleichem Namen: keine fremden Werte')
ok(readInputs({ ...a, name: 'umbenannt', tracks: [], footprints: [...a.footprints].reverse().map(f => ({ ...f, at: { x: f.at.x + 5, y: f.at.y } })) }, s).v.power === '{"U2":0.8}', 'umbenannt, verschoben und neu verlegt: Werte bleiben')
ok(boardId(a) !== boardId({ ...a, nets: [...a.nets, 'NEU'] }), 'anderes Netz: andere Platine')

const text = saveProject(withInputs(a, s)), back = loadProject(text), fresh = store()
ok(readInputs(back, fresh).v.power === '{"U2":0.8}', 'Projektdatei bringt die Werte auf einen anderen Rechner mit')
ok(!text.includes('geheim'), 'Firmware-Quelltext steht nicht in der Projektdatei')
writeInputs(a, { power: '{"U2":1.5}' }, 2000, fresh)
ok(readInputs(back, fresh).v.power === '{"U2":1.5}', 'neuerer Stand auf dem Rechner gewinnt gegen die Datei')
const old = store()
writeInputs(a, { power: '{"U1":3}', current: '{"GND":[]}', fw: '{"src":"y"}' }, 500, old)
const m = readInputs(back, old).v
ok(m.power === '{"U2":0.8}' && !m.current && m.fw === '{"src":"y"}', 'neuere Datei gewinnt ganz, nur die Firmware des Rechners bleibt')

const legacy = store()
legacy.setItem('boardlab:power:' + a.name, '{"U2":0.8,"GIBTSNICHT":9}'); legacy.setItem('boardlab:current:' + a.name, '{"FREMD":[{"ref":"X"}]}')
const l = readInputs(a, legacy)
ok(l.old && l.v.power === '{"U2":0.8}' && !l.v.current, 'frühere Version: nur Einträge zu vorhandenen Teilen, als „bitte prüfen" gemeldet')
writeInputs(a, l.v, 3000, legacy); ok(!readInputs(a, legacy).old, 'danach unter der neuen Kennung, ohne weitere Meldung')

const none = store(); writeInputs(a, { power: '{}', current: '{}' }, 1, none); ok(none.length === 0, 'ohne Eingaben wird nichts gemerkt')
const many = store(); for (let i = 0; i < 100; i++) writeInputs({ ...a, nets: [...a.nets, 'N' + i] }, { power: '{"U1":1}' }, i + 1, many)
ok(many.length === 80 && !!readInputs({ ...a, nets: [...a.nets, 'N99'] }, many).v.power, `Speicher begrenzt (${many.length} Platinen), die neuesten bleiben`)
ok(!cleanInputs({ t: 'x', v: {} }) && !cleanInputs(null) && Object.keys(cleanInputs({ t: 1, v: { power: '{}', böse: 'x', sim: 5 } })!.v).join() === 'power', 'kaputte oder fremde Einträge aus einer Datei fallen weg')
{
  // Beim Bearbeiten ergibt jede Bauteil- oder Netzänderung eine neue Kennung: Diese Zwischenstände dürfen andere Platinen nicht verdrängen
  const s = store(), A = { ...a, name: 'A' }, step = (i: number) => ({ ...a, name: 'B', nets: [...a.nets, ...Array.from({ length: i }, (_, k) => 'B' + k)] }), tr = new InputTrail(s)
  const fw = '{"src":"void setup() {}","on":false}'
  writeInputs(A, { power: '{"U1":2}', fw }, 1, s)
  let B = step(1); tr.open(B); tr.write(B, { power: '{"U1":1}' }, 10)
  for (let i = 2; i <= 150; i++) { B = step(i); tr.write(B, { power: '{"U1":1}', fw }, 10 + i) }
  ok(readInputs(A, s).v.fw === fw && readInputs(A, s).v.power === '{"U1":2}', '150 Änderungen an einer Platine: Sketch und Leistungen der anderen bleiben')
  ok(readInputs(B, s).v.fw === fw && readInputs(step(1), s).v.power === '{"U1":1}' && s.length <= 8, `der jüngste und der geöffnete Stand bleiben (${s.length} Einträge)`)
  tr.saved(B); for (let i = 151; i <= 170; i++) tr.write(step(i), { power: '{}' }, 10 + i)
  ok(readInputs(B, s).v.fw === fw, 'danach ohne Speichern geschlossen: Der gespeicherte Stand hat seinen Sketch noch')
  const file = loadProject(saveProject(withInputs(B, s))), changed = { ...file, nets: [...file.nets, 'VON_AUSSEN'] }
  ok(readInputs(changed, s).v.fw === fw && !readInputs(changed, store()).v.fw, 'Projektdatei von außen geändert: Der Sketch dieses Rechners gehört weiter dazu')
  const again = new InputTrail(s); again.open(loadProject(saveProject(withInputs(B, s)))); for (let i = 200; i < 230; i++) again.write(step(i), { power: '{"U1":1}' }, i)
  ok(s.length <= 9, `auch nach dem nächsten Öffnen sammelt sich nichts an (${s.length} Einträge)`)
  for (let i = 0; i < 100; i++) writeInputs({ ...a, name: 'C', nets: [...a.nets, 'C' + i] }, { power: '{"U1":1}' }, 1000 + i, s)
  ok(readInputs(A, s).v.fw === fw && !readInputs(step(1), s).v.power, 'ein eigener Sketch bleibt auch nach 100 weiteren Platinen, gemerkte Zahlen der ältesten nicht')
  const e = store(); writeInputs(a, { power: '{}', sim: JSON.stringify(emptyConfig()) }, 1, e); ok(e.length === 0, 'die Vorgabe der Simulation ist keine Eingabe')
}
console.log(failed ? `${failed} FEHLER` : 'Alle Prüfungen bestanden'); process.exit(failed ? 1 : 0)
