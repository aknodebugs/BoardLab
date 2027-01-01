// Nachweise für das Gutachten: was auf der Platine vorhanden ist und ob es sich hier beurteilen lässt. Grundsatz: Gelobt wird nur, was gemessen
// oder gerechnet ist. Je Thema gibt es drei Ausgänge – beurteilt gut, Mangel, nicht beurteilt mit Grund. Was da ist und zu keinem davon kam,
// steht in jedem Fall als „nicht beurteilt" da (topicsOf). Befunde der übrigen Prüfungen zu Anordnung, Verlegung, HF und Strom fließen ein.
import { netShown } from '../netNames'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import { isPin } from '../model'
import { segSeg } from '../edit/copper'
import { distToSegment, pointInPoly } from '../geom'
import { netStats } from '../checks'
import { fabOf, netRules } from '../rules'
import { DRC_LABEL, type DrcKind, type DrcResult, type Violation } from '../drc'
import { spacingFor } from '../calc/clearance'
import { isInner } from '../edit/layers'
import { trackLoads } from '../current/ampacity'
import { stageFlow } from '../design/spreadPaths'
import { antennaArea, isAntenna, isConnector, picoAntennaArea } from '../design/place'
import { converters } from '../design/switchNode'
import { analyzeEmc } from '../emc/analyze'
import { analyzeHotLoops, isSwitcher, LOOP_LIMITS } from '../emc/hotLoop'
import { planeCuts } from '../emc/planes'
import { netLeaf } from '../netNames'
import { partValue } from '../circuit/values'
import { antennaRules } from '../review/antenna'
import { ohmOf } from '../parts/resolve'
import { fetNets, isFet, prefix, type LimitCtx } from '../review/derating'
import type { Rule } from '../review/outcome'
import { rfPath } from '../review/rfPath'
import type { ValueCtx } from '../review/valueRules'
import { bottleneck } from '../current/bottleneck'
import { voltView } from '../safety/voltGap'
import { kelvin } from './kelvin'
import { designReview, type ReviewFinding } from '../review/review'
import { boxesMeet, clean, D, de, lerp, r2, segsByNet, type Box, type netInfo, type Spot } from './common'
import { RF_NAME } from './signals'

export type Topic = 'Versorgungswege' | 'Schaltschleifen' | 'Stützkondensatoren' | 'Quarz' | 'Antenne' | 'Messleitungen' | 'Wärme' | 'Stecker' | 'Masseflächen'
export const TOPICS: Topic[] = ['Versorgungswege', 'Schaltschleifen', 'Stützkondensatoren', 'Quarz', 'Antenne', 'Messleitungen', 'Wärme', 'Stecker', 'Masseflächen']
export type TopicState = 'gut' | 'mangel' | 'nicht beurteilt'
export interface TopicView { topic: Topic; state: TopicState; /** Nachweis, Mangel oder Grund */ text: string }

/** Was der Nachweis vom Gutachten braucht */
export interface EvidenceCtx {
  board: Board; c: LimitCtx; info: ReturnType<typeof netInfo>; box(f: Footprint): Box; name(n: number): string
  /** Ergebnis zu einem Thema: belegtes Lob oder Grund, warum es offen bleibt */
  say(t: Topic, state: 'gut' | 'nicht beurteilt', text: string): void
  point(p: { key: string; topic?: Topic; part: 'anordnung' | 'verlegung'; level: 'wichtig' | 'empfehlung' | 'hinweis'; weight: number; title: string; what: string; why: string; advice: string; spots: Spot[]; small?: string; /** schließt „sinnvoll" aus */ veto?: true }): void
}
const some = (l: string[], n = 4) => { const u = [...new Set(l)]; return u.length > n + 1 ? `${u.slice(0, n).join(', ')} und ${u.length - n} weitere` : u.length > 1 ? `${u.slice(0, -1).join(', ')} und ${u[u.length - 1]}` : u[0] ?? '' }
const mm = (v: number) => `${de(v, v < 10 ? 1 : 0)} mm`

// ================================================================ Befunde der übrigen Prüfungen
/** Maße, die der Fertiger vorgibt. Sie sagen etwas über Preis und Ausschuss, nichts über den Sinn von Anordnung und Verlegung */
const FAB_KINDS = new Set<DrcKind>(['clearance', 'width', 'via', 'ring', 'drill', 'holes', 'holeCu', 'edge', 'mask', 'paste', 'silk'])
/** … davon ohne elektrische Folge, auch weit unter dem Maß */
const SOFT_KINDS = new Set<DrcKind>(['mask', 'paste', 'silk'])
/** Netzklassen ab diesem Abstand (mm) meinen eine Spannung, nicht die Bequemlichkeit: mehr, als IPC-2221 bis 100 V verlangt. Darunter zählt ein Abstand erst unter TIGHT (Richtwerte) */
const HV_CLASS = 0.4, TIGHT = 0.13
/** Teile, deren Kupfer an die Kante gehört: Randstecker, Kontaktfinger, Module mit Halblöchern */
const EDGE_PART = /conn[-_]|sma|jack|plug|edge|finger|pcie|m\.?2[-_ ]|castell|stamp|halbloch|kantenkontakt/i

