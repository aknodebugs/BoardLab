// Wissensbasis des Assistenten: Fachtexte (Grundwissen-Paket, Hilfe, eigene Dateien, Korrekturen) in Abschnitte
// zerlegt, durchsuchbar über Wortsuche (BM25) und – wenn ein Einbettungsmodell da ist – über Bedeutung (Vektoren).
// Gespeichert wird im Benutzerordner, nicht im Programm: Ein Update ersetzt nur das Grundwissen-Paket, alles Eigene,
// Korrekturen und Gelerntes (Fragen-Anker) bleiben erhalten.
import { createHash } from 'node:crypto'
import { within } from '../net/timeLimit'
import { localFetch } from './local'

export type Source = 'grund' | 'hilfe' | 'eigen' | 'korrektur'
export interface Chunk {
  /** Dokument#Abschnitt – bleibt bei Textänderungen gleich, damit Gelerntes am Abschnitt hängen bleibt */
  id: string
  source: Source
  doc: string
  title: string
  text: string
  hash: string
  vec?: number[]
  /** gelernte Fragen, die zu diesem Abschnitt führen (Text für die Wortsuche, Vektoren für die Bedeutungssuche) */
  anchors?: { q: string; vec?: number[] }[]
}
export interface QuizItem { doc: string; q: string; expect: string[][] }
export interface PackDoc { id: string; titel: string; stand: number; hash: string; sections: { title: string; text: string }[]; quiz: QuizItem[] }

export const sha = (t: string) => createHash('sha1').update(t).digest('hex').slice(0, 12)

/** Eine Paket-Datei (Frontmatter, „## "-Abschnitte, ```quiz-Block) lesen. */
export function parsePack(md: string, file = ''): PackDoc {
  const text = md.replace(/\r\n/g, '\n')
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text)
  const meta: Record<string, string> = {}
  for (const l of (fm?.[1] ?? '').split('\n')) { const m = /^(\w+):\s*(.*)$/.exec(l); if (m) meta[m[1]] = m[2].trim() }
  const id = meta.id || file.replace(/^.*[\\/]/, '').replace(/\.md$/, '')
  let body = fm ? text.slice(fm[0].length) : text
  const quiz: QuizItem[] = []
  body = body.replace(/```quiz\n([\s\S]*?)```/g, (_m, q: string) => {
    let cur: string | null = null
    for (const l of q.split('\n')) {
      const f = /^F:\s*(.+)$/.exec(l.trim()), e = /^E:\s*(.+)$/.exec(l.trim())
      if (f) cur = f[1].trim()
      else if (e && cur) {
        quiz.push({ doc: id, q: cur, expect: e[1].split(';').map(g => g.split('|').map(x => x.trim().toLowerCase()).filter(Boolean)).filter(g => g.length) })
        cur = null
      }
    }
    return ''
  })
  const sections: { title: string; text: string }[] = []
  for (const part of body.split(/\n(?=## )/)) {
    const m = /^## (.+)\n([\s\S]*)$/.exec(part.trim())
    if (m && m[2].trim()) sections.push({ title: m[1].trim(), text: m[2].trim() })
  }
  return { id, titel: meta.titel || id, stand: Number(meta.stand) || 1, hash: sha(text), sections, quiz }
}

export function chunksOf(d: PackDoc, source: Source): Chunk[] {
  return d.sections.map(s => ({ id: `${d.id}#${s.title}`, source, doc: d.id, title: `${d.titel} – ${s.title}`, text: s.text, hash: sha(s.title + '\n' + s.text) }))
}

/** Eigener Text (Notiz, Datenblatt-Auszug): in Abschnitte von etwa 180 Wörtern zerlegen, an Absätzen. */
export function chunkPlain(doc: string, title: string, text: string, source: Source = 'eigen'): Chunk[] {
  const paras = text.replace(/\r\n/g, '\n').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
  const out: Chunk[] = []
  let cur: string[] = [], words = 0
  const flush = () => {
    if (!cur.length) return
    const t = cur.join('\n\n'), n = out.length + 1
    out.push({ id: `${doc}#${n}`, source, doc, title: paras.length > 1 ? `${title} (Teil ${n})` : title, text: t, hash: sha(t) })
    cur = []; words = 0
  }
  for (const p of paras) {
    const w = p.split(/\s+/).length
    if (words && words + w > 220) flush()
    // sehr lange Absätze (z. B. aus PDFs ohne Leerzeilen) nach Sätzen teilen
    if (w > 260) {
      const sentences = (p.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) ?? [p]).flatMap(s => {
        // Sätze ohne Satzzeichen (Tabellen, Listen aus PDFs) hart nach Wörtern teilen
        const ws = s.trim().split(/\s+/), out: string[] = []
        for (let i = 0; i < ws.length; i += 200) out.push(ws.slice(i, i + 200).join(' '))
        return out
      })
      for (const s of sentences) { const sw = s.split(/\s+/).length; if (words && words + sw > 220) flush(); cur.push(s); words += sw }
      continue
    }
    cur.push(p); words += w
  }
  flush()
  return out
}

