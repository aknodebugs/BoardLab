// Angaben, Texte und Gegenprobe von tools/release.ts, dazu der Stand der Rechenkerne:  npx tsx tests/release.ts
// Das Skript selbst läuft hier nie (es checkt ein und veröffentlicht), GitHub ist nachgestellt.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MANIFEST_NAME, candidates, setupName, setupVersion, type Feed } from '../src/update/core'
import { bundleName, changesOf, diffFound, draftState, releaseArgs, sameBuild, seenByApp, tagCommit } from '../src/update/release'
import { kernelSource, kernelsOutdated } from '../tools/build-wasm'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const why = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
const root = fileURLToPath(new URL('..', import.meta.url))

console.log('Angaben')
const args = (line: string, env = {}) => releaseArgs(line.split(' ').filter(Boolean), '0.7.3', env)
ok(JSON.stringify(args('0.8.0')) === '{"version":"0.8.0","pre":false,"dry":false,"tests":true}', 'nur die Nummer: echtes Release mit Tests')
ok(args('v0.8.0 --dry').dry && args('--dry 0.8.0').dry && !args('0.8.0 --ohne-tests').tests && args('0.8.0-beta.1 --pre').pre && args('0.7.3').version === '0.7.3', '--dry, --ohne-tests, --pre, „v" davor und dieselbe Nummer (Fortsetzen)')
for (const a of ['--dryrun', '--dry-run', '-dry', '--Dry', '--dry=true', '--help', '--ohne-test']) ok(why(() => args('0.8.0 ' + a)).includes(`Unbekannte Angabe ${a} `), `vertippt: ${a} startet kein Release`)
ok(/Genau eine/.test(why(() => args('0.8.0 dry'))) && /Genau eine/.test(why(() => args('0.8.0 0.9.0'))) && /fehlt/.test(why(() => args('--dry'))), 'zwei Angaben ohne Striche oder keine Nummer: abgelehnt')
for (const k of ['npm_config_dry_run', 'npm_config_pre', 'npm_config_ohne_tests', 'npm_config_dryrun']) ok(/npm hat eine Angabe/.test(why(() => args('0.8.0', { [k]: 'true' }))), `${k}: „npm run release 0.8.0 --…" ohne „--" davor fällt auf`)
ok(['0.8', '0.8.0.1', '0.08.0', '0.8.0+5', 'neu', '0.8.0-beta.01'].every(v => /volle/.test(why(() => args(v + (v.includes('beta') ? ' --pre' : ''))))), 'nur die volle Schreibweise der Nummer')
ok(/--pre/.test(why(() => args('0.8.0-beta.1'))) && /Zusatz/.test(why(() => args('0.8.0 --pre'))) && /älter/.test(why(() => args('0.7.2'))), 'Vorabversion nur mit --pre, keine ältere Nummer')

console.log('Änderungen aus CHANGELOG.md')
const log = '# Änderungen\r\n\r\n## 1.0.0-rc.1\r\n- Vorab\r\n\r\n## 1.0.0 (heute)\r\n### Neu\r\n- A\r\n- B\r\n\r\n## 0.9.0\r\n- C\r\n\r\n## 0.8.0\r\n'
ok(changesOf(log, '1.0.0') === '### Neu\n- A\n- B' && changesOf(log, '1.0.0-rc.1') === '- Vorab' && changesOf(log, '0.9.0') === '- C', 'Abschnitt genau dieser Version')
ok(changesOf(log, '0.8.0') === '' && changesOf(log, '1.0') === '' && changesOf(log, '2.0.0') === '', 'leerer oder fehlender Abschnitt: nichts')

console.log('Antwort von „gh release view"')
const gh = (status: number | null, stdout: string, stderr = '', error?: Error) => ({ status, stdout, stderr, error })
ok(draftState(gh(0, 'false\n')) === 'false' && draftState(gh(0, 'true\n')) === 'true' && draftState(gh(1, '', 'release not found\n')) === null, 'da, Entwurf, nicht da')
ok(/no such host/.test(why(() => draftState(gh(1, '', 'error connecting to api.github.com: no such host')))) && /401/.test(why(() => draftState(gh(1, '', 'HTTP 401: Bad credentials')))) && /ENOENT/.test(why(() => draftState(gh(null, '', '', new Error('spawnSync gh ENOENT'))))) && why(() => draftState(gh(null, ''))) !== '', 'Netz-, Zugangs- oder Startfehler gelten nicht als „nicht da"')

console.log('Gibt es den Tag schon?')
const sha = 'c'.repeat(40)
ok(tagCommit(gh(0, sha + '\n')) === sha && tagCommit(gh(1, '')) === null, 'da, nicht da')
ok(/not a git repository/.test(why(() => tagCommit(gh(128, '', 'fatal: not a git repository')))) && /ENOENT/.test(why(() => tagCommit(gh(null, '', '', new Error('spawnSync git ENOENT'))))) && !!why(() => tagCommit(gh(0, 'quatsch'))), 'jeder andere Fehler bricht ab, statt den Tag für frei zu halten')

