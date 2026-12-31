// Schritt „Ansicht", Reiter „Beschriftung": Liste aller aufgedruckten Texte mit Suche, Filter, Ausblenden, Sperren, Größe und
// Ordnen. Gezeichnet werden nur die sichtbaren Zeilen, damit auch lange Listen flüssig rollen.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Board, Footprint, Vec2 } from '@core/model'
import { classify } from '@core/packages'
import { addText, newText } from '@core/edit/finish'
import { arrangeRefs, hideLabels, labelText, printRef, setLabelLock, setTextProps, textBox, type Box, type Label } from '@core/edit/labels'
import { tidied, tidySilk, tidyText } from '@core/edit/silkTidy'
import { bodyBoxes, filterRows, GROUPS, labelList, partBodies, sortRows, type LabelFilter, type LabelRow, type LabelWarn } from '@core/edit/labelList'
import { fabOf, rulesOf } from '@core/rules'
import { Icon } from './icons'
import { clearMark, lookAtBox, markBox } from './labelMark'
import type { Pkgs } from './panelParts'
import type { Viewer } from './three/viewer'
import { fmt } from './util'
import './printPanel.css'

const EYE = <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>
const G = {
  eye: EYE, off: <>{EYE}<path d="M4 20L20 4" /></>,
  lock: <><rect x="5" y="11" width="14" height="9.5" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  free: <><rect x="5" y="11" width="14" height="9.5" rx="2" /><path d="M8 11V8a4 4 0 0 1 7.7-1.5" /></>
}
const Glyph = ({ n }: { n: keyof typeof G }) => <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">{G[n]}</svg>
const one = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ⏎ ')
const nr = (n: number) => n.toLocaleString('de-DE')
const FILTERS: { k: LabelFilter; label: string; title: string }[] = [
  { k: 'all', label: 'Alle', title: 'Alle Beschriftungen' }, { k: 'top', label: 'Oben', title: 'Gedruckt auf der Oberseite' }, { k: 'bottom', label: 'Unten', title: 'Gedruckt auf der Unterseite' },
  { k: 'hidden', label: 'Ausgeblendet', title: 'Wird nicht gedruckt, auch Bauteile ganz ohne Bezeichner' }, { k: 'warn', label: 'Achtung', title: 'Achtung: liegt auf Pads, zu klein, neben der Platine, verdeckt oder überlappt' }
]
const WARN: Record<LabelWarn['k'], string> = { pad: 'auf Pads', small: 'zu klein', edge: 'neben der Platine', body: 'verdeckt', text: 'überlappt' }
type Item = { head: string; n: string } | LabelRow
const isRow = (i: Item): i is LabelRow => 'id' in i
const HEAD = 30

