// Download des Ollama-Installers: Fortsetzen nach Verbindungsabbruch (Range), Größenprüfung, klare Fehler.
//   npx tsx tests/ollamaDownload.ts
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { download, findOllama, installOllama, MANUAL_HINT, OLLAMA, OLLAMA_TEAM, pullModel, subjectField, totalSize, type Sys } from '../src/assistant/ollamaSetup'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const own = Buffer.alloc(3_000_000); for (let i = 0; i < own.length; i++) own[i] = (i * 31 + 7) & 0xff
const data = own
/** mode: 'drop' bricht die erste Antwort nach 1 MB ab, 'norange' ignoriert Range, 'missing' antwortet 404, 'short' bricht jede Verbindung sofort ab, 'hang' bleibt bei der ersten Antwort nach 1 MB stehen */
function serve(mode: 'drop' | 'norange' | 'missing' | 'short' | 'hang' | 'ok', etag = '', data = own) {
  let calls = 0
  const ranges: string[] = []
  const srv = createServer((req, res) => {
    calls++
    if (mode === 'missing') { res.writeHead(404); res.end(); return }
    const range = mode === 'norange' ? undefined : req.headers.range
    ranges.push(String(req.headers.range ?? ''))
    const start = range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0
    if (start >= data.length) { res.writeHead(416, { 'Content-Range': `bytes */${data.length}` }).end(); return }
    const body = data.subarray(start)
    res.writeHead(range ? 206 : 200, { ...(etag ? { ETag: etag } : {}), 'Content-Length': String(body.length), ...(range ? { 'Content-Range': `bytes ${start}-${data.length - 1}/${data.length}` } : {}) })
    if (mode === 'short') { res.destroy(); return }
    if (mode === 'hang' && calls === 1) { res.write(body.subarray(0, 1_000_000)); return }
    if (mode === 'drop' && calls === 1) { res.write(body.subarray(0, 1_000_000), () => res.destroy()); return }
    res.end(body)
  })
  return new Promise<{ url: string; close: () => void; calls: () => number; ranges: string[] }>(r => srv.listen(0, '127.0.0.1', () => {
    const port = (srv.address() as { port: number }).port
    r({ url: `http://127.0.0.1:${port}/OllamaSetup.exe`, close: () => { srv.close(); srv.closeAllConnections() }, calls: () => calls, ranges })
  }))
}

const dir = mkdtempSync(join(tmpdir(), 'ollama-dl-'))
const file = join(dir, 'OllamaSetup.exe')
const texts: string[] = []
const emit = (p: { text: string }) => { texts.push(p.text) }

console.log('Fortsetzen nach Abbruch')
let s = await serve('drop')
await download(s.url, file, emit, new AbortController().signal, fetch, 10)
ok(readFileSync(file).equals(data), 'Datei vollständig und unverändert nach Abbruch bei 1 MB')
ok(s.calls() === 2 && /^bytes=\d+-$/.test(s.ranges[1]) && Number(/\d+/.exec(s.ranges[1])![0]) > 0, `zweite Anfrage setzt fort (${s.ranges[1]})`)
ok(texts.some(t => /fortgesetzt/.test(t)), 'Fortschritt meldet das Fortsetzen')
s.close()

console.log('Server ohne Range')
s = await serve('norange')
await download(s.url, file, emit, new AbortController().signal, fetch, 10)
ok(readFileSync(file).equals(data), 'ohne Range-Unterstützung: Datei vollständig')
s.close()

console.log('Fehler')
s = await serve('missing')
let msg = ''
try { await download(s.url, file, emit, new AbortController().signal, fetch, 10) } catch (e) { msg = (e as Error).message }
ok(/404/.test(msg) && s.calls() === 1, '404 bricht sofort ab, ohne Wiederholung')
s.close()
s = await serve('short')
msg = ''
try { await download(s.url, file, emit, new AbortController().signal, fetch, 1) } catch (e) { msg = (e as Error).message }
ok(/abgebrochen/.test(msg) && s.calls() === 6, `bleibt die Verbindung schlecht: nach 6 Versuchen klare Meldung (${s.calls()} Anfragen)`)
s.close()

