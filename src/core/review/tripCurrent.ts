// Stromgrenze einer Leistungsstufe: Messwiderstand, Verstärker und Vergleichsspannung ergeben den Strom, bei dem abgeschaltet wird. Knapp darunter darf
// er beliebig lange fließen; dafür müssen Messwiderstände, Transistoren und Spule reichen, und der Betriebsstrom muss darunter liegen.
import { isPin, type Footprint } from '../model'
import { catalogLimits } from '../parts/catalog'
import { coilOf } from '../export/partNumber'
import { mpnOf } from '../export/jlc'
import { ohmOf } from '../parts/resolve'
import { comparePins, LIMIT_PIN, refOut, senseGain, shuntWatts } from '../parts/stageParts'
import { fetNets, isFet, prefix, show } from './derating'
import { de, tools, type ValueCtx } from './valueRules'

/** Bis zu diesem Wert gilt ein Widerstand als Messwiderstand im Leistungsweg (Ω, Richtwert) */
export const SHUNT_MAX = 0.1
/** Höchster Filterwiderstand zwischen Messwiderstand und Eingang (Ω, Richtwert) */
const FILTER_MAX = 1e4
/** Um so viel darf die Stromgrenze über dem Sättigungsstrom der Spule liegen, bevor gewarnt wird: Schwelle und Sättigungsangabe streuen je etwa 10 % (Richtwert) */
const SAT_SPREAD = 1.2

const mohm = (o: number) => `${de(o * 1e3, 2)} mΩ`

