// Lokale KI mit einem Klick: Ollama finden oder installieren, starten, das empfohlene Modell laden, kurz ausprobieren.
// Der Installer kommt nur von ollama.com und wird vor dem Start auf die Signatur von Ollama geprüft (Windows/macOS).
// Alles läuft im Benutzerkonto, ohne Administratorrechte.
import { execFile, spawn } from 'node:child_process'
import { chmodSync, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { OfflineError, whileOnline } from '../net/offline'
import { psText, systemExe } from '../net/programs'
import { localFetch, localServers } from './local'

export const OLLAMA = 'http://127.0.0.1:11434'
export const OLLAMA_DOWNLOAD = 'https://ollama.com/download'
/** Ausweg, wenn die automatische Installation scheitert: BoardLab erkennt ein von Hand installiertes Ollama selbst. */
export const MANUAL_HINT = `Ausweg: Ollama selbst von ${OLLAMA_DOWNLOAD} installieren (normaler Installer, ohne Administratorrechte) und hier erneut „Einrichten" klicken – BoardLab erkennt es dann und lädt nur noch das Modell.`
const WIN = process.platform === 'win32', MAC = process.platform === 'darwin'

export interface SetupProgress {
  step: 'check' | 'download' | 'verify' | 'install' | 'start' | 'pull' | 'test' | 'done' | 'error'
  text: string
  /** 0…1, wenn bekannt */
  pct?: number
  detail?: string
}
export type Emit = (p: SetupProgress) => void

const run = (cmd: string, args: string[], ms = 15000) => new Promise<{ code: number; out: string; timedOut: boolean }>(resolve => {
  execFile(cmd, args, { timeout: ms, windowsHide: true }, (e, out, err) => resolve({
    code: e ? ((e as { code?: number }).code ?? 1) : 0, out: String(out ?? '') + String(err ?? ''),
    timedOut: !!e && !!(e as { killed?: boolean }).killed
  }))
})
/** Warten; ein Abbruch beendet auch das sofort */
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>(r => {
  const end = () => { clearTimeout(t); signal?.removeEventListener('abort', end); r() }, t = setTimeout(end, ms)
  if (signal?.aborted) end(); else signal?.addEventListener('abort', end)
})
/** Zugriff auf Betriebssystem und Netz – in den Tests nachgebildet */
export interface Sys { platform: string; home: string; tmp: string; run: typeof run; f: typeof fetch }
const SYS: Sys = { platform: process.platform, home: homedir(), tmp: tmpdir(), run, f: fetch }

/** Wo Ollama üblicherweise liegt. */
export function ollamaPaths(): { exe?: string; app?: string } {
  if (WIN) {
    const dir = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'Ollama')
    return { ...(existsSync(join(dir, 'ollama.exe')) ? { exe: join(dir, 'ollama.exe') } : {}), ...(existsSync(join(dir, 'ollama app.exe')) ? { app: join(dir, 'ollama app.exe') } : {}) }
  }
  if (MAC) {
    const app = ['/Applications/Ollama.app', join(homedir(), 'Applications', 'Ollama.app')].find(existsSync)
    const exe = [app && join(app, 'Contents', 'Resources', 'ollama'), '/usr/local/bin/ollama', '/opt/homebrew/bin/ollama'].find(p => p && existsSync(p))
    return { ...(exe ? { exe } : {}), ...(app ? { app } : {}) }
  }
  const exe = ['/usr/local/bin/ollama', '/usr/bin/ollama'].find(existsSync)
  return exe ? { exe } : {}
}

