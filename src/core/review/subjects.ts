// Was müsste jede Zusammenspiel-Regel auf dieser Platine ansehen? Bestimmt nach Bezeichner, Pinnamen, Pinzahl, Bauform und Lage im Netz, absichtlich weiter und
// unabhängig von der Erkennung in der Regel selbst: Übersieht die Regel ein Teil, das hier steht, wird daraus „nicht geprüft" statt Schweigen.
import { isPin, type Footprint } from '../model'
import { netLeaf } from '../netNames'
import { espChip, isMcuName } from '../parts/mcuPins'
import { isCoaxJack } from '../parts/coax'
import { ohmOf } from '../parts/resolve'
import { isSingles, LIMIT_PIN } from '../parts/stageParts'
import { isFet, prefix, type LimitCtx } from './derating'
import type { Subject } from './outcome'
import { FILTER_MAX, fourPole, SENSE_MAX, sensing, THROUGH } from './shunts'
import { legsOf, switchesOf } from './switches'
import type { ValueCtx } from './valueRules'

type Ctx = LimitCtx
const pins = (f: Footprint) => f.pads.filter(p => isPin(p) && p.net), nameOf = (f: Footprint) => `${f.value} ${f.props.LibRef ?? ''} ${f.props.Description ?? ''}`.toUpperCase()
const roles = (c: Ctx, f: Footprint) => pins(f).map(p => ({ p, r: (c.roles(f).get(p.num) ?? '').toUpperCase().replace(/[~{}\s]/g, '') }))
/** Baustein, auch wenn der Bezeichner nicht U lautet: Modul oder viele Anschlüsse, und keines der üblichen anderen Teile */
export const chipLike = (c: Ctx, f: Footprint) => c.isIC(f) || c.pk(f).kind === 'module' || pins(f).length >= 5 && !/^(R|RN|C|CN|L|D|Q|T|TR|K|RL|J|P|X|Y|USB|CON|TB|SW|S|F|FB|LED|TP|H|MH|FID|BT|M)$/.test(prefix(f))
export const isController = (f: Footprint) => isMcuName(f) || !!espChip(f)

// ---------------------------------------------------------------- Quarz: zwei Signalpins, keine Versorgung
const XTAL_NAME = /CRYSTAL|QUARZ|XTAL|RESONATOR|HC-?49|32[.,]768|(?<![A-Z])OSC[-_]|(?<![A-Z\d.,])\d+([.,]\d+)?\s*[MK]HZ/, XTAL_PIN = /^(OSC|XTAL|XT|X)_?(32K?_?)?[A-Z]{0,3}_?(IN|OUT|[INOPQ12])?$|OSC(32)?_?(IN|OUT)|XTAL/
export function looksCrystal(c: Ctx, f: Footprint): boolean {
  const n = c.nets(f), p = pins(f).length; if (p < 2 || p > 4 || /^(R|RN|RT|RV|VR|VAR|MOV|NTC|PTC|TH|C|L|FB|D|LED|ZD|TP|J|P|CN|K|F|SW|H|JP|NT|BZ|LS|BT|ANT|AE|M)$/.test(prefix(f))) return false
  const live = n.filter(q => !c.gnd(q)); if (live.length !== 2 || live.some(q => (c.v(q) ?? 0) !== 0 && !c.sw(q)) || roles(c, f).some(({ r }) => /^(VCC|VDD|OUT|OE|E\/?D|ST|CLK|G|GATE|B|BASE|D|S)$/.test(r))) return false
  const text = `${nameOf(f)} ${f.lib.toUpperCase()}`; if (/OSCILLATOR|TCXO|VCXO|MEMS/.test(text) && !/CRYSTAL/.test(text)) return false
  if (XTAL_NAME.test(text) || /^(Y|X|XT|XTAL|QZ)$/.test(prefix(f))) return true
  // Beide Pins an Oszillatoranschlüssen desselben Bausteins
  return c.parts.some(u => chipLike(c, u) && live.every(q => c.on(q).some(o => o.f === u && XTAL_PIN.test((c.roles(u).get(o.pad.num) ?? '').toUpperCase()))))
}

