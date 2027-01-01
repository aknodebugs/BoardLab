// Das Gutachten zu Anordnung und Verlegung im Gesamturteil: Wichtiges ist ein offener Punkt, Empfehlungen stehen unter „Ansehen“, nicht Beurteiltes
// unter „nicht geprüft“. Was eine andere Prüfung an derselben Stelle schon nennt, kommt nicht noch einmal.
import type { Board } from '../model'
import { gutachten, type GutachtenPoint } from './gutachten'
import type { Marks } from './settled'

/** Woran ein Punkt in den Zeilen der übrigen Prüfungen zu erkennen ist. Dieselbe Sache ist es erst, wenn dort auch alle seine Netze oder Teile stehen */
const POWER = /mm Kupfer|zu schmal|Kupfer trägt|Vias tragen|zu wenige Vias|Bahnen von|schlechtester Weg/, CAPS = /Abblockkondensator|Stützkondensator|Eingangskondensator/
const SAME: Record<string, RegExp> = {
  strom: POWER, bottleneck: POWER, versorgung: POWER, leistungspfad: POWER, 'stecker-innen': /nicht an der Kante/, masseebene: /Signal in der Masseebene/, schraube: /Schraubenkopf/,
  stuetzkondensator: CAPS, reglerkondensator: CAPS, 'kondensator-allein': CAPS, 'ohne-kondensator': CAPS, 'fuehler-waerme': /der Erwärmung/, messleitung: /Messleitung/, hf: /Antennenleitung|HF-Leitung/
}
/** Regelverstöße sperren schon in der Regelprüfung; nur wenn sie dort nichts sperren, sind sie ein Punkt des Gutachtens */
const DRC = /^Regelprüfung ohne Fehler|^Keine Kurzschlüsse/
const word = (t: string, w: string) => new RegExp(`(^|[^A-Za-z0-9_+])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9_])`).test(t)

/** Anfang jeder Zeile aus dem Gutachten */
export const OPINION = 'Anordnung und Verlegung: '
export interface OpinionLines { points: { key: string; text: string; marks: Marks }[]; confirm(shown: readonly string[]): string[]; open: string[] }
/** shown: Zeilen, die das Urteil schon nennt (Sperren und offene Punkte) */
export function opinionLines(b: Board, shown: readonly string[]): OpinionLines {
  let g: ReturnType<typeof gutachten>; try { g = gutachten(b) } catch { return { points: [], confirm: () => [], open: ['Gutachten zu Anordnung und Verlegung: Rechnung ausgefallen'] } }
  const told = (p: GutachtenPoint, l: readonly string[]) => {
    // Die Fertigungsprüfung zählt nur, ohne Teile zu nennen
    if (p.key === 'schraube' && l.some(t => /Bauteil unter dem Schraubenkopf/.test(t))) return true
    if (l.some(t => t.includes(p.title.replace(/\.$/, '')))) return true
    if (p.key === 'regelfehler') return l.some(t => DRC.test(t))
    const re = SAME[p.key]; if (!re) return false
    const t = l.filter(x => re.test(x)).join('\n'), ids = p.nets.length && re === POWER || p.key === 'masseebene' ? p.nets : p.refs; return ids.length > 0 && ids.every(x => word(t, x))
  }
  const big = g.points.filter(p => p.level === 'wichtig' && !told(p, shown)), rest = g.points.filter(p => p.level !== 'wichtig')
  // Fehlt nur der Strom, steht das schon bei den Grenzwerten und beim Strom je Leiterbahn
  const lack = g.notJudged.filter(t => !/Strom nicht bekannt|^Wärme: Verlust von/.test(t))
  return {
    points: big.map(p => ({ key: `${OPINION}${p.key}`, text: `${OPINION}${p.title.replace(/\.$/, '')}. ${p.what}`.replace(/\.\.$/, '.'), marks: { [p.key]: p.count } })),
    confirm: l => { const t = rest.filter(p => !told(p, l)).map(p => p.title.replace(/\.$/, '')); return t.length ? [`Ansehen: Anordnung und Verlegung (${t.length === 1 ? '1 Empfehlung' : `${t.length} Empfehlungen`}): ${t.slice(0, 4).join('; ')}${t.length > 4 ? `; ${t.length - 4} weitere` : ''}`] : [] },
    open: lack.length ? [`${OPINION}${lack.slice(0, 4).map(t => t.replace(/\.$/, '')).join('; ')}${lack.length > 4 ? `; ${lack.length - 4} weitere` : ''}`] : []
  }
}
