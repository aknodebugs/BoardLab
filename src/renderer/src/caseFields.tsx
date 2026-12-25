// Zahlenfeld des Gehäuse-Schritts: übernimmt erst bei Enter, beim Verlassen oder mit den Pfeiltasten. Beim Tippen bleibt der
// Entwurf stehen – sonst rechnet schon die erste Ziffer mit und Grenzwerte schneiden die Zahl ab.
import { useEffect, useRef, useState } from 'react'

const show = (v: number | undefined) => v === undefined ? '' : String(Math.round(v * 1000) / 1000).replace('.', ',')
/** Zahl aus einer Eingabe mit Komma oder Punkt; undefined = keine gültige Zahl */
export const readNum = (t: string): number | undefined => { const s = t.trim().replace(',', '.'); return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) ? parseFloat(s) : undefined }

export function NumIn({ value, onCommit, step = 1, min, max, optional, placeholder, label, className }: { value: number | undefined; onCommit(v: number | undefined): void; step?: number; min?: number; max?: number; /** leer ist erlaubt und heißt „nicht eingetragen" */ optional?: boolean; placeholder?: string; label?: string; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null), text = useRef<string | null>(null)
  const put = (t: string | null) => { text.current = t; setDraft(t) }
  useEffect(() => { put(null) }, [value])
  const fit = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n))
  const commit = () => {
    const t = text.current
    if (t === null) return
    put(null)
    if (!t.trim()) { if (optional && value !== undefined) onCommit(undefined); return }
    const n = readNum(t)
    if (n !== undefined && fit(n) !== value) onCommit(fit(n))
  }
  const bad = draft !== null && draft.trim() !== '' && readNum(draft) === undefined
  return <input type="text" inputMode="decimal" className={className} aria-label={label} aria-invalid={bad || undefined} value={draft ?? show(value)} placeholder={placeholder}
    title={bad ? 'keine gültige Zahl' : 'Enter übernimmt, Pfeiltasten ändern in Schritten, Esc verwirft'}
    onChange={e => put(e.target.value)} onBlur={commit}
    onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); commit() }
      else if (e.key === 'Escape' && text.current !== null) { e.preventDefault(); e.stopPropagation(); put(null) }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const now = readNum(text.current ?? '') ?? value ?? 0, n = fit(Math.round((now + (e.key === 'ArrowUp' ? step : -step)) * 1000) / 1000); put(null); if (n !== value) onCommit(n) }
    }} />
}
