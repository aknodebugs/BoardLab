// Geführter Ablauf vom Wunsch bis zur Fertigung in zehn Stufen: Jede hat eine feste Bedingung, und es gibt immer genau einen
// nächsten Schritt. Dazu die Texte, mit denen plan_design und build_design den Nutzer fragen lassen – passend zum Programm:
// ask_user nur, wenn es angemeldet ist, sonst Fragen im Chat.
import { clip } from './fit'
import type { Assumption, Briefing, DesignQuestion } from '../core/design/questions'

/** Wie der Nutzer gefragt wird: chat = kein Werkzeug dafür, tool = ask_user stellt eine Frage, form = ask_user zeigt ein Formular mit allen */
export type AskVia = 'chat' | 'tool' | 'form'
/** Freigabe der Annahmen: confirmed = der Nutzer hat die Liste gesehen und zugestimmt, decide = er hat gesagt „entscheide selbst" */
export type Approval = 'confirmed' | 'decide'

export function askText(via: AskVia, more = 0): string {
  const rest = more ? ` Danach folgen noch ${more} weitere Fragen.` : ''
  if (via === 'form') return `ask_user ohne Angaben aufrufen: Es zeigt dem Nutzer alle offenen Fragen in einem Formular und übernimmt die Antworten; danach plan_design erneut (derselbe text).${rest}`
  if (via === 'tool') return `Jede Frage aus open_questions dem Nutzer mit ask_user stellen (field mitgeben, Vorschlag und Folge nennen) – die Antwort gilt, auch eine eigene. Danach plan_design erneut aufrufen (derselbe text); was ask_user nicht selbst übernommen hat, über answers {"<field>": "<Antwort>"} mitgeben.${rest}`
  return `Stelle dem Nutzer die Fragen aus open_questions jetzt im Chat, alle in einer Nachricht, je mit Vorschlag (suggest) und Folge, und warte auf seine Antwort. Nichts selbst beantworten. Danach plan_design mit demselben text und answers {"<field>": "<Antwort im Wortlaut>"}; „egal" ist erlaubt, dann gilt der Vorschlag.${rest}`
}
export function approveText(via: AskVia): string {
  const how = via === 'form' ? 'ask_user ohne Angaben zeigt die Liste zur Freigabe.' : via === 'tool' ? 'Zeig ihm assumptions und coverage.open und frag mit ask_user einmal: „Passt das so?" (Ja, so bauen / Etwas ändern).' : 'Zeig ihm assumptions und coverage.open im Chat, frag einmal „Passt das so, oder soll etwas anders sein?" und warte.'
  return `Alle Pflichtfragen sind geklärt. Vor dem Bau gibt der Nutzer die Annahmen einmal frei: ${how} Änderungen über answers {"<field>": "…"}; stimmt er zu, ${via === 'form' ? 'build_design ohne Angaben' : 'build_design mit approval "confirmed"'}. Sagt er ausdrücklich „entscheide selbst", approval "decide".`
}
/** Fragen knapp für die Antwort: Folge gleich bei der Option, Leeres weglassen */
export const showQuestion = (q: DesignQuestion) => {
  const effects = Object.fromEntries(q.options.map((o, i) => [o, q.effects[i]] as const).filter(([, e]) => e))
  return { field: q.field, question: q.question, options: q.options, ...(q.suggest ? { suggest: q.suggest } : { suggest: null }), ...(q.why ? { why: q.why } : {}), ...(Object.keys(effects).length ? { effects } : {}) }
}
export const showAssumption = (a: Assumption) => ({ field: a.field, text: a.text, ...(a.options?.length ? { or: clip(a.options, 3, 'eigene Antworten gehen auch') } : {}) })

