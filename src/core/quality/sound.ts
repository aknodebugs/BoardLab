// Passt nach einer Änderung noch alles zusammen? Prüfungen, die beim Bau aus einem Wunsch von selbst erfüllt sind und erst durch
// Änderungen an der fertigen Platine verloren gehen: Lage auf der Platine, Gleichstand mit dem Schaltplan, Bestückung, Bestellnummern,
// nachgerechnete Reglerspannung. Teil des einen Urteils (release.ts).
import { netShown } from '../netNames'
import { FB_PIN } from '../circuit/feedback'
import { checkNumber, sameMeaning } from '../export/partNumber'
import { assemblyKind } from '../export/order'
import { isGround as gndName } from '../netNames'
import { isFiducial, isPin, type Board, type Footprint } from '../model'
import { pointInPoly } from '../geom'
import { findSeed } from '../parts/db'
import { relayCoils } from '../review/coil'
import { limitCtx } from '../review/derating'
import { netVoltages, padRoles, regulatorNets } from '../review/voltages'
import { pinText } from '../design/finish'
import { misread } from '../design/labels'
import { compareSchematicBoard } from '../schematic/compare'
import { buildNetlist } from '../schematic/schematic'
import type { ReviewFinding } from '../review/review'
import { valueCoverage, type ValueCoverage } from './coverage'
import { placeMetrics } from './placeMetrics'
import type { Marks } from './settled'
import type { ScoreGate } from '../design/score'
import { busBars } from '../current/viaShare'
import { netCurrents, trackLoads } from '../current/ampacity'
import { rulesOf } from '../rules'

/** So weit darf ein Kabelstecker von der Kante weg sein (mm), bevor nachgefragt wird; geschätzt: So viel Überstand hat kein Steckergehäuse */
const EDGE_FAR = 8
export interface Doubt { text: string; key: string; marks: Marks; /** Versorgung oder Spannung ungeklärt: nur einzeln hinzunehmen */ single?: boolean }
export interface Soundness { /** Anteil der gerechneten Grenzwerte */ coverage: ValueCoverage; gates: ScoreGate[]; /** entscheidet der Nutzer mit Begründung */ risks: Doubt[]; /** Warnungen der Entwurfsprüfung, die „bestellfertig" aufhalten */ warnings: ReviewFinding[] }

const de = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
const list = (l: string[], n = 6) => l.slice(0, n).join(', ') + (l.length > n ? ` … (${l.length})` : '')
const each = (l: string[]): Marks => Object.fromEntries(l.map(x => [x, 1]))
const isHole = (f: Footprint) => /MountingHole/i.test(`${f.lib} ${f.props.FootprintId ?? ''}`) || f.pads.length > 0 && f.pads.every(p => p.type === 'np_thru')

/** Bauteile und Löcher, die ganz neben der Platine liegen */
export function besideBoard(b: Board): string[] {
  const o = b.outline[0]; if (!o || o.length < 3) return []
  const on = (p: { x: number; y: number }) => pointInPoly(p.x, p.y, o) && !b.outline.slice(1).some(h => h.length > 2 && pointInPoly(p.x, p.y, h))
  // Auch Teile ohne Netz zählen, wenn sie bestückt werden: Sie stehen in Stückliste und Bestückungsdatei
  return b.footprints.filter(f => (f.pads.some(p => p.net > 0) || isHole(f) || f.pads.length > 0 && !f.dnp && assemblyKind(f) !== 'none') && !on(f.at) && !f.pads.some(p => on(p.at))).map(f => f.ref || 'Loch').sort(natural)
}

/** Nicht bestückte Teile, die angeschlossen sind. Prüfpunkte, Passermarken und Löcher zählen nicht. */
export const unfitted = (b: Board): string[] => b.footprints.filter(f => f.dnp && f.ref && !f.role && !f.noBody && !isFiducial(f) && !isHole(f) && f.pads.some(p => isPin(p) && p.net > 0)).map(f => f.ref).sort(natural)

