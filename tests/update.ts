// Update-Kern gegen einen nachgestellten GitHub-Server:  npx tsx tests/update.ts
// API und Dateispeicher laufen auf zwei Ports (= zwei Ursprünge). Der Speicher lehnt wie der echte jeden Abruf ab,
// der noch den Schlüssel trägt, kann Teilabrufe und lässt sich anweisen, die Verbindung zu kappen oder zu hängen.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { WriteStream, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { countWindows, systemExe, windowsByCommand, windowsByName } from '../src/net/programs'
import { within } from '../src/net/timeLimit'
import { DEFAULT_REPO, INCOMPLETE_FILE, incompleteVersion, tokenNames, uncheckedToken } from '../src/update/core'
// @ts-expect-error Bauskript ohne Typen
import { fileVersion, installerInclude } from '../tools/installer-nsh.mjs'
import {
  MANIFEST_NAME, UpdateError, candidates, compareVersions, downloadSetup, dropSetups, fetchManifest, installerProblem, listReleases, parseManifest, parseVersion,
  githubSha256, pickUpdate, setupName, setupVersion, toOffer, verifySetup, withOpenAccess, type Feed, type GhRelease
} from '../src/update/core'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const kindOf = async (p: Promise<unknown>) => { try { await p; return 'kein Fehler' } catch (e) { return e instanceof UpdateError ? e.kind : 'fremd: ' + (e as Error).message } }
const msgOf = async (p: Promise<unknown>) => { try { await p; return '' } catch (e) { return (e as Error).message } }

console.log('Versionen')
ok(compareVersions('0.2.0', '0.1.9') > 0 && compareVersions('v1.0.0', '1.0.0') === 0 && compareVersions('1.10.0', '1.9.0') > 0, '0.2.0 > 0.1.9, „v" egal, 1.10 > 1.9 (Zahlen, nicht Text)')
ok(compareVersions('1.0.0-beta.2', '1.0.0-beta.10') < 0 && compareVersions('1.0.0-beta', '1.0.0') < 0 && compareVersions('1.0.0-alpha', '1.0.0-alpha.1') < 0 && compareVersions('1.0.0-alpha.1', '1.0.0-beta') < 0, 'Vorabversionen nach SemVer')
ok(parseVersion('1.2')?.patch === 0 && parseVersion('neu') === null && parseVersion('1.2.3.4') === null && compareVersions('Mist', '0.0.1') < 0, 'kurze Nummern ergänzt, ungültige stehen unten')
ok(setupVersion('BoardLab-Setup-0.3.0-beta.1.exe') === '0.3.0-beta.1' && setupVersion('BoardLab-Setup-0.2.0.exe.part') === '0.2.0' && setupVersion('fremd.exe') === null && setupVersion('X-BoardLab-Setup-1.0.0.exe') === null, 'Version aus dem Installer-Namen (zum Aufräumen alter Installer)')

console.log('Neuer Zugangsschlüssel ohne Prüfung')
{
  const no = { kind: 'offline', message: 'Keine Verbindung.' }
  ok(/bisherige bleibt/.test(uncheckedToken(no, true, false)) && /bisherige bleibt/.test(uncheckedToken({ ...no, kind: 'timeout' }, true, false)), 'ein vorhandener wird nicht ungeprüft ersetzt')
  ok(uncheckedToken(no, false, false) === '' && /ausgeschaltet/.test(uncheckedToken(no, false, true)) && uncheckedToken({ kind: 'auth', message: 'abgelehnt' }, false, false) === 'abgelehnt', 'der erste darf ohne Verbindung hinein, abgelehnte und bei „Online aus" nicht')
}

console.log('Unvollständige Installation')
{
  const nsh = installerInclude('0.15.0-rc.1')
  ok(incompleteVersion(/FileWrite \$R0 "([^"]*)"/.exec(nsh)?.[1] ?? '') === '0.15.0-rc.1' && incompleteVersion('') === '' && incompleteVersion('kaputt') === '', 'Der Vermerk des Installers nennt die unvollständige Version')
  ok(['0.15.3', '0.15.3-rc.2', '0.15.3-beta'].map(fileVersion).join() === '0.15.3,0.15.3.2,0.15.3.1', 'Dateiversion: Vorabkennung als vierte Zahl')
  ok(/^!macro customInstall/.test(nsh) && /GetDLLVersion/.test(nsh) && nsh.includes('$R3 == "0.15.0.1"') && installerInclude('0.15.0').includes('$R3 == "0.15.0.0"') && nsh.includes('SetErrorLevel 2') && nsh.includes('\\' + INCOMPLETE_FILE) && !nsh.includes('BoardLab.exe'), 'Der Installer vergleicht die Dateiversion des Programms und vermerkt, wenn es das alte blieb')
}

