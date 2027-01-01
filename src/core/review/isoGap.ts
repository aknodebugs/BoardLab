// Trennstrecke von selbst: Zwei Massen, die nur über Optokoppler, Digitalisolator oder isolierten Wandler verbunden sind. Das Kupfer beider Seiten darf nirgends
// enger liegen als die Anschlüsse dieser Bausteine; sonst ist die Trennung der Bausteine wertlos. Gemessen wird in jeder Lage und durch die Lagen hindurch.
// Zwei Massen ohne Verbindung sind Anlass genug: Ist der Baustein dazwischen nicht als Isolator bekannt, bleibt der Punkt offen.
import { buildKey } from '../memo'
import { isPin, type Board, type Footprint, type Vec2 } from '../model'
import { distToSegment, padOutline } from '../geom'
import { ohmOf } from '../parts/resolve'
import { analyzeCopper, type Copper } from '../edit/copper'
import { mainsOf } from '../safety/mains'
import { layerDepths } from '../stackup'
import { UNREAD } from '../parts/origin'
import { isFet, prefix } from './derating'
import { judged } from './outcome'
import { isolators, isOpto, twoSided } from './subjects'
import { de, tools } from './valueRules'

/** Wie viel Abstand nötig ist, hängt an der Spannung zwischen den Massen, und die kennt niemand von selbst. Unter einem Viertel des Padabstands ist die Lücke aber
 *  keine Absicht mehr, unter der Hälfte fällt sie auf; dazwischen bleibt der Punkt offen (Richtwerte) */
const HARD = 0.25, SOFT = 0.5
/** Dünner darf eine einzelne Schicht zwischen zwei getrennten Seiten nicht sein, wenn sie vor Berührung schützen soll (mm). Raster (mm) und kleinste Überdeckung (mm²) der Messung */
const SHEET = 0.4, CELL = 0.5, OVERLAP = 1, SHEET_SRC = `0,4 mm feste Isolierung nach IEC 62368-1: ${UNREAD}`
/** Isolierende Bausteine nach Name; Gehäuse mit weitem Reihenabstand allein genügt nicht */
const ISO = /(?<![A-Z])(ISO\d{4}|ISO[UW]\d|ADU[MA]\d|SI8[4-9]\d\d|MAX14\d{3}|ACPL|HCPL|HCNR|HCNW|IL[37]\d\d|NSI\d|CA-IS\d|[46]N\d\d(?!\d)|MOC3\d{3}|TLP\d|CNY\d|PS2[578]\d\d|PS9\d{3}|H11[A-Z]\d|MCT\d|KB?817|KPC\d|EL(8\d\d|3\d\d|30\d\d)(?!\d)|PC8\d7|PC817|LTV-?\d|VO\d{3}|TCMT|SFH6\d|FOD\d|AMC1\d{3}|ACS7\d\d|UCC21\d{3}|UCC5\d{3}|SI823\d|1ED\d|2ED\d|ADM[23]\d{3}E?|LTM2\d{3})|OPTO|B0[35]\d\dS|B[01]\d\d\dS|IB\d{4}|WRB|URB|(?<![A-Z])[A-Z]{1,3}\d{4}[A-Z]{1,3}-?\d(\.\d+)?W|HLK-|TMA\d{4}|ROE-|RECOM|ISOLAT(ED|OR)/

/** Gemessene Paare je Kupferstand: Das Kupfer ändert sich nur, wenn eine dieser Listen neu entsteht */
const kept = new WeakMap<Board['tracks'], { b: Board; build: string; pairs: Map<string, Copper> }>()
function copperOf(board: Board, k: string, run: () => Copper): Copper {
  const build = buildKey(board); let e = kept.get(board.tracks); if (!e || e.build !== build || e.b.zones !== board.zones || e.b.vias !== board.vias || e.b.footprints !== board.footprints || e.b.nets !== board.nets) kept.set(board.tracks, e = { b: board, build, pairs: new Map() })
  const had = e.pairs.get(k); if (had) return had; const r = run(); e.pairs.set(k, r); return r
}

