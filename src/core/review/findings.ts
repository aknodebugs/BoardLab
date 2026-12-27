// Befunde des Prüfstands: Schaltung, Versorgung, Kupfer, Wärme und Firmware in einer Liste „was ist, wie viel gegen welche Grenze,
// warum zählt das, was tun“. Reihenfolge: nicht in Ordnung, knapp, nicht beurteilt, in Ordnung. „Nicht beurteilt“ zählt nie als in Ordnung.
// judgeBench rechnet zu jedem Vorschlag die Wirkung nach, bevor er gezeigt wird; was nichts bringt, fällt weg.
import type { PartReport } from '../sim/translate'
import type { Finding } from '../checks'
import type { Board } from '../model'
import type { SimNetlist } from '../sim/netlist'
import { runDrc, type Violation } from '../drc'
import { newViolations, refilled } from './limits'
import { TRUST_LABEL } from '../calc/basis'
import { eValue, E_VALUES } from '../calc/eseries'
import { loopGains, type LoopReport } from '../sim/ac'
import { netElectrics, type NetElectrics } from '../current/overview'
import { classify } from '../packages'
import { resolvePart, HEATSINKS } from '../parts/resolve'
import { ampMin, ampText, benchAt, neededWidth, shortNet, widenNet, widenTrials, type BenchRequest, type BenchSim, type Change, type Effect, type LoadCase, type RowState, type Snapshot, type Trial } from './benchState'

export type FindingArea = 'Schaltung' | 'Versorgung' | 'Kupfer' | 'Wärme' | 'Firmware'
/** Vorschlag, der sich am Prüfstand mit einem Klick ausprobieren lässt, mit nachgerechneter Wirkung */
export interface Fix {
  label: string; change: Change
  /** Messgröße vorher und danach */
  before: string; after: string; state: RowState
  /** neue oder schlimmere Befunde durch diese Änderung */
  worse?: string[]
  /** was sich dabei sonst ändert oder geprüft wurde */
  note?: string
}
export interface BenchFinding {
  id: string; state: RowState; title: string; text: string; area?: FindingArea
  /** Messwert, Grenzwert und Herkunft des Grenzwerts */
  value?: string; limit?: string; from?: string
  /** Folge, wenn es so bleibt */
  why?: string
  /** was der Nutzer tun kann */
  todo?: string
  fixes?: Fix[]
  refs?: string[]; net?: string
}
const de = (v: number, d = 3) => String(+v.toPrecision(d)).replace('.', ',')
export const STATE_TEXT: Record<RowState, string> = { error: 'nicht in Ordnung', warn: 'knapp', unknown: 'nicht beurteilt', ok: 'in Ordnung' }
export const STATE_RANK: Record<RowState, number> = { error: 0, warn: 1, unknown: 2, ok: 3 }
const list = (l: string[], n = 4) => l.length > n ? `${l.slice(0, n).join(', ')} und ${l.length - n} weitere` : l.join(', ')
const u = (v: number, unit: 'V' | 'A') => unit === 'A' ? ampText(v) : `${de(v)} V`

/** Bausteine, deren Strom an einer Versorgung fehlt: je Baustein ein Eintrag mit dem Netz */
export function missingConsumers(s: Snapshot, parts: PartReport[]): { ref: string; value: string; net: string }[] {
  const out: { ref: string; value: string; net: string }[] = []
  // auch hinter Ferrit, Spule oder Sicherung hängt der Baustein an der Versorgung
  for (const net of new Set([...s.rails.map(r => r.net), ...s.nets.filter(n => n.fed).map(n => n.net)])) for (const ref of s.nets.find(n => n.net === net)?.missing ?? []) if (!out.some(o => o.ref === ref && o.net === net)) out.push({ ref, value: parts.find(p => p.ref === ref)?.value ?? '', net })
  return out
}

const rank = (f: BenchFinding) => STATE_RANK[f.state] * 10 + (f.state === 'unknown' ? ['reached', 'missing', 'nomax'].indexOf(f.id) + 1 || 9 : 0)
/** wichtigste zuerst; bei gleichem Zustand bleibt die Reihenfolge der Bereiche */
export const sortFindings = (l: BenchFinding[]) => l.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).map(x => x.f)

