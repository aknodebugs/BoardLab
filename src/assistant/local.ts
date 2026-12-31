// Assistent mit einem lokalen Modell – läuft komplett auf dem eigenen Rechner, auch ohne Internet (z. B. im Flugzeug).
// Unterstützt werden Ollama (eigene Schnittstelle, damit der Kontext groß genug eingestellt werden kann) und alle
// Server mit OpenAI-kompatibler Schnittstelle: LM Studio, llama.cpp (llama-server), Jan, LocalAI, vLLM.
// Die Werkzeuge sind dieselben wie für Claude: Der Kreislauf hier spricht über die Live-Brücke (MCP über HTTP auf
// 127.0.0.1) mit dem offenen Projekt. Es geht nichts ins Internet und es fallen keine Kosten an.
import type { ChatEvent } from './claude'

export type LocalKind = 'ollama' | 'openai'
export interface LocalServer { id: string; name: string; kind: LocalKind; base: string }
export interface LocalModel { server: string; name: string; label: string; size?: number; params?: string; tools?: boolean; context?: number }

/** Eigene Adressen, hinter denen Ollama antwortet (der Port allein sagt es nicht) – merkt sich findServer/probeLocal */
const ollamaAt = new Set<string>()
const baseOf = (custom?: string) => custom?.trim().replace(/\/+$/, '').replace(/\/v1$/, '') ?? ''
/** Bekannte Standard-Adressen; eine eigene Adresse aus den Einstellungen kommt dazu. */
export function localServers(custom?: string): LocalServer[] {
  const out: LocalServer[] = [
    { id: 'ollama', name: 'Ollama', kind: 'ollama', base: 'http://127.0.0.1:11434' },
    { id: 'lmstudio', name: 'LM Studio', kind: 'openai', base: 'http://127.0.0.1:1234' },
    { id: 'llamacpp', name: 'llama.cpp', kind: 'openai', base: 'http://127.0.0.1:8080' },
    { id: 'jan', name: 'Jan', kind: 'openai', base: 'http://127.0.0.1:1337' }
  ]
  const c = baseOf(custom)
  if (c && isLocalUrl(c) && !out.some(s => s.base === c)) out.push({ id: 'custom', name: 'Eigener Server', kind: /:11434$/.test(c) || ollamaAt.has(c) ? 'ollama' : 'openai', base: c })
  return out
}
/** Antwortet an der eigenen Adresse Ollama? /api/version kennen llama.cpp und LM Studio nicht, /api/tags andere Oberflächen nicht. */
async function detectOllama(custom: string | undefined, f: Fetch): Promise<void> {
  const s = localServers(custom).find(x => x.id === 'custom')
  if (s?.kind !== 'openai') return
  try {
    const [v, t] = await Promise.all([getJson(f, s.base + '/api/version'), getJson(f, s.base + '/api/tags')]) as [{ version?: unknown }, { models?: unknown }]
    if (typeof v.version === 'string' && Array.isArray(t.models)) ollamaAt.add(s.base)
  } catch { /* kein Ollama */ }
}
/** Server zu einer Modellwahl; bei der eigenen Adresse wird zuerst geklärt, was dort läuft. */
export async function findServer(id: string, custom?: string, f: Fetch = fetch): Promise<LocalServer | undefined> {
  if (id === 'custom') await detectOllama(custom, f)
  return localServers(custom).find(s => s.id === id)
}

/**
 * Nur dieser Rechner oder das eigene Netz (z. B. der Desktop-PC, wenn man am Laptop sitzt) – nie ein Server im Internet:
 * Projektdaten verlassen so nie das eigene Netz, und es kann nichts kosten.
 */
export function isLocalUrl(u: string): boolean {
  let h: string
  try { const x = new URL(u); if (!/^https?:$/.test(x.protocol)) return false; h = x.hostname.replace(/^\[|\]$/g, '').toLowerCase() } catch { return false }
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home.arpa')) return true
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h)
  if (v4) { const [a, b] = [+v4[1], +v4[2]]; return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) }
  return /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h)
}

export type Fetch = typeof fetch
/**
 * Abruf bei einem lokalen Server. Weiterleitungen werden abgelehnt: Sonst könnte er die Anfrage samt Projektinhalt an eine
 * Adresse im Internet schicken lassen, und die Prüfung mit isLocalUrl wäre wertlos.
 */
