// Gehäuse-Studio, Merkmal „Wärme im Gehäuse": Randbedingungen, Ergebnissatz, Vergleich geschlossen / Schlitze / Lüfter,
// Bauteile, Wände, Lüftung, Prüfungen, Vorschläge, Annahmen und Kennwerte mit Quellen. Gerechnet wird im Worker (caseWorker).
import { useState, type ReactNode } from 'react'
import { BasisNote, OpenQuestions, type Answer } from './basisNote'
import { collectQuestions, rangeShort, type Question } from './basisText'
import { NumIn } from './caseFields'
import './caseHeatPanel.css'
import { FACE_LABEL, CASE_MATERIAL_IDS, type CaseFace, type CaseHeat, type CaseMaterial, type CaseSettings } from '@core/case/types'
import { CASE_MATERIALS, FAN_ANCHOR, SPEED_FACTOR, LAGE_LABEL, lageOf, SPEED_LABEL, softenOf, powerCandidates, type CaseHeatResult, type Lage } from '@core/case/heat'
import type { CaseResult } from '@core/case/studio'
import { turboCss } from './three/colormap'

const fmt = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: d })
const LV: Record<string, string> = { ok: 'ok', warn: 'warn', error: 'error' }
const LV_TXT: Record<string, string> = { ok: 'ok', warn: 'Hinweis', error: 'Fehler' }

function Field({ label, value, unit, step = 1, onChange, title }: { label: string; value: number | undefined; unit: string; step?: number; onChange: (v: number | undefined) => void; title?: string }) {
  return <label className="field" title={title}><span>{label}</span><div className="num"><NumIn optional value={value} step={step} onCommit={onChange} /><em>{unit}</em></div></label>
}

export interface HeatPanelProps {
  s: CaseSettings
  set: (p: Partial<CaseSettings>) => void
  res: CaseResult | null
  heat: CaseHeatResult | null
  busy: boolean
  err: string
  powers: Record<string, number>
  setPowers?: (p: Record<string, number>) => void
  goThermal: () => void
}

