// Autorouter in der Seitenleiste des Layout-Editors: Übergabe an Freerouting (direkt, wenn eingerichtet, sonst über Dateien).
import { useEffect, useRef, useState } from 'react'
import type { Board } from '@core/model'
import { exportDsn, importSes } from '@core/export/dsn'
import { api } from './partSource'
import { saveFile } from './platform'

const mm = (v: number) => String(Math.round(v * 1000) / 1000).replace('.', ',')
interface Status { ready: boolean; kind: 'jar' | 'exe' | ''; path: string; java: string; toolsDir: string; hint: string }

export function AutoRouter({ board, apply }: { board: Board; apply(b: Board): void }) {
  const [st, setSt] = useState<Status | null>(null)
  const [keep, setKeep] = useState(true)
  const [skipPour, setSkipPour] = useState(true)
  const [passes, setPasses] = useState(20)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ err?: boolean; text: string } | null>(null)
  const [path, setPath] = useState('')
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => { api<Status>('/ext/route/status').then(setSt).catch(() => setSt(null)) }, [])
  const opt = { keepWiring: keep, pourAsPlane: skipPour }
  const name = (board.name || 'Platine').replace(/\.[^.]+$/, '')

  const take = (ses: string, extra = '') => {
    const r = importSes(board, ses, { keepWiring: keep })
    if (r.board !== board) apply(r.board)
    setMsg({ text: `${r.tracks} Leiterbahnstücke und ${r.vias} Vias in ${r.nets} Netzen übernommen${extra}.${r.unknownNets.length ? ` Unbekannte Netze übergangen: ${r.unknownNets.slice(0, 5).join(', ')}.` : ''} Mit Strg+Z lässt sich alles zurücknehmen.` })
  }
  const run = async () => {
    setBusy(true); setMsg({ text: 'Freerouting arbeitet … je nach Platine dauert das Sekunden bis Minuten.' })
    try {
      const d = exportDsn(board, opt)
      if (!d.nets) { setMsg({ err: true, text: 'Es gibt nichts zu verlegen: kein Netz mit Pads.' }); return }
      const r = await api<{ ses: string; seconds: number }>('/ext/route/run', { method: 'POST', body: JSON.stringify({ dsn: d.text, passes }) })
      take(r.ses, ` (${r.seconds} s)`)
    } catch (e) { setMsg({ err: true, text: (e as Error).message }) } finally { setBusy(false) }
  }
  const savePath = async () => {
    try { setSt(await api<Status>('/ext/settings', { method: 'POST', body: JSON.stringify({ freeroutingPath: path }) })); setMsg(null) } catch (e) { setMsg({ err: true, text: (e as Error).message }) }
  }
  const load = async (f: File | undefined) => {
    if (!f) return
    try { take(await f.text()) } catch (e) { setMsg({ err: true, text: (e as Error).message }) }
  }
  const d = exportDsn(board, opt)

  return <details className="rules" data-help="layout-open">
    <summary>Autorouter (Freerouting)</summary>
    <label className="check line"><input type="checkbox" checked={keep} onChange={e => setKeep(e.target.checked)} />Vorhandene Leiterbahnen behalten</label>
    {!!board.pours?.length && <label className="check line" title="Der Router führt Pins dieser Netze nur kurz (bei SMD mit einem Via) an die Fläche, statt sie mit Leiterbahnen zu verbinden"><input type="checkbox" checked={skipPour} onChange={e => setSkipPour(e.target.checked)} />Netze mit Kupferfläche über die Fläche anschließen</label>}
    <label className="field"><span>Durchgänge höchstens</span><span className="pair"><input type="number" min={1} max={200} value={passes} onChange={e => setPasses(Math.max(1, Math.min(200, +e.target.value || 1)))} /></span></label>
    <div className="hint">{d.nets} Netze mit {d.pins} Pins gehen an den Router{d.planes.length ? `, ${d.planes.join(', ')} über die Kupferfläche` : ''}. Verlegt wird mit {mm(d.rules.trackWidth)} mm Breite, {mm(d.rules.clearance)} mm Abstand und Vias {mm(d.rules.viaDia)}/{mm(d.rules.viaDrill)} mm{board.rules ? '' : ' (wie die Platine bisher verlegt ist – unter „Regeln“ änderbar)'}; Netzklassen behalten ihre eigenen Werte.</div>
    <button className="primary wide" disabled={busy || !st?.ready} onClick={run}>{busy ? 'Verlege …' : 'Automatisch verlegen'}</button>
    {st && !st.ready && <>
      <div className="advice">{st.hint}</div>
      <div className="row newnet"><input placeholder="Pfad zu freerouting….jar oder .exe" value={path} onChange={e => setPath(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') savePath() }} /><button disabled={!path.trim()} onClick={savePath}>Übernehmen</button></div>
    </>}
    {st?.ready && <div className="hint">Gefunden: <code>{st.path}</code></div>}
    <div className="row">
      <button onClick={() => saveFile(name + '.dsn', d.text)} title="Specctra-DSN für Freerouting oder einen anderen Router speichern">DSN speichern</button>
      <button onClick={() => file.current?.click()} title="Ergebnis des Routers (Specctra-Session) einlesen">SES einlesen …</button>
      <input ref={file} type="file" accept=".ses" hidden onChange={e => { load(e.target.files?.[0]); e.target.value = '' }} />
    </div>
    {msg && <div className={msg.err ? 'advice err' : 'hint'}>{msg.text}</div>}
    <div className="hint">Ohne Einrichtung geht es über Dateien: DSN speichern, in Freerouting öffnen und verlegen lassen, dort „Export Specctra Session File" wählen und die .ses hier einlesen. Danach die Regelprüfung ansehen – ein Autorouter ersetzt die Durchsicht nicht.</div>
  </details>
}
