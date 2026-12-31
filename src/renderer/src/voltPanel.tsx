// Abschnitt „Spannungen" in der Karte „Elektrik": was BoardLab je Netz annimmt, woher es das hat, und der eigene Eintrag. Er geht jeder Herleitung
// vor und gilt für Prüfungen, Belastungsprobe, Strom & Wärme, Simulation und Inbetriebnahme (Board.netVolts).
import { useMemo, useState } from 'react'
import type { Board } from '@core/model'
import { setNetVoltageTool } from '@core/design/netVolts'
import { netVoltages } from '@core/review/voltages'
import { useSheetsVersion } from './sheetStore'

export interface VoltRow { net: string; name: string; nom: number; lo: number; hi: number; how: string; own: boolean; plan: boolean }
const plain = (n: string) => n.replace(/^\//, '')
/** Bekannte Spannungen ohne Masse (ein eigener Eintrag mit 0 V bleibt sichtbar, sonst ließe er sich nicht mehr ändern): eigene Einträge zuerst, dann nach Höhe; dazu die Netze ohne Angabe, die mit den meisten Pads zuerst */
export function voltRows(board: Board): { known: VoltRow[]; free: string[] } {
  const all = netVoltages(board), given = new Map(Object.entries(board.netVolts ?? {}).map(([k, x]) => [plain(k), x.source])), pads = new Map<number, number>()
  for (const f of board.footprints) for (const p of f.pads) if (p.net > 0) pads.set(p.net, (pads.get(p.net) ?? 0) + 1)
  const known = [...all].filter(([n, v]) => n > 0 && (v.nom !== 0 || given.has(plain(board.nets[n] ?? '')))).map(([n, v]): VoltRow => { const name = plain(board.nets[n] ?? ''), min = v.min ?? v.nom; return { net: board.nets[n], name, nom: v.nom, lo: Math.min(min, v.v), hi: Math.max(min, v.v), how: v.how, own: given.get(name) === 'nutzer', plan: given.get(name) === 'plan' } })
  known.sort((a, b) => Number(b.own) - Number(a.own) || Number(b.plan) - Number(a.plan) || Math.abs(b.nom) - Math.abs(a.nom) || a.name.localeCompare(b.name, 'de', { numeric: true }))
  const free = board.nets.map((name, n) => ({ name, n })).filter(({ name, n }) => n > 0 && !all.has(n) && (pads.get(n) ?? 0) > 1).sort((a, b) => pads.get(b.n)! - pads.get(a.n)! || a.name.localeCompare(b.name, 'de', { numeric: true })).map(x => x.name)
  return { known, free }
}
const num = (t: string) => { const s = t.trim().replace(',', '.').replace(/\s*V$/i, ''); return s === '' ? undefined : Number(s) }
const show = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')

function Editor({ board, net, start, onDone, onChange }: { board: Board; net: string; start?: VoltRow; onDone(): void; onChange(b: Board): void }) {
  const [nom, setNom] = useState(start ? show(start.nom) : ''), [lo, setLo] = useState(start && start.lo !== start.nom ? show(start.lo) : ''), [hi, setHi] = useState(start && start.hi !== start.nom ? show(start.hi) : ''), [err, setErr] = useState('')
  const save = () => {
    const v = [num(nom), num(lo), num(hi)]
    if (v.every(x => x === undefined)) { setErr('Bitte eine Spannung eintragen, z. B. 12.'); return }
    if (v.some(x => x !== undefined && !Number.isFinite(x))) { setErr('Bitte Zahlen in Volt eintragen.'); return }
    try { onChange(setNetVoltageTool(board, { net, volts: v[0], min: v[1], max: v[2] }).board); onDone() } catch (e) { setErr((e as Error).message.replace('min ≤ volts ≤ max', 'kleinster ≤ Nennwert ≤ größter Wert')) }
  }
  const field = (label: string, v: string, set: (t: string) => void, first?: boolean) => <label><span>{label}</span><input autoFocus={first} inputMode="decimal" value={v} aria-label={`${label} an ${plain(net)} in Volt`} onChange={e => { set(e.target.value); setErr('') }} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') { e.preventDefault(); onDone() } }} /></label>
  return <div className="voltedit"><div className="row">{field('Nennwert', nom, setNom, true)}{field('kleinster', lo, setLo)}{field('größter', hi, setHi)}<span className="unit">V</span><button className="primary" onClick={save}>Eintragen</button><button className="ghost" onClick={onDone}>Abbrechen</button></div>
    {err ? <p className="err" role="alert">{err}</p> : <p>Kleinster und größter Wert sind freiwillig, z. B. 3 bis 4,2 V bei einem Akku. Geprüft wird mit dem größten.</p>}</div>
}

export function VoltSection({ board, onChange, pick, focus }: { board: Board; onChange(b: Board): void; pick(net: string): void; focus: string }) {
  const stand = useSheetsVersion(), { known, free, why } = useMemo(() => { try { return { ...voltRows(board), why: '' } } catch (e) { return { known: [], free: [], why: e instanceof Error ? e.message : String(e) } } }, [board, stand]), [edit, setEdit] = useState(''), [all, setAll] = useState(false)
  const list = all ? known : known.slice(0, 6), fresh = edit && !known.some(k => k.net === edit) ? edit : ''
  return <section data-help="net-volts">
    <h3>Spannungen<small>eigener Eintrag geht vor</small></h3>
    {why && <p className="hint warn" role="alert">Nicht geprüft: Die Spannungen ließen sich nicht herleiten ({why}).</p>}
    {known.length > 0 && <table className="eltab volts"><thead><tr><th>Netz</th><th className="nu">Spannung</th><th>Herkunft</th><th><span className="vh">Ändern</span></th></tr></thead><tbody>{list.map(k => [
      <tr key={k.net} className={focus === k.net ? 'on' : ''}><td><button className="elnet" aria-pressed={focus === k.net} title={`${k.name} in Ansicht und Layout hervorheben`} onClick={() => pick(k.net)}>{k.name}</button></td>
        <td className="nu">{show(k.nom)} V{k.lo !== k.hi && <small> ({show(k.lo)}–{show(k.hi)})</small>}</td><td className="from" title={k.how}>{k.own ? 'eingetragen' : k.how}</td>
        <td className="nu"><button className="link" aria-label={`Spannung an ${k.name} ändern`} onClick={() => setEdit(edit === k.net ? '' : k.net)}>ändern</button>{k.own && <button className="link" aria-label={`Eintrag für ${k.name} löschen`} title="Eintrag löschen, es gilt wieder die Herleitung" onClick={() => { onChange(setNetVoltageTool(board, { net: k.net }).board); setEdit('') }}>löschen</button>}</td></tr>,
      edit === k.net && <tr key={k.net + '!'} className="why"><td colSpan={4}><Editor key={k.net} board={board} net={k.net} start={k} onDone={() => setEdit('')} onChange={onChange} /></td></tr>])}</tbody></table>}
    {known.length > 6 && <button className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'weniger zeigen' : `alle ${known.length} Spannungen zeigen`}</button>}
    {free.length > 0 && <div className="voltadd"><select aria-label="Netz ohne bekannte Spannung" value={fresh} onChange={e => setEdit(e.target.value)}><option value="">Spannung für ein weiteres Netz eintragen …</option>{free.map(n => <option key={n} value={n}>{plain(n)}</option>)}</select></div>}
    {fresh && <Editor key={fresh} board={board} net={fresh} onDone={() => setEdit('')} onChange={onChange} />}
  </section>
}
