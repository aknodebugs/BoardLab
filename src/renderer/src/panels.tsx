import { AssemblyPreview, OrderLight } from './orderPanel'
import type { OrderExtra } from '@core/export/order'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PartLoad } from '@core/current/flow'
import type { Board, Footprint, Model3D } from '@core/model'
import { libModelKey, type LibraryModel, type ModelTransform } from './modelLibrary'
import type { PkgInfo } from '@core/packages'
import { HEATSINKS, partRails, railVoltage, type PartLibrary, type PartOverride, type ResolvedPart } from '@core/parts/resolve'
import { partChecks } from '@core/parts/partChecks'
import { K_FR4_Z, type ThermalResult, type ThermalSettings } from '@core/thermal/solver'
import { ampsFromWatts, effectivePowers, wattsFromAmps, type AutoPower } from '@core/thermal/autoPower'
import { runChecks, netStats, type Finding } from '@core/checks'
import { runDrc, drcWaivable } from '@core/drc'
import { designReviewSplit, reviewWaivable, REVIEW_RULES, REVIEW_RULE_DATASHEET } from '@core/review/review'
import { splitWaived, type Waivable } from '@core/review/waivers'
import { waiverEntries } from '@core/review/waiverReport'
import { findingWaivable, WaiveButton, WaivedList, WaiverManager } from './waiverUi'
import { ReviewBrief } from './aiReview'
import { bomLines, jlcBomCsv, jlcCplCsv } from '@core/export/jlc'
import { bomPriceSource, codesToAsk, emptyAnswers, fetchOnlinePrices, gapReason, importClasses, onSortiment, priceBom, priceGaps, sortimentLoader, type OnlineAnswers, type Sortiment } from '@core/export/bomPrice'
import { JLC_PRICES } from '@core/export/price'
import { applySwaps, CHEAPER_MIN, equalSwaps, optimizeJlc, type OptCandidate, type OptLine } from '@core/export/jlcOptimize'
import { api, lcscPart } from './partSource'
import { matchEasyedaModel } from '@core/library/online'
import { exportKicadPcb, exportKicadReport } from '@core/kicad/exportPcb'
import { MASKS, type BoardStyle, type MaskColor } from './three/paint'
import { saveFile } from './platform'
import { caseBomCsv, type CaseBomLine } from '@core/case/bom'
import { FabExport } from './fabPanel'
import { FabComparePanel } from './fabComparePanel'
import { fmt, refSort } from './util'
import { useFiducialProposal } from './fiducialProposal'
import { refillZones } from '@core/edit/pour'
import { FieldTable, type FieldFilter } from './fieldTable'
import type { FieldKey } from '@core/schematic/fields'

type Pkgs = Map<string, PkgInfo>
const COLORS = ['#4cc2ff', '#ff7a59', '#7ee081', '#ffd166', '#c792ea', '#f78fb3']

