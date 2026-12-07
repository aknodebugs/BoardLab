import { useEffect, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { saveFile } from './platform'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** Was angezeigt werden soll: ein LCSC-Bauteil (code) oder eine beliebige Datenblatt-Adresse (url). */
export interface PdfSource { title: string; code?: string; url?: string }

/**
 * Datenblatt-Vorschau: lädt das PDF nur in den Arbeitsspeicher und zeigt es im Programm an.
 * Gespeichert wird erst auf ausdrücklichen Klick.
 */
export function PdfPreview({ src, onClose }: { src: PdfSource; onClose(): void }) {
  const host = useRef<HTMLDivElement>(null)
  const [state, setState] = useState('Lade Datenblatt …')
  const [failed, setFailed] = useState(false)
  const [bytes, setBytes] = useState<Uint8Array | null>(null)
  const [pages, setPages] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [saved, setSaved] = useState('')
  const doc = useRef<pdfjs.PDFDocumentProxy>()

  useEffect(() => {
    let dead = false
    ;(async () => {
      const r = await fetch('/ext/pdf?' + (src.code ? 'code=' + encodeURIComponent(src.code) : 'url=' + encodeURIComponent(src.url ?? '')))
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Abruf fehlgeschlagen (${r.status})`)
      const b = new Uint8Array(await r.arrayBuffer())
      if (dead) return
      setBytes(b)
      const d = await pdfjs.getDocument({ data: b.slice() }).promise
      if (dead) { d.destroy(); return }
      doc.current = d; setPages(d.numPages); setState('')
    })().catch(e => { if (!dead) { setState((e as Error).message); setFailed(true) } })
    return () => { dead = true; doc.current?.destroy(); doc.current = undefined }
  }, [src.code, src.url])

  // Seiten nacheinander zeichnen; bei Zoomwechsel oder Schließen wird der laufende Durchgang abgebrochen
  useEffect(() => {
    const d = doc.current, el = host.current
    if (!d || !el || !pages) return
    let dead = false
    el.replaceChildren()
    ;(async () => {
      const width = Math.min(1100, el.clientWidth - 40) * zoom
      for (let n = 1; n <= d.numPages && !dead; n++) {
        const page = await d.getPage(n)
        const base = page.getViewport({ scale: 1 }), dpr = Math.min(2, window.devicePixelRatio || 1)
        const vp = page.getViewport({ scale: width / base.width * dpr })
        const c = document.createElement('canvas')
        c.width = vp.width; c.height = vp.height; c.style.width = `${vp.width / dpr}px`; c.className = 'pdfpage'
        if (dead) return
        el.appendChild(c)
        await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise.catch(() => undefined)
      }
    })()
    return () => { dead = true }
  }, [pages, zoom])

  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])

  const save = async () => {
    if (!bytes) return
    let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    const okSave = await saveFile(`${src.title.replace(/[^\w.+-]+/g, '_')}.pdf`, 'data:application/pdf;base64,' + btoa(s), true)
    setSaved(okSave ? 'gespeichert' : '')
  }
  const toLibrary = async () => {
    setSaved('Lege ab …')
    const r = await fetch('/ext/datasheet?code=' + encodeURIComponent(src.code ?? '')).catch(() => null)
    setSaved(r?.ok ? 'liegt in der Bibliothek' : 'Ablegen fehlgeschlagen')
  }

  return (
    <div className="pdfview">
      <div className="pdfbar">
        <b>{src.title}</b><span>{pages ? `${pages} Seite${pages === 1 ? '' : 'n'} · ${bytes ? Math.round(bytes.length / 1024).toLocaleString('de-DE') : 0} kB · Vorschau, nichts gespeichert` : ''}</span>
        <div className="grow" />
        {saved && <span>{saved}</span>}
        <button disabled={!pages} onClick={() => setZoom(z => Math.max(0.5, z - 0.25))}>−</button>
        <button disabled={!pages} onClick={() => setZoom(z => Math.min(2.5, z + 0.25))}>+</button>
        {src.code && <button disabled={!bytes} onClick={toLibrary} title="Legt das PDF im Bibliotheksordner ab, damit es auch ohne Netz verfügbar ist">In Bibliothek ablegen</button>}
        <button disabled={!bytes} onClick={save}>Speichern unter …</button>
        {src.url && <a className="btnlink" href={src.url} target="_blank" rel="noreferrer">Im Browser öffnen</a>}
        <button className="primary" onClick={onClose}>Schließen</button>
      </div>
      <div className="pdfpages">
        {state && <div className={failed ? 'advice err' : 'hint'}>{failed ? <b>Vorschau nicht möglich</b> : null}{state}</div>}
        <div className="pdfhost" ref={host} />
      </div>
    </div>
  )
}
