// Verbund, rechte Spalte: Kabel, Zusammenstöße und Netze über alle Platinen
import { useState } from 'react'
import { pinFnText } from '@core/review/mate'
import { CONTACT_OHM, WIRES, wireOf, type CableReport } from '@core/system/cable'
import type { Clash, ClashReport } from '@core/system/clash'
import type { NetReport } from '@core/system/links'
import type { Cable, PlugEnd } from '@core/system/system'
import { NumIn } from './caseFields'

const de = (v: number, d = 2) => v.toLocaleString('de-DE', { maximumFractionDigits: d })
export function CableCard({ c, r, why, name, set, pinsB }: { c: Cable; r?: CableReport; why?: string; name(id: string): string; set(c: Cable | null): void; pinsB: string[] }) {
  const bad = r?.rows.filter(x => x.level === 'error' || x.level === 'warn') ?? [], own = c.mode === 'custom', rows = r ? own ? r.rows.filter(x => x.a) : bad.length ? bad : r.rows : []
  const now = () => Object.fromEntries((r?.rows ?? []).filter(x => x.a && x.b).map(x => [x.a, x.b!]))
  const pin = (a: string, b: string) => { const map = Object.fromEntries(Object.entries(c.map ?? {}).filter(([x, y]) => x !== a && y !== b)); set({ ...c, map: b ? { ...map, [a]: b } : map }) }
  return <div className="selcard syscard">
    <div className="big">{c.a.ref} – {c.b.ref}<small>Kabel, {name(c.a.board)} / {name(c.b.board)}</small></div>
    {why && <p className="hint error">{why}</p>}
    {r && <div className="legendrow"><span className={`chip ${r.counts.error ? 'error' : 'ok'}`}>{r.counts.error} Fehler</span><span className={`chip ${r.counts.warn ? 'warn' : 'ok'}`}>{r.counts.warn} {r.counts.warn === 1 ? 'Warnung' : 'Warnungen'}</span></div>}
    {r?.notes.map((n, i) => <p key={i} className={`hint ${n.level}`}>{n.text}</p>)}
    {r?.supplies.map((s, i) => <p key={i} className={'hint' + (s.level === 'warn' ? ' warn' : '')}>{s.text}</p>)}
    <div className="syspose"><label><span>Länge</span><NumIn value={c.len || undefined} placeholder="fehlt" min={1} max={50000} step={10} label="Kabellänge" onCommit={v => v && set({ ...c, len: v })} /><em>mm</em></label>
      <label className="field" title="Feindrähtige Kupferlitze. Der Strom je Ader ist ein Richtwert für mehradrige Leitungen bei 30 °C, es gilt das Datenblatt des Kabels."><span>Ader</span><select value={c.area} onChange={e => set({ ...c, area: +e.target.value })}>{!wireOf(c.area) && <option value={c.area}>{c.area ? `${de(c.area)} mm², kein Wert hinterlegt` : 'wählen …'}</option>}{WIRES.map(w => <option key={w.area} value={w.area}>{de(w.area)} mm², {w.amps} A{w.awg ? `, ≈ AWG ${w.awg}` : ''}</option>)}</select></label>
      <label className="field"><span>Belegung</span><select value={c.mode} onChange={e => { const mode = e.target.value as Cable['mode']; set({ ...c, mode, ...(mode === 'custom' ? { map: now() } : {}) }) }}><option value="straight">1 auf 1</option><option value="reverse">gedreht, 1 auf letzten</option><option value="custom">eigene</option></select></label></div>
    {r && <details open={own || undefined}><summary>{own ? 'Belegung' : bad.length ? `${bad.length} ${bad.length === 1 ? 'auffälliger Pin' : 'auffällige Pins'}` : 'Pins ansehen'}</summary><table className="tbl"><thead><tr><th>{c.a.ref}</th><th /><th>{c.b.ref}</th><th /></tr></thead><tbody>{rows.map((x, i) => <tr key={x.a + '|' + i}><td><b>{x.a || '–'}</b></td><td>{pinFnText(x.fa)}</td><td>{own ? <select aria-label={`Pin ${x.a} geht auf`} value={c.map?.[x.a] ?? ''} onChange={e => pin(x.a, e.target.value)}><option value="">–</option>{pinsB.map(p => <option key={p}>{p}</option>)}</select> : <b>{x.b ?? '–'}</b>}</td><td>{pinFnText(x.fb)}<small className={x.level}>{x.text}</small></td></tr>)}</tbody></table></details>}
    {c.len > 0 && wireOf(c.area) && <p className="hint">Gerechnet sind die Leitung bei 20 °C und je Ader zwei Kontakte zu {CONTACT_OHM * 1000} mΩ (Richtwert).</p>}
    <div className="row"><button onClick={() => set(null)}>Kabel entfernen</button></div>
  </div>
}

