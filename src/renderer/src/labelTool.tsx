// Beschriftung direkt auf der Platine bearbeiten (Texte, Bezeichner, Logos) und Ecken der Platine runden wie im CAD.
// Beide Werkzeuge arbeiten im Auswahlmodus des Layouts; jede Änderung ist ein Rückgängig-Schritt.
import { useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Board, Vec2 } from '@core/model'
import { textStrokes } from '@core/export/strokeFont'
import {
  allLabels, arrangeRefs, boxCenter, flipLabels, labelAt, labelBox, labelLayer, labelLocked, labelsInRect, labelText, logoParts, moveLabels,
  removeLabels, rotateLabels, sameLabel, scaleLabels, setLabelKind, setLabelLock, setLabelRotation, setLabelSide, setLogoWidth, setTextProps, unionBox, type Label
} from '@core/edit/labels'
import { bodyBoxes, partBodies } from '@core/edit/labelList'
import { classify } from '@core/packages'
import { arcMiddle, boardCornerAt, contourCorners, cornerByTip, cornerRef, cornersMaxR, radiusFromDrag, roundCornersAt, type CornerRef } from '@core/edit/fillet'
import { SILK_MIN } from '@core/edit/finish'
import { toScreen, type View } from './viewXform'
import { P } from './palette'
import { fmt } from './util'
import { grabFocus } from './sketchMode'
import { readRadius } from './radiusInput'
import './labelTool.css'

interface Common {
  board: Board; commit(b: Board): void; setMsg(m: string): void
  view: RefObject<View>; canvas: RefObject<HTMLCanvasElement | null>; requestDraw(): void; snapG(p: Vec2): Vec2; grid: number
}
const screenOf = (c: Common, p: Vec2) => { const cv = c.canvas.current, v = c.view.current; return cv && v ? toScreen(v, p, cv.clientWidth, cv.clientHeight) : { x: 0, y: 0 } }
const r2 = (n: number) => Math.round(n * 100) / 100