console.log('Releases auswählen')
const asset = (id: number, name: string, size = 1000) => ({ id, name, size, url: `API/repos/x/y/releases/assets/${id}`, browser_download_url: `https://github.com/x/y/releases/download/${name}` })
const rel = (tag: string, o: Partial<GhRelease> = {}, files = true): GhRelease => {
  const v = tag.replace(/^v/, '')
  return { tag_name: tag, name: `BoardLab ${v}`, body: `Änderungen in ${v}\r\n<!-- intern -->`, draft: false, prerelease: false, published_at: '2026-12-0' + (v.split('.').pop()!.slice(0, 1) || '1') + 'T10:00:00Z', html_url: `https://github.com/x/y/releases/tag/${tag}`, assets: files ? [asset(Number(v.replace(/\D/g, '')), setupName(v)), asset(9000 + Number(v.replace(/\D/g, '')), MANIFEST_NAME, 200)] : [], ...o }
}
const list = [rel('v0.4.0', { draft: true }), rel('v0.3.1', { prerelease: true }), rel('v0.3.0'), rel('v0.2.1', {}, false), rel('v0.2.0'), rel('v0.1.0'), rel('kaputt')]
ok(candidates(list).map(c => c.version).join() === '0.3.0,0.2.0,0.1.0', 'Entwürfe, Vorabversionen, Releases ohne Installer und ungültige Tags fallen weg')
ok(candidates(list, { prerelease: true })[0].version === '0.3.1', 'mit „Vorabversionen" kommt 0.3.1 dazu')
const pick = pickUpdate(list, '0.1.0')!
ok(pick.latest.version === '0.3.0' && pick.notes.map(n => n.version).join() === '0.3.0,0.2.1,0.2.0', 'von 0.1.0: neueste 0.3.0, Änderungen von 0.3.0, 0.2.1 (ohne Installer) und 0.2.0')
ok(pick.notes[0].notes === 'Änderungen in 0.3.0' && pick.notes[0].title === 'BoardLab 0.3.0', 'Changelog ohne HTML-Kommentare und Windows-Zeilenenden, mit Titel')
ok(pickUpdate(list, '0.3.0') === null && pickUpdate(list, '0.9.0') === null, 'aktuell oder neuer: kein Angebot (kein Zurückstufen)')
ok(pickUpdate(list, '0.3.1-beta.1')?.latest.version === '0.3.1', 'läuft eine Vorabversion, werden Vorabversionen angeboten')
const offer = toOffer('0.1.0', pick)
ok(offer.version === '0.3.0' && offer.file === 'BoardLab-Setup-0.3.0.exe' && offer.size === 1000 && offer.url.endsWith('/v0.3.0'), 'Angebot: Version, Datei, Größe, Release-Seite')

console.log('Prüfdatei')
const c0 = candidates(list)[0]
const good = { version: '0.3.0', file: 'BoardLab-Setup-0.3.0.exe', size: 1000, sha512: 'a'.repeat(128) }
ok(parseManifest(JSON.stringify(good), c0).sha512 === 'a'.repeat(128), 'passende Prüfdatei wird angenommen')
ok(/Version 0.2.0/.test(await msgOf(Promise.resolve().then(() => parseManifest(JSON.stringify({ ...good, version: '0.2.0' }), c0)))), 'falsche Version: abgelehnt')
ok(await kindOf(Promise.resolve().then(() => parseManifest(JSON.stringify({ ...good, size: 999 }), c0))) === 'manifest', 'falsche Größe: abgelehnt')
ok(await kindOf(Promise.resolve().then(() => parseManifest(JSON.stringify({ ...good, sha512: 'xyz' }), c0))) === 'manifest', 'keine gültige Prüfsumme: abgelehnt')
ok(await kindOf(Promise.resolve().then(() => parseManifest('{kaputt', c0))) === 'manifest', 'kaputtes JSON: abgelehnt')

