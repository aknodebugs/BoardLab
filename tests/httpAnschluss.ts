// MCP über eine Adresse auf 127.0.0.1: wer hereinkommt, und dass dieselben Werkzeuge ankommen.
//   npx tsx tests/httpAnschluss.ts
import './fixtures/heim'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { holdAccess, savedIn } from '../src/main/adresse'
import { newKey, refused, startHttp } from '../src/main/httpAnschluss'
import { serverEntry } from '../src/main/claudeConnect'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const dir = mkdtempSync(join(tmpdir(), 'boardlab-adresse-')), key = newKey()
const HELLO = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
/** fetch setzt Host und Origin nicht, darum von Hand */
const ask = (port: number, h: Record<string, string>, o: { method?: string; path?: string; body?: string; host?: string } = {}) => new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((res, rej) => {
  const q = request({ host: o.host ?? '127.0.0.1', port, method: o.method ?? 'POST', path: o.path ?? '/mcp', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...h } }, r => { let t = ''; r.setEncoding('utf8').on('data', d => { t += d }); r.on('end', () => res({ status: r.statusCode!, headers: r.headers, text: t })) })
  q.on('error', rej); q.end(o.body ?? (o.method ? undefined : HELLO))
})
try {
  console.log('Wer hereinkommt')
  // Ein kleiner Server: zählt seine Starte in einer Datei, antwortet auf alles, meldet Fortschritt und fragt einmal zurück
  const starts = join(dir, 'starts'), mini = join(dir, 'mini.mjs'); writeFileSync(starts, '')
  writeFileSync(mini, `import{appendFileSync}from'node:fs';appendFileSync(${JSON.stringify(starts)},'x');let b='';const out=m=>console.log(JSON.stringify({jsonrpc:'2.0',...m}));let wait,off=[];
process.stdin.on('end',()=>process.exit(0));process.stdin.on('data',d=>{b+=d;for(let i;(i=b.indexOf('\\n'))>=0;){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1);
if(m.method==='initialize')out({id:m.id,result:{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'mini',version:'1'}}});
else if(m.method==='tools/list')out({id:m.id,result:{tools:[{name:'a',inputSchema:{type:'object'}}]}});
else if(m.method==='notifications/cancelled')off.push(m.params.requestId);else if(m.method==='tools/call'&&m.params.name==='haengt'){}else if(m.method==='tools/call'&&m.params.name==='langsam')setTimeout(()=>out({id:m.id,result:{content:[{type:'text',text:'fertig'}]}}),900);else if(m.method==='tools/call'&&m.params.name==='lang')process.stdout.write('x'.repeat(300000));else if(m.method==='tools/call'&&m.params.name==='abgebrochen')out({id:m.id,result:{content:[{type:'text',text:off.join()}]}});else if(m.method==='tools/call'){if(m.params._meta?.progressToken!==undefined)out({method:'notifications/progress',params:{progressToken:m.params._meta.progressToken,progress:1,message:'läuft'}});if(m.params.name==='ende')process.exit(1);if(m.params.name==='frage'){wait=m.id;out({id:'q1',method:'elicitation/create',params:{message:'Größe?',requestedSchema:{type:'object',properties:{x:{type:'string'}}}}})}else out({id:m.id,result:{content:[{type:'text',text:m.params.name==='weg'?process.env.BOARDLAB_PROGRAMM:process.env.BOARDLAB_X+' ä'}]}})}
else if(m.id==='q1')out({id:wait,result:{content:[{type:'text',text:'Antwort '+m.result.content.x}]}})}})`)
  const { readFileSync } = await import('node:fs'), started = () => readFileSync(starts, 'utf8').length
  const s = await startHttp({ entry: { command: process.execPath, args: [mini], env: { BOARDLAB_X: 'da' } }, env: { ...process.env, BOARDLAB_PROGRAMM: 'codex' }, cwd: dir, key, port: 0 }), good = { Authorization: 'Bearer ' + key }
  ok(key.length >= 43 && newKey() !== key && s.url === `http://127.0.0.1:${s.port}/mcp`, 'lange zufällige Kennung, Adresse auf diesem Rechner')
  const st = async (h: Record<string, string>, o?: Parameters<typeof ask>[2]) => (await ask(s.port, h, o)).status
  const none = await ask(s.port, {}); ok(none.status === 401 && none.headers['www-authenticate'] === 'Bearer' && !none.text.includes(key), 'ohne Kennung: 401')
  ok(await st({ Authorization: 'Bearer falsch' }) === 401 && await st({ Authorization: key }) === 401 && await st({ Authorization: 'Bearer ' + key + 'x' }) === 401 && await st({}, { path: '/mcp?token=' + key }) === 401, 'falsche Kennung, falsche Form, Kennung in der Adresse: 401')
  ok(await st({ ...good, Host: 'boese.example' }) === 403 && await st({ ...good, Host: `boese.example:${s.port}` }) === 403 && await st({ ...good, Host: '127.0.0.1' }) === 403, 'fremder Name im Host: 403, auch mit richtiger Kennung')
  ok(await st({ ...good, Origin: 'https://boese.example' }) === 403 && await st({ ...good, Origin: `http://127.0.0.1:${s.port}` }) === 403 && await st({ ...good, Origin: 'null' }) === 403 && await st({ ...good, 'Sec-Fetch-Site': 'cross-site' }) === 403, 'Anfragen aus Webseiten: 403')
  const pre = await ask(s.port, { Origin: 'https://boese.example', 'Access-Control-Request-Method': 'POST' }, { method: 'OPTIONS' }); ok(pre.status === 403 && !Object.keys(pre.headers).some(k => k.startsWith('access-control')), 'Vorabfrage des Browsers: keine Freigabe')
  ok(await st(good, { path: '/' }) === 404 && await st({ ...good, 'Mcp-Session-Id': 'x' }) === 404 && await st(good, { body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' }) === 400 && await st(good, { body: '{' }) === 400, 'falscher Pfad, unbekannte Verbindung, ohne Anmeldung, kaputtes JSON')
  ok(started() === 0 && s.count() === 0, 'bis hier wurde kein Server gestartet')
  ok(refused({ host: 'localhost:5', authorization: 'Bearer k' }, 5, 'k') === null && refused({ host: 'localhost:6', authorization: 'Bearer k' }, 5, 'k')?.status === 403 && refused({ host: 'localhost:5', authorization: 'Bearer ' }, 5, '')?.status === 401, 'localhost gilt, ein anderer Anschluss nicht, eine leere Kennung öffnet nichts')
  const outside = Object.values(networkInterfaces()).flat().find(a => a && !a.internal && a.family === 'IPv4')?.address
  if (outside) ok(await ask(s.port, good, { host: outside }).then(() => false, () => true), 'über die Netzwerkadresse des Rechners nicht erreichbar')
  else console.log('  –  keine Netzwerkadresse, von außen nicht geprüft')

  console.log('Durchreichen')
  const link = async (url: string, k = key, name = 'probe') => { const c = new Client({ name, version: '1' }, { capabilities: { elicitation: {} } }); c.setRequestHandler((await import('@modelcontextprotocol/sdk/types.js')).ElicitRequestSchema, async () => ({ action: 'accept' as const, content: { x: '5 mm' } })); await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: 'Bearer ' + k } } })); return c }
  const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text
  const a = await link(s.url), b = await link(s.url)
  ok(started() === 2 && s.count() === 2 && (await a.listTools()).tools.length === 1, 'zwei Programme zugleich: jedes hat seinen eigenen Server')
  let steps = 0; ok(text(await a.callTool({ name: 'a' }, undefined, { onprogress: () => { steps++ } })) === 'da ä' && steps === 1, 'Werkzeug, Umgebung, Umlaute und Fortschritt kommen an')
  ok(text(await a.callTool({ name: 'weg' })) === 'adresse', 'der Server weiß, dass er über die Adresse läuft und nicht über den Eintrag eines Programms')
  ok(text(await b.callTool({ name: 'frage' })) === 'Antwort 5 mm', 'Rückfrage des Servers kommt beim Programm an und zurück')
  ok(await a.callTool({ name: 'ende' }, undefined, { timeout: 4000 }).then(() => false, () => true) && s.count() === 1 && text(await b.callTool({ name: 'a' })) === 'da ä', 'endet ein Server, ist nur seine Verbindung weg')
  for (let i = 0; i < 9; i++) await link(s.url)
  ok(s.count() === 8, `höchstens 8 Verbindungen, die am längsten ruhende macht Platz (${s.count()})`)
  await s.close(); ok(await ask(s.port, good).then(() => false, () => true) && s.count() === 0, 'ausgeschaltet: nichts antwortet mehr')
  const t = await startHttp({ entry: { command: process.execPath, args: [mini] }, env: process.env, cwd: dir, key, port: s.port, idle: 300 }); ok(t.port === s.port, 'dieselbe Adresse nach dem Neustart')
  await link(t.url); await new Promise(r => setTimeout(r, 1500)); ok(t.count() === 0, 'ruhende Verbindung endet von selbst')
  { const c = await link(t.url), stop = new AbortController(), run = c.callTool({ name: 'haengt' }, undefined, { signal: stop.signal }).catch(() => 'ab'); await new Promise(r => setTimeout(r, 1200)); ok(t.count() === 1, 'ein laufender Aufruf hält die Verbindung')
    stop.abort(); await run; await new Promise(r => setTimeout(r, 1500)); ok(t.count() === 0, 'abgebrochener Aufruf: Die Verbindung ruht danach und endet von selbst') }
  ok(await startHttp({ entry: { command: '', args: [] }, env: {}, cwd: dir, key, port: t.port }).then(() => false, e => (e as NodeJS.ErrnoException).code === 'EADDRINUSE'), 'belegter Anschluss wird gemeldet'); await t.close()

  { let on = true; const v = await startHttp({ entry: { command: process.execPath, args: [mini] }, env: process.env, cwd: dir, key, port: 0, valid: () => on }), c = await link(v.url); on = false
    ok(await c.listTools().then(() => false, () => true) && v.count() === 0 && (await ask(v.port, good)).status === 403, 'in einem anderen Fenster ausgeschaltet: gilt sofort'); await v.close() }

  {
    // Wer noch wartet, bekommt eine Antwort, bevor die Leitung fällt
    let on = true; const v = await startHttp({ entry: { command: process.execPath, args: [mini] }, env: process.env, cwd: dir, key, port: 0, valid: () => on }), late = async (c: Awaited<ReturnType<typeof link>>, act: () => unknown) => { const t0 = Date.now(), r = c.callTool({ name: 'haengt' }).then(() => 'fertig', (e: Error) => e.message); await new Promise(r => setTimeout(r, 300)); await act(); const m = await Promise.race([r, new Promise<string>(z => setTimeout(() => z('wartet noch'), 4000))]); return `${m} (${Date.now() - t0} ms)` }
    const c = await link(v.url), d = await link(v.url); const other = await late(c, () => { on = false; return ask(v.port, good) }); on = true; ok(/ausgeschaltet oder geändert/.test(other), 'in einem anderen Fenster geändert: Der offene Aufruf erfährt es: ' + other); void d
    const e = await link(v.url), closed = await late(e, () => v.close()); ok(/ausgeschaltet oder geändert/.test(closed), 'hier geschlossen: ebenso: ' + closed)
    const w = await startHttp({ entry: { command: process.execPath, args: [mini] }, env: process.env, cwd: dir, key, port: 0 }), g = await link(w.url), dead = await g.callTool({ name: 'ende' }, undefined, { timeout: 5000 }).then(() => 'fertig', (x: Error) => x.message); ok(!/timed out/i.test(dead), 'endet der Server mitten im Aufruf, wartet auch niemand: ' + dead); await w.close()
  }
  console.log('Zwei Fenster')
  { const store = savedIn(join(dir, 'adresse.json')), hold = () => holdAccess({ store, start: x => startHttp({ entry: { command: process.execPath, args: [mini] }, env: process.env, cwd: dir, key: x.key, port: x.port }), every: 200 })
    const one = hold(), two = hold(), wait = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 50)); return f() }
    const u = (await one.turn('an')).url; await new Promise(r => setTimeout(r, 600))
    ok(!!u && two.state().url === '' && /anderen BoardLab-Fenster/.test(two.state().problem ?? ''), 'das zweite Fenster sagt, dass die Adresse woanders läuft')
    await one.close(); ok(await wait(() => two.state().url === u) && !two.state().problem && (await link(u, store.read().key)) !== null, 'erstes Fenster zu: das zweite übernimmt dieselbe Adresse und Kennung')
    const three = hold(); await three.ready; await three.turn('neu'); ok(await wait(() => two.state().url === '') && three.state().url !== u && three.state().url !== '', 'neue Kennung in einem anderen Fenster: die alte Adresse wird geschlossen')
    await three.turn('aus'); await new Promise(r => setTimeout(r, 600)); ok(!two.state().url && !three.state().url && !two.state().on, 'ausgeschaltet bleibt ausgeschaltet, auch in den anderen Fenstern')
    await two.close(); await three.close() }

  console.log('Abbruch in jeder Phase')
  {
    const s = await startHttp({ entry: { command: process.execPath, args: [mini] }, env: process.env, cwd: dir, key, port: 0, silent: 1500 }), H = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + key }, sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
    /** Anfrage, die nach ms abreißt; part = nur so viel vom Inhalt ist bis dahin gesendet */
    const tear = (body: string, ms: number, h: Record<string, string> = {}, part = 1) => new Promise<void>(res => { const q = request({ host: '127.0.0.1', port: s.port, method: 'POST', path: '/mcp', headers: { ...H, ...h, 'Content-Length': Buffer.byteLength(body) } }, r => { r.resume() }); q.on('error', () => undefined); q.on('close', () => res()); if (part < 1) q.write(body.slice(0, Math.floor(body.length * part))); else q.end(body); setTimeout(() => q.destroy(), ms) })
    const calm = async (f: () => boolean, ms = 6000) => { for (const t0 = Date.now(); Date.now() - t0 < ms && !f();) await sleep(30); return f() }
    let most = 0
    for (let i = 0; i < 100; i++) { await tear(HELLO, i % 5 === 0 ? 0 : [1, 4, 15, 45, 90][i % 5], {}, i % 4 === 3 ? 0.5 : 1); most = Math.max(most, s.load().servers) }
    ok(await calm(() => s.load().servers === 0) && s.count() === 0 && s.load().busy === 0 && s.load().open === 0, `100 abgerissene Anmeldungen, vor, während und nach dem Senden: nichts bleibt offen (zwischendurch höchstens ${most}): ${JSON.stringify(s.load())}`)
    const one = await ask(s.port, good), sid = { 'mcp-session-id': String(one.headers['mcp-session-id']) }, note = (m: object) => ask(s.port, { ...good, ...sid }, { body: JSON.stringify({ jsonrpc: '2.0', ...m }) }); await note({ method: 'notifications/initialized' })
    for (let i = 0; i < 100; i++) await tear(JSON.stringify({ jsonrpc: '2.0', id: 100 + i, method: 'tools/call', params: { name: i % 3 ? 'haengt' : 'frage' } }), i % 6 === 0 ? 0 : [1, 3, 8, 20, 40, 2][i % 6], sid, i % 4 === 3 ? 0.5 : 1)
    ok(await calm(() => s.load().busy === 0 && s.load().open === 0) && s.count() === 1, '100 abgerissene Aufrufe, auch mit offener Rückfrage: Die Verbindung bleibt, kein Aufruf hängt: ' + JSON.stringify(s.load()))
    const gone = JSON.parse(/data: (.*)/.exec((await note({ id: 900, method: 'tools/call', params: { name: 'abgebrochen' } })).text)![1]).result.content[0].text.split(',').filter(Boolean).map(Number) as number[]; ok(gone.length > 20 && gone.every(x => x >= 100 && x < 200) && new Set(gone).size === gone.length, `der Server erfährt vom Abbruch, je Aufruf einmal (${gone.length})`)
    ok(text(JSON.parse(/data: (.*)/.exec((await note({ id: 901, method: 'tools/call', params: { name: 'a' } })).text)![1]).result).endsWith('ä'), 'und arbeitet danach normal weiter')
    // erledigte Aufrufe werden nicht nachträglich abgebrochen
    ok(s.load().open === 0 && s.load().busy === 0, 'nach fertigen Aufrufen steht nichts offen'); await s.close()
    const q = await startHttp({ entry: { command: process.execPath, args: [mini] }, env: process.env, cwd: dir, key, port: 0, silent: 500 }); await ask(q.port, good); ok(q.count() === 1 && await calm(() => q.count() === 0, 4000), 'angemeldet und nie wieder gemeldet: endet nach kurzer Zeit statt nach einer Stunde'); await q.close()
  }
  {
    const s = await startHttp({ entry: { command: process.execPath, args: [mini] }, env: process.env, cwd: dir, key, port: 0, beat: 100 }), one = await ask(s.port, good), t = await ask(s.port, { ...good, 'mcp-session-id': String(one.headers['mcp-session-id']) }, { body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'langsam' } }) })
    ok((t.text.match(/^: \S+$/gm) ?? []).length >= 5 && /data: .*fertig/.test(t.text), 'ein langer stiller Aufruf gibt Lebenszeichen, die Antwort kommt heil an')
    const c = await link(s.url); ok(text(await c.callTool({ name: 'langsam' })) === 'fertig', 'KI-Programme stört das nicht'); await s.close()
  }
  console.log('Grenzen')
  {
    const before = started(), s = await startHttp({ entry: { command: process.execPath, args: [mini] }, env: process.env, cwd: dir, key, port: 0, line: 100_000 }), st = async (h: Record<string, string>, o?: Parameters<typeof ask>[2]) => (await ask(s.port, h, o)).status, hi = JSON.parse(HELLO)
    ok(await st({ ...good, Accept: 'application/json' }) === 406 && await st({ ...good, 'Content-Type': 'text/plain' }) === 415 && await st(good, { body: JSON.stringify([hi, hi]) }) === 400 && await st(good, { body: JSON.stringify({ ...hi, params: {} }) }) === 400 && await st(good, { body: 'null' }) === 400, 'ungültige Anmeldung: abgelehnt')
    ok(await st(good, { body: JSON.stringify({ ...hi, params: { ...hi.params, clientInfo: { name: 'x'.repeat(300_000), version: '1' } } }) }) === 413, 'riesige Anmeldung: abgelehnt')
    ok(started() === before && s.load().servers === 0, 'und keine davon hat einen Server gestartet')
    const c = await link(s.url); ok(await c.callTool({ name: 'lang' }, undefined, { timeout: 5000 }).then(() => false, () => true) && s.load().servers === 0, 'eine Antwort ohne Ende füllt nicht den Speicher: Dieser Server wird beendet'); await s.close()
    const m = await startHttp({ entry: { command: join(dir, 'fehlt.exe'), args: [] }, env: process.env, cwd: dir, key, port: 0 }), a = await ask(m.port, good); ok(a.status === 502 && /nicht starten/.test(a.text) && m.load().servers === 0 && m.count() === 0, 'Server lässt sich nicht starten: gesagt statt einer leeren Antwort'); await m.close()
  }

  console.log('Mit dem echten Server')
  const entry = serverEntry({ packaged: false, execPath: process.execPath, resourcesPath: '', projectDir: resolve('.') }), r = await startHttp({ entry, env: process.env, cwd: dir, key, port: 0 })
  try {
    const c = await link(r.url, key, 'codex-mcp-client'), tools = (await c.listTools()).tools, open = await c.callTool({ name: 'open_project', arguments: { path: 'demo' } }) as { isError?: boolean }
    ok(tools.length > 50 && !open.isError && /demo/i.test(text(await c.callTool({ name: 'project_summary' }))), `${tools.length} Werkzeuge, Beispielplatine geöffnet und gelesen`); await c.close()
  } finally { await r.close() }
} finally { try { rmSync(dir, { recursive: true, force: true }) } catch { /* noch offen */ } }
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
