// Wie viel Strom ein Schalter höchstens schalten muss, soweit es die Schaltung belegt. Ein AO3400A kann fünf Ampere, an einer Relaisspule fließen trotzdem nur
// Zehntel: Dann fehlt zum Urteil kein eingetragener Strom. Gezählt wird nur, was den Strom nachweislich begrenzt; jedes andere Teil am Netz hebt den Nachweis auf.
import type { Footprint } from '../model'
import { isConnector } from '../design/place'
import { icDraw } from '../parts/icDraw'
import { ohmOf } from '../parts/resolve'
import { isSupplyRail } from '../netNames'
import { fetChannel, fetNets, isFet, prefix, type LimitCheck, type LimitCtx } from '../review/derating'
import { isLedPart } from '../review/diodes'
import { regulatorNets } from '../review/voltages'

/** Spule eines Printrelais: 0,2 bis 1 W je nach Typ (Datenblätter SRD-05VDC-SL-C 0,36 W, G5LE 0,4 W, G2RL 0,4 W); gerechnet mit doppelter Reserve (Richtwert) */
const COIL_W = 2
const COIL = /^(A1|A2|COIL\d?|SPULE\d?|K[+-])$/i
/** Schütz, Hubmagnet und Ventil brauchen ein Vielfaches davon */
const STRONG = /SCH(Ü|UE)TZ|CONTACTOR|SOLENOID|MAGNET|VALVE|VENTIL|KFZ|AUTOMOTIVE/i
/** Sicherheit auf den Grenzstrom und Wärme ohne Kühlfläche: Schalttransistor im SOT-23 auf kleiner Lötfläche rund 300 K/W (Richtwert; AO3401A mit 6 cm² Kupfer 125 K/W) */
const SHARE = 0.75, RTH = 300, HOT = 1.6, RISE = 80
/** So viel über seinem Nennstrom liefert ein Regler, bevor er begrenzt (Richtwert, z. B. AMS1117 1 A Nennstrom, 1,5 A Grenze) */
const LIMIT = 1.5
/** Anschlüsse, an denen ein Baustein nur verbraucht oder steuert */
const DRAINS = /^(A?V?(CC|DD|DDA|DDIO|CCIO|CCA|CCB|IO)\w{0,3}|VIN\d?|IN\d?[+-]?|3V3|\+?3\.3V|5V|V\+|EN\w*|CE|CS|SHDN|RST|RESET|N?RESET|G|GATE|IO\d+|GPIO\d+|P[A-K]\d+|SDA|SCL|A\d|ADJ|FB|SENSE\w*|PG|MODE|WP|HOLD|BOOT\d?|SET|COMP)$/i

const role = (c: LimitCtx, f: Footprint, num: string) => (c.roles(f).get(num) ?? '').replace(/[\s~{}]/g, '')
const isCoil = (c: LimitCtx, f: Footprint) => /^(K|RL|RLY|REL)$/.test(prefix(f)) || c.pk(f).kind === 'relay'
const partsAt = (c: LimitCtx, n: number, self?: Footprint) => [...new Set(c.on(n).map(x => x.f))].filter(f => f !== self)
const padsAt = (f: Footprint, n: number) => f.pads.filter(p => p.net === n)
const cathode = (c: LimitCtx, f: Footprint, n: number): boolean | undefined => { const r = padsAt(f, n).map(p => role(c, f, p.num)); return r.some(x => /^(K|C|CATHODE|KATHODE)\d?$/i.test(x)) ? true : r.some(x => /^(A|ANODE)\d?$/i.test(x)) ? false : undefined }

