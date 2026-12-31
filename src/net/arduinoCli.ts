// Arduino-Sketche mit dem Übersetzer der Arduino-Umgebung übersetzen, wenn der Nutzer sie installiert hat. BoardLab liefert arduino-cli
// (GPL-3) nicht mit und lädt nichts nach: weder das Programm noch Kerne oder Bibliotheken. Es ruft nur auf, was da ist – ohne Shell, mit
// fester Argumentliste, in einem eigenen Ordner, mit Zeitgrenze und jederzeit abbrechbar. Fehlt es, bleibt der eingebaute Übersetzer.
// Nur für Node/Electron, nicht für die Oberfläche.
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { AVR_CHIPS, type AvrChip } from '../core/firmware/avrChips'
import { isFile, killTree, onPath, startProgram } from './programs'

export interface CliInfo { exe: string; version: string; /** installierte Kerne, z. B. „arduino:avr" → „1.8.8" */ kerne: Record<string, string> }
export interface Uebersetzt { ok: boolean; /** Inhalt der HEX-Datei */ hex?: Uint8Array; /** Fehler und Warnungen, je Eintrag „Zeile N: …" */ fehler: string[]; warnungen: string[]; /** womit übersetzt wurde, für die Anzeige */ womit: string }
export interface Auftrag { src: string; chip: AvrChip; takt: number; signal?: AbortSignal }

const ZEIT = 180_000, AUSGABE_MAX = 2e6, SKETCH_MAX = 1e6
const WIN = process.platform === 'win32', NAME = WIN ? 'arduino-cli.exe' : 'arduino-cli'
/** Orte der Arduino IDE 2 unter Windows, macOS und Linux; danach der Suchpfad */
export function findeCli(env: NodeJS.ProcessEnv = process.env): string {
  const innen = ['resources', 'app', 'lib', 'backend', 'resources', NAME]
  const orte = [env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'arduino-ide', ...innen), env.ProgramFiles && join(env.ProgramFiles, 'Arduino IDE', ...innen), env.ProgramFiles && join(env.ProgramFiles, 'Arduino CLI', NAME), !WIN && join('/Applications/Arduino IDE.app/Contents/Resources/app/lib/backend/resources', NAME)]
  return orte.filter((x): x is string => !!x).find(isFile) ?? onPath([NAME], env)
}

/** Umgebung des Aufrufs: keine Meldungen über neue Fassungen, und ein toter Vermittler, damit wirklich nichts nachgeladen wird */
const umgebung = (): NodeJS.ProcessEnv => ({ ...process.env, ARDUINO_UPDATER_ENABLE_NOTIFICATION: 'false', ARDUINO_METRICS_ENABLED: 'false', ARDUINO_NETWORK_PROXY: 'http://127.0.0.1:9' })
/** Einstellungen der Arduino IDE (Ordner für Kerne und Bibliotheken); ohne sie gelten die Vorgaben von arduino-cli */
function einstellungen(): string[] { const f = join(homedir(), '.arduinoIDE', 'arduino-cli.yaml'); return isFile(f) ? ['--config-file', f] : [] }

function rufe(exe: string, args: string[], zeit: number, signal?: AbortSignal): Promise<{ code: number | null; out: string; err: string; ende?: 'zeit' | 'abbruch' }> {
  return new Promise(fertig => {
    if (signal?.aborted) return fertig({ code: null, out: '', err: '', ende: 'abbruch' })
    let out = '', err = '', ende: 'zeit' | 'abbruch' | undefined, zu = false
    const c = startProgram(exe, [...einstellungen(), '--no-color', ...args], { env: umgebung(), cwd: tmpdir(), stdio: ['ignore', 'pipe', 'pipe'] })
    const schluss = (code: number | null) => { if (zu) return; zu = true; clearTimeout(uhr); signal?.removeEventListener('abort', ab); fertig({ code, out, err, ende }) }
    // Der Übersetzer startet viele Kindprozesse: alle beenden
    const weg = (warum: 'zeit' | 'abbruch') => { ende ??= warum; killTree(c); setTimeout(() => schluss(null), 3000).unref() }
    const uhr = setTimeout(() => weg('zeit'), zeit), ab = () => weg('abbruch')
    signal?.addEventListener('abort', ab)
    c.stdout!.setEncoding('utf8').on('data', (d: string) => { if (out.length < AUSGABE_MAX) out += d })
    c.stderr!.setEncoding('utf8').on('data', (d: string) => { if (err.length < AUSGABE_MAX) err += d })
    c.on('error', e => { err += e.message; schluss(null) }); c.on('close', schluss)
  })
}

