// Relaisspulen: an welcher Schiene sie liegen. Die Spule ist das Anschlusspaar, dessen eines Ende ein Transistor schaltet und dessen anderes
// an einer Versorgung hängt. Kontakte an derselben Schiene und ein Verpolschutz-MOSFET davor dürfen nicht damit verwechselt werden.
import type { Footprint } from '../model'
import { fetChannel, fetNets, isFet, prefix, type LimitCtx } from './derating'
import { switchedNets } from './feeds'

export interface Coil { f: Footprint; /** Nennspannung laut Wert; fehlt = steht nicht dabei */ rated?: number; rail?: number; /** warum sich die Spannung nicht beurteilen lässt */ open?: string }
/** übliche Nennspannungen von Spulen; „10A 30VDC" im Wert ist die Schaltleistung der Kontakte */
const COIL_V = new Set([3, 5, 6, 9, 12, 15, 18, 24, 48, 60])
const isRelay = (f: Footprint) => /^(K|RL|RLY|REL|RELAY|RELAIS)$/i.test(prefix(f)) || /relay|relais/i.test(`${f.value} ${f.lib}`)

/** Halbleiterrelais: eine LED statt einer Spule (Omron G3…, Panasonic PhotoMOS AQ…, IXYS CPC1…) */
export const isSolidState = (f: Footprint) => /solid.?state|SSR|photo-?mos|opto-?mos|halbleiterrel|(?<![A-Z0-9])(G3[A-Z]{2}|AQ[HVWYZ]\d|CPC1\d)/i.test(`${f.value} ${f.lib} ${f.props.LibRef ?? ''}`)
/** Nennspannung der Spule aus dem Wert. „10A 30VDC" und „10A/250VAC/30VDC" sind die Schaltleistung der Kontakte (das „1A" in „G5RL-1A 5V" ist die Kontaktart); bleiben mehrere Spannungen übrig, ist es offen */
function coilVolts(value: string): number | undefined {
  const v = value.toUpperCase(), own = /(?:SPULE|COIL)\D{0,8}(\d{1,2})\s*V/.exec(v)?.[1]; if (own) return +own
  const t = v.replace(/(?<![\w.,-])\d+(?:[.,]\d+)?\s*A\s*[\/@]?\s*(?:1[2-9]|[2-9]\d|\d{3})\s*V(?:AC|DC)?(?:\/\d{1,3}\s*V(?:AC|DC)?)*/g, ' '), pick = (re: RegExp) => [...new Set([...t.matchAll(re)].map(m => +m[1]).filter(x => COIL_V.has(x)))]
  for (const re of [/(?<!\d)(\d{1,2})\s*VDC/g, /(?<=^| )HF\d+[A-Z]*(?:-[A-Z]+)?\/0?(\d{1,2})(?:-|$)/g, /(?<!V)DC\s?(\d{1,2})(?!\d|\s*A)/g, /(?<![\w.,])(\d{1,2})\s?V(?![A-Z0-9])/g]) { const l = pick(re); if (l.length) return l.length === 1 ? l[0] : undefined }
  return undefined
}

export function relayCoils(c: LimitCtx): Coil[] {
  const out: Coil[] = [], driven = switchedNets(c), plus = (n: number) => !c.gnd(n) && (c.v(n) ?? 0) > 0
  for (const f of c.parts) {
    if (!isRelay(f) || isSolidState(f) || c.isIC(f) || /^(J|P|CN|CON|X|Q|D|R|C)$/.test(prefix(f))) continue
    const rated = coilVolts(f.value)
    const nets = c.nets(f), isSwitch = (n: number) => !plus(n) && !c.gnd(n) && c.on(n).some(x => x.f !== f && (isFet(c, x.f) ? fetNets(c, x.f).d === n : /^(Q|T)$/.test(prefix(x.f)) && !/^(B\d?|BASE)$/.test(c.roles(x.f).get(x.pad.num) ?? '') || c.isIC(x.f) && driven.has(n)))
    const sw = nets.filter(isSwitch)
    if (!sw.length) { if (rated && nets.length > 2) out.push({ f, rated, open: 'Transistor an der Spule nicht erkennbar' }); continue }
    // Zuerst zählt die Freilaufdiode: Sie liegt parallel zur Spule
    const rails = nets.filter(plus), pairs = sw.flatMap(s => rails.filter(r => c.on(s).some(x => /^(D|CR)$/.test(prefix(x.f)) && c.nets(x.f).includes(r))))
    const high = sw.flatMap(s => nets.some(c.gnd) ? c.on(s).filter(x => isFet(c, x.f) && fetChannel(c, x.f) === 'P').flatMap(x => { const q = fetNets(c, x.f).s; return q && plus(q) ? [q] : [] }) : [])
    const l = [...new Set(pairs.length ? pairs : rails.length ? rails : high)]
    if (l.length !== 1) out.push({ f, rated, open: l.length ? 'mehrere Versorgungen am Relais, Spule nicht zuzuordnen' : 'Versorgung der Spule nicht erkennbar' })
    else out.push(rated ? { f, rated, rail: l[0] } : { f, rail: l[0], open: 'Spulenspannung steht nicht eindeutig im Wert des Relais' })
  }
  return out
}
