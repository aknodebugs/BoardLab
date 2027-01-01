// Schutz und Grenzen einzelner Bausteine: Zellenschutz mit Doppel-MOSFET, Überspannungsabschaltung aus Z-Diode und Transistor, Pegel an Logikeingängen
// je Familie, Einschaltverzögerung am ESP32, Durchkontaktierungen unter dem Kühlpad. Fehlt eine Angabe, steht der Punkt in „nicht geprüft".
import { espChip } from '../parts/mcuPins'
import { padArea } from '../export/paste'
import { padOutline, pointInPoly } from '../geom'
import { isPin, type Footprint } from '../model'
import { gelesen, NOT_READ } from '../parts/origin'
import { faradOf } from '../parts/resolve'
import { diodeLimits, fetNets, isFet, prefix, show, tvsLimits, type LimitCtx } from './derating'
import { diodeEnds, isLedPart } from './diodes'
import { de, tools, type ValueCtx } from './valueRules'
import { regulatorNets, zenerVolts } from './voltages'

// ---------------------------------------------------------------- Zellenschutz
const CELL_GUARD = /DW0[13]|FS31\d|FS326|S-?82[16]\d|AP9101|R540\d|HY21\d\d|BQ297\d/
const OUT_OD = /^(OD|DO|DOUT|DSG)$/, OUT_OC = /^(OC|CO|COUT|CHG)$/, CELL_MINUS = /^(VSS|GND|V-|B-)$/
export interface CellGuard { f: Footprint; state: 'richtig' | 'vertauscht' | 'unklar'; why: string; refs: string[] }
/** Schutzbaustein an der Zelle und seine beiden Schalter: Der Entladeschalter gehört mit der Source an die Zelle, der Ladeschalter an die Last */
export function cellGuards(c: LimitCtx): CellGuard[] {
  const role = (f: Footprint, num: string) => (c.roles(f).get(num) ?? '').toUpperCase()
  /** Schalter mit dem Gate an n (auch hinter einem Widerstand) und ihre Source; Doppel-MOSFETs nach G1/S1, G2/S2 getrennt */
  const switches = (n: number) => [n, ...c.on(n).filter(q => prefix(q.f) === 'R').flatMap(q => c.far(q.f, n))].flatMap(m => c.on(m).flatMap(({ f, pad }) => {
    const g = /^G(ATE)?(\d?)$/.exec(role(f, pad.num)); if (!g || !/^(Q|U|T|M)$/.test(prefix(f))) return []
    const s = f.pads.find(p => p.net && new RegExp(`^S(OURCE)?${g[2]}$`).test(role(f, p.num)))?.net; return s ? [{ f, s }] : []
  }))
  return c.parts.filter(f => c.isIC(f) && CELL_GUARD.test(c.text(f).toUpperCase())).map((f): CellGuard => {
    const pin = (re: RegExp) => f.pads.find(p => p.net && re.test(role(f, p.num)))?.net, od = pin(OUT_OD), oc = pin(OUT_OC), minus = pin(CELL_MINUS)
    if (!od || !oc || !minus) return { f, state: 'unklar', why: 'Pinnamen der beiden Ausgänge fehlen', refs: [f.ref] }
    const a = switches(od), b = switches(oc); if (!a.length || !b.length) return { f, state: 'unklar', why: 'Gate und Source der Schalter nicht zugeordnet', refs: [f.ref] }
    const refs = [f.ref, ...new Set([...a, ...b].map(q => q.f.ref))], cell = (l: typeof a) => l.some(q => q.s === minus)
    return cell(a) && !cell(b) ? { f, state: 'richtig', why: '', refs } : cell(b) && !cell(a) ? { f, state: 'vertauscht', why: '', refs } : { f, state: 'unklar', why: 'keiner oder beide Schalter hängen direkt an der Zelle', refs }
  })
}

