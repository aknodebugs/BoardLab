// Firmware für die KI: Belegung des Controllers lesen und einen Arduino-Sketch auf der Schaltung prüfen, mit derselben Rechnung wie der
// Bereich „Firmware" im Prüfstand. Nur lesen und rechnen: Auf einen Controller übertragen kann BoardLab von hier aus nichts. Den Sketch im
// Fenster des Nutzers liest dieses Werkzeug nicht – darin stehen oft Zugangsdaten; er kommt als Text oder als Datei, die der Nutzer nennt.
import { readFileSync } from 'node:fs'
import { buildCircuit, emptyConfig, type BuiltCircuit } from '../core/circuit/build'
import { gpioOfPart } from '../core/circuit/gpio'
import { simChecks } from '../core/circuit/measure'
import { runBoard } from '../core/firmware/cosim'
import { gpioLabel, gpioName, targetOf } from '../core/firmware/target'
import { transpile } from '../core/firmware/transpile'
import type { Board } from '../core/model'
import { classify } from '../core/packages'
import type { Files } from './files'

export interface FirmwareArgs { sketch?: string; path?: string; run_ms?: number }
/** Rechenzeit, nach der die Aufnahme endet (ms); die Antwort nennt, wie weit sie kam */
const BUDGET = 20_000
/** Zeichen je Zeile und insgesamt aus dem seriellen Monitor. Richtwert, damit die Antwort lesbar bleibt */
const SERIAL_LINE = 300, SERIAL_ALL = 6000
const short = (s: string) => s.length > SERIAL_LINE ? `${s.slice(0, SERIAL_LINE)} … (+${s.length - SERIAL_LINE} Zeichen)` : s
/** Die letzten Zeilen; was fehlt oder gekürzt ist, steht dabei. Die Simulation selbst hält höchstens 400 */
function serialOf(all: string[]) {
  const serial: string[] = []; let size = 0, cut = 0
  for (const l of all.slice(-40).reverse()) { const s = short(l); if (serial.length && size + s.length > SERIAL_ALL) break; serial.unshift(s); size += s.length; if (s !== l) cut++ }
  const left = all.length - serial.length
  return { serial, ...(cut || left ? { serial_cut: `${cut} Zeilen gekürzt, ${all.length < 400 ? '' : 'mindestens '}${left} ältere weggelassen` } : {}) }
}

/** Befunde, die der gerechnete Sketch an der Platine zeigt; sie gehören ins Gesamturteil */
export const firmwareNotes = (o: { findings?: { state: string; title: string }[]; not_on_board?: string; sketch_stopped?: string }): { text: string; level: 'warn' | 'error' }[] => [
  ...(o.sketch_stopped ? [{ text: `Der Sketch bricht ab: ${o.sketch_stopped}`, level: 'error' as const }] : []), ...(o.not_on_board ? [{ text: o.not_on_board, level: 'warn' as const }] : []),
  ...(o.findings ?? []).map(f => ({ text: f.title, level: f.state === 'error' ? 'error' as const : 'warn' as const }))
]

