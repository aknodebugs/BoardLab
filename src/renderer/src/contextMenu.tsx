// Menü an der rechten Maustaste (Layout und Schaltplan): schließt bei Klick daneben, Rad, Esc und Fensterwechsel
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export interface MenuItem { id: string; label: string; run?(): void; /** warum der Eintrag gerade nicht geht */ why?: string; sep?: boolean }
export interface MenuState { x: number; y: number; title: string; items: MenuItem[] }

export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null), [at, setAt] = useState({ x: menu.x, y: menu.y })
  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect()
    setAt({ x: Math.max(4, Math.min(menu.x, window.innerWidth - r.width - 6)), y: Math.max(4, Math.min(menu.y, window.innerHeight - r.height - 6)) })
    box.current!.focus({ preventScroll: true })
  }, [menu])
  const close = useRef(onClose); close.current = onClose
  useEffect(() => {
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) close.current() }, off = () => close.current()
    // Tasten gehören dem Menü: sonst löschte Entf dahinter die Auswahl
    const key = (e: KeyboardEvent) => {
      const all = [...box.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], i = all.indexOf(document.activeElement as HTMLButtonElement)
      if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); return }
      e.stopPropagation(); e.preventDefault()
      if (e.key === 'Escape' || e.key === 'Tab') close.current()
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') all[e.key === 'ArrowDown' ? (i + 1) % all.length : i <= 0 ? all.length - 1 : i - 1]?.focus()
    }
    window.addEventListener('pointerdown', out, true); window.addEventListener('wheel', out, true); window.addEventListener('keydown', key, true); window.addEventListener('blur', off); window.addEventListener('resize', off)
    return () => { window.removeEventListener('pointerdown', out, true); window.removeEventListener('wheel', out, true); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', off); window.removeEventListener('resize', off) }
  }, [])
  return <div ref={box} className="ctxmenu" role="menu" tabIndex={-1} aria-label={menu.title} style={{ left: at.x, top: at.y }} onContextMenu={e => e.preventDefault()}>
    <div className="ctxhead">{menu.title}</div>
    {menu.items.map(i => <button key={i.id} role="menuitem" className={i.sep ? 'cut' : ''} disabled={!i.run} title={i.why} onClick={() => { onClose(); i.run?.() }}>{i.label}{i.why && !i.run && <small>{i.why}</small>}</button>)}
  </div>
}

/** Kopf der mitlaufenden Ansicht: zeigt nur und wählt aus, bearbeitet wird in der anderen */
export const SideHead = ({ title, onWork, onSplit }: { title: string; onWork?(): void; onSplit?(): void }) => <div className="sidehead"><b>{title}</b><span>läuft mit</span>
  <button onClick={onWork} title="Diese Ansicht zum Bearbeiten nehmen (auch per Doppelklick)">Hier bearbeiten</button><button onClick={onSplit} aria-label="Geteilte Ansicht schließen" title="Geteilte Ansicht schließen">×</button></div>
