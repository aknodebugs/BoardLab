// Lokaler Assistent (Ollama, LM Studio, llama.cpp …) – ohne laufenden Server, mit nachgebildeten Antworten:
//   npx tsx tests/local.ts
// Echter Probelauf gegen einen lokalen Server: npx tsx tools/local-smoke.ts [modell] ["Auftrag"]
import { callsInText, clipResult, findServer, isLocalUrl, localServers, parseChoice, probeLocal, runLocalChat, slimSchema, step, thinkFilter, thinkFor, wireMessages, type Message, type ToolRunner } from '../src/assistant/local'
import type { ChatEvent } from '../src/assistant/claude'
import { detectHardware, gpusFromRegistry, hardwareLine, isIntegrated, recommend, vendorOf, type Hardware } from '../src/assistant/hardware'
import { pullProgress } from '../src/assistant/ollamaSetup'
import { localAssess } from '../src/assistant/entwurfModel'
import { ollamaEmbedder } from '../src/assistant/knowledge'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

/** Nachgebildeter Server: Antworten je Adresse, bei Chat-Anfragen der Reihe nach. */
function fakeFetch(routes: Record<string, unknown>, chats: string[][] = []) {
  const sent: { url: string; body: Record<string, unknown> }[] = []
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === 'POST') {
      sent.push({ url, body: JSON.parse(String(init.body)) })
      const chunks = chats.shift() ?? []
      const enc = new TextEncoder()
      return new Response(new ReadableStream({ start(c) { for (const ch of chunks) c.enqueue(enc.encode(ch)); c.close() } }), { status: 200 })
    }
    const hit = Object.entries(routes).find(([k]) => url.startsWith(k))
    if (!hit) throw new TypeError('fetch failed')
    return new Response(JSON.stringify(hit[1]), { status: 200 })
  }) as typeof fetch
  return { f, sent }
}
const nd = (o: unknown) => JSON.stringify(o) + '\n'
const sse = (o: unknown) => 'data: ' + JSON.stringify(o) + '\n\n'

console.log('Adressen')
{
  ok(localServers().map(s => s.id).join() === 'ollama,lmstudio,llamacpp,jan', 'Ollama, LM Studio, llama.cpp, Jan bekannt')
  ok(localServers('http://192.168.178.20:11434/').some(s => s.id === 'custom' && s.kind === 'ollama' && s.base === 'http://192.168.178.20:11434'), 'eigener Server im Heimnetz (Port 11434 → Ollama)')
  ok(localServers('http://10.0.0.5:8000/v1').find(s => s.id === 'custom')?.kind === 'openai', 'eigener OpenAI-kompatibler Server, /v1 wird abgeschnitten')
  ok(!localServers('https://api.example.com').some(s => s.id === 'custom'), 'Server im Internet wird nicht angenommen')
  ok(isLocalUrl('http://localhost:1234') && isLocalUrl('http://[::1]:8080') && isLocalUrl('http://172.20.1.1') && isLocalUrl('http://pc.local:11434') && isLocalUrl('http://100.101.5.6:11434'), 'lokal: localhost, ::1, 172.16/12, .local, Tailscale')
  ok(!isLocalUrl('http://8.8.8.8') && !isLocalUrl('http://172.32.0.1') && !isLocalUrl('ftp://127.0.0.1') && !isLocalUrl('kaputt'), 'nicht lokal: öffentliche Adressen, falsches Protokoll, Unsinn')
  ok(JSON.stringify(parseChoice('local:ollama:qwen3:14b')) === '{"server":"ollama","model":"qwen3:14b"}' && parseChoice('opus') === null, 'Modellwahl „local:ollama:qwen3:14b" (Doppelpunkt im Modellnamen bleibt)')
}