/** Fehlertext von build_design, solange Fragen offen oder die Annahmen nicht freigegeben sind */
export function notYet(b: Pick<Briefing, 'questions' | 'more'>, assumptions: Assumption[], open: string[], via: AskVia): string {
  if (b.questions.length) return `Nicht gebaut – ${b.questions.length + b.more === 1 ? 'eine wichtige Frage ist' : `${b.questions.length + b.more} wichtige Fragen sind`} offen: ${b.questions.map(q => `field "${q.field}": ${q.question} (${q.options.join(' / ')}${q.suggest ? `; Vorschlag: ${q.suggest}` : ''})`).join(' | ')} — ${askText(via, b.more)}`
  return `Nicht gebaut – die Annahmen sind noch nicht freigegeben: ${assumptions.map(a => a.text).join(' | ')}${open.length ? ` — Nicht umgesetzt würde: ${open.join('; ')}` : ''} — ${approveText(via)}`
}

// ---------- Stufen ----------
export interface StageFacts {
  /** offene Platine: '' = keine */
  project: string
  /** Plan vorhanden */
  planned: boolean; blocking: number; questions: number; approved: boolean
  /** Platine: Teile im Schaltplan und auf der Platine, Fehler */
  schParts: number; schErrors: number; parts: number; unplaced: number; overlaps: number
  tracks: number; open: number; ruleErrors: number
  reviewErrors: number
  /** Abweichungen vom Wunsch, an der Platine gezählt (design/built.ts) */
  wrong?: string[]
  /** Bild des jetzigen Stands angesehen */
  seen: boolean
  /** Note des jetzigen Stands; undefined = nicht bewertet */
  score?: number; rounds: number
  /** Schlussprüfung für den jetzigen Stand gelaufen */
  released: boolean
  /** Schlussprüfung gelaufen, aber nicht bestanden: offene Punkte, die das Layout nicht löst */
  pending?: string[]
  /** Fertigungsdaten für den jetzigen Stand geschrieben */
  exported: boolean
}
export interface Next { tool: string; args?: object; why: string }
export interface StageReport { stage: number; name: string; done: string[]; todo: string[]; next: Next; rules?: string[] }
export const STAGES = ['Anforderungen', 'Rückfragen', 'Annahmen freigeben', 'Schaltplan', 'Schaltung prüfen', 'Anordnung', 'Verlegung', 'Kritik am Bild', 'Nachbessern', 'Fertigungsfreigabe'] as const
/** Ab dieser Note und nach so vielen Runden endet das Nachbessern */
export const GOOD_SCORE = 80, MAX_ROUNDS = 4

const PLACE_RULES = ['Stützkondensator direkt an seinen Versorgungspin, Weg zur Masse kurz.', 'Stecker und Klemmen an die Kante, Schutzbauteile direkt dahinter.', 'Funkmodul mit der Antenne an die Kante, darunter und davor kein Kupfer.', 'Schaltregler: Eingangskondensator, IC und Spule eng zusammen.', 'Teile nach Funktion gruppieren und in Reihen ausrichten.']
const ROUTE_RULES = ['Versorgung als Fläche oder breiter Stamm, nie als dünne Kette.', 'USB und CAN als Paar nebeneinander (set_net_rules pair_gap), gleiche Lage, gleich lang.', 'Gerade aus dem Pad, nur 0°/45°/90°, nicht unter dem Funkmodul und nicht zwischen den Pads kleiner Teile.', 'Masse unten durchgehend, keine langen Schlitze.']
const LOOP_RULE = ['Bild ansehen, die drei schlimmsten Stellen benennen, beheben, mit snapshot vergleichen; schlechter = zurück.']