// ======================================================================================================
// Beschriftung
// ======================================================================================================
export function useLabels(c: Common & { vis(layer: string): boolean; onSelect(): void; xy(p: Vec2, set: (q: Vec2) => void): ReactNode }) {
  const { board } = c
  const [sel, setSelRaw] = useState<Label[]>([])
  const [edit, setEdit] = useState<{ kind: 'text' | 'angle'; at: Vec2; value: string } | null>(null)
  const editDone = useRef<Vec2 | null>(null)
  const drag = useRef<{ mode: 'move' | 'scale'; start: Vec2; cur: Vec2; center: Vec2; moved: boolean } | null>(null)
  const valid = sel.filter(l => !!labelBox(board, l))
  const setSel = (s: Label[]) => { setSelRaw(s); if (s.length) c.onSelect() }
  const px = () => 1 / (c.view.current?.s ?? 10)
  const handleAt = (p: Vec2) => {
    const u = valid.length ? unionBox(board, valid) : null
    return !!u && Math.hypot(p.x - u.maxX, p.y - u.maxY) <= 7 * px()
  }
  const locked = valid.some(l => labelLocked(board, l))
  /** Vorschau während des Ziehens */
  const preview = (b: Board): Board => {
    const d = drag.current; if (!d || !d.moved) return b
    if (d.mode === 'move') { const s = c.snapG({ x: d.cur.x - d.start.x, y: d.cur.y - d.start.y }); return moveLabels(b, valid, s) }
    return scaleLabels(b, valid, scaleOf(d))
  }
  const scaleOf = (d: NonNullable<typeof drag.current>) => {
    const r0 = Math.hypot(d.start.x - d.center.x, d.start.y - d.center.y) || 1, r1 = Math.hypot(d.cur.x - d.center.x, d.cur.y - d.center.y)
    return Math.max(0.1, r1 / r0)
  }

  const down = (p: Vec2, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean => {
    if (valid.length && handleAt(p) && !locked) { const u = unionBox(board, valid)!; drag.current = { mode: 'scale', start: p, cur: p, center: boxCenter(u), moved: false }; return true }
    const l = labelAt(board, p, 2 * px(), c.vis)
    if (!l) { if (!e.shiftKey && valid.length) setSelRaw([]); return false }
    if (e.shiftKey || e.ctrlKey || e.metaKey) setSel(valid.some(x => sameLabel(x, l)) ? valid.filter(x => !sameLabel(x, l)) : [...valid, l])
    else if (!valid.some(x => sameLabel(x, l))) setSel([l])
    drag.current = { mode: 'move', start: p, cur: p, center: p, moved: false }
    return true
  }
  const move = (p: Vec2, sx: number): boolean => {
    const d = drag.current; if (!d) return false
    d.cur = p
    if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) / px() > 3) d.moved = true
    if (d.moved && d.mode === 'scale') { const t = valid.map(l => labelText(board, l)).find(Boolean); c.setMsg(`Größe × ${fmt(scaleOf(d), 2)}${t ? ` → Höhe ${fmt(t.size * scaleOf(d), 2)} mm` : ''}`) }
    void sx
    return true
  }
  const up = (): boolean => {
    const d = drag.current; drag.current = null
    if (!d) return false
    if (d.moved) {
      if (locked) c.setMsg('Gesperrt – erst rechts die Sperre aufheben.')
      else { const nb = preview2(d); if (nb !== board) c.commit(nb) }
    }
    return true
  }
  const preview2 = (d: NonNullable<typeof drag.current>) => d.mode === 'move' ? moveLabels(board, valid, c.snapG({ x: d.cur.x - d.start.x, y: d.cur.y - d.start.y })) : scaleLabels(board, valid, scaleOf(d))
  /** touch: nach links aufgezogen – dann zählt auch, was der Rahmen nur berührt */
  const rectSelect = (a: Vec2, b: Vec2, add: boolean, touch = false) => {
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y)
    const got = touch ? allLabels(board, c.vis).filter(l => { const k = labelBox(board, l); return !!k && k.minX <= x1 && k.maxX >= x0 && k.minY <= y1 && k.maxY >= y0 }) : labelsInRect(board, a, b, c.vis); if (got.length || !add) setSelRaw(add ? [...valid, ...got.filter(g => !valid.some(x => sameLabel(x, g)))] : got) }
  const clear = () => { setSelRaw([]); setEdit(null) }
  const apply = (fn: (b: Board, ls: Label[]) => Board, what?: string) => { if (!valid.length) return; const nb = fn(board, valid); if (nb !== board) { c.commit(nb); if (what) c.setMsg(what) } else if (locked) c.setMsg('Gesperrt – erst rechts die Sperre aufheben.') }
  const startText = () => {
    const l = valid.length === 1 ? valid[0] : null, t = l && labelText(board, l)
    if (!l || !t) return false
    if (l.k === 'ref') { c.setMsg('Den Bezeichner selbst änderst du am Bauteil (rechts „Bezeichner") – hier nur Lage, Größe und Platz.'); return true }
    setEdit({ kind: 'text', at: boxCenter(labelBox(board, l)!), value: t.text }); return true
  }
  const startAngle = () => {
    if (!valid.length) return
    const t = labelText(board, valid[0]), rot = t ? t.rot : valid[0].k === 'logo' ? board.logos?.[valid[0].id]?.rot ?? 0 : 0
    setEdit({ kind: 'angle', at: boxCenter(unionBox(board, valid)!), value: String(r2(rot)).replace('.', ',') })
  }
  const dbl = (p: Vec2): boolean => {
    const l = labelAt(board, p, 2 * px(), c.vis); if (!l) return false
    setSelRaw([l]); setTimeout(() => { const t = labelText(board, l); if (l.k === 'text' && t) setEdit({ kind: 'text', at: boxCenter(labelBox(board, l)!), value: t.text }); else if (l.k === 'ref') c.setMsg('Den Bezeichner selbst änderst du am Bauteil – hier nur Lage, Größe und Platz.') })
    return true
  }
  /** Tasten im Auswahlmodus; true = verbraucht */
  const key = (k: string, e: { shiftKey: boolean }): boolean => {
    if (!valid.length) return false
    const step = e.shiftKey ? 1 : Math.max(c.grid, 0.05)
    const arrows: Record<string, Vec2> = { arrowleft: { x: -step, y: 0 }, arrowright: { x: step, y: 0 }, arrowup: { x: 0, y: -step }, arrowdown: { x: 0, y: step } }
    if (arrows[k]) { apply((b, ls) => moveLabels(b, ls, arrows[k])); return true }
    if (k === 'r' && e.shiftKey) { startAngle(); return true }
    if (k === 'r') { apply((b, ls) => rotateLabels(b, ls, 90)); return true }
    if (k === 'w') { apply(flipLabels, 'Seite gewechselt – auf der Unterseite gespiegelt, damit es von unten lesbar ist.'); return true }
    if (k === 'delete' || k === 'backspace') { const nb = removeLabels(board, valid); if (nb !== board) { c.commit(nb); setSelRaw([]) } else c.setMsg('Gesperrt – erst die Sperre aufheben.'); return true }
    if (k === 'enter' || k === 'f2') return startText()
    if (k === 'escape') { clear(); return true }
    return false
  }

  const draw = (ctx: CanvasRenderingContext2D, p: number) => {
    if (!valid.length) return
    const d = drag.current, pv = d?.moved ? preview(board) : board
    ctx.save()
    // Vorschau der Striche beim Ziehen
    if (d?.moved) {
      ctx.strokeStyle = P.hi; ctx.globalAlpha = 0.9; ctx.lineCap = 'round'
      for (const l of valid) {
        const t = labelText(pv, l)
        if (t) { const s = textStrokes(t); ctx.lineWidth = s.areas.length ? p : Math.max(s.width, p); for (const ln of [...s.lines, ...s.areas]) { ctx.beginPath(); ln.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke() } }
        else if (l.k === 'logo') for (const g of logoParts(pv, l.id)) if (g.shape.t === 'line') { ctx.lineWidth = Math.max(g.shape.w, p); ctx.beginPath(); ctx.moveTo(g.shape.a.x, g.shape.a.y); ctx.lineTo(g.shape.b.x, g.shape.b.y); ctx.stroke() }
      }
    }
    ctx.globalAlpha = 1; ctx.lineWidth = 1.2 * p
    for (const l of valid) {
      const x = labelBox(pv, l); if (!x) continue
      ctx.strokeStyle = labelLocked(board, l) ? P.lock : P.glow; ctx.setLineDash([4 * p, 3 * p])
      ctx.strokeRect(x.minX - 2 * p, x.minY - 2 * p, x.maxX - x.minX + 4 * p, x.maxY - x.minY + 4 * p)
    }
    ctx.setLineDash([])
    // Griff zum Größe ändern (unten rechts), Anker in der Mitte
    const u = unionBox(pv, valid)
    if (u && !locked) {
      ctx.fillStyle = P.hi; ctx.strokeStyle = P.bg; ctx.lineWidth = p
      ctx.fillRect(u.maxX - 4 * p, u.maxY - 4 * p, 8 * p, 8 * p); ctx.strokeRect(u.maxX - 4 * p, u.maxY - 4 * p, 8 * p, 8 * p)
    }
    ctx.restore()
  }
  const hover = (p: Vec2) => valid.length && handleAt(p) ? 'nwse-resize' : labelAt(board, p, 2 * px(), c.vis) ? 'move' : ''

  // Enter und Esc nehmen das Feld weg, und das meldet noch „Fokus verloren": Jede Eingabe zählt nur einmal, Verworfenes gar nicht
  const finishEdit = (keep = true) => {
    if (!edit || editDone.current === edit.at) return
    editDone.current = edit.at
    if (!keep) { setEdit(null); return }
    if (edit.kind === 'text') { if (edit.value.trim()) apply((b, ls) => setTextProps(b, ls, { text: edit.value })) }
    else { const a = parseFloat(edit.value.replace(',', '.')); if (Number.isFinite(a)) apply((b, ls) => setLabelRotation(b, ls, a), `Gedreht auf ${fmt(a, 1)}°.`) }
    setEdit(null)
  }
  const es = edit ? screenOf(c, edit.at) : null
  const overlay: ReactNode = edit && es ? (
    <input className={'skedit' + (edit.kind === 'text' ? ' text' : '')} style={{ left: es.x - 70, top: es.y - 14 }} value={edit.value}
      placeholder={edit.kind === 'angle' ? 'Winkel in °' : 'Text …'}
      ref={el => { if (el && !el.dataset.f) { el.dataset.f = '1'; grabFocus(el, true) } }}
      onChange={e => setEdit({ ...edit, value: e.target.value })}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') finishEdit(); else if (e.key === 'Escape') finishEdit(false) }} onBlur={() => finishEdit()} />
  ) : null

  // ---------- Eigenschaften ----------
  const texts = valid.map(l => labelText(board, l)).filter((t): t is NonNullable<typeof t> => !!t)
  const logos = valid.filter(l => l.k === 'logo').map(l => board.logos?.[(l as { id: string }).id]).filter(Boolean)
  const same = <T,>(xs: T[]) => xs.length && xs.every(x => x === xs[0]) ? xs[0] : undefined
  const layers = valid.map(l => labelLayer(board, l) ?? '')
  const side = same(layers.map(l => l.startsWith('B.') ? 'bottom' : 'top'))
  const kind = same(layers.map(l => l.endsWith('.Cu') ? 'Cu' : l.endsWith('Mask') ? 'Mask' : 'SilkS'))
  const rot = same([...texts.map(t => r2(t.rot)), ...logos.map(g => r2(g!.rot))])
  const numIn = (v: number | undefined, set: (n: number) => void, min: number, step: number, title?: string) => (
    <input type="number" title={title} min={min} step={step} placeholder={v === undefined ? 'gemischt' : undefined} value={v === undefined ? '' : r2(v)}
      onChange={e => { const n = parseFloat(e.target.value); if (Number.isFinite(n) && n >= min) set(n) }} />
  )
  // „gemischt" ist nur eine Anzeige, keine Wahl – sonst entstünde eine Lage oder Seite ohne Namen
  const pick = <T extends string>(set: (v: T) => void) => (e: { target: { value: string } }) => { if (e.target.value) set(e.target.value as T) }
  const mixed = <option value="" disabled>gemischt</option>
  const one = valid.length === 1 ? valid[0] : null
  const panel: ReactNode = valid.length ? (
    <div className="netclass labelprops">
      <div className="row"><b>{valid.length === 1 ? (one!.k === 'logo' ? `Logo ${board.logos?.[one!.id]?.name ?? ''}` : one!.k === 'ref' ? `Bezeichner ${board.footprints[one!.fp]?.ref}` : 'Text') : `${valid.length} Beschriftungen`}</b></div>
      {one?.k === 'text' && texts[0] && <textarea rows={Math.min(4, texts[0].text.split('\n').length)} value={texts[0].text} onChange={e => apply((b, ls) => setTextProps(b, ls, { text: e.target.value }))} />}
      {one && (() => { const t = labelText(board, one), p = t ? t.at : boxCenter(labelBox(board, one)!); return <label className="field" title={t ? 'Ankerpunkt des Texts (bei Ausrichtung Mitte die Mitte)' : 'Mitte des Logos'}><span>Position X / Y</span>{c.xy(p, q => apply((b, ls) => moveLabels(b, ls, { x: q.x - p.x, y: q.y - p.y })))}</label> })()}
      {texts.length > 0 && <label className="field" title="Höhe der Großbuchstaben"><span>Höhe / Strich</span><span className="pair">
        {numIn(same(texts.map(t => r2(t.size))), size => apply((b, ls) => setTextProps(b, ls.filter(l => l.k !== 'logo'), { size })), 0.3, 0.1)}
        {numIn(same(texts.map(t => r2(t.thickness))), thickness => apply((b, ls) => setTextProps(b, ls.filter(l => l.k !== 'logo'), { thickness })), 0.08, 0.01, 'Strichstärke')}<em>mm</em></span></label>}
      {texts.some(t => t.layer.endsWith('SilkS') && (t.size < SILK_MIN.height || t.thickness < SILK_MIN.width)) && <div className="advice">Unter {fmt(SILK_MIN.height, 1)} mm Höhe oder {fmt(SILK_MIN.width, 2)} mm Strich wird der Druck bei vielen Fertigern unleserlich.</div>}
      {logos.length > 0 && <label className="field"><span>Logo-Breite</span><span className="pair">{numIn(same(logos.map(g => r2(g!.width))), w => apply((b, ls) => setLogoWidth(b, ls, w)), 1, 0.5)}<em>mm</em></span></label>}
      <label className="field" title="Freier Winkel; R dreht um 90°, Umschalt+R fragt den Winkel ab"><span>Drehung</span><span className="pair">{numIn(rot, a => apply((b, ls) => setLabelRotation(b, ls, a)), -360, 1)}<em>°</em></span></label>
      <label className="field" title="W wechselt die Seite"><span>Seite</span><select value={side ?? ''} onChange={pick<'top' | 'bottom'>(v => apply((b, ls) => setLabelSide(b, ls, v)))}>
        {!side && mixed}<option value="top">oben</option><option value="bottom">unten (gespiegelt)</option></select></label>
      <label className="field" title="Kupfer: Schrift aus Kupfer; Lötstopp frei: Kupfer bzw. Platine schaut durch"><span>Lage</span><select value={kind ?? ''} onChange={pick<'SilkS' | 'Cu' | 'Mask'>(v => apply((b, ls) => setLabelKind(b, ls, v)))}>
        {!kind && mixed}<option value="SilkS">Bestückungsdruck</option><option value="Cu">Kupfer</option><option value="Mask">Lötstopp frei</option></select></label>
      {texts.length > 0 && <label className="field"><span>Ausrichtung</span><select value={same(texts.map(t => t.justify ?? 'center')) ?? ''} onChange={pick<'left' | 'center' | 'right'>(justify => apply((b, ls) => setTextProps(b, ls.filter(l => l.k !== 'logo'), { justify })))}>
        {!same(texts.map(t => t.justify ?? 'center')) && mixed}<option value="left">links</option><option value="center">Mitte</option><option value="right">rechts</option></select></label>}
      <label className="check" title="Gesperrtes lässt sich nicht verschieben, drehen oder löschen"><input type="checkbox" checked={locked} onChange={e => apply((b, ls) => setLabelLock(b, ls, e.target.checked))} /> gesperrt</label>
      <div className="row">
        <button onClick={() => { const nb = removeLabels(board, valid); if (nb !== board) { c.commit(nb); setSelRaw([]) } }} disabled={locked}>Löschen</button>
        {valid.some(l => l.k === 'ref') && <button title="Gewählte Bezeichner neben ihr Bauteil setzen, wo sie nichts überdecken" onClick={() => arrange(valid.filter(l => l.k === 'ref').map(l => (l as { fp: number }).fp))}>Neben Bauteil setzen</button>}
      </div>
      <div className="hint">Ziehen verschiebt, Pfeiltasten im Raster (Umschalt = 1 mm), Eckgriff ändert die Größe, R dreht, Umschalt+R freier Winkel, W Seite, Doppelklick ändert den Text, Entf löscht.</div>
    </div>
  ) : null
  const arrange = (only?: number[]) => {
    // auch fremde Bauteilkörper meiden: Darunter wäre die Schrift nach dem Bestücken nicht mehr zu lesen
    const r = arrangeRefs(board, only, bodyBoxes(partBodies(board, classify)))
    if (r.moved) c.commit(r.board)
    c.setMsg(r.moved ? `${r.moved} Bezeichner neben ihr Bauteil gesetzt${r.stuck.length ? `; ohne freien Platz: ${r.stuck.slice(0, 8).join(', ')}${r.stuck.length > 8 ? ' …' : ''}` : ''}. Strg+Z nimmt es zurück.` : r.stuck.length ? `Kein freier Platz für ${r.stuck.slice(0, 8).join(', ')}.` : 'Nichts zu ordnen.')
  }
  const selectAll = (only?: (l: Label) => boolean) => setSel(allLabels(board, c.vis).filter(l => !only || only(l)))
  return { sel: valid, setSel, clear, down, move, up, dbl, key, draw, hover, overlay, panel, arrange, rectSelect, selectAll, dragging: () => !!drag.current }
}

