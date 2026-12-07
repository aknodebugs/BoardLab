// Echter Lauf: Wissensbasis mit nomic-embed-text einbetten, Trefferquote messen und ein Modell anlernen.
//   npx tsx tools/wissen-smoke.ts [modell] [kurz|gruendlich] [fragen]
import { Knowledge, ollamaEmbedder, EMBED_MODEL } from '../src/assistant/knowledge'
import { packDocs, helpDocs } from '../src/assistant/knowledgeSources'
import { learn } from '../src/assistant/learn'

const model = process.argv[2] ?? 'qwen3:14b', mode = (process.argv[3] ?? 'gruendlich') as 'gruendlich', max = Number(process.argv[4] ?? 0)
const base = 'http://127.0.0.1:11434'
const kb = new Knowledge(), pack = packDocs()
kb.syncBuiltin(pack, 'grund'); kb.syncBuiltin(helpDocs(), 'hilfe')
const e = ollamaEmbedder(base)
let t = Date.now()
await kb.embed(e, EMBED_MODEL)
console.log(`Einbetten: ${kb.st.chunks.length} Abschnitte in ${Math.round((Date.now() - t) / 1000)} s`)
let quiz = pack.flatMap(d => d.quiz)
let lexHit = 0, semHit = 0
for (const q of quiz) {
  if ((await kb.search(q.q, 4)).some(h => h.chunk.doc === q.doc)) lexHit++
  if ((await kb.search(q.q, 4, e)).some(h => h.chunk.doc === q.doc)) semHit++
}
console.log(`Trefferquote unter den ersten 4: nur Wörter ${lexHit}/${quiz.length}, mit Bedeutung ${semHit}/${quiz.length}`)
if (max) quiz = quiz.filter((_, i) => i % Math.ceil(quiz.length / max) === 0)
t = Date.now()
await fetch(base + '/api/generate', { method: 'POST', body: JSON.stringify({ model, prompt: '', keep_alive: '30m' }) }).then(r => r.text())
const st = await learn({ kb, quiz, fresh: [], mode, server: { id: 'ollama', name: 'Ollama', kind: 'ollama', base }, model, embedder: e, pack: 'x', signal: new AbortController().signal, save: () => {} }, p => {
  const r = p.recent.at(-1)
  if (r && p.phase.startsWith(r.ok ? (r.learned ? 'Gelernt' : 'Richtig') : 'Sitzt')) console.log(`[${p.done}/${p.total}] ${r.ok ? (r.learned ? 'GELERNT' : 'ok     ') : 'NEIN   '} ${r.q.slice(0, 90)} ${r.seconds}s${r.why ? ' – ' + r.why.slice(0, 160) : ''}`)
  if (p.state !== 'läuft') console.log(p.message)
})
console.log(JSON.stringify({ ...st, weak: st?.weak.length }), `${Math.round((Date.now() - t) / 1000)} s`)
