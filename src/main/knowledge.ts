// Wissensbasis im Hauptprozess: liegt in userData/wissen/wissen.json (übersteht Updates), wird beim Start mit dem
// mitgelieferten Grundwissen und der Hilfe abgeglichen, nimmt eigene Unterlagen und Korrekturen auf und lernt im
// Hintergrund mit dem lokalen Modell (learn.ts). Die Oberfläche bekommt Fortschritt über „wissen:progress".
import { app, ipcMain, type BrowserWindow } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { EMBED_MODEL, Knowledge, chunkPlain, contextBlock, ollamaEmbedder, sha, type Embedder } from '../assistant/knowledge'
import { packDocs, packVersion, helpDocs } from '../assistant/knowledgeSources'
import { learn, type LearnMode, type LearnProgress } from '../assistant/learn'
import { findServer, localFetch, parseChoice } from '../assistant/local'
import { findOllama, pullModel } from '../assistant/ollamaSetup'
import { assertOnline } from '../net/offline'
import { forgetLearned, knowledgeFile, learnKey, learnedFor, learnedView, ownDocId } from './knowledgeStore'

export interface KnowledgeService {
  /** Fundstellen für eine Frage im Chat (leer, wenn nichts passt); who = Modell, das antwortet */
  context: (q: string, who?: { server: string; model: string }) => Promise<string>
  search: (q: string, k?: number) => Promise<{ title: string; source: string; text: string }[]>
  remember: (title: string, text: string) => Promise<string>
}

