// Stromgrenze einer Leistungsstufe: Messwiderstand, Verstärker und Vergleichsspannung ergeben den Strom, bei dem abgeschaltet wird. Ein Komparator lässt ihn knapp
// darunter beliebig lange fließen; ein Controller, der jeden Puls beim Scheitelwert beendet, nur für den Tastgrad. Für den Effektivwert müssen Messwiderstände, Transistoren und Spule reichen, und der Betriebsstrom muss darunter liegen.
import { isPin, type Footprint } from '../model'
import { catalogLimits } from '../parts/catalog'
import { coilOf } from '../export/partNumber'
import { mpnOf } from '../export/jlc'
import { overBridges } from './merged'
import { judged } from './outcome'
import { FILTER_MAX, fourPole, isShunt, sensing } from './shunts'
import { lowOhms } from './subjects'
import { switchesOf } from './switches'
import { ohmOf } from '../parts/resolve'
import { isRead, UNREAD } from '../parts/origin'
import { compareOut, comparePins, LIMIT_PIN, refOut, senseGain, shuntWatts } from '../parts/stageParts'
import { prefix, show } from './derating'
import { de, tools, type ValueCtx } from './valueRules'

/** Weitere Widerstände am Messeingang (Hysterese) stören nicht, wenn sie mindestens so viel größer sind als der Filterwiderstand und die Schwelle um höchstens SHIFT verschieben */
const BESIDE = 10, SHIFT = 0.1
/** Um so viel darf die Stromgrenze über dem Sättigungsstrom der Spule liegen, bevor gewarnt wird: Schwelle und Sättigungsangabe streuen je etwa 10 % (Richtwert) */
const SAT_SPREAD = 1.2

const mohm = (o: number) => `${de(o * 1e3, 2)} mΩ`

