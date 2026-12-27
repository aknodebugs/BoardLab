// Abwärtswandler auf der Platine erkennen (Baustein mit Schaltpin, Spule dahinter) und den Schaltknoten breit führen: Über die Strecke
// Schaltpin – Diode – Spule läuft bei jedem Takt der volle Spulenstrom (Datenblatt TI TPS54360B, Layout: SW kurz und breit).
import type { Board, Footprint, Pad } from '../model'
import { GND_RE } from '../netNames'
import { padRoles } from '../review/voltages'
import { rulesOf } from '../rules'

export interface Converter { ic: Footprint; coil: Footprint; sw: number; in: number; out: number; inPads: Pad[]; outPads: Pad[] }
const SW = /^(SW|LX|PH|VSW|PHASE)$/i, IN = /^P?V?IN$/i
export function converters(board: Board): Converter[] {
  const out: Converter[] = [], gnd = (n: number) => GND_RE.test(board.nets[n] ?? '')
  for (const ic of board.footprints) {
    if (!/^(U|IC)\d/i.test(ic.ref) || ic.pads.length < 5) continue
    const role = padRoles(board, ic), of = (re: RegExp) => ic.pads.filter(p => p.net > 0 && re.test(p.pin || role.get(p.num) || ''))
    const sw = [...new Set(of(SW).map(p => p.net))], inPads = of(IN).filter(p => !gnd(p.net)); if (sw.length !== 1 || !inPads.length) continue
    const coil = board.footprints.find(f => /^L\d/i.test(f.ref) && f.pads.some(p => p.net === sw[0]) && f.pads.some(p => p.net > 0 && p.net !== sw[0]))
    const o = coil?.pads.find(p => p.net > 0 && p.net !== sw[0])?.net
    // liegt hinter der Spule der Eingang, ist es ein Aufwärtswandler
    if (coil && o !== undefined && !gnd(o) && o !== inPads[0].net) out.push({ ic, coil, sw: sw[0], in: inPads[0].net, out: o, inPads: inPads.filter(p => p.net === inPads[0].net), outPads: coil.pads.filter(p => p.net === o) })
  }
  return out
}

/** Bahnbreite des Schaltknotens in mm: etwa so breit wie zwei Pins, an der Feinteilung wird sie von selbst schmaler (geschätzt) */
const WIDE = { big: 1.4, small: 0.8 }
/** Eigene Netzklasse für jeden Schaltknoten, vor den Stromklassen; der Strom der bisherigen Klasse bleibt eingetragen */
export function wideSwitch(board: Board): Board {
  const rules = rulesOf(board); let classes = rules.classes ?? []
  const free = () => { for (let i = 1; ; i++) { const n = `Schaltknoten${i > 1 ? ' ' + i : ''}`; if (!classes.some(k => k.name === n)) return n } }
  converters(board).forEach(c => {
    const net = board.nets[c.sw], old = classes.find(k => k.nets.includes(net)), w = Math.max(old?.trackWidth ?? 0, c.ic.pads.length > 7 ? WIDE.big : WIDE.small)
    // zweimal derselbe Name wäre für die Regeln eine einzige Klasse; ein erneuter Aufruf behält den eigenen
    const own = old?.nets.length === 1 && /^Schaltknoten( \d+)?$/.test(old.name) ? old.name : free()
    classes = [{ ...old, name: own, nets: [net], trackWidth: w }, ...classes.map(k => k === old ? { ...k, nets: k.nets.filter(n => n !== net) } : k).filter(k => k.nets.length)]
  })
  return classes === rules.classes ? board : { ...board, rules: { ...rules, classes } }
}
