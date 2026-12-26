// Zuletzt benutzter Reiter und Eingaben des Rechners: getrennt von calcPanel.tsx, das erst beim Öffnen geladen wird.
import { recall, remember } from './store'

export type CalcTab = 'track' | 'via' | 'impedance' | 'clearance' | 'eseries' | 'divider'
/** Vorbelegung beim Öffnen aus dem Layout: Netz und Strom, Differenzpaar, ausgewählte Netze (für „Neue Netzklasse"). */
export interface CalcPreset { net?: string; current?: number; pair?: string; nets?: string[] }
export const CALC_TABS: [CalcTab, string][] = [['track', 'Leiterbahn'], ['via', 'Via'], ['impedance', 'Impedanz'], ['clearance', 'Abstand'], ['eseries', 'E-Reihen'], ['divider', 'Teiler']]

// Letzter Reiter und Eingaben je Reiter bleiben zwischen den Sitzungen (nicht im Projekt)
const KEY = 'boardlab:calc'
export const loadCalc = (): Record<string, unknown> => { try { const v = JSON.parse(recall(KEY) ?? '{}'); return v && typeof v === 'object' ? v : {} } catch { return {} } }
export const storeCalc = (part: string, v: unknown): void => remember(KEY, JSON.stringify({ ...loadCalc(), [part]: v }))
export const lastCalcTab = (): CalcTab => { const t = loadCalc().tab; return CALC_TABS.some(([k]) => k === t) ? t as CalcTab : 'track' }
