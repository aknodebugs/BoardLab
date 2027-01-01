// Belastungsprobe: Die Platine wird rechnerisch an ihre Grenzen gebracht. Je Probe steht am Ende „hält", „hält nicht" oder „nicht geprüft",
// mit Messwert, Grenze, Bauteil, Rechenweg und Quelle. Gerechnet wird mit dem, was es schon gibt: Energiepfad (review/power.ts), Auslastung
// (review/derating.ts), Reglerdaten (sim/models.ts), Leitungsnetz (current/netGraph.ts) und Wärmerechnung (thermal/). Fehlt ein Grenzwert,
// bleibt die Probe „nicht geprüft" und nennt ihn. Netzteil und Kabel kennt die Platine nicht: Ohne Sicherung lässt sich ein Kurzschluss
// am Eingang deshalb nicht beurteilen, nur sagen, ab welchem Strom es eng wird.
import { BoardMemo } from '../memo'
import { cellText } from '../parts/battery'
import { isPin, withProps } from '../model'
import type { Board, Footprint, Vec2 } from '../model'
import { ipc2221Current } from '../checks'
import { analyzeCopper } from '../edit/copper'
import { VIA_PLATING, netCurrents, viaCurrent } from '../current/ampacity'
import { foil } from '../current/barrel'
import { maxThrough, netGraphs, type NetGraph } from '../current/netGraph'
import { neckSegments } from '../drc'
import { netLeaf } from '../netNames'
import { classify } from '../packages'
import { rulesOf } from '../rules'
import { SINK_HINT, sinkLikely } from '../parts/heatsink'
import { gelesen, NOT_READ } from '../parts/origin'
import { faradOf, ohmOf, resolvePart, type PartLibrary } from '../parts/resolve'
import { ambientOf, deratingChecks, fetChannel, fetNets, isFet, limitCtx, limitTitle, prefix, railLoad, ratedVolts, show, type LimitCheck, type LimitCtx } from '../review/derating'
import { CABLE, ENTRY_TEXT, firstStage, fuseRating, galvanicGroups, isPtc, powerChecks, powerEntries, contactRating, type PowerEntry } from '../review/power'
import { CHARGER_RE } from '../review/chipTables'
import { isSolidState, relayCoils } from '../review/coil'
import { diodeEnds, isLedPart } from '../review/diodes'
import { polarityFet } from '../review/feeds'
import { cellGuards } from '../review/guardRules'
import { isConnector } from '../review/mate'
import { netVoltages, regulatorNets, type NetVoltage, type RegulatorNets } from '../review/voltages'
import { batteryModel, opModel, regRow, relayModel } from '../sim/models'
import { rhoCu } from '../calc/copper'
import { autoPowers, effectivePowers, unproven } from '../thermal/autoPower'
import { calibSettings, lossOf, partPowers } from '../thermal/partPower'
import { defaultThermalSettings, simulateThermal } from '../thermal/solver'

export type ProbeState = 'hält' | 'hält nicht' | 'nicht geprüft'
export type ProbeGroup = 'Kurzschluss' | 'Eingang' | 'Alles gleichzeitig an' | 'Last blockiert' | 'Einschalten' | 'Analoger Weg'
export const PROBE_GROUPS: ProbeGroup[] = ['Kurzschluss', 'Eingang', 'Alles gleichzeitig an', 'Last blockiert', 'Einschalten', 'Analoger Weg']
export interface Probe {
  id: string; group: ProbeGroup; title: string; state: ProbeState
  value?: number; limit?: number; unit: string; dir: 'max' | 'min'
  refs: string[]; at?: Vec2
  /** Rechenweg */
  how: string
  source: string
  /** welche Angabe fehlt; nur bei „nicht geprüft" */
  missing?: string
  /** Fehlerfall (Kurzschluss, Verpolung, Stoß) – sonst normaler Betrieb */
  fault: boolean
  /** gerechnet unter der Grenze, mit der Unsicherheit der Rechnung aber darüber */
  tight?: boolean
  /** steht schon als Befund der Entwurfsprüfung da */
  known?: boolean
  /** Regel der Entwurfsprüfung dahinter, damit eine dortige Freigabe auch hier gilt */
  rule?: string
}
export interface StressResult { probes: Probe[]; held: number; failed: number; open: number; assumptions: string[]; ms: number }
export interface StressOptions { volts?: Map<number, NetVoltage>; lib?: PartLibrary; /** false: ohne Wärmerechnung */ thermal?: boolean; /** Umgebung in °C; ohne Angabe die des Auftrags, sonst 40 */ ambient?: number }

/** Bahnen dürfen im Fehlerfall heiß werden, das Laminat aber nicht weich: Tg von einfachem FR4 */
const TG = 130
/** Wirkungsgrad der Schaltregler, geschätzt */
const BUCK_ETA = 0.85
/** Verhalten der Regler bei kurzgeschlossenem Ausgang. Was hier nicht steht, bleibt „nicht geprüft". i = Strom in A, wenn nicht aus regRow */
const SHORT: { re: RegExp; name: string; how: string; i?: number; src: string }[] = [
  { re: /AP2112/i, name: 'AP2112', how: 'regelt den Strom auf etwa 50 mA zurück und schaltet bei Überhitzung ab', src: gelesen('Diodes AP2112 (DS39724)', '„Foldback Short Current Protection: 50mA", Thermal Shutdown') },
  { re: /TLV757/i, name: 'TLV757P', i: 0.755, how: 'regelt den Strom auf etwa 755 mA zurück und schaltet bei Überhitzung ab', src: gelesen('TI TLV757P', 'Tab. „Electrical Characteristics" ISC, Kap. 6.3.3 und 6.3.4') },
  { re: /MCP1700/i, name: 'MCP1700', i: 0.408, how: 'begrenzt den Strom auf etwa 408 mA und schaltet bei Überhitzung ab', src: gelesen('Microchip MCP1700 (DS20001826F)', '„Output Short" IOUT_SC, Kap. 4.2') },
  { re: /LM1117/i, name: 'LM1117', how: 'begrenzt den Strom und schaltet bei Überhitzung ab', src: gelesen('TI LM1117 (SNOS412Q)', 'ILIMIT 800 bis 1500 mA, „internal thermal shutdown"') },
  { re: /AMS1117/i, name: 'AMS1117', how: 'begrenzt den Strom und schaltet bei Überhitzung ab', src: gelesen('Advanced Monolithic Systems AMS1117', '„protected against short circuit and thermal overloads"') + '; Nachbauten können abweichen' },
  { re: /LM317(?![LM])/i, name: 'LM317', how: 'begrenzt den Strom und schaltet bei Überhitzung ab', src: gelesen('TI LM317 (SLVS044Z)', '„current limiting, thermal overload protection, and safe operating area protection"') },
  { re: /(LM|L|UA|MC)78(05|12|15)(?!\d)|LM340/i, name: '78xx', i: 2.4, how: 'begrenzt den Strom auf etwa 2,4 A und schaltet bei Überhitzung ab', src: gelesen('TI LM340/LM7805', '„Short-circuit current", Kap. 7.3.3') },
  { re: /LM2596/i, name: 'LM2596', how: 'begrenzt den Schalterstrom, senkt die Schaltfrequenz und schaltet bei Überhitzung ab', src: gelesen('TI LM2596 (SNVS124G)', 'ICL 3,6 bis 6,9 A, zweistufige Strombegrenzung') },
  { re: /TPS54331/i, name: 'TPS54331', how: 'begrenzt den Schalterstrom, teilt die Schaltfrequenz bis 1/8 und schaltet bei 165 °C ab', src: gelesen('TI TPS54331 (SLVS839H)', 'Kap. 7.3.9 und 7.3.11') },
  { re: /TPS54360/i, name: 'TPS54360', how: 'begrenzt den Schalterstrom, teilt die Schaltfrequenz bis 1/8 und schaltet bei 176 °C ab', src: gelesen('TI TPS54360 (SLVSBB4G)', '„Frequency Foldback", „Thermal shutdown"') },
  { re: /TPS5430(?!\d)/i, name: 'TPS5430', how: 'schaltet bei Überstrom ab und versucht es nach einer Pause erneut', src: gelesen('TI TPS5430', '„Overcurrent Protection": Hiccup') },
  { re: /AP6320[0135]/i, name: 'AP6320x', how: 'schaltet nach 2 ms Überstrom für 16 ms ab und versucht es erneut', src: gelesen('Diodes AP63200–AP63205 (DS41326)', '„Hiccup mode", „Thermal Shutdown"') },
  { re: /TLV62569/i, name: 'TLV62569', how: 'begrenzt den Schalterstrom und schaltet bei 150 °C ab', src: gelesen('TI TLV62569 (SLVSDG1C)', 'Kap. 7.3.4 und 7.3.6') }
]
/** Leistungsausgänge: Strom, bei dem der Baustein bei Kurzschluss abschaltet; ohne i: kein Überstromschutz laut Datenblatt */
const OUTS: { re: RegExp; pin: RegExp; name: string; i?: [number, number]; max?: number; how: string; src: string }[] = [
  { re: /DRV8871/i, pin: /^OUT[12]$/, name: 'DRV8871', i: [3.7, 6.4], how: 'schaltet nach 1,5 µs alle Transistoren ab und versucht es alle 3 ms erneut', src: gelesen('TI DRV8871 (SLVSCY9B)', 'IOCP, tOCP, tRETRY, Kap. 7.3.5.2') },
  { re: /DRV8833/i, pin: /^[AB]OUT[12]$/, name: 'DRV8833', i: [2, 3.3], how: 'schaltet die Brücke nach 4 µs ab und versucht es alle 1,35 ms erneut', src: gelesen('TI DRV8833 (SLVSAR1E)', 'IOCP, Kap. 7.3.5.1') },
  { re: /L298/i, pin: /^OUT[1-4]$/, name: 'L298', max: 3, how: 'hat nur einen Übertemperaturschutz, keinen Überstromschutz', src: gelesen('ST L298', '„Absolute Maximum Ratings": 3 A für 100 ms; Merkmale nennen nur „Overtemperature protection"') },
  { re: /ULN[02]?200[34]/i, pin: /^([1-7]C|O(UT)?_?[1-7])$/, name: 'ULN2003A', max: 0.5, how: 'hat keine Strombegrenzung', src: gelesen('TI ULN2003A (SLRS027T)', '500 mA je Ausgang') },
  { re: /ULN[02]?280[34]/i, pin: /^([1-8]C|O(UT)?_?[1-8])$/, name: 'ULN2803A', max: 0.5, how: 'hat keine Strombegrenzung', src: `ULN2803A, 500 mA je Ausgang als Richtwert: ${NOT_READ}` }
]