export function tripCurrent(x: ValueCtx): void {
  const { limits: c, add, open } = x, { text, role, isR, isC, at, resAt, names } = tools(c)
  const shunt = (f: Footprint) => /^R/.test(prefix(f)) && c.nets(f).length === 2 && (ohmOf(f) ?? 9) > 0 && (ohmOf(f) ?? 9) <= SHUNT_MAX
  const seen = new Set<string>(), what = 'Stromgrenze aus dem Messwiderstand'
  /** Spannung eines Netzes, auch hinter einem Teiler am Referenzausgang eines Controllers */
  const level = (n: number): number | undefined => {
    const own = (m: number) => c.v(m) ?? c.on(m).map(q => c.isIC(q.f) ? refOut(text(q.f), role(q.f, q.pad))?.v[1] : undefined).find(v => v !== undefined), v = own(n); if (v !== undefined) return v
    const rs = resAt(n), dn = rs.filter(r => c.gnd(r.to)), up = rs.filter(r => !c.gnd(r.to)), u = up.length === 1 && dn.length === 1 ? own(up[0].to) : undefined; return u !== undefined && up[0].ohm && dn[0].ohm ? u * dn[0].ohm / (up[0].ohm + dn[0].ohm) : undefined
  }
  /** Bausteineingänge, die dieses Netz messen: direkt oder hinter einem Filterwiderstand; k = Teilerfaktor */
  const taps = (n: number, group: Footprint[]) => {
    const direct = c.on(n).filter(q => c.isIC(q.f)).map(q => ({ ...q, k: 1, net: n })), via = resAt(n).filter(r => !group.includes(r.f) && r.ohm !== undefined && r.ohm <= FILTER_MAX).flatMap(r => {
      const rest = resAt(r.to).filter(q => q.f !== r.f), dn = rest.filter(q => c.gnd(q.to)); if (rest.length !== dn.length || dn.some(q => !q.ohm)) return []
      const g = dn.reduce((s, q) => s + 1 / q.ohm!, 0), k = 1 / (1 + r.ohm! * g); return c.on(r.to).filter(q => c.isIC(q.f)).map(q => ({ ...q, k, net: r.to }))
    })
    return [...direct, ...via]
  }
  /** Spannung, auf die ein Komparatoreingang an diesem Netz verglichen wird, auch hinter einem Filter */
  const compare = (n: number): { f: Footprint; vref: number | undefined; ref: number; k: number }[] => [{ n, k: 1 }, ...resAt(n).filter(r => !c.gnd(r.to) && (r.ohm ?? 1e9) <= FILTER_MAX && at(r.to).every(f => f === r.f || isC(f) || c.isIC(f) || /^TP$/.test(prefix(f)))).map(r => ({ n: r.to, k: 1 }))].flatMap(({ n: m, k }) =>
    at(m).filter(c.isIC).flatMap(f => comparePins(text(f), f.pads.filter(isPin).map(p => p.num)).flatMap(pair => { const [a, b] = pair.map(q => f.pads.find(p => p.num === q)?.net ?? 0), ref = a === m ? b : b === m ? a : 0; return ref ? [{ f, vref: level(ref), ref, k }] : [] })))

  for (const f0 of c.parts) {
    if (!shunt(f0) || seen.has(f0.ref)) continue
    const [a, b] = c.nets(f0), group = at(a).filter(q => shunt(q) && c.nets(q).includes(b)); group.forEach(q => seen.add(q.ref))
    const n = c.gnd(a) ? b : c.gnd(b) ? a : undefined; if (n === undefined) { if ([a, b].some(m => taps(m, group).some(t => c.isIC(t.f)))) open.push({ what, why: 'Messwiderstand in der Zuleitung, Schwelle nicht gerechnet', ref: f0.ref }); continue }
    const r = 1 / group.reduce((s, q) => s + 1 / ohmOf(q)!, 0), trips: { v: [number, number, number]; gain: number; by: Footprint; way: string; src: string; refs: string[] }[] = []
    for (const t of taps(n, group)) {
      const tt = text(t.f), rl = role(t.f, t.pad), pin = LIMIT_PIN.find(q => q.re.test(tt) && q.pin.test(rl.replace(/[\s_]/g, '')))
      if (pin) { trips.push({ v: pin.v, gain: t.k, by: t.f, way: `${t.f.ref} (${t.f.value}) schaltet an ${rl} bei ${show(pin.v[1], 'V')} ab`, src: pin.src, refs: [t.f.ref] }); continue }
      const cmp = compare(t.net).filter(q => q.f === t.f)
      for (const q of cmp) { if (q.vref === undefined || q.vref <= 0) open.push({ what, why: `Vergleichsspannung an ${c.name(q.ref)} nicht bekannt`, ref: q.f.ref }); else trips.push({ v: [q.vref * 0.98, q.vref, q.vref * 1.02], gain: t.k, by: q.f, way: `${q.f.ref} vergleicht mit ${show(q.vref, 'V')} an ${c.name(q.ref)}`, src: 'Strom = Vergleichsspannung / Messwiderstand', refs: [q.f.ref] }) }
      if (cmp.length || !/^(IN\+|\+IN|INP|IN_?P|VIN\+|RS\+|SP|CSP|SENSE\+)\d?$/.test(rl.replace(/\s/g, ''))) continue
      const g = senseGain(tt); if (!g) continue
      const out = t.f.pads.find(p => p.net && /^(V?OUT\d?)$/.test(role(t.f, p)))?.net, rf = t.f.pads.find(p => p.net && /^V?REF\d?$/.test(role(t.f, p)))?.net, v0 = rf === undefined ? 0 : level(rf); if (!out) continue
      for (const q of compare(out)) {
        if (q.vref === undefined || v0 === undefined) { open.push({ what, why: q.vref === undefined ? `Vergleichsspannung an ${c.name(q.ref)} nicht bekannt` : `Bezugsspannung von ${t.f.ref} nicht bekannt`, ref: q.f.ref }); continue }
        const v = q.vref - v0; if (v <= 0) continue
        trips.push({ v: [v * 0.96, v, v * 1.04], gain: g.gain * t.k, by: q.f, way: `${t.f.ref} (${t.f.value}) verstärkt ${g.gain}-fach, ${q.f.ref} vergleicht mit ${show(q.vref, 'V')} an ${c.name(q.ref)}`, src: `${g.src}; Strom = Vergleichsspannung / (Verstärkung · Messwiderstand)`, refs: [t.f.ref, q.f.ref] })
      }
    }
    const t = trips.sort((p, q) => p.v[1] / p.gain - q.v[1] / q.gain)[0]
    // Ein Messwiderstand ohne gefundene Schwelle ist nicht „in Ordnung": Die Grenze kann im Baustein, in der Firmware oder nirgends stehen
    if (!t) { const ic = taps(n, group)[0]?.f; if (ic && !open.some(o => o.what === what && (o.ref === ic.ref || group.some(q => q.ref === o.ref)))) open.push({ what, why: `Schwelle hinter ${ic.value} nicht hinterlegt: fest im Baustein, einstellbar oder in der Firmware`, ref: f0.ref }); continue }
    const [lo, typ, hi] = t.v.map(v => v / t.gain / r), say = `${names(group)} (zusammen ${mohm(r)}) in ${c.name(n)}: ${t.way}. Das sind ${show(typ, 'A')}, mit Toleranz ${show(lo, 'A')} bis ${show(hi, 'A')}.`, refs = [...group.map(q => q.ref), ...t.refs]
    // Messwiderstände: Der Strom teilt sich nach dem Leitwert. Ein kleinerer Nachbar bekommt den größten Teil
    const uneven = new Set(group.map(q => ohmOf(q))).size > 1, loads = group.map(q => ({ q, i: typ * r / ohmOf(q)!, w: shuntWatts(q) })), hot = loads.filter(l => l.w).map(l => ({ ...l, p: l.i * l.i * ohmOf(l.q)! })).sort((p, q) => q.p / q.w!.w - p.p / p.w!.w)[0]
    const over: string[] = [], src = [t.src]
    if (hot && hot.p > hot.w!.w) { over.push(`${hot.q.ref} (${mohm(ohmOf(hot.q)!)}) führt davon ${show(hot.i, 'A')} und setzt ${show(hot.p, 'W')} um, gebaut ist er für ${show(hot.w!.w, 'W')}${uneven ? '. Die parallelen Messwiderstände haben verschiedene Werte, darum trägt der kleinste den größten Teil' : ''}`); src.push(hot.w!.src) }
    // Transistoren, deren Strom durch diesen Widerstand fließt; parallele teilen sich ihn
    const fs = at(n).filter(q => isFet(c, q)).map(q => ({ q, ...fetNets(c, q) })).filter(q => q.s === n), legs = [...new Set(fs.map(q => q.d))].map(d => fs.filter(q => q.d === d))
    for (const l of legs) { const im = l.map(q => c.data(q.q)?.idMax); if (im.every(i => i) && typ > im.reduce((s, i) => s! + i!, 0)!) { over.push(`${names(l.map(q => q.q))} ${l.length > 1 ? 'vertragen zusammen' : 'verträgt'} höchstens ${show(im.reduce((s, i) => s! + i!, 0)!, 'A')} Dauerstrom`); refs.push(...l.map(q => q.q.ref)); src.push('höchster Drain-Strom des Typs') } }
    // Spule am Schalter: über dem Sättigungsstrom steigt der Strom ungebremst
    for (const l of legs) for (const s of at(l[0].d!).filter(q => /^L$/.test(prefix(q)))) { const i = coilOf(mpnOf(s.props))?.amps ?? catalogLimits(s)?.amps; if (i && typ > i * SAT_SPREAD) { over.push(`${s.ref} (${s.value}) ist für ${show(i, 'A')} gebaut und geht darüber in die Sättigung`); refs.push(s.ref); src.push('Nennstrom der Spule aus Teilenummer oder Katalogtext') } }
    if (over.length) add('warn', 'trip-current', `${t.by.ref}: Abschaltung erst bei ${show(typ, 'A')}, ${over.length === 1 && hot && over[0].startsWith(hot.q.ref) ? `${hot.q.ref} verträgt weniger` : 'dafür sind die Teile zu klein'}`, `${say} Knapp darunter darf der Strom beliebig lange fließen. ${over.join('. ')}. Vergleichsspannung oder Messwiderstand so wählen, dass vorher abgeschaltet wird.`, [...new Set(src)].join('; '), [...new Set(refs)], f0.at)
    else {
      if (loads.some(l => !l.w)) open.push({ what, why: `Abschaltung bei ${show(typ, 'A')} gerechnet, Nennleistung des Messwiderstands nicht bekannt`, ref: loads.find(l => !l.w)!.q.ref })
      if (uneven) add('info', 'trip-current', `${names(group)}: parallele Messwiderstände mit verschiedenen Werten`, `${say} ${loads.map(l => `${l.q.ref} ${mohm(ohmOf(l.q)!)}: ${show(l.i, 'A')}`).join(', ')}. Der Strom teilt sich ungleich; meist sollen parallele Messwiderstände gleich sein.`, 'Stromteilung nach dem Leitwert', refs, f0.at)
    }
    const want = c.amps(n); if (want && want > lo) add('warn', 'trip-current', `${t.by.ref}: schaltet schon bei ${show(lo, 'A')} ab, ${c.name(n)} führt ${show(want, 'A')}`, `${say} Eingetragen sind ${show(want, 'A')} an ${c.name(n)}: Der Schutz löst im Betrieb aus.`, src[0], refs, f0.at)
  }
}

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const TRIP_INFO: Record<string, [checked: string, limit: string]> = {
  'trip-current': ['Abschaltstrom aus Messwiderstand, Verstärkung und Vergleichsspannung', 'unter Nennleistung der Messwiderstände, Drain-Strom und Sättigungsstrom, über dem Betriebsstrom']
}
