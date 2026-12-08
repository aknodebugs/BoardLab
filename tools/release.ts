// Neue Version veröffentlichen, die die Update-Funktion der installierten BoardLab-Anwendungen findet:
//   npm run release -- 0.2.0            (mit --pre als Vorabversion, mit --dry nur bauen und prüfen)
//
// 1. prüft: volle Versionsnummer, Git-Stand sauber (außer CHANGELOG.md), Zweig main und nicht hinter origin/main,
//    gh angemeldet, Abschnitt „## 0.2.0" in CHANGELOG.md, Tag frei
// 2. setzt die Version in package.json und package-lock.json (beim Probelauf oder Fehler vor dem Commit wieder zurück)
// 2b. Typprüfung und alle Tests (npm test); schlägt etwas fehl, wird nichts veröffentlicht (--ohne-tests überspringt das)
// 3. baut den Installer (npm run dist) → release/BoardLab-Setup-0.2.0.exe
// 4. schreibt die Prüfdatei release/boardlab-update.json (Version, Datei, Größe, SHA-512)
// 5. Commit „BoardLab 0.2.0", Tag v0.2.0, push
// 6. gh release create: Installer + Prüfdatei, Text aus CHANGELOG.md
// 7. prüft das Release so, wie es die Update-Funktion sieht: gefunden, Prüfdatei passt, GitHubs SHA-256 passt
//
// Bricht es nach dem Tag ab (Netz weg beim Hochladen o. Ä.), setzt derselbe Befehl fort: Tag zeigt auf den aktuellen
// Commit und package.json hat schon die Version → kein neuer Commit, Release anlegen bzw. Dateien nachladen. Der
// Installer wird dabei nur wiederverwendet, wenn er nachweislich zu diesem Tag gebaut wurde (release/.built-<ver>.json),
// sonst aus dem Stand des Tags neu gebaut.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_API, DEFAULT_REPO, LEGACY_REPO, MANIFEST_NAME, candidates, compareVersions, fetchManifest, formatVersion, githubSha256, listReleases, parseVersion, pickUpdate, setupName } from '../src/update/core'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const raw = args.find(a => !a.startsWith('--'))?.replace(/^v/, '') ?? ''
const pre = args.includes('--pre'), dry = args.includes('--dry')
const pkgFile = join(root, 'package.json'), lockFile = join(root, 'package-lock.json')
const original = new Map<string, string>()
/** Bei Abbruch vor dem Commit: package.json/package-lock.json wie vorher */
const restore = () => { for (const [f, t] of original) writeFileSync(f, t); if (original.size) console.log('  package.json und package-lock.json zurückgesetzt.'); original.clear() }
const fail = (m: string): never => { console.error('\n✕ ' + m); restore(); process.exit(1) }
const sh = (cmd: string, a: string[], o: { quiet?: boolean } = {}) => execFileSync(cmd, a, { cwd: root, encoding: 'utf8', stdio: o.quiet ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'inherit'] }).trim()
const trySh = (cmd: string, a: string[]) => { try { return sh(cmd, a, { quiet: true }) } catch { return null } }
const step = (t: string) => console.log('\n▸ ' + t)