console.log('Server finden')
{
  const { f } = fakeFetch({
    'http://127.0.0.1:11434/api/tags': { models: [
      { name: 'qwen3:14b', size: 9e9, details: { parameter_size: '14.8B' }, capabilities: ['completion', 'tools'] },
      { name: 'nomic-embed-text:latest', capabilities: ['embedding'] },
      { name: 'dolphin3:latest', capabilities: ['completion'] }] },
    'http://127.0.0.1:1234/v1/models': { data: [{ id: 'openai/gpt-oss-20b' }, { id: 'text-embedding-nomic' }] }
  })
  const r = await probeLocal(undefined, f)
  ok(r.map(x => x.server.id).join() === 'ollama,lmstudio', 'antwortende Server: Ollama und LM Studio (andere still übergangen)')
  const ol = r[0].models
  ok(ol.length === 2 && !ol.some(m => /embed/.test(m.name)), 'Einbettungsmodell fällt weg')
  ok(ol[0].tools === true && ol[0].params === '14.8B' && ol[1].tools === false, 'Werkzeug-Fähigkeit aus Ollamas capabilities')
  ok(r[1].models.length === 1 && r[1].models[0].tools === true, 'LM Studio: gpt-oss als werkzeugfähig erkannt (Namensmuster)')
  // Ollama auf einem anderen Port: Der Port allein sagt es nicht
  const own = 'http://192.168.178.20:12000', other = 'http://192.168.178.20:12001'
  const o = fakeFetch({ [own + '/api/version']: { version: '0.12.0' }, [own + '/api/tags']: { models: [{ name: 'qwen3:8b', capabilities: ['completion', 'tools'] }] }, [other + '/api/tags']: { models: [] }, [other + '/v1/models']: { data: [{ id: 'qwen3' }] } })
  ok(localServers(own).at(-1)?.kind === 'openai' && (await findServer('custom', own, o.f))?.kind === 'ollama' && localServers(own + '/').at(-1)?.kind === 'ollama', 'eigener Server: Ollama wird an seiner Antwort erkannt, nicht am Port')
  ok((await probeLocal(own, o.f)).at(-1)?.models[0]?.name === 'qwen3:8b' && (await findServer('custom', other, o.f))?.kind === 'openai', 'Modelle kommen über die Ollama-Schnittstelle; llama.cpp (kennt /api/version nicht) bleibt OpenAI-kompatibel')
}

console.log('Nachrichten und Schemata')
{
  const msgs: Message[] = [{ role: 'user', content: 'x' }, { role: 'assistant', content: '', calls: [{ id: 'a1', name: 'run_drc', args: { limit: 3 } }] }, { role: 'tool', id: 'a1', name: 'run_drc', content: '{}' }]
  const o = wireMessages('ollama', msgs) as Record<string, unknown>[], a = wireMessages('openai', msgs) as Record<string, unknown>[]
  ok(JSON.stringify(o[1]) === '{"role":"assistant","content":"","tool_calls":[{"function":{"name":"run_drc","arguments":{"limit":3}}}]}' && (o[2] as { tool_name?: string }).tool_name === 'run_drc', 'Ollama: Argumente als Objekt, Antwort mit tool_name')
  ok(JSON.stringify(a[1]) === '{"role":"assistant","content":null,"tool_calls":[{"id":"a1","type":"function","function":{"name":"run_drc","arguments":"{\\"limit\\":3}"}}]}' && (a[2] as { tool_call_id?: string }).tool_call_id === 'a1', 'OpenAI: Argumente als Text, Antwort mit tool_call_id')
  const sl = slimSchema({ $schema: 'x', type: 'object', additionalProperties: false, properties: { a: { type: 'object', additionalProperties: false } } })
  ok(JSON.stringify(sl) === '{"type":"object","properties":{"a":{"type":"object"}}}', 'Schema: $schema und additionalProperties entfernt')
  ok(JSON.stringify(thinkFor('qwen3:14b')) === '{"think":false}' && JSON.stringify(thinkFor('gpt-oss:20b')) === '{"think":"low"}' && JSON.stringify(thinkFor('llama3.2')) === '{}', 'Nachdenken: Qwen3 aus, gpt-oss niedrig, andere ohne Schalter')
}

