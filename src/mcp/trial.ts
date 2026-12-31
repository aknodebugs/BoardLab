// Proberechnung zu critique_board: Jeder Vorschlag läuft auf einer eigenen Sitzung mit derselben Platine, mit genau den Werkzeugen, die Claude
// danach aufruft. Die offene Platine bleibt unberührt, Zwischenstände gehen nicht an Zuschauer. Eine Zeitgrenze hält die Antwort kurz; was
// nicht mehr drankommt, heißt „nicht durchgerechnet". Ergebnisse bleiben je Platinenstand gemerkt, ein zweiter Aufruf rechnet weiter.
import { DataMemo } from '../core/datasheet/memo'
import type { Board } from '../core/model'
import type { CritiqueItem, Step } from '../core/quality/critique'
import { LAYOUT_READY, PART_READY } from '../core/quality/limits'
import { boardState, compareStates, effectText, resized, type BoardState, type Trial } from '../core/quality/trial'
import { addPourTool, placePartsTool, rerouteTool, setNetRulesTool } from './hand'
import { finishCopper } from './layoutTools'
import { heldParts } from './layout'
import type { Session } from './session'

/** So lange rechnet critique_board höchstens an Proben (ms) */
export const TRIAL_MS = 16_000
const RUN: Record<string, (s: Session, a: never) => unknown> = {
  place_parts: placePartsTool, reroute_nets: rerouteTool, set_net_rules: setNetRulesTool, add_pour: addPourTool, finish_copper: finishCopper,
  route_all: (s, a) => s.routeAll(a), auto_place: (s, a) => s.autoPlace(a), set_stackup: (s, a) => s.setStackup(a)
}
export interface TrialInput {
  /** leere Sitzung für eine Probe */ make: () => Session; ms: number; cancelled?: () => boolean; step?: (text: string) => void
  /** Titel der verletzten Sperren: vorher, und Rechnung für den Stand danach (teuer, nur für Vorschläge, die sonst bestehen) */
  blockers: string[]; blockersOf: (b: Board) => string[]; /** so lange dauert blockersOf etwa (ms) */ cost: number
}
interface Outcome { /** allein schon länger als die Zeitgrenze */ slow?: boolean; after?: BoardState; blockers?: string[]; error?: string }
const memory = new DataMemo<Board, { state: BoardState; ms: number; done: Map<string, Outcome> }>()
/** Punkt der Kritik mit dem Ergebnis seiner Probe */
export type TriedItem = CritiqueItem & { trial?: Trial }

/** Eigene Aufrufe eines Punkts, danach Abwandlungen, die oft besser gehen: Paar ohne neue Regel oder nur eine seiner Leitungen neu verlegen */
function waysOfItem(i: CritiqueItem): Step[][] {
  const out = [i.fix]; if (i.part !== 'pairs') return out
  const re = i.fix.find(s => s.tool === 'reroute_nets'); if (!re) return out
  if (i.fix.length > 1) out.push([re])
  return [...out, ...(re.args.nets as string[]).map(n => [{ tool: 'reroute_nets', args: { nets: [n] } }])]
}
const places = (l: Step[]) => l.some(s => s.tool === 'auto_place')
const isGood = (x: BoardState) => (x.score ?? 0) >= LAYOUT_READY && Object.values(x.parts).every(p => p >= PART_READY)

