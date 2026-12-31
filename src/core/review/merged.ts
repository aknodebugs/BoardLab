// Brücken in Signalleitungen: 0 Ω, Ferrit, geschlossener Lötjumper und Netzverbinder trennen ein Netz nur im Schaltplan. Regeln, die Beschaltung lesen, sehen die
// Platine mit zusammengelegten Netzen. Masse und Versorgungen bleiben getrennt: Dort sagt die Brücke selbst etwas aus. Ebenso alles, wobei die Lage zählt.
import { isPin, type Footprint } from '../model'
import { isNotFitted } from '../circuit/values'
import { isSupplyRail } from '../netNames'
import { ohmOf } from '../parts/resolve'
import { limitCtx, prefix, type LimitCtx } from './derating'
import type { Rule } from './outcome'

/** Auch „SolderJumper-2_P1.3mm_Bridged"; „Unbridged", „NotBridged" und „nicht geschlossen" sind offen */
const CLOSED = /(?<!UN|NOT[ _-]?|NICHT[ _-]?|NO[ _-]?)(BRIDGED|CLOSED|GESCHLOSSEN)/i
/** Vermerk am Wert, dass das Teil fehlt: „0R NC", „0R/NM" */
const EMPTY = (v: string) => isNotFitted(v) || /(?:^|[\s/,(-])N\/?[CM]\)?$/i.test(v.trim())
/** Induktivität im Wert („10uH@1MHz"): eine Speicherdrossel, kein Ferrit */
const HENRY = /\d\s*[NUµΜμM]?H(?![A-Z])/i
/** Pins, an denen eine Versorgung liegt. VS nicht: So heißt am Brückentreiber der Schaltknoten; VINP und VINN sind Messeingänge */
const FED = /^([AP]?VCC|[ADIOP]*VDD)[A-Z\d]*$|^(VIN|VBAT|VM|VBUS|VSUP|V\+)[AB]?\d?$/
/** Leitet dieses Teil ohne nennenswerten Widerstand? Ein offener oder unbekannter Jumper zählt nicht */
export function isBridge(f: Footprint): boolean {
  const p = prefix(f), t = `${f.value} ${f.lib}`; if (f.pads.filter(q => isPin(q) && q.net).length !== 2 || EMPTY(f.value)) return false
  return p === 'R' ? ohmOf(f) === 0 : p === 'NT' || (p === 'FB' || p === 'L' && /FERRIT|BEAD|@\s*\d+\s*MHZ/i.test(t)) && !HENRY.test(f.value) || /^(JP|SJ)$/.test(p) && CLOSED.test(t)
}
const kept = new WeakMap<LimitCtx, LimitCtx>()
export function merged(c: LimitCtx): LimitCtx {
  const had = kept.get(c); if (had) return had
  const root = new Map<number, number>(), of = (n: number): number => { const r = root.get(n); return r === undefined ? n : of(r) }, fixed = (n: number) => c.gnd(n) || !c.sw(n) && (isSupplyRail(c.board.nets[n] ?? '') || c.on(n).some(q => c.isIC(q.f) && FED.test((c.roles(q.f).get(q.pad.num) ?? '').toUpperCase().replace(/[\s_]/g, '')))) || (c.near(n) ?? 0) !== 0 && !c.volts.get(n)?.derived && !c.sw(n), gone = new Set<Footprint>()
  /** Der Name mit eingetragenem Strom oder eigener Spannung bleibt stehen, sonst der sprechende */
  const rank = (n: number) => (c.amps(n) !== undefined ? 4 : 0) + (c.volts.has(n) ? 2 : 0) + (/^(NET[-_ (]|N?\$|N\$)/i.test(c.name(n)) ? 0 : 1)
  for (const f of c.parts) if (isBridge(f)) { const l = c.nets(f); if (l.length !== 2 || l.some(fixed)) continue; const [a, b] = l.map(of); gone.add(f); if (a !== b) root.set(rank(a) >= rank(b) ? b : a, rank(a) >= rank(b) ? a : b) }
  const out = gone.size ? limitCtx({ ...c.board, footprints: c.board.footprints.filter(f => !gone.has(f)).map(f => f.pads.some(p => root.has(p.net)) ? { ...f, pads: f.pads.map(p => root.has(p.net) ? { ...p, net: of(p.net) } : p) } : f) }, { volts: c.volts, profile: c.prof }) : c
  kept.set(c, out); return out
}
/** Regel auf die Platine mit zusammengelegten Signalnetzen anwenden */
export const overBridges = (rule: Rule): Rule => x => rule({ ...x, limits: merged(x.limits) })
