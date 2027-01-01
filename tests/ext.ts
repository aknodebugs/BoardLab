// Netzzugriff und Einstellungen ohne Internet: was /ext abrufen, merken und starten darf, wem der Entwicklungsserver antwortet.
//   npx tsx tests/ext.ts
import { createServer, request, type IncomingMessage, type OutgoingHttpHeaders, type RequestListener, type Server } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, parse, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { libraryRoutes } from '../libPlugin'
import { fileContent, knownMate, nearBoards, rememberMate } from '../src/main/userFiles'
import { datasheetFile, easyedaBlocked, easyedaGet, handleExt, isLcscUrl, resetEasyedaThrottle, type ExtCtx, type PartData } from '../src/net/ext'
import { fileIn, readBody } from '../src/net/incoming'
import { isPublicAddress, loadPublic } from '../src/net/safeFetch'
import { readSettings, updateSettings } from '../src/net/settings'
import { savePlan } from '../src/renderer/src/ownPartsRules'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const dir = mkdtempSync(join(tmpdir(), 'boardlab-ext-'))
const servers: Server[] = []
const serve = (h: RequestListener) => new Promise<number>(r => { const s = createServer(h); servers.push(s); s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)) })
const why = async (p: Promise<unknown>) => { try { await p; return '' } catch (e) { return `${(e as { status?: number }).status ?? ''} ${(e as Error).message}` } }
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3000, 'x')])

console.log('Ziel im öffentlichen Internet?')
{
  const no = ['127.0.0.1', '127.9.9.9', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.178.1', '169.254.169.254', '100.64.0.1', '100.127.255.255', '192.0.2.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '::1', '::', '::ffff:127.0.0.1', '::ffff:8.8.8.8', 'fe80::1', 'fe80::1%12', 'fd00::1', 'fc00::1', 'ff02::1', '2002:7f00:1::', '2001:0:1::1', '2001:db8::1', '64:ff9b::192.168.1.1', '64:ff9b::7f00:1', '64:ff9b:1::1', 'kein.name', '']
  const yes = ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '192.167.1.1', '193.0.0.1', '223.255.255.1', '2606:4700:4700::1111', '2001:4860:4860::8888', '2a00:1450:4001:81b::200e', '64:ff9b::8.8.8.8']
  ok(!no.some(isPublicAddress), 'eigenes Netz, dieser Rechner, Sonderbereiche, eingebettete IPv4-Adressen: nein' + no.filter(isPublicAddress).map(x => ' ' + x))
  ok(yes.every(isPublicAddress), 'öffentliche IPv4- und IPv6-Adressen: ja' + yes.filter(x => !isPublicAddress(x)).map(x => ' ' + x))
}

