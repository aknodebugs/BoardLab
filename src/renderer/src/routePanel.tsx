// Autorouter in der Seitenleiste des Layout-Editors: Übergabe an Freerouting (direkt, wenn eingerichtet, sonst über Dateien).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board } from '@core/model'
import { exportDsn, importSes } from '@core/export/dsn'
import { refillZones } from '@core/edit/pour'
import { checkLayout } from '@core/edit/copper'
import { api } from './partSource'
import { saveFile } from './platform'

const mm = (v: number) => String(Math.round(v * 1000) / 1000).replace('.', ',')
interface Status { ready: boolean; kind: 'jar' | 'exe' | ''; path: string; java: string; toolsDir: string; hint: string }

/** finish: verlegt, was nach dem fremden Router offen ist (z. B. Pads an Kupferinseln, die er für angebunden hielt) */
export function AutoRouter({ board, apply, finish }: { board: Board; apply(b: Board): void; finish(): void }) {
  const [st, setSt] = useState<Status | null>(null)
  const [keep, setKeep] = useState(true)
  const [skipPour, setSkipPour] = useState(true)
  const [passes, setPasses] = useState(20)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ err?: boolean; text: string } | null>(null)
  const [path, setPath] = useState('')
  const [open, setOpen] = useState(false)
  /** Ergebnis, das nicht zum jetzigen Stand der Platine gehört */
  const [late, setLate] = useState<{ ses: string; extra: string } | null>(null)
  const [rest, setRest] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const live = useRef<Board | null>(board)
  live.current = board
  useEffect(() => () => { live.current = null }, [])
  useEffect(() => { if (rest) { setRest(false); finish() } }, [board, rest]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api<Status>('/ext/route/status').then(setSt).catch(() => setSt(null)) }, [])
  const opt = { keepWiring: keep, pourAsPlane: skipPour }
  const name = (board.name || 'Platine').replace(/\.[^.]+$/, '')

  const take = (ses: string, extra = '') => {
    const now = live.current
    if (!now) return
    const r = importSes(now, ses, { keepWiring: keep })
    let left = 0
    if (r.board !== now) { const b = refillZones(r.board).board; try { left = checkLayout(b).airwires.length } catch { /* nicht prüfbar: das Layout sagt, warum */ } apply(b); if (left) setRest(true) }
    setLate(null)
    if (!r.tracks && !r.vias) {
      let open = 0
      try { open = checkLayout(now).airwires.length } catch { /* nicht prüfbar: das Layout sagt, warum */ }
      setMsg({ err: open > 0, text: `Der Router hat keine Leiterbahn geliefert${extra}.${open ? ` ${open === 1 ? 'Eine Verbindung ist' : `${open} Verbindungen sind`} weiter offen. Mögliche Gründe: kein Platz mit diesen Breiten und Abständen, oder das Ergebnis gehört zu einer anderen Platine.` : ' Es war nichts offen.'}${r.unknownNets.length ? ` Unbekannte Netze übergangen: ${r.unknownNets.slice(0, 5).join(', ')}.` : ''}` })
      return
    }
    setMsg({ text: `${r.tracks} Leiterbahnstücke und ${r.vias} Vias in ${r.nets} Netzen übernommen${extra}.${left ? ` ${left} offene Verbindung${left === 1 ? '' : 'en'} verlegt BoardLab selbst.` : ''}${r.unknownNets.length ? ` Unbekannte Netze übergangen: ${r.unknownNets.slice(0, 5).join(', ')}.` : ''} Mit Strg+Z lässt sich alles zurücknehmen.` })
  }
  const run = async () => {
    const from = board
    setBusy(true); setLate(null); setMsg({ text: 'Freerouting arbeitet … je nach Platine dauert das Sekunden bis Minuten.' })
    try {
      const d = exportDsn(board, opt)
      if (!d.nets) { setMsg({ err: true, text: 'Es gibt nichts zu verlegen: kein Netz mit Pads.' }); return }
      const r = await api<{ ses: string; seconds: number }>('/ext/route/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dsn: d.text, passes }) })
      if (!live.current) return
      // in der Zwischenzeit geändert: nicht ungefragt über den neuen Stand legen
      if (live.current !== from) { setLate({ ses: r.ses, extra: ` (${r.seconds} s)` }); setMsg({ err: true, text: 'Die Platine wurde geändert, während Freerouting lief. Das Ergebnis passt nur noch, wenn sich Bauteile und Netze nicht verschoben haben.' }) }
      else take(r.ses, ` (${r.seconds} s)`)
    } catch (e) { setMsg({ err: true, text: (e as Error).message }) } finally { setBusy(false) }
  }
  const savePath = async () => {
    try { setSt(await api<Status>('/ext/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ freeroutingPath: path }) })); setMsg(null) } catch (e) { setMsg({ err: true, text: (e as Error).message }) }
  }
  const load = async (f: File | undefined) => {
    if (!f) return
    try { take(await f.text()) } catch (e) { setMsg({ err: true, text: (e as Error).message }) }
  }
  // die Übergabe kostet bei großen Platinen spürbar Zeit: nur rechnen, solange der Abschnitt offen ist
  const d = useMemo(() => { try { return open ? exportDsn(board, opt) : null } catch (e) { return { error: (e as Error).message } } }, [board, keep, skipPour, open]) // eslint-disable-line react-hooks/exhaustive-deps
  const dsn = d && 'text' in d ? d : null

  return <details className="rules" data-help="layout-open" onToggle={e => setOpen((e.target as HTMLDetailsElement).open)}>
    <summary>Autorouter (Freerouting)</summary>
    <label className="check line"><input type="checkbox" checked={keep} onChange={e => setKeep(e.target.checked)} />Vorhandene Leiterbahnen behalten</label>
    {!!board.pours?.length && <label className="check line" title="Der Router führt Pins dieser Netze nur kurz (bei SMD mit einem Via) an die Fläche, statt sie mit Leiterbahnen zu verbinden"><input type="checkbox" checked={skipPour} onChange={e => setSkipPour(e.target.checked)} />Netze mit Kupferfläche über die Fläche anschließen</label>}
    <label className="field"><span>Durchgänge höchstens</span><span className="pair"><input type="number" min={1} max={200} value={passes} onChange={e => setPasses(Math.max(1, Math.min(200, +e.target.value || 1)))} /></span></label>
    {d && 'error' in d && <div className="advice err">Die Übergabe an den Router ist nicht möglich: {d.error}</div>}
    {dsn && <div className="hint">{dsn.nets} Netze mit {dsn.pins} Pins gehen an den Router{dsn.planes.length ? `, ${dsn.planes.join(', ')} über die Kupferfläche` : ''}. Verlegt wird mit {mm(dsn.rules.trackWidth)} mm Breite, {mm(dsn.rules.clearance)} mm Abstand und Vias {mm(dsn.rules.viaDia)}/{mm(dsn.rules.viaDrill)} mm{board.rules ? '' : ' (wie die Platine bisher verlegt ist – unter „Regeln“ änderbar)'}; Netzklassen behalten ihre eigenen Werte.</div>}
    <button className="primary wide" disabled={busy || !st?.ready} onClick={run}>{busy ? 'Verlege …' : 'Automatisch verlegen'}</button>
    {st && !st.ready && <>
      <div className="advice">{st.hint}</div>
      <div className="row newnet"><input placeholder="Pfad zu freerouting….jar oder .exe" value={path} onChange={e => setPath(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') savePath() }} /><button disabled={!path.trim()} onClick={savePath}>Übernehmen</button></div>
    </>}
    {st?.ready && <div className="hint">Gefunden: <code>{st.path}</code></div>}
    <div className="row">
      <button disabled={!dsn} onClick={() => dsn && saveFile(name + '.dsn', dsn.text)} title="Specctra-DSN für Freerouting oder einen anderen Router speichern">DSN speichern</button>
      <button onClick={() => file.current?.click()} title="Ergebnis des Routers (Specctra-Session) einlesen">SES einlesen …</button>
      <input ref={file} type="file" accept=".ses" hidden onChange={e => { load(e.target.files?.[0]); e.target.value = '' }} />
    </div>
    {msg && <div className={msg.err ? 'advice err' : 'hint'}>{msg.text}</div>}
    {late && <div className="row">
      <button onClick={() => { try { take(late.ses, late.extra) } catch (e) { setMsg({ err: true, text: (e as Error).message }) } }} title="Leiterbahnen auf den jetzigen Stand legen; danach die Regelprüfung ansehen">Trotzdem übernehmen</button>
      <button onClick={() => { setLate(null); setMsg(null) }}>Verwerfen</button>
    </div>}
    <div className="hint">Ohne Einrichtung geht es über Dateien: DSN speichern, in Freerouting öffnen und verlegen lassen, dort „Export Specctra Session File" wählen und die .ses hier einlesen. Danach die Regelprüfung ansehen – ein Autorouter ersetzt die Durchsicht nicht.</div>
  </details>
}
