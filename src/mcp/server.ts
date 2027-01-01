// BoardLab als MCP-Server (stdio): Claude kann Projekte öffnen, ansehen, prüfen, entwerfen und Fertigungsdaten erzeugen.
// Start:  node server.mjs [freigegebener Ordner …]     im Projekt:  npx tsx src/mcp/server.ts
//   BOARDLAB_MCP_DIRS    weitere freigegebene Ordner, mit ; getrennt (ohne Angabe: Dokumente/BoardLab)
//   BOARDLAB_RESOURCES   Ordner mit grundbibliothek/ und demo.kicad_pcb (sonst neben der Datei gesucht)
//   BOARDLAB_LIB         volle KiCad-Bauteilbibliothek
//   BOARDLAB_LIVE_FILE   Anmeldung am BoardLab-Fenster zum Zusehen (src/net/liveView.ts); „aus" schaltet es ab
//   BOARDLAB_APP         Programm, das als Fenster geöffnet wird (oeffnen.ts); „aus" = nie
//   BOARDLAB_SITZUNG     Kennung vom Vermittler (native/bruecke): Unter ihr geht die Arbeit nach einem Neustart weiter (sitzung.ts)
//   BOARDLAB_PROGRAMM    für welches KI-Programm der Eintrag geschrieben wurde (net/kiProgramme.ts); geht an das Fenster weiter
//   BOARDLAB_HOME        anderer Ort für %USERPROFILE%\.boardlab (Tests)
//   BOARDLAB_PROFIL      „pruefen" = nur die Werkzeuge zum Prüfen (profil.ts), auch als --profil=pruefen; ohne Angabe alle
//   BOARDLAB_AUFTRAG_MS  spätestens dann antworten und lange Rechnungen als Auftrag weiterführen (auftrag.ts); „aus" = nie
//   BOARDLAB_MCP_BEAT    Abstand der Fortschrittsmeldungen in ms (Standard 2500, für Tests)
// Gerechnet wird in einem Arbeits-Thread: Der Haupt-Thread bleibt frei, meldet bei langen Rechnungen den Fortschritt,
// beantwortet „ping" und übersteht einen Absturz des Werkzeugs (voller Speicher) mit einer Fehlermeldung statt mit dem Ende.
// Hat der Nutzer zugestimmt, arbeitet er am Projekt des offenen BoardLab-Fensters (mitarbeit.ts), sonst an einer eigenen Kopie.
// In der laufenden App gibt es dieselben Werkzeuge „live" am offenen Projekt (src/main/assistant.ts).
import { wire } from './quiet'
import { StringDecoder } from 'node:string_decoder'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { Files, rootsFrom } from './files'
import { appVersion } from './resources'
import { Cancelled, NoProject, onPdf, Session } from './session'
import { closeSession, keepAlive, keptHold, keepHold, sessionId, sessionsDir, Sitzung, tidy } from './sitzung'
import { INSTRUCTIONS, registerTools } from './tools'
import { registerPrompts } from './prompts'
import { answerLimit, Jobs } from './auftrag'
import { onlyOf, profilFrom, PRUEF_ANLEITUNG, type Profil } from './profil'
import { HOLD_MS, Zurufe } from './zuruf'
import { saveProject } from '../core/edit/project'
import type { Board } from '../core/model'
import { liveFile, LiveSender, type LiveFrame, type LiveRound } from '../net/liveView'
import { VIA, VIA_HTTP } from '../net/kiProgramme'
import { formAsk, FormIds } from './askForm'
import { Away, Mitarbeit, type DeskCall, type Joined } from './mitarbeit'
import { Opener } from './oeffnen'
import { NotTaken } from '../assistant/together'
import { DeskError } from '../net/liveView'

type Msg = { id?: string | number; method?: string; params?: { name?: string; clientInfo?: { name?: string }; _meta?: { progressToken?: string | number } }; result?: unknown; error?: unknown }
type FromWorker = { t: 'ready' } | { t: 'msg'; m: Msg } | { t: 'step'; text: string } | { t: 'board'; f: LiveFrame; /** Zwischenstand der laufenden Rechnung im gemeinsamen Fenster */ base?: number } | { t: 'calm' } | /** Aufruf n ändert ab jetzt etwas in EasyEDA */ { t: 'easy'; n: number } | { t: 'saved'; round?: LiveRound; file: string } | { t: 'stage'; n: number } | /** Frage an das Fenster (mitarbeit.ts) */ { t: 'desk'; q: number; op: Parameters<DeskCall>[0]; a: object; ms: number }
/** call = Werkzeugaufruf mit laufender Nummer: Über sie bricht der Haupt-Thread genau diesen ab */
type ToWorker = Msg | { t: 'show' } | /** Der Server geht zu Ende */ { t: 'leave' } | /** Aufruf n ist abgebrochen, seine Antwort liest niemand */ { t: 'unread'; n: number } | { t: 'call'; n: number; m: Msg } | { t: 'desk'; q: number; value?: unknown; error?: { kind: Away['kind']; message: string } }
interface Job { roots: string[]; shared: Int32Array; id: string; profil: Profil }

