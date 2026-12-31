// Fertige Programme (HEX, ELF) auf den AVR-Kernen, im Vergleich mit demselben Sketch auf dem eingebauten Übersetzer; Dateien annehmen.
//   Start: npx tsx tests/firmwareKern.ts
// Die Programme liegen unter tests/fixtures/firmware, übersetzt aus den Sketchen daneben (bauen.mjs).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { brettOf, gpioOfPin } from '../src/core/circuit/gpio'
import { emptyConfig } from '../src/core/circuit/build'
import type { Wave } from '../src/core/circuit/sim'
import { auspacken, hatInhalt, kennung, liesAblage, packe, schreibeAblage } from '../src/core/firmware/ablage'
import { AvrKern } from '../src/core/firmware/avr'
import { AVR_CHIPS, avrNr, avrPin, type AvrChip } from '../src/core/firmware/avrChips'
import { runBoard } from '../src/core/firmware/cosim'
import { mitOrt, nimm, ortVon, taktVon, type Datei, type Ziel } from '../src/core/firmware/dateien'
import type { AvrProgramm, FwIO, Kern } from '../src/core/firmware/kern'
import { baueKern } from '../src/core/firmware/kerne'
import { RpKern } from '../src/core/firmware/rp2040'
import { controllerListe, zielVon } from '../src/core/firmware/controller'
import { avrSpeicher, chipAusTabelle, liesAbbild, liesUf2 } from '../src/core/firmware/lader'
import { gpioName, istZusatz, steckplatine, TARGETS, targetOf } from '../src/core/firmware/target'
import { classify } from '../src/core/packages'
import { renameSim } from '../src/core/schematic/refs'
import { readInputs, withInputs, writeInputs } from '../src/renderer/src/boardInputs'
import { zweiController } from './fixtures/firmware/zweiController'
import { Bau } from './golden/kit'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const HIER = join(import.meta.dirname, 'fixtures/firmware'), CHIP: Record<string, AvrChip> = { m328: 'atmega328p', m2560: 'atmega2560', m32u4: 'atmega32u4', t85: 'attiny85' }
const datei = (n: string) => new Uint8Array(readFileSync(join(HIER, 'programme', n))), sketch = (n: string) => readFileSync(join(HIER, 'sketche', n, `${n}.ino`), 'utf8')
const programm = (n: string): AvrProgramm => { const chip = CHIP[n.split('-')[0]], c = AVR_CHIPS[chip]; return { art: 'avr', chip, takt: chip === 'attiny85' ? 8e6 : 16e6, ...avrSpeicher(liesAbbild(n, datei(n)), c.flash, c.eeprom) } }

interface Lauf { ev: { t: number; pin: number; s: string }[]; log: string[]; k: Kern; wellen: Map<number, Wave | null> }
/** Kern ohne Schaltung laufen lassen; eingang liefert Volt oder undefined (offen: der Pull-up entscheidet) */
function lauf(mk: (io: FwIO) => Kern, dauer: number, eingang: (t: number, pin: number) => number | undefined = () => undefined, mehr: Partial<FwIO> = {}): Lauf {
  const ev: Lauf['ev'] = [], log: string[] = [], pull = new Map<number, string | undefined>(), wellen = new Map<number, Wave | null>()
  let t = 0
  const k = mk({ vio: 5, target: TARGETS.avr, log: s => log.push(s), read: p => eingang(t, p) ?? (pull.get(p) === 'up' ? mehr.vio ?? 5 : 0), drive: (pin, w, p) => { pull.set(pin, p); wellen.set(pin, w); ev.push({ t, pin, s: w ? w.kind === 'pwm' ? `pwm ${Math.round(w.duty * 255)}` : `${w.v1}` : p ?? 'offen' }) }, ...mehr })
  for (let n = 0; !k.dead && t < dauer && n < 5e6; n++) { if (k.due <= t) k.resume(t); t = Math.max(t + 1e-9, Math.min(k.due, t + 5e-5)); k.poll(t) }
  return { ev, log, k, wellen }
}
/** Verlauf eines Pins ohne Wiederholungen */
const verlauf = (l: Lauf, pin: number, ab = 0) => l.ev.filter(e => e.pin === pin).filter((e, i, a) => !i || a[i - 1].s !== e.s).filter(e => e.t >= ab)