console.log('Werkzeugaufruf als Text (kleine Modelle)')
{
  const names = new Set(['run_drc', 'list_nets'])
  const a = callsInText('<tool_call>\n{"name": "run_drc", "arguments": {"limit": 5}}\n</tool_call>', names)
  ok(a.calls.length === 1 && a.calls[0].args.limit === 5 && a.rest === '', '<tool_call>…</tool_call>')
  const b = callsInText('Ich prüfe:\n```json\n{"name":"list_nets","parameters":{"name":"GND"}}\n```', names)
  ok(b.calls[0]?.name === 'list_nets' && b.calls[0].args.name === 'GND' && b.rest === 'Ich prüfe:', '```json …``` mit parameters, Text davor bleibt')
  ok(callsInText('{"name":"rm_rf","arguments":{}}', names).calls.length === 0, 'unbekannter Name wird nicht ausgeführt')
  ok(callsInText('Die Platine ist {gut}.', names).calls.length === 0, 'normaler Text bleibt Text')
}

console.log('Ein Schritt: Ollama (NDJSON) und OpenAI (SSE)')
{
  const server = localServers()[0]
  const { f, sent } = fakeFetch({}, [[
    nd({ message: { content: 'Ich <think>geheim' } }), nd({ message: { content: ' weiter</think>schaue nach.' } }),
    nd({ message: { content: '', tool_calls: [{ function: { name: 'run_drc', arguments: { limit: 2 } } }] } }), nd({ done: true })]])
  let shown = ''
  const t = await step({ server, model: 'qwen3:14b', messages: [{ role: 'user', content: 'x' }], tools: [], context: 16384, signal: new AbortController().signal, f, onText: s => { shown += s } })
  ok(shown === 'Ich schaue nach.' && t.text === shown, `Denkblock ausgeblendet: „${shown}"`)
  ok(t.calls.length === 1 && t.calls[0].name === 'run_drc' && t.calls[0].args.limit === 2, 'Werkzeugaufruf erkannt')
  ok(sent[0].url.endsWith('/api/chat') && (sent[0].body.options as { num_ctx: number }).num_ctx === 16384 && sent[0].body.think === false, 'Ollama: /api/chat, Kontext 16384, Nachdenken aus')

  const lm = localServers()[1]
  const o = fakeFetch({}, [[
    sse({ choices: [{ delta: { content: 'Moment' } }] }),
    sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'list_', arguments: '{"na' } }] } }] }),
    sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'nets', arguments: 'me":"GND"}' } }] } }] }),
    'data: [DONE]\n\n']])
  const u = await step({ server: lm, model: 'gpt-oss', messages: [], tools: [], context: 8192, signal: new AbortController().signal, f: o.f, onText: () => undefined })
  ok(u.text === 'Moment' && u.calls[0]?.id === 'call_1' && u.calls[0].name === 'list_nets' && u.calls[0].args.name === 'GND', 'OpenAI: Aufruf aus Stücken zusammengesetzt')
  ok(o.sent[0].url.endsWith('/v1/chat/completions'), 'OpenAI: /v1/chat/completions')

  // Denkblock an jeder Stelle zerteilt
  const full = 'Vor <think>geheim < b </think>nach <b>fett</b> <', want = 'Vor nach <b>fett</b> <'
  let bad = 0
  for (let i = 0; i <= full.length; i++) for (let k = i; k <= full.length; k++) { const t = thinkFilter(); if (t.push(full.slice(0, i)) + t.push(full.slice(i, k)) + t.push(full.slice(k)) + t.end() !== want) bad++ }
  const one = thinkFilter()
  ok(bad === 0 && [...full].map(c => one.push(c)).join('') + one.end() === want, 'Denkblock: Tags dürfen beliebig auf Stücke verteilt sein, nichts geht verloren')
}