export function ClashList({ r, name, show, shown }: { r: ClashReport; name(id: string): string; show(c: Clash | null): void; shown: Clash | null }) {
  const [all, setAll] = useState(false), say = (e: PlugEnd) => e.ref ? `${e.ref} (${name(e.board)})` : `Platine ${name(e.board)}`, sure = r.list.filter(c => !c.guess).length, l = all ? r.list : r.list.slice(0, 8)
  const note = [r.guessed ? `${r.guessed} von ${r.bodies} Bauteilen haben nur geschätzte Maße` : '', r.gapGuess ? 'ein Platinenabstand ist ein Richtwert' : '', r.skipped ? `${r.skipped} Bauteile ohne brauchbare Lage sind nicht geprüft` : ''].filter(Boolean)
  return <>
    <h2>Zusammenstöße{sure > 0 && <span className="chip error">{sure}</span>}{r.list.length > sure && <span className="chip warn">{r.list.length - sure} vermutet</span>}</h2>
    {!r.list.length && <p className="hint">{note.length ? 'Nichts gefunden, aber nicht sicher.' : 'Nichts gefunden.'}</p>}
    <div className="list loads">{l.map((c, i) => <div key={i} className={'item' + (shown?.a.ref === c.a.ref && shown.b.ref === c.b.ref && shown.a.board === c.a.board ? ' on' : '')} onClick={() => show(c)} title="Klick zeigt die Stelle"><span><b>{say(c.a)} – {say(c.b)}</b><small>{de(c.depth, 1)} mm ineinander{c.guess ? ', geschätzt' : ''}</small></span></div>)}</div>
    {r.list.length > l.length && <button className="wide" onClick={() => setAll(true)}>Alle {r.list.length} zeigen</button>}
    <p className="hint">Verglichen werden Hüllquader der Bauteile, Kabel zählen nicht mit.{note.length ? ` Unsicher: ${note.join('; ')}.` : ''}</p>
  </>
}

export function NetList({ r, name }: { r: NetReport; name(id: string): string }) {
  const plain = (n: string) => n.replace(/^.*\//, '')
  return <>
    <h2>Netze über alle Platinen{r.findings.some(f => f.level === 'error') && <span className="chip error">{r.findings.filter(f => f.level === 'error').length} Fehler</span>}</h2>
    {r.findings.map((f, i) => <p key={i} className={`hint ${f.level}`}>{f.text}</p>)}
    <details><summary>{r.nets.length} {r.nets.length === 1 ? 'verbundenes Netz' : 'verbundene Netze'}</summary><table className="tbl"><tbody>{r.nets.map((n, i) => <tr key={i}><td>{n.kind === 'gnd' ? 'Masse' : n.kind === 'supply' ? n.v !== undefined ? `${de(n.v)} V` : 'Versorgung' : 'Signal'}</td><td>{n.members.map(m => `${name(m.board)}: ${plain(m.net)}`).join(' · ')}</td></tr>)}</tbody></table></details>
  </>
}
