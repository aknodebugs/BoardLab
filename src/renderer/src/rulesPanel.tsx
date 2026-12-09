// Regelprüfung (DRC) und Regel-Editor für die Seitenleiste des Layout-Editors.
import type { Board, Vec2 } from '@core/model'
import { DRC_LABEL, DRC_ORDER, drcWaivable, type DrcResult } from '@core/drc'
import { removeWaiver } from '@core/review/waivers'
import { WaiveButton } from './waiverUi'
import { FAB_PROFILES, HOLE_PLATING_SOURCE, fabById, rulesBelowFab, withReserve, type DesignRules, type NetClass } from '@core/rules'
import { ColorPick } from './netPanel'

export const de = (v: number | undefined) => v === undefined ? '' : String(+v.toFixed(4)).replace('.', ',')
/** Zahlenfeld, das bei Enter oder beim Verlassen übernimmt. Leer = kein eigener Wert. */
export function Num({ value, onCommit, placeholder, optional, allowZero, allowNegative }: { value: number | undefined; onCommit(v: number | undefined): void; placeholder?: string; optional?: boolean; allowZero?: boolean; allowNegative?: boolean }) {
  return <input key={de(value)} defaultValue={de(value)} placeholder={placeholder} inputMode="decimal"
    onBlur={e => {
      const t = e.target.value.trim().replace(',', '.')
      if (!t) { if (optional && value !== undefined) onCommit(undefined); else e.target.value = de(value); return }
      const n = parseFloat(t)
      if (Number.isFinite(n) && (n > 0 || (allowZero && n === 0) || (allowNegative && n < 0))) { if (n !== value) onCommit(n) } else e.target.value = de(value)
    }}
    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
}
function Text({ value, onCommit, placeholder }: { value: string; onCommit(v: string): void; placeholder?: string }) {
  return <input key={value} defaultValue={value} placeholder={placeholder} onBlur={e => { if (e.target.value !== value) onCommit(e.target.value) }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
}

export function DrcList({ drc, focus, board, onChange }: { drc: DrcResult; focus(p: Vec2): void; /** mit beidem: Warnungen lassen sich freigeben */ board?: Board; onChange?(b: Board): void }) {
  const groups = DRC_ORDER.map(kind => ({ kind, items: drc.violations.filter(v => v.kind === kind) })).filter(g => g.items.length)
  return <>
    <div className={drc.errors ? 'advice err' : drc.warnings ? 'advice' : 'hint'}>
      {drc.errors || drc.warnings ? <b>{drc.errors} Fehler, {drc.warnings} Hinweis{drc.warnings === 1 ? '' : 'e'}</b> : 'Keine Regelverletzung. '}
      Geprüft gegen {drc.fab.name}{drc.rules.origin ? ` und die Regeln ${drc.rules.origin}` : ''}.{drc.waived.length > 0 && <> {drc.waived.length} Warnung{drc.waived.length === 1 ? '' : 'en'} freigegeben (unten).</>}
    </div>
    {groups.map(g => {
      const err = g.items.filter(v => v.severity === 'error').length
      return <details key={g.kind} className="drcgroup" open={err > 0 && g.items.length <= 12}>
        <summary className={err ? 'err' : ''}><span>{DRC_LABEL[g.kind]}</span><em>{g.items.length}</em></summary>
        <div className="list checks">{g.items.slice(0, 150).map((v, i) => <div key={i} className={v.severity === 'error' ? 'item short' : 'item'} onClick={() => focus(v.at)} title={v.text + (v.layer ? ` · ${v.layer}` : '')}><span>{v.text}</span>{board && onChange && v.severity === 'warn' && <WaiveButton items={[drcWaivable(v)]} board={board} onChange={onChange} label="Freigeben …" />}</div>)}
          {g.items.length > 150 && <div className="item"><span>… und {g.items.length - 150} weitere</span></div>}</div>
      </details>
    })}
    {drc.waived.length > 0 && <details className="drcgroup waived">
      <summary><span>Freigegeben</span><em>{drc.waived.length}</em></summary>
      <div className="list checks">{drc.waived.slice(0, 150).map((w, i) => <div key={i} className="item waived" onClick={() => focus(w.item.at)} title={w.item.text}>
        <span>{w.item.text}<small className="reason">Begründung: {w.waiver.reason}</small></span>
        {board && onChange && <button className="link" onClick={e => { e.stopPropagation(); onChange({ ...board, waivers: removeWaiver(board.waivers, w.waiver.key) }) }}>Rückgängig</button>}</div>)}</div>
    </details>}
  </>
}

export function RulesEditor({ board, rules, onChange }: { board: Board; rules: DesignRules; onChange(r: DesignRules): void }) {
  const fab = fabById(rules.fab)!
  const set = (p: Partial<DesignRules>) => onChange({ ...rules, ...p })
  const setClass = (i: number, p: Partial<NetClass>) => set({ classes: rules.classes.map((c, k) => k === i ? { ...c, ...p } : c) })
  const below = rulesBelowFab(rules, fab)
  const parts = Object.entries(rules.partClearance ?? {})
  return <details className="rules" data-help="layout-rules">
    <summary>Regeln und Netzklassen</summary>
    <label className="field"><span>Fertigung</span><select value={rules.fab} onChange={e => set({ fab: e.target.value })}>{FAB_PROFILES.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <div className="hint">Grenzen: Bahn/Abstand {de(fab.track)} mm, Via {de(fab.viaDia)}/{de(fab.viaDrill)} mm, Restring Durchsteckpad {de(fab.pthRing)} mm, Kante {de(fab.edge)} mm, Lötstoppsteg {de(fab.maskBridge)} mm, Druck {de(fab.silkWidth)} mm. Quelle: {fab.source}, abgelesen {fab.checked}.</div>
    <label className="field"><span>Kupferabstand</span><span className="pair"><Num value={rules.clearance} onCommit={v => v && set({ clearance: v })} /><em>mm</em></span></label>
    <label className="field"><span>Leiterbahnbreite ab</span><span className="pair"><Num value={rules.trackWidth} onCommit={v => v && set({ trackWidth: v })} /><em>mm</em></span></label>
    <label className="field"><span>Via Ø / Bohrung ab</span><span className="pair"><Num value={rules.viaDia} onCommit={v => v && set({ viaDia: v })} /><Num value={rules.viaDrill} onCommit={v => v && set({ viaDrill: v })} /></span></label>
    <label className="field"><span>Abstand zur Kante</span><span className="pair"><Num value={rules.edge} onCommit={v => v && set({ edge: v })} /><em>mm</em></span></label>
    <label className="field" data-help="via-plating" title={`Kupferdicke der Hülse in Vias und Durchsteck-Pads – für Strom je Via, Belastbarkeit und Wärme durch die Platine. Leer = Wert des Fertigungsprofils: ${fab.holePlating * 1000} µm (${HOLE_PLATING_SOURCE}). Zum Vergleich IPC-6012 Mindest-Durchschnitt Klasse 2: 20 µm, Klasse 3: 25 µm.`}><span>Hülse (Via-Kupfer)</span><span className="pair"><Num value={rules.viaPlating === undefined ? undefined : +(rules.viaPlating * 1000).toFixed(1)} placeholder={String(fab.holePlating * 1000)} optional onCommit={v => set({ viaPlating: v === undefined ? undefined : v / 1000 })} /><em>µm</em></span></label>
    <label className="check line" title="Aus: Leiterbahnen nur waagerecht, senkrecht oder im 45°-Winkel – schräge Stücke meldet die Regelprüfung als Hinweis, und beim Verschieben bekommen gedehnte Bahnen einen 45°-Knick"><input type="checkbox" checked={!!rules.anyAngle} onChange={e => set({ anyAngle: e.target.checked || undefined })} />Beliebige Winkel zulassen</label>
    {below.length > 0 && <div className="advice">{below.map((t, i) => <div key={i}>{t}</div>)}</div>}
    <div className="row">
      <button onClick={() => onChange({ ...rules, clearance: fab.space, trackWidth: fab.track, viaDrill: fab.viaDrill, viaDia: fab.viaDia, edge: fab.edge, origin: undefined })} title="Grundregeln auf das setzen, was der Hersteller gerade noch fertigt">Fertigungsgrenze</button>
      <button onClick={() => onChange(withReserve(board, rules))} title="Bequeme Werte mit Reserve: 0,15 mm Bahn und Abstand, Via 0,6/0,3 mm">Mit Reserve</button>
    </div>
    <h4>Netzklassen</h4>
    {!rules.classes.length && <div className="hint">Keine. Eine Klasse fasst Netze zusammen, die breitere Bahnen oder mehr Abstand brauchen – etwa Versorgung oder Netzspannung.</div>}
    {rules.classes.map((c, i) => <div key={i} className="netclass">
      <div className="row"><ColorPick value={c.color} title="Farbe der Klasse im Layout" onPick={color => setClass(i, { color })} /><Text value={c.name} placeholder="Name" onCommit={v => setClass(i, { name: v.trim() || c.name })} /><button onClick={() => set({ classes: rules.classes.filter((_, k) => k !== i) })} title="Klasse löschen">✕</button></div>
      <Text value={c.nets.join(', ')} placeholder="Netze, z. B. +5V, GND, V*" onCommit={v => setClass(i, { nets: v.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean) })} />
      <div className="quad">
        <label><span>Abstand</span><Num optional value={c.clearance} placeholder={de(rules.clearance)} onCommit={v => setClass(i, { clearance: v })} /></label>
        <label title="Abstand zwischen Netzen derselben Klasse, z. B. L gegen N"><span>intern</span><Num optional value={c.inner} placeholder="wie Abstand" onCommit={v => setClass(i, { inner: v })} /></label>
        <label><span>Breite ab</span><Num optional value={c.trackWidth} placeholder={de(rules.trackWidth)} onCommit={v => setClass(i, { trackWidth: v })} /></label>
        <label title="Dauerstrom, den die Netze dieser Klasse tragen sollen. Zu schmale Leiterbahnen färbt das Layout rot."><span>Strom A</span><Num optional value={c.current} placeholder="–" onCommit={v => setClass(i, { current: v })} /></label>
      </div>
    </div>)}
    <button className="wide" onClick={() => set({ classes: [...rules.classes, { name: `Klasse ${rules.classes.length + 1}`, nets: [] }] })}>Netzklasse anlegen</button>
    {parts.length > 0 && <>
      <h4>Eigener Abstand an Bauteilen</h4>
      {parts.map(([ref, v]) => <label key={ref} className="field"><span>{ref}</span><span className="pair"><Num value={v} onCommit={n => n && set({ partClearance: { ...rules.partClearance, [ref]: n } })} /><button onClick={() => { const pc = { ...rules.partClearance }; delete pc[ref]; set({ partClearance: Object.keys(pc).length ? pc : undefined }) }}>✕</button></span></label>)}
    </>}
    <div className="hint">Muster mit * sind erlaubt (V* trifft VBUS und VIN). Trifft ein Netz mehrere Klassen, gilt die obere.</div>
  </details>
}
