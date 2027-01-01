// Schwellen mit Toleranz: Reglerausgang aus dem Teiler gegen die Verbraucher, Teiler am Freigabe-Eingang gegen die Versorgung, Ansprechschwelle
// eines Komparators und Z-Dioden gegen die Grenzwerte dahinter. Gerechnet wird mit dem Nennwert und im ungünstigsten Fall. Gemeldet wird nur, wenn
// beide Seiten bekannt sind; sonst steht der Punkt mit der fehlenden Angabe in „nicht geprüft". Unter 3 % Abstand bleibt es beim Hinweis.
import { ADJ_PIN, boardDivider, FB_PIN } from '../circuit/feedback'
import { espChip, isMcuName } from '../parts/mcuPins'
import { isPin, type Footprint } from '../model'
import { gelesen } from '../parts/origin'
import { partValue } from '../circuit/values'
import { vrefFor } from '../circuit/vref'
import { regRow, shuntRef, vrefOf, zenerModel } from '../sim/models'
import { fetNets, isFet, prefix, ratedVolts, resWatts, show, tvsLimits, VGS_MAX } from './derating'
import { diodeEnds } from './diodes'
import { de, tools, type ValueCtx } from './valueRules'
import { channelByName, regulatorNets, zenerVolts } from './voltages'

/** Unter diesem Abstand zur Grenze nur ein Hinweis (Richtwert: so genau sind Teiler, Referenz und Grenzwert zusammen nicht bekannt) */
const NEAR = 0.03
/** Toleranz eines Widerstands ohne Angabe: 1 %, der übliche Bestellwert (Richtwert) */
const R_TOL = 0.01
const TOL_TEXT = 'Widerstände ± 1 %, soweit nichts anderes angegeben ist'
/** Einschaltschwelle am Freigabe-Eingang (V): kleinste, übliche, größte */
const EN_TH: { re: RegExp; v: [number, number, number]; src: string }[] = [
  { re: /TPS54202(?!\d)/, v: [1.1, 1.21, 1.28], src: gelesen('TI TPS54202 (SLVSD26C)', 'Tab. „Electrical Characteristics": Enable threshold, rising 1,21 V, höchstens 1,28 V', '2026-12-31') },
  { re: /LMR1[46]006|DRV832[03]R/, v: [1.05, 1.25, 1.38], src: gelesen('TI LMR16006 (SNVSA24), im DRV832xR als LMR16006X eingebaut', 'Kap. 7.5: Rising SHDN Threshold 1,05 bis 1,38 V', '2026-12-31') }
]
/** Komparatoren mit genormter Belegung: Pins (Eingang +, Eingang −) im 8- bzw. 14-poligen Gehäuse */
const COMP: [RegExp, number, [string, string][]][] = [
  [/(?<![A-Z0-9])(?:LM(?:[123]39|2901)|LMV339)(?!\d)/, 14, [['5', '4'], ['7', '6'], ['9', '8'], ['11', '10']]], [/(?<![A-Z0-9])(?:LM(?:[123]93|2903)|TLV?(?:2903|393)|LMV393|TL331)(?!\d)/, 8, [['3', '2'], ['5', '6']]], [/(?<![A-Z0-9])LM[123]11(?!\d)/, 8, [['2', '3']]]
]
const OPTO_ANY = /(PC|EL|LTV-?)8\d7|TLP\d{3}|4N[23]\d|CNY17|K1010|FOD8|SFH6|VO6\d|ISOLATOR|OPTOCOUPLER|OPTOKOPPLER/
const COMP_SRC = 'Pinbelegung: TI SLCS005 (LM393), SLCS006 (LM339), SLCS007 (LM311); Schwelle = Vergleichsspannung · (R1 + R2) / R2'

