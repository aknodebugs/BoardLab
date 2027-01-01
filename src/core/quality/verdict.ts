// Ein Urteil für Fenster und Werkzeuge: releaseState mit dem, was in der Platine selbst über den Auftrag steht (Board.design). So sagen
// Prüfung, Bestellansicht, Schrittleiste, Entwurfsdialog und die Werkzeuge auch nach Speichern und Öffnen dasselbe.
import { withProps, type Board, type Settled } from '../model'
import { isSoft, wishDeviations, type Deviation } from '../design/built'
import { sameValue } from '../design/functions'
import { guidedRelease } from '../review/guided'
import { FORMER, formerPoint, settleFormer } from '../review/reviewTrail'
import { pointKey, releaseState, type OpenPoint, type ReleaseInput, type ReleaseState } from './release'

/** „Heizbett: 15 A gewünscht …" als Abweichung und „15 A je Lastausgang" als offener Punkt sind derselbe Sachverhalt */
const means = (d: Pick<Deviation, 'id' | 'text'>, open: string): boolean => {
  const k = pointKey(open); if (sameValue(d.id, k) || sameValue(d.text, k)) return true
  return k.length >= 3 && new RegExp(`(?<![\\wäöüß])${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\wäöüß])`).test(d.id.toLowerCase())
}
/** Abweichungen, die eine Sammelfreigabe mitnehmen darf; alles andere (Spannung, Strom, Hauptfunktion) entscheidet der Nutzer einzeln */
const SMALL = new Set<string>(['led', 'button', 'size'])
/** Auftrag aus der Platine: unbestätigte Annahmen und nicht Umgesetztes. Angaben des Aufrufers gehen vor. */
export function boardRelease(board: Board, o: ReleaseInput = {}): ReleaseState {
  withProps(board)
  const ai = guidedRelease(board); o = { ...o, ...(ai.risks.length ? { risks: [...(o.risks ?? []), ...ai.risks], riskMarks: { ...o.riskMarks, ...ai.marks } } : {}), gaps: [...(o.gaps ?? []), ...ai.gap], judged: ai.judged }
  const earlier = formerPoint(board); if (earlier) o = { ...o, risks: [...(o.risks ?? []), earlier], riskMarks: { ...o.riskMarks, [earlier]: { Funde: 1 } } }
  const d = board.design; if (!d) return releaseState(board, o)
  // Steht eine Abweichung trotz Freigabe wieder in der Liste, ist sie schlechter geworden: Dann deckt die Freigabe auch die mit entschiedenen Punkte nicht mehr
  // Bewusste Abweichungen stehen mit eigenem Satz da, nicht noch einmal als „nicht umgesetzt"; Hingenommenes gar nicht mehr
  const devs = (wishDeviations(board) ?? []).filter(x => x.key !== 'blind'), weak = devs.filter(x => x.key === 'weaker'), hard = devs.filter(x => !isSoft(x)), settled = (board.settled ?? []).filter(x => !devs.some(d => d.id === (x.of ?? x.key))).map(x => x.key)
  const all = o.task?.open ?? d.open.map(x => x.split(': ')[0]), open = all.filter(x => !weak.some(w => means(w, x)) && !settled.includes(pointKey(x)))
  const task = open.length === all.length ? o.task ?? { complete: !open.length, open, text: open.length ? `Auftrag teilweise umgesetzt, offen: ${open.join(', ')}` : 'Auftrag umgesetzt, soweit erkannt' }
    : { complete: !open.length, open, text: `${open.length ? `Auftrag teilweise umgesetzt, offen: ${open.join(', ')}` : 'Auftrag umgesetzt, soweit erkannt'}; bewusst anders: ${weak.map(x => x.text).join(', ') || 'mit Begründung hingenommen'}` }
  const same = (x: Deviation) => all.filter(q => means(x, q)).map(pointKey)
  const rel = releaseState(board, {
    ...o, task, covered: open.filter(x => hard.some(w => means(w, x))), wrong: hard.map(x => ({ text: x.text, way: 'wish', key: x.id, marks: x.marks, same: same(x), ...(SMALL.has(x.key) ? {} : { single: true }) })), reopened: devs.map(x => x.id),
    risks: [...weak.map(x => `Schwächer als gewünscht, vom Nutzer so gewählt: ${x.text}`), ...devs.filter(x => x.key === 'risk').map(x => x.text), ...(o.risks ?? [])],
    ...(o.assumptions?.length || d.unseen?.length ? { assumptions: o.assumptions ?? d.unseen } : {})
  })
  for (const x of weak) for (const p of rel.decide) if (p.key === x.text) p.same = same(x)
  return rel
}

/** Annahmen des Entwurfs gelten als bestätigt */
export function confirmAssumptions(board: Board): Board {
  if (!board.design?.unseen?.length) return board
  const { unseen: _, ...design } = board.design
  return { ...board, design }
}