export async function ollamaVersion(f: typeof fetch = fetch, base = OLLAMA): Promise<string | null> {
  try { const r = await localFetch(f, base + '/api/version', { signal: AbortSignal.timeout(1500) }); return r.ok ? String(((await r.json()) as { version?: string }).version ?? '?') : null } catch { return null }
}
/** Laufendes Ollama auf diesem Rechner: der übliche Port, sonst die eigene Adresse aus den Einstellungen (nur, wenn sie auf diesen Rechner zeigt). */
export async function findOllama(custom?: string, f: typeof fetch = fetch): Promise<{ base: string; version: string } | null> {
  const own = localServers(custom).find(s => s.id === 'custom' && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(new URL(s.base).hostname))
  for (const base of [OLLAMA, ...(own ? [own.base] : [])]) { const version = await ollamaVersion(f, base); if (version) return { base, version } }
  return null
}
export interface OllamaState { installed: boolean; running: boolean; version?: string; models: string[]; canInstall: boolean }
export async function ollamaState(custom?: string, f: typeof fetch = fetch): Promise<OllamaState> {
  const at = await findOllama(custom, f)
  let models: string[] = []
  if (at) try { models = (((await (await localFetch(f, at.base + '/api/tags', { signal: AbortSignal.timeout(5000) })).json()) as { models?: { name: string }[] }).models ?? []).map(m => m.name) } catch { /* leer */ }
  return { installed: !!at || !!ollamaPaths().exe, running: !!at, ...(at ? { version: at.version } : {}), models, canInstall: WIN || MAC }
}

/** Ollama im Hintergrund starten (die Tray-App, sonst „ollama serve") und warten, bis es antwortet. Liefert seine Adresse. */
export async function startOllama(emit: Emit, custom?: string, f: typeof fetch = fetch, signal?: AbortSignal): Promise<string | null> {
  const now = await findOllama(custom, f)
  if (now) return now.base
  const p = ollamaPaths(), start = (cmd: string, args: string[] = []) => { spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => undefined).unref() }
  emit({ step: 'start', text: 'Ollama wird gestartet …' })
  if (MAC && p.app) start('/usr/bin/open', ['-a', p.app])
  else if (WIN && p.app) start(p.app)
  else if (p.exe) start(p.exe, ['serve'])
  else return null
  for (let i = 0; i < 60; i++) { await sleep(500, signal); signal?.throwIfAborted(); const at = await findOllama(custom, f); if (at) return at.base }
  return null
}

/** Gesamtgröße aus „Content-Range: bytes a-b/gesamt" (Antwort 206) bzw. „Content-Length" (200). */
export function totalSize(status: number, headers: { get(n: string): string | null }, offset: number): number {
  if (status === 206) { const m = /\/(\d+)\s*$/.exec(headers.get('content-range') ?? ''); if (m) return Number(m[1]) }
  const len = Number(headers.get('content-length') ?? 0)
  return len ? len + (status === 206 ? offset : 0) : 0
}

/** Angefangener Download, neben der Teildatei gemerkt: Fortgesetzt wird nur, solange der Server noch dieselbe Datei hat. */
interface Part { url: string; tag: string; total: number }
/**
 * Datei mit Fortschritt laden (folgt Weiterleitungen, z. B. zu GitHub). Der Ollama-Installer ist rund 2 GB groß: Geladen
 * wird in „<Datei>.part". Bricht die Verbindung ab, geht es bis zu fünfmal dort weiter, wo die Datei aufhört (Range) – auch
 * beim nächsten Aufruf nach „Abbrechen". Erst die vollständige Datei bekommt ihren Namen.
 */