console.log('Zwischenspeicher: halbe Dateien, nicht mehr geführte Teile, Alter')
{
  const { askStock, stockText } = await import('../src/mcp/stock'), lib = join(dir, 'speicher'), parts = join(lib, 'online', 'jlc-parts'), ctx: ExtCtx = { libDir: lib, settingsFile: join(lib, 's.json') }
  const real = globalThis.fetch, home = process.env.BOARDLAB_HOME; let asked: string[] = [], mode: 'da' | 'leer' | 'weg' = 'da'
  const row = (code: string, stock: number) => ({ componentCode: code, componentModelEn: 'M' + code, stockCount: stock, componentLibraryType: 'base', componentPrices: [{ startNumber: 1, productPrice: 0.01 }] })
  globalThis.fetch = (async (u: string, i?: RequestInit) => {
    if (mode === 'weg') throw new TypeError('fetch failed')
    if (/modules\.easyeda/.test(String(u))) { asked.push('step'); return new Response('ISO-10303-21; neu') }
    const k = (JSON.parse(String(i?.body ?? '{}')) as { keyword?: string }).keyword ?? ''; asked.push(k); return Response.json({ data: { componentPageInfo: { list: mode === 'leer' ? [] : [row(k, 5)] } } })
  }) as typeof fetch
  try {
    mkdirSync(parts, { recursive: true }); mkdirSync(join(lib, 'datasheets'), { recursive: true }); mkdirSync(join(lib, 'online', 'models'), { recursive: true })
    const get = async (r: string) => { const x = await handleExt('GET', r, '', ctx); return { ...x, j: typeof x.body === 'string' ? JSON.parse(x.body) as { missing: string[]; failed: string[]; stale?: Record<string, string>; data: { componentPageInfo: { list: { stockCount: number }[] } } } : null } }
    const put = (code: string, text: string, days = 0) => { const f = join(parts, code + '.json'); writeFileSync(f, text); if (days) utimesSync(f, new Date(Date.now() - days * 864e5), new Date(Date.now() - days * 864e5)) }
    put('C1', ''); put('C2', '{"componentCode":"C2","comp'); let r = await get('/jlc/parts?codes=C1,C2')
    ok(asked.join() === 'C1,C2' && r.j!.failed.length === 0 && r.j!.data.componentPageInfo.list.length === 2, 'leere oder halbe Datei: neu gefragt statt gescheitert')
    put('C3', JSON.stringify(row('C3', 777)), 30); mode = 'leer'; r = await get('/jlc/parts?codes=C3')
    ok(r.j!.missing.join() === 'C3' && !existsSync(join(parts, 'C3.json')), 'JLCPCB führt das Teil nicht mehr: Der alte Bestand ist weg')
    put('C3', JSON.stringify(row('C3', 777)), 30); mode = 'weg'; r = await get('/jlc/parts?codes=C3')
    ok(r.j!.data.componentPageInfo.list[0].stockCount === 777 && /^\d{4}-\d\d-\d\d$/.test(r.j!.stale?.C3 ?? ''), 'ohne Netz gilt der alte Stand, mit seinem Tag')
    const n0 = asked.length; r = await get('/jlc/parts?kept=1&codes=C3,C77')
    ok(asked.length === n0 && r.j!.data.componentPageInfo.list.length === 1 && r.j!.missing.join() === 'C77', 'nur Gespeichertes: alter Stand kommt, Fehlendes wird genannt, nichts geht hinaus')
    const id = 'a'.repeat(32), step = join(lib, 'online', 'models', id + '.step'); writeFileSync(step, ''); writeFileSync(join(lib, 'datasheets', 'C9.pdf'), '')
    ok((await get('/model?uuid=' + id)).status !== 200 && (await get('/pdf?code=C9')).status !== 200 && (await get('/datasheet?code=C9')).status !== 200, 'leeres Modell und leeres Datenblatt gehen nie als Inhalt hinaus')
    mode = 'da'; ok(new TextDecoder().decode((await get('/model?uuid=' + id)).body as Uint8Array) === 'ISO-10303-21; neu' && readFileSync(step, 'utf8').endsWith('neu'), 'mit Netz ersetzt die Quelle die kaputte Datei')
    // mehr Nummern, als eine Anfrage fasst: in Paketen
    process.env.BOARDLAB_HOME = lib; const many = Array.from({ length: 45 }, (_, i) => 'C' + (100 + i)); for (const c of many) put(c, JSON.stringify(row(c, 9)))
    ok(Object.keys(await askStock(many)).length === 45, '45 verschiedene Nummern: jede hat eine Antwort')
    mode = 'weg'; ok(/Stand \d{4}-/.test(stockText((await askStock(['C3'])).C3)), 'auch die Werkzeuge nennen das Alter')
  } finally { globalThis.fetch = real; if (home === undefined) delete process.env.BOARDLAB_HOME; else process.env.BOARDLAB_HOME = home; resetEasyedaThrottle() }
}

