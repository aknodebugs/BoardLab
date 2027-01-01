// Autonomer Entwurf (Stufe 4): vom Satz „Was soll die Platine können?" bis zu den Fertigungsdaten.
// Die Phasen laufen über dieselben Werkzeuge wie der Chat (live: jede Änderung erscheint in der App und ist
// rückgängig zu machen). Das Sprachmodell versteht nur den Auftrag und schreibt am Ende die Einschätzung –
// Schaltung, Platzierung, Routing und Bewertung sind geprüfter Code, damit auch kleine lokale Modelle ans Ziel kommen.
// Gefragt wird nur, was wirklich beim Nutzer liegt: fehlende Pflichtangaben, Widersprüche, die Freigabe des Plans
// und Mehrkosten (4 Lagen).
import type { ToolRunner } from './local'
import { LAYOUT_READY } from '../core/quality/limits'
import { applyAnswerEx, blockQuestion, checkRequirements, coerceRequirements, coverage, coverageGaps, defaultRequirements, keepsUnbuildable, mergeMissing, missingLabel, normalizeRequirements, statesMcu, withdrawsMissing, openQuestions, parseRequirements, validateRequirements, withoutMissing, type Coverage, type Feature, type Requirements } from '../core/design/requirements'
import { applySuggestions, costOf, fmtCost, mergeModel, parseChoice, suggest, suggestPrompt, suggestSchema, type Suggestion } from '../core/design/suggest'
import { availableControllers, controllerById, controllerShort, isAvailable } from '../core/design/controllers'
import { briefing, catalogAnswer, isDeviceQuestion, knownAfter, openFromAnswers } from '../core/design/questions'
import type { Unheard, WishNote } from '../core/design/unheard'

/** Schlusssatz, wenn der Nutzer bewusst bei etwas bleibt, das der Baukasten nicht bauen kann – ehrlich, ohne weitere Rückfrage. */
const stayText = (req: Requirements, note?: string): string =>
  `Nichts gebaut: ${note ?? 'Du bleibst bei einer Wahl, die der Baukasten nicht bauen kann.'} ${checkRequirements(req).filter(x => x.blocking).map(x => x.text).join(' | ')} Soll doch mit etwas anderem gebaut werden, den Auftrag mit dieser Angabe neu starten oder als Nachtrag schreiben.`
import { coerceRevision, diffRequirements, EXTRA_NAMES, FEATURE_NAMES, REVISE_SCHEMA, reviseRequirements, revisePrompt, supplyText } from '../core/design/revise'

export type PhaseId = 'anforderungen' | 'ergaenzungen' | 'architektur' | 'schaltplan' | 'verlegen' | 'bewerten' | 'verbessern' | 'freigabe'
export const PHASES: { id: PhaseId; title: string }[] = [
  { id: 'anforderungen', title: 'Anforderungen klären' },
  { id: 'ergaenzungen', title: 'Mitdenken: Ergänzungen' },
  { id: 'architektur', title: 'Architektur und Bauteile' },
  { id: 'schaltplan', title: 'Schaltplan und Platzierung' },
  { id: 'verlegen', title: 'Verlegen' },
  { id: 'bewerten', title: 'Bewerten' },
  { id: 'verbessern', title: 'Selbst verbessern' },
  { id: 'freigabe', title: 'Fertigungsdaten und Bericht' }
]
export type PhaseState = 'offen' | 'läuft' | 'fertig' | 'fehler' | 'übersprungen'
export interface LogLine { kind: 'info' | 'entscheidung' | 'frage' | 'antwort' | 'warnung'; text: string }
export interface ScoreView { /** Layoutnote 0–100; null = nicht bewertbar */ score: number | null; grade: string; gates: { ok: boolean; title: string; detail: string; /** false: nicht geprüft */ checked?: false }[]; parts: { part: string; points: number; max: number; detail: string }[]; hints: string[]; facts: Record<string, number> }
export interface PlanView { blocks: { id: string; title: string; why: string }[]; gpio: { signal: string; pin: string; why: string }[]; decisions: string[]; board: { w: number; h: number; layers: number }; warnings: string[]; /** Versorgungsbaum als eingerückte Zeilen (woher jede Spannung kommt) */ supply?: string[] }
export interface RoundView { n: number; what: string; score: number | null; open: number; kept: boolean }
export interface EntwurfProgress {
  state: 'läuft' | 'fertig' | 'abgebrochen' | 'fehler'
  phases: { id: PhaseId; title: string; state: PhaseState; detail?: string }[]
  log: LogLine[]
  req?: Requirements
  plan?: PlanView
  score?: ScoreView
  rounds: RoundView[]
  assessment?: string
  folder?: string
  message?: string
  seconds: number
  /** der Auftrag (für Nachträge nach dem Ende) */
  text?: string
  /** sicher bekannte Felder der Anforderungen (für Nachträge: nicht noch einmal fragen) */
  known?: string[]
  /** Ergänzungen, die schon angeboten wurden (bei Nachträgen nicht noch einmal), die Auswahl und Ideen des Modells */
  suggest?: { list: Suggestion[]; picked: string[]; ideas: string[] }
  /** nach dem Ende: Nachträge lassen sich einarbeiten (Anforderungen stehen fest) */
  revisable?: boolean
  /** der Plan wurde freigegeben („So bauen") – nur dann bauen Nachträge ohne erneute Freigabe */
  approved?: boolean
  /** Auftragserfüllung: was vom Auftrag im Plan steckt und was nicht (die Note bewertet nur das Layout) */
  coverage?: Coverage
  /** „fehlt im Baukasten"-Sätze, die herausgenommen wurden, um trotzdem zu bauen – bleiben als nicht umgesetzt stehen */
  dropped?: string[]
  /** Zuordnungen des Nutzers zu nicht gehörten Satzteilen – gelten auch für Nachträge */
  wishNotes?: WishNote[]
}
/** Auswahl-Rückfrage: angehakte Ergänzungen; Antwort als JSON {pick: string[], other: string} oder Text („Empfohlene übernehmen"). */
export interface ChooseSpec { items: Suggestion[]; ideas: string[]; qty: number }

/** Was zu einer Frage gehört, damit sie sich ohne Vorwissen beantworten lässt. Bei der Freigabe des Plans: Annahmen, Warnungen und was fehlt. */
export interface AskMore { suggest?: string; why?: string; effects?: string[]; plan?: { assumptions: string[]; warnings: string[]; open: string[] } }
export interface EntwurfDeps {
  tools: ToolRunner
  /** Rückfrage an den Nutzer; Antwort als Text (Vorschlag oder frei) */
  ask: (question: string, options: string[], choose?: ChooseSpec, more?: AskMore) => Promise<string>
  /** Sprachmodell: Auftrag → Anforderungen als JSON (optional; ohne liest der Stichwort-Parser) */
  understand?: (text: string) => Promise<unknown>
  /** Sprachmodell: Aufgabe mit JSON-Schema → JSON (Empfehlungen beim Mitdenken, Deutung von Nachträgen; optional) */
  json?: (prompt: string, schema: object) => Promise<unknown>
  /** Sprachmodell: Einschätzung des Ergebnisses als Text (optional) */
  assess?: (prompt: string) => Promise<string>
  signal: AbortSignal
  now?: () => number
  /** Nachträge des Nutzers seit dem letzten Abruf („doch 24 V", „noch eine LED") – werden übernommen, ab der Architektur wird neu geplant */
  notes?: () => string[]
}
class Restart extends Error {}
export interface EntwurfOptions {
  text: string
  /** Zielordner der Fertigungsdaten (Standard: Dokumente/BoardLab/<Name>-<Datum>) */
  folder?: string
  /** höchstens so viele Verbesserungsrunden */
  maxRounds?: number
  /** Plan vor dem Bauen bestätigen lassen (Standard ja) */
  confirmPlan?: boolean
  /** Ergänzungen vorschlagen (Standard ja) */
  suggest?: boolean
  /** Nachtrag zu einem fertigen Entwurf: dessen Stand, die Änderung wird eingearbeitet, ab „Mitdenken" geht es neu */
  resume?: { last: EntwurfProgress; note: string }
}

/** Grund einer Ausnahme in einer Zeile; auch wenn kein Error geworfen wurde oder der Text leer ist */
const why = (e: unknown): string => (e instanceof Error ? e.message : String(e ?? '')).trim().slice(0, 120) || 'keine Angabe'
/** Felder, die der Stichwort-Parser sicher erkannt hat, gehen der Deutung des Modells vor (Regex irrt seltener als ein kleines Modell). */
export function mergeRequirements(llm: Requirements, parsed: Requirements, known: string[]): Requirements {
  // Funktionen: Hat der Parser welche erkannt, gelten seine – dazu die des Modells, für die der Auftrag einen Anhalt hat
  // („Temperaturlogger" → I²C). Ohne Anhalt kommen sie nicht still dazu (Modelle dichten gern USB-Seriell oder I²C dazu),
  // der Ablauf fragt nach (modelOnlyFeatures). Findet der Parser keine, übernimmt das Modell.
  const not = new Set(known.filter(k => k.startsWith('not:')).map(k => k.slice(4)))
  const hinted = llm.features.filter(f => !parsed.features.includes(f) && featureHinted(f, parsed.summary))
  const features = (parsed.features.length ? [...parsed.features, ...hinted] : [...new Set(llm.features)]).filter(f => !not.has(f))
  const r: Requirements = { ...llm, power: { ...llm.power }, counts: { ...llm.counts }, board: { ...llm.board }, features }
  for (const k of known) {
    if (k === 'power') r.power = { ...parsed.power }
    else if (k === 'board') r.board = { ...parsed.board }
    else if (k.startsWith('counts.')) { const c = k.slice(7) as keyof Requirements['counts']; (r.counts as Record<string, number | undefined>)[c] = parsed.counts[c] }
    else if (k === 'features') continue
    else if (k in parsed) (r as unknown as Record<string, unknown>)[k] = (parsed as unknown as Record<string, unknown>)[k]
  }
  // Mikrocontroller: Nennt der Text keinen (dann kennt ihn der Parser nicht), bleibt ein „none" des Modells stehen –
  // außer eine Funktion braucht die Steuerung (kleine Modelle setzen gern „none", obwohl CAN, Motoren oder Lasten sie
  // brauchen): dann gilt die Voreinstellung, und weil das Feld unbekannt bleibt, fragt der Ablauf nach.
  if (!known.includes('mcu')) r.mcu = llm.mcu === 'none' && !needsMcu({ ...r, extras: parsed.extras }) ? 'none' : parsed.mcu
  // Platine (Größe, Lagen): nur, was im Text steht – Modelle setzen sonst gern 4 Lagen, die niemand verlangt hat
  r.board = { ...parsed.board }
  // Anzahl nur für Funktionen, die es gibt; eine Funktion des Parsers ohne Anzahl vom Modell behält seine
  for (const k of ['led', 'load', 'motor'] as const) {
    if (!features.includes(k)) r.counts[k] = 0
    else if (!(r.counts[k] > 0)) r.counts[k] = parsed.counts[k]
  }
  // Fehlt im Baukasten: Parser und Modell zusammen (das Modell kennt „SD-Karte", „Ethernet" auch in anderen Worten)
  const missing = mergeMissing(parsed.missing, llm.missing, parsed.summary)
  if (missing.length) r.missing = missing; else delete r.missing
  r.summary = parsed.summary || llm.summary
  // abhängige Felder wieder stimmig machen (3,3 V für den Mikrocontroller, Anzahl ↔ Funktion)
  const out = normalizeRequirements(r)
  // Versorgung noch offen (wird nachgefragt): Aus einem geratenen „Akku" des Modells folgt noch kein Laderegler
  if (!known.includes('power') && !features.includes('lipo')) out.features = out.features.filter(f => f !== 'lipo')
  return out
}

/** Funktionen, die Steuersignale brauchen – mit ihnen (oder Tastern, Eingängen, Messung) ist „ohne Mikrocontroller" ein Widerspruch. */
const MCU_FEATURES: Feature[] = ['can', 'rs485', 'i2c', 'motor', 'led', 'load', 'wifi']
const needsMcu = (r: Pick<Requirements, 'features' | 'extras'>): boolean => r.features.some(f => MCU_FEATURES.includes(f)) || !!r.extras?.some(e => e === 'vsense' || e === 'button' || e === 'signal' || e === 'inputs')
/** Anhalt im Auftrag für eine Funktion, die nur das Modell nennt – bewusst weit (Wortstämme), aber je Funktion fest. */
const FEATURE_HINT: Record<Feature, RegExp> = {
  wifi: /wlan|w-lan|wi-?fi|wireless|bluetooth|funk(?!tion)|\bapp\b|handy|smartphone|fernbedien|fernsteuer|\biot\b|cloud|mqtt|online|internet/i,
  'usb-serial': /seriell|serial|uart|\brs-?232\b/i,
  can: /\bcan\b|fahrzeugbus|obd/i,
  rs485: /rs-?485|modbus|\bdmx\b/i,
  i2c: /sensor|fühler|i2c|i²c|temperatur|feucht|luftdruck|logger|thermometer|wetter|\bco2\b|helligkeit/i,
  motor: /motor|antrieb|roboter|fahrzeug|getriebe/i,
  led: /\bleds?\b|led-|leuchtdiode|lauflicht|blink|statusanzeige|status-?anzeige/i,
  load: /relais|relay|schalt|ventil|pumpe|lüfter|heiz|lampe|(?<!lauf|blink|blitz|flacker)licht|ausg[aä]ng|\blast(?:en)?\b|magnet|schütz|summer/i,
  // Akku allein ist kein Anhalt: mehrzellige Packs sind eine Gleichspannungsquelle, die einzelne Zelle erkennt der Parser selbst
  lipo: /laderegler|ladeschaltung|aufladen|nachladen|charger/i,
  crystal: /quarz|crystal|oszillator/i
}
const featureHinted = (f: Feature, text: string): boolean => FEATURE_HINT[f].test(text)
/**
 * Funktionen, die nur das Modell genannt hat und die mergeRequirements nicht übernommen hat (kein Anhalt im Auftrag) –
 * der Ablauf bietet sie als Rückfrage an, statt sie still zu verwerfen. Ohne die, die der Nutzer ausgeschlossen hat, und
 * ohne die, die an der Platine nichts ändern (USB-Seriell, Quarz und Funk stecken im ESP32-S3-Modul).
 */
