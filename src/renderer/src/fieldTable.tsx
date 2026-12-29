// Bauteiltabelle: alle Bauteile aus Schaltplan und Platine in einer Tabelle bearbeiten – Wert, Footprint, LCSC-Nummer,
// Hersteller-Teilenummer, Hersteller, „nicht bestücken" und eigene Felder. Eingaben sammeln sich erst als Entwurf
// (hinterlegte Zellen), der Fuß zeigt vorher, was passiert. „Übernehmen" schreibt Schaltplan und Platine in EINEM
// Rückgängig-Schritt; die Logik dazu steckt in @core/schematic/fields.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { Board, Footprint } from '@core/model'
import {
  applyFieldEdits, BASE_FIELDS, changeText, customFieldKeys, fieldLabel, fieldText, groupRows, isHiddenProp, lacksLcsc, partRows, planFieldEdits, planLines, positionCount, refRange,
  type FieldEdit, type FieldKey, type PartRow
} from '@core/schematic/fields'
import { errText } from './asyncGuard'
import { Modal } from './layerDialog'
import { pendingCell } from './schematic/pendingCell'
import { refillZones } from '@core/edit/pour'
import { loadIndex } from './libraryPanel'
import { lcscPart, loadFootprint } from './partSource'

export type FieldFilter = 'nolcsc' | 'dnp' | 'diff'
type Entry = Partial<Record<FieldKey, string | boolean>>
type Draft = Record<string, Entry>
type Col = FieldKey | 'ref'
/** Eine Tabellenzeile: ein Bauteil oder eine Gruppe gleicher Bauteile (Wert + Footprint). */
interface Disp { id: string; refs: string[]; rows: PartRow[]; mixed: FieldKey[] }

const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
const FILTERS: [FieldFilter, string][] = [['nolcsc', 'ohne LCSC-Nr.'], ['dnp', 'nicht bestückt'], ['diff', 'Schaltplan ≠ Platine']]
const SET_FIELDS: FieldKey[] = ['value', 'footprint', 'lcsc', 'mpn', 'manufacturer']
const LIB_HINT = 'Footprint aus der Bibliothek wählen geht in der Seitenleiste des Schaltplans'
const LCSC_HINT = 'öffentliche LCSC-Teileseite – kostenlos, ohne Anmeldung'
const DNP_YES = /^(1|ja|j|x|true|yes|dnp|nicht bestücken)$/i

