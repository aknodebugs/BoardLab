// Passt der Wert zur Schaltung und der Typ zum Platz? Regeln für Änderungen an einer fertigen Platine, nach denen jede Verbindung stimmt und die
// Platine trotzdem nicht geht: Kanalart von MOSFETs, Bauform, Einstellwiderstände, Freilaufdiode und Beschaltung von Schaltreglern,
// Abblockkondensatoren, Optokoppler, Busabschluss, Versorgung unter der Mindestspannung. Gerechnet wird aus Netzspannung, Wert und Datenblatt.
// Jede Grenze nennt ihre Fundstelle oder heißt „Richtwert". Fehlt eine Angabe, steht der Punkt unter „nicht geprüft", nie als Befund.
import { isPin, type Board, type Footprint, type Pad, type Vec2 } from '../model'
import { parseHenry } from '../circuit/values'
import { mpnOf } from '../export/jlc'
import { netLeaf } from '../netNames'
import { coreNets } from '../parts/corePins'
import { espChip, isMcuName } from '../parts/mcuPins'
import { gelesen, NOT_READ } from '../parts/origin'
import { faradOf, ntcOhm, ohmOf } from '../parts/resolve'
import { regRow, SCHOTTKY } from '../sim/models'
import { diodeLimits, fetChannel, fetNets, isFet, prefix, railLoad, resPowerAt, resSize, RES_V, show, tvsLimits, zenerRail, type LimitCtx } from './derating'
import { YAGEO_RC } from './physics'
import type { ReviewFinding } from './review'
import { REG_CAP } from './regCaps'
import { regulatorNets, zenerVolts, type RegulatorNets } from './voltages'

export interface ValueCtx {
  limits: LimitCtx
  add(severity: ReviewFinding['severity'], rule: string, title: string, detail: string, source: string, refs: string[], at?: Vec2): void
  open: { what: string; why: string; ref: string }[]
  isEsd(f: Footprint): boolean
}
export const TAG = '2026-12-26', les = (doc: string, place: string) => gelesen(doc, place, TAG)
export const de = (v: number, d = 1) => (+v.toFixed(d)).toString().replace('.', ',')
/** Kondensatorwert mit pF: Ein verwechselter Vorsatz soll im Text so dastehen, wie er im Wert steht */
export const cap = (v: number) => v < 0.9995e-9 ? `${de(v * 1e12, 1)} pF` : show(v, 'F')
export const hertz = (v: number) => v >= 1e7 ? `${de(v / 1e6, 0)} MHz` : `${de(v / 1e3, 0)} kHz`
export const par = (l: number[]) => 1 / l.reduce((s, r) => s + 1 / Math.max(r, 1e-3), 0)

// ---------------------------------------------------------------- Tabellen
const BQ = 'TI BQ2407x (SLUS810N)', T54 = 'TI TPS54360B (SNVSB93)', T63 = 'TI TPS63000/1/2 (SLVS520C)', T632 = 'TI TPS63020/21 (SLVS916I)', AP = 'Diodes AP63200/1/3/5 (DS41326 Rev. 3)'
/** Schutzbausteine für eine Zelle, deren Ausgang mit High einschaltet: Dahinter gehören N-Kanal-MOSFETs */
export const CELL_GUARD: [RegExp, RegExp, string][] = [[/DW01/, /^(OD|OC)$/, les('DW01A', 'Tab. „Electrical Characteristics": OD und OC liegen eingeschaltet auf VCC, abgeschaltet auf Masse')]]
/** Bauform: Gruppe → Muster im Footprintnamen. Verwandte Bauformen stehen in einer Gruppe, weil der Wert die Endung oft weglässt */
const BODY: [string, RegExp][] = [
  ['SOT-23', /SOT-?(23|323|346|523|723)(?!\d)(?!-?[4-8](?!\d))|SC-?(59|70|75|89)(?!\d)|TO-?236/i], ['TO-252', /TO-?252|(^|[^A-Z0-9])D-?PAK/i], ['TO-220', /TO-?(220|262|263|247)|D2-?PAK/i], ['TO-92', /TO-?92(?!\d)/i], ['SO-8', /(^|[^A-Z])SO(IC|P)?-?8(?!\d)/i],
  ['SOD-323', /SOD-?323/i], ['SOD-123', /SOD-?123/i], ['SMA', /(^|[^A-Z])SMA(?![A-Z0-9])|DO-?214AC/i], ['SMB', /(^|[^A-Z])SMB(?![A-Z0-9])|DO-?214AA/i], ['SMC', /(^|[^A-Z])SMC(?![A-Z0-9])|DO-?214AB/i], ['PowerDI-5', /POWERDI-?5/i],
  ['TQFP-32', /[TL]QFP-?32/i], ['DIP-28', /DIP-?28/i], ['QFN-32', /V?QFN-?32/i]
]
const AVR = les('Microchip ATmega48A/PA/88A/PA/168A/PA/328/P (DS40002061B)', '„Ordering Information"')
/** Typen, deren Bauform an der Herstellernummer hängt */
const TYPE_BODY: [RegExp, string, string][] = [
  [/^ATMEGA(48|88|168|328)[AP]*B?-(AU|AN)/, 'TQFP-32', AVR], [/^ATMEGA(48|88|168|328)[AP]*B?-(PU|PN)/, 'DIP-28', AVR], [/^ATMEGA(48|88|168|328)[AP]*B?-(MU|MN)/, 'QFN-32', AVR],
  [/^1N4148W(?![A-RT-Z]?S)/, 'SOD-123', les('Diodes BAV16W/1N4148W (DS30086 Rev. 32)', 'S. 1 „Mechanical Data"')]
]
/** Abwärtswandler, die eine Diode vom Schaltknoten nach Masse brauchen */
const ASYNC: [RegExp, string][] = [
  [/TPS54[3-5][46]0/, les(T54, 'Kap. 8.2.2.5 „Catch Diode": externe Diode nötig, Spitzenstrom über dem größten Drosselstrom, üblich Schottky')], [/TPS5433[12]/, les('TI TPS54331 (SLVS839H)', 'Kap. 8.2.2.9 „Catch Diode": externe Diode nötig, Spitzenstrom über IOUT(max) plus halbe Welligkeit')],
  [/TPS543[01](?!\d)/, les('TI TPS5430', 'Kap. 7.2.1.2.7 „Catch Diode": externe Diode nötig, Spitzenstrom über IOUT(max) plus halbe Welligkeit')], [/LM259[56]/, les('TI LM2596 (SNVS124G)', 'Kap. 9.1.4 und 9.2.1.2.4: schnelle Diode, Nennstrom mindestens das 1,3-Fache des Laststroms; die Reihe 1N5400 ist viel zu langsam')],
  [/LM257[4-6]|XL1509|XL401[56]|MP1584/, `Datenblatt des Reglers, Abschnitt „Catch Diode"/„Freewheeling Diode": ${NOT_READ}`]
]
/** Gleichrichterdioden für 50 Hz: Sperrverzug im Bereich von Mikrosekunden */
const SLOW = /^1N400\d|^1N540\d|^M7$|^S[123][A-M]$|^GF1/
/** Bootstrap-Kondensator laut Datenblatt */
const BOOT: [RegExp, number, string][] = [
  [/TPS54[3-5][46]0/, 1e-7, les(T54, 'Kap. 7.3.4: 0,1 µF, X7R oder X5R')], [/AP6320[0135]/, 1e-7, les(AP, 'Kap. 13 „Bootstrap Capacitor": 100 nF')], [/TPS5433[12]/, 1e-7, les('TI TPS54331 (SLVS839H)', 'Kap. 8.2.2.8: 0,1 µF')], [/TPS54302/, 1e-7, les('TI TPS54302', 'Kap. 7.2.3.2: 0,1 µF')],
  [/TPS543[01](?!\d)/, 1e-8, les('TI TPS5430', 'Kap. 7.2.1.2.6: 0,01 µF')], [/LMR3363/, 1e-7, les('TI LMR33630', 'Kap. 9.2.2.7: 100 nF')]
]
/** Feste und einstellbare Ausführungen: Referenz am Rückführpin bzw. feste Ausgangsspannung */
const VERSION: { re: RegExp; fix?: number; vref?: number; src: string }[] = [
  { re: /TPS63000/, vref: 0.5, src: les(T63, '„Pin Functions": FB der einstellbaren Ausführung an einen Teiler; Tab. „Electrical Characteristics": VFB 495 bis 505 mV') }, { re: /TPS63001/, fix: 3.3, src: les(T63, '„Pin Functions": bei fester Spannung FB an VOUT') }, { re: /TPS63002/, fix: 5, src: les(T63, '„Pin Functions": bei fester Spannung FB an VOUT') },
  { re: /TPS63020/, vref: 0.5, src: gelesen(T632, 'Kap. 8.2.3: einstellbar über Teiler zwischen VOUT, FB und GND, 500 mV an FB', '2026-12-27') }, { re: /TPS63021/, fix: 3.3, src: gelesen(T632, '„Pin Functions": bei fester Spannung FB an VOUT', '2026-12-27') },
  { re: /AP6320[01]/, vref: 0.8, src: les(AP, 'AP63200 und AP63201 einstellbar, Referenz 0,8 V') }, { re: /AP63203/, fix: 3.3, src: les(AP, 'AP63203 fest 3,3 V') }, { re: /AP63205/, fix: 5, src: les(AP, 'AP63205 fest 5 V') }
]
/** Drossel der Auf-/Abwärtsregler: zulässiger Bereich (H) */
const BB_COIL: { re: RegExp; lo: number; hi: number; src: string }[] = [
  { re: /TPS6302[01]/, lo: 1e-6, hi: 2.2e-6, src: gelesen(T632, 'Kap. 8.2.2: mindestens 1 µH, empfohlen 1 oder 1,5 µH, bei kleiner Last bis 2,2 µH', '2026-12-27') },
  { re: /TPS6300[0-2]/, lo: 1e-6, hi: 4.7e-6, src: `${les(T63, 'Tab. 1: 2,2 µH')}; Grenzen rundherum als Richtwert` }
]
/** Pull-up einer Freigabe- oder Resetleitung: darüber (Ω) reicht der Leckstrom der Pins, den Pegel zu verschieben; ab dieser Wartezeit (s) stimmt meist ein Wert nicht. Beides Richtwerte */
const EN_PULL = 1e6, EN_WAIT = 1
/** Strom (A), der einem Baustein hinter Vorwiderstand und Z-Diode mindestens bleiben muss (Richtwert: Gate-Treiber brauchen im Betrieb um 1 mA) */
const SHUNT_MIN = 1e-3
/** Reihenwiderstand am Gate (Ω): darüber lädt er ein Gate mit 1 nF erst in rund 10 µs um (Richtwert) */
export const GATE_SERIES = 4700
/** Versorgungspin hinter einem Filterwiderstand: Strom des Pins und Widerstand der Musterschaltung */
const FILTER: { re: RegExp; pin: RegExp; amps: number; ohm: number; src: string }[] = [{ re: /TPS6300[0-2]/, pin: /^VINA$/, amps: 50e-6, ohm: 100, src: les(T63, 'Tab. „Electrical Characteristics": Ruhestrom an VINA höchstens 50 µA; Tab. 1: R3 = 100 Ω') }]
/** Widerstand am Eingang für den Temperaturfühler: Messstrom und Fenster, in dem geladen wird */
const TS_PIN: { re: RegExp; amps: number; lo: number; hi: number; src: string }[] = [{ re: /BQ2407\d/, amps: 75e-6, lo: 0.3, hi: 2.1, src: les(BQ, 'Tab. „Battery-Pack NTC Monitor": 75 µA, VHOT 300 mV, VCOLD 2100 mV; ohne Fühler 10 kΩ nach Masse (Kap. 9.3.6)') }]
/** Bis zu diesem Wert (Ω) ist ein Widerstand an TMR eine Brücke nach Masse */
const TMR_OFF = 1
/** Leuchtdiode und Ausbeute von Optokopplern. CTR: kleinste Klasse der Reihe */
const OPTO: [RegExp, number, string][] = [
  [/LTV-?817/, 0.05, 'Lite-On LTV-817 (DS70-2012-0050 Rev. B), „Absolute Maximum Ratings": IF höchstens 50 mA (nachgelesen 2026-12-25)'], [/VO617/, 0.06, les('Vishay VO617A', '„Absolute Maximum Ratings": IF höchstens 60 mA')],
  [/(PC|EL|K|FOD)-?817|TLP(181|18[0-9]|28[0-9]|29[0-9]|785)|EL357|LTV-?357/, 0.05, `Richtwert 50 mA für Optokoppler dieser Bauart: ${NOT_READ}`]
]
const VF = 1.2, CTR = 0.5
/** Dieselben Reihen mit zwei oder vier Kanälen: Die Zuordnung der Pins ist nicht hinterlegt */
const OPTO_MULTI = /(PC|EL|K|LTV-?)8[24]7|TLP\d{3}-[24]/
/** Versorgungspin eines Bausteins (ohne Ladeanschlüsse, USB-Erkennung und Reglereingänge) */
const SUP = /^([AD]?V(CC|DD)[A-Z]?\d{0,2}|VDDIO\d?|IOVDD|DVDD|V\+|VCC[AB]|VDD3P3\w*|3V3|VS|VM)$/
/** Ein Kondensator ab diesem Wert zählt als Abblockung (Richtwert, ein Zehntel der üblichen 100 nF) */
const DECAP_MIN = 1e-8
/** So weit darf der nächste Abblockkondensator höchstens vom Versorgungspin weg sein (mm, Pad-Mitten). Richtwert: Üblich sind 2 bis 5 mm, ab hier
 *  wirkt er für schnelle Stromspitzen wie nicht vorhanden. Feiner bewertet das die Layoutnote */
