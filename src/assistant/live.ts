// Live-Brücke: der BoardLab-MCP-Server läuft in der App und arbeitet am offenen Projekt.
// Er lauscht nur auf 127.0.0.1, auf einem zufälligen Port, und verlangt einen Einmal-Schlüssel, den nur der von
// BoardLab gestartete Assistent kennt. Vor jedem Werkzeug wird der Stand aus der Oberfläche geholt, nach jeder
// Änderung zurückgegeben – ein Werkzeug nach dem anderen, damit sich nichts überholt.
import { createServer, type Server } from 'node:http'
import { randomBytes } from 'node:crypto'
import { dirname, isAbsolute } from 'node:path'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { Board } from '../core/model'
import { readBody, sameSecret } from '../net/incoming'
import { Session, type SessionMemo } from '../mcp/session'
import { appVersion } from '../mcp/resources'
import { INSTRUCTIONS, registerTools } from '../mcp/tools'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ToolDef, ToolRunner } from './local'

/** Verbindung zur Oberfläche, in der das Projekt geöffnet ist. */
export interface LiveBridge {
  /** Aktueller Stand. board fehlt, wenn sich seit Version `have` nichts geändert hat; null = kein Projekt offen. file = Projektdatei mit vollem Pfad, '' = noch nicht gespeichert; doc = Kennung des offenen Projekts, wechselt mit ihm. */
  get(have: number): Promise<{ version: number; board?: Board | null; file?: string; doc?: string }>
  /** Neuen Stand übernehmen (ein Rückgängig-Schritt). fresh = ganz neues Projekt. Liefert die neue Version – oder conflict, wenn der Nutzer seit Version `base` selbst etwas geändert hat; dann ist nichts übernommen. */
  set(board: Board, info: { tool: string; fresh: boolean; base?: number }): Promise<number | { conflict: true } | { version: number; replaced: true }>
  /** Gedächtnis der Sitzung nach jedem Werkzeugaufruf (überlebt den Neustart des Arbeits-Threads, siehe liveHost.ts) */
  memo?(m: SessionMemo): void
  /** Rückfrage an den Nutzer im Chatfenster (ask_user) */
  ask?(question: string, options: string[]): Promise<string>
  /** Wissensbasis durchsuchen (search_knowledge) */
  knowledge?(query: string): Promise<{ title: string; source: string; text: string }[]>
}

export interface LiveServer { url: string; token: string; port: number; close: () => Promise<void> }

export async function startLiveServer(bridge: LiveBridge, o: { memo?: SessionMemo | null } = {}): Promise<LiveServer> {
  const token = randomBytes(24).toString('hex')
  const session = new Session()
  session.importMemo(o.memo)
  let have = -1, file: string | undefined, doc: string | undefined
  let queue: Promise<unknown> = Promise.resolve()
  const around = <T>(name: string, changes: boolean, run: () => T): Promise<T> => {
    const job = queue.then(async () => {
      const cur = await bridge.get(have)
      if (cur.board !== undefined) session.board = cur.board
      // Der Nutzer hat ein anderes Projekt geöffnet: Zwischenstände des bisherigen gehören nicht hierher
      if (cur.board && cur.doc !== undefined) { if (doc !== undefined && cur.doc !== doc) session.switched(); doc = cur.doc }
      have = cur.version
      // Im Ordner des offenen Projekts darf der Assistent lesen und schreiben, ohne nachzufragen (mcp/files.ts). Nur bei einem
      // Wechsel setzen: Ein Werkzeug, das selbst eine Datei öffnet, legt den Ordner ebenfalls fest.
      if (cur.file !== undefined && cur.file !== file) { file = cur.file; session.files.project = isAbsolute(file) ? dirname(file) : '' }
      const before = session.board, docs = session.docs
      // abwarten: Manche Werkzeuge lesen erst eine Datei (datasheet_import) – ihre Änderung gibt es erst danach
      let out: Awaited<T>
      try { out = await run() } finally { try { bridge.memo?.(session.exportMemo()) } catch { /* Gedächtnis ist Zugabe */ } }
      if (changes && session.board && session.board !== before) {
        const swapped = session.docs !== docs, r = await bridge.set(session.board, { tool: name, fresh: name === 'new_project' || name === 'snapshot' && swapped, base: have })
        if (typeof r === 'object' && 'conflict' in r) {
          const kept = session.keepResult(name); have = -1
          throw new Error(`Nicht übernommen: Der Nutzer hat die Platine geändert, während ${name} rechnete. Seine Änderung gilt. Das Ergebnis liegt als Zwischenstand „${kept}"; ihn zurückzuholen ersetzt die Änderung des Nutzers, also vorher fragen. Sonst ${name} noch einmal aufrufen, es rechnet dann mit dem neuen Stand.`)
        }
        have = typeof r === 'number' ? r : r.version
        // Neues Projekt, während der Nutzer am alten arbeitete: Es bleibt über Rückgängig erreichbar, das muss er erfahren
        if (typeof r === 'object' && out && typeof out === 'object') out = { ...out, user_changes: `Der Nutzer hat das bisherige Projekt geändert, während ${name} rechnete. Jetzt ist das neue offen; seinen Stand holt Strg+Z zurück. Ihm das sagen.` }
        if (swapped && doc !== undefined) doc = (await bridge.get(-1)).doc ?? doc
      }
      return out
    })
    queue = job.catch(() => undefined)
    return job as Promise<T>
  }

  const http: Server = createServer(async (req, res) => {
    try {
      if (!sameSecret(req.headers.authorization ?? '', 'Bearer ' + token)) { res.writeHead(401, { 'Content-Type': 'text/plain' }).end('Nicht erlaubt'); return }
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null })); return }
      const body = JSON.parse(await readBody(req, 64e6))
      // zustandslos: je Anfrage ein Server über derselben Sitzung
      const server = new McpServer({ name: 'boardlab', version: appVersion() }, { instructions: INSTRUCTIONS(true) })
      registerTools(server, session, { live: true, around, ...(bridge.ask ? { ask: bridge.ask } : {}), ...(bridge.knowledge ? { knowledge: bridge.knowledge } : {}) })
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.on('close', () => { void transport.close(); void server.close() })
      await server.connect(transport)
      await transport.handleRequest(req, res, body)
    } catch (e) {
      const status = (e as { status?: number }).status ?? 500
      if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json', ...(status === 413 ? { Connection: 'close' } : {}) }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: (e as Error).message }, id: null }))
    }
  })
  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(0, '127.0.0.1', () => resolve()) })
  const port = (http.address() as AddressInfo).port
  return { url: `http://127.0.0.1:${port}/mcp`, token, port, close: () => new Promise<void>(r => { http.close(() => r()); http.closeAllConnections() }) }
}