// ---------------------------------------------------------------- Logikfamilien
/** Höchste Spannung an einem Eingang: fest (over 0) oder Versorgung plus over (Schutzdiode nach Plus) */
const FAMILY: { re: RegExp; max?: number; over?: number; src: string }[] = [
  { re: /74AUP/, max: 4.6, src: gelesen('TI SN74AUP3G17 (SCES765C)', '„Absolute Maximum Ratings": VI höchstens 4,6 V, Betrieb bis 3,6 V', '2026-12-31') },
  { re: /74LVC/, max: 6.5, src: `Familie LVC, „Absolute Maximum Ratings": 6,5 V, ${NOT_READ}` }, { re: /74AHCT?\d/, max: 7, src: `Familien AHC und AHCT, „Absolute Maximum Ratings": 7 V, ${NOT_READ}` },
  { re: /74A(LVC|VC)/, max: 4.6, src: `Familien ALVC und AVC, „Absolute Maximum Ratings": 4,6 V, ${NOT_READ}` }, { re: /74AUC/, max: 3.6, src: `Familie AUC: 3,6 V, ${NOT_READ}` },
  { re: /74(H?C|HCT|AC|ACT)(?!40(49|50))\d/, over: 0.5, src: `Familien HC, HCT, AC und ACT: Eingänge mit Schutzdiode nach Plus, höchstens Versorgung + 0,5 V, ${NOT_READ}` }
]
/** Analogschalter: Am Schaltanschluss sitzt auch bei LVC eine Diode nach Plus. Die Steuereingänge folgen der Familie */
const SWITCH = /74LVC[12]G(66|3157)|74HCT?4066/, SWITCH_SRC = `Am Schaltanschluss höchstens Versorgung + 0,5 V. ${gelesen('TI SN74LVC1G66 (SCES323R), SN74LVC2G66 (SCES325N) und SN74LVC1G3157 (SCES424O)', '„Absolute Maximum Ratings": Switch I/O voltage VCC + 0,5 V; CD74HC4066 (SCHS208E): darüber leitet die Schutzdiode, höchstens 20 mA', '2026-12-31')}`
/** Analogschalter und Multiplexer, deren Grenzwert hier nicht nachgelesen ist: Liegt mehr als die Versorgung an, bleibt der Punkt offen */
const OTHER_SWITCH = /74[A-Z]{2,4}40(16|5[123]|67)|CD40(16|5[123]|6[67])|HEF40|\bADG\d{3}|\bDG4\d\d|TS5A\d|TS3A\d|MAX4\d{3}/, SWITCH_PIN = /^(\d?[ABXYZ]\d?|\d[ABXYZ]\d|Y\d+|COM\d?|NO\d?|NC\d?|S\d+[A-H]?|D\d?|[ABXYZ]N?\/?COM|CH\d+)$/
const VBE = 0.65, NEAR = 0.03
/** Pause (s), in der die üblichen Programmierwerkzeuge den Startpin nach dem Reset noch halten */
const BOOT_HOLD = 0.05
/** Der zweite Versuch der Werkzeuge wartet so viel länger (s) */
const BOOT_RETRY = 0.5
/** Strom über die Schutzdiode eines Eingangs (A): bis hierher belanglos, und bis hierher nur ein Hinweis (Richtwerte; die Datenblätter nennen 20 mA als Zerstörungsgrenze) */
const CLAMP_CALM = 2e-5, CLAMP_FINE = 2e-4
/** So viel Kühlpad (mm²) darf höchstens auf eine Durchkontaktierung kommen (Richtwert; Hersteller zeichnen etwa eine je 1 bis 2 mm²) */
const PAD_PER_VIA = 6

