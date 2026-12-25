// Strom & Wärme → „Messung gegen Rechnung": Messpunkte erfassen, mit der Rechnung vergleichen, Kalibrierung vorschlagen,
// Wärmebild als ausgerichteten Hintergrund zeigen (ohne Temperaturen aus Farben zu raten).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Vec2 } from '@core/model'
import type { ThermalResult } from '@core/thermal/solver'
import {
  boardCorners, compareMeasurements, reading, imageTransform, pointLabel, surfaceHint, CALIB_DEFAULT, CALIB_LABEL, SURFACE_LABEL,
  type CalibKey, type CalibResult, type ThermalImage, type ThermalMeasureState, type ThermalPoint
} from '@core/thermal/measure'
import { Modal } from './layerDialog'
import { CORNER_NAMES, deNum, parseDe } from './numText'
import { fmt, refSort } from './util'
import './thermalMeasurePanel.css'

const LVL = { ok: 'ok', warn: 'warn', error: 'error', none: 'info' } as const
const nowText = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` }
const sgn = (v: number, d = 1) => `${v > 0 ? '+' : ''}${fmt(v, d)}`

interface Draft { method: 'camera' | 'contact'; kind: 'part' | 'point'; ref: string; x: string; y: string; side: 'top' | 'bottom'; target: 'case' | 'board'; t: string; ambient: string; minutes: string; when: string; condition: string; current: string; emissivity: string; surface: NonNullable<ThermalPoint['surface']> }

export function ThermalMeasurePanel({ board, result, simAmbient, onChange, calibrate, selected }: {
  board: Board; result: ThermalResult | null; simAmbient: number
  onChange: (b: Board) => void
  /** Kalibrierung im Hintergrund rechnen (Worker) */
  calibrate: (points: ThermalPoint[], onProgress: (f: number) => void, signal: AbortSignal) => Promise<CalibResult>
  selected: string | null
}) {
  const st: ThermalMeasureState = board.thermalMeasure ?? { points: [] }
  const set = (next: ThermalMeasureState) => onChange({ ...board, thermalMeasure: next.points.length || next.image || next.calib ? next : undefined })
  const refs = useMemo(() => board.footprints.filter(f => f.ref).map(f => f.ref).sort(refSort), [board])
  const last = st.points[st.points.length - 1]
  const empty = (): Draft => ({ method: last?.method ?? 'camera', kind: 'part', ref: selected && refs.includes(selected) ? selected : '', x: '', y: '', side: 'top', target: 'case', t: '', ambient: deNum(last?.ambient ?? simAmbient), minutes: last?.minutes !== undefined ? String(last.minutes) : '', when: nowText(), condition: last?.condition ?? '', current: '', emissivity: last?.emissivity !== undefined ? String(last.emissivity) : '0.95', surface: 'case' })
  const [d, setD] = useState<Draft>(empty)
  /** Fortschritt der Kalibrierung, null = keine läuft */
  const [busy, setBusy] = useState<number | null>(null)
  const job = useRef<AbortController | null>(null)
  const [prop, setProp] = useState<CalibResult | null>(null)
  const [err, setErr] = useState('')
  const [imgOpen, setImgOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const cmp = useMemo(() => result && st.points.length ? compareMeasurements(board, result, st.points, simAmbient) : null, [board, result, st.points, simAmbient])

  // Andere Messpunkte oder eine andere Rechnung: Ein laufender oder gezeigter Vorschlag gehört nicht mehr dazu
  useEffect(() => { setProp(null); return () => { if (job.current) { job.current.abort(); job.current = null; setBusy(null); setErr('Kalibrierung abgebrochen: Messpunkte oder Rechnung haben sich geändert.') } } }, [st.points, result])
  const num = parseDe
  const addPoint = (extra?: Partial<ThermalPoint>) => {
    const t = num(d.t), amb = num(d.ambient)
    if (t === undefined || amb === undefined) { setErr('Gemessene Temperatur und Umgebung als Zahl eintragen, z. B. 54,2.'); return }
    const wrong = ([['Betriebsdauer', d.minutes], ['Strom', d.current], ['Emissionsgrad', d.method === 'camera' ? d.emissivity : '']] as const).find(([, v]) => v.trim() && num(v) === undefined)
    if (wrong) { setErr(`${wrong[0]}: „${wrong[1]}“ ist keine Zahl.`); return }
    const p: ThermalPoint = { id: `m${Date.now().toString(36)}`, side: d.side, t, ambient: amb, method: d.method, ...(d.method === 'camera' ? { surface: d.surface } : {}), ...extra }
    if (!extra?.ref && !extra?.at) {
      if (d.kind === 'part') { if (!d.ref) { setErr('Bauteil wählen.'); return } p.ref = d.ref; if (d.target === 'board') p.target = 'board' }
      else { const x = num(d.x), y = num(d.y); if (x === undefined || y === undefined) { setErr('x und y in mm eintragen (oder im Wärmebild anklicken).'); return } p.at = { x, y } }
    }
    const mi = num(d.minutes); if (mi !== undefined && mi >= 0) p.minutes = mi
    const cu = num(d.current); if (cu !== undefined) p.current = cu
    const em = num(d.emissivity)
    if (d.method === 'camera' && em !== undefined) { if (!(em > 0 && em <= 1)) { setErr('Der Emissionsgrad liegt zwischen 0 und 1, üblich sind 0,95.'); return } p.emissivity = em }
    if (d.when.trim()) p.when = d.when.trim()
    if (d.condition.trim()) p.condition = d.condition.trim()
    setErr(''); set({ ...st, points: [...st.points, p] }); setD({ ...empty(), t: '' }); setProp(null)
  }
  const remove = (id: string) => { set({ ...st, points: st.points.filter(p => p.id !== id) }); setProp(null) }
  const runCal = async () => {
    const c = job.current = new AbortController()
    setBusy(0); setErr(''); setProp(null)
    try { const r = await calibrate(st.points, f => { if (job.current === c) setBusy(f) }, c.signal); if (job.current === c) setProp(r) }
    catch (e) { if (job.current === c) setErr('Kalibrierung fehlgeschlagen: ' + (e as Error).message) }
    if (job.current === c) { job.current = null; setBusy(null) }
  }
  const stopCal = () => { const c = job.current; job.current = null; c?.abort(); setBusy(null) }
  const apply = () => {
    if (!prop) return
    set({ ...st, calib: { ...prop.params, n: prop.before.n, at: new Date().toISOString(), rmsBefore: prop.before.rms, rmsAfter: prop.after.rms } })
    setProp(null)
  }
  const loadImage = (file: File) => {
    const rd = new FileReader()
    rd.onload = () => {
      const img = new Image()
      img.onload = () => {
        // verkleinern (höchstens 1600 px), damit das Projekt nicht unnötig wächst
        const k = Math.min(1, 1600 / Math.max(img.width, img.height))
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
        const im: ThermalImage = { name: file.name, data: c.toDataURL('image/jpeg', 0.88), w: c.width, h: c.height, side: 'top', pts: [] }
        set({ ...st, image: im }); setImgOpen(true)
      }
      img.src = rd.result as string
    }
    rd.readAsDataURL(file)
  }
  const cam = d.method === 'camera'
  const hint = cam ? surfaceHint({ id: '', side: d.side, t: 0, ambient: 0, surface: d.surface, emissivity: num(d.emissivity) }) : undefined
  // Was die Anzeige bedeutet, schon beim Eintippen
  const live = num(d.t) !== undefined && num(d.ambient) !== undefined ? reading({ id: '', side: d.side, t: num(d.t)!, ambient: num(d.ambient)!, method: d.method, surface: d.surface, emissivity: num(d.emissivity), ...(d.kind === 'part' ? { ref: d.ref, target: d.target } : {}) }) : undefined
  const c = st.calib

  return (
    <details className="env measure" data-help="thermal-measure" open={st.points.length > 0 || undefined}>
      <summary>Messung gegen Rechnung <small>{st.points.length ? `${st.points.length} Messpunkt${st.points.length === 1 ? '' : 'e'}` : 'Wärmebildkamera, Thermoelement'}{c ? ` · kalibriert an ${c.n} Messpunkt${c.n === 1 ? '' : 'en'}` : ''}</small></summary>
      <p className="hint">Gemessene Temperaturen der echten Platine eintragen – BoardLab vergleicht sie mit der Rechnung (gerechnete Werte auf die Umgebung der Messung umgerechnet). Am besten eingeschwungen messen (Temperatur ändert sich nicht mehr).</p>
      {c && <div className="hint ok calbadge"><b>Kalibriert an {c.n} Messpunkt{c.n === 1 ? '' : 'en'}</b> ({c.at.slice(0, 10)}): k_z {fmt(c.kz, 3)} W/(m·K) (Standard {fmt(CALIB_DEFAULT.kz, 2)}), Durchsteck-Pad {fmt(c.tht, 2)} (Standard {CALIB_DEFAULT.tht}), Konvektion × {fmt(c.conv, 2)}. Gilt für dieses Projekt, sobald neu gerechnet wird.{' '}
        <button className="link" onClick={() => set({ ...st, calib: undefined })}>Auf Standard zurücksetzen</button></div>}

      <div className="mform">
        <div className="field"><span>Messmittel</span><div className="seg">
          <button className={cam ? 'on' : ''} aria-pressed={cam} title="Misst die Strahlung der Oberfläche: Emissionsgrad und Fläche zählen" onClick={() => setD({ ...d, method: 'camera' })}>Wärmebildkamera</button>
          <button className={cam ? '' : 'on'} aria-pressed={!cam} title="Fühler mit Kontakt zur Oberfläche: kein Emissionsgrad nötig" onClick={() => setD({ ...d, method: 'contact' })}>Thermoelement</button>
        </div></div>
        <div className="seg">
          <button className={d.kind === 'part' ? 'on' : ''} onClick={() => setD({ ...d, kind: 'part', surface: 'case' })}>Bauteil</button>
          <button className={d.kind === 'point' ? 'on' : ''} onClick={() => setD({ ...d, kind: 'point', surface: 'mask' })}>Punkt auf der Platine</button>
        </div>
        {d.kind === 'part' ? <div className="two">
          <label className="field"><span>Bauteil</span><select value={d.ref} onChange={e => setD({ ...d, ref: e.target.value, side: board.footprints.find(f => f.ref === e.target.value)?.side === 'bottom' ? 'bottom' : 'top' })}><option value="">– wählen –</option>{refs.map(r => <option key={r} value={r}>{r}</option>)}</select></label>
          <label className="field"><span>Gemessen auf</span><select value={d.target} onChange={e => setD({ ...d, target: e.target.value as Draft['target'] })}><option value="case">Gehäuse</option><option value="board">Platine daneben</option></select></label>
        </div> : <div className="two">
          <label className="field"><span>x</span><div className="num"><input value={d.x} onChange={e => setD({ ...d, x: e.target.value })} /><em>mm</em></div></label>
          <label className="field"><span>y</span><div className="num"><input value={d.y} onChange={e => setD({ ...d, y: e.target.value })} /><em>mm</em></div></label>
        </div>}
        <div className="two">
          <label className="field"><span>Seite</span><select value={d.side} onChange={e => setD({ ...d, side: e.target.value as Draft['side'] })}><option value="top">oben</option><option value="bottom">unten</option></select></label>
          {cam ? <label className="field"><span>Oberfläche</span><select value={d.surface} onChange={e => setD({ ...d, surface: e.target.value as Draft['surface'] })}>{Object.entries(SURFACE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label> : <span />}
        </div>
        <div className="two">
          <label className="field"><span>Gemessen</span><div className="num"><input value={d.t} placeholder="z. B. 54,2" onChange={e => setD({ ...d, t: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') addPoint() }} /><em>°C</em></div></label>
          <label className="field"><span>Umgebung</span><div className="num"><input value={d.ambient} onChange={e => setD({ ...d, ambient: e.target.value })} /><em>°C</em></div></label>
        </div>
        <div className="two">
          <label className="field" title="Leer = eingeschwungen"><span>Betriebsdauer</span><div className="num"><input value={d.minutes} placeholder="eingeschw." onChange={e => setD({ ...d, minutes: e.target.value })} /><em>min</em></div></label>
          <label className="field"><span>Zeitpunkt</span><input value={d.when} onChange={e => setD({ ...d, when: e.target.value })} /></label>
        </div>
        <div className="two">
          <label className="field"><span>Betrieb</span><input value={d.condition} placeholder="z. B. 12 V, Last 2 A" onChange={e => setD({ ...d, condition: e.target.value })} /></label>
          <label className="field"><span>Strom</span><div className="num"><input value={d.current} onChange={e => setD({ ...d, current: e.target.value })} /><em>A</em></div></label>
        </div>
        {cam && <label className="field" title="An der Kamera eingestellter Emissionsgrad"><span>Emissionsgrad (Kamera)</span><input placeholder="0,95" value={d.emissivity} onChange={e => setD({ ...d, emissivity: e.target.value })} /></label>}
        {live && <p className={live.unfit ? 'hint warn' : 'hint'} aria-live="polite">{live.unfit ? <>Zählt nicht zum Vergleich: {live.unfit}.</> : <>Zählt als <b>{fmt(live.t, 1)} °C ± {fmt(live.u, 1)} K</b>{live.note ? `: ${live.note}` : cam ? '' : ' (Thermoelement Typ K, Klasse 2, guter Kontakt)'}.</>}</p>}
        {hint && !live?.unfit && <p className="hint warn">{hint}</p>}
        <button className="wide" onClick={() => addPoint()}>Messpunkt hinzufügen</button>
        {err && <p className="hint warn">{err}</p>}
      </div>

      <div className="imgrow">
        <input ref={fileRef} type="file" accept="image/png,image/jpeg" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) loadImage(f); e.target.value = '' }} />
        <button onClick={() => fileRef.current?.click()}>{st.image ? 'Anderes Wärmebild …' : 'Wärmebild importieren …'}</button>
        {st.image && <><button onClick={() => setImgOpen(true)}>Wärmebild öffnen{st.image.pts.length ? '' : ' und ausrichten'}</button><button className="link" onClick={() => set({ ...st, image: undefined })}>entfernen</button></>}
      </div>
      <p className="hint">Das Wärmebild liegt nur als Hintergrund über der Platine (ausgerichtet an zwei oder vier Ecken). Temperaturen liest BoardLab daraus nicht ab – ohne die Farbskala der Kamera wäre das geraten. Werte aus dem Bild selbst eintragen; ein Klick ins ausgerichtete Bild setzt den Ort.</p>

      {st.points.length > 0 && <>
        <h3>Vergleich {!result && <small>– erst rechnen</small>}</h3>
        <table className="tbl mtable">
          <thead><tr><th>Messpunkt</th><th title="auf den Emissionsgrad der Fläche umgerechnet, mit Unsicherheit der Messung">gemessen</th><th title="auf die Umgebung der Messung umgerechnet, darunter der Bereich">gerechnet</th><th title="gemessen − gerechnet">Abweichung</th></tr></thead>
          <tbody>{st.points.map(p => {
            const r = cmp?.rows.find(x => x.id === p.id), rd = reading(p), unfit = r?.unfit ?? rd.unfit
            return <tr key={p.id} className={unfit ? 'unfit' : ''} title={[p.minutes === undefined ? 'eingeschwungen gemessen' : '', r?.basis, rd.note, p.condition, p.when, p.current !== undefined ? `${deNum(p.current)} A` : '', p.emissivity !== undefined ? `ε ${deNum(p.emissivity)}` : '', r?.warn].filter(Boolean).join('\n')}>
              <td><b>{pointLabel(p)}</b><button className="link" aria-label={`Messpunkt ${pointLabel(p)} löschen`} title="Messpunkt löschen" onClick={() => remove(p.id)}>✕</button><div className="sub"><span>{p.side === 'top' ? 'oben' : 'unten'}</span><span>{p.method === 'contact' ? 'Fühler' : 'Kamera'}</span>{p.minutes !== undefined && <span>{fmt(p.minutes, 0)} min</span>}</div></td>
              <td>{unfit ? <s>{fmt(p.t, 1)} °C</s> : <>{fmt(rd.t, 1)} °C</>}<div className="sub">{unfit ? 'Anzeige' : `± ${fmt(rd.u, 1)} K`}</div>{!unfit && Math.abs(rd.t - p.t) >= 0.05 && <div className="sub" title="Wert am Gerät, vor der Umrechnung auf den Emissionsgrad">Anz. {fmt(p.t, 1)}</div>}</td>
              <td>{r?.predicted !== undefined ? <>{fmt(r.predicted, 1)} °C{r.lo !== undefined && r.hi !== undefined && <div className="sub">{fmt(r.lo, 0)}–{fmt(r.hi, 0)} °C</div>}</> : r?.why ? <span className="sub">{r.why}</span> : '–'}</td>
              <td>{unfit ? <span className="sub">zählt nicht</span> : r?.dev !== undefined ? <>{sgn(r.dev)} K{r.fits !== undefined && <div className={`sub fit ${r.fits ? 'good' : 'bad'}`}>{r.fits ? 'passt' : 'passt nicht'}</div>}</> : '–'}</td>
            </tr>
          })}</tbody>
        </table>
        {(() => {
          const out = st.points.map(p => ({ p, why: cmp?.rows.find(x => x.id === p.id)?.unfit ?? reading(p).unfit })).filter(x => x.why)
          return out.length > 0 && <div className="advice"><b>{out.length === 1 ? 'Ein Messpunkt zählt nicht' : `${out.length} Messpunkte zählen nicht`}</b>{out.map(x => <div key={x.p.id}>{pointLabel(x.p)}: {x.why}.</div>)}</div>
        })()}
        {cmp && <div className={`finding ${LVL[cmp.verdict.level]}`}><b>Gesamt</b><p>{cmp.verdict.text}</p></div>}
        <p className="hint">Abweichung = gemessen − gerechnet. Am Gehäuse vergleicht BoardLab mit der gerechneten Temperatur seiner Oberseite (Sperrschicht minus ΨJT mal Leistung), „Platine“ und Punkte mit dem Kupfer der gemessenen Seite. „Passt“ heißt: Die Bereiche von Messung und Rechnung überlappen.</p>
        {cmp?.powerScale !== undefined && Math.abs(cmp.powerScale - 1) > 0.1 && <p className="hint">Mit dem {fmt(cmp.powerScale, 2)}-Fachen aller Leistungen träfe die Rechnung die Messung am besten. Vor dem Kalibrieren die Leistungen und Ströme prüfen.</p>}
        <div className="runrow"><button className="wide" disabled={!result || busy !== null || !cmp?.n} title={!result ? 'Erst Strom und Wärme berechnen' : !cmp?.n ? 'Kein Messpunkt zählt zum Vergleich' : 'Mehrere Wärmerechnungen mit veränderten Modellgrößen'} onClick={runCal} data-help="thermal-measure">{busy !== null ? `Kalibriere … ${Math.round(busy * 100)} %` : 'Kalibrierung vorschlagen'}</button>
          {busy !== null && <button onClick={stopCal}>Abbrechen</button>}</div>
      </>}

      {prop && <div className="selcard calprop">
        <div className="big">Vorschlag</div>
        <p className="hint">{prop.note}</p>
        <table className="tbl">
          <thead><tr><th>Größe</th><th title="Wert dieses Projekts vor dem Übernehmen">bisher</th><th title="darunter der Bereich, der zu den Messpunkten passt">Vorschlag</th></tr></thead>
          <tbody>{(Object.keys(CALIB_DEFAULT) as CalibKey[]).map(k => <tr key={k}><td>{CALIB_LABEL[k]}</td><td>{fmt(prop.start[k], 2)}{Math.abs(prop.start[k] / CALIB_DEFAULT[k] - 1) > 0.005 && <div className="sub">Standard {fmt(CALIB_DEFAULT[k], 2)}</div>}</td>
            <td><b>{fmt(prop.params[k], 2)}</b>{!prop.fixed.includes(k) && prop.spread?.[k] !== undefined && <div className={`sub${prop.spread[k]! > 1.6 ? ' warn' : ''}`}>{fmt(prop.params[k] / prop.spread[k]!, 2)}–{fmt(prop.params[k] * prop.spread[k]!, 2)}{prop.spread[k]! > 1.6 ? ', unsicher' : ''}</div>}{prop.fixed.includes(k) && <div className="sub">ohne Einfluss – unverändert</div>}{prop.atBound.includes(k) && <div className="sub warn">an der Grenze</div>}</td></tr>)}</tbody>
        </table>
        <p className="hint">Mittlere Abweichung (RMS): {fmt(prop.before.rms, 1)} K → <b>{fmt(prop.after.rms, 1)} K</b>; größte {fmt(prop.before.maxAbs, 1)} K → {fmt(prop.after.maxAbs, 1)} K.</p>
        <table className="tbl"><thead><tr><th>Messpunkt</th><th>vorher</th><th>nachher</th></tr></thead>
          <tbody>{prop.before.rows.filter(r => !r.unfit && r.dev !== undefined).map(r => { const a = prop.after.rows.find(x => x.id === r.id); return <tr key={r.id}><td>{r.label}</td><td>{r.dev !== undefined ? `${sgn(r.dev)} K` : '–'}</td><td>{a?.dev !== undefined ? `${sgn(a.dev)} K` : '–'}</td></tr> })}</tbody></table>
        {prop.after.rms > prop.before.rms * 0.95 && <p className="hint warn">Die Kalibrierung verbessert die Übereinstimmung kaum – die drei Modellgrößen erklären die Abweichung nicht. Übernehmen lohnt sich so nicht.</p>}
        {prop.atBound.length > 0 && <p className="hint warn">Eine Größe stößt an ihre Grenze – meist steckt der Fehler woanders (Verlustleistung, Umgebung, Emissionsgrad, Gehäuse).</p>}
        <div className="dlgbtns"><button onClick={() => setProp(null)}>Verwerfen</button><button className="primary" onClick={apply}>Übernehmen (dieses Projekt)</button></div>
      </div>}

      {imgOpen && st.image && <ThermalImageDialog board={board} image={st.image} points={st.points}
        onImage={im => set({ ...st, image: im })}
        onPick={(at, ref) => { setD(x => ref ? { ...x, kind: 'part', ref, side: st.image!.side } : { ...x, kind: 'point', x: deNum(+at.x.toFixed(2), 9), y: deNum(+at.y.toFixed(2), 9), side: st.image!.side, surface: 'mask' }); setImgOpen(false) }}
        onClose={() => setImgOpen(false)} />}
    </details>
  )
}

/** Wärmebild ausrichten (Ecken anklicken) und Messorte wählen */
function ThermalImageDialog({ board, image, points, onImage, onPick, onClose }: {
  board: Board; image: ThermalImage; points: ThermalPoint[]
  onImage: (im: ThermalImage) => void; onPick: (at: Vec2, ref?: string) => void; onClose: () => void
}) {
  const [pts, setPts] = useState<Vec2[]>(image.pts)
  const [aligning, setAligning] = useState(image.pts.length < 2)
  /** Zahl der Ecken: vor dem ersten Klick gewählt, damit Anleitung und Reihenfolge zusammenpassen */
  const [mode, setMode] = useState<2 | 4>(image.pts.length === 2 ? 2 : 4)
  const im = { ...image, pts }
  // Die Klicks sind Stellen im Bild und gelten für beide Seiten; halb gesetzte Ecken sind noch keine Ausrichtung (zwei von vieren sähen später aus wie „Zwei Ecken")
  const turnTo = (side: 'top' | 'bottom') => onImage({ ...image, side, ...(aligning ? {} : { pts }) })
  const tf = !aligning ? imageTransform(board, im) : undefined
  const svgRef = useRef<SVGSVGElement>(null)
  const toPx = (e: React.MouseEvent) => { const r = svgRef.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * image.w, y: (e.clientY - r.top) / r.height * image.h } }
  const click = (e: React.MouseEvent) => {
    const p = toPx(e)
    if (aligning) {
      const next = [...pts, p]
      setPts(next)
      if (next.length === mode) { onImage({ ...image, pts: next }); setAligning(false) }
      return
    }
    if (!tf) return
    const at = tf.toBoard(p)
    // Bauteil unter dem Klick (Pad-Hülle mit 0,3 mm Rand)
    const hit = board.footprints.find(f => { if (!f.ref || f.side !== image.side && !f.tht) return false; const xs = f.pads.map(q => q.at.x), ys = f.pads.map(q => q.at.y); return xs.length && at.x >= Math.min(...xs) - 0.6 && at.x <= Math.max(...xs) + 0.6 && at.y >= Math.min(...ys) - 0.6 && at.y <= Math.max(...ys) + 0.6 })
    onPick(at, hit?.ref)
  }
  const outline = tf ? board.outline.map(r => r.map(tf.toImage)) : []
  const parts = tf ? board.footprints.filter(f => f.side === image.side && f.pads.length).map(f => { const xs = f.pads.map(q => q.at.x), ys = f.pads.map(q => q.at.y); const c = [{ x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) }, { x: Math.min(...xs), y: Math.max(...ys) }].map(tf.toImage); return { ref: f.ref, c } }) : []
  const sw = Math.max(image.w, image.h) / 400
  return (
    <Modal onClose={onClose}>
      <div className="dlg wide thermimg" data-help="thermal-measure" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
        <h2>Wärmebild {image.name}</h2>
        <div className="dlgrow">
          <div className="seg">
            <button className={image.side === 'top' ? 'on' : ''} onClick={() => turnTo('top')}>Oberseite</button>
            <button className={image.side === 'bottom' ? 'on' : ''} onClick={() => turnTo('bottom')}>Unterseite (von unten)</button>
          </div>
          <div>{aligning
            ? <><div className="seg small">
                <button className={mode === 4 ? 'on' : ''} aria-pressed={mode === 4} title="Gleicht auch ein schräg aufgenommenes Bild aus" onClick={() => { setMode(4); setPts([]) }}>Vier Ecken</button>
                <button className={mode === 2 ? 'on' : ''} aria-pressed={mode === 2} title="Genügt, wenn die Kamera gerade über der Platine stand" onClick={() => { setMode(2); setPts([]) }}>Zwei Ecken</button>
              </div> Platinenecke <b>{CORNER_NAMES[mode][pts.length]}</b> anklicken ({pts.length + 1} von {mode}).{pts.length > 0 && <> <button className="link" onClick={() => setPts(pts.slice(0, -1))}>Letzten Klick zurücknehmen</button></>}</>
            : <>Klick ins Bild wählt den Messort (Bauteil oder Punkt) und füllt das Formular. <button className="link" onClick={() => { setPts([]); setAligning(true) }}>Neu ausrichten</button></>}</div>
        </div>
        <div className="thermimgwrap" style={{ aspectRatio: `${image.w} / ${image.h}`, maxWidth: `min(100%, calc(62vh * ${(image.w / image.h).toFixed(4)}))` }}>
          <img src={image.data} alt="" draggable={false} />
          <svg ref={svgRef} viewBox={`0 0 ${image.w} ${image.h}`} onClick={click}>
            {outline.map((r, i) => <polygon key={i} points={r.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#fff" strokeWidth={sw * 1.5} strokeDasharray={`${sw * 4} ${sw * 3}`} />)}
            {parts.map((p, i) => <g key={i}><polygon points={p.c.map(q => `${q.x},${q.y}`).join(' ')} fill="none" stroke="rgba(255,255,255,0.65)" strokeWidth={sw} /><text x={p.c[0].x} y={p.c[0].y - sw * 2} fontSize={sw * 9} fill="#fff" stroke="#000" strokeWidth={sw * 0.6} paintOrder="stroke">{p.ref}</text></g>)}
            {tf && points.filter(p => p.side === image.side).map(p => { const f = p.ref ? board.footprints.find(x => x.ref === p.ref) : undefined; const at = p.at ?? f?.at; if (!at) return null; const q = tf.toImage(at); return <g key={p.id}><circle cx={q.x} cy={q.y} r={sw * 5} fill="none" stroke="#4cc2ff" strokeWidth={sw * 1.5} /><text x={q.x + sw * 7} y={q.y + sw * 3} fontSize={sw * 10} fill="#4cc2ff" stroke="#000" strokeWidth={sw * 0.6} paintOrder="stroke">{fmt(p.t, 1)} °C</text></g> })}
            {aligning && pts.map((p, i) => <g key={i}><circle cx={p.x} cy={p.y} r={sw * 5} fill="#ffd166" /><text x={p.x + sw * 7} y={p.y} fontSize={sw * 10} fill="#ffd166" stroke="#000" strokeWidth={sw * 0.6} paintOrder="stroke">{i + 1}</text></g>)}
          </svg>
        </div>
        <p className="hint">Ausrichtung: Ecken {image.side === 'top' ? 'in Draufsicht' : 'von unten gesehen (links und rechts vertauscht)'} – Bezug ist das umschließende Rechteck der Platine ({fmt(board.bbox.maxX - board.bbox.minX, 1)} × {fmt(board.bbox.maxY - board.bbox.minY, 1)} mm). Vier Punkte gleichen auch eine schräge Aufnahme aus (perspektivisch), zwei nur Verschieben, Drehen und Maßstab. Bezugsecken: {boardCorners(board, image.side).map(p => `${fmt(p.x, 1)}/${fmt(p.y, 1)}`).join(', ')} mm.</p>
        <div className="dlgbtns"><button onClick={onClose}>Schließen</button></div>
      </div>
    </Modal>
  )
}
