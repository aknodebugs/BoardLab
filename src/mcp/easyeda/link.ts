// Leitung zu EasyEDA Pro über den MCP-Server, den EasyEDA selbst mitbringt (easyeda-pro.exe --mcp stdio). BoardLab ist hier der Kunde:
// Wer BoardLab eingerichtet hat (Claude, Antigravity, Cursor …), braucht für EasyEDA keinen zweiten Eintrag und keine Erweiterung.
// Je Werkzeugaufruf eine Leitung; die Sitzungen (Fenster) hält EasyEDA selbst offen.
//   BOARDLAB_EASYEDA   anderes Programm oder Skript (Tests); „aus" = nie verbinden
import { spawn, type ChildProcess } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { isAbsolute, join, normalize } from 'node:path'
import { isFile } from '../../net/programs'

export const HOW = 'EasyEDA Pro gibt es kostenlos auf easyeda.com (Desktop-Programm „EasyEDA Pro"). Eine Version mit MCP-Server ist nötig, geprüft ist 4.1.128.'

/** Wo EasyEDA Pro liegt; '' = nicht gefunden */
export function findEasy(env: NodeJS.ProcessEnv = process.env): string {
  const set = env.BOARDLAB_EASYEDA?.trim()
  if (set !== undefined && set !== '') return set !== 'aus' && isAbsolute(set) && isFile(set) ? set : ''
  if (process.platform !== 'win32') return ''
  const roots = [env.ProgramW6432, env.ProgramFiles, env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'), env['ProgramFiles(x86)']].filter((d): d is string => !!d && isAbsolute(d))
  return [...new Set(roots)].flatMap(r => ['easyeda-pro', 'EasyEDA Pro', 'lceda-pro'].map(n => join(r, n, /lceda/.test(n) ? 'lceda-pro.exe' : 'easyeda-pro.exe'))).find(isFile) ?? ''
}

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
  async session(path: string, hidden = false): Promise<{ id: string; opened: boolean }> {
    const at = (await this.sessions()).find(s => s.path && same(s.path, path)); if (at) return { id: at.sessionId, opened: false }
    return { id: (await this.call<{ sessionId: string }>('open', { path: path.replace(/\\/g, '/'), ...(hidden ? { headless: true } : {}) }, 90_000)).sessionId, opened: true }
  }
  /** Nur die Leitung; EasyEDA und seine Fenster bleiben offen */
  close() { this.gone ||= 'geschlossen'; for (const w of this.wait.values()) clearTimeout(w.t); this.wait.clear(); try { this.p.stdin!.end() } catch { /* schon zu */ } const t = setTimeout(() => this.p.kill(), 2000); t.unref(); this.p.once('exit', () => clearTimeout(t)); this.p.unref() }
}
export async function withEasy<T>(run: (e: Easy) => Promise<T>): Promise<T> { const e = await Easy.connect(); try { return await run(e) } finally { e.close() } }