export async function download(url: string, file: string, emit: Emit, signal: AbortSignal, f: typeof fetch = fetch, pauseMs = 2000) {
  const part = file + '.part', memo = part + '.json', mb = (n: number) => (n / 1e6).toFixed(0)
  const have = () => { try { return statSync(part).size } catch { return 0 } }
  let p: Part | null = null
  try { const j = JSON.parse(readFileSync(memo, 'utf8')) as Part; if (j.url === url && j.total > 0) p = j } catch { /* nichts angefangen */ }
  const restart = () => { p = null; rmSync(part, { force: true }); rmSync(memo, { force: true }) }
  rmSync(file, { force: true })
  // Eine Verknüpfung an dieser Stelle führte das Schreiben woanders hin: von vorn
  if (!p || [part, memo].some(x => lstatSync(x, { throwIfNoEntry: false })?.isSymbolicLink())) restart()
  for (let attempt = 1; ; attempt++) {
    const offset = have()
    try {
      if (!p?.total || offset !== p.total) {
        const r = await f(url, { signal, redirect: 'follow', ...(offset ? { headers: { Range: `bytes=${offset}-` } } : {}) })
        const range = r.headers.get('content-range') ?? '', tag = r.headers.get('etag') ?? r.headers.get('last-modified') ?? ''
        const total = totalSize(r.status, r.headers, r.status === 206 ? offset : 0)
        // Teildatei passt nicht (mehr) zur Datei auf dem Server: von vorn
        if (offset && (r.status === 416 || (r.status === 206 && (!range.startsWith(`bytes ${offset}-`) || (p && (tag !== p.tag || (!!p.total && total !== p.total))))))) {
          await r.body?.cancel().catch(() => undefined); restart()
          throw new Error('Die Datei auf dem Server ist eine andere als beim letzten Mal')
        }
        if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) throw Object.assign(new Error(`Download fehlgeschlagen (${r.status})`), { fatal: true })
        if (!r.ok || !r.body) throw new Error(`Download fehlgeschlagen (${r.status})`)
        // Server ignoriert die Range-Anfrage (200 statt 206): von vorn
        const resume = offset > 0 && r.status === 206
        p = { url, tag, total }
        writeFileSync(memo, JSON.stringify(p))
        let got = resume ? offset : 0, last = 0
        const count = async function* (src: AsyncIterable<Buffer>) {
          for await (const c of src) {
            got += c.length
            const now = Date.now()
            if (now - last > 250) { last = now; emit({ step: 'download', text: 'Ollama wird heruntergeladen …', ...(total ? { pct: got / total } : {}), detail: `${mb(got)}${total ? ' / ' + mb(total) : ''} MB` }) }
            yield c
          }
        }
        await pipeline(Readable.fromWeb(r.body as never), count, createWriteStream(part, { flags: resume ? 'a' : 'w' }), { signal })
        if (total && have() !== total) throw new Error(`Datei unvollständig (${mb(have())} von ${mb(total)} MB)`)
      }
      renameSync(part, file); rmSync(memo, { force: true })
      return
    } catch (e) {
      if (signal.aborted) throw e
      const msg = (e as Error).message, total = p?.total ?? 0
      if ((e as { fatal?: boolean }).fatal || attempt >= 6) throw new Error(`Der Download von Ollama ist abgebrochen (${mb(have())}${total ? ' von ' + mb(total) : ''} MB): ${msg}`)
      emit({ step: 'download', text: `Verbindung unterbrochen – Download wird fortgesetzt (Versuch ${attempt + 1} von 6) …`, ...(total ? { pct: have() / total } : {}), detail: msg })
      await sleep(pauseMs * attempt, signal)
      signal.throwIfAborted()
    }
  }
}

/** Feld aus dem Namen eines Zertifikats, z. B. O aus „CN=Ollama Inc., O="Ollama, Inc.", C=CA" (Anführungszeichen beachtet) */
export function subjectField(subject: string, field: string): string {
  for (const m of subject.matchAll(/(?:^|,\s*)([\w.]+)=(?:"((?:[^"]|"")*)"|([^,"]*))/g)) if (m[1] === field) return (m[2]?.replace(/""/g, '"') ?? m[3]).trim()
  return ''
}
/** Firma im Signaturzertifikat des Windows-Installers – der ganze Name, nicht nur „Ollama" irgendwo im Text */
const isOllama = (subject: string) => ['CN', 'O'].every(k => /^Ollama,? Inc\.?$/i.test(subjectField(subject, k)))
/** Apple-Team, das Ollama.app signiert („Developer ID Application: Infra Technologies, Inc") */
export const OLLAMA_TEAM = '3MU9H2V9Y9'