export function benchFindings(s: Snapshot, sim: Pick<BenchSim, 'noMax'> & { parts: PartReport[] }, load: LoadCase): BenchFinding[] {
  if (s.error) return [{ id: 'none', state: 'unknown', area: 'Versorgung', title: 'Noch kein Ergebnis', text: s.error, todo: /kein Modell/.test(s.error) ? 'Statt des Reglers die Ausgangsspannung als Einspeisung eintragen, dann rechnet alles dahinter.' : /Einspeisung/.test(s.error) ? 'Einspeisung anschließen.' : 'Werte der beteiligten Bauteile prüfen; bis dahin gibt es keine Zahlen.' }]
  const out: BenchFinding[] = []
  for (const r of s.rails) {
    const name = r.from === 'Regler' ? `${shortNet(r.net)} von ${r.ref}` : `Einspeisung ${shortNet(r.net)}`
    if (r.state === 'unknown' && r.from === 'Regler' && Math.abs(r.volts - r.set) > 0.02 * Math.abs(r.set)) out.push({ id: `unfed:${r.ref}:${r.net}`, state: 'unknown', area: 'Versorgung', net: r.net, refs: r.ref ? [r.ref] : [], title: `${shortNet(r.net)} von ${r.ref} nicht beurteilt`, text: r.why, todo: `Unter „Versorgung“ die Spannung an ${shortNet(r.vinNet ?? 'seinem Eingang')} oder am Stecker davor eintragen, Schalter davor schließen.` })
    if (r.state !== 'error' && r.state !== 'warn') continue
    const off = Math.abs(r.volts - r.set) > 0.02 * Math.abs(r.set), near = r.limit !== undefined && r.amps > 0.8 * r.limit, tight = r.head !== undefined && r.need !== undefined && r.head < r.need + 0.2
    out.push({
      id: `rail:${r.ref ?? ''}:${r.net}`, state: r.state, area: 'Versorgung', net: r.net, ...(r.ref ? { refs: [r.ref] } : {}),
      title: off ? `${name}: ${de(r.volts)} V statt ${de(r.set)} V` : `${name}: kaum Reserve`, text: r.why,
      ...(off ? { value: `${de(r.volts)} V`, limit: `${de(r.set)} V ± 2 %`, from: r.from === 'Regler' ? 'eingestellte Ausgangsspannung' : 'Spannung der Einspeisung' }
        : near ? { value: ampMin(r.amps, r.missing), limit: `höchstens ${ampText(r.limit!)}`, from: `Strombegrenzung${r.limitTrust ? `, ${TRUST_LABEL[r.limitTrust]}` : ''}` }
        : tight ? { value: `${de(r.head!)} V über dem Regler`, limit: `mindestens ${de(r.need!)} V`, from: 'Spannungsabfall im Reglermodell' } : {}),
      why: r.state === 'error' ? 'Alles, was an dieser Versorgung hängt, arbeitet nicht oder fällt zeitweise aus.' : 'Bei etwas weniger Eingangsspannung, mehr Last oder Wärme bricht die Spannung ein.',
      todo: r.from === 'Einspeisung' ? 'Polung und Bauteile direkt am Eingang prüfen.' : r.vin !== undefined && Math.abs(r.vin) < 0.5 ? 'Den Weg von der Einspeisung zum Reglereingang prüfen: Schalter, Sicherung, Diode, Verbindung.' : /schaltet nicht ein/.test(r.why) ? 'Eingangsspannung und Freigabe-Anschluss (EN) des Reglers prüfen.' : tight ? 'Eingangsspannung erhöhen oder einen Regler mit weniger Spannungsabfall nehmen.' : 'Last verringern oder einen stärkeren Regler nehmen.'
    })
  }
  // je Bereich die größte Überschreitung zuerst
  for (const x of [...s.stress].sort((a, b) => b.value / b.limit - a.value / a.limit)) if (x.state === 'error' || x.state === 'warn') out.push({
    id: `stress:${x.ref}:${x.what}`, state: x.doubt ? 'warn' : x.state, area: 'Schaltung', refs: [x.ref], title: `${x.ref}: ${x.what} ${u(x.value, x.unit)}`, value: u(x.value, x.unit), limit: `höchstens ${u(x.limit, x.unit)}`, from: x.from,
    text: `${Math.round(100 * x.value / x.limit)} % des erlaubten Werts.${x.doubt ? ` ${x.doubt}, der Wert ist unsicher.` : ''}`,
    why: x.state === 'warn' ? 'Eine Überspannung oder Stromspitze liegt schnell über der Grenze.' : /Kondensator/.test(x.what) ? 'Der Kondensator kann durchschlagen und einen Kurzschluss bilden.' : /Gate/.test(x.what) ? 'Die dünne Isolierschicht am Gate schlägt durch, der Transistor schaltet danach nicht mehr ab oder gar nicht mehr ein.' : /Sperr/.test(x.what) ? 'Die Diode bricht durch und lässt Strom in der falschen Richtung fließen.' : /Eingang/.test(x.what) ? 'Der Regler kann zerstört werden und die Eingangsspannung durchlassen.' : 'Das Bauteil wird überlastet und fällt aus, oft mit Kurzschluss.',
    todo: x.state === 'error' ? /Gate/.test(x.what) ? 'Die Gate-Spannung mit einem Spannungsteiler oder einer Z-Diode zwischen Gate und Source begrenzen.' : 'Bauteil mit höherem Grenzwert wählen oder die Belastung senken.' : 'Reserve prüfen: üblich sind mindestens 15 bis 20 %.'
  })
  // Linearregler verheizen die Differenz: ein Schaltregler mit 85 % Wirkungsgrad (vorsichtiger Richtwert) lässt P · (1/0,85 − 1) übrig
  const ldo = (ref: string) => { const r = s.rails.find(x => x.ref === ref && x.kind === 'ldo'); return r && r.amps > 0 ? `Einen Schaltregler nehmen: Bei 85 % Wirkungsgrad (Richtwert) blieben etwa ${de(r.set * r.amps * (1 / 0.85 - 1), 2)} W. Sonst weniger Eingangsspannung oder mehr Kupfer am Regler.` : undefined }
  const over = (h: Snapshot['heat'][number]) => h.rated ? h.watts / h.rated : h.t !== undefined ? (h.t - s.ambient) / Math.max(1, h.tMax - s.ambient) : 0
  for (const h of [...s.heat].sort((a, b) => over(b) - over(a))) if (h.state === 'error' || h.state === 'warn') out.push({
    id: `heat:${h.ref}`, state: h.state, area: 'Wärme', refs: [h.ref], title: h.t !== undefined ? h.t > h.tMax + 50 ? `${h.ref}: weit überlastet, rechnerisch ${Math.round(h.t)} °C` : `${h.ref}: etwa ${Math.round(h.t)} °C` : `${h.ref}: ${de(h.watts)} W`, text: `${h.why} Verlustleistung ${de(h.watts)} W bei ${de(s.ambient)} °C Umgebung.${!h.rated && h.t! > h.tMax + 50 ? ' So heiß wird es in Wirklichkeit nicht.' : ''}`,
    ...(h.rated ? { value: `${de(h.watts)} W`, limit: `höchstens ${de(h.rated)} W`, from: h.derate !== undefined ? 'Nennbelastbarkeit der Bauform, über 70 °C gemindert nach IEC 60115' : 'Nennbelastbarkeit der Bauform, empfohlen bis 60 %' } : { value: `${Math.round(h.t!)} °C (${Math.round(h.lo!)} bis ${Math.round(h.hi!)})`, limit: `höchstens ${h.tMax} °C`, from: h.tMaxFrom ?? 'Bauteildaten' }),
    why: h.rated ? 'Der Widerstand wird heiß, verändert seinen Wert und kann die Platine verbrennen.' : h.state === 'error' ? 'Das Bauteil schaltet ab, altert schnell oder fällt aus.' : 'An einem warmen Tag oder im Gehäuse ist die Grenze erreicht.',
    todo: h.rated ? 'Größere Bauform oder höheren Widerstandswert nehmen.' : ldo(h.ref) ?? 'Unter „Wärme“ genau rechnen, mehr Kupfer oder einen Kühlkörper vorsehen.'
  })
  const miss = missingConsumers(s, sim.parts)
  if (miss.length) out.push({ id: 'missing', state: 'unknown', area: 'Versorgung', refs: [...new Set(miss.map(m => m.ref))], title: `Strom von ${list([...new Set(miss.map(m => m.ref))])} fehlt`, text: 'Für diese Bausteine gibt es kein Modell und keine Stromangabe. Belastung, Verluste und Temperaturen sind deshalb zu klein gerechnet.', todo: 'Unter „Versorgung“ den Strom aus dem Datenblatt eintragen.' })
  if (load === 'max' && sim.noMax.length) out.push({ id: 'nomax', state: 'unknown', area: 'Versorgung', title: `Volllast von ${list(sim.noMax)} nicht bekannt`, text: 'Gerechnet ist dafür der typische Strom.', todo: 'Höchststrom unter „Versorgung“ eintragen.' })
  const float = s.nets.filter(n => n.state === 'schwebend').length, unsure = s.nets.filter(n => n.state === 'unsicher')
  if (unsure.length) out.push({ id: 'unsure', state: 'unknown', area: 'Schaltung', title: `${unsure.length} von ${s.nets.length} Netzen hängen an Bausteinen ohne Modell`, text: `${list(unsure.map(n => shortNet(n.net)))}: Der Baustein kann sie treiben, deshalb steht dort keine sichere Spannung.` })
  if (float) out.push({ id: 'float', state: 'unknown', area: 'Schaltung', title: `${float} ${float === 1 ? 'Netz' : 'Netze'} ohne feste Spannung`, text: 'Dort gibt es keinen Gleichstrompfad, eine Spannung lässt sich nicht angeben.' })
  const caps = (s.noLimit ?? []).filter(x => /Kondensator/.test(x.what)).sort((a, b) => b.value - a.value), rest = (s.noLimit ?? []).filter(x => !/Kondensator/.test(x.what))
  if (caps.length) out.push({ id: 'capvolt', state: 'unknown', area: 'Schaltung', refs: caps.map(c => c.ref), title: `Nennspannung von ${caps.length === 1 ? caps[0].ref : `${caps.length} Kondensatoren`} nicht bekannt`, text: `${list(caps.map(c => `${c.ref} mit ${de(c.value)} V`))}: Ob das zulässig ist, lässt sich nicht sagen.`, todo: 'Nennspannung in den Wert schreiben, z. B. „10 µF 25 V“.' })
  if (rest.length) out.push({ id: 'nolimit', state: 'unknown', area: 'Schaltung', refs: [...new Set(rest.map(c => c.ref))], title: `Grenzwerte von ${list([...new Set(rest.map(c => c.ref))])} nicht bekannt`, text: `${list(rest.map(c => `${c.ref}: ${c.what} ${u(c.value, c.unit)}`), 3)}.`, todo: 'Mit dem Datenblatt vergleichen oder dort Werte für das Bauteil eintragen.' })
  const noTemp = s.heat.filter(h => h.state === 'unknown' && h.t === undefined && !h.rated)
  if (noTemp.length) out.push({ id: 'notemp', state: 'unknown', area: 'Wärme', refs: noTemp.map(h => h.ref), title: `Temperatur von ${list(noTemp.map(h => h.ref))} nicht bekannt`, text: 'Der Wärmewiderstand fehlt.', todo: 'Die Platine unter „Strom & Wärme“ rechnen.' })
  const good = s.rails.filter(r => r.from === 'Regler' && Math.abs(r.volts - r.set) <= 0.02 * Math.abs(r.set))
  for (const r of good) if (r.state === 'ok') out.push({ id: `ok:${r.ref}:${r.net}`, state: 'ok', area: 'Versorgung', net: r.net, refs: r.ref ? [r.ref] : [], title: `${shortNet(r.net)}: ${de(r.volts)} V`, text: `${r.ref} hält die eingestellte Spannung bei ${ampText(r.amps)}. ${r.why}` })
  // erreichte Spannungen ohne vollständige Last in einer Zeile: gute Nachricht, aber kein „in Ordnung“
  const half = good.filter(r => r.state === 'unknown')
  const lost = half.filter(r => r.missing)
  if (half.length) out.push({ id: 'reached', state: 'unknown', area: 'Versorgung', refs: half.map(r => r.ref!), title: half.map(r => `${shortNet(r.net)} ${de(r.volts)} V`).join(', ') + ' erreicht', text: `${half.length === 1 ? 'Der Regler startet und hält' : 'Die Regler starten und halten'} die eingestellte Spannung. ${lost.length ? `Ob ${lost.length === 1 && half.length === 1 ? 'er auch die volle Last schafft' : 'sie auch die volle Last schaffen'}, zeigt sich erst mit den fehlenden Strömen.` : ''}${lost.length < half.length ? `${lost.length ? ' ' : ''}Wie viel Strom ${list(half.filter(r => !r.missing).map(r => r.ref!))} liefern kann, ist nicht bekannt.` : ''}` })
  return sortFindings(out)
}
/** Gesamturteil in einem Satz */
export function verdict(l: BenchFinding[]): { state: RowState; text: string } {
  const n = (s: RowState) => l.filter(x => x.state === s).length, e = n('error'), w = n('warn'), q = n('unknown')
  if (l[0]?.id === 'none') return { state: 'unknown', text: l[0].text }
  if (e) return { state: 'error', text: `${e} ${e === 1 ? 'Punkt' : 'Punkte'} nicht in Ordnung${w ? `, ${w} knapp` : ''}${q ? `, ${q} nicht beurteilt` : ''}` }
  if (w) return { state: 'warn', text: `${w} ${w === 1 ? 'Punkt' : 'Punkte'} knapp${q ? `, ${q} nicht beurteilt` : ''}` }
  if (q) return { state: 'unknown', text: `Kein Fehler gefunden, ${q} ${q === 1 ? 'Punkt' : 'Punkte'} nicht beurteilt` }
  return { state: 'ok', text: 'Alles Geprüfte in Ordnung' }
}

