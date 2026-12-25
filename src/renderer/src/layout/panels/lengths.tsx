// Layout-Editor, Seitenleiste: Längen und Paare – Längengruppen, Differenzpaare, Angleichen mit Mäandern und Paare beim Verlegen
import type { Board, Vec2 } from '@core/model'
import type { DrcResult } from '@core/drc'
import type { Pick } from '@core/edit/edit'
import { matchLengths, netSpot, netsMatching, setDiffPair, setLengthGroup, type LengthReport } from '@core/edit/lengths'
import { skewLimit, type DiffPair } from '@core/rules'
import { removePair } from '@core/calc/apply'
import type { CalcPreset, CalcTab } from '../../calcPanel'
import { fmt } from '../../util'
import { num } from '../fields'

export function LengthPanel({ board, onChange, commit, check, lr, pairSug, setSel, focus, openCalc, selNets, ng, setNg, lenAmp, setLenAmp, pairRoute, setPairRoute, lenInfo, setLenInfo }: {
  board: Board; onChange(b: Board): void; commit(b: Board): void; check: DrcResult; lr: LengthReport; pairSug: DiffPair[]; setSel(p: Pick[]): void; focus(p: Vec2): void
  openCalc?(t: CalcTab, p?: CalcPreset): void; selNets: string[]; ng: { name: string; nets: string; tol: number; target: number }; setNg(g: { name: string; nets: string; tol: number; target: number }): void
  lenAmp: number; setLenAmp(n: number): void; pairRoute: boolean; setPairRoute(b: boolean): void; lenInfo: string; setLenInfo(s: string): void
}) {
  const setRules = (rules: typeof check.rules) => onChange({ ...board, rules })
  const lenBad = lr.groups.reduce((s, g) => s + g.items.filter(i => i.state === 'short' || i.state === 'long').length, 0) + lr.pairs.filter(p => !p.ok && p.p && p.n && p.p.state !== 'open' && p.n.state !== 'open').length
  const tuneLen = (only?: { group?: string; pair?: string }) => {
    const r = matchLengths(board, { maxAmp: lenAmp }, only)
    if (r.board !== board) { setSel([]); commit(r.board) }
    const done = r.tuned.filter(t => t.reached).length, miss = r.tuned.filter(t => !t.reached)
    setLenInfo([r.tuned.length ? `${done} von ${r.tuned.length} Netzen angeglichen.` : 'Nichts zu verlängern.', ...miss.map(t => `${t.name}: ${t.reason ?? 'nicht ganz erreicht'}`), ...r.tooLong.map(t => t + ' – kürzer verlegen, verlängern geht nicht.')].join(' '))
  }
  return (
    <details className="rules" data-help="layout-length" open={lenBad > 0 || undefined}>
      <summary>Längen und Paare{lr.groups.length || lr.pairs.length ? ` (${lenBad ? lenBad + ' außerhalb' : 'passt'})` : ''}</summary>
      {lr.groups.map(g => <div key={'g' + g.group.name} className="netclass lengroup">
        <div className="lenhead"><b>{g.group.name}</b><small>Ziel {g.group.target ? `${fmt(g.target, 2)} mm` : `längstes Netz, ${fmt(g.target, 2)} mm`} ± {fmt(g.group.tol, 2)}</small>
          <span className={`chip ${g.ok ? 'ok' : g.items.some(i => i.state === 'short' || i.state === 'long') ? 'warn' : 'info'}`}>{g.ok ? 'passt' : g.items.length ? g.items.some(i => i.state === 'short' || i.state === 'long') ? 'angleichen' : 'offen' : 'kein Netz'}</span></div>
        <div className="list loads">{g.items.map(it => <div key={it.net} className="item" onClick={() => focus(netSpot(board, it.net))} title={it.way ? `Gemessen von ${it.way}. Klick zeigt das Netz` : 'Summe aller Bahnen – ein eindeutiger Weg von Bauteil zu Bauteil lässt sich hier nicht bestimmen. Klick zeigt das Netz'}>
          <span><b>{it.name}</b> {fmt(it.length, 2)} mm<span className={`chip ${it.state === 'ok' ? 'ok' : it.state === 'open' ? 'info' : 'warn'}`}>{it.state === 'ok' ? 'ok' : it.state === 'open' ? 'offen' : it.state === 'short' ? 'zu kurz' : 'zu lang'}</span>
            <small>{it.state === 'open' ? 'noch nicht fertig verlegt' : `${it.delta >= 0 ? '+' : '−'}${fmt(Math.abs(it.delta), 2)} mm zum Ziel`}{it.vias ? ` · ${it.vias} Via${it.vias === 1 ? '' : 's'}` : ''}{it.way ? it.pads > 2 ? ` · ${it.way}` : '' : ' · Summe aller Bahnen'}</small></span></div>)}</div>
        <div className="row">
          <button disabled={!g.items.some(i => i.state === 'short')} onClick={() => tuneLen({ group: g.group.name })} title="Zu kurze Netze mit Mäandern auf das Ziel verlängern">Angleichen</button>
          <button onClick={() => setRules(setLengthGroup(check.rules, { ...g.group, nets: [] }, g.group.name))}>Entfernen</button>
        </div>
      </div>)}
      {lr.pairs.map(p => <div key={'p' + p.pair.name} className="netclass lengroup">
        <div className="lenhead"><b>Paar {p.pair.name}</b><small>{p.pair.p} / {p.pair.n}</small>
          <span className={`chip ${p.ok ? 'ok' : p.missing || p.p?.state === 'open' || p.n?.state === 'open' ? 'info' : 'warn'}`}>{p.ok ? 'passt' : p.missing ? 'fehlt' : p.p?.state === 'open' || p.n?.state === 'open' ? 'offen' : `${fmt(p.skew, 2)} mm`}</span></div>
        {p.missing ? <div className="hint">{p.missing}.</div> : <div className="hint">{p.p!.name} {fmt(p.p!.length, 2)} mm · {p.n!.name} {fmt(p.n!.length, 2)} mm · Unterschied {fmt(p.skew, 2)} mm</div>}
        <label className="field" title="Freier Abstand zwischen den beiden Bahnen beim gemeinsamen Verlegen"><span>Abstand / Breite</span><span className="pair">{num(p.pair.gap, gap => setRules(setDiffPair(check.rules, { ...p.pair, gap }, p.pair.name)), 0.05)}<input type="number" min={0} step={0.05} value={p.pair.width ?? 0} title="Bahnbreite im Paar; 0 = wie eingestellt" onChange={e => { const n = parseFloat(e.target.value); setRules(setDiffPair(check.rules, { ...p.pair, width: Number.isFinite(n) && n > 0 ? n : undefined }, p.pair.name)) }} /></span></label>
        <label className="field" title={p.pair.skew === undefined ? 'Richtwert – für dieses Paar ist keine Grenze hinterlegt. Ein eigener Wert ersetzt ihn.' : 'Erlaubter Längenunterschied zwischen den beiden Netzen'}><span>Unterschied bis</span><span className="pair">{num(skewLimit(p.pair), skew => setRules(setDiffPair(check.rules, { ...p.pair, skew }, p.pair.name)), 0.01, 0.05)}<em>mm</em></span></label>
        <div className="row">
          <button disabled={p.ok || !!p.missing || p.p?.state === 'open' || p.n?.state === 'open'} onClick={() => tuneLen({ pair: p.pair.name })} title="Das kürzere Netz mit einem Mäander verlängern">Angleichen</button>
          {p.p && <button onClick={() => focus(netSpot(board, p.p!.net))}>Zeigen</button>}
          {openCalc && <button onClick={() => openCalc('impedance', { pair: p.pair.name, nets: selNets })} title="Breite und Abstand für eine Ziel-Impedanz rechnen (Rechner)">Breite für Ω …</button>}
          <button onClick={() => { try { onChange(removePair(board, p.pair.name).board) } catch { setRules(setDiffPair(check.rules, null, p.pair.name)) } }} title="Paar entfernen – die Klasse „Paar …“ aus dem Rechner geht mit">Entfernen</button>
        </div>
      </div>)}
      {pairSug.length > 0 && <div className="row"><button className="wide" onClick={() => setRules(pairSug.reduce((r, p) => setDiffPair(r, p), check.rules))} title={pairSug.map(p => `${p.p} / ${p.n}`).join(', ')}>{pairSug.length === 1 ? `Paar ${pairSug[0].name} erkannt – übernehmen` : `${pairSug.length} Paare erkannt (${pairSug.map(p => p.name).join(', ')}) – übernehmen`}</button></div>}
      <div className="netclass">
        <div className="row newnet"><input placeholder="Neue Gruppe, z. B. Datenbus" value={ng.name} onChange={e => setNg({ ...ng, name: e.target.value })} /></div>
        <div className="row newnet"><input placeholder="Netze: D0, D1 … oder D*" value={ng.nets} onChange={e => setNg({ ...ng, nets: e.target.value })} />{selNets.length > 0 && <button onClick={() => setNg({ ...ng, nets: selNets.join(', ') })} title="Netze der ausgewählten Leiterbahnen eintragen">Auswahl</button>}</div>
        <label className="field"><span>Toleranz / Ziel</span><span className="pair">{num(ng.tol, tol => setNg({ ...ng, tol }), 0.01, 0.1)}<input type="number" min={0} step={1} value={ng.target} title="Ziellänge in mm; 0 = längstes Netz der Gruppe" onChange={e => { const n = parseFloat(e.target.value); setNg({ ...ng, target: Number.isFinite(n) && n > 0 ? n : 0 }) }} /></span></label>
        {ng.nets.trim() && <div className="hint">{netsMatching(board, ng.nets.split(',')).length} Netze passen{ng.target ? '' : ' · Ziel ist das längste Netz'}.</div>}
        <button className="wide" disabled={!ng.name.trim() || !netsMatching(board, ng.nets.split(',')).length} onClick={() => { setRules(setLengthGroup(check.rules, { name: ng.name.trim(), nets: ng.nets.split(',').map(x => x.trim()).filter(Boolean), tol: ng.tol, target: ng.target || undefined })); setNg({ name: '', nets: '', tol: ng.tol, target: 0 }) }}>Gruppe anlegen</button>
      </div>
      <label className="field" title="Wie weit ein Mäander höchstens zur Seite ausschlagen darf"><span>Mäander bis</span><span className="pair">{num(lenAmp, setLenAmp, 0.2, 0.1)}<em>mm je Seite</em></span></label>
      <label className="check line" title="Beginnt eine Leiterbahn auf einem Netz eines Differenzpaars, läuft die Partnerbahn im festen Abstand mit"><input type="checkbox" checked={pairRoute} onChange={e => setPairRoute(e.target.checked)} />Paare beim Verlegen gemeinsam führen</label>
      {lenInfo && <div className="hint">{lenInfo}</div>}
      <div className="hint">Länge = der Signalweg von Bauteil zu Bauteil, in Vias der Höhenunterschied der Lagen. Abzweige zu Prüfpunkten, Widerständen und Kondensatoren zählen nicht mit. „Angleichen" verlängert zu kurze Netze mit Mäandern dort, wo sie den Regelabstand halten; zu lange Netze müssen kürzer verlegt werden.</div>
    </details>
  )
}