export function checkFirmware(b: Board, a: FirmwareArgs, files: Files) {
  if (a.sketch !== undefined && a.path) throw new Error('Entweder sketch (Quelltext) oder path (Datei) angeben, nicht beides.')
  const src = a.path ? readFileSync(files.read(a.path, 'sketch'), 'utf8') : a.sketch
  if (src !== undefined && !src.trim()) throw new Error('Der Sketch ist leer.')
  if (a.run_ms !== undefined && src === undefined) throw new Error('run_ms rechnet einen Sketch: sketch oder path fehlt.')
  const pkgs = new Map(b.footprints.map(f => [f.ref, classify(f)] as const)), cfg = emptyConfig()
  let built: BuiltCircuit | undefined, why = ''
  try { built = buildCircuit(b, pkgs, {}, cfg, true) } catch (e) { why = (e as Error).message }
  const ref = built?.pins[0]?.ref ?? b.footprints.map(f => ({ ref: f.ref, n: gpioOfPart(b, f).size })).sort((x, y) => y.n - x.n).find(x => x.n > 3)?.ref, mcu = b.footprints.find(f => f.ref === ref), target = targetOf(mcu?.value ?? '')
  const others = [...new Set(built?.pins.map(p => p.ref) ?? [])].filter(r => r !== ref)
  // ein GPIO kann auf mehreren Pads liegen
  const pins = new Map<number, { net: string; pad: string; guessed?: boolean }>()
  if (built) { for (const p of built.pins) if (p.gpio !== undefined && !pins.has(p.gpio)) pins.set(p.gpio, { net: p.net, pad: p.pad, ...(p.guessed ? { guessed: true } : {}) }) } else if (mcu) for (const [num, g] of gpioOfPart(b, mcu)) { const net = b.nets[mcu.pads.find(p => p.num === num)?.net ?? 0]; if (net) pins.set(g, { net, pad: num }) }
  const map = [...pins].sort((x, y) => x[0] - y[0]).map(([gpio, p]) => ({ gpio, ...(gpio >= 128 ? { name: gpioName(gpio, target) } : {}), ...p }))
  const out = {
    controller: mcu ? { ref, value: mcu.value, simulated_as: target.name, int_bits: target.int, adc_bits: target.adc } : null, pins: map,
    ...(others.length ? { other_controllers: `Weitere Controller, hier nicht betrachtet: ${others.join(', ')}` } : {}),
    ...(mcu && !map.length ? { pins_unknown: 'Die GPIO-Nummern sind nicht bekannt: Die Pins tragen keine Namen. Nicht geprüft, ob der Sketch zu den Netzen passt.' } : {}),
    ...(map.some(p => p.guessed) ? { pins_guessed: 'guessed: übliche Belegung eines DevKit angenommen – mit dem Modul vergleichen.' } : {})
  }
  if (src === undefined) return { ...out, sketch: 'nicht geprüft: Mit sketch (Text) oder path (.ino) angeben. Den Sketch im Fenster des Nutzers liest BoardLab hier nicht, weil darin oft Zugangsdaten stehen; danach fragen.' }
  const t = transpile(src, target), ok = !t.errors.length
  const code = { compiles: ok, ...(ok ? {} : { errors: t.errors.slice(0, 20).map(short) }), ...(t.warnings.length ? { warnings: t.warnings.slice(0, 20).map(short) } : {}), ...(t.libs.length ? { libraries: t.libs.map(short) } : {}) }
  const none = (text: string) => ({ ...out, ...code, not_checked: [text] })
  if (!ok) return none('Nicht gerechnet: Der Sketch lässt sich nicht übersetzen. Es gilt der Umfang der Simulation, nicht der eines Arduino-Compilers.')
  if (!mcu || !built) return none(`Nicht mit der Schaltung gerechnet: ${why || 'Auf der Platine ist kein Controller erkannt.'}`)
  const until = Date.now() + BUDGET, want = (a.run_ms ?? 100) / 1000, r = runBoard(b, pkgs, {}, cfg, want, src, undefined, () => Date.now() > until)
  const used = [...r.usedPins].sort((x, y) => x - y), missing = map.length ? used.filter(g => !pins.has(g)) : [], idle = map.filter(p => !used.includes(p.gpio))
  const found = simChecks(b, pkgs, {}, r.built, r.result.i, r.power).filter(f => f.severity === 'error' || f.severity === 'warn')
  return {
    ...out, ...code, simulated_ms: +(r.duration * 1000).toFixed(r.duration < 1e-3 ? 4 : 1), ...(r.duration < want * 0.999 ? { stopped_early: `${r.cutBy === 'steps' ? 'Zu viele Schaltflanken in kurzer Zeit: vorzeitig beendet' : `Nach ${BUDGET / 1000} s Rechenzeit beendet`}; der Rest ist nicht geprüft.` } : {}),
    ...(r.fwError ? { sketch_stopped: short(r.fwError) } : {}), pins_used: used.map(g => ({ gpio: g, ...(g >= 128 && target.id === 'arm' ? { name: gpioName(g) } : {}), net: pins.get(g)?.net ?? null })),
    ...(missing.length ? { not_on_board: `Der Sketch benutzt ${missing.map(g => gpioLabel(g, target)).join(', ')}, auf der Platine ist dort nichts angeschlossen.` } : {}),
    ...(idle.length ? { never_touched: idle.map(p => `${gpioLabel(p.gpio)} ${p.net}`) } : {}),
    ...serialOf(r.serial), ...(found.length ? { findings: found.slice(0, 20).map(f => ({ state: f.severity, title: f.title, text: f.detail, ...(f.refs?.length ? { refs: f.refs } : {}) })) } : {}),
    not_checked: [
      ...(r.result.failed ? [`${r.result.failed} Rechenschritte ohne Lösung: Die Werte sind nicht verlässlich.`] : []),
      'Gilt nur für das gerechnete Zeitfenster ohne Tastendruck. Bibliotheken sind Attrappen: Sensoren, WLAN und Bluetooth liefern feste Werte.', 'Auf den Controller übertragen wird nichts; ob der Sketch in der Arduino-Umgebung übersetzt, ist nicht geprüft.'
    ]
  }
}