// ------------------------------------------------------------------ nachgestellter Server
const TOKEN = 'test-schluessel-123'
const SIZE = 3 * 1048576 + 12345
const payload = randomBytes(SIZE)
const sha = createHash('sha512').update(payload).digest('hex')
const sha256 = createHash('sha256').update(payload).digest('hex')
const VERSION = '0.2.0', FILE = setupName(VERSION)
const manifestText = JSON.stringify({ version: VERSION, file: FILE, size: SIZE, sha512: sha })
interface Mode { /** abgelaufener Schlüssel: 401, ohne Schlüssel geht es */ rejectToken: boolean; /** Speicher leitet noch einmal weiter, mit Adresse ohne Rechnernamen */ detour: boolean; /** Prüfdatei ohne Ende und ohne Längenangabe */ endless: boolean; requireToken: boolean; range: boolean; dropAt: number; hangAt: number; corrupt: boolean; apiStatus: number; apiHang: boolean; ratelimit: boolean; /** Pause je 64-KB-Block (ms) */ slowMs: number }
const mode: Mode = { rejectToken: false, detour: false, endless: false, requireToken: true, range: true, dropAt: 0, hangAt: 0, corrupt: false, apiStatus: 200, apiHang: false, ratelimit: false, slowMs: 0 }
const seen = { endless: 0, apiAuth: [] as string[], storeAuth: [] as string[], storeRanges: [] as string[], apiCalls: 0, storeCalls: 0 }
const listen = (s: Server) => new Promise<number>(r => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)))

let storePort = 0
const api = createServer((req: IncomingMessage, res: ServerResponse) => {
  seen.apiCalls++
  seen.apiAuth.push(String(req.headers.authorization ?? ''))
  if (mode.apiHang) return // antwortet nie
  if (mode.ratelimit) { res.writeHead(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600) }); return res.end('{}') }
  if (mode.apiStatus !== 200) { res.writeHead(mode.apiStatus); return res.end('{}') }
  if (mode.rejectToken && req.headers.authorization) { res.writeHead(401); return res.end('{"message":"Bad credentials"}') }
  if (mode.requireToken && !mode.rejectToken && req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(404); return res.end('{"message":"Not Found"}') }
  const u = new URL(req.url!, 'http://x')
  if (u.pathname === '/repos/aknodebugs/BoardLab/releases') {
    const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`
    const r = (tag: string, assets: { id: number; name: string; size: number }[], extra = {}) => ({ tag_name: tag, name: `BoardLab ${tag.slice(1)}`, body: `## Neu\n- Punkt ${tag}`, draft: false, prerelease: false, published_at: '2026-12-05T08:00:00Z', html_url: `https://github.com/aknodebugs/BoardLab/releases/tag/${tag}`, assets: assets.map(a => ({ ...a, url: `${base}/repos/aknodebugs/BoardLab/releases/assets/${a.id}`, browser_download_url: `https://github.com/aknodebugs/BoardLab/releases/download/${tag}/${a.name}`, state: 'uploaded', digest: a.id === 11 ? `sha256:${sha256}` : null })), ...extra })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify([r('v0.2.0', [{ id: 11, name: FILE, size: SIZE }, { id: 12, name: MANIFEST_NAME, size: manifestText.length }]), r('v0.1.0', [])]))
  }
  const m = /^\/repos\/aknodebugs\/BoardLab\/releases\/assets\/(\d+)$/.exec(u.pathname)
  if (m && req.headers.accept === 'application/octet-stream') {
    res.writeHead(302, { Location: `http://127.0.0.1:${storePort}/${mode.detour ? 'umweg' : 'blob'}/${m[1]}?sig=abc` }); return res.end()
  }
  res.writeHead(404); res.end('{}')
})
const store = createServer((req, res) => {
  seen.storeCalls++
  seen.storeAuth.push(String(req.headers.authorization ?? ''))
  if (req.headers.authorization) { res.writeHead(400); return res.end('<Error>Only one auth mechanism allowed</Error>') }
  const away = /^\/umweg\/(\d+)/.exec(req.url!)
  if (away) { res.writeHead(307, { Location: `../blob/${away[1]}?sig=abc` }); return res.end() }
  const id = /^\/blob\/(\d+)/.exec(req.url!)?.[1]
  if (id === '12' && mode.endless) {
    res.writeHead(200)
    const more = () => { let on = true; while (on && !res.destroyed) { on = res.write(' '.repeat(16384)); seen.endless += 16384 } }
    res.on('drain', more); more(); return
  }
  if (id === '12') { res.writeHead(200, { 'Content-Length': manifestText.length }); return res.end(manifestText) }
  const data = mode.corrupt ? Buffer.concat([payload.subarray(0, SIZE - 1), Buffer.from([payload[SIZE - 1] ^ 1])]) : payload
  let start = 0
  const range = req.headers.range
  if (range) seen.storeRanges.push(range)
  if (range && mode.range) {
    start = Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0)
    res.writeHead(206, { 'Content-Length': SIZE - start, 'Content-Range': `bytes ${start}-${SIZE - 1}/${SIZE}` })
  } else res.writeHead(200, { 'Content-Length': SIZE })
  let pos = start
  const chunk = 64 * 1024
  const pump = () => {
    while (pos < SIZE) {
      if (mode.dropAt && pos >= mode.dropAt && start < mode.dropAt) { res.socket?.destroy(); return }
      if (mode.hangAt && pos >= mode.hangAt && start < mode.hangAt) return // hängt
      const end = Math.min(SIZE, pos + chunk)
      const more = res.write(data.subarray(pos, end))
      pos = end
      const next = mode.slowMs && pos < SIZE ? () => setTimeout(pump, mode.slowMs) : pump
      if (!more) { res.once('drain', next); return }
      if (mode.slowMs && pos < SIZE) { next(); return }
    }
    res.end()
  }
  pump()
})

