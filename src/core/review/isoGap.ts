// Trennstrecke von selbst: Zwei Massen, die nur über Optokoppler, Digitalisolator oder isolierten Wandler verbunden sind. Das Kupfer beider Seiten darf nirgends
// enger liegen als die Anschlüsse dieser Bausteine; sonst ist die Trennung der Bausteine wertlos. Ohne echten Isolator (Signal- und Leistungsmasse) still.
import { isPin, type Board, type Footprint, type Vec2 } from '../model'
import { distToSegment, padOutline } from '../geom'
import { ohmOf } from '../parts/resolve'
import { analyzeCopper, type Copper } from '../edit/copper'
import { prefix } from './derating'
import { de, tools, type ValueCtx } from './valueRules'

/** Wie viel Abstand nötig ist, hängt an der Spannung zwischen den Massen, und die kennt niemand von selbst. Unter einem Viertel des Padabstands ist die Lücke aber
 *  keine Absicht mehr, unter der Hälfte fällt sie auf; dazwischen bleibt der Punkt offen (Richtwerte) */
const HARD = 0.25, SOFT = 0.5
/** Isolierende Bausteine nach Name; Gehäuse mit weitem Reihenabstand allein genügt nicht */
const ISO = /(?<![A-Z])(ISO[17]\d{3}|ISO[UW]\d|ADU[MA]\d|SI8[4-9]\d\d|MAX14\d{3}|ACPL|HCPL|HCNR|HCNW|IL[37]\d\d|NSI\d|CA-IS\d|[46]N\d\d(?!\d)|MOC3\d{3}|TLP\d|PC8\d7|PC817|EL(817|357|3063)|LTV-?\d|VO\d{3}|TCMT|SFH6\d|FOD\d|AMC1\d{3}|ACS7\d\d|UCC21\d{3}|UCC5\d{3}|SI823\d|1ED\d|2ED\d|ADM[23]\d{3}E?|LTM2\d{3})|OPTO|B0[35]\d\dS|B[01]\d\d\dS|IB\d{4}|WRB|URB|(?<![A-Z])[A-Z]{1,3}\d{4}[A-Z]{1,3}-?\d(\.\d+)?W|HLK-|TMA\d{4}|ROE-|RECOM|ISOLAT(ED|OR)/

/** Gemessene Paare je Kupferstand: Das Kupfer ändert sich nur, wenn eine dieser Listen neu entsteht */
const kept = new WeakMap<Board['tracks'], { b: Board; pairs: Map<string, Copper> }>()
function copperOf(board: Board, k: string, run: () => Copper): Copper {
  let e = kept.get(board.tracks); if (!e || e.b.zones !== board.zones || e.b.vias !== board.vias || e.b.footprints !== board.footprints || e.b.nets !== board.nets) kept.set(board.tracks, e = { b: board, pairs: new Map() })
  const had = e.pairs.get(k); if (had) return had; const r = run(); e.pairs.set(k, r); return r
}

