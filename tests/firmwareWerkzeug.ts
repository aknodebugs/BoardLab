// Firmware-Werkzeug für die KI: Pinbelegung lesen, Sketch prüfen, nichts übertragen.  Start: npx tsx tests/firmwareWerkzeug.ts
import './fixtures/heim'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBoard } from '../src/core/firmware/cosim'
import { emptyConfig } from '../src/core/circuit/build'
import { classify } from '../src/core/packages'
import { Files } from '../src/mcp/files'
import { checkFirmware } from '../src/mcp/firmware'
import { Bau } from './golden/kit'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const dir = mkdtempSync(join(tmpdir(), 'fw-'))
try {
  const m = new Bau('Firmware', 60, 40)
  m.put('WROOM', 'U1', 22, 18, '+3V3 EN - - - - LED TASTER GND - RXD TXD - - - - - - GND').put('R=1k', 'R1', 45, 10, 'LED LED_A').put('LED=rot', 'D1', 50, 10, 'GND LED_A').put('KL', 'J1', 50, 30, '+3V3 GND')
  const b = m.fertig(), files = new Files([dir]), run = (a: Parameters<typeof checkFirmware>[1]) => checkFirmware(b, a, files) as unknown as Record<string, any>
  const p = run({}); ok(p.controller?.ref === 'U1' && /C3/.test(p.controller.simulated_as) && p.pins.some((x: any) => x.gpio === 8 && x.net === 'LED') && p.pins.some((x: any) => x.gpio === 9 && x.net === 'TASTER'), 'Pinbelegung: GPIO 8 = LED, GPIO 9 = TASTER')
  ok(/^nicht geprüft/.test(p.sketch) && p.compiles === undefined, 'ohne Sketch steht „nicht geprüft" da')
  const good = 'void setup(){ Serial.begin(115200); pinMode(8, OUTPUT); pinMode(3, OUTPUT); Serial.println("bereit"); }\nvoid loop(){ digitalWrite(8, HIGH); delay(5); digitalWrite(8, LOW); delay(5); }'
  const g = run({ sketch: good, run_ms: 30 })
  ok(g.compiles === true && g.serial.includes('bereit') && g.simulated_ms === 30, 'Sketch übersetzt und mit der Schaltung gerechnet')
  ok(g.pins_used.some((x: any) => x.gpio === 8 && x.net === 'LED') && /GPIO 3\b/.test(g.not_on_board) && g.never_touched.some((x: string) => /9 TASTER/.test(x)), 'falscher und vergessener Pin werden genannt')
  ok(g.not_checked.some((x: string) => /übertragen wird nichts/.test(x)), 'sagt, was nicht geprüft ist')
  const bad = run({ sketch: 'void setup(){ int x = ; }\nvoid loop(){}' }); ok(bad.compiles === false && bad.errors.length > 0 && bad.serial === undefined && /Nicht gerechnet/.test(bad.not_checked[0]), 'Fehler im Sketch: gemeldet, nicht gerechnet')
  writeFileSync(join(dir, 'a.ino'), good); writeFileSync(join(dir, 'geheim.txt'), 'x')
  ok(run({ path: join(dir, 'a.ino'), run_ms: 5 }).compiles === true, 'Datei aus einem freigegebenen Ordner')
  const err = (a: Parameters<typeof checkFirmware>[1], f = files) => { try { checkFirmware(b, a, f); return '' } catch (e) { return (e as Error).message } }
  ok(/nur Arduino-Sketche/.test(err({ path: join(dir, 'geheim.txt') })) && /außerhalb der freigegebenen/.test(err({ path: join(dir, 'a.ino') }, new Files([join(dir, 'anders')]))), 'andere Dateiarten und fremde Ordner nicht')
  ok(/nicht beides/.test(err({ sketch: 'x', path: 'y.ino' })) && /fehlt/.test(err({ run_ms: 5 })), 'widersprüchliche Angaben abgelehnt')
  let n = 0; const cut = runBoard(b, new Map(b.footprints.map(f => [f.ref, classify(f)])), {}, emptyConfig(), 0.03, good, undefined, () => ++n > 100)
  ok(cut.result.t.length < 1200 && cut.duration < 0.03 && Math.abs(cut.duration / 0.03 - cut.result.t.length / 1200) < 1e-6 && cut.result.v.every(v => v.length === cut.result.t.length), 'vorzeitig beendet: Dauer und Kurven sagen, wie weit gerechnet ist')
  // 20 MHz: Ein einziger der 1200 Abschnitte hat Zehntausende Flanken, die Uhr muss auch darin gelten
  const t0 = Date.now(), fast = runBoard(b, new Map(b.footprints.map(f => [f.ref, classify(f)])), {}, emptyConfig(), 5, 'void setup(){ ledcSetup(0,20000000,1); ledcAttachPin(8,0); ledcWrite(0,1); }\nvoid loop(){ delay(1); }', undefined, () => Date.now() - t0 > 300), took = Date.now() - t0
  ok(took < 3000 && fast.duration > 0 && fast.duration < 5 && fast.result.t.length >= 1 && fast.result.t.at(-1)! <= fast.duration && [...fast.result.v, ...fast.result.i].every(x => x.length === fast.result.t.length) && Number.isFinite(fast.result.pAvg[0]), `schnelles PWM: endet nach ${took} ms mitten im Abschnitt, mit mindestens einem Wert`)
  const talk = run({ sketch: 'String s="x"; void setup(){ Serial.begin(115200); for(int i=0;i<17;i++){ s=s+s; } }\nvoid loop(){ Serial.println(s); delay(1); }', run_ms: 100 })
  ok(JSON.stringify(talk).length < 20_000 && talk.serial.length > 0 && /gekürzt/.test(talk.serial_cut) && /Zeichen\)$/.test(talk.serial.at(-1)), `lange serielle Ausgabe: gekürzt, und das steht da (${talk.serial_cut})`)
  const word = 'x'.repeat(50_000), wrong = run({ sketch: `void setup(){ int a = ${word}; }\nvoid loop(){}` }), odd = run({ sketch: `#include <${word}.h>\nvoid setup(){}\nvoid loop(){}`, run_ms: 5 })
  ok(wrong.compiles === false && [wrong, odd].every(x => JSON.stringify(x).length < 20_000) && /Zeichen\)$/.test(wrong.errors[0]), 'auch Fehler und Warnungen mit überlangem Text sind gekürzt')
  ok(g.serial_cut === undefined && g.serial.includes('bereit'), 'kurze Ausgabe bleibt, wie sie ist')
  // Fertige Programme und Sketche aus mehreren Dateien
  {
    const av = new Bau('AVR', 60, 40).put('MCU', 'U1', 25, 20, '- - GND +5V GND +5V X1 X2 - - - - DIMM - - - - +5V - +5V GND - REGLER - - - - - - - - KNOPF').put('QUARZ=16MHz', 'Y1', 25, 32, 'X1 GND X2 GND').put('R=1k', 'R1', 45, 10, 'DIMM GND').put('R=10k', 'R2', 45, 20, '+5V REGLER').put('R=10k', 'R3', 45, 25, 'REGLER GND').put('KL', 'J1', 50, 32, '+5V GND').fertig()
    const hex = join(import.meta.dirname, 'fixtures/firmware/programme/m328-dimmer.hex'), ff = new Files([dir, join(import.meta.dirname, 'fixtures')]), r = checkFirmware(av, { path: hex, run_ms: 20 }, ff) as unknown as Record<string, any>
    ok(r.program?.runs_with === 'AVR-Emulation, taktgenau' && r.program.clock_mhz === 16 && /Quarz Y1/.test(r.program.clock_from) && r.serial.includes('127') && r.pins_used.some((x: any) => x.gpio === 9 && x.net === 'DIMM') && r.compiles === undefined, 'fertiges Programm: läuft taktgenau, Kern und Takt stehen dabei')
    ok(/KNOPF/.test(r.never_touched?.join()) && !r.not_on_board, 'unbenutzter Pin genannt, die serielle Schnittstelle ohne Anschluss nicht')
    writeFileSync(join(dir, 'esp.bin'), Buffer.from([0xe9, 2, 2, 0x20, ...Array(60).fill(0)])); let warum = ''; try { checkFirmware(av, { path: join(dir, 'esp.bin') }, ff) } catch (e) { warum = (e as Error).message } ok(/ESP/.test(warum) && /ATmega328P/.test(warum), 'fremdes Programm: Fehler nennt beide Controller')
    writeFileSync(join(dir, 'led.h'), '#define LED 9\nvoid an();'); writeFileSync(join(dir, 'led.cpp'), '#include "led.h"\nvoid an() { digitalWrite(LED, HIGH); }'); writeFileSync(join(dir, 'haupt.ino'), '#include "led.h"\nvoid setup() { pinMode(LED, OUTPUT); an(); }\nvoid loop() { delay(1); }')
    const mehr = checkFirmware(av, { path: join(dir, 'haupt.ino'), run_ms: 5 }, ff) as unknown as Record<string, any>; ok(mehr.compiles === true && mehr.files === 3 && mehr.pins_used.some((x: any) => x.gpio === 9), 'Sketch mit eigener Kopfdatei und .cpp: gehört zusammen')
    mkdirSync(join(dir, 'tief/lib'), { recursive: true }); writeFileSync(join(dir, 'tief/lib/pin.h'), '#include "../../led.h"\n#define PIN 8\nvoid um();'); writeFileSync(join(dir, 'tief/lib/pin.cpp'), '#include "pin.h"\nvoid um() { digitalWrite(PIN, HIGH); }'); writeFileSync(join(dir, 'tief/tief.ino'), '#include "lib/pin.h"\nvoid setup() { pinMode(PIN, OUTPUT); um(); }\nvoid loop() { delay(1); }')
    const unter = checkFirmware(av, { path: join(dir, 'tief/tief.ino'), run_ms: 5 }, ff) as unknown as Record<string, any>; ok(unter.compiles === true && unter.files === 3 && unter.pins_used.some((x: any) => x.gpio === 8) && !JSON.stringify(unter).includes('#define'), `Kopfdatei aus einem Unterordner samt .cpp; Dateien außerhalb des Sketches bleiben ungelesen (${unter.files})`)
    ok(/led\.h.*liegt nicht in der Auswahl/.test(JSON.stringify(unter)), 'die fehlende Kopfdatei steht in der Antwort')
    let falsch = ''; try { checkFirmware(av, { controller: 'U9' }, ff) } catch (e) { falsch = (e as Error).message } ok(/U9.*Erkannt: U1/.test(falsch), 'unbekannter Controller: genannt, welche es gibt')
  }
  const none = checkFirmware(new Bau('Leer', 20, 20).put('R=1k', 'R1', 10, 10, 'A GND').b, { sketch: good }, files) as unknown as Record<string, any>
  ok(none.controller === null && /kein Controller/.test(none.not_checked[0]), 'ohne Controller: nicht gerechnet, und das steht da')
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
