// Hilfsprogramme für Bau, Tests und Start:  npx tsx tests/tools.ts
// Jedes läuft in einem eigenen Ordner mit nachgestelltem Projekt – am echten wird nichts gebaut und nichts geschrieben.
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { systemExe } from '../src/net/programs'
import { runOne } from '../tools/test-all'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const root = fileURLToPath(new URL('..', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'boardlab-tools-'))
const put = (file: string, text: string) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); return join(dir, file) }
const run = (cmd: string, args: string[], cwd = dir) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 60000, windowsHide: true }); return { code: r.status, text: r.stdout + r.stderr } }

try {
  console.log('Ist der Build veraltet? (tools/build-stale.mjs)')
  cpSync(join(root, 'tools', 'build-stale.mjs'), join(dir, 'stale', 'tools', 'build-stale.mjs'), { recursive: true })
  const outs = ['out/main/index.js', 'out/main/liveWorker.js', 'out/preload/index.cjs', 'out/renderer/index.html'], stale = () => run(process.execPath, [join(dir, 'stale', 'tools', 'build-stale.mjs')])
  const at = (file: string, minutes: number) => { const t = new Date(Date.now() + minutes * 60000); utimesSync(join(dir, 'stale', file), t, t) }
  for (const f of [...outs, 'src/preload/index.ts', 'package.json']) { put('stale/' + f, 'x'); at(f, outs.includes(f) ? -1 : -10) }
  ok(stale().code === 0, 'alles neuer als die Quellen: aktuell')
  for (const f of outs) { at(f, -20); const r = stale(); ok(r.code === 1 && /Quellen sind neuer/.test(r.text), `${f} älter als die Quellen: neu bauen`); at(f, -1) }
  for (const f of outs) { rmSync(join(dir, 'stale', f)); const r = stale(); ok(r.code === 1 && /unvollständig/.test(r.text), `${f} fehlt: neu bauen`); put('stale/' + f, 'x'); at(f, -1) }
  // Die Namen müssen zu dem passen, was gebaut und geladen wird
  const built = readFileSync(join(root, 'electron.vite.config.ts'), 'utf8'), main = readFileSync(join(root, 'src', 'main', 'index.ts'), 'utf8')
  ok(/entryFileNames: '\[name\]\.cjs'/.test(built) && /preload\/index\.cjs/.test(main) && /'preload\/index\.cjs'/.test(readFileSync(join(root, 'tools', 'update-install-test.ts'), 'utf8')), 'Preload heißt überall index.cjs')

  console.log('Testlauf (tools/test-all.ts)')
  const all = (...a: string[]) => run(process.execPath, ['--import', 'tsx', 'tools/test-all.ts', ...a], root)
  for (const [a, m] of [[['--json'], /Nach --json/], [['--json', 'drc'], /Nach --json/], [['--json', '--alle'], /Nach --json/], [['--allle'], /Unbekannte Angabe --allle/], [['gibtsnicht'], /Unbekannte Tests: gibtsnicht/]] as [string[], RegExp][]) {
    const r = all(...a); ok(r.code === 2 && m.test(r.text), `${a.join(' ')}: abgelehnt, kein Lauf`)
  }
  const good = await runOne('gut', put('gut.mjs', `process.stdout.write(Buffer.from('Gr')); const b = Buffer.from('ü'); process.stdout.write(b.subarray(0, 1)); setTimeout(() => { process.stdout.write(b.subarray(1)); console.log('ße') }, 200)`), 20000)
  ok(good.ok && good.tail === 'Grüße', 'bestanden; ein zerteilter Umlaut bleibt heil: ' + good.tail)
  const bad = await runOne('schlecht', put('schlecht.mjs', `console.log('  FEHLER  so nicht'); process.exit(3)`), 20000)
  ok(!bad.ok && bad.code === 3 && bad.fails.join() === 'FEHLER  so nicht', 'fehlgeschlagen mit Rückgabe und Meldung')
  // Ein Test startet ein Programm und das ein weiteres (wie npx → cmd → node), dann hängt er bzw. beendet sich und lässt
  // es zurück. Das letzte hält die Ausgabe offen; direkte Kindprozesse räumt Node unter Windows schon selbst weg.
  const last = `const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 40000)'], { stdio: 'inherit', detached: true }); c.unref(); require('fs').writeFileSync(process.argv[1], String(c.pid))`
  const script = (hang: boolean) => `import { spawn } from 'node:child_process'
    spawn(process.execPath, ['-e', ${JSON.stringify(last + (hang ? '; setTimeout(() => {}, 40000)' : ''))}, process.argv[1] + '.pid'], { stdio: 'inherit' }).on('exit', () => process.exit(0))`
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  for (const [name, hang, text] of [['haengt', true, 'hängender Test'], ['verlaesst', false, 'beendeter Test mit übrig gebliebenem Programm']] as const) {
    const file = put(name + '.mjs', script(hang)), t0 = Date.now(), r = await runOne(name, file, 2500), pid = Number(readFileSync(file + '.pid', 'utf8'))
    await sleep(300)
    ok(r.timedOut && !r.ok && Date.now() - t0 < 15000, `${text}: endet an der Zeitgrenze (${((Date.now() - t0) / 1000).toFixed(1)} s) und gilt als fehlgeschlagen`)
    if (name === 'haengt' && process.platform === 'win32') ok(!alive(pid), 'das gestartete Programm ist mit beendet')
    if (alive(pid)) process.kill(pid)
  }

  console.log('Lizenzhinweise (tools/notices.mjs)')
  cpSync(join(root, 'tools', 'notices.mjs'), join(dir, 'notices', 'tools', 'notices.mjs'), { recursive: true })
  const dev = ['wert', 'nurtyp', 'nurtypen', 'gemischt', 'kommentar', 'text', 'dynamisch', 'weiter', 'nebenbei', '@a/b', 'typabfrage', 'nachtyp']
  put('notices/package.json', JSON.stringify({ name: 'probe', dependencies: { fest: '1' }, devDependencies: Object.fromEntries(dev.map(d => [d, '1'])) }))
  for (const p of ['fest', ...dev]) { put(`notices/node_modules/${p}/package.json`, JSON.stringify({ name: p, version: '1.0.0', license: 'MIT' })); put(`notices/node_modules/${p}/LICENSE`, 'Lizenz von ' + p) }
  put('notices/node_modules/typescript/package.json', '{"name":"typescript","main":"index.js"}')
  put('notices/node_modules/typescript/index.js', `module.exports = require(${JSON.stringify(join(root, 'node_modules', 'typescript'))})`)
  put('notices/resources/.x', '')
  put('notices/src/a.ts', `import { x } from 'wert'
import type { T } from 'nurtyp'
import { type A, type B } from 'nurtypen'
import { type C, d } from 'gemischt'
import 'nebenbei'
export { e } from 'weiter'
import f from '@a/b/tief/datei.js'
export type G = typeof import('typabfrage')
export type H = number
import { i } from 'nachtyp'
// import { k } from 'kommentar'
const s = "import { l } from 'text'"
`)
  put('notices/src/b.tsx', `export const V = () => <p title="x">{String(import('dynamisch'))}</p>`)
  const n = run(process.execPath, [join(dir, 'notices', 'tools', 'notices.mjs')]), out = join(dir, 'notices', 'resources', 'THIRD-PARTY-NOTICES.txt')
  const roots = existsSync(out) ? /devDependencies \(([^)]*)\)/.exec(readFileSync(out, 'utf8'))?.[1] : n.text
  ok(roots === '@a/b, dynamisch, gemischt, nachtyp, nebenbei, weiter, wert', 'eingebundene Pakete ohne reine Typ-Importe, Kommentare und Texte: ' + roots)

  console.log('Nachgestellter Update-Server (tools/update-feed.mjs)')
  const port = await new Promise<number>(res => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }) })
  const setup = put('Setup.exe', '0123456789'), feed = spawn(process.execPath, [join(root, 'tools', 'update-feed.mjs'), '--port', String(port), '--file', setup], { stdio: ['ignore', 'pipe', 'inherit'] })
  try {
    await new Promise<void>((res, rej) => { feed.stdout!.on('data', d => { if (/bereit/.test(String(d))) res() }); feed.on('exit', () => rej(new Error('Update-Server startet nicht'))); setTimeout(() => rej(new Error('Update-Server meldet sich nicht')), 20000).unref() })
    const get = async (range?: string) => { const r = await fetch(`http://127.0.0.1:${port + 1}/blob/1`, { headers: range ? { Range: range } : {} }); return `${r.status} ${r.headers.get('content-range') ?? '-'} ${await r.text()}` }
    ok(await get() === '200 - 0123456789' && await get('bytes=4-') === '206 bytes 4-9/10 456789', 'ganze Datei und Rest ab einer Stelle')
    ok(await get('bytes=2-5') === '206 bytes 2-5/10 2345' && await get('bytes=8-99') === '206 bytes 8-9/10 89' && await get('bytes=0-0') === '206 bytes 0-0/10 0', 'Abschnitt mit Ende')
    ok(await get('bytes=10-') === '416 bytes */10 ' && await get('bytes=99-') === '416 bytes */10 ', 'hinter dem Ende: 416 mit der wahren Größe')
  } finally { feed.kill() }

  console.log('Start über „BoardLab starten.bat"')
  if (process.platform !== 'win32') console.log('  nur unter Windows')
  else {
    const at = join(dir, 'start mit leer'), local = join(at, 'lokal'), bat = readFileSync(join(root, 'BoardLab starten.bat'), 'utf8')
    ok(!/electron-\d/.test(bat), 'keine feste Electron-Version')
    // der Start selbst nur als Text, der Bau als Meldung
    put('start mit leer/BoardLab starten.bat', bat.replace(/\r?\n/g, '\r\n').replace(/^start "" /m, 'echo STARTE ').replace(/call npm /g, 'echo NPM ').replace(/call npx /g, 'echo NPX '))
    put('start mit leer/tools/build-stale.mjs', 'process.exit(0)'); put('start mit leer/out/main/index.js', 'x')
    const start = () => { const r = spawnSync(systemExe('cmd.exe'), ['/d', '/s', '/c', `""${join(at, 'BoardLab starten.bat')}""`], { cwd: at, env: { ...process.env, LOCALAPPDATA: local }, windowsVerbatimArguments: true, input: '\r\n', encoding: 'utf8', timeout: 30000, windowsHide: true }); return `${r.status} ${r.stdout}` }
    put('start mit leer/node_modules/x', '')
    ok(/^1 Electron fehlt/.test(start()), 'ohne Electron: Meldung statt Fehlstart')
    put('start mit leer/node_modules/electron/package.json', JSON.stringify({ main: 'index.js', name: 'electron', repository: 'https://github.com/electron/electron', version: '98.7.6', scripts: {} }, null, 2))
    const none = start()
    ok(/NPX .*install-electron/.test(none) && /Electron-Laufzeit fehlt/.test(none) && !/STARTE/.test(none), 'Laufzeit nicht geladen: erst nachladen, sonst Meldung statt Fehlstart')
    put('start mit leer/node_modules/electron/dist/electron.exe', 'neu'); put('start mit leer/lokal/BoardLab/electron-33.4.11/electron.exe', 'alt')
    const first = start()
    ok(first.includes(`STARTE "${join(local, 'BoardLab', 'electron-98.7.6', 'electron.exe')}"`) && readFileSync(join(local, 'BoardLab', 'electron-98.7.6', 'electron.exe'), 'utf8') === 'neu', 'neue Electron-Version: eigene Laufzeit, nicht die alte')
    ok(!/Richte Laufzeit ein/.test(start()), 'beim nächsten Mal ohne Einrichten')
    rmSync(join(local, 'BoardLab', 'electron-98.7.6', 'fertig.txt')); ok(/Richte Laufzeit ein/.test(start()) && !/Richte Laufzeit ein/.test(start()), 'abgebrochene Kopie der Laufzeit: noch einmal einrichten')
    // npm scheitert: Klartext und Rückgabe 1 statt eines Starts mit altem oder fehlendem Stand
    const broken = bat.replace(/\r?\n/g, '\r\n').replace(/^start "" /m, 'echo STARTE ').replace(/call npm .*/g, 'call cmd /c exit 1').replace(/call npx /g, 'echo NPX ')
    put('start mit leer/BoardLab starten.bat', broken); put('start mit leer/tools/build-stale.mjs', 'process.exit(1)')
    const bad = start(); ok(/^1 /.test(bad) && /nicht bauen/.test(bad) && !/STARTE/.test(bad), 'Bau gescheitert: Meldung statt Start mit altem Stand')
    rmSync(join(at, 'node_modules'), { recursive: true }); const no = start(); ok(/^1 /.test(no) && /npm install ist fehlgeschlagen/.test(no) && !/STARTE/.test(no), 'Einrichtung gescheitert: Meldung statt Fehlstart')
  }
} finally { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* Rest im Temp-Ordner */ } }

console.log(failed ? `\n${failed} Fehler` : '\nHilfsprogramme: alles in Ordnung')
process.exit(failed ? 1 : 0)
