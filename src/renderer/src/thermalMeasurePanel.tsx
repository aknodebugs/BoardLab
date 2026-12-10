// Strom & Wärme → „Messung gegen Rechnung": Messpunkte erfassen, mit der Rechnung vergleichen, Kalibrierung vorschlagen,
// Wärmebild als ausgerichteten Hintergrund zeigen (ohne Temperaturen aus Farben zu raten).
import { useMemo, useRef, useState } from 'react'
import type { Board, Vec2 } from '@core/model'
import type { ThermalResult } from '@core/thermal/solver'
import {
  boardCorners, compareMeasurements, imageTransform, pointLabel, surfaceHint, CALIB_DEFAULT, CALIB_LABEL, SURFACE_LABEL,
  type CalibKey, type CalibResult, type ThermalImage, type ThermalMeasureState, type ThermalPoint
} from '@core/thermal/measure'
import { Modal } from './layerDialog'
import { fmt, refSort } from './util'

const LVL = { ok: 'ok', warn: 'warn', error: 'error', none: 'info' } as const
const nowText = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` }
const sgn = (v: number, d = 1) => `${v > 0 ? '+' : ''}${fmt(v, d)}`

interface Draft { kind: 'part' | 'point'; ref: string; x: string; y: string; side: 'top' | 'bottom'; target: 'case' | 'board'; t: string; ambient: string; minutes: string; when: string; condition: string; current: string; emissivity: string; surface: NonNullable<ThermalPoint['surface']> }

export function ThermalMeasurePanel({ board, result, simAmbient, onChange, calibrate, selected }: {
  board: Board; result: ThermalResult | null; simAmbient: number
  onChange: (b: Board) => void
  /** Kalibrierung im Hintergrund rechnen (Worker) */
  calibrate: (points: ThermalPoint[]) => Promise<CalibResult>
  selected: string | null
}) {
  const st: ThermalMeasureState = board.thermalMeasure ?? { points: [] }
  const set = (next: ThermalMeasureState) => onChange({ ...board, thermalMeasure: next.points.length || next.image || next.calib ? next : undefined })
  const refs = useMemo(() => board.footprints.filter(f => f.ref).map(f => f.ref).sort(refSort), [board])
  const last = st.points[st.points.length - 1]
  const empty = (): Draft => ({ kind: 'part', ref: selected && refs.includes(selected) ? selected : '', x: '', y: '', side: 'top', target: 'case', t: '', ambient: String(last?.ambient ?? simAmbient), minutes: last?.minutes !== undefined ? String(last.minutes) : '', when: nowText(), condition: last?.condition ?? '', current: '', emissivity: last?.emissivity !== undefined ? String(last.emissivity) : '0.95', surface: 'case' })
  const [d, setD] = useState<Draft>(empty)
  const [busy, setBusy] = useState(false)
  const [prop, setProp] = useState<CalibResult | null>(null)
  const [err, setErr] = useState('')
  const [imgOpen, setImgOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const cmp = useMemo(() => result && st.points.length ? compareMeasurements(board, result, st.points, simAmbient) : null, [board, result, st.points, simAmbient])

  const num = (s: string) => s.trim() === '' ? undefined : parseFloat(s.replace(',', '.'))
  const addPoint = (extra?: Partial<ThermalPoint>) => {
    const t = num(d.t), amb = num(d.ambient)
    if (t === undefined || !Number.isFinite(t) || amb === undefined || !Number.isFinite(amb)) { setErr('Gemessene Temperatur und Umgebung eintragen.'); return }
    const p: ThermalPoint = { id: `m${Date.now().toString(36)}`, side: d.side, t, ambient: amb, surface: d.surface, ...extra }
    if (!extra?.ref && !extra?.at) {
      if (d.kind === 'part') { if (!d.ref) { setErr('Bauteil wählen.'); return } p.ref = d.ref; if (d.target === 'board') p.target = 'board' }
      else { const x = num(d.x), y = num(d.y); if (x === undefined || y === undefined) { setErr('x und y in mm eintragen (oder im Wärmebild anklicken).'); return } p.at = { x, y } }
    }
    const mi = num(d.minutes); if (mi !== undefined && mi >= 0) p.minutes = mi
    const cu = num(d.current); if (cu !== undefined) p.current = cu
    const em = num(d.emissivity); if (em !== undefined && em > 0 && em <= 1) p.emissivity = em
    if (d.when.trim()) p.when = d.when.trim()
    if (d.condition.trim()) p.condition = d.condition.trim()
    setErr(''); set({ ...st, points: [...st.points, p] }); setD({ ...empty(), t: '' }); setProp(null)
  }
  const remove = (id: string) => { set({ ...st, points: st.points.filter(p => p.id !== id) }); setProp(null) }
  const runCal = async () => {
    setBusy(true); setErr('')
    try { setProp(await calibrate(st.points)) } catch (e) { setErr('Kalibrierung fehlgeschlagen: ' + (e as Error).message) }
    setBusy(false)
  }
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
  const hint = surfaceHint({ id: '', side: d.side, t: 0, ambient: 0, surface: d.surface, emissivity: num(d.emissivity) })
  const c = st.calib

  return (
    <details className="env measure" data-help="thermal-measure" open={st.points.length > 0 || undefined}>
      <summary>Messung gegen Rechnung <small>{st.points.length ? `${st.points.length} Messpunkt${st.points.length === 1 ? '' : 'e'}` : 'Wärmebildkamera, Thermoelement'}{c ? ` · kalibriert an ${c.n} Messpunkt${c.n === 1 ? '' : 'en'}` : ''}</small></summary>
      <p className="hint">Gemessene Temperaturen der echten Platine eintragen – BoardLab vergleicht sie mit der Rechnung (gerechnete Werte auf die Umgebung der Messung umgerechnet). Am besten eingeschwungen messen (Temperatur ändert sich nicht mehr).</p>
      {c && <div className="hint ok calbadge"><b>Kalibriert an {c.n} Messpunkt{c.n === 1 ? '' : 'en'}</b> ({c.at.slice(0, 10)}): k_z {fmt(c.kz, 3)} W/(m·K) (Standard {fmt(CALIB_DEFAULT.kz, 2)}), Durchsteck-Pad {fmt(c.tht, 2)} (Standard {CALIB_DEFAULT.tht}), Konvektion × {fmt(c.conv, 2)}. Gilt für dieses Projekt, sobald neu gerechnet wird.{' '}
        <button className="link" onClick={() => set({ ...st, calib: undefined })}>Auf Standard zurücksetzen</button></div>}

      <div className="mform">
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
          <label className="field"><span>Oberfläche</span><select value={d.surface} onChange={e => setD({ ...d, surface: e.target.value as Draft['surface'] })}>{Object.entries(SURFACE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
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
        <label className="field" title="An der Kamera eingestellter Emissionsgrad"><span>Emissionsgrad (Kamera)</span><input value={d.emissivity} onChange={e => setD({ ...d, emissivity: e.target.value })} /></label>
        {hint && <p className="hint warn">{hint}</p>}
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
          <thead><tr><th>Messpunkt</th><th>gemessen</th><th>gerechnet</th><th>Abweichung</th><th /></tr></thead>
          <tbody>{st.points.map(p => {
            const r = cmp?.rows.find(x => x.id === p.id)
            const bad = r?.dev !== undefined && Math.abs(r.dev) > 8 ? 'bad' : r?.dev !== undefined && Math.abs(r.dev) <= 3 ? 'good' : ''
            return <tr key={p.id} title={[r?.basis, p.condition, p.when, p.current !== undefined ? `${p.current} A` : '', p.emissivity !== undefined ? `ε ${p.emissivity}` : '', r?.warn].filter(Boolean).join('\n')}>
              <td><b>{pointLabel(p)}</b><div className="sub">{p.side === 'top' ? 'oben' : 'unten'}{p.minutes !== undefined ? ` · ${fmt(p.minutes, 0)} min` : ' · eingeschw.'}{p.surface === 'copper' ? ' · Kupfer ⚠' : ''}</div></td>
              <td>{fmt(p.t, 1)} °C<div className="sub">Umg. {fmt(p.ambient, 0)}</div></td>
              <td>{r?.predicted !== undefined ? `${fmt(r.predicted, 1)} °C` : r?.why ? <span className="sub">{r.why}</span> : '–'}</td>
              <td className={bad}>{r?.dev !== undefined ? <>{sgn(r.dev)} K{r.devPct !== undefined && <div className="sub">{sgn(r.devPct, 0)} %</div>}</> : '–'}</td>
              <td><button className="link" title="Messpunkt löschen" onClick={() => remove(p.id)}>✕</button></td>
            </tr>
          })}</tbody>
        </table>
        {cmp && <div className={`finding ${LVL[cmp.verdict.level]}`}><b>Gesamt</b><p>{cmp.verdict.text}</p></div>}
        <p className="hint">Abweichung = gemessen − gerechnet; Prozent bezogen auf die gemessene Erwärmung über die Umgebung. Bauteil „Gehäuse" wird mit der Sperrschicht verglichen (Abstand Gehäuse–Sperrschicht vernachlässigt, geschätzt), „Platine" und Punkte mit dem Feld der gemessenen Seite.</p>
        <button className="wide" disabled={!result || busy || !cmp?.n} onClick={runCal} data-help="thermal-measure">{busy ? 'Kalibriere … (mehrere Wärmerechnungen)' : 'Kalibrierung vorschlagen'}</button>
      </>}

      {prop && <div className="selcard calprop">
        <div className="big">Vorschlag<small>{prop.note}</small></div>
        <table className="tbl">
          <thead><tr><th>Größe</th><th>Standard</th><th>bisher</th><th>Vorschlag</th></tr></thead>
          <tbody>{(Object.keys(CALIB_DEFAULT) as CalibKey[]).map(k => <tr key={k}><td>{CALIB_LABEL[k]}</td><td>{fmt(CALIB_DEFAULT[k], k === 'kz' ? 2 : 1)}</td><td>{fmt(prop.start[k], 3)}</td>
            <td><b>{fmt(prop.params[k], 3)}</b>{prop.fixed.includes(k) && <div className="sub">ohne Einfluss – unverändert</div>}{prop.atBound.includes(k) && <div className="sub warn">an der Grenze</div>}</td></tr>)}</tbody>
        </table>
        <p className="hint">Mittlere Abweichung (RMS): {fmt(prop.before.rms, 1)} K → <b>{fmt(prop.after.rms, 1)} K</b>; größte {fmt(prop.before.maxAbs, 1)} K → {fmt(prop.after.maxAbs, 1)} K.</p>
        <table className="tbl"><thead><tr><th>Messpunkt</th><th>vorher</th><th>nachher</th></tr></thead>
          <tbody>{prop.before.rows.map(r => { const a = prop.after.rows.find(x => x.id === r.id); return <tr key={r.id}><td>{r.label}</td><td>{r.dev !== undefined ? `${sgn(r.dev)} K` : '–'}</td><td>{a?.dev !== undefined ? `${sgn(a.dev)} K` : '–'}</td></tr> })}</tbody></table>
        {prop.after.rms > prop.before.rms * 0.95 && <p className="hint warn">Die Kalibrierung verbessert die Übereinstimmung kaum – die drei Modellgrößen erklären die Abweichung nicht. Übernehmen lohnt sich so nicht.</p>}
        {prop.atBound.length > 0 && <p className="hint warn">Eine Größe stößt an ihre Grenze – meist steckt der Fehler woanders (Verlustleistung, Umgebung, Emissionsgrad, Gehäuse).</p>}
        <div className="dlgbtns"><button onClick={() => setProp(null)}>Verwerfen</button><button className="primary" onClick={apply}>Übernehmen (dieses Projekt)</button></div>
      </div>}

      {imgOpen && st.image && <ThermalImageDialog board={board} image={st.image} points={st.points}
        onImage={im => set({ ...st, image: im })}
        onPick={(at, ref) => { setD(x => ref ? { ...x, kind: 'part', ref, side: st.image!.side } : { ...x, kind: 'point', x: fmt(at.x, 2).replace(',', '.'), y: fmt(at.y, 2).replace(',', '.'), side: st.image!.side, surface: 'mask' }); setImgOpen(false) }}
        onClose={() => setImgOpen(false)} />}
    </details>
  )
}

const CORNER_NAMES = ['oben links', 'oben rechts', 'unten rechts', 'unten links']

/** Wärmebild ausrichten (Ecken anklicken) und Messorte wählen */
function ThermalImageDialog({ board, image, points, onImage, onPick, onClose }: {
  board: Board; image: ThermalImage; points: ThermalPoint[]
  onImage: (im: ThermalImage) => void; onPick: (at: Vec2, ref?: string) => void; onClose: () => void
}) {
  const [pts, setPts] = useState<Vec2[]>(image.pts)
  const [aligning, setAligning] = useState(image.pts.length < 2)
  const im = { ...image, pts }
  const tf = !aligning ? imageTransform(board, im) : undefined
  const svgRef = useRef<SVGSVGElement>(null)
  const toPx = (e: React.MouseEvent) => { const r = svgRef.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * image.w, y: (e.clientY - r.top) / r.height * image.h } }
  const click = (e: React.MouseEvent) => {
    const p = toPx(e)
    if (aligning) {
      const next = [...pts, p]
      setPts(next)
      if (next.length === 4) { onImage({ ...image, pts: next }); setAligning(false) }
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
            <button className={image.side === 'top' ? 'on' : ''} onClick={() => onImage({ ...image, side: 'top', pts })}>Oberseite</button>
            <button className={image.side === 'bottom' ? 'on' : ''} onClick={() => onImage({ ...image, side: 'bottom', pts })}>Unterseite (von unten)</button>
          </div>
          <div>{aligning
            ? <>Klicke die Platinenecke <b>{CORNER_NAMES[pts.length]}</b> ({pts.length + 1}/4).{pts.length === 2 && <> Oder <button className="link" onClick={() => { const p2 = [pts[0], pts[1]]; onImage({ ...image, pts: p2 }); setPts(p2); setAligning(false) }}>mit 2 Punkten übernehmen</button> (dann zuerst oben links, als zweites unten rechts klicken).</>}</>
            : <>Klick ins Bild wählt den Messort (Bauteil oder Punkt) und füllt das Formular. <button className="link" onClick={() => { setPts([]); setAligning(true) }}>Neu ausrichten</button></>}</div>
        </div>
        <div className="thermimgwrap" style={{ aspectRatio: `${image.w} / ${image.h}`, maxWidth: `min(100%, calc(62vh * ${(image.w / image.h).toFixed(4)}))` }}>
          <img src={image.data} alt="" draggable={false} />
          <svg ref={svgRef} viewBox={`0 0 ${image.w} ${image.h}`} onClick={click}>
            {outline.map((r, i) => <polygon key={i} points={r.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#fff" strokeWidth={sw * 1.5} strokeDasharray={`${sw * 4} ${sw * 3}`} />)}
            {parts.map(p => <g key={p.ref}><polygon points={p.c.map(q => `${q.x},${q.y}`).join(' ')} fill="none" stroke="rgba(255,255,255,0.65)" strokeWidth={sw} /><text x={p.c[0].x} y={p.c[0].y - sw * 2} fontSize={sw * 9} fill="#fff" stroke="#000" strokeWidth={sw * 0.6} paintOrder="stroke">{p.ref}</text></g>)}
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
