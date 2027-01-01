// Wissensbasis: Paket lesen, Abschnitte, Wortsuche, eigene Unterlagen und Korrekturen, Update des Grundwissens und die
// Speicherdatei. Was Fassungen bis 0.24 mit lokalen Modellen darin abgelegt haben, bleibt erhalten und stört nicht.
//   npx tsx tests/knowledge.ts
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Knowledge, chunkPlain, emptyState, parsePack, sha, tokens, type KnowledgeState, type PackDoc } from '../src/assistant/knowledge'
import { knowledgeFile, ownDocId } from '../src/main/knowledgeStore'
import { packDocs, helpDocs } from '../src/assistant/knowledgeSources'
import { buildPack } from '../tools/wissen'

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
ok(tokens('Kondensatoren').join() === tokens('Kondensator').join(), 'Wortstämme: Kondensatoren = Kondensator')

// ---------- Suche ohne Vektoren: findet die Wortsuche die richtigen Themen? ----------
const kb = new Knowledge()
kb.syncBuiltin(pack, 'grund'); kb.syncBuiltin(help, 'hilfe')
const quiz = pack.flatMap(d => d.quiz)
let top4 = 0
for (const q of quiz) { const hits = kb.search(q.q, 4); if (hits.some(h => h.chunk.doc === q.doc)) top4++ }
const recall = top4 / quiz.length
console.log(`       Wortsuche: richtiges Thema bei ${top4} von ${quiz.length} Prüffragen unter den ersten 4 (${Math.round(recall * 100)} %)`)
ok(recall >= 0.75, 'Wortsuche findet für mindestens 75 % der Fragen das richtige Thema')
const ui = kb.search('Wie öffne ich die Befehlspalette?', 3)
ok(ui.some(h => h.chunk.source === 'hilfe'), `Bedienfragen finden die Hilfe (${ui[0]?.chunk.title})`)

// ---------- kleine Wissensbasis ----------
{
  const k = new Knowledge(); k.put('a', 'eigen', 'Notiz', 'h', chunkPlain('a', 'Notiz', 'Der Baustein XQ-77 braucht einen Pull-up.'))
  ok((k.search('XQ-77', 3)).length === 1 && !(k.search('Tantal', 3)).length, 'auch bei einem einzigen Abschnitt zählt der genaue Treffer')
}

// ---------- Update: geänderter Text; Aufbewahrtes aus Fassungen bis 0.24 ----------
const doc0 = pack.find(d => d.id === quiz[0].doc)!, mine = kb.st.chunks.filter(c => c.doc === doc0.id), target = mine[0].id, odd = 'xyzzy quux frobnitz'
ok(!kb.search(odd, 4).length, 'Unsinnsfrage findet nichts')
for (const c of mine) c.vec = [1, 2]
mine[0].anchors = [{ q: odd }]; kb.refresh()
ok(kb.search(odd, 4)[0]?.chunk.id === target, 'früher gelernte Fragen führen weiter zum Abschnitt')
const changed: PackDoc = { ...doc0, hash: doc0.hash + 'x', sections: doc0.sections.map(s => target.endsWith('#' + s.title) ? { ...s, text: s.text + ' Ergänzt.' } : s) }
const d = kb.syncBuiltin([...pack.filter(x => x.id !== doc0.id), changed], 'grund')
ok(d.changed.length === 1 && d.changed[0] === doc0.id && d.added.length === 0, 'Update erkennt genau das geänderte Thema')
const t2 = kb.st.chunks.find(c => c.id === target)!
ok(!t2.vec && t2.anchors?.some(a => a.q === odd) === true && kb.st.chunks.filter(c => c.doc === doc0.id && c.id !== target).every(c => c.vec?.length === 2), 'Aufbewahrtes bleibt am Abschnitt, Vektoren nur bei unverändertem Text')
const gone = kb.syncBuiltin(pack.filter(x => x.id !== 'grundlagen'), 'grund')
ok(gone.removed.includes('grundlagen') && !kb.st.chunks.some(c => c.doc === 'grundlagen'), 'entfallenes Thema verschwindet')
kb.syncBuiltin(pack, 'grund')

