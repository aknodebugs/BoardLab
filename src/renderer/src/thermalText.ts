// Texte und Kennzahlen zur Wärmerechnung für die Oberfläche: Urteil je Bauteil, Temperatur je Ebene, Rechenzeit.
// Ohne React, damit tests/uiBasis.ts es prüfen kann.
import type { Board } from '@core/model'
import { planesOf, type PartResult, type ThermalResult, type ThermalSettings } from '@core/thermal/solver'
import type { Tone } from './basisText'
import { fmt } from './util'

export interface TjState { cls: Tone; text: string; why: string }
/** Urteil über ein Bauteil. „ok" nur, wenn auch die obere Grenze des Bereichs unter der erlaubten Temperatur liegt und keine
 *  Leistung fehlt (missing: Zahl der Bauteile, deren Leistung unbekannt ist – sie und ihre Nachbarn werden wärmer). */
export function tjState(p: Pick<PartResult, 'steadyJunction' | 'tMax' | 'basis'>, missing = 0): TjState {
  const t = p.steadyJunction, hi = p.basis?.hi
  const lack = missing ? `. Nur mit den bekannten Leistungen gerechnet, ${missing === 1 ? 'ein Bauteil fehlt' : `${missing} Bauteile fehlen`}; damit wird es wärmer` : ''
  if (t > p.tMax) return { cls: 'error', text: 'zu heiß', why: `Über der Grenze von ${fmt(p.tMax, 0)} °C${lack}` }
  if (hi !== undefined && hi > p.tMax) return { cls: 'warn', text: 'grenzwertig', why: `Der Bereich reicht bis ${fmt(hi, 0)} °C, die Grenze liegt bei ${fmt(p.tMax, 0)} °C${lack}` }
  if (t > p.tMax - 20) return { cls: 'warn', text: 'grenzwertig', why: `Weniger als 20 K Reserve bis ${fmt(p.tMax, 0)} °C${lack}` }
  if (hi === undefined) return { cls: 'info', text: 'ungenau', why: 'Für diesen Wert ist kein Bereich bekannt – „Lagen getrennt" rechnen' }
  if (missing && t <= 70) return { cls: 'info', text: 'bisher ok', why: `Nur mit den bekannten Leistungen gerechnet, ${missing === 1 ? 'ein Bauteil fehlt' : `${missing} Bauteile fehlen`}` }
  return t > 70 ? { cls: 'info', text: 'warm', why: `Grenze ${fmt(p.tMax, 0)} °C, obere Grenze des Bereichs ${fmt(hi, 0)} °C${lack}` } : { cls: 'ok', text: 'ok', why: `Grenze ${fmt(p.tMax, 0)} °C, obere Grenze des Bereichs ${fmt(hi, 0)} °C` }
}

/** Stand des Schritts „Strom & Wärme" nach der Rechnung. missing = Bauteile ohne bekannte Leistung: Solange eins fehlt, heißt es nie „alles im Rahmen" */
export function heatState(hot: number, warm: number, missing: string[], /** kleine Bauteile, deren Leistung nur grob geschätzt ist */ rough = 0): { k: 'ok' | 'warn' | 'bad' | 'open'; t: string } {
  const n = missing.length, rs = missing.filter(r => /^R\d/i.test(r)), names = [...missing.filter(r => !rs.includes(r)), ...rs]
  const lack = n ? `${n} Bauteil${n === 1 ? '' : 'e'} nicht geprüft, Leistung unbekannt: ${names.slice(0, 5).join(', ')}${n > 5 ? ` und ${n - 5} weitere` : ''}` : ''
  if (hot || warm) return { k: hot ? 'bad' : 'warn', t: `${hot ? `${hot} Bauteil${hot === 1 ? '' : 'e'} zu heiß` : `${warm} grenzwertig`}${lack && `; ${lack}`}` }
  return n ? { k: 'open', t: lack } : { k: 'ok', t: `Wärme gerechnet, alles im Rahmen${rough ? `; ${rough} kleine Bauteile nur grob geschätzt` : ''}` }
}

export interface PlaneTemp { name: string; max: number; mean: number }
/** Höchste und mittlere Temperatur je Ebene im Endzustand (Oberseite, Innenlagen, Unterseite) */
export function planeTemps(r: Pick<ThermalResult, 'fields' | 'layerSteady' | 'inside'>): PlaneTemp[] {
  return r.fields.map((f, k) => {
    const T = r.layerSteady[k]
    let max = -Infinity, sum = 0, n = 0
    for (let c = 0; c < T.length; c++) if (r.inside[c]) { n++; sum += T[c]; if (T[c] > max) max = T[c] }
    return { name: f.name, max, mean: n ? sum / n : NaN }
  })
}

/** Ebenen durch die Dicke, wie der Löser sie anlegt */
export const planeCount = (board: Board, s: Pick<ThermalSettings, 'model'>): number => planesOf(board, s.model)
/** Zeitschritte: am Anfang kurz, später bis 2 s */
function stepCount(s: Pick<ThermalSettings, 'frames' | 'duration' | 'maxStep'>): number {
  const nf = Math.max(1, Math.round(s.frames) || 1), dt = Math.max(0, s.duration) / nf
  let n = 0
  for (let k = 1; k <= nf; k++) n += Math.max(1, Math.ceil(dt / Math.min(s.maxStep ?? 2, Math.max(0.125, (k - 1) * dt / 16))))
  return n
}
export interface Work { cells: number; planes: number; /** Nanosekunden auf dem Vergleichsrechner */ ns: number }
/** Rechenaufwand der Wärme. Gemessen am 25.12.2026 (45 000 Zellen): 65 ns je Zelle, Ebene und Schritt bei vier Ebenen,
 *  76 ns bei sechs, 120 ns bei acht, unter 20 ns bei einer und zwei;
 *  Endzustand und Vergleichsraster kosten zusammen etwa so viel wie 40 Schritte. */
export function thermalWork(board: Board, s: ThermalSettings): Work {
  const W = board.bbox.maxX - board.bbox.minX, H = board.bbox.maxY - board.bbox.minY
  const dx = Math.max(s.minCell ?? 0.25, Math.sqrt((W + 1) * (H + 1) / Math.max(1, s.maxCells))), cells = W * H / (dx * dx), planes = planeCount(board, s)
  return { cells, planes, ns: cells * planes * (stepCount(s) + 40) * (planes > 6 ? 120 : planes > 4 ? 80 : planes > 2 ? 65 : 20) }
}
/** factor: gemessene durch gerechnete Zeit des letzten Laufs auf diesem Rechner */
export function runTimeText(w: Work, factor = 1): string {
  const s = w.ns * 1e-9 * Math.min(8, Math.max(0.1, factor)) + 0.3
  const t = s < 2 ? 'unter 2 Sekunden' : s < 90 ? `etwa ${Math.round(s)} Sekunden` : `etwa ${Math.round(s / 60)} Minuten`
  return `${t} · ${Math.round(w.cells / 1000) || 1} Tsd. Zellen in ${w.planes === 1 ? 'einer Ebene' : `${w.planes} Ebenen`}`
}
