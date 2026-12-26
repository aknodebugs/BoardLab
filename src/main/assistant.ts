// Assistent in der App: verbindet das Chatfenster mit Claude Code (Abo des Nutzers, kein API-Schlüssel)
// und Claude Code über die Live-Brücke mit dem offenen Projekt.
import { app, ipcMain, shell, type BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { isInside } from '../net/incoming'
import { authStatus, findClaude, openLogin, runChat, type ChatEvent } from '../assistant/claude'
import { ASSISTANT_PROMPT, LOCAL_PROMPT, liveToolRunner, mcpConfigFor, type LiveBridge } from '../assistant/live'
import { startLiveWorker, type LiveHost } from './liveHost'
import { ChatTurns } from './chatTurns'
import { findServer, localFetch, parseChoice, probeLocal, runLocalChat, type Message } from '../assistant/local'
import { detectHardware, hardwareLine, recommend } from '../assistant/hardware'
import { ollamaState, setupLocalAi } from '../assistant/ollamaSetup'
import { applyTuning, tune, type Tuning, type TuneProgress } from '../assistant/tune'
import { DECISION_FORMAT, isDecision } from '../assistant/knowledge'
import { setupKnowledge } from './knowledge'
import { projectChanged, projectOfLive, replacesProject, runEntwurf, type AskMore, type ChooseSpec, type EntwurfProgress } from '../assistant/entwurf'
import type { Board } from '../core/model'
type EntwurfAskState = { id: string; question: string; options: string[]; choose?: ChooseSpec } & AskMore
import { claudeJsonPrompt, claudeUnderstandPrompt, localAssess, localJson, localUnderstand, parseJsonLoose } from '../assistant/entwurfModel'

export function setupAssistant(getWin: () => BrowserWindow | null, readSettings: () => Record<string, unknown>) {
  // Live-Brücke: läuft in einem Arbeits-Thread (liveHost.ts), damit lange Rechnungen der Werkzeuge (Verlegen, Platzieren,
  // Bewerten …) den Hauptprozess nicht blockieren – sonst zeigt Windows „Keine Rückmeldung" und „Abbrechen" kommt nicht an.
  // Der Arbeits-Thread übernimmt die Umgebung: „Dokumente" kann in Windows an einem anderen Ort liegen als üblich (mcp/files.ts, appOutDirs)
  process.env.BOARDLAB_OUT_DIRS = [app.getPath('documents'), process.env.BOARDLAB_OUT_DIRS].filter(Boolean).join(';')
  let live: LiveHost | null = null
  let liveStarting: Promise<LiveHost> | null = null
  const liveServer = (): Promise<LiveHost> => {
    if (live) return Promise.resolve(live)
    return liveStarting ??= startLiveWorker(bridge).then(h => {
      live = h
      // endet der Thread (Abbruch, Absturz), startet der nächste Auftrag einen frischen
      void h.exited.then(() => { if (live === h) live = null })
      return h
    }).finally(() => { liveStarting = null })
  }
  /**
   * Nach „Abbrechen"/„Anhalten": Rechnet der Arbeits-Thread noch an einem Werkzeug, wird er beendet – die Rechnung wäre
   * sonst erst nach Sekunden bis Minuten fertig und hielte alles Folgende auf. Der Stand in der Oberfläche bleibt, wie er
   * vor dem abgebrochenen Werkzeug war; gemerkte Zwischenstände (snapshot) der Sitzung gehen dabei verloren. Nicht,
   * solange noch jemand anderes die Brücke benutzt (keep). sure = der Aufrufer weiß, dass gerade ein Werkzeug läuft:
   * dann ohne Nachfragen beim Thread sofort beenden (ein gleich danach gestarteter Auftrag bekommt einen frischen Thread
   * und muss nicht hinter der alten Rechnung warten).
   */
  const haltWork = async (keep: () => boolean, sure = false) => {
    const h = live
    if (!h || !h.threaded || keep()) return
    if (sure || (await h.busy() && live === h && !keep())) { if (live === h) live = null; await h.close().catch(() => undefined) }
  }
  const chat = new ChatTurns()
  let seq = 0
  const waiting = new Map<number, (v: unknown) => void>()
  const dir = join(app.getPath('userData'), 'assistant')

  // Anfrage an die Oberfläche (dort liegt das offene Projekt) und ihre Antwort
  ipcMain.on('live:res', (_e, id: number, payload: unknown) => { const w = waiting.get(id); waiting.delete(id); w?.(payload) })
  const ask = <T>(req: Record<string, unknown>) => new Promise<T>((resolve, reject) => {
    const win = getWin()
    if (!win || win.isDestroyed()) { reject(new Error('Das BoardLab-Fenster ist geschlossen.')); return }
    const id = ++seq
    const t = setTimeout(() => { waiting.delete(id); reject(new Error('Die Oberfläche antwortet nicht.')) }, 30000)
    waiting.set(id, v => { clearTimeout(t); resolve(v as T) })
    win.webContents.send('live:req', { id, ...req })
  })
  // Rückfragen des Assistenten: erscheinen im Chat mit Antwortknöpfen; ohne Antwort nach 20 Minuten weiter
  const asks = new Map<string, (a: string) => void>()
  let askSeq = 0
  const answerAll = (text: string) => { for (const r of asks.values()) r(text); asks.clear() }
  const localUrl = () => { const u = readSettings().localModelUrl; return typeof u === 'string' ? u : undefined }
  const knowledge = setupKnowledge(getWin, localUrl)
  /** Kennung des zuletzt sichtbaren Projekts (Dokumentkennung der Oberfläche) – gilt, wenn es gerade verdeckt ist */
  let lastProject: string | undefined
  type LiveGet = { version: number; board?: Board | null; doc?: string; file?: string }
  const liveGet = async (have: number): Promise<LiveGet> => {
    const r = await ask<LiveGet>({ op: 'get', have })
    const project = projectOfLive(r)
    if (project) lastProject = project
    return r
  }
  const bridge: LiveBridge = {
    knowledge: q => knowledge.search(q),
    get: have => liveGet(have),
    set: async (board, info) => {
      const v = await ask<number | { conflict: true } | { version: number; replaced: true }>({ op: 'set', board, tool: info.tool, fresh: info.fresh, base: info.base })
      // Werkzeug hat das ganze Projekt ersetzt (build_design, new_project): neue Dokumentkennung gleich lernen – ist das
      // Projekt am Ende eines Entwurfs verdeckt (Vorschau), gilt sonst noch die Kennung des ersetzten
      if (!(typeof v === 'object' && 'conflict' in v) && replacesProject(info)) await liveGet(-1).catch(() => undefined)
      return v
    },
    ask: (question, options) => new Promise<string>(resolve => {
      const win = getWin(), id = 'q' + ++askSeq
      if (!win || win.isDestroyed()) { resolve('(Fenster geschlossen – keine Antwort)'); return }
      const t = setTimeout(() => { if (asks.delete(id)) resolve('(keine Antwort nach 20 Minuten – entscheide vorsichtig selbst und sag dazu, was du angenommen hast)') }, 20 * 60000)
      asks.set(id, a => { clearTimeout(t); resolve(a) })
      win.webContents.send('chat:event', { type: 'ask', id, question, options })
    })
  }
  ipcMain.handle('chat:answer', (_e, id: string, text: string) => { const r = asks.get(String(id)); asks.delete(String(id)); r?.(String(text).slice(0, 2000)) })
  const exe = () => { const p = readSettings().claudePath; return findClaude(typeof p === 'string' ? p : undefined) }

  // Gesprächsverlauf der lokalen Modelle (Claude Code führt seinen selbst); „Neu" im Chat beginnt einen frischen
  let localHistory: Message[] = [], localKey = ''
  // Ergebnisse des Einlernens je Server und Modell (gelten nur auf diesem Rechner)
  const tuneFile = join(app.getPath('userData'), 'local-tuning.json')
  const tunings = (): Record<string, Tuning> => { try { return JSON.parse(readFileSync(tuneFile, 'utf8')) } catch { return {} } }
  const saveTuning = (key: string, t: Tuning | null) => { const all = tunings(); if (t) all[key] = t; else delete all[key]; writeFileSync(tuneFile + '.tmp', JSON.stringify(all, null, 1)); renameSync(tuneFile + '.tmp', tuneFile) }
  ipcMain.handle('chat:status', async () => {
    const e = exe()
    const [claude, local] = await Promise.all([e ? authStatus(e).then(a => ({ found: true, path: e, ...a })) : Promise.resolve({ found: false }), probeLocal(localUrl())])
    return { ...claude, local: local.map(l => ({ id: l.server.id, name: l.server.name, base: l.server.base, models: l.models })) }
  })
  ipcMain.handle('chat:login', () => { const e = exe(); if (e) openLogin(e); return !!e })
  ipcMain.handle('chat:send', async (_e, text: string, resume?: string, model?: string) => {
    const win = getWin()
    if (!win) return false
    const emit = (ev: ChatEvent) => { if (!win.isDestroyed()) win.webContents.send('chat:event', ev) }
    const halted = () => emit({ type: 'done', ok: false, text: 'Angehalten.' })
    const pick = parseChoice(model)
    if (pick) return chat.start(async () => {
      // lokales Modell: eigener Werkzeug-Kreislauf über die Live-Brücke, ohne Internet
      const server = await findServer(pick.server, localUrl())
      if (!server) return null
      const key = server.id + ':' + pick.model
      if (!resume || key !== localKey) { localHistory = []; localKey = key }
      const runner = await liveToolRunner(await liveServer())
      const ctx = Number(readSettings().localContext)
      const t = applyTuning(tunings()[key], LOCAL_PROMPT(), runner, String(text))
      // Wissensbasis: passende Abschnitte und bei Entscheidungsfragen die Gliederung gleich mitgeben
      const found = await knowledge.context(String(text), pick).catch(() => '')
      const prompt = [found, isDecision(String(text)) ? DECISION_FORMAT : '', (found || isDecision(String(text)) ? 'Frage bzw. Auftrag des Nutzers:\n' : '') + String(text)].filter(Boolean).join('\n\n')
      const close = () => { void runner.close().catch(() => undefined) }
      return { drop: close, launch: () => {
        const r = runLocalChat({ server, model: pick.model, prompt, system: t.system, runner: t.runner, history: localHistory, ...(t.think !== undefined ? { think: t.think } : {}), ...(t.temperature !== undefined ? { temperature: t.temperature } : {}), ...(t.only ? { only: t.only } : {}), ...(ctx >= 4096 ? { context: ctx } : {}) }, emit)
        void r.done.finally(close)
        return r
      } }
    }, halted)
    const e = exe()
    if (!e) return false
    return chat.start(async () => {
      const host = await liveServer()
      mkdirSync(dir, { recursive: true })
      const mcpConfig = join(dir, 'mcp.json'), systemFile = join(dir, 'system.txt')
      // darin steht der Einmal-Schlüssel der Live-Brücke: nur für dieses Benutzerkonto lesbar (Windows: über den Profilordner)
      writeFileSync(mcpConfig, mcpConfigFor(host), { mode: 0o600 }); writeFileSync(systemFile, ASSISTANT_PROMPT)
      return { launch: () => runChat({ exe: e, prompt: String(text), mcpConfig, systemFile, cwd: dir, ...(resume ? { resume: String(resume) } : {}), ...(model ? { model: String(model) } : {}) }, emit) }
    }, halted)
  })
  ipcMain.handle('chat:stop', () => {
    answerAll('(Gespräch angehalten)'); chat.stop()
    // ein noch rechnendes Werkzeug des Gesprächs beenden – außer ein Entwurf oder ein neues Gespräch benutzt die Brücke
    void haltWork(() => chat.busy || (!!entwurf && !entwurf.ctl.signal.aborted))
  })

  // Lokale KI einrichten: Rechner prüfen, Empfehlung, Ollama + Modell mit einem Klick
  let setup: AbortController | null = null
  ipcMain.handle('local:info', async () => {
    const [hw, ollama] = await Promise.all([detectHardware(), ollamaState(localUrl())])
    return { hw, line: hardwareLine(hw), recs: recommend(hw), ollama }
  })
  ipcMain.handle('local:setup', async (_e, model: string) => {
    const win = getWin()
    if (!/^[a-z0-9][a-z0-9._:-]{0,80}$/i.test(String(model))) return { ok: false, error: 'Ungültiger Modellname.' }
    setup?.abort(); const ctl = setup = new AbortController()
    const emit = (p: unknown) => { if (win && !win.isDestroyed()) win.webContents.send('local:progress', p) }
    try { const r = await setupLocalAi(String(model), emit, ctl.signal, localUrl()); return { ok: true, tokensPerSec: r.tokensPerSec } }
    catch (e) {
      const msg = ctl.signal.aborted ? 'Abgebrochen – ein angefangener Download wird beim nächsten Mal fortgesetzt.' : (e as Error).message
      emit({ step: 'error', text: msg }); return { ok: false, error: msg }
    } finally { if (setup === ctl) setup = null }
  })
  ipcMain.handle('local:cancel', () => { setup?.abort(); setup = null })

  // Einlernen: läuft im Hintergrund weiter, auch wenn das Fenster dazu geschlossen wird
  let tuning: { ctl: AbortController; last: TuneProgress | null; key: string } | null = null
  ipcMain.handle('local:tune', async (_e, choice: string) => {
    const pick = parseChoice(choice), server = pick && await findServer(pick.server, localUrl())
    if (!pick || !server) return { ok: false, error: 'Kein lokales Modell gewählt.' }
    if (tuning && !tuning.ctl.signal.aborted) return { ok: false, error: 'Es wird schon ein Modell eingelernt.' }
    const key = server.id + ':' + pick.model, ctl = new AbortController(), job = tuning = { ctl, last: null as TuneProgress | null, key }
    const emit = (p: TuneProgress) => { job.last = p; const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send('local:tuneProgress', { key, ...p }) }
    const hw = await detectHardware().then(hardwareLine).catch(() => undefined)
    const warmup = server.kind === 'ollama' ? async () => { await localFetch(fetch, server.base + '/api/generate', { method: 'POST', body: JSON.stringify({ model: pick.model, prompt: '', keep_alive: '30m' }), signal: ctl.signal }).then(r => r.text()).catch(() => '') } : undefined
    void tune({ server, model: pick.model, system: LOCAL_PROMPT(), signal: ctl.signal, ...(hw ? { hardware: hw } : {}), ...(warmup ? { warmup } : {}) }, emit)
      .then(t => { if (t) saveTuning(key, t) })
      .catch((e: Error) => { console.error('Einlernen:', e); if (job.last) emit({ ...job.last, state: 'fehler', message: `Das Ergebnis des Einlernens ließ sich nicht speichern: ${e.message || 'unbekannter Fehler'}` }) })
      .finally(() => { if (tuning === job) ctl.abort() })
    return { ok: true }
  })
  ipcMain.handle('local:tuneStop', () => { tuning?.ctl.abort() })
  ipcMain.handle('local:tuneState', () => ({ running: tuning && !tuning.ctl.signal.aborted ? { key: tuning.key, ...tuning.last } : null, last: tuning?.last ? { key: tuning.key, ...tuning.last } : null, saved: tunings() }))
  ipcMain.handle('local:tuneForget', (_e, key: string) => { saveTuning(String(key), null) })
  // Autonomer Entwurf: Phasen über die Live-Werkzeuge, Rückfragen im Entwurfsfenster, Sprachmodell nach Wahl
  let entwurf: { ctl: AbortController; last: EntwurfProgress | null; ask: EntwurfAskState | null; notes: string[] } | null = null
  /**
   * letzter abgeschlossener Entwurf – Grundlage für Nachträge nach dem Ende – und das Projekt, das danach offen war
   * (Dokumentkennung der Oberfläche, '' = keins, und ihr Stand). Ein neuer Auftrag oder ein anderes offenes Projekt
   * macht ihn ungültig.
   */
  let entwurfDone: { pr: EntwurfProgress; project?: string; version?: number } | null = null
  /**
   * Offenes Projekt in der Oberfläche; have = zuletzt bekannter Stand. project fehlt, wenn der Stand unverändert ist oder
   * kein Projekt zu sehen ist (Vorschau aus der Bibliothek). undefined = keine Antwort.
   */
  const openProject = async (have = -1): Promise<{ version: number; project?: string } | undefined> => {
    try {
      const r = await liveGet(have), project = projectOfLive(r)
      return project ? { version: r.version, project } : { version: r.version }
    } catch { return undefined }
  }
  /**
   * Fertiger Entwurf, an dem ein Nachtrag weitermachen darf – nur, solange sein Projekt noch offen ist (sonst würde der
   * Nachtrag ein anderes Projekt ersetzen); dann gilt er nicht mehr. Ohne Antwort der Oberfläche oder während das
   * Projekt verdeckt ist (Vorschau), wird nicht gesperrt.
   */
  const currentDone = async (): Promise<EntwurfProgress | null> => {
    const d = entwurfDone
    if (!d?.pr.req) return null
    if (d.project !== undefined) {
      const now = await openProject(d.version ?? -1)
      if (now && projectChanged(d.project, now.project)) { if (entwurfDone === d) entwurfDone = null; return null }
      // Stand nur merken, wenn das Projekt zu sehen war – nach einer Vorschau wird es so wieder geprüft
      if (now?.project) d.version = now.version
    }
    return d.pr
  }
  const entwurfAsks = new Map<string, (a: string) => void>()
  let entwurfSeq = 0
  /** Claude (Abo) ohne Werkzeuge: eine Aufgabe, Antwort als Text */
  const claudeText = (prompt: string, signal: AbortSignal) => new Promise<string>((resolve, reject) => {
    if (signal.aborted) { reject(new Error('abgebrochen')); return }
    const e = exe()
    if (!e) { reject(new Error('Claude Code nicht gefunden')); return }
    mkdirSync(dir, { recursive: true })
    const mcpConfig = join(dir, 'mcp-leer.json'), systemFile = join(dir, 'system-entwurf.txt')
    writeFileSync(mcpConfig, '{"mcpServers":{}}'); writeFileSync(systemFile, 'Du hilfst beim Entwurf einer Leiterplatte in BoardLab. Antworte genau im verlangten Format.')
    let text = ''
    const r = runChat({ exe: e, prompt, mcpConfig, systemFile, cwd: dir }, ev => {
      if (ev.type === 'text') text += ev.text
      else if (ev.type === 'done') { if (ev.ok || text) resolve(text); else reject(new Error(ev.text || 'keine Antwort')) }
      else if (ev.type === 'error') reject(new Error(ev.text))
    })
    signal.addEventListener('abort', () => r.stop(), { once: true })
  })
  /** Startet einen Entwurf – neu (text) oder als Nachtrag zum letzten fertigen (resume). */
  const startEntwurf = async (text: string, choice: string, folder?: string, resume?: { last: EntwurfProgress; note: string }) => {
    if (entwurf && !entwurf.ctl.signal.aborted) return { ok: false, error: 'Es läuft schon ein Entwurf.' }
    // neuer Auftrag: der alte Entwurf ist nicht mehr die Grundlage für Nachträge (auch wenn der neue abbricht)
    if (!resume) entwurfDone = null
    const ctl = new AbortController(), job = entwurf = { ctl, last: null as EntwurfProgress | null, ask: null as EntwurfAskState | null, notes: [] as string[] }
    const send = (ch: string, v: unknown) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, v) }
    const pick = parseChoice(choice)
    let inner: Awaited<ReturnType<typeof liveToolRunner>>, server: Awaited<ReturnType<typeof findServer>> | null
    try { server = pick && await findServer(pick.server, localUrl()); inner = await liveToolRunner(await liveServer()) }
    // sonst gälte dieser nie gestartete Entwurf für immer als laufend
    catch (e) { ctl.abort(); return { ok: false, error: 'Die Werkzeuge für den Entwurf starten nicht: ' + (e as Error).message } }
    if (ctl.signal.aborted) { void inner.close().catch(() => undefined); return { ok: false, error: 'Abgebrochen.' } }
    // „Abbrechen" wirkt sofort: ein laufendes Werkzeug wird nicht abgewartet (der Arbeits-Thread wird dann beendet, s. u.)
    const aborted = new Promise<{ ok: boolean; text: string }>(resolve => ctl.signal.addEventListener('abort', () => resolve({ ok: false, text: 'abgebrochen' }), { once: true }))
    let pending = 0   // Werkzeuge dieses Entwurfs, die gerade im Arbeits-Thread laufen
    const runner = { ...inner, call: (name: string, args: Record<string, unknown>) => {
      if (ctl.signal.aborted) return Promise.resolve({ ok: false, text: 'abgebrochen' })
      pending++
      return Promise.race([inner.call(name, args).finally(() => { pending-- }), aborted])
    } }
    ctl.signal.addEventListener('abort', () => { void haltWork(() => chat.busy || (!!entwurf && entwurf !== job && !entwurf.ctl.signal.aborted), pending > 0) }, { once: true })
    const claude = choice === 'claude' && !!exe()
    const understand = server ? (t: string) => localUnderstand({ server, model: pick!.model, text: t, signal: ctl.signal })
      : claude ? async (t: string) => parseJsonLoose(await claudeText(claudeUnderstandPrompt(t), ctl.signal)) : undefined
    const assess = server ? (q: string) => localAssess({ server, model: pick!.model, prompt: q, signal: ctl.signal })
      : claude ? (q: string) => claudeText(q, ctl.signal) : undefined
    const json = server ? (q: string, schema: object) => localJson({ server, model: pick!.model, prompt: q, schema, signal: ctl.signal })
      : claude ? async (q: string, schema: object) => parseJsonLoose(await claudeText(claudeJsonPrompt(q, schema), ctl.signal)) : undefined
    const ask = (question: string, options: string[], choose?: ChooseSpec, more?: AskMore) => new Promise<string>(resolve => {
      const id = 'e' + ++entwurfSeq
      job.ask = { id, question, options, ...(choose ? { choose } : {}), ...more }
      entwurfAsks.set(id, a => { job.ask = null; resolve(a) })
      send('entwurf:ask', job.ask)
      ctl.signal.addEventListener('abort', () => { if (entwurfAsks.delete(id)) { job.ask = null; resolve('Abbrechen') } }, { once: true })
    })
    void runEntwurf({ text, ...(folder ? { folder } : {}), ...(resume ? { resume } : {}) }, { tools: runner, ask, ...(understand ? { understand } : {}), ...(assess ? { assess } : {}), ...(json ? { json } : {}), signal: ctl.signal, notes: () => job.notes.splice(0) }, pr => { job.last = pr; send('entwurf:progress', pr) })
      .then(async pr => {
        if (!pr.revisable) { entwurfDone = null; return }
        // merken, welches Projekt danach offen ist – öffnet der Nutzer ein anderes, gilt dieser Entwurf nicht mehr.
        // Ist es gerade verdeckt (Vorschau), gilt das zuletzt sichtbare; war nie eins zu sehen: '' (keins offen).
        const open = await openProject()
        const project = open ? open.project ?? lastProject ?? '' : lastProject
        entwurfDone = { pr, ...(project !== undefined ? { project } : {}), ...(open?.project ? { version: open.version } : {}) }
      })
      .finally(() => { void runner.close().catch(() => undefined); if (entwurf === job) ctl.abort() })
    return { ok: true }
  }
  // Fertigungsdaten legt der Entwurf sonst in seinen eigenen Ordner; ein anderer (Hilfebilder) nur unter Dokumente oder Temp
  const folderAllowed = (f: string) => isAbsolute(f) && [app.getPath('documents'), app.getPath('temp')].some(d => isInside(d, f))
  ipcMain.handle('entwurf:start', async (_e, text: string, choice: string, folder?: string) => {
    if (!String(text ?? '').trim()) return { ok: false, error: 'Was soll die Platine können?' }
    if (folder && !folderAllowed(String(folder))) return { ok: false, error: 'In diesen Ordner schreibt der Entwurf nicht – erlaubt sind Ordner unter „Dokumente".' }
    return startEntwurf(String(text), String(choice ?? ''), folder ? String(folder) : undefined)
  })
  // Nachtrag nach dem Ende: Änderung in den fertigen Entwurf einarbeiten (Anforderungen bleiben, ab „Mitdenken" neu)
  ipcMain.handle('entwurf:revise', async (_e, note: string, choice: string) => {
    const n = String(note ?? '').trim().slice(0, 2000)
    if (!n) return { ok: false, error: 'Was soll anders sein?' }
    const had = !!entwurfDone?.pr.req, last = await currentDone()
    if (!last?.req) return { ok: false, error: had ? 'Inzwischen ist ein anderes Projekt offen – an dem fertigen Entwurf mache ich nicht mehr weiter. Für Änderungen bitte einen neuen Auftrag im Entwurfsfenster starten.' : 'Es gibt keinen fertigen Entwurf, an dem ich weitermachen kann.' }
    return startEntwurf(last.text ?? last.req.summary, String(choice ?? ''), undefined, { last, note: n })
  })
  ipcMain.handle('entwurf:answer', (_e, id: string, text: string) => { const r = entwurfAsks.get(String(id)); entwurfAsks.delete(String(id)); r?.(String(text).slice(0, 2000)) })
  ipcMain.handle('entwurf:note', (_e, text: string) => { if (!entwurf || entwurf.ctl.signal.aborted) return false; entwurf.notes.push(String(text).slice(0, 2000)); return true })
  ipcMain.handle('entwurf:stop', () => { entwurf?.ctl.abort() })
  ipcMain.handle('entwurf:open', async () => {
    const f = entwurf?.last?.folder
    try { return f && statSync(f).isDirectory() ? await shell.openPath(f) : 'kein Ordner' } catch { return 'Den Ordner gibt es nicht mehr.' }
  })
  ipcMain.handle('entwurf:state', async () => {
    if (!entwurf) return null
    const running = !entwurf.ctl.signal.aborted
    // änderbar nur, wenn ein fertiger Entwurf da ist, dessen Projekt noch offen ist
    const revisable = !running && !!(await currentDone())
    return { running, last: entwurf.last, ask: entwurf.ask, revisable }
  })
  app.on('before-quit', () => {
    chat.stop(); tuning?.ctl.abort(); entwurf?.ctl.abort(); void live?.close().catch(() => undefined)
    try { rmSync(join(dir, 'mcp.json'), { force: true }) } catch { /* nur Aufräumen */ }
  })
}
