// Werkzeugliste für Claude knapp halten, sie steht in jedem Gespräch:
//  – Beschreibungen in tools.ts & Co. dürfen „kurz¦ausführlich" heißen: In der Liste steht nur, was vor dem ¦ steht, also was
//    zur Auswahl und zum richtigen Aufruf nötig ist. Den ganzen Text liefern tool_help und die Meldung bei falschen Angaben.
//  – Ersetzte Einzelwerkzeuge werden nicht mehr angeboten, bleiben aber aufrufbar.
//  – Kleine Objekte in Listen und Angaben ({x, y}, Ausschnitt, Bauteil) stehen als eine Zeile im Kurztext statt als eigenes Schema.
//  – Was nach dem Protokoll ohnehin gilt (readOnlyHint: false), steht nicht da.
//  – Zahlengrenzen und Schreibweisen prüft der Server; sie stehen in tool_help und in der Fehlermeldung, nicht in der Liste.
// Dazu falsche Angaben auf Deutsch melden, mit den Namen, die das Werkzeug kennt.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

/** trennt den Kurztext der Liste von den Einzelheiten; ¦¦ = dahinter steht ein eigener ausführlicher Text */
const MORE = '¦'
/** am Anfang der Beschreibung einer Angabe: Ihre Felder stehen nicht einzeln in der Liste, der Kurztext nennt die üblichen */
const FOLD = '▸'
export const short = (text: string) => text.split(MORE)[0].replace(FOLD, '').trim().replace(/[,;:–(]$/, '').trim()
export const full = (text: string) => (text.split(MORE + MORE)[1] ?? text.replaceAll(MORE, '')).replace(FOLD, '').trim()

type Schema = { type?: string; description?: string; properties?: Record<string, Schema>; items?: Schema; required?: string[]; enum?: unknown[]; const?: unknown; anyOf?: Schema[]; additionalProperties?: boolean | Schema; [k: string]: unknown }
export type ToolEntry = { name: string; description?: string; annotations?: { readOnlyHint?: boolean }; inputSchema?: Schema; execution?: unknown }
type Handler = (req: unknown, extra: unknown) => Promise<unknown>

/** Angaben des Schemas, die nur der Prüfung dienen */
const CHECKS = new Set(['$schema', 'propertyNames', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern'])
const BRIEF: Record<string, string> = { string: 'Text', number: 'Zahl', integer: 'Zahl', boolean: 'true/false' }
/** Objekt nur aus einfachen Feldern als eine Zeile: „{x, y}", „{ref: Text, side?: top | bottom}"; undefined, wenn sich eines nicht so schreiben lässt */
function oneLine(s: Schema): string | undefined {
  if (s.type !== 'object' || !s.properties || s.anyOf || s.additionalProperties) return undefined
  const out: string[] = [], plain = Object.values(s.properties).every(p => (p.type === 'number' || p.type === 'integer') && !p.enum && !p.description)
  for (const [k, p] of Object.entries(s.properties)) {
    if ((p.type === 'object' || p.type === 'array') && !p.properties && !p.items?.properties && p.description?.includes('{')) { out.push(`${k}${s.required?.includes(k) ? '' : '?'}: ${p.description}`); continue } // schon auf eine Zeile gekürzt
    const deep = p.type === 'array' ? p.items && (oneLine(p.items) ?? (p.items.enum ? undefined : BRIEF[p.items.type ?? ''])) : p.type === 'object' ? oneLine(p) : p.enum ? p.enum.join(' | ') : BRIEF[p.type ?? '']; if (!deep || p.anyOf || p.type === 'object' && !p.properties) return undefined
    out.push(k + (s.required?.includes(k) ? '' : '?') + (plain ? '' : ': ' + (p.type === 'array' ? `[${deep}, …]` : deep)) + (p.description ? ` (${p.description})` : ''))
  }
  return out.length ? `{${out.join(', ')}}` : undefined
}
/** Unterhalb der obersten Ebene: kleines Objekt oder Liste davon auf eine Zeile kürzen */
function folded(s: Schema): Schema {
  if (s.type === 'boolean' && s.description?.startsWith('true = ')) return { ...s, description: s.description.slice(7) }
  // Zuordnung Name → Wert
  if (s.type === 'object' && !s.properties && s.additionalProperties && typeof s.additionalProperties === 'object') { const v = BRIEF[s.additionalProperties.type ?? '']; return { type: 'object', ...(v || s.description ? { description: s.description && (/[→{]/.test(s.description) || !v) ? s.description : [s.description, `{Name: ${v}}`].filter(Boolean).join(' ') } : {}) } }
  const list = s.type === 'array', o = list ? s.items : s, line = o && oneLine(o); if (!line) return s
  const text = [s.description, list && o!.description, list ? `[${line}]` : line].filter(Boolean).join(': ')
  return { type: s.type, ...(list ? { items: { type: 'object' } } : {}), description: text }
}
function slim(s: Schema): Schema {
  const out: Schema = {}
  if (s.description?.startsWith(FOLD)) return { ...(s.type ? { type: s.type } : {}), ...(s.type === 'array' ? { items: { type: 'object' } } : {}), description: short(s.description) }
  // Auswahl aus festen Zahlen als eine Liste statt je Zahl ein eigenes Schema
  if (s.anyOf?.length && s.anyOf.every(x => x.type === 'string' && !x.enum)) return { type: 'string', ...(s.description ? { description: short(s.description) } : {}) }
  const fixed = s.anyOf?.length && s.anyOf.every(x => 'const' in x && x.type === s.anyOf![0].type)
  if (fixed) { out.type = s.anyOf![0].type; out.enum = s.anyOf!.map(x => x.const) }
  for (const [k, v] of Object.entries(s)) {
    if (CHECKS.has(k) || k === 'additionalProperties' && v === false || k === 'anyOf' && fixed) continue
    if (k === 'description') { const t = short(v as string); if (t) out.description = t }
    else if (k === 'properties') out.properties = Object.fromEntries(Object.entries(v as Record<string, Schema>).map(([n, x]) => [n, folded(slim(x))]))
    else if ((k === 'items' || k === 'additionalProperties') && v && typeof v === 'object') out[k] = slim(v as Schema)
    else if (k === 'anyOf') out.anyOf = (v as Schema[]).map(slim)
    else out[k] = v
  }
  // Gemini (Antigravity) lehnt die ganze Liste ab, wenn eine Auswahl Zahlen enthält oder eine Angabe mehrere Arten zugleich nennt
  if (out.enum?.some(x => typeof x !== 'string')) { out.description = [out.description, `möglich: ${out.enum.join(', ')}`].filter(Boolean).join('; '); delete out.enum }
  if ('const' in out) { const c = out.const; delete out.const; out.type ??= typeof c; if (typeof c === 'string' && c) out.enum = [c]; else if (c === '') out.description ??= 'leer'; else out.description = [out.description, String(c)].filter(Boolean).join('; ') }
  const kinds: unknown = out.type
  if (Array.isArray(kinds)) { delete out.type; out.anyOf = kinds.map(type => ({ type: String(type) })) }
  return out
}

const TYPE: Record<string, string> = { string: 'Text', number: 'Zahl', integer: 'ganze Zahl', boolean: 'true/false', object: 'Objekt', array: 'Liste' }
function kindOf(s: Schema): string {
  if (s.enum) return s.enum.join(' | ')
  if ('const' in s) return String(s.const)
  if (s.anyOf) return s.anyOf.map(kindOf).filter(Boolean).join(' | ')
  const lo = s.minimum ?? s.exclusiveMinimum, hi = s.maximum, num = (v: unknown) => typeof v === 'number' && Math.abs(v) < Number.MAX_SAFE_INTEGER
  const range = [num(lo) ? `${s.exclusiveMinimum !== undefined ? 'über' : 'ab'} ${lo}` : '', num(hi) ? `bis ${hi}` : ''].filter(Boolean).join(' ')
  return (s.type === 'array' && s.items ? `Liste von ${kindOf(s.items)}` : TYPE[s.type ?? ''] ?? '') + (range ? ` ${range}` : '')
}
/** Alle Angaben eines Werkzeugs als Zeilen „name (Art, Pflicht): Erklärung" */
function lines(s: Schema | undefined, at = ''): string[] {
  return Object.entries(s?.properties ?? {}).flatMap(([k, v]) => {
    const deep = v.type === 'array' ? v.items : v, path = at + k
    return [`${path} (${[kindOf(v), s?.required?.includes(k) ? 'Pflicht' : ''].filter(Boolean).join(', ')})${v.description ? ': ' + full(v.description) : ''}`, ...lines(deep, path + (v.type === 'array' ? '[].' : '.'))]
  })
}
export const helpText = (t: ToolEntry) => ({ tool: t.name, text: full(t.description ?? ''), arguments: lines(t.inputSchema) })

/** Schema an einer Stelle ("" = oberste Ebene, "items[1]" = ein Eintrag) */
const schemaAt = (schema: Schema | undefined, path: string): Schema | undefined => {
  let s = schema
  for (const k of path.split(/[.[\]]+/).filter(Boolean)) s = /^\d+$/.test(k) ? s?.items : s?.properties?.[k]
  return s
}
const keysAt = (schema: Schema | undefined, path: string): string[] => Object.keys(schemaAt(schema, path)?.properties ?? {})
/** Meldung des SDK bei falschen Angaben übersetzen und die betroffenen Angaben erklären; alles andere bleibt */
export function germanInvalid(text: string, schema?: object): string {
  const m = /Invalid arguments for tool (\w+): ([\s\S]*)$/.exec(text); if (!m) return text
  let issues: { path?: (string | number)[]; message?: string; code?: string; keys?: string[] }[] = [], lines: string[], paths = [''], wrong: string[] = []
  const where = (p?: (string | number)[]) => (p ?? []).reduce<string>((s, x) => typeof x === 'number' ? `${s}[${x}]` : s ? `${s}.${x}` : x, '')
  try {
    issues = JSON.parse(m[2]) as typeof issues; if (!Array.isArray(issues)) throw 0
    lines = issues.slice(0, 15).map(i => i.code === 'unrecognized_keys' ? `Unbekannt: ${i.keys?.join(', ')}${i.path?.length ? ` in ${where(i.path)}` : ''}` : `${where(i.path) || 'Angaben'}: ${i.message ?? 'passt nicht'}`).concat(issues.length > 15 ? [`und ${issues.length - 15} weitere`] : [])
    paths = issues.map(i => i.code === 'unrecognized_keys' ? where(i.path) : '')
    wrong = issues.filter(i => i.code !== 'unrecognized_keys').map(i => where(i.path))
  } catch {
    lines = [m[2].trim().slice(0, 900).replace(/\s+at\s+([\w[\].]+)/g, ' in $1')]
    paths = wrong = [...m[2].matchAll(/\sat\s+([\w[\].]+)/g)].map(x => x[1])
  }
  // bei einem falschen Schlüssel in einem Eintrag die Namen dieses Eintrags nennen
  const at = paths.find(p => p && keysAt(schema as Schema, p).length) ?? '', keys = keysAt(schema as Schema, at)
  const told = [...new Set(wrong.filter(Boolean))].slice(0, 6).flatMap(p => { const s = schemaAt(schema as Schema, p); return s ? [`${p} (${kindOf(s)})${s.description ? ': ' + full(s.description) : ''}`] : [] })
  return `${m[1]}: ${lines.join('; ')}. Nichts geändert. Mögliche Angaben${at ? ' in ' + at : ''}: ${keys.join(', ') || '(keine)'}.${told.length ? ` Erwartet: ${told.join('; ')}.` : ''} Alles dazu: tool_help mit tool "${m[1]}".`
}

/** Nach dem Anmelden aller Werkzeuge einmal je Server aufrufen; liefert alle Werkzeuge mit den ausführlichen Texten */
export function slimToolList(server: McpServer, hidden: { has(name: string): boolean }): () => Promise<ToolEntry[]> {
  const map = (server.server as unknown as { _requestHandlers?: Map<string, Handler> })._requestHandlers
  const list = map?.get('tools/list'), call = map?.get('tools/call')
  if (!list || !call) return async () => [] // andere SDK-Fassung: dann eben die ganze Liste
  const all = async () => ((await list({ method: 'tools/list', params: {} }, {})) as { tools: ToolEntry[] }).tools
  server.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (await all()).filter(t => !hidden.has(t.name)).map(({ execution: _, ...t }) => ({ ...t, description: short(t.description ?? ''), inputSchema: slim(t.inputSchema ?? {}), ...(t.annotations?.readOnlyHint === false ? { annotations: { ...t.annotations, readOnlyHint: undefined } } : {}) })) }) as never)
  server.server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    const out = await call(req, extra) as { isError?: boolean; content?: { type: string; text?: string }[] }, text = out.isError ? out.content?.[0]?.text : undefined
    if (!text || !/^MCP error -32602.*Invalid arguments/s.test(text)) return out as never
    const t = (await all()).find(x => x.name === req.params.name)
    return { ...out, content: [{ type: 'text', text: germanInvalid(text, t?.inputSchema) }] } as never
  })
  return all
}
