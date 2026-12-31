// Live zusehen: Leitung zwischen MCP-Server und Fenster (src/net/liveView.ts), dann der echte Server als eigener Prozess.
//   npx tsx tests/liveView.ts
import './fixtures/heim'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadProject } from '../src/core/edit/project'
import { liveFile, liveFiles, LiveSender, startLiveReceiver, type LiveFrame } from '../src/net/liveView'
import { stepFor } from '../src/renderer/src/claudeViewRules'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(15) } return f() }
const dir = mkdtempSync(join(tmpdir(), 'boardlab-live-')), file = join(dir, 'BoardLab', 'live.json')

console.log('Ort der Anmeldung')
ok(liveFile({ BOARDLAB_LIVE_FILE: 'aus' }) === '' && liveFile({ BOARDLAB_LIVE_FILE: '' }) === '' && liveFile({ BOARDLAB_LIVE_FILE: file }) === file && /[\\/]\.boardlab[\\/]live[\\/]live\.json$/.test(liveFile({ USERPROFILE: dir })), 'Standard in %USERPROFILE%\\.boardlab (nicht AppData, das Windows für Store-Programme umleitet), abschaltbar')

console.log('Leitung')
const seen: [number, string][] = []
let rx = await startLiveReceiver(file, (id, what) => seen.push([id, what]))
let online = 0
const tx = new LiveSender(file, on => { online += on ? 1 : -1 }); tx.who = 'claude-ai'
tx.board({ doc: 1, name: 'zu früh', parts: 0, text: '' }); tx.tell({ tool: 'route_all', running: true })
ok(online === 0 && !rx.list().length, 'ohne Verbindung geht nichts hinaus und nichts schief')
tx.look()
ok(await until(() => online === 1 && rx.list()[0]?.tool === 'route_all'), 'verbunden, der laufende Schritt kommt nach')
const big = 'ä'.repeat(3_000_000)
for (let i = 1; i <= 20; i++) tx.board({ doc: 1, name: 'Stand ' + i, parts: i, text: big + i })
ok(await until(() => rx.list()[0]?.name === 'Stand 20', 15000), `große Stände: der letzte kommt an, ${seen.filter(s => s[1] === 'board').length} von 20 übertragen`)
ok(seen.filter(s => s[1] === 'board').length < 20 && rx.frame(rx.list()[0].id)?.text === big + '20', 'überholte Stände entfallen, der Inhalt ist unversehrt')

const { pipe, key } = JSON.parse(readFileSync(liveFiles(file)[0], 'utf8')) as { pipe: string; key: string }
const raw = async (first: string) => { const s = connect(pipe); let closed = false; s.on('error', () => undefined).on('close', () => { closed = true }); s.write(first + '\n'); await until(() => closed, 1500); s.destroy(); return closed }
ok(await raw(JSON.stringify({ t: 'hello', key: key.replace(/./g, '0'), who: 'fremd' })), 'falscher Schlüssel: getrennt')
ok(await raw(JSON.stringify({ t: 'board', text: '{}' })) && await raw('kein json') && await raw('null') && await raw('x'.repeat(9000)), 'ohne Anmeldung, kaputte und überlange Zeilen: getrennt')
ok(rx.list().length === 1, 'nur die echte Sitzung steht in der Liste')
void tx.close(); ok(await until(() => !rx.list().length && seen.at(-1)![1] === 'gone' && online === 0), 'Ende wird gemeldet')

