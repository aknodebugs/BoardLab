// BoardLab als MCP-Server unter einer Adresse auf diesem Rechner, für Programme, die lieber eine Adresse nehmen als ein Programm starten.
// Von Haus aus aus; der Nutzer schaltet es im Fenster „KI verbinden" ein (claudeIpc.ts). Es läuft nur, solange BoardLab offen ist.
//
// Wer hereinkommt:
//  – Gelauscht wird nur auf 127.0.0.1, nie im Netzwerk.
//  – Jede Anfrage braucht die Zugangskennung (Authorization: Bearer …). Sie ist zufällig, liegt nur im Benutzerordner und lässt sich erneuern.
//  – Host muss 127.0.0.1 oder localhost mit diesem Anschluss sein: Sonst käme eine Webseite mit einem Namen herein, der auf 127.0.0.1 zeigt.
//  – Mit Origin oder als Anfrage einer Webseite (Sec-Fetch-Site) wird abgelehnt: KI-Programme schicken beides nicht, Browser schon.
// Dahinter läuft je Verbindung derselbe Server, den die anderen Programme selbst starten (mcp/server.ts), als eigener Prozess: gleiche
// Werkzeuge, gleiche Rückfragen im Fenster, gleiche Ordnerfreigaben. Hier werden nur die Nachrichten weitergereicht.
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { StringDecoder } from 'node:string_decoder'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest, type JSONRPCMessage, type RequestId } from '@modelcontextprotocol/sdk/types.js'
import { readBody, sameSecret } from '../net/incoming'
import { VIA, VIA_HTTP } from '../net/kiProgramme'
import { killTree, launchSpec } from '../net/programs'
import type { ServerEntry } from './claudeConnect'

/** Gleichzeitige Verbindungen. Jede ist ein eigener Prozess; ein Programm mit Fehler soll den Rechner nicht füllen. */
const MAX = 8
/** So lange darf eine Verbindung ruhen (ms), dann endet ihr Prozess. Das Programm meldet sich danach neu an. */
const IDLE_MS = 60 * 60_000
/** Wer sich anmeldet und danach nie wieder meldet, hat die Antwort wohl nicht mehr bekommen: So lange (ms) bleibt sein Prozess */
const SILENT_MS = 60_000
/** So lange (ms) darf ein Server nach dem Ende noch brauchen: gewöhnlich, und wenn er in EasyEDA erst eine Platine heil machen muss (server.ts sagt es mit STAYS) */
const END_MS = 3000, HEAL_MS = 150_000
/** So oft (ms) kommt während eines langen Aufrufs ein Lebenszeichen (eine Kommentarzeile, die jeder Leser übergeht): Manche Programme legen nach ein paar stillen Minuten auf, und damit wäre die Arbeit verloren */
const BEAT_MS = 15_000
/** Größte Anfrage (Byte): mit bestehender Verbindung, und zum Anmelden, wo noch kaum etwas zu sagen ist */
const BODY_MAX = 64e6, HELLO_MAX = 256_000
/** Längste Nachricht des eigenen Servers (Zeichen). Bilder und ganze Platinen passen hinein; mehr ist ein Fehler und darf den Speicher nicht füllen */
const LINE_MAX = 200e6
const OFF = 'Die Adresse wurde in BoardLab ausgeschaltet oder geändert. Bitte neu verbinden, bei einer neuen Kennung mit dem neuen Eintrag.'
/** Meldung des Servers nach dem Ende: Er bleibt noch, bis die Platine in EasyEDA wieder heil ist */
export const STAYS = 'notifications/boardlab/bleibt'
const cancelled = (id: RequestId) => JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'Verbindung getrennt' } }) + '\n'
export const newKey = () => randomBytes(32).toString('base64url')

/** Warum die Anfrage nicht hereinkommt; '' = in Ordnung */
export function refused(h: IncomingHttpHeaders, port: number, key: string): { status: 401 | 403; why: string } | null {
  if (h.host !== `127.0.0.1:${port}` && h.host !== `localhost:${port}`) return { status: 403, why: 'unbekannter Host' }
  if (h.origin !== undefined || (h['sec-fetch-site'] !== undefined && h['sec-fetch-site'] !== 'none')) return { status: 403, why: 'Anfragen von Webseiten sind nicht erlaubt' }
  if (!key || !sameSecret(h.authorization ?? '', 'Bearer ' + key)) return { status: 401, why: 'Zugangskennung fehlt oder ist falsch' }
  return null
}