/** Entwurf über eine Zeile legen (angezeigte Werte). */
function overlay(r: PartRow, e?: Entry): PartRow {
  if (!e) return r
  const o: PartRow = { ...r, props: { ...r.props } }
  for (const [k, v] of Object.entries(e) as [FieldKey, string | boolean][]) {
    if (k === 'dnp') o.dnp = !!v
    else if (k === 'value' || k === 'footprint' || k === 'lcsc' || k === 'mpn' || k === 'manufacturer') o[k] = String(v)
    else { const n = k.slice(5); if (String(v)) o.props[n] = String(v); else delete o.props[n] }
  }
  return o
}
/** Steht der Wert schon so da? (dann braucht es keinen Entwurf – außer die Seiten weichen ab und sollen angeglichen werden) */
const same = (r: PartRow, k: FieldKey, v: string | boolean) => k === 'dnp' ? !!v === r.dnp : (k === 'lcsc' ? String(v).trim().toUpperCase() : String(v).trim()) === fieldText(r, k)
const uneven = (r: PartRow, k: FieldKey) => r.conflicts.includes(k) || !!r.oneSided[k]
const draftEdits = (d: Draft): FieldEdit[] => Object.entries(d).flatMap(([ref, e]) => (Object.entries(e) as [FieldKey, string | boolean][]).map(([field, value]) => ({ refs: [ref], field, value })))
const shown = (k: FieldKey, v?: string) => k === 'dnp' ? (v ? 'nicht bestücken' : 'bestücken') : v ? `„${v}"` : '–'
const typing = (t: EventTarget) => { const el = t as HTMLElement; return (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'checkbox') || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' }
/** Gleiche Spalte in der Zeile darüber/darunter */
function move(el: HTMLInputElement, dir: number) {
  const next = el.closest('tbody')?.querySelector<HTMLInputElement>(`input[data-r="${Number(el.dataset.r) + dir}"][data-c="${CSS.escape(el.dataset.c ?? '')}"]`)
  if (next) { next.focus(); next.select() }
}

/** Zelle, in der gerade getippt wird: Schließen und Übernehmen tragen sie vorher ein */
const typed = pendingCell()
/** Textzelle: übernimmt bei Enter oder beim Verlassen; Escape nimmt die Eingabe zurück, Strg+V mit Zeilen verteilt nach unten. */
function Cell({ value, ph, r, c, list, onCommit, onLines }: { value: string; ph: string; r: number; c: string; list?: string; onCommit(v: string): void; onLines(lines: string[]): void }) {
  const [t, setT] = useState(value)
  const skip = useRef(false)
  useEffect(() => { setT(value) }, [value])
  const mine = useRef<(() => void) | null>(null)
  const done = () => { typed.close(mine.current); mine.current = null }
  useEffect(() => done, []) // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => { done(); if (skip.current) { skip.current = false; return } if (t !== value) onCommit(t) }
  return <input value={t} placeholder={ph} list={list} spellCheck={false} data-r={r} data-c={c}
    onChange={e => { const v = e.target.value; setT(v); done(); if (v !== value) { mine.current = () => onCommit(v); typed.open(mine.current) } }} onBlur={commit}
    onPaste={e => {
      const s = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n+$/, '')
      if (s.includes('\n') || s.includes('\t')) { e.preventDefault(); onLines(s.split('\n')) }
    }}
    onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); move(e.currentTarget, 1) }
      else if (e.key === 'Escape' && t !== value) { e.stopPropagation(); skip.current = true; setT(value); e.currentTarget.blur() }
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !list) { e.preventDefault(); move(e.currentTarget, e.key === 'ArrowDown' ? 1 : -1) }
    }} />
}
/** Häkchen mit Zwischenstand (Gruppe teils so, teils so) */
function Check({ on, mixed, title, onChange, onClick }: { on: boolean; mixed: boolean; title?: string; onChange?(v: boolean): void; onClick?(e: MouseEvent): void }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = mixed }, [mixed])
  return <input ref={ref} type="checkbox" checked={on} title={title} onChange={e => onChange?.(e.target.checked)} onClick={onClick} />
}

