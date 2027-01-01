// Wie viel vom Urteil auf einer Rechnung beruht. „Kein Fehler gefunden" heißt wenig, wenn zu den Leistungsteilen Strom oder Spannung fehlen:
// Dann hat niemand sie geprüft. Gezählt werden die Grenzwerte der Bauteile (derating.ts), Leistungsteile dreifach, denn dort brennt es zuerst.
import { isPin, type Board } from '../model'
import { deratingChecks, limitCtx, type LimitCheck, type LimitCtx } from '../review/derating'
import type { Marks } from './settled'
import { drivesGate } from '../current/loadPath'
import { isConnector } from '../design/place'
import { mpnOf } from '../export/jlc'
import { padArea } from '../export/paste'
import { catalogNote } from '../parts/catalog'
import { ohmOf } from '../parts/resolve'
import { openTopics, type OpenTopic } from '../review/openTopics'
import { askFor, HIGH_RATING } from './asks'
import { smallLoad, smallOutputs } from './smallLoad'

/** Grenzen, die Schalter, Regler, Dioden und Spulen zerstören, wenn sie nicht stimmen */
const LOAD = new Set(['derate-current', 'derate-isat', 'derate-regulator', 'derate-vds', 'derate-vce', 'derate-vin'])
/** Ab diesem Grenzstrom zählt ein Halbleiter oder eine Spule als Leistungsteil (Richtwert); ein Kleinsignaltransistor soll das Urteil nicht bestimmen */
const POWER_AMPS = 3
/** Ab dieser Lötfläche (mm², Richtwert) an einem Anschluss ist ein Bauteil für Strom oder Wärme gebaut: SOT-23 und SOT-323 haben je Anschluss unter 1,5 mm², SO-8 mit vier Drain-Pins rund 4 mm², jedes Gehäuse mit Kühlfläche mehr */
const COOL_AREA = 3
/** Gehäuse, in denen nur Leistungshalbleiter sitzen */
const POWER_CASE = /TO-?(?:220|247|252|263|264|3P)|D2?-?PAK|TOLL|LFPAK|POWERPAK|P?DFN-?\d?.?5\.?\d?X6/i
/** Bauformen, die nur kleine Ströme zulassen */
const SMALL_CASE = /SOT-?(?:23|323|346|363|416|523|54|563|666|723|883)(?!\d)|SC-?(?:59|70|75|88|89)(?!\d)|TSOT|TO-?(?:18|92|236)(?!\d)|DFN-?1[0-6]\d\d(?!\d)/i
/** Ist dieser Halbleiter ohne bekannten Grenzstrom ein Leistungsteil? Der Gehäusename sagt es nicht zuverlässig, es gibt für dieselbe Bauform ein Dutzend. Gezählt wird
 *  deshalb nach dem Kupfer am Anschluss; ein Transistor, der sich nicht an der Bauform sicher als klein zeigt, ist ein Leistungsteil */
