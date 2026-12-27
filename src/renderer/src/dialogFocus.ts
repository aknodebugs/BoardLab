// Tastatur in Fenstern (.dlgback): Tab bleibt im Fenster, Esc erreicht es auch, wenn der Fokus gerade nirgends steht (Klick auf eine
// freie Stelle, Knopf eben verschwunden), und nach dem Schließen steht der Fokus wieder dort, wo er vorher war.
import { useEffect, useState, type RefObject } from 'react'

const CAN = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex^="-"]), [contenteditable="true"]'
/** Wohin Tab springt: -1 = der Browser macht es selbst. at: Platz des Fokus in der Reihe, -1 = steht nicht im Fenster */
export const tabTo = (n: number, at: number, back: boolean): number => !n ? -1 : at < 0 ? back ? n - 1 : 0 : back && at === 0 ? n - 1 : !back && at === n - 1 ? 0 : -1

export function useDialogFocus(box: RefObject<HTMLElement>): void {
  // schon beim Aufbau merken: autoFocus im Fenster verschiebt den Fokus, bevor ein Effekt läuft
  const [from] = useState(() => document.activeElement as HTMLElement | null)
  useEffect(() => {
    const b = box.current; if (!b) return
    const d = b.querySelector<HTMLElement>('.dlg') ?? b
    if (!d.hasAttribute('role')) d.setAttribute('role', 'dialog')
    d.setAttribute('aria-modal', 'true')
    if (!d.hasAttribute('aria-label') && !d.hasAttribute('aria-labelledby')) { const h = d.querySelector('h1, h2')?.textContent?.trim(); if (h) d.setAttribute('aria-label', h) }
    if (!b.contains(document.activeElement)) { if (!d.hasAttribute('tabindex')) d.tabIndex = -1; d.focus({ preventScroll: true }) }
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' && e.key !== 'Escape') return
      // nur das oberste Fenster, und nicht, solange der Fokus in etwas darüber steht (Hilfe, Befehlsleiste)
      if ([...document.querySelectorAll('.dlgback')].pop() !== b) return
      const act = document.activeElement, none = !act || act === document.body, inside = b.contains(act)
      if (!none && !inside) return
      if (e.key === 'Escape') {
        if (!none) return
        e.preventDefault(); e.stopPropagation(); d.focus({ preventScroll: true }); d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return
      }
      const l = [...b.querySelectorAll<HTMLElement>(CAN)].filter(x => x.getClientRects().length > 0), to = tabTo(l.length, l.indexOf(act as HTMLElement), e.shiftKey)
      // steht der Fokus auf dem Fenster selbst oder auf Text darin, kennt der Browser den nächsten Halt nach vorn
      if (inside && act !== d && l.indexOf(act as HTMLElement) < 0 && !e.shiftKey) return
      if (to >= 0) { e.preventDefault(); l[to].focus() }
    }
    window.addEventListener('keydown', on, true)
    return () => {
      window.removeEventListener('keydown', on, true)
      const act = document.activeElement
      if ((!act || act === document.body || b.contains(act)) && from?.isConnected) from.focus({ preventScroll: true })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
}