console.log('Gegenprobe wie die Update-Funktion')
const S512 = 'a'.repeat(128), S256 = 'b'.repeat(64)
const release = (version: string, o: { sha512?: string; digest?: string | null; pre?: boolean } = {}, id = 1) => ({
  tag_name: 'v' + version, name: version, body: '- x', draft: false, prerelease: !!o.pre, published_at: '2026-12-24T00:00:00Z', html_url: 'https://github.com/x', manifest: { version, file: setupName(version), size: 5, sha512: o.sha512 ?? S512 },
  assets: [{ id, name: setupName(version), size: 5, url: `https://api.test/repos/x/y/releases/assets/${id}`, browser_download_url: '', digest: o.digest === undefined ? 'sha256:' + S256 : o.digest }, { id: id + 100, name: MANIFEST_NAME, size: 5, url: `https://api.test/repos/x/y/releases/assets/${id + 100}`, browser_download_url: '' }]
})
const feed = (list: ReturnType<typeof release>[], status = 200): Feed => ({
  api: 'https://api.test', repo: 'x/y', userAgent: 'Test', timeoutMs: 2000,
  fetch: async u => /\/releases\?/.test(u) ? new Response(JSON.stringify(status === 200 ? list : {}), { status }) : new Response(JSON.stringify(list.find(r => u.endsWith('/assets/' + r.assets[1].id))?.manifest ?? {}))
})
const want = { version: '0.8.0', current: '0.7.3', pre: false, sha512: S512, sha256: S256 }
const good = await seenByApp(feed([release('0.7.3', {}, 2), release('0.8.0')]), want)
ok(good.ok && /angeboten ab 0\.7\.3: 0\.8\.0; Prüfdatei passt; GitHub SHA-256 passt/.test(good.text), good.text)
ok((await seenByApp(feed([release('0.8.0', { digest: null })]), want)).ok && (await seenByApp(feed([release('0.8.0')]), { ...want, current: '0.8.0' })).ok, 'ohne GitHubs SHA-256 und beim Fortsetzen (Version schon gesetzt)')
ok((await seenByApp(feed([release('0.8.0-beta.1', { pre: true })]), { ...want, version: '0.8.0-beta.1', pre: true })).ok, 'Vorabversion')
for (const [r, m] of [[release('0.7.3'), 'nicht zu sehen'], [release('0.8.0', { sha512: 'c'.repeat(128) }), 'Prüfdatei PASST NICHT'], [release('0.8.0', { digest: 'sha256:' + 'c'.repeat(64) }), 'GitHub SHA-256 PASST NICHT']] as const) {
  const seen = await seenByApp(feed([r]), want)
  ok(!seen.ok && seen.text.includes(m), 'fällt durch: ' + seen.text)
}
const newer = await seenByApp(feed([release('0.8.0'), release('0.9.0', {}, 2)]), want)
ok(!newer.ok && /angeboten ab 0\.7\.3: 0\.9\.0/.test(newer.text), 'fällt durch: angeboten wird eine andere Version')
ok(await seenByApp(feed([], 500), want).then(() => false, e => /500/.test(e.message)), 'Fehler von GitHub wird gemeldet')

console.log('Rechenkerne und ihr Rust-Quelltext')
const dir = mkdtempSync(join(tmpdir(), 'boardlab-release-'))
try {
  const crate = (name: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { mkdirSync(join(dir, name, f, '..'), { recursive: true }); writeFileSync(join(dir, name, f), t) } return join(dir, name) }
  const files = { 'Cargo.toml': '[package]\nname = "k"\n', 'Cargo.lock': 'version = 4\n', '.cargo/config.toml': '[build]\n', 'src/lib.rs': 'mod a;\n', 'src/a.rs': 'pub fn a() {}\n' }
  const a = crate('a', files), b = crate('b', Object.fromEntries(Object.entries(files).map(([f, t]) => [f, t.replace(/\n/g, '\r\n')]))), stand = kernelSource(a)
  ok(/^[0-9a-f]{16}$/.test(stand) && kernelSource(b) === stand, 'gleicher Stand trotz anderer Zeilenenden')
  crate('a', { 'target/release/x.rs': 'erzeugt', 'src/notiz.md': 'x' })
  ok(kernelSource(a) === stand && kernelsOutdated(`export const WASM_SOURCE = '${stand}'`, a) === '', 'Bauausgaben zählen nicht; passender Stand: aktuell')
  const changed = Object.keys(files).filter((f, i) => { const d = crate('c' + i, files); appendFileSync(join(d, f), ' '); return kernelSource(d) !== stand })
  ok(changed.length === Object.keys(files).length && kernelSource(crate('d', { ...files, 'src/tief/neu.rs': '' })) !== stand, 'jede Änderung an Quelltext, Cargo.toml, Cargo.lock und config.toml zählt, auch eine neue Datei')
  appendFileSync(join(a, 'src', 'a.rs'), '// neu\n')
  ok(/zu einem anderen Stand/.test(kernelsOutdated(`export const WASM_SOURCE = '${stand}'`, a)) && /nennen nicht/.test(kernelsOutdated("export const WASM_SHA = 'x'", a)), 'geänderter Quelltext oder kein Stand vermerkt: neu bauen')
  const gen = readFileSync(join(root, 'src', 'core', 'native', 'kernels.wasm.gen.ts'), 'utf8')
  if (/WASM_SOURCE/.test(gen)) ok(kernelsOutdated(gen) === '', kernelsOutdated(gen) || 'die eingecheckten Rechenkerne gehören zum aktuellen Quelltext')
  else console.log('  Hinweis: Die eingecheckten Rechenkerne nennen noch keinen Quellstand – npm run build:wasm trägt ihn ein, vorher lehnt npm run release ab.')
} finally { rmSync(dir, { recursive: true, force: true }) }

