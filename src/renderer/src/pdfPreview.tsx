import { useEffect, useRef, useState } from 'react'
import { saveFile } from './platform'
import { openPdf, type PdfDoc } from './pdfLib'
import { errText, useOnce } from './asyncGuard'
import { webLink } from './links'

/** Was angezeigt werden soll: ein LCSC-Bauteil (code) oder eine beliebige Datenblatt-Adresse (url). */
export interface PdfSource { title: string; code?: string; url?: string; /** geladenes Datenblatt aus der Ablage */ sha?: string; /** zu dieser Seite springen */ page?: number; /** warum gerade diese Seite */ note?: string }

/**
 * Datenblatt-Vorschau: lädt das PDF nur in den Arbeitsspeicher und zeigt es im Programm an.
 * Gespeichert wird erst auf ausdrücklichen Klick.
 */
export function PdfPreview({ src, onClose }: { src: PdfSource; onClose(): void }) {
  const host = useRef<HTMLDivElement>(null)
  const [state, setState] = useState('Lade Datenblatt …')
  const [failed, setFailed] = useState(false)
  const [bytes, setBytes] = useState<Uint8Array | null>(null)
  /** offenes Dokument als Zustand: Ein anderes PDF zeichnet auch dann neu, wenn es gleich viele Seiten hat */
  const [doc, setDoc] = useState<PdfDoc | null>(null)
  const [width, setWidth] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [saved, setSaved] = useState('')
  const once = useOnce()
  const pages = doc?.numPages ?? 0

  useEffect(() => {
    let dead = false, mine: PdfDoc | undefined
    setState('Lade Datenblatt …'); setFailed(false); setBytes(null); setDoc(null); setSaved('')
    ;(async () => {
      const r = await fetch(src.sha ? '/ext/sheets/pdf?sha=' + src.sha : '/ext/pdf?' + (src.code ? 'code=' + encodeURIComponent(src.code) : 'url=' + encodeURIComponent(src.url ?? '')))
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Abruf fehlgeschlagen (${r.status})`)
      const b = new Uint8Array(await r.arrayBuffer())
      if (dead) return
      setBytes(b)
      const d = await openPdf(b)
      if (dead) { void d.destroy(); return }
      mine = d; setDoc(d); setState('')
    })().catch(e => { if (!dead) { setState(errText(e)); setFailed(true) } })
    return () => { dead = true; void mine?.destroy() }
  }, [src.code, src.url, src.sha])

  // Breite des Fensters beobachten: Beim Öffnen kann sie noch 0 sein (dann gäbe es keine Seite), und Umgrößen zeichnet neu
  useEffect(() => {
    const el = host.current?.parentElement
    if (!el) return
    let t = 0
    const read = () => { const w = el.clientWidth; const n = w > 0 ? Math.max(240, Math.min(1100, w - 40)) : 0; setWidth(v => v && Math.abs(v - n) < 24 ? v : n) /* der Rollbalken allein zeichnet nicht neu */ }
    read()
    const ro = new ResizeObserver(() => { window.clearTimeout(t); t = window.setTimeout(read, 150) })
    ro.observe(el)
    return () => { ro.disconnect(); window.clearTimeout(t) }
  }, [])

  // Seiten nacheinander zeichnen; bei Zoomwechsel oder Schließen wird der laufende Durchgang abgebrochen
  useEffect(() => {
    const d = doc, el = host.current
    el?.replaceChildren()
    if (!d || !el || !width) return
    let dead = false, io: IntersectionObserver | undefined
    ;(async () => {
      // Erst alle Seiten als leere Blätter, gezeichnet wird, was in Sicht kommt: So springt die Ansicht sofort auch zu Seite 300
      const first = (await d.getPage(1)).getViewport({ scale: 1 }), dpr = Math.min(2, window.devicePixelRatio || 1), done = new Set<number>()
      if (dead) return
      const draw = async (c: HTMLCanvasElement, n: number) => {
        const page = await d.getPage(n), base = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: width * zoom / base.width * dpr })
        if (dead) return
        c.width = vp.width; c.height = vp.height; c.style.height = ''
        await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise.catch(() => undefined)
      }
      io = new IntersectionObserver(es => { for (const e of es) { const n = Number((e.target as HTMLElement).dataset.page); if (e.isIntersecting && !done.has(n)) { done.add(n); void draw(e.target as HTMLCanvasElement, n).catch(() => undefined) } } }, { root: el.parentElement, rootMargin: '600px' })
      for (let n = 1; n <= d.numPages; n++) {
        const c = document.createElement('canvas')
        c.dataset.page = String(n); c.style.width = `${width * zoom}px`; c.style.height = `${width * zoom * first.height / first.width}px`; c.className = 'pdfpage'
        el.appendChild(c); io.observe(c)
      }
      if (src.page && src.page > 1) el.children[Math.min(src.page, d.numPages) - 1]?.scrollIntoView({ block: 'start' })
    })().catch(e => { if (!dead) { setState(`Seite nicht darstellbar: ${errText(e)}`); setFailed(true) } })
    return () => { dead = true; io?.disconnect() }
  }, [doc, zoom, width, src.page])

  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])

  const save = () => once.run(async () => {
    if (!bytes) return
    setSaved('Speichere …')
    let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    let okSave = false
    try { okSave = !!await saveFile(`${src.title.replace(/[^\w.+-]+/g, '_')}.pdf`, 'data:application/pdf;base64,' + btoa(s), true) } catch (e) { setSaved('Speichern fehlgeschlagen: ' + errText(e)); return }
    setSaved(okSave ? 'gespeichert' : '')
  })
  const toLibrary = () => once.run(async () => {
    setSaved('Lege ab …')
    const r = await fetch('/ext/datasheet?code=' + encodeURIComponent(src.code ?? '')).catch(() => null)
    const why = r && !r.ok ? (await r.json().catch(() => null) as { error?: string } | null)?.error : ''
    setSaved(r?.ok ? 'liegt in der Bibliothek' : 'Ablegen fehlgeschlagen' + (why ? ': ' + why : ''))
  })
  const link = webLink(src.url)

  return (
    <div className="pdfview">
      <div className="pdfbar">
        <b>{src.title}</b><span>{pages ? `${pages} Seite${pages === 1 ? '' : 'n'} · ${bytes ? Math.round(bytes.length / 1024).toLocaleString('de-DE') : 0} kB${src.sha ? '' : ' · Vorschau, nichts gespeichert'}` : ''}</span>
        <div className="grow" />
        {saved && <span>{saved}</span>}
        <button disabled={!pages} title="Kleiner" aria-label="Kleiner" onClick={() => setZoom(z => Math.max(0.5, z - 0.25))}>−</button>
        <button disabled={!pages} title="Größer" aria-label="Größer" onClick={() => setZoom(z => Math.min(2.5, z + 0.25))}>+</button>
        {src.code && <button disabled={!bytes} onClick={() => void toLibrary()} title="Legt das PDF im Bibliotheksordner ab, damit es auch ohne Netz verfügbar ist">In Bibliothek ablegen</button>}
        <button disabled={!bytes} onClick={() => void save()}>Speichern unter …</button>
        {link && <a className="btnlink" href={link} target="_blank" rel="noreferrer">Im Browser öffnen</a>}
        <button className="primary" onClick={onClose}>Schließen</button>
      </div>
      {src.note && <div className="pdfnote"><b>S. {src.page}</b> {src.note}</div>}
      <div className="pdfpages">
        {state && <div className={failed ? 'advice err' : 'hint'}>{failed ? <b>Vorschau nicht möglich</b> : null}{state}</div>}
        <div className="pdfhost" ref={host} />
      </div>
    </div>
  )
}
