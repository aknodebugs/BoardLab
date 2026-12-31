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
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js'
import { readBody, sameSecret } from '../net/incoming'
import { VIA, VIA_HTTP } from '../net/kiProgramme'
import { killTree, launchSpec } from '../net/programs'
import type { ServerEntry } from './claudeConnect'

/** Gleichzeitige Verbindungen. Jede ist ein eigener Prozess; ein Programm mit Fehler soll den Rechner nicht füllen. */
const MAX = 8
/** So lange darf eine Verbindung ruhen (ms), dann endet ihr Prozess. Das Programm meldet sich danach neu an. */
const IDLE_MS = 60 * 60_000
export const newKey = () => randomBytes(32).toString('base64url')

/** Warum die Anfrage nicht hereinkommt; '' = in Ordnung */
export function refused(h: IncomingHttpHeaders, port: number, key: string): { status: 401 | 403; why: string } | null {
  if (h.host !== `127.0.0.1:${port}` && h.host !== `localhost:${port}`) return { status: 403, why: 'unbekannter Host' }
  if (h.origin !== undefined || (h['sec-fetch-site'] !== undefined && h['sec-fetch-site'] !== 'none')) return { status: 403, why: 'Anfragen von Webseiten sind nicht erlaubt' }
  if (!key || !sameSecret(h.authorization ?? '', 'Bearer ' + key)) return { status: 401, why: 'Zugangskennung fehlt oder ist falsch' }
  return null
}

interface Link { transport: StreamableHTTPServerTransport; child: ChildProcess; at: number; /** offene Anfragen, die letzte zuletzt */ open: Map<RequestId, string | number | undefined>; /** offene Anfragen, die allein in ihrer Sendung kamen: Ihr Antwortstrom gehört nur ihnen */ single: Set<RequestId>; busy: number; end: () => void }
export interface HttpAccess { url: string; port: number; count: () => number; close: () => Promise<void> }

