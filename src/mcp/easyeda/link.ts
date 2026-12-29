// Leitung zu EasyEDA Pro über den MCP-Server, den EasyEDA selbst mitbringt (easyeda-pro.exe --mcp stdio). BoardLab ist hier der Kunde:
// Wer BoardLab eingerichtet hat (Claude, Antigravity, Cursor …), braucht für EasyEDA keinen zweiten Eintrag und keine Erweiterung.
// Je Werkzeugaufruf eine Leitung; die Sitzungen (Fenster) hält EasyEDA selbst offen.
//   BOARDLAB_EASYEDA   anderes Programm oder Skript (Tests); „aus" = nie verbinden
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { isAbsolute, join, normalize } from 'node:path'
import { isFile, systemExe } from '../../net/programs'

export const HOW = 'EasyEDA Pro gibt es kostenlos auf easyeda.com (Desktop-Programm „EasyEDA Pro"). Nötig ist eine Version mit MCP-Server, also 4.1.128 oder neuer (mit 4.1.128 geprüft). Liegt es an einem ungewöhnlichen Ort: den vollen Pfad von easyeda-pro.exe in der Umgebungsvariablen BOARDLAB_EASYEDA angeben.'

const DIRS = ['easyeda-pro', 'EasyEDA Pro', 'EasyEDA-Pro', 'EasyEDAPro', 'EasyEDA', 'lceda-pro', 'LCEDA Pro'], EXES = ['easyeda-pro.exe', 'EasyEDA Pro.exe', 'lceda-pro.exe']
const inDir = (dir: string) => EXES.map(e => join(dir, e)).find(isFile)
/** Ordner aus den Einträgen der installierten Programme (Ausgabe von „reg query … /s"): So steht der Ort da, den der Nutzer beim Einrichten gewählt hat */
export function installedDirs(text: string): string[] {
  return text.split(/\r?\n(?=HKEY_)/).flatMap(block => {
    const val = (name: string) => new RegExp(`^\\s+${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.+?)\\s*$`, 'mi').exec(block)?.[1] ?? ''
    if (!/easyeda|lceda/i.test(`${val('DisplayName')} ${val('Publisher')}`)) return []
    // DisplayIcon und UninstallString nennen eine Datei im Programmordner, auch in Anführungszeichen und mit Zusätzen dahinter
    const files = ['DisplayIcon', 'UninstallString'].map(n => /^"?([a-z]:\\[^"]*?)\\[^\\"]+\.exe/i.exec(val(n))?.[1] ?? '')
    return [val('InstallLocation').replace(/^"|"$/g, ''), val('Inno Setup: App Path'), ...files].filter(d => /^[a-z]:\\/i.test(d))
  })
}
/** Schlüssel, in denen eine Suche („reg query … /f") etwas gefunden hat */
export const hitKeys = (text: string): string[] => [...new Set(text.split(/\r?\n/).filter(l => l.startsWith('HKEY_')).map(l => l.trim()))].slice(0, 12)
/** Laufwerke dieses Rechners (Ausgabe von „reg query HKLM\\SYSTEM\\MountedDevices"); Netzlaufwerke fehlen dort mit Absicht: Ein getrenntes hielte die Suche lange auf */
export const localDrives = (text: string): string[] => [...new Set([...text.matchAll(/\\DosDevices\\([A-Z]):/gi)].map(m => m[1].toUpperCase() + ':\\'))].sort()
/** reg.exe schreibt im Zeichensatz der Konsole (850 oder 437, beide mit denselben Umlauten), nicht in UTF-8: „D:\Müller\EDA" wäre sonst nicht zu finden */
export const regText = (b: Buffer): string => { const u = b.toString('utf8'); return u.includes('\ufffd') ? b.toString('latin1').replace(/[\x80-\xff]/g, c => ({ '\x84': 'ä', '\x94': 'ö', '\x81': 'ü', '\x8e': 'Ä', '\x99': 'Ö', '\x9a': 'Ü', '\xe1': 'ß', '\x82': 'é' } as Record<string, string>)[c] ?? c) : u }
const reg = (...args: string[]): string => { try { return regText(execFileSync(systemExe('reg.exe'), ['query', ...args], { timeout: 4000, windowsHide: true, maxBuffer: 32e6, stdio: ['ignore', 'pipe', 'ignore'] })) } catch { return '' } }
/** Nur wenn die üblichen Ordner nichts ergeben: die Registrierung fragen und die anderen Laufwerke ansehen (zusammen etwa eine halbe Sekunde) */
function searchEasy(): string {
  const key = 'Microsoft\\Windows\\CurrentVersion\\Uninstall'
  // Erst nach dem Namen suchen, dann nur die Treffer lesen: Alle Einträge auszugeben dauert mit vielen Programmen mehrere Sekunden
  for (const k of ['HKLM\\SOFTWARE\\WOW6432Node\\', 'HKLM\\SOFTWARE\\', 'HKCU\\SOFTWARE\\']) for (const word of ['easyeda', 'lceda']) for (const hit of hitKeys(reg(k + key, '/s', '/d', '/f', word))) for (const d of installedDirs(reg(hit))) { const f = inDir(d); if (f) return f }
  for (const d of localDrives(reg('HKLM\\SYSTEM\\MountedDevices'))) for (const root of ['', 'Program Files', 'Program Files (x86)', 'Programme']) for (const n of DIRS) { const f = inDir(join(d, root, n)); if (f) return f }
  return ''
}
let last = { at: -Infinity, exe: '' }

