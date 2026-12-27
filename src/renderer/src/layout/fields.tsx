// Layout-Editor: kleine Eingabehilfen der Seitenleiste (Zahlenfeld mit Untergrenze, Runden auf 1/1000 mm)
import { NumInput } from '../numInput'
export const r3 = (n: number) => Math.round(n * 1000) / 1000
export const num = (v: number, set: (n: number) => void, min: number, step = 0.05) => <NumInput min={min} step={step} value={v} onCommit={set} />
