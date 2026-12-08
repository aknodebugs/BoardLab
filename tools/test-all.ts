// Führt alle Testdateien unter tests/ aus, jede in einem eigenen Prozess, mehrere gleichzeitig.
//   npm test                 alle Tests ohne Netz und ohne lokales Sprachmodell
//   npm test -- --alle       auch die Tests, die Internet oder Ollama brauchen
//   npm test -- drc pour     nur diese Tests (Name ohne .ts)
//   npm test -- --json x.json  Ergebnis zusätzlich als JSON
// Rückgabe 1, sobald ein Test fehlschlägt oder hängt. Tests, die etwas Fehlendes (volle Bibliothek, Freerouting,
// eigene Platinen) mit Meldung überspringen, zählen als bestanden – die Meldung steht im Bericht.
import { spawn } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Tests mit besonderen Voraussetzungen. 'netz': Internet (LCSC, GitHub …), 'ollama': laufender Ollama-Server. */
const NEEDS: Record<string, 'netz' | 'ollama'> = {
  online: 'netz',
}
/** Zeitgrenze je Test in Sekunden (Standard 300) */
const TIMEOUT: Record<string, number> = { entwurf: 900, design: 600, freerouting: 600, place: 600, score: 600 }

const args = process.argv.slice(2)
const all = args.includes('--alle')
const jsonAt = args.indexOf('--json')
const jsonOut = jsonAt >= 0 ? args[jsonAt + 1] : ''
const only = args.filter((a, i) => !a.startsWith('--') && !(jsonAt >= 0 && i === jsonAt + 1))

const files = readdirSync(resolve(root, 'tests')).filter(f => f.endsWith('.ts')).map(f => f.slice(0, -3)).sort()
const unknown = only.filter(n => !files.includes(n))
if (unknown.length) { console.error(`Unbekannte Tests: ${unknown.join(', ')}`); process.exit(2) }
const chosen = only.length ? only : files
const skipped = only.length || all ? [] : chosen.filter(n => NEEDS[n])
const queue = chosen.filter(n => !skipped.includes(n))

type Result = { name: string; ok: boolean; code: number | null; ms: number; timedOut: boolean; fails: string[]; skips: string[]; tail: string }

function runOne(name: string): Promise<Result> {
  const t0 = Date.now(), limit = (TIMEOUT[name] ?? 300) * 1000
  return new Promise(done => {
    const p = spawn(process.execPath, ['--import', 'tsx', `tests/${name}.ts`], { cwd: root, env: { ...process.env, BOARDLAB_TEST_ALL: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', timedOut = false
    p.stdout.on('data', d => { out += d })
    p.stderr.on('data', d => { out += d })
    const timer = setTimeout(() => { timedOut = true; p.kill() }, limit)
    p.on('close', code => {
      clearTimeout(timer)
      const lines = out.split(/\r?\n/)
      const fails = lines.filter(l => /^\s*(FAIL|FEHLER)\b/.test(l) || /\bFAIL\b/.test(l.slice(0, 8))).map(l => l.trim()).slice(0, 12)
      // Hinweise der Tests, dass ein Teil mangels Voraussetzung nicht lief (keine ok/FAIL-Zeilen, die das Wort nur prüfen)
      const skips = lines.filter(l => !/^\s*(ok|FAIL)\b/.test(l) && /(nicht gefunden|fehlt).*übersprungen/i.test(l)).map(l => l.trim()).slice(0, 4)
      done({ name, ok: code === 0 && !timedOut, code, ms: Date.now() - t0, timedOut, fails, skips, tail: lines.filter(Boolean).slice(-15).join('\n') })
    })
  })
}

const workers = Math.max(1, Math.min(8, cpus().length - 2))
const results: Result[] = []
const t0 = Date.now()
console.log(`${queue.length} Testdateien, ${workers} gleichzeitig${skipped.length ? ` (ohne ${skipped.join(', ')} – mit --alle auch diese)` : ''}`)
let next = 0
await Promise.all(Array.from({ length: workers }, async () => {
  while (next < queue.length) {
    const name = queue[next++]
    const r = await runOne(name)
    results.push(r)
    console.log(`${r.ok ? '  ok  ' : ' FAIL '} ${name.padEnd(18)} ${(r.ms / 1000).toFixed(1).padStart(6)} s${r.timedOut ? '  (Zeitgrenze)' : ''}${r.skips.length ? '  [teils übersprungen]' : ''}`)
  }
}))

results.sort((a, b) => a.name.localeCompare(b.name))
const bad = results.filter(r => !r.ok)
const partial = results.filter(r => r.ok && r.skips.length)
if (partial.length) {
  console.log('\nTeils übersprungen (Voraussetzung fehlt):')
  for (const r of partial) console.log(`  ${r.name}: ${r.skips[0]}`)
}
if (bad.length) {
  console.log('\nFehlgeschlagen:')
  for (const r of bad) {
    console.log(`\n── ${r.name} (Rückgabe ${r.code}${r.timedOut ? ', Zeitgrenze überschritten' : ''}) ──`)
    console.log(r.fails.length ? r.fails.join('\n') : r.tail)
  }
}
const slow = [...results].sort((a, b) => b.ms - a.ms).slice(0, 5).map(r => `${r.name} ${(r.ms / 1000).toFixed(0)} s`).join(', ')
console.log(`\n${results.length - bad.length} von ${results.length} bestanden in ${((Date.now() - t0) / 1000).toFixed(0)} s. Langsamste: ${slow}`)
if (jsonOut) writeFileSync(resolve(process.cwd(), jsonOut), JSON.stringify({ results, skipped }, null, 2))
process.exit(bad.length ? 1 : 0)
