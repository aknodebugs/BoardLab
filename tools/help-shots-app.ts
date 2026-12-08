// Hilfebilder, die den Hauptprozess brauchen und deshalb in der gebauten Desktop-App entstehen (tools/help-shots.cjs
// arbeitet im Browser-Modus ohne ihn):
//   open-lock          Hinweis „Projekt ist schon anderswo geöffnet“ – ein Projekt mit einer fremden Sperrdatei
//                      (erfundener Rechner WERKSTATT-PC) in einem Temp-Ordner, der danach gelöscht wird
//   assistant-entwurf  Entwurfsfenster nach einem echten Lauf ohne Sprachmodell (Stichwort-Parser), bei dem ein
//                      Punkt des Auftrags im Baukasten fehlt („Ohne das weiterbauen“)
//   npx electron-vite build && npx tsx tools/help-shots-app.ts [open-lock] [assistant-entwurf]
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { saveProject } from '../src/core/edit/project'
import { lockFileOf } from '../src/main/lock'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ALL = ['open-lock', 'assistant-entwurf'], want = process.argv.slice(2).filter(a => ALL.includes(a)), only = want.length ? want : ALL
const PORT = 9339, W = 1440, H = 960
const HELP = join(root, 'src/renderer/public/help'), DOCS = join(root, 'docs/img')
const TEXT = 'ESP32-Steuerung mit CAN-Bus und zwei Relais-Ausgängen, Versorgung 24 V von der Hutschiene, eine Status-LED und eine SD-Karte'
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// Projekt mit fremder, frischer Sperre (Format: src/main/lock.ts)
const tmp = mkdtempSync(join(tmpdir(), 'boardlab-bilder-')), data = join(tmp, 'daten'), project = join(tmp, 'Demo Motortreiber.boardlab')
writeFileSync(project, saveProject(importBoard('Demo Motortreiber.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))))
writeFileSync(lockFileOf(project), JSON.stringify({ host: 'WERKSTATT-PC', user: 'werkstatt', pid: 4321, since: Date.now() - 5 * 60000, opened: Date.now() - 42 * 60000 }))

// Electron startet nicht vom Netzlaufwerk: die lokale Kopie der Laufzeit nehmen, wenn es sie gibt (BoardLab starten.bat)
const local = join(process.env.LOCALAPPDATA ?? '', 'BoardLab', 'electron-33.4.11', 'electron.exe')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const app = spawn(existsSync(local) ? local : join(root, 'node_modules/electron/dist/electron.exe'), [root, project, `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`, '--no-sandbox', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'], { cwd: root, env, stdio: 'ignore' })
let failed = 0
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
  ws.onmessage = e => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); pending.delete(m.id) }
  const cdp = (method: string, params: Record<string, unknown> = {}) => new Promise<Res>(r => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) })
  const js = async <T>(expression: string) => { const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value as T }
  const click = (sel: string, text: string) => js<boolean>(`const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (b) b.click(); await new Promise(r => setTimeout(r, 500)); return !!b`)
  const BOX = `const box = sel => { const els = [...document.querySelectorAll(sel)].filter(e => e.getClientRects().length); if (!els.length) return null; const rs = els.map(e => e.getBoundingClientRect());
    const x0 = Math.max(0, Math.min(...rs.map(r => r.left))), y0 = Math.max(0, Math.min(...rs.map(r => r.top))), x1 = Math.min(innerWidth, Math.max(...rs.map(r => r.right))), y1 = Math.min(innerHeight, Math.max(...rs.map(r => r.bottom)));
    return x1 > x0 && y1 > y0 ? [Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)] : null };`
  /** Bild ohne Markierungen nach help/ (die Hilfe zeichnet sie selbst), mit Rahmen und Nummern nach docs/img/ */
  const shot = async (name: string, marks: Record<string, string>, h = H) => {
    const m = await js<Record<string, number[] | null>>(`${BOX} return Object.fromEntries(Object.entries(${JSON.stringify(marks)}).map(([k, s]) => [k, box(s)]))`)
    await cdp('Page.bringToFront'); await sleep(600)
    const cap = async () => (await Promise.race([cdp('Page.captureScreenshot', { format: 'jpeg', quality: 88 }), sleep(15000).then(() => ({} as Res))])).result?.data
    const a = await cap(); if (!a) { failed++; console.log(`  FEHLER  Bild ${name}`); return }
    writeFileSync(join(HELP, name + '.jpg'), Buffer.from(a, 'base64'))
    const kept = Object.fromEntries(Object.entries(m).filter(([, r]) => r))
    const metaFile = join(HELP, 'shots.json'), meta = JSON.parse(readFileSync(metaFile, 'utf8'))
    meta[name] = { w: W, h, marks: kept }
    writeFileSync(metaFile, JSON.stringify(meta, null, 1))
    await js(`const m = ${JSON.stringify(kept)}; for (const [k, r] of Object.entries(m)) {
      const d = document.createElement('div'); d.className = 'docmark'; d.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;border:2.5px solid #ff7a1a;border-radius:7px;box-shadow:0 0 0 2px #0008;left:' + (r[0] - 3) + 'px;top:' + (r[1] - 3) + 'px;width:' + (r[2] + 6) + 'px;height:' + (r[3] + 6) + 'px';
      const n = document.createElement('b'); n.textContent = k; n.style.cssText = 'position:absolute;left:-13px;top:-13px;width:26px;height:26px;border-radius:50%;background:#ff7a1a;color:#111;font:700 15px/26px system-ui;text-align:center;box-shadow:0 2px 6px #000a';
      d.appendChild(n); document.body.appendChild(d) } await new Promise(r => setTimeout(r, 300)); return 1`)
    const b = await cap(); if (b) writeFileSync(join(DOCS, name + '.jpg'), Buffer.from(b, 'base64'))
    await js(`document.querySelectorAll('.docmark').forEach(e => e.remove()); return 1`)
    const lost = Object.keys(m).filter(k => !m[k])
    console.log(`${name}: ${Object.keys(kept).length} Markierungen${lost.length ? ' – nicht gefunden: ' + lost.join(', ') : ''}`)
  }
  await cdp('Runtime.enable')
  await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false })
  await sleep(2500)

  if (only.includes('open-lock')) {
    for (let i = 0; i < 30 && !(await js<boolean>(`return !!document.querySelector('.advice[role=alert]')`)); i++) await sleep(500)
    await js(`[...document.querySelectorAll('nav.rail button.step')].find(b => b.dataset.label === 'Layout')?.click(); await new Promise(r => setTimeout(r, 2000)); return 1`)
    await shot('open-lock', { 1: '.advice[role=alert]', 2: '.advice[role=alert] .row button:first-child', 3: '.advice[role=alert] .row button:last-child', 4: 'header .boardname small span' })
  }

  if (only.includes('assistant-entwurf')) {
    if (!(await js<boolean>(`const b = document.querySelector('.assist button.aicon[title^="Neue Platine entwerfen"]'); b?.click(); await new Promise(r => setTimeout(r, 600)); return !!document.querySelector('.entwurfdlg')`))) throw new Error('Knopf „Neue Platine entwerfen“ fehlt')
    // ohne Sprachmodell (leere Wahl) und mit dem Fertigungsordner im Temp-Ordner statt unter Dokumente
    const r = await js<{ ok: boolean; error?: string }>(`return await window.boardlab.chat.entwurfStart(${JSON.stringify(TEXT)}, '', ${JSON.stringify(join(tmp, 'fertigung'))})`)
    if (!r.ok) throw new Error('Entwurf startet nicht: ' + r.error)
    const t0 = Date.now(), asked: string[] = []
    while (Date.now() - t0 < 8 * 60000) {
      if (await js<boolean>(`return !!document.querySelector('.entwurfdlg .echoose')`)) { asked.push('Mitdenken'); await click('.entwurfdlg .echoose .aaskopts button', 'Übernehmen'); await sleep(1000); continue }
      const st = await js<{ ask: string; opts: string[]; running: boolean }>(`const d = document.querySelector('.entwurfdlg'); const a = d?.querySelector('.aask');
        return { ask: a ? a.innerText.split('\\n')[0] : '', opts: a ? [...a.querySelectorAll('.aaskopts button')].map(b => b.textContent) : [], running: !!d?.querySelector('.abusy') || !!a }`)
      if (st.ask) {
        // fehlt im Baukasten: ohne den Punkt weiterbauen; Plan freigeben; sonst die erste Möglichkeit
        const pick = st.opts.find(o => /^Ohne das weiterbauen/.test(o)) ?? st.opts.find(o => /^(Ja|So bauen|4 Lagen)/i.test(o)) ?? st.opts.find(o => !/^(Abbrechen|Anforderung ändern)/.test(o))
        asked.push(`${st.ask} → ${pick ?? '(keine Wahl)'}`)
        if (!pick) throw new Error('Rückfrage ohne passende Antwort: ' + st.ask)
        await click('.entwurfdlg .aaskopts button', pick); await sleep(800); continue
      }
      if (!st.running && Date.now() - t0 > 5000) break
      await sleep(1500)
    }
    console.log(`  Entwurf: ${((Date.now() - t0) / 1000).toFixed(0)} s\n  ${asked.join('\n  ')}`)
    const cov = await js<string>(`return document.querySelector('.entwurfdlg [data-entwurf-coverage]')?.dataset.entwurfCoverage ?? ''`)
    if (cov !== 'teilweise') throw new Error('Der Lauf endete nicht mit teilweiser Abdeckung: ' + await js<string>(`return document.querySelector('.entwurfdlg')?.innerText.slice(-600) ?? ''`))
    // das fertige Fenster ist höher als das übliche Bild: für diese Aufnahme ein höheres Fenster, damit nichts abgeschnitten ist
    const HE = 1280
    await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: HE, deviceScaleFactor: 1, mobile: false })
    await js(`await new Promise(r => setTimeout(r, 800)); const d = document.querySelector('.entwurfdlg'); d.scrollTop = d.scrollHeight; await new Promise(r => setTimeout(r, 500)); return 1`)
    await shot('assistant-entwurf', { 1: '.entwurfdlg .ephases', 2: '.entwurfdlg .ebig', 3: '.entwurfdlg .eparts', 4: '.entwurfdlg [data-entwurf-coverage]', 5: '.entwurfdlg .anote:not([data-entwurf-coverage])', 6: '.entwurfdlg .dlgbtns button.left' }, HE)
  }
} catch (e) { failed++; console.log('FEHLER  ' + (e as Error).message) } finally {
  app.kill(); await sleep(1500)
  try { rmSync(tmp, { recursive: true, force: true }) } catch { /* noch gesperrt: Windows räumt den Temp-Ordner selbst */ }
}
process.exit(failed ? 1 : 0)
