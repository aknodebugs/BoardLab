// Wissensbasis auf der Platte und Lernstand je Server und Modell – ohne Electron, damit es sich testen lässt (tests/knowledge.ts).
import { copyFileSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { sha, type KnowledgeState, type LearnState } from '../assistant/knowledge'
import { replaceFile } from '../net/heim'

const read = (file: string): KnowledgeState | undefined => {
  try { const s = JSON.parse(readFileSync(file, 'utf8')) as KnowledgeState; return s?.schema === 1 && Array.isArray(s.chunks) && s.docs && s.learned ? s : undefined } catch { return undefined }
}
/** Woran sich erkennen lässt, ob ein Dokument oder Lernstand geändert wurde (auch nur angelernt: Vektoren, gemerkte Fragen) */
function marks(s: KnowledgeState): Map<string, string> {
  const m = new Map(Object.entries(s.docs).map(([id, d]) => ['d' + id, `${d.hash} ${d.at}`])), more = new Map<string, string>()
  for (const c of s.chunks) more.set(c.doc, `${more.get(c.doc) ?? ''}|${c.vec ? 1 : 0}${(c.anchors ?? []).map(a => a.q).join('~')}`)
  for (const [id, t] of more) m.set('d' + id, `${m.get('d' + id)} ${sha(t)}`)
  for (const [k, l] of Object.entries(s.learned)) m.set('l' + k, l.at)
  return m
}
const HOLD = 24
/**
 * Zwei Fenster sind zwei Programme mit derselben Datei. Was das andere seit dem letzten gemeinsamen Stand (base) hinzugefügt,
 * geändert oder entfernt hat, kommt in s dazu; haben beide dasselbe geändert, gilt der jüngere Eintrag. Rückgabe: ob s sich geändert hat.
 */
export function mergeKnowledge(s: KnowledgeState, disk: KnowledgeState, base: Map<string, string>): boolean {
  const mine = marks(s), theirs = marks(disk), take = new Set<string>(); let hit = false
  /** 'da' = der andere Stand gilt, 'beide' = beide geändert, '' = der eigene bleibt */
  const from = (k: string) => { const a = mine.get(k), b = theirs.get(k), o = base.get(k); return b === o || a === b ? '' : a === o ? 'da' : 'beide' }
  const vec = !s.embedModel || disk.embedModel === s.embedModel; if (!s.embedModel && disk.embedModel) s.embedModel = disk.embedModel
  for (const id of new Set([...Object.keys(s.docs), ...Object.keys(disk.docs)])) {
    const w = from('d' + id), a = s.docs[id], b = disk.docs[id]; if (!w) continue
    if (!b) { if (w === 'da') { delete s.docs[id]; take.add(id); hit = true } continue }
    if (w === 'da' || !a || b.hash !== a.hash && b.at > a.at) { s.docs[id] = b; take.add(id); hit = true; continue }
    if (a.hash !== b.hash) continue
    // derselbe Text, in beiden angelernt: Vektoren und Fragen zusammenlegen. In den vorhandenen Abschnitten, ein laufendes Anlernen hält sie fest
    const o = new Map(disk.chunks.filter(c => c.doc === id).map(c => [c.id, c]))
    for (const c of s.chunks) { const d = c.doc === id ? o.get(c.id) : undefined; if (!d) continue; if (!c.vec && d.vec && vec) c.vec = d.vec; const add = (d.anchors ?? []).filter(x => !c.anchors?.some(y => y.q === x.q)); if (add.length) c.anchors = [...add.map(x => vec ? x : { q: x.q }), ...(c.anchors ?? [])].slice(-HOLD); hit = true }
  }
  if (take.size) s.chunks = [...s.chunks.filter(c => !take.has(c.doc)), ...disk.chunks.filter(c => take.has(c.doc) && s.docs[c.doc]).map(c => vec ? c : { ...c, vec: undefined, ...(c.anchors ? { anchors: c.anchors.map(a => ({ q: a.q })) } : {}) })]
  for (const k of new Set([...Object.keys(s.learned), ...Object.keys(disk.learned)])) {
    const w = from('l' + k), a = s.learned[k], b = disk.learned[k]; if (!w) continue
    if (b ? w === 'da' || !a || b.at > a.at : w === 'da') { if (b) s.learned[k] = b; else delete s.learned[k]; hit = true }
  }
  return hit
}
const pause = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }
const holder = (lock: string) => { try { return readFileSync(lock, 'utf8') } catch { return '' } }
/** Sperre eines abgestürzten Programms: Seine Nummer gibt es nicht mehr. Die eigene zählt auch dazu, dieses Programm sperrt nie zweimal zugleich */
const orphan = (id: string) => { if (!/^[1-9]\d*$/.test(id)) return false; if (+id === process.pid) return true; try { process.kill(+id, 0); return false } catch (e) { return (e as NodeJS.ErrnoException).code === 'ESRCH' } }
/** Lesen, zusammenführen und schreiben am Stück: Solange wartet das andere Fenster (höchstens 3 s; eine liegengebliebene Sperre zählt nach 10 s nicht mehr) */
function alone<T>(file: string, run: () => T): T {
  const lock = file + '.sperre', me = String(process.pid); let held = false
  for (const t0 = performance.now(); !held && performance.now() - t0 < 3000;) try { writeFileSync(lock, me, { flag: 'wx' }); held = true } catch (e) {
    if (!/^(EEXIST|EPERM|EBUSY|EACCES)$/.test((e as NodeJS.ErrnoException).code ?? '')) break
    if (orphan(holder(lock))) try { rmSync(lock, { force: true }); continue } catch { /* unten warten */ }
    try { if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { force: true }) } catch { /* gerade weg */ }
    pause(20)
  }
  try { return run() } finally { if (held && holder(lock) === me) rmSync(lock, { force: true }) }
}
/**
 * Speicherdatei, daneben die vorige Fassung (.bak). Ist die Datei kaputt (Absturz, Platte voll), gilt die vorige; die kaputte
 * bleibt als .defekt liegen und ersetzt die vorige nie.
 */
