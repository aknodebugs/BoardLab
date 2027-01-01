// Antworten von score_design, critique_board und release_check aus dem einen Urteil (core/quality/release.ts).
import { AI_ADVICE, type ReviewCheck } from '../core/review/reviewDone'
import { FORMER } from '../core/review/reviewTrail'
import { clip } from './fit'
import type { Board } from '../core/model'
import { critique, SAME_WAY, type CritiqueItem } from '../core/quality/critique'
import { gutachten } from '../core/quality/gutachten'
import { OPINION } from '../core/quality/opinionLines'
import { LAYOUT_READY, PART_READY } from '../core/quality/limits'
import type { OpenPoint, PointWay, ReleaseState } from '../core/quality/release'
import type { TriedItem } from './trial'
import { probeValue, stressSummary, type StressResult } from '../core/quality/stress'

/** Hinweise: erst was sperrt, dann die stärksten Mängel des Layouts, dann der Rest */
export function qualityHints(s: ReleaseState): string[] {
  const seen = new Set<string>(), lay = s.layout.findings.filter(f => { const k = f.metric + (f.net ?? f.refs[0]); if (seen.has(k)) return false; seen.add(k); return true }).map(f => f.text + '.')
  const n = s.blockers.length ? Math.max(3, Math.min(6, s.blockers.length + 1)) : 0
  return [...new Set([...s.score.hints.slice(0, n), ...lay, ...s.score.hints.slice(n)])]
}
/** score_design: Layoutnote, Urteil, Sperren und Teilnoten – der Auftrag steht als eigener Satz daneben */
export function scoreView(s: ReleaseState) {
  const { pointsBeforeGates: _p, checkedPoints: _c, ...facts } = s.score.facts
  return {
    score: s.layout.score, grade: s.verdict, summary: s.text, ...(s.layout.score === null ? { score_note: 'Layout nicht bewertbar: zu wenig verlegt oder zu messen.' } : s.layout.cappedBy ? { score_note: `Begrenzt durch ${s.layout.cappedBy}.` } : {}),
    ...(s.task.state === 'unbekannt' ? {} : { coverage: s.task.text }), gates: s.score.gates,
    parts: s.layout.parts.filter(p => p.score !== null || p.key !== 'pairs').map(p => ({ part: p.label, points: p.score ?? 0, max: 100, detail: p.score === null ? `nicht geprüft: ${p.detail.replace(/^nicht bewertet: /, '')}` : p.detail })),
    todo: s.todo, hints: clip(qualityHints(s), 8, 'die wichtigsten zuerst; alle Stellen nennen critique_board und run_checks mit größerem limit'), facts
  }
}
/** stress_test: gescheiterte und offene Proben ausführlich, bestandene als Zeile */
export function stressView(r: StressResult) {
  return {
    summary: stressSummary(r),
    fails: r.probes.filter(p => p.state === 'hält nicht').map(p => ({ probe: p.title, group: p.group, ...(probeValue(p) ? { value: probeValue(p) } : {}), parts: p.refs, how: p.how, source: p.source })),
    not_checked: r.probes.filter(p => p.state === 'nicht geprüft').map(p => ({ probe: p.title, group: p.group, ...(probeValue(p) ? { value: probeValue(p) } : {}), missing: p.missing, how: p.how })),
    holds: r.probes.filter(p => p.state === 'hält').map(p => `${p.title}${probeValue(p) ? ` (${probeValue(p)})` : ''}`), assumptions: r.assumptions,
    next: 'fails und not_checked dem Nutzer nennen. Fehlende Werte beim Nutzer erfragen oder im Datenblatt lesen und eintragen (set_part_fields, set_net_rules mit current), nicht schätzen.'
  }
}
/** Was nach der Schlussprüfung hilft: ein Wunsch, den der Baukasten nicht erfüllt, wird durch Nachbessern am Layout nicht besser */
function nextAfterRelease(s: ReleaseState): string {
  if (s.blockers.some(g => /Wunsch/.test(g.title))) return 'Anders gebaut als gewünscht (blockers): plan_design mit passenden answers, dann build_design. Nicht am Layout weiterarbeiten.'
  if (s.blockers.length || !s.layout.ok) return 'Noch nicht als fertig melden. critique_board nennt die Stellen und die Aufrufe, die nachweislich helfen; danach erneut release_check.'
  if (s.ai.state !== 'fertig') return `Das Layout ist in Ordnung, aber ${s.ai.text}. ${s.ai.way} Jetzt selbst weitermachen, ohne den Nutzer zu fragen: review_board mit next_call aufrufen, jeden Schritt und die Gegenprobe beantworten, dann erneut release_check. ${s.points.some(p => p.way === 'bauen' || p.way === 'warnung') ? 'Was unter how_to_close an der Platine zu ändern ist, vorher erledigen: Geänderte Stellen sind sonst noch einmal zu prüfen. ' : ''}Vorher nicht „fertig" oder „bestellfertig" sagen.`
  const more = s.todo.filter(t => !/^(?:Auftrag nicht ganz|Annahme bestätigen)/.test(t)).length
  return `Das Layout ist in Ordnung, offen bleibt open_points. ${more ? 'Was davon am Layout liegt, beheben (critique_board). ' : ''}Den Rest löst kein weiteres Nachbessern: dem Nutzer open_points, user_must_confirm und not_checked nennen, je Punkt den Weg aus how_to_close, bei fehlenden Wünschen den Weg von Hand (design_status, not_implemented), und fragen, ob du es ergänzen sollst oder ob er es so will. Nicht „fertig" sagen; export_fab nur, wenn er die Dateien trotzdem möchte.`
}
const WAYS: Record<PointWay, string> = {
  ki: 'review_board ohne Angaben aufrufen und jeden Schritt samt Gegenprobe beantworten; freigeben oder hinnehmen geht nicht',
  bauen: 'an der Platine beheben: critique_board, auto_place, route_all; Teilenummern mit set_part_fields', annahmen: 'dem Nutzer zeigen; stimmt er zu: accept_warning keys ["annahmen"] mit reason',
  wish: 'ergänzen, mit plan_design und answers neu bauen, oder der Nutzer will es so: accept_warning mit dem Punkt selbst als keys und seiner Begründung als reason. Fehlende Spannung, Strom oder Hauptfunktion (only_single) nur einzeln, je Aufruf ein Punkt; den Rest zusammen mit keys ["wish"]', risk: 'lösen, oder der Nutzer nimmt es hin: accept_warning keys ["risk"] (alle) oder der Punkt selbst, mit seiner Begründung; zurück mit remove',
  warnung: 'ändern, oder einzeln freigeben: accept_warning list nennt den Schlüssel'
}
/** Je Weg die offenen Punkte, die er löst */
export function waysOf(s: Pick<ReleaseState, 'points' | 'decide'>): Partial<Record<PointWay, { how: string; points: string[]; only_single?: string[] }>> {
  const out: Partial<Record<PointWay, { how: string; points: string[]; only_single?: string[] }>> = {}
  const points: readonly OpenPoint[] = [...s.decide.filter(p => !s.points.includes(p)), ...s.points]
  for (const p of points) { const w = out[p.way] ??= { how: WAYS[p.way], points: [] }, k = p.key.slice(0, 120); w.points.push(k); if (p.single) (w.only_single ??= []).push(k) }
  return out
}
/** Der Aufruf, mit dem die Prüfung weitergeht. Antworten, die nicht zählen, stehen in einem schon beantworteten Schritt */
export const reviewCall = (c: ReviewCheck) => ({ tool: 'review_board', arguments: c.redo ? { step: c.redo } : {} })
export const aiView = (c: ReviewCheck) => ({ state: c.state === 'fertig' ? 'abgeschlossen' : c.state, ...(c.total ? { lines: `${c.done} von ${c.total}` } : {}), ...(c.checks ? { cross_checks_open: c.checks, cross_checks_how: 'review_board ohne Angaben legt sie vor. Kommt nichts mehr: den Fund mit findings noch einmal abgeben oder mit withdraw und Grund zurücknehmen' } : {}), ...(c.open.length ? { open_in: clip(c.open, 12, 'review_board ohne Angaben führt der Reihe nach durch') } : {}), ...(c.by.length ? { by: `${c.by.join(', ')} (so gemeldet, nicht nachgeprüft)` } : {}), note: AI_ADVICE })
/** release_check: die feste Schlussprüfung */
export function releaseView(s: ReleaseState) {
  return {
    verdict: s.verdict, summary: s.text, limits_checked: { percent: s.coverage.checked ? Math.min(s.coverage.share < 1 ? 99 : 100, Math.round(s.coverage.share * 100)) : null, ...(s.coverage.unknown.length ? { parts_without_limits: s.coverage.unknown } : {}), checked: s.coverage.checked, total: s.coverage.total, ...(s.coverage.power.open.length ? { power_parts_open: s.coverage.power.missing } : {}) },
    task: { state: s.task.state, ...(s.task.open.length ? { open: s.task.open } : {}), text: s.task.text },
    blockers: s.blockers.map(g => `${g.title}: ${g.detail}`),
    layout: { score: s.layout.score, needed: LAYOUT_READY, part_minimum: PART_READY, ok: s.layout.ok, parts: Object.fromEntries(s.layout.parts.map(p => [p.label, p.score])) },
    ...(s.stress ? { stress_test: { summary: stressSummary(s.stress), fails: s.stress.probes.filter(p => p.state === 'hält nicht').map(p => `${p.title}${probeValue(p) ? ` (${probeValue(p)})` : ''}`) } } : {}),
    order: s.order, open_points: s.todo, ...(s.points.length || s.decide.length ? { how_to_close: waysOf(s) } : {}), ...(s.todo.some(t => t.startsWith(FORMER)) ? { former_findings: 'review_board {"former": "zeigen"} nennt sie; dann den Nutzer fragen und former "übernehmen" oder "verwerfen"' } : {}), ...(s.taken.length ? { accepted_not_solved: s.taken.map(({ text, reason }) => ({ text, reason })) } : {}), user_must_confirm: s.confirm, ...(s.judged.length ? { judged_by_ai: s.judged } : {}), not_checked: s.notChecked, ...(s.coverage.topics.length ? { not_checked_details: 'einzeln: design_review mit open: true' } : {}),
    ai_review: aiView(s.ai), ...(s.ai.state !== 'fertig' && !s.blockers.length && s.layout.ok ? { next_call: reviewCall(s.ai) } : {}),
    next: s.verdict === 'bestellfertig' ? `${s.taken.length ? 'accepted_not_solved, ' : ''}user_must_confirm und not_checked dem Nutzer vollständig nennen; erst nach seiner Bestätigung export_fab.` : nextAfterRelease(s)
  }
}
/** Ein Punkt für Claude: fix nur, was sich in der Probe bewährt hat; der Rest steht unter eigenem Namen mit dem Grund */
function itemView({ kind, layer, refs, net, part: _p, trial: t, fix, note, ...x }: TriedItem) {
  const hint = t?.state === 'hilft' && note === SAME_WAY ? undefined : note
  return {
    ...x, blocker: kind === 'sperre' || undefined, ...(refs.length ? { refs } : {}), ...(net ? { net } : {}), ...(layer ? { layer } : {}),
    ...(t?.state === 'hilft' ? { fix: t.fix } : t?.state === 'abwägen' ? { tradeoff_fix: t.fix } : t?.state === 'offen' || !t && fix.length ? { untested_fix: t?.fix ?? fix } : {}), ...(t || fix.length ? { effect: t?.effect ?? 'nicht durchgerechnet' } : {}), ...(hint ? { note: hint } : {})
  }
}
/** Gutachten zu Anordnung und Verlegung für die KI: Urteil, Punkte mit Stelle, Folge und Vorschlag, dazu was gut ist und was nicht beurteilt wurde */
export function opinionView(board: Board): object {
  const g = gutachten(board)
  return {
    verdict: g.verdict, text: g.text, ...(g.fab ? { fabrication: g.fab } : {}), points: g.points.map(p => ({ level: p.level, about: p.part, title: p.title, what: p.what, if_left: p.why, advice: p.advice, at: clip(p.spots.map(s => s.at), 3, 'critique_board zeigt die Stellen'), ...(p.refs.length ? { refs: p.refs } : {}), ...(p.nets.length ? { nets: p.nets } : {}) })),
    ...(g.minor.length ? { minor: g.minor } : {}), ...(g.good.length ? { good: g.good } : {}), ...(g.notJudged.length ? { not_judged: g.notJudged } : {}),
    note: 'Urteil nach Richtwerten, keine Bestellfreigabe. Dem Nutzer good, fabrication und immer not_judged nennen: Das ist vorhanden, aber nicht geprüft, also nicht „in Ordnung“. minor nur zusammengefasst.'
  }
}
/** dasselbe in wenigen Zeilen, für Antworten, die schon lang sind */
/** shown: offene Punkte derselben Antwort. Ein Punkt des Gutachtens, der dort schon steht, kommt nicht noch einmal */
export const opinionShort = (board: Board, shown: readonly string[] = []): string[] => { const g = gutachten(board); return [g.text, ...(g.fab ? [g.fab] : []), ...g.points.filter(p => !shown.some(t => t.startsWith(OPINION) && t.includes(p.title))).map(p => `${p.level}: ${p.title}. ${p.advice}`).flatMap((t, i, l) => i < 5 ? [t] : i === 5 ? [`${l.length - 5} weitere Punkte des Gutachtens nennt score_design`] : [])] }
/** probe rechnet die Vorschläge durch (trial.ts); ohne sie heißt jeder „nicht durchgerechnet" */
export function critiqueView(board: Board, s: ReleaseState, limit?: number, probe?: (items: CritiqueItem[]) => TriedItem[]): { items: CritiqueItem[]; info: object } {
  const found = critique(board, s, { limit }), rest = found.rest, items: TriedItem[] = probe?.(found.items) ?? found.items, view = items.map(itemView), good = view.some(x => 'fix' in x), open = view.some(x => 'untested_fix' in x), trade = view.some(x => 'tradeoff_fix' in x)
  return {
    items, info: {
      verdict: s.verdict, layout_score: s.layout.score, layout_parts: Object.fromEntries(s.layout.parts.map(p => [p.label, p.score])), layout_opinion: opinionView(board), items: view, ...(rest ? { not_shown: rest, shortened: [{ field: 'items', total: items.length + rest, returned: items.length, next: 'critique_board mit größerem limit (höchstens 30)' }] } : {}),
      next: items.length ? [
        good ? 'fix ist auf einer Kopie der Platine durchgerechnet, effect nennt die Wirkung. Einen Punkt mit fix ausführen, dann critique_board erneut: Die Wirkung gilt je Punkt für den Stand von jetzt, nicht zusammengezählt.' : open ? '' : 'Kein Aufruf aus der Kritik verbessert die Platine nachweislich. Nicht weiter probieren, sondern dem Nutzer sagen, was bleibt.',
        open ? `untested_fix ist nicht durchgerechnet, also keine Empfehlung: ${probe && items.some(i => i.trial?.state === 'offen' && !i.trial.slow) ? 'critique_board erneut aufrufen rechnet weiter, sonst' : 'nur'} mit snapshot save ausprobieren und zurücknehmen, wenn die Teilnote in layout_parts nicht steigt oder offene Verbindungen oder Regelfehler dazukommen.` : '', trade ? 'tradeoff_fix löst eine Sperre, kostet aber Layoutnote: abwägen.' : ''
      ].filter(Boolean).join(' ') : s.verdict === 'bestellfertig' ? 'Keine Schwachstelle gefunden – weiter mit release_check.' : s.ai.state !== 'fertig' && s.todo.length === 1 ? `Am Layout keine Schwachstelle. ${s.ai.text}: weiter mit review_board ohne Angaben, dann release_check.` : 'Hier nichts mehr zu zeigen; was noch fehlt, nennt release_check.'
    }
  }
}
