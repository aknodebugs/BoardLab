// Das eine Urteil über eine Platine. Alle Stellen, die „bestellfertig" sagen (score_design, run_checks, release_check, export_fab,
// Bestellansicht, Entwurfsdialog), fragen hier – sonst widersprechen sie sich. Vier getrennte Aussagen, die nicht verrechnet werden:
//   Auftrag    ist alles gebaut, was gewünscht war?
//   Sperren    ist etwas offen oder falsch?
//   Layout     wie gut ist angeordnet und verlegt (quality.ts)?
//   Bestellung kann der Fertiger die Teile bestücken?
import { AI_REVIEW, reviewCheck, type ReviewCheck } from '../review/reviewDone'
import { mainsClosest, mainsOf } from '../safety/mains'
import type { ValueCoverage } from './coverage'
import { pinsNotChecked } from '../review/pinRules'
import { isSettled, type Marks } from './settled'
import { measuredState } from '../current/measured'
import { simState } from '../review/simNotes'
import { leftovers } from './leftover'
import { opinionLines } from './opinionLines'
import type { Board } from '../model'
import { failedTitle } from './gateText'
import { MAIN_GATE, scoreDesign, withRefs, type DesignScore, type ScoreGate } from '../design/score'
import type { ViaFlowInput } from '../current/ampacity'
import type { OrderLevel, OrderResult } from '../export/order'
import { designReview } from '../review/review'
import { layoutQuality, type LayoutQuality } from './quality'
import { soundness } from './sound'
import { stressSummary, stressTest, type Probe, type StressResult } from './stress'
import { LAYOUT_POOR, LAYOUT_READY, PART_READY } from './limits'