console.log('Weiterleitungen')
{
  // „Internet": bekommt nie etwas zu sehen; der lokale Server leitet alles dorthin um
  let leaked = 0
  const net = createServer((req, res) => { leaked++; req.resume(); res.end('{}') }), lan = createServer((req, res) => { req.resume(); res.writeHead(307, { Location: `http://127.0.0.1:${(net.address() as AddressInfo).port}/fremd` }).end() })
  await Promise.all([net, lan].map(s => new Promise<void>(r => s.listen(0, '127.0.0.1', () => r()))))
  const base = `http://127.0.0.1:${(lan.address() as AddressInfo).port}`, why = async (p: Promise<unknown>) => { try { await p; return 'kein Fehler' } catch (e) { return (e as Error).message } }
  const signal = new AbortController().signal, msgs: string[] = []
  for (const kind of ['ollama', 'openai'] as const) {
    const server = { id: 'custom', name: 'x', kind, base }
    msgs.push(await why(step({ server, model: 'm', messages: [{ role: 'user', content: 'Projekt' }], tools: [], context: 4096, signal, onText: () => undefined })))
    msgs.push(await why(localAssess({ server, model: 'm', prompt: 'Projekt', signal })))
  }
  msgs.push(await why(ollamaEmbedder(base)(['Projekt'], 'doc')))
  await probeLocal(base, (u, i) => String(u).startsWith(base) ? fetch(u, i) : Promise.reject(new TypeError('fetch failed')))
  ok(leaked === 0 && msgs.every(m => /leitet auf eine andere Adresse um/.test(m)), 'Gespräch, Entwurf, Einbettung und Modellsuche folgen keiner Weiterleitung – nichts verlässt den lokalen Server')
  net.close(); lan.close()
}