// ---------- Derselbe Sketch auf beiden Wegen ----------
{
  const REGLER = (t: number) => t < 0.05 ? 1 : t < 0.1 ? 2.5 : 4.9, DRUCK = (t: number) => (t > 0.03 && t < 0.08) || t > 0.12 ? 0 : undefined
  const gleich = (a: Lauf, b: Lauf, pin: [number, number], dt: number, was: string) => {
    const x = verlauf(a, pin[0]), y = verlauf(b, pin[1]), n = Math.min(x.length, y.length), bis = 0.135
    // Serial der Probeprogramme wartet auf jedes Zeichen (7 Zeichen bei 9600 Baud = 7,3 ms), der Übersetzer puffert wie der Arduino-Kern: ab dem ersten Umschalten vergleichen
    const vor = was.startsWith('Blinken') && x[1] && y[1] ? (pin[0] === 5 ? x[1].t - y[1].t : 7.3e-3) : 0, d = x.slice(0, n).map((e, i) => Math.abs(e.t - y[i].t - (i ? vor : 0)))
    ok(n > 1 && Math.abs(x.filter(e => e.t < bis).length - y.filter(e => e.t < bis).length) <= 1 && x.slice(0, n).every((e, i) => e.s === y[i].s) && Math.max(...d) < dt, `${was}: ${n} gleiche Wechsel, größter Zeitunterschied ${(Math.max(...d) * 1e3).toFixed(2)} ms`)
  }
  const text = (n: string, ein?: (t: number, p: number) => number | undefined) => lauf(io => baueKern(sketch(n), io), 0.15, ein)
  for (const c of ['m328', 'm2560', 'm32u4']) {
    const a0 = AVR_CHIPS[CHIP[c]].analog[0], name = AVR_CHIPS[CHIP[c]].name, bin = (n: string, ein?: (t: number, p: number) => number | undefined) => lauf(io => baueKern(programm(`${c}-${n}.hex`), io), 0.15, ein)
    const b1 = bin('blinken'), t1 = text('blinken'); gleich(b1, t1, [5, 5], 1.5e-3, `Blinken auf ${name}, Pin 5`); gleich(b1, t1, [6, 6], 1.5e-3, `Blinken auf ${name}, Pin 6`)
    ok(b1.log.some(l => /bereit$/.test(l)) && t1.log.includes('bereit'), `${name}: serielle Ausgabe auf beiden Wegen`)
    const b2 = bin('dimmer', (t, p) => p === a0 ? REGLER(t) : undefined), t2 = text('dimmer', (t, p) => p === 14 ? REGLER(t) : undefined)
    gleich(b2, t2, [9, 9], 6e-3, `Dimmer auf ${name}, Pin 9 (Tastgrad ${verlauf(b2, 9).map(e => e.s).join(' → ')})`)
    const w = b2.wellen.get(9); ok(w?.kind === 'pwm' && Math.abs(w.f - 490.2) < 0.1, `${name}: Grundfrequenz aus den Timerregistern ${w?.f.toFixed(1)} Hz`)
    const b3 = bin('taster', (t, p) => p === 2 ? DRUCK(t) : undefined), t3 = text('taster', (t, p) => p === 2 ? DRUCK(t) : undefined)
    gleich(b3, t3, [7, 7], 1.2e-3, `Taster auf ${name}, Relais`); gleich(b3, t3, [8, 8], 1.2e-3, `Taster auf ${name}, Statusleitung`)
    ok(b3.k.usedPins.has(2) && !b3.k.maybePins!.size, `${name}: der gelesene Eingang wird am Maskenbefehl erkannt`)
  }
}

// ---------- Register, Interrupts, Schlafen, Busse ----------
{
  const l = lauf(io => new AvrKern(programm('m328-leistung.hex'), io), 0.03, (t, p) => p === 2 ? t > 0.02 ? 0 : 5 : undefined), w9 = l.ev.find(e => e.pin === 9 && e.s === `pwm ${Math.round(0.3 * 255)}`), w10 = l.ev.find(e => e.pin === 10 && e.s === `pwm ${Math.round(0.7 * 255)}`)
  let f = 0; lauf(io => new AvrKern(programm('m328-leistung.hex'), { ...io, drive: (p, w) => { if (p === 9 && w?.kind === 'pwm') f = w.f } }), 0.01)
  ok(!!w9 && !!w10 && Math.abs(f - 20000) < 1e-6, `Timer 1 mit ICR1: ${f} Hz, 30 % und gegenphasig 70 %`)
  const aus = l.ev.filter(e => e.pin === 9).at(-1)!; ok(aus.s === '0' && aus.t > 0.02 && aus.t - 0.02 < 60e-6, `Pin-Interrupt schaltet die Stufe nach ${((aus.t - 0.02) * 1e6).toFixed(0)} µs ab`)
}
{
  const l = lauf(io => new AvrKern(programm('m328-schlaf.hex'), io), 0.08), an = l.ev.filter(e => e.pin === 8 && e.s === '5').map(e => e.t), d = an[1] - an[0]
  ok(Math.abs(d - 0.017) < 1e-3, `Tiefschlaf: Der Watchdog weckt nach 16 ms (Abstand ${(d * 1e3).toFixed(1)} ms)`)
  ok(l.log[0] === '3', 'im Tiefschlaf steht millis() still')
  ok(l.log.some(x => /Watchdog hat den Controller neu gestartet/.test(x)) && l.log.includes('Neustart') && l.ev.some(e => e.pin === 9 && e.s === '5'), 'hängendes Programm: Neustart durch den Watchdog, Grund im Register')
}
{
  const anfragen: number[] = [], bus = { start: (a: number) => { anfragen.push(a); return a === 0x48 }, write: () => true, read: (() => { let i = 0; return () => i++ % 2 ? 0x80 : 23 })(), stop: () => {} }
  const mit = lauf(io => new AvrKern(programm('m328-fuehler.hex'), io), 0.02, undefined, { busse: { i2c: () => bus } }), ohne = lauf(io => new AvrKern(programm('m328-fuehler.hex'), io), 0.02)
  ok(mit.log.filter(x => x === '23').length >= 3 && anfragen[0] === 0x48, 'I²C: Ein nachgebildeter Fühler antwortet, das Programm liest 23')
  ok(ohne.log.includes('keine Antwort') && ohne.log.some(x => /0x48 antwortet niemand/.test(x)), 'I²C ohne Baustein: keine Antwort, und das steht da')
}
{
  const l = lauf(io => new AvrKern(programm('t85-tiny.hex'), io), 0.01, (_t, p) => p === 2 ? 2.5 : undefined), w1 = l.wellen.get(1), w0 = l.wellen.get(0)
  ok(w1?.kind === 'pwm' && Math.abs(w1.f - 250e3) < 1 && Math.abs(w1.duty - 0.25) < 0.01, 'ATtiny85: Timer 1 aus der PLL, 250 kHz mit 25 %'); ok(w0?.kind === 'pwm' && Math.abs(w0.duty - 0.504) < 0.01, 'ATtiny85: Wandler gegen die Versorgung, Tastgrad aus dem Regler')
}
{
  const falsch = lauf(io => new AvrKern({ ...programm('m328-dimmer.hex'), takt: 11.0592e6 }, io), 0.01)
  ok(falsch.log.some(x => /keine übliche Rate/.test(x)), 'falscher Takt fällt an der Baudrate auf')
}

