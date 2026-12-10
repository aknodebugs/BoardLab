// Prüfung → „Steckverbinder zu anderen Platinen": Gegenplatinen laden, je Seite einen Stecker wählen, Pin-Zuordnung
// festlegen und Netze/Spannungen/Mechanik abgleichen. Im Projekt steht nur der Verweis (Pfad + Zuordnung).
import { useEffect, useMemo, useState } from 'react'
import type { Board } from '@core/model'
import { importBoard } from '@core/importBoard'
import { checkMate, connInfo, connectors, mateMarkdown, MATE_MODES, pinFnText, suggestPartner, type MateMode, type MateRef, type MateReport } from '@core/review/mate'
import { pickOtherBoard, readBoardPath, saveFile } from './platform'

const SEV = { error: 'Fehler', warn: 'Warnung', info: 'Hinweis', ok: 'ok' } as const
type Loaded = { board?: Board; error?: string; loading?: boolean }

export function MatePanel({ board, onChange }: { board: Board; onChange: (b: Board) => void }) {
  const mates = board.mates ?? []
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({})
  const [err, setErr] = useState('')
  // gespeicherte Gegenplatinen über den Pfad lesen (nur Desktop-Anwendung)
  useEffect(() => {
    for (const m of mates) {
      if (loaded[m.path]) continue
      setLoaded(l => ({ ...l, [m.path]: { loading: true } }))
      readBoardPath(m.path).then(f => {
        if (!f) { setLoaded(l => ({ ...l, [m.path]: { error: 'Datei nicht lesbar (verschoben, umbenannt oder im Browser) – neu wählen' } })); return }
        try { const b = importBoard(f.name, f.bytes); setLoaded(l => ({ ...l, [m.path]: { board: b } })) } catch (e) { setLoaded(l => ({ ...l, [m.path]: { error: (e as Error).message } })) }
      })
    }
  }, [mates]) // eslint-disable-line react-hooks/exhaustive-deps
  const setMates = (list: MateRef[]) => onChange({ ...board, mates: list.length ? list : undefined })
  const here = useMemo(() => connectors(board), [board])
  const add = async (replace?: number) => {
    setErr('')
    const f = await pickOtherBoard()
    if (!f) return
    let other: Board
    try { other = importBoard(f.name, f.bytes) } catch (e) { setErr(`${f.name}: ${(e as Error).message}`); return }
    const path = f.path ?? f.name
    setLoaded(l => ({ ...l, [path]: { board: other } }))
    if (replace !== undefined) { setMates(mates.map((m, i) => i === replace ? { ...m, path, name: other.name || f.name } : m)); return }
    const ref = here[0]?.ref
    if (!ref) { setErr('Auf dieser Platine ist kein Steckverbinder erkannt (J…, P…, X…, CN… oder „Connector/Header/Socket" im Footprint).'); return }
    const otherRef = suggestPartner(connInfo(board, here[0]), other)
    if (!otherRef) { setErr(`Auf ${f.name} ist kein Steckverbinder erkannt.`); return }
    setMates([...mates, { path, name: other.name || f.name, ref, otherRef, mode: 'straight' }])
  }
  return (
    <details className="env mates" data-help="connector-mate" open={mates.length > 0 || undefined}>
      <summary>Steckverbinder zu anderen Platinen <small>{mates.length ? `${mates.length} Verbindung${mates.length === 1 ? '' : 'en'}` : 'Pins, Spannungen, Mechanik'}</small></summary>
      <p className="hint">Eine zweite (und weitere) Platine laden, je Seite den Stecker wählen und die Zuordnung der Pins festlegen. BoardLab gleicht je Pin Netz und Funktion ab: Masse auf Versorgung, 5 V auf 3V3, zwei Quellen gegeneinander, Versorgung auf Signal, TX auf TX, unbelegte Gegenpins, Strom je Pin und die Mechanik (Pinzahl, Raster, Reihen, Stift/Buchse). Im Projekt steht nur der Verweis auf die Gegenplatine.</p>
      {mates.map((m, i) => <MateCard key={`${m.path}|${m.ref}|${i}`} board={board} m={m} here={here.map(f => f.ref)} st={loaded[m.path]}
        onSet={n => setMates(mates.map((x, k) => k === i ? n : x))} onRemove={() => setMates(mates.filter((_, k) => k !== i))} onRepick={() => add(i)} />)}
      <button className="wide" onClick={() => add()}>Gegenplatine hinzufügen …</button>
      {err && <p className="hint warn">{err}</p>}
    </details>
  )
}