console.log('Claude-Erweiterung neben dem Installer')
{
  const now = { commit: 'c1', sha512: 'a', bundle: 'b' }, stamp = JSON.stringify(now)
  ok(sameBuild(stamp, now), 'gleicher Commit, gleiche Dateien: wiederverwenden')
  ok(![[stamp, { ...now, commit: 'c2' }], [stamp, { ...now, sha512: 'x' }], [stamp, { ...now, bundle: 'x' }], [stamp, { ...now, bundle: null }], [stamp, { ...now, sha512: null }], ['{"commit":"c1","sha512":"a"}', now], ['{"commit":"c1"}', { ...now, bundle: null }], ['kaputt', now], [null, now]]
    .some(([s, n]) => sameBuild(s as string | null, n as typeof now)), 'anderer Commit, andere oder fehlende Datei, Merkzettel einer älteren Fassung: neu bauen')
  const asset = (id: number, name: string) => ({ id, name, size: 1, url: 'u', browser_download_url: 'u', state: 'uploaded' })
  const rel = (names: string[]) => [{ tag_name: 'v0.9.0', name: null, body: '', draft: false, prerelease: false, published_at: null, html_url: '', assets: names.map((n, i) => asset(i, n)) }]
  const c = candidates(rel([bundleName('0.9.0'), 'BoardLab-Setup-0.9.0.exe', 'boardlab-update.json']))
  ok(c.length === 1 && c[0].setup.name === 'BoardLab-Setup-0.9.0.exe' && c[0].manifest.name === 'boardlab-update.json', 'die Update-Funktion beachtet die zusätzliche Datei nicht')
  ok(!candidates(rel([bundleName('0.9.0'), 'boardlab-update.json'])).length && setupVersion(bundleName('0.9.0')) === null, 'und hält sie nie für den Installer')
  ok(readFileSync(join(root, 'tools', 'mcpb.mjs'), 'utf8').includes('`BoardLab-Claude-${pkg.version}.mcpb`'), 'der Bau nennt die Datei genauso')
}

console.log('Vorgemerkte Dateien')
{
  const why = (c: number | null, m = '') => { try { diffFound(c, m); return '' } catch (e) { return (e as Error).message } }
  ok(!diffFound(0) && diffFound(1), 'nichts und etwas vorgemerkt')
  ok(/index\.lock/.test(why(128, 'fatal: index.lock')) && /Code keiner/.test(why(null)), 'ein Fehler von git gilt nicht als Änderung')
}

console.log('Ablauf')
const script = readFileSync(join(root, 'tools', 'release.ts'), 'utf8')
ok(script.indexOf('delete process.env.BOARDLAB_DIST_VARIANT') > 0 && script.indexOf('delete process.env.BOARDLAB_DIST_VARIANT') < script.indexOf("spawnSync('npm run dist'"), 'eine geerbte Testvariante gilt nicht für den Release-Bau')
ok(script.indexOf('rmSync(setup') > 0 && script.indexOf('rmSync(setup') < script.indexOf("spawnSync('npm run dist'"), 'ein alter Installer derselben Nummer ist vor dem Bau weg')
ok(!/readdirSync/.test(readFileSync(join(root, 'tools', 'dist.mjs'), 'utf8')), 'npm run dist kopiert genau den Installer dieser Version')

{
  const gh = script.split('\n').filter(l => /sh\('gh', \['release', '(create|upload)'/.test(l))
  ok(gh.length === 2 && gh.every(l => /tag, setup, manifestFile, bundle, '-R'/.test(l)) && script.indexOf('rmSync(bundle') > 0 && script.indexOf('rmSync(bundle') < script.indexOf("spawnSync('npm run dist'"), 'die Claude-Erweiterung geht mit in jedes Release, eine alte derselben Nummer ist vor dem Bau weg')
}

console.log(failed ? `\n${failed} Fehler` : '\nRelease: alles in Ordnung')
process.exit(failed ? 1 : 0)
