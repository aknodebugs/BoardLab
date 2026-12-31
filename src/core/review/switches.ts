// MOSFETs als einzelne Schalter: Ein Doppelgehäuse hat zwei, mit Anschlüssen wie G1/S1/D1 und G2/S2/D2. Dazu die Paare, die zusammen eine Brücke bilden können.
import { isPin, type Footprint } from '../model'
import { fetChannel, fetNets, isFet, prefix, type LimitCtx } from './derating'
import { isShunt } from './shunts'

export interface Switch {
  /** eindeutig je Schalter: Q1 oder Q1.2 */ id: string; f: Footprint; g?: number; d?: number; s?: number; ch?: 'N' | 'P'
  /** Anschlüsse stehen am Symbol oder in der Bauteildatenbank, nicht nur nach der Bauform angenommen */ sure: boolean
  /** Kanalart nur aus der Beschaltung geschlossen (Source an Masse oder an der Versorgung) */ guess?: boolean
}
const KEYS = /^(G|GATE|S|SOURCE|D|DRAIN)_?([1-4A-DNP])$/
const kept = new WeakMap<LimitCtx, Switch[]>()
export function switchesOf(c: LimitCtx): Switch[] {
  const had = kept.get(c); if (had) return had
  const out = c.parts.flatMap((f): Switch[] => {
    const at = new Map<string, Set<number>>(), units = new Set<string>()
    // „S1/D2" ist ein gemeinsamer Anschluss
    for (const p of f.pads) if (isPin(p) && p.net) for (const r of (c.roles(f).get(p.num) ?? '').toUpperCase().split(/[/,]/)) { const m = KEYS.exec(r.trim()); if (m) { const k = m[1][0] + m[2]; (at.get(k) ?? at.set(k, new Set()).get(k)!).add(p.net); if (m[1][0] === 'G') units.add(m[2]) } }
    const paired = [...units].filter(k => at.has(`S${k}`))
    if (paired.length > 1 && /^(Q|T|M|U|IC|D)$/.test(prefix(f))) {
      const by = (re: RegExp) => f.pads.find(p => isPin(p) && p.net && re.test((c.roles(f).get(p.num) ?? '').toUpperCase()))?.net, one = (k: string) => { const l = at.get(k); return l?.size === 1 ? [...l][0] : undefined }
      return paired.map(k => {
        const s = one(`S${k}`), d = one(`D${k}`) ?? (at.has(`D${k}`) ? undefined : by(/^(D|DRAIN)$/)), known = k === 'N' || k === 'P' ? k : undefined
        const seen = s === undefined ? undefined : c.gnd(s) ? 'N' as const : (c.near(s) ?? 0) > 0 && !c.sw(s) ? 'P' as const : undefined; return { id: `${f.ref}.${k}`, f, g: one(`G${k}`), d, s, ch: known ?? seen, sure: true, ...(known ? {} : { guess: true }) }
      })
    }
    if (!isFet(c, f)) return []
    const q = fetNets(c, f); return [{ id: f.ref, f, g: q.g, d: q.d, s: q.s, ch: fetChannel(c, f), sure: q.sure }]
  })
  kept.set(c, out); return out
}

/** Zwei Schalter übereinander mit gemeinsamer Mitte. mixed: oben P-Kanal, beide Drains an der Mitte */
export interface Leg { mid: number; top: number; bot: number; hi: Switch[]; lo: Switch[]; mixed?: true }
export function legsOf(c: LimitCtx): Leg[] {
  const l = switchesOf(c).filter(q => q.g && q.d && q.s && q.d !== q.s), out: Leg[] = [], put = (mid: number, top: number, bot: number, hi: Switch, lo: Switch, mixed: boolean) => {
    let e = out.find(b => b.mid === mid && b.top === top && b.bot === bot && !!b.mixed === mixed); if (!e) out.push(e = { mid, top, bot, hi: [], lo: [], ...(mixed ? { mixed: true as const } : {}) }); if (!e.hi.includes(hi)) e.hi.push(hi); if (!e.lo.includes(lo)) e.lo.push(lo)
  }
  for (const hi of l) for (const lo of l) {
    if (hi === lo || lo.ch === 'P') continue
    if (hi.ch !== 'P' && hi.s === lo.d && !c.gnd(hi.s!) && hi.d !== lo.s && hi.g !== lo.g) put(hi.s!, hi.d!, lo.s!, hi, lo, false)
    if (hi.ch !== 'N' && hi.d === lo.d && hi.s !== lo.s && !c.gnd(hi.d!) && !c.gnd(hi.s!) && (hi.ch === 'P' || (c.near(hi.s!) ?? 0) > 0 && !c.sw(hi.s!)) && low(c, lo.s!)) put(hi.d!, hi.s!, lo.s!, hi, lo, true)
  }
  return out
}
/** Masse oder negative Schiene, auch hinter einem Messwiderstand */
export const low = (c: LimitCtx, n: number) => c.gnd(n) || (c.near(n) ?? 1) <= 0 || c.on(n).some(q => isShunt(c, q.f) && c.far(q.f, n).some(m => c.gnd(m) || (c.near(m) ?? 1) <= 0))
