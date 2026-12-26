// Mengen in Alltagssätzen: Was jemand zählt oder mit „je", „pro", „und" verteilt, muss als diese Zahl im Entwurf ankommen.
//   npx tsx tests/mengen.ts
// Teil A entstand, bevor der Code gelesen war, und wird nicht an das Ergebnis angepasst; Teil B entstand danach, Teil C mit Sätzen,
// die beim Ausprobieren der ersten Lösung noch falsch gelesen wurden.

import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Board } from '../src/core/model'
import { builtFacts, countsInText, deviations, strayCount, wantsOf } from '../src/core/design/built'
import { planDesign } from '../src/core/design/plan'
import { coverage, parseRequirements, type Requirements } from '../src/core/design/requirements'
import { STRIP_MAX } from '../src/core/design/pixels'
import { Session } from '../src/mcp/session'

process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')

/** Erwartete Mengen. load = geschaltete Ausgänge zusammen (Relais, Transistor), strips = Datenausgänge für adressierbare LEDs, leds = LEDs aller Streifen zusammen */
interface Want { load?: number; input?: number; button?: number; motor?: number; strips?: number; leds?: number; env?: boolean; led?: number }

const A: [string, Want][] = [
  ['SPS mit ESP32 und 24 V, 8 galvanisch getrennten 24-V-Eingängen, 4 Relais und RS485', { input: 8, load: 4 }],
  ['LED-Controller mit ESP32 und 5 V für WS2812B-Streifen, 2 Ausgänge mit je 100 LEDs', { strips: 2, leds: 200, load: 0, led: 0 }],
  ['LED-Controller mit ESP32-C3 für WS2812B Streifen, 5 V 10 A Netzteil, 2 Ausgänge, WLAN, Taster, Sicherung', { strips: 2, load: 0, button: 1 }],
  ['Steuerung für 3D-Drucker-Einhausung: ESP32, Temperatur und Luftfeuchte messen, 24 V Abluftlüfter mit PWM, 24V LED-Streifen dimmen, Türkontakt, Relais', { load: 3, env: true, input: 1 }],
  ['Ich brauch ne Platine mit ESP32 an 24 V, die vier Relais schaltet und sechs Taster hat', { load: 4, button: 6 }],
  ['Gewächshaus an 12 V: zwei Pumpen, ein Lüfter und drei Magnetventile schalten, ESP32', { load: 6 }],
  ['24 V, ESP32, 3 Relais, 2 Lüfter, 5 Eingänge', { load: 5, input: 5 }],
  ['Eingänge 6 Stück, Relais 2 Stück, 24 V, ESP32', { input: 6, load: 2 }],
  ['ESP32 mit 5 V, drei WS2812B-Streifen mit jeweils 60 LEDs', { strips: 3, leds: 180, load: 0 }],
  ['zwei Streifen WS2812B, pro Streifen 150 LEDs, 5 V Netzteil, ESP32', { strips: 2, leds: 300, load: 0 }],
  ['ESP32 mit einem WS2812B-Streifen mit 144 LEDs an 5 V und 2 Relais', { strips: 1, leds: 144, load: 2 }],
  ['4 Kanäle für WS2812B à 50 LEDs, ESP32, 5 V', { strips: 4, leds: 200, load: 0 }],
  ['Steuerung 24 V mit zwölf digitalen Eingängen und acht Relais, ESP32', { input: 12, load: 8 }],
  ['Rolladensteuerung mit ESP32 an 24 V: für 3 Fenster je 2 Relais und je 2 Taster', { load: 6, button: 6 }],
  ['An 12 V sollen ein Relais, ne Pumpe und n Lüfter hängen, dazu ein Taster, ESP32', { load: 3, button: 1 }],
  ['ESP32, 24 V, 2 Endschalter, 1 Relais, Temperatur und Luftfeuchtigkeit messen', { input: 2, load: 1, env: true }],
  ['Relais, Lüfter, Pumpe, jeweils 24 V, mit ESP32', { load: 3 }],
]
const B: [string, Want][] = [
  ['ESP32, 24 V: 4 Ventile, 8 potentialfreie Eingänge und zwei Taster', { load: 4, input: 8, button: 2 }],
  ['8 optisch entkoppelte Eingänge für 24 V, 2 Relais, ESP32, 24 V', { input: 8, load: 2 }],
  ['24 V, ESP32, 6 digitale 24V Eingänge plus 2 Relais plus 1 Pumpe', { input: 6, load: 3 }],
  ['Schaltkasten 24 V mit ESP32, 5 über Optokoppler getrennte Eingänge, 5 Relais', { input: 5, load: 5 }],
  ['fünf WS2812B Streifen mit je 30 LEDs, ESP32, 5 V 10 A Netzteil', { strips: 5, leds: 150, load: 0 }],
  ['ESP32 5 V, WS2812B: 3 Ausgänge à 80 LEDs und 1 Relais', { strips: 3, leds: 240, load: 1 }],
  ['2 Datenausgänge für WS2812B, 5 V, ESP32, insgesamt 120 LEDs', { strips: 2, leds: 120, load: 0 }],
  ['WS2812B Streifen mit 300 LEDs an 5 V, ESP32, dazu 2 Lüfter und eine Pumpe', { strips: 1, leds: 300, load: 3 }],
  ['60 WS2812B LEDs und 4 Relais an 5 V mit ESP32', { strips: 1, leds: 60, load: 4 }],
  ['ESP32 12 V: 2 Lüfter, Relais, 3 Taster', { load: 3, button: 3 }],
  ['ESP32 24 V, Pumpe, Heizung, Relais, Taster und Türkontakt', { load: 3, button: 1, input: 1 }],
  ['ESP32 24 V, 2 Relais für zwei Pumpen, 4 Eingänge', { load: 2, input: 4 }],
  ['ESP32 mit 12 V, Lüfter über ein Relais schalten, 2 Taster', { load: 1, button: 2 }],
  ['Pro Kanal ein Relais und ein Taster, 4 Kanäle, 24 V, ESP32', { load: 4, button: 4 }],
  ['4 Zonen mit je einem Ventil und je einem Taster, ESP32, 24 V', { load: 4, button: 4 }],
  ['Temperatur und Feuchtigkeit messen, damit zwei Lüfter schalten, ESP32, 12 V', { load: 2, env: true }],
  ['Raumklima erfassen: Luftfeuchtigkeit und Temperatur, ESP32 über USB-C', { env: true, load: 0 }],
  ['NTC 10k für die Temperatur, 1 Heizmatte schalten, ESP32, 12 V', { load: 1, env: false }],
  ['LED-Streifen 24 V einfarbig, 2 Kanäle je 3 A, ESP32', { load: 2, strips: 0 }],
  ['Je 2 Relais und Taster, 24 V, ESP32', { load: 2, button: 2 }]
]

