// Echter Installationstest der Update-Funktion – mit einer eigenen Testvariante „BoardLabUpdateTest"
// (eigene appId, eigener Ordner, keine Desktop-Verknüpfung, keine Dateizuordnung). Die installierte BoardLab-Anwendung
// bleibt unberührt. Am Ende wird die Testvariante wieder deinstalliert.
//   npx electron-vite build && npx tsx tools/update-install-test.ts
//
// 1. Versionen 0.0.1 bis 0.0.4 der Testvariante bauen
// 2. 0.0.1 still installieren
// 3. 0.0.1 starten (Update-Server: tools/update-feed.mjs mit 0.0.2) → „Jetzt aktualisieren" → BoardLab beendet sich,
//    der Installer läuft still, die neue Version startet von selbst
// 4. 0.0.2 starten (Server mit 0.0.3) → „Beim Beenden installieren" → Fenster schließen → still installiert, kein Neustart;
//    beim nächsten Start: „ist jetzt auf 0.0.3"
// 5. 0.0.4 installieren, während ein fremder Prozess das Programm offen hält: Der Installer meldet den Fehlschlag, BoardLab
//    zeigt ihn beim Start; gibt der Prozess die Datei unterwegs frei, wird sie noch ersetzt
// 6. deinstallieren und aufräumen
//
// Aus einer MSIX-App heraus (Claude Desktop, manche Terminals) leitet Windows %APPDATA%/%LOCALAPPDATA% um. Der Test
// baut dann dort und startet sich für die Schritte 2–6 selbst über den Explorer neu – so wie BoardLab beim Nutzer läuft.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import asar from '@electron/asar'
import { DEFAULT_REPO, INCOMPLETE_FILE } from '../src/update/core'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NAME = 'BoardLabUpdateTest', APPID = 'de.boardlab.updatetest', PKG = 'boardlabupdatetest'
const LOCAL = process.env.LOCALAPPDATA!, ROAMING = process.env.APPDATA!
// %TEMP% leitet Windows für MSIX-Apps nicht um – so sehen Test, Installer und neu gestartete App dieselben Dateien
const BUILD = join(tmpdir(), 'boardlab-updtest')
const INSTALL = join(LOCAL, 'Programs', NAME), EXE = join(INSTALL, NAME + '.exe')
const DATA = join(ROAMING, NAME)
const MENU = join(ROAMING, 'Microsoft', 'Windows', 'Start Menu', 'Programs', NAME + '.lnk')
const FEED = 9460
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const running = (img: string) => execFileSync('tasklist', ['/FI', `IMAGENAME eq ${img}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).toLowerCase().includes(img.toLowerCase())
const kill = (img: string) => { try { execFileSync('taskkill', ['/F', '/T', '/IM', img], { stdio: 'ignore' }) } catch { /* lief nicht */ } }
function uninstallKey(): string {
  try { return execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', NAME, '/d'], { encoding: 'utf8' }).split(/\r?\n/).find(l => l.startsWith('HKEY_')) ?? '' } catch { return '' }
}
/** Uninstall-Eintrag der Testvariante in HKCU */
function uninstallEntry(): Record<string, string> | null {
  try {
    const key = uninstallKey()
    if (!key) return null
    const vals = execFileSync('reg', ['query', key], { encoding: 'utf8' })
    return Object.fromEntries([...vals.matchAll(/^\s+(\S+)\s+REG_\w+\s+(.*)$/gm)].map(m => [m[1], m[2].trim()]))
  } catch { return null }
}
/** Version aus dem installierten Programm (Kopfdaten des Archivs nicht zwischenspeichern – die Datei wird ausgetauscht) */
const installedVersion = () => { try { asar.uncacheAll(); return JSON.parse(asar.extractFile(join(INSTALL, 'resources', 'app.asar'), 'package.json').toString()).version as string } catch { return '' } }
/** Dateiversion des Programms selbst: Bleibt die alte Datei liegen, stimmt nur app.asar */
const exeVersion = () => { try { return execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${EXE}').VersionInfo.FileVersion`], { encoding: 'utf8' }).trim() } catch { return '' } }
/** Hält das Programm offen, ohne Schreiben und Löschen zu erlauben (wie ein Virenscanner oder ein anderes Programm) */
async function lockExe(): Promise<ChildProcess> {
  const p = spawn('powershell', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${EXE}', 'Open', 'Read', 'Read'); 'offen'; Start-Sleep 600`], { stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise<void>((r, j) => { p.stdout!.once('data', () => r()); p.once('exit', () => j(new Error('Sperre nicht möglich'))) })
  return p
}
/** Installer neben der Sperre. Ohne Eintrag in der Registrierung läuft der alte Deinstaller nicht vorher, die gesperrte Datei trifft das Kopieren */
async function installLocked(v: string, during: (lock: ChildProcess) => Promise<unknown>): Promise<number | null> {
  const key = uninstallKey(); if (key) execFileSync('reg', ['delete', key, '/f'], { stdio: 'ignore' })
  const lock = await lockExe()
  try {
    const p = spawn(join(BUILD, v, `BoardLab-Setup-${v}.exe`), ['/S', '/currentuser'], { stdio: 'ignore' }), end = new Promise<number | null>(r => p.on('exit', r))
    await during(lock)
    return await end
  } finally { lock.kill() }
}
/** erst die Registrierung abwarten (schreibt der Installer zuletzt), dann das Programm lesen – so stört das Lesen den Installer nicht */
const installed = (v: string) => waitUntil(() => uninstallEntry()?.DisplayVersion === v, 90000).then(r => r && installedVersion() === v)
async function waitUntil(f: () => boolean | Promise<boolean>, ms: number, every = 500) { for (let t = 0; t < ms; t += every) { if (await f()) return true; await sleep(every) } return false }
/** Anzahl Prozesse der Testvariante mit sichtbarem Fenster */
const windows = () => Number(execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-Process ${NAME} -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0).Count`], { encoding: 'utf8' }).trim() || 0)
/** Zustand zum Nachsehen, wenn etwas schiefgeht */
function state() {
  const procs = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).split(/\r?\n/).map(l => l.split('","')[0].replace(/^"/, '')).filter(n => /boardlab|setup|uninstall|au_/i.test(n))
  const upd = join(DATA, 'updates')
  let main = ''
  try { main = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='${NAME}.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' } | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`], { encoding: 'utf8' }).trim().replace(/\s*\r?\n\s*/g, ' ; ') } catch { /* egal */ }
  let logTail = ''
  try { logTail = readFileSync(join(DATA, 'update.log'), 'utf8').trim().split(/\r?\n/).slice(-12).join('\n      ') } catch { logTail = '(kein update.log)' }
  return `Prozesse: ${[...new Set(procs)].join(', ') || '–'} | Merker: ${existsSync(join(DATA, 'update-pending.json')) ? 'ja' : 'nein'} | updates: ${existsSync(upd) ? readdirSync(upd).join(', ') || 'leer' : '–'}\n    Hauptprozesse: ${main || '–'}\n    update.log:\n      ${logTail}`
}

