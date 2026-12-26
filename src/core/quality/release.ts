// Das eine Urteil über eine Platine. Alle Stellen, die „bestellfertig" sagen (score_design, run_checks, release_check, export_fab,
// Bestellansicht, Entwurfsdialog), fragen hier – sonst widersprechen sie sich. Vier getrennte Aussagen, die nicht verrechnet werden:
//   Auftrag    ist alles gebaut, was gewünscht war?
//   Sperren    ist etwas offen oder falsch?
//   Layout     wie gut ist angeordnet und verlegt (quality.ts)?
//   Bestellung kann der Fertiger die Teile bestücken?
import type { Board } from '../model'
import { MAIN_GATE, scoreDesign, withRefs, type DesignScore, type ScoreGate } from '../design/score'
import type { ViaFlowInput } from '../current/ampacity'
import type { OrderLevel, OrderResult } from '../export/order'
import { designReview } from '../review/review'
import { layoutQuality, type LayoutQuality } from './quality'
import { stressSummary, stressTest, type Probe, type StressResult } from './stress'
import { LAYOUT_POOR, LAYOUT_READY, PART_READY } from './limits'

export type Verdict = 'bestellfertig' | 'fast fertig' | 'nicht fertig'
export interface ReleaseTask { state: 'erfüllt' | 'offen' | 'unbekannt'; open: string[]; text: string }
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
  /** davon Gefahren und bewusste Abweichungen, die eine Freigabe mit Begründung brauchen */
  risks: string[]
  /** kann nur ein Mensch bestätigen */
  confirm: string[]
  /** hier nicht geprüft – kein „in Ordnung" */
  notChecked: string[]
  /** Belastungsprobe; fehlt nur, wenn sie ausgefallen ist */
  stress?: StressResult
  /** Prüfpunkte, Sperren und Kennwerte dahinter */
  score: DesignScore
}
export interface ReleaseInput {
  qty?: number; switchLoss?: number; flows?: ViaFlowInput
  /** Bestellampel der App (mit Bestand und Dateiprüfung); sonst ohne Netz gerechnet */
  order?: OrderResult
  /** schon gerechnete Layoutnote */
  layout?: LayoutQuality
  /** Auftragserfüllung; fehlt sie, gehört zur Platine kein Auftrag, gegen den sich prüfen ließe */
  task?: { complete: boolean; open: string[]; text: string }
  /** Gefahren und bewusste Abweichungen, die noch niemand mit Begründung hingenommen hat */
  risks?: string[]
  /** hingenommene Punkte (Anfang des Textes) */
  settled?: string[]
  /** Annahmen, die der Nutzer noch nicht bestätigt hat */
  assumptions?: string[]
}
/** Zeilen der Bestellampel, die schon als Sperre dastehen */
const IN_GATES = new Set(['connections', 'rules', 'outline', 'data', 'review', 'current'])

/** Der Befund der Entwurfsprüfung hinter der Probe ist für dieses Bauteil schon freigegeben */
export const probeWaived = (board: Board, p: Pick<Probe, 'rule' | 'refs'>): boolean => !!p.rule && !!board.waivers?.some(w => w.kind === p.rule && (!w.objs?.length || w.objs.some(o => p.refs.includes(o))))
/** So heißt eine Probe in den offenen Punkten; darunter wird sie auch hingenommen */
export const stressLabel = (title: string): string => `Belastungsprobe, ${title}`

