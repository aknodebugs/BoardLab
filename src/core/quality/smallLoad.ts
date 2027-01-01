// Wie viel Strom ein Schalter höchstens schalten muss, soweit es die Schaltung belegt. Ein AO3400A kann fünf Ampere, an einer Relaisspule fließen trotzdem nur
// Zehntel: Dann fehlt zum Urteil kein eingetragener Strom. Was die Schaltung nicht begrenzt (Klemme, fremder Baustein), bleibt unbekannt.
import type { Footprint } from '../model'
import { drawAmps } from '../current/loadPath'
import { regulatorNets } from '../review/voltages'
import type { LimitCheck, LimitCtx } from '../review/derating'

/** Spule eines Printrelais: 0,2 bis 1 W je nach Typ (Datenblätter SRD-05VDC-SL-C 0,36 W, G5LE 0,4 W, G2RL 0,4 W); gerechnet mit doppelter Reserve (Richtwert) */
const COIL_W = 2
const COIL = /^(A1|A2|COIL\d?|SPULE\d?|K[+-])$/i
/** Sicherheit auf den Grenzstrom und Wärme ohne Kühlfläche: SOT-23 auf kleinster Lötfläche rund 350 K/W (Richtwert) */
const SHARE = 0.75, RTH = 350, HOT = 1.6, RISE = 80

/** Belegte Obergrenze (A) des Stroms, den die übrigen Teile an diesem Netz aufnehmen; Infinity, wenn eines davon ihn nicht begrenzt */
function loadAt(c: LimitCtx, self: Footprint, net: number): number {
  const others = [...new Set(c.on(net).map(x => x.f))].filter(f => f !== self), coil = (f: Footprint) => /^(K|RL|RLY|REL)$/.test((/^[A-Za-z]+/.exec(f.ref)?.[0] ?? '').toUpperCase()) || c.pk(f).kind === 'relay'
  let sum = 0
  for (const f of others) {
    const pads = f.pads.filter(p => p.net === net), roles = c.roles(f)
    if (coil(f)) {
      // Nur die Spule: Am Kontakt hängt die fremde Last. Erkennbar am Anschlussnamen oder an der Freilaufdiode über denselben zwei Netzen
      const far = c.nets(f).filter(n => n !== net), named = pads.every(p => COIL.test((roles.get(p.num) ?? '').trim()) || COIL.test(p.num)), diode = far.find(n => others.some(d => /^D\d/i.test(d.ref) && c.nets(d).length === 2 && c.nets(d).includes(n)))
      const feed = named ? far.find(n => f.pads.some(p => p.net === n && (COIL.test((roles.get(p.num) ?? '').trim()) || COIL.test(p.num)))) : diode, v = feed === undefined ? undefined : c.v(feed)
      if (feed === undefined || !v) return Infinity
      sum += COIL_W / Math.abs(v); continue
    }
    // Freilaufdiode: Sie führt nur, was die Spule daneben führt
    if (/^D\d/i.test(f.ref) && c.nets(f).length === 2 && others.some(k => coil(k) && c.nets(f).every(n => c.nets(k).includes(n)))) continue
    sum += Math.max(0, ...pads.map(p => drawAmps(c.board, f, roles, p, false)))
  }
  return sum
}
/** Was dieses Netz höchstens liefert: der eingetragene Strom oder der Grenzstrom des Reglers, der es speist */
function supplyOf(c: LimitCtx, limits: readonly LimitCheck[], net: number): number {
  const own = c.amps(net); if (own !== undefined) return own
  const feeds = [...new Set(c.on(net).map(x => x.f))], regs = feeds.flatMap(f => c.isIC(f) && regulatorNets(c.board, f, c.gnd, c.roles(f))?.out === net ? [limits.find(l => l.ref === f.ref && l.rule === 'derate-regulator')?.limit ?? Infinity] : [])
  return regs.length ? regs.reduce((a, b) => a + b, 0) : Infinity
}
/** Ist belegt, dass dieser Schalter nur wenig Strom führt? Rückgabe: Obergrenze in A, sonst undefined */
export function smallLoad(c: LimitCtx, limits: readonly LimitCheck[], f: Footprint, limit: number | undefined): number | undefined {
  if (!limit || !/^(Q|T|M)\d/i.test(f.ref)) return undefined
  const roles = c.roles(f), path = [...new Set(f.pads.filter(p => p.net > 0 && /^(D|DRAIN|S|SOURCE|C|COLLECTOR|E|EMITTER)\d?$/i.test(roles.get(p.num) ?? p.num)).map(p => p.net))], ends = path.filter(n => !c.gnd(n)); if (path.length !== 2 || !ends.length) return undefined
  const top = Math.min(...ends.map(n => Math.min(loadAt(c, f, n), supplyOf(c, limits, n)))), rds = c.data(f)?.rdsOn
  // Beim Bipolartransistor fallen höchstens rund 0,7 V ab
  const watts = rds ? top * top * rds / 1000 * HOT : top * 0.7
  return top <= SHARE * limit && watts * RTH <= RISE ? top : undefined
}
