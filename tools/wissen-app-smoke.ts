// Wissensbasis in der gebauten Desktop-App – mit echtem lokalen Modell (Ollama):
// Dialog „Wissen", Nachschlagen, eigene Unterlage, Anlernen „Kurz" mit Fortschritt, Entscheidungsfrage im Chat
// (gegliederte Antwort), Korrektur merken und wiederfinden.
//   npx electron-vite build && npx tsx tools/wissen-app-smoke.ts [modell] [bildordner] [max-min]
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const model = process.argv[2] ?? 'qwen3:14b', shots = process.argv[3], maxMin = Number(process.argv[4] ?? 15)
const PORT = 9337, data = mkdtempSync(join(tmpdir(), 'boardlab-wissen-'))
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
  await cdp('Runtime.enable')
  const logs: string[] = []
  const prevOn = ws.onmessage!
  ws.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + JSON.stringify(m.params.exceptionDetails).slice(0, 600)); if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('ERR ' + JSON.stringify(m.params.args).slice(0, 600)); prevOn.call(ws, e) }
  process.on('exit', () => { for (const l of logs) console.log(l) })
  await sleep(2500)

  await js(`[...document.querySelectorAll('header button')].find(b => b.textContent === 'Demo-Platinen').click(); await new Promise(r => setTimeout(r, 300)); document.querySelector('.democard').click(); await new Promise(r => setTimeout(r, 2000)); return 1`)
  ok(await click('.assist .amode button', 'Lokal'), 'auf Lokal umgeschaltet')
  for (let i = 0; i < 20 && !(await js<boolean>(`return !!document.querySelector('.assist select option[value^="local:"]')`)); i++) await sleep(500)
  await pick('local:ollama:' + model)
  const hint = await js<string>(`return document.querySelector('.assist .amsgs')?.innerText ?? ''`)
  ok(/Fachwissen[\s\S]*anlernen/.test(hint), 'Hinweis im Chat bietet Fachwissen anlernen an')

  console.log('Dialog Wissen')
  ok(await js<boolean>(`const b = document.querySelector('.assist .ahead button[aria-label="Wissen"]'); b?.click(); await new Promise(r => setTimeout(r, 500)); return !!b`), 'Knopf „Wissen“ im Kopf')
  for (let i = 0; i < 20 && !(await js<boolean>(`return !!document.querySelector('.wissendlg .wfacts')`)); i++) await sleep(500)
  const facts = await js<string>(`return document.querySelector('.wissendlg .wfacts')?.innerText ?? ''`)
  console.log('  ' + facts.replace(/\s+/g, ' '))
  ok(/24\s*Themen Grundwissen/.test(facts) && /Hilfethemen/.test(facts), 'Grundwissen und Hilfe geladen')
  await js(`const i = [...document.querySelectorAll('.wissendlg input')].find(x => /Kondensator/.test(x.placeholder)); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Welcher Kondensator für die Entkopplung am Mikrocontroller?'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1`)
  await click('.wissendlg button', 'Suchen'); await sleep(1500)
  const hits = await js<string>(`return document.querySelector('.wissendlg .whits')?.innerText ?? ''`)
  console.log('  ' + hits.replace(/\s+/g, ' ').slice(0, 200))
  ok(/Entkopplung|Mikrocontroller/i.test(hits), 'Nachschlagen findet Entkopplung')
  // eigene Unterlage
  await js(`const set = (el, v) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) };
    set([...document.querySelectorAll('.wissendlg .wadd input')][0], 'Hausregeln Layout'); set(document.querySelector('.wissendlg .wadd textarea'), 'Hausregel: Bei uns bekommt jede Platine vier Montagelöcher M3 mit 3,2 mm Bohrung in den Ecken, 4 mm vom Rand.'); return 1`)
  ok(await click('.wissendlg .wadd button', 'Aufnehmen'), 'eigene Unterlage aufgenommen'); await sleep(1500)
  ok(/Hausregeln Layout/.test(await js<string>(`return document.querySelector('.wissendlg .wown')?.innerText ?? ''`)), 'Unterlage in der Liste')

  console.log('Anlernen „Kurz"')
  ok(await click('.wissendlg .wmodes button', 'Kurz'), 'gestartet')
  await sleep(3000); console.log('  nach Start: ' + (await js<string>(`return (document.querySelector('.wissendlg')?.innerText ?? 'KEIN DIALOG').replace(/\s+/g, ' ').slice(0, 300)`)))
  for (let i = 0; i < 300 && !(await js<boolean>(`return /noch ca\\./.test(document.querySelector('.wissendlg .tuneprog')?.innerText ?? '')`)); i++) await sleep(1000)
  for (let i = 0; i < 120 && (await js<number>(`return document.querySelectorAll('.wissendlg .wrecent > div').length`)) < 6; i++) await sleep(1000)
  const pr = await js<string>(`return document.querySelector('.wissendlg .tuneprog')?.innerText ?? ''`)
  console.log('  ' + pr.replace(/\s+/g, ' ').slice(0, 300))
  ok(/noch ca\./.test(pr) && /Runde 1/.test(pr), 'Fortschritt mit Restzeit und Zwischenstand')
  await js(`document.querySelector('.wissendlg').scrollTop = 0; return 1`)
  await shot('wissen-run.png')
  await shot('wissen-panel.png')
  await click('.wissendlg .dlgbtns button', 'Schließen (läuft weiter)')
  ok(/Wissen anlernen/.test(await js<string>(`return document.querySelector('.assist .atune')?.innerText ?? ''`)), 'Leiste im Chat zeigt das Anlernen')
  const t0 = Date.now()
  while (Date.now() - t0 < maxMin * 60000 && await js<boolean>(`return !!document.querySelector('.assist .atune')`)) await sleep(5000)
  ok(!(await js<boolean>(`return !!document.querySelector('.assist .atune')`)), 'Anlernen beendet')
  const after = await js<string>(`return document.querySelector('.assist .amsgs')?.innerText ?? ''`)
  ok(/\d+ von \d+ Prüffragen sitzen/.test(after), 'Chat zeigt den Lernstand: ' + (/\d+ von \d+ Prüffragen sitzen/.exec(after)?.[0] ?? ''))

  console.log('Entscheidungsfrage im Chat')
  const askChat = async (t: string) => {
    await js(`const a = document.querySelector('.assist textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(a, ${JSON.stringify(t)}); a.dispatchEvent(new Event('input', { bubbles: true })); return 1`)
    await click('.assist .arow button', 'Senden')
    for (let i = 0; i < 240 && (await js<boolean>(`return !!document.querySelector('.assist .abusy')`)); i++) await sleep(1000)
    return js<string>(`const m = [...document.querySelectorAll('.assist .amsg.assistant')]; return m.at(-1)?.innerText ?? ''`)
  }
  const ans = await askChat('Soll ich für 12 V auf 3,3 V bei 300 mA einen LDO oder einen Schaltregler nehmen?')
  console.log('  ' + ans.replace(/\s+/g, ' ').slice(0, 600))
  ok(/Empfehlung/.test(ans) && /Warum/.test(ans) && /Alternativ/.test(ans) && /Nächster Schritt/.test(ans), 'Antwort gegliedert: Empfehlung, Warum, Alternativen, Nächster Schritt')
  ok(/schalt|buck/i.test(ans) && /W\b|watt|verlust/i.test(ans), 'fachlich: Schaltregler wegen Verlustleistung')
  await js(`[...document.querySelectorAll('.assist .ahead button')].find(b => b.textContent === '⤢')?.click(); await new Promise(r => setTimeout(r, 800)); const m = [...document.querySelectorAll('.assist .amsg.assistant')].at(-1); const l = document.querySelector('.assist .amsgs'); l.scrollTop = m.offsetTop - l.offsetTop - 70; return 1`)
  await shot('wissen-chat.png')
  await js(`[...document.querySelectorAll('.assist .ahead button')].find(b => b.textContent === '⤡')?.click(); return 1`)

  console.log('Korrektur merken')
  ok(await click('.assist .acorr', 'Korrigieren'), 'Korrigieren geöffnet')
  await js(`const i = document.querySelector('.assist .aask input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Bei uns gilt: für 12 V auf 3,3 V immer das Modul R-78E3.3 von Recom nehmen.'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1`)
  await click('.assist .aask button', 'Merken')
  for (let i = 0; i < 60 && !/Gemerkt|Ging nicht/.test(await js<string>(`return document.querySelector('.assist .amsgs')?.innerText ?? ''`)); i++) await sleep(1000)
  ok(/Gemerkt/.test(await js<string>(`return document.querySelector('.assist .amsgs')?.innerText ?? ''`)), 'Korrektur bestätigt')
  await js(`[...document.querySelectorAll('.assist .ahead button')].find(b => b.textContent === 'Neu')?.click(); return 1`); await sleep(500)
  const ans2 = await askChat('Welchen Regler nehme ich für 12 V auf 3,3 V?')
  console.log('  ' + ans2.replace(/\s+/g, ' ').slice(0, 400))
  ok(/R-78E/i.test(ans2), 'neue Frage berücksichtigt die Korrektur')
  const file = join(data, 'wissen', 'wissen.json')
  const kb = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  // der Lernstand gehört zu Server und Modell (src/main/knowledgeStore.ts); gewählt ist oben „local:ollama:…"
  const key = 'ollama:' + model
  ok(!!kb && Object.values(kb.docs).some((d: unknown) => (d as { source: string }).source === 'korrektur') && !!kb.learned[key], 'Wissensbasis gespeichert (Korrektur, Lernstand)')
  if (kb) console.log('  ' + JSON.stringify({ ...kb.learned[key], weak: kb.learned[key]?.weak.length }))
} finally { app.kill() }
console.log(failed ? `\n${failed} Fehler` : '\nWissen in der App: alles in Ordnung')
process.exit(failed ? 1 : 0)
