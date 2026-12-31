// Messen → Datenblätter: PDF-Datenblätter einem Bauteiltyp zuordnen, den automatisch gelesenen Auszug mit Seitenzitaten ansehen,
// im Datenblatt suchen und den Auszug als Markdown für das eigene Wiki speichern. Alles läuft lokal im Fenster, ohne KI und ohne Netz.
// Im Projekt landet nur der Auszug (Zeilen mit Seite und Zitat), nicht das PDF.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board } from '@core/model'
import { pageTexts, readPdf } from '@core/datasheet/pdf'
import { buildIndex, indexOfQuotes, search } from '@core/datasheet/search'
import { datasheetFor, dskey, makeEntry, partNumberOf, partsOf, withDatasheet, withoutDatasheet } from '@core/datasheet/store'
import { datasheetMarkdown } from '@core/datasheet/markdown'
import { datasheetFindings, DERATING } from '@core/datasheet/limits'
import { netVoltages } from '@core/review/voltages'
import { fmtNum } from '@core/datasheet/units'
import type { DsEntry, DsPin, DsRow, Konfidenz } from '@core/datasheet/types'
import { saveFile } from './platform'
import { pdfLib, withPdf } from './pdfLib'
import { PdfCache } from './pdfCache'
import { BoardSheets } from './sheets'
import { errText, landOn, useNow, useOnce } from './asyncGuard'

const LOADED = new PdfCache()
/** Meldung zu einem PDF, das noch gelesen wurde, als die Ansicht schon zu war – beim nächsten Öffnen zeigen */
let missed = ''

const CONF: Record<Konfidenz, { text: string; cls: string; tip: string }> = {
  hoch: { text: 'hoch', cls: 'ok', tip: 'Spaltenüberschrift, Name und Einheit eindeutig erkannt' },
  mittel: { text: 'mittel', cls: 'info', tip: 'Zeile eindeutig, Spalte oder Bezug geraten' },
  niedrig: { text: 'niedrig', cls: 'warn', tip: 'unsicher gelesen (mehrere Varianten, fehlende Spaltenüberschrift oder nur Textmuster) – im Datenblatt nachsehen' }
}

/** Bauteiltypen der Platine (Teilenummer bzw. Wert) mit ihren Bezeichnern – Halbleiter und Module zuerst, Passive und Prüfpunkte nicht */
function partTypes(board: Board): { mpn: string; refs: string[] }[] {
  const by = new Map<string, { mpn: string; refs: string[]; rank: number }>()
  for (const f of board.footprints) {
    if (!f.ref || f.dnp) continue
    const p = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
    if (/^(R|C|RN|L|FB|TP|FID|SW|S|BTN|MH|H|LOGO|G)$/.test(p) || f.role) continue
    const mpn = partNumberOf(f)
    if (!mpn || !/[0-9]/.test(mpn)) continue
    const k = dskey(mpn)
    const e = by.get(k) ?? { mpn, refs: [], rank: /^(U|IC|Q|D|ZD|LED)$/.test(p) ? 0 : 1 }
    e.refs.push(f.ref); by.set(k, e)
  }
  return [...by.values()].sort((a, b) => a.rank - b.rank || a.mpn.localeCompare(b.mpn, undefined, { numeric: true }))
}

const Badge = ({ c, note }: { c: Konfidenz; note?: string }) => <span className={`chip ${CONF[c].cls}`} title={`${CONF[c].tip}${note ? `\n${note}` : ''}`}>{CONF[c].text}</span>