interface Link { transport: StreamableHTTPServerTransport; child: ChildProcess; at: number; /** offene Anfragen, die letzte zuletzt */ open: Map<RequestId, string | number | undefined>; /** abgerissen, bevor der Aufruf beim Server war: nicht mehr weiterreichen */ dead: Set<RequestId>; /** hat sich nach der Anmeldung noch einmal gemeldet */ used: boolean; over: boolean; /** offene Anfragen, die allein in ihrer Sendung kamen: Ihr Antwortstrom gehört nur ihnen */ single: Set<RequestId>; busy: number; /** why: Antwort auf alles, was noch offen ist */ end: (why?: string) => void; /** nach dem Ende: Der Server braucht noch einen Moment */ stays?: () => void }
export interface HttpAccess { url: string; port: number; count: () => number; /** laufende Server, Anfragen in Arbeit, unbeantwortete Aufrufe */ load?: () => { servers: number; busy: number; open: number }; close: () => Promise<void> }

/** port 0 = irgendein freier. idle, silent, beat und line nur für Tests. */
export async function startHttp(o: { entry: ServerEntry; env: NodeJS.ProcessEnv; cwd: string; key: string; port: number; idle?: number; silent?: number; beat?: number; line?: number; /** gilt die Adresse noch? Ausschalten oder eine neue Kennung in einem anderen Fenster wirkt damit sofort */ valid?: () => boolean }): Promise<HttpAccess & { load: NonNullable<HttpAccess['load']> }> {
  const links = new Map<string, Link>(), all = new Set<Link>(), most = o.line ?? LINE_MAX
  let closing = false
  const deny = (res: ServerResponse, status: number, message: string) => {
    if (res.headersSent) { res.end(); return }
    res.writeHead(status, { 'Content-Type': 'application/json', ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}), ...(status === 413 ? { Connection: 'close' } : {}) }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }))
  }

  /** Neuer Server für eine geprüfte Anmeldung; bis zum ersten Aufruf zählt er als beschäftigt, damit ihn niemand verdrängt */
  const connect = async (): Promise<Link> => {
    const spec = launchSpec(o.entry.command, o.entry.args, o.env), child = spawn(spec.file, spec.args, { cwd: o.cwd, env: { ...o.env, ...o.entry.env, [VIA]: VIA_HTTP }, windowsHide: true, shell: false, windowsVerbatimArguments: spec.verbatim, stdio: ['pipe', 'pipe', 'ignore'] })
    const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, keepAliveMs: o.beat ?? BEAT_MS, onsessioninitialized: id => { if (!link.over) links.set(id, link) } })
    const link: Link = { transport, child, at: Date.now(), open: new Map(), dead: new Set(), used: false, over: false, single: new Set(), busy: 0, end: (why = 'Der Server von BoardLab ist beendet. Bitte neu verbinden.') => {
      if (link.over) return
      link.over = true; all.delete(link); for (const [id, l] of links) if (l === link) links.delete(id)
      // Wer noch auf eine Antwort wartet, wartete sonst für immer. Der Server hört auch davon: Er bricht ab, was sich abbrechen lässt
      for (const id of link.open.keys()) {
        if (child.stdin?.writable) child.stdin.write(cancelled(id))
        void transport.send({ jsonrpc: '2.0', id, error: { code: -32000, message: `${why} Ob der letzte Schritt noch geschehen ist, danach nachsehen.` } }).catch(() => undefined)
      }
      link.open.clear(); link.single.clear()
      child.stdin?.end(); void transport.close()
      // Der Server räumt nach dem Ende der Eingabe selbst auf; wer hängt, wird beendet
      if (child.exitCode === null) { let t = setTimeout(() => killTree(child), END_MS); child.once('exit', () => clearTimeout(t)); link.stays = () => { clearTimeout(t); t = setTimeout(() => killTree(child), HEAL_MS); t.unref() } }
    } }
    all.add(link)
    child.on('error', () => link.end()); child.on('exit', () => link.end()); child.stdin!.on('error', () => undefined)
    transport.onclose = () => link.end()
    transport.onmessage = m => {
      if ('id' in m && 'method' in m && link.dead.delete(m.id)) return
      if ('id' in m && 'method' in m) link.open.set(m.id, (m.params as { _meta?: { progressToken?: string | number } } | undefined)?._meta?.progressToken)
      child.stdin!.write(JSON.stringify(m) + '\n')
      // Einen abgebrochenen Aufruf beantwortet der Server nicht mehr: Er ist erledigt, sonst hielte er Verbindung und Prozess für immer offen
      if ('method' in m && m.method === 'notifications/cancelled') { const id = (m.params as { requestId?: RequestId } | undefined)?.requestId; if (id !== undefined && link.open.delete(id) && link.single.delete(id)) transport.closeSSEStream(id) }
    }
    const text = new StringDecoder('utf8')
    let parts: string[] = [], size = 0
    child.stdout!.on('data', (d: Buffer) => {
      if (link.over) { if (d.includes(STAYS)) link.stays?.(); return }
      const got = text.write(d).split('\n'), rest = got.pop()!
      for (const [i, x] of got.entries()) {
        const line = (i ? x : parts.join('') + x).trim()
        if (!i) { parts = []; size = 0 }
        if (!line) continue
        let m: JSONRPCMessage
        try { m = JSON.parse(line) } catch { continue }
        link.at = Date.now()
        // Fortschritt und Rückfragen gehen über die Antwort der Anfrage, zu der sie gehören; ohne offene Anfrage über den eigenen Strom des Programms
        let to: RequestId | undefined
        if ('method' in m) { const p = (m.params as { progressToken?: string | number } | undefined)?.progressToken; for (const [id, t] of link.open) if (p === undefined || t === p) to = id } else if ('id' in m && m.id !== undefined) { link.open.delete(m.id); link.single.delete(m.id) }
        // Hat das Programm die Verbindung schon geschlossen, gibt es niemanden mehr, der die Antwort will
        void transport.send(m, to !== undefined ? { relatedRequestId: to } : undefined).catch(() => undefined)
      }
      if (rest) { parts.push(rest); size += rest.length }
      if (size > most) { parts = []; console.error('MCP über Adresse: Der Server schickt eine Nachricht ohne Ende und wird beendet.'); killTree(child); link.end() }
    })
    await transport.start()
    return link
  }

  /**
   * Die Verbindung zu einer Anfrage ist zu. Fertige Aufrufe sind beantwortet und stehen nicht mehr offen. Was noch offen ist, bricht der Server
   * ab: Eine verlorene Antwort lässt sich hier nicht nachholen, der Aufruf ist für das Programm gescheitert, und eine Rückfrage darin
   * beantwortet niemand mehr. Liefe er weiter, änderte er etwas, von dem das Programm nichts weiß, oder hielte die Verbindung für immer.
   * Ausgenommen ist, was in EasyEDA schon angefangen hat: Das bringt der Server zu Ende und nennt es beim nächsten Aufruf.
   */
  const torn = (l: Link, ids: RequestId[]) => {
    for (const id of ids) {
      l.single.delete(id)
      if (!l.open.delete(id)) continue
      if (!l.over) l.child.stdin!.write(cancelled(id))
    }
  }
  /** Prüfungen, die es zum Anmelden nicht erst mit einem gestarteten Server braucht; '' = in Ordnung */
  const badHello = (h: IncomingHttpHeaders): [number, string] | null => !/^application\/json\s*(;|$)/i.test(h['content-type'] ?? '') ? [415, 'Der Inhalt muss application/json sein']
    : !/application\/json/i.test(h.accept ?? '') || !/text\/event-stream/i.test(h.accept ?? '') ? [406, 'Das Programm muss application/json und text/event-stream annehmen (Accept)'] : null

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const port = (http.address() as AddressInfo | null)?.port ?? 0, no = refused(req.headers, port, o.key), away = () => res.closed || res.destroyed || !!res.socket?.destroyed
    // Den Inhalt trotzdem abfließen lassen, sonst reißt die Verbindung ab, bevor die Absage ankommt
    const stop = (status: number, why: string) => { req.resume(); deny(res, status, why) }
    if (!no && o.valid && !o.valid()) { stop(403, 'In BoardLab ausgeschaltet'); for (const l of [...all]) l.end(OFF); return }
    if (no) { stop(no.status, no.why); return }
    if ((req.url ?? '').split('?')[0] !== '/mcp') { stop(404, 'Diese Adresse gibt es hier nicht'); return }
    const id = req.headers['mcp-session-id'], post = req.method === 'POST'
    let link = typeof id === 'string' ? links.get(id) : undefined
    if (!link) {
      if (id !== undefined) { stop(404, 'Diese Verbindung gibt es nicht mehr, bitte neu anmelden'); return }
      const bad = post ? badHello(req.headers) : [400, 'Zuerst anmelden (initialize)'] as const
      if (bad) { stop(...bad as [number, string]); return }
    }
    const body = post ? JSON.parse(await readBody(req, link ? BODY_MAX : HELLO_MAX)) as unknown : undefined
    // Während der Inhalt kam, kann das Programm gegangen, die Verbindung beendet oder die Adresse ausgeschaltet worden sein
    if (away()) return
    if (closing) { deny(res, 503, 'Die Adresse wird gerade geschlossen'); return }
    if (link?.over) { deny(res, 404, 'Diese Verbindung gibt es nicht mehr, bitte neu anmelden'); return }
    const hello = !link, list = Array.isArray(body) ? body as unknown[] : [body]
    if (!link) {
      if (list.length !== 1 || !isInitializeRequest(list[0])) { deny(res, 400, 'Zuerst anmelden (initialize)'); return }
      if (all.size >= MAX) { const old = [...all].filter(l => !l.busy && !l.open.size).sort((a, b) => a.at - b.at)[0]; if (!old) { deny(res, 503, 'Zu viele Verbindungen zugleich'); return } old.end() }
      link = await connect()
      if (link.over || link.child.pid === undefined) { link.end(); deny(res, 502, 'Der Server von BoardLab ließ sich nicht starten'); return }
      if (away() || closing) { link.end(); return }
    }
    const l = link, ids = list.flatMap(m => { const x = m as { id?: RequestId; method?: string } | null; return x && typeof x.method === 'string' && (typeof x.id === 'string' || typeof x.id === 'number') ? [x.id] : [] })
    l.at = Date.now(); if (!hello) l.used = true
    let passed = false
    // Der offene Lesestrom (GET) zählt nicht als Arbeit, sonst endete eine vergessene Verbindung nie. Ab hier bis handleRequest wird nicht gewartet:
    // Reißt die Verbindung ab, kommt „close“ also sicher nach dem Anmelden dieser Funktion
    if (post) {
      l.busy++
      res.once('close', () => {
        l.busy--; l.at = Date.now()
        if (hello) { if (l.open.size || !l.transport.sessionId) l.end(); return }
        if (!passed) for (const x of ids) if (!l.open.has(x)) l.dead.add(x)
        torn(l, ids)
      })
      if (ids.length === 1 && !Array.isArray(body)) l.single.add(ids[0])
    }
    try { await l.transport.handleRequest(req, res, body) } finally { passed = true; for (const x of ids) l.dead.delete(x) }
    // abgelehnte Anmeldung: der eben gestartete Prozess wird nicht gebraucht
    if (!l.transport.sessionId) l.end()
  }
  const http = createServer((req, res) => { handle(req, res).catch(e => deny(res, (e as { status?: number }).status ?? (e instanceof SyntaxError ? 400 : 500), e instanceof SyntaxError ? 'Die Anfrage ist kein gültiges JSON' : (e as Error).message)) })
  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(o.port, '127.0.0.1', () => { http.off('error', reject); resolve() }) })
  http.on('error', e => console.error('MCP über Adresse:', e))
  const idle = o.idle ?? IDLE_MS, silent = Math.min(idle, o.silent ?? SILENT_MS)
  const sweep = setInterval(() => { for (const l of [...all]) if (!l.busy && !l.open.size && Date.now() - l.at > (l.used ? idle : silent)) l.end() }, Math.min(60_000, idle, silent)); sweep.unref()
  const port = (http.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}/mcp`, port, count: () => links.size,
    load: () => ({ servers: all.size, busy: [...all].reduce((n, l) => n + l.busy, 0), open: [...all].reduce((n, l) => n + l.open.size, 0) }),
    close: async () => {
      closing = true
      clearInterval(sweep)
      const gone = [...all].map(l => new Promise<void>(r => { if (l.child.exitCode !== null || !l.child.pid) r(); else l.child.once('exit', () => r()) }))
      const last = [...all]; for (const l of last) l.end(OFF)
      // Die Absagen müssen noch hinaus, bevor die Leitungen fallen
      for (let i = 0; i < 25 && last.some(l => l.busy); i++) await new Promise(r => setTimeout(r, 20))
      await new Promise<void>(r => { http.close(() => r()); http.closeAllConnections() })
      await Promise.race([Promise.all(gone), new Promise(r => setTimeout(r, 5000))])
    }
  }
}
