// Werkzeuge auf einer eigenen Sitzung, über MCP im Speicher und mit denselben Beschreibungen wie in der App. Für Tests, Härtetest und Hilfebilder.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'
import type { ToolRunner } from '../src/assistant/toolRunner'

/** out: Ordner, in die die Werkzeuge zusätzlich schreiben dürfen (nur für den automatischen Entwurf, wie in live.ts: appOutDirs) */
export async function sessionRunner(s: Session, out: string[] = []): Promise<ToolRunner & { close: () => Promise<void> }> {
  const server = new McpServer({ name: 'boardlab-sitzung', version: '0.1.0' })
  registerTools(server, s, { live: true }); s.files.out = out
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'boardlab-sitzung', version: '0.1.0' })
  await Promise.all([server.connect(a), client.connect(b)])
  return {
    list: async () => (await client.listTools()).tools.map(t => ({ name: t.name, ...(t.description ? { description: t.description } : {}), inputSchema: t.inputSchema as Record<string, unknown> })),
    call: async (name, args) => {
      try {
        const r = await client.callTool({ name, arguments: args })
        return { ok: !r.isError, text: ((r.content ?? []) as { text?: string }[]).map(c => c.text ?? '').join('\n') }
      } catch (e) { return { ok: false, text: (e as Error).message } }
    },
    close: async () => { await client.close(); await server.close() }
  }
}
