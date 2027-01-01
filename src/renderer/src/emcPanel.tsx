// Schritt „EMV": Ergebnis der Analyse in der Reihenfolge, in der man es braucht – Netzspannung, was zu tun ist, was nicht geprüft
// wurde, dann die Zahlen dahinter. Alles mit einem Ort lässt sich im Bild zeigen. Gerechnet wird in core/emc, gemalt in emcPaint.ts.
import { feed } from './partData'
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Board, Side } from '@core/model'
import { estimateEmission, NEAR, SLOT_DETOUR, type EmcResult, type NetEmc } from '@core/emc/analyze'
import { DECAP_MAX_MM, DECAP_SOURCE } from '@core/emc/decoupling'
import { HOT_LOOP_SOURCE, LOOP_LIMITS, type HotLoop } from '@core/emc/hotLoop'
import type { LoopInductance } from '@core/emc/loopBoard'
import { decapTone, emcStale, groupFindings, markName, spotKey, spotOf, type Spot } from '@core/emc/spots'
import { BasisNote, OpenQuestions, stackAnswer } from './basisNote'
import { collectQuestions } from './basisText'
import { EMC_COLORS, HOT_COLORS, MARKS_MAX } from './emcPaint'
import { Num } from './rulesPanel'
import { fmt, layerName } from './util'
import './emcPanel.css'

export { EMC_COLORS, HOT_COLORS, paintEmc } from './emcPaint'

const SEV = { error: 'Fehler', warn: 'Warnung', info: 'Hinweis', ok: 'In Ordnung' } as const
const n0 = (v: number) => Math.round(v).toLocaleString('de-DE')
const clean = (n: string) => n.replace(/^\//, '')
/** Zu welcher Platine ein Ergebnis gehört: Die erste Platine, mit der es gezeigt wird, ist die gerechnete */
const boardOf = new WeakMap<EmcResult, Board>()

/** Zeile, die sich mit Maus und Tastatur auswählen lässt */
const pickRow = (on: boolean, pick: () => void, title: string) => ({
  className: on ? 'on' : '', tabIndex: 0, 'aria-selected': on, title: `${title} (Eingabetaste, Esc hebt die Auswahl auf)`, onClick: pick,
  onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick() } }
})

