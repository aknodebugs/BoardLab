// Neue Version veröffentlichen, die die Update-Funktion der installierten BoardLab-Anwendungen findet:
//   npm run release -- 0.2.0            (mit --pre als Vorabversion, mit --dry nur bauen und prüfen)
//
// 1. prüft: nur bekannte Angaben, volle Versionsnummer, Git-Stand sauber (außer CHANGELOG.md), Zweig main und nicht hinter
//    origin/main, gh angemeldet, Abschnitt „## 0.2.0" in CHANGELOG.md, Tag frei, Rechenkerne aus dem aktuellen Rust-Quelltext
// 2. setzt die Version in package.json und package-lock.json und erneuert die Lizenzhinweise der eingebundenen Pakete
//    (beim Probelauf oder Fehler vor dem Commit wieder zurück)
// 2b. Typprüfung und alle Tests (npm test); schlägt etwas fehl, wird nichts veröffentlicht (--ohne-tests überspringt das)
// 3. baut den Installer (npm run dist) → release/BoardLab-Setup-0.2.0.exe, dazu die Claude-Erweiterung release/BoardLab-Claude-0.2.0.mcpb
// 4. schreibt die Prüfdatei release/boardlab-update.json (Version, Datei, Größe, SHA-512)
// 5. Commit „BoardLab 0.2.0", Tag v0.2.0, push
// 6. gh release create: Installer, Prüfdatei und Claude-Erweiterung, Text aus CHANGELOG.md
// 7. prüft das Release so, wie es die Update-Funktion sieht, in beiden Repositories: gefunden, Prüfdatei passt, GitHubs SHA-256 passt
//
// Bricht es nach dem Tag ab (Netz weg beim Hochladen o. Ä.), setzt derselbe Befehl fort: Tag zeigt auf den aktuellen
// Commit und package.json hat schon die Version → kein neuer Commit, Release anlegen bzw. Dateien nachladen. Der
// Installer wird dabei nur wiederverwendet, wenn er nachweislich zu diesem Tag gebaut wurde (release/.built-<ver>.json),
// sonst aus dem Stand des Tags neu gebaut.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_API, DEFAULT_REPO, LEGACY_REPO, MANIFEST_NAME, setupName } from '../src/update/core'
import { bundleName, changesOf, diffFound, draftState, releaseArgs, sameBuild, seenByApp, tagCommit, type Built, type ReleaseArgs } from '../src/update/release'
import { kernelsOutdated } from './build-wasm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
delete process.env.BOARDLAB_DIST_VARIANT // Testvariante des Update-Tests (tools/dist.mjs) – darf nie in ein Release geraten
const pkgFile = join(root, 'package.json'), lockFile = join(root, 'package-lock.json'), noticesFile = join(root, 'resources', 'THIRD-PARTY-NOTICES.txt')
const original = new Map<string, string>()
/** Bei Abbruch vor dem Commit: die geänderten Dateien wie vorher */
const restore = () => { for (const [f, t] of original) writeFileSync(f, t); if (original.size) console.log(`  Zurückgesetzt: ${[...original.keys()].map(f => basename(f)).join(', ')}.`); original.clear() }
const fail: (m: string) => never = m => { console.error('\n✕ ' + m); restore(); process.exit(1) }
const sh = (cmd: string, a: string[], o: { quiet?: boolean } = {}) => execFileSync(cmd, a, { cwd: root, encoding: 'utf8', stdio: o.quiet ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'inherit'] }).trim()
/** null bei jedem Fehler – nur, wo „nicht da" und „ging nicht" dasselbe bedeuten */
const trySh = (cmd: string, a: string[]) => { try { return sh(cmd, a, { quiet: true }) } catch { return null } }
const staged = (...files: string[]) => { const r = spawnSync('git', ['diff', '--cached', '--quiet', ...(files.length ? ['--', ...files] : [])], { cwd: root, encoding: 'utf8' }); return diffFound(r.status, r.error?.message ?? r.stderr) }
const step = (t: string) => console.log('\n▸ ' + t)