/** Signatur prüfen: Windows Authenticode von Ollama Inc., macOS Developer-ID-Signatur des Ollama-Teams. */
export async function verifySigned(file: string, sys: Sys = SYS): Promise<{ ok: boolean; who: string; timedOut?: boolean }> {
  if (sys.platform === 'win32') {
    const ps = `$s = Get-AuthenticodeSignature -LiteralPath ${psText(file)}; "$($s.Status)|$($s.SignerCertificate.Subject)"`
    // Für die Signatur liest Windows die ganze Datei (~2 GB), der Virenscanner prüft sie zugleich: das kann Minuten dauern
    const res = await sys.run(systemExe('powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', ps], 10 * 60_000)
    if (res.timedOut) return { ok: false, who: '', timedOut: true }
    const m = /^([^|]*)\|([\s\S]*)$/.exec(res.out.trim()), status = m?.[1] ?? '', subject = m?.[2] ?? ''
    return { ok: res.code === 0 && status === 'Valid' && isOllama(subject), who: subjectField(subject, 'CN') || status }
  }
  if (sys.platform === 'darwin') {
    const need = `anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${OLLAMA_TEAM}"`
    const r = await sys.run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R=' + need, file], 120_000)
    const who = (await sys.run('/usr/bin/codesign', ['-dv', file])).out.match(/TeamIdentifier=(\S+)/)?.[1] ?? ''
    return { ok: r.code === 0 && who === OLLAMA_TEAM, who }
  }
  return { ok: false, who: '' }
}

/**
 * Ollama herunterladen, prüfen und im Benutzerkonto installieren. Der Download liegt in einem festen Ordner (damit er
 * fortgesetzt werden kann); geprüft, entpackt und gestartet wird in einem frischen, zufällig benannten.
 */
