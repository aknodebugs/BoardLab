// Einlernen eines lokalen Modells auf diesem Rechner: Der feste Aufgabensatz (evalTasks.ts) läuft mit verschiedenen
// Einstellungen auf Kopien der Demo-Platine. Behalten wird, was am meisten Aufgaben löst (bei Gleichstand: schneller).
// Dazu kommen Beispiele aus gelösten Aufgaben, die das Modell später im Gespräch mitbekommt. Die Gewichte des
// Modells ändern sich nicht – es lernt die Arbeitsweise, die auf diesem Rechner mit diesem Modell am besten klappt.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Session } from '../mcp/session'
import { registerTools } from '../mcp/tools'
import { importBoard } from '../core/importBoard'
import { demoKicadPcb } from '../core/demo'
import { COMPACT_TOOLS, compactRunner, runLocalChat, type LocalServer, type ToolRunner } from './local'
import { EVAL_TASKS, type EvalTask } from './evalTasks'

export interface TuneSettings {
  think: boolean
  temperature: number
  profile: 'voll' | 'kompakt'
  examples: boolean
}
export const DEFAULT_TUNE: TuneSettings = { think: false, temperature: 0.2, profile: 'voll', examples: false }

export interface TaskResult { id: string; title: string; ok: boolean; why?: string; seconds: number; calls: string[] }
export interface VariantResult { label: string; settings: TuneSettings; ok: number; total: number; seconds: number; tasks: TaskResult[] }
/** Ergebnis, das gespeichert wird und im Gespräch gilt */
export interface Tuning {
  model: string
  settings: TuneSettings
  /** Beispiele aus gelösten Aufgaben (nur wenn settings.examples) */
  examples: string[]
  ok: number; total: number
  /** mittlere Zeit je Aufgabe in s */
  seconds: number
  baseline: { ok: number; seconds: number }
  at: string
  hardware?: string
}
export interface TuneProgress {
  model: string
  state: 'läuft' | 'fertig' | 'abgebrochen' | 'fehler'
  variant: number; variants: number; variantLabel: string
  task: number; tasks: number; taskTitle: string
  /** erledigte und alle Läufe (Variante × Aufgabe) */
  done: number; total: number
  elapsed: number
  /** geschätzte Restzeit in s (null, solange noch kein Lauf fertig ist) */
  eta: number | null
  best?: { label: string; ok: number; total: number; seconds: number }
  results: VariantResult[]
  message?: string
  tuning?: Tuning
}

/** Werkzeuge auf einer eigenen Kopie – über MCP im Speicher, mit denselben Beschreibungen wie im Gespräch. out: Ordner, in die sie
 *  zusätzlich schreiben dürfen (nur für den automatischen Entwurf, wie in live.ts: appOutDirs) */
export async function sessionRunner(s: Session, out: string[] = []): Promise<ToolRunner & { close: () => Promise<void> }> {
  const server = new McpServer({ name: 'boardlab-einlernen', version: '0.1.0' })
  registerTools(server, s, { live: true }); s.files.out = out
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'boardlab-einlernen', version: '0.1.0' })
  await Promise.all([server.connect(a), client.connect(b)])
  return {
    list: async () => (await client.listTools()).tools.map(t => ({ name: t.name, ...(t.description ? { description: t.description } : {}), inputSchema: t.inputSchema as Record<string, unknown> })),
    call: async (name, args) => {
      try {
        const r = await client.callTool({ name, arguments: args })
        return { ok: !r.isError, text: ((r.content ?? []) as { text?: string }[]).map(c => c.text ?? '').join('\n') }
      } catch (e) { return { ok: false, text: (e as Error).message } }
    },
    close: async () => { await client.close(); await server.close() }
  }
}

export const demoSession = () => { const s = new Session(); s.board = importBoard('Demo Motortreiber.kicad_pcb', new TextEncoder().encode(demoKicadPcb())); return s }

/** Beispiele als Text für die Rolle des Modells */
export function examplesBlock(ex: string[]): string {
  return ex.length ? '\nBeispiele, wie Aufträge mit den Werkzeugen erledigt werden:\n' + ex.map(e => '- ' + e).join('\n') : ''
}
const exampleOf = (t: EvalTask, calls: { name: string; input: unknown }[]) =>
  `„${t.prompt}" → ` + calls.map(c => `${c.name} ${JSON.stringify(c.input)}`).join(', dann ')

