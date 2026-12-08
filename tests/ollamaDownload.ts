// Download des Ollama-Installers: Fortsetzen nach Verbindungsabbruch (Range), Größenprüfung, klare Fehler.
//   npx tsx tests/ollamaDownload.ts
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { download, MANUAL_HINT, totalSize } from '../src/assistant/ollamaSetup'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const data = Buffer.alloc(3_000_000); for (let i = 0; i < data.length; i++) data[i] = (i * 31 + 7) & 0xff
/** mode: 'drop' bricht die erste Antwort nach 1 MB ab, 'norange' ignoriert Range, 'missing' antwortet 404, 'short' bricht jede Verbindung sofort ab */
function serve(mode: 'drop' | 'norange' | 'missing' | 'short') {
  let calls = 0
  const ranges: string[] = []
  const srv = createServer((req, res) => {
    calls++
    if (mode === 'missing') { res.writeHead(404); res.end(); return }
    const range = mode === 'norange' ? undefined : req.headers.range
    ranges.push(String(req.headers.range ?? ''))
    const start = range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0
    const body = data.subarray(start)
    res.writeHead(range ? 206 : 200, { 'Content-Length': String(body.length), ...(range ? { 'Content-Range': `bytes ${start}-${data.length - 1}/${data.length}` } : {}) })
    if (mode === 'short') { res.destroy(); return }
    if (mode === 'drop' && calls === 1) { res.write(body.subarray(0, 1_000_000), () => res.destroy()); return }
    res.end(body)
  })
  return new Promise<{ url: string; close: () => void; calls: () => number; ranges: string[] }>(r => srv.listen(0, '127.0.0.1', () => {
    const port = (srv.address() as { port: number }).port
    r({ url: `http://127.0.0.1:${port}/OllamaSetup.exe`, close: () => srv.close(), calls: () => calls, ranges })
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

console.log('Größe und Ausweg')
const h = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null })
ok(totalSize(206, h({ 'content-range': 'bytes 100-199/2000' }), 100) === 2000, 'Gesamtgröße aus Content-Range')
ok(totalSize(200, h({ 'content-length': '500' }), 0) === 500, 'Gesamtgröße aus Content-Length')
ok(/ollama\.com\/download/.test(MANUAL_HINT) && /erkennt/.test(MANUAL_HINT), 'Ausweg nennt ollama.com/download')

rmSync(dir, { recursive: true, force: true })
console.log(failed ? `\n${failed} Fehler` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
