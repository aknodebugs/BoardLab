// Wissensbasis auf der Platte und Lernstand je Server und Modell – ohne Electron, damit es sich testen lässt (tests/knowledge.ts).
import { closeSync, copyFileSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { sha, type KnowledgeState, type LearnState } from '../assistant/knowledge'

const read = (file: string): KnowledgeState | undefined => {
  try { const s = JSON.parse(readFileSync(file, 'utf8')) as KnowledgeState; return s?.schema === 1 && Array.isArray(s.chunks) && s.docs && s.learned ? s : undefined } catch { return undefined }
}
/**
 * Speicherdatei, daneben die vorige Fassung (.bak). Ist die Datei kaputt (Absturz, Platte voll), gilt die vorige; die kaputte
 * bleibt als .defekt liegen und ersetzt die vorige nie.
 */
export function knowledgeFile(file: string) {
  let good = false
  return {
    load(): KnowledgeState | undefined {
      const s = read(file)
      good = !!s
      if (!s && existsSync(file)) try { copyFileSync(file, file + '.defekt') } catch { /* nur Sicherung */ }
      return s ?? read(file + '.bak')
    },
    save(s: KnowledgeState): void {
      const tmp = `${file}.${process.pid}.tmp`
      try {
        const h = openSync(tmp, 'w')
        try { writeFileSync(h, JSON.stringify(s)); fsyncSync(h) } finally { closeSync(h) }
        if (good) try { copyFileSync(file, file + '.bak') } catch { /* nur Sicherung */ }
        renameSync(tmp, file)
      } catch (e) { rmSync(tmp, { force: true }); throw e }
      good = true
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