/** Kleinste Schichtdicke (mm) zwischen Kupfer beider Seiten, das auf verschiedenen Lagen übereinander liegt, samt Fläche (mm²) der Überdeckung */
function through(b: Board, of: (net: number) => 1 | 2 | 0): { dz: number; area: number; at: Vec2; layers: [string, string] } | undefined {
  const x0 = b.bbox.minX, y0 = b.bbox.minY, nx = Math.ceil((b.bbox.maxX - x0) / CELL), ny = Math.ceil((b.bbox.maxY - y0) / CELL); if (!(nx > 0 && ny > 0 && nx * ny < 4e6)) return undefined
  const grid = b.copperLayers.map(l => {
    const g = new Uint8Array(nx * ny)
    for (const z of b.zones) { const s = z.layer === l ? of(z.net) : 0; if (!s) continue; const loops = [...z.polys, ...(z.holes ?? []).flat()]
      for (let j = 0; j < ny; j++) { const y = y0 + (j + 0.5) * CELL, xs: number[] = []; for (const o of loops) for (let i = 0; i < o.length; i++) { const p = o[i], q = o[(i + 1) % o.length]; if (p.y > y !== q.y > y) xs.push(p.x + (y - p.y) * (q.x - p.x) / (q.y - p.y)) } xs.sort((p, q) => p - q); for (let i = 0; i + 1 < xs.length; i += 2) for (let k = Math.max(0, Math.ceil((xs[i] - x0) / CELL - 0.5)); k < nx && x0 + (k + 0.5) * CELL <= xs[i + 1]; k++) g[j * nx + k] |= s } }
    for (const t of b.tracks) { const s = t.layer === l ? of(t.net) : 0; if (!s) continue; const n = Math.max(1, Math.ceil(Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) / CELL)); for (let i = 0; i <= n; i++) { const k = Math.floor((t.a.x + (t.b.x - t.a.x) * i / n - x0) / CELL), j = Math.floor((t.a.y + (t.b.y - t.a.y) * i / n - y0) / CELL); if (k >= 0 && k < nx && j >= 0 && j < ny) g[j * nx + k] |= s } }
    return g
  }), z = layerDepths(b); let best: ReturnType<typeof through>
  for (let i = 0; i < grid.length; i++) for (let j = i + 1; j < grid.length; j++) {
    const dz = z[j] - z[i] - ((b.copperThickness?.[b.copperLayers[i]] ?? 0.03) + (b.copperThickness?.[b.copperLayers[j]] ?? 0.03)) / 2; if (best && dz >= best.dz) continue
    let n = 0, sx = 0, sy = 0; for (let k = 0; k < grid[i].length; k++) { const m = grid[i][k], o = grid[j][k]; if (m & 1 && o & 2 || m & 2 && o & 1) { if (!n) { sx = k % nx; sy = Math.floor(k / nx) } n++ } }
    if (n * CELL * CELL >= OVERLAP) best = { dz, area: n * CELL * CELL, at: { x: x0 + (sx + 0.5) * CELL, y: y0 + (sy + 0.5) * CELL }, layers: [b.copperLayers[i], b.copperLayers[j]] }
  }
  return best
}