/** Ergebnis einer Zusammenspiel-Regel mit allen drei Ausgängen: Lob braucht den Nachweis „in Ordnung", den die Befundliste allein nicht trägt */
function outcome(x: EvidenceCtx, rule: Rule, what: RegExp): { fine: string[]; open: string[]; hit: Set<string> } {
  const open: ValueCtx['open'] = [], hit = new Set<string>(), r = rule({ limits: x.c, open, isEsd: () => false, add: (_s, k) => { hit.add(k) } })
  return { fine: r.fine, open: [...new Set(open.filter(o => what.test(o.what)).map(o => /^\w+\d+:/.test(o.why) ? o.why : `${o.ref}: ${o.why}`))], hit }
}
/** So nah beieinander (in der Draufsicht, mm) kann der Grat beim Fräsen oder Ritzen zwei Lagen an der Kante verbinden (Richtwert) */
const BURR = 1
/** Kupfer verschiedener Netze, das näher als reach an der Platinenkante liegt, als Strecken je Lage */
function edgeRuns(b: Board, reach: number): { net: number; layer: string; a: Vec2; b: Vec2 }[] {
  const out: { net: number; layer: string; a: Vec2; b: Vec2 }[] = [], rim = b.outline.flatMap(l => l.map((p, i) => ({ a: l[(i || l.length) - 1], b: p })))
  const add = (net: number, layer: string, p: Vec2, q: Vec2, r: number) => { const g = reach + r, x0 = Math.min(p.x, q.x) - g, x1 = Math.max(p.x, q.x) + g, y0 = Math.min(p.y, q.y) - g, y1 = Math.max(p.y, q.y) + g; if (rim.some(e => Math.max(e.a.x, e.b.x) >= x0 && Math.min(e.a.x, e.b.x) <= x1 && Math.max(e.a.y, e.b.y) >= y0 && Math.min(e.a.y, e.b.y) <= y1 && segSeg(p, q, e.a, e.b).d < g)) out.push({ net, layer, a: p, b: q }) }
  for (const z of b.zones) if (z.filled && z.net && z.layer.endsWith('.Cu')) z.polys.forEach((o, k) => { for (const l of [o, ...(z.holes?.[k] ?? [])]) for (let i = 0, j = l.length - 1; i < l.length; j = i++) add(z.net, z.layer, l[j], l[i], 0) })
  for (const t of b.tracks) if (t.net && t.layer.endsWith('.Cu')) add(t.net, t.layer, t.a, t.b, t.w / 2)
  return out
}
/** Abstand eines Punktes zur Platinenkante */
const edgeGap = (b: Board, p: Vec2) => { let d = Infinity; for (const l of b.outline) for (let i = 0, j = l.length - 1; i < l.length; j = i++) d = Math.min(d, distToSegment(p, l[j], l[i])); return d }
/** Körper dürfen sich im Platzbedarf leicht überlappen (Bestückungsreserve); ab hier stehen die Teile zu eng (mm, Richtwert) */
const OVERLAP = 0.5
/** Regeln der Entwurfsprüfung, die Kupfer und Lage beurteilen, nicht den Schaltplan */
const LAYOUT_RULES: [RegExp, Topic | undefined][] = [[/^antenna|^rf-/, 'Antenne'], [/^kelvin/, 'Messleitungen'], [/^bottleneck|^neck/, 'Versorgungswege'], [/^sensor-place/, 'Wärme'], [/-(layout|copper|place|loop|creepage)$/, undefined]]
const layoutRule = (r: string) => LAYOUT_RULES.find(([re]) => re.test(r))

