// Dialog „Wissen": was der Assistent weiß (Grundwissen, Hilfe, eigene Unterlagen, Korrekturen), wie gut das lokale
// Modell es beherrscht, und Anlernen kurz / gründlich / im Dauerlauf – mit Fortschritt und Restzeit.
import { useEffect, useRef, useState } from 'react'
import { Modal } from './layerDialog'
import { chatApi, type LearnMode, type LearnProgress, type SetupProgress, type WissenHit, type WissenState } from './platform'
import { dauer } from './tuneDialog'
import { withPdf } from './pdfLib'
import { errText, Latest, useOnce } from './asyncGuard'
import { learnedOf, localKey, localName } from './localModels'

const MODES: { id: LearnMode; label: string; what: string }[] = [
  { id: 'kurz', label: 'Kurz', what: 'Nur Neues aus dem letzten Update, was bisher nicht saß, und eine Stichprobe.' },
  { id: 'gruendlich', label: 'Gründlich', what: 'Alle Prüffragen zu allen Themen, die Suche wird komplett neu aufgebaut.' },
  { id: 'dauer', label: 'Dauerlauf', what: 'Wie gründlich, danach Runde um Runde mit umformulierten Fragen – lernt immer neue Wege zum Wissen, bis du stoppst.' }
]
const num = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
const SRC: Record<string, string> = { grund: 'Grundwissen', hilfe: 'Hilfe', eigen: 'eigene Unterlage', korrektur: 'Korrektur' }

