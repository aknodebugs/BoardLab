// Firmware in der gebauten Desktop-App ausprobieren wie ein Nutzer: Controller anklicken, Code einfügen, hineinziehen, Ordner, fertiges
// Programm, falsche Dateien, arduino-cli, Momentaufnahme.   npx electron-vite build && npx tsx tools/firmware-app-smoke.ts [bildordner]
// Läuft mit eigenem Profil und eigenem Datenordner; die Platine ist erzeugt.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { saveProject } from '../src/core/edit/project'
import { zweiController } from '../tests/fixtures/firmware/zweiController'
import { Bau } from '../tests/golden/kit'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), shots = process.argv[2], PORT = 9341, dir = mkdtempSync(join(tmpdir(), 'fw-smoke-')), sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }

/** Dimmer mit ATmega328P: Regler an A0, MOSFET mit Last an Pin 9, Status-LED an Pin 13, Taster an Pin 2 */
const m = new Bau('Dimmer', 70, 46)
m.put('MCU', 'U1', 24, 20, '- - GND +5V GND +5V X1 X2 - - - - GATE - - - LED_S +5V - +5V GND - REGLER - - - - - RESET - - TASTER')
  .put('QUARZ=16MHz', 'Y1', 24, 32, 'X1 GND X2 GND').put('C=22pF', 'C1', 19, 32, 'X1 GND').put('C=22pF', 'C2', 29, 32, 'X2 GND').put('C=100nF', 'C3', 14, 20, '+5V GND')
  .put('R=10k', 'R1', 14, 12, '+5V RESET').put('R=100', 'R2', 42, 20, 'GATE G').put('R=10k', 'R3', 42, 24, 'G GND').put('NMOS=AO3400A', 'Q1', 48, 22, 'G GND LAST').put('R1206=22R', 'R4', 56, 20, '+5V LAST')
  .put('R=1k', 'R5', 42, 12, 'LED_S LS').put('LED=gruen', 'D1', 48, 12, 'GND LS').put('R=10k', 'R6', 34, 38, '+5V REGLER').put('R=10k', 'R7', 40, 38, 'REGLER GND').put('KL', 'J1', 60, 36, '+5V GND')
const datei = join(dir, 'dimmer.boardlab'); writeFileSync(datei, saveProject(m.fertig()))
const zwei = join(dir, 'zwei.boardlab'); writeFileSync(zwei, saveProject(zweiController()))
const FIX = join(root, 'tests/fixtures/firmware'), b64 = (f: string) => readFileSync(join(FIX, f)).toString('base64')
if (shots) mkdirSync(shots, { recursive: true })