console.log('Datenblatt von fremder Adresse')
{
  const seen: string[] = []
  let inner = 0
  const lan = await serve((_q, r) => { inner++; r.end(PDF) })
  const web = await serve((q, r) => {
    seen.push(q.url ?? '')
    const go = (to: string) => r.writeHead(302, { Location: to }).end()
    if (q.url === '/lan') return go(`http://127.0.0.2:${lan}/geheim`)
    if (q.url === '/name') return go(`http://user:pw@127.0.0.1:${lan}/geheim`)
    if (q.url === '/datei') return go('file:///C:/Windows/win.ini')
    if (q.url === '/a/1') return go('b/2')
    if (q.url === '/a/b/2') return go('3.pdf')
    if (q.url === '/kreis') return go('/kreis')
    if (q.url === '/gross') { r.writeHead(200, { 'Content-Length': 5_000_000 }); r.end(Buffer.alloc(5_000_000)); return }
    if (q.url === '/endlos') { r.writeHead(200); const t = setInterval(() => r.write(Buffer.alloc(200_000)), 1); r.on('close', () => { clearInterval(t); seen.push('getrennt') }); return }
    if (q.url === '/bombe') { r.writeHead(200, { 'Content-Encoding': 'gzip' }); r.end(gzipSync(Buffer.alloc(20_000_000))); return }
    if (q.url === '/gepackt') { r.writeHead(200, { 'Content-Encoding': 'gzip' }); r.end(gzipSync(PDF)); return }
    if (q.url === '/fehlt') { r.writeHead(404).end(); return }
    if (q.url === '/still') return
    if (q.url === '/tropf' || q.url === '/tropfseite') { const b = q.url === '/tropf' ? Buffer.concat([PDF, Buffer.alloc(5000)]) : Buffer.from('<html>'.padEnd(5000)); r.write(b.subarray(0, 2)); setTimeout(() => { r.write(b.subarray(2, 4)); setTimeout(() => r.end(b.subarray(4)), 60) }, 60); return }
    if (q.url === '/kurz') { r.end('%P'); return }
    if (q.url === '/langsam') { r.write(PDF); r.on('close', () => seen.push('langsam zu')); return }
    if (q.url === '/seite') { r.end('<html>Cookies?</html>'); return }
    r.end(PDF)
  })
  const base = `http://127.0.0.1:${web}`, reachable = (ip: string) => ip === '127.0.0.1', load = (u: string, o = {}) => loadPublic(u, { max: 1_000_000, reachable, ...o })
  const inside = ['http://127.0.0.1', 'http://localhost', 'http://[::1]', 'http://[::ffff:127.0.0.1]', 'http://2130706433', 'http://0x7f.1', 'http://127.1'].map(h => `${h}:${lan}/x.pdf`)
  const said = await Promise.all([...inside, 'http://169.254.169.254/latest/meta-data/'].map(u => why(loadPublic(u, { max: 1e6 }))))
  ok(inner === 0 && said.every(m => /^403 .*nicht im öffentlichen Internet/.test(m)), 'dieser Rechner und das eigene Netz werden nie angesprochen, auch nicht über Namen oder andere Schreibweisen')
  ok((await Promise.all(['file:///C:/x.pdf', 'ftp://example.org/x.pdf', 'app://boardlab/x.pdf', 'x.pdf', '', `http://a:b@127.0.0.1:${web}/`].map(u => why(load(u))))).every(m => m.startsWith('400 ')), 'nur http und https, ohne Zugangsdaten')
  ok(/^403 /.test(await why(load(base + '/lan'))) && /^400 /.test(await why(load(base + '/name'))) && /^400 /.test(await why(load(base + '/datei'))) && inner === 0, 'jede Weiterleitung wird neu geprüft – das Ziel im eigenen Netz bekommt keine Anfrage')
  ok(/^403 /.test(await why(loadPublic(`http://localhost:${lan}/`, { max: 1e6, reachable: () => false }))) && inner === 0, 'geprüft wird die Adresse hinter dem Namen')
  ok(/^400 /.test(await why(load(base + '/x.pdf', { httpsOnly: true }))), 'nur https, wenn verlangt')
  ok(Buffer.from(await load(base + '/a/1')).equals(PDF) && seen.includes('/a/b/3.pdf'), 'Weiterleitungen gelten ab der jeweils letzten Adresse')
  ok(/leitet zu oft weiter/.test(await why(load(base + '/kreis'))), 'Weiterleitung im Kreis: Meldung')
  ok(/^413 .*zu groß/.test(await why(load(base + '/gross'))) && /^413 .*zu groß/.test(await why(load(base + '/endlos'))) && /^413 .*zu groß/.test(await why(load(base + '/bombe'))), 'Größengrenze: angekündigt, ohne Ankündigung und nach dem Entpacken')
  await new Promise(r => setTimeout(r, 100))
  ok(seen.includes('getrennt'), 'danach wird die Verbindung getrennt')
  ok(Buffer.from(await load(base + '/gepackt')).equals(PDF), 'gepackte Antwort wird entpackt')
  ok(/antwortet mit 404/.test(await why(load(base + '/fehlt'))) && /nicht rechtzeitig/.test(await why(load(base + '/still', { timeout: 300 }))) && /nicht erreichbar \(ECONNREFUSED\)/.test(await why(load('http://127.0.0.1:1/'))), 'Fehler und Zeitgrenze: verständliche Meldung')

  const kind = { maxFor: (b: Uint8Array) => Buffer.from(b).toString('latin1').startsWith('%PDF-') ? 1e6 : 1000 }
  ok((await load(base + '/tropf', kind)).length > 5000 && /^413 /.test(await why(load(base + '/tropfseite', kind))) && (await load(base + '/kurz', kind)).length === 2, 'Größengrenze nach Art der Datei: auch wenn die ersten Bytes einzeln kommen')

  const real: ExtCtx = { libDir: join(dir, 'lib'), settingsFile: join(dir, 'a.json') }, ctx = { ...real, reachable }
  const pdf = (u: string, c: ExtCtx) => handleExt('GET', '/pdf?url=' + encodeURIComponent(u), '', c)
  ok((await pdf(`http://127.0.0.1:${lan}/x.pdf`, real)).status === 403 && (await pdf('', real)).status === 400 && inner === 0, '/ext/pdf: Adresse im eigenen Netz abgelehnt')
  const n = seen.length, r1 = await pdf(base + '/neu.pdf', ctx), r2 = await pdf(base + '/neu.pdf', ctx)
  ok(r1.status === 200 && r2.status === 200 && seen.length === n + 1 && (await pdf(base + '/seite', ctx)).status === 415, '/ext/pdf: öffentliche Adresse geht, erneutes Öffnen lädt nicht neu, Webseite wird gemeldet')
  const slow = pdf(base + '/langsam', ctx), t0 = Date.now(); await new Promise(r => setTimeout(r, 300)); updateSettings(ctx.settingsFile, s => { s.offline = true }); const cut = await slow; updateSettings(ctx.settingsFile, s => { delete s.offline })
  await new Promise(r => setTimeout(r, 100)); ok(cut.status === 403 && /ausgeschaltet/.test(String(cut.body)) && Date.now() - t0 < 5000 && seen.includes('langsam zu'), 'Online-Schalter während eines Datenblatts umgelegt: bricht ab und nennt den Grund')
  ok(['https://datasheet.lcsc.com/lcsc/1.pdf', 'https://lcsc.com/1.pdf', 'https://atta.szlcsc.com/1.pdf'].every(isLcscUrl) && !['https://evillcsc.com/1.pdf', 'https://lcsc.com.evil.net/1.pdf', 'https://evil.net/lcsc.com/1.pdf', 'http://lcsc.com/1.pdf', ''].some(isLcscUrl), 'LCSC am ganzen Rechnernamen erkannt')
  mkdirSync(join(dir, 'lib', 'online', 'parts'), { recursive: true })
  writeFileSync(join(dir, 'lib', 'online', 'parts', 'C1.json'), JSON.stringify({ lcsc: { pdfUrl: 'https://evillcsc.com/1.pdf' }, easyeda: null, easyedaNone: true }))
  ok(/kein Datenblatt hinterlegt/.test(await why(datasheetFile(real, 'C1'))) && !existsSync(join(dir, 'lib', 'datasheets')), 'Datenblatt für die Bibliothek nur von LCSC')
}

