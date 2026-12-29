// Probelauf des Assistenten in der gebauten Desktop-App (ohne Claude zu fragen):
// startet BoardLab, liest den Anmeldestand, lädt die Demo und ruft die Live-Werkzeuge so auf, wie Claude Code es tut.
//   npx electron-vite build && npx tsx tools/assistant-smoke.ts [bild.png]
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 9334, data = mkdtempSync(join(tmpdir(), 'boardlab-smoke-'))
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const app = spawn(join(root, 'node_modules/electron/dist/electron.exe'), ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`, '--no-sandbox'], { cwd: root, env, stdio: 'ignore' })
try {
  let ws!: WebSocket
  for (let i = 0; i < 40; i++) {
    await sleep(500)
    try {
      const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[]
      const p = pages.find(x => x.type === 'page'); if (!p) continue
      ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j }); break
    } catch { /* noch nicht bereit */ }
  }
  let id = 0
  const pending = new Map<number, (v: { result?: { result?: { value?: unknown }; exceptionDetails?: unknown; data?: string } }) => void>()
  ws.onmessage = e => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); pending.delete(m.id) }
  const cdp = (method: string, params: Record<string, unknown> = {}) => new Promise<{ result?: { result?: { value?: unknown }; exceptionDetails?: unknown; data?: string } }>(r => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) })
  const js = async <T>(expression: string) => { const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value as T }
  await sleep(2500)

  console.log('Anmeldestand')
  const st = await js<{ found: boolean; path?: string; loggedIn?: boolean; subscription?: boolean; method?: string }>('return await window.boardlab.chat.status()')
  console.log('  ' + JSON.stringify({ ...st, path: st.path ? '…' + st.path.slice(-40) : undefined }))
  ok(st.found === true, 'Claude Code gefunden')
  await js(`[...document.querySelectorAll('header button')].find(b => b.textContent === 'Demo-Platinen').click(); await new Promise(r => setTimeout(r, 300)); document.querySelector('.democard').click(); await new Promise(r => setTimeout(r, 2500)); return 1`)
  ok((await js<string>(`return document.querySelector('.boardname')?.textContent ?? ''`)).startsWith('Demo Motortreiber'), 'Demo geladen')

  console.log('Gespräch starten')
  await js(`return await window.boardlab.chat.send('Antworte nur mit OK.')`)
  await sleep(st.loggedIn ? 25000 : 7000)
  const chat = await js<string>(`return document.querySelector('.assist .amsgs')?.innerText ?? ''`)
  console.log('  Chatfenster: ' + chat.replace(/\s+/g, ' ').slice(0, 220))
  const connect = await js<boolean>(`const b = document.querySelector('.assist .asetup button.primary'), r = b?.getBoundingClientRect(), a = document.querySelector('.assist .asetup')?.getBoundingClientRect(); return !!r && !!a && /KI verbinden/.test(b.textContent) && r.top >= a.top && r.bottom <= a.bottom + 1`)
  ok(st.loggedIn ? chat.length > 0 : connect, st.loggedIn ? 'Antwort im Chatfenster' : 'ohne Claude Code: Knopf „KI verbinden" ganz zu sehen')

  console.log('Live-Werkzeuge (wie Claude Code sie aufruft)')
  const cfgFile = join(data, 'assistant', 'mcp.json')
  ok(existsSync(cfgFile), 'MCP-Konfiguration für Claude Code geschrieben')
  const cfg = JSON.parse(readFileSync(cfgFile, 'utf8')).mcpServers.boardlab as { url: string; headers: Record<string, string> }
  const client = new Client({ name: 'smoke', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: cfg.headers } }))
  const call = async (name: string, a: Record<string, unknown> = {}) => { const r = await client.callTool({ name, arguments: a }) as { isError?: boolean; content: { text: string }[] }; return { err: !!r.isError, text: r.content[0].text } }
  let r = await call('project_summary')
  ok(!r.err && JSON.parse(r.text).name === 'Demo Motortreiber', 'project_summary liest das in der App offene Projekt')
  r = await call('set_rules', { clearance: 0.21 })
  r = await call('get_rules')
  ok(/0\.21/.test(r.text), 'set_rules wirkt')
  r = await call('new_project', { name: 'Brückentest', width: 40, height: 30 })
  await sleep(1200)
  ok((await js<string>(`return document.querySelector('.boardname')?.textContent ?? ''`)).startsWith('Brückentest'), 'new_project erscheint sofort in der App')
  ok(await js<boolean>(`return document.querySelector('nav.rail .step.on')?.dataset.label === 'Schaltplan'`), 'App wechselt zum Schaltplan')
  r = await call('list_blocks')
  const blocks = r.err ? [] : JSON.parse(r.text) as { id: string }[]
  if (blocks.length) {
    r = await call('place_block', { id: blocks.find(b => /led/i.test(b.id))?.id ?? blocks[0].id })
    await sleep(800)
    ok(!r.err && await js<boolean>(`return /[1-9]\\d* Bauteil/.test(document.querySelector('nav.rail .step.on small')?.textContent ?? '')`), 'place_block: Bauteile stehen im Schaltplan (Zähler in der Leiste)' + (r.err ? ' – ' + r.text.slice(0, 120) : ''))
  } else console.log('  (Bibliothek nicht gefunden – Bausteine übersprungen: ' + r.text.slice(0, 100) + ')')
  r = await call('renumber_refs', { preview: true })
  ok(!r.err && typeof JSON.parse(r.text).parts === 'number', 'renumber_refs (Vorschau) antwortet')
  console.log('Automatische Sicherung')
  await sleep(5000)
  const dir = join(data, 'sicherung'), saved = join(dir, (existsSync(dir) ? readdirSync(dir) : []).find(f => /\.boardlab$/.test(f)) ?? 'fehlt')
  ok(existsSync(saved) && /"boardlab"/.test(readFileSync(saved, 'utf8').slice(0, 40)), 'ungespeicherter Stand liegt nach wenigen Sekunden als Sicherung im Benutzerordner')
  ok(await js<boolean>(`return !!document.querySelector('.boardname i.dirty')`), 'Punkt am Projektnamen zeigt ungespeicherte Änderungen')
  const bk = await js<{ name: string } | null>(`const b = await window.boardlab.backup.read(); return b && { name: b.name }`)
  ok(bk?.name === 'Brückentest', 'die Sicherung lässt sich lesen (Projekt „Brückentest")')
  // Strg+Z in der App holt die Schritte zurück
  for (let i = 0; i < 6; i++) { await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); await new Promise(r => setTimeout(r, 250)); return 1`) }
  ok((await js<string>(`return document.querySelector('.boardname')?.textContent ?? ''`)).startsWith('Demo Motortreiber'), 'Strg+Z in der App nimmt die Schritte des Assistenten zurück')
  r = await call('project_summary')
  ok(JSON.parse(r.text).name === 'Demo Motortreiber', 'der Assistent sieht danach wieder den Stand der App')
  await client.close()

  const out = process.argv[2]
  if (out) { await js(`document.querySelector('nav.rail .assist button[title^="Groß"]')?.click(); return 1`); await sleep(500); const shot = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(out, Buffer.from(shot.result!.data!, 'base64')); console.log('Bild: ' + out) }
} finally { app.kill() }
console.log(failed ? `\n${failed} Fehler` : '\nProbelauf: alles in Ordnung')
process.exit(failed ? 1 : 0)
