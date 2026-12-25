// Werkzeugliste für Claude knapp halten: ersetzte Einzelwerkzeuge nicht mehr anbieten (aufrufbar bleiben sie) und im Schema
// weglassen, was nichts sagt ($schema, Grenzen der Ganzzahlen, der Hinweis auf nicht genutzte Hintergrundaufträge).
// Dazu falsche Angaben auf Deutsch melden, mit den Namen, die das Werkzeug kennt.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

type Tool = { name: string; inputSchema?: unknown; execution?: unknown }
type Handler = (req: unknown, extra: unknown) => Promise<unknown>
const slim = (v: unknown): unknown => Array.isArray(v) ? v.map(slim) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== '$schema' && k !== 'propertyNames' && !((k === 'minimum' || k === 'maximum') && Math.abs(x as number) === Number.MAX_SAFE_INTEGER)).map(([k, x]) => [k, slim(x)])) : v

/** Meldung des SDK bei falschen Angaben übersetzen; alles andere bleibt */
export function germanInvalid(text: string, keys: string[]): string {
  const m = /Invalid arguments for tool (\w+): ([\s\S]*)$/.exec(text); if (!m) return text
  let issues: { path?: (string | number)[]; message?: string; code?: string; keys?: string[] }[]
  try { issues = JSON.parse(m[2]); if (!Array.isArray(issues)) throw 0 } catch { return `${m[1]}: Angaben passen nicht (${m[2].slice(0, 600)}). Möglich: ${keys.join(', ')}.` }
  const where = (p?: (string | number)[]) => (p ?? []).reduce<string>((s, x) => typeof x === 'number' ? `${s}[${x}]` : s ? `${s}.${x}` : x, '')
  const lines = issues.slice(0, 15).map(i => i.code === 'unrecognized_keys' ? `${i.keys?.join(', ')} gibt es ${i.path?.length ? `in ${where(i.path)} ` : ''}nicht` : `${where(i.path) || 'Angaben'}: ${i.message ?? 'passt nicht'}`)
  return `${m[1]}: ${lines.join('; ')}. Nichts geändert. Mögliche Angaben: ${keys.join(', ') || '(keine)'}.`
}

/** Nach dem Anmelden aller Werkzeuge einmal je Server aufrufen */
export function slimToolList(server: McpServer, hidden: ReadonlySet<string>): void {
  const map = (server.server as unknown as { _requestHandlers?: Map<string, Handler> })._requestHandlers
  const list = map?.get('tools/list'), call = map?.get('tools/call')
  if (!list || !call) return // andere SDK-Fassung: dann eben die ganze Liste
  const all = async () => ((await list({ method: 'tools/list', params: {} }, {})) as { tools: Tool[] }).tools
  server.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (await all()).filter(t => !hidden.has(t.name)).map(({ execution: _, ...t }) => ({ ...t, inputSchema: slim(t.inputSchema) })) }) as never)
  server.server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    const out = await call(req, extra) as { isError?: boolean; content?: { type: string; text?: string }[] }, text = out.isError ? out.content?.[0]?.text : undefined
    if (!text || !/^MCP error -32602.*Invalid arguments/s.test(text)) return out as never
    const t = (await all()).find(x => x.name === req.params.name), keys = Object.keys((t?.inputSchema as { properties?: object } | undefined)?.properties ?? {})
    return { ...out, content: [{ type: 'text', text: germanInvalid(text, keys) }] } as never
  })
}
