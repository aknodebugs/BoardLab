// Schritt „Ansicht" mit drei Reitern: Platine (finishPanel), Beschriftung (printPanel) und Modelle (3D-Modelle, STEP-Ausgabe,
// Bauteilliste, hier). PartCard zeigt auch der Schritt „Strom & Wärme".
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Footprint, Vec2 } from '@core/model'
import type { ModelPlan } from '@core/library/partModels'
import { libModelKey, type LibraryModel, type ModelTransform } from './modelLibrary'
import type { ModelFile } from './modelLoad'
import { ModelList } from './modelList'
import { modelSummary, refReason, standCount } from './modelRows'
import { PKG_FROM } from '@core/packages'
import { HEATSINKS, partRails, railVoltage, type PartLibrary, type PartOverride, type ResolvedPart } from '@core/parts/resolve'
import { autoKey, wantsModel, type AutoModel } from './modelAuto'
import type { BoardStyle } from './three/paint'
import type { Viewer } from './three/viewer'
import { FinishPanel } from './finishPanel'
import { PrintPanel } from './printPanel'
import { ImportNotes } from './importNotes'
import { fmt, refSort } from './util'
import { PowerCalc, type CalcInit, type Pkgs } from './panelParts'
import { PartSheet } from './sheets'
import './viewPanel.css'

type ViewTab = 'platine' | 'druck' | 'modelle'
const TABS: { k: ViewTab; label: string; title: string }[] = [
  { k: 'platine', label: 'Platine', title: 'Lack, Oberfläche, Aufbau, Differenzpaare und Preis' },
  { k: 'druck', label: 'Beschriftung', title: 'Alle aufgedruckten Texte' },
  { k: 'modelle', label: 'Modelle', title: '3D-Modelle, STEP-Ausgabe und Bauteile' }
]
/** zuletzt offener Reiter, bleibt beim Wechsel der Schritte */
let lastTab: ViewTab = 'platine'

interface ModelProps {
  onChange: (b: Board, o?: { view?: boolean }) => void
  /** Teile, die nur im Bestückungsdruck stehen, als Ersatzkörper zeigen */
  showPrinted: boolean; setShowPrinted: (b: boolean) => void
  modelStatus: string; realModels: boolean; setRealModels: (b: boolean) => void
  modelLib: Record<string, LibraryModel>; assignModel: (footprint: string, file: File | null, tf?: ModelTransform) => void
  /** 3D-Modelle je Bauteil (core/library/partModels) und die Dateien dazu (modelLoad) */
  plan: ModelPlan | null; files: Map<string, ModelFile>
  exportStep: (withModels: boolean) => Promise<string>
  /** automatische Modellsuche: Fortschritt und Ergebnis je Bauteiltyp; autoWaits: wartet auf das Netz */
  autoState: { msg: string; known: Map<string, AutoModel> }; autoWaits: boolean; retryAuto: () => void
  board: Board; pkgs: Pkgs; selected: string | null; setSelected: (r: string | null) => void
  resolved: Map<string, ResolvedPart>; lib: PartLibrary; setLib: (l: PartLibrary) => void
}

