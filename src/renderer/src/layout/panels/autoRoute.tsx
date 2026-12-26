// Layout-Editor: offene Verbindungen selbst verlegen (Seitenleiste) und Fortschrittsfenster der Rechnung im Hintergrund
import type { Board } from '@core/model'
import type { DrcResult } from '@core/drc'
import type { JobState } from '../useRouteJob'

export function OpenNetsPanel({ board, check, openNets, netName, autoNet, autoAll, planeNets, anchor, autoInfo }: {
  board: Board; check: DrcResult; openNets: { net: number; n: number }[]; netName(n: number): string; autoNet(nets: number[]): void; autoAll(): void
  planeNets: number[]; anchor(nets: number[]): void; autoInfo: string
}) {
  return <>
    {openNets.length > 0 && <details className="rules" data-help="layout-open" open>
      <summary>Offene Verbindungen ({check.airwires.length})</summary>
      <div className="list pours">{openNets.slice(0, 12).map(o => <div key={o.net} className="item"><span>{netName(o.net)}</span><small>{o.n} offen</small><button onClick={() => autoNet([o.net])} title="Dieses Netz fertig verlegen: kürzester freier Weg, bei Bedarf mit Vias">verlegen</button></div>)}</div>
      {openNets.length > 12 && <div className="hint">… und {openNets.length - 12} weitere Netze.</div>}
      {openNets.length > 1 && <button className="wide" onClick={autoAll} title="Breite Netze zuerst, dann Masse-Pads an die Fläche anbinden, dann die Signale; was offen bleibt, rückt nach vorn und wird neu verlegt">Alle {openNets.length} Netze verlegen</button>}
      {planeNets.length > 0 && board.copperLayers.length > 1 && <button className="wide" onClick={() => anchor(planeNets)} title="Jedes SMD-Pad eines Netzes mit Fläche bekommt eine kurze Zuleitung und ein Via – nur dort, wo beides den Regelabstand hält und Nachbarpins nicht den Weg versperrt">{planeNets.map(netName).join(', ')}-Pads an Fläche anbinden</button>}
      {autoInfo && <div className="hint">{autoInfo}</div>}
      <div className="hint">Verlegt nur das gewählte Netz und lässt alles andere stehen. Breite aus „Leiterbahnbreite", Vias aus „Via Ø / Bohrung". Für dichte Platinen ist „Autorouter (Freerouting)“ gründlicher.</div>
    </details>}
    {!openNets.length && autoInfo && <div className="hint">{autoInfo}</div>}
  </>
}

/** Fortschritt mit Balken, Schritt, Durchgang und Zeit; „Stoppen und behalten“ und „Abbrechen“ (auch Esc) */
export function RouteJobDialog({ job, board, keepJob, cancelJob }: { job: JobState; board: Board; keepJob(): void; cancelJob(): void }) {
  const p = job.p, sec = Math.round((Date.now() - job.t0) / 1000)
  const what = p && p.step && p.step !== 'fertig' ? (board.nets.includes(p.step) ? `Netz ${p.step}` : p.step) : ''
  return <div className="dlgback routejob" onContextMenu={e => e.preventDefault()}>
    <div className="dlg" data-help="layout-open">
      <h2>{job.title}</h2>
      <div className="progress"><i style={{ width: `${p ? Math.min(100, 100 * p.done / Math.max(1, p.total)) : 0}%` }} /></div>
      <div className="rjline"><b>{p ? `${Math.min(p.done + 1, p.total)} von ${p.total} Schritten` : 'Starte …'}</b>{what && <span>{what}</span>}<em>{sec} s</em></div>
      {p && (p.passes > 1 || p.open >= 0) && <div className="hint">{p.passes > 1 ? `Durchgang ${p.pass} von ${p.passes}` : ''}{p.passes > 1 && p.open >= 0 ? ' · ' : ''}{p.open >= 0 ? `bisher bester Durchgang: ${p.open === 0 ? 'alles verlegt' : `${p.open} offen`}` : ''}</div>}
      <div className="hint">{job.stopping ? 'Hält nach dem laufenden Schritt an …' : 'Die Platine ist während der Rechnung gesperrt.'}</div>
      <div className="dlgbtns">
        <button disabled={!job.keep || job.stopping} onClick={keepJob} title={job.keep ? 'Aufhören und das bisher Verlegte übernehmen (ein Rückgängig-Schritt)' : 'Geht erst, wenn ein Zwischenstand fertig ist (nach dem ersten Durchgang bzw. dem ersten Netz)'}>Stoppen und behalten</button>
        <button className="primary" onClick={cancelJob} title="Rechnung beenden – die Platine bleibt, wie sie war (Esc)">Abbrechen</button>
      </div>
    </div>
  </div>
}