export async function localFetch(f: Fetch, url: string, init: RequestInit = {}): Promise<Response> {
  const r = await f(url, { ...init, redirect: 'manual' })
  if (r.type !== 'opaqueredirect' && (r.status < 300 || r.status > 399)) return r
  await r.body?.cancel().catch(() => undefined)
  throw new Error(`Der lokale Server ${new URL(url).host} leitet auf eine andere Adresse um. Das lehnt BoardLab ab, damit dein Projekt nicht aus dem eigenen Netz gelangt.`)
}
const getJson = async (f: Fetch, url: string, ms = 1500): Promise<unknown> => {
  const r = await localFetch(f, url, { signal: AbortSignal.timeout(ms) })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
}

/** Modelle, die kein Gespräch führen können (Einbettungen, Bild-/Tonmodelle) – fallen aus der Liste. */
const NOT_CHAT = /embed|nomic-bert|bge-|e5-|rerank|whisper|clip|tts|moondream-proj/i
/** Modelle, die Werkzeugaufrufe nach unserer Erfahrung zuverlässig beherrschen (Namensmuster). */
export const TOOL_FAMILIES = /gpt-oss|qwen3|qwen2\.5|qwen-?2\.5|llama3\.[123]|llama-?4|mistral-small|mistral-nemo|ministral|devstral|magistral|granite3|granite-?4|command-r|hermes|firefunction|gemma-?3n?|gemma-?4|phi-?4|glm-?4|smollm3|nemotron/i

/** Fragt alle bekannten lokalen Server ab (je 1,5 s) und liefert, was antwortet, samt Modellen. */
export async function probeLocal(custom?: string, f: Fetch = fetch): Promise<{ server: LocalServer; models: LocalModel[] }[]> {
  await detectOllama(custom, f)
  const res = await Promise.all(localServers(custom).map(async (server): Promise<{ server: LocalServer; models: LocalModel[] } | null> => {
    try {
      if (server.kind === 'ollama') {
        const j = await getJson(f, server.base + '/api/tags') as { models?: { name: string; size?: number; details?: { parameter_size?: string; family?: string }; capabilities?: string[] }[] }
        const models = (j.models ?? []).filter(m => !NOT_CHAT.test(m.name) && !(m.capabilities && !m.capabilities.includes('completion')))
          .map(m => ({ server: server.id, name: m.name, label: m.name, ...(m.size ? { size: m.size } : {}), ...(m.details?.parameter_size ? { params: m.details.parameter_size } : {}),
            tools: m.capabilities ? m.capabilities.includes('tools') : TOOL_FAMILIES.test(m.name) }))
        return { server, models }
      }
      const j = await getJson(f, server.base + '/v1/models') as { data?: { id: string }[] }
      return { server, models: (j.data ?? []).filter(m => !NOT_CHAT.test(m.id)).map(m => ({ server: server.id, name: m.id, label: m.id, tools: TOOL_FAMILIES.test(m.id) })) }
    } catch { return null }
  }))
  return res.filter((r): r is { server: LocalServer; models: LocalModel[] } => !!r)
}

/** Modellwahl im Chatfenster: „local:<server>:<modell>" */
export const localChoice = (server: string, model: string) => `local:${server}:${model}`
export function parseChoice(v?: string): { server: string; model: string } | null {
  const m = /^local:([a-z]+):(.+)$/.exec(v ?? '')
  return m ? { server: m[1], model: m[2] } : null
}

// ---------- Werkzeuge ----------
export interface ToolDef { name: string; description?: string; inputSchema: Record<string, unknown> }
export interface ToolRunner {
  list(): Promise<ToolDef[]>
  call(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string }>
}
/** Schema für lokale Modelle verkleinern: $schema und additionalProperties stören manche Vorlagen, Beschreibungen bleiben. */
export function slimSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(slimSchema)
  if (!s || typeof s !== 'object') return s
  const o: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) if (k !== '$schema' && k !== 'additionalProperties') o[k] = slimSchema(v)
  return o
}
const asFunctions = (tools: ToolDef[]) => tools.map(t => ({ type: 'function', function: { name: t.name, description: (t.description ?? '').slice(0, 600), parameters: slimSchema(t.inputSchema) } }))

// ---------- Gespräch ----------
export interface Call { id: string; name: string; args: Record<string, unknown> }
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; calls?: Call[] }
  | { role: 'tool'; id: string; name: string; content: string }