export function modelOnlyFeatures(llm: Requirements, merged: Requirements, known: string[]): Feature[] {
  const not = new Set(known.filter(k => k.startsWith('not:')).map(k => k.slice(4)))
  // Status-LED und I²C-Anschluss bietet gleich danach das Mitdenken zum Anhaken an – dafür keine eigene Frage
  const mc = controllerById(merged.mcu), builtIn: Feature[] = [...(mc?.available ? [...(mc.usb ? ['usb-serial'] : []), 'crystal', ...(mc.radio ? ['wifi'] : [])] as Feature[] : []), 'led', 'i2c']
  return [...new Set(llm.features)].filter(f => !merged.features.includes(f) && !not.has(f) && !builtIn.includes(f))
}
const FEATURE_ASK: Record<Feature, string> = { wifi: 'WLAN/Bluetooth', 'usb-serial': 'USB-Seriell-Wandler', can: 'CAN-Bus', rs485: 'RS-485', i2c: 'I²C-Anschluss für Sensoren', motor: 'DC-Motortreiber', led: 'Status-LED', load: 'Lastausgang', lipo: 'Li-Ion-Laderegler', crystal: 'Quarz' }

/** Steckt die Ergänzung in diesen Anforderungen? „Gewählt" heißt: wird gebaut bzw. ist vorgemerkt – nicht, was einmal angehakt war. */
export function isChosen(id: string, r: Requirements): boolean {
  if (id === 'led' || id === 'i2c') return r.features.includes(id)
  if (id.startsWith('hint:')) return !!r.todo?.some(t => t.split(' ')[0] === id)
  return !!(r.extras as string[] | undefined)?.includes(id)
}
const requiresOf = (s: Suggestion): string[] => (s as { requires?: string[] }).requires ?? []
/** Auswahl samt allem, was sie voraussetzt (Vorverstärker → Signaleingang), soweit es zur Wahl steht. */
export function withRequires(ids: Iterable<string>, items: Suggestion[]): string[] {
  const on = new Set(ids), todo = [...on]
  while (todo.length) {
    const id = todo.pop(), s = items.find(x => x.id === id)
    for (const r of s ? requiresOf(s) : []) if (!on.has(r) && items.some(x => x.id === r)) { on.add(r); todo.push(r) }
  }
  return items.filter(s => on.has(s.id)).map(s => s.id)
}
/** Auswahl ohne diese Ergänzung und ohne alles, was auf ihr aufbaut (Signaleingang weg → Vorverstärker und Buchse auch). */
export function withoutDependents(ids: Iterable<string>, id: string, items: Suggestion[]): string[] {
  const on = new Set(ids), todo = [id]
  on.delete(id)
  while (todo.length) {
    const gone = todo.pop()!
    for (const s of items) if (on.has(s.id) && requiresOf(s).includes(gone)) { on.delete(s.id); todo.push(s.id) }
  }
  return items.filter(s => on.has(s.id)).map(s => s.id)
}
/**
 * Notbehelf, wenn die Oberfläche keine Dokumentkennung mitliefert: Herkunft und Name. Entwürfe heißen oft gleich
 * („ESP32 Steuerung"), daher gilt sonst die Kennung aus docTracker. '' = keins offen.
 */
export const projectKey = (b: { name: string; source?: string } | null | undefined): string => b ? `${b.source ?? ''}:${b.name}` : ''
/** Kennung des offenen Projekts aus der Antwort der Oberfläche auf „get"; undefined = unbekannt (unverändert oder verdeckt, z. B. Bibliotheks-Vorschau). */
export function projectOfLive(r: { board?: { name: string; source?: string } | null; doc?: unknown } | null | undefined): string | undefined {
  if (!r?.board) return undefined
  return typeof r.doc === 'string' && r.doc ? 'doc:' + r.doc : projectKey(r.board)
}
/**
 * Ist inzwischen ein anderes Projekt offen als beim Ende des Entwurfs? Nur eine bekannte, andere Kennung zählt – ein
 * verdecktes Projekt (Vorschau aus der Bibliothek) oder ein unveränderter Stand machen den Entwurf nicht ungültig.
 * recorded '' = damals war keins offen: dann ist jedes jetzt sichtbare Projekt ein anderes.
 */
export const projectChanged = (recorded: string | undefined, now: string | undefined): boolean => recorded !== undefined && now !== undefined && now !== recorded

/** Teile eines Stands, die beim Bearbeiten als dieselben Objekte bleiben, wenn sie nicht selbst geändert werden. */
const LINEAGE_LISTS = ['footprints', 'tracks', 'vias', 'zones', 'pours', 'texts', 'graphics'] as const
const SCHEMATIC_LISTS = ['symbols', 'wires', 'labels'] as const
function lineageParts(board: object): object[] {
  const b = board as Record<string, unknown>, out: object[] = []
  const take = (v: unknown) => { if (Array.isArray(v)) for (const x of v) if (x && typeof x === 'object') out.push(x) }
  for (const k of LINEAGE_LISTS) take(b[k])
  const sc = b.schematic as Record<string, unknown> | undefined
  if (sc && typeof sc === 'object') for (const k of SCHEMATIC_LISTS) take(sc[k])
  return out
}
/**
 * Werkzeuge, die das offene Projekt als Ganzes ersetzen: Ihr Ergebnis ist ein anderes Dokument, auch wenn es gleich
 * heißt (der Chat baut mit build_design einen neuen Entwurf – ein fertiger Entwurf darf danach nicht darüber neu gebaut
 * werden). Der eigene build_design des Entwurfs schadet nicht: Der Hauptprozess merkt sich die Kennung erst nach dem Lauf.
 */
export const REPLACING_TOOLS: ReadonlySet<string> = new Set(['new_project', 'build_design'])
/** Ersetzt dieser Stand eines Werkzeugs das offene Projekt (neues Dokument)? */
export const replacesProject = (info: { tool?: string; fresh?: boolean }): boolean => !!info.fresh || (!!info.tool && REPLACING_TOOLS.has(info.tool))
/**
 * Merkt sich, welche Platine zu welcher Version herausgegeben wurde. stale: Der Nutzer hat sie seitdem geändert, ein Ergebnis aus der
 * alten würde seine Änderung überschreiben. Zählt nur die Version (Vorschau auf und zu), ist die Platine dieselbe geblieben.
 */
export function givenBoards(keep = 4) {
  const given = new Map<number, object | null>()
  return {
    give(version: number, board: object | null) { given.set(version, board); for (const v of given.keys()) if (given.size > keep) given.delete(v) },
    /** noch dieselbe Platine wie zu dieser Version? (Vorschau auf und zu zählt die Version hoch) */
    same: (version: number, board: object | null) => !!board && given.get(version) === board,
    /** board = das Projekt des Nutzers, auch wenn gerade eine Vorschau darüberliegt; null = er hat es geschlossen */
    stale: (base: number | undefined, version: number, board: object | null) => base !== undefined && base !== version && given.get(base) !== null && board !== given.get(base)
  }
}
/**
 * Kennung des in der Oberfläche offenen Dokuments (für den Assistenten): bleibt beim Bearbeiten gleich, wechselt beim
 * Laden einer Datei, bei einem neuen Projekt und wenn ein ganz anderer Stand übernommen wird. Erkannt wird die
 * Abstammung: Bearbeiten ersetzt nur die geänderten Teile, die übrigen Bauteile, Leiterbahnen und Schaltplan-Symbole
 * bleiben dieselben Objekte – eine geladene Datei oder ein neues Projekt teilt keins davon. Stände der Werkzeuge
 * (Kopien über die Brücke) gelten als Bearbeitung des offenen Dokuments, außer bei einem Werkzeug, das das Projekt
 * ersetzt (REPLACING_TOOLS), oder wenn gerade keins zu sehen war (dann übernimmt die Oberfläche sie als neues).
 */
export function docTracker(prefix = Math.random().toString(36).slice(2, 8)) {
  let n = 0, known = new WeakSet<object>(), blank = false
  const fresh = () => { n++; known = new WeakSet<object>() }
  const remember = (board: object) => { known.add(board); for (const x of lineageParts(board)) known.add(x) }
  const id = () => `${prefix}-${n}`
  return {
    /** Stand aus der Oberfläche (Antwort auf „get"): dieselbe Kennung, wenn er vom bisherigen abstammt */
    seen(board: object): string {
      if (!n || !(known.has(board) || lineageParts(board).some(x => known.has(x)))) fresh()
      blank = false; remember(board)
      return id()
    },
    /** kein Projekt zu sehen (Vorschau aus der Bibliothek oder noch keins geladen) */
    hidden() { blank = true },
    /** Stand eines Werkzeugs („set"): tool = Name des Werkzeugs, fresh = neues Projekt (true allein: neues Dokument) */
    applied(board: object, how: boolean | { tool?: string; fresh?: boolean }): string {
      if ((typeof how === 'boolean' ? how : replacesProject(how)) || blank || !n) fresh()
      blank = false; remember(board)
      return id()
    }
  }
}

const ALL_KNOWN = ['name', 'power', 'mcu', 'features', 'rails', 'counts.led', 'counts.load', 'counts.motor', 'loadCurrent', 'motorVoltage', 'board', 'qty']
/** Felder (wie in known), deren Wert sich zwischen a und b geändert hat – eine bestätigte Änderung ist danach bekannt. */
export function changedFields(a: Requirements, b: Requirements): string[] {
  const at = (r: Requirements, k: string): unknown => k.split('.').reduce<unknown>((o, x) => (o as Record<string, unknown> | undefined)?.[x], r)
  return ALL_KNOWN.filter(k => k !== 'name' && at(b, k) !== undefined && JSON.stringify(at(a, k)) !== JSON.stringify(at(b, k)))
}
/**
 * Anforderungen für plan_design und build_design: vollständig, und ohne dass das Werkzeug den Auftragssatz (summary)
 * noch einmal liest – sonst kämen per Nachtrag entfernte Ergänzungen und „fehlt im Baukasten"-Einträge aus dem Satz
 * zurück („ohne Display", „ohne Taster"). Leerer text = es gilt nur requirements.
 */
const komma = (v: number) => String(v).replace('.', ',')
export const designArgs = (r: Requirements) => ({ text: '', requirements: { ...r, extras: r.extras ?? [], missing: r.missing ?? [] } })

const NB = '(?![\\wäöüß])'
const AP = "['’]?"
/** Objekt hinter „bau"/„mach": der Entwurf selbst („bau es", „mach die Platine") – längere zuerst */
const OBJ = 'den plan|den entwurf|die platine|das board|die schaltung|das ganze|das ding|es|das|ihn|sie'
/** Lob in einer Zustimmung („sieht super aus", „klingt gut", „finde ich prima") */
const GOOD = '(?:(?:sehr|echt|richtig|wirklich|ganz|total) )?(?:gut|super|prima|toll|klasse|perfekt|top|schön|ok(?:ay|ey)?|vernünftig|sinnvoll|stimmig|plausibel|ordentlich|sauber|solide|gelungen|stark|spitze|bestens|großartig|hervorragend|ausgezeichnet|wunderbar|genial|brauchbar|vielversprechend|richtig|korrekt|in ordnung|fein)'
/**
 * Bewertung („sieht gut aus", „das hört sich gut an", „wirkt ordentlich", „klingt für mich sinnvoll"): [Subjekt] Verb der
 * Wahrnehmung, Gradwörter, Lob, [aus|an] – allgemein statt jeder Wendung einzeln; was danach steht, prüft der Aufrufer
 */
const EVAL_PHRASE = `(?:(?:das|es|alles|dies|damit|so) )?(?:sieht|sehen|schaut|schauen|hört sich|hören sich|klingt|klingen|wirkt|wirken|liest sich|fühlt sich)(?: (?:alles|soweit|so|insgesamt|doch|wirklich|echt|ja|eigentlich|mir|für mich))* ${GOOD}(?: (?:aus|an))?`
/** Zustimmungswörter („Ja", „ok", „passt", „so bauen", „Ja, so ändern", „sieht gut aus", „alles gut", „korrekt", „ist gut", „na klar", „klar doch" …) */
const YES_ALTS = `ja(?:wohl| doch)?|jo|jup|jep|yes|yep|yup|okay|okey|ok|o\\.\\s?k\\.?|passt(?: so| alles)?|gut(?: so)?|sehr gut|genau(?: so)?|(?:na |aber )?klar(?: doch)?|(?:na |aber )?sicher(?: doch)?|logo|logisch|auf jeden fall|unbedingt|richtig(?: so)?|stimmt(?: so)?|korrekt|exakt|absolut|natürlich|einverstanden|bestätigt|freigegeben|prima|super|perfekt|top|toll|wunderbar|spitze|(?:sehr )?schön|fein|cool|gerne?(?: doch)?|alles (?:klar|gut|richtig|korrekt|ok(?:ay|ey)?|in ordnung|bestens|prima|super|perfekt|top|fein|passt)|in ordnung|geht (?:klar|in ordnung)|ist (?:(?:schon|so|alles) )?(?:gut|ok(?:ay|ey)?|in ordnung|richtig|korrekt|recht)(?: so)?|${EVAL_PHRASE}|(?:(?:das|es) )?gefällt mir|(?:(?:das|es) )?(?:macht|ergibt) sinn|(?:ich )?stimme zu|(?:(?:damit|so|da) )?(?:(?:ich )?bin|bin ich)(?: (?:damit|so|voll|völlig|ganz|sehr))* (?:einverstanden|zufrieden|dafür)|(?:(?:damit|da|so|das) )?kann ich(?: (?:gut|sehr gut|damit))* leben|(?:(?:das|so) )?nehme ich(?: so)?|(?:das )?war${AP}s|das wars|gute arbeit|gib(?: (?:es|das|ihn|sie))? frei|freigabe(?: erteilt| gegeben)?|tu(?:e|${AP}s)? (?:es|das)|finde ich ${GOOD}|das (?:ist )?(?:gut|ok|okay|richtig|korrekt|in ordnung)|das (?:passt|stimmt)|so (?:ist es|passt es|passt das)(?: gut| richtig)?|so (?:bauen|machen|ändern|übernehmen|umsetzen|lassen)|(?:lass|belass)(?: es| das| alles)? so|(?:das |es )?(?:kann|darf|soll) so bleiben|mach${AP}s? (?:weiter|los|schon)|weiter so|(?:los|auf) geht${AP}s|bau(?:e|${AP}s)?(?: (?:${OBJ}|so))?|mach(?:e|${AP}s)?(?: (?:${OBJ}|so))?|los|weiter|sure|go ahead|do it|build it|looks good|sounds good|great|alright|all right|correct`
/**
 * Freigabe-Verben („bauen", „umsetzen", „leg los", „fang an", „machen wir so", „kannst du so bauen", „du kannst loslegen") –
 * nur als Zustimmung, wenn sie für sich stehen: „machen wir 2 Motoren" oder „bauen mit 12 V" ist eine Änderung, keine Freigabe.
 */
