// Datenblätter sichtbar machen: Hinweis beim ersten Mal, Sammelstand der Platine, Stand und gelesene Werte am Bauteil, Ansicht mit Sprung zur Seite.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Footprint } from '@core/model'
import { matchText, showRange } from '@core/datasheet/facts'
import { partOf } from '@core/datasheet/parts'
import { QUANTITIES } from '@core/datasheet/values'
import type { Offer, SheetStatus } from '../../net/sheetLoader'
import { errText } from './asyncGuard'
import { webLink } from './links'
import { OfflineNote } from './offline'
import { PdfPreview } from './pdfPreview'
import { droppedFiles, importSheets, loadSheets, removeSheet, setSheetsAuto, showSheet, useSheets, watchSheets } from './sheetStore'
import './sheets.css'

const WAIT_S = 12
/** Einmal im Fenster: verfolgt die offene Platine, zeigt den Hinweis und das geöffnete Datenblatt */
export function SheetHost({ board }: { board: Board | null }) {
  useEffect(() => { watchSheets(board) }, [board?.footprints])
  useEffect(() => () => watchSheets(null), [])
  const { sheets, view } = useSheets(), ask = !!sheets && sheets.auto === null && !sheets.offline && sheets.total > 0
  // Der Hinweis steht erst eine Weile da, bevor etwas geladen wird. Es zählen nur Sekunden, in denen das Fenster vorn ist und ihn jemand sehen kann
  const [left, setLeft] = useState(WAIT_S)
  useEffect(() => { if (!ask) return; setLeft(WAIT_S); const t = window.setInterval(() => { if (document.visibilityState === 'visible' && document.hasFocus()) setLeft(n => n - 1) }, 1000); return () => window.clearInterval(t) }, [ask])
  useEffect(() => { if (ask && left <= 0) void setSheetsAuto(true).catch(() => undefined) }, [ask, left])
  return <>
    {ask && <div className="toasts stays sheetask" role="status"><div className="toast2 info stay"><span>BoardLab lädt in {Math.max(0, left)} s die Datenblätter der verbauten Bauteile. Hinaus gehen nur die eingetragenen Teilenummern, und nur an bekannte Hersteller und Händler. Beschriftungen und andere Adressen erst, wenn du sie einzeln anklickst.</span>
      <button onClick={() => void setSheetsAuto(true)}>In Ordnung</button><button onClick={() => void setSheetsAuto(false)}>Ausschalten</button></div></div>}
    {view && <div className="sheetover"><PdfPreview src={{ title: view.title, sha: view.sha, page: view.page, url: view.url, note: view.note }} onClose={() => showSheet(null)} /></div>}
  </>
}

const STATE: Record<SheetStatus['state'], [string, string]> = { da: ['ok', 'geladen'], laedt: ['info', 'wird geladen'], wartet: ['info', 'wartet'], fehlt: ['warn', 'nicht gefunden'], offen: ['open', 'noch nicht gesucht'], frage: ['open', 'fragt nach'] }
export const SheetChip = ({ s }: { s: SheetStatus }) => <span className={`chip ${STATE[s.state][0]}`} title={s.why}>{STATE[s.state][1]}{s.state === 'laedt' && <i className="spin" />}</span>

/** Was nur auf Klick hinausgeht: Der Knopf zeigt genau den Text oder die ganze Adresse */
const Offers = ({ s }: { s: SheetStatus }) => <>{s.offers?.map((o: Offer) => <div className="sheetoffer" key={o.text}>
  <span className="hint">{o.kind === 'text' ? 'Am Bauteil steht nur ein Wert, keine eingetragene Teilenummer. BoardLab sendet ihn nicht von selbst.' : 'Im Projekt steht eine Adresse, die BoardLab so nicht von selbst abruft. Wer sie betreibt, erfährt Zeitpunkt und Netzadresse.'}</span>
  <button onClick={() => void loadSheets([s.key], o.text)}>{o.kind === 'text' ? <>Danach suchen: „{o.text}“</> : <>Abrufen: {o.text}</>}</button></div>)}</>

/** Fläche zum Hineinziehen; ein Klick wählt Dateien */
function Drop({ label, onFiles, folder, busy }: { label: string; onFiles(f: File[]): void; folder?: boolean; busy?: boolean }) {
  const [over, setOver] = useState(false), one = useRef<HTMLInputElement>(null), dir = useRef<HTMLInputElement>(null)
  const pick = (l: FileList | null) => { if (l?.length) onFiles([...l]) }
  return <div className={`sheetdrop${over ? ' over' : ''}`} onDragOver={e => { e.preventDefault(); e.stopPropagation(); setOver(true) }} onDragLeave={() => setOver(false)}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); setOver(false); void droppedFiles(e.dataTransfer).then(onFiles) }}>
    <span>{busy ? 'Lese …' : label}{busy && <i className="spin" />}</span>
    <button disabled={busy} onClick={() => one.current?.click()}>PDF wählen …</button>{folder && <button disabled={busy} onClick={() => dir.current?.click()}>Ordner wählen …</button>}
    <input ref={one} type="file" accept=".pdf,application/pdf" multiple={folder} hidden onChange={e => { pick(e.target.files); e.target.value = '' }} />
    {folder && <input ref={dir} type="file" hidden {...{ webkitdirectory: '' }} onChange={e => { pick(e.target.files); e.target.value = '' }} />}
  </div>
}