function MateCard({ board, m, here, st, onSet, onRemove, onRepick }: { board: Board; m: MateRef; here: string[]; st?: Loaded; onSet: (m: MateRef) => void; onRemove: () => void; onRepick: () => void }) {
  const other = st?.board
  const there = useMemo(() => other ? connectors(other).map(f => f.ref) : [], [other])
  const rep = useMemo<MateReport | { error: string } | undefined>(() => {
    if (!other) return undefined
    try { return checkMate(board, m.ref, other, m.otherRef, m.mode, m.map, m.name ?? m.path) } catch (e) { return { error: (e as Error).message } }
  }, [board, other, m])
  const name = m.name ?? m.path.split(/[\\/]/).pop()
  return (
    <div className="selcard matecard">
      <div className="big">{m.ref} ↔ {name} / {m.otherRef}<small title={m.path}>{m.path}</small></div>
      {st?.loading && <p className="hint">Lese Gegenplatine …</p>}
      {st?.error && <p className="hint warn">{st.error} <button className="link" onClick={onRepick}>Datei wählen …</button></p>}
      <div className="materow">
        <select value={m.ref} onChange={e => onSet({ ...m, ref: e.target.value, map: undefined })} title="Stecker auf dieser Platine">{here.map(r => <option key={r}>{r}</option>)}{!here.includes(m.ref) && <option>{m.ref}</option>}</select>
        <span>↔</span>
        <select value={m.otherRef} onChange={e => onSet({ ...m, otherRef: e.target.value, map: undefined })} title="Stecker auf der Gegenplatine">{there.map(r => <option key={r}>{r}</option>)}{!there.includes(m.otherRef) && <option>{m.otherRef}</option>}</select>
      </div>
      <label className="field"><span>Zuordnung</span><select value={m.mode} onChange={e => { const mode = e.target.value as MateMode; onSet({ ...m, mode, ...(mode === 'custom' && rep && !('error' in rep) ? { map: Object.fromEntries(rep.rows.filter(r => r.a && r.b).map(r => [r.a, r.b!])) } : {}) }) }}>
        {Object.entries(MATE_MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      {rep && 'error' in rep && <p className="hint warn">{rep.error}</p>}
      {rep && !('error' in rep) && <>
        <div className="legendrow">
          <span className={`chip ${rep.counts.error ? 'error' : 'ok'}`}>{rep.counts.error} Fehler</span>
          <span className={`chip ${rep.counts.warn ? 'warn' : 'ok'}`}>{rep.counts.warn} Warnungen</span>
          <span className="chip info">{rep.counts.info} Hinweise</span>
        </div>
        <div className="findings">{rep.mech.filter(x => x.level !== 'ok').map((x, k) => <div key={k} className={`finding ${x.level}`}><b>{SEV[x.level]}: Mechanik</b><p>{x.text}</p></div>)}</div>
        <p className="hint">{rep.mech.filter(x => x.level === 'ok').map(x => '✓ ' + x.text).join(' · ')}</p>
        <table className="tbl matetbl">
          <thead><tr><th>{m.ref}</th><th>hier</th><th>{m.otherRef}</th><th>dort</th><th>Bewertung</th></tr></thead>
          <tbody>{rep.rows.map((r, k) => <tr key={k}>
            <td><b>{r.a || '–'}</b></td><td>{pinFnText(r.fa)}</td>
            <td className="matemap">{m.mode === 'custom' && r.a ? <input value={m.map?.[r.a] ?? ''} onChange={e => onSet({ ...m, map: { ...m.map, [r.a]: e.target.value } })} /> : <b>{r.b ?? '–'}</b>}</td>
            <td>{pinFnText(r.fb)}</td>
            <td><span className={`chip ${r.level}`}>{SEV[r.level]}</span> {r.text}</td>
          </tr>)}</tbody>
        </table>
        <p className="hint">Strom je Pin aus den Netzklassen (Dauerstrom) geteilt durch die Pins des Netzes am Stecker, verglichen mit einem Richtwert nach Raster (geschätzt – das Datenblatt des Steckers gilt). Spannungen aus Netznamen und Spannungsverfolgung; die Funktion je Pin bitte am Schaltplan bestätigen.</p>
        <div className="dlgbtns"><button onClick={() => saveFile(`Steckverbindung ${m.ref}-${m.otherRef}.md`, mateMarkdown(rep))}>Bericht speichern (Markdown)</button><button onClick={onRemove}>Verbindung entfernen</button></div>
      </>}
      {!rep && !st?.loading && !st?.error && <button onClick={onRepick}>Gegenplatine wählen …</button>}
    </div>
  )
}