const ACT_ALTS = `bauen|umsetzen|starten|start|loslegen|anfangen|beginnen|einbauen|übernehmen|machen|erstellen|freigeben|weitermachen|fortfahren|go|leg(?:e|t)?(?: (?:mal|jetzt|schon|ruhig|gerne?|einfach|bitte))? los|fang(?:e|t)?(?: (?:mal|jetzt|schon|ruhig|gerne?|einfach|bitte|damit))? an|(?:legen|fangen) wir (?:los|an)|lass(?: uns)? (?:loslegen|anfangen|starten|bauen)|(?:so )?(?:machen|bauen|nehmen) wir(?:${AP}s| es| das)?(?: so)?|(?:(?:kannst|könntest|darfst) du|du (?:kannst|könntest|darfst))(?: (?:es|das|so|gerne?|jetzt|ruhig|bitte|dann|einfach|gleich|sofort|direkt|schon|mal|nun|also))* (?:bauen|machen|umsetzen|starten|anfangen|loslegen|beginnen|weitermachen|fortfahren|freigeben)\\??`
/** Füllwörter um eine Zustimmung („Ja bitte", „passt so, danke", „bitte so bauen") */
const FILLER_ALTS = 'bitte(?: schön| sehr)?|danke(?: schön| sehr)?|vielen dank|gerne?|so|mal|einfach|dann|also|ja|genau|jetzt|ruhig|gleich|sofort|direkt|schon|nun'
const ACT_END = `(?=\\s*(?:$|[,.;:!–—-])|\\s+(?:und|${FILLER_ALTS}|${YES_ALTS}|${ACT_ALTS})${NB})`
const YES_HEAD = new RegExp(`^(?:(?:${YES_ALTS})${NB}|(?:${ACT_ALTS})${NB}${ACT_END})`, 'i')
const FILLER = new RegExp(`^(?:${FILLER_ALTS})${NB}`, 'i')
/** „und" zwischen zwei Zustimmungen („ok und danke", „ja und bitte bauen") */
const AND_YES = new RegExp(`^(?:und|&)\\s+(?=(?:${YES_ALTS}|${ACT_ALTS}|${FILLER_ALTS})${NB})`, 'i')
/** Verb vorn, das ein Objekt oder eine Angabe nach sich zieht: „mach es schöner", „bau es kompakt" – was folgt, gehört dazu */
const VERB_HEAD = new RegExp(`^(?:bau(?:e|${AP}s)?|mach(?:e|${AP}s)?)(?: (?:${OBJ}))?$`, 'i')
/** Ablehnung vorn („Nein", „nee", „passt nicht", „falsch") – danach kann die eigentliche Änderung stehen */
const NO_HEAD = new RegExp(`^(?:nein|nee|nö|no|nope|falsch|passt nicht|stimmt nicht|so nicht|lieber nicht|nicht ganz)${NB}`, 'i')
const NOT_AFTER = new RegExp(`^(?:nicht|nein|doch nicht)${NB}`, 'i')
const SEP = /^[\s,.;:!–—-]+/
export interface ReplyParts {
  yes: boolean; no: boolean; rest: string
  /**
   * der Rest hängt ohne Satzzeichen an einem Verb der Zustimmung („mach es schöner", „bau mir das") – er gehört zum Verb:
   * Bestätigungswörter („mir das", „so wie geplant") geben frei, eine Angabe dazu („schöner", „gut") ist ein Wunsch
   */
  bound?: boolean
}
/**
 * Kopf einer freien Antwort auf eine Ja/Nein-Rückfrage: yes = beginnt mit Zustimmung, no = mit Ablehnung, rest = was
 * danach steht (ohne Füllwörter). „Nein, noch 2 Motoren mit 9 V" → no, rest „noch 2 Motoren mit 9 V"; „passt nicht" → no.
 */
export function replyParts(text: string): ReplyParts {
  let t = text.trim(), yes = false, no = false, bound = false, punct = false
  const cut = (re: RegExp): string | undefined => {
    const m = re.exec(t); if (!m) return undefined
    t = t.slice(m[0].length)
    const s = SEP.exec(t)?.[0] ?? ''
    t = t.slice(s.length); punct = /\S/.test(s)
    return m[0]
  }
  const yesHead = (): boolean => {
    const h = cut(YES_HEAD)
    if (h === undefined) return false
    bound = VERB_HEAD.test(h.trim()) && !punct
    return true
  }
  /** weitere Zustimmung oder ein Füllwort; nach „mach es" ohne Satzzeichen nur Füllwörter („mach es bitte so") */
  const more = (): boolean => {
    if (!bound && yesHead()) return true
    if (cut(FILLER) === undefined) return false
    if (punct) bound = false
    return true
  }
  if (cut(NO_HEAD) !== undefined) no = true
  else {
    // Füllwörter vor der Zustimmung („bitte so bauen", „dann bauen") – sonst bleibt der Text, wie er war
    const start = t
    for (let i = 0; i < 3 && !YES_HEAD.test(t) && cut(FILLER) !== undefined; i++) { /* Füllwörter vorn */ }
    if (yesHead()) {
      yes = true
      for (let i = 0; i < 8; i++) {
        const save = t
        if (!bound) cut(AND_YES)
        if (!more()) { t = save; break }
      }
      // „passt so nicht", „ok, nein" – die Zustimmung ist keine
      if (cut(NOT_AFTER) !== undefined) { yes = false; no = true }
    } else t = start
  }
  const rest = t.replace(/[\s.!]+$/, '')
  return { yes, no, rest, ...(yes && rest && bound ? { bound: true } : {}) }
}
/**
 * Klingt der Rest nach einem anderen Wunsch als der bloßen Zustimmung? Gegensatz und Verneinung („aber", „nicht",
 * „anders", „ohne"), Zusatz („noch", „mit", „mehr"), Vergleich („größer", „schöner") oder eine Frage.
 */
const CHANGE_HINT = new RegExp(`(?<![\\wäöüß])(?:aber|sondern|(?:an)?statt|stattdessen|lieber|doch|ander(?:s|e[mnrs]?)|falsch|nicht|nichts|nein|nee|kein(?:e[mnrs]?)?|ohne|noch|und|mit|plus|zusätzlich\\w*|außerdem|extra|mehr|weniger|dazu|hinzu\\w*|ergänz\\w*|weg|raus|entfern\\w*|streich\\w*|lösch\\w*|ersetz\\w*|(?:aus)?tausch\\w*|wechsel\\w*|umstell\\w*|verschieb\\w*|vergrößer\\w*|verkleiner\\w*|verbesser\\w*|optimier\\w*|erhöh\\w*|reduzier\\w*|(?:größ|klein|bess|schön|hübsch|billig|günstig|teur|kompakt|breit|schmal|dick|dünn|höh|niedrig|läng|kürz|stärk|schwäch|schnell|langsam|leis|laut|hell|dunkl|robust|flach|leicht|schwer|einfach|sicher|eng)er\\w*|but|not|no|without|instead|rather|different|other|more|less|with|and|plus|add|remove|delete|drop|bigger|smaller|larger|better|cheaper)${NB}|[−→]|(?:^|\\s)[-–](?=[\\wäöüß\\d])|\\?`, 'i')
/** an „So bauen?" ist auch ein bloßes „ändern" ein Wunsch (an „Passt das?" bestätigt „Ja, bitte ändern" die Deutung) */
const PLAN_CHANGE = new RegExp(`(?<![\\wäöüß])(?:änder\\w*|anpass\\w*|korrigier\\w*|überarbeit\\w*|change|adjust|modify)${NB}`, 'i')
/** Wörter eines Rests, klein und ohne Satzzeichen; Bindestrich und Schrägstrich trennen („Status-LEDs" → status, leds; „ESP32-C3" → esp32, c3) */
const restWords = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}²³]+/u).filter(Boolean)
/**
 * Bestätigungswörter: Fürwörter und der Entwurf selbst, das Gemeinte, Hilfs- und Freigabeverben, „wie geplant",
 * Höflichkeit – sie nennen nichts, was anders sein soll („Ja, das meinte ich", „bau mir das", „mach es so wie geplant").
 */
const ACK_WORD = new RegExp(`^(?:${[
  'das|dass|es|ich|wir|du|mir|mich|uns|dir|dich|euch|man|ihn|sie|ihr|den|die|der|dem|des|dies\\w*|mein\\w*|unser\\w*|so|genau(?:so)?|alles?|ganz|ganze[nmrs]?|plan|entwurf|vorschlag|platine|board|schaltung|ding',
  'meinte?n?|gemeint|wollte[nt]?|will|wollen|gewollt|möchte[nt]?|wünsche|gewünscht|gedacht|vorgestellt|hatte|habe|hab|haben|hat|soll(?:te)?n?|sollst|kann|kannst|können|könnte[nst]?|darf|darfst|dürfen|muss|musst|müssen|wird|werden|würde[nst]?|sein|ist|sind|war|wäre|bleibt|bleiben|lass|lasse|lassen|belassen|gelassen',
  'damit|stimmt|stimmen|stimme|bin|bist|zufrieden|dafür|was|soweit|reicht|reichen|genügt|genügen|passt|passen|verstanden|einverstanden|bestätigt|freigegeben',
  'übernehmen|übernimm|übernommen|einbauen|starte|erstelle|tu|tue|baue?n?|umsetzen|setze?|um|mache?n?|starten|start|anfangen|fang|beginnen|loslegen|leg|los|erstellen|fertig|fertigstellen|nehmen|nehme|nimm|gebaut|umgesetzt|erstellt|weiter|weitermachen|freigeben',
  'wie|geplant|vorgeschlagen|besprochen|beschrieben|gezeigt|angezeigt|dargestellt|gesagt|vorgesehen|oben|eben|gerade',
  'danke|dank|vielen|bitte|gerne?|mal|einfach|dann|also|ja|jetzt|ruhig|gleich|sofort|direkt|schon|nun|halt|auch|für|bei|an|auf|zu|von|vom|zum|in|im|am'
].join('|')})$`)
/** Lob („Ja, das meinte ich, super") – nicht hinter „mach es"/„bau es": „mach es gut" ist eine Angabe zum Verb, ein Wunsch */
const EVAL_WORD = /^(?:gut|richtig|korrekt|super|prima|perfekt|toll|klasse|top|fein|schön|ok|okay|okey|exakt|bestens|wunderbar|spitze|cool|ordnung|sauber|großartig|hervorragend|ausgezeichnet|sinnvoll|vernünftig|plausibel|logisch|klar|sicher|sehr|echt|wirklich|great|fine|good|nice|perfect)$/
/** „ändern" bestätigt an „Passt das?" die Deutung („Ja, bitte ändern") */
const CHANGE_VERB_WORD = /^(?:änder\w*|anpass\w*|korrigier\w*|überarbeit\w*|change|adjust|modify)$/
/** Zahlen, Zahlwörter und Einheiten – was sie bedeuten, prüft der Abgleich der erkannten Angaben mit base */
const NUM_WORD = /^(?:\d+(?:x\d+)?(?:v|a|ma|mah|ah|w|mm|cm|s|p|x)?|ein[esmnr]?|eins|zwei|zwo|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|v|volt|a|ma|mah|ah|w|watt|mm|cm|x|stück|stk|pcs|lagen?|lagig|kanal|kanäle|fach|je|pro|per)$/
/** „ein Relais", „eine LED": eine Anzahl, die der Parser nicht immer als sicher meldet */
const WEAK_COUNT = /(?<![\wäöüß])(?:ein[esmnr]?|eins)(?![\wäöüß])/i
/** Strom ausdrücklich angegeben („je 1 A", „500 mA") – sonst ist der Relais-Strom des Parsers nur eine Annahme */
const AMP_GIVEN = /\d\s*(?:ma|a|amp\w*)(?![a-zäöüß])/i
/** Wortstamm zum Vergleich: ohne Umlautpunkte und Endung („LEDs" = „LED", „Motoren" = „Motor", „Lastausgänge" = „Lastausgang") */
function stem(w: string): string {
  const f = w.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
  return f.length > 3 ? f.replace(/(?:ern|en|er|es|e|n|s)$/, '') : f
}
/** Wörter des Plans: Auftragssatz, Beschreibung der Anforderungen, Versorgung, Namen der Funktionen und Ergänzungen */
function planWords(r: Requirements): Set<string> {
  const t = [r.summary, describe(r), supplyText(r.power), ...r.features.map(f => FEATURE_NAMES[f]), ...(r.extras ?? []).map(e => EXTRA_NAMES[e])].join(' ')
  return new Set(restWords(t).map(stem))
}
/** Subjekt vor einer Zustimmung im Rest („das sieht gut aus", „ich bin einverstanden", „für mich passt das") */
const SUBJECT = /^(?:(?:das|dies|es|ich|wir|so|alles|für mich|mir|uns|damit)\s+)+/i
/**
 * freundliche Zeichen („:D", „;)", „xD", „=)") – sie nennen nichts; ihre Buchstaben sind keine Wörter des Rests. Vom Kopf
 * („ok :D") bleibt oft nur „D" übrig, weil der Doppelpunkt trennt – ein Rest, der so beginnt, zählt mit.
 */
