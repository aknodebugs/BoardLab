// Strom der Zuleitung: Was hinter einem Netz hängt, fließt auch durch Klemme, Sicherung und Verpolschutz davor. Aus den eingetragenen Strömen der
// Ausgänge folgt je Versorgungsnetz ein Mindeststrom (alle Lasten gleichzeitig an, wie beim Bau aus einem Wunsch). Gerechnet wird nur, wo die
// Schaltung den Weg eindeutig zeigt; sonst bleibt der Ausgang als offen stehen.
import type { Footprint } from '../model'
import { netCurrents } from '../current/ampacity'
import { netLeaf } from '../netNames'
import { ohmOf } from '../parts/resolve'
import { diodeEnds, isLedPart } from './diodes'
import { fetChannel, fetNets, isFet, prefix, tvsLimits, type LimitCtx } from './derating'
import { polarityFet } from './feeds'
import { isConnector } from './mate'
import { powerEntries, regList } from './power'
import { zenerVolts } from './voltages'

/** Mindeststrom eines Netzes: amps aus den Lasten dahinter, from = wodurch */
export interface FeedNeed { net: number; amps: number; from: string[] }
export interface FeedCurrents { need: Map<number, FeedNeed>; /** Ausgänge mit Stromangabe, deren Zuleitung nicht zu erkennen ist */ open: { net: number; ref: string; why: string }[] }
/** Wirkungsgrad eines Schaltreglers, hier bewusst hoch: Der Mindeststrom soll nie zu groß sein */
const ETA_MAX = 0.95
/** So viel trägt der Bau an den Ausgängen kleiner Motortreiber ein: ihre Strombegrenzung */
const DRIVER_LIMIT = 2.2
const de = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')
const DRIVER_OUT = /^([AB]?OUT[AB12]?\d?|[AB][1-4]?OUT|O[1-4]|M[12][AB]|[AB]O[12])$/
/** Brücke des Ausgangs: AOUT1/AOUT2, OUT1/OUT2 und M1A/M1B gehören je zu einem Motor */
const bridgeOf = (r: string) => { const n = /^O(?:UT)?([1-4])$/.exec(r); return n ? String(Math.ceil(+n[1] / 2)) : /^([AB])(?:O|\d)/.exec(r)?.[1] ?? /^OUT([AB])\d$/.exec(r)?.[1] ?? /^(M[12])[AB]$/.exec(r)?.[1] ?? '' }
const DRIVER_IN = /^(VM\d?|VMOT|VBB\d?|VS|PVDD|VCC2|VCC)$/