/** Höchste Spannung, die an diesem Ende anliegen kann; hinter LED, Diode oder Widerstand die der Schiene dahinter */
function reach(c: LimitCtx, n: number, from: Footprint, depth = 2): number | undefined {
  const v = c.v(n); if (v !== undefined) return Math.abs(v)
  const l = partsAt(c, n, from); if (!depth || !l.length) return undefined
  const far = l.map(f => { const o = c.nets(f).filter(x => x !== n); return c.nets(f).length === 2 && /^(D|LED|LD|R)$/.test(prefix(f)) && o.length === 1 ? reach(c, o[0], f, depth - 1) : undefined })
  return far.every((x): x is number => x !== undefined) ? Math.max(...far) : undefined
}
/** Belegte Obergrenze (A) des Stroms, den die übrigen Teile an diesem Netz aufnehmen; Infinity, sobald eines davon ihn nicht nachweislich begrenzt */
function loadAt(c: LimitCtx, self: Footprint, net: number): number {
  const others = partsAt(c, net, self), own = Math.max(0, ...c.nets(self).map(n => Math.abs(c.v(n) ?? 0)))
  const one = (f: Footprint): number => {
    const pads = padsAt(f, net), nets = c.nets(f), far = nets.filter(n => n !== net), k = prefix(f), id = `${f.value} ${f.lib}`
    if (/^(C|TP|FID)$/.test(k)) return 0
    if (isCoil(c, f)) {
      // Nur die Spule: Am Kontakt hängt die fremde Last. Erkennbar am Anschlussnamen oder an der Freilaufdiode über denselben zwei Netzen
      const spule = (p: Footprint['pads'][number]) => COIL.test(role(c, f, p.num)) || COIL.test(p.num), diode = far.find(n => others.some(d => /^D$/.test(prefix(d)) && c.nets(d).length === 2 && c.nets(d).includes(n)) || others.length > 0 && self.pads.some(p => p.net === n && /^(COM|CLAMP)$/i.test(role(c, self, p.num))))
      const feed = pads.every(spule) ? far.find(n => f.pads.some(p => p.net === n && spule(p))) : pads.length === 1 && !pads.some(p => role(c, f, p.num)) ? diode : undefined, v = feed === undefined ? undefined : c.v(feed), w = /(\d+(?:[.,]\d+)?)\s*(m?)W\b/i.exec(f.value)
      return !v || STRONG.test(id) ? Infinity : Math.max(COIL_W, w ? +w[1].replace(',', '.') * (w[2] ? 1e-3 : 1) * 1.2 : 0) / Math.abs(v)
    }
    if (/^R[A-Z]?$/.test(k)) {
      const o = ohmOf(f); if (!o || far.length !== 1) return Infinity
      const a = c.gnd(far[0]) ? own || undefined : reach(c, far[0], f); return a === undefined ? Infinity : Math.max(a, own) / (o * 0.95)
    }
    // Freilaufdiode: sperrt im Betrieb und führt beim Abschalten nur weiter, was die Last daneben führte
    if (/^(D|CR)$/.test(k) && !isLedPart(f) && far.length === 1 && cathode(c, f, net) === false && (c.v(far[0]) ?? 0) > 0) return 0
    if (/^(U|IC)$/.test(k)) { const d = icDraw(c.text(f)); return d?.sure && pads.every(p => DRAINS.test(role(c, f, p.num))) ? d.max / 1000 + d.out : Infinity }
    if (/^(Q|T)$/.test(k)) return pads.every(p => /^(G|GATE|B|BASE)\d?$/i.test(role(c, f, p.num))) ? 0 : Infinity
    return Infinity
  }
  // Am Netz der Versorgung sagt die Summe nichts über den Schalter: dort hängen auch seine Quellen
  return others.length ? others.reduce((s, f) => s + one(f), 0) : 0
}
/** Kann dieser Schalter die Schiene auch speisen (ideale Diode, Umschalter zwischen Quellen)? Die Körperdiode eines P-Kanals leitet vom Drain zur Source, auch ausgeschaltet:
 *  Liegt am Drain eine Quelle, hilft das Gate nicht. Was dort hängt, entscheidet; ist es nur eine Klemme, sagen Netzname und Ruhelage des Gates, ob sie Ein- oder Ausgang ist */
