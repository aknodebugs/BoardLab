// Wissen anlernen: Das lokale Modell beantwortet die Prüffragen des Grundwissens mit der Wissensbasis als
// Nachschlagewerk. Was nicht sitzt, wird gelernt – die Frage wird als Anker an den richtigen Abschnitt gehängt,
// damit die Suche ihn beim nächsten Mal findet, und gleich noch einmal gefragt. Im Dauerlauf formuliert das Modell
// die Fragen immer wieder um und lernt so weitere Wege zu denselben Abschnitten – so lange, bis man stoppt.
// Alles Gelernte liegt im Benutzerordner und übersteht Updates; die Gewichte des Modells ändern sich nicht.
import { step, type LocalServer } from './local'
import { contextBlock, quizOk, type Embedder, type Hit, type Knowledge, type LearnState, type PackDoc, type QuizItem } from './knowledge'

export type LearnMode = 'kurz' | 'gruendlich' | 'dauer'
export const MODE_LABEL: Record<LearnMode, string> = { kurz: 'Kurz – nur Neues und Schwaches', gruendlich: 'Gründlich – alles bis ins Detail', dauer: 'Dauerlauf – bis du stoppst' }

export interface LearnItem { q: string; doc: string; ok: boolean; learned?: boolean; why?: string; seconds: number }
export interface LearnProgress {
  model: string
  mode: LearnMode
  state: 'läuft' | 'fertig' | 'abgebrochen' | 'fehler'
  phase: string
  round: number
  done: number; total: number
  elapsed: number
  eta: number | null
  /** Runde 1: beim ersten Fragen richtig */
  first: { ok: number; total: number }
  /** richtig nach dem Lernen (laufende Runde) */
  ok: number
  learnedNow: number
  anchors: number
  recent: LearnItem[]
  message?: string
  result?: LearnState
}

export const KNOW_PROMPT = [
  'Du bist der Fach-Assistent von BoardLab für Elektronik und Leiterplatten.',
  'Beantworte die Frage fachlich richtig, konkret und knapp auf Deutsch (höchstens etwa 150 Wörter, außer es wird mehr verlangt).',
  'Stütze dich auf das Nachschlagewerk, wenn es passt; nenne dabei die wichtigsten Fachbegriffe und Zahlen mit Einheit.',
  'Wenn etwas vom Datenblatt oder Fertiger abhängt, sag das. Erfinde keine Bauteilnummern.'
].join('\n')

export interface LearnOptions {
  kb: Knowledge
  quiz: QuizItem[]
  /** Dokumente, die seit dem letzten Mal neu oder geändert sind (für „kurz") */
  fresh: string[]
  mode: LearnMode
  server: LocalServer
  model: string
  /** unter diesem Schlüssel steht der Lernstand (Vorgabe: Modellname) */
  key?: string
  embedder?: Embedder
  prev?: LearnState
  pack: string
  signal: AbortSignal
  /** nach jeder Runde bzw. am Ende speichern */
  save: () => void
  f?: typeof fetch
  now?: () => number
  /** höchstens so viele Runden im Dauerlauf (Tests) */
  maxRounds?: number
}

/** Abschnitt des Dokuments, der die erwarteten Begriffe am besten enthält – dorthin gehört die Frage. */
export function targetChunk(kb: Knowledge, q: QuizItem) {
  let best: { id: string; n: number } | null = null
  for (const c of kb.st.chunks) {
    if (c.doc !== q.doc) continue
    const n = q.expect.filter(g => quizOk(`${c.title} ${c.text}`, [g])).length
    if (!best || n > best.n) best = { id: c.id, n }
  }
  return best?.id ?? null
}

/** Eine Frage mit Nachschlagewerk stellen. */
export async function askWithKnowledge(o: { kb: Knowledge; server: LocalServer; model: string; q: string; k: number; embedder?: Embedder; signal: AbortSignal; f?: typeof fetch; system?: string }): Promise<{ answer: string; hits: Hit[] }> {
  const hits = await o.kb.search(o.q, o.k, o.embedder)
  const turn = await step({
    server: o.server, model: o.model, tools: [], context: 8192, signal: o.signal, think: false, temperature: 0.2, f: o.f, onText: () => {},
    messages: [{ role: 'system', content: (o.system ?? KNOW_PROMPT) + (hits.length ? '\n\n' + contextBlock(hits) : '') }, { role: 'user', content: o.q }]
  })
  return { answer: turn.text.trim(), hits }
}

async function paraphrase(o: LearnOptions, q: string): Promise<string> {
  const t = await step({
    server: o.server, model: o.model, tools: [], context: 4096, signal: o.signal, think: false, temperature: 0.9, f: o.f, onText: () => {},
    messages: [{ role: 'user', content: `Formuliere diese Fachfrage mit anderen Worten neu, so wie sie ein Entwickler im Alltag stellen würde (gleicher Inhalt, andere Begriffe wo möglich). Gib nur die neue Frage aus, ohne Anführungszeichen.\n\n${q}` }]
  })
  const p = t.text.trim().split('\n').map(l => l.trim()).filter(Boolean)[0] ?? ''
  return p.length > 8 && p.length < 400 ? p.replace(/^["„»]|["“«]$/g, '') : q
}

const shuffle = <T>(xs: T[], seed: number) => { const a = [...xs]; let s = seed || 1; for (let i = a.length - 1; i > 0; i--) { s = (s * 16807) % 2147483647; const j = s % (i + 1); [a[i], a[j]] = [a[j], a[i]] } return a }