const DECAP_FAR = 10
const DECAP_SRC = 'Datenblätter der Bausteine: 100 nF dicht an jedem Versorgungspin (z. B. TI SN65HVD230, SLOS346O, „Power Supply Recommendations", nachgelesen 2026-12-26); 10 mm als Grenze sind ein Richtwert'
/** Fertigmodule mit eigenem Regler und eigener Abblockung */
export const READY_MODULE = /PICO|DEV-?KIT|NODE-?MCU|XIAO|FEATHER|ARDUINO|\bNANO\b|BLUE-?PILL|WEMOS|LOLIN|TEENSY|M5STAMP|BREAKOUT|POLOLU/i
/** Schwächer als dieser Anteil der größten Ausgangsleistung schwankt der Drosselstrom so wenig, dass die Regelung kein Signal mehr hat (Richtwert) */
const RIPPLE_MIN = 0.01

/** Handgriffe auf der Platine, die alle Wertregeln teilen */
export function tools(c: LimitCtx) {
  const text = (f: Footprint) => `${f.value} ${f.props.LibRef ?? ''} ${mpnOf(f.props)}`.toUpperCase(), typed = (f: Footprint) => f.value.toUpperCase().replace(/\s/g, '')
  const role = (f: Footprint, p: Pad) => c.roles(f).get(p.num) ?? '', padOf = (f: Footprint, re: RegExp) => f.pads.find(p => isPin(p) && re.test(role(f, p)))
  const isR = (f: Footprint) => /^(R|RN)$/.test(prefix(f)) && c.nets(f).length === 2, isC = (f: Footprint) => /^(C|CE|EC|TC|CP)$/.test(prefix(f)) && c.nets(f).length === 2
  const isConn = (f: Footprint) => /^(J|P|CN|USB|X|K|TB|CON)$/.test(prefix(f)), isQ = (f: Footprint) => /^(Q|T)$/.test(prefix(f))
  /** Bauteile am Netz, jedes einmal */
  const at = (n: number) => [...new Set(c.on(n).map(q => q.f))]
  const resAt = (n: number) => at(n).filter(isR).map(f => ({ f, ohm: ohmOf(f), to: c.far(f, n)[0] }))
  const capsAt = (n: number, to: (m: number) => boolean) => at(n).filter(f => isC(f) && to(c.far(f, n)[0])).map(f => ({ f, farad: faradOf(f) }))
  /** Netz samt allem hinter Brücken, Ferriten und Widerständen bis max Ω, ohne Masse */
  const reach = (n: number, max: number) => { const l = [n]; for (const m of l) for (const f of at(m)) if (c.nets(f).length === 2 && (isR(f) && (ohmOf(f) ?? 1e9) <= max || /^(FB|NT|JP|SJ)$/.test(prefix(f)))) { const k = c.far(f, m)[0]; if (!c.gnd(k) && !l.includes(k)) l.push(k) } return l }
  /** Masse, auch über einen Messwiderstand bis 1 Ω */
  const low = (n: number) => c.gnd(n) || resAt(n).some(r => (r.ohm ?? 9) <= 1 && c.gnd(r.to))
  const divider = (n: number) => c.volts.get(n)?.sources.every(s => s.kind === 'teiler') ?? false
  const rail = (n: number) => { const v = c.v(n); return v !== undefined && v > 0 && !divider(n) && !c.sw(n) ? v : undefined }
  const nominal = (n: number) => c.volts.get(n)?.nom
  const names = (l: Footprint[]) => l.map(f => f.ref).join(' ∥ ')
  return { text, typed, role, padOf, isR, isC, isConn, isQ, at, resAt, capsAt, reach, low, divider, rail, nominal, names }
}

