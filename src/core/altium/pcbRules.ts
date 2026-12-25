// Altium: Entwurfsregeln aus Rules6. Jede Regel gilt für Objekte, die eine Abfrage beschreibt, z. B.
//   (IsVia = true) AND InNetClass('SINGLE50')   gegen   OnLayer('Ground Layer')
// Die Abfragen werden ausgewertet (wahr, falsch oder „lässt sich nicht sagen"). Es gilt immer die erste sicher passende
// Regel in der Rangfolge der Datei. Regeln, die BoardLab nicht abbilden kann, werden genannt statt still verworfen.
import type { Board, Pour } from '../model'
import { defaultRules, fileRules, netRules, pairClearance, type DesignRules, type DiffPair, type LengthGroup, type NetClass } from '../rules'
import { num, truthy, unit, type PcbFile, type Props } from './pcbFile'

export type ObjKind = 'track' | 'via' | 'pad' | 'poly'
/** Objekt, für das eine Regel gefragt wird. Fehlende Angaben gelten als unbekannt. */
export interface RuleObj { net?: string; kind?: ObjKind; smd?: boolean; layer?: string; ref?: string; lib?: string; poly?: string }
type Val = boolean | string | null
type Query = (o: RuleObj) => Val

interface Classes { net: Map<string, Set<string>>; comp: Map<string, Set<string>>; pair: Map<string, Set<string>> }
const up = (s: string) => s.toUpperCase()
/** Muster mit * und ? */
const like = (pattern: string, v: string) => new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i').test(v)
const not = (v: Val): Val => typeof v === 'boolean' ? !v : null
const bool = (v: Val): boolean | null => typeof v === 'boolean' ? v : null

/** Übersetzt eine Abfrage. byName: Lagenname in Altium (klein) → Lagenname auf der Platine; used: Namen der benutzten Funktionen,
 *  „art" = fragt nach der Objektart, „?" = enthält etwas, das BoardLab nicht kennt */