interface RowProps {
  d: Disp; r: number; on: boolean; part: boolean; cols: FieldKey[]
  /** geänderte Felder, je Zeile eins; bad: „Feld<Tab>Grund" je Zeile */
  changed: string; bad: string
  known: Set<string> | null; hasSch: boolean; hasPcb: boolean
  onPick(r: number, range: boolean, toggle: boolean): void
  onEdit(refs: string[], k: FieldKey, v: string | boolean): void
  onPaste(r: number, k: FieldKey, lines: string[]): void
}
const Row = memo(function Row({ d, r, on, part, cols, changed, bad, known, hasSch, hasPcb, onPick, onEdit, onPaste }: RowProps) {
  const f = d.rows[0], many = d.refs.length > 1
  const ch = new Set(changed ? changed.split('\n') : [])
  const why = new Map(bad ? bad.split('\n').map(l => l.split('\t') as [string, string]) : [])
  const allDnp = d.rows.every(x => x.dnp), someDnp = d.rows.some(x => x.dnp)
  const conf = d.rows.filter(x => x.conflicts.length)
  // Footprint nicht im Bibliotheksindex (nur geänderte KiCad-Kennungen; ohne Bibliothek keine Markierung)
  const unknownFp = ch.has('footprint') && !!known && !d.mixed.includes('footprint') && /^[^:]+:/.test(f.footprint) && !/^(LCSC|Eigene):/i.test(f.footprint) && !known.has(f.footprint.trim())
  const tip = (k: FieldKey): string | undefined => {
    if (why.has(k)) return why.get(k)
    if (k === 'footprint' && unknownFp) return `Nicht in der KiCad-Bibliothek gefunden – ${LIB_HINT}.`
    if (many) return k === 'footprint' && !d.mixed.includes(k) ? `${f.footprint} – ${LIB_HINT}` : undefined
    if (f.conflicts.includes(k)) return `Schaltplan: ${shown(k, f.sch[k])} · Platine: ${shown(k, f.pcb[k])}`
    const o = f.oneSided[k]
    if (o) return o === 'sch' ? 'steht nur im Schaltplan – wird beim Ändern auf der Platine ergänzt' : 'steht nur auf der Platine – wird beim Ändern im Schaltplan ergänzt'
    return k === 'footprint' ? `${f.footprint} – ${LIB_HINT}` : undefined
  }
  return <tr className={(on ? 'on' : '') + (allDnp ? ' dnp' : '')} onClick={e => { if ((e.target as HTMLElement).closest('input,button,select')) return; onPick(r, e.shiftKey, e.ctrlKey || e.metaKey) }}>
    <td><Check on={on} mixed={part} title="auswählen (Umschalt: Bereich)" onClick={e => { e.stopPropagation(); onPick(r, e.shiftKey, true) }} /></td>
    <td className="refcell" title={d.refs.join(', ')}>{many ? refRange(d.refs) : d.refs[0]}{many && <small>{d.refs.length}×</small>}</td>
    {cols.map(k => {
      const mixed = d.mixed.includes(k)
      const cls = [ch.has(k) ? 'changed' : '', why.has(k) || (k === 'footprint' && unknownFp) ? 'bad' : '']
      if (k === 'dnp') return <td key={k} className={cls.join(' ').trim()} title={tip(k)}><Check on={allDnp} mixed={someDnp && !allDnp} onChange={v => onEdit(d.refs, 'dnp', v)} /></td>
      const miss = k === 'lcsc' && !mixed && !f.lcsc && d.rows.every(x => x.kind === 'smd' && !x.dnp)
      if (miss) cls.push('miss')
      if (k === 'lcsc' || k === 'footprint') cls.push('mono')
      return <td key={k} className={cls.join(' ').trim()} title={tip(k)}>
        <Cell value={mixed ? '' : fieldText(f, k)} ph={mixed ? '(verschieden)' : miss ? 'fehlt' : ''} r={r} c={k} list={k === 'footprint' ? 'fieldfps' : undefined}
          onCommit={v => onEdit(d.refs, k, v)} onLines={ls => onPaste(r, k, ls)} />
      </td>
    })}
    <td className="ort">
      {hasSch && d.rows.some(x => !x.inSch) && <span className="chip info" title="steht nur auf der Platine, nicht im Schaltplan">nur Platine</span>}
      {hasPcb && d.rows.some(x => !x.onBoard) && <span className="chip info" title={'steht nur im Schaltplan – „Mit der Platine abgleichen" bringt es auf die Platine'}>nur Schaltplan</span>}
      {conf.length > 0 && <span className="chip warn" title={conf.flatMap(x => x.conflicts.map(k => `${x.ref} ${fieldLabel(k)}: Schaltplan ${shown(k, x.sch[k])} · Platine ${shown(k, x.pcb[k])}`)).join('\n')}>Schaltplan ≠ Platine</span>}
      {d.rows.some(x => x.dupRef) && <span className="chip error" title="Bezeichner mehrfach vergeben – eine Änderung trifft alle Bauteile mit diesem Bezeichner">doppelt</span>}
    </td>
  </tr>
})

/**
 * Dialog „Bauteiltabelle". onApply bekommt den neuen Stand (ein Rückgängig-Schritt) und eine Ergebniszeile.
 * select: vorgewählte Bezeichner; focus: Spalte, in die der Cursor springt; filter: vorgewählter Filter.
 */
