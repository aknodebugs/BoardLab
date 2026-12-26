// Checkliste der Dateien zur Platine: Zustand, Grund, Größe, Vorschau und Speichern je Zeile (Stückliste & Export).
import { useEffect, useRef, type ReactNode } from 'react'
import { Icon } from './icons'
import { Modal } from './layerDialog'
import { saveNamed } from './platform'
import type { Preview, Row } from './packageWorker'
import './fileList.css'

/** Bytes unverändert speichern (Desktop: Speichern-Dialog, Browser: Download); Name der Datei oder false = abgebrochen */
export async function saveBytes(name: string, data: Uint8Array): Promise<string | false> {
  let bin = ''
  for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return saveNamed(name, 'data:application/octet-stream;base64,' + btoa(bin), true)
}
export const sizeText = (n: number | undefined) => n === undefined ? '' : n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace('.', ',')} kB` : `${(n / 1e6).toFixed(1).replace('.', ',')} MB`

export type Mark = 'ok' | 'warn' | 'bad' | 'open'
/** Zustand als Zeichen: Haken, Ausrufezeichen, Kreuz oder gestrichelter Kreis – für Vorlesegeräte als Wort */
export const State = ({ mark, label }: { mark: Mark; label: string }) => <span className={'stt ' + mark} title={label} role="img" aria-label={label}>{mark === 'ok' ? <Icon name="check" /> : mark === 'bad' ? <Icon name="close" /> : mark === 'warn' ? '!' : ''}</span>

export type FileMark = 'ready' | 'notes' | 'wrong' | 'missing' | 'none' | 'wait'
const STATE: Record<FileMark, [Mark, string]> = { ready: ['ok', 'bereit'], notes: ['warn', 'mit Hinweis'], wrong: ['bad', 'passt nicht'], missing: ['open', 'fehlt etwas'], none: ['open', 'entfällt'], wait: ['open', 'noch nicht erzeugt'] }
export const markOf = (r: Pick<Row, 'need' | 'state'>): FileMark => r.need === 'none' ? 'none' : r.state
export const LABEL: Record<string, string> = { bom: 'Stückliste', cpl: 'Bestückungsliste', kicad: 'KiCad-Projekt', step: 'STEP der Platine', case: 'Gehäuse', 'Netzliste IPC-D-356': 'Netzliste' }
const GROUPS: [Row['group'], string][] = [['fab', 'Für den Hersteller'], ['assembly', 'Für die Bestückung'], ['draw', 'Zeichnungen'], ['cad', 'Für andere Programme']]

const EYE = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></svg>

export function FileList({ rows, off, open, save, more }: { rows: Row[]; /** Grund, warum gerade nichts gespeichert werden kann */ off?: string; open(name: string, label: string): void; save(names: string[]): void; more?: Record<string, ReactNode> }) {
  return <div className="fl" data-help="bom-fab">{GROUPS.map(([g, title]) => {
    const l = rows.filter(r => r.group === g), ready = l.filter(r => markOf(r) === 'ready').length, all = l.filter(r => r.need !== 'none').length
    return l.length ? <section key={g} aria-label={title}><h4>{title}<span>{ready} von {all} bereit</span></h4><ul>{l.map(r => {
      const m = markOf(r), [mark, word] = STATE[m], label = LABEL[r.id] ?? r.id
      return <li key={r.id} className={`${m}${r.need === 'required' ? ' req' : ''}`}>
        <State mark={mark} label={word} />
        <div className="nm"><b>{label}{m !== 'ready' && <em>{word}</em>}</b><small title={[...r.out, r.purpose].join('\n')}>{r.out.length > 0 && <span className="fn">{r.out[0]}{r.out.length > 1 ? ' + ' + r.out.slice(1).map(n => n.replace(/^.*(\.[^.]+)$/, '$1')).join(', ') : ''} · </span>}{r.purpose}</small></div>
        <span className="sz">{sizeText(r.size)}</span>
        <span className="act">{r.preview && r.name && <button title={`${label} ansehen`} aria-label={`${label} ansehen`} onClick={() => open(r.name, label)}>{EYE}</button>}{r.out.length > 0 && <button disabled={!!off || m === 'wrong'} title={off || (m === 'wrong' ? 'Die Datei passt nicht zur Platine und wird deshalb nicht gespeichert' : `${label} speichern`)} aria-label={`${label} speichern`} onClick={() => save(r.out)}><Icon name="save" /></button>}</span>
        {(r.reason || more?.[r.id]) && <div className="why">{m === 'none' ? r.reason.replace(/^Entfällt: /, '') : r.reason} {more?.[r.id]}</div>}
      </li>
    })}</ul></section> : null
  })}</div>
}

function Image({ v }: { v: Extract<Preview, { kind: 'image' }> }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current?.getContext('2d'); if (!c) return
    const img = c.createImageData(v.w, v.h), css = getComputedStyle(document.documentElement), hex = (n: string, d: string) => { const h = (css.getPropertyValue(n).trim() || d).replace('#', ''); const w = h.length === 3 ? [...h].map(x => x + x).join('') : h; return [0, 2, 4].map(i => parseInt(w.slice(i, i + 2), 16)) }
    const ink = hex('--accent', '#f58b4c'), body = hex('--panel3', '#262b36')
    for (let i = 0; i < v.ink.length; i++) { const k = v.ink[i] ? ink : v.shape[i] ? body : null; if (k) { img.data[i * 4] = k[0]; img.data[i * 4 + 1] = k[1]; img.data[i * 4 + 2] = k[2]; img.data[i * 4 + 3] = 255 } }
    c.putImageData(img, 0, 0)
  }, [v])
  return <canvas ref={ref} width={v.w} height={v.h} />
}
const cm = (v: number) => (+v.toFixed(3)).toString().replace('.', ',')
export function PreviewDialog({ name, label, view, error, off, onClose, save }: { name: string; label: string; view?: Preview; error?: string; off?: string; onClose(): void; save(): void }) {
  const holes = view?.kind === 'holes' ? [...view.holes.reduce((m, h) => m.set(h.d, (m.get(h.d) ?? 0) + 1), new Map<number, number>())].sort((a, b) => a[0] - b[0]) : []
  // Tastatur: Die Vorschau bekommt den Fokus, Esc schließt, danach steht er wieder auf dem Knopf in der Liste
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { const from = document.activeElement as HTMLElement | null; box.current?.focus(); return () => from?.focus() }, [])
  return <Modal onClose={onClose}>
    <div className="dlg prev" role="dialog" aria-modal="true" aria-label={`Vorschau ${label}`} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
      <h2>{label}</h2>
      <div className={'pbox' + (view?.kind === 'image' || view?.kind === 'holes' ? ' pic' : '')} ref={box} tabIndex={0}>
        {error ? <p className="hint" style={{ padding: 12 }}>{error}</p> : !view ? <p className="hint" style={{ padding: 12 }}>Wird gelesen …</p>
          : view.kind === 'image' ? <Image v={view} />
          : view.kind === 'holes' ? <svg viewBox={view.box.join(' ')} preserveAspectRatio="xMidYMid meet"><path d={view.outline} fill="var(--panel3)" fillRule="evenodd" stroke="var(--line-strong)" strokeWidth={0.1} />{view.holes.map((h, i) => h.to ? <line key={i} x1={h.x} y1={h.y} x2={h.to.x} y2={h.to.y} stroke="var(--accent)" strokeWidth={h.d} strokeLinecap="round" /> : <circle key={i} cx={h.x} cy={h.y} r={h.d / 2} fill="var(--accent)"><title>{`Ø ${cm(h.d)} mm`}</title></circle>)}</svg>
          : view.kind === 'table' ? <table className="tbl"><thead><tr>{view.head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>{view.rows.map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody></table>
          : view.kind === 'svg' ? view.svg.map((s, i) => <img key={i} alt={`${label}, Blatt ${i + 1}`} src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s)} />)
          : <pre>{view.text}{view.total > view.text.length ? '\n…' : ''}</pre>}
      </div>
      <div className="pfoot">
        <p className="hint">{view?.kind === 'image' ? 'Aus der fertigen Datei gezeichnet – so liest sie der Hersteller. Beide Seiten von oben gesehen.' : view?.kind === 'holes' ? `Aus der fertigen Datei: ${view.holes.length} Bohrungen. ${holes.slice(0, 8).map(([d, n]) => `${n} × ${cm(d)} mm`).join(', ')}${holes.length > 8 ? ' …' : ''}` : view?.kind === 'table' ? `${view.total} Zeilen${view.total > view.rows.length ? `, die ersten ${view.rows.length} gezeigt` : ''}` : view?.kind === 'text' ? sizeText(view.total) : view?.kind === 'svg' ? `${view.svg.length} ${view.svg.length === 1 ? 'Blatt' : 'Blätter'}, wird als PDF gespeichert` : ''} <span title={name}>{name}</span></p>
        <button onClick={onClose}>Schließen</button><button className="primary" disabled={!!off} title={off} onClick={save}>Speichern …</button>
      </div>
    </div>
  </Modal>
}
