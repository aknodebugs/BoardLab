import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Tour } from './tours'
import { rich } from './rich'

interface Box { x: number; y: number; w: number; h: number }
const PAD = 6
/** Liegt das Element innerhalb seines scrollbaren Elternteils sichtbar? */
function visibleIn(el: Element): boolean {
  const r = el.getBoundingClientRect()
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(p).overflowY)) {
      const q = p.getBoundingClientRect(); return r.top >= q.top - 1 && r.bottom <= q.bottom + 1
    }
  }
  return true
}

/**
 * Führt durch ein Tutorial: hebt das Bedienelement des Schritts hervor und zeigt daneben die Erklärung.
 * Die App bleibt voll bedienbar – der Nutzer klickt selbst; der Schritt schaltet weiter, sobald er erledigt ist.
 */
export function TourOverlay({ tour, onEnd }: { tour: Tour; onEnd(done: boolean): void }) {
  const [i, setI] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const [lost, setLost] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; side: string }>({ left: 0, top: 0, side: 'none' })
  const step = tour.steps[i], last = i === tour.steps.length - 1
  const next = () => { if (last) onEnd(true); else setI(i + 1) }
  const nextRef = useRef(next); nextRef.current = next

  // Ziel verfolgen (es kann sich bewegen oder erst erscheinen) und prüfen, ob der Schritt erledigt ist
  useEffect(() => {
    let missing = 0, finished = false, scrolled = false
    const since = performance.now()
    const tick = () => {
      const el = step.find?.() ?? null
      if (el) {
        // liegt das Ziel außerhalb des sichtbaren Bereichs (z. B. weit unten in der Seitenleiste), einmal hinscrollen
        if (!scrolled) { scrolled = true; const q = el.getBoundingClientRect(); if (q.bottom > window.innerHeight || q.top < 0 || !visibleIn(el)) el.scrollIntoView({ block: 'center' }) }
        const r = el.getBoundingClientRect()
        missing = 0; setLost(false)
        setBox(b => b && Math.abs(b.x - r.left) < 0.5 && Math.abs(b.y - r.top) < 0.5 && Math.abs(b.w - r.width) < 0.5 && Math.abs(b.h - r.height) < 0.5 ? b : { x: r.left, y: r.top, w: r.width, h: r.height })
      } else { setBox(null); if (step.find && ++missing > 25) setLost(true) }
      // nicht sofort weiterschalten: der Nutzer soll den Schritt lesen können, auch wenn er schon erfüllt ist
      if (!finished && step.done && performance.now() - since > 600 && step.done()) { finished = true; setTimeout(() => nextRef.current(), 350) }
    }
    // alle 80 ms nachsehen: schnell genug für ein ruhiges Mitlaufen, ohne die App zu bremsen
    tick()
    const id = setInterval(() => { if (!finished) tick() }, 80)
    return () => clearInterval(id)
  }, [i, tour]) // eslint-disable-line react-hooks/exhaustive-deps

  // Klick auf das Ziel schaltet weiter, wenn der Schritt keine eigene Bedingung hat
  useEffect(() => {
    if (step.done || step.info) return
    const on = (e: MouseEvent) => { const el = step.find?.(); if (el && e.target instanceof Node && el.contains(e.target)) setTimeout(() => nextRef.current(), 250) }
    document.addEventListener('click', on, true)
    return () => document.removeEventListener('click', on, true)
  }, [i, tour]) // eslint-disable-line react-hooks/exhaustive-deps

  // Kärtchen neben das Ziel legen: dort, wo am meisten Platz ist
  useLayoutEffect(() => {
    const c = card.current; if (!c) return
    const cw = c.offsetWidth, ch = c.offsetHeight, W = window.innerWidth, H = window.innerHeight, gap = 18
    if (!box || box.w > W * 0.6 && box.h > H * 0.6) {
      // großes Ziel (Arbeitsfläche) oder keins: Kärtchen unten in die Mitte bzw. in die Bildmitte
      setPos(box ? { left: Math.max(12, Math.min(W - cw - 12, box.x + box.w / 2 - cw / 2)), top: Math.max(12, Math.min(H - ch - 12, box.y + box.h - ch - 70)), side: 'none' } : { left: (W - cw) / 2, top: (H - ch) / 2, side: 'none' })
      return
    }
    const room = { below: H - (box.y + box.h), above: box.y, right: W - (box.x + box.w), left: box.x }
    const fits = { below: room.below > ch + gap + 8, above: room.above > ch + gap + 8, left: room.left > cw + gap + 8, right: room.right > cw + gap + 8 }
    const side = fits.below ? 'below' : fits.left ? 'left' : fits.right ? 'right' : fits.above ? 'above' : 'below'
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2
    const clampX = (v: number) => Math.max(12, Math.min(W - cw - 12, v)), clampY = (v: number) => Math.max(12, Math.min(H - ch - 12, v))
    setPos(side === 'below' ? { left: clampX(cx - cw / 2), top: clampY(box.y + box.h + gap), side }
      : side === 'above' ? { left: clampX(cx - cw / 2), top: clampY(box.y - ch - gap), side }
      : side === 'left' ? { left: clampX(box.x - cw - gap), top: clampY(cy - ch / 2), side }
      : { left: clampX(box.x + box.w + gap), top: clampY(cy - ch / 2), side })
  }, [box, i, lost])

  const b = box && { x: box.x - PAD, y: box.y - PAD, w: box.w + 2 * PAD, h: box.h + 2 * PAD }
  // Pfeil vom Kärtchen zum Ziel
  let arrow: { x1: number; y1: number; x2: number; y2: number } | null = null
  if (b && pos.side !== 'none' && card.current) {
    const cw = card.current.offsetWidth, ch = card.current.offsetHeight
    const tx = Math.max(b.x + 8, Math.min(b.x + b.w - 8, pos.left + cw / 2)), ty = Math.max(b.y + 8, Math.min(b.y + b.h - 8, pos.top + ch / 2))
    arrow = pos.side === 'below' ? { x1: tx, y1: pos.top, x2: tx, y2: b.y + b.h + 2 }
      : pos.side === 'above' ? { x1: tx, y1: pos.top + ch, x2: tx, y2: b.y - 2 }
      : pos.side === 'left' ? { x1: pos.left + cw, y1: ty, x2: b.x - 2, y2: ty }
      : { x1: pos.left, y1: ty, x2: b.x + b.w + 2, y2: ty }
  }
  const W = window.innerWidth, H = window.innerHeight
  return (
    <div className="tour">
      <svg className="tourdim" width={W} height={H}>
        <defs><marker id="tourhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#ffd24a" /></marker></defs>
        {b && <path fillRule="evenodd" fill="#05080dA6" d={`M0 0H${W}V${H}H0Z M${b.x} ${b.y}v${b.h}h${b.w}v${-b.h}Z`} />}
        {b && <rect className="tourring" x={b.x} y={b.y} width={b.w} height={b.h} rx={8} />}
        {arrow && <line x1={arrow.x1} y1={arrow.y1} x2={arrow.x2} y2={arrow.y2} stroke="#ffd24a" strokeWidth={3} markerEnd="url(#tourhead)" />}
      </svg>
      <div className="tourcard" ref={card} style={{ left: pos.left, top: pos.top }}>
        <div className="tourhead"><span>{tour.title}</span><span>Schritt {i + 1} von {tour.steps.length}</span></div>
        <b>{step.title}</b>
        <p>{rich(step.text)}</p>
        {lost && <p className="tourlost">Das Bedienelement ist gerade nicht zu sehen – vielleicht ist ein anderer Schritt offen oder ein Abschnitt zugeklappt. Mit „Weiter" geht es trotzdem weiter.</p>}
        {!step.info && !lost && <p className="tourwait">{step.done ? 'Wartet auf deinen Klick …' : 'Klicke auf das markierte Element.'}</p>}
        <div className="tourbtns">
          <button className="link" onClick={() => onEnd(false)}>Tutorial beenden</button>
          <span />
          {i > 0 && <button onClick={() => setI(i - 1)}>Zurück</button>}
          <button className={step.info || lost ? 'primary' : ''} onClick={next}>{last ? 'Fertig' : step.info || lost ? 'Weiter' : 'Überspringen'}</button>
        </div>
      </div>
    </div>
  )
}