console.log('Einstellungen')
{
  const file = join(dir, 'profil', 'settings.json')
  updateSettings(file, s => { s.libraryDir = 'X:\\Bib' })
  writeFileSync(file, '\uFEFF' + readFileSync(file, 'utf8'))
  updateSettings(file, s => { s.claudePath = 'c' })
  ok(readSettings(file).libraryDir === 'X:\\Bib' && readSettings(file).claudePath === 'c', 'Datei mit Kennung (BOM) wird gelesen, andere Einträge bleiben')
  writeFileSync(file, '{ "libraryDir": "X:\\\\Bib", ')
  updateSettings(file, s => { s.neu = 1 })
  ok(readSettings(file).neu === 1 && readFileSync(file + '.defekt', 'utf8').includes('X:'), 'kaputte Datei wird beiseitegelegt statt überschrieben')
}

console.log('Gegenplatinen und Speichern')
{
  const file = join(dir, 'mates', 'settings.json'), a = join(dir, 'Gegenplatine.boardlab'), other = join(dir, 'fremd.json')
  ok(!knownMate(file, a), 'ohne Auswahl im Dialog wird keine Datei gelesen')
  updateSettings(file, s => { s.libraryDir = 'bleibt' })
  rememberMate(file, a)
  ok(knownMate(file, a) && knownMate(file, join(dir, 'x', '..', 'Gegenplatine.boardlab')) && !knownMate(file, other) && !knownMate(file, file) && !knownMate(file, dir), 'gewählte Datei ja, andere und die Einstellungen selbst nein')
  ok(knownMate(file, a.toUpperCase()) === (process.platform === 'win32'), 'Groß- und Kleinschreibung zählt nur dort, wo das Dateisystem sie unterscheidet')
  ok([undefined, null, 7, '', {}, [a]].every(p => !knownMate(file, p)), 'was kein Pfad ist, wird abgelehnt')
  for (let i = 0; i < 299; i++) rememberMate(file, join(dir, `p${i}.json`))
  rememberMate(file, a)
  rememberMate(file, other)
  const list = readSettings(file).matingBoards as string[]
  ok(list.length === 300 && knownMate(file, a) && knownMate(file, other) && !knownMate(file, join(dir, 'p0.json')) && readSettings(file).libraryDir === 'bleibt', 'höchstens 300, die älteste fällt heraus, erneut gewählte bleiben; andere Einstellungen unverändert')
  writeFileSync(file, JSON.stringify({ matingBoards: 'x' }))
  const odd = knownMate(file, 'x')
  writeFileSync(file, '{ kaputt')
  ok(!odd && !knownMate(file, a), 'unlesbare Liste: nichts ist freigegeben')

  // Verbund: Neben der Datei liegt ein Ordner, der in Wahrheit nach außen führt
  const sys = join(dir, 'verbund'), away = join(dir, 'woanders'), isBoard = (p: string) => /\.boardlab$/.test(p); for (const d of [sys, join(sys, 'teile'), away]) mkdirSync(d)
  for (const p of [join(sys, 'teile', 'a.boardlab'), join(away, 'b.boardlab')]) writeFileSync(p, '{}')
  symlinkSync(away, join(sys, 'link'), 'junction'); symlinkSync(sys, join(dir, 'zugang'), 'junction')
  const near = (at: string, ...l: string[]) => nearBoards(join(at, 'g.boardsys'), JSON.stringify({ boardsys: 1, boards: l.map((path, i) => ({ id: 'p' + i, path })) }), isBoard).map(p => relative(at, p).replace(/\\/g, '/')).join()
  ok(near(sys, './teile/a.boardlab', './link/b.boardlab') === 'teile/a.boardlab', 'verlinkter Ordner, der aus dem Verbund herausführt, wird nicht ohne Rückfrage gelesen'); ok(near(join(dir, 'zugang'), './teile/a.boardlab') === 'teile/a.boardlab', 'der ganze Verbund hinter einem Verweis bleibt lesbar')

  const bytes = (c: string | Uint8Array) => Buffer.from(c)
  ok(fileContent('teile.csv', 'Wert;Größe', false) === '\uFEFFWert;Größe' && fileContent('X.TSV', 'a', false) === '\uFEFFa', 'Tabellen mit Kennung (BOM), damit Excel Umlaute richtig zeigt')
  ok(fileContent('teile.csv', '\uFEFFa;b', false) === '\uFEFFa;b', 'eine Kennung, die schon da ist, wird nicht verdoppelt')
  ok(['b.kicad_pcb', 'b.dsn', 'b.cir', 'b.net', 'b.boardlab', 'b.txt', 'csv'].every(n => fileContent(n, 'ü', false) === 'ü'), 'alle übrigen Textdateien ohne Kennung')
  ok(bytes(fileContent('b.zip', 'data:application/zip;base64,UEsDBAD/', true)).equals(Buffer.from([0x50, 0x4b, 3, 4, 0, 0xff])) && bytes(fileContent('b.csv', 'data:text/csv;base64,YTtiLGM=', true)).toString() === 'a;b,c', 'Data-URL mit Base64: genau die Bytes')
  ok(bytes(fileContent('b.svg', 'data:image/svg+xml;charset=utf-8,%3Csvg%3E%C3%BC,b%3C/svg%3E', true)).toString() === '<svg>ü,b</svg>', 'Data-URL mit Prozentkodierung, auch mit Kommas im Inhalt')
  const bad = ['', 'data:', 'data:image/png;base64', 'UEsDBA==', 'data:text/plain,100%', 'data:text/plain,%E4'].map(c => { try { fileContent('b.png', c, true); return '' } catch (e) { return (e as Error).message } })
  ok(bad.every(m => /unvollständig|beschädigt/.test(m)), 'unvollständiger Inhalt: Meldung statt einer leeren oder falschen Datei')
}

