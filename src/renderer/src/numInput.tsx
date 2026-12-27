// Zahlenfeld, das sich frei beschreiben lässt. Eine Grenze gilt für den fertigen Wert, nicht für jede Ziffer: Sonst würde aus „100“ bei
// einer Untergrenze von 5 schon nach der „1“ eine 5 und am Ende 500.
import { useRef, useState, type InputHTMLAttributes } from 'react'
import { FAB_PROFILES } from '@core/rules'
import { parseDe } from './numText'

/** Größte Kante, die ein hinterlegtes Fertigungsprofil annimmt (core/rules.ts); darüber ist es fast immer ein Tippfehler */
export const BOARD_MIN = 5, BOARD_MAX = Math.max(...FAB_PROFILES.map(f => f.maxSize[0]))
export const boardLimitText = (over: boolean) => over ? `Höchstens ${BOARD_MAX} mm je Kante: Größer fertigt kein hinterlegtes Profil.` : `Mindestens ${BOARD_MIN} mm je Kante.`

/** Wert beim Tippen: nur, was für sich schon gilt; undefined = der Text ist noch nicht fertig */
export const typed = (t: string, min = -Infinity, max = Infinity): number | undefined => { const n = parseDe(t); return n !== undefined && n >= min && n <= max ? n : undefined }
/** Wert beim Verlassen: auf die Grenze gesetzt; kein Zahlentext = alter Wert. over: welche Grenze gegriffen hat */
export function settled(t: string, old: number, min = -Infinity, max = Infinity): { value: number; over?: 'min' | 'max' } {
  const n = parseDe(t)
  return n === undefined ? { value: old } : n < min ? { value: min, over: 'min' } : n > max ? { value: max, over: 'max' } : { value: n }
}

type Rest = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'min' | 'max' | 'type'>
/** late: erst beim Verlassen oder mit Enter übernehmen – für Werte, deren Zwischenstände schon etwas umbauen */
export function NumInput({ value, onCommit, min, max, late, onLimit, ...rest }: Rest & { value: number; onCommit(v: number): void; min?: number; max?: number; late?: boolean; onLimit?(which: 'min' | 'max'): void }) {
  const [text, setText] = useState<string | null>(null), draft = useRef<string | null>(null)
  const put = (t: string | null) => { draft.current = t; setText(t) }
  const leave = () => {
    const t = draft.current; if (t === null) return
    put(null); const r = settled(t, value, min, max)
    if (r.over) onLimit?.(r.over)
    if (r.value !== value) onCommit(r.value)
  }
  return <input {...rest} type="number" min={min} max={max} value={text ?? String(value)}
    onChange={e => { const t = e.target.value; put(t); if (late) return; const n = typed(t, min, max); if (n !== undefined && n !== value) onCommit(n) }}
    onBlur={e => { leave(); rest.onBlur?.(e) }} onKeyDown={e => { if (e.key === 'Enter') leave(); rest.onKeyDown?.(e) }} />
}
/** Grundabstand (mm), ab dem nachgefragt wird: das Vierfache des Üblichen; mehr braucht nur Netzspannung, und die gehört in eine Netzklasse. Richtwert */
export const GAP_ASK = 2
/** Vermutlich gemeinter Wert, wenn das Komma verrutscht ist: 12 oder 1,2 → 0,12 */
export const slip = (v: number): number | undefined => [10, 100, 1000].map(k => Math.round(v / k * 1e4) / 1e4).find(x => x >= 0.05 && x <= 0.5)
