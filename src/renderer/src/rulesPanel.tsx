// Regelprüfung (DRC) und Regel-Editor für die Seitenleiste des Layout-Editors.
import { NotChecked, type Drc } from './safeDrc'
import type { Board, Vec2 } from '@core/model'
import { DRC_LABEL, DRC_ORDER, drcWaivable, type DrcResult } from '@core/drc'
import { removeWaiver } from '@core/review/waivers'
import { WaiveButton } from './waiverUi'
import { useMemo, useState } from 'react'
import { GAP_ASK, slip } from './numInput'
import { mainsNets } from '@core/safety/mains'
import { FAB_PROFILES, HOLE_PLATING_SOURCE, defaultRules, fabById, fabOf, rulesBelowFab, withReserve, type DesignRules, type NetClass } from '@core/rules'
import './rulesPanel.css'
import { ColorPick } from './netPanel'

export const de = (v: number | undefined) => v === undefined ? '' : String(+v.toFixed(4)).replace('.', ',')
/** Via einer Klasse nach Eingabe von Ø oder Bohrung: Das andere Maß bleibt, der Ring bleibt möglich; leer = wieder wie die Grundregel */
const classVia = (rules: DesignRules, c: NetClass, p: { d?: number } | { drill?: number }): NetClass['viaStd'] => {
  const now = c.viaStd ?? rules.viaStd ?? { d: rules.viaDia, drill: rules.viaDrill }
  if (('d' in p ? p.d : (p as { drill?: number }).drill) === undefined) return undefined
  const v = { ...now, ...p } as { d: number; drill: number }, ring = Math.max(0.05, (now.d - now.drill) / 2)
  if (v.d <= v.drill) { if ('d' in p) v.drill = Math.max(0.1, +(v.d - 2 * ring).toFixed(3)); else v.d = +(v.drill + 2 * ring).toFixed(3) }
  return v.d > v.drill ? v : undefined
}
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

