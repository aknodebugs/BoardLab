// Sperrdatei neben dem Projekt: gleichzeitige Übernahme und neu vergebene Prozessnummern (das Übrige steht in tests/project.ts)
//   npx tsx tests/lock.ts
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { LOCK_MAX_AGE, acquireLock, foreignLock, judgeLock, lockFileOf, parseLock, refreshLock, releaseLock } from '../src/main/lock'
import { imageOf } from '../src/net/programs'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const now = Date.UTC(2026, 11, 8, 10, 0, 0), H = 3600e3
const me = { host: 'WERKSTATT-PC', user: 'anna', pid: 4242 }, other = { host: 'BUERO-PC', user: 'ben', pid: 77 }, third = { host: 'LAGER-PC', user: 'carl', pid: 99 }
const lock = (o: object) => JSON.stringify({ host: me.host, user: 'anna', pid: 5000, since: now - H, ...o })
const all = () => true, none = () => false
const dir = mkdtempSync(join(tmpdir(), 'boardlab-sperre-'))

try {
  const file = join(dir, 'Netzteil.boardlab'), lf = lockFileOf(file), read = () => parseLock(readFileSync(lf, 'utf8'))

  console.log('Zwei Rechner übernehmen dieselbe liegengebliebene Sperre')
  let bad = ''
  for (let i = 0; i < 60 && !bad; i++) {
    writeFileSync(lf, i % 3 ? lock({ host: 'ALT-PC', since: now - LOCK_MAX_AGE - H }) : 'kaputt')
    // verschieden stark versetzt: gleichzeitig bis knapp hintereinander
    const [a, b, c] = await Promise.all([acquireLock(file, me, now, none, { wait: 5 }), sleep(i % 8 * 2).then(() => acquireLock(file, other, now, none, { wait: 5 })), sleep(i % 5 * 3).then(() => acquireLock(file, third, now, none, { wait: 5 }))])
    const held = [a, b, c].filter(r => r.held), winner = read()
    if (held.length !== 1) bad = `Lauf ${i}: ${held.length} halten sie`
    else if ([a, b, c].some((r, k) => r.held ? winner?.host !== [me, other, third][k].host : r.foreign?.host !== winner?.host)) bad = `Lauf ${i}: falscher Hinweis`
  }
  ok(!bad, bad || '24 Läufe mit drei Rechnern: genau einer hält sie, die anderen bekommen seinen Namen')
  rmSync(lf)
  const t0 = Date.now(), first = await acquireLock(file, me, now, none), again = await acquireLock(file, me, now + 5, none)
  ok(first.held && again.held && Date.now() - t0 < 150, 'ohne Sperre oder mit der eigenen: sofort, ohne Wartezeit')

  console.log('Uhr des anderen Rechners geht vor')
  {
    const ahead = lock({ host: 'BUERO-PC', since: now + 3 * 24 * H }), at = (h: number) => { writeFileSync(lf, ahead); utimesSync(lf, new Date(now - h * H), new Date(now - h * H)) }
    at(1); ok((await foreignLock(file, me, now, none))?.host === 'BUERO-PC', 'die Sperrdatei ist frisch: Der andere hat sie offen')
    at(25); ok(await foreignLock(file, me, now, none) === null, 'seit 25 h nicht mehr angefasst: liegengeblieben, trotz Zeit in der Zukunft')
    ok(!judgeLock(lock({ host: 'BUERO-PC', since: now + 60_000 }), me, now, none, 0, now - 30 * H).take, 'eine Minute Unterschied ist keine falsche Uhr'); rmSync(lf); await acquireLock(file, me, now, none)
  }
  console.log('Prozessnummer inzwischen neu vergeben')
  ok(read()?.exe === basename(process.execPath), 'die Sperre nennt das Programm: ' + read()?.exe)
  const boot = now - 2 * H
  ok(judgeLock(lock({ since: boot - H }), me, now, all, boot).take && !judgeLock(lock({ since: boot + H / 2 }), me, now, all, boot).take && !judgeLock(lock({ since: boot - 60000 }), me, now, all, boot).take, 'Sperre dieses Rechners von vor seinem Start: übernehmen; danach (mit Spielraum für die Uhr): nicht')
  ok(!judgeLock(lock({ host: 'BUERO-PC', since: boot - H }), me, now, none, boot).take, 'Sperre eines anderen Rechners: Der eigene Start zählt nicht')
  const seen: number[] = [], image = (name: string | null) => async (pid: number) => { seen.push(pid); return name }
  for (const [name, exe, foreign, text] of [
    ['chrome.exe', 'BoardLab.exe', false, 'gehört jetzt einem anderen Programm: übernehmen'], ['', 'BoardLab.exe', false, 'gerade beendet: übernehmen'],
    ['boardlab.EXE', 'BoardLab.exe', true, 'ist wirklich BoardLab: Hinweis'], [null, 'BoardLab.exe', true, 'nicht feststellbar: lieber Hinweis'], ['chrome.exe', undefined, true, 'Sperre älterer Fassung ohne Programmnamen: Hinweis wie bisher']
  ] as const) {
    writeFileSync(lf, lock({ exe })); seen.length = 0
    const f = await foreignLock(file, me, now, all, { boot, image: image(name) }), a = await acquireLock(file, me, now, all, { boot, image: image(name), wait: 5 })
    ok(!!f === foreign && a.held === !foreign && !!a.foreign === foreign && (exe ? seen.length === 2 && seen[0] === 5000 : !seen.length), text)
  }
  writeFileSync(lf, lock({ host: other.host, exe: 'BoardLab.exe' })); seen.length = 0
  ok(!!(await foreignLock(file, me, now, none, { boot, image: image('') })) && !seen.length, 'Sperre eines anderen Rechners: Prozesse hier spielen keine Rolle')
  writeFileSync(lf, lock({ pid: me.pid, exe: 'BoardLab.exe' }))
  ok(await refreshLock(file, me, now + 7) && read()?.exe === 'BoardLab.exe' && read()?.since === now + 7, 'Auffrischen behält den Programmnamen')
  await releaseLock(file, me)

  console.log('An diesem Rechner')
  if (process.platform === 'win32') {
    ok((await imageOf(process.pid))?.toLowerCase() === basename(process.execPath).toLowerCase() && await imageOf(process.pid + 1) === '', 'Programm zur eigenen Prozessnummer; unbenutzte Nummer: keins')
    // eine echte fremde Sperre dieses Rechners: der Elternprozess läuft, ist aber ein anderes Programm als angegeben
    writeFileSync(lf, JSON.stringify({ host: hostname(), user: 'x', pid: process.ppid, since: Date.now() - 1000, exe: 'BoardLab.exe' }))
    ok((await acquireLock(file, { host: hostname(), user: 'y', pid: process.pid })).held, 'Prozessnummer eines anderen laufenden Programms: Sperre übernommen')
  } else ok(await imageOf(process.pid) === null, 'nur unter Windows feststellbar')
} finally { rmSync(dir, { recursive: true, force: true }) }

console.log(failed ? `\n${failed} Fehler` : '\nSperre: alles in Ordnung')
process.exit(failed ? 1 : 0)
