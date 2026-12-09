// Farbdesign: „System“ folgt dem Betriebssystem, „Hell“ und „Dunkel“ sind fest. Die Wahl liegt im lokalen Speicher.
import { useCallback, useEffect, useState } from 'react'
import { setPalette } from './palette'

export type ThemePref = 'system' | 'light' | 'dark'
const KEY = 'boardlab:theme'
export const THEME_LABEL: Record<ThemePref, string> = { system: 'System', light: 'Hell', dark: 'Dunkel' }
const ORDER: ThemePref[] = ['system', 'light', 'dark']

export function readTheme(): ThemePref {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system' } catch { return 'system' }
}
const systemDark = () => typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)').matches : true
/** Tatsächlich angezeigtes Design */
export const effectiveTheme = (p: ThemePref): 'light' | 'dark' => p === 'system' ? (systemDark() ? 'dark' : 'light') : p
export function applyTheme(p: ThemePref): void {
  const el = document.documentElement
  const t = effectiveTheme(p)
  el.dataset.theme = t
  setPalette(t === 'light') // Canvas-Farben der Platinenansichten (palette.ts)
  el.dataset.themePref = p
}
// vor dem ersten Zeichnen setzen, damit es nicht aufblitzt
if (typeof document !== 'undefined') applyTheme(readTheme())

export function useTheme(): { pref: ThemePref; theme: 'light' | 'dark'; set: (p: ThemePref) => void; next: () => ThemePref } {
  const [pref, setPref] = useState<ThemePref>(readTheme)
  const [, redraw] = useState(0) // Wechsel des Betriebssystem-Designs: App neu zeichnen, damit Canvas-Ansichten die neue Palette nehmen
  const set = useCallback((p: ThemePref) => { try { localStorage.setItem(KEY, p) } catch { /* ohne Speicher gilt die Wahl nur bis zum Schließen */ } setPref(p); applyTheme(p) }, [])
  useEffect(() => {
    applyTheme(pref)
    if (pref !== 'system' || typeof matchMedia !== 'function') return
    const mq = matchMedia('(prefers-color-scheme: dark)'), on = () => { applyTheme('system'); redraw(n => n + 1) }
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [pref])
  const next = useCallback(() => { const n = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length]; set(n); return n }, [pref, set])
  return { pref, theme: effectiveTheme(pref), set, next }
}