// ---------------------------------------------------------------- Ansicht
export function ViewPanel({ board, pkgs, style, setStyle, selected, setSelected, resolved, lib, setLib, modelStatus, realModels, setRealModels, modelLib, assignModel, placements, exportStep, onChange }: {
  onChange: (b: Board) => void
  modelStatus: string; realModels: boolean; setRealModels: (b: boolean) => void
  modelLib: Record<string, LibraryModel>; assignModel: (footprint: string, file: File | null, tf?: ModelTransform) => void; placements: Model3D[]
  exportStep: (withModels: boolean) => Promise<string>
  board: Board; pkgs: Pkgs; style: BoardStyle; setStyle: (s: BoardStyle) => void; selected: string | null; setSelected: (r: string | null) => void
  resolved: Map<string, ResolvedPart>; lib: PartLibrary; setLib: (l: PartLibrary) => void
}) {
  const [q, setQ] = useState('')
  const [stepMsg, setStepMsg] = useState('')
  const [stepBusy, setStepBusy] = useState(false)
  useEffect(() => setStepMsg(''), [board])
  // Echte Modelle von EasyEDA über die LCSC-Nummer für Bauteile ohne Modell (z. B. aus EasyEDA Pro eingelesen)
  const eeCand = useMemo(() => board.footprints.filter(f => f.ref && !f.dnp && !f.models.length && /^C\d{1,12}$/.test(f.props.LCSC ?? '')), [board])
  const [eeMsg, setEeMsg] = useState('')
  const [eeBusy, setEeBusy] = useState(false)
  const loadEasyedaModels = async () => {
    setEeBusy(true)
    const codes = [...new Set(eeCand.map(f => f.props.LCSC))], std = new Map<string, Footprint | null>()
    let done = 0
    const next = async () => {
      for (let c = codes.shift(); c; c = codes.shift()) {
        try { std.set(c, (await lcscPart(c)).ee.lf?.footprint ?? null) } catch { std.set(c, null) }
        setEeMsg(`Suche 3D-Modelle bei EasyEDA … ${++done} von ${std.size + codes.length}`)
      }
    }
    await Promise.all([next(), next(), next(), next()])
    const miss: string[] = []
    let hit = 0
    const footprints = board.footprints.map(f => {
      if (!eeCand.includes(f)) return f
      const s = std.get(f.props.LCSC), m = s ? matchEasyedaModel(f, s) : null
      if (m) { hit++; return { ...f, models: [m] } }
      miss.push(f.ref); return f
    })
    if (hit) onChange({ ...board, footprints })
    setEeMsg(`${hit} Bauteile haben jetzt ihr echtes 3D-Modell.` + (miss.length ? ` Ohne passendes Modell (Pads weichen ab oder EasyEDA führt keins): ${miss.sort(refSort).join(', ')}.` : ''))
    setEeBusy(false)
  }
  const parts = useMemo(() => board.footprints.filter(f => f.ref).sort((a, b) => refSort(a.ref, b.ref)), [board])
  const shown = parts.filter(f => !q || (f.ref + ' ' + f.value + ' ' + f.lib).toLowerCase().includes(q.toLowerCase()))
  const sel = parts.find(f => f.ref === selected)
  const pk = sel && pkgs.get(sel.ref)
  return (
    <>
      <h2>Darstellung</h2>
      <div className="field"><span>Lötstopplack</span>
        <div className="swatches">{(Object.keys(MASKS) as MaskColor[]).map(k =>
          <button key={k} title={MASKS[k].label} className={style.mask === k ? 'sw on' : 'sw'} style={{ background: MASKS[k].cu }} onClick={() => setStyle({ ...style, mask: k })} />)}</div>
      </div>
      <div className="field"><span>Oberfläche</span>
        <div className="seg">
          <button className={style.finish === 'enig' ? 'on' : ''} onClick={() => setStyle({ ...style, finish: 'enig' })}>ENIG (Gold)</button>
          <button className={style.finish === 'hasl' ? 'on' : ''} onClick={() => setStyle({ ...style, finish: 'hasl' })}>HASL (Zinn)</button>
        </div>
      </div>

      <label className="check line"><input type="checkbox" checked={realModels} onChange={e => setRealModels(e.target.checked)} />Echte 3D-Modelle verwenden</label>
      <p className="hint">{modelStatus || (board.models3d?.length ? '' : 'Diese Datei enthält keine eingebetteten 3D-Modelle – die Bauteile werden aus Gehäusetyp und Pads erzeugt.')}</p>
      {realModels && eeCand.length > 0 && <div className="row">
        <button disabled={eeBusy} onClick={() => void loadEasyedaModels()} title="Lädt die 3D-Modelle zu den LCSC-Nummern von EasyEDA (Internet nötig) und speichert die Zuordnung im Projekt; geladene Modelle liegen danach in der Bibliothek.">Echte Modelle von EasyEDA laden ({eeCand.length} Bauteile mit LCSC-Nummer)</button>
      </div>}
      {eeMsg && <p className="hint">{eeMsg}</p>}

      <h2>Für die Gehäusekonstruktion</h2>
      <div className="row" data-help="step-export">
        <button className="primary" disabled={stepBusy} onClick={async () => { setStepBusy(true); setStepMsg(''); try { setStepMsg(await exportStep(true)) } catch (e) { setStepMsg('STEP-Export fehlgeschlagen: ' + (e as Error).message) } finally { setStepBusy(false) } }}>{stepBusy ? 'Erzeuge STEP …' : 'Als STEP speichern (Fusion 360)'}</button>
      </div>
      <p className="hint">{stepMsg || 'Platine als exakter Körper mit allen Bohrungen und Ausschnitten, jedes Bauteil als eigene Komponente – mit dem echten 3D-Modell, sobald eines geladen ist, sonst als Quader in Gehäusegröße. In Fusion: Datei → Hochladen bzw. Einfügen → In aktuelles Design einfügen. Oberseite der Platine liegt bei z = 0.'}</p>

      <h2>Platine</h2>
      <dl className="kv">
        <dt>Größe</dt><dd>{fmt(board.bbox.maxX - board.bbox.minX, 2)} × {fmt(board.bbox.maxY - board.bbox.minY, 2)} mm</dd>
        <dt>Dicke</dt><dd>{fmt(board.thickness, 2)} mm</dd>
        <dt>Kupferlagen</dt><dd>{board.copperLayers.length} ({board.copperLayers.map(l => `${Math.round((board.copperThickness[l] ?? 0.035) * 1000)} µm`).join(' / ')})</dd>
        <dt>Leiterbahnen</dt><dd>{board.tracks.length} Segmente · {board.vias.length} Vias</dd>
        <dt>Netze</dt><dd>{board.nets.length - 1}</dd>
      </dl>

      {sel && pk && (
        <>
          <h2>Auswahl</h2>
          <div className="selcard">
            <div className="big">{sel.ref}<small>{sel.value}</small></div>
            <dl className="kv">
              <dt>Typ</dt><dd>{pk.label}</dd>
              <dt>Footprint</dt><dd className="wrap">{sel.lib.split(':').pop()}</dd>
              <dt>Körper</dt><dd>{fmt(pk.l)} × {fmt(pk.w)} × {fmt(pk.h)} mm</dd>
              <dt>Lage</dt><dd>{sel.side === 'top' ? 'Oberseite' : 'Unterseite'}, {sel.rot}°</dd>
              <dt>Anschlüsse</dt><dd className="wrap">{sel.pads.filter(p => p.num).slice(0, 14).map(p => `${p.num}:${board.nets[p.net] || '–'}`).join('  ')}{sel.pads.length > 14 ? ' …' : ''}</dd>
            </dl>
          </div>
          {(() => {
            const own = modelLib[libModelKey(sel.lib)], emb = placements.find(p => p.ref === sel.ref && !p.key.startsWith('lib:'))
            const tf = own?.tf
            const T = (label: string, k: keyof ModelTransform, unit: string, step: number) => (
              <label className="field" key={k}><span>{label}</span><div className="num"><input type="number" step={step} value={tf![k]} onChange={e => assignModel(sel.lib, null, { ...tf!, [k]: +e.target.value })} /><em>{unit}</em></div></label>)
            return (
              <div className="selcard part">
                <div className="big">3D-Modell<small>{own ? own.file : emb ? emb.name : 'aus Gehäusetyp erzeugt'}</small><span className={`chip ${own ? 'ok' : emb ? 'info' : 'warn'}`}>{own ? 'eigene Bibliothek' : emb ? 'aus der Datei' : 'generiert'}</span></div>
                <div className="row">
                  <label className="filebtn">STEP-Datei zuweisen …<input type="file" accept=".step,.stp,.STEP,.STP" onChange={e => { const f = e.target.files?.[0]; if (f) assignModel(sel.lib, f); e.target.value = '' }} /></label>
                  {own && <button onClick={() => assignModel(sel.lib, null)}>Entfernen</button>}
                </div>
                {own && <>
                  <h3>Lage des Modells</h3>
                  <div className="two">{T('Drehung X', 'rx', '°', 90)}{T('Versatz X', 'dx', 'mm', 0.1)}{T('Drehung Y', 'ry', '°', 90)}{T('Versatz Y', 'dy', 'mm', 0.1)}{T('Drehung Z', 'rz', '°', 90)}{T('Höhe', 'dz', 'mm', 0.1)}</div>
                </>}
                <p className="hint">Das Modell gilt für alle Bauteile mit dem Footprint „{sel.lib.split(':').pop()}" – auch auf anderen Platinen – und bleibt gespeichert. Der Nullpunkt des Modells liegt auf dem Nullpunkt des Footprints, z zeigt nach oben.</p>
              </div>
            )
          })()}
          {resolved.get(sel.ref) && pk.kind !== 'none' && <PartCard board={board} f={sel} r={resolved.get(sel.ref)!} lib={lib} setLib={setLib} />}
        </>
      )}

      <h2>Bauteile <small>{parts.length}</small></h2>
      <input className="search" placeholder="Suchen (Bezeichner, Wert, Footprint)…" value={q} onChange={e => setQ(e.target.value)} />
      <div className="list">
        {shown.slice(0, 400).map(f => (
          <button key={f.ref + f.at.x + f.at.y} className={f.ref === selected ? 'item on' : 'item'} onClick={() => setSelected(f.ref)}>
            <b>{f.ref}</b><span>{f.value}</span><i>{pkgs.get(f.ref)?.label}</i>
          </button>
        ))}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- Thermik
function NumField({ label, value, unit, onChange, step = 1, min }: { label: string; value: number; unit?: string; onChange: (v: number) => void; step?: number; min?: number }) {
  return <label className="field"><span>{label}</span><div className="num"><input type="number" value={value} step={step} min={min} onChange={e => onChange(+e.target.value)} />{unit && <em>{unit}</em>}</div></label>
}

type CalcMode = 'i2r' | 'ldo' | 'sw' | 'vf'
interface CalcInit { mode: CalcMode; a: number; b: number; c: number; hint?: string }
function PowerCalc({ onApply, init }: { onApply: (w: number) => void; init?: CalcInit }) {
  const [mode, setMode] = useState<CalcMode>(init?.mode ?? 'i2r')
  const [a, setA] = useState(init?.a ?? 5), [b, setB] = useState(init?.b ?? 10), [c, setC] = useState(init?.c ?? 3.3)
  // Schaltregler/Netzteil: Verlust = Ausgangsleistung · (1/η − 1)
  const p = mode === 'i2r' ? a * a * b / 1000 : mode === 'ldo' ? Math.max(0, b - c) * a : mode === 'vf' ? a * b : a * b * (100 / Math.max(1, c) - 1)
  return (
    <div className="calc">
      <div className="seg small">
        <button className={mode === 'i2r' ? 'on' : ''} onClick={() => { setMode('i2r'); setA(5); setB(10) }}>I²·R</button>
        <button className={mode === 'vf' ? 'on' : ''} onClick={() => { setMode('vf'); setA(1); setB(0.6) }}>Diode</button>
        <button className={mode === 'ldo' ? 'on' : ''} onClick={() => { setMode('ldo'); setA(0.1); setB(12); setC(3.3) }}>Linearregler</button>
        <button className={mode === 'sw' ? 'on' : ''} onClick={() => { setMode('sw'); setA(1); setB(5); setC(90) }}>Schaltregler</button>
      </div>
      <div className="calcrow">
        {mode === 'i2r' && <><NumField label="Strom" value={a} unit="A" step={0.1} onChange={setA} /><NumField label="Widerstand" value={b} unit="mΩ" step={1} onChange={setB} /></>}
        {mode === 'vf' && <><NumField label="Strom (Mittelwert)" value={a} unit="A" step={0.1} onChange={setA} /><NumField label="Flussspannung" value={b} unit="V" step={0.05} onChange={setB} /></>}
        {mode === 'ldo' && <><NumField label="Strom" value={a} unit="A" step={0.01} onChange={setA} /><NumField label="Eingang" value={b} unit="V" step={0.1} onChange={setB} /><NumField label="Ausgang" value={c} unit="V" step={0.1} onChange={setC} /></>}
        {mode === 'sw' && <><NumField label="Ausgangsstrom" value={a} unit="A" step={0.1} onChange={setA} /><NumField label="Ausgangsspannung" value={b} unit="V" step={0.1} onChange={setB} /><NumField label="Wirkungsgrad" value={c} unit="%" step={1} onChange={setC} /></>}
      </div>
      {init?.hint && mode === init.mode && <p className="hint">{init.hint}</p>}
      <button className="primary" onClick={() => onApply(Math.round(p * 1000) / 1000)}>{fmt(p, 3)} W übernehmen</button>
    </div>
  )
}

const SRC_LABEL = { eigene: 'eigene Werte', eingebaut: 'Datenbank', 'geschätzt': 'Schätzung' } as const
const SRC_CLS = { eigene: 'ok', eingebaut: 'info', 'geschätzt': 'warn' } as const

/** Datenblattwerte, Wärmepfad, Kühlkörper und Leistungsrechner für ein Bauteil. */
export function PartCard({ board, f, r, lib, setLib, sinkId, setSink, onPower }: {
  board: Board; f: Footprint; r: ResolvedPart; lib: PartLibrary; setLib: (l: PartLibrary) => void
  sinkId?: string; setSink?: (id: string | undefined) => void; onPower?: (w: number) => void
}) {
  const d = r.data
  const own = lib[r.key] ?? {}
  const upd = (patch: PartOverride) => {
    const next: PartOverride = { ...own, ...patch }
    for (const k of Object.keys(next) as (keyof PartOverride)[]) if (next[k] === undefined || next[k] === '' || (typeof next[k] === 'number' && !Number.isFinite(next[k] as number))) delete next[k]
    const l = { ...lib }
    if (Object.keys(next).length) l[r.key] = next; else delete l[r.key]
    setLib(l)
  }
  const E = (label: string, k: keyof PartOverride, value: number | undefined, unit: string) => (
    <label className="field" key={k}><span>{label}{own[k] !== undefined && <i className="dot" title="eigener Wert" />}</span>
      <div className="num"><input type="number" step="any" value={value !== undefined && Number.isFinite(value) ? Math.round(value * 100) / 100 : ''} placeholder="–" disabled={!r.key}
        onChange={e => upd({ [k]: e.target.value === '' ? undefined : +e.target.value } as PartOverride)} /><em>{unit}</em></div></label>
  )
  const rails = partRails(board, f)
  const specs: string[] = []
  if (d?.cls === 'mosfet') specs.push(`${d.channel}-Kanal`, `${d.vdsMax} V`, `${d.idMax} A`, `Rds(on) ${d.rdsOn} mΩ bei ${d.vgsDrive} V`)
  if (d?.cls === 'bjt') specs.push(`${d.polarity}`, `Uce ${d.vceMax} V`, `Ic ${d.icMax} A`, `Ptot ${d.ptot} W`)
  if (d?.cls === 'diode') specs.push(`Ur ${d.vrrm} V`, `If ${d.ifMax} A`, `Uf ${d.vf} V`)
  if (d?.cls === 'ldo') specs.push(`Uein max. ${d.vinMax} V`, `Iaus ${d.ioutMax} A`, `Dropout ${d.dropout} V`)
  if (d?.cls === 'switcher' || d?.cls === 'psu') specs.push(...(d.vinMax ? [`Uein max. ${d.vinMax} V`] : []), ...(d.ioutMax ? [`Iaus ${d.ioutMax} A`] : []), `Wirkungsgrad ${Math.round((d.efficiency ?? 0) * 100)} %`)
  if (d?.vccMax) specs.push(`Ucc max. ${d.vccMax} V`)
  if (r.ratedPower) specs.push(`Nennleistung ${fmt(r.ratedPower, 3)} W`)
  if (r.ratedVoltage) specs.push(`Spannungsfestigkeit ${r.ratedVoltage} V`)
  if (rails.nets.length) specs.push(`an ${rails.nets.join(', ')}`)

  const other = rails.nets.map(n => railVoltage(n)!).filter(v => v > 0 && v !== rails.max).sort((a, b) => b - a)[0]
  const init: CalcInit | undefined =
    d?.cls === 'mosfet' && d.rdsOn ? { mode: 'i2r', a: 1, b: Math.round(d.rdsOn * 1.5 * 10) / 10, c: 0, hint: `Rds(on) ${d.rdsOn} mΩ × 1,5 für die heiße Sperrschicht. Bei PWM zusätzlich Schaltverluste.` }
      : d?.cls === 'ldo' ? { mode: 'ldo', a: 0.1, b: rails.max ?? 12, c: d.vout ?? other ?? 3.3 }
        : d?.cls === 'switcher' || d?.cls === 'psu' ? { mode: 'sw', a: 1, b: other ?? rails.max ?? 5, c: Math.round((d.efficiency ?? 0.9) * 100), hint: 'Verlust = Ausgangsleistung × (1/Wirkungsgrad − 1).' }
          : d?.cls === 'diode' ? { mode: 'vf', a: 1, b: d.vf ?? 0.7, c: 0 }
            : r.cls === 'resistor' ? { mode: 'i2r', a: 0.1, b: 1000, c: 0 } : undefined
  const q = encodeURIComponent(d?.mpn && d.mpn !== f.value && !/x/.test(d.mpn) ? d.mpn : f.value)
  const sinks = r.sinkFits ? HEATSINKS.filter(h => h.fits === r.sinkFits) : []

  return (
    <div className="selcard part">
      <div className="big">{f.ref}<small>{d?.mpn && d.mpn !== f.value ? `${f.value} → ${d.mpn}` : f.value}</small><span className={`chip ${SRC_CLS[r.source]}`}>{SRC_LABEL[r.source]}</span></div>
      {d?.desc && <div className="desc">{d.desc}</div>}
      {specs.length > 0 && <div className="specs">{specs.map(s => <span key={s}>{s}</span>)}</div>}
      {d?.note && <p className="hint">{d.note}</p>}

      <h3>Wärme</h3>
      <div className="field"><span>Kühlung über</span>
        <div className="seg">
          <button className={r.path === 'board' ? 'on' : ''} onClick={() => upd({ path: 'board' })}>Platine</button>
          <button className={r.path === 'air' ? 'on' : ''} onClick={() => upd({ path: 'air' })}>Luft</button>
        </div>
      </div>
      {r.path === 'air' ? E('RθJA (Sperrschicht → Luft)', 'rthJA', r.rthJA, 'K/W') : E('Rθ Sperrschicht → Platine', 'rthJB', r.rb, 'K/W')}
      {E('RθJC (Sperrschicht → Gehäuse)', 'rthJC', r.rthJC, 'K/W')}
      {E('Tj max', 'tjMax', r.tMax, '°C')}
      {(d?.cls === 'mosfet' || own.rdsOn !== undefined) && E('Rds(on)', 'rdsOn', d?.rdsOn, 'mΩ')}
      {setSink && sinks.length > 0 && (
        <label className="field"><span>Kühlkörper</span>
          <select value={sinkId ?? ''} onChange={e => setSink(e.target.value || undefined)}>
            <option value="">ohne</option>
            {sinks.map(h => <option key={h.id} value={h.id}>{h.name.replace(/^TO-220 |^SMD-|^Klebe/, '')} · {h.rth} K/W</option>)}
          </select></label>
      )}
      <p className="hint">Gerechnet wird {r.thermalNote}.{r.source === 'eingebaut' ? ' Werte aus der eingebauten Datenbank – am Datenblatt gegenprüfen.' : r.source === 'geschätzt' ? ' Kein Datenblatteintrag gefunden: Werte hier eintragen, sie gelten dann für alle Bauteile dieses Typs.' : ''}</p>
      {Object.keys(own).length > 0 && <button className="link" onClick={() => { const l = { ...lib }; delete l[r.key]; setLib(l) }}>Eigene Werte zurücksetzen</button>}

      <h3>Datenblatt</h3>
      {own.datasheetUrl && /^https?:\/\//.test(own.datasheetUrl) && <a className="btn primary" href={own.datasheetUrl} target="_blank" rel="noreferrer">Datenblatt öffnen</a>}
      <input className="search" placeholder="Link zum Datenblatt (PDF) hier einfügen…" value={own.datasheetUrl ?? ''} disabled={!r.key} onChange={e => upd({ datasheetUrl: e.target.value.trim() || undefined })} />
      <div className="links">Suchen bei
        <a href={`https://www.lcsc.com/search?q=${q}`} target="_blank" rel="noreferrer">LCSC</a>
        <a href={`https://www.digikey.de/de/products/result?keywords=${q}`} target="_blank" rel="noreferrer">DigiKey</a>
        <a href={`https://www.mouser.de/c/?q=${q}`} target="_blank" rel="noreferrer">Mouser</a>
        <a href={`https://www.google.com/search?q=${q}+datasheet+filetype%3Apdf`} target="_blank" rel="noreferrer">Web (PDF)</a>
      </div>

      {onPower && <>
        <h3>Verlustleistung berechnen</h3>
        {d?.pTyp !== undefined && <button className="wide" onClick={() => onPower(d.pTyp!)}>Typischer Wert: {fmt(d.pTyp, 2)} W übernehmen</button>}
        <PowerCalc key={f.ref} init={init} onApply={onPower} />
      </>}
    </div>
  )
}

function Compare({ before, after }: { before: ThermalResult; after: ThermalResult }) {
  const rows = after.parts.map(a => ({ a, b: before.parts.find(p => p.ref === a.ref) })).filter(r => r.b).sort((x, y) => (y.b!.steadyJunction - y.a.steadyJunction) - (x.b!.steadyJunction - x.a.steadyJunction))
  return (
    <table className="tbl">
      <thead><tr><th>Bauteil</th><th>vorher</th><th>nachher</th><th>Änderung</th><th /></tr></thead>
      <tbody>{rows.map(({ a, b }) => { const dT = a.steadyJunction - b!.steadyJunction; const s = statusOf(a.steadyJunction, a.tMax); return (
        <tr key={a.ref}><td><b>{a.ref}</b></td><td>{fmt(b!.steadyJunction, 0)} °C</td><td>{fmt(a.steadyJunction, 0)} °C</td>
          <td className={dT < -0.5 ? 'good' : dT > 0.5 ? 'bad' : ''}>{dT > 0 ? '+' : ''}{fmt(dT, 0)} °C</td><td><span className={`chip ${s.cls}`}>{s.text}</span></td></tr>) })}
        <tr><td><b>Platine max.</b></td><td>{fmt(before.steadyMax, 0)} °C</td><td>{fmt(after.steadyMax, 0)} °C</td><td className={after.steadyMax < before.steadyMax - 0.5 ? 'good' : ''}>{fmt(after.steadyMax - before.steadyMax, 0)} °C</td><td /></tr>
      </tbody>
    </table>
  )
}

function Chart({ result }: { result: ThermalResult }) {
  const top = [...result.parts].sort((a, b) => b.steadyJunction - a.steadyJunction).slice(0, 6)
  if (!top.length) return null
  const w = 328, h = 150, l = 34, r = 6, t = 8, b = 20
  const tEnd = result.times[result.times.length - 1]
  const lo = Math.floor(result.ambientEff / 5) * 5, hi = Math.ceil(Math.max(...top.map(p => Math.max(...p.junction))) / 10) * 10 + 5
  const X = (s: number) => l + (w - l - r) * s / tEnd, Y = (v: number) => t + (h - t - b) * (1 - (v - lo) / (hi - lo))
  const ticks = Array.from({ length: 5 }, (_, i) => lo + (hi - lo) * i / 4)
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${w} ${h}`}>
        {ticks.map(v => <g key={v}><line x1={l} x2={w - r} y1={Y(v)} y2={Y(v)} className="grid" /><text x={l - 5} y={Y(v) + 3} textAnchor="end">{Math.round(v)}</text></g>)}
        {[0, 0.25, 0.5, 0.75, 1].map(f => <text key={f} x={X(tEnd * f)} y={h - 5} textAnchor="middle">{tEnd * f >= 120 ? `${Math.round(tEnd * f / 60)} min` : `${Math.round(tEnd * f)} s`}</text>)}
        {top.map((p, i) => <polyline key={p.ref} fill="none" stroke={COLORS[i]} strokeWidth="1.6" points={Array.from(p.junction, (v, k) => `${X(result.times[k]).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')} />)}
      </svg>
      <div className="chartlegend">{top.map((p, i) => <span key={p.ref}><i style={{ background: COLORS[i] }} />{p.ref}</span>)}</div>
    </div>
  )
}

const POWER_HOW = { simulation: 'Simulation', berechnet: 'berechnet', typisch: 'typisch', offen: 'offen' } as const
const POWER_CLS = { simulation: 'info', berechnet: 'info', typisch: 'info', offen: 'warn' } as const

const statusOf = (tj: number, tMax: number): { cls: string; text: string } =>
  tj > tMax ? { cls: 'error', text: 'zu heiß' } : tj > tMax - 20 ? { cls: 'warn', text: 'grenzwertig' } : tj > 70 ? { cls: 'info', text: 'warm' } : { cls: 'ok', text: 'ok' }

export function ThermalPanel({ board, pkgs, powers, setPowers, auto, settings, setSettings, result, progress, run, selected, setSelected, resolved, lib, setLib, sinks, setSinks, baseline, suggest, clearBaseline, copperHeat,
  pins, afterRun, runText, runDisabled, busy: busyIn, busyText, partLoads, measure, kz }: {
  board: Board; pkgs: Pkgs; powers: Record<string, number>; setPowers: (p: Record<string, number>) => void
  /** automatisch geschätzte Leistungen (core/thermal/autoPower); powers sind nur die eigenen Werte */
  auto: AutoPower[]
  settings: ThermalSettings; setSettings: (s: ThermalSettings) => void; result: ThermalResult | null; progress: number | null; run: () => void
  selected: string | null; setSelected: (r: string | null) => void
  resolved: Map<string, ResolvedPart>; lib: PartLibrary; setLib: (l: PartLibrary) => void
  sinks: Record<string, string>; setSinks: (s: Record<string, string>) => void
  baseline: ThermalResult | null; suggest: () => number; clearBaseline: () => void; copperHeat: number
  /** Schritt „Strom & Wärme": Anschlüsse über der Bauteilliste, Strom-Ergebnis unter dem Knopf, eigener Knopftext */
  pins?: ReactNode; afterRun?: ReactNode; runText?: string; runDisabled?: boolean
  /** Fortschritt der gemeinsamen Rechnung (sonst progress) und Text dazu */
  busy?: number | null; busyText?: string
  /** Last je Bauteil am Versorgungsnetz (core/current/flow planFlow) */
  partLoads?: Map<string, PartLoad>
  /** Messung gegen Rechnung (thermalMeasurePanel.tsx) */
  measure?: ReactNode
  /** FR4 quer der Rechnung (kalibriert oder Standard) */
  kz?: { value: number; calibrated?: number }
}) {
  const busy = busyIn === undefined ? progress : busyIn
  const [noSink, setNoSink] = useState(false)
  const selF = selected ? board.footprints.find(f => f.ref === selected) : undefined
  const selR = selected ? resolved.get(selected) : undefined
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const set = (patch: Partial<ThermalSettings>) => setSettings({ ...settings, ...patch })
  const prio = (ref: string) => { const p = ref.match(/^[A-Za-z]+/)?.[0].toUpperCase() ?? ''; return ['U', 'Q', 'IC', 'T', 'D', 'L', 'R', 'LED'].indexOf(p) }
  const parts = useMemo(() => board.footprints.filter(f => f.ref && pkgs.get(f.ref)?.kind !== 'none')
    .sort((a, b) => { const pa = prio(a.ref), pb = prio(b.ref); return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb) || refSort(a.ref, b.ref) }), [board, pkgs])
  // Wirksame Leistung: eigener Wert (powers, auch 0) vor dem automatisch geschätzten
  const autoBy = useMemo(() => new Map(auto.map(a => [a.ref, a])), [auto])
  const eff = useMemo(() => effectivePowers(auto, powers), [auto, powers])
  const [unit, setUnit] = useState<Record<string, 'W' | 'A'>>({})
  const total = Object.values(eff).reduce((s, v) => s + (v > 0 ? v : 0), 0)
  const shown = parts.filter(f => (all || q || eff[f.ref] > 0 || f.ref in powers || prio(f.ref) >= 0 && prio(f.ref) <= 3 || f.ref === selected) && (!q || (f.ref + ' ' + f.value).toLowerCase().includes(q.toLowerCase())))
  const own = Object.keys(powers).length
  const over = auto.filter(a => a.pMax !== undefined && (eff[a.ref] ?? 0) > a.pMax)
  const setOwn = (ref: string, w: number | undefined) => { const n = { ...powers }; if (w === undefined || !Number.isFinite(w) || w < 0) delete n[ref]; else n[ref] = Math.round(w * 1e6) / 1e6; setPowers(n) }
  const hot = result ? [...result.parts].sort((a, b) => b.steadyJunction - a.steadyJunction) : []
  const worst = hot[0]

  const envBlock = (
    <>
      <NumField label="Umgebungstemperatur" value={settings.ambient} unit="°C" onChange={v => set({ ambient: v })} />
      <div className="field"><span>Kühlung</span>
        <div className="seg">
          <button className={settings.cooling === 'natural' ? 'on' : ''} onClick={() => set({ cooling: 'natural' })}>Freie Konvektion</button>
          <button className={settings.cooling === 'forced' ? 'on' : ''} onClick={() => set({ cooling: 'forced' })}>Lüfter</button>
        </div>
      </div>
      {settings.cooling === 'forced' && <NumField label="Luftgeschwindigkeit" value={settings.airSpeed} unit="m/s" step={0.5} min={0.1} onChange={v => set({ airSpeed: v })} />}
      <div className="field"><span>Einbaulage</span>
        <div className="seg">
          <button className={settings.orientation === 'horizontal' ? 'on' : ''} onClick={() => set({ orientation: 'horizontal' })}>liegend</button>
          <button className={settings.orientation === 'vertical' ? 'on' : ''} onClick={() => set({ orientation: 'vertical' })}>stehend</button>
        </div>
      </div>
      <label className="check line"><input type="checkbox" checked={settings.enclosure} onChange={e => set({ enclosure: e.target.checked })} />Im geschlossenen Gehäuse</label>
      {settings.enclosure && <div className="two"><NumField label="Wandabstand" value={settings.enclosureMargin} unit="mm" onChange={v => set({ enclosureMargin: v })} /><NumField label="Innenhöhe" value={settings.enclosureHeight} unit="mm" onChange={v => set({ enclosureHeight: v })} /></div>}
      <div className="two">
        <div className="field"><span>Kupfer außen</span>
          <div className="seg">
            {[undefined, 1, 2].map(o => <button key={String(o)} className={settings.outerCopperOz === o ? 'on' : ''} onClick={() => set({ outerCopperOz: o })}>{o ? `${o} oz` : 'Datei'}</button>)}
          </div>
        </div>
        <NumField label="Dauer" value={settings.duration / 60} unit="min" step={1} min={1} onChange={v => set({ duration: Math.max(10, v * 60) })} />
      </div>
      {board.copperLayers.length > 1 && <div className="field" data-help="thermal-layers" title="Lagen: Ober- und Unterseite (und Innenlagen) mit eigener Temperatur, verbunden durch FR4 und Via-Hülsen. 2D: Temperatur über die Dicke gleich (bis 0.7.1, zu optimistisch ohne Thermal-Vias)."><span>Wärmemodell</span>
        <div className="seg">
          <button className={settings.model !== '2d' ? 'on' : ''} onClick={() => set({ model: undefined })}>Lagen getrennt</button>
          <button className={settings.model === '2d' ? 'on' : ''} onClick={() => set({ model: '2d' })}>2D (Dicke gleich warm)</button>
        </div>
      </div>}
    </>
  )

  return (
    <>
      {pins}
      <h3 data-help="thermal">Bauteile – Leistung oder Strom <small>Σ {fmt(total, 2)} W</small></h3>
      <p className="hint">Vorbelegt aus der Schaltung – <b>geschätzt</b>: Simulation, sonst berechnet aus Netzspannungen, Netzströmen der Regeln und Datenblattwerten, sonst typischer Wert. „offen" heißt: Strom oder Spannung unbekannt – Wert eintragen. Ein eigener Wert gilt vor dem geschätzten und bleibt gespeichert. Je Zeile in W oder A: die Leistung geht in die Wärme, der Strom wird zur Last am Versorgungsnetz (dort, wo eine Quelle festgelegt ist). Bauteil anklicken für Rechenweg und Rechner.</p>
      {own > 0 && <button className="link" onClick={() => setPowers({})} title="Alle eigenen Werte löschen – es gelten wieder die geschätzten">Alle {own} eigenen Werte auf berechnet zurücksetzen</button>}
      {over.length > 0 && <p className="hint warn">Über der Grenze laut Datenblatt: {over.map(a => `${a.ref} ${fmt(eff[a.ref], 3)} W > ${fmt(a.pMax!, 3)} W`).join(' · ')}</p>}
      <input className="search" placeholder="Bauteil suchen…" value={q} onChange={e => setQ(e.target.value)} />
      <div className="list power">
        {shown.slice(0, 300).map(f => {
          const a = autoBy.get(f.ref), mine = f.ref in powers, w = eff[f.ref]
          const amps = unit[f.ref] === 'A' && a?.amp ? a.amp : undefined
          const shownVal = w === undefined ? '' : amps ? +ampsFromWatts(amps, w).toFixed(4) : +w.toFixed(4)
          const tooHot = a?.pMax !== undefined && (w ?? 0) > a.pMax
          return (
            <div key={f.ref + f.at.x} className={f.ref === selected ? 'item on' : 'item'} onClick={() => setSelected(f.ref)}
              title={[mine ? 'eigener Wert' : a ? `${POWER_HOW[a.how]} (geschätzt): ${a.note}` : '', a?.pMax !== undefined ? `Grenze ${fmt(a.pMax, 3)} W – ${a.pMaxFrom}` : ''].filter(Boolean).join('\n')}>
              <b>{f.ref}</b><span>{f.value}{mine ? <span className="chip ok">eigener Wert</span> : a && <span className={`chip ${POWER_CLS[a.how]}`}>{a.how === 'offen' ? 'offen' : `${POWER_HOW[a.how]} · geschätzt`}</span>}{tooHot && <span className="chip error" title={`Grenze ${fmt(a!.pMax!, 3)} W – ${a!.pMaxFrom}`}>über {fmt(a!.pMax!, 3)} W</span>}</span>
              <div className="num"><input type="number" min={0} step={amps ? 0.01 : 0.05} value={shownVal} placeholder={a?.how === 'offen' ? 'offen' : '0'} onClick={e => e.stopPropagation()}
                onChange={e => { const v = e.target.value === '' ? undefined : parseFloat(e.target.value); setOwn(f.ref, v === undefined ? undefined : amps ? wattsFromAmps(amps, v) : v) }} />
                {a?.amp ? <button className="link" title={`Eingabe in ${unit[f.ref] === 'A' ? 'Watt' : 'Ampere'} – umgerechnet mit ${a.amp.what}`} onClick={e => { e.stopPropagation(); setUnit({ ...unit, [f.ref]: unit[f.ref] === 'A' ? 'W' : 'A' }) }}>{amps ? 'A' : 'W'}</button> : <em>W</em>}
                {amps && w !== undefined && <small>= {fmt(w, 3)} W</small>}
                {mine && <button className="link" title="Eigenen Wert löschen – es gilt wieder der geschätzte" onClick={e => { e.stopPropagation(); setOwn(f.ref, undefined) }}>↺</button>}</div>
              {(() => { const pl = partLoads?.get(f.ref); return pl?.amps !== undefined && pl.net && pl.pads.length ? <small className="pload" title={pl.why}>→ Last {pl.amps < 1 ? `${fmt(pl.amps * 1000, 1)} mA` : `${fmt(pl.amps, 3)} A`} an {pl.net.replace(/^\//, '')}{pl.estimated ? ' (geschätzt)' : ''}</small> : null })()}
            </div>
          )
        })}
      </div>
      {!all && !q && shown.length < parts.length && <button className="link" onClick={() => setAll(true)}>Alle {parts.length} Bauteile anzeigen</button>}
      {selected && autoBy.get(selected) && (() => { const a = autoBy.get(selected)!; return <p className="hint"><b>{selected}</b> automatisch ({a.how === 'offen' ? 'offen' : `${POWER_HOW[a.how]}, geschätzt`}){a.w !== undefined ? `: ${fmt(a.w, 3)} W` : ''} – {a.note}{a.pMax !== undefined ? ` Grenze ${fmt(a.pMax, 3)} W (${a.pMaxFrom}).` : ''}{selected in powers ? ` Es gilt der eigene Wert ${fmt(powers[selected], 3)} W.` : ''}</p> })()}
      {selected && selF && selR && pkgs.get(selected)!.kind !== 'none' && (
        <PartCard board={board} f={selF} r={selR} lib={lib} setLib={setLib} sinkId={sinks[selected]}
          setSink={id => { const n = { ...sinks }; if (id) n[selected] = id; else delete n[selected]; setSinks(n) }}
          onPower={w => setPowers({ ...powers, [selected]: w })} />
      )}

      <details className="env" data-help="thermal">
        <summary>Umgebung und Kühlung <small>{fmt(settings.ambient, 0)} °C · {settings.cooling === 'forced' ? `Lüfter ${fmt(settings.airSpeed, 1)} m/s` : 'freie Konvektion'}{settings.enclosure ? ' · im Gehäuse' : ''}</small></summary>
        {envBlock}
      </details>

      <button className="primary run" disabled={busy !== null || (runDisabled ?? total + copperHeat <= 0)} onClick={run}>
        {busy !== null ? busyText ?? `Simuliere… ${Math.round(busy * 100)} %` : runText ?? (total + copperHeat <= 0 ? 'Erst Verlustleistung eintragen' : 'Simulation starten')}
      </button>
      {busy !== null && <div className="progress"><i style={{ width: `${busy * 100}%` }} /></div>}
      {afterRun}
      {copperHeat > 0 && <p className="hint">Eingerechnet: {fmt(copperHeat, 2)} W Stromwärme der Leiterbahnen und Flächen.</p>}
      {busy === null && total + copperHeat > 0 && (() => {
        // Laufzeitschätzung: Zellen × Zeitschritte, kalibriert am letzten Lauf auf diesem Rechner
        const W = board.bbox.maxX - board.bbox.minX + 1, H = board.bbox.maxY - board.bbox.minY + 1
        const dx = Math.max(0.25, Math.sqrt(W * H / settings.maxCells))
        const layered = settings.model !== '2d' && board.copperLayers.length > 1, fields = layered ? Math.min(3, board.copperLayers.length) : 1
        const steps = settings.frames * Math.max(1, Math.ceil(settings.duration / settings.frames / (layered ? 1 : 0.5))) + 160
        const cells = W * H / (dx * dx) * (layered ? fields * fields * 0.6 : 1)
        const ns = result ? result.ms * 1e6 / (result.nx * result.ny * (cells / (W * H / (dx * dx))) * steps) : 45
        const est = cells * steps * Math.min(200, Math.max(10, ns)) * 1e-9 + 0.4
        return <p className="hint">Geschätzte Rechenzeit: {est < 2 ? 'unter 2 Sekunden' : est < 90 ? `ca. ${Math.round(est)} Sekunden` : `ca. ${Math.round(est / 60)} Minuten`} · rund {Math.round(cells).toLocaleString('de-DE')} Zellen. Gerechnet wird lokal auf diesem Rechner.</p>
      })()}

      {result && (
        <>
          <h2>Ergebnis <small>{result.nx}×{result.ny} Zellen · {fmt(result.ms / 1000)} s</small></h2>
          <div className="cards">
            <div className={`stat ${worst ? statusOf(worst.steadyJunction, worst.tMax).cls : ''}`}><b>{fmt(worst?.steadyJunction ?? result.steadyMax, 0)} °C</b><span>heißestes Bauteil{worst ? ` (${worst.ref})` : ''}</span></div>
            <div className="stat"><b>{fmt(result.steadyMax, 0)} °C</b><span>Platine max.</span></div>
            <div className="stat"><b>{fmt(result.totalPower, 2)} W</b><span>Verlustleistung{result.copperPower > 0.0005 ? `, davon ${fmt(result.copperPower, 2)} W Leiterbahnen` : ''}</span></div>
          </div>
          {settings.enclosure && <p className="hint">Innenluft im Gehäuse: {fmt(result.ambientEff)} °C (außen {fmt(settings.ambient, 0)} °C)</p>}
          {result.model === 'lagen' && worst && (() => {
            // Thermal-Vias unter dem heißesten Bauteil: Temperatur oben gegen unten unter seinem Körper
            const d = worst.steadyBoard - worst.steadyOther
            return <div className={d > 10 && worst.viasUnder < 4 ? 'advice' : 'hint'} data-help="thermal-layers">
              <b>Thermal-Vias unter {worst.ref}</b>{' '}
              {worst.side === 'top' ? 'Oberseite' : 'Unterseite'} {fmt(worst.steadyBoard, 1)} °C, Gegenseite {fmt(worst.steadyOther, 1)} °C – Unterschied {fmt(d, 1)} K bei {worst.viasUnder} Via{worst.viasUnder === 1 ? '' : 's'} unter dem Bauteil.
              {d > 10 && worst.viasUnder < 4 ? ' Die Wärme kommt kaum durch das FR4: Vias im Pad bzw. unter dem Gehäuse (z. B. 3×3, Bohrung 0,3 mm) und eine Kupferfläche auf der Gegenseite senken die Temperatur deutlich.' : ''}
            </div>
          })()}
          <Chart result={result} />
          <table className="tbl">
            <thead><tr><th>Bauteil</th><th>W</th><th>Platine</th><th>Sperrschicht</th><th /></tr></thead>
            <tbody>{hot.map(p => { const s = statusOf(p.steadyJunction, p.tMax); return (
              <tr key={p.ref} onClick={() => setSelected(p.ref)} className={p.ref === selected ? 'on' : ''}>
                <td><b>{p.ref}</b></td><td>{fmt(p.power, 2)}</td><td title={result.model === 'lagen' ? `Bestückungsseite ${fmt(p.steadyBoard, 1)} °C, Gegenseite ${fmt(p.steadyOther, 1)} °C, ${p.viasUnder} Vias darunter` : undefined}>{fmt(p.steadyBoard, 0)} °C</td><td>{fmt(p.steadyJunction, 0)} °C</td><td><span className={`chip ${s.cls}`}>{s.text}</span></td>
              </tr>) })}</tbody>
          </table>
          {(() => {
            const critical = hot.filter(p => p.steadyJunction > p.tMax - 20)
            if (!critical.length) return null
            const fixable = critical.filter(p => resolved.get(p.ref)?.sinkFits)
            return (
              <div className="advice">
                <b>{critical.length} Bauteil(e) zu heiß oder grenzwertig</b>
                {critical.map(p => <div key={p.ref}>{p.ref}: {fmt(p.steadyJunction, 0)} °C bei Grenze {p.tMax} °C – muss um {fmt(Math.max(0, p.steadyJunction - (p.tMax - 20)), 0)} °C kühler werden{sinks[p.ref] ? ' (Kühlkörper bereits gesetzt)' : ''}.</div>)}
                {fixable.length > 0 && <button className="primary wide" disabled={progress !== null} onClick={() => setNoSink(suggest() === 0)}>Kühlkörper vorschlagen, einsetzen und neu rechnen</button>}
                {noSink && <div>Kein größerer Kühlkörper in der Auswahl – hier helfen nur Lüfter, weniger Verlustleistung oder ein anderes Bauteil.</div>}
                {critical.length > fixable.length && <div>Für {critical.filter(p => !resolved.get(p.ref)?.sinkFits).map(p => p.ref).join(', ')} passt kein Kühlkörper: mehr Kupferfläche mit Wärme-Vias, 2-oz-Kupfer oder Lüfter oben umschalten und neu simulieren.</div>}
              </div>
            )
          })()}
          {baseline && (
            <>
              <h2>Vorher / Nachher <button className="link" onClick={clearBaseline}>Vergleich schließen</button></h2>
              <Compare before={baseline} after={result} />
              <p className="hint">Eingesetzt: {Object.entries(sinks).map(([ref, id]) => `${ref}: ${HEATSINKS.find(h => h.id === id)?.name ?? id}`).join(' · ') || 'keine Kühlkörper'}. Kühlkörper lassen sich je Bauteil in der Bauteilkarte ändern oder entfernen.</p>
            </>
          )}
          <p className="hint">Sperrschichttemperatur aus Datenblatt- bzw. eigenen Werten je Bauteil (Quelle in der Bauteilkarte). Stehende Bauteile kühlen über RθJA an der Luft, SMD-Bauteile über die Platine (Platine = Kupferlage der Bestückungsseite). Endzustand = eingeschwungen nach langer Laufzeit.</p>
          <p className="hint" data-help="thermal-layers">{result.model === 'lagen'
            ? <>Modell: {result.fields.map(f => f.name).join(', ')} je mit eigener Temperatur; dazwischen FR4 quer mit {kz?.calibrated ? <>{fmt(kz.value, 3)} W/(m·K) (kalibriert an {kz.calibrated} Messpunkten)</> : <>{fmt(K_FR4_Z, 1)} W/(m·K) (geschätzt)</>} über {result.gaps.map(g => fmt(g, 2)).join(' / ')} mm und Via-Hülsen mit {fmt(result.plating * 1000, 0)} µm Kupfer. Grenzen: {result.fields.some(f => f.side === 'inner') ? 'Innenlagen sind ein gemeinsames Feld, ' : ''}Vias zählen als durchgehende Hülsen (ohne Füllung, Lot nur bei Durchsteck-Pads geschätzt), Lötstopplack und Bauteilkörper leiten nicht quer.</>
            : <>Modell 2D: Temperatur über die Platinendicke gleich – Wärme gelangt ohne Widerstand auf die Gegenseite. Ohne Thermal-Vias zu optimistisch; „Lagen getrennt" rechnet Ober- und Unterseite einzeln.</>}</p>
        </>
      )}
      {measure}
    </>
  )
}

// ---------------------------------------------------------------- Prüfung
const SEV: Record<Finding['severity'], string> = { error: 'Fehler', warn: 'Warnung', info: 'Hinweis', ok: 'In Ordnung' }
type CheckRow = Finding & { /** Freigabe dieses Befunds (nur Warnungen) */ w?: Waivable; /** Sammelzeile der Regelprüfung: Freigabe über die einzelnen Verstöße */ bulk?: Waivable[] }
export function ChecksPanel({ board, result, pkgs, lib, powers, extra, onShow, onChange, stale }: { board: Board; result: ThermalResult | null; pkgs: Pkgs; lib: PartLibrary; powers: Record<string, number>; extra: Finding[]; onShow?(f: Finding): void
  /** Projekt ändern (Freigaben); fehlt es, gibt es keine Knöpfe zum Freigeben */
  onChange?(b: Board): void
  /** Rechenergebnisse, die eine Änderung verworfen hat: „veraltet – neu rechnen" statt „fehlt noch" */
  stale?: { thermal?: boolean; emc?: boolean } }) {
  const data = useMemo(() => {
    const drc = runDrc(board), rv = designReviewSplit(board)
    const gen: CheckRow[] = [...extra.filter(x => x.severity !== 'ok'), ...partChecks(board, pkgs, lib, powers), ...runChecks(board, drc)]
    if (result) for (const p of result.parts) {
      if (p.steadyJunction > p.tMax) gen.unshift({ severity: 'error', category: 'Thermik', title: `${p.ref} wird zu heiß: ${fmt(p.steadyJunction, 0)} °C`, detail: `Grenze ${p.tMax} °C bei ${fmt(p.power, 2)} W. Kühlkörper, mehr Kupfer oder Lüfter nötig.`, refs: [p.ref] })
      else if (p.steadyJunction > p.tMax - 20) gen.unshift({ severity: 'warn', category: 'Thermik', title: `${p.ref} ist thermisch grenzwertig: ${fmt(p.steadyJunction, 0)} °C`, detail: `Nur ${fmt(p.tMax - p.steadyJunction, 0)} °C Reserve bis ${p.tMax} °C.`, refs: [p.ref] })
    }
    // Befunde der Regelprüfung: Sammelzeilen, freigegeben wird je Verstoß; übrige Befunde des Bereichs „Prüfung" einzeln
    const own = gen.filter(x => !x.drc), sp = splitWaived(own, board.waivers, findingWaivable)
    const open: CheckRow[] = [
      ...rv.open.map(x => ({ ...x, w: reviewWaivable(x) }) as CheckRow),
      ...gen.filter(x => x.drc).map(x => ({ ...x, bulk: drc.violations.filter(v => v.kind === x.drc && v.severity === 'warn').map(drcWaivable) })),
      ...sp.open.map(x => ({ ...x, w: findingWaivable(x) }))
    ]
    if (!open.some(x => x.category === 'Schaltung')) open.push({ severity: 'ok', category: 'Schaltung', title: 'Schaltungsregeln ohne Befund', detail: 'Geprüft: ' + [...REVIEW_RULES, ...(board.datasheets ? [REVIEW_RULE_DATASHEET] : [])].join(', ') + '.' })
    const order = { error: 0, warn: 1, info: 2, ok: 3 }
    open.sort((a, b) => order[a.severity] - order[b.severity])
    const waived = [
      ...drc.waived.map(x => ({ title: x.item.text, detail: undefined as string | undefined, waiver: x.waiver })),
      ...rv.waived.map(x => ({ title: x.item.title, detail: x.item.detail, waiver: x.waiver })),
      ...sp.waived.map(x => ({ title: x.item.title, detail: x.item.detail, waiver: x.waiver }))
    ]
    const entries = waiverEntries(board, { check: own.map(findingWaivable), drc: [...drc.violations, ...drc.waived.map(x => x.item)].map(drcWaivable), review: [...rv.open, ...rv.waived.map(x => x.item)].map(reviewWaivable) })
    return { findings: open as CheckRow[], waived, entries }
  }, [board, result, pkgs, lib, powers, extra])
  const { findings, waived, entries } = data
  const nets = useMemo(() => netStats(board).filter(n => Number.isFinite(n.minWidth)).sort((a, b) => Number(b.power) - Number(a.power) || a.minWidth - b.minWidth), [board])
  const count = (s: Finding['severity']) => findings.filter(f => f.severity === s).length
  // Befunde mit Ort: Klick zeigt die Stelle im Layout, F8 springt zum nächsten
  const where = (f: Finding) => !!onShow && (!!f.at || !!f.refs?.some(r => board.footprints.some(p => p.ref === r)))
  const [cur, setCur] = useState(-1)
  const show = (i: number) => { setCur(i); onShow?.(findings[i]) }
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'F8' || !onShow) return
      const idx = findings.map((f, i) => where(f) ? i : -1).filter(i => i >= 0)
      if (!idx.length) return
      e.preventDefault()
      const next = e.shiftKey ? [...idx].reverse().find(i => i < cur) ?? idx[idx.length - 1] : idx.find(i => i > cur) ?? idx[0]
      show(next)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })
  return (
    <>
      <h2>Prüfergebnis</h2>
      <div className="cards">
        <div className={`stat ${count('error') ? 'error' : 'ok'}`}><b>{count('error')}</b><span>Fehler</span></div>
        <div className={`stat ${count('warn') ? 'warn' : 'ok'}`}><b>{count('warn')}</b><span>Warnungen</span></div>
        <div className="stat"><b>{count('info')}</b><span>Hinweise</span></div>
        {waived.length > 0 && <div className="stat"><b>{waived.length}</b><span>freigegeben</span></div>}
      </div>
      <p className="hint">Diese Prüfung rechnet nach jeder Änderung sofort neu – Fehler blockieren immer, Warnungen lassen sich einzeln mit Begründung freigeben.</p>
      {!extra.length && (stale?.emc
        ? <p className="hint stale">EMV-Befunde veraltet – die Platine wurde geändert. Im Schritt „EMV" neu analysieren.</p>
        : <p className="hint">EMV-Befunde fehlen noch – im Schritt „EMV" analysieren, dann erscheinen sie hier.</p>)}
      {!result && (stale?.thermal
        ? <p className="hint stale">Thermische Prüfung veraltet – die Platine wurde geändert. Im Schritt „Strom & Wärme" neu berechnen.</p>
        : <p className="hint">Thermische Prüfung fehlt noch – im Schritt „Strom & Wärme" berechnen, dann erscheinen Überhitzungen hier.</p>)}
      <div className="findings">
        {findings.map((f, i) => (
          <div key={i} className={`finding ${f.severity}${where(f) ? ' jump' : ''}${cur === i ? ' cur' : ''}`} onClick={where(f) ? () => show(i) : undefined} title={where(f) ? 'Klick zeigt die Stelle im Layout (F8: nächster Befund)' : undefined} data-help={(f as { rule?: string }).rule?.startsWith('esp32') ? 'check-esp32' : (f as { rule?: string }).rule === 'voltages' ? 'check-voltages' : undefined}>
            <div className="fhead"><span className={`chip ${f.severity}`}>{SEV[f.severity]}</span><em>{f.category}</em></div>
            <b>{f.title}</b><p>{f.detail}</p>{f.source && <p className="fsource">Quelle: {f.source}</p>}
            {onChange && f.severity === 'warn' && (f.w || f.bulk?.length) && <WaiveButton items={f.w ? [f.w] : f.bulk!} board={board} onChange={onChange} />}
          </div>
        ))}
      </div>
      {onChange ? <WaivedList rows={waived} board={board} onChange={onChange} /> : null}
      {onChange ? <WaiverManager entries={entries} board={board} onChange={onChange} /> : null}
      <ReviewBrief board={board} />
      <h2>Netze und Strombelastbarkeit</h2>
      <p className="hint">Dauerstrom, den die schmalste Leiterbahn des Netzes bei +10 °C Erwärmung trägt (IPC-2221). Kupferflächen sind nicht eingerechnet.</p>
      <table className="tbl">
        <thead><tr><th>Netz</th><th>schmalste</th><th>max. Strom</th><th>Länge</th></tr></thead>
        <tbody>{nets.slice(0, 200).map(n => (
          <tr key={n.net}><td><b>{n.name || '–'}</b>{n.power && <span className="chip info">Versorgung</span>}</td><td>{fmt(n.minWidth, 2)} mm</td><td>{fmt(n.maxCurrent, 2)} A</td><td>{fmt(n.length, 0)} mm</td></tr>
        ))}</tbody>
      </table>
      <p className="hint">Bauteilprüfung: Datenblatt-Grenzwerte gegen die Spannungen der Versorgungsnetze (aus Netznamen wie +12V, 3V3) – erkennt u. a. zu knappe Spannungsfestigkeit, überlastete Widerstände und falsch herum beschaltete N-/P-Kanal-MOSFETs. Signalpegel und Ströme prüft erst die Schaltungssimulation.</p>
    </>
  )
}

// ---------------------------------------------------------------- Stückliste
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

export function BomPanel({ board, go, onChange, caseBom, simChecks }: { board: Board; go?(tab: 'layout' | 'measure'): void; onChange?(b: Board): void; caseBom?: CaseBomLine[] | null; /** Ergebnis der Soll/Ist-Prüfungen für die Bestellampel */ simChecks?: OrderExtra['checks'] }) {
  const lines = useMemo(() => bomLines(board), [board])
  const kicad = useMemo(() => exportKicadReport(board), [board])
  const missing = lines.filter(l => !l.lcsc).length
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
  const [priceBusy, setPriceBusy] = useState('')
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
    asking = asking.then(() => fetchOnlinePrices(codes, answers, priceIo, setPriceBusy)).catch(() => undefined)
      .then(() => { setPriceBusy(''); setRev(r => r + 1) })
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
      <div data-help="bom-order"><OrderLight board={board} go={go} onChange={onChange} simChecks={simChecks} suggestFiducials={onChange ? fid.suggest : undefined} editFields={onChange ? refs => open({ select: refs, filter: 'nolcsc', focus: 'lcsc', at: 'order' }) : undefined} /></div>
      <div data-help="bom-assembly"><AssemblyPreview board={board} onChange={onChange} fid={onChange ? fid : undefined} /></div>
      <div data-help="bom-fab"><FabExport board={board} /></div>
      <h2>Einzeldateien</h2>
      <div className="row">
        <button onClick={() => saveFile(`${board.name}_BOM_JLC.csv`, jlcBomCsv(board))}>BOM (CSV)</button>
        <button onClick={() => saveFile(`${board.name}_CPL_JLC.csv`, jlcCplCsv(board))}>Bestückung / CPL (CSV)</button>
        <button onClick={() => saveFile(board.name + '.kicad_pcb', exportKicadPcb(board))} title={[...kicad.approximated.map(s => 'angenähert: ' + s), ...kicad.missing.map(s => 'fehlt: ' + s)].join('\n') || 'Alles wird übernommen.'}>Als KiCad-Platine speichern (.kicad_pcb)</button>
      </div>
      <p className="hint">KiCad-Platine: {kicad.written.length} übernommen, {kicad.approximated.length} angenähert, {kicad.missing.length} fehlt (Einzelheiten am Knopf).</p>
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
                  <div className="sub">{c.checks.map((k, i) => <span key={i} className={k.ok === false ? 'warn' : ''}>{i ? ' · ' : ''}{k.ok === true ? '✓' : k.ok === null ? '?' : '✗'} {k.what}: {k.text}</span>)}</div></td>
                <td className="pr">{l.reason === 'none' ? <><b>{c.unit !== undefined ? unitFmt(c.unit) : '–'}</b><div className="sub">{c.unit !== undefined ? `/St. bei ${l.line.order} St.` : 'ohne Preis'}</div></> : <><b>{usd(c.saving)}</b><div className="sub">{l.reason === 'cheaper' ? '' : c.feeSaved ? `${usd(c.feeSaved)} Gebühr` : 'Gebühr bleibt (Nummer auch in anderer Position)'}{c.unitDiff !== undefined ? <>{l.reason === 'cheaper' ? '' : <br />}{c.unitDiff >= 0 ? '−' : '+'}{unitFmt(Math.abs(c.unitDiff))}/St. · {l.line.order} St.</> : <><br />Preis bisher unbekannt</>}</div></>}{onChange && <div className="swap"><button className={c.status === 'gleichwertig' || l.reason === 'none' ? '' : 'link'} title={l.reason === 'none' ? 'LCSC-Nummer, Teilenummer, Hersteller und Klasse eintragen (Strg+Z macht es rückgängig) – Toleranz und Belastbarkeit vorher selbst prüfen' : c.status === 'gleichwertig' ? 'LCSC-Nummer, Teilenummer, Hersteller und Klasse übernehmen (Strg+Z macht es rückgängig)' : 'Nicht als gleichwertig belegt – erst Datenblatt vergleichen; fragt vor dem Tausch nach'} onClick={() => swap([{ refs: l.line.refs, candidate: c }], true)}>{l.reason === 'none' ? 'Nummer eintragen' : 'Tauschen'}</button></div>}</td>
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
        <h2>Gehäuse-Teile <small>Mechanik, nicht für die Bestückung{caseBom && <> · <button className="link" onClick={() => void saveFile(`${board.name}_Gehaeuse_Stueckliste.csv`, caseBomCsv(caseBom))}>CSV</button></>}</small></h2>
        {caseBom ? <table className="tbl"><tbody>{caseBom.map((l, i) => <tr key={i}><td>{l.qty}</td><td><b>{l.name}</b><div className="sub">{l.spec}</div></td><td>{l.kind === 'kauf' ? 'Kaufteil' : 'Druckteil'}</td></tr>)}</tbody></table>
          : <p className="hint">Schrauben, Gewindeeinsätze und Füße erscheinen hier, sobald das Gehäuse im Schritt „Gehäuse" berechnet wurde.{go && <> <button className="link" onClick={() => (go as (t: string) => void)('case')}>Zum Gehäuse</button></>}</p>}
      </div>}
    </>
  )
}
