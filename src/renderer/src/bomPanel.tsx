// Schritt „Stückliste": Bestellnummern, Preise, günstigere Teile und Fertigungsdaten.
import { swapSaving } from './swapText'
import { AssemblyPreview, OrderLight } from './orderPanel'
import type { OrderFacts } from './verdictJob'
import type { OrderExtra } from '@core/export/order'
import type { PackageCheck } from '@core/export/packageCheck'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Board } from '@core/model'
import { bomLines, cplCheckText, jlcBomCsv, jlcCplCsv } from '@core/export/jlc'
import { bomPriceSource, codesToAsk, emptyAnswers, fetchOnlinePrices, gapReason, importClasses, onSortiment, priceBom, priceGaps, sortimentLoader, type OnlineAnswers, type Sortiment } from '@core/export/bomPrice'
import { JLC_PRICES } from '@core/export/price'
import { applySwaps, CHEAPER_MIN, equalSwaps, optimizeJlc, type OptCandidate, type OptLine } from '@core/export/jlcOptimize'
import { api, lcscPart } from './partSource'
import { exportKicadPcb, exportKicadReport } from '@core/kicad/exportPcb'
import { boardName } from '@core/importBoard'
import { ipcMessage, saveFile, saveKicad } from './platform'
import { exportKicadProject } from '@core/kicad/exportProject'
import { caseBomCsv, type CaseBomLine } from '@core/case/bom'
import { FabExport, sameForFab, type StepSource } from './fabPanel'
import { FabComparePanel } from './fabComparePanel'
import { fmt } from './util'
import { useFiducialProposal } from './fiducialProposal'
import { refillZones } from '@core/edit/pour'
import { FieldTable, type FieldFilter } from './fieldTable'
import type { FieldKey } from '@core/schematic/fields'

/** JLC-Sortiment der Bibliothek (offline, mit Lagerbestand): letzter Stand sofort, beim Öffnen der Stückliste neu geladen */
const sortiment = sortimentLoader(() => api<unknown>('/ext/jlc/stock'))
const JLC_LABEL = { basic: 'Basic', preferred: 'Preferred', extended: 'Extended' } as const
const JLC_TITLE = {
  basic: 'JLCPCB-Grundsortiment (Basic) – keine Rüstgebühr',
  preferred: 'JLCPCB Preferred Extended – bei Economic-Bestückung keine Rüstgebühr',
  extended: `Nicht im Basic-/Preferred-Sortiment von JLCPCB (Extended) – einmalig ${JLC_PRICES.extendedFee} $ Rüstgebühr je Teil`
} as const
const FROM_LABEL = { tabelle: 'Preistabelle BoardLab', sortiment: 'JLC-Sortiment der Bibliothek', jlc: 'JLCPCB online', online: 'LCSC online' } as const
/** Online-Antworten für die ganze Sitzung (der Server speichert zusätzlich eine Woche zwischen); höchstens eine Abfrage zur Zeit */
const answers: OnlineAnswers = emptyAnswers()
let asking: Promise<unknown> = Promise.resolve()
const priceIo = {
  jlc: (codes: string[]) => api<unknown>('/ext/jlc/parts?codes=' + codes.join(',')),
  lcsc: async (code: string) => (await lcscPart(code)).part
}
const NOT_AT_LCSC = 'LCSC liefert zu dieser Nummer keinen Katalogeintrag – Tippfehler oder abgekündigt? So bestückt JLCPCB das Teil nicht; keine Rüstgebühr in der Summe.'