export function tryFixes(board: Board, items: CritiqueItem[], o: TrialInput): TriedItem[] {
  if (!items.length) return items
  const t0 = Date.now(); let mem = memory.get(board)
  if (!mem) { const state = boardState(board); memory.set(board, mem = { state, ms: Date.now() - t0, done: new Map() }) }
  // Messen und Sperren danach gehören zur Probe: Zeit dafür zurückhalten
  const { state: before, done } = mem, t1 = Date.now(), end = t1 + Math.max(0, Math.max(o.ms / 2, o.ms - mem.ms - o.cost) - (t1 - t0)), late = () => Date.now() > end || !!o.cancelled?.()
  let count = 0
  /** undefined = keine Zeit mehr */
  const run = (steps: Step[], item: CritiqueItem): { state: Trial['state']; out: Outcome } | undefined => {
    const key = JSON.stringify(steps), judge = (x: Outcome) => x.after ? compareStates(item, before, x.after, !!x.blockers && o.blockers.includes(item.topic) && !x.blockers.includes(item.topic)) : 'hilft nicht' as const
    /** Sperren zählen erst, wenn der Rest stimmt – oder wenn es um eine geht, die sich nur dort zeigt */
    const wants = (x: Outcome) => !!x.after && !x.blockers && (judge(x) !== 'hilft nicht' || item.kind === 'sperre' && o.blockers.includes(item.topic))
    let x = done.get(key)
    if (x?.slow) return undefined
    if (!x || wants(x)) {
      if (late()) return undefined
      const quit = () => { if (!o.cancelled?.() && at - t1 < 1000 && o.ms >= TRIAL_MS / 2) done.set(key, { slow: true }); return undefined }, at = Date.now()
      o.step?.(`Proberechnung ${++count}: ${steps.map(s => s.tool).join(', ')}`)
      const s = o.make(); s.board = board; s.cancelled = late
      try { for (const f of steps) RUN[f.tool](s, f.args as never); if (late()) return quit(); const b = s.need(); x = { after: b === board ? before : boardState(b) }; if (wants(x)) x.blockers = o.blockersOf(b) }
      catch (e) { if (late()) return quit(); x = { error: e instanceof Error ? e.message.split('\n')[0].slice(0, 160) : 'Fehler' } }
      done.set(key, x)
    }
    const fresh = x.blockers?.some(t => !o.blockers.includes(t))
    return { state: fresh ? 'hilft nicht' : judge(x), out: x }
  }
  const said = (x: Outcome, i: CritiqueItem) => x.error ? `Aufruf scheitert (${x.error})` : x.after === before ? 'ändert nichts' : effectText(before, x.after!, i.part) + (x.blockers?.some(t => !o.blockers.includes(t)) ? `, neue Sperre: ${x.blockers.find(t => !o.blockers.includes(t))}` : '')
  const tried = new Map<CritiqueItem, Trial>(), late0 = (fix: Step[]): Trial => { const slow = !!done.get(JSON.stringify(fix))?.slow; return { state: 'offen', fix, effect: `nicht durchgerechnet${slow ? ' (die Probe dauert länger als die Zeitgrenze)' : ''}`, slow } }
  const own = (i: CritiqueItem) => {
    let first = '', n = 0, trade: Trial | undefined
    for (const fix of waysOfItem(i)) {
      const r = run(fix, i); if (!r) { if (!first) tried.set(i, late0(fix)); else first += '; weitere Wege nicht durchgerechnet'; break }
      n++; if (r.state === 'hilft') { tried.set(i, { state: 'hilft', fix, effect: said(r.out, i), after: r.out.after }); return }
      if (r.state === 'abwägen') trade ??= { state: 'abwägen', fix, effect: `Löst die Sperre, drückt aber das Layout: ${said(r.out, i)}`, after: r.out.after }
      first ||= said(r.out, i)
    }
    if (trade) tried.set(i, trade); else if (first) tried.set(i, { state: 'hilft nicht', fix: [], effect: `Durchgerechnet, hilft nicht: ${first}${n > 1 ? ` (${n} Wege geprüft)` : ''}` })
  }
  // erst die kurzen Rechnungen, dann das Neuanordnen
  const able = items.filter(i => i.fix.length && i.fix.every(s => RUN[s.tool]))
  for (const i of able) if (!places(i.fix)) own(i)
  for (const i of able) if (places(i.fix)) own(i)

  // Punkte ohne wirksamen Vorschlag: Auf einer schwachen Platine hilft oft nur, neu anzuordnen (Umriss bleibt)
  const stuck = items.filter(i => { const t = tried.get(i); return t ? t.state === 'hilft nicht' : !i.fix.length && /neu anordnen|versetzen/.test(i.note ?? '') })
  const solved = isGood(before) || [...tried.values()].some(t => t.state === 'hilft' && t.after && isGood(t.after))
  const lead = stuck.find(i => i.kind === 'sperre') ?? (solved ? undefined : stuck[0])
  if (lead) {
    const kept = heldParts(board, {}).kept, l: Step[][] = [{ fit: false }, ...(kept.length ? [{ all: true, fit: false }] : [])].map(args => [{ tool: 'auto_place', args }, { tool: 'route_all', args: {} }])
    let best: { fix: Step[]; out: Outcome; all: boolean } | undefined, open: Step[] | undefined
    for (const [k, fix] of l.entries()) {
      const r = run(fix, lead); if (!r) { open ??= fix; continue }
      if (r.state === 'hilft' && (!best || r.out.after!.score! > best.out.after!.score!)) best = { fix, out: r.out, all: k > 0 }
      if (best && isGood(best.out.after!)) break
    }
    const was = tried.get(lead)?.effect
    if (best) {
      tried.set(lead, { state: 'hilft', fix: best.fix, effect: said(best.out, lead), after: best.out.after })
      lead.note = `${was ? 'Der naheliegende Weg hilft nicht, neu' : 'Neu'} anordnen schon. Vorher snapshot save.${best.all ? ` Versetzt auch bewusst gesetzte Teile (${kept.slice(0, 8).join(', ')}${kept.length > 8 ? ' …' : ''}): erst den Nutzer fragen.` : ''}`
      for (const i of stuck) if (i !== lead && i.part && (best.out.after!.parts[i.part] ?? 0) > (before.parts[i.part] ?? 0)) { const t = tried.get(i); if (t) t.effect += `. Neu anordnen (Nr. ${lead.nr}) bessert auch diesen Teil: ${before.parts[i.part]} → ${best.out.after!.parts[i.part]}` }
    } else tried.set(lead, open ? { ...late0(open), effect: `${late0(open).effect}: neu anordnen${was ? `. ${was}` : ''}` } : { state: 'hilft nicht', fix: [], effect: `${was ?? 'Durchgerechnet, hilft nicht'}${was ? '. Auch neu anordnen hilft nicht' : ': neu anordnen'}` })
  }
  for (const [i, t] of tried) if (t.state === 'hilft' && t.after && resized(before, t.after)) i.note = `Ändert die Platinengröße, erst den Nutzer fragen (Gehäuse, Befestigung).${i.note ? ' ' + i.note : ''}`
  return items.map(i => ({ ...i, trial: tried.get(i) ?? (i.fix.length ? { state: 'offen', fix: i.fix, effect: 'nicht durchgerechnet' } : undefined) }))
}