console.log('Fortsetzen nach „Abbrechen"')
const part = file + '.part'
/** Download anfangen und bei 1 MB abbrechen; url des zweiten Servers kommt in den Merkzettel */
async function begin(etag: string) {
  const a = await serve('hang', etag), ctl = new AbortController()
  const p = download(a.url, file, emit, ctl.signal, fetch, 1).then(() => 'fertig', () => 'abgebrochen')
  for (let i = 0; i < 200 && !(existsSync(part) && readFileSync(part).length >= 1_000_000); i++) await new Promise(r => setTimeout(r, 20))
  ctl.abort()
  const how = await p
  a.close()
  return { how, memo: JSON.parse(readFileSync(part + '.json', 'utf8')) as { url: string; tag: string; total: number } }
}
/** zweiter Anlauf an einem neuen Server unter derselben Adresse (Port steht im Merkzettel) */
const again = async (memo: { url: string }, etag: string, body = own) => { const b = await serve('ok', etag, body); writeFileSync(part + '.json', JSON.stringify({ ...memo, url: b.url })); await download(b.url, file, emit, new AbortController().signal, fetch, 1); b.close(); return b }
let st = await begin('"v1"')
ok(st.how === 'abgebrochen' && readFileSync(part).length === 1_000_000 && !existsSync(file) && st.memo.tag === '"v1"', '„Abbrechen" behält die Teildatei; der Installer liegt noch nicht unter seinem Namen da')
s = await again(st.memo, '"v1"')
ok(s.calls() === 1 && s.ranges[0] === 'bytes=1000000-' && readFileSync(file).equals(own) && !existsSync(part) && !existsSync(part + '.json'), 'nächster Anlauf setzt dort fort')
st = await begin('"v1"')
const neu = Buffer.from(own).reverse()
s = await again(st.memo, '"v2"', neu)
ok(s.calls() === 2 && s.ranges[1] === '' && readFileSync(file).equals(neu), 'andere Version auf dem Server: von vorn statt gemischt')
st = await begin('"v1"')
s = await again(st.memo, '"v1"', own.subarray(0, 500_000))
ok(readFileSync(file).length === 500_000 && s.calls() === 2, 'Server meldet 416 (Datei ist kürzer): von vorn, kein Abbruch')
st = await begin('"v1"'); writeFileSync(part, own)
s = await again(st.memo, '"v1"')
ok(s.calls() === 0 && readFileSync(file).equals(own), 'Teildatei ist schon vollständig: keine neue Anfrage')
rmSync(file, { force: true })

