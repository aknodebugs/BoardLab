// Vorhandenes arduino-cli finden und aufrufen: Pfade, Meldungen, Zeitgrenze, Abbruch. Start: npx tsx tests/arduinoCli.ts
// Der echte Lauf braucht die Arduino IDE mit „Arduino AVR Boards"; ohne sie wird er übersprungen.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { avrSpeicher, liesHex } from '../src/core/firmware/lader'
import { cliInfo, findeCli, gehtNicht, meldungen, uebersetze } from '../src/net/arduinoCli'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const dir = mkdtempSync(join(tmpdir(), 'cli-test-'))
try {
  const name = process.platform === 'win32' ? 'arduino-cli.exe' : 'arduino-cli', ide = join(dir, 'lokal/Programs/arduino-ide/resources/app/lib/backend/resources', name), pfad = join(dir, 'pfad', name)
  for (const f of [ide, pfad]) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, '') }
  ok(findeCli({ LOCALAPPDATA: join(dir, 'lokal'), PATH: dirname(pfad) }) === ide, 'Arduino IDE wird vor dem Suchpfad gefunden')
  ok(findeCli({ PATH: dirname(pfad) }) === pfad && findeCli({ PATH: '.' }) === '' && findeCli({ PATH: join(dir, 'leer') }) === '', 'sonst der Suchpfad, nie der aktuelle Ordner; fehlt es: leer')
  ok(await cliInfo('') === null, 'ohne Programm: keine Angaben, kein Absturz')
  const i = { exe: 'x', version: '1', kerne: { 'arduino:avr': '1.8.8' } }
  ok(gehtNicht(i, 'atmega328p') === '' && /ATtiny85/.test(gehtNicht(i, 'attiny85')) && /nicht installiert/.test(gehtNicht({ ...i, kerne: {} }, 'atmega328p')) && !!gehtNicht(i, undefined), 'sagt, warum es für einen Chip nicht geht')
  const m = meldungen("C:\\Temp\\boardlab-sketch-a\\boardlab\\boardlab.ino:12:5: error: 'foo' was not declared in this scope\n/x/libraries/Y/Y.h:3:1: warning: comparison is always true [-Wtype-limits]\nIn file included from x\nC:\\Temp\\boardlab\\boardlab.ino:1:10: fatal error: Fehlt.h: No such file or directory")
  ok(m.fehler[0] === "Zeile 12: 'foo' was not declared in this scope" && /^Zeile 1: Fehlt\.h/.test(m.fehler[1]) && m.warnungen[0] === 'Y.h, Zeile 3: comparison is always true', 'Meldungen mit Zeile, fremde Dateien mit Namen, ohne Pfade')

  const echt = await cliInfo()
  if (!echt || gehtNicht(echt, 'atmega328p')) console.log('  (Lauf mit arduino-cli übersprungen)')
  else {
    const reste = () => readdirSync(tmpdir()).filter(x => x.startsWith('boardlab-sketch-')).length, vorher = reste()
    const g = await uebersetze(echt, { src: 'void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, !digitalRead(13)); delay(100); }', chip: 'atmega328p', takt: 8e6 })
    ok(g.ok && !!g.hex && avrSpeicher(liesHex(g.hex), 32768, 1024).flash.length > 400 && /^arduino-cli \d/.test(g.womit), `übersetzt mit ${g.womit}`)
    const f = await uebersetze(echt, { src: 'void setup() {\n  gibtsnicht();\n}\nvoid loop() {}', chip: 'atmega328p', takt: 16e6 }); ok(!f.ok && /^Zeile 2: .*gibtsnicht/.test(f.fehler[0]), `Fehler im Sketch: ${f.fehler[0]}`)
    const stop = new AbortController(), t0 = Date.now(), p = uebersetze(echt, { src: 'void setup() {}\nvoid loop() {}', chip: 'atmega2560', takt: 16e6, signal: stop.signal }); setTimeout(() => stop.abort(), 300)
    const a = await p; ok(!a.ok && a.fehler[0] === 'Abgebrochen.' && Date.now() - t0 < 6000, `Abbruch wirkt nach ${Date.now() - t0} ms`)
    ok(reste() <= vorher, 'die eigenen Ordner sind wieder weg')
  }
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log(failed ? `\n${failed} Prüfungen fehlgeschlagen` : '\nAlle Tests bestanden'); process.exit(failed ? 1 : 0)