console.log('Freerouting eintragen')
{
  const file = join(dir, 'router.json'), asked: string[] = []
  let answer = true
  const ctx: ExtCtx = { libDir: join(dir, 'lib'), settingsFile: file, confirmProgram: async p => { asked.push(p); return answer } }
  const set = async (p: unknown, c = ctx) => (await handleExt('POST', '/settings', JSON.stringify({ freeroutingPath: p }), c)).status
  updateSettings(file, s => { s.libraryDir = 'bleibt' })
  const good = join(dir, 'freerouting-2.1.0.jar'), calc = join(dir, 'calc.exe'), trick = join(dir, 'freerouting.jar.exe', 'x.exe')
  for (const f of [good, calc]) writeFileSync(f, 'x')
  mkdirSync(join(dir, 'freerouting.jar.exe')); writeFileSync(trick, 'x')
  ok(await set(calc) === 400 && await set(trick) === 400 && await set('freerouting.jar') === 400 && await set(join(dir, 'freerouting-9.jar')) === 400 && await set(join(dir, 'freerouting.jar.exe')) === 400 && !asked.length, 'nur vorhandene Dateien namens freerouting….jar oder .exe mit vollem Pfad')
  answer = false
  ok(await set(good) === 403 && await set('\\\\rechner.invalid\\frei\\freerouting.exe') === (process.platform === 'win32' ? 403 : 400) && !readSettings(file).freeroutingPath, 'ohne Bestätigung wird nichts gemerkt')
  answer = true; asked.length = 0
  ok(await set(good) === 200 && await set(good) === 200 && asked.join() === good && readSettings(file).freeroutingPath === good && readSettings(file).libraryDir === 'bleibt', 'bestätigt: gemerkt, danach keine erneute Rückfrage')
  ok(await set('') === 200 && !('freeroutingPath' in readSettings(file)), 'leeres Feld entfernt den Eintrag')
  ok(await set(good, { libDir: ctx.libDir, settingsFile: file }) === 200, 'Browser-Fassung ohne Rückfrage-Fenster geht weiter')
  ok((await handleExt('POST', '/settings', 'null', ctx)).status === 400 && (await handleExt('POST', '/settings', '{', ctx)).status === 400 && (await handleExt('GET', ':x', '', ctx)).status === 400, 'kaputte Anfragen: 400 statt Absturz')
}