const C: [string, Want][] = [
  ['Hühnerstall 12 V ESP32: 2 Motoren mit je 2 Endschaltern', { motor: 2, input: 4 }],
  ['ESP32 an 24 V, 6 Taster-Eingänge und 6 Relais', { load: 6, input: 6, button: 0 }],
  ['Treppenlicht mit 4 WS2812B-Strängen, jeweils 45 LEDs, 5V, ESP32', { strips: 4, leds: 180, load: 0, led: 0 }],
  ['ein Lüfter, eine Lampe, eine Heizung an 24V mit ESP32 und acht potentialfreien, entprellten Eingängen', { load: 3, input: 8 }],
  ['Jeder der 4 Räume bekommt 2 Relais, 24 V, ESP32', { load: 8 }],
  ['ESP32 24 V Relais 4x, Eingang 4x, Taster 2x', { load: 4, input: 4, button: 2 }],
  ['vier Heizkreise, je Heizkreis 1 Ventil und 1 Taster, 24 V ESP32', { load: 4, button: 4 }],
  ['WS2812B: 2 Ausgänge je 3 A, 5 V Netzteil, ESP32', { strips: 2, load: 0 }],
  ['zwei WS2812B Ringe mit je 16 LEDs, ESP32, USB-C', { strips: 2, leds: 32, load: 0 }],
  ['zwei Neopixel-Streifen, einer mit 60 LEDs und einer mit 144 LEDs, 5 V, ESP32', { strips: 2, leds: 204, led: 0 }],
  ['WS2812B Streifen mit 60 LEDs und 3 Status-LEDs, 5 V, ESP32', { strips: 1, leds: 60, led: 3 }],
  ['WS2812B-Streifen mit 100 LEDs und zusätzlich 2 Ausgänge für 5V-Lüfter, ESP32, 5 V', { strips: 1, leds: 100, load: 2 }],
  ['ESP32, 12V, Lüftersteuerung, Relais', { load: 1 }],
  ['ESP32 12 V, Türkontakt, Fensterkontakt, 2 Endschalter, Relais', { input: 4, load: 1 }],
  ['4 Eingänge und 4 Ausgänge 24 V, je Ausgang eine LED, ESP32', { input: 4, load: 4, led: 4 }],
  ['Alarmanlage 12 V ESP32: 3 Türkontakte und 2 Fensterkontakte, ein Relais', { input: 5, load: 1 }],
  ['Pumpe über Relais schalten, 12 V ESP32, Taster', { load: 1, button: 1 }]
]