// ---------- Wortsuche ----------
const STOP = new Set('der die das und oder ein eine einer eines einem einen ist sind wird werden wie was wann warum welche welcher welches für mit von zu im in am an auf aus bei bis den dem des es sich nicht auch noch nur so als dass da du ich wir ihr man kann soll sollte muss mehr sehr hat haben the of to and or'.split(' '))
const fold = (t: string) => t.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/µ/g, 'u')
/** grobe Wortstämme: Endungen ab, damit „Kondensatoren" und „Kondensator" zusammenfinden */
const stem = (w: string) => w.length > 5 ? w.replace(/(ungen|ung|en|er|es|em|e|n|s)$/, '') : w
export function tokens(t: string): string[] {
  return (fold(t).match(/[a-z0-9]+(?:[.,][0-9]+)?/g) ?? []).filter(w => !STOP.has(w) && (w.length > 1 || /\d/.test(w))).map(stem)
}

interface Bm25 { df: Map<string, number>; docs: { tf: Map<string, number>; len: number }[]; avg: number }
function bm25Index(texts: string[]): Bm25 {
  const docs = texts.map(t => { const tf = new Map<string, number>(); const ws = tokens(t); for (const w of ws) tf.set(w, (tf.get(w) ?? 0) + 1); return { tf, len: ws.length } })
  const df = new Map<string, number>()
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) ?? 0) + 1)
  return { df, docs, avg: docs.reduce((a, d) => a + d.len, 0) / Math.max(1, docs.length) }
}
function bm25Score(ix: Bm25, q: string[], i: number): number {
  const d = ix.docs[i], N = ix.docs.length
  let s = 0
  for (const w of new Set(q)) {
    const f = d.tf.get(w); if (!f) continue
    const df = ix.df.get(w) ?? 0, idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
    s += idf * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * d.len / ix.avg))
  }
  return s
}
export const cosine = (a: number[], b: number[]) => {
  let d = 0, x = 0, y = 0
  for (let i = 0; i < a.length && i < b.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i] }
  return x && y ? d / Math.sqrt(x * y) : 0
}