console.log('Ganzer Auftrag')
{
  const server = localServers()[0]
  const calls: string[] = []
  const runner: ToolRunner = {
    list: async () => [{ name: 'run_drc', description: 'Regelprüfung', inputSchema: { type: 'object', properties: {} } }],
    call: async (name, args) => { calls.push(name + JSON.stringify(args)); return { ok: true, text: '{"errors":0}' } }
  }
  const { f, sent } = fakeFetch({}, [
    [nd({ message: { content: '', tool_calls: [{ function: { name: 'run_drc', arguments: {} } }] } })],
    [nd({ message: { content: 'Keine Fehler.' } })]
  ])
  const ev: ChatEvent[] = [], history: Message[] = []
  await runLocalChat({ server, model: 'qwen3:14b', prompt: 'Prüfe', system: 'SYS', runner, history, f }, e => ev.push(e)).done
  ok(calls.join() === 'run_drc{}', 'Werkzeug ausgeführt')
  ok(ev.map(e => e.type).join() === 'start,tool,tool_result,text,done', 'Ereignisse: start, tool, tool_result, text, done')
  ok(history.map(m => m.role).join() === 'system,user,assistant,tool,assistant', 'Verlauf: system, user, assistant, tool, assistant')
  ok(((sent[1].body.messages as { role: string }[]).at(-1))?.role === 'tool', 'zweiter Schritt bekommt das Werkzeugergebnis')
  const d = ev.at(-1) as { type: string; ok?: boolean; turns?: number }
  ok(d.type === 'done' && d.ok === true && d.turns === 2, 'fertig nach 2 Schritten')

  // Fortsetzen: Systemprompt nicht doppelt
  const g = fakeFetch({}, [[nd({ message: { content: 'Gern.' } })]])
  await runLocalChat({ server, model: 'qwen3:14b', prompt: 'Danke', system: 'SYS', runner, history, f: g.f }, () => undefined).done
  ok(history.filter(m => m.role === 'system').length === 1 && history.at(-1)?.content === 'Gern.', 'Fortsetzen hängt an, ohne zweiten Systemprompt')

  // Schleife: dreimal derselbe Aufruf → Hinweis, dann Schluss
  const same = nd({ message: { content: '', tool_calls: [{ function: { name: 'run_drc', arguments: {} } }] } })
  const h = fakeFetch({}, [[same], [same], [same], [nd({ message: { content: 'Fertig.' } })]])
  const hist2: Message[] = []
  await runLocalChat({ server, model: 'm', prompt: 'x', system: 'S', runner, history: hist2, f: h.f }, () => undefined).done
  ok(hist2.some(m => m.role === 'user' && /mehrfach wiederholt/.test(m.content)), 'Wiederholung erkannt, Modell wird zum Abschluss gebeten')
  /** Regel der OpenAI-Schnittstelle: auf tool_calls folgt je Aufruf genau eine tool-Nachricht; am Ende steht das Modell */
  const strict = (hist: Message[]) => {
    const w = wireMessages('openai', hist) as { role: string; tool_calls?: { id: string }[]; tool_call_id?: string }[]
    for (let i = 0; i < w.length; i++) {
      const ids = w[i].tool_calls?.map(c => c.id) ?? []
      if (w.slice(i + 1, i + 1 + ids.length).map(m => m.tool_call_id).join() !== ids.join()) return false
      if (w[i].role === 'tool' ? i === 0 : w[i + 1 + ids.length]?.role === 'tool') return false
    }
    return w.at(-1)?.role === 'assistant'
  }
  ok(strict(hist2) && strict(history), 'nach der Wiederholung bleibt der Verlauf gültig: jeder Aufruf hat seine Antwort')

  // Anhalten mitten in den Werkzeugen: zwei Aufrufe, der erste läuft noch
  const two = nd({ message: { content: 'Ich prüfe.', tool_calls: [{ function: { name: 'run_drc', arguments: { a: 1 } } }, { function: { name: 'run_drc', arguments: { a: 2 } } }] } })
  let release = () => {}, started = () => {}
  const begun = new Promise<void>(r => { started = r })
  const slow: ToolRunner = { list: runner.list, call: () => new Promise(r => { release = () => r({ ok: true, text: 'spät' }); started() }) }
  const hist3: Message[] = [], ev4: ChatEvent[] = []
  const r3 = runLocalChat({ server, model: 'm', prompt: 'x', system: 'S', runner: slow, history: hist3, f: fakeFetch({}, [[two]]).f }, e => ev4.push(e))
  await begun; r3.stop()
  const len = hist3.length, n4 = ev4.length
  ok(strict(hist3) && hist3.filter(m => m.role === 'tool').length === 2 && ev4.at(-1)?.type === 'done', 'Anhalten während der Werkzeuge: offene Aufrufe bekommen eine Antwort')
  const next = runLocalChat({ server, model: 'm', prompt: 'weiter', system: 'S', runner, history: hist3, f: fakeFetch({}, [[nd({ message: { content: 'Gern.' } })]]).f }, () => undefined)
  release(); await r3.done; await next.done
  ok(hist3.length === len + 2 && ev4.length === n4 && strict(hist3) && hist3.at(-1)?.content === 'Gern.', 'das verspätete Ergebnis stört das nächste Gespräch nicht')

  // Anhalten mitten im Text und Fehler des Servers: Frage bleibt, Verlauf bleibt gültig
  const hist4: Message[] = []
  let cut = () => {}
  const half = (async (_u: unknown, i?: RequestInit) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(nd({ message: { content: 'Halb fertig' } }))); i?.signal?.addEventListener('abort', () => c.error(new Error('abgebrochen'))) } }), { status: 200 })) as typeof fetch
  const r4 = runLocalChat({ server, model: 'm', prompt: 'Frage', system: 'S', runner, history: hist4, f: half }, e => { if (e.type === 'text') cut() })
  await new Promise<void>(r => { cut = r }); r4.stop(); await r4.done
  ok(strict(hist4) && /^Halb fertig\n/.test(hist4.at(-1)!.content), 'Anhalten im Text: der angefangene Text bleibt im Verlauf')
  const hist5: Message[] = []
  await runLocalChat({ server, model: 'm', prompt: 'Frage', system: 'S', runner, history: hist5, f: (async () => new Response('kaputt', { status: 500 })) as typeof fetch }, () => undefined).done
  ok(strict(hist5) && hist5.some(m => m.role === 'user' && m.content === 'Frage'), 'Serverfehler: Verlauf bleibt gültig, die Frage bleibt')

  // Schrittgrenze
  const ev6: ChatEvent[] = [], hist6: Message[] = [], call = (a: number) => [nd({ message: { content: '', tool_calls: [{ function: { name: 'run_drc', arguments: { a } } }] } })]
  await runLocalChat({ server, model: 'm', prompt: 'x', system: 'S', runner, history: hist6, maxSteps: 3, f: fakeFetch({}, [call(1), call(2), call(3)]).f }, e => ev6.push(e)).done
  const d6 = ev6.at(-1) as { turns?: number; text?: string }
  ok(d6.turns === 3 && /Nach 3 Schritten/.test(d6.text ?? '') && strict(hist6), 'Schrittgrenze: 3 von 3 Schritten gemeldet, Verlauf gültig')

  // Server weg
  const ev3: ChatEvent[] = []
  await runLocalChat({ server, model: 'm', prompt: 'x', system: 'S', runner, history: [], f: (async () => { throw new TypeError('fetch failed') }) as typeof fetch }, e => ev3.push(e)).done
  ok(ev3.some(e => e.type === 'error' && /Ollama antwortet nicht/.test(e.text)), 'Server aus: verständliche Meldung')
}

