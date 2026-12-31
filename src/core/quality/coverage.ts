// Wie viel vom Urteil auf einer Rechnung beruht. „Kein Fehler gefunden" heißt wenig, wenn zu den Leistungsteilen Strom oder Spannung fehlen:
// Dann hat niemand sie geprüft. Gezählt werden die Grenzwerte der Bauteile (derating.ts), Leistungsteile dreifach, denn dort brennt es zuerst.
import { isPin, type Board } from '../model'
import { deratingChecks, limitCtx, type LimitCheck, type LimitCtx } from '../review/derating'
import type { Marks } from './settled'
import { isConnector } from '../design/place'
import { ohmOf } from '../parts/resolve'
import { openTopics, type OpenTopic } from '../review/openTopics'
import { askFor, HIGH_RATING } from './asks'

/** Grenzen, die Schalter, Regler, Dioden und Spulen zerstören, wenn sie nicht stimmen */
const LOAD = new Set(['derate-current', 'derate-isat', 'derate-regulator', 'derate-vds', 'derate-vce', 'derate-vin'])
/** Ab diesem Grenzstrom zählt ein Halbleiter oder eine Spule als Leistungsteil (Richtwert); ein Kleinsignaltransistor soll das Urteil nicht bestimmen */
const POWER_AMPS = 3
/** Gehäuse, in denen nur Leistungshalbleiter sitzen: Ohne bekannten Grenzstrom zählt das Teil trotzdem dazu */
const POWER_CASE = /TO-?(?:220|247|252|263|264|3P)|D2?-?PAK|TOLL|LFPAK|POWERPAK|P?DFN-?\d?.?5\.?\d?X6/i
const WEIGHT = 3
/** Unter diesem Anteil und ab so vielen offenen Leistungsteilen ist die Platine nicht „bestellfertig" (Richtwerte) */
const SHARE_MIN = 0.45, OPEN_MIN = 3
/** Regeln zur Sperrspannung */
const BLOCKS = new Set(['derate-vds', 'derate-vce', 'derate-vrrm'])

export interface ValueCoverage {
  /** Grenzwerte und Bausteine, deren Typ nicht hinterlegt ist */ total: number; checked: number
  /** Bausteine, Transistoren, Module und alle anderen prüfpflichtigen Teile, zu denen BoardLab keinen einzigen Grenzwert kennt */ unknown: string[]
  /** Anteil des Geprüften, Leistungsteile dreifach gezählt (0 bis 1) */
  share: number
  power: { total: number; open: string[]; /** was fehlt, mit den betroffenen Teilen */ missing: { what: string; refs: string[] }[] }
  text: string
  /** alles Ungeprüfte, nach der fehlenden Angabe gebündelt */ topics: OpenTopic[]
  /** Zu den Leistungsteilen fand überwiegend keine Prüfung statt, oder die Sperrspannung eines Schalters für hohe Spannung ist offen: Über die Schaltung lässt sich kein Urteil fällen. Die Angaben, die am meisten klären */
  unjudged?: string[]
  /** gesetzt, wenn zu viele Leistungsteile ungeprüft sind: hält „bestellfertig" auf, bis Angaben da sind oder der Nutzer es hinnimmt */
  doubt?: { key: string; text: string; marks: Marks; single: true }
}
const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
const some = (l: string[], n = 6) => l.slice(0, n).join(', ') + (l.length > n ? ` und ${l.length - n} weitere` : '')

const PLUG = new Set(['header', 'socket', 'usb', 'connector', 'terminal', 'jack', 'rj45', 'sdcard', 'xt', 'battery', 'switch', 'crystalSMD', 'crystalTHT', 'buzzer', 'mech', 'none'])
/**
 * Muss zu diesem Teil ein Grenzwert geprüft sein? Ja, sobald es drei Anschlüsse hat oder an einer Versorgung hängt, gleich mit welchem Bezeichner („MOD1", „PS1",
 * „A1"). Ausgenommen sind nur sicher erkannte Teile ohne eigene Betriebsgrenze in dieser Zählung: Widerstände mit lesbarem Wert, Kondensatoren, Spulen, Sicherungen,
 * Anzeige-LEDs, Stecker, Taster, Quarze, Brücken, Prüfpunkte und Mechanik.
 */
