// Herkunft und Grenzen der Simulationsergebnisse (Basis aus calc/basis.ts): Verfahren, geschätzte Werte mit Rückfrage, was das Modell nicht erfasst.
import type { Basis, Input, Trust } from '../calc/basis'
import type { SimNetlist } from './netlist'

/** Klartext und Rückfrage je geschätztem Parameter (Schlüssel wie in meta.est) */
const PARAM: Record<string, [string, ((ref: string) => string)?]> = {
  Vf: ['Durchlassspannung', r => `Welche Durchlassspannung hat ${r} laut Datenblatt, bei welchem Strom?`],
  Vz: ['Z-Spannung', r => `Welche Z-Spannung und welchen Prüfstrom hat ${r} laut Datenblatt?`], Rz: ['Dynamischer Widerstand'], Vbr: ['Durchbruchspannung'], Vc: ['Klemmspannung'],
  Rds: ['Einschaltwiderstand', r => `Welchen Rds(on) hat ${r} laut Datenblatt, bei welcher Gate-Spannung?`],
  Vth: ['Schwellspannung', r => `Welche Gate-Schwellspannung hat ${r} laut Datenblatt?`],
  Kanal: ['Kanaltyp', r => `Ist ${r} ein N- oder ein P-Kanal-MOSFET?`], C: ['Kapazitäten'],
  hFE: ['Stromverstärkung', r => `Welchen Typ und welche Verstärkungsgruppe hat ${r}?`], Vbe: ['Basis-Emitter-Spannung'],
  CTR: ['Übertragungsverhältnis', r => `Welche Ausbeuteklasse (A, B, C, D) hat der Optokoppler ${r}?`],
  ESR: ['Serienwiderstand'], Uhalb: ['Kapazitätsverlust bei Gleichspannung', r => `Welche Baugröße und welches Dielektrikum hat ${r}?`],
  Isat: ['Sättigungsstrom', r => `Welchen Sättigungsstrom hat ${r} laut Datenblatt?`],
  Ilim: ['Strombegrenzung', r => `Bei welchem Strom begrenzt ${r} laut Datenblatt?`], tss: ['Anlaufzeit'], uvlo: ['Einschaltschwelle am Eingang'], ven: ['Freigabepin'],
  Iv: ['Stromaufnahme', r => `Welchen Strom nimmt ${r} in deiner Anwendung auf?`], Belegung: ['Pinbelegung'],
  GBW: ['Verstärkungs-Bandbreite-Produkt'], SR: ['Anstiegsgeschwindigkeit'], A0: ['Leerlaufverstärkung'], Uaus: ['Aussteuergrenze'], Uol: ['Ausgangsspannung unten'], Isink: ['Senkenstrom'],
  U: ['Leerlaufspannung', r => `Welchen Ladezustand hat die Batterie ${r}?`], Ri: ['Innenwiderstand', r => `Welchen Innenwiderstand hat die Batterie ${r}?`],
  Uan: ['Anzugsspannung'], Uab: ['Abfallspannung'], L: ['Spuleninduktivität'],
  Polung: ['Polung', r => `Welcher Anschluss von ${r} ist die Kathode?`],
  rs: ['Reihenwiderstand', r => r.startsWith('Quelle ') ? `Welchen Innenwiderstand oder welche Strombegrenzung hat die Einspeisung ${r.slice(7)}?` : `Welchen Gleichstromwiderstand hat ${r} laut Datenblatt?`],
  R: ['Widerstand', r => r.startsWith('Last ') ? `Nimmt die Last an ${r.slice(5)} einen festen Strom oder eine feste Leistung auf?` : `Welchen Widerstand hat ${r} laut Datenblatt?`],
  vset: ['Ausgangsspannung', r => `Welche Ausgangsspannung ist an ${r} eingestellt?`],
  dropout: ['Mindestabstand Eingang–Ausgang', r => `Welche Eingangs-Ausgangs-Differenz braucht ${r} laut Datenblatt?`],
  eff: ['Wirkungsgrad', r => `Welchen Wirkungsgrad hat ${r} beim erwarteten Laststrom laut Datenblatt?`],
  iq: ['Ruhestrom'], rout: ['Ausgangswiderstand (Lastregelung)'], ron: ['Kontaktwiderstand']
}