console.log('Rechner und Empfehlung')
{
  const base: Hardware = { os: 'windows', cpu: 'x', cores: 16, ramGB: 32, freeRamGB: 20, gpus: [], unified: false, diskFreeGB: 500 }
  const pick = (hw: Hardware) => recommend(hw).find(r => r.recommended)?.model
  const g = (name: string, vramGB: number) => ({ name, vramGB, vendor: vendorOf(name), integrated: isIntegrated(name, vramGB) })
  ok(pick({ ...base, gpus: [g('NVIDIA GeForce RTX 5080', 15.9), g('AMD Radeon(TM) Graphics', 2)] }) === 'gpt-oss:20b', 'RTX 5080 (16 GB) → gpt-oss 20B; Prozessorgrafik zählt nicht')
  ok(pick({ ...base, gpus: [g('NVIDIA GeForce RTX 4070', 12)] }) === 'qwen3:14b', 'RTX 4070 (12 GB) → Qwen3 14B')
  ok(pick({ ...base, gpus: [g('NVIDIA GeForce RTX 4060 Laptop GPU', 8)] }) === 'qwen3:8b', 'Laptop RTX 4060 (8 GB) → Qwen3 8B')
  ok(pick({ ...base, ramGB: 16, gpus: [g('Intel(R) Iris(R) Xe Graphics', 0.1)] }) === 'qwen3:4b', 'Laptop ohne Grafikkarte, 16 GB → Qwen3 4B (Prozessor)')
  ok(pick({ ...base, os: 'mac', ramGB: 32, unified: true, gpus: [{ name: 'Apple M3 Pro', vramGB: 32, vendor: 'apple', integrated: false }] }) === 'gpt-oss:20b', 'Mac M3 Pro 32 GB (gemeinsamer Speicher) → gpt-oss 20B')
  ok(pick({ ...base, os: 'mac', ramGB: 16, unified: true, gpus: [{ name: 'Apple M2', vramGB: 16, vendor: 'apple', integrated: false }] }) === 'qwen3:8b', 'MacBook Air 16 GB → Qwen3 8B')
  const full = recommend({ ...base, diskFreeGB: 8, gpus: [g('NVIDIA GeForce RTX 5080', 15.9)] })
  ok(!!full.find(r => r.model === 'gpt-oss:20b')?.note && full.find(r => r.recommended)?.model === 'qwen3:8b', 'Platte fast voll (8 GB): großes Modell mit Hinweis, Empfehlung weicht aus')
  ok(isIntegrated('Intel(R) Arc(TM) Graphics', 0.1) && !isIntegrated('Intel(R) Arc(TM) A770 Graphics', 16), 'Intel Arc im Prozessor vs. Arc-Grafikkarte')
  // A-169: Antwort der Registry-Abfrage – `null` und leere Einträge sind keine Grafikkarte und halten die übrigen nicht auf
  const reg = (v: unknown) => gpusFromRegistry(typeof v === 'string' ? v : JSON.stringify(v)).map(x => `${x.name}|${x.vramGB}|${x.integrated}`).join(' ')
  const card = { DriverDesc: 'NVIDIA GeForce RTX 5080', 'HardwareInformation.qwMemorySize': 17094934528, 'HardwareInformation.MemorySize': 4293918720 }
  ok(['', 'null', '[]', '[null]', '{}', '"x"', '17', 'kein JSON'].every(t => reg(t) === '') && reg(card) === 'NVIDIA GeForce RTX 5080|15.9|false' && reg([null, {}, card, card]) === reg(card), 'Registry: null, leer oder unlesbar → keine Karte; Lücken und Doppelte stören nicht')
  ok(reg({ DriverDesc: 'Intel(R) HD Graphics 520', 'HardwareInformation.qwMemorySize': null, 'HardwareInformation.MemorySize': [0, 0, 0, 64] }) === 'Intel(R) HD Graphics 520|1|true', 'Registry: Speichergröße als Bytefolge')
  if (process.platform === 'win32') {
    // ein fremdes powershell.exe/nvidia-smi.exe weiter vorn im Suchpfad kommt nicht zum Zug
    const dir = mkdtempSync(join(tmpdir(), 'hardware-')), old = process.env.PATH
    const cards = async () => JSON.stringify((await detectHardware()).gpus)
    const real = await cards()
    for (const n of ['powershell.exe', 'nvidia-smi.exe']) copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe'), join(dir, n))
    process.env.PATH = dir
    try { ok(await cards() === real, `Rechner erkannt, auch wenn vorn im Suchpfad fremde Programme liegen (${JSON.parse(real).length} Grafikkarten)`) } finally { process.env.PATH = old; rmSync(dir, { recursive: true, force: true }) }
  }
  ok(hardwareLine({ ...base, gpus: [g('NVIDIA GeForce RTX 5080', 15.9)] }).startsWith('NVIDIA GeForce RTX 5080 mit 15,9 GB Grafikspeicher'), 'Zeile mit deutschem Komma: ' + hardwareLine({ ...base, gpus: [g('NVIDIA GeForce RTX 5080', 15.9)] }))
}

