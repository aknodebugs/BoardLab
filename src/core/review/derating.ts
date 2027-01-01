// Auslastung der Bauteile (Derating): Spannung, Strom und Leistung jedes Bauteils gegen seine Grenze, mit Reserve.
// Jede Prüfung nennt Wert, Grenze und Quelle und hat genau eines von drei Ergebnissen: in Ordnung, Reserve zu klein bzw. Grenze
// überschritten, oder nicht geprüft (Angabe fehlt). „Nicht geprüft" wird immer mitgezählt und nie als in Ordnung ausgegeben.
// Werte kommen aus den gemeinsamen Lesern (circuit/values.ts, parts/resolve.ts), Grenzen aus parts/db.ts, den Feldern des Bauteils oder
// einem hier genannten Datenblatt; der geforderte Anteil der Grenze (Profil) ist eine Entwurfsregel und als Richtwert gekennzeichnet.
import { ownSink, SINK_HINT, sinkLikely } from '../parts/heatsink'
import { fetConduction, rdsHot } from '../thermal/losses'
import { isPin, withProps } from '../model'
import type { Board, Footprint, Pad, Vec2 } from '../model'
import type { Input, Trust } from '../calc/basis'
import { netCurrents } from '../current/ampacity'
import { KICAD_CP } from '../pkgNames'
import { lcscOf, mpnOf } from '../export/jlc'
import { capOf, coilOf } from '../export/partNumber'
import { atGate, clashText, SUPPLY_PIN, withSheet } from '../datasheet/feed'
import { catalogLimits } from '../parts/catalog'
import { ratedVolts } from '../parts/capVolts'
import { classify, type PkgInfo } from '../packages'
import { partValue } from '../circuit/values'
import { findSeed, pinoutFor, seedOrigin as origin, withOwn, type PartData } from '../parts/db'
import { pinSupplies } from '../parts/corePins'
import { isRead, NOT_READ } from '../parts/origin'
import { openTopics } from './openTopics'
import { capRating, faradOf, libKey, ohmOf, resistorRating, type PartLibrary } from '../parts/resolve'
import { negativeRail, netLeaf, netRole } from '../netNames'
import { mainsOf } from '../safety/mains'
import { icLoad, PROTECT_RE, regRow, tvsModel, ZENER_RE } from '../sim/models'
import { caseSize, dielectricOf, isTantalMpn, mlccRetention, YAGEO_RC, type PhysFinding } from './physics'
import { channelByName, netVoltages, padRoles, regulatorNets, withNetNames, zenerVolts, type NetVoltage } from './voltages'

export type LimitState = 'ok' | 'warn' | 'error' | 'unknown'
export interface LimitCheck {
  rule: string
  ref: string; refs: string[]
  /** was geprüft wurde, z. B. „Spannung am Keramikkondensator" */
  what: string
  /** eigene Überschrift, wenn kein Zahlenvergleich vorliegt */
  title?: string
  state: LimitState
  /** Die Grenze ist ein Höchstwert oder ein Mindestwert */
  dir: 'max' | 'min'
  value?: number; limit?: number; unit: string
  /** geforderter Anteil der Grenze im Dauerbetrieb (0,8 = 20 % Reserve); bei Mindestwerten 1 */
  share: number
  /** Die Spannung ist ruhig und mit ihrem Höchstwert bekannt: Fehlt nur die empfohlene Reserve, genügt ein Hinweis */
  calm?: boolean
  inputs: Input[]
  detail: string
  todo?: string
  /** warum nicht geprüft – Sammelbegriff für die Übersicht, z. B. „Nennspannung fehlt" */
  missing?: string
  source: string
  at?: Vec2
}

/** Geforderte Anteile der Grenzwerte. Entwurfsregeln (Richtwerte), keine Bauteilgrenzen – je Projekt änderbar. */
export interface DeratingProfile {
  mlcc: number; elko: number; tantal: number; polymer: number
  /** Restkapazität eines Keramikkondensators unter Gleichspannung, unter der gewarnt wird */
  bias: number
  resV: number; resP: number
  /** Halbleiter: Sperrspannung, Dauerstrom, Gate-Spannung */
  semiV: number; semiI: number; gate: number
  /** Ausgangsstrom eines Reglers: Der Datenblattwert ist zugesichert, die Reserve deckt nur Lastspitzen */
  regI: number
  isat: number; contact: number; fuse: number
  /** Umgebungstemperatur am Bauteil, °C (Widerstände: ab 70 °C sinkt die zulässige Leistung) */
  ambient: number
}
export const DERATING: DeratingProfile = { mlcc: 0.8, elko: 0.8, tantal: 0.5, polymer: 0.8, bias: 0.5, resV: 0.8, resP: 0.5, semiV: 0.8, semiI: 0.8, gate: 0.9, regI: 0.9, isat: 0.8, contact: 0.8, fuse: 0.75, ambient: 40 }

/** Höchste Umgebungstemperatur, für die die Platine gebaut wird: aus dem Einsatzort im Auftrag, sonst der Standard. Alle Rechnungen nehmen dieselbe Zahl. */
export const ambientOf = (b: Board): number => b.design?.want?.find(w => w.key === 'ambient')?.v ?? +(b.design?.assumptions?.map(t => /(?:Schaltschrank|Fahrzeug)[^°]{0,24}?bis (\d{2}) °C/.exec(t)?.[1]).find(x => x) ?? DERATING.ambient)
export const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const sig = (v: number, d = 3) => String(+v.toPrecision(d)).replace('.', ',')
/** Wert mit passendem Vorsatz und Dezimalkomma */
export function show(v: number, unit: string): string {
  const a = Math.abs(v)
  if (unit === '%') return `${sig(v, 2)} %`
  if (!a) return `0 ${unit}`
  if (unit === 'Ω') return a >= 1e6 ? `${sig(v / 1e6)} MΩ` : a >= 1e3 ? `${sig(v / 1e3)} kΩ` : `${sig(v)} Ω`
  if (a >= 0.9995 || unit === 'V' && a >= 0.0995 || unit === 'A²s') return `${sig(v)} ${unit}`
  if (a >= 1e-3 && unit !== 'F') return `${sig(v * 1e3)} m${unit}`
  if (a >= 1e-6) return `${sig(v * 1e6)} µ${unit}`
  return `${sig(v * 1e9)} n${unit}`
}

