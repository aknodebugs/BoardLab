// Wissensbasis: Paket lesen, Abschnitte, Suche (Wort + Vektor), Quiz-Prüfung, Anlernen mit Ankern,
// Erhalt des Gelernten bei geändertem Grundwissen, eigene Unterlagen, Korrekturen und Entscheidungsfragen.
//   npx tsx tests/knowledge.ts
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Knowledge, chunkPlain, contextBlock, emptyState, isDecision, parsePack, quizOk, sha, tokens, type Embedder, type LearnState, type PackDoc } from '../src/assistant/knowledge'
import { forgetLearned, knowledgeFile, learnedFor, learnedView, ownDocId } from '../src/main/knowledgeStore'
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
ok(!quizOk('Bis 11 A', [['1a']]) && !quizOk('etwa 0,1 A', [['1a']]) && !quizOk('100 Ω', [['10']]) && !quizOk('10,5 mm', [['10']]) && quizOk('1 A, 10 mm und 10, 20', [['1a'], ['10'], ['20']]), 'Quiz: Zahlen zählen nur ganz – „1a" steckt nicht in „11 A", „10" nicht in „100"')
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

// ---------- anderes Suchmodell, mittendrin abgebrochen ----------
{
  const k = new Knowledge(); k.syncBuiltin(pack.slice(0, 6), 'grund'); await k.embed(toy, 'alt')
  await k.anchor(k.st.chunks[0].id, 'Beispielfrage', toy)
  const stopAt = new AbortController(), small: Embedder = async t => { stopAt.abort(); return t.map(() => [1, 2]) }
  await k.embed(small, 'neu', undefined, false, stopAt.signal)
  const done = k.st.chunks.filter(c => c.vec).length
  ok(done === 16 && k.st.chunks.every(c => !c.vec || c.vec.length === 2) && !k.st.chunks[0].anchors![0].vec, 'Wechsel des Suchmodells abgebrochen: keine Vektoren des alten Modells mehr unter dem Namen des neuen')
  let n = 0
  await k.embed(async t => { n += t.length; return t.map(() => [1, 2]) }, 'neu')
  ok(k.st.chunks.every(c => c.vec?.length === 2) && k.st.chunks[0].anchors![0].vec?.length === 2 && n === k.st.chunks.length - done + 1, 'der nächste Lauf rechnet nur das Fehlende')
}
// ---------- kleine Wissensbasis ----------
{
  const k = new Knowledge(); k.put('a', 'eigen', 'Notiz', 'h', chunkPlain('a', 'Notiz', 'Der Baustein XQ-77 braucht einen Pull-up.'))
  ok((await k.search('XQ-77', 3)).length === 1 && !(await k.search('Tantal', 3)).length, 'auch bei einem einzigen Abschnitt zählt der genaue Treffer')
}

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

// abbrechen, während das Modell gerade antwortet: die Anfrage endet mit einem Fehler – gemeldet wird trotzdem „abgebrochen"
const cut = (after: number, c: AbortController) => { let n = 0; return (async (u: string, i: { body: string }) => { if (++n > after) { c.abort(); throw new DOMException('This operation was aborted', 'AbortError') } return fake(u, i as RequestInit) }) as unknown as typeof fetch }
{
  const c = new AbortController(), seen: LearnProgress[] = []
  let kept = 0
  const r = await learn({ kb: kb2, quiz: q2, fresh: [], mode: 'gruendlich', server, model: 'spielzeug', pack: 'p1', signal: c.signal, save: () => { kept++ }, f: cut(3, c) }, p => seen.push(p))
  ok(r === null && seen.at(-1)?.state === 'abgebrochen' && kept === 1, `Abbruch mitten in einer Antwort ist kein Fehler (${seen.at(-1)?.state}: ${seen.at(-1)?.message})`)
  const c2 = new AbortController(), seen2: LearnProgress[] = []
  let per = 0
  const count = (async (u: string, i: RequestInit) => { per++; return fake(u, i) }) as typeof fetch
  await learn({ kb: kb2, quiz: q2.slice(0, 3), fresh: [], mode: 'gruendlich', server, model: 'spielzeug', pack: 'p1', signal: new AbortController().signal, save: () => {}, f: count }, () => {})
  const r2 = await learn({ kb: kb2, quiz: q2.slice(0, 3), fresh: [], mode: 'dauer', server, model: 'spielzeug', key: 'lmstudio:spielzeug', pack: 'p9', signal: c2.signal, save: () => {}, f: cut(per + 2, c2) }, p => seen2.push(p))
  ok(r2?.pack === 'p9' && r2.rounds === 1 && seen2.at(-1)?.state === 'fertig' && kb2.st.learned['lmstudio:spielzeug'] === r2 && kb2.st.learned.spielzeug.pack === 'p1', 'Dauerlauf in Runde 2 gestoppt: Stand der ersten Runde gilt, getrennt nach Server')
  const c3 = new AbortController(), seen3: LearnProgress[] = []
  await learn({ kb: kb2, quiz: q2, fresh: [], mode: 'gruendlich', server, model: 'spielzeug', pack: 'p1', signal: c3.signal, save: () => {}, f: (async () => { throw new Error('Server weg') }) as typeof fetch }, p => seen3.push(p))
  ok(seen3.at(-1)?.state === 'fehler' && /Server weg/.test(seen3.at(-1)?.message ?? ''), 'ein echter Fehler bleibt ein Fehler')
}

