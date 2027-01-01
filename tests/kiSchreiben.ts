// KI verbinden, während ein anderes Programm dieselbe Einstellungsdatei ändert oder sie schreibgeschützt ist: Dessen Stand geht nie verloren.
//   npx tsx tests/kiSchreiben.ts
import './fixtures/heim'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, statSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { modeFor, writeAtomic } from '../src/main/atomic'
import { connectClaude, disconnectClaude, claudeStatus, type Places, type ServerEntry } from '../src/main/claudeConnect'

let failed = 0, n = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'boardlab-kischreiben-'))), WIN = process.platform === 'win32'
const profile = (): Places => { const home = join(root, 'Nutzer ' + ++n); mkdirSync(join(home, '.cursor'), { recursive: true }); return { home, env: { ...process.env, USERPROFILE: home, HOME: home, APPDATA: join(home, 'R'), LOCALAPPDATA: join(home, 'L'), CLAUDE_CONFIG_DIR: home, PATH: '' }, claudeExe: null, dataDir: join(home, 'D') } }
const put = (f: string, t: string) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); return f }
const read = (f: string) => readFileSync(f, 'utf8'), json = (f: string) => JSON.parse(read(f)), sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const want: ServerEntry = { command: put(join(root, 'BoardLab.exe'), 'x'), args: [put(join(root, 'mcp', 'index.js'), 'x')], env: { ELECTRON_RUN_AS_NODE: '1' } }
const OLD = '{\n  "mcpServers": {"x": {"command": "a"}}\n}\n', NEW = '{ "mcpServers": {"x": {"command": "a"}, "neu": {"command": "eben eingetragen"}} }'
const saved = (p: Places) => readdirSync(join(p.home, '.cursor')).filter(f => f.includes('_Sicherung_')), left = (p: Places) => readdirSync(join(p.home, '.cursor')).filter(f => /\.tmp$|sperre/.test(f))
/** Anderes Programm hält die Datei offen (Lesen für andere erlaubt), wartet, bis BoardLab tauschen will (Zwischendatei liegt da), und noch ms, schreibt dann und schließt */
const holder = async (f: string, ms: number, text: string) => {
  const ps = `$f=[IO.File]::Open($env:F,'Open','ReadWrite','Read');[Console]::Out.WriteLine('offen');$d=[IO.Path]::GetDirectoryName($env:F);for($i=0;$i -lt 400 -and [IO.Directory]::GetFiles($d,'*.tmp').Length -eq 0;$i++){Start-Sleep -Milliseconds 10};Start-Sleep -Milliseconds ${ms};$b=[Text.Encoding]::UTF8.GetBytes($env:T);$f.SetLength(0);$f.Write($b,0,$b.Length);$f.Close()`
  const c = spawn('powershell', ['-NoProfile', '-Command', ps], { env: { ...process.env, F: f, T: text }, stdio: ['ignore', 'pipe', 'inherit'] }), done = new Promise<void>(r => c.on('close', () => r()))
  await new Promise<void>(r => c.stdout.on('data', d => { if (String(d).includes('offen')) r() }))
  return { done } // eingepackt, sonst wartete der Aufrufer schon hier auf das Ende
}
try {
  console.log('Vor jedem Tauschversuch nachsehen')
  {
    const f = put(join(root, 'a.json'), 'alt'); let calls = 0
    const e = await writeAtomic(f, 'neu', () => { calls++; throw new Error('geändert') }).then(() => null, (x: Error) => x)
    ok(calls === 1 && e?.message === 'geändert' && read(f) === 'alt' && !readdirSync(root).some(x => x.endsWith('.tmp')), 'die Prüfung kann den Tausch verhindern, nichts bleibt liegen')
  }
  if (WIN) {
    const p = profile(), f = put(join(p.home, '.cursor', 'mcp.json'), OLD), done = await holder(f, 300, NEW), r = await connectClaude('cursor', p, want, ''); await done.done
    const j = json(f).mcpServers
    ok(r.ok && !!j.neu && !!j.boardlab && !!j.x, 'ein anderes Programm hält die Datei offen und schreibt: sein neuer Server und BoardLab stehen beide da')
    ok(r.backups.length === 1 && read(r.backups[0]) === NEW && saved(p).length === 1 && !left(p).length, 'gesichert ist genau der ersetzte Stand, nur einmal')
    const q = profile(), g = put(join(q.home, '.cursor', 'mcp.json'), OLD); await connectClaude('cursor', q, want, ''); for (const b of saved(q)) rmSync(join(q.home, '.cursor', b))
    const had = json(g), with2 = JSON.stringify({ mcpServers: { ...had.mcpServers, neu: { command: 'y' } } }), d2 = await holder(g, 300, with2), t = await disconnectClaude('cursor', q, (await claudeStatus(q, want)).cursor.entry); await d2.done
    ok(t.ok && !!json(g).mcpServers.neu && !json(g).mcpServers.boardlab, 'ebenso beim Trennen')
    // Mitten im Schreiben: Das andere Programm lässt eine unfertige Datei stehen und vollendet sie
    const h = profile(), k = put(join(h.home, '.cursor', 'mcp.json'), OLD), d3 = await holder(k, 300, '{ "mcpServers": {"x": '); const go = connectClaude('cursor', h, want, ''); await d3.done; await sleep(150); writeFileSync(k, NEW); const u = await go
    ok(u.ok && !!json(k).mcpServers.neu && !!json(k).mcpServers.boardlab, 'halb geschriebene Datei: gewartet, bis sie wieder ganz ist')
  } else console.log('  –  Datei offen halten: nur unter Windows, übersprungen')
  {
    // hört nie auf: klare Meldung statt überschreiben. Es fängt erst an, wenn BoardLab schon bei der Datei ist (Sperrdatei liegt da)
    const p = profile(), f = put(join(p.home, '.cursor', 'mcp.json'), OLD); let on = true, k = 0
    const c = (async () => { while (on) { if (existsSync(f + '.boardlab-sperre')) try { writeFileSync(f, JSON.stringify({ mcpServers: { x: { command: 'a' } }, stand: ++k })) } catch { /* gerade gelesen */ } await new Promise(r => setImmediate(r)) } })()
    const r = await connectClaude('cursor', p, want, ''); on = false; await c
    ok(!r.ok && /ändert die Datei gerade immer wieder/.test(r.text) && !saved(p).length && !left(p).length && json(f).stand === k, 'ein Programm schreibt ununterbrochen: klare Meldung, nichts überschrieben, keine Reste')
  }
  console.log('Rechte')
  ok(modeFor({ mode: 0o100600 }, undefined, 'linux') === 0o600 && modeFor({ mode: 0o100640 }, 0o600, 'darwin') === 0o640 && modeFor(null, 0o600, 'linux') === 0o600 && modeFor(null, undefined, 'linux') === undefined && modeFor({ mode: 0o100444 }, 0o600, 'win32') === undefined, 'eine nur für den Besitzer lesbare Datei bleibt es, eine neue wird es')
  if (!WIN) { const f = put(join(root, 'geheim.json'), 'a'); chmodSync(f, 0o600); await writeAtomic(f, 'b'); const g = join(root, 'neu.json'); await writeAtomic(g, 'b', undefined, 0o600); ok((statSync(f).mode & 0o777) === 0o600 && (statSync(g).mode & 0o777) === 0o600, 'auch wirklich auf der Platte') } else console.log('  –  Rechte auf der Platte: nur unter Linux und macOS, hier nicht geprüft')
  console.log('Schreibgeschützt')
  {
    const p = profile(), f = put(join(p.home, '.cursor', 'mcp.json'), OLD); chmodSync(f, 0o444)
    const a = await connectClaude('cursor', p, want, ''), b = await connectClaude('cursor', p, want, ''); chmodSync(f, 0o644)
    ok(!a.ok && !b.ok && /schreibgeschützt/.test(a.text) && read(f) === OLD && !saved(p).length && !left(p).length, 'gesagt, nichts geändert, keine Sicherung bleibt liegen: ' + a.text)
    ok((await connectClaude('cursor', p, want, '')).ok && saved(p).length === 1, 'ohne Schreibschutz geht es, mit einer Sicherung')
  }
} finally { rmSync(root, { recursive: true, force: true }) }
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