// ------------------------------------------------------------------ Regelschleifen, Kupfer und Firmware
export function loopFindings(l: LoopReport): BenchFinding[] {
  const out: BenchFinding[] = []
  for (const q of l.loops) {
    const name = `${q.ref}${q.channel > 1 ? ` Kanal ${q.channel}` : ''}`, base = { id: `loop:${q.ref}:${q.channel}`, area: 'Schaltung' as const, refs: [q.ref] }
    if (q.state === 'schwingt' || q.state === 'knapp') out.push({ ...base, state: q.state === 'schwingt' ? 'error' : 'warn', title: `${name}: Verstärker ${q.state === 'schwingt' ? 'schwingt' : 'neigt zum Schwingen'}`, text: q.note, ...(q.pm !== undefined ? { value: `${de(q.pm, 2)}° Phasenreserve`, limit: 'mindestens 45°', from: 'üblicher Richtwert' } : {}), why: 'Der Ausgang pendelt oder schwingt nach, statt dem Eingang zu folgen.', todo: 'Kapazität am Ausgang mit einem Widerstand entkoppeln oder die Rückkopplung mit einem kleinen Kondensator dämpfen.' })
  }
  const open = l.loops.filter(q => q.state === 'übersteuert' || q.state === 'kippt'), refs = [...new Set(open.map(q => q.ref))]
  if (open.length) out.push({ id: 'loopopen', area: 'Schaltung', state: 'unknown', refs, title: `Regelschleife von ${list(refs)} nicht beurteilt`, text: [...new Set(open.map(q => q.note))].slice(0, 2).join(' ') })
  return out
}