// ---------- Speicherdatei ----------
{
  const dir = mkdtempSync(join(tmpdir(), 'boardlab-wissen-')), file = join(dir, 'wissen.json')
  const st = (doc: string) => { const k = new Knowledge(); k.put(doc, 'eigen', doc, 'h', chunkPlain(doc, doc, 'Text ' + doc)); return k.st }
  const a = knowledgeFile(file)
  ok(a.load() === undefined, 'noch keine Wissensbasis: leer')
  a.save(st('eins')); a.save(st('zwei'))
  ok(!!knowledgeFile(file).load()?.docs.zwei && !!JSON.parse(readFileSync(file + '.bak', 'utf8')).docs.eins, 'gespeichert, die vorige Fassung liegt daneben')
  for (const [bad, what] of [['', 'leer'], ['{"schema":1,"docs":{"zw', 'abgeschnitten'], ['null', 'null'], ['{"schema":9}', 'aus einer neueren Fassung']] as const) {
    writeFileSync(file, bad)
    const b = knowledgeFile(file), got = b.load()
    b.save({ ...(got ?? emptyState()), learned: {} })
    ok(!!got?.docs.eins && !!JSON.parse(readFileSync(file + '.bak', 'utf8')).docs.eins && readFileSync(file + '.defekt', 'utf8') === bad && !!knowledgeFile(file).load()?.docs.eins, `Datei ${what}: vorige Fassung gilt und wird nicht überschrieben`)
  }
  // Zwei Fenster: Jedes hat beim Start geladen und schreibt danach seinen ganzen Stand
  {
    const f2 = join(dir, 'zwei.json'), add = (k: Knowledge, id: string, t: string) => k.put(id, 'eigen', t, sha(t), chunkPlain(id, t, t, 'eigen')), open = () => { const f = knowledgeFile(f2), k = new Knowledge(f.load()); return { f, k, save: () => { if (f.save(k.st)) k.refresh() } } }
    const first = open(); add(first.k, 'alt', 'Schon immer da'); add(first.k, 'weg', 'Kommt weg'); first.save()
    const A = open(), B = open(), now = () => open().k.st, ids = () => Object.keys(now().docs).sort().join()
    add(A.k, 'A1', 'Unterlage aus Fenster A'); A.k.remove('weg'); A.save(); add(B.k, 'B1', 'Korrektur aus Fenster B'); await B.k.anchor(B.k.st.chunks.find(c => c.doc === 'alt')!.id, 'Frage B'); B.save()
    ok(ids() === 'A1,B1,alt' && now().chunks.filter(c => c.doc === 'A1').length === 1, 'zwei Fenster: beide Unterlagen bleiben, Entferntes kommt nicht zurück')
    await A.k.anchor(A.k.st.chunks.find(c => c.doc === 'alt')!.id, 'Frage A'); A.k.st.learned['x:m'] = { model: 'm', at: '2026-01' } as LearnState; A.save()
    ok(now().chunks.find(c => c.doc === 'alt')!.anchors!.map(a => a.q).sort().join() === 'Frage A,Frage B', 'in beiden angelernt: Die gemerkten Fragen beider bleiben')
    ok(B.f.pull(B.k.st) && !!B.k.st.docs.A1 && !!B.k.st.learned['x:m'] && !B.f.pull(B.k.st), 'das andere Fenster übernimmt den Stand, sobald es nachsieht')
    B.k.remove('B1'); forgetLearned(B.k.st.learned, 'm'); B.save(); A.save(); ok(ids() === 'A1,alt' && !Object.keys(now().learned).length, 'was ein Fenster entfernt, schreibt das andere nicht zurück')
  }
  ok(existsSync(file) && !readdirSync(dir).some(f => /\.(tmp|sperre)$/.test(f)), 'keine Zwischendateien')
  // Sperre: eine liegengebliebene hält nicht auf, eine fremde bleibt liegen
  {
    const f3 = join(dir, 'sperre.json'), lock = f3 + '.sperre', dead = spawnSync(process.execPath, ['-e', '0']).pid, quick = (id: number) => { writeFileSync(lock, String(id)); const t = performance.now(); knowledgeFile(f3).save(st('x')); return performance.now() - t }
    const a = quick(dead), b = quick(process.pid); ok(a < 500 && b < 500 && !existsSync(lock), `Sperre eines abgestürzten Programms zählt sofort nicht mehr (${Math.round(a)} ms, ${Math.round(b)} ms)`)
    const s = st('y'); knowledgeFile(f3).save(Object.assign(Object.create({ toJSON() { writeFileSync(lock, 'fremd'); return { ...this } } }) as typeof s, s))
    ok(readFileSync(lock, 'utf8') === 'fremd' && !!knowledgeFile(f3).load()?.docs.y, 'die Sperre eines anderen Fensters bleibt liegen'); rmSync(lock)
  }
  rmSync(dir, { recursive: true, force: true })
}

