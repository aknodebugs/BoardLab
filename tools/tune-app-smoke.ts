// Einlernen in der gebauten Desktop-App – mit einem echten lokalen Modell (Ollama):
// Lokal wählen, „Dieses Modell einlernen …", starten, Fenster schließen (läuft weiter, Leiste im Chat),
// wieder öffnen, bis zum Ende warten, Ergebnis gespeichert und im Chat angezeigt.
//   npx electron-vite build && npx tsx tools/tune-app-smoke.ts [modell] [bildordner] [aufgaben-limit-in-min]
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const model = process.argv[2] ?? 'qwen3:14b', shots = process.argv[3], maxMin = Number(process.argv[4] ?? 40)
const PORT = 9336, data = mkdtempSync(join(tmpdir(), 'boardlab-tune-'))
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
  const shot = async (name: string) => {
    if (!shots) return
    await cdp('Page.bringToFront')
    const s = await Promise.race([cdp('Page.captureScreenshot', { format: 'png' }), sleep(15000).then(() => ({ result: undefined }))])
    if (s.result?.data) { writeFileSync(join(shots, name), Buffer.from(s.result.data, 'base64')); console.log('  Bild ' + name) }
  }
  const click = (sel: string, text: string) => js<boolean>(`const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (b) b.click(); await new Promise(r => setTimeout(r, 500)); return !!b`)
  const pick = (v: string) => js(`const s = document.querySelector('.assist select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(v)}); s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 600)); return 1`)
  await sleep(2500)

  await js(`[...document.querySelectorAll('header button')].find(b => b.textContent === 'Demo-Platinen').click(); await new Promise(r => setTimeout(r, 300)); document.querySelector('.democard').click(); await new Promise(r => setTimeout(r, 2000)); return 1`)
  ok(await click('.assist .amode button', 'Lokal'), 'auf Lokal umgeschaltet')
  for (let i = 0; i < 20 && !(await js<boolean>(`return !!document.querySelector('.assist select option[value^="local:"]')`)); i++) await sleep(500)
  await pick('local:ollama:' + model)
  ok(await js<string>(`return document.querySelector('.assist select').value`) === 'local:ollama:' + model, 'Modell gewählt: ' + model)
  ok(/Arbeitsweise[\s\S]*einlernen/.test(await js<string>(`return document.querySelector('.assist .amsgs')?.innerText ?? ''`)), 'Hinweis im Chat bietet „Modell einlernen …" an')

  console.log('Einlernen starten')
  await pick('#tune')
  ok(await js<boolean>(`return !!document.querySelector('.tunedlg')`), 'Dialog über die Modellauswahl geöffnet')
  ok(await js<string>(`return document.querySelector('.assist select').value`) === 'local:ollama:' + model, 'Modellauswahl bleibt beim Modell')
  ok(await click('.tunedlg .dlgbtns button', 'Einlernen starten'), 'gestartet')
  for (let i = 0; i < 300 && !(await js<boolean>(`return /noch ca\\./.test(document.querySelector('.tunedlg')?.innerText ?? '')`)); i++) await sleep(1000)
  const t1 = await js<string>(`return document.querySelector('.tunedlg .tuneprog')?.innerText ?? ''`)
  console.log('  ' + t1.replace(/\s+/g, ' ').slice(0, 260))
  ok(/Einstellung 1\/5/.test(t1) && /noch ca\./.test(t1), 'Fortschritt mit Einstellung, Aufgabe und Restzeit')
  for (let i = 0; i < 120 && (await js<number>(`return document.querySelectorAll('.tunedlg .tunetasks span').length`)) < 6; i++) await sleep(1000)
  await shot('tune-run.png')

  await click('.tunedlg .dlgbtns button', 'Schließen (läuft weiter)')
  ok(!(await js<boolean>(`return !!document.querySelector('.tunedlg')`)), 'Dialog zu')
  const strip = await js<string>(`return document.querySelector('.assist .atune')?.innerText ?? ''`)
  ok(/Einlernen .* %/.test(strip), 'Leiste im Chat zeigt den Stand: ' + strip)

  console.log('Warten bis fertig (höchstens ' + maxMin + ' min)')
  const t0 = Date.now()
  let last = ''
  while (Date.now() - t0 < maxMin * 60000 && await js<boolean>(`return !!document.querySelector('.assist .atune')`)) {
    await sleep(15000)
    const s = await js<string>(`return document.querySelector('.assist .atune')?.innerText ?? ''`)
    if (s && s !== last) { console.log('  ' + s); last = s }
  }
  ok(!(await js<boolean>(`return !!document.querySelector('.assist .atune')`)), 'Einlernen beendet')
  await js(`document.querySelector('.assist .atune')?.click(); return 1`)
  await pick('#tune')
  for (let i = 0; i < 20 && !(await js<boolean>(`return /Löst|Eingelernt/.test(document.querySelector('.tunedlg')?.innerText ?? '')`)); i++) await sleep(500)
  const fin = await js<string>(`return document.querySelector('.tunedlg')?.innerText ?? ''`)
  console.log('  ' + fin.replace(/\s+/g, ' ').slice(0, 500))
  ok(/Löst \d+ von \d+ Aufgaben|Eingelernt/.test(fin), 'Ergebnis im Dialog')
  await shot('tune-done.png')
  const file = join(data, 'local-tuning.json')
  ok(existsSync(file) && !!JSON.parse(readFileSync(file, 'utf8'))['ollama:' + model], 'Ergebnis gespeichert (local-tuning.json)')
  if (existsSync(file)) console.log('  ' + JSON.stringify(JSON.parse(readFileSync(file, 'utf8'))['ollama:' + model]).slice(0, 400))
  await click('.tunedlg .dlgbtns button', 'Schließen')
  ok(/löst \d+ von \d+ Aufgaben/.test(await js<string>(`return document.querySelector('.assist .amsgs')?.innerText ?? ''`)), 'Chat zeigt „Eingelernt: löst … von …"')
} finally { app.kill() }
console.log(failed ? `\n${failed} Fehler` : '\nEinlernen in der App: alles in Ordnung')
process.exit(failed ? 1 : 0)
