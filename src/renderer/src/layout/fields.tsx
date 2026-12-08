// Layout-Editor: kleine Eingabehilfen der Seitenleiste (Zahlenfeld mit Untergrenze, Runden auf 1/1000 mm)
export const r3 = (n: number) => Math.round(n * 1000) / 1000
export const num =(v: number, set: (n: number) => void, min: number, step = 0.05) => <input type="number" min={min} step={step} value={v} onChange={e => { const n = parseFloat(e.target.value); if (Number.isFinite(n) && n >= min) set(n) }} />
