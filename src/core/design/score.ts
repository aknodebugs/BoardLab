// Prüfpunkte eines Entwurfs: harte Sperren, Prüfpunkte 0–100 und konkrete Hinweise. Die Punkte sagen, wie viel geprüft und sauber
// ist – nicht, wie gut das Layout ist (quality/quality.ts), und nicht, ob bestellt werden kann (quality/release.ts, das einzige Urteil).
// Nur vorhandene Prüfungen zusammengeführt – keine eigene Geometrie. Punkte gleiten, damit die
// Verbesserungsrunden (Phase 7) auch kleine Fortschritte sehen und den besseren Stand behalten.
// Punkte gibt es nur für Geprüftes: Was nicht zu prüfen war oder abbrach, zählt 0 und steht in `coverage` – nie als
// geschenkte Punkte. Eine verletzte Sperre halbiert die Gesamtzahl, damit die Zahl allein nie gut aussieht.
import { netShown } from '../netNames'
import { isSoft, wishDeviations } from './built'
/** Titel der Sperre für fehlende Hauptfunktionen; das Urteil (release.ts) macht daraus einen Satz */
export const MAIN_GATE = 'Alle Hauptfunktionen gebaut'
import { isPin, type Board } from '../model'
import { runDrc, DRC_LABEL, type DrcKind, type Violation } from '../drc'
import { checkLayout } from '../edit/copper'
import { footprintBox } from '../edit/edit'
import { designReview } from '../review/review'
import { buildNetlist } from '../schematic/schematic'
import { fabBlockers } from '../export/gerber'
import { orderCheck, assemblyKind, type OrderLevel, type OrderItem, type OrderResult } from '../export/order'
import { lcscOf } from '../export/jlc'
import { priceEstimate, type BoardPrice } from '../export/price'
import { analyzeEmc, type EmcResult, type DecapInfo } from '../emc/analyze'
import { DECAP_MAX_MM } from '../emc/decoupling'
import { deadPours, planeCuts } from '../emc/planes'
import { isolatedNets } from './isolation'
import { railVoltage } from '../parts/resolve'
import { isPlane } from '../stackup'
import { viaPlatingOf } from '../rules'
import { neededWidth, trackLoads, viaCurrent, type ViaFlowInput } from '../current/ampacity'
import { inLine, mergeFlows, spreadPaths } from './spreadPaths'
import { findPowerStage, pathText, powerPaths, stageCooling } from './powerStage'
import { DT_MAX, pfetRth } from './loads'
import { netStats } from '../checks'
import { GND_RE } from '../netNames'