export interface CopperRow { net: string; state: RowState; amps?: number; /** Verbraucher ohne Stromangabe: Mindestwert */ atLeast?: string[]; w?: number; layer?: string; cap?: number; drop?: NetElectrics['drop']; rise?: { k: number; lo?: number; hi?: number; bound: boolean }; vias?: { amps: number; cap: number }; why: string }
/** erlaubter Spannungsabfall als Anteil, wie im Bereich „Kupfer“ */
export const MAX_DROP = 0.03
const CU: Record<NetElectrics['state'], RowState> = { fail: 'error', warn: 'warn', unknown: 'unknown', ok: 'ok' }
/** Ströme und Spannungen der Schaltungsrechnung, die sicher genug für das Kupfer sind */
export const copperInput = (s: Snapshot) => ({
  amps: Object.fromEntries(s.nets.filter(n => n.state === 'bestimmt' && (n.amps ?? 0) > 1e-4).map(n => [n.net, n.amps!])),
  volts: Object.fromEntries(s.nets.filter(n => n.state === 'bestimmt' && Math.abs(n.volts) > 0.1).map(n => [n.net, n.volts]))
})
export function copperRows(board: Board, s: Snapshot, only?: string[]): CopperRow[] {
  const q = copperInput(s), nets = only && new Set(only.map(n => board.nets.indexOf(n))), lack = new Map(s.nets.filter(n => n.atLeast ?? n.missing).map(n => [n.net, (n.atLeast ?? n.missing)!]))
  return netElectrics(board, { simulated: new Map(Object.entries(q.amps)), volts: new Map(Object.entries(q.volts)), maxDrop: MAX_DROP, impedance: false, nets }).nets.filter(n => !nets || nets.has(n.net)).map(n => {
    const net = board.nets[n.net], m = lack.get(net), st = CU[n.state], v = n.vias.load
    return { net, state: m && st === 'ok' ? 'unknown' : st, ...(n.current.amps !== undefined ? { amps: n.current.amps } : {}), ...(m ? { atLeast: m } : {}), ...(n.narrow ? { w: n.narrow.w, layer: n.narrow.layer, cap: n.narrow.cap } : {}), ...(n.drop ? { drop: n.drop } : {}), ...(n.rise ? { rise: n.rise } : {}), ...(v ? { vias: { amps: v.amps, cap: v.cap } } : {}), why: n.why }
  })
}
const layerText = (l?: string) => l === 'F.Cu' ? 'oben' : l === 'B.Cu' ? 'unten' : l ?? ''
export function copperFindings(rows: CopperRow[], board: Board, s: Snapshot): BenchFinding[] {
  const out: BenchFinding[] = [], power = new Set(s.rails.map(r => r.net))
  for (const r of [...rows].sort((a, b) => (b.amps ?? 0) / (b.cap ?? Infinity) - (a.amps ?? 0) / (a.cap ?? Infinity))) if ((r.state === 'error' || r.state === 'warn') && r.amps !== undefined) {
    const neck = /Einschnürung/.test(r.why), thin = r.cap !== undefined && r.amps > r.cap, hole = !thin && r.vias && r.vias.amps > r.vias.cap, drop = !thin && !hole && r.drop?.percent !== undefined && r.drop.percent > 100 * MAX_DROP
    out.push({
      id: `copper:${r.net}`, state: r.state, area: 'Kupfer', net: r.net, title: thin ? `${shortNet(r.net)}: Bahn zu schmal für ${ampText(r.amps)}` : hole ? `${shortNet(r.net)}: zu wenig Durchkontaktierungen für ${ampText(r.amps)}` : drop ? `${shortNet(r.net)}: ${de(r.drop!.percent!, 2)} % Spannungsabfall` : neck ? `${shortNet(r.net)}: Bahn am Pad zu schmal für ${ampText(r.amps)}` : `${shortNet(r.net)}: Kupfer knapp`, text: r.why,
      ...(thin ? { value: `${ampMin(r.amps, r.atLeast)} durch ${de(r.w!)} mm ${layerText(r.layer)}`, limit: `trägt ${ampText(r.cap!)}`, from: 'IPC-2221 bei 10 K Erwärmung' } : hole ? { value: ampMin(r.vias!.amps, r.atLeast), limit: `trägt ${ampText(r.vias!.cap)}`, from: 'Kupferhülse nach IPC-2221' } : drop ? { value: `${r.drop!.bound ? '≤ ' : ''}${de(r.drop!.v, 2)} V`, limit: `höchstens ${de(100 * MAX_DROP)} %`, from: 'Richtwert, keine Norm' } : {}),
      why: drop ? 'Am Verbraucher kommt weniger Spannung an, bei Stromspitzen noch weniger.' : 'Die Stelle wird wärmer als vorgesehen; bei Überlast löst sich das Kupfer oder brennt durch.', todo: hole ? 'Mehrere Durchkontaktierungen nebeneinander setzen.' : neck && !thin && !drop ? 'Die Bahn erst dicht am Pad schmaler werden lassen oder das Pad über eine Fläche anschließen.' : 'Bahn verbreitern oder eine Kupferfläche legen.'
    })
  }
  if (!board.tracks.length && !board.zones.length) return [{ id: 'nocopper', state: 'unknown', area: 'Kupfer', title: 'Leiterbahnen nicht beurteilt', text: 'Die Platine hat noch keine Leiterbahnen.', todo: 'Nach dem Verlegen erneut prüfen.' }]
  const open = rows.filter(r => r.state === 'unknown' && (r.amps !== undefined || power.has(r.net)))
  if (open.length) out.push({ id: 'copperopen', state: 'unknown', area: 'Kupfer', title: `Kupfer von ${open.length} ${open.length === 1 ? 'Netz' : 'Netzen'} nicht beurteilt`, text: `${list(open.map(r => shortNet(r.net)))}. ${open[0].atLeast ? `Strom von ${list(open[0].atLeast)} fehlt.` : open[0].why}`, todo: 'Flächen und Stromverteilung rechnet „Strom & Wärme“.' })
  const good = rows.filter(r => r.state === 'ok' && r.amps !== undefined)
  if (good.length) out.push({ id: 'copperok', state: 'ok', area: 'Kupfer', title: `Kupfer von ${good.length} ${good.length === 1 ? 'Netz' : 'Netzen'} trägt den Strom`, text: `${list(good.map(r => shortNet(r.net)))}: Bahnen, Durchkontaktierungen und Spannungsabfall sind in den Grenzen (Abschätzung mit dem vollen Netzstrom).` })
  return out
}