/** port 0 = irgendein freier. idle nur für Tests. */
export async function startHttp(o: { entry: ServerEntry; env: NodeJS.ProcessEnv; cwd: string; key: string; port: number; idle?: number; /** gilt die Adresse noch? Ausschalten oder eine neue Kennung in einem anderen Fenster wirkt damit sofort */ valid?: () => boolean }): Promise<HttpAccess> {
  const links = new Map<string, Link>(), all = new Set<Link>()
  const deny = (res: ServerResponse, status: number, message: string) => {
    if (res.headersSent) { res.end(); return }
    res.writeHead(status, { 'Content-Type': 'application/json', ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}), ...(status === 413 ? { Connection: 'close' } : {}) }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }))
  }

  const connect = async (): Promise<Link> => {
    const spec = launchSpec(o.entry.command, o.entry.args, o.env), child = spawn(spec.file, spec.args, { cwd: o.cwd, env: { ...o.env, ...o.entry.env, [VIA]: VIA_HTTP }, windowsHide: true, shell: false, windowsVerbatimArguments: spec.verbatim, stdio: ['pipe', 'pipe', 'ignore'] })
    const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, onsessioninitialized: id => { links.set(id, link) } })
    let over = false
    const link: Link = { transport, child, at: Date.now(), open: new Map(), single: new Set(), busy: 0, end: () => {
      if (over) return
      over = true; all.delete(link); for (const [id, l] of links) if (l === link) links.delete(id)
      child.stdin?.end(); void transport.close()
      // Der Server räumt nach dem Ende der Eingabe selbst auf; wer hängt, wird beendet
      if (child.exitCode === null) { const t = setTimeout(() => killTree(child), 3000); child.once('exit', () => clearTimeout(t)) }
    } }
    all.add(link)
    child.on('error', () => link.end()); child.on('exit', () => link.end()); child.stdin!.on('error', () => undefined)
    transport.onclose = () => link.end()
    transport.onmessage = m => {
      if ('id' in m && 'method' in m) link.open.set(m.id, (m.params as { _meta?: { progressToken?: string | number } } | undefined)?._meta?.progressToken)
      child.stdin!.write(JSON.stringify(m) + '\n')
      // Einen abgebrochenen Aufruf beantwortet der Server nicht mehr: Er ist erledigt, sonst hielte er Verbindung und Prozess für immer offen
      if ('method' in m && m.method === 'notifications/cancelled') { const id = (m.params as { requestId?: RequestId } | undefined)?.requestId; if (id !== undefined && link.open.delete(id) && link.single.delete(id)) transport.closeSSEStream(id) }
    }
    const text = new StringDecoder('utf8')
    let buf = ''
    child.stdout!.on('data', (d: Buffer) => {
      buf += text.write(d)
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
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
    })
    await transport.start()
    return link
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const port = (http.address() as AddressInfo | null)?.port ?? 0, no = refused(req.headers, port, o.key)
    // Den Inhalt trotzdem abfließen lassen, sonst reißt die Verbindung ab, bevor die Absage ankommt
    if (!no && o.valid && !o.valid()) { req.resume(); deny(res, 403, 'In BoardLab ausgeschaltet'); for (const l of [...all]) l.end(); return }
    if (no) { req.resume(); deny(res, no.status, no.why); return }
    if ((req.url ?? '').split('?')[0] !== '/mcp') { req.resume(); deny(res, 404, 'Diese Adresse gibt es hier nicht'); return }
    const id = req.headers['mcp-session-id'], body = req.method === 'POST' ? JSON.parse(await readBody(req, 64e6)) as unknown : undefined
    let link = typeof id === 'string' ? links.get(id) : undefined
    if (!link) {
      const hello = (Array.isArray(body) ? body : [body]).some(m => (m as { method?: string } | undefined)?.method === 'initialize')
      if (id !== undefined || !hello) { deny(res, id !== undefined ? 404 : 400, id !== undefined ? 'Diese Verbindung gibt es nicht mehr, bitte neu anmelden' : 'Zuerst anmelden (initialize)'); return }
      if (all.size >= MAX) { const old = [...all].filter(l => !l.busy).sort((a, b) => a.at - b.at)[0]; if (!old) { deny(res, 503, 'Zu viele Verbindungen zugleich'); return } old.end() }
      link = await connect()
    }
    const l = link
    l.at = Date.now()
    // Der offene Lesestrom (GET) zählt nicht als Arbeit, sonst endete eine vergessene Verbindung nie
    if (req.method === 'POST') { l.busy++; res.once('close', () => { l.busy--; l.at = Date.now() }) }
    const one = body as { id?: RequestId; method?: string } | undefined
    if (one && !Array.isArray(body) && one.method && one.id !== undefined) l.single.add(one.id)
    await l.transport.handleRequest(req, res, body)
    // abgelehnte Anmeldung: der eben gestartete Prozess wird nicht gebraucht
    if (!l.transport.sessionId) l.end()
  }
  const http = createServer((req, res) => { handle(req, res).catch(e => deny(res, (e as { status?: number }).status ?? (e instanceof SyntaxError ? 400 : 500), e instanceof SyntaxError ? 'Die Anfrage ist kein gültiges JSON' : (e as Error).message)) })
  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(o.port, '127.0.0.1', () => { http.off('error', reject); resolve() }) })
  http.on('error', e => console.error('MCP über Adresse:', e))
  const idle = o.idle ?? IDLE_MS, sweep = setInterval(() => { for (const l of [...all]) if (!l.busy && !l.open.size && Date.now() - l.at > idle) l.end() }, Math.min(60_000, idle)); sweep.unref()
  const port = (http.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}/mcp`, port, count: () => links.size,
    close: async () => {
      clearInterval(sweep)
      const gone = [...all].map(l => new Promise<void>(r => { if (l.child.exitCode !== null || !l.child.pid) r(); else l.child.once('exit', () => r()) }))
      for (const l of [...all]) l.end()
      await new Promise<void>(r => { http.close(() => r()); http.closeAllConnections() })
      await Promise.race([Promise.all(gone), new Promise(r => setTimeout(r, 5000))])
    }
  }
}

/** Was auf der Platte steht (alle Fenster lesen dieselbe Datei) */
export interface Saved { on: boolean; port: number; key: string }
export interface AccessState { on: boolean; url: string; count: number; problem?: string }
export interface AccessHold { state: () => AccessState; turn: (how: 'an' | 'aus' | 'neu') => Promise<AccessState>; /** fertig mit dem, was gerade läuft */ ready: Promise<unknown>; close: () => Promise<void> }
/** So oft sieht ein Fenster nach, ob es die Adresse übernehmen oder abgeben muss (ms) */
const LOOK_MS = 5000
/**
 * Die eingeschaltete Adresse in diesem Fenster. Öffnen kann sie immer nur eines. Wird es geschlossen, übernimmt sie ein anderes, das
 * noch offen ist: Es sieht dafür regelmäßig nach. Hat ein anderes Fenster ausgeschaltet oder die Kennung erneuert, wird sie hier geschlossen.
 */
export function holdAccess(o: { read: () => Saved; save: (s: Saved) => void; start: (s: Saved) => Promise<HttpAccess>; every?: number }): AccessHold {
  let access: HttpAccess | null = null, key = '', trouble = '', step: Promise<unknown> = Promise.resolve(), over = false
  const state = (): AccessState => ({ on: o.read().on, url: access?.url ?? '', count: access?.count() ?? 0, ...(trouble ? { problem: trouble } : {}) })
  const shut = async () => { const a = access; access = null; await a?.close() }
  const open = async (s: Saved) => {
    try {
      access = await o.start(s); key = s.key; trouble = ''
      if (access.port !== s.port) o.save({ ...s, port: access.port })
    } catch (e) {
      access = null
      trouble = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'Die Adresse ist gerade belegt, meist von einem anderen BoardLab-Fenster. Dort läuft sie weiter; wird es geschlossen, übernimmt dieses Fenster sie von selbst. Sonst hilft „Neue Adresse und Kennung“.' : 'Die Adresse ließ sich nicht öffnen: ' + (e as Error).message
    }
  }
  /** Eins nach dem anderen: Zwei schnelle Klicks sollen nicht zwei Server öffnen */
  const queue = <T>(run: () => Promise<T>): Promise<T> => { const r = step.then(run); step = r.catch(() => undefined); return r }
  const look = async () => {
    if (over) return
    const gone = (s: Saved) => !!access && (!s.on || s.key !== key || s.port !== access.port)
    let s = o.read()
    // Wird die Datei gerade getauscht, ist sie einen Augenblick nicht lesbar: erst beim zweiten Blick glauben
    if (gone(s)) { await new Promise(r => setTimeout(r, 200)); s = o.read(); if (gone(s)) await shut() }
    const on = s.on && !!s.key
    if (!on) trouble = ''; else if (!access) await open(s)
  }
  void queue(look)
  let waiting = false
  const timer = setInterval(() => { if (!waiting) { waiting = true; void queue(look).catch(() => undefined).finally(() => { waiting = false }) } }, o.every ?? LOOK_MS); timer.unref()
  return {
    state, get ready() { return step },
    turn: how => queue(async () => {
      const was = o.read(), s: Saved = { on: how !== 'aus', port: how === 'neu' ? 0 : was.port, key: how === 'neu' || !was.key ? newKey() : was.key }
      if (how !== 'an' || !access) { await shut(); trouble = ''; o.save(s); if (s.on) await open(s) }
      return state()
    }),
    close: () => { over = true; clearInterval(timer); return queue(shut) }
  }
}
