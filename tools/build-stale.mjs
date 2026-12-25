// Ist der Build (out/) älter als die Quellen? Rückgabe 1 = neu bauen, 0 = aktuell.  node tools/build-stale.mjs
// Genutzt von „BoardLab starten.bat": Ohne diese Prüfung startete die App nach Änderungen an den Quellen mit altem Stand.
import { readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outs = ['out/main/index.js', 'out/main/liveWorker.js', 'out/preload/index.cjs', 'out/renderer/index.html'].map(p => join(root, p))
const missing = outs.find(p => !existsSync(p))
if (missing) { console.log('Der Build ist unvollständig (' + missing.slice(root.length + 1) + ' fehlt) – BoardLab wird neu gebaut ...'); process.exit(1) }
// der älteste Teil des Builds zählt
const built = Math.min(...outs.map(p => statSync(p).mtimeMs))
let newest = 0, which = ''
const walk = dir => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'grundbibliothek') walk(p) }
    else { const t = statSync(p).mtimeMs; if (t > newest) { newest = t; which = p } }
  }
}
for (const d of ['src', 'resources/wissen']) if (existsSync(join(root, d))) walk(join(root, d))
for (const f of ['package.json', 'electron.vite.config.ts']) if (existsSync(join(root, f))) { const t = statSync(join(root, f)).mtimeMs; if (t > newest) { newest = t; which = f } }
if (newest > built + 2000) { console.log('Quellen sind neuer als der Build (' + which.replace(root, '').replace(/^[\/]/, '') + ') – BoardLab wird neu gebaut ...'); process.exit(1) }
process.exit(0)