// ---------- Fremdes kann nichts aufhängen ----------
{
  const zufall = (n: number, s: number) => Uint8Array.from({ length: n }, () => { s = Math.imul(s, 1103515245) + 12345 & 0x7fffffff; return s >> 16 & 255 })
  const t0 = Date.now(); let laeuft = 0
  for (const chip of Object.keys(AVR_CHIPS) as AvrChip[]) for (let i = 1; i <= 6; i++) { const l = lauf(io => new AvrKern({ art: 'avr', chip, takt: 16e6, flash: zufall(4096, i * 7919) }, io), 0.02); if (l.k.dead ? l.k.error : l.k.time >= 0.02) laeuft++ }
  ok(laeuft === 24 && Date.now() - t0 < 30_000, `24 Zufallsprogramme: laufen oder halten mit Meldung an, keins hängt (${Date.now() - t0} ms)`)
  const leer = lauf(io => new AvrKern({ art: 'avr', chip: 'atmega328p', takt: 16e6, flash: new Uint8Array([0, 0]) }, io), 0.02); ok(leer.k.dead && /leeren Programmspeicher/.test(leer.k.error), 'leerer Speicher: angehalten mit Grund')
  const schleife = lauf(io => new AvrKern({ art: 'avr', chip: 'atmega328p', takt: 16e6, flash: new Uint8Array([0xff, 0xcf]) }, io), 0.05); ok(!schleife.k.dead && schleife.k.time >= 0.05, 'Endlosschleife verbraucht nur simulierte Zeit')
}

// ---------- Dateien lesen ----------
{
  const elf = liesAbbild('x', datei('m328-blinken.elf')), hex = liesAbbild('x', datei('m328-blinken.hex')), a = avrSpeicher(elf, 32768, 1024).flash, b = avrSpeicher(hex, 32768, 1024).flash
  ok(elf.art === 'elf' && elf.chip === 'atmega328p' && hex.art === 'hex' && a.length === b.length && a.every((x, i) => x === b[i]), 'ELF und HEX am Inhalt erkannt, gleicher Speicherinhalt, Chip aus der ELF')
  for (const [n, c] of [['m328-blinken', 'atmega328p'], ['m2560-dimmer', 'atmega2560'], ['m32u4-taster', 'atmega32u4'], ['t85-tiny', 'attiny85']] as const) ok(chipAusTabelle(programm(n + '.hex').flash) === c, `${n}.hex: Interrupttabelle verrät den ${c}`)
  const err = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }, t = new TextDecoder().decode(datei('m328-blinken.hex')), enc = (s: string) => new TextEncoder().encode(s)
  ok(/Zeile 2: die Prüfsumme/.test(err(() => liesAbbild('a.hex', enc(t.replace(/^([^\n]*\n:.{10})(.)/, (_, x: string, y: string) => x + (y === '0' ? '1' : '0')))))), 'beschädigte HEX-Datei: Zeile und Grund')
  ok(/unvollständig/.test(err(() => liesAbbild('a.hex', enc(t.split('\n').slice(0, 9).join('\n'))))), 'abgeschnittene HEX-Datei')
  let kaputt = 0; const e = datei('m328-blinken.elf'); for (let i = 0; i < 400; i++) { const x = e.slice(0, i % 4 ? e.length : 60 + i * 20); for (let k = 0; k < 6; k++) x[4 + (i * 131 + k * 977) % Math.min(x.length - 4, 400)] ^= 1 << (i + k) % 8; const m = err(() => liesAbbild('a.elf', x)); if (m && !/ELF|Programm/.test(m)) { kaputt++; console.log('   ', m) } }
  ok(!kaputt, '400 beschädigte ELF-Dateien: gelesen oder mit einem Satz abgelehnt')
  const u = new Uint8Array(1024), v = new DataView(u.buffer); for (const [i, o] of [0, 512].entries()) { [0x0a324655, 0x9e5d5157, 0x2000, 0x10000000 + i * 256, 256, i, 2, 0xe48bff56].forEach((x, k) => v.setUint32(o + 4 * k, x, true)); v.setUint32(o + 508, 0x0ab16f30, true); u[o + 32] = i + 1 }
  const uf = liesUf2(u); ok(uf.familie === 'rp2040' && uf.stuecke.length === 1 && uf.stuecke[0].bytes.length === 512 && uf.stuecke[0].bytes[256] === 2, 'UF2: Familie erkannt, Blöcke zusammengelegt')
}

