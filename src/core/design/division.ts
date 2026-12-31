// Aufteilung eines Wunsches, der über den Baukasten hinausgeht: was BoardLab selbst baut, was die KI danach mit den Werkzeugen ergänzt, was
// nur der Nutzer beantwortet und was gar nicht geht. Eine Sackgasse („nicht baubar") wird so zu einem Weg, ohne etwas zu versprechen.
import type { DesignPlan } from './plan'

export const NOT_POSSIBLE = 'Geht mit BoardLab nicht'
/** Gehört nicht auf die Platine: Netzspannung, Ex-Bereich, vom Assistenten selbst als unmöglich eingeordnet. Nie zum Ergänzen vorschlagen */
const OUTSIDE = /außerhalb|^Nicht von Hand|^Laut Zuordnung nicht möglich/, MAINS = /netzspannung|hochspannung|stromnetz|lichtnetz|steckdose|schuko|drehstrom|starkstrom|kraftstrom/i
/** Übliche Netzspannungen als Zahl, auch mit „VAC" und als Paar (230/400 V) */
const MAINS_NUM = /(?<![\d.,])(1[12]0|2[2-5]0|3[89]0|400)\s*(\/\s*\d+\s*)?-?\s*v(?:olts?)?(ac)?(?![a-zäöüß])/gi
/** Netz- und Zwischenkreisspannungen, die keine übliche Nennspannung eines Bauteils sind: nie eine Festigkeit */
const NEVER_RATED = new Set([115, 127, 208, 220, 230, 240, 277, 311, 325, 380, 415, 440, 460, 480, 565, 690])