function RowTable({ rows, empty }: { rows: DsRow[]; empty: string }) {
  const [open, setOpen] = useState<Set<number>>(new Set())
  if (!rows.length) return <p className="hint">{empty}</p>
  return (
    <table className="ds-table">
      <thead><tr><th>Größe</th><th>Min</th><th>Typ</th><th>Max</th><th>Einheit</th><th>S.</th><th>Lesung</th></tr></thead>
      <tbody>
        {rows.flatMap((r, i) => [
          <tr key={i} className={open.has(i) ? 'sel' : ''} onClick={() => setOpen(s => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n })} title="Klicken: gelesene Zeile als Zitat zeigen">
            <td>{r.group ? <small className="dim">{r.group} › </small> : null}{r.name}{r.symbol && !r.name.includes(r.symbol) ? <small className="dim"> ({r.symbol})</small> : null}{r.note ? <span className="est" title={r.note}> ⚠</span> : null}</td>
            <td className="num">{fmtNum(r.min)}</td><td className="num">{fmtNum(r.typ)}</td><td className="num">{r.rel ? `${r.max !== undefined ? fmtNum(r.max) + ' und ' : ''}${r.rel.pin} ${r.rel.add < 0 ? '−' : '+'} ${fmtNum(Math.abs(r.rel.add))}` : fmtNum(r.max)}</td><td>{r.unit}</td><td className="num">{r.page}</td><td><Badge c={r.conf} note={r.note} /></td>
          </tr>,
          open.has(i) ? <tr key={`${i}q`} className="ds-quote"><td colSpan={7}>S. {r.page}: „{r.quote}“{r.note ? <><br /><i>{r.note}</i></> : null}</td></tr> : null
        ])}
      </tbody>
    </table>
  )
}

function PinTable({ pins }: { pins: DsPin[] }) {
  if (!pins.length) return <p className="hint">Keine Pinbeschreibung sicher gelesen.</p>
  return (
    <table className="ds-table">
      <thead><tr><th>Pin</th><th>Name</th><th>Typ</th><th>Funktion</th><th>S.</th><th>Lesung</th></tr></thead>
      <tbody>{pins.map((p, i) => <tr key={i} title={`„${p.quote}“`}><td>{p.num}</td><td><b>{p.name}</b></td><td>{p.type ?? ''}</td><td>{p.func ?? ''}</td><td className="num">{p.page}</td><td><Badge c={p.conf} /></td></tr>)}</tbody>
    </table>
  )
}

/** Eine Seite des geladenen PDFs zeigen */
function PageView({ bytes, page, onClose }: { bytes: Uint8Array; page: number; onClose(): void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let dead = false
    setErr('')
    withPdf(bytes, async doc => {
        if (dead) return
        const p = await doc.getPage(Math.min(page, doc.numPages)), vp0 = p.getViewport({ scale: 1 }), dpr = Math.min(2, window.devicePixelRatio || 1)
        const vp = p.getViewport({ scale: 560 / vp0.width * dpr }), c = ref.current
        if (!c || dead) return
        c.width = vp.width; c.height = vp.height; c.style.width = `${vp.width / dpr}px`
        await p.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise
    }).catch(e => { if (!dead) setErr(errText(e)) })
    return () => { dead = true }
  }, [bytes, page])
  return (
    <div className="ds-page">
      <div className="row"><b>Seite {page}</b><button className="link" onClick={onClose}>schließen</button></div>
      {err && <p className="hint">Seite nicht darstellbar: {err}</p>}
      <canvas ref={ref} className="pdfpage" hidden={!!err} />
    </div>
  )
}