// ---------- Einbettung (Ollama) ----------
export type Embedder = (texts: string[], kind: 'doc' | 'query') => Promise<number[][]>
export const EMBED_MODEL = 'nomic-embed-text'
/** nomic-embed-text erwartet Vorsilben für Dokumente und Suchanfragen. ms: Zeitgrenze je Anfrage (höchstens 16 Texte) */
export function ollamaEmbedder(base: string, model = EMBED_MODEL, f: typeof fetch = fetch, signal?: AbortSignal, ms = 180000): Embedder {
  return async (texts, kind) => {
    const out: number[][] = []
    for (let i = 0; i < texts.length; i += 16) {
      const input = texts.slice(i, i + 16).map(t => (/nomic/.test(model) ? (kind === 'doc' ? 'search_document: ' : 'search_query: ') : '') + t.slice(0, 6000))
      const r = await localFetch(f, base + '/api/embed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, input, keep_alive: '10m' }), signal: within(ms, signal) })
      if (!r.ok) throw new Error(`Einbettung mit ${model} fehlgeschlagen (${r.status}): ${(await r.text().catch(() => '')).slice(0, 200)}`)
      const j = await r.json() as { embeddings?: number[][] }
      if (!j.embeddings?.length) throw new Error(`${model} lieferte keine Vektoren.`)
      out.push(...j.embeddings.map(v => v.map(x => Math.round(x * 1e4) / 1e4)))
    }
    return out
  }
}

// ---------- Speicher ----------
export interface LearnState {
  model: string
  /** so viele Abschnitte bekommt das Modell je Frage */
  k: number
  ok: number; total: number
  /** vor dem Anlernen (erste Runde) */
  first: { ok: number; total: number }
  rounds: number
  seconds: number
  /** Stand des Grundwissens beim letzten Anlernen */
  pack: string
  at: string
  /** Fragen, die noch nicht sitzen */
  weak: string[]
}
export interface KnowledgeState {
  schema: 1
  /** womit die Vektoren gerechnet sind (andere Vektoren passen nicht zusammen) */
  embedModel?: string
  /** Stand je Dokument (Hash) – zeigt nach einem Update, was neu oder geändert ist */
  docs: Record<string, { source: Source; title: string; hash: string; at: string }>
  chunks: Chunk[]
  learned: Record<string, LearnState>
}
export const emptyState = (): KnowledgeState => ({ schema: 1, docs: {}, chunks: [], learned: {} })

export interface Hit { chunk: Chunk; score: number; lex: number; sem: number }

export class Knowledge {
  st: KnowledgeState
  private ix: Bm25 | null = null
  constructor(st?: KnowledgeState) { this.st = st && st.schema === 1 ? st : emptyState() }

  private dirty() { this.ix = null }
  /** st wurde von außen ergänzt (ein anderes Fenster hat gespeichert) */
  refresh() { this.dirty() }
  private index() { return this.ix ??= bm25Index(this.st.chunks.map(c => `${c.title}\n${c.title}\n${c.text}\n${(c.anchors ?? []).map(a => a.q).join('\n')}`)) }

  /** Was sich gegenüber dem Gespeicherten geändert hat (neue Programmversion → neues Grundwissen). */
  diff(docs: { id: string; hash: string }[], source: Source): { added: string[]; changed: string[]; removed: string[] } {
    const have = Object.entries(this.st.docs).filter(([, d]) => d.source === source)
    const ids = new Set(docs.map(d => d.id))
    return {
      added: docs.filter(d => !this.st.docs[d.id]).map(d => d.id),
      changed: docs.filter(d => this.st.docs[d.id] && this.st.docs[d.id].hash !== d.hash).map(d => d.id),
      removed: have.filter(([id]) => !ids.has(id)).map(([id]) => id)
    }
  }

  /** Dokument ersetzen; Vektoren und Anker unveränderter Abschnitte bleiben, Anker geänderter Abschnitte ebenfalls. */
  put(doc: string, source: Source, title: string, hash: string, chunks: Chunk[]) {
    const old = new Map(this.st.chunks.filter(c => c.doc === doc).map(c => [c.id, c]))
    const next = chunks.map(c => {
      const o = old.get(c.id)
      return { ...c, ...(o?.hash === c.hash && o.vec ? { vec: o.vec } : {}), ...(o?.anchors?.length ? { anchors: o.anchors } : {}) }
    })
    this.st.chunks = [...this.st.chunks.filter(c => c.doc !== doc), ...next]
    const was = this.st.docs[doc]
    this.st.docs[doc] = { source, title, hash, at: was?.hash === hash ? was.at : new Date().toISOString() }
    this.dirty()
  }
  /** Mitgeliefertes (Grundwissen, Hilfe) auf den Stand des Programms bringen; liefert neue/geänderte Dokumente. */
  syncBuiltin(docs: PackDoc[], source: 'grund' | 'hilfe'): { added: string[]; changed: string[]; removed: string[] } {
    const d = this.diff(docs, source)
    for (const x of docs) if (!this.st.docs[x.id] || this.st.docs[x.id].hash !== x.hash) this.put(x.id, source, x.titel, x.hash, chunksOf(x, source))
    for (const id of d.removed) this.remove(id)
    return d
  }
  /** Dokumente, die nach einem Zeitpunkt neu oder geändert wurden (für „kurz" nach einem Update) */
  freshSince(at: string | undefined, source: Source = 'grund') { return Object.entries(this.st.docs).filter(([, d]) => d.source === source && (!at || d.at > at)).map(([id]) => id) }
  remove(doc: string) { this.st.chunks = this.st.chunks.filter(c => c.doc !== doc); delete this.st.docs[doc]; this.dirty() }

  /** Abschnitte ohne Vektoren nachrechnen. full = alle neu („komplett"). */
  async embed(e: Embedder, model: string, onProgress?: (done: number, total: number) => void, full = false, signal?: AbortSignal) {
    if (this.st.embedModel !== model) {
      // Vektoren zweier Modelle passen nicht zusammen: erst alle alten weg – nach einem Abbruch fehlen sie nur und werden nachgerechnet
      for (const c of this.st.chunks) { delete c.vec; for (const a of c.anchors ?? []) delete a.vec }
      this.st.embedModel = model
    }
    const todo = this.st.chunks.filter(c => full || !c.vec)
    for (let i = 0; i < todo.length; i += 16) {
      if (signal?.aborted) return
      const part = todo.slice(i, i + 16)
      const vs = await e(part.map(c => `${c.title}\n${c.text}`), 'doc')
      part.forEach((c, k) => { c.vec = vs[k] })
      onProgress?.(Math.min(i + 16, todo.length), todo.length)
    }
    // Anker ohne Vektor nachrechnen
    const anchors = this.st.chunks.flatMap(c => (c.anchors ?? []).filter(a => full || !a.vec))
    for (let i = 0; i < anchors.length; i += 16) {
      if (signal?.aborted) return
      const part = anchors.slice(i, i + 16), vs = await e(part.map(a => a.q), 'query')
      part.forEach((a, k) => { a.vec = vs[k] })
    }
  }

  /** Suche: Wort- und Bedeutungsrang zusammengeführt (Reciprocal Rank Fusion), gelernte Anker zählen mit. */
  async search(q: string, k = 4, e?: Embedder, only?: Source[]): Promise<Hit[]> {
    const cs = this.st.chunks, ix = this.index(), qt = tokens(q)
    if (!cs.length) return []
    const lex = cs.map((_, i) => bm25Score(ix, qt, i))
    let sem: number[] = cs.map(() => 0)
    if (e && this.st.embedModel && cs.some(c => c.vec)) {
      try {
        const [qv] = await e([q], 'query')
        sem = cs.map(c => Math.max(c.vec ? cosine(qv, c.vec) : 0, ...(c.anchors ?? []).map(a => a.vec ? cosine(qv, a.vec) + 0.02 : 0)))
      } catch { /* ohne Einbettung weiter mit Wortsuche */ }
    }
    // beide Werte auf 0…1 bringen: Wortsuche relativ zum besten Treffer, Bedeutung relativ zum Durchschnitt –
    // so gewinnt ein seltenes, genau getroffenes Wort (Bauteilnummer) ebenso wie eine sinngleiche Umschreibung
    const maxL = Math.max(...lex), semOn = sem.some(x => x > 0)
    const mean = semOn ? sem.reduce((a, x) => a + x, 0) / sem.length : 0, maxS = semOn ? Math.max(...sem) : 0
    const hits: Hit[] = cs.map((chunk, i) => {
      const l = maxL > 0 ? lex[i] / maxL : 0, s = semOn && maxS > mean ? Math.max(0, (sem[i] - mean) / (maxS - mean)) : 0
      return { chunk, lex: lex[i], sem: sem[i], score: semOn ? 0.55 * l + 0.45 * s : l }
    })
    // Untergrenze gegen Allerweltswörter; bei wenigen Abschnitten sind die Werte der Wortsuche von sich aus klein
    const least = Math.min(0.5, 0.15 * Math.log(1 + cs.length))
    return hits.filter(h => (h.lex > least || h.sem > 0.55) && (!only || only.includes(h.chunk.source))).sort((a, b) => b.score - a.score).slice(0, k)
  }

  /** Frage als Anker an einen Abschnitt hängen (Gelerntes; übersteht Updates des Abschnitts). */
  async anchor(chunkId: string, q: string, e?: Embedder) {
    const c = this.st.chunks.find(x => x.id === chunkId)
    if (!c) return false
    c.anchors ??= []
    if (c.anchors.some(a => a.q === q)) return false
    const vec = e && this.st.embedModel ? (await e([q], 'query').catch(() => [undefined]))[0] : undefined
    c.anchors.push({ q, ...(vec ? { vec } : {}) })
    if (c.anchors.length > 24) c.anchors.splice(0, c.anchors.length - 24)
    this.dirty()
    return true
  }

  stats() {
    const by = (s: Source) => ({ docs: Object.values(this.st.docs).filter(d => d.source === s).length, chunks: this.st.chunks.filter(c => c.source === s).length })
    return {
      grund: by('grund'), hilfe: by('hilfe'), eigen: by('eigen'), korrektur: by('korrektur'),
      chunks: this.st.chunks.length, vectors: this.st.chunks.filter(c => c.vec).length,
      anchors: this.st.chunks.reduce((a, c) => a + (c.anchors?.length ?? 0), 0), embedModel: this.st.embedModel ?? null
    }
  }
}

/** Fundstellen als Block für das Modell; Quellen nummeriert, damit es sie nennen kann. */
export function contextBlock(hits: Hit[]): string {
  if (!hits.length) return ''
  return 'Nachschlagewerk (aus der BoardLab-Wissensbasis – stützt sich auf geprüftes Fachwissen; nutze es, wenn es zur Frage passt, und nenne die Quelle als [1], [2] …):\n'
    + hits.map((h, i) => `[${i + 1}] ${h.chunk.title}${h.chunk.source === 'korrektur' ? ' (Korrektur des Nutzers – hat Vorrang)' : h.chunk.source === 'eigen' ? ' (eigene Unterlage des Nutzers)' : ''}\n${h.chunk.text}`).join('\n\n')
}

/** Ist die Antwort im Sinn der erwarteten Begriffe richtig? Jede Gruppe muss mit einer Alternative vorkommen. */
export function quizOk(answer: string, expect: string[][]): boolean {
  // Formelschreibweise (LaTeX) und Bindestriche zwischen Zahl und Einheit („100-nF“) wie Fließtext behandeln
  const plain = answer.replace(/\\text\{([^}]*)\}/g, '$1').replace(/\{,\}/g, ',').replace(/\\[,;! ]/g, ' ').replace(/\\(times|cdot)/g, '·').replace(/\$/g, '').replace(/(\d)-(?=[A-Za-zµΩ])/g, '$1 ')
  const a = fold(plain).replace(/\s+/g, ' ').replace(/(\d) (?=[a-z])/g, '$1')
  return expect.every(g => g.some(x => hasTerm(a, fold(x).replace(/(\d) (?=[a-z])/g, '$1'))))
}
/** Kommt der Begriff vor? Wörter auch als Teil („abblockkondensator"), Zahlen nur ganz: „1a" steckt nicht in „11a" oder „0,1a", „10" nicht in „100". */
function hasTerm(text: string, term: string): boolean {
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) {
    const before = /^\d/.test(term) && /\d[.,]?$/.test(text.slice(Math.max(0, i - 2), i)), after = /\d$/.test(term) && /^[.,]?\d/.test(text.slice(i + term.length))
    if (!before && !after) return true
  }
  return false
}

