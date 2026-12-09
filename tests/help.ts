// Hilfe: jedes Thema, auf das die App (data-help), Verweise und Tutorials zeigen, muss es geben;
// jedes Bild muss vorhanden und vermessen sein, und jede Nummer der Legende braucht ihre Markierung im Bild.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
import { TOPICS, topicById, searchTopics } from '../src/renderer/src/help/topics'
import { TOURS, tourById } from '../src/renderer/src/help/tours'

const fail: string[] = []
const ids = new Set<string>()
for (const t of TOPICS) {
  if (ids.has(t.id)) fail.push(`Thema doppelt: ${t.id}`)
  ids.add(t.id)
  for (const s of t.see ?? []) if (!topicById(s)) fail.push(`${t.id}: Verweis auf fehlendes Thema ${s}`)
  if (t.tour && !tourById(t.tour)) fail.push(`${t.id}: Tutorial ${t.tour} fehlt`)
}

// data-help in den Oberflächendateien (feste Werte und Werte in Ausdrücken)
const dir = join(here, '..', 'src', 'renderer', 'src')
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : [])
let marks = 0
for (const f of files(dir)) {
  const src = readFileSync(f, 'utf8')
  for (const m of src.matchAll(/data-help="([^"<]+)"/g)) { marks++; if (!topicById(m[1])) fail.push(`${f}: data-help="${m[1]}" ohne Thema`) }
  for (const m of src.matchAll(/data-help=\{([^}]+)\}/g)) for (const q of m[1].matchAll(/[?:]s*'([a-z-]+)'/g)) if (!topicById(q[1])) fail.push(`${f}: data-help → '${q[1]}' ohne Thema`)
  for (const m of src.matchAll(/\[data-help="([^"]+)"\]/g)) if (!topicById(m[1])) fail.push(`${f}: Selektor auf ${m[1]} ohne Thema`)
}
// Reiter → Thema (tabs.ts, context.ts)
for (const f of ['tabs.ts', 'help/context.ts']) {
  const src = readFileSync(join(dir, f), 'utf8')
  const map = src.match(/(?:TAB_HELP|TAB_TOPIC)[^{]*\{([^}]+)\}/)?.[1] ?? ''
  for (const q of map.matchAll(/:\s*'([a-z-]+)'/g)) if (!topicById(q[1])) fail.push(`${f}: Reiter-Thema ${q[1]} fehlt`)
}

// Bilder
const pub = join(here, '..', 'src', 'renderer', 'public', 'help')
const shots = existsSync(join(pub, 'shots.json')) ? JSON.parse(readFileSync(join(pub, 'shots.json'), 'utf8')) as Record<string, { w: number; h: number; marks: Record<string, number[]> }> : {}
let nShots = 0
for (const t of TOPICS) for (const b of t.body) if ('shot' in b) {
  nShots++
  const s = shots[b.shot]
  if (!s) { fail.push(`${t.id}: Bild ${b.shot} nicht vermessen (npm run help:shots)`); continue }
  if (!existsSync(join(pub, b.shot + '.jpg'))) fail.push(`${t.id}: Bilddatei ${b.shot}.jpg fehlt`)
  for (const k of Object.keys(b.marks ?? {})) {
    const r = s.marks[k]
    if (!r) fail.push(`${t.id}: Bild ${b.shot} – Markierung ${k} fehlt`)
    else if (r[0] < 0 || r[1] < 0 || r[0] + r[2] > s.w + 1 || r[1] + r[3] > s.h + 1 || r[2] < 4 || r[3] < 4) fail.push(`${t.id}: Bild ${b.shot} – Markierung ${k} liegt außerhalb (${r.join(', ')})`)
  }
}

// Tutorials: Schritte vollständig, Ziele beschrieben
for (const tour of TOURS) {
  if (!tour.steps.length) fail.push(`Tutorial ${tour.id} ohne Schritte`)
  tour.steps.forEach((s, i) => { if (!s.info && !s.find) fail.push(`Tutorial ${tour.id}, Schritt ${i + 1}: verlangt einen Klick, zeigt aber auf nichts`) })
}

// Suche
if (searchTopics('leiterbahn breite')[0]?.id.startsWith('layout') !== true) fail.push('Suche „leiterbahn breite" findet kein Layout-Thema zuerst')
if (searchTopics('xyzzy').length) fail.push('Suche nach Unsinn liefert Treffer')

if (fail.length) { console.error(fail.join('\n')); process.exit(1) }
console.log(`Hilfe: ${TOPICS.length} Themen, ${TOURS.length} Tutorials, ${marks} F1-Marken, ${nShots} Bilder – alles in Ordnung`)
