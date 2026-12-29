// „KI verbinden (MCP)": trägt BoardLab als MCP-Server in die Claude-Desktop-App, in Claude Code und in Antigravity ein, zeigt den Stand,
// prüft die Verbindung und nimmt den Eintrag wieder heraus. Reines Node ohne Electron, damit es sich mit erfundenen
// Profilordnern testen lässt (tests/claudeConnect.ts); die Anbindung an das Fenster steht in claudeIpc.ts.
//
// Grundsätze:
//  – In den Einstellungen dieser Programme wird nur der Eintrag „boardlab" angefasst. Alles andere bleibt Zeichen für Zeichen stehen
//    (der Text wird bearbeitet, nicht neu geschrieben); vor jeder Änderung liegt die alte Datei mit Datum daneben.
//  – Ist die Datei kein gültiges JSON, wird nichts geschrieben, sondern gesagt, wo der Fehler steckt.
//  – Ein vorhandener Eintrag wird nur ersetzt, wenn der Nutzer genau diesen gesehen hat (seen).
//  – Claude Code bekommt den Eintrag über seine eigene Kommandozeile; die Datei dahinter wird hier nur gelesen.
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { spawn, type ChildProcess } from 'node:child_process'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cleanEnv } from '../assistant/claude'
import { isFile, killTree, launchSpec, onPath, startProgram, stopProgram } from '../net/programs'
import { writeAtomic } from './atomic'

export const ENTRY_NAME = 'boardlab'
/** Steht hinter dem Server-Skript. Die Update-Funktion zählt Prozesse mit --type= nicht als offenes Fenster (net/programs.ts, windowsByCommand). */
export const PROCESS_MARK = '--type=boardlab-mcp'

export interface ServerEntry { command: string; args: string[]; env?: Record<string, string> }
/** free = kein Eintrag, ok = genau dieses BoardLab, weak = dieses BoardLab, aber ohne Vermittler (die Verbindung endet bei jedem Update), broken = der Eintrag stimmt, aber das Programm darin fehlt, old = anderes/älteres BoardLab, foreign = ganz etwas anderes, blocked = Datei nicht lesbar */
export type LinkState = 'free' | 'ok' | 'weak' | 'broken' | 'old' | 'foreign' | 'blocked'
export type ClientId = 'desktop' | 'code' | 'antigravity'
/** Programme, deren Einstellungsdatei BoardLab selbst ändert (Claude Code bekommt den Eintrag über seine Kommandozeile) */
type FileClient = Exclude<ClientId, 'code'>
export interface ClientStatus {
  found: boolean
  state: LinkState
  /** vorhandener Eintrag als Text, wie ihn der Nutzer sieht ('' = keiner); wird beim Verbinden als „gesehen" zurückgegeben */
  entry: string
  /** Dateien, die geändert würden (Claude Code: die Datei, die dessen Kommandozeile ändert) */
  files: string[]
  problem?: string
  notes: string[]
  /** Ordner, in die der eingetragene Server schreiben darf (src/mcp/files.ts); der erste gilt für neue Dateien */
  dirs: string[]
}
export interface ClaudeStatus {
  desktop: ClientStatus
  code: ClientStatus
  antigravity: ClientStatus
  /** Startbefehl, der eingetragen würde */
  launch: string
  /** warum sich gerade nichts eintragen lässt (z. B. Server fehlt im Programmordner) */
  launchProblem?: string
  /** mitgelieferte .mcpb-Datei */
  bundle?: { name: string; size: number }
}
export interface ConnectResult { ok: boolean; /** Eintrag wirklich geändert */ changed?: boolean; text: string; next?: string; backups: string[]; notes: string[] }
export interface TestResult { ok: boolean; tools: number; ms: number; text: string }

/** Wo Claude auf diesem Rechner liegt. Für Tests frei setzbar. */
export interface Places {
  env: NodeJS.ProcessEnv
  home: string
  /** Programm von Claude Code (findClaude) oder null */
  claudeExe: string | null
  /** Ordner von BoardLab für die Sicherung eines ersetzten Eintrags von Claude Code */
  dataDir: string
  now?: () => Date
}

// ---------------------------------------------------------------- Startbefehl

/**
 * Was Claude starten soll. Installiert: BoardLab.exe selbst als Node (ELECTRON_RUN_AS_NODE) mit dem mitgelieferten Server –
 * auf dem Rechner muss weder Node noch npm vorhanden sein. In der Entwicklung: Node mit dem Quelltext; der Lader steht mit
 * vollem Pfad da, weil Claude den Server aus irgendeinem Ordner startet; node_modules kann wie bei Node auch weiter oben liegen
 * (Arbeitskopie neben dem Projekt).
 */