console.log('Modell laden: Fortschritt')
{
  const layers = new Map<string, { total: number; done: number }>()
  ok(pullProgress(layers, { status: 'pulling manifest' }) === undefined, 'vor den Schichten: kein Anteil')
  pullProgress(layers, { digest: 'a', total: 800, completed: 400 })
  const p = pullProgress(layers, { digest: 'b', total: 200, completed: 0 })
  ok(p === 0.4, `zwei Schichten 400/800 und 0/200 → 40 % (${p})`)
  ok(pullProgress(layers, { digest: 'b', total: 200, completed: 200 }) === 0.6, 'zweite Schicht fertig → 60 %')
}

console.log('Werkzeugergebnisse kürzen')
{
  // lange Ergebnisse (plan_design, list_blocks) wurden nach 6000 Zeichen abgeschnitten – „next" und halbe Listen fehlten.
  // Jetzt: wichtige Felder zuerst, erst dann kürzen, und sagen, was fehlt.
  const big = { requirements: { name: 'x', summary: 'y'.repeat(400) }, blocks: Array.from({ length: 120 }, (_, i) => ({ id: 'b' + i, why: 'weil '.repeat(30) })), decisions: Array.from({ length: 30 }, () => 'd'.repeat(300)), blocking: ['Mikrocontroller ESP8266: fehlt'], open_questions: [{ field: 'mcuAlt', question: 'Womit?', options: ['ESP32-S3 stattdessen'] }], next: 'Den Nutzer fragen.' }
  const text = JSON.stringify(big, null, 1)
  const c = clipResult(text, 4000)
  const o = JSON.parse(c) as Record<string, unknown>
  ok(text.length > 20000 && c.length <= 4000 && Object.keys(o)[0] === 'blocking' && Array.isArray(o.open_questions) && o.next === 'Den Nutzer fragen.', `gekürzt auf ${c.length} Zeichen: blocking, open_questions und next bleiben und stehen vorn`)
  ok(typeof o.gekuerzt === 'string' && /blocks/.test(o.gekuerzt as string) && !('blocks' in o), 'was fehlt, ist benannt (kein stiller Schnitt mitten im JSON)')
  ok(clipResult('kurz') === 'kurz' && clipResult(JSON.stringify({ a: 1 }, null, 1)) === JSON.stringify({ a: 1 }, null, 1), 'kurze Ergebnisse bleiben unverändert')
  const plain = clipResult('x'.repeat(20000), 5000)
  ok(plain.length < 5100 && /gekürzt/.test(plain), 'Text ohne JSON: abgeschnitten mit Hinweis')
  const arr = clipResult(JSON.stringify(Array.from({ length: 500 }, (_, i) => ({ id: i, t: 'abc' })), null, 4), 12000)
  ok(Array.isArray(JSON.parse(arr)) && JSON.parse(arr).length === 500, 'eingerücktes JSON, das ohne Einrückung passt, bleibt vollständig')
}

console.log(failed ? `\n${failed} FEHLER` : '\nLokaler Assistent: alles in Ordnung')
if (failed) process.exit(1)