/** Nachrichten in die Form des jeweiligen Servers bringen. */
export function wireMessages(kind: LocalKind, msgs: Message[]): unknown[] {
  return msgs.map(m => {
    if (m.role === 'assistant') {
      if (!m.calls?.length) return { role: 'assistant', content: m.content }
      return kind === 'ollama'
        ? { role: 'assistant', content: m.content, tool_calls: m.calls.map(c => ({ function: { name: c.name, arguments: c.args } })) }
        : { role: 'assistant', content: m.content || null, tool_calls: m.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
    }
    if (m.role === 'tool') return kind === 'ollama' ? { role: 'tool', tool_name: m.name, content: m.content } : { role: 'tool', tool_call_id: m.id, content: m.content }
    return m
  })
}

const parseArgs = (a: unknown): Record<string, unknown> => {
  if (a && typeof a === 'object' && !Array.isArray(a)) return a as Record<string, unknown>
  if (typeof a === 'string' && a.trim()) { try { const j = JSON.parse(a); return j && typeof j === 'object' ? j : {} } catch { return {} } }
  return {}
}

/**
 * Kleine Modelle schreiben den Werkzeugaufruf manchmal als Text statt als Aufruf – z. B. `<tool_call>{"name":…}</tool_call>`,
 * ```json {"name": …, "arguments": …}``` oder nur das JSON. Erkennt das, wenn der Name ein echtes Werkzeug ist.
 */
export function callsInText(text: string, names: Set<string>): { calls: Call[]; rest: string } {
  const calls: Call[] = []
  let rest = text
  const take = (raw: string): boolean => {
    try {
      const j = JSON.parse(raw) as { name?: string; arguments?: unknown; parameters?: unknown; function?: { name?: string; arguments?: unknown } }
      const name = j.name ?? j.function?.name, args = j.arguments ?? j.parameters ?? j.function?.arguments
      if (name && names.has(name)) { calls.push({ id: 'txt' + calls.length, name, args: parseArgs(args) }); return true }
    } catch { /* kein JSON */ }
    return false
  }
  rest = rest.replace(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g, (all, j: string) => take(j) ? '' : all)
  rest = rest.replace(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/g, (all, j: string) => take(j) ? '' : all)
  const t = rest.trim()
  if (!calls.length && t.startsWith('{') && t.endsWith('}') && take(t)) rest = ''
  return { calls, rest: rest.trim() }
}

/** Liest einen Datenstrom zeilenweise (NDJSON von Ollama, SSE „data: …" der OpenAI-Server). */
async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const rd = body.getReader(), dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await rd.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) yield l }
  }
  if (buf.trim()) yield buf.trim()
}

export interface Turn { text: string; calls: Call[] }

/** Blendet Denkblöcke (<think>…</think>) aus – auch wenn ein Tag auf zwei Stücke verteilt ankommt. */
export function thinkFilter(): { push(s: string): string; end(): string } {
  let inside = false, hold = ''
  return {
    push: s => {
      let rest = hold + s, out = ''
      for (;;) {
        const tag = inside ? '</think>' : '<think>', i = rest.indexOf(tag)
        if (i >= 0) { if (!inside) out += rest.slice(0, i); inside = !inside; rest = rest.slice(i + tag.length); continue }
        // Das Ende könnte der Anfang des Tags sein: bis zum nächsten Stück zurückhalten
        let k = Math.min(tag.length - 1, rest.length)
        while (k && !tag.startsWith(rest.slice(-k))) k--
        hold = rest.slice(rest.length - k)
        return inside ? out : out + rest.slice(0, rest.length - k)
      }
    },
    end: () => { const h = inside ? '' : hold; hold = ''; return h }
  }
}

/**
 * Nachdenken vor der Antwort (Ollama „think"): kostet bei Werkzeugarbeit viel Zeit und bringt wenig. Qwen3/DeepSeek-R1
 * lassen sich abschalten, gpt-oss nur auf „low" stellen; andere Modelle bekommen den Schalter nicht (sonst Fehler).
 */
export function thinkFor(model: string, think = false): { think?: boolean | 'low' | 'medium' | 'high' } {
  if (/gpt-oss/i.test(model)) return { think: think ? 'medium' : 'low' }
  if (/qwen3|deepseek-r1|magistral|smollm3/i.test(model) && !/qwen3.*instruct|coder/i.test(model)) return { think }
  return {}
}