console.log('DigiKey-Zugang')
{
  const file = join(dir, 'digikey.json'), realFetch = globalThis.fetch
  const seal = { seal: (t: string) => 'zu:' + Buffer.from(t).toString('hex'), open: (t: string) => { if (!t.startsWith('zu:')) throw new Error('fremd'); return Buffer.from(t.slice(3), 'hex').toString() } }
  const app: ExtCtx = { libDir: join(dir, 'lib'), settingsFile: file, safe: seal }, web: ExtCtx = { libDir: app.libDir, settingsFile: file }
  let logins = 0, wait: Promise<void> | null = null
  globalThis.fetch = (async (u: string | URL | Request, i?: RequestInit) => {
    if (String(u).includes('oauth2')) { logins++; await wait; return String(i?.body).includes('client_secret=gut') ? Response.json({ access_token: 'marke-123', expires_in: 600 }) : new Response('', { status: 401 }) }
    return new Headers(i?.headers).get('authorization') === 'Bearer marke-123' ? Response.json({ Products: [] }) : new Response('', { status: 403 })
  }) as typeof fetch
  try {
    const save = (id: string, secret: string, c: ExtCtx) => handleExt('POST', '/settings', JSON.stringify({ digikeyId: id, digikeySecret: secret }), c)
    const search = async (c: ExtCtx) => { const r = await handleExt('GET', '/digikey?q=ams1117', '', c); return r.status === 200 ? '' : String(JSON.parse(r.body as string).error) }
    const status = async (c: ExtCtx) => (JSON.parse((await handleExt('GET', '/status', '', c)).body as string) as { digikey: boolean }).digikey
    // Stand einer älteren Fassung: alles im Klartext, dazu eine Kennung vom Editor
    writeFileSync(file, '\uFEFF' + JSON.stringify({ libraryDir: 'bleibt', digikeyId: 'ich', digikeySecret: 'gut-alt', digikeyToken: 'alt', digikeyExpires: 1 }))
    ok(await status(app) && await search(app) === '' && !/gut-alt|marke-123|"alt"/.test(readFileSync(file, 'utf8')) && readSettings(file).libraryDir === 'bleibt', 'alter Klartext-Zugang geht weiter und liegt danach verschlüsselt, ohne Zugangsschlüssel')
    ok(await search(app) === '' && logins === 1, 'der Zugangsschlüssel wird im Speicher weiterbenutzt')
    ok((await save('ich', 'falsch', app)).status === 502 && await search(app) === '', 'Tippfehler wird gemeldet und ersetzt den funktionierenden Zugang nicht')
    ok(!await status(web) && /verschlüsselt/.test(await search(web)), 'Browser-Fassung: sagt, dass der Zugang der Anwendung dort nicht lesbar ist')
    ok((await save('ich', 'gut-web', web)).status === 200 && await search(web) === '' && await search(app) === '' && !!readSettings(file).digikeySafe, 'Browser-Fassung mit eigenem Eintrag; der verschlüsselte bleibt')
    // Mehrere Suchen zugleich nach einem neuen Zugang: eine Anmeldung
    updateSettings(file, s => { delete s.digikeySafe; s.digikeyId = 'ich'; s.digikeySecret = 'gut-viele' }); const before = logins
    ok((await Promise.all([search(app), search(app), search(app)])).join('') === '' && logins === before + 1, 'drei Suchen zugleich: nur eine Anmeldung bei DigiKey')
    updateSettings(file, s => { delete s.digikeySafe; s.digikeyId = 'ich'; s.digikeySecret = 'falsch' }); const n = logins
    ok((await Promise.all([search(app), search(app)])).every(t => /lehnt/.test(t)) && logins === n + 1 && /lehnt/.test(await search(app)) && logins === n + 2, 'scheitert sie, erfahren es alle, und die nächste Suche versucht es neu')
    // Während der Anmeldung ändert sich etwas anderes in den Einstellungen
    let go = () => {}
    wait = new Promise(r => { go = r })
    const p = save('ich', 'gut-neu', app)
    updateSettings(file, s => { s.libraryDir = 'inzwischen' }); go(); wait = null
    ok((await p).status === 200 && readSettings(file).libraryDir === 'inzwischen' && !/gut-/.test(readFileSync(file, 'utf8')), 'gleichzeitige Änderung (Bibliotheksordner) geht nicht verloren')
    ok((await save('', '', app)).status === 200 && !await status(app) && /noch nicht eingerichtet/.test(await search(app)), 'leere Felder entfernen den Zugang')
  } finally { globalThis.fetch = realFetch }
}