export function knowledgeFile(file: string) {
  let good = false, seen = '', base = new Map<string, string>()
  const sign = () => { try { const s = statSync(file); return s.mtimeMs + ' ' + s.size } catch { return '' } }
  /** Hat ein anderes Fenster geschrieben, dessen Stand übernehmen. Rückgabe: ob sich s geändert hat */
  const pull = (s: KnowledgeState): boolean => {
    const now = sign(); if (!now || now === seen) return false
    const disk = read(file); if (!disk) return false
    const hit = mergeKnowledge(s, disk, base); base = marks(disk); seen = now; good = true
    return hit
  }
  return {
    load(): KnowledgeState | undefined {
      seen = sign()
      const s = read(file)
      good = !!s
      if (!s && existsSync(file)) try { copyFileSync(file, file + '.defekt') } catch { /* nur Sicherung */ }
      const got = s ?? read(file + '.bak'); base = got ? marks(got) : new Map()
      return got
    },
    pull,
    /** Schreibt s samt dem, was andere Fenster inzwischen gespeichert haben. Rückgabe wie pull */
    save(s: KnowledgeState): boolean {
      return alone(file, () => {
        const hit = pull(s)
        if (good) try { copyFileSync(file, file + '.bak') } catch { /* nur Sicherung */ }
        replaceFile(file, JSON.stringify(s))
        good = true; seen = sign(); base = marks(s)
        return hit
      })
    }
  }
}

// Dasselbe Modell kann auf zwei Servern liegen – jeder hat seinen Lernstand. Ältere Fassungen merkten sich nur den Modellnamen.
type Learned = Record<string, LearnState>
export const learnKey = (server: string, model: string) => `${server}:${model}`
export const learnedFor = (l: Learned, server: string, model: string): LearnState | undefined => l[learnKey(server, model)] ?? l[model]
/** Für die Oberfläche: jeder Stand unter seinem Schlüssel, dazu unter dem bloßen Modellnamen der jüngste */
export function learnedView(l: Learned): Learned {
  const out: Learned = {}
  for (const [k, s] of Object.entries(l)) { out[k] ??= s; if (!out[s.model] || s.at > out[s.model].at) out[s.model] = s }
  return out
}
/** key: Schlüssel (nur dieser Server) oder Modellname (überall) */
export function forgetLearned(l: Learned, key: string): void {
  for (const [k, s] of Object.entries(l)) if (k === key || s.model === key || (k === s.model && key.endsWith(':' + k))) delete l[k]
}

/** Kennung einer eigenen Unterlage. Noch einmal hinzugefügt, ersetzt sie sich selbst – auch, wenn sie aus einer älteren Fassung stammt. */
export function ownDocId(docs: KnowledgeState['docs'], source: string, title: string, text: string): string {
  const old = `${source}-${sha(title + text)}`
  return docs[old]?.hash === sha(text) ? old : `${source}-${sha(JSON.stringify([title, text]))}`
}
