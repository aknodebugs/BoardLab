import { useEffect, useMemo, useRef, useState } from 'react'
import type { Footprint, Shape, Vec2 } from '@core/model'
import { arcPoints, drillOutline, padOutline } from '@core/geom'
import {
  baseOf, chipSize, fillPins, similar, fpFromRow, fpPath, joinChain, parseKicadFootprint, parseKicadSymbols, PIN_TYPES, searchable, searchLib, symFromRow, symPath,
  type FpEntry, type FpRow, type LibFootprint, type LibIndexFile, type LibSymbol, type Searchable, type SymEntry, type SymPin, type SymRow
} from '@core/library/kicadLib'
import { fmt } from './util'
import { OnlineBrowser } from './onlinePanel'
import { OwnBrowser } from './ownParts'
import { PdfPreview, type PdfSource } from './pdfPreview'
import { dropLibraryCache } from './partSource'
import { canChooseLibrary, chooseLibrary, libraryInfo, onLibraryChange, type LibraryInfo } from './platform'
import { P } from './palette'

/** grund: mitgelieferte Grundbibliothek (nur die Teile der Bausteine) mit der Anzahl in der vollen Bibliothek */
interface Index { fp: Searchable<FpEntry>; sym: Searchable<SymEntry>; fpLibs: string[]; symLibs: string[]; built: string; grund?: { symbols: number; footprints: number } }
let cache: Promise<Index> | undefined
onLibraryChange(() => { cache = undefined; dropLibraryCache() })
const getJson = async <T,>(url: string): Promise<T> => { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.json() as Promise<T> }
const getText = async (rel: string) => { const r = await fetch('/lib/' + rel.split('/').map(encodeURIComponent).join('/')); if (!r.ok) throw new Error('Datei fehlt in der Bibliothek: ' + rel); return r.text() }
export const loadIndex = () => cache ??= Promise.all([getJson<LibIndexFile<FpRow>>('/lib/index/footprints.json'), getJson<LibIndexFile<SymRow>>('/lib/index/symbols.json')]).then(([f, s]) => {
  const fp = f.items.map(fpFromRow), sym = fillPins(s.items.map(symFromRow))
  return {
    fp: searchable(fp, e => `${e.descr} ${e.tags}`), sym: searchable(sym, e => `${e.descr} ${e.keywords} ${e.footprint}`),
    fpLibs: [...new Set(fp.map(e => e.lib))], symLibs: [...new Set(sym.map(e => e.lib))], built: f.built, grund: f.grund ?? s.grund
  }
}).catch(e => { cache = undefined; throw e })

type Kind = 'sym' | 'fp'
const idOf = (e: { lib: string; name: string }) => `${e.lib}:${e.name}`
const num = (n: number) => n.toLocaleString('de-DE')