/** Fassung und installierte Kerne; null = nicht installiert oder antwortet nicht */
export async function cliInfo(exe = findeCli()): Promise<CliInfo | null> {
  if (!exe) return null
  const [v, k] = await Promise.all([rufe(exe, ['version', '--json'], 20_000), rufe(exe, ['core', 'list', '--json'], 30_000)])
  try {
    const version = String((JSON.parse(v.out) as { VersionString?: string }).VersionString ?? ''), liste = JSON.parse(k.out) as { platforms?: { id?: string; installed_version?: string }[] }
    return { exe, version, kerne: Object.fromEntries((liste.platforms ?? []).filter(p => p.id && p.installed_version).map(p => [p.id!, p.installed_version!])) }
  } catch { return null }
}

/** Board der Arduino-Umgebung für einen Chip; undefined = dafür gibt es im Kern arduino:avr keins */
const BOARD: Partial<Record<AvrChip, string>> = { atmega328p: 'arduino:avr:uno', atmega2560: 'arduino:avr:mega', atmega32u4: 'arduino:avr:leonardo' }
/** Kann diese Installation für den Chip übersetzen? '' = ja, sonst der Grund */
export function gehtNicht(i: CliInfo, chip: AvrChip | undefined): string {
  if (!chip || !BOARD[chip]) return chip ? `Der Kern „Arduino AVR Boards" kennt den ${AVR_CHIPS[chip].name} nicht. Das Programm in der Arduino-Umgebung übersetzen und die .hex hineinziehen.` : 'Ausführen kann BoardLab fertige Programme nur für ATmega328P, ATmega2560, ATmega32U4 und ATtiny85.'
  return i.kerne['arduino:avr'] ? '' : 'In der Arduino-Umgebung ist „Arduino AVR Boards" nicht installiert.'
}

/** Meldungen des Übersetzers: „…\\sketch.ino:12:5: error: …" → „Zeile 12: …"; Fundstellen in fremden Dateien behalten den Dateinamen */
export function meldungen(text: string): { fehler: string[]; warnungen: string[] } {
  const fehler: string[] = [], warnungen: string[] = []
  for (const z of text.split(/\r?\n/)) {
    const m = /^(.*?):(\d+):(?:\d+:)?\s*(fatal error|error|warning):\s*(.+)$/.exec(z); if (!m) continue
    const datei = m[1].split(/[\\/]/).pop()!, s = `${/^boardlab\.ino/.test(datei) ? '' : `${datei}, `}Zeile ${m[2]}: ${m[4]}`.replace(/\s*\[-W[^\]]*\]$/, ''), l = m[3] === 'warning' ? warnungen : fehler
    if (l.length < 20 && !l.includes(s)) l.push(s)
  }
  return { fehler, warnungen }
}

export async function uebersetze(i: CliInfo, a: Auftrag): Promise<Uebersetzt> {
  const womit = `arduino-cli ${i.version}, Arduino AVR Boards ${i.kerne['arduino:avr'] ?? '?'}`, nein = (...fehler: string[]): Uebersetzt => ({ ok: false, fehler, warnungen: [], womit })
  const warum = gehtNicht(i, a.chip); if (warum) return nein(warum)
  if (a.src.length > SKETCH_MAX) return nein('Der Sketch ist zu groß.')
  if (!(Number.isInteger(a.takt) && a.takt >= 32_000 && a.takt <= 32e6)) return nein('Der Takt des Controllers ist nicht angegeben.')
  const dir = await mkdtemp(join(tmpdir(), 'boardlab-sketch-'))
  try {
    const sketch = join(dir, 'boardlab'), bau = join(dir, 'bau'); await mkdir(sketch); await writeFile(join(sketch, 'boardlab.ino'), a.src, 'utf8')
    const r = await rufe(i.exe, ['compile', '--fqbn', BOARD[a.chip]!, '--build-property', `build.f_cpu=${a.takt}L`, '--build-path', bau, '--warnings', 'default', sketch], ZEIT, a.signal)
    if (r.ende === 'abbruch') return nein('Abgebrochen.')
    if (r.ende === 'zeit') return nein(`Das Übersetzen dauerte länger als ${ZEIT / 60_000} Minuten und wurde beendet.`)
    const m = meldungen(r.err + '\n' + r.out)
    if (r.code !== 0) return { ok: false, womit, warnungen: m.warnungen, fehler: m.fehler.length ? m.fehler : [r.err.replaceAll(dir, '').trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 600) || 'arduino-cli hat das Übersetzen abgebrochen, ohne einen Grund zu nennen.'] }
    const hex = join(bau, 'boardlab.ino.hex'); if ((await stat(hex)).size > 4e6) return nein('Das übersetzte Programm ist unerwartet groß.')
    return { ok: true, hex: new Uint8Array(await readFile(hex)), womit, ...m, fehler: [] }
  } catch (e) { return nein(`Das Übersetzen ist gescheitert: ${(e as Error).message}`) } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}) }
}
