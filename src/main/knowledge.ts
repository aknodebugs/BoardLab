// Wissensbasis im Hauptprozess: liegt in userData/wissen/wissen.json (übersteht Updates), wird beim Start mit dem
// mitgelieferten Grundwissen und der Hilfe abgeglichen und nimmt eigene Unterlagen und Korrekturen auf.
import { app, ipcMain } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Knowledge, chunkPlain, sha } from '../assistant/knowledge'
import { packDocs, helpDocs } from '../assistant/knowledgeSources'
import { knowledgeFile, ownDocId } from './knowledgeStore'

export interface KnowledgeService {
  search: (q: string, k?: number) => { title: string; source: string; text: string }[]
}

export function setupKnowledge(): KnowledgeService {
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
  // Hilfe und Grundwissen auf Programmstand bringen
  const builtin = { grund: kb.syncBuiltin(packDocs(), 'grund'), hilfe: kb.syncBuiltin(helpDocs(), 'hilfe') }
  if (builtin.grund.added.length + builtin.grund.changed.length + builtin.grund.removed.length + builtin.hilfe.added.length + builtin.hilfe.changed.length + builtin.hilfe.removed.length) save()

  const find = (q: string, k: number) => { catchUp(); return kb.search(q, k) }

  ipcMain.handle('wissen:state', () => {
    catchUp()
    return {
      stats: kb.stats(),
      own: Object.entries(kb.st.docs).filter(([, d]) => d.source === 'eigen' || d.source === 'korrektur').map(([id, d]) => ({ id, title: d.title, source: d.source, at: d.at, chunks: kb.st.chunks.filter(c => c.doc === id).length })).sort((a, b) => b.at.localeCompare(a.at))
    }
  })

  const addOwn = (title: string, text: string, source: 'eigen' | 'korrektur') => {
    const t = String(text).slice(0, 2_000_000).trim()
    if (!t) throw new Error('Kein Text.')
    const id = ownDocId(kb.st.docs, source, String(title), t)
    kb.put(id, source, String(title).slice(0, 200) || 'Ohne Titel', sha(t), chunkPlain(id, String(title).slice(0, 200), t, source))
    saveNow()
    return id
  }
  ipcMain.handle('wissen:add', (_e, title: string, text: string) => {
    try { const id = addOwn(title, text, 'eigen'); return { ok: true, id, chunks: kb.st.chunks.filter(c => c.doc === id).length } } catch (e) { return { ok: false, error: (e as Error).message } }
  })
  ipcMain.handle('wissen:correct', (_e, question: string, answer: string, correction: string) => {
    const q = String(question).slice(0, 1000), c = String(correction).slice(0, 4000)
    if (!c.trim()) return { ok: false, error: 'Keine Korrektur.' }
    const text = `Frage: ${q}\nRichtig ist: ${c}` + (answer ? `\n(Die frühere Antwort des Assistenten war falsch oder ungenau: ${String(answer).replace(/\s+/g, ' ').slice(0, 400)})` : '')
    try { const id = addOwn(q.slice(0, 80) || 'Korrektur', text, 'korrektur'); return { ok: true, id } } catch (e) { return { ok: false, error: (e as Error).message } }
  })
  ipcMain.handle('wissen:remove', (_e, id: string) => { if (kb.st.docs[id] && ['eigen', 'korrektur'].includes(kb.st.docs[id].source)) { kb.remove(id); saveNow() } })
  ipcMain.handle('wissen:search', (_e, q: string) => find(String(q), 6).map(h => ({ title: h.chunk.title, source: h.chunk.source, text: h.chunk.text.slice(0, 600), score: Math.round(h.score * 1e4) / 1e4 })))
  app.on('will-quit', () => { if (saveTimer) saveNow() })

  return { search: (q, k = 5) => find(q, k).map(h => ({ title: h.chunk.title, source: h.chunk.source, text: h.chunk.text })) }
}