/** Anteil der Platinenteile, die der Schaltplan kennt. Unter der Hälfte ist es nicht der Schaltplan dieser Platine (importiert, danach etwas ergänzt) */
function covered(b: Board): { known: number; all: number } {
  const sch = new Set(b.schematic?.symbols.map(y => y.ref)), parts = b.footprints.filter(f => f.ref && !f.role && !f.netTie && !isHole(f) && !isFiducial(f) && !/TestPoint/i.test(f.lib))
  return { known: parts.filter(f => sch.has(f.ref)).length, all: parts.length }
}
/** Echte Unterschiede zwischen Schaltplan und Platine; Prüfpunkte und Löcher kennt nur die Platine */
export function drift(b: Board): string[] {
  if (!b.schematic?.symbols.length || !b.footprints.length) return []
  const values = new Map(b.schematic.symbols.map(y => [y.ref, y.value])), c = covered(b), partial = c.known * 2 < c.all, r = compareSchematicBoard(b), own = new Set(b.footprints.filter(f => f.role || f.netTie || /TestPoint/i.test(f.lib) || assemblyKind(f) === 'none' && !f.dnp).map(f => f.ref)), sch = new Set(b.schematic.symbols.filter(y => y.dnp).map(y => y.ref))
  return [
    ...r.onlySch.filter(x => !x.note && !sch.has(x.ref)).map(x => `${x.ref} fehlt auf der Platine`),
    ...r.onlyPcb.filter(x => !partial && !x.note && !own.has(x.ref)).map(x => `${x.ref} fehlt im Schaltplan`),
    ...b.footprints.flatMap(f => { const y = f.ref ? values.get(f.ref) : undefined; return y === undefined || !y.trim() || !f.value.trim() || sameMeaning(f.ref, y, f.value) ? [] : [`${f.ref}: ${y} im Schaltplan, ${f.value} auf der Platine`] }),
    ...b.schematic.symbols.filter(y => y.dnp && b.footprints.some(f => f.ref === y.ref && !f.dnp)).map(y => `${y.ref} ist nur im Schaltplan „nicht bestückt"`),
    ...r.pins.map(p => `${p.ref} Pin ${p.num}: ${p.sch || 'offen'} im Schaltplan, ${p.pcb || 'kein Netz'} auf der Platine`)
  ]
}

/** Eingänge und Versorgungspins von ICs, die an nichts hängen und nicht als offen markiert sind: EN, DE oder VDDIO in der Luft */
export function openPins(b: Board): string[] {
  if (!b.schematic?.symbols.length) return []
  const c = covered(b); if (c.known * 2 < c.all) return []
  const on = new Set(b.footprints.filter(f => !f.dnp).map(f => f.ref))
  return buildNetlist(b.schematic).issues.flatMap(i => i.lone && /^(?:input|power_in)$/.test(i.lone.type) && /^(?:U|IC|VR|A|M|MOD)\d/i.test(i.lone.ref) && on.has(i.lone.ref) ? [`${i.lone.ref} Pin ${i.lone.num}${i.lone.name && i.lone.name !== '~' ? ` (${i.lone.name})` : ''}`] : []).sort(natural)
}

/** Schaltregler mit Rückführteiler, deren Ausgang sich nicht nachrechnen lässt */
export function unknownOutputs(b: Board): { ref: string; text: string }[] {
  return b.footprints.filter(f => /^(?:U|IC|VR|N)\d/i.test(f.ref) && !f.dnp).flatMap(f => {
    const roles = padRoles(b, f), fb = f.pads.find(p => p.net > 0 && (FB_PIN.test(roles.get(p.num) ?? '') || /^ADJ$/.test(roles.get(p.num) ?? ''))); if (!fb) return []
    const g = regulatorNets(b, f, n => gndName(b.nets[n] ?? ''), roles)
    // ohne Drossel oder erkennbaren Ausgang ist es kein Regler (Verstärker haben auch FB- und SENSE-Pins); einstellbare Linearregler kennt die Bauteildatenbank
    return g && g.v === undefined && (g.sw !== undefined || findSeed(f.value, f.props.LibRef ?? '')?.cls === 'ldo') ? [{ ref: f.ref, text: `${f.ref} (${f.value})` }] : []
  })
}