export function ViewPanel(p: ModelProps & {
  style: BoardStyle; viewer: Viewer | null; viewRev: number; undo: () => void; redo: () => void
  /** Auswahl ohne Kamerafahrt */
  mark: (ref: string | null) => void
  /** Stelle fürs Layout merken; go wechselt den Schritt */
  showSpot: (at: Vec2) => void; go: (step: 'layout') => void
  /** Controller der Platine; ihr Code gehört in den Schritt Messen */
  firmware?: string[]; zurFirmware?: (ref: string) => void
}) {
  const { board, selected } = p, [tab, setTabRaw] = useState<ViewTab>(lastTab), bar = useRef<HTMLDivElement>(null)
  const setTab = (k: ViewTab) => { lastTab = k; setTabRaw(k); const a = bar.current?.closest('aside'); if (a) a.scrollTop = 0 }
  // Strg+Z gilt im ganzen Schritt; in Textfeldern nimmt es wie gewohnt die Eingabe zurück
  const hist = useRef(p); hist.current = p
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase(), el = e.target as HTMLElement | null
      if (!(e.ctrlKey || e.metaKey) || e.altKey || k !== 'z' && k !== 'y' || e.defaultPrevented || document.querySelector('.dlgback')) return
      if (el && (el.tagName === 'TEXTAREA' || el.isContentEditable || el.tagName === 'INPUT' && !/^(checkbox|radio|range|button)$/.test((el as HTMLInputElement).type))) return
      e.preventDefault(); if (k === 'y' || e.shiftKey) hist.current.redo(); else hist.current.undo()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
  const keys = (e: React.KeyboardEvent) => {
    const i = TABS.findIndex(t => t.k === tab), to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i + 2 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1
    if (to < 0) return
    e.preventDefault(); e.stopPropagation(); setTab(TABS[to % 3].k); (bar.current?.children[to % 3] as HTMLElement | undefined)?.focus()
  }
  const sel = selected ? board.footprints.find(f => f.ref === selected) : undefined
  return <>
    <div className="vptabs" role="tablist" aria-label="Seitenleiste" ref={bar} onKeyDown={keys}>{TABS.map(t => <button key={t.k} role="tab" data-help={t.k === 'platine' ? 'view-board' : t.k === 'druck' ? 'view-labels' : 'auto-models'} aria-selected={tab === t.k} tabIndex={tab === t.k ? 0 : -1} className={tab === t.k ? 'on' : ''} title={`${t.title} (Pfeiltasten links und rechts)`} onClick={() => setTab(t.k)}>{t.label}</button>)}</div>
    {tab === 'platine' && <>
      <ImportNotes warnings={board.warnings} />
      <FinishPanel board={board} style={p.style} onChange={p.onChange} go={p.go} show={at => { p.showSpot(at); p.go('layout') }} />
      {sel && <div className="vpsel"><span><b>{sel.ref}</b> {sel.value}</span>{p.firmware?.includes(sel.ref) && <button onClick={() => p.zurFirmware?.(sel.ref)} title="Code für diesen Controller einfügen, öffnen oder hineinziehen und auf der Schaltung laufen lassen">Firmware …</button>}<button onClick={() => setTab('modelle')} title="Bauform, Lage, Datenblattwerte und 3D-Modell dieses Bauteils">Bauteil ansehen</button></div>}
    </>}
    {tab === 'druck' && <PrintPanel board={board} pkgs={p.pkgs} viewer={p.viewer} viewRev={p.viewRev} selected={selected} onSelect={p.mark} onChange={p.onChange} undo={p.undo} showSpot={p.showSpot} go={p.go} />}
    {tab === 'modelle' && <ModelsPanel {...p} />}
  </>
}

