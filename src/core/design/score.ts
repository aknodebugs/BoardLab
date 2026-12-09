// Bewertung eines Entwurfs (Phase 6): harte Sperren, Punkte 0–100 und konkrete Hinweise.
// Nur vorhandene Prüfungen zusammengeführt – keine eigene Geometrie. Punkte gleiten, damit die
// Verbesserungsrunden (Phase 7) auch kleine Fortschritte sehen und den besseren Stand behalten.
import type { Board } from '../model'
import { runDrc, DRC_LABEL, type DrcKind, type Violation } from '../drc'
import { checkLayout } from '../edit/copper'
import { footprintBox } from '../edit/edit'
import { designReview } from '../review/review'
import { buildNetlist } from '../schematic/schematic'
import { fabBlockers } from '../export/gerber'
import { orderCheck, assemblyKind, type OrderLevel, type OrderItem } from '../export/order'
import { lcscOf } from '../export/jlc'
import { priceEstimate, type BoardPrice } from '../export/price'
import { analyzeEmc, type EmcResult, type DecapInfo } from '../emc/analyze'
import { railVoltage } from '../parts/resolve'
import { isPlane } from '../stackup'
import { trackLoads } from '../current/ampacity'
import { findPowerStage, pathText, powerPaths, stageCooling } from './powerStage'
import { DT_MAX, pfetRth } from './loads'
import { netStats } from '../checks'

export interface ScorePart { key: string; label: string; points: number; max: number; detail: string }
export interface DesignScore { score: number; grade: 'bestellfertig' | 'fast fertig' | 'nicht fertig'; gates: { ok: boolean; title: string; detail: string }[]; parts: ScorePart[]; hints: string[]; facts: Record<string, number> }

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
/** Abblockkondensator: Ziel unter 3 mm; ein Hinweis kommt ab 4 mm (wie die Info-Stufe der EMV-Prüfung) */
export const DECAP_TARGET_MM = 3, DECAP_HINT_MM = 4
const GND_RE = /^(GND|AGND|DGND|PGND|SGND|VSS|0V|EARTH|MASSE)/i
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

/** Bestellampel ohne die Punkte, die schon eigene Sperren oder Teilwertungen haben (sonst doppelt gezählt) */
export function ampelItems(items: OrderItem[], pinoutTitles: Iterable<string> = []): OrderItem[] {
  const pin = new Set(pinoutTitles)
  return items.filter(i => !/LCSC/.test(i.title) && !/^Regelprüfung/.test(i.title) && !/^Fertigungsdaten gesperrt/.test(i.title) && !/^Leiterbahnen zu schmal|^Strom je Leiterbahn/.test(i.title) && !pin.has(i.title))
}

export const decapHint = (d: DecapInfo) => `${d.cap} näher an ${d.ref} setzen (${de(d.distance)} mm, Ziel unter ${DECAP_TARGET_MM} mm).`