/** Netze, die ihren Strom nur mit einer Stromschiene tragen, die nicht in der Stückliste steht */
export function barNeeded(b: Board): { net: string; text: string; amps: number }[] {
  return [...netCurrents(b)].flatMap(([n, c]) => {
    const bars = busBars(b, n, c.current).filter(f => f.excludeFromBom); if (!bars.length) return []
    const name = netShown(b, n), l = trackLoads({ ...b, footprints: b.footprints.filter(f => !bars.includes(f)) }, 10, { ...rulesOf(b), classes: [], netCurrent: { [b.nets[n]]: c.current } }).find(x => x.net === n); if (!l || !l.weak.length && !l.weakVias.length) return []
    const lack = [...(l.weak.length ? [`${l.weak.length} ${l.weak.length === 1 ? 'Bahnstück' : 'Bahnstücke'} ab ${de(Math.min(...l.weak.map(i => b.tracks[i].w)))} mm`] : []), ...(l.weakVias.length ? [`${l.weakVias.length} ${l.weakVias.length === 1 ? 'Via' : 'Vias'}`] : [])].join(' und ')
    return [{ net: name, amps: c.current, text: `${bars.map(f => f.ref).join(', ')} an ${name} (${de(c.current)} A, ohne sie zu schwach: ${lack})` }]
  })
}

/** Ratschläge: gut zu wissen, aber kein Grund, eine Bestellung aufzuhalten. Alle anderen Warnungen heißen „so geht es vermutlich nicht". */
const ADVICE = new Set(['mlcc-dc-bias', 'cable-tvs', 'reverse-polarity', 'aled-cap', 'schottky-leak', 'esp32-adc', 'esp32-adc2', 'pin-cap', 'supply-cap'])
/** Bei diesen Regeln ist die fehlende Reserve selbst der Mangel: Tantal mit MnO2 kann schon unter seiner Nennspannung zünden */
const NEEDS_ROOM = new Set(['derate-tantal'])

/** „… bei höchstens 13,5 A (93 %)“: Die Reserve ist klein, die Grenze aber eingehalten. Das steht bei den Befunden und hält nichts auf */
const inLimit = (title: string) => { const m = /\((\d+) %\)$/.exec(title); return !!m && +m[1] <= 100 }