// ---------------------------------------------------------------- gemeinsamer Blick auf die Platine
export interface LimitCtx {
  board: Board; volts: Map<number, NetVoltage>; prof: DeratingProfile
  parts: Footprint[]
  v(n: number): number | undefined
  gnd(n: number): boolean
  name(n: number): string
  on(n: number): { f: Footprint; pad: Pad }[]
  nets(f: Footprint): number[]
  far(f: Footprint, n: number): number[]
  pk(f: Footprint): PkgInfo
  roles(f: Footprint): Map<string, string>
  /** Datenblattwerte: eigene Bibliothek vor eingebauter Datenbank */
  data(f: Footprint): Partial<PartData> | undefined
  text(f: Footprint): string
  /** eingetragener Strom eines Netzes */
  amps(n: number): number | undefined
  isIC(f: Footprint): boolean
  /** Spannung eines Netzes, auch hinter einem Messwiderstand bis 1 Ω */
  near(n: number): number | undefined
  /** Netz ist ein Schaltknoten: seine Spannung springt, der Mittelwert taugt nicht für eine Spannungsdifferenz */
  sw(n: number): boolean
  /** negative Schiene: Spannung unter 0 V oder, solange keine bekannt ist, der Name (VEE, VN neben VP) */
  minus(n: number): boolean
}
export function limitCtx(raw: Board, o: { volts?: Map<number, NetVoltage>; lib?: PartLibrary; profile?: Partial<DeratingProfile> } = {}): LimitCtx {
  withProps(raw)
  const board = withNetNames(raw), volts = o.volts ?? netVoltages(board), parts = board.footprints.filter(f => f.ref && !f.dnp && f.pads.some(p => isPin(p) && p.net))
  const at = new Map<number, { f: Footprint; pad: Pad }[]>()
  for (const f of parts) for (const pad of f.pads) if (pad.net && isPin(pad)) { const l = at.get(pad.net); if (l) l.push({ f, pad }); else at.set(pad.net, [{ f, pad }]) }
  const pks = new Map<Footprint, PkgInfo>(), rl = new Map<Footprint, Map<string, string>>(), cur = netCurrents(board), leaves = new Set(board.nets.map(x => netLeaf(x ?? '')))
  const nets = (f: Footprint) => [...new Set(f.pads.filter(p => isPin(p) && p.net).map(p => p.net))]
  const v = (n: number) => n ? volts.get(n)?.v : undefined
  return {
    board, volts, parts, prof: { ...DERATING, ambient: ambientOf(raw), ...o.profile }, v,
    near: n => { const own = v(n); if (own !== undefined) return own; for (const { f } of at.get(n) ?? []) if (prefix(f) === 'R' && (ohmOf(f) ?? 9) <= 1) { const l = nets(f), w = l.length === 2 ? v(l[0] === n ? l[1] : l[0]) : undefined; if (w !== undefined) return w } return undefined },
    gnd: n => volts.get(n)?.v === 0,
    name: n => (board.nets[n] ?? '').replace(/^\//, ''),
    on: n => at.get(n) ?? [], nets, far: (f, n) => nets(f).filter(x => x !== n),
    pk: f => { let p = pks.get(f); if (!p) pks.set(f, p = classify(f)); return p },
    roles: f => { let r = rl.get(f); if (!r) rl.set(f, r = padRoles(board, f)); return r },
    data: f => { const k = catalogLimits(f), s = withSheet(f, findSeed(f.value, f.props.LibRef ?? '', f.lib.split(':').pop() ?? ''), k?.part), own = o.lib?.[libKey(f.value)], d = withOwn(s, own), more = k?.part && Object.fromEntries(Object.entries(k.part).filter(([x]) => (d as Record<string, unknown> | undefined)?.[x] === undefined))
      return more && Object.keys(more).length && (!d?.cls || !k!.part!.cls || d.cls === k!.part!.cls) ? { ...d, ...more, cat: Object.keys(more) as (keyof PartData)[], catCode: k!.code } : d },
    text: f => `${f.value} ${f.lib.split(':').pop() ?? ''} ${f.props.LibRef ?? ''} ${mpnOf(f.props)}`,
    amps: n => cur.get(n)?.current,
    isIC: f => /^(U|IC|VR)$/.test(prefix(f)),
    sw: n => volts.get(n)?.sources.some(s => s.kind === 'schaltknoten') ?? false,
    minus: n => { const u = volts.get(n)?.v; return u !== undefined ? u < 0 : n > 0 && negativeRail(board.nets[n] ?? '', x => leaves.has(x)) }
  }
}

/** Diese Netze und alle, die nur über Sicherung, Ferrit, Diode, Drossel, kleinen Widerstand oder Verpolschutz daran hängen: Keines davon hält eine Spitze auf der Leitung ab */
function throughSeries(c: LimitCtx, nets: number[]): number[] {
  const out = [...new Set(nets.filter(n => !c.gnd(n)))]
  for (let i = 0; i < out.length && out.length < 40; i++) for (const { f } of c.on(out[i])) {
    const p = prefix(f), l = c.nets(f), x = /^(Q|T)$/.test(p) && isFet(c, f) ? fetNets(c, f) : undefined
    const other = x?.sure ? [x.d, x.s] : l.length === 2 && (/^(F|FU|FB|L|D|CR|JP|SJ|NT)$/.test(p) || /^R/.test(p) && (ohmOf(f) ?? 1e9) <= 1) ? l : []
    if (other.includes(out[i])) for (const n of other) if (n !== undefined && n > 0 && !c.gnd(n) && !out.includes(n)) out.push(n)
  }
  return out
}
/** Kein Schaltknoten, keine Spule, kein Motor und keine Klemme am Teil, auch nicht hinter Sicherung oder Verpolschutz, und die Höchstspannung steht fest: Dann kommen keine Spitzen dazu, mit denen die Reserve rechnet */
export const calmNets = (c: LimitCtx, nets: number[]): boolean => nets.every(n => c.gnd(n) || !c.sw(n)) && throughSeries(c, nets).every(n => !c.on(n).some(q => /^(L|K|RL|RLY|M|J|P|CN|X[A-Z]?|TB|T|TR)$/.test(prefix(q.f)))) && nets.some(n => c.volts.get(n)?.sources.some(s => s.kind === 'vorgabe' || s.kind === 'regler' || s.kind === 'usb' || s.kind === 'batterie' || s.kind === 'weiter' || s.kind === 'diode'))
/** Zustand aus Wert, Grenze und gefordertem Anteil. Beruht die Grenze oder der Wert auf einer Schätzung, wird höchstens gewarnt. */
export function judgeMax(value: number, limit: number, share: number, soft = false): LimitState {
  const u = value / limit
  return u > 1.0005 ? soft ? 'warn' : 'error' : u > share + 5e-4 ? 'warn' : 'ok'
}
type Draft = Partial<LimitCheck> & Pick<LimitCheck, 'rule' | 'what' | 'unit' | 'source'>
/** Sammler: ergänzt die immer gleichen Felder */
export function collector(out: LimitCheck[]) {
  return (f: Footprint, d: Draft) => {
    const share = d.share ?? 1, dir = d.dir ?? 'max'
    const soft = (d.inputs ?? []).some(i => i.trust === 'geschaetzt')
    const state = d.state ?? (d.missing || d.value === undefined || d.limit === undefined ? 'unknown' : dir === 'max' ? judgeMax(d.value, d.limit, share, soft) : d.value >= d.limit * (1 - 1e-6) ? 'ok' : soft ? 'warn' : 'error')
    out.push({ ref: f.ref, refs: [f.ref], at: f.at, ...d, inputs: d.inputs ?? [], detail: d.detail ?? '', share, dir, state })
  }
}
const inp = (name: string, value: string, trust: Trust, x: Partial<Input> = {}): Input => ({ name, value, trust, ...x })
const NO_V = 'Netzspannung nicht bekannt', NO_I = 'Strom nicht eingetragen', NO_LIM = 'Grenzwert nicht bekannt'
const voltIn = (c: LimitCtx, n: number): Input => { const x = c.volts.get(n); return x ? inp(`Spannung ${c.name(n)}`, show(x.v, 'V'), x.derived ? 'gerechnet' : 'platine', { source: x.how, net: c.board.nets[n] }) : inp(`Spannung ${c.name(n)}`, '', 'fehlt', { net: c.board.nets[n], ask: `Welche Spannung führt ${c.name(n)}? Netz eindeutig benennen, z. B. „+5V".` }) }

/** Spannung zwischen zwei Netzen; tragen beide laut Namen dieselbe, zählt der Fall, dass eine Seite aus ist oder auf Masse gezogen wird */
export const between = (a: number, b: number) => { const d = Math.abs(a - b); return d < 0.05 ? Math.max(Math.abs(a), Math.abs(b)) : d }

// ---------------------------------------------------------------- Kondensatoren
export { orderedVolts, ratedVolts } from '../parts/capVolts'
export type CapKind = 'keramik' | 'elko' | 'tantal' | 'polymer' | 'folie'
export function capKind(c: LimitCtx, f: Footprint): CapKind {
  const t = `${f.value} ${f.lib} ${f.props.Description ?? ''}`, m = mpnOf(f.props).replace(/\s/g, ''), k = c.pk(f).kind
  const poly = /polymer|OS-?CON|POSCAP|SP-?CAP/i.test(t) || /^(T52\d|T53\d|T54\d|TCJ|TCM|TCQ|TCN|T55)/i.test(m)
  if (k === 'tantal' || /tantal|CP_Tantalum|CASE-[A-E]_/i.test(t) || isTantalMpn(m)) return poly ? 'polymer' : 'tantal'
  if (k === 'elecSMD' || k === 'elecTHT' || /(^|:)CP_|elko|electrolytic|CAP-SMD_BD/i.test(t)) return poly ? 'polymer' : 'elko'
  if (/film|folie|MKP|MKT|MKS|(^|[^A-Z0-9])[XY][12]([^A-Z0-9]|$)|C_Rect|C_Axial/i.test(t)) return 'folie'
  return 'keramik'
}
const CAP: Record<CapKind, { key: 'mlcc' | 'elko' | 'tantal' | 'polymer'; what: string; src: string }> = {
  keramik: { key: 'mlcc', what: 'Spannung am Keramikkondensator', src: 'Nennspannung = zulässige Dauerspannung (IEC 60384-21/-22); Reserve als Richtwert, weil Keramik der Klasse 2 dicht an der Nennspannung den größten Teil der Kapazität verliert' },
  folie: { key: 'mlcc', what: 'Spannung am Folienkondensator', src: 'Nennspannung = zulässige Dauerspannung (IEC 60384); Reserve als Richtwert' },
  elko: { key: 'elko', what: 'Spannung am Elko', src: 'Nennspannung = zulässige Dauerspannung einschließlich Welligkeit (IEC 60384-4); 20 % Reserve als Richtwert für Überschwingen und Netzteiltoleranz' },
  tantal: { key: 'tantal', what: 'Spannung am Tantalkondensator', src: 'KYOCERA AVX, „Voltage Derating Rules for Solid Tantalum and Niobium Capacitors": MnO2-Tantal in niederohmigen Schaltungen höchstens 50 % der Nennspannung' },
  polymer: { key: 'polymer', what: 'Spannung am Polymerkondensator', src: 'Richtwert 20 % Reserve; KEMET nennt für Polymer-Tantal 10 % bis 10 V Nennspannung, darüber 20 %' }
}
const biasCheck = (c: LimitCtx, f: Footprint, u: number, add: ReturnType<typeof collector>) => {
  const far = faradOf(f), d = dielectricOf(f), size = caseSize(f)
  if (!far || far < 1e-7 || d === 'C0G' || d === 'other') return
  const what = 'Restkapazität unter Gleichspannung', source = 'Richtwert-Modell für Klasse-2-Keramik (physics.ts, angepasst an Kennlinien von Murata und KYOCERA AVX); genau steht es in der Kennlinie des Herstellers'
  const r = size && mlccRetention(far, size, d ?? 'X5R', u)
  if (!r) { add(f, { rule: 'derate-bias', what, unit: '%', source, missing: 'Baugröße nicht erkannt' }); return }
  add(f, { rule: 'derate-bias', what, unit: '%', dir: 'min', value: r * 100, limit: c.prof.bias * 100, state: r >= c.prof.bias ? 'ok' : 'warn', source,
    inputs: [inp('Dielektrikum', d ?? 'X5R', d ? 'platine' : 'geschaetzt'), inp('Baugröße', size!, 'platine')],
    detail: `${show(far, 'F')} ${size} behält bei ${show(u, 'V')} etwa ${Math.round(r * 100)} %, wirksam also rund ${show(far * r, 'F')}.` })
}
/** Pluspol eines gepolten Kondensators: Pinname, sonst die Regel der KiCad-Bibliothek (Pad 1 = Plus), sonst nur vermutet */
export function plusPad(c: LimitCtx, f: Footprint): { pad: Pad; how: 'Pinname' | 'Bibliothek' | 'vermutet' } | undefined {
  const ps = f.pads.filter(p => isPin(p)), r = c.roles(f), is = (p: Pad, re: RegExp) => re.test(p.num) || re.test(r.get(p.num) ?? '')
  const plus = ps.filter(p => is(p, /^(\+|P\+?|POS|PLUS|ANODE|A)$/i)), minus = ps.filter(p => is(p, /^(-|N|NEG|MINUS|CATHODE|K|C)$/i))
  if (plus.length === 1) return { pad: plus[0], how: 'Pinname' }
  if (minus.length === 1 && ps.length === 2) return { pad: ps.find(p => p !== minus[0])!, how: 'Pinname' }
  const one = ps.find(p => p.num === '1'); if (!one) return undefined
  return { pad: one, how: KICAD_CP.test(f.lib) ? 'Bibliothek' : 'vermutet' }
}
/** Namen, die eine negative Schiene meinen können, solange weder ihr Wert noch die positive daneben bekannt ist */
const MAY_BE_NEG = /^(VN\d*|V-|VEE\d*|.*(NEG|MINUS).*|.*-)$/i
/** Namen, die immer eine Schiene über Masse meinen, auch neben einer negativen */
const SURE_POS = /^(\+(?!IN|OUT).*|V\+|[ADP]?V(CC|DD)\d*([_ .].*)?|V_?(MOT(OR)?|IN|BUS|BATT?|SYS|M|USB|SOLAR|PV|PP?|POS)\d*([_ .].*)?|(BATT?|AKKU)\+?|USB_?5V)$/i
function capacitors(c: LimitCtx, add: ReturnType<typeof collector>) {
  const below = c.board.nets.some((_, n) => n > 0 && c.minus(n) && c.on(n).length > 0)
  for (const f of c.parts) {
    if (!/^(C|CE|EC|TC|CP)$/.test(prefix(f))) continue
    const n = c.nets(f); if (n.length !== 2 || faradOf(f) === undefined && !ratedVolts(f)) continue
    const k = capKind(c, f), K = CAP[k], share = c.prof[K.key], va = c.v(n[0]), vb = c.v(n[1]), rule = `derate-${k === 'folie' ? 'keramik' : k}`
    if (n.every(c.gnd)) continue
    const rated = ratedVolts(f), known = va !== undefined && vb !== undefined && !n.some(x => c.sw(x)), u = known ? between(va!, vb!) : undefined
    const base = { rule, what: K.what, unit: 'V', source: K.src, share, inputs: [...n.map(x => voltIn(c, x)), rated ? inp('Nennspannung', show(rated.v, 'V'), 'platine', { source: rated.from, ref: f.ref }) : inp('Nennspannung', '', 'fehlt', { ref: f.ref, ask: `Welche Nennspannung hat ${f.ref}? In den Wert schreiben, z. B. „${f.value || '10 µF'} 25 V".` })] }
    if (u === undefined) add(f, { ...base, limit: rated?.v, missing: NO_V })
    else if (!rated) add(f, { ...base, value: u, missing: 'Nennspannung fehlt' })
    else {
      const need = u / share
      add(f, { ...base, value: u, limit: rated.v, detail: `An ${f.ref} (${f.value}) liegen ${show(u, 'V')} zwischen ${c.name(n[0])} und ${c.name(n[1])}, die Nennspannung ist ${show(rated.v, 'V')}. Empfohlen sind höchstens ${Math.round(share * 100)} %${k === 'tantal' ? ': MnO2-Tantal fällt bei Stromstößen mit Kurzschluss aus, oft mit Brand' : ''}.`, todo: `Typ ab ${show([4, 6.3, 10, 16, 25, 35, 50, 63, 80, 100, 160, 200, 250, 400, 450, 630, 1000].find(x => x >= need - 1e-6) ?? need, 'V')} Nennspannung nehmen.` })
    }
    if (k === 'keramik' && u) biasCheck(c, f, u, add)
    // Polung: nur bei gepolten Typen; ein Netz ohne bekannte Spannung bleibt offen, außer Plus liegt an Masse
    if ((k === 'elko' || k === 'tantal' || k === 'polymer') && !/bipolar|(^|[^A-Z])NP([^A-Z]|$)|non-?polar/i.test(`${f.value} ${f.lib}`)) {
      const p = plusPad(c, f), what = 'Polung', source = 'Gepolte Kondensatoren vertragen dauerhaft keine Gegenspannung (Elko kurzzeitig etwa 1 V, Tantal wenige Prozent der Nennspannung – Datenblatt)'
      const m = p && n.find(x => x !== p.pad.net), vp = p && c.v(p.pad.net), vm = m !== undefined ? c.v(m) : undefined
      // Eine Seite an Masse, die andere ohne bekannten Wert: Neben einer negativen Schiene liegt sie nur mit eindeutigem Namen (VMOT, VIN) sicher über Masse
      const side = (n: number) => c.minus(n) ? -Infinity : MAY_BE_NEG.test(c.name(n)) || below && !SURE_POS.test(c.name(n)) ? undefined : Infinity
      const d = vp !== undefined && vm !== undefined ? vp - vm : m === undefined ? undefined : vm === 0 ? side(p!.pad.net) : vp === 0 ? (x => x === undefined ? x : -x)(side(m)) : undefined
      if (!p || d === undefined || d === 0) { add(f, { rule: 'cap-polarity', what, unit: 'V', source, missing: p ? NO_V : 'Pluspol nicht erkennbar' }); continue }
      const at = `Plus (Pad ${p.pad.num}, ${p.how === 'Bibliothek' ? 'Pad 1 = Plus laut KiCad-Bibliothek' : p.how}) an ${c.name(p.pad.net)}${vp !== undefined ? ` (${show(vp, 'V')})` : ''}, Minus an ${c.name(m!)}${vm !== undefined ? ` (${show(vm, 'V')})` : ''}`
      if (d > 0) add(f, { rule: 'cap-polarity', what, unit: 'V', source, state: p.how === 'vermutet' ? 'unknown' : 'ok', missing: p.how === 'vermutet' ? 'Pluspol nicht gekennzeichnet' : undefined, value: Number.isFinite(d) ? d : undefined, limit: 0, dir: 'min', detail: at })
      else add(f, { rule: 'cap-polarity', what, unit: 'V', source, state: p.how === 'vermutet' || !Number.isFinite(d) ? 'warn' : 'error', value: Number.isFinite(d) ? d : undefined, limit: 0, dir: 'min', detail: `${at}.${p.how === 'vermutet' ? ' Der Pluspol ist im Footprint nicht benannt; am Bestückungsdruck prüfen.' : ''} Verpolte Elkos und Tantal werden heiß und können platzen oder brennen.`, todo: 'Anschlüsse tauschen.' })
    }
  }
}

// ---------------------------------------------------------------- Widerstände
/** Höchste Betriebs- und Überlastspannung sowie Leistung je Baugröße. Yageo RC_L, Datenblatt V.12 (02.08.2022), Tabelle 2. */
export const RES_V: Record<string, { u: number; over: number; p?: number }> = {
  '0201': { u: 25, over: 50, p: 1 / 20 }, '0402': { u: 50, over: 100 }, '0603': { u: 75, over: 150 }, '0805': { u: 150, over: 300 }, '1206': { u: 200, over: 400 },
  '1210': { u: 200, over: 500 }, '2010': { u: 200, over: 500, p: 0.75 }, '2512': { u: 200, over: 500, p: 1 }
}
const YAGEO = 'Yageo RC_L, Datenblatt V.12 (08/2022), Tabelle 2 (nachgelesen 2026-12-25)'
export const resSize = (f: Footprint): string | undefined => caseSize(f) ?? /(?:^|[^0-9])(2010|2512)(?![0-9])/.exec(`${f.lib.split(':').pop()} ${f.value} ${mpnOf(f.props)}`)?.[1]
/** Zulässige Leistung bei der Umgebungstemperatur t: bis 70 °C voll, linear auf 0 bei 155 °C (Yageo RC_L, Bild „Power derating") */
export const resPowerAt = (p: number, t: number) => p * Math.max(0, Math.min(1, (155 - t) / 85))
/**
 * Spannung über einem Widerstand. Ist ein Ende unbekannt und hängen dort genau zwei Widerstände, wird die Reihe weiterverfolgt und die
 * Gesamtspannung nach den Werten geteilt (Reihenschaltung). Netzspannung: Außenleiter–Neutral 253 V, zwischen Außenleitern 440 V.
 */
export function resistorVolts(c: LimitCtx, f: Footprint, hot: Map<number, { role: string }>): { u: number; how: string; mains: boolean } | undefined {
  const n = c.nets(f), own = ohmOf(f); if (n.length !== 2) return undefined
  const known = (x: number) => hot.has(x) && hot.get(x)!.role !== 'prim' || c.v(x) !== undefined && !c.sw(x)
  let sum = own ?? 0; const chain = [f.ref]
  const walk = (x: number): number | undefined => {
    let prev = f
    for (let i = 0; i < 12; i++) {
      if (known(x)) return x
      const l = c.on(x).filter(q => q.f !== prev && !/^(TP|MP|H)$/.test(prefix(q.f)))
      // Wicklung eines Spannungswandlers am Netz: gegen die Vorwiderstände vernachlässigbar, die Kette geht an seinem anderen Netzleiter weiter
      if (l.length === 1 && /^(T|TR|VT)$/.test(prefix(l[0].f)) && hot.has(x) && !isFet(c, l[0].f)) { const o = c.nets(l[0].f).filter(m => m !== x && hot.has(m) && hot.get(m)!.role !== 'prim'); if (o.length === 1) return o[0] }
      if (l.length !== 1 || prefix(l[0].f) !== 'R' || c.nets(l[0].f).length !== 2) return undefined
      const r = ohmOf(l[0].f); if (r === undefined || own === undefined) return undefined
      sum += r; chain.push(l[0].f.ref); prev = l[0].f; x = c.far(prev, x)[0]
    }
    return undefined
  }
  // Pull-up an einem Signal, das die Schienenspannung im Namen trägt („INT_3V3"): Es wird auf Masse gezogen, dann liegt die ganze Schiene an.
  // Weicht der Pegel im Namen ab (24 V über 1 kΩ an RELAIS_12V), sagt er nichts über den Widerstand
  const a = walk(n[0]), b = walk(n[1])
  if ((a === undefined) !== (b === undefined) && chain.length === 1 && sum >= 100) {
    const x = a ?? b!, o = n.find(k => k !== x)!, v = c.v(x) ?? 0, r = netRole(c.board.nets[o])
    if (v > 0 && r.role === 'signal' && r.volts !== undefined && Math.abs(r.volts - v) < 0.05) return { u: v, mains: false, how: `${c.name(x)} – ${c.name(o)}, auf Masse gezogen: ${show(v, 'V')}` }
  }
  if (a === undefined || b === undefined || a === b) return undefined
  const ha = hot.get(a)?.role, hb = hot.get(b)?.role, share = chain.length > 1 ? own! / sum : 1
  let u: number, mains = false
  if (ha || hb) {
    if (ha === 'prim' || hb === 'prim') return undefined
    const line = (r?: string) => !!r && r !== 'N'
    if (!line(ha) && !line(hb)) return undefined
    u = line(ha) && line(hb) && ha !== hb ? 440 : 253; mains = true
  } else {
    u = Math.abs(c.v(a)! - c.v(b)!)
    // Widerstand zwischen gleich hohen Schienen: Eine davon kann auf Masse liegen. Messwiderstände bleiben offen.
    if (u < 0.05) { if (sum < 100) return undefined; u = between(c.v(a)!, c.v(b)!) }
  }
  return { u: u * share, mains, how: `${c.name(a)} – ${c.name(b)}: ${show(u, 'V')}${mains ? ' (Netzspannung + 10 %, Effektivwert)' : ''}${chain.length > 1 ? `, Anteil ${sig(share * 100)} % der Reihe ${chain.join(' + ')}` : ''}` }
}
/** Nennleistung eines Widerstands bei der Umgebungstemperatur (W): Wert, Katalog, Baugröße; undefined = nicht bekannt */
export function resWatts(c: LimitCtx, f: Footprint): { w: number; from: string } | undefined {
  const size = resSize(f), kat = catalogLimits(f), own = /\d\s*m?W\b|\d\/\d\s*W/i.test(f.value), pn = size && (YAGEO_RC[size as keyof typeof YAGEO_RC]?.p ?? RES_V[size]?.p), w = own ? resistorRating(f, c.pk(f)) : kat?.watts ?? pn
  return w ? { w: resPowerAt(w, c.prof.ambient), from: own ? 'aus dem Wert' : kat?.watts ? `aus Katalog (${kat.code})` : `Baugröße ${size}` } : undefined
}
function resistors(c: LimitCtx, add: ReturnType<typeof collector>) {
  const hot = mainsOf(c.board).hot
  for (const f of c.parts) {
    if (prefix(f) !== 'R') continue
    const r = ohmOf(f), n = c.nets(f); if (r === undefined || r < 0.05 || n.length !== 2) continue
    const size = resSize(f), kat = catalogLimits(f), tab = size ? RES_V[size] : undefined, lim = tab && kat?.volts ? { ...tab, u: kat.volts, over: Math.max(tab.over, kat.volts) } : tab, x = resistorVolts(c, f, hot)
    const V = { rule: 'derate-rvolt', what: 'Spannung am Widerstand', unit: 'V', share: c.prof.resV, source: kat?.volts ? `Betriebsspannung aus Katalog (${kat.code}); bei Netzspannung zählt der Effektivwert.` : `${YAGEO}: höchste Betriebsspannung je Baugröße; bei Netzspannung zählt der Effektivwert. Hochspannungstypen vertragen mehr.` }
    const pn = size && (YAGEO_RC[size as keyof typeof YAGEO_RC]?.p ?? RES_V[size]?.p), own = /\d\s*m?W\b|\d\/\d\s*W/i.test(f.value), thru = f.pads.some(p => p.type === 'thru')
    const rated = own ? resistorRating(f, c.pk(f)) : kat?.watts ?? (thru ? resistorRating(f, c.pk(f)) : pn || undefined), allowed = rated && resPowerAt(rated, c.prof.ambient)
    const P = { rule: 'derate-rpower', what: 'Leistung am Widerstand', unit: 'W', share: c.prof.resP, source: `${own ? 'Nennleistung aus dem Wert' : kat?.watts ? `Nennleistung aus Katalog (${kat.code})` : thru ? 'Nennleistung nach Bauform (Richtwert)' : `${YAGEO}: Nennleistung bis 70 °C, linear auf 0 bei 155 °C`}; Auslastung höchstens ${Math.round(c.prof.resP * 100)} % (Richtwert, NASA EEE-INST-002)` }
    // Impuls: Widerstand lädt einen Kondensator nach Masse (Einschaltstrombegrenzung, RC-Glied an einer Versorgung)
    for (const [src, cn] of [[n[0], n[1]], [n[1], n[0]]]) {
      const us = c.v(src); if (!us || us <= 0 || c.volts.get(cn)?.sources.some(s => !['weiter', 'teiler', 'name'].includes(s.kind))) continue
      const far = c.on(cn).filter(q => /^C/.test(prefix(q.f)) && c.far(q.f, cn).some(c.gnd)).reduce((s, q) => s + (faradOf(q.f) ?? 0), 0)
      if (far < 1e-6 || !allowed) continue
      const pk = us * us / r, over = 6.25 * allowed, tau = r * far
      if (pk <= allowed) continue
      add(f, { rule: 'derate-rpulse', what: 'Ladeimpuls am Widerstand', unit: 'W', value: pk, limit: over, state: pk <= over ? 'ok' : 'unknown', missing: pk <= over ? undefined : 'Impulskennlinie des Widerstands nötig',
        detail: `Beim Einschalten lädt ${f.ref} ${show(far, 'F')} auf ${show(us, 'V')}: Spitze ${show(pk, 'W')}, Zeitkonstante ${show(tau, 's')}, Energie ${show(0.5 * far * us * us, 'J')}. Sicher abgedeckt ist nur die Kurzzeitüberlast (${show(over, 'W')} für 5 s).`,
        source: `${YAGEO} und Prüfung „Short time overload" (IEC 60115-1, 8.1): 2,5-fache Nennspannung für 5 s = 6,25-fache Leistung` })
      break
    }
    // Strom durch einen Messwiderstand: nur, wenn beide Seiten einen eingetragenen Strom haben
    const ia = c.amps(n[0]), ib = c.amps(n[1]), i = ia !== undefined && ib !== undefined ? Math.min(ia, ib) : undefined
    if (!x && i === undefined) { add(f, { ...V, limit: lim?.u, missing: NO_V }); add(f, { ...P, limit: allowed, missing: NO_V }); continue }
    if (x) {
      if (!lim) add(f, { ...V, value: x.u, missing: 'Baugröße nicht erkannt' })
      else add(f, { ...V, value: x.u, limit: lim.u, inputs: [inp('Spannung', show(x.u, 'V'), 'gerechnet', { source: x.how })], detail: `${x.how}. Ein Widerstand der Größe ${size} ist für höchstens ${show(lim.u, 'V')} Dauerspannung gebaut, unabhängig von der Leistung${x.mains ? '. Bei Stoßspannungen aus dem Netz schlägt er sonst über' : ''}.`, todo: x.mains ? 'Zwei bis drei gleiche Widerstände in Reihe schalten (auch wegen Einzelfehler) oder eine größere Bauform nehmen.' : 'Größere Bauform oder mehrere Widerstände in Reihe.' })
    }
    const p = x ? x.u * x.u / r : i! * i! * r
    if (!allowed) add(f, { ...P, value: p, missing: 'Baugröße nicht erkannt' })
    else add(f, { ...P, value: p, limit: allowed, detail: `${x ? `${x.how}, P = U²/R` : `${show(i!, 'A')} durch ${show(r, 'Ω')}, P = I²·R`} = ${show(p, 'W')}. Zulässig sind ${show(allowed, 'W')} bei ${sig(c.prof.ambient)} °C Umgebung${size ? ` (${size})` : ''}.`, todo: 'Größere Bauform, höherer Widerstandswert oder auf mehrere Widerstände aufteilen.' })
  }
}

// ---------------------------------------------------------------- Halbleiter
/** Höchste Gate-Source-Spannung (Betrag) des Erstherstellers. Nachbauten weichen ab. */
export const VGS_MAX: Record<string, number> = {
  'IRF4905': 20, 'IRF9540N': 20, 'IRF5305': 20, 'IRFZ44N': 20, 'IRLZ44N': 16, 'IRLZ34N': 16, 'IRF540N': 20, 'IRF3205': 20, 'IRLB8721': 20, 'IRLR7843': 20, 'AO3400': 12, 'AO3401': 12,
  'SI2302': 8, '2N7002': 20, 'BSS138': 20, '2N7000': 20, 'BS170': 20, 'IRF520N': 20, 'IRF640N': 20, 'IRF740': 20, 'IRF840': 20, 'IRF3710': 20, 'IRF1404': 20, 'IRF1405': 20, 'IRLB3034': 20,
  'IRFB4110': 20, 'IRFP250N': 20, 'IRFP260N': 20, 'STP55NF06': 20, 'IRLML6344': 12, 'IRLML2502': 12, 'IRLML6402': 12, 'SI2301': 8, 'AO3407': 20, 'AO4407': 25, 'DMG2305UX': 8, 'BSS84': 20,
  'SUD50P04-08': 20, 'SQD50P06-15L': 20, 'SQD50P08-25L': 20, 'AO3422': 12, 'SSM3K2615R': 20, 'IRLR3636': 16, 'AON7423': 8
}
/** Diese Gate-Grenzen sind nicht im Datenblatt nachgelesen, auch wenn andere Werte des Typs es sind */
const VGS_SOFT = new Set(['AO3422', 'AON7423'])
const FET_RE = /MOSFET|N-?MOS|P-?MOS|[NP]-?FET|^(AO[DN]?\d|IRF|IRL|CSD\d|BSS|BSC|BSZ|DM[GNP]\d|FD[NSVB]\d|NTR|N[TV]MFS|NTD\d|PSMN|IP[DBPT]\d|2N700|STP|FQP|SI[0-9RSHZ]\d|SU[DMPBV]\d|SQ[A-Z0-9]\d|BUK|PMV|NVM|HY\d|NCE|TPH|TPN)/i
const BJT_RE = /NPN|PNP|^(BC\d|MMBT|MMSS|2N[2-6]\d{3}|S[S]?8[05]50|BCX|BD\d|TIP|FMMT|KSC|SBC)/i
export const isFet = (c: LimitCtx, f: Footprint) => { const d = c.data(f); return d?.cls ? d.cls === 'mosfet' : /^(Q|T|M)$/.test(prefix(f)) && !BJT_RE.test(f.value) && (FET_RE.test(f.value) || [...c.roles(f).values()].some(x => /^(G|GATE)$/.test(x))) }
export const fetChannel = (c: LimitCtx, f: Footprint): 'N' | 'P' | undefined => c.data(f)?.channel ?? channelByName(f)
/** Gate, Drain, Source als Netze: Pinnamen, sonst die übliche Belegung der Bauform (SOT-23: G S D, TO-220/DPAK: G D S, SO-8/PowerSO-8: S S S G D D D D) */
export function fetNets(c: LimitCtx, f: Footprint): { g?: number; d?: number; s?: number; sure: boolean } {
  const r = c.roles(f), ps = f.pads.filter(p => isPin(p) && p.net), by = (re: RegExp) => ps.find(p => re.test(r.get(p.num) || p.num.toUpperCase()))?.net
  const x = { g: by(/^(G|GATE)$/), d: by(/^(D\d?|DRAIN|TAB)$/), s: by(/^(S\d?|SOURCE)$/) }
  if (x.g && x.d && x.s) return { ...x, sure: true }
  // Symbol mit bloßen Nummern als Pinnamen: Belegung der Bauteildatenbank vor der üblichen der Bauform (2N7000: S G D, BS170: D G S)
  const tab = f.pads.every(p => { const n = r.get(p.num) ?? ''; return !n || n === p.num || /^\d+$/.test(n) }) ? pinoutFor(c.data(f) as PartData | undefined, f.lib.split(':').pop() ?? '')?.pins : undefined
  if (tab) {
    const of = (k: string) => { const l = [...new Set(ps.filter(p => tab[+p.num - 1] === k).map(p => p.net))]; return l.length === 1 ? l[0] : undefined }, y = { g: of('G'), d: of('D'), s: of('S') }
    if (y.g && y.d && y.s) return { ...y, sure: true }
  }
  const at = (...n: number[]) => { const l = [...new Set(ps.filter(p => n.includes(+p.num)).map(p => p.net))]; return l.length === 1 ? l[0] : undefined }, k = c.pk(f).kind, nums = new Set(ps.map(p => p.num)).size
  if (k === 'gullwing' && nums === 3) return { g: at(1), s: at(2), d: at(3), sure: false }
  if (k === 'dpak' || k === 'to220') return { g: at(1), d: at(2) ?? at(4), s: at(3), sure: false }
  if (nums >= 8 && at(1, 2, 3) && at(5, 6, 7, 8)) return { s: at(1, 2, 3), g: at(4), d: at(5, 6, 7, 8), sure: false }
  return { sure: false }
}
/** Größte Spannung, die im gesperrten Zustand am Netz ansteht: eigene Spannung, sonst die einer Schiene hinter der Last (Spule, Widerstand, Diode, LED, Stecker) */
function offVolts(c: LimitCtx, n: number, self: Footprint): { v: number; how: string } | undefined {
  const own = c.near(n); if (own !== undefined) return { v: own, how: `${c.name(n)} ${show(own, 'V')}` }
  let best: { v: number; how: string } | undefined
  for (const q of c.on(n)) {
    if (q.f === self || c.isIC(q.f) || /^(C|TP|H)$/.test(prefix(q.f)) || isFet(c, q.f)) continue
    for (const m of c.nets(q.f)) { const v = c.v(m); if (m !== n && v !== undefined && v > (best?.v ?? 0)) best = { v, how: `über ${q.f.ref} an ${c.name(m)} (${show(v, 'V')})` } }
  }
  return best
}
/** Schiene, die nur aus Vorwiderstand und Z-Diode nach Masse entsteht: Diode, speisende Widerstände, höchste Spannung an ihr und davor */
export function zenerRail(c: LimitCtx, n: number, rail: (n: number) => number | undefined = m => c.sw(m) ? undefined : c.v(m) || undefined): { z: Footprint; from: { f: Footprint; ohm: number | undefined; to: number }[]; v: number; top: number } | undefined {
  if (!n || c.v(n) !== undefined || c.gnd(n)) return undefined
  const two = c.on(n).map(q => q.f).filter((q, i, l) => l.indexOf(q) === i && c.nets(q).length === 2)
  const z = two.find(q => /^(D|ZD|DZ)$/.test(prefix(q)) && c.nets(q).some(c.gnd) && !tvsLimits(q) && zenerVolts(q)), from = two.filter(q => /^(R|RN)$/.test(prefix(q))).map(f => ({ f, ohm: ohmOf(f), to: c.far(f, n)[0] })).filter(r => rail(r.to) !== undefined); if (!z || !from.length) return undefined
  const top = Math.max(...from.map(r => rail(r.to)!)); return { z, from, v: Math.min(zenerVolts(z)!, top), top }
}
/** Zweifach- und Vierfachkomparatoren mit offenem Kollektor (TI SLCS005, SLCS006) */
const OPEN_OUT = /(?<![A-Z0-9])LM(?:[123]39|[123]93|290[13])(?!\d)/i
/** Ausgänge eines solchen Komparators nach den Pintabellen von TI; undefined = Gehäuse mit unbekannter Belegung (TO-99, LCCC …) */
export function openOuts(f: Footprint): readonly string[] | undefined {
  const m = OPEN_OUT.exec(f.value + ' ' + mpnOf(f.props)); if (!m || /(?<![A-Z0-9])TO-?(?:5|99|100)(?!\d)|LCCC|BGA/i.test(f.lib)) return undefined
  const have = f.pads.map(p => p.num), nums = have.filter(x => /^\d+$/.test(x)).map(Number), top = Math.max(0, ...nums)
  // Höchstens ein Anschluss mehr (Wärmepad). Teile mit nur den benutzten Pads zählen, wenn die Bauform eindeutig ist
  const full = (n: number) => top <= n + 1 && new Set(nums.filter(x => x <= n)).size === n
  if (!/(?:39|2901)$/.test(m[0])) return nums.length && top <= 9 && !have.some(x => /^[A-H]\d$/i.test(x)) ? ['1', '7'] : undefined
  return full(16) ? ['13', '14', '15', '16'] : full(14) || nums.length && top <= 15 && /(?:SO(?:IC|P)?|DIP)[-_]?14(?!\d)/i.test(f.lib) ? ['1', '2', '13', '14'] : undefined
}
/** Betragsmäßig größte Gate-Source-Spannung aus der Beschaltung; undefined, wenn sie sich nicht sicher ergibt */
export function gateVolts(c: LimitCtx, f: Footprint, g: number, s: number, ch: 'N' | 'P' | undefined): { u: number; how: string } | undefined {
  const vs = c.near(s), vg = c.v(g), res = c.on(g).filter(q => prefix(q.f) === 'R').map(q => ({ f: q.f, r: ohmOf(q.f), to: c.far(q.f, g)[0] }))
  const zen = c.on(g).map(q => q.f).find(z => /^(D|ZD|DZ)$/.test(prefix(z)) && c.nets(z).includes(s) && (isZener(z) || zenerVolts(z) !== undefined))
  const clamp = (x: { u: number; how: string }) => { const z = zen && zenerVolts(zen); return z && z < x.u ? { u: z, how: `${zen!.ref} begrenzt auf ${show(z, 'V')}` } : x }
  if (vg !== undefined && vs !== undefined && !c.sw(s)) return clamp({ u: Math.abs(vg - vs), how: `Gate ${c.name(g)} ${show(vg, 'V')}, Source ${c.name(s)} ${show(vs, 'V')}` })
  if (vs === undefined) return undefined
  const around = [...new Set([g, ...res.map(x => x.to)])].filter(n => n && n !== s && c.v(n) === undefined)
  /** Widerstände zu einer negativen Schiene, am Gate oder vor dem Gatewiderstand */
  const down = around.flatMap(n => c.on(n).filter(q => prefix(q.f) === 'R' && (c.v(c.far(q.f, n)[0]) ?? 0) < 0).map(q => q.f)), below = down.length > 0
  if (ch === 'P' && vs > 0) {
    // Ein Widerstand an eine negative Schiene vergrößert die Spannung; wie weit, sagt diese Rechnung nicht
    if (below) return undefined
    // Wer zieht das Gate nach unten: Masse, ein Transistor nach Masse oder ein Baustein – direkt oder über einen Widerstand
    const pulls = (n: number) => c.gnd(n) || c.v(n) === undefined && c.on(n).some(q => q.f !== f && (c.isIC(q.f) || /^(Q|T|SW|S|BTN)$/.test(prefix(q.f)) && c.nets(q.f).some(c.gnd)))
    // Alle Wege nach unten können zugleich ziehen: Sie liegen parallel. Ein unlesbarer könnte der stärkste sein
    const ways = pulls(g) ? [] : res.filter(x => x.to !== s && pulls(x.to)), up = res.filter(x => x.to === s || !pulls(x.to) && c.v(x.to) === vs)
    // Was sonst noch am Gate hängt (Diode, Stecker, Widerstand zu einem unbekannten Netz), könnte stärker nach unten ziehen
    if (!pulls(g) && (res.some(x => !ways.includes(x) && !up.includes(x)) || c.on(g).some(q => q.f !== f && !/^(R|C|TP|H)$/.test(prefix(q.f)) && !c.nets(q.f).includes(s) && c.roles(q.f).get(q.pad.num) !== 'G'))) return undefined
    if (!pulls(g) && !ways.length || ways.some(x => x.r === undefined)) return undefined
    const together = (l: typeof res) => l.some(x => x.r === 0) ? 0 : 1 / l.reduce((a, x) => a + 1 / x.r!, 0)
    // Ohne lesbaren Widerstand zur Source zählt die volle Spannung
    const rgs = up.length && up.every(x => x.r !== undefined) ? together(up) : undefined, path = { r: ways.length ? together(ways) : 0, ref: ways.map(x => x.f.ref).join(', ') }
    if (rgs === 0 && !path.r) return undefined
    const u = rgs !== undefined ? vs * rgs / (rgs + path.r) : vs
    return clamp({ u, how: `Source an ${c.name(s)} (${show(vs, 'V')}), Gate wird ${path.ref ? `über ${path.ref} ` : ''}nach Masse gezogen${rgs && path.r ? `, Teiler ${show(rgs, 'Ω')} / ${show(path.r, 'Ω')}` : ''}` })
  }
  if (ch === 'N' && vs === 0) {
    const near = around, open = (f: Footprint) => OPEN_OUT.test(f.value + ' ' + mpnOf(f.props))
    // Komparator mit offenem Kollektor: Er treibt nur an seinen Ausgängen. Hängt er mit einem Eingang am Gate, misst er bloß
    const pulls = (n: number) => c.on(n).filter(q => c.isIC(q.f) && !!openOuts(q.f)?.includes(q.pad.num)).map(q => q.f)
    const outs = near.filter(n => pulls(n).length), push = (n: number) => c.on(n).some(q => c.isIC(q.f) && !open(q.f))
    // Belegung unbekannt: Er könnte treiben. Tut es ein anderer Baustein, zählt der
    if (!near.some(push) && near.some(n => c.on(n).some(q => c.isIC(q.f) && open(q.f) && !openOuts(q.f)))) return undefined
    const from = [...new Set(near.flatMap(n => c.on(n).filter(q => c.isIC(q.f) && (!open(q.f) || pulls(n).includes(q.f))).map(q => q.f)))]
    if (!from.length) return undefined
    const rails = [...new Set(from.flatMap(u => pinSupplies(c.board, u, c.nets(u))).map(n => c.v(n) ?? zenerRail(c, n)?.v).filter((x): x is number => x !== undefined && x > 0))]
    // Eine negative Versorgung am Treiber zieht das Gate unter die Source: Dann sagt die positive Schiene allein nichts
    if (from.some(u => c.nets(u).some(n => (c.v(n) ?? 0) < 0))) return undefined
    if (outs.length && ![g, ...outs].some(push)) {
      // Er zieht nur nach Masse, High kommt allein von den Widerständen, am Gate oder vor dem Gatewiderstand
      const all = (n: number, but?: Footprint) => c.on(n).filter(q => prefix(q.f) === 'R' && q.f !== but).map(q => ({ f: q.f, r: ohmOf(q.f), to: c.far(q.f, n)[0] }))
      const o = outs.includes(g) ? undefined : res.find(x => outs.includes(x.to)), atG = res.filter(x => x !== o), atO = o ? all(o.to, o.f) : [], side = [...atG, ...atO], known = [...side, ...(o ? [o] : [])].every(x => x.r !== undefined)
      const ups = [...side, ...outs.filter(n => n !== g && n !== o?.to).flatMap(n => all(n))].filter(x => (c.v(x.to) ?? 0) > 0); if (!ups.length) return undefined
      // Zieht ein Widerstand zu einer negativen Schiene, wäre die höchste Schiene keine Obergrenze mehr: nur mit lauter bekannten Netzen rechnen
      if (below && (down.some(f => !side.some(x => x.f === f)) || outs.length > 1 || !known || side.some(x => !c.gnd(x.to) && c.v(x.to) === undefined))) return undefined
      // Eine 0-Ω-Brücke zählt als 1 mΩ. Unbekannte Netze (Rückführung zum Eingang, Messung) zählen mit der höchsten Schiene: lieber zu hoch als übersehen
      const top = Math.max(...ups.map(x => c.v(x.to)!), ...rails), ohm = (x: typeof res[number]) => x.r || 1e-3, at = (l: typeof res) => l.reduce((a, x) => ({ g: a.g + 1 / ohm(x), i: a.i + (c.gnd(x.to) ? 0 : c.v(x.to) ?? top) / ohm(x) }), { g: 0, i: 0 }), G = at(atG), O = at(atO)
      // Ersatzquelle vor dem Gatewiderstand: Sie wirkt über ihren eigenen Widerstand und den Gatewiderstand
      const k = o && O.g ? 1 / (1 / O.g + ohm(o)) : 0, high = (G.i + (k ? k * O.i / O.g : 0)) / (G.g + k), low = o ? G.i / (G.g + 1 / ohm(o)) : 0, u = Math.abs(low) > Math.abs(high) ? low : high, sure = outs.length === 1 && known && Number.isFinite(u)
      const ref = pulls(outs[0])[0].ref, by = ups.map(x => x.f.ref).join(', ')
      return clamp(sure ? { u: Math.abs(u), how: `${ref} hat einen offenen Ausgang; Gate über ${by} ${u === high ? 'hochgezogen' : 'beschaltet, bei leitendem Ausgang'}, im Teiler ${show(u, 'V')}` } : { u: top, how: `${ref} hat einen offenen Ausgang; Gate über ${by} hochgezogen, höchstens ${show(top, 'V')}` })
    }
    if (below) return undefined
    // Mehrere Versorgungen am Treiber: Es ist nicht zu erkennen, welche das Gate speist
    if (!rails.length || rails.length > 1 && Math.max(...rails) > 1.2 * Math.min(...rails)) return undefined
    return clamp({ u: Math.max(...rails), how: `Gate von ${from[0].ref} an ${show(Math.max(...rails), 'V')} getrieben` })
  }
  return undefined
}
/**
 * Gate-Spannung, mit der der Transistor sicher angesteuert wird (V), für die Wahl der Rds(on)-Zeile; undefined = nicht bekannt. Zehn Prozent weniger als
 * gerechnet: Treiber geben nicht die volle Versorgung ab, und Versorgungen haben Toleranz. Ein Höchstwert („höchstens …“) belegt keine Ansteuerung,
 * und unter 1 V ist der Transistor aus (Umschaltung zweier Quellen): Womit er eingeschaltet wird, steht damit nicht fest.
 */
export function driveVolts(c: LimitCtx, f: Footprint, x = fetNets(c, f), ch = fetChannel(c, f)): number | undefined {
  // Unbekannter Kanal mit der Source an Masse: Ein P-Kanal-Typ läge dort verkehrt
  const g = x.g && x.s ? gateVolts(c, f, x.g, x.s, ch ?? (c.near(x.s) === 0 ? 'N' : undefined)) : undefined; return g && g.u > 1 && !/höchstens/.test(g.how) ? 0.9 * g.u : undefined
}
/** Sperrspannung und Strom aus dem Bezeichnungsschlüssel üblicher Schottky-Dioden (SS34 = 3 A/40 V, SS210 = 2 A/100 V, 1N5817–19/B5817–19W = 1 A) */
const SCHOTTKY_V = new Set([20, 25, 30, 35, 40, 45, 50, 60, 80, 90, 100, 120, 150, 170, 200]), SCHOTTKY_I = new Set([1, 2, 3, 5, 6, 7, 8, 10, 12, 15, 16, 20, 25, 30, 40, 60])
export function diodeLimits(c: LimitCtx, f: Footprint): { vr?: number; i?: number; from: string; trust: Trust } | undefined {
  const d = c.data(f), key = d?.cls === 'diode' && !d.sheet ? undefined : diodeKey(f)
  // Das Blatt nennt oft nur eine der beiden Grenzen; die andere darf weiter aus der Bezeichnung kommen
  if (d?.sheet && d.cls === 'diode' && key && (d.vrrm === undefined || d.ifMax === undefined)) { const have = (['vrrm', 'ifMax'] as const).filter(k => d[k] !== undefined), o = have.length ? origin(d, ...have) : undefined; return { vr: d.vrrm ?? key.vr, i: d.ifMax ?? key.i, from: [o?.source, key.from].filter(Boolean).join('; '), trust: key.trust } }
  if (d?.cls === 'diode') { const k = d.sheet ? (['vrrm', 'ifMax'] as const).filter(k => d[k] !== undefined) : ['vrrm', 'ifMax'] as const, o = k.length ? origin(d, ...k) : { source: 'Datenblatt nötig', trust: 'fehlt' as const }; return { vr: d.vrrm, i: d.ifMax, from: o.source, trust: o.trust } }
  return key
}
/** Sperrspannung und Strom allein aus dem Bezeichnungsschlüssel */
function diodeKey(f: Footprint): { vr?: number; i?: number; from: string; trust: Trust } | undefined {
  const t = f.value.toUpperCase(); let m = /^S[SK](\d)(\d{1,2})(?!\d)/.exec(t); if (m) return { vr: +m[2] * 10, i: +m[1], from: 'Bezeichnungsschlüssel SSxy: x A, y · 10 V', trust: 'richtwert' }
  // Leistungs-Schottkydioden: Strom und Spannung stehen als Zahlenpaar im Namen (STPS30H60CT, STPS2045, MBR30100CT, SB560)
  if ((m = /^(?:STPS|MBR[A-Z]{0,2}|SBR?|SR)(\d{3,5}|\d{1,2}[A-Z]{1,2}\d{2,3})(?!\d)/.exec(t))) {
    const l = /^(\d+)[A-Z]+(\d+)$/.exec(m[1]), pair = l ? [[l[1], l[2]]] : [1, 2].map(n => [m![1].slice(0, n), m![1].slice(n)]), hit = pair.find(([i, v]) => !v.startsWith('0') && SCHOTTKY_V.has(+v) && (l || i.startsWith('0') || SCHOTTKY_I.has(+i)))
    if (hit) return { vr: +hit[1], i: hit[0].length === 2 && hit[0][0] === '0' ? +hit[0][1] / 10 : +hit[0], from: `Bezeichnungsschlüssel ${m[0]}: ${hit[0]} A, ${hit[1]} V`, trust: 'richtwert' }
  }
  m = /(?:B|1N)58(17|18|19)/.exec(t); return m ? { vr: { '17': 20, '18': 30, '19': 40 }[m[1]], i: 1, from: 'Reihe 1N5817–1N5819', trust: 'richtwert' } : undefined
}
const isLed = (c: LimitCtx, f: Footprint) => /^LED/.test(prefix(f)) || /led/i.test(c.pk(f).kind) || /LED/i.test(f.lib)
const isZener = (f: Footprint) => ZENER_RE.test(f.value) || /zener/i.test(f.lib.split(':').pop() ?? '')
/** Sperrspannung VRWM einer Schutzdiode aus der Typbezeichnung und kleinste Durchbruchspannung */
export function tvsLimits(f: Footprint): { vwm: number; vbr: number; model?: ReturnType<typeof tvsModel> } | undefined {
  const t = `${f.value} ${mpnOf(f.props)}`.toUpperCase().replace(/,/g, '.'), model = tvsModel(t)
  let m = /(?:SMF|SMAJ|SMBJ|SMCJ|SMDJ)(\d+(?:\.\d+)?)/.exec(t), v = m ? +m[1] : undefined
  if (v === undefined && (m = /(?:P4SMA|P6SMB|P6KE|1\.5KE)(\d+(?:\.\d+)?)/.exec(t))) v = 0.855 * +m[1]
  if (v === undefined && (m = /PESD(\d{1,2})V(\d)/.exec(t))) v = +`${m[1]}.${m[2]}`
  if (v === undefined && (m = /TVS\D{0,3}(\d+(?:\.\d+)?)\s*V/.exec(t))) v = +m[1]
  return v ? { vwm: v, vbr: model?.par.Vbr.min ?? 1.11 * v, model } : undefined
}
/** Strom durch ein Bauteil: kleinster eingetragener Strom seiner Netze ohne Masse; fehlt einer, bleibt er unbekannt */
function through(c: LimitCtx, nets: number[]): number | undefined {
  const l = nets.filter(n => !c.gnd(n)).map(c.amps)
  return l.length && l.every(x => x !== undefined) ? Math.min(...l as number[]) : undefined
}
const askAmps = (c: LimitCtx, n: number[]): Input[] => n.filter(x => !c.gnd(x) && c.amps(x) === undefined).map(x => inp(`Strom ${c.name(x)}`, '', 'fehlt', { net: c.board.nets[x], ask: `Welcher Strom fließt über ${c.name(x)}? Unter „Strom" am Netz eintragen.` }))
/** Datenblätter messen RθJA bei SMD-Gehäusen meist auf 1 Zoll² Kupfer. Auf der kleinsten Padfläche liegt er höher: TI CSD18540Q5B (SLPS488B, S. 4) 125 statt 50 K/W, SOT-23 nach onsemi AN-1025
 *  270 statt 160 K/W (bei 0,4 Zoll²). Gerechnet wird mit dem Doppelten (Richtwert); Werte über 200 K/W sind schon für die kleine Fläche angegeben.
 *  Bei TO-220, TO-247 und TO-92 gilt der Wert frei stehend, auch wenn die Bauform auf der Platine ein D²PAK ist; bei eigenen Werten ist nicht bekannt, wie gemessen wurde. Beides bleibt, wie es ist */
const STANDS = /\bTO-?(?:220|247|92|264|3P)/i
const fewCu = (d: Partial<PartData>): number => d.rthJA! > 200 || STANDS.test(d.desc ?? '') || d.own?.includes('rthJA') ? d.rthJA! : 2 * d.rthJA!
/** Worauf sich RθJA bezieht, für den Text */
const rthAt = (d: Partial<PartData>): string => d.own?.includes('rthJA') ? 'mit dem eingetragenen Wärmewiderstand' : STANDS.test(d.desc ?? '') ? 'nach dem Wärmewiderstand für frei stehenden Einbau' : 'auf der Prüfplatine des Herstellers'
const tjOf = (d: Partial<PartData>): number => d.tjMax ?? Math.min(150, d.tjAbs ?? 150)
/** Netze, die das Gate steuern: das eigene und alle hinter Gatewiderständen bis 1 kΩ, ohne Schienen und Masse */
const gateRoots = (c: LimitCtx, g: number | undefined): number[] => {
  if (!g) return []
  const l = [g]; for (const n of l) for (const { f } of c.on(n)) if (l.length < 12 && prefix(f) === 'R' && c.nets(f).length === 2 && (ohmOf(f) ?? Infinity) <= 1000) for (const k of c.far(f, n)) if (!c.gnd(k) && c.v(k) === undefined && !l.includes(k)) l.push(k)
  return l
}
function semis(c: LimitCtx, add: ReturnType<typeof collector>) {
  const rule = `Reserve als Richtwert (NASA EEE-INST-002: Transistoren und Dioden 70–80 % der Grenzwerte)`
  for (const f of c.parts) {
    const p = prefix(f), d = c.data(f)
    if (isFet(c, f)) {
      const x = fetNets(c, f), ch = fetChannel(c, f), V = { rule: 'derate-vds', what: 'Drain-Source-Spannung', unit: 'V', share: c.prof.semiV, source: `${d?.vdsMax ? origin(d, 'vdsMax').source : 'Datenblatt nötig'}: VDS max; ${rule}` }
      if (!x.d || !x.s) { add(f, { ...V, missing: 'Anschlüsse nicht erkennbar' }); continue }
      const a = offVolts(c, x.d, f), b = offVolts(c, x.s, f)?.v
      // Halbbrücke: Der Ausgang wechselt zwischen Masse und Schiene, gesperrt liegt die volle Schiene an
      const mid = (n: number) => c.near(n) === undefined || c.sw(n), hi = Math.max(a?.v ?? 0, b ?? 0), u = a === undefined && b === undefined ? undefined : mid(x.d) || mid(x.s) ? hi : Math.abs((a?.v ?? 0) - (b ?? 0)) || hi
      const max = d?.vdsMax
      if (!u) add(f, { ...V, limit: max, missing: NO_V })
      else if (!max) add(f, { ...V, value: u, missing: NO_LIM })
      else add(f, { ...V, calm: calmNets(c, [x.d, x.s]), value: u, limit: max, detail: `Gesperrt liegen bis zu ${show(u, 'V')} an (${a?.how ?? `Source ${c.name(x.s)}`}), erlaubt sind ${show(max, 'V')}. Abschaltspitzen induktiver Lasten kommen dazu.`, todo: 'Typ mit höherer Sperrspannung nehmen.' })
      const G = { rule: 'derate-vgs', what: 'Gate-Source-Spannung', unit: 'V', share: c.prof.gate }, gt = d?.mpn ? VGS_MAX[d.mpn] : undefined, gs0 = d?.vgsMax && !(gt && gt < d.vgsMax && d.vgsMax / gt >= 1.3) ? d.vgsMax : undefined, gm = gs0 ?? gt, gv = x.g ? gateVolts(c, f, x.g, x.s, ch) : undefined
      const gs = `${gs0 ? `${origin(d!, 'vgsMax').source}: VGS ±${gs0} V` : gm ? `Bauteildatenbank ${d!.mpn} (${isRead(d!.src) && d!.read?.includes('vdsMax') && !VGS_SOFT.has(d!.mpn!) ? d!.src : NOT_READ}): VGS ±${gm} V; Nachbauten weichen ab` : 'Datenblatt nötig: VGS max (üblich ±8, ±12 oder ±20 V)'}`
      if (!gv) add(f, { ...G, limit: gm, missing: 'Gate-Ansteuerung nicht erkennbar', source: gs })
      else if (!gm) add(f, { ...G, value: gv.u, missing: NO_LIM, source: gs })
      else add(f, { ...G, value: gv.u, limit: gm, source: gs, detail: `${gv.how}: ${show(gv.u, 'V')} zwischen Gate und Source, erlaubt sind ±${gm} V. Darüber schlägt das Gate-Oxid durch, der Transistor ist sofort defekt.`, todo: `Gate-Spannung mit Widerstandsteiler oder Z-Diode (Gate–Source) begrenzen oder einen Typ mit höherer Gate-Spannung nehmen.` })
      // Manche Blätter nennen Dauerstrom und Widerstand je Gate-Spannung: Es zählt die Zeile der Schaltung
      const on = d && atGate(d, driveVolts(c, f, x, ch))
      const i = through(c, [x.d, x.s]), I = { rule: 'derate-current', what: 'Drain-Strom', unit: 'A', share: c.prof.semiI, source: `${on?.idMax ? origin(on, 'idMax').source : 'Datenblatt nötig'}: ID max (bei Leistungstypen für 25 °C Gehäuse; in der Praxis begrenzt die Wärme früher); ${rule}` }
      // Überschlag mit dem Wärmewiderstand des Datenblatts; die Wärmerechnung der Platine (Belastungsprobe) ist genauer
      // Parallele Transistoren teilen sich den Strom; am Schaltknoten fließt er nur einen Teil der Zeit, dort gilt der Überschlag nicht
      const beside = c.parts.filter(q => { const y = isFet(c, q) ? fetNets(c, q) : undefined; return y && y.d === x.d && y.s === x.s && fetChannel(c, q) === ch }), mine = gateRoots(c, x.g), twins = beside.filter(q => q === f || gateRoots(c, fetNets(c, q).g).some(n => mine.includes(n)))
      // Verschiedene Typen teilen den Strom nach ihren Leitwerten; ohne beide RDS(on) ist der Anteil nicht bekannt
      const kind = (q: Footprint) => c.data(q)?.mpn ?? q.value.trim().toUpperCase(), same = twins.every(q => kind(q) === kind(f)), leit = twins.map(q => 1 / (c.data(q)?.rdsOn ?? NaN)), part = same ? 1 / (twins.length || 1) : 1 / d?.rdsOn! / leit.reduce((a, b) => a + b, 0)
      // Ab hier zählt überall der Strom je Transistor, sonst würde die Meldung mit steigendem Strom milder
      const each = (i ?? 0) * (part > 0 ? part : 1), split = twins.length > 1 && part > 0 ? ` je Transistor (${show(i ?? 0, 'A')} auf ${twins.length} parallele, ${same ? 'gleichmäßig' : 'nach RDS(on)'} verteilt angenommen)` : ''
      const w = i !== undefined && d && on?.rdsOn && !c.sw(x.d) && !c.sw(x.s) ? fetConduction(each, on.rdsOn / 1000 * rdsHot(d.vdsMax, tjOf(d))) : undefined, sunk = ownSink(f), heat = w !== undefined && (d?.rthJA || sunk) ? { w, tj: c.prof.ambient + w * (sunk ? (d?.rthJC ?? 3) + 0.5 + sunk : d!.rthJA!) } : undefined
      // Liegt noch einer daneben, dessen Gate nicht zuzuordnen oder dessen Anteil nicht bekannt ist, stünde hier sonst der ganze Strom als Fehler
      const tight = !!d && !!on?.idMax && (each > on.idMax * c.prof.semiI || !!heat && (heat.tj > tjOf(d) || f.pads.some(q => q.type === 'smd') && !!d.rthJA && c.prof.ambient + heat.w * fewCu(d) > tjOf(d)))
      const maybe = !tight ? undefined : beside.length > twins.length ? `${beside.filter(q => !twins.includes(q)).map(q => q.ref).join(', ')} liegt parallel, wird aber getrennt angesteuert; ob beide zugleich leiten, ist nicht zu erkennen` : part > 0 ? undefined : 'Stromaufteilung auf verschiedene parallele Typen nicht bekannt'
      if (i === undefined) add(f, { ...I, limit: on?.idMax, missing: NO_I, inputs: askAmps(c, [x.d, x.s]) })
      else if (!d || !on?.idMax) add(f, { ...I, value: each, missing: NO_LIM })
      else if (maybe) add(f, { ...I, value: each, limit: on.idMax, missing: maybe })
      // Der Datenblattwert gilt bei 25 °C am Gehäuse. Ohne Wärmerechnung belegt er nichts, was über den Wert bei 25 °C Umgebung hinausgeht
      else if (d.idCase && !heat && each <= on.idMax && !(on.idAmb !== undefined && each <= on.idAmb)) add(f, { ...I, value: each, limit: on.idMax, missing: 'Grenze gilt nur bei 25 °C am Gehäuse, die Erwärmung ist nicht bekannt' })
      else if (heat && heat.tj > tjOf(d) && each <= on.idMax && sinkLikely(c.board, f)) add(f, { ...I, value: each, limit: on.idMax, missing: `${SINK_HINT}. Ohne wären es bei ${show(heat.w, 'W')} rund ${Math.round(heat.tj)} °C` })
      else if (heat && heat.tj > tjOf(d) && each <= on.idMax) add(f, { ...I, state: 'warn', value: each, limit: on.idMax, detail: `Den Strom von ${show(each, 'A')}${split} erlaubt das Datenblatt, die Wärme nicht: ${show(heat.w, 'W')} Verlust ergeben ${sunk ? `mit dem eingetragenen Kühlkörper (${show(sunk, 'K/W')})` : `ohne Kühlkörper ${rthAt(d)}`} rund ${Math.round(heat.tj)} °C im Chip, erlaubt sind ${tjOf(d)} °C (Dauerstrom, voll angesteuert, ${c.prof.ambient} °C Umgebung).`, todo: 'Typ mit kleinerem RDS(on) oder größerem Gehäuse nehmen, mehr Kupfer am Drain vorsehen.' })
      else if (heat && each <= on.idMax && f.pads.some(q => q.type === 'smd') && c.prof.ambient + heat.w * fewCu(d) > tjOf(d)) add(f, { ...I, state: 'warn', value: each, limit: on.idMax, title: `${f.ref} (${f.value}): ${show(each, 'A')} nur mit viel Kupfer am Drain`, detail: `Den Strom von ${show(each, 'A')}${split} erlaubt das Datenblatt. ${show(heat.w, 'W')} Verlust ergeben auf der Prüfplatine des Herstellers rund ${Math.round(heat.tj)} °C im Chip, mit wenig Kupfer am Drain rund ${Math.round(c.prof.ambient + heat.w * fewCu(d))} °C (Richtwert), erlaubt sind ${tjOf(d)} °C (Dauerstrom, voll angesteuert, ${c.prof.ambient} °C Umgebung).`, todo: 'Unter „Wärme" (power_thermal) mit dem Kupfer dieser Platine nachrechnen; mehr Fläche am Drain oder einen Typ mit kleinerem RDS(on) nehmen.' })
      // Nur eine Untergrenze des Widerstands: Ob der Transistor den Strom trägt, ist damit nicht belegt
      else if (on && 'below' in on && each <= on.idMax * c.prof.semiI) add(f, { ...I, value: each, limit: on.idMax, missing: 'Grenzwert nicht belegt: Der Durchlasswiderstand bei dieser Gate-Ansteuerung steht nicht im Datenblatt, oder die Ansteuerung ist nicht bekannt' })
      else add(f, { ...I, value: each, limit: on.idMax, detail: `${show(each, 'A')}${split || ' am Netz eingetragen'}, erlaubt sind ${show(on.idMax, 'A')}.`, todo: 'Stärkeren Typ nehmen oder parallel schalten; Verlustwärme unter „Wärme" prüfen.' })
    } else if (d?.cls === 'bjt') {
      const n = c.nets(f), r = c.roles(f), by = (re: RegExp) => f.pads.find(q => q.net && re.test(r.get(q.num) || q.num.toUpperCase()))?.net, cn = by(/^(C|COLLECTOR)$/), en = by(/^(E|EMITTER)$/)
      const V = { rule: 'derate-vce', what: 'Kollektor-Emitter-Spannung', unit: 'V', share: c.prof.semiV, source: `${origin(d, 'vceMax').source}: VCEO; ${rule}` }
      // Ohne Pinnamen zählt die höchste Spannung, die an einem Anschluss ansteht
      const l = (cn && en ? [cn, en] : n).map(x => offVolts(c, x, f)?.v).filter((x): x is number => x !== undefined), u = l.length ? Math.max(...l) - Math.min(0, ...l) : undefined
      if (!u) add(f, { ...V, limit: d.vceMax, missing: NO_V })
      else if (d.vceMax) add(f, { ...V, calm: calmNets(c, n), value: u, limit: d.vceMax, detail: `Gesperrt liegen bis zu ${show(u, 'V')} an, erlaubt sind ${show(d.vceMax, 'V')}.`, todo: 'Typ mit höherer Sperrspannung nehmen.' })
      const i = cn && en ? through(c, [cn, en]) : undefined, I = { rule: 'derate-current', what: 'Kollektorstrom', unit: 'A', share: c.prof.semiI, source: `${origin(d, 'icMax').source}: IC max; ${rule}` }
      if (i === undefined) add(f, { ...I, limit: d.icMax, missing: NO_I, inputs: cn ? askAmps(c, [cn]) : [] })
      else if (d.icMax) add(f, { ...I, value: i, limit: d.icMax, detail: `${show(i, 'A')} am Netz eingetragen, erlaubt sind ${show(d.icMax, 'A')}.`, todo: 'Stärkeren Typ nehmen.' })
    } else if (/^(D|ZD|TVS|CR)$/.test(p) && !isLed(c, f) && c.nets(f).length === 2) {
      const n = c.nets(f)
      if (PROTECT_RE.test(c.text(f)) || /TVS/i.test(f.value)) {
        const t = tvsLimits(f), known = n.every(x => c.v(x) !== undefined), T = { rule: 'derate-tvs', what: 'Betriebsspannung an der Schutzdiode', unit: 'V', share: 1, source: 'Sperrspannung VRWM steht in der Typbezeichnung (SMAJ24A: 24 V); darüber beginnt die Diode zu leiten (Vishay 88390, Tabelle)' }
        const u = known ? Math.abs(c.v(n[0])! - c.v(n[1])!) : undefined
        if (u === undefined || !t) { add(f, { ...T, value: u, limit: t?.vwm, missing: t ? NO_V : NO_LIM }); continue }
        add(f, { ...T, value: u, limit: t.vwm, state: u <= t.vwm * 1.02 ? 'ok' : u < t.vbr ? 'warn' : 'error', detail: `Im Betrieb liegen ${show(u, 'V')} an, die Diode sperrt sicher bis ${show(t.vwm, 'V')} und bricht ab ${show(t.vbr, 'V')} durch. Dann leitet sie dauernd und brennt durch.`, todo: 'Typ mit VRWM über der höchsten Betriebsspannung nehmen.' })
        continue
      }
      if (isZener(f)) continue
      const lim = diodeLimits(c, f), vs = n.map(c.v).filter((x): x is number => x !== undefined), u = vs.length ? Math.max(...vs.map(Math.abs), Math.abs(Math.max(...vs) - Math.min(...vs))) : undefined
      const V = { rule: 'derate-vrrm', what: 'Sperrspannung der Diode', unit: 'V', share: c.prof.semiV, source: `${lim?.from ?? 'Datenblatt nötig'}: VRRM; ${rule}` }
      if (!u) add(f, { ...V, limit: lim?.vr, missing: NO_V })
      else if (!lim?.vr) add(f, { ...V, value: u, missing: NO_LIM })
      else add(f, { ...V, calm: calmNets(c, n), value: u, limit: lim.vr, detail: `Sperrt die Diode, liegen bis zu ${show(u, 'V')} an (${n.filter(x => c.v(x) !== undefined).map(x => `${c.name(x)} ${show(c.v(x)!, 'V')}`).join(', ')}), erlaubt sind ${show(lim.vr, 'V')}.`, todo: 'Typ mit höherer Sperrspannung nehmen.' })
      const i = through(c, n), I = { rule: 'derate-current', what: 'Diodenstrom', unit: 'A', share: c.prof.semiI, source: `${lim?.from ?? 'Datenblatt nötig'}: IF; ${rule}` }
      if (i === undefined) add(f, { ...I, limit: lim?.i, missing: NO_I, inputs: askAmps(c, n) })
      else if (!lim?.i) add(f, { ...I, value: i, missing: NO_LIM })
      // Freilaufdiode am Schalter: leitet nur in den Pausen, der eingetragene Laststrom ist die Obergrenze. Über dem Vierfachen reicht auch das
      // nicht mehr: Dann wäre sie schon überlastet, wenn sie nur ein Viertel der Zeit leitet
      else if (i > lim.i * c.prof.semiI && i <= 4 * lim.i && n.some(x => c.sw(x) || c.on(x).some(q => isFet(c, q.f)))) add(f, { ...I, value: i, limit: lim.i, missing: 'Freilaufdiode: Mittelwert hängt vom Tastgrad ab', detail: `Laststrom ${show(i, 'A')}, die Diode führt ihn nur bei gesperrtem Transistor.` })
      else add(f, { ...I, value: i, limit: lim.i, detail: `${show(i, 'A')} an beiden Netzen eingetragen, erlaubt sind ${show(lim.i, 'A')}.`, todo: 'Stärkere Diode nehmen; Verlustwärme unter „Wärme" prüfen.' })
    }
  }
}

// ---------------------------------------------------------------- Regler und Spulen
/** Zahl mit Einheit A/mA aus einem Bauteilfeld, dessen Name re trifft */
export function fieldAmps(f: Footprint, re: RegExp): number | undefined {
  for (const [k, v] of Object.entries(f.props ?? {})) { if (!v || !re.test(k)) continue; const m = /(\d+(?:[.,]\d+)?)\s*(m?)A\b/i.exec(v); if (m) return +m[1].replace(',', '.') * (m[2] ? 1e-3 : 1) }
  return undefined
}
/** Strombedarf eines Netzes: eingetragen, sonst Summe der bekannten Höchstströme der Bausteine daran (dann nur eine Untergrenze) */
export function railLoad(c: LimitCtx, n: number, self: Footprint): { a: number; sure: boolean; how: string } | undefined {
  const own = c.amps(n); if (own !== undefined) return { a: own, sure: true, how: `${show(own, 'A')} am Netz eingetragen` }
  let a = 0, miss = 0; const l: string[] = []
  for (const u of new Set(c.on(n).map(q => q.f))) {
    if (u === self || !c.isIC(u) && c.pk(u).kind !== 'module') continue
    const r = c.roles(u), pins = u.pads.filter(p => p.net === n), sup = pins.some(p => /^(V(CC|DD|IN|IO|BUS|BAT|M|S)?\w*|AV\w+|DV\w+|IOV\w+|\+?\d+V\d?|3V3|5V)$/.test(r.get(p.num) ?? '')) || !r.size && pins.length > 0
    if (!sup) continue
    const m = icLoad(u.value, undefined, c.v(n)); if (m) { const x = (m.i.max ?? m.i.typ) * 1e-3; a += x; l.push(`${u.ref} ${show(x, 'A')}`) } else miss++
  }
  return l.length ? { a, sure: false, how: `Höchststrom der bekannten Bausteine: ${l.slice(0, 5).join(' + ')}${miss ? `; ${miss} weitere ohne Angabe` : ''}` } : undefined
}
function regulators(c: LimitCtx, add: ReturnType<typeof collector>) {
  const coils = new Set<Footprint>()
  for (const f of c.parts) {
    if (!c.isIC(f)) continue
    const g = regulatorNets(c.board, f, c.gnd, c.roles(f)); if (!g) continue
    const d = c.data(f)
    // Dauernde Eingangsspannung: Die Grenze ist die höchste Betriebsspannung. Bei 5,5-V-Typen ist der Betrieb an 5 V vorgesehen, dort erst ab 96 % warnen
    {
      const neg = /negativ/i.test(d?.desc ?? '') || (d?.vout ?? 0) < 0, vi = g.inp === undefined ? undefined : c.v(g.inp), u = vi === undefined ? undefined : neg ? -vi : vi, lim = d?.vinMax
      const V = { rule: 'derate-vin', what: 'Eingangsspannung des Reglers', unit: 'V', limit: lim, share: (lim ?? 0) <= 6 ? 0.96 : 0.9, source: `${lim ? origin(d!, 'vinMax').source : 'Datenblatt nötig'}: höchste Betriebsspannung am Eingang; Reserve als Richtwert` }
      if (!lim) add(f, { ...V, value: u, missing: 'größte Eingangsspannung nicht bekannt', inputs: [inp('größte Eingangsspannung', '', 'fehlt', { ref: f.ref, ask: `Wie viel Eingangsspannung verträgt ${f.value || f.ref} laut Datenblatt?` })] })
      else if (g.inp === undefined) add(f, { ...V, missing: 'Eingang nicht erkennbar' })
      else if (u === undefined || u <= 0) add(f, { ...V, missing: NO_V, inputs: [voltIn(c, g.inp)] })
      else add(f, { ...V, value: u, inputs: [voltIn(c, g.inp)], detail: `${c.name(g.inp)} führt dauernd ${show(u, 'V')} (${c.volts.get(g.inp)!.how}), ${f.ref} (${f.value}) verträgt höchstens ${show(lim, 'V')}.${u > lim ? ' Der Regler geht kaputt und kann die volle Eingangsspannung an den Ausgang durchlassen.' : ''}`, todo: 'Regler mit höherer Eingangsspannung nehmen oder die Spannung vorher senken.' })
    }
    if (!g.out) continue
    const row = regRow(c.text(f)) as Partial<NonNullable<ReturnType<typeof regRow>>> | undefined ?? (d?.fswHz ? { fsw: d.fswHz.v, src: d.fswHz.from } : undefined), need = railLoad(c, g.out, f), max = d?.ioutMax
    const I = { rule: 'derate-regulator', what: 'Ausgangsstrom des Reglers', unit: 'A', share: c.prof.regI, source: `${max ? origin(d!, 'ioutMax').source : 'Datenblatt nötig'}: höchster Ausgangsstrom; Linearregler begrenzt meist vorher die Wärme` }
    if (!max) add(f, { ...I, value: need?.a, missing: NO_LIM })
    else if (!need || !need.sure && need.a <= max * c.prof.regI) add(f, { ...I, value: need?.a, limit: max, missing: NO_I, detail: need?.how, inputs: askAmps(c, [g.out]) })
    else add(f, { ...I, value: need.a, limit: max, inputs: need.sure ? [] : [inp('Strombedarf', show(need.a, 'A'), 'geschaetzt', { source: need.how })], detail: `${need.how}, ${f.ref} liefert höchstens ${show(max, 'A')}.`, todo: 'Stärkeren Regler nehmen oder die Last aufteilen.' })
    // Speicherdrossel: Spitzenstrom gegen Sättigung
    if (g.topo !== 'buck' && g.topo !== 'boost' || !g.sw || !g.inp) continue
    const L = c.on(g.sw).map(q => q.f).find(x => /^(L|DR)$/.test(prefix(x)) && c.nets(x).length === 2); if (!L) continue
    coils.add(L)
    const h = partValue(L, 'H').value, vi = c.v(g.inp), vo = c.v(g.out), isat = fieldAmps(L, /sat/i), amp = isat ?? h?.amps ?? fieldAmps(L, /current|strom/i) ?? catalogLimits(L)?.amps ?? coilOf(mpnOf(L.props) || L.value)?.amps, fsw = row?.fsw
    const S = { rule: 'derate-isat', what: 'Spitzenstrom der Speicherdrossel', unit: 'A', share: c.prof.isat, refs: [L.ref, f.ref], source: `ΔI = Uaus · (1 − Uaus/Uein) / (L · f) beim Abwärtswandler, Uein · (1 − Uein/Uaus) / (L · f) beim Aufwärtswandler${row?.fsw ? `; Schaltfrequenz ${row.src}` : ''}; Reserve als Richtwert` }
    if (!h || !fsw || !vi || !vo || vi <= 0 || vo <= 0) { add(L, { ...S, limit: amp, missing: !fsw ? 'Schaltfrequenz des Reglers nicht bekannt' : !h ? 'Induktivität nicht lesbar' : NO_V }); continue }
    const buck = vo < vi, dI = buck ? vo * (1 - vo / vi) / (h.v * fsw) : vi * (1 - vi / vo) / (h.v * fsw), peak = (io: number) => (buck ? io : io * vo / (0.9 * vi)) + dI / 2
    const io = c.amps(g.out), full = max !== undefined ? peak(max) : undefined, val = io !== undefined ? peak(io) : undefined
    const how = `Stromwelligkeit ${show(dI, 'A')} bei ${show(vi, 'V')} → ${show(vo, 'V')}, ${show(h.v, 'H')} und ${sig(fsw / 1e3)} kHz`
    if (!amp) add(L, { ...S, value: val ?? full, missing: 'Sättigungsstrom fehlt', detail: `${how}; Spitze ${val !== undefined ? show(val, 'A') : full !== undefined ? `bis ${show(full, 'A')} bei vollem Reglerstrom` : 'nicht berechenbar'}.`, inputs: [inp('Sättigungsstrom', '', 'fehlt', { ref: L.ref, ask: `Welchen Sättigungsstrom hat ${L.ref}?` })] })
    else if (val !== undefined || full !== undefined && full <= amp * c.prof.isat) add(L, { ...S, value: val ?? full, limit: amp, inputs: [inp(isat ? 'Sättigungsstrom' : 'Nennstrom', show(amp, 'A'), isat ? 'platine' : 'richtwert', { ref: L.ref })], detail: `${how}; Spitze ${show((val ?? full)!, 'A')}${val === undefined ? ' bei vollem Reglerstrom' : ''}, ${isat ? 'Sättigung' : 'Nennstrom'} ${show(amp, 'A')}. Eine gesättigte Drossel verliert ihre Induktivität, der Strom steigt schlagartig und der Regler schaltet ab oder wird zerstört.`, todo: 'Drossel mit höherem Sättigungsstrom nehmen.' })
    else add(L, { ...S, value: full, limit: amp, missing: NO_I, inputs: askAmps(c, [g.out]), detail: how })
    // Welligkeitsstrom im Eingangselko des Abwärtswandlers
    if (buck) for (const q of c.on(g.inp)) {
      if (!/^C/.test(prefix(q.f)) || !['elko', 'polymer'].includes(capKind(c, q.f))) continue
      const D = vo / vi, load = io ?? max, rip = load !== undefined ? load * Math.sqrt(D * (1 - D)) : undefined, own = fieldAmps(q.f, /ripple|wellig/i)
      const W = { rule: 'derate-ripple', what: 'Welligkeitsstrom im Eingangselko', unit: 'A', refs: [q.f.ref, f.ref], source: 'I(eff) = Iaus · √(D · (1 − D)) am Eingang des Abwärtswandlers; Grenze aus dem Datenblatt des Elkos. Keramik parallel übernimmt einen Teil' }
      if (own === undefined || rip === undefined) add(q.f, { ...W, value: rip, limit: own, missing: own === undefined ? 'Welligkeitsstrom fehlt' : NO_I })
      else if (io !== undefined || rip <= own) add(q.f, { ...W, value: rip, limit: own, state: rip <= own ? 'ok' : 'warn', detail: `Bis zu ${show(rip, 'A')} effektiv, erlaubt sind ${show(own, 'A')}.`, todo: 'Keramikkondensatoren parallel dicht an den Regler setzen oder Elko mit höherem Welligkeitsstrom nehmen.' })
      else add(q.f, { ...W, value: rip, limit: own, missing: NO_I })
    }
  }
  for (const f of c.parts) if (/^(L|FB)$/.test(prefix(f)) && !coils.has(f) && c.nets(f).length === 2 && c.nets(f).some(n => (c.v(n) ?? 0) > 0 || !c.gnd(n) && c.amps(n) !== undefined)) {
    const n = c.nets(f), i = through(c, n), amp = partValue(f, 'H').value?.amps ?? partValue(f, 'Ω').value?.amps ?? fieldAmps(f, /current|strom/i) ?? catalogLimits(f)?.amps ?? coilOf(mpnOf(f.props) || f.value)?.amps, I = { rule: 'derate-current', what: 'Strom durch Spule oder Ferrit', unit: 'A', share: c.prof.isat, source: 'Nennstrom aus Wert oder Bauteilfeld; Reserve als Richtwert, weil Ferrite schon weit unter dem Nennstrom an Wirkung verlieren' }
    if (i === undefined || !amp) add(f, { ...I, value: i, limit: amp, missing: i === undefined ? NO_I : 'Nennstrom fehlt', inputs: askAmps(c, n) })
    else add(f, { ...I, value: i, limit: amp, detail: `${show(i, 'A')} eingetragen, Nennstrom ${show(amp, 'A')}.`, todo: 'Typ mit höherem Nennstrom nehmen.' })
  }
}

/** Versorgungsspannung der Bausteine gegen den Bereich aus dem Datenblatt. Nur für Teile mit gelesenem Blatt und genau einer Versorgung: Hier wird aus „keine Grenze bekannt“ eine Prüfung */
/** Masse und negative Versorgung */
const NEG_PIN = /^([ADP]?V(SS|EE|NEG)[A-Z]?\d{0,2}|[ADP]?GND\w*|V[-−]|VS[-−]|[-−]VS?|[-−]VCC|VCC[-−]|VCCN)$/
function supplies(c: LimitCtx, add: ReturnType<typeof collector>) {
  for (const f of c.parts) {
    const d = c.data(f); if (!d?.sheet?.vccMax || !d.vccMax || regulatorNets(c.board, f, c.gnd, c.roles(f))) continue
    const S = { rule: 'derate-supply', what: 'Versorgungsspannung', unit: 'V', share: 1, limit: d.vccMax, source: `${origin(d, 'vccMax').source}: höchste Betriebsspannung` }
    const r = c.roles(f), n = [...new Set(f.pads.filter(p => isPin(p) && p.net && SUPPLY_PIN.test((r.get(p.num) ?? '').toUpperCase())).map(p => p.net))]; if (n.length !== 1) { add(f, { ...S, missing: 'Versorgungsanschluss nicht eindeutig' }); continue }
    // Gezählt wird gegen den tiefsten Versorgungsanschluss: Ein Verstärker zwischen ±12 V sieht 24 V. Ein negativer Ausgang (Ladungspumpe) zählt nicht
    const x = c.volts.get(n[0]), low = Math.min(0, ...f.pads.filter(p => isPin(p) && p.net && NEG_PIN.test((r.get(p.num) ?? '').toUpperCase())).map(p => c.v(p.net) ?? 0)); if (!x || c.sw(n[0])) { add(f, { ...S, missing: NO_V, inputs: [voltIn(c, n[0])] }); continue }
    // Eine höchste Spannung weit über der Nennspannung beschreibt die Quelle im Leerlauf; sie zählt nur, wenn sie vorgegeben ist
    const v = x.nom - low, top = (x.v <= 1.2 * x.nom || x.sources.some(s => s.kind === 'vorgabe') ? x.v : x.nom) - low, least = (x.min ?? x.nom) - low
    if (d.sheet.vccMin && d.vccMin && least < d.vccMin * 0.97) add(f, { ...S, rule: 'derate-supply', dir: 'min', limit: d.vccMin, state: 'warn', value: least, inputs: [voltIn(c, n[0])], source: `${origin(d, 'vccMin').source}: kleinste Betriebsspannung`, detail: `${c.name(n[0])} führt ${show(least, 'V')}, ${f.ref} (${f.value}) arbeitet erst ab ${show(d.vccMin, 'V')} sicher.`, todo: 'Anders versorgen oder einen Typ für die kleinere Spannung nehmen.' })
    else add(f, { ...S, value: v, state: v > d.vccMax * 1.01 ? 'error' : top > d.vccMax * 1.01 ? 'warn' : 'ok', inputs: [voltIn(c, n[0])], detail: `${c.name(n[0])} führt ${show(v, 'V')}${top > v * 1.001 ? `, höchstens ${show(top, 'V')}` : ''}, ${f.ref} (${f.value}) ist für höchstens ${show(d.vccMax, 'V')} gebaut.`, todo: 'Versorgung absenken oder einen Typ mit höherer Betriebsspannung nehmen.' })
  }
}
/** Datenblatt und eingebaute Daten widersprechen sich stark: Beide Zahlen nennen, gerechnet ist mit der ungünstigeren */
export function sheetClashes(c: LimitCtx): { ref: string; value: string; text: string; /** nur eine Angabe zur Umgebung, kein Widerspruch */ ambient?: true }[] {
  const by = new Map<string, { ref: string; value: string; text: string; ambient?: true }>()
  for (const f of c.parts) { const l = c.data(f)?.clash?.filter(x => !x.near); if (l?.length && !by.has(f.value)) by.set(f.value, { ref: f.ref, value: f.value, text: l.map(clashText).join('; '), ...(l.every(x => x.ambient) ? { ambient: true as const } : {}) }) }
  return [...by.values()]
}

/** Alle Auslastungsprüfungen der Platine, auch die bestandenen und die nicht geprüften */
export function deratingChecks(board: Board, o: { volts?: Map<number, NetVoltage>; lib?: PartLibrary; profile?: Partial<DeratingProfile>; ctx?: LimitCtx } = {}): LimitCheck[] {
  const c = o.ctx ?? limitCtx(board, o), out: LimitCheck[] = [], add = collector(out)
  capacitors(c, add); resistors(c, add); semis(c, add); regulators(c, add); supplies(c, add)
  return out
}

// ---------------------------------------------------------------- Befunde für die Prüfliste
/** Regeln der Bauteil-Physik, die denselben Punkt schon melden – dort bleibt der Befund, hier zählt er nur mit */
const COVERED: Record<string, string[]> = { 'derate-bias': ['mlcc-dc-bias'], 'derate-rpower': ['resistor-power'], 'derate-tantal': ['tantal-hotplug'], 'derate-supply': ['chip-supply', 'supply-min'] }
const refList = (l: string[], n = 6) => l.length > n ? `${l.slice(0, n).join(', ')} und ${l.length - n} weitere` : l.join(', ')
export function limitTitle(x: LimitCheck, refs: string[]): string {
  if (x.title) return x.title
  if (x.state === 'unknown') return `${refList(refs, 4)}: ${x.what} nicht geprüft (${x.missing ?? 'Angabe fehlt'})`
  if (x.value === undefined || x.limit === undefined || !x.limit) return `${refList(refs, 4)}: ${x.what} ${x.state === 'ok' ? 'in Ordnung' : 'nicht in Ordnung'}`
  return x.dir === 'max' ? `${refList(refs, 4)}: ${x.what} ${show(x.value, x.unit)} bei höchstens ${show(x.limit, x.unit)} (${Math.round(x.value / x.limit * 100)} %)` : `${refList(refs, 4)}: ${x.what} ${show(x.value, x.unit)}, nötig sind ${show(x.limit, x.unit)}`
}
/**
 * Prüfungen als Befunde: Verstöße einzeln (gleiche Fälle zusammengefasst), dazu je eine Zeile „nicht geprüft" und „mit Reserve in Ordnung".
 * done = schon gemeldete Befunde anderer Regeln, damit derselbe Punkt nicht zweimal erscheint.
 */
export function limitFindings(checks: LimitCheck[], area: { id: string; name: string }, done: { rule: string; refs?: string[] }[] = []): PhysFinding[] {
  const out: PhysFinding[] = [], groups = new Map<string, LimitCheck[]>()
  const own = (x: LimitCheck, by: string) => x.title!.startsWith(x.ref) ? by + x.title!.slice(x.ref.length) : x.title!, twice = (x: LimitCheck) => done.some(d => COVERED[x.rule]?.includes(d.rule) && (d.rule !== 'supply-min' || x.dir === 'min') && d.refs?.includes(x.ref))
  for (const x of checks) if (x.state === 'error' || x.state === 'warn') {
    if (x.rule === 'derate-bias' || twice(x)) continue // Restkapazität meldet immer physics.ts
    // Der eigene Name steht oft im Titel: Gleiche Fälle an verschiedenen Teilen gehören trotzdem zusammen
    const k = `${x.rule}|${x.state}|${x.title ? own(x, '#') : x.what}|${x.value?.toPrecision(3)}|${x.limit?.toPrecision(3)}`, l = groups.get(k); if (l) l.push(x); else groups.set(k, [x])
  }
  for (const l of groups.values()) {
    const x = l[0], refs = [...new Set(l.flatMap(y => y.refs))], est = x.inputs.filter(i => i.trust === 'geschaetzt').map(i => `${i.name} ${i.value} (geschätzt${i.source ? `: ${i.source}` : ''})`)
    out.push({ severity: x.state === 'warn' && x.calm && x.value! <= x.limit! ? 'info' : x.state as 'error' | 'warn', category: 'Schaltung', rule: x.rule, title: x.title ? own(x, refList([...new Set(l.map(y => y.ref))], 4)) : limitTitle(x, l.map(y => y.ref)), detail: [x.detail, est.length ? `Angenommen: ${est.join('; ')}.` : '', x.todo ? `Abhilfe: ${x.todo}` : ''].filter(Boolean).join(' '), source: x.source, refs, at: x.at, checked: x.what, ...(x.limit !== undefined ? { limit: `${x.dir === 'min' ? 'mindestens' : 'höchstens'} ${show(x.limit, x.unit)}${x.share !== undefined && x.share < 1 ? `, empfohlen bis ${Math.round(x.share * 100)} %` : ''}` } : {}) })
  }
  const open = checks.filter(x => x.state === 'unknown'), good = checks.filter(x => x.state === 'ok')
  const list = (l: LimitCheck[], key: (x: LimitCheck) => string) => { const m = new Map<string, string[]>(); for (const x of l) { const k = key(x), r = m.get(k); if (r) r.push(x.ref); else m.set(k, [x.ref]) } return [...m].sort((a, b) => b[1].length - a[1].length).map(([k, r]) => `${k}: ${refList([...new Set(r)])}`).join('; ') + '.' }
  if (open.length) out.push({ severity: 'info', category: 'Schaltung', rule: `${area.id}-offen`, points: open.length, title: `${area.name}: ${open.length} ${open.length === 1 ? 'Punkt' : 'Punkte'} nicht geprüft`, detail: `Dafür fehlen Angaben, das heißt nicht „in Ordnung". ${openTopics(open.map(x => ({ ref: x.ref, what: x.what, missing: x.missing ?? 'Angabe fehlt' }))).map(t => t.detail).join('. ')}.`, source: 'Nennspannung und Nennstrom in den Wert oder ein Bauteilfeld schreiben, Ströme am Netz eintragen, Netze mit Spannung benennen (z. B. „+12V")', refs: [...new Set(open.map(x => x.ref))].slice(0, 12) })
  if (good.length) out.push({ severity: 'ok', category: 'Schaltung', rule: `${area.id}-ok`, title: `${area.name}: ${good.length} ${good.length === 1 ? 'Punkt' : 'Punkte'} geprüft und in Ordnung`, detail: list(good, x => x.what), source: 'Grenzwerte aus Bauteilfeldern, Bauteildatenbank und den bei den Prüfungen genannten Datenblättern; geforderte Reserve nach dem Derating-Profil (Richtwerte)' })
  return out
}

/** Regeln hier und die gleichlautenden Meldungen aus parts/partChecks.ts (Titelmuster) */
const SAME: [RegExp, string[]][] = [
  [/Spannungsfestigkeit/, ['derate-keramik', 'derate-elko', 'derate-tantal', 'derate-polymer', 'tantal-hotplug']], [/Drain-Source-Spannung/, ['derate-vds']], [/Kollektor-Emitter-Spannung/, ['derate-vce']],
  [/Sperrspannung/, ['derate-vrrm']], [/Eingangsspannung/, ['derate-vin']], [/Versorgungsspannung/, ['derate-supply']], [/Widerstand (überlastet|zu \d+ % ausgelastet)/, ['derate-rpower', 'resistor-power']]
]
/** Meldet die Entwurfsprüfung denselben Punkt am selben Bauteil schon? Für Listen, die beide Prüfungen zusammen zeigen. */
export function coveredByReview(review: { rule: string; refs?: string[] }[], f: { title: string; refs?: string[] }): boolean {
  const rules = SAME.find(([re]) => re.test(f.title))?.[1]
  return !!rules && !!f.refs?.length && f.refs.every(r => review.some(x => rules.includes(x.rule) && x.refs?.includes(r)))
}