/** EMV-Anteil (10 Punkte). Nicht berechnet oder fehlgeschlagen = neutral 5 Punkte, mit eigenem Text je Fall. */
export function scoreEmc(board: Board, open: number, o: { maxTracks?: number; analyze?: (b: Board) => EmcResult } = {}) {
  const maxTracks = o.maxTracks ?? EMC_MAX_TRACKS, analyze = o.analyze ?? analyzeEmc
  const hints: { w: number; text: string }[] = []
  const hint = (w: number, text: string) => hints.push({ w, text })
  const NEUTRAL = 5
  let emc: EmcResult | undefined, status: 'ok' | 'skipped' | 'failed' = 'ok', points = 0, detail = ''
  if (board.tracks.length > maxTracks) { status = 'skipped'; points = NEUTRAL; detail = `nicht berechnet: ${board.tracks.length} Bahnen (Grenze ${maxTracks}) – neutral mit ${NEUTRAL} Punkten bewertet` }
  else try { emc = analyze(board) } catch (e) {
    status = 'failed'; points = NEUTRAL
    detail = `Berechnung fehlgeschlagen (${e instanceof Error ? e.message : String(e)}) – neutral mit ${NEUTRAL} Punkten bewertet`
    hint(1, 'EMV-Berechnung fehlgeschlagen – die EMV-Punkte sind nur geschätzt; Platine im Reiter EMV prüfen.')
  }
  if (emc) {
    if (emc.totalLength <= 0) {
      // ohne Bahnen nichts zu bewerten – nur geschenkt, wenn auch nichts offen ist (alles über Flächen)
      points = open ? 0 : 10; detail = open ? 'noch keine Bahnen' : 'keine Signalbahnen'
    } else {
      const refFrac = clamp01(1 - emc.unrefLength / emc.totalLength)
      const loopFrac = emc.loopArea > 0 ? clamp01(emc.loopIdeal / emc.loopArea) : 1
      // Unterbrechungen der Bezugsfläche: je Stelle 2 %, höchstens die Hälfte des Flächenanteils
      const gapPen = Math.min(0.5, emc.gaps * 0.02)
      points = 6 * refFrac * (1 - gapPen) + 4 * Math.sqrt(loopFrac)
      detail = `${Math.round(100 * (1 - refFrac))} % der Bahnlänge ohne Bezugsfläche, ${emc.gaps} Unterbrechungen, Schleifen ${de(emc.loopArea, 0)} mm² (ideal ${de(emc.loopIdeal, 0)})`
      const worst = [...emc.nets].filter(n => n.unref > 1).sort((a, b) => b.unref - a.unref).slice(0, 4)
      if (worst.length) hint(6 * (1 - refFrac) + 2, `Bezugsfläche fehlt unter ${worst.map(n => `${clean(n.name)} (${de(n.unref, 0)} mm)`).join(', ')} – GND-Fläche auf der Nachbarlage durchgehend lassen oder Bahnen über die Fläche führen.`)
      const loops = [...emc.nets].filter(n => n.loopArea > n.loopIdeal * 3 && n.loopArea > 20).sort((a, b) => (b.loopArea - b.loopIdeal) - (a.loopArea - a.loopIdeal)).slice(0, 3)
      if (loops.length) hint(4 * (1 - Math.sqrt(loopFrac)), `Große Stromschleifen: ${loops.map(n => `${clean(n.name)} ${de(n.loopArea, 0)} mm²`).join(', ')} – Rückweg direkt unter der Bahn, Lagenwechsel mit GND-Via daneben.`)
    }
    for (const d of emc.decaps.filter(d => d.cap && d.distance > DECAP_HINT_MM).slice(0, 3)) hint(1, decapHint(d))
  }
  return { emc, status, points, detail, hints }
}