export function valueRules(x: ValueCtx): void {
  const { limits: c, add, open, isEsd } = x, board: Board = c.board, { text, typed, role, padOf, isR, isC, isConn, isQ, at, resAt, capsAt, reach, low, rail, nominal, names } = tools(c)
  const chips = c.parts.filter(f => c.isIC(f) || c.pk(f).kind === 'module'), regs = c.parts.filter(c.isIC).flatMap(f => { const g = regulatorNets(board, f, c.gnd, c.roles(f)); return g ? [{ f, g }] : [] })
  const negative = [...c.volts].some(([n, v]) => v.v < 0 && c.on(n).length > 1)

  // ---------------------------------------------------------------- Kanalart
  for (const f of c.parts) {
    if (!isFet(c, f)) continue
    const q = fetNets(c, f), ch = fetChannel(c, f); if (!q.g || !q.d || !q.s || q.d === q.s) continue
    const { g, d, s } = q as { g: number; d: number; s: number }, name = f.value || f.ref, sure = q.sure && !!c.data(f)?.channel, rs = resAt(g).filter(r => r.to !== s && r.to !== d)
    const nets = [g, ...rs.filter(r => !c.gnd(r.to) && c.v(r.to) === undefined && (r.ohm ?? 1e9) <= 1e5).map(r => r.to)], act = nets.flatMap(n => at(n)).filter(o => o !== f && (c.isIC(o) && !isEsd(o) || isQ(o) || isConn(o) || /^(SW|S|BTN|K|RL|JP|SJ|OK)$/.test(prefix(o))))
    const down = c.gnd(g) || rs.some(r => c.gnd(r.to)), up = rail(g) !== undefined || rs.some(r => rail(r.to) !== undefined), src = `Kanalart: Bauteildatenbank ${c.data(f)?.mpn ?? name}${c.data(f)?.src ? ` (${c.data(f)!.src})` : ''}; die Body-Diode leitet beim P-Kanal-MOSFET von Drain nach Source, beim N-Kanal von Source nach Drain`
    const bad = (want: 'N' | 'P', why: string, more: Footprint[] = []) => add(sure ? 'error' : 'warn', 'fet-channel', `${f.ref} (${name}): ${ch}-Kanal, hier gehört ein ${want}-Kanal hin`, `${why} Einen ${want}-Kanal-MOSFET mit gleicher Anschlussfolge einsetzen.`, src, [f.ref, ...more.map(o => o.ref)], f.at)
    if (!ch) {
      // Verpolschutz: Gate fest an Masse, Drain und Source an Plus. Ob das geht, hängt allein an der Kanalart
      if (down && !up && !act.length && !low(s) && !low(d) && !negative && (rail(s) !== undefined || rail(d) !== undefined)) add('warn', 'fet-channel', `${f.ref} (${name}): Kanalart nicht bekannt, als Verpolschutz gehört hier ein P-Kanal hin`, `Das Gate (${c.name(g)}) liegt fest an Masse, ${c.name(s)} und ${c.name(d)} liegen an Plus. Mit einem N-Kanal bliebe nur die Body-Diode: Die Schaltung bekäme zu wenig Spannung, und der Transistor würde heiß. Kanalart im Datenblatt von ${name} nachsehen; passt sie, den Punkt mit Begründung freigeben.`, 'Beschaltung der Platine; der Typ steht nicht in der Bauteildatenbank', [f.ref], f.at)
      continue
    }
    // Schutzbaustein der Zelle: Seine Ausgänge schalten mit High ein
    const guard = act.map(o => ({ o, k: CELL_GUARD.find(([re]) => re.test(text(o))) })).find(({ o, k }) => k && o.pads.some(p => nets.includes(p.net) && k[1].test(role(o, p))))
    if (guard) { if (ch === 'P') bad('N', `${guard.o.ref} (${guard.o.value}) schaltet mit High am Gate (${c.name(g)}) ein. Ein P-Kanal sperrt dabei und leitet, wenn der Schutz auslöst: Der Zellenschutz wirkt genau umgekehrt.`, [guard.o]); continue }
    if (ch === 'P') {
      if (!low(s) || low(d)) continue
      const vd = c.v(d); if (vd !== undefined && vd < 0 || /^-|^V-|NEG|^VEE|MINUS/i.test(c.name(d)) && vd === undefined || vd === undefined && negative) continue
      bad('N', `Die Source liegt an Masse (${c.name(s)}), der Drain an ${c.name(d)}. Beim P-Kanal leitet dann die Body-Diode von ${c.name(d)} nach Masse, ohne dass das Gate etwas daran ändert: Die Last ist dauernd eingeschaltet, ohne Last ist es ein Kurzschluss.`)
    } else {
      if (low(s) || low(d) || negative) continue
      if (down && !up && !act.length) { bad('P', `Das Gate (${c.name(g)}) liegt fest an Masse, ${c.name(s)} und ${c.name(d)} liegen an Plus. So ist ein Verpolschutz mit P-Kanal gebaut. Ein N-Kanal schaltet mit dieser Beschaltung nie ein; es bleibt nur seine Body-Diode von ${c.name(s)} nach ${c.name(d)}.`); continue }
      // Schalter an Plus: Gate-Widerstand zur Source, ein Transistor zieht nach Masse. Ladungspumpen und Treiber mit eigener Gate-Spannung sind damit ausgeschlossen
      const vs = rail(s), hold = resAt(g).some(r => r.to === s && (r.ohm ?? 0) >= 1000)
      if (vs !== undefined && hold && act.length && act.every(o => isQ(o) && c.nets(o).some(c.gnd))) bad('P', `Die Source liegt an ${c.name(s)} (${show(vs, 'V')}), der Gate-Widerstand führt dorthin, und ${act[0].ref} zieht das Gate nach Masse. So ist ein Schalter an Plus mit P-Kanal gebaut. Ein N-Kanal bekommt hier nie eine positive Gate-Spannung, und seine Body-Diode leitet dauernd nach ${c.name(d)}: Die Last lässt sich nicht abschalten.`, [act[0]])
    }
  }

  // ---------------------------------------------------------------- Typ gegen Bauform
  for (const f of c.parts) {
    const fp = `${f.lib.split(':').pop() ?? ''} ${String(f.props.FootprintId ?? '').split(':').pop()}`, have = BODY.find(([, re]) => re.test(fp))?.[0]; if (!have) continue
    const row = TYPE_BODY.find(([re]) => re.test(typed(f))) ?? TYPE_BODY.find(([re]) => re.test(mpnOf(f.props).toUpperCase())), d = isFet(c, f) ? c.data(f) : undefined, m = d?.cls === 'mosfet' ? /(SOT-23|DPAK|SO-8|TO-220)(?!-\d)/.exec(d.desc ?? '')?.[1].replace('DPAK', 'TO-252') : undefined
    const want = row?.[1] ?? m; if (!want || want === have || want === 'TO-220' && !/SOT-23|SO-8/.test(have)) continue
    add('warn', 'part-body', `${f.ref}: ${f.value} hat die Bauform ${want}, der Platz ist für ${have}`, `Footprint ${f.lib.split(':').pop()}. ${row ? 'Die Herstellernummer nennt' : 'In der Teileliste gibt es diesen Typ nur in'} ${want}. So lässt er sich nicht bestücken, oder die Anschlüsse liegen falsch. Bauteil samt Footprint neu auswählen, nicht nur den Wert ändern.`, row?.[2] ?? `Bauteildatenbank ${d!.mpn}: „${d!.desc}"; ${d!.src ?? NOT_READ}`, [f.ref], f.at)
  }

  // ---------------------------------------------------------------- Ladebaustein: Temperatureingang, Eingangsstrom
  for (const f of chips) {
    const t = TS_PIN.find(k => k.re.test(text(f))), pad = t && padOf(f, /^(TS|TEMP|NTC|THERM)$/)
    if (t && pad?.net) {
      // Fühler am Eingang: Bei 25 °C muss der Baustein laden, sein Widerstand gehört also ins Fenster
      const ntc = at(pad.net).filter(o => o !== f && /^(TH|NTC|RT|R)$/.test(prefix(o)) && (/NTC/i.test(text(o)) || /^(TH|NTC|RT)$/.test(prefix(o))) && !/PTC/i.test(o.value) && c.nets(o).length === 2 && c.far(o, pad.net).some(c.gnd)), r25 = ntc.length === 1 ? ntcOhm(ntc[0].value) : undefined
      const l = resAt(pad.net).filter(r => !ntc.includes(r.f)), down = l.filter(r => c.gnd(r.to)), other = at(pad.net).filter(o => o !== f && !isR(o) && !isC(o) && prefix(o) !== 'TP' && !ntc.includes(o))
      if (ntc.length === 1 && !other.length && l.length === down.length) {
        const r = r25 && down.every(q => q.ohm) ? 1 / (1 / r25 + down.reduce((s, q) => s + 1 / q.ohm!, 0)) : undefined, u = r && r * t.amps
        if (!r || !u) open.push({ what: 'Eingang für den Temperaturfühler', why: r25 ? 'Widerstandswert nicht lesbar' : 'Widerstand des Fühlers bei 25 °C nicht bekannt', ref: ntc[0].ref })
        else if (u < t.lo || u > t.hi) add('error', 'charge-ts', `${ntc[0].ref}: Fühler mit ${show(r25!, 'Ω')} an ${role(f, pad)} von ${f.ref}, geladen wird nur von ${show(t.lo / t.amps, 'Ω')} bis ${show(t.hi / t.amps, 'Ω')}`, `Der Baustein schickt ${show(t.amps, 'A')} durch den Fühler und erwartet ${de(t.lo)} bis ${de(t.hi)} V. Bei 25 °C wären es ${de(u, 1)} V: Er hält den Akku für zu ${u < t.lo ? 'heiß' : 'kalt'} und lädt nicht. Einen Fühler mit 10 kΩ bei 25 °C nehmen.`, t.src, [ntc[0].ref, f.ref], ntc[0].at)
      } else if (l.length !== down.length || other.length || !down.length) open.push({ what: 'Eingang für den Temperaturfühler', why: 'hängt nicht nur an einem Widerstand nach Masse', ref: f.ref })
      else if (down.some(r => r.ohm === undefined)) open.push({ what: 'Eingang für den Temperaturfühler', why: 'Widerstandswert nicht lesbar', ref: down[0].f.ref })
      else { const r = par(down.map(q => q.ohm!)), u = r * t.amps; if (u < t.lo || u > t.hi) add('warn', 'charge-ts', `${names(down.map(q => q.f))}: ${show(r, 'Ω')} an ${role(f, pad)} von ${f.ref}, geladen wird nur von ${show(t.lo / t.amps, 'Ω')} bis ${show(t.hi / t.amps, 'Ω')}`, `Der Baustein schickt ${show(t.amps, 'A')} durch den Widerstand und misst ${de(u, 3)} V. Erlaubt sind ${de(t.lo)} bis ${de(t.hi)} V. Außerhalb hält er den Akku für zu ${u < t.lo ? 'heiß' : 'kalt'} und lädt nicht. Ohne Temperaturfühler gehören 10 kΩ nach Masse.`, t.src, [...down.map(q => q.f.ref), f.ref], down[0].f.at) }
    }
    // TMR offen = Vorgabe des Bausteins, an Masse = Zeitgrenze aus (TI SLUS810N, Tab. „Pin Functions"); dazwischen gilt nur 18 bis 72 kΩ
    const tm = /BQ2407\d/.test(text(f)) ? padOf(f, /^TMR$/) : undefined, tr = tm?.net && !c.gnd(tm.net) ? resAt(tm.net) : [], td = tr.filter(r => c.gnd(r.to)), dark = td.find(r => r.ohm === undefined), tu = tr.find(r => rail(r.to) !== undefined)
    // Eine 0-Ω-Brücke nach Masse ist der vorgesehene Weg, die Zeitgrenze abzuschalten, kein zu kleiner Widerstand
    if (td.some(r => r.ohm !== undefined && r.ohm <= TMR_OFF)) { /* wie TMR an Masse */ }
    else if (dark) open.push({ what: 'Zeitgrenze des Laders (TMR)', why: 'Widerstandswert nicht lesbar', ref: dark.f.ref })
    else if (tu) open.push({ what: 'Zeitgrenze des Laders (TMR)', why: 'Widerstand an TMR führt nicht nach Masse', ref: tu.f.ref })
    else if (td.length) { const r = par(td.map(q => q.ohm!)); if (r < 18e3 * 0.98 || r > 72e3 * 1.02) add('warn', 'charge-timer', `${names(td.map(q => q.f))}: ${show(r, 'Ω')} an TMR von ${f.ref}, erlaubt sind 18 bis 72 kΩ`, `Der Widerstand stellt ein, nach welcher Zeit der Lader aufgibt (typisch 10 · 48 s je kΩ). Außerhalb des Bereichs ist die Zeit nicht festgelegt: Der Akku wird nicht voll oder ein defekter zu lange geladen.`, 'TI BQ2407x (SLUS810N), Tab. „Recommended Operating Conditions": RTMR 18 bis 72 kΩ; „Electrical Characteristics": KTMR 36/48/60 s/kΩ', [...td.map(q => q.f.ref), f.ref], td[0].f.at) }
    const il = /BQ2407\d/.test(text(f)) ? padOf(f, /^ILIM$/) : undefined, down = il?.net ? resAt(il.net).filter(r => c.gnd(r.to)) : []
    const dim = down.find(r => r.ohm === undefined); if (dim) open.push({ what: 'Eingangsstrom des Laders (ILIM)', why: 'Widerstandswert nicht lesbar', ref: dim.f.ref })
    else if (down.length) { const r = par(down.map(q => q.ohm!)); if (r < 1100 * 0.98 || r > 8000 * 1.02) add('warn', 'charge-ilim', `${names(down.map(q => q.f))}: ${show(r, 'Ω')} an ILIM von ${f.ref}, erlaubt sind 1,1 bis 8 kΩ`, `Der Widerstand stellt den größten Eingangsstrom ein (rund 1610 AΩ / R). Mit ${show(r, 'Ω')} wären das ${show(1610 / r, 'A')}; der Baustein ist für 0,2 bis 1,5 A gebaut.`, les(BQ, 'Kap. 8.3 und Tab. „Input Current Limit": RILIM 1100 bis 8000 Ω'), [...down.map(q => q.f.ref), f.ref], down[0].f.at) }
  }

  // ---------------------------------------------------------------- Schaltregler
  for (const { f, g } of regs) {
    const t = text(f), row = regRow(t), d = c.data(f), vi = g.inp === undefined ? undefined : c.v(g.inp), vo = g.out === undefined ? undefined : nominal(g.out) ?? g.v, buck = g.topo === 'buck', switching = !!g.topo && g.topo !== 'linear'
    regCaps(f, g, t, switching)
    // Schaltfrequenz am RT-Pin
    let fsw = row?.fsw
    if (/TPS54360/.test(t)) {
      const rt = padOf(f, /^RT/), src = les(T54, 'Kap. 7.3.9: f = 92417 / R^0,991 (kHz, kΩ), einstellbar von 100 bis 2500 kHz')
      const l = rt?.net ? resAt(rt.net).filter(r => c.gnd(r.to)) : []
      if (rt && !l.length) { if (!rt.net || at(rt.net).length < 2) add('warn', 'reg-frequency', `${f.ref} (${f.value}): kein Widerstand an RT`, 'Der Widerstand nach Masse legt die Schaltfrequenz fest; ohne ihn arbeitet der Regler nicht. Erlaubt sind 100 bis 2500 kHz, 200 kΩ ergeben 500 kHz.', src, [f.ref], rt.at); else open.push({ what: 'Schaltfrequenz des Reglers', why: 'an RT hängt kein Widerstand nach Masse', ref: f.ref }) }
      else if (l.some(r => !r.ohm)) open.push({ what: 'Schaltfrequenz des Reglers', why: 'Widerstandswert nicht lesbar', ref: l[0].f.ref })
      else if (l.length) {
        const r = par(l.map(q => q.ohm!)); fsw = 92417e3 / (r / 1e3) ** 0.991
        if (fsw < 95e3 || fsw > 2625e3) { add('warn', 'reg-frequency', `${names(l.map(q => q.f))}: ${show(r, 'Ω')} an RT von ${f.ref} ergeben ${hertz(fsw)}, erlaubt sind 100 kHz bis 2500 kHz`, `${f.value} rechnet die Schaltfrequenz aus diesem Widerstand. Passend sind etwa 38 kΩ (2500 kHz) bis 980 kΩ (100 kHz), 200 kΩ ergeben 500 kHz. Drossel und Kompensation müssen zur Frequenz passen.`, src, [...l.map(q => q.f.ref), f.ref], l[0].f.at); fsw = undefined }
      }
      // Kürzeste Einschaltzeit: Darunter lässt der Regler Takte aus
      const vf = SCHOTTKY.test(g.sw ? at(g.sw).filter(q => /^(D|CR)$/.test(prefix(q))).map(c.text).join(' ') : '') ? 0.5 : 0.7
      if (fsw && l.length && vi && vo && vi > vo) {
        const on = (vo + vf) / (vi + vf) / fsw, top = (vo + vf) / (vi + vf) / 135e-9
        if (on < 135e-9 * 0.95) add('warn', 'reg-ontime', `${names(l.map(q => q.f))}: ${show(par(l.map(q => q.ohm!)), 'Ω')} an RT von ${f.ref} ergeben ${hertz(fsw)}; der Regler müsste ${de(on * 1e9, 0)} ns einschalten, er kann üblicherweise 135 ns`, `Von ${show(vi, 'V')} auf ${show(vo, 'V')} ist der Transistor nur ${de((vo + vf) / (vi + vf) * 100, 0)} % der Zeit an. Ist das kürzer als die kleinste Einschaltzeit, lässt ${f.value} Takte aus: Die Ausgangsspannung wird unruhig, bei Kurzschluss greift die Strombegrenzung schlechter. Bei dieser Eingangsspannung gehen höchstens ${hertz(top)}, das sind mindestens ${show((92417e3 / top) ** (1 / 0.991) * 1e3, 'Ω')} an RT.`, les(T54, 'Tab. „Electrical Characteristics": kleinste Einschaltzeit typisch 135 ns; Gl. 9 in Kap. 7.3.10, hier ohne Widerstände von Drossel und Schalter, Diode mit 0,5 V'), [...l.map(q => q.f.ref), f.ref], l[0].f.at)
      }
      // Kompensation: Die Durchtrittsfrequenz steigt mit dem Widerstand. Über der halben Schaltfrequenz kann kein getakteter Regler stabil arbeiten
      const comp = padOf(f, /^COMP$/), z = comp?.net ? resAt(comp.net).find(r => c.on(r.to).length === 2 && capsAt(r.to, c.gnd).length) : undefined, co = g.out === undefined ? [] : capsAt(g.out, c.gnd)
      if (z?.ohm && fsw && vo && co.length && co.every(q => q.farad)) {
        const f0 = z.ohm * 12 * 0.8 * 350e-6 / (2 * Math.PI * co.reduce((s, q) => s + q.farad!, 0) * vo)
        if (f0 > fsw / 2) add('warn', 'reg-compensation', `${z.f.ref}: ${show(z.ohm, 'Ω')} an COMP von ${f.ref} ergeben eine Durchtrittsfrequenz von ${hertz(f0)}, möglich sind höchstens ${hertz(fsw / 2)}`, `Mehr als die halbe Schaltfrequenz (${hertz(fsw)}) kann der Regler nicht ausregeln: Er schwingt, die Ausgangsspannung pendelt. Das Datenblatt legt die Durchtrittsfrequenz weit darunter; bei einem Zwanzigstel der Schaltfrequenz wären es hier rund ${show(z.ohm * fsw / 20 / f0, 'Ω')}.`, `${les(T54, 'Gl. 48: R = 2π · f · Caus / 12 A/V · Uaus / (0,8 V · 350 µA/V)')}; halbe Schaltfrequenz als Obergrenze nach dem Abtasttheorem, Kondensatoren mit Nennwert gerechnet`, [z.f.ref, f.ref], z.f.at)
      }
    }
    // Drossel zu groß: Dem Regler fehlt das Stromsignal, und der Lastwechsel dauert ewig
    const coil = buck && g.sw && g.out ? at(g.sw).find(q => prefix(q) === 'L' && c.nets(q).includes(g.out!)) : undefined, ind = coil && parseHenry(coil.value)
    if (coil && ind && fsw && vi && vo && vi > vo && d?.ioutMax) {
      const swing = vo * (1 - vo / vi) / (fsw * ind)
      if (swing < RIPPLE_MIN * d.ioutMax) add('warn', 'coil-value', `${coil.ref}: ${coil.value} ist für ${f.ref} zu groß`, `Der Drosselstrom schwankt damit nur um ${show(swing, 'A')}, das sind ${de(swing / d.ioutMax * 100, 2)} % der ${de(d.ioutMax)} A, die ${f.value} liefern kann. Üblich sind 20 bis 40 %, unter 1 % fehlt der Regelung das Stromsignal. Passend wären rund ${show(vo * (1 - vo / vi) / (fsw * 0.3 * d.ioutMax), 'H')}. Vermutlich ist die Einheit verwechselt.`, 'Welligkeit = Uaus · (1 − Uaus/Uein) / (f · L); Schaltfrequenz aus der Reglertabelle; 1 % als Untergrenze ist ein Richtwert', [coil.ref, f.ref], coil.at)
    }
    // Auf-/Abwärtsregler: Drossel zwischen den beiden Schaltknoten gegen den Bereich des Datenblatts
    const bb = BB_COIL.find(k => k.re.test(typed(f))), l1 = bb && padOf(f, /^L1$/), l2 = bb && padOf(f, /^L2$/), bl = l1?.net && l2?.net ? at(l1.net).find(q => prefix(q) === 'L' && c.nets(q).includes(l2.net)) : undefined
    if (bb && l1?.net && !bl) open.push({ what: 'Drossel am Auf-/Abwärtsregler', why: 'zwischen L1 und L2 nicht gefunden', ref: f.ref })
    else if (bb && bl) {
      const h = parseHenry(bl.value)
      if (!h) open.push({ what: 'Drossel am Auf-/Abwärtsregler', why: 'Wert nicht lesbar', ref: bl.ref })
      else if (h < bb.lo * 0.95 || h > bb.hi * 1.05) add('warn', 'coil-value', `${bl.ref}: ${bl.value} ist für ${f.ref} zu ${h < bb.lo ? 'klein' : 'groß'}`, `${f.value} ist für ${show(bb.lo, 'H')} bis ${show(bb.hi, 'H')} ausgelegt. ${h < bb.lo ? 'Der Strom steigt zu schnell, die Regelung schwingt und die Strombegrenzung spricht an.' : 'Die Regelung ist innen fest eingestellt und passt nicht mehr dazu: Der Ausgang schwingt oder bricht bei Laständerungen ein.'} Vermutlich ist die Einheit oder eine Null verwechselt.`, bb.src, [bl.ref, f.ref], bl.at)
    }
    // Feste Ausführung mit Teiler, einstellbare ohne
    const ver = VERSION.find(v => v.re.test(typed(f))), fb = ver && padOf(f, /^V?FB$/)
    if (ver && fb?.net && g.out !== undefined) {
      const l = resAt(fb.net), direct = fb.net === g.out, split = !direct && l.some(r => r.to === g.out) && l.some(r => c.gnd(r.to))
      if (ver.vref && direct && vo && vo > ver.vref * 1.2) add('error', 'reg-version', `${f.ref} (${f.value}): einstellbare Ausführung ohne Teiler, regelt auf ${de(ver.vref)} V statt ${de(vo)} V`, `FB hängt direkt am Ausgang ${c.name(g.out)}. So gehört es bei der festen Ausführung. Diese hier hält ${de(ver.vref)} V an FB und damit am Ausgang; die Schaltung bekommt keine brauchbare Versorgung. Die feste Ausführung nehmen oder einen Spannungsteiler vorsehen.`, ver.src, [f.ref], fb.at)
      else if (ver.fix && split) { const up = l.filter(r => r.to === g.out).map(r => r.ohm), dn = l.filter(r => c.gnd(r.to)).map(r => r.ohm), k = [...up, ...dn].every(r => r) ? 1 + par(up as number[]) / par(dn as number[]) : undefined
        add('error', 'reg-version', `${f.ref} (${f.value}): feste Ausführung für ${de(ver.fix)} V mit Spannungsteiler an FB`, `${names(l.filter(r => r.to === g.out || c.gnd(r.to)).map(r => r.f))} teilen die Ausgangsspannung. Die feste Ausführung erwartet sie an FB ungeteilt und regelt ${k ? `rechnerisch auf ${de(ver.fix * k)} V` : 'deshalb viel zu hoch'}${vo ? ` statt ${de(vo)} V` : ''}, begrenzt durch den Eingang. Alle Teile an ${c.name(g.out)} sind gefährdet. Die einstellbare Ausführung nehmen oder FB direkt an den Ausgang legen.`, ver.src, [f.ref, ...l.map(r => r.f.ref)], fb.at) }
    }
    // Filterwiderstand vor dem Versorgungspin des Steuerteils
    const fl = FILTER.find(k => k.re.test(t)), fp = fl && padOf(f, fl.pin)
    if (fl && fp?.net && rail(fp.net) === undefined) {
      const l = resAt(fp.net).filter(r => rail(r.to) !== undefined), r = l.length && l.every(q => q.ohm !== undefined) ? par(l.map(q => q.ohm!)) : undefined, u = l.length ? rail(l[0].to)! : 0
      if (r === undefined) open.push({ what: 'Filterwiderstand am Versorgungspin', why: 'Wert oder Speisung nicht erkennbar', ref: f.ref })
      else if (r * fl.amps > 0.05 * u) add('warn', 'supply-filter', `${names(l.map(q => q.f))}: ${show(r, 'Ω')} vor ${role(f, fp)} von ${f.ref} statt ${show(fl.ohm, 'Ω')}`, `${role(f, fp)} versorgt das Steuerteil von ${f.value} und zieht bis ${show(fl.amps, 'A')}. An ${show(r, 'Ω')} fallen davon rechnerisch ${show(r * fl.amps, 'V')} von ${show(u, 'V')} ab, höchstens 5 % (${show(0.05 * u, 'V')}) sollten es sein (Richtwert). Der Regler startet nicht oder schaltet wegen Unterspannung ab.`, fl.src, [...l.map(q => q.f.ref), f.ref], l[0].f.at)
    }
    // Bootstrap-Kondensator: Wert (ob er überhaupt da ist, prüft wiring.ts)
    const bst = padOf(f, /^(BOOT|BST|CBOOT|BOOTSTRAP)$/), sw = padOf(f, /^(SW|LX|PH|PHASE|VSW)\d?$/)
    if (bst?.net && sw?.net) {
      const node = reach(sw.net, 100), l = [...new Map(reach(bst.net, 100).flatMap(n => capsAt(n, m => node.includes(m))).map(q => [q.f, q])).values()], rec = BOOT.find(([re]) => re.test(t)), want = rec?.[1] ?? 1e-7
      if (l.length && l.some(q => q.farad === undefined)) open.push({ what: 'Bootstrap-Kondensator', why: 'Wert nicht lesbar', ref: l[0].f.ref })
      else if (l.length) { const sum = l.reduce((s, q) => s + q.farad!, 0), lo = rec ? want / 5 : 1e-9, hi = want * 22; if (sum < lo * 0.95 || sum > hi) add('warn', 'boot-cap', `${names(l.map(q => q.f))}: Bootstrap-Kondensator ${cap(sum)} an ${f.ref}, ${rec ? `das Datenblatt nennt ${cap(want)}` : `üblich sind ${cap(want)}`}`, `Er speist das Gate des oberen Transistors. ${sum < lo ? `Mit ${cap(sum)} bricht die Gate-Spannung beim ersten Einschalten zusammen, der Wandler läuft nicht oder wird heiß.` : 'Ein so großer Kondensator lädt in der kurzen Sperrzeit nicht nach.'} Als passend gelten hier ${cap(lo)} bis ${cap(hi)} (Richtwert${rec ? ', ein Fünftel bis das 22-Fache des Datenblattwerts' : ''}).`, rec?.[2] ?? `Datenblatt des Schaltreglers, Beschreibung des BOOT-/BST-Pins: ${NOT_READ}`, [...l.map(q => q.f.ref), f.ref], l[0].f.at) }
    }
    if (buck && g.sw) catchDiode(f, g, t, vi, vo)
  }

  /** Ein- und Ausgangskondensatoren: Summe an der Schiene gegen das Datenblatt. Fehlen sie ganz, meldet das review.ts */
  function regCaps(f: Footprint, g: RegulatorNets, t: string, switching: boolean) {
    const row = REG_CAP.find(([re]) => re.test(t))
    for (const [n, k, what] of [[g.inp, 'inp', 'Eingang'], [g.out, 'out', 'Ausgang']] as const) {
      if (n === undefined || c.gnd(n)) continue
      const l = [...new Map(reach(n, 1).flatMap(m => capsAt(m, c.gnd)).map(q => [q.f, q])).values()]; if (!l.length) continue
      const rec = row?.[1][k], sum = l.reduce((s, q) => s + (q.farad ?? 0), 0), lo = rec ? rec / 2 : switching ? 1e-6 : 1e-7, tiny = l.filter(q => q.farad !== undefined && q.farad < 1e-9)
      if (l.some(q => q.farad === undefined)) { open.push({ what: `Kapazität am ${what} des Reglers`, why: 'Kondensatorwert nicht lesbar', ref: f.ref }); continue }
      // An einer langen Schiene zählen auch die Kondensatoren am Verbraucher mit; dem Regler hilft nur, was bei ihm steht
      const from = (k === 'out' && g.sw && g.topo === 'buck' ? at(g.sw).find(q => prefix(q) === 'L' && c.nets(q).includes(n)) : undefined) ?? f, big = l.filter(q => q.farad! >= lo / 4), gap = (o: Footprint) => Math.min(...from.pads.filter(p => p.net === n).flatMap(p => o.pads.filter(q => q.net === n).map(q => Math.hypot(p.at.x - q.at.x, p.at.y - q.at.y))))
      const near = Math.min(...big.map(q => gap(q.f))), far = switching && tiny.length > 0 && big.length > 0 && near > DECAP_FAR
      if (sum >= lo * 0.98 && !far) continue
      add('warn', 'reg-cap-value', `${(tiny.length ? tiny : l).slice(0, 4).map(q => q.f.ref).join(', ')}: ${tiny.length ? tiny.map(q => cap(q.farad!)).filter((v, i, a) => a.indexOf(v) === i).join(' und ') : cap(sum)} am ${what} von ${f.ref}${far && sum >= lo ? `, der nächste brauchbare Kondensator ist ${de(near, 0)} mm entfernt` : `, zusammen ${cap(sum)}`}; ${rec ? `das Datenblatt nennt ${show(rec, 'F')}` : `nötig sind mindestens ${show(lo, 'F')} (Richtwert)`}`, `${c.name(n)}, ${f.ref} (${f.value}). ${switching ? 'Ein Schaltregler zieht und liefert seinen Strom in Pulsen: Ohne genug Kapazität direkt bei ihm entstehen Spannungsspitzen, und die Regelung schwingt.' : 'Ein Linearregler schwingt ohne genug Kapazität am Ausgang.'}${rec ? ' Gemeldet wird unter der Hälfte des Datenblattwerts (Nennwerte, ohne Verlust unter Gleichspannung).' : ''}`, row && rec ? row[2] : `Datenblatt des Reglers, „Capacitor Selection": ${NOT_READ}; Untergrenze als Richtwert`, [...(tiny.length ? tiny : l).slice(0, 6).map(q => q.f.ref), f.ref], (tiny[0] ?? l[0]).f.at)
    }
  }

  /** Diode vom Schaltknoten nach Masse an Abwärtswandlern ohne zweiten Transistor */
  function catchDiode(f: Footprint, g: RegulatorNets, t: string, vi?: number, vo?: number) {
    const row = ASYNC.find(([re]) => re.test(t)); if (!row) return
    const l = at(g.sw!).filter(q => /^(D|CR)$/.test(prefix(q)) && c.nets(q).some(c.gnd) && !tvsLimits(q))
    if (!l.length) { if (!at(g.sw!).some(isQ)) add('warn', 'catch-diode', `${f.ref} (${f.value}): keine Freilaufdiode am Schaltknoten`, `Der Regler hat keinen Transistor nach Masse. Sperrt er, braucht der Drosselstrom einen Weg über eine Schottky-Diode von Masse nach ${c.name(g.sw!)}. Ohne sie zerstört die Spannungsspitze den Regler.`, row[1], [f.ref], f.at); return }
    const d = l[0], lim = diodeLimits(c, d), max = c.data(f)?.ioutMax, slow = SLOW.test(typed(d)), schottky = SCHOTTKY.test(c.text(d)) || /Schottky/i.test(c.data(d)?.desc ?? '')
    if (slow) { add('warn', 'catch-diode', `${d.ref}: ${d.value} ist als Freilaufdiode von ${f.ref} zu langsam`, `Eine Gleichrichterdiode für 50 Hz braucht Mikrosekunden zum Sperren, der Regler schaltet mit ${row && regRow(t)?.fsw ? hertz(regRow(t)!.fsw!) : 'über 50 kHz'}. Bei jedem Einschalten fließt der Strom kurz rückwärts durch sie nach Masse. Eine Schottky-Diode für ${max ? `mindestens ${de(max)} A` : 'den vollen Laststrom'} nehmen.`, row[1], [d.ref, f.ref], d.at); return }
    if (!lim?.i) { open.push({ what: 'Strom der Freilaufdiode am Regler', why: 'Nennstrom der Diode nicht bekannt', ref: d.ref }); return }
    // Mittelwert: Die Diode führt den Laststrom, solange der Regler sperrt
    const own = c.amps(g.out ?? 0) ?? c.amps(g.sw!) ?? (g.out ? railLoad(c, g.out, f)?.a : undefined), off = vi && vo && vi > vo ? 1 - vo / vi : 1, avg = own === undefined ? undefined : own * off, floor = max && 0.1 * max
    if (avg !== undefined ? avg > lim.i * 1.02 : floor !== undefined && lim.i < floor) add('warn', 'catch-diode', `${d.ref}: ${d.value} verträgt ${show(lim.i, 'A')}, als Freilaufdiode von ${f.ref} fließen ${avg !== undefined ? `im Mittel ${show(avg, 'A')}` : `bis ${de(max!)} A`}`, `Sperrt der Regler, übernimmt sie den ganzen Drosselstrom${own !== undefined ? ` (${show(own, 'A')} am Netz, ${Math.round(off * 100)} % der Zeit)` : ''}${max ? `; ${f.value} liefert bis ${de(max)} A` : ''}. Sie brennt durch, danach auch der Regler. Nötig ist eine Schottky-Diode mit einem Nennstrom über dem Laststrom${schottky ? '; diese ist eine Schottky-Diode, aber viel zu klein' : ''}.`, `${row[1]}; Nennstrom der Diode: ${lim.from}`, [d.ref, f.ref], d.at)
    else if (avg === undefined) open.push({ what: 'Strom der Freilaufdiode am Regler', why: 'Laststrom nicht eingetragen', ref: d.ref })
  }

  // ---------------------------------------------------------------- Abblockkondensatoren nah am Baustein
  for (const f of chips) {
    // Steckmodule und Entwicklungsplatinen bringen ihre Kondensatoren mit; ein Funkmodul zum Auflöten verlangt sie auf der Platine
    if (READY_MODULE.test(`${f.value} ${f.lib.split(':').pop()}`) || c.pk(f).kind === 'module' && f.pads.filter(p => p.type === 'thru').length * 2 > f.pads.length) continue
    if (isEsd(f) || c.nets(f).length < 3 || regs.some(r => r.f === f) || !c.nets(f).some(c.gnd) || /OPTO|(PC|EL|LTV-?)8\d7|TL431|ULN2/i.test(c.text(f))) continue
    for (const n of c.nets(f)) {
      const pads = f.pads.filter(p => p.net === n && SUP.test(role(f, p))); if (!pads.length || rail(n) === undefined) continue
      const l = capsAt(n, c.gnd), good = l.filter(q => (q.farad ?? 1) >= DECAP_MIN), tiny = l.filter(q => q.farad !== undefined && q.farad < DECAP_MIN)
      // gar kein Kondensator an der Schiene: supply-cap in review.ts
      if (!good.length && !tiny.length) continue
      const gap = (o: Footprint) => Math.min(...pads.flatMap(p => o.pads.filter(q => q.net === n).map(q => Math.hypot(p.at.x - q.at.x, p.at.y - q.at.y)))), best = good.length ? Math.min(...good.map(q => gap(q.f))) : Infinity; if (best <= DECAP_FAR) continue
      const small = tiny.filter(q => gap(q.f) <= DECAP_FAR), pin = `${role(f, pads[0])} (Pin ${pads[0].num})`
      add('warn', 'decap-near', `${small.length ? `${small.map(q => q.f.ref).join(', ')}: ${[...new Set(small.map(q => cap(q.farad!)))].join(', ')} ${small.length === 1 ? 'ist' : 'sind'} als Abblockung von ${f.ref} zu wenig` : `${f.ref} (${f.value}): kein Abblockkondensator in der Nähe`}`, `An ${pin} von ${f.ref} (${f.value}) gehören 100 nF, mindestens ${show(DECAP_MIN, 'F')} (Richtwert), höchstens ${DECAP_FAR} mm entfernt. ${good.length ? `Der nächste brauchbare Kondensator an ${c.name(n)} ist ${good.reduce((a, q) => gap(q.f) < gap(a.f) ? q : a).f.ref} in ${de(best, 0)} mm Abstand` : `An ${c.name(n)} gibt es keinen brauchbaren`}. Bei schnellen Stromspitzen bricht die Spannung am Baustein ein; Controller starten dann neu, Funkmodule senden nicht.`, DECAP_SRC, [f.ref, ...small.map(q => q.f.ref)], pads[0].at)
    }
  }

  // ---------------------------------------------------------------- Z-Diode als Versorgung, zu kleine Versorgungsspannung
  const zeners = new Map<number, NonNullable<ReturnType<typeof zenerRail>>>(); for (const n of new Set(c.parts.flatMap(c.nets))) { const s = zenerRail(c, n, rail); if (s) zeners.set(n, s) }
  for (const [n, s] of zeners) for (const r of s.from) {
    if (r.ohm === undefined) { open.push({ what: 'Vorwiderstand der Z-Diode', why: 'Wert nicht lesbar', ref: r.f.ref }); continue }
    const u = rail(r.to)! - s.v, size = resSize(r.f), pn = size && (YAGEO_RC[size as keyof typeof YAGEO_RC]?.p ?? RES_V[size]?.p), p = u * u / Math.max(r.ohm, 0.1), i = u / Math.max(r.ohm, 0.1); if (u <= 0) continue
    if (!pn) { open.push({ what: 'Leistung am Vorwiderstand der Z-Diode', why: 'Baugröße nicht erkannt', ref: r.f.ref }); continue }
    const allowed = resPowerAt(pn, c.prof.ambient)
    if (p > allowed) add('warn', 'zener-feed', `${r.f.ref}: ${show(r.ohm, 'Ω')} vor der Z-Diode ${s.z.ref} setzen ${show(p, 'W')} um, erlaubt sind ${show(allowed, 'W')}`, `Zwischen ${c.name(r.to)} (${show(rail(r.to)!, 'V')}) und ${c.name(n)} (${show(s.v, 'V')} an ${s.z.value}) liegen ${show(u, 'V')}, es fließen ${show(i, 'A')}. Widerstand (${size}) und Z-Diode (${show(i * s.v, 'W')}) brennen durch. Für höchstens die halbe Belastung sind mindestens ${show(u * u / (0.5 * allowed), 'Ω')} nötig.`, 'P = U² / R; Nennleistung: Yageo RC_L, Datenblatt V.12, Tab. 2 (nachgelesen 2026-12-25), bis 70 °C, linear auf 0 bei 155 °C', [r.f.ref, s.z.ref], r.f.at)
  }
  // Vorwiderstand so groß, dass für den Baustein dahinter nichts übrig bleibt
  for (const [n, s] of zeners) {
    const user = at(n).find(q => c.isIC(q) && c.on(n).some(x => x.f === q && SUP.test(role(q, x.pad)))); if (!user || s.from.some(r => r.ohm === undefined)) continue
    const i = s.from.reduce((a, r) => a + Math.max(0, rail(r.to)! - s.v) / Math.max(r.ohm!, 0.1), 0); if (s.top <= s.v * 1.05 || i >= SHUNT_MIN) continue
    add('warn', 'zener-feed', `${names(s.from.map(r => r.f))}: nur ${show(i, 'A')} für ${user.ref} (${user.value})`, `Zwischen ${c.name(s.from[0].to)} (${show(s.top, 'V')}) und ${c.name(n)} (${show(s.v, 'V')} an ${s.z.value}) lässt der Widerstand höchstens ${show(i, 'A')} fließen. Davon leben ${user.ref} und die Z-Diode; die Versorgung bricht zusammen, sobald der Baustein arbeitet. Üblich sind einige Milliampere, hier also höchstens etwa ${show((s.top - s.v) / 5e-3, 'Ω')}.`, 'I = (U − Uz) / R; 1 mA als Richtwert für den Eigenbedarf eines Gate-Treibers', [...s.from.map(r => r.f.ref), user.ref], s.from[0].f.at)
  }

  // ---------------------------------------------------------------- Freigabe und Reset: Wert des Pull-ups und Zeit bis zum Einschalten
  const EN_ROLE = /^(N?RST|N?RESET|NRST|MCLR|EN|CHIP_?EN|CHIP_?PU)$/, seenEn = new Set<number>()
  for (const f of chips) for (const p of f.pads) {
    if (!p.net || seenEn.has(p.net) || !isPin(p) || !EN_ROLE.test(role(f, p)) || c.gnd(p.net) || rail(p.net) !== undefined) continue; seenEn.add(p.net)
    const ups = resAt(p.net).filter(r => rail(r.to) !== undefined), cs = capsAt(p.net, c.gnd); if (!ups.length) continue
    const dark = ups.find(r => r.ohm === undefined)?.f ?? cs.find(q => q.farad === undefined)?.f; if (dark) { open.push({ what: `Einschaltzeit an ${c.name(p.net)}`, why: 'Wert nicht lesbar', ref: dark.ref }); continue }
    const r = par(ups.map(u => u.ohm!)), k = cs.reduce((s, q) => s + q.farad!, 0), wait = 1.39 * r * k, pin = `${role(f, p)} von ${f.ref}`
    if (wait > EN_WAIT) add('warn', 'enable-delay', `${[...ups.map(u => u.f), ...cs.map(q => q.f)].map(q => q.ref).join(' und ')}: ${pin} wird erst nach etwa ${de(wait, wait < 10 ? 1 : 0)} s High`, `${show(r, 'Ω')} laden ${cap(k)} an ${c.name(p.net)}. Bis drei Viertel der Versorgung vergehen 1,39 · R · C. So lange tut die Platine nichts, und nach kurzem Aus- und Einschalten hält der Kondensator noch Spannung. Üblich sind 10 kΩ und 100 nF bis 1 µF, also wenige Millisekunden. Ist die Wartezeit gewollt, den Punkt mit Begründung freigeben.`, 't = R · C · ln 4; Grenze 1 s als Richtwert', [f.ref, ...ups.map(u => u.f.ref), ...cs.map(q => q.f.ref)], p.at)
    else if (r > EN_PULL) add('warn', 'enable-delay', `${names(ups.map(u => u.f))}: ${show(r, 'Ω')} an ${pin} ist zu hochohmig`, `Schon 1 µA Leckstrom an ${c.name(p.net)} verschiebt den Pegel um ${show(Math.min(r * 1e-6, rail(ups[0].to)!), 'V')}, ebenso Feuchte und Flussmittelreste. Üblich sind 10 bis 100 kΩ.`, 'U = I · R; Grenze 1 MΩ als Richtwert', [f.ref, ...ups.map(u => u.f.ref)], p.at)
  }

  for (const f of chips) {
    const d = c.data(f), min = d?.vccMin; if (!min || regs.some(r => r.f === f)) continue
    for (const n of new Set(f.pads.filter(p => p.net && !c.gnd(p.net) && SUP.test(role(f, p))).map(p => p.net))) {
      const z = zeners.get(n), v = rail(n) !== undefined ? nominal(n) : z?.v; if (v === undefined || v >= min * 0.97) continue
      const read = d!.read?.includes('vccMin')
      add('warn', 'supply-min', `${f.ref} (${f.value}): ${show(v, 'V')} Versorgung, nötig sind mindestens ${show(min, 'V')}`, `${c.name(n)} ${z ? `wird von ${z.z.ref} (${z.z.value}) auf ${show(v, 'V')} begrenzt` : `führt ${show(v, 'V')}`}. Darunter arbeitet der Baustein nicht sicher${/CAN|RS-485|treiber/i.test(d!.desc ?? '') ? ', seine Ausgänge erreichen die verlangten Pegel nicht' : ''}. Einen Typ für diese Spannung nehmen oder ihn an eine passende Schiene legen.`, read ? d!.src! : `Bauteildatenbank ${d!.mpn}: ${NOT_READ}`, [f.ref, ...(z ? [z.z.ref] : [])], f.at)
    }
  }

  // ---------------------------------------------------------------- Optokoppler: Strom durch die LED, Pull-up am Ausgang
  const field = fieldVolts(board, c)
  for (const f of c.parts) {
    const row = OPTO.find(([re]) => re.test(text(f))), multi = f.pads.filter(isPin).length > 4; if (multi && (row || OPTO_MULTI.test(text(f)))) open.push({ what: 'Strom durch die LED des Optokopplers', why: 'Bauform mit mehreren Kanälen nicht hinterlegt', ref: f.ref }); if (!row || multi) continue
    // Fehlen die Pinnamen in der Datei, gilt für die 817er-Reihe ihre feste Belegung: 1 Anode, 2 Kathode, 3 Emitter, 4 Kollektor
    const bare = !f.pads.some(p => role(f, p)) && /817/.test(row[0].source) && /817/.test(text(f)), end = (re: RegExp, num: string) => (bare ? f.pads.find(p => p.num === num) : padOf(f, re))?.net
    const a = end(/^(A|ANODE)$/, '1'), k = end(/^(K|CATHODE|KATHODE)$/, '2'), em = end(/^(E|EMITTER)$/, '3'), col = end(/^(C|COL|COLLECTOR)$/, '4'); if (!a || !k || a === k) { if (!f.pads.some(p => role(f, p)) && !bare) open.push({ what: 'Strom durch die LED des Optokopplers', why: 'Pinnamen fehlen', ref: f.ref }); continue }
    // Klemme, Masse oder Schiene ist schon das äußere Ende; Widerstände der Nachbarkanäle zählen dort nicht
    const outerEnd = (n: number) => c.gnd(n) || rail(n) !== undefined || at(n).some(isConn)
    const what = 'Strom durch die LED des Optokopplers', ser = [a, k].filter(n => !outerEnd(n)).flatMap(n => resAt(n).filter(r => !(c.nets(r.f).includes(a) && c.nets(r.f).includes(k))).map(r => ({ ...r, n }))), across = resAt(a).filter(r => r.to === k), far = (n: number) => { const l = ser.filter(r => r.n === n); return l.length === 1 ? l[0].to : l.length ? undefined : n }
    const p = far(a), m = far(k); if (p === undefined || m === undefined || ser.some(r => r.ohm === undefined) || across.some(r => !r.ohm)) { open.push({ what, why: 'Vorwiderstand nicht eindeutig oder nicht lesbar', ref: f.ref }); continue }
    /** Spannung am äußeren Ende: bekannt, über einen Kontakt an der Klemme, aus dem Auftrag oder die Versorgung des treibenden Bausteins */
    const outer = (n: number): { v: number; how: string } | undefined => {
      const v = nominal(n); if (v !== undefined && !c.sw(n)) return { v, how: `${c.name(n)} ${show(v, 'V')}` }
      const conn = at(n).find(isConn)
      if (conn) {
        const l = c.nets(conn).filter(q => q !== n).map(nominal).filter((q): q is number => q !== undefined && q > 0), top = Math.max(...l)
        return l.length ? { v: top, how: `Kontakt an ${conn.ref}, gespeist mit ${show(top, 'V')}` } : field ? { v: field, how: `Eingang ${c.name(n)}, laut Auftrag für ${show(field, 'V')}-Signale` } : undefined
      }
      const ic = at(n).find(q => isMcuName(q) || !!espChip(q)), inner = ic ? coreNets(board, ic) : undefined, l = ic ? c.nets(ic).filter(q => !inner!.has(q)).map(rail).filter((q): q is number => q !== undefined) : []; return l.length ? { v: Math.min(...l), how: `Ausgang von ${ic!.ref} an ${show(Math.min(...l), 'V')}` } : undefined
    }
    // Eine Schiene an der Kathode zählt mit ihrer Spannung. An einer Klemme ohne bekannte Spannung ist 0 V der ungünstigste Fall
    const back = rail(m) === undefined ? undefined : nominal(m), free = back === undefined && !c.gnd(m) && at(m).some(isConn), hi = outer(p), lo = c.gnd(m) ? 0 : back ?? (free || at(m).some(q => isQ(q) && c.nets(q).some(c.gnd)) || at(m).some(q => c.isIC(q)) ? 0 : nominal(m)), rs = ser.reduce((s, r) => s + r.ohm!, 0), leak = across.length ? VF / par(across.map(r => r.ohm!)) : 0, who = ser.map(r => r.f.ref).join(' + ')
    if (!hi || lo === undefined || lo > 0 && hi.v <= lo) { open.push({ what, why: !ser.length ? `kein Vorwiderstand im Kreis, Signalspannung an ${c.name(p)} nicht bekannt` : `Signalspannung an ${c.name(p)} nicht bekannt (${who} ist bis ${de(VF + rs * (row[1] + leak), 0)} V ausreichend; mit set_net_voltage eintragen)`, ref: f.ref }); continue }
    if (!ser.length) {
      // Ohne Widerstand begrenzt nur, was am anderen Ende sitzt: Schiene, Masse, Controllerpin und Transistor tun es nicht, eine Stromquelle vielleicht schon
      const ends = [p, m].map(n => c.gnd(n) || rail(n) !== undefined ? 'fest' : at(n).some(isConn) ? 'klemme' : at(n).some(q => isQ(q) || q !== f && (isMcuName(q) || !!espChip(q))) && at(n).every(q => q === f || isQ(q) || c.isIC(q) || /^(TP|C)$/.test(prefix(q))) ? 'schalter' : 'offen'), u = hi.v - lo
      if (ends.includes('offen') || u <= VF) { open.push({ what, why: `kein Vorwiderstand im Kreis, ${u <= VF ? 'Spannung zu klein für die LED' : 'das Teil in Reihe ist nicht beurteilt'}`, ref: f.ref }); continue }
      add(ends.every(e => e === 'fest') ? 'error' : 'warn', 'opto-current', `${f.ref}: LED ohne Vorwiderstand zwischen ${c.name(p)} und ${c.name(m)}`, `${hi.how}${lo > 0 ? ` gegen ${c.name(m)} ${show(lo, 'V')}` : ''}, die LED im Optokoppler braucht nur etwa ${de(VF)} V. Nichts begrenzt den Strom, sie brennt beim ersten Einschalten durch.${ends.includes('klemme') ? ' In Ordnung nur, wenn der Widerstand außen in der Leitung sitzt.' : ''} Nötig sind mehr als ${show((u - VF) / row[1], 'Ω')} in Reihe, für 5 mA etwa ${show((u - VF) / 5e-3, 'Ω')}.`, `I = (U − Uf) / R; ${row[2]}; Flussspannung als Richtwert`, [f.ref], f.at); continue
    }
    if (lo > 0) hi.how += ` gegen ${c.name(m)} ${show(lo, 'V')}`; else if (free) hi.how += `; ${c.name(m)} an der Klemme mit 0 V angenommen`
    const all = Math.max(0, (hi.v - lo - VF) / Math.max(rs, 0.1)), amps = Math.max(0, all - leak), rmin = (hi.v - lo - VF) / (row[1] + leak)
    if (amps > row[1]) { add('warn', 'opto-current', `${who}: ${show(rs, 'Ω')} vor der LED von ${f.ref} ergeben ${show(amps, 'A')}, erlaubt sind ${show(row[1], 'A')}`, `${hi.how}, Flussspannung etwa ${de(VF)} V${across.length ? `, ${names(across.map(r => r.f))} übernimmt ${show(leak, 'A')}` : ''}. Die LED im Optokoppler brennt durch, ${who} setzt dabei ${show((hi.v - lo - VF) ** 2 / Math.max(rs, 0.1), 'W')} um. Nötig sind mehr als ${show(rmin, 'Ω')}, üblich sind 2 bis 10 mA. Gilt eine kleinere Signalspannung, sie am Netz ${c.name(p)} eintragen.`, `I = (U − Uf) / R; ${row[2]}; Flussspannung als Richtwert`, [...ser.map(r => r.f.ref), f.ref], ser[0].f.at); continue }
    const pull = col && em !== undefined && c.gnd(em) ? resAt(col).filter(r => rail(r.to) !== undefined) : [], vr = pull.length ? rail(pull[0].to)! : 0
    if (!pull.length || pull.some(r => !r.ohm)) continue
    // Für ein sicheres Low (0,3 · VCC) muss der Ausgang 70 % der Schiene über den Pull-up ziehen
    const rp = par(pull.map(r => r.ohm!)), want = 0.7 * vr / rp, can = amps * CTR; if (can >= want) continue
    const weak = amps < 1e-3, src = `Low bis 0,3 · VCC am Eingang; I(C) = CTR · I(F), CTR 50 % als kleinste Klasse der Bauart (Richtwert); I = (U − Uf) / R`
    add('warn', 'opto-pull', weak ? `${who}: ${show(rs, 'Ω')} vor der LED von ${f.ref} lassen nur ${show(amps, 'A')} durch die LED${across.length ? `, ${names(across.map(r => r.f))} nimmt ${show(Math.min(all, leak), 'A')} weg` : ''}` : `${names(pull.map(r => r.f))}: Pull-up ${show(rp, 'Ω')} am Ausgang von ${f.ref} zu klein`, `Der Ausgang muss für ein sicheres Low ${show(want, 'A')} ziehen (${show(vr, 'V')} an ${show(rp, 'Ω')}). ${amps > 0 ? `Durch die LED fließen ${show(amps, 'A')} (${hi.how}), das reicht bei der kleinsten Ausbeute für ${show(can, 'A')}` : `Durch die LED fließt nichts (${hi.how}): ${names(across.map(r => r.f))} übernimmt den ganzen Strom`}. ${c.name(col!)} erreicht nie Low, der Eingang schaltet nicht. ${weak ? 'Einen kleineren Vorwiderstand nehmen' : `Der Pull-up braucht mindestens ${show(0.7 * vr / Math.max(can, 1e-9), 'Ω')}, üblich sind 4,7 bis 10 kΩ`}.`, src, [...(weak ? ser : pull).map(r => r.f.ref), f.ref], (weak ? ser : pull)[0].f.at)
  }

  // ---------------------------------------------------------------- Busabschluss
  for (const f of chips) {
    const can = padOf(f, /^CAN_?H$/), h = can ?? (/485|75176|THVD14|65HVD[01]\d/.test(text(f)) ? padOf(f, /^A(\/.*)?$/) : undefined), l = can ? padOf(f, /^CAN_?L$/) : h && padOf(f, /^B(\/.*)?$/); if (!h?.net || !l?.net || h.net === l.net) continue
    const bus = can ? 'CANH und CANL' : 'A und B', found: { parts: Footprint[]; ohm: number }[] = []
    for (const r of resAt(h.net)) {
      if (c.gnd(r.to) || c.v(r.to) !== undefined) continue
      // direkt, über eine Lötbrücke oder als geteilter Abschluss mit Kondensator in der Mitte
      const next = r.to === l.net ? [] : at(r.to).filter(q => q !== r.f && !isC(q) && prefix(q) !== 'TP'); if (r.to !== l.net && !(next.length === 1 && c.nets(next[0]).includes(l.net) && (isR(next[0]) || /^(JP|SJ|SW|S)$/.test(prefix(next[0]))))) continue
      const parts = next.length && isR(next[0]) ? [r.f, next[0]] : [r.f], ohms = parts.map(ohmOf); if (ohms.some(o => o === undefined)) { open.push({ what: 'Abschlusswiderstand am Bus', why: 'Wert nicht lesbar', ref: r.f.ref }); continue }
      found.push({ parts, ohm: ohms.reduce((s: number, o) => s + o!, 0) })
    }
    // Mehrere Widerstände wirken zusammen: Ein hochohmiger neben 120 Ω schadet nicht
    if (!found.length) continue
    const sum = par(found.map(q => q.ohm)), refs = found.flatMap(q => q.parts); if (sum >= 45 && sum <= 150) continue
    add('warn', 'bus-termination', `${found.map(q => q.parts.map(p => p.ref).join(' + ')).join(' ∥ ')}: ${show(sum, 'Ω')} zwischen ${bus} statt 120 Ω`, `${sum > 150 ? 'So ist der Bus nicht abgeschlossen: Die Signale laufen am Leitungsende zurück, bei langen Leitungen und hohen Datenraten gehen Nachrichten verloren.' : `Der Treiber ${f.ref} kann diese Last nicht treiben, die Pegel auf dem Bus brechen ein.`} An jedes der beiden Leitungsenden gehören 120 Ω. Als passend gelten hier 45 bis 150 Ω (Richtwert). Sitzt die Platine nicht am Ende, bleibt der Widerstand unbestückt. Ist ein hochohmiger Teilabschluss gewollt, den Punkt mit Begründung freigeben.`, can ? les('TI SN65HVD23x (SLOS346O)', 'Kap. 11.2: 120 Ω an jedem Ende des Busses') : `${les('TI THVD14xx (SLLSEY3E)', 'Kap. 10.2: Abschluss an jedem Kabelende gleich dem Wellenwiderstand')}; 120 Ω für übliche Kabel als Richtwert`, [...refs.map(q => q.ref), f.ref], refs[0].at)
  }

  // ---------------------------------------------------------------- Strombegrenzung des Motortreibers
  const motor = board.design?.want?.find(w => w.key === 'motorAmps')?.v
  for (const f of chips) {
    if (!/DRV8871/.test(text(f))) continue
    const pad = padOf(f, /^ILIM$/), l = pad?.net ? resAt(pad.net).filter(r => c.gnd(r.to)) : [], src = les('TI DRV8871 (SLVSCY9B)', 'Kap. 7.3.3: I = 64 kV / R, R mindestens 15 kΩ')
    if (!l.length || l.some(r => !r.ohm)) { open.push({ what: 'Strombegrenzung des Motortreibers', why: 'Widerstand an ILIM nicht erkennbar', ref: f.ref }); continue }
    const r = par(l.map(q => q.ohm!)), i = 64e3 / r, refs = [...l.map(q => q.f.ref), f.ref], who = names(l.map(q => q.f))
    if (r < 15e3 * 0.98) add('warn', 'motor-limit', `${who}: ${show(r, 'Ω')} an ILIM von ${f.ref}, erlaubt sind mindestens 15 kΩ`, `Rechnerisch begrenzt der Treiber damit erst bei ${show(i, 'A')}; er selbst verträgt kurz 3,6 A. Ein blockierter Motor überlastet Treiber und Leiterbahnen.`, src, refs, l[0].f.at)
    else if (motor && i < motor) add('warn', 'motor-limit', `${who}: ${show(r, 'Ω')} an ILIM von ${f.ref} begrenzen auf ${show(i, 'A')}, der Motor braucht ${show(motor, 'A')}`, `Der Treiber schaltet ab, bevor der Motor seinen Nennstrom erreicht: Er läuft nicht an oder ohne Kraft. Für ${show(motor, 'A')} dürfen es höchstens ${show(64e3 / motor, 'Ω')} sein, mit Reserve für den Anlauf ${show(64e3 / (2 * motor), 'Ω')}.`, `${src}; Motorstrom aus dem Auftrag`, refs, l[0].f.at)
  }
}