const powerBody = (f: LimitCtx['parts'][number] | undefined): boolean => {
  if (!f || POWER_CASE.test(f.lib)) return true
  // Drossel, Diode und Baustein ohne Grenzwert: Große Lötflächen haben sie auch bei kleinen Strömen
  if (!/^(Q|T|M|V|VT|TR)\d/i.test(f.ref)) return false
  return !SMALL_CASE.test(`${f.lib} ${f.value}`) || cooled(f)
}
/** Kühlfläche: viel Kupfer an einem Anschluss */
function cooled(f: LimitCtx['parts'][number]): boolean {
  const pads = f.pads.filter(p => p.net > 0 && p.type === 'smd')
  return Math.max(0, ...[...new Set(pads.map(p => p.net))].map(n => pads.filter(p => p.net === n).reduce((s, p) => s + padArea(p), 0))) >= COOL_AREA
}
/** Sicher ein großes Teil, auch ohne bekannten Grenzstrom */
const large = (f: LimitCtx['parts'][number] | undefined): boolean => !!f && (POWER_CASE.test(f.lib) || cooled(f))
/** Transistor, IGBT oder Triac, zu dem kein Grenzwert bekannt ist (Typ fremd oder Anschlüsse nicht erkennbar). „T" und „M" heißen auch Übertrager und Module: Dort muss ein Steueranschluss oder die Bauform dafür sprechen */
const darkSwitch = (c: LimitCtx, f: LimitCtx['parts'][number]): boolean => {
  const k = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase(); if (isConnector(f)) return false
  // „U3“ kann ein Transistor sein: dann sagt es der Typ
  if (/^(U|IC)$/.test(k)) { const d = c.data(f); return (d?.cls === 'mosfet' || d?.cls === 'bjt') && ((d.idMax ?? d.icMax ?? POWER_AMPS) >= POWER_AMPS || large(f)) }
  if (!/^(Q|T|M|V|VT|TR)$/.test(k) || c.isIC(f) || !powerBody(f)) return false
  return k === 'Q' || [...c.roles(f).values()].some(r => /^(G|GATE|B|BASE)$/i.test(r)) || /TO-?\d{2,3}|SOT|SON|DFN|QFN|D2?-?PAK|TOLL/i.test(f.lib)
}
/** Ab diesem Grenzstrom (A, Richtwert) ist ein Schalter für große Lasten gebaut: Fehlt seine Belastung, ist schon mit einem einzigen davon die Schaltung nicht beurteilt. Im SO-8 und in 3-mm-Gehäusen mit Kühlfläche genügt ein Drittel, dort sitzen nur Leistungstransistoren */
const HEAVY_AMPS = 15, MID_AMPS = 5, MID_CASE = /(?<![A-Z])SO(?:IC|P)?-?8(?!\d)|(?<!\d)8-?SO(?:IC|P)?(?![A-Z])|1212-?8|DFN-?8|DFN-?3|SON-?8|POWERDI/i
/** Versorgung einer Leistungsstufe unter eigenem Namen; „VS“ und „VBAT“ haben auch kleine Bausteine */
const STAGE_IN = /^(PV(CC|DD|IN|BB)|V_?MM?|VMOT\w*|VBB|VPP)[A-D]?\d?$/i, STAGE_VS = /^(\+?VS[A-D]?\d?|VS\+|VBAT\w*|VCC\d?|VDD\d?|VIN\d?|V\+)$/i
/** Ausgang einer Leistungsstufe */
const STAGE_OUT = /^([+-]?P?OUT\w{0,3}[+-]?|[+-]?OUT_?[LR]?[+-]?|O[1-4AB]|O[AB][12]|[ABUVW]OUT\d?|[UVW]|PH(ASE)?_?\w?|SW\d?|LX\d?|M[12][AB]?|[AB]O?[12]|[LR]OUT\w?|D[12]|DRAIN)$/i
/** Bausteinart im Katalogtext (Warengruppen der Händler) oder in der Beschreibung des Bauteils */
const STAGE_KIND = /motor ?(driver|treiber)|stepper|audio (power )?amplifier|class[- ]?[dt]\b|audio-?(verstärker|endstufe)|power amplifier|high[- ]?side|low[- ]?side (switch|driver)|(power distribution|load|intelligent power|smart power) switch|half[- ]?bridge|h[- ]?bridge|full[- ]?bridge|led (driver|treiber)|solid[- ]?state[- ]?relay|halbleiterrelais|photomos|\bSSR\b|triac|darlington|transistor array|e-?fuse|electronic fuse|elektronische sicherung|hot[- ]?swap/i
/** dieselbe Art am Typnamen: Baureihen, in denen es nur Leistungsstufen gibt (Motortreiber, Endstufen, Lastschalter, LED-Treiber mit eigenem Schalter, Halbleiterrelais) */
const STAGE_NAME = /^(DRV8\d|DRV10\d|TMC\d{4}|TB6\d\d|A39\d\d|A4[49]\d\d|L29[3578]|L62\d\d|L647\d|MP65\d\d|BT[SNF]\d{4}|BTS\d{3}|V?NH\d[A-Z]?\d|VN[DHQIL]?\d[A-Z]?\d|IFX9\d|TLE(52|82|92)\d|TPA3\d|TAS5\d|TDA[27]\d{3}|LM(1875|3886|4780|4766|2876)|PAM8[49]\d|MAX98\d|STK\d|IRS20\d\dM|PT41\d\d|AL88\d\d|G3M|G3[NVA][ABM]|AQ[HVY]\d|CPC1\d|S2[01]2S|U[LD]N2[058]\d\d|TBD62\d|TPS259\d|TPS2660|TPS2663|TPS25[92]\d|STEF\d)/i
/** Bis zu diesem belegten Strom (A) je Ausgang ist auch ein Treiberbaustein nur ein kleiner Schalter, z. B. ein ULN2003A an Relaisspulen */
const SMALL_OUT = 0.3
type Part = LimitCtx['parts'][number]
/** Baustein mit Leistungsstufe, zu dem keine Grenze bekannt ist: an seiner Art (Katalogtext, Beschreibung, Typname) oder an Versorgung und Ausgängen erkannt. Ohne Pinnamen entscheidet die Art allein */
const darkStage = (c: LimitCtx, f: Part): boolean => {
  const k = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase(); if (isConnector(f) || /^(R|C|L|D|Q|J|TP|F|FB|Y)$/.test(k)) return false
  const n = catalogNote(f), about = `${n?.category ?? ''} ${n?.descr ?? ''} ${f.descr ?? ''} ${f.props.Description ?? ''}`, name = [f.value, mpnOf(f.props), n?.mpn ?? ''].map(t => t.toUpperCase().replace(/[\s_-]/g, '')), kind = name.some(t => STAGE_NAME.test(t)) || STAGE_KIND.test(about) && !/gate.?driver|gate-?treiber|controller/i.test(about)
  // Ein Gate-Treiber steuert die Leistungsstufe nur: Die Last hängt an den Transistoren, und die zählen selbst
  if (drivesGate(c.board, f)) return false
  if (kind) { const o = [...new Set(f.pads.filter(p => p.net > 0 && !c.gnd(p.net) && STAGE_OUT.test((c.roles(f).get(p.num) ?? '').replace(/[\s~{}]/g, ''))).map(p => p.net))]; return c.nets(f).length > 1 && !smallOutputs(c, f, o.filter(n => c.on(n).length > 1), SMALL_OUT) }
  if (!c.isIC(f)) return false
  const roles = c.roles(f), at = (re: RegExp) => [...new Set(f.pads.filter(p => p.net > 0 && !c.gnd(p.net) && re.test((roles.get(p.num) ?? '').replace(/[\s~{}]/g, ''))).map(p => p.net))], out = at(STAGE_OUT), leaves = out.some(n => c.on(n).some(q => q.f !== f && (isConnector(q.f) || /^(L|M|LS|SPK)\d/i.test(q.f.ref))))
  return leaves && (at(STAGE_IN).length > 0 || at(STAGE_VS).length > 0 && (POWER_CASE.test(f.lib) || f.pads.some(p => p.type === 'smd' && padArea(p) >= COOL_AREA)))
}
/** Fehlt zu diesem Teil ohne bekannte Grenzwerte auch noch die Belastung? Sind Strom und Spannung eingetragen, hat der Nutzer gesagt, was er weiß; der Typ steht dann unter „nicht geprüft" */
const untold = (c: LimitCtx, f: LimitCtx['parts'][number]): boolean => { const l = c.nets(f).filter(n => !c.gnd(n)); return !l.some(n => c.amps(n) !== undefined) || !l.some(n => c.v(n)) }
/** Genügt schon dieser eine Schalter, damit ohne seine Belastung nichts beurteilt ist? */
const strong = (f: Part | undefined, limit: number | undefined): boolean => limit !== undefined && limit >= HEAVY_AMPS || (limit ?? MID_AMPS) >= MID_AMPS && !!f && (MID_CASE.test(f.lib) || limit === undefined && large(f))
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
  const list = limits, part = new Map(ctx.parts.map(f => [f.ref, f])), bare = (f: LimitCtx['parts'][number]) => !list.some(x => x.ref === f.ref && (known(x) || LOAD.has(x.rule) && !/^Anschlüsse nicht/.test(x.missing ?? '')))
  const stages = ctx.parts.filter(f => darkStage(ctx, f) && bare(f) && untold(ctx, f)).map(f => f.ref), dark = [...ctx.parts.filter(f => darkSwitch(ctx, f) && (bare(f) || ctx.isIC(f))).map(f => f.ref), ...stages]
  // Belegt kleine Last: kein Leistungsteil. Nur bei kleiner Sperrspannung, am Netz ist auch wenig Strom gefährlich
  const light = new Set(list.filter(x => x.rule === 'derate-current' && !known(x) && !list.some(y => y.ref === x.ref && BLOCKS.has(y.rule) && (y.limit ?? 0) >= HIGH_RATING) && part.has(x.ref) && smallLoad(ctx, list, part.get(x.ref)!, x.limit) !== undefined).map(x => x.ref))
  const big = new Set(list.filter(x => LOAD.has(x.rule) && (x.unit === 'A' && (x.limit !== undefined ? x.limit >= POWER_AMPS : powerBody(part.get(x.ref))) || x.rule === 'derate-regulator')).map(x => x.ref).concat(dark).filter(r => !light.has(r))), isPower = (x: LimitCheck) => LOAD.has(x.rule) && big.has(x.ref)
  const weigh = (l: LimitCheck[]) => l.reduce((s, x) => s + (isPower(x) ? WEIGHT : 1), 0), checked = list.filter(known), total = list.length + unknown.length, share = total ? weigh(checked) / (weigh(list) + unknown.length + dark.length * (WEIGHT - 1)) : 1
  const gaps = list.filter(x => isPower(x) && !known(x)), open = [...new Set([...gaps.map(x => x.ref), ...dark])].sort(natural), by = new Map<string, Set<string>>()
  for (const x of gaps) { const k = x.missing ?? 'Angabe fehlt', s = by.get(k) ?? new Set(); s.add(x.ref); by.set(k, s) }
  if (dark.length) by.set('Typ und Grenzwerte nicht bekannt', new Set(dark))
  const missing = [...by].map(([what, r]) => ({ what, refs: [...r].sort(natural) })).sort((a, b) => b.refs.length - a.refs.length), pct = Math.min(share < 1 ? 99 : 100, Math.round(share * 100))
  const blind = unknown.length ? `; zu ${unknown.length} ${unknown.length === 1 ? 'Bauteil' : 'Bauteilen'} kennt BoardLab keine Grenzwerte: ${some(unknown.map(r => { const v = board.footprints.find(f => f.ref === r)?.value; return v ? `${r} (${v})` : r }))}` : ''
  const text = !total ? 'Keine Bauteile mit Grenzwerten, die sich prüfen ließen' : !checked.length ? `Kein Grenzwert der Bauteile geprüft${blind}` : `Grenzwerte der Bauteile zu ${pct} % geprüft (${checked.length} von ${total}, Leistungsteile dreifach gewichtet)${blind}${open.length ? `; ungeprüft sind ${open.length} von ${big.size} Leistungsteilen: ${missing.slice(0, 3).map(m => `${m.what} bei ${some(m.refs)}`).join('; ')}` : ''}`
  // Teile, an denen gar keine dieser Grenzen gerechnet ist; mit bekannter Sperrspannung ist ein Schalter für kleine Ströme immerhin angesehen
  const seenOnce = new Set(list.filter(x => isPower(x) && known(x)).map(x => x.ref)), never = open.filter(r => !seenOnce.has(r)), high = gaps.filter(x => BLOCKS.has(x.rule) && (x.limit ?? 0) >= HIGH_RATING)
  // Großer Schalter ohne bekannten Strom, fremder Leistungsschalter oder Endstufe ohne Angaben: Davon genügt einer
  const heavy = [...new Set(gaps.filter(x => x.rule === 'derate-current' && /^(Q|T|M)\d/i.test(x.ref) && strong(part.get(x.ref), x.limit)).map(x => x.ref)), ...stages, ...dark.filter(r => strong(part.get(r), undefined) && untold(ctx, part.get(r)!))]
  const unjudged = heavy.length > 0 || big.size >= OPEN_MIN && (never.length * 2 >= big.size || open.length * 2 > big.size && share < SHARE_MIN) || high.length > 0
  return {
    total, checked: checked.length, unknown, share, power: { total: big.size, open, missing }, text,
    topics: openTopics(list.filter(x => !known(x)).map(x => ({ ref: x.ref, what: x.what, missing: x.missing ?? 'Angabe fehlt', ...(isPower(x) ? { power: true } : {}) }))),
    ...(unjudged ? { unjudged: askFor(ctx, [...gaps, ...dark.flatMap(ref => ['Strom nicht eingetragen', 'Netzspannung nicht bekannt'].map(missing => ({ ref, missing })))]) } : {}),
    ...(unjudged || open.length >= OPEN_MIN && open.length * 2 >= big.size && share < SHARE_MIN ? { doubt: { key: 'Leistungsteile nicht geprüft', single: true as const, marks: Object.fromEntries(open.map(r => [r, 1])), text: `Leistungsteile nicht geprüft: ${text}. Ströme (set_net_rules) und Spannungen (set_net_voltage) eintragen, dann rechnet die Prüfung nach` } } : {})
  }
}