console.log('Installation: nur mit der Signatur von Ollama')
const REAL = 'CN=Ollama Inc., O=Ollama Inc., L=Toronto, S=Ontario, C=CA, SERIALNUMBER=2713355'
ok(subjectField(REAL, 'O') === 'Ollama Inc.' && subjectField('CN="Ollama, Inc.", C=CA', 'CN') === 'Ollama, Inc.' && subjectField('CN="x, O=Ollama Inc.", C=DE', 'O') === '', 'Zertifikatsname wird feldweise gelesen')
type Ran = { cmd: string; args: string[] }
function system(platform: string, answer: (r: Ran, sys: Sys) => { code: number; out: string }) {
  const root = mkdtempSync(join(dir, 'sys-')), ran: Ran[] = []
  mkdirSync(join(root, 'home')); mkdirSync(join(root, 'tmp'))
  const sys: Sys = { platform, home: join(root, 'home'), tmp: join(root, 'tmp'), f: (async () => new Response('Installer', { headers: { 'content-length': '9' } })) as typeof fetch, run: async (cmd, args) => { ran.push({ cmd, args }); return { timedOut: false, ...answer({ cmd, args }, sys) } } }
  return { sys, ran, left: () => readdirSync(sys.tmp).filter(n => n !== 'boardlab-ollama').concat(readdirSync(join(sys.tmp, 'boardlab-ollama'))) }
}
const install = async (x: { sys: Sys }, signal = new AbortController().signal) => { try { await installOllama(emit, signal, x.sys); return '' } catch (e) { return (e as Error).message } }
const setup = (r: Ran) => basename(r.cmd) === 'OllamaSetup.exe'
{
  const good = system('win32', r => setup(r) ? { code: 0, out: '' } : { code: 0, out: `Valid|${REAL}\r\n` })
  ok(await install(good) === '' && good.ran.length === 2 && setup(good.ran[1]) && dirname(good.ran[1].cmd) !== join(good.sys.tmp, 'boardlab-ollama') && good.ran[0].args.at(-1)!.includes(good.ran[1].cmd) && !good.left().length, 'Windows: geprüft und gestartet wird dieselbe Datei in einem frischen Ordner, danach aufgeräumt')
  const away = mkdtempSync(join(dir, 'fremd-')), led = system('win32', r => setup(r) ? { code: 0, out: '' } : { code: 0, out: `Valid|${REAL}` }); writeFileSync(join(away, 'OllamaSetup.exe.part'), 'gehört jemand anderem')
  symlinkSync(away, join(led.sys.tmp, 'boardlab-ollama'), 'junction')
  ok(await install(led) === '' && readdirSync(away).join() === 'OllamaSetup.exe.part' && readFileSync(join(away, 'OllamaSetup.exe.part'), 'utf8') === 'gehört jemand anderem', 'Download-Ordner ist eine Verknüpfung: Ihr Ziel bleibt unberührt')
  ok(/powershell\.exe$/i.test(good.ran[0].cmd) && (process.platform !== 'win32' || /^[A-Z]:\\/i.test(good.ran[0].cmd)), 'PowerShell mit vollem Pfad')
  const bad: string[] = []
  for (const out of ['Valid|CN=Ollama Helper, O=Fremde Firma, C=XX', 'Valid|CN="x, CN=Ollama Inc., O=Ollama Inc.", O=Fremde Firma', 'HashMismatch|' + REAL, 'NotSigned|', '']) { const x = system('win32', () => ({ code: 0, out })); const m = await install(x); if (x.ran.some(setup) || !/nicht von Ollama signiert/.test(m) || x.left().length) bad.push(out) }
  ok(!bad.length, 'Windows: fremde, verfälschte oder fehlende Signatur – Installer wird nicht gestartet, sondern gelöscht')
  const ctl = new AbortController(), late = system('win32', () => { ctl.abort(); return { code: 0, out: 'Valid|' + REAL } })
  ok(await install(late, ctl.signal) !== '' && !late.ran.some(setup), '„Abbrechen" während der Prüfung: es wird nichts installiert')
}
{
  /** ditto und codesign nachgebildet; code 0 bei codesign heißt: gültig nach der mitgegebenen Bedingung */
  const mac = (o: { verify?: number; team?: string; unzip?: number }) => system('darwin', ({ cmd, args }, sys) => {
    if (/ditto$/.test(cmd) && args[0] === '-xk') { if (existsSync(join(sys.home, 'Applications', 'Ollama.app', 'neu'))) throw new Error('zu früh'); mkdirSync(join(args[2], 'Ollama.app')); writeFileSync(join(args[2], 'Ollama.app', 'neu'), 'x'); return { code: o.unzip ?? 0, out: '' } }
    if (/ditto$/.test(cmd)) { cpSync(args[0], args[1], { recursive: true }); return { code: 0, out: '' } }
    return args[0] === '--verify' ? { code: o.verify ?? 0, out: '' } : { code: 0, out: `Identifier=x\nTeamIdentifier=${o.team ?? OLLAMA_TEAM}\n` }
  })
  const apps = (x: { sys: Sys }) => existsSync(join(x.sys.home, 'Applications')) ? readdirSync(join(x.sys.home, 'Applications')) : []
  const good = mac({})
  mkdirSync(join(good.sys.home, 'Applications', 'Ollama.app'), { recursive: true }); writeFileSync(join(good.sys.home, 'Applications', 'Ollama.app', 'alt'), 'x')
  ok(await install(good) === '' && apps(good).join() === 'Ollama.app' && readdirSync(join(good.sys.home, 'Applications', 'Ollama.app')).join() === 'neu' && !good.left().length, 'macOS: geprüfte App ersetzt die alte vollständig')
  ok(good.ran.some(r => r.args.some(a => a.startsWith('-R=') && a.includes(`certificate leaf[subject.OU] = "${OLLAMA_TEAM}"`))), 'macOS: codesign prüft auf das Team von Ollama')
  const no = [mac({ verify: 1 }), mac({ team: 'ABCDE12345' }), mac({ unzip: 1 })], msgs: string[] = []
  for (const x of no) msgs.push(await install(x))
  ok(no.every(x => !apps(x).length && !x.left().length) && msgs.every(m => /signiert|entpacken/.test(m)), 'macOS: fremdes Team, ungültige Signatur oder kaputtes Archiv – „Programme" bleibt unberührt')
}

