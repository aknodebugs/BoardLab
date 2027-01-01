// Strom & Wärme, Stufen Einfach und Fortgeschritten: Eingetragen wird, was an den Steckern anliegt (Versorgung und Last). Daraus rechnet der
// Leistungsbaum (core/current/tree.ts) alle Ströme, Verluste und Schienen. Die Stufe Experte ist die bisherige Oberfläche (flowPanel, thermalPanel).
import { useMemo, useState, type ReactNode } from 'react'
import type { Board } from '@core/model'
import { setNetVoltageTool } from '@core/design/netVolts'
import { hasLoad, plugInput, setPlug, unitsOf, type PlugInput, type PlugRole, type PlugRow } from '@core/current/plugs'
import { TRUST_LABEL } from '@core/calc/basis'
import type { LoadCase } from '@core/current/plugInput'
import { confirmPlugs } from '@core/current/plugAsk'
import { ampConflicts } from '@core/current/treeUse'
import { ampSay, powerTree, wattSay, type PowerTree, type TreeNode } from '@core/current/tree'
import { DecField } from './lossFields'
import { deNum } from './numText'
import { fmt } from './util'
import './plugPanel.css'

export type Level = 'einfach' | 'fortgeschritten' | 'experte'
const LEVELS: [Level, string, string][] = [['einfach', 'Einfach', 'Nur eintragen, was an den Steckern anliegt'], ['fortgeschritten', 'Fortgeschritten', 'Dazu Ströme je Schiene, Betriebsfälle und Kühlung'], ['experte', 'Experte', 'Jeden Pin und jedes Bauteil einzeln']]
export function LevelBar({ level, setLevel }: { level: Level; setLevel: (l: Level) => void }) {
  return <div className="seg plevel" role="group" aria-label="Umfang der Eingabe">{LEVELS.map(([k, t, tip]) => <button key={k} className={level === k ? 'on' : ''} aria-pressed={level === k} title={tip} onClick={() => setLevel(k)}>{t}</button>)}</div>
}
/** Ansicht des Bildes: bei „Experte" wie bisher offen, sonst eingeklappt, damit die Eingaben oben stehen */
export const FlowFold = ({ open, children }: { open: boolean; children: ReactNode }) => open ? <>{children}</> : <details className="pmore pview"><summary>Ansicht <small>Ströme, Wärme, Farbe, Lage</small></summary>{children}</details>

