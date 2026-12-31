// Richtung von Dioden und LEDs. Bestimmt die Kathode aus Pinname, KiCad-Bibliothek oder Balken im Bestückungsdruck und beurteilt, ob die
// Lage zur Schaltung passt. Der Druck stimmt auf echten Platinen nur bei vier von fünf Teilen mit dem Namen überein (gemessen 2026-12-25:
// 81 von 99); darauf beruht deshalb nie ein Fehler, nur ein „vermutlich".
import { isPin } from '../model'
import type { Footprint, Pad, Vec2 } from '../model'
import { mpnOf } from '../export/jlc'
import { mainsName, netLeaf } from '../netNames'
import { fetChannel, fetNets, isFet, prefix, type LimitCtx } from './derating'
import { padOneIsK, regulatorNets } from './voltages'

export type EndHow = 'Pinname' | 'Bibliothek' | 'Druck'
export interface DiodeEnds { k: number; a: number; pad: Pad; how: EndHow }
const isDiodeRef = (f: Footprint) => /^(D|ZD|DZ|CR|TVS)$/.test(prefix(f))
export const isLedPart = (f: Footprint) => /^(LED|LD)$/.test(prefix(f)) || /^(D|DS)$/.test(prefix(f)) && /LED/i.test(`${f.value} ${f.lib}`)
/** Zweiwegtypen haben keine Richtung */
export const isBidir = (f: Footprint) => /\d+CA(?![A-Z0-9])|bidir|[-_]BI(_|$)|DB3|DIAC/i.test(`${f.value} ${mpnOf(f.props)} ${f.lib}`)

/** Pad am Balken des Bestückungsdrucks: Strich quer zur Achse, deutlich näher an einem der beiden Pads */
export function silkCathode(f: Footprint): Pad | undefined {
  const P = f.pads.filter(p => isPin(p) && p.num !== ''); if (P.length !== 2) return undefined
  const [a, b] = P.map(p => p.at), L = Math.hypot(b.x - a.x, b.y - a.y); if (L < 0.5) return undefined
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }; let wa = 0, wb = 0
  for (const g of f.graphics) {
    if (!/SilkS|Silkscreen/i.test(g.layer)) continue
    const s = g.shape, pts: Vec2[] | undefined = s.t === 'line' ? [s.a, s.b] : s.t === 'poly' ? s.pts : undefined; if (!pts || pts.some(q => !q)) continue
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy)
      if (l < 0.3 || Math.abs((dx * u.x + dy * u.y) / l) > 0.2) continue
      const t = (((p.x + q.x) / 2 - a.x) * u.x + ((p.y + q.y) / 2 - a.y) * u.y) / L; if (t < 0.45) wa += l; else if (t > 0.55) wb += l
    }
  }
  return !(wa + wb) || Math.abs(wa - wb) < 0.35 * Math.max(wa, wb) ? undefined : wa > wb ? P[0] : P[1]
}
/** Kathode und Anode eines Zweipols; undefined, wenn nichts davon zu erkennen ist */
export function diodeEnds(c: LimitCtx, f: Footprint): DiodeEnds | undefined {
  const P = f.pads.filter(p => isPin(p) && p.net), n = c.nets(f); if (n.length !== 2) return undefined
  const r = c.roles(f), rl = (p: Pad) => (r.get(p.num) || p.num).toUpperCase(), one = (l: Pad[]) => new Set(l.map(p => p.net)).size === 1 ? l[0] : undefined
  const make = (pad: Pad | undefined, how: EndHow): DiodeEnds | undefined => { const a = pad && n.find(x => x !== pad.net); return pad && a ? { k: pad.net, a, pad, how } : undefined }
  const k = P.filter(p => /^(K\d?|KK|C|CATHODE|KATHODE)$/.test(rl(p))), a = P.filter(p => /^(A\d?|ANODE)$/.test(rl(p)))
  if (k.length) return make(one(k), 'Pinname')
  if (a.length) { const x = one(a); return x && make(P.find(p => p.net !== x.net), 'Pinname') }   // beide Seiten „A": Zweiwegtyp
  if (P.length !== 2) return undefined
  // KiCad zählt bei D_… und LED_… Pad 1 als Kathode; in der Bibliothek von EasyEDA/LCSC ist die Zählung je Teil verschieden
  if (padOneIsK(f.lib)) return make(P.find(p => p.num === '1'), 'Bibliothek')
  return make(silkCathode(f), 'Druck')
}

