// Hilfe: jedes Thema, auf das die App (data-help), Verweise und Tutorials zeigen, muss es geben;
// jedes Bild muss vorhanden und vermessen sein, und jede Nummer der Legende braucht ihre Markierung im Bild.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
import { REVIEW_BLIND } from '../src/core/review/blind'
import { HELP_GROUPS, TOPICS, topicById, searchTopics } from '../src/renderer/src/help/topics'
import { TOURS, tourById } from '../src/renderer/src/help/tours'

const fail: string[] = []
const ids = new Set<string>()
for (const t of TOPICS) {
  if (ids.has(t.id)) fail.push(`Thema doppelt: ${t.id}`)
  ids.add(t.id)
  for (const s of t.see ?? []) if (!topicById(s)) fail.push(`${t.id}: Verweis auf fehlendes Thema ${s}`)
  if (t.tour && !tourById(t.tour)) fail.push(`${t.id}: Tutorial ${t.tour} fehlt`)
}

// PFLICHT: Themen, die erklären, woher Zahlen kommen, was geprüft wird und was nicht – sie dürfen nicht verloren gehen
for (const id of ['easyeda', 'easyeda-hand', 'easyeda-ki', 'easyeda-fragen', 'head-bar', 'inputs', 'check-open', 'check-wiring', 'check-dfm', 'basis', 'accuracy', 'measure', 'bench-findings', 'firmware', 'losses', 'pin-names', 'blind-vias', 'sch-print', 'kicad-export', 'bom-fab', 'package-check', 'release-bundle', 'view-board', 'view-labels', 'case'])
  if (!topicById(id)) fail.push(`Thema ${id} fehlt`)
// Was die Entwurfsprüfung nicht sieht, steht vollständig in der Hilfe
const openText = JSON.stringify(topicById('check-open')?.body)
for (const b of REVIEW_BLIND) if (!openText.includes(JSON.stringify(b.text).slice(1, -1))) fail.push(`check-open: „${b.id}" fehlt`)
// jedes Thema ist über einen Verweis, eine F1-Marke oder die Gruppenliste sinnvoll einsortiert; Gruppe muss es geben
for (const t of TOPICS) if (!HELP_GROUPS.includes(t.group)) fail.push(`${t.id}: Gruppe „${t.group}" gibt es nicht`)