// ---------------------------------------------------------------- Jedes Gate
const BJT = /NPN|PNP|DARLINGTON|^(BC\d|MMBT|MMSS|PMBT|2N[2-6]\d{3}|S?S8[05]50|BCX|BD\d|TIP|FMMT|KSC|SBC|MJD|DT[AC]\d)/
export function gates(x: ValueCtx): Subject[] {
  const c = x.limits, known = switchesOf(c), out: Subject[] = known.map(q => ({ ref: q.f.ref, id: q.id }))
  for (const f of c.parts) {
    if (known.some(q => q.f === f) || looksCrystal(c, f)) continue
    const r = roles(c, f).map(q => q.r), gate = r.some(q => /^(G|GATE)(_?[1-4A-DNP])?$/.test(q)) && r.some(q => /^(S|D|SOURCE|DRAIN|C|E|COLLECTOR|EMITTER)(_?[1-4A-DNP])?$/.test(q))
    if (/^(Q|T|M)$/.test(prefix(f)) ? gate || prefix(f) === 'Q' && pins(f).length >= 3 && !BJT.test(f.value.toUpperCase()) && c.data(f)?.cls !== 'bjt' && !r.some(q => /^(B|BASE|MT\d|T1|T2|A|K)$/.test(q)) : gate && pins(f).length >= 3 && chipLike(c, f)) out.push({ ref: f.ref })
  }
  return out
}
/** Schalter, die gegeneinander arbeiten können */
export const bridgeGates = (x: ValueCtx): Subject[] => legsOf(x.limits).flatMap(b => [...b.hi, ...b.lo]).map(q => ({ ref: q.f.ref, id: q.id }))
/** Bausteine mit Anlaufkondensator an einem Wandler */
export const softStarts = (x: ValueCtx): Footprint[] => { const c = x.limits; return c.parts.filter(f => c.isIC(f) && roles(c, f).some(({ p, r }) => /^(N?SS|SS\/?TRK?|SS_?TR|SOFT-?_?START|CSS|TR\/?SS|SS\/TRACK)$/.test(r) && c.on(p.net).some(q => /^C/.test(prefix(q.f)))) && pins(f).some(p => c.on(p.net).some(q => prefix(q.f) === 'L'))) }

// ---------------------------------------------------------------- Messwiderstände und was daran misst
const isRes = (c: Ctx, f: Footprint) => /^(R|SH|SHUNT)/.test(prefix(f)) && !/^(RN|RT|RV|RL|RY|RELAY)$/.test(prefix(f)) && c.nets(f).length === 2
/** Netze, die über einen Filterwiderstand mit n verbunden sind */
const filtered = (c: Ctx, n: number, not: Footprint) => [n, ...c.on(n).filter(q => q.f !== not && isRes(c, q.f)).filter(q => { const o = ohmOf(q.f); return o !== undefined && o >= 0.5 && o <= FILTER_MAX }).map(q => c.far(q.f, n)[0]).filter(m => !c.gnd(m) && c.v(m) === undefined)]
/** Jeder Widerstand unter 1 Ω, auch vierpolig, dazu bis 10 Ω, was unmittelbar an einem Messeingang hängt; Brücken mit 0 Ω nicht */
export function lowOhms(x: ValueCtx): Footprint[] {
  const c = x.limits; return c.parts.filter(f => { if (fourPole(c, f)) return true; const o = isRes(c, f) ? ohmOf(f) : undefined; return o !== undefined && o > 0 && (o < 1 || o <= SENSE_MAX && c.nets(f).some(c.gnd) && c.nets(f).some(n => !c.gnd(n) && c.on(n).some(q => sensing(c, q.f, c.roles(q.f).get(q.pad.num) ?? '', q.pad.num)))) })
}
const POWER = /^(P?V(IN(?!_?[PN+-])|CC|DD|M|S|BB|BAT|MOT|SUP|OUT|CP|S\d)[A-Z\d]*|[AD]VDD|IN\d?|OUT.*|SW\d?|LX\d?|PH(ASE)?\d?|P?GND.*|A?GND|EP|SL[A-D\d]?|LS[A-D\d]?|SH[A-D\d]?|S\d?|D\d?|VDRAIN|EN|NC|FB\d?|VSENSE)$/
/** Anschlüsse eines Bausteins an einem der beiden Enden, die messen können; der Rückweg über Masse zählt nicht */
const listeners = (c: Ctx, f: Footprint): Footprint[] => [...new Set(c.nets(f).filter(n => !c.gnd(n)).flatMap(n => filtered(c, n, f)).flatMap(n => c.on(n)).filter(q => chipLike(c, q.f) && !POWER.test((c.roles(q.f).get(q.pad.num) ?? '').toUpperCase())).map(q => q.f))]
export const tapped = (x: ValueCtx): Footprint[] => lowOhms(x).filter(f => listeners(x.limits, f).length > 0)
/** Bausteine mit zwei Messeingängen am Messwiderstand. Controller, Regler mit einem einzelnen Messeingang und Treiber, durch die der Strom selbst fließt, messen gegen ihre Masse */
export function senseChips(x: ValueCtx): Footprint[] {
  const c = x.limits, single = (f: Footprint) => isController(f) || roles(c, f).some(({ r }) => THROUGH.test(r)) || LIMIT_PIN.some(q => q.re.test(nameOf(f)))
  return [...new Set(lowOhms(x).flatMap(f => listeners(c, f)))].filter(f => !single(f))
}

