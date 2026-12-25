// Liefert die gebaute Oberfläche samt Bibliothek für die Hilfebilder aus (gestartet von tools/help-shots.cjs). Gebaut statt
// über den Entwicklungsserver: Der lädt die Seite neu, sobald jemand eine Datei speichert – mitten in der Aufnahme.
//   npx tsx tools/help-shots-server.ts <Ordner der Oberfläche> <Datenordner> <Port>
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { libraryRoutes } from '../libPlugin'

const [web, data, port] = process.argv.slice(2)
// eigene, leere Einstellungsdatei: Die Einstellungen dieses Rechners gehören nicht ins Bild
// libPlugin.ts sucht die Bibliothek neben seinem Ordner und erwartet dafür das __dirname, das ihm sonst vite gibt
Object.assign(globalThis, { __dirname: join(import.meta.dirname, '..') })
const routes = libraryRoutes({ settingsFile: join(data, 'einstellungen.json') })
const TYPE: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm', '.woff2': 'font/woff2' }
createServer((req, res) => {
  const url = (req.url ?? '/').split('?')[0]
  for (const [k, h] of [['/ext', routes.ext], ['/lib', routes.lib]] as const) if (url.startsWith(k + '/')) { req.url = req.url!.slice(k.length); h(req as never, res, () => { res.statusCode = 404; res.end() }); return }
  const [root, rel] = url.startsWith('/daten/') ? [data, url.slice(6)] : [web, url === '/' ? '/index.html' : url], f = normalize(join(root, decodeURIComponent(rel)))
  if (!f.startsWith(normalize(root) + sep) || !existsSync(f) || !statSync(f).isFile()) { res.statusCode = 404; res.end(); return }
  res.setHeader('Content-Type', TYPE[extname(f)] ?? 'application/octet-stream')
  createReadStream(f).pipe(res)
}).listen(+port, '127.0.0.1', () => console.log('bereit'))