function feedsBack(c: LimitCtx, f: Footprint, d: number, s: number, g: number | undefined): boolean {
  const l = partsAt(c, d, f), plug = l.some(x => isConnector(x) || /^(J|P|CN|CON|X)$/.test(prefix(x)))
  if (l.some(x => /^(BT|BAT|B)$/.test(prefix(x)) || isConnector(x) && /USB/i.test(`${x.value} ${x.lib}`) || /^(D|CR)$/.test(prefix(x)) && !isLedPart(x) && cathode(c, x, d) !== false && c.nets(x).some(n => n !== d && !c.gnd(n)) || c.isIC(x) && !padsAt(x, d).every(p => DRAINS.test(role(c, x, p.num))))) return true
  const pull = (to: (n: number) => boolean) => !!g && (to(g) || c.on(g).some(q => /^R/.test(prefix(q.f)) && c.nets(q.f).length === 2 && c.nets(q.f).some(n => n !== g && to(n))))
  // Gate in Ruhe an Masse: immer leitend, so schaltet man keine Last
  return plug && (pull(c.gnd) && !pull(n => n === s) || isSupplyRail(c.board.nets[d] ?? '') && !pull(n => n === s))
}
/** Was dieses Netz höchstens liefert: der eingetragene Strom oder der Grenzstrom der Regler, die es speisen, wenn nachweislich kein anderer Weg hineinführt */
function supplyOf(c: LimitCtx, limits: readonly LimitCheck[], net: number): number {
  const own = c.amps(net); if (own !== undefined) return own
  const seen = new Set([net]), todo = [net]; let sum = 0, regs = 0
  while (todo.length) {
    const n = todo.pop()!; if (seen.size > 12) return Infinity
    for (const f of partsAt(c, n)) {
      const k = prefix(f), nets = c.nets(f), far = nets.filter(x => x !== n), other = far.length === 1 ? far[0] : undefined, gnd = other !== undefined && c.gnd(other)
      if (/^(C|TP|FID|H|MH)$/.test(k)) continue
      if (isConnector(f) || /^(J|P|CN|CON|X|BT|BAT|B|K)$/.test(k)) { if (isCoil(c, f) && !isConnector(f) && padsAt(f, n).every(p => COIL.test(role(c, f, p.num)) || COIL.test(p.num))) continue; return Infinity }
      if (/^(R[A-Z]?|L|FB|F|FU|JP|SJ|NT)$/.test(k)) {
        const o = /^R/.test(k) ? ohmOf(f) : 0; if (gnd || o && o >= 1000) continue; if (other === undefined) return Infinity
        // Drossel des Reglers: Dahinter liegt sein Schaltknoten, gezählt wird er über seinen Ausgang
        if (/^L$/.test(k) && c.sw(other)) continue
        if (!seen.has(other)) { seen.add(other); todo.push(other) } continue
      }
      if (/^(D|CR|ZD|LED|LD)$/.test(k)) { if (gnd || cathode(c, f, n) === false) continue; return Infinity }
      if (/^(Q|T|M)$/.test(k)) {
        if (padsAt(f, n).every(p => /^(G|GATE|B|BASE)\d?$/i.test(role(c, f, p.num)))) continue
        const x = isFet(c, f) ? fetNets(c, f) : undefined; if (!x?.sure) return Infinity
        // Abgang: P-Kanal mit der Source an der Schiene oder Schalter gegen Masse. Andersherum speist er sie
        const to = x.s === n ? x.d : x.s; if (to !== undefined && c.gnd(to) || x.s === n && to !== undefined && fetChannel(c, f) === 'P' && !feedsBack(c, f, to, n, x.g)) continue
        return Infinity
      }
      if (c.isIC(f)) {
        if (regulatorNets(c.board, f, c.gnd, c.roles(f))?.out === n) { const max = limits.find(l => l.ref === f.ref && l.rule === 'derate-regulator')?.limit; if (!max) return Infinity; sum += max * LIMIT; regs++; continue }
        if (padsAt(f, n).every(p => DRAINS.test(role(c, f, p.num)))) continue
      }
      return Infinity
    }
  }
  return regs ? sum : Infinity
}
/** Sind die Lasten an allen diesen Ausgängen eines Bausteins belegt klein (je Ausgang höchstens limit A)? */
export const smallOutputs = (c: LimitCtx, f: Footprint, outs: readonly number[], limit: number): boolean => outs.length > 0 && outs.every(n => loadAt(c, f, n) <= limit)
/** Ist belegt, dass dieser Schalter nur wenig Strom führt? Rückgabe: Obergrenze in A, sonst undefined */
export function smallLoad(c: LimitCtx, limits: readonly LimitCheck[], f: Footprint, limit: number | undefined): number | undefined {
  if (!limit || !/^(Q|T|M)\d/i.test(f.ref)) return undefined
  const path = [...new Set(f.pads.filter(p => p.net > 0 && /^(D|DRAIN|S|SOURCE|C|COLLECTOR|E|EMITTER)\d?$/i.test(role(c, f, p.num) || p.num)).map(p => p.net))], ends = path.filter(n => !c.gnd(n)); if (path.length !== 2 || !ends.length) return undefined
  // Im Wandler fließt je Seite ein anderer Strom, im Mittel sagt keiner etwas über den Schalter
  if (ends.some(n => c.sw(n) || partsAt(c, n).some(x => prefix(x) === 'L'))) return undefined
  const top = Math.min(...ends.map(n => Math.min(loadAt(c, f, n), supplyOf(c, limits, n)))), rds = c.data(f)?.rdsOn
  // Beim Bipolartransistor fallen höchstens rund 0,7 V ab
  const watts = rds ? top * top * rds / 1000 * HOT : top * 0.7
  return top <= SHARE * limit && watts * RTH <= RISE ? top : undefined
}