function compile(expr: string | undefined, cls: Classes, byName: Map<string, string>, used?: Set<string>): Query {
  const src = (expr ?? '').trim(); if (!src) return () => true
  const toks = src.match(/'[^']*'|<>|<=|>=|&&|\|\||[()=<>,]|[A-Za-z_]\w*|-?\d+(?:\.\d+)?\w*|\S/g) ?? []
  let i = 0
  const is = (re: RegExp) => re.test(toks[i] ?? '')
  const inSet = (m: Map<string, Set<string>>, name: string, v: string): boolean => { for (const [k, s] of m) if (like(name, k) && s.has(up(v))) return true; return false }
  const func = (f: string, a: string): Query => {
    used?.add(f)
    switch (f) {
      case 'innet': return o => o.net === undefined ? null : like(a, o.net)
      case 'innetclass': return o => /^all nets$/i.test(a) ? true : o.net === undefined ? null : inSet(cls.net, a, o.net)
      case 'indifferentialpair': case 'indifferentialpairclass': return o => o.net === undefined ? null : inSet(cls.pair, a, o.net)
      case 'onlayer': { const l = byName.get(a.trim().toLowerCase()); return o => !l ? false : o.layer === undefined ? null : l === 'Multi' || o.layer === l }
      case 'incomponent': return o => o.kind && o.kind !== 'pad' ? false : o.ref === undefined ? null : like(a, o.ref)
      case 'incomponentclass': return o => o.kind && o.kind !== 'pad' ? false : o.ref === undefined ? null : inSet(cls.comp, a, o.ref)
      case 'hasfootprint': return o => o.kind && o.kind !== 'pad' ? false : o.lib === undefined ? null : like(a, o.lib)
      case 'innamedpolygon': return o => o.kind && o.kind !== 'poly' ? false : o.poly === undefined ? null : like(a, o.poly)
      case 'inpolygonclass': return o => o.kind && o.kind !== 'poly' ? false : null
      default: used?.add('?'); return () => null
    }
  }
  const ident = (t: string): Query => {
    const k = t.toLowerCase(), kind = (w: ObjKind): Query => { used?.add('art'); return o => o.kind === undefined ? null : o.kind === w }
    switch (k) {
      case 'all': case 'true': return () => true
      case 'false': return () => false
      case 'isvia': return kind('via')
      case 'istrack': return kind('track')
      case 'ispad': return kind('pad')
      case 'ispolygon': case 'inpolygon': case 'inpoly': case 'ispoly': return kind('poly')
      case 'isregion': case 'isfill': case 'isarc': case 'istext': used?.add('art'); return o => o.kind === undefined ? null : false
      case 'issmtpad': case 'issmdpad': return o => o.kind === undefined ? null : o.kind !== 'pad' ? false : o.smd ?? null
      case 'isthrupin': case 'isthpad': return o => o.kind === undefined ? null : o.kind !== 'pad' ? false : o.smd === undefined ? null : !o.smd
      case 'inanynet': return o => o.net === undefined ? null : o.net !== ''
      case 'inanycomponent': return o => o.kind === undefined ? null : o.kind === 'pad' ? (o.ref === undefined ? null : o.ref !== '') : false
      case 'inanydifferentialpair': return o => o.net === undefined ? null : [...cls.pair.values()].some(s => s.has(up(o.net!)))
      case 'net': return o => o.net ?? null
      case 'layer': return o => o.layer ?? null
      default: used?.add('?'); return () => null
    }
  }
  const atom = (): Query => {
    const t = toks[i++]
    if (t === undefined) return () => null
    if (t === '(') { const q = or(); if (is(/^\)$/)) i++; return q }
    if (t.startsWith("'")) { const s = t.slice(1, -1); return () => s }
    if (/^[A-Za-z_]/.test(t) && is(/^\($/)) {
      i++; const args: string[] = []
      while (i < toks.length && !is(/^\)$/)) { const a = toks[i++]; if (a !== ',') args.push(a.replace(/^'|'$/g, '')) }
      i++
      return args.length === 1 ? func(t.toLowerCase(), args[0]) : () => null
    }
    return /^[A-Za-z_]/.test(t) ? ident(t) : () => null
  }
  const cmp = (): Query => {
    const a = atom()
    if (!is(/^(=|<>|<|>|<=|>=)$/)) return a
    const op = toks[i++], b = atom()
    return o => {
      const x = a(o), y = b(o); if (x === null || y === null) return null
      if (op !== '=' && op !== '<>') return null
      const same = typeof x === 'string' && typeof y === 'string' ? (byName.get(y.toLowerCase()) ?? y).toLowerCase() === x.toLowerCase() : x === y
      return op === '=' ? same : !same
    }
  }
  const un = (): Query => { if (is(/^not$/i)) { i++; const q = un(); return o => not(q(o)) } return cmp() }
  const and = (): Query => { let q = un(); while (is(/^(and|&&)$/i)) { i++; const a = q, b = un(); q = o => { const x = bool(a(o)); if (x === false) return false; const y = bool(b(o)); return y === false ? false : x === null || y === null ? null : true } } return q }
  const or = (): Query => { let q = and(); while (is(/^(or|\|\|)$/i)) { i++; const a = q, b = and(); q = o => { const x = bool(a(o)); if (x === true) return true; const y = bool(b(o)); return y === true ? true : x === null || y === null ? null : false } } return q }
  const q = or(); if (i >= toks.length) return q
  used?.add('?'); return () => null
}

interface Rule { p: Props; kind: string; name: string; s1: Query; s2: Query; used: Set<string>; gaps: Map<string, number> }
const OBJ: Record<ObjKind, string[]> = { track: ['Track'], via: ['Via'], pad: ['SMDPad', 'THPad'], poly: ['Poly'] }
const COPPER = ['Track', 'Arc', 'SMDPad', 'THPad', 'Via', 'Fill', 'Poly', 'Region']
const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const pos = (v: number) => v > 0 ? r4(v) : undefined
const de = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 3 })