/** So viele Seiten eines PDFs werden aufgenommen */
const PDF_PAGES = 200
/** Text aus PDF (Datenblatt), Markdown oder Textdatei; note: was fehlt */
async function fileText(f: File): Promise<{ text: string; note: string }> {
  if (/\.pdf$/i.test(f.name)) return withPdf(new Uint8Array(await f.arrayBuffer()), async doc => {
    const pages: string[] = []
    for (let i = 1; i <= Math.min(doc.numPages, PDF_PAGES); i++) {
      const c = await (await doc.getPage(i)).getTextContent()
      pages.push(c.items.map(it => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join('').replace(/[ \t]+/g, ' '))
    }
    const text = pages.join('\n\n')
    if (!text.trim()) throw new Error('Das PDF enthält keinen Text (eingescannte Seiten?).')
    return { text, note: doc.numPages > PDF_PAGES ? `${f.name}: nur die ersten ${PDF_PAGES} von ${doc.numPages} Seiten aufgenommen.` : '' }
  })
  return { text: await f.text(), note: '' }
}

export function WissenDialog({ choice, onClose }: { choice: string; onClose: () => void }) {
  const model = localName(choice), key = localKey(choice)
  const [st, setSt] = useState<WissenState | null>(null)
  const [prog, setProg] = useState<LearnProgress | null>(null)
  const [pull, setPull] = useState<SetupProgress | null>(null)
  const [err, setErr] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<WissenHit[] | null>(null)
  const [busy, setBusy] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const [note, setNote] = useState('')
  const once = useOnce(), starting = useOnce(), pulling = useOnce(), latest = useRef(new Latest()), found = useRef(new Latest())
  const fail = (e: unknown) => setErr(errText(e))
  // nur der Lauf dieses Modells auf diesem Server – „qwen3:4b" endet auch auf „:4b"
  const load = () => latest.current.ask(chatApi!.wissenState(), (s, fresh) => { setSt(s); const p = s.running ?? s.last; if (fresh && p && p.key === key) setProg(p) }).catch(e => setErr('Wissensbasis nicht lesbar: ' + errText(e)))
  useEffect(() => {
    if (!chatApi) return
    void load()
    const a = chatApi.onWissenProgress(p => { if (p.key === key) { latest.current.event(); setProg(p); if (p.state !== 'läuft') void load() } })
    const b = chatApi.onWissenPull(p => setPull(p))
    return () => { a(); b() }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!chatApi) return null
  const running = prog?.state === 'läuft'
  const learned = learnedOf(st?.learned, choice)
  const per = learned?.seconds ?? 8
  const estimate = (m: LearnMode) => m === 'kurz' ? Math.max(15, (learned?.weak.length ?? 0) + (learned?.fresh ?? 0) * 7) * per : (st?.pack.quiz ?? 150) * per * 1.25
  const start = (m: LearnMode) => starting.run(async () => { setErr(''); try { const r = await chatApi!.wissenLearn(choice, m); if (!r.ok) setErr(r.error ?? 'Ließ sich nicht starten.') } catch (e) { fail(e) } })
  /** wirft, wenn die Unterlage nicht aufgenommen ist */
  const put = async (t: string, body: string) => { const r = await chatApi!.wissenAdd(t, body); if (!r.ok) throw new Error(r.error ?? 'Ging nicht.') }
  // eingetippter Text verschwindet erst, wenn er aufgenommen ist
  const add = (t: string, body: string) => once.run(async () => {
    setBusy('add'); setErr(''); setNote('')
    try { await put(t, body); setTitle(''); setText(''); void load() } catch (e) { fail(e) } finally { setBusy('') }
  })
  // Fehler je Datei sammeln: Eine gelungene danach darf die Meldung zur misslungenen nicht löschen
  const onFiles = (fs: File[]) => once.run(async () => {
    const bad: string[] = [], notes: string[] = []
    setErr(''); setNote('')
    for (const f of fs) {
      setBusy('Lese ' + f.name + ' …')
      try { const t = await fileText(f); await put(f.name.replace(/\.[^.]+$/, ''), t.text); if (t.note) notes.push(t.note) } catch (e) { bad.push(`${f.name}: ${errText(e)}`) }
    }
    setBusy(''); setErr(bad.join(' · ')); setNote(notes.join(' ')); void load()
  })
  const ask = () => { if (q.trim()) void found.current.ask(chatApi!.wissenSearch(q), (h, fresh) => { if (fresh) setHits(h) }).catch(fail) }
  const s = st?.stats

  return <Modal onClose={onClose}>
    <div className="dlg wide wissendlg" data-help="assistant-wissen" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
      <h2>Wissen des Assistenten</h2>
      <div className="hint">Der Assistent schlägt bei jeder Frage in dieser Wissensbasis nach: geprüftes Grundwissen zu Bauteilen, Schaltungen, Layout und Fertigung, die BoardLab-Hilfe, deine eigenen Unterlagen und deine Korrekturen. Sie liegt in deinem Benutzerordner – <b>Updates ersetzen nur das Grundwissen, alles Eigene und Gelernte bleibt.</b></div>

      {s && <div className="wfacts">
        <div><b>{s.grund.docs}</b><span>Themen Grundwissen<br />{st!.pack.quiz} Prüffragen</span></div>
        <div><b>{s.hilfe.docs}</b><span>Hilfethemen</span></div>
        <div><b>{s.eigen.docs}</b><span>eigene Unterlagen</span></div>
        <div><b>{s.korrektur.docs}</b><span>Korrekturen</span></div>
        <div><b>{s.anchors}</b><span>gelernte Fragewege</span></div>
        <div className={st!.embedAvailable ? '' : 'warn'}><b>{st!.embedAvailable ? (s.vectors ? 'an' : 'bereit') : 'aus'}</b><span>Bedeutungssuche<br />{st!.embedAvailable ? `${s.vectors} von ${s.chunks} Abschnitten` : 'nur Wortsuche'}</span></div>
      </div>}
      {st && !st.embedAvailable && <div className="advice"><b>Bedeutungssuche einschalten</b>
        Mit dem kleinen Suchmodell {st.embedModel} (274 MB) findet der Assistent Wissen auch, wenn du es anders formulierst. Ohne geht es über die Wortsuche.
        <div className="wrow">{pull && pull.step !== 'error' ? <span className="dim">{pull.text}{pull.pct !== undefined ? ` ${Math.round(pull.pct * 100)} %` : ''} {pull.detail ?? ''}</span>
          : <button onClick={() => { setPull({ step: 'pull', text: 'Wird geladen …' }); void pulling.run(() => chatApi!.wissenPullEmbed().then(r => { if (!r.ok) setErr(r.error ?? 'Ging nicht.'); void load() }, fail).finally(() => setPull(null))) }}>Suchmodell laden (274 MB)</button>}</div>
      </div>}

      <h3>Anlernen{model ? ` – ${model}` : ''}</h3>
      {learned && !prog && <div className={learned.outdated ? 'advice' : 'advice ok'}>
        <b>{learned.outdated ? 'Neues Grundwissen seit dem letzten Anlernen' : `Angelernt am ${new Date(learned.at).toLocaleDateString('de-DE')}`}</b>
        {learned.ok} von {learned.total} Prüffragen sitzen (beim ersten Fragen {learned.first.ok} von {learned.first.total}), {num(learned.seconds)} s je Frage{learned.rounds > 1 ? `, ${learned.rounds} Runden` : ''}.
        {learned.outdated && ` Seit dem Update ${learned.fresh ? `sind ${learned.fresh} Themen neu oder geändert` : 'hat sich das Grundwissen geändert'} – „Kurz" lernt nur das nach, „Gründlich" alles.`}
      </div>}
      {!learned && !prog && <div className="hint">Noch nicht angelernt. Auch ohne Anlernen schlägt der Assistent nach – das Anlernen prüft, ob dieses Modell das Wissen richtig wiedergibt, und hilft der Suche dort nach, wo es hakt.</div>}

      {!model && <div className="hint">Zum Anlernen unten im Assistenten auf <b>Lokal</b> umschalten und ein Modell wählen. Der Assistent mit Claude nutzt die Wissensbasis auch ohne Anlernen (Werkzeug „search_knowledge“).</div>}
      {!running && model && <div className="wmodes">{MODES.map(m => <button key={m.id} onClick={() => void start(m.id)} title={m.what}>
        <b>{m.label}</b><span>{m.what}</span><small>{m.id === 'dauer' ? `Runde ca. ${dauer(estimate('gruendlich'))}` : `ca. ${dauer(estimate(m.id))}`}</small>
      </button>)}</div>}

      {prog && <div className="tuneprog">
        <div className="lstext"><span>{prog.state === 'läuft' ? (prog.phase || 'Wird vorbereitet …') : prog.message}</span>
          <small>{prog.total ? `${prog.done}/${prog.total} · ` : ''}{running ? (prog.mode === 'dauer' && prog.round > 1 ? `Runde ${prog.round}` : prog.eta !== null ? `noch ca. ${dauer(prog.eta)}` : 'Restzeit wird gemessen …') : dauer(prog.elapsed)}</small></div>
        <div className="lsbar"><i style={{ width: `${Math.round(prog.done / Math.max(1, prog.total) * 100)}%` }} /></div>
        {prog.round > 0 && <div className="wscore">
          <span>Runde {prog.round}: <b>{prog.ok}</b> von {prog.done} richtig</span>
          {prog.first.total > 0 && <span>beim ersten Fragen: {prog.first.ok}</span>}
          <span>dazugelernt: <b>{prog.learnedNow}</b></span>
          <span>Fragewege: {prog.anchors}</span>
        </div>}
        {prog.recent.length > 0 && <div className="wrecent">{prog.recent.slice().reverse().map((r, i) => <div key={i} className={r.ok ? (r.learned ? 'learned' : 'ok') : 'bad'} title={r.why ?? ''}>
          <i>{r.ok ? (r.learned ? 'gelernt' : '✓') : '✗'}</i><span>{r.q}</span><small>{num(r.seconds)} s</small>
        </div>)}</div>}
      </div>}
      {err && <div className="advice err" role="alert"><b>Das ging nicht</b>{err}</div>}
      {note && <div className="advice"><b>Nicht vollständig</b>{note}</div>}

      <h3>Eigene Unterlagen</h3>
      <div className="hint">Datenblätter (PDF), Notizen, Firmenregeln, frühere Projekte – der Assistent bezieht sie bei passenden Fragen ein und sagt dazu, dass es deine Unterlage ist.</div>
      <div className="wadd">
        <input value={title} placeholder="Titel, z. B. „Unsere Layoutregeln“" onChange={e => setTitle(e.target.value)} />
        <textarea value={text} rows={3} placeholder="Text einfügen …" onChange={e => setText(e.target.value)} />
        <div className="wrow">
          <button onClick={() => fileRef.current?.click()} disabled={!!busy}>Dateien hinzufügen (PDF, TXT, MD) …</button>
          <input ref={fileRef} type="file" multiple accept=".pdf,.txt,.md,.markdown,.csv" hidden onChange={e => { void onFiles([...e.target.files ?? []]); e.target.value = '' }} />
          {busy && <span className="dim">{busy === 'add' ? 'Wird aufgenommen …' : busy}</span>}
          <span className="grow" />
          <button className="primary" disabled={!text.trim() || !!busy} onClick={() => void add(title.trim() || text.trim().slice(0, 50), text)}>Aufnehmen</button>
        </div>
      </div>
      {st && st.own.length > 0 && <div className="wown">{st.own.map(o => <div key={o.id}>
        <span className={'wsrc ' + o.source}>{SRC[o.source]}</span><b>{o.title}</b><small>{o.chunks} Abschnitt{o.chunks === 1 ? '' : 'e'} · {new Date(o.at).toLocaleDateString('de-DE')}</small>
        <button className="link" onClick={() => void chatApi!.wissenRemove(o.id).then(load, fail)}>Entfernen</button>
      </div>)}</div>}

      <h3>Nachschlagen ausprobieren</h3>
      <div className="wrow"><input className="grow" value={q} placeholder="z. B. Welcher Kondensator für die Entkopplung?" onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ask() }} />
        <button disabled={!q.trim()} onClick={ask}>Suchen</button></div>
      {hits && <div className="whits">{hits.length ? hits.map((h, i) => <details key={i}><summary><span className={'wsrc ' + h.source}>{SRC[h.source] ?? h.source}</span>{h.title}</summary><p>{h.text}</p></details>) : <div className="dim">Nichts Passendes.</div>}</div>}

      <div className="dlgbtns">
        {learned && !running && <button className="link" onClick={() => void chatApi!.wissenForget(key).then(() => { setProg(null); void load() }, fail)} title="Nur den Lernstand dieses Modells auf diesem Server löschen – die Wissensbasis und gelernte Fragewege bleiben">Lernstand zurücksetzen</button>}
        <span className="grow" />
        {running && <button onClick={() => void chatApi!.wissenStop().catch(fail)}>{prog?.mode === 'dauer' ? 'Stoppen' : 'Abbrechen'}</button>}
        <button onClick={onClose}>{running ? 'Schließen (läuft weiter)' : 'Schließen'}</button>
      </div>
    </div>
  </Modal>
}
