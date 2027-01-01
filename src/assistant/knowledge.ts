// Wissensbasis des Assistenten: Fachtexte (Grundwissen-Paket, Hilfe, eigene Dateien, Korrekturen) in Abschnitte
// zerlegt und über eine Wortsuche (BM25) durchsuchbar. Gespeichert wird im Benutzerordner, nicht im Programm:
// Ein Update ersetzt nur das Grundwissen-Paket, alles Eigene und alle Korrekturen bleiben erhalten.
// Fassungen bis 0.24 haben dort auch Lernstände und Vektoren lokaler Modelle abgelegt. Sie werden nicht mehr
// benutzt, aber auch nicht gelöscht: Was in der Datei steht, bleibt beim Speichern erhalten.
import { createHash } from 'node:crypto'

export type Source = 'grund' | 'hilfe' | 'eigen' | 'korrektur'
export interface Chunk {
  /** Dokument#Abschnitt – bleibt bei Textänderungen gleich */
  id: string
  source: Source
  doc: string
  title: string
  text: string
  hash: string
  /** aus Fassungen bis 0.24, nur noch aufbewahrt */
  vec?: number[]
  /** in Fassungen bis 0.24 gelernte Fragen, die zu diesem Abschnitt führen; ihr Text hilft der Wortsuche weiter */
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
// ---------- Speicher ----------
export interface KnowledgeState {
  schema: 1
  /** womit aufbewahrte Vektoren gerechnet sind */
  embedModel?: string
  /** Stand je Dokument (Hash) – zeigt nach einem Update, was neu oder geändert ist */
  docs: Record<string, { source: Source; title: string; hash: string; at: string }>
  chunks: Chunk[]
  /** Lernstände lokaler Modelle aus Fassungen bis 0.24, nur noch aufbewahrt */
  learned: Record<string, { at: string }>
}
export const emptyState = (): KnowledgeState => ({ schema: 1, docs: {}, chunks: [], learned: {} })

export interface Hit { chunk: Chunk; score: number }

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

  /** Dokument ersetzen; Aufbewahrtes aus älteren Fassungen bleibt am Abschnitt, Vektoren nur bei unverändertem Text. */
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
  remove(doc: string) { this.st.chunks = this.st.chunks.filter(c => c.doc !== doc); delete this.st.docs[doc]; this.dirty() }

  /** Wortsuche: Abschnitte nach Treffern, der beste zuerst mit 1. */
  search(q: string, k = 4): Hit[] {
    const cs = this.st.chunks, ix = this.index(), qt = tokens(q)
    if (!cs.length) return []
    const lex = cs.map((_, i) => bm25Score(ix, qt, i)), most = Math.max(...lex)
    // Untergrenze gegen Allerweltswörter; bei wenigen Abschnitten sind die Werte von sich aus klein
    const least = Math.min(0.5, 0.15 * Math.log(1 + cs.length))
    return cs.map((chunk, i) => ({ chunk, lex: lex[i], score: most > 0 ? lex[i] / most : 0 })).filter(h => h.lex > least).sort((a, b) => b.score - a.score).slice(0, k).map(({ chunk, score }) => ({ chunk, score }))
  }

  stats() {
    const by = (s: Source) => ({ docs: Object.values(this.st.docs).filter(d => d.source === s).length, chunks: this.st.chunks.filter(c => c.source === s).length })
    return {
      grund: by('grund'), hilfe: by('hilfe'), eigen: by('eigen'), korrektur: by('korrektur'),
      chunks: this.st.chunks.length
    }
  }
}
