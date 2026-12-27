// Layout-Editor: kleine Eingabehilfen der Seitenleiste (Zahlenfeld mit Untergrenze, Runden auf 1/1000 mm)
import { NumIn } from '../caseFields'

export const r3 = (n: number) => Math.round(n * 1000) / 1000
/** Zahlenfeld, das erst bei Enter oder beim Verlassen übernimmt: Beim Tippen von 12,5 darf die 12 noch nichts verschieben. Komma und Punkt gelten beide. */
export const num = (v: number, set: (n: number) => void, min?: number, step = 0.05, label?: string) => <NumIn value={v} min={min} step={step} label={label} onCommit={n => { if (n !== undefined) set(n) }} />