export function soundness(b: Board, review: readonly ReviewFinding[], o: { /** alle Nummern sind online gegen Wert und Gehäuse geprüft */ matched?: boolean; /** nach der Abfrage noch offen; fehlt ohne Abfrage */ unmatched?: string[] } = {}): Soundness {
  const gates: ScoreGate[] = [], risks: Doubt[] = [], coverage = valueCoverage(b)
  const out = besideBoard(b)
  if (out.length) gates.push({ ok: false, title: 'Alles liegt auf der Platine', detail: `${list(out)} ${out.length === 1 ? 'liegt' : 'liegen'} neben der Platine` })
  const d = drift(b)
  const extra = d.filter(x => x.endsWith('fehlt im Schaltplan')), how = [...(extra.length < d.length ? ['mit sync_to_board bzw. „Auf die Platine übernehmen" abgleichen'] : []), ...(extra.length ? ['was im Schaltplan fehlt, dort ergänzen oder von der Platine löschen (schematic_apply mit remove)'] : [])]
  if (d.length) gates.push({ ok: false, title: 'Schaltplan und Platine stimmen überein', detail: `${list(d, 3)} – ${how.join('; ')}` })
  const c = covered(b)
  if (b.schematic?.symbols.length && c.known * 2 < c.all) risks.push({ key: 'Schaltplan unvollständig', text: `Der Schaltplan kennt nur ${c.known} von ${c.all} Bauteilen der Platine. Die übrigen Verbindungen sind nicht mit ihm verglichen`, marks: { fehlen: c.all - c.known } })
  const free = openPins(b)
  if (free.length) risks.push({ key: 'Eingang oder Versorgung offen', text: `Nicht angeschlossen: ${list(free, 8)}. Anschließen oder, wenn das Datenblatt es erlaubt, im Schaltplan als offen markieren (schematic_apply mit nc)`, marks: each(free), single: true })
  const none = unfitted(b)
  if (none.length) risks.push({ key: 'Nicht bestückt', text: `Nicht bestückt, aber angeschlossen: ${list(none, 10)}. Von Hand bestücken oder bewusst weglassen?`, marks: each(none) })
  const blind = unknownOutputs(b)
  if (blind.length) risks.push({ key: 'Ausgangsspannung nicht nachgerechnet', text: `Ausgangsspannung nicht nachgerechnet: ${list(blind.map(x => x.text))}, Referenzspannung oder Teiler nicht bekannt. Mit dem Datenblatt nachrechnen`, marks: each(blind.map(x => x.ref)), single: true })
  const volts = netVoltages(b), print = misread(b, n => pinText(b, n, volts))
  if (print.length) risks.push({ key: 'Aufdruck passt nicht zum Anschluss', text: `Aufdruck passt nicht zum Anschluss: ${list(print)}. Wer danach anschließt, verdrahtet falsch; Aufdruck neu setzen oder den Text ändern`, marks: each(print) })
  const coils = relayCoils(limitCtx(b)).filter(x => x.open)
  if (coils.length) risks.push({ key: 'Spannung der Relaisspule nicht geprüft', text: `Spannung der Relaisspule nicht geprüft: ${list(coils.map(x => `${x.f.ref} (${x.f.value}): ${x.open}`))}. Nennspannung der Spule mit ihrer Versorgung vergleichen`, marks: each(coils.map(x => x.f.ref)), single: true })
  const poles = review.filter(f => f.rule === 'fet-channel' && f.severity === 'info')
  if (poles.length) risks.push({ key: 'Kanalart am Verpolschutz nicht geprüft', text: poles.map(f => f.title).join('; ') + '. Im Datenblatt nachsehen', marks: each(poles.flatMap(f => f.refs ?? [])), single: true })
  const bars = barNeeded(b)
  if (bars.length) risks.push({ key: 'Stromschiene fehlt in der Stückliste', text: `Stromschiene fehlt in der Stückliste: ${bars.map(x => x.text).join('; ')}. Von Hand mitbestellen und verschrauben`, marks: Object.fromEntries(bars.map(x => [x.net, x.amps])), single: true })
  const { doubt } = coverage
  if (doubt) risks.push(doubt)
  const inner = placeMetrics(b).edge.worst.filter(x => x.value > EDGE_FAR)
  if (inner.length) risks.push({ key: 'Kabelstecker nicht an der Kante', text: `Kabelstecker nicht an der Kante: ${list(inner.map(x => `${x.refs[0]} (${de(x.value)} mm entfernt)`))}. So gewollt?`, marks: Object.fromEntries(inner.map(x => [x.refs[0], x.value])) })
  if (!o.matched) {
    // Bedrahtete Teile bestellt der Nutzer meist selbst: Dort zählt nur der klare Widerspruch, „nicht geprüft" wäre bei jeder Klemme Rauschen
    const nums = b.footprints.filter(f => assemblyKind(f) !== 'none').flatMap(f => { const n = checkNumber(f); return n && (assemblyKind(f) === 'smd' || n.state === 'falsch') && !(n.state === 'unbekannt' && o.unmatched && !o.unmatched.includes(f.ref)) ? [n] : [] }), bad = nums.filter(n => n.state === 'falsch'), open = nums.filter(n => n.state === 'unbekannt')
    if (bad.length) gates.push({ ok: false, title: 'Bestellnummern passen zum Wert', detail: list(bad.map(n => n.text), 3) })
    if (open.length) risks.push({ key: 'Bestellnummer nicht geprüft', text: `Bestellnummer nicht geprüft: ${list(open.map(n => n.text), 8)}. Bei LCSC nachsehen, ob Wert und Gehäuse passen`, marks: each(open.map(n => n.text)) })
  }
  return { coverage, gates, risks, warnings: review.filter(f => f.severity === 'warn' && !ADVICE.has(f.rule) && (!inLimit(f.title) || NEEDS_ROOM.has(f.rule))) }
}