export async function installOllama(emit: Emit, signal: AbortSignal, sys: Sys = SYS): Promise<void> {
  const win = sys.platform === 'win32'
  if (!win && sys.platform !== 'darwin') throw new Error('Unter Linux bitte im Terminal installieren: curl -fsSL https://ollama.com/install.sh | sh')
  const name = win ? 'OllamaSetup.exe' : 'Ollama-darwin.zip', cache = join(sys.tmp, 'boardlab-ollama')
  // Der Name ist vorhersehbar: Liegt dort eine Verknüpfung, führte der Download in einen fremden Ordner. Entfernt wird nur sie, nicht ihr Ziel
  if (lstatSync(cache, { throwIfNoEntry: false })?.isDirectory() === false) rmSync(cache, { force: true })
  mkdirSync(cache, { recursive: true, mode: 0o700 })
  // Unter macOS kann der Temp-Ordner allen gehören: Einen Ordner eines anderen Benutzers nicht benutzen, den eigenen für andere schließen
  const me = win ? undefined : process.getuid?.()
  if (me !== undefined) { if (lstatSync(cache).uid !== me) throw new Error(`Der Ordner ${cache} gehört einem anderen Benutzer. Bitte löschen und noch einmal versuchen.`); chmodSync(cache, 0o700) }
  await download('https://ollama.com/download/' + name, join(cache, name), emit, signal, sys.f)
  const dir = mkdtempSync(join(sys.tmp, 'boardlab-ollama-')), file = join(dir, name)
  try {
    renameSync(join(cache, name), file)
    if (win) {
      emit({ step: 'verify', text: 'Signatur wird geprüft …', detail: 'Windows und der Virenscanner lesen dafür die ganze Datei – das kann einige Minuten dauern.' })
      const sig = await verifySigned(file, sys)
      if (sig.timedOut) throw new Error('Die Signaturprüfung des Installers hat länger als 10 Minuten gedauert und wurde abgebrochen.')
      if (!sig.ok) throw new Error(`Der Installer ist nicht von Ollama signiert (${sig.who || 'keine Signatur'}) – abgebrochen.`)
      signal.throwIfAborted()
      emit({ step: 'install', text: 'Ollama wird installiert …', detail: 'signiert von ' + sig.who })
      // Inno-Setup ohne Fenster; installiert nach %LOCALAPPDATA%\Programs\Ollama, ohne Administratorrechte
      const r = await sys.run(file, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'], 10 * 60_000)
      if (r.code !== 0 && !ollamaPaths().exe) throw new Error('Die Installation von Ollama ist fehlgeschlagen (Code ' + r.code + ').')
      return
    }
    // macOS: erst hier entpacken und prüfen, dann nach ~/Applications
    const app = join(dir, 'Ollama.app'), target = join(sys.home, 'Applications'), fresh = join(target, `.Ollama-${process.pid}.app`)
    emit({ step: 'verify', text: 'Signatur wird geprüft …' })
    const x = await sys.run('/usr/bin/ditto', ['-xk', file, dir], 120_000)
    if (x.code !== 0 || !existsSync(app) || !lstatSync(app).isDirectory()) throw new Error('Das Archiv von Ollama ließ sich nicht entpacken.')
    const sig = await verifySigned(app, sys)
    if (!sig.ok) throw new Error(`Ollama.app ist nicht von Ollama signiert (${sig.who || 'keine gültige Signatur'}) – abgebrochen.`)
    signal.throwIfAborted()
    emit({ step: 'install', text: 'Ollama wird installiert …' })
    mkdirSync(target, { recursive: true })
    try {
      if ((await sys.run('/usr/bin/ditto', [app, fresh], 120_000)).code !== 0) throw new Error('Ollama ließ sich nicht nach „Programme" kopieren.')
      rmSync(join(target, 'Ollama.app'), { recursive: true, force: true }); renameSync(fresh, join(target, 'Ollama.app'))
    } finally { rmSync(fresh, { recursive: true, force: true }) }
  } finally { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 }) } catch { /* noch gesperrt (Virenscanner): Windows räumt den Temp-Ordner auf */ } }
}

/** Fortschritt aus Ollamas /api/pull: mehrere Schichten (digest) mit total/completed → Gesamtanteil. */
export function pullProgress(layers: Map<string, { total: number; done: number }>, line: { status?: string; digest?: string; total?: number; completed?: number }): number | undefined {
  if (line.digest && line.total) layers.set(line.digest, { total: line.total, done: line.completed ?? layers.get(line.digest)?.done ?? 0 })
  const all = [...layers.values()], total = all.reduce((s, l) => s + l.total, 0)
  return total ? all.reduce((s, l) => s + Math.min(l.done, l.total), 0) / total : undefined
}

/** Modell laden (Ollama lädt nur, was fehlt; ein abgebrochener Download wird fortgesetzt). */
export async function pullModel(model: string, emit: Emit, signal: AbortSignal, base = OLLAMA, f: typeof fetch = fetch): Promise<void> {
  const r = await localFetch(f, base + '/api/pull', { method: 'POST', body: JSON.stringify({ model, stream: true }), headers: { 'Content-Type': 'application/json' }, signal })
  if (!r.ok || !r.body) throw new Error(`Ollama lädt das Modell nicht (${r.status}).`)
  const layers = new Map<string, { total: number; done: number }>()
  const rd = r.body.getReader(), dec = new TextDecoder(), t0 = Date.now()
  let buf = '', last = 0, complete = false
  const line = (l: string) => {
    let j: { status?: string; digest?: string; total?: number; completed?: number; error?: string }
    try { j = JSON.parse(l) } catch { return }   // leere Zeile oder Meldung eines Zwischenservers
    if (!j || typeof j !== 'object') return
    if (j.error) throw new Error(j.error)
    if (j.status === 'success') complete = true
    const pct = pullProgress(layers, j)
    const now = Date.now()
    if (now - last <= 300 && !complete) return
    last = now
    const got = [...layers.values()].reduce((s, x) => s + x.done, 0), tot = [...layers.values()].reduce((s, x) => s + x.total, 0)
    const rate = got / Math.max(1, (now - t0) / 1000)
    emit({ step: 'pull', text: `${model} wird geladen …`, ...(pct !== undefined ? { pct } : {}),
      detail: tot ? `${(got / 1e9).toFixed(1).replace('.', ',')} / ${(tot / 1e9).toFixed(1).replace('.', ',')} GB · ${(rate / 1e6).toFixed(0)} MB/s` : (j.status ?? '') })
  }
  for (;;) {
    const { done, value } = await rd.read()
    buf += done ? dec.decode() : dec.decode(value, { stream: true })
    const rows = buf.split('\n')
    buf = done ? '' : rows.pop()!
    rows.forEach(line)
    if (done) break
  }
  if (!complete) throw new Error('Ollama hat das Laden des Modells nicht abgeschlossen. Noch einmal versuchen – es geht dort weiter, wo es aufgehört hat.')
}

