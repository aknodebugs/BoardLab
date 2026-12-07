// Autonomer Entwurf in der gebauten Desktop-App – mit echtem lokalen Modell (Ollama):
// Assistent → „Neue Platine entwerfen", Auftrag eingeben, Rückfragen beantworten, warten bis zur Freigabe,
// Bewertung und Fertigungsordner prüfen. Mit Bildordner entstehen dazu die Hilfebilder (help/ und docs/img/).
//   npx electron-vite build && npx tsx tools/entwurf-app-smoke.ts [modell] [--bilder]
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const model = process.argv.find((a, i) => i > 1 && !a.startsWith('--')) ?? 'qwen3:14b', pictures = process.argv.includes('--bilder')
const PORT = 9338, data = mkdtempSync(join(tmpdir(), 'boardlab-entwurf-'))
const W = 1440, H = 900
const HELP = join(root, 'src/renderer/public/help'), DOCS = join(root, 'docs/img')
const TEXT = 'ESP32-Steuerung mit CAN-Bus und zwei Relais-Ausgängen, Versorgung 24 V von der Hutschiene, eine Status-LED'
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const app = spawn(join(root, 'node_modules/electron/dist/electron.exe'), ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`, '--no-sandbox', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'], { cwd: root, env, stdio: 'ignore' })
let folder = ''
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
  type Res = { result?: { result?: { value?: unknown }; exceptionDetails?: unknown; data?: string } }
  const pending = new Map<number, (v: Res) => void>()
  const logs: string[] = []
  ws.onmessage = e => {
    const m = JSON.parse(String(e.data))
    if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + JSON.stringify(m.params.exceptionDetails).slice(0, 600))
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('ERR ' + JSON.stringify(m.params.args).slice(0, 600))
    pending.get(m.id)?.(m); pending.delete(m.id)
  }
  process.on('exit', () => { for (const l of logs) console.log(l) })
  const cdp = (method: string, params: Record<string, unknown> = {}) => new Promise<Res>(r => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) })
  const js = async <T>(expression: string) => { const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value as T }
  const click = (sel: string, text: string) => js<boolean>(`const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (b) b.click(); await new Promise(r => setTimeout(r, 500)); return !!b`)
  const BOX = `const box = sel => { const els = [...document.querySelectorAll(sel)].filter(e => e.getClientRects().length); if (!els.length) return null; const rs = els.map(e => e.getBoundingClientRect());
    const x0 = Math.max(0, Math.min(...rs.map(r => r.left))), y0 = Math.max(0, Math.min(...rs.map(r => r.top))), x1 = Math.min(innerWidth, Math.max(...rs.map(r => r.right))), y1 = Math.min(innerHeight, Math.max(...rs.map(r => r.bottom)));
    return x1 > x0 && y1 > y0 ? [Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)] : null };`
  /** Hilfebild: ohne Markierungen nach help/ (die Hilfe zeichnet sie selbst), mit Rahmen und Nummern nach docs/img/. */
  const shot = async (name: string, marks: Record<string, string>) => {
    if (!pictures) return
    const m = await js<Record<string, number[] | null>>(`${BOX} return Object.fromEntries(Object.entries(${JSON.stringify(marks)}).map(([k, s]) => [k, box(s)]))`)
    await cdp('Page.bringToFront'); await sleep(600)
    const cap = async () => (await Promise.race([cdp('Page.captureScreenshot', { format: 'jpeg', quality: 88 }), sleep(15000).then(() => ({} as Res))])).result?.data
    const a = await cap(); if (!a) { ok(false, 'Bild ' + name); return }
    writeFileSync(join(HELP, name + '.jpg'), Buffer.from(a, 'base64'))
    const kept = Object.fromEntries(Object.entries(m).filter(([, r]) => r))
    const metaFile = join(HELP, 'shots.json'), meta = JSON.parse(readFileSync(metaFile, 'utf8'))
    meta[name] = { w: W, h: H, marks: kept }
    writeFileSync(metaFile, JSON.stringify(meta, null, 1))
    await js(`const m = ${JSON.stringify(kept)}; for (const [k, r] of Object.entries(m)) {
      const d = document.createElement('div'); d.className = 'docmark'; d.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;border:2.5px solid #ff7a1a;border-radius:7px;box-shadow:0 0 0 2px #0008;left:' + (r[0] - 3) + 'px;top:' + (r[1] - 3) + 'px;width:' + (r[2] + 6) + 'px;height:' + (r[3] + 6) + 'px';
      const n = document.createElement('b'); n.textContent = k; n.style.cssText = 'position:absolute;left:-13px;top:-13px;width:26px;height:26px;border-radius:50%;background:#ff7a1a;color:#111;font:700 15px/26px system-ui;text-align:center;box-shadow:0 2px 6px #000a';
      d.appendChild(n); document.body.appendChild(d) } await new Promise(r => setTimeout(r, 300)); return 1`)
    const b = await cap(); if (b) writeFileSync(join(DOCS, name + '.jpg'), Buffer.from(b, 'base64'))
    await js(`document.querySelectorAll('.docmark').forEach(e => e.remove()); return 1`)
    const lost = Object.keys(m).filter(k => !m[k])
    console.log(`  Bild ${name}: ${Object.keys(kept).length} Markierungen${lost.length ? ' – nicht gefunden: ' + lost.join(', ') : ''}`)
  }
  await cdp('Runtime.enable')
  await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false })
  await sleep(2500)

  ok(await click('.assist .amode button', 'Lokal'), 'auf Lokal umgeschaltet')
  for (let i = 0; i < 20 && !(await js<boolean>(`return !!document.querySelector('.assist select option[value^="local:"]')`)); i++) await sleep(500)
  await js(`const s = document.querySelector('.assist select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify('local:ollama:' + model)}); s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 600)); return 1`)
  ok(await click('.assist .aentwurf', 'Neue Platine entwerfen'), 'Knopf „Neue Platine entwerfen" im Assistenten')
  ok(await js<boolean>(`return !!document.querySelector('.entwurfdlg textarea')`), 'Entwurfsfenster offen')
  await js(`const a = document.querySelector('.entwurfdlg textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(a, ${JSON.stringify(TEXT)}); a.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => setTimeout(r, 300)); return 1`)
  ok(/qwen|Modell|lokal/i.test(await js<string>(`return document.querySelector('.entwurfdlg')?.innerText ?? ''`)), 'Fenster nennt das Sprachmodell')
  await shot('assistant-entwurf-start', { 1: '.entwurfdlg .wadd', 2: '.entwurfdlg .eexamples', 3: '.entwurfdlg .dlgbtns .primary' })
  ok(await click('.entwurfdlg .dlgbtns button', 'Entwerfen'), 'Entwerfen gestartet')

  const t0 = Date.now(), asked: string[] = []
  let shotAsk = false, chose = 0
  while (Date.now() - t0 < 15 * 60000) {
    // Mitdenken: Ergänzungen zum Anhaken – Begründung aufklappen, Bild, dann die Empfehlung übernehmen
    if (await js<boolean>(`return !!document.querySelector('.entwurfdlg .echoose')`)) {
      chose++
      asked.push('Mitdenken: ' + await js<string>(`return [...document.querySelectorAll('.entwurfdlg .echi')].map(e => (e.classList.contains('on') ? '☑ ' : '☐ ') + e.querySelector('.echt').childNodes[0].textContent.trim()).join(', ')`))
      if (chose === 1) {
        await js(`document.querySelector('.entwurfdlg .echoose .echmore')?.click(); await new Promise(r => setTimeout(r, 400)); document.querySelector('.entwurfdlg .echoose').scrollIntoView({ block: 'start' }); await new Promise(r => setTimeout(r, 400)); return 1`)
        // nur den ersten Eintrag markieren (sonst umfasst der Rahmen die ganze Spalte); Summe und Knöpfe im zweiten Bild
        const first = '.entwurfdlg .echoose > .echg:nth-child(3)', item = first + ' > .echi:nth-child(2)'
        await shot('assistant-mitdenken', { 1: first + ' > h4', 2: item + ' .etag', 3: item + ' .echc', 4: '.entwurfdlg .echoose .echd' })
        await js(`document.querySelector('.entwurfdlg .echoose .aaskopts').scrollIntoView({ block: 'end' }); await new Promise(r => setTimeout(r, 400)); return 1`)
        await shot('assistant-mitdenken-sum', { 1: '.entwurfdlg .echoose .aaskfree', 2: '.entwurfdlg .echoose .echsum', 3: '.entwurfdlg .echoose .aaskopts' })
      }
      ok(await click('.entwurfdlg .echoose .aaskopts button', 'Übernehmen'), 'Ergänzungen übernommen')
      await sleep(1000); continue
    }
    const st = await js<{ ask: string; opts: string[]; running: boolean; msg: string }>(`const d = document.querySelector('.entwurfdlg'); const a = d?.querySelector('.aask');
      return { ask: a ? a.innerText.split('\\n')[0] : '', opts: a ? [...a.querySelectorAll('.aaskopts button')].map(b => b.textContent) : [], running: !!d?.querySelector('.abusy') || !!a, msg: d?.querySelector('.anote')?.innerText ?? '' }`)
    if (st.ask) {
      asked.push(st.ask)
      if (!shotAsk) { shotAsk = true; await shot('assistant-entwurf-ask', { 1: '.entwurfdlg .ephases', 2: '.entwurfdlg .elog .edec, .entwurfdlg .elog .eline', 3: '.entwurfdlg .aask' }) }
      // Plan freigeben, mehr Lagen ja, sonst die erste Möglichkeit
      const pick = st.opts.find(o => /^(Ja|So bauen|4 Lagen)/i.test(o)) ?? st.opts[0]
      if (pick) await click('.entwurfdlg .aaskopts button', pick)
      else { await js(`const i = document.querySelector('.entwurfdlg .aaskfree input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'passt so'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1`); await click('.entwurfdlg .aaskfree button', 'Antworten') }
      await sleep(800); continue
    }
    if (!st.running && Date.now() - t0 > 5000) break
    await sleep(1500)
  }
  const secs = (Date.now() - t0) / 1000
  const score = await js<string>(`return document.querySelector('.entwurfdlg .ebig')?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  console.log(`  ${secs.toFixed(0)} s, Fragen: ${asked.join(' | ')}`)
  console.log('  Bewertung: ' + score)
  console.log('  Runden: ' + await js<string>(`return document.querySelector('.entwurfdlg .erounds')?.innerText.replace(/\\s+/g, ' ') ?? ''`))
  ok(/bestellfertig/i.test(score), 'Ergebnis bestellfertig')
  ok(await js<boolean>(`return [...document.querySelectorAll('.entwurfdlg .ephase')].every(e => e.className.includes('fertig'))`), 'alle Phasen fertig')
  ok(!!(await js<boolean>(`return !!document.querySelector('.entwurfdlg .eassess')`)), 'Einschätzung des Modells da')
  ok(await js<boolean>(`return [...document.querySelectorAll('.entwurfdlg .dlgbtns button')].some(b => b.textContent.startsWith('Ordner'))`), 'Knopf „Ordner mit Fertigungsdaten öffnen"')
  folder = await js<string>(`const s = await window.boardlab.chat.entwurfState(); return s?.last?.folder ?? ''`)
  if (folder && existsSync(folder)) { const f = readdirSync(folder); console.log('  Ordner: ' + f.join(', ')); ok(f.some(x => x.endsWith('_Fertigung.zip')) && f.includes('Bericht.md'), 'Fertigungs-ZIP und Bericht abgelegt') }
  else ok(false, 'Fertigungsordner gefunden: ' + folder)
  await js(`const d = document.querySelector('.entwurfdlg'); d.scrollTop = d.scrollHeight; return 1`)
  await shot('assistant-entwurf', { 1: '.entwurfdlg .ephases', 2: '.entwurfdlg .ebig', 3: '.entwurfdlg .eparts', 4: '.entwurfdlg .eassess', 5: '.entwurfdlg .dlgbtns button.left' })
  // Ergebnis auf der Platine
  await click('.entwurfdlg .dlgbtns button', 'Schließen'); await sleep(800)
  await js(`[...document.querySelectorAll('nav.rail button.step')].find(b => b.dataset.label === 'Layout')?.click(); await new Promise(r => setTimeout(r, 2500)); return 1`)
  await shot('assistant-entwurf-board', { 1: '.stage .canvas' })
} finally { app.kill() }
console.log(failed ? `\n${failed} Fehler` : '\nEntwurf in der App: alles in Ordnung')
process.exit(failed ? 1 : 0)