// data-help in den Oberflächendateien (feste Werte und Werte in Ausdrücken)
const dir = join(here, '..', 'src', 'renderer', 'src')
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : [])
let marks = 0
for (const f of files(dir)) {
  const src = readFileSync(f, 'utf8')
  for (const m of src.matchAll(/data-help="([^"<]+)"/g)) { marks++; if (!topicById(m[1])) fail.push(`${f}: data-help="${m[1]}" ohne Thema`) }
  for (const m of src.matchAll(/data-help=\{([^}]+)\}/g)) for (const q of m[1].matchAll(/[?:]\s*'([a-z0-9-]+)'/g)) if (!topicById(q[1])) fail.push(`${f}: data-help → '${q[1]}' ohne Thema`)
  for (const m of src.matchAll(/\[data-help="([^"]+)"\]/g)) if (!topicById(m[1])) fail.push(`${f}: Selektor auf ${m[1]} ohne Thema`)
}
// F1 öffnet an diesen Stellen das eigene Thema und nicht das allgemeine der Umgebung
const at: [string, string][] = [
  ['approvals.tsx', 'head-bar'], ['headBar.tsx', 'head-bar'], ['electricPanel.tsx', 'head-bar'], ['checkMarks.tsx', 'checks'], ['basisNote.tsx', 'basis'], ['lossFields.tsx', 'losses'],
  ['bench/findings.tsx', 'bench-findings'], ['bench/workbench.tsx', 'bench-findings'], ['bench/workbench.tsx', 'circuit-sim'], ['bench/workbench.tsx', 'firmware'], ['bench/studies.tsx', 'circuit-sim'], ['measurePanel.tsx', 'firmware'],
  ['schematicView.tsx', 'sch-print'], ['packageCheckPanel.tsx', 'package-check'], ['fabPanel.tsx', 'package-check'], ['fabPanel.tsx', 'release-bundle'], ['bomPanel.tsx', 'kicad-export'],
  ['viewPanel.tsx', 'view-board'], ['viewPanel.tsx', 'view-labels'], ['finishPanel.tsx', 'view-board'], ['printPanel.tsx', 'view-labels'], ['dfmRows.tsx', 'check-dfm'], ['checksPanel.tsx', 'check-open'], ['quelleView.tsx', 'easyeda'], ['quelleView.tsx', 'easyeda-hand']
]
for (const [f, id] of at) {
  if (!topicById(id)) fail.push(`F1-Marke ${id}: Thema fehlt`)
  const v = [...readFileSync(join(dir, f), 'utf8').matchAll(/data-help=("[^"]*"|\{[^}]*\})/g)].map(m => m[1])
  if (!v.some(x => x === `"${id}"` || x.includes(`'${id}'`))) fail.push(`${f}: data-help für „${id}" fehlt`)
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

// ein Befehl (npm run help:shots) erneuert jedes Bild; was kein Thema zeigt, liegt auch nicht herum
{
  const used = new Set(TOPICS.flatMap(t => t.body.flatMap(b => 'shot' in b ? [b.shot] : []))), cjs = readFileSync(join(here, '..', 'tools', 'help-shots.cjs'), 'utf8')
  for (const n of used) if (!cjs.includes(`\n  '${n}': \``)) fail.push(`tools/help-shots.cjs: Aufnahme für ${n} fehlt`)
  for (const m of cjs.matchAll(/^  '([a-z0-9-]+)': `/gm)) if (!used.has(m[1])) fail.push(`tools/help-shots.cjs: Aufnahme ${m[1]} nutzt kein Thema`)
  for (const d of [pub, join(here, '..', 'docs', 'img')]) {
    const have = readdirSync(d).filter(f => f.endsWith('.jpg')).map(f => f.slice(0, -4))
    for (const n of have) if (!used.has(n)) fail.push(`${d}: Bild ${n}.jpg nutzt kein Thema`)
    for (const n of used) if (!have.includes(n)) fail.push(`${d}: Bild ${n}.jpg fehlt`)
  }
  for (const n of Object.keys(shots)) if (!used.has(n)) fail.push(`shots.json: ${n} nutzt kein Thema`)
  // jede Markierung im Bild steht auch in der Legende
  for (const t of TOPICS) for (const b of t.body) if ('shot' in b) for (const k of Object.keys(shots[b.shot]?.marks ?? {})) if (!b.marks || !(k in b.marks)) fail.push(`${t.id}: Bild ${b.shot} – Nummer ${k} steht nicht in der Legende`)
}

// feste Bilder und Schaubilder: vorhanden, in der Anleitung gleich, nichts liegt herum; Schaubilder beschreiben sich für Vorleseprogramme
{
  const used = new Set(TOPICS.flatMap(t => t.body.flatMap(b => 'pic' in b ? [b.pic] : []))), a = join(pub, 'bild'), d = join(here, '..', 'docs', 'img', 'bild')
  for (const n of used) for (const x of [a, d]) if (!existsSync(join(x, n))) fail.push(`${x}: ${n} fehlt (npx tsx tools/docs.ts)`)
  for (const n of used) if (existsSync(join(d, n)) && existsSync(join(a, n)) && !readFileSync(join(a, n)).equals(readFileSync(join(d, n)))) fail.push(`docs/img/bild/${n} ist veraltet (npx tsx tools/docs.ts)`)
  for (const x of [a, d]) for (const n of readdirSync(x)) if (!used.has(n)) fail.push(`${x}: ${n} nutzt kein Thema`)
  for (const n of used) if (n.endsWith('.svg') && !/<title>[^<]+<\/title><desc>[^<]+<\/desc>/.test(readFileSync(join(a, n), 'utf8'))) fail.push(`${n}: Beschreibung fehlt`)
}
// EasyEDA steht gleich nach dem Einstieg und fest oben in der Hilfe; F1 über Kachel, Leiste und Runden führt dorthin
if (HELP_GROUPS[1] !== 'EasyEDA') fail.push('Gruppe EasyEDA steht nicht an zweiter Stelle')
if (!/onTopic\('easyeda'\)/.test(readFileSync(join(dir, 'help', 'HelpView.tsx'), 'utf8'))) fail.push('Hilfe: fester Knopf „EasyEDA + BoardLab“ fehlt')

// Tutorials: Schritte vollständig, Ziele beschrieben
for (const tour of TOURS) {
  if (!tour.steps.length) fail.push(`Tutorial ${tour.id} ohne Schritte`)
  tour.steps.forEach((s, i) => { if (!s.info && !s.find) fail.push(`Tutorial ${tour.id}, Schritt ${i + 1}: verlangt einen Klick, zeigt aber auf nichts`) })
}

// Ziele der Tutorials: Klassen in den Selektoren muss es in der Oberfläche geben (sonst zeigt der Rahmen ins Leere)
const ui = files(dir).filter(f => !/[\\/]help[\\/]/.test(f)).map(f => readFileSync(f, 'utf8')).join('\n')
for (const m of readFileSync(join(dir, 'help', 'tours.ts'), 'utf8').matchAll(/(?:sel|section)\('([^']+)'\)/g))
  for (const c of m[1].matchAll(/\.([a-z][\w-]*)/g)) if (!new RegExp(`[\"'\`\\s]${c[1]}[\"'\`\\s$]`).test(ui)) fail.push(`Tutorials: Klasse .${c[1]} gibt es in der Oberfläche nicht mehr`)
// „übernommen" steht schon im Hinweistext der Änderungsliste: Der Schritt darf erst nach dem Übernehmen als erledigt gelten
if (/asideHas\(\/übernommen\/\)/.test(readFileSync(join(dir, 'help', 'tours.ts'), 'utf8'))) fail.push('Tutorial design: „übernommen" trifft schon den Hinweistext')

// Suche
if (searchTopics('leiterbahn breite')[0]?.id.startsWith('layout') !== true) fail.push('Suche „leiterbahn breite" findet kein Layout-Thema zuerst')
if (searchTopics('xyzzy').length) fail.push('Suche nach Unsinn liefert Treffer')

if (fail.length) { console.error(fail.join('\n')); process.exit(1) }
console.log(`Hilfe: ${TOPICS.length} Themen, ${TOURS.length} Tutorials, ${marks} F1-Marken, ${nShots} Bilder – alles in Ordnung`)
