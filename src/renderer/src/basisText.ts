// Texte zur Genauigkeit eines Rechenwerts: Bereich, Herkunft der Eingaben, offene Fragen (core/calc/basis.ts).
// Ohne React, damit tests/uiBasis.ts es prüfen kann. Unbekanntes heißt hier immer „nicht bekannt", nie „in Ordnung".
import { TRUST_LABEL, questions, type Basis, type Input, type Trust } from '@core/calc/basis'
import { fmt } from './util'

export type Tone = 'ok' | 'info' | 'warn' | 'error'
export const TRUST_TONE: Record<Trust, Tone> = { platine: 'ok', eingabe: 'ok', datenblatt: 'ok', norm: 'ok', gerechnet: 'ok', richtwert: 'info', geschaetzt: 'warn', fehlt: 'error' }

export interface Unit { unit: string; digits?: number; /** Anzeige = Wert · scale (z. B. 1000 für V → mV) */ scale?: number }

/** Bereich in Worten: „zwischen 121 und 152 °C"; ohne Angabe „Bereich nicht bekannt" */
export function rangeText(b: Pick<Basis, 'lo' | 'hi'> | undefined, u: Unit): string {
  const d = u.digits ?? 0, k = u.scale ?? 1, f = (v: number) => `${fmt(v * k, d)}`
  const lo = b?.lo !== undefined && Number.isFinite(b.lo) ? b.lo : undefined, hi = b?.hi !== undefined && Number.isFinite(b.hi) ? b.hi : undefined
  if (lo === undefined && hi === undefined) return 'Bereich nicht bekannt'
  if (lo === undefined) return `höchstens ${f(hi!)} ${u.unit}`
  if (hi === undefined) return `mindestens ${f(lo)} ${u.unit}`
  return f(lo) === f(hi) ? `Abweichung unter ${fmt(10 ** -d, d)} ${u.unit}` : `zwischen ${f(lo)} und ${f(hi)} ${u.unit}`
}
/** kurz für Tabellen: „121–152"; leer, wenn der Bereich nicht bekannt ist */
export function rangeShort(b: Pick<Basis, 'lo' | 'hi'> | undefined, digits = 0, scale = 1): string {
  return b?.lo === undefined || b.hi === undefined || !Number.isFinite(b.lo) || !Number.isFinite(b.hi) ? '' : `${fmt(b.lo * scale, digits)}–${fmt(b.hi * scale, digits)}`
}

/** Marke für die Herkunft: das Unsicherste zählt */
export function trustMark(b: Basis): { tone: Tone; text: string; title: string } {
  const inp = b.inputs ?? [], n = (t: Trust) => inp.filter(i => i.trust === t)
  const names = (l: Input[]) => l.map(i => i.name).join(', ')
  const miss = n('fehlt'), est = n('geschaetzt'), typ = n('richtwert')
  if (miss.length) return { tone: 'error', text: miss.length === 1 ? '1 Angabe fehlt' : `${miss.length} Angaben fehlen`, title: `Nicht eingerechnet: ${names(miss)}` }
  if (est.length) return { tone: 'warn', text: `${est.length} geschätzt`, title: `Geschätzt: ${names(est)}` }
  if (typ.length) return { tone: 'info', text: 'mit Richtwerten', title: `Richtwerte: ${names(typ)}` }
  if (!inp.length) return { tone: 'info', text: 'Rechenweg', title: 'Zu diesem Wert sind keine einzelnen Eingaben genannt' }
  // ohne Bereich kein grünes „belegt": Die Eingaben sind sicher, wie genau das Ergebnis ist, aber nicht
  if (b.lo === undefined && b.hi === undefined) return { tone: 'info', text: 'Eingaben belegt', title: 'Alle Eingaben kommen aus der Platine, aus Datenblättern, Normen oder von Ihnen; wie genau das Ergebnis ist, ist nicht bekannt' }
  return { tone: 'ok', text: 'belegt', title: 'Alle Eingaben kommen aus der Platine, aus Datenblättern, Normen oder von Ihnen' }
}

const RANK: Trust[] = ['fehlt', 'geschaetzt', 'richtwert', 'gerechnet', 'norm', 'datenblatt', 'eingabe', 'platine']
/** Eingaben für die Liste: Unsicheres zuerst, sonst in der Reihenfolge der Rechnung */
export const sortInputs = (l: Input[]): Input[] => l.map((i, k) => ({ i, k })).sort((a, b) => RANK.indexOf(a.i.trust) - RANK.indexOf(b.i.trust) || a.k - b.k).map(x => x.i)
export const trustLabel = (t: Trust): string => TRUST_LABEL[t]

// ---------------------------------------------------------------- offene Fragen
export type AskKind = 'aufbau' | 'kupfer' | 'stroemung' | 'leistung' | 'rth' | 'sonst'
/** Kennung von Einträgen, die keine Frage sind: Angaben fehlen, ändern aber nichts (partAsk.ts) */
export const NOT_ASKED = 'nicht:'
export const isNotAsked = (q: Pick<Question, 'id'>): boolean => q.id.startsWith(NOT_ASKED)
export interface Question { id: string; kind: AskKind; input: Input; /** So viel ändert die Antwort höchstens an der Temperatur (K) */ effect?: number }

/** Verschiedene Rechnungen fragen dasselbe mit anderen Worten – nach der Angabe zusammenfassen, die gebraucht wird */
export function askOf(i: Input): { id: string; kind: AskKind } {
  if (i.name === 'Lagenaufbau' || i.name === 'Abstand der Kupferlagen') return { id: 'aufbau', kind: 'aufbau' }
  if (i.name === 'Kupferdicke') return { id: 'kupfer', kind: 'kupfer' }
  if (i.name === 'Richtung des Luftstroms' || i.name === 'Seite, die nach oben zeigt') return { id: 'stroemung', kind: 'stroemung' }
  if (i.ref && i.name.startsWith('Verlustleistung')) return { id: `leistung:${i.ref}`, kind: 'leistung' }
  if (i.ref && /^RθJ/.test(i.name)) return { id: `rth:${i.ref}`, kind: 'rth' }
  return { id: `${i.name}|${i.ref ?? ''}|${i.net ?? ''}`, kind: 'sonst' }
}
/** Fragen aus mehreren Ergebnissen, jede nur einmal; bei gleicher Angabe bleibt die ausführlichere Frage */
export function collectQuestions(bases: (Basis | undefined)[]): Question[] {
  const out = new Map<string, Question>()
  for (const input of questions(bases)) {
    const { id, kind } = askOf(input), old = out.get(id)
    if (!old || (input.ask?.length ?? 0) > (old.input.ask?.length ?? 0)) out.set(id, { id, kind, input })
  }
  return [...out.values()]
}