/** Zustand des Bereichs „Firmware“; ran fehlt = für diesen Stand der Platine nicht gerechnet */
export interface FirmwareReport { ran?: { failed: number; error: string; sketch: boolean; findings: Pick<Finding, 'severity' | 'title' | 'detail' | 'refs' | 'source'>[] }; /** Pins, deren GPIO-Nummer nur die Gehäusenummer ist */ wrongPins?: string[] }
const MCU = /ESP(32|8266|-?\d\d)|ATMEGA|ATTINY|STM32|STM8|RP20\d\d|RP23\d\d|SAMD|NRF5|PIC1[0-9]|PIC32|ARDUINO|TEENSY|XIAO|CH32|PICO/i
export const controllers = (b: Pick<Board, 'footprints'>) => b.footprints.filter(f => /^(U|IC|M|A|MOD)\w*\d/i.test(f.ref) && MCU.test(`${f.value} ${f.lib}`)).map(f => f.ref)
export function firmwareFindings(board: Pick<Board, 'footprints'>, fw?: FirmwareReport): BenchFinding[] {
  const mcu = controllers(board), out: BenchFinding[] = [], area = 'Firmware' as const
  if (!fw?.ran) return mcu.length ? [{ id: 'fwnone', state: 'unknown', area, refs: mcu, title: `Firmware an ${list(mcu)} nicht geprüft`, text: 'Pinzustände, PWM und der Strom an den Controller-Pins sind für diesen Stand nicht gerechnet.', todo: 'Im Bereich „Firmware“ eine Aufnahme machen.' }] : []
  const r = fw.ran
  if (r.error) out.push({ id: 'fwerror', state: 'error', area, refs: mcu, title: 'Sketch bricht ab', text: r.error, why: 'Ab dieser Stelle steht der Controller, die Ausgänge bleiben stehen.', todo: 'Die genannte Stelle im Sketch berichtigen.' })
  if (r.failed) out.push({ id: 'fwfailed', state: 'unknown', area, title: `Aufnahme mit ${r.failed} Schritten ohne Lösung`, text: 'Die Werte dieses Laufs sind nicht verlässlich.' })
  if (fw.wrongPins?.length) out.push({ id: 'fwpins', state: 'unknown', area, refs: mcu, title: `GPIO-Nummer von ${fw.wrongPins.length} ${fw.wrongPins.length === 1 ? 'Anschluss' : 'Anschlüssen'} nicht sicher`, text: `${list(fw.wrongPins)}: Eingetragen ist die Nummer am Gehäuse, der Sketch meint die GPIO-Nummer.`, todo: 'Im Bereich „Firmware“ die Pins zuordnen.' })
  r.findings.forEach((f, i) => { if (f.severity === 'error' || f.severity === 'warn') out.push({ id: `fw:${i}:${f.title}`, state: r.failed ? 'unknown' : f.severity, area, title: f.title, text: f.detail, ...(f.refs?.length ? { refs: f.refs } : {}), ...(f.source ? { from: f.source } : {}) }) })
  if (!out.length) out.push({ id: 'fwok', state: 'ok', area, title: r.sketch ? 'Sketch läuft, Ströme in der Aufnahme in Ordnung' : 'Aufnahme ohne Auffälligkeit', text: `Gilt für das aufgenommene Zeitfenster${r.sketch ? '' : ' mit fest eingestellten Pins, ohne Sketch'}.` })
  return out
}