/** Wo steht der Entwurf, was fehlt, was ist als Nächstes dran? has = ist das Werkzeug angemeldet? */
export function stageOf(f: StageFacts, has: (tool: string) => boolean, via: AskVia): StageReport {
  const done: string[] = [], at = (stage: number, todo: string[], next: Next, rules?: string[]): StageReport => ({ stage, name: STAGES[stage - 1], done, todo, next, ...(rules ? { rules } : {}) })
  const ask = (args?: object): Next => via === 'chat' ? { tool: 'plan_design', args: { answers: { '<field>': '<Antwort des Nutzers>' } }, why: 'erst den Nutzer im Chat fragen und auf die Antwort warten' } : { tool: 'ask_user', ...(args ? { args } : {}), why: 'der Nutzer entscheidet' }
  // ohne gebaute Platine zählt der Plan; ist eine offen, zählt die Platine
  if (!f.parts && !f.schParts) {
    if (!f.planned) return at(1, ['Wunsch des Nutzers planen'], { tool: 'plan_design', args: { text: '<Wunsch des Nutzers im Wortlaut>' }, why: 'noch kein Plan' })
    if (f.questions || f.blocking) return at(f.blocking ? 1 : 2, [...(f.blocking ? [`${f.blocking} Sperre(n) auflösen`] : []), `${f.questions} Pflichtfrage(n) klären`], ask())
    done.push('Anforderungen vollständig', 'Pflichtfragen beantwortet')
    if (!f.approved) return at(3, ['Nutzer gibt die Annahmen frei'], via === 'chat' ? { tool: 'build_design', args: { approval: 'confirmed' }, why: 'erst nach seinem Ja: Annahmen im Chat zeigen und warten' } : ask())
    done.push('Annahmen freigegeben')
    return at(4, ['Entwurf bauen'], { tool: 'build_design', why: 'Schaltplan, Platine, Anordnung und Verlegung entstehen in einem Schritt' })
  }
  done.push(`Platine „${f.project}" offen`)
  if (f.schErrors) return at(4, [`${f.schErrors} Fehler im Schaltplan beheben`], { tool: 'schematic_netlist', why: 'nennt die Fehler mit Pins' })
  if (f.schParts) done.push('Schaltplan ohne Fehler')
  if (f.schParts && !f.parts) return at(4, ['Schaltplan auf die Platine übernehmen'], { tool: 'sync_to_board', why: 'die Platine ist noch leer' })
  if (f.wrong?.length) return at(4, f.wrong.map(w => `anders gebaut als gewünscht: ${w}`), { tool: 'plan_design', args: { answers: { 'counts.load': '<Anzahl>' } }, why: 'erst das Richtige bauen, dann verfeinern; hat der Nutzer es seitdem selbst so gewollt: accept_warning, keys mit genau diesem Punkt (accept_warning list nennt ihn), je Aufruf einer' })
  if (f.reviewErrors) return at(5, [`${f.reviewErrors} Fehler in der Schaltungsprüfung klären`], { tool: 'design_review', why: 'Schaltungsfehler vor dem Verlegen beheben' })
  done.push('Schaltungsprüfung ohne Fehler (Pinbelegungen trotzdem mit dem Datenblatt abgleichen)')
  if (f.unplaced || f.overlaps) return at(6, [...(f.unplaced ? [`${f.unplaced} Bauteile liegen neben der Platine`] : []), ...(f.overlaps ? [`${f.overlaps} Kollisionen`] : [])], f.tracks ? { tool: 'place_parts', why: 'einzelne Teile setzen; auto_place entfernt alle Leiterbahnen' } : { tool: 'auto_place', why: 'erst anordnen, dann verlegen' }, PLACE_RULES)
  done.push('alle Bauteile ohne Kollision angeordnet')
  if (f.open) return at(7, [`${f.open} Verbindungen offen`], { tool: 'route_all', why: 'vorher prüfen, ob die Anordnung stimmt' }, ROUTE_RULES)
  if (f.ruleErrors) return at(7, [`${f.ruleErrors} Regelfehler beheben`], { tool: 'run_drc', why: 'nennt Ort und Art' }, ROUTE_RULES)
  done.push('alles verbunden, keine Regelfehler')
  const look = has('critique_board') ? 'critique_board' : 'view_board'
  if (!f.seen) return at(8, ['Bild ansehen und die schlimmsten Stellen benennen'], { tool: look, why: 'Prüfungen sehen nicht alles – das Bild zeigt Umwege, dünne Versorgung und schlechte Anordnung' }, [...PLACE_RULES, ...ROUTE_RULES])
  done.push('Bild angesehen')
  if (f.score === undefined && !f.released && !f.pending?.length) return at(9, ['Layout bewerten'], { tool: 'score_design', why: 'Vergleichswert für die Nachbesserung' }, LOOP_RULE)
  if (f.score !== undefined && f.score < GOOD_SCORE && f.rounds < MAX_ROUNDS) return at(9, [`Note ${f.score}, Ziel ${GOOD_SCORE} (Runde ${f.rounds + 1} von höchstens ${MAX_ROUNDS})`], { tool: look, why: 'die drei schlimmsten Stellen beheben (place_parts, reroute_nets, add_pour, add_track), dann neu bewerten' }, [...LOOP_RULE, ...ROUTE_RULES])
  if (f.score !== undefined) done.push(f.score >= GOOD_SCORE ? `Note ${f.score}` : `Note ${f.score} nach ${f.rounds} Runden – Mängel offen nennen`)
  // schon geprüft, Rest ist Sache des Nutzers: nicht noch einmal prüfen, sondern fragen
  if (!f.released && f.pending?.some(t => t.startsWith('KI-Prüfung'))) return at(10, f.pending, { tool: 'review_board', why: 'ohne Angaben aufrufen, jeden Schritt samt Gegenprobe beantworten, dann release_check; vorher ist nichts bestellfertig' })
  if (!f.released && f.pending?.length) return at(10, f.pending, { tool: 'export_fab', why: 'erst dem Nutzer die offenen Punkte nennen und fragen: ergänzen (not_implemented nennt den Weg) oder so lassen? Nur nach seinem Ja aufrufen' })
  if (!f.released) return at(10, ['Schlussprüfung'], { tool: has('release_check') ? 'release_check' : 'run_checks', why: 'vorher nichts „fertig" nennen' })
  done.push('Schlussprüfung gelaufen – ihr Urteil gilt')
  if (!f.exported) return at(10, ['Offene Punkte dem Nutzer nennen, dann Fertigungsdaten schreiben'], { tool: 'export_fab', why: 'erst, wenn die Schlussprüfung keine Sperre nennt; bestellen muss der Nutzer selbst' })
  return at(10, ['Der Nutzer entscheidet über die Bestellung'], { tool: 'bringup_checklist', why: 'Inbetriebnahme des ersten Musters vorbereiten' })
}

/** Nächster Schritt nach einem einzelnen Handgriff – kurz, damit niemand nach dem Ändern ohne Prüfung aufhört */
export const afterStep = (tool: string, out: unknown): string | undefined => {
  const o = out as { open_after?: number; outside?: unknown[] } | null
  if (!o || typeof o !== 'object' || Array.isArray(o) || 'next' in o) return undefined
  if (tool === 'move_component' || tool === 'place_parts') return 'Netze an diesen Bauteilen mit reroute_nets neu verlegen, dann check_layout und view_board.'
  if (tool === 'auto_place') return o.outside?.length ? 'Bauteile außerhalb der Platine (outside): set_outline oder place_parts, dann view_board.' : 'Anordnung mit view_board ansehen, dann route_all.'
  if (tool === 'add_track') return 'check_layout: kein neuer Abstandsfehler? Dann view_board.'
  if (tool === 'route_all') return o.open_after ? `Noch ${o.open_after} offen: Bauteile auseinanderrücken (place_parts, auto_place mit größerem gap) und route_all erneut, sonst add_track von Hand.` : 'Bild mit view_board ansehen (Umwege, dünne Versorgung), dann run_checks.'
  return undefined
}