// ---------- Auswahl einordnen ----------
{
  const uno: Ziel = { name: 'ATmega328P-AU', target: targetOf('ATmega328P-AU'), takt: { hz: 16e6, von: 'Quarz Y1' } }, esp: Ziel = { name: 'ESP32-S3-WROOM-1', target: targetOf('ESP32-S3-WROOM-1'), takt: { hz: 240e6, von: '' } }, d = (name: string, s: string | Uint8Array): Datei => ({ name, bytes: typeof s === 'string' ? new TextEncoder().encode(s) : s })
  const p = nimm([d('blinken.hex', datei('m328-blinken.hex'))], uno); ok(p.art === 'programm' && p.programm.art === 'avr' && p.programm.takt === 16e6 && !p.hinweise.length, 'HEX für den Chip der Platine wird angenommen')
  const f = nimm([d('blinken.elf', datei('m328-blinken.elf'))], { ...uno, name: 'ATmega2560', target: targetOf('ATmega2560-16AU') }); ok(f.art === 'nein' && /atmega328p.*ATmega2560/.test(f.grund), 'ELF für einen anderen Chip: abgelehnt, beide Namen genannt')
  const h = nimm([d('x.hex', datei('m2560-blinken.hex'))], uno); ok(h.art === 'programm' && /passt zum ATmega2560/.test(h.hinweise[0]), 'HEX eines anderen Chips: Hinweis')
  const bin = new Uint8Array(4096); bin.set([0xe9, 4, 2, 0x20], 0); bin[12] = 9; const q = nimm([d('firmware.bin', bin)], esp); ok(q.art === 'nein' && /ESP32-S3/.test(q.grund) && /4,0 KB/.test(q.grund) && /\.ino/.test(q.grund), 'ESP-Abbild: Zielchip und Größe, dazu der Weg über den Sketch')
  const teile = [d('lampe/b_tab.ino', 'void blink() { digitalWrite(LED, HIGH); }'), d('lampe/lampe.ino', '#include "config.h"\n#include "led.h"\nvoid setup() { an(); }\nvoid loop() {}'), d('lampe/config.h', '#pragma once\n#define LED 5'), d('lampe/led.h', '#include "config.h"\nvoid an();'), d('lampe/led.cpp', '#include "led.h"\nvoid an() {\n  pinMode(LED, OUTPUT);\n  fehler;\n}'), d('lampe/build/uno/lampe.ino.hex', datei('m328-blinken.hex')), d('lampe/LIESMICH.md', 'x')]
  const s = nimm(teile, uno); ok(s.art === 'quelltext' && s.name === 'lampe.ino' && s.dateien === 5 && s.src.indexOf('#define LED') < s.src.indexOf('void setup') && s.src.indexOf('void setup') < s.src.indexOf('void blink') && s.src.split('#define LED').length === 2, 'Ordner: Hauptsketch zuerst, Kopfdateien an ihrer Stelle, jede einmal; build/ stört nicht')
  if (s.art === 'quelltext') {
    const z = s.src.split('\n').findIndex(l => l.includes('fehler;')) + 1, m = s.src.split('\n').findIndex(l => l.includes('void setup')) + 1
    ok(ortVon(s.src, z)?.datei === 'led.cpp' && ortVon(s.src, z)?.zeile === 4 && ortVon(s.src, m)?.datei === 'lampe.ino' && ortVon(s.src, m)?.zeile === 3 && mitOrt(`Zeile ${z}: x`, s.src) === 'led.cpp, Zeile 4: x', 'Meldungen nennen Datei und Zeile der ursprünglichen Dateien')
  }
  const zip = zipSync(Object.fromEntries(teile.map(t => [t.name, t.bytes]))), zz = nimm([d('lampe.zip', zip)], uno); ok(zz.art === 'quelltext' && zz.dateien === 5 && s.art === 'quelltext' && zz.src === s.src, 'Zip: dasselbe Ergebnis wie der Ordner')
  const bombe = nimm([d('gross.zip', zipSync({ 'a.ino': new Uint8Array(60 * 2 ** 20) }))], uno); ok(bombe.art === 'nein' && /zu groß/.test(bombe.grund), 'Zip, das riesig auspackt: abgelehnt')
  ok([nimm([d('foto.png', new Uint8Array([137, 80, 0]))], uno), nimm([d('leer.hex', '')], uno), nimm([], uno)].every(x => x.art === 'nein' && x.grund.length > 10), 'Unpassendes: ein Satz statt eines Absturzes')
  // Kopfdateien in Unterordnern: einsetzen, samt gleichnamiger .cpp; was fehlt, wird genannt
  const zu = (o: Record<string, string>, z = uno) => nimm([d('a.zip', zipSync(Object.fromEntries(Object.entries(o).map(([n, x]) => [n, new TextEncoder().encode(x)]))))], z), q0 = '\nvoid setup() {}\nvoid loop() {}'
  const u1 = zu({ 's/s.ino': '#include "lib/regler.h"' + q0, 's/lib/regler.h': '#include "teil/kp.h"\nint regle(int x);', 's/lib/teil/kp.h': '#include "../grenze.h"\n#define KP 3', 's/lib/grenze.h': '#define GRENZE 9', 's/lib/regler.cpp': '#include "regler.h"\nint regle(int x) { return x * KP; }', 's/lib/fremd.cpp': 'int fremd;' })
  ok(u1.art === 'quelltext' && ['#define KP 3', '#define GRENZE 9', 'return x * KP'].every(x => u1.src.split(x).length === 2) && u1.src.indexOf('KP 3') < u1.src.indexOf('void setup') && !u1.src.includes('fremd') && !u1.hinweise.length, `Kopfdateien aus Unterordnern stehen im Text, auch über mehrere Ordner ${JSON.stringify(u1).slice(0, 200)}`)
  if (u1.art === 'quelltext') ok(ortVon(u1.src, u1.src.split('\n').findIndex(l => l.includes('KP 3')) + 1)?.datei === 'lib/teil/kp.h', 'Meldungen nennen auch dort Ordner und Datei')
  const u2 = zu({ 's/s.ino': '#include "lib/regler.h"\n#include "Wire.h"\n#include "esp_wifi.h"\n#include "avr/io.h"' + q0, 's/a.h': '' }); ok(u2.art === 'quelltext' && u2.hinweise.length === 1 && /„lib\/regler\.h"/.test(u2.hinweise[0]) && /s\.ino/.test(u2.hinweise[0]), `fehlende Kopfdatei: ${u2.art === 'quelltext' ? u2.hinweise.join(' | ') : ''}`)
  const u3 = nimm([d('s.ino', '#include "config.h"' + q0)], uno); ok(u3.art === 'quelltext' && /„config\.h"/.test(u3.hinweise.join()), 'auch bei einer einzelnen Datei')
  const kette = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`s/k${i}.h`, `${i < 39 ? `#include "k${i + 1}.h"\n` : ''}#define K${i} 1`])), u4 = zu({ 's/s.ino': '#include "k0.h"' + q0, ...kette }); ok(u4.art === 'quelltext' && u4.src.includes('#define K39 1') && !u4.hinweise.length, '40 Kopfdateien, die einander einbinden: alle da')
  for (const n of ['./s/s.ino', '.sicherung/s/s.ino', 's\\s.ino']) { const x = zu({ [n]: 'int punkt;' + q0 }); ok(x.art === 'quelltext' && x.src.includes('int punkt') && x.name === 's.ino', `Zip mit „${n}" ${x.art === 'nein' ? x.grund : ''}`) }
  const u5 = zu({ 's/s.ino': 'int hier;' + q0, 's/.git/alt.ino': 'int alt;', '__MACOSX/s/._s.ino': 'x' }); ok(u5.art === 'quelltext' && !u5.src.includes('int alt') && !u5.hinweise.length, 'versteckte Ordner neben dem Sketch bleiben draußen')
  // Eine HEX-Datei aus lauter Einzelstücken (jedes zweite Byte)
  const zeile = (typ: number, adr: number, b: number[]) => { const x = [b.length, adr >> 8, adr & 255, typ, ...b]; return ':' + [...x, -x.reduce((p, c) => p + c, 0) & 255].map(v => v.toString(16).padStart(2, '0')).join('') }
  const viele: string[] = []; for (let i = 0; i < 180_000; i++) { if (i % 32768 === 0) viele.push(zeile(4, 0, [i >> 23, i >> 15 & 255])); viele.push(zeile(0, 2 * i & 0xffff, [i ? 0 : 0x0c])) } viele.push(zeile(1, 0, []))
  const rh = (z: Ziel) => { try { const x = nimm([d('viele.hex', viele.join('\n'))], z); return x.art === 'nein' ? x.grund : x.art } catch (e) { return `Absturz: ${(e as Error).message}` } }
  ok(!/Absturz/.test(rh(uno)) && /zu groß|passt nicht|Byte|Adresse/i.test(rh(uno)), `HEX aus 180 000 Einzelstücken: ${rh(uno)}`)
  const alt = nimm([d('ü.ino', new Uint8Array([47, 47, 0xfc, 10, 65]))], uno); ok(alt.art === 'quelltext' && alt.src.startsWith('//ü'), 'ältere Windows-Zeichen im Sketch')
}

// ---------- Pins und Takt ----------
{
  const mega = targetOf('ATmega2560-16AU'), leo = targetOf('ATmega32U4-AU'), uno = targetOf('ATmega328P-AU'), tiny = targetOf('ATtiny85-20SU')
  ok(gpioOfPin('PB7', mega) === 13 && gpioOfPin('PD0', mega) === 21 && gpioOfPin('PL3', mega) === 46 && gpioOfPin('PC7', leo) === 13 && gpioOfPin('PF7', leo) === 18 && gpioOfPin('PB5', uno) === 13 && gpioOfPin('PC5', uno) === 19 && gpioOfPin('PB1', tiny) === 1, 'Pin-Nummern je Chip: Mega, Leonardo, Uno, ATtiny85')
  ok(gpioName(gpioOfPin('PE2', mega)!, mega) === 'PE2' && gpioOfPin('PA0', uno) === undefined, 'Pins ohne Arduino-Nummer behalten ihren Namen')
  ok((Object.keys(AVR_CHIPS) as AvrChip[]).every(c => Object.keys(AVR_CHIPS[c].ports).every(p => [0, 1, 2, 3, 4, 5, 6, 7].every(b => avrPin(c, avrNr(c, p, b)!) === p + b))), 'Nummer und Pin sind umkehrbar')
  ok(mega.ram === 8192 && leo.ram === 2560 && tiny.ram === 512 && mega.defines.__AVR_ATmega2560__ === '1' && !mega.defines.__AVR_ATmega328P__ && targetOf('ATmega168PA').chip === undefined, 'Speicher und Kennungen je Chip; verwandte Chips ohne eigenen Kern')
}

// ---------- Mit der Schaltung ----------
{
  const m = new Bau('Dimmer', 60, 40)
  //                                 1      2 3   4   5   6   7  8  9 10 11 12 13  14 15 16 17 18  19 20  21  22 23
  m.put('MCU', 'U1', 25, 20, 'TASTE - GND +5V GND +5V X1 X2 LED_B - - - DIMM - - - - +5V - +5V GND - REGLER - - - - - RESET - - LED_A'.split(' ').slice(0, 32).join(' '))
    .put('QUARZ=16MHz', 'Y1', 25, 32, 'X1 GND X2 GND').put('R=1k', 'R1', 45, 10, 'DIMM LED1').put('LED=rot', 'D1', 50, 10, 'GND LED1').put('R=10k', 'R2', 45, 20, '+5V REGLER').put('R=10k', 'R3', 45, 25, 'REGLER GND').put('KL', 'J1', 50, 32, '+5V GND')
  const b = m.fertig(), u1 = b.footprints.find(f => f.ref === 'U1')!, pk = new Map(b.footprints.map(f => [f.ref, classify(f)] as const)), takt = taktVon(b, u1, targetOf(u1.value))
  ok(takt.hz === 16e6 && takt.von === 'Quarz Y1' && !takt.annahme, 'Takt aus dem Quarz der Platine')
  const p = nimm([{ name: 'dimmer.elf', bytes: datei('m328-dimmer.hex') }], { name: u1.value, target: targetOf(u1.value), takt })
  if (p.art !== 'programm') ok(false, 'Programm angenommen'); else {
    const r = runBoard(b, pk, {}, emptyConfig(), 0.04, p.programm), t = runBoard(b, pk, {}, emptyConfig(), 0.04, sketch('dimmer')), node = (x: typeof r, n: string) => x.built.netNode.get(n)!, mittel = (x: typeof r, n: string) => { const v = x.result.v[node(x, n)].slice(-600); return v.reduce((s, y) => s + y, 0) / v.length }
    ok(!r.fwError && r.serial.includes('127') && Math.abs(mittel(r, 'DIMM') - mittel(t, 'DIMM')) < 0.06 && mittel(r, 'DIMM') > 2, `mit der Schaltung: Der Teiler liefert 2,5 V, Pin 9 steht im Mittel bei ${mittel(r, 'DIMM').toFixed(2)} V (Quelltext ${mittel(t, 'DIMM').toFixed(2)} V)`)
    ok(r.usedPins.includes(9) && r.usedPins.includes(14) && r.power.R1 > 0 && Math.abs(r.power.R1 / t.power.R1 - 1) < 0.05, `gleiche Verlustleistung in R1 auf beiden Wegen (${(r.power.R1 * 1e3).toFixed(2)} und ${(t.power.R1 * 1e3).toFixed(2)} mW)`)
    const t0 = Date.now(), cut = runBoard(b, pk, {}, emptyConfig(), 60, p.programm, undefined, () => Date.now() - t0 > 500); ok(cut.duration < 60 && cut.cutBy === 'stop' && Date.now() - t0 < 3000, `Abbruch nach der Zeitgrenze (${Date.now() - t0} ms)`)
  }
}

// ---------- RP2040 ----------
{
  const RP = targetOf('RP2040'), rpZiel = { name: 'RP2040', target: RP, takt: { hz: 125e6, von: 'üblich' } }, lade = (n: string) => { const p = nimm([{ name: n, bytes: datei(n) }], rpZiel); if (p.art !== 'programm') throw new Error(p.art === 'nein' ? p.grund : 'kein Programm'); return p.programm }
  type Ein = (t: number, p: number) => number | undefined
  const mit = { vio: 3.3, target: RP }, hoch = (ein?: Ein): Ein => (t, p) => ein?.(t, p)
  const rp = (n: string, dauer: number, ein?: Ein) => lauf(io => baueKern(lade(`rp2040-${n}.uf2`), io), dauer, hoch(ein), mit), tx = (n: string, dauer: number, ein?: Ein) => lauf(io => baueKern(sketch(n), io), dauer, hoch(ein), mit)
  /** Gleiche Wechsel zur gleichen Zeit, ab dem ersten Einschalten */
  const gleich = (a: Lauf, b: Lauf, pin: number, dt: number, was: string) => {
    const f = (l: Lauf) => verlauf(l, pin).filter((e, i, v) => v.slice(0, i + 1).some(q => q.s !== 'down' && q.s !== '0')), x = f(a), y = f(b), n = Math.min(x.length, y.length), d = Math.max(...x.slice(0, n).map((e, i) => Math.abs(e.t - y[i].t)))
    ok(n > 1 && Math.abs(x.length - y.length) <= 1 && x.slice(0, n).every((e, i) => e.s === y[i].s) && d < dt, `RP2040, ${was}: ${n} gleiche Wechsel, größter Zeitunterschied ${(d * 1e3).toFixed(2)} ms`)
  }
  { const x = rp('blinken', 0.12), y = tx('blinken', 0.12); gleich(x, y, 5, 1e-3, 'Blinken, Pin 5'); gleich(x, y, 6, 1e-3, 'Blinken, Pin 6') }
  const dreh: Ein = (t, p) => p === 26 ? t < 0.05 ? 0.66 : t < 0.1 ? 1.65 : 3.2 : undefined; gleich(rp('dimmer', 0.15, dreh), tx('dimmer', 0.15, dreh), 9, 5.2e-3, 'Dimmer, Pin 9')
  { const druck: Ein = (t, p) => p === 2 && (t > 0.01 && t < 0.03 || t > 0.05 && t < 0.07) ? 0 : undefined, x = rp('taster', 0.09, druck), y = tx('taster', 0.09, druck); gleich(x, y, 7, 0.3e-3, 'Taster, Pin 7'); gleich(x, y, 8, 0.3e-3, 'Taster, Pin 8') }
  const pio = rp('pio', 0.0011), h = pio.ev.filter(x => x.pin === 3 && x.s.endsWith('3.3')).slice(1, 60), bits: number[] = [], an = (t: number) => pio.ev.filter(x => x.pin === 4 && x.t <= t).at(-1)?.s.endsWith('3.3') ? 1 : 0, t0 = pio.ev.find(x => x.pin === 4 && x.s.endsWith('3.3'))!.t
  ok(h.every((x, i) => !i || Math.abs(x.t - h[i - 1].t - 4e-6) < 2e-8), 'PIO: 250 kHz nach Teiler 12,5 und Wartetakten')
  for (let i = 0; i < 128; i++) bits.push(an(t0 + (i + 0.5) * 8e-6)); ok(bits.join('') === [0xa5a5a5a5, 0xffff0000, 0x0f0f0f0f, 0x12345678].map(x => (x >>> 0).toString(2).padStart(32, '0')).join(''), 'PIO mit DMA: 128 Bit kommen richtig heraus')
  const irq = rp('pinirq', 0.004, (t, p) => p === 2 && t > 0.003 ? 0 : undefined), ab = irq.ev.filter(x => x.pin === 7).at(-1)!; ok(ab.s === '0' && ab.t > 0.003 && ab.t < 0.003 + 25e-6, `Pin-Interrupt weckt aus dem Schlaf und schaltet ab (${((ab.t - 0.003) * 1e6).toFixed(1)} µs)`)
  ok(rp('hund', 0.012).log.join() === '[Serial1] 0,[Simulation] Der Watchdog hat den Controller neu gestartet.,[Serial1] 1,[Serial1] 2', 'Watchdog: zwei Neustarts, der Merker bleibt')
  // Bootrom-Ersatz: Sollwerte von Hand nach dem Datenblatt (Zählen, Runden zur geraden Zahl, Abrunden, Begrenzen, NaN als Unendlich, Denormale als Null)
  ok(rp('rom', 0.01).log.map(s => s.slice(10)).join() === ['00000009 00000000', '40000001 00000000', '0000000f 00000000', '00000020 00000000', '00000010 00000000', '00000020 00000000', '3f800000 33800000', '3eaaaaab 40400000', '7f800000 00000000', 'ff800000 00000000', 'fffffffe 00000000', '7fffffff 00000000', '00008000 00000010', '00000000 00000000', 'bf000000 00000010', '3f576aa4 3f0a5140', '5b800001 01000001', '00000000 3fe00000', '00000000 40080000', '55555555 3fd55555', '00008000 3fe00000', '00000000 bff00000', '3fc00000 3ff80000', '00000000 00000001'].join(), 'Bootrom-Ersatz: 24 Funktionen über die Verzeichnisse gefunden und richtig gerechnet')
  ok(rp('fliess', 0.005).log.join() === '[Serial1] 0,[Serial1] 479425,[Serial1] 841471,[Serial1] 997497', 'Gleitkomma aus dem Übersetzer: Sinus auf sechs Stellen')
  const weg = rp('absturz', 0.01).k, k2 = rp('kern2', 0.01).k; ok(weg.dead && /0x30000000.*HardFault/.test(weg.error) && k2.dead && /zweiten Prozessorkern/.test(k2.error), 'Zugriff ins Leere und zweiter Kern: hält an und sagt, warum')
  // Datei prüfen
  const uf = datei('rp2040-blinken.uf2'), ohne = uf.slice(); ohne[32] ^= 1; const nein = (n: string, b: Uint8Array, z = rpZiel) => { const p = nimm([{ name: n, bytes: b }], z); return p.art === 'nein' ? p.grund : '' }
  ok(/Startstufe/.test(nein('a.uf2', ohne)) && /RP2040.*ATmega328P/.test(nein('a.uf2', uf, { ...rpZiel, name: 'ATmega328P', target: targetOf('ATmega328P') })) && /kein|fehlt/.test(nein('a.bin', new Uint8Array(600).fill(7))), 'falsche Prüfsumme, falscher Controller, beliebige Bytes: abgelehnt mit Grund')
  const elf = lade('rp2040-blinken.elf'), ab2 = lade('rp2040-blinken.uf2'); ok(elf.art === 'rp2040' && ab2.art === 'rp2040' && elf.flash.every((x, i) => x === ab2.flash[i]), 'ELF und UF2 ergeben denselben Speicher')
  // Verfälschte Programme: enden immer, werfen nie
  let tot = 0; const von = Date.now(); for (let n = 0; n < 24; n++) { const f = ab2.flash.slice(); let z = n * 7919 + 1; for (let i = 0; i < 40; i++) { z = z * 1103515245 + 12345 & 0x7fffffff; f[0x1c0 + z % (f.length - 0x1c0)] = z >> 16 } const r = lauf(io => new RpKern({ art: 'rp2040', flash: f }, io), 0.004, undefined, mit); if (r.k.dead) tot++ }
  ok(Date.now() - von < 60_000, `24 verfälschte Programme: keine Ausnahme, kein Hängen (${tot} angehalten, ${Date.now() - von} ms)`)
}
// ---------- Merken ----------
{
  const alt = liesAblage('{"src":"void loop(){}","on":true}'); ok(alt.src === 'void loop(){}' && alt.on && alt.nutze === 'quelltext', 'Einträge früherer Versionen')
  const roh = datei('m328-dimmer.hex'), f = packe('dimmer.hex', roh), a = liesAblage(schreibeAblage({ src: '', on: true, nutze: 'datei', datei: f, takt: 8e6 }).text), z = a.datei && auspacken(a.datei)
  ok(!!z && z.length === roh.length && z.every((x, i) => x === roh[i]) && a.takt === 8e6 && hatInhalt(a), 'fertige Datei übersteht das Merken')
  ok(auspacken({ name: 'x', daten: f.daten.slice(0, 40) }) === undefined && auspacken({ name: 'x', daten: '%%%' }) === undefined && liesAblage('kaputt').src === '' && liesAblage('{"nutze":"datei","takt":-5}').nutze === 'quelltext', 'beschädigte Einträge fallen weg')
  const riesig = packe('zero.bin', new Uint8Array(30 * 2 ** 20)); ok(riesig.daten.length < 60_000 && auspacken(riesig) === undefined, 'Eintrag, der riesig auspackt: abgelehnt')
  const gross = schreibeAblage({ src: 'sketch', on: true, nutze: 'datei', datei: { name: 'gross.uf2', daten: 'A'.repeat(2e6) } }); ok(gross.ohne === 'gross.uf2' && liesAblage(gross.text).src === 'sketch', 'zu große Datei: Der Quelltext bleibt trotzdem')
  ok(kennung('a', 'c', 1) !== kennung('b', 'c', 1) && kennung('a', 'c', 1) !== kennung('a', 'c', 2), 'Übersetzung gilt nur für genau diesen Text und Takt')
  // Projektdatei: nur auf Wunsch
  const m = new Map<string, string>(), s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) }, key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size } }
  const b = new Bau('P', 30, 30).put('R=1k', 'R1', 10, 10, 'A GND').b, fw = (mit: boolean) => JSON.stringify({ src: 'geheim', on: true, nutze: 'quelltext', ...(mit ? { mit: true } : {}) })
  writeInputs(b, { fw: fw(false), power: '{"R1":1}' }, 1, s); ok(!JSON.stringify(withInputs(b, s)).includes('geheim'), 'Quelltext bleibt ohne Haken aus der Projektdatei')
  writeInputs(b, { fw: fw(true), power: '{"R1":1}' }, 2, s); const p = withInputs(b, s); m.clear(); ok(liesAblage(readInputs(p, s).v.fw).src === 'geheim', 'mit Haken reist er mit und wird wieder gelesen')
}
// ---------- Zwei Controller ----------
{
  const pins = (n: string) => `- - GND +5V GND +5V - - - - - - ${n} - - - - +5V - +5V GND - - - - - - - - - - -`, m = new Bau('Zwei', 60, 40).put('MCU', 'U1', 15, 20, pins('ERST')).put('MCU', 'U2', 35, 20, pins('ZWEIT')).put('R=1k', 'R1', 50, 10, 'ERST GND').put('R=1k', 'R2', 50, 15, 'ZWEIT GND').put('KL', 'J1', 50, 32, '+5V GND'), b = m.fertig(), pk = new Map(b.footprints.map(f => [f.ref, classify(f)] as const))
  ok(controllerListe(b, pk, {}).map(f => f.ref).join() === 'U1,U2' && zielVon(b, b.footprints[0]).takt.annahme === true && zielVon(b, b.footprints[0], 1e6).takt.hz === 1e6, 'beide Controller erkannt; ohne Quarz ist der Takt eine Annahme')
  const src = 'void setup() { pinMode(9, OUTPUT); digitalWrite(9, HIGH); }\nvoid loop() { delay(1); }', v = (cfg: object, n: string) => { const r = runBoard(b, pk, {}, { ...emptyConfig(), ...cfg }, 0.002, src); return r.result.v[r.built.netNode.get(n)!].at(-1)! }
  ok(v({}, 'ERST') > 4 && v({}, 'ZWEIT') < 0.1 && v({ fwRef: 'U2' }, 'ZWEIT') > 4 && v({ fwRef: 'U2' }, 'ERST') < 0.1, 'Die Firmware treibt nur die Pins des gewählten Controllers')
  ok(renameSim({ ...emptyConfig(), fwRef: 'U2' }, { refs: new Map([['U2', 'U7']]), nets: new Map() }).fwRef === 'U7', 'beim Umbenennen zieht die Wahl mit')
  // Aufgestecktes Pico-Modul: Pins über ihre Namen, 3,3 V an den Ausgängen, versorgt mit 5 V
  const zc = zweiController(), pz = new Map(zc.footprints.map(f => [f.ref, classify(f)] as const)), u = controllerListe(zc, pz, {}); ok(u.map(f => f.ref).join() === 'U1,U2', 'Pico-Modul und ATmega erkannt')
  const uf = nimm([{ name: 'b.uf2', bytes: datei('rp2040-blinken.uf2') }], zielVon(zc, u[0])); if (uf.art !== 'programm') throw new Error('UF2')
  const r = runBoard(zc, pz, {}, emptyConfig(), 0.02, uf.programm), an = (n: string, t: number) => r.result.v[r.built.netNode.get(n)!][Math.round(t / 0.02 * 1200)]
  ok(an('P5', 0.005) > 2.5 && an('P5', 0.005) < 3.3 && an('P5', 0.015) < 0.1 && an('LED', 0.005) < 0.1 && !r.fwError && r.usedPins.includes(5), `UF2 blinkt auf der Schaltung (${an('P5', 0.005).toFixed(2)} V am Pin mit LED)`)
  ok(!steckplatine('PicoBlade 2 Pin') && !brettOf(zc, { ...u[0], value: 'PICO fuse 5A', pads: u[0].pads.slice(0, 2) }) && steckplatine('Arduino Nano')?.vio === 5 && !steckplatine('Arduino Nano ESP32') && istZusatz('nRF24L01+'), 'Stecker und Sicherungen namens Pico und Funkmodule sind keine Controller')
}
console.log(failed ? `\n${failed} Prüfungen fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