/** Verfahren in einem Satz; Genauigkeit gegen geschlossene Lösungen: tests/simRef.ts */
export const METHOD_DC = 'Gleichstrom-Arbeitspunkt: Knotenanalyse mit Newton-Iteration, Restfehler je Knoten unter 1 ppm.'
export const METHOD_TRAN = 'Zeitverlauf: Knotenanalyse mit Trapezregel; die Schrittweite folgt dem Fehler (höchstens 0,1 % je Schritt), Schaltflanken werden genau getroffen.'
export const LIMITS = [
  'Alle Kennwerte gelten typisch und bei 25 °C Sperrschichttemperatur. Bereiche und Fundstellen stehen je Bauteil in der Liste; Eigenerwärmung wird nicht zurückgerechnet.',
  'Halbleiter ohne Sperrverzögerung, Dioden ohne Sperrschichtkapazität, MOSFET-Kapazitäten als konstant. Schaltverluste folgen daraus nicht.',
  'Schaltregler sind Mittelwertmodelle: Ausgangswelligkeit, Schaltspitzen und Regelschwingen kommen nicht vor.',
  'Integrierte Schaltungen ohne eigenes Modell sind höchstens Stromverbraucher; ihre Funktion (Ausgänge, PWM, Signale) fehlt.',
  'Leiterbahnen haben in dieser Rechnung keinen Widerstand (dafür gibt es die Stromsimulation der Platine).'
]

/** Herkunft aus dem Vorsatz eines Kennwert-Textes (translate.ts, estOf) */
const PREFIX: [RegExp, Trust][] = [[/^Datenblatt:\s*/, 'datenblatt'], [/^Richtwert:\s*/, 'richtwert'], [/^geschätzt:\s*/, 'geschaetzt']]
/** Kennwert-Text → Wert, Herkunft und Fundstelle („Datenblatt: 0,9 V bei 1 A (höchstens 1,1 V …; Vishay …)“) */
export function originOf(text: string): { value: string; trust: Trust; source?: string } {
  const p = PREFIX.find(x => x[0].test(text)), rest = p ? text.replace(p[0], '') : text, m = /^(.*?) \((.*)\)$/s.exec(rest)
  if (!p || p[1] === 'geschaetzt' || !m) return { value: rest, trust: p?.[1] ?? 'geschaetzt' }
  const i = m[2].indexOf('; '), range = i > 0 && /^(höchstens|mindestens|[\d,]+–)/.test(m[2])
  return { value: range ? `${m[1]} (${m[2].slice(0, i)})` : m[1], trust: p[1], source: range ? m[2].slice(i + 2) : m[2] }
}

export function simBasis(nl: SimNetlist, method: string, extra: Partial<Basis> = {}): Basis {
  const inputs: Input[] = [], seen = new Set<string>()
  for (const e of nl.elems) {
    if (!e.meta?.est || e.meta.aux) continue
    for (const [k, why] of Object.entries(e.meta.est)) {
      const id = e.ref + '|' + k
      if (seen.has(id)) continue
      seen.add(id)
      const [name, ask] = PARAM[k] ?? (/^Rds/.test(k) ? PARAM.Rds : [k]), from = originOf(why)
      const net = /^(?:Quelle|Last) (.+)$/.exec(e.ref)?.[1]
      inputs.push({ name: `${name} ${net ? 'an ' + net : 'von ' + e.ref}`, value: from.value, trust: from.trust, ...(from.source ? { source: from.source } : {}), ...(ask && from.trust !== 'datenblatt' ? { ask: ask(e.ref) } : {}), ...(net ? { net } : { ref: e.ref }) })
    }
  }
  return { method, inputs, limits: LIMITS, ...extra }
}