/** full: bei gemeinsamer Stromklasse den vollen Klassenstrom nehmen (zum Auslegen) statt der sicheren Untergrenze (zum Beanstanden) */
export function feedCurrents(c: LimitCtx, full = false): FeedCurrents {
  const open: FeedCurrents['open'] = [], loads = new Map<number, { a: number; name: string }[]>(), edges = new Map<number, { to: number; k: number }[]>()
  // Die Stromklassen vom Bau („Strom 0,5 A") fassen Netze in halben Ampere zusammen und nennen den größten Strom darin. Für das einzelne Netz
  // ist nur die Untergrenze sicher, sonst zählten zwei Lüfter mit 0,3 A als 1 A
  const cur = netCurrents(c.board), shared = (c.board.rules?.classes ?? []).filter(k => k.nets.length > 1).flatMap(k => { const m = /^Strom (\d+(?:,\d)?) A/.exec(k.name); return m ? [{ nets: new Set(k.nets.map(netLeaf)), low: Math.max(0.3, parseFloat(m[1].replace(',', '.')) - 0.5) }] : [] })
  // Eine eigene Klasse über Zuleitung und Ausgänge legt die Breite fest, nicht den Strom jedes Ausgangs
  const own = (c.board.rules?.classes ?? []).filter(k => k.nets.length > 1).map(k => { const s = new Set(k.nets.map(netLeaf)); return c.board.nets.flatMap((n, i) => i && s.has(netLeaf(n)) ? [i] : []) }), mixed = new Set(own.filter(l => l.some(n => (c.v(n) ?? 0) > 0 && !c.gnd(n))).flat().filter(n => !((c.v(n) ?? 0) > 0)))
  // Der Strom je Lastausgang steht im Auftrag
  const each = c.board.design?.want?.find(w => w.key === 'loadAmps')?.v
  const least = (n: number): number | undefined => { const a = cur.get(n); return full || a?.from !== 'class' ? a?.current : each && /^LOAD\d+_[NP]$/.test(netLeaf(c.name(n))) ? Math.min(a.current, each) : Math.min(a.current, shared.find(k => k.nets.has(netLeaf(c.name(n))))?.low ?? (mixed.has(n) ? 0 : Infinity)) }
  const plus = (n: number) => !c.gnd(n) && (c.v(n) ?? 0) > 0, conns = (n: number) => c.on(n).map(x => x.f).filter(f => isConnector(f))
  const edge = (from: number, to: number, k = 1) => { const l = edges.get(from); if (l) l.push({ to, k }); else edges.set(from, [{ to, k }]) }
  const put = (rail: number, net: number, a: number) => { const l = loads.get(rail) ?? []; if (!l.length) loads.set(rail, l); l.push({ a, name: c.name(net) }) }
  /** Netze hinter Sicherung, Ferrit oder Messwiderstand: derselbe Strom */
  const thin = (f: Footprint) => c.nets(f).length === 2 && !c.nets(f).some(n => c.gnd(n) || c.sw(n)) && (/^(F|FU|FB|L|NT)$/.test(prefix(f)) || prefix(f) === 'R' && (ohmOf(f) ?? 9) <= 0.5)
  const outOf = (d: number) => [d, ...c.on(d).filter(x => thin(x.f)).flatMap(x => c.far(x.f, d))]
  /** Plus einer Last, die nach Masse geschaltet wird: Kathode der Freilaufdiode, sonst der andere Pol der Klemme */
  const plusOf = (d: number): number | undefined => {
    const nets = outOf(d), fly = nets.flatMap(n => c.on(n).filter(x => /^(D|CR)$/.test(prefix(x.f)) && !isLedPart(x.f)).flatMap(x => { const e = diodeEnds(c, x.f); return e && e.a === n && plus(e.k) ? [e.k] : [] }))
    const l = [...new Set(fly.length ? fly : nets.flatMap(n => conns(n).flatMap(f => c.far(f, n).filter(plus))))]
    return l.length === 1 ? l[0] : undefined
  }
  const seen = new Set<number>(), run = c.board.design?.want?.find(w => w.key === 'motorAmps')?.v
  const lowSide = (d: number, ref: string) => {
    if (seen.has(d) || plus(d)) return; seen.add(d)
    const a = Math.max(0, ...outOf(d).map(n => least(n) ?? 0)); if (!a) return
    const r = plusOf(d); if (r) put(r, d, a); else if (outOf(d).some(n => conns(n).length)) open.push({ net: d, ref, why: `Plus der Last an ${c.name(d)} liegt nicht auf der Platine` })
  }
  for (const f of c.parts) {
    if (thin(f)) { const [a, b] = c.nets(f); edge(a, b); edge(b, a); continue }
    if (isFet(c, f)) {
      const x = fetNets(c, f); if (!x.g || !x.d || !x.s) continue
      const load = polarityFet(c, f, x.d)
      if (load !== undefined) edge(x.d, load)
      else if (fetChannel(c, f) === 'P') { if (plus(x.s) && !c.gnd(x.d)) edge(x.s, x.d) }
      else if (c.gnd(x.s) || c.on(x.s).some(q => thin(q.f) || prefix(q.f) === 'R' && (ohmOf(q.f) ?? 9) <= 1 && c.far(q.f, x.s!).some(c.gnd))) lowSide(x.d, f.ref)
      continue
    }
    if (/^(Q|T)$/.test(prefix(f))) { const r = c.roles(f), by = (re: RegExp) => f.pads.find(p => p.net && re.test(r.get(p.num) || p.num.toUpperCase()))?.net, k = by(/^(C|COLLECTOR)$/), e = by(/^(E|EMITTER)$/); if (k && e && c.gnd(e)) lowSide(k, f.ref); continue }
    // Diode in der Zuleitung: Anode an der Einspeisung, Kathode an der Schaltung
    if (/^(D|CR)$/.test(prefix(f)) && !isLedPart(f) && !tvsLimits(f) && !zenerVolts(f)) { const e = diodeEnds(c, f); if (e && plus(e.a) && plus(e.k)) edge(e.a, e.k); continue }
    if (!c.isIC(f)) continue
    const roles = c.roles(f), role = (n: string) => (roles.get(n) ?? '').replace(/[~{}]/g, '').toUpperCase()
    // Motortreiber: je Klemme fließt der Strom hin und zurück, also zählt der größte Ausgang. Dort steht meist der Anlaufstrom oder die Grenze des
    // Treibers; sicher ist in der Zuleitung nur der Dauerstrom aus dem Auftrag. Liegt die Angabe deutlich darüber, bleibt es offen
    const outs = [...new Set(f.pads.filter(p => p.net && DRIVER_OUT.test(role(p.num))).map(p => p.net))].filter(n => !plus(n) && !c.gnd(n) && least(n)), vm = f.pads.filter(p => plus(p.net) && DRIVER_IN.test(role(p.num))).map(p => p.net).sort((a, b) => c.v(b)! - c.v(a)!)[0]
    if (outs.length && vm) {
      // Je Motor ein Strom: an jeder Klemme einer, an einer vierpoligen je vollständiger Brücke einer. Parallel geschaltete Halbbrücken haben nur ein Netz je Brücke
      const key = new Map<number, string>(), by = new Map<string, number>(); for (const n of outs) { const j = conns(n)[0], p = f.pads.find(q => q.net === n && DRIVER_OUT.test(role(q.num)))!; if (j) key.set(n, `${j.ref}|${bridgeOf(role(p.num))}`) }
      for (const [n, k] of key) { const w = [...key.values()].filter(q => q === k).length === 2 ? k : k.split('|')[0]; if (least(n)! > (by.has(w) ? least(by.get(w)!)! : 0)) by.set(w, n) }
      for (const n of by.values()) { const a = least(n)!, sure = Math.min(a, run ?? 0); if (sure) put(vm, n, sure); if (a > (run ? Math.max(DRIVER_LIMIT, run * 1.05) : 0) && (least(vm) ?? a) < a) open.push({ net: n, ref: f.ref, why: `Dauerstrom des Motors an ${c.name(n)} nicht bekannt (eingetragen sind ${de(a)} A, vielleicht nur beim Anlaufen)` }) } }
  }
  // Relaiskontakt, der die Versorgung der Platine weitergibt: Neben der Spule liegt ein zweiter Anschluss an derselben Schiene
  for (const f of c.parts) if (/^(K|RL|RLY|REL|RELAY)$/.test(prefix(f))) for (const r of c.nets(f).filter(plus)) if (new Set(f.pads.filter(p => p.net === r).map(p => p.num)).size > 1) {
    const l = c.nets(f).filter(n => n !== r && !plus(n) && !c.gnd(n) && least(n) && conns(n).length && !c.on(n).some(x => /^(Q|T)$/.test(prefix(x.f)))).sort((a, b) => least(b)! - least(a)!)[0]; if (l) put(r, l, least(l)!)
  }
  const regs = regList(c)
  for (const { g } of regs) {
    if (!g.inp || !g.out || g.inp === g.out) continue
    const vi = c.v(g.inp), vo = c.v(g.out); if (!vi || !vo) continue
    edge(g.inp, g.out, g.topo === 'linear' ? 1 : g.topo ? vo / (vi * ETA_MAX) : Math.min(1, vo / (vi * ETA_MAX)))
  }

  // Vom Anschluss aus in Stromrichtung: Jedes Netz bekommt den Strom aller Netze dahinter
  const need = new Map<number, FeedNeed>(), entries = powerEntries(c, undefined, regs).filter(e => e.role === 'ein')
  const starts = [...new Set(entries.filter(e => e.kind !== 'usb' || entries.length === 1).map(e => e.net))]
  for (const s of starts) {
    const used = new Set<number>([s])
    const walk = (n: number): { a: number; from: string[] } => {
      const kids: { a: number; from: string[] }[] = (loads.get(n) ?? []).map(l => ({ a: l.a, from: [l.name] }))
      const next = (edges.get(n) ?? []).filter(e => !used.has(e.to) && !!used.add(e.to))
      for (const e of next) { const r = walk(e.to), own = least(e.to) ?? 0; if (Math.max(r.a, own) > 0) kids.push(r.a >= own ? { a: r.a * e.k, from: r.from } : { a: own * e.k, from: [c.name(e.to)] }) }
      const a = kids.reduce((x, k) => x + k.a, 0), from = [...new Set(kids.flatMap(k => k.from))]
      if (a > (need.get(n)?.amps ?? 0)) need.set(n, { net: n, amps: a, from })
      return { a, from }
    }
    walk(s)
  }
  for (const [n, l] of loads) if (!need.has(n)) need.set(n, { net: n, amps: l.reduce((s, x) => s + x.a, 0), from: l.map(x => x.name) })
  return { need, open }
}

/** Netze, deren eingetragener Strom kleiner ist als die Lasten dahinter (mehr als 5 % und 50 mA) */
export const shortFeeds = (c: LimitCtx, f = feedCurrents(c)): (FeedNeed & { stated: number })[] =>
  [...f.need.values()].flatMap(x => { const a = c.amps(x.net); return a !== undefined && x.amps > a * 1.05 && x.amps - a > 0.05 ? [{ ...x, stated: a }] : [] })