// ---------- eigene Unterlagen und Korrekturen ----------
const own = chunkPlain('eigen-x', 'Mein Datenblatt', 'Der Baustein XQ-77 braucht 2,2 µF am Pin VCAP.\n\n' + 'Füllwort '.repeat(300), 'eigen')
ok(own.length >= 2 && own.every(c => c.text.split(/\s+/).length <= 270), `lange Texte werden in Abschnitte geteilt (${own.length})`)
kb.put('eigen-x', 'eigen', 'Mein Datenblatt', 'h1', own)
const oh = kb.search('Was braucht XQ-77 an VCAP?', 3)
ok(oh[0]?.chunk.doc === 'eigen-x', 'eigene Unterlage wird gefunden')
kb.put('korrektur-1', 'korrektur', 'Korrektur', 'h2', chunkPlain('korrektur-1', 'Korrektur', 'Frage: Pull-up I2C?\nRichtig ist: bei uns immer 2,2 kΩ', 'korrektur'))
ok(kb.search('Pull-up I2C Korrektur', 6).some(h => h.chunk.source === 'korrektur'), 'Korrekturen werden gefunden und sind als solche erkennbar')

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
    /** So legt eine Fassung bis 0.24 im anderen Fenster Gelerntes ab */
    const learnt = (k: Knowledge, q: string) => { const c = k.st.chunks.find(c => c.doc === 'alt')!; c.anchors = [...c.anchors ?? [], { q }] }
    const first = open(); add(first.k, 'alt', 'Schon immer da'); add(first.k, 'weg', 'Kommt weg'); first.save()
    const A = open(), B = open(), now = () => open().k.st, ids = () => Object.keys(now().docs).sort().join()
    add(A.k, 'A1', 'Unterlage aus Fenster A'); A.k.remove('weg'); A.save(); add(B.k, 'B1', 'Korrektur aus Fenster B'); learnt(B.k, 'Frage B'); B.save()
    ok(ids() === 'A1,B1,alt' && now().chunks.filter(c => c.doc === 'A1').length === 1, 'zwei Fenster: beide Unterlagen bleiben, Entferntes kommt nicht zurück')
    learnt(A.k, 'Frage A'); A.k.st.learned['x:m'] = { at: '2026-01' }; A.save()
    ok(now().chunks.find(c => c.doc === 'alt')!.anchors!.map(a => a.q).sort().join() === 'Frage A,Frage B', 'in beiden angelernt: Die gemerkten Fragen beider bleiben')
    ok(B.f.pull(B.k.st) && !!B.k.st.docs.A1 && !!B.k.st.learned['x:m'] && !B.f.pull(B.k.st), 'das andere Fenster übernimmt den Stand, sobald es nachsieht')
    B.k.remove('B1'); delete B.k.st.learned['x:m']; B.save(); A.save(); ok(ids() === 'A1,alt' && !Object.keys(now().learned).length, 'was ein Fenster entfernt, schreibt das andere nicht zurück')
  }
  ok(existsSync(file) && !readdirSync(dir).some(f => /\.(tmp|sperre)$/.test(f)), 'keine Zwischendateien')
  // Sperre: eine liegengebliebene hält nicht auf, eine fremde bleibt liegen
  {
    const f3 = join(dir, 'sperre.json'), lock = f3 + '.sperre', dead = spawnSync(process.execPath, ['-e', '0']).pid, quick = (id: number) => { writeFileSync(lock, String(id)); const t = performance.now(); knowledgeFile(f3).save(st('x')); return performance.now() - t }
    const a = quick(dead), b = quick(process.pid); ok(a < 500 && b < 500 && !existsSync(lock), `Sperre eines abgestürzten Programms zählt sofort nicht mehr (${Math.round(a)} ms, ${Math.round(b)} ms)`)
    const s = st('y'); knowledgeFile(f3).save(Object.assign(Object.create({ toJSON() { writeFileSync(lock, 'fremd'); return { ...this } } }) as typeof s, s))
    ok(readFileSync(lock, 'utf8') === 'fremd' && !!knowledgeFile(f3).load()?.docs.y, 'die Sperre eines anderen Fensters bleibt liegen'); rmSync(lock)
  }
  // Datei einer Fassung bis 0.24 mit Lernstand und Vektoren: laden, ergänzen, speichern – nichts davon geht verloren
  {
    const f4 = join(dir, 'alt.json'), stand = { model: 'beispiel:8b', k: 4, ok: 9, total: 10, first: { ok: 7, total: 10 }, rounds: 2, seconds: 3, pack: 'p', at: '2026-12-01', weak: ['Frage'] }
    writeFileSync(f4, JSON.stringify({ schema: 1, embedModel: 'beispiel-suche', docs: { n: { source: 'eigen', title: 'Notiz', hash: 'h', at: '2026-12-01' } }, chunks: [{ id: 'n#1', source: 'eigen', doc: 'n', title: 'Notiz', text: 'Alte Notiz', hash: 'x', vec: [0.1, 0.2], anchors: [{ q: 'Alte Frage', vec: [0.3, 0.4] }] }], learned: { 'server:beispiel:8b': stand } }))
    const f = knowledgeFile(f4), k = new Knowledge(f.load()); k.syncBuiltin(pack, 'grund'); k.put('neu', 'eigen', 'Neu', 'h', chunkPlain('neu', 'Neu', 'Neue Notiz')); f.save(k.st)
    const now = JSON.parse(readFileSync(f4, 'utf8')) as KnowledgeState, c = now.chunks.find(x => x.id === 'n#1')
    ok(k.search('Alte Notiz', 2)[0]?.chunk.id === 'n#1' && !!now.docs.neu && now.embedModel === 'beispiel-suche' && c?.vec?.join() === '0.1,0.2' && c.anchors?.[0].vec?.join() === '0.3,0.4' && JSON.stringify(now.learned['server:beispiel:8b']) === JSON.stringify(stand), 'Datei aus einer älteren Fassung: durchsuchbar, Lernstand und Vektoren bleiben stehen')
  }
  rmSync(dir, { recursive: true, force: true })
}

// ---------- Kennung eigener Unterlagen ----------
{
  ok(ownDocId({}, 'eigen', 'A', 'BC') !== ownDocId({}, 'eigen', 'AB', 'C') && ownDocId({}, 'eigen', 'A', 'BC') === ownDocId({}, 'eigen', 'A', 'BC'), 'eigene Unterlagen: Titel und Text verschwimmen nicht')
  const legacy = 'eigen-' + sha('A' + 'BC')
  ok(ownDocId({ [legacy]: { source: 'eigen', title: 'A', hash: sha('BC'), at: '' } }, 'eigen', 'A', 'BC') === legacy, 'dieselbe Unterlage aus einer älteren Fassung wird nicht doppelt angelegt')
}

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden')
process.exit(fails ? 1 : 0)
