// Firmware für die KI: Belegung des Controllers lesen und einen Arduino-Sketch oder ein fertiges Programm (.hex, .elf) auf der Schaltung
// prüfen, mit derselben Rechnung wie der Bereich „Firmware" im Prüfstand. Nur lesen und rechnen: Auf einen Controller übertragen kann
// BoardLab von hier aus nichts. Die Firmware im Fenster des Nutzers liest dieses Werkzeug nicht – darin stehen oft Zugangsdaten; sie kommt
// als Text oder als Datei, die der Nutzer nennt. arduino-cli startet es nicht: Dessen Meldungen könnten fremde Dateien zitieren.
import { clip } from './fit'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, extname, join, posix } from 'node:path'
import { buildCircuit, emptyConfig, type BuiltCircuit } from '../core/circuit/build'
import { gpioOfPart } from '../core/circuit/gpio'
import { simChecks } from '../core/circuit/measure'
import { runBoard } from '../core/firmware/cosim'
import { mitOrt, nimm, taktVon, type Datei } from '../core/firmware/dateien'
import { kernName, type Programm } from '../core/firmware/kern'
import { gpioLabel, gpioName, targetOf } from '../core/firmware/target'
import { transpile } from '../core/firmware/transpile'
import type { Board } from '../core/model'
import { classify } from '../core/packages'
import type { Files } from './files'