// ---------- Festigkeit oder anliegende Spannung? ----------
// Eine überflüssige Rückfrage ist harmlos, eine übersehene Netzspannung nicht. Darum gilt eine Spannung nur dann als Nennwert eines Teils oder einer Prüfung,
// wenn alles dafür spricht: Sie hängt direkt am Bauteilwort, dahinter endet die Angabe oder es folgen weitere Bauteilwerte, nirgends im Text steht ein
// Hinweis auf Netz, Wechselspannung oder eine geschaltete Last, und der Text besteht nur aus Bauteilangaben oder nennt selbst eine Kleinspannung als Versorgung.
const PRE = '(?:leistungs|schalt|keramik|folien|elektrolyt|tantal|stütz|stuetz|speicher|power|zener|z-|schottky-?|gleich)?'
/** Bauteile mit Nennspannung. Zusammensetzungen wie „Transistorverstärker" sind keine */
const PART = `${PRE}(?:mosfets?|fets?|igbts?|transistor(?:en|s)?|kondensator(?:en|s)?|capacitors?|elkos?|kerkos?|dioden?|diodes?)|schottkys?|schottky-?dioden?`
/** Schutzteile: Ihre Spannung richtet sich nach der Leitung. Bei Netzwerten zählt sie darum als Netzspannung */
const GUARD = 'varistor(?:en|s)?|(?:esd-)?tvs(?:-dioden?|-?diodes?)?'
const PULSE = 'esd(?:-?(?:schutz|festigkeit|prüfung|pruefung|test))?|burst|surge|stoßspannung|stossspannung|kontaktentladung|luftentladung', TEST = `isolations?(?:spannung|prüfung|pruefung|festigkeit)?|trennspannung|prüfspannung|pruefspannung|spannungsfest(?:igkeit)?|durchbruchspannung|nennspannung|sperrspannung|insulation|${PULSE}`
const EDGE = '(?<![a-zäöüß])', STOP = '(?![a-zäöüß])', NUM = '\\d+(?:[.,]\\d+)?'
/** Weitere Werte und Bauformen desselben Teils */
const VALUE = `(?:±?\\s*${NUM}\\s*(?:[pnuµμm]?f|[nuµμm]?h|m?a|m?w|m?ω|m?ohm|%|nc|°c)|to-?\\d+[a-z]*|sot-?\\d+(?:-\\d+)?|sod-?\\d+|d2?pak|smd|tht|[np]-?(?:kanal|channel)|x[5-7][rs]|npn|pnp|v)${STOP}`
const ALL = `${PART}|${GUARD}|${TEST}`
/** letztes Bauteilwort, danach bis zur Spannung nur Beiwerk („MOSFET mit max. 100 V", „ESD nach IEC 61000-4-2, 8 kV", „Elko 470 µF 100 V") */
const BEFORE = new RegExp(`${EDGE}(${ALL})${STOP}((?:[\\s:(/-]|(?:mit|von|max\\.?|min\\.?|mindestens|with|rated|für\\s+bis|bis)${STOP}|(?:nach\\s+)?(?:iec|en|din)\\s+[\\d-]{1,12}(?:\\s*,)?|${VALUE}){0,14})$`)
const AFTER = new RegExp(`^-?\\s*(${ALL})${STOP}`), VALUES = new RegExp(`^(?:[\\s/]*${VALUE})+`)
const END = new RegExp(`^\\s*[)\\]"“”„']*\\s*(?:$|[.,;:!?\\n]|(?:und|oder|sowie|and|or|plus|\\+)\\s+(?:\\d+\\s*(?:x|×|mal|stück)?\\s*)?(?:${ALL})${STOP})`)
/** Vor „250-V-MOSFET" darf nur stehen, was zu einer Teileangabe gehört; „Eingang 250 V MOSFET" ist etwas anderes */
const LEAD = new RegExp(`(?:^|[.,;:!?(\\n+]|${EDGE}(?:mit|und|oder|sowie|einem?r?n?|zwei|drei|vier|\\d+\\s*(?:x|×|mal|stück)?|with|and|a)\\s)\\s*[(„"“]?\\s*$`)
/** Nennt der Teilsatz davor eine Versorgung, einen Eingang oder ein „liegt an", ist die Zahl dahinter keine Festigkeit */
const FEEDS = /versorg|speis|eing[aä]ng|einga|ausg[aä]ng|betrieb|betreib|liegt|liegen|anlieg|schiene|leitung|quelle|spannung\s+(?:von|am|an)|supply|input|output|(?<![a-zäöüß])(?:an|am|auf|aus|hinter|vor|über|ueber|gegen|zwischen|at|to|from|across)(?![a-zäöüß])/
/** Hinweise auf Netz, Wechselspannung und Lasten am Netz. Geprüft wird ohne Umlaute, damit „Aussenleiter" und „Außenleiter" gleich zählen */
const HARD = /[~∼≈∿]|(?<![a-z])v?\s?a\.?\s?c\.?(?![a-z])|(?<![km])hz(?![a-z])|hertz|wechsel(?!wirk)|netz(?!werk|teil|geraet)|(?<![a-z])mains|(?<![a-z])grid(?![a-z])|line\s?voltage|household|aussenleiter|neutralleiter|nullleiter|schutzleiter|leiterspannung|phasenan|phasenab|gleichricht|rectif|zwischenkreis|dc[- ]?link|steckdose|schuko|outlet|(?<![a-z])wall(?![a-z])|kraftstrom|starkstrom|drehstrom|dreiphas|three[- ]?phase|hochspannung|high[- ]?voltage|triac|thyristor|hausanschluss|hausinstall|sicherungskasten/
const SOFT = /netz(?!werk)|power\s?supply|phase|dimm|leucht|lampe|(?<![a-z])lamps?(?![a-z])|licht|birne|(?<![a-z])lights?(?![a-z])|(?<!ab)schalt(?!plan|ung(?!en)|regl|kreis|bild|frequenz|transistor|zeit|verlust)|schalten|switch|pump|ventil|valve|heiz|heat|kompress|compress|motor|antrieb|umricht|wechselricht|invert|drehzahl|(?<![a-z])last(?:en)?(?![a-z])|(?<![a-z])loads?(?![a-z])|verbrauch|(?<!ge)schuetz(?!t)|contactor|relais|relay|(?<![a-z])herd|(?<![a-z])ofen|kessel|boiler|kuehl|klimaan|trafo|transform|generator|photovolt|(?<![a-z])pv(?![a-z])|solar|wallbox|ladesaeul|(?<![a-z])lad(?:en|et|ung)|laedt|haushalt|maschine|geraet|(?<![a-z])l[123](?![a-z\d])/
/** Kleinspannung mit ihrem eigenen Bezugswort („12 V Eingang", „Versorgung mit 24 V"): sagt nichts über die Zahl danach */
const LOWPAIR = /(?<![\d.,])(?:[1-5]?\d|60)(?:[.,]\d+)?\s*-?\s*v(?:olts?)?\s+(?:(?:am|an|als|für|fuer|der|die)\s+)?[a-zäöüß-]+|(?:versorg\w*|speis\w*|eingang\w*|betrieb\w*|supply|input)\s+(?:mit\s+|von\s+|an\s+|with\s+)?(?<![\d.,])(?:[1-5]?\d|60)(?:[.,]\d+)?\s*-?\s*v(?:olts?)?(?![a-zäöüß])/g
const flat = (t: string) => t.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
/** Sagt der Text etwas über Netz, Wechselspannung oder eine Last, die daran hängen kann? */
export const mainsHint = (t: string): boolean => { const f = flat(t); return HARD.test(f) || SOFT.test(f) }
/** Wörter, die in einer reinen Teileangabe vorkommen: Bleibt sonst nichts übrig, beschreibt der Text nur das Teil */
const ONLY = new RegExp(`${EDGE}(?:${ALL}|optokoppler|optocoupler|treiber|gate-?treiber|mit|von|max\\.?|min\\.?|mindestens|für|bis|nach|iec|en|din|und|oder|sowie|ein(?:e[mnrs]?)?|zwei|drei|vier|stück|mal|x|with|and|rated|a)${STOP}`, 'g')
const VOLTS = new RegExp(`${EDGE}(?<![\\d.,])(${NUM})\\s*-?\\s*(k?)v(?:olts?)?(?![a-zäöüß])`, 'g')
interface Bound { word: string; from: number; to: number }
/** Bauteil- oder Prüfwort, an dem die Spannung a–b direkt hängt */
function boundTo(t: string, a: number, b: number): Bound | undefined {
  const pre = t.slice(Math.max(0, a - 70), a), tail = (k: number) => END.test(t.slice(k + (VALUES.exec(t.slice(k))?.[0].length ?? 0)))
  // „110 bis 250 V", „110/250 V": ein Bereich, keine einzelne Nennspannung
  if (/\d\s*v?(?:olt)?\s*(?:bis|to|oder|und|[-–—/])\s*$/.test(pre)) return undefined
  const m = BEFORE.exec(pre); if (m && tail(b)) return { word: m[1], from: a - (pre.length - m.index), to: b }
  const n = AFTER.exec(t.slice(b)); return n && LEAD.test(pre) && tail(b + n[0].length) ? { word: n[1], from: a, to: b + n[0].length } : undefined
}
/** Gehört die Spannung an der Stelle a–b sicher zu einem Bauteil oder einer Prüfung („MOSFET 100 V", „Isolation 2,5 kV")? Im Zweifel nein: Dann wird nachgefragt */
export function isRated(text: string, a: number, b: number): boolean {
  const t = text.toLowerCase(), own = /^(\d+(?:[.,]\d+)?)\s*-?\s*(k?)v/.exec(t.slice(a)), kilo = own?.[2] === 'k', volts = own ? Number(own[1].replace(',', '.')) * (kilo ? 1000 : 1) : NaN
  if (!own || NEVER_RATED.has(volts) || /^\s*-?\s*(?:ac|dc|~)/.test(t.slice(b))) return false
  // Entladungen in kV liegen nie als Versorgung an; hier sperren nur die eindeutigen Netzhinweise
  const pre = t.slice(Math.max(0, a - 70), a), pulse = kilo && new RegExp(`${EDGE}(?:${PULSE})${STOP}[^.;]{0,40}$`).test(pre)
  if (HARD.test(flat(t))) return false
  if (pulse && BEFORE.test(pre)) return true
  // Unter 110 V ist es keine Netzspannung: „Motorsteuerung 48 V mit MOSFET 100 V" ist üblich, dort muss nur die Zahl selbst am Bauteil hängen
  if (volts >= 110 && SOFT.test(flat(t))) return false
  const w = boundTo(t, a, b); if (!w || FEEDS.test(t.slice(0, w.from).split(/[,.;:!?\n]/).pop()!.replace(LOWPAIR, ' '))) return false
  if (new RegExp(`^(?:${GUARD})$`).test(w.word) && [...`${text.slice(a, b)} `.matchAll(MAINS_NUM)].length) return false
  if (/(?<![a-zäöüß\d])[xy][12](?![a-zäöüß\d])/.test(t)) return false
  const rest = t.replace(new RegExp(`${NUM}\\s*-?\\s*k?v(?:olts?)?(?![a-zäöüß])|${VALUE}|[\\d-]{4,12}`, 'g'), ' ').replace(ONLY, ' ').replace(/[^a-zäöüß]/g, '')
  return !rest || /(?<![a-z])usb(?![a-z])/.test(t) || [...t.matchAll(VOLTS)].some(m => { const v = Number(m[1].replace(',', '.')), i = m.index!; return !m[2] && v >= 5 && v <= 60 && !boundTo(t, i, i + m[0].length) })
}
/** Text ohne Festigkeiten, die wie eine Netzspannung aussehen, Stellen bleiben gleich */
export const hideRated = (t: string): string => [...t.matchAll(MAINS_NUM)].reduce((s, m) => isRated(t, m.index!, m.index! + m[0].length) ? s.slice(0, m.index!) + ' '.repeat(m[0].length) + s.slice(m.index! + m[0].length) : s, t)
/** „1.000 V", „1 000 V", „1'000 V" und „1 050 V" sind tausend und mehr Volt, auch mit geschütztem oder schmalem Leerzeichen aus kopiertem Text. Nachkommastellen dahinter ändern daran nichts („1.000,5 V"). „2 230 V" kann zweimal 230 V heißen und bleibt */
export const thousands = (t: string): string => t.replace(/(\d\s*-?\s*k?v)[\s_]?(?:rms|eff)(?![a-zäöüß])\.?/gi, '$1 AC').replace(/(?<![\d.,])([1-9]\d{0,2})((?:\.\d{3})+|(?:['’]\d{3})+|[ \u00a0\u2009\u202f]0\d\d(?:[ \u00a0\u2009\u202f]\d{3})*|(?:[ \u00a0\u2009\u202f]\d{3}){2,})(?=(?:[.,]\d+)?\s*-?\s*k?v(?:olts?|ac|dc)?(?![a-zäöüß]))/gi, (_, x: string, y: string) => x + y.replace(/\D/g, ''))
/** „1,5 kV" in Volt; undefined: Drehzahlkonstante eines Motors („Motor 2300 KV") */
export const kiloVolts = (n: string, text = ''): number | undefined => { const v = Number(n.replace(',', '.')); return v >= 100 && /motor|\besc\b|bldc|brushless|bürstenlos|drohn|propeller/i.test(text) ? undefined : v * 1000 }
/** Übliche Netz- und Leitungsspannungen in kV: Groß geschrieben („110 KV") sind sie keine Drehzahlkonstante */
const GRID_KV = new Set([110, 132, 150, 220, 225, 330, 380, 400, 420, 500, 750]), GRID = /leitung|trafo|transformator|umspann|hochspannung|stromnetz|isolat|prüf/i
/** Netzspannung oder irgendeine Spannung über 60 V */
export function highVolt(label: string): boolean {
  const t = thousands(label); if (MAINS.test(t) || [...t.matchAll(MAINS_NUM)].some(m => !isRated(t, m.index!, m.index! + m[0].length))) return true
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
