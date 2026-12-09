import { useEffect, useMemo, useState } from 'react'
import JSZip from 'jszip'
import type { Board } from '@core/model'
import { exportGerbers, fabBlockers, fabOptionsFor, type FabFile } from '@core/export/gerber'
import { compareWithReference, verifyFab, type LayerCheck, type RefCompare } from '@core/export/verify'
import { jlcBomCsv, jlcCplCsv } from '@core/export/jlc'
import { saveFile } from './platform'
import { waiverMarkdown } from '@core/review/waiverReport'
import { fmt } from './util'

/** Fertigungsdaten erzeugen, gegenprüfen und als ZIP speichern. */
export function FabExport({ board }: { board: Board }) {
  const blockers = useMemo(() => fabBlockers(board), [board])
  const [mask, setMask] = useState(() => fabOptionsFor(board).maskExpansion)
  const [files, setFiles] = useState<FabFile[] | null>(null)
  const [report, setReport] = useState<LayerCheck[] | null>(null)
  const [cmp, setCmp] = useState<RefCompare[] | null>(null)
  const [busy, setBusy] = useState('')
  useEffect(() => { setMask(fabOptionsFor(board).maskExpansion); setFiles(null); setReport(null); setCmp(null) }, [board])
  const opts = { maskExpansion: mask }
  const allOk = !!report && report.every(r => r.ok) && blockers.length === 0

  const run = () => {
    setBusy('Erzeuge und prüfe Fertigungsdaten …'); setCmp(null)
    setTimeout(() => {
      try { const f = exportGerbers(board, opts); setFiles(f); setReport(verifyFab(board, f, opts)) }
      finally { setBusy('') }
    }, 30)
  }
  const saveZip = async () => {
    if (!files) return
    const zip = new JSZip()
    for (const f of files) zip.file(f.name, f.content)
    // Namensstamm wie in exportGerbers/fabPackage (Sonderzeichen und Pfadtrenner → '_')
    const base = board.name.replace(/[^\w.-]+/g, '_')
    zip.file(`${base}_BOM_JLC.csv`, '﻿' + jlcBomCsv(board))
    zip.file(`${base}_CPL_JLC.csv`, '﻿' + jlcCplCsv(board))
    const b64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' })
    await saveFile(`${board.name}_Fertigung.zip`, 'data:application/zip;base64,' + b64, true)
  }
  const compare = async (list: FileList | null) => {
    if (!list || !list.length) return
    setBusy('Vergleiche mit den Referenzdateien …')
    const refs = await Promise.all([...list].map(async f => ({ name: f.name, text: new TextDecoder('latin1').decode(await f.arrayBuffer()) })))
    setTimeout(() => {
      try { const f = files ?? exportGerbers(board, opts); setFiles(f); if (!report) setReport(verifyFab(board, f, opts)); setCmp(compareWithReference(board, f, refs)) }
      finally { setBusy('') }
    }, 30)
  }

  return (
    <>
      <h2>Fertigungsdaten für JLCPCB</h2>
      {blockers.map((b, i) => <div key={i} className="advice err"><b>Export gesperrt</b>{b}</div>)}
      <label className="field"><span>Lötstopp-Aufweitung je Seite</span><div className="num"><input type="number" step={0.01} min={0} value={Math.round(mask * 1000) / 1000} onChange={e => { setMask(Math.max(0, +e.target.value)); setFiles(null); setReport(null) }} /><em>mm</em></div></label>
      <div className="row">
        <button className="primary" disabled={!!busy} onClick={run}>{busy || (report ? 'Erneut erzeugen und prüfen' : 'Erzeugen und prüfen')}</button>
        <button className="primary" disabled={!allOk} onClick={saveZip}>ZIP speichern</button>
        {board.waivers?.length ? <button title="Freigegebene Warnungen mit Begründung als Markdown – zum Ablegen neben den Fertigungsdaten" onClick={() => void saveFile(`${board.name}_Freigaben.md`, waiverMarkdown(board))}>Freigaben ({board.waivers.length})</button> : null}
      </div>
      <p className="hint">Erzeugt Gerber (RS-274X) für Kupfer, Lötstopp, Lotpaste, Bestückungsdruck und Kontur, Bohrdaten (Excellon), die Prüfnetzliste für den elektrischen Test (IPC-D-356A), die Gerber-Jobdatei (.gbrjob) mit Lagenaufbau sowie BOM und CPL. Große Wärmepads bekommen ein Pastenfenster-Gitter (ca. 57 %). Jede Datei wird danach wieder eingelesen und mit dem Layout verglichen; gespeichert wird nur, wenn alles übereinstimmt.{board.maskExpansion !== undefined ? ` Lötstopp-Aufweitung aus der Quelldatei: ${fmt(board.maskExpansion, 3)} mm.` : ''}</p>

      {report && (
        <table className="tbl">
          <thead><tr><th>Datei</th><th>Prüfung</th><th /></tr></thead>
          <tbody>{report.map(r => (
            <tr key={r.file}><td><b>{r.file.split('.').pop()?.startsWith('DRL') ? r.file.replace(board.name, '').replace(/^[-_.]/, '') : '.' + r.file.split('.').pop()}</b><div className="sub">{r.role}</div></td><td>{r.detail}</td>
              <td><span className={`chip ${r.ok ? 'ok' : 'error'}`}>{r.ok ? 'ok' : 'Abweichung'}</span></td></tr>
          ))}</tbody>
        </table>
      )}
      {report && !report.every(r => r.ok) && <div className="advice err"><b>Nicht speichern</b>Mindestens eine Datei stimmt nicht mit dem Layout überein. Das ist ein Fehler im Export, kein Fehler deiner Platine – bitte melden, statt diese Daten zu bestellen.</div>}

      <h2>Gegenprobe mit dem Layoutprogramm</h2>
      <label className="filebtn">Gerber aus Altium / KiCad / EasyEDA wählen …<input type="file" multiple onChange={e => { compare(e.target.files); e.target.value = '' }} /></label>
      <p className="hint">Wähle die Fertigungsdateien, die dein Layoutprogramm für dieselbe Platine erzeugt hat. BoardLab legt sie über den eigenen Export und zeigt, wie weit beide übereinstimmen. Wichtig: Die Referenz muss vom gleichen Stand stammen – wurde danach noch etwas verschoben, zeigt sich genau das als Abweichung.</p>
      {cmp && (cmp.length ? (
        <table className="tbl">
          <thead><tr><th>Lage</th><th>Übereinstimmung</th><th>Befund</th></tr></thead>
          <tbody>{cmp.map(c => (
            <tr key={c.layer}><td><b>{c.layer}</b><div className="sub">{c.refFile}</div></td>
              <td><span className={`chip ${c.blobs === 0 ? 'ok' : c.agreement > 0.9 ? 'warn' : 'error'}`}>{fmt(c.agreement * 100, 2)} %</span></td>
              <td>{c.note}{c.box ? ` (x ${fmt(c.box.x0)}…${fmt(c.box.x1)} / y ${fmt(c.box.y0)}…${fmt(c.box.y1)} mm, ${c.blobs} Stelle${c.blobs === 1 ? '' : 'n'})` : ''}</td></tr>
          ))}</tbody>
        </table>
      ) : <div className="advice"><b>Keine passende Datei erkannt</b>Erwartet werden Namen wie .GTL/.GBL/.GTS/.GKO, F_Cu/B_Cu oder Copper_Signal_Top.</div>)}
      <p className="hint">Der Bestückungsdruck nutzt eine eigene Strichschrift (dieselbe wie in der 3D-Ansicht) und sieht deshalb anders aus als im Layoutprogramm. Vias gelten als abgedeckt, sofern die Quelldatei sie nicht freistellt.</p>
    </>
  )
}