export function serverEntry(o: { packaged: boolean; execPath: string; resourcesPath: string; projectDir: string; env?: NodeJS.ProcessEnv }): ServerEntry {
  if (o.packaged) return { command: o.execPath, args: [join(o.resourcesPath, 'mcp', 'server', 'index.js'), PROCESS_MARK], env: { ELECTRON_RUN_AS_NODE: '1' } }
  const node = onPath(process.platform === 'win32' ? ['node.exe'] : ['node'], o.env ?? process.env)
  const loader = (dir: string): string => { const f = join(dir, 'node_modules', 'tsx', 'dist', 'loader.mjs'); return isFile(f) || dirname(dir) === dir ? f : loader(dirname(dir)) }, found = loader(resolve(o.projectDir))
  const args = ['--import', pathToFileURL(isFile(found) ? found : join(o.projectDir, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href, join(o.projectDir, 'src', 'mcp', 'server.ts')]
  return node ? { command: node, args } : { command: o.execPath, args, env: { ELECTRON_RUN_AS_NODE: '1' } }
}
// ---------------------------------------------------------------- Vermittler

/**
 * Der Installer beendet jede BoardLab.exe und damit auch den Server, den Claude aus ihr gestartet hat. Darum startet Claude den
 * Vermittler (native/bruecke): ein kleines Programm mit eigenem Namen außerhalb des Programmordners, das die Verbindung hält und den
 * Server nach dem Update neu startet.
 */
export const BRIDGE = 'boardlab-bruecke.exe'
export const bridgeEntry = (direct: ServerEntry, bridge: string): ServerEntry => ({ ...direct, command: bridge, args: [direct.command, ...direct.args] })
/** Virenscanner sehen sich neue Programme an: kurz warten und noch einmal */
async function patient(job: () => Promise<void>) {
  for (let i = 0; ; i++) try { await job(); return } catch (e) { if (i >= 8 || !/^(EPERM|EACCES|EBUSY)$/.test((e as NodeJS.ErrnoException).code ?? '')) throw e; await new Promise(r => setTimeout(r, 40 * (i + 1))) }
}
/**
 * Beim Programmstart: Wer den Vermittler benutzt, bekommt die neue Fassung. Fehlt er, obwohl Claude auf ihn zeigt (abgebrochene
 * Erneuerung, Virenschutz), kommt er wieder hin – sonst fände Claude BoardLab nie mehr.
 */
export async function refreshBridge(bundled: string, dir: string, p: Places): Promise<'nicht benutzt' | 'da'> {
  const to = join(dir, BRIDGE)
  if (!isFile(to) && !(await entriesOf(p)).some(v => samePath(String(v.command ?? ''), to))) return 'nicht benutzt'
  await installBridge(bundled, dir); return 'da'
}
/** Mitgelieferten Vermittler nach dir legen. Ein laufender lässt sich nicht überschreiben, aber umbenennen: Er arbeitet weiter, neue Gespräche nehmen den neuen. */
export async function installBridge(bundled: string, dir: string): Promise<string> {
  const to = join(dir, BRIDGE), want = await readFile(bundled)
  await mkdir(dir, { recursive: true })
  for (const n of await readdir(dir)) if (/^boardlab-bruecke\.(alt|neu)-\w+\.exe$/.test(n) && (n.includes('.alt-') || Date.now() - await stat(join(dir, n)).then(s => s.mtimeMs, () => Date.now()) > 60_000 /* sonst legt ihn ein zweites Fenster gerade hin */)) await rm(join(dir, n), { force: true }).catch(() => { /* läuft noch */ })
  if (await readFile(to).then(b => b.equals(want), () => false)) return to
  // Claude zeigt auf genau diese Datei: erst die neue vollständig daneben, dann tauschen. Scheitert etwas, bleibt oder kommt die alte.
  const tag = Date.now().toString(36), next = join(dir, `boardlab-bruecke.neu-${tag}.exe`), old = join(dir, `boardlab-bruecke.alt-${tag}.exe`)
  try {
    await writeAtomic(next, want)
    const had = isFile(to)
    if (had) await patient(() => rename(to, old))
    try { await patient(() => rename(next, to)) } catch (e) { if (had) await patient(() => rename(old, to)); throw e }
  } catch (e) { await rm(next, { force: true }).catch(() => { /* beim nächsten Mal */ }); throw e }
  return to
}
/**
 * Startbefehl vor dem Eintragen festlegen: Vermittler hinlegen und wirklich einmal starten. Geht das nicht (Virenschutz, gesperrte
 * unsignierte Programme), bleibt der direkte Weg, und note sagt, was das bedeutet.
 */
export async function chooseEntry(direct: ServerEntry, bundled: string, dir: string, env: NodeJS.ProcessEnv, cwd: string): Promise<{ entry: ServerEntry; note?: string }> {
  let why: string
  try {
    const entry = bridgeEntry(direct, await installBridge(bundled, dir)), t = await testServer(entry, env, cwd)
    if (t.ok) return { entry }
    why = t.text
    // Antwortet der Server auch ohne ihn nicht, liegt es nicht am Vermittler
    if (!(await testServer(direct, env, cwd)).ok) return { entry }
  } catch (e) { why = (e as Error).message }
  return { entry: direct, note: `Das Hilfsprogramm, das die Verbindung bei Updates hält, ließ sich hier nicht starten (${why.replace(/\.$/, '')}). Eingetragen ist der direkte Weg: Nach einem Update von BoardLab muss das verbundene Programm neu gestartet werden.` }
}

/** Fehlt etwas, das der Startbefehl braucht? '' = alles da */
export function entryProblem(e: ServerEntry): string {
  const script = e.args.find(a => /\.(js|mjs|ts)$/i.test(a) && isAbsolute(a))
  if (!isFile(e.command)) return `Das Programm ${e.command} fehlt.`
  if (script && !isFile(script)) return `Der mitgelieferte Server fehlt: ${script}. Bitte BoardLab neu installieren.`
  return ''
}

const quote = (s: string) => /^[^\s"]+$/.test(s) ? s : `"${s}"`
type Raw = Record<string, unknown>
const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : []
/** Eintrag als eine Zeile. Werte der Umgebung bleiben weg: In fremden Einträgen stehen dort oft Zugangsschlüssel. */
export function entryText(v: unknown): string {
  if (!isObj(v)) return v === undefined ? '' : 'unlesbarer Eintrag: ' + JSON.stringify(v).slice(0, 120)
  if (typeof v.url === 'string') return v.url.replace(/[?#].*$/, '?…').replace(/\/\/[^/@]*@/, '//…@')
  // weder Programm noch Adresse: nur die Namen der Angaben zeigen – leer sähe es aus, als gäbe es keinen Eintrag
  if (typeof v.command !== 'string' || !v.command) return `Eintrag ohne Programm (Angaben: ${Object.keys(v).join(', ') || 'keine'})`
  const line = [String(v.command ?? ''), ...strings(v.args)].map(quote).join(' '), env = isObj(v.env) ? Object.keys(v.env) : []
  return line + (env.length ? `   (mit ${env.join(', ')})` : '')
}
const samePath = (a: string, b: string) => { const n = (s: string) => s.replace(/\//g, '\\').toLowerCase(); return process.platform === 'win32' ? n(a) === n(b) : a === b }
/** Startet dieser Eintrag ein BoardLab (dieses, ein älteres, einen Projektordner)? */
function isBoardLab(v: Raw): boolean {
  const all = [String(v.command ?? ''), ...strings(v.args)].map(s => s.replace(/\\/g, '/'))
  return all.some(s => /\/boardlab[^/]*\.exe$/i.test(s) || /(^|[/ "])boardlab-mcp\.cmd"?$/i.test(s) || /\/src\/mcp\/server\.ts$/i.test(s))
}
export function judgeEntry(v: unknown, want: ServerEntry): LinkState {
  if (v === undefined) return 'free'
  if (!isObj(v)) return 'foreign'
  const args = strings(v.args), env = isObj(v.env) ? v.env : {}
  const same = typeof v.command === 'string' && samePath(v.command, want.command) && args.length === want.args.length && args.every((a, i) => samePath(a, want.args[i])) &&
    Object.entries(want.env ?? {}).every(([k, x]) => String(env[k]) === x) && v.disabled !== true
  return same ? 'ok' : isBoardLab(v) ? 'old' : 'foreign'
}
/** Wie judgeEntry; direct = Eintrag dieses BoardLab ohne Vermittler, falls es einen gibt */
const judge = (v: unknown, want: ServerEntry, direct?: ServerEntry): LinkState => {
  const s = judgeEntry(v, want)
  if (s === 'old' && direct && judgeEntry(v, direct) === 'ok') return 'weak'
  return s === 'ok' && direct && want.command !== direct.command && !isFile(want.command) ? 'broken' : s
}
/** Neuer Eintrag. War der alte schon ein BoardLab, bleiben eigene Zusätze des Nutzers (z. B. BOARDLAB_LIB) erhalten. */
export function mergeEntry(old: unknown, want: ServerEntry): Raw {
  if (!isObj(old) || !isBoardLab(old)) return { ...want }
  const { ELECTRON_RUN_AS_NODE: _drop, ...env } = isObj(old.env) ? old.env : {}
  const { command: _c, args: _a, env: _e, disabled: _d, ...rest } = old, all = { ...env, ...want.env }
  return { command: want.command, args: want.args, ...(Object.keys(all).length ? { env: all } : {}), ...rest }
}

/** Umgebungsvariable mit den freigegebenen Ordnern, mit ; getrennt (rootsFrom in src/mcp/files.ts) */
const DIRS = 'BOARDLAB_MCP_DIRS'
/** Freigabe ohne eigene Angabe: Dokumente\BoardLab */
export const usualDir = (p: Places) => join(p.home, 'Documents', 'BoardLab')
function dirsOf(v: unknown, p: Places): string[] {
  const list = isObj(v) && isObj(v.env) && typeof v.env[DIRS] === 'string' ? v.env[DIRS].split(';').map(s => s.trim()).filter(Boolean) : []
  return list.length ? list : [usualDir(p)]
}
/** Freigegebene Ordner in den Eintrag setzen; nur der übliche Ordner braucht keine Angabe */
function withDirs(v: Raw, dirs: string[], p: Places): Raw {
  const list = [...new Set(dirs)]
  if (!list.length) throw new ConfigError('Ein Ordner muss freigegeben bleiben, sonst kann das verbundene Programm nichts speichern.')
  const bad = list.find(d => d.includes(';') || !isAbsolute(d))
  if (bad) throw new ConfigError(`Der Ordner ${bad} lässt sich nicht freigeben (kein voller Pfad oder Strichpunkt im Namen).`)
  const { [DIRS]: _old, ...env } = isObj(v.env) ? v.env : {}
  if (list.length > 1 || !samePath(list[0], usualDir(p))) env[DIRS] = list.join(';')
  const { env: _env, ...rest } = v
  return Object.keys(env).length ? { ...rest, env } : rest
}

// ---------------------------------------------------------------- JSON-Text bearbeiten, ohne ihn neu zu schreiben

/** Meldung für den Nutzer (die Datei wurde nicht angefasst) */
export class ConfigError extends Error {}

interface Member { key: string; start: number; valStart: number; valEnd: number }
const ws = (t: string, i: number) => { while (i < t.length && ' \t\r\n'.includes(t[i])) i++; return i }
const strEnd = (t: string, i: number) => { for (i++; t[i] !== '"'; i++) if (t[i] === '\\') i++; return i + 1 }
/** Ende eines Werts, der bei i beginnt. Nur für Text, den JSON.parse schon angenommen hat. */
function valueEnd(t: string, i: number): number {
  if (t[i] === '"') return strEnd(t, i)
  if (t[i] !== '{' && t[i] !== '[') { while (i < t.length && !',}] \t\r\n'.includes(t[i])) i++; return i }
  for (let depth = 0; ; i++) {
    if (t[i] === '"') { i = strEnd(t, i) - 1; continue }
    if (t[i] === '{' || t[i] === '[') depth++
    else if ((t[i] === '}' || t[i] === ']') && !--depth) return i + 1
  }
}
function membersOf(t: string, open: number): { list: Member[]; close: number } {
  const list: Member[] = []
  let i = ws(t, open + 1)
  while (t[i] !== '}') {
    const end = strEnd(t, i), valStart = ws(t, ws(t, end) + 1), valEnd = valueEnd(t, valStart)
    list.push({ key: JSON.parse(t.slice(i, end)) as string, start: i, valStart, valEnd })
    i = ws(t, valEnd)
    if (t[i] === ',') i = ws(t, i + 1)
  }
  return { list, close: i }
}
/** Stelle, an der JSON aufhört, gültig zu sein (die Meldung von JSON.parse nennt sie nicht immer); -1 = kein Fehler */
export function jsonBreak(t: string): number {
  let i = 0
  const lit = (re: RegExp) => { re.lastIndex = i; const m = re.exec(t); if (m) i += m[0].length; return !!m }
  const gap = () => { i = ws(t, i) }, str = () => lit(/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/y)
  const value = (): boolean => {
    gap()
    const c = t[i], end = c === '{' ? '}' : ']'
    if (c !== '{' && c !== '[') return str() || lit(/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y)
    i++; gap()
    if (t[i] === end) { i++; return true }
    for (;;) {
      if (c === '{') { gap(); if (!str()) return false; gap(); if (t[i] !== ':') return false; i++ }
      if (!value()) return false
      gap()
      if (t[i] === end) { i++; return true }
      if (t[i] !== ',') return false
      i++
    }
  }
  const good = value()
  gap()
  return good && i === t.length ? -1 : i
}
/** Fehlerstelle mit Zeile und Zeichen für den Nutzer */
function jsonProblem(text: string): string {
  const pos = jsonBreak(text)
  if (pos < 0) return 'Die Datei ist kein gültiges JSON.'
  const before = text.slice(0, pos).split('\n')
  return `Die Datei ist kein gültiges JSON (Fehler bei Zeile ${before.length}, Zeichen ${before[before.length - 1].length + 1}; oft fehlt dort oder kurz davor ein Komma oder eine Klammer).`
}
/** Text prüfen: gültiges JSON, oben ein Objekt, mcpServers (falls da) ein Objekt. Leerer Text gilt als leere Einstellungen. */
export function parseConfig(text: string): Raw {
  if (!text.trim()) return {}
  let j: unknown
  try { j = JSON.parse(text) } catch { throw new ConfigError(jsonProblem(text)) }
  if (!isObj(j)) throw new ConfigError('Die Datei enthält etwas anderes als Einstellungen (erwartet wird ein Block in geschweiften Klammern).')
  if (j.mcpServers !== undefined && !isObj(j.mcpServers)) throw new ConfigError('Der Abschnitt „mcpServers" in der Datei hat eine unbekannte Form.')
  return j
}
const lastOf = (l: Member[], key: string) => l.filter(m => m.key === key).pop()

/** Eintrag name unter mcpServers setzen (entry) oder entfernen (undefined). Alles andere bleibt Zeichen für Zeichen gleich. */
export function editConfig(text: string, name: string, entry: Raw | undefined): string {
  const before = parseConfig(text)
  const servers = before.mcpServers as Raw | undefined
  if (entry === undefined && servers?.[name] === undefined) return text
  if (!text.trim()) text = '{}'
  const eol = /\r\n/.test(text) || !text.includes('\n') ? '\r\n' : '\n'
  const open = text.indexOf('{'), top = membersOf(text, open)
  // Einrückung wie in der Datei; steht alles in einer Zeile, bleibt es dabei
  const flat = !text.includes('\n') && top.list.length > 0
  const unit = /^[ \t]+$/.exec(top.list[0] ? text.slice(text.lastIndexOf('\n', top.list[0].start) + 1, top.list[0].start) : '')?.[0] ?? '  '
  const show = (v: unknown, depth: number) => flat ? JSON.stringify(v) : JSON.stringify(v, null, unit).replace(/\n/g, eol + unit.repeat(depth))
  /** Mitglied ans Ende eines Objekts hängen */
  const append = (t: string, at: number, key: string, v: unknown, depth: number) => {
    const o = membersOf(t, at), last = o.list[o.list.length - 1], item = `${JSON.stringify(key)}:${flat ? '' : ' '}${show(v, depth)}`
    if (last) return t.slice(0, last.valEnd) + ',' + (flat ? '' : eol + unit.repeat(depth)) + item + t.slice(last.valEnd)
    return t.slice(0, at + 1) + (flat ? item : eol + unit.repeat(depth) + item + eol + unit.repeat(depth - 1)) + t.slice(o.close)
  }
  const sec = lastOf(top.list, 'mcpServers')
  let out: string
  if (entry !== undefined) {
    if (!sec) out = append(text, open, 'mcpServers', { [name]: entry }, 1)
    else {
      const own = lastOf(membersOf(text, sec.valStart).list, name)
      out = own ? text.slice(0, own.valStart) + show(entry, 2) + text.slice(own.valEnd) : append(text, sec.valStart, name, entry, 2)
    }
  } else {
    out = text
    // Doppelte Namen sind in JSON erlaubt, der letzte gilt – entfernt werden darum alle, sonst lebte ein älterer wieder auf
    for (;;) {
      const s = lastOf(membersOf(out, open).list, 'mcpServers')!, o = membersOf(out, s.valStart), i = o.list.findIndex(m => m.key === name)
      if (i < 0) break
      const [from, to] = i > 0 ? [o.list[i - 1].valEnd, o.list[i].valEnd] : o.list[1] ? [o.list[0].start, o.list[1].start] : [s.valStart + 1, o.close]
      out = out.slice(0, from) + out.slice(to)
    }
  }
  // Gegenprobe: gelesen muss genau das herauskommen, was gemeint war – sonst wird nichts geschrieben
  const rest = { ...servers }; delete rest[name]
  const want = { ...before, mcpServers: { ...rest, ...(entry !== undefined ? { [name]: entry } : {}) } }
  if (canon(parseConfig(out)) !== canon(want)) throw new ConfigError('Die Änderung ließ sich nicht sicher einsetzen.')
  return out
}
/** JSON mit sortierten Schlüsseln, zum Vergleichen */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)

// ---------------------------------------------------------------- Dateien der Claude-Desktop-App

const CONFIG = 'claude_desktop_config.json'
const exists = (p: string) => stat(p).then(() => true, () => false)
/**
 * Einstellungsdateien der Claude-Desktop-App. Die Fassung aus dem Store (und der heutige Installer) sieht ihr AppData in
 * …\Packages\Claude_*\LocalCache\Roaming: Dort gilt die eigene Datei; gibt es sie nicht, liest die App die gewöhnliche unter
 * %APPDATA%\Claude mit – die wird dann genommen, denn eine neue daneben würde ihre anderen Einträge verdecken.
 */
export async function desktopFiles(p: Places): Promise<string[]> {
  const roaming = p.env.APPDATA || join(p.home, 'AppData', 'Roaming'), local = p.env.LOCALAPPDATA || join(p.home, 'AppData', 'Local')
  const usual = join(roaming, 'Claude', CONFIG), out: string[] = []
  const pkgs = (await readdir(join(local, 'Packages')).catch(() => [] as string[])).filter(n => /^(Anthropic\.?)?Claude_/i.test(n)).sort()
  for (const n of pkgs) {
    const own = join(local, 'Packages', n, 'LocalCache', 'Roaming', 'Claude', CONFIG)
    out.push(await exists(own) || !await exists(usual) ? own : usual)
  }
  // Klassischer Installer – oder ein Profilordner, zu dem es kein Store-Paket gibt
  if (await exists(join(local, 'AnthropicClaude')) || (!pkgs.length && await exists(dirname(usual)))) out.push(usual)
  return [...new Set(out)]
}

/**
 * Einstellungsdatei von Google Antigravity (Programm, IDE und Kommandozeile teilen sie sich): ~/.gemini/config/mcp_config.json, laut
 * antigravity.google/docs/mcp. Ältere Fassungen lasen ~/.gemini/antigravity/mcp_config.json; gibt es sie, wird auch dort eingetragen.
 */
export async function antigravityFiles(p: Places): Promise<string[]> {
  const base = join(p.home, '.gemini'), programs = join(p.env.LOCALAPPDATA || join(p.home, 'AppData', 'Local'), 'Programs')
  const signs = [...['antigravity', 'antigravity-ide', 'antigravity-cli'].map(n => join(base, n)), join(programs, 'antigravity'), join(programs, 'Antigravity IDE')]
  if (!(await Promise.all(signs.map(exists))).some(Boolean)) return []
  const before = join(base, 'antigravity', 'mcp_config.json')
  return [join(base, 'config', 'mcp_config.json'), ...(await exists(before) ? [before] : [])]
}
const APP: Record<FileClient, { files: (p: Places) => Promise<string[]>; missing: string; into: string; from: string; restart: string }> = {
  desktop: {
    files: desktopFiles, missing: 'Die Claude-Desktop-App wurde auf diesem Rechner nicht gefunden.', into: 'in der Claude-Desktop-App', from: 'aus der Claude-Desktop-App',
    restart: 'Beende jetzt die Claude-Desktop-App ganz (Rechtsklick auf das Claude-Symbol unten rechts neben der Uhr, dann „Beenden") und starte sie neu.'
  },
  antigravity: {
    files: antigravityFiles, missing: 'Antigravity wurde auf diesem Rechner nicht gefunden.', into: 'in Antigravity', from: 'aus Antigravity',
    restart: 'Beende jetzt Antigravity ganz und starte es neu. Beim ersten Gebrauch fragt Antigravity, ob es die Werkzeuge von BoardLab benutzen darf.'
  }
}
/** Antigravity bricht ein Werkzeug sonst nach 3 Minuten ab; große Platinen zu verlegen dauert länger */
const ANTIGRAVITY_SECONDS = 1800

interface Loaded { file: string; bytes: Buffer | null; text: string; bom: boolean; json: Raw }
async function load(file: string): Promise<Loaded> {
  // Eine Verknüpfung (Symlink) nicht durch eine gewöhnliche Datei ersetzen
  file = await realpath(file).catch(() => file)
  let bytes: Buffer
  try { bytes = await readFile(file) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { file, bytes: null, text: '', bom: false, json: {} }
    throw new ConfigError(`Die Datei lässt sich nicht lesen (${(e as NodeJS.ErrnoException).code ?? 'Fehler'}).`)
  }
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch { throw new ConfigError('Die Datei ist nicht als UTF-8 gespeichert. Im Editor (Windows) hilft „Speichern unter" mit der Codierung UTF-8.') }
  const bom = text.startsWith('\uFEFF')
  if (bom) text = text.slice(1)
  if (text.includes('\0')) throw new ConfigError('Die Datei ist nicht als UTF-8 gespeichert oder beschädigt.')
  return { file, bytes, text, bom, json: parseConfig(text) }
}
const entryOf = (l: Loaded): unknown => (l.json.mcpServers as Raw | undefined)?.[ENTRY_NAME]

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/**
 * Liegengebliebene Sperre (älter als eine Minute) wegräumen; true = gleich noch einmal versuchen. Erst beiseiteschieben, dann prüfen:
 * Räumen zwei Fenster zugleich auf, löschte das langsamere sonst die Sperre, die das schnellere gerade neu angelegt hat.
 */
export async function clearStale(lock: string, seen: () => Promise<void> = async () => {}): Promise<boolean> {
  const look = () => stat(lock).then(async s => ({ t: s.mtimeMs, text: await readFile(lock, 'utf8') })).catch(() => null)
  const old = await look()
  if (!old || Date.now() - old.t <= 60e3) return false
  await seen()
  const aside = `${lock}.${randomUUID()}`
  try { await rename(lock, aside) } catch { return true }
  const got = await stat(aside).then(async s => ({ t: s.mtimeMs, text: await readFile(aside, 'utf8') })).catch(() => old)
  if (got.t !== old.t || got.text !== old.text) await copyFile(aside, lock, constants.COPYFILE_EXCL).catch(() => {})   // war schon die neue: zurück
  await rm(aside, { force: true }).catch(() => {})
  return true
}
let chain: Promise<unknown> = Promise.resolve()
/** Immer nur eine Änderung zur selben Zeit – in diesem Programm über die Kette, zwischen zwei BoardLab-Fenstern über eine Sperrdatei */
function alone<T>(file: string, run: () => Promise<T>): Promise<T> {
  const job = async () => {
    const lock = file + '.boardlab-sperre', mine = randomUUID()
    await mkdir(dirname(lock), { recursive: true })
    for (let i = 0; ; i++) {
      try { const h = await open(lock, 'wx'); try { await h.writeFile(mine) } finally { await h.close() } break } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw new ConfigError(`In den Ordner ${dirname(file)} lässt sich nicht schreiben (${(e as NodeJS.ErrnoException).code ?? 'Fehler'}).`)
        // nach einem Absturz liegengeblieben
        if (await clearStale(lock)) continue
        if (i >= 50) throw new ConfigError('Ein anderes BoardLab-Fenster ändert die Einstellungen gerade. Bitte gleich noch einmal versuchen.')
        await sleep(100)
      }
    }
    // Nur die eigene Sperre wegräumen: Hat ein anderes Fenster sie nach über einer Minute übernommen, gehört sie jetzt ihm
    try { return await run() } finally { if (await readFile(lock, 'utf8').catch(() => '') === mine) await rm(lock, { force: true }).catch(() => {}) }
  }
  const r = chain.then(job)
  chain = r.catch(() => {})
  return r
}

const two = (n: number) => String(n).padStart(2, '0')
const stamp = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`
/** Sicherung <base>_Sicherung_<Datum>.json anlegen, ohne je eine ältere zu überschreiben */
async function backupTo(base: string, now: Date, write: (to: string) => Promise<void>): Promise<string> {
  for (let i = 1; ; i++) {
    const to = `${base}_Sicherung_${stamp(now)}${i > 1 ? '-' + i : ''}.json`
    try { await write(to); return to } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || i > 50) throw new ConfigError('Der alte Stand ließ sich nicht sichern, darum wurde nichts geändert: ' + (e as Error).message)
    }
  }
}
const backupOf = (file: string, now: Date) => backupTo(join(dirname(file), basename(file, '.json')), now, // nicht kopieren: Eine Kopie erbte die Rechte der Vorlage, und darin können Zugangsdaten anderer Programme stehen
  async to => { try { await writeFile(to, await readFile(file), { mode: 0o600, flag: 'wx' }) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') await rm(to, { force: true }).catch(() => {}); throw e } })

/** Eine Einstellungsdatei ändern: lesen, prüfen, sichern, tauschen, nachlesen */
function changeFile(file: string, seen: string, edit: (old: unknown) => Raw | undefined, now: Date): Promise<{ backup?: string; changed: boolean; bom: boolean }> {
  return alone(file, async () => {
    const l = await load(file), old = entryOf(l)
    if (old !== undefined && entryText(old) !== seen) throw new ConfigError('Der vorhandene Eintrag „boardlab" hat sich inzwischen geändert. Bitte neu ansehen und dann entscheiden.')
    const next = edit(old)
    if (canon(next) === canon(old) && !(l.bom && next)) return { changed: false, bom: false }
    const text = canon(next) === canon(old) ? l.text : editConfig(l.text, ENTRY_NAME, next)
    const backup = l.bytes ? await backupOf(l.file, now) : undefined
    // Hat Claude (oder ein Editor) dazwischen geschrieben, gilt dessen Stand – nicht der eben gelesene
    const again = await readFile(l.file).catch(() => null)
    if (!!again !== !!l.bytes || (again && l.bytes && !again.equals(l.bytes))) throw new ConfigError('Ein anderes Programm hat die Datei gerade geändert. Es wurde nichts überschrieben, bitte noch einmal versuchen.')
    // Die unsichtbare Kennung am Dateianfang (BOM) bleibt weg: JSON.parse in Node nimmt sie nicht an
    for (let i = 0; ; i++) {
      try { await writeAtomic(l.file, text); break } catch (e) {
        // Virenscanner oder Claude lesen gerade: kurz warten
        if (i < 5 && /^(EPERM|EACCES|EBUSY)$/.test((e as NodeJS.ErrnoException).code ?? '')) { await sleep(200); continue }
        throw new ConfigError(`Die Datei lässt sich nicht schreiben (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}). Ist sie schreibgeschützt oder in einem anderen Programm geöffnet?`)
      }
    }
    if ((await readFile(l.file, 'utf8')) !== text) throw new ConfigError('Nach dem Schreiben steht etwas anderes in der Datei. Bitte noch einmal versuchen.')
    return { ...(backup ? { backup } : {}), changed: true, bom: l.bom }
  })
}

// ---------------------------------------------------------------- Stand

const WORST: LinkState[] = ['ok', 'weak', 'free', 'broken', 'old', 'foreign', 'blocked']
async function fileStatus(id: FileClient, p: Places, want: ServerEntry, direct?: ServerEntry): Promise<ClientStatus> {
  const files = await APP[id].files(p), seen = new Set<string>(), s: ClientStatus = { found: files.length > 0, state: files.length ? 'ok' : 'free', entry: '', files, notes: [], dirs: [usualDir(p)] }
  for (const f of files) {
    let state: LinkState
    try {
      const v = entryOf(await load(f)); state = judge(v, want, direct)
      if (v !== undefined) { if (!seen.size) s.dirs = dirsOf(v, p); seen.add(entryText(v)) }
    } catch (e) { state = 'blocked'; s.problem = `${(e as Error).message} Datei: ${f}` }
    if (WORST.indexOf(state) > WORST.indexOf(s.state)) s.state = state
  }
  s.entry = [...seen].join('\n')
  if (files.length > 1 && id === 'desktop') s.notes.push('Auf diesem Rechner gibt es Claude in zwei Fassungen; BoardLab wird in beiden eingetragen.')
  return s
}
/** Einstellungsdatei von Claude Code – wird hier nur gelesen */
const codeFile = (p: Places) => join(p.env.CLAUDE_CONFIG_DIR || p.home, '.claude.json')
async function codeEntry(p: Places): Promise<{ entry: unknown; local: number }> {
  const l = await load(codeFile(p))
  const projects = isObj(l.json.projects) ? Object.values(l.json.projects) : []
  return { entry: entryOf(l), local: projects.filter(x => isObj(x) && isObj(x.mcpServers) && x.mcpServers[ENTRY_NAME] !== undefined).length }
}
async function codeStatus(p: Places, want: ServerEntry, direct?: ServerEntry): Promise<ClientStatus> {
  const s: ClientStatus = { found: !!p.claudeExe, state: 'free', entry: '', files: [codeFile(p)], notes: [], dirs: [usualDir(p)] }
  if (!s.found) return s
  try {
    const c = await codeEntry(p)
    s.state = judge(c.entry, want, direct); s.entry = entryText(c.entry); s.dirs = dirsOf(c.entry, p)
    if (c.local) s.notes.push(`${c.local === 1 ? 'Ein Projektordner hat' : c.local + ' Projektordner haben'} in Claude Code einen eigenen Eintrag „boardlab". Er gilt dort weiterhin und wird hier nicht geändert.`)
  } catch (e) { s.state = 'blocked'; s.problem = `${(e as Error).message} Datei: ${codeFile(p)}` }
  return s
}
/** Einträge „boardlab" aller Programme; unlesbare Dateien zählen nicht */
async function entriesOf(p: Places): Promise<Raw[]> {
  const all = await Promise.all([...(await desktopFiles(p)), ...(await antigravityFiles(p))].map(f => load(f).then(entryOf, () => undefined)).concat(codeEntry(p).then(c => c.entry, () => undefined)))
  return all.filter(isObj)
}
export async function claudeStatus(p: Places, want: ServerEntry, bundle?: string, direct?: ServerEntry): Promise<ClaudeStatus> {
  const [desktop, code, antigravity, size] = await Promise.all([fileStatus('desktop', p, want, direct), codeStatus(p, want, direct), fileStatus('antigravity', p, want, direct), bundle ? stat(bundle).then(s => s.size, () => 0) : 0])
  // den Vermittler legt BoardLab erst beim Verbinden hin
  const problem = entryProblem(direct ?? want)
  return { desktop, code, antigravity, launch: entryText(want), ...(problem ? { launchProblem: problem } : {}), ...(size ? { bundle: { name: basename(bundle!), size } } : {}) }
}

// ---------------------------------------------------------------- Verbinden und trennen

const failure = (e: unknown, backups: string[] = []): ConnectResult => ({ ok: false, text: e instanceof ConfigError ? e.message : 'Unerwarteter Fehler: ' + (e as Error).message, backups, notes: [] })

/** Fertiger Abschnitt für die Einstellungen eines Programms, das BoardLab nicht selbst einrichten kann */
export const snippet = (e: ServerEntry) => JSON.stringify({ mcpServers: { [ENTRY_NAME]: e } }, null, 2)

/** Auftrag an ein Programm, das BoardLab nicht kennt: Es trägt sich selbst ein, zeigt die Änderung aber vorher */
export const setupText = (e: ServerEntry) => [
  'Trage bitte BoardLab als MCP-Server in dem Programm ein, in dem ich dir gerade schreibe.', '', 'Der Eintrag:', '```json', snippet(e), '```', '',
  '1. Lies zuerst in der Anleitung dieses Programms nach, in welcher Datei oder mit welchem Befehl es MCP-Server einträgt. Bist du nicht sicher, frag mich, statt zu raten.',
  '2. Zeig mir die Datei und die genaue Änderung und warte auf mein Ja.',
  `3. Sichere die Datei vorher daneben. Ergänze nur „${ENTRY_NAME}“, alle anderen Einträge bleiben, wie sie sind.`,
  '4. Erwartet das Programm eine andere Schreibweise (etwa „servers“ statt „mcpServers“, oder TOML), übernimm Befehl, Argumente und Umgebung unverändert.',
  '5. Sag mir, was ich danach neu starten muss. Zum Testen rufst du dann list_capabilities von boardlab auf.'
].join('\n')

async function changeFiles(id: FileClient, p: Places, seen: string, edit: (old: unknown) => Raw | undefined) {
  const files = await APP[id].files(p)
  if (!files.length) throw new ConfigError(APP[id].missing)
  // Erst alle lesen: Ist eine davon nicht in Ordnung, bleibt auch die andere unberührt
  const olds = await Promise.all(files.map(async f => entryOf(await load(f).catch(e => { throw e instanceof ConfigError ? new ConfigError(`${e.message} Es wurde nichts geändert. Datei: ${f}`) : e }))))
  if ([...new Set(olds.filter(v => v !== undefined).map(entryText))].join('\n') !== seen) throw new ConfigError('Der vorhandene Eintrag „boardlab" hat sich inzwischen geändert. Bitte neu ansehen und dann entscheiden.')
  const backups: string[] = [], now = (p.now ?? (() => new Date()))()
  let changed = false, bom = false
  try {
    for (const [i, f] of files.entries()) { const r = await changeFile(f, entryText(olds[i]), edit, now); if (r.backup) backups.push(r.backup); changed ||= r.changed; bom ||= r.bom }
  } catch (e) { return { failed: failure(e, backups), backups, changed, bom } }
  return { backups, changed, bom }
}

/** Claude Code über seine eigene Kommandozeile bedienen */
export function runCli(p: Places, args: string[], timeout = 30000): Promise<{ code: number | null; out: string }> {
  return new Promise(done => {
    let c: ChildProcess, out = ''
    // Aus dem Benutzerordner heraus: im aktuellen Ordner könnte eine fremde Projektdatei von Claude Code liegen
    try { c = startProgram(p.claudeExe!, args, { cwd: p.home, env: cleanEnv(p.env), stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { done({ code: null, out: (e as Error).message }); return }
    const timer = setTimeout(() => { out += '\nkeine Antwort'; stopProgram(c); done({ code: null, out }) }, timeout)
    for (const s of [c.stdout!, c.stderr!]) s.setEncoding('utf8').on('data', (d: string) => { out += d })
    c.on('error', e => { clearTimeout(timer); done({ code: null, out: e.message }) })
    c.on('close', code => { clearTimeout(timer); done({ code, out }) })
  })
}
const cliText = (out: string) => out.replace(/\u001b\[[0-9;]*m/g, '').trim().slice(0, 300) || 'keine Meldung'

async function changeCode(p: Places, seen: string, edit: (old: unknown) => Raw | undefined): Promise<ConnectResult & { changed: boolean }> {
  if (!p.claudeExe) throw new ConfigError('Claude Code wurde auf diesem Rechner nicht gefunden.')
  const { entry: old } = await codeEntry(p)
  if (entryText(old) !== seen) throw new ConfigError('Der vorhandene Eintrag „boardlab" hat sich inzwischen geändert. Bitte neu ansehen und dann entscheiden.')
  const next = edit(old), backups: string[] = []
  if (canon(next) === canon(old)) return { ok: true, text: '', backups, notes: [], changed: false }
  const adding = (v: unknown) => ['mcp', 'add-json', ENTRY_NAME, JSON.stringify(v), '--scope', 'user']
  // Eine claude.cmd mit unbekanntem Aufbau läuft über cmd.exe, das keine Anführungszeichen annimmt. Vorher prüfen: Sonst wäre
  // der alte Eintrag schon entfernt, wenn der neue scheitert.
  if (next !== undefined) try { launchSpec(p.claudeExe, adding(next), p.env) } catch { throw new ConfigError(`${p.claudeExe} nimmt den Eintrag nicht an (unbekannter Aufbau der Startdatei). Es wurde nichts geändert. Bitte Claude Code neu installieren oder den Eintrag dort von Hand anlegen.`) }
  if (old !== undefined) {
    // Die ganze Datei von Claude Code enthält auch Anmeldedaten – gesichert wird darum nur der Eintrag, den es gleich nicht mehr gibt
    await mkdir(p.dataDir, { recursive: true })
    const text = JSON.stringify({ mcpServers: { [ENTRY_NAME]: old } }, null, 2) + '\n'
    backups.push(await backupTo(join(p.dataDir, 'Claude-Code_Eintrag'), (p.now ?? (() => new Date()))(), to => writeFile(to, text, { mode: 0o600, flag: 'wx' })))
    const r = await runCli(p, ['mcp', 'remove', ENTRY_NAME, '--scope', 'user'])
    if (r.code !== 0) return { ok: false, text: 'Claude Code hat den alten Eintrag nicht entfernt: ' + cliText(r.out), backups, notes: [], changed: false }
  }
  if (next !== undefined) {
    const add = (v: unknown) => runCli(p, adding(v))
    const r = await add({ type: 'stdio', ...next })
    if (r.code !== 0) {
      // zuerst genau wie vorher; ein alter Eintrag ohne Angabe der Art bekommt sie beim zweiten Versuch
      const back = old !== undefined && ((await add(old)).code === 0 || isObj(old) && typeof old.command === 'string' && old.type === undefined && (await add({ type: 'stdio', ...old })).code === 0)
      return { ok: false, text: 'Claude Code hat den Eintrag nicht angenommen: ' + cliText(r.out) + (back ? ' Der alte Eintrag ist wieder da.' : old !== undefined ? ` Der alte Eintrag ist entfernt und ließ sich nicht wiederherstellen; gesichert ist er in ${backups[0]}.` : ''), backups, notes: [], changed: old !== undefined && !back }
    }
  }
  const now = (await codeEntry(p)).entry
  if ((now === undefined) !== (next === undefined)) return { ok: false, text: 'Claude Code hat keinen Fehler gemeldet, der Eintrag ist aber nicht wie erwartet. Bitte den Stand neu ansehen.', backups, notes: [], changed: true }
  return { ok: true, text: '', backups, notes: [], changed: true }
}

/**
 * Eintragen oder ersetzen. seen = der Eintrag, den der Nutzer gerade sieht ('' = keiner) – ein anderer wird nie überschrieben.
 * dirs = Ordner, in die geschrieben werden darf; ohne Angabe bleibt die Freigabe, wie sie ist.
 */
export async function connectClaude(id: ClientId, p: Places, want: ServerEntry, seen: string, dirs?: string[]): Promise<ConnectResult> {
  const edit = (old: unknown): Raw => {
    const e = judgeEntry(old, want) === 'ok' ? old as Raw : mergeEntry(old, want), t = id === 'antigravity' && e.timeoutSeconds === undefined ? { ...e, timeoutSeconds: ANTIGRAVITY_SECONDS } : e
    return dirs ? withDirs(t, dirs, p) : t
  }
  try {
    const problem = entryProblem(want)
    if (problem) throw new ConfigError(problem)
    if (id === 'code') {
      const r = await changeCode(p, seen, edit)
      return r.ok ? { ...r, text: r.changed ? 'BoardLab ist in Claude Code eingetragen.' : 'BoardLab war schon eingetragen, es wurde nichts geändert.', next: 'Beginne in Claude Code ein neues Gespräch; schon offene Gespräche kennen BoardLab noch nicht.' } : r
    }
    const r = await changeFiles(id, p, seen, edit)
    if (r.failed) return r.failed
    return { ok: true, changed: !!r.changed, text: r.changed ? `BoardLab ist ${APP[id].into} eingetragen.` : 'BoardLab war schon eingetragen, es wurde nichts geändert.', next: APP[id].restart, backups: r.backups, notes: r.bom ? ['Eine unsichtbare Kennung am Anfang der Datei (BOM) wurde entfernt, weil viele Programme die Datei damit nicht lesen können.'] : [] }
  } catch (e) { return failure(e) }
}
/** Nur den eigenen Eintrag entfernen */
export async function disconnectClaude(id: ClientId, p: Places, seen: string): Promise<ConnectResult> {
  try {
    if (id === 'code') { const r = await changeCode(p, seen, () => undefined); return r.ok ? { ...r, text: r.changed ? 'BoardLab ist aus Claude Code entfernt.' : 'Es gab keinen Eintrag von BoardLab.' } : r }
    const r = await changeFiles(id, p, seen, () => undefined)
    if (r.failed) return r.failed
    return { ok: true, text: r.changed ? `BoardLab ist ${APP[id].from} entfernt.` : 'Es gab keinen Eintrag von BoardLab.', ...(r.changed ? { next: APP[id].restart } : {}), backups: r.backups, notes: [] }
  } catch (e) { return failure(e) }
}

// ---------------------------------------------------------------- Verbindung prüfen

/** Umgebung, die Claude einem Server mitgibt: eine Grundmenge, nicht alles aus dem eigenen Prozess */
const PASS = ['APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'PATH', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'SYSTEMDRIVE', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERNAME', 'USERPROFILE', 'PROGRAMFILES', 'HOME', 'USER', 'SHELL', 'LANG']
const baseEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([k]) => PASS.includes(k.toUpperCase())))

/** Genau den eingetragenen Befehl starten, anmelden, Werkzeuge zählen, beenden. */
export function testServer(v: unknown, env: NodeJS.ProcessEnv, cwd: string, timeout = 30000): Promise<TestResult> {
  const t0 = Date.now()
  return new Promise(done => {
    const bad = (text: string): TestResult => ({ ok: false, tools: 0, ms: Date.now() - t0, text })
    if (!isObj(v) || typeof v.command !== 'string') { done(bad('Der Eintrag nennt kein Programm, das sich starten lässt.')); return }
    const childEnv = { ...baseEnv(env), ...(isObj(v.env) ? Object.fromEntries(Object.entries(v.env).map(([k, x]) => [k, String(x)])) : {}) }
    const exe = isAbsolute(v.command) ? v.command : onPath(process.platform === 'win32' ? [v.command, v.command + '.exe', v.command + '.cmd'] : [v.command], childEnv)
    if (!exe || !isFile(exe)) { done(bad(`Das Programm ${v.command} wurde nicht gefunden.`)); return }
    let c: ChildProcess, err = '', buf = '', tools = 0, over = false
    try { const l = launchSpec(exe, strings(v.args), childEnv); c = spawn(l.file, l.args, { cwd, env: childEnv, windowsHide: true, shell: false, windowsVerbatimArguments: l.verbatim, stdio: 'pipe' }) } catch (e) { done(bad('Start fehlgeschlagen: ' + (e as Error).message)); return }
    const end = (r: TestResult) => { if (over) return; over = true; clearTimeout(timer)
      // erst melden, wenn der Server wirklich weg ist – sonst hielte er noch Dateien und seinen Ordner fest
      if (c.exitCode === null && c.signalCode === null && c.pid) { const late = setTimeout(() => done(r), 5000); c.once('exit', () => { clearTimeout(late); done(r) }); c.stdin?.end(); killTree(c) } else done(r)
    }
    const why = () => { const t = err.trim().split(/\r?\n/).slice(-4).join(' ').slice(0, 300); return t ? ' Meldung: ' + t : '' }
    const timer = setTimeout(() => end(bad(`Keine Antwort nach ${Math.round(timeout / 1000)} s.${why()}`)), timeout)
    const send = (o: object) => c.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
    c.on('error', e => end(bad('Start fehlgeschlagen: ' + e.message)))
    c.on('exit', code => setTimeout(() => end(bad(`Der Server hat sich gleich wieder beendet (Rückgabe ${code ?? '–'}).${why()}`)), 100))
    c.stdin!.on('error', () => undefined)
    c.stderr!.setEncoding('utf8').on('data', (d: string) => { err = (err + d).slice(-4000) })
    c.stdout!.setEncoding('utf8').on('data', (d: string) => {
      buf += d
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
        if (!line) continue
        let m: { id?: number; error?: { message?: string }; result?: { tools?: unknown[]; nextCursor?: string; serverInfo?: { name?: string } } }
        try { m = JSON.parse(line) } catch { end(bad('Der Server schreibt etwas, das nicht zum Protokoll gehört: ' + line.slice(0, 120))); return }
        if (m.error) { end(bad('Der Server meldet: ' + String(m.error.message).slice(0, 200))); return }
        if (m.id === 1) { send({ method: 'notifications/initialized' }); send({ id: 2, method: 'tools/list', params: {} }) }
        else if (typeof m.id === 'number' && m.id >= 2) {
          tools += m.result?.tools?.length ?? 0
          if (m.result?.nextCursor) { send({ id: m.id + 1, method: 'tools/list', params: { cursor: m.result.nextCursor } }); continue }
          const ms = Date.now() - t0
          end(tools ? { ok: true, tools, ms, text: `${tools} Werkzeuge nach ${(ms / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s` } : bad('Der Server antwortet, bietet aber keine Werkzeuge an.'))
          return
        }
      }
    })
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'boardlab-verbindungstest', version: '1' } } })
  })
}
/** Verbindung eines Programms prüfen: Es zählt, was dort wirklich eingetragen ist, nicht was BoardLab eintragen würde. */
export async function testClaude(id: ClientId, p: Places): Promise<TestResult> {
  const none: TestResult = { ok: false, tools: 0, ms: 0, text: 'BoardLab ist hier noch nicht eingetragen.' }
  try {
    const cwd = resolve(p.home)
    if (id === 'code') { const { entry } = await codeEntry(p); return entry === undefined ? none : await testServer(entry, p.env, cwd) }
    let last = none
    for (const f of await APP[id].files(p)) { const v = entryOf(await load(f)); if (v === undefined) return none; last = await testServer(v, p.env, cwd); if (!last.ok) return last }
    return last
  } catch (e) { return { ...none, text: (e as Error).message } }
}