/** So lange darf ein Aufruf insgesamt rechnen (ms). Claude-Programme brechen ab etwa 60 s ab, ein Rest bleibt für den letzten Schritt. */
const CALL_MS = 45_000
/** Antwortet eine abgebrochene Rechnung nicht in dieser Zeit (ms), wird der Arbeits-Thread beendet und aus der Sicherung neu gestartet */
const GRACE_MS = 500
/** Fehlen in EasyEDA beim Ende noch Leiterbahnen, darf der Server so lange bleiben (ms), um fertig zu verlegen oder die Sicherung zurückzuspielen */
const HEAL_MS = 120_000
/** So lange darf BoardLab zum Aufgehen brauchen (ms) */
const OPEN_MS = Math.max(300, Number(process.env.BOARDLAB_OEFFNEN_MS) || 20_000)
// Gemeinsamer Speicher beider Threads – so kommt etwas auch mitten in einer Rechnung an:
// [0] ein Fenster sieht zu · [1] Nummer des laufenden Aufrufs · [2] mitten in einer Änderung in EasyEDA · [3] dort fehlt noch etwas · ab [4] die Nummern der zuletzt abgebrochenen
const WATCHED = 0, RUNS = 1, STEP = 2, UNDONE = 3, STOPS = 4, STOP_SLOTS = 62
const newShared = () => new Int32Array(new SharedArrayBuffer(4 * (STOPS + STOP_SLOTS)))
const stopped = (a: Int32Array, n: number) => { if (n) for (let i = 0; i < STOP_SLOTS; i++) if (Atomics.load(a, STOPS + i) === n) return true; return false }

/** Werkzeugliste ohne Angaben, die nur den Standard wiederholen – sie steht in jedem Gespräch */
function slim(m: Msg): Msg {
  const tools = (m.result as { tools?: { inputSchema?: Record<string, unknown>; execution?: { taskSupport?: string } }[] } | undefined)?.tools
  if (Array.isArray(tools)) for (const t of tools) { delete t.inputSchema?.$schema; if (t.execution?.taskSupport === 'forbidden') delete t.execution }
  return m
}

