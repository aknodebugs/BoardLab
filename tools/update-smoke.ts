// Probelauf der Update-Funktion in der gebauten Desktop-App gegen einen nachgestellten GitHub-Server
// (tools/update-feed.mjs). Installiert nichts: BOARDLAB_UPDATE_DRYRUN=1. Nimmt dabei die Hilfe-Bilder auf.
//   npx electron-vite build && npx tsx tools/update-smoke.ts [--no-shots]
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = !process.argv.includes('--no-shots')
const HELP = join(root, 'src/renderer/public/help'), DOCS = join(root, 'docs/img')
const FEED = 9450, W = 1440, H = 960
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

// ---------- nachgestellter Server: 24 MB, gebremst, damit der Fortschritt sichtbar ist
const feedLog: string[] = []
const feed = spawn(process.execPath, [join(root, 'tools/update-feed.mjs'), '--port', String(FEED), '--version', '0.2.0', '--slow', '22', '--size', String(24 * 1048576)], { stdio: ['ignore', 'pipe', 'inherit'] })
feed.stdout!.on('data', d => feedLog.push(...String(d).split('\n').filter(Boolean)))
for (let i = 0; i < 40 && !feedLog.some(l => l.startsWith('Update-Server bereit')); i++) await sleep(150)

interface Cdp { js<T>(expr: string): Promise<T>; cdp(method: string, params?: Record<string, unknown>): Promise<{ result?: { data?: string } }>; close(): void }
async function launch(data: string, env: Record<string, string>, port: number): Promise<{ app: ChildProcess; c: Cdp }> {
  const e: NodeJS.ProcessEnv = { ...process.env, ...env }; delete e.ELECTRON_RUN_AS_NODE
  delete e.GH_TOKEN; delete e.GITHUB_TOKEN; delete e.BOARDLAB_GITHUB_TOKEN
  const app = spawn(join(root, 'node_modules/electron/dist/electron.exe'), ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${data}`, '--no-sandbox'], { cwd: root, env: e, stdio: 'ignore' })
  let ws!: WebSocket
  for (let i = 0; i < 60; i++) {
    await sleep(400)
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[]
      const p = pages.find(x => x.type === 'page'); if (!p) continue
      ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j }); break
    } catch { /* noch nicht bereit */ }
  }
  let id = 0
  const pending = new Map<number, (v: { result?: { result?: { value?: unknown }; exceptionDetails?: unknown; data?: string } }) => void>()
  ws.onmessage = ev => { const m = JSON.parse(String(ev.data)); pending.get(m.id)?.(m); pending.delete(m.id) }
  const cdp = (method: string, params: Record<string, unknown> = {}) => new Promise<{ result?: { result?: { value?: unknown }; exceptionDetails?: unknown; data?: string } }>(r => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) })
  const js = async <T>(expression: string) => { const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value as T }
  await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false })
  return { app, c: { js, cdp: cdp as Cdp['cdp'], close: () => ws.close() } }
}

const HELPERS = `
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const shown = e => !!e && e.getClientRects().length > 0;
  const all = (s, root = document) => [...root.querySelectorAll(s)];
  const btn = (text, scope = 'body') => all(scope + ' button').find(b => shown(b) && b.textContent.trim().startsWith(text));
  const box = els => { els = els.filter(shown); if (!els.length) return null; const rs = els.map(e => e.getBoundingClientRect());
    const x0 = Math.max(0, Math.min(...rs.map(r => r.left))), y0 = Math.max(0, Math.min(...rs.map(r => r.top))), x1 = Math.min(innerWidth, Math.max(...rs.map(r => r.right))), y1 = Math.min(innerHeight, Math.max(...rs.map(r => r.bottom)));
    return x1 > x0 && y1 > y0 ? [Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)] : null };
  const q = s => box(all(s));
`
const status = (c: Cdp) => c.js<{ phase: string; offer?: { version: string; notes: { version: string }[] }; steps?: { id: string; state: string; detail?: string }[]; log: { text: string }[]; progress?: { received: number; total: number }; justUpdated?: unknown; failed?: unknown; error?: string }>('return await window.boardlab.update.status()')
async function waitFor(c: Cdp, cond: string, ms = 20000) {
  for (let t = 0; t < ms; t += 200) { if (await c.js<boolean>(`${HELPERS} return !!(${cond})`)) return true; await sleep(200) }
  return false
}
/** Bild + Markierungen für Hilfe (src/renderer/public/help) und Anleitung (docs/img, mit Nummern) */
async function shot(c: Cdp, name: string, marksExpr: string) {
  if (!SHOTS) return
  const marks = await c.js<Record<string, number[] | null>>(`${HELPERS} return ${marksExpr}`)
  await sleep(300)
  const a = await c.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 88 })
  writeFileSync(join(HELP, name + '.jpg'), Buffer.from(a.result!.data!, 'base64'))
  const metaFile = join(HELP, 'shots.json')
  const meta = JSON.parse(readFileSync(metaFile, 'utf8'))
  meta[name] = { w: W, h: H, marks: Object.fromEntries(Object.entries(marks).filter(([, r]) => r)) }
  writeFileSync(metaFile, JSON.stringify(meta, null, 1))
  await c.js(`const m = ${JSON.stringify(marks)}; for (const [k, r] of Object.entries(m)) { if (!r) continue;
    const d = document.createElement('div'); d.className = 'docmark'; d.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;border:2.5px solid #ff7a1a;border-radius:7px;box-shadow:0 0 0 2px #0008;left:' + (r[0] - 3) + 'px;top:' + (r[1] - 3) + 'px;width:' + (r[2] + 6) + 'px;height:' + (r[3] + 6) + 'px';
    const n = document.createElement('b'); n.textContent = k; n.style.cssText = 'position:absolute;left:-13px;top:-13px;width:26px;height:26px;border-radius:50%;background:#ff7a1a;color:#111;font:700 15px/26px system-ui;text-align:center;box-shadow:0 2px 6px #000a';
    d.appendChild(n); document.body.appendChild(d) } return 1`)
  await sleep(250)
  const b = await c.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 84 })
  mkdirSync(DOCS, { recursive: true })
  writeFileSync(join(DOCS, name + '.jpg'), Buffer.from(b.result!.data!, 'base64'))
  await c.js(`document.querySelectorAll('.docmark').forEach(e => e.remove()); return 1`)
  console.log(`  Bild ${name}: ${Object.values(marks).filter(Boolean).length} Markierungen`)
}

const data = mkdtempSync(join(tmpdir(), 'boardlab-upd-'))
const dl = join(data, 'updates')
const env = { BOARDLAB_UPDATE_API: `http://127.0.0.1:${FEED}`, BOARDLAB_UPDATE_CURRENT: '0.1.0', BOARDLAB_UPDATE_DRYRUN: '1', BOARDLAB_UPDATE_DIR: dl, BOARDLAB_UPDATE_DELAY: '1200' }
let run: { app: ChildProcess; c: Cdp } | null = null
try {
  console.log('Start: Suche und Meldung')
  run = await launch(data, env, 9341)
  let c = run.c
  ok(await waitFor(c, `document.querySelector('.dlg.upd h2')?.textContent.includes('0.2.0 ist da')`), 'Meldung „BoardLab 0.2.0 ist da" öffnet sich beim Start von selbst')
  let s = await status(c)
  ok(s.offer?.notes.map(n => n.version).join() === '0.2.0,0.1.5', `Changelog: 0.2.0 und die Zwischenversion 0.1.5, kein Entwurf (${s.offer?.notes.map(n => n.version).join()})`)
  const notesText = await c.js<string>(`return document.querySelector('.ulog.notes')?.innerText ?? ''`)
  ok(/Update-Funktion/.test(notesText) && /Sicherung/.test(notesText) && !/darf nie/.test(notesText), 'Changelog im Fenster lesbar (Überschriften, Listen, fett)')
  ok(await c.js<boolean>(`return [...document.querySelectorAll('.dlg.upd button')].some(b => b.textContent === 'Später') && [...document.querySelectorAll('.dlg.upd button')].some(b => b.textContent === 'Jetzt aktualisieren')`), 'Knöpfe „Jetzt aktualisieren" und „Später"')
  ok(await c.js<boolean>(`return document.querySelector('header .uchip')?.textContent === 'Update 0.2.0'`), 'Kopfzeile zeigt „Update 0.2.0"')
  await shot(c, 'update-offer', `{ 1: q('.dlg.upd h2, .dlg.upd > .hint:first-of-type'), 2: q('.ulog.notes'), 3: box([btn('Jetzt aktualisieren', '.dlg.upd'), btn('Später', '.dlg.upd')]), 4: box([btn('Diese Version', '.dlg.upd')]), 5: q('.uset summary') }`)

  console.log('Später, dann über die Kopfzeile wieder öffnen')
  await c.js(`${HELPERS} btn('Später', '.dlg.upd').click(); return 1`)
  ok(await waitFor(c, `!document.querySelector('.dlg.upd')`, 3000), '„Später" schließt die Meldung')
  // ungespeicherte Arbeit anlegen: neuer Entwurf mit einem Baustein
  await c.js(`${HELPERS} btn('Neu', 'header').click(); await sleep(600); btn('Entwurf mit', '.dlg').click(); await sleep(1500);
    btn('Baustein', '.viewbar').click(); await sleep(600); btn('In den Schaltplan setzen', 'aside').click(); await sleep(2500); return 1`)
  ok(await c.js<boolean>(`return !!document.querySelector('.boardname .dirty')`), 'ungespeicherte Änderungen offen (Punkt am Projektnamen)')
  await c.js(`${HELPERS} btn('Update 0.2.0', 'header').click(); return 1`)
  ok(await waitFor(c, `document.querySelector('.dlg.upd')`, 3000), 'Klick auf „Update 0.2.0" öffnet sie wieder')

  console.log('Laden mit Fortschritt, Abbrechen, Fortsetzen')
  await c.js(`${HELPERS} btn('Jetzt aktualisieren', '.dlg.upd').click(); return 1`)
  ok(await waitFor(c, `document.querySelector('.usteps li.run') && document.querySelector('.ubar i')`, 5000), 'Schrittliste und Fortschrittsbalken erscheinen')
  await sleep(2500)
  s = await status(c)
  const pct = s.progress ? s.progress.received / s.progress.total : 0
  ok(s.phase === 'working' && pct > 0.05 && pct < 0.9, `lädt (${Math.round(pct * 100)} %)`)
  const nums = await c.js<string>(`return document.querySelector('.unums')?.innerText ?? ''`)
  ok(/%/.test(nums) && /MB von/.test(nums) && /MB\/s/.test(nums) && /noch etwa/.test(nums), `Anzeige: ${nums.replace(/\s+/g, ' ')}`)
  await shot(c, 'update', `{ 1: q('header .uchip'), 2: q('.usteps'), 3: q('.uprog'), 4: q('.ulog.lines'), 5: box([btn('Abbrechen', '.dlg.upd'), btn('Im Hintergrund', '.dlg.upd')]) }`)
  await c.js(`${HELPERS} btn('Abbrechen', '.dlg.upd').click(); return 1`)
  await sleep(800)
  s = await status(c)
  const part = existsSync(dl) ? readdirSync(dl) : []
  ok(s.phase === 'available' && part.some(f => f.endsWith('.part')), `Abbrechen: zurück zur Meldung, ${part.join(', ')} bleibt liegen`)
  await c.js(`${HELPERS} btn('Jetzt aktualisieren', '.dlg.upd').click(); return 1`)
  await sleep(1500)
  s = await status(c)
  ok(s.log.some(l => /Setze den Download bei/.test(l.text)), 'zweiter Versuch setzt den Download fort')
  ok(await waitFor(c, `document.querySelector('.dlg.upd h2')?.textContent.includes('liegt bereit')`, 40000), 'Download fertig, geprüft, bereit')
  s = await status(c)
  const st = Object.fromEntries((s.steps ?? []).map(x => [x.id, x.state + (x.detail ? ': ' + x.detail : '')]))
  console.log('  ' + JSON.stringify(st))
  ok(st.download?.startsWith('done') && /SHA-256/.test(st.verify ?? '') && st.save?.startsWith('done') && st.install?.startsWith('skip'), 'Schritte: geladen ✓, geprüft (SHA-512 + SHA-256) ✓, gesichert ✓, Installieren übersprungen (Probelauf)')
  ok(/gesichert/.test(st.save ?? '') && existsSync(join(data, 'sicherung', 'stand.boardlab')), 'ungespeicherte Arbeit vor dem Neustart in die Sicherung geschrieben')
  ok(existsSync(join(dl, 'BoardLab-Setup-0.2.0.exe')) && !readdirSync(dl).some(f => f.endsWith('.part')), 'Installer liegt geprüft unter seinem richtigen Namen bereit')
  await shot(c, 'update-ready', `{ 1: q('.usteps'), 2: q('.ulog.lines') }`)
  ok(!feedLog.some(l => /MIT SCHLÜSSEL/.test(l)), 'kein Abruf mit Schlüssel am Dateispeicher')
  ok(feedLog.filter(l => l.startsWith('DATEI 1')).some(l => /bytes=\d+-/.test(l)), 'Fortsetzen per Teilabruf (Range) am Dateispeicher')
  await c.js(`${HELPERS} btn('Schließen', '.dlg.upd').click(); return 1`)
  ok(await c.js<boolean>(`return document.querySelector('header .uchip')?.textContent === 'Update geladen'`), 'Kopfzeile: „Update geladen"')
  c.close(); run.app.kill(); run = null
  await sleep(1200)

  console.log('Nach dem Update: Rückmeldung mit Änderungen')
  // so, wie install() ihn vor dem Start des Installers schreibt
  writeFileSync(join(data, 'update-pending.json'), JSON.stringify({ from: '0.1.0', to: '0.2.0', file: join(dl, 'BoardLab-Setup-0.2.0.exe'), time: Date.now(), notes: s.offer?.notes ?? [], silent: true, saved: true }))
  run = await launch(data, { ...env, BOARDLAB_UPDATE_CURRENT: '0.2.0' }, 9342)
  c = run.c
  ok(await waitFor(c, `document.querySelector('.dlg.upd h2')?.textContent.includes('jetzt auf 0.2.0')`), '„BoardLab ist jetzt auf 0.2.0" mit Änderungen')
  ok(/Wiederherstellen bereit/.test(await c.js<string>(`return document.querySelector('.dlg.upd .hint')?.textContent ?? ''`)) && await c.js<boolean>(`return !!document.querySelector('.advice.restore')`), 'Hinweis auf die gesicherte Arbeit, und die Startseite bietet sie zum Wiederherstellen an')
  ok(!existsSync(join(data, 'update-pending.json')) && !existsSync(dl), 'Merker und geladener Installer sind aufgeräumt')
  await shot(c, 'update-done', `{ 1: q('.dlg.upd h2'), 2: q('.ulog.notes') }`)
  await c.js(`${HELPERS} btn('Weiter', '.dlg.upd').click(); return 1`)
  await sleep(2500)
  s = await status(c)
  ok(!s.justUpdated && s.phase === 'none', `danach: aktuell (${s.phase}), Meldung erscheint nicht noch einmal`)
  c.close(); run.app.kill(); run = null
  await sleep(1200)

  console.log('Update nicht installiert: Hinweis mit Ausweg')
  writeFileSync(join(data, 'update-pending.json'), JSON.stringify({ from: '0.1.0', to: '0.2.0', file: join(data, 'fehlt.exe'), time: Date.now(), notes: [], silent: true }))
  run = await launch(data, { ...env, BOARDLAB_UPDATE_OFF: '1' }, 9343)
  c = run.c
  ok(await waitFor(c, `document.querySelector('.dlg.upd h2')?.textContent.includes('nicht installiert')`), '„Das Update auf 0.2.0 wurde nicht installiert"')
  ok(await c.js<boolean>(`${HELPERS} return !!btn('Installer mit Oberfläche', '.dlg.upd')`), 'Knopf „Installer mit Oberfläche starten"')
  await c.js(`${HELPERS} btn('Installer mit Oberfläche', '.dlg.upd').click(); await sleep(500); return 1`)
  ok(/nicht mehr vor/.test(await c.js<string>(`return document.querySelector('.dlg.upd .uerr')?.textContent ?? ''`)), 'fehlt der Installer: verständliche Meldung statt Absturz')
  c.close(); run.app.kill(); run = null
  await sleep(1200)

  console.log('Kein Internet / GitHub nicht erreichbar: still')
  run = await launch(data, { ...env, BOARDLAB_UPDATE_API: 'http://127.0.0.1:9' }, 9344)
  c = run.c
  await sleep(4500)
  s = await status(c)
  ok(s.phase === 'offline' && !(await c.js<boolean>(`return !!document.querySelector('.dlg.upd')`)), `ohne Verbindung: keine Meldung, Zustand „${s.phase}"`)
} finally {
  run?.c.close(); run?.app.kill(); feed.kill()
  await sleep(800)
  rmSync(data, { recursive: true, force: true })
}
console.log(failed ? `\n${failed} Fehler` : '\nUpdate-Probelauf: alles in Ordnung')
process.exit(failed ? 1 : 0)