/** Signalspannung der Optokoppler-Eingänge einer aus einem Wunsch gebauten Platine: Der Entwurf legt sie auf 12-V-Signale bis 16 V Eingangsspannung aus, sonst auf 24 V (design/plan.ts) */
function fieldVolts(board: Board, c: LimitCtx): number | undefined {
  const want = board.design?.want; if (!want?.some(w => w.key === 'input')) return undefined
  const top = Math.max(0, ...[...c.volts].filter(([n]) => /^VIN(_RAW)?$/i.test(netLeaf(board.nets[n] ?? ''))).map(([, v]) => v.v))
  return top > 0 && top <= 16 ? 12 : 24
}

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const VALUE_INFO: Record<string, [checked: string, limit: string]> = {
  'charge-timer': ['Zeitgrenze des Ladebausteins', '18 bis 72 kΩ an TMR'],
  'fet-channel': ['Kanalart der MOSFETs gegen ihre Beschaltung', 'N-Kanal nach Masse und am Zellenschutz, P-Kanal an Plus und als Verpolschutz'],
  'part-body': ['Bauform des Typs gegen den Footprint', 'dieselbe Bauform, soweit in Teileliste oder Herstellernummer belegt'],
  'charge-ts': ['Widerstand am Temperatureingang des Ladebausteins', 'Spannung im Ladefenster des Datenblatts'], 'charge-ilim': ['Widerstand für den Eingangsstrom des Ladebausteins', 'Bereich des Datenblatts'],
  'reg-frequency': ['Schaltfrequenz aus dem Widerstand am RT-Pin', 'einstellbarer Bereich des Reglers'], 'reg-compensation': ['Durchtrittsfrequenz aus dem Widerstand am COMP-Pin', 'höchstens die halbe Schaltfrequenz'],
  'reg-ontime': ['Einschaltzeit des Schaltreglers bei höchster Eingangsspannung', 'kleinste Einschaltzeit laut Datenblatt'], 'reg-version': ['feste oder einstellbare Ausführung des Reglers gegen die Beschaltung von FB', 'fest: FB am Ausgang; einstellbar: FB am Teiler'], 'reg-cap-value': ['Kapazität am Ein- und Ausgang der Regler', 'mindestens die Hälfte des Datenblattwerts, sonst Richtwert 1 µF bzw. 0,1 µF'],
  'supply-filter': ['Filterwiderstand vor dem Versorgungspin', 'höchstens 5 % Spannungsabfall (Richtwert)'], 'catch-diode': ['Freilaufdiode nicht synchroner Abwärtswandler', 'schnell genug, Nennstrom über dem mittleren Diodenstrom'],
  'decap-near': ['Abblockkondensator an den Versorgungspins', 'mindestens 10 nF, höchstens 10 mm entfernt (Richtwert)'], 'enable-delay': ['Pull-up und Kondensator an Freigabe- und Reseteingängen', 'höchstens 1 s bis High, höchstens 1 MΩ (Richtwerte)'], 'zener-feed': ['Leistung und Strom am Vorwiderstand der Z-Diode', 'Nennleistung der Baugröße'], 'supply-min': ['Versorgungsspannung der Bausteine', 'kleinste Betriebsspannung laut Teileliste'],
  'opto-current': ['Strom durch die LED der Optokoppler', 'Grenzwert des Typs, meist 50 mA'], 'opto-pull': ['Pull-up am Optokoppler gegen den übertragenen Strom', 'Low bis 0,3 · VCC bei kleinster Ausbeute'],
  'bus-termination': ['Abschlusswiderstand an CAN und RS-485', '120 Ω, passend sind 45 bis 150 Ω'], 'motor-limit': ['Strombegrenzung des Motortreibers', 'über dem Motorstrom, Widerstand ab 15 kΩ']
}