const SMILEY = /(?<![\p{L}\p{N}])(?:[:;=]-?[)\]D}pP3]+|[xX]-?D+|^-?[DpP]+)(?![\p{L}\p{N}-])/gu
/** Ablehnung als Zeichen („👎", „❌", „:("; vom Kopf bleibt oft nur „(" übrig, der Doppelpunkt trennt) – ein Rest daraus ist keine Zustimmung */
const NEG_SIGN = /👎|❌|✖|✗|☹|🙁|😞|😕|😟|😠|😡|:-?\(|:-?\/|:-?\[|^-?[(/[]/u
/**
 * Bestätigt der Rest nur, ohne etwas zu nennen („das meinte ich", „bitte übernehmen", „mir das", „so wie geplant")?
 * plan = Antwort an „So bauen?" (dort ist „ändern" ein Wunsch); bound = Rest hängt an „mach es"/„bau es" (Lob ist dann ein Wunsch).
 */
function acknowledges(rest: string, plan: boolean, bound: boolean): boolean {
  if (rest.includes('?')) return false
  const ws = restWords(rest.replace(SMILEY, ' '))
  // nur Zeichen ohne Buchstaben und Ziffern („👍", „:)", „!!") – wie ein leerer Rest; Ablehnung („👎", „:(") nicht
  if (!ws.length) return !NEG_SIGN.test(rest)
  if (ws.every(w => ACK_WORD.test(w) || (!bound && EVAL_WORD.test(w)) || (!plan && CHANGE_VERB_WORD.test(w)))) return true
  // eine Zustimmung im Rest, mit Subjekt davor („das sieht gut aus", „das klingt gut", „ich bin einverstanden"): dieselbe
  // Regel wie vorn, und was danach steht, muss wieder nur bestätigen – nicht hinter „mach es" („mach es gut" ist ein Wunsch)
  if (bound) return false
  const r = replyParts(rest.replace(SUBJECT, ''))
  return r.yes && !r.no && (!r.rest || acknowledges(r.rest, plan, !!r.bound))
}
/**
 * Stimmt, was der Parser im Rest erkennt, mit base überein? Mindestens eine Angabe muss er erkennen, und jede wiederholt
 * base („2 Relais", „die 24 V", „eine LED" zur Deutung „+ 1 Status-LED") – „ein Relais" bei zwei Relais oder „je 3 A" bei
 * 1 A ist ein Wunsch.
 */
function agrees(base: Requirements, rest: string): boolean {
  const p = parseRequirements(rest), q = p.req, facts = p.known.filter(k => k !== 'name')
  if (!facts.length) return false
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.05
  const within = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined) => (a ?? []).every(x => (b ?? []).includes(x))
  const same = facts.every(k => {
    if (k.startsWith('not:')) return !(base.features as string[]).includes(k.slice(4))
    if (k.startsWith('counts.')) { const c = k.slice(7) as keyof Requirements['counts']; return (q.counts[c] ?? 0) === (base.counts[c] ?? 0) }
    switch (k) {
      case 'power': return q.power.source === base.power.source && near(q.power.vMin, base.power.vMin) && near(q.power.vMax, base.power.vMax)
      case 'mcu': return q.mcu === base.mcu
      case 'features': return within(q.features, base.features)
      case 'extras': return within(q.extras, base.extras)
      case 'rails': return within(q.rails, base.rails)
      case 'loadCurrent': return !AMP_GIVEN.test(rest) || q.loadCurrent === base.loadCurrent
      case 'switchSide': return (q.switchSide ?? 'low') === (base.switchSide ?? 'low')
      case 'pwm': return !!base.pwm
      case 'motorVoltage': return q.motorVoltage === base.motorVoltage
      case 'board': return (q.board.w === undefined || q.board.w === base.board.w) && (q.board.h === undefined || q.board.h === base.board.h) && (q.board.layers === undefined || q.board.layers === (base.board.layers ?? 2))
      case 'qty': return q.qty === base.qty
      default: return false
    }
  })
  if (!same || !within(q.missing, base.missing)) return false
  // „ein Relais": die Anzahl gilt auch, wo der Parser sie nicht als sicher meldet
  return !WEAK_COUNT.test(rest) || (['led', 'load', 'motor'] as const).every(c => !q.features.includes(c) || q.counts[c] === base.counts[c])
}
/**
 * Trägt jede Zahl im Rest zu dem bei, was der Parser erkennt? Fällt sie weg und das Erkannte bleibt gleich, steht sie für
 * etwas, das der Parser nicht versteht („Relais auf 1", „motor_1") – dann ist der Rest keine sichere Wiederholung.
 * „ein/eine" ist meist Artikel und zählt hier nicht (die Anzahl prüft agrees).
 */
const NUM_TOKEN = /(?<![\p{L}\p{N}])(?:\d+(?:[.,]\d+)?|(?:zwei|zwo|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf)(?!\p{L}))/giu
function numbersExplained(base: Requirements, rest: string): boolean {
  // summary/name geben nur den Text wieder und zählen nicht als Erkanntes
  const sig = (t: string) => { const p = parseRequirements(t); return JSON.stringify([p.known, { ...p.req, summary: '', name: '' }]) }
  const full = sig(rest)
  // eine Spannung, die der Plan schon hat, ist erklärt, auch wenn der Parser sie aus der Quelle ableitet („USB-C 5 V")
  const planVolt = (m: RegExpMatchArray) => {
    const v = Number(m[0].replace(',', '.'))
    return /^\s*(?:v|volt)(?![a-zäöüß])/i.test(rest.slice((m.index ?? 0) + m[0].length)) && v >= base.power.vMin - 0.05 && v <= base.power.vMax + 0.05
  }
  return [...rest.matchAll(NUM_TOKEN)].every(m => planVolt(m) || sig(rest.slice(0, m.index) + ' ' + rest.slice((m.index ?? 0) + m[0].length)) !== full)
}
/**
 * Wiederholt der Rest den Plan („2 Relais reichen", „die 24 V passen", „eine LED" zur Deutung „+ 1 Status-LED")? Das
 * Erkannte stimmt mit base überein (agrees), und jedes andere Wort ist ein Bestätigungswort, eine Zahl oder Einheit oder ein
 * Wort des Plans. „ESP32-C3" oder „2 Relais, Gehäuse" nennen etwas, das nicht im Plan steht – ein Wunsch.
 */
function restatesPlan(base: Requirements, rest: string, bound: boolean): boolean {
  if (!agrees(base, rest) || !numbersExplained(base, rest)) return false
  const plan = planWords(base)
  return restWords(rest).every(w => ACK_WORD.test(w) || (!bound && EVAL_WORD.test(w)) || NUM_WORD.test(w) || plan.has(stem(w)))
}
/**
 * Ist die Antwort eine bloße Zustimmung zu base („So bauen", „Ja, bitte bauen", „Ja, das meinte ich", „bau mir das",
 * „Ja, eine LED" zur Deutung „+ 1 Status-LED")? Ja, wenn sie mit einer Zustimmung beginnt und der Rest nur bestätigt
 * (Bestätigungswörter) oder den Plan wiederholt. Jeder andere Rest ist ein Wunsch, auch wenn ihn die Regeln nicht
 * verstehen („Ja, Verpolschutz", „Ja, je 3 A", „ja, aber anders", „mach es schöner") – er geht den üblichen Weg (Regeln,
 * Modell, Rückfrage) und wird nie still übergangen. Ohne base zählt nur, was bloß bestätigt. plan = Antwort an „So bauen?"
 * (dort ist auch „ändern" ein Wunsch).
 */
const PLAN_OK = /^(?:(?:nein|nee|nö|ne|ok|okay|ja)[,.!]?\s+)?(?:nichts (?:mehr )?(?:zu )?(?:ver)?ändern|keine? (?:weitere[nr]? )?änderung(?:en)?(?: mehr| nötig| bitte)?|(?:alles|ist|is) (?:gut|bestens|in ordnung)|(?:das )?passt(?: (?:schon|so|alles))+|(?:bau|mach) (?:es|das|die platine|sie) (?:bitte )?so|so bauen)(?:[,.!]?\s*(?:danke|bitte|so bauen|bauen|bau (?:es|das)(?: so)?))?[\s.!]*$/i
/** „ok, lass es", „lass gut sein" winkt ab; „lass es so" und „lass es uns bauen" stimmen zu */
const PLAN_OFF = /(?<![a-zäöüß])lass(?:e|t|en wir)?\s+(?:es|das|mal|gut|lieber)(?![a-zäöüß])(?!\s+(?:so|uns|ruhig\s+so|bitte\s+so|bauen)(?![a-zäöüß]))/i
export function confirmsOnly(reply: string | ReplyParts, base?: Requirements, plan = false): boolean {
  if (plan && typeof reply === 'string') { if (PLAN_OFF.test(reply)) return false; if (PLAN_OK.test(reply.trim())) return true }
  const r = typeof reply === 'string' ? replyParts(reply) : reply
  if (!r.yes) return false
  if (!r.rest) return true
  if (acknowledges(r.rest, plan, !!r.bound)) return true
  if (!base || CHANGE_HINT.test(r.rest) || (plan && PLAN_CHANGE.test(r.rest))) return false
  return restatesPlan(base, r.rest, !!r.bound)
}
/**
 * Gibt die Antwort an „So bauen?" den Plan frei? Bloße Zustimmung („So bauen", „ja bitte", „passt so, danke", „Ja, bitte
 * bauen", „leg los", „du kannst loslegen", „bau mir das"); mit req auch, wenn der Rest den Plan wiederholt („Ja, 2 Relais
 * reichen"). Steht danach ein Wunsch („ja, aber ohne LEDs", „mach es kleiner", „Ja, Verpolschutz"), ist sie keine
 * Freigabe – lieber noch einmal nachfragen, als etwas zu bauen, das so nicht gemeint war.
 */
export function approvesPlan(text: string, req?: Requirements): boolean {
  return confirmsOnly(text, req, true)
}
const IMPROVE: { what: string; args: Record<string, unknown> }[] = [
  { what: 'mehr Abstand zwischen den Gruppen', args: { gap: 2.5 } },
  { what: 'noch mehr Abstand und breiterer Rand', args: { gap: 3.5, margin: 4 } },
  // power_edge wirkt nur auf Platinen mit Leistungsteil (hohe Ströme): er kommt an eine andere Kante – eine wirklich andere
  // Anordnung, nicht nur andere Abstände
  { what: 'andere Anordnung, quadratischer', args: { gap: 2.5, seed: 7, aspect: 1, power_edge: 'left' } },
  { what: 'andere Anordnung, gestreckt', args: { gap: 3, seed: 13, aspect: 1.8, power_edge: 'bottom' } }
]

export async function runEntwurf(o: EntwurfOptions, d: EntwurfDeps, emit: (p: EntwurfProgress) => void): Promise<EntwurfProgress> {
  const now = d.now ?? Date.now, t0 = now()
  const last = o.resume ? JSON.parse(JSON.stringify(o.resume.last)) as EntwurfProgress : undefined
  // Freigabe gilt für Nachträge nur, wenn der Plan des Vorgängers freigegeben war (nicht bei „Abbrechen" an „So bauen?" oder blockiertem Plan)
  const approvedBefore = !!last && (last.approved === true || last.state === 'fertig')
  // Nachtrag: Anforderungen, Auswahl und Log des fertigen Entwurfs weiterführen, alles ab „Mitdenken" neu. Ordner und
  // Bewertung beschreiben die Platine, bis build_design sie ersetzt – bricht der Nachtrag vorher ab (blockierter Plan,
  // „Abbrechen" an der Freigabe), bleiben sie gültig.
  const p: EntwurfProgress = last
    ? { state: 'läuft', phases: PHASES.map(x => ({ ...x, state: 'offen' as PhaseState })), log: last.log, rounds: [], seconds: 0, text: last.text ?? o.text, ...(last.req ? { req: last.req } : {}), ...(last.known ? { known: last.known } : {}), ...(last.suggest ? { suggest: last.suggest } : {}), ...(approvedBefore ? { approved: true } : {}), ...(last.folder ? { folder: last.folder } : {}), ...(last.score ? { score: last.score } : {}), ...(last.coverage ? { coverage: last.coverage } : {}), ...(last.dropped?.length ? { dropped: last.dropped } : {}) }
    : { state: 'läuft', phases: PHASES.map(x => ({ ...x, state: 'offen' as PhaseState })), log: [], rounds: [], seconds: 0, text: o.text }
  /** build_design wurde aufgerufen: die Platine des Vorgängers (Ordner, Bewertung) gilt nicht mehr */
  let rebuilt = false
  /** Abgeleitetes aus dem Arbeitsstand: sicher bekannte Felder und welche Ergänzungen tatsächlich drin sind (nach Nachträgen, „Sonstiges", Änderungen) */
  const mirror = () => {
    if (!req) return
    // „fehlt im Baukasten": Nur was der Nutzer mit „Ohne das weiterbauen" herausgenommen hat, bleibt als nicht umgesetzt
    // vermerkt – ein geänderter Auftrag („doch ohne Display") nimmt den Wunsch selbst zurück
    const dropped = [...droppedMissing].filter(m => !req.missing?.includes(m))
    if (dropped.length) p.dropped = dropped; else delete p.dropped
    if (wishNotes.length) p.wishNotes = [...wishNotes]
    if (p.plan) {
      const c = coverage(req, p.plan.blocks.map(b => b.id), dropped)
      // dazu, was der Parser gar nicht kennt (Löcher, Typnummern, Zahlen) und was Antworten offenlassen – nichts fällt still weg
      const more = [...wishOpen, ...openFromAnswers(devAnswers).map(x => x.what + ' (nicht automatisch gebaut)')].filter((x, i, l) => l.indexOf(x) === i && !c.open.some(o => o.startsWith(x.replace(/\s*\(.*$/, ''))))
      if (more.length) { c.open.push(...more); c.total += more.length; c.complete = false; c.text = `Auftrag abgedeckt: ${c.covered} von ${c.total} – nicht umgesetzt: ${c.open.join('; ')}` }
      p.coverage = c
    }
    p.known = [...known]
    if (p.suggest) p.suggest.picked = p.suggest.list.filter(s => isChosen(s.id, req)).map(s => s.id)
  }
  const send = () => { mirror(); p.seconds = Math.round((now() - t0) / 1000); emit(JSON.parse(JSON.stringify(p)) as EntwurfProgress) }
  const log = (text: string, kind: LogLine['kind'] = 'info') => { p.log.push({ kind, text }); if (p.log.length > 200) p.log.splice(0, p.log.length - 200); send() }
  const phase = (id: PhaseId, state: PhaseState, detail?: string) => { const x = p.phases.find(y => y.id === id)!; x.state = state; if (detail !== undefined) x.detail = detail; send() }
  const stop = () => { if (d.signal.aborted) throw new Error('abgebrochen') }
  let req!: Requirements, known: string[] = []
  /** offene Punkte aus dem Wortlaut (plan_design, coverage) und Antworten auf die Fragen zum Gerät */
  let wishOpen: string[] = []
  const devAnswers = new Map<string, string>()
  /** was der Nutzer zu Satzteilen gesagt hat, mit denen der Plan nichts anfangen konnte (unheard.ts) */
  const wishNotes: WishNote[] = [...last?.wishNotes ?? []]
  const takeBack = (m: string) => { droppedMissing.delete(m); wishNotes.push({ quote: missingLabel(m), as: 'unwichtig', reason: 'im Nachtrag zurückgenommen' }) }
  const planArgs = (r: Requirements) => ({ ...designArgs(r), ...(wishNotes.length ? { wish_notes: wishNotes } : {}) })
  /** „fehlt im Baukasten"-Sätze, die der Nutzer ausdrücklich weggelassen hat („Ohne das weiterbauen") */
  const droppedMissing = new Set<string>(last?.dropped ?? [])
  /** Was der Nutzer in freiem Text sicher angegeben hat, gilt als bekannt – Nachträge fragen es nicht noch einmal ab. */
  const learn = (text: string) => {
    if (!text.trim()) return
    known = [...new Set([...known, ...parseRequirements(text).known.filter(k => k !== 'name' && k !== 'regulator' && !/^(?:ask|rail):/.test(k))])]
    // ein weggelassener Punkt, den der Nutzer nun ganz zurücknimmt („ohne SD-Karte"), ist kein offener Wunsch mehr
    for (const m of [...droppedMissing]) if (withdrawsMissing(text, m)) takeBack(m)
  }
  /** Nachträge übernehmen; true, wenn sie die Anforderungen ändern – eine bloße Bemerkung hält den laufenden Entwurf nicht auf */
  const takeNotes = () => {
    const ns = (d.notes?.() ?? []).map(x => x.trim()).filter(Boolean)
    if (!ns.length) return false
    // der volle Vergleich: diffRequirements nennt nur, was sich in Worten zeigen lässt
    const state = () => JSON.stringify(normalizeRequirements(req)), before = state()
    for (const n of ns) {
      log('Nachtrag: ' + n, 'antwort')
      const was = state(), next = reviseRequirements(req, n), diff = diffRequirements(req, next)
      req = next; learn(n)
      log(diff.length ? 'Änderung: ' + diff.join(' · ') : state() === was ? 'Im Nachtrag habe ich nichts erkannt, was den Plan ändert – es geht unverändert weiter.' : 'Änderung übernommen.')
    }
    p.req = req
    return state() !== before
  }
  const call = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    stop()
    if (current !== 'anforderungen' && takeNotes()) throw new Restart()
    // ab hier wird die Platine ersetzt: Ordner und Bewertung des Vorgängers gelten nicht mehr
    if (name === 'build_design') { rebuilt = true; delete p.folder; delete p.score }
    const r = await d.tools.call(name, args)
    if (!r.ok) throw new Error(`${name}: ${r.text}`)
    try { return JSON.parse(r.text) as T } catch { return r.text as unknown as T }
  }
  const ask = async (q: string, options: string[], more?: AskMore) => { stop(); log(q, 'frage'); const a = (await d.ask(q, options, undefined, more)).trim(); stop(); log(a || '(keine Antwort)', 'antwort'); return a }
  let current: PhaseId = 'anforderungen'
  /** die Pflichtfragen sind durch, die Anforderungen stehen (auch wenn danach noch eine Sperre zu entscheiden ist) */
  let reqReady = false
  /** selbst Angenommenes, das vor „So bauen?" zu bestätigen ist */
  let assumed: string[] = []
  /** vergebliche Rückfragen an Sperren vor dem Mitdenken – zählen bei der Grenze in der Architektur mit */
  let blockIdle = 0

  try {
    // ---------- 1 Anforderungen ----------
    phase(current, 'läuft')
    let before: Requirements | undefined
    if (o.resume) {
      // Nachtrag zum fertigen Entwurf: Anforderungen stehen, die Änderung wird eingearbeitet
      req = last!.req ?? parseRequirements(o.text).req; known = last!.known ?? ALL_KNOWN
      before = req
      log('— Nachtrag zum fertigen Entwurf —')
      if (!(await revise(o.resume.note))) {
        const same: EntwurfProgress = { ...last!, log: p.log, revisable: true, message: 'Nichts geändert – der Entwurf bleibt, wie er war.' }
        emit(same)
        return same
      }
    } else {
    const parsed = parseRequirements(o.text)
    req = parsed.req; known = parsed.known
    if (d.understand) {
      log('Das Sprachmodell liest den Auftrag …')
      try {
        const raw = await d.understand(o.text)
        stop()
        const co = coerceRequirements(raw, parsed.req)
        req = mergeRequirements(co, parsed.req, parsed.known)
        // Mikrocontroller: Hat das Modell entschieden und nichts spricht dagegen, ist die Frage geklärt; widerspricht sein
        // „none" einer Funktion, die Steuerung braucht, bleibt das Feld offen und openQuestions fragt nach
        // – aber nur, wenn die Antwort selbst ein gültiges mcu-Feld hat (fehlt es, steht in co nur die Vorgabe)
        // „Pico 2 Relais" ist mehrdeutig – das entscheidet der Nutzer, nicht das Modell
        if (!known.includes('mcu') && !known.includes('ask:pico2') && statesMcu(raw) && req.mcu === co.mcu) known = [...known, 'mcu']
        // Funktionen, die nur das Modell herausliest: nicht still verwerfen, sondern anbieten
        const more = modelOnlyFeatures(co, req, parsed.known)
        if (more.length) {
          const a = await ask(`Das Sprachmodell liest aus dem Auftrag zusätzlich heraus: ${more.map(f => FEATURE_ASK[f]).join(', ')}. Im Text steht dazu nichts Eindeutiges – soll das mit auf die Platine?`, ['Nein, weglassen', 'Ja, einbauen'])
          if (replyParts(a).yes) {
            const counts = { ...req.counts }
            for (const k of ['led', 'load', 'motor'] as const) if (more.includes(k)) counts[k] = co.counts[k]
            req = normalizeRequirements({ ...req, features: [...req.features, ...more], counts })
          }
        }
      } catch (e) {
        if (d.signal.aborted) throw e
        log(`Das Modell hat den Auftrag nicht sauber geliefert (${why(e)}) – ich lese ihn selbst nach Stichworten.`, 'warnung')
      }
    }
    }
    // Pflichtfragen. Eine eigene Antwort wird gelesen; verstehe ich sie nicht, sage ich das und frage einmal nach, statt
    // still mit der Vorgabe weiterzumachen. Bleibt sie unverständlich, gilt die Vorgabe – ausdrücklich im Protokoll.
    const retried = new Set<string>()
    for (let i = 0; i < 10; i++) {
      const qs = openQuestions(req, known)
      if (!qs.length) break
      const q = qs[0]
      // Warum die Frage zählt, was jede Antwort bedeutet und was üblich ist, steht in den Rückfragen (questions.ts)
      const rich = briefing(req, known, o.text, devAnswers).questions.find(x => x.field === q.field && x.options.join() === q.options.join())
      const a = await ask(q.question, q.options, rich ? { suggest: rich.suggest, why: rich.why, effects: rich.effects } : undefined)
      const res = applyAnswerEx(req, q.field, a)
      if (!res.understood && a && !retried.has(q.field)) {
        retried.add(q.field)
        log(`${res.note ?? `Die Antwort „${a.slice(0, 80)}" habe ich nicht verstanden.`} Ich frage noch einmal.`, 'warnung')
        continue
      }
      // Der Mikrocontroller ist eine Pflichtentscheidung: Zweimal nicht verstanden heißt nicht „dann eben die Vorgabe" –
      // ohne Wahl des Nutzers wird kein Controller gebaut (sonst stünde am Ende ein ESP32-S3 da, den niemand gewählt hat)
      if (!res.understood && a && (q.field === 'mcu' || q.field === 'mcuAlt'))
        throw new Error(`Den Mikrocontroller habe ich aus den Antworten nicht herauslesen können („${a.slice(0, 60)}") – ohne diese Entscheidung baue ich nichts. Im Baukasten: ${availableControllers().map(c => c.short).join(', ')} oder „ohne Mikrocontroller". Den Auftrag bitte mit dem gewünschten Controller noch einmal starten.`)
      // bewusst beim nicht Baubaren geblieben („Bei STM32 bleiben"): eine Entscheidung – ehrlich beenden, nicht weiterfragen
      if (res.understood && keepsUnbuildable(a) && checkRequirements(res.req).some(x => x.blocking)) throw new Error(stayText(res.req, res.note))
      if (!res.understood && a) log(`${res.note ?? `Auch „${a.slice(0, 80)}" habe ich nicht verstanden.`} Es bleibt beim bisherigen Stand – das lässt sich als Nachtrag ändern.`, 'warnung')
      else if (res.note) log(res.note, 'warnung')
      req = res.req
      known = [...new Set([...known, q.field])]
      takeNotes()
    }
    // Fragen passend zum Gerät (questions.ts), nur die wichtigen; mit Vorschlag. Sperren löst weiter unten resolveBlock auf.
    for (let i = 0; !o.resume && i < 6; i++) {
      const q = briefing(req, known, o.text, devAnswers).questions.find(x => isDeviceQuestion(x.field) && !openQuestions(req, known).some(y => y.field === x.field))
      if (!q) break
      const a = await ask(`${q.question}${q.suggest ? ` (Vorschlag: ${q.suggest})` : ''}`, q.options, { suggest: q.suggest, why: q.why, effects: q.effects }), res = catalogAnswer(req, q.field, a)
      // nicht verstanden: Die Frage bleibt offen und kommt noch einmal, statt mit der Vorgabe weiterzumachen
      if (res?.understood !== false) devAnswers.set(q.field, a)
      if (res?.note) log(res.note, 'warnung')
      if (res?.understood) { known = [...new Set([...known, ...knownAfter(req, res.req, q.field)])]; req = res.req }
    }
    takeNotes()
    // Was sich so nicht bauen lässt (Controller ohne Baustein, Plus schalten, zu viel Strom, „fehlt im Baukasten"), kommt
    // VOR dem Mitdenken auf den Tisch: erst entscheiden, dann Ergänzungen – nicht umgekehrt. (Bei einem Nachtrag zum
    // fertigen Entwurf bleibt es beim bisherigen Ablauf: Der geänderte Plan hält in der Architektur an.)
    p.req = req; p.known = known; reqReady = true
    for (let i = 0; !o.resume && i < 8; i++) {
      const block = checkRequirements(req).filter(x => x.blocking).map(x => x.text)
      if (!block.length) break
      // zwei Antworten ohne Wirkung: nicht endlos fragen – der Plan hält in der Architektur ohnehin an
      if ((await resolveBlock(block)) === 'unchanged' && ++blockIdle >= 2) break
      p.req = req
    }
    for (const w of validateRequirements(req)) log(w, 'warnung')
    // nichts erkannt, was der Baukasten kennt: das sagen, statt still die Grundplatine zu bauen
    if (!o.resume && !req.features.length && !req.extras?.length && !req.missing?.length && !(req.mcu === 'none' && req.rails.length))
      log(`Im Auftrag habe ich keine Funktion erkannt, die der Baukasten kennt – gebaut würde nur die Grundplatine (Versorgung${isAvailable(req.mcu) ? ' und ' + controllerShort(req.mcu) : ''}). Beschreib genauer, was die Platine tun soll (Nachtrag), oder brich ab.`, 'warnung')
    p.req = req; p.known = known
    phase(current, 'fertig', describe(req))

    // ---------- 2 Mitdenken: passende Ergänzungen mit Mehrwert und Mehrkosten ----------
    current = 'ergaenzungen'
    // solange eine Sperre offen ist, werden keine Ergänzungen angeboten – erst muss sich überhaupt etwas bauen lassen
    if (o.suggest === false || (!o.resume && checkRequirements(req).some(x => x.blocking))) phase(current, 'übersprungen')
    else await mitdenken(before)

    // Rahmenbedingungen, die niemand genannt hat: als Annahme übernehmen und vor „So bauen?" zeigen
    if (!o.resume) { const b = briefing(req, known, o.text, devAnswers); if (!b.questions.length) { req = b.req; assumed = b.assumptions.map(x => x.text); for (const x of b.assumptions) log('Annahme: ' + x.text, 'entscheidung') } }

    for (let attempt = 0; ; attempt++) {
    try {
    // ---------- 2 Architektur ----------
    current = 'architektur'; phase(current, 'läuft')
    type Plan = PlanView & { blocking?: string[]; open_questions: { field: string; question: string; options: string[] }[]; problems: string[] }
    let plan = await call<Plan>('plan_design', planArgs(req))
    // Freigabe: Der Nutzer sieht den baubaren Plan und gibt ihn frei (bei Nachträgen zu einem freigegebenen Entwurf nicht
    // noch einmal) – auch, wenn er erst blockiert war. Freie Antworten am blockierten Plan und an „So bauen?" gelten wie
    // ein Nachtrag (auch „ohne …"). Was nicht zu verstehen ist, ist weder Freigabe noch Änderung: noch einmal fragen.
    let needOk = o.confirmPlan !== false && !approvedBefore, blockedAsks = attempt === 0 ? blockIdle : 0, okAsks = 0, heardAsked = false
    for (;;) {
      const block = plan.blocking ?? []
      if (block.length) {
        if (blockedAsks++ >= 4) break
        const r = await resolveBlock(block)
        // das Weglassen zählt nicht als vergebliche Rückfrage (die Liste wird mit jedem Mal kürzer)
        if (r === 'dropped') blockedAsks--
        if (r === 'unchanged') continue
      } else if (needOk) {
        // erst klären, was im Auftrag steht und im Plan nicht vorkommt – sonst gibt der Nutzer etwas frei, in dem die Hauptsache fehlt
        const lost = heardAsked ? [] : (plan as Plan & { coverage?: { unassigned?: Unheard[] } }).coverage?.unassigned ?? []
        heardAsked = true
        if (lost.length) {
          const a = await ask(`Damit kann der Plan nichts anfangen: ${lost.map(u => `„${u.quote}"${u.needs ? ` (bräuchte: ${u.needs.replace(/\s*\((?:features|extras|requirements|power)[^)]*\)/g, '')})` : ''}`).join(', ')}. Gehört davon etwas auf die Platine?`, ['Nein, nur zur Erklärung', 'Ja, als offenen Punkt vermerken', 'Abbrechen'])
          if (/^abbrech/i.test(a)) throw new Error('abgebrochen')
          const no = /^nein/i.test(a), yes = /^ja, als offenen/i.test(a)
          if (no || yes) {
            for (const u of lost) wishNotes.push({ quote: u.quote, as: no ? 'unwichtig' : 'geht_nicht', reason: no ? 'laut Nutzer nur Erklärung' : 'laut Nutzer gewünscht, im Entwurf nicht enthalten' })
            if (no) assumed.push(...lost.map(u => `„${u.quote}" im Auftrag: ohne Bedeutung für die Platine (laut Nutzer)`))
          } else if (!(await planChange(a))) continue
          p.req = req; p.plan = undefined; plan = await call<Plan>('plan_design', planArgs(req)); continue
        }
        if (okAsks++ >= 3) throw new Error('Nicht freigegeben: Die Antworten auf „So bauen?" habe ich nicht verstanden – gebaut wird nichts.')
        showPlan(plan)
        const a = await ask(`So bauen? ${plan.blocks.length} Bausteine, etwa ${komma(plan.board.w)} × ${komma(plan.board.h)} mm, ${plan.board.layers} Lagen.`, ['So bauen', 'Abbrechen'], { plan: { assumptions: assumed, warnings: plan.problems, open: p.coverage?.open ?? [] } })
        if (/^abbrech/i.test(a)) throw new Error('abgebrochen')
        // Freigabe auch mit einem Rest, der nichts ändert („Ja, bitte bauen", „Ja, kannst du so bauen") – nie zum Modell
        if (approvesPlan(a, req)) break
        if (!(await planChange(a))) continue
        // Änderung statt Freigabe („ohne Status-LEDs"): der geänderte Plan wird ohne weitere Rückfrage gebaut
        needOk = false
      } else break
      // geänderte Anforderungen: neu planen, der neue Plan wird gezeigt
      p.req = req; p.plan = undefined
      plan = await call<Plan>('plan_design', planArgs(req))
    }
    if (plan.blocking?.length) throw new Error('Der Plan lässt sich so nicht bauen: ' + plan.blocking.join(' | '))
    p.approved = true
    showPlan(plan)
    phase(current, 'fertig', `${plan.blocks.length} Bausteine${req.mcu === 'none' ? '' : `, ${plan.gpio.length} Signale am ${controllerShort(req.mcu)}`}`)

    // ---------- 3 Schaltplan und Platzierung ----------
    current = 'schaltplan'; phase(current, 'läuft')
    const args = planArgs(req), built = await call<{ parts: number; board: { width: number; height: number; layers: number }; edges: string[]; schematic_warnings: string[]; pins_swapped?: string; gpio?: Plan['gpio']; decisions?: string[]; too_small?: string }>('build_design', { ...args, requirements: { ...args.requirements, assumed }, route: false })
    // die Anordnung hat Pins getauscht: Plan und Bericht zeigen die gebaute Belegung
    if (built.pins_swapped && built.gpio) { plan = { ...plan, gpio: built.gpio, ...(built.decisions ? { decisions: built.decisions } : {}) }; showPlan(plan); log(built.pins_swapped) }
    if (built.too_small) log(built.too_small, 'warnung')
    for (const w of built.schematic_warnings.slice(0, 5)) log('Schaltplan: ' + w, 'warnung')
    phase(current, 'fertig', `${built.parts} Bauteile auf ${komma(built.board.width)} × ${komma(built.board.height)} mm, ${built.board.layers} Lagen`)

    // ---------- 4 Verlegen ----------
    current = 'verlegen'; phase(current, 'läuft')
    let routed = await call<{ open_after: number; still_open: string[]; seconds: number }>('route_all', {})
    phase(current, routed.open_after ? 'fertig' : 'fertig', routed.open_after ? `${routed.open_after} Verbindungen offen (${routed.still_open.slice(0, 4).join(', ')})` : `alles verlegt in ${komma(Math.round(routed.seconds * 10) / 10)} s`)

    // ---------- 5 Bewerten ----------
    current = 'bewerten'; phase(current, 'läuft')
    let score = p.score = await call<ScoreView>('score_design', { qty: req.qty })
    p.rounds.push({ n: 0, what: 'erster Entwurf', score: score.score, open: score.facts.openConnections ?? routed.open_after, kept: true })
    await call('snapshot', { action: 'save', name: 'entwurf-beste' })
    // die Punkte bewerten nur das Layout – ist der Auftrag nicht ganz abgedeckt, steht das gleich daneben
    mirror()
    phase(current, 'fertig', gradeLine(score, p.coverage))

    // ---------- 6 Verbessern ----------
    current = 'verbessern'; phase(current, 'läuft')
    let best = score, bestOpen = score.facts.openConnections ?? 0, layers = built.board.layers
    const max = o.maxRounds ?? 4
    for (const v of IMPROVE.slice(0, max)) {
      if (score.grade === 'bestellfertig' || (bestOpen === 0 && (best.score ?? 0) >= LAYOUT_READY)) break
      if (bestOpen === 0 && p.rounds.length > 2) break   // verlegt und zwei Versuche ohne Sprung: gut genug
      stop()
      log(`Runde ${p.rounds.length}: ${v.what} …`)
      await call('auto_place', v.args)
      routed = await call('route_all', {})
      score = await call<ScoreView>('score_design', { qty: req.qty })
      const better = betterScore(score, best)
      p.rounds.push({ n: p.rounds.length, what: v.what, score: score.score, open: score.facts.openConnections ?? routed.open_after, kept: better })
      if (better) { best = score; bestOpen = score.facts.openConnections ?? 0; p.score = score; await call('snapshot', { action: 'save', name: 'entwurf-beste' }) }
      send()
    }
    if (bestOpen > 0 && layers === 2) {
      await call('snapshot', { action: 'restore', name: 'entwurf-beste' })
      const a = await ask(`Mit 2 Lagen bleiben ${bestOpen} Verbindungen offen. 4 Lagen kosten bei JLCPCB etwas mehr, machen das Verlegen aber meist leicht. Mit 4 Lagen versuchen?`, ['Ja, 4 Lagen versuchen', 'Nein, bei 2 Lagen bleiben'])
      if (/^ja|4 lagen versuchen/i.test(a)) {
        await call('set_layers', { count: 4, content: 'reroute' })
        await call('auto_place', { gap: 2 })
        routed = await call('route_all', {})
        score = await call<ScoreView>('score_design', { qty: req.qty })
        const better = betterScore(score, best)
        p.rounds.push({ n: p.rounds.length, what: '4 Lagen mit Innenlagen für GND und Versorgung', score: score.score, open: score.facts.openConnections ?? routed.open_after, kept: better })
        if (better) { best = score; bestOpen = score.facts.openConnections ?? 0; layers = 4; p.score = score; await call('snapshot', { action: 'save', name: 'entwurf-beste' }) }
      }
    }
    // immer mit dem besten Stand weiter
    await call('snapshot', { action: 'restore', name: 'entwurf-beste' })
    score = p.score = await call<ScoreView>('score_design', { qty: req.qty })
    phase(current, 'fertig', p.rounds.length > 1 ? `${p.rounds.length - 1} Varianten probiert, beste: ${short(score.score)}` : 'nichts zu verbessern')

    // ---------- 7 Freigabe ----------
    current = 'freigabe'; phase(current, 'läuft')
    if (d.assess) {
      log('Das Sprachmodell schreibt die Einschätzung …')
      try { p.assessment = (await d.assess(assessPrompt(req, p.plan!, score, p.coverage))).trim(); stop() }
      catch (e) { if (d.signal.aborted) throw e; log('Keine Einschätzung vom Modell: ' + why(e), 'warnung') }
    }
    mirror()
    const fab = await call<{ ok: boolean; do_not_order?: string; folder: string; blockers: string[]; checks_failed: string[]; order: { level: string; items: string[] }; price_usd: { boards: number; assembly: number | null; qty: number } }>('export_fab', { ...(o.folder ? { folder: o.folder } : {}), qty: req.qty, report: report(req, p.plan!, score, p.rounds, p.assessment, p.suggest, p.coverage) })
    p.folder = fab.folder
    for (const b of fab.blockers) log('Fertigung gesperrt: ' + b, 'warnung')
    for (const c of fab.checks_failed) log('Gegenprobe der Fertigungsdaten: ' + c, 'warnung')
    if (fab.do_not_order) log(fab.do_not_order, 'warnung')
    phase(current, fab.ok ? 'fertig' : 'fehler', fab.ok ? `Fertigungsdaten geprüft, ${fab.price_usd.qty} Platinen etwa ${komma(fab.price_usd.boards)} $${fab.price_usd.assembly ? `, Bestückung ${komma(fab.price_usd.assembly)} $` : ''}, ohne Bauteile` : fab.do_not_order ?? 'Fertigungsdaten noch nicht freigegeben')
    p.state = 'fertig'; p.revisable = true
    mirror()
    p.message = finalMessage(score, p.coverage)
    send()
    return p
    } catch (e) {
      if (!(e instanceof Restart)) throw e
      if (attempt >= 8) throw new Error(`Nach ${attempt + 1} Änderungen während des Entwurfs höre ich hier auf. Alle sind vorgemerkt – mit einem weiteren Nachtrag geht es damit weiter.`)
      // Nachtrag: ab der Architektur neu – Plan, Runden und Bewertung des alten Stands gelten nicht mehr; Anforderungen und
      // Mitdenken bleiben erledigt (Mitdenken läuft nicht noch einmal). Der neue Plan braucht wieder eine Freigabe.
      // (vor dem ersten build_design eines Nachtrags beschreibt die Bewertung noch die unveränderte Platine)
      p.plan = undefined; p.rounds = []; p.assessment = undefined
      if (rebuilt) delete p.score
      if (!approvedBefore) delete p.approved
      const from = PHASES.findIndex(x => x.id === 'architektur')
      for (const x of p.phases) if (PHASES.findIndex(y => y.id === x.id) >= from) { x.state = 'offen'; delete x.detail }
      const a = p.phases.find(x => x.id === 'anforderungen')!; a.detail = describe(req)
      log('Nachtrag übernommen – ich plane ab der Architektur neu.')
    }
    }
  } catch (e) {
    const said = (e instanceof Error ? e.message : String(e ?? '')).trim() || 'Unbekannter Fehler ohne Meldung'
    const aborted = d.signal.aborted || said === 'abgebrochen'
    if (last && (current === 'anforderungen' || current === 'ergaenzungen')) {
      // Nachtrag abgebrochen, bevor etwas neu gebaut wurde: Platine und Fertigungsdaten sind unverändert – der fertige
      // Entwurf bleibt, wie er war, samt Ordner, und lässt sich weiter ändern
      const why = aborted ? 'Abgebrochen' : `Nicht eingearbeitet (${said.slice(0, 160)})`
      p.log.push({ kind: aborted ? 'info' : 'warnung', text: `${why} – der Nachtrag ist verworfen, der Entwurf bleibt, wie er war.` })
      if (p.log.length > 200) p.log.splice(0, p.log.length - 200)
      const keep: EntwurfProgress = { ...last, log: p.log, revisable: true, message: `${why} – der Nachtrag ist verworfen, der Entwurf bleibt, wie er war.` }
      emit(JSON.parse(JSON.stringify(keep)) as EntwurfProgress)
      return keep
    }
    phase(current, 'fehler')
    p.state = aborted ? 'abgebrochen' : 'fehler'
    // stehen die Anforderungen, lässt sich mit einem Nachtrag weitermachen (z. B. „ohne Motor", wenn der Plan blockiert)
    p.revisable = !!p.req && (current !== 'anforderungen' || reqReady)
    p.message = aborted ? 'Abgebrochen – was bis hier entstanden ist, liegt in der App und lässt sich mit Strg+Z zurücknehmen.' : said
    send()
    return p
  }

  /**
   * Einen blockierenden Befund vorlegen und entscheiden lassen (vor dem Mitdenken und am blockierten Plan):
   * – lässt er sich mit einer klaren Wahl auflösen (Controller ohne Baustein, Plus schalten, zu viel Strom), stehen die
   *   echten Alternativen als Antworten da (blockQuestion); eine eigene Antwort wird gelesen und sonst wie eine Änderung behandelt;
   * – „fehlt im Baukasten": Der Nutzer kann ausdrücklich ohne diesen Punkt weiterbauen – er bleibt dann als nicht umgesetzt
   *   in Abdeckung und Bericht stehen (auch Einträge des Modells, die keine Regel entfernen könnte); bei mehreren geht es
   *   auch in einem Schritt.
   * changed = Anforderungen geändert, dropped = Punkt weggelassen, unchanged = nichts verstanden oder nichts geändert.
   */
  async function resolveBlock(block: string[]): Promise<'changed' | 'dropped' | 'unchanged'> {
    const bq = blockQuestion(req, block[0])
    if (bq) {
      const a = await ask(`${bq.question}${block.length > 1 ? ` (Außerdem offen: ${block.slice(1).map(missingLabel).join(', ')}.)` : ''}`, [...bq.options, 'Anforderung ändern …', 'Abbrechen'])
      if (/^abbrech/i.test(a)) throw new Error('abgebrochen')
      if (!/^anforderung ändern/i.test(a)) {
        const was = req, res = applyAnswerEx(req, bq.field, a)
        // „Bei STM32 bleiben", „es muss Plus sein (nicht baubar)": bewusste Entscheidung – ehrlich beenden statt erneut fragen
        if (res.understood && keepsUnbuildable(a) && checkRequirements(res.req).some(x => x.blocking)) throw new Error(stayText(res.req, res.note))
        const diff = res.understood ? diffRequirements(was, res.req) : []
        if (diff.length) {
          req = res.req; known = [...new Set([...known, bq.field])]; p.req = req
          log('Änderung: ' + diff.join(' · '))
          return 'changed'
        }
        if (res.note) log(res.note, 'warnung')
        // keine der Antworten: wie eine freie Änderung lesen („ohne Lasten", „doch 2 A")
        return (await planChange(a)) ? 'changed' : 'unchanged'
      }
      const change = await ask('Was soll anders sein? (z. B. „Motoren mit 9 V“ oder „ohne Motor“)', [])
      return (await planChange(change)) ? 'changed' : 'unchanged'
    }
    const isMissing = !!req.missing?.includes(block[0])
    const others = isMissing ? block.filter(m => req.missing!.includes(m)) : []
    const dropAll = `Ohne alle ${others.length} Punkte weiterbauen`
    const a = await ask(`${block[0]}${others.length > 1 ? ` (dazu fehlen im Baukasten: ${others.slice(1).map(missingLabel).join(', ')})` : ''} Wie soll ich weitermachen?`,
      isMissing ? ['Anforderung ändern …', 'Ohne das weiterbauen', ...(others.length > 1 ? [dropAll] : []), 'Abbrechen'] : ['Anforderung ändern …', 'Abbrechen'])
    if (/^abbrech/i.test(a)) throw new Error('abgebrochen')
    const all = isMissing && others.length > 1 && /^ohne alle\b/i.test(a)
    if (all || (isMissing && /^ohne das weiterbauen/i.test(a))) {
      const gone = all ? others : [block[0]]
      req = withoutMissing(req, m => gone.includes(m))
      for (const m of gone) droppedMissing.add(m)
      log(`Weggelassen: ${gone.map(missingLabel).join(', ')} – steht in der Abdeckung und im Bericht als nicht umgesetzt.`)
      return 'dropped'
    }
    const change = /^anforderung ändern/i.test(a) ? await ask('Was soll anders sein? (z. B. „Motoren mit 9 V“ oder „ohne Motor“)', []) : a
    return (await planChange(change)) ? 'changed' : 'unchanged'
  }

  /**
   * Freie Antwort in der Architektur (am blockierten Plan oder an „So bauen?") einarbeiten – mit denselben Regeln wie
   * ein Nachtrag, die auch entfernen („ohne Status-LEDs", „ohne Display"). true = geändert, false = nichts erkannt.
   */
  async function planChange(text: string): Promise<boolean> {
    const t = text.trim()
    if (!t) return false
    const r = replyParts(t)
    // bloße Zustimmung (auch „Ja, bitte bauen" am blockierten Plan) ist keine Änderung – und geht nicht als Wunsch ans Modell
    let change = r.no ? r.rest : confirmsOnly(r, req, true) ? '' : t
    if (!change) {
      // bloßes „Nein" (oder „ok" am blockierten Plan): nachfragen, was anders sein soll
      const a = await ask('Was soll anders sein? (z. B. „noch zwei Taster", „doch 24 V", „ohne Status-LED", „mit Eingangsschutz")', ['Nichts ändern', 'Abbrechen'])
      if (/^abbrech/i.test(a)) throw new Error('abgebrochen')
      const r2 = replyParts(a)
      if (!a || /^nichts/i.test(a) || (r2.no && !r2.rest) || confirmsOnly(r2, req, true)) return false
      // „Ja, Verpolschutz" auf „Was soll anders sein?": das „Ja" ist nur Einleitung, der Rest ist die Änderung
      // („mach es schöner" bleibt ganz – der Rest gehört zum Verb)
      change = r2.no || (r2.yes && !r2.bound) ? r2.rest : a
    }
    return revise(change, true)
  }

  /**
   * Nachtrag einarbeiten: Regeln zuerst, sonst deutet das Modell (mit Bestätigung), sonst nachfragen. true = geändert.
   * plan = freie Antwort in der Architektur (kein eigener Nachtrag; „Abbrechen" in der Rückfrage bricht den Entwurf ab).
   */
  async function revise(note: string, plan = false): Promise<boolean> {
    const was = req
    if (!plan) log('Nachtrag: ' + note, 'antwort')
    let next = reviseRequirements(req, note), diff = diffRequirements(req, next)
    // Ein mit „Ohne das weiterbauen" weggelassener Punkt, den der Nutzer nun ganz zurücknimmt („ohne SD-Karte"): Das ändert
    // den Auftrag, auch wenn an den Anforderungen sonst nichts anders wird – er steht dann nicht mehr als Lücke da
    const back = [...droppedMissing].filter(m => withdrawsMissing(note, m))
    if (back.length) {
      for (const m of back) takeBack(m)
      log(`Nicht mehr gewünscht: ${back.map(missingLabel).join(', ')} – gilt nicht mehr als offener Punkt des Auftrags.`)
      if (!diff.length) return true
    }
    /** Text, aus dem die Änderung stammt (Nachtrag oder Antwort auf eine Rückfrage); confirmed = Deutung des Modells bestätigt */
    let from = note, confirmed = false
    if (!diff.length && d.json) {
      log(`Das Sprachmodell deutet ${plan ? 'die Antwort' : 'den Nachtrag'} …`)
      try {
        // eigenes Schema: nur damit kann das Modell Ergänzungen (extras), Taster/Eingänge und „fehlt im Baukasten" ausgeben
        const cand = coerceRevision(await d.json(revisePrompt(req, note), REVISE_SCHEMA), req)
        stop()
        const dd = diffRequirements(req, cand)
        if (dd.length) {
          const a = await ask(`Ich verstehe ${plan ? 'das' : 'den Nachtrag'} so: ${dd.join(' · ')}. Passt das?`, ['Ja, so ändern', 'Nein'])
          const r = replyParts(a)
          if (r.yes) {
            // „Ja, und noch eine LED": was nach der Zustimmung steht, kommt dazu. Ein Rest ohne Änderung und ohne anderen
            // Wunsch („Ja, das meinte ich", „Ja, bitte übernehmen", „Ja, eine LED") bestätigt; „ja, aber anders" bestätigt nichts
            const more = r.rest ? reviseRequirements(cand, r.rest) : cand
            if (diffRequirements(cand, more).length) { next = more; diff = diffRequirements(req, more); confirmed = true; from = r.rest }
            else if (confirmsOnly(r, cand)) { next = cand; diff = dd; confirmed = true }
          } else if (r.rest || (!r.no && a)) {
            // nur ein bloßes „Nein" lehnt ab – „Nein, noch 2 Motoren mit 9 V" oder eine eigene Antwort gilt statt der Deutung
            const t = r.no ? r.rest : a
            next = reviseRequirements(req, t); diff = diffRequirements(req, next); from = t
          }
        }
      } catch (e) {
        if (d.signal.aborted) throw e
        log(`Das Modell konnte ${plan ? 'die Antwort' : 'den Nachtrag'} nicht deuten (${why(e)}).`, 'warnung')
      }
    }
    // in der Architektur nur einmal nachhaken – danach steht die Frage zum Plan ohnehin wieder da
    for (let i = 0; !diff.length && i < (plan ? 1 : 2); i++) {
      const a = await ask(`In „${note}" habe ich nichts erkannt, was ich am Entwurf ändern kann. Was soll anders sein? (z. B. „noch zwei Taster", „doch 24 V", „ohne Status-LED", „mit Eingangsschutz")`, plan ? ['Nichts ändern', 'Abbrechen'] : ['Nichts ändern'])
      if (plan && /^abbrech/i.test(a)) throw new Error('abgebrochen')
      const r = replyParts(a)
      if (!a || /^(nichts|abbrech)/i.test(a) || (r.no && !r.rest)) break
      const t = r.no ? r.rest : a
      next = reviseRequirements(req, t); diff = diffRequirements(req, next); from = t
    }
    if (!diff.length) return false
    req = next
    // bekannt ist, was der Nutzer angegeben hat – auch in der Antwort auf die Rückfrage – und was er an der Deutung des
    // Modells bestätigt hat (sonst fragt die Runde danach z. B. die Motorspannung noch einmal ab und überschreibt sie)
    learn(note)
    if (from !== note) learn(from)
    if (confirmed) known = [...new Set([...known, ...changedFields(was, req)])]
    log('Änderung: ' + diff.join(' · '))
    try {
      const c = costOf(was, req)
      if (c.parts || Math.abs(c.perBoard) > 0.004) log(`Stückliste: ${c.detail} – ${fmtCost(c)}.`)
    } catch { /* Kosten nur zur Info */ }
    p.req = req
    return true
  }

  /** Passende Ergänzungen vorschlagen (Regeln, auf Wunsch mit Empfehlung des Modells) und die Auswahl übernehmen. */
  async function mitdenken(was?: Requirements) {
    phase('ergaenzungen', 'läuft')
    const prev = p.suggest, shown = new Set(prev?.list.map(s => s.id) ?? [])
    const text = o.resume ? `${p.text ?? o.text}\nNachtrag: ${o.resume.note}` : o.text
    // schon einmal angeboten und nicht genommen: das Modell empfiehlt es nicht noch einmal
    const declined = prev ? prev.list.filter(s => !isChosen(s.id, req)).map(s => s.id) : []
    let res = suggest(req, text)
    if (d.json) {
      log('Das Sprachmodell denkt mit …')
      try { const sp = suggestPrompt(text, req); res = mergeModel(res, await d.json(sp.prompt, suggestSchema(sp.ids)), req, declined); stop() }
      catch (e) { if (d.signal.aborted) throw e; log(`Keine Empfehlung vom Modell (${why(e)}) – es gelten die festen Regeln.`, 'warnung') }
    }
    // bei Nachträgen nur Neues anbieten – was schon einmal zur Wahl stand, bleibt, wie es entschieden wurde. Ausnahme:
    // eine noch nicht eingebaute Voraussetzung von Neuem (Signaleingang für den neuen Vorverstärker) steht wieder dabei,
    // denn die Kosten des Neuen sind nur sein Zuwachs darüber – ohne sie fehlten ihre Kosten in Auswahl, Summe und
    // Protokoll. Vorbelegt ist sie nur, wenn etwas Empfohlenes sie braucht.
    let list = res.list
    if (was) {
      const neu = res.list.filter(s => !shown.has(s.id))
      const need = new Set(withRequires(neu.map(s => s.id), res.list))
      const recNeed = new Set(withRequires(neu.filter(s => s.recommended).map(s => s.id), res.list))
      list = res.list.filter(s => !shown.has(s.id) || (need.has(s.id) && !isChosen(s.id, req)))
        .map(s => shown.has(s.id) ? { ...s, recommended: recNeed.has(s.id) } : s)
    }
    if (!list.length) { phase('ergaenzungen', 'fertig', was ? 'nichts Neues dazu' : 'keine passenden Ergänzungen'); return }
    const q = was ? 'Ich habe weiter mitgedacht – zu deiner Änderung passen diese Ergänzungen. Welche soll ich einbauen?' : 'Ich habe mitgedacht: Diese Ergänzungen passen zu deinem Gerät. Welche soll ich einbauen?'
    stop(); log(q, 'frage')
    const a = (await d.ask(q, ['Empfohlene übernehmen', 'Ohne Ergänzungen'], { items: list, ideas: res.ideas, qty: req.qty })).trim()
    stop()
    const c = parseChoice(a, list)
    if (c.cancel) throw new Error('abgebrochen')
    // was eine gewählte Ergänzung voraussetzt, kommt mit (die Kosten der abhängigen sind nur ihr Zuwachs)
    req = applySuggestions(req, list, withRequires(c.pick, list), c.other)
    if (c.other) learn(c.other)
    // gezählt wird, was danach tatsächlich drin ist – samt Voraussetzungen und dem, was „Sonstiges" dazu oder weg nimmt
    const got = list.filter(s => isChosen(s.id, req)), built = got.filter(s => s.kind !== 'hint'), hints = got.filter(s => s.kind === 'hint')
    const per = built.reduce((x, s) => x + s.cost.perBoard, 0), one = built.reduce((x, s) => x + s.cost.oneTime, 0)
    log((got.length ? 'Gewählt: ' + got.map(s => s.title).join(', ') : 'Keine Ergänzungen') + (c.other ? ` · Sonstiges: ${c.other}` : ''), 'antwort')
    if (built.length) log(`Zusammen etwa +${usd(per)} $ je Platine${one ? ` und einmalig ${usd(one)} $ Rüstgebühr` : ''} – bei ${req.qty} Stück rund ${usd(per * req.qty + one)} $.`)
    if (hints.length) log(`Vorgemerkt für den Bericht (noch ohne Baustein): ${hints.map(s => s.title).join(', ')}`)
    for (const i of res.ideas) log('Idee des Sprachmodells (ungeprüft): ' + i)
    const all = [...(prev?.list ?? []).filter(s => !list.some(l => l.id === s.id)), ...list]
    p.suggest = { list: all, picked: all.filter(s => isChosen(s.id, req)).map(s => s.id), ideas: res.ideas.length ? res.ideas : prev?.ideas ?? [] }
    for (const w of validateRequirements(req)) log(w, 'warnung')
    p.req = req
    phase('ergaenzungen', 'fertig', got.length ? `${built.length} eingebaut${hints.length ? `, ${hints.length} vorgemerkt` : ''}${built.length ? `, etwa +${usd(per)} $ je Platine` : ''}` : 'ohne Ergänzungen')
  }

  function showPlan(plan: PlanView) {
    if (p.plan) return
    wishOpen = ((plan as PlanView & { coverage?: Coverage }).coverage?.open ?? [])
    p.plan = { blocks: plan.blocks, gpio: plan.gpio, decisions: plan.decisions, board: plan.board, warnings: plan.warnings, ...(plan.supply?.length ? { supply: plan.supply } : {}) }
    for (const dcs of plan.decisions) log(dcs, 'entscheidung')
    for (const w of plan.warnings) log(w, 'warnung')
    mirror()
    if (p.coverage && !p.coverage.complete) log(p.coverage.text, 'warnung')
  }
}

const points = (n: number | null) => n === null ? 'nicht bewertbar' : `${n} von 100 Punkten`, short = (n: number | null) => n === null ? 'Layout nicht bewertbar' : `${n} Punkte`
/**
 * Schlussmeldung: „Bestellfertig" nur, wenn der Auftrag ganz abgedeckt ist – die Punkte bewerten allein das Layout.
 */
export function finalMessage(score: Pick<ScoreView, 'score' | 'grade' | 'hints'>, cov?: Pick<Coverage, 'open' | 'complete'>): string {
  const g = score.grade === 'bestellfertig' ? 'Bestellfertig' : score.grade === 'fast fertig' ? 'Fast fertig' : score.grade === 'nicht beurteilt' ? 'Fertigung geprüft, Schaltung noch nicht beurteilt' : 'Noch nicht fertig'
  const tail = score.grade === 'bestellfertig' ? 'Vor dem Bestellen Pinbelegungen und Werte gegen die Datenblätter prüfen.' : score.hints[0] ?? ''
  if (cov && !cov.complete) return `Layout ${g.toLowerCase()}, Auftrag nur teilweise umgesetzt (fehlt: ${coverageGaps(cov)}). Layoutnote ${points(score.score)}. ${tail}`.trim()
  return `${g}: Layoutnote ${points(score.score)}. ${tail}`.trim()
}

/**
 * Zeile der Phase „Bewerten": „87 Punkte – bestellfertig" nur bei ganz abgedecktem Auftrag; sonst ehrlich getrennt nach
 * Layout und Auftrag („87 Punkte – Layout bestellfertig, Auftrag teilweise (3 von 4)").
 */
export function gradeLine(score: Pick<ScoreView, 'score' | 'grade'>, cov?: Pick<Coverage, 'complete' | 'covered' | 'total'>): string {
  if (cov && !cov.complete) return `${short(score.score)} – Layout ${score.grade}, Auftrag teilweise (${cov.covered} von ${cov.total})`
  return `${short(score.score)} – ${score.grade}`
}

/** Besser = weniger offene Verbindungen, dann weniger verletzte Sperren, erst dann mehr Punkte. */
export function betterScore(s: Pick<ScoreView, 'score' | 'gates' | 'facts'>, best: Pick<ScoreView, 'score' | 'gates' | 'facts'>): boolean {
  const open = (x: typeof s) => x.facts.openConnections ?? 0, stops = (x: typeof s) => x.gates.filter(g => !g.ok).length
  return open(s) !== open(best) ? open(s) < open(best) : stops(s) !== stops(best) ? stops(s) < stops(best) : (s.score ?? -1) > (best.score ?? -1) + 0.5
}
/** Was die Layoutnote nicht sagt: Sperren und nicht bewertete Teile; leer, wenn alles bewertet und nichts gesperrt ist */
export function scoreBasis(s: Pick<ScoreView, 'score' | 'facts'> & Partial<Pick<ScoreView, 'parts'>>): string {
  const n = s.facts.blockedGates ?? 0, open = (s.parts ?? []).filter(p => p.points === 0 && /^nicht geprüft/.test(p.detail)).map(p => p.part), L: string[] = []
  if (n) L.push(`${n === 1 ? 'Eine Sperre ist' : `${n} Sperren sind`} verletzt: Bestellt werden kann so nicht, auch wenn das Layout Punkte bekommt.`)
  if (open.length) L.push(`Nicht bewertet und in der Note nicht enthalten: ${open.join(', ')}.`)
  return L.join(' ')
}

export function describe(r: Requirements): string {
  const range = `${komma(r.power.vMin)}–${komma(r.power.vMax)} V`, src = r.power.source === 'usb' ? 'USB-C 5 V' : r.power.source === 'battery' ? `Li-Ion-Zelle ${range}` : `Netzteil ${range}`
  const load = `${r.counts.load} ${r.counts.load === 1 ? 'Lastausgang' : 'Lastausgänge'}${r.loadCurrent ? ` je ${String(r.loadCurrent).replace('.', ',')} A` : ''}${r.switchSide === 'high' ? ', Plus geschaltet (High-Side)' : ''}${r.pwm ? ', PWM' : ''}`
  const f = r.features.map(x => x === 'led' ? `${r.counts.led} LED` : x === 'load' ? load : x === 'motor' ? `${r.counts.motor} ${r.counts.motor === 1 ? 'Motor' : 'Motoren'}` : FEATURE_NAMES[x] ?? x).join(', ')
  const x = (r.extras ?? []).map(e => e === 'button' ? `${r.counts.button ?? 1} Taster` : e === 'inputs' ? `${r.counts.input ?? 4} Optokoppler-Eingänge` : EXTRA_NAMES[e]).join(', ')
  return `${src}${r.mcu === 'none' ? '' : ', ' + controllerShort(r.mcu)}${f ? ', ' + f : ''}${x ? ', ' + x : ''}`
}
const usd = (v: number) => (Math.round(v * 100) / 100).toFixed(2).replace('.', ',')

export function assessPrompt(r: Requirements, plan: PlanView, s: ScoreView, cov?: Coverage): string {
  return [
    'Du bist Prüfingenieur für Leiterplatten. Bewerte den folgenden automatisch erzeugten Entwurf ehrlich und knapp auf Deutsch (höchstens 200 Wörter), sprich den Nutzer mit „du" an.',
    'Gliederung: **Empfehlung** (bestellen oder nicht, ein Satz), **Warum**, **Risiken und Prüfen** (konkret: was gegen Datenblatt, was am Muster messen), **Nächster Schritt**.',
    'Erfinde keine Messwerte und keine Bauteilnummern; nutze nur die Angaben unten.',
    '',
    `Auftrag: ${r.summary}`,
    `Anforderungen: ${describe(r)}`,
    `Bausteine: ${plan.blocks.map(b => b.title).join('; ')}`,
    `GPIO: ${plan.gpio.map(g => `${g.signal}=${g.pin}`).join(', ') || 'keine'}`,
    `Layoutnote: ${points(s.score)} (bewertet nur das Layout); Urteil über die Platine: ${s.grade}`,
    ...(scoreBasis(s) ? [scoreBasis(s)] : []),
    ...(cov ? [cov.text] : []),
    `Sperren: ${s.gates.map(g => `${!g.ok ? 'OFFEN' : g.checked === false ? 'NICHT GEPRÜFT' : 'ok'} ${g.title}: ${g.detail}`).join('; ')}`,
    `Teilpunkte: ${s.parts.map(x => `${x.part} ${x.points}/${x.max} (${x.detail})`).join('; ')}`,
    `Hinweise: ${s.hints.join('; ') || 'keine'}`,
    `Planwarnungen: ${plan.warnings.join('; ') || 'keine'}`
  ].join('\n')
}

export function report(r: Requirements, plan: PlanView, s: ScoreView, rounds: RoundView[], assessment?: string, sug?: EntwurfProgress['suggest'], cov?: Coverage): string {
  const L: string[] = []
  const cell = (t: string) => t.replace(/\|/g, '/').replace(/\n/g, ' ')
  L.push(`# ${r.name || 'Entwurf'} – Entwurfsbericht`, '', `> ${r.summary}`, '', `Erstellt von BoardLab (autonomer Entwurf). **Layoutnote: ${points(s.score)} – ${s.grade}.**${cov ? ` **${cov.complete ? `Auftrag abgedeckt: ${cov.covered} von ${cov.total}.` : `Auftrag nur teilweise umgesetzt (${cov.covered} von ${cov.total}; fehlt: ${coverageGaps(cov)}).`}**` : ''}`, '',
    'Die Punkte bewerten nur das Layout (Versorgung, Stützkondensatoren, Paare, Rückstrom, Führung, Anordnung) – ob die Platine tut, was der Auftrag verlangt, steht unter „Auftragserfüllung".', '')
  if (cov) L.push('## Auftragserfüllung', '', `${cov.covered} von ${cov.total} Punkten des Auftrags sind umgesetzt.`, '', ...cov.done.map(x => `- ✓ ${x}`), ...cov.open.map(x => `- ✗ ${x}`), '')
  if (assessment) L.push('## Einschätzung', '', assessment, '')
  L.push('## Anforderungen', '', `- ${describe(r)}`, `- Stückzahl für den Preis: ${r.qty}`, '')
  if (sug?.list.length) L.push('## Mitgedacht: Ergänzungen', '', 'Vorgeschlagen vom Entwurf, Mehrkosten je Platine aus den JLC-Preisen der Bauteile (ohne Leiterplatte; Hinweise ohne Baustein als Richtwert).', '',
    '| Ergänzung | gewählt | Mehrkosten | Warum | Bringt | Weglassen, wenn |', '|---|---|---|---|---|---|',
    ...sug.list.map(x => `| ${cell(x.title)} | ${isChosen(x.id, r) ? (x.kind === 'hint' ? 'vorgemerkt' : 'ja') : 'nein'} | ${cell(fmtCost(x.cost))} | ${cell(x.why)} | ${cell(x.value)} | ${cell(x.skip)} |`), '')
  if (r.todo?.length) L.push('### Vorgemerkt (noch ohne Baustein – von Hand ergänzen)', '', ...r.todo.map(t => `- ${t.replace(/^hint:\S+\s/, '')}`), '')
  if (sug?.ideas.length) L.push('### Weitere Ideen des Sprachmodells (ungeprüft)', '', ...sug.ideas.map(i => `- ${i}`), '')
  L.push('## Architektur', '', '| Baustein | Warum |', '|---|---|', ...plan.blocks.map(b => `| ${b.title} | ${b.why.replace(/\|/g, '/')} |`), '')
  if (plan.gpio.length) L.push('### GPIO-Belegung', '', '| Signal | Pin | Warum |', '|---|---|---|', ...plan.gpio.map(g => `| ${g.signal} | ${g.pin} | ${g.why.replace(/\|/g, '/')} |`), '')
  // Versorgungsbaum: woher jede Spannung kommt – Einrückung als verschachtelte Liste
  if (plan.supply?.length) L.push('## Versorgung: woher die Spannungen kommen', '', ...plan.supply.map(t => { const n = t.length - t.trimStart().length; return ' '.repeat(n) + '- ' + t.trim() }), '')
  L.push('## Entscheidungen', '', ...plan.decisions.flatMap(x => [x, '']))
  if (plan.warnings.length) L.push('## Warnungen aus der Planung', '', ...plan.warnings.map(w => `- ${w}`), '')
  L.push('## Layoutnote', '', '| Teil | Punkte | Befund |', '|---|---|---|', ...s.parts.map(x => `| ${x.part} | ${x.points} / ${x.max} | ${x.detail.replace(/\|/g, '/')} |`), '')
  if (scoreBasis(s)) L.push(scoreBasis(s), '')
  L.push('### Sperren', '', ...s.gates.map(g => `- ${!g.ok ? '✗' : g.checked === false ? '○' : '✓'} ${g.title}: ${g.detail}`), '')
  if (s.hints.length) L.push('### Was noch besser ginge', '', ...s.hints.map(h => `- ${h}`), '')
  if (rounds.length > 1) L.push('## Verbesserungsrunden', '', '| Runde | Versuch | Punkte | offen | behalten |', '|---|---|---|---|---|', ...rounds.map(x => `| ${x.n} | ${x.what} | ${x.score ?? '–'} | ${x.open} | ${x.kept ? 'ja' : 'nein'} |`), '')
  L.push('## Vor dem Bestellen', '', '- Pinbelegung, Footprints und Werte gegen die Datenblätter prüfen (die Bausteine folgen den Datenblatt-Grundschaltungen, ersetzen die Prüfung aber nicht).', '- Bestellampel in BoardLab ansehen (Lagerbestand und Preise der Bauteile).', '- Erstes Muster messen: Versorgungsspannungen, Ruhestrom, Temperatur der Regler.', '')
  return L.join('\n')
}

export { defaultRequirements, ALL_KNOWN, coverage }
export type { Coverage }