/** Schutzbausteine für Lithium-Zellen: trennen bei Kurzschluss selbst */
const CELL_GUARD = /DW01|DW03|FS8205|S-?82[1-6]\d|BQ297|AP91\d\d|XB[4-8]\d{3}|HY21\d\d|R540\d|BQ769/i

/** Übliche Toleranz eines Netzteils nach oben (Richtwert) */
const SUPPLY_TOL = 1.05
interface Reg { f: Footprint; g: RegulatorNets }
const cache = new BoardMemo<Map<string, StressResult>>()
/** Ergebnis je Platine gemerkt: release_check, Bericht und Oberfläche fragen nacheinander */
export function stressTest(board: Board, o: StressOptions = {}): StressResult {
  withProps(board); o = { ...o, ambient: o.ambient ?? ambientOf(board) }
  const key = `${o.thermal !== false}|${o.ambient}`, m = cache.get(board) ?? cache.set(board, new Map()), own = o.volts || o.lib
  if (!own && m.has(key)) return m.get(key)!
  const r = run(board, o); if (!own) m.set(key, r); return r
}

function run(raw: Board, o: StressOptions): StressResult {
  const t0 = performance.now(), c = limitCtx(raw, { volts: o.volts ?? netVoltages(raw), lib: o.lib, profile: { ambient: o.ambient! } }), board = c.board, amb = c.prof.ambient, probes: Probe[] = [], assume = new Set<string>()
  const add = (p: Omit<Probe, 'id' | 'dir' | 'refs' | 'at'> & { refs: string[]; f?: Footprint; dir?: 'max' | 'min' }) => { const { f, ...q } = p; probes.push({ dir: 'max', ...q, refs: [...new Set(p.refs)], at: f?.at, id: `P${probes.length + 1}` }) }
  /** eine Teilprobe mit Programmfehler steht als nicht geprüft da und hält die anderen nicht auf */
  const guard = (group: ProbeGroup, title: string, fn: () => void) => { try { fn() } catch (e) { add({ group, title, state: 'nicht geprüft', unit: '', refs: [], how: `Die Rechnung ist mit einem Programmfehler abgebrochen (${(e as Error)?.message ?? e}).`, source: 'Meldung des Programms', missing: 'Rechnung abgebrochen', fault: false }) } }
  const root = galvanicGroups(c), regs: Reg[] = c.parts.filter(c.isIC).flatMap(f => { const g = regulatorNets(board, f, c.gnd, c.roles(f)); return g?.out && !c.volts.get(g.out)?.sources.every(s => s.kind === 'teiler') ? [{ f, g }] : [] }), entries = powerEntries(c, root), inputs = entries.filter(e => e.role === 'ein')
  const label = (f: Footprint) => `${f.ref} (${f.value})`, entry = (e: PowerEntry) => `${e.f.ref} (${ENTRY_TEXT[e.kind]}, ${c.name(e.net)})`, group = (n: number) => { const r = root(n); return [...new Set(c.parts.flatMap(c.nets))].filter(m => root(m) === r) }

  // ---------- Was das Kupfer trägt ----------
  const outer = (l: string) => l === 'F.Cu' || l === 'B.Cu', graphs = new Map<string, Map<number, NetGraph>>(); let copper: ReturnType<typeof analyzeCopper> | undefined
  // Kurzer Hals am Pad: Dort führt das Pad die Wärme ab, er zählt wie überall im Programm nicht als Nadelöhr (drc.ts, neckSegments)
  const wide = new Map<number, number>(); for (const t of board.tracks) wide.set(t.net, Math.max(wide.get(t.net) ?? 0, t.w))
  const necks = neckSegments(board, rulesOf(board).trackWidth, t => wide.get(t.net) ?? 0)
  /** größter Strom, den die beste Verbindung des Netzes bei dieser Erwärmung trägt; undefined = nicht verlegt oder nicht zu bestimmen */
  const carries = (n: number, rise: number): number | undefined => {
    if (!board.tracks.some(t => t.net === n) && !board.zones.some(z => z.net === n)) return undefined
    const k = `${n}|${rise}`; let g = graphs.get(k)
    if (!g) { copper ??= analyzeCopper(board, 1e-3); graphs.set(k, g = netGraphs(board, copper, new Set([n]), rhoCu(60), VIA_PLATING, i => { const t = board.tracks[i], w = necks.has(i) ? Math.max(t.w, wide.get(t.net) ?? 0) : t.w; return ipc2221Current(w, foil(board, t.layer), rise, outer(t.layer)) }, i => viaCurrent(board.vias[i].drill, rise))) }
    const x = maxThrough(g.get(n)!, 60); return x === null ? undefined : x
  }
  /**
   * Was die Stege tragen, mit denen Pads an einer Kupferfläche hängen: mindestens zwei Stege je Pad angenommen, weil Nachbarn oft einen Teil verdecken.
   * Infinity = alle voll angebunden, undefined = Anbindung nicht bekannt (importierte Füllung ohne Vorgabe).
   */
  const stege = (n: number): number | undefined => {
    const l = (board.pours ?? []).filter(p => p.net === n); if (!l.length) return undefined
    return Math.min(...l.map(p => p.connect === 'relief' || (p.connectSmd ?? p.connect) === 'relief' ? 2 * ipc2221Current(p.spokeWidth, foil(board, p.layer), TG - amb, outer(p.layer)) : Infinity))
  }
  /** Weg über eine Kupferfläche (ab 60 A): Dort entscheiden die Stege an den Pads, ob der Strom wirklich durchkommt */
  const plane = (w: { n: number; a: number }, i: number) => { if (w.a < 60) return { ok: true, text: `Die schwächste Bahn (${c.name(w.n)}) trägt ${show(w.a, 'A')}` }; const s = stege(w.n); return { ok: s !== undefined && s >= i, text: `${c.name(w.n)} läuft über eine breite Kupferfläche; ${s === undefined ? 'wie die Pads daran hängen, ist nicht bekannt' : s === Infinity ? 'die Pads sind voll angebunden' : `zwei Stege je Pad tragen zusammen ${show(s, 'A')}`}` } }
  const STEGE = 'Belastbarkeit der Stege zwischen Kupferfläche und Pads'
  const hot = TG - amb, weakest = (nets: number[]) => { let w: { n: number; a: number } | undefined, blind = 0; for (const n of nets) { if (c.on(n).length < 2) continue; const a = carries(n, hot); if (a === undefined) blind++; else if (!w || a < w.a) w = { n, a } } return { w, blind } }
  const CU = `Bahnen nach IPC-2221 bis ${TG} °C (Glasübergang von einfachem FR4, Richtwert)`

  // ---------------------------------------------------------------- Kurzschluss
  const fuseOf = (e: PowerEntry) => firstStage(c, e.net).fuses[0]
  /** Kurzschluss, den nur die Quelle begrenzt */
  const sourceShort = (e: PowerEntry, title: string, nets: number[], extra: string, refs: string[], boost?: Footprint) => {
    const fu = fuseOf(e), r = fu && fuseRating(fu), { w, blind } = weakest(nets), S = { group: 'Kurzschluss' as const, title, unit: 'A', refs: [e.f.ref, ...(fu ? [fu.ref] : []), ...refs], f: e.f, fault: true }
    const way = w && plane(w, r?.amps ? 2 * r.amps : 0), cu = way?.text ?? 'Bahnen nicht verlegt oder nicht zu bestimmen'
    if (fu && r?.amps) {
      const trip = 2 * r.amps, how = `${extra}${label(fu)} trennt bei etwa dem doppelten Nennstrom (${show(trip, 'A')}). ${cu}.`, src = `${isPtc(fu) ? 'Auslösestrom rückstellender Sicherungen etwa 2 · Haltestrom' : 'Schmelzsicherung nach UL 248-14: 200 % des Nennstroms trennen'} – ${NOT_READ}; ${CU}`
      if (boost) add({ ...S, state: 'nicht geprüft', value: trip, limit: w?.a, how, source: src, missing: `Stoßstrom der Diode bzw. des Schalters an ${boost.ref}` })
      else if (!w || blind && w.a >= trip) add({ ...S, state: 'nicht geprüft', value: trip, how, source: src, missing: 'Belastbarkeit der Bahnen (nicht verlegt)' })
      else if (!way!.ok) add({ ...S, state: 'nicht geprüft', value: trip, how, source: src, missing: STEGE })
      else add({ ...S, state: w.a >= trip ? 'hält' : 'hält nicht', value: trip, limit: Math.min(w.a, 60), how, source: src })
      return
    }
    if (e.kind === 'batterie') {
      const b = batteryModel(`${cellText(c.board, e.f) ?? e.f.value} ${e.f.lib}`), i = b && b.v / b.ri, open = /18650|HOLDER|HALTER|AA|21700|KEYSTONE/i.test(`${cellText(c.board, e.f) ?? e.f.value} ${e.f.lib}`)
      if (i && w && open && !guardIc && i > w.a) add({ ...S, state: 'hält nicht', value: i, limit: w.a, how: `${extra}${b!.name}: ${show(b!.v, 'V')} / ${show(b!.ri, 'Ω')} Innenwiderstand. ${cu}. Auf der Platine trennt nichts.`, source: `${b!.par.Ri?.src ?? 'Innenwiderstand als Richtwert'}; ${CU}` })
      else add({ ...S, state: 'nicht geprüft', value: i, limit: w?.a, how: `${extra}${b ? `${b.name} kann etwa ${show(i!, 'A')} liefern. ` : ''}${cu}. ${guardIc ? guardText :  'Auf der Platine sitzt keine Sicherung.'}`, source: CU, missing: b ? 'Abschaltstrom der Schutzschaltung am Akku' : 'Kurzschlussstrom des Akkus' })
      return
    }
    add({ ...S, state: 'nicht geprüft', limit: w && w.a < 60 ? w.a : undefined, how: `${extra}Auf der Platine sitzt keine Sicherung; den Strom begrenzt nur ${e.kind === 'usb' ? 'die USB-Quelle' : 'das Netzteil'}. ${cu}.`, source: CU, missing: e.kind === 'usb' ? 'Abschaltstrom der USB-Quelle' : 'Kurzschlussstrom des Netzteils' })
  }
  /** Hauptweg hinter dem Eingang: Sicherung, Spule, Diode, Verpolschutz – ohne Abzweige über Widerstände (Snubber, Messleitungen) */
  const mainPath = (n0: number) => {
    const l = group(n0)
    for (let i = 0, from = l; i < 4 && !from.some(n => c.on(n).some(q => c.isIC(q.f))); i++) {
      // weiter nur, wenn genau eine Diode oder ein Verpolschutz folgt und vorher kein Baustein hängt – sonst ist es ein Abzweig
      const next = new Set(from.flatMap(n => c.on(n).flatMap(({ f }) => { const d = /^(D|CR)$/.test(prefix(f)) && !isLedPart(f) ? diodeEnds(c, f) : undefined, k = d && d.a === n ? d.k : polarityFet(c, f, n); return k && !c.gnd(k) && !l.includes(k) ? [root(k)] : [] })))
      if (next.size !== 1) break
      from = group([...next][0]); l.push(...from)
    }
    return l.filter(n => !c.gnd(n))
  }
  const guardIc = c.parts.find(f => CELL_GUARD.test(c.text(f))), wired = guardIc && cellGuards(c).find(g => g.f === guardIc)
  const guardText = !guardIc ? '' : wired?.state === 'richtig' ? `${label(guardIc)} schützt die Zelle; die Zuordnung der beiden Schalter ist geprüft.` : wired?.state === 'vertauscht' ? `${label(guardIc)} ist falsch verdrahtet (Schalter für Laden und Entladen vertauscht): Die Zelle ist gegen Kurzschluss nicht geschützt.` : `${label(guardIc)} soll die Zelle schützen; ob die Schalter richtig angeschlossen sind, ist nicht geprüft.`
  const feeds = (n: number) => inputs.filter(e => root(e.net) === root(n) || firstStage(c, e.net).nets.includes(n))
  guard('Kurzschluss', 'Kurzschluss an den Schienen', () => {
    const seen = new Set<number>()
    for (const e of inputs) { if (seen.has(root(e.net)) || c.gnd(e.net)) continue; seen.add(root(e.net)); sourceShort(e, `Kurzschluss an ${c.name(e.net)} (Eingang ${e.f.ref})`, mainPath(e.net), '', []) }
    for (const { f, g } of regs) {
      const n = g.out!, s = SHORT.find(x => x.re.test(c.text(f))), row = regRow(c.text(f)), vi = g.inp ? c.v(g.inp) : undefined, S = { group: 'Kurzschluss' as const, title: `Kurzschluss an ${c.name(n)} (Ausgang ${f.ref})`, unit: 'A', refs: [f.ref], f, fault: true }
      if (g.topo === 'boost' || row?.kind === 'boost' && !row.bb) {
        const e = g.inp ? feeds(g.inp)[0] : undefined, lead = `Beim Aufwärtswandler ${label(f)} führt der Weg über Drossel und Diode am Schalter vorbei; seine Strombegrenzung wirkt hier nicht. `
        if (e) sourceShort(e, S.title, [g.inp!, n], lead, [f.ref], f); else add({ ...S, state: 'nicht geprüft', how: lead, source: 'Aufbau des Aufwärtswandlers', missing: 'Kurzschlussstrom der Quelle davor' })
        continue
      }
      const i = s ? s.i ?? row?.isc ?? row?.ilim?.[1] : undefined, top = s ? s.i ?? row?.isc ?? row?.ilim?.[2] ?? (row?.ilim ? row.ilim[1] * 1.5 : undefined) : undefined
      if (!s || i === undefined || top === undefined) { add({ ...S, state: 'nicht geprüft', value: row?.isc ?? row?.ilim?.[1], how: `${label(f)} begrenzt den Strom vermutlich selbst; für diesen Typ ist das Verhalten bei Kurzschluss nicht hinterlegt.`, source: row?.src ?? 'Datenblatt nötig', missing: `Kurzschlussstrom und Übertemperaturschutz von ${f.value}` }); continue }
      // Eingangsnetz nur beim Linearregler: dort fließt derselbe Strom
      const lin = row?.kind === 'ldo' || g.topo === 'linear' || /LM340|78|TLV757|MCP1700|1117/i.test(s.name), { w, blind } = weakest([n, ...(lin && g.inp ? [g.inp] : [])]), p = lin && vi ? vi * i : undefined
      const way = w && plane(w, top), how = `${label(f)} ${s.how}${p ? `; dabei entstehen im Regler bis ${show(p, 'W')} (${show(vi!, 'V')} · ${show(i, 'A')})${p > 1 ? ', er taktet dann thermisch' : ''}` : ''}. ${way?.text ?? 'Bahnen nicht verlegt oder nicht zu bestimmen'}.`
      const Q = { ...S, value: i, limit: w ? Math.min(w.a, 60) : undefined, how, source: `${s.src}; ${CU}` }
      if (!w || blind && w.a >= top) add({ ...Q, state: 'nicht geprüft', missing: 'Belastbarkeit der Bahnen (nicht verlegt)' })
      else if (!way!.ok) add({ ...Q, state: 'nicht geprüft', missing: STEGE })
      else if (w.a >= top) add({ ...Q, state: 'hält' })
      else if (w.a < i) add({ ...Q, state: 'hält nicht' })
      else add({ ...Q, state: 'nicht geprüft', missing: `genauer Kurzschlussstrom von ${f.value} (bis ${show(top, 'A')} möglich)` })
    }
    // Leistungsausgänge und geschaltete Lasten
    for (const f of c.parts) {
      const d = c.isIC(f) ? OUTS.find(x => x.re.test(c.text(f))) : undefined
      if (d) {
        const outs = [...new Set(f.pads.filter(p => p.net && d.pin.test(c.roles(f).get(p.num) ?? '')).map(p => p.net))].filter(n => c.on(n).some(x => x.f !== f)); if (!outs.length) continue
        const S = { group: 'Kurzschluss' as const, title: `Kurzschluss an ${outs.map(c.name).slice(0, 4).join(', ')} (Ausgang ${f.ref})`, unit: 'A', refs: [f.ref], f, fault: true, source: d.src }
        if (d.i) add({ ...S, state: 'hält', value: d.i[1], how: `${label(f)} ${d.how}. Schwelle ${show(d.i[0], 'A')} bis ${show(d.i[1], 'A')}; im Mittel fließt fast nichts.` })
        else add({ ...S, state: 'hält nicht', limit: d.max, how: `${label(f)} ${d.how}. Über ${show(d.max!, 'A')} geht er kaputt, bevor eine Sicherung trennt.` })
      } else if (!c.isIC(f) && isFet(c, f) && fetChannel(c, f) !== 'P') {
        const x = fetNets(c, f); if (!x.sure || !x.d || !x.s || !c.gnd(x.s)) continue
        const j = c.on(x.d).find(q => isConnector(q.f) && c.far(q.f, x.d!).some(n => (c.v(n) ?? 0) > 0)); if (!j) continue
        add({ group: 'Kurzschluss', title: `Kurzschluss der Last an ${j.f.ref} (Schalter ${f.ref})`, state: 'nicht geprüft', unit: 'A', limit: c.data(f)?.idMax, refs: [f.ref, j.f.ref], f, fault: true, how: `Liegt die Last an ${j.f.ref} kurz, hängt ${label(f)} direkt an der Versorgung und begrenzt den Strom nicht.`, source: 'Datenblatt des MOSFETs, „Safe Operating Area"', missing: `sicherer Arbeitsbereich von ${f.value} und Kurzschlussstrom der Quelle` })
      }
    }
  })

  // ---------------------------------------------------------------- vorhandene Prüfungen als Proben
  const from = (l: LimitCheck[], rules: Record<string, [ProbeGroup, string, boolean]>) => {
    for (const x of l) {
      const r = rules[x.rule]; if (!r || x.rule === 'cable-tvs' && x.what !== 'Überspannungsschutz an der Leitung' && /Leitungen/.test(x.what)) continue
      const over = x.value !== undefined && x.limit !== undefined ? x.dir === 'max' ? x.value > x.limit * 1.0005 : x.value < x.limit * 0.9995 : true, bad = (x.state === 'error' || x.state === 'warn') && over, tight = x.state === 'warn' && !over
      add({ group: r[0], title: `${r[1]}: ${x.ref}`, state: x.state === 'unknown' ? 'nicht geprüft' : bad ? 'hält nicht' : 'hält', value: x.value, limit: x.limit, unit: x.unit, dir: x.dir, refs: x.refs, f: c.parts.find(f => f.ref === x.ref), how: [x.detail || limitTitle(x, [x.ref]), tight ? 'Die übliche Reserve fehlt.' : '', bad && x.todo ? `Abhilfe: ${x.todo}` : ''].filter(Boolean).join(' '), source: x.source, missing: x.state === 'unknown' ? x.inputs.filter(i => i.trust === 'fehlt').map(i => i.name).join(', ') || (x.missing ?? 'Angabe fehlt') : undefined, fault: r[2], known: true, rule: x.rule })
      for (const i of x.inputs) if (i.trust === 'geschaetzt') assume.add(`${i.name}: ${i.value}`)
    }
  }
  let power: LimitCheck[] = []
  guard('Eingang', 'Energiepfad', () => {
    power = powerChecks(board, { ctx: c })
    from(power, { 'reverse-polarity': ['Eingang', 'Plus und Minus vertauscht', true], 'tvs-clamp': ['Eingang', 'Überspannungsstoß auf der Leitung', true], 'cable-tvs': ['Eingang', 'Überspannungsstoß auf der Leitung', true], 'reg-headroom': ['Eingang', 'Niedrigste Eingangsspannung', false], 'mcu-undervoltage': ['Eingang', 'Niedrigste Versorgung des Controllers', false],
      'hotplug-voltage': ['Einschalten', 'Überschwingen beim Einstecken', false], 'usb-inrush': ['Einschalten', 'Einschaltstrom an USB', false], 'fuse-i2t': ['Einschalten', 'Schmelzenergie der Sicherung beim Einschalten', false], 'fuse-load': ['Alles gleichzeitig an', 'Dauerstrom der Sicherung', false], 'contact-current': ['Alles gleichzeitig an', 'Strom je Steckkontakt', false] })
  })

  // ---------- höchste Eingangsspannung: das schwächste Teil vor dem ersten Schalter oder Regler ----------
  guard('Eingang', 'Höchste Eingangsspannung', () => {
    const seen = new Set<number>()
    for (const e of inputs) {
      if (seen.has(root(e.net))) continue; seen.add(root(e.net))
      const v = c.v(e.net), st = firstStage(c, e.net), lim: { f: Footprint; u: number; why: string }[] = [], blind = new Set<string>()
      for (const n of st.nets) for (const { f, pad } of c.on(n)) {
        if (f === e.f || isConnector(f) || lim.some(x => x.f === f)) continue
        const p = prefix(f), d = c.data(f), put = (u: number | undefined, why: string) => { if (u) lim.push({ f, u, why }); else blind.add(f.ref) }
        if (/^(C|CE|CP|TC|EC)$/.test(p)) { if (c.far(f, n).some(c.gnd)) put(ratedVolts(f)?.v, 'Nennspannung') }
        else if (/^(F|FU)$/.test(p)) put(fuseRating(f).volts, 'Nennspannung')
        else if (c.isIC(f)) { const g = regulatorNets(board, f, c.gnd, c.roles(f)); if (g ? g.inp === n : /^(P?VIN|V?IN|VCC|VDD|VS|VM|V\+|VBB|VSUP|VBAT)\d?$/.test(c.roles(f).get(pad.num) ?? '')) put(g ? d?.vinMax : d?.vccMax ?? d?.vinMax, 'höchste Betriebsspannung') }
        else if (isFet(c, f) && fetNets(c, f).d === n) put(d?.vdsMax, 'Drain-Source-Spannung')
      }
      const w = lim.sort((a, b) => a.u - b.u)[0], miss = [...blind], S = { group: 'Eingang' as const, title: `Höchste Eingangsspannung an ${e.f.ref}`, unit: 'V', value: v, limit: w?.u, refs: [e.f.ref, ...(w ? [w.f.ref] : [])], f: e.f, fault: false, source: 'Nennspannungen aus Wert, Bauteilfeld oder Bauteildatenbank' }
      const how = w ? `Bis ${show(w.u, 'V')} hält alles Bekannte; zuerst versagt ${label(w.f)} (${w.why}).${v !== undefined ? ` Anliegend sind ${show(v, 'V')}.` : ''}` : 'Hinter dem Eingang liegt kein Bauteil mit bekannter Spannungsgrenze.'
      if (v !== undefined && w && v > w.u * 1.0005) add({ ...S, state: 'hält nicht', how })
      // Ohne Angabe zur Toleranz ist die Nennspannung nicht die höchste: Schon 5 % mehr aus dem Netzteil lägen über der Grenze
      else if (v !== undefined && w && !miss.length && e.kind !== 'usb' && v * SUPPLY_TOL > w.u && !c.volts.get(e.net)?.sources.some(s => s.kind === 'vorgabe')) add({ ...S, state: 'nicht geprüft', how: `${how} Reserve ${Math.round((1 - v / w.u) * 100)} %.`, missing: 'höchste Spannung des Netzteils (bei Netzspannung eintragen)' })
      else if (v === undefined || !w || miss.length) add({ ...S, state: 'nicht geprüft', how, missing: v === undefined ? `Spannung an ${c.name(e.net)}` : `Spannungsfestigkeit von ${miss.slice(0, 6).join(', ') || 'allen Teilen am Eingang'}${miss.length > 6 ? ` und ${miss.length - 6} weiteren` : ''}` })
      else add({ ...S, state: 'hält', how })
    }
  })

  // ---------------------------------------------------------------- alles gleichzeitig an
  interface Need { a: number; sure: boolean; how: string }
  const demand = (n: number, seen = new Set<number>()): Need | undefined => {
    const r = root(n); if (seen.has(r)) return undefined; seen.add(r)
    const nets = group(n), fixed = nets.map(m => c.amps(m)).filter((x): x is number => x !== undefined)
    if (fixed.length) return { a: Math.max(...fixed), sure: true, how: `${show(Math.max(...fixed), 'A')} eingetragen` }
    let a = 0, any = false, sure = false; const how: string[] = [], self = regs.find(x => nets.includes(x.g.out!))?.f ?? ({} as Footprint)
    for (const m of nets) { const l = railLoad(c, m, self); if (l) { a += l.a; any = true; how.push(l.how) } }
    for (const x of regs) if (x.g.inp && nets.includes(x.g.inp) && !nets.includes(x.g.out!)) { const q = demand(x.g.out!, seen), i = q && intake(x, q.a); if (i) { a += i; any = true; how.push(`${x.f.ref} nimmt ${show(i, 'A')} auf`); if (i !== q.a) assume.add(`Schaltregler mit ${BUCK_ETA * 100} % Wirkungsgrad (geschätzt)`) } }
    return any ? { a, sure, how: how.join('; ') } : undefined
  }
  const intake = (x: Reg, i: number) => { const vi = x.g.inp ? c.v(x.g.inp) : undefined, vo = c.v(x.g.out!); return x.g.topo === 'linear' || !x.g.topo && !x.g.sw ? i : vi && vo ? i * vo / (vi * BUCK_ETA) : undefined }
  const need = new Map<number, Need>()
  guard('Alles gleichzeitig an', 'Strom je Schiene', () => {
    for (const x of regs) {
      const n = x.g.out!, q = demand(n), max = c.data(x.f)?.ioutMax, S = { group: 'Alles gleichzeitig an' as const, title: `Strom an ${c.name(n)} aus ${x.f.ref}`, unit: 'A', value: q?.a, limit: max, refs: [x.f.ref], f: x.f, fault: false, source: `${max ? `Höchststrom von ${c.data(x.f)?.mpn ?? x.f.value} (Bauteildatenbank)` : 'Datenblatt nötig'}; Stromaufnahme der Bausteine als Richtwert` }
      if (q) need.set(n, q)
      if (q && max && q.a > max * 1.0005) add({ ...S, state: 'hält nicht', how: `${q.how}. ${label(x.f)} liefert höchstens ${show(max, 'A')}.` })
      else if (!max || !q?.sure) add({ ...S, state: 'nicht geprüft', how: q ? `Mindestens ${show(q.a, 'A')}: ${q.how}.` : 'Kein Verbraucher mit bekanntem Strom an dieser Schiene.', missing: !max ? `Höchststrom von ${x.f.value}` : `Strom an ${c.name(n)} (Summe aller Verbraucher)` })
      else add({ ...S, state: 'hält', how: `${q.how}, möglich sind ${show(max, 'A')}.` })
    }
    const seen = new Set<number>()
    for (const e of inputs) {
      if (seen.has(root(e.net))) continue; seen.add(root(e.net))
      const q = demand(e.net); if (q) need.set(e.net, q); if (!q) continue
      if (e.kind === 'usb') add({ group: 'Alles gleichzeitig an', title: `Strom aus ${e.f.ref}`, state: q.a <= 0.5 && q.sure ? 'hält' : q.a > contactRating(c, e.f, 'usb').a ? 'hält nicht' : 'nicht geprüft', unit: 'A', value: q.a, limit: q.a <= 0.5 ? 0.5 : contactRating(c, e.f, 'usb').a, refs: [e.f.ref], f: e.f, fault: false, how: `${q.how}. Jeder USB-Anschluss liefert 0,5 A, mehr nur mit passender Quelle.`, source: `USB 2.0: 500 mA; ${contactRating(c, e.f, 'usb').from}`, missing: q.a > 0.5 ? 'ob die USB-Quelle mehr als 0,5 A liefert' : !q.sure ? `Strom an ${c.name(e.net)}` : undefined })
      if (e.kind === 'usb') continue
      const r = contactRating(c, e.f, e.kind), a = q.a / (r.total ? 1 : Math.max(1, e.pins)); if (c.amps(e.net) !== undefined || e.kind === 'batterie') continue
      add({ group: 'Alles gleichzeitig an', title: `Strom aus ${e.f.ref}`, state: a > r.a ? 'hält nicht' : 'nicht geprüft', unit: 'A', value: a, limit: r.a, refs: [e.f.ref], f: e.f, fault: false, how: `Mindestens ${show(q.a, 'A')} über ${e.pins} Kontakt${e.pins === 1 ? '' : 'e'}: ${q.how}.`, source: r.from, missing: a > r.a ? undefined : `Strom an ${c.name(e.net)} (Summe aller Verbraucher)` })
    }
    // Bahnen: Netze mit bekanntem Strom, 20 K Erwärmung
    const known = [...new Set(c.parts.flatMap(c.nets))].filter(n => !c.gnd(n) && (c.v(n) ?? 0) > 0 && c.on(n).length > 1).map(n => ({ n, a: c.amps(n) ?? need.get(n)?.a, sure: c.amps(n) !== undefined || !!need.get(n)?.sure })).filter((x): x is { n: number; a: number; sure: boolean } => x.a !== undefined && x.a > 0)
    const rows = known.map(x => ({ ...x, cap: carries(x.n, 20) })), S = { group: 'Alles gleichzeitig an' as const, unit: 'A', fault: false, source: 'IPC-2221, 20 K Erwärmung der Bahn; Kupferflächen gelten als ausreichend' }
    for (const x of rows) if (x.cap !== undefined && x.cap < x.a) add({ ...S, title: `Bahnen von ${c.name(x.n)}`, state: 'hält nicht', value: x.a, limit: x.cap, refs: [...new Set(c.on(x.n).map(q => q.f.ref))].slice(0, 4), f: c.on(x.n)[0].f, how: `${show(x.a, 'A')} fließen, die beste Verbindung trägt ${show(x.cap, 'A')}.` })
    // Der Strom muss auch zurück: Ohne Massefläche trägt ihn eine Bahn
    for (const e of inputs) {
      const q = need.get(e.net) ?? (c.amps(e.net) !== undefined ? { a: c.amps(e.net)!, sure: true, how: '' } : undefined), g = c.nets(e.f).find(c.gnd); if (!q || !g || e.kind === 'usb' || board.zones.some(z => z.net === g) || (board.pours ?? []).some(p => p.net === g)) continue
      const cap = carries(g, 20); if (cap === undefined || cap >= q.a && !q.sure) continue
      const R = { ...S, title: `Rückleitung über ${c.name(g)} zu ${e.f.ref}`, value: q.a, limit: Math.min(cap, 60), refs: [e.f.ref], f: e.f }
      if (cap < q.a) add({ ...R, state: 'hält nicht', how: `${show(q.a, 'A')} fließen über ${c.name(g)} zurück, die beste Verbindung trägt ${show(cap, 'A')}. Eine Massefläche hat dieses Problem nicht.` })
      else add({ ...R, state: 'hält', how: `${show(q.a, 'A')} fließen zurück, möglich sind ${show(cap, 'A')}.` })
    }
    const good = rows.filter(x => x.sure && x.cap !== undefined && x.cap >= x.a).sort((a, b) => b.a / b.cap! - a.a / a.cap!)
    if (good.length) add({ ...S, title: `Bahnen der Versorgung (${good.length} ${good.length === 1 ? 'Netz' : 'Netze'})`, state: 'hält', value: good[0].a, limit: good[0].cap, refs: [], how: `Am engsten: ${c.name(good[0].n)} mit ${show(good[0].a, 'A')}, möglich sind ${good[0].cap! >= 60 ? 'über 60 A' : show(good[0].cap!, 'A')}.` })
  })

  // ---------- Temperatur ----------
  if (o.thermal !== false) guard('Alles gleichzeitig an', 'Temperatur der Bauteile', () => {
    const pkgs = new Map(board.footprints.map(f => [f.ref, classify(f)])), cur = new Map<number, { current: number; from?: 'net' | 'class'; least?: true }>(netCurrents(board))
    // Die Summe der bekannten Verbraucher ist nur ein Mindeststrom, solange einer fehlt (offene Klemme): Daraus folgt nie eine Entwarnung
    for (const [n, q] of need) if (!cur.has(n)) cur.set(n, { current: q.a, from: 'net', ...(q.sure ? {} : { least: true as const }) })
    const auto = autoPowers({ board, pkgs, lib: o.lib, volts: c.volts, currents: cur, ambient: amb, loss: lossOf(board) }), eff = effectivePowers(auto, {}), res = new Map(board.footprints.filter(f => f.ref).map(f => [f.ref, resolvePart(f, pkgs.get(f.ref)!, o.lib)])), pp = partPowers(eff, {}, auto, res)
    // Jedes Teil ohne bekannte Verlustleistung zählt: Solange eines fehlt, gibt es keine Entwarnung für die ganze Platine. Ausgenommen sind kleine Bauformen
    // (höchstens 0,5 W, autoPower.ts) von Widerständen, Spulen und Anzeigen
    const tiny = (a: (typeof auto)[number], f: Footprint) => a.vague === 'klein' && !c.isIC(f) && !isFet(c, f) && !/^(Q|T)$/.test(prefix(f)), guess = new Set(auto.filter(a => a.how === 'grob' || a.how === 'typisch' || unproven(a)).map(a => a.ref))
    const S = { group: 'Alles gleichzeitig an' as const, unit: '°C', fault: false }, big = auto.filter(a => unproven(a) && c.parts.some(f => f.ref === a.ref && !tiny(a, f))), names = (l: string[], n: number) => l.slice(0, n).join(', ') + (l.length > n ? ` und ${l.length - n} weitere` : ''), lack = big.map(a => a.ref)
    const blind = (rest = '') => add({ ...S, title: `Temperatur der Platine insgesamt: ${big.length} ${big.length === 1 ? 'Bauteil' : 'Bauteile'} ohne bekannte Verlustleistung`, state: 'nicht geprüft', refs: lack, how: `${big.slice(0, 3).map(a => `${a.ref}: ${a.note.replace(/\.$/, '')}`).join('; ')}${big.length > 3 ? ` und ${big.length - 3} weitere` : ''}. ${rest}`.trim(), source: 'Wärmerechnung der Platine', missing: `Verlustleistung von ${names(lack, 12)}` })
    if (!pp.length) { if (big.length) blind(); return }
    if (!(board.bbox.maxX > board.bbox.minX) || !board.outline.length) { add({ ...S, title: 'Temperatur der Bauteile', state: 'nicht geprüft', refs: lack, how: `Zusammen ${show(pp.reduce((s, p) => s + p.power, 0), 'W')}.`, source: 'Wärmerechnung der Platine', missing: `Umriss der Platine${lack.length ? `, Verlustleistung von ${names(lack, 12)}` : ''}` }); return }
    const t = simulateThermal(board, pp, { ...calibSettings({ ...defaultThermalSettings, ambient: amb, maxCells: 12000 }, []) }), src = `Wärmerechnung der Platine bei ${amb} °C Umgebung, ruhende Luft, ohne Gehäuse; Grenze aus Bauteildatenbank oder Bauform`
    const l = t.parts.map(p => ({ p, lo: p.steadyJunction, hi: p.basis?.hi ?? p.steadyJunction, f: c.parts.find(f => f.ref === p.ref) })).filter(x => x.f).sort((a, b) => (b.lo - b.p.tMax) - (a.lo - a.p.tMax))
    /** Wärmewiderstand nur aus der Bauform geschätzt: Dann zählt ein Überschreiten erst, wenn auch der günstigste Fall darüber liegt */
    const rough = (x: (typeof l)[0]) => !!res.get(x.p.ref)?.rth.inputs?.some(i => i.trust === 'geschaetzt')
    const say = (x: (typeof l)[0]) => `${label(x.f!)}: ${show(x.p.power, 'W')} ergeben ${Math.round(x.lo)} °C innen (mit Unsicherheit bis ${Math.round(x.hi)} °C), erlaubt ${Math.round(x.p.tMax)} °C${rough(x) ? '; Wärmewiderstand des Gehäuses geschätzt' : ''}`
    // Sicher ist ein Überschreiten nur mit gerechneter Leistung und einer Sperrschichtgrenze aus den Bauteildaten; Grenzen nach Bauform (LED, Modul) meinen die Umgebung
    const slows = (x: (typeof l)[0]) => CHARGER_RE.test(c.text(x.f!)), firm = (x: (typeof l)[0]) => !slows(x) && auto.find(a => a.ref === x.p.ref)?.how === 'berechnet' && !!res.get(x.p.ref)?.data?.tjMax
    // Leistungsteile in einer Reihe am Rand sitzen fast immer an einem Kühlkörper, den die Platinendatei nicht kennt
    const cooled = (x: (typeof l)[0]) => sinkLikely(board, x.f!)
    const bad = l.filter(x => x.lo > x.p.tMax && !cooled(x) && firm(x) && !(rough(x) && (x.p.basis?.lo ?? x.lo) <= x.p.tMax)), maybe = l.filter(x => !bad.includes(x) && x.hi > x.p.tMax), ok = l.filter(x => x.hi <= x.p.tMax && !guess.has(x.p.ref)), only = l.filter(x => x.hi <= x.p.tMax && guess.has(x.p.ref))
    // Eine Schätzung bestätigt keine Temperatur: Diese Teile stehen als nicht geprüft da, auch wenn sie mit ihrer Obergrenze unter dem Grenzwert blieben
    if (only.length) add({ ...S, title: only.length === 1 ? `Temperatur von ${only[0].p.ref}: Leistung nur geschätzt` : `Temperatur von ${only.length} Bauteilen: Leistung nur geschätzt`, state: 'nicht geprüft', refs: only.map(x => x.p.ref), how: `Am heißesten: ${say(only[0])}.`, source: src, missing: `gerechnete oder eingetragene Verlustleistung von ${names(only.map(x => x.p.ref), 12)}` })
    for (const x of bad.slice(0, 6)) add({ ...S, title: `Temperatur von ${x.p.ref}`, state: 'hält nicht', value: x.lo, limit: x.p.tMax, refs: [x.p.ref], f: x.f, how: `${say(x)}.`, source: src })
    for (const x of maybe.slice(0, 6)) add({ ...S, title: `Temperatur von ${x.p.ref}`, ...(firm(x) ? { tight: true } : {}), state: 'nicht geprüft', value: x.lo, limit: x.p.tMax, refs: [x.p.ref], f: x.f, how: `${say(x)}.${cooled(x) ? ' Gerechnet ist ohne Kühlkörper.' : ''}`, source: src, missing: cooled(x) ? SINK_HINT : slows(x) ? `ob ${x.f!.value} den Ladestrom bei Hitze selbst zurücknimmt` : `genaue Verlustleistung${rough(x) ? ', Wärmewiderstand' : ''} und Grenztemperatur von ${x.p.ref}` })
    const rest = (l: typeof bad, state: 'hält nicht' | 'nicht geprüft') => { const more = l.slice(6); if (more.length) add({ ...S, title: `Temperatur von ${more.length} weiteren ${more.length === 1 ? 'Bauteil' : 'Bauteilen'}`, state, refs: more.map(x => x.p.ref), how: `${names(more.map(x => x.p.ref), 40)}. Am heißesten: ${say(more[0])}.`, source: src, ...(state === 'nicht geprüft' ? { missing: 'genaue Verlustleistung und Grenztemperatur' } : {}) }) }
    rest(bad, 'hält nicht'); rest(maybe, 'nicht geprüft')
    if (big.length) blind(ok.length ? `Gerechnet ${ok.length === 1 ? 'ist ein anderes Teil' : `sind ${ok.length} andere Teile`}, ${ok.length === 1 ? 'es bliebe' : 'sie blieben'} für sich unter der Grenze, am heißesten ${say(ok[0])}. Die Wärme der fehlenden Bauteile kommt dazu.` : '')
    else if (ok.length) add({ ...S, title: ok.length === 1 ? `Temperatur von ${ok[0].p.ref}` : `Temperatur der übrigen ${ok.length} Wärmequellen`, state: 'hält', value: ok[0].lo, limit: ok[0].p.tMax, refs: [ok[0].p.ref], f: ok[0].f, how: `Am heißesten: ${say(ok[0])}.`, source: src })
    assume.add(`Umgebung ${amb} °C, ohne Gehäuse und Lüfter`)
  })

  // ---------------------------------------------------------------- Last blockiert
  guard('Last blockiert', 'Motoren und Relais', () => {
    for (const f of c.parts) {
      const t = c.text(f), S = { group: 'Last blockiert' as const, unit: 'A', refs: [f.ref], f, fault: false }
      if (/DRV8871/i.test(t) || /DRV8833/i.test(t)) {
        const one = /DRV8871/i.test(t), role = (re: RegExp) => f.pads.find(p => p.net && re.test(c.roles(f).get(p.num) ?? ''))
        const bridges = one ? [{ set: role(/^ILIM$/), out: /^OUT[12]$/, max: 3.6, k: (r: number) => 64e3 / r, src: gelesen('TI DRV8871 (SLVSCY9B)', 'Gl. (1): ITRIP = 64 kV / RILIM') }] : ['A', 'B'].map(x => ({ set: role(new RegExp(`^${x}I?SEN(SE)?$`)), out: new RegExp(`^${x}OUT[12]$`), max: 2, k: (r: number) => 0.2 / r, src: gelesen('TI DRV8833 (SLVSAR1E)', 'Kap. 7.3: ICHOP = 200 mV / RSENSE') }))
        for (const b of bridges) {
          const outs = [...new Set(f.pads.filter(p => p.net && b.out.test(c.roles(f).get(p.num) ?? '')).map(p => p.net))].filter(n => c.on(n).some(q => q.f !== f)); if (!outs.length) continue
          const rs = b.set ? c.on(b.set.net).filter(q => prefix(q.f) === 'R' && c.far(q.f, b.set!.net).some(c.gnd)).map(q => ohmOf(q.f)) : [], direct = !!b.set && c.gnd(b.set.net), title = `Motor an ${outs.map(c.name).join(' und ')} blockiert`
          if (direct || !rs.length || rs.some(r => !r)) { add({ ...S, title, state: 'nicht geprüft', how: direct ? `Die Strombegrenzung von ${label(f)} ist nicht beschaltet (${c.roles(f).get(b.set!.num)} an Masse).` : 'Widerstand der Strombegrenzung nicht lesbar.', source: b.src, missing: direct ? 'Anlaufstrom des Motors' : 'Wert des Widerstands für die Strombegrenzung' }); continue }
          const i = b.k(1 / rs.reduce((s, r) => s! + 1 / r!, 0)!), j = c.on(outs[0]).map(q => q.f).find(q => isConnector(q)), cr = j && contactRating(c, j, c.pk(j).kind === 'terminal' ? 'klemme' : undefined), caps = outs.map(n => carries(n, 20)), cu = caps.some(x => x === undefined) ? undefined : Math.min(...caps as number[])
          // Greift die Begrenzung erst über dem, was der Baustein selbst verträgt, schützt sie ihn nicht
          const lim = Math.min(cu ?? Infinity, cr?.a ?? Infinity, b.max), who = lim === cr?.a ? `Kontakt von ${j!.ref}` : lim === b.max ? `${f.ref} selbst` : 'Bahn oder Via', how = `${label(f)} begrenzt den Motorstrom auf ${show(i, 'A')}. ${Number.isFinite(lim) ? `Schwächste Stelle: ${who} mit ${lim >= 60 ? 'über 60 A' : show(lim, 'A')}.` : ''}`
          add({ ...S, title, refs: [f.ref, ...(j ? [j.ref] : [])], state: lim < i ? 'hält nicht' : cu === undefined ? 'nicht geprüft' : 'hält', value: i, limit: Number.isFinite(lim) ? Math.min(lim, 60) : undefined, how, source: `${b.src}; Spitzenstrom der Brücke ${show(b.max, 'A')}: ${NOT_READ}; IPC-2221 mit 20 K${cr ? `; ${cr.from}` : ''}`, missing: lim >= i && cu === undefined ? 'Belastbarkeit der Bahnen (nicht verlegt)' : undefined })
        }
      } else if (/^(K|RL|RLY|REL)$/.test(prefix(f))) {
        const m = relayModel(`${f.value} ${f.lib.split(':').pop()}`), spule = relayCoils(c).find(x => x.f === f)
        /** Strom, den der Schalter an diesem Pin verträgt; undefined = schaltet hier nicht, 0 = Grenze nicht bekannt */
        const takes = (q: { f: Footprint; pad: { num: string } }, n: number): number | undefined => {
          const r = c.roles(q.f).get(q.pad.num) ?? ''; if (q.f === f) return undefined
          if (isFet(c, q.f)) return fetNets(c, q.f).d === n ? c.data(q.f)?.idMax ?? 0 : undefined
          if (/^(Q|T)$/.test(prefix(q.f)) || c.data(q.f)?.cls === 'bjt') return /^(C|COLLECTOR)$/.test(r) ? c.data(q.f)?.icMax ?? 0 : undefined
          const o = c.isIC(q.f) ? OUTS.find(x => x.re.test(c.text(q.f))) : undefined; return o && o.pin.test(r) ? o.max ?? o.i?.[0] ?? 0 : undefined
        }
        const by = f.pads.filter(p => isPin(p) && p.net && !c.gnd(p.net)).flatMap(p => c.on(p.net).flatMap(q => { const a = takes(q, p.net); return a === undefined ? [] : [{ sw: q.f, a }] }))[0], sw = by?.sw
        // Halbleiterrelais haben keine Spule; bei einer Spule ohne erkennbaren Schalter bleibt die Probe offen statt zu verschwinden
        if (!sw) { if (spule && !isSolidState(f)) add({ ...S, title: `Spule von ${f.ref} dauernd an`, state: 'nicht geprüft', how: 'Was die Spule schaltet, ist nicht zu erkennen.', source: 'Verbindungen der Platine', missing: `Schalter der Spule von ${f.ref}` }); continue }
        // Spannung an der Spule, nicht an den Kontakten; ist die Schiene nicht eindeutig, bleibt sie offen
        const rail = spule?.rail, id = by.a || undefined, u = rail ? c.v(rail) ?? 0 : 0, i = m && u ? u / m.r : undefined, src = m?.par.R.src ?? 'Datenblatt des Relais nötig'
        add({ ...S, title: `Spule von ${f.ref} dauernd an`, refs: [f.ref, sw.ref], state: i === undefined || !id ? 'nicht geprüft' : i <= id ? 'hält' : 'hält nicht', value: i, limit: id, how: i !== undefined ? `${show(u, 'V')} an ${show(m!.r, 'Ω')} Spulenwiderstand; ${label(sw)} schaltet ${id ? show(id, 'A') : 'unbekannt viel'}.` : m ? 'Versorgung der Spule nicht erkennbar.' : 'Spulenwiderstand nicht bekannt.', source: src, missing: i === undefined ? m ? `Spannung an der Spule von ${f.ref}` : `Spulenwiderstand von ${f.value}` : !id ? `Drainstrom von ${sw.value}` : undefined })
      } else if (!c.isIC(f) && isFet(c, f) && fetChannel(c, f) !== 'P') {
        const x = fetNets(c, f); if (!x.sure || !x.d || !x.s || !c.gnd(x.s) || !/MOT|FAN|L(Ü|UE)FTER|PUMP|VENTIL|VALVE|SOLENOID/i.test(`${netLeaf(board.nets[x.d])} ${c.on(x.d).filter(q => isConnector(q.f)).map(q => q.f.value).join(' ')}`)) continue
        add({ ...S, title: `Last an ${c.name(x.d)} blockiert`, state: 'nicht geprüft', limit: c.data(f)?.idMax, how: `${label(f)} schaltet die Last ohne Strombegrenzung; ein blockierter Motor zieht ein Mehrfaches seines Nennstroms.`, source: 'Datenblatt des Motors', missing: 'Anlaufstrom des Motors' })
      }
    }
  })

  // ---------------------------------------------------------------- analoge Wege
  guard('Analoger Weg', 'Grenzfrequenz', () => {
    const ANALOG = /(^|_)(ADC|AIN|SENSE|NTC|MESS|VBAT_?SENSE|AUDIO|MIC|ANALOG)\d*(_|$)/i, PINS = /^(ADC\d?_?(IN|CH)?\d*|AIN\d*[PN+-]?|A?IN\d?[+-])$/, l: Omit<Probe, 'id' | 'dir' | 'at'>[] = []
    const S = { group: 'Analoger Weg' as const, state: 'nicht geprüft' as const, unit: 'Hz', fault: false, missing: 'nötige Bandbreite des Signals' }
    for (const n of new Set(c.parts.flatMap(c.nets))) {
      const ic = c.on(n).filter(q => c.isIC(q.f)); if (c.gnd(n) || !ic.length || !(ANALOG.test(netLeaf(board.nets[n])) || ic.some(q => PINS.test(c.roles(q.f).get(q.pad.num) ?? '')))) continue
      const caps = c.on(n).filter(q => /^C/.test(prefix(q.f)) && c.far(q.f, n).some(c.gnd)), rs = c.on(n).filter(q => prefix(q.f) === 'R' && c.nets(q.f).length === 2), far = caps.reduce((s, q) => s + (faradOf(q.f) ?? 0), 0), ohms = rs.map(q => ohmOf(q.f)).filter((x): x is number => !!x)
      if (!far || !ohms.length || ohms.length !== rs.length) continue
      const r = 1 / ohms.reduce((s, x) => s + 1 / x, 0), fc = 1 / (2 * Math.PI * r * far)
      l.push({ ...S, title: `Tiefpass an ${c.name(n)}`, value: fc, refs: [...rs, ...caps].map(q => q.f.ref), how: `f = 1 / (2π · ${show(r, 'Ω')} · ${show(far, 'F')}); Innenwiderstand der Quelle nicht mitgerechnet.`, source: 'Tiefpass erster Ordnung, −3 dB' })
    }
    for (const f of c.parts) {
      const m = c.isIC(f) ? opModel(c.text(f)) : undefined; if (!m || m.comp) continue
      for (const [o1, minus] of m.pins.ch) {
        const out = f.pads.find(p => p.num === o1)?.net, inn = f.pads.find(p => p.num === minus)?.net; if (!out || !inn) continue
        const at = c.on(inn).filter(q => prefix(q.f) === 'R' && c.nets(q.f).length === 2), par = (x: typeof at) => { const v = x.map(q => ohmOf(q.f)); return x.length && v.every(y => y) ? 1 / v.reduce((s, y) => s! + 1 / y!, 0)! : undefined }
        const rf = out === inn ? 0 : par(at.filter(q => c.far(q.f, inn)[0] === out)), rg = par(at.filter(q => c.far(q.f, inn)[0] !== out)); if (rf === undefined) continue
        const g = rg ? 1 + rf / rg : 1
        l.push({ ...S, title: `Verstärker ${f.ref}, Ausgang ${o1}`, value: m.el.gbw / g, refs: [f.ref], how: `Bandbreite = ${show(m.el.gbw, 'Hz')} / Rauschverstärkung ${g.toFixed(1).replace('.', ',')}; Anstiegsrate ${(m.el.sr / 1e6).toString().replace('.', ',')} V/µs.`, source: m.par.GBW.src })
      }
    }
    for (const x of l.slice(0, 10)) add(x)
    if (l.length > 10) assume.add(`${l.length - 10} weitere analoge Wege nicht aufgeführt`)
  })

  for (const e of inputs) assume.add(`Zuleitung an ${entry(e)}: ${CABLE[e.kind].text}`)
  const rank = (p: Probe) => PROBE_GROUPS.indexOf(p.group) * 10 + ['hält nicht', 'nicht geprüft', 'hält'].indexOf(p.state)
  probes.sort((a, b) => rank(a) - rank(b)); probes.forEach((p, i) => { p.id = `P${i + 1}` })
  const n = (s: ProbeState) => probes.filter(p => p.state === s).length
  return { probes, held: n('hält'), failed: n('hält nicht'), open: n('nicht geprüft'), assumptions: [...assume], ms: performance.now() - t0 }
}

