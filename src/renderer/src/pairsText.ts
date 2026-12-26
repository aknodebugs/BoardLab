// Wie ein Differenzpaar in der Ausführung der Platine dasteht: Abweichung vom Ziel und Zustand, ohne React (tests/uiFinish.ts)
import { PAIR_RUN, type PairElectrics } from '@core/current/overview'

export interface PairView { tone: 'ok' | 'warn' | 'info'; text: string; /** Abweichung vom Ziel als Anteil */ dev?: number; why: string }
/** „im Ziel" gilt nur, wenn auch die ganze Rechenspanne darin liegt und nichts Weiteres offen ist. */
export function pairView(p: PairElectrics): PairView {
  if (!p.z) return { tone: 'info', text: 'nicht bekannt', why: p.why }
  // Die Zahl gilt nur für ein kurzes Stück: keine Abweichung nennen, als gälte sie für das Paar
  if (p.z.share < PAIR_RUN) return { tone: p.state === 'warn' ? 'warn' : 'info', text: 'kein Paar', why: p.why }
  if (!p.target) return { tone: 'info', text: 'ohne Ziel', why: p.why.replace(/Impedanz [\d,]+ Ω, kein Zielwert angegeben\.\s*/, '') }
  const { ohm, tol } = p.target, dev = (p.z.ohm - ohm) / ohm
  if (Math.abs(dev) > tol + 1e-9) return p.state === 'warn' ? { tone: 'warn', text: 'daneben', dev, why: p.why } : { tone: 'info', text: 'nicht sicher', dev, why: p.why }
  if (p.state !== 'ok') return { tone: p.state === 'warn' ? 'warn' : 'info', text: p.state === 'warn' ? 'prüfen' : 'nicht sicher', dev, why: p.why }
  const b = p.z.basis, lo = ohm * (1 - tol), hi = ohm * (1 + tol)
  if (b?.lo === undefined || b.hi === undefined) return { tone: 'info', text: 'nicht sicher', dev, why: 'Im Ziel, aber die Genauigkeit der Rechnung ist nicht bekannt.' }
  if (b.lo < lo || b.hi > hi) return { tone: 'info', text: 'knapp im Ziel', dev, why: 'Der Rechenwert liegt im Ziel. Mit den Toleranzen der Fertigung kann er es verlassen.' }
  return { tone: 'ok', text: 'im Ziel', dev, why: '' }
}
/** Erst was auffällt, dann was gerechnet ist; rest: nur am Namen erkannt und nichts zu rechnen */
export function splitPairs(list: PairElectrics[]): { main: PairElectrics[]; rest: PairElectrics[] } {
  const rank = (p: PairElectrics) => { const v = pairView(p); return v.tone === 'warn' ? 0 : p.z ? p.target ? 1 : 2 : 3 }, l = [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'de', { numeric: true }))
  return { main: l.filter(p => !p.suggested || p.z || p.target), rest: l.filter(p => p.suggested && !p.z && !p.target) }
}
