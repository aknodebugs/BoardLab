// Angriffe und Abbrüche an den Nahtstellen nach außen: PowerShell-Aufrufe, Adressfilter, Einstellungen bei voller Platte,
// Eintrag in Claude Code, Freigaben des Assistenten, Anhalten während des Starts. Nur mit erfundenen Ordnern.
//   npx tsx tests/hardening.ts
import dns from 'node:dns'
import fs, { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { liveToolRunner, startLiveServer, type LiveBridge } from '../src/assistant/live'
import { download, verifySigned, type Sys } from '../src/assistant/ollamaSetup'
import { netCurrents } from '../src/core/current/ampacity'
import { pattern, rulesOf } from '../src/core/rules'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { wild } from '../src/core/wildcard'
import { ChatTurns, type Run } from '../src/main/chatTurns'
import { claudeStatus, connectClaude, disconnectClaude, entryText } from '../src/main/claudeConnect'
import { FolderError, Files, badPath } from '../src/mcp/files'
import { psText } from '../src/net/programs'
import { loadPublic, ownNetworks } from '../src/net/safeFetch'
import { readSettings, updateSettings } from '../src/net/settings'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const WIN = process.platform === 'win32', dir = mkdtempSync(join(tmpdir(), 'boardlab-haerte-')), sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const folder = (...p: string[]) => { const d = join(dir, ...p); mkdirSync(d, { recursive: true }); return d }
/** Funktion eines Node-Moduls für die Dauer von run ersetzen – auch für Module, die sie einzeln eingebunden haben */
async function patched<T>(mod: object, name: string, by: (real: never) => unknown, run: () => T | Promise<T>): Promise<T> {
  const m = mod as Record<string, unknown>, real = m[name]
  m[name] = by(real as never); syncBuiltinESMExports()
  try { return await run() } finally { m[name] = real; syncBuiltinESMExports() }
}

try {
  console.log('Pfade in PowerShell-Aufrufen')
  // PowerShell beendet eine Zeichenkette auch bei ‘ ’ ‚ ‛ – ein Benutzer namens O’Neil hat so einen Temp-Ordner
  ok(psText("a'b\u2019c\u2018d\u201ae\u201bf\u201dg") === "'a''b\u2019\u2019c\u2018\u2018d\u201a\u201ae\u201b\u201bf\u201dg'", 'gerade und typografische Hochkommas werden verdoppelt')
  const asked: string[] = [], fake: Sys = { platform: 'win32', home: dir, tmp: dir, f: fetch, run: async (_c, a) => { asked.push(a[a.length - 1]); return { code: 0, out: 'Valid|CN=Ollama Inc., O=Ollama Inc., C=CA', timedOut: false } } }
  const good = await verifySigned('C:\\O\u2019Neil; calc \u2019\\OllamaSetup.exe', fake)
  ok(good.ok && asked[0].includes("-LiteralPath 'C:\\O\u2019\u2019Neil; calc \u2019\u2019\\OllamaSetup.exe';"), 'Signaturprüfung: Der Pfad bleibt ein Pfad')
  if (WIN) {
    const was = process.cwd(), d = folder('x\u2019; New-Item MARKE.txt; \u2019'), exe = join(d, 'a.exe')
    copyFileSync(process.execPath, exe)
    process.chdir(dir)
    const [plain, odd] = [await verifySigned(process.execPath), await verifySigned(exe)]
    ok(!existsSync(join(dir, 'MARKE.txt')), 'echte PowerShell: Der Ordnername wird nicht ausgeführt')
    ok(!plain.ok && !odd.ok && odd.who === plain.who && !!plain.who, `fremde Firma abgelehnt, in beiden Ordnern gleich gelesen (${odd.who})`)
    process.chdir(was)
  }

  console.log('Adressen im eigenen Netz')
  const nic = (address: string, family: 'IPv4' | 'IPv6', bits: number) => ({ address, family, cidr: `${address}/${bits}`, netmask: '', mac: '', internal: false, ...(family === 'IPv6' ? { scopeid: 0 } : {}) })
  const home = ownNetworks({ lan: [nic('2a02:8071:aa00:1200::5', 'IPv6', 64), nic('192.168.178.20', 'IPv4', 24), nic('fe80::1', 'IPv6', 64)], vpn: [nic('85.10.20.30', 'IPv4', 32)], leer: undefined } as never)
  ok(['2a02:8071:aa00:1200::1', '2a02:8071:aa00:12ff::1', '192.168.178.1', '85.10.20.30'].every(home), 'Router und Geräte mit weltweit gültiger IPv6-Adresse im eigenen Anschluss gelten als eigenes Netz')
  ok(['64:ff9b::85.10.20.30', '64:ff9b::192.168.178.1', '64:ff9b::550a:141e'].every(home) && !home('64:ff9b::8.8.8.8') && !home('64:ff9b::85.10.20.31'), 'dieselben Rechner über die Übersetzung von IPv6 nach IPv4 ebenso, fremde nicht')
  ok(!['2a02:8071:aa00:1300::1', '2a02:8071:bb00:1200::1', '85.10.21.30', '8.8.8.8', 'keine'].some(home), 'andere Anschlüsse und öffentliche Server nicht')
  const own = ownNetworks({ schleife: [nic('::1', 'IPv6', 128), nic('127.0.0.1', 'IPv4', 8)], lan: [nic('10.0.0.5', 'IPv4', 24)] } as never)
  ok(own('::1') && own('10.0.0.1') && !['8.8.8.8', '151.101.1.69', '2606:4700::1111'].some(own), 'die Schleifenadresse ::1 (jeder Rechner hat sie) macht nicht das ganze IPv4-Internet zum eigenen Netz')
  // Router antworten auf ihren eigenen Namen gern mit Heimnetz- und öffentlicher Adresse zugleich
  let opened = 0
  const answers = (list: string[]) => () => (_n: string, _o: unknown, cb: (e: null, l: { address: string; family: number }[]) => void) => { opened++; cb(null, list.map(address => ({ address, family: address.includes(':') ? 6 : 4 }))) }
  for (const list of [['192.168.178.1', '2a02:8071:aa00:1200::1'], ['203.0.113.9', '8.8.8.8'], ['0.0.0.0'], ['::', '127.0.0.1']])
    ok(await patched(dns, 'lookup', answers(list), () => loadPublic('http://router.example/x.pdf', { max: 1e6, timeout: 3000 }).then(() => 0, (e: { status?: number }) => e.status)) === 403, `Name mit ${list.join(' und ')}: abgelehnt`)
  ok(opened === 4, 'geprüft wurde jeweils die Antwort der Namensauflösung')

  console.log('Platzhalter in Netznamen')
  {
    const old = (p: string, one = false) => { const e = p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, one ? '.' : '\\?'); return new RegExp('^' + e + '$', 'i') }
    // alle kurzen Muster gegen alle kurzen Namen wie bisher
    const mix = (abc: string, n: number): string[] => n ? ['', ...mix(abc, n - 1).flatMap(s => [...abc].map(c => s + c))].filter((s, i, l) => l.indexOf(s) === i) : ['']
    const names = mix('aB?.', 4), diff = mix('aB*?.', 4).flatMap(p => [false, true].flatMap(one => { const w = wild(p, one), r = old(p, one); return names.filter(n => w.test(n) !== r.test(n)).map(n => p + ' ' + n) }))
    ok(!diff.length && ['µ', 'μ', 'ß', 'ſ', 'K', 'Ä', 'é', 'İ', 'ı'].every(p => ['µ', 'Μ', 'SS', 's', 'k', 'ä', 'É', 'i', 'I'].every(n => wild(p).test(n) === old(p).test(n))), `gleiches Ergebnis wie der reguläre Ausdruck${diff.length ? ': ' + diff.slice(0, 5).join(' | ') : ''}`)
    const evil = 'a*'.repeat(30) + 'b', long = 'a'.repeat(400), t = performance.now(), board = { ...emptyBoard('x', 20, 20), nets: ['', long] }
    const quick = !wild(evil).test(long) && !wild(evil, true).test(long) && !pattern(evil).test(long) && !netCurrents({ ...board, rules: { ...rulesOf(board), classes: [{ name: 'X', nets: [evil], current: 1 }] } }).size
    ok(quick && performance.now() - t < 500, `Muster mit 30 Sternen gegen 400 Zeichen: ${(performance.now() - t).toFixed(0)} ms`)
  }

  console.log('Einstellungen bei voller Platte')
  const set = join(folder('set'), 'settings.json'), before = JSON.stringify({ digikeyId: 'A', libraryDir: 'B' })
  const failing = (code: string, on: RegExp) => (real: (p: string, t: string, o?: unknown) => void) => (p: string, t: string, o?: unknown) => {
    if (!on.test(String(p))) { real(p, t, o); return }
    real(p, String(t).slice(0, 5)); throw Object.assign(new Error(code), { code })
  }
  writeFileSync(set, before)
  const full = await patched(fs, 'writeFileSync', failing('ENOSPC', /settings\.json/), () => { try { updateSettings(set, s => { s.neu = 1 }); return '' } catch (e) { return (e as NodeJS.ErrnoException).code } })
  ok(full === 'ENOSPC' && readFileSync(set, 'utf8') === before && readdirSync(join(dir, 'set')).length === 1, 'Platte voll: Fehler, die alten Einstellungen bleiben ganz, kein Rest')
  await patched(fs, 'writeFileSync', failing('EPERM', /\.tmp$/), () => updateSettings(set, s => { s.neu = 1 }))
  ok(readSettings(set).neu === 1 && readSettings(set).digikeyId === 'A', 'Ordner ohne Schreibrecht für neue Dateien: direkt geschrieben')
  await patched(fs, 'renameSync', () => () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }) }, () => updateSettings(set, s => { s.neu = 2 }))
  ok(readSettings(set).neu === 2 && readdirSync(join(dir, 'set')).length === 1, 'Tauschen gesperrt: direkt geschrieben, keine Zwischendatei übrig')

  console.log('Eintrag in Claude Code')
  ok(/ohne Programm/.test(entryText({})) && entryText({ type: 'sse', serverUrl: 'https://x/?key=geheim' }) === 'Eintrag ohne Programm (Angaben: type, serverUrl)' && entryText({ url: 'https://ich:geheim@host/mcp?key=1' }) === 'https://…@host/mcp?…' && entryText(undefined) === '', 'ein Eintrag ohne Programm ist als Eintrag zu sehen, Zugangsdaten bleiben verdeckt')
  if (WIN) {
    const user = folder('Profil & Co'), cfg = join(user, '.claude.json'), claude = join(user, 'claude.cmd'), old = { command: 'C:\\alt\\BoardLab.exe', args: ['x'], env: { BOARDLAB_LIB: 'C:\\lib' } }
    writeFileSync(join(user, 'fake.cjs'), "const fs=require('fs'),p=require('path').join(process.env.CLAUDE_CONFIG_DIR,'.claude.json'),a=process.argv.slice(2),j=JSON.parse(fs.readFileSync(p,'utf8'));if(a[1]==='remove')delete j.mcpServers[a[2]];else{if(process.env.NEIN&&!j.mcpServers.x)process.exit(3);j.mcpServers[a[2]]=JSON.parse(a[3])};fs.writeFileSync(p,JSON.stringify(j))")
    // Aufbau, den programs.ts nicht kennt: läuft über cmd.exe, das JSON mit Anführungszeichen nicht sicher annimmt
    writeFileSync(claude, `@echo off\r\nset X=1\r\n"${process.execPath}" "%~dp0fake.cjs" %*\r\n`)
    const reset = () => writeFileSync(cfg, JSON.stringify({ mcpServers: { boardlab: old } })), now = () => (JSON.parse(readFileSync(cfg, 'utf8')) as { mcpServers: Record<string, unknown> }).mcpServers
    const p = { env: { ...process.env, CLAUDE_CONFIG_DIR: user, NEIN: '' }, home: user, claudeExe: claude, dataDir: join(user, 'Daten') }, want = { command: process.execPath, args: [join(user, 'fake.cjs')] }
    reset()
    const seen = (await claudeStatus(p, want)).code.entry, r = await connectClaude('code', p, want, seen)
    ok(!r.ok && /nichts geändert/.test(r.text) && JSON.stringify(now().boardlab) === JSON.stringify(old), 'Startdatei unbekannter Bauart: abgelehnt, der alte Eintrag bleibt')
    ok((await disconnectClaude('code', p, seen)).ok && now().boardlab === undefined, 'Entfernen geht damit trotzdem')
    // Claude Code nimmt weder den neuen noch wieder den alten Eintrag an: Das muss der Nutzer erfahren
    reset(); p.env.NEIN = '1'; p.claudeExe = join(user, 'claude2.cmd'); writeFileSync(p.claudeExe, '@"%~dp0fake.exe" %*\r\n@node "%~dp0fake.cjs" %*\r\n')
    const lost = await connectClaude('code', p, want, seen)
    ok(!lost.ok && now().boardlab === undefined && /nicht wiederherstellen/.test(lost.text) && lost.backups.length === 1 && lost.text.includes(lost.backups[0]) && readFileSync(lost.backups[0], 'utf8').includes('C:\\\\lib'), 'geht der alte Eintrag verloren, steht das samt Sicherung in der Meldung')
  }

  console.log('Freigaben des Assistenten')
  const inside = folder('frei'), other = folder('fremd'), foreign = join(other, 'p.boardlab')
  writeFileSync(foreign, 'alt')
  const refused = (run: () => unknown) => { try { run(); return null } catch (e) { return e as Error } }
  const f = new Files([inside]), read = refused(() => f.read(foreign, 'board'))
  if (read instanceof FolderError) f.grant(read)
  ok(read instanceof FolderError && f.read(foreign, 'board') === foreign, 'eine auf Rückfrage erlaubte Datei lässt sich lesen')
  ok(!!refused(() => f.target(foreign, ['.boardlab'], true)), '… aber nicht überschreiben: Gefragt wurde nur nach dem Lesen')
  const g = new Files([inside]), write = refused(() => g.folder(other))
  if (write instanceof FolderError) g.grant(write)
  ok(write instanceof FolderError && g.folder(other) === other && g.target(join(other, 'neu.zip'), ['.zip']) === join(other, 'neu.zip'), 'ein zum Schreiben erlaubter Ordner nimmt neue Dateien an')
  ok(!!refused(() => g.target(foreign, ['.boardlab'])), 'fremde Dateien darin werden nicht stillschweigend ersetzt')
  ok(['C:\\x\\con .txt', 'C:\\x\\COM1  .zip', 'C:\\x\\nul'].every(p => /Gerätename/.test(badPath(p, true) ?? '')) && badPath('C:\\x\\console 1.txt', true) === null, 'Gerätenamen auch mit Leerzeichen vor dem Punkt')

  console.log('Ordner des offenen Projekts')
  const proj = folder('Mein Projekt'), mate = join(proj, 'gegen.kicad_pcb'), board = emptyBoard('Test')
  writeFileSync(mate, '(kicad_pcb (version 20221018)')
  let file: string | undefined, questions = 0
  const bridge: LiveBridge = { get: async have => have === 1 ? { version: 1, ...(file !== undefined ? { file } : {}) } : { version: 1, board, ...(file !== undefined ? { file } : {}) }, set: async () => 1, ask: async () => { questions++; return 'Nein' } }
  const live = await startLiveServer(bridge), tools = await liveToolRunner(live), call = async (path = mate) => (await tools.call('connector_check', { other_path: path })).text
  ok(/außerhalb/.test(await call()) && questions === 1, 'ohne Angabe der Oberfläche: Der Nutzer wird gefragt')
  file = join(proj, 'Netzteil.boardlab')
  ok(!/außerhalb/.test(await call()) && questions === 1, 'Dateien neben dem offenen Projekt liest der Assistent ohne Rückfrage')
  ok(/außerhalb/.test(await call(foreign)) && questions === 2, 'Dateien in anderen Ordnern weiterhin nur nach Rückfrage')
  for (const [name, v] of [['nicht gespeichertes Projekt', ''], ['nur ein Dateiname', 'Netzteil.boardlab']]) { file = v; ok(/außerhalb/.test(await call()), `${name}: keine Freigabe`); file = join(proj, 'Netzteil.boardlab'); await call() }
  // Schreiben: Das Gespräch nur in freigegebene Ordner, sonst fragt BoardLab. Ordner aus dem Entwurfsfenster gelten nur für den Entwurf
  const other2 = join(folder('Woanders'), 'fab'), n = questions, design = await liveToolRunner({ url: live.url, token: live.design })
  const said = (await tools.call('export_fab', { folder: other2 })).text; ok(/nicht freigegeben/.test(said) && questions === n + 1 && !existsSync(other2), 'Gespräch: Fertigungsdaten an einen anderen Ort nur nach Rückfrage')
  const free = (await design.call('export_fab', { folder: other2 })).text; ok(!/nicht freigegeben/.test(free) && questions === n + 1, 'automatischer Entwurf: der gewählte Ordner geht ohne Rückfrage')
  ok(/nicht freigegeben/.test((await tools.call('export_fab', { folder: other2 })).text) && questions === n + 2, 'danach gilt für das Gespräch wieder die enge Regel')
  await design.close(); await tools.close(); await live.close()

  console.log('Anhalten während des Starts')
  const started: string[] = [], stopped: string[] = [], dropped: string[] = [], told: string[] = [], turns = new ChatTurns()
  const run = (n: string): Run => { started.push(n); let end!: () => void; const done = new Promise<void>(r => { end = r }); return { stop: () => { stopped.push(n); end() }, done } }
  const send = (n: string, ms = 20) => turns.start(async () => { await sleep(ms); return { launch: () => run(n), drop: () => dropped.push(n) } }, () => told.push(n))
  const a = send('a'); await sleep(5); const busy = turns.busy; turns.stop()
  ok(await a && busy && !turns.busy && !started.length && dropped.join() === 'a' && told.join() === 'a', 'angehalten, bevor der Auftrag lief: Er startet nicht mehr, und die Oberfläche erfährt es')
  const [b, c] = [send('b', 40), send('c', 10)]
  ok(await b && await c && started.join() === 'c' && dropped.join() === 'a,b', 'zwei Aufträge kurz nacheinander: Nur der jüngere läuft')
  await send('d'); ok(stopped.join() === 'c' && started.join() === 'c,d' && turns.busy, 'ein neuer Auftrag beendet den laufenden')
  turns.stop(); await sleep(5)
  ok(stopped.join() === 'c,d' && !turns.busy && told.join() === 'a', 'Anhalten beendet den laufenden')
  ok(!await turns.start(async () => null, () => undefined) && !turns.busy && await turns.start(async () => { throw new Error('x') }, () => undefined).then(() => false, () => !turns.busy), 'geht der Start nicht, ist danach alles frei')
  const ctl = new AbortController(), t0 = Date.now()
  setTimeout(() => ctl.abort(), 60)
  const err = await download('http://x/', join(dir, 'laden.exe'), () => undefined, ctl.signal, (async () => { throw new Error('Netz weg') }) as typeof fetch, 4000).then(() => null, e => e as Error)
  ok(!!err && Date.now() - t0 < 1500, `Abbrechen wirkt auch in der Pause zwischen zwei Download-Versuchen (${Date.now() - t0} ms)`)
} finally { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* noch gesperrt */ } }

console.log(failed ? `\n${failed} Fehler` : '\nNahtstellen: alles in Ordnung')
process.exit(failed ? 1 : 0)