export function guardRules(x: ValueCtx): void {
  const { limits: c, add, open } = x, b = c.board, { text, role, isR, isC, isConn, at, resAt, rail, names } = tools(c)

  for (const g of cellGuards(c)) {
    if (g.state === 'unklar') open.push({ what: 'Zellenschutz', why: g.why, ref: g.f.ref })
    else if (g.state === 'vertauscht') add('error', 'cell-guard', `${g.f.ref} (${g.f.value}): Schalter für Laden und Entladen vertauscht`, `Der Ausgang für das Entladen steuert den MOSFET auf der Lastseite, der für das Laden den an der Zelle. Bei leerer Zelle leitet dann die Body-Diode weiter, und bei Kurzschluss trennt der falsche Schalter: Die Zelle ist gegen Tiefentladung und Kurzschluss nicht geschützt. Die beiden Gate-Leitungen tauschen: Der MOSFET mit der Source an der Zelle gehört an den Ausgang für das Entladen (OD).`, `Übliche Schaltung der Schutzbausteine DW01 und verwandter Typen; Richtung der Body-Dioden. ${NOT_READ}`, g.refs, g.f.at)
  }

  // ---------------------------------------------------------------- Überspannungsabschaltung: Z-Diode am Transistor, der den Schalter sperrt
  for (const q of c.parts) {
    if (!/^(Q|T)$/.test(prefix(q)) || isFet(c, q)) continue
    const net = (re: RegExp) => q.pads.find(p => p.net && re.test(role(q, p)))?.net, bs = net(/^(B|BASE)$/), e = net(/^(E|EMITTER)$/), k = net(/^(C|COLLECTOR)$/); if (!bs || !e || !k || c.gnd(e)) continue
    const sw = at(k).find(f => isFet(c, f) && fetNets(c, f).g === k && fetNets(c, f).s === e), after = sw && fetNets(c, sw).d; if (!sw || !after || c.gnd(after)) continue
    const zs = [bs, ...resAt(bs).map(r => r.to)].filter(n => n !== e && !c.gnd(n)).flatMap(n => at(n).filter(f => /^(D|ZD|DZ)$/.test(prefix(f)) && zenerVolts(f) && c.far(f, n).some(c.gnd) && diodeEnds(c, f)?.k === n)); if (zs.length !== 1) continue
    const z = zs[0], vz = zenerVolts(z)!, tol = /BZ[TXV]\d\d-?B/i.test(z.value) ? 0.02 : 0.05, typ = vz + VBE, hi = vz * (1 + tol) + VBE, lims = at(after).filter(c.isIC).flatMap(f => { const d = c.data(f), g = regulatorNets(b, f, c.gnd, c.roles(f)), v = d?.vPeak ?? (g?.inp === after ? d?.vinMax : f.pads.some(p => p.net === after && /^([AP]?V(CC|DD|M|S|IN)[A-Z]?\d?|V\+|VBB)$/.test(role(f, p))) ? d?.vccMax : undefined); return v ? [{ f, v, abs: !!d?.vPeak }] : [] }).sort((m, n) => m.v - n.v), lim = lims[0], what = 'Überspannungsabschaltung'
    if (!lim) { open.push({ what, why: `Grenzwert der Teile an ${c.name(after)} nicht bekannt`, ref: z.ref }); continue }
    if (hi > lim.v * 1.001) add(lim.abs || hi > lim.v * (1 + NEAR) ? 'warn' : 'info', 'trip-level', `${z.ref} (${z.value}): ${sw.ref} schaltet erst bei bis zu ${show(hi, 'V')} ab, ${lim.f.ref} verträgt ${show(lim.v, 'V')}`, `${q.ref} sperrt ${sw.ref}, sobald ${z.ref} leitet: bei ${show(vz, 'V')} plus ${de(VBE, 2)} V an der Basis, also etwa ${show(typ, 'V')}, im ungünstigsten Fall ${show(hi, 'V')}. Bis dahin liegt die volle Spannung an ${c.name(after)} und damit an ${lims.map(l => l.f.ref).join(', ')}. Eine Z-Diode mit kleinerer Spannung nehmen.`, `Z-Spannung nach Typenschlüssel ± ${de(tol * 100, 0)} %; ${lim.abs ? 'absoluter Grenzwert' : 'höchste Betriebsspannung'} aus der Bauteildatenbank`, [z.ref, q.ref, sw.ref, lim.f.ref], z.at)
  }

  // ---------------------------------------------------------------- Gleichrichter: Leitet die eine Diode eines Wechselknotens, sperrt die andere die ganze Spannung zwischen beiden Schienen
  const legs = c.parts.filter(f => /^(D|CR|VR)$/.test(prefix(f)) && !isLedPart(f) && !tvsLimits(f) && !zenerVolts(f)).flatMap(f => {
    const two = c.nets(f).length === 2 ? diodeEnds(c, f) : undefined; if (two) return [{ f, a: two.a, k: two.k }]
    // Mehrere Dioden im Gehäuse: gemeinsame Anode oder Kathode gilt für alle, sonst gehören gleiche Nummern zusammen (A1 zu K1)
    const ends = (re: RegExp) => f.pads.flatMap(p => { const m = p.net ? re.exec(role(f, p)) : null; return m ? [{ n: p.net, i: m[2] }] : [] }).filter((x, i, l) => l.findIndex(y => y.n === x.n && y.i === x.i) === i), as = ends(/^(A|ANODE)(\d?)$/), ks = ends(/^(K|C|CATHODE|KATHODE)(\d?)$/), shared = new Set(as.map(x => x.n)).size === 1 || new Set(ks.map(x => x.n)).size === 1
    return as.flatMap(a => ks.filter(k => shared || a.i && a.i === k.i).map(k => ({ f, a: a.n, k: k.n }))).filter((x, i, l) => l.findIndex(y => y.a === x.a && y.k === x.k) === i)
  })
  const top = new Map<Footprint, { u: number; p: number; m: number }>()
  for (const x of legs) for (const y of legs) {
    if (x.a !== y.k || c.gnd(x.a) || x.k === y.a) continue
    const p = c.v(x.k), m = c.v(y.a); if (p === undefined || m === undefined || p <= m) continue
    for (const q of [x.f, y.f]) if (p - m > (top.get(q)?.u ?? 0)) top.set(q, { u: p - m, p: x.k, m: y.a })
  }
  const groups = new Map<string, { l: Footprint[]; vr: number; from: string; t: { u: number; p: number; m: number } }>()
  for (const [f, t] of top) {
    const lim = diodeLimits(c, f), vr = lim?.vr; if (!vr) { if (t.u > 20) open.push({ what: 'Sperrspannung im Gleichrichter', why: `${show(t.u, 'V')} zwischen ${c.name(t.p)} und ${c.name(t.m)}, Grenzwert von ${f.value} nicht bekannt`, ref: f.ref }); continue }
    if (t.u <= 0.8 * vr) continue
    const key = `${f.value}|${t.p}|${t.m}`, g = groups.get(key); if (g) g.l.push(f); else groups.set(key, { l: [f], vr, from: lim!.from, t })
  }
  for (const { l, vr, from, t } of groups.values()) add(t.u > vr ? 'error' : 'warn', 'rectifier-reverse', `${names(l)} (${l[0].value}): ${show(t.u, 'V')} Sperrspannung zwischen ${c.name(t.p)} und ${c.name(t.m)}, ${t.u > vr ? 'erlaubt sind' : 'der Grenzwert ist'} ${show(vr, 'V')}`, `Am Wechselspannungsknoten leitet immer eine der beiden Dioden, die andere sperrt dann die ganze Spannung zwischen beiden Schienen, nicht nur die ihrer eigenen. Dazu kommen Spitzen aus der Streuinduktivität. ${t.u > vr ? 'Die Dioden brechen durch.' : 'Weniger als 20 % Reserve reichen dafür selten.'} Einen Typ ab etwa ${show(Math.ceil(t.u * 1.5 / 10) * 10, 'V')} nehmen.`, `${from}; Reserve 20 % als Richtwert`, l.map(f => f.ref), l[0].at)

  // ---------------------------------------------------------------- Pegel an Logikeingängen über Pull-up und Reihenwiderstand
  for (const f of c.parts) {
    const t = text(f), sw = c.isIC(f) && SWITCH.test(t), other = c.isIC(f) && !sw && OTHER_SWITCH.test(t)
    if (sw || other) {
      const sup = f.pads.find(p => p.net && /^(VCC|VDD|V\+)$/.test(role(f, p))), vcc = sup && c.v(sup.net), what = 'Spannung am Schaltanschluss', select = /40(51|52|53|67)/.test(t) ? /^[ABCD]$|^S\d$/ : /ADG|DG4|TS[35]A|MAX4/.test(t) ? /^$/ : /^[S]$/
      const over = f.pads.filter(p => p.net && isPin(p) && SWITCH_PIN.test(role(f, p)) && !select.test(role(f, p)) && !c.gnd(p.net) && (rail(p.net) ?? 0) > (vcc ?? 0) * 1.001 + (sw ? 0.5 : 0))
      if (over.length && vcc === undefined) open.push({ what, why: `Versorgung von ${f.ref} nicht bekannt`, ref: f.ref })
      else if (over.length && other) open.push({ what, why: `${show(rail(over[0].net)!, 'V')} an ${role(f, over[0])} bei ${show(vcc!, 'V')} Versorgung; die Grenze steht im Datenblatt von ${f.value}`, ref: f.ref })
    }
    const fam0 = c.isIC(f) && /74[A-Z]/.test(t) ? FAMILY.find(q => q.re.test(t)) : undefined; if (!fam0) continue
    const sup = f.pads.find(p => p.net && /^(VCC|VDD)$/.test(role(f, p))), vcc = sup && c.v(sup.net)
    for (const p of f.pads) {
      const io = SWITCH_PIN.test(role(f, p)) && !/^[SC]$/.test(role(f, p)); if (other && io && !/^[ABCD]$/.test(role(f, p))) continue
      const fam = sw && io ? { over: 0.5, max: undefined, src: SWITCH_SRC } : fam0, max = fam.max ?? (vcc !== undefined ? vcc + fam.over! : undefined); if (max === undefined) continue
      if (!p.net || !isPin(p) || !(sw && io) && !/^\d?[A-D]\d?$|^\d?(IN|A|B|D|OE|G|CLK|EN)[A-D\d]?$/.test(role(f, p)) || c.gnd(p.net)) continue
      const fix = rail(p.net); if (fix !== undefined) {
        // Direkt an einer Schiene: kein Widerstand, der den Strom begrenzt
        if (fix > max * 1.001) add('error', 'logic-input', `${f.ref} (${f.value}): ${show(fix, 'V')} an ${role(f, p)} (Pin ${p.num}), erlaubt sind ${show(max, 'V')}`, `Der Eingang liegt direkt an ${c.name(p.net)} (${show(fix, 'V')}). ${fam.max ? 'Die Eingänge dieser Familie haben keine Diode nach Plus, die den Pegel begrenzt: Der Baustein wird zerstört.' : `Der Strom fließt ungebremst über die Schutzdiode in die Versorgung (${show(vcc!, 'V')}) und zerstört den Baustein.`} Den Eingang an die Versorgung von ${f.ref} legen oder den Pegel wandeln.`, fam.src, [f.ref], p.at)
        continue
      }
      // Vom Eingang über höchstens zwei Reihenwiderstände zur höchsten Versorgung; ein Widerstand nach Masse, eine Z-Diode oder ein zweiter Baustein macht den Pegel ungewiss
      let n = p.net, way: Footprint[] = [], up: { f: Footprint; v: number; to: number } | undefined, dark = false
      for (let k = 0; k < 3 && !up && !dark; k++) {
        const rs = resAt(n).filter(r => !way.includes(r.f)); dark = rs.some(r => c.gnd(r.to) || !r.ohm) || at(n).some(q => q !== f && !isR(q) && !isC(q) && !isConn(q) && !/^(TP)$/.test(prefix(q)))
        const top = rs.map(r => ({ f: r.f, v: rail(r.to) ?? -1, to: r.to })).sort((a, d) => d.v - a.v)[0]; if (dark || !top) break
        if (top.v > 0) up = top; else if (rs.length === 1) { way = [...way, rs[0].f]; n = rs[0].to } else break
      }
      if (!up || dark || up.v <= max * 1.001) continue
      // Mit Schutzdiode nach Plus zählt der Strom, den die Widerstände hineinlassen: Was kleiner ist als ein üblicher Leckstrom, schadet nicht
      const ohms = [up.f, ...way].reduce((s, q) => s + (resAt(p.net).concat(resAt(n)).find(r => r.f === q)?.ohm ?? 0), 0), clamp = !fam.max && ohms ? (up.v - max) / ohms : undefined; if (clamp !== undefined && clamp <= CLAMP_CALM) continue
      add(fam.max ? 'error' : clamp !== undefined && clamp <= CLAMP_FINE ? 'info' : 'warn', 'logic-input', `${f.ref} (${f.value}): ${show(up.v, 'V')} an ${role(f, p)} (Pin ${p.num}), erlaubt sind ${show(max, 'V')}`, `${up.f.ref} zieht ${c.name(n)} nach ${c.name(up.to)} (${show(up.v, 'V')}). ${way.length ? `Über ${names(way)} ` : ''}liegt dieser Pegel ohne Last voll am Eingang. ${fam.max ? 'Die Eingänge dieser Familie haben keine Diode nach Plus, die ihn begrenzt: Der Baustein wird zerstört.' : `Der Strom fließt über die Schutzdiode in die Versorgung${clamp !== undefined ? `, hier etwa ${show(clamp, 'A')}` : ''}.`} Den Pull-up an die Versorgung von ${f.ref} legen oder eine Familie mit festen Eingängen nehmen (LVC bis 5,5 V).`, fam.src, [f.ref, up.f.ref, ...way.map(q => q.ref)], p.at)
    }
  }

  // ---------------------------------------------------------------- Kondensator an EN gegen die Programmierautomatik
  for (const f of c.parts) {
    if (!espChip(f)) continue
    const en = f.pads.find(p => p.net && /^(EN|CHIP_PU|CHIP_EN)$/.test(role(f, p))); if (!en || !at(en.net).some(q => /^(Q|T)$/.test(prefix(q)) || /UMH3|MUN5\d|DTC\d/.test(text(q)))) continue
    const up = resAt(en.net).filter(r => (rail(r.to) ?? 0) > 0), cs = at(en.net).filter(q => isC(q) && c.far(q, en.net).some(c.gnd)); if (!up.length || !cs.length) continue
    const farad = cs.reduce((s, q) => s + (faradOf(q) ?? NaN), 0), g = up.reduce((s, r) => s + 1 / (r.ohm ?? NaN), 0), what = 'Reset-Verzögerung an EN'
    if (!(farad > 0) || !(g > 0)) { open.push({ what, why: 'Wert von Widerstand oder Kondensator nicht lesbar', ref: f.ref }); continue }
    const t = farad / g * Math.log(4); if (t <= BOOT_HOLD) continue
    const again = t <= BOOT_HOLD + BOOT_RETRY
    add(again ? 'info' : 'warn', 'en-delay', `${names(cs)}: EN von ${f.ref} wird erst nach ${show(t * 1e3, 'ms')} High, die Programmierautomatik wartet ${de(BOOT_HOLD * 1e3, 0)} ms`, `${show(farad, 'F')} an ${show(1 / g, 'Ω')} braucht ${show(t * 1e3, 'ms')} bis zur Schwelle (75 % der Versorgung). Bis dahin hat das Werkzeug den Startpin schon wieder losgelassen: Der Chip startet das alte Programm statt des Ladeprogramms. ${again ? 'Beim zweiten Versuch warten die Werkzeuge eine halbe Sekunde länger, dann klappt es meist.' : 'Auch der zweite Versuch mit einer halben Sekunde mehr reicht nicht, Flashen geht nur von Hand.'} Üblich sind 10 kΩ und 1 µF.`, `${gelesen('Espressif esptool', 'reset.py (4.8.1): EN 0,1 s Low, danach 0,05 s Pause; loader.py (5.0): zweiter Versuch mit 0,5 s mehr', '2026-12-31')}; Schwelle und 10 kΩ / 1 µF aus den Espressif-Richtlinien, ${NOT_READ}`, [...cs.map(q => q.ref), ...up.map(r => r.f.ref), f.ref], cs[0].at)
  }

  // ---------------------------------------------------------------- Durchkontaktierungen unter dem Kühlpad: Von Pins umschlossen, führt nur ein Via die Wärme weg
  if (b.copperLayers.length > 1) for (const f of c.parts) {
    if (!c.isIC(f)) continue
    const own = f.pads.filter(p => p.net && p.type === 'smd' && p.layers.some(l => l.endsWith('.Cu'))), ep = own.filter(p => padArea(p) >= PAD_PER_VIA).sort((p, q) => padArea(q) - padArea(p))[0]; if (!ep) continue
    const o = padOutline(ep), rest = own.filter(p => p !== ep && p.num !== ep.num), side = [(p: typeof ep) => p.at.x < ep.at.x - 0.5, (p: typeof ep) => p.at.x > ep.at.x + 0.5, (p: typeof ep) => p.at.y < ep.at.y - 0.5, (p: typeof ep) => p.at.y > ep.at.y + 0.5].map(s => rest.filter(s).length); if (rest.length < 8 || !(side[0] > 3 && side[1] > 3 || side[2] > 3 && side[3] > 3)) continue
    const n = b.vias.filter(v => v.net === ep.net && pointInPoly(v.at.x, v.at.y, o)).length + f.pads.filter(p => p !== ep && p.net === ep.net && p.drill && pointInPoly(p.at.x, p.at.y, o)).length, area = padArea(ep), need = Math.ceil(area / PAD_PER_VIA); if (n >= need) continue
    const watts = c.data(f)?.pTyp, small = watts !== undefined && watts < 0.3 || !!espChip(f) || /STM32|RP2040|ATMEGA|ATSAM|NRF5/.test(text(f))
    add(small ? 'info' : 'warn', 'heat-vias', `${f.ref} (${f.value}): ${n === 0 ? 'keine Durchkontaktierung' : n === 1 ? 'nur eine Durchkontaktierung' : `nur ${n} Durchkontaktierungen`} unter dem Kühlpad von ${de(area, 0)} mm²`, `Das Kühlpad ist von Pins umschlossen, die Wärme kommt nur durch Bohrungen in die anderen Lagen. ${small ? 'Bei diesem Baustein ist die Verlustleistung klein, meist reicht das trotzdem.' : 'Der Baustein wird deutlich wärmer als im Datenblatt und schaltet unter Last ab.'} Wenigstens ${need} Durchkontaktierungen mit 0,2 bis 0,3 mm Bohrung ins Pad setzen, besser so viele wie im Musterlayout des Herstellers.`, 'Entwurfsregel: höchstens 6 mm² Kühlpad je Durchkontaktierung (Richtwert)', [f.ref], ep.at)
  }
}

export const GUARD_INFO: Record<string, [checked: string, limit: string]> = {
  'rectifier-reverse': ['Sperrspannung der Dioden an einem Wechselspannungsknoten gegen die Spannung zwischen beiden Schienen', 'höchstens 80 % des Grenzwerts'],
  'cell-guard': ['Schalter für Laden und Entladen am Zellenschutz', 'Ausgang für das Entladen am MOSFET mit der Source an der Zelle'],
  'logic-input': ['Pegel an Logikeingängen über Pull-up und Reihenwiderstand', 'höchste Eingangsspannung der Logikfamilie'],
  'en-delay': ['Zeit bis zum Start an EN gegen die Programmierautomatik', 'höchstens 50 ms'],
  'heat-vias': ['Durchkontaktierungen unter dem Kühlpad', 'höchstens 6 mm² Pad je Durchkontaktierung']
}