export function BomPanel({ board, go, onChange, caseBom, simChecks, current, step, onFacts }: { /** Stückzahl, Bestand und Dateien fürs Gesamturteil */ onFacts?(f: OrderFacts): void; /** gerechnete Ströme für die Bestellampel */ current?: OrderExtra['current']; /** geladene 3D-Modelle für die STEP-Datei */ step?: StepSource; board: Board; go?(tab: 'layout' | 'measure' | 'case'): void; onChange?(b: Board, o?: { view?: boolean }): void; caseBom?: CaseBomLine[] | null; /** Ergebnis der Soll/Ist-Prüfungen für die Bestellampel */ simChecks?: OrderExtra['checks'] }) {
  const lines = useMemo(() => bomLines(board), [board])
  // Bericht mit Projektdatei: Sie wird mit gespeichert. Lehnt der Nutzer das im Dialog ab, steht es danach in der Meldung.
  const [cplNote, setCplNote] = useState('')
  useEffect(() => setCplNote(''), [board])
  const kicad = useMemo(() => exportKicadReport(board, true), [board])
  const [kicadMsg, setKicadMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => setKicadMsg(null), [board])
  const toKicad = async () => {
    setKicadMsg(null)
    try {
      const base = boardName(board.name), r = await saveKicad(base, exportKicadPcb(board), exportKicadProject(board)); if (!r) return
      const rep = exportKicadReport(board, r.project), pro = r.name.replace(/\.kicad_pcb$/i, '.kicad_pro')
      setKicadMsg({ ok: r.project && !rep.missing.length, text: `Gespeichert: ${r.name}${r.project ? ` und ${pro} (Entwurfsregeln und Netzklassen). Beide Dateien gehören in denselben Ordner.` : ' ohne Projektdatei – KiCad kennt die Entwurfsregeln und Netzklassen dieser Platine damit nicht.'}${rep.missing.length ? ` Nicht enthalten: ${rep.missing.join('; ')}.` : ''}` })
    } catch (e) { setKicadMsg({ ok: false, text: 'Speichern fehlgeschlagen: ' + ipcMessage(e) }) }
  }
  const notSaved = (e: unknown) => setKicadMsg({ ok: false, text: 'Speichern fehlgeschlagen: ' + ipcMessage(e) })
  const missing = lines.filter(l => !l.lcsc).length
  // Gegenprüfung der erzeugten Dateien: zählt in der Bestellampel, solange sie zum Stand der Platine gehört
  const [packed, setPacked] = useState<{ checks: readonly PackageCheck[]; base: Board } | null>(null)
  const packStale = !!packed && !sameForFab(packed.base, board), files = useMemo(() => packed ? { checks: packed.checks, stale: packStale } : undefined, [packed, packStale])
  const count = lines.reduce((s, l) => s + l.refs.length, 0)
  const fid = useFiducialProposal(board, b => onChange?.(b.pours?.length ? refillZones(b).board : b))
  // Bauteiltabelle: aus der Bestellampel (Nummern nachtragen) oder über „Bearbeiten …" an der Stückliste
  const [dlg, setDlg] = useState<{ select?: string[]; focus?: FieldKey; filter?: FieldFilter; at: 'order' | 'bom' } | null>(null)
  const [done, setDone] = useState<{ text: string; at: 'order' | 'bom' } | null>(null)
  const dnp = board.footprints.filter(f => f.dnp && f.ref).length
  const open = (d: NonNullable<typeof dlg>) => { setDone(null); setDlg(d) }
  // Preise: Stückpreis je Position (Staffel für die Bestellmenge), Summe je Position, je Platine und für die Bestellung
  const [boards, setBoards] = useState(5)
  const [stock, setStock] = useState<Sortiment | null>(() => sortiment.last() ?? null)
  const [stockState, setStockState] = useState<'lädt' | 'da' | 'fehlt'>(() => sortiment.last() ? 'da' : 'lädt')
  // Online-Antworten (JLCPCB gebündelt, dann LCSC) liegen in `answers`; rev zählt Änderungen für die Neuberechnung
  const [rev, setRev] = useState(0)
  const [priceBusy, setPriceBusy] = useState(''), shown = useRef(true)
  useEffect(() => { shown.current = true; return () => { shown.current = false } }, [])
  useEffect(() => {
    let on = true
    const load = (again = false) => void sortiment.load(again).then(s => { if (on) { setStock(s); setStockState('da') } })
      .catch(() => { if (on) setStockState(sortiment.last() ? 'da' : 'fehlt') /* ohne Sortiment: eingebaute Tabelle und online */ })
    load()
    // „Jetzt aktualisieren" im Reiter LCSC kann laufen, während die Stückliste offen ist (Bibliothek als Überlagerung)
    const off = onSortiment(window, () => load(true))
    return () => { on = false; off() }
  }, [])
  // JLC-Sortiment vor Tabelle vor JLCPCB online vor LCSC online; was im geladenen Sortiment fehlt, ist Extended.
  // Ohne Sortiment gilt die Klasse aus dem Import ('JLCPCB Part Class').
  const price = useMemo(() => {
    const partClass = importClasses(lines)
    return priceBom(lines, boards, code => bomPriceSource(code, { sortiment: stock, jlc: answers.jlc, online: answers.online, notAtLcsc: answers.notAtLcsc, partClass }))
  }, [lines, boards, stock, rev]) // eslint-disable-line react-hooks/exhaustive-deps
  // Hinweise aus den berechneten Positionen: ohne Preisangabe, bei LCSC unbekannt – je Nummer genau einer
  const { lcscEmpty, lcscUnknown } = priceGaps(price, answers.noData)
  const failedN = price.lines.filter(l => l.lcsc && l.unit === undefined && answers.failed.has(l.lcsc)).length
  const fetchOnline = useCallback((retry: boolean) => {
    const codes = codesToAsk(price, answers, retry)
    if (!codes.length) return
    // Gescheitert heißt: keine verwertbare Antwort (Netz, Server) – die Nummer bleibt offen; erneut nur auf Klick
    asking = asking.then(() => fetchOnlinePrices(codes, answers, priceIo, t => { if (shown.current) setPriceBusy(t) })).catch(() => undefined)
      .then(() => { if (!shown.current) return; setPriceBusy(''); setRev(r => r + 1) })
  }, [price])
  // Automatisch: sobald das Sortiment geladen (oder nicht verfügbar) ist, die übrigen Nummern ohne Preis gebündelt abfragen
  const askKey = stockState === 'lädt' ? '' : codesToAsk(price, answers).join(',')
  useEffect(() => { if (askKey) fetchOnline(false) }, [askKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const usd = (v: number | undefined, d = 2) => v === undefined ? '–' : fmt(v, d) + ' $'
  const unitFmt = (v: number) => usd(v, v < 0.1 ? 4 : v < 1 ? 3 : 2)
  // JLC-Optimierer (einzige Quelle für Teilevorschläge): gleichwertiger Ersatz für Extended, Nummern für SMD ohne Nummer,
  // günstigere gleichwertige Teile (braucht das Sortiment mit Beschreibungen)
  const opt = useMemo(() => stock?.parts?.length ? optimizeJlc({ board, price, stock: stock.parts, info: c => answers.info.get(c) }) : null,
    [board, price, stock, rev]) // eslint-disable-line react-hooks/exhaustive-deps
  const [swapDone, setSwapDone] = useState('')
  const swap = (items: { refs: string[]; candidate: OptCandidate }[], force = false) => {
    if (!onChange || !items.length) return
    // „ohne Nummer" ist nie belegt gleichwertig (es gibt nichts zu vergleichen) – dort steht der Hinweis in der Zeile, keine Rückfrage
    if (force && items.some(i => i.candidate.status === 'prüfen' && !numbered.has(i.candidate)) && !window.confirm('Dieser Vorschlag ist nicht als gleichwertig belegt – vorher die Datenblätter vergleichen. Trotzdem tauschen?')) return
    const r = applySwaps(board, items, force)
    if (!r.applied) return
    onChange(r.board)
    setSwapDone(`${r.applied === 1 ? '1 Position' : `${r.applied} Positionen`} getauscht bzw. mit Nummer versehen (LCSC-Nummer, Teilenummer, Hersteller, Klasse) – rückgängig mit Strg+Z.`)
  }
  const numbered = new Set(opt?.lines.filter(l => l.reason === 'none').flatMap(l => l.candidates) ?? [])
  const optRows = opt?.lines.filter(l => l.candidates.length) ?? []
  const optNone = opt?.lines.filter(l => !l.candidates.length) ?? []
  const optExt = opt?.lines.filter(l => l.reason === 'extended').length ?? 0
  const optCheaper = opt?.lines.filter(l => l.reason === 'cheaper').length ?? 0
  const numberSwaps = (opt?.lines ?? []).flatMap(l => l.reason === 'none' && l.candidates[0] ? [{ refs: l.line.refs, candidate: l.candidates[0] }] : [])
  const noneWhy = (l: OptLine) => l.note ?? (l.rejected.length ? `${l.rejected.length} Teil${l.rejected.length === 1 ? '' : 'e'} mit gleichem Wert verworfen, z. B. ${l.rejected[0].code}: ${l.rejected[0].why}` : '')
  const eqN = opt ? equalSwaps(opt).length : 0
  return (
    <>
      {dlg && onChange && <FieldTable board={board} select={dlg.select} focus={dlg.focus} filter={dlg.filter} onClose={() => setDlg(null)}
        onApply={(b, text) => { onChange(b); setDone({ text, at: dlg.at }); setDlg(null) }} />}
      {done?.at === 'order' && <p className="hint ok">{done.text}</p>}
      <div data-help="bom-fab"><FabExport board={board} step={step} go={go} onChange={onChange} onChecks={setPacked} /></div>
      <div data-help="bom-order"><OrderLight onFacts={onFacts} board={board} go={go} onChange={onChange} simChecks={simChecks} current={current} files={files} suggestFiducials={onChange ? fid.suggest : undefined} editFields={onChange ? refs => open({ select: refs, filter: 'nolcsc', focus: 'lcsc', at: 'order' }) : undefined} /></div>
      <div data-help="bom-assembly"><AssemblyPreview board={board} onChange={onChange} fid={onChange ? fid : undefined} /></div>
      <h2>Einzeldateien</h2>
      <div className="row">
        <button onClick={() => { setKicadMsg(null); void saveFile(`${board.name}_BOM_JLC.csv`, jlcBomCsv(board)).catch(notSaved) }}>BOM (CSV)</button>
        <button onClick={() => saveFile(`${board.name}_CPL_JLC.csv`, jlcCplCsv(board))
          .then(() => setCplNote(cplCheckText(board))).catch(notSaved)}>Bestückung / CPL (CSV)</button>
        <button data-help="kicad-export" onClick={() => void toKicad()} title={[...kicad.approximated.map(s => 'angenähert: ' + s), ...kicad.missing.map(s => 'fehlt: ' + s)].join('\n') || 'Alles wird übernommen.'}>Für KiCad speichern (Platine und Regeln)</button>
      </div>
      {cplNote && <div className="advice" style={{ whiteSpace: 'pre-wrap' }}><b>Drehung in der Bestellvorschau prüfen</b>{cplNote}</div>}
      <p className="hint">Für KiCad entstehen zwei Dateien mit gleichem Namen: die Platine (.kicad_pcb) und die Projektdatei (.kicad_pro) mit Entwurfsregeln und Netzklassen.</p>
      {(kicad.approximated.length > 0 || kicad.missing.length > 0) && <details className="kicadrep"><summary>{[kicad.approximated.length ? `${kicad.approximated.length} angenähert` : '', kicad.missing.length ? `${kicad.missing.length} nicht enthalten` : ''].filter(Boolean).join(', ')}</summary><ul>{kicad.approximated.map((s, i) => <li key={'a' + i}>Angenähert: {s}</li>)}{kicad.missing.map((s, i) => <li key={'m' + i}>Nicht enthalten: {s}</li>)}</ul></details>}
      {kicadMsg && <p className={kicadMsg.ok ? 'hint ok' : 'hint warn'} role="status">{kicadMsg.text}</p>}
      {missing > 0 && <p className="hint">{missing} Position(en) haben noch keine LCSC-Teilenummer.</p>}
      <h2>Stückliste <small>{count} Bauteile · {lines.length} Positionen{onChange && <> · <button className="link" data-help="sch-fields" onClick={() => open({ at: 'bom' })} title="Werte, Footprints, LCSC-Nummern und ‚nicht bestücken' in der Bauteiltabelle bearbeiten">Bearbeiten …</button></>}</small></h2>
      {done?.at === 'bom' && <p className="hint ok">{done.text}</p>}
      <div className="bomsum" data-help="bom-prices">
        <div><span>Bauteile je Platine</span><b>{usd(price.perBoard)}</b></div>
        <div><span>Bestellung</span><b>{usd(price.order)}</b><small>{price.boards} Platinen · Staffelpreise</small></div>
        {price.extended > 0 && <div><span>Rüstgebühr</span><b>{usd(price.extendedFee)}</b><small>{price.extended} Extended-Teil{price.extended === 1 ? '' : 'e'}, einmalig</small></div>}
        <div><span>Summe Bauteile</span><b className="big">{usd(price.order + price.extendedFee)}</b><small>ohne Leiterplatte und Bestückung</small></div>
        <label className="field inline"><span>Preise für</span><select value={boards} onChange={e => setBoards(+e.target.value)}>{[1, 2, 5, 10, 20, 30, 50, 100, 250, 500, 1000].map(n => <option key={n} value={n}>{n} Platine{n === 1 ? '' : 'n'}</option>)}</select></label>
      </div>
      {(price.unpriced > 0 || price.noCode > 0 || price.short > 0 || price.unknownClass > 0 || priceBusy) && <p className="hint">
        {price.unpriced > 0 && <>{price.unpriced} Position{price.unpriced === 1 ? '' : 'en'} ohne Preis (Grund je Position in der Tabelle){failedN > 0 && <> – <button className="link" disabled={priceBusy.startsWith('Frage')} onClick={() => fetchOnline(true)}>erneut online abfragen</button></>}. </>}
        {lcscEmpty.length > 0 && <>{lcscEmpty.length} Teil{lcscEmpty.length === 1 ? '' : 'e'} ohne Preisangabe bei LCSC ({lcscEmpty.slice(0, 6).join(', ')}{lcscEmpty.length > 6 ? ' …' : ''}). </>}
        {lcscUnknown.length > 0 && <span className="warn">{lcscUnknown.length} Nummer{lcscUnknown.length === 1 ? '' : 'n'} bei LCSC unbekannt ({lcscUnknown.slice(0, 6).join(', ')}{lcscUnknown.length > 6 ? ' …' : ''}) – Tippfehler oder abgekündigt? So bestückt JLCPCB {lcscUnknown.length === 1 ? 'das Teil' : 'diese Teile'} nicht; ohne Preis und Rüstgebühr in der Summe.{onChange && <> <button className="link" data-help="sch-fields" onClick={() => open({ select: price.lines.filter(l => lcscUnknown.includes(l.lcsc)).flatMap(l => l.refs), focus: 'lcsc', at: 'bom' })}>Nummer korrigieren …</button></>} </span>}
        {price.noCode > 0 && <>{price.noCode} ohne LCSC-Nummer (nicht in der Summe). </>}
        {price.unknownClass > 0 && <>{price.unknownClass} Teil{price.unknownClass === 1 ? '' : 'e'} mit unbekannter JLC-Klasse ({stockState === 'lädt' ? 'JLC-Sortiment wird geladen' : 'JLC-Sortiment nicht verfügbar'}) – als Extended kämen je {usd(JLC_PRICES.extendedFee)} Rüstgebühr dazu, nicht in der Summe. </>}
        {price.short > 0 && <span className="warn">{price.short} Teil{price.short === 1 ? '' : 'e'} mit zu wenig Lagerbestand für {price.boards} Platinen. </span>}
        {priceBusy}
      </p>}
      <table className="tbl bom">
        <thead><tr><th>Anz.</th><th>Bauteil</th><th className="pr">Stückpreis</th><th className="pr">je Platine</th><th className="pr">Bestellung</th></tr></thead>
        <tbody>{price.lines.map((l, i) => (
          <tr key={i}><td>{l.perBoard}</td>
            <td><b>{l.value || '–'}</b> <span className="refs">{l.refs.join(', ')}</span><div className="sub">{l.footprint}</div>
              <div className="lc">{l.lcsc ? <span className="code">{l.lcsc}</span> : <span className="chip warn">LCSC fehlt</span>}{l.jlc && <span className={'jlc ' + l.jlc} title={JLC_TITLE[l.jlc]}>{JLC_LABEL[l.jlc]}</span>}{l.notAtLcsc && <span className="chip warn" title={NOT_AT_LCSC}>unbekannt bei LCSC</span>}</div></td>
            <td className="pr" title={l.from ? `${FROM_LABEL[l.from]}${l.asOf ? ` (Stand ${l.asOf})` : ''}${l.stock !== undefined ? ` · Lager ${l.stock}` : ''}` : ''}>{l.unit !== undefined ? <>{unitFmt(l.unit)}<div className="sub">ab {l.tier} St.</div></> : l.lcsc ? <span className="sub" title={gapReason(l, answers, priceBusy.startsWith('Frage'))}>kein Preis<br />{gapReason(l, answers, priceBusy.startsWith('Frage'))}</span> : '–'}</td>
            <td className="pr">{l.lineBoard !== undefined ? <><b>{usd(l.lineBoard)}</b>{l.perBoard > 1 && <div className="sub">{l.perBoard} × {unitFmt(l.unit!)}</div>}</> : '–'}</td>
            <td className="pr">{l.lineOrder !== undefined ? <>{usd(l.lineOrder)}<div className={'sub' + (l.short ? ' warn' : '')} title={l.codeOrder > l.order ? `Dieselbe LCSC-Nummer steht auf mehreren Positionen – Staffel und Lagerbestand gelten für ${l.codeOrder} Stück` : undefined}>{l.order} St.{l.codeOrder > l.order ? ` · Teil gesamt ${l.codeOrder}` : ''}{l.short ? ` · Lager ${l.stock}` : ''}</div></> : '–'}</td></tr>
        ))}</tbody>
        <tfoot><tr><td>{count}</td><td colSpan={2}><b>Summe</b><div className="sub">{price.priced} von {lines.length} Positionen mit Preis</div></td><td className="pr"><b>{usd(price.perBoard)}</b></td><td className="pr"><b>{usd(price.order)}</b><div className="sub">{price.boards} Platinen</div></td></tr></tfoot>
      </table>
      {(price.extended > 0 || (opt && opt.lines.length > 0)) && <div data-help="bom-prices">
        <h2>Rüstgebühr sparen und günstigere Teile <small>{opt ? [optExt ? `${optExt} Extended-Position${optExt === 1 ? '' : 'en'}` : '', optCheaper ? `${optCheaper} günstiger` : '', optExt + optCheaper ? `${opt.withEqual} gleichwertig · ${opt.withCheck} prüfen` : '', opt.withNumber ? `${opt.withNumber} ohne Nummer mit Vorschlag` : ''].filter(Boolean).join(' · ') : ''}</small></h2>
        {!opt ? <p className="hint">{stockState === 'lädt' ? 'JLC-Sortiment wird geladen …' : 'Für Vorschläge fehlt das JLC-Sortiment der Bibliothek (Reiter LCSC → „Jetzt aktualisieren").'}</p> : <>
          <p className="hint">Für Extended-Teile ({usd(JLC_PRICES.extendedFee)} Rüstgebühr je Teil und Bestellung) sucht BoardLab Ersatz im Basic- und Preferred-Sortiment von JLCPCB, bei Basic-/Preferred-Teilen ein deutlich günstigeres gleichwertiges (ab {usd(CHEAPER_MIN.usd)} und {fmt(CHEAPER_MIN.share * 100, 0)} % der Position, nie in eine schlechtere Klasse), bei SMD-Widerständen und -Kondensatoren ohne LCSC-Nummer ein passendes Teil. <b>gleichwertig</b> nur, wenn jedes Kriterium aus den Daten belegt ist; fehlt eine Angabe oder weicht der Hersteller ab, steht <b>prüfen</b> – dann erst das Datenblatt vergleichen.{opt.withEqual > 0 ? <> Alle gleichwertigen getauscht: <b>{usd(opt.saving)}</b> gespart bei {opt.boards} Platine{opt.boards === 1 ? '' : 'n'}{opt.feeSaved > 0 ? <> (davon {usd(opt.feeSaved)} Rüstgebühr)</> : null}.</> : optExt + optCheaper > 0 ? ' Kein gleichwertiger Ersatz gefunden.' : ''}</p>
          {swapDone && <p className="hint ok">{swapDone}</p>}
          {optRows.length > 0 && <table className="tbl bom opt">
            <thead><tr><th>bisher → neu</th><th className="pr">Ersparnis</th></tr></thead>
            <tbody>{optRows.flatMap(l => l.candidates.map((c, j) => (
              <tr key={l.line.lcsc + l.line.refs[0] + c.part.code} className={j ? 'alt' : ''}>
                <td>{l.reason === 'none' ? <span className="chip warn" title="Die Position hat keine LCSC-Nummer: Wert und Baugröße stimmen, alles Weitere (Toleranz, Belastbarkeit …) selbst prüfen">ohne Nummer</span> : <span className={`chip ${c.status === 'gleichwertig' ? 'ok' : 'warn'}`} title={c.status === 'gleichwertig' ? 'Alle Kriterien aus den Daten belegt' : 'Mindestens eine Angabe fehlt oder weicht ab – Datenblatt vergleichen'}>{c.status}</span>}{l.reason === 'cheaper' && <> <span className="chip info" title="Gleiche Klasse oder besser, gleichwertig belegt, deutlich günstiger – keine Rüstgebühr betroffen">günstiger</span></>} {j === 0 ? <><b>{l.line.value || '–'}</b> <span className="refs">{l.line.refs.join(', ')}</span></> : <span className="refs">weiterer Vorschlag</span>}
                  <div className="lc">{l.old.code ? <span className="code">{l.old.code}</span> : <span className="chip warn">LCSC fehlt</span>}{l.old.mpn && <span className="sub">{l.old.mpn}</span>}{l.line.jlc && <span className={'jlc ' + l.line.jlc} title={JLC_TITLE[l.line.jlc]}>{JLC_LABEL[l.line.jlc]}</span>} → <span className="code">{c.part.code}</span><span className="sub">{c.part.mpn}{c.part.manufacturer ? ` (${c.part.manufacturer})` : ''}</span><span className={'jlc ' + c.jlc} title={JLC_TITLE[c.jlc]}>{JLC_LABEL[c.jlc]}</span></div>
                  <div className="sub">{c.checks.map((k, i) => <span key={i} className={k.ok === false ? 'warn' : ''}>{i ? ' · ' : ''}{k.ok === true ? '✓' : k.ok === null ? '?' : '✗'} {k.what}: {k.text}</span>)}</div>{j === 0 && l.pickNote && <div className="sub warn">Nicht im Sammeltausch: {l.pickNote}</div>}</td>
                <td className="pr">{l.reason === 'none' ? <><b>{c.unit !== undefined ? unitFmt(c.unit) : '–'}</b><div className="sub">{c.unit !== undefined ? `/St. bei ${l.line.order} St.` : 'ohne Preis'}</div></> : <><b>{swapSaving(c, usd, l.line.unit !== undefined).head}</b><div className="sub">{l.reason === 'cheaper' || c.partsDelta === undefined ? '' : c.feeSaved ? `${usd(c.feeSaved)} Gebühr` : 'Gebühr bleibt (Nummer auch in anderer Position)'}{c.unitDiff !== undefined ? <>{l.reason === 'cheaper' ? '' : <br />}{c.unitDiff >= 0 ? '−' : '+'}{unitFmt(Math.abs(c.unitDiff))}/St. · {l.line.order} St.</> : swapSaving(c, usd, l.line.unit !== undefined).open}</div></>}{onChange && <div className="swap"><button className={c.status === 'gleichwertig' || l.reason === 'none' ? '' : 'link'} title={l.reason === 'none' ? 'LCSC-Nummer, Teilenummer, Hersteller und Klasse eintragen (Strg+Z macht es rückgängig) – Toleranz und Belastbarkeit vorher selbst prüfen' : c.status === 'gleichwertig' ? 'LCSC-Nummer, Teilenummer, Hersteller und Klasse übernehmen (Strg+Z macht es rückgängig)' : 'Nicht als gleichwertig belegt – erst Datenblatt vergleichen; fragt vor dem Tausch nach'} onClick={() => swap([{ refs: l.line.refs, candidate: c }], true)}>{l.reason === 'none' ? 'Nummer eintragen' : 'Tauschen'}</button></div>}</td>
              </tr>)))}</tbody>
          </table>}
          {onChange && (eqN > 0 || numberSwaps.length > 0) && <div className="row">
            {eqN > 0 && <button className="primary" onClick={() => swap(equalSwaps(opt!))}>Alle {eqN} gleichwertigen tauschen</button>}
            {numberSwaps.length > 0 && <button title="Trägt für jede Position ohne LCSC-Nummer den ersten Vorschlag ein; Toleranz und Belastbarkeit bleiben zu prüfen" onClick={() => swap(numberSwaps, true)}>Alle {numberSwaps.length} fehlenden Nummern eintragen</button>}
          </div>}
          {optNone.length > 0 && <details className="optnone"><summary>Ohne Vorschlag: {optNone.length} Position{optNone.length === 1 ? '' : 'en'}</summary>
            <table className="tbl bom"><tbody>{optNone.map(l => <tr key={l.line.lcsc + l.line.refs[0]}><td><b>{l.line.value || '–'}</b> <span className="refs">{l.line.refs.join(', ')}</span><div className="sub">{l.old.code || 'ohne LCSC-Nummer'}{l.old.mpn ? ` · ${l.old.mpn}` : ''} – {noneWhy(l)}</div></td></tr>)}</tbody></table>
          </details>}
          <p className="hint">Dieselben Kriterien gelten für alle drei Fälle (Extended ersetzen, Nummer vorschlagen, günstiger tauschen). Verglichen: Widerstände (Wert, Baugröße, Toleranz ≤, Leistung ≥), Keramik- und Tantalkondensatoren (Wert, Baugröße, Nennspannung ≥, Dielektrikum C0G ≥ X7R ≥ X5R, nie Y5V; Tantal zusätzlich ESR), Spulen und Ferrite (Wert, Baugröße, Strom ≥, Gleichstromwiderstand ≤). Halbleiter, ICs und alles Übrige nur mit derselben Teilenummer im selben Gehäuse – gleichwertig nur beim selben Hersteller. Die Kenndaten stammen aus den Beschreibungen bei JLCPCB; Teiledaten des bisherigen Teils kommen mit der Online-Abfrage der Preise.</p>
        </>}
      </div>}
      <FabComparePanel board={board} extended={price.extended} onChange={onChange} />
      {dnp > 0 && <p className="hint">{dnp === 1 ? "1 Bauteil ist als ‚nicht bestücken' markiert und fehlt" : `${dnp} Bauteile sind als ‚nicht bestücken' markiert und fehlen`} in BOM und Bestückungsliste.</p>}
      {board.case && <div data-help="case">
        <h2>Gehäuse-Teile <small>Mechanik, nicht für die Bestückung{caseBom && <> · <button className="link" onClick={() => void saveFile(`${board.name}_Gehaeuse_Stueckliste.csv`, caseBomCsv(caseBom)).catch(notSaved)}>CSV</button></>}</small></h2>
        {caseBom ? <table className="tbl"><tbody>{caseBom.map((l, i) => <tr key={i}><td>{l.qty}</td><td><b>{l.name}</b><div className="sub">{l.spec}</div></td><td>{l.kind === 'kauf' ? 'Kaufteil' : 'Druckteil'}</td></tr>)}</tbody></table>
          : <p className="hint">Schrauben, Gewindeeinsätze und Füße erscheinen hier, sobald das Gehäuse im Schritt „Gehäuse" berechnet wurde.{go && <> <button className="link" onClick={() => (go as (t: string) => void)('case')}>Zum Gehäuse</button></>}</p>}
      </div>}
    </>
  )
}