export interface RunOptions {
  server: LocalServer; model: string; system: string; settings: TuneSettings
  /** Beispiele, die bei dieser Aufgabe mitgegeben werden (ohne die Aufgabe selbst) */
  examples?: (t: EvalTask) => string[]
  signal: AbortSignal
  /** höchstens so lange je Aufgabe (s) */
  limit?: number
  f?: typeof fetch
}
/** Eine Aufgabe auf frischer Kopie lösen lassen und prüfen. */
export async function runTask(t: EvalTask, o: RunOptions): Promise<TaskResult & { trace: { name: string; input: unknown }[] }> {
  const s = demoSession(), base = await sessionRunner(s)
  const runner = o.settings.profile === 'kompakt' ? compactRunner(base) : base
  const trace: { name: string; input: unknown }[] = []
  let answer = '', failed = ''
  const t0 = Date.now()
  try {
    const ex = o.settings.examples && o.examples ? examplesBlock(o.examples(t)) : ''
    const chat = runLocalChat({
      server: o.server, model: o.model, prompt: t.prompt, system: o.system + ex, runner, history: [], maxSteps: 12, f: o.f,
      think: o.settings.think, temperature: o.settings.temperature, ...(o.settings.profile === 'kompakt' ? { only: COMPACT_TOOLS } : {})
    }, e => {
      if (e.type === 'text') answer += e.text
      else if (e.type === 'tool') trace.push({ name: e.name, input: e.input })
      else if (e.type === 'error') failed = e.text
    })
    const stop = () => chat.stop()
    o.signal.addEventListener('abort', stop)
    // schon vor dem Anmelden abgebrochen: Das Ereignis kommt nicht noch einmal
    if (o.signal.aborted) stop()
    const timer = setTimeout(() => { failed = `nach ${o.limit ?? 180} s abgebrochen`; chat.stop() }, (o.limit ?? 180) * 1000)
    await chat.done
    clearTimeout(timer); o.signal.removeEventListener('abort', stop)
  } finally { await base.close() }
  const seconds = Math.round((Date.now() - t0) / 100) / 10, calls = trace.map(c => c.name)
  if (failed) return { id: t.id, title: t.title, ok: false, why: failed, seconds, calls, trace }
  let r: true | string
  try { r = t.check({ s, answer, calls }) } catch (e) { r = (e as Error).message }
  return { id: t.id, title: t.title, ok: r === true, ...(r === true ? {} : { why: r }), seconds, calls, trace }
}

/** Welche Einstellung nach der Grundmessung probiert wird – jede baut auf der bisher besten auf. */
export const VARIANTS: { label: string; change: (s: TuneSettings) => TuneSettings }[] = [
  { label: 'Grundeinstellung', change: s => s },
  { label: 'Weniger Werkzeuge, knappe Ergebnisse', change: s => ({ ...s, profile: 'kompakt' }) },
  { label: 'Mit Beispielen', change: s => ({ ...s, examples: true }) },
  { label: 'Erst nachdenken', change: s => ({ ...s, think: !s.think }) },
  { label: 'Ohne Zufall', change: s => ({ ...s, temperature: 0 }) }
]
const better = (a: VariantResult, b: VariantResult) => a.ok > b.ok || (a.ok === b.ok && a.seconds < b.seconds * 0.9)

export interface TuneOptions {
  server: LocalServer; model: string; system: string
  tasks?: EvalTask[]
  signal: AbortSignal
  hardware?: string
  /** vor dem Messen einmal laden (Ollama), damit die erste Aufgabe nicht die Ladezeit misst */
  warmup?: () => Promise<void>
  f?: typeof fetch
  now?: () => number
}