// ======================================================================================================
// Ecken runden
// ======================================================================================================
export function useCornerRound(c: Common & { radius: number; setRadius(r: number): void }) {
  const { board } = c
  /** ask: gerade angeklickte Ecke, Frage „nur diese / alle"; sel: gewählte Ecken der laufenden Rundung */
  const [ask, setAsk] = useState<CornerRef | null>(null)
  const [sel, setSel] = useState<CornerRef[] | null>(null)
  const [r, setR] = useState(c.radius)
  const [text, setText] = useState('')
  const drag = useRef<{ ref: CornerRef } | null>(null)
  const px = () => 1 / (c.view.current?.s ?? 10)
  const active = !!sel || !!ask
  const has = (list: CornerRef[], q: CornerRef) => list.some(x => x.loop === q.loop && Math.hypot(x.tip.x - q.tip.x, x.tip.y - q.tip.y) < 0.02)
  const hitAt = (p: Vec2): CornerRef | null => { const h = boardCornerAt(board, p, 9 * px()); return h ? cornerRef(board, h.loop, h.i) : null }
  const setRadius = (v: number) => { const m = sel ? cornersMaxR(board, sel) : Infinity; const x = Math.max(0, Math.min(v, m)); setR(x); setText(String(r2(x)).replace('.', ',')) }
  const tell = (n: number) => c.setMsg(`${n} ${n === 1 ? 'Ecke' : 'Ecken'} gewählt: Radius eintippen oder am Griff ziehen. Weitere Ecken anklicken, Strg+Klick wählt ab, Enter übernimmt, Esc bricht ab.`)
  const start = (refs: CornerRef[]) => {
    setAsk(null); setSel(refs)
    const first = cornerByTip(board, refs[0])
    const r0 = first?.kind === 'arc' ? first.radius ?? c.radius : c.radius
    const m = cornersMaxR(board, refs), x = Math.min(r0, m)
    setR(x); setText(String(r2(x)).replace('.', ','))
    tell(refs.length)
  }
  const allOf = (loop: number): CornerRef[] => contourCorners(board.outline[loop] ?? []).map(k => ({ loop, tip: { ...k.tip } }))
  const cancel = () => { setAsk(null); setSel(null); drag.current = null; c.setMsg('') }
  const confirm = () => {
    if (!sel?.length) { cancel(); return }
    const q = readRadius(text, cornersMaxR(board, sel))
    if ('why' in q) {
      // nicht still kürzen: den größten möglichen eintragen, übernommen wird erst mit dem nächsten Enter
      if (q.use !== undefined) { setR(q.use); setText(String(q.use).replace('.', ',')); c.setMsg(`R ${text.trim()} mm passt an ${sel.length === 1 ? 'dieser Ecke' : 'diesen Ecken'} nicht – ${fmt(q.use, 2)} mm ist das Höchste und jetzt eingetragen. Enter übernimmt.`) } else c.setMsg(q.why)
      return
    }
    const rad = q.r
    const res = roundCornersAt(board, sel, rad)
    if (res.done) c.commit(res.board)
    c.setRadius(rad)
    c.setMsg(res.done ? `${res.done} ${res.done === 1 ? 'Ecke' : 'Ecken'} mit R ${fmt(rad, 2)} mm ${rad < 0.005 ? 'wieder spitz gemacht' : 'gerundet'}${res.failed ? `, ${res.failed} übersprungen (${res.why ?? 'passt nicht'})` : ''}. Strg+Z nimmt es zurück.` : res.why ?? 'Nichts geändert.')
    setSel(null); setAsk(null)
  }
  /** Mausklick im Auswahlmodus; true = verbraucht */
  const down = (p: Vec2, e: { ctrlKey: boolean; metaKey: boolean }): boolean => {
    const hit = hitAt(p)
    if (sel) {
      if (!hit) return true   // laufende Rundung: Klick ins Leere tut nichts (wie im CAD), Enter oder Esc beendet
      if (e.ctrlKey || e.metaKey) { if (has(sel, hit)) { const rest = sel.filter(x => !has([x], hit)); setSel(rest.length ? rest : null); if (rest.length) tell(rest.length); else c.setMsg('Keine Ecke mehr gewählt.') } return true }
      if (!has(sel, hit)) { const next = [...sel, hit]; setSel(next); tell(next.length); const m = cornersMaxR(board, next); if (r > m) { setR(m); setText(String(r2(m)).replace('.', ',')) } }
      drag.current = { ref: hit }
      return true
    }
    if (!hit) return false
    setAsk(hit)
    return true
  }
  const move = (p: Vec2): boolean => {
    const d = drag.current; if (!d || !sel) return false
    // Radius aus der Bogenmitte unter dem Mauszeiger; die Kontur hat an dieser Ecke noch die alte Form
    const o = board.outline[d.ref.loop], k = cornerByTip(board, d.ref)
    if (!o || !k) return true
    const raw = radiusFromDrag(o, k, p), step = c.grid >= 0.5 ? c.grid : 0.1
    setRadius(Math.round(raw / step) * step)
    return true
  }
  const up = () => { if (!drag.current) return false; drag.current = null; return true }
  const key = (k: string): boolean => {
    if (!active) return false
    if (k === 'escape') { cancel(); return true }
    if (k === 'enter') { if (sel) confirm(); else if (ask) start([ask]); return true }
    return false
  }
  const previewBoard = (): Board | null => sel ? roundCornersAt(board, sel, r).board : null
  const draw = (ctx: CanvasRenderingContext2D, p: number, hover: Vec2 | null) => {
    ctx.save()
    // Ecke unter dem Mauszeiger zeigen, damit klar ist, dass sie anklickbar ist
    const h = hover && !drag.current ? hitAt(hover) : null
    const pv = previewBoard()
    if (pv) {
      ctx.strokeStyle = P.hi; ctx.lineWidth = 2 * p; ctx.setLineDash([5 * p, 3 * p])
      for (const loop of new Set(sel!.map(s => s.loop))) { const o = pv.outline[loop]; if (!o) continue; ctx.beginPath(); o.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.closePath(); ctx.stroke() }
      ctx.setLineDash([])
      // Griffe an den Bogenmitten der gewählten Ecken
      for (const s of sel!) {
        const o = board.outline[s.loop], k = cornerByTip(board, s); if (!o || !k) continue
        const m = arcMiddle(o, k, r)
        ctx.fillStyle = P.glow; ctx.strokeStyle = P.bg; ctx.lineWidth = p
        ctx.beginPath(); ctx.moveTo(m.x, m.y - 5 * p); ctx.lineTo(m.x + 5 * p, m.y); ctx.lineTo(m.x, m.y + 5 * p); ctx.lineTo(m.x - 5 * p, m.y); ctx.closePath(); ctx.fill(); ctx.stroke()
      }
    }
    if (active) for (const [loop, o] of board.outline.entries()) for (const k of contourCorners(o)) {
      const on = sel && has(sel, { loop, tip: k.tip })
      if (on) continue
      ctx.fillStyle = P.edge; ctx.globalAlpha = 0.8; ctx.beginPath(); ctx.arc(k.tip.x, k.tip.y, 3 * p, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1
    }
    const hl = h ?? ask
    if (hl) { ctx.strokeStyle = sel && has(sel, hl) ? P.danger : P.hi; ctx.lineWidth = 2 * p; ctx.beginPath(); ctx.arc(hl.tip.x, hl.tip.y, 6 * p, 0, Math.PI * 2); ctx.stroke() }
    ctx.restore()
  }
  const hover = (p: Vec2) => hitAt(p) ? (sel ? 'nwse-resize' : 'pointer') : ''

  // Frage und Maßfeld an der Ecke (Bildschirmkoordinaten)
  const at = ask ? screenOf(c, ask.tip) : sel?.length ? (() => { const s = sel[0], o = board.outline[s.loop], k = cornerByTip(board, s); return screenOf(c, o && k ? arcMiddle(o, k, r) : s.tip) })() : null
  const maxR = sel ? cornersMaxR(board, sel) : 0
  const badR = !!sel && 'why' in readRadius(text, maxR)
  // am rechten bzw. unteren Rand nach innen klappen, damit nichts unter dem Seitenfeld verschwindet
  const place = (q: Vec2, gap: number) => {
    const cv = c.canvas.current, W = cv?.clientWidth ?? 9999, H = cv?.clientHeight ?? 9999
    const fx = q.x > W - 320, fy = q.y > H - 70
    return { left: fx ? q.x - gap : q.x + gap, top: fy ? q.y - gap : q.y + gap, transform: `translate(${fx ? '-100%' : '0'}, ${fy ? '-100%' : '0'})` }
  }
  const overlay: ReactNode = at ? (ask && !sel ? (
    <div className="cornerask" style={place(at, 10)} onPointerDown={e => e.stopPropagation()}>
      <span>Ecke runden:</span>
      <button className="on" onClick={() => start([ask])} title="Enter">Nur diese Ecke</button>
      <button onClick={() => start(allOf(ask.loop))}>Alle Ecken{ask.loop ? ' des Ausschnitts' : ''}</button>
      <button onClick={cancel} title="Esc">✕</button>
    </div>
  ) : sel ? (
    <div className="cornerask dim" style={place(at, 14)} onPointerDown={e => e.stopPropagation()}>
      <span>R</span>
      <input value={text} aria-label="Radius in mm" aria-invalid={badR || undefined} className={badR ? 'bad' : undefined} ref={el => { if (el && !el.dataset.f) { el.dataset.f = '1'; grabFocus(el, true) } }}
        onChange={e => { setText(e.target.value); const v = parseFloat(e.target.value.replace(',', '.')); if (Number.isFinite(v) && v >= 0) setR(Math.min(v, maxR)) }}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') confirm(); else if (e.key === 'Escape') cancel() }} />
      <em>mm</em>
      <small>{sel.length} {sel.length === 1 ? 'Ecke' : 'Ecken'} · max. {fmt(Math.floor(maxR * 100) / 100, 2)}</small>
      <button className="on" onClick={confirm} title="Enter">✓</button>
      <button onClick={cancel} title="Esc">✕</button>
    </div>
  ) : null) : null
  return { active, down, move, up, key, draw, hover, overlay, cancel, startAt: (loop: number, i: number) => { const q = cornerRef(board, loop, i); if (q) setAsk(q) } }
}
