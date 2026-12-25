// Der Assistent in BoardLab spricht mit Claude über das Programm „Claude Code", das der Nutzer ohnehin hat
// (einzeln installiert oder in der Claude-Desktop-App enthalten) – angemeldet mit seinem Claude-Abo.
// Es wird KEIN API-Schlüssel benutzt: Schlüssel und Cloud-Zugänge werden aus der Umgebung entfernt, und meldet
// Claude Code beim Start trotzdem eine Schlüssel-Abrechnung, wird der Lauf sofort abgebrochen.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { pathDirs, startProgram, stopProgram, systemExe } from '../net/programs'

const WIN = process.platform === 'win32'

/** Umgebung ohne alles, was Claude Code auf einen API-Schlüssel, einen Cloud-Zugang oder eine fremde Sitzung lenkt. */
export function cleanEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...env }
  for (const k of Object.keys(e)) if (/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_AGENT_SDK|CLAUDE_PREVIEW|AWS_BEARER_TOKEN_BEDROCK)/i.test(k) || /^(CLAUDECODE|CLAUDE_PID)$/i.test(k)) delete e[k]
  return e
}

const newest = (files: string[]) => files.filter(f => existsSync(f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
const dirs = (d: string) => { try { return readdirSync(d).map(n => join(d, n)).filter(p => statSync(p).isDirectory()) } catch { return [] as string[] } }

/** Claude Code suchen: eigener Pfad aus den Einstellungen, die Einzelinstallation, der Suchpfad, zuletzt die Claude-Desktop-App. */
export function findClaude(custom?: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (custom && isAbsolute(custom) && existsSync(custom)) return custom
  const names = WIN ? ['claude.exe', 'claude.cmd'] : ['claude']
  const home = [join(homedir(), '.local', 'bin'), join(homedir(), '.claude', 'local')]
  for (const d of [...home, ...pathDirs(env)]) for (const n of names) { const f = join(d, n); if (existsSync(f)) return f }
  if (WIN) {
    // Claude-Desktop-App: …\Claude-Data\<paket>\claude-code\<version>\<kennung>\claude.exe (ältere: …\Roaming\Claude\claude-code\<version>\claude.exe)
    const found: string[] = []
    for (const pkg of dirs(join(env.LOCALAPPDATA ?? '', 'Claude-Data'))) for (const ver of dirs(join(pkg, 'claude-code'))) {
      found.push(join(ver, 'claude.exe'))
      for (const h of dirs(ver)) found.push(join(h, 'claude.exe'))
    }
    for (const ver of dirs(join(env.APPDATA ?? '', 'Claude', 'claude-code'))) found.push(join(ver, 'claude.exe'))
    const f = newest(found)
    if (f) return f
  } else {
    const f = newest(['/usr/local/bin/claude', '/opt/homebrew/bin/claude'])
    if (f) return f
  }
  return null
}

/** Startet Claude Code ohne Shell (auch hinter einer .cmd-Datei, siehe programs.ts). */
export const startClaude = (exe: string, args: string[], cwd?: string): ChildProcess => startProgram(exe, args, { cwd, env: cleanEnv(), stdio: 'pipe' })

export interface AuthStatus {
  loggedIn: boolean
  /** Abo-Anmeldung (so soll es sein) – false bei Konsole/API-Schlüssel/Cloud, die je Aufruf abrechnen */
  subscription: boolean
  method: string
  plan?: string
  error?: string
}
/** Abrechnung je Aufruf? Alles außer der Abo-Anmeldung gilt als „kostet extra". */
export const billedMethod = (method: string) => /api|key|console|bedrock|vertex|foundry|gateway/i.test(method)

export function parseAuth(text: string): AuthStatus {
  try {
    const j = JSON.parse(text.slice(text.indexOf('{'))) as { loggedIn?: boolean; authMethod?: string; subscriptionType?: string }
    const method = String(j.authMethod ?? 'none')
    return { loggedIn: !!j.loggedIn, subscription: !!j.loggedIn && !billedMethod(method), method, ...(j.subscriptionType ? { plan: String(j.subscriptionType) } : {}) }
  } catch { return { loggedIn: false, subscription: false, method: 'none', error: text.trim().slice(0, 200) || 'keine Antwort' } }
}
/** Anmeldestand von Claude Code lesen (kostet nichts, kein Aufruf an Claude). */
export function authStatus(exe: string, timeout = 20000): Promise<AuthStatus> {
  return new Promise(resolve => {
    let out = '', err = '', timer: NodeJS.Timeout | undefined
    const end = (text = out || err) => { clearTimeout(timer); resolve(parseAuth(text)) }
    try {
      const c = startClaude(exe, ['auth', 'status'])
      c.stdin!.on('error', () => undefined).end()
      c.stdout!.setEncoding('utf8').on('data', d => { out += d }); c.stderr!.setEncoding('utf8').on('data', d => { err += d })
      c.on('error', e => end(e.message)); c.on('close', () => end())
      timer = setTimeout(() => { stopProgram(c); end() }, timeout)
    } catch (e) { end((e as Error).message) }
  })
}

// ---------- Gespräch ----------
export type ChatEvent =
  | { type: 'start'; session: string; model: string }
  | { type: 'text'; text: string }                 // Text-Stück der Antwort (fortlaufend)
  | { type: 'tool'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; ok: boolean; text: string }
  | { type: 'done'; ok: boolean; text: string; session?: string; turns?: number; seconds?: number }
  | { type: 'error'; text: string; login?: boolean }
  | { type: 'ask'; id: string; question: string; options: string[] }   // Rückfrage des Assistenten (ask_user), Antwort über chat:answer

/** Zustand beim Lesen der Ausgabe: ob Text der laufenden Antwort schon stückweise kam. */
export interface ParseState { streamed: boolean; session: string; blocked: boolean }
export const newParseState = (): ParseState => ({ streamed: false, session: '', blocked: false })

const toolText = (c: unknown): string => typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => (x as { text?: string }).text ?? '').join('') : ''
const shortName = (n: string) => n.replace(/^mcp__boardlab__/, '')

/**
 * Eine Zeile der Ausgabe von `claude -p --output-format stream-json` in Ereignisse für das Chatfenster übersetzen.
 * Meldet Claude Code eine Abrechnung über API-Schlüssel, kommt ein Fehler und state.blocked wird gesetzt.
 */
export function parseLine(line: string, st: ParseState): ChatEvent[] {
  const t = line.trim()
  if (!t.startsWith('{')) return []
  let m: Record<string, unknown>
  try { m = JSON.parse(t) } catch { return [] }
  const out: ChatEvent[] = []
  if (m.type === 'system' && m.subtype === 'init') {
    st.session = String(m.session_id ?? '')
    const src = String(m.apiKeySource ?? 'none')
    if (src !== 'none') { st.blocked = true; return [{ type: 'error', text: `Abgebrochen: Claude Code würde über einen API-Schlüssel abrechnen (${src}). BoardLab nutzt nur die Abo-Anmeldung. In Claude Code „/logout“ und neu mit dem Abo anmelden oder den Schlüssel aus den Claude-Einstellungen entfernen.` }] }
    return [{ type: 'start', session: st.session, model: String(m.model ?? '') }]
  }
  if (m.type === 'stream_event') {
    const ev = m.event as { type?: string; delta?: { type?: string; text?: string } } | undefined
    if (ev?.type === 'message_start') st.streamed = false
    else if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) { st.streamed = true; out.push({ type: 'text', text: ev.delta.text }) }
    return out
  }
  if (m.type === 'assistant') {
    if ((m.message as { model?: string })?.model === '<synthetic>') return []   // Meldung von Claude Code selbst (z. B. „nicht angemeldet“) – kommt als Ergebnis noch einmal
    const content = ((m.message as { content?: unknown[] })?.content ?? []) as { type: string; text?: string; id?: string; name?: string; input?: unknown }[]
    for (const c of content) {
      if (c.type === 'text' && c.text && !st.streamed) out.push({ type: 'text', text: c.text })
      else if (c.type === 'tool_use') out.push({ type: 'tool', id: String(c.id ?? ''), name: shortName(String(c.name ?? '')), input: c.input ?? {} })
    }
    if (content.some(c => c.type === 'text')) { out.push({ type: 'text', text: '\n\n' }); st.streamed = false }
    return out
  }
  if (m.type === 'user') {
    const content = ((m.message as { content?: unknown })?.content ?? []) as { type: string; tool_use_id?: string; is_error?: boolean; content?: unknown }[]
    if (Array.isArray(content)) for (const c of content) if (c.type === 'tool_result') out.push({ type: 'tool_result', id: String(c.tool_use_id ?? ''), ok: !c.is_error, text: toolText(c.content).slice(0, 4000) })
    return out
  }
  if (m.type === 'result') {
    const text = String(m.result ?? ''), bad = !!m.is_error
    if (bad && /not logged in|\/login|authentication_error|OAuth token/i.test(text)) return [{ type: 'error', login: true, text: 'Claude Code ist nicht angemeldet. Einmal mit dem Claude-Abo anmelden – dann geht es hier weiter.' }]
    if (bad && /usage limit|rate limit|limit reached/i.test(text)) return [{ type: 'error', text: 'Das Nutzungslimit deines Claude-Abos ist gerade erreicht: ' + text }]
    return [{ type: 'done', ok: !bad, text: bad ? text : '', session: String(m.session_id ?? st.session), turns: Number(m.num_turns ?? 0), seconds: Math.round(Number(m.duration_ms ?? 0) / 100) / 10 }]
  }
  return out
}

