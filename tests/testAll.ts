// Sammelläufer der Tests (tools/test-all.ts): erkennt übersprungene Teile, nimmt die Bibliothek im Projekt, wenn die volle fehlt
//   npx tsx tests/testAll.ts
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { skipLines, testEnv, workerCount } from '../tools/test-all'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const root = resolve('.')

console.log('Übersprungene Teile erkennen')
for (const l of [
  'Bibliothek nicht gefunden – Test übersprungen: ../BoardLab-Bibliothek', '  JLC-Sortiment nicht gefunden – Abgleich der Nummern übersprungen', '  online/parts fehlt – Nummern außerhalb des JLC-Sortiments nicht geprüft',
  'Eigene Projekte: BOARDLAB_EASYEDA_DIR nicht gesetzt – übersprungen', 'Freerouting nicht gefunden: C:/x/freerouting-cli.exe', '  (nicht vorhanden: C:/Users/x/Platine.PcbDoc)', '  –   Verknüpfungen lassen sich hier nicht anlegen (Prüfung ausgelassen)',
  '  (node:sqlite fehlt in dieser Node-Version – Datenbank-Tests übersprungen)', 'Keine echten Datenblätter in C:/x – übersprungen (BOARDLAB_DATASHEET_DIR setzen)'
]) ok(skipLines(l).length === 1, `erkannt: ${l.trim().slice(0, 70)}`)
for (const l of ['  ok  Bibliothek nicht gefunden – Test übersprungen', '   3 Teardrops, 2 wegen Abstand ausgelassen', '  FEHLER  Datei fehlt – übersprungen', '       12 Symbole mit festem Footprint, 3 davon verweisen auf einen nicht vorhandenen Footprint'])
  ok(skipLines(l).length === 0, `keine Lücke: ${l.trim().slice(0, 70)}`)
{
  // Jede Meldung, mit der ein Test etwas auslässt, muss der Läufer kennen – sonst zählt sie wieder still als geprüft
  const fremd: string[] = []
  for (const f of readdirSync('tests').filter(x => x.endsWith('.ts') && x !== 'testAll.ts')) for (const l of readFileSync(join('tests', f), 'utf8').split(/\r?\n/)) {
    const m = /console\.log\((['`])((?:(?!\1).)*übersprungen(?:(?!\1).)*)\1/.exec(l)
    if (m && !/ok\(/.test(l.slice(0, m.index)) && !skipLines(m[2].replace(/\\n/g, '').replace(/\$\{[^}]*\}/g, 'x')).length) fremd.push(`${f}: ${m[2].slice(0, 80)}`)
  }
  ok(!fremd.length, `alle Meldungen „übersprungen" in tests/ werden erkannt${fremd.map(x => '\n          ' + x).join('')}`)
}

console.log('Ersatz für Dateien außerhalb des Projekts')
{
  const grund = resolve(root, 'resources', 'grundbibliothek'), ohne = { BOARDLAB_LIB: join(root, 'gibt-es-nicht') }
  ok(existsSync(join(grund, 'index', 'symbols.json')) && testEnv('suggest', false, ohne).BOARDLAB_LIB === grund, 'volle Bibliothek fehlt: der Auszug im Projekt springt ein')
  ok(testEnv('suggest', false, { BOARDLAB_LIB: grund }).BOARDLAB_LIB === grund, 'vorhandene Bibliothek bleibt eingestellt')
  ok(!existsSync(testEnv('pinout', true, {}).BOARDLAB_LIB!), 'der Abgleich mit der vollen Bibliothek bekommt den Auszug nicht')
  const e = testEnv('bringup', true, { BOARDLAB_BRINGUP_DIR: root, FREEROUTING: root })
  ok(!existsSync(e.BOARDLAB_BRINGUP_DIR!) && !existsSync(e.FREEROUTING!) && e.BOARDLAB_LIB === grund, '--nur-projekt versteckt eigene Platinen und Programme')
}

console.log('Prozesse und Angaben')
ok(workerCount(32, 64e9) === 12 && workerCount(8, 64e9) === 4 && workerCount(16, 3e9) === 4 && workerCount(1, 1e9) === 1, 'Zahl der Prozesse: halbe Kerne, höchstens 12, 0,75 GB je Prozess, mindestens einer')
for (const [a, re] of [[['--quatsch'], /Unbekannte Angabe --quatsch/], [['--json'], /Nach --json fehlt/], [['--prozesse', 'viele'], /Nach --prozesse/], [['gibtsnicht'], /Unbekannte Tests: gibtsnicht/]] as const) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'tools/test-all.ts', ...a], { encoding: 'utf8' })
  ok(r.status === 2 && re.test(r.stderr), `${a.join(' ')}: abgelehnt mit klarer Meldung`)
}
{
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'tools/test-all.ts', '--nur-projekt', '--streng', 'pinout'], { encoding: 'utf8' })
  ok(r.status === 0 && /teils übersprungen/.test(r.stdout) && /Nicht geprüft: 0 Testdateien ganz, 1 Teil in 1 weiteren/.test(r.stdout) && /NICHT ALLES GEPRÜFT: teilweise: pinout\n(?:.*\n)?1 von 1 bestanden, davon 0 vollständig/.test(r.stdout.replace(/\n\n/g, '\n')) && !/UNERWARTET/.test(r.stdout), `übersprungener Teil wird am Ende gezählt und genannt${r.status ? '\n' + r.stdout.slice(-600) : ''}`)
}
console.log(failed ? `\n${failed} Fehler` : '\nAlle Tests des Sammelläufers bestanden')
process.exit(failed ? 1 : 0)
