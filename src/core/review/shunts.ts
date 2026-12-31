// Welcher Widerstand ist ein Messwiderstand? Kleine Werte gelten immer als einer. Bis 1 Ω genügt ein Messeingang daran, gleich woher der Strom kommt (Transistor, Klemme,
// Schrittmotortreiber). Darüber muss der Laststrom erkennbar hindurchfließen: Sonst ist es ein Filterwiderstand vor dem Messeingang.
import { isPin, type Footprint } from '../model'
import { ohmOf } from '../parts/resolve'
import { comparePins, LIMIT_PIN } from '../parts/stageParts'
import { fetNets, isFet, prefix, type LimitCtx } from './derating'
import { tools } from './valueRules'

/** Bis zu diesem Wert ist ein Widerstand ohne weitere Anzeichen ein Messwiderstand (Ω, Richtwert); bis HEARD_MAX mit Messeingang, bis SENSE_MAX nur mit erkanntem Laststrom */
const PLAIN_MAX = 0.1, HEARD_MAX = 1
export const SENSE_MAX = 10
/** Filterwiderstand zwischen Messwiderstand und Eingang (Ω, Richtwert) */
export const FILTER_MAX = 1e4
export const PLUS = /^(SP[A-D1-3]?|CSP\d?|CS\+|IN\+|\+IN|V?IN_?P[A-D1-3]?|VIN\+|RS\+|SENSE\+|SENSE_?P|SNS\+|ISENP?\d?|ISNSP?\d?|IS\+|IS_?P|ISENSE\+?|ISENSE_?[AB12]|CS\d?|IN\d?\+|\d?IN\+|SENSE_?[AB12]|BR[AB]|LSS_?[AB12]|RS_?[AB]|SNS|SENSE)$/, MINUS = /^(SN[A-D1-3]?|CSN\d?|CS-|IN-|-IN|V?IN_?N[A-D1-3]?|VIN-|RS-|SENSE-|SENSE_?N|SNS-|ISENN\d?|ISNSN\d?|IS-|IS_?N|ISENSE-|IN\d?-|\d?IN-)$/
/** Hier fließt der Laststrom des Bausteins selbst zum Messwiderstand: Strom- und Messweg sind derselbe Anschluss */
export const THROUGH = /^(SENSE_?[AB12]|BR[AB]|LSS_?[AB12]|RS_?[AB])$/
/** Misst dieser Anschluss den Strom? Plus- oder Minuseingang, fester Grenzwert oder Komparatoreingang */
export function sensing(c: LimitCtx, f: Footprint, pin: string, num: string): boolean {
  if (!c.isIC(f)) return false
  const t = `${f.value} ${c.data(f)?.mpn ?? ''}`.toUpperCase(), r = pin.replace(/\s/g, ''); return PLUS.test(r) || MINUS.test(r) || LIMIT_PIN.some(q => q.re.test(t) && q.pin.test(r.replace(/_/g, ''))) || comparePins(t, f.pads.filter(isPin).map(p => p.num)).some(p => p.includes(num))
}
/** Vierpoliger Messwiderstand: zwei Anschlüsse für den Strom, zwei zum Messen, auf mehr als zwei Netzen */
export const fourPole = (c: LimitCtx, f: Footprint) => { const p = f.pads.filter(q => isPin(q) && q.net); return /^(R|SH|SHUNT)/.test(prefix(f)) && !/^(RN|RT|RV|RL|RY|RELAY)$/.test(prefix(f)) && p.length === 4 && c.nets(f).length > 2 && (o => o !== undefined && o > 0 && o < 1)(ohmOf(f)) }
/** Die beiden Enden eines Messwiderstands: Stromnetz und die Netze, an denen dieses Ende gemessen wird. Beim vierpoligen gehört jedes kleine Pad zum näheren großen; ist das nicht eindeutig, undefined */
export function shuntEnds(c: LimitCtx, f: Footprint): { force: number; nets: number[] }[] | undefined {
  if (c.nets(f).length === 2) return c.nets(f).map(n => ({ force: n, nets: [n] }))
  if (!fourPole(c, f)) return undefined
  const l = f.pads.filter(q => isPin(q) && q.net).sort((p, q) => q.size.x * q.size.y - p.size.x * p.size.y), [a, b, ...small] = l, area = (q: typeof a) => q.size.x * q.size.y; if (area(b) < 1.5 * area(small[0]) || a.net === b.net) return undefined
  const mine = small.map(q => { const d = [a, b].map(g => Math.hypot(g.at.x - q.at.x, g.at.y - q.at.y)); return Math.min(...d) > 0.7 * Math.max(...d) ? undefined : d[0] < d[1] ? a : b }); if (mine.includes(undefined) || mine[0] === mine[1]) return undefined
  return [a, b].map(g => ({ force: g.net, nets: [...new Set([g.net, small[mine.indexOf(g)].net])] }))
}
const kept = new WeakMap<LimitCtx, Map<Footprint, boolean>>()
export function isShunt(c: LimitCtx, f: Footprint): boolean {
  let m = kept.get(c); if (!m) kept.set(c, m = new Map()); const had = m.get(f); if (had !== undefined) return had
  const v = look(c, f); m.set(f, v); return v
}
function look(c: LimitCtx, f: Footprint): boolean {
  const n = c.nets(f), o = /^(R|SH|SHUNT)/.test(prefix(f)) && n.length === 2 ? ohmOf(f) : undefined; if (!o || o <= 0 || o > SENSE_MAX) return false
  if (o <= PLAIN_MAX) return true
  const { isR, at } = tools(c), role = (g: Footprint, num: string) => c.roles(g).get(num) ?? ''
  // Laststrom: Am heißen Ende sitzt ein Leistungstransistor mit seiner Source, der Emitter eines Schalters oder der Schaltausgang eines Bausteins
  const loaded = (m: number) => !c.gnd(m) && at(m).some(q => q !== f && (isFet(c, q) ? fetNets(c, q).s === m : /^(Q|T)$/.test(prefix(q)) && q.pads.some(p => p.net === m && /^(E|EMITTER)$/.test(role(q, p.num)))))
  const heard = (m: number) => [m, ...at(m).filter(q => q !== f && isR(q) && (ohmOf(q) ?? 1e9) <= FILTER_MAX).map(q => c.far(q, m)[0]).filter(k => !c.gnd(k) && c.v(k) === undefined)].some(k => c.on(k).some(q => sensing(c, q.f, role(q.f, q.pad.num), q.pad.num)))
  return n.some(m => heard(m) && (o <= HEARD_MAX || loaded(m))) && (n.some(c.gnd) || n.some(m => (c.v(m) ?? 0) > 0))
}
