// Werkzeuge der 3D-Ansicht: Röntgenbild, Lagen auseinanderziehen, Messen, Sperrbereiche, Bauteile abblenden, Beschriften,
// Bestücken Schritt für Schritt und Bilder. Eine schmale Leiste links, daneben je eingeschaltetem Werkzeug eine Karte.
//
// Einbau neben der Ansichtsleiste, innerhalb von .stage:
//   <ViewTools key={proj} viewer={viewer.current} board={board} viewRev={viewRev} pkgs={pkgs} selected={selected} onSelect={setSelected}
//     onSave={(name, dataUrl) => saveFile(name, dataUrl, true)} />
// Beim Entfernen (anderer Arbeitsschritt) schaltet sie alles wieder aus.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Board, Side } from '@core/model'
import type { PkgInfo } from '@core/packages'
import { layerRole, stackupOf } from '@core/stackup'
import type { Measurement, SnapPoint, Tag, Viewer } from './three/viewer'
import { keepoutKinds } from './three/keepout'
import { cuName } from './three/layers'
import { measureText, mm } from './three/measure'
import { populationSteps, stepTitle } from './three/populate'
import { copperColor } from './palette'

export interface ViewToolsProps {
  viewer: Viewer | undefined
  board: Board
  /** zählt jeden Neuaufbau der 3D-Platine hoch – danach werden die eingeschalteten Werkzeuge neu gesetzt */
  viewRev: number
  pkgs?: Map<string, PkgInfo>
  selected?: string | null
  onSelect?: (ref: string | null) => void
  /** Echte Modelle und Ersatzdarstellungen (modelRows.standCount); on: echte Modelle eingeschaltet, only: nur Ersatzdarstellungen hervorheben */
  models?: { real: number; stand: number; load: number; text: string; on: boolean; only: boolean; setOnly: (on: boolean) => void } | null
  /** Bild sichern: Dateiname und PNG als Daten-URL */
  onSave: (name: string, dataUrl: string) => unknown
}