// ---------- CDP
interface Cdp { js<T>(expr: string): Promise<T>; close(): void; alive(): boolean }
async function attach(port: number): Promise<Cdp> {
  let ws!: WebSocket
  for (let i = 0; i < 80; i++) {
    await sleep(400)
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[]
      const p = pages.find(x => x.type === 'page'); if (!p) continue
      ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j }); break
    } catch { /* noch nicht bereit */ }
  }
  if (!ws) throw new Error('Keine Verbindung zur Testanwendung')
  let id = 0, open = true
  const pending = new Map<number, (v: { result?: { result?: { value?: unknown }; exceptionDetails?: unknown } }) => void>()
  ws.onmessage = e => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); pending.delete(m.id) }
  ws.onclose = () => { open = false; for (const r of pending.values()) r({}); pending.clear() }
  const js = async <T>(expression: string) => {
    if (!open) throw new Error('Verbindung getrennt')
    const r = await new Promise<{ result?: { result?: { value?: unknown }; exceptionDetails?: unknown } }>(res => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true } })) })
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300))
    return r.result?.result?.value as T
  }
  return { js, close: () => ws.close(), alive: () => open }
}
const BTN = `const btn = (t, s = 'body') => [...document.querySelectorAll(s + ' button')].find(b => b.getClientRects().length && b.textContent.trim().startsWith(t));`
function launch(port: number): ChildProcess {
  const env: NodeJS.ProcessEnv = { ...process.env, BOARDLAB_UPDATE_API: `http://127.0.0.1:${FEED}`, BOARDLAB_UPDATE_DELAY: '1000' }
  delete env.ELECTRON_RUN_AS_NODE; delete env.GH_TOKEN; delete env.GITHUB_TOKEN; delete env.BOARDLAB_GITHUB_TOKEN
  const p = spawn(EXE, [`--remote-debugging-port=${port}`], { env, stdio: 'ignore', detached: false })
  p.on('error', e => { failed++; console.log('  FEHLER  Testanwendung startet nicht: ' + e.message) })
  return p
}
function startFeed(version: string): ChildProcess {
  const p = spawn(process.execPath, [join(root, 'tools/update-feed.mjs'), '--port', String(FEED), '--version', version, '--repo', DEFAULT_REPO, '--file', join(BUILD, version, `BoardLab-Setup-${version}.exe`), '--slow', '2'], { stdio: ['ignore', 'pipe', 'inherit'] })
  p.on('error', e => { failed++; console.log('  FEHLER  Update-Server startet nicht: ' + e.message) })
  p.stdout!.on('data', d => { for (const l of String(d).split('\n').filter(Boolean)) if (/MIT SCHLÜSSEL/.test(l)) { failed++; console.log('  FEHLER  Schlüssel am Dateispeicher: ' + l) } })
  return p
}

