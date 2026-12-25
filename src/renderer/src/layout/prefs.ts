// Layout-Editor: was sich BoardLab je Rechner merkt – linke Tafel, sichtbare Objekte, Auswahlfilter und ausgeblendete Lagen je Platine.
// Der Editor wird bei jedem Reiterwechsel neu aufgebaut, deshalb steht alles im localStorage.
import { useState } from 'react'

export type LeftTab = 'props' | 'view' | 'nets'
/** Was gezeichnet wird (names: Netznamen auf Bahnen und Pads, dim: inaktive Lagen abdunkeln) */
export interface ShowPrefs { grid: boolean; pads: boolean; vias: boolean; pours: boolean; air: boolean; keepouts: boolean; names: boolean; dim: boolean }
/** Was sich anklicken lässt. whole: Klick wählt die ganze Bahn von Pad zu Pad statt eines Abschnitts */
export interface PickPrefs { track: boolean; via: boolean; part: boolean; pour: boolean; text: boolean; activeOnly: boolean; whole: boolean }
export interface LayoutPrefs {
  tab: LeftTab; open: boolean; w: number
  /** bei einer neuen Auswahl von selbst zu „Eigenschaften" wechseln und danach zurück */
  follow: boolean
  show: ShowPrefs; pick: PickPrefs
}
export const PANEL_MIN = 232, PANEL_MAX = 640, PANEL_STD = 264
export const DEFAULTS: LayoutPrefs = {
  tab: 'view', open: true, w: PANEL_STD, follow: true,
  show: { grid: true, pads: true, vias: true, pours: true, air: true, keepouts: true, names: true, dim: false },
  pick: { track: true, via: true, part: true, pour: true, text: true, activeOnly: false, whole: true }
}
const flags = <T extends object>(std: T, got: unknown): T => {
  const g = (got && typeof got === 'object' ? got : {}) as Record<string, unknown>
  return Object.fromEntries(Object.entries(std).map(([k, v]) => [k, typeof g[k] === 'boolean' ? g[k] : v])) as T
}
/** Gespeicherten Stand lesen: Unbekanntes und Kaputtes fällt auf den Standard zurück, neue Schalter bekommen ihren Standardwert */
export function readPrefs(raw: string | null): LayoutPrefs {
  let g: Partial<LayoutPrefs> = {}
  try { const v = JSON.parse(raw ?? '{}'); if (v && typeof v === 'object') g = v } catch { /* kaputt: Standard */ }
  const w = Number(g.w)
  return {
    tab: g.tab === 'props' || g.tab === 'nets' ? g.tab : 'view', open: g.open !== false, follow: g.follow !== false,
    w: Number.isFinite(w) && w > 0 ? Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(w))) : PANEL_STD,
    show: flags(DEFAULTS.show, g.show), pick: flags(DEFAULTS.pick, g.pick)
  }
}
const KEY = 'boardlab:layout', HID = 'boardlab:layout-hidden'
const get = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const put = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* Speicher voll oder gesperrt */ } }

export function usePrefs() {
  const [prefs, setRaw] = useState(() => readPrefs(get(KEY)))
  const set = (f: (p: LayoutPrefs) => LayoutPrefs) => setRaw(p => { const n = f(p); put(KEY, n); return n })
  return { prefs, set, show: (k: keyof ShowPrefs) => set(p => ({ ...p, show: { ...p.show, [k]: !p.show[k] } })), pick: (k: keyof PickPrefs) => set(p => ({ ...p, pick: { ...p.pick, [k]: !p.pick[k] } })) }
}

/** Ausgeblendete Lagen gehören zur Platine, nicht zum Rechner allein: Sonst fehlte auf einer fremden Platine unbemerkt eine Lage. Gemerkt werden die letzten 30. */
export function hiddenOf(raw: string | null, board: string): string[] {
  try { const l = (JSON.parse(raw ?? '[]') as [string, string[]][]).find(x => x[0] === board)?.[1]; return Array.isArray(l) ? l.filter(x => typeof x === 'string') : [] } catch { return [] }
}
export function withHidden(raw: string | null, board: string, layers: string[]): [string, string[]][] {
  let l: [string, string[]][] = []
  try { const v = JSON.parse(raw ?? '[]'); if (Array.isArray(v)) l = v.filter(x => Array.isArray(x) && x[0] !== board) } catch { /* kaputt: neu anfangen */ }
  return (layers.length ? [[board, layers] as [string, string[]], ...l] : l).slice(0, 30)
}
export const loadHidden = (board: string) => new Set(hiddenOf(get(HID), board))
export const saveHidden = (board: string, s: Set<string>) => put(HID, withHidden(get(HID), board, [...s]))
