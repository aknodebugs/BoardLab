// Aufteilung eines Wunsches, der über den Baukasten hinausgeht: was BoardLab selbst baut, was die KI danach mit den Werkzeugen ergänzt, was
// nur der Nutzer beantwortet und was gar nicht geht. Eine Sackgasse („nicht baubar") wird so zu einem Weg, ohne etwas zu versprechen.
import type { DesignPlan } from './plan'

export const NOT_POSSIBLE = 'Geht mit BoardLab nicht'
/** Gehört nicht auf die Platine: Netzspannung, Ex-Bereich, vom Assistenten selbst als unmöglich eingeordnet. Nie zum Ergänzen vorschlagen */
const OUTSIDE = /außerhalb|^Nicht von Hand|^Laut Zuordnung nicht möglich/, MAINS = /netzspannung|hochspannung|stromnetz|lichtnetz|steckdose|schuko|drehstrom|starkstrom|kraftstrom/i
/** Übliche Netzspannungen als Zahl. 110, 120, 250 und 400 V sind zugleich Nennspannungen von Bauteilen und Prüfungen, die übrigen nicht */
const MAINS_NUM = /(?<![\d.,])(1[12]0|2[2-5]0|3[89]0|400)\s*(\/\s*\d+\s*)?-?\s*v(ac)?(?![a-zäöüß])/gi, RATING = /^(?:110|120|250|400)$/
const PARTS = 'mosfets?|fets?|igbts?|transistor\\w*|kondensator\\w*|elkos?|kerkos?|dioden?|schottky\\w*|varistor\\w*|tvs(?:-dioden?)?', TESTS = 'isolations?(?:spannung|prüfung)?|trennspannung|prüfspannung|spannungsfest\\w*|esd(?:[- ][a-zäöüß]+)?|burst|surge|stoßspannung|kontaktentladung|luftentladung'
// Wort für Wort prüfen statt mit einem verschachtelten Muster: Das brauchte bei „MOSFET ------ 100 V" Minuten
const RATED_AT = new RegExp(`(?<![a-zäöüß])(?:(${PARTS})|(?:${TESTS}))`, 'g'), UNIT = '(?:[pnuµμm]?f|a|mω|ohm)', FILL_WORD = new RegExp(`^(?:mit|von|nach|max\\.?|min\\.?|mindestens|iec|en|[\\d.,-]+${UNIT}?)$`), FILL_PART = /^(?:für|bis|ab)$/, FILL_UNIT = new RegExp(`^${UNIT}$`)
/** Steht hinter dem letzten Bauteil- oder Prüfwort nur noch Beiwerk („MOSFET mit max. 100 V", „ESD nach IEC 61000-4-2, 8 kV")? */
function ratedBefore(before: string): boolean {
  RATED_AT.lastIndex = 0
  for (let m = RATED_AT.exec(before); m; RATED_AT.lastIndex = m.index + 1, m = RATED_AT.exec(before)) {
    const w = before.slice(m.index! + m[0].length).split(/[\s:,/(]+/).filter(Boolean)
    if (w.every((x, i) => FILL_WORD.test(x) || !!m[1] && FILL_PART.test(x) || FILL_UNIT.test(x) && i > 0 && /^[\d.,-]+$/.test(w[i - 1]))) return true
  }
  return false
}
const RATED_AFTER = new RegExp(`^[-\\s]*(?:${PARTS}|${TESTS})(?![a-zäöüß])`), LIVE = /(?<![a-zäöüß])(?:lädt|laden|aufladen|misst|messen|messung|schaltet|schalten|speist|überwach\w*|betreib\w*|zünd\w*)/, LOAD = /^[-\s]*(?:last|motor|versorgung|netz|eingang|leitung|batterie|akku|heiz|lampe|quelle|schiene|ausgang)/
/** Gehört die Spannung an der Stelle a–b direkt zu einem Bauteil oder einer Prüfung („MOSFET 100 V", „Isolation 2,5 kV")? Dann ist sie eine Festigkeit. Nur in der Nähe zu stehen genügt nicht: „lädt Kondensator auf 2 kV" */
export function isRated(text: string, a: number, b: number): boolean {
  const t = text.toLowerCase(), before = t.slice(Math.max(0, a - 45), a), after = t.slice(b, b + 25)
  return !LIVE.test(before) && !LOAD.test(after) && (ratedBefore(before) || RATED_AFTER.test(after))
}
/** „MOSFET 250 V", „Isolation 400 V": Festigkeit statt Netzspannung. Mit „AC", mit zwei Werten, als Entstörkondensator (X2, Y2) oder mit „für" (Kondensator für 250 V) bleibt es Netzspannung */
const mainsRated = (t: string, m: RegExpMatchArray): boolean => { const a = m.index!, near = t.slice(Math.max(0, a - 45), a + m[0].length + 25); return RATING.test(m[1]) && !m[2] && !m[3] && !/(?<![a-zäöüß])für\s+$/i.test(t.slice(0, a)) && !/(?<![a-zäöüß\d])[xy][12](?![a-zäöüß\d])/i.test(near) && isRated(t, a, a + m[0].length) }
/** Text ohne Festigkeiten, die wie eine Netzspannung aussehen, Stellen bleiben gleich */
export const hideRated = (t: string): string => [...t.matchAll(MAINS_NUM)].reduce((s, m) => mainsRated(t, m) ? s.slice(0, m.index!) + ' '.repeat(m[0].length) + s.slice(m.index! + m[0].length) : s, t)
/** „1.000 V", „1 000 V", „1'000 V" und „1 050 V" sind tausend und mehr Volt, auch mit geschütztem oder schmalem Leerzeichen aus kopiertem Text. Nachkommastellen dahinter ändern daran nichts („1.000,5 V"). „2 230 V" kann zweimal 230 V heißen und bleibt */
export const thousands = (t: string): string => t.replace(/(?<![\d.,])([1-9]\d{0,2})((?:\.\d{3})+|(?:['’]\d{3})+|[ \u00a0\u2009\u202f]0\d\d(?:[ \u00a0\u2009\u202f]\d{3})*|(?:[ \u00a0\u2009\u202f]\d{3}){2,})(?=(?:[.,]\d+)?\s*-?\s*k?v(?:olts?|ac|dc)?(?![a-zäöüß]))/gi, (_, x: string, y: string) => x + y.replace(/\D/g, ''))
/** „1,5 kV" in Volt; undefined: Drehzahlkonstante eines Motors („Motor 2300 KV") */
export const kiloVolts = (n: string, text = ''): number | undefined => { const v = Number(n.replace(',', '.')); return v >= 100 && /motor|\besc\b|bldc|brushless|bürstenlos|drohn|propeller/i.test(text) ? undefined : v * 1000 }
/** Übliche Netz- und Leitungsspannungen in kV: Groß geschrieben („110 KV") sind sie keine Drehzahlkonstante */
const GRID_KV = new Set([110, 132, 150, 220, 225, 330, 380, 400, 420, 500, 750]), GRID = /leitung|trafo|transformator|umspann|hochspannung|stromnetz|isolat|prüf/i
/** Netzspannung oder irgendeine Spannung über 60 V */
export function highVolt(label: string): boolean {
  const t = thousands(label); if (MAINS.test(t) || [...t.matchAll(MAINS_NUM)].some(m => !mainsRated(t, m))) return true
  return [...t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*(k?)v(?:olts?)?\s?(?:ac|dc)?(?![a-zäöüß])/gi)].some(m => (m[2] ? /KV/.test(m[0]) && Number(m[1]) >= 100 && !GRID_KV.has(Number(m[1])) && !GRID.test(t) ? 0 : kiloVolts(m[1], t) ?? 0 : Number(m[1].replace(',', '.'))) > 60 && !isRated(t, m.index!, m.index! + m[0].length))
}
export interface Division { /** baut build_design; fehlt, solange Pflichtfragen offen sind */ built?: string[]; /** ergänzt die KI danach, mit dem Weg */ add: { what: string; how: string }[]; /** erst mit dem Nutzer klären */ clarify: string[]; not_possible: { what: string; why: string }[]; steps: string }
/** undefined: Alles steckt im Baukasten, es gibt nichts aufzuteilen */
export function divide(plan: Pick<DesignPlan, 'blocks'>, byHand: readonly { what: string; how: string }[], o: { /** Pflichtfragen offen: Bausteine stehen noch nicht fest */ draft?: boolean; /** schon mit drop_missing weggelassen */ dropped?: readonly string[] } = {}): Division | undefined {
  if (!byHand.length) return undefined
  const no = byHand.filter(h => h.how.startsWith(NOT_POSSIBLE) || OUTSIDE.test(h.how) || highVolt(h.what)), ask = byHand.filter(h => !no.includes(h) && h.how.startsWith('Den Nutzer fragen')), add = byHand.filter(h => !no.includes(h) && !ask.includes(h))
  const count = new Map<string, number>(); for (const b of plan.blocks) count.set(b.block.title, (count.get(b.block.title) ?? 0) + 1)
  const low = (t: string) => t.toLowerCase().replace(/^[„"“]|["“”]$/g, ''), decided = (h: { what: string }) => !!o.dropped?.some(d => low(d).startsWith(low(h.what)) || low(h.what).startsWith(low(d))), left = [...add, ...no].filter(h => !decided(h)), settled = !o.draft && !ask.length && !left.length
  const steps = [
    ...(o.draft ? ['Zuerst die offenen Fragen klären, danach steht hier auch, was BoardLab selbst baut.'] : []),
    ...(settled ? ['Die Aufteilung ist entschieden, nicht noch einmal fragen: build_design.'] : ['Dem Nutzer diese Aufteilung zeigen und fragen, ob er so weitermachen will.',
      ...(ask.length ? ['Die Punkte unter clarify dabei klären und über wish_notes zuordnen.'] : []), ...(left.length ? [`Erst danach plan_design mit drop_missing für ${left.map(h => h.what).join(', ')}, soweit sie in blocking stehen, dann build_design.`] : ['Erst danach build_design.'])]),
    ...(add.length ? ['Aus add nur ergänzen, was der Nutzer haben will, jeden Punkt einzeln, jedes Teil mit Datenblatt und Bestand, und danach run_checks. Was so ergänzt ist, hat niemand außer dir geprüft: Das dem Nutzer sagen.'] : []),
    ...(no.length ? ['Punkte unter not_possible nicht auf der Platine nachbauen, auch nicht als Behelf.'] : [])
  ].join(' ')
  return { ...(o.draft ? {} : { built: [...count].map(([t, n]) => n > 1 ? `${n} × ${t}` : t) }), add: add.map(({ what, how }) => ({ what, how })), clarify: ask.map(h => h.what), not_possible: no.map(h => ({ what: h.what, why: h.how })), steps }
}