const what = 'Trennstrecke zwischen getrennten Massen'
export const isoGap = judged([{ what, rules: ['iso-gap'], of: isolators }], x => {
  const { limits: c, add, open, prove } = x, board = c.board, { text, names } = tools(c)
  const isol = c.parts.filter(f => (ISO.test(`${text(f)} ${f.lib}`.toUpperCase()) || isOpto(c, f)) && f.pads.filter(isPin).length >= 4), grounds = board.nets.map((_, n) => n).filter(n => n > 0 && c.gnd(n) && c.on(n).length); if (!grounds.length || grounds.length < 2 && !isol.length) return
  // Massen über Widerstand bis 100 Ω, Ferrit, Spule, stromkompensierte Drossel, Brücke oder Schalttransistor (Verpolschutz) gehören zusammen. Ein größerer Widerstand trennt weiter
  const up = new Map<number, number>(), root = (n: number): number => { while (up.has(n)) n = up.get(n)!; return n }, joins = (f: Footprint, n: number) => /^(FB|L|FL|NT|JP|SB)$/.test(prefix(f)) && n <= 4 || n === 2 && /^R/.test(prefix(f)) && (ohmOf(f) ?? 0) <= 100 || isFet(c, f)
  for (const f of c.parts) { const n = c.nets(f), g = n.filter(q => grounds.includes(q)); if (g.length === 2 && joins(f, n.length)) { const a = root(g[0]), b = root(g[1]); if (a !== b) up.set(a, b) } }
  // Seite eines Netzes: von der Masse aus über Bauteile, die nur eine Masse berühren. Isolatoren selbst tragen nicht weiter
  const side = new Map<number, number>(grounds.map(g => [g, root(g)])), skip = new Set(isol)
  for (let more = true; more;) { more = false; for (const f of c.parts) { if (skip.has(f)) continue; const n = c.nets(f), s = new Set(n.flatMap(q => side.has(q) ? [side.get(q)!] : [])); if (s.size !== 1 || !(n.some(q => grounds.includes(q)) || n.length <= 2)) continue; for (const q of n) if (!side.has(q)) { side.set(q, [...s][0]); more = true } } }
  const across = (f: Footprint) => new Set(c.nets(f).flatMap(n => side.has(n) ? [side.get(n)!] : [])).size > 1, key = (a: number, b: number) => a < b ? `${a}|${b}` : `${b}|${a}`
  // Andere Bauteile über der Trennung (Y-Kondensator, Entladewiderstand, Varistor) gehören zum Entwurf; Übertrager und Relais ebenso
  const other = c.parts.filter(f => !skip.has(f) && across(f)), solid = other.filter(f => c.isIC(f) || c.nets(f).length > 2 && !/^(T|TR|K|J|P|CN|X|SW)$/.test(prefix(f)))
  // Isolator, dessen zweite Seite keine erkannte Masse hat: Dort fehlt der Bezug für die Messung
  const mains = mainsOf(board).hot // Die Trennung zur Netzspannung misst die Netzprüfung mit eigenen Abständen
  /** Teil, das die zwei Massen eines Isolators verbindet */
  const joiner = (f: Footprint) => { const g = c.nets(f).filter(n => grounds.includes(n)); return g.length > 1 ? c.parts.find(q => q !== f && joins(q, c.nets(q).length) && g.filter(n => c.nets(q).includes(n)).length > 1)?.ref ?? 'mehrere Teile' : undefined }
  for (const f of isol) if (!across(f)) { if (!joiner(f) && !c.nets(f).some(n => mains.has(n)) && c.nets(f).filter(n => !side.has(n)).length > 1) open.push({ what, why: `zweite Seite von ${f.value} ohne erkannte Masse (Netzname)`, ref: f.ref }); else { const link = joiner(f); prove(f.ref, [[c.nets(f).some(n => mains.has(n)), link ? `beide Seiten von ${f.value} hängen über ${link} zusammen, die Trennung ist damit aufgehoben` : `beide Seiten von ${f.value} hängen an derselben Masse, der Baustein trennt dann nichts`]]) } }
  const roots = [...new Set(grounds.map(root))], label = (r: number) => c.name(grounds.find(g => root(g) === r)!), pairs = new Map<string, { gap: number; by: Footprint[] }>()
  for (const f of isol) {
    if (!across(f)) continue; const pads = f.pads.filter(p => p.net && side.has(p.net)).map(p => ({ s: side.get(p.net)!, o: padOutline(p, 0) }))
    for (const a of pads) for (const b of pads) if (a.s < b.s) { const k = key(a.s, b.s), d = edge(a.o, b.o), e = pairs.get(k); if (!e) pairs.set(k, { gap: d, by: [f] }); else { e.gap = Math.min(e.gap, d); if (!e.by.includes(f)) e.by.push(f) } }
  }
  roots.forEach((a, i) => roots.slice(i + 1).forEach(b => {
    if (pairs.has(key(a, b))) return
    const l = other.filter(f => { const s = new Set(c.nets(f).flatMap(n => side.has(n) ? [side.get(n)!] : [])); return s.has(a) && s.has(b) }), ic = l.filter(f => solid.includes(f))
    // Berührt kein Bauteil beide Massen, sind es zwei Schaltungen (Nutzen) oder sie hängen nur über eine dritte zusammen: Da ist nichts zu trennen
    if (!l.length) return
    open.push({ what, why: `${label(a)} und ${label(b)} sind nicht verbunden; ${ic.length ? `${names(ic.slice(0, 3))} dazwischen ist nicht als Isolator bekannt, der Abstand ist nicht gemessen` : `dazwischen nur ${names(l.slice(0, 3))}, der nötige Abstand ist nicht bekannt`}`, ref: (ic[0] ?? l[0]).ref })
  }))
  for (const [k, e] of pairs) {
    const [a, b] = k.split('|').map(Number), an = c.name(grounds.find(g => root(g) === a)!), bn = c.name(grounds.find(g => root(g) === b)!)
    const all = (o: { why: string }) => e.by.forEach(f => open.push({ what, why: o.why, ref: f.ref }))
    const mixed = solid.filter(f => { const s = new Set(c.nets(f).flatMap(n => side.has(n) ? [side.get(n)!] : [])); return s.has(a) && s.has(b) })
    if (mixed.length) { open.push({ what, why: `${an} zu ${bn}: ${names(mixed.slice(0, 3))} liegt an beiden Seiten und ist nicht als Isolator bekannt`, ref: mixed[0].ref }); all({ why: `${an} zu ${bn}: ${names(mixed.slice(0, 3))} liegt an beiden Seiten und ist nicht als Isolator bekannt` }); continue }
    const has = (s: number) => board.tracks.some(t => side.get(t.net) === s) || board.zones.some(z => z.polys.length && side.get(z.net) === s)
    if (!has(a) || !has(b)) { all({ why: `${an} zu ${bn}: noch nicht auf beiden Seiten Kupfer verlegt` }); continue }
    // Durch die Lagen: Kupfer der einen Seite über Kupfer der anderen
    const cross = through(board, n => { const s = side.get(n); return s === a ? 1 : s === b ? 2 : 0 })
    if (cross) add(cross.dz < SHEET ? 'warn' : 'info', 'iso-gap', `Trennung ${an} zu ${bn}: Kupfer liegt übereinander, nur ${de(cross.dz, 2)} mm Platinenmaterial dazwischen`, `${cross.layers[0]} und ${cross.layers[1]} überdecken sich auf ${de(cross.area, 0)} mm², zuerst bei x ${de(cross.at.x, 1)}, y ${de(cross.at.y, 1)}. Die Bausteine ${names(e.by.slice(0, 5))} trennen beide Seiten über ${de(e.gap, 1)} mm, das Kupfer nur durch ${de(cross.dz, 2)} mm Material. ${cross.dz < SHEET ? 'Für eine Trennung, die vor Berührung schützt, ist das zu dünn. ' : ''}Außerdem koppeln beide Flächen kapazitiv, Störungen laufen über die Trennung. Flächen und Bahnen der einen Seite auf allen Lagen vor der Trennlinie enden lassen. Ist die Trennung nur gegen Störungen gedacht, Meldung mit Begründung freigeben.`, `Überdeckung im Raster von ${de(CELL, 1)} mm gemessen, Lagenabstand aus dem Aufbau der Platine; ${SHEET_SRC}`, e.by.map(f => f.ref), cross.at)
    // Kupfer beider Seiten; die Pads der Bauteile, die über der Trennung sitzen, zählen nicht
    const bridge = new Set([...isol, ...other].map(f => f.ref)), cu = copperOf(board, `${k}|${e.gap}|${[...side].join(';')}`, () => analyzeCopper(board, SOFT * e.gap, false, undefined, false, (p, q) => { const s = side.get(p.net), t = side.get(q.net); return s !== undefined && t !== undefined && s !== t && key(s, t) === k })), own = (i: number) => { const o = cu.owners[i]; return o.kind === 'pad' && bridge.has(board.footprints[o.i]?.ref) }
    const near = cu.pairs.filter(p => { const s = side.get(cu.owners[p.a].net), t = side.get(cu.owners[p.b].net); return s !== undefined && t !== undefined && s !== t && key(s, t) === k && !(own(p.a) && own(p.b)) }).sort((p, q) => p.gap - q.gap)[0]
    if (!near) { all({ why: `${an} zu ${bn}: in jeder Lage mindestens ${de(SOFT * e.gap, 1)} mm im Kupfer${cross ? '' : ', keine Überdeckung zwischen den Lagen'}, ${de(e.gap, 1)} mm an ${names(e.by.slice(0, 3))}; ob das reicht, hängt an der Spannung zwischen den Massen` }); continue }
    const nn = (i: number) => c.name(cu.owners[i].net), bad = near.gap < HARD * e.gap
    add(bad ? 'warn' : 'info', 'iso-gap', `Trennung ${an} zu ${bn}: Kupfer nur ${de(near.gap, 2)} mm auseinander, ${names(e.by.slice(0, 3))} hat ${de(e.gap, 1)} mm`, `${nn(near.a)} und ${nn(near.b)} kommen sich bei x ${de(near.at.x, 1)}, y ${de(near.at.y, 1)} auf ${board.copperLayers[near.layer] ?? ''} auf ${de(near.gap, 2)} mm nahe. Die beiden Massen sind sonst nur über ${names(e.by.slice(0, 5))} verbunden, deren Anschlüsse ${de(e.gap, 1)} mm auseinander liegen. So bestimmt die Leiterbahn, wie viel Spannung die Trennung hält, nicht der Baustein. Unter den Bausteinen und entlang der Trennlinie auf allen Lagen mindestens ${de(e.gap, 1)} mm frei lassen. Ist die Trennung nur gegen Störungen gedacht, genügt weniger: Meldung dann mit Begründung freigeben.`, 'Abstand im Kupfer gemessen; Vergleich mit dem kleinsten Padabstand der Isolatoren', e.by.map(f => f.ref), near.at)
  }
  // Sieht nach Isolator aus, ist aber nicht hinterlegt. Hängen beide Massen zusammen (AGND und GND am Wandler), ist nichts zu trennen
  for (const f of isolators(x)) if (!isol.includes(f) && !open.some(o => o.ref === f.ref)) prove(f.ref, [[!twoSided(c, f) && new Set(c.nets(f).filter(n => grounds.includes(n)).map(root)).size === 1, `${f.value} hat zwei Massen oder Versorgungen wie ein Isolator, ist aber nicht als solcher bekannt`]])
})
/** Kleinster Abstand zweier getrennter Padumrisse: Er liegt immer an einer Ecke */
function edge(a: Vec2[], b: Vec2[]): number { const one = (p: Vec2[], q: Vec2[]) => Math.min(...p.map(v => Math.min(...q.map((w, i) => distToSegment(v, w, q[(i + 1) % q.length]))))); return Math.min(one(a, b), one(b, a)) }

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const ISO_INFO: Record<string, [checked: string, limit: string]> = {
  'iso-gap': ['Kupferabstand zwischen zwei Seiten, die nur Isolatoren verbinden, in jeder Lage und durch die Lagen', 'Warnung unter einem Viertel, Hinweis unter der Hälfte des kleinsten Padabstands der Isolatoren; durch die Platine mindestens 0,4 mm (Richtwerte)']
}