export function PrintPanel({ board, pkgs, viewer, viewRev, selected, onSelect, onChange, undo, showSpot, go }: {
  board: Board; pkgs: Pkgs; viewer: Viewer | null; viewRev: number
  selected: string | null; onSelect: (ref: string | null) => void
  onChange: (b: Board, o?: { view?: boolean }) => void; undo: () => void
  /** Stelle für das Layout merken; go wechselt dorthin */
  showSpot: (at: Vec2) => void; go: (step: 'layout') => void
}) {
  // doppelte Bezeichner: Die Bauform gehört zum Bauteil, nicht zum Namen
  const pk = useMemo(() => { const own = new WeakMap<Footprint, ReturnType<typeof classify>>(), n = new Map<string, number>(); board.footprints.forEach(f => n.set(f.ref, (n.get(f.ref) ?? 0) + 1)); return (f: Footprint) => { if (f.ref && n.get(f.ref) === 1) return pkgs.get(f.ref); let p = own.get(f); if (!p) own.set(f, p = classify(f)); return p } }, [board.footprints, pkgs])
  const data = useMemo(() => labelList(board, pk), [board, pk]), rows = useMemo(() => sortRows(data.rows), [data])
  const [q, setQ] = useState(''), [filter, setFilter] = useState<LabelFilter>('all'), [why, setWhy] = useState<LabelWarn['k'] | ''>('')
  const [sel, setSel] = useState<string[]>([]), [cur, setCur] = useState(''), [edit, setEdit] = useState<{ id: string; text: string } | null>(null), [adding, setAdding] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ t: string; undo?: boolean } | null>(null), [scope, setScope] = useState<'sel' | 'shown'>('shown'), [size, setSize] = useState(''), [line, setLine] = useState('')
  const box = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null), anchor = useRef(''), [view, setView] = useState({ top: 0, h: 600 })
  const fab = useMemo(() => fabOf(rulesOf(board), board), [board])
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(f => [f.k, filterRows(rows, f.k, '').length])) as Record<LabelFilter, number>, [rows])
  const shown = useMemo(() => filterRows(rows, filter, q).filter(r => filter !== 'warn' || !why || r.warns.some(w => w.k === why)), [rows, filter, q, why])
  const rowH = filter === 'warn' ? 46 : 28
  const items = useMemo(() => GROUPS.flatMap((g): Item[] => { const l = shown.filter(r => r.group === g.k); return l.length ? [{ head: g.label, n: g.k === 'refs' && filter === 'all' && !q ? `${nr(data.printed)} von ${nr(data.parts)} gedruckt` : nr(l.length) }, ...l] : [] }), [shown, filter, q, data])
  const tops = useMemo(() => { const t = [0]; for (const i of items) t.push(t[t.length - 1] + (isRow(i) ? rowH : HEAD)); return t }, [items, rowH])
  const chosen = useMemo(() => { const s = new Set(sel); return rows.filter(r => s.has(r.id)) }, [rows, sel]), first = chosen.find(r => r.id === cur) ?? chosen[0]
  const inSel = useMemo(() => new Set(sel), [sel])

  useLayoutEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setView(v => ({ ...v, h: el.clientHeight }))); o.observe(el); return () => o.disconnect() }, [])
  const reveal = useCallback((id: string) => {
    const el = box.current, k = items.findIndex(i => isRow(i) && i.id === id); if (!el || k < 0) return
    const a = tops[k] - (k && !isRow(items[k - 1]) ? HEAD : 0), b = tops[k + 1]
    if (a < el.scrollTop) el.scrollTop = a; else if (b > el.scrollTop + el.clientHeight) el.scrollTop = b - el.clientHeight
  }, [items, tops])
  const boxOf = (r: LabelRow): Box | undefined => r.box ?? (r.fp === undefined ? undefined : { minX: r.at.x - 1, minY: r.at.y - 1, maxX: r.at.x + 1, maxY: r.at.y + 1 })
  /** Zeile wählen; show: auch in 3D anfahren und fürs Layout merken */
  const pick = (r: LabelRow, how: { add?: boolean; range?: boolean; show?: boolean } = {}) => {
    const vis = shown.map(x => x.id)
    if (how.range && anchor.current && vis.includes(anchor.current)) { const [a, b] = [vis.indexOf(anchor.current), vis.indexOf(r.id)].sort((x, y) => x - y); setSel(vis.slice(a, b + 1)) }
    else if (how.add) { setSel(s => s.includes(r.id) ? s.filter(x => x !== r.id) : [...s, r.id]); anchor.current = r.id }
    else { setSel([r.id]); anchor.current = r.id }
    setCur(r.id); reveal(r.id); setMsg(null)
    if (how.show === false) return
    linked.current = r.ref ?? null
    if ((r.ref ?? null) !== selected) onSelect(r.ref ?? null)
    const b = boxOf(r)
    if (b) { if (viewer) lookAtBox(viewer, board, b, r.side); showSpot({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }) }
  }
  // Ein in der 3D-Ansicht angeklicktes Bauteil zeigt seinen Bezeichner in der Liste
  const linked = useRef<string | null>(selected)
  useEffect(() => {
    if (selected === linked.current) return
    linked.current = selected
    const r = selected && shown.find(x => x.group === 'refs' && x.ref === selected)
    if (r) pick(r, { show: false })
  }, [selected]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cur) reveal(cur) }, [cur, reveal]) // nach Filterwechsel oder Ordnen bleibt die gewählte Zeile im Bild
  // Rahmen in der 3D-Ansicht folgt der Auswahl, auch nach dem Verschieben oder Ausblenden
  useEffect(() => {
    if (!viewer) return
    const b = first && boxOf(first)
    if (b) markBox(viewer, board, b, first.side, getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#f58b4c'); else clearMark(viewer)
    return () => clearMark(viewer)
  }, [viewer, board, first, viewRev])

  const labelsOf = (l: LabelRow[]): Label[] => l.flatMap(r => r.label ? [r.label] : [])
  const target = (r: LabelRow) => inSel.has(r.id) && chosen.length > 1 ? chosen : [r]
  const hide = (l: LabelRow[]) => {
    const off = l.some(r => !r.hidden)
    let b = hideLabels(board, labelsOf(l), off); const stuck: string[] = []
    if (!off) { const bodies = bodyBoxes(partBodies(board, pk)); for (const r of l) if (!r.label && r.fp !== undefined) { const p = printRef(b, r.fp, bodies); b = p.board; if (p.stuck) stuck.push(r.text) } }
    if (b === board) return
    onChange(b, { view: true })
    setMsg({ t: `${l.length === 1 ? `„${one(l[0].text)}“ wird` : `${l.length} Beschriftungen werden`} ${off ? 'nicht mehr gedruckt' : 'gedruckt'}.${stuck.length ? ` Ohne freien Platz: ${stuck.slice(0, 6).join(', ')} – im Layout zurechtrücken.` : ''}`, undo: true })
  }
  const lock = (l: LabelRow[]) => { const has = l.filter(r => r.label); if (has.length) onChange(setLabelLock(board, labelsOf(has), has.some(r => !r.locked)), { view: true }) }
  const startEdit = (r: LabelRow) => {
    if (r.group === 'refs') { setMsg({ t: `„${r.text}“ ist der Name des Bauteils. Er lässt sich nur am Bauteil ändern, im Schaltplan oder im Layout rechts bei „Bezeichner“.` }); return }
    if (r.label?.k === 'logo') { setMsg({ t: 'Logos änderst du im Layout: anklicken, dann rechts Breite und Lage.' }); return }
    if (r.locked) { setMsg({ t: `„${one(r.text)}“ ist gesperrt. Erst mit L oder dem Schloss freigeben.` }); return }
    setEdit({ id: r.id, text: r.text })
  }
  const endEdit = (save: boolean) => {
    const r = edit && rows.find(x => x.id === edit.id); setEdit(null)
    if (save && r?.label && edit!.text.trim() && edit!.text !== r.text) { onChange(setTextProps(board, [r.label], { text: edit!.text }), { view: true }); setMsg({ t: 'Text geändert.', undo: true }) }
    box.current?.focus()
  }
  const addNew = () => {
    const t = adding?.trim(); setAdding(null); if (!t) return
    const b = board.bbox, top = !viewer || viewer.camera.position.y >= viewer.controls.target.y, item = newText(t, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }, Math.max(1, fab.silkHeight), top ? 'F.SilkS' : 'B.SilkS')
    // erste Stelle ohne Achtung, von unten Mitte nach oben gesucht; sonst Mitte der Platine
    const h = textBox(item), w = h.maxX - h.minX, hh = h.maxY - h.minY, bodies = bodyBoxes(partBodies(board, pk)).filter(x => x.side === (top ? 'top' : 'bottom'))
    const walls: Box[] = [...bodies, ...rows.filter(r => r.box && !r.hidden && (r.side === 'top') === top).map(r => r.box!), ...board.footprints.flatMap(f => f.pads.map(p => { const r = Math.hypot(p.size.x, p.size.y) / 2; return { minX: p.at.x - r, minY: p.at.y - r, maxX: p.at.x + r, maxY: p.at.y + r } }))]
    let at: Vec2 | null = null
    search: for (let y = b.maxY - 0.8 - hh / 2; y > b.minY + 0.8 + hh / 2; y -= 1) for (let d = 0; d < (b.maxX - b.minX) / 2 - w / 2 - 0.8; d += 1) for (const x of [(b.minX + b.maxX) / 2 + d, (b.minX + b.maxX) / 2 - d]) {
      const k = { minX: x - w / 2 - 0.3, maxX: x + w / 2 + 0.3, minY: y - hh / 2 - 0.3, maxY: y + hh / 2 + 0.3 }
      if (!walls.some(o => o.minX < k.maxX && o.maxX > k.minX && o.minY < k.maxY && o.maxY > k.minY)) { at = { x, y }; break search }
    }
    const nb = addText(board, at ? { ...item, at } : item), id = 't' + (nb.texts.length - 1)
    want.current = { id, t: `„${one(t)}“ steht auf der ${top ? 'Oberseite' : 'Unterseite'}${at ? '' : ' in der Mitte, freier Platz war nicht zu finden'}. Verschieben im Layout.` }
    onChange(nb, { view: true }); setFilter('all'); setQ('')
  }
  /** neuer Text: sobald er in der Liste steht, wählen und in 3D zeigen */
  const want = useRef<{ id: string; t: string } | null>(null)
  useEffect(() => { const w = want.current, r = w && shown.find(x => x.id === w.id); if (!w || !r) return; want.current = null; pick(r); setMsg({ t: w.t, undo: true }) }, [shown]) // eslint-disable-line react-hooks/exhaustive-deps
  const arrange = (l?: LabelRow[]) => {
    const r = arrangeRefs(board, l?.flatMap(x => x.fp === undefined ? [] : [x.fp]), bodyBoxes(partBodies(board, pk)))
    if (r.moved) onChange(r.board, { view: true })
    const rest = [r.stuck.length ? `${r.stuck.length} ohne freien Platz (${r.stuck.slice(0, 5).join(', ')}${r.stuck.length > 5 ? ' …' : ''})` : '', r.locked ? `${r.locked} gesperrt` : ''].filter(Boolean).join(', ')
    setMsg({ t: r.moved ? `${r.moved} Bezeichner neben ihr Bauteil gesetzt${rest ? `; ${rest}` : ''}.` : rest ? `Nichts verschoben: ${rest}.` : 'Alle Bezeichner stehen schon richtig.', undo: r.moved > 0 })
  }
  const tidy = () => {
    const r = tidySilk(board, bodyBoxes(partBodies(board, pk))), done = tidied(r)
    if (done) onChange(r.board, { view: true })
    setMsg({ t: tidyText(r), undo: done })
  }
  const applySize = () => {
    const s = parseFloat(size.replace(',', '.')), w = parseFloat(line.replace(',', '.')), l = (scope === 'sel' ? chosen : shown).filter(r => r.label && r.label.k !== 'logo'), free = l.filter(r => !r.locked)
    const p = { ...(s >= 0.3 && s <= 30 ? { size: s } : {}), ...(w >= 0.05 && w <= 5 ? { thickness: w } : {}) }
    if (!Object.keys(p).length) { setMsg({ t: 'Höhe (0,3 bis 30 mm) oder Strich (0,05 bis 5 mm) eintragen.' }); return }
    if (!free.length) { setMsg({ t: l.length ? 'Alle davon sind gesperrt.' : 'Keine Texte gewählt.' }); return }
    onChange(setTextProps(board, labelsOf(free), p), { view: true })
    setMsg({ t: `${free.length} ${free.length === 1 ? 'Text' : 'Texte'} geändert${l.length > free.length ? `, ${l.length - free.length} gesperrte nicht` : ''}.`, undo: true })
  }
  // Felder zeigen die Maße der Auswahl
  useEffect(() => { const t = first?.label && labelText(board, first.label); if (t) { setSize(String(+t.size.toFixed(2)).replace('.', ',')); setLine(String(+t.thickness.toFixed(3)).replace('.', ',')) } setScope(sel.length ? 'sel' : 'shown') }, [first?.id, sel.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const keys = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    const i = shown.findIndex(r => r.id === cur), page = Math.max(1, Math.floor(view.h / rowH) - 2), k = e.key
    const to = k === 'ArrowDown' ? i + 1 : k === 'ArrowUp' ? Math.max(0, i - 1) : k === 'PageDown' ? i + page : k === 'PageUp' ? i - page : k === 'Home' ? 0 : k === 'End' ? shown.length - 1 : -2
    const row = shown[i], act = to !== -2 ? () => { const r = shown[Math.max(0, Math.min(shown.length - 1, to))]; if (r) pick(r, { range: e.shiftKey }) }
      : (e.ctrlKey || e.metaKey) && k.toLowerCase() === 'a' ? () => { setSel(shown.map(r => r.id)); if (!row && shown[0]) setCur(shown[0].id) }
        : e.ctrlKey || e.metaKey || e.altKey ? null
          : k === '/' ? () => search.current?.focus() : k === 'Escape' && sel.length ? () => { setSel([]); setCur('') }
            : !row ? null : k === 'Enter' || k === 'F2' ? () => startEdit(row) : k === 'h' || k === 'H' || k === ' ' ? () => hide(target(row)) : k === 'l' || k === 'L' ? () => lock(target(row)) : null
    if (act) { e.preventDefault(); e.stopPropagation(); act() }
  }

  const from = Math.max(0, tops.findIndex((_, i) => (tops[i + 1] ?? Infinity) > view.top - 200)), to = (() => { let k = from; while (k < items.length && tops[k] < view.top + view.h + 200) k++; return k })()
  const reasons = useMemo(() => (Object.keys(WARN) as LabelWarn['k'][]).map(k => [k, rows.filter(r => r.warns.some(w => w.k === k)).length] as const).filter(x => x[1]), [rows])
  const badRefs = rows.filter(r => r.group === 'refs' && r.warns.some(w => w.k !== 'small') && !r.locked), scopeN = (scope === 'sel' ? chosen : shown).filter(r => r.label && r.label.k !== 'logo').length
  return <div className="prpanel" data-help="view-labels">
    <div className="prhead">
      <div className="prsearch"><Icon name="search" /><input ref={search} type="search" aria-label="Beschriftung suchen" placeholder="Text, Bauteil oder Wert suchen" title="Suchen (in der Liste: Taste /)" value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); box.current?.focus(); if (shown[0]) pick(shown[0]) } else if (e.key === 'Escape' && q) { e.stopPropagation(); setQ('') } }} />
        <button aria-label="Text hinzufügen" title="Neuen Text auf die gezeigte Seite setzen" onClick={() => setAdding(adding === null ? '' : null)} aria-expanded={adding !== null}><Icon name="plus" /></button></div>
      {adding !== null && <div className="pradd"><input autoFocus aria-label="Neuer Text" placeholder="Neuer Text, z. B. Rev. A" value={adding} onChange={e => setAdding(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addNew(); else if (e.key === 'Escape') { e.stopPropagation(); setAdding(null) } }} /><button className="primary" disabled={!adding.trim()} onClick={addNew}>Setzen</button></div>}
      <div className="prfilter" role="group" aria-label="Filter">{FILTERS.map(f => <button key={f.k} className={`${filter === f.k ? 'on' : ''}${f.k === 'warn' && counts.warn ? ' warn' : ''}`} aria-pressed={filter === f.k} title={f.title} aria-label={`${f.label} ${counts[f.k]}`} onClick={() => { setFilter(f.k); setWhy('') }}>{f.k === 'warn' ? <Icon name="warn" /> : f.label}<small>{nr(counts[f.k])}</small></button>)}</div>
      {filter === 'warn' && reasons.length > 1 && <div className="prfilter why" role="group" aria-label="Grund">{reasons.map(([k, n]) => <button key={k} className={why === k ? 'on' : ''} aria-pressed={why === k} onClick={() => setWhy(why === k ? '' : k)}>{WARN[k]}<small>{nr(n)}</small></button>)}</div>}
    </div>
    <div ref={box} className="prlist" role="listbox" aria-label="Beschriftungen" aria-multiselectable tabIndex={0} aria-activedescendant={cur && inSel.has(cur) ? 'pr-' + cur : undefined} onScroll={e => setView({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })} onKeyDown={keys}>
      {!items.length && <p className="hint">{q ? `Nichts gefunden zu „${q}“.` : filter === 'warn' ? 'Kein Text liegt auf Pads, ist zu klein, verdeckt oder ragt über die Platine.' : filter === 'hidden' ? 'Nichts ausgeblendet.' : rows.length ? 'Auf dieser Seite ist nichts gedruckt.' : 'Auf dieser Platine ist nichts gedruckt.'}</p>}
      <div style={{ height: tops[tops.length - 1] }}>{items.slice(from, to).map((r, n) => {
        const top = tops[from + n]
        if (!isRow(r)) return <div key={r.head} className="prgroup" style={{ top, height: HEAD }} role="presentation"><b>{r.head}</b><small>{r.n}</small></div>
        const on = inSel.has(r.id), side = r.side === 'top' ? 'oben' : 'unten'
        return <div key={r.id} id={'pr-' + r.id} role="option" aria-selected={on} aria-label={`${r.text}, ${r.sub ? r.sub + ', ' : ''}${side}${r.hidden ? ', wird nicht gedruckt' : ''}${r.locked ? ', gesperrt' : ''}${r.warns.length ? ', Achtung' : ''}`} className={`prrow${on ? ' on' : ''}${r.id === cur ? ' cur' : ''}${r.hidden ? ' off' : ''}`} style={{ top, height: rowH }}
          onMouseDown={e => { if (e.shiftKey) e.preventDefault() }} onClick={e => { if (edit?.id !== r.id) pick(r, { add: e.ctrlKey || e.metaKey, range: e.shiftKey, show: !(e.ctrlKey || e.metaKey || e.shiftKey) }) }} onDoubleClick={() => startEdit(r)}>
          <span className={`prside ${r.side}`} title={`Druck ${side}`}>{r.side === 'top' ? 'O' : 'U'}</span>
          {edit?.id === r.id ? <textarea className="predit" autoFocus rows={edit.text.split('\n').length} aria-label="Text ändern" title="Eingabe übernimmt, Umschalt+Eingabe neue Zeile, Esc bricht ab" value={edit.text} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onFocus={e => e.target.select()}
            onChange={e => setEdit({ ...edit, text: e.target.value })} onBlur={() => endEdit(true)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); endEdit(true) } else if (e.key === 'Escape') endEdit(false) }} />
            : <span className="prtext" title={r.group === 'refs' ? undefined : `${r.text}\nDoppelklick oder F2 ändert den Text`}><b>{one(r.text)}</b><em>{r.hidden && !r.label ? `${r.sub ? r.sub + ' · ' : ''}nicht gedruckt` : r.sub}</em></span>}
          {filter === 'warn' && <span className="prwhy" title={r.warns.map(w => w.text).join('\n')}>{r.warns.map(w => w.text).join(' ')}</span>}
          {r.warns.length > 0 && filter !== 'warn' && <span className="prwarn" title={r.warns.map(w => w.text).join('\n')}><Icon name="warn" /></span>}
          {r.label ? <button tabIndex={-1} className={r.locked ? 'act on' : 'act'} aria-label={r.locked ? 'Entsperren' : 'Sperren'} title={r.locked ? 'Gesperrt: Ordnen und Verschieben lassen den Text stehen. Entsperren (L)' : 'Sperren, damit Ordnen und Verschieben ihn stehen lassen (L)'} onClick={e => { e.stopPropagation(); lock(target(r)) }} onDoubleClick={e => e.stopPropagation()}><Glyph n={r.locked ? 'lock' : 'free'} /></button> : <i className="act" />}
          <button tabIndex={-1} className={r.hidden ? 'act on' : 'act'} aria-label={r.hidden ? 'Drucken' : 'Ausblenden'} title={r.hidden ? 'Wird nicht gedruckt. Wieder drucken (H)' : 'Ausblenden: nicht drucken (H)'} onClick={e => { e.stopPropagation(); hide(target(r)) }} onDoubleClick={e => e.stopPropagation()}><Glyph n={r.hidden ? 'off' : 'eye'} /></button>
        </div>
      })}</div>
    </div>
    <div className="prfoot">
      <div className="prinfo" role="status">{msg ? <><span>{msg.t}</span>{msg.undo && <button className="link" title="Strg+Z" onClick={() => { undo(); setMsg(null) }}>Rückgängig</button>}</>
        : chosen.length > 1 ? <span>{nr(chosen.length)} gewählt. H druckt oder blendet aus, L sperrt.</span>
          : first ? <span className={first.warns.length ? 'warn' : ''} title={first.warns.map(w => w.text).join('\n') || undefined}>{first.warns.length ? first.warns.map(w => w.text).join(' ') : first.hidden ? 'Wird nicht gedruckt.' : `${first.kind === 'SilkS' ? 'Druck' : first.kind === 'Cu' ? 'Kupfer' : 'Lack frei'} ${first.side === 'top' ? 'oben' : 'unten'} bei ${fmt(first.at.x - board.bbox.minX, 1)} / ${fmt(first.at.y - board.bbox.minY, 1)} mm von oben links`}</span>
            : <span>Klick zeigt den Text, Doppelklick ändert ihn. Verschieben: Text wählen, dann „Im Layout".</span>}
        {first && !msg?.undo && <button className="link" onClick={() => go('layout')} title="Zur Stelle im Layout, dort verschieben und drehen">Im Layout</button>}</div>
      <form className="prsize" onSubmit={e => { e.preventDefault(); applySize() }}>
        <label title={`Höhe der Großbuchstaben. Mindestens ${fmt(fab.silkHeight, 1)} mm verlangt der eingestellte Fertiger.`}>Höhe<input inputMode="decimal" value={size} placeholder="–" onChange={e => setSize(e.target.value)} /></label>
        <label title={`Strichbreite. Mindestens ${fmt(fab.silkWidth, 2)} mm verlangt der eingestellte Fertiger.`}>Strich<input inputMode="decimal" value={line} placeholder="–" onChange={e => setLine(e.target.value)} />mm</label>
        <select aria-label="Gilt für" value={scope} onChange={e => setScope(e.target.value as 'sel' | 'shown')}><option value="sel" disabled={!sel.length}>Auswahl ({nr(sel.length)})</option><option value="shown">{nr(shown.filter(r => r.label && r.label.k !== 'logo').length)} gezeigte</option></select>
        <button disabled={!scopeN} title="Höhe und Strich setzen; Gesperrtes bleibt (Eingabetaste)">Setzen</button>
      </form>
      <div className="prbtns">
        <button className="primary" disabled={!data.printed} onClick={() => arrange()} title="Alle nicht gesperrten Bezeichner neben ihr Bauteil setzen: nicht auf Pads, Bauteilen oder anderen Texten">Bezeichner ordnen</button>
        <button disabled={!badRefs.length} onClick={() => arrange(badRefs)} title="Nur Bezeichner neu setzen, die auf Pads liegen, verdeckt sind, überlappen oder über die Kante ragen">Nur auffällige Namen ({nr(badRefs.length)})</button>
        <button onClick={tidy} title="Zeichnungen der Bauformen vor den Pads kürzen, Bezeichner von den Pads nehmen und zu dünne Striche auf die kleinste druckbare Breite bringen. Zeichen für Pin 1 und Polung bleiben">Druck auf Pads aufräumen</button>
      </div>
    </div>
  </div>
}