/** „nicht beurteilt“: keine Sperre, aber die Leistungsteile sind ungeprüft. „Fast fertig“ hieße, die Schaltung sei angesehen */
export type Verdict = 'bestellfertig' | 'fast fertig' | 'nicht beurteilt' | 'nicht fertig'
export interface ReleaseTask { state: 'erfüllt' | 'offen' | 'unbekannt'; open: string[]; text: string }
/** Wie ein offener Punkt verschwindet: an der Platine ändern, Annahmen bestätigen, als Abweichung vom Wunsch oder als Gefahr mit Begründung hinnehmen, Warnung einzeln freigeben */
export type PointWay = 'ki' | 'bauen' | 'annahmen' | 'wish' | 'risk' | 'warnung'
export interface OpenPoint { text: string; way: PointWay; /** darunter wird er hingenommen (Board.settled) */ key: string; /** Ausmaß beim Freigeben, größer = schlimmer */ marks?: Marks; /** gleichbedeutende Punkte, die mit entschieden sind */ same?: string[]; /** Spannung, Strom oder Hauptfunktion fehlt: nur einzeln freizugeben, nie zusammen mit anderem */ single?: boolean }
/** „bestellfertig" allein klänge so, als wäre Hingenommenes gelöst; ohne Zahl, weil ein Sachverhalt mehrere Schlüssel haben kann */
export const TAKEN = 'Einzelne Punkte sind nur hingenommen, nicht gelöst'
export interface ReleaseState {
  verdict: Verdict
  /** das Urteil in einem Satz, mit dem wichtigsten Grund */
  text: string
  task: ReleaseTask
  /** verletzte Sperren: Damit ist die Platine falsch oder unvollständig */
  blockers: ScoreGate[]
  layout: LayoutQuality & { ok: boolean }
  order: { level: OrderLevel; stops: string[] }
  /** keine Sperre, aber vor dem Bestellen zu erledigen */
  todo: string[]
  /** dieselben Punkte einzeln, jeder mit seinem Weg */
  points: OpenPoint[]
  /** was der Nutzer mit Begründung freigeben kann, einzeln: auch sperrende Abweichungen vom Wunsch */
  decide: OpenPoint[]
  /** kann nur ein Mensch bestätigen */
  confirm: string[]
  /** mit Begründung hingenommen: nicht gelöst, gehört deshalb neben das Urteil */
  taken: { text: string; reason: string; key: string }[]
  /** hier nicht geprüft – kein „in Ordnung". Nach Thema gebündelt, die Einzelpunkte nennt die Entwurfsprüfung */
  notChecked: string[]
  /** Von der KI im geführten Prüfdurchgang beurteilt: getrennt von allem, was BoardLab selbst geprüft hat */
  judged: string[]
  /** Wie viele Grenzwerte der Bauteile gerechnet sind */
  coverage: ValueCoverage
  /** gehört unmittelbar vor die Bestellung und ist noch nicht erledigt: Bestand, Katalogabgleich, Fertigungsdateien */
  pending: string[]
  /** Belastungsprobe; fehlt nur, wenn sie ausgefallen ist */
  stress?: StressResult
  /** Prüfpunkte, Sperren und Kennwerte dahinter */
  score: DesignScore
  /** Stand der Prüfung durch eine KI */
  ai: ReviewCheck
}
export interface ReleaseInput {
  qty?: number; switchLoss?: number; flows?: ViaFlowInput
  /** Bestellampel der App (mit Bestand und Dateiprüfung); sonst ohne Netz gerechnet */
  order?: OrderResult
  /** schon gerechnete Belastungsprobe; null = Rechnung ausgefallen */
  stress?: StressResult | null
  /** schon gerechnete Layoutnote */
  layout?: LayoutQuality
  /** Auftragserfüllung; fehlt sie, gehört zur Platine kein Auftrag, gegen den sich prüfen ließe */
  task?: { complete: boolean; open: string[]; text: string }
  /** Offenes aus dem Auftrag, das schon als Sperre dasteht: nicht zweimal aufführen */
  covered?: string[]
  /** sperrende Abweichungen vom Wunsch */
  wrong?: OpenPoint[]
  /** Freigaben, deren Punkt schlechter geworden ist */
  reopened?: string[]
  /** Gefahren und bewusste Abweichungen, die noch niemand mit Begründung hingenommen hat */
  risks?: string[]
  /** Ausmaß zu einzelnen Gefahren, für das Hinnehmen */
  riskMarks?: Record<string, Marks>
  /** Lücken, die nicht aus der Platine kommen: ausstehender geführter Prüfdurchgang */
  gaps?: string[]
  /** Urteile des geführten Prüfdurchgangs, nur zum Anzeigen */
  judged?: string[]
  /** Annahmen, die der Nutzer noch nicht bestätigt hat */
  assumptions?: string[]
}
/** Zeilen der Bestellampel, die schon als Sperre dastehen */
const IN_GATES = new Set(['connections', 'rules', 'outline', 'data', 'review', 'current'])

/** Warnungen der Bestellampel, die „bestellfertig" aufhalten, bis sie behoben oder freigegeben sind */
const HOLDS = new Set(['dfm-warn', 'below-fab', 'hdi-vias', 'part-lifecycle'])
/** Was erst kurz vor dem Bestellen entsteht: Bestand, Katalogabgleich, Fertigungsdateien; dazu eigene Soll/Ist-Prüfungen ohne aktuelles Ergebnis */
const LATE = new Set(['files', 'stock', 'fit', 'checks'])

/** Der Befund der Entwurfsprüfung hinter der Probe ist schon freigegeben – für genau diese Teile, nicht für eine andere Stelle mit derselben Regel */
export const probeWaived = (board: Board, p: Pick<Probe, 'rule' | 'refs'>): boolean => !!p.rule && p.refs.length > 0 && !!board.waivers?.some(w => w.area === 'review' && w.kind === p.rule && p.refs.every(x => w.objs?.includes(x)))
/** Auslastung der Grenze; ohne Zahl zählt, welche Teile betroffen sind */
export const probeMarks = (p: Probe): Marks => { const { value: v, limit: l } = p; return p.dir === 'min' && v !== undefined && v <= 0 ? { [`${p.dir} ${p.unit}`]: 1e6 - v } : v !== undefined && l !== undefined && v > 0 && l > 0 ? { [`${p.dir} ${p.unit}`]: p.dir === 'max' ? v / l : l / v } : v !== undefined ? { [`${p.dir} ${p.unit}`]: p.dir === 'max' ? v : -v } : Object.fromEntries(p.refs.map(x => [x, 1])) }
/** So heißt eine Probe in den offenen Punkten; darunter wird sie auch hingenommen */
export const stressLabel = (title: string): string => `Belastungsprobe, ${title}`

