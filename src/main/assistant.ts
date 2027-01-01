// Assistent in der App: verbindet das Chatfenster mit Claude Code (Abo des Nutzers, kein API-Schlüssel)
// und Claude Code über die Live-Brücke mit dem offenen Projekt.
import { app, ipcMain, shell, type BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { isInside } from '../net/incoming'
import { authStatus, findClaude, runChat, type ChatEvent } from '../assistant/claude'
import { ASSISTANT_PROMPT, liveToolRunner, mcpConfigFor, type LiveBridge } from '../assistant/live'
import { startLiveWorker, type LiveHost } from './liveHost'
import { askWindow } from './askWindow'
import { ChatTurns } from './chatTurns'
import { setupKnowledge } from './knowledge'
import { projectChanged, projectOfLive, replacesProject, runEntwurf, type AskMore, type ChooseSpec, type EntwurfProgress } from '../assistant/entwurf'
import type { Board } from '../core/model'
type EntwurfAskState = { id: string; question: string; options: string[]; choose?: ChooseSpec } & AskMore
import { claudeJsonPrompt, claudeUnderstandPrompt, parseJsonLoose } from '../assistant/entwurfModel'

/** Wählbare Claude-Modelle; alles andere (auch die Auswahl lokaler Modelle aus Fassungen bis 0.24) heißt Standard */
const MODELS = new Set(['sonnet', 'opus', 'haiku'])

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
  const dir = join(app.getPath('userData'), 'assistant')

  // Anfrage an die Oberfläche (dort liegt das offene Projekt) und ihre Antwort
  const ask = askWindow(getWin)
  // Rückfragen des Assistenten: erscheinen im Chat mit Antwortknöpfen; ohne Antwort nach 20 Minuten weiter
  const asks = new Map<string, (a: string) => void>()
  let askSeq = 0
  const answerAll = (text: string) => { for (const r of asks.values()) r(text); asks.clear() }
  const knowledge = setupKnowledge()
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
    knowledge: async q => knowledge.search(q),
    get: have => liveGet(have),
    set: async (board, info) => {
      const v = await ask<number | { conflict: true } | { blocked: string } | { version: number; replaced: true }>({ op: 'set', board, tool: info.tool, fresh: info.fresh, base: info.base })
      // Werkzeug hat das ganze Projekt ersetzt (build_design, new_project): neue Dokumentkennung gleich lernen – ist das
      // Projekt am Ende eines Entwurfs verdeckt (Vorschau), gilt sonst noch die Kennung des ersetzten
      if (!(typeof v === 'object' && ('conflict' in v || 'blocked' in v)) && replacesProject(info)) await liveGet(-1).catch(() => undefined)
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

  ipcMain.handle('chat:status', async () => { const e = exe(); return e ? { found: true, path: e, ...await authStatus(e) } : { found: false } })
  ipcMain.handle('chat:send', async (_e, text: string, resume?: string, model?: string) => {
    const win = getWin()
    if (!win) return false
    const emit = (ev: ChatEvent) => { if (!win.isDestroyed()) win.webContents.send('chat:event', ev) }
    const halted = () => emit({ type: 'done', ok: false, text: 'Angehalten.' })
    const e = exe()
    if (!e) return false
    return chat.start(async () => {
      const host = await liveServer()
      mkdirSync(dir, { recursive: true })
      const mcpConfig = join(dir, 'mcp.json'), systemFile = join(dir, 'system.txt')
      // darin steht der Einmal-Schlüssel der Live-Brücke: nur für dieses Benutzerkonto lesbar (Windows: über den Profilordner)
      writeFileSync(mcpConfig, mcpConfigFor(host), { mode: 0o600 }); writeFileSync(systemFile, ASSISTANT_PROMPT)
      return { launch: () => runChat({ exe: e, prompt: String(text), mcpConfig, systemFile, cwd: dir, ...(resume ? { resume: String(resume) } : {}), ...(MODELS.has(String(model)) ? { model: String(model) } : {}) }, emit) }
    }, halted)
  })
  ipcMain.handle('chat:stop', () => {
    answerAll('(Gespräch angehalten)'); chat.stop()
    // ein noch rechnendes Werkzeug des Gesprächs beenden – außer ein Entwurf oder ein neues Gespräch benutzt die Brücke
    void haltWork(() => chat.busy || (!!entwurf && !entwurf.ctl.signal.aborted))
  })

  // Autonomer Entwurf: Phasen über die Live-Werkzeuge, Rückfragen im Entwurfsfenster, mit Claude Code oder ohne Sprachmodell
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
    let inner: Awaited<ReturnType<typeof liveToolRunner>>
    try { const s = await liveServer(); inner = await liveToolRunner({ url: s.url, token: s.design }) }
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
    const understand = claude ? async (t: string) => parseJsonLoose(await claudeText(claudeUnderstandPrompt(t), ctl.signal)) : undefined
    const assess = claude ? (q: string) => claudeText(q, ctl.signal) : undefined
    const json = claude ? async (q: string, schema: object) => parseJsonLoose(await claudeText(claudeJsonPrompt(q, schema), ctl.signal)) : undefined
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
  app.on('will-quit', () => {
    chat.stop(); entwurf?.ctl.abort(); void live?.close().catch(() => undefined)
    try { rmSync(join(dir, 'mcp.json'), { force: true }) } catch { /* nur Aufräumen */ }
  })
}