function ModelsPanel({ board, pkgs, selected, setSelected, resolved, lib, setLib, modelStatus, realModels, setRealModels, modelLib, assignModel, plan, files, exportStep, autoState, autoWaits, retryAuto, onChange, showPrinted, setShowPrinted }: ModelProps) {
  const [q, setQ] = useState('')
  const [stepMsg, setStepMsg] = useState('')
  // Was im STEP nur eine Ersatzdarstellung wird: dieselbe Zählung wie das Schild in der 3D-Ansicht
  const stand = useMemo(() => plan && realModels ? standCount(modelSummary(plan, autoState.known, files, !!autoState.msg)) : null, [plan, realModels, autoState, files])
  const [stepBusy, setStepBusy] = useState(false)
  useEffect(() => setStepMsg(''), [board])
  const parts = useMemo(() => board.footprints.filter(f => f.ref).sort((a, b) => refSort(a.ref, b.ref)), [board])
  const shown = parts.filter(f => !q || (f.ref + ' ' + f.value + ' ' + f.lib).toLowerCase().includes(q.toLowerCase()))
  const sel = parts.find(f => f.ref === selected)
  const pk = sel && pkgs.get(sel.ref)
  return (
    <>
      {sel && pk && (
        <>
          <h2>Auswahl</h2>
          <div className="selcard">
            <div className="big">{sel.ref}<small>{sel.value}</small></div>
            <dl className="kv">
              <dt>Typ</dt><dd>{pk.label}</dd>
              <dt>Footprint</dt><dd className="wrap">{sel.lib.split(':').pop()}</dd>
              {pk.kind !== 'none' && <><dt>Körper</dt><dd>{fmt(pk.l, 2)} × {fmt(pk.w, 2)} mm, {fmt(pk.h, 2)} mm hoch<div className="sub">{pk.from === pk.hFrom ? `Maße ${PKG_FROM[pk.from ?? 'est']}` : `Grundfläche ${PKG_FROM[pk.from ?? 'est']}, Höhe ${PKG_FROM[pk.hFrom ?? 'est']}`}</div></dd></>}
              <dt>Lage</dt><dd>{sel.side === 'top' ? 'Oberseite' : 'Unterseite'}, {sel.rot}°</dd>
              <dt>Anschlüsse</dt><dd className="wrap">{sel.pads.filter(p => p.num).slice(0, 14).map(p => `${p.num}:${board.nets[p.net] || '–'}`).join('  ')}{sel.pads.length > 14 ? ' …' : ''}</dd>
            </dl>
          </div>
          {(() => {
            const own = modelLib[libModelKey(sel.lib)], mp = plan?.parts.find(p => p.f === sel), tf = own?.tf
            const auto = mp?.from === 'auto' ? autoState.known.get(autoKey(sel)) : undefined
            const chip = mp?.use.length ? ({ own: ['ok', 'eigene Bibliothek'], board: ['info', 'aus der Datei'], folder: ['info', 'aus dem Ordner der Platine'], kicad: ['info', 'KiCad-Bibliothek'], easyeda: ['info', 'EasyEDA'], auto: ['info', 'automatisch gefunden'] } as const)[mp.from ?? 'board'] : mp?.open ? ['info', 'wird geladen'] as const : sel.drawn ? ['ok', 'gezeichnet, angenommen'] as const : wantsModel(sel, pk) ? ['warn', 'gezeichnet'] as const : ['info', 'braucht kein Modell'] as const
            const T = (label: string, k: keyof ModelTransform, unit: string, step: number) => (
              <label className="field" key={k}><span>{label}</span><div className="num"><input type="number" step={step} value={tf![k]} onChange={e => assignModel(sel.lib, null, { ...tf!, [k]: +e.target.value })} /><em>{unit}</em></div></label>)
            return (
              <div className="selcard part">
                <div className="big">3D-Modell<small>{mp?.use.length ? auto ? auto.detail : mp.use.map(m => m.name.startsWith('easyeda:') ? 'EasyEDA' : m.name).join(' + ') : 'aus Bauform und Pads gezeichnet'}</small><span className={`chip ${chip[0]}`}>{chip[1]}</span></div>
                {!!mp?.missing.length && mp.from !== 'own' && <p className="hint wrap">{mp.missing.map(m => refReason(m, files)).join(' ')}</p>}
                <div className="row">
                  <label className="filebtn">STEP-Datei zuweisen …<input type="file" accept=".step,.stp,.stpz,.STEP,.STP,.STPZ" onChange={e => { const f = e.target.files?.[0]; if (f) assignModel(sel.lib, f); e.target.value = '' }} /></label>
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

      <h2>3D-Ansicht</h2>
      <label className="check line"><input type="checkbox" checked={realModels} onChange={e => setRealModels(e.target.checked)} />Echte 3D-Modelle verwenden</label>
      <p className="hint">{modelStatus}</p>
      {realModels && <ModelList board={board} plan={plan} files={files} autoState={autoState} autoWaits={autoWaits} retry={retryAuto} assign={assignModel} onChange={onChange} setSelected={setSelected} showPrinted={showPrinted} setShowPrinted={setShowPrinted} />}

      <h2>Für die Gehäusekonstruktion</h2>
      {stand && (stand.stand > 0 || stand.load > 0) && <div className="finding warn"><b>{stand.stand > 0 ? `${stand.stand} Bauteil${stand.stand === 1 ? '' : 'e'} ohne echtes Modell` : 'Modelle laden noch'}</b><p>{stand.stand > 0 && 'Sie kommen als Ersatzkörper in die STEP-Datei. Höhe und Form können vom echten Teil abweichen – für ein Gehäuse mit dem Datenblatt vergleichen.'}{stand.load > 0 && ` ${stand.load} ${stand.load === 1 ? 'Modell lädt' : 'Modelle laden'} noch: kurz warten, sonst ${stand.load === 1 ? 'fehlt es' : 'fehlen sie'} in der Datei.`}</p></div>}
      {!realModels && parts.length > 0 && <div className="finding warn"><b>Echte 3D-Modelle sind abgeschaltet</b><p>So kommen alle Bauteile nur als Ersatzkörper in die STEP-Datei. Höhe und Form können vom echten Teil abweichen. Für ein Gehäuse oben „Echte 3D-Modelle verwenden“ einschalten.</p></div>}
      <div className="row" data-help="step-export">
        <button className="primary" disabled={stepBusy} onClick={async () => { setStepBusy(true); setStepMsg(''); try { setStepMsg(await exportStep(true)) } catch (e) { setStepMsg('STEP-Export fehlgeschlagen: ' + (e as Error).message) } finally { setStepBusy(false) } }}>{stepBusy ? 'Erzeuge STEP …' : 'Als STEP speichern (Fusion 360)'}</button>
      </div>
      <p className="hint">{stepMsg || 'Platine als exakter Körper mit allen Bohrungen und Ausschnitten, jedes Bauteil als eigene Komponente – mit dem echten 3D-Modell, sobald eines geladen ist, sonst als Quader in Gehäusegröße. In Fusion: Datei → Hochladen bzw. Einfügen → In aktuelles Design einfügen. Oberseite der Platine liegt bei z = 0.'}</p>

      <h2>Bauteile <small>{parts.length}</small></h2>
      <input className="search" placeholder="Suchen (Bezeichner, Wert, Footprint)…" value={q} onChange={e => setQ(e.target.value)} />
      <div className="list">
        {shown.slice(0, 400).map((f, i) => (
          <button key={f.ref + i} className={f.ref === selected ? 'item on' : 'item'} onClick={() => setSelected(f.ref)}>
            <b>{f.ref}</b><span>{f.value}</span><i>{pkgs.get(f.ref)?.label}</i>
          </button>
        ))}
      </div>
    </>
  )
}

const SRC_LABEL = { eigene: 'eigene Werte', datenblatt: 'Datenblatt', eingebaut: 'Datenbank', 'geschätzt': 'Schätzung' } as const
const SRC_CLS = { eigene: 'ok', datenblatt: 'ok', eingebaut: 'info', 'geschätzt': 'warn' } as const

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
  /** Aus Datenblatt oder Katalog ist oft nur ein Teil der Größen bekannt */
  const spec = (v: number | string | undefined, text: (v: string) => string) => { if (v !== undefined) specs.push(text(typeof v === 'number' ? fmt(v, 3) : v)) }
  if (d?.cls === 'mosfet') { spec(d.channel, v => `${v}-Kanal`); spec(d.vdsMax, v => `${v} V`); spec(d.idMax, v => `${v} A`); spec(d.rdsOn, v => `Rds(on) ${v} mΩ${d.vgsDrive ? ` bei ${fmt(d.vgsDrive, 1)} V` : ''}`) }
  if (d?.cls === 'bjt') { spec(d.polarity, v => v); spec(d.vceMax, v => `Uce ${v} V`); spec(d.icMax, v => `Ic ${v} A`); spec(d.ptot, v => `Ptot ${v} W`) }
  if (d?.cls === 'diode') { spec(d.vrrm, v => `Ur ${v} V`); spec(d.ifMax, v => `If ${v} A`); spec(d.vf, v => `Uf ${v} V`) }
  if (d?.cls === 'ldo') { spec(d.vinMax, v => `Uein max. ${v} V`); spec(d.ioutMax, v => `Iaus ${v} A`); spec(d.dropout, v => `Dropout ${v} V`) }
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
      <p className="hint">Gerechnet wird {r.thermalNote}.{r.source === 'datenblatt' ? ' Werte automatisch aus dem geladenen Datenblatt gelesen, Fundstellen unten.' : r.source === 'eingebaut' ? ' Werte aus der eingebauten Datenbank – am Datenblatt gegenprüfen.' : r.source === 'geschätzt' ? ' Kein Datenblatteintrag gefunden: Werte hier eintragen, sie gelten dann für alle Bauteile dieses Typs.' : ''}</p>
      {Object.keys(own).length > 0 && <button className="link" onClick={() => { const l = { ...lib }; delete l[r.key]; setLib(l) }}>Eigene Werte zurücksetzen</button>}

      <h3>Datenblatt</h3>
      <PartSheet f={f} />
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