export interface ChatOptions {
  exe: string
  prompt: string
  /** Datei mit {"mcpServers": {...}} – nur diese Server sind verfügbar */
  mcpConfig: string
  /** Datei mit dem Zusatz zum Systemprompt (Rolle des Assistenten in BoardLab) */
  systemFile: string
  /** Gespräch fortsetzen */
  resume?: string
  model?: string
  cwd: string
}
/** Gesprächskennung und Modellname kommen aus der Oberfläche: nur in dieser Form, nie als weiterer Schalter („--…"). */
const SESSION = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i, MODEL = /^[a-z0-9][a-z0-9.-]{0,80}$/i
export const chatArgs = (o: ChatOptions): string[] => [
  '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
  '--tools', '',                         // keine eingebauten Werkzeuge: kein Dateizugriff, keine Shell
  '--strict-mcp-config', '--mcp-config', o.mcpConfig,
  '--allowedTools', 'mcp__boardlab',     // nur die BoardLab-Werkzeuge, ohne Rückfrage
  '--setting-sources', '',               // keine Einstellungen, Plugins oder Hooks laden – die Abo-Anmeldung gilt trotzdem
  '--append-system-prompt-file', o.systemFile,
  ...(o.model && MODEL.test(o.model) ? ['--model', o.model] : []),
  ...(o.resume && SESSION.test(o.resume) ? ['--resume', o.resume] : [])
]