export function HeatPanel({ s, set, res, heat, busy, err, powers, setPowers, goThermal }: HeatPanelProps): ReactNode {
  const h = s.heat
  // einmal angefangen, bleiben die Eingabefelder stehen: Sonst verschwinden sie nach dem ersten Wert
  const [asked, setAsked] = useState(false)
  const setH = (p: Partial<CaseHeat>) => set({ heat: { ...h, ...p } })
  /** Leeres Feld = keine Angabe, 0 = gibt keine Wärme ab */
  const setP = (ref: string, v: number | undefined) => { const n = { ...powers }; if (v === undefined) delete n[ref]; else n[ref] = Math.max(0, v); setPowers?.(n) }
  const full = Object.entries(powers).filter(([, p]) => p > 0)
  const cands = res ? powerCandidates(res.boxes) : []
  const color = (t: number) => heat ? turboCss((t - heat.scale.lo) / Math.max(1, heat.scale.hi - heat.scale.lo)) : undefined
  /** Temperaturzelle: rot ab bad, gelb ab warn (Bauteile: Grenze und 10 K darunter; Kunststoff: Erweichung und Erweichung − Abstand) */
  const tc = (t: number, bad?: number, warn?: number) => <td className={bad !== undefined ? (t >= bad ? 'bad' : t > (warn ?? bad - 10) ? 'warnc' : '') : ''}><i className="tdot" style={{ background: color(t) }} />{fmt(t, 0)} °C</td>
  const mat = CASE_MATERIALS[s.material]
  const lagePick = <select aria-label="Aufstellung des Geräts" value={h.lage ?? ''} onChange={e => setH({ lage: (e.target.value || undefined) as Lage | undefined })}>
    <option value="">automatisch: {LAGE_LABEL[lageOf(s)]}</option>{(Object.keys(LAGE_LABEL) as Lage[]).map(l => <option key={l} value={l}>{LAGE_LABEL[l]}</option>)}</select>
  // Antworten, die sich hier eintragen lassen; alles andere nennt den Ort
  const answer = (q: Question): Answer => q.input.name === 'Aufstellung' ? { wide: true, field: lagePick }
    : q.kind === 'leistung' && q.input.ref && setPowers ? { field: <span className="num"><NumIn optional min={0} step={0.1} label={`Verlustleistung ${q.input.ref} in Watt`} value={powers[q.input.ref]} placeholder="?" onCommit={v => setP(q.input.ref!, v)} /><em>W</em></span> }
      : { wide: true, field: <span className="hint">{/^Lüfter/.test(q.input.name) ? 'Beim Lüfter unter „eigene Werte" eintragen.' : /^Höchsttemperatur/.test(q.input.name) ? 'Im Schritt „Strom & Wärme" beim Bauteil eintragen.' : 'Im Schritt „Strom & Wärme" eintragen.'}</span> }
  const asks = heat && heat.totalPower > 0 ? collectQuestions([heat.basis, ...heat.parts.map(p => p.basis)]) : []
  return <div className="cheat">
    {heat && <p className="heatsent">{heat.sentence}</p>}
    {heat && heat.totalPower > 0 && <>
      <BasisNote label="Luft im Gehäuse, Mittelwert" value={heat.air} unit="°C" basis={heat.basis} />
      {heat.plastic && <BasisNote label={`Heißeste Stelle im Kunststoff: ${heat.plastic.what}`} value={heat.plastic.t} unit="°C" basis={heat.plastic.basis} />}
    </>}
    {busy && <p className="hint">rechnet …</p>}
    {err && <p className="hint warn">{err}</p>}

    {/* fehlende Werte erfragen statt raten */}
    {(!full.length || asked || heat?.missing.length) ? <div className="cbox ask">
      {(!full.length || asked) && <>
        <b>{full.length ? 'Verlustleistungen' : 'Verlustleistungen fehlen'}</b>
        <p className="hint">Ohne Leistung bleibt alles auf Umgebungstemperatur. Leistung der warmen Bauteile in W eintragen (gilt auch im Schritt Strom & Wärme){setPowers ? '' : ' – oder im Schritt Strom & Wärme'}:</p>
        {setPowers && cands.map(r => <Field key={r} label={r} unit="W" step={0.1} value={powers[r]} onChange={v => { setAsked(true); setP(r, v) }} />)}
        <button className="link" onClick={goThermal}>zu Strom & Wärme (alle Bauteile)</button>
      </>}
      {heat?.missing.filter(m => m.kind === 'typical').map((m, i) => <p key={i} className="hint warn">{m.text}</p>)}
    </div> : null}

    <OpenQuestions list={asks} answer={answer} max={3} />

    <label className="field" title="Bestimmt, wo oben ist: davon hängen Kaminwirkung und verdeckte Flächen ab"><span>Aufstellung</span>{lagePick}</label>
    <div className="field"><span>Betriebsfall</span><div className="seg small"><button className={h.load === 'full' ? 'on' : ''} onClick={() => setH({ load: 'full' })}>Volllast</button><button className={h.load === 'typical' ? 'on' : ''} onClick={() => setH({ load: 'typical' })}>typisch</button></div></div>
    {h.load === 'typical' && full.length > 0 && <table className="tbl"><thead><tr><th>Bauteil</th><th>Volllast</th><th>typisch</th></tr></thead><tbody>
      {full.map(([r, p]) => <tr key={r}><td>{r}</td><td>{fmt(p, 3)} W</td><td><NumIn optional className="tnum" min={0} step={0.05} label={`typische Leistung ${r} in Watt`} value={h.typical[r]} placeholder="?" onCommit={v => { const t = { ...h.typical }; if (v === undefined) delete t[r]; else t[r] = v; setH({ typical: t }) }} /> W</td></tr>)}
    </tbody></table>}
    <div className="field"><span>Umgebung</span><div className="row" style={{ gap: 4 }}><div className="num"><NumIn value={h.ambient} min={-40} max={85} label="Umgebungstemperatur" onCommit={v => { if (v !== undefined) setH({ ambient: v }) }} /><em>°C</em></div>
      <button className={h.ambient === 25 ? 'on' : ''} onClick={() => setH({ ambient: 25 })} title="Raum, Startwert">Raum 25</button><button className={h.ambient === 40 ? 'on' : ''} onClick={() => setH({ ambient: 40 })} title="Voreinstellung Schaltschrank">Schaltschrank 40</button></div></div>
    <label className="field"><span>Material</span><select value={s.material} onChange={e => set({ material: e.target.value as CaseMaterial })}>{CASE_MATERIAL_IDS.map(m => <option key={m} value={m}>{m} – weich ab {fmt(softenOf(CASE_MATERIALS[m]), 0)} °C</option>)}</select></label>
    <Field label="Abstand zur Erweichung" unit="K" value={h.reserve} onChange={v => setH({ reserve: Math.max(0, v ?? 15) })} title="Warnung, wenn Wand, Dom oder Deckel näher als dieser Abstand an die Erweichung kommen (Startwert 15 K)" />
    <Field label="Ziel Innenluft" unit="°C" value={h.target} onChange={v => set({ heat: { ...h, target: v } })} title={`leer = Umgebung + 15 K (${fmt(h.ambient + 15, 0)} °C)`} />
    <Field label="Wandfüllung" unit="%" value={h.infill} step={5} onChange={v => setH({ infill: Math.min(100, Math.max(10, v ?? 100)) })} title="100 % = massive Wand (Umfangslinien, geschlossene Schichten)" />
    <Field label="Ausflusszahl Cd" unit="" step={0.05} value={h.cd} onChange={v => setH({ cd: Math.min(1, Math.max(0.3, v ?? 0.6)) })} title="Annahme für scharfkantige Öffnungen: 0,6" />

    {heat && heat.totalPower > 0 && <>
      <h3>Vergleich</h3>
      <table className="tbl heatcmp"><thead><tr><th>Ausführung</th><th>Innenluft</th><th title="Bauteil mit dem kleinsten Abstand zu seiner Grenze">knappstes Bauteil</th><th>Wand max.</th><th>Luft</th></tr></thead><tbody>
        {heat.variants.map(v => <tr key={v.key} className={v.current ? 'cur' : ''} title={v.note}>
          <td><b>{v.label}</b>{v.current ? ' (aktuell)' : v.suggested ? ' (Vorschlag)' : ''}<div className="sub">{v.note}</div></td>
          {tc(v.air)}
          {v.hottest ? <td className={v.hottest.t >= v.hottest.tMax ? 'bad' : v.hottest.t > v.hottest.tMax - 10 ? 'warnc' : ''}>{v.hottest.ref} {fmt(v.hottest.t, 0)} °C</td> : <td>–</td>}
          <td className={v.wallMax.t >= heat.soften ? 'bad' : v.wallMax.t > heat.soften - heat.reserve ? 'warnc' : ''}>{fmt(v.wallMax.t, 0)} °C<div className="sub">{FACE_LABEL[v.wallMax.face]}</div></td>
          <td>{v.flow.kind === 'none' ? '–' : `${fmt(v.flow.q, v.flow.q < 1 ? 3 : 1)} m³/h`}</td>
        </tr>)}
      </tbody></table>
      <div className="heatlegend"><span>{heat.scale.lo} °C</span><i style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map(t => turboCss(t)).join(',')})` }} /><span>{heat.scale.hi} °C</span></div>
      <p className="hint">Farben im 3D-Bild: Platine aus der Platinen-Thermik mit der Innenluft als Umgebung, Gehäuse je Fläche (innen/außen gemittelt) mit heißen Stellen an Domen und über nahen Bauteilen. Ansicht „Offen" zeigt beides.</p>

      <h3>Bauteile</h3>
      <table className="tbl heatp"><thead><tr><th>Bauteil</th><th>Leistung</th><th>Temperatur</th><th>Grenze</th></tr></thead><tbody>
        {heat.parts.map(p => <tr key={p.ref}><td>{p.ref}{p.direct && <div className="sub">Spalt {fmt(p.direct.gap, 1)} mm → {FACE_LABEL[p.direct.face]}, {fmt(p.direct.q * 1000, 0)} mW</div>}</td><td>{fmt(p.power, 3)} W</td><td className={p.t >= p.tMax ? 'bad' : p.t > p.tMax - 10 ? 'warnc' : ''} title={p.basis?.method}><i className="tdot" style={{ background: color(p.t) }} />{fmt(p.t, 0)} °C{rangeShort(p.basis) && <div className="sub">{rangeShort(p.basis)} °C</div>}</td><td title={p.tMaxSrc}>{fmt(p.tMax, 0)} °C<div className="sub">{p.tMaxSrc}</div></td></tr>)}
      </tbody></table>

      <p className="hint">Unter der Temperatur steht der Bereich, in dem der wahre Wert erwartet wird. „Spalt" nennt nur den engsten Weg zur Wand.</p>

      <h3>Gehäuse ({heat.material.id}, weich ab {fmt(heat.soften, 0)} °C)</h3>
      <table className="tbl heatf"><thead><tr><th>Fläche</th><th>innen</th><th>außen</th><th>Wärme</th></tr></thead><tbody>
        {(Object.keys(heat.faces) as CaseFace[]).map(f => <tr key={f}><td>{FACE_LABEL[f]}</td>{tc(heat.faces[f].in, heat.soften, heat.soften - heat.reserve)}<td>{fmt(heat.faces[f].out, 0)} °C</td><td>{fmt(heat.faces[f].q, 2)} W</td></tr>)}
        {heat.spots.map((sp, i) => <tr key={'s' + i}><td>{sp.what}</td>{tc(sp.t, heat.soften, heat.soften - heat.reserve)}<td colSpan={2} className="sub">{sp.what.startsWith('Dom') ? 'Domkopf ≈ Platine an der Stelle' : sp.hi !== undefined ? `heiße Stelle, höchstens ${fmt(sp.hi, 0)} °C` : 'heiße Stelle'}</td></tr>)}
      </tbody></table>
      <p className="hint">Wärmewege: Wände {fmt(heat.paths.walls, 2)} W, Luftwechsel {fmt(heat.paths.vent, 2)} W; darin direkt Bauteil → Wand {fmt(heat.paths.direct, 2)} W, über die Dome {fmt(heat.paths.domes, 2)} W. Wand λ_eff {fmt(heat.kEff, 3)} W/(m·K).</p>

      {(() => {
        const cur = heat.variants.find(v => v.current)!, fl = cur.flow
        return <><h3>Lüftung</h3>
          {fl.kind === 'none' && <p className="hint">Geschlossen: kein Luftwechsel (Fugen vernachlässigt). Die Wärme geht nur durch die Wände.</p>}
          {fl.kind === 'chimney' && <p className="hint">Kamineffekt: Zuluft {fmt(fl.aIn, 0)} mm², Abluft {fmt(fl.aOut, 0)} mm², Höhenunterschied {fmt(fl.H, 0)} mm, Cd {fmt(h.cd, 2)} → <b>{fmt(fl.q, 3)} m³/h</b>. Gerechnet mit Q = Cd·A*·√(2·g·H·ΔT/Ti), A* = (1/A_ein² + 1/A_aus²)^−½, und zusätzlich mit der Reibung in den Schlitzen: Bei schmalen Schlitzen ist der Luftwechsel darum kleiner als nach der Formel allein.</p>}
          {fl.kind === 'single' && <p className="hint warn">Alle Schlitze auf einer Höhe: Austausch nur durch dieselbe Öffnung, {fmt(fl.q, 3)} m³/h (Q = Cd·A/3·√(g·h·ΔT/Ti)). Zuluft unten ergänzen.</p>}
          {fl.kind === 'fan' && fl.fan && <p className="hint">Lüfter {fl.fan.size} mm, {fl.fan.dir === 'out' ? 'bläst hinaus' : 'bläst hinein'}: Kennlinie Q_max {fmt(fl.fan.qMax, 1)} m³/h, p_max {fmt(fl.fan.pMax, 1)} Pa{fl.fan.estimate ? ' (Schätzung)' : ''}. Arbeitspunkt mit {fmt(fl.aIn, 0)} mm² Öffnungen: <b>{fmt(fl.q, 2)} m³/h bei {fmt(fl.fan.dp, 1)} Pa</b>, Lüfterleistung {fmt(fl.fan.pel, 2)} W als Wärme. Quelle: {fl.fan.src}.</p>}
        </>
      })()}

      <h3>Prüfungen</h3>
      <ul className="cchecks">{heat.checks.map((c, i) => <li key={i} className={c.unknown ? 'info' : LV[c.level]}><span className={'chip ' + (c.unknown ? 'info' : LV[c.level])}>{c.unknown ? 'nicht geprüft' : LV_TXT[c.level]}</span> <b>{c.title}</b><div>{c.detail}</div></li>)}</ul>

      {heat.suggestions.length > 0 && <><h3>Vorschläge</h3><ul className="heatlist">{heat.suggestions.map((t, i) => <li key={i}>{t}</li>)}</ul></>}
      {res && res.ventSuggest.length > 0 && !s.ventsOn && <button onClick={() => set({ ventsOn: true, vents: res.ventSuggest })}>Schlitz-Vorschlag übernehmen</button>}

      <details className="heatdet"><summary>Annahmen ({heat.assumptions.length})</summary><ul className="heatlist">{heat.assumptions.map((t, i) => <li key={i}>{t}</li>)}</ul></details>
    </>}

    <details className="heatdet"><summary>Kennwerte und Quellen</summary>
      <table className="tbl"><thead><tr><th>Material</th><th>λ W/(m·K)</th><th>Tg</th><th>HDT 0,45 MPa</th></tr></thead><tbody>
        {CASE_MATERIAL_IDS.map(m => { const x = CASE_MATERIALS[m]; return <tr key={m} className={m === s.material ? 'cur' : ''}><td><b>{m}</b><div className="sub">{x.kSrc}<br />{x.tSrc}</div></td><td>{fmt(x.k, 2)}{x.kEstimate ? ' (Schätzung)' : ''}</td><td>{x.tg ? `${x.tg} °C` : '–'}</td><td>{x.hdt ? `${x.hdt} °C` : '–'}</td></tr> })}
      </tbody></table>
      <p className="hint">Weich ab: kleinerer Wert aus Glasübergang und HDT. Datenblattwerte gelten für gespritzte bzw. gedruckte Prüfkörper; Druckeinstellungen und Farbe verschieben sie. Gewählt: {mat.id}.</p>
      <table className="tbl"><thead><tr><th>Lüfter</th><th>Q_max</th><th>p_max</th><th>Leistung</th></tr></thead><tbody>
        {([25, 30, 40, 50, 60] as const).map(sz => { const a = FAN_ANCHOR[sz]; return <tr key={sz}><td><b>{sz} mm</b> („{SPEED_LABEL[a.cls]}")<div className="sub">{a.src}</div></td><td>{fmt(a.q, 1)} m³/h</td><td>{fmt(a.p, 1)} Pa</td><td>{fmt(a.pel, 2)} W{a.pelEstimate ? ' (Schätzung)' : ''}</td></tr> })}
      </tbody></table>
      <p className="hint">Je Baugröße ein belegter Lüfter. Andere Drehzahlklassen sind Schätzungen über die Ähnlichkeitsgesetze (Drehzahl leise {fmt(SPEED_FACTOR.low, 2)} · normal 1 · schnell {fmt(SPEED_FACTOR.high, 2)}; Q ~ n, p ~ n², Leistung ~ n³). Die Spannung (5/12/24 V) ändert die Kennlinie nicht. Mit Datenblatt eigene Werte beim Lüfter eintragen.</p>
    </details>
  </div>
}