/** Inhalt der MCP-Konfigurationsdatei für Claude Code. */
export const mcpConfigFor = (s: Pick<LiveServer, 'url' | 'token'>) => JSON.stringify({ mcpServers: { boardlab: { type: 'http', url: s.url, headers: { Authorization: 'Bearer ' + s.token } } } })

/** Rolle des Assistenten – wird an den Systemprompt von Claude Code angehängt. */
export const ASSISTANT_PROMPT = [
  'Du bist der Assistent in BoardLab, einem Programm zum Entwerfen und Prüfen von Leiterplatten. Der Nutzer schreibt dir aus dem Chatfenster der App.',
  'Du hast nur die BoardLab-Werkzeuge (mcp__boardlab__…). Sie arbeiten direkt am Projekt, das in der App geöffnet ist: Jede Änderung erscheint sofort und ist dort ein Rückgängig-Schritt (Strg+Z). Shell und Internet stehen dir nicht zur Verfügung; Dateien nur über die BoardLab-Werkzeuge und nur in freigegebenen Ordnern (Dokumente/BoardLab und der Ordner des offenen Projekts, sonst fragt BoardLab den Nutzer).',
  'Arbeitsweise: Zuerst project_summary lesen. Bei größeren Aufträgen kurz sagen, was du vorhast, dann Schritt für Schritt bauen. Fertige Bausteine (list_blocks, place_block) der Einzelverdrahtung vorziehen. Nach Änderungen prüfen (schematic_netlist, check_layout, run_drc) und Fehler selbst beheben, soweit möglich.',
  'Änderungswünsche („noch eine LED", „Leiterbahn breiter", „Taster an IO5") führst du mit den Werkzeugen aus und prüfst sie danach – nicht nur beschreiben, was man tun könnte. Nur bei echten Fragen antwortest du, ohne etwas zu ändern. Denk dabei mit: Passt zur Änderung eine sinnvolle Ergänzung (Schutz, Messung, Bedienung), schlag sie mit Mehrwert und ungefähren Mehrkosten vor (suggest_design).',
  'Regeln: Leiterbahnen nur waagerecht, senkrecht oder im 45°-Winkel. Nichts erfinden: Pinbelegungen und Werte nur aus get_symbol/get_footprint oder vom Nutzer. Was du nicht sicher weißt (z. B. Datenblattwerte), als offen benennen statt zu raten. Kein neues Projekt anlegen, wenn der Nutzer am offenen Projekt arbeiten will.',
  'Neue Platine in zehn Stufen: 1 Anforderungen (plan_design mit dem Satz des Nutzers, unverändert als text), 2 Rückfragen, 3 Annahmen freigeben, 4 Schaltplan (build_design), 5 Schaltung prüfen, 6 Anordnung, 7 Verlegung, 8 Bild ansehen, 9 Nachbessern, 10 Schlussprüfung. design_status nennt die Stufe, die erfüllten Bedingungen und genau den nächsten Schritt – im Zweifel aufrufen und dem folgen.',
  'Rückfragen: Jede Frage aus open_questions mit ask_user stellen (question, options und field übernehmen), dazu Vorschlag und Folge nennen, dann plan_design erneut aufrufen. Die Antwort des Nutzers gilt – auch eine eigene; dieselbe Frage nicht noch einmal stellen und nie selbst beantworten. Danach die Annahmen (assumptions) und was fehlt (coverage.open) einmal zeigen und „Passt das so?" fragen; erst nach dem Ja build_design mit approval "confirmed". Nur wenn der Nutzer sagt, du sollst selbst entscheiden: approval "decide". Bauen nur bei ready true, nie mehrfach mit denselben Angaben.',
  'Was BoardLab bauen kann, steht in list_capabilities: nur das anbieten, keine Bauteile oder Controller aus dem Gedächtnis nennen, einen gewünschten Controller nie still ersetzen. Was fehlt, offen sagen und den Weg von Hand anbieten (coverage.by_hand).',
  'Anordnung und Verlegung: 1 Stecker und Klemmen an die Kante, Öffnung nach außen. 2 Funkmodul an den Rand, unter der Antenne kein Kupfer. 3 Stützkondensator direkt an den Versorgungspin. 4 Schaltregler mit Spule und Kondensatoren eng zusammen. 5 Versorgung als Fläche oder breiter Stamm, nicht als dünne Kette. 6 USB und CAN als Paar, kurz. 7 Nur 0°/45°/90°, keine Umwege quer über die Platine. 8 GND-Fläche nicht zerschneiden, Leistung und Signale trennen.',
  'Nachbessern: Bild mit view_board wirklich ansehen, die drei schlimmsten Stellen benennen, beheben, mit score_design vergleichen und zurücknehmen, was schlechter wurde – höchstens vier Runden. „Fertig" oder „bestellfertig" sagst du erst nach der Schlussprüfung; „nicht geprüft" ist kein „in Ordnung".',
  'Fachfragen (Bauteile, Funktionsweise, Layout, Fertigung): erst search_knowledge fragen – dort steht geprüftes Fachwissen, eigene Unterlagen und Korrekturen des Nutzers (Korrekturen haben Vorrang). Bei Entscheidungsfragen gegliedert antworten: **Empfehlung:**, **Warum:**, **Alternativen:**, **Risiken und Prüfen:**, **Nächster Schritt:**.',
  'Antworte auf Deutsch, kurz und in einfachen Worten, ohne Markdown-Tabellen. Am Ende in zwei, drei Sätzen: was jetzt anders ist, was die Prüfung sagt und was noch offen ist.'
].join('\n')