/** Tabelle mit den ersten Zeilen und einem Knopf für den Rest */
function More<T>({ list, max, what, children }: { list: T[]; max: number; what: string; children: (x: T, i: number) => ReactNode }) {
  const [all, setAll] = useState(false)
  return <>
    <tbody>{(all ? list : list.slice(0, max)).map(children)}</tbody>
    {list.length > max && <tfoot><tr><td colSpan={9}><button className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Weniger zeigen' : `Alle ${list.length} ${what} zeigen`}</button></td></tr></tfoot>}
  </>
}

export function EmcPanel({ board, result, run, selNet, setSelNet, selLoop, setSelLoop, onChange, onFocus }: {
  board: Board; result: EmcResult | null; run: () => void; selNet: number | null; setSelNet: (n: number | null) => void
  /** Auswahl im Bild: Bezeichner eines Reglers oder eine Stelle (core/emc/spots.ts) */
  selLoop?: string | null; setSelLoop?: (r: string | null) => void
  /** Platine ändern: damit lässt sich die Frage nach dem Lagenaufbau hier beantworten */
  onChange?: (b: Board) => void
  /** Kamera auf eine Stelle richten; ohne das zeigt das Bild nur Ring und Fadenkreuz */
  onFocus?: (box: Spot['box'], side: Side) => void
}) {
  if (result && !boardOf.has(result)) boardOf.set(result, board)
  const calc = result ? boardOf.get(result)! : board, stale = emcStale(calc, board)
  const sel = result && (result.hotLoops.some(l => l.ref === selLoop) || spotOf(calc, result, selLoop ?? null)) ? selLoop! : null
  // das Urteil über den Lagenaufbau gehört mit in die Liste, sonst stünde eine Warnung erst ganz unten
  const groups = useMemo(() => {
    if (!result) return null
    const v = result.stackVerdict, g = groupFindings(result.findings)
    if (v.level !== 'ok') g.act.splice(v.level === 'error' ? 0 : g.act.filter(x => x.f.severity === 'error').length, 0, { i: -1, f: { severity: v.level, category: 'EMV', title: v.title, detail: v.text } })
    return g
  }, [result])
  const pick = (k: string) => {
    const next = k === sel ? null : k
    setSelLoop?.(next)
    const s = next && result ? spotOf(calc, result, next) : null
    if (s && onFocus) onFocus(s.box, s.side ?? 'top')
  }
  const intro = <p className="hint">Geprüft wird die Geometrie des Layouts: Hat jede Leiterbahn eine Fläche für ihren Rückstrom, wie groß sind die Stromschleifen, sitzen die Abblockkondensatoren nah genug, passen Lagenaufbau und Abstand zur Netzspannung. Das ist keine Feldsimulation und ersetzt keine EMV-Messung – es findet die Ursachen, an denen Platinen dort typischerweise scheitern.</p>
  if (!result || !groups) return <><h2>EMV-Analyse</h2><button className="primary run" onClick={run}>EMV-Analyse starten</button>{intro}</>

  const share = result.totalLength > 0 ? result.unrefLength / result.totalLength : undefined
  const count = (s: string) => groups.act.filter(x => x.f.severity === s).length
  const err = count('error'), warn = count('warn'), inner = result.segments.filter(s => s.layer !== 'F.Cu' && s.layer !== 'B.Cu').reduce((a, s) => a + Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y), 0)
  const ask = collectQuestions([result.basis])
  const selN = result.nets.find(n => n.net === selNet)
  const find = { sel, pick, sideOf: (k: string) => spotOf(calc, result, k)?.side }
  const marks = Math.max(result.gapList?.length ?? 0, result.slots?.length ?? 0) > MARKS_MAX
  return (
    <div className="emcp" onKeyDown={e => { if (e.key === 'Escape' && (sel || selNet !== null)) { e.stopPropagation(); setSelLoop?.(null); setSelNet(null) } }}>
      <h2>EMV-Analyse</h2>
      {stale && <div className="advice" role="status"><b>Ergebnis veraltet</b>Die Platine wurde seit der Analyse geändert.</div>}
      <button className={stale ? 'primary run' : 'run'} onClick={run}>Neu analysieren</button>
      <div className="emcsum" role="status">
        <div className={err ? 'error' : ''}><b>{err}</b><span>Fehler</span></div>
        <div className={warn ? 'warn' : ''}><b>{warn}</b><span>{warn === 1 ? 'Warnung' : 'Warnungen'}</span></div>
        <div className={groups.note.length ? 'info' : ''}><b>{groups.note.length}</b><span>{groups.note.length === 1 ? 'Hinweis' : 'Hinweise'}</span></div>
        <div className="open"><b>{groups.open.length}</b><span>ungeprüft</span></div>
      </div>

      {result.mains && <div className={`finding ${result.mains.level}`}>
        <b>Netzspannung: {fmt(result.mains.minClearance)} mm Abstand zur Kleinspannung</b>
        <p>Als Netzspannung erkannt: {result.mains.nets.join(', ')}. Engste Stelle zum Netz {result.mains.other} auf „{layerName(result.mains.layer)}", im Bild weiß gestrichelt. Gemessen wird Kupfer zu Kupfer auf derselben Lage. Wege um Frässchlitze und über die Platinenkante rechnet die Regelprüfung; Bauteilkörper und die Vorgaben der Norm für dein Gerät prüft BoardLab nicht.</p>
      </div>}

      <FindList list={groups.act} {...find} open />
      <Fold title="Hinweise" n={groups.note.length}><FindList list={groups.note} {...find} /></Fold>
      <Fold title="Nicht geprüft oder nicht bestimmbar" n={groups.open.length}><FindList list={groups.open} {...find} /></Fold>
      <Fold title="In Ordnung" n={groups.fine.length}><FindList list={groups.fine} {...find} /></Fold>
      <OpenQuestions list={ask} answer={q => q.kind === 'aufbau' && onChange ? stackAnswer(board, onChange) : { wide: true, field: <span className="hint">Im Rechner unter „Impedanz" festlegen, dann neu analysieren.</span> }} />

      <h2>Zeichen im Bild</h2>
      <Legend loops={result.hotLoops.some(l => l.status === 'ok')} mains={!!result.mains} slots={!!result.slots?.length} />
      <p className="hint">Bauteile sind ausgeblendet. {inner >= 0.5 ? `Bahnen auf Innenlagen (${n0(inner)} mm) sind geprüft, aber nicht zu sehen; ihre Lücken und Schlitze stehen gestrichelt auf beiden Seiten.` : ''}{marks ? ` Marken gibt es für die ersten ${MARKS_MAX} Lücken und Schlitze.` : ''}</p>

      <h2>Rückweg der Bahnen</h2>
      <div className="emckv">
        <div><span>Bahnlänge ohne Bezugsfläche</span><b className={share === undefined ? '' : share > 0.25 ? 'error' : share > 0.08 ? 'warn' : ''}>{share === undefined ? 'nicht bekannt' : `${fmt(share * 100)} %`}</b><small>{share === undefined ? 'Es sind keine Signalbahnen verlegt.' : `${n0(result.unrefLength)} von ${n0(result.totalLength)} mm. Ab 8 % gibt es eine Warnung (geschätzte Grenze).`}</small></div>
        <div><span>Schleifenfläche aller Netze</span><b>{result.totalLength > 0 ? `${n0(result.loopArea)} mm²` : 'nicht bekannt'}</b><small>Bahnlänge × Abstand zum nächsten Massekupfer. Mit einer Masselage 0,2 mm darunter wären es {n0(result.loopIdeal)} mm².</small></div>
      </div>
      <NetTable nets={result.nets} sel={selNet} setSel={setSelNet} />
      {selN && <Emission key={selN.net} net={selN} />}
      <SpotTable res={result} board={calc} sel={sel} pick={pick} />

      <DecapTable res={result} sel={sel} pick={pick} />
      {result.hotLoops.length > 0 && <HotLoopSection board={calc} loops={result.hotLoops} sel={sel} pick={pick} />}

      <h2>Lagenaufbau</h2>
      {result.stackVerdict.level === 'ok' && <div className="finding ok"><b>{result.stackVerdict.title}</b><p>{result.stackVerdict.text}</p></div>}
      <table className="tbl emctbl">
        <thead><tr><th>Lage</th><th className="r" title="Anteil der Platinenfläche mit Kupferflächen">Kupfer</th><th className="r" title="Anteil der Signallänge dieser Lage, die auf einer Nachbarlage eine Bezugsfläche hat">Bahnen mit Fläche</th></tr></thead>
        <tbody>{result.layers.map(l => <tr key={l.name}><td><b>{layerName(l.name)}</b><div className="sub">{l.role}{l.refNets.length ? ` · ${l.refNets.map(clean).join(', ')}` : ''}</div></td><td className="r">{Math.round(l.coverage * 100)} %</td><td className="r">{l.refShare === undefined ? <span className="none">keine Bahnen</span> : `${Math.round(l.refShare * 100)} %`}</td></tr>)}</tbody>
      </table>

      <h2>So wird geprüft</h2>
      <BasisNote label="Verfahren, Annahmen und Grenzen" value={NaN} unit="" hideValue basis={result.basis} />
      {intro}
    </div>
  )
}

const Fold = ({ title, n, children }: { title: string; n: number; children: ReactNode }) => n ? <details className="emcfold"><summary><i className="bntri" aria-hidden /><b>{title}</b><span>{n}</span></summary>{children}</details> : null

type Item = { f: EmcResult['findings'][number]; i: number }
/** Befunde als Zeilen: Titel sofort lesbar, Begründung beim Aufklappen; open = erste Zeile offen */
function FindList({ list, sel, pick, sideOf, open }: { list: Item[]; sel: string | null; pick: (k: string) => void; sideOf: (k: string) => Side | undefined; open?: boolean }) {
  return <div className="emcfind">{list.map(({ f, i }, nr) => {
    const k = spotKey('f', i)
    return <details key={i} open={open && nr === 0} className={`finding ${f.severity}${sel === k ? ' cur' : ''}`}>
      <summary><i className="bntri" aria-hidden /><b>{f.title}</b><span className={`chip ${f.severity}`}>{SEV[f.severity]}</span></summary>
      <p>{f.detail}</p>
      {f.at && <button className="link" aria-pressed={sel === k} title="Stelle im Bild mit Ring und Fadenkreuz markieren (Esc hebt die Auswahl auf)" onClick={() => pick(k)}>{sel === k ? 'Marke ausblenden' : 'Im Bild zeigen'}</button>}
      {f.at && sideOf(k) && <span className="where">{sideOf(k) === 'bottom' ? 'Unterseite' : 'Oberseite'}</span>}
    </details>
  })}</div>
}

/** Zeichen der Marken im Bild: Ring = Lücke, Raute = Schlitz */
const MARK = { g: <circle cx="8" cy="8" r="5" fill="none" stroke={EMC_COLORS.none} strokeWidth="2" />, s: <path d="M8 2l6 6-6 6-6-6z" fill="none" stroke={EMC_COLORS.far} strokeWidth="2" /> }

/** Legende mit denselben Zeichen wie im Bild, auf dunklem Grund wie dort */
function Legend({ loops, mains, slots }: { loops: boolean; mains: boolean; slots: boolean }) {
  const line = (c: string) => <path d="M3 8H31" stroke={c} strokeWidth="3" strokeLinecap="round" />
  const row = (pic: ReactNode, text: string) => <div><svg viewBox="0 0 34 16" aria-hidden="true">{pic}</svg><span>{text}</span></div>
  return <div className="emcleg">
    {row(line(EMC_COLORS.ok), `Bezugsfläche darunter oder höchstens ${NEAR} mm daneben`)}
    {row(line(EMC_COLORS.far), `Bezugsfläche erst ${NEAR} bis 4 mm seitlich`)}
    {row(line(EMC_COLORS.none), 'keine Bezugsfläche in der Nähe')}
    {row(<rect x="3" y="2" width="28" height="12" fill="rgba(70,150,215,0.45)" />, 'Kupferfläche dieser Seite')}
    {row(<g transform="translate(9 0)">{MARK.g}</g>, 'Ring mit Nummer: Lücke, Bahn mindestens 2 mm ohne Bezugsfläche')}
    {slots && row(<g transform="translate(9 0)">{MARK.s}</g>, 'Raute mit Nummer: Bahn kreuzt einen Schlitz in der Fläche')}
    {row(<><circle cx="8" cy="8" r="4" fill="none" stroke={EMC_COLORS.ok} strokeWidth="2" /><path d="M12 8h10" stroke={EMC_COLORS.ok} strokeWidth="2" /><rect x="22" y="4" width="8" height="8" fill="none" stroke={EMC_COLORS.ok} strokeWidth="2" /></>, 'Weg vom Versorgungspin (Ring) zum Kondensator (Quadrat): grün nah genug, orange Hinweis, rot zu weit')}
    {loops && row(<path d="M5 3h22v10H7z" fill={HOT_COLORS.info} fillOpacity=".3" stroke={HOT_COLORS.info} strokeWidth="2" />, 'Schaltschleife eines Reglers: grün unauffällig, gelb mit Hinweis, orange zu groß')}
    {mains && row(line(EMC_COLORS.mains), 'Netzspannung')}
  </div>
}

function NetTable({ nets, sel, setSel }: { nets: NetEmc[]; sel: number | null; setSel: (n: number | null) => void }) {
  const [q, setQ] = useState('')
  const list = q.trim() ? nets.filter(n => n.name.toLowerCase().includes(q.trim().toLowerCase())) : nets
  if (!nets.length) return <p className="hint">Keine Signalbahnen verlegt – Rückweg und Schleifen sind nicht geprüft.</p>
  return <>
    <div className="emchead"><h3>Netze, größte Schleife zuerst</h3>{nets.length > 10 && <input className="search" type="search" aria-label="Netz suchen" placeholder="Netz suchen" value={q} onChange={e => setQ(e.target.value)} />}</div>
    <table className="tbl click emctbl">
      <thead><tr><th>Netz</th><th className="r">Länge<small>mm</small></th><th className="r" title="Bahnlänge ohne Bezugsfläche in der Nähe">ohne Bezug<small>mm</small></th><th className="r" title="Bahnlänge × Abstand zum nächsten Massekupfer">Schleife<small>mm²</small></th></tr></thead>
      <More list={list} max={8} what="Netze">{n => <tr key={n.net} {...pickRow(n.net === sel, () => setSel(n.net === sel ? null : n.net), 'Netz im Bild hervorheben und Abstrahlung überschlagen')}>
        <td><b className="brk">{clean(n.name)}</b>{(n.supply || n.gaps > 0) && <div className="sub">{[n.supply ? 'Versorgung' : '', n.gaps ? `${n.gaps} Lücke${n.gaps > 1 ? 'n' : ''}` : ''].filter(Boolean).join(' · ')}</div>}</td>
        <td className="r">{fmt(n.length, 0)}</td><td className={`r${n.unref > n.length * 0.25 ? ' bad' : ''}`}>{fmt(n.unref, 0)}</td><td className="r">{fmt(n.loopArea, 0)}</td></tr>}</More>
    </table>
    {!list.length && <p className="hint">Kein Netz mit „{q}" gefunden.</p>}
  </>
}

/** Überschlag der Abstrahlung: ohne die Angaben zum Signal gibt es keine Zahl */
function Emission({ net }: { net: NetEmc }) {
  const [f, setF] = useState<number>(), [i, setI] = useState<number>(), [tr, setTr] = useState<number>(), [duty, setDuty] = useState(50)
  const miss = [f === undefined && 'Schaltfrequenz', i === undefined && 'geschalteter Strom', tr === undefined && 'Flankenzeit'].filter(Boolean)
  const em = f && i && tr ? estimateEmission(net.loopArea, f * 1e6, i / 1000, tr, Math.min(95, Math.max(5, duty)) / 100, net.length) : undefined
  const row = (label: string, unit: string, title: string, v: number | undefined, set: (v: number | undefined) => void, ph?: string) => <label className="field" title={title}><span>{label}</span><span className="num"><Num value={v} optional placeholder={ph} onCommit={set} /><em>{unit}</em></span></label>
  return <div className="selcard part emcem">
    <div className="big">{clean(net.name)}<small>Überschlag der Abstrahlung</small></div>
    <p className="hint">Mit den Angaben zum Signal lässt sich abschätzen, ob die Schleife von {fmt(net.loopArea, 0)} mm² für die Grenzwerte der Klasse B (Wohnbereich, 3 m Messabstand) klein genug ist.</p>
    {row('Schaltfrequenz', 'MHz', 'Grundfrequenz des Signals, z. B. 0,5 für einen Schaltregler mit 500 kHz', f, setF, 'z. B. 1')}
    {row('Geschalteter Strom', 'mA', 'Um so viel springt der Strom bei jeder Flanke', i, setI, 'z. B. 20')}
    {row('Flankenzeit', 'ns', 'Anstiegszeit laut Datenblatt; kürzer strahlt mehr', tr, setTr, 'z. B. 5')}
    {row('Tastgrad', '%', 'Anteil der Einschaltdauer; 50 % angenommen, wenn nichts anderes bekannt ist', duty, v => setDuty(v ?? 50))}
    {!(net.loopArea > 0) ? <p className="hint">Dieses Netz hat keine Schleifenfläche, dafür lässt sich nichts überschlagen.</p>
      : miss.length ? <p className="hint" role="status">Noch keine Zahl. Es fehlt: {miss.join(', ')}.</p>
        : em ? <>
          <div className={`finding ${!em.valid ? 'info' : em.margin < 0 ? 'error' : em.margin < 6 ? 'warn' : 'info'}`} role="status">
            <b>{em.margin < 0 ? `Rechnerisch ${fmt(-em.margin, 0)} dB über dem Grenzwert` : `Rechnerisch ${fmt(em.margin, 0)} dB unter dem Grenzwert`}</b>
            <p>Kritischste Oberwelle bei {fmt(em.worstFreq / 1e6, 0)} MHz: {fmt(em.worstLevel, 0)} dBµV/m bei Grenzwert {em.limit} dBµV/m. Mit diesen Angaben dürfte die Schleife höchstens {fmt(em.maxArea, em.maxArea < 10 ? 1 : 0)} mm² groß sein{net.loopIdeal < em.maxArea && em.margin < 0 ? `; über einer durchgehenden Masselage wären es ${fmt(net.loopIdeal, 0)} mm²` : ''}.</p>
            {!em.valid && <p><b>Nur Größenordnung:</b> Die Formel gilt hier bis etwa {fmt(em.validTo / 1e6, 0)} MHz, die kritischste Oberwelle liegt darüber.</p>}
          </div>
          <BasisNote hideValue label="Rechenweg" value={em.worstLevel} unit="dBµV/m" basis={em.basis} />
          <p className="hint">Zum Vergleichen von Varianten. Kabel, Gehäuse und Gleichtaktströme fehlen und überwiegen in der Praxis oft – auch ein Wert unter dem Grenzwert ist darum keine Zusage.</p>
        </> : <p className="hint">Unter 30 MHz gibt es keinen Grenzwert für die Abstrahlung, und zwischen 30 MHz und 1 GHz hat dieses Signal keine Oberwelle.</p>}
  </div>
}

/** Lücken und Schlitze mit derselben Nummer wie im Bild */
function SpotTable({ res, board, sel, pick }: { res: EmcResult; board: Board; sel: string | null; pick: (k: string) => void }) {
  const list = [...(res.gapList ?? []).map((g, i) => ({ k: 'g' as const, i, net: g.net, layer: g.layer, size: `${fmt(g.length)} mm ohne Bezugsfläche` })),
    ...(res.slots ?? []).map((s, i) => ({ k: 's' as const, i, net: s.net, layer: s.layer, size: `Schlitz ${fmt(s.width, 2)} mm in „${layerName(s.ref)}", Umweg ${s.detour === undefined ? `über ${SLOT_DETOUR}` : fmt(s.detour, 0)} mm` }))]
  return <>
    <div className="emchead"><h3>Lücken und Schlitze</h3></div>
    {!list.length ? <p className="hint">{res.totalLength > 0 ? 'Keine gefunden: Keine Bahn läuft 2 mm oder mehr ohne Bezugsfläche, und kein schmaler Schlitz zwingt den Rückstrom zu einem weiten Umweg.' : 'Nicht geprüft, es gibt keine Signalbahnen.'}</p>
      : <table className="tbl click emctbl">
        <thead><tr><th>Marke</th><th>Netz</th><th>Befund</th></tr></thead>
        <More list={list} max={6} what="Stellen">{x => <tr key={x.k + x.i} {...pickRow(sel === spotKey(x.k, x.i), () => pick(spotKey(x.k, x.i)), 'Stelle im Bild zeigen')}>
          <td className="way"><svg className="emcmark" viewBox="0 0 16 16" aria-hidden="true">{MARK[x.k]}</svg><b>{markName(x.k, x.i)}</b></td><td><span className="brk">{clean(board.nets[x.net] ?? '')}</span><div className="sub">{layerName(x.layer)}</div></td><td>{x.size}</td></tr>}</More>
      </table>}
  </>
}

/** Nebenangaben: jede für sich ohne Umbruch zwischen Zahl und Einheit */
const Sub = ({ list }: { list: string[] }) => <div className="sub parts">{list.filter(Boolean).map((t, i) => <span key={i}>{t}</span>)}</div>

function DecapTable({ res, sel, pick }: { res: EmcResult; sel: string | null; pick: (k: string) => void }) {
  const rank = { error: 0, warn: 1, info: 2, ok: 3 }, list = res.decaps.map((d, i) => ({ d, i, t: decapTone(d) })).sort((a, b) => rank[a.t] - rank[b.t] || b.d.distance - a.d.distance)
  const skipped = res.decapSkipped ?? [], why = new Map<string, string[]>()
  for (const s of skipped) why.set(s.why, [...(why.get(s.why) ?? []), s.ref])
  if (!list.length && !skipped.length) return null
  return <>
    <h2>Abblockkondensatoren</h2>
    {list.length > 0 && <table className="tbl click emctbl">
      <thead><tr><th>Baustein</th><th>Kondensator</th><th className="r" title="Weg vom ungünstigsten Versorgungspin zum nächsten Kondensator, Pad-Mitte zu Pad-Mitte">Weg im Kupfer</th></tr></thead>
      <More list={list} max={8} what="Zeilen">{({ d, i, t }) => <tr key={i} {...pickRow(sel === spotKey('d', i), () => pick(spotKey('d', i)), `${d.ref} und Kondensator im Bild zeigen`)}>
        <td><b>{d.ref}</b> <span className="brk">{clean(d.rail)}</span><Sub list={[d.value || 'ohne Wert', `Pin ${d.pad}`]} /></td>
        <td>{d.cap ? <><b>{d.cap}</b><Sub list={[d.capValue || 'ohne Wert', d.bulkOnly ? 'nur großer Wert' : '']} /></> : <span className="none">keiner</span>}</td>
        <td className="r">{d.cap ? <span className={`chip ${t}`}>{fmt(d.distance)} mm</span> : <span className={`chip ${t}`}>{t === 'info' ? 'prüfen' : 'fehlt'}</span>}
          {d.cap && <Sub list={!d.routed ? ['Luftlinie,', 'kein Kupferweg'] : [d.vias ? `${d.vias} Lagenwechsel` : '', (d.inPlane ?? 0) > 0.5 ? `${fmt(d.inPlane!)} mm Fläche` : '', d.back === undefined ? 'Masse: kein Weg' : `Masse ${fmt(d.back)} mm`]} />}</td>
      </tr>}</More>
    </table>}
    <p className="hint">Grenze {DECAP_MAX_MM} mm: {DECAP_SOURCE}. „Masse" ist der Rückweg vom Kondensator zum Masse-Pad des Bausteins. Seine Länge wird gezeigt, aber nicht bewertet. Nicht geprüft: ob die Kapazität zum Datenblatt passt.</p>
    {skipped.length > 0 && <details className="emcfold"><summary><i className="bntri" aria-hidden /><b>Nicht geprüfte Bausteine</b><span>{skipped.length}</span></summary>
      <ul className="emcwhy">{[...why].map(([w, r]) => <li key={w}><b>{r.join(', ')}</b>{w}</li>)}</ul></details>}
  </>
}

const role = (r: string) => r === 'C_in' ? 'Eingangskondensator' : r === 'C_out' ? 'Ausgangskondensator' : r
const indDone = new WeakMap<HotLoop, LoopInductance>()
/** Schaltschleifen der Schaltregler (Hot-Loop) */
function HotLoopSection({ board, loops, sel, pick }: { board: Board; loops: HotLoop[]; sel: string | null; pick: (k: string) => void }) {
  const cur = loops.find(l => l.ref === sel)
  return <>
    <h2 data-help="hot-loop">Schaltschleifen der Regler</h2>
    <table className="tbl click emctbl">
      <thead><tr><th>Regler</th><th>Art</th><th className="r">Fläche</th><th className="r">Länge<small>mm</small></th></tr></thead>
      <tbody>{loops.map(l => <tr key={l.ref} {...pickRow(l.ref === sel, () => pick(l.ref), 'Schleife im Bild und Einzelheiten zeigen')}>
        <td><b>{l.ref}</b><div className="sub">{l.value}</div></td>
        <td>{l.topology === 'buck' ? 'Abwärts' : 'Aufwärts'}<div className="sub">{l.status === 'ok' ? l.sync ? 'synchron' : 'mit Diode' : ''}</div></td>
        <td className="r">{l.status === 'ok' ? <span className={`chip ${l.level}`}>{fmt(l.area, 0)} mm²</span> : <span className="chip info">nicht bestimmbar</span>}</td>
        <td className="r">{l.status === 'ok' ? fmt(l.length, 0) : '–'}</td></tr>)}</tbody>
    </table>
    {cur && <LoopCard key={cur.ref} board={board} l={cur} />}
    <p className="hint">{cur ? '' : 'Zeile wählen für Bauteile, Teilwege und Induktivität. '}In dieser Schleife springt der Strom mit jeder Schaltflanke: beim Abwärtswandler Eingangskondensator – Schalter – Diode oder unterer Schalter – Masse, beim Aufwärtswandler Schalter – Diode – Ausgangskondensator – Masse. Der Weg läuft durch das wirkliche Kupfer des Netzes, um Schlitze und Freistellungen herum. Richtwerte: bis {LOOP_LIMITS.good} mm² klein, bis {LOOP_LIMITS.ok} mm² mittel (geschätzt); Grundsatz nach {HOT_LOOP_SOURCE}.</p>
  </>
}

function LoopCard({ board, l }: { board: Board; l: HotLoop }) {
  const [ind, setInd] = useState<LoopInductance | undefined>(() => indDone.get(l)), [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!busy) return
    const w = new Worker(new URL('./emcWorker.ts', import.meta.url), { type: 'module' })
    const end = (r: LoopInductance) => { indDone.set(l, r); setInd(r); setBusy(false) }
    w.onmessage = (e: MessageEvent<LoopInductance>) => end(e.data)
    w.onerror = e => { e.preventDefault(); end({ why: 'Die Rechnung ist abgebrochen' + (e.message ? ` (${e.message})` : '') }) }
    feed(w).postMessage({ board, ref: l.ref })
    return () => w.terminate()
  }, [busy, board, l])
  if (l.status !== 'ok') return <div className="finding info"><b>{l.ref}: Schleife nicht bestimmbar</b><p>{l.why}. Ohne sichere Rollen von Eingangskondensator, Schalter und Diode zeigt BoardLab keine Fläche an. Pinnamen im Schaltplan wie VIN, SW, GND und VOUT helfen.</p></div>
  return <div className={`finding emcloop ${l.level}`}>
    <b>{l.ref}: {fmt(l.area, 0)} mm² Schleife</b>
    {(l.upright ?? 0) > 0.05 && <p>Davon {fmt(l.plan ?? 0)} mm² in der Draufsicht und {fmt(l.upright!)} mm² senkrecht zwischen den Lagen.</p>}
    {l.hints.length > 0 && <ul className="do">{l.hints.map((h, i) => <li key={i}>{h}</li>)}</ul>}
    <table className="tbl emctbl"><thead><tr><th>Teilweg</th><th>Netz</th><th className="r">Länge<small>mm</small></th></tr></thead><tbody>
      {l.legs.map((g, i) => <tr key={i}><td className="way">{g.from} → {g.to}</td><td>{g.inside ? <span className="none">{role(g.net)}</span> : <><span className="brk">{clean(g.net)}</span>{g.vias > 0 && <div className="sub">{g.vias} Lagenwechsel</div>}</>}</td><td className="r">{g.inside ? <span className="none">im Bauteil</span> : <>{fmt(g.length)}{!g.routed && <div className="sub">Luftlinie</div>}</>}</td></tr>)}
    </tbody></table>
    <p className="sub">Bauteile: {l.parts.map(p => `${p.ref} ${role(p.role)}`).join(' · ')}</p>
    <BasisNote label="Fläche der Schleife" value={l.area} unit="mm²" digits={0} basis={l.basis} />
    {ind?.nH !== undefined ? <>
      <BasisNote label="Induktivität der Schleife" value={ind.nH} unit="nH" digits={1} basis={ind.basis} />
      <p>Je 1 A, der in 1 ns schaltet, entstehen daran rund {fmt(ind.nH)} V Spannungsspitze am Schaltknoten (U = L · di/dt).</p>
    </> : ind ? <p role="status">Induktivität nicht rechenbar: {ind.why}.</p>
      : <div className="row"><button disabled={busy} onClick={() => setBusy(true)} title="Feldrechnung im wirklichen Kupfer, dauert einige Sekunden">{busy ? 'Induktivität wird gerechnet …' : 'Induktivität rechnen'}</button></div>}
    {l.estimated.length > 0 && <p className="sub">Geschätzt: {l.estimated.join('; ')}.</p>}
  </div>
}