export interface FirmwareArgs { sketch?: string; path?: string; run_ms?: number; /** Bezeichner, wenn mehrere Controller auf der Platine sitzen */ controller?: string; /** Takt für fertige Programme */ mhz?: number }
/** Datei mit dem, was in der Arduino-Umgebung dazugehört: eigene Kopfdateien aus #include, auch aus Unterordnern (nie von außerhalb), ihre .cpp und die weiteren Reiter des Sketches */
function dazu(path: string, files: Files): Datei[] {
  const p = files.read(path, 'firmware'), dir = dirname(p), out = new Map<string, Datei>()
  const lies = (name: string) => { if (out.has(name) || out.size > 60) return; const f = join(dir, name); if (!existsSync(f)) return; const q = files.read(f, 'firmware'), bytes = new Uint8Array(readFileSync(q)); out.set(name, { name, bytes }); if (/\.(ino|pde|cpp|cc|c|h|hpp)$/i.test(name) && bytes.length < 1e6) for (const m of new TextDecoder().decode(bytes).matchAll(/^\s*#\s*include\s*"([\w./-]+)"/gm)) for (const n of new Set([posix.join(posix.dirname(name), m[1]), posix.normalize(m[1])])) if (!/^(\.\.|\/)/.test(n)) for (const x of [n, ...['.cpp', '.c'].map(e => n.replace(/\.\w+$/, e))]) lies(x) }
  lies(basename(p))
  if (/\.(ino|pde)$/i.test(p) && basename(dir) === basename(p, extname(p))) for (const n of readdirSync(dir)) if (/\.(ino|pde)$/i.test(n)) lies(n)
  return [...out.values()]
}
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
  const datei = a.path ? dazu(a.path, files) : undefined
  if (a.sketch !== undefined && !a.sketch.trim()) throw new Error('Der Sketch ist leer.')
  if (a.run_ms !== undefined && a.sketch === undefined && !datei) throw new Error('run_ms rechnet einen Sketch: sketch oder path fehlt.')
  const pkgs = new Map(b.footprints.map(f => [f.ref, classify(f)] as const)), cfg = { ...emptyConfig(), ...(a.controller ? { fwRef: a.controller } : {}) }
  let built: BuiltCircuit | undefined, why = ''
  try { built = buildCircuit(b, pkgs, {}, cfg, true) } catch (e) { why = (e as Error).message }
  const ref = built?.controller ?? b.footprints.map(f => ({ ref: f.ref, n: gpioOfPart(b, f).size })).sort((x, y) => y.n - x.n).find(x => x.n > 3)?.ref, mcu = b.footprints.find(f => f.ref === ref), target = targetOf(mcu?.value ?? '')
  if (a.controller && ref !== a.controller) throw new Error(`${a.controller} ist auf dieser Platine kein erkannter Controller.${ref ? ` Erkannt: ${[...new Set(built?.pins.map(p => p.ref) ?? [ref])].join(', ')}.` : ''}`)
  const others = [...new Set(built?.pins.map(p => p.ref) ?? [])].filter(r => r !== ref)
  // ein GPIO kann auf mehreren Pads liegen
  const pins = new Map<number, { net: string; pad: string; guessed?: boolean }>()
  if (built) { for (const p of built.pins) if (p.ref === ref && p.gpio !== undefined && !pins.has(p.gpio)) pins.set(p.gpio, { net: p.net, pad: p.pad, ...(p.guessed ? { guessed: true } : {}) }) } else if (mcu) for (const [num, g] of gpioOfPart(b, mcu)) { const net = b.nets[mcu.pads.find(p => p.num === num)?.net ?? 0]; if (net) pins.set(g, { net, pad: num }) }
  const map = [...pins].sort((x, y) => x[0] - y[0]).map(([gpio, p]) => ({ gpio, ...(gpio >= 128 ? { name: gpioName(gpio, target) } : {}), ...p }))
  const out = {
    controller: mcu ? { ref, value: mcu.value, simulated_as: target.name, int_bits: target.int, adc_bits: target.adc } : null, pins: map,
    ...(others.length ? { other_controllers: `Weitere Controller, hier nicht betrachtet: ${others.join(', ')}. Mit controller wählen.` } : {}),
    ...(mcu && !map.length ? { pins_unknown: 'Die GPIO-Nummern sind nicht bekannt: Die Pins tragen keine Namen. Nicht geprüft, ob der Sketch zu den Netzen passt.' } : {}),
    ...(map.some(p => p.guessed) ? { pins_guessed: 'guessed: übliche Belegung eines DevKit angenommen – mit dem Modul vergleichen.' } : {})
  }
  if (a.sketch === undefined && !datei) return { ...out, sketch: 'nicht geprüft: Mit sketch (Text) oder path (.ino, .hex, .elf) angeben. Die Firmware im Fenster des Nutzers liest BoardLab hier nicht, weil darin oft Zugangsdaten stehen; danach fragen.' }
  const takt = mcu ? taktVon(b, mcu, target) : { hz: 16e6, von: 'angenommen', annahme: true }, ziel = { name: mcu?.value ?? '', target, takt: a.mhz ? { hz: a.mhz * 1e6, von: 'angegeben' } : takt }
  const e = datei ? nimm(datei, ziel) : undefined
  if (e?.art === 'nein') throw new Error(e.grund)
  let programm: Programm, ok = true, code: Record<string, unknown>
  if (e?.art === 'programm') {
    programm = e.programm
    code = { program: { name: short(e.name), for: e.text, runs_with: kernName(programm), ...(programm.art === 'avr' ? { clock_mhz: programm.takt / 1e6, clock_from: ziel.takt.von } : {}) }, ...(e.hinweise.length ? { warnings: e.hinweise.map(short) } : {}) }
  } else {
    const src = e?.src ?? a.sketch!, t = transpile(src, target), wo = (l: string[]) => [...l.slice(0, 20).map(x => short(mitOrt(x, src))), ...(l.length > 20 ? [`und ${l.length - 20} weitere`] : [])], warn = [...(e?.hinweise ?? []).map(short), ...wo(t.warnings)]
    programm = src; ok = !t.errors.length
    code = { compiles: ok, ...(e && e.dateien > 1 ? { files: e.dateien } : {}), ...(ok ? {} : { errors: wo(t.errors) }), ...(warn.length ? { warnings: warn } : {}), ...(t.libs.length ? { libraries: t.libs.map(short) } : {}) }
  }
  const none = (text: string) => ({ ...out, ...code, not_checked: [text] })
  if (!ok) return none('Nicht gerechnet: Der Sketch lässt sich nicht übersetzen. Es gilt der Umfang der Simulation, nicht der eines Arduino-Compilers.')
  if (!mcu || !built) return none(`Nicht mit der Schaltung gerechnet: ${why || 'Auf der Platine ist kein Controller erkannt.'}`)
  const until = Date.now() + BUDGET, want = (a.run_ms ?? 100) / 1000, r = runBoard(b, pkgs, {}, cfg, want, programm, undefined, () => Date.now() > until)
  const used = [...r.usedPins].sort((x, y) => x - y), missing = map.length ? used.filter(g => !pins.has(g)) : [], unclear = map.filter(p => !used.includes(p.gpio) && r.maybePins?.includes(p.gpio)), idle = map.filter(p => !used.includes(p.gpio) && !unclear.includes(p)), fertig = typeof programm !== 'string'
  const found = simChecks(b, pkgs, {}, r.built, r.result.i, r.power).filter(f => f.severity === 'error' || f.severity === 'warn')
  return {
    ...out, ...code, simulated_ms: +(r.duration * 1000).toFixed(r.duration < 1e-3 ? 4 : 1), ...(r.duration < want * 0.999 ? { stopped_early: `${r.cutBy === 'steps' ? 'Zu viele Schaltflanken in kurzer Zeit: vorzeitig beendet' : `Nach ${BUDGET / 1000} s Rechenzeit beendet`}; der Rest ist nicht geprüft.` } : {}),
    ...(r.fwError ? { sketch_stopped: short(typeof programm === 'string' ? mitOrt(r.fwError, programm) : r.fwError) } : {}), pins_used: used.map(g => ({ gpio: g, ...(g >= 128 ? { name: gpioName(g, target) } : {}), net: pins.get(g)?.net ?? null })),
    ...(missing.length ? { not_on_board: `${fertig ? 'Das Programm' : 'Der Sketch'} benutzt ${missing.map(g => gpioLabel(g, target)).join(', ')}, auf der Platine ist dort nichts angeschlossen.` } : {}),
    ...(idle.length ? { never_touched: idle.map(p => `${gpioLabel(p.gpio, target)} ${p.net}`) } : {}),
    ...(unclear.length ? { maybe_read: `Das Programm liest den ganzen Port; ob es diese Eingänge auswertet, ist nicht zu erkennen: ${unclear.map(p => `${gpioLabel(p.gpio, target)} ${p.net}`).join(', ')}` } : {}),
    ...serialOf(r.serial), ...(found.length ? { findings: clip(found.map(f => ({ state: f.severity, title: f.title, text: f.detail, ...(f.refs?.length ? { refs: f.refs } : {}) })), 60, 'zuerst diese beheben, dann erneut rechnen') } : {}),
    not_checked: [
      ...(r.result.failed ? [`${r.result.failed} Rechenschritte ohne Lösung: Die Werte sind nicht verlässlich.`] : []),
      fertig ? 'Gilt nur für das gerechnete Zeitfenster ohne Tastendruck. Bausteine an I²C und SPI sind nicht nachgebildet und antworten nicht.' : 'Gilt nur für das gerechnete Zeitfenster ohne Tastendruck. Bibliotheken sind Attrappen: Sensoren, WLAN und Bluetooth liefern feste Werte.', `Auf den Controller übertragen wird nichts${fertig ? '.' : '; ob der Sketch in der Arduino-Umgebung übersetzt, ist nicht geprüft.'}`
    ]
  }
}
