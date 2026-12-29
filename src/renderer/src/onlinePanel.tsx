import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LibFootprint, LibSymbol } from '@core/library/kicadLib'
import { api, lcscPart, post } from './partSource'
import { errText, Latest } from './asyncGuard'
import { wordsFor } from '@core/library/words'
import { webLink } from './links'
import { parseDigikeySearch, parseJlcSearch, type EasyedaPart, type OnlinePart } from '@core/library/online'
import { announceSortiment } from '@core/export/bomPrice'
import { FootprintSvg, SymbolSvg } from './libraryPanel'
import type { PdfSource } from './pdfPreview'
import { OfflineNote, useOffline } from './offline'

const num = (n: number) => n.toLocaleString('de-DE')
const money = (p: OnlinePart, v = p.price) => v > 0 ? `${v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ${p.currency}` : '–'
const JLC = { basic: ['Basic', 'ok', 'JLCPCB-Bestückung ohne Rüstkosten'], preferred: ['Preferred', 'ok', 'JLCPCB-Bestückung, bevorzugtes Erweiterungsteil'], extended: ['Extended', 'warn', 'JLCPCB-Bestückung mit Rüstkosten je Bauteiltyp'] } as const

/** Online-Kataloge: LCSC/JLCPCB (mit EasyEDA-Footprint und 3D-Modell) und DigiKey. */
type PlaceSym = (p: { id: string; def: LibSymbol; footprint: string }) => void
export function OnlineBrowser({ source, head, onPreview, onPlace, onPlaceSymbol, pickFor, onPick, showPdf }: { source: 'lcsc' | 'digikey'; head: ReactNode; onPreview(lf: LibFootprint): void; onPlace?(lf: LibFootprint): void; onPlaceSymbol?: PlaceSym; pickFor?: string; onPick?(id: string): void; showPdf(s: PdfSource): void }) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [res, setRes] = useState<{ hits: OnlinePart[]; total: number } | null>(null)
  const [sel, setSel] = useState<OnlinePart | null>(null)
  const [dkReady, setDkReady] = useState<boolean | null>(source === 'lcsc' ? true : null)
  const input = useRef<HTMLInputElement>(null)
  // Sortiment: alle JLCPCB-Basic- und -Preferred-Teile, offline durchsuchbar
  const [mode, setMode] = useState<'stock' | 'all'>(source === 'lcsc' ? 'stock' : 'all')
  const [stock, setStock] = useState<{ hits: OnlinePart[]; built: string } | null>(null)
  const [cat, setCat] = useState('')
  const [onlyBasic, setOnlyBasic] = useState(false)
  // nach „Jetzt aktualisieren" auch eine offene Stückliste auf den neuen Stand bringen
  const stockAsk = useRef(new Latest()), stockRef = useRef(stock); stockRef.current = stock
  const loadStock = (refresh = false) => {
    const old = stockRef.current
    setErr(''); if (refresh) setStock(null)
    stockAsk.current.ask(api<{ built: string; stale?: string }>('/ext/jlc/stock' + (refresh ? '?refresh=1' : '')), (j, fresh) => {
      if (!fresh) return
      setStock({ hits: parseJlcSearch(j).hits, built: j.built })
      if (refresh && j.stale) setErr(`Nicht aktualisiert (${j.stale}). Es gilt weiter der Stand vom ${new Date(j.built).toLocaleDateString('de-DE')}.`)
      else if (refresh) announceSortiment(window)
    })
      // ohne Netz bleibt das bisherige Sortiment stehen, mit seinem Stand – besser als eine leere Liste
      .catch(e => { setErr(errText(e)); if (refresh) setStock(s => s ?? old) })
  }
  const off = useOffline()
  useEffect(() => { if (source === 'lcsc') loadStock() }, [source, off]) // eslint-disable-line react-hooks/exhaustive-deps
  const cats = useMemo(() => [...new Set((stock?.hits ?? []).map(h => h.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [stock])
  const shown = useMemo(() => {
    if (!stock) return []
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return stock.hits.filter(h => (!onlyBasic || h.jlc === 'basic') && (!cat || h.category === cat) && (!words.length || words.every(w => { const t = `${h.mpn} ${h.code} ${h.descr} ${h.pkg} ${h.manufacturer} ${h.category}`.toLowerCase(); return wordsFor(w).some(x => t.includes(x)) })))
      .sort((a, b) => (a.jlc === 'basic' ? 0 : 1) - (b.jlc === 'basic' ? 0 : 1) || b.stock - a.stock)
  }, [stock, query, cat, onlyBasic])
  const inStock = mode === 'stock' && source === 'lcsc'
  const list = inStock ? shown.slice(0, 300) : res?.hits ?? []
  useEffect(() => { input.current?.focus(); if (source === 'digikey') api<{ digikey: boolean }>('/ext/status').then(s => setDkReady(s.digikey)).catch(e => { setDkReady(false); setErr((e as Error).message) }) }, [source])

  const running = useRef(false)
  const search = async () => {
    const q = query.trim()
    if (q.length < 2 || running.current) return
    running.current = true; setBusy(true); setErr('')
    try {
      const j = await api<unknown>(`/ext/${source === 'lcsc' ? 'search' : 'digikey'}?q=${encodeURIComponent(q)}`)
      setRes(source === 'lcsc' ? parseJlcSearch(j) : parseDigikeySearch(j)); setSel(null)
    } catch (e) { setErr(errText(e)) } finally { running.current = false; setBusy(false) }
  }

  return (
    <>
      <div className="libside">
        {head}
        {source === 'lcsc' && <div className="seg wideSeg"><button className={inStock ? 'on' : ''} onClick={() => { setMode('stock'); setSel(null) }} title="JLCPCB Basic und Preferred: bestückbar ohne bzw. mit geringen Rüstkosten, auch ohne Netz durchsuchbar">Sortiment</button><button className={!inStock ? 'on' : ''} onClick={() => { setMode('all'); setSel(null) }} title="Online im ganzen Katalog suchen">Ganzer Katalog</button></div>}
        <OfflineNote what="Gesucht wird nur in dem, was schon geladen ist." />
        <div className="row searchrow">
          <input ref={input} className="search" placeholder={inStock ? 'Filtern, z. B. „10k 0603" oder „LDO 3.3"' : source === 'lcsc' ? 'Typ, Wert oder LCSC-Nummer, z. B. „AMS1117-3.3" oder „C6186"' : 'Typ oder Herstellernummer'} value={query}
            onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !inStock) search() }} disabled={dkReady === false} />
          {!inStock && <button className="primary" disabled={busy || query.trim().length < 2 || dkReady === false} onClick={search}>{busy ? '…' : 'Suchen'}</button>}
        </div>
        {inStock && <><select className="wideSel" value={cat} onChange={e => setCat(e.target.value)}><option value="">Alle Gruppen</option>{cats.map(c => <option key={c} value={c}>{c}</option>)}</select>
          <label className="check line"><input type="checkbox" checked={onlyBasic} onChange={e => setOnlyBasic(e.target.checked)} />Nur Basic (keine Rüstkosten)</label></>}
        <div className="libcount">{err && !(off && /ausgeschaltet/.test(err)) ? <span className="errtxt">{err}</span> : inStock ? (stock ? `${num(shown.length)} von ${num(stock.hits.length)} Teilen${shown.length > 300 ? ' – die ersten 300' : ''} · Stand ${new Date(stock.built).toLocaleDateString('de-DE')}` : off ? 'Das Sortiment ist noch nicht geladen.' : 'Lade Sortiment … beim ersten Mal dauert das etwa eine halbe Minute.') : res ? (res.total > res.hits.length ? `${num(res.hits.length)} von ${num(res.total)} Treffern – Suche verfeinern` : `${num(res.hits.length)} Treffer`) : source === 'lcsc' ? 'Durchsucht den Katalog von LCSC / JLCPCB.' : 'Durchsucht den DigiKey-Katalog.'}</div>
        <div className="liblist">
          {list.map(h => (
            <button key={h.code} className={sel?.code === h.code ? 'libitem on' : 'libitem'} onClick={() => setSel(h)}>
              <b>{h.mpn || h.code}</b><i>{h.code}{h.jlc ? ` · ${JLC[h.jlc][0]}` : ''} · {money(h)}{inStock ? ` · ${num(h.stock)} St.` : ''}</i>
              <span>{[h.manufacturer, h.pkg, h.descr].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="libdetail">
        {source === 'digikey' && dkReady === false && <DigikeySetup onDone={() => { setDkReady(true); setErr('') }} />}
        {!sel && dkReady !== false && (
          <div className="libempty">
            <h1>{source === 'lcsc' ? 'LCSC / JLCPCB' : 'DigiKey'}</h1>
            {source === 'lcsc' && inStock && <p><b>Sortiment:</b> alle Teile, die JLCPCB als „Basic" (ohne Rüstkosten) oder „Preferred" führt – {stock ? num(stock.hits.filter(h => h.jlc === 'basic').length) + ' Basic und ' + num(stock.hits.filter(h => h.jlc !== 'basic').length) + ' Preferred' : '…'}. Die Liste liegt im Bibliotheksordner und lässt sich ohne Netz durchsuchen; Preise und Bestand sind vom angegebenen Stand. {stock && <button className="ghost" onClick={() => loadStock(true)}>Jetzt aktualisieren</button>}</p>}
            {source === 'lcsc'
              ? <><p>Sucht im Katalog von LCSC und JLCPCB. Zu jedem Bauteil gibt es Parameter, Preisstaffel, Lagerbestand, das Datenblatt als PDF und – sofern EasyEDA es führt – Footprint, Pinbelegung und 3D-Modell.</p>
                <p className="hint">Die Daten kommen über nicht zugesicherte Zugänge von jlcpcb.com, lcsc.com und easyeda.com; sie können sich ohne Ankündigung ändern. Gesendet werden nur Suchbegriff und Bauteilnummer. Angesehene Bauteile, Modelle und Datenblätter werden im Bibliotheksordner abgelegt und stehen danach auch ohne Netz bereit. Footprints und 3D-Modelle unterliegen dem Urheberrecht von EasyEDA/JLCEDA – für eigene Entwürfe nutzen, nicht weitergeben.</p></>
              : <p>Sucht über die offizielle DigiKey-Schnittstelle (Preise in Euro, deutsches Lager). Geliefert werden Parameter, Preisstaffel, Bestand und Datenblatt-Link, aber keine Footprints oder 3D-Modelle.</p>}
          </div>
        )}
        {sel && source === 'lcsc' && <LcscDetail key={sel.code} hit={sel} onPreview={onPreview} onPlace={onPlace} onPlaceSymbol={onPlaceSymbol} pickFor={pickFor} onPick={onPick} showPdf={showPdf} />}
        {sel && source === 'digikey' && <PartSheet p={sel} right={<>
          <h2>Datenblatt</h2>
          {webLink(sel.datasheet) ? <button className="primary wide" onClick={() => showPdf({ title: sel.mpn || sel.code, url: webLink(sel.datasheet) })}>Datenblatt ansehen</button> : <div className="hint">Kein Datenblatt hinterlegt.</div>}
          {webLink(sel.url) && <a className="btn second" href={webLink(sel.url)} target="_blank" rel="noreferrer">Bei DigiKey ansehen</a>}
        </>} />}
      </div>
    </>
  )
}

function LcscDetail({ hit, onPreview, onPlace, onPlaceSymbol, pickFor, onPick, showPdf }: { hit: OnlinePart; onPreview(lf: LibFootprint): void; onPlace?(lf: LibFootprint): void; onPlaceSymbol?: PlaceSym; pickFor?: string; onPick?(id: string): void; showPdf(s: PdfSource): void }) {
  const [sym, setSym] = useState<LibSymbol | null>(null)
  const [part, setPart] = useState<OnlinePart>(hit)
  const [ee, setEe] = useState<EasyedaPart | null>(null)
  const [state, setState] = useState('Lade Bauteildaten …')
  useEffect(() => {
    let dead = false
    lcscPart(hit.code).then(d => {
      if (dead) return
      if (d.part) setPart({ ...d.part, jlc: hit.jlc ?? d.part.jlc, datasheet: d.part.datasheet || hit.datasheet })
      setEe(d.ee); setSym(d.sym)
      setState('')
    }).catch(e => { if (!dead) setState(errText(e)) })
    return () => { dead = true }
  }, [hit])
  return (
    <PartSheet p={part} draw={ee?.lf ? <FootprintSvg fp={ee.lf.footprint} /> : <div className="hint">{state || 'Kein Footprint verfügbar.'}</div>} pins={ee?.pins}
      right={<>
        <h2>Datenblatt</h2>
        <button className="primary wide" disabled={!part.datasheet} onClick={() => showPdf({ title: `${part.mpn || part.code}_${part.code}`, code: part.code })}>Datenblatt ansehen</button>
        <div className="hint">{part.datasheet ? 'Öffnet eine Vorschau im Programm. Gespeichert wird erst, wenn du es dort auswählst.' : 'Für dieses Bauteil ist kein Datenblatt hinterlegt.'}</div>
        <h2>Schaltplan</h2>
        {pickFor && onPick ? <button className="primary wide" disabled={!ee?.lf} onClick={() => onPick('LCSC:' + part.code)}>{pickFor} zuweisen</button>
          : onPlaceSymbol && <button className="primary wide" disabled={!sym} onClick={() => sym && onPlaceSymbol({ id: 'LCSC:' + part.code, def: sym, footprint: ee?.lf ? 'LCSC:' + part.code : '' })}>In den Schaltplan setzen</button>}
        <div className="hint">{pickFor ? 'Weist dem Bauteil den Footprint dieses LCSC-Teils zu.' : sym ? `Mit dem Symbol von EasyEDA (${sym.pins.length} Pins)${ee?.lf ? ', dem Footprint' : ''} und der LCSC-Nummer für Stückliste und Bestückung.` : state || 'EasyEDA liefert zu diesem Bauteil kein Schaltsymbol.'}</div>
        {sym && <div className="symmini"><SymbolSvg sym={sym} /></div>}
        <h2>Footprint{ee?.pkgName ? <small>{ee.pkgName}</small> : null}</h2>
        {onPlace && <button className="wide" disabled={!ee?.lf} onClick={() => ee?.lf && onPlace(ee.lf)}>Auf Platine platzieren</button>}
        <button className="wide" disabled={!ee?.lf} onClick={() => ee?.lf && onPreview(ee.lf)}>In 3D ansehen</button>
        <div className="hint">{!ee ? state : !ee.lf ? ee.notes.join(' ') : ee.model ? 'Mit dem 3D-Modell von EasyEDA.' : 'Ohne 3D-Modell – BoardLab erzeugt die Bauform aus den Maßen.'}{ee?.lf && ee.notes.length ? ' ' + ee.notes.join(' ') : ''}</div>
        {webLink(part.url) && <a className="btn second" href={webLink(part.url)} target="_blank" rel="noreferrer">Bei LCSC ansehen</a>}
      </>} />
  )
}

function PartSheet({ p, right, draw, pins }: { p: OnlinePart; right: ReactNode; draw?: ReactNode; pins?: { num: string; name: string }[] }) {
  const sorted = pins ? [...pins].sort((a, b) => a.num.localeCompare(b.num, 'de', { numeric: true })) : []
  return (
    <>
      <div className="libtitle"><h1>{p.mpn || p.code}</h1><span>{[p.manufacturer, p.code].filter(Boolean).join(' · ')}</span></div>
      {p.descr && <p className="libdescr">{p.descr}</p>}
      <div className="specs">
        {p.jlc && <span className={`tag ${JLC[p.jlc][1]}`} title={JLC[p.jlc][2]}>JLCPCB {JLC[p.jlc][0]}</span>}
        {p.pkg && <span>{p.pkg}</span>}
        <span className={p.stock > 0 ? '' : 'tag warn'}>{p.stock > 0 ? `${num(p.stock)} auf Lager` : 'nicht auf Lager'}{p.asOf ? ` (Stand ${p.asOf})` : ''}</span>
        <span>ab {money(p)}</span>
        {p.category && <span>{p.category}</span>}
      </div>
      <div className="libcols">
        <div className="libdraw">{draw ?? (p.image ? <img src={p.image} alt="" /> : <div className="hint">Kein Bild verfügbar.</div>)}</div>
        <div className="libinfo">
          {right}
          {p.prices.length > 0 && <>
            <h2>Preisstaffel</h2>
            <table className="tbl"><tbody>{p.prices.slice(0, 6).map(s => <tr key={s.qty}><td>ab {num(s.qty)} Stück</td><td>{money(p, s.price)}</td></tr>)}</tbody></table>
          </>}
        </div>
      </div>
      {p.params.length > 0 && <>
        <h2>Kennwerte laut Katalog</h2>
        <table className="tbl pinstbl"><tbody>{p.params.map((x, i) => <tr key={i}><td>{x.name}</td><td><b>{x.value}</b></td></tr>)}</tbody></table>
        <p className="hint">Katalogangaben des Händlers, nicht geprüft – maßgeblich ist das Datenblatt. Die Simulation übernimmt diese Werte noch nicht automatisch.</p>
      </>}
      {sorted.length > 0 && <>
        <h2>Pinbelegung<small>{sorted.length} Pins · aus dem EasyEDA-Symbol</small></h2>
        <table className="tbl pinstbl"><thead><tr><th>Pin</th><th>Name</th></tr></thead><tbody>{sorted.map((x, i) => <tr key={i}><td><b>{x.num}</b></td><td>{x.name || '–'}</td></tr>)}</tbody></table>
      </>}
    </>
  )
}

function DigikeySetup({ onDone }: { onDone(): void }) {
  const [id, setId] = useState(''), [secret, setSecret] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setMsg('')
    try { await post('/ext/settings', { digikeyId: id, digikeySecret: secret }); onDone() } catch (e) { setMsg(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="libempty">
      <h1>DigiKey einrichten</h1>
      <p>DigiKey erlaubt Abfragen nur mit einem eigenen, kostenlosen Zugang. Den legst du einmal selbst an:</p>
      <ol className="steps">
        <li>Auf <a href="https://developer.digikey.com" target="_blank" rel="noreferrer">developer.digikey.com</a> anmelden und eine Organisation anlegen.</li>
        <li>Eine „Production App" erstellen und dabei die API „Product Information V4" auswählen.</li>
        <li>Client-ID und Client-Secret der App hier eintragen.</li>
      </ol>
      <label className="field"><span>Client-ID</span><input value={id} onChange={e => setId(e.target.value)} spellCheck={false} /></label>
      <label className="field"><span>Client-Secret</span><input type="password" value={secret} onChange={e => setSecret(e.target.value)} /></label>
      <div className="row"><button className="primary" disabled={busy || !id.trim() || !secret.trim()} onClick={save}>{busy ? 'Prüfe …' : 'Speichern und prüfen'}</button></div>
      {msg && <div className="advice err"><b>Nicht übernommen</b>{msg}</div>}
      <p className="hint">Die Zugangsdaten bleiben auf diesem Rechner (Benutzerprofil, <code>BoardLab\settings.json</code>) und gehen nur an api.digikey.com.</p>
    </div>
  )
}