export function isoGap(x: ValueCtx): void {
  const { limits: c, add, open } = x, board = c.board, { text, names } = tools(c)
  const grounds = board.nets.map((_, n) => n).filter(n => n > 0 && c.gnd(n) && c.on(n).length); if (grounds.length < 2) return
  const isol = c.parts.filter(f => ISO.test(`${text(f)} ${f.lib}`.toUpperCase()) && f.pads.filter(isPin).length >= 4); if (!isol.length) return
  // Massen über Widerstand bis 100 Ω, Ferrit, Spule oder Brücke gehören zusammen. Ein größerer Widerstand (Ableitung statischer Ladung) trennt weiter
  const up = new Map<number, number>(), root = (n: number): number => { while (up.has(n)) n = up.get(n)!; return n }
  for (const f of c.parts) { const n = c.nets(f); if (n.length === 2 && n.every(q => grounds.includes(q)) && (/^(FB|L|NT|JP|SB)$/.test(prefix(f)) || /^R/.test(prefix(f)) && (ohmOf(f) ?? 0) <= 100)) { const a = root(n[0]), b = root(n[1]); if (a !== b) up.set(a, b) } }
  if (new Set(grounds.map(root)).size < 2) return
  // Seite eines Netzes: von der Masse aus über Bauteile, die nur eine Masse berühren. Isolatoren selbst tragen nicht weiter
  const side = new Map<number, number>(grounds.map(g => [g, root(g)])), skip = new Set(isol)
  for (let more = true; more;) { more = false; for (const f of c.parts) { if (skip.has(f)) continue; const n = c.nets(f), s = new Set(n.flatMap(q => side.has(q) ? [side.get(q)!] : [])); if (s.size !== 1 || !(n.some(q => grounds.includes(q)) || n.length <= 2)) continue; for (const q of n) if (!side.has(q)) { side.set(q, [...s][0]); more = true } } }
  const across = (f: Footprint) => new Set(c.nets(f).flatMap(n => side.has(n) ? [side.get(n)!] : [])).size > 1, key = (a: number, b: number) => a < b ? `${a}|${b}` : `${b}|${a}`
  // Andere Bauteile über der Trennung (Y-Kondensator, Entladewiderstand, Varistor) gehören zum Entwurf; Übertrager und Relais ebenso
  const other = c.parts.filter(f => !skip.has(f) && across(f)), solid = other.filter(f => c.isIC(f) || c.nets(f).length > 2 && !/^(T|TR|K|J|P|CN|X|SW)$/.test(prefix(f)))
  const pairs = new Map<string, { gap: number; by: Footprint[] }>()
  for (const f of isol) {
    if (!across(f)) continue; const pads = f.pads.filter(p => p.net && side.has(p.net)).map(p => ({ s: side.get(p.net)!, o: padOutline(p, 0) }))
    for (const a of pads) for (const b of pads) if (a.s < b.s) { const k = key(a.s, b.s), d = edge(a.o, b.o), e = pairs.get(k); if (!e) pairs.set(k, { gap: d, by: [f] }); else { e.gap = Math.min(e.gap, d); if (!e.by.includes(f)) e.by.push(f) } }
  }
  for (const [k, e] of pairs) {
    const [a, b] = k.split('|').map(Number), an = c.name(grounds.find(g => root(g) === a)!), bn = c.name(grounds.find(g => root(g) === b)!)
    const mixed = solid.filter(f => { const s = new Set(c.nets(f).flatMap(n => side.has(n) ? [side.get(n)!] : [])); return s.has(a) && s.has(b) })
    if (mixed.length) { open.push({ what: `Trennstrecke ${an} zu ${bn}`, why: `${names(mixed.slice(0, 3))} liegt an beiden Seiten und ist nicht als Isolator bekannt`, ref: mixed[0].ref }); continue }
    // Kupfer beider Seiten; die Pads der Bauteile, die über der Trennung sitzen, zählen nicht
    const bridge = new Set([...isol, ...other].map(f => f.ref)), cu = copperOf(board, `${k}|${e.gap}|${[...side].join(';')}`, () => analyzeCopper(board, SOFT * e.gap, false, undefined, false, (p, q) => { const s = side.get(p.net), t = side.get(q.net); return s !== undefined && t !== undefined && s !== t && key(s, t) === k })), own = (i: number) => { const o = cu.owners[i]; return o.kind === 'pad' && bridge.has(board.footprints[o.i]?.ref) }
    const near = cu.pairs.filter(p => { const s = side.get(cu.owners[p.a].net), t = side.get(cu.owners[p.b].net); return s !== undefined && t !== undefined && s !== t && key(s, t) === k && !(own(p.a) && own(p.b)) }).sort((p, q) => p.gap - q.gap)[0]
    if (!near) { open.push({ what: `Trennstrecke ${an} zu ${bn}`, why: `mindestens ${de(SOFT * e.gap, 1)} mm im Kupfer, ${de(e.gap, 1)} mm an ${names(e.by.slice(0, 3))}; ob das reicht, hängt an der Spannung zwischen den Massen`, ref: e.by[0].ref }); continue }
    const nn = (i: number) => c.name(cu.owners[i].net), bad = near.gap < HARD * e.gap
    add(bad ? 'warn' : 'info', 'iso-gap', `Trennung ${an} zu ${bn}: Kupfer nur ${de(near.gap, 2)} mm auseinander, ${names(e.by.slice(0, 3))} hat ${de(e.gap, 1)} mm`, `${nn(near.a)} und ${nn(near.b)} kommen sich bei x ${de(near.at.x, 1)}, y ${de(near.at.y, 1)} auf ${board.copperLayers[near.layer] ?? ''} auf ${de(near.gap, 2)} mm nahe. Die beiden Massen sind sonst nur über ${names(e.by.slice(0, 5))} verbunden, deren Anschlüsse ${de(e.gap, 1)} mm auseinander liegen. So bestimmt die Leiterbahn, wie viel Spannung die Trennung hält, nicht der Baustein. Unter den Bausteinen und entlang der Trennlinie auf allen Lagen mindestens ${de(e.gap, 1)} mm frei lassen. Ist die Trennung nur gegen Störungen gedacht, genügt weniger: Meldung dann mit Begründung freigeben.`, 'Abstand im Kupfer gemessen; Vergleich mit dem kleinsten Padabstand der Isolatoren', [...e.by.slice(0, 4).map(f => f.ref)], near.at)
  }
}
/** Kleinster Abstand zweier getrennter Padumrisse: Er liegt immer an einer Ecke */
function edge(a: Vec2[], b: Vec2[]): number { const one = (p: Vec2[], q: Vec2[]) => Math.min(...p.map(v => Math.min(...q.map((w, i) => distToSegment(v, w, q[(i + 1) % q.length]))))); return Math.min(one(a, b), one(b, a)) }

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const ISO_INFO: Record<string, [checked: string, limit: string]> = {
  'iso-gap': ['Kupferabstand zwischen zwei Seiten, die nur Isolatoren verbinden', 'Warnung unter einem Viertel, Hinweis unter der Hälfte des kleinsten Padabstands der Isolatoren (Richtwert)']
}
