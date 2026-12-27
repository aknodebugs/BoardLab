// Vorschaubilder der Beispielplatinen aus der gebauten Anwendung, zugleich Probelauf der Auswahl: öffnen, wechseln, alle laden.
//   npx electron-vite build && npx tsx tools/demo-shots.ts [Ordner für die Bilder] [nur diese Kennung]
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEMOS } from '../src/core/demos'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), to = resolve(process.argv[2] ?? join(root, 'src/renderer/public/demos')), only = process.argv[3]
const PORT = 9341, sleep = (ms: number) => new Promise(r => setTimeout(r, ms)), env = { ...process.env, BOARDLAB_LIVE_FILE: '' }; delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE
let failed = 0; const ok = (c: boolean, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const app = spawn(join(root, 'node_modules/electron/dist/electron.exe'), ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'boardlab-demos-'))}`, '--no-sandbox'], { cwd: root, env, stdio: 'ignore' })
try {
  let ws!: WebSocket
  for (let i = 0; i < 40 && !ws; i++) { await sleep(500); try { const p = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[]).find(x => x.type === 'page'); if (p) { const w = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, j) => { w.onopen = r; w.onerror = j }); ws = w } } catch { /* noch nicht bereit */ } }
  let id = 0; const wait = new Map<number, (v: any) => void>(), errors: string[] = [] // eslint-disable-line @typescript-eslint/no-explicit-any
  ws.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); wait.get(m.id)?.(m); wait.delete(m.id) }
  const cdp = (method: string, params: object = {}) => new Promise<any>(r => { const n = ++id; wait.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) }) // eslint-disable-line @typescript-eslint/no-explicit-any
  const js = async <T>(x: string) => { const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${x} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value as T }
  await cdp('Runtime.enable'); await cdp('Emulation.setDeviceMetricsOverride', { width: 2060, height: 940, deviceScaleFactor: 1, mobile: false }); await sleep(2500)
  const shot = async (clip?: object) => Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) })).result.data, 'base64')
  const dialog = () => js(`[...document.querySelectorAll('header button')].find(b => b.textContent === 'Demo-Platinen').click(); await new Promise(r => setTimeout(r, 600)); return 1`)
  await dialog(); ok(await js<number>(`return document.querySelectorAll('.democard').length`) === DEMOS.length, `Auswahl zeigt ${DEMOS.length} Platinen`)
  await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise(r => setTimeout(r, 200)); return 1`); ok(await js(`return !document.querySelector('.demos')`), 'Esc schließt sie')
  for (const d of DEMOS) {
    if (only && d.id !== only) continue
    await dialog(); const t = Date.now(); await js(`[...document.querySelectorAll('.democard')][${DEMOS.indexOf(d)}].click(); return 1`)
    let name = ''; for (let i = 0; i < 60; i++) { name = await js<string>(`return document.querySelector('.boardname')?.textContent ?? ''`); if (name.startsWith(d.id === 'motor' ? 'Demo Motortreiber' : d.name)) break; await sleep(150) }
    ok(name.startsWith(d.id === 'motor' ? 'Demo Motortreiber' : d.name), `${d.name} geöffnet (${Date.now() - t} ms)`)
    // 3D-Modelle kommen aus Bibliothek oder Netz nach
    await sleep(process.env.DEMO_WAIT ? +process.env.DEMO_WAIT : 6000)
    // Werkzeugleisten über der Ansicht ausblenden, danach wieder zeigen
    await js(`const s = document.createElement('style'); s.id = 'nurbild'; s.textContent = '.stage > :not(.canvas) { visibility: hidden !important }'; document.head.append(s); return 1`); await sleep(200)
    const r = await js<{ x: number; y: number; width: number; height: number }>(`const c = document.querySelector('.stage canvas').getBoundingClientRect(); return { x: c.x, y: c.y, width: c.width, height: c.height }`)
    const w = Math.min(r.width, r.height * 1.6), h = w / 1.6; writeFileSync(join(to, d.id + '.png'), await shot({ x: r.x + (r.width - w) / 2, y: r.y + (r.height - h) / 2, width: w, height: h, scale: 520 / w })); await js(`document.getElementById('nurbild').remove(); return 1`)
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1500, height: 940, deviceScaleFactor: 1, mobile: false }); await dialog(); await sleep(800); writeFileSync(join(tmpdir(), 'demos-auswahl.png'), await shot()); console.log('Bild der Auswahl:', join(tmpdir(), 'demos-auswahl.png'))
  ok(!errors.length, 'keine Fehler im Fenster ' + errors.slice(0, 2).join(' | ')); ws.close()
} finally { app.kill() }
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
