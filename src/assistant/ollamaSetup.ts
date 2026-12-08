// Lokale KI mit einem Klick: Ollama finden oder installieren, starten, das empfohlene Modell laden, kurz ausprobieren.
// Der Installer kommt nur von ollama.com und wird vor dem Start auf die Signatur von Ollama geprüft (Windows/macOS).
// Alles läuft im Benutzerkonto, ohne Administratorrechte.
import { execFile, spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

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
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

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

export async function ollamaVersion(f: typeof fetch = fetch): Promise<string | null> {
  try { const r = await f(OLLAMA + '/api/version', { signal: AbortSignal.timeout(1500) }); return r.ok ? String(((await r.json()) as { version?: string }).version ?? '?') : null } catch { return null }
}
export interface OllamaState { installed: boolean; running: boolean; version?: string; models: string[]; canInstall: boolean }
export async function ollamaState(f: typeof fetch = fetch): Promise<OllamaState> {
  const version = await ollamaVersion(f)
  let models: string[] = []
  if (version) try { models = (((await (await f(OLLAMA + '/api/tags')).json()) as { models?: { name: string }[] }).models ?? []).map(m => m.name) } catch { /* leer */ }
  return { installed: !!version || !!ollamaPaths().exe, running: !!version, ...(version ? { version } : {}), models, canInstall: WIN || MAC }
}

/** Ollama im Hintergrund starten (die Tray-App, sonst „ollama serve") und warten, bis es antwortet. */
export async function startOllama(emit: Emit, f: typeof fetch = fetch): Promise<boolean> {
  if (await ollamaVersion(f)) return true
  const p = ollamaPaths()
  emit({ step: 'start', text: 'Ollama wird gestartet …' })
  if (MAC && p.app) spawn('open', ['-a', p.app], { detached: true, stdio: 'ignore' }).unref()
  else if (WIN && p.app) spawn(p.app, [], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  else if (p.exe) spawn(p.exe, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  else return false
  for (let i = 0; i < 60; i++) { await sleep(500); if (await ollamaVersion(f)) return true }
  return false
}

/** Gesamtgröße aus „Content-Range: bytes a-b/gesamt" (Antwort 206) bzw. „Content-Length" (200). */
export function totalSize(status: number, headers: { get(n: string): string | null }, offset: number): number {
  if (status === 206) { const m = /\/(\d+)\s*$/.exec(headers.get('content-range') ?? ''); if (m) return Number(m[1]) }
  const len = Number(headers.get('content-length') ?? 0)
  return len ? len + (status === 206 ? offset : 0) : 0
}

/**
 * Datei mit Fortschritt laden (folgt Weiterleitungen, z. B. zu GitHub). Der Ollama-Installer ist rund 2 GB groß:
 * Bricht die Verbindung ab, wird bis zu fünfmal dort fortgesetzt, wo die Datei aufhört (Range); am Ende muss die Größe stimmen.
 */
export async function download(url: string, file: string, emit: Emit, signal: AbortSignal, f: typeof fetch = fetch, pauseMs = 2000) {
  rmSync(file, { force: true })
  let total = 0
  const have = () => existsSync(file) ? statSync(file).size : 0
  for (let attempt = 1; ; attempt++) {
    const offset = have()
    try {
      const r = await f(url, { signal, redirect: 'follow', ...(offset ? { headers: { Range: `bytes=${offset}-` } } : {}) })
      if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) throw Object.assign(new Error(`Download fehlgeschlagen (${r.status})`), { fatal: true })
      if (!r.ok || !r.body) throw new Error(`Download fehlgeschlagen (${r.status})`)
      // Server ignoriert die Range-Anfrage (200 statt 206): von vorn
      const resume = offset > 0 && r.status === 206
      total = totalSize(r.status, r.headers, resume ? offset : 0) || total
      let got = resume ? offset : 0, last = 0
      const src = Readable.fromWeb(r.body as never)
      src.on('data', (c: Buffer) => {
        got += c.length
        const now = Date.now()
        if (now - last > 250) { last = now; emit({ step: 'download', text: 'Ollama wird heruntergeladen …', ...(total ? { pct: got / total } : {}), detail: `${(got / 1e6).toFixed(0)}${total ? ' / ' + (total / 1e6).toFixed(0) : ''} MB` }) }
      })
      await pipeline(src, createWriteStream(file, { flags: resume ? 'a' : 'w' }), { signal })
      const size = have()
      if (total && size !== total) throw new Error(`Datei unvollständig (${(size / 1e6).toFixed(0)} von ${(total / 1e6).toFixed(0)} MB)`)
      return
    } catch (e) {
      if (signal.aborted) throw e
      const msg = (e as Error).message
      if ((e as { fatal?: boolean }).fatal || attempt >= 6) {
        throw new Error(`Der Download von Ollama ist abgebrochen (${(have() / 1e6).toFixed(0)}${total ? ' von ' + (total / 1e6).toFixed(0) : ''} MB): ${msg}`)
      }
      emit({ step: 'download', text: `Verbindung unterbrochen – Download wird fortgesetzt (Versuch ${attempt + 1} von 6) …`, ...(total ? { pct: have() / total } : {}), detail: msg })
      await sleep(pauseMs * attempt)
    }
  }
}

/** Signatur prüfen: unter Windows Authenticode von „Ollama", unter macOS gültige Apple-Signatur. */
export async function verifySigned(file: string): Promise<{ ok: boolean; who: string; timedOut?: boolean }> {
  if (WIN) {
    const ps = `$s = Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}'; "$($s.Status)|$($s.SignerCertificate.Subject)"`
    // Für die Signatur liest Windows die ganze Datei (~2 GB), der Virenscanner prüft sie zugleich: das kann Minuten dauern
    const res = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 10 * 60_000)
    if (res.timedOut) return { ok: false, who: '', timedOut: true }
    const [status, subject = ''] = res.out.trim().split('|')
    return { ok: status === 'Valid' && /Ollama/i.test(subject), who: subject.replace(/^CN=([^,]+).*$/, '$1') || status }
  }
  if (MAC) {
    const r = await run('codesign', ['--verify', '--deep', '--strict', file])
    const who = (await run('codesign', ['-dv', file])).out.match(/TeamIdentifier=(\S+)/)?.[1] ?? ''
    return { ok: r.code === 0, who }
  }
  return { ok: false, who: '' }
}

/** Ollama herunterladen, prüfen und im Benutzerkonto installieren. */
export async function installOllama(emit: Emit, signal: AbortSignal): Promise<void> {
  const dir = join(tmpdir(), 'boardlab-ollama'); mkdirSync(dir, { recursive: true })
  if (WIN) {
    const file = join(dir, 'OllamaSetup.exe')
    await download('https://ollama.com/download/OllamaSetup.exe', file, emit, signal)
    emit({ step: 'verify', text: 'Signatur wird geprüft …', detail: 'Windows und der Virenscanner lesen dafür die ganze Datei – das kann einige Minuten dauern.' })
    const sig = await verifySigned(file)
    if (sig.timedOut) { rmSync(file, { force: true }); throw new Error('Die Signaturprüfung des Installers hat länger als 10 Minuten gedauert und wurde abgebrochen.') }
    if (!sig.ok) { rmSync(file, { force: true }); throw new Error(`Der Installer ist nicht von Ollama signiert (${sig.who || 'keine Signatur'}) – abgebrochen.`) }
    emit({ step: 'install', text: 'Ollama wird installiert …', detail: 'signiert von ' + sig.who })
    // Inno-Setup ohne Fenster; installiert nach %LOCALAPPDATA%\Programs\Ollama, ohne Administratorrechte
    const r = await run(file, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'], 10 * 60_000)
    rmSync(file, { force: true })
    if (r.code !== 0 && !ollamaPaths().exe) throw new Error('Die Installation von Ollama ist fehlgeschlagen (Code ' + r.code + ').')
    return
  }
  if (MAC) {
    const zip = join(dir, 'Ollama-darwin.zip')
    await download('https://ollama.com/download/Ollama-darwin.zip', zip, emit, signal)
    emit({ step: 'install', text: 'Ollama wird installiert …' })
    const target = join(homedir(), 'Applications'); mkdirSync(target, { recursive: true })
    await run('ditto', ['-xk', zip, target], 120000); rmSync(zip, { force: true })
    const app = join(target, 'Ollama.app')
    emit({ step: 'verify', text: 'Signatur wird geprüft …' })
    const sig = await verifySigned(app)
    if (!sig.ok) { rmSync(app, { recursive: true, force: true }); throw new Error('Ollama.app ist nicht gültig signiert – abgebrochen.') }
    return
  }
  throw new Error('Unter Linux bitte im Terminal installieren: curl -fsSL https://ollama.com/install.sh | sh')
}

/** Fortschritt aus Ollamas /api/pull: mehrere Schichten (digest) mit total/completed → Gesamtanteil. */
export function pullProgress(layers: Map<string, { total: number; done: number }>, line: { status?: string; digest?: string; total?: number; completed?: number }): number | undefined {
  if (line.digest && line.total) layers.set(line.digest, { total: line.total, done: line.completed ?? layers.get(line.digest)?.done ?? 0 })
  const all = [...layers.values()], total = all.reduce((s, l) => s + l.total, 0)
  return total ? all.reduce((s, l) => s + Math.min(l.done, l.total), 0) / total : undefined
}

/** Modell laden (Ollama lädt nur, was fehlt; ein abgebrochener Download wird fortgesetzt). */
export async function pullModel(model: string, emit: Emit, signal: AbortSignal, f: typeof fetch = fetch): Promise<void> {
  const r = await f(OLLAMA + '/api/pull', { method: 'POST', body: JSON.stringify({ model, stream: true }), headers: { 'Content-Type': 'application/json' }, signal })
  if (!r.ok || !r.body) throw new Error(`Ollama lädt das Modell nicht (${r.status}).`)
  const layers = new Map<string, { total: number; done: number }>()
  const rd = r.body.getReader(), dec = new TextDecoder()
  let buf = '', last = 0, t0 = Date.now()
  for (;;) {
    const { done, value } = await rd.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
      if (!l) continue
      const j = JSON.parse(l) as { status?: string; digest?: string; total?: number; completed?: number; error?: string }
      if (j.error) throw new Error(j.error)
      const pct = pullProgress(layers, j)
      const now = Date.now()
      if (now - last > 300 || j.status === 'success') {
        last = now
        const got = [...layers.values()].reduce((s, x) => s + x.done, 0), tot = [...layers.values()].reduce((s, x) => s + x.total, 0)
        const rate = got / Math.max(1, (now - t0) / 1000)
        emit({ step: 'pull', text: `${model} wird geladen …`, ...(pct !== undefined ? { pct } : {}),
          detail: tot ? `${(got / 1e9).toFixed(1).replace('.', ',')} / ${(tot / 1e9).toFixed(1).replace('.', ',')} GB · ${(rate / 1e6).toFixed(0)} MB/s` : (j.status ?? '') })
      }
    }
  }
}

/** Modell einmal laden und die Geschwindigkeit messen (Token je Sekunde). */
export async function testModel(model: string, signal: AbortSignal, f: typeof fetch = fetch): Promise<{ tokensPerSec: number; text: string }> {
  const r = await f(OLLAMA + '/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ model, prompt: 'Antworte mit einem kurzen deutschen Satz: Was ist eine Leiterplatte?', stream: false, keep_alive: '30m', options: { num_predict: 60 }, ...(/qwen3/.test(model) ? { think: false } : {}) }) })
  if (!r.ok) throw new Error(`Probelauf fehlgeschlagen (${r.status}): ${(await r.text()).slice(0, 200)}`)
  const j = await r.json() as { response?: string; eval_count?: number; eval_duration?: number }
  return { tokensPerSec: j.eval_count && j.eval_duration ? Math.round(j.eval_count / (j.eval_duration / 1e9)) : 0, text: (j.response ?? '').trim() }
}

/** Alles in einem: Ollama sicherstellen, Modell laden, ausprobieren. */
export async function setupLocalAi(model: string, emit: Emit, signal: AbortSignal): Promise<{ tokensPerSec: number }> {
  emit({ step: 'check', text: 'Ollama wird gesucht …' })
  if (!(await ollamaVersion())) {
    if (!ollamaPaths().exe) {
      try { await installOllama(emit, signal) } catch (e) {
        if (signal.aborted) throw e
        throw new Error(`${(e as Error).message}\n\n${MANUAL_HINT}`)
      }
    }
    if (!(await startOllama(emit))) throw new Error('Ollama ist installiert, startet aber nicht. Einmal von Hand starten (Startmenü „Ollama") und erneut versuchen.')
  }
  // schon vorhanden: nichts laden – so klappt es auch offline (Ollama würde sonst beim Server nachfragen)
  const have = (await ollamaState()).models.some(m => m === model || m === model + ':latest')
  if (!have) await pullModel(model, emit, signal)
  emit({ step: 'test', text: 'Erster Probelauf (Modell wird in den Grafikspeicher geladen) …' })
  const t = await testModel(model, signal)
  emit({ step: 'done', text: `Fertig – ${model} läuft${t.tokensPerSec ? ` mit ${t.tokensPerSec} Wörtern (Token) je Sekunde` : ''}.`, detail: t.text })
  return t
}