export function releaseState(board: Board, o: ReleaseInput = {}): ReleaseState {
  const score = scoreDesign(board, { qty: o.qty, switchLoss: o.switchLoss, flows: o.flows, order: o.order }), q = o.layout ?? layoutQuality(board, { emc: score.emc ?? null }), order = score.order
  const task: ReleaseTask = !o.task ? { state: 'unbekannt', open: [], text: 'Kein Auftrag hinterlegt – ob alles Gewünschte auf der Platine ist, ist nicht geprüft.' } : { state: o.task.complete ? 'erfüllt' : 'offen', open: o.task.open, text: o.task.text }
  // fehlt eine Hauptfunktion, steht das vor allem anderen: Kein Layout macht die Platine dann brauchbar
  const blockers = score.gates.filter(g => !g.ok).sort((a, b) => +(b.title === MAIN_GATE) - +(a.title === MAIN_GATE)), unchecked = score.gates.filter(g => g.ok && g.checked === false)
  // Schaltungsfehler der Entwurfsprüfung sperren auch dann, wenn die Ampel sie schon nennt – einmal aufgeführt
  const wrong = designReview(board).filter(f => f.severity === 'error' && f.rule !== 'pinout')
  if (wrong.length && !blockers.some(g => g.title === 'Bestellampel ohne Sperre')) blockers.push({ ok: false, title: 'Schaltung ohne Fehler', detail: wrong.slice(0, 3).map(f => withRefs(f.title, f.refs).slice(0, -1)).join(', ') })
  // Belastungsprobe: Was im normalen Betrieb nicht hält, ist vor dem Bestellen zu lösen; Fehlerfälle entscheidet der Nutzer. Eine nicht bestandene Probe hält „bestellfertig" auf, bis sie gelöst oder mit Begründung hingenommen ist
  let stress: StressResult | undefined; try { stress = stressTest(board) } catch { stress = undefined }
  const broken = (stress?.probes ?? []).filter(p => p.state === 'hält nicht' && !o.settled?.includes(stressLabel(p.title)) && !probeWaived(board, p)
    // Schaltungsfehler sperren schon; dieselbe Stelle nicht zweimal nennen
    && !(p.rule && wrong.some(f => f.rule === p.rule && f.refs?.some(r => p.refs.includes(r)))))
  const low = q.parts.filter(p => p.score !== null && p.score < PART_READY), layoutOk = q.score !== null && q.score >= LAYOUT_READY && !low.length
  const stops = order.items.filter(i => i.level === 'stop' && !IN_GATES.has(i.area ?? '')).map(i => i.title)
  const todo = [
    ...(task.state === 'offen' ? [`Auftrag nicht ganz umgesetzt: ${task.open.join(', ')}`] : []),
    ...(o.assumptions ?? []).map(a => `Annahme bestätigen lassen: ${a}`),
    ...(q.score === null ? ['Layout nicht bewertbar – zu wenig verlegt oder zu messen'] : q.score < LAYOUT_READY ? [`Layoutnote ${q.score}, nötig ${LAYOUT_READY}`] : []),
    ...low.map(p => `${p.label} zu schlecht (${p.score} von 100, mindestens ${PART_READY}): ${p.detail}`),
    ...score.reservations,
    ...(o.risks ?? []),
    ...broken.map(p => `${stressLabel(p.title)}${p.fault ? ' (Fehlerfall, hinnehmen oder absichern)' : ''}: ${p.how.replace(/\.$/, '')}`),
    ...(stress?.probes ?? []).filter(p => p.tight).map(p => `Belastungsprobe, ${p.title} knapp an der Grenze, am Muster messen: ${p.how.replace(/\.$/, '')}`),
    ...stops.map(t => `Bestellung: ${t}`),
    ...unchecked.map(g => `${g.title}: ${g.detail}`)
  ]
  const verdict: Verdict = blockers.length || q.score === null || q.score < LAYOUT_POOR ? 'nicht fertig' : todo.length ? 'fast fertig' : 'bestellfertig'
  // Lage und Drehung kennt nur die Vorschau des Fertigers, Belegungen nur das Datenblatt
  const rot = order.items.find(i => i.id === 'rotation-check'), models = board.footprints.filter(f => /^(U|Q|J)\d/i.test(f.ref) && !f.dnp).length
  const confirm = [
    ...(models ? ['Anschlussbelegung der Bausteine, Transistoren und Stecker mit dem Datenblatt vergleichen'] : []),
    ...(rot ? [`Drehung in der Bestückungsvorschau ansehen: ${(rot.refs ?? []).slice(0, 12).join(', ')}${(rot.refs?.length ?? 0) > 12 ? ' …' : ''}`] : []),
    // steht bei Platinen aus einem Wunsch schon als offener Punkt da (hazards.ts), bis der Nutzer es hinnimmt
    ...(!o.risks?.some(r => /^Not-Aus/.test(r)) && board.nets.some(n => /^\/?ESTOP_OK$/.test(n)) ? ['Not-Aus: keine zertifizierte Sicherheitsfunktion; bei Verletzungsgefahr gehört ein Sicherheitsrelais in die Versorgung der Antriebe', 'Not-Aus: Nach dem Entriegeln läuft der Antrieb sofort weiter, wenn die Firmware ihn nicht abgemeldet hat – Neustart nur auf neuen Startbefehl'] : []),
    ...(board.footprints.some(f => /Pololu_Breakout/.test(f.lib + (f.props.FootprintId ?? ''))) ? ['Treibermodul: Beschriftung EN, GND und VMOT der Platine mit dem Aufdruck des Moduls vergleichen, erst dann stecken; Motorstrom am Modul einstellen'] : []),
    'Größe, Befestigung und Steckerlage mit dem Gehäuse vergleichen',
    ...(board.waivers?.length ? [`${board.waivers.length} freigegebene Warnungen noch einmal ansehen`] : [])
  ]
  const notChecked = [
    ...(task.state === 'unbekannt' ? ['Auftrag'] : []), ...q.notJudged,
    ...score.coverage.open.map(x => `${x}: nicht oder nur teilweise geprüft`),
    ...order.areas.filter(a => a.state === 'unknown').map(a => `${a.label}: ${a.text}`),
    ...(!stress ? ['Belastungsprobe: Rechnung ausgefallen'] : !stress.probes.length ? [stressSummary(stress)] : stress.open ? [`Belastungsprobe: ${stress.open} von ${stress.probes.length} Proben, weil Angaben fehlen (stress_test nennt sie)`] : []),
    'Funktion der fertigen Platine (Firmware, Funkreichweite, EMV-Messung)'
  ]
  const head = verdict === 'bestellfertig' ? 'Bestellfertig, soweit prüfbar' : verdict === 'fast fertig' ? 'Fast fertig' : 'Nicht fertig'
  const why = blockers.length ? blockers[0].title === MAIN_GATE ? `auf der Platine fehlt: ${blockers[0].detail}` : `${blockers[0].title}: ${blockers[0].detail}` : todo[0], more = blockers.length ? blockers.length - 1 + todo.length : todo.length - 1
  return {
    verdict, text: `${head}${why ? ` – ${why}${more > 0 ? ` (und ${more} ${more === 1 ? 'weiterer Punkt' : 'weitere Punkte'})` : ''}` : ''}.`.replace(/\.\.$/, '.'),
    task, blockers, layout: { ...q, ok: layoutOk }, order: { level: order.level, stops }, todo, risks: o.risks ?? [], confirm, notChecked: [...new Set(notChecked)], stress, score
  }
}
