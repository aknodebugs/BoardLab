// BoardLab als MCP-Server (stdio): eine KI kann Projekte öffnen, Bauteile suchen, einen Schaltplan anlegen,
// ihn auf die Platine übernehmen, Bauteile setzen und das Ergebnis prüfen.
// Start:  npx tsx src/mcp/server.ts      (Bibliothek: BOARDLAB_LIB oder der in BoardLab gemerkte Ordner)
// In der laufenden App gibt es dieselben Werkzeuge „live" am offenen Projekt (src/main/assistant.ts).
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { Session } from './session'
import { INSTRUCTIONS, registerTools } from './tools'

// stdout gehört dem Protokoll – alles andere nach stderr
console.log = console.info = console.warn = (...a: unknown[]) => console.error(...a)

const server = new McpServer({ name: 'boardlab', version: '0.1.0' }, { instructions: INSTRUCTIONS(false) })
registerTools(server, new Session())

await server.connect(new StdioServerTransport())
console.error('[BoardLab] MCP-Server bereit')
