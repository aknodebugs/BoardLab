// Wissensbasis: Paket lesen, Abschnitte, Suche (Wort + Vektor), Quiz-Prüfung, Anlernen mit Ankern,
// Erhalt des Gelernten bei geändertem Grundwissen, eigene Unterlagen, Korrekturen und Entscheidungsfragen.
//   npx tsx tests/knowledge.ts
import { Knowledge, chunkPlain, contextBlock, isDecision, parsePack, quizOk, tokens, type Embedder, type PackDoc } from '../src/assistant/knowledge'
import { packDocs, helpDocs } from '../src/assistant/knowledgeSources'
import { learn, targetChunk, type LearnProgress } from '../src/assistant/learn'
import { buildPack } from '../tools/wissen'
import type { LocalServer } from '../src/assistant/local'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }

// ---------- Paket ----------
const built = buildPack()
ok(built.problems.length === 0, `Grundwissen: ${built.files} Themen, ${built.sections} Abschnitte, ${built.quiz} Prüffragen${built.problems.length ? ' – ' + built.problems.join('; ') : ''}`)
const pack = packDocs()
ok(pack.length >= 20 && pack.every(d => d.sections.length >= 3 && d.quiz.length >= 3), 'jedes Thema hat Abschnitte und Prüffragen')
ok(pack.every(d => d.sections.some(s => /^Entscheidung/i.test(s.title))), 'jedes Thema hat einen Entscheidungs-Abschnitt')
const help = helpDocs()
ok(help.length >= 50 && help.every(d => d.sections.length >= 1), `Hilfe als Wissen: ${help.length} Themen`)

const md = '---\nid: probe\ntitel: Probe\nstand: 2\n---\n# Probe\n\n## Eins\nText eins über Entkopplung.\n\n## Zwei\nText zwei.\n\n```quiz\nF: Was ist eins?\nE: entkopplung|abblock ; eins\nF: Zweite?\nE: zwei\n```\n'
const pd = parsePack(md)
ok(pd.id === 'probe' && pd.stand === 2 && pd.sections.length === 2 && pd.quiz.length === 2 && pd.quiz[0].expect.length === 2 && pd.quiz[0].expect[0][1] === 'abblock', 'Paketformat: Frontmatter, Abschnitte, Quiz mit Gruppen und Alternativen')
ok(quizOk('Man braucht Abblockkondensatoren, eins pro Pin', pd.quiz[0].expect) && !quizOk('nur eins', pd.quiz[0].expect), 'Quiz: jede Gruppe muss getroffen werden')
ok(quizOk('100 nF direkt am Pin', [['100nf']]) && quizOk('Kondensatoren für Störungen', [['kondensator'], ['stoerung', 'störung']]), 'Quiz: Zahl mit Leerzeichen und Umlaute werden gleich behandelt')
ok(quizOk('Jeder Pin erhält einen 100-nF-Keramikkondensator', [['100 nf'], ['jede']]) && quizOk('P = (10 A)^2 · 0{,}005 Ω = 0{,}5\\, \\text{W}', [['0,5 w']]), 'Quiz: Bindestrich-Einheiten und Formelschreibweise zählen')
ok(tokens('Kondensatoren').join() === tokens('Kondensator').join(), 'Wortstämme: Kondensatoren = Kondensator')

// ---------- Suche ohne Vektoren: findet die Wortsuche die richtigen Themen? ----------
const kb = new Knowledge()
kb.syncBuiltin(pack, 'grund'); kb.syncBuiltin(help, 'hilfe')
const quiz = pack.flatMap(d => d.quiz)
let top4 = 0
for (const q of quiz) { const hits = await kb.search(q.q, 4); if (hits.some(h => h.chunk.doc === q.doc)) top4++ }
const recall = top4 / quiz.length
console.log(`       Wortsuche: richtiges Thema bei ${top4} von ${quiz.length} Prüffragen unter den ersten 4 (${Math.round(recall * 100)} %)`)
ok(recall >= 0.75, 'Wortsuche findet für mindestens 75 % der Fragen das richtige Thema')
const ui = await kb.search('Wie öffne ich die Befehlspalette?', 3)
ok(ui.some(h => h.chunk.source === 'hilfe'), `Bedienfragen finden die Hilfe (${ui[0]?.chunk.title})`)