const env: NodeJS.ProcessEnv = { ...process.env, BOARDLAB_HOME: join(dir, 'heim'), APPDATA: join(dir, 'appdata'), LOCALAPPDATA: join(dir, 'localappdata'), BOARDLAB_LIVE_FILE: 'aus' }; delete env.ELECTRON_RUN_AS_NODE; mkdirSync(env.LOCALAPPDATA!, { recursive: true }); mkdirSync(env.APPDATA!, { recursive: true })
const app = spawn(join(root, 'node_modules/electron/dist/electron.exe'), ['.', datei, `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(dir, 'profil')}`], { cwd: root, env, stdio: 'ignore' })
try {
  let ws!: WebSocket
  for (let i = 0; i < 80 && !ws; i++) { await sleep(500); try { const p = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[]).find(x => x.type === 'page'); if (p) { const w = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, j) => { w.onopen = r; w.onerror = j }); ws = w } } catch { /* noch nicht bereit */ } }
  let id = 0; type R = { result?: { result?: { value?: unknown }; exceptionDetails?: { exception?: { description?: string } }; data?: string } }
  const offen = new Map<number, (v: R) => void>(), fehler: string[] = []
  ws.onmessage = e => { const x = JSON.parse(String(e.data)); if (x.id) { offen.get(x.id)?.(x); offen.delete(x.id) } else if (x.method === 'Runtime.exceptionThrown') fehler.push(JSON.stringify(x.params.exceptionDetails).slice(0, 400)) }
  const cdp = (method: string, params: Record<string, unknown> = {}) => new Promise<R>(r => { const n = ++id; offen.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) })
  const js = async <T>(x: string): Promise<T> => { const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${x} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'Fehler in der Seite'); return r.result?.result?.value as T }
  const bis = async (x: string, ms = 30000) => { for (let t = 0; t < ms; t += 250) { if (await js<boolean>(`return !!(${x})`)) return true; await sleep(250) } return false }
  const groesse = (w: number, h: number) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
  const bild = async (name: string) => { if (!shots) return; await sleep(500); const s = await cdp('Page.captureScreenshot', { format: 'png' }); if (s.result?.data) writeFileSync(join(shots, name), Buffer.from(s.result.data, 'base64')) }
  const klick = (text: string, wo = 'body') => js<boolean>(`const b = [...document.querySelectorAll(${JSON.stringify(wo)} + ' button')].find(x => x.getClientRects().length && x.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); await new Promise(r => setTimeout(r, 400)); return !!b`)
  /** Dateien auf die Karte (oder das Fenster) fallen lassen */
  const zieh = (l: [name: string, daten: string][], wo = '.fwbox') => js(`const d = new DataTransfer(); for (const [n, s] of ${JSON.stringify(l)}) d.items.add(new File([Uint8Array.from(atob(s), c => c.charCodeAt(0))], n)); const z = document.querySelector(${JSON.stringify(wo)}) ?? document.querySelector('.app'); for (const t of ['dragover', 'drop']) z.dispatchEvent(new DragEvent(t, { dataTransfer: d, bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 600))`)
  const karte = () => js<string>(`return document.querySelector('.fwbox')?.innerText ?? ''`)
  await cdp('Runtime.enable'); await cdp('Page.enable'); await groesse(1440, 900)
  ok(await bis(`document.querySelector('nav.rail button.step') && /Dimmer/.test(document.body.innerText)`, 60000), 'Platine geöffnet')
  await js(`for (const b of document.querySelectorAll('.dlgback button')) if (/Später|Schließen|Verstanden|Überspringen/.test(b.textContent)) b.click(); await new Promise(r => setTimeout(r, 500))`)

  // Ansicht: Controller wählen, von dort zur Firmware
  await js(`[...document.querySelectorAll('nav.rail button.step')].find(b => b.dataset.label === 'Ansicht')?.click(); await new Promise(r => setTimeout(r, 1500))`)
  await klick('3D-Modelle', '.vptabs').catch(() => false)
  await js(`const t = [...document.querySelectorAll('.vptabs button')]; t[t.length - 1].click(); await new Promise(r => setTimeout(r, 500)); [...document.querySelectorAll('aside button.item')].find(x => /U1/.test(x.textContent))?.click(); await new Promise(r => setTimeout(r, 500)); t[0].click(); await new Promise(r => setTimeout(r, 500))`)
  await bild('fw-1-ansicht.png'); ok(await klick('Firmware …', 'aside'), 'In der Ansicht: am gewählten Controller steht „Firmware …“')
  ok(await bis(`document.querySelector('.fwbox .fwdrop')`), 'führt zur leeren Ablagefläche'); ok(/U1 · ATmega328P/.test(await karte()), 'Karte nennt den Controller'); await bild('fw-2-leer.png')
  await groesse(1280, 640); await bild('fw-2-leer-klein.png'); await groesse(1440, 900)

  // Einfügen
  const code = readFileSync(join(FIX, 'sketche/dimmer/dimmer.ino'), 'utf8')
  await js(`const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(code)}); document.querySelector('.fwdrop').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 500))`)
  ok(await js(`return document.querySelector('.fwbox textarea')?.value.includes('analogWrite')`), 'Strg+V übernimmt den Sketch'); ok(/wird mitgerechnet/.test(await karte()), 'und rechnet ihn mit')
  await klick('Momentaufnahme'); ok(await bis(`/127/.test(document.querySelector('pre.serial')?.innerText ?? '')`, 60000), 'Momentaufnahme: serielle Ausgabe 127'); await bild('fw-3-quelltext.png')
  await groesse(1280, 640); await js(`document.querySelector('aside').scrollTop = 0`); await bild('fw-3-quelltext-klein.png'); await groesse(1440, 900)

  // Fertiges Programm
  await zieh([['dimmer.hex', b64('programme/m328-dimmer.hex')]], '.app'); ok(await bis(`/dimmer\\.hex/.test(document.querySelector('.fwdatei')?.innerText ?? '')`), 'HEX irgendwo ins Fenster gezogen: übernommen, Projekt bleibt offen')
  ok(/AVR-Emulation, taktgenau/.test(await karte()) && /Quarz Y1/.test(await karte()), 'nennt Kern und Takt mit Herkunft'); await klick('Momentaufnahme'); await sleep(300)
  ok(await bis(`!/Rechne …/.test(document.querySelector('aside').innerText) && /127/.test(document.querySelector('pre.serial')?.innerText ?? '')`, 60000), 'das Programm läuft auf der Schaltung'); await js(`document.querySelector('aside').scrollTop = 0`); await bild('fw-4-programm.png')
  await js(`const p = document.querySelector('pre.serial'); p.scrollIntoView({ block: 'center' })`); await bild('fw-5-verlauf.png'); await js(`document.querySelector('aside').scrollTop = 0`)

  // Unpassendes
  const esp = new Uint8Array(5000); esp.set([0xe9, 3, 2, 0x20]); esp[12] = 9; await zieh([['firmware.bin', Buffer.from(esp).toString('base64')]]); ok(/ESP32-S3/.test(await karte()) && /\.ino/.test(await karte()), 'ESP-Datei: abgelehnt mit Grund, das bisherige Programm bleibt'); await bild('fw-6-abgelehnt.png'); await klick('Verstanden', '.fwbox')
  await zieh([['mega.elf', Buffer.from('kein ELF').toString('base64')]]); ok(/Nicht übernommen|Hinweis/.test(await karte()), 'kaputte Datei: Meldung statt Absturz'); await klick('Verstanden', '.fwbox')

  // Mehrere Dateien, Fehler mit Ort
  const t = (s: string) => Buffer.from(s).toString('base64'); await zieh([['lampe.ino', t('#include "pins.h"\nvoid setup() { pinMode(LED, OUTPUT); }\nvoid loop() { digitalWrite(LED, HIGH); delay(3); digitalWrite(LED, LOW); delay(3); }\n')], ['pins.h', t('#pragma once\n#define LED 13\nint kaputt = ;\n')]])
  ok(/pins\.h, Zeile 3/.test(await karte()), 'Fehler nennt die ursprüngliche Datei und Zeile'); await bild('fw-7-fehler.png')
  await zieh([['lampe.ino', t('#include "pins.h"\nvoid setup() { pinMode(LED, OUTPUT); }\nvoid loop() { digitalWrite(LED, HIGH); delay(3); digitalWrite(LED, LOW); delay(3); }\n')], ['pins.h', t('#pragma once\n#define LED 13\n')]])
  ok(/wird mitgerechnet/.test(await karte()), 'zwei Dateien zusammen übernommen')

  // Arduino-Umgebung, wenn vorhanden
  if (await klick('Arduino-Umgebung', '.fwbox')) {
    await bis(`!/wird gesucht/.test(document.querySelector('.fwbox').innerText)`)
    if (/nicht nutzbar/.test(await karte())) console.log('  (arduino-cli nicht nutzbar: übersprungen)')
    else { await klick('Übersetzen', '.fwbau'); ok(await bis(`/^Übersetzt/.test(document.querySelector('.fwbau')?.innerText ?? '') && /AVR-Emulation/.test(document.querySelector('.fwbox').innerText)`, 120000), 'mit arduino-cli übersetzt, danach läuft das Programm'); await bild('fw-8-arduino.png'); await klick('Momentaufnahme'); await sleep(2500); await bild('fw-9-blinken.png') }
  }
  // Zweite Platine mit zwei Controllern: Pico-Modul und ATmega
  await js(`const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(${JSON.stringify(readFileSync(zwei).toString('base64'))}), c => c.charCodeAt(0))], 'zwei.boardlab')); for (const t of ['dragover', 'drop']) document.querySelector('.app').dispatchEvent(new DragEvent(t, { dataTransfer: d, bubbles: true, cancelable: true }))`)
  for (let i = 0; i < 20 && !(await js<boolean>(`return /Zwei Controller/.test(document.querySelector('header').innerText)`)); i++) { await sleep(500); await js(`for (const b of document.querySelectorAll('.dlgback button')) if (/Nicht speichern|Verwerfen|Öffnen|Weiter/.test(b.textContent)) { b.click(); break }`) }
  await js(`[...document.querySelectorAll('nav.rail button.step')].find(b => b.dataset.label === 'Messen')?.click(); await new Promise(r => setTimeout(r, 1500))`)
  await js(`[...document.querySelectorAll('aside button')].find(b => /^Firmware/.test(b.textContent.trim()))?.click(); await new Promise(r => setTimeout(r, 800))`)
  ok(/U1 · Raspberry Pi Pico/.test(await js(`return document.querySelector('.fwchip select')?.innerText ?? ''`)) && /\.uf2/.test(await karte()), 'zwei Controller zur Wahl, für den Pico wird .uf2 angeboten')
  await zieh([['blinken.uf2', b64('programme/rp2040-blinken.uf2')]]); ok(/RP2040-Emulation/.test(await karte()) && /im Flash/.test(await karte()), 'UF2 übernommen'); await klick('Momentaufnahme')
  ok(await bis(`!/Rechne …/.test(document.querySelector('aside').innerText) && !!document.querySelector('aside canvas, aside svg.scope, aside .scope')`, 90000), 'Programm des Pico läuft auf der Schaltung'); await js(`document.querySelector('aside').scrollTop = 0`); await bild('fw-10-pico.png')
  await js(`const s = document.querySelector('.fwchip select'); if (!s) return; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'U2'); s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 800))`)
  ok(/läuft hier nicht|ATmega/.test(await karte()), 'auf den ATmega umgestellt: Die Pico-Datei läuft dort nicht, mit Grund'); await bild('fw-11-anderer.png')
  ok(!fehler.length, `keine Ausnahme in der Oberfläche ${fehler[0] ?? ''}`)
  ws.close()
} finally { app.kill(); await sleep(1500); try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) } catch { console.log(`  (Temp-Ordner bleibt liegen: ${dir})`) } }
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