/** Ein Schritt des Modells: streamt Text über onText und liefert Text und Werkzeugaufrufe. */
export async function step(o: { server: LocalServer; model: string; messages: Message[]; tools: unknown[]; context: number; signal: AbortSignal; think?: boolean; temperature?: number; f?: Fetch; onText: (t: string) => void }): Promise<Turn> {
  const f = o.f ?? fetch
  const ollama = o.server.kind === 'ollama'
  const url = o.server.base + (ollama ? '/api/chat' : '/v1/chat/completions')
  const body = ollama
    ? { model: o.model, messages: wireMessages('ollama', o.messages), tools: o.tools, stream: true, options: { num_ctx: o.context, temperature: o.temperature ?? 0.2 }, keep_alive: '30m', ...thinkFor(o.model, o.think) }
    : { model: o.model, messages: wireMessages('openai', o.messages), tools: o.tools, stream: true, temperature: o.temperature ?? 0.2 }
  const r = await localFetch(f, url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: o.signal })
  if (!r.ok || !r.body) {
    const t = await r.text().catch(() => '')
    if (/does not support tools|tools.*not supported/i.test(t)) throw new Error(`Das Modell ${o.model} kann keine Werkzeuge aufrufen. Bitte ein Modell mit Werkzeug-Unterstützung wählen (z. B. qwen3, gpt-oss).`)
    if (r.status === 404) throw new Error(`Modell ${o.model} nicht gefunden – ist es geladen bzw. heruntergeladen?`)
    throw new Error(`Der lokale Server meldet ${r.status}: ${t.slice(0, 300)}`)
  }
  let text = ''
  const calls: Call[] = []
  const partial = new Map<number, { id: string; name: string; args: string }>()
  const think = thinkFilter()
  const show = (s: string) => { if (s) { text += s; o.onText(s) } }
  const emit = (s: string) => show(think.push(s))
  for await (const l of lines(r.body)) {
    if (ollama) {
      let j: { message?: { content?: string; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] }; error?: string; done?: boolean }
      try { j = JSON.parse(l) } catch { continue }
      if (j.error) throw new Error(j.error)
      if (j.message?.content) emit(j.message.content)
      for (const c of j.message?.tool_calls ?? []) if (c.function?.name) calls.push({ id: c.id ?? 'c' + calls.length, name: c.function.name, args: parseArgs(c.function.arguments) })
    } else {
      if (!l.startsWith('data:')) continue
      const d = l.slice(5).trim()
      if (d === '[DONE]') break
      let j: { choices?: { delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[]; error?: { message?: string } }
      try { j = JSON.parse(d) } catch { continue }
      if (j.error) throw new Error(j.error.message ?? 'Fehler des lokalen Servers')
      const dl = j.choices?.[0]?.delta
      if (dl?.content) emit(dl.content)
      for (const c of dl?.tool_calls ?? []) {
        const k = c.index ?? 0, p = partial.get(k) ?? { id: '', name: '', args: '' }
        if (c.id) p.id = c.id
        if (c.function?.name) p.name += c.function.name
        if (c.function?.arguments) p.args += c.function.arguments
        partial.set(k, p)
      }
    }
  }
  show(think.end())
  for (const [k, p] of [...partial].sort((a, b) => a[0] - b[0])) if (p.name) calls.push({ id: p.id || 'c' + k, name: p.name, args: parseArgs(p.args) })
  return { text, calls }
}

export interface LocalChatOptions {
  server: LocalServer
  model: string
  prompt: string
  system: string
  runner: ToolRunner
  /** bisheriges Gespräch (wird fortgeschrieben) */
  history: Message[]
  /** Kontextlänge in Token (nur Ollama einstellbar) */
  context?: number
  /** Modell vor jeder Antwort nachdenken lassen (gründlicher, deutlich langsamer) */
  think?: boolean
  /** Zufall der Antworten (Standard 0,2) */
  temperature?: number
  /** nur diese Werkzeuge anbieten (Werkzeugprofil) */
  only?: string[]
  /** höchstens so viele Modellschritte je Auftrag */
  maxSteps?: number
  f?: Fetch
}