export const stressSummary = (r: StressResult): string => r.probes.length ? `${r.probes.length} Proben: ${r.held} ${r.held === 1 ? 'hält' : 'halten'}, ${r.failed} ${r.failed === 1 ? 'hält' : 'halten'} nicht, ${r.open} nicht geprüft` : 'Keine Versorgung erkannt, keine Probe möglich – das heißt nicht „in Ordnung"'
export const probeValue = (p: Probe): string => [p.value !== undefined ? show2(p.value, p.unit) : '', p.limit !== undefined ? `${p.dir === 'max' ? 'höchstens' : 'mindestens'} ${show2(p.limit, p.unit)}` : ''].filter(Boolean).join(', ')
const show2 = (v: number, u: string) => u === '°C' ? `${Math.round(v)} °C` : show(v, u)
/** Abschnitt für Bericht.md */
export function stressMarkdown(r: StressResult): string {
  const cell = (s: string) => s.replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ')
  return ['## Belastungsprobe', '', `${stressSummary(r)}. Rechnung, keine Messung.`, '', '| Probe | Ergebnis | Wert und Grenze | Rechenweg | Quelle |', '|---|---|---|---|---|', ...r.probes.map(p => `| ${cell(p.title)} | ${p.state}${p.missing ? `: ${cell(p.missing)}` : ''} | ${probeValue(p) || '–'} | ${cell(p.how)} | ${cell(p.source)} |`), ...(r.assumptions.length ? ['', `Angenommen: ${r.assumptions.map(cell).join('; ')}.`] : []), ''].join('\n')
}