export interface ScorePart {
  key: string; label: string; points: number; max: number; detail: string
  /** Punkte von max, hinter denen keine Prüfung steht (nichts zu prüfen, keine Angabe, abgebrochen) – sie sind nicht vergeben */
  open: number
  /** Die Rechnung hätte laufen müssen, lief aber nicht (abgebrochen oder ausgelassen) – so nie „bestellfertig" (release.ts) */
  failed?: true
}
export interface ScoreGate { ok: boolean; title: string; detail: string; /** false: nicht geprüft – auch ok = true heißt dann nicht „in Ordnung" */ checked?: false }
/** Prüfabdeckung: zu wie vielen der 100 Punkte es eine Prüfung gab, und was fehlt */
export interface ScoreCoverage { checked: number; open: string[]; text: string }
export interface DesignScore {
  /** 0–100; mit verletzter Sperre die halbe Punktsumme, also höchstens 50 */
  score: number
  /** Summe der Teilpunkte vor den Sperren */
  sum: number
  gates: ScoreGate[]; parts: ScorePart[]; hints: string[]; facts: Record<string, number>; coverage: ScoreCoverage
  /** keine Sperre, aber Grund, nicht zu bestellen: zu schmale Stromwege, ausgefallene Rechnung, überlappende Teile */
  reservations: string[]
  /** zu den Vorbehalten mit Messwert: Schlüssel und Ausmaß je Netz, damit eine Freigabe nur diesen Stand deckt */
  reserve: Record<string, { key: string; marks: Record<string, number> }>
  /** gleich mitgerechnet, damit release.ts es nicht noch einmal tut; emc fehlt, wenn die Rechnung ausfiel oder ausgelassen wurde */
  order: OrderResult; emc?: EmcResult
}
/** Anteil der Punktsumme, der mit einer verletzten Sperre bleibt. Halbiert statt gedeckelt: Verbesserungen bleiben sichtbar. */
export const BLOCKED_FACTOR = 0.5

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const r1 = (v: number) => Math.round(v * 10) / 10
const de = (v: number, d = 1) => v.toLocaleString('de-DE', { maximumFractionDigits: d })
const clean = (n: string) => n.replace(/^\//, '')
const list = (a: string[], n = 5) => a.slice(0, n).join(', ') + (a.length > n ? ` … (${a.length})` : '')
const refSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
/** EMV-Raster ist auf ~900k Zellen begrenzt, aber viele Bahnen kosten trotzdem; darüber nur Schätzung ohne Raster */
export const EMC_MAX_TRACKS = 20000
/** Feste Bezugsstückzahl für den Preisanteil der Punkte – sonst würde eine größere Bestellung den Entwurf schlechter machen */
export const PRICE_REF_QTY = 5
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** DRC-Verstöße nach Art gruppiert, häufigste zuerst (ein Durchlauf, keine Array-Kopien je Element) */
export function byKind(vs: Violation[]): [DrcKind, Violation[]][] {
  const m = new Map<DrcKind, Violation[]>()
  for (const v of vs) { const a = m.get(v.kind); if (a) a.push(v); else m.set(v.kind, [v]) }
  return [...m].sort((a, b) => b[1].length - a[1].length)
}

/** Steht der Bezeichner als eigenes Wort im Text? „R1" steckt nicht in „R10". */
export const mentionsRef = (text: string, ref: string) => new RegExp(`(^|[^A-Za-z0-9_])${esc(ref)}(?![A-Za-z0-9_])`).test(text)
/** Bezeichner nur anhängen, wenn der Titel sie nicht schon nennt */
export const withRefs = (title: string, refs?: string[]) => { const r = (refs ?? []).filter(x => !mentionsRef(title, x)); return title + (r.length ? ` (${list(r)})` : '') + '.' }

/**
 * Netze, deren Vias nicht als Aufwand zählen: Masse (Name oder 0 V), Netze mit Fläche auf einer Innenlage
 * (Versorgungs-/Masseebene) und Stitching-Vias. Solche Vias sind gewollt – Rückstrompfad und Anbindung der Ebene.
 */
export function viaExemptNets(board: Board): Set<number> {
  const out = new Set<number>()
  board.nets.forEach((n, i) => { const c = clean(n ?? ''); if (i && (GND_RE.test(c) || railVoltage(c) === 0)) out.add(i) })
  const planeLayers = new Set(board.copperLayers.filter(l => isPlane(board, l)))
  for (const z of board.zones) if (z.net > 0 && !z.tear && planeLayers.has(z.layer)) out.add(z.net)
  for (const p of board.pours ?? []) if (p.net > 0 && planeLayers.has(p.layer)) out.add(p.net)
  return out
}

/** Warum der Kleinformat-Preis nicht gilt – aus Format, Lagenzahl und Kupferstärke abgeleitet, nicht pauschal */
export function priceCause(board: Board, p: BoardPrice): string {
  if (p.promo) return ''
  const causes: string[] = []
  const size = `${de(p.w)} × ${de(p.h)} mm`, longest = Math.max(p.w, p.h)
  if (p.layers === 2 && longest > 100.001) causes.push(`Format ${size} über 100 × 100 mm – auf höchstens 100 × 100 mm verkleinern`)
  if (p.layers === 4) causes.push(longest > 50.001 ? `4 Lagen: Kleinformat-Preis nur bis 50 × 50 mm, die Platine misst ${size}` + (longest > 100.001 ? ' (über 100 mm zusätzlich Flächenpreis)' : '') : '4 Lagen')
  if (p.layers >= 6) causes.push(`${board.copperLayers.length} Lagen – prüfen, ob 4 Lagen reichen`)
  const oz = Math.max(0, ...board.copperLayers.map(l => board.copperThickness[l] ?? 0.035))
  if (oz >= 0.06) causes.push('2 oz Kupfer kostet Aufschlag – nur wählen, wenn der Strom es verlangt')
  return causes.length ? causes.join('; ') : p.note
}

/**
 * Bestellampel ohne die Punkte, die schon eigene Sperren oder Teilwertungen haben (sonst doppelt gezählt). Erkannt an
 * Bereich und Kennung, nicht am Text: In diesen Bereichen sind Zeilen ohne Kennung Regelprüfung und Fertigungsdaten.
 */
export function ampelItems(items: OrderItem[]): OrderItem[] {
  const own = new Set(['drc-warn', 'no-lcsc', 'review-pinout', 'unchecked'])
  return items.filter(i => i.id ? !own.has(i.id) && i.area !== 'current' : !['outline', 'data', 'connections', 'rules', 'current'].includes(i.area ?? ''))
}

/** Hinweis zu einem Kondensator, den die EMV-Prüfung beanstandet; Grenze wie dort */
export const decapHint = (d: DecapInfo) => d.bulkOnly ? `100 nF Keramik direkt an ${d.ref} (${d.rail}) setzen – dort sitzt nur ${d.cap}.`
  : `${d.cap} näher an ${d.ref} setzen (${de(d.distance)} mm ${d.routed === false ? 'Luftlinie' : 'im Kupfer'}, höchstens ${DECAP_MAX_MM} mm).`

/** EMV-Anteil (10 Punkte). Nicht berechnet, abgebrochen oder ohne Signalbahnen = 0 Punkte, mit eigenem Text je Fall. */
export function scoreEmc(board: Board, open: number, o: { maxTracks?: number; analyze?: (b: Board) => EmcResult } = {}) {
  const maxTracks = o.maxTracks ?? EMC_MAX_TRACKS, analyze = o.analyze ?? analyzeEmc
  const hints: { w: number; text: string }[] = []
  const hint = (w: number, text: string) => hints.push({ w, text })
  let emc: EmcResult | undefined, status: 'ok' | 'skipped' | 'failed' | 'none' = 'ok', points = 0, detail = ''
  if (board.tracks.length > maxTracks) {
    status = 'skipped'; detail = `nicht geprüft: ${board.tracks.length} Bahnen (Grenze ${maxTracks}) – keine Punkte`
    hint(10, `EMV nicht berechnet (über ${maxTracks} Bahnen) – die Platine im Schritt EMV prüfen.`)
  }
  else try { emc = analyze(board) } catch (e) {
    status = 'failed'
    detail = `nicht geprüft: Berechnung fehlgeschlagen (${e instanceof Error ? e.message : String(e)}) – keine Punkte`
    hint(10, 'EMV-Berechnung fehlgeschlagen – dafür gibt es keine Punkte; Platine im Schritt EMV prüfen.')
  }
  if (emc) {
    if (emc.totalLength <= 0) {
      // ohne Signalbahnen (noch nicht verlegt oder alles über Flächen) gibt es weder Bezug noch Schleifen zu messen
      status = 'none'; detail = open ? 'nicht geprüft: noch keine Bahnen' : 'nicht geprüft: keine Signalbahnen'
    } else {
      const refFrac = clamp01(1 - emc.unrefLength / emc.totalLength)
      const loopFrac = emc.loopArea > 0 ? clamp01(emc.loopIdeal / emc.loopArea) : 1
      // Unterbrechungen der Bezugsfläche: je Stelle 2 %, höchstens die Hälfte des Flächenanteils
      const gapPen = Math.min(0.5, emc.gaps * 0.02)
      points = 6 * refFrac * (1 - gapPen) + 4 * Math.sqrt(loopFrac)
      detail = `${Math.round(100 * (1 - refFrac))} % der Bahnlänge ohne Bezugsfläche, ${emc.gaps} Unterbrechungen, Schleifen ${de(emc.loopArea, 0)} mm² (ideal ${de(emc.loopIdeal, 0)})`
      const worst = [...emc.nets].filter(n => n.unref > 1).sort((a, b) => b.unref - a.unref).slice(0, 4)
      if (worst.length) hint(6 * (1 - refFrac) + 2, `Bezugsfläche fehlt unter ${worst.map(n => `${netShown(board, n.net)} (${de(n.unref, 0)} mm)`).join(', ')} – GND-Fläche auf der Nachbarlage durchgehend lassen oder Bahnen über die Fläche führen.`)
      const loops = [...emc.nets].filter(n => n.loopArea > n.loopIdeal * 3 && n.loopArea > 20).sort((a, b) => (b.loopArea - b.loopIdeal) - (a.loopArea - a.loopIdeal)).slice(0, 3)
      if (loops.length) hint(4 * (1 - Math.sqrt(loopFrac)), `Große Stromschleifen: ${loops.map(n => `${netShown(board, n.net)} ${de(n.loopArea, 0)} mm²`).join(', ')} – Rückweg direkt unter der Bahn, Lagenwechsel mit GND-Via daneben.`)
    }
    for (const d of emc.decaps.filter(d => d.cap && d.level === 'warn').slice(0, 3)) hint(1, decapHint(d))
  }
  return { emc, status, points, detail, hints }
}

export function scoreDesign(board: Board, o: { qty?: number; /** Verlust je High-Side-Schalter (W) aus dem Plan – dann wird die Erwärmung mit der wirklichen Kühlfläche geprüft */ switchLoss?: number; /** gerechnete Ströme je Via aus „Strom & Wärme" – sonst gilt der ganze Netzstrom je Via-Verbund */ flows?: ViaFlowInput; /** schon gerechnete Bestellampel (App: mit Bestand und Dateiprüfung) */ order?: OrderResult } = {}): DesignScore {
  const qty = o.qty ?? 5
  const gates: DesignScore['gates'] = []
  const parts: ScorePart[] = []
  /** Hinweise mit Gewicht = erreichbare Punkte; Sperren zählen wie 100, damit sie oben stehen */
  const hints: { w: number; text: string }[] = []
  const hint = (w: number, text: string) => hints.push({ w, text })
  const netName = (n: number) => netShown(board, n)

  // ---------- Grunddaten ----------
  const stats = netStats(board)
  // Verbindungen je Netz = Anschlüsse − 1; Basis für den Verlegungsgrad (Flächen zählen mit, ratsnest kennt sie)
  const connections = stats.reduce((s, n) => s + Math.max(0, n.pads - 1), 0)
  const layout = checkLayout(board)
  const open = layout.airwires.length
  const shorts = layout.clashes.filter(c => c.short)
  const drc = runDrc(board)
  const review = designReview(board)
  const blockers = fabBlockers(board)
  const nlIssues = board.schematic ? buildNetlist(board.schematic).issues : []
  const trackLen = stats.reduce((s, n) => s + n.length, 0)
  const vias = board.vias.length
  const copper = board.tracks.length + vias + board.zones.length, pins = board.footprints.some(f => f.pads.some(isPin))

  // ---------- Harte Sperren ----------
  const openNets = [...new Set(layout.airwires.map(a => a.net))].map(netName).sort()
  // ohne Netze lässt sich weder eine offene Verbindung noch ein Kurzschluss feststellen – das ist kein „verlegt"
  if (!connections && !open) {
    gates.push({ ok: false, checked: false, title: 'Alle Verbindungen verlegt', detail: 'nicht prüfbar: Kein Netz verbindet zwei Anschlüsse' })
    hint(100, 'Die Platine enthält keine Verbindungen – ob etwas fehlt oder kurzgeschlossen ist, lässt sich nicht prüfen.')
  } else gates.push({ ok: open === 0, title: 'Alle Verbindungen verlegt', detail: open ? `${open} offene Verbindung${open === 1 ? '' : 'en'} in ${list(openNets)}` : `${connections} Verbindungen geschlossen` })
  if (open) hint(100, `Offene Verbindungen verlegen (${open}): ${list(openNets)} – Autorouter erneut laufen lassen, Platine vergrößern oder 4 Lagen.`)

  const drcShorts = drc.violations.filter(v => v.kind === 'short' && v.severity === 'error')
  const nShort = Math.max(shorts.length, drcShorts.length)
  gates.push({ ok: nShort === 0, ...(!connections && !nShort ? { checked: false as const } : {}), title: 'Keine Kurzschlüsse', detail: !connections && !nShort ? 'nicht prüfbar ohne Netze' : nShort ? (shorts[0]?.what ?? drcShorts[0].text) + (nShort > 1 ? ` (+${nShort - 1})` : '') : 'keine Kupferberührung fremder Netze' })
  if (nShort) hint(100, `Kurzschluss beheben: ${shorts.length ? list(shorts.map(s => `${s.what} (${s.layer})`), 3) : list(drcShorts.map(v => v.text), 3)}.`)

  // offen und Kurzschluss haben eigene Sperren – hier nur die übrigen Fehlerarten, sonst doppelt gezählt
  const drcErr = drc.violations.filter(v => v.severity === 'error' && v.kind !== 'open' && v.kind !== 'short')
  const drcWarn = drc.violations.filter(v => v.severity === 'warn')
  const errKinds = byKind(drcErr)
  gates.push({ ok: drcErr.length === 0, title: 'Regelprüfung ohne Fehler', detail: drcErr.length ? errKinds.map(([k, v]) => `${v.length} × ${DRC_LABEL[k]}`).join(', ') : `keine Fehler (${drc.fab.name})` })
  for (const [k, v] of errKinds.slice(0, 3)) {
    const refs = [...new Set(v.flatMap(x => x.refs ?? []))].sort(refSort)
    hint(100, `${DRC_LABEL[k]} (${v.length}): ${v[0].text}${refs.length ? ' – betrifft ' + list(refs) : ''}.`)
  }

  // Ist gebaut, was gewünscht war? An der Platine gezählt, nicht am Plan (nur bei Platinen aus einem Wunsch)
  const wrong = wishDeviations(board)?.filter(w => !isSoft(w))
  if (wrong) {
    const lack = wrong.filter(w => w.key === 'missing'), other = wrong.filter(w => w.key !== 'missing')
    if (lack.length) gates.push({ ok: false, title: MAIN_GATE, detail: list(lack.map(w => w.text.replace(/^Es fehlt: /, '')), 6) })
    gates.push({ ok: !other.length, title: 'Platine entspricht dem Wunsch', detail: other.length ? list(other.map(w => w.text), 4) : 'Anzahl, Schnittstellen und Ströme am Ergebnis nachgezählt' })
    for (const w of wrong) hint(100, `Anders gebaut als gewünscht – ${w.text}. Mit plan_design neu planen oder von Hand ergänzen.`)
  }

  const pinBad = review.filter(f => f.rule === 'pinout' && f.severity === 'error')
  gates.push({ ok: pinBad.length === 0, title: 'Anschlussbelegung passt', detail: pinBad.length ? list(pinBad.map(f => f.title), 3) : 'keine Abweichung zur Datenbank' })
  for (const f of pinBad.slice(0, 3)) hint(100, `${f.title} – ${(f.refs ?? []).join(', ')}: Symbol mit passender Pin-Reihenfolge wählen.`)

  const nlErr = nlIssues.filter(i => i.level === 'error')
  gates.push({ ok: nlErr.length === 0, ...(board.schematic ? {} : { checked: false as const }), title: 'Netzliste fehlerfrei', detail: !board.schematic ? 'kein Schaltplan – nicht geprüft' : nlErr.length ? list(nlErr.map(i => i.text), 3) : `${nlIssues.length} Hinweis${nlIssues.length === 1 ? '' : 'e'}, keine Fehler` })
  for (const i of nlErr.slice(0, 3)) hint(100, `Schaltplan: ${i.text}.`)

  gates.push({ ok: blockers.length === 0, title: 'Fertigungsdaten erzeugbar', detail: blockers.length ? blockers[0] : 'Gerber und Bohrdaten möglich' })
  for (const b of blockers) hint(100, 'Fertigung gesperrt: ' + b)

  // Leistungsteil (nur Platinen mit Leistungsflächen): Jeder Strompfad muss die nötige Kupferbreite haben – die
  // Regelprüfung misst Flächen nicht, und zu wenig Kupfer bei 10 A und mehr wird heiß
  // Steht der Leistungsteil nicht als Reihe an einer Kante (Rahmen mit Armen), wird die Stromverteilung gerechnet; daraus kommt auch
  // der Strom je Via – ohne sie müsste jedes Via den ganzen Akkustrom tragen
  const found = findPowerStage(board), stage = board.pours?.some(p => p.firm) ? found : null, spread = found && !inLine(board, found) && !open ? spreadPaths(board, found) : null
  const paths = !stage ? [] : spread ? spread.paths : inLine(board, stage) ? powerPaths(board, stage) : []
  const flows = mergeFlows(spread?.flows, o.flows)
  if (stage) {
    const bad = paths.filter(p => !p.ok)
    // freie Anordnung: gerechnet werden kann nur eine fertig verlegte Platine
    const blind = !inLine(board, stage) && (!spread || spread.failed.length > 0)
    gates.push({ ok: bad.length === 0, ...(blind && !bad.length ? { checked: false as const } : {}), title: 'Leistungsflächen tragen den Strom', detail: blind && !bad.length ? `nicht geprüft: ${spread ? `Stromverteilung nicht lösbar für ${spread.failed.join(', ')}` : 'erst alle Verbindungen verlegen, dann lässt sich die Stromverteilung rechnen'}` : bad.length ? list(bad.map(pathText), 3) : `${paths.length} Strompfade breit genug (IPC-2221, 10 K, ${Math.round((board.copperThickness['F.Cu'] ?? 0.035) * 1000)} µm Kupfer)` })
    for (const p of bad.slice(0, 3)) hint(100, `Strompfad zu schmal: ${pathText(p)} – Fläche verbreitern, 70 µm Kupfer wählen (set_stackup outer_um: 70) oder den Strom verringern.`)
    // Erwärmung der Plus-Schalter mit der Kühlfläche, die das Layout wirklich angelegt hat (Verlust aus dem Plan)
    if (stage.side === 'high' && o.switchLoss) {
      const cool = stageCooling(board, stage).map(c => ({ ...c, dT: o.switchLoss! * pfetRth(c.cm2) })), hot = cool.filter(c => c.dT > DT_MAX + 0.5)
      const worst = [...cool].sort((a, b) => b.dT - a.dT)[0]
      gates.push({ ok: hot.length === 0, title: 'Schalter bleiben kühl genug', detail: worst ? `${worst.ref}: ${de(worst.cm2)} cm² Kühlfläche, ${de(o.switchLoss, 2)} W → rund ${de(worst.dT, 0)} K (zugelassen ${DT_MAX} K; Wärmewiderstand für kleine Flächen angenommen)` : 'keine Schalter' })
      if (hot.length) hint(100, `Schalter zu warm: ${list(hot.map(c => `${c.ref} rund ${de(c.dT, 0)} K bei ${de(c.cm2)} cm²`), 3)} – Ausgangsfläche vergrößern (mehr Abstand, größere Platine), Strom verringern oder Kühlkörper vorsehen.`)
    }
  }

  // ---------- Punkte ----------
  // 1 Vollständig verlegt (30): Anteil geschlossener Verbindungen
  const routedFrac = connections ? clamp01(1 - open / connections) : 0
  parts.push({ key: 'routed', label: 'Vollständig verlegt', max: 30, points: 30 * routedFrac, open: connections ? 0 : 30, detail: connections ? `${connections - Math.min(open, connections)} von ${connections} Verbindungen` : 'nicht geprüft: keine Verbindungen vorhanden' })

  // 2 DRC sauber (20): jeder Fehler kostet 20 %, jeder Hinweis 3 % – multiplikativ, damit viele Fehler nicht ins Negative laufen
  // Unverlegtes Kupfer besteht die Regelprüfung trivial – die Punkte wachsen darum mit dem Verlegungsgrad. Ohne Netze sind
  // Abstände zwischen Netzen und Kurzschlüsse nicht prüfbar, nur Maße: halbe Wertung, der Rest gilt als nicht geprüft.
  const drcOpen = connections ? 0 : copper ? 10 : 20
  const routedW = connections ? routedFrac : 1 - drcOpen / 20
  const drcPts = 20 * routedW * Math.pow(0.8, drcErr.length + nShort) * Math.pow(0.97, drcWarn.length)
  parts.push({ key: 'drc', label: 'Regelprüfung', max: 20, points: drcPts, open: drcOpen, detail: drcOpen === 20 ? 'nicht geprüft: kein Kupfer vorhanden' : `${drcErr.length + nShort} Fehler, ${drcWarn.length} Hinweise (offene Verbindungen nicht mitgezählt)` + (!connections ? ', ohne Netze nur Maße geprüft' : routedFrac < 1 ? `, gewichtet mit ${Math.round(routedW * 100)} % wegen offener Verbindungen` : '') })
  for (const [k, v] of byKind(drcWarn).slice(0, 2)) hint(20 * 0.03 * v.length, `${DRC_LABEL[k]} (${v.length} Hinweis${v.length === 1 ? '' : 'e'}): ${v[0].text}${v[0].refs?.length ? ' – ' + list(v[0].refs) : ''}.`)

  // 3 Entwurfsprüfung (15): Fehler 40 %, Warnungen 10 %; Infos sind Erläuterungen, kein Abzug
  const rvErr = review.filter(f => f.severity === 'error'), rvWarn = review.filter(f => f.severity === 'warn')
  const rvPts = pins ? 15 * Math.pow(0.6, rvErr.length) * Math.pow(0.9, rvWarn.length) : 0
  // Regeln, denen eine Angabe fehlt, stehen als eigene Zeile dabei: kein Abzug, aber auch kein „alles in Ordnung"
  const rvOpen = review.filter(f => f.unknown)
  parts.push({ key: 'review', label: 'Entwurfsprüfung', max: 15, points: rvPts, open: pins ? 0 : 15, detail: !pins ? 'nicht geprüft: keine Bauteile mit Anschlüssen' : `${rvErr.length} Fehler, ${rvWarn.length} Warnungen` + (rvErr.length + rvWarn.length ? ': ' + list([...rvErr, ...rvWarn].map(f => f.rule), 4) : '') + (rvOpen.length ? `; ohne Urteil: ${list(rvOpen.map(f => f.title), 2)}` : '') })
  for (const f of rvWarn) hint(15 * 0.1, withRefs(f.title, f.refs))

  // 4 Bestellampel (5) und LCSC-Abdeckung (5). Ampelzeilen, die schon Sperre oder Teilwertung sind (LCSC, Regelprüfung,
  // Fertigungsdaten, Anschlussbelegung, Strom), bleiben außen vor, sonst zählen sie doppelt.
  // orderCheck rechnet Regelprüfung, Entwurfsprüfung und Strom intern erneut (Signatur bleibt, siehe Bericht).
  const order = o.order ?? orderCheck(board, undefined, qty)
  const RANK: Record<OrderLevel, number> = { ok: 0, info: 0, warn: 1, stop: 2 }
  const ampelList = ampelItems(order.items)
  const ampel = ampelList.reduce((m, i) => Math.max(m, RANK[i.level]), 0)
  const smd = board.footprints.filter(f => f.ref && assemblyKind(f) === 'smd')
  const noLcsc = smd.filter(f => !lcscOf(f.props)).map(f => f.ref).sort(refSort)
  // Ohne SMD-Teile wird nur die blanke Platine bestellt: Dann zählt allein die Ampel. Ohne Anschlüsse und Kupfer gibt es nichts zu bestellen.
  const content = pins || copper > 0, ampelMax = smd.length ? 5 : 10
  const ampelPts = content ? [ampelMax, ampelMax / 2, 0][ampel] : 0, lcscPts = smd.length ? 5 * (1 - noLcsc.length / smd.length) : 0
  // die Ampel kennt mehr Bereiche als hier prüfbar sind (Bestand, Dateien …) – was sie nicht geprüft hat, steht dabei
  const ampelOpen = order.areas.filter(a => a.state === 'unknown' && a.id !== 'connections' && a.id !== 'current').map(a => a.label)
  parts.push({ key: 'order', label: 'Bestellampel und LCSC', max: 10, points: ampelPts + lcscPts, open: content ? 0 : 10, detail: !content ? 'nicht geprüft: nichts zu bestellen' : `Ampel ${['grün', 'gelb', 'rot'][ampel]}, ${smd.length ? `${smd.length - noLcsc.length} von ${smd.length} SMD-Teilen mit LCSC-Nummer` : 'keine SMD-Teile'}` + (ampelOpen.length ? `; noch nicht geprüft: ${list(ampelOpen, 6)}` : '') })
  // Was die Bestellung sperrt (Fehler der Entwurfsprüfung, doppelte Bezeichner, nicht fertigbare Vias), sperrt auch hier
  const stops = ampelList.filter(i => i.level === 'stop')
  if (stops.length) {
    gates.push({ ok: false, title: 'Bestellampel ohne Sperre', detail: list(stops.map(i => withRefs(i.title, i.refs).slice(0, -1)), 3) })
    for (const i of stops.slice(0, 3)) hint(100, withRefs(i.title, i.refs))
  }
  if (noLcsc.length) hint(5 * noLcsc.length / Math.max(1, smd.length), `LCSC-Nummern fehlen bei ${list(noLcsc, 8)} – in der Stückliste zuordnen, sonst Handzuordnung bei JLCPCB.`)
  for (const i of ampelList.filter(i => i.level === 'warn').slice(0, 2)) hint(ampelMax / 2, `${i.title}${i.refs?.length ? ' (' + list(i.refs) + ')' : ''}.`)

  // 5 EMV (10): 6 für Bahnlänge mit Bezugsfläche, 4 für Schleifenfläche gegen den Idealwert (durchgehende Masse)
  const emcRes = scoreEmc(board, open)
  const emc = emcRes.emc
  for (const h of emcRes.hints) hints.push(h)
  parts.push({ key: 'emc', label: 'EMV', max: 10, points: emcRes.points, open: emcRes.status === 'ok' ? 0 : 10, ...(emcRes.status === 'failed' || emcRes.status === 'skipped' ? { failed: true as const } : {}), detail: emcRes.detail })

  // 6 Kompaktheit und Kosten (10): Belegung 4, Vias je Verbindung 3, Platinenpreis 3
  const area = Math.max(0, (board.bbox.maxX - board.bbox.minX) * (board.bbox.maxY - board.bbox.minY))
  const fpArea = board.footprints.reduce((s, f) => { const [x0, y0, x1, y1] = footprintBox(f); return Number.isFinite(x0) ? s + (x1 - x0) * (y1 - y0) : s }, 0)
  const fill = area ? fpArea / area : 0
  // ab 35 % Belegung voll; dichter wird schwer verlegbar und bringt kaum Preisvorteil
  const fillPts = 4 * clamp01(fill / 0.35)
  // Masse-, Ebenen- und Stitching-Vias sind gewollt und zählen nicht als Aufwand
  const exempt = viaExemptNets(board)
  const sigVias = board.vias.filter(v => !v.stitch && !exempt.has(v.net)).length
  const viaRate = connections ? sigVias / connections : 0
  // ohne Bahnen gibt es auch keine Vias – deshalb nach Verlegungsgrad gewichtet
  const viaPts = 3 * routedFrac * clamp01(1 - (viaRate - 0.3) / 1.2)
  // Punkte immer zur Bezugsstückzahl; die gewünschte Stückzahl steht nur in den Fakten
  const price = priceEstimate(board, qty)
  const refPrice = qty === PRICE_REF_QTY ? price.board : priceEstimate(board, PRICE_REF_QTY).board
  // Kleinformat-Aktion = Bestwert; darüber bis 50 $ für die Platinen linear auf 0
  const pricePts = !content || !(area > 0) ? 0 : refPrice.promo ? 3 : 3 * clamp01(1 - (refPrice.usd - 5) / 45)
  parts.push({ key: 'compact', label: 'Kompaktheit und Kosten', max: 10, points: fillPts + viaPts + pricePts, open: (content && area > 0 ? 0 : 7) + (connections ? 0 : 3), detail: `${de(area / 100)} cm², Belegung ${Math.round(fill * 100)} %, ${sigVias} Signal-Vias von ${vias} (${de(viaRate, 2)} je Verbindung), Platinen ${de(refPrice.usd, 2)} $ für ${PRICE_REF_QTY} Stück` + (qty !== PRICE_REF_QTY ? ` (bei ${qty} Stück ${de(price.board.usd, 2)} $, nicht bewertet)` : '') })
  if (fill < 0.35 && area) hint(4 - fillPts, `Platine ${de(board.bbox.maxX - board.bbox.minX)} × ${de(board.bbox.maxY - board.bbox.minY)} mm ist nur zu ${Math.round(fill * 100)} % belegt – enger platzieren und Größe anpassen (autoPlace mit fit).`)
  if (viaPts < 3 * routedFrac - 1e-9) {
    const top = [...stats].filter(s => s.vias && !exempt.has(s.net)).sort((a, b) => b.vias - a.vias).slice(0, 3)
    hint(3 - viaPts, `Viele Signal-Vias (${sigVias}${sigVias !== vias ? `, Masse- und Ebenen-Vias nicht gezählt` : ''}): ${top.map(s => `${netShown(board, s.net)} ${s.vias}`).join(', ')} – Platzierung so drehen, dass diese Netze auf einer Lage bleiben.`)
  }
  if (!refPrice.promo) hint(3 - pricePts, `Platinenpreis ${de(refPrice.usd, 2)} $ für ${PRICE_REF_QTY} Stück: ${priceCause(board, refPrice)}.`)

  // 7 Strombelastbarkeit (5): Anteil der Netze mit Stromangabe, die nirgends zu schmal sind; knapp zählt halb. Bewertet ist
  // ein Netz nur mit Bahnen – oder mit einer Leistungsfläche, deren Strompfade oben gemessen sind. Alles andere (kein Strom
  // angegeben, nicht verlegt, nur Kupferfläche) ist nicht geprüft und bringt keine Punkte.
  const linked = new Set(stats.filter(s => s.pads > 1).map(s => s.net))
  const loads = trackLoads(board, 10, undefined, flows).filter(l => linked.has(l.net))
  const judged = loads.filter(l => l.area ? stage !== null : Number.isFinite(l.minWidth) || !!l.necks?.length || l.weakVias.length > 0)
  const unjudged = loads.filter(l => !judged.includes(l))
  // Vias, deren ganzer Verbund den Netzstrom nicht trägt: ab 1 A eine Sperre (unten), darunter zählt das Netz als zu schwach
  const viaWeak = loads.filter(l => l.weakVias.length), viaSmall = viaWeak.filter(l => l.current < 1)
  // neben einer Leistungsfläche und nicht gerechnet: über 1 A nicht bestellfertig
  const viaOpen = loads.filter(l => l.current >= 1 && !l.viaSolved && l.open?.vias.length)
  const weak = judged.filter(l => l.level === 'weak'), tight = judged.filter(l => l.level === 'tight' && !viaWeak.includes(l))
  const poor = judged.filter(l => l.level === 'weak' || viaWeak.includes(l)).length
  const curPts = loads.length ? 5 * clamp01((judged.length - poor - 0.3 * tight.length) / loads.length) * routedFrac : 0
  parts.push({ key: 'current', label: 'Strombelastbarkeit', max: 5, points: curPts, open: loads.length ? r1(5 * unjudged.length / loads.length) : 5, detail: loads.length ? `${loads.length} Netze mit Stromangabe, ${weak.length} zu schmal, ${tight.length} knapp` + (viaWeak.length ? `, ${viaWeak.length} mit zu schwachen Vias` : '') + (unjudged.length ? `; nicht geprüft (keine Leiterbahn): ${list(unjudged.map(l => netShown(board, l.net)))}` : '') : 'nicht geprüft: keine Stromangaben' })
  if (!loads.length && connections) hint(5, 'Für kein Netz ist ein Strom angegeben – die Strombelastbarkeit ist nicht geprüft. Strom je Netz oder Netzklasse eintragen (set_net_rules).')
  // Zielbreite für die Lage der schmalsten Stelle und den Strom, der dort wirklich fließt (wie widenWeak)
  const inner = (y?: string) => !!y && board.copperLayers.slice(1, -1).includes(y), amps = (l: typeof loads[number]) => Math.max(0, ...l.weak.filter(i => board.tracks[i].layer === l.minLayer && Math.abs(board.tracks[i].w - l.minWidth) < 1e-9).map(i => l.flow?.get(i) ?? l.current)) || l.current
  for (const l of weak.slice(0, 3)) hint(5 / loads.length + 10, `${netShown(board, l.net)} soll ${de(l.current)} A tragen, schmalste Stelle ${de(l.minWidth, 2)} mm${l.at ? ` (x ${de(l.at.x)}, y ${de(l.at.y)})` : ''}${inner(l.minLayer) ? ' auf der Innenlage' : ''} trägt ${de(l.minCap)} A – auf ${de(l.minLayer ? neededWidth(board, l.minLayer, amps(l)) : l.needOuter, 2)} mm verbreitern (widenWeak); solange bleibt die Platine „fast fertig".`)

  // Vias im Strompfad: beanstandet nur, wenn auch der ganze Via-Verbund den Netzstrom nicht trägt – ohne Stromverteilung ist
  // das die Abschätzung (Worst Case). Ab 1 A eine Sperre, darunter Punktabzug, Hinweis und höchstens „fast fertig".
  const viaBad = viaWeak.filter(l => l.current >= 1 && !l.viaSoft)
  if (viaWeak.length) {
    const at = (l: typeof loads[number]) => { const v = board.vias[l.weakVias[0]]; return `${netShown(board, l.net)}: ${l.weakVias.length} Via${l.weakVias.length === 1 ? '' : 's'} (Bohrung ${de(v.drill, 2)} mm bei x ${de(v.at.x)}, y ${de(v.at.y)}) für ${de(l.current)} A, trägt einzeln ${de(viaCurrent(v.drill, 10, viaPlatingOf(board).mm), 2)} A${l.viaSolved ? ` (gerechnet: bis ${de(l.viaMax?.amps ?? 0, 2)} A)` : ', auch zusammen mit Nachbar-Vias zu wenig (Abschätzung, Worst Case)'}` }
    if (viaBad.length) gates.push({ ok: false, title: 'Vias tragen den Strom', detail: list(viaBad.map(at), 3) })
    for (const l of viaWeak.slice(0, 3)) hint(l.current >= 1 ? 100 : 5 / loads.length + 10, `Via zu klein für den Strom – ${at(l)}: größeres Via setzen (Bohrung bis 1,0 mm), mehrere Vias nebeneinander oder das Netz auf einer Lage führen.`)
  }

  // ---------- Ergebnis ----------
  for (const p of parts) p.points = r1(p.points)
  // Summe der gerundeten Teile, damit Anzeige und Gesamtwert exakt übereinstimmen
  const sum = r1(parts.reduce((s, p) => s + p.points, 0))
  const free = gates.every(g => g.ok)
  const score = free ? sum : r1(sum * BLOCKED_FACTOR)
  // Prüfabdeckung: welche Punkte gar nicht zu holen waren, weil es nichts zu prüfen gab oder die Rechnung ausfiel
  const openParts = [...parts.filter(p => p.open > 0).map(p => p.label), ...(board.schematic ? [] : ['Netzliste (kein Schaltplan)'])]
  const checked = Math.round(100 - parts.reduce((s, p) => s + p.open, 0))
  const coverage: ScoreCoverage = { checked, open: openParts, text: openParts.length ? `${checked} von 100 Punkten beruhen auf einer Prüfung; nicht oder nur teilweise geprüft: ${openParts.join(', ')}` : 'Zu allen 100 Punkten gab es eine Prüfung' }
  // Ein Netz mit Bahnstücken, die seinen Strom nicht tragen, ist nicht bestellfertig, aber auch keine Sperre: Gerechnet wird mit
  // dem vollen Netzstrom in jedem Stück, an Abzweigen ist das strenger als nötig. Dasselbe gilt für ausgefallene Rechnungen.
  // Überlappende Teile sind auf echten Platinen oft Absicht (Aufsteckmodul über Kleinteilen) – ansehen oder freigeben.
  const over = drcWarn.filter(v => v.kind === 'overlap')
  const jumper = drcWarn.filter(v => v.kind === 'short')   // gewollte Verbindung zweier Netze? Das entscheidet nur der Mensch
  const reserve: DesignScore['reserve'] = {}, over1 = (a: number, cap: number) => Number.isFinite(cap) && cap > 0 ? a / cap : a
  const held = (key: string, l: typeof loads, m: (x: typeof loads[number]) => number, say = (x: typeof loads[number]) => netShown(board, x.net)) => { if (!l.length) return []; const t = `${key}: ${list(l.map(say))}`; reserve[t] = { key, marks: Object.fromEntries(l.map(x => [netShown(board, x.net), m(x)])) }; return [t] }
  const gap = drcWarn.find(v => v.underFab), below = gap ? [`Abstand unter der Zusage des Fertigers: ${gap.text}`] : []
  if (gap) reserve[below[0]] = { key: 'Abstand unter der Zusage des Fertigers', marks: { Unterschreitung: Math.round(((gap.limit ?? 0) - (gap.value ?? 0)) * 1000) / 1000 } }
  // Rückweg: Eine zerschnittene Masseebene, schnelle Signale über einem Spalt und Flächen ohne Anbindung melden Regelprüfung und Netzliste nicht
  const mark = (key: string, l: { name: string; v: number; say: string }[]) => { if (!l.length) return []; const t = `${key}: ${list(l.map(x => x.say))}`, m: Record<string, number> = {}; for (const x of l) m[x.name] = r1((m[x.name] ?? 0) + x.v); reserve[t] = { key, marks: m }; return [t] }
  const crossed = new Map<number, number>(); const apart = new Set(isolatedNets(board)); for (const s of emc?.slots ?? []) if (s.fast && !apart.has(s.net)) crossed.set(s.net, (crossed.get(s.net) ?? 0) + 1)
  const way = [
    ...mark('Signal in der Masseebene', planeCuts(board).cuts.map(c => ({ name: `${netName(c.net)} ${c.layer}`, v: c.length, say: `${netName(c.net)} auf ${c.layer}, ${de(c.length)} mm` }))),
    ...mark('Schnelles Signal über einem Spalt der Bezugsfläche', [...crossed].map(([n, k]) => ({ name: netName(n), v: k, say: k > 1 ? `${netName(n)} (${k})` : netName(n) }))),
    ...mark('Kupferfläche ohne Anbindung', deadPours(board).map(d => ({ name: `${netName(d.net)} ${d.layer}`, v: d.area, say: `${netName(d.net)} auf ${d.layer}` })))
  ]
  const reservations = [
    ...below,
    ...jumper.map(v => `${v.text} Freigeben (accept_warning) oder ändern.`),
    ...held('Leiterbahn zu schmal für den Strom', weak, l => over1(l.current, l.minCap)),
    ...held('Vias zu schwach für den Strom', viaSmall, l => over1(l.current, l.viaCap)),
    ...held('Vias nicht geprüft (Stromverteilung nicht gerechnet)', viaOpen, l => l.current, l => `${netShown(board, l.net)}, ${de(l.current)} A`),
    ...way,
    ...parts.filter(p => p.failed).map(p => `${p.label}: Rechnung ausgefallen oder ausgelassen`),
    ...(over.length ? [`${over.length === 1 ? 'Bauteile überlappen' : `Bauteile überlappen an ${over.length} Stellen`}: ${over[0].text} – verschieben oder, wenn gewollt, freigeben (accept_warning)`] : [])
  ]

  const facts: Record<string, number> = {
    connections, openConnections: open, shorts: nShort,
    drcErrors: drcErr.length, drcWarnings: drcWarn.length,
    reviewErrors: rvErr.length, reviewWarnings: rvWarn.length, pinoutErrors: pinBad.length,
    netlistErrors: nlErr.length, fabBlockers: blockers.length,
    areaCm2: r1(area / 100), fillPercent: Math.round(fill * 100), vias, trackLengthMm: Math.round(trackLen),
    priceUsd: Math.round((price.board.usd + (price.assembly?.usd ?? 0)) * 100) / 100, boardPriceUsd: price.board.usd, refBoardPriceUsd: refPrice.usd, signalVias: sigVias,
    smdParts: smd.length, missingLcsc: noLcsc.length,
    unrefPercent: emc && emc.totalLength > 0 ? Math.round(100 * emc.unrefLength / emc.totalLength) : 0,
    loopAreaMm2: emc ? Math.round(emc.loopArea) : 0, refGaps: emc?.gaps ?? 0, emcComputed: emc ? 1 : 0,
    weakNets: weak.length, tightNets: tight.length, weakViaNets: viaWeak.length, uncheckedCurrentNets: unjudged.length,
    blockedGates: gates.filter(g => !g.ok).length, pointsBeforeGates: sum, checkedPoints: checked,
    layers: board.copperLayers.length, parts: board.footprints.filter(f => f.ref).length, qty
  }
  return { score, sum, reservations, reserve, order, ...(emc ? { emc } : {}), gates, parts, coverage, hints: hints.sort((a, b) => b.w - a.w).slice(0, 8).map(h => h.text), facts }
}
