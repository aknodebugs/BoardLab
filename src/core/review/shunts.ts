// Welcher Widerstand ist ein Messwiderstand? Kleine Werte gelten immer als einer. Größere zählen, wenn ein Messeingang daran hängt und der Laststrom hindurchfließt:
// 0,22 Ω am Sperrwandler oder 1 Ω an einer LED-Stromquelle sind genauso Messwiderstände wie 1 mΩ am Motor.
import { isPin, type Footprint } from '../model'
import { ohmOf } from '../parts/resolve'
import { comparePins, LIMIT_PIN } from '../parts/stageParts'
import { fetNets, isFet, prefix, type LimitCtx } from './derating'
import { tools } from './valueRules'

/** Bis zu diesem Wert ist ein Widerstand ohne weitere Anzeichen ein Messwiderstand (Ω, Richtwert); darüber zählen Messeingang und Laststrom, höchstens bis SENSE_MAX */
const PLAIN_MAX = 0.1, SENSE_MAX = 10
/** Filterwiderstand zwischen Messwiderstand und Eingang (Ω, Richtwert) */
export const FILTER_MAX = 1e4
export const PLUS = /^(SP[A-D1-3]?|CSP\d?|CS\+|IN\+|\+IN|IN_?P[A-D1-3]?|VIN\+|RS\+|SENSE\+|SENSE_?P|SNS\+|ISENP?\d?|IS_?P|ISENSE\+?|CS\d?|IN\d?\+|\d?IN\+)$/, MINUS = /^(SN[A-D1-3]?|CSN\d?|CS-|IN-|-IN|IN_?N[A-D1-3]?|VIN-|RS-|SENSE-|SENSE_?N|SNS-|ISENN\d?|IS_?N|ISENSE-|IN\d?-|\d?IN-)$/
/** Misst dieser Anschluss den Strom? Plus- oder Minuseingang, fester Grenzwert oder Komparatoreingang */
export function sensing(c: LimitCtx, f: Footprint, pin: string, num: string): boolean {
  if (!c.isIC(f)) return false
  const t = `${f.value} ${c.data(f)?.mpn ?? ''}`.toUpperCase(), r = pin.replace(/\s/g, ''); return PLUS.test(r) || MINUS.test(r) || LIMIT_PIN.some(q => q.re.test(t) && q.pin.test(r.replace(/_/g, ''))) || comparePins(t, f.pads.filter(isPin).map(p => p.num)).some(p => p.includes(num))
}
const kept = new WeakMap<LimitCtx, Map<Footprint, boolean>>()
export function isShunt(c: LimitCtx, f: Footprint): boolean {
  let m = kept.get(c); if (!m) kept.set(c, m = new Map()); const had = m.get(f); if (had !== undefined) return had
  const v = look(c, f); m.set(f, v); return v
}
function look(c: LimitCtx, f: Footprint): boolean {
  const n = c.nets(f), o = /^R/.test(prefix(f)) && n.length === 2 ? ohmOf(f) : undefined; if (!o || o <= 0 || o > SENSE_MAX) return false
  if (o <= PLAIN_MAX) return true
  const { isR, at } = tools(c), role = (g: Footprint, num: string) => c.roles(g).get(num) ?? ''
  // Laststrom: Am heißen Ende sitzt ein Leistungstransistor mit seiner Source, der Emitter eines Schalters oder der Schaltausgang eines Bausteins
  const loaded = (m: number) => !c.gnd(m) && at(m).some(q => q !== f && (isFet(c, q) ? fetNets(c, q).s === m : /^(Q|T)$/.test(prefix(q)) && q.pads.some(p => p.net === m && /^(E|EMITTER)$/.test(role(q, p.num)))))
  const heard = (m: number) => [m, ...at(m).filter(q => q !== f && isR(q) && (ohmOf(q) ?? 1e9) <= FILTER_MAX).map(q => c.far(q, m)[0]).filter(k => !c.gnd(k) && c.v(k) === undefined)].some(k => c.on(k).some(q => sensing(c, q.f, role(q.f, q.pad.num), q.pad.num)))
  return n.some(m => loaded(m) && heard(m)) && (n.some(c.gnd) || n.some(m => (c.v(m) ?? 0) > 0))
}