// Läuft der Test in einem Prozess einer MSIX-App (z. B. Claude Desktop), leitet Windows %APPDATA% und %LOCALAPPDATA% in
// deren Paketordner um. Der Installer startet BoardLab nach dem Update aber über den Explorer – außerhalb des Pakets –,
// und diese Fassung sähe den Update-Merker nicht. Dann startet sich der Test selbst über den Explorer neu.
function msixPackage(): string | null {
  const probe = `boardlab-probe-${process.pid}`
  try {
    writeFileSync(join(ROAMING, probe), '')
    const pk = join(LOCAL, 'Packages')
    for (const d of existsSync(pk) ? readdirSync(pk) : []) if (existsSync(join(pk, d, 'LocalCache', 'Roaming', probe))) return d
    return null
  } catch { return null } finally { rmSync(join(ROAMING, probe), { force: true }) }
}
/** Versionen 0.0.1–0.0.4 bauen (nur neu, wenn der gebaute Programmstand in out/ neuer ist als der Installer) */
function buildVariants() {
  console.log('1. Testvarianten bauen')
  for (const v of ['0.0.1', '0.0.2', '0.0.3', '0.0.4']) {
    const out = join(BUILD, v)
    const exe = join(out, `BoardLab-Setup-${v}.exe`)
    // Nur wiederverwenden, wenn der Installer neuer ist als der gebaute Programmstand (sonst würde alter Code getestet)
    const builtAt = Math.max(...['main/index.js', 'main/liveWorker.js', 'preload/index.cjs', 'renderer/index.html', '../tools/dist.mjs', '../tools/installer-nsh.mjs'].map(f => { try { return statSync(join(root, 'out', f)).mtimeMs } catch { return 0 } }))
    if (existsSync(exe) && statSync(exe).mtimeMs > builtAt) { console.log(`  ${v}: schon mit dem aktuellen Stand gebaut`); continue }
    mkdirSync(out, { recursive: true })
    const t0 = Date.now()
    const r = spawnSync(process.execPath, [join(root, 'tools/dist.mjs')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BOARDLAB_DIST_VARIANT: JSON.stringify({ name: PKG, productName: NAME, appId: APPID, version: v, out }) } })
    ok(r.status === 0 && existsSync(exe), `${v} gebaut (${Math.round((Date.now() - t0) / 1000)} s)${r.status ? ': ' + String(r.stderr).slice(-400) : ''}`)
  }
}