/** Einlernen: alle Varianten × alle Aufgaben; meldet laufend Fortschritt und Restzeit. */
export async function tune(o: TuneOptions, emit: (p: TuneProgress) => void): Promise<Tuning | null> {
  const tasks = o.tasks ?? EVAL_TASKS, now = o.now ?? Date.now
  const total = VARIANTS.length * tasks.length, t0 = now()
  const results: VariantResult[] = []
  const solved = new Map<string, string>()   // Aufgabe → Beispiel
  let best: VariantResult | null = null, done = 0, tStart = t0
  const p = (over: Partial<TuneProgress>): TuneProgress => ({
    model: o.model, state: 'läuft', variant: 0, variants: VARIANTS.length, variantLabel: '', task: 0, tasks: tasks.length, taskTitle: '',
    done, total, elapsed: Math.round((now() - t0) / 1000), eta: done ? Math.round((now() - tStart) / 1000 / done * (total - done)) : null,
    ...(best ? { best: { label: best.label, ok: best.ok, total: best.total, seconds: best.seconds } } : {}), results, ...over
  })
  const halted = () => { emit(p({ state: 'abgebrochen', message: 'Abgebrochen – bisher Gemessenes ist nicht übernommen.' })); return null }
  try {
    emit(p({ message: 'Modell wird geladen …' }))
    await o.warmup?.()
    tStart = now()
    for (let v = 0; v < VARIANTS.length; v++) {
      const settings = VARIANTS[v].change(best?.settings ?? DEFAULT_TUNE)
      // eine Änderung, die nichts ändert (z. B. Beispiele, wenn noch keine Aufgabe gelöst wurde), überspringen
      if (v > 0 && (JSON.stringify(settings) === JSON.stringify(best?.settings) || (settings.examples && !best?.settings.examples && solved.size < 2))) {
        done += tasks.length; continue
      }
      const vr: VariantResult = { label: VARIANTS[v].label, settings, ok: 0, total: tasks.length, seconds: 0, tasks: [] }
      results.push(vr)
      for (let k = 0; k < tasks.length; k++) {
        if (o.signal.aborted) return halted()
        const t = tasks[k]
        emit(p({ variant: v + 1, variantLabel: vr.label, task: k + 1, taskTitle: t.title }))
        const r = await runTask(t, { server: o.server, model: o.model, system: o.system, settings, signal: o.signal, f: o.f, examples: x => [...solved].filter(([id]) => id !== x.id).map(([, e]) => e).slice(0, 8) })
        if (o.signal.aborted) return halted()
        const { trace, ...res } = r
        vr.tasks.push(res); done++
        if (res.ok) { vr.ok++; if (!solved.has(t.id) && trace.length && trace.length <= 4) solved.set(t.id, exampleOf(t, trace)) }
        vr.seconds = Math.round(vr.tasks.reduce((a, x) => a + x.seconds, 0) / vr.tasks.length * 10) / 10
        emit(p({ variant: v + 1, variantLabel: vr.label, task: k + 1, taskTitle: t.title }))
      }
      if (!best || better(vr, best)) best = vr
    }
    const base = results[0]
    const tuning: Tuning = {
      model: o.model, settings: best!.settings, examples: best!.settings.examples ? [...solved.values()].slice(0, 10) : [],
      ok: best!.ok, total: best!.total, seconds: best!.seconds, baseline: { ok: base.ok, seconds: base.seconds },
      at: new Date(now()).toISOString(), ...(o.hardware ? { hardware: o.hardware } : {})
    }
    emit(p({ state: 'fertig', done: total, eta: 0, tuning, message: `Fertig: ${tuning.ok} von ${tuning.total} Aufgaben gelöst (vorher ${base.ok}), im Mittel ${String(tuning.seconds).replace('.', ',')} s je Aufgabe.` }))
    return tuning
  } catch (e) {
    if (o.signal.aborted) return halted()
    emit(p({ state: 'fehler', message: (e as Error).message }))
    return null
  }
}

/** Aufträge, die Schaltplan, Bibliothek oder einen neuen Entwurf brauchen – dann immer alle Werkzeuge. */
export const needsAllTools = (prompt: string) => /schaltplan|schaltung|baue|bau\b|entw(urf|irf)|neues? (projekt|platine)|bauteil.*(hinzu|einfüg|setz)|baustein|block|bibliothek|symbol|footprint|verbinde|netzliste|übernehm|lagen/i.test(prompt)

/** Gespeichertes Einlernen auf ein Gespräch anwenden. */
export function applyTuning(t: Tuning | undefined, system: string, runner: ToolRunner, prompt = ''): { system: string; runner: ToolRunner; think?: boolean; temperature?: number; only?: string[] } {
  if (!t) return { system, runner }
  return {
    system: system + (t.settings.examples ? examplesBlock(t.examples) : ''),
    runner: t.settings.profile === 'kompakt' ? compactRunner(runner) : runner,
    think: t.settings.think, temperature: t.settings.temperature,
    ...(t.settings.profile === 'kompakt' && !needsAllTools(prompt) ? { only: COMPACT_TOOLS } : {})
  }
}