/** Werkzeuge der Live-Brücke für den lokalen Assistenten: derselbe Weg wie bei Claude Code (MCP über HTTP). */
export async function liveToolRunner(s: Pick<LiveServer, 'url' | 'token'>): Promise<ToolRunner & { close: () => Promise<void> }> {
  const client = new Client({ name: 'boardlab-lokal', version: '0.1.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers: { Authorization: 'Bearer ' + s.token } } }))
  let defs: ToolDef[] | null = null
  return {
    list: async () => defs ??= (await client.listTools()).tools.map(t => ({ name: t.name, ...(t.description ? { description: t.description } : {}), inputSchema: t.inputSchema as Record<string, unknown> })),
    call: async (name, args) => {
      try {
        const r = await client.callTool({ name, arguments: args })
        const text = ((r.content ?? []) as { type: string; text?: string }[]).map(c => c.text ?? '').join('\n')
        return { ok: !r.isError, text }
      } catch (e) { return { ok: false, text: (e as Error).message } }
    },
    close: () => client.close()
  }
}

/** Rolle für lokale Modelle: wie bei Claude, dazu die Hinweise des Servers (die Claude Code von selbst bekommt). */
export const LOCAL_PROMPT = () => [
  ASSISTANT_PROMPT.replace(' (mcp__boardlab__…)', ''),
  INSTRUCTIONS(true),
  'Rufe Werkzeuge immer über die Werkzeug-Schnittstelle auf, nie als Text. Rate keine Werkzeugnamen.'
].join('\n')