// ------------------------------------------------------------------ Vorschläge mit nachgerechneter Wirkung
/** nächster Wert der Reihe E24, der mindestens so groß ist */
export function upE24(v: number): number {
  const d = Math.floor(Math.log10(v) + 1e-9)
  for (const k of [d, d + 1]) for (const m of E_VALUES.E24) { const x = eValue(m, k); if (x >= v * 0.999) return x }
  return v
}
/** Wert, wie er im Schaltplan steht („2.2k“) */
const ohmValue = (v: number) => v >= 1e6 ? `${+(v / 1e6).toPrecision(3)}M` : v >= 1e3 ? `${+(v / 1e3).toPrecision(3)}k` : `${+v.toPrecision(3)}`
const ohmText = (v: number) => `${de(v >= 1e6 ? v / 1e6 : v >= 1e3 ? v / 1e3 : v)} ${v >= 1e6 ? 'MΩ' : v >= 1e3 ? 'kΩ' : 'Ω'}`
/** übliche Nennbelastbarkeit nach Bauform (Dickschicht, 70 °C); Richtwerte, das Datenblatt gilt. Dieselben Zahlen wie resistorRating, sonst wäre der Vorschlag nach dem Einbau wieder ein Befund. */
const RATED: [number, string][] = [[0.1, '0603'], [0.125, '0805'], [0.25, '1206'], [0.5, '2010'], [1, '2512'], [2, 'bedrahtet 2 W'], [3, 'bedrahtet 3 W'], [5, 'Zement 5 W']]
const UMAX = [6.3, 10, 16, 25, 35, 50, 63, 100, 200, 250, 400, 450, 630, 1000]
type Try = { label: string; change: Change }