let fails = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { console.log(' FEHLER ' + m); fails++ } }
/** Mehr als baubar: Der Plan hält an und nennt die gewünschte Zahl. Auch dann ist sie richtig gelesen. */
const capped = (r: Requirements, re: RegExp): number | undefined => { for (const m of r.missing ?? []) { const x = /^(\d+) (\S+)/.exec(m); if (x && re.test(m)) return Number(x[1]) } return undefined }
function got(r: Requirements): Required<Want> {
  const f = new Set<string>(r.features), x = new Set<string>(r.extras ?? [])
  return {
    load: capped(r, /^\d+ Lastausg/) ?? (f.has('load') ? r.counts.load : 0), input: capped(r, /^\d+ Eingänge/) ?? (x.has('inputs') ? r.counts.input ?? 0 : 0), button: capped(r, /^\d+ Taster/) ?? (x.has('button') ? r.counts.button ?? 1 : 0),
    motor: f.has('motor') ? r.counts.motor : 0, led: f.has('led') ? r.counts.led : 0, strips: capped(r, /^\d+ LED-Streifen/) ?? (x.has('pixel') ? r.counts.strip ?? 1 : 0), leds: x.has('pixel') ? r.counts.pixel ?? 0 : 0, env: x.has('env')
  }
}
for (const [part, list] of [['A', A], ['B', B], ['C', C]] as const) for (const [text, want] of list) {
  const r = parseRequirements(text).req, g = got(r)
  const bad = (Object.keys(want) as (keyof Want)[]).filter(k => g[k] !== want[k]).map(k => `${k} ${g[k]} statt ${want[k]}`)
  ok(!bad.length, `${part}: „${text}": ${bad.join(', ')}`)
  // Was in den Plan geht, wird dort auch gebaut – oder der Plan hält an und sagt es
  const p = planDesign(r), n = (re: RegExp) => p.blocks.filter(b => re.test(b.block.id)).length
  if (!p.blocking.length) ok(n(/^(?:lowside|highside|relay)$/) === g.load && n(/^ledstrip/) === g.strips && n(/^input/) === g.input && n(/^button/) === g.button, `${part}: Plan weicht ab: „${text}"`)
}

// ---------- mehrere Streifen: gebaut, beschriftet, nachgezählt ----------
const two = A[1][0], r2 = parseRequirements(two).req, p2 = planDesign({ ...r2, power: { source: 'dc', vMin: 4.5, vMax: 5.5 } })
ok(p2.gpio.filter(g => /^PIXEL\d$/.test(g.signal)).length === 2 && new Set(p2.gpio.map(g => g.pin)).size === p2.gpio.length, 'zwei Streifen: zwei eigene Datenpins')
ok(p2.blocks.filter(b => /^j_pixel\d$/.test(b.block.id)).length === 2, 'zwei Streifen: zwei Klemmen')
ok(/2 Datenausgänge/.test(p2.decisions.find(d => d.topic === 'LED-Streifen')?.choice ?? '') && /200 LEDs/.test(p2.decisions.find(d => d.topic === 'LED-Streifen')?.why ?? ''), 'Strom für alle 200 LEDs gerechnet')
const cov2 = coverage(r2, p2.blocks.map(b => b.block.id)), cov1 = coverage(r2, ['ledstrip'])
ok(cov2.done.includes('2 Ausgänge für adressierbare LEDs') && cov1.open.some(o => /^2 Ausgänge für adressierbare LEDs \(1 im Plan\)/.test(o)), 'Abdeckung zählt die Streifen')
const five = parseRequirements(B[4][0]).req
ok(planDesign(five).blocking.some(b => new RegExp(`^5 LED-Streifen: .*höchstens ${STRIP_MAX}`).test(b)) && coverage(five, planDesign(five).blocks.map(b => b.block.id)).open.some(o => /^5 LED-Streifen/.test(o)), 'fünf Streifen: der Plan hält an und sagt es')
ok(!strayCount(two, r2) && countsInText(two).some(w => w.key === 'pixel' && w.n === 2) && !countsInText(two).some(w => w.key === 'load'), 'Wortlaut: zwei Datenausgänge, keine Lastausgänge')
{
  // Schaltplan und Netze ohne Anordnung: genügt zum Zählen
  const s = new Session(), x = s as unknown as { placeList: unknown }
  x.placeList = () => { throw new Error('bis hier') }
  try { s.buildDesign({ text: '', requirements: { ...r2, power: { source: 'dc', vMin: 4.5, vMax: 5.5 }, pixelCurrent: 10 } }) } catch (e) { if ((e as Error).message !== 'bis hier') throw e }
  const b = s.board!, wants = wantsOf(r2, countsInText(two)).filter(w => w.key === 'pixel' || w.key === 'load')
  ok(builtFacts(b).pixel === 2 && builtFacts(b).load === 0 && !deviations(b, wants).some(d => d.key !== 'blind'), `Nachzählung: ${builtFacts(b).pixel} Datenausgänge gebaut`)
  const net = b.nets.findIndex(n => /LED_DATA2$/.test(n)), cut: Board = { ...b, footprints: b.footprints.filter(f => !(/Terminal/i.test(f.props.FootprintId ?? f.lib) && f.pads.some(p => p.net === net))) }
  ok(deviations(cut, wants).some(d => /^2 Datenausgänge für LED-Streifen gewünscht.*, 1 gebaut$/.test(d.text)), 'Gegenprobe: fehlt eine Klemme, meldet es die Nachzählung')
}