export async function learn(o: LearnOptions, emit: (p: LearnProgress) => void): Promise<LearnState | null> {
  const now = o.now ?? Date.now, t0 = now()
  const k = o.prev?.k ?? 4
  let set: QuizItem[]
  if (o.mode === 'kurz') {
    const weak = new Set(o.prev?.weak ?? []), fresh = new Set(o.fresh)
    // je neuem/geändertem Thema höchstens zwei Fragen – „kurz" bleibt so auch beim ersten Mal bei wenigen Minuten
    const per = new Map<string, number>()
    set = o.quiz.filter(q => {
      if (weak.has(q.q)) return true
      if (!fresh.has(q.doc)) return false
      const n = per.get(q.doc) ?? 0; per.set(q.doc, n + 1); return n < 2
    })
    // dazu eine Stichprobe, damit auch Bewährtes geprüft bleibt
    const rest = shuffle(o.quiz.filter(q => !set.includes(q)), Math.floor(t0 / 1000))
    set = [...set, ...rest.slice(0, Math.max(0, 15 - set.length))]
  } else set = [...o.quiz]
  const recent: LearnItem[] = []
  let round = 1, done = 0, ok = 0, learnedNow = 0, tStart = now()
  const first = { ok: 0, total: set.length }
  let total = set.length
  const anchors = () => o.kb.stats().anchors
  const p = (over: Partial<LearnProgress>): LearnProgress => ({
    model: o.model, mode: o.mode, state: 'läuft', phase: '', round, done, total, elapsed: Math.round((now() - t0) / 1000),
    eta: done ? Math.round((now() - tStart) / 1000 / done * (total - done)) : null, first, ok, learnedNow, anchors: anchors(), recent: recent.slice(-12), ...over
  })
  let weak: string[] = [], seconds = 0, asked = 0
  const key = o.key ?? o.model
  /** Angehalten: Gelerntes (Anker) bleibt; im Dauerlauf gilt die letzte vollständige Runde */
  const halted = (): LearnState | null => {
    o.save()
    if (o.mode === 'dauer' && round > 1) {
      const state = o.kb.st.learned[key]
      emit(p({ state: 'fertig', phase: '', eta: 0, ...(state ? { result: state } : {}), message: `Dauerlauf gestoppt nach ${round - 1} vollständigen Runden. Gelerntes ist gespeichert.` }))
      return state ?? null
    }
    emit(p({ state: 'abgebrochen', message: 'Abgebrochen – was bis hier gelernt wurde, bleibt gespeichert.' }))
    return null
  }
  try {
    if (!set.length) throw new Error('Keine Prüffragen gefunden – ist das Grundwissen geladen?')
    for (; ; round++) {
      done = 0; ok = 0; tStart = now(); total = set.length
      weak = []
      for (const item of round === 1 ? set : shuffle(set, round)) {
        if (o.signal.aborted) break
        const ta = now()
        const q = round === 1 ? item.q : await paraphrase(o, item.q)
        emit(p({ phase: round === 1 ? `Frage: ${q}` : `Runde ${round}, umformuliert: ${q}` }))
        let r = await askWithKnowledge({ kb: o.kb, server: o.server, model: o.model, q, k, embedder: o.embedder, signal: o.signal, f: o.f })
        let good = quizOk(r.answer, item.expect), learned = false, why: string | undefined
        if (round === 1 && good) first.ok++
        if (!good && !o.signal.aborted) {
          // lernen: Frage an den richtigen Abschnitt hängen, falls die Suche ihn nicht fand, und noch einmal fragen
          const target = targetChunk(o.kb, item)
          const found = !!target && r.hits.some(h => h.chunk.id === target)
          if (target && !found) await o.kb.anchor(target, q, o.embedder)
          r = await askWithKnowledge({ kb: o.kb, server: o.server, model: o.model, q, k: found ? k + 2 : k, embedder: o.embedder, signal: o.signal, f: o.f })
          good = quizOk(r.answer, item.expect)
          learned = good
          if (good) learnedNow++
          else why = `erwartet: ${item.expect.map(g => g[0]).join(', ')} – Antwort: ${r.answer.replace(/\s+/g, ' ').slice(0, 140)}`
        }
        if (o.signal.aborted) break
        const sec = Math.round((now() - ta) / 100) / 10
        seconds += sec; asked++
        if (good) ok++; else weak.push(item.q)
        done++
        recent.push({ q, doc: item.doc, ok: good, ...(learned ? { learned } : {}), ...(why ? { why } : {}), seconds: sec })
        emit(p({ phase: `${good ? (learned ? 'Gelernt' : 'Richtig') : 'Sitzt noch nicht'}: ${q}` }))
      }
      if (o.signal.aborted) break
      const state = result()
      o.kb.st.learned[key] = state
      o.save()
      if (o.mode !== 'dauer' || (o.maxRounds && round >= o.maxRounds)) {
        emit(p({ state: 'fertig', phase: '', eta: 0, result: state, message: `Fertig: ${state.ok} von ${state.total} Fragen sitzen (beim ersten Fragen ${first.ok}), ${learnedNow} dazugelernt.` }))
        return state
      }
      emit(p({ phase: `Runde ${round} fertig: ${ok} von ${total} richtig – nächste Runde mit umformulierten Fragen …` }))
    }
    return halted()
  } catch (e) {
    if (o.signal.aborted) return halted() // der Abbruch kappt meist eine laufende Anfrage und kommt dann hier als Fehler an
    o.save()
    emit(p({ state: 'fehler', message: (e as Error).message }))
    return null
  }

  function result(): LearnState {
    return {
      model: o.model, k, ok, total, first: { ...first }, rounds: round, seconds: Math.round(seconds / Math.max(1, asked) * 10) / 10,
      pack: o.pack, at: new Date(now()).toISOString(), weak: weak.slice(0, 200)
    }
  }
}