function triesFor(f: BenchFinding, s: Snapshot, nl: SimNetlist, q: BenchRequest): Try[] {
  const [kind, ref] = f.id.split(':'), out: Try[] = [], ohms = (r: string) => { const e = nl.elems.filter(x => x.t === 'R' && x.ref === r && !x.meta?.aux); return e.length === 1 && e[0].t === 'R' ? e[0].r : undefined }
  const setR = (r: string, v: number) => out.push({ label: `${r} auf ${ohmText(v)}`, change: { kind: 'value', ref: r, to: ohmValue(v) } })
  if (kind === 'heat') {
    const h = s.heat.find(x => x.ref === ref); if (!h) return out
    if (h.rated) {
      const part70 = h.derate ?? 1, big = RATED.find(([w]) => w * part70 > h.rated! && h.watts <= 0.6 * w * part70), r = ohms(ref)
      if (big) out.push({ label: `${ref} größer: ${big[1]} mit ${de(big[0])} W`, change: { kind: 'part', ref, what: 'rated', to: big[0], name: `${big[1]}, ${de(big[0])} W` } })
      if (r) setR(ref, upE24(r * Math.max(1.2, h.watts / (0.55 * h.rated)))) // bei fester Spannung sinkt die Leistung mit 1/R
    } else {
      const fp = q.board.footprints.find(x => x.ref === ref), p = fp && resolvePart(fp, classify(fp), q.lib ?? {}), reg = s.rails.find(r => r.ref === ref && r.from === 'Regler' && r.kind === 'ldo')
      if (reg?.vin !== undefined && reg.need !== undefined) {
        // nur wenn die Einspeisung direkt oder über eine Diode am Eingang liegt: Abfall davor bleibt erhalten
        const src = s.rails.filter(r => r.from === 'Einspeisung' && r.set > 0).sort((a, b) => Math.abs(a.volts - reg.vin!) - Math.abs(b.volts - reg.vin!))[0], loss = src ? src.set - reg.vin : 0
        const to = src && loss >= -0.01 && loss < 1.5 ? Math.ceil((reg.set + reg.need + 0.5 + Math.max(0, loss)) * 2) / 2 : undefined
        if (src && to !== undefined && to < src.set - 0.4) out.push({ label: `Einspeisung ${shortNet(src.net)} mit ${de(to)} V`, change: { kind: 'source', net: src.net, to } })
      }
      // kleinster und größter passender Kühlkörper; welcher reicht, zeigt die Rechnung
      const fit = p?.sinkFits ? HEATSINKS.filter(x => x.fits === p.sinkFits).sort((a, b) => b.rth - a.rth) : []
      for (const x of fit) out.push({ label: x.name, change: { kind: 'part', ref, what: 'sink', to: x.rth, name: x.name } })
    }
  } else if (kind === 'stress') {
    const x = s.stress.find(y => `stress:${y.ref}:${y.what}` === f.id); if (!x) return out
    if (/Kondensator/.test(x.what)) { const v = UMAX.find(m => m > x.limit && x.value <= 0.8 * m); if (v) out.push({ label: `${ref} mit ${de(v)} V Nennspannung`, change: { kind: 'part', ref, what: 'umax', to: v } }) }
    else if (/Diode/.test(x.what)) {
      // Vorwiderstand am selben Knoten: Strom auf 70 % der Grenze
      const d = nl.elems.find(e => e.t === 'D' && e.ref === ref), ends = d?.t === 'D' ? [d.a, d.k].filter(n => n) : []
      const near = nl.elems.filter(e => e.t === 'R' && !e.meta?.aux && (ends.includes(e.a) || ends.includes(e.b))).filter(e => nl.elems.filter(o => 'a' in o && [o.a, 'b' in o ? o.b : 'k' in o ? o.k : -1].some(n => n === (ends.includes((e as { a: number }).a) ? (e as { a: number }).a : (e as { b: number }).b))).length === 2)
      for (const e of near.slice(0, 1)) if (e.t === 'R') setR(e.ref, upE24(e.r * x.value / (0.7 * x.limit)))
    }
  } else if (kind === 'rail') {
    const r = s.rails.find(y => `rail:${y.ref ?? ''}:${y.net}` === f.id), src = s.rails.filter(y => y.from === 'Einspeisung' && y.set > 0)
    if (r?.from === 'Regler' && r.head !== undefined && r.need !== undefined && r.head < r.need + 0.2 && src.length === 1) out.push({ label: `Einspeisung ${shortNet(src[0].net)} mit ${de(Math.ceil((src[0].set + r.need + 0.5 - r.head) * 2) / 2)} V`, change: { kind: 'source', net: src[0].net, to: Math.ceil((src[0].set + r.need + 0.5 - r.head) * 2) / 2 } })
  }
  return out
}
/** Messgröße eines Befunds in einem anderen Zustand; size = Maß für „besser“, kleiner ist besser */
function measure(id: string, s: Snapshot): { text: string; size: number; state: RowState } | undefined {
  const [kind, ref] = id.split(':')
  if (kind === 'heat') { const h = s.heat.find(x => x.ref === ref); return !h ? { text: 'unter 1 mW', size: 0, state: 'ok' } : h.rated ? { text: `${Math.round(100 * h.watts / h.rated)} % Auslastung`, size: h.watts / h.rated, state: h.state } : h.t !== undefined ? { text: `${Math.round(h.t)} °C`, size: h.t - s.ambient, state: h.state } : undefined }
  if (kind === 'stress') { const x = s.stress.find(y => `stress:${y.ref}:${y.what}` === id); return x && { text: `${u(x.value, x.unit)} von ${u(x.limit, x.unit)}`, size: x.value / x.limit, state: x.state } }
  if (kind === 'rail') { const r = s.rails.find(y => `rail:${y.ref ?? ''}:${y.net}` === id); return r && { text: `${de(r.volts)} V${r.head !== undefined ? `, ${de(r.head)} V Reserve am Regler` : ''}`, size: Math.abs(r.volts - r.set) / Math.max(1e-6, Math.abs(r.set)) - (r.head ?? 0) * 1e-3, state: r.state } }
  return undefined
}

/** Zusätzliche Angaben zur Prüfstandsrechnung; board muss hier das Kupfer enthalten */
export interface JudgeRequest extends BenchRequest { /** Verbund: Kupfer prüft jede Platine für sich */ noCopper?: boolean; fw?: FirmwareReport; /** höchstens so lange Vorschläge rechnen (ms) */ budget?: number }
export interface Judgement { findings: BenchFinding[]; copper: CopperRow[]; /** Wirkung ausprobierter Bahnbreiten, je Änderung */ widths: Record<string, Effect[]>; /** Vorschläge, für die die Zeit nicht reichte */ skipped: number; ms: number }