const pkgName = process.env.BOARDLAB_TEST_OUTSIDE ? null : msixPackage()
if (pkgName) {
  // Bauen hier (electron-builder braucht seinen Zwischenspeicher, der im Paket liegt), testen außerhalb
  buildVariants()
  if (failed) { console.log(`\n${failed} Fehler beim Bauen`); process.exit(1) }
  console.log(`\nLäuft im App-Paket ${pkgName} (Windows leitet AppData um) – starte den Test außerhalb über den Explorer neu …\n`)
  const dir = mkdtempSync(join(tmpdir(), 'boardlab-installtest-'))
  const log = join(dir, 'test.log'), done = join(dir, 'exit.txt')
  writeFileSync(join(dir, 'run.cmd'), [
    '@echo off', `cd /d "${root}"`, 'set BOARDLAB_TEST_OUTSIDE=1',
    `"${process.execPath}" "${join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')}" tools/update-install-test.ts > "${log}" 2>&1`,
    // Umleitung zuerst: bei „echo 1> datei" hielte cmd die 1 für die Kanalnummer (Datei leer bzw. „ECHO ist ausgeschaltet")
    `>"${done}" echo %ERRORLEVEL%`, ''
  ].join('\r\n'))
  // über wscript unsichtbar starten (kein Konsolenfenster), aber als Kind des Explorers
  writeFileSync(join(dir, 'run.vbs'), `CreateObject("WScript.Shell").Run """${join(dir, 'run.cmd')}""", 0, False\r\n`)
  spawnSync('explorer.exe', [join(dir, 'run.vbs')])
  let shown = 0
  for (let t = 0; t < 30 * 60; t++) {
    await sleep(1000)
    if (existsSync(log)) { const text = readFileSync(log, 'utf8'); if (text.length > shown) { process.stdout.write(text.slice(shown)); shown = text.length } }
    if (existsSync(done)) {
      await sleep(500)
      const text = existsSync(log) ? readFileSync(log, 'utf8') : ''; process.stdout.write(text.slice(shown))
      // nur eine echte Zahl zählt – leer oder Unsinn ist ein Fehlschlag, nie ein stilles „bestanden"
      let code: RegExpExecArray | null = null
      for (let i = 0; i < 10 && !code; i++) { code = /^\d+$/.exec(readFileSync(done, 'utf8').trim()); if (!code) await sleep(300) }
      if (!code) console.log(`\nRückgabewert des Tests unlesbar („${readFileSync(done, 'utf8').trim()}") – gilt als Fehlschlag.`)
      process.exit(code ? Number(code[0]) : 1)
    }
  }
  console.log('Zeitüberschreitung: der Test außerhalb des Pakets meldet sich nicht.'); process.exit(1)
}