/** Modell einmal laden und die Geschwindigkeit messen (Token je Sekunde). */
export async function testModel(model: string, signal: AbortSignal, base = OLLAMA, f: typeof fetch = fetch): Promise<{ tokensPerSec: number; text: string }> {
  const r = await localFetch(f, base + '/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ model, prompt: 'Antworte mit einem kurzen deutschen Satz: Was ist eine Leiterplatte?', stream: false, keep_alive: '30m', options: { num_predict: 60 }, ...(/qwen3/.test(model) ? { think: false } : {}) }) })
  if (!r.ok) throw new Error(`Probelauf fehlgeschlagen (${r.status}): ${(await r.text()).slice(0, 200)}`)
  const j = await r.json() as { response?: string; eval_count?: number; eval_duration?: number }
  return { tokensPerSec: j.eval_count && j.eval_duration ? Math.round(j.eval_count / (j.eval_duration / 1e9)) : 0, text: (j.response ?? '').trim() }
}

/** Alles in einem: Ollama sicherstellen, Modell laden, ausprobieren. custom = eigene Adresse aus den Einstellungen */
export async function setupLocalAi(model: string, emit: Emit, signal: AbortSignal, custom?: string, /** wirft, wenn nichts geladen werden darf */ mayLoad: () => void = () => undefined): Promise<{ tokensPerSec: number }> {
  emit({ step: 'check', text: 'Ollama wird gesucht …' })
  let base = (await findOllama(custom))?.base ?? null
  if (!base) {
    if (!ollamaPaths().exe) {
      mayLoad()
      try { await whileOnline(signal, s => installOllama(emit, s), mayLoad) } catch (e) {
        if (signal.aborted || e instanceof OfflineError) throw e
        throw new Error(`${(e as Error).message}\n\n${MANUAL_HINT}`)
      }
    }
    signal.throwIfAborted()
    base = await startOllama(emit, custom, undefined, signal)
    if (!base) throw new Error('Ollama ist installiert, startet aber nicht. Einmal von Hand starten (Startmenü „Ollama") und erneut versuchen.')
  }
  // schon vorhanden: nichts laden – so klappt es auch offline (Ollama würde sonst beim Server nachfragen)
  const have = (await ollamaState(custom)).models.some(m => m === model || m === model + ':latest')
  if (!have) await whileOnline(signal, s => pullModel(model, emit, s, base), mayLoad)
  emit({ step: 'test', text: 'Erster Probelauf (Modell wird in den Grafikspeicher geladen) …' })
  const t = await testModel(model, signal, base)
  emit({ step: 'done', text: `Fertig – ${model} läuft${t.tokensPerSec ? ` mit ${t.tokensPerSec} Wörtern (Token) je Sekunde` : ''}.`, detail: t.text })
  return t
}