type ToolId = 'xray' | 'explode' | 'measure' | 'keep' | 'dim' | 'tags' | 'pop' | 'pic'
const TOOLS: { id: ToolId; label: string; tip: string; icon: ReactNode }[] = [
  { id: 'xray', label: 'Röntgenbild', tip: 'Röntgenbild: Trägermaterial durchsichtig, Kupferlagen und Vias sichtbar', icon: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" strokeDasharray="3 2.3" /><path d="M7 9.5h4.5l3 5H17" /><circle cx="7" cy="14.5" r="1.4" /><circle cx="17" cy="9.5" r="1.4" /></> },
  { id: 'explode', label: 'Lagen auseinander', tip: 'Lagen auseinanderziehen: Lack, Kupfer und Träger einzeln', icon: <><path d="M4 6.5L12 3l8 3.5L12 10z" /><path d="M4 12l8 3.5 8-3.5M4 17.5l8 3.5 8-3.5" /></> },
  { id: 'measure', label: 'Messen', tip: 'Messen: zwei Punkte anklicken (Pads, Bohrungen, Ecken, Kanten, Bauteile)', icon: <><path d="M3.5 15.5l12-12 5 5-12 12z" /><path d="M7 12l2 2M10 9l3 3M13 6l2 2" /></> },
  { id: 'keep', label: 'Sperrbereiche', tip: 'Sperrbereiche: Wo sind Leiterbahnen, Vias, Kupfer oder Bauteile verboten?', icon: <><circle cx="12" cy="12" r="8.5" /><path d="M6 18L18 6" /></> },
  { id: 'dim', label: 'Bauteile abblenden', tip: 'Bauteile durchscheinend zeigen: Leiterbahnen darunter werden sichtbar', icon: <><rect x="6" y="7" width="12" height="10" rx="1.5" strokeDasharray="2.6 2.2" /><path d="M3 10h3M3 14h3M18 10h3M18 14h3" /></> },
  { id: 'tags', label: 'Beschriften', tip: 'Schilder an den Bauteilen: Bezeichner und Wert', icon: <><path d="M4 4.5h7l9 9-6.5 6.5-9.5-9.5z" /><path d="M8 8.5h0" /></> },
  { id: 'pop', label: 'Bestücken', tip: 'Bestücken Schritt für Schritt: welches Teil kommt wann wohin?', icon: <><rect x="7" y="11" width="10" height="6" rx="1" /><path d="M4 14h3M17 14h3M12 2.5v5.5M9.5 5.8L12 8.3l2.5-2.5" /><path d="M3 20.5h18" /></> },
  { id: 'pic', label: 'Bild speichern', tip: 'Bild der Ansicht in hoher Auflösung', icon: <><path d="M4 8h3.2l1.6-2.5h6.4L16.8 8H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13.2" r="3.4" /></> }
]
const Glyph = ({ children }: { children: ReactNode }) => <svg className="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{children}</svg>

const CSS = `
.vtools { position: absolute; left: 14px; z-index: 3; display: flex; flex-direction: column; gap: 2px; padding: 4px; background: var(--vp-bar); backdrop-filter: blur(8px); border: 1px solid var(--line); border-radius: 10px; }
.vtstand { position: absolute; right: 14px; bottom: 14px; z-index: 3; max-width: calc(100% - 28px); display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 6px 10px; font-size: 12.5px; background: var(--vp-bar); backdrop-filter: blur(8px); border: 1px solid var(--line); border-radius: 10px; }
.vtstand i { display: inline-block; width: 11px; height: 11px; margin-right: 6px; vertical-align: -1px; border: 1.5px solid #e08a3c; background: #e08a3c40; border-radius: 2px; }
.vtstand label { display: flex; align-items: center; gap: 6px; cursor: pointer; } .vtstand input { margin: 0; }
.vtcard p.warnline { color: var(--warn, #c77700); }
.vtools button { width: 34px; height: 33px; padding: 0; border: none; background: transparent; display: grid; place-items: center; border-radius: 8px; color: var(--text); }
.vtools button:hover:not(:disabled) { background: var(--hover2); }
.vtools button .ico { width: 20px; height: 20px; stroke-width: 1.6; }
.vtools button.on, .vtools button.on:hover:not(:disabled) { background: var(--accent); color: var(--accent-ink); }
.vtools button:disabled { opacity: .32; }
.vtcards { position: absolute; z-index: 3; width: 272px; max-width: calc(100% - 78px); display: flex; flex-direction: column; gap: 8px; overflow-y: auto; overscroll-behavior: contain; pointer-events: none; }
.vtcards::-webkit-scrollbar { width: 6px; }
.vtcard { pointer-events: auto; flex: none; background: var(--vp-bar); backdrop-filter: blur(8px); border: 1px solid var(--line); border-radius: 10px; padding: 7px 10px 10px; font-size: 12.5px; line-height: 1.45; }
.vtcard h4 { margin: 0; font-size: 12.5px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.vtcard h4 + * { margin-top: 6px; }
.vtcard h4 .grow { flex: 1; }
.vtcard h4 button { width: 22px; height: 22px; padding: 0; border: none; background: transparent; color: var(--dim); display: grid; place-items: center; border-radius: 6px; }
.vtcard h4 button:hover { color: var(--text); background: var(--hover2); }
.vtcard h4 button .ico { width: 13px; height: 13px; }
.vtcard p { margin: 4px 0; color: var(--dim); }
.vtcard label.ln, .vtcard .ln { display: flex; align-items: center; gap: 7px; padding: 2px 0; }
.vtcard label.ln { cursor: pointer; }
.vtcard .ln input[type=checkbox], .vtcard .ln input[type=radio] { margin: 0; flex: none; }
.vtcard .ln input[type=range] { flex: 1; min-width: 60px; }
.vtcard .ln i { width: 12px; height: 12px; border-radius: 3px; flex: none; box-shadow: inset 0 0 0 1px #0003; }
.vtcard .ln i.hatch { background: repeating-linear-gradient(45deg, var(--c) 0 2px, color-mix(in srgb, var(--c) 35%, transparent) 2px 5px); box-shadow: 0 0 0 1px var(--c); }
.vtcard .ln small { color: var(--dim); margin-left: auto; text-align: right; }
.vtcard .ln b { font-variant-numeric: tabular-nums; min-width: 38px; text-align: right; font-weight: 600; }
.vtcard .seg { margin: 4px 0; }
.vtcard .seg button { padding: 4px 6px; font-size: 12px; }
.vtcard .btns { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
.vtcard .btns button { padding: 4px 10px; font-size: 12px; }
.vtcard .big { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: .2px; margin: 2px 0; }
.vtcard table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.vtcard td { padding: 1px 0; vertical-align: top; }
.vtcard td:first-child { color: var(--dim); padding-right: 10px; white-space: nowrap; }
.vtcard .refs { display: flex; flex-wrap: wrap; gap: 4px; max-height: 92px; overflow: auto; margin: 6px 0; }
.vtcard .refs button { padding: 1px 7px; font-size: 11.5px; border-radius: 6px; }
.vtcard .prog { height: 4px; border-radius: 2px; background: var(--line); overflow: hidden; margin: 6px 0; }
.vtcard .prog i { display: block; height: 100%; background: var(--accent); }
.vtcard .src { font-size: 11px; color: var(--dim); }
.vtools.low { flex-direction: row; flex-wrap: wrap; max-width: calc(100% - 28px); }
/* schmales Fenster: Karten unten über die ganze Breite, die Platine rückt darüber */
.vtcards .vtstand { position: static; flex: none; max-width: none; pointer-events: auto; }
.vtcards.under { width: auto; max-width: 460px; right: 14px; bottom: 14px; }
/* niedriges Fenster: Karten rechts über die volle Höhe */
.vtcards.beside { right: 14px; top: 14px; }
`

/** Höhe der Ansichtsleiste und Größe der Bühne beobachten: Die Leiste bricht in schmalen Fenstern in mehrere Zeilen um */
function useStage(box: { current: HTMLDivElement | null }) {
  const [s, set] = useState({ top: 62, w: 1200, h: 800 })
  useEffect(() => {
    const stage = box.current?.closest('.stage') ?? box.current?.parentElement
    if (!stage || typeof ResizeObserver === 'undefined') return
    const bar = stage.querySelector<HTMLElement>(':scope > .viewbar')
    const on = () => { const n = { top: bar ? bar.offsetTop + bar.offsetHeight + 8 : 14, w: stage.clientWidth, h: stage.clientHeight }; set(o => o.top === n.top && o.w === n.w && o.h === n.h ? o : n) }
    const ro = new ResizeObserver(on)
    ro.observe(stage); if (bar) ro.observe(bar)
    on()
    return () => ro.disconnect()
  }, [box])
  return s
}
const toDataUrl = (b: Blob) => new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => fail(r.error); r.readAsDataURL(b) })
/** Röntgenbild und Lagenauszug teilen sich eine Karte */
const cardOf = (id: ToolId) => id === 'xray' || id === 'explode' ? 'layers' : id
const pct = (v: number) => `${Math.round(v * 100)} %`