/** Alle Befunde des Prüfstands: Schaltung, Versorgung, Wärme, Kupfer, Regelschleifen, Firmware und geprüfte Vorschläge */
export function judgeBench(q: JudgeRequest): Judgement {
  const t0 = Date.now(), end = t0 + (q.budget ?? 5000), bad = new Set(q.trials.filter(t => { try { return !!benchAt(q, [t]).err } catch { return true } }).map(t => t.id)), trials = q.trials.filter(t => !bad.has(t.id))
  const now = benchAt(q, trials), s = now.snap, base = (x: ReturnType<typeof benchAt>) => benchFindings(x.snap, { parts: x.sim.tr.parts, noMax: x.sim.noMax }, q.load), own = base(now)
  if (s.error) return { findings: own, copper: [], widths: {}, skipped: 0, ms: Date.now() - t0 }
  const board = widenTrials(q.board, trials), findings = [...own], widths: Record<string, Effect[]> = {}
  let copper: CopperRow[] = [], skipped = 0
  if (!q.noCopper) try { copper = copperRows(board, s); findings.push(...copperFindings(copper, board, s)) } catch (e) { findings.push({ id: 'copperfail', state: 'unknown', area: 'Kupfer', title: 'Kupfer nicht beurteilt', text: (e as Error).message }) }
  if (now.sim.tr.netlist.elems.some(e => e.t === 'OP')) try { findings.push(...loopFindings(loopGains(now.sim.tr.netlist))) } catch (e) { findings.push({ id: 'loopfail', state: 'unknown', area: 'Schaltung', title: 'Regelschleifen nicht beurteilt', text: (e as Error).message }) }
  findings.push(...firmwareFindings(q.board, q.fw))
  for (const t of trials) if (t.kind === 'width') {
    const a = copperRows(widenTrials(q.board, trials.filter(x => x !== t)), s, [t.net])[0], b = copper.find(r => r.net === t.net), l: Effect[] = []
    if (a?.cap !== undefined && b?.cap !== undefined) l.push({ what: 'Engstelle trägt', unit: 'A', a: a.cap, b: b.cap, net: t.net, rank: 3 })
    if (a?.drop && b?.drop) l.push({ what: `Spannungsabfall an ${shortNet(t.net)}`, unit: 'V', a: a.drop.v, b: b.drop.v, net: t.net, rank: 2 })
    widths[t.id] = l
  }
  // ---------- Vorschläge: jede Änderung einmal rechnen und nur zeigen, was hilft
  // Anderer Wert heißt anderer Strom: gehört dazu, sonst sähe „hilft“ nach „funktioniert noch“ aus
  const drawn = (x: Snapshot, ref: string) => Math.abs(x.parts.find(p => p.ref === ref)?.amps ?? 0)
  let drc: Violation[] | undefined
  const sev = new Map(own.map(f => [f.id, STATE_RANK[f.state]]))
  for (const f of sortFindings(findings)) {
    if (f.state !== 'error' && f.state !== 'warn') continue
    const fixes: Fix[] = []
    if (f.id.startsWith('copper:')) {
      const r = copper.find(x => x.net === f.net)!, k = r.amps !== undefined && r.cap !== undefined && r.w !== undefined, need = k ? /* mit einem Viertel Reserve, sonst bliebe der Befund „knapp“ */ Math.max(1.25 * r.amps! > r.cap! ? neededWidth(board, r.layer!, 1.25 * r.amps!) : 0, (r.drop?.percent ?? 0) > 100 * MAX_DROP ? Math.ceil(r.w! * r.drop!.percent! / (100 * MAX_DROP) * 22) / 20 : 0) : 0
      // über 10,2 mm endet der Bereich der Norm, dort hilft nur eine Fläche
      if (need > (r.w ?? 0) && need <= 10) {
        if (Date.now() > end) skipped++
        else {
          const wide = refilled(widenNet(board, r.net, need)), b = copperRows(wide, s, [r.net])[0], drop = (x: CopperRow) => x.drop?.percent !== undefined ? `, Abfall ${de(x.drop.percent, 2)} %` : '', text = (x: CopperRow) => `trägt ${ampText(x.cap ?? 0)}${drop(x)}`
          if (b && (STATE_RANK[b.state] > STATE_RANK[r.state] || (b.cap ?? 0) > 1.1 * r.cap!)) {
            let worse: string[] | undefined, note: string | undefined
            try { drc ??= runDrc(board).violations; const v = newViolations(drc, wide); if (v.n) worse = [v.text]; else note = 'Regelprüfung mit der breiteren Bahn: kein neuer Verstoß bei den Abständen.' } catch (e) { note = `Abstände nicht geprüft: ${(e as Error).message}` }
            fixes.push({ label: `Bahnen mindestens ${de(need)} mm breit`, change: { kind: 'width', net: r.net, to: need }, before: text(r), after: text(b), state: b.state, ...(worse ? { worse } : {}), ...(note ? { note } : {}) })
          }
        }
      }
    } else {
      const a = measure(f.id, s), tries = triesFor(f, s, now.sim.tr.netlist, q)
      let sink: Fix | undefined
      for (const t of a ? tries : []) {
        if (sink && 'what' in t.change && t.change.what === 'sink' && sink.state === 'ok') continue // der kleinere Kühlkörper reicht schon
        if (Date.now() > end) { skipped++; continue }
        const x = benchAt(q, [...trials, { ...t.change, id: 'probe', from: '' } as Trial]), m = !x.err && !x.snap.error ? measure(f.id, x.snap) : undefined
        if (!m || (STATE_RANK[m.state] <= STATE_RANK[f.state] && !(m.size < 0.9 * a!.size))) continue
        const worse = base(x).filter(y => (y.state === 'error' || y.state === 'warn') && y.id !== f.id && STATE_RANK[y.state] < (sev.get(y.id) ?? 9)).map(y => y.title)
        const fix: Fix = { ...t, before: a!.text, after: m.text, state: m.state, ...(worse.length ? { worse } : {}), ...(t.change.kind === 'value' ? { note: `Der Strom durch ${t.change.ref} ändert sich dabei von ${ampText(drawn(s, t.change.ref))} auf ${ampText(drawn(x.snap, t.change.ref))}. Prüfen, ob das für die Aufgabe des Bauteils reicht.` } : {}) }
        if ('what' in t.change && t.change.what === 'sink') sink = fix; else fixes.push(fix)
      }
      if (sink) fixes.push(sink)
    }
    if (fixes.length) f.fixes = fixes.sort((a, b) => Number(!!a.worse) - Number(!!b.worse) || STATE_RANK[b.state] - STATE_RANK[a.state]).slice(0, 3)
  }
  return { findings: sortFindings(findings), copper, widths, skipped, ms: Date.now() - t0 }
}