export function thresholds(x: ValueCtx): void {
  const { limits: c, add, open } = x, board = c.board, { text, role, isR, isC, at, resAt, rail, nominal, names } = tools(c)
  const tolOf = (f: Footprint) => partValue(f, 'Ω').value?.tol ?? R_TOL
  /** Versorgungsanschluss eines Bausteins mit bekannter Betriebsspannung an diesem Netz */
  const users = (n: number) => at(n).flatMap(f => { const d = c.data(f); if (!d || (!d.vccMax && !d.vccMin) || regulatorNets(board, f, c.gnd, c.roles(f))) return []
    const p = f.pads.find(q => q.net === n && isPin(q) && (d.supplyPin ? role(f, q) === d.supplyPin : /^([AD]?V(CC|DD)[A-Z]?\d{0,2}|VDD_?IO\d?|IOVDD|VCC[AB]|3V3|VDD3P3\w*)$/.test(role(f, q)))); return p ? [{ f, p, lo: d.vccMin, hi: d.vccMax }] : [] })

  // ---------------------------------------------------------------- Reglerausgang aus dem Teiler gegen die Verbraucher
  for (const f of c.parts) {
    if (!c.isIC(f)) continue
    const g = regulatorNets(board, f, c.gnd, c.roles(f)), vr = vrefFor(f, text(f)), coil = g?.sw ? at(g.sw).find(q => prefix(q) === 'L' && c.nets(q).length === 2) : undefined, out = g?.out ?? (coil && c.far(coil, g!.sw!)[0]); if (!out) continue
    const fb = f.pads.find(p => p.net && FB_PIN.test(role(f, p)) || p.net && ADJ_PIN.test(role(f, p))); if (!fb || fb.net === out) continue
    const d = boardDivider(board, fb.net, out, c.gnd, m => (c.v(m) ?? 0) > 0 && m !== out), l = users(out)
    if (!vr) { if (d && l.length) open.push({ what: 'Ausgangsspannung des Reglers gegen die Verbraucher', why: `Referenzspannung von ${f.value} nicht hinterlegt`, ref: f.ref }); continue }
    if (!d || !l.length) continue
    if (vr.loose) { open.push({ what: 'Ausgangsspannung des Reglers gegen die Verbraucher', why: `Streuung der Referenz von ${f.value} steht nicht im gelesenen Teil des Datenblatts`, ref: f.ref }); continue }
    const legs = at(fb.net).filter(isR), t = Math.max(R_TOL, ...legs.map(tolOf)), k = vr.iadj === undefined ? 1 / d.k - 1 : d.k / (1 - d.k) /* Referenz am oberen Widerstand */, typ = vr.typ * (1 + k) + (vr.iadj ?? 0) * d.rth / (1 - d.k), hi = vr.max * (1 + k * (1 + t) / (1 - t)) + 2 * (vr.iadj ?? 0) * d.rth / (1 - d.k), lo = vr.min * (1 + k * (1 - t) / (1 + t))
    const top = l.filter(u => u.hi !== undefined).sort((a, b) => a.hi! - b.hi!)[0], low = l.filter(u => u.lo !== undefined).sort((a, b) => b.lo! - a.lo!)[0]
    const say = `${names(legs)} stellen an ${f.ref} (${f.value}) ${show(typ, 'V')} ein, je nach Toleranz ${show(lo, 'V')} bis ${show(hi, 'V')} (Referenz ${de(vr.min, 3)} bis ${de(vr.max, 3)} V${vr.iadj ? ' zwischen Ausgang und ADJ, dazu der Strom aus ADJ' : ''}, ${TOL_TEXT}).`
    if (top && hi > top.hi! * 1.001) add(typ > top.hi! * 1.01 ? 'error' : hi > top.hi! * (1 + NEAR) ? 'warn' : 'info', 'fb-range', `${c.name(out)}: bis ${show(hi, 'V')} aus dem Teiler, ${top.f.ref} (${top.f.value}) verträgt ${show(top.hi!, 'V')}`, `${say} Der Anschluss ${role(top.f, top.p)} von ${top.f.ref} ist für höchstens ${show(top.hi!, 'V')} gebaut. Teiler auf eine kleinere Spannung auslegen oder genauere Widerstände nehmen.`, vr.src, [...legs.map(q => q.ref), f.ref, top.f.ref], legs[0]?.at)
    else if (low && lo < low.lo! * 0.999) add(typ < low.lo! * 0.99 ? 'error' : lo < low.lo! * (1 - NEAR) ? 'warn' : 'info', 'fb-range', `${c.name(out)}: nur ${show(lo, 'V')} aus dem Teiler, ${low.f.ref} (${low.f.value}) braucht ${show(low.lo!, 'V')}`, `${say} ${low.f.ref} arbeitet erst ab ${show(low.lo!, 'V')} sicher. Teiler auf eine höhere Spannung auslegen.`, vr.src, [...legs.map(q => q.ref), f.ref, low.f.ref], legs[0]?.at)
  }

  // ---------------------------------------------------------------- Teiler am Freigabe-Eingang gegen den Versorgungsbereich
  for (const f of c.parts) {
    if (!c.isIC(f)) continue
    // Ein Baustein mit eingebautem Regler hat mehrere: geprüft wird der, an dem ein Teiler hängt
    const ens = f.pads.filter(p => p.net && isPin(p) && /^#?N?(EN|ENABLE|SHDN|EN\/UVLO|UVLO|UVLO\/EN|ON\/OFF)#?$/.test(role(f, p))), en = ens.find(p => resAt(p.net).some(r => c.gnd(r.to)) && resAt(p.net).some(r => !c.gnd(r.to))) ?? ens[0]; if (!en || c.gnd(en.net) || !/TPS54|LMR|DRV832|regulator|converter/i.test(`${text(f)} ${f.lib}`) && !regulatorNets(board, f, c.gnd, c.roles(f))) continue
    const rs = resAt(en.net), dn = rs.filter(r => c.gnd(r.to)), up = rs.filter(r => !c.gnd(r.to)); if (dn.length !== 1 || up.length !== 1 || at(en.net).some(q => q !== f && !isR(q) && !isC(q) && !/^(TP|J|JP)$/.test(prefix(q)))) continue
    const [u, l] = [up[0], dn[0]], v = c.volts.get(u.to), row = regRow(text(f)), th = EN_TH.find(q => q.re.test(text(f))) ?? (row?.ven && row.trust === 'datenblatt' ? { v: [0.9 * row.ven, row.ven, 1.1 * row.ven], src: `${row.src}; Streuung ± 10 % angenommen (Richtwert)` } : undefined), what = 'Einschaltschwelle am Freigabe-Teiler'
    if (u.ohm === undefined || l.ohm === undefined) { open.push({ what, why: 'Widerstandswert nicht lesbar', ref: f.ref }); continue }
    if (!th) { open.push({ what, why: `Schwelle von ${f.value} nicht hinterlegt`, ref: f.ref }); continue }
    if (!v || v.nom <= 0 || c.volts.get(u.to)!.sources.every(q => q.kind === 'teiler')) { open.push({ what, why: `Spannung an ${c.name(u.to)} nicht bekannt`, ref: f.ref }); continue }
    const tu = tolOf(u.f), tl = tolOf(l.f), k = u.ohm / l.ohm, typ = th.v[1] * (1 + k), hi = th.v[2] * (1 + k * (1 + tu) / (1 - tl)), min = v.min ?? v.nom
    if (hi <= min) continue
    const never = typ > v.nom * 1.001
    add(never ? 'error' : hi > min * (1 + NEAR) ? 'warn' : 'info', 'enable-divider', `${f.ref} (${f.value}) startet erst ab ${show(never ? typ : hi, 'V')}, ${c.name(u.to)} führt ${v.min !== undefined && v.min < v.nom ? `${show(v.min, 'V')} bis ` : ''}${show(v.nom, 'V')}`, `${u.f.ref} und ${l.f.ref} teilen ${c.name(u.to)} auf ${role(f, en)} (Pin ${en.num}). Der Baustein schaltet bei ${de(th.v[1], 2)} V ein, je nach Exemplar ${de(th.v[0], 2)} bis ${de(th.v[2], 2)} V: Das sind ${show(typ, 'V')}, im ungünstigsten Fall ${show(hi, 'V')} am Eingang (${TOL_TEXT}). ${never ? 'So läuft er nie an.' : 'Bei der kleinsten Versorgung läuft er nicht sicher an.'} Oberen Widerstand kleiner oder unteren größer wählen.`, th.src, [u.f.ref, l.f.ref, f.ref], u.f.at)
  }

  // ---------------------------------------------------------------- Ansprechschwelle eines Komparators gegen die Grenzwerte der überwachten Schiene
  /** Netz, das nur ein Teiler zwischen einer Schiene und Masse festlegt */
  const tap = (n: number, self: Footprint) => {
    // Rückführung vom eigenen Ausgang (Hysterese): verschiebt die Schwelle um das Verhältnis zum Teiler; bis ein Zehntel zählt sie als Streuung
    const all = resAt(n), mine = c.nets(self), rs = all.filter(r => c.gnd(r.to) || rail(r.to) !== undefined || !mine.includes(r.to)), back = all.filter(r => !rs.includes(r))
    const dn = rs.filter(r => c.gnd(r.to)), up = rs.filter(r => !c.gnd(r.to)); if (dn.length !== 1 || up.length !== 1 || !dn[0].ohm || !up[0].ohm || back.some(r => !r.ohm)) return undefined
    const shift = back.reduce((s, r) => s + dn[0].ohm! * up[0].ohm! / (dn[0].ohm! + up[0].ohm!) / r.ohm!, 0); if (shift > 0.1) return undefined
    return at(n).some(q => q !== self && !isR(q) && !isC(q) && !c.isIC(q) && !/^(TP|D)$/.test(prefix(q))) ? undefined : { from: up[0].to, k: up[0].ohm / dn[0].ohm, up: up[0].f, dn: dn[0].f, shift }
  }
  /** kleinster Grenzwert der Teile, die an dieser Schiene hängen */
  const weakest = (n: number) => at(n).flatMap((q): { f: Footprint; v: number; what: string }[] => {
    if (isC(q) && c.far(q, n).some(c.gnd)) { const u = ratedVolts(q); return u ? [{ f: q, v: u.v, what: 'Nennspannung' }] : [] }
    if (isFet(c, q)) { const t = fetNets(c, q), v = c.data(q)?.vdsMax; return v && t.d === n && t.s && c.gnd(t.s) ? [{ f: q, v, what: 'Sperrspannung' }] : [] }
    if (!c.isIC(q)) return []
    const d = c.data(q), g = regulatorNets(board, q, c.gnd, c.roles(q)), v = g?.inp === n ? d?.vinMax : !g && q.pads.some(p => p.net === n && /^([AD]?V(CC|DD|M|S)[A-Z]?\d?|V\+|VBB)$/.test(role(q, p))) ? d?.vccMax : undefined; return v ? [{ f: q, v, what: 'höchste Betriebsspannung' }] : []
  }).sort((a, b) => a.v - b.v)[0]
  /** Schwelle an der überwachten Schiene beurteilen; vlo bis vhi ist die Streuung der Vergleichsspannung vr */
  const level = (f: Footprint, s: NonNullable<ReturnType<typeof tap>>, lim: NonNullable<ReturnType<typeof weakest>>, vr: number, vlo: number, vhi: number, against: string, pins: string, spread: string, src: string) => {
    const vn = nominal(s.from), typ = vr * (1 + s.k), t1 = tolOf(s.up), t2 = tolOf(s.dn), hi = vhi * (1 + s.k * (1 + t1) / (1 - t2)), lo = vlo * (1 + s.k * (1 - t1) / (1 + t2))
    const say = `${s.up.ref} und ${s.dn.ref} teilen ${c.name(s.from)}; ${against} spricht ${f.ref} (${pins}) bei ${show(typ, 'V')} an, je nach Toleranz ${show(lo, 'V')} bis ${show(hi, 'V')} (${TOL_TEXT}, ${spread}).`
    // Eine Überwachung nach oben: Die Schwelle liegt über der Nennspannung oder diese ist nicht bekannt und der Grenzwert schon überschritten
    if (typ > (vn ?? 0) && hi > lim.v * 1.001 && (vn === undefined || typ > vn * 1.02)) add(typ > lim.v * (1 + NEAR) || hi > lim.v * (1 + NEAR) ? 'warn' : 'info', 'trip-level', `${f.ref}: Schutz an ${c.name(s.from)} greift erst bei ${show(typ, 'V')}, ${lim.f.ref} hält ${show(lim.v, 'V')}`, `${say} ${lim.what} von ${lim.f.ref} (${lim.f.value}): ${show(lim.v, 'V')}. Die Schwelle gehört darunter.`, src, [s.up.ref, s.dn.ref, f.ref, lim.f.ref], s.up.at)
    else if (vn && lo < vn && hi > vn) add(lo < vn * (1 - NEAR) && hi > vn * (1 + NEAR) ? 'warn' : 'info', 'trip-level', `${f.ref}: Schwelle an ${c.name(s.from)} liegt bei ${show(typ, 'V')}, also an der Betriebsspannung ${show(vn, 'V')}`, `${say} ${c.name(s.from)} führt im Betrieb ${show(vn, 'V')}: Der Vergleich kippt je nach Exemplar schon im normalen Betrieb. Schwelle weiter weg legen.`, src, [s.up.ref, s.dn.ref, f.ref], s.up.at)
  }
  for (const f of c.parts) {
    const w = c.isIC(f) && COMP.find(([re]) => re.test(text(f))); if (!w || f.pads.filter(p => /^\d+$/.test(p.num)).length !== w[1]) continue
    for (const pair of w[2]) {
      const [a, b] = pair.map(q => f.pads.find(p => p.num === q)?.net ?? 0); if (!a || !b || a === b) continue
      for (const [m, ref] of [[a, b], [b, a]]) {
        const s = tap(m, f), r = tap(ref, f), vr = c.v(ref); if (!s || (nominal(s.from) ?? 0) < 0) continue
        if (r && r.from === s.from) break // beide Seiten aus derselben Schiene: ein Brückenvergleich, keine Schwelle
        // Gemessen wird die Seite an der höheren oder unbekannten Schiene; die andere ist die Vergleichsspannung
        const lim = weakest(s.from), vm = nominal(s.from), vx = r && nominal(r.from)
        if (r && (vm === undefined ? !lim : vx !== undefined && vx >= vm)) continue
        const what = 'Ansprechschwelle des Komparators'
        if (vr === undefined || vr <= 0) { if (lim) open.push({ what, why: `Vergleichsspannung an ${c.name(ref)} nicht bekannt`, ref: f.ref }); continue }
        if (!lim) { open.push({ what, why: `kein Grenzwert an ${c.name(s.from)} bekannt`, ref: f.ref }); continue }
        level(f, s, lim, vr, vr * (0.98 - s.shift), vr * (1.02 + s.shift), `gegen ${show(vr, 'V')} an ${c.name(ref)}`, `Pins ${pair.join(' und ')}`, `Vergleichsspannung ± 2 %${s.shift ? `, Hysterese ± ${de(s.shift * 100, 1)} %` : ''}, Richtwert`, COMP_SRC)
        break
      }
    }
  }

  /**
   * Regelt die Referenz diese Schiene? Entweder steuert ihre Kathode einen Stelltransistor, dessen Ausgang die Schiene ist (die andere Seite führt mehr
   * Spannung), – beim NPN der Emitter, beim PNP der Kollektor –, oder einen Optokoppler, dessen Ausgang an die Rückführung eines Reglers geht. Geht er an etwas anderes (Freigabe,
   * Gate, Transistor, Klemme, Relais), meldet er nur: dann ist es eine Überwachung. Hängt dort außer Widerständen und Kondensatoren nichts, gilt er als Rückführung,
   * wenn der Sollwert auf 5 % zur Schiene passt. undefined: nicht zu erkennen.
   */
  const regulates = (rail0: number, hops: number[], set: number): boolean | undefined => {
    const vn = nominal(rail0), l = [...new Set(hops.flatMap(at))]; let dark = false
    if (l.some(q => { if (!/^(Q|T)$/.test(prefix(q)) || !c.nets(q).includes(rail0)) return false
      const t = isFet(c, q) ? fetNets(c, q) : undefined, ctl = t ? t.g : q.pads.find(p => p.net && /^(B|BASE)$/.test(role(q, p)))?.net, other = c.nets(q).find(n => n !== rail0 && n !== ctl); if (!ctl || !hops.includes(ctl) || !other || c.gnd(other)) return false
      const v = nominal(other); if (v !== undefined && vn !== undefined) return v > vn * 1.02
      // Ein P-Kanal vor der Schiene ist Stelltransistor oder nur Schalter. Einregeln kann er nichts, was über seinem Eingang liegt
      if (t && t.d === rail0 && channelByName(q) === 'P') { if (v === undefined) dark = true; return v !== undefined && set < v * 0.98 }
      return t ? t.s === rail0 && channelByName(q) !== 'P' : (c.data(q)?.polarity === 'PNP' ? /^(C|COLLECTOR|KOLLEKTOR)$/ : c.data(q)?.polarity === 'NPN' ? /^(E|EMITTER)$/ : /^$/).test(role(q, q.pads.find(p => p.net === rail0)!)) })) return true
    if (dark) return undefined
    return l.some(q => { if (!OPTO_ANY.test(text(q)) || !q.pads.some(p => p.net && hops.includes(p.net) && /^(A|K|ANODE|CATHODE|KATHODE|C)$/.test(role(q, p)) || p.net && hops.includes(p.net) && /^[12]$/.test(p.num))) return false
      const out = c.nets(q).filter(n => !hops.includes(n) && !c.gnd(n) && rail(n) === undefined && q.pads.some(p => p.net === n && (/^(C|E|COLLECTOR|EMITTER|VO|OUT)$/.test(role(q, p)) || +p.num > 2))), seen = [...out]; for (const n of seen) for (const f of at(n)) if (isR(f) && seen.length < 6) for (const m of c.far(f, n)) if (!c.gnd(m) && rail(m) === undefined && !seen.includes(m)) seen.push(m)
      const pins = seen.flatMap(n => at(n).filter(f => f !== q && c.isIC(f)).flatMap(f => f.pads.filter(p => p.net === n).map(p => role(f, p)))), loop = pins.some(x => /^(FB|FB\d|COMP|COMP\d|VFB|INV|EA-?|EAIN|VC|ITH|FEEDBACK|VSENSE|1?IN-|OPTO|CTL?|CONTROL)$/.test(x))
      const other = seen.some(n => at(n).some(f => f !== q && !isR(f) && !isC(f) && prefix(f) !== 'TP'))
      return loop || !other && vn !== undefined && Math.abs(set - vn) < 0.05 * vn })
  }
  // Einstellbare Referenz mit REF an einer fremden Schiene: Sie schaltet dort als Komparator mit fester Schwelle. Am eigenen Ausgang ist sie eine Z-Diode
  for (const f of c.parts) {
    const r = shuntRef(text(f)), pin = (re: RegExp) => f.pads.find(p => p.net && re.test(role(f, p)))?.net, rf = r && pin(/^(REF|R|VREF|ADJ)$/), k = r && pin(/^(K|C|CATHODE|KATHODE)$/), a = r && pin(/^(A|ANODE)$/); if (!r || !rf || !k || !a || rf === k) continue
    const s = c.gnd(a) ? tap(rf, f) : undefined; if (!s || s.from === k) continue
    // Schaltet er einen Transistor in dieser Schiene, zählt, was dahinter liegt: Dafür ist die Abschaltung da
    const hops = [k]; for (const n of hops) for (const q of at(n)) if (hops.length < 8 && (isR(q) || /^(Q|T|D)$/.test(prefix(q)) && !isFet(c, q))) for (const m of c.far(q, n)) if (!c.gnd(m) && m !== s.from && m !== rf && rail(m) === undefined && !hops.includes(m)) hops.push(m)
    // Wirkt die Kathode auf die gemessene Schiene zurück, ist es ein Regelkreis und die Schwelle der Sollwert, kein Grenzwert
    const loop = regulates(s.from, hops, r.vref * (1 + s.k)); if (loop) continue
    if (loop === undefined) { open.push({ what: 'Ansprechschwelle des Komparators', why: `ob ${f.ref} ${c.name(s.from)} regelt oder überwacht, ist ohne die Spannung vor dem Schalttransistor nicht zu erkennen`, ref: f.ref }); continue }
    const sw = hops.flatMap(at).find(q => { const t = isFet(c, q) ? fetNets(c, q) : undefined; return !!t?.g && hops.includes(t.g) && !!t.d && (t.s === s.from || t.d === s.from) }), t = sw && fetNets(c, sw), after = t && (t.s === s.from ? t.d : t.s)
    const lim = [...(after && !c.gnd(after) ? [weakest(after)] : []), weakest(s.from)].filter(q => q !== undefined).sort((x, y) => x.v - y.v)[0]
    if (!lim) { open.push({ what: 'Ansprechschwelle des Komparators', why: `kein Grenzwert an ${c.name(after ?? s.from)} bekannt`, ref: f.ref }); continue }
    level(f, s, lim, r.vref, r.min, r.max, `gegen die eingebaute Referenz von ${show(r.vref, 'V')}`, 'REF', 'Streuung der Referenz mitgerechnet', `Referenz ${r.name}: ${de(r.min, 2)} bis ${de(r.max, 2)} V (Richtwert für die einfache Güteklasse); Schwelle = Referenz · (R1 + R2) / R2`)
  }

  // ---------------------------------------------------------------- Gerechnete Teilerspannung an einem Anschluss, für den keine Grenze hinterlegt ist
  // Eine genannte Zahl ohne Urteil liest sich wie „in Ordnung". Beurteilt werden Rückführung, Freigabe, Komparator und Controllerpins, der Rest steht hier
  const EN = /^#?N?(EN|ENABLE|SHDN|EN\/UVLO|UVLO|UVLO\/EN|ON\/OFF|CE)\d?#?$/
  for (const f of c.parts) {
    if (!c.isIC(f) || espChip(f) || isMcuName(f) || COMP.some(([re]) => re.test(text(f)))) continue
    const done = new Set<number>()
    for (const p of f.pads) {
      const v = p.net && isPin(p) && !done.has(p.net) ? c.volts.get(p.net) : undefined; if (!v || !v.sources.length || !v.sources.every(s => s.kind === 'teiler')) continue
      done.add(p.net); const r = role(f, p); if ((FB_PIN.test(r) || ADJ_PIN.test(r)) && vrefFor(f, text(f)) || EN.test(r) && /TPS54|LMR|DRV832/.test(text(f)) || open.some(o => o.ref === f.ref && /Teiler|Verbraucher/.test(o.what))) continue
      open.push({ what: 'Spannung aus einem Teiler', why: `${show(v.nom, 'V')} an ${r || `Pin ${p.num}`} gerechnet, zulässiger Bereich dieses Anschlusses nicht hinterlegt`, ref: f.ref })
    }
  }

  // ---------------------------------------------------------------- Z-Diode als Begrenzung: größte Z-Spannung gegen den Grenzwert dahinter
  const ZENER_W: [RegExp, number, string][] = [[/BZT52/, 0.37, 'Diodes BZT52C (DS18004 Rev. 38): 370 mW bei 25 °C Umgebung (nachgelesen 2026-12-26)'], [/BZX84/, 0.35, 'Diodes BZX84C (DS18001): 350 mW (nachgelesen 2026-12-25)'], [/MMSZ52|MMSZ46/, 0.5, 'Richtwert 500 mW für SOD-123, Datenblatt gilt'], [/1N47\d\d/, 1, 'Reihe 1N47xxA: 1 W, Richtwert für die Drahtausführung']]
  for (const z of c.parts) {
    if (!/^(D|ZD|DZ)$/.test(prefix(z)) || c.nets(z).length !== 2 || tvsLimits(z)) continue
    const vz = zenerVolts(z), e = vz ? diodeEnds(c, z) : undefined; if (!vz || !e) continue
    // Buchstabe hinter der Reihe: B = 2 %, C = 5 % (BZT52, BZX84); alles andere 5 %
    const zt = /BZ[TXV]\d\d-?B/i.test(z.value) ? 0.02 : 0.05, hi = vz * (1 + zt), par = zenerModel(z.value)?.par.Vz, src = `Z-Spannung ${de(vz, 1)} V ± ${de(zt * 100, 0)} % nach Typenschlüssel${par?.trust === 'datenblatt' ? ` (${par.src})` : ''}`
    const lims = [
      ...at(e.k).filter(q => isFet(c, q)).flatMap(q => { const t = fetNets(c, q), d = c.data(q), v = d?.mpn ? VGS_MAX[d.mpn] : undefined, on = t.g === e.k && t.s === e.a || t.g === e.a && t.s === e.k; return on && v ? [{ f: q, v, what: 'Gate-Source-Spannung' }] : [] }),
      ...(c.gnd(e.a) ? users(e.k).filter(u => u.hi).map(u => ({ f: u.f, v: u.hi!, what: `Spannung an ${role(u.f, u.p)}` })) : [])
    ].sort((a, b) => a.v - b.v)
    const lim = lims[0]
    if (lim && hi > lim.v * 1.001) {
      // Nur mit Beleg, dass die Diode überhaupt begrenzt: eine Schiene hinter einem Widerstand, die höher liegt
      const push = [...resAt(e.k), ...resAt(e.a)].map(r => Math.abs((rail(r.to) ?? c.v(r.to) ?? 0) - (c.v(e.a) ?? 0))).reduce((a, b) => Math.max(a, b), 0)
      if (push > lim.v) add(vz > lim.v * 1.001 || hi > lim.v * (1 + NEAR) ? 'warn' : 'info', 'zener-clamp', `${z.ref} (${z.value}) begrenzt erst bei bis zu ${show(hi, 'V')}, ${lim.f.ref} verträgt ${show(lim.v, 'V')}`, `${lim.what} von ${lim.f.ref} (${lim.f.value}): höchstens ${show(lim.v, 'V')}. Die Z-Diode lässt ${show(vz, 'V')} zu, im ungünstigsten Fall ${show(hi, 'V')}. Einen Typ mit kleinerer Z-Spannung nehmen.`, src, [z.ref, lim.f.ref], z.at)
      else open.push({ what: 'Begrenzung durch die Z-Diode', why: 'Spannung vor der Diode nicht bekannt', ref: z.ref })
    }
    // Eigene Verlustleistung, wenn niemand sonst Strom abnimmt: gilt an beiden Polaritäten
    const [n, s] = c.gnd(e.a) ? [e.k, 1] : c.gnd(e.k) ? [e.a, -1] : [0, 0]; if (!n) continue
    const feed = resAt(n).filter(r => !c.gnd(r.to) && !c.sw(r.to) && (c.v(r.to) ?? 0) * s > vz); if (!feed.length) continue
    // Vorwiderstand an der negativen Schiene; die positive prüft valueRules.ts
    if (s < 0) for (const r of feed) {
      const own = resWatts(c, r.f), u = c.v(r.to)! * s - vz, pr = r.ohm ? u * u / r.ohm : undefined
      if (pr === undefined || !own) open.push({ what: 'Leistung am Vorwiderstand der Z-Diode', why: r.ohm ? 'Baugröße nicht erkannt' : 'Wert nicht lesbar', ref: r.f.ref })
      else if (pr > own.w) add('warn', 'zener-feed', `${r.f.ref}: ${show(r.ohm!, 'Ω')} vor der Z-Diode ${z.ref} setzen ${show(pr, 'W')} um, erlaubt sind ${show(own.w, 'W')}`, `Zwischen ${c.name(r.to)} (${show(c.v(r.to)!, 'V')}) und ${c.name(n)} (${show(-vz, 'V')} an ${z.value}) liegen ${show(u, 'V')}, es fließen ${show(u / r.ohm!, 'A')}. Der Widerstand (${own.from}) brennt durch. Für höchstens die halbe Belastung sind mindestens ${show(u * u / (0.5 * own.w), 'Ω')} nötig.`, 'P = U² / R; Nennleistung nach Baugröße, entlastet auf die Umgebungstemperatur', [r.f.ref, z.ref], r.f.at)
    }
    if (feed.some(r => !r.ohm)) { open.push({ what: 'Leistung der Z-Diode', why: 'Vorwiderstand nicht lesbar', ref: z.ref }); continue }
    const i = feed.reduce((a, r) => a + (c.v(r.to)! * s - vz) / r.ohm!, 0), p = i * vz, w = ZENER_W.find(([re]) => re.test(text(z)))
    if (!w) { if (p > 0.1) open.push({ what: 'Leistung der Z-Diode', why: `rechnerisch ${show(p, 'W')}, Grenzwert des Typs nicht hinterlegt`, ref: z.ref }); continue }
    const max = w[1] * Math.max(0, (150 - c.prof.ambient) / 125)
    if (p > max) add('warn', 'zener-power', `${z.ref} (${z.value}): ${show(p, 'W')} an der Z-Diode, erlaubt sind ${show(max, 'W')}`, `Über ${names(feed.map(r => r.f))} fließen ${show(i, 'A')} von ${feed.map(r => c.name(r.to)).join(', ')} (${show(c.v(feed[0].to)!, 'V')}). Nimmt der Verbraucher nichts ab, fließt alles durch ${z.ref}. Vorwiderstand mindestens ${show(i * (feed.length === 1 ? feed[0].ohm! : 1 / feed.reduce((a, r) => a + 1 / r.ohm!, 0)) / (0.5 * max / vz), 'Ω')} wählen.`, `${w[2]}; Entlastung linear bis 150 °C, gerechnet mit ${c.prof.ambient} °C Umgebung`, [z.ref, ...feed.map(r => r.f.ref)], z.at)
  }
}

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const THRESHOLD_INFO: Record<string, [checked: string, limit: string]> = {
  'fb-range': ['Reglerausgang aus dem Rückführteiler mit Toleranz gegen die Betriebsspannung der Verbraucher', 'innerhalb der Datenblattgrenzen; unter 3 % darüber nur ein Hinweis'],
  'enable-divider': ['Einschaltschwelle aus dem Teiler am Freigabe-Eingang gegen die Versorgung', 'im ungünstigsten Fall nicht über der kleinsten Versorgungsspannung'],
  'trip-level': ['Ansprechschwelle eines Komparators gegen Nennspannung und Grenzwerte der überwachten Schiene', 'zwischen Betriebsspannung und kleinstem Grenzwert'],
  'zener-clamp': ['größte Z-Spannung gegen den Grenzwert des geschützten Anschlusses', 'höchstens der Grenzwert'],
  'zener-power': ['Verlustleistung der Z-Diode ohne Abnehmer', 'Nennleistung, entlastet auf die Umgebungstemperatur']
}