/** Bauteilbibliothek: Symbole und Footprints durchsuchen, Zeichnung, Pins, Datenblatt und 3D-Vorschau. */
export function LibraryBrowser({ onClose, onPreview, onPlace, onPlaceSymbol, pickFor, onPickFootprint }: {
  onClose(): void; onPreview(lf: LibFootprint): void; onPlace?(lf: LibFootprint): void
  /** Bauteil in den Schaltplan setzen. */
  onPlaceSymbol?(p: { id: string; def: LibSymbol; footprint: string }): void
  /** Bezeichner des Schaltplan-Bauteils, für das gerade ein Footprint gesucht wird. */
  pickFor?: string; onPickFootprint?(id: string): void
}) {
  const [idx, setIdx] = useState<Index | null>(null)
  const [err, setErr] = useState('')
  const [kind, setKind] = useState<Kind | 'lcsc' | 'digikey' | 'own'>(pickFor ? 'fp' : 'sym')
  const [query, setQuery] = useState('')
  const [lib, setLib] = useState('')
  const [sel, setSel] = useState<{ kind: Kind; id: string } | null>(null)
  const [pdf, setPdf] = useState<PdfSource | null>(null)
  const viewer = pdf && <PdfPreview key={pdf.code ?? pdf.url} src={pdf} onClose={() => setPdf(null)} />
  const input = useRef<HTMLInputElement>(null)
  const [where, setWhere] = useState<LibraryInfo | null>(null)
  const reload = () => { setErr(''); loadIndex().then(setIdx).catch(() => setErr('fehlt')); libraryInfo().then(setWhere) }
  useEffect(() => { reload(); input.current?.focus(); return onLibraryChange(() => { setIdx(null); setSel(null); reload() }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const pickFolder = async () => {
    const r = await chooseLibrary()
    if (!r) return
    if (!r.found) { setWhere(r); setErr('falsch'); return }
    cache = undefined; setIdx(null); setSel(null); reload()
  }

  const res = useMemo(() => {
    if (!idx) return { hits: [] as (FpEntry | SymEntry)[], total: 0 }
    return kind === 'fp' ? searchLib<FpEntry>(idx.fp, query, 300, lib) : kind === 'sym' ? searchLib<SymEntry>(idx.sym, query, 300, lib) : { hits: [], total: 0 }
  }, [idx, kind, query, lib])
  /** Kein Eintrag enthält alle Wörter: die ähnlichsten zeigen, als solche beschriftet */
  const near = useMemo(() => !idx || res.total || !query.trim() ? [] : kind === 'fp' ? similar<FpEntry>(idx.fp, query, 12) : kind === 'sym' ? similar<SymEntry>(idx.sym, query, 12) : [], [idx, kind, query, res])
  const entry = useMemo(() => {
    if (!idx || !sel) return null
    return (sel.kind === 'fp' ? idx.fp.items : idx.sym.items).find(e => idOf(e) === sel.id) ?? null
  }, [idx, sel])
  const go = (k: Kind, id: string) => { setKind(k); setLib(''); setQuery(id.split(':').pop() ?? ''); setSel({ kind: k, id }) }

  const head = (
    <div className="libhead">
      <div className="seg">
        <button className={kind === 'sym' ? 'on' : ''} title={idx ? `KiCad-Bibliothek, ${num(idx.sym.items.length)} Bauteile` : ''} onClick={() => { setKind('sym'); setLib('') }}>Bauteile</button>
        <button className={kind === 'fp' ? 'on' : ''} title={idx ? `KiCad-Bibliothek, ${num(idx.fp.items.length)} Footprints` : ''} onClick={() => { setKind('fp'); setLib('') }}>Footprints</button>
        <button className={kind === 'lcsc' ? 'on' : ''} title="Online: Katalog von LCSC / JLCPCB mit EasyEDA-Footprints" onClick={() => setKind('lcsc')}>LCSC</button>
        <button className={kind === 'own' ? 'on' : ''} title="Eigene Symbole und Footprints anlegen und bearbeiten" onClick={() => setKind('own')}>Eigene</button>
        <button className={kind === 'digikey' ? 'on' : ''} title="Online: DigiKey-Katalog" onClick={() => setKind('digikey')}>DigiKey</button>
      </div>
      <button className="ghost" onClick={onClose}>Schließen</button>
    </div>
  )
  if (kind === 'own') return <div className="libview" data-help="library"><OwnBrowser head={head} onPreview={onPreview} onPlace={onPlace} onPlaceSymbol={onPlaceSymbol} pickFor={pickFor} onPick={onPickFootprint} /></div>
  if (kind === 'lcsc' || kind === 'digikey') return <div className="libview" data-help="library"><OnlineBrowser key={kind} source={kind} head={head} onPreview={onPreview} onPlace={pickFor ? undefined : onPlace} onPlaceSymbol={pickFor ? undefined : onPlaceSymbol} pickFor={pickFor} onPick={onPickFootprint} showPdf={setPdf} />{viewer}</div>
  return (
    <div className="libview" data-help="library">
      <div className="libside">
        {head}
        <input ref={input} className="search" placeholder={kind === 'sym' ? 'Suchen, z. B. „ldo 3.3v sot-223" oder „ESP32"' : 'Suchen, z. B. „0603" oder „QFN 32 5x5"'} value={query} onChange={e => setQuery(e.target.value)} />
        <select className="wideSel" value={lib} onChange={e => setLib(e.target.value)}>
          <option value="">Alle Bibliotheken</option>
          {(idx ? (kind === 'fp' ? idx.fpLibs : idx.symLibs) : []).map(l => <option key={l} value={l}>{l}</option>)}
        </select>
        <div className="libcount">{idx ? (res.total > res.hits.length ? `${num(res.hits.length)} von ${num(res.total)} Treffern – Suche verfeinern` : `${num(res.total)} Treffer`) + (idx.grund ? ' in der Grundbibliothek' : '') : err ? '' : 'Lade Bibliothek …'}</div>
        <div className="liblist">
          {idx && !res.total && query.trim() && <div className="libcount">{near.length ? 'Kein Eintrag enthält alle Wörter. Ähnlich:' : 'Nichts gefunden. Weniger Wörter oder die englische Bezeichnung versuchen, z. B. „buck 3.3v“ oder „jst ph 2“.'}</div>}
          {(res.total ? res.hits : near).map(e => (
            <button key={idOf(e)} className={sel?.kind === kind && sel.id === idOf(e) ? 'libitem on' : 'libitem'} onClick={() => setSel({ kind, id: idOf(e) })}>
              <b>{e.name}</b><i>{e.lib}{'pads' in e ? `${chipSize(e.name) ? ` · Zollmaß ${chipSize(e.name)!.inch}` : ''} · ${e.pads} Pads${e.has3d ? ' · 3D' : ''}` : e.datasheet ? ' · Datenblatt' : ''}</i>
              <span>{e.descr}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="libdetail">
        {err && (
          <div className="advice err"><b>Bibliothek nicht gefunden</b>
            {err === 'falsch' ? 'Im gewählten Ordner liegt kein Suchindex (index/footprints.json). ' : ''}Erwartet wird der Ordner <code>BoardLab-Bibliothek</code> mit den entpackten KiCad-Bibliotheken und dem Suchindex.
            {where && <> Gesucht in: <code>{where.dir}</code>.</>} Den Index baut <code>npx tsx tools/build-library.ts</code>.
            {canChooseLibrary && <p><button className="primary" onClick={pickFolder}>Bibliotheksordner wählen …</button></p>}</div>
        )}
        {!err && where?.waits && !entry && <div className="advice"><b>Der Bibliotheksordner antwortet gerade nicht</b><code>{where.waits}</code> liegt auf einem Laufwerk, das BoardLab nicht erreicht. Bis es wieder da ist, gilt die Bibliothek unten. BoardLab sieht alle 20 Sekunden nach und wechselt von selbst.</div>}
        {!err && idx?.grund && !where?.waits && !entry && (
          <div className="advice"><b>Grundbibliothek (nur die Teile der Bausteine)</b>
            BoardLab bringt nur die {num(idx.sym.items.length)} Bauteile und {num(idx.fp.items.length)} Footprints mit, die die Bausteine, „Neue Platine entwerfen", Prüfpunkte und Passermarken brauchen – für alle über {num(Math.floor(idx.grund.symbols / 1000) * 1000)} KiCad-Bauteile ({num(idx.grund.footprints)} Footprints, mit 3D-Modellen) den Ordner der vollen Bibliothek wählen.
            {' '}Die volle Bibliothek liegt dem Installer wegen ihrer Größe (rund 3,4 GB) nicht bei; sie entsteht aus den frei erhältlichen KiCad-Bibliotheken (gitlab.com/kicad/libraries) und dem BoardLab-Suchindex, Anleitung in <code>LIESMICH.md</code> im Ordner der Grundbibliothek{where ? <> (<code>{where.dir}</code>)</> : ''}.
            {canChooseLibrary ? <p><button className="primary" onClick={pickFolder}>Ordner der vollen Bibliothek wählen …</button></p> : <> Den Ordner über die Umgebungsvariable <code>BOARDLAB_LIB</code> angeben.</>}</div>
        )}
        {!err && !entry && <div className="libempty"><h1>Bauteilbibliothek</h1><p>Links ein Bauteil oder einen Footprint wählen. Bauteile bringen Schaltsymbol, Pinbelegung, Datenblatt-Link und den vorgesehenen Footprint mit; Footprints lassen sich mit ihrem 3D-Modell ansehen.</p>
          {idx && <p className="hint">Quelle: {idx.grund ? 'Auszug aus den offiziellen' : 'offizielle'} KiCad-Bibliotheken (Stand {new Date(idx.built).toLocaleDateString('de-DE')}), {num(idx.sym.items.length)} Bauteile, {num(idx.fp.items.length)} Footprints, {idx.grund ? 'ohne 3D-Modelle' : <>davon {num(idx.fp.items.filter(f => f.has3d).length)} mit 3D-Modell</>}. Footprints und Pinbelegungen vor der Bestellung mit dem Datenblatt abgleichen.</p>}
          {idx && where && <p className="hint">Ordner: <code>{where.dir}</code>{canChooseLibrary && <> · <button className="ghost" onClick={pickFolder}>ändern …</button></>}</p>}</div>}
        {pickFor && !err && <div className="advice"><b>Footprint für {pickFor} wählen</b>Links die Bauform suchen (z. B. „0603", „SOT-23", „SOIC-8") und rechts mit „{pickFor} zuweisen" übernehmen.</div>}
        {entry && sel?.kind === 'sym' && idx && <SymbolDetail key={sel.id} e={entry as SymEntry} idx={idx} go={go} showPdf={setPdf} onPlaceSymbol={pickFor ? undefined : onPlaceSymbol} />}
        {entry && sel?.kind === 'fp' && idx && <FootprintDetail key={sel.id} e={entry as FpEntry} idx={idx} go={go} onPreview={onPreview} onPlace={pickFor ? undefined : onPlace} pickFor={pickFor} onPick={onPickFootprint} />}
      </div>
      {viewer}
    </div>
  )
}

// ---------- Bauteil (Symbol) ----------

function SymbolDetail({ e, idx, go, showPdf, onPlaceSymbol }: { e: SymEntry; idx: Index; go(k: Kind, id: string): void; showPdf(s: PdfSource): void; onPlaceSymbol?(p: { id: string; def: LibSymbol; footprint: string }): void }) {
  const [sym, setSym] = useState<LibSymbol | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let dead = false
    const read = async (en: { lib: string; name: string; file: string }) => parseKicadSymbols(await getText(symPath(en))).find(s => s.name === en.name)
    ;(async () => {
      const s = await read(e)
      if (!s) throw new Error('Symbol nicht in der Datei gefunden')
      const chain = [s]
      for (let b = baseOf(chain, e.lib); b; b = baseOf(chain, e.lib)) {
        const pe = idx.sym.items.find(x => x.lib === e.lib && x.name === b), p = pe && await read(pe)
        if (!p) throw new Error(`Das Symbol leitet von ${b} ab, das in der Bibliothek fehlt`)
        chain.push(p)
      }
      if (!dead) setSym(joinChain(chain))
    })().catch(x => { if (!dead) setErr((x as Error).message) })
    return () => { dead = true }
  }, [e, idx])
  const fpOk = !!e.footprint && idx.fp.items.some(f => idOf(f) === e.footprint)
  const pins = sym ? [...sym.pins].sort((a, b) => a.num.localeCompare(b.num, 'de', { numeric: true })) : []
  return (
    <>
      <div className="libtitle"><h1>{e.name}</h1><span>{e.lib}</span></div>
      {e.descr && <p className="libdescr">{e.descr}</p>}
      {e.keywords && <div className="specs">{e.keywords.split(/\s+/).filter(Boolean).map((k, i) => <span key={i}>{k}</span>)}</div>}
      <div className="libcols">
        <div className="libdraw">{sym ? <SymbolSvg sym={sym} /> : <div className="hint">{err || 'Lade Symbol …'}</div>}</div>
        <div className="libinfo">
          {onPlaceSymbol && <><h2>Schaltplan</h2>
            <button className="primary wide" disabled={!sym} onClick={() => sym && onPlaceSymbol({ id: idOf(e), def: sym, footprint: fpOk ? e.footprint : '' })}>In den Schaltplan setzen</button></>}
          <h2>Datenblatt</h2>
          {e.datasheet ? <><button className="primary wide" onClick={() => showPdf({ title: e.name, url: e.datasheet })}>Datenblatt ansehen</button><div className="hint wrap">{e.datasheet}</div></> : <div className="hint">In der Bibliothek ist kein Datenblatt-Link hinterlegt.</div>}
          <h2>Footprint</h2>
          {e.footprint ? (fpOk ? <button className="wide" onClick={() => go('fp', e.footprint)}>{e.footprint}</button> : <div className="hint wrap">{e.footprint} (nicht in der Bibliothek)</div>)
            : <div className="hint">Kein fester Footprint – das Bauteil gibt es in mehreren Bauformen.</div>}
          {sym?.props.ki_fp_filters && <div className="hint wrap">Passende Bauformen: {sym.props.ki_fp_filters}</div>}
          <dl className="kv"><dt>Pins</dt><dd>{e.pins}</dd>{sym && sym.units > 1 && <><dt>Teile</dt><dd>{sym.units} (gezeigt: Teil 1)</dd></>}{e.ext && <><dt>Abgeleitet von</dt><dd>{e.ext}</dd></>}</dl>
        </div>
      </div>
      {pins.length > 0 && (
        <>
          <h2>Pinbelegung</h2>
          <table className="tbl pinstbl"><thead><tr><th>Pin</th><th>Name</th><th>Art</th></tr></thead>
            <tbody>{pins.map((p, i) => <tr key={i}><td><b>{p.num}</b></td><td>{p.name === '~' ? '–' : p.name}</td><td>{PIN_TYPES[p.type] ?? p.type}{p.hidden ? ' · verdeckt' : ''}</td></tr>)}</tbody></table>
        </>
      )}
    </>
  )
}

export function SymbolSvg({ sym }: { sym: LibSymbol }) {
  const shapes = sym.shapes.filter(s => s.unit <= 1), pins = sym.pins.filter(p => p.unit <= 1 && !p.hidden)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const grow = (p: Vec2, m = 0) => { x0 = Math.min(x0, p.x - m); x1 = Math.max(x1, p.x + m); y0 = Math.min(y0, -p.y - m); y1 = Math.max(y1, -p.y + m) }
  for (const s of shapes) { if (s.t === 'rect') { grow(s.a); grow(s.b) } else if (s.t === 'poly') s.pts.forEach(p => grow(p)); else if (s.t === 'circle') grow(s.c, s.r); else grow(s.at, 1) }
  for (const p of pins) { grow(p.at, 0.8); grow(pinEnd(p)) }
  if (!Number.isFinite(x0)) { x0 = -5; y0 = -5; x1 = 5; y1 = 5 }
  const m = 2
  const fill = (f: string) => f === 'background' ? P.sch.body + '26' : f === 'outline' ? P.sch.body : 'none'
  return (
    <svg viewBox={`${x0 - m} ${y0 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}`} className="symsvg">
      <g stroke={P.sch.body} strokeWidth={0.2} strokeLinejoin="round" strokeLinecap="round">
        {shapes.map((s, i) => s.t === 'rect' ? <rect key={i} x={Math.min(s.a.x, s.b.x)} y={Math.min(-s.a.y, -s.b.y)} width={Math.abs(s.b.x - s.a.x)} height={Math.abs(s.b.y - s.a.y)} fill={fill(s.fill)} />
          : s.t === 'poly' ? <polyline key={i} points={s.pts.map(p => `${p.x},${-p.y}`).join(' ')} fill={fill(s.fill)} />
            : s.t === 'circle' ? <circle key={i} cx={s.c.x} cy={-s.c.y} r={s.r} fill={fill(s.fill)} />
              : <text key={i} x={s.at.x} y={-s.at.y} fontSize={s.size} fill={P.sch.body} stroke="none" textAnchor="middle" dominantBaseline="middle">{s.text}</text>)}
      </g>
      {pins.map((p, i) => {
        const e = pinEnd(p), vert = p.rot === 90 || p.rot === 270
        const dir = { x: Math.sign(e.x - p.at.x), y: Math.sign(e.y - p.at.y) }
        const name = { x: e.x + dir.x * 0.6, y: e.y + dir.y * 0.6 }, mid = { x: (p.at.x + e.x) / 2, y: (p.at.y + e.y) / 2 }
        const anchor = vert ? (dir.y > 0 ? 'start' : 'end') : dir.x > 0 ? 'start' : 'end'
        return (
          <g key={i}>
            <line x1={p.at.x} y1={-p.at.y} x2={e.x} y2={-e.y} stroke={P.sch.pin} strokeWidth={0.18} />
            <circle cx={p.at.x} cy={-p.at.y} r={0.3} fill="none" stroke={P.sch.pin} strokeWidth={0.1} />
            {p.name && p.name !== '~' && <text fontSize={1.05} fill={P.sch.pinName} textAnchor={anchor} dominantBaseline="middle" transform={`translate(${name.x} ${-name.y})${vert ? ' rotate(-90)' : ''}`}>{p.name}</text>}
            <text fontSize={0.95} fill={P.sch.pinNum} textAnchor="middle" transform={`translate(${mid.x - (vert ? 0.35 : 0)} ${-mid.y - (vert ? 0 : 0.35)})${vert ? ' rotate(-90)' : ''}`}>{p.num}</text>
          </g>
        )
      })}
    </svg>
  )
}
function pinEnd(p: SymPin): Vec2 {
  const a = p.rot * Math.PI / 180
  return { x: p.at.x + Math.round(Math.cos(a)) * p.len, y: p.at.y + Math.round(Math.sin(a)) * p.len }
}

// ---------- Footprint ----------

function FootprintDetail({ e, idx, go, onPreview, onPlace, pickFor, onPick }: { e: FpEntry; idx: Index; go(k: Kind, id: string): void; onPreview(lf: LibFootprint): void; onPlace?(lf: LibFootprint): void; pickFor?: string; onPick?(id: string): void }) {
  const [lf, setLf] = useState<LibFootprint | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let dead = false
    getText(fpPath(e.lib, e.name)).then(t => { if (!dead) setLf(parseKicadFootprint(t, e.lib)) }).catch(x => { if (!dead) setErr((x as Error).message) })
    return () => { dead = true }
  }, [e])
  const users = useMemo(() => idx.sym.items.filter(s => s.footprint === idOf(e)), [idx, e])
  const size = useMemo(() => {
    if (!lf) return null
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of lf.footprint.pads) for (const q of padOutline(p)) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y) }
    return Number.isFinite(x0) ? { w: x1 - x0, h: y1 - y0 } : null
  }, [lf])
  return (
    <>
      <div className="libtitle"><h1>{e.name}</h1><span>{e.lib}</span></div>
      {e.descr && <p className="libdescr">{e.descr}</p>}
      {e.tags && <div className="specs">{e.tags.split(/\s+/).filter(Boolean).map((k, i) => <span key={i}>{k}</span>)}</div>}
      <div className="libcols">
        <div className="libdraw">{lf ? <FootprintSvg fp={lf.footprint} /> : <div className="hint">{err || 'Lade Footprint …'}</div>}</div>
        <div className="libinfo">
          {pickFor && onPick && <><h2>Schaltplan</h2><button className="primary wide" onClick={() => onPick(idOf(e))}>{pickFor} zuweisen</button></>}
          <h2>3D-Ansicht</h2>
          {onPlace && <button className="primary wide" disabled={!lf} onClick={() => lf && onPlace(lf)}>Auf Platine platzieren</button>}
          <button className={onPlace ? 'wide' : 'primary wide'} disabled={!lf} onClick={() => lf && onPreview(lf)}>In 3D ansehen</button>
          <div className="hint">{e.has3d ? 'Mit dem STEP-Modell aus der Bibliothek.' : 'Für diesen Footprint liegt kein STEP-Modell vor – BoardLab erzeugt eine Bauform aus den Maßen.'}</div>
          <dl className="kv">
            <dt>Pads</dt><dd>{e.pads}</dd>
            <dt>Montage</dt><dd>{e.tht ? 'bedrahtet (THT)' : 'oberflächenmontiert (SMD)'}</dd>
            {size && <><dt>Pad-Umriss</dt><dd>{fmt(size.w, 2)} × {fmt(size.h, 2)} mm</dd></>}
          </dl>
          <h2>Bauteile mit diesem Footprint<small>{users.length}</small></h2>
          {users.length === 0 && <div className="hint">Kein Bauteil der Bibliothek ist fest auf diesen Footprint gelegt.</div>}
          <div className="libchips">{users.slice(0, 40).map(s => <button key={idOf(s)} onClick={() => go('sym', idOf(s))}>{s.name}</button>)}{users.length > 40 && <span className="hint">… und {users.length - 40} weitere</span>}</div>
        </div>
      </div>
    </>
  )
}

