// Probelauf des lokalen Assistenten in der gebauten Desktop-App – mit einem echten lokalen Modell (Ollama o. ä.):
// startet BoardLab, lädt die Demo, wählt im Chatfenster das Modell, schickt einen Auftrag über die Oberfläche
// und prüft, dass die Änderung im offenen Projekt ankommt.
//   npx electron-vite build && npx tsx tools/local-app-smoke.ts [modell] [bild.png]
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const model = process.argv[2] ?? 'qwen3:14b'
const PORT = 9335, data = mkdtempSync(join(tmpdir(), 'boardlab-local-'))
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

  console.log('Lokale Server')
  const st = await js<{ local?: { name: string; models: { name: string }[] }[] }>('return await window.boardlab.chat.status()')
  for (const s of st.local ?? []) console.log(`  ${s.name}: ${s.models.map(m => m.name).join(', ')}`)
  const srv = (st.local ?? []).find(s => s.models.some(m => m.name === model))
  ok(!!srv, `Modell ${model} gefunden`)
  if (!srv) throw new Error('ohne Modell kein Probelauf')

  await js(`[...document.querySelectorAll('header button')].find(b => b.textContent === 'Demo-Platinen').click(); await new Promise(r => setTimeout(r, 300)); document.querySelector('.democard').click(); await new Promise(r => setTimeout(r, 2500)); return 1`)
  ok((await js<string>(`return document.querySelector('.boardname')?.textContent ?? ''`)).startsWith('Demo Motortreiber'), 'Demo geladen')

  console.log('Umschalten und einrichten')
  const click = (sel: string, text: string) => js<boolean>(`const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (b) b.click(); await new Promise(r => setTimeout(r, 500)); return !!b`)
  // frischer Benutzerordner: Lokal ist noch nicht gewählt → Umschalter
  ok(await click('.assist .amode button', 'Lokal'), 'Umschalter „Lokal" im Kopf des Assistenten')
  ok(await js<boolean>(`return document.querySelector('.assist .amode button.on')?.textContent === 'Lokal'`), 'Lokal ist aktiv')
  // Einrichtungsdialog über die Modellauswahl („Weiteres Modell einrichten …") öffnen
  await js(`const s = document.querySelector('.assist select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '+'); s.dispatchEvent(new Event('change', { bubbles: true })); return 1`)
  for (let i = 0; i < 30 && !(await js<boolean>(`return !!document.querySelector('.localsetup .lsrec')`)); i++) await sleep(500)
  const dlg = await js<string>(`return document.querySelector('.localsetup')?.innerText ?? ''`)
  console.log('  Dialog: ' + dlg.replace(/\s+/g, ' ').slice(0, 330))
  ok(/Dein Rechner/i.test(dlg) && /Empfohlen/i.test(dlg), 'Dialog zeigt Rechner und Empfehlung')
  if (process.env.SHOT_DIR) { await cdp('Page.bringToFront'); const sh = await Promise.race([cdp('Page.captureScreenshot', { format: 'png' }), sleep(15000).then(() => ({ result: undefined }))]); if (sh.result?.data) { writeFileSync(join(process.env.SHOT_DIR, 'local-setup.png'), Buffer.from(sh.result.data, 'base64')); console.log('  Bild Dialog gespeichert') } }
  ok(await click('.localsetup .lsrec', `${model.startsWith('qwen3:14b') ? 'Qwen3 14B' : model}`), 'Modell gewählt: ' + model)
  const btn = await js<string>(`return [...document.querySelectorAll('.localsetup .dlgbtns button')].pop()?.textContent ?? ''`)
  ok(/verwenden/.test(btn), 'vorhandenes Modell: Knopf „verwenden" statt Download – ' + btn)
  await click('.localsetup .dlgbtns button', btn)
  for (let i = 0; i < 180 && !(await js<boolean>(`return /Loslegen|nicht geklappt/.test(document.querySelector('.localsetup')?.innerText ?? '')`)); i++) await sleep(1000)
  const fin = await js<string>(`return document.querySelector('.localsetup .advice')?.innerText ?? ''`)
  console.log('  ' + fin.replace(/\s+/g, ' ').slice(0, 200))
  ok(/Fertig/.test(fin), 'Einrichtung fertig, mit Geschwindigkeit')
  await click('.localsetup .dlgbtns button', 'Loslegen'); await sleep(1500)
  const sel = await js<string>(`return document.querySelector('.assist select')?.value ?? ''`)
  ok(sel === 'local:ollama:' + model, 'danach ist das Modell im Chat gewählt: ' + sel)
  ok(await js<boolean>(`return !!document.querySelector('.assist .atag') && !document.querySelector('.assist textarea').disabled`), 'Kennzeichen „offline", Eingabe frei (ohne Claude-Anmeldung)')

  console.log('Auftrag über die Oberfläche')
  const ask = 'Gib dem Netz GND die Farbe #3b82f6 und sag mir dann in einem Satz, wie viele Pads GND hat.'
  await js(`const t = document.querySelector('.assist textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(ask)}); t.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => setTimeout(r, 200)); [...document.querySelectorAll('.assist button')].find(b => b.textContent === 'Senden').click(); return 1`)
  const t0 = Date.now()
  for (let i = 0; i < 240; i++) { await sleep(1000); if (i > 2 && !(await js<boolean>(`return !!document.querySelector('.assist .abusy')`))) break }
  const chat = await js<string>(`return document.querySelector('.assist .amsgs')?.innerText ?? ''`)
  console.log(`  nach ${((Date.now() - t0) / 1000).toFixed(0)} s: ` + chat.replace(/\s+/g, ' ').slice(0, 400))
  ok(/Netzfarbe/.test(chat), 'Werkzeug „Netzfarbe" im Chat sichtbar')
  ok(/\d+ Pads/.test(chat), 'Antwort nennt die Zahl der Pads')
  ok(await js<boolean>(`return !!document.querySelector('.boardname i.dirty')`), 'Projekt ist geändert (Punkt am Namen)')

  const out = process.argv[3]
  if (out) { await js(`document.querySelector('nav.rail .assist button[title^="Groß"]')?.click(); return 1`); await sleep(600); await cdp('Page.bringToFront'); const shot = await Promise.race([cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }), sleep(15000).then(() => ({ result: undefined }))]); if (!shot.result?.data) console.log('  (Bild nicht möglich)'); else { writeFileSync(out, Buffer.from(shot.result.data, 'base64')); console.log('Bild: ' + out) } }
} finally { app.kill() }
console.log(failed ? `\n${failed} Fehler` : '\nLokaler Assistent in der App: alles in Ordnung')
process.exit(failed ? 1 : 0)