export function setupKnowledge(getWin: () => BrowserWindow | null, localUrl: () => string | undefined): KnowledgeService {
  const dir = join(app.getPath('userData'), 'wissen'), file = knowledgeFile(join(dir, 'wissen.json'))
  mkdirSync(dir, { recursive: true })
  const kb = new Knowledge(file.load())
  let saveTimer: NodeJS.Timeout | null = null
  const saveNow = () => {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
    if (file.save(kb.st)) kb.refresh()
  }
  /** Was ein anderes Fenster gespeichert hat, gilt auch hier */
  const catchUp = () => { try { if (file.pull(kb.st)) kb.refresh() } catch (e) { console.error('Wissensbasis lesen:', e) } }
  const save = () => { saveTimer ??= setTimeout(() => { try { saveNow() } catch (e) { console.error('Wissensbasis speichern:', e) } }, 400) }
  // Hilfe und Grundwissen auf Programmstand bringen (nur Text; Vektoren rechnet das Anlernen)
  const builtin = { grund: kb.syncBuiltin(packDocs(), 'grund'), hilfe: kb.syncBuiltin(helpDocs(), 'hilfe') }
  if (builtin.grund.added.length + builtin.grund.changed.length + builtin.grund.removed.length + builtin.hilfe.added.length + builtin.hilfe.changed.length) save()

  // Einbettung nur, wenn das Suchmodell in Ollama auf diesem Rechner vorhanden ist; embedAt = dessen Adresse, '' = nicht da
  let embedAt: string | null = null
  const checkEmbed = async () => {
    let at = ''
    try {
      const o = await findOllama(localUrl())
      const j = o && await (await localFetch(fetch, o.base + '/api/tags', { signal: AbortSignal.timeout(5000) })).json() as { models?: { name: string }[] }
      if (o && j && j.models?.some(m => m.name.startsWith(EMBED_MODEL))) at = o.base
    } catch { /* nicht erreichbar */ }
    embedAt = at
    return !!at
  }
  /** ms: je Anfrage; für eine Suche im Gespräch kurz – hängt Ollama, geht es mit der Wortsuche weiter */
  const embedder = (ms?: number): Embedder | undefined => embedAt && kb.st.embedModel ? ollamaEmbedder(embedAt, EMBED_MODEL, fetch, undefined, ms) : undefined
  const find = (q: string, k: number) => { catchUp(); return kb.search(q, k, embedder(20000)) }
  void checkEmbed()

  const send = (ch: string, p: unknown) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, p) }
  let job: { ctl: AbortController; key: string; last: LearnProgress | null } | null = null

  const stateFor = async () => {
    await checkEmbed(); catchUp()
    const ver = packVersion()
    return {
      stats: kb.stats(), embedAvailable: embedAt === null ? null : !!embedAt, embedModel: EMBED_MODEL,
      own: Object.entries(kb.st.docs).filter(([, d]) => d.source === 'eigen' || d.source === 'korrektur').map(([id, d]) => ({ id, title: d.title, source: d.source, at: d.at, chunks: kb.st.chunks.filter(c => c.doc === id).length })).sort((a, b) => b.at.localeCompare(a.at)),
      pack: { version: ver, docs: Object.values(kb.st.docs).filter(d => d.source === 'grund').length, quiz: packDocs().reduce((a, d) => a + d.quiz.length, 0) },
      learned: Object.fromEntries(Object.entries(learnedView(kb.st.learned)).map(([k, l]) => [k, { ...l, outdated: l.pack !== ver, fresh: kb.freshSince(l.at).length }])),
      running: job && !job.ctl.signal.aborted ? { key: job.key, ...job.last } : null,
      last: job?.last ? { key: job.key, ...job.last } : null
    }
  }
  ipcMain.handle('wissen:state', stateFor)

  ipcMain.handle('wissen:learn', async (_e, choice: string, mode: LearnMode) => {
    const pick = parseChoice(choice), server = pick && await findServer(pick.server, localUrl())
    if (!pick || !server) return { ok: false, error: 'Kein lokales Modell gewählt.' }
    if (!['kurz', 'gruendlich', 'dauer'].includes(mode)) return { ok: false, error: 'Unbekannte Art.' }
    if (job && !job.ctl.signal.aborted) return { ok: false, error: 'Es wird schon angelernt.' }
    const key = learnKey(server.id, pick.model), ctl = new AbortController(), me = job = { ctl, key, last: null as LearnProgress | null }
    const emit = (p: LearnProgress) => { me.last = p; send('wissen:progress', { key, ...p }) }
    void (async () => {
      try {
        // Vektoren rechnen (bei „gründlich"/„Dauerlauf" alle neu), wenn das Suchmodell da ist
        if (await checkEmbed()) {
          const e = ollamaEmbedder(embedAt!, EMBED_MODEL, fetch, ctl.signal)
          emit({ model: pick.model, mode, state: 'läuft', phase: 'Wissensbasis wird durchsuchbar gemacht …', round: 0, done: 0, total: 0, elapsed: 0, eta: null, first: { ok: 0, total: 0 }, ok: 0, learnedNow: 0, anchors: kb.stats().anchors, recent: [] })
          await kb.embed(e, EMBED_MODEL, (d, t) => emit({ model: pick.model, mode, state: 'läuft', phase: `Wissensbasis wird durchsuchbar gemacht: ${d} von ${t} Abschnitten`, round: 0, done: d, total: t, elapsed: 0, eta: null, first: { ok: 0, total: 0 }, ok: 0, learnedNow: 0, anchors: kb.stats().anchors, recent: [] }), mode !== 'kurz', ctl.signal)
          saveNow()
        }
        if (server.kind === 'ollama') await localFetch(fetch, server.base + '/api/generate', { method: 'POST', body: JSON.stringify({ model: pick.model, prompt: '', keep_alive: '30m' }), signal: ctl.signal }).then(r => r.text()).catch(() => '')
        const prev = learnedFor(kb.st.learned, server.id, pick.model)
        await learn({
          kb, quiz: packDocs().flatMap(d => d.quiz), fresh: kb.freshSince(prev?.at), mode, server, model: pick.model, key,
          ...(embedder() ? { embedder: ollamaEmbedder(embedAt!, EMBED_MODEL, fetch, ctl.signal) } : {}),
          ...(prev ? { prev } : {}), pack: packVersion(), signal: ctl.signal, save: saveNow
        }, emit)
      } catch (e) {
        emit({ model: pick.model, mode, state: ctl.signal.aborted ? 'abgebrochen' : 'fehler', phase: '', round: 0, done: 0, total: 0, elapsed: 0, eta: null, first: { ok: 0, total: 0 }, ok: 0, learnedNow: 0, anchors: 0, recent: [], message: ctl.signal.aborted ? 'Abgebrochen.' : (e as Error).message })
      } finally { if (job === me) ctl.abort() }
    })()
    return { ok: true }
  })
  ipcMain.handle('wissen:stop', () => { job?.ctl.abort() })

  // Suchmodell laden (274 MB) – der Nutzer klickt dafür im Dialog
  let pull: AbortController | null = null
  ipcMain.handle('wissen:pullEmbed', async () => {
    pull?.abort(); const ctl = pull = new AbortController()
    try {
      assertOnline('Das Suchmodell müsste geladen werden')
      const o = await findOllama(localUrl())
      if (!o) return { ok: false, error: 'Ollama läuft nicht – bitte zuerst starten.' }
      await pullModel(EMBED_MODEL, p => send('wissen:pull', p), ctl.signal, o.base); await checkEmbed(); return { ok: true }
    }
    catch (e) { return { ok: false, error: ctl.signal.aborted ? 'Abgebrochen.' : (e as Error).message } }
    finally { if (pull === ctl) pull = null }
  })

  const addOwn = async (title: string, text: string, source: 'eigen' | 'korrektur') => {
    const t = String(text).slice(0, 2_000_000).trim()
    if (!t) throw new Error('Kein Text.')
    const id = ownDocId(kb.st.docs, source, String(title), t)
    kb.put(id, source, String(title).slice(0, 200) || 'Ohne Titel', sha(t), chunkPlain(id, String(title).slice(0, 200), t, source))
    const e = embedder()
    if (e) await kb.embed(e, EMBED_MODEL).catch(() => {})
    saveNow()
    return id
  }
  ipcMain.handle('wissen:add', async (_e, title: string, text: string) => {
    try { const id = await addOwn(title, text, 'eigen'); return { ok: true, id, chunks: kb.st.chunks.filter(c => c.doc === id).length } } catch (e) { return { ok: false, error: (e as Error).message } }
  })
  ipcMain.handle('wissen:correct', async (_e, question: string, answer: string, correction: string) => {
    const q = String(question).slice(0, 1000), c = String(correction).slice(0, 4000)
    if (!c.trim()) return { ok: false, error: 'Keine Korrektur.' }
    const text = `Frage: ${q}\nRichtig ist: ${c}` + (answer ? `\n(Die frühere Antwort des Assistenten war falsch oder ungenau: ${String(answer).replace(/\s+/g, ' ').slice(0, 400)})` : '')
    try { const id = await addOwn(q.slice(0, 80) || 'Korrektur', text, 'korrektur'); return { ok: true, id } } catch (e) { return { ok: false, error: (e as Error).message } }
  })
  ipcMain.handle('wissen:remove', (_e, id: string) => { if (kb.st.docs[id] && ['eigen', 'korrektur'].includes(kb.st.docs[id].source)) { kb.remove(id); saveNow() } })
  ipcMain.handle('wissen:search', async (_e, q: string) => (await find(String(q), 6)).map(h => ({ title: h.chunk.title, source: h.chunk.source, text: h.chunk.text.slice(0, 600), score: Math.round(h.score * 1e4) / 1e4 })))
  ipcMain.handle('wissen:forget', (_e, model: string) => { forgetLearned(kb.st.learned, String(model)); saveNow() })
  app.on('will-quit', () => { job?.ctl.abort(); pull?.abort(); if (saveTimer) saveNow() })

  return {
    context: async (q, who) => contextBlock(await find(q, (who && learnedFor(kb.st.learned, who.server, who.model)?.k) || 4)),
    search: async (q, k = 5) => (await find(q, k)).map(h => ({ title: h.chunk.title, source: h.chunk.source, text: h.chunk.text })),
    remember: async (title, text) => { await addOwn(title, text, 'eigen'); return title }
  }
}