let feed: ChildProcess | null = null
try {
  if (existsSync(INSTALL) || uninstallEntry()) throw new Error(`Die Testvariante ist schon installiert (${INSTALL}) – erst aufräumen.`)
  buildVariants()
  if (failed) throw new Error('Bauen fehlgeschlagen')

  console.log('2. 0.0.1 still installieren')
  const inst = spawnSync(join(BUILD, '0.0.1', 'BoardLab-Setup-0.0.1.exe'), ['/S', '/currentuser'], { stdio: 'ignore' })
  ok(inst.status === 0 && existsSync(EXE), `installiert nach ${INSTALL} (Rückgabe ${inst.status})`)
  ok(installedVersion() === '0.0.1' && exeVersion() === '0.0.1' && uninstallEntry()?.DisplayVersion === '0.0.1', 'Version 0.0.1 in Programm und Registrierung')
  ok(existsSync(MENU), 'Startmenü-Verknüpfung angelegt')

  console.log('3. Update 0.0.1 → 0.0.2 mit „Jetzt aktualisieren" (Neustart)')
  feed = startFeed('0.0.2')
  await sleep(800)
  launch(9361)
  let c = await attach(9361)
  ok(await waitUntil(() => c.js<boolean>(`return !!document.querySelector('.dlg.upd h2')?.textContent.includes('0.0.2 ist da')`), 20000), 'Meldung „0.0.2 ist da"')
  ok(await c.js<boolean>(`${BTN} return !!btn('Beim Beenden installieren', '.dlg.upd')`), 'in der installierten Anwendung gibt es „Beim Beenden installieren"')
  await c.js(`${BTN} btn('Jetzt aktualisieren', '.dlg.upd').click(); return 1`)
  const seen: string[] = []
  await waitUntil(async () => {
    try { const s = await c.js<{ steps?: { id: string; state: string }[] }>('return await window.boardlab.update.status()'); for (const x of s.steps ?? []) { const k = `${x.id}:${x.state}`; if (!seen.includes(k)) seen.push(k) } } catch { /* beendet */ }
    return !c.alive()
  }, 60000, 150)
  console.log('  Schritte gesehen: ' + seen.join(' '))
  ok(seen.includes('download:done') && seen.includes('verify:done') && seen.includes('save:done') && (seen.includes('install:run') || seen.includes('install:done')), 'Laden ✓, Prüfen ✓, Sichern ✓, Installieren gestartet – dann beendet sich BoardLab')
  ok(await installed('0.0.2') && exeVersion() === '0.0.2', 'still installiert: 0.0.2 in Programm und Registrierung')
  const relaunched = await waitUntil(() => running(NAME + '.exe') && !existsSync(join(DATA, 'update-pending.json')), 45000)
  ok(relaunched, 'die neue Version startet von selbst und hat den Merker verarbeitet' + (relaunched ? '' : ' – ' + state()))
  const shown = await waitUntil(() => windows() > 0, 20000)
  ok(shown, 'nach dem Neustart ist das Fenster da' + (shown ? '' : ' – ' + state()))
  // Der Installer läuft nach dem Neustart noch kurz aus dem Download-Ordner – BoardLab räumt ihn danach ab
  const cleaned = await waitUntil(() => !existsSync(join(DATA, 'updates')), 60000)
  ok(cleaned, 'geladener Installer nach dem erfolgreichen Update gelöscht' + (cleaned ? '' : ' – ' + state()))
  ok(existsSync(MENU), 'Startmenü-Verknüpfung ist noch da')
  ok(existsSync(join(DATA, 'update.json')), 'Benutzerdaten der Anwendung blieben erhalten (update.json)')
  c.close(); feed.kill(); feed = null
  kill(NAME + '.exe'); await waitUntil(() => !running(NAME + '.exe'), 10000)
  // Falls der Neustart oben nicht geklappt hat: Merker entfernen, damit Schritt 4 für sich allein aussagekräftig bleibt
  rmSync(join(DATA, 'update-pending.json'), { force: true })

  console.log('4. Update 0.0.2 → 0.0.3 mit „Beim Beenden installieren"')
  feed = startFeed('0.0.3')
  await sleep(800)
  launch(9362)
  c = await attach(9362)
  ok(await waitUntil(() => c.js<boolean>(`return !!document.querySelector('.dlg.upd h2')?.textContent.includes('0.0.3 ist da')`), 20000), 'Meldung „0.0.3 ist da"')
  if (!await c.js<boolean>(`${BTN} const b = btn('Beim Beenden installieren', '.dlg.upd'); b?.click(); return !!b`)) throw new Error('Knopf „Beim Beenden installieren" fehlt – Dialog: ' + await c.js<string>(`return document.querySelector('.dlg.upd')?.textContent.slice(0, 200) ?? 'keiner'`))
  ok(await waitUntil(() => c.js<boolean>(`return (await window.boardlab.update.status()).phase === 'ready'`), 180000), 'geladen und geprüft, wartet aufs Beenden')
  ok(await c.js<boolean>(`return document.querySelector('header .uchip')?.textContent === 'Update bereit'`), 'Kopfzeile: „Update bereit"')
  ok(installedVersion() === '0.0.2', 'solange BoardLab läuft, bleibt 0.0.2 installiert')
  await c.js(`window.close(); return 1`).catch(() => undefined)
  ok(await waitUntil(() => !running(NAME + '.exe'), 20000), 'Fenster geschlossen → BoardLab beendet')
  ok(await installed('0.0.3') && exeVersion() === '0.0.3', 'beim Beenden still installiert: 0.0.3')
  await sleep(4000)
  ok(!running(NAME + '.exe'), 'kein ungefragter Neustart nach dem Beenden')
  c.close(); feed.kill(); feed = null
  launch(9363)
  c = await attach(9363)
  ok(await waitUntil(() => c.js<boolean>(`return !!document.querySelector('.dlg.upd h2')?.textContent.includes('jetzt auf 0.0.3')`), 20000), 'nächster Start: „BoardLab ist jetzt auf 0.0.3" mit Änderungen')
  ok(await waitUntil(() => !existsSync(join(DATA, 'updates')), 30000), 'geladener Installer auch hier danach gelöscht – ' + state())
  c.close(); kill(NAME + '.exe'); await waitUntil(() => !running(NAME + '.exe'), 10000)

  console.log('5. 0.0.4 bei gesperrtem Programm')
  const mark = join(INSTALL, 'resources', INCOMPLETE_FILE)
  let code = await installLocked('0.0.4', async () => undefined)
  ok(code !== 0 && exeVersion() === '0.0.3', `bleibt es gesperrt, meldet der Installer einen Fehler (Rückgabe ${code}, Programm ${exeVersion()}, Inhalt ${installedVersion()})`)
  ok(existsSync(mark), 'die unvollständige Installation ist vermerkt')
  launch(9364)
  c = await attach(9364)
  ok(await waitUntil(() => c.js<boolean>(`return /0\\.0\\.4 ist unvollständig/.test(document.querySelector('.dlg.upd h2')?.textContent ?? '')`), 20000), 'BoardLab sagt es beim Start')
  c.close(); kill(NAME + '.exe'); await waitUntil(() => !running(NAME + '.exe'), 10000)
  code = await installLocked('0.0.4', async lock => { await waitUntil(() => uninstallEntry()?.DisplayVersion === '0.0.4', 180000); await sleep(1000); lock.kill() })
  ok(code === 0 && exeVersion() === '0.0.4' && installedVersion() === '0.0.4', `wird es unterwegs frei, ist danach alles 0.0.4 (Rückgabe ${code}, Programm ${exeVersion()}, Inhalt ${installedVersion()})`)
  ok(!existsSync(mark), 'der Vermerk ist weg')
} catch (e) {
  failed++; console.log('  FEHLER  ' + (e as Error).message)
} finally {
  console.log('6. Aufräumen')
  feed?.kill()
  kill(NAME + '.exe'); await waitUntil(() => !running(NAME + '.exe'), 15000)
  const un = join(INSTALL, `Uninstall ${NAME}.exe`)
  if (existsSync(un)) spawnSync(un, ['/S', '/currentuser'], { stdio: 'ignore' })
  // Der Deinstaller kopiert sich nach %TEMP% und läuft von dort weiter – auf Registrierung, Programm und Verknüpfung warten
  await waitUntil(() => !existsSync(EXE) && !uninstallEntry() && !existsSync(MENU), 60000)
  await sleep(2000)
  kill(NAME + '.exe')
  for (const d of [INSTALL, DATA, join(LOCAL, `${PKG}-updater`)]) await waitUntil(() => { try { rmSync(d, { recursive: true, force: true }) } catch { /* noch gesperrt */ } return !existsSync(d) }, 20000, 1000)
  const rest = [[EXE, 'Programm'], [MENU, 'Verknüpfung'], [INSTALL, 'Programmordner'], [DATA, 'Daten']].filter(([p]) => existsSync(p)).map(([, n]) => n)
  if (uninstallEntry()) rest.push('Registrierung')
  ok(!rest.length, 'Testvariante deinstalliert, Registrierung, Verknüpfung, Ordner und Daten entfernt' + (rest.length ? ' – übrig: ' + rest.join(', ') + ' | ' + state() : ''))
  ok(existsSync(join(LOCAL, 'Programs', 'BoardLab', 'BoardLab.exe')) || !existsSync(join(LOCAL, 'Programs', 'BoardLab')), 'die echte BoardLab-Installation ist unverändert da')
}

console.log(failed ? `\n${failed} Fehler` : '\nEchter Installationstest: alles in Ordnung')
process.exit(failed ? 1 : 0)