console.log('Entwicklungsserver: nur die eigene Seite')
{
  const lib = join(dir, 'bib'), file = join(dir, 'web.json')
  mkdirSync(join(lib, 'index'), { recursive: true }); writeFileSync(join(lib, 'index', 'footprints.json'), '[]'); writeFileSync(join(dir, 'geheim.txt'), 'x')
  const r = libraryRoutes({ settingsFile: file, lib: () => lib })
  const port = await serve((q, s) => { const m = /^\/(ext|lib)(.*)$/.exec(q.url ?? '')!; q.url = m[2]; r[m[1] as 'ext' | 'lib'](q as never, s, () => undefined) })
  const own = `localhost:${port}`, send = (path: string, h: OutgoingHttpHeaders = {}, body?: string) => new Promise<number>((done, no) => {
    const q = request({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', headers: Object.fromEntries(Object.entries({ Host: own, ...h }).filter(([, v]) => v !== undefined)) }, a => { a.resume(); a.on('end', () => done(a.statusCode ?? 0)) }).on('error', no)
    q.end(body)
  })
  const post = (h: OutgoingHttpHeaders) => send('/ext/settings', h, JSON.stringify({ freeroutingPath: join(dir, 'freerouting-2.1.0.jar') }))
  const mine = { Origin: 'http://' + own, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'text/plain;charset=UTF-8' }
  ok(await post({ ...mine, Origin: 'https://boese.example', 'Sec-Fetch-Site': 'cross-site' }) === 403 && await post({ ...mine, Origin: 'https://boese.example', 'Sec-Fetch-Site': undefined }) === 403 && await post({ ...mine, Origin: undefined }) === 403 && await post({ ...mine, Origin: 'null' }) === 403, 'fremde Webseite kann nichts eintragen (auch ohne CORS-Nachfrage)')
  ok(await post({ ...mine, Host: `boese.example:${port}`, Origin: `http://boese.example:${port}` }) === 403, 'fremder Name, der auf 127.0.0.1 zeigt: abgelehnt')
  ok(await post({ ...mine, 'Content-Type': 'application/x-www-form-urlencoded' }) === 403 && await post({ ...mine, 'Content-Type': undefined }) === 403, 'Formulare: abgelehnt')
  ok(await send('/ext/pdf?url=http://192.168.178.1/', { 'Sec-Fetch-Site': 'cross-site' }) === 403 && await send('/lib/index/footprints.json', { 'Sec-Fetch-Site': 'same-site' }) === 403, 'auch Lesen nur von der eigenen Seite')
  ok(!existsSync(file), 'bis hier wurde nichts gespeichert')
  ok(await post(mine) === 200 && await post({ ...mine, 'Content-Type': 'application/json' }) === 200 && !!readSettings(file).freeroutingPath, 'die eigene Oberfläche geht wie bisher')
  ok(await send('/ext/status') === 200 && await send('/ext/status', { 'Sec-Fetch-Site': 'none' }) === 200 && await send('/ext//x:y') !== 0, 'direkt aufgerufen ebenso, kaputte Adressen beenden nichts')
  ok(await send('/lib/index/footprints.json') === 200 && await send('/lib/%zz') === 404 && await send('/lib/..%2fgeheim.txt') === 404 && await send('/lib/..%5cgeheim.txt') === 404 && await send('/lib/index') === 404, 'Bibliothek: nur Dateien darin, falsch kodierte Pfade ohne Absturz')
  const deep = join(lib, 'index', 'footprints.json'), root = parse(deep).root
  ok(fileIn(root, '/' + relative(root, deep).split('\\').map(encodeURIComponent).join('/')) === deep, 'Bibliothek direkt im Wurzelverzeichnis eines Laufwerks')
  let got = ''
  const small = await serve((q: IncomingMessage, s) => { readBody(q, 1000).then(t => { got = t; s.end() }, (e: Error & { status?: number }) => { got = 'Fehler'; s.writeHead(e.status!, { Connection: 'close' }).end() }) })
  const big = (n: number) => new Promise<number>(done => { const q = request({ host: '127.0.0.1', port: small, method: 'POST' }, a => { a.resume(); done(a.statusCode ?? 0) }).on('error', () => done(-1)); q.end('ä'.repeat(n)) })
  ok(await big(500) === 200 && got.length === 500 && [413, -1].includes(await big(400_000)) && got === 'Fehler', 'zu große Anfragen werden abgebrochen, Umlaute zählen als Bytes')
}

console.log('Eigene Bauteile umbenennen')
{
  const ctx: ExtCtx = { libDir: join(dir, 'eigene'), settingsFile: join(dir, 'eigene.json') }
  const post = async (path: string, b: unknown) => (await handleExt('POST', path, JSON.stringify(b), ctx)).status
  const names = async () => (JSON.parse(String((await handleExt('GET', '/user/list', '', ctx)).body)) as { footprints: { name: string }[] }).footprints.map(f => f.name).sort().join()
  const spec = (name: string) => ({ kind: 'fp', spec: { name, kind: 'custom', pads: [] } })
  // Umbenennen heißt: unter dem neuen Namen speichern, den alten löschen
  ok(await post('/user/save', spec('soic8')) === 200 && await post('/user/save', spec('SOIC8')) === 200 && await post('/user/delete', { kind: 'fp', name: 'soic8' }) === 200 && await names() === 'SOIC8', 'nur Groß- und Kleinschreibung geändert: Unter Windows ist es dieselbe Datei, das Bauteil bleibt')
  // dasselbe an den echten Dateien: Name der Datei, Inhalt, keine Reste
  const at = join(ctx.libDir, 'eigene', 'footprints'), inside = (f: string) => (JSON.parse(readFileSync(join(at, f), 'utf8')) as { name: string }).name
  ok(await post('/user/save', { ...spec('soic8'), from: 'SOIC8' }) === 200 && readdirSync(at).join() === 'soic8.json' && inside('soic8.json') === 'soic8', 'die Datei trägt die neue Schreibweise, es bleibt genau eine')
  const plan = savePlan('Soic8', 'soic8', ['soic8'])
  ok(!plan.drop && !plan.replaces && await post('/user/save', { ...spec('Soic8'), from: 'soic8' }) === 200 && await names() === 'Soic8' && await post('/user/save', { ...spec('SOIC8'), from: 'Soic8' }) === 200 && await names() === 'SOIC8', 'der Weg der Oberfläche verlangt dabei kein Löschen')
  // Gesperrte Datei (Virenscanner): Was darin steht, ist unbekannt – ein Löschen auf Verdacht träfe das eben gespeicherte Bauteil
  mkdirSync(join(at, 'Ordner.json'))
  ok(await post('/user/delete', { kind: 'fp', name: 'Ordner' }) !== 200 && existsSync(join(at, 'Ordner.json')), 'nicht lesbar: nichts gelöscht, sondern gemeldet')
  rmSync(join(at, 'Ordner.json'), { recursive: true })
  ok(await post('/user/save', spec('TO-220')) === 200 && await post('/user/delete', { kind: 'fp', name: 'SOIC8' }) === 200 && await names() === 'TO-220', 'anderer Name: Der alte Eintrag verschwindet')
  ok(await post('/user/delete', { kind: 'fp', name: 'TO-220' }) === 200 && await post('/user/delete', { kind: 'fp', name: 'TO-220' }) === 200 && await names() === '', 'Löschen, auch zweimal')
}

console.log('EasyEDA schonen')
{
  const real = globalThis.fetch, at: number[] = []
  let status = 200, running = 0, most = 0
  globalThis.fetch = (async (u: string) => {
    if (!String(u).includes('easyeda.com')) return new Response('{"code":200,"result":{"productCode":"C1"}}')
    at.push(Date.now()); most = Math.max(most, ++running); await new Promise(r => setTimeout(r, 30)); running--
    return new Response('{}', { status })
  }) as typeof fetch
  try {
    resetEasyedaThrottle()
    await Promise.all([1, 2, 3, 4].map(i => easyedaGet('https://easyeda.com/' + i)))
    const gaps = at.slice(1).map((t, i) => t - at[i])
    ok(at.length === 4 && gaps.every(g => g >= 400) && most <= 2, `Abfragen beginnen mit Abstand, auch gleichzeitig gestellte (${gaps.join(', ')} ms)`)
    status = 403
    const said = await why(easyedaGet('https://easyeda.com/x')), n = at.length, again = await why(easyedaGet('https://easyeda.com/y'))
    ok(/bremst/.test(said) && /bremst/.test(again) && easyedaBlocked() && at.length === n, 'gesperrt: Klartext, und eine Weile keine weitere Abfrage')
    const r = JSON.parse(String((await handleExt('GET', '/part?code=C1', '', { libDir: join(dir, 'ee'), settingsFile: join(dir, 'ee.json') })).body)) as PartData
    ok(!r.easyeda && !r.easyedaNone && /bremst/.test(r.easyedaWhy ?? ''), 'Bauteildaten nennen den Grund – „keine Antwort" ist nicht „gibt es nicht"')
    ok(!existsSync(join(dir, 'ee', 'online', 'parts', 'C1.json')), '… und werden so nicht aufgehoben')
    const model = async () => { resetEasyedaThrottle(); const r = await handleExt('GET', '/model?uuid=' + 'a'.repeat(32), '', { libDir: join(dir, 'ee'), settingsFile: join(dir, 'ee.json') }); return r.status + ' ' + (JSON.parse(String(r.body)) as { error: string }).error }
    status = 404; const gone = await model()
    status = 500; const down = await model()
    ok(/^404 EasyEDA hat .* keine Datei/.test(gone) && /^502 .*500$/.test(down), 'fehlende Modelldatei (404) ist eine Auskunft, ein Ausfall des Servers nicht')
  } finally { globalThis.fetch = real; resetEasyedaThrottle() }
}

for (const s of servers) { s.closeAllConnections(); s.close() }
rmSync(dir, { recursive: true, force: true })
console.log(failed ? `\n${failed} FEHLER` : '\nNetzzugriff und Einstellungen: alles in Ordnung')
process.exit(failed ? 1 : 0)