const uniq = (l: string[]) => [...new Set(l)]
/** Abweichungen vom Wunsch und nicht Umgesetztes, die der Nutzer so lassen darf */
export const wishOpen = (board: Board, decide: readonly OpenPoint[] = boardRelease(board).decide): string[] => uniq(decide.filter(p => p.way === 'wish').map(p => p.text))
/** Gefahren, nicht bestandene oder knappe Proben und nicht Prüfbares: Der Nutzer kann sie mit Begründung hinnehmen */
export const riskOpen = (decide: readonly OpenPoint[]): string[] => uniq(decide.filter(p => p.way === 'risk').map(p => p.text))
/** Genau diese Punkte mit Begründung hinnehmen, in dem Ausmaß, das sie jetzt haben. Die Forderung selbst bleibt stehen und wird weiter geprüft. */
export function acceptPoints(board: Board, points: readonly OpenPoint[], reason: string): { board: Board; accepted: string[] } {
  const why = reason.trim(), list = points.filter((p, i, l) => (p.way === 'wish' || p.way === 'risk') && l.findIndex(q => q.key === p.key) === i)
  if (!list.length) throw new Error('Nichts offen, das sich hinnehmen lässt.')
  if (why.length < 3) throw new Error('Ohne Begründung (reason) keine Freigabe: aufschreiben, was der Nutzer stattdessen will oder wie es außen gelöst ist.')
  // Funde einer früheren Fassung sind damit verworfen; das steht bei ihnen selbst und gilt auch nach dem Speichern
  if (list.some(p => p.key.startsWith(FORMER))) { const rest = list.filter(p => !p.key.startsWith(FORMER)), next = settleFormer(board, false), told = list.filter(p => p.key.startsWith(FORMER)).map(p => p.text); if (!rest.length) return { board: next, accepted: told }; const r = acceptPoints(next, rest, reason); return { board: r.board, accepted: [...told, ...r.accepted] } }
  const fresh: Settled[] = list.flatMap(p => [
    { key: p.key, reason: why, text: p.text, way: p.way as 'wish' | 'risk', ...(p.marks && Object.keys(p.marks).length ? { marks: p.marks } : {}), note: `${p.way === 'wish' ? 'Geändert gegenüber dem Wunsch' : 'Hingenommen'}: ${p.text} (${why})` },
    ...uniq(p.same ?? []).filter(k => k !== p.key).map(k => ({ key: k, reason: why, of: p.key }))
  ])
  // eine alte Freigabe desselben Punkts, die nicht mehr deckt, wird ersetzt
  const keep = revokePoints(board, (board.settled ?? []).filter(s => !s.of && list.some(p => p.key === s.key)).map(s => s.key)).board
  return { accepted: list.map(p => p.text), board: { ...keep, settled: [...(keep.settled ?? []), ...fresh], ...(keep.design ? { design: { ...keep.design, assumptions: [...keep.design.assumptions, ...fresh.flatMap(f => f.note ?? [])] } } : {}) } }
}
/** Freigaben zurücknehmen: Die Punkte sind danach wieder offen */
export function revokePoints(board: Board, keys: readonly string[]): { board: Board; removed: string[] } {
  const out = (board.settled ?? []).filter(s => keys.includes(s.key) || s.of !== undefined && keys.includes(s.of)), rest = (board.settled ?? []).filter(s => !out.includes(s)), notes = out.map(s => s.note)
  const { settled: _, ...bare } = board
  return { removed: out.filter(s => !s.of).map(s => s.text ?? s.key), board: out.length ? { ...bare, ...(rest.length ? { settled: rest } : {}), ...(board.design ? { design: { ...board.design, assumptions: board.design.assumptions.filter(a => !notes.includes(a)) } } : {}) } : board }
}
/** So wird ein Punkt einzeln freigegeben */
export const singleWay = (points: readonly Pick<OpenPoint, 'key' | 'text'>[]): string => `Fehlende Spannung, Strom, Hauptfunktion oder Schutz gibt nur der Nutzer einzeln frei, jeden Punkt mit eigener Begründung: ${points.map(p => `${p.text}: accept_warning action "accept", keys [${JSON.stringify(p.key)}], reason "…"`).join('; ')}`
/** Kleinere Abweichungen vom Wunsch auf einmal freigeben. Fehlende Spannung, Strom und Hauptfunktionen bleiben offen (left) */
export function acceptWish(board: Board, reason: string, decide: readonly OpenPoint[] = boardRelease(board).decide): { board: Board; accepted: string[]; left: OpenPoint[] } {
  const all = decide.filter(p => p.way === 'wish'), l = all.filter(p => !p.single), left = all.filter((p, i) => p.single && all.findIndex(q => q.key === p.key) === i); if (!all.length) throw new Error('Keine Abweichung vom Wunsch, die sich freigeben lässt.')
  if (!l.length) throw new Error(`Nichts freigegeben. ${singleWay(left)}`)
  return { ...acceptPoints(board, l, reason), left }
}
/** Gefahren auf einmal hinnehmen. Fehlender Schutz (Sicherung, Verpolung, Netzspannung …) bleibt offen (left), ebenso Sperren und Abweichungen vom Wunsch. */
export function acceptRisk(board: Board, reason: string, decide: readonly OpenPoint[] = boardRelease(board).decide): { board: Board; accepted: string[]; left: OpenPoint[] } {
  const all = decide.filter(p => p.way === 'risk'), l = all.filter(p => !p.single), left = all.filter((p, i) => p.single && all.findIndex(q => q.key === p.key) === i); if (!all.length) throw new Error('Kein Risiko offen, das sich hinnehmen lässt.')
  if (!l.length) throw new Error(`Nichts freigegeben. ${singleWay(left)}`)
  return { ...acceptPoints(board, l, reason), left }
}
/** Punkte zu den Schlüsseln aus der Liste: ganz oder am Anfang gleich, aber eindeutig */
export function pick<T extends { key: string; text?: string }>(list: readonly T[], keys: readonly string[]): { hits: T[]; bad: string[] } {
  const hits: T[] = [], bad: string[] = []
  for (const k of keys) { const exact = list.filter(p => p.key === k || p.text === k), l = exact.length ? exact : k.length >= 8 ? list.filter(p => p.key.startsWith(k) || p.text?.startsWith(k)) : []; if (new Set(l.map(p => p.key)).size === 1) hits.push(l[0]); else bad.push(k) }
  return { hits, bad }
}