// ---------- Vektoren (Spielzeug-Einbettung) und Anker ----------
const DIM = 64
const toy: Embedder = async texts => texts.map(t => { const v = new Array(DIM).fill(0); for (const w of tokens(t)) { let h = 0; for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0; v[h % DIM] += 1 } return v })
await kb.embed(toy, 'spielzeug')
ok(kb.st.chunks.every(c => c.vec?.length === DIM) && kb.st.embedModel === 'spielzeug', 'alle Abschnitte bekommen Vektoren')
const q0 = quiz[0], target = targetChunk(kb, q0)!
ok(!!target && target.startsWith(q0.doc + '#'), `Zielabschnitt einer Frage: ${target}`)
const odd = 'xyzzy quux frobnitz'
ok(!(await kb.search(odd, 4, toy)).some(h => h.chunk.id === target), 'Unsinnsfrage findet den Abschnitt nicht')
await kb.anchor(target, odd, toy)
ok((await kb.search(odd, 4, toy)).some(h => h.chunk.id === target), 'nach dem Lernen (Anker) führt die Frage zum Abschnitt')

// ---------- Update: geänderter Text behält Anker, unveränderte Abschnitte behalten Vektoren ----------
const doc0 = pack.find(d => d.id === q0.doc)!
const changed: PackDoc = { ...doc0, hash: doc0.hash + 'x', sections: doc0.sections.map(s => target.endsWith('#' + s.title) ? { ...s, text: s.text + ' Ergänzt.' } : s) }
const otherBefore = kb.st.chunks.find(c => c.doc === doc0.id && c.id !== target)!.vec
const d = kb.syncBuiltin([...pack.filter(x => x.id !== doc0.id), changed], 'grund')
ok(d.changed.length === 1 && d.changed[0] === doc0.id && d.added.length === 0, 'Update erkennt genau das geänderte Thema')
const t2 = kb.st.chunks.find(c => c.id === target)!
ok(!t2.vec && t2.anchors?.some(a => a.q === odd) === true, 'geänderter Abschnitt: Vektor wird neu gerechnet, Gelerntes bleibt')
ok(kb.st.chunks.find(c => c.doc === doc0.id && c.id !== target)!.vec === otherBefore, 'unveränderte Abschnitte behalten ihre Vektoren')
const fresh = kb.freshSince(new Date(Date.now() - 1000).toISOString())
ok(fresh.includes(doc0.id), '„kurz" nach Update sieht das geänderte Thema als neu')
const gone = kb.syncBuiltin(pack.filter(x => x.id !== 'grundlagen'), 'grund')
ok(gone.removed.includes('grundlagen') && !kb.st.chunks.some(c => c.doc === 'grundlagen'), 'entfallenes Thema verschwindet')
kb.syncBuiltin(pack, 'grund')

// ---------- eigene Unterlagen und Korrekturen ----------
const own = chunkPlain('eigen-x', 'Mein Datenblatt', 'Der Baustein XQ-77 braucht 2,2 µF am Pin VCAP.\n\n' + 'Füllwort '.repeat(300), 'eigen')
ok(own.length >= 2 && own.every(c => c.text.split(/\s+/).length <= 270), `lange Texte werden in Abschnitte geteilt (${own.length})`)
kb.put('eigen-x', 'eigen', 'Mein Datenblatt', 'h1', own)
const oh = await kb.search('Was braucht XQ-77 an VCAP?', 3, toy)
ok(oh[0]?.chunk.doc === 'eigen-x', 'eigene Unterlage wird gefunden')
ok(contextBlock(oh).includes('eigene Unterlage des Nutzers') && contextBlock(oh).startsWith('Nachschlagewerk'), 'Fundstellen werden mit Quelle nummeriert')
kb.put('korrektur-1', 'korrektur', 'Korrektur', 'h2', chunkPlain('korrektur-1', 'Korrektur', 'Frage: Pull-up I2C?\nRichtig ist: bei uns immer 2,2 kΩ', 'korrektur'))
ok(contextBlock(await kb.search('Pull-up I2C Korrektur', 6, toy)).includes('hat Vorrang'), 'Korrekturen sind als vorrangig markiert')