// ---------------------------------------------------------------- Ausgänge mit offenem Drain, Bootstrap, Stromwandler
/** Ausgänge, die nach dem Namen nur nach Masse ziehen, und solche, bei denen es vom Baustein abhängt */
export const DRAIN_NAME = /^[N/#]?_?(FAULT|FLT|PGOOD|PG|POK|PWRGD|PWR_?GOOD|POWER_?GOOD|ALERT|ALRT|SMBALERT|OTW|OCTW)(_?N|B)?\d?#?$/, DRAIN_LOOSE = /^[N/#]?_?(FO|DIAG|STAT\d?|CHRG|CHG|STDBY|DONE|OS|LBO|RESET|RST|MR_?OUT|IRQ|INT\d?|WAKE)(_?N|B)?\d?#?$/
/** Überwachungsbausteine: Ihr RESET ist ein Ausgang */
const GUARD_IC = /MCP1[0-3]\d|TPS3[78]\d|TLV80[39]|MAX80\d|MAX81\d|ADM80\d|APX80\d|LM80[89]|STM8\d\d|BD4\d|CAT8\d\d|NCP30\d|XC61|SUPERVISOR|RESET.?IC/
/** Unklare Ausgangsart: RESET und INT zählen nur an kleinen Bausteinen und Überwachern, an großen sind es Eingänge oder umschaltbare Ausgänge */
export const drainLoose = (c: Ctx, f: Footprint, r: string) => DRAIN_LOOSE.test(r) && (!/RESET|RST|INT|IRQ|WAKE/.test(r) || pins(f).length <= 5 || GUARD_IC.test(nameOf(f)))
export function drains(x: ValueCtx): Footprint[] {
  const c = x.limits; return c.parts.filter(f => chipLike(c, f) && !isController(f) && roles(c, f).some(({ p, r }) => {
    if (c.gnd(p.net) || !c.on(p.net).some(q => q.f !== f && chipLike(c, q.f))) return false
    return DRAIN_NAME.test(r) || drainLoose(c, f, r)
  }))
}
export const bootChips = (x: ValueCtx): Footprint[] => { const c = x.limits; return c.parts.filter(f => { const r = roles(c, f); return chipLike(c, f) && !isController(f) && !r.some(q => /^(SW|LX|PH|PHASE|VSW)\d?$/.test(q.r)) && r.some(q => /^((C?BOOT(STRAP)?|BSTR?P?|BST|BS[PN][LR]?|HB|VB)_?[A-D1-4]?[+-]?|[A-C]HB)$/.test(q.r) && !c.gnd(q.p.net)) && r.some(q => /^([A-C]?HO|HG|VS|[A-C]?HS|SH|OUT|DRVH|[UH]GATE)/.test(q.r)) }) }
export const transformers = (x: ValueCtx): Footprint[] => { const c = x.limits; return c.parts.filter(f => !chipLike(c, f) && /^(J|P|CN|X|K|TB|CON|T|TR|CT|L)$/.test(prefix(f)) && c.nets(f).length >= 2 && c.nets(f).length <= 3 && (/(?<![A-Z])CT\d?(?![A-Z])|SCT-?0?\d|STROMWANDLER|CURRENT.?TRANS|ZMCT/.test(`${f.value} ${f.ref}`.toUpperCase()) || c.nets(f).some(n => /(?<![A-Z])CT\d?(?![A-Z])|STROMWANDLER/.test(netLeaf(c.board.nets[n] ?? '').toUpperCase())))) }

// ---------------------------------------------------------------- Funkbaustein
export const RF_NAME = /(^|[^A-Z])RF|RF(IN|OUT|IO|[OINP])?\d?($|[^A-Z])|^ANT|ANT$|[_-]ANT|LNA|PA_?BOOST/, RF_CONTROL = /EN|SW|SEL|CTRL|CTL|VDD|VCC|VR_|GND|TCXO|DIO|VREG/
/** HF-Umschalter: Teil des Wegs, kein Funkbaustein */
export const RF_SWITCH = /PE4\d{3,4}|SKY13\d{3}|BGS1\d|AS1[678]\d-|RFSW|RTC66\d\d|UPG2\d{3}|MXD8\d{3}|HMC(190|349|544|849)|RF.?SWITCH|SPDT/
/** Hängt am HF-Anschluss nur ein unbestücktes Teil, zählt er mit, sobald eine Antenne bestückt ist: Dann fehlt das Stück dazwischen */
export const rfLive = (c: Ctx, f: Footprint, net: number) => c.on(net).some(q => q.f !== f) || c.board.footprints.some(q => q.dnp && q !== f && q.pads.some(p => p.net === net)) && c.parts.some(q => /^(ANT|AE)$/.test(prefix(q)) || isCoaxJack(q))
/** Funkbaustein nach dem Pin: Ein HF-Anschluss führt nach außen. Module mit eingebauter Antenne haben keinen */
export const radios = (x: ValueCtx): Footprint[] => { const c = x.limits; return c.parts.filter(f => chipLike(c, f) && !RF_SWITCH.test(nameOf(f)) && !/^(FL|BAL)$/.test(prefix(f)) && roles(c, f).some(({ p, r }) => RF_NAME.test(r) && !RF_CONTROL.test(r) && !c.gnd(p.net) && c.v(p.net) === undefined && rfLive(c, f, p.net))) }

// ---------------------------------------------------------------- Isolator: zwei Massen am Baustein, zwei Versorgungen mit Nummer, oder LED und Transistor
export const isOpto = (c: Ctx, f: Footprint) => { const r = roles(c, f).map(q => q.r); return pins(f).length <= 6 && [/^(A|AN|ANODE)$/, /^(K|CATHODE)$/, /^(C|COLLECTOR)$/, /^(E|EMITTER)$/].every(q => r.some(v => q.test(v))) }
/** Zwei Seiten mit Nummer oder Kennung am Baustein: GND1/GND2, VSS1/VSS2. AGND und DGND eines Wandlers sind das nicht */
export const twoSided = (c: Ctx, f: Footprint) => { const r = roles(c, f).map(q => q.r), pair = (a: RegExp, b: RegExp) => r.some(q => a.test(q)) && r.some(q => b.test(q)); return isOpto(c, f) || pair(/^P?GND_?(1|A|I|IN|P)$/, /^P?GND_?(2|B|O|OUT|S|ISO)$/) || pair(/^VSS?_?1$/, /^VSS?_?2$/) }
export const looksIsolating = (c: Ctx, f: Footprint) => !isFet(c, f) && (isOpto(c, f) || chipLike(c, f) && (new Set(c.nets(f).filter(c.gnd)).size > 1 || twoSided(c, f)))
export const isolators = (x: ValueCtx): Footprint[] => { const c = x.limits; return c.parts.filter(f => looksIsolating(c, f)) }

// ---------------------------------------------------------------- Temperaturfühler, dessen Name etwas benennt
export const isSensor = (c: Ctx, f: Footprint) => /^(RT|NTC|PTC|TH|RTH)$/.test(prefix(f)) || /(?<![A-Z])NTC|THERMISTOR|KTY8|PT100\d?(?!\d)|TMP[12]\d\d|LM75|MCP9[78]\d\d|DS18B20/.test(`${nameOf(f)} ${f.lib.toUpperCase()}`) && !/^(J|P|CN|TP|H)$/.test(prefix(f))
/** Wörter, die nur sagen, dass gemessen wird, oder die Umgebung meinen */
const PLAIN = /^(N?TEMP(ERATUR(E)?)?|NTC|PTC|TH|THERM(ISTOR)?|T|RT|RTH|SENS(E|OR)?|ADC|AIN|AN|A|IN|IO|GPIO|PA|PB|PC|PD|PE|PF|MCU|MESS|SIGNAL|SIG|OUT|FILT(ER)?|RAW|V|VREF|REF|P|N|NET|PAD|PIN|NODE|SDA|SCL|I2C|DQ|DATA|ONE_?WIRE|OW|ALERT|INT|EXT(ERN(AL)?)?|AMB(IENT)?|UMGEBUNG|LUFT|AIR|RAUM|ROOM|INNEN|AUSSEN|PCB|BOARD|PLATINE|C|K|R|U|HI|LO|DIV|TEILER)$/
/** Netznamen und Bezeichner des Fühlers, die ein Ziel nennen können */
export function sensorWords(c: Ctx, f: Footprint): { text: string; words: string[] }[] {
  const nets = c.nets(f).filter(n => !c.gnd(n) && !((c.v(n) ?? 0) > 0 && !c.volts.get(n)?.sources.every(q => q.kind === 'teiler'))).map(n => netLeaf(c.board.nets[n] ?? '').toUpperCase()).filter(n => !/^(NET[-_]|\$|N\d+|N\$)/.test(n))
  return [...nets, f.ref.toUpperCase()].map(text => { const refs = text.split(/[_\-. ]+/).filter(t => c.board.footprints.some(p => p.ref === t && p !== f)); return { text, words: [...refs, ...text.replace(/^(NTC|TEMP|T(?!EMP)|TH(?!ERM)|RT(?!H))(?=[A-ZÄÖÜ]{3})/, '$1_').split(/[_\-. ]+/).map(t => refs.includes(t) ? '' : t.replace(/\d+$/, '')).filter(t => t.length > 1 && !PLAIN.test(t))] } }).filter(q => q.words.length)
}
export const namedSensors = (x: ValueCtx): Footprint[] => { const c = x.limits; return c.parts.filter(f => isSensor(c, f) && sensorWords(c, f).length > 0) }

// ---------------------------------------------------------------- Gleiche Bausteine
export function twins(x: ValueCtx): Footprint[] {
  const c = x.limits, by = new Map<string, Footprint[]>()
  for (const f of c.parts) if (c.isIC(f) && f.pads.filter(isPin).length >= 4 && !isSingles(nameOf(f), f.pads.filter(isPin).map(p => (c.roles(f).get(p.num) ?? '').toUpperCase()))) { const k = `${f.value}|${f.lib}`; (by.get(k) ?? by.set(k, []).get(k)!).push(f) }
  return [...by.values()].filter(g => g.length > 1).flat()
}

// ---------------------------------------------------------------- Netze, deren Kupfer Strom führen soll: gegossene Fläche oder eingetragener Strom
export const LOADED = /^(U|IC|VR|Q|T|M|J|P|CN|L|F|D|K|BT|TB|RL|PS|MOD|X|CON|USB|XF|TR|FL|SW|S|IPM)$/
export function copperNets(x: ValueCtx): (Subject & { net: number })[] {
  const c = x.limits, b = c.board; return b.nets.flatMap((_, net) => {
    if (!net || c.gnd(net) || !b.zones.some(z => z.net === net && z.polys.length) && c.amps(net) === undefined) return []
    const l = [...new Set(c.on(net).map(q => q.f))].filter(f => LOADED.test(prefix(f)) || isRes(c, f) && (ohmOf(f) ?? 9) < 1); return l.length > 1 && (b.zones.length || b.tracks.length) ? [{ ref: l[0].ref, id: `Netz ${c.name(net)}`, net }] : []
  })
}
/** Höchste bekannte Versorgungsspannung eines Bausteins (V) */
export function supplyOf(c: Ctx, f: Footprint): number | undefined { const l = roles(c, f).filter(({ p, r }) => /^(P?VCC|D?VDD|AVDD|VDDIO|VS|VIN|VM|V\+|VCCB|3V3)[A-Z\d_]*$/.test(r) && (c.v(p.net) ?? 0) > 0).map(q => c.v(q.p.net)!); return l.length ? Math.max(...l) : undefined }
