// Nachgestellter GitHub-Server für Probeläufe der Update-Funktion (kein echtes GitHub, kein Schlüssel nötig):
//   node tools/update-feed.mjs [--port 9450] [--version 0.2.0] [--file Setup.exe] [--slow 15] [--notes text.md]
// Danach BoardLab starten mit
//   BOARDLAB_UPDATE_API=http://127.0.0.1:9450  BOARDLAB_UPDATE_CURRENT=0.1.0  (BOARDLAB_UPDATE_DRYRUN=1)
// Die API (Port) leitet Datei-Abrufe wie GitHub auf einen getrennten Dateispeicher (Port+1) um. Der Speicher lehnt
// Abrufe mit Schlüssel ab (wie früher S3) und kann Teilabrufe. --slow bremst je 64-KB-Block (ms), um den Fortschritt zu sehen.
// Ohne --file wird ein Installer-Ersatz aus Zufallsdaten erzeugt (nur für Probeläufe ohne Installation).
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d }
const PORT = Number(arg('port', 9450)), VERSION = arg('version', '0.2.0'), SLOW = Number(arg('slow', 0))
const REPO = arg('repo', 'aknodebugs/BoardLab')
let file = arg('file')
if (!file) { file = join(mkdtempSync(join(tmpdir(), 'boardlab-feed-')), `BoardLab-Setup-${VERSION}.exe`); writeFileSync(file, randomBytes(Number(arg('size', 24 * 1048576)))) }
const data = readFileSync(file)
const NAME = `BoardLab-Setup-${VERSION}.exe`
const sha512 = createHash('sha512').update(data).digest('hex'), sha256 = createHash('sha256').update(data).digest('hex')
const manifest = JSON.stringify({ version: VERSION, file: NAME, size: data.length, sha512 })
const notes = arg('notes') ? readFileSync(arg('notes'), 'utf8') : `## Neu\n- Update-Funktion: BoardLab sucht beim Start nach neuen Versionen\n- Fortschrittsanzeige mit den laufenden Schritten\n\n## Behoben\n- **Sicherung** bleibt beim Update erhalten`
const now = new Date().toISOString()

const api = createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  console.log(`API  ${req.method} ${u.pathname}  ${req.headers.authorization ? '[mit Schlüssel]' : ''}`)
  if (u.pathname === `/repos/${REPO}/releases`) {
    const base = `http://127.0.0.1:${PORT}/repos/${REPO}/releases/assets/`
    const asset = (id, name, size, digest) => ({ id, name, size, state: 'uploaded', digest, url: base + id, browser_download_url: `https://github.com/${REPO}/releases/download/v${VERSION}/${name}` })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify([
      { tag_name: 'v' + VERSION, name: `BoardLab ${VERSION}`, body: notes, draft: false, prerelease: false, published_at: now, html_url: `https://github.com/${REPO}/releases/tag/v${VERSION}`, assets: [asset(1, NAME, data.length, 'sha256:' + sha256), asset(2, 'boardlab-update.json', manifest.length, null)] },
      { tag_name: 'v0.1.5', name: 'BoardLab 0.1.5', body: '- Kleinere Korrekturen (Zwischenversion ohne Installer)', draft: false, prerelease: false, published_at: now, html_url: '', assets: [] },
      { tag_name: 'v9.9.9', name: 'Entwurf', body: 'darf nie erscheinen', draft: true, prerelease: false, published_at: null, html_url: '', assets: [] }
    ]))
  }
  const m = new RegExp(`^/repos/${REPO}/releases/assets/(\\d+)$`).exec(u.pathname)
  if (m && req.headers.accept === 'application/octet-stream') { res.writeHead(302, { Location: `http://127.0.0.1:${PORT + 1}/blob/${m[1]}?sig=geheim` }); return res.end() }
  res.writeHead(404); res.end('{"message":"Not Found"}')
})
const store = createServer((req, res) => {
  const id = /\/blob\/(\d+)/.exec(req.url)?.[1]
  console.log(`DATEI ${id}  ${req.headers.range ?? ''}  ${req.headers.authorization ? 'MIT SCHLÜSSEL – abgelehnt' : ''}`)
  if (req.headers.authorization) { res.writeHead(400); return res.end('Only one auth mechanism allowed') }
  if (id === '2') { res.writeHead(200, { 'Content-Length': manifest.length }); return res.end(manifest) }
  if (id !== '1') { res.writeHead(404); return res.end() }
  const r = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
  let pos = r ? Number(r[1]) : 0
  const stop = r?.[2] ? Math.min(data.length, Number(r[2]) + 1) : data.length // hinter dem letzten Byte
  if (r && pos >= stop) { res.writeHead(416, { 'Content-Range': `bytes */${data.length}` }); return res.end() }
  res.writeHead(r ? 206 : 200, { 'Content-Length': stop - pos, ...(r ? { 'Content-Range': `bytes ${pos}-${stop - 1}/${data.length}` } : {}) })
  const pump = () => {
    while (pos < stop) {
      const end = Math.min(stop, pos + 65536)
      const more = res.write(data.subarray(pos, end)); pos = end
      const next = SLOW && pos < stop ? () => setTimeout(pump, SLOW) : pump
      if (!more) { res.once('drain', next); return }
      if (SLOW && pos < stop) { next(); return }
    }
    res.end()
  }
  res.on('close', () => { pos = stop })
  pump()
})
api.listen(PORT, '127.0.0.1', () => store.listen(PORT + 1, '127.0.0.1', () =>
  console.log(`Update-Server bereit: http://127.0.0.1:${PORT}  (${REPO} v${VERSION}, ${basename(file)}, ${(data.length / 1048576).toFixed(1)} MB${SLOW ? `, gebremst ${SLOW} ms/64 KB` : ''})`)))