/** Lange Aufzählungen kürzen, damit die Zeile lesbar bleibt */
const few = (l: string[], sep: string) => l.length > 5 ? `${l[0]} und ${l.length - 1} weitere` : l.join(sep)
const clean = (n: string) => n.replace(/^\//, '')
const ROLE: Record<PlugRole, string> = { quelle: 'Versorgung', last: 'Last', masse: 'Masse', signal: 'Signal' }
type Unit = 'ohm' | 'watts' | 'amps'
const UNIT: Record<Unit, string> = { ohm: 'Ω', watts: 'W', amps: 'A' }

/** Eine Zeile: Stecker, Netz, Rolle, Werte */
function Row({ board, row, onView, onPick, askVolts }: { /** Spannung der Last erfragen: Davor sitzt ein Transistor, der regelt */ askVolts?: string; board: Board; row: PlugRow; onView: (b: Board) => void; onPick: (ref: string) => void }) {
  const units = unitsOf(row), i = row.input, has = units.find(u => i[u] !== undefined), [pick, setPick] = useState<Unit>(), unit = pick && units.includes(pick) ? pick : has ?? (row.role === 'quelle' ? 'amps' : units[0]), shown = has === unit ? i[unit] : undefined, before = has && has !== unit ? `${deNum(i[has]!)} ${UNIT[has]}` : undefined, [last, setLast] = useState<PlugInput>(), [range, setRange] = useState(false)
  const own = (row.key.startsWith('#') ? board.plugs?.[row.key] : plugInput(board, row.nets[0])) ?? {}, key = row.key, names = few(row.nets.map(n => clean(board.nets[n])), ' / '), what = `${few(row.refs, ', ')} ${names}`
  const put = (p: PlugInput) => onView(setPlug(board, key, Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined))))
  const value = (v: number | undefined, u: Unit = unit) => { setPick(undefined); put({ role: own.role, volts: own.volts, ...(v === undefined ? {} : { [u]: v }) }) }
  const volts = (min: number | undefined, max: number | undefined) => { const net = board.nets[row.nets[0]]; if (row.kind === 'netz') { put({ ...own, volts: min }); return } if (min === undefined && !row.volts?.given) return; const { role: _r, ...rest } = own, mark = (b: Board) => setPlug(b, key, min !== undefined ? { ...own, role: 'quelle' } : row.guess === 'quelle' ? rest : own); try { onView(mark(setNetVoltageTool(board, min === undefined ? { net } : max !== undefined && max !== min ? { net, min: Math.min(min, max), max: Math.max(min, max) } : { net, volts: min }).board)) } catch { /* unmöglicher Wert: Das Feld nennt den Bereich */ } }
  const given = row.volts?.given ? row.volts : undefined, wide = range || !!given && given.max > given.min, none = i.amps === 0 || i.watts === 0
  return (
    <li className={`prow${row.role === 'last' && !has && row.main ? ' need' : ''}`}>
      <div className="ph"><button className="link" title={`${row.refs[0]} auf der Platine zeigen`} onClick={() => onPick(row.refs[0])}><b>{few(row.refs, ', ')}</b></button><span title={row.why}>{row.title} <small>{names}</small></span>
        <select aria-label={`Art von ${what}`} title={row.why} value={row.role} onChange={e => { const r = e.target.value as PlugRole; put({ ...own, role: r === row.guess ? undefined : r }) }}>{(Object.keys(ROLE) as PlugRole[]).map(r => <option key={r} value={r}>{ROLE[r]}{r === row.guess ? '' : ' (eigene Wahl)'}</option>)}</select></div>
      {row.role === 'quelle' && <div className="pf">
        <label>Spannung<DecField label={`Spannung ${what}`} unit={wide ? '' : 'V'} value={given ? wide ? given.min : given.nom : undefined} placeholder={row.volts ? deNum(row.volts.nom) : '?'} lo={-1000} hi={1000} width={58} title={row.volts ? `${deNum(row.volts.nom)} V: ${row.volts.how}` : 'Spannung an diesem Stecker'} onCommit={v => volts(v, wide ? given?.max : undefined)} /></label>
        {wide && <label>bis<DecField label={`höchste Spannung ${what}`} unit="V" value={given && given.max > given.min ? given.max : undefined} placeholder={row.volts ? deNum(row.volts.max) : '?'} lo={-1000} hi={1000} width={58} onCommit={v => volts(given?.min ?? row.volts?.nom ?? v, v)} /></label>}
        {!wide && row.kind !== 'netz' && <button className="link" title="Schwankt die Spannung, etwa am Akku: kleinsten und höchsten Wert eintragen" onClick={() => setRange(true)}>Bereich</button>}
        <label title="Freiwillig: was die Quelle liefern kann. BoardLab prüft damit, ob es reicht, und rechnet eine fehlende Last zurück">höchstens<DecField label={`Höchststrom ${what}`} unit="" value={shown} placeholder={before ?? 'frei'} lo={0} hi={50000} width={52} onCommit={v => value(v)} /></label><Units units={units} unit={unit} what={what} set={setPick} />
      </div>}
      {row.role === 'last' && <div className="pf">
        <DecField label={`Last ${what}`} unit="" value={none ? undefined : shown} placeholder={none ? 'nichts' : before ?? '?'} lo={0} hi={unit === 'ohm' ? 1e7 : unit === 'watts' ? 50000 : 2000} width={64} onCommit={v => v === undefined && !own.amps && !own.watts && !own.ohm ? undefined : value(v)} /><Units units={units} unit={unit} what={what} set={setPick} />
        {(askVolts || own.volts !== undefined) && !none && <label title={askVolts ?? 'Spannung, die im Betrieb an der Last liegt'}>bei<DecField label={`Spannung an der Last ${what}`} unit="V" value={own.volts} placeholder="?" lo={1} hi={1000} width={52} onCommit={v => put({ ...own, volts: v })} /></label>}
        <button className={none ? 'small on' : 'small'} aria-pressed={none} title="An diesem Anschluss hängt im Betrieb nichts. Noch einmal drücken holt den vorigen Wert zurück" onClick={() => { if (!none) { setLast(has ? own : undefined); value(0, 'amps') } else if (last) put(last); else value(undefined) }}>nichts</button>
        {askVolts && !none && <small title={askVolts}>Ein Transistor regelt den Strom: Welche Spannung liegt an der Last? Ohne sie bleibt sein Verlust offen.</small>}
        {row.from && <small>wie {row.from.replace(/^\//, '')}, eigener Wert möglich</small>}{row.kind === 'dreh' && <small>je Phase, effektiv</small>}
      </div>}
    </li>
  )
}
const Units = ({ units, unit, what, set }: { units: Unit[]; unit: Unit; what: string; set: (u: Unit) => void }) => <span className="seg small" role="group" aria-label={`Einheit ${what}`}>{units.map(u => <button key={u} className={u === unit ? 'on' : ''} aria-pressed={u === unit} onClick={() => set(u)}>{UNIT[u]}</button>)}</span>

/** Ein Zweig des Baums: Strom mit Bereich, Leistung, Verlust; die Herkunft steht aufgeklappt darunter */
function Node({ n, depth, top, onPick }: { n: TreeNode; depth: number; top: number; onPick: (ref: string) => void }) {
  const kids = n.children.filter(k => k.watts >= top * 0.002 || k.trust === 'fehlt' && !k.amps || depth < 1), gone = n.children.length - kids.length, big = n.watts >= top * 0.02 || n.least, [open, setOpen] = useState(depth < 5 && big && n.kind !== 'rest'), [info, setInfo] = useState(false)
  const none = n.trust === 'fehlt' && !n.amps
  return (
    <li>
      <div className={`tn ${n.kind}${none ? ' open' : ''}`}>
        {n.children.length > 0 ? <button className="tw" aria-expanded={open} aria-label={`${n.title} ${open ? 'zuklappen' : 'aufklappen'}`} onClick={() => setOpen(!open)}>{open ? '▾' : '▸'}</button> : <i className="tw" />}
        <button className="tt" title={`${n.from}. Klicken zeigt Bereich und Herkunft.`} aria-expanded={info} onClick={() => { setInfo(!info); if (n.refs[0]) onPick(n.refs[0]) }}>{n.title.replace(/(?<=[a-zä])(wandler|regler|brücke)/g, '\u00ad$1')}{n.kind === 'last' && n.trust !== 'gerechnet' && n.refs.length > 0 && !n.refs.some(r => n.title.includes(r)) && <small> {n.refs.slice(0, 3).join(', ')}{n.refs.length > 3 ? ' …' : ''}</small>}</button>
        {none ? <span className="tv dim">offen</span> : <span className="tv">{n.least && <small title="Nicht alle Lasten sind angegeben, der Strom kann höher sein">mind. </small>}{ampSay(n.amps)}</span>}
        <span className="tw2">{none ? '' : wattSay(n.watts)}</span>
      </div>
      {info && <p className="ti">{!none && <>{n.volts !== undefined && `${fmt(n.volts, 2)} V. `}Bereich {ampSay(n.lo)} bis {ampSay(n.hi)}{n.eff && n.eff > n.amps * 1.05 ? `, effektiv ${ampSay(n.eff)}` : ''}.{n.loss !== undefined && n.loss > 1e-4 ? ` Verlust ${wattSay(n.loss)}.` : ''} </>}{n.from}. <em>{TRUST_LABEL[n.trust]}</em></p>}
      {open && n.children.length > 0 && <ul>{kids.map((k, i) => <Node key={k.title + i} n={k} depth={depth + 1} top={top} onPick={onPick} />)}{gone > 0 && <li className="tgone">{gone === 1 ? 'ein kleiner Zweig' : `${gone} kleine Zweige`} unter {wattSay(top * 0.002)}</li>}</ul>}
    </li>
  )
}

/** Betriebsfälle: Last in Prozent, Tastgrad, Dauer */
function Cases({ board, music, onView, setDuration }: { /** ein Lautsprecherausgang ist da */ music: boolean; board: Board; onView: (b: Board) => void; setDuration: (s: number) => void }) {
  const l = board.loadCases ?? [], put = (next: LoadCase[]) => { const { loadCases: _, ...b } = board; onView(next.length ? { ...b, loadCases: next } : b) }
  const edit = (i: number, p: Partial<LoadCase>) => { const n = l.map((c, k) => k === i ? { ...c, ...p } : c); if (n[i].minutes === undefined) delete n[i].minutes; put(n); if (n[i].on && p.minutes) setDuration(p.minutes * 60) }
  const choose = (i: number) => { put(l.map(({ on: _, ...c }, k) => k === i ? { ...c, on: true as const } : c)); const m = l[i]?.minutes; if (m) setDuration(m * 60) }
  return (
    <>
      <h3 data-help="flow">Betriebsfälle</h3>
      {l.length > 0 && <ul className="pcases"><li><label className="pn"><input type="radio" name="pcase" checked={!l.some(c => c.on)} onChange={() => choose(-1)} />Volle Last, dauernd</label></li>
        {l.map((c, i) => <li key={i}><label className="pn"><input type="radio" name="pcase" checked={!!c.on} aria-label={`Fall ${c.name} rechnen`} onChange={() => choose(i)} /></label><input type="text" className="pname" aria-label="Name des Betriebsfalls" value={c.name} maxLength={40} onChange={e => edit(i, { name: e.target.value })} /><button className="link" title="Betriebsfall löschen" onClick={() => put(l.filter((_, k) => k !== i))}>löschen</button>
          <div className="pf"><label>Last<DecField label={`Last im Fall ${c.name}`} unit="%" value={c.load} lo={0} hi={200} width={46} onCommit={v => edit(i, { load: v ?? 100 })} /></label><label title="Anteil der Zeit unter Last. Gilt für Takte, die kürzer sind als etwa eine Minute: Die Wärme wird gemittelt">Tastgrad<DecField label={`Tastgrad im Fall ${c.name}`} unit="%" value={c.duty * 100} lo={0.1} hi={100} width={46} onCommit={v => edit(i, { duty: (v ?? 100) / 100 })} /></label><label title="Leer: Dauerbetrieb. Der Temperaturverlauf endet nach dieser Zeit">Dauer<DecField label={`Dauer im Fall ${c.name}`} unit="min" value={c.minutes} placeholder="∞" lo={0.01} hi={100000} width={46} onCommit={v => edit(i, { minutes: v })} /></label></div></li>)}</ul>}
      <button className="link" onClick={() => put([...l.map(({ on: _, ...c }) => c), { name: `Fall ${l.length + 1}`, load: 100, duty: l.length ? 1 : 0.5, on: true }])}>Betriebsfall anlegen</button>
      {music && !l.some(c => c.load === 12.5) && <button className="link" title="Musik braucht im Mittel weit weniger als ein Sinuston bei voller Aussteuerung. Ein Achtel der Leistung ist die übliche Annahme für die Erwärmung von Verstärkern" onClick={() => put([...l.map(({ on: _, ...c }) => c), { name: 'Musik, ein Achtel', load: 12.5, duty: 1, on: true }])}>Musik: ein Achtel der Leistung</button>}
    </>
  )
}
/** Strom je Schiene: gerechneter Wert, eigener Wert geht vor */
function Rails({ board, tree, onView }: { board: Board; tree: PowerTree; onView: (b: Board) => void }) {
  const rails = useMemo(() => { const m = new Map<number, TreeNode>(), walk = (n: TreeNode) => { if (n.kind === 'schiene' && n.net !== undefined && !m.has(n.net)) m.set(n.net, n); n.children.forEach(walk) }; tree.sources.forEach(walk); return [...m].filter(([n, x]) => x.amps >= 0.01 || board.plugs?.['=' + board.nets[n]]).sort((a, b) => b[1].watts - a[1].watts).slice(0, 16) }, [tree, board.plugs, board.nets])
  if (!rails.length) return null
  return (<><h3 data-help="flow">Strom je Schiene</h3><ul className="prails">{rails.map(([net, n]) => { const key = '=' + board.nets[net], own = board.plugs?.[key]?.amps; return <li key={net}><span title={n.from}>{n.title}{n.volts !== undefined && <small>{fmt(n.volts, 1)} V</small>}</span><DecField label={`Strom der Schiene ${n.title}`} unit="A" value={own} placeholder={`${n.least ? '≥ ' : ''}${deNum(n.amps, 3)}`} lo={0} hi={2000} width={74} title="Leer: gerechnet. Ein eigener Wert ersetzt die Summe aller Verbraucher dieser Schiene" onCommit={v => onView(setPlug(board, key, v === undefined ? undefined : { amps: v }))} /></li> })}</ul></>)
}

export function PlugPanel({ board, level, onView, onPick, setDuration, env, asks, ownPowers = [] }: {
  board: Board; level: Level; onView: (b: Board) => void; onPick: (ref: string) => void; setDuration: (s: number) => void
  /** Umgebungstemperatur, in der zweiten Stufe mit Kühlung */ env: ReactNode
  /** offene Angaben zu einzelnen Bauteilen, die nur die Stufe Experte zeigt */ asks: number
  /** Bauteile mit eigener Verlustleistung aus der Stufe Experte: Sie gelten hier weiter */ ownPowers?: string[]
}) {
  const tree = useMemo((): PowerTree | string => { try { return powerTree(board) } catch (e) { return (e as Error).message } }, [board.footprints, board.nets, board.plugs, board.netVolts, board.loadCases]) // eslint-disable-line react-hooks/exhaustive-deps
  if (typeof tree === 'string') return <p className="hint warn">Der Leistungsbaum ließ sich nicht rechnen: {tree}</p>
  const src = tree.rows.filter(r => r.role === 'quelle'), load = tree.rows.filter(r => r.role === 'last' && r.main), side = tree.rows.filter(r => r.role === 'last' && !r.main), rest = tree.rows.filter(r => r.role === 'masse' || r.role === 'signal'), open = side.filter(r => tree.unset.includes(r) || r.kind === 'kontakt' && !hasLoad(r.input)), isRow = (k: string) => tree.rows.some(r => r.key === k), parts = tree.questions.filter(q => q.key.startsWith('#') && !isRow(q.key) && !q.minor), minor = tree.questions.filter(q => q.minor && q.key.startsWith('#'))
  const charge = tree.questions.filter(q => q.key.startsWith('>')), clash = ampConflicts(board), need = tree.questions.filter(q => !q.minor && !q.key.startsWith('>') && (!q.key.startsWith('#') || isRow(q.key))), steer = new Map(need.filter(q => q.units[0] === 'volts' && tree.rows.some(r => r.key === q.key && r.role === 'last')).map(q => [q.key, `${q.text} ${q.why}`])), label = (k: string) => tree.rows.find(r => r.key === k)?.refs.join(', ') ?? k
  const list = (l: PlugRow[]) => <ul className="prows">{l.map(r => <Row key={r.key} askVolts={steer.get(r.key)} board={board} row={r} onView={onView} onPick={onPick} />)}</ul>
  const asked = (l: typeof parts) => <ul>{l.map(q => <li key={q.key}><span title={q.why}>{q.text}</span><DecField label={q.text} unit={q.units[0] === 'amps' ? 'A' : 'W'} value={undefined} placeholder="?" lo={0} hi={q.units[0] === 'amps' ? 2000 : 50000} width={64} onCommit={v => v === undefined ? undefined : onView(setPlug(board, q.key, { [q.units[0] === 'amps' ? 'amps' : 'watts']: v }))} /></li>)}</ul>
  return (
    <div className="pplug">
      <p className="hint">Neu: Ströme und Verluste vor der Bestellung gegenprüfen, besonders bei Akkuladung, Linearbetrieb und Motoren.</p>
      <h3 data-help="flow">Versorgung</h3>
      {src.length ? list(src) : <p className="hint warn">Keine Versorgung erkannt. Unter „Übrige Anschlüsse“ beim richtigen Stecker „Versorgung“ wählen.</p>}
      {src.length > 1 && <p className="hint">Jede Versorgung ist für sich gerechnet, als speise sie die Platine allein.</p>}
      {load.length > 0 && <><h3 data-help="flow">Last</h3>{list(load)}</>}
      {side.length > 0 && <details className="pmore" open={side.length <= 2 && !load.length || undefined}><summary>Weitere Ausgänge <small>{open.length ? `${open.length} von ${side.length} ohne Angabe` : `${side.length}, alle angegeben`}</small></summary>
        {list(side)}{open.length > 0 && <button className="link" title="Trägt an allen Ausgängen ohne Angabe „nichts“ ein" onClick={() => onView(open.reduce((b, r) => setPlug(b, r.key, { ...b.plugs?.[r.key], amps: 0 }), board))}>An den übrigen hängt nichts</button>}</details>}
      {rest.length > 0 && <details className="pmore" open={!src.length || undefined}><summary>Übrige Anschlüsse <small>Masse und Signale, {rest.length} ohne Rechnung</small></summary>{list(rest)}</details>}
      {parts.length + charge.length > 0 && <div className="pask"><h3>{parts.length + charge.length > 1 ? 'Angaben fehlen' : 'Eine Angabe fehlt'}</h3>{asked([...parts, ...charge])}</div>}
      {minor.length > 0 && <details className="pmore pask"><summary>Strom nicht bekannt <small>{minor.length} {minor.length === 1 ? 'Bauteil' : 'Bauteile'}, die Ströme davor sind Mindestwerte</small></summary>{asked(minor)}</details>}
      {Object.entries(board.plugs ?? {}).filter(([k]) => k.startsWith('#') && !isRow(k) && !src.some(r => r.refs.includes(k.slice(1)))).map(([k, v]) => <p key={k} className="hint">{v.amps !== undefined ? `Strom an ${k.slice(1)}: ${ampSay(v.amps)}` : `Leistung an ${k.slice(1)}: ${wattSay(v.watts ?? 0)}`} eingetragen. <button className="link" onClick={() => onView(setPlug(board, k, undefined))}>löschen</button></p>)}
      {Object.entries(board.plugs ?? {}).filter(([k]) => k.startsWith('>')).map(([k, v]) => <p key={k} className="hint">Ladestrom an {clean(k.slice(1))}: {ampSay(v.amps ?? 0)} eingetragen. <button className="link" onClick={() => onView(setPlug(board, k, undefined))}>löschen</button></p>)}
      {env}
      {level === 'fortgeschritten' && <><Cases board={board} music={tree.rows.some(r => r.kind === 'ton')} onView={onView} setDuration={setDuration} /><Rails board={board} tree={tree} onView={onView} /></>}
      {tree.ready && !Object.keys(board.plugs ?? {}).length && <p className="hint pneed">Die Versorgung ist aus der Schaltung gelesen. Wärme, Ströme und Prüfungen nutzen den Baum ab der ersten Angabe. <button className="small" onClick={() => onView(confirmPlugs(board))}>So übernehmen</button></p>}
      {need.length > 0 && <p className="hint pneed">Es fehlt noch: {need.map(q => q.units[0] === 'volts' ? `Spannung an ${label(q.key)}` : `Last an ${label(q.key)}`).join(', ')}.</p>}
      {tree.notes.map(n => <p key={n} className="hint warn">{n}</p>)}
      {clash.map(n => <p key={n} className="hint warn">{n}</p>)}
      {ownPowers.length > 0 && <p className="hint">Eigene Verlustleistung aus der Stufe Experte gilt weiter: {ownPowers.slice(0, 6).join(', ')}{ownPowers.length > 6 ? ` und ${ownPowers.length - 6} weitere` : ''}.</p>}
      {tree.sources.length > 0 && <><h3 data-help="flow">Leistungsbaum</h3>
        <ul className="ptree">{tree.sources.map((n, i) => <Node key={n.title + i} n={n} depth={0} top={n.watts} onPick={onPick} />)}</ul>
        <p className="hint">Ströme aus Versorgung und Last hergeleitet, Wirkungsgrade sind Richtwerte. {tree.unset.length > 0 && 'Ausgänge ohne Angabe sind nicht eingerechnet, die Ströme davor sind Mindestwerte. '}Zeile anklicken zeigt Bereich und Herkunft. Der Einschaltstrom (Laden der Kondensatoren, Anlauf von Motoren) ist nicht gerechnet.</p></>}
      {asks > 0 && <p className="hint">Bei {asks} Bauteilen ist die Verlustleistung geschätzt oder offen. Genauere Werte nimmt die Stufe Experte an.</p>}
    </div>
  )
}
