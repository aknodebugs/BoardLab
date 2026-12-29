// Schalter „Online-Abfragen ausschalten": kein einziger Zugriff aufs Netz, Geladenes bleibt nutzbar, und der Grund steht dabei.
//   npx tsx tests/offline.ts
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gapReason, emptyAnswers, type BomPriceLine } from '../src/core/export/bomPrice'
import { datasheetFile, easyedaBlocked, handleExt, resetEasyedaThrottle, type ExtCtx } from '../src/net/ext'
import { assertOnline, isOffline, offlineNow, OfflineError, setOffline, shareSwitch, useOfflineFile, whileOnline } from '../src/net/offline'
import { readSettings, updateSettings } from '../src/net/settings'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const dir = mkdtempSync(join(tmpdir(), 'boardlab-offline-')), file = join(dir, 'BoardLab', 'settings.json'), ctx: ExtCtx = { libDir: dir, settingsFile: file }
const real = globalThis.fetch, webs = [http.get, https.get] as const, appData = process.env.APPDATA, home = process.env.BOARDLAB_HOME
let calls = 0
const trap = (() => { calls++; throw new Error('Netzzugriff') }) as never
globalThis.fetch = (async () => { calls++; throw new TypeError('fetch failed') }) as typeof fetch; http.get = trap; https.get = trap
const ask = async (r: string, method = 'GET', body = '') => { const x = await handleExt(method, r, body, ctx); return { status: x.status, j: (typeof x.body === 'string' ? JSON.parse(x.body) : {}) as Record<string, never> & { error?: string } } }
const set = (o: object) => ask('/settings', 'POST', JSON.stringify(o))
try {
  mkdirSync(join(dir, 'BoardLab')); updateSettings(file, s => { s.freeroutingPath = 'C:/x.jar'; s.digikeyId = 'id'; s.digikeySecret = 'geheim' })
  ok((await ask('/status')).j.offline === false && !isOffline(join(dir, 'fehlt.json')), 'ohne Einstellung ist alles an')
  await ask('/part?code=C1'); ok(calls > 0, `eingeschaltet wird gefragt (${calls})`)

  ok((await set({ offline: true })).j.offline === true && (await ask('/status')).j.offline === true, 'ausschalten')
  const kept = readSettings(file); ok(kept.freeroutingPath === 'C:/x.jar' && kept.digikeySecret === 'geheim', 'andere Einstellungen bleiben')
  calls = 0
  const put = (f: string, t: string, days = 0) => { const p = join(dir, f); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); if (days) utimesSync(p, new Date(Date.now() - days * 864e5), new Date(Date.now() - days * 864e5)) }
  const routes = ['/part?code=C1', '/search?q=lm358', '/jlc/stock', '/jlc/stock?refresh=1', '/model?uuid=' + 'a'.repeat(32), '/pdf?code=C1', '/pdf?url=' + encodeURIComponent('https://www.ti.com/a.pdf'), '/datasheet?code=C1', '/digikey?q=lm358']
  for (const r of routes) { const x = await ask(r); ok(x.status !== 200 && /ausgeschaltet/.test(x.j.error ?? ''), `${r.split('?')[0]}: ${x.j.error}`) }
  ok(/ausgeschaltet/.test((await set({ digikeyId: 'a', digikeySecret: 'b' })).j.error ?? '') && readSettings(file).digikeyId === 'id', 'DigiKey-Zugang wird nicht geprüft und nicht ersetzt')
  const t0 = Date.now(), many = await ask('/jlc/parts?codes=' + Array.from({ length: 12 }, (_, i) => 'C' + (10 + i)).join()); ok(many.j.offline as unknown === true && (many.j.failed as string[]).length === 12 && Date.now() - t0 < 1500, 'zwölf Nummern: sofort beantwortet, als offline gekennzeichnet')
  ok(!easyedaBlocked(), 'die Drossel von EasyEDA bleibt unberührt')
  ok(await datasheetFile(ctx, 'C1').then(() => '', e => (e as Error).message).then(t => /ausgeschaltet/.test(t)), 'Datenblatt öffnen nennt den Grund')

  // schon Geladenes
  put('online/jlc-parts/C3.json', JSON.stringify({ componentCode: 'C3', stockCount: 7 }), 30); put('datasheets/C9.pdf', '%PDF-1.4 x'); put('online/parts/C4.json', JSON.stringify({ lcsc: { productCode: 'C4' }, easyeda: null }), 30)
  const old = await ask('/jlc/parts?codes=C3'); ok((old.j.stale as Record<string, string>)?.C3?.length === 10 && !(old.j.failed as string[]).length, 'geladener Bestand gilt weiter, mit seinem Tag')
  ok((await ask('/pdf?code=C9')).status === 200 && !!(await ask('/part?code=C4')).j.stand, 'geladenes Datenblatt und geladene Teiledaten gehen')
  ok((await ask('/user/list')).status === 200 && (await ask('/route/status')).status === 200, 'was kein Netz braucht, läuft weiter')

  // die Werkzeuge für KI-Programme lesen dieselbe Datei
  process.env.APPDATA = dir; process.env.BOARDLAB_HOME = join(dir, 'ki')
  const { askStock, stockOff, OFF_NOTE } = await import('../src/mcp/stock')
  ok(stockOff() && Object.keys(await askStock(['C77'])).length === 0 && /nicht geprüft/.test(OFF_NOTE), 'KI-Werkzeuge: keine Abfrage, Hinweis „nicht geprüft"')
  const { Session } = await import('../src/mcp/session')
  const s = new Session(); s.newProject({ name: 'x', width: 30, height: 20 } as never)
  ok(!('note' in await s.askStock()), 'ohne Teile kein Hinweis')
  ok(calls === 0, `kein einziger Netzzugriff (${calls})`)

  // Einstellungsdatei nicht lesbar: im Zweifel geht nichts hinaus
  {
    // Store-Paket: Das KI-Programm sieht in AppData eine alte Kopie ohne Schalter, am gemeinsamen Ort steht der echte Stand
    const heim = join(dir, 'ki'), netz = join(heim, 'netz.json'), older = (f: string) => utimesSync(f, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000)); mkdirSync(heim, { recursive: true })
    writeFileSync(file, '{}'); writeFileSync(netz, '{"offline":true}'); calls = 0; ok(stockOff() && Object.keys(await askStock(['C77'])).length === 0 && calls === 0, 'alte Kopie der Einstellungen: Der gemeinsame Schalter gilt, kein Netzzugriff')
    writeFileSync(netz, '{ halb'); ok(isOffline(file), 'gemeinsamer Schalter beschädigt: aus')
    writeFileSync(netz, '{"offline":false}'); writeFileSync(file, '{ kaputt'); ok(!isOffline(file), 'dort steht „an": Eine kaputte alte Datei hält nichts fest')
    writeFileSync(file, '{"offline":true}'); older(netz); ok(isOffline(file), 'ein älteres BoardLab hat danach ausgeschaltet: aus'); older(file); writeFileSync(netz, '{"offline":false}'); ok(!isOffline(file), 'eine ältere Angabe „aus" ist überholt')
    writeFileSync(file, '{"freeroutingPath":"x"}'); setOffline(file, true); ok(isOffline(file) && readSettings(file).offline === true && readSettings(file).freeroutingPath === 'x' && /true/.test(readFileSync(netz, 'utf8')), 'Umlegen schreibt beide Stellen')
    setOffline(file, false); ok(!isOffline(file) && !('offline' in readSettings(file)), 'und wieder zurück'); rmSync(netz); writeFileSync(file, '{"offline":true}'); shareSwitch(file); ok(/true/.test(readFileSync(netz, 'utf8')), 'beim ersten Start kommt der bisherige Stand an den gemeinsamen Ort')
    writeFileSync(netz, '{"offline":false}'); older(netz); writeFileSync(file, '{"offline":true}'); shareSwitch(file); ok(/true/.test(readFileSync(netz, 'utf8')), 'älteres BoardLab hat ausgeschaltet: Der Start gibt es weiter')
    writeFileSync(file, '{"offline":true}'); older(file); writeFileSync(netz, '{"offline":false}'); updateSettings(file, s => { s.libraryDir = 'C:/y' }); ok(!isOffline(file) && readSettings(file).libraryDir === 'C:/y', 'überholtes „aus" wird durch Speichern nicht wieder gültig'); setOffline(file, true)
    ok((await ask('/settings', 'POST', '{"offline":"ja"}')).status === 400 && isOffline(file), 'unverständliche Angabe schaltet nichts ein')
    setOffline(file, true); rmSync(netz); writeFileSync(file, '{ kaputt'); updateSettings(file, s => { s.libraryDir = 'C:/x' }); ok(isOffline(file) && readSettings(file).libraryDir === 'C:/x', 'kaputte Datei: Unbeteiligtes Speichern schaltet nicht ein')
    // Unterwegs umgelegt: Ein laufender Download hört auf und nennt den Grund
    setOffline(file, false); useOfflineFile(file); const run = whileOnline(new AbortController().signal, s => new Promise((_, no) => s.addEventListener('abort', () => no(new Error('Verbindung weg')))), assertOnline, 20).then(() => null, e => e as Error); setOffline(file, true); ok(await run instanceof OfflineError, 'Schalter während eines Downloads: abgebrochen, mit Grund')
    const { stockText } = await import('../src/mcp/stock'); ok(/nicht geprüft/.test(stockText(undefined)), 'ohne Antwort steht „nicht geprüft" da'); writeFileSync(file, '{"offline":true}')
  }
  useOfflineFile(file); ok(offlineNow(), 'gilt auch für Updates und Modelle der Anwendung')
  rmSync(join(dir, 'ki', 'netz.json'), { force: true }); writeFileSync(file, '{ kaputt'); ok(isOffline(file), 'kaputte Datei: der letzte Stand gilt')
  const neu = join(dir, 'neu.json'); writeFileSync(neu, '{'); ok(isOffline(neu), 'kaputte Datei ohne bekannten Stand: ausgeschaltet')
  writeFileSync(file, '{"offline":true}'); await set({ offline: false }); ok(!offlineNow() && !('offline' in readSettings(file)), 'wieder eingeschaltet')
  let open = true; try { assertOnline() } catch { open = false } ok(open, 'danach ist der Weg frei')

  const line = { lcsc: 'C5' } as BomPriceLine, a = emptyAnswers(); a.failed.add('C5')
  ok(/ausgeschaltet/.test(gapReason(line, a, false, true)) && /Verbindung/.test(gapReason(line, a, false)), 'die Stückliste nennt den Grund je Position')

  // Neue Netzzugriffe müssen durch den Schalter: Jede Datei mit einem Aufruf nach außen ist hier bekannt
  const known = ['src/net/ext.ts', 'src/net/safeFetch.ts', 'src/main/update.ts', 'src/update/core.ts', 'src/assistant/ollamaSetup.ts', 'src/assistant/local.ts', 'src/assistant/knowledge.ts']
  const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = `${d}/${n}`; return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) && !/\.gen\.ts$/.test(n) ? [p] : [] })
  const out = ['src/net', 'src/main', 'src/mcp', 'src/update', 'src/assistant', 'src/core', 'src/easyeda'].flatMap(walk).filter(p => /(?<![\w.])(?:fetch|f)\(\s*[`'"a-zA-Z]|https?\.(?:get|request)\(|: http\)\.get\(/.test(readFileSync(p, 'utf8').replace(/^\s*(?:\/\/|\*).*$/gm, '')) && /\bfetch\b|node:https?/.test(readFileSync(p, 'utf8')))
  // Oberfläche und Vorschaltskript holen nur eigene Dateien und das, was der Hauptprozess durch den Schalter lässt
  const face = ['src/renderer/src', 'src/preload'].flatMap(walk).filter(p => /(?:fetch|WebSocket|EventSource|\.open)\(\s*(?:'(?:GET|POST)',\s*)?[`'"](?:https?|wss?):|XMLHttpRequest|sendBeacon/.test(readFileSync(p, 'utf8'))); ok(!face.length, 'kein direkter Netzzugriff aus der Oberfläche' + face.map(x => ' ' + x))
  ok(!out.filter(p => !known.includes(p)).length, 'keine unbekannte Stelle mit Netzzugriff' + out.filter(p => !known.includes(p)).map(x => ' ' + x))
} finally {
  globalThis.fetch = real; http.get = webs[0]; https.get = webs[1]; resetEasyedaThrottle()
  for (const [k, v] of [['APPDATA', appData], ['BOARDLAB_HOME', home]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v
  rmSync(dir, { recursive: true, force: true })
}
console.log(failed ? `\n${failed} Fehler` : '\noffline: alles in Ordnung'); process.exit(failed ? 1 : 0)
