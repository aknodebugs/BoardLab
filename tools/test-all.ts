// Führt alle Testdateien unter tests/ aus, jede in einem eigenen Prozess, mehrere gleichzeitig.
//   npm test                 alle Tests ohne Netz und ohne lokales Sprachmodell
//   npm test -- --alle       auch die Tests, die Internet oder Ollama brauchen
//   npm test -- drc pour     nur diese Tests (Name ohne .ts)
//   npm test -- --json x.json  Ergebnis zusätzlich als JSON
//   npm test -- --streng     auch dann Rückgabe 1, wenn ein Teil übersprungen wurde, der auf jedem Rechner laufen müsste
//   npm test -- --nur-projekt  so tun, als gäbe es auf dem Rechner nur diesen Projektordner (wie auf dem Prüfserver)
//   npm test -- --prozesse 4 Zahl der gleichzeitigen Prozesse (sonst nach Kernen und freiem Speicher)
// Rückgabe 1, sobald ein Test fehlschlägt oder hängt. Was mangels Voraussetzung (volle Bibliothek, Freerouting, eigene
// Platinen, Internet) nicht lief, wird gezählt und am Ende aufgeführt: „bestanden" heißt sonst mehr, als geprüft ist.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { cpus, freemem, tmpdir } from 'node:os'
import { basename, resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { killTree } from '../src/net/programs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Tests mit besonderen Voraussetzungen. 'netz': Internet (LCSC, GitHub …), 'ollama': laufender Ollama-Server. */
const NEEDS: Record<string, 'netz' | 'ollama'> = {
  online: 'netz', datenblaetterNetz: 'netz',
}
/** Zeitgrenze je Test in Sekunden (Standard 300) */
const TIMEOUT: Record<string, number> = { entwurf: 900, easyedaAbbruch: 900, beispielwuensche: 600, gehaeuseMass: 600, gemeinsam: 600, design: 600, freerouting: 600, place: 600, score: 600, power: 600, bausteine: 600, offenePunkte: 600, sicherheit: 600, vorschlaege: 600, relais: 600, grundbibliothek: 600 }

/**
 * Tests, die auf manchen Rechnern zu Recht etwas auslassen, mit dem Grund. Überspringt ein anderer Test etwas, ist das ein Mangel:
 * Er wird am Ende gesondert genannt und mit --streng als Fehler gewertet.
 */
const MAY_SKIP: Record<string, string> = {
  online: 'Internet', datenblaetterNetz: 'Internet', freerouting: 'Programm Freerouting', bringup: 'eigene Platinen (BOARDLAB_BRINGUP_DIR)', easyedaSchematic: 'eigene Projekte (BOARDLAB_EASYEDA_DIR)', hotLoop: 'eigene Projekte (BOARDLAB_EASYEDA_DIR)',
  datasheet: 'eigene Datenblätter (BOARDLAB_DATASHEET_DIR)', drc: 'eigene Altium-Platinen', jlcOptimize: 'JLC-Sortiment und eigene Platine', bomprice: 'JLC-Sortiment', blocks: 'JLC-Sortiment', parts: 'JLC-Sortiment',
  step: '3D-Modelle der vollen Bibliothek', pinout: 'volle KiCad-Bibliothek', mcpb: 'Electron für Windows', mcpWire: 'Electron', models: 'Rechte für Verknüpfungen', bruecke: 'Rust unter Windows', arduinoCli: 'Arduino IDE'
}
/** Diese Tests vergleichen mit der vollen Bibliothek; der Auszug im Projekt reicht ihnen nicht */
const FULL_LIB = new Set(['pinout'])
/** Tests, die selbst mehrere Prozesse starten, belegen so viele Plätze */
const SLOTS: Record<string, number> = { golden: 4 }

type Result = { name: string; ok: boolean; code: number | null; ms: number; timedOut: boolean; fails: string[]; skips: string[]; tail: string; /** erfüllte Prüfzeilen */ checks: number; /** Kennzahlen, die ein Test für den Bericht ausgibt */ notes: string[] }

// Meldungen der Tests, dass ein Teil mangels Voraussetzung nicht lief. Nicht jedes „ausgelassen" ist eine: Manche Tests nennen so ihr Ergebnis.
const SKIP = /–[^–]*übersprungen|^\s*\(.*übersprungen\)|\(Prüfung ausgelassen\)|^\s*\(nicht vorhanden: |^\S+ nicht gefunden: |\bfehlt – .*nicht geprüft/i
export const skipLines = (out: string): string[] => out.split(/\r?\n/).filter(l => !/^\s*(ok|FAIL|FEHLER)\b/.test(l) && SKIP.test(l)).map(l => l.trim())

/**
 * Umgebung der Tests: Fehlt die volle Bauteilbibliothek, nehmen sie den Auszug im Projekt (resources/grundbibliothek) statt sich zu
 * überspringen. onlyRepo: alles, was außerhalb des Projektordners liegt, wird versteckt.
 */
export function testEnv(name: string, onlyRepo = false, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  // Kein Test darf in %USERPROFILE%\.boardlab schreiben oder sich an einem offenen BoardLab-Fenster melden
  const out: NodeJS.ProcessEnv = { BOARDLAB_HOME: join(tmpdir(), 'boardlab-test-heim'), BOARDLAB_APP: 'aus', ...env, BOARDLAB_TEST_ALL: '1' }, full = env.BOARDLAB_LIB?.trim() || resolve(root, '..', 'BoardLab-Bibliothek'), away = join(root, 'gibt-es-nicht')
  if (onlyRepo) for (const k of ['BOARDLAB_BRINGUP_DIR', 'BOARDLAB_EASYEDA_DIR', 'BOARDLAB_DATASHEET_DIR', 'BOARDLAB_OPT_PROJECT', 'FREEROUTING']) out[k] = away
  if (onlyRepo || !existsSync(join(full, 'index', 'symbols.json'))) out.BOARDLAB_LIB = FULL_LIB.has(name) ? away : resolve(root, 'resources', 'grundbibliothek')
  return out
}
/** Gleichzeitige Prozesse: die halben Kerne (jeder Test rechnet mit mehreren Fäden), höchstens 12, und je Prozess 0,75 GB freier Speicher */
export const workerCount = (cores = cpus().length, free = freemem()) => Math.max(1, Math.min(12, Math.floor(cores / 2), Math.floor(free / 0.75e9)))
/** Dauer der Tests vom letzten Lauf auf diesem Rechner: die längsten zuerst, sonst wartet am Ende alles auf einen */
const TIMES = join(tmpdir(), 'boardlab-testzeiten.json')
const readTimes = (): Record<string, number> => { try { const t = JSON.parse(readFileSync(TIMES, 'utf8')); return t && typeof t === 'object' ? t : {} } catch { return {} } }

/** Einen Test ausführen. An der Zeitgrenze enden auch die Programme, die er gestartet hat. */
export function runOne(name: string, file = `tests/${name}.ts`, limit = (TIMEOUT[name] ?? 300) * 1000, env = testEnv(name)): Promise<Result> {
  const t0 = Date.now()
  return new Promise(done => {
    const p = spawn(process.execPath, ['--import', 'tsx', file], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', timedOut = false, late: NodeJS.Timeout | undefined
    // setEncoding: ein Umlaut kann auf zwei Blöcke verteilt ankommen
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d: string) => { out += d })
    // Ein übrig gebliebenes Programm hielte die Ausgabe offen, „close" käme nie: nach der Zeitgrenze nur noch kurz warten
    const timer = setTimeout(() => { timedOut = true; killTree(p); late = setTimeout(() => end(p.exitCode), 5000) }, limit)
    p.on('error', e => { out += `\nFEHLER Start fehlgeschlagen: ${e.message}`; end(null) })
    p.on('close', code => end(code))
    function end(code: number | null) {
      clearTimeout(timer); clearTimeout(late)
      const lines = out.split(/\r?\n/)
      const fails = lines.filter(l => /^\s*(FAIL|FEHLER)\b/.test(l) || /\bFAIL\b/.test(l.slice(0, 8))).map(l => l.trim()).slice(0, 12)
      const checks = lines.filter(l => /^\s*ok\b/.test(l)).length, notes = lines.filter(l => /^(Erkennungsrate|Bekannte Lücken)\b/.test(l))
      done({ name, ok: code === 0 && !timedOut, code, ms: Date.now() - t0, timedOut, fails, skips: skipLines(out), checks, notes, tail: lines.filter(Boolean).slice(-15).join('\n') })
    }
  })
}

async function main(args: string[]) {
  const refuse = (m: string): never => { console.error(m); process.exit(2) }
  const value = (k: string) => { const i = args.indexOf(k); return i < 0 ? undefined : args[i + 1] ?? '' }
  const all = args.includes('--alle'), strict = args.includes('--streng'), onlyRepo = args.includes('--nur-projekt'), jsonOut = value('--json'), many = value('--prozesse')
  if (jsonOut !== undefined && !/^[^-].*\.json$/i.test(jsonOut)) refuse('Nach --json fehlt der Name der Ergebnisdatei (….json).')
  if (many !== undefined && !(/^\d+$/.test(many) && +many >= 1 && +many <= 64)) refuse('Nach --prozesse gehört eine Zahl von 1 bis 64.')
  const wrong = args.filter(a => a.startsWith('-') && !['--alle', '--streng', '--nur-projekt', '--json', '--prozesse'].includes(a))
  if (wrong.length) refuse(`Unbekannte Angabe ${wrong.join(', ')} – es gibt nur --alle, --streng, --nur-projekt, --prozesse <zahl> und --json <datei>.json.`)
  const only = args.filter((a, i) => !a.startsWith('-') && args[i - 1] !== '--json' && args[i - 1] !== '--prozesse')

  const files = readdirSync(resolve(root, 'tests')).filter(f => f.endsWith('.ts')).map(f => f.slice(0, -3)).sort()
  const unknown = only.filter(n => !files.includes(n))
  if (unknown.length) refuse(`Unbekannte Tests: ${unknown.join(', ')}`)
  const chosen = only.length ? only : files
  const skipped = only.length || all ? [] : chosen.filter(n => NEEDS[n])
  const times = readTimes(), longest = (n: string) => times[n] ?? (TIMEOUT[n] ?? 10) * 100
  const queue = chosen.filter(n => !skipped.includes(n)).sort((a, b) => longest(b) - longest(a))

  const workers = many ? +many : workerCount()
  const results: Result[] = []
  const t0 = Date.now()
  console.log(`${queue.length} Testdateien, ${workers} gleichzeitig${skipped.length ? ` (ohne ${skipped.join(', ')} – mit --alle auch diese)` : ''}`)
  let used = 0
  await new Promise<void>(done => {
    const start = () => {
      if (!queue.length && !used) return done()
      // der längste Test, für den Platz ist; ein Test mit mehreren Prozessen startet notfalls allein
      for (let i = 0; i < queue.length && used < workers; i++) {
        const name = queue[i], slots = Math.min(workers, SLOTS[name] ?? 1)
        if (used + slots > workers) continue
        queue.splice(i--, 1); used += slots
        runOne(name, undefined, undefined, testEnv(name, onlyRepo)).then(r => {
          used -= slots; results.push(r); if (r.ok) times[name] = r.ms
          const whole = r.skips.length && !r.checks
          console.log(`${r.ok ? whole ? '  –   ' : '  ok  ' : ' FAIL '} ${name.padEnd(18)} ${(r.ms / 1000).toFixed(1).padStart(6)} s${r.timedOut ? '  (Zeitgrenze)' : ''}${whole ? '  [übersprungen]' : r.skips.length ? '  [teils übersprungen]' : ''}`)
          start()
        })
      }
    }
    start()
  })
  try { writeFileSync(TIMES, JSON.stringify(times)) } catch { /* nur für die Reihenfolge beim nächsten Mal */ }

  results.sort((a, b) => a.name.localeCompare(b.name))
  const bad = results.filter(r => !r.ok)
  const whole = results.filter(r => r.ok && r.skips.length && !r.checks), partial = results.filter(r => r.ok && r.skips.length && r.checks), open = [...whole, ...partial].filter(r => !MAY_SKIP[r.name])
  const parts = partial.reduce((n, r) => n + r.skips.length, 0)
  for (const r of results) for (const n of r.notes) console.log(`${r.name}: ${n}`)
  if (whole.length || partial.length || skipped.length) {
    console.log(`\nNicht geprüft: ${whole.length + skipped.length} Testdatei${whole.length + skipped.length === 1 ? '' : 'en'} ganz, ${parts} Teil${parts === 1 ? '' : 'e'} in ${partial.length} weiteren. Es fehlt:`)
    for (const n of skipped) console.log(`  ${n} (ganz): ${MAY_SKIP[n] ?? NEEDS[n]} – läuft mit --alle`)
    for (const r of [...whole, ...partial]) console.log(`  ${r.name}${r.checks ? '' : ' (ganz)'}: ${MAY_SKIP[r.name] ?? 'UNERWARTET'}${[...new Set(r.skips)].map(l => `\n      ${l.slice(0, 160)}`).join('')}`)
    if (open.length) console.log(`  Diese Tests müssten auf jedem Rechner vollständig laufen: ${open.map(r => r.name).join(', ')}${strict ? ' – das zählt wegen --streng als Fehler' : ''}`)
  }
  if (bad.length) {
    console.log('\nFehlgeschlagen:')
    for (const r of bad) {
      console.log(`\n── ${r.name} (Rückgabe ${r.code}${r.timedOut ? ', Zeitgrenze überschritten' : ''}) ──`)
      console.log(r.fails.length ? r.fails.join('\n') : r.tail)
    }
  }
  const slow = [...results].sort((a, b) => b.ms - a.ms).slice(0, 5).map(r => `${r.name} ${(r.ms / 1000).toFixed(0)} s`).join(', ')
  const full = results.length - bad.length - whole.length - partial.length
  // Als Letztes vor dem Ergebnis: Eine Lücke soll niemand überlesen, der nur die letzten Zeilen ansieht
  if (whole.length || partial.length || skipped.length) console.log(`\n${open.length ? '!!' : '! '} NICHT ALLES GEPRÜFT: ${[skipped.length + whole.length ? `ganz ausgelassen: ${[...skipped, ...whole.map(r => r.name)].join(', ')}` : '', partial.length ? `teilweise: ${partial.map(r => r.name).join(', ')}` : ''].filter(Boolean).join('; ')}${open.length ? `\n!! UNERWARTET, müsste überall laufen: ${open.map(r => r.name).join(', ')}` : ''}`)
  console.log(`\n${results.length - bad.length} von ${results.length + skipped.length} bestanden${full === results.length - bad.length && !skipped.length ? '' : `, davon ${full} vollständig`}; in ${((Date.now() - t0) / 1000).toFixed(0)} s. Langsamste: ${slow}`)
  if (jsonOut) writeFileSync(resolve(process.cwd(), jsonOut), JSON.stringify({ results, skipped, notChecked: { files: [...skipped, ...whole.map(r => r.name)], parts: partial.map(r => ({ name: r.name, skips: r.skips })), unexpected: open.map(r => r.name) } }, null, 2))
  process.exit(bad.length || strict && open.length ? 1 : 0)
}

// nicht, wenn tests/tools.ts nur runOne holt (Vergleich über den Namen: der Pfad kann über Verknüpfungen anders lauten)
if (/^test-all(\.ts)?$/i.test(basename(process.argv[1] ?? ''))) await main(process.argv.slice(2))