/** Gibt die Zeile zur Fertigung zurück: Diese Maße zählen nicht zum Urteil, dürfen aber nicht untergehen. told: Verstöße, die schon an anderer Stelle stehen (Antennenfeld) */
export function otherChecks(x: EvidenceCtx, drc: DrcResult, told: ReadonlySet<Violation>): string {
  const { board, c, info } = x
  // Ohne Bahnen kann ein Verstoß nur an der Lage der Teile liegen
  const side = (l: Violation[]) => !board.tracks.length || l.every(v => v.kind === 'overlap') ? 'anordnung' as const : 'verlegung' as const
  // Elektrisch oder Fertigung? Elektrisch sind Kurzschluss, Netzspannung, Trennstrecke, eigener Abstand eines Bauteils, zu schmal für den Strom, ein Loch durch
  // Kupfer, Kupfer an der Kante, ein Abstand unter dem Maß für die Spannung und alles unter dem halben Fertigungsmaß.
  const nr = netRules(board, drc.rules), count = new Map<number, number>(); for (const r of nr) count.set(r.clearance, (count.get(r.clearance) ?? 0) + 1)
  const fab = fabOf(drc.rules, board), usual = Math.max(drc.fab.space, drc.rules.clearance, [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0)   // was die meisten Netze verlangen
  const known = voltView(c, info.ground)
  // Was die Spannung verlangt, hat die Regelprüfung schon gerechnet (electric). Ohne bekannte Spannung spricht nur die Netzklasse
  const live = (v: Violation) => !!v.nets && v.nets.some(n => !known.span(n)) && v.limit! > usual + 1e-6 && (v.limit! >= HV_CLASS || v.value! < TIGHT - 1e-6)
  /** Schirmlaschen und Schrauben: Ihr Ring trägt kein Signal */
  const lug = (f: Footprint, p: Pad) => !p.net || /^(SH\w*|MP\d*|MH?\d*|SHIELD\d*)$/i.test(p.num) || /screw|mount|schraub/i.test(`${f.ref} ${f.lib}`)
  const padAt = (v: Violation) => { for (const f of board.footprints) for (const p of f.pads) if (Math.hypot(p.at.x - v.at.x, p.at.y - v.at.y) < 1e-3) return { p, lug: lug(f, p) } }
  const half = (v: Violation) => {
    if (v.value === undefined || v.limit === undefined || v.kind === 'holes' && (!v.nets || v.nets[0] === v.nets[1]) || (v.kind === 'ring' || v.kind === 'drill') && padAt(v)?.lug || v.kind === 'via' && v.value < 0.01) return false   // Via ohne Bohrmaß: Angabe fehlt in der Datei
    if (v.nets && (v.kind === 'holeCu' && info.ground.has(v.nets[1]) || v.kind === 'clearance' && /Kupferzeichnung \(ohne Netz\)/.test(v.text))) return false   // Masse am Schraubloch und Zeichnungen ohne Netz
    const via = /^Via|Via im Pad/.test(v.text), min = v.kind === 'clearance' ? fab.space : v.kind === 'width' ? fab.track : v.kind === 'edge' ? fab.edge : v.kind === 'ring' ? via ? fab.viaRing : fab.pthRing : v.kind === 'via' ? /Bohrung/.test(v.text) ? fab.viaDrill : fab.viaDia : v.limit
    return v.value < Math.min(v.limit, min) / 2 + (v.kind === 'width' || v.kind === 'clearance' ? 1e-6 : -1e-6)
  }
  // Gewollt an der Kante: Randstecker, Halblöcher, Kantenmetallisierung und das Kupfer, das dort an ihren Pads hängt
  const rim = board.footprints.flatMap(f => f.pads.filter(p => p.net && (isConnector(f) || EDGE_PART.test(`${f.lib} ${f.value}`) || !!p.drill && p.type === 'thru' && edgeGap(board, p.at) < Math.max(p.drill.d, p.drill.w ?? 0) / 2)))
  const wanted = (net: number, at: Vec2) => rim.some(p => p.net === net && Math.hypot(p.at.x - at.x, p.at.y - at.y) <= Math.hypot(p.size.x, p.size.y) / 2 + 0.5)
  /** Massefläche bündig an der Kante: Nur ein Schönheitsfehler, solange dort auf keiner anderen Lage ein fremdes Netz ebenso ansteht. Sonst verbindet der Grat vom Trennen beide */
  let rims: ReturnType<typeof edgeRuns> | undefined
  const bared = (v: Violation) => {
    if (v.kind !== 'edge' || !v.nets || v.nets[0] !== v.nets[1] || !info.ground.has(v.nets[0]) || !/^Kupferfläche/.test(v.text)) return false
    rims ??= edgeRuns(board, fab.edge / 2)
    const own = rims.filter(q => q.net === v.nets![0] && q.layer === v.layer), other = rims.filter(q => !info.ground.has(q.net) && q.layer !== v.layer && !wanted(q.net, q.a))
    return !other.some(o => own.some(q => segSeg(q.a, q.b, o.a, o.b).d <= BURR))
  }
  const cut = (v: Violation) => {
    if (v.kind !== 'edge' || v.value === undefined || board.look?.edgePlating || v.value > 0.005 && !half(v)) return false
    if (v.refs) { const p = padAt(v)?.p; return v.value <= 0.005 && !!p?.net && !rim.includes(p) }
    return !!v.nets?.[0] && !wanted(v.nets[0], v.at)
  }
  const hurts = (v: Violation) => v.kind === 'volt' || (v.kind === 'edge' ? cut(v) : FAB_KINDS.has(v.kind) && !SOFT_KINDS.has(v.kind) && (half(v) || v.kind === 'clearance' && live(v)))
  const maker = (v: Violation) => (FAB_KINDS.has(v.kind) || v.kind === 'board' && v.severity === 'error') && v.electric === undefined && !hurts(v)
  const all = drc.violations.filter(v => v.kind !== 'open' && !told.has(v)), made = all.filter(maker), bad = made.filter(v => v.severity === 'error').length
  const other = all.filter(v => !made.includes(v)), hard = other.filter(v => (v.severity === 'error' && v.kind !== 'keepout' || hurts(v)) && !bared(v)), weak = other.filter(v => !hard.includes(v))
  const near = weak.filter(v => v.electric || v.kind === 'edge' || v.kind === 'overlap' && +(/überlappt um (\d+(?:,\d+)?) mm/.exec(v.text)?.[1] ?? '0').replace(',', '.') > OVERLAP || ['short', 'mains', 'keepout', 'outside'].includes(v.kind)), rest = weak.filter(v => !near.includes(v))
  const kinds = (l: Violation[]) => some([...new Set(l.map(v => v.kind))].map(k => `${DRC_LABEL[k]} (${l.filter(v => v.kind === k).length})`), 4)
  const spots = (l: Violation[]) => l.map((v): Spot => ({ at: v.at, refs: v.refs ?? [], layer: v.layer, value: 1, text: v.text }))
  if (hard.length) x.point({ key: 'regelfehler', part: side(hard), level: 'wichtig', weight: 9, spots: spots(hard), title: hard.length === 1 ? `Regelverstoß: ${DRC_LABEL[hard[0].kind]}` : `${hard.length} Regelverstöße`, what: `${kinds(hard)}. Zum Beispiel: ${hard[0].text}`, why: hard.some(v => v.kind === 'short') ? 'Zwei Netze berühren sich: So geht die Platine nicht.' : hard.every(cut) ? 'Beim Fräsen der Kante wird das Kupfer angeschnitten oder durchtrennt.' : 'So arbeitet die Platine nicht sicher, oder sie lässt sich nicht bestücken.', advice: 'Zuerst beheben, in der Reihenfolge der Regelprüfung im Schritt Layout. Danach erneut ansehen.', veto: true })
  if (near.length) x.point({ key: 'regelwarnung', part: side(near), level: 'empfehlung', weight: 6, spots: spots(near), title: near.length === 1 ? `Warnung der Regelprüfung: ${DRC_LABEL[near[0].kind]}` : `${near.length} Warnungen der Regelprüfung`, what: `${kinds(near)}. Zum Beispiel: ${near[0].text}`, why: near.every(v => v.kind === 'edge') ? 'Beim Trennen bleibt blankes Kupfer an der Kante, das ausfranst und Gehäuse oder Finger berührt. Bei Masse ist das meist harmlos.' : 'Ein Teil oder Kupfer steht, wo es nach den Vorgaben der Platine nicht hingehört, oder eine Engstelle führt viel Strom.', advice: 'Stellen im Schritt Layout ansehen: beheben oder mit Begründung freigeben.', ...(near.some(v => v.kind === 'mains' || v.kind === 'clearance' && v.electric) ? { veto: true as const } : {}) })
  if (rest.length) x.point({ key: 'regelrest', part: 'verlegung', level: 'hinweis', weight: 1, spots: spots(rest), title: 'Weitere Warnungen der Regelprüfung', small: `Regelprüfung: ${rest.length === 1 ? 'eine Warnung' : `${rest.length} Warnungen`} zu ${kinds(rest)}`, what: '', why: '', advice: '' })
  const cases = (drc.notes ?? []).filter(n => n.ref)
  if (cases.length) x.point({ key: 'gehaeuse-spannung', part: 'verlegung', level: 'hinweis', weight: 1, spots: cases.map(n => ({ at: n.at, refs: [n.ref!], value: 1, text: n.text })), title: 'Gehäuse selbst enger als für die Spannung nötig', small: `Gehäuse selbst enger als für die Spannung nötig (IPC-2221 Ausgabe A): ${some(cases.map(n => n.ref!), 4)}`, what: '', why: '', advice: '' })
  for (const n of drc.notes ?? []) if (!n.ref) x.point({ key: 'spannungsmass', part: 'verlegung', level: 'hinweis', weight: 1, spots: [{ at: n.at, refs: [], layer: n.layer, value: 1, text: n.text }], title: 'Abstand für die Spannung je nach Ausgabe der Norm zu knapp', small: n.text, what: '', why: '', advice: '' })

  const review = designReview(board), by = new Map<string, ReviewFinding[]>()
  for (const f of review) if (layoutRule(f.rule)) { const l = by.get(f.rule); if (l) l.push(f); else by.set(f.rule, [f]) }
  for (const [rule, l] of by) {
    const topic = layoutRule(rule)![1], bad = l.filter(f => !f.unknown && (f.severity === 'error' || f.severity === 'warn')), open = l.filter(f => f.unknown); if (rule === 'antenna-copper') continue
    if (bad.length) x.point({ key: rule, topic, part: 'verlegung', level: bad.some(f => f.severity === 'error') ? 'wichtig' : 'empfehlung', weight: 7, title: bad[0].title, what: bad.map(f => f.detail).slice(0, 2).join(' '), why: 'Das meldet die Entwurfsprüfung als Warnung oder Fehler.', advice: 'Im Reiter „Befunde“ stehen Grenze und Quelle; die Stelle dort beheben.', spots: bad.map(f => ({ at: f.at ?? board.footprints.find(p => p.ref === f.refs?.[0])?.at ?? { x: board.bbox.minX, y: board.bbox.minY }, refs: f.refs ?? [], value: 1, text: f.title })), veto: true })
    if (topic) for (const f of open.slice(0, 2)) x.say(topic, 'nicht beurteilt', f.title)
  }
  const plan = review.filter(f => !layoutRule(f.rule) && !f.unknown && (f.severity === 'error' || f.severity === 'warn'))
  if (plan.length) x.point({ key: 'schaltung', part: 'anordnung', level: 'hinweis', weight: 3, spots: [], title: 'Offene Warnungen zur Schaltung', small: `Die Schaltung beurteilt das Gutachten nicht. Dort ${plan.length === 1 ? 'steht eine Warnung' : `stehen ${plan.length} Warnungen`} unter „Befunde“, z. B. ${plan[0].title}`, what: '', why: '', advice: '' })
  const tally = [...new Set(made.map(v => v.kind))].map(k => `${DRC_LABEL[k]} ${made.filter(v => v.kind === k).length}`)
  return made.length ? `Fertigung: ${made.length === 1 ? 'eine Stelle' : `${made.length} Stellen`} gegen Profil ${drc.fab.name}${board.rules ? ' und Platinenregeln' : ''}, siehe Regelprüfung (${tally.join(', ')}${bad ? `; Fehler: ${bad}` : ', nur Warnungen'})` : ''
}

// ================================================================ Antenne
export function antennas(x: EvidenceCtx, drc: DrcResult): { here: boolean; told: Set<Violation> } {
  const told = new Set<Violation>()
  const { board, info, name } = x, mods = board.footprints.filter(f => !f.dnp && (isAntenna(f) || !!picoAntennaArea(f))), found: (ReturnType<typeof antennaRules>[number] & { unknown?: boolean })[] = antennaRules({ ...board, pourCutouts: [] })   // ohne eingetragene Verbote: Sonst überließe die Regel sie der Regelprüfung
  const rf = board.nets.flatMap((n, i) => i && n && !info.ground.has(i) && !info.rails.has(i) && RF_NAME.test(netLeaf(n)) && info.pads.has(i) ? [i] : [])
  for (const f of mods) {
    const own = found.filter(q => q.refs?.includes(f.ref) && q.refs[0] === f.ref), bad = own.find(q => !q.unknown), area = antennaArea(f) ?? picoAntennaArea(f)
    const ban = area ? drc.violations.filter(v => v.kind === 'keepout' && (pointInPoly(v.at.x, v.at.y, area) || area.some((p, i) => distToSegment(v.at, p, area[(i + 1) % area.length]) < 5))) : []
    for (const v of ban) told.add(v)
    if (bad || ban.length) {
      const waived = !ban.length && antennaRules(board).some(q => q.refs?.[0] === f.ref) && !designReview(board).some(q => q.rule === 'antenna-copper' && q.refs?.[0] === f.ref)
      if (waived) { x.say('Antenne', 'nicht beurteilt', `Kupfer im Antennenfeld von ${f.ref} ist freigegeben`); continue }
      x.point({ key: 'antenne', topic: 'Antenne', part: board.tracks.length ? 'verlegung' : 'anordnung', level: 'wichtig', weight: 8, title: `Kupfer oder Teile im Antennenfeld von ${f.ref}`, what: bad ? bad.detail : `${ban.length === 1 ? 'Eine Stelle' : `${ban.length} Stellen`} im gesperrten Feld der Antenne. Zum Beispiel: ${ban[0].text}`, why: 'Metall unter oder vor der Antenne verstimmt sie. Die Reichweite bricht ein, und das Modul braucht mehr Strom.', advice: 'Das Feld unter und vor der Antenne auf allen Lagen frei halten, auch von Masse. Am besten ragt die Antenne über die Kante.', spots: [{ at: bad?.at ?? ban[0]?.at ?? f.at, refs: [f.ref], value: 1, text: bad?.title ?? ban[0].text }], veto: true })
    } else if (own.length || !area) x.say('Antenne', 'nicht beurteilt', `Wo die Antenne auf ${f.ref} sitzt, ist am Footprint nicht zu erkennen`)
    else x.say('Antenne', 'gut', `Das Antennenfeld von ${f.ref} ist frei von Kupfer und Bauteilen.`)
  }
  // Wellenwiderstand: Die Entwurfsprüfung rechnet ihn bei bekanntem Funkbaustein, sonst bleibt er offen
  const w = outcome(x, rfPath, /^Wellenwiderstand/)
  if (w.fine.length && !w.open.length && !w.hit.has('rf-width') && !w.hit.has('rf-value')) x.say('Antenne', 'gut', `Die HF-Leitung an ${some(w.fine, 3)} passt zu 50 Ω, soweit ihre Länge zählt.`)
  else for (const t of w.open.slice(0, 2)) x.say('Antenne', 'nicht beurteilt', t)
  if (rf.length && !w.fine.length && !w.open.length && !w.hit.has('rf-width')) x.say('Antenne', 'nicht beurteilt', `Wellenwiderstand der HF-Leitung${rf.length > 1 ? 'en' : ''} ${some(rf.map(name), 3)}: nicht gerechnet, der Funkbaustein ist nicht hinterlegt`)
  return { here: mods.length > 0 || rf.length > 0 || w.fine.length + w.open.length + w.hit.size > 0, told }
}

// ================================================================ Schaltknoten und Schaltschleifen
/** Pins, die eine Speicherdrossel treiben: Schaltregler, Auf-/Abwärtswandler (L1/L2) und Klasse-D-Endstufen (OUTPR …) */
const SW_PIN = /^(\w{0,4}SW|LX?|PH|VSW|PHASE|HS)\d?[AB]?$|^OUT[LRPNAB]{1,2}\d?$/i
export interface Switching { /** Netze, die hart schalten */ nets: Set<number>; coils: Set<Footprint>; /** Halbbrücken: beide Transistoren und der Knoten */ bridges: { net: number; hi: Footprint; lo: Footprint }[] }
export function switching(x: EvidenceCtx): Switching {
  const { board, c, info } = x, nets = new Set<number>(), coils = new Set<Footprint>(), bridges: Switching['bridges'] = []
  for (const v of converters(board)) { nets.add(v.sw); coils.add(v.coil) }
  // Halbbrücke: Source des oberen am Drain des unteren Transistors, oder beide Drains zusammen (P- und N-Kanal) zwischen Schiene und Masse
  const at = new Map<number, { f: Footprint; s?: number; d?: number }[]>()
  for (const f of c.parts) if (isFet(c, f)) { const role = c.roles(f), of = (re: RegExp) => f.pads.find(p => p.net > 0 && re.test(role.get(p.num) ?? ''))?.net, e = { f, s: of(/^S(OURCE)?\d?$/i), d: of(/^D(RAIN)?\d?$/i) }; for (const n of new Set([e.s, e.d])) if (n && !info.ground.has(n)) at.set(n, [...at.get(n) ?? [], e]) }
  for (const [n, l] of at) {
    const lo = l.find(e => e.d === n && e.s !== undefined && e.s !== n), hi = l.find(e => e.f !== lo?.f && (e.s === n && e.d !== undefined && e.d !== n && e.d !== lo?.s || e.d === n && e.s !== undefined && info.rails.has(e.s) && !!lo && info.ground.has(lo.s!)))
    if (hi && lo) { bridges.push({ net: n, hi: hi.f, lo: lo.f }); nets.add(n) }
  }
  for (const f of c.parts) {
    if (prefix(f) !== 'L' || f.pads.filter(isPin).length !== 2) continue
    const h = partValue(f, 'H').value?.v, z = x.box(f); if (h !== undefined ? h < 4e-7 : Math.max(z[2] - z[0], z[3] - z[1]) < 3) continue
    for (const p of f.pads) if (p.net > 0 && !info.ground.has(p.net) && (nets.has(p.net) || !info.rails.has(p.net) && c.on(p.net).some(q => q.f !== f && (c.isIC(q.f) && (SW_PIN.test(c.roles(q.f).get(q.pad.num) ?? '') || isSwitcher(q.f)))))) { nets.add(p.net); coils.add(f) }
  }
  for (const f of c.parts) if (c.isIC(f)) for (const [num, r] of c.roles(f)) if (SW_PIN.test(r)) { const n = f.pads.find(p => p.num === num)?.net ?? 0; if (n > 0 && !info.ground.has(n) && !info.rails.has(n) && [...coils].some(k => k.pads.some(p => p.net === n))) nets.add(n) }
  return { nets, coils, bridges }
}
/** Controller und Funkbausteine mit eigenem kleinen Schaltregler */
const CHIP = /STM32|NRF5\d|SX12[678]\d|LLCC68|CC[12]\d{3}|EFR32|RP2350|RP235|SAM[DLE]\d|GD32|ESP32|LR11\d\d/i
/** power: Es gibt einen Leistungsteil, also mehr als den kleinen Wandler in einem Controller oder Funkbaustein */
export function loops(x: EvidenceCtx, S: Switching): { here: boolean; power: boolean } {
  const { board, c } = x, all = analyzeHotLoops(board).loops, ok = all.filter(l => l.status === 'ok'), told = new Set<string>(all.flatMap(l => [l.ref, ...l.parts.map(p => p.ref)]))
  for (const l of all) if (l.status !== 'ok') x.say('Schaltschleifen', 'nicht beurteilt', `${l.ref}: ${l.why ?? 'nicht bestimmbar'}`)
  const regs = board.footprints.filter(f => !f.dnp && (isSwitcher(f) || converters(board).some(v => v.ic === f)) && !told.has(f.ref))
  if (regs.length) x.say('Schaltschleifen', 'nicht beurteilt', `${some(regs.map(f => f.ref))}: Eingangskondensator, Schalter oder Diode nicht gefunden; die Pinnamen im Schaltplansymbol müssen sie erkennen lassen (VIN, SW, GND)`)
  const free = S.bridges.filter(b => !told.has(b.hi.ref) && !told.has(b.lo.ref))
  if (free.length) x.say('Schaltschleifen', 'nicht beurteilt', `${free.length === 1 ? 'Halbbrücke' : 'Halbbrücken'} ${some(free.map(b => `${b.hi.ref}/${b.lo.ref}`), 3)}: Die Fläche dieser Schleifen wird hier nicht gerechnet`)
  const driven = new Map<string, string[]>()
  for (const f of S.coils) { if (told.has(f.ref) || free.some(b => f.pads.some(p => p.net === b.net))) continue; const ic = f.pads.flatMap(p => p.net > 0 ? c.on(p.net) : []).find(q => c.isIC(q.f) && SW_PIN.test(c.roles(q.f).get(q.pad.num) ?? ''))?.f ?? f.pads.flatMap(p => p.net > 0 ? c.on(p.net) : []).find(q => c.isIC(q.f))?.f, k = ic?.ref ?? ''; if (told.has(k) || regs.some(r => r.ref === k)) continue; driven.set(k, [...driven.get(k) ?? [], f.ref]) }
  for (const [ic, l] of driven) x.say('Schaltschleifen', 'nicht beurteilt', `${ic ? `${ic} schaltet über ${some(l, 3)}` : `${some(l, 3)} an einem Schaltknoten`}: Die Fläche dieser Schleife wird hier nicht gerechnet`)
  if (ok.length && ok.every(l => l.area <= LOOP_LIMITS.ok && l.level !== 'warn')) x.say('Schaltschleifen', 'gut', `Schaltregler ${some(ok.map(l => l.ref))}: Die Schaltschleife ist ${ok.every(l => l.area <= LOOP_LIMITS.good) ? 'kompakt' : 'brauchbar'} (${de(Math.max(...ok.map(l => l.area)), 0)} mm², üblich bis ${LOOP_LIMITS.ok} mm²).`)
  else for (const l of ok.filter(l => l.area <= LOOP_LIMITS.ok && l.level === 'warn')) x.point({ key: 'schleife-hinweis', topic: 'Schaltschleifen', part: 'anordnung', level: 'hinweis', weight: 3, spots: [{ at: l.poly[0] ?? { x: 0, y: 0 }, refs: l.parts.map(p => p.ref), value: r2(l.area, 0), text: l.ref }], title: `Schaltschleife von ${l.ref}`, small: `Schaltschleife von ${l.ref}: ${l.hints[0] ?? `${de(l.area, 0)} mm²`}`, what: '', why: '', advice: '' })
  const power = all.length + regs.length + S.bridges.length > 0 || [...driven.keys()].some(k => { const f = board.footprints.find(p => p.ref === k); return !f || !CHIP.test(c.text(f)) })
  return { here: power || S.coils.size > 0 || c.parts.some(f => c.isIC(f) && isSwitcher(f)), power }
}

// ================================================================ Messleitungen
/** Chip-Select, Freigabe, Gate und USB-C-CC sind keine Messleitungen, auch wenn ein Teiler daran sitzt */
const NO_MEASURE = /(^|[_-])(N?EN\d*|ENABLE|GATE\w*|CC\d?|N?RST|RESET|BOOT\w*|N?CS|TCXO\w*|XI|XO|OSC\w*|MODE|SHDN)$/i
const MEASURE_PIN = /^(V?FB\d?|A?IN\d?[+PN-]?|AIN\w*|IN[+-]|INP|INN|V?SENSE\w*|[+-]?SENSE\w*|I?SNS\w*|CS[PN+-]|ISEN\w*|VIN[PN+-]|[IV]\d[PN]|[IV][ABC][PN]|ADC\w*|V?REF)$/i
const MEASURE_NET = /(^|[_-])(A(IN|DC)\d*|V?SENSE|I?SNS|ISENSE|IMEAS|VMEAS|MEAS|MESS\w*|SHUNT|NTC\w*|PT100\w*|TC\d?[PN+-]?|FB\d?|VREF)([_-]?\w{0,3})?$/i
/** Baustein, der eine kleine Spannung misst oder verstärkt */
const ANALOG = /\b(ADS1\d\d\d|HX711|ATM90E|ADE\d{4}|CS5\d{3}|MCP3[2-6]\d\d|AD7\d{3}|AD8\d{3}|NAU7802|LTC24|MAX318|MAX6675|INA\d{2,3}|OPA\d{3,4}|TL0[78]\d|NE5532|LM358|LM324|LMV?3\d\d|MCP60\d|TLV\d{4}|LM393)/i
/** Abstand und Länge, ab denen ein Schaltknoten neben einer Messleitung stört (mm, Richtwert): In 0,5 mm Abstand koppelt eine 24-V-Flanke auf 3 mm Länge rund 0,1 pF ein */
export const COUPLE = { gap: 0.5, len: 3 }
export interface Measure { nets: Map<number, string>; /** Netze dicht am Schaltknoten */ near: Set<number> }
export function measureLines(x: EvidenceCtx, S: Switching): Measure {
  const { board, c, info, name, box } = x, nets = new Map<number, string>(), near = new Set<number>()
  const fit = (n: number) => n > 0 && !NO_MEASURE.test(netLeaf(board.nets[n])) && !info.ground.has(n) && !info.rails.has(n) && !S.nets.has(n) && !c.gnd(n)
  for (const f of c.parts) if (c.isIC(f) && !isConnector(f)) {
    const analog = ANALOG.test(c.text(f)), roles = c.roles(f)
    for (const p of f.pads) if (fit(p.net) && (/^V?FB\d?$/i.test(roles.get(p.num) ?? '') || analog && MEASURE_PIN.test(roles.get(p.num) ?? ''))) nets.set(p.net, f.ref)
  }
  for (const [n, l] of info.pads) if (fit(n) && !nets.has(n) && MEASURE_NET.test(netLeaf(board.nets[n]))) nets.set(n, l.find(q => c.isIC(q.f))?.f.ref ?? l.find(q => isConnector(q.f))?.f.ref ?? l[0].f.ref)
  // Mitte eines Spannungsteilers von einer Schiene nach Masse, hochohmig, an einem Baustein
  for (const [n, l] of info.pads) if (fit(n) && !nets.has(n) && l.some(q => c.isIC(q.f) && !/^(N?EN\d?|SHDN|N?RST|BOOT\d?|MODE|CC\d?|ON|OFF|ILIM|PG)$/i.test(c.roles(q.f).get(q.p.num) ?? ''))) { const to = l.filter(q => prefix(q.f) === 'R' && q.f.pads.length === 2).map(q => q.f.pads.find(p => p !== q.p)!.net); if (to.some(m => info.ground.has(m)) && to.some(m => info.rails.has(m) || (c.v(m) ?? 0) > 0 && !info.ground.has(m))) nets.set(n, l.find(q => c.isIC(q.f))!.f.ref) }
  if (!nets.size) return { nets, near }
  const k = outcome(x, kelvin, /^Messabgriff/); if (!k.hit.has('kelvin')) { if (k.fine.length) x.say('Messleitungen', 'gut', `Die Messung an ${some(k.fine)} greift am Pad des Messwiderstands ab.`); if (k.open.length) x.say('Messleitungen', 'nicht beurteilt', k.open[0]) }
  const segs = segsByNet(board), routed = [...nets.keys()].filter(n => segs.has(n)); if (!routed.length) { if (board.tracks.length) x.say('Messleitungen', 'nicht beurteilt', `${some([...nets.keys()].map(name))} ${nets.size === 1 ? 'ist' : 'sind'} nicht verlegt`); return { nets, near } }
  if (!S.nets.size) { x.say('Messleitungen', 'nicht beurteilt', `${some(routed.map(name))}: Einkopplung aus schnellen Digitalleitungen wird hier nicht gerechnet`); return { nets, near } }
  const hot = [...S.nets].flatMap(n => (segs.get(n) ?? []).map(s => ({ ...s, n }))), areas = board.zones.filter(z => z.filled && S.nets.has(z.net)), pads = [...S.nets].flatMap(n => (info.pads.get(n) ?? []).map(q => ({ q, r: Math.max(q.p.size.x, q.p.size.y) / 2, n }))), hits: Spot[] = []; let least = Infinity
  if (!hot.length && !areas.length) { x.say('Messleitungen', 'nicht beurteilt', 'Der Schaltknoten ist nicht verlegt'); return { nets, near } }
  const plate = (l: string) => board.zones.some(z => z.layer === l && z.filled && info.ground.has(z.net)), order = board.copperLayers
  /** Lagen, zwischen denen keine Massefläche liegt: dieselbe und die unmittelbar benachbarte */
  const sees = (a: string, b: string) => a === b || Math.abs(order.indexOf(a) - order.indexOf(b)) === 1 && !plate(a) && !plate(b)
  for (const n of routed) {
    let len = 0, best = Infinity, at: Vec2 | undefined, by = '', coil = 0
    const own = info.pads.get(n) ?? []
    for (const s of segs.get(n)!) {
      const k = Math.max(1, Math.ceil(s.len / 0.25))
      for (let i = 0; i < k; i++) {
        const p = lerp(s.a, s.b, (i + 0.5) / k); if (own.some(q => D(q.p.at, p) < 0.5 + Math.max(q.p.size.x, q.p.size.y) / 2)) continue   // Am Bauteil selbst gibt das Gehäuse den Abstand vor
        let d = Infinity, w = ''
        for (const h of hot) if (sees(h.layer, s.layer)) { const e = distToSegment(p, h.a, h.b) - (s.w + h.w) / 2; if (e < d) { d = e; w = name(h.n) } }
        for (const z of areas) if (sees(z.layer, s.layer)) for (const poly of z.polys) { if (pointInPoly(p.x, p.y, poly)) { d = 0; w = name(z.net) } else for (let j = 0; j < poly.length && d > 0; j++) { const e = distToSegment(p, poly[j], poly[(j + 1) % poly.length]) - s.w / 2; if (e < d) { d = e; w = name(z.net) } } }
        for (const q of pads) if (q.q.layers.has(s.layer)) { const e = D(p, q.q.p.at) - q.r - s.w / 2; if (e < d) { d = e; w = name(q.n) } }
        for (const f of S.coils) if (order[f.side === 'bottom' ? order.length - 1 : 0] === s.layer && boxesMeet(box(f), [p.x, p.y, p.x, p.y])) { if (d >= COUPLE.gap) coil += s.len / k; d = 0; w = f.ref }
        d = Math.max(0, d); least = Math.min(least, d); if (d < COUPLE.gap) { len += s.len / k; if (d < best) { best = d; at = p; by = w } }
      }
    }
    if (len >= COUPLE.len && at) { near.add(n); hits.push({ at, refs: [nets.get(n)!], net: name(n), value: r2(len - coil, 1), text: `${name(n)} (${nets.get(n)}) läuft ${mm(len)} weit ${coil > len / 2 ? `unter der Spule` : best < 0.05 ? 'an' : `nur ${de(best, 2)} mm neben`} ${by}` }) }
  }
  hits.sort((a, b) => b.value - a.value)
  if (hits.length) x.point({ key: 'messleitung', topic: 'Messleitungen', part: 'verlegung', level: hits[0].value >= 2 * COUPLE.len ? 'wichtig' : 'empfehlung', weight: 7, spots: hits, title: `Messleitung ${some(hits.map(s => s.net!), 2)} dicht an Schaltknoten oder Spule`, what: `${hits.slice(0, 3).map(s => s.text).join(', ')}.`, why: 'Der Schaltknoten springt bei jedem Takt um die volle Eingangsspannung. Auf einer hochohmigen Leitung daneben steht dieser Sprung im Messwert.', advice: 'Die Leitung auf die andere Seite des Reglers oder unter eine durchgehende Massefläche legen, erst weit weg vom Schaltknoten und von der Spule zum Messbaustein führen.' })
  else x.say('Messleitungen', 'gut', `${routed.length === 1 ? `Die Messleitung ${name(routed[0])} hält` : `${routed.length === 2 ? 'Beide' : `Die ${routed.length}`} Messleitungen halten`} Abstand zu den Schaltknoten (${least < 20 ? `kleinster ${mm(least)}` : 'über 20 mm'}).`)
  const dry = [...nets.keys()].filter(n => !segs.has(n)); if (dry.length && routed.length) x.say('Messleitungen', 'nicht beurteilt', `${some(dry.map(name))}: ohne Leiterbahn`)
  return { nets, near }
}

// ================================================================ Versorgungswege
/** Unter dieser Reserve ist eine Bahn gerade noch ausreichend (Richtwert) */
const RESERVE = 1.2
/** Gibt die Netze zurück, die ihren Strom nicht tragen. fed: Schienen, an denen Bausteine ihren Stützkondensator haben, auch wenn der Name keine Spannung verrät (P12, N12) */
export function supplyPaths(x: EvidenceCtx, S: Switching, fed: string[]): Set<string> {
  const { board, info, name } = x, all = new Set([...info.rails, ...board.nets.flatMap((_, i) => i && fed.includes(netShown(board, i)) ? [i] : [])]), loads = trackLoads(board, 10, undefined, stageFlow(board)?.flows), known = new Map(loads.map(l => [l.net, l]))
  const weak = loads.filter(l => l.level === 'weak' || l.weakVias.length), names = new Set(weak.map(l => netShown(board, l.net)))
  if (weak.length) x.point({
    key: 'strom', topic: 'Versorgungswege', part: 'verlegung', level: weak.some(l => l.level === 'weak' || !l.viaSoft) ? 'wichtig' : 'empfehlung', weight: 8, title: `${some(weak.map(l => netShown(board, l.net)), 3)} trägt den eingetragenen Strom nicht`.replace(/^(.* und .*) trägt/, '$1 tragen'),
    what: `${weak.slice(0, 3).map(l => l.level === 'weak' ? `${netShown(board, l.net)}: ${de(l.minWidth, 2)} mm Breite tragen ${de(l.minCap, 1)} A, gebraucht werden ${de(l.current, 1)} A` : `${netShown(board, l.net)}: zu wenige Vias für ${de(l.current, 1)} A`).join('; ')} (IPC-2221, 10 K Erwärmung).`,
    why: 'Die Bahn wird heiß, im schlimmsten Fall löst sie sich ab oder brennt durch. Vorher fällt schon Spannung ab.', advice: 'Als Fläche oder deutlich breiter führen und jeden Lagenwechsel mit mehreren Vias.', veto: true,
    spots: weak.map(l => { const t = board.tracks[l.weak[0]], v = board.vias[l.weakVias[0]]; return { at: t ? { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 } : v?.at ?? { x: board.bbox.minX, y: board.bbox.minY }, refs: [], net: netShown(board, l.net), layer: t?.layer, value: l.current, text: `${netShown(board, l.net)}: ${de(l.current, 1)} A` } })
  })
  const rails = [...all].filter(n => !S.nets.has(n) && (info.pads.get(n)?.length ?? 0) >= 2), fine = loads.filter(l => all.has(l.net) && !weak.includes(l) && Number.isFinite(l.minCap) && l.minCap / l.current >= RESERVE), flat = loads.filter(l => all.has(l.net) && !weak.includes(l) && !Number.isFinite(l.minCap)), tight = loads.filter(l => all.has(l.net) && !weak.includes(l) && !fine.includes(l) && !flat.includes(l))
  if (fine.length) x.say('Versorgungswege', 'gut', `${fine.slice(0, 3).map(l => `${netShown(board, l.net)} trägt ${de(l.current, 1)} A mit ${de(l.minCap / l.current, 1)}-facher Reserve`).join(', ')} (IPC-2221, 10 K Erwärmung).`)
  if (tight.length) x.say('Versorgungswege', 'nicht beurteilt', `${some(tight.map(l => netShown(board, l.net)))}: gerade ausreichend, ohne Reserve oder mit offenen Vias`)
  if (flat.length) x.say('Versorgungswege', 'nicht beurteilt', `${some(flat.map(l => netShown(board, l.net)))}: liegt als Fläche, ihre Belastbarkeit rechnet „Strom & Wärme“`)
  const neck = outcome(x, bottleneck, /^Engstellen/); if (neck.open.length && S.nets.size) x.say('Versorgungswege', 'nicht beurteilt', `Engste Stellen zwischen Leistungsteilen: ${neck.open[0].replace(/^\w+: /, '')}`)
  const blind = rails.filter(n => !known.has(n)); if (!blind.length) return names
  const thin = netStats(board).filter(s => blind.includes(s.net) && s.weak && !info.plane.has(s.net)).sort((a, b) => a.maxCurrent - b.maxCurrent)[0]
  x.say('Versorgungswege', 'nicht beurteilt', `Strom nicht bekannt bei ${some(blind.map(name)).replace('weitere', 'weiteren')}${thin ? ` (${netShown(board, thin.net)} trägt an der schmalsten Stelle, ${de(thin.weak!.w, 2)} mm, etwa ${de(thin.maxCurrent, 1)} A)` : ''}; eintragen im Schritt „Layout“ unter „Strom je Leiterbahn“`)
  return names
}

// ================================================================ Masseflächen
/** Anteil der Signallänge ohne Masse darunter oder daneben: bis hier gut, ab hier ein Hinweis (Richtwerte) */
const BARE = { good: 0.15, bad: 0.4 }
export function groundPlanes(x: EvidenceCtx): void {
  const { board, info } = x, pc = planeCuts(board); if (pc.planes.length) return   // Innenlagen beurteilt das Gutachten an den Bahnen darin
  const zones = board.zones.filter(z => z.filled && !z.tear && info.ground.has(z.net)); if (!board.tracks.length) return
  if (!zones.length) { x.say('Masseflächen', 'nicht beurteilt', board.pours?.some(p => info.ground.has(p.net)) ? 'Die Masseflächen sind nicht gefüllt' : 'Es gibt keine Massefläche; ob Leitungen als Rückweg genügen, wird hier nicht gerechnet'); return }
  const emc = board.tracks.length <= 20000 ? analyzeEmc(board) : null, l = emc?.nets.reduce((s, n) => s + n.length, 0) ?? 0; if (!emc || l < 20) { x.say('Masseflächen', 'nicht beurteilt', 'Rückstromweg nicht gerechnet'); return }
  const bare = emc.nets.reduce((s, n) => s + n.unref, 0) / l
  if (bare <= BARE.good) x.say('Masseflächen', 'gut', `Unter oder über ${de(100 * (1 - bare), 0)} % der Signallänge liegt Masse.`)
  else if (bare >= BARE.bad) x.point({ key: 'rueckweg', topic: 'Masseflächen', part: 'verlegung', level: 'hinweis', weight: 3, spots: [], title: 'Viele Leitungen ohne Masse darunter', small: `Nur unter ${de(100 * (1 - bare), 0)} % der Signallänge liegt Masse. Bei langsamen Signalen geht das, schnelle brauchen sie`, what: '', why: '', advice: '' })
  else x.say('Masseflächen', 'nicht beurteilt', `Unter ${de(100 * bare, 0)} % der Signallänge fehlt Masse; ob das stört, hängt von den Signalen ab`)
}