/** Wo EasyEDA Pro liegt; '' = nicht gefunden. search: Suche außerhalb der üblichen Ordner (Tests) */
export function findEasy(env: NodeJS.ProcessEnv = process.env, search?: () => string): string {
  const set = env.BOARDLAB_EASYEDA?.trim()
  if (set !== undefined && set !== '') return set !== 'aus' && isAbsolute(set) && isFile(set) ? set : ''
  if (process.platform !== 'win32') return ''
  const roots = [env.ProgramW6432, env.ProgramFiles, env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'), env['ProgramFiles(x86)']].filter((d): d is string => !!d && isAbsolute(d))
  for (const r of new Set(roots)) for (const n of DIRS) { const f = inDir(join(r, n)); if (f) return f }
  if (search) return search()
  // kurz merken: Beim Start wird mehrmals gefragt; nach einer Minute zählt eine Installation von eben
  if (Date.now() - last.at > 60_000 || last.exe && !isFile(last.exe)) last = { at: Date.now(), exe: searchEasy() }
  return last.exe
}

/** Holt das Fenster mit diesem Titel nach vorn, auch wenn es minimiert ist. Der Titel kommt über die Umgebung, nie in den Befehl */
const FRONT = [
  `Add-Type -Namespace B -Name W -MemberDefinition 'public delegate bool P(System.IntPtr h, System.IntPtr l); [DllImport("user32.dll")] public static extern bool EnumWindows(P p, System.IntPtr l); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder b, int n); [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h); [DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int n); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);'`,
  `$script:hit = [System.IntPtr]::Zero`,
  `[void][B.W]::EnumWindows({ param($h, $l) $b = New-Object System.Text.StringBuilder 1000; [void][B.W]::GetWindowText($h, $b, 1000); if ([B.W]::IsWindowVisible($h) -and $b.ToString() -eq $env:BOARDLAB_TITLE) { $script:hit = $h; $false } else { $true } }, [System.IntPtr]::Zero)`,
  `if ($script:hit -ne [System.IntPtr]::Zero) { if ([B.W]::IsIconic($script:hit)) { [void][B.W]::ShowWindow($script:hit, 9) }; [void][B.W]::SetForegroundWindow($script:hit); 'gefunden' }`
].join('; ')
export interface EasySession { sessionId: string; status: string; headless: boolean; origin: string; path: string | null; title: string | null }
type Msg = { id?: number; result?: { content?: { type: string; text?: string }[]; isError?: boolean }; error?: { message?: string } }
/** EasyEDA hat geantwortet, aber abgelehnt */
export class EasyError extends Error { constructor(message: string, readonly code = '') { super(message); this.name = 'EasyError' } }

/** wahrer Ort: Über eine Verknüpfung geöffnet ist es dasselbe Projekt */
const real = (p: string) => { try { return realpathSync.native(p).toLowerCase() } catch { return normalize(p).toLowerCase() } }
const same = (a: string, b: string) => normalize(a).toLowerCase() === normalize(b).toLowerCase() || real(a) === real(b)
/** Größte Antwort in Zeichen: Der Stand einer großen Platine hat wenige MB, alles darüber ist ein Fehler und liefe sonst im Speicher voll */
export const ANSWER_MAX = 64e6
const mb = (n: number) => `${Math.round(n / 1e6)} MB`
export class Easy {
  private parts: string[] = []; private size = 0; private err = ''; private n = 0; private gone = ''
  private readonly wait = new Map<number, { res: (m: Msg) => void; rej: (e: Error) => void; t: NodeJS.Timeout }>()
  private constructor(private readonly p: ChildProcess, max: number) {
    p.stdout!.setEncoding('utf8').on('data', (d: string) => {
      if (this.gone) return
      // Stücke sammeln statt aneinanderhängen: Eine große Antwort kommt in tausenden Teilen
      for (let i; (i = d.indexOf('\n')) >= 0; d = d.slice(i + 1)) {
        const l = [...this.parts, d.slice(0, i)].join('').trim(); this.parts = []; this.size = 0
        let m: Msg; try { m = JSON.parse(l) as Msg } catch { continue }
        const w = m.id === undefined ? undefined : this.wait.get(m.id)
        if (w) { this.wait.delete(m.id!); clearTimeout(w.t); w.res(m) }
      }
      if (d) { this.parts.push(d); this.size += d.length }
      if (this.size > max) { this.parts = []; end(`Die Antwort von EasyEDA Pro ist unerwartet groß (über ${mb(max)}).`); this.p.kill() }
    })
    // Was EasyEDA auf der Fehlerleitung sagt, erklärt oft den Abbruch: nur das Ende aufheben
    p.stderr?.setEncoding('utf8').on('data', (d: string) => { this.err = (this.err + d).slice(-2000) })
    const end = (why: string) => { this.gone ||= why; for (const w of this.wait.values()) { clearTimeout(w.t); w.rej(new Error(why)) } this.wait.clear() }
    p.on('error', e => end(`EasyEDA Pro ließ sich nicht starten (${e.message}).`))
    // 'exit' statt 'close': Ein von EasyEDA gestartetes Fenster kann die Leitungen offen halten. Kurz warten, bis der letzte Text da ist
    p.on('exit', code => setTimeout(() => { const said = this.err.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ').slice(0, 300); end(`EasyEDA Pro hat die Verbindung beendet${code ? ` (Code ${code})` : ''}.${said ? ` Es meldet: ${said}` : ''}`); p.stderr?.destroy() }, 60))
    p.stdin!.on('error', e => { this.err ||= e.message })
  }
  static async connect(env: NodeJS.ProcessEnv = process.env, max = ANSWER_MAX): Promise<Easy> {
    const exe = findEasy(env)
    if (!exe) throw new Error(`EasyEDA Pro wurde auf diesem Rechner nicht gefunden. ${HOW}`)
    // Der Server läuft oft selbst aus BoardLab.exe als reinem Node; erbt EasyEDA diesen Schalter, startet es nicht als Programm
    const { ELECTRON_RUN_AS_NODE: _, NODE_OPTIONS: __, ...rest } = env, script = /\.[cm]?js$/i.test(exe)
    const p = spawn(script ? process.execPath : exe, [...(script ? [exe] : []), '--mcp', 'stdio'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: script ? env : rest })
    const e = new Easy(p, max)
    try {
      await e.send('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'boardlab', version: '1' } }, 25_000)
      p.stdin!.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    } catch (x) { e.close(); throw new Error(`${(x as Error).message} Vielleicht ist diese Version zu alt. ${HOW}`) }
    return e
  }
  private send(method: string, params: object, ms: number): Promise<Msg> {
    if (this.gone) return Promise.reject(new Error(this.gone))
    return new Promise((res, rej) => {
      const id = ++this.n, t = setTimeout(() => { this.wait.delete(id); rej(new Error(`EasyEDA Pro antwortet seit ${Math.round(ms / 1000)} s nicht.`)) }, ms)
      this.wait.set(id, { res, rej, t }); this.p.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }
  async call<T>(path: string, input: object = {}, ms = 60_000): Promise<T> {
    const m = await this.send('tools/call', { name: 'easyeda-pro.call', arguments: { path, input } }, ms)
    const text = m.result?.content?.map(c => c.text ?? '').join('') ?? ''
    let r: { ok?: boolean; data?: T; error?: { code?: string; message?: string } | string } | undefined; try { r = JSON.parse(text) as typeof r } catch { /* kein JSON: Fehlertext */ }
    if (!r?.ok) { const e = r?.error; throw new EasyError((typeof e === 'string' ? e : e?.message ?? m.error?.message ?? (text || 'EasyEDA hat ohne Begründung abgelehnt.')).slice(0, 800), typeof e === 'object' ? e?.code : '') }
    return r.data as T
  }
  /** Code im Editor ausführen; er liest seine Angaben aus __CLI__.args */
  invoke<T>(session: string, code: string, args: object = {}, ms = 60_000): Promise<T> { return this.call<T>('invoke', { session, code, args, timeout: ms }, ms + 5000) }
  async sessions(): Promise<EasySession[]> { return (await this.call<EasySession[]>('session.list')).filter(s => s.status === 'alive') }
  /** Offenes Fenster dieses Projekts weiterbenutzen, sonst öffnen: Zwei Fenster auf derselben Datei überschrieben sich gegenseitig */
  /** seen: Es muss ein sichtbares Fenster sein; ist das Projekt nur unsichtbar offen, geht eines auf */
  async session(path: string, hidden = false, seen = false): Promise<{ id: string; opened: boolean }> {
    const all = (await this.sessions()).filter(s => s.path && same(s.path, path)), at = all.find(s => !s.headless) ?? (seen ? undefined : all[0]); if (at) return { id: at.sessionId, opened: false }
    return { id: (await this.call<{ sessionId: string }>('open', { path: path.replace(/\\/g, '/'), ...(hidden ? { headless: true } : {}) }, 90_000)).sessionId, opened: true }
  }
  /**
   * Sichtbares Fenster zum Zeigen. Ist das Projekt nur unsichtbar offen, gäbe es danach zwei Stände: Die eigene Sitzung (own) geht vorher zu, solange
   * sie nicht arbeitet (busy). Eine fremde bleibt, wie sie ist: Darin kann ein anderes Programm des Nutzers arbeiten
   */
  async visible(path: string, { own, busy }: { own: readonly string[]; busy: boolean }): Promise<{ id: string; opened: boolean; closed?: boolean }> {
    const all = (await this.sessions()).filter(s => s.path && same(s.path, path)); let closed = false
    if (all.length && all.every(s => s.headless)) {
      if (busy) throw new Error('Die KI arbeitet an diesem Projekt gerade unsichtbar in EasyEDA. Ein zweites Fenster würde das stören. Zeigen geht, sobald sie fertig ist. Ist sie es längst, lass sie das Verlegen abschließen oder abbrechen.')
      if (all.length === 1 && own.includes(all[0].sessionId)) { await this.call('session.close', { session: all[0].sessionId, destroy: true }); closed = true }
    }
    return { ...await this.session(path, false, true), ...(closed ? { closed } : {}) }
  }
  /**
   * Fenster dieses Projekts nach vorn holen. EasyEDA selbst kennt nur „das Fenster", bei mehreren ist es das zuletzt benutzte; dann hilft der
   * Titel, in dem der Pfad des Projekts steht. Darf scheitern: Windows lässt es nicht immer zu, dann blinkt es in der Leiste
   */
  async front(session: string): Promise<void> {
    const open = (await this.sessions().catch((): EasySession[] => [])).filter(s => !s.headless), title = open.find(s => s.sessionId === session)?.title
    if (open.length < 2 || !title || process.platform !== 'win32') { await this.call('activate', {}, 8000).catch(() => undefined); return }
    const done = await new Promise<boolean>(res => execFile(systemExe('WindowsPowerShell\\v1.0\\powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', FRONT], { timeout: 8000, windowsHide: true, env: { ...process.env, BOARDLAB_TITLE: title } }, (e, out) => res(!e && /gefunden/.test(out))))
    if (!done) await this.call('activate', {}, 8000).catch(() => undefined)
  }
  /** Nur die Leitung; EasyEDA und seine Fenster bleiben offen */
  close() { this.gone ||= 'geschlossen'; for (const w of this.wait.values()) clearTimeout(w.t); this.wait.clear(); try { this.p.stdin!.end() } catch { /* schon zu */ } const t = setTimeout(() => this.p.kill(), 2000); t.unref(); this.p.once('exit', () => clearTimeout(t)); this.p.unref() }
}
/**
 * Was der KI-Teil je Platine gemerkt hat: selbst geöffnete unsichtbare Sitzungen und ob darin gerade etwas läuft. Ein Verlegen gilt bis zum
 * Feinschliff als offen, denn das Ergebnis des Autorouters steht bis dahin nur in der Sitzung; nach einer halben Stunde ohne Aufruf ist es liegen geblieben
 */
export function workOf(memos: readonly ({ hidden?: string; using?: number; job?: { at?: number; seen?: number; after?: number } } | null)[], now = Date.now()): { own: string[]; busy: boolean } {
  return { own: memos.flatMap(m => m?.hidden ? [m.hidden] : []), busy: memos.some(m => !!m && (now - (m.using ?? 0) < 300_000 || !!m.job && m.job.after === undefined && now - (m.job.seen ?? m.job.at ?? 0) < 1_800_000)) }
}
export async function withEasy<T>(run: (e: Easy) => Promise<T>): Promise<T> { const e = await Easy.connect(); try { return await run(e) } finally { e.close() } }