/** Datenblatt eines Bauteils: Stand, gelesene Werte mit Seite, Hilfe, wenn es fehlt */
export function PartSheet({ f }: { f: Footprint }) {
  const { sheets, facts } = useSheets(), key = useMemo(() => partOf(f)?.key, [f.value, f.props, f.lib]), s = sheets?.list.find(x => x.key === key), k = key ? facts.get(key) : undefined
  const [msg, setMsg] = useState(''), [last, setLast] = useState<File | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => { setMsg(''); setLast(null) }, [key])
  if (!key) return <p className="hint">Dieses Bauteil trägt keine Teilenummer, darum sucht BoardLab kein Datenblatt. Eine Nummer lässt sich in der Bauteiltabelle eintragen.</p>
  if (!s) return null
  const take = (files: File[], force = false) => { setBusy(true); setMsg(''); void importSheets(files.slice(0, 1), key, force).then(r => { setMsg(r.taken.length ? '' : r.missed.join(' ') || 'Das ist keine PDF-Datei.'); setLast(r.refused ? files[0] : null) }).catch(e => setMsg(errText(e))).finally(() => setBusy(false)) }
  const open = (page = 1, note?: string) => s.sha && !s.gone && showSheet({ title: s.mpn, sha: s.sha, page, url: s.url, note }), link = webLink(s.browser)
  return <div className="partsheet" data-help="datasheets">
    <div className="row"><b>{s.mpn}</b><SheetChip s={s} />{s.state === 'da' && (s.gone ? !sheets!.offline && <button onClick={() => void loadSheets([key])}>PDF neu laden</button> : <button className="primary" onClick={() => open()}>Datenblatt öffnen</button>)}</div>
    {s.state === 'da' && s.match && s.source && <p className="hint">{matchText(s.match, s.source)}. {s.pages} Seiten, geladen am {new Date(s.at!).toLocaleDateString('de-DE')}. <button className="link" onClick={() => void removeSheet(key)}>Falsches Datenblatt? Entfernen</button></p>}
    {s.state === 'da' && (k?.values.length ? <table className="sheetvals"><tbody>{k.values.map((v, i) => <tr key={i} title={`„${v.quote}“`} onClick={() => open(v.page, `${QUANTITIES[v.q].label}: ${showRange(v)}${v.cond ? ` (${v.cond})` : ''}`)}>
      <td>{QUANTITIES[v.q].label}{v.cond && /\d|=/.test(v.cond) && <small className="dim"> bei {v.cond}</small>}</td><td className="sv">{showRange(v)}</td><td className="sp"><button className="link">S. {v.page}</button></td></tr>)}</tbody></table>
      : <p className="hint">{s.match?.open ? `Ausführung im Datenblatt nicht gefunden: „${s.match.open}“ aus ${s.mpn} steht dort nicht. Es kann das Blatt einer Schwesterausführung sein, darum übernimmt BoardLab keine Werte.` : s.match?.level === 'reihe' ? 'Das Datenblatt gilt für eine ganze Baureihe. Welche Zeile zu genau diesem Teil gehört, ist nicht sicher, darum übernimmt BoardLab keine Werte.' : 'BoardLab hat in diesem Datenblatt keinen Wert sicher gelesen.'}</p>)}
    {s.state === 'da' && !!k?.values.length && <p className="hint">Automatisch gelesen. Grenzwerte und Höchstwerte gehen in Prüfung und Wärmerechnung ein, eigene Werte am Bauteil gehen vor. Eine Zeile anklicken zeigt die Seite.</p>}
    {!!k?.gaps?.length && <details><summary>{k.gaps.length} {k.gaps.length === 1 ? 'Größe' : 'Größen'} nicht übernommen</summary><ul className="sheetlist">{k.gaps.map(g => <li key={g.q}><span>{QUANTITIES[g.q].label}</span><button className="link end" onClick={() => open(g.page, `${QUANTITIES[g.q].label}: ${g.why}`)}>S. {g.page}</button><p className="hint">{g.why}</p></li>)}</ul></details>}
    {(s.state === 'fehlt' || s.state === 'offen' || s.state === 'frage') && <>
      {s.why && <p className="hint">{s.why}</p>}
      {!sheets!.offline && <Offers s={s} />}
      <div className="row">{link && <a className="btnlink" href={link} target="_blank" rel="noreferrer">Im Browser öffnen</a>}{!sheets!.offline && s.state !== 'frage' && <button onClick={() => void loadSheets([key])}>Noch einmal suchen</button>}</div>
      <Drop label="PDF hierher ziehen" onFiles={take} busy={busy} />
    </>}
    {msg && <p className="hint warn" role="status">{msg}{last && <> <button className="link" onClick={() => take([last], true)}>Trotzdem diesem Bauteil zuordnen</button></>}</p>}
  </div>
}