const what = 'Stromgrenze aus dem Messwiderstand'
export const tripCurrent = overBridges(judged([{ what, rules: ['trip-current'], of: lowOhms }], x => {
  const { limits: c, add, open, prove } = x, { text, role, isR, isC, at, resAt, names } = tools(c)
  const shunt = (f: Footprint) => isShunt(c, f), seen = new Set<string>()
  /** Bausteine, deren Schwelle oder Referenz nur aus Erfahrung stammt: Damit darf gewarnt, aber nichts bestätigt werden */
  const guess = new Set<string>()
  /** Spannung eines Netzes, auch hinter einem Teiler am Referenzausgang eines Controllers */
  const level = (n: number): number | undefined => {
    const own = (m: number) => c.v(m) ?? c.on(m).map(q => { const o = c.isIC(q.f) ? refOut(text(q.f), role(q.f, q.pad)) : undefined; if (o && !isRead(o.src)) guess.add(q.f.value); return o?.v[1] }).find(v => v !== undefined), v = own(n); if (v !== undefined) return v
    const rs = resAt(n), dn = rs.filter(r => c.gnd(r.to)), up = rs.filter(r => !c.gnd(r.to)), u = up.length === 1 && dn.length === 1 ? own(up[0].to) : undefined; return u !== undefined && up[0].ohm && dn[0].ohm ? u * dn[0].ohm / (up[0].ohm + dn[0].ohm) : undefined
  }
  /** Bausteineingänge, die dieses Netz messen: direkt oder hinter einem Filterwiderstand; k = Teilerfaktor, shift = Verschiebung durch eine Hysterese (V), tangled = Beschaltung nicht aufgelöst */
  const taps = (n: number, group: Footprint[]) => {
    const direct = c.on(n).filter(q => c.isIC(q.f)).map(q => ({ ...q, k: 1, net: n, shift: 0, tangled: '' })), via = resAt(n).filter(r => !group.includes(r.f) && r.ohm !== undefined && r.ohm <= FILTER_MAX && !c.gnd(r.to)).flatMap(r => {
      const rest = resAt(r.to).filter(q => q.f !== r.f), dn = rest.filter(q => c.gnd(q.to)), side = rest.filter(q => !c.gnd(q.to)), odd = [...dn.filter(q => !q.ohm), ...side.filter(q => !q.ohm || q.ohm < BESIDE * Math.max(r.ohm!, 1))]
      const g = dn.reduce((s, q) => s + 1 / (q.ohm ?? Infinity), 0), k = 1 / (1 + r.ohm! * g), shift = side.reduce((s, q) => s + Math.abs(c.v(q.to) ?? 5) * r.ohm! / (q.ohm ?? Infinity), 0); return c.on(r.to).filter(q => c.isIC(q.f)).map(q => ({ ...q, k, net: r.to, shift, tangled: names(odd.map(o => o.f)) }))
    })
    return [...direct, ...via]
  }
  /** Spannung, auf die ein Komparatoreingang an diesem Netz verglichen wird, auch hinter einem Filter */
  const compare = (n: number): { f: Footprint; vref: number | undefined; ref: number; k: number; out?: string }[] => [{ n, k: 1 }, ...resAt(n).filter(r => !c.gnd(r.to) && (r.ohm ?? 1e9) <= FILTER_MAX && at(r.to).every(f => f === r.f || isC(f) || c.isIC(f) || /^TP$/.test(prefix(f)))).map(r => ({ n: r.to, k: 1 }))].flatMap(({ n: m, k }) =>
    at(m).filter(c.isIC).flatMap(f => comparePins(text(f), f.pads.filter(isPin).map(p => p.num)).flatMap(pair => { const [a, b] = pair.map(q => f.pads.find(p => p.num === q)?.net ?? 0), ref = a === m ? b : b === m ? a : 0; return ref ? [{ f, vref: level(ref), ref, k, out: compareOut(text(f), pair[0]) }] : [] })))

  for (const f0 of c.parts) {
    if (!shunt(f0) || seen.has(f0.ref)) continue
    const [a, b] = c.nets(f0), group = at(a).filter(q => shunt(q) && c.nets(q).includes(b)); group.forEach(q => seen.add(q.ref))
    guess.clear(); const n = c.gnd(a) ? b : c.gnd(b) ? a : undefined; if (n === undefined) { group.forEach(q => open.push({ what, why: 'Messwiderstand in der Zuleitung, Schwelle nicht gerechnet', ref: q.ref })); continue }
    const r = 1 / group.reduce((s, q) => s + 1 / ohmOf(q)!, 0), trips: { v: [number, number, number]; gain: number; duty?: number; by: Footprint; way: string; src: string; refs: string[]; /** Ausgangspin des Komparators */ out?: string; dead?: boolean }[] = []
    for (const t of taps(n, group)) {
      const tt = text(t.f), rl = role(t.f, t.pad), pin = LIMIT_PIN.find(q => q.re.test(tt) && q.pin.test(rl.replace(/[\s_]/g, '')))
      if (t.tangled && (pin || sensing(c, t.f, rl, t.pad.num))) { group.forEach(q => open.push({ what, why: `Beschaltung am Messeingang von ${t.f.ref} nicht aufgelöst (${t.tangled})`, ref: q.ref })); continue }
      if (pin) { if (!isRead(pin.src)) guess.add(t.f.value); trips.push({ duty: pin.duty?.(tt), v: pin.v, gain: t.k, by: t.f, way: `${t.f.ref} (${t.f.value}) schaltet an ${rl} bei ${show(pin.v[1], 'V')} ab`, src: pin.src, refs: [t.f.ref] }); continue }
      const cmp = compare(t.net).filter(q => q.f === t.f)
      for (const q of cmp) { if (q.vref === undefined || q.vref <= 0) open.push({ what, why: `Vergleichsspannung an ${c.name(q.ref)} nicht bekannt`, ref: f0.ref }); else if (t.shift > SHIFT * q.vref) open.push({ what, why: `Hysterese an ${q.f.ref} verschiebt die Schwelle um bis zu ${show(t.shift, 'V')}`, ref: f0.ref }); else trips.push({ v: [q.vref * 0.98, q.vref, q.vref * 1.02], gain: t.k, by: q.f, way: `${q.f.ref} vergleicht mit ${show(q.vref, 'V')} an ${c.name(q.ref)}`, src: 'Strom = Vergleichsspannung / Messwiderstand', refs: [q.f.ref], out: q.out }) }
      if (cmp.length || !/^(IN\+|\+IN|INP|IN_?P|VIN\+|RS\+|SP|CSP|SENSE\+)\d?$/.test(rl.replace(/\s/g, ''))) continue
      const g = senseGain(tt); if (!g) continue
      const out = t.f.pads.find(p => p.net && /^(V?OUT\d?)$/.test(role(t.f, p)))?.net, rf = t.f.pads.find(p => p.net && /^V?REF\d?$/.test(role(t.f, p)))?.net, v0 = rf === undefined ? 0 : level(rf); if (!out) continue
      for (const q of compare(out)) {
        if (q.vref === undefined || v0 === undefined) { open.push({ what, why: q.vref === undefined ? `Vergleichsspannung an ${c.name(q.ref)} nicht bekannt` : `Bezugsspannung von ${t.f.ref} nicht bekannt`, ref: f0.ref }); continue }
        const v = q.vref - v0; if (v <= 0) continue
        trips.push({ v: [v * 0.96, v, v * 1.04], gain: g.gain * t.k, by: q.f, way: `${t.f.ref} (${t.f.value}) verstärkt ${g.gain}-fach, ${q.f.ref} vergleicht mit ${show(q.vref, 'V')} an ${c.name(q.ref)}`, src: `${g.src}; Strom = Vergleichsspannung / (Verstärkung · Messwiderstand)`, refs: [t.f.ref, q.f.ref], out: q.out })
      }
    }
    // Ein Komparator, dessen Ausgang nirgends hinführt, schaltet nichts ab
    for (const q of trips) if (q.out !== undefined) {
      const o = q.by.pads.find(p => p.num === q.out), rest = o?.net ? at(o.net).filter(f => f !== q.by && !/^(TP|H|MH)$/.test(prefix(f))) : [], live = rest.filter(f => !isC(f) && !(isR(f) && c.far(f, o!.net).every(m => c.gnd(m) || c.on(m).some(e => e.f === q.by) || (c.v(m) ?? 0) > 0 || c.on(m).every(e => e.f === f))) && !/^(D|LED|LD)$/.test(prefix(f)))
      if (!live.length) { add('warn', 'trip-current', `${q.by.ref}: Ausgang des Überstrom-Komparators ${rest.length ? 'führt nur an einen Widerstand' : 'ist nicht angeschlossen'}, bei Überstrom schaltet nichts ab`, `${q.way}. An Pin ${q.out} hängt ${rest.length ? `nur ${names(rest)}` : 'kein weiteres Bauteil'}: Weder ein Treiber noch ein Controller erfährt vom Überstrom. Den Ausgang an die Freigabe des Treibers oder an einen Eingang des Controllers legen.`, 'Netzliste; Anschlussbelegung des Komparators', [q.by.ref, ...group.map(g => g.ref)], q.by.at); q.dead = true }
    }
    if (trips.length && trips.every(q => q.dead)) { group.forEach(q => open.push({ what, why: 'der Komparator hinter dem Messwiderstand hat keine Wirkung', ref: q.ref })); continue }
    const t = trips.filter(q => !q.dead).sort((p, q) => p.v[1] / p.gain - q.v[1] / q.gain)[0]
    // Ein Messwiderstand ohne gefundene Schwelle ist nicht „in Ordnung": Die Grenze kann im Baustein, in der Firmware oder nirgends stehen
    if (!t) { if (open.some(o => o.what === what && group.some(q => q.ref === o.ref))) { group.forEach(q => { if (!open.some(o => o.ref === q.ref)) open.push({ what, why: open.find(o => group.some(g => g.ref === o.ref))!.why, ref: q.ref }) }); continue } const ic = taps(n, group).find(q => sensing(c, q.f, role(q.f, q.pad), q.pad.num))?.f ?? taps(n, group)[0]?.f; group.forEach(q => open.push({ what, why: ic ? `Schwelle hinter ${ic.value} nicht hinterlegt: fest im Baustein, einstellbar oder in der Firmware` : 'kein Messeingang an diesem Widerstand gefunden', ref: q.ref })); continue }
    const [lo, typ, hi] = t.v.map(v => v / t.gain / r), say = `${names(group)} (zusammen ${mohm(r)}) in ${c.name(n)}: ${t.way}. Das sind ${show(typ, 'A')}${t.duty ? ' Scheitelwert' : ''}, mit Toleranz ${show(lo, 'A')} bis ${show(hi, 'A')}.`, refs = [...group.map(q => q.ref), ...t.refs]
    // Beendet der Controller jeden Puls beim Scheitelwert, zählt für die Wärme der Effektivwert: mindestens der eines Dreiecks (lückender Betrieb), höchstens der eines Rechtecks
    const [rmin, rmax] = t.duty ? [Math.sqrt(t.duty / 3), Math.sqrt(t.duty)] : [1, 1], pct = `${de(100 * (t.duty ?? 1), 0)} %`, rms = (i: number) => t.duty ? `${show(i * rmin, 'A')} bis ${show(i * rmax, 'A')} effektiv` : show(i, 'A')
    // Messwiderstände: Der Strom teilt sich nach dem Leitwert. Ein kleinerer Nachbar bekommt den größten Teil
    const uneven = new Set(group.map(q => ohmOf(q))).size > 1, loads = group.map(q => ({ q, i: typ * r / ohmOf(q)!, w: shuntWatts(q) })), hot = loads.filter(l => l.w).map(l => ({ ...l, p: (l.i * rmin) ** 2 * ohmOf(l.q)!, top: (l.i * rmax) ** 2 * ohmOf(l.q)! })).sort((p, q) => q.p / q.w!.w - p.p / p.w!.w)[0]
    const over: string[] = [], src = [t.src], lack: string[] = []; let gray: string | undefined
    if (hot && hot.p > hot.w!.w) { over.push(`${hot.q.ref} (${mohm(ohmOf(hot.q)!)}) führt davon ${rms(hot.i)} und setzt ${t.duty ? 'mindestens ' : ''}${show(hot.p, 'W')} um, gebaut ist er für ${show(hot.w!.w, 'W')}${uneven ? '. Die parallelen Messwiderstände haben verschiedene Werte, darum trägt der kleinste den größten Teil' : ''}`); src.push(hot.w!.src) }
    else if (hot && hot.top > hot.w!.w) gray = `${hot.q.ref} setzt bei ${show(typ, 'A')} Scheitelstrom und ${pct} Tastgrad je nach Stromform ${show(hot.p, 'W')} bis ${show(hot.top, 'W')} um, gebaut ist er für ${show(hot.w!.w, 'W')}`
    // Transistoren, deren Strom durch diesen Widerstand fließt; parallele teilen sich ihn
    const fs = switchesOf(c).filter(q => q.s === n).map(({ f: q, d, s }) => ({ q, d, s })), legs = [...new Set(fs.map(q => q.d))].map(d => fs.filter(q => q.d === d))
    for (const l of legs) { const im = l.map(q => c.data(q.q)?.idMax), sum = im.every(i => i) ? im.reduce((s, i) => s! + i!, 0)! : undefined; if (sum === undefined) { lack.push(`Drain-Strom von ${names(l.map(q => q.q))} nicht bekannt`); continue }
      if (typ * rmin > sum) { over.push(`${names(l.map(q => q.q))} ${l.length > 1 ? 'vertragen zusammen' : 'verträgt'} höchstens ${show(sum, 'A')} Dauerstrom`); refs.push(...l.map(q => q.q.ref)); src.push('höchster Drain-Strom des Typs') } else if (typ * rmax > sum) gray ??= `${names(l.map(q => q.q))} führt je nach Stromform ${rms(typ)}, erlaubt sind ${show(sum, 'A')} Dauerstrom` }
    // Spule am Schalter: über dem Sättigungsstrom steigt der Strom ungebremst, hier zählt der Scheitelwert
    for (const l of legs) for (const s of at(l[0].d ?? 0).filter(q => /^L$/.test(prefix(q)))) { const i = coilOf(mpnOf(s.props))?.amps ?? catalogLimits(s)?.amps; if (!i) lack.push(`Sättigungsstrom von ${s.ref} nicht bekannt`); if (i && typ > i * SAT_SPREAD) { over.push(`${s.ref} (${s.value}) ist für ${show(i, 'A')} gebaut und geht darüber in die Sättigung`); refs.push(s.ref); src.push('Nennstrom der Spule aus Teilenummer oder Katalogtext') } }
    if (over.length) add('warn', 'trip-current', `${t.by.ref}: Abschaltung erst bei ${show(typ, 'A')}, ${over.length === 1 && hot && over[0].startsWith(hot.q.ref) ? `${hot.q.ref} verträgt weniger` : 'dafür sind die Teile zu klein'}`, `${say} ${t.duty ? `${t.by.ref} beendet jeden Puls bei diesem Scheitelwert, der Tastgrad reicht bis ${pct}; bei Überlast fließt so ${rms(typ)}.` : 'Knapp darunter schaltet nichts ab, der Strom fließt beliebig lange.'} ${over.join('. ')}. Vergleichsspannung oder Messwiderstand so wählen, dass vorher abgeschaltet wird.`, [...new Set(src)].join('; '), [...new Set(refs)], f0.at)
    else {
      const want = c.amps(n), dark = loads.find(l => !l.w), cut = `Abschaltung bei ${show(typ, 'A')} gerechnet`
      group.forEach(q => prove(q.ref, [[!guess.size, `${cut}; Schwelle oder Referenz von ${[...guess].join(', ')} ist aber ${UNREAD}`], [!dark, `${cut}, Nennleistung des Messwiderstands nicht bekannt`], [legs.length, `${cut}, kein Transistor am Messwiderstand; was den Strom noch führt, ist nicht erkannt`], [!gray, gray ?? ''], [!lack.length, `${cut}, ${lack[0]}`], [want !== undefined, `${cut}, Betriebsstrom an ${c.name(n)} nicht eingetragen`]]))
      if (uneven) add('info', 'trip-current', `${names(group)}: parallele Messwiderstände mit verschiedenen Werten`, `${say} ${loads.map(l => `${l.q.ref} ${mohm(ohmOf(l.q)!)}: ${show(l.i, 'A')}`).join(', ')}. Der Strom teilt sich ungleich; meist sollen parallele Messwiderstände gleich sein.`, 'Stromteilung nach dem Leitwert', refs, f0.at)
    }
    const want = c.amps(n); if (want && want > lo) add('warn', 'trip-current', `${t.by.ref}: schaltet schon bei ${show(lo, 'A')} ab, ${c.name(n)} führt ${show(want, 'A')}`, `${say} Eingetragen sind ${show(want, 'A')} an ${c.name(n)}: Der Schutz löst im Betrieb aus.`, src[0], refs, f0.at)
  }
  for (const f of lowOhms(x)) if (!shunt(f)) open.push({ what, why: fourPole(c, f) ? 'vierpoliger Messwiderstand, Schwelle nicht gerechnet' : `${show(ohmOf(f) ?? 0, 'Ω')}, aber kein Messeingang erkannt; ob es ein Messwiderstand ist, steht nicht fest`, ref: f.ref })
}))

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const TRIP_INFO: Record<string, [checked: string, limit: string]> = {
  'trip-current': ['Abschaltstrom aus Messwiderstand, Verstärkung und Vergleichsspannung', 'unter Nennleistung der Messwiderstände und Drain-Strom (bei Abschaltung je Puls mit dem Effektivwert), unter dem Sättigungsstrom, über dem Betriebsstrom']
}
