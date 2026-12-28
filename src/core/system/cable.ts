// Kabel zwischen zwei Platinen eines Verbunds: Zuordnung, Spannungsabfall, Strom je Ader.
import type { Board, Vec2 } from '../model'
import { checkMate, type MateReport, type MateRow } from '../review/mate'
import type { Cable } from './system'

/**
 * Feindrähtige Kupferlitze blank, höchster Widerstand bei 20 °C in Ω/km: bis 0,34 mm² nach DIN VDE 0812, ab 0,5 mm² IEC 60228 Klasse 5
 * (Tabellen der Kabelhersteller Lapp und Helukabel). amps: Richtwert für mehradrige Leitungen bei 30 °C, vereinfacht nach
 * DIN VDE 0891 und 0298-4 – die Norm selbst wurde nicht nachgelesen, darum heißt der Wert überall Richtwert.
 */
export const WIRES: { area: number; ohmKm: number; amps: number; awg?: number }[] = [
  { area: 0.14, ohmKm: 138, amps: 2, awg: 26 }, { area: 0.25, ohmKm: 79, amps: 4, awg: 24 }, { area: 0.34, ohmKm: 57, amps: 6, awg: 22 }, { area: 0.5, ohmKm: 39, amps: 9, awg: 20 }, { area: 0.75, ohmKm: 26, amps: 12, awg: 18 },
  { area: 1, ohmKm: 19.5, amps: 15, awg: 17 }, { area: 1.5, ohmKm: 13.3, amps: 18, awg: 16 }, { area: 2.5, ohmKm: 7.98, amps: 26, awg: 14 }
]
export const wireOf = (area: number) => WIRES.find(w => Math.abs(w.area - area) < 1e-6)
/** Übergang je Steckkontakt: Datenblätter üblicher Leisten mit 2,54 mm Raster nennen höchstens 20 mΩ und 3 A */
export const CONTACT_OHM = 0.02
export interface CableRow { a: string; b: string; net: string; amps?: number; /** Verlust in dieser Ader samt ihren zwei Kontakten, V */ drop?: number }
export interface CableReport {
  mate: MateReport; /** Zeilen der Pinprüfung ohne das, was nur fürs direkte Stecken gilt */ rows: MateRow[]
  wires: CableRow[]
  /** Versorgungen mit Hin- und Rückweg; back fehlt, wenn keine Masse im Kabel liegt, und ist negativ, wenn der Rückstrom einer anderen
   *  Versorgung überwiegt, die in Gegenrichtung speist */
  supplies: { net: string; v?: number; amps?: number; out?: number; back?: number; total?: number; pct?: number; text: string; level: MateRow['level'] }[]
  notes: { level: MateRow['level']; text: string }[]
  counts: { error: number; warn: number; info: number; ok: number }
}
const de = (v: number, d = 2) => v.toLocaleString('de-DE', { maximumFractionDigits: d })
const plain = (n: string) => n.replace(/^.*\//, '')
/** Abfall über der Versorgung, ab dem gewarnt wird: üblicher Planungswert, keine Norm */
export const DROP_WARN = 3

export function cableReport(boardA: Board, boardB: Board, c: Cable, nameB: string, /** Luftlinie der Stecker, mm */ dist?: number): CableReport {
  const mate = checkMate(boardA, c.a.ref, boardB, c.b.ref, c.mode, c.map, nameB), w = c.len > 0 ? wireOf(c.area) : undefined, ohm = w ? w.ohmKm * c.len / 1e6 + 2 * CONTACT_OHM : NaN
  const rows = mate.rows, notes: CableReport['notes'] = [], linked = rows.filter(r => r.b && r.a && r.fa.kind !== 'nc' && r.fb && r.fb.kind !== 'nc')
  // Strom eines Netzes teilt sich auf die Adern auf, die es im Kabel wirklich hat
  const wiresOf = new Map<string, number>(); for (const r of linked) wiresOf.set(r.fa.net, (wiresOf.get(r.fa.net) ?? 0) + 1)
  const need = (r: MateRow) => { const l = [r.fa.current, r.fb!.current].filter((x): x is number => x !== undefined && x > 0); return l.length ? Math.max(...l) : undefined }
  const nets = new Map<string, { r: MateRow; amps?: number; n: number }>()
  for (const r of linked) if (r.fa.kind === 'supply' || r.fb!.kind === 'supply') { const o = nets.get(r.fa.net), i = need(r); if (!o) nets.set(r.fa.net, { r, amps: i, n: wiresOf.get(r.fa.net)! }); else if (i !== undefined) o.amps = Math.max(o.amps ?? 0, i) }
  const gnd = linked.filter(r => r.fa.kind === 'gnd' && r.fb!.kind === 'gnd'), known = [...nets.values()].filter((x): x is typeof x & { amps: number } => x.amps !== undefined), open = [...nets.values()].some(x => x.amps === undefined)
  // Woher eine Versorgung kommt, entscheidet, wohin ihr Strom in der Masse zurückfließt: 1 = speist A, −1 = speist B, 0 = unbekannt.
  // Gegenläufige Ströme heben sich in der Masse auf; wo die Richtung nicht feststeht, zählt der ungünstigste Fall
  const dir = (r: MateRow) => Number(!!r.fa.source) - Number(!!r.fb!.source), dark = known.length > 1 && known.some(x => !dir(x.r))
  const ret = (r?: MateRow) => known.reduce((s, x) => s + x.amps * (!r || !dir(x.r) || !dir(r) ? 1 : dir(x.r) * dir(r)), 0)
  const worst = Math.abs(known.reduce((s, x) => s + x.amps * dir(x.r), 0)) + known.reduce((s, x) => s + (dir(x.r) ? 0 : x.amps), 0)
  const wires: CableRow[] = linked.map(r => { const g = r.fa.kind === 'gnd' && r.fb!.kind === 'gnd', i = g ? (known.length ? worst / gnd.length : undefined) : need(r) !== undefined ? need(r)! / wiresOf.get(r.fa.net)! : undefined; return { a: r.a, b: r.b!, net: plain(r.fa.net), ...(i !== undefined ? { amps: i, ...(w ? { drop: i * ohm } : {}) } : {}) } })
  const supplies: CableReport['supplies'] = [...nets.values()].map(({ r, amps, n }) => {
    const v = r.fa.v ?? r.fb!.v, net = plain(r.fa.net)
    if (amps === undefined) return { net, v, level: 'info' as const, text: `${net}: Strom nicht angegeben, Spannungsabfall nicht geprüft` }
    if (!w) return { net, v, amps, level: 'info' as const, text: `${net}: Länge oder Ader des Kabels fehlt, Spannungsabfall nicht geprüft` }
    const out = amps / n * ohm, back = gnd.length ? ret(r) / gnd.length * ohm : undefined, total = out + (back ?? 0), pct = v ? total / v * 100 : undefined
    const warn = pct !== undefined && Math.abs(pct) > DROP_WARN, up = total < 0
    return { net, v, amps, out, back, total, pct, level: warn ? 'warn' as const : back === undefined || open || pct === undefined ? 'info' as const : 'ok' as const,
      text: `${net}: ${back === undefined || open ? 'mindestens ' : ''}${de(Math.abs(total) * 1000, 0)} mV ${up ? 'zu viel' : 'Abfall'} bei ${de(amps)} A${pct !== undefined ? ` (${de(Math.abs(pct), 1)} %)` : ''}${up ? ', weil der Rückstrom einer anderen Versorgung die Masse verschiebt' : dark ? ', Richtung der Ströme nicht bekannt, ungünstigster Fall' : ''}${warn ? ', mehr als der übliche Planungswert von 3 %: kürzer, dicker oder mehr Adern' : ''}` }
  })
  if (!w) notes.push({ level: 'warn', text: `${c.len > 0 ? c.area > 0 ? `Für ${de(c.area)} mm² ist kein Wert hinterlegt` : 'Der Querschnitt der Adern fehlt' : 'Die Länge des Kabels fehlt'}: Spannungsabfall und Strom je Ader sind nicht geprüft. Bitte ${c.len > 0 ? 'eine Ader wählen' : 'eintragen'}` })
  else for (const x of wires) if (x.amps !== undefined && x.amps > w.amps) notes.push({ level: 'warn', text: `Ader ${x.a} (${x.net}): ${de(x.amps)} A über dem Richtwert ${w.amps} A für ${de(w.area)} mm²` })
  if (nets.size && !gnd.length) notes.push({ level: 'error', text: 'Das Kabel führt eine Versorgung, aber keine Masse: Der Rückweg fehlt' })
  if (dist !== undefined && c.len > 0 && dist > c.len) notes.push({ level: 'error', text: `Kabel zu kurz: Die Stecker liegen ${de(dist, 0)} mm auseinander, das Kabel ist ${de(c.len, 0)} mm lang` })
  if (mate.a.pins.length !== mate.b.pins.length) notes.push({ level: 'warn', text: `Pinzahl verschieden: ${mate.a.pins.length} gegen ${mate.b.pins.length}` })
  const counts = { error: 0, warn: 0, info: 0, ok: 0 }; for (const x of [...rows, ...supplies, ...notes]) counts[x.level]++
  return { mate, rows, wires, supplies, notes, counts }
}
/** Mitte der Pins eines Steckers auf der Platine */
export const pinCentre = (b: Board, ref: string): Vec2 | null => { const l = b.footprints.find(f => f.ref === ref)?.pads ?? []; return l.length ? { x: l.reduce((s, p) => s + p.at.x, 0) / l.length, y: l.reduce((s, p) => s + p.at.y, 0) / l.length } : null }