export function mustCheck(ctx: LimitCtx, f: LimitCtx['parts'][number]): boolean {
  const k = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase(), n = ctx.nets(f), pins = new Set(f.pads.filter(isPin).map(p => p.num || `${p.at.x}/${p.at.y}`)).size, kind = ctx.pk(f).kind
  if (ctx.isIC(f) || /^(Q|T)$/.test(k)) return pins > 2 || n.some(x => !!ctx.v(x)) || /^(Q|T)$/.test(k)
  if (n.length < 2 || isConnector(f) || PLUG.has(kind)) return false
  if (/^R[A-Z]?$/.test(k) && ohmOf(f) !== undefined || /^(C|L|FB|F|FU|JP|SJ|SW|TP|FID|NT|Y)$/.test(k) || /^(LED|LD)$/.test(k) || k === 'D' && /LED/i.test(ctx.text(f))) return false
  return pins > 2 || n.some(x => !!ctx.v(x))
}
export function valueCoverage(board: Board, o: { ctx?: LimitCtx } = {}): ValueCoverage {
  const ctx = o.ctx ?? limitCtx(board), limits = deratingChecks(board, { ctx }), known = (x: LimitCheck) => x.state !== 'unknown', seen = new Set(limits.map(x => x.ref))
  // Ein Baustein ohne hinterlegte Grenzen taucht in keiner Rechnung auf: Er zählt als ungeprüft, sonst hieße es „100 %", obwohl der Hauptbaustein fehlt
  const unknown = ctx.parts.filter(f => !seen.has(f.ref) && mustCheck(ctx, f)).map(f => f.ref).sort(natural)
  const list = limits
  const big = new Set(list.filter(x => LOAD.has(x.rule) && (x.unit === 'A' && (x.limit !== undefined ? x.limit >= POWER_AMPS : POWER_CASE.test(ctx.parts.find(f => f.ref === x.ref)?.lib ?? '')) || x.rule === 'derate-regulator')).map(x => x.ref)), isPower = (x: LimitCheck) => LOAD.has(x.rule) && big.has(x.ref)
  const weigh = (l: LimitCheck[]) => l.reduce((s, x) => s + (isPower(x) ? WEIGHT : 1), 0), checked = list.filter(known), total = list.length + unknown.length, share = total ? weigh(checked) / (weigh(list) + unknown.length) : 1
  const gaps = list.filter(x => isPower(x) && !known(x)), open = [...new Set(gaps.map(x => x.ref))].sort(natural), by = new Map<string, Set<string>>()
  for (const x of gaps) { const k = x.missing ?? 'Angabe fehlt', s = by.get(k) ?? new Set(); s.add(x.ref); by.set(k, s) }
  const missing = [...by].map(([what, r]) => ({ what, refs: [...r].sort(natural) })).sort((a, b) => b.refs.length - a.refs.length), pct = Math.min(share < 1 ? 99 : 100, Math.round(share * 100))
  const blind = unknown.length ? `; zu ${unknown.length} ${unknown.length === 1 ? 'Bauteil' : 'Bauteilen'} kennt BoardLab keine Grenzwerte: ${some(unknown.map(r => { const v = board.footprints.find(f => f.ref === r)?.value; return v ? `${r} (${v})` : r }))}` : ''
  const text = !total ? 'Keine Bauteile mit Grenzwerten, die sich prüfen ließen' : !checked.length ? `Kein Grenzwert der Bauteile geprüft${blind}` : `Grenzwerte der Bauteile zu ${pct} % geprüft (${checked.length} von ${total}, Leistungsteile dreifach gewichtet)${blind}${open.length ? `; ungeprüft sind ${open.length} von ${big.size} Leistungsteilen: ${missing.slice(0, 3).map(m => `${m.what} bei ${some(m.refs)}`).join('; ')}` : ''}`
  // Teile, an denen gar keine dieser Grenzen gerechnet ist; mit bekannter Sperrspannung ist ein Schalter für kleine Ströme immerhin angesehen
  const seenOnce = new Set(list.filter(x => isPower(x) && known(x)).map(x => x.ref)), never = open.filter(r => !seenOnce.has(r)), high = gaps.filter(x => BLOCKS.has(x.rule) && (x.limit ?? 0) >= HIGH_RATING)
  const unjudged = big.size >= OPEN_MIN && (never.length * 2 >= big.size || open.length * 2 > big.size && share < SHARE_MIN) || high.length > 0
  return {
    total, checked: checked.length, unknown, share, power: { total: big.size, open, missing }, text,
    topics: openTopics(list.filter(x => !known(x)).map(x => ({ ref: x.ref, what: x.what, missing: x.missing ?? 'Angabe fehlt', ...(isPower(x) ? { power: true } : {}) }))),
    ...(unjudged ? { unjudged: askFor(ctx, gaps) } : {}),
    ...(unjudged || open.length >= OPEN_MIN && open.length * 2 >= big.size && share < SHARE_MIN ? { doubt: { key: 'Leistungsteile nicht geprüft', single: true as const, marks: Object.fromEntries(open.map(r => [r, 1])), text: `Leistungsteile nicht geprüft: ${text}. Ströme (set_net_rules) und Spannungen (set_net_voltage) eintragen, dann rechnet die Prüfung nach` } } : {})
  }
}