/**
 * Verlauf nach einem vorzeitigen Ende in Ordnung bringen: Jeder Werkzeugaufruf bekommt seine Antwort, und das Gespräch endet
 * mit einer Nachricht des Modells. Sonst lehnen strenge Server (OpenAI-Schnittstelle) jede weitere Anfrage ab.
 */
export function settleHistory(h: Message[], note: string, text = ''): void {
  let i = h.length - 1
  while (i >= 0 && h[i].role === 'tool') i--
  const a = h[i]
  if (a?.role === 'assistant') for (const c of (a.calls ?? []).slice(h.length - 1 - i)) h.push({ role: 'tool', id: c.id, name: c.name, content: note })
  if (h[h.length - 1]?.role !== 'assistant') h.push({ role: 'assistant', content: [text.trim(), `(${note})`].filter(Boolean).join('\n') })
}

/** Ein Auftrag an das lokale Modell: Modell → Werkzeuge → Modell …, bis es ohne Werkzeug antwortet. */
export function runLocalChat(o: LocalChatOptions, emit: (e: ChatEvent) => void): { stop: () => void; done: Promise<void> } {
  const ctl = new AbortController(), h = o.history
  let finished = false, streamed = ''
  const end = (e: ChatEvent) => { if (!finished) { finished = true; emit(e) } }
  const t0 = Date.now()
  const done = (async () => {
    try {
      const all = await o.runner.list(), defs = o.only ? all.filter(d => o.only!.includes(d.name)) : all
      // nach „Anhalten" gehört der Verlauf schon dem nächsten Auftrag: ab hier nach jedem Warten prüfen, nichts mehr anfügen
      if (ctl.signal.aborted) return
      const tools = asFunctions(defs), names = new Set(defs.map(d => d.name))
      if (!h.length) h.push({ role: 'system', content: o.system })
      h.push({ role: 'user', content: o.prompt })
      emit({ type: 'start', session: 'lokal', model: o.model })
      const max = o.maxSteps ?? 40
      let turns = 0, repeat = '', same = 0
      for (; turns < max; turns++) {
        const turn = await step({ server: o.server, model: o.model, messages: h, tools, context: o.context ?? 32768, signal: ctl.signal, think: o.think, temperature: o.temperature, f: o.f, onText: t => { if (ctl.signal.aborted) return; streamed += t; emit({ type: 'text', text: t }) } })
        if (ctl.signal.aborted) return
        let { text, calls } = turn
        if (!calls.length) { const t = callsInText(text, names); if (t.calls.length) { calls = t.calls; text = t.rest } }
        h.push({ role: 'assistant', content: text, ...(calls.length ? { calls } : {}) })
        const said = streamed.trim(); streamed = ''
        if (!calls.length) break
        if (said) emit({ type: 'text', text: '\n\n' })
        // dreimal derselbe Aufruf hintereinander: das Modell dreht sich im Kreis
        const key = JSON.stringify(calls.map(c => [c.name, c.args]))
        same = key === repeat ? same + 1 : 0; repeat = key
        if (same >= 2) { settleHistory(h, 'nicht ausgeführt: derselbe Aufruf wie eben'); h.push({ role: 'user', content: 'Du hast denselben Aufruf mehrfach wiederholt. Hör damit auf und fasse zusammen, was erreicht ist und was offen bleibt.' }); continue }
        for (const c of calls) {
          const id = `${turns}-${c.id}`
          emit({ type: 'tool', id, name: c.name, input: c.args })
          const r = names.has(c.name) ? await o.runner.call(c.name, c.args) : { ok: false, text: `Werkzeug ${c.name} gibt es nicht. Verfügbar: ${[...names].join(', ')}` }
          if (ctl.signal.aborted) return
          emit({ type: 'tool_result', id, ok: r.ok, text: r.text.slice(0, 4000) })
          // lange Ergebnisse kürzen, damit der Kontext kleiner Modelle reicht – das Wichtige (Sperren, Rückfragen, nächster Schritt) bleibt
          h.push({ role: 'tool', id: c.id, name: c.name, content: clipResult(r.text) })
        }
      }
      if (turns >= max) settleHistory(h, `nach ${max} Schritten angehalten`)
      end({ type: 'done', ok: true, text: turns >= max ? `Nach ${max} Schritten angehalten – mit „weiter" geht es weiter.` : '', session: 'lokal', turns: Math.min(turns + 1, max), seconds: Math.round((Date.now() - t0) / 100) / 10 })
    } catch (e) {
      if (ctl.signal.aborted) return
      if (h.length) settleHistory(h, 'abgebrochen: Fehler des lokalen Servers', streamed)
      const m = (e as Error).message
      end({ type: 'error', text: /fetch failed|ECONNREFUSED/i.test(m) ? `${o.server.name} antwortet nicht (${o.server.base}). Läuft der Server?` : m })
    }
  })()
  return { stop: () => { if (!finished) { ctl.abort(); if (h.length) settleHistory(h, 'vom Nutzer angehalten', streamed); end({ type: 'done', ok: false, text: 'Angehalten.', session: 'lokal' }) } }, done }
}