/** Sammelstand der Platine */
export function BoardSheets({ setSelected }: { setSelected?(ref: string): void }) {
  const { sheets: s, error } = useSheets(), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  if (error) return <p className="hint warn">{error}</p>
  if (!s) return <p className="hint">Auf dieser Platine trägt kein Bauteil eine Teilenummer.</p>
  const take = (files: File[]) => { setBusy(true); setMsg(''); void importSheets(files).then(r => setMsg([r.taken.length ? `Übernommen für ${r.taken.join(', ')}.` : '', r.missed.slice(0, 5).join(' '), r.missed.length > 5 ? `Und ${r.missed.length - 5} weitere.` : ''].filter(Boolean).join(' ') || 'Darin war kein PDF.')).catch(e => setMsg(errText(e))).finally(() => setBusy(false)) }
  const missing = s.list.filter(x => x.state === 'fehlt' || (x.state === 'offen' && !s.running)), have = s.list.filter(x => x.state === 'da'), asks = s.list.filter(x => x.state === 'frage')
  const line = (x: SheetStatus) => <li key={x.key}><button className="link" onClick={() => setSelected?.(x.refs[0])} title={x.refs.slice(0, 40).join(', ')}>{x.mpn}</button><small className="dim">{x.refs.slice(0, 4).join(', ')}{x.refs.length > 4 ? ` und ${x.refs.length - 4}` : ''}</small>
    {x.state === 'da' ? <button className="link end" onClick={() => showSheet({ title: x.mpn, sha: x.sha!, page: 1, url: x.url })}>öffnen</button> : webLink(x.browser) ? <a className="end" href={webLink(x.browser)} target="_blank" rel="noreferrer">Im Browser öffnen</a> : null}
    {x.why && <p className="hint">{x.why}</p>}{!s.offline && x.state !== 'da' && <Offers s={x} />}</li>
  return <div className="boardsheets" data-help="datasheets">
    <div className="sheetsum"><b>{s.have} von {s.total} Datenblättern</b>{s.running && <span className="dim">, {s.busy ? `${s.busy} ${s.busy === 1 ? 'wird' : 'werden'} geladen` : 'Werte werden neu gelesen'}<i className="spin" /></span>}<progress max={s.total} value={s.have} /></div>
    {s.unnamed > 0 && <p className="hint">{s.unnamed} Bauteil{s.unnamed === 1 ? '' : 'e'} ohne Teilenummer: Dafür lässt sich nichts suchen.</p>}
    <OfflineNote what="BoardLab lädt keine Datenblätter. Geladene bleiben nutzbar." />
    <label className="check line"><input type="checkbox" checked={s.auto !== false} onChange={e => void setSheetsAuto(e.target.checked)} />Fehlende Datenblätter automatisch laden</label>
    <p className="hint">Von selbst gehen nur eingetragene Teilenummern hinaus, und nur an bekannte Hersteller und Händler. Ein PDF zählt nur, wenn es die Teilenummer oder ihre Baureihe nennt. Geladenes gilt für alle Projekte und auch ohne Internet.</p>
    <Drop label="PDFs oder einen Ordner hierher ziehen" folder onFiles={take} busy={busy} />
    {msg && <p className="hint" role="status">{msg}</p>}
    {asks.length > 0 && <details open={asks.length <= 8}><summary>Bei {asks.length} fragt BoardLab nach</summary><ul className="sheetlist">{asks.map(x => <li key={x.key}><button className="link" onClick={() => setSelected?.(x.refs[0])}>{x.refs.slice(0, 4).join(', ')}{x.refs.length > 4 ? ` und ${x.refs.length - 4}` : ''}</button>{!s.offline && <Offers s={x} />}</li>)}</ul></details>}
    {missing.length > 0 && <details open={missing.length <= 8}><summary>{missing.length} fehlen</summary>{!s.offline && <button onClick={() => void loadSheets(missing.map(x => x.key))}>Alle noch einmal suchen</button>}<ul className="sheetlist">{missing.map(line)}</ul></details>}
    {have.length > 0 && <details><summary>{have.length} geladen</summary><ul className="sheetlist">{have.map(line)}</ul></details>}
  </div>
}
