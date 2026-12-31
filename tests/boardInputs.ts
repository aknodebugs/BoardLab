// Gemerkte Eingaben (Leistungen, Ströme …) gehören zum Inhalt der Platine, nicht zu ihrem Dateinamen
import { InputTrail, boardId, cleanInputs, readInputs, withInputs, writeInputs } from '../src/renderer/src/boardInputs'
import { loadProject, saveProject } from '../src/core/edit/project'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { emptyConfig } from '../src/core/circuit/build'
import { gpioOfPin, setzeGpio } from '../src/core/circuit/gpio'
import { targetOf } from '../src/core/firmware/target'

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
{ // Pinnummern früherer Versionen: Beim SAMD lagen PA16 … PB31 ab 512, heute unter 256. 192 hieß früher PE0 und heißt heute PA16
  const chip = (value: string) => ({ ...a, footprints: [{ ...a.footprints[0], ref: 'U7', value }, ...a.footprints] }), sim = (o: object) => JSON.stringify({ ...emptyConfig(), ...o }), nr = (v: string, n: string) => gpioOfPin(n, targetOf(v))!
  const lies = (value: string, o: object, datei = false) => { const b = chip(value), s = store(); if (!datei) { writeInputs(b, { sim: sim(o) }, 1, s); return readInputs(b, s) } return readInputs(loadProject(saveProject({ ...b, inputs: { t: 1, v: { sim: sim(o) } } })), s) }
  const D21 = 'ATSAMD21G18A', alt = { gpio: { 'U7.1': 512 + 16, 'U7.2': 512 + 32 + 23, 'U7.3': 128 + 5, 'U7.4': 144 + 14, 'U7.5': 13 } }, neu = { 'U7.1': nr(D21, 'PA16'), 'U7.2': nr(D21, 'PB23'), 'U7.3': nr(D21, 'PA5'), 'U7.4': nr(D21, 'PB14'), 'U7.5': 13 }
  for (const datei of [false, true]) { const r = lies(D21, alt, datei), c = JSON.parse(r.v.sim); ok(JSON.stringify(c.gpio) === JSON.stringify(neu) && !r.pins.length, `${datei ? 'Projektdatei' : 'Speicher des Rechners'}: alte SAMD-Nummern zeigen auf dieselben Pins ${JSON.stringify(c.gpio)}`) }
  const w = lies(D21, { gpio: { 'U7.1': 192, 'U7.2': 512 + 23, 'U7.3': 512 + 64 + 20, 'U7.4': 700, 'U7.5': 512 + 17, 'WEG9.1': 530 }, pins: { 'U7.1': { mode: 'in' } } }), wc = JSON.parse(w.v.sim)
  ok(JSON.stringify(wc.gpio) === JSON.stringify({ 'U7.2': nr(D21, 'PA23'), 'U7.5': nr(D21, 'PA17') }) && w.pins.length === 4 && w.pins.some(x => /U7\.1.*PE0/.test(x)) && w.pins.some(x => /U7\.3.*PC20/.test(x)) && wc.pins['U7.1'] && wc.gpioWeg.length === 4, `was es am Controller nicht gibt, fällt weg und wird genannt: ${w.pins.join(' | ')}`)
  // Einmal umgerechnet bleibt es dabei: 192 ist jetzt PA16
  const b = chip(D21), s = store(); writeInputs(b, { sim: sim({ gpio: { 'U7.1': 528 } }) }, 1, s); const r1 = readInputs(b, s); writeInputs(b, r1.v, 2, s); const r2 = readInputs(b, s); ok(r2.v.sim === r1.v.sim && !r2.pins.length && JSON.parse(r2.v.sim).gpio['U7.1'] === nr(D21, 'PA16'), 'gespeichert und wieder geöffnet: unverändert, keine zweite Meldung')
  ok(JSON.parse(lies(D21, setzeGpio(emptyConfig(), { 'U7.1': nr(D21, 'PA16') })).v.sim).gpio['U7.1'] === nr(D21, 'PA16'), 'neu eingetragene Nummern gelten als neu')
  ok(JSON.stringify(setzeGpio(setzeGpio(emptyConfig(), { 'U7.1': 200 }), { 'U7.1': null }).gpio) === '{}', 'Eintrag löschen')
  const g = lies('STM32G431CBT6', { gpio: { 'U7.1': 128 + 64 + 8, 'U7.2': 5 } }); ok(!g.pins.length && JSON.stringify(JSON.parse(g.v.sim).gpio) === '{"U7.1":200,"U7.2":5}', 'STM32: Nummern bleiben')
  const e = lies('ESP32-WROOM-32E', { gpio: { 'U7.1': 23 } }), m = lies('ATmega2560-16AU', { gpio: { 'U7.1': 128 + 64 + 2 } }), n = lies('nRF52840', { gpio: { 'U7.1': 13, 'U7.2': 130 } }); ok(!e.pins.length && !m.pins.length && JSON.parse(m.v.sim).gpio['U7.1'] === 194 && n.pins.length === 1 && JSON.parse(n.v.sim).gpio['U7.1'] === 13, 'ESP32 und ATmega unberührt; am nRF52 fällt nur ein Name weg, den es dort nicht gibt')
  for (const [v, da, weg] of [['nRF52832', 31, 32], ['nRF52810', 5, 40], ['nRF52833', 41, 42], ['nRF52840', 47, 48], ['nRF5340', 47, 60]] as const) { const r = lies(v, { gpio: { 'U7.1': da, 'U7.2': weg } }), name = `P${weg >> 5}.${String(weg & 31).padStart(2, '0')}`; ok(r.pins.join() === `U7.2 (${name})` && JSON.stringify(JSON.parse(r.v.sim).gpio) === `{"U7.1":${da}}`, `${v}: ${name} gibt es dort nicht, wird genannt (${r.pins.join()})`) }
  const fr = lies('ATSAME70Q21', { gpio: { 'U7.1': 5, 'U7.2': 130 } }); ok(fr.pins.join() === 'U7.2 (PA2)' && JSON.parse(fr.v.sim).gpio['U7.1'] === 5, `unbekannter Controller: eigene Nummern bleiben, ein Portname ohne Tabelle fällt mit Hinweis weg (${fr.pins.join()})`)
  ok(readInputs(chip(D21), (() => { const s = store(); writeInputs(chip(D21), { sim: '{"gpio":[1],"x"' }, 1, s); return s })()).v.sim === '{"gpio":[1],"x"', 'Unlesbares bleibt, wie es ist')
}
console.log(failed ? `${failed} FEHLER` : 'Alle Prüfungen bestanden'); process.exit(failed ? 1 : 0)