// ---------- 1. Vorprüfung
const v = parseVersion(raw)
const version = v ? formatVersion(v) : ''
// Nur die volle Schreibweise: aus „0.2" würde sonst ein Release, das die Update-Funktion (sucht BoardLab-Setup-0.2.0.exe) nie findet
if (!v || raw.includes('+') || version !== raw || /(^|[.-])0\d/.test(raw)) fail(`Versionsnummer fehlt oder ist nicht in voller Form (${raw || 'leer'}). Beispiel: npm run release -- 0.2.0`)
if (pre !== v!.pre.length > 0) fail(pre ? 'Mit --pre braucht die Nummer einen Zusatz, z. B. 0.3.0-beta.1.' : `${version} hat einen Vorab-Zusatz – dann mit --pre veröffentlichen.`)
const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { version: string }
if (compareVersions(version, pkg.version) < 0) fail(`${version} ist älter als die aktuelle ${pkg.version}.`)
step('Vorprüfung')
const tag = 'v' + version
const head = sh('git', ['rev-parse', 'HEAD'])
const tagAt = trySh('git', ['rev-list', '-n', '1', tag])
// Fortsetzen: Tag gibt es schon, er zeigt auf den aktuellen Commit und der hat die Version
const resume = !!tagAt && tagAt === head && pkg.version === version
if (tagAt && !resume) fail(`Den Tag ${tag} gibt es schon (auf ${tagAt.slice(0, 8)}, aktuell ${head.slice(0, 8)}). Neue Nummer nehmen – oder, falls er versehentlich entstand: git tag -d ${tag}`)
const dirty = sh('git', ['status', '--porcelain']).split('\n').filter(Boolean).filter(l => !/\sCHANGELOG\.md$/.test(l) && !(resume && /\srelease\//.test(l)))
if (dirty.length && !dry) fail('Es gibt noch nicht eingecheckte Änderungen:\n' + dirty.join('\n'))
const branch = sh('git', ['rev-parse', '--abbrev-ref', 'HEAD'])
if (branch !== 'main' && !dry) fail(`Veröffentlicht wird vom Zweig main (jetzt: ${branch}).`)
if (!dry) {
  if (trySh('git', ['fetch', 'origin', 'main']) === null) fail('git fetch origin main ging nicht – Netz oder Zugang prüfen.')
  const behind = Number(trySh('git', ['rev-list', '--count', 'HEAD..origin/main']) ?? 0)
  if (behind > 0) fail(`main ist ${behind} Commit(s) hinter origin/main – erst git pull, dann erneut.`)
}
let token = ''
try { token = sh('gh', ['auth', 'token'], { quiet: true }) } catch { fail('GitHub-Kommandozeile (gh) nicht angemeldet: gh auth login') }
const changelog = existsSync(join(root, 'CHANGELOG.md')) ? readFileSync(join(root, 'CHANGELOG.md'), 'utf8').replace(/\r\n?/g, '\n') : ''
// Überschrift genau dieser Version: „## 1.0.0" passt nicht auf „## 1.0.0-rc.1"
const sec = new RegExp(`^## \\[?v?${version.replace(/[.]/g, '\\.')}\\]?(?=[ \\t]|$)[^\\n]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm').exec(changelog)
const notes = sec?.[1].trim() ?? ''
if (!notes) fail(`In CHANGELOG.md fehlt der Abschnitt „## ${version}" mit den Änderungen – der erscheint im Update-Fenster.`)
console.log(`  Version ${pkg.version} → ${version}${pre ? ' (Vorabversion)' : ''}, Zweig ${branch}, Änderungen: ${notes.split('\n').length} Zeilen${resume ? ' – setze ein abgebrochenes Release fort' : ''}`)

// ---------- 2. Version setzen
if (!resume) {
  step('Version setzen')
  const setVersion = (file: string, lock: boolean) => {
    if (!existsSync(file)) return
    const text = readFileSync(file, 'utf8')
    original.set(file, text)
    const j = JSON.parse(text)
    j.version = version
    if (lock && j.packages?.['']) j.packages[''].version = version
    writeFileSync(file, JSON.stringify(j, null, 2) + '\n')
  }
  setVersion(pkgFile, false); setVersion(lockFile, true)
  console.log('  package.json: ' + version)
}

// ---------- 2b. Typprüfung und alle Tests – veröffentlicht wird nur ein Stand, der sie besteht
if (!resume && !args.includes('--ohne-tests')) {
  step('Typprüfung und alle Tests (npm run typecheck, npm test)')
  for (const cmd of ['npm run typecheck', 'npm test']) {
    const r = spawnSync(cmd, { cwd: root, stdio: 'inherit', shell: true })
    if (r.status !== 0) fail(`„${cmd}" ist fehlgeschlagen – erst beheben, dann erneut veröffentlichen.`)
  }
}

// ---------- 3. Installer bauen
const setup = join(root, 'release', setupName(version))
// Beim Fortsetzen nur einen Installer wiederverwenden, der nachweislich zu diesem Tag gebaut wurde: release/ steht nicht
// unter Git – ein zwischendurch gebautes „npm run dist" hätte ihn sonst unbemerkt durch einen anderen Stand ersetzt.
const stampFile = join(root, 'release', `.built-${version}.json`)
const sha512Of = (f: string) => createHash('sha512').update(readFileSync(f)).digest('hex')
let reuse = false
if (resume && existsSync(setup) && existsSync(stampFile)) {
  try { const s = JSON.parse(readFileSync(stampFile, 'utf8')) as { commit?: string; sha512?: string }; reuse = s.commit === head && s.sha512 === sha512Of(setup) } catch { /* neu bauen */ }
}
if (reuse) console.log(`\n▸ Installer liegt schon vor und stammt von ${tag}: ${setup}`)
else {
  if (resume) console.log(`\n  Der Installer in release/ fehlt oder stammt nicht nachweislich von ${tag} – wird aus dem Stand des Tags neu gebaut.`)
  step('Installer bauen (npm run dist)')
  // ein fester Befehl als Ganzes (npm.cmd braucht unter Windows die Shell; Argumente getrennt übergeben warnt Node 24)
  const built = spawnSync('npm run dist', { cwd: root, stdio: 'inherit', shell: true })
  if (built.status !== 0) fail('Bauen fehlgeschlagen.')
  if (!existsSync(setup)) fail('Installer nicht gefunden: ' + setup)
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
try {
  if (!resume) {
    // Hatte der Nutzer CHANGELOG.md schon selbst vorgemerkt? Dann bleibt das bei einem gescheiterten Commit so
    changelogStaged = trySh('git', ['diff', '--cached', '--quiet', '--', 'CHANGELOG.md']) === null
    sh('git', ['add', 'package.json', ...(existsSync(lockFile) ? ['package-lock.json'] : []), 'CHANGELOG.md'])
    // nichts vorgemerkt (Version war schon eingecheckt): kein leerer Commit, der Tag kommt auf den aktuellen Stand
    if (trySh('git', ['diff', '--cached', '--quiet']) === null) sh('git', ['commit', '-m', `BoardLab ${version}`])
    original.clear() // ab hier gehört die neue Version zum Commit
    sh('git', ['tag', '-a', tag, '-m', `BoardLab ${version}`])
  }
  // Merken, dass dieser Installer zum Tag gehört (für ein Fortsetzen nach einem Abbruch beim Hochladen)
  writeFileSync(stampFile, JSON.stringify({ commit: sh('git', ['rev-parse', 'HEAD']), sha512 }) + '\n')
  sh('git', ['push', 'origin', 'main'])
  sh('git', ['push', 'origin', tag])
} catch (e) {
  const msg = (e as Error).message.split('\n')[0]
  const again = `npm run release -- ${version}${pre ? ' --pre' : ''}`
  if (!resume && original.size) {
    // Kein Commit entstanden (Sperrdatei .git/index.lock, Hook, Signatur …): Vormerkung der Versionsdateien zurücknehmen –
    // sonst bliebe „MM package.json" stehen und der nächste Lauf bräche bei der Sauberkeitsprüfung ab
    trySh('git', ['reset', '-q', '--', 'package.json', ...(existsSync(lockFile) ? ['package-lock.json'] : []), ...(changelogStaged ? [] : ['CHANGELOG.md'])])
    fail(`Commit hat nicht geklappt: ${msg}\n  Nichts eingecheckt, kein Tag. Ursache beheben, dann erneut: ${again}`)
  }
  if (trySh('git', ['rev-list', '-n', '1', tag]) === null) fail(`Tag anlegen hat nicht geklappt: ${msg}\n  Der Commit „BoardLab ${version}" ist da. Ursache beheben, dann erneut: ${again}`)
  fail(`push hat nicht geklappt: ${msg}\n  Danach von Hand: git push origin main && git push origin ${tag}\n  und dann: ${again} (setzt fort)`)
}

// ---------- 6. Release
step('Release auf GitHub')
try {
  // öffentlich (für alle) und im Quellcode-Repository (für Fassungen bis 0.3.0, die noch dort suchen)
  for (const repo of [DEFAULT_REPO, LEGACY_REPO]) {
    const exists = trySh('gh', ['release', 'view', tag, '-R', repo, '--json', 'isDraft', '-q', '.isDraft'])
    // im öffentlichen Repository gibt es den Code-Tag nicht – dort legt GitHub den Tag selbst an
    if (exists === null) console.log('  ' + sh('gh', ['release', 'create', tag, setup, manifestFile, '-R', repo, '-t', `BoardLab ${version}`, '-F', notesFile, ...(repo === LEGACY_REPO ? ['--verify-tag'] : []), ...(pre ? ['--prerelease'] : ['--latest'])]))
    else {
      console.log(`  ${repo}: Release ${tag} gibt es schon${exists === 'true' ? ' (Entwurf)' : ''} – Dateien und Text werden ersetzt.`)
      sh('gh', ['release', 'upload', tag, setup, manifestFile, '-R', repo, '--clobber'])
      sh('gh', ['release', 'edit', tag, '-R', repo, '-t', `BoardLab ${version}`, '-F', notesFile, '--draft=false', ...(pre ? ['--prerelease'] : ['--latest'])])
    }
  }
} catch (e) {
  fail(`Release anlegen hat nicht geklappt: ${(e as Error).message.split('\n')[0]}\n  Erneut: npm run release -- ${version}${pre ? ' --pre' : ''} (setzt fort) – bitte nicht von Hand hochladen: nur dieser Befehl prüft, dass der Installer vom Tag stammt`)
}

// ---------- 7. So prüfen, wie die Update-Funktion es sieht
step('Gegenprobe wie die Update-Funktion')
const feed = { fetch: (u: string, i?: RequestInit) => fetch(u, i), api: DEFAULT_API, repo: DEFAULT_REPO, token, userAgent: `BoardLab-Release/${version}`, timeoutMs: 20000 }
let ok = false
for (let i = 0; i < 6 && !ok; i++) {
  try {
    const releases = await listReleases(feed)
    const c = candidates(releases, { prerelease: pre }).find(x => x.version === version)
    if (!c) { await new Promise(r => setTimeout(r, 3000)); continue }
    const before = pre ? `${v!.major}.${v!.minor}.${v!.patch}-0` : compareVersions(pkg.version, version) < 0 ? pkg.version : '0.0.1'
    const pick = pickUpdate(releases, before, { prerelease: pre })
    const m = await fetchManifest(feed, c)
    const gh = githubSha256(c.setup)
    console.log(`  gefunden: ${c.version}; angeboten ab ${before}: ${pick?.latest.version ?? '–'}; Prüfdatei ${m.sha512 === sha512 ? 'passt' : 'PASST NICHT'}; GitHub SHA-256 ${gh ? (gh === sha256 ? 'passt' : 'PASST NICHT') : 'fehlt'}`)
    ok = pick?.latest.version === version && m.sha512 === sha512 && (!gh || gh === sha256)
  } catch (e) { console.log('  ' + (e as Error).message); await new Promise(r => setTimeout(r, 3000)) }
}
if (!ok) fail('Das Release ist da, aber die Update-Funktion würde es so nicht annehmen – bitte prüfen.')
console.log(`\n✓ BoardLab ${version} ist veröffentlicht. Installierte Anwendungen bieten das Update beim nächsten Start an.`)