/** Server über einer beliebigen Leitung: gibt die Funktion zurück, die ankommende Nachrichten annimmt */
async function serve({ roots, shared, id, profil }: Job, post: (m: FromWorker) => void): Promise<(m: ToWorker) => void> {
  // Meldungen zu falschen Angaben auf Deutsch
  z.config(z.locales.de())
  // pdf.js lädt sonst eine zweite Datei nach, die es neben der gebündelten Datei nicht gibt
  onPdf(() => import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string).catch(() => undefined))
  const server = new McpServer({ name: 'boardlab', title: 'BoardLab', version: appVersion() }, { instructions: profil === 'pruefen' ? PRUEF_ANLEITUNG : INSTRUCTIONS(false) })
  const session = new Session()
  session.files = new Files(roots, true)
  session.client = () => server.server.getClientVersion()?.name
  session.step = text => post({ t: 'step', text })
  // Zusehen im BoardLab-Fenster: Während eines Werkzeugs höchstens alle 300 ms ein Stand (große Platinen seltener, damit das
  // Mitschicken die Rechnung nicht bremst), nach jedem Werkzeug immer der letzte. Ohne Zuschauer kostet es nichts.
  let shown: Board | null = null, due = 0, inRun = false
  const show = (b: Board | null, now: boolean) => {
    if (!b || b === shown || !Atomics.load(shared, WATCHED)) return
    const t = Date.now()
    if (!now && t < due) return
    try { post({ t: 'board', f: { doc: session.docs, name: b.name, parts: b.footprints.length, text: saveProject(b) }, ...(!now && inRun && team.on ? { base: team.version } : {}) }); shown = b } catch (e) { console.error('[BoardLab] Live-Ansicht:', e) }
    due = Date.now() + Math.max(300, 8 * (Date.now() - t))
  }
  // Stufe für die Leiste im Fenster: erst nach der Antwort und wenn kurz nichts mehr kommt. Dauert die Regelprüfung länger (große Platine), mit mehr Abstand.
  let later: NodeJS.Timeout | undefined, took = 0
  const stage = () => {
    clearTimeout(later)
    if (Atomics.load(shared, WATCHED)) later = setTimeout(() => { const t = Date.now(); try { post({ t: 'stage', n: session.liveStage() }) } catch (e) { console.error('[BoardLab] Stufe:', e) } took = Date.now() - t }, took > 300 ? 2000 : 120)
    later?.unref()
  }
  const kept = new Sitzung(session, id, appVersion())
  session.earlier = kept
  /** Der laufende Aufruf hat in EasyEDA etwas geändert: Er läuft zu Ende, und was er meldet, gilt */
  let firm = false
  session.hold = (step, open) => {
    // Erst melden, dann nachsehen: Der Haupt-Thread beendet nur, wenn er nichts gemeldet findet und der Abbruch schon eine Weile dasteht
    Atomics.store(shared, STEP, step ? 1 : 0); const n = Atomics.load(shared, RUNS)
    if (step && !firm && stopped(shared, n)) { Atomics.store(shared, STEP, 0); throw new Cancelled() }
    Atomics.store(shared, UNDONE, open ? 1 : 0)
    if (step && n && !firm) { firm = true; session.cancelled = () => false; post({ t: 'easy', n }) }
  }
  // Fragen an das Fenster stellt der Haupt-Thread, er hält die Leitung
  let q = 0
  const asked = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void }>()
  const team = new Mitarbeit(session, (op, a, ms = 30_000) => new Promise((res, rej) => { asked.set(++q, { res, rej }); post({ t: 'desk', q, op, a, ms }) }))
  kept.resume()
  session.onBoard = b => show(b, false)
  /** Nummer zu jedem Aufruf, bis seine Antwort hinausgeht */
  const calls = new Map<string | number, number>()
  session.form = formAsk(server)
  registerTools(server, session, {
    form: session.form, formDone: () => kept.save('ask_user'),
    only: onlyOf(profil), jobs: () => answerLimit(server.server.getClientVersion()?.name ?? '', profil === 'pruefen') > 0,
    feedback: true, news: rid => { const n = (rid !== undefined && calls.get(rid)) || 0; return n && stopped(shared, n) ? [] : [...kept.takeNews(), ...team.takeNews(), ...(session.easyNews?.(n) ?? [])] }, window: team,
    guard: async <T>(name: string, rid: string | number | undefined, run: () => T, changes: boolean, args?: unknown): Promise<Awaited<T>> => {
      const n = (rid !== undefined && calls.get(rid)) || 0
      let before = session.mark()
      Atomics.store(shared, RUNS, n); session.call = n
      firm = false; session.unheard = session.cancelled = () => stopped(shared, n); session.deadline = Date.now() + CALL_MS
      try {
        if (stopped(shared, n)) throw new Cancelled()
        // Im Fenster mitarbeiten: Was der Nutzer dort inzwischen geändert hat, gilt; warten auf ihn soll die Rechenzeit nicht aufbrauchen
        const ready = () => { before = session.mark(); session.deadline = Math.max(session.deadline, Date.now() + 25_000); if (stopped(shared, n)) throw new Cancelled() }
        await team.before(name, name === 'open_project' ? () => session.canOpen((args as { path?: unknown } | undefined)?.path) : undefined); ready()
        let out: Awaited<T>
        const go = async () => { inRun = true; try { return await run() } finally { inRun = false } }
        try { out = await go() } catch (e) { if (!(e instanceof NoProject) || !await team.needed(name)) throw e; ready(); out = await go() }
        // fertig geworden, aber nicht mehr gewollt: Der Stand bleibt, wie er war (Geschriebenes auf der Platte bleibt)
        if (!firm && stopped(shared, n) && session.board !== before.board) throw new Cancelled()
        return await team.after(name, changes, before, out)
      } catch (e) {
        // ganz oder gar nicht: Nach Abbruch oder Fehler steht die Platine wie vor dem Aufruf
        if (!(e instanceof NotTaken) && session.board !== before.board) session.reset(before)
        throw e
      } finally {
        session.unheard = session.cancelled = undefined; session.deadline = 0
        await team.settle()
        if (team.on) post({ t: 'calm' })
        // vor der Antwort: Was Claude als erledigt gemeldet bekommt, übersteht jeden Absturz
        kept.save(name)
        Atomics.store(shared, RUNS, 0)
      }
    }
  })
  registerPrompts(server, session)
  const transport: Transport = { start: async () => undefined, close: async () => undefined, send: async m => {
    if (!('method' in m)) { show(session.board, true); post({ t: 'saved', file: session.board && session.savedBoard === session.board ? session.file : '', ...(session.easyRound ? { round: session.easyRound } : {}) }) }
    if (!('method' in m) && m.id !== undefined) calls.delete(m.id)
    post({ t: 'msg', m: slim(m as Msg) })
    if (!('method' in m)) stage()
  } }
  await server.connect(transport)
  return m => {
    if ('t' in m && m.t === 'desk') { const w = asked.get(m.q); asked.delete(m.q); if (m.error) w?.rej(new Away(m.error.kind, m.error.message)); else w?.res(m.value); return }
    if (!('t' in m)) transport.onmessage?.(m as JSONRPCMessage)
    else if (m.t === 'call') { calls.set(m.m.id!, m.n); transport.onmessage?.(m.m as JSONRPCMessage) }
    else if (m.t === 'leave') session.easyEnd?.()
    else if (m.t === 'unread') session.easyUnread?.(m.n)
    else { shown = null; show(session.board, true); stage(); post({ t: 'saved', file: session.board && session.savedBoard === session.board ? session.file : '', ...(session.easyRound ? { round: session.easyRound } : {}) }) }
  }
}

