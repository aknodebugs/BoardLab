// Leistungsstufen am Schaltbild erkennen: Regler, Netzteile, Ladebausteine, Halb- und Vollbrücken, Drehstrombrücken, Gegentakt- und Sperrwandler,
// Endstufen im Baustein und geschaltete Ausgänge. Grundlage des Leistungsbaums (tree.ts).
//
// Erkannt wird nur, was die Beschaltung belegt. Was nach einer Leistungsstufe aussieht und in kein Muster passt, steht unter `opaque`:
// Dafür fragt der Leistungsbaum genau eine Zahl, statt eine Topologie zu raten.
import { isPin, type Board, type Footprint } from '../model'
import { mpnOf } from '../export/jlc'
import { faradOf, ohmOf } from '../parts/resolve'
import { fetChannel, fetNets, isFet, limitCtx, prefix, type LimitCtx } from '../review/derating'
import { regulatorNets } from '../review/voltages'
import { CHARGER } from '../review/wiring'
import { dcdcOf } from '../thermal/losses'
import { diodeNetsOf, LOAD_PART } from './treeParts'
import { regRow, zenerModel, ZENER_RE } from '../sim/models'
import { icDraw } from '../parts/icDraw'
import { gateUse, type GateUse } from './gateUse'

/** [erwartet, kleinster, größter Wert] */
export type Span3 = [number, number, number]
/** Zweig einer Brücke: Mitte zwischen oberem und unterem Schalter, out = Netz hinter der Drossel (sonst die Mitte) */
export interface Leg { top: number; mid: number; bot: number; ups: Footprint[]; los: Footprint[]; out: number; coil?: Footprint }
export interface Reg { kind: 'linear' | 'abwärts' | 'aufwärts' | 'aufab' | 'ladungspumpe' | 'netzteil' | 'getrennt'; f: Footprint; inp: number; inp2?: number; out: number; ret?: number; sw?: number; coil?: Footprint; /** größter Ausgangsstrom (A), soweit bekannt */ max?: number; v?: number; text: string
  /** Wandler aus Einzelteilen: Transistor ist f, dazu Diode und Messwiderstand im Fußpunkt */ diode?: Footprint; shunts?: Footprint[]; low?: number
  /** Als Stromquelle beschaltet: Referenzspannung über einem Widerstand zwischen Ausgang und ADJ */ cc?: { amps: number; net: number; r: Footprint } }
/** Z-Diode hinter einem Widerstand als Querregler */
export interface ZenerReg { d: Footprint; r: Footprint[]; inp: number; out: number; v: number; ohm: number; ret: number }
export interface Bridge { kind: 'voll' | 'dreh' | 'halb'; legs: Leg[]; top: number; bot: number; /** Drosseln in jedem Zweig: Tonsignal, sonst Motor */ filter: boolean }
export interface Rail { net: number; sign: 1 | -1; diodes: Footprint[]; ends: number[]; /** Mittelanzapfung an Masse */ tap: boolean; aux: boolean }
export interface Trafo { f: Footprint; kind: 'gegentakt' | 'sperr' | 'brücke'; inp: number; low: number; ends: number[]; fets: Footprint[]; shunts: Footprint[]; legs?: Leg[]; rails: Rail[]; /** Übersetzung sekundär/primär der Hauptwicklung und der Hilfswicklung */ ratio?: number; aux?: number }
export interface IcStage { f: Footprint; inp: number; pairs: { kind: 'ton' | 'motor'; outs: number[]; pins: number[]; coils: Footprint[] }[]; name: string
  /** negative Schiene */ neg?: number; /** linear (Klasse AB): Verlust folgt aus Schiene und Aussteuerung, nicht aus einem Wirkungsgrad */ ab?: true
  /** Endstufe aus Einzeltransistoren: oberer und unterer Transistor, Emitterwiderstände */ push?: { up: Footprint; lo: Footprint; ups: Footprint[]; los: Footprint[]; upNet: number; loNet: number }
  /** Leistungsausgänge, die an keine Klemme führen */ loose: number[] }
export interface LowSwitch { net: number; f: Footprint[]; ret: number }
export interface Charger { f: Footprint; inp: number; bat: number; sys?: number; amps?: number; limit?: number; src: string }
export interface Opaque { f: Footprint; why: string; nets: number[]; /** Ausgänge, wenn sie am Pinnamen stehen oder das Teil eine Schiene ohne andere Quelle speist */ outs?: number[] }
export interface Stages {
  c: LimitCtx; regs: Reg[]; bridges: Bridge[]; bucks: Leg[]; trafos: Trafo[]; ics: IcStage[]; lows: LowSwitch[]; chargers: Charger[]; opaque: Opaque[]; zeners: ZenerReg[]
  /** Treiber für Leuchtdioden: Netze der Kette, Drossel */ leds: { f: Footprint; nets: number[]; inp: number; coil?: Footprint }[]
  /** Brückengleichrichter: Wechselspannungsseite, Plus */ rects: { f: Footprint; ac: number[]; plus: number }[]
  /** Transistorfelder nach Masse */ arrays: LowSwitch[]
  /** Halbbrücken, deren Mitte auf der Platine bleibt (Motor, Magnet) */ inner: Leg[]
  at(n: number): Footprint[]; role(f: Footprint, n: number): string[]; low(n: number): boolean; /** Masse hinter einem Messwiderstand */ ground(n: number): { net: number; via: Footprint[] } | undefined
  /** Typ für die Anzeige: der Wert, sonst die Bestellnummer */ typ(f: Footprint): string
  /** Metallteil mit nur einem Netz abseits der Masse, an dem eine Leitung hängen kann: Lötfahne, Schraubanschluss, Einpressteil, Stromschiene */ lug(f: Footprint): boolean
  /** Schaltet dieser Transistor, oder regelt er? */ gate(f: Footprint): GateUse
  isPlug(f: Footprint): boolean; plugs(n: number): Footprint[]; text(f: Footprint): string; supply(role: string): boolean
}