const layerStyle = (): [RegExp, string, number][] => [[/CrtYd/, '#c06bd6', 0.5], [/Fab/, '#8b93a5', 0.8], [/SilkS/, P.lib.silk, 1]]
export function FootprintSvg({ fp }: { fp: Footprint }) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const grow = (p: Vec2, m = 0) => { x0 = Math.min(x0, p.x - m); x1 = Math.max(x1, p.x + m); y0 = Math.min(y0, p.y - m); y1 = Math.max(y1, p.y + m) }
  const pads = fp.pads.map(p => ({ p, poly: padOutline(p) }))
  for (const { poly } of pads) poly.forEach(q => grow(q))
  const gfx = fp.graphics.filter(g => g.layer.startsWith('F.') && layerStyle().some(([re]) => re.test(g.layer)))
  for (const g of gfx) { const s = g.shape; if (s.t === 'line') { grow(s.a); grow(s.b) } else if (s.t === 'arc') arcPoints(s.a, s.m, s.b).forEach(q => grow(q)); else if (s.t === 'circle') grow(s.c, s.r); else s.pts.forEach(q => grow(q)) }
  if (!Number.isFinite(x0)) { x0 = -2; y0 = -2; x1 = 2; y1 = 2 }
  const m = Math.max(0.6, 0.06 * Math.max(x1 - x0, y1 - y0))
  const sw = Math.max(x1 - x0, y1 - y0) / 400
  const draw = (s: Shape, col: string, op: number, k: number) => {
    const w = Math.max(s.w, sw)
    if (s.t === 'line') return <line key={k} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} stroke={col} strokeWidth={w} opacity={op} strokeLinecap="round" />
    if (s.t === 'arc') return <polyline key={k} points={arcPoints(s.a, s.m, s.b).map(q => `${q.x},${q.y}`).join(' ')} fill="none" stroke={col} strokeWidth={w} opacity={op} strokeLinecap="round" />
    if (s.t === 'circle') return <circle key={k} cx={s.c.x} cy={s.c.y} r={s.r} fill={s.fill ? col : 'none'} stroke={col} strokeWidth={w} opacity={op} />
    return <polygon key={k} points={s.pts.map(q => `${q.x},${q.y}`).join(' ')} fill={s.fill ? col : 'none'} stroke={col} strokeWidth={w} opacity={op} strokeLinejoin="round" />
  }
  return (
    <svg viewBox={`${x0 - m} ${y0 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}`} className="fpsvg">
      {pads.map(({ p, poly }, i) => (
        <g key={i}>
          <polygon points={poly.map(q => `${q.x},${q.y}`).join(' ')} fill={p.type === 'np_thru' ? P.lib.npth : '#d9ad45'} />
          {p.drill && <polygon points={drillOutline(p).map(q => `${q.x},${q.y}`).join(' ')} fill={P.lib.hole} />}
        </g>
      ))}
      {gfx.map((g, i) => { const st = layerStyle().find(([re]) => re.test(g.layer))!; return draw(g.shape, st[1], st[2], i) })}
      {pads.map(({ p, poly }, i) => {
        if (!p.num || p.drill) return null
        // Schrift so groß, dass die Nummer waagerecht in das Pad passt
        const w = Math.max(...poly.map(q => q.x)) - Math.min(...poly.map(q => q.x)), h = Math.max(...poly.map(q => q.y)) - Math.min(...poly.map(q => q.y))
        const fs = Math.min(h * 0.7, w / (p.num.length * 0.62))
        return fs > 0 ? <text key={'t' + i} x={p.at.x} y={p.at.y} fontSize={fs} fill="#3a2c05" textAnchor="middle" dominantBaseline="central">{p.num}</text> : null
      })}
    </svg>
  )
}