export function DatasheetPanel({ board, onChange, showPart }: { board: Board; onChange(b: Board): void; showPart?(ref: string): void }) {
  const types = useMemo(() => partTypes(board), [board.footprints])
  const sheets = Object.values(board.datasheets ?? {})
  const [sel, setSel] = useState<string>(() => dskey(sheets[0]?.mpn ?? ''))
  const [mpn, setMpn] = useState('')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState(() => { const m = missed; missed = ''; return m })
  const [query, setQuery] = useState('')
  const [view, setView] = useState<{ sha: string; page: number } | null>(null)
  const fileIn = useRef<HTMLInputElement>(null)
  const reIn = useRef<HTMLInputElement>(null)
  const [, bump] = useState(0)
  const now = useNow({ board, onChange }), once = useOnce()
  const cur: DsEntry | undefined = board.datasheets?.[sel] ?? sheets[0]
  const curKey = cur ? dskey(cur.mpn) : ''

  const read = (file: File, name: string, replace?: DsEntry) => once.run(async () => {
    setBusy(`Lese ${file.name} …`); setMsg('')
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new Error(`${file.name} ist keine PDF-Datei.`)
      const pdf = await readPdf(pdfLib, bytes)
      if (replace && replace.sha && replace.sha !== pdf.sha && !window.confirm(`Das ist nicht dieselbe Datei wie beim ersten Einlesen (andere Prüfsumme).\nAls neues Datenblatt für ${replace.mpn} übernehmen und den Auszug neu lesen?`)) { setBusy(''); return }
      const probe = makeEntry(name || 'x', pdf, file.name)
      const type = name.trim() || probe.extract.part?.text || file.name.replace(/\.pdf$/i, '')
      const entry = { ...probe, mpn: type }
      // Das Lesen dauert Sekunden: auf den heutigen Stand setzen, nicht auf den von damals – sonst wären Änderungen dazwischen weg
      const at = landOn(board, now.current?.board ?? null)
      if ('why' in at) throw new Error(`${at.why} Bitte ${file.name} noch einmal wählen.`)
      now.current!.onChange(withDatasheet(at.board, entry))
      LOADED.put({ sha: pdf.sha, index: buildIndex(pageTexts(pdf)), bytes })
      setSel(dskey(type)); setMpn('')
      const n = entry.extract.abs.length
      setMsg(`${file.name}: ${pdf.numPages} Seiten gelesen – ${n} Absolute-Maximum-Zeile${n === 1 ? '' : 'n'}, ${entry.extract.pins.length} Pins${pdf.truncated ? ' (nur die ersten Seiten)' : ''}. Alles automatisch gelesen – bitte im Datenblatt prüfen.`)
    } catch (e) { const t = `Datenblatt nicht übernommen: ${errText(e)}`; if (now.current) setMsg(t); else missed = t }
    setBusy(''); bump(n => n + 1)
  })

  const useFindings = useMemo(() => {
    if (!cur) return []
    try { const refs = new Set(partsOf(board, cur).map(f => f.ref)); return datasheetFindings(board, netVoltages(board)).filter(f => f.refs?.some(r => refs.has(r))) } catch { return [] }
  }, [board, cur])

  const hits = useMemo(() => {
    const q = query.trim()
    if (q.length < 2) return null
    const list = cur ? [cur] : sheets
    return list.flatMap(e => {
      const l = LOADED.get(e.sha)
      const x = e.extract
      const idx = l?.index ?? indexOfQuotes([...x.abs, ...x.rec, ...x.pins, ...x.refs, ...x.specs].map(r => ({ page: r.page, text: r.quote })))
      return search(idx, q, 15).map(h => ({ ...h, e, full: !!l }))
    })
  }, [query, cur, board.datasheets, busy])

  const unassigned = types.filter(t => !datasheetFor(board, board.footprints.find(f => f.ref === t.refs[0])!))
  const loaded = LOADED.has(cur?.sha)
  const shown = view && LOADED.get(view.sha)

  return (
    <div className="chk ds" data-help="datasheets">
      <h2>Datenblätter <small>{sheets.length ? `${sheets.length} zugeordnet` : 'PDF lesen, zitieren, prüfen'}</small></h2>
      <BoardSheets setSelected={showPart} />
      <h3>Auszug im Projekt</h3>
      <p className="hint">BoardLab liest ein PDF-Datenblatt <b>lokal</b> (ohne KI, ohne Netz): Absolute Maximum Ratings, empfohlene Betriebsbedingungen, Pinbeschreibung, Referenzspannung. Jeder Wert trägt <b>Seite und Zitat</b>. Gelesen wird nach Textregeln – Werte sind <b>nie gesichert</b>, bitte im Datenblatt nachsehen. Im Projekt steht nur der Auszug, nicht das PDF.</p>

      <div className="ds-add">
        <label>Bauteiltyp / Teilenummer
          <input list="ds-types" value={mpn} onChange={e => setMpn(e.target.value)} placeholder="z. B. TPS54360" />
          <datalist id="ds-types">{types.map(t => <option key={t.mpn} value={t.mpn}>{t.refs.slice(0, 6).join(', ')}</option>)}</datalist>
        </label>
        <button disabled={!!busy} onClick={() => fileIn.current?.click()} title="PDF-Datenblatt von diesem Rechner wählen">PDF wählen …</button>
        <input ref={fileIn} type="file" accept=".pdf,application/pdf" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f, mpn) }} />
      </div>
      {unassigned.length > 0 && <div className="chk-quick">Ohne Auszug: {unassigned.slice(0, 8).map(t => <button key={t.mpn} className="chip" title={`${t.refs.join(', ')} – Teilenummer übernehmen, dann „PDF wählen“`} onClick={() => setMpn(t.mpn)}>{t.mpn}</button>)}</div>}
      {busy && <p className="hint">{busy} <i className="spin" /></p>}
      {msg && <p className={`hint ${msg.startsWith('Datenblatt nicht') ? '' : 'ok'}`}>{msg}</p>}

      {!sheets.length && !busy && <p className="hint">Noch kein Auszug. Teilenummer eintragen (oder oben ein Bauteil anklicken) und „PDF wählen …“.</p>}
      {sheets.length > 0 && <div className="ds-list">
        {sheets.map(e => {
          const k = dskey(e.mpn), parts = partsOf(board, e)
          return (
            <button key={k} className={`ds-item${k === curKey ? ' on' : ''}`} onClick={() => { setSel(k); setView(null) }}>
              <b>{e.mpn}</b> <span className="dim">{e.file} · {e.pages} S.</span>
              <small>{parts.length ? parts.map(f => f.ref).slice(0, 8).join(', ') : 'kein Bauteil im Projekt mit dieser Teilenummer'}{LOADED.has(e.sha) ? ' · Volltext geladen' : ''}</small>
            </button>
          )
        })}
      </div>}

      {sheets.length > 0 && <div className="ds-search">
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder={cur ? `Suchen in ${cur.mpn} …` : 'Suchen …'} spellCheck={false} />
        {hits && <div className="ds-hits">
          {!hits.length && <p className="hint">Keine Seite enthält alle Wörter.</p>}
          {hits.map((h, i) => (
            <div key={i} className="ds-hit">
              <div><b>{h.e.mpn} · S. {h.page}</b> {LOADED.has(h.e.sha) && <button className="link" onClick={() => setView({ sha: h.e.sha, page: h.page })}>Seite ansehen</button>}</div>
              {h.snippets.map((s, j) => <div key={j} className="ds-snip">{highlight(s.text, s.marks)}</div>)}
            </div>
          ))}
          {hits.length > 0 && cur && !loaded && <p className="hint">Gesucht wurde nur in den gespeicherten Zitaten. Für die Volltextsuche das PDF noch einmal einlesen („PDF erneut wählen“).</p>}
        </div>}
      </div>}
      {view && shown && <PageView bytes={shown.bytes} page={view.page} onClose={() => setView(null)} />}

      {cur && <div className="ds-detail">
        <h3>{cur.mpn} <small className="dim">{cur.extract.title?.text ?? ''}</small></h3>
        <p className="hint">Quelle: Datenblatt {cur.file}, {cur.pages} Seiten, gelesen am {cur.added || '–'}{cur.sha ? ` · SHA-256 ${cur.sha.slice(0, 12)}…` : ''}. Automatisch gelesen – bitte prüfen.</p>
        <div className="row">
          <button disabled={!!busy} onClick={() => reIn.current?.click()} title="PDF erneut öffnen: Volltextsuche und Seitenansicht, bei anderer Datei neuer Auszug">PDF erneut wählen</button>
          <button onClick={() => void saveFile(`${cur.mpn.replace(/[^\w.-]+/g, '_')}-datenblatt.md`, datasheetMarkdown(cur)).catch(e => setMsg(`Datenblatt nicht gespeichert: ${errText(e)}`))} title="Auszug mit Quelle und Seitenangaben als Markdown speichern – die Datei legst du selbst im Wiki ab">Für dein Wiki (Markdown)</button>
          <button className="link" onClick={() => { if (window.confirm(`Datenblatt-Auszug für ${cur.mpn} aus dem Projekt entfernen?`)) { onChange(withoutDatasheet(board, cur.mpn)); LOADED.drop(cur.sha); setSel('') } }}>entfernen</button>
        </div>
        <input ref={reIn} type="file" accept=".pdf,application/pdf" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f, cur.mpn, cur) }} />

        {useFindings.length > 0 && <div className="advice"><b>In der Entwurfsprüfung</b>
          {useFindings.slice(0, 6).map((f, i) => <div key={i}><span className={`chip ${f.severity === 'error' ? 'error' : f.severity === 'warn' ? 'warn' : 'info'}`}>{f.severity === 'error' ? 'Fehler' : f.severity === 'warn' ? 'Warnung' : 'Hinweis'}</span> {f.title}</div>)}
          <div className="dim">Geprüft wird die verfolgte Netzspannung am Pin gegen die Absolute-Maximum-Grenze; ab {Math.round(DERATING * 100)} % gibt es eine Warnung (Faustregel, kein Datenblattwert). Nur bei sicher passendem Pinnamen im Schaltplan.</div></div>}

        {cur.extract.notes.length > 0 && <div className="advice"><b>Hinweise</b>{cur.extract.notes.map((n, i) => <div key={i}>{n}</div>)}</div>}

        <h4>Absolute Maximum Ratings</h4>
        <RowTable rows={cur.extract.abs} empty="Keine Tabellenzeile sicher gelesen." />
        <h4>Empfohlene Betriebsbedingungen</h4>
        <RowTable rows={cur.extract.rec} empty="Keine Tabellenzeile sicher gelesen." />
        {cur.extract.refs.length > 0 && <>
          <h4>Referenzspannung</h4>
          <table className="ds-table"><thead><tr><th>Größe</th><th>Min</th><th>Typ</th><th>Max</th><th>Einheit</th><th>S.</th><th>Lesung</th></tr></thead>
            <tbody>{cur.extract.refs.map((r, i) => <tr key={i} title={`„${r.quote}“`}><td><b>{r.symbol}</b> <small className="dim">{r.name}</small></td><td className="num">{fmtNum(r.min)}</td><td className="num">{fmtNum(r.typ)}</td><td className="num">{fmtNum(r.max)}</td><td>{r.unit}</td><td className="num">{r.page}</td><td><Badge c={r.conf} /></td></tr>)}</tbody></table>
          <p className="hint">Wird die Referenzspannung eindeutig gelesen (mittlere oder hohe Lesung, alle Zeilen gleich), ersetzt sie in der Inbetriebnahme-Checkliste den Tabellenwert – mit Herkunft „Datenblatt {cur.file} S. n, automatisch gelesen – bitte prüfen“.</p>
        </>}
        {cur.extract.specs.length > 0 && <>
          <h4>Kenndaten</h4>
          <table className="ds-table"><thead><tr><th>Größe</th><th>Min</th><th>Typ</th><th>Max</th><th>Einheit</th><th>S.</th><th>Lesung</th></tr></thead>
            <tbody>{cur.extract.specs.map((r, i) => <tr key={i} title={`„${r.quote}“`}><td>{r.label}</td><td className="num">{fmtNum(r.min)}</td><td className="num">{fmtNum(r.typ)}</td><td className="num">{fmtNum(r.max)}</td><td>{r.unit}</td><td className="num">{r.page}</td><td><Badge c={r.conf} /></td></tr>)}</tbody></table>
        </>}
        <h4>Pinbeschreibung <small className="dim">{cur.extract.pins.length} Pins</small></h4>
        <PinTable pins={cur.extract.pins} />
      </div>}
    </div>
  )
}

/** Suchwörter im Ausschnitt hervorheben (nur, wo sie unverändert im Text stehen) */
function highlight(text: string, marks: string[]) {
  const ws = marks.filter(m => m.length >= 2).map(m => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!ws.length) return text
  const re = new RegExp(`(${ws.join('|')})`, 'gi')
  return text.split(re).map((p, i) => i % 2 ? <mark key={i}>{p}</mark> : p)
}