export function ViewTools({ viewer, board, viewRev, pkgs, selected, onSelect, onSave, models }: ViewToolsProps) {
  const root = useRef<HTMLDivElement>(null), stage = useStage(root)
  const [xray, setXray] = useState(false)
  const [explode, setExplode] = useState(0)
  /** ausgeblendete Kupferlagen */
  const [off, setOff] = useState<string[]>([])
  const [vias, setVias] = useState(true)
  const [meas, setMeas] = useState(false)
  const [m, setM] = useState<{ m: Measurement | null; first: SnapPoint | null }>({ m: null, first: null })
  const [copied, setCopied] = useState(false)
  const [keep, setKeep] = useState(false)
  const [keepOff, setKeepOff] = useState<string[]>([])
  const [dim, setDim] = useState<number | null>(null)
  const [dimSel, setDimSel] = useState(true)
  const [tags, setTags] = useState<'' | 'ref' | 'value' | 'both'>('')
  const [count, setCount] = useState({ shown: 0, total: 0 })
  const [step, setStep] = useState<number | null>(null)
  const [play, setPlay] = useState(false)
  const [pic, setPic] = useState(false)
  const [scale, setScale] = useState(2)
  const [white, setWhite] = useState(false)
  const [crop, setCrop] = useState(true)
  /** zugeklappte Karten: Das Werkzeug bleibt an, die Platine ist frei */
  const [folded, setFolded] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const kinds = useMemo(() => keepoutKinds(board), [board])
  const steps = useMemo(() => step === null ? [] : populationSteps(board, pkgs), [board, pkgs, step === null]) // eslint-disable-line react-hooks/exhaustive-deps
  const layers = board.copperLayers, stack = useMemo(() => stackupOf(board), [board])

  // ---------- Zustand auf die Ansicht übertragen (auch nach jedem Neuaufbau der Platine) ----------
  const shown = useMemo(() => off.length ? layers.filter(l => !off.includes(l)) : null, [layers, off])
  useEffect(() => { viewer?.setXray(xray, { layers: shown, vias }) }, [viewer, viewRev, xray, shown, vias])
  useEffect(() => { viewer?.setExplode(explode) }, [viewer, viewRev, explode])
  useEffect(() => { viewer?.setKeepouts(keep, kinds.filter(k => !keepOff.includes(k.key)).map(k => k.key)) }, [viewer, viewRev, keep, kinds, keepOff])
  // Sperrbereiche liegen oft unter Bauteilen: Sie werden dafür von selbst abgeblendet, solange nichts anderes eingestellt ist
  const dimNow = dim ?? (keep ? 0.35 : null)
  useEffect(() => { viewer?.setDim(dimNow, dimSel && selected ? [selected] : []) }, [viewer, viewRev, dimNow, dimSel, selected])
  useEffect(() => { viewer?.setPopulation(step === null ? null : steps.map(s => s.refs), step ?? 0) }, [viewer, viewRev, step, steps])
  useEffect(() => { viewer?.setMeasure(meas, (x, first) => { setCopied(false); setM({ m: x, first: first ?? null }) }); if (!meas) setM({ m: null, first: null }) }, [viewer, meas])
  useEffect(() => {
    if (!viewer) return
    viewer.onTagCount = setCount
    const list: Tag[] = !tags ? [] : board.footprints.filter(f => f.ref && !f.dnp && (tags === 'ref' || f.value)).map(f => ({ f, a: size(f.pads) })).sort((a, b) => b.a - a.a).slice(0, 160)
      .map(({ f }) => ({ ref: f.ref, text: tags === 'ref' ? f.ref : tags === 'value' ? f.value : `${f.ref}  ${f.value}`, near: true }))
    viewer.setTags(list)
    return () => { viewer.onTagCount = () => {} }
  }, [viewer, viewRev, tags, board])
  // Beim Verlassen der Ansicht alles ausschalten
  useEffect(() => () => { if (!viewer) return; viewer.setMeasure(false); viewer.setXray(false, { layers: null, vias: true }); viewer.setExplode(0); viewer.setKeepouts(false); viewer.setDim(null); viewer.setPopulation(null); viewer.setTags([]) }, [viewer])

  // Esc: erst das Maß löschen, dann das Messen beenden
  useEffect(() => {
    if (!meas) return
    const on = (e: KeyboardEvent) => { if (e.key !== 'Escape' || e.defaultPrevented) return; if (m.m || m.first) viewer?.clearMeasure(); else setMeas(false) }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [meas, m, viewer])
  // Abspielen: alle 1,4 Sekunden ein Schritt
  useEffect(() => {
    if (!play || step === null) return
    const t = setTimeout(() => { if (step + 1 >= steps.length) setPlay(false); else goStep(step + 1) }, 1400)
    return () => clearTimeout(t)
  }, [play, step, steps]) // eslint-disable-line react-hooks/exhaustive-deps

  const tilt = useCallback(() => { if (viewer && viewer.facing()) viewer.view('iso') }, [viewer])
  const goStep = (i: number) => {
    const from = step === null ? undefined : steps[step]?.side, to = steps[i]?.side
    setStep(i)
    // Seite wechselt: Platine wenden, aber einen selbst gewählten Blick auf dieselbe Seite nicht verstellen
    if (to && from !== to) viewer?.view(to as Side)
  }
  // Platz der Karten: neben der Leiste; in niedrigen Fenstern rechts, in schmalen unten
  const low = stage.h < 420, place = low ? (stage.w >= 600 ? 'beside' : 'under') : stage.w < 700 || stage.w <= 860 && stage.h > stage.w ? 'under' : 'left', narrow = place === 'under'
  const on: Record<ToolId, boolean> = { xray, explode: explode > 0, measure: meas, keep, dim: dim !== null, tags: !!tags, pop: step !== null, pic }
  const toggle = (id: ToolId) => {
    const v = !on[id]
    if (id === 'xray') setXray(v)
    if (id === 'explode') { setExplode(v ? 0.7 : 0); if (v) tilt() }
    if (id === 'measure') setMeas(v)
    if (id === 'keep') setKeep(v)
    if (id === 'dim') setDim(v ? 0.25 : null)
    if (id === 'tags') setTags(v ? 'ref' : '')
    if (id === 'pop') { setPlay(false); setStep(v ? 0 : null); if (v) viewer?.view('top') }
    if (id === 'pic') { setPic(v); setMsg('') }
    // schmales Fenster: nur die neue Karte aufgeklappt, sonst bleibt von der Platine nichts zu sehen
    const c = cardOf(id)
    setFolded(f => v && narrow ? TOOLS.map(t => cardOf(t.id)).filter(x => x !== c) : f.filter(x => x !== c))
  }
  const save = async () => {
    if (!viewer || busy) return
    setBusy(true); setMsg('')
    try {
      const blob = await viewer.picture({ scale, background: white ? 'white' : 'transparent', crop })
      const ok = await onSave(`${board.name || 'Platine'}${scale > 1 ? `_${scale}x` : ''}.png`, await toDataUrl(blob))
      if (ok !== false) setMsg('Gespeichert.')
    } catch (e) { setMsg('Bild konnte nicht gespeichert werden: ' + (e as Error).message) } finally { setBusy(false) }
  }
  const copy = () => { if (!m.m) return; void navigator.clipboard?.writeText(measureText(m.m)).then(() => setCopied(true), () => setCopied(false)) }

  const card = (id: string, title: string, body: ReactNode, close: () => void) => (
    <section className="vtcard" key={id} aria-label={title}>
      <h4>{title}<span className="grow" />
        <button onClick={() => setFolded(f => f.includes(id) ? f.filter(x => x !== id) : [...f, id])} aria-expanded={!folded.includes(id)} aria-label={folded.includes(id) ? `${title} aufklappen` : `${title} zuklappen`} title={folded.includes(id) ? 'Aufklappen' : 'Zuklappen (das Werkzeug bleibt an)'}><Glyph><path d={folded.includes(id) ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'} /></Glyph></button>
        <button onClick={close} aria-label={`${title} beenden`} title="Beenden"><Glyph><path d="M6 6l12 12M18 6L6 18" /></Glyph></button></h4>
      {!folded.includes(id) && body}
    </section>
  )
  const cards = Object.entries(on).some(([, v]) => v)
  // Karten verdecken einen Streifen am Rand: Die Platine rückt daneben, solange der Nutzer die Ansicht nicht selbst gedreht hat
  useEffect(() => { viewer?.refit() }, [viewer, cards, place, narrow && Object.values(on).join() + folded.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const cv = viewer?.renderer.domElement
  const s = step === null ? undefined : steps[step]

  /** Schild „12 echte Modelle · 3 Ersatzdarstellungen“: unten rechts, in schmalen und niedrigen Fenstern über den Karten statt darunter verdeckt */
  const sign = models && <div className="vtstand" role="status" data-inset="b" data-help="auto-models">
    {models.on ? <><span>{models.stand > 0 && <i />}{models.text}</span>{models.stand > 0 && <label><input type="checkbox" checked={models.only} onChange={e => models.setOnly(e.target.checked)} />Nur Ersatzdarstellungen hervorheben</label>}</> : <span>Alle Bauteile gezeichnet (nicht maßgetreu)</span>}
  </div>

  return <>
    <style>{CSS}</style>
    <div ref={root} className={low ? 'vtools low' : 'vtools'} style={{ top: stage.top }} data-inset={low ? 't' : 'l'} data-help="view" role="toolbar" aria-label="Werkzeuge der 3D-Ansicht" aria-orientation={low ? 'horizontal' : 'vertical'}>
      {TOOLS.map(t => {
        const none = t.id === 'keep' && !kinds.length
        return <button key={t.id} className={on[t.id] ? 'on' : ''} aria-pressed={on[t.id]} aria-label={t.label} disabled={none} title={none ? 'Diese Platine hat keine Sperrbereiche.' : t.tip} onClick={() => toggle(t.id)}><Glyph>{t.icon}</Glyph></button>
      })}
    </div>
    {!(cards && place !== 'left') && sign}
    {cards && <div className={'vtcards ' + place} data-inset={place === 'under' ? 'b' : place === 'beside' ? 'r' : 'l'}
      style={place === 'under' ? { left: low ? 14 : 64, maxHeight: Math.max(110, stage.h * 0.44) } : place === 'beside' ? { maxHeight: stage.h - 28 } : { left: 64, top: stage.top, maxHeight: Math.max(120, stage.h - stage.top - 14) }}>
      {place !== 'left' && sign}
      {(xray || explode > 0) && card('layers', 'Lagen', <>
        <label className="ln"><input type="checkbox" checked={xray} onChange={e => setXray(e.target.checked)} />Durchsichtig (Röntgenbild)</label>
        <label className="ln">Auseinander<input type="range" min={0} max={1} step={0.02} value={explode} onChange={e => { const v = +e.target.value; if (!explode && v) tilt(); setExplode(v) }} aria-label="Lagen auseinanderziehen" /><b>{pct(explode)}</b></label>
        {layers.map(l => <label key={l} className="ln"><input type="checkbox" checked={!off.includes(l)} onChange={e => setOff(o => e.target.checked ? o.filter(x => x !== l) : [...o, l])} /><i style={{ background: xray ? copperColor(l, layers) : '#d98f5c' }} />{cuName(l)}<small>{layerRole(board, l).role}</small></label>)}
        <label className="ln"><input type="checkbox" checked={vias} onChange={e => setVias(e.target.checked)} /><i style={{ background: '#e9c46a' }} />Vias und Hülsen</label>
        {layers.length > 1 && <div className="btns"><button onClick={() => setOff([])} disabled={!off.length}>Alle</button>{layers.length > 2 && <button onClick={() => setOff([layers[0], layers[layers.length - 1]])}>Nur innen</button>}</div>}
        <div className="src">Lagenaufbau: {stack.name}{stack.assumed ? ' (angenommen, nicht aus der Datei)' : ''}{board.vias.some(v => v.span) ? ' · violette Hülsen: Sacklöcher und verdeckte Vias' : ''}</div>
      </>, () => { setXray(false); setExplode(0) })}

      {meas && card('measure', 'Messen', m.m ? <>
        <div className="big">{mm(m.m.dist)}</div>
        <table><tbody>
          <tr><td>waagerecht (dx)</td><td>{mm(Math.abs(m.m.dx))}</td></tr>
          <tr><td>senkrecht (dy)</td><td>{mm(Math.abs(m.m.dy))}</td></tr>
          <tr><td>von</td><td>{m.m.a.text}</td></tr><tr><td>nach</td><td>{m.m.b.text}</td></tr>
          {[m.m.a, m.m.b].filter((p, i, l) => p.kind === 'part' && l.findIndex(q => q.ref === p.ref) === i).map((p, i) => <tr key={i}><td>Bauhöhe {p.ref}</td><td>{mm(p.h)}<div className="src">{p.hSrc}</div></td></tr>)}
          {m.m.a.side !== m.m.b.side && <tr><td>Hinweis</td><td>Die Punkte liegen auf verschiedenen Seiten; gemessen ist in der Platinenebene.</td></tr>}
        </tbody></table>
        <div className="btns"><button onClick={copy}>{copied ? 'Kopiert' : 'Kopieren'}</button><button onClick={() => viewer?.clearMeasure()}>Neu messen</button></div>
      </> : <>
        <p>{m.first ? `Von: ${m.first.text}${m.first.kind === 'part' ? ` (Bauhöhe ${mm(m.first.h)}, ${m.first.hSrc})` : ''}. Jetzt den zweiten Punkt anklicken.` : 'Ersten Punkt anklicken. Pad-Mitten, Bohrungen, Vias, Ecken und Kanten werden gefangen, auf einem Bauteil dessen Höhe.'}</p>
        <p className="src">Umschalt gedrückt: durch Bauteile hindurch messen. Esc: abbrechen.</p>
      </>, () => setMeas(false))}

      {keep && card('keep', 'Sperrbereiche', <>
        {kinds.map(k => <label key={k.key} className="ln" style={{ alignItems: 'flex-start' }}><input type="checkbox" style={{ marginTop: 3 }} checked={!keepOff.includes(k.key)} onChange={e => setKeepOff(o => e.target.checked ? o.filter(x => x !== k.key) : [...o, k.key])} />
          <i className="hatch" style={{ ['--c' as string]: k.color, marginTop: 3 }} /><span>{k.text}<div className="src">{k.count} {k.count === 1 ? 'Bereich' : 'Bereiche'} · {k.where}</div></span></label>)}
        <p className="src">Gestrichelter Rand: gilt nur auf Innenlagen.{dim === null ? ' Bauteile sind abgeblendet, damit nichts verdeckt ist.' : ''}</p>
      </>, () => setKeep(false))}

      {dim !== null && card('dim', 'Bauteile abblenden', <>
        <label className="ln">Deckkraft<input type="range" min={0} max={0.9} step={0.05} value={dim} onChange={e => setDim(+e.target.value)} aria-label="Deckkraft der Bauteile" /><b>{pct(dim)}</b></label>
        <label className="ln"><input type="checkbox" checked={dimSel} onChange={e => setDimSel(e.target.checked)} />Gewähltes Bauteil voll zeigen{selected ? ` (${selected})` : ''}</label>
      </>, () => setDim(null))}

      {tags && card('tags', 'Beschriften', <>
        <div className="seg" role="group">{([['ref', 'Bezeichner'], ['value', 'Wert'], ['both', 'Beides']] as const).map(([k, l]) => <button key={k} className={tags === k ? 'on' : ''} aria-pressed={tags === k} onClick={() => setTags(k)}>{l}</button>)}</div>
        <p className="src">{count.shown} von {count.total} Schildern gezeigt, große Teile zuerst.{count.shown < count.total ? ' Für mehr näher heranzoomen.' : ''}</p>
      </>, () => setTags(''))}

      {step !== null && card('pop', 'Bestücken', s ? <>
        <div className="prog"><i style={{ width: `${(step + 1) / steps.length * 100}%` }} /></div>
        <div className="ln"><span>Schritt {step + 1} von {steps.length}</span><small>{s.side === 'top' ? 'Oberseite' : 'Unterseite'} · {s.tht ? 'bedrahtet' : 'SMD'}</small></div>
        <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{stepTitle(s)}</div>
        <div className="refs">{s.refs.map(r => <button key={r} className={selected === r ? 'on' : ''} onClick={() => onSelect?.(r)} title={`${r} auswählen`}>{r}</button>)}</div>
        <label className="ln"><input type="range" min={0} max={steps.length - 1} value={step} onChange={e => { setPlay(false); goStep(+e.target.value) }} aria-label="Bestückungsschritt" /></label>
        <div className="btns"><button disabled={step === 0} onClick={() => { setPlay(false); goStep(step - 1) }}>Zurück</button><button className="primary" disabled={step + 1 >= steps.length} onClick={() => { setPlay(false); goStep(step + 1) }}>Weiter</button><button onClick={() => { if (!play && step + 1 >= steps.length) goStep(0); setPlay(p => !p) }}>{play ? 'Anhalten' : 'Abspielen'}</button></div>
        <p className="src">Reihenfolge zum Löten von Hand: flache SMD-Teile zuerst, bedrahtete zuletzt.</p>
      </> : <p>Auf dieser Platine gibt es nichts zu bestücken.</p>, () => { setPlay(false); setStep(null) })}

      {pic && card('pic', 'Bild speichern', <>
        <div className="seg" role="group" aria-label="Größe">{[1, 2, 4].map(k => <button key={k} className={scale === k ? 'on' : ''} aria-pressed={scale === k} onClick={() => setScale(k)}>{k}-fach</button>)}</div>
        <div className="seg" role="group" aria-label="Hintergrund"><button className={white ? '' : 'on'} aria-pressed={!white} onClick={() => setWhite(false)}>Durchsichtig</button><button className={white ? 'on' : ''} aria-pressed={white} onClick={() => setWhite(true)}>Weiß</button></div>
        <label className="ln"><input type="checkbox" checked={crop} onChange={e => setCrop(e.target.checked)} />Leeren Rand abschneiden</label>
        <p className="src">{cv ? `Bis ${Math.round(cv.clientWidth * scale)} × ${Math.round(cv.clientHeight * scale)} Bildpunkte. ` : ''}Schilder und Maße kommen mit aufs Bild.</p>
        {models && (!models.on || models.stand > 0 || models.load > 0) && <p className="warnline">{!models.on ? 'Alle Bauteile sind nur gezeichnet, nicht maßgetreu.' : [models.stand ? `${models.stand === 1 ? 'Ein Bauteil ist' : `${models.stand} Bauteile sind`} nur Ersatzdarstellung und nicht maßgetreu.` : '', models.load ? `${models.load} ${models.load === 1 ? 'Modell lädt' : 'Modelle laden'} noch.` : ''].filter(Boolean).join(' ')}</p>}
        <div className="btns"><button className="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Wird gezeichnet …' : 'PNG speichern'}</button></div>
        {msg && <p className="src" role="status">{msg}</p>}
      </>, () => setPic(false))}
    </div>}
  </>
}

/** Fläche, die ein Bauteil auf der Platine einnimmt (Hüllrechteck der Pads) – große Teile bekommen ihr Schild zuerst */
function size(pads: { local: { x: number; y: number }; size: { x: number; y: number } }[]): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of pads) { const r = Math.max(p.size.x, p.size.y) / 2; x0 = Math.min(x0, p.local.x - r); x1 = Math.max(x1, p.local.x + r); y0 = Math.min(y0, p.local.y - r); y1 = Math.max(y1, p.local.y + r) }
  return pads.length ? (x1 - x0) * (y1 - y0) : 0
}