// ---------- Entscheidungsfragen ----------
ok(isDecision('Soll ich einen LDO oder einen Schaltregler nehmen?') && isDecision('Welchen Kondensator nehme ich für die Entkopplung?') && isDecision('Wie verlege ich USB besser, auf welcher Lage?'), 'Entscheidungsfragen werden erkannt')
ok(!isDecision('Färbe das Netz GND blau') && !isDecision('Wie viele Pads hat +12V?'), 'Aufträge sind keine Entscheidungsfragen')

// ---------- Anlernen mit Spielzeug-Modell ----------
// Das „Modell" antwortet mit dem Text des ersten Fundabschnitts – richtig also genau dann, wenn die Suche den
// richtigen Abschnitt liefert. Ohne Vektoren und Anker scheitern die umformulierten Fragen; Lernen soll helfen.
const server: LocalServer = { id: 'ollama', name: 'Ollama', kind: 'ollama', base: 'http://test' }
const fake = (async (_u: string, init: { body: string }) => {
  const b = JSON.parse(init.body) as { messages: { role: string; content: string }[] }
  const sys = b.messages[0].content, user = b.messages[b.messages.length - 1].content
  let out: string
  if (user.startsWith('Formuliere')) out = 'Unsinnsfrage ' + user.length   // Umformulierung: ohne Fachwörter
  else { const m = /\[1\][^\n]*\n([\s\S]*?)(\n\n\[2\]|$)/.exec(sys); out = m ? m[1] : 'weiß nicht' }
  const line = JSON.stringify({ message: { content: out }, done: true }) + '\n'
  return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(line)); c.close() } }), { status: 200 })
}) as unknown as typeof fetch
const kb2 = new Knowledge(); kb2.syncBuiltin(pack.slice(0, 4), 'grund'); await kb2.embed(toy, 'spielzeug')
const q2 = pack.slice(0, 4).flatMap(x => x.quiz)
const prog: LearnProgress[] = []
let saves = 0
const st = await learn({ kb: kb2, quiz: q2, fresh: [], mode: 'gruendlich', server, model: 'spielzeug', embedder: toy, pack: 'p1', signal: new AbortController().signal, save: () => { saves++ }, f: fake, now: (() => { let t = 0; return () => (t += 500) })() }, p => prog.push(p))
ok(!!st && st.total === q2.length && saves >= 1, `gründlich: ${st?.first.ok} → ${st?.ok} von ${st?.total} Fragen, gespeichert`)
ok(!!st && st.ok >= st.first.ok, 'nach dem Lernen sitzen mindestens so viele Fragen wie vorher')
ok(prog.some(p => p.eta !== null && p.eta > 0) && prog.at(-1)?.state === 'fertig', 'Fortschritt mit Restzeit, endet mit „fertig"')
ok(kb2.st.learned.spielzeug?.pack === 'p1', 'Lernstand je Modell mit Grundwissen-Stand gespeichert')

// Dauerlauf: Runde 2 mit Umformulierungen; die werden als Anker gelernt → Runde 3 findet sie
const before = kb2.stats().anchors
const st2 = await learn({ kb: kb2, quiz: q2.slice(0, 6), fresh: [], mode: 'dauer', server, model: 'spielzeug', embedder: toy, prev: st!, pack: 'p1', signal: new AbortController().signal, save: () => {}, f: fake, maxRounds: 2 }, () => {})
ok(!!st2 && st2.rounds === 2, 'Dauerlauf läuft Runde um Runde')
ok(kb2.stats().anchors > before, `Dauerlauf lernt neue Wege zu den Abschnitten (${before} → ${kb2.stats().anchors} Anker)`)

// kurz: nur Neues/Schwaches plus Stichprobe
const st3 = await learn({ kb: kb2, quiz: q2, fresh: [pack[0].id], mode: 'kurz', server, model: 'spielzeug', embedder: toy, prev: st!, pack: 'p2', signal: new AbortController().signal, save: () => {}, f: fake }, () => {})
ok(!!st3 && st3.total <= Math.max(15, 2 + st!.weak.length) && st3.pack === 'p2', `kurz fragt nur ${st3?.total} Fragen`)

// abbrechen
const ctl = new AbortController()
const r4 = await learn({ kb: kb2, quiz: q2, fresh: [], mode: 'gruendlich', server, model: 'spielzeug', pack: 'p1', signal: ctl.signal, save: () => {}, f: fake }, p => { if (p.done >= 2) ctl.abort() })
ok(r4 === null, 'Abbrechen hält an, Gelerntes bleibt')

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden')
process.exit(fails ? 1 : 0)