// Zwei Fenster: beide sehen zu, und schließt eines, sieht das andere weiter
const other = await startLiveReceiver(file, () => undefined, { look: 100 })
online = 0
const both = new LiveSender(file, on => { online += on ? 1 : 0 }); both.sid = 'gleiche-sitzung'; both.look()
ok(liveFiles(file).length === 2 && await until(() => online === 2 && rx.list().length === 1 && other.list().length === 1), 'zwei Fenster: der Server verbindet sich mit beiden')
rx.close(); both.board({ doc: 1, name: 'weiter', parts: 1, text: '{}' })
ok(liveFiles(file).length === 1 && await until(() => other.list()[0]?.name === 'weiter'), 'eines geschlossen: das andere bekommt weiter jeden Stand')
rmSync(liveFiles(file)[0]); ok(await until(() => liveFiles(file).length === 1, 2000), 'verlorene Anmeldung wird erneuert')
writeFileSync(join(dir, 'BoardLab', `live-${'0'.repeat(24)}.json`), JSON.stringify({ pipe, key, pid: 0x7ffffff0 })); const third = await startLiveReceiver(file, () => undefined); ok(liveFiles(file).length === 2, 'Anmeldung eines abgestürzten Fensters ist weg'); third.close()
await both.close(); ok(await until(() => !other.list().length), 'Abschied: Sitzung verschwindet sofort')
other.close(); ok(!liveFiles(file).length, 'letztes Fenster räumt auf')
const evil = join(dir, 'boese.json'), fake = join(dir, `boese-${'a'.repeat(24)}.json`)
for (const p of ['\\\\rechner\\pipe\\boardlab-' + 'a'.repeat(24), '/etc/passwd', 'evil.example:80', 5]) { writeFileSync(fake, JSON.stringify({ pipe: p, key: 'x' })); const l = new LiveSender(evil, () => { failed++ }); l.look(); ok(!l.tries, 'keine Verbindung zu ' + p) }
writeFileSync(fake, 'kaputt'); new LiveSender(evil, () => { failed++ }).look()
writeFileSync(fake, JSON.stringify({ pipe, key })); const stale = new LiveSender(evil, () => { failed++ }); stale.look(); await wait(200); stale.look()
ok(true, 'fremde Adressen, kaputte und veraltete Anmeldung: still übergangen')
if (process.platform === 'win32') { // Am anderen Ende antwortet etwas anderes als BoardLab: kein Stand geht hinaus
  const p = '\\\\.\\pipe\\boardlab-' + 'b'.repeat(24), got: string[] = []; let hello = 0
  const odd = createServer(s => { s.on('error', () => undefined); s.on('data', d => { got.push(String(d)); if (!hello++) s.write('nein\n') }) }); await new Promise<void>(r => odd.listen(p, () => r()))
  writeFileSync(fake, JSON.stringify({ pipe: p, key: 'x' })); let on = 0; const l = new LiveSender(evil, () => { on++ }); l.look(); await until(() => hello > 0 && !l.tries)
  l.board({ doc: 1, name: 'geheim', parts: 1, text: '{}' }); await wait(50)
  ok(on === 0 && !l.tries && !l.watched && got.length === 1 && !got[0].includes('geheim'), 'falsche Antwort auf die Anmeldung: getrennt, nichts verschickt'); odd.close()
}

console.log('Schritt zum Werkzeug')
const parts = { footprints: [1] }, none = { footprints: [] }
ok(stepFor('schematic_connect', parts) === 'schematic' && stepFor('route_all', parts) === 'view' && stepFor('new_project', none) === 'schematic' && stepFor('enclosure', parts) === 'case' && stepFor('calc_trace', parts) === '' && stepFor('schematic_netlist', parts) === '', 'Schaltplan, Ansicht, sonst unverändert')

