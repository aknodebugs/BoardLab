// Dialog „Wissen": was der Assistent weiß – Grundwissen, Hilfe, eigene Unterlagen und Korrekturen.
import { useEffect, useRef, useState } from 'react'
import { Modal } from './layerDialog'
import { chatApi, type WissenHit, type WissenState } from './platform'
import { withPdf } from './pdfLib'
import { errText, Latest, useOnce } from './asyncGuard'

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

export function WissenDialog({ onClose }: { onClose: () => void }) {
  const [st, setSt] = useState<WissenState | null>(null)
  const [err, setErr] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<WissenHit[] | null>(null)
  const [busy, setBusy] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const [note, setNote] = useState('')
  const once = useOnce(), latest = useRef(new Latest()), found = useRef(new Latest())
  const fail = (e: unknown) => setErr(errText(e))
  const load = () => latest.current.ask(chatApi!.wissenState(), s => setSt(s)).catch(e => setErr('Wissensbasis nicht lesbar: ' + errText(e)))
  useEffect(() => { if (chatApi) void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!chatApi) return null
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
      <div className="hint">Antwortet der Assistent hier im Chat, schlägt er bei Fachfragen in dieser Wissensbasis nach: geprüftes Grundwissen zu Bauteilen, Schaltungen, Layout und Fertigung, die BoardLab-Hilfe, deine eigenen Unterlagen und deine Korrekturen. Sie liegt in deinem Benutzerordner – <b>Updates ersetzen nur das Grundwissen, alles Eigene bleibt.</b></div>

      {s && <div className="wfacts">
        <div><b>{s.grund.docs}</b><span>Themen Grundwissen</span></div>
        <div><b>{s.hilfe.docs}</b><span>Hilfethemen</span></div>
        <div><b>{s.eigen.docs}</b><span>eigene Unterlagen</span></div>
        <div><b>{s.korrektur.docs}</b><span>Korrekturen</span></div>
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
        <span className="grow" />
        <button onClick={onClose}>Schließen</button>
      </div>
    </div>
  </Modal>
}