export function FieldTable({ board, onApply, onClose, select, focus, filter }: {
  board: Board; onApply(b: Board, summary: string): void; onClose(): void
  select?: string[]; focus?: FieldKey; filter?: FieldFilter
}) {
  const [draft, setDraft] = useState<Draft>({})
  const [sel, setSel] = useState<Set<string>>(() => new Set(select ?? []))
  const [q, setQ] = useState('')
  const [merge, setMerge] = useState(true)
  const [chips, setChips] = useState<Set<FieldFilter>>(() => new Set(filter ? [filter] : []))
  const [sort, setSort] = useState<{ k: Col; dir: 1 | -1 }>({ k: 'ref', dir: 1 })
  const [extra, setExtra] = useState<string[]>([])
  const [setK, setSetK] = useState<string>(focus && focus !== 'dnp' ? focus : 'value')
  const [setV, setSetV] = useState('')
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [known, setKnown] = useState<Set<string> | null>(null)
  const boardRef = useRef(board); boardRef.current = board
  const draftRef = useRef(draft); draftRef.current = draft
  const alive = useRef(true)
  const tableRef = useRef<HTMLTableElement>(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  // Bibliotheksindex für die Footprint-Prüfung; ohne Bibliothek bleibt known leer (keine rote Markierung)
  useEffect(() => { let live = true; loadIndex().then(i => { if (live) setKnown(new Set(i.fp.items.map(e => e.lib + ':' + e.name))) }, () => { /* keine Bibliothek */ }); return () => { live = false } }, [])

  const base = useMemo(() => partRows(board), [board])
  const baseBy = useMemo(() => new Map(base.map(r => [r.ref, r])), [base])
  const baseRef = useRef(baseBy); baseRef.current = baseBy
  const rows = useMemo(() => base.map(r => overlay(r, draft[r.ref])), [base, draft])
  const rowsBy = useMemo(() => new Map(rows.map(r => [r.ref, r])), [rows])
  const hasSch = !!board.schematic?.symbols.length, hasPcb = board.footprints.length > 0
  const custom = useMemo(() => [...new Set([...customFieldKeys(base), ...extra])].sort(natural), [base, extra])
  const cols = useMemo<FieldKey[]>(() => [...BASE_FIELDS, ...custom.map(k => `prop:${k}` as FieldKey)], [custom])
  const fpIds = useMemo(() => [...new Set(base.flatMap(r => [r.sch.footprint ?? '', r.pcb.footprint ?? '']).filter(Boolean))].sort(natural), [base])

  // Entwurf → Plan (zeigt vorab, was passiert)
  const edits = useMemo(() => draftEdits(draft), [draft])
  const plan = useMemo(() => planFieldEdits(board, edits), [board, edits])
  const count = plan.changes.length + new Set(plan.heals.map(h => h.ref + '|' + h.field)).size
  const badBy = useMemo(() => {
    const m = new Map<string, Map<FieldKey, string>>()
    for (const x of plan.invalid) { const e = m.get(x.ref) ?? new Map(); if (!e.has(x.field)) e.set(x.field, x.why); m.set(x.ref, e) }
    return m
  }, [plan])

  // Suchen und Filtern auf dem gespeicherten Stand – so verschwindet eine Zeile nicht, während man sie bearbeitet
  const ql = q.trim().toLowerCase()
  const pass = (r: PartRow) => (!ql || [r.ref, r.value, r.footprint, r.lcsc, r.mpn, r.manufacturer, ...Object.values(r.props)].some(t => t.toLowerCase().includes(ql)))
    && (!chips.size || [...chips].some(c => c === 'nolcsc' ? lacksLcsc(r) : c === 'dnp' ? r.dnp : r.conflicts.length > 0))
  const visible = rows.filter((_, i) => pass(base[i]))
  const cache = useRef(new Map<string, Disp>())
  const disp = useMemo(() => {
    const list: Disp[] = merge
      ? groupRows(visible).map(g => ({ id: g.refs[0], refs: g.refs, rows: g.rows, mixed: g.mixed }))
      : visible.map(r => ({ id: r.ref, refs: [r.ref], rows: [r], mixed: [] }))
    const txt = (d: Disp, k: Col) => k === 'ref' ? d.refs[0] : d.mixed.includes(k) ? '' : fieldText(d.rows[0], k)
    list.sort((a, b) => sort.dir * natural(txt(a, sort.k), txt(b, sort.k)) || natural(a.refs[0], b.refs[0]))
    // unveränderte Zeilen behalten ihr Objekt, damit memo nur geänderte Zeilen neu zeichnet
    const next = new Map<string, Disp>()
    const out = list.map(d => {
      const p = cache.current.get(d.id)
      const keep = p && p.rows.length === d.rows.length && p.rows.every((x, i) => x === d.rows[i]) && p.mixed.join() === d.mixed.join() ? p : d
      next.set(d.id, keep); return keep
    })
    cache.current = next
    return out
  }, [merge, sort, rows, ql, chips, base]) // eslint-disable-line react-hooks/exhaustive-deps
  const dispRef = useRef(disp); dispRef.current = disp

  const edit = useCallback((refs: string[], k: FieldKey, v: string | boolean) => {
    setMsg('')
    // Der Entwurf steht sofort in draftRef, nicht erst nach dem nächsten Zeichnen: Schließen und Übernehmen lesen ihn im selben Augenblick
    const n = { ...draftRef.current }
    for (const ref of refs) {
      const r = baseRef.current.get(ref)
      if (!r) continue
      const e: Entry = { ...(n[ref] ?? {}) }
      if (same(r, k, v) && !uneven(r, k)) delete e[k]; else e[k] = v
      if (Object.keys(e).length) n[ref] = e; else delete n[ref]
    }
    draftRef.current = n; setDraft(n)
  }, [])
  const colsRef = useRef(cols); colsRef.current = cols
  // Strg+V: Zeilen nach unten, Tabulatoren nach rechts (wie aus einer Tabellenkalkulation kopiert)
  const paste = useCallback((r: number, k: FieldKey, lines: string[]) => {
    const ds = dispRef.current, cs = colsRef.current, c0 = cs.indexOf(k)
    lines.forEach((line, j) => {
      const d = ds[r + j]
      if (d) line.split('\t').forEach((t, c) => { const col = cs[c0 + c]; if (col) edit(d.refs, col, col === 'dnp' ? DNP_YES.test(t.trim()) : t) })
    })
    const over = r + lines.length - ds.length
    if (over > 0) setMsg(`${over} ${over === 1 ? 'Zeile' : 'Zeilen'} aus der Zwischenablage hatten keinen Platz mehr.`)
  }, [edit])
  const anchor = useRef<number | null>(null)
  const pick = useCallback((i: number, range: boolean, toggle: boolean) => {
    const ds = dispRef.current, d = ds[i], from = anchor.current
    if (!d) return
    setSel(prev => {
      if (range && from !== null) {
        const refs = ds.slice(Math.min(from, i), Math.max(from, i) + 1).flatMap(x => x.refs)
        return new Set(toggle ? [...prev, ...refs] : refs)
      }
      if (toggle) { const n = new Set(prev), all = d.refs.every(x => n.has(x)); for (const x of d.refs) { if (all) n.delete(x); else n.add(x) } return n }
      return new Set(d.refs)
    })
    if (!range) anchor.current = i
  }, [])

  // Mit Vorauswahl: zur ersten gewählten Zeile springen, ggf. in die gewünschte Spalte
  useEffect(() => {
    const i = dispRef.current.findIndex(d => d.refs.some(x => sel.has(x)))
    if (i < 0) return
    tableRef.current?.querySelectorAll('tbody tr')[i]?.scrollIntoView({ block: 'center' })
    if (focus && focus !== 'dnp') tableRef.current?.querySelector<HTMLInputElement>(`input[data-r="${i}"][data-c="${CSS.escape(focus)}"]`)?.focus()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const selRefs = useMemo(() => disp.flatMap(d => d.refs).filter(x => sel.has(x)), [disp, sel])
  const uneq = selRefs.map(x => baseBy.get(x)).filter((r): r is PartRow => !!r && r.conflicts.length > 0)
  // Angaben nur auf einer Seite (z. B. LCSC-Nummer nur im Schaltplan – Stückliste und Bestellampel lesen die Platine)
  const halves = selRefs.map(x => baseBy.get(x)).filter((r): r is PartRow => !!r && Object.keys(r.oneSided).length > 0)
  const lcscRefs = selRefs.filter(x => /^C\d+$/i.test(rowsBy.get(x)?.lcsc.trim() ?? ''))
  const hasDraft = Object.keys(draft).length > 0
  const allOn = disp.length > 0 && disp.every(d => d.refs.every(x => sel.has(x)))
  const someOn = !allOn && selRefs.length > 0
  const positions = useMemo(() => positionCount(rows), [rows])
  const total = { parts: rows.length, pos: positions, dnp: rows.filter(r => r.dnp).length }

  const tryClose = () => { typed.flush(); if (Object.keys(draftRef.current).length) setMsg('Erst übernehmen oder verwerfen.'); else onClose() }
  // Tasten des Dialogs: Escape schließt (oder mahnt), Strg+A wählt alle sichtbaren Zeilen, Strg+Z bleibt hier
  const dlgKey = (e: { key: string; ctrlKey: boolean; metaKey: boolean; target: EventTarget | null; preventDefault(): void }) => {
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), free = !e.target || !typing(e.target)
    if (e.key === 'Escape') { e.preventDefault(); tryClose() }
    else if (ctrl && k === 'a' && free) { e.preventDefault(); setSel(new Set(dispRef.current.flatMap(d => d.refs))) }
    else if (ctrl && k === 'z' && free) e.preventDefault()
  }
  const keyRef = useRef(dlgKey); keyRef.current = dlgKey
  // Der Fokus gehört in den Dialog: Nimmt ihn kein Feld (Vorauswahl ohne Spalte), bekommt ihn der Dialog selbst – sonst
  // bleibt er am Knopf dahinter, und Entf, R, X oder Strg+Z wirken auf den Schaltplan. Tasten, die trotzdem außerhalb
  // ankommen (etwa nach einem Klick auf den Hintergrund), fängt der Dialog vor Schaltplan und Layout ab.
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    if (!root.contains(document.activeElement)) root.focus({ preventScroll: true })
    const k = (e: KeyboardEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null
      // im Dialog selbst, in einem anderen Fenster (Hilfe, Dialog darüber) oder in einem Eingabefeld: dort bleibt die Taste
      if (e.defaultPrevented || (t && (root.contains(t) || typing(t) || t.closest('.dlgback, [role="dialog"]')))) return
      e.stopPropagation()
      keyRef.current(e)
      if (!document.activeElement || document.activeElement === document.body) root.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [])
  const setNow = () => { if (setK.startsWith('__') || !selRefs.length) return; edit(selRefs, setK as FieldKey, setV) }
  const addField = () => {
    const n = newName.trim()
    if (!n) return
    if (isHiddenProp(n)) { setMsg(`„${n}" ist ein festes Feld – dafür gibt es eine eigene Spalte.`); return }
    setExtra(x => x.includes(n) ? x : [...x, n]); setSetK(`prop:${n}`); setNewName('')
  }
  const align = (side: 'sch' | 'pcb') => {
    for (const r of uneq) for (const k of r.conflicts) { const v = (side === 'sch' ? r.sch : r.pcb)[k] ?? ''; edit([r.ref], k, k === 'dnp' ? v === '1' : v) }
  }
  /** Fehlende Seite ergänzen: den Wert der Seite, die ihn hat, als Entwurf eintragen – beim Übernehmen steht er auf beiden. */
  const fillUp = () => {
    for (const r of halves) for (const [k, s] of Object.entries(r.oneSided) as [FieldKey, 'sch' | 'pcb'][]) edit([r.ref], k, (s === 'sch' ? r.sch : r.pcb)[k] ?? '')
  }
  // Hersteller-Teilenummer und Hersteller von der LCSC-Teileseite – füllt nur den Entwurf
  const fetchLcsc = async () => {
    const byCode = new Map<string, string[]>()
    for (const x of lcscRefs) { const c = rowsBy.get(x)!.lcsc.trim().toUpperCase(); byCode.set(c, [...(byCode.get(c) ?? []), x]) }
    const codes = [...byCode.keys()]
    let failed = 0, filled = 0, why = ''
    for (let i = 0; i < codes.length && !why; i++) {
      setBusy(`Frage LCSC ab … ${i + 1} / ${codes.length} (${LCSC_HINT})`)
      try {
        const p = (await lcscPart(codes[i])).part
        if (!alive.current) return
        if (!p) { failed++; continue }
        const refs = byCode.get(codes[i])!
        if (p.mpn) edit(refs, 'mpn', p.mpn)
        if (p.manufacturer) edit(refs, 'manufacturer', p.manufacturer)
        filled += refs.length
      } catch (e) { failed++; if (/ausgeschaltet/.test(errText(e))) why = errText(e) }
    }
    if (!alive.current) return
    setBusy('')
    if (why) { setMsg(`${why}. ${filled ? `Eingetragen für ${filled} ${filled === 1 ? 'Bauteil' : 'Bauteile'}, der Rest ist nicht abgefragt.` : 'Nichts abgefragt.'}`); return }
    setMsg(`LCSC-Daten für ${filled} ${filled === 1 ? 'Bauteil' : 'Bauteile'} in den Entwurf eingetragen${failed ? ` – ${failed} ${failed === 1 ? 'Nummer' : 'Nummern'} ohne Antwort, Verbindung oder Nummer prüfen` : ''}.`)
  }
  // Übernehmen: Footprints für den Bauform-Tausch laden, dann auf dem AKTUELLEN Stand neu planen und anwenden
  const apply = async () => {
    if (busy) return
    typed.flush()
    const ed = draftEdits(draftRef.current)
    const ids = [...new Set(planFieldEdits(boardRef.current, ed).swaps.map(w => w.to))]
    const fps = new Map<string, Footprint>()
    if (ids.length) {
      setBusy('Lade Footprints …')
      for (const id of ids) { const f = boardRef.current.schematic?.footprints?.[id] ?? await loadFootprint(id); if (f) fps.set(id, f) }
      if (!alive.current) return
      setBusy('')
    }
    const b = boardRef.current, p = planFieldEdits(b, ed, fps), res = applyFieldEdits(b, p, fps)
    if (!res.applied) { setMsg('Nichts zu übernehmen – die Werte stehen schon so da.'); return }
    // neue Bauform = neue Pads: Kupferflächen gleich neu füllen (wie der Assistent), sonst überlappt die alte Füllung
    let nb = res.board
    if (p.swaps.some(w => w.onBoard) && nb.pours?.length) { try { nb = refillZones(nb).board } catch { /* alte Füllung behalten – die Regelprüfung zeigt es */ } }
    onApply(nb, [`${res.applied} ${res.applied === 1 ? 'Änderung' : 'Änderungen'} übernommen – Strg+Z im Schaltplan oder Layout nimmt sie in einem Schritt zurück.`, ...res.notes].join(' '))
  }

  const lines = planLines(plan)
  const invalid = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const x of plan.invalid) m.set(x.why, [...(m.get(x.why) ?? []), x.ref])
    return [...m].map(([why, refs]) => `${refRange([...new Set(refs)])}: ${why} – wird nicht übernommen.`)
  }, [plan])
  const sortBy = (k: Col) => setSort(s => s.k === k ? { k, dir: s.dir === 1 ? -1 : 1 } : { k, dir: 1 })
  const marks = (refs: string[]) => {
    const ch = new Set<string>(), bad: string[] = []
    for (const x of refs) { for (const k of Object.keys(draft[x] ?? {})) ch.add(k); for (const [k, w] of badBy.get(x) ?? []) bad.push(k + '\t' + w) }
    return { changed: [...ch].sort().join('\n'), bad: bad.sort().join('\n') }
  }

  return <Modal onClose={tryClose}>
    <div className="dlg fields" data-help="sch-fields" ref={rootRef} tabIndex={-1} onKeyDown={e => {
      e.stopPropagation() // Entf, Strg+Z & Co. sollen nicht im Schaltplan oder Layout landen
      dlgKey(e)
    }}>
      <h2>Bauteiltabelle <small>{total.parts} Bauteile · {total.pos} Positionen · {total.dnp} nicht bestückt</small></h2>
      <div className="fieldhead">
        <input className="search" placeholder="Suchen (Bezeichner, Wert, Footprint, Nummer) …" value={q} onChange={e => setQ(e.target.value)} autoFocus={!select?.length} />
        <label><input type="checkbox" checked={merge} onChange={e => setMerge(e.target.checked)} />Gleiche zusammenfassen (Wert + Footprint)</label>
        {FILTERS.map(([f, label]) => <button key={f} className={'chip' + (chips.has(f) ? ' on' : '')}
          onClick={() => setChips(s => { const n = new Set(s); if (n.has(f)) n.delete(f); else n.add(f); return n })}>{label}</button>)}
        {visible.length < rows.length && <span className="hint">{visible.length} von {rows.length} sichtbar</span>}
      </div>
      <div className="fieldbar">
        <span>{selRefs.length ? `Für ${selRefs.length === 1 ? 'das gewählte Bauteil' : `die ${selRefs.length} gewählten Bauteile`}:` : 'Zeilen wählen (Klick, Umschalt/Strg+Klick, Strg+A), dann für alle auf einmal:'}</span>
        <select value={setK} onChange={e => setSetK(e.target.value)}>
          {SET_FIELDS.map(k => <option key={k} value={k}>{fieldLabel(k)}</option>)}
          {custom.map(k => <option key={k} value={`prop:${k}`}>{k}</option>)}
          <option value="__new">+ neues Feld …</option>
        </select>
        {setK === '__new'
          ? <><input placeholder="Name des neuen Feldes" value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addField() }} />
            <button disabled={!newName.trim()} onClick={addField}>Spalte anlegen</button></>
          : <><input placeholder={setK === 'footprint' ? 'Bibliothek:Name' : setK === 'lcsc' ? 'z. B. C25804' : setK === 'value' ? 'z. B. 10k' : 'leer = löschen'} list={setK === 'footprint' ? 'fieldfps' : undefined}
            value={setV} onChange={e => setSetV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') setNow() }} />
            <button disabled={!selRefs.length} onClick={setNow}>Setzen</button></>}
        <span className="sep" />
        <button disabled={!selRefs.length} onClick={() => edit(selRefs, 'dnp', true)}>Nicht bestücken</button>
        <button disabled={!selRefs.length} onClick={() => edit(selRefs, 'dnp', false)}>Wieder bestücken</button>
        <span className="sep" />
        <button disabled={!lcscRefs.length || !!busy} onClick={fetchLcsc} title={`Hersteller-Teilenummer und Hersteller zur LCSC-Nummer der gewählten Bauteile eintragen – ${LCSC_HINT}`}>LCSC-Daten holen</button>
        {uneq.length > 0 && <><span className="sep" /><span>Angleichen ({uneq.length}):</span>
          <button onClick={() => align('sch')} title="Abweichende Angaben der gewählten Bauteile: der Schaltplan gilt, die Platine zieht nach">Schaltplan gilt</button>
          <button onClick={() => align('pcb')} title="Abweichende Angaben der gewählten Bauteile: die Platine gilt, der Schaltplan zieht nach">Platine gilt</button></>}
        {halves.length > 0 && <><span className="sep" /><button onClick={fillUp} title="Angaben der gewählten Bauteile, die nur im Schaltplan oder nur auf der Platine stehen (etwa die LCSC-Nummer), auf der anderen Seite eintragen">Fehlende Seite ergänzen ({halves.length})</button></>}
      </div>
      <div className="fieldscroll">
        <table className="tbl fieldtbl" ref={tableRef}>
          <thead><tr>
            <th><Check on={allOn} mixed={someOn} title="alle sichtbaren wählen" onChange={v => setSel(v ? new Set(disp.flatMap(d => d.refs)) : new Set())} /></th>
            {(['ref', ...cols] as Col[]).map(k => <th key={k} onClick={() => sortBy(k)} title={k === 'footprint' ? `Sortieren – ${LIB_HINT}` : 'Sortieren (nochmal klicken: umgekehrt)'}>
              {k === 'ref' ? 'Bezeichner' : fieldLabel(k)}{sort.k === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</th>)}
            <th className="nosort">Ort</th>
          </tr></thead>
          <tbody>{disp.map((d, i) => {
            const m = marks(d.refs), n = d.refs.filter(x => sel.has(x)).length
            return <Row key={d.id} d={d} r={i} on={n === d.refs.length} part={n > 0 && n < d.refs.length} cols={cols} changed={m.changed} bad={m.bad}
              known={known} hasSch={hasSch} hasPcb={hasPcb} onPick={pick} onEdit={edit} onPaste={paste} />
          })}</tbody>
        </table>
        {!disp.length && <p className="hint fieldempty">{base.length ? 'Keine Zeile passt zu Suche und Filter.' : 'Noch keine Bauteile – erst im Schaltplan Bauteile setzen oder eine Platine laden.'}</p>}
      </div>
      <datalist id="fieldfps">{fpIds.map(id => <option key={id} value={id} />)}</datalist>
      <div className="fieldfoot">
        <div className="sum">
          {lines.length ? lines.map((l, i) => <div key={i}>{i === 0 ? <b>{l}</b> : l}</div>)
            : <div>Noch keine Änderungen. Zelle anklicken und tippen – Enter oder Verlassen trägt ein; geänderte Zellen sind hinterlegt. Gruppenzeilen ändern alle Bezeichner der Gruppe.</div>}
          {plan.changes.length > 0 && <details><summary>Einzeln ansehen</summary>{plan.changes.map((c, i) => <div key={i}>{changeText(c)}</div>)}</details>}
          {invalid.map((l, i) => <div key={i} className="err">{l}</div>)}
          {msg && <div className="warn">{msg}</div>}
          {busy && <div>{busy}</div>}
        </div>
        <div className="dlgbtns">
          <button onClick={tryClose}>Schließen</button>
          <button disabled={!hasDraft || !!busy} onClick={() => { draftRef.current = {}; setDraft({}); setMsg('') }}>Verwerfen</button>
          <button className="primary" disabled={!count || !!busy} onClick={apply}>{busy === 'Lade Footprints …' ? busy : `Übernehmen (${count})`}</button>
        </div>
      </div>
    </div>
  </Modal>
}