export function scoreDesign(board: Board, o: { qty?: number; /** Verlust je High-Side-Schalter (W) aus dem Plan – dann wird die Erwärmung mit der wirklichen Kühlfläche geprüft */ switchLoss?: number } = {}): DesignScore {
  const qty = o.qty ?? 5
  const gates: DesignScore['gates'] = []
  const parts: ScorePart[] = []
  /** Hinweise mit Gewicht = erreichbare Punkte; Sperren zählen wie 100, damit sie oben stehen */
  const hints: { w: number; text: string }[] = []
  const hint = (w: number, text: string) => hints.push({ w, text })
  const netName = (n: number) => clean(board.nets[n] ?? '')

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

  // ---------- Harte Sperren ----------
  const openNets = [...new Set(layout.airwires.map(a => a.net))].map(netName).sort()
  gates.push({ ok: open === 0, title: 'Alle Verbindungen verlegt', detail: open ? `${open} offene Verbindung${open === 1 ? '' : 'en'} in ${list(openNets)}` : `${connections} Verbindungen geschlossen` })
  if (open) hint(100, `Offene Verbindungen verlegen (${open}): ${list(openNets)} – Autorouter erneut laufen lassen, Platine vergrößern oder 4 Lagen.`)

  const drcShorts = drc.violations.filter(v => v.kind === 'short')
  const nShort = Math.max(shorts.length, drcShorts.length)
  gates.push({ ok: nShort === 0, title: 'Keine Kurzschlüsse', detail: nShort ? (shorts[0]?.what ?? drcShorts[0].text) + (nShort > 1 ? ` (+${nShort - 1})` : '') : 'keine Kupferberührung fremder Netze' })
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

  const pinBad = review.filter(f => f.rule === 'pinout' && f.severity === 'error')
  gates.push({ ok: pinBad.length === 0, title: 'Anschlussbelegung passt', detail: pinBad.length ? list(pinBad.map(f => f.title), 3) : 'keine Abweichung zur Datenbank' })
  for (const f of pinBad.slice(0, 3)) hint(100, `${f.title} – ${(f.refs ?? []).join(', ')}: Symbol mit passender Pin-Reihenfolge wählen.`)

  const nlErr = nlIssues.filter(i => i.level === 'error')
  gates.push({ ok: nlErr.length === 0, title: 'Netzliste fehlerfrei', detail: !board.schematic ? 'kein Schaltplan – nicht geprüft' : nlErr.length ? list(nlErr.map(i => i.text), 3) : `${nlIssues.length} Hinweis${nlIssues.length === 1 ? '' : 'e'}, keine Fehler` })
  for (const i of nlErr.slice(0, 3)) hint(100, `Schaltplan: ${i.text}.`)

  gates.push({ ok: blockers.length === 0, title: 'Fertigungsdaten erzeugbar', detail: blockers.length ? blockers[0] : 'Gerber und Bohrdaten möglich' })
  for (const b of blockers) hint(100, 'Fertigung gesperrt: ' + b)

  // Leistungsteil (nur Platinen mit Leistungsflächen): Jeder Strompfad muss die nötige Kupferbreite haben – die
  // Regelprüfung misst Flächen nicht, und zu wenig Kupfer bei 10 A und mehr wird heiß
  const stage = board.pours?.some(p => p.firm) ? findPowerStage(board) : null
  const paths = stage ? powerPaths(board, stage) : []
  if (stage) {
    const bad = paths.filter(p => !p.ok)
    gates.push({ ok: bad.length === 0, title: 'Leistungsflächen tragen den Strom', detail: bad.length ? list(bad.map(pathText), 3) : `${paths.length} Strompfade breit genug (IPC-2221, 10 K, ${Math.round((board.copperThickness['F.Cu'] ?? 0.035) * 1000)} µm Kupfer)` })
    for (const p of bad.slice(0, 3)) hint(100, `Strompfad zu schmal: ${pathText(p)} – Fläche verbreitern, 70 µm Kupfer wählen oder den Strom verringern.`)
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
  const routedFrac = connections ? clamp01(1 - open / connections) : 1
  parts.push({ key: 'routed', label: 'Vollständig verlegt', max: 30, points: 30 * routedFrac, detail: `${connections - Math.min(open, connections)} von ${connections} Verbindungen` })

  // 2 DRC sauber (20): jeder Fehler kostet 20 %, jeder Hinweis 3 % – multiplikativ, damit viele Fehler nicht ins Negative laufen
  // Eine leere Platine besteht die Regelprüfung trivial: nur die Hälfte fest, der Rest wächst mit dem Verlegungsgrad
  const routedW = 0.5 + 0.5 * routedFrac
  const drcPts = 20 * routedW * Math.pow(0.8, drcErr.length + nShort) * Math.pow(0.97, drcWarn.length)
  parts.push({ key: 'drc', label: 'Regelprüfung', max: 20, points: drcPts, detail: `${drcErr.length + nShort} Fehler, ${drcWarn.length} Hinweise (offene Verbindungen nicht mitgezählt)` + (routedFrac < 1 ? `, gewichtet mit ${Math.round(routedW * 100)} % wegen offener Verbindungen` : '') })
  for (const [k, v] of byKind(drcWarn).slice(0, 2)) hint(20 * 0.03 * v.length, `${DRC_LABEL[k]} (${v.length} Hinweis${v.length === 1 ? '' : 'e'}): ${v[0].text}${v[0].refs?.length ? ' – ' + list(v[0].refs) : ''}.`)

  // 3 Entwurfsprüfung (15): Fehler 40 %, Warnungen 10 %; Infos sind Erläuterungen, kein Abzug
  const rvErr = review.filter(f => f.severity === 'error'), rvWarn = review.filter(f => f.severity === 'warn')
  const rvPts = 15 * Math.pow(0.6, rvErr.length) * Math.pow(0.9, rvWarn.length)
  parts.push({ key: 'review', label: 'Entwurfsprüfung', max: 15, points: rvPts, detail: `${rvErr.length} Fehler, ${rvWarn.length} Warnungen` + (rvErr.length + rvWarn.length ? ': ' + list([...rvErr, ...rvWarn].map(f => f.rule), 4) : '') })
  for (const f of rvErr) hint(15 * 0.4, withRefs(f.title, f.refs))
  for (const f of rvWarn) hint(15 * 0.1, withRefs(f.title, f.refs))

  // 4 Bestellampel (5) und LCSC-Abdeckung (5). Ampelzeilen, die schon Sperre oder Teilwertung sind (LCSC, Regelprüfung,
  // Fertigungsdaten, Anschlussbelegung, Strom), bleiben außen vor, sonst zählen sie doppelt.
  // orderCheck rechnet Regelprüfung, Entwurfsprüfung und Strom intern erneut (Signatur bleibt, siehe Bericht).
  const order = orderCheck(board, undefined, qty)
  const RANK: Record<OrderLevel, number> = { ok: 0, info: 0, warn: 1, stop: 2 }
  const ampelList = ampelItems(order.items, pinBad.map(f => f.title))
  const ampel = ampelList.reduce((m, i) => Math.max(m, RANK[i.level]), 0)
  const smd = board.footprints.filter(f => f.ref && assemblyKind(f) === 'smd')
  const noLcsc = smd.filter(f => !lcscOf(f.props)).map(f => f.ref).sort(refSort)
  const lcscFrac = smd.length ? 1 - noLcsc.length / smd.length : 1
  parts.push({ key: 'order', label: 'Bestellampel und LCSC', max: 10, points: [5, 2.5, 0][ampel] + 5 * lcscFrac, detail: `Ampel ${['grün', 'gelb', 'rot'][ampel]}, ${smd.length - noLcsc.length} von ${smd.length} SMD-Teilen mit LCSC-Nummer` })
  if (noLcsc.length) hint(5 * noLcsc.length / Math.max(1, smd.length), `LCSC-Nummern fehlen bei ${list(noLcsc, 8)} – in der Stückliste zuordnen, sonst Handzuordnung bei JLCPCB.`)
  for (const i of ampelList.filter(i => i.level === 'warn' || i.level === 'stop').slice(0, 2)) hint(i.level === 'stop' ? 5 : 2.5, `${i.title}${i.refs?.length ? ' (' + list(i.refs) + ')' : ''}.`)

  // 5 EMV (10): 6 für Bahnlänge mit Bezugsfläche, 4 für Schleifenfläche gegen den Idealwert (durchgehende Masse)
  const emcRes = scoreEmc(board, open)
  const emc = emcRes.emc
  for (const h of emcRes.hints) hints.push(h)
  parts.push({ key: 'emc', label: 'EMV', max: 10, points: emcRes.points, detail: emcRes.detail })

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
  const pricePts = refPrice.promo ? 3 : 3 * clamp01(1 - (refPrice.usd - 5) / 45)
  parts.push({ key: 'compact', label: 'Kompaktheit und Kosten', max: 10, points: fillPts + viaPts + pricePts, detail: `${de(area / 100)} cm², Belegung ${Math.round(fill * 100)} %, ${sigVias} Signal-Vias von ${vias} (${de(viaRate, 2)} je Verbindung), Platinen ${de(refPrice.usd, 2)} $ für ${PRICE_REF_QTY} Stück` + (qty !== PRICE_REF_QTY ? ` (bei ${qty} Stück ${de(price.board.usd, 2)} $, nicht bewertet)` : '') })
  if (fill < 0.35 && area) hint(4 - fillPts, `Platine ${de(board.bbox.maxX - board.bbox.minX)} × ${de(board.bbox.maxY - board.bbox.minY)} mm ist nur zu ${Math.round(fill * 100)} % belegt – enger platzieren und Größe anpassen (autoPlace mit fit).`)
  if (viaPts < 3 * routedFrac - 1e-9) {
    const top = [...stats].filter(s => s.vias && !exempt.has(s.net)).sort((a, b) => b.vias - a.vias).slice(0, 3)
    hint(3 - viaPts, `Viele Signal-Vias (${sigVias}${sigVias !== vias ? `, Masse- und Ebenen-Vias nicht gezählt` : ''}): ${top.map(s => `${clean(s.name)} ${s.vias}`).join(', ')} – Platzierung so drehen, dass diese Netze auf einer Lage bleiben.`)
  }
  if (!refPrice.promo) hint(3 - pricePts, `Platinenpreis ${de(refPrice.usd, 2)} $ für ${PRICE_REF_QTY} Stück: ${priceCause(board, refPrice)}.`)

  // 7 Strombelastbarkeit (5): Anteil der Netze mit Stromangabe, die nirgends zu schmal sind; knapp zählt halb
  const loads = trackLoads(board)
  const weak = loads.filter(l => l.level === 'weak'), tight = loads.filter(l => l.level === 'tight')
  const curPts = (loads.length ? 5 * clamp01(1 - (weak.length + 0.3 * tight.length) / loads.length) : 5) * routedW
  parts.push({ key: 'current', label: 'Strombelastbarkeit', max: 5, points: curPts, detail: loads.length ? `${loads.length} Netze mit Stromangabe, ${weak.length} zu schmal, ${tight.length} knapp` : 'keine Stromangaben – nichts zu prüfen' })
  for (const l of weak.slice(0, 3)) hint(5 / loads.length + 10, `${clean(l.name)} soll ${de(l.current)} A tragen, schmalste Stelle ${de(l.minWidth, 2)} mm${l.at ? ` (x ${de(l.at.x)}, y ${de(l.at.y)})` : ''} trägt ${de(l.minCap)} A – auf ${de(l.needOuter, 2)} mm verbreitern (widenWeak); solange bleibt die Platine „fast fertig".`)

  // Vias im Strompfad: sperrt nur, wenn auch der ganze Via-Verbund (Umkreis 2,5 mm) den Netzstrom nicht trägt – ohne
  // Stromverteilung ist das die Abschätzung (Worst Case); ab 1 A, darunter bleibt es ein Hinweis über die Punkte.
  const viaBad = loads.filter(l => l.weakVias.length && l.current >= 1 && !l.area)
  if (viaBad.length) {
    const at = (l: typeof loads[number]) => { const v = board.vias[l.weakVias[0]]; return `${clean(l.name)}: ${l.weakVias.length} Via${l.weakVias.length === 1 ? '' : 's'} (Bohrung ${de(v.drill, 2)} mm bei x ${de(v.at.x)}, y ${de(v.at.y)}) für ${de(l.current)} A, trägt einzeln ${de(l.viaCap)} A, auch zusammen mit Nachbar-Vias zu wenig (Abschätzung, Worst Case)` }
    gates.push({ ok: false, title: 'Vias tragen den Strom', detail: list(viaBad.map(at), 3) })
    for (const l of viaBad.slice(0, 3)) hint(100, `Via zu klein für den Strom – ${at(l)}: größeres Via setzen (Bohrung bis 1,0 mm), mehrere Vias nebeneinander oder das Netz auf einer Lage führen.`)
  }

  // ---------- Ergebnis ----------
  for (const p of parts) p.points = r1(p.points)
  // Summe der gerundeten Teile, damit Anzeige und Gesamtwert exakt übereinstimmen
  const score = r1(parts.reduce((s, p) => s + p.points, 0))
  const free = gates.every(g => g.ok)
  // Ein Netz mit Bahnstücken, die seinen Strom nicht tragen, ist nicht bestellfertig – höchstens „fast fertig" (keine
  // Sperre: Gerechnet wird mit dem vollen Netzstrom in jedem Stück, an Abzweigen ist das strenger als nötig)
  const grade: DesignScore['grade'] = free && score >= 85 && !weak.length ? 'bestellfertig' : free ? 'fast fertig' : 'nicht fertig'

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
    weakNets: weak.length, tightNets: tight.length,
    layers: board.copperLayers.length, parts: board.footprints.filter(f => f.ref).length, qty
  }
  return { score, grade, gates, parts, hints: hints.sort((a, b) => b.w - a.w).slice(0, 8).map(h => h.text), facts }
}