export function DrcList({ drc, focus, board, onChange }: { drc: Drc; focus(p: Vec2): void; /** mit beidem: Warnungen lassen sich freigeben */ board?: Board; onChange?(b: Board): void }) {
  if (drc.failed) return <NotChecked why={drc.failed} />
  const groups = DRC_ORDER.map(kind => ({ kind, items: drc.violations.filter(v => v.kind === kind) })).filter(g => g.items.length)
  return <>
    <div className={drc.errors ? 'advice err' : drc.warnings ? 'advice' : 'hint'}>
      {drc.errors || drc.warnings ? <b>{drc.errors} Fehler, {drc.warnings} Hinweis{drc.warnings === 1 ? '' : 'e'}</b> : 'Keine Regelverletzung. '}
      Geprüft gegen {drc.fab.name}{drc.rules.origin ? ` und die Regeln ${drc.rules.origin}` : ''}.{drc.waived.length > 0 && <> {drc.waived.length} Warnung{drc.waived.length === 1 ? '' : 'en'} freigegeben (unten).</>}
    </div>
    {drc.notes?.map((n, i) => <div key={i} className="hint" onClick={() => focus(n.at)} title={n.layer}>{n.text}</div>)}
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

const KEYS = new Set<string>(['clearance', 'clearanceStd', 'trackWidth', 'trackStd', 'viaDia', 'viaDrill', 'viaStd', 'viaRing', 'holeToHole', 'holeToCopper', 'edge', 'edgeStd', 'viaPlating'])
/** Regeln samt der Namen der Werte, die hier von Hand gesetzt wurden – die Herkunft der übrigen steht in origin */
type Own = DesignRules & { own?: string[] }
export type RuleKey = 'clearance' | 'clearanceStd' | 'trackWidth' | 'trackStd' | 'viaDia' | 'viaDrill' | 'viaStd' | 'viaRing' | 'holeToHole' | 'holeToCopper' | 'edge' | 'edgeStd' | 'viaPlating'
/** Woher ein Wert stammt. Nennt die Datei Regeln und der Wert gleicht der Vorgabe, ist offen, ob er aus ihr kommt – das steht dann so da. */
export function ruleOrigin(board: Board, rules: DesignRules, key: RuleKey): { tag: 'eigen' | 'Datei' | 'Vorgabe' | 'Fertiger'; why: string } {
  const own = (rules as Own).own ?? [], fab = fabOf(rules, board), given = board.rules as Partial<DesignRules> | undefined, v = JSON.stringify(rules[key]), std = JSON.stringify(defaultRules(board)[key])
  if (own.includes(key)) return { tag: 'eigen', why: 'Hier eingetragen' }
  if (rules[key] === undefined) return { tag: 'Fertiger', why: `Kein eigener Wert, es gilt die Grenze des Fertigers (${fab.name}, abgelesen ${fab.checked})` }
  if (!given || given[key] === undefined) return { tag: 'Vorgabe', why: key.endsWith('Std') ? 'Übliches Maß dieser Platine, keine Regel aus der Datei' : `Vorgabe zum Fertigungsprofil ${fab.name}; die Platine bringt keine eigene Regel mit` }
  if (!rules.origin) return { tag: 'eigen', why: 'Im Projekt gespeichert' }
  return v === std ? { tag: 'Vorgabe', why: `Entspricht der Vorgabe. Ob die Datei diesen Wert nennt, ist nicht festgehalten (übrige Regeln ${rules.origin})` } : { tag: 'Datei', why: `Regel ${rules.origin}` }
}
/** KiCad ab Version 6 legt Regeln und Netzklassen in die Projektdatei; ohne sie gelten hier nur Vorgaben */
export const missingProject = (board: Board, rules: DesignRules): boolean => board.source === 'kicad' && !rules.origin && !(rules as Own).own?.length && !rules.classes.length
const Src = ({ board, rules, keys }: { board: Board; rules: DesignRules; keys: RuleKey[] }) => {
  const l = keys.map(k => ruleOrigin(board, rules, k)), tags = [...new Set(l.map(x => x.tag))]
  return <small className={'src' + (tags.includes('eigen') ? ' own' : '')} title={[...new Set(l.map(x => x.why))].join('\n')}>{tags.join(' / ')}</small>
}
export function RulesEditor({ board, rules, onChange }: { board: Board; rules: DesignRules; onChange(r: DesignRules): void }) {
  // unbekanntes Fertigungsprofil (fremde oder neuere Datei): das zur Platine passende gilt, wie in der Regelprüfung
  const fab = fabOf(rules, board), mains = useMemo(() => mainsNets(board).size > 0, [board])
  const set = (p: Partial<DesignRules>) => {
    // von Hand gesetzte Werte merken; geleerte gelten wieder als nicht gesetzt
    const own = new Set((rules as Own).own ?? []); for (const [k, v] of Object.entries(p)) if (KEYS.has(k)) { if (v === undefined) own.delete(k); else own.add(k) }
    onChange({ ...rules, ...p, own: own.size ? [...own] : undefined } as Own)
  }
  // Ein Tippfehler (12 statt 0,12) träfe jedes Netz: ab 2 mm erst nachfragen
  const [wide, setWide] = useState<{ key: 'clearance' | 'clearanceStd'; v: number } | null>(null), [asked, setAsked] = useState(0)
  const put = (key: 'clearance' | 'clearanceStd', v: number | undefined) => { setWide(null); setAsked(n => n + 1); set({ [key]: key === 'clearanceStd' && !(v && v > rules.clearance) ? undefined : v }) }
  const gap = (key: 'clearance' | 'clearanceStd', v: number | undefined) => v !== undefined && v >= GAP_ASK && v > (rules[key] ?? 0) ? setWide({ key, v }) : put(key, v)
  const src = (...keys: RuleKey[]) => <Src board={board} rules={rules} keys={keys} />, strange = board.rules?.fab !== undefined && !fabById(board.rules.fab)
  const setClass = (i: number, p: Partial<NetClass>) => set({ classes: rules.classes.map((c, k) => k === i ? { ...c, ...p } : c) })
  const below = rulesBelowFab(rules, fab)
  const parts = Object.entries(rules.partClearance ?? {})
  return <details className="rules" data-help="layout-rules">
    <summary>Regeln und Netzklassen</summary>
    {missingProject(board, rules) && <div className="advice"><b>Ohne KiCad-Projektdatei geöffnet</b>Entwurfsregeln und Netzklassen stehen bei KiCad in der Datei .kicad_pro. Sie fehlte beim Öffnen, deshalb gelten hier Vorgaben. Liegt sie neben der Platine (gleicher Name), liest BoardLab sie beim nächsten Öffnen mit.</div>}
    {strange && <div className="advice"><b>Fertigungsprofil unbekannt</b>Die Datei nennt „{String(board.rules!.fab).slice(0, 40)}“, das gibt es hier nicht. Es gilt {fab.name}.</div>}
    <p className="hint srckey">Unter jeder Regel steht, woher ein Wert kommt: aus der Datei, vom Fertiger, als Vorgabe oder selbst eingetragen.</p>
    <label className="field"><span>Fertigung</span><select value={fab.id} onChange={e => set({ fab: e.target.value })}>{FAB_PROFILES.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <div className="hint">Grenzen: Bahn/Abstand {de(fab.track)} mm, Via {de(fab.viaDia)}/{de(fab.viaDrill)} mm, Restring Durchsteckpad {de(fab.pthRing)} mm, Kante {de(fab.edge)} mm, Lötstoppsteg {de(fab.maskBridge)} mm, Druck {de(fab.silkWidth)} mm. Quelle: {fab.source}, abgelesen {fab.checked}.</div>
    <label className="field" title="Links der kleinste erlaubte Abstand (Regelprüfung), rechts der Abstand beim Verlegen – leer = wie links. Der Autorouter geht nur dort auf das Minimum, wo es sonst keinen Weg gibt."><span>Kupferabstand ab / neu{src('clearance', 'clearanceStd')}</span><span className="pair" key={asked}><Num value={rules.clearance} onCommit={v => v && gap('clearance', v)} /><Num optional value={rules.clearanceStd} placeholder={de(rules.clearance)} onCommit={v => gap('clearanceStd', v)} /></span></label>
    {wide && <div className="advice" role="alert"><b>{de(wide.v)} mm Abstand für alle Netze?</b>Üblich sind 0,1 bis 0,5 mm (Richtwert). So ein Abstand macht fast jede Stelle zum Fehler, und die Prüfung dauert lange. Brauchen nur einzelne Netze mehr Abstand, etwa Netzspannung, unten eine Netzklasse anlegen.
      <div className="row">{slip(wide.v) !== undefined && <button className="primary" onClick={() => put(wide.key, slip(wide.v)!)}>{de(slip(wide.v))} mm nehmen</button>}<button onClick={() => put(wide.key, wide.v)}>{de(wide.v)} mm übernehmen</button><button onClick={() => { setWide(null); setAsked(n => n + 1) }}>Alten Wert behalten</button></div></div>}
    <label className="field" title="Links die kleinste erlaubte Breite (Regelprüfung), rechts die Breite für neue Bahnen – leer = wie links"><span>Leiterbahn ab / neu{src('trackWidth', 'trackStd')}</span><span className="pair"><Num value={rules.trackWidth} onCommit={v => v && set({ trackWidth: v })} /><Num optional value={rules.trackStd} placeholder={de(rules.trackWidth)} onCommit={v => set({ trackStd: v && v > rules.trackWidth ? v : undefined })} /></span></label>
    <label className="field"><span>Via Ø / Bohrung ab{src('viaDia', 'viaDrill')}</span><span className="pair"><Num value={rules.viaDia} onCommit={v => v && set({ viaDia: v })} /><Num value={rules.viaDrill} onCommit={v => v && set({ viaDrill: v })} /></span></label>
    <label className="field" title="Kupferring um die Bohrung eines Vias. Leer = nur die Grenze des Fertigers; sein Wert gilt immer als Untergrenze"><span>Restring Via ab{src('viaRing')}</span><span className="pair"><Num optional value={rules.viaRing} placeholder={de(fab.viaRing)} onCommit={v => set({ viaRing: v })} /><em>mm</em></span></label>
    <label className="field" title="Abstand zwischen zwei Bohrungen, Wand zu Wand. Leer = nur die Grenze des Fertigers"><span>Bohrung zu Bohrung{src('holeToHole')}</span><span className="pair"><Num optional value={rules.holeToHole} placeholder={de(fab.holeToHoleVia)} onCommit={v => set({ holeToHole: v })} /><em>mm</em></span></label>
    <label className="field" title="Abstand von der Bohrungswand zu fremdem Kupfer. Leer = nur die Grenzen des Fertigers"><span>Kupfer zu Bohrung{src('holeToCopper')}</span><span className="pair"><Num optional value={rules.holeToCopper} placeholder={de(fab.viaToTrack)} onCommit={v => set({ holeToCopper: v })} /><em>mm</em></span></label>
    <label className="field" title="Links der kleinste erlaubte Abstand von Kupfer zu Kante und Ausschnitten, rechts der empfohlene für Leiterbahnen – leer = wie links. Neue Bahnen halten ihn ein, die Regelprüfung nennt Bahnen darunter als Hinweis."><span>Abstand zur Kante ab / neu{src('edge', 'edgeStd')}</span><span className="pair"><Num value={rules.edge} onCommit={v => v && set({ edge: v })} /><Num optional value={rules.edgeStd} placeholder={de(rules.edge)} onCommit={v => set({ edgeStd: v && v > rules.edge ? v : undefined })} /></span></label>
    {(mains || rules.mainsOvc === 3) && <label className="field" title="Überspannungskategorie nach IEC 60664-1. II: Geräte, die über einen Stecker an der Steckdose hängen. III: fest an die Hausinstallation angeschlossen, z. B. in der Verteilung oder hinter einer Klemme – dort sind die Stoßspannungen höher, die Regelprüfung verlangt größere Luftstrecken."><span>Netzanschluss</span><select value={rules.mainsOvc ?? 2} onChange={e => set({ mainsOvc: e.target.value === '3' ? 3 : undefined })}><option value={2}>mit Stecker (Kategorie II)</option><option value={3}>fest verdrahtet (Kategorie III)</option></select></label>}
    <label className="field" data-help="via-plating" title={`Kupferdicke der Hülse in Vias und Durchsteck-Pads – für Strom je Via, Belastbarkeit und Wärme durch die Platine. Leer = Wert des Fertigungsprofils: ${fab.holePlating * 1000} µm (${HOLE_PLATING_SOURCE}). Zum Vergleich IPC-6012 Mindest-Durchschnitt Klasse 2: 20 µm, Klasse 3: 25 µm.`}><span>Hülse (Via-Kupfer){src('viaPlating')}</span><span className="pair"><Num value={rules.viaPlating === undefined ? undefined : +(rules.viaPlating * 1000).toFixed(1)} placeholder={String(fab.holePlating * 1000)} optional onCommit={v => set({ viaPlating: v === undefined ? undefined : v / 1000 })} /><em>µm</em></span></label>
    <label className="check line" title="Aus: Leiterbahnen nur waagerecht, senkrecht oder im 45°-Winkel – schräge Stücke meldet die Regelprüfung als Hinweis, und beim Verschieben bekommen gedehnte Bahnen einen 45°-Knick"><input type="checkbox" checked={!!rules.anyAngle} onChange={e => set({ anyAngle: e.target.checked || undefined })} />Beliebige Winkel zulassen</label>
    {board.copperLayers.length > 2 && <label className="check line" title="Aus: Der Router hält innere Masseebenen frei von anderen Netzen und lässt lieber etwas offen. An: Er darf hindurch, wenn es sonst keinen Weg gibt – jede Bahn dort schneidet einen Schlitz in die Masse. Bahnen von Hand gehen immer."><input type="checkbox" checked={!!rules.planeTracks} onChange={e => set({ planeTracks: e.target.checked || undefined })} />Router darf durch innere Masseebenen</label>}
    {below.length > 0 && <div className="advice">{below.map((t, i) => <div key={i}>{t}</div>)}</div>}
    <div className="row">
      <button onClick={() => set({ clearance: fab.space, trackWidth: fab.track, viaDrill: fab.viaDrill, viaDia: fab.viaDia, edge: fab.edge, trackStd: undefined, viaStd: undefined, clearanceStd: undefined, edgeStd: undefined, origin: undefined })} title="Grundregeln auf das setzen, was der Hersteller gerade noch fertigt">Fertigungsgrenze</button>
      <button onClick={() => { const r = withReserve(board, rules); set(Object.fromEntries(Object.entries(r).filter(([k, v]) => rules[k as keyof DesignRules] !== v))) }} title="Bequeme Werte mit Reserve: 0,15 mm Bahn und Abstand, Via 0,6/0,3 mm">Mit Reserve</button>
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
        <label title="Via für neue Bahnen dieser Klasse: Durchmesser. Leer = wie die Grundregel"><span>Via Ø neu</span><Num optional value={c.viaStd?.d} placeholder={de((rules.viaStd ?? { d: rules.viaDia }).d)} onCommit={v => setClass(i, { viaStd: classVia(rules, c, { d: v }) })} /></label>
        <label title="Via für neue Bahnen dieser Klasse: Bohrung"><span>Bohrung neu</span><Num optional value={c.viaStd?.drill} placeholder={de((rules.viaStd ?? { drill: rules.viaDrill }).drill)} onCommit={v => setClass(i, { viaStd: classVia(rules, c, { drill: v }) })} /></label>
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