/** Vergleichsname eines Punkts aus dem Auftrag: ohne Klammer und Weg von Hand, damit Sitzung und gespeichertes Projekt denselben meinen */
export const pointKey = (t: string): string => t.replace(/^Nicht zugeordnet: /, '').replace(/^Schwächer als gewünscht, vom Nutzer so gewählt: /, '').replace(/(?:\s*\(|:\s).*$/, '').trim() || t
/** Offenes aus dem Auftrag, das Schaden bedeuten kann: gehört zu den Gefahren, nicht zu den Geschmacksfragen */
const HARM = /^Not-Aus|^„[^"]*(?:sicher|schutz|fest|dicht|geschützt|beständig|hemm)|^(?:Einsatz draußen|Galvanische|Tiefentladung|Kurzschlussschutz|Betrieb im Fahrzeug|Nachweis|Schutz gegen|Verpol|Eingangsschutz)|sicherung|(?<!\d)(?:1\d\d|2\d\d|400)\s*V(?![a-zäöü])/i

/** Netzspannung auf der Platine: Das Urteil nennt sie immer, auch wenn alle Abstände stimmen */
function mainsLine(board: Board): string[] {
  const map = mainsOf(board); if (!map.hot.size) return []
  const three = new Set([...map.hot.values()].map(h => h.role).filter(r => /^L[123]$/.test(r))).size > 1, near = mainsClosest(board, map)
  return [`Netzspannung (${three ? '230/400 V' : '230 V'}) auf ${[...map.hot.keys()].slice(0, 4).map(n => board.nets[n]).join(', ')}${map.hot.size > 4 ? ' …' : ''}: ${near ? `kleinster Abstand zu anderen Netzen ${near.gap.toFixed(1).replace('.', ',')} mm. ` : ''}Berührschutz, Absicherung und Gehäuse von einer Elektrofachkraft prüfen lassen`]
}

export function releaseState(board: Board, o: ReleaseInput = {}): ReleaseState {
  const score = scoreDesign(board, { qty: o.qty, switchLoss: o.switchLoss, flows: o.flows, order: o.order }), q = o.layout ?? layoutQuality(board, { emc: score.emc ?? null }), order = score.order
  const task: ReleaseTask = !o.task ? { state: 'unbekannt', open: [], text: 'Kein Auftrag hinterlegt – ob alles Gewünschte auf der Platine ist, ist nicht geprüft.' } : { state: o.task.complete ? 'erfüllt' : 'offen', open: o.task.open, text: o.task.text }
  // fehlt eine Hauptfunktion, steht das vor allem anderen: Kein Layout macht die Platine dann brauchbar
  const blockers = score.gates.filter(g => !g.ok).sort((a, b) => +(b.title === MAIN_GATE) - +(a.title === MAIN_GATE)), unchecked = score.gates.filter(g => g.ok && g.checked === false)
  // Schaltungsfehler der Entwurfsprüfung sperren auch dann, wenn die Ampel sie schon nennt – einmal aufgeführt
  const review = designReview(board), wrong = review.filter(f => f.severity === 'error' && f.rule !== 'pinout')
  const sound = soundness(board, review, { matched: order.areas.some(a => a.id === 'fit' && a.state === 'pass'), unmatched: order.unmatched })
  const heat = measuredState(board)
  blockers.push(...sound.gates, ...heat.gates)
  if (wrong.length && !blockers.some(g => g.title === 'Bestellampel ohne Sperre')) blockers.push({ ok: false, title: 'Schaltung ohne Fehler', detail: wrong.slice(0, 3).map(f => withRefs(f.title, f.refs).slice(0, -1)).join(', ') })
  // Belastungsprobe: Was im normalen Betrieb nicht hält, ist vor dem Bestellen zu lösen; Fehlerfälle entscheidet der Nutzer. Eine nicht bestandene Probe hält „bestellfertig" auf, bis sie gelöst oder mit Begründung hingenommen ist
  const gone = (key: string, marks?: Marks) => isSettled(board.settled, key, marks)
  let stress = o.stress ?? undefined; if (o.stress === undefined) try { stress = stressTest(board) } catch { stress = undefined }
  const broken = (stress?.probes ?? []).filter(p => p.state === 'hält nicht' && !gone(stressLabel(p.title), probeMarks(p)) && !probeWaived(board, p)
    // Schaltungsfehler sperren schon; dieselbe Stelle nicht zweimal nennen. Der Fehler muss alle Teile der Probe nennen, sonst fehlt eins in der Liste
    && !(p.rule && p.refs.length && wrong.some(f => f.rule === p.rule && p.refs.every(r => f.refs?.includes(r)))))
  const low = q.parts.filter(p => p.score !== null && p.score < PART_READY), layoutOk = q.score !== null && q.score >= LAYOUT_READY && !low.length
  const stops = order.items.filter(i => i.level === 'stop' && !IN_GATES.has(i.area ?? '')).map(i => i.title)
  // Nicht bestandene Prüfungen der Bestellampel, die keine eigene Sperre haben: zu wenig Bestand, unpassende Teile, verfehlte Soll/Ist-Prüfung,
  // Warnungen der Fertigung, Regeln unter der Fertigungsgrenze, auslaufende Teile. Der Strom je Bahn steht schon bei den Vorbehalten der Bewertung.
  // Eine abgebrochene Teilprüfung hat nichts geprüft: Sie bleibt offen, bis der Nutzer selbst nachgesehen hat und sie einzeln hinnimmt
  const failed = order.items.filter(i => i.level === 'warn' && i.area !== 'current' && (i.fails || HOLDS.has(i.id ?? ''))), crashed = order.items.filter(i => i.crashed)
  const pt = (way: PointWay) => (text: string): OpenPoint => ({ text, way, key: text }), dot = (t: string) => t.replace(/\.$/, '')
  // Vorbehalte der Bewertung: Überlappung und Verbindung sind Warnungen mit eigener Freigabe. Eine zu schmale Bahn ist mit dem vollen Netzstrom
  // gerechnet und kann an Abzweigen in Ordnung sein, eine ausgefallene Rechnung lässt sich nicht bauen: beides entscheidet der Nutzer
  const sims = simState(board, board.measured?.sim, [...blockers.map(g => `${g.title}: ${g.detail}`), ...sound.risks.map(r => r.text), ...heat.risks.map(r => r.text), ...sound.warnings.map(f => withRefs(f.title, f.refs)), ...broken.map(p => `${p.title} ${p.refs.join(' ')} ${p.how}`)])
  const every = [
    ...(o.assumptions ?? []).map(a => ({ text: `Annahme bestätigen lassen: ${a}`, way: 'annahmen' as const, key: a })),
    ...[...(q.score === null ? ['Layout nicht bewertbar – zu wenig verlegt oder zu messen'] : q.score < LAYOUT_READY ? [`Layoutnote ${q.score}, nötig ${LAYOUT_READY}`] : []),
      ...low.map(p => `${p.label} zu schlecht (${p.score} von 100, mindestens ${PART_READY}): ${p.detail}`)].map(pt('bauen')),
    ...sound.risks.map((r): OpenPoint => ({ ...r, way: 'risk' })),
    // Was die Belastungsprobe zu demselben Teil schon meldet, nicht noch einmal
    ...heat.risks.filter(r => !broken.some(p => p.unit === '°C' && p.refs.some(x => r.key === `Zu heiß: ${x}`))).map((r): OpenPoint => ({ ...r, way: 'risk' })),
    ...sims.risks.map((r): OpenPoint => ({ ...r, way: 'risk' })),
    ...sound.warnings.map(f => pt('warnung')(withRefs(f.title, f.refs))),
    ...score.reservations.map((t): OpenPoint => ({ ...pt(/accept_warning/.test(t) ? 'warnung' : 'risk')(t), ...score.reserve[t] })),
    ...(o.risks ?? []).map(t => /^Schwächer als gewünscht/.test(t) ? { text: t, way: 'wish' as const, key: t.replace(/^Schwächer als gewünscht, vom Nutzer so gewählt: /, '') } : { ...pt('risk')(t), ...(o.riskMarks?.[t] ? { marks: o.riskMarks[t] } : {}), ...(HARM.test(t) ? { single: true } : {}) }),
    ...broken.map(p => ({ text: `${stressLabel(p.title)}${p.fault ? ' (Fehlerfall, hinnehmen oder absichern)' : ''}: ${dot(p.how)}`, way: 'risk' as const, key: stressLabel(p.title), marks: probeMarks(p), ...(p.rule === 'reverse-polarity' ? { single: true } : {}) })),
    ...(stress?.probes ?? []).filter(p => p.tight && !gone(stressLabel(p.title), probeMarks(p))).map(p => ({ text: `${stressLabel(p.title)} knapp an der Grenze, am Muster messen: ${dot(p.how)}`, way: 'risk' as const, key: `${stressLabel(p.title)} knapp an der Grenze`, marks: probeMarks(p) })),
    ...stops.map(t => pt('bauen')(`Bestellung: ${t}`)),
    ...failed.map(i => pt('warnung')(`Bestellung: ${i.title}${i.detail ? ` – ${dot(i.detail)}` : ''}`)),
    ...crashed.map(i => ({ text: `Bestellung: ${i.title} – ${dot(i.detail)}`, way: 'risk' as const, key: i.title, single: true })),
    ...(!stress ? [{ text: 'Belastungsprobe: Rechnung ausgefallen, nichts davon ist geprüft', way: 'risk' as const, key: 'Belastungsprobe ausgefallen', single: true }] : []),
    ...unchecked.map(g => ({ text: `${g.title}: ${g.detail}`, way: 'risk' as const, key: `${g.title}: nicht geprüft` })),
    // Netzspannung zu nah an berührbarem Kupfer meldet auch die EMV-Rechnung
    ...(score.emc?.findings ?? []).filter(f => f.severity === 'error' && f.category === 'Sicherheit' && !blockers.some(g => g.detail.includes(f.title))).map(f => ({ text: withRefs(f.title, f.refs), way: 'risk' as const, key: f.title, single: true }))
  ] as OpenPoint[]
  // Verglichen wird auch mit Hingenommenem: Das Gutachten holt nichts zurück, was der Nutzer an anderer Stelle entschieden hat
  const opinion = opinionLines(board, [...blockers.map(g => `${g.title}: ${g.detail}`), ...every.map(p => p.text)])
  const points: OpenPoint[] = [...every, ...opinion.points.map((p): OpenPoint => ({ ...p, way: 'risk' }))].filter(p => p.way === 'bauen' || p.way === 'annahmen' || !gone(p.key, p.marks))
  // Ohne abgeschlossene Prüfung durch eine KI ist nichts „bestellfertig". Der Punkt steht vorn und lässt sich weder freigeben noch hinnehmen
  const ai = reviewCheck(board); if (ai.state !== 'fertig') points.unshift({ text: ai.text, way: 'ki', key: AI_REVIEW })
  const rest = task.open.filter(t => !o.covered?.includes(t))
  const todo = [...(task.state === 'offen' && rest.length ? [`Auftrag nicht ganz umgesetzt: ${rest.join(', ')}`] : []), ...points.map(p => p.text)]
  if (task.state === 'offen') points.unshift(...rest.map(t => ({ text: t, way: HARM.test(pointKey(t)) ? 'risk' as const : 'wish' as const, key: pointKey(t), ...(HARM.test(pointKey(t)) || /(?<![\w.,])\d+(?:[.,]\d+)?\s*-?\s*m?[VAW](?![a-zäöüß])/.test(pointKey(t)) ? { single: true } : {}) })))
  // Was wieder offen ist, weil es schlechter wurde, gilt nicht mehr als hingenommen
  const taken = (board.settled ?? []).filter(x => !x.of && !points.some(p => p.key === x.key) && !o.reopened?.includes(x.key)).map(x => ({ text: x.text ?? x.key, reason: x.reason, key: x.key }))
  const decide = [...(o.wrong ?? []), ...points.filter(p => p.way === 'wish' || p.way === 'risk')]
  const verdict: Verdict = blockers.length || q.score === null || q.score < LAYOUT_POOR ? 'nicht fertig' : sound.coverage.unjudged && !gone(sound.coverage.doubt!.key, sound.coverage.doubt!.marks) ? 'nicht beurteilt' : todo.length ? 'fast fertig' : 'bestellfertig'
  // Lage und Drehung kennt nur die Vorschau des Fertigers, Belegungen nur das Datenblatt
  const rot = order.items.find(i => i.id === 'rotation-check'), models = board.footprints.filter(f => /^(U|Q|J)\d/i.test(f.ref) && !f.dnp).length
  const shown = [...blockers.map(g => g.detail), ...every.map(p => p.text), ...todo, ...taken.map(x => x.text)], left = leftovers(board, { shown, review, emc: score.emc, order: order.items })
  const confirm = [
    ...(models ? ['Anschlussbelegung der Bausteine, Transistoren und Stecker mit dem Datenblatt vergleichen'] : []),
    ...(rot ? [`Drehung in der Bestückungsvorschau ansehen: ${(rot.refs ?? []).slice(0, 12).join(', ')}${(rot.refs?.length ?? 0) > 12 ? ' …' : ''}`] : []),
    // steht bei Platinen aus einem Wunsch schon als offener Punkt da (hazards.ts), bis der Nutzer es hinnimmt
    ...(!o.risks?.some(r => /^Not-Aus/.test(r)) && board.nets.some(n => /^\/?ESTOP_OK$/.test(n)) ? ['Not-Aus: keine zertifizierte Sicherheitsfunktion; bei Verletzungsgefahr gehört ein Sicherheitsrelais in die Versorgung der Antriebe', 'Not-Aus: Nach dem Entriegeln läuft der Antrieb sofort weiter, wenn die Firmware ihn nicht abgemeldet hat – Neustart nur auf neuen Startbefehl'] : []),
    ...(board.footprints.some(f => /Pololu_Breakout/.test(f.lib + (f.props.FootprintId ?? ''))) ? ['Treibermodul: Beschriftung EN, GND und VMOT der Platine mit dem Aufdruck des Moduls vergleichen, erst dann stecken; Motorstrom am Modul einstellen'] : []),
    ...mainsLine(board), ...heat.confirm, ...sims.confirm, ...opinion.confirm([...shown, ...left]), ...left,
    'Größe, Befestigung und Steckerlage mit dem Gehäuse vergleichen',
    ...(board.waivers?.length ? [`${board.waivers.length} freigegebene Warnungen noch einmal ansehen`] : []),
    ...(taken.length ? [`${taken.length} hingenommene Punkte noch einmal ansehen: ${taken.map(x => pointKey(x.text)).slice(0, 6).join(', ')}${taken.length > 6 ? ' …' : ''}`] : [])
  ]
  // Nach Thema gebündelt, höchstens rund zehn Zeilen: Hunderte Einzelpunkte liest niemand, wenige fehlende Angaben schon
  const one = (label: string, l: string[]) => l.length > 1 ? [`${label}: ${[...new Set(l)].map(dot).join('; ')}`] : l, limits = sound.coverage, circuit = review.filter(f => f.unknown && !/^(derating|power)-offen$/.test(f.rule)).map(f => f.title)
  // Zu Kondensatoren am Regler, deren Kapazität unter Spannung sinkt, ist der Bedarf nicht hinterlegt
  const caps = [...new Set(review.filter(f => f.rule === 'mlcc-dc-bias' && /nicht hinterlegt/.test(f.detail)).flatMap(f => f.refs ?? []))]
  const notChecked = [
    ...(task.state === 'unbekannt' ? ['Auftrag'] : []), ...(limits.share < 1 ? [limits.text.split('; ungeprüft sind')[0]] : []), ...limits.topics.slice(0, 3).map((t, i) => i === 2 && limits.topics.length > 3 ? `${t.text}. Dazu ${limits.topics.slice(3).map(x => `${x.need} (${x.points})`).join(', ')}` : t.text), ...(o.gaps ?? []),
    ...one('Schaltung und Layout', [...circuit, ...q.notJudged, ...score.coverage.open.map(x => `${x}: nicht oder nur teilweise geprüft`), ...pinsNotChecked(board), ...(caps.length ? [`Kapazität am Regler unter Gleichspannung: ${caps.slice(0, 6).join(', ')}, Mindestwert mit dem Datenblatt vergleichen`] : [])]),
    ...opinion.open,
    ...one('Bestellung', order.areas.filter(a => a.state === 'unknown' && a.id !== 'review').map(a => `${a.label}: ${a.text}`)),
    // hingenommen heißt nicht geprüft
    ...unchecked.filter(g => gone(`${g.title}: nicht geprüft`)).map(g => `${g.title}: ${g.detail}`), ...score.reservations.filter(t => /Rechnung ausgefallen/.test(t) && gone(t)), ...one('Strom & Wärme', heat.open),
    ...(!stress ? gone('Belastungsprobe ausgefallen') ? ['Belastungsprobe: Rechnung ausgefallen'] : [] : !stress.probes.length ? [stressSummary(stress)] : stress.open ? [`Belastungsprobe: ${stress.open} von ${stress.probes.length} Proben, weil Angaben fehlen (stress_test nennt sie)`] : []),
    'Funktion der fertigen Platine (Firmware, Funkreichweite, EMV-Messung)'
  ]
  const late = order.areas.filter(a => a.state === 'unknown' && LATE.has(a.id)), pending = late.map(a => a.label)
  const asks = sound.coverage.unjudged ?? [], head = verdict === 'bestellfertig' ? 'Bestellfertig, soweit prüfbar' : verdict === 'fast fertig' ? 'Fast fertig' : verdict === 'nicht beurteilt' ? `Fertigung geprüft, Schaltung noch nicht beurteilt: Es fehlen ${asks.length ? asks.join(' und ') : 'Angaben zu den Leistungsteilen'}` : 'Nicht fertig'
  const why = blockers.length ? blockers[0].title === MAIN_GATE ? `auf der Platine fehlt: ${blockers[0].detail}` : `${failedTitle(blockers[0].title)}: ${blockers[0].detail}` : todo[0], more = blockers.length ? blockers.length - 1 + todo.length : todo.length - 1
  return {
    verdict, text: `${head}${why ? ` – ${why}${more > 0 ? ` (und ${more} ${more === 1 ? 'weiterer Punkt' : 'weitere Punkte'})` : ''}` : ''}.`.replace(/\.\.$/, '.') + (verdict === 'bestellfertig' && pending.length ? ` Vor dem Bestellen noch offen: ${pending.join(', ')}.` : '') + (sound.coverage.doubt ? ` Grenzwerte der Bauteile nur zu ${Math.round(sound.coverage.share * 100)} % geprüft.` : '') + (taken.length ? ` ${TAKEN}.` : ''),
    task, blockers, layout: { ...q, ok: layoutOk }, order: { level: order.level, stops }, todo, points, decide, confirm, taken, notChecked: [...new Set(notChecked)], judged: o.judged ?? [], coverage: sound.coverage, pending, stress, score, ai
  }
}