console.log('Echter MCP-Server')
const frames: LiveFrame[] = [], steps = new Set<string>()
rx = await startLiveReceiver(file, (id, what) => { if (what === 'board') frames.push(rx.frame(id)!); if (what === 'state') { const m = rx.list().find(x => x.id === id); if (m?.step) steps.add(m.step) } })
const p = spawn(process.execPath, ['--import', 'tsx', resolve('src/mcp/server.ts'), dir], { env: { ...process.env, BOARDLAB_LIVE_FILE: file, BOARDLAB_PROGRAMM: 'desktop', BOARDLAB_LIB: resolve('resources/grundbibliothek') }, windowsHide: true })
let buf = '', err = '', n = 0
const open = new Map<number, (m: { result?: { isError?: boolean; content?: { text?: string }[] } }) => void>()
p.stderr.on('data', d => { err += d })
p.stdout.setEncoding('utf8').on('data', (d: string) => { buf += d; for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); open.get(m.id)?.(m); open.delete(m.id) } })
const ask = (method: string, params: object) => new Promise<{ result?: { isError?: boolean; content?: { text?: string }[] } }>((res, rej) => { const id = ++n; open.set(id, res); setTimeout(() => rej(new Error(method + ' ohne Antwort: ' + err.slice(-500))), 100_000).unref(); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n') })
const tool = async (name: string, args: object = {}) => { const r = await ask('tools/call', { name, arguments: args }); if (r.result?.isError) throw new Error(name + ': ' + r.result.content?.[0]?.text); return r }
try {
  await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } })
  p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  ok(await until(() => rx.list()[0]?.who === 'claude-ai') && rx.list()[0].via === 'desktop', 'meldet sich mit Namen und dem Eintrag an, aus dem es gestartet ist')
  ok(!frames.length, 'ohne Projekt kein Stand')
  await tool('new_project', { name: 'Live', width: 50, height: 40 }); await until(() => frames.length > 0)
  ok(frames.at(-1)?.name === 'Live' && frames.at(-1)?.parts === 0, 'neues Projekt erscheint')
  const doc0 = frames.at(-1)!.doc, before = frames.length
  await tool('calc_trace', { current: 2 }); await wait(150)
  ok(frames.length === before, 'Rechnen allein schickt keinen neuen Stand')
  // freigegeben wird nur, was vorher als Liste ausgegeben wurde
  await tool('plan_design', { text: 'ESP32-S3 mit USB-C und einer Status-LED' })
  await tool('build_design', { text: 'ESP32-S3 mit USB-C und einer Status-LED', approval: 'confirmed' })
  await until(() => !rx.list()[0].running)
  const last = loadProject(frames.at(-1)!.text)
  ok(frames.at(-1)!.doc > doc0 && last.footprints.length > 10 && last.tracks.length > 20, `gebauter Entwurf kommt vollständig an (${last.footprints.length} Bauteile, ${last.tracks.length} Bahnen)`)
  ok(frames.length - before >= 2, `Zwischenstände während des Bauens: ${frames.length - before} Stände`)
  ok([...steps].some(s => /Durchgang/.test(s)), 'Schritt beim Verlegen wird gemeldet')
  ok(rx.list()[0].saved === '', 'noch nicht gespeichert')
  await tool('save_project', { path: join(dir, 'live.boardlab') }); await until(() => !!rx.list()[0].saved)
  ok(/live\.boardlab$/.test(rx.list()[0].saved), 'gespeicherte Datei wird genannt')
  await tool('set_board_size', { width: 70, height: 60 }); ok(await until(() => rx.list()[0].saved === ''), 'nach einer Änderung gilt sie nicht mehr als gespeichert')
  // Fenster geht zu und wieder auf, ohne dass Claude etwas tut
  rx.close(); frames.length = 0
  rx = await startLiveReceiver(file, (id, what) => { if (what === 'board') frames.push(rx.frame(id)!) })
  ok(await until(() => frames.length > 0, 8000) && loadProject(frames[0].text).footprints.length > 10, 'später geöffnetes Fenster bekommt den Stand sofort')
} catch (e) { ok(false, (e as Error).message) }
const gone = new Promise(r => p.on('exit', r)); p.stdin.end(); await gone
ok(await until(() => !rx.list().length), 'Server beendet: Sitzung verschwindet')
rx.close(); rmSync(dir, { recursive: true, force: true })
console.log(failed ? `\n${failed} Fehler` : '\nLive-Ansicht: alles in Ordnung')
process.exit(failed ? 1 : 0)