// ---------- Ersatz gilt nie still als erledigt ----------
type Plan = { open_questions: { field: string; options: string[] }[]; assumptions?: { field: string; text: string }[]; requirements: Requirements; coverage: { done: string[]; open: string[]; assumed: string[] } }
const plan = (text: string, answers?: Record<string, string>, functions?: object[]) => new Session().planDesign({ text, detail: true, ...(answers ? { answers } : {}), ...(functions ? { functions } : {}) } as never) as unknown as Plan
for (const text of ['ESP32 mit Temperatursensor über I²C, USB-C', 'ESP32-C3 mit I2C-Temperatursensor und 2 Relais, 12 V', 'Feuchtesensor per I2C an ESP32, Netzteil 12 V, ein Lüfter 1 A']) {
  const p = plan(text), q = p.open_questions.find(x => x.field === 'sensor.platz')
  ok(!!q && /BME280/.test(q.options[0]) && !p.coverage.done.some(d => /sensor/i.test(d)), `Sensor nur als Stecker wird gefragt: „${text}"`)
  const yes = plan(text, { 'sensor.platz': q?.options[0] ?? '' }), no = plan(text, { 'sensor.platz': q?.options[1] ?? '' })
  ok(!!yes.requirements.extras?.includes('env') && yes.coverage.done.some(d => /Klimasensor/.test(d)), `Antwort „auf der Platine": BME280 im Plan („${text}")`)
  ok(!no.requirements.extras?.includes('env') && !no.coverage.done.some(d => /sensor/i.test(d)) && no.coverage.assumed.some(d => /^Sensor als Modul/.test(d)) && !no.open_questions.some(x => x.field === 'sensor.platz'), `Antwort „Stecker": steht als Annahme, nicht als umgesetzt („${text}")`)
}
{
  const p = plan('ESP32 mit Lichtsensor über I²C, USB-C')
  ok(!p.coverage.done.some(d => /sensor/i.test(d)) && p.coverage.assumed.some(d => /^Sensor als Modul/.test(d)) && !p.open_questions.some(q => q.field === 'sensor.platz'), 'anderer Sensor: nur der Anschluss, als Annahme genannt')
  const plug = plan('ESP32 mit Stecker für einen Temperatursensor über I²C, USB-C')
  ok(plug.coverage.done.some(d => /^Sensor über den I²C-Stecker/.test(d)) && !plug.open_questions.some(q => q.field === 'sensor.platz'), 'ausdrücklich ein Stecker gewünscht: umgesetzt, keine Frage')
  const air = plan('Raumklima erfassen: Luftfeuchtigkeit und Temperatur, ESP32 über USB-C')
  ok((air.assumptions ?? []).some(a => /BME280/.test(a.text)), 'BME280 steht bei den Annahmen')
  const wire = plan('Datenlogger für Temperatur und Luftfeuchte messen, ESP32, USB-C', { 'sensor.fuehler': 'Fühler mit I²C am Stecker (z. B. SHT31)' })
  ok(!wire.requirements.extras?.includes('env'), 'Antwort „am Stecker" nimmt den BME280 wieder heraus')
}
// ---------- Funktionsliste des Assistenten ----------
{
  const f = plan('LED-Controller mit ESP32 für WS2812B, 5 V Netzteil', undefined, [{ kind: 'led_strip', name: 'Streifen 1', count: 100 }, { kind: 'led_strip', name: 'Streifen 2', count: 60 }]).requirements
  ok(f.counts.strip === 2 && f.counts.pixel === 160, `zwei Einträge led_strip: ${f.counts.strip} Streifen, ${f.counts.pixel} LEDs`)
  const c = plan('LED-Controller mit ESP32, 5 V Netzteil, 3 WS2812B-Streifen mit je 20 LEDs', undefined, [{ kind: 'led_strip', count: 2 }])
  ok(c.open_questions.some(q => q.field === 'counts.strip'), 'Liste und Satz nennen verschiedene Zahlen: Rückfrage')
}

console.log(fails ? `\n${fails} von ${checks} FEHLER` : `\nMengen: ${checks} Prüfungen in Ordnung (${A.length + B.length + C.length} Sätze)`)
process.exit(fails ? 1 : 0)