export interface PourConnect { connect: Pour['connect']; gap: number; spoke: number }
export interface AltiumRules {
  /** Lötstopp-Aufweitung um Pads in mm; Vias laut Regel abgedeckt */
  mask?: number; viaTented: { top: boolean; bottom: boolean }; paste?: number
  /** Abstand einer Fläche zu einem Netz (im Zweifel der größere Wert) */
  pourClearance(pour: RuleObj, net: string): number
  /** Abstand von Flächen zur Platinenkante */
  pourEdge: number
  /** Anschluss eines Pads an eine gegossene Fläche. Ohne pour: an eine Versorgungsebene (deren Regel nennt nur das Pad) */
  connect(o: RuleObj, pour?: RuleObj): PourConnect
  /** Freistellung in Versorgungsebenen, gemessen ab der Bohrung */
  planeClearance(net: string): number
  /** Regeln für die Prüfung; undefined, wenn die Datei keine enthält. Setzt eigene Abstände an Pads einzelner Bauteile. */
  design(board: Board): DesignRules | undefined
  warnings: string[]
}

export function readRules(file: PcbFile, nets: string[], byName: Map<string, string>): AltiumRules {
  const warnings: string[] = []
  const cls: Classes = { net: new Map(), comp: new Map(), pair: new Map() }, netClasses: { name: string; nets: string[] }[] = []
  const pairs = file.props('DifferentialPairs6').filter(p => p.POSITIVENETNAME && p.NEGATIVENETNAME).map(p => ({ name: p.NAME || p.POSITIVENETNAME, p: p.POSITIVENETNAME, n: p.NEGATIVENETNAME }))
  for (const c of file.props('Classes6')) {
    if (!c.NAME) continue
    const members: string[] = []; for (let i = 0; c[`M${i}`] !== undefined; i++) members.push(c[`M${i}`])
    const kind = Math.round(num(c.KIND, -1)), set = new Set(members.map(up))
    if (kind === 0) { cls.net.set(c.NAME, set); if (members.length && !/^all nets$/i.test(c.NAME)) netClasses.push({ name: c.NAME, nets: members }) }
    else if (kind === 1) cls.comp.set(c.NAME, set)
    else if (kind === 6) cls.pair.set(c.NAME, new Set(pairs.filter(p => set.has(up(p.name)) || truthy(c.SUPERCLASS)).flatMap(p => [up(p.p), up(p.n)])))
  }
  for (const p of pairs) cls.pair.set(p.name, new Set([up(p.p), up(p.n)]))

  const rules: Rule[] = file.props('Rules6', 2).filter(p => truthy(p.ENABLED, true) && p.RULEKIND)
    .sort((a, b) => num(a.PRIORITY, 99) - num(b.PRIORITY, 99))
    .map(p => {
      const used = new Set<string>(), gaps = new Map<string, number>()
      for (const e of (p.OBJECTCLEARANCES ?? '').split(';')) { const m = /^ClearanceObj_(\w+)-ClearanceObj_(\w+):(-?\d+)$/.exec(e.trim()); if (m) { const v = +m[3] * 2.54e-6; gaps.set(m[1] + '|' + m[2], v); gaps.set(m[2] + '|' + m[1], v) } }
      return { p, kind: p.RULEKIND, name: p.NAME || p.RULEKIND, s1: compile(p.SCOPE1EXPRESSION, cls, byName, used), s2: compile(p.SCOPE2EXPRESSION, cls, byName, used), used, gaps }
    })
  const kind = (k: string) => rules.filter(r => r.kind === k)
  const one = (r: Rule, o: RuleObj): boolean | null => bool(r.s1(o))
  const pair = (r: Rule, a: RuleObj, b: RuleObj): boolean | null => {
    const and = (x: boolean | null, y: boolean | null) => x === false || y === false ? false : x === null || y === null ? null : true
    const m1 = and(bool(r.s1(a)), bool(r.s2(b))), m2 = and(bool(r.s1(b)), bool(r.s2(a)))
    return m1 === true || m2 === true ? true : m1 === null || m2 === null ? null : false
  }
  const first = (k: string, o: RuleObj) => kind(k).find(r => one(r, o) === true)
  const generic = (r: Rule) => unit(r.p.GENERICCLEARANCE ?? r.p.GAP, 0)
  /** kleinster und größter Abstand einer Regel zwischen den genannten Objektarten */
  const span = (r: Rule, A: string[], B: string[]): { min: number; max: number } => {
    const v = A.flatMap(a => B.map(b => r.gaps.get(a + '|' + b) ?? generic(r))).filter(x => x > 0)
    return v.length ? { min: Math.min(...v), max: Math.max(...v) } : { min: 0, max: 0 }
  }
  const clearances = kind('Clearance')
  const gapOf = (a: RuleObj, b: RuleObj): { rule: Rule; min: number; max: number } | undefined => {
    const r = clearances.find(r => pair(r, a, b) === true); if (!r) return undefined
    return { rule: r, ...span(r, a.kind ? OBJ[a.kind] : COPPER, b.kind ? OBJ[b.kind] : COPPER) }
  }

  // ---------- Lötstopp und Paste ----------
  const maskRule = first('SolderMaskExpansion', { kind: 'pad', smd: true, net: '', layer: 'F.Cu', ref: '', lib: '' }), viaRule = first('SolderMaskExpansion', { kind: 'via', net: '', layer: 'F.Cu' })
  const viaOff = unit(viaRule?.p.EXPANSION, 0) < -1 // stark negative Aufweitung: Öffnung verschwindet
  const pasteRule = first('PasteMaskExpansion', { kind: 'pad', smd: true, net: '', layer: 'F.Cu', ref: '', lib: '' })
  const edge = kind('BoardOutlineClearance')[0]

  const design = (board: Board): DesignRules | undefined => {
    if (!rules.length) return undefined
    const d = defaultRules(board), T = (net: string): RuleObj => ({ kind: 'track', net, layer: 'F.Cu' }), other = '\u0000'
    const baseGap = gapOf(T(other), T(other + '1')), baseRule = baseGap?.rule
    const base = baseRule ? span(baseRule, COPPER, COPPER) : undefined
    const width = (net: string) => { const r = first('Width', T(net))?.p; return r && { rule: r.NAME, min: pos(unit(r.MINLIMIT, 0)), std: pos(unit(r.PREFEREDWIDTH, 0)) } }
    const via = (net: string) => {
      const r = first('RoutingVias', { kind: 'via', net, layer: 'F.Cu' })?.p
      return r && { rule: r.NAME, drillMin: pos(unit(r.MINHOLEWIDTH, 0)), dMin: pos(unit(r.MINWIDTH, 0)), drill: pos(unit(r.HOLEWIDTH, 0)), d: pos(unit(r.WIDTH, 0)) }
    }
    const w = width(other), v = via(other), clearance = pos(base?.min ?? 0) ?? d.clearance
    const trackWidth = w?.min ?? d.trackWidth, viaDrill = v?.drillMin ?? d.viaDrill, viaDia = v?.dMin ?? d.viaDia
    const stdW = (x: typeof w, min: number) => x?.std && x.std > min + 1e-6 ? { trackStd: x.std } : {}
    const extra: Pick<DesignRules, 'viaRing' | 'holeToHole'> = { viaRing: pos(unit(first('MinimumAnnularRing', { kind: 'via', net: other, layer: 'F.Cu' })?.p.MINIMUMRING, 0)), holeToHole: pos(unit(kind('HoleToHoleClearance')[0]?.p.GAP, 0)) }
    const out: DesignRules = fileRules(board, {
      clearance: base ? clearance : undefined, trackWidth, viaDrill, viaDia, edge: edge ? pos(span(edge, ['Track', 'SMDPad', 'Via'], ['OutlineEdge']).min) ?? d.edge : d.edge, origin: 'aus der Altium-Datei',
      ...(w?.std ? { trackStd: Math.max(w.std, trackWidth) } : {}), ...(v?.d && v.drill ? { viaStd: { d: Math.max(v.d, viaDia), drill: Math.max(v.drill, viaDrill) } } : {})
    })

    for (const [k, v] of Object.entries(extra)) if (v !== undefined) out[k as keyof typeof extra] = v

    // Netzklassen: eigene Werte, wo die Regeln der Datei für ihre Netze etwas anderes sagen als die Grundregel
    let classes: NetClass[] = []
    const known = new Set(nets.map(up))
    const add = (name: string, members: string[]) => {
      const list = members.filter(n => known.has(up(n))); if (!list.length) return
      const g = gapOf(T(list[0]), T(other)), inner = list.length > 1 ? gapOf(T(list[0]), T(list[1])) : undefined, cw = width(list[0]), cv = via(list[0])
      const gap = g && g.rule !== baseRule ? pos(g.min) : undefined, ig = inner && inner.rule !== baseRule ? pos(inner.min) : undefined, cwMin = cw && cw.rule !== w?.rule ? cw.min : undefined
      classes.push({
        name, nets: members, clearance: gap, inner: ig !== undefined && ig !== gap ? ig : undefined, trackWidth: cwMin, ...(cwMin ? stdW(cw, cwMin) : {}),
        ...(cv && cv.rule !== v?.rule ? { viaDrill: cv.drillMin ?? cv.drill, viaDia: cv.dMin ?? cv.d, ...(cv.d && cv.drill ? { viaStd: { d: cv.d, drill: cv.drill } } : {}) } : {})
      })
    }
    for (const c of netClasses) add(c.name, c.nets)
    // Regeln, die Netze einzeln nennen: eine Klasse mit dem Namen der Regel
    const grouped = new Set<string>()
    for (const r of rules) {
      if (!/^(Clearance|Width|RoutingVias)$/.test(r.kind) || !r.used.has('innet') || grouped.has(r.name)) continue
      const o = (net: string): RuleObj => r.kind === 'RoutingVias' ? { kind: 'via', net, layer: 'F.Cu' } : T(net)
      const m = nets.filter(n => n && (r.kind === 'Clearance' ? pair(r, T(n), T(other)) : one(r, o(n))) === true)
      if (m.length && m.length < known.size / 2) { grouped.add(r.name); add(r.name, m) }
    }
    // In Altium darf ein Netz in mehreren Klassen sein (Abstand aus der einen, Breite aus der anderen). Hier zählt die erste
    // passende Klasse: Solche Netze bekommen eine gemeinsame, und Klassen ohne eigene Werte kommen zuletzt
    const own = classes.filter(c => [c.clearance, c.inner, c.trackWidth, c.viaDrill, c.viaDia].some(x => x !== undefined)), has = new Map(own.map(c => [c, new Set(c.nets.map(up))])), both = new Map<string, string[]>()
    for (const n of nets) { const hit = n ? own.filter(c => has.get(c)!.has(up(n))) : []; if (hit.length > 1) { const k = hit.map(c => c.name).join(', '); both.set(k, [...(both.get(k) ?? []), n]) } }
    const single = classes; classes = []
    for (const [k, l] of both) add(k, l)
    out.classes = [...classes, ...own, ...single.filter(c => !own.includes(c))]

    // Regeln für einzelne Bauteile: enger → erlaubter Abstand an ihren Pads, weiter → eigener Abstand der Pads
    const parts: Record<string, number> = {}, partRules = clearances.filter(r => ['incomponent', 'incomponentclass', 'hasfootprint'].some(f => r.used.has(f)))
    if (partRules.length) for (const f of board.footprints) for (const p of f.pads) {
      if (p.type === 'np_thru') continue
      const o: RuleObj = { kind: 'pad', smd: !p.drill, net: board.nets[p.net] ?? '', layer: p.layers.find(l => l.endsWith('.Cu')), ref: f.ref, lib: f.lib }
      const g = gapOf(o, T(other)); if (!g || !partRules.includes(g.rule) || !(g.min > 0)) continue
      if (g.min < clearance - 1e-6 && f.ref) parts[f.ref] = Math.min(parts[f.ref] ?? Infinity, r4(g.min)); else if (g.min > clearance + 1e-6) p.clearance = r4(g.min)
    }
    if (Object.keys(parts).length) out.partClearance = parts

    // Differenzpaare und Längengruppen
    const list: DiffPair[] = pairs.filter(p => known.has(up(p.p)) && known.has(up(p.n))).map(p => {
      const r = first('DiffPairsRouting', T(p.p))?.p, m = kind('MatchedLengths').find(r => r.used.has('indifferentialpairclass') || r.used.has('indifferentialpair') ? one(r, T(p.p)) === true : false)?.p
      const wd = pos(unit(r?.TOPLAYER_PREFWIDTH, 0)), tol = unit(m?.TOLERANCE, 0)
      return { name: p.name, p: p.p, n: p.n, gap: pos(unit(r?.MOSTFREQGAP ?? r?.MINLIMIT, 0)) ?? 0.15, ...(tol > 0 ? { skew: r4(tol) } : {}), ...(wd ? { width: wd } : {}) }
    })
    if (list.length) out.diffPairs = list
    const groups: LengthGroup[] = kind('MatchedLengths').flatMap(r => {
      if (!r.used.has('innetclass')) return []
      const m = nets.filter(n => n && one(r, T(n)) === true)
      return m.length > 1 && m.length < known.size / 2 ? [{ name: r.name, nets: m, tol: pos(unit(r.p.TOLERANCE, 0)) ?? 1 }] : []
    })
    if (groups.length) out.lengthGroups = groups

    // Was sich nicht abbilden lässt, wird genannt
    if (base && base.max > base.min + 1e-3) warnings.push(`Die Datei verlangt je Objektart verschiedene Abstände (${de(base.min)} bis ${de(base.max)} mm, z. B. Leiterbahn zu Durchsteckpad). BoardLab prüft alle mit ${de(clearance)} mm.`)
    const names = (l: string[]) => l.slice(0, 6).join(', ') + (l.length > 6 ? ' …' : ''), odd = clearances.filter(r => r !== baseRule && generic(r) > 0 && pair(r, { kind: 'track' }, {}) !== false && r.used.has('?'))
    const lost = clearances.filter(r => r !== baseRule && !odd.includes(r) && generic(r) > 0 && (r.used.has('art') || r.used.has('onlayer')) && pair(r, { kind: 'track' }, {}) !== false).map(r => `„${r.name}" (${de(generic(r))} mm)`)
    if (lost.length) warnings.push(`${lost.length === 1 ? 'Diese Abstandsregel gilt' : 'Diese Abstandsregeln gelten'} nur für bestimmte Lagen oder Objekte und ${lost.length === 1 ? 'wird' : 'werden'} nur beim Füllen der Flächen beachtet, nicht in der Prüfung: ${names(lost)}.`)
    if (odd.length) warnings.push(`${odd.length === 1 ? 'Den Geltungsbereich dieser Abstandsregel' : 'Den Geltungsbereich dieser Abstandsregeln'} kann BoardLab nicht auswerten. Die Prüfung kennt sie nicht; neu gefüllte Kupferflächen halten vorsichtshalber überall den größten dieser Abstände ein: ${names(odd.map(r => `„${r.name}" (${de(generic(r))} mm)`))}.`)
    // Gegenprobe: Verlangt die Datei zwischen zwei Netzen mehr, als die Prüfung mit den Klassen oben nimmt (etwa eine Regel
    // zwischen zwei Klassen)? Netze, für die alle Regeln dasselbe sagen, stehen dabei füreinander
    const nr = netRules({ ...board, nets }, out), kinds = new Map<string, number[]>(), less = new Map<Rule, string>()
    nets.forEach((n, i) => { if (!i || !n) return; const k = clearances.map(r => `${r.s1(T(n))}${r.s2(T(n))}`).join() + nr[i].cls, l = kinds.get(k) ?? []; if (l.length < 2) kinds.set(k, [...l, i]) })
    const some = [...kinds.values()].flat()
    some.forEach((a, k) => { for (const b of some.slice(k + 1)) {
      const g = nr[a].pair?.net === b ? undefined : gapOf(T(nets[a]), T(nets[b])), need = pairClearance(nr, a, b, out.clearance)
      if (g && g.rule !== baseRule && g.min > need + 1e-3 && !less.has(g.rule)) less.set(g.rule, `„${g.rule.name}" (${de(g.min)} mm, etwa zwischen ${nets[a]} und ${nets[b]}; geprüft werden dort ${de(need)} mm)`)
    } })
    if (less.size) warnings.push(`${less.size === 1 ? 'Diese Abstandsregel gilt' : 'Diese Abstandsregeln gelten'} zwischen bestimmten Netzen und ${less.size === 1 ? 'lässt' : 'lassen'} sich nicht als Netzklasse abbilden: ${names([...less.values()])}. Bitte in Altium prüfen oder die Klasse im Layout strenger stellen.`)
    return out
  }

  return {
    mask: maskRule ? unit(maskRule.p.EXPANSION, 0) : undefined, paste: pasteRule ? unit(pasteRule.p.EXPANSION, 0) : undefined,
    viaTented: { top: viaOff || truthy(viaRule?.p.ISTENTINGTOP), bottom: viaOff || truthy(viaRule?.p.ISTENTINGBOTTOM) },
    pourClearance(o, net) {
      let best = 0
      const b: RuleObj = { net, layer: o.layer }
      for (const r of clearances) {
        // Unklarer Geltungsbereich (null) zählt hier mit: Kupfer mit zu viel Abstand lässt sich nachfüllen, zu nahes neben Netzspannung nicht
        const m = pair(r, o, b); if (m === false) continue
        const g = span(r, OBJ.poly, COPPER).max
        if (m === true) return Math.max(best, g)
        best = Math.max(best, g)
      }
      return best || 0.254
    },
    pourEdge: edge ? span(edge, ['Poly'], ['OutlineEdge']).max || 0.254 : 0.254,
    connect(o, pour) {
      const plane = !pour, r = (pour ? kind('PolygonConnect').find(r => pair(r, o, pour) === true) : first('PlaneConnect', o))?.p
      const get = (k: string) => (o.kind === 'pad' ? r?.[(plane ? 'PAD.' : o.smd ? 'SMDPAD.' : 'THPAD.') + k] : r?.['VIA.' + k]) ?? r?.[k]
      const style = get(plane ? 'PLANECONNECTSTYLE' : 'CONNECTSTYLE') ?? 'Relief'
      return { connect: /direct/i.test(style) ? 'solid' : /relief/i.test(style) ? 'relief' : 'none', gap: unit(get(plane ? 'RELIEFAIRGAP' : 'AIRGAPWIDTH'), 0.254) || 0.254, spoke: unit(get('RELIEFCONDUCTORWIDTH'), 0.254) || 0.254 }
    },
    planeClearance(net) { const r = kind('PlaneClearance').find(r => one(r, { net }) === true); return unit(r?.p.CLEARANCE, 0.508) || 0.508 },
    design, warnings
  }
}