function main() {
  const roots = rootsFrom(process.argv.slice(2)), id = sessionId(), { profil, unknown } = profilFrom(process.argv.slice(2))
  if (unknown) console.error(`[BoardLab] Das Profil „${unknown}" gibt es nicht, es gelten alle Werkzeuge. Möglich: pruefen, voll.`)
  /** by: abgebrochen von Claude (keine Antwort mehr) oder vom Nutzer im Fenster; held: wartet auf „Fortsetzen" */
  interface Call { name: string; token?: string | number; t0: number; beats: number; n: number; m: Msg; by?: 'claude' | 'nutzer'; /** das Ergebnis steht schon im Fenster: nicht mehr abzubrechen */ landed?: boolean; /** ändert gerade etwas in EasyEDA */ easy?: boolean; held?: NodeJS.Timeout; /** Zeitgrenze, nach der er als Auftrag weiterläuft */ late?: NodeJS.Timeout }
  /** laufende und wartende Werkzeugaufrufe in der Reihenfolge, in der sie ausgeführt werden */
  const open = new Map<string | number, Call>()
  /** zuletzt beantwortete Aufrufe: Ein Abbruch kann sich mit der Antwort kreuzen, das Programm verwirft sie dann */
  const sent = new Map<string | number, number>()
  const out = (m: object) => wire(JSON.stringify({ jsonrpc: '2.0', ...m }))
  const RESTART = 'boardlab-neustart'
  let hello: Msg | null = null, step = '', deaths: number[] = [], ended = false, runs = 0, seq = 0
  let send: (m: ToWorker) => void = () => undefined, kill: () => void = () => undefined
  const shared = newShared(), job: Job = { roots, shared, id, profil }
  const live = new LiveSender(liveFile(), on => {
    Atomics.store(shared, WATCHED, on ? 1 : 0)
    if (on) send({ t: 'show' })
    // Fenster zu: Niemand könnte mehr fortsetzen. Weiter geht es trotzdem erst, wenn Claude den Nutzer gefragt hat
    else dropHold()
  })
  live.sid = id
  // nicht weitervererben: Ein von hier geöffnetes BoardLab gehört nicht zu diesem Eintrag
  live.via = process.env[VIA] ?? ''; delete process.env[VIA]
  const user = new Zurufe({ got: ids => live.got(ids), told: () => keepHold(id, '') })
  const busy = () => [...open.values()].some(c => !c.by && !c.held)

  /** Aufrufe, deren Programm schon eine Auftragsnummer hat: Das Ergebnis bleibt liegen, bis get_result es holt */
  const jobs = new Jobs<Msg['result']>(), jobOf = new Map<string | number, string>()
  /** Antwort auf einen Werkzeugaufruf, mit dem Vermerk über Zurufe des Nutzers */
  const answer = (m: Msg) => {
    const late = m.id !== undefined ? jobOf.get(m.id) : undefined
    if (late) { jobOf.delete(m.id!); jobs.done(late, m.result ?? { isError: true, content: [{ type: 'text', text: JSON.stringify(m.error ?? 'ohne Ergebnis') }] }); return }
    const r = m.result as { content?: object[] } | undefined, hint = user.hint()
    if (hint && Array.isArray(r?.content)) r.content.push({ type: 'text', text: hint })
    wire(JSON.stringify(m))
  }
  const fail = (rid: string | number, text: string) => answer({ jsonrpc: '2.0', id: rid, result: { isError: true, content: [{ type: 'text', text }] } } as Msg)
  /** Das Programm bräche den Aufruf bald ab: Auftragsnummer schicken und weiterrechnen */
  const handOver = (rid: string | number) => {
    const c = open.get(rid); if (!c || c.by || jobOf.has(rid)) return
    if (c.held) { c.late = setTimeout(() => handOver(rid), 1000); return }
    const job = jobs.open(c.name, c.t0); c.token = undefined
    answer({ jsonrpc: '2.0', id: rid, result: { content: [{ type: 'text', text: JSON.stringify(jobs.ticket(job)) }] } } as Msg); jobOf.set(rid, job)
  }
  const done = () => { if (!busy()) step = ''; live.tell({ step, running: busy() }); if (ended && !open.size) quit() }

  // ---------- gemeinsame Arbeit im Fenster ----------
  const opener = new Opener(join(sessionsDir(), id, 'geoeffnet'))
  /** Fragen an das Fenster, die ein Abbruch beendet; landing = Ergebnis oder Speichern ist unterwegs, das bricht niemand mehr ab */
  const waiting = new Set<() => void>()
  let landing = 0
  const joinWindow = async (a: { soft: boolean; tool: string; wait: number; swap?: boolean; launch?: boolean; force?: boolean }, stop: () => boolean): Promise<Joined> => {
    live.look(); await live.settled(1500)
    let started = false, why = ''
    if (a.launch && !live.watched) {
      const r = opener.start(a.force); if ('why' in r) why = r.why
      else {
        started = true; step = 'BoardLab geht auf'; live.tell({ step })
        for (const until = Date.now() + OPEN_MS; Date.now() < until && !live.watched && !stop();) { await new Promise(r => setTimeout(r, 250)); live.look() }
        if (live.watched) opener.arrived(); else why = 'es hat sich nicht gemeldet'
      }
    }
    // Abgebrochen, während das Fenster aufging: niemanden mehr fragen
    if (stop()) return { state: 'keins', free: false, name: '' }
    if (!a.soft && live.canJoin) { step = 'wartet auf das BoardLab-Fenster'; live.tell({ step }) }
    const r = await live.join({ soft: a.soft, tool: a.tool, wait: a.wait, ...(a.swap ? { swap: true } : {}) }).finally(() => { step = ''; live.tell({ step }) })
    return r ? { ...r, ...(started ? { started } : {}) } : { state: live.watched ? 'alt' : 'keins', free: false, name: '', ...(why ? { why } : {}) }
  }
  const askWindow = (m: Extract<FromWorker, { t: 'desk' }>) => {
    if (m.op === 'leave') { const to = send, x = m.a as { swap?: boolean; held?: boolean }; void (x.swap ? live.unswap(!!x.held) : live.leave()).finally(() => to({ t: 'desk', q: m.q, value: {} })); return }
    const to = send, firm = m.op === 'put' || m.op === 'save', at = Atomics.load(shared, RUNS)
    let over = false
    const say = (x: { value?: unknown; error?: { kind: Away['kind']; message: string } }) => { if (over) return; over = true; waiting.delete(stop); to({ t: 'desk', q: m.q, ...x }) }
    const stop = () => { say({ error: { kind: 'stop', message: 'Abgebrochen.' } }); const j = m.a as { soft?: boolean; swap?: boolean }; if (m.op === 'join' && !j.soft) void (j.swap ? live.unswap(true) : live.leave()) }
    if (firm) landing++; else waiting.add(stop)
    void (m.op === 'join' ? joinWindow(m.a as Parameters<typeof joinWindow>[0], () => over) : live.ask(m.op, m.a, m.ms)).then(value => {
      if (firm && value && typeof value === 'object' && ('version' in value || 'file' in value)) for (const c of open.values()) if (c.n === at) c.landed = true
      say({ value })
    }, (e: Error) => say({ error: { kind: e instanceof DeskError ? e.kind : 'fail', message: e.message } })).finally(() => { if (firm) landing-- })
  }

  /** Formulare beim Nutzer (askForm.ts) */
  const forms = new FormIds()
  const receive = (m: FromWorker) => {
    if (m.t === 'step') { step = m.text; live.tell({ step }); return }
    if (m.t === 'board') { live.board({ ...m.f, doc: runs * 1e6 + m.f.doc }, m.base); return }
    if (m.t === 'calm') { live.calm(); return }
    if (m.t === 'easy') { for (const c of open.values()) if (c.n === m.n) c.landed = c.easy = true; return }
    if (m.t === 'stage') { live.tell({ stage: m.n }); return }
    if (m.t === 'desk') { askWindow(m); return }
    if (m.t === 'saved') { live.tell({ saved: m.file, round: m.round }); return }
    if (m.t !== 'msg' || m.m.id === RESTART) return
    if (m.m.method) { const x = forms.out(m.m); if (x) wire(JSON.stringify(x)); return }
    const c = m.m.id !== undefined ? open.get(m.m.id) : undefined
    if (!c) { wire(JSON.stringify(m.m)); return }
    open.delete(m.m.id!); clearTimeout(c.late)
    sent.delete(m.m.id!); sent.set(m.m.id!, c.n); if (sent.size > 50) sent.delete(sent.keys().next().value!)
    if (c.by === 'nutzer' && !c.landed) fail(m.m.id!, stoppedText(c.name)); else if (c.by !== 'claude') answer(m.m)
    done()
  }
  const stoppedText = (name: string) => `${name} wurde vom Nutzer im BoardLab-Fenster angehalten. Die Platine steht wie vor diesem Aufruf. Jetzt nichts weiter ändern: mit get_user_feedback (wait_s 40) auf seinen Hinweis warten oder ihn im Gespräch fragen.`

  /** Aufruf abbrechen. Hört die Rechnung nicht gleich auf, endet der Arbeits-Thread; der neue öffnet den Stand davor. */
  const cancel = (rid: string | number, by: 'claude' | 'nutzer') => {
    const c = open.get(rid), n = c?.n ?? sent.get(rid)
    // Erst die Nummer, dann die Nachricht: Wird der Aufruf dazwischen fertig, sieht er eines von beiden
    if (by === 'claude' && n) { sent.delete(rid); Atomics.store(shared, STOPS + n % STOP_SLOTS, n); send({ t: 'unread', n }) }
    if (!c || c.by) return
    if (c.held) { clearTimeout(c.held); open.delete(rid); if (by === 'nutzer') fail(rid, user.refusal(c.name)); done(); return }
    // wartet auf den Nutzer, nicht auf eine Rechnung: gleich antworten und das Formular zurückziehen
    if (c.name === 'ask_user') { open.delete(rid); send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: rid } } as Msg); if (by === 'nutzer') fail(rid, 'ask_user: Der Nutzer hat im BoardLab-Fenster angehalten, das Formular ist zurückgezogen und nicht beantwortet. Mit get_user_feedback (wait_s 40) warten oder ihn im Gespräch fragen.'); done(); return }
    c.by = by
    // Das Programm hat schon eine Auftragsnummer: Unter ihr muss der Abbruch stehen, sonst hieße es dort für immer „rechnet"
    const job = by === 'claude' ? jobOf.get(rid) : undefined; if (job) { jobOf.delete(rid); jobs.done(job, { isError: true, content: [{ type: 'text', text: `${c.name} (Auftrag ${job}) wurde abgebrochen, es gibt kein Ergebnis.${c.easy ? ' Was in EasyEDA schon angefangen war, bringt BoardLab zu Ende: easyeda_project mit action "status" nennt den Stand.' : c.landed ? ' Die Änderung stand da schon im Fenster: mit project_summary nachsehen.' : ''}` }] }) }
    Atomics.store(shared, STOPS + c.n % STOP_SLOTS, c.n)
    live.tell({ running: busy(), step: '' })
    // Wartet er nur auf das Fenster (Zustimmung, Stand), endet das gleich
    if (Atomics.load(shared, RUNS) === c.n) for (const w of [...waiting]) w()
    const run = runs, t0 = Date.now(), timer = setInterval(() => {
      if (run !== runs || !open.has(rid)) { clearInterval(timer); return }
      // Wartet er noch hinter einem anderen Aufruf, beginnt er gar nicht erst. Mitten in einer Änderung in EasyEDA nie: Dort bliebe sonst eine halbe Platine zurück
      if (!landing && !Atomics.load(shared, STEP) && Atomics.load(shared, RUNS) === c.n && Date.now() - t0 >= GRACE_MS) { clearInterval(timer); kill() }
    }, 50)
  }
  const forward = (c: Call) => { c.held = undefined; c.t0 = Date.now(); send({ t: 'call', n: c.n, m: c.m }) }
  const setHold = (on: '' | 'pause' | 'stop') => {
    if (on === user.hold) return
    user.setHold(on); live.tell({ hold: on }); keepHold(id, on)
    if (on === 'stop') { for (const rid of [...open.keys()]) cancel(rid, 'nutzer') }
    if (!on) for (const c of [...open.values()]) if (c.held) { clearTimeout(c.held); forward(c) }
    live.tell({ running: busy() })
  }
  const dropHold = () => {
    if (!user.close()) return
    live.tell({ hold: '' })
    const held = [...open].filter(([, c]) => c.held), texts = user.leftText(held.map(([, c]) => c.name))
    held.forEach(([rid, c], i) => { clearTimeout(c.held); open.delete(rid); fail(rid, texts[i]) })
    live.tell({ running: busy() })
  }
  // Angehalten bleibt angehalten, auch wenn der Server dazwischen neu startet – außer es sieht niemand mehr zu, der fortsetzen könnte
  const was = keptHold(id)
  if (was) { setHold(was); setTimeout(() => { if (!live.watched) dropHold() }, 15_000).unref() }
  live.order = m => { if (m.t === 'note') user.add(m.note); else setHold(m.on) }

  const start = (again: boolean) => {
    const wait: ToWorker[] = []
    runs++
    let ready = false, over = false, planned = false
    send = m => { wait.push(m) }
    const go = (f: (m: ToWorker) => void) => { send = f; if (again && hello) { f({ ...hello, id: RESTART }); f({ jsonrpc: '2.0', method: 'notifications/initialized' } as Msg) } for (const m of wait.splice(0)) f(m) }
    /** ohne Arbeits-Thread: im Haupt-Thread, dann ohne Fortschrittsmeldung */
    const here = (why: string) => { over = true; kill = () => undefined; console.error('[BoardLab] kein Arbeits-Thread: ' + why); void serve(job, receive).then(go, e => { console.error(e); process.exit(1) }) }
    let w: Worker
    // Bündel als CommonJS kennt import.meta.url nicht – dann gilt die gestartete Datei
    let file = process.argv[1]; try { if (import.meta.url) file = fileURLToPath(import.meta.url) } catch { /* CommonJS */ }
    try { w = new Worker(file, { workerData: { boardlabMcp: job }, stdout: true, name: 'boardlab-mcp' }) } catch (e) { here((e as Error).message); return }
    kill = () => { planned = true; void w.terminate() }
    w.stdout.on('data', d => process.stderr.write(d))
    w.on('message', (m: FromWorker) => { if (m.t === 'ready') { ready = true; go(x => w.postMessage(x)) } else if (!over) receive(m) })
    let why = ''
    w.on('error', e => { why = (e as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'der Speicher reicht nicht' : (e as Error).message; console.error('[BoardLab] Arbeits-Thread:', e) })
    w.on('exit', code => {
      if (over) return
      over = true; live.calm()
      // Antworten auf Formulare des alten Threads passen zu keiner Frage des neuen
      for (const x of forms.drop()) wire(JSON.stringify(x))
      if (!ready && !planned) { here(why || 'Ende mit Code ' + code); return }
      // Nur der laufende Aufruf ist betroffen; die dahinter hatten noch nicht begonnen und kommen noch einmal
      const at = Atomics.exchange(shared, RUNS, 0), again: Call[] = []; Atomics.store(shared, STEP, 0); Atomics.store(shared, UNDONE, 0)
      for (const [rid, c] of [...open]) {
        if (c.held) continue
        if (c.by || c.n === at) open.delete(rid)
        if (c.by === 'nutzer') fail(rid, stoppedText(c.name))
        else if (!c.by && c.n === at) fail(rid, `${c.name} ist abgebrochen (${why || 'Code ' + code}). Der Rechenteil wurde neu gestartet, ${c.easy ? 'die Änderung in EasyEDA ist womöglich nur halb geschehen: easyeda_project mit action "status" nennt den Stand und den Weg zurück.' : 'die Platine steht wie vor diesem Aufruf.'} Denselben Aufruf nicht unverändert wiederholen, sondern kleiner fassen (z. B. weniger Netze oder Durchläufe).`)
        else if (!c.by) again.push(c)
      }
      done()
      if (ended && !open.size) return
      if (!planned) {
        deaths = [...deaths.filter(t => Date.now() - t < 60_000), Date.now()]
        if (deaths.length > 3) { console.error('[BoardLab] zu viele Abstürze, Server beendet'); process.exit(1) }
      }
      start(true)
      for (const c of again) forward(c)
    })
  }
  start(false)
  keepAlive(id); setTimeout(() => { try { tidy() } catch (e) { console.error('[BoardLab] Aufräumen:', e) } }, 5000).unref()
  setInterval(() => { if (hello) live.look() }, 2000).unref()

  // Lebenszeichen bei langen Rechnungen – nur, wenn der Aufrufer es wünscht (progressToken)
  const beat = Math.max(20, Number(process.env.BOARDLAB_MCP_BEAT) || 2500)
  setInterval(() => {
    const now = Date.now()
    for (const c of open.values()) if (c.token !== undefined && !c.by && now - c.t0 > beat * 0.8) out({ method: 'notifications/progress', params: { progressToken: c.token, progress: ++c.beats, message: c.held ? `${c.name} wartet: Der Nutzer hat pausiert` : `${c.name} rechnet seit ${Math.round((now - c.t0) / 1000)} s${step ? ' – ' + step : ''}` } })
  }, beat).unref()

  /** laufende get_user_feedback: Wird eines abgebrochen, bleiben die Hinweise für das nächste liegen */
  const waits = new Map<string | number, AbortController>()
  const call = (m: Msg) => {
    const rid = m.id!, name = String(m.params?.name ?? 'Werkzeug')
    if (name === 'get_user_feedback') {
      const s = Number((m.params as { arguments?: { wait_s?: unknown } }).arguments?.wait_s ?? 0), t = setInterval(() => out({ method: 'notifications/progress', params: { progressToken: m.params?._meta?.progressToken, progress: ++beats, message: 'wartet auf den Nutzer' } }), beat)
      let beats = 0
      if (m.params?._meta?.progressToken === undefined) clearInterval(t)
      const off = new AbortController(); waits.set(rid, off)
      void user.feedback(Number.isFinite(s) ? Math.max(0, Math.min(40, s)) : 0, off.signal).then(r => { clearInterval(t); waits.delete(rid); if (r) out({ id: rid, result: { content: [{ type: 'text', text: JSON.stringify(r) }] } }) })
      return
    }
    if (name === 'get_result') {
      const a = (m.params as { arguments?: { job?: unknown; wait_s?: unknown; cancel?: unknown } }).arguments, s = Number(a?.wait_s ?? 40), off = new AbortController(), key = String(a?.job ?? '').trim().toUpperCase()
      if (a?.cancel === true) for (const [call, j] of [...jobOf]) if (j === key) cancel(call, 'claude')
      waits.set(rid, off)
      void jobs.take(String(a?.job ?? ''), 1000 * (Number.isFinite(s) ? Math.max(0, Math.min(40, s)) : 40), off.signal).then(r => { waits.delete(rid); if (off.signal.aborted) return; out({ id: rid, result: 'result' in r ? r.result : 'error' in r ? { isError: true, content: [{ type: 'text', text: r.error }] } : { content: [{ type: 'text', text: JSON.stringify(r.info) }] } }) })
      return
    }
    const c: Call = { name, token: m.params?._meta?.progressToken, t0: Date.now(), beats: 0, n: ++seq, m }
    live.look()
    if (user.left) { fail(rid, user.leftText([name])[0]); return }
    if (user.hold === 'stop') { fail(rid, user.refusal(name)); return }
    open.set(rid, c)
    const limit = answerLimit(live.who, profil === 'pruefen'); if (limit) c.late = setTimeout(() => handOver(rid), limit)
    if (user.hold) { c.held = setTimeout(() => { open.delete(rid); fail(rid, user.refusal(name)); done() }, HOLD_MS); return }
    live.tell({ tool: name, running: true })
    forward(c)
  }
  const take = (line: string) => {
    if (!line.trim()) return
    let j: unknown
    try { j = JSON.parse(line) } catch { console.error('[BoardLab] unlesbare Zeile übergangen (' + line.length + ' Zeichen)'); return }
    for (const m of (Array.isArray(j) ? j : [j]) as Msg[]) {
      if (!m || typeof m !== 'object') continue
      if (m.method === 'ping' && m.id !== undefined) { out({ id: m.id, result: {} }); continue }
      if (m.method === 'initialize') { hello = m; live.who = String(m.params?.clientInfo?.name ?? ''); live.look() }
      // abgebrochene Aufrufe beantwortet der Server nicht mehr und nimmt zurück, was sie schon geändert haben
      if (m.method === 'notifications/cancelled') { const rid = (m.params as { requestId?: string | number } | undefined)?.requestId ?? ''; waits.get(rid)?.abort(); cancel(rid, 'claude'); continue }
      // Antwort auf ein Formular: nur, wenn es noch gilt
      if (!m.method && m.id !== undefined) { const x = forms.back(m); if (x) send(x); continue }
      if (m.method === 'tools/call' && m.id !== undefined) call(m); else send(m)
    }
  }
  const dec = new StringDecoder('utf8')
  let buf = '', skip = false
  process.stdin.on('data', (d: Buffer) => {
    buf += dec.write(d)
    // Rest einer verworfenen Zeile: bis zu ihrem Ende überlesen, sonst gälte er als eigene Nachricht
    if (skip) { const i = buf.indexOf('\n'); if (i < 0) { buf = ''; return } buf = buf.slice(i + 1); skip = false }
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const l = buf.slice(0, i); buf = buf.slice(i + 1); take(l) }
    if (buf.length > 64e6) { console.error('[BoardLab] Zeile zu lang, verworfen'); buf = ''; skip = true }
  })
  // Claude beendet die Verbindung: laufende Aufrufe (Speichern) noch höchstens 5 s zu Ende führen, dann schließen
  let leaving = false
  const undone = () => Atomics.load(shared, STEP) || Atomics.load(shared, UNDONE), stays = () => { if (live.via === VIA_HTTP) out({ method: 'notifications/boardlab/bleibt' }) }
  const quit = () => {
    if (leaving) return
    leaving = true
    // Nur ein ordentliches Ende räumt auf und verabschiedet sich; wird der Server beendet, bleibt die Sitzung zum Fortsetzen liegen
    const bye = () => void live.close().finally(() => { closeSession(id); process.exit(0) })
    if (!undone()) return bye()
    stays()
    for (const c of open.values()) Atomics.store(shared, STOPS + c.n % STOP_SLOTS, c.n)
    send({ t: 'leave' }); const t0 = Date.now(), t = setInterval(() => { if (undone() && Date.now() - t0 < HEAL_MS) return; clearInterval(t); bye() }, 100)
  }
  const stop = () => { if (ended) return; ended = true; if (undone()) stays(); for (const [rid, c] of [...open]) if (c.held) { clearTimeout(c.held); open.delete(rid) } if (!open.size) quit(); else setTimeout(quit, 5000) }
  process.stdin.on('end', stop); process.stdin.on('close', stop); process.stdout.on('error', stop)
  process.on('uncaughtException', e => console.error('[BoardLab]', e)); process.on('unhandledRejection', e => console.error('[BoardLab]', e))
  console.error(`[BoardLab] MCP-Server ${appVersion()} bereit, Ordner: ${roots.join('; ')}`)
}

const job = (workerData as { boardlabMcp?: Job } | null)?.boardlabMcp
if (!isMainThread && parentPort && job) {
  const port = parentPort, early: ToWorker[] = []
  let take = (m: ToWorker) => { early.push(m) }
  port.on('message', (m: ToWorker) => take(m))
  process.on('unhandledRejection', e => console.error('[BoardLab]', e))
  void serve(job, m => port.postMessage(m)).then(f => { take = f; for (const m of early.splice(0)) f(m); port.postMessage({ t: 'ready' }) }, e => { console.error('[BoardLab] Start gescheitert:', e); process.exit(1) })
} else main()