/** Kleinsignaldioden sitzen oft gegensinnig als Begrenzer oder als Basisschutz: Kathode an Masse kann dort richtig sein */
const SMALL = /BAS\d|BAW|BAV|BAT54|1N41|1N914|LL4148|1SS/i
const SOURCE_NET = /^\+?(V_?USB|VBUS|V?BAT|VIN|VDC|VCC|VDD|\d+V\d*)/
/** Was an der Lage nicht stimmt, wenn k die Kathode und a die Anode ist; undefined = nichts auszusetzen oder nicht zu beurteilen */
function wrongWay(c: LimitCtx, f: Footprint, k: number, a: number, calm: boolean): string | undefined {
  const name = (n: number) => c.name(n), v = (n: number) => c.v(n) ?? 0
  const on = (n: number) => c.on(n).filter(x => x.f !== f && !x.f.dnp)
  /** Transistor, der n nach Masse schaltet */
  const sinks = (n: number) => on(n).find(x => {
    if (isFet(c, x.f)) { const t = fetNets(c, x.f); return fetChannel(c, x.f) !== 'P' && t.d === n && !!t.s && c.gnd(t.s) }
    const r = c.roles(x.f); return /^(Q|T|TR|VT)$/.test(prefix(x.f)) && /^(C|COLLECTOR)$/.test(r.get(x.pad.num) ?? '') && x.f.pads.some(q => c.gnd(q.net) && /^(E|EMITTER)$/.test(r.get(q.num) ?? ''))
  })
  if (isLedPart(f)) {
    if (calm && c.gnd(a) && !c.gnd(k)) return `Die Anode liegt an Masse, die Kathode an ${name(k)}. So leuchtet sie nie.`
    const plus = v(k) > 0 || on(k).some(x => prefix(x.f) === 'R' && c.far(x.f, k).some(m => v(m) > 0)), q = plus && !(v(a) > 0) ? sinks(a) : undefined
    return q && `Die Kathode liegt an Plus, die Anode am Schalttransistor ${q.f.ref}. So leuchtet sie nie.`
  }
  /** Diode, deren Kathode an n liegt und deren Anode Masse ist */
  const lower = (n: number) => on(n).find(x => { if (!isDiodeRef(x.f) || isLedPart(x.f) || isBidir(x.f)) return false; const e = diodeEnds(c, x.f); return e?.k === n && c.gnd(e.a) })
  // Schutzbauteile an einer Signalleitung (Varistor, ESD-Diode als „TVS1") wirken oft in beide Richtungen: nur bei sicherem Einwegtyp
  if (c.gnd(k) && !v(a) && /^TVS/.test(prefix(f)) && !/(SM[ABCF]J?|P[46]KE|1\.5KE)\d+(\.\d+)?A(?![A-Z])/i.test(f.value)) return undefined
  if (calm && c.gnd(k) && !c.gnd(a) && !SMALL.test(`${f.value} ${f.lib}`)) return `Die Kathode liegt an Masse, die Anode an ${name(a)}. Die Diode leitet, sobald dort mehr als etwa 0,7 V anliegen; auch Z- und Schutzdioden gehören mit der Kathode an Plus.`
  // Begrenzt wird eine Signalleitung. An einer Versorgung ist dieselbe Diode die Einspeisung, die Partnerdiode der Überspannungsschutz
  if (v(a) > 0 && !c.gnd(k) && !c.volts.get(k)?.sources.some(s => s.kind !== 'diode' && s.kind !== 'teiler')) { const q = lower(k); if (q) return `Zusammen mit ${q.f.ref} soll sie ${name(k)} begrenzen. Dafür gehört die Kathode an ${name(a)}, sonst liegt ${name(k)} dauernd auf Plus.` }
  // Freilauf: Kathode am Schalttransistor nach Masse, Anode an Plus
  const sw = v(a) > 0 && !c.gnd(k) ? sinks(k) : undefined
  if (sw) return `Als Freilaufdiode gehört sie mit der Kathode an ${name(a)}. So schließt sie die Versorgung kurz, sobald ${sw.f.ref} einschaltet.`
  const conn = (n: number) => on(n).some(x => /^(J|P|CN|USB|X|CON|BT|BAT|TB)$/.test(prefix(x.f)))
  const reg = (n: number) => on(n).some(x => { const r = regulatorNets(c.board, x.f, c.gnd, c.roles(x.f)); return r?.inp === n || r?.out === n })
  const pulled = on(k).some(x => prefix(x.f) === 'R' && c.far(x.f, k).some(m => v(m) > 0))
  if (!c.gnd(k) && !c.gnd(a) && conn(k) && !conn(a) && SOURCE_NET.test(netLeaf(name(k))) && (reg(a) || v(a) > 0) && !pulled) return `Die Kathode zeigt zum Anschluss (${name(k)}), die Anode zur Schaltung (${name(a)}). Von außen kommt so kein Strom an.`
  return undefined
}
export interface DiodeVerdict { f: Footprint; severity: 'error' | 'warn'; title: string; detail: string }
/** Verkehrt eingebaute Dioden und LEDs; open = Teile, deren Lage nicht zu beurteilen ist */
export function diodeRules(c: LimitCtx): { wrong: DiodeVerdict[]; open: { ref: string; why: string }[] } {
  const wrong: DiodeVerdict[] = [], open: { ref: string; why: string }[] = []
  const calm = !c.board.nets.some((_, n) => n > 0 && c.minus(n) && c.on(n).length > 1) && !c.board.nets.some(n => mainsName(n)?.sure)
  for (const f of c.parts) {
    const led = isLedPart(f); if (!led && !isDiodeRef(f) || c.nets(f).length !== 2 || isBidir(f)) continue
    // ESD-Dioden gibt es mit demselben Symbol als Einweg- und als Zweiwegtyp
    if (!led && /ESD|USBLC|TPD\d/i.test(`${f.value} ${f.lib}`)) continue
    const e = diodeEnds(c, f); if (!e) { open.push({ ref: f.ref, why: 'Kathode nicht erkennbar' }); continue }
    const bad = wrongWay(c, f, e.k, e.a, calm), what = led ? 'LED' : 'Diode'
    if (bad) {
      const sure = e.how === 'Pinname', from = sure ? '' : e.how === 'Bibliothek' ? ' Kathode nach Bibliotheksregel (Pad 1), im Datenblatt nachsehen.' : ' Kathode nur am Balken im Bestückungsdruck erkannt, im Datenblatt nachsehen.'
      wrong.push({ f, severity: sure ? 'error' : 'warn', title: `${f.ref}: ${what} liegt ${sure ? '' : 'vermutlich '}verkehrt herum`, detail: `${bad}${from}` })
    } else if (!wrongWay(c, f, e.a, e.k, calm) && !(led && [e.k, e.a].some(n => c.gnd(n) || (c.v(n) ?? 0) > 0))) open.push({ ref: f.ref, why: 'Lage in der Schaltung nicht zu beurteilen' })
  }
  return { wrong, open }
}