// ---------- Entscheidungen ----------
/** Fragen, die eine Entscheidung verlangen (Bauteilwahl, Verlegung, Aufbau …) */
export const isDecision = (q: string) => /\b(welche[rsn]?|was (nehm|empfiehl|ist besser)|soll(te)? ich|besser|lieber|empfiehlst|entscheid|wähl|auswahl|vergleich|vs\.?|oder)\b/i.test(q)
  && /\b(bauteil|kondensator|widerstand|regler|ldo|buck|mosfet|transistor|diode|tvs|stecker|footprint|gehäuse|lage|aufbau|verleg|leg|bahn|via|fläche|masse|routing|platzier|material|fertiger|oberfläche|schnittstelle|filter|schutz|nehm|nutz|verwend|einsetz)/i.test(q)
export const DECISION_FORMAT = [
  'Antworte auf diese Entscheidungsfrage klar gegliedert, genau mit diesen fett gesetzten Überschriften (sprich den Nutzer mit „du“ an):',
  '**Empfehlung:** ein bis zwei Sätze – was konkret (Bauteilart, Wert, Lage, Verlegung).',
  '**Warum:** 2–4 Stichpunkte mit Zahlen, wo es geht.',
  '**Alternativen:** wann etwas anderes besser wäre.',
  '**Risiken und Prüfen:** was schiefgehen kann und was der Nutzer im Datenblatt oder in BoardLab nachprüfen soll.',
  '**Nächster Schritt:** was jetzt zu tun ist (gern mit dem passenden BoardLab-Werkzeug).',
  'Rechenwerte (Bahnbreite, Abstand, Impedanz …) holst du mit den Rechner-Werkzeugen statt sie zu schätzen. Fehlt eine wichtige Angabe (Strom, Spannung, Stückzahl …), nimm einen üblichen Wert an und sag, welchen.'
].join('\n')