// ---------- 1. Vorprüfung
const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { version: string }
let given: ReleaseArgs
try { given = releaseArgs(process.argv.slice(2), pkg.version, process.env) } catch (e) { fail((e as Error).message) }
const { version, pre, dry, tests } = given
step(dry ? 'Vorprüfung (Probelauf)' : 'Vorprüfung')
const tag = 'v' + version
const head = sh('git', ['rev-parse', 'HEAD'])
const askTag = () => tagCommit(spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`], { cwd: root, encoding: 'utf8' }))
let tagAt: string | null
try { tagAt = askTag() } catch (e) { fail(`Ob es den Tag ${tag} schon gibt, ließ sich nicht feststellen: ${(e as Error).message}`) }
// Fortsetzen: Tag gibt es schon, er zeigt auf den aktuellen Commit und der hat die Version
const resume = !!tagAt && tagAt === head && pkg.version === version
if (tagAt && !resume) fail(`Den Tag ${tag} gibt es schon (auf ${tagAt.slice(0, 8)}, aktuell ${head.slice(0, 8)}). Neue Nummer nehmen – oder, falls er versehentlich entstand: git tag -d ${tag}`)
const dirty = sh('git', ['status', '--porcelain']).split('\n').filter(Boolean).filter(l => !/\sCHANGELOG\.md$/.test(l) && !(resume && /\srelease\//.test(l)))
if (dirty.length && !dry) fail('Es gibt noch nicht eingecheckte Änderungen:\n' + dirty.join('\n'))
const branch = sh('git', ['rev-parse', '--abbrev-ref', 'HEAD'])
if (branch !== 'main' && !dry) fail(`Veröffentlicht wird vom Zweig main (jetzt: ${branch}).`)
if (!dry) {
  if (trySh('git', ['fetch', 'origin', 'main']) === null) fail('git fetch origin main ging nicht – Netz oder Zugang prüfen.')
  const behind = Number(trySh('git', ['rev-list', '--count', 'HEAD..origin/main']) ?? NaN)
  if (behind !== 0) fail(Number.isNaN(behind) ? 'Ob main hinter origin/main liegt, ließ sich nicht feststellen (git rev-list).' : `main ist ${behind} Commit(s) hinter origin/main – erst git pull, dann erneut.`)
}
let token = ''
try { token = sh('gh', ['auth', 'token'], { quiet: true }) } catch { fail('GitHub-Kommandozeile (gh) nicht angemeldet: gh auth login') }
const notes = existsSync(join(root, 'CHANGELOG.md')) ? changesOf(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), version) : ''
if (!notes) fail(`In CHANGELOG.md fehlt der Abschnitt „## ${version}" mit den Änderungen – der erscheint im Update-Fenster.`)
const outdated = kernelsOutdated()
if (outdated) fail(outdated)
console.log(`  Version ${pkg.version} → ${version}${pre ? ' (Vorabversion)' : ''}, Zweig ${branch}, Änderungen: ${notes.split('\n').length} Zeilen${resume ? ' – setze ein abgebrochenes Release fort' : ''}`)

// ---------- 2. Version setzen
if (!resume) {
  step('Version und Lizenzhinweise setzen')
  const keep = (file: string) => { const text = readFileSync(file, 'utf8'); original.set(file, text); return text }
  const setVersion = (file: string, lock: boolean) => {
    if (!existsSync(file)) return
    const text = keep(file)
    const j = JSON.parse(text)
    j.version = version
    if (lock && j.packages?.['']) j.packages[''].version = version
    writeFileSync(file, JSON.stringify(j, null, 2) + '\n')
  }
  setVersion(pkgFile, false); setVersion(lockFile, true)
  console.log('  package.json: ' + version)
  // Der Bau erneuert sie auch – aber erst nach dem Tag, und dann stünde im Tag ein anderer Stand als im Installer
  if (existsSync(noticesFile)) keep(noticesFile)
  try { console.log('  ' + sh(process.execPath, [join(root, 'tools', 'notices.mjs')])) } catch { fail('Lizenzhinweise ließen sich nicht erneuern (node tools/notices.mjs).') }
}

// ---------- 2b. Typprüfung und alle Tests – veröffentlicht wird nur ein Stand, der sie besteht
if (!resume && tests) {
  step('Typprüfung und alle Tests (npm run typecheck, npm test)')
  for (const cmd of ['npm run typecheck', 'npm test']) {
    const r = spawnSync(cmd, { cwd: root, stdio: 'inherit', shell: true })
    if (r.status !== 0) fail(`„${cmd}" ist fehlgeschlagen – erst beheben, dann erneut veröffentlichen.`)
  }
}

// ---------- 3. Installer bauen
const setup = join(root, 'release', setupName(version)), bundle = join(root, 'release', bundleName(version))
// Beim Fortsetzen nur einen Installer wiederverwenden, der nachweislich zu diesem Tag gebaut wurde: release/ steht nicht
// unter Git – ein zwischendurch gebautes „npm run dist" hätte ihn sonst unbemerkt durch einen anderen Stand ersetzt.
const stampFile = join(root, 'release', `.built-${version}.json`)
const sha512Of = (f: string) => createHash('sha512').update(readFileSync(f)).digest('hex')
const hashOf = (f: string) => existsSync(f) ? sha512Of(f) : null
const reuse = resume && existsSync(stampFile) && sameBuild(readFileSync(stampFile, 'utf8'), { commit: head, sha512: hashOf(setup), bundle: hashOf(bundle) })
if (reuse) console.log(`\n▸ Installer liegt schon vor und stammt von ${tag}: ${setup}`)
else {
  if (resume) console.log(`\n  Installer oder Claude-Erweiterung in release/ fehlen oder stammen nicht nachweislich von ${tag} – beides wird aus dem Stand des Tags neu gebaut.`)
  step('Installer bauen (npm run dist)')
  // Ein alter Installer derselben Nummer darf nicht als der neue durchgehen, falls der Bau nichts (oder woandershin) liefert
  try { rmSync(setup, { force: true }); rmSync(bundle, { force: true }) } catch (e) { fail(`Der alte Installer lässt sich nicht löschen: ${(e as Error).message}`) }
  // ein fester Befehl als Ganzes (npm.cmd braucht unter Windows die Shell; Argumente getrennt übergeben warnt Node 24)
  const built = spawnSync('npm run dist', { cwd: root, stdio: 'inherit', shell: true })
  if (built.status !== 0) fail('Bauen fehlgeschlagen.')
  for (const f of [setup, bundle]) if (!existsSync(f)) fail('Der Bau hat diese Datei nicht geliefert: ' + f)
}

// ---------- 4. Prüfdatei
step('Prüfdatei schreiben')
const bytes = readFileSync(setup)
const sha512 = createHash('sha512').update(bytes).digest('hex'), sha256 = createHash('sha256').update(bytes).digest('hex')
const manifestFile = join(root, 'release', MANIFEST_NAME)
writeFileSync(manifestFile, JSON.stringify({ version, file: setupName(version), size: statSync(setup).size, sha512 }, null, 2) + '\n')
console.log(`  ${setupName(version)}: ${(bytes.length / 1048576).toFixed(1)} MB, SHA-512 ${sha512.slice(0, 16)}…`)
const notesFile = join(root, 'release', `notes-${version}.md`)
writeFileSync(notesFile, notes + '\n')
if (dry) { console.log(`\nProbelauf fertig (--dry): Installer und Prüfdatei liegen in release/, nichts eingecheckt, kein Tag, kein Release.`); restore(); process.exit(0) }

// ---------- 5. Commit, Tag, push
step('Commit, Tag, push')
let changelogStaged = false
const versionFiles = ['package.json', 'package-lock.json', 'resources/THIRD-PARTY-NOTICES.txt'].filter(f => existsSync(join(root, f)))
try {
  if (!resume) {
    // Hatte der Nutzer CHANGELOG.md schon selbst vorgemerkt? Dann bleibt das bei einem gescheiterten Commit so
    changelogStaged = staged('CHANGELOG.md')
    sh('git', ['add', ...versionFiles, 'CHANGELOG.md'])
    // nichts vorgemerkt (Version war schon eingecheckt): kein leerer Commit, der Tag kommt auf den aktuellen Stand
    if (staged()) sh('git', ['commit', '-m', `BoardLab ${version}`])
    original.clear() // ab hier gehört die neue Version zum Commit
    sh('git', ['tag', '-a', tag, '-m', `BoardLab ${version}`])
  }
  // Merken, dass dieser Installer zum Tag gehört (für ein Fortsetzen nach einem Abbruch beim Hochladen)
  writeFileSync(stampFile, JSON.stringify({ commit: sh('git', ['rev-parse', 'HEAD']), sha512, bundle: sha512Of(bundle) } satisfies Built) + '\n')
  sh('git', ['push', 'origin', 'main'])
  sh('git', ['push', 'origin', tag])
} catch (e) {
  const msg = (e as Error).message.split('\n')[0]
  const again = `npm run release -- ${version}${pre ? ' --pre' : ''}`
  if (!resume && original.size) {
    // Kein Commit entstanden (Sperrdatei .git/index.lock, Hook, Signatur …): Vormerkung der Versionsdateien zurücknehmen –
    // sonst bliebe „MM package.json" stehen und der nächste Lauf bräche bei der Sauberkeitsprüfung ab
    trySh('git', ['reset', '-q', '--', ...versionFiles, ...(changelogStaged ? [] : ['CHANGELOG.md'])])
    fail(`Commit hat nicht geklappt: ${msg}\n  Nichts eingecheckt, kein Tag. Ursache beheben, dann erneut: ${again}`)
  }
  let there: string | null = null
  try { there = askTag() } catch (e) { fail(`Commit oder Tag hat nicht geklappt: ${msg}\n  Ob es den Tag ${tag} gibt, ließ sich nicht feststellen (${(e as Error).message}). Bitte mit git tag nachsehen.`) }
  if (there === null) fail(`Tag anlegen hat nicht geklappt: ${msg}\n  Der Commit „BoardLab ${version}" ist da. Ursache beheben, dann erneut: ${again}`)
  fail(`push hat nicht geklappt: ${msg}\n  Danach von Hand: git push origin main && git push origin ${tag}\n  und dann: ${again} (setzt fort)`)
}

// ---------- 6. Release
step('Release auf GitHub')
try {
  // öffentlich (für alle) und im Quellcode-Repository (für Fassungen bis 0.3.0, die noch dort suchen)
  for (const repo of [DEFAULT_REPO, LEGACY_REPO]) {
    const exists = draftState(spawnSync('gh', ['release', 'view', tag, '-R', repo, '--json', 'isDraft', '-q', '.isDraft'], { cwd: root, encoding: 'utf8' }))
    // im öffentlichen Repository gibt es den Code-Tag nicht – dort legt GitHub den Tag selbst an
    if (exists === null) console.log('  ' + sh('gh', ['release', 'create', tag, setup, manifestFile, bundle, '-R', repo, '-t', `BoardLab ${version}`, '-F', notesFile, ...(repo === LEGACY_REPO ? ['--verify-tag'] : []), ...(pre ? ['--prerelease'] : ['--latest'])]))
    else {
      console.log(`  ${repo}: Release ${tag} gibt es schon${exists === 'true' ? ' (Entwurf)' : ''} – Dateien und Text werden ersetzt.`)
      sh('gh', ['release', 'upload', tag, setup, manifestFile, bundle, '-R', repo, '--clobber'])
      sh('gh', ['release', 'edit', tag, '-R', repo, '-t', `BoardLab ${version}`, '-F', notesFile, '--draft=false', ...(pre ? ['--prerelease'] : ['--latest'])])
    }
  }
} catch (e) {
  fail(`Release anlegen hat nicht geklappt: ${(e as Error).message.split('\n')[0]}\n  Erneut: npm run release -- ${version}${pre ? ' --pre' : ''} (setzt fort) – bitte nicht von Hand hochladen: nur dieser Befehl prüft, dass der Installer vom Tag stammt`)
}

// ---------- 7. So prüfen, wie die Update-Funktion es sieht
step('Gegenprobe wie die Update-Funktion')
for (const repo of [DEFAULT_REPO, LEGACY_REPO]) {
  const feed = { fetch: (u: string, i?: RequestInit) => fetch(u, i), api: DEFAULT_API, repo, token, userAgent: `BoardLab-Release/${version}`, timeoutMs: 20000 }
  let seen = false
  for (let i = 0; i < 6 && !seen; i++) {
    if (i) await new Promise(r => setTimeout(r, 3000))
    try {
      const r = await seenByApp(feed, { version, current: pkg.version, pre, sha512, sha256 })
      seen = r.ok
      console.log(`  ${repo}: ${r.text}`)
    } catch (e) { console.log(`  ${repo}: ${(e as Error).message}`) }
  }
  if (!seen) fail(`Das Release ist da, aber die Update-Funktion würde es in ${repo} so nicht annehmen – bitte prüfen.`)
}
console.log(`\n✓ BoardLab ${version} ist veröffentlicht. Installierte Anwendungen bieten das Update beim nächsten Start an.`)
