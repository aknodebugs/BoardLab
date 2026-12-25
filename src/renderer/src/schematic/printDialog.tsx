// Dialog „Schaltplan drucken": Vorschau der Blätter, Format, Aufteilung und Schriftfeld; Ausgabe über Druckdialog oder als PDF
import { useMemo, useState } from 'react'
import type { Board } from '@core/model'
import { Modal } from '../layerDialog'
import { printHtml, savePdf } from '../platform'
import { PAPER } from './printColors'
import { pageSvg, planPages, READABLE, scaleText, sheetsHtml, smallestText, type SheetOpts } from './sheets'
import type { Scene } from './scene'

type Saved = Pick<SheetOpts, 'format' | 'turn' | 'split' | 'color'>
const KEY = 'boardlab-schaltplan-druck'
const load = (): Saved => { try { return { format: 'A4', turn: 'auto', split: 'sheets', color: true, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return { format: 'A4', turn: 'auto', split: 'sheets', color: true } } }
const today = () => new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
const mm = (v: number) => v.toFixed(2).replace('.', ',')

export function PrintDialog({ scene, board, onClose, onTitle }: { scene: Scene; board: Board; onClose(): void; /** geändertes Schriftfeld im Projekt merken */ onTitle(t: NonNullable<Board['titleBlock']>): void }) {
  const [s, setS] = useState<Saved>(load)
  const tb = board.titleBlock ?? {}, vars = board.textVars ?? {}
  const [t, setT] = useState({ title: tb.title ?? board.name, rev: tb.rev ?? vars.REVISION ?? vars.REV ?? '', author: tb.author ?? '', date: tb.date || today() })
  const [no, setNo] = useState(0)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const set = (p: Partial<Saved>) => { const n = { ...s, ...p }; setS(n); setNo(0); setMsg(''); try { localStorage.setItem(KEY, JSON.stringify(n)) } catch { /* ohne Speicher */ } }
  const sheets = scene.frames.filter(f => f.kind === 'sheet').length
  const o: SheetOpts = useMemo(() => ({ ...s, split: s.split === 'sheets' && !sheets ? 'one' : s.split, project: t.title.trim(), rev: t.rev.trim(), author: t.author.trim(), date: t.date.trim() }), [s, t, sheets])
  const pages = useMemo(() => planPages(scene, o), [scene, o])
  const i = Math.min(no, pages.length - 1), page = pages[i]
  const svg = useMemo(() => page ? pageSvg(scene, page, i + 1, pages.length, o, PAPER) : '', [scene, page, i, pages.length, o])
  const small = smallestText(scene) * Math.min(...pages.map(p => p.scale)), tiny = small < READABLE
  const keep = () => {
    const n = { title: t.title.trim() === board.name ? undefined : t.title.trim(), rev: t.rev.trim() || undefined, author: t.author.trim() || undefined, date: t.date.trim() === today() ? undefined : t.date.trim() || undefined }
    if (n.title !== tb.title || n.rev !== tb.rev || n.author !== tb.author || n.date !== tb.date) onTitle(n)
  }
  const file = `${(t.title.trim() || 'Schaltplan').replace(/[\\/:*?"<>|]/g, '_')}-Schaltplan${t.rev.trim() ? '-Rev' + t.rev.trim().replace(/[\\/:*?"<>|]/g, '_') : ''}.pdf`
  const pdf = async () => {
    setBusy(true); setMsg('')
    try { if (await savePdf(file, sheetsHtml(scene, pages, o, PAPER))) { keep(); setMsg('Gespeichert.') } } catch (e) { setMsg('Speichern nicht möglich: ' + (e as Error).message) } finally { setBusy(false) }
  }
  const seg = <K extends keyof Saved>(k: K, list: [Saved[K], string, string, boolean?][]) => <div className="seg small">{list.map(([v, label, title, off]) => <button key={String(v)} className={(k === 'split' ? o.split : s[k]) === v ? 'on' : ''} disabled={off} title={title} onClick={() => set({ [k]: v } as Partial<Saved>)}>{label}</button>)}</div>
  const field = (k: keyof typeof t, label: string, ph = '') => <label className="field"><span>{label}</span><input value={t[k]} placeholder={ph} onChange={e => setT({ ...t, [k]: e.target.value })} /></label>
  return <Modal onClose={onClose}>
    <div className="dlg schprint" role="dialog" aria-label="Schaltplan drucken" onKeyDown={e => {
      e.stopPropagation()
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
      else if (!(e.target instanceof HTMLInputElement) && (e.key === 'PageDown' || e.key === 'PageUp')) { e.preventDefault(); setNo(Math.max(0, Math.min(pages.length - 1, i + (e.key === 'PageDown' ? 1 : -1)))) }
    }}>
      <h2>Schaltplan drucken <small>{pages.length === 1 ? '1 Seite' : `${pages.length} Seiten`} {o.format} {page ? (page.w > page.h ? 'quer' : 'hoch') : ''}</small></h2>
      <div className="schprintgrid">
        <div className="schpage">
          <div className="paper" style={page ? { aspectRatio: `${page.w} / ${page.h}` } : undefined} dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="pager">
            <button disabled={i <= 0} onClick={() => setNo(i - 1)} title="Vorige Seite (Bild auf)" aria-label="Vorige Seite">‹</button>
            <span>Seite {i + 1} / {pages.length} · {page?.title}</span>
            <button disabled={i >= pages.length - 1} onClick={() => setNo(i + 1)} title="Nächste Seite (Bild ab)" aria-label="Nächste Seite">›</button>
          </div>
        </div>
        <div className="schopts">
          <h3>Papier</h3>
          <div className="field"><span>Format</span>{seg('format', [['A4', 'A4', '210 × 297 mm'], ['A3', 'A3', '297 × 420 mm']])}</div>
          <div className="field"><span>Lage</span>{seg('turn', [['auto', 'Automatisch', 'Die Lage mit dem größeren Maßstab'], ['quer', 'Quer', 'Querformat'], ['hoch', 'Hoch', 'Hochformat']])}</div>
          <div className="field"><span>Aufteilung</span>{seg('split', [['sheets', 'Je Blatt', sheets ? 'Jedes Blatt des Schaltplans auf eine Seite' : 'Der Schaltplan hat keine einzelnen Blätter', !sheets], ['one', 'Eine Seite', 'Alles auf eine Seite'], ['tiles', '1 : 1', 'In Originalgröße auf mehrere Seiten verteilt, mit 8 mm Überlappung']])}</div>
          <div className="field"><span>Farbe</span>{seg('color', [[true, 'Farbig', 'Farben wie am Bildschirm in Hell'], [false, 'Schwarz', 'Für Schwarzweißdrucker']])}</div>
          <h3>Schriftfeld</h3>
          {field('title', 'Projekt')}{field('rev', 'Revision', 'z. B. A')}{field('author', 'Bearbeiter')}{field('date', 'Datum')}
          <div className={tiny ? 'advice' : 'hint'}>{page && <>Maßstab {pages.every(p => Math.abs(p.scale - page.scale) < 0.005) ? scaleText(page.scale) : `${scaleText(Math.min(...pages.map(p => p.scale)))} bis ${scaleText(Math.max(...pages.map(p => p.scale)))}`}, kleinste Schrift {mm(small)} mm hoch.{tiny ? (o.format === 'A4' ? ' Das ist auf Papier kaum zu lesen – A3 oder „1 : 1" nehmen.' : ' Das ist auf Papier kaum zu lesen – „1 : 1" nehmen.') : ''}</>}</div>
          <div className="hint">Am Drucker „Tatsächliche Größe" einstellen, sonst stimmt der Maßstab nicht.</div>
        </div>
      </div>
      <div className="dlgbtns">
        <span className="schmsg" role="status">{msg}</span>
        <button onClick={onClose} title="Schließen (Esc)">Schließen</button>
        <button disabled={!pages.length || busy} onClick={() => { keep(); printHtml(sheetsHtml(scene, pages, o, PAPER)) }} title="Druckdialog des Systems öffnen">Drucken …</button>
        <button className="primary" autoFocus disabled={!pages.length || busy} onClick={pdf} title="Als Vektorgrafik in eine PDF-Datei schreiben">{busy ? 'Speichere …' : 'Als PDF speichern …'}</button>
      </div>
    </div>
  </Modal>
}
