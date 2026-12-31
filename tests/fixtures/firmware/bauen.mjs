// Übersetzt die Probesketche mit einem vorhandenen arduino-cli (nur Kern arduino:avr nötig) und legt die Ergebnisse unter programme/ ab:
//   node tests/fixtures/firmware/bauen.mjs <Pfad zu arduino-cli>
// Startdateien und Sketche sind selbst geschrieben (avr/, sketche/); aus dem Übersetzer kommen nur avr-libc (BSD) und libgcc.
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const hier = dirname(fileURLToPath(import.meta.url)), cli = process.argv[2]
if (!cli) throw new Error('Pfad zu arduino-cli fehlt')
const LISTE = { m328: ['blinken', 'dimmer', 'taster', 'fuehler', 'leistung', 'schlaf'], m2560: ['blinken', 'dimmer', 'taster'], m32u4: ['blinken', 'dimmer', 'taster'], t85: ['tiny'] }
const tmp = mkdtempSync(join(tmpdir(), 'proben-'))
try {
  cpSync(join(hier, 'avr'), join(tmp, 'user/hardware/probe/avr'), { recursive: true }); mkdirSync(join(hier, 'programme'), { recursive: true })
  const env = { ...process.env, ARDUINO_DIRECTORIES_USER: join(tmp, 'user'), ARDUINO_UPDATER_ENABLE_NOTIFICATION: 'false', ARDUINO_METRICS_ENABLED: 'false' }
  for (const [chip, namen] of Object.entries(LISTE)) for (const n of namen) {
    const aus = join(tmp, `${chip}-${n}`)
    execFileSync(cli, ['compile', '-b', `probe:avr:${chip}`, '--build-path', aus, join(hier, 'sketche', n)], { env, stdio: ['ignore', 'ignore', 'inherit'] })
    copyFileSync(join(aus, `${n}.ino.hex`), join(hier, 'programme', `${chip}-${n}.hex`))
    if (chip === 'm328' && n === 'blinken') copyFileSync(join(aus, `${n}.ino.elf`), join(hier, 'programme', `${chip}-${n}.elf`))
    console.log(`${chip}-${n}`)
  }
} finally { rmSync(tmp, { recursive: true, force: true }) }
