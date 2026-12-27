// Prüfliste des Schritts „Gehäuse": Körper und Wärme in einer Liste. Die Wärme rechnet getrennt und später; fehlt sie, steht das da –
// sonst hielte man ein Gehäuse für in Ordnung, in dem Bauteile zu heiß werden.
import type { CaseCheck } from '@core/case/checks'
import type { CaseHeatResult } from '@core/case/heat'

type Heat = Pick<CaseHeatResult, 'checks'>
export function caseRows(checks: readonly CaseCheck[], heat: Heat | null, err = ''): CaseCheck[] {
  const row = (level: CaseCheck['level'], title: string, detail: string): CaseCheck => ({ id: 'heat', level, title, detail })
  const warm = err ? [row('unknown', 'Wärme nicht geprüft', err)]
    : heat ? heat.checks.map(c => row(c.unknown ? 'unknown' : c.level, c.title, c.detail))
      : [row('unknown', 'Wärme noch nicht geprüft', 'Die Rechnung läuft noch.')]
  return [...checks, ...warm]
}
export const caseCounts = (l: readonly CaseCheck[]) => ({ error: l.filter(c => c.level === 'error').length, warn: l.filter(c => c.level === 'warn').length, unknown: l.filter(c => c.level === 'unknown').length })
