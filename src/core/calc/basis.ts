// Woher ein Rechenwert kommt und wie genau er ist. Jede Rechnung (Strom, Wärme, Impedanz, Simulation) gibt das mit,
// damit die Oberfläche es zeigen und fehlende Angaben sammeln kann. Nicht Geprüftes darf nie wie „in Ordnung" aussehen.

/** Herkunft einer Eingabe, von sicher nach unsicher. 'fehlt' = ohne Angabe gerechnet oder gar nicht gerechnet */
export type Trust = 'platine' | 'eingabe' | 'datenblatt' | 'norm' | 'gerechnet' | 'richtwert' | 'geschaetzt' | 'fehlt'

export const TRUST_LABEL: Record<Trust, string> = {
  platine: 'aus der Platine', eingabe: 'eingegeben', datenblatt: 'Datenblatt', norm: 'Norm', gerechnet: 'gerechnet',
  richtwert: 'Richtwert', geschaetzt: 'geschätzt', fehlt: 'fehlt',
}

export interface Input {
  /** Was, z. B. „Laststrom an J2" */
  name: string
  /** Womit gerechnet wurde, mit Einheit; leer bei 'fehlt' */
  value: string
  trust: Trust
  /** Fundstelle: Norm mit Abschnitt, Datenblatt mit Tabelle, Datei */
  source?: string
  /** Frage an den Nutzer, wenn die Angabe die Aussage deutlich verbessern würde */
  ask?: string
  /** Bauteil oder Netz, auf das sich die Angabe bezieht (zum Anspringen) */
  ref?: string
  net?: string
}

export interface Basis {
  /** Verfahren in einem Satz */
  method: string
  /** Bereich, in dem der wahre Wert erwartet wird, in der Einheit des Werts; ohne Angabe ist er nicht bekannt */
  lo?: number
  hi?: number
  inputs?: Input[]
  /** Was die Rechnung nicht erfasst */
  limits?: string[]
}

/** Alle Fragen aus mehreren Rechnungen, jede nur einmal. */
export function questions(list: (Basis | undefined)[]): Input[] {
  const seen = new Set<string>()
  return list.flatMap(b => b?.inputs ?? []).filter(i => {
    const k = `${i.name}|${i.ref ?? ''}|${i.net ?? ''}`
    return !!i.ask && !seen.has(k) && !!seen.add(k)
  })
}