/** Steckverbinder, Klemmen, Lötfahnen und Akkuhalter: Hier kommt Strom auf die Platine oder verlässt sie */
export const PLUG = /^(J|P|X|CN|CON|USB|TB|KL|BT|BAT)$/
const PLUG_KIND = new Set(['header', 'socket', 'usb', 'connector', 'terminal', 'jack', 'xt', 'battery', 'rj45'])
const SUPPLY = /^(\+?V(CC|DD|IN|S|M|I|BB|BUS|SUP|MOT|SYS|P|PP|BAT)?[A-Z0-9+]{0,3}|P?V(CC|DD|IN|SUP)[A-Z0-9]*|V\+|\+V.*|\+?\d+V\d?|([AD]|IO|USB)V(DD|CC).*|IN|PWR|VM\d?)$/, NOT_SUPPLY = /^V(SS|EE|REF|OUT|O|B(?!B|US|AT)|GH|GL|NEG|COM|CAP|FB|X|\d?FB)[A-Z0-9]*$|^VCP$|^VOC$/
const TRAFO = /übertrager|uebertrager|trafo|transformer|flyback|gegentakt/i
/** Bausteine mit eingebauter Endstufe: Ton oder Motor. Nur Reihen, deren Ausgänge eine Last treiben */
const POWER_IC: [RegExp, 'ton' | 'motor'][] = [
  [/TPA3[012]\d\d|TPA6\d|TAS5\d|PAM8[46]\d|MAX98\d|MA120\d|TDA(?:7|2)\d{3}|LM386|LM[34]88\d|LM1875|LM675|OPA54\d|SSM\d{4}|NS4150|CS8\d{3}|HT69\d\d/, 'ton'],
  [/A4950|A495\d|A498\d|A39[67]\d|MP65\d\d|TMC2[12]\d\d/, 'motor'],
  [/DRV8[38]\d(?!\d*[A-Z]*RS)|DRV88\d\d|DRV10\d|L29[38]|L62\d|L91\d|TB66\d|TB6549|VNH\d|BTS79|BTN[78]|IFX9|MX15|RZ7889|AT8\d{3}|LMD18|MC3388/, 'motor']
]
const OUT = /^(OUT|VO|O)?[A-Z]*(OUT|VO|O)[A-Z0-9]*[+-]?$|^(OUT|VO|AO|BO|MO|PO)[A-Z0-9]*[+-]?$|^[ABUVW][12]?$|^[ABUVW]O?UT\d?$/
const SWITCH_IC = /TPS22\d|TPS259\d|TPS2[05]\d\d|SY6280|MIC20\d\d|AP2(1[45]|2)\d\d|LOAD.?SWITCH|EFUSE|NCP38\d|LTC43\d\d/i
/** Leistungsschalter zur Plusseite: Der Strom des Ausgangs kommt unverändert aus dem Versorgungsanschluss. Reihen nach Hersteller-Typenschlüssel */
export const HIGH_SIDE = /BTS(5[02]|7[0-8]\d(?!\d*0\b)|4\d|6\d|1[124]\d)\d*|\bVN[DQ]?\d+[A-Z]*|VN[57]E\d|TPS[1-4]H\w+|ITS4\d+|IPS\d{3,4}|AUIPS\d|PROFET|BSP7[56]\d|MC(33|10|12)XS\d|TPS22\d|SY6280|MIC20\d\d|AP2[12]\d\d|NCP38\d|TPS20\d\d|TPS259\d/
/** Transistorfelder nach Masse */
const LOW_ARRAY = /ULN2[08]\d\d|ULQ2|TPIC6\w?595|TBD62\d{3}/
const LINEAR_AMP = /TDA(72|20)\d|LM[34]88\d|LM1875|LM675|LM386|OPA54/
const LED_DRIVER = /PT41\d\d|AL88\d\d|AL58\d\d|CAT4101|LM340[1-79]|LM3414|ZXLD13\d\d|MP24(83|89|67)|BCR4\d\d|LDD-?\d/
const CHARGE_INV = /ICL7660|MAX660|LMC7660|TC7660|LM2776|TPS6040|LTC1144|LM828/

