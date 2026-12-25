// Sicherheitsregel der Oberfläche (Content-Security-Policy in src/renderer/index.html):  npx tsx tests/csp.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild' // kommt mit Vite
import { devPolicy } from '../libPlugin'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : '  FEHL ') + m); if (!c) fails++ }
const root = fileURLToPath(new URL('..', import.meta.url)), html = readFileSync(join(root, 'src/renderer/index.html'), 'utf8')
const policy = (page: string) => Object.fromEntries((/Content-Security-Policy" content="([^"]+)"/.exec(page)?.[1] ?? '').split(';').map(d => { const [name, ...v] = d.trim().split(/\s+/); return [name, v] }))

const p = policy(html), dev = policy(devPolicy(html))
ok(p['default-src']?.join() === "'self'" && p['script-src']?.includes("'self'") && p['script-src'].includes("'wasm-unsafe-eval'"), 'nur eigene Skripte, WASM erlaubt')
ok(!p['script-src'].includes("'unsafe-inline'") && !/<script(?![^>]*\ssrc=)/.test(html), 'keine Skripte in der Seite selbst')
ok(p['connect-src']?.join() === "'self'" && p['object-src']?.join() === "'none'" && p['base-uri']?.join() === "'none'", 'Verbindungen nur zur eigenen Seite')
ok(![...Object.values(p)].flat().some(v => /^(\*|https?:|ws:)/.test(v)), 'keine Freigabe für fremde Rechner')
ok(dev['script-src'].includes("'unsafe-inline'") && dev['connect-src'].includes('ws:') && dev['style-src'].join() === p['style-src'].join(), 'Entwicklungsserver: Skripte in der Seite und WebSocket zusätzlich')

// Was im Fenster selbst läuft: alles, was main.tsx einbindet. Arbeiter (new Worker) laden ihr Skript einzeln und haben keine Regel –
// der STEP-Leser darf dort weiter Code erzeugen. Sketche der Firmware-Simulation werden nirgends mehr zu Code (tests/firmwareSafe.ts).
const graph = await build({
  entryPoints: [join(root, 'src/renderer/src/main.tsx')], bundle: true, write: false, metafile: true, format: 'esm', logLevel: 'error', absWorkingDir: root, jsx: 'automatic', alias: { '@core': join(root, 'src/core') },
  plugins: [{ name: 'rest', setup(b) { b.onResolve({ filter: /\?|\.(css|wasm|svg|png)$/ }, a => ({ path: a.path, external: true })) } }]
})
const own = Object.keys(graph.metafile.inputs).filter(f => f.startsWith('src/'))
const evals = own.filter(f => /\bnew Function\s*\(|(?<![\w.$])eval\s*\(/.test(readFileSync(join(root, f), 'utf8').replace(/^\s*\/\/.*$/gm, '')))
ok(own.length > 100 && own.includes('src/renderer/src/App.tsx') && !own.some(f => /Worker\.ts$/.test(f)), `${own.length} Quelldateien laufen im Fenster selbst, Arbeiter nicht mitgezählt`)
ok(!evals.length, evals.length ? `erzeugt Programmcode im Fenster, das sperrt die Sicherheitsregel: ${evals.join(', ')}` : 'im Fenster erzeugt nichts Programmcode')
ok(![...p['script-src'], ...dev['script-src']].includes("'unsafe-eval'"), "die Sicherheitsregel verbietet eval und new Function ('unsafe-eval' fehlt)")

console.log(fails ? `\n${fails} Fehler` : '\nAlle Prüfungen bestanden')
process.exit(fails ? 1 : 0)