/** Ein Auftrag an Claude Code. Die Frage geht über die Standardeingabe (keine Probleme mit Sonderzeichen). */
export function runChat(o: ChatOptions, emit: (e: ChatEvent) => void): { stop: () => void; done: Promise<void> } {
  const st = newParseState()
  let finished = false, errText = '', buf = ''
  const end = (e?: ChatEvent) => { if (finished) return; finished = true; if (e) emit(e) }
  const failed = (e: Error) => end({ type: 'error', text: 'Claude Code ließ sich nicht starten: ' + e.message })
  let child: ChildProcess
  try { child = startClaude(o.exe, chatArgs(o), o.cwd) } catch (e) { failed(e as Error); return { stop: () => undefined, done: Promise.resolve() } }
  const feed = (line: string) => {
    for (const e of parseLine(line, st)) {
      if (finished) return
      if (e.type === 'done' || e.type === 'error') end(e); else emit(e)
      if (st.blocked) stopProgram(child)
    }
  }
  child.stdout!.setEncoding('utf8'); child.stderr!.setEncoding('utf8')
  child.stdout!.on('data', (d: string) => { buf += d; let i: number; while ((i = buf.indexOf('\n')) >= 0) { feed(buf.slice(0, i)); buf = buf.slice(i + 1) } })
  child.stderr!.on('data', (d: string) => { errText = (errText + d).slice(-2000) })
  const done = new Promise<void>(resolve => {
    child.on('error', e => { failed(e); resolve() })
    child.on('close', code => {
      if (buf.trim()) feed(buf)
      end(code === 0 ? { type: 'done', ok: true, text: '', session: st.session } : { type: 'error', text: errText.trim() || `Claude Code wurde beendet (Code ${code}).`, login: /not logged in|\/login/i.test(errText) })
      resolve()
    })
  })
  child.stdin!.on('error', () => undefined)
  child.stdin!.end(o.prompt, 'utf8')
  return { stop: () => { if (!finished) { end({ type: 'done', ok: false, text: 'Angehalten.', session: st.session }); stopProgram(child) } }, done }
}

/**
 * Aufruf für das Anmeldefenster. Windows: Der Pfad geht als Umgebungsvariable mit und wird erst im neuen Fenster eingesetzt
 * (verzögerte Erweiterung, !…!) – so deutet cmd.exe kein Zeichen darin. Der Fenstertitel braucht Anführungszeichen, sonst
 * hält „start" das erste Wort für das Programm. macOS: Der Pfad ist ein Argument des Skripts, nicht Teil davon.
 */
export function loginSpec(exe: string): { file: string; args: string[]; env: NodeJS.ProcessEnv } {
  const env = cleanEnv(), cmd = systemExe('cmd.exe')
  if (WIN) return { file: cmd, args: ['/d', '/v:off', '/s', '/c', `"start "Claude anmelden" "${cmd}" /d /v:on /s /k ""!BOARDLAB_CLAUDE!" auth login --claudeai""`], env: { ...env, BOARDLAB_CLAUDE: exe } }
  if (process.platform === 'darwin') return { file: '/usr/bin/osascript', args: ['-e', 'on run argv', '-e', 'set c to quoted form of (item 1 of argv) & " auth login --claudeai"', '-e', 'tell application "Terminal" to do script c', '-e', 'end run', exe], env }
  return { file: 'x-terminal-emulator', args: ['-e', exe, 'auth', 'login', '--claudeai'], env }
}
/** Anmeldefenster öffnen: Claude Code fragt im Browser nach dem Abo-Konto. Der Nutzer meldet sich selbst an. */
export function openLogin(exe: string): void {
  const l = loginSpec(exe)
  spawn(l.file, l.args, { env: l.env, detached: true, stdio: 'ignore', windowsVerbatimArguments: WIN }).on('error', () => undefined).unref()
}