/** Schaltregler als Fertigmodul im Gehäuse eines Linearreglers: Traco TSR, RECOM R-78, Murata OKI-78, Mornsun K78..-R3 und Verwandte */
const SWITCH_MOD = /\bTSR\s?\d|R-?78[A-Z]|OKI-?78|V[XR]O?-?78|K78\w*-\d|P78[A-Z]|MINI-?360/
/** Fertige Platine oder Modul mit eigenen Reglern: Kann Schienen speisen, auch wenn der Baustein darauf bekannt ist */
const BOARD_MOD = /DEV-?KIT|NODE-?MCU|ARDUINO|\bNANO|PRO.?MINI|D1.?MINI|\bPICO|FEATHER|XIAO|TEENSY|BLUE.?PILL|NUCLEO|MODUL|BREAKOUT/
/** Regler mit 1,25 V zwischen Ausgang und ADJ: LM317, LM350, LM338, 1117 und LT108x (Datenblätter dieser Reihen) */
const REF125 = /LM\s?[123]17|LM350|LM338|1117|LT108[3-6]/
export function stagesOf(board: Board, volts?: LimitCtx['volts']): Stages {
  const c = limitCtx(board, volts ? { volts } : {}), seen = new Map<number, Footprint[]>()
  const at = (n: number) => { let l = seen.get(n); if (!l) seen.set(n, l = [...new Set(c.on(n).map(q => q.f))]); return l }
  const roleMemo = new Map<Footprint, Map<number, string[]>>()
  // Bipolartransistor in SOT-223 oder SOT-89 ohne Pinnamen: 1 Basis, 2 und Fahne Kollektor, 3 Emitter (übliche Belegung, wie in thermal/rough.ts)
  const TAB: Record<string, string> = { 1: 'B', 2: 'C', 3: 'E', 4: 'C' }
  const role = (f: Footprint, n: number) => { let m = roleMemo.get(f); if (!m) { const r = c.roles(f), tab = /^(Q|T)$/.test(prefix(f)) && /SOT-?(223|89)/i.test(f.lib) && !isFet(c, f) && ![...r.values()].some(x => /^[BCE]/.test(x)); m = new Map(); for (const p of f.pads) if (p.net && isPin(p)) m.set(p.net, [...(m.get(p.net) ?? []), (tab ? TAB[p.num] : r.get(p.num)) ?? '']); roleMemo.set(f, m) } return m.get(n) ?? [] }
  const text = (f: Footprint) => `${f.value} ${f.props?.LibRef ?? ''} ${mpnOf(f.props ?? {})}`.toUpperCase()
  const far = (f: Footprint, n: number) => c.nets(f).filter(x => x !== n), two = (f: Footprint) => c.nets(f).length === 2
  const isPlug = (f: Footprint) => PLUG.test(prefix(f)) && (!/^(X|P)$/.test(prefix(f)) || PLUG_KIND.has(c.pk(f).kind)) || PLUG_KIND.has(c.pk(f).kind) && !/^(R|L|C|D|Q|U|T|F|SW|S|TP|H|K|JP|LED)$/.test(prefix(f)), plugs = (n: number) => at(n).filter(isPlug)
  // Übliche Bauteile, deren Anschlüsse alle am selben Netz liegen, führen keinen Strom; Messpunkt, Passmarke und Antenne ebenso
  // Ein Prüfpunkt bleibt still, solange er klein ist, nichts von einer Last sagt und nicht der einzige Weg hinter einem Schalter ist
  const point = (f: Footprint, n: number) => !(f.pads.some(p => (p.drill?.d ?? 0) >= 1.2 || Math.min(p.size?.x ?? 0, p.size?.y ?? 0) >= 3) || /LAST|LOAD|MOTOR|PUMP|HEIZ|HEAT|LED|VENTIL|L(Ü|UE)FT|FAN|AKKU|BATT|KABEL|WIRE|LEITUNG|L(Ö|OE)T|SOLDER|ANSCHLUSS|AUSGANG|OUT|STROM/i.test(`${f.value} ${f.lib.split(':').pop()} ${f.descr ?? ''}`) || lows.some(x => x.net === n) && at(n).every(x => /^(Q|T|D|CR|C|R|TP|U|IC)$/.test(prefix(x))))
  const lug = (f: Footprint) => { const l = c.nets(f); if (l.length === 1 && prefix(f) === 'TP' && !c.gnd(l[0])) return !point(f, l[0]); return l.length === 1 && !c.gnd(l[0]) && !isPlug(f) && !c.isIC(f) && !/^(R|RN|RV|RT|NTC|PTC|L|DR|C|EC|CE|D|CR|LED|Z|Q|T|TR|F|FU|FB|K|RL|RE|BZ|SW|S|JP|NT|TP|FID|Y|XTAL|LOGO|ANT|AE|U|IC|BR)$/.test(prefix(f)) }
  const shuntsTo = (n: number, to: (m: number) => boolean) => at(n).filter(f => /^R/.test(prefix(f)) && two(f) && (ohmOf(f) ?? 9) <= 0.5 && to(far(f, n)[0]))
  const ground = (n: number) => { if (c.gnd(n)) return { net: n, via: [] }; const l = shuntsTo(n, c.gnd); return l.length ? { net: far(l[0], n)[0], via: l } : undefined }
  const low = (n: number) => !!ground(n)
  const typ = (f: Footprint) => { const v = f.value.replace(/_C\d+$/, ''), m = mpnOf(f.props ?? {}); return (/[A-Z]{1,}.*\d/.test(v) && !/^\d+(\.\d+)?\s*[kM]?Hz$/i.test(v) || !m ? v : m).slice(0, 26) }
  const supply = (r: string) => SUPPLY.test(r) && !NOT_SUPPLY.test(r)
  /** Stützkondensator ab 100 nF: Dieses Netz ist eine Schiene, kein Zwischenpunkt zweier Schalter */
  const buffered = (n: number) => at(n).some(f => /^(C|EC|CE)$/.test(prefix(f)) && (faradOf(f) ?? 0) >= 0.9e-7)
  const coils = (n: number) => at(n).filter(f => /^(L|DR)$/.test(prefix(f)) && two(f))

  // ---------------------------------------------------------------- Transistoren
  const fets = c.parts.filter(f => isFet(c, f) && c.nets(f).length === 3).map(f => ({ f, ...fetNets(c, f), p: fetChannel(c, f) === 'P' })).filter(q => q.d && q.s && q.g && q.d !== q.s) as { f: Footprint; g: number; d: number; s: number; p: boolean }[]
  // Zwei MOSFETs in einem Gehäuse, Pins S1 G1 D1 und S2 G2 D2. Welcher Kanal es ist, sagt der Typ, sonst nur eine Source an Masse
  for (const f of c.parts) if (/^(Q|T|U)$/.test(prefix(f)) && c.nets(f).length > 3) for (const k of ['1', '2']) { const pin = (x: string) => c.nets(f).filter(n => role(f, n).some(r => r === x + k)), g = pin('G'), d = pin('D'), src = pin('S'); if (g.length !== 1 || d.length !== 1 || src.length !== 1 || d[0] === src[0]) continue; const ch = fetChannel(c, f) ?? (low(src[0]) ? 'N' : undefined); if (ch) fets.push({ f, g: g[0], d: d[0], s: src[0], p: ch === 'P' }) }
  const legs: Leg[] = [], mids = new Set([...fets.map(q => q.d), ...fets.map(q => q.s)])
  for (const m of mids) {
    if (c.gnd(m)) continue
    const ups = fets.filter(q => q.p ? q.d === m : q.s === m), los = fets.filter(q => !q.p && q.d === m)
    for (const T of new Set(ups.map(q => q.p ? q.s : q.d))) for (const B of new Set(los.map(q => q.s))) {
      const u = ups.filter(q => (q.p ? q.s : q.d) === T), l = los.filter(q => q.s === B)
      if (T === B || low(T) || !(low(B) || c.minus(B) || buffered(B)) || !buffered(T) && !((c.v(T) ?? 0) > 0) || u.every(x => l.every(y => x.g === y.g)) && !u.some(x => x.p)) continue
      // Zwei Schalter in Reihe unter einer Last sind keine Brücke: Die Mitte einer Brücke geht irgendwohin
      const goes = at(m).some(f => !fets.some(q => q.f === f) && (isPlug(f) || /^(L|T|TR|DR)$/.test(prefix(f)) || two(f) && LOAD_PART.test(prefix(f)))); if (!goes || legs.some(x => x.mid === m)) continue
      const co = coils(m), o = co.length === 1 ? far(co[0], m)[0] : undefined
      legs.push({ top: T, mid: m, bot: B, ups: u.map(q => q.f), los: l.map(q => q.f), out: o && !c.gnd(o) ? o : m, ...(o && !c.gnd(o) ? { coil: co[0] } : {}) })
    }
  }
  const inLeg = (f: Footprint) => legs.some(l => l.ups.includes(f) || l.los.includes(f))

  const rects: Stages['rects'] = c.parts.filter(f => /^(BR|D|CR|DB|GL)$/.test(prefix(f)) && c.nets(f).length >= 3).flatMap(f => { const l = c.nets(f), pin = (re: RegExp) => l.filter(n => role(f, n).some(r => re.test(r))), plus = pin(/^(\+|V?\+|DC\+|PLUS)$/)[0], ac = pin(/^(~|AC)\/?\d?$/); return plus !== undefined && ac.length ? [{ f, ac, plus }] : [] })
  const leds: Stages['leds'] = [], arrays: LowSwitch[] = [], roleOf = (n: number) => { const k = (board.nets[n] ?? '').replace(/^\//, ''); return (board.plugs?.[k] ?? board.plugs?.['/' + k])?.role }

  // ---------------------------------------------------------------- Übertrager mit Schaltern
  const trafos: Trafo[] = [], opaque: Opaque[] = []
  for (const f of c.parts) {
    const nets = c.nets(f); if (!/^(T|TR|L|TF|XF)$/.test(prefix(f)) || nets.length < 4 || isFet(c, f)) continue
    const driven = nets.map(n => ({ n, q: fets.filter(q => !q.p && q.d === n && low(q.s) && !inLeg(q.f)) })).filter(x => x.q.length), mine = legs.filter(l => nets.includes(l.mid) || at(l.mid).some(k => /^C/.test(prefix(k)) && two(k) && nets.includes(far(k, l.mid)[0])))
    if (!driven.length && !mine.length) { if (TRAFO.test(`${f.value} ${f.lib}`) && nets.some(n => at(n).some(q => c.isIC(q) && role(q, n).some(r => /^(SW|DRAIN|D|LX)\d?$/.test(r))))) opaque.push({ f, why: 'Übertrager an einem Baustein mit eingebautem Schalter', nets }); continue }
    const lowNet = driven[0]?.q[0].s ?? mine[0].bot, g0 = ground(lowNet)?.net, ends = driven.length ? driven.map(x => x.n) : mine.map(l => l.mid)
    const inp = driven.length ? nets.find(n => !ends.includes(n) && !c.gnd(n) && at(n).some(k => /^(C|EC|CE)$/.test(prefix(k)) && c.nets(k).includes(g0 ?? -1) && (faradOf(k) ?? 0) >= 0.9e-7) && !at(n).some(d => /^D/.test(prefix(d)) && role(d, n).some(r => /^A\d?$/.test(r)))) : mine[0].top
    if (inp === undefined || driven.length > 2) { opaque.push({ f, why: 'Übertrager, dessen Primärseite sich nicht zuordnen lässt', nets }); continue }
    const sec = nets.filter(n => !ends.includes(n) && n !== inp && n !== g0), rails = new Map<string, Rail>()
    for (const e of sec) for (const d of at(e)) {
      if (!/^(D|CR|BR)$/.test(prefix(d)) || /TVS|SM[ABC]J|ZENER|BZ/i.test(text(d))) continue
      const a = role(d, e).some(r => /^A\d?$|ANODE/.test(r)), k = role(d, e).some(r => /^(K|C)\d?$|CATHODE/.test(r)); if (a === k) continue
      for (const o of far(d, e)) { if (sec.includes(o) && !c.gnd(o)) continue; const or = role(d, o); if (a ? !or.some(r => /^(K|C)\d?$|CATHODE/.test(r)) : !or.some(r => /^A\d?$|ANODE/.test(r))) continue
        if (c.gnd(o) || !buffered(o)) continue
        const key = `${o}|${a ? 1 : -1}`, r = rails.get(key) ?? { net: o, sign: a ? 1 as const : -1 as const, diodes: [], ends: [], tap: false, aux: false }; if (!r.diodes.includes(d)) r.diodes.push(d); if (!r.ends.includes(e)) r.ends.push(e); rails.set(key, r) }
    }
    const list = [...rails.values()], hasTap = sec.some(n => c.gnd(n)), t = f.value.replace(/,/g, '.')
    // Windungen: „2+2 : 5+5 Wdg.", „10:3", dazu „Hilfswicklung 3 Wdg."
    const w = /(\d+(?:\.\d+)?)(?:\s*\+\s*\d+(?:\.\d+)?)?\s*:\s*(\d+(?:\.\d+)?)(?:\s*\+\s*\d+(?:\.\d+)?)?(?![\d:])/.exec(t), h = /(?:hilf|aux|bias)[a-z]*\s*(\d+)\s*(?:wdg|w|t)/i.exec(t)
    // Die Hauptwicklung ist die mit den stärksten Dioden bzw. an der Mittelanzapfung; eine zweite positive Schiene gehört zur Hilfswicklung
    const power = (r: Rail) => r.diodes.reduce((s, d) => s + d.pads.length, 0) + (r.diodes.some(d => /220|247|263|252|277/.test(d.lib)) ? 100 : 0), plus = list.filter(r => r.sign > 0).sort((a, b) => power(b) - power(a)), main = plus[0]
    for (const r of list) { r.aux = main !== undefined && r !== main && !r.ends.some(e => main.ends.includes(e)); r.tap = hasTap && !r.aux; if (r.sign < 0 && main) r.ends = r.ends.filter(e => main.ends.includes(e) || r.aux) }
    if (!list.length) { opaque.push({ f, why: 'Übertrager ohne erkannte Gleichrichtung', nets }); continue }
    const kind = mine.length ? 'brücke' : driven.length === 2 ? 'gegentakt' : 'sperr'
    trafos.push({ f, kind, inp, low: lowNet, ends, fets: driven.flatMap(x => x.q.map(q => q.f)), shunts: ground(lowNet)?.via ?? [], ...(mine.length ? { legs: mine } : {}), rails: list, ...(w && +w[1] > 0 ? { ratio: +w[2] / +w[1], ...(h ? { aux: +h[1] / +w[1] } : {}) } : {}) })
  }
  const free = legs.filter(l => !trafos.some(t => t.legs?.includes(l)))
  /** Netze, die nur über Sicherung, Ferrit, Messwiderstand oder Brücke zusammenhängen */
  const near = (n: number) => { const seen = [n]; for (const m of seen) for (const f of at(m)) if (two(f) && (/^(F|FU|FB|NT)$/.test(prefix(f)) || /^R/.test(prefix(f)) && (ohmOf(f) ?? 9) <= 0.5)) { const o = far(f, m)[0]; if (!c.gnd(o) && !seen.includes(o)) seen.push(o) } return seen }
  const plugsNear = (n: number) => near(n).flatMap(plugs), roleNear = (n: number, r: string) => near(n).some(m => roleOf(m) === r || r === 'quelle' && plugs(m).some(f => board.plugs?.[`#${f.ref}`]?.role === 'quelle'))
  /** Stecker, der nach seiner Bauart speist: Akku, USB, Netzteilbuchse */
  const feeder = (f: Footprint) => /^(BT|BAT)$/.test(prefix(f)) || ['battery', 'usb', 'jack'].includes(c.pk(f).kind)

  // ---------------------------------------------------------------- Brücken mit Ausgang an Klemmen, sonst Abwärtswandler aus Einzelteilen
  /** Halbbrücke mit Drossel, deren Ausgang eine bekannte kleinere Gleichspannung oder einen Elko ab 4,7 µF nach Masse hat, ist ein Abwärtswandler und kein Verstärker */
  const isBuck = (l: Leg) => { if (!l.coil || !low(l.bot)) return false; const vo = c.volts.get(l.out)?.nom, vi = c.volts.get(l.top)?.nom; return vo !== undefined && vo > 0 && (vi === undefined || vo < 0.95 * vi) || at(l.out).some(f => /^(C|EC|CE)$/.test(prefix(f)) && (faradOf(f) ?? 0) >= 4.6e-6 && far(f, l.out).some(c.gnd)) }
  // Liegt die Speisung am Drosselende und an der oberen Schiene keine, arbeitet dieselbe Schaltung aufwärts
  // Klemmen hinter einer Sicherung zählen mit: An beiden Seiten Klemmen heißt abwärts, außer die Seite mit der kleinen Spannung speist nach Bauart oder Angabe
  const up = free.filter(l => { const vo = c.volts.get(l.out)?.nom, vt = c.volts.get(l.top)?.nom; return !!l.coil && low(l.bot) && plugsNear(l.out).length > 0 && buffered(l.top) && vo !== undefined && vt !== undefined && vt > 1.05 * vo && !roleNear(l.top, 'quelle') && !roleNear(l.out, 'last') && (roleNear(l.out, 'quelle') || !plugsNear(l.top).length || !plugs(l.top).length && plugsNear(l.out).some(feeder) && !plugsNear(l.top).some(feeder)) })
  const toPlug = free.filter(l => !up.includes(l) && plugs(l.out).length && !isBuck(l)), bucks = free.filter(l => !up.includes(l) && !toPlug.includes(l) && l.coil), bridges: Bridge[] = []
  // Zusammen gehören Zweige nur mit Beleg: gemeinsamer Stecker, Filter oder Entstörglied dazwischen, einzelne Lötfahnen ohne eigene Masse
  const lone = (n: number) => plugs(n).every(f => c.nets(f).length === 1)
  const linked = (a: Leg, b: Leg) => plugs(a.out).some(f => c.nets(f).includes(b.out)) || lone(a.out) && lone(b.out) || at(a.out).some(f => /^(C|R)$/.test(prefix(f)) && two(f) && far(f, a.out)[0] === b.out)
  const rest = [...toPlug]
  while (rest.length) {
    const a = rest.shift()!, same = rest.filter(b => b.top === a.top && !!b.coil === !!a.coil), take = (l: Leg[], kind: Bridge['kind']) => { for (const x of l) if (x !== a) rest.splice(rest.indexOf(x), 1); bridges.push({ kind, legs: [a, ...l.filter(x => x !== a)], top: a.top, bot: a.bot, filter: !!a.coil }) }
    const group = [a]; for (const x of group) for (const b of same) if (!group.includes(b) && linked(x, b)) group.push(b)
    const pair = group.find(b => b !== a && linked(a, b))
    if (!a.coil && group.length === 3) take(group.slice(1), 'dreh'); else if (pair) take([pair], 'voll'); else take([], 'halb')
  }

  // ---------------------------------------------------------------- Regler, Netzteile, Lader
  const regs: Reg[] = [], chargers: Charger[] = [], ics: IcStage[] = []
  for (const l of up) regs.push({ kind: 'aufwärts', f: l.los[0], inp: l.out, out: l.top, sw: l.mid, coil: l.coil!, diode: l.ups[0], shunts: ground(l.bot)?.via ?? [], low: l.bot, v: c.volts.get(l.top)?.nom, text: typ(l.los[0]) })
  // Ein Transistor, eine Drossel und eine Diode an einem Knoten: Die Lage der Diode sagt, ob auf- oder abwärts gewandelt wird
  const diodesAt = (n: number) => at(n).filter(f => /^(D|CR)$/.test(prefix(f)) && !/TVS|ZENER|LED/i.test(`${f.value} ${f.lib}`) && c.nets(f).length === 2).map(f => ({ f, ...diodeNetsOf(c.board, f) }))
  for (const m of mids) {
    if (c.gnd(m) || at(m).some(f => /^(C|EC|CE)$/.test(prefix(f)) && (faradOf(f) ?? 0) >= 0.9e-7 && far(f, m).some(low)) || legs.some(l => l.mid === m)) continue
    const co = coils(m).filter(f => !trafos.some(t => t.f === f)); if (!co.length) continue
    const lo = fets.filter(q => !q.p && q.d === m && low(q.s)), hi = fets.filter(q => (q.p ? q.d : q.s) === m && !low(q.p ? q.s : q.d)), ds = diodesAt(m)
    if (!lo.length && !hi.length) continue
    const n = far(co[0], m)[0], boost = ds.find(d => d.a === m && d.k !== n && !c.gnd(d.k) && buffered(d.k)), free = ds.find(d => d.k === m && low(d.a))
    // Freilaufdiode zurück zur eigenen Schiene: eine geschaltete Spule, kein Wandler
    if (lo.length && !hi.length && co.length === 1 && ds.some(d => d.a === m && d.k === n)) continue
    if (lo.length && !hi.length && co.length === 1 && boost) regs.push({ kind: 'aufwärts', f: lo[0].f, inp: n, out: boost.k, sw: m, coil: co[0], diode: boost.f, shunts: ground(lo[0].s)?.via ?? [], low: lo[0].s, ...(c.volts.get(boost.k) ? { v: c.volts.get(boost.k)!.nom } : {}), text: typ(lo[0].f) })
    else if (hi.length && !lo.length && co.length === 1 && free) regs.push({ kind: 'abwärts', f: hi[0].f, inp: hi[0].p ? hi[0].s : hi[0].d, out: n, sw: m, coil: co[0], diode: free.f, ...(c.volts.get(n) ? { v: c.volts.get(n)!.nom } : {}), text: typ(hi[0].f) })
    else opaque.push({ f: (lo[0] ?? hi[0]).f, why: `Transistor und Drossel ${co[0].ref} an einem Schaltknoten, Art des Wandlers nicht erkannt`, nets: [lo.length ? n : hi[0].p ? hi[0].s : hi[0].d, m] })
  }
  for (const f of c.parts) {
    const p = prefix(f), t = text(f); if (isPlug(f) || /^(R|C|L|D|Q|F|FB|FU|TP|H|LED|Y|SW|S|K|JP|RT|RV|FID)$/.test(p) || trafos.some(x => x.f === f)) continue
    const nets = c.nets(f), by = (re: RegExp) => [...new Set(f.pads.filter(q => q.net && isPin(q) && re.test(c.roles(f).get(q.num) ?? '')).map(q => q.net))], d = c.data(f)
    const ch = CHARGER.find(x => x.re.test(t))
    /** BQ2407x: Eingangsgrenze aus EN1 und EN2 (Tabelle „EN1/EN2 Settings", TI SLUS810): 0/0 = 100 mA, 1/0 = 500 mA, 0/1 = 1610 AΩ/R an ILIM, 1/1 = aus */
    const bqLimit = (pin: (re: RegExp) => number[]): { limit?: number } => { const [e1, e2, il] = [/^EN1$/, /^EN2$/, /^ILIM$/].map(re => pin(re)[0]), hi = (n?: number) => n === undefined ? undefined : c.gnd(n) ? false : (c.v(n) ?? 0) > 1.4 ? true : undefined, a = hi(e1), b = hi(e2), R = il === undefined ? undefined : at(il).filter(q => /^R/.test(prefix(q)) && two(q) && c.gnd(far(q, il)[0])).map(ohmOf)[0]; return a === undefined || b === undefined ? {} : !b ? { limit: a ? 0.5 : 0.1 } : !a && R ? { limit: 1610 / R } : {} }
    if (ch) {
      const inp = by(/^(V?IN|VCC|V?BUS|VDD)\d?$/)[0], bat = by(/^V?BAT\d?$/)[0], sys = by(/^(OUT|SYS|VSYS)$/)[0], set = by(ch.pin)[0], R = set === undefined ? undefined : at(set).filter(q => /^R/.test(prefix(q)) && two(q) && c.gnd(far(q, set)[0])).map(ohmOf)[0]
      if (inp && bat) { chargers.push({ f, inp, bat, ...(sys ? { sys } : {}), ...(R ? { amps: Math.min(ch.max, ch.k / R) } : {}), ...(/BQ2407\d/.test(t) ? bqLimit(by) : {}), src: ch.src }); continue }
    }
    if (d?.cls === 'psu' || /^(PS|PSU)$/.test(p) && by(/^(AC|L|N|AC\/[LN])/).length === 2) {
      const ac = by(/^AC\/?[LN12]?$|^AC\/?\(?[LN]\)?$|^[LN]$/), o = by(/^(\+V?O(UT)?|\+V|V\+|VO\+?|VOUT\+?|\+)$/)[0], r = by(/^(-V?O(UT)?|-V|V-|COM|GND|-)$/)[0]
      if (ac.length === 2 && o) { regs.push({ kind: 'netzteil', f, inp: ac[0], inp2: ac[1], out: o, ret: r, v: c.v(o), text: typ(f), ...(psuWatts(t) && c.v(o) ? { max: psuWatts(t)! / c.v(o)! } : {}) }); continue }
    }
    // Invertierender Wandler: Der Masseanschluss des Schaltreglers liegt auf der negativen Ausgangsschiene
    const vee = nets.find(n => (c.volts.get(n)?.nom ?? 0) < 0 && role(f, n).some(r => /^(GND\w*|VSS|PGND)$/.test(r))), vin0 = by(/^\+?P?VIN\d?$|^IN$|^VCC$/)[0], sw0 = by(/^(SW|OUT|PH|LX|VSW|OUTPUT)\d?$/).find(n => coils(n).length)
    if (vee !== undefined && vin0 !== undefined && sw0 !== undefined && dcdcOf(t)) { regs.push({ kind: 'aufab', f, inp: vin0, out: vee, sw: sw0, coil: coils(sw0)[0], v: c.volts.get(vee)!.nom, text: typ(f) }); continue }
    if (CHARGE_INV.test(t)) { const i = by(/^(V\+|\+V|V?IN|VCC|VDD)$/)[0], o = by(/^V?OUT$/)[0]; if (i !== undefined && o !== undefined && !c.gnd(o)) { regs.push({ kind: 'ladungspumpe', f, inp: i, out: o, v: c.volts.get(o)?.nom ?? -(c.v(i) ?? 0), text: typ(f) }); continue } }
    if (LOW_ARRAY.test(t)) { const g0 = by(/^(GND|E|COM_E|PGND)$/).find(c.gnd) ?? nets.find(c.gnd); if (g0 !== undefined) for (const n of by(/^(OUT|O|\d?C|DRAIN)\d*$/)) if (!c.gnd(n) && !((c.v(n) ?? 0) > 0)) arrays.push({ net: n, f: [f], ret: g0 }); continue }
    // Konstantstromquelle für Leuchtdioden: Die Kette liegt zwischen der Schiene (meist hinter dem Messwiderstand) und der Drossel am Schaltausgang
    if (LED_DRIVER.test(t)) {
      const vin = by(/^P?V(IN|CC|DD)\d?$|^IN$/)[0], out = by(/^(SW|LX|LED\w*|DRAIN|OUT|IOUT|D)\d?$/)[0]
      if (vin !== undefined && out !== undefined) {
        const coil = coils(out)[0], end = coil ? far(coil, out)[0] : out, plug = plugs(end).find(q => c.nets(q).some(x => x !== end && !c.gnd(x))), other = plug && c.nets(plug).find(x => x !== end && !c.gnd(x))
        if (other !== undefined) { leds.push({ f, nets: [other, end], inp: vin, ...(coil ? { coil } : {}) }); continue }
      }
    }
    const g = regulatorNets(board, f, c.gnd, c.roles(f)), row = regRow(t)
    if (g?.inp && g.out && g.inp !== g.out) {
      const vi = c.v(g.inp), vo = c.v(g.out) ?? g.v, coil = g.sw ? coils(g.sw)[0] : undefined
      const kind: Reg['kind'] = g.topo === 'buck' ? 'abwärts' : g.topo === 'boost' ? row?.bb || by(/^(L|LX|SW)[12]$/).length === 2 ? 'aufab' : 'aufwärts' : vi !== undefined && vo !== undefined && vo > vi * 1.05 ? 'ladungspumpe' : SWITCH_MOD.test(t) ? 'abwärts' : 'linear'
      // LM317 als Stromquelle: Der Widerstand liegt zwischen OUT und ADJ, von dort führt keiner nach Masse
      const adj = kind === 'linear' && REF125.test(t) ? by(/^(ADJ\w*|V?ADJ)$/)[0] : undefined, set = adj === undefined ? undefined : at(adj).find(q => /^R/.test(prefix(q)) && two(q) && far(q, adj)[0] === g.out && (ohmOf(q) ?? 0) > 0 && ohmOf(q)! <= 125)
      const cc = set && !at(adj!).some(q => /^(R|RV)$/.test(prefix(q)) && q !== set && far(q, adj!).some(c.gnd)) ? { amps: 1.25 / ohmOf(set)!, net: adj!, r: set } : undefined, tsr = /\bTSR\s?(\d(?:\.\d)?)/.exec(t)
      const max = d?.ioutMax ?? (tsr ? +tsr[1] : undefined) ?? (row?.ilim ? row.ilim[2] ?? row.ilim[1] * 1.3 : undefined)
      regs.push({ kind, f, inp: g.inp, out: g.out, ...(g.sw ? { sw: g.sw } : {}), ...(coil ? { coil } : {}), ...(max ? { max } : {}), ...(vo !== undefined ? { v: vo } : {}), ...(cc ? { cc } : {}), text: typ(f) }); continue
    }
    // Wandlermodul mit getrenntem Ausgang (B0505S und Verwandte): eigene Masse auf der Ausgangsseite
    const mi = by(/^\+?V?IN\+?$/)[0], mo = by(/^(\+?V?O(UT)?\+?|\+VO?)$/)[0], ro = by(/^(-V?O(UT)?|-V|0V|COM)$/)[0]
    if (mi && mo && ro && mi !== mo && c.nets(f).some(n => c.gnd(n) && n !== ro)) { const m = /[A-Z](\d\d)(\d\d)[A-Z]/.exec(t); regs.push({ kind: 'getrennt', f, inp: mi, out: mo, ret: ro, text: typ(f) || 'Wandlermodul', ...(m ? { v: +m[2] } : {}), ...(/1W/.test(t + f.lib.toUpperCase()) && m ? { max: 1 / +m[2] } : {}) }); continue }
    // Endstufe im Baustein: Ausgänge, die direkt oder über Drosseln an Klemmen führen
    const pow = POWER_IC.find(([re]) => re.test(t))
    if (pow) {
      const inp = nets.filter(n => !c.gnd(n) && role(f, n).some(r => /^(P?VCC|P?VDD|VM\w*|VBB\w*|VS|VP|VIN|VMOT\w*|V\+|\+V|AVCC)[A-Z]?\d?$/.test(r))).sort((a, b) => (c.v(b) ?? 0) - (c.v(a) ?? 0) || role(f, b).length - role(f, a).length)[0]
      const outs = nets.filter(n => !c.gnd(n) && role(f, n).some(r => OUT.test(r) && !supply(r))).map(n => { if (plugs(n).length) return { n, pin: n, coil: undefined as Footprint | undefined }; const l = at(n).filter(q => q !== f && two(q) && (/^(L|FB|DR|F)$/.test(prefix(q)) || /^(C|EC|CE)$/.test(prefix(q)) && (faradOf(q) ?? 0) >= 4.7e-5) && plugs(far(q, n)[0]).length)[0]; return l ? { n: far(l, n)[0], pin: n, coil: l } : undefined }).filter((x): x is NonNullable<typeof x> => !!x)
      const pairs: IcStage['pairs'] = [], left = outs.filter((x, i, a) => a.findIndex(y => y.n === x.n) === i)
      while (left.length) { const a = left.shift()!, k = left.findIndex(b => plugs(a.n).some(q => c.nets(q).includes(b.n) && c.nets(q).filter(n => outs.some(o => o.n === n)).length <= 2 || c.nets(q).indexOf(b.n) === c.nets(q).indexOf(a.n) + 1)), b = k < 0 ? undefined : left.splice(k, 1)[0]; pairs.push({ kind: pow[1], outs: [a, ...(b ? [b] : [])].map(x => x.n), pins: [a, ...(b ? [b] : [])].map(x => x.pin), coils: [a, b].flatMap(x => x?.coil ? [x.coil] : []) }) }
      const neg = nets.filter(n => (c.volts.get(n)?.nom ?? 0) < 0).sort((a, b) => role(f, b).length - role(f, a).length)[0], loose = nets.filter(n => !c.gnd(n) && role(f, n).some(r => OUT.test(r) && !supply(r) && !/^(V[+-]|VS[+-]?|VEE|VM\w*|VO?REF)$/.test(r)) && !pairs.some(q => q.pins.includes(n) || q.outs.includes(n)) && n !== inp && n !== neg)
      if (inp && pairs.length) { ics.push({ f, inp, pairs, name: typ(f), loose, ...(neg !== undefined ? { neg } : {}), ...(LINEAR_AMP.test(t) ? { ab: true as const } : {}) }); continue }
      if (inp && !pairs.length && pow[1] === 'motor' && nets.some(n => plugs(n).length && !c.gnd(n) && n !== inp)) { opaque.push({ f, why: 'Leistungsbaustein, dessen Ausgänge sich nicht zuordnen lassen', nets: [inp, ...nets.filter(n => n !== inp && !c.gnd(n) && role(f, n).some(supply) && !role(f, n).some(r => OUT.test(r)))] }); continue }
    }
    // Ein- und Ausgang, aber kein bekannter Regler: Der Leistungsbaum fragt nach der Leistung
    const i2 = by(/^\+?V?IN\d?\+?$/)[0], o2 = by(/^\+?V?OUT\d?\+?$/)[0]
    if (i2 && o2 && i2 !== o2 && !c.gnd(i2) && !c.gnd(o2) && !SWITCH_IC.test(`${t} ${f.descr ?? ''}`) && (buffered(o2) || plugs(o2).length) && (buffered(i2) || plugs(i2).length)) opaque.push({ f, why: 'Baustein mit Ein- und Ausgang, dessen Art nicht bekannt ist', nets: [...new Set([i2, ...nets.filter(n => n !== o2 && !c.gnd(n) && role(f, n).some(r => /^V?BAT[A-Z]*\d?$/.test(r))), o2])], outs: [o2] })
  }

  // ---------------------------------------------------------------- geschaltete Ausgänge: Last zwischen einer Schiene und dem Transistor nach Masse
  // Endstufe Klasse AB aus Einzeltransistoren: oben ein Emitterfolger an der positiven, unten einer an der negativen Schiene oder Masse, dazwischen die Klemme
  const bip = c.parts.filter(f => /^(Q|T)$/.test(prefix(f)) && c.nets(f).length === 3).map(f => { const l = c.nets(f), pin = (re: RegExp) => l.find(n => role(f, n).some(r => re.test(r))); return { f, c: pin(/^(C|COLLECTOR|D|DRAIN)$/), e: pin(/^(E|EMITTER|S|SOURCE)$/), b: pin(/^(B|BASE|G|GATE)$/) } }).filter((q): q is { f: Footprint; c: number; e: number; b: number } => !!q.c && !!q.e && !!q.b)
  const outsOf = (e: number) => [{ n: e, r: [] as Footprint[] }, ...at(e).filter(f => /^R/.test(prefix(f)) && two(f) && (ohmOf(f) ?? 9) <= 2).map(f => ({ n: far(f, e)[0], r: [f] }))].filter(x => !c.gnd(x.n))
  for (const a of bip) if ((c.volts.get(a.c)?.nom ?? 0) > 0 && !legs.some(l => l.ups.includes(a.f))) for (const z of bip) {
    if (z === a || a.b === z.b && a.c === z.c || !((c.volts.get(z.c)?.nom ?? 1) < 0 || low(z.c)) || ics.some(x => x.push?.up === a.f || x.push?.lo === z.f)) continue
    const hit = outsOf(a.e).flatMap(x => outsOf(z.e).filter(y => y.n === x.n).map(y => ({ n: x.n, ru: x.r, rl: y.r })))[0]; if (!hit) continue
    const co = plugs(hit.n).length ? undefined : at(hit.n).find(q => two(q) && (/^(L|FB|F|R)$/.test(prefix(q)) || /^(C|EC|CE)$/.test(prefix(q)) && (faradOf(q) ?? 0) >= 4.7e-5) && plugs(far(q, hit.n)[0]).length), out = co ? far(co, hit.n)[0] : hit.n; if (!plugs(out).length || c.gnd(out)) continue
    ics.push({ f: a.f, inp: a.c, pairs: [{ kind: 'ton', outs: [out], pins: [hit.n], coils: co ? [co] : [] }], name: `Endstufe ${a.f.ref}, ${z.f.ref}`, loose: [], ab: true, ...(c.gnd(z.c) || low(z.c) ? {} : { neg: z.c }), push: { up: a.f, lo: z.f, ups: hit.ru, los: hit.rl, upNet: a.e, loNet: z.e } })
  }
  const lows: LowSwitch[] = [...arrays], busy = new Set([...trafos.flatMap(t => t.fets), ...legs.flatMap(l => [...l.ups, ...l.los]), ...regs.map(r => r.f), ...ics.flatMap(x => x.push ? [x.push.up, x.push.lo] : []), ...opaque.map(x => x.f)]), regSw = new Set(regs.flatMap(r => r.sw ? [r.sw] : []))
  const sink = (f: Footprint, d: number, s: number) => { const g = ground(s); if (!g || c.gnd(d) || regSw.has(d)) return; const old = lows.find(l => l.net === d); if (old) old.f.push(f); else lows.push({ net: d, f: [f], ret: g.net }) }
  for (const q of fets) if (!busy.has(q.f) && !q.p && !low(q.d) && low(q.s)) sink(q.f, q.d, q.s)
  for (const f of c.parts) if (/^(Q|T)$/.test(prefix(f)) && !isFet(c, f)) { const n = c.nets(f), k = n.find(x => role(f, x).some(r => /^C\d?$|COLLECTOR/.test(r))), e = n.find(x => role(f, x).some(r => /^E\d?$|EMITTER/.test(r))); if (k && e && low(e) && !low(k)) sink(f, k, e) }
  // ---------------------------------------------------------------- Z-Diode als Querregler: Kathode hinter einem Widerstand an einer höheren Schiene
  const zeners: ZenerReg[] = []
  for (const f of c.parts) if (/^(D|CR|Z|ZD|VR)$/.test(prefix(f)) && two(f) && ZENER_RE.test(text(f)) && !/TVS|SM[ABC]J|P6KE|SMF/.test(text(f))) {
    const { a, k } = diodeNetsOf(board, f), v = zenerModel(text(f))?.el.bv, g = a && ground(a); if (!k || !g || !v || c.gnd(k)) continue
    const rs = at(k).filter(q => /^R/.test(prefix(q)) && two(q) && (ohmOf(q) ?? 0) > 0.5 && ohmOf(q)! <= 2200 && !c.gnd(far(q, k)[0]) && (c.v(far(q, k)[0]) ?? 0) > 1.05 * v && supplied(far(q, k)[0])); if (!rs.length) continue
    const inp = far(rs[0], k)[0], r = rs.filter(q => far(q, k)[0] === inp); zeners.push({ d: f, r, inp, out: k, v, ohm: 1 / r.reduce((s, q) => s + 1 / ohmOf(q)!, 0), ret: g.net })
  }
  // ---------------------------------------------------------------- Module und unbekannte Regler: Ein Baustein an zwei Schienen, von denen nur eine eine bekannte Quelle hat, speist die andere
  const known = new Set([...regs, ...chargers, ...ics, ...opaque, ...trafos, ...leds].map(x => x.f).concat(arrays.flatMap(x => x.f)))
  const made = new Set([...regs.map(r => r.out), ...bucks.map(l => l.out), ...trafos.flatMap(t => t.rails.map(r => r.net)), ...chargers.flatMap(x => x.sys ? [x.sys] : []), ...opaque.flatMap(x => x.outs ?? [])].flatMap(near))
  for (const f of c.parts) {
    const p = prefix(f), t = text(f); if (known.has(f) || isPlug(f) || !(c.isIC(f) || c.pk(f).kind === 'module' || /^(U|IC|A|MOD|N|PS|VR)$/.test(p)) || SWITCH_IC.test(t) || HIGH_SIDE.test(t) || LOW_ARRAY.test(t) || /MUX|TPS21[12]\d|ISO\d|ADUM|SI86/.test(t)) continue
    if ((icDraw(t)?.sure || POWER_IC.some(([re]) => re.test(t))) && !BOARD_MOD.test(t)) continue
    const l = c.nets(f).filter(n => !c.gnd(n) && (c.volts.get(n)?.nom ?? 0) > 0 && supplied(n)); if (l.length < 2) continue
    const told = (n: number) => roleNear(n, 'quelle') || near(n).some(m => Object.entries(board.netVolts ?? {}).some(([k, v]) => v.source === 'nutzer' && k.replace(/^\//, '') === (board.nets[m] ?? '').replace(/^\//, '')))
    const rank = (n: number) => { const r = role(f, n); return (told(n) ? 1000 : 0) - (roleNear(n, 'last') ? 1000 : 0) + (made.has(n) ? 200 : 0) + (plugsNear(n).some(feeder) ? 100 : 0) + (r.some(x => /^(\+?P?V?IN\d?\+?|V?BUS|VUSB|USB\w*|VMOT\w*|RAW)$/.test(x)) ? 50 : 0) + (plugsNear(n).length ? 10 : 0) - (r.some(x => /OUT/.test(x)) ? 100 : 0) + Math.min(9, (c.volts.get(n)?.nom ?? 0) / 100) }
    const [inp, ...rest] = [...l].sort((a, b) => rank(b) - rank(a))
    const outs = rest.filter(n => !made.has(n) && !told(n) && !plugsNear(n).some(feeder) && at(n).some(q => q !== f && !/^(C|EC|CE|TP)$/.test(prefix(q))) && role(f, n).every(x => !x || /^\d+$|OUT|^\+?\d+V\d*$|^\+?\d\.\dV$|REG|LDO|^VO/.test(x))); if (!outs.length) continue
    opaque.push({ f, why: 'Speist eine Schiene ohne andere Quelle, seine Art ist nicht bekannt', nets: [inp, ...outs], outs }); outs.forEach(n => near(n).forEach(m => made.add(m)))
  }
  /** Netz mit benannter, eingetragener oder erzeugter Spannung, kein Teiler */
  function supplied(n: number) { return !!c.volts.get(n)?.sources.some(x => x.nom !== 0 && ['name', 'vorgabe', 'regler', 'usb', 'batterie', 'weiter', 'diode', 'umschalter'].includes(x.kind)) }
  const uses = new Map<Footprint, GateUse>(), gate = (f: Footprint) => { let u = uses.get(f); if (!u) uses.set(f, u = gateUse({ on: at, nets: c.nets, roles: c.roles, text, name: n => (board.nets[n] ?? '').replace(/^\//, ''), volts: n => c.volts.get(n)?.nom, gnd: c.gnd, cls: g => isFet(c, g) ? 'mosfet' : c.data(g)?.cls ?? (/^(Q|T)$/.test(prefix(g)) ? 'bjt' : undefined), channel: g => fetChannel(c, g) }, f)); return u }
  return { gate, c, regs, bridges, bucks, trafos, ics, lows, chargers, opaque, zeners, leds, rects, arrays, inner: free.filter(l => !up.includes(l) && !toPlug.includes(l) && !bucks.includes(l)), at, role, low, ground, typ, isPlug, lug, plugs, text, supply }
}
/** Nennleistung eines Printnetzteils aus der Typenbezeichnung (IRM-05-5 = 5 W, HLK-PM01 = 3 W, HLK-5M05 = 5 W) */
function psuWatts(t: string): number | undefined { const m = /IRM-?(\d\d)/.exec(t) ?? /HLK-?(\d+)M/.exec(t); return m ? +m[1] : /HLK-?PM/.test(t) ? 3 : undefined }