/** Felder eines Werkzeugergebnisses, die ein Modell auf jeden Fall lesen muss – sie stehen nach dem Kürzen vorn. */
const KEY_FIELDS = ['buildable', 'blocking', 'open_questions', 'answers_applied', 'answers_not_understood', 'notes', 'next', 'problems', 'coverage', 'still_open', 'errors', 'verdict']
/**
 * Werkzeugergebnis für den Kontext kürzen (Vorgabe 12 000 Zeichen): JSON wird ohne Einrückung und mit den wichtigen
 * Feldern zuerst ausgegeben, erst dann abgeschnitten – so gehen Sperren, Rückfragen und „next" nie verloren. Was fehlt,
 * steht am Ende als Liste der gekürzten Felder.
 */
export function clipResult(text: string, max = 12000): string {
  if (text.length <= max) return text
  let obj: unknown
  try { obj = JSON.parse(text) } catch { return text.slice(0, max) + '\n… (gekürzt)' }
  const compact = JSON.stringify(obj)
  if (compact.length <= max) return compact
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return compact.slice(0, max) + '\n… (gekürzt; mit engeren Angaben erneut aufrufen)'
  const o = obj as Record<string, unknown>, keys = [...KEY_FIELDS.filter(k => k in o), ...Object.keys(o).filter(k => !KEY_FIELDS.includes(k))]
  const out: Record<string, unknown> = {}, cut: string[] = []
  let used = 2
  for (const k of keys) {
    const part = JSON.stringify(o[k]) ?? 'null', len = k.length + part.length + 4
    if (used + len <= max - 200 || (KEY_FIELDS.includes(k) && used + len <= max * 1.5)) { out[k] = o[k]; used += len } else cut.push(k)
  }
  return JSON.stringify(cut.length ? { ...out, gekuerzt: `Aus Platzgründen fehlen die Felder: ${cut.join(', ')}.` } : out)
}

/** Werkzeugprofil „kompakt": was lokale Modelle für Aufträge am offenen Projekt meist brauchen – weniger Text im Kontext. */
export const COMPACT_TOOLS = ['project_summary', 'list_components', 'list_nets', 'net_overview', 'move_component', 'check_layout', 'run_drc', 'design_review', 'guided_review', 'get_rules', 'set_rules', 'set_net_class', 'set_net_color', 'parts_table', 'set_part_fields', 'add_test_point', 'add_via', 'add_track', 'route_all', 'calc_trace', 'calc_clearance', 'search_knowledge']

/** Werkzeugergebnisse ohne Einrückung (spart bei JSON gut ein Drittel der Token). */
export function compactRunner(r: ToolRunner): ToolRunner {
  return { list: () => r.list(), call: async (n, a) => { const x = await r.call(n, a); try { return { ok: x.ok, text: JSON.stringify(JSON.parse(x.text)) } } catch { return x } } }
}

/** Empfehlungen je Rechner (Stand Ende 2026), für das Chatfenster und die Hilfe. */
export const LOCAL_TIPS: { model: string; need: string; why: string }[] = [
  { model: 'gpt-oss:20b', need: 'ab 16 GB Grafikspeicher oder 24 GB Mac', why: 'ruft Werkzeuge am zuverlässigsten auf, schnell' },
  { model: 'qwen3:14b', need: 'ab 12 GB Grafikspeicher oder 16 GB Mac', why: 'folgt Anweisungen gut, deutsch ordentlich' },
  { model: 'qwen3:8b', need: 'Laptop mit 8 GB Grafikspeicher oder 16 GB RAM', why: 'kleinste Größe, die noch sinnvoll baut' }
]