console.log('Modell laden')
{
  const stream = (chunks: string[]) => (async () => new Response(new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close() } }))) as typeof fetch
  const pull = async (chunks: string[]) => { try { await pullModel('m', emit, new AbortController().signal, OLLAMA, stream(chunks)); return '' } catch (e) { return (e as Error).message } }
  ok(await pull(['{"status":"pulling"}\n<html>502</html>\n\n{"dig', 'est":"a","total":10,"completed":5}\nnull\n{"status":"success"}']) === '', 'Zeilen ohne JSON werden übergangen, die letzte Zeile zählt auch ohne Zeilenende')
  ok(/nicht abgeschlossen/.test(await pull(['{"status":"pulling"}\n'])) && await pull(['{"error":"kein Platz"}\n']) === 'kein Platz', 'vorzeitiges Ende und Fehler von Ollama werden gemeldet')
  const only = (base: string) => (async (u: string | URL | Request) => { if (!String(u).startsWith(base)) throw new TypeError('fetch failed'); return new Response('{"version":"0.12.0"}') }) as typeof fetch
  ok((await findOllama('http://127.0.0.1:11500', only('http://127.0.0.1:11500')))?.base === 'http://127.0.0.1:11500' && await findOllama('http://192.168.1.5:11434', only('http://192.168.1.5')) === null && (await findOllama('http://127.0.0.1:11500', only('http://127.0.0.1')))?.base === OLLAMA, 'eigene Adresse aus den Einstellungen gilt, wenn sie auf diesen Rechner zeigt; sonst der übliche Port')
}

console.log('Verknüpfung statt Teildatei')
{
  const s = await serve('ok'), away = join(dir, 'fremd'), file = join(dir, 'verknuepft.bin'); mkdirSync(away); writeFileSync(join(away, 'x'), 'bleibt')
  symlinkSync(away, file + '.part', 'junction'); writeFileSync(file + '.part.json', JSON.stringify({ url: s.url, tag: '', total: own.length }))
  await download(s.url, file, () => undefined, new AbortController().signal, fetch, 5); s.close()
  ok(readFileSync(file).equals(own) && readdirSync(away).join() === 'x' && readFileSync(join(away, 'x'), 'utf8') === 'bleibt', 'wird entfernt, ihr Ziel bleibt unberührt')
}

console.log('Größe und Ausweg')
const h = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null })
ok(totalSize(206, h({ 'content-range': 'bytes 100-199/2000' }), 100) === 2000, 'Gesamtgröße aus Content-Range')
ok(totalSize(200, h({ 'content-length': '500' }), 0) === 500, 'Gesamtgröße aus Content-Length')
ok(/ollama\.com\/download/.test(MANUAL_HINT) && /erkennt/.test(MANUAL_HINT), 'Ausweg nennt ollama.com/download')

rmSync(dir, { recursive: true, force: true })
console.log(failed ? `\n${failed} Fehler` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