const apiPort = await listen(api)
storePort = await listen(store)
const feed = (o: Partial<Feed> = {}): Feed => ({ fetch: (u, i) => fetch(u, i), api: `http://127.0.0.1:${apiPort}`, repo: 'aknodebugs/BoardLab', token: TOKEN, userAgent: 'BoardLab-Test', timeoutMs: 3000, ...o })
const dir = mkdtempSync(join(tmpdir(), 'boardlab-update-'))

try {
  console.log('GitHub lesen')
  const rels = await listReleases(feed())
  const cand = pickUpdate(rels, '0.1.0')!.latest
  ok(cand.version === VERSION && seen.apiAuth.at(-1) === `Bearer ${TOKEN}`, 'Releases eines privaten Repositories mit Zugang gelesen')
  ok(/privat/.test(await msgOf(listReleases(feed({ token: undefined })))), 'ohne Zugang: verständliche Meldung (Repository privat)')
  mode.apiStatus = 401
  ok(await kindOf(listReleases(feed())) === 'auth', 'abgelaufener Zugang (401): Art „auth"')
  mode.apiStatus = 200; mode.ratelimit = true
  ok(/zu viele Anfragen.*ab \d\d:\d\d/.test(await msgOf(listReleases(feed()))), 'Anfragegrenze erreicht: Meldung mit Uhrzeit')
  mode.ratelimit = false
  ok(await kindOf(listReleases(feed({ api: 'http://127.0.0.1:1' }))) === 'offline', 'kein Server/kein Netz: Art „offline" (beim Start still)')
  // Schlüssel mit Zeilenumbruch: fetch lehnt den Kopf ab und nennt ihn im Fehlertext – der darf nie in Meldung/Protokoll
  const broken = 'ghp_GEHEIMGEHEIMGEHEIM\nzweiteZeile'
  const leakMsg = await msgOf(listReleases(feed({ token: broken })))
  ok(!!leakMsg && !leakMsg.includes('GEHEIM') && !/Bearer/.test(leakMsg), `ungültiger Schlüssel: Fehlermeldung ohne Schlüssel („${leakMsg}")`)
  mode.apiHang = true
  ok(await kindOf(listReleases(feed({ timeoutMs: 400 }))) === 'timeout', 'GitHub antwortet nicht: Zeitüberschreitung statt Hängen')
  mode.apiHang = false

  console.log('Prüfdatei und Weiterleitung')
  const before = seen.storeAuth.length
  const man = await fetchManifest(feed(), cand)
  ok(man.sha512 === sha && man.size === SIZE, 'Prüfdatei über die API geladen, Weiterleitung zum Speicher gefolgt')
  ok(seen.storeAuth.slice(before).every(a => a === ''), 'der Schlüssel geht nicht an den Dateispeicher (der würde ablehnen)')
  mode.detour = true
  ok((await fetchManifest(feed(), cand).catch(() => null))?.sha512 === sha, 'zweite Weiterleitung ohne Rechnernamen gilt ab der ersten, nicht ab der API')
  mode.detour = false; mode.endless = true
  ok(await kindOf(fetchManifest(feed(), cand)) === 'manifest' && seen.endless < 32 * 1048576, `Prüfdatei ohne Ende: abgebrochen (${Math.round(seen.endless / 1024)} kB gesendet)`)
  mode.endless = false

  console.log('Abgelaufener Schlüssel aus Umgebung oder gh')
  mode.rejectToken = true
  const access = await withOpenAccess(feed(), false, f => listReleases(f))
  ok(access.value.length === 2 && !access.feed.token, 'Suche geht ohne Schlüssel weiter')
  ok((await withOpenAccess(feed(), false, f => fetchManifest(f, cand))).value.sha512 === sha, 'das Laden ebenso')
  ok(await kindOf(withOpenAccess(feed(), true, f => fetchManifest(f, cand))) === 'auth', 'ein in den Einstellungen hinterlegter Schlüssel wird gemeldet')
  mode.rejectToken = false
  ok((await withOpenAccess(feed(), false, f => listReleases(f))).feed.token === TOKEN && await kindOf(withOpenAccess(feed({ token: undefined }), false, f => listReleases(f))) === 'notfound', 'gültiger Schlüssel bleibt, andere Fehler bleiben Fehler')

  console.log('Laden')
  const prog: number[] = [], speeds: number[] = []
  mode.slowMs = 10 // ~0,5 s für 3 MB – und die Frist bis zur Antwort ist kürzer als der ganze Download
  const tDl = Date.now()
  let d = await downloadSetup({ feed: feed({ timeoutMs: 300 }), asset: cand.setup, manifest: man, dir, onProgress: p => { prog.push(p.received); speeds.push(p.speed) } })
  mode.slowMs = 0
  ok(!d.cached && d.path.endsWith('.part') && statSync(d.path).size === SIZE, 'Installer geladen (zunächst als .part)')
  ok(Date.now() - tDl > 300, `langsamer Download (${Date.now() - tDl} ms) läuft über die Antwortfrist (300 ms) hinaus weiter`)
  ok(prog.length >= 3 && prog.every((v, i) => i === 0 || v >= prog[i - 1]) && prog.at(-1) === SIZE, `Fortschritt steigt stetig bis 100 % (${prog.length} Meldungen)`)
  ok(speeds.some(s => s > 0), 'Geschwindigkeit wird gemessen')
  const v1 = await verifySetup(d.path, man, githubSha256(cand.setup))
  const fin = v1.path
  ok(v1.github, 'Prüfsumme von GitHub (SHA-256) wurde mitgeprüft')
  ok(fin.endsWith(FILE) && existsSync(fin) && !existsSync(d.path), 'Prüfsumme stimmt, Datei heißt jetzt wie der Installer')
  const calls = seen.storeCalls
  d = await downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir })
  ok(d.cached && seen.storeCalls === calls, 'zweiter Versuch: schon geladen und geprüft – nichts wird erneut geladen')

  console.log('Unterbrechung und Fortsetzen')
  rmSync(fin)
  writeFileSync(join(dir, 'BoardLab-Setup-0.1.0.exe'), 'alt')
  writeFileSync(join(dir, 'Notizen.txt'), 'eigene Datei'); mkdirSync(join(dir, 'Ordner')); writeFileSync(join(dir, 'Ordner', 'BoardLab-Setup-0.1.0.exe'), 'fremd')
  mode.dropAt = 1048576
  const k1 = await kindOf(downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir }))
  const partFile = join(dir, FILE + '.part')
  const partSize = existsSync(partFile) ? statSync(partFile).size : 0
  ok(k1 === 'download' && partSize >= 1048576 && partSize < SIZE, `Verbindung bricht ab: Fehler, ${(partSize / 1048576).toFixed(1)} MB bleiben liegen`)
  ok(!existsSync(join(dir, 'BoardLab-Setup-0.1.0.exe')), 'alter Installer im Update-Ordner wird aufgeräumt')
  writeFileSync(join(dir, 'BoardLab-Setup-0.1.5.exe.part'), 'alt')
  ok(dropSetups(dir, v => compareVersions(v, '0.1.9') <= 0) === 0 && existsSync(join(dir, 'Notizen.txt')) && existsSync(join(dir, 'Ordner', 'BoardLab-Setup-0.1.0.exe')) && !existsSync(join(dir, 'BoardLab-Setup-0.1.5.exe.part')) && existsSync(partFile), 'Aufräumen: fremde Dateien und Ordner bleiben, das neue Update auch')
  rmSync(join(dir, 'Notizen.txt')); rmSync(join(dir, 'Ordner'), { recursive: true })
  mode.dropAt = 0
  const logs: string[] = []
  d = await downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir, onLog: t => logs.push(t) })
  ok(seen.storeRanges.at(-1) === `bytes=${partSize}-` && logs.some(l => /fortsetzen|Setze/.test(l)), 'nächster Versuch setzt mit einem Teilabruf fort')
  ok((await verifySetup(d.path, man)).path === join(dir, FILE), 'fortgesetzter Download ist vollständig und richtig')
  rmSync(join(dir, FILE))
  mode.dropAt = 2 * 1048576; await kindOf(downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir })); mode.dropAt = 0
  mode.range = false
  logs.length = 0
  d = await downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir, onLog: t => logs.push(t) })
  ok(logs.some(l => /von vorn/.test(l)) && (await verifySetup(d.path, man)).path.endsWith(FILE), 'Server ohne Teilabruf: lädt von vorn, Ergebnis stimmt')
  mode.range = true
  rmSync(join(dir, FILE))

  console.log('Falsche Daten, Abbrechen, Hängen')
  mode.corrupt = true
  d = await downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir })
  ok(await kindOf(verifySetup(d.path, man)) === 'checksum' && !existsSync(d.path) && !existsSync(join(dir, FILE)), 'ein verändertes Byte: Prüfsumme schlägt an, Datei wird gelöscht')
  mode.corrupt = false
  d = await downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir })
  ok(await kindOf(verifySetup(d.path, man, 'f'.repeat(64))) === 'checksum' && !existsSync(d.path), 'Prüfdatei passt, aber GitHubs SHA-256 nicht: verworfen')
  ok(githubSha256({ ...cand.setup, digest: null }) === undefined && githubSha256({ ...cand.setup, digest: 'sha256:' + 'A'.repeat(64) }) === 'a'.repeat(64), 'ohne Angabe von GitHub nur SHA-512; Großbuchstaben egal')
  const ac = new AbortController()
  mode.slowMs = 10
  const p = downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir, signal: ac.signal, onProgress: q => { if (q.received > 1048576) ac.abort() } })
  const kc = await kindOf(p)
  mode.slowMs = 0
  const kept = existsSync(partFile) ? statSync(partFile).size : 0
  ok(kc === 'cancelled' && kept > 1048576 && kept < SIZE, `Abbrechen: Art „cancelled" (${kc}), ${(kept / 1048576).toFixed(1)} MB bleiben für später`)
  rmSync(partFile, { force: true })
  mode.hangAt = 1048576
  const t0 = Date.now()
  ok(await kindOf(downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir, stallMs: 600 })) === 'timeout' && Date.now() - t0 < 5000, 'Verbindung hängt: nach der Wartezeit Abbruch statt ewig warten')
  rmSync(partFile, { force: true })
  // Langsamer Datenordner (jedes Schreiben dauert länger als die Wartezeit) und danach hängt die Verbindung:
  // die Uhr darf nicht vom Schreiben verbraucht werden, sonst wartete der Download bis zur Netz-Zeitgrenze (5 min)
  mode.hangAt = 131072
  const w0 = WriteStream.prototype._write, wv0 = WriteStream.prototype._writev
  const later = <A extends unknown[]>(f: (...a: A) => void) => function (this: unknown, ...a: A) { setTimeout(() => f.apply(this, a), 700) }
  WriteStream.prototype._write = later(w0 as (...a: unknown[]) => void) as typeof w0
  if (wv0) WriteStream.prototype._writev = later(wv0 as (...a: unknown[]) => void) as typeof wv0
  const t2 = Date.now()
  let ks: string
  try {
    ks = await Promise.race([kindOf(downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir, stallMs: 400 })), new Promise<string>(r => setTimeout(() => r('hängt'), 15000))])
  } finally { WriteStream.prototype._write = w0; if (wv0) WriteStream.prototype._writev = wv0 }
  // alles bis zum Hänger Gesendete muss geschrieben sein: liefe die Uhr auch beim Schreiben, bräche es schon beim ersten
  // langsamen Schreiben ab (falscher Abbruch bei langsamem Datenordner) und es läge weniger in der Teildatei
  const wrote = existsSync(partFile) ? statSync(partFile).size : -1
  ok(ks === 'timeout' && wrote === mode.hangAt, `langsames Schreiben, dann hängt die Verbindung: alles Empfangene geschrieben (${wrote} B), danach Abbruch nach der Wartezeit (${ks}, ${((Date.now() - t2) / 1000).toFixed(1)} s)`)
  mode.hangAt = 0
  rmSync(partFile, { force: true })

  console.log('Schreibfehler und fertig geladene Teildatei')
  // Teildatei schreibgeschützt (z. B. von einem anderen Programm gesperrt): Fehler statt ewig hängen
  writeFileSync(partFile, Buffer.alloc(4096)); chmodSync(partFile, 0o444)
  mode.slowMs = 2
  const t1 = Date.now()
  const kw = await Promise.race([kindOf(downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir, stallMs: 3000 })), new Promise<string>(r => setTimeout(() => r('hängt'), 8000))])
  mode.slowMs = 0
  ok(kw === 'disk' && Date.now() - t1 < 8000, `Teildatei nicht beschreibbar: Art „disk" statt Hängen (${kw})`)
  chmodSync(partFile, 0o666); rmSync(partFile, { force: true })
  // vollständig geladen, aber noch nicht umbenannt (BoardLab dazwischen beendet): nicht noch einmal laden
  d = await downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir })
  const reqs = seen.storeAuth.length
  const d2 = await downloadSetup({ feed: feed(), asset: cand.setup, manifest: man, dir })
  ok(d2.cached && d2.path === d.path && seen.storeAuth.length === reqs && (await verifySetup(d2.path, man)).path.endsWith(FILE), 'fertig geladene Teildatei wird geprüft statt neu geladen')

  console.log('Vor dem Start des Installers')
  const exe = join(dir, FILE), gone = /liegt nicht mehr vor/, changed = /nicht mehr die geprüfte Datei/
  ok(await installerProblem(exe, dir, VERSION, sha) === '' && (process.platform !== 'win32' || await installerProblem(exe.toUpperCase(), dir + '\\', VERSION, sha) === ''), 'geprüfter Installer im Update-Ordner darf starten')
  ok(changed.test(await installerProblem(exe, dir, VERSION, 'a'.repeat(128))) && changed.test(await installerProblem(exe, dir, VERSION)), 'andere oder fehlende Prüfsumme: nicht starten')
  const else1 = join(tmpdir(), `boardlab-fremd-${process.pid}`); mkdirSync(else1); copyFileSync(exe, join(else1, FILE)); copyFileSync(exe, join(dir, 'anders.exe'))
  ok(gone.test(await installerProblem(join(else1, FILE), dir, VERSION, sha)) && gone.test(await installerProblem(join(dir, 'anders.exe'), dir, VERSION, sha)) && gone.test(await installerProblem(join(else1, FILE), dir, `x/../../${basename(else1)}/BoardLab-Setup-0.2.0`, sha)) && gone.test(await installerProblem(exe, dir, '0.3.0', sha)) && gone.test(await installerProblem('', dir, VERSION, sha)), 'anderer Ordner, anderer Name, andere Version: nicht starten')
  rmSync(else1, { recursive: true }); rmSync(join(dir, 'anders.exe'))
  writeFileSync(exe, 'x', { flag: 'a' })
  ok(changed.test(await installerProblem(exe, dir, VERSION, sha)), 'nach der Prüfung verändert: nicht starten')
  rmSync(join(dir, FILE), { force: true })

  if (process.platform === 'win32') {
    console.log('Weitere Fenster zählen')
    // ein harmloses Programm unter eigenem Namen, je zwei Läufe – einer davon zählt als dieses Fenster
    const images = [`BoardLab-Test-${process.pid}.exe`, `Board'Lab-Test-${process.pid}.exe`]
    const runs = images.map(image => { const f = join(dir, image); copyFileSync(systemExe('ping.exe'), f); return [1, 2].map(() => spawn(f, ['-n', '40', '127.0.0.1'], { stdio: 'ignore', windowsHide: true })) })
    const n = await Promise.all([...images.map((image, i) => windowsByCommand(image, () => [runs[i][0].pid!])), windowsByName(images[0], () => [runs[0][0].pid!]), windowsByName(`gibtsnicht-${process.pid}.exe`, () => [])])
    ok(n[0] === 1 && n[1] === 1, `ein weiteres Fenster, auch mit Hochkomma im Programmnamen (${n[0]}, ${n[1]})`)
    ok(n[2] === 0 && n[3] === 0, `ohne PowerShell: Prozesse ohne Fenster (wie der Server für Claude) halten kein Update auf (${n[2]}), ohne Treffer ${n[3]}`)
    await Promise.all(runs.flat().map(p => new Promise(r => { if (p.exitCode !== null) r(0); else { p.once('exit', r); p.kill() } })))
    for (const f of images.map(i => join(dir, i))) for (let i = 0; i < 20 && existsSync(f); i++) try { rmSync(f, { force: true }) } catch { await new Promise(r => setTimeout(r, 100)) }
  }

  {
    // tasklist /v: Was bei „kein Fenster" steht, hängt von der Sprache ab und wird am Systemprozess abgelesen
    const row = (pid: number, title: string) => `"BoardLab.exe","${pid}","Console","1","9.000 K","Running","PC\\ich","0:00:01","${title}"`
    const all = [row(11, 'BoardLab – Netzteil'), row(12, 'Nicht zutreffend'), row(13, 'a ""b""'), row(14, 'N/A'), ''].join('\r\n'), sys = (t: string) => `"System","4","Services","0","18 K","Unknown","${t}","1:00:00","${t}"\r\n`
    ok(countWindows(all, sys('Nicht zutreffend'), []) === 3 && countWindows(all, sys('N/A'), [11]) === 2 && countWindows(all, sys('Nicht zutreffend'), [11, 13, 14]) === 0, 'ohne PowerShell zählt nur, was ein Fenster hat')
    ok(countWindows(all, '', [11]) === 3 && countWindows('INFORMATION: Es werden keine Aufgaben ausgeführt.', sys('N/A'), []) === 0, 'ist der Vergleichswert nicht lesbar, zählt jeder Prozess')
  }

  console.log('Zugang')
  ok(tokenNames(DEFAULT_REPO, false).join() === 'BOARDLAB_GITHUB_TOKEN' && tokenNames('jemand/anderes', true).join() === 'BOARDLAB_GITHUB_TOKEN' && tokenNames('jemand/anderes', false).length === 3, 'öffentliches Verzeichnis: Die allgemeinen GitHub-Schlüssel dieses Rechners bleiben, wo sie sind')

  console.log('Fristen')
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void, outer = new AbortController()
  let late = 0
  within(400, outer.signal).addEventListener('abort', () => { late = Date.now() })
  const tw = Date.now(), collect = setInterval(gc, 40)
  await new Promise(r => setTimeout(r, 800)); clearInterval(collect)
  ok(late - tw >= 390 && late - tw < 790, `Frist übersteht die Speicherbereinigung (${late ? late - tw + ' ms' : 'kam nie'})`)
  const early = within(5000, outer.signal)
  outer.abort(new Error('Nutzer'))
  ok(early.aborted && (early.reason as Error).message === 'Nutzer' && within(5000, outer.signal).aborted, 'Abbruch von außen wirkt sofort')

  ok(seen.storeAuth.every(a => a === ''),`in keinem der ${seen.storeAuth.length} Abrufe ging der Schlüssel an den Dateispeicher`)
  ok(readdirSync(dir).every(f => f.startsWith(FILE)), 'im Update-Ordner liegt nur der aktuelle Installer')

} finally {
  api.closeAllConnections(); store.closeAllConnections()
  api.close(); store.close()
  rmSync(dir, { recursive: true, force: true })
}

console.log(failed ? `\n${failed} Fehler` : '\nUpdate-Kern: alles in Ordnung')
process.exit(failed ? 1 : 0)