// ---------- Lernstand je Server, Kennung eigener Unterlagen ----------
{
  const s = (model: string, at: string) => ({ model, at }) as LearnState
  const l = { 'qwen3:8b': s('qwen3:8b', '2026-01'), 'ollama:qwen3:8b': s('qwen3:8b', '2026-03'), 'lmstudio:qwen3:8b': s('qwen3:8b', '2026-02'), 'jan:x': s('x', '2026-02') }
  ok(learnedFor(l, 'lmstudio', 'qwen3:8b')?.at === '2026-02' && learnedFor(l, 'jan', 'qwen3:8b')?.at === '2026-01' && !learnedFor(l, 'jan', 'y'), 'Lernstand je Server; ein alter Eintrag ohne Server gilt weiter')
  const v = learnedView(l)
  ok(v['qwen3:8b'].at === '2026-03' && v['lmstudio:qwen3:8b'].at === '2026-02' && v.x.at === '2026-02', 'unter dem bloßen Namen steht der jüngste Stand')
  const one = { ...l }, all = { ...l }
  forgetLearned(one, 'ollama:qwen3:8b'); forgetLearned(all, 'qwen3:8b')
  ok(Object.keys(one).join() === 'lmstudio:qwen3:8b,jan:x' && Object.keys(all).join() === 'jan:x', 'Vergessen: ein Server oder das Modell überall')
  ok(ownDocId({}, 'eigen', 'A', 'BC') !== ownDocId({}, 'eigen', 'AB', 'C') && ownDocId({}, 'eigen', 'A', 'BC') === ownDocId({}, 'eigen', 'A', 'BC'), 'eigene Unterlagen: Titel und Text verschwimmen nicht')
  const legacy = 'eigen-' + sha('A' + 'BC')
  ok(ownDocId({ [legacy]: { source: 'eigen', title: 'A', hash: sha('BC'), at: '' } }, 'eigen', 'A', 'BC') === legacy, 'dieselbe Unterlage aus einer älteren Fassung wird nicht doppelt angelegt')
}

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden')
process.exit(fails ? 1 : 0)
