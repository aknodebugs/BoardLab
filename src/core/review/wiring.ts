// Beschaltungsfehler, die erst aus dem Zusammenspiel mehrerer Pins folgen: Ladestrom, Serien- und Bootstrap-Bauteile, vertauschte Leitungen,
// Transistoransteuerung, Relaisspule, Messwiderstand. Jede Regel meldet nur, was aus Pinnamen (oder hinterlegter Belegung), Netznamen und
// Werten sicher folgt; fehlt eine Angabe, steht der Punkt unter „nicht geprüft". Aufgerufen aus review.ts.
import { isPin } from '../model'
import type { Board, Footprint, Pad, TextItem, Vec2 } from '../model'
import { findSeed } from '../parts/db'
import { coreNets } from '../parts/corePins'
import { mcuSpec, isMcuName, espChip, ESP_RULES, espText, moduleTable } from '../parts/mcuPins'
import { mpnOf } from '../export/jlc'
import { netLeaf } from '../netNames'
import { isSolidState, relayCoils } from './coil'
import { fetChannel, fetNets, isFet, type LimitCtx } from './derating'
import { switchedNets } from './feeds'
import { galvanicGroups } from './power'
import type { Part, ReviewFinding } from './review'
import { regulatorNets, type NetVoltage } from './voltages'

export interface WireCtx {
  board: Board; parts: Part[]; volts: Map<number, NetVoltage>; limits: LimitCtx
  on(n: number): { part: Part; pad: Pad }[]
  isGnd(n: number): boolean; isRail(n: number): boolean
  /** Rolle eines Pads: Pinname oder hinterlegte Belegung, sonst leer */
  role(p: Part, pad: Pad): string
  reachOf(n: number, max: number): number[]
  isEsd(p: Part): boolean; isPort(p: Part): boolean
  add(severity: ReviewFinding['severity'], rule: string, title: string, detail: string, source: string, refs: string[], at?: Vec2): void
  open: { what: string; why: string; ref: string }[]
}

const de = (v: number, d = 1) => (+v.toFixed(d)).toString().replace('.', ',')
const fmtR = (o: number) => o >= 1e6 ? `${de(o / 1e6, 2)} MΩ` : o >= 1e3 ? `${de(o / 1e3, 2)} kΩ` : `${de(o)} Ω`
const GEL = 'nachgelesen 2026-12-25', PINS = 'Pinnamen der Platine bzw. Pinbelegung im Datenblatt'

/** Ladebausteine mit einem Widerstand nach Masse: Ladestrom I = k / R */
const CHARGER: { re: RegExp; pin: RegExp; k: number; max: number; /** erlaubter Widerstand [kleinster, größter] in Ω */ ohm?: [number, number]; /** was der Baustein bei zu kleinem Widerstand tut */ low?: string; src: string }[] = [
  { re: /BQ2407\d/, pin: /^ISET$/, k: 890, max: 1.5, ohm: [590, 8900], low: 'Unter etwa 400 Ω hält er den Anschluss beim Einschalten für kurzgeschlossen und lädt nicht (1,3 mA, Schwelle 520 mV).', src: 'TI BQ2407x (SLUS810N), Kap. 9.3.5: I = 890 AΩ / R, R 590 Ω bis 8,9 kΩ, höchstens 1,5 A (nachgelesen 2026-12-26)' },
  { re: /T[PC]4056/, pin: /^PROG$/, k: 1200, max: 1, src: `NanJing Top Power TP4056, „Rprog Current Setting": I = 1200 V / R, höchstens 1 A (${GEL})` },
  { re: /MCP7383[12]/, pin: /^PROG$/, k: 1000, max: 0.5, src: `Microchip MCP73831/2 (DS20001984G), Kap. 5.1: I = 1000 V / R, höchstens 500 mA (${GEL})` },
  { re: /BQ21040/, pin: /^ISET$/, k: 540, max: 0.8, src: `TI bq21040 (SLUSCE2D), „Detailed Design Procedure": R = 540 AΩ / I, höchstens 0,8 A (${GEL})` },
  { re: /(TP|LTC)4054/, pin: /^PROG$/, k: 1000, max: 0.8, src: 'Analog Devices LTC4054: I = 1000 V / R, höchstens 0,8 A (nicht nachgelesen)' }
]
/** Verhalten eines offenen Freigabe-Eingangs laut Datenblatt; für alle anderen Typen bleibt der Punkt offen */
const EN_OPEN: [RegExp, 'aus' | 'an' | 'undefiniert', string][] = [
  [/AP2112/, 'aus', `Diodes AP2112, „EN Pull Down Resistor" (${GEL})`], [/LP2985/, 'undefiniert', `TI LP2985 (SLVS522S), Tab. 4-1: ON/OFF an VIN legen, wenn er nicht gebraucht wird (${GEL})`],
  [/TPS5433[1-2]|TPS54[23]31/, 'an', `TI TPS54331, „Pin Functions" (${GEL})`], [/AP6320[0135]/, 'an', `Diodes AP63200, Tab. „Electrical Characteristics": VEN = OPEN (${GEL})`]
]
/** USB-Seriell-Wandler: TXD ist dort immer der Ausgang (bei CAN- und Ethernet-Bausteinen heißt der Eingang so) */
const UART = /CH34\d|CH9102|CP210\d|FT23\d|PL2303|MCP2200/
/** Bausteine, deren Pins über der Versorgung nicht fest sind (nur Typen, bei denen das Datenblatt keine 5-V-festen Pins nennt) */
const NOT5V = /ESP32|ESP-?WROOM|RP2040|NRF5[123]|SAMD2\d|SAM[DE]5\d|BM[EP]\d80|SHT4\d|W25Q\d|SX127\d|RFM9[56]/
const PREBIAS = /DT[AC]\d|PDT[AC]|MMUN|MUN[25]|BCR[1-5]\d\d|RN[12]\d{3}|UM[DH]\d|DDT[AC]|digital/i

type Sig = 'sda' | 'scl' | 'sck' | 'mosi' | 'miso' | 'in' | 'out' | 'cs'
const SIGS: [RegExp, Sig][] = [[/^(I2C)?SDA$/, 'sda'], [/^(I2C)?SCL$/, 'scl'], [/^(SPI)?(SCK|SCLK|CLK|SPC)$/, 'sck'], [/^(SPI)?(MOSI|COPI|PICO)$/, 'mosi'], [/^(SPI)?(MISO|CIPO|POCI)$/, 'miso'], [/^(SDI|DI|SI)$/, 'in'], [/^(SDO|DO|SO)$/, 'out'], [/^(SPI)?(N?CS|CSN|CSB|NSS)$/, 'cs']]
/** Vierfach-SPI: IO0 trägt die Daten zum Speicher, IO1 die Daten zurück */
const quad = (leaf: string): Sig[] => { const m = /(?:SPI|FLASH)\w*?[_-]?(?:IO|SD|D)([01])$/.exec(leaf); return m ? [m[1] === '0' ? 'mosi' : 'miso'] : [] }
const sigsOf = (s: string) => [...new Set(s.toUpperCase().split(/[^A-Z0-9]+/).map(t => t.replace(/(?<=[A-Z])\d+$/, '').replace(/^(I2C|SPI)\d(?=[A-Z])/, '$1')).flatMap(t => SIGS.filter(([re]) => re.test(t)).map(([, k]) => k)))]
/** Was an einem Netz dieses Namens nicht hängen darf. SDI/SDO zählen aus der Sicht des angeschlossenen Bausteins. */
const CLASH: Partial<Record<Sig, Sig[]>> = { sda: ['scl', 'sck'], scl: ['sda', 'mosi', 'miso', 'in', 'out'], sck: ['sda', 'mosi', 'miso', 'in', 'out', 'cs'], mosi: ['miso', 'scl', 'sck', 'out', 'cs'], miso: ['mosi', 'scl', 'sck', 'in', 'cs'], cs: ['scl', 'sck', 'sda', 'mosi', 'miso', 'in', 'out'] }
const PLUS = /^(\+|P\+|B\+|BAT\+|V?BAT|VBUS|VCC|VDD|V\+|POS(ITIVE)?|PLUS)$/, MINUS = /^(-|P-|B-|BAT-|GND\d?|VSS|NEG(ATIVE)?|MINUS)$/

export function wiringRules(c: WireCtx): void {
  const { board, parts, on, isGnd, isRail, role, reachOf, add, open } = c
  const name = (n: number) => board.nets[n] ?? '', volt = (n: number) => n ? c.volts.get(n)?.v : undefined
  const text = (f: Footprint) => `${f.value} ${f.props.LibRef ?? ''} ${mpnOf(f.props)}`.toUpperCase()
  const live = parts.filter(p => !p.f.dnp)
  const padOf = (p: Part, re: RegExp) => p.f.pads.find(x => isPin(x) && re.test(role(p, x)))
  const far = (p: Part, n: number) => p.nets.filter(x => x !== n)
  const resOn = (n: number) => [...new Set(on(n).filter(x => x.part.kind === 'R' && !x.part.f.dnp && x.part.nets.length === 2).map(x => x.part))]
  const seedText = (f: Footprint) => findSeed(f.value, f.props.LibRef ?? '', mpnOf(f.props))
  const refsAt = (n: number) => new Set(on(n).filter(x => !x.part.f.dnp).map(x => x.part))

  // ---------- Ladestrom ----------
  for (const p of live) {
    const ch = CHARGER.find(x => x.re.test(text(p.f))); if (!ch) continue
    const pad = padOf(p, ch.pin), what = 'Ladestrom'
    if (!pad) { open.push({ what, why: 'Anschluss für den Ladewiderstand nicht erkennbar (Pinnamen fehlen)', ref: p.f.ref }); continue }
    const rs = resOn(pad.net).filter(r => far(r, pad.net).some(isGnd))
    if (!rs.length) { if (!pad.net || refsAt(pad.net).size < 2) add('warn', 'charge-current', `${p.f.ref}: kein Ladewiderstand`, `Am Anschluss ${role(p, pad)} (Pin ${pad.num}) hängt nichts. Ohne Widerstand nach Masse lädt der Baustein nicht.`, ch.src, [p.f.ref], pad.at); else open.push({ what, why: 'Widerstand am Einstell-Anschluss führt nicht direkt nach Masse', ref: p.f.ref }); continue }
    if (rs.some(r => !r.ohm)) { open.push({ what, why: 'Wert des Ladewiderstands nicht lesbar', ref: rs.find(r => !r.ohm)!.f.ref }); continue }
    const r = 1 / rs.reduce((s, x) => s + 1 / x.ohm!, 0), i = ch.k / r, refs = [...rs.map(x => x.f.ref), p.f.ref], who = rs.map(x => x.f.ref).join(' ∥ ')
    const bat = padOf(p, /^V?BAT$/), mah = bat?.net ? on(bat.net).map(x => +(/(\d{2,5})\s*mAh/i.exec(`${x.part.f.value} ${x.part.f.props.Description ?? ''}`)?.[1] ?? 0)).find(x => x > 0) : undefined
    if (i > ch.max * 1.1) add('error', 'charge-current', `${who}: Ladestrom ${de(i * 1000, 0)} mA eingestellt, ${p.f.ref} kann ${de(ch.max * 1000, 0)} mA`, `${fmtR(r)} ergeben rechnerisch ${de(i, 2)} A. Der Baustein überhitzt oder begrenzt unkontrolliert, und der Akku wird womöglich zu schnell geladen. ${ch.low ? `${ch.low} ` : ''}Für ${de(ch.max * 1000, 0)} mA sind ${fmtR(ch.ohm?.[0] ?? ch.k / ch.max)} nötig.`, ch.src, refs, rs[0].f.at)
    else if (ch.ohm && r > ch.ohm[1] * 1.02) add('warn', 'charge-current', `${who}: ${fmtR(r)} für den Ladestrom an ${p.f.ref}, erlaubt sind höchstens ${fmtR(ch.ohm[1])}`, `Rechnerisch wären das ${de(i * 1000, 0)} mA. Mit so wenig Strom arbeitet der Baustein außerhalb seines Bereichs; Abschaltung am Ladeende und Zeitgrenze stimmen nicht mehr.`, ch.src, refs, rs[0].f.at)
    else if (mah && i * 1000 > mah) add('warn', 'charge-current', `${who}: ${de(i * 1000, 0)} mA Ladestrom für einen Akku mit ${mah} mAh`, `Das ist mehr als 1 C (Kapazität durch eine Stunde). Die meisten Lithium-Zellen erlauben 0,5 bis 1 C; maßgebend ist das Datenblatt des Akkus. Für 0,5 C: ${fmtR(ch.k / (mah / 2000))}.`, ch.src, refs, rs[0].f.at)
    else add('ok', 'charge-current', `${p.f.ref}: Ladestrom etwa ${de(i * 1000, 0)} mA (${who} = ${fmtR(r)})`, `Der Akku muss diesen Strom vertragen (üblich höchstens 0,5 bis 1 C, also mindestens ${de(i * 1000, 0)} mAh bei 1 C).`, ch.src, refs, rs[0].f.at)
  }

  // ---------- offener Freigabe-Eingang ----------
  for (const p of live) {
    const en = padOf(p, /^(EN|ENABLE|ON\/OFF|CE)$/); if (!en || en.net && refsAt(en.net).size > 1 || regulatorNets(board, p.f, isGnd)?.inp === undefined) continue
    const k = EN_OPEN.find(([re]) => re.test(text(p.f)))
    if (!k) open.push({ what: 'offener Freigabe-Eingang des Reglers', why: 'nicht hinterlegt, ob der Baustein ihn selbst hochzieht', ref: p.f.ref })
    else if (k[1] !== 'an') add('warn', 'enable-open', `${p.f.ref} (${p.f.value}): Freigabe-Eingang ist offen`, `${role(p, en)} (Pin ${en.num}) ist nirgends angeschlossen. ${k[1] === 'aus' ? 'Der Baustein zieht ihn selbst nach Masse und bleibt ausgeschaltet.' : 'Der Pegel ist nicht festgelegt, der Regler kann aus bleiben.'} EN an den Eingang legen, wenn der Regler immer laufen soll.`, k[2], [p.f.ref], en.at)
  }
  // ---------- Bootstrap-Kondensator ----------
  for (const p of live) {
    if (p.kind !== 'IC') continue
    const bst = padOf(p, /^(BOOT|BST|CBOOT|BOOTSTRAP)$/), sw = padOf(p, /^(SW|LX|PH|PHASE|VSW)\d?$/); if (!bst || !sw?.net) continue
    const nets = bst.net ? reachOf(bst.net, 100) : [], caps = [...new Set(nets.flatMap(n => on(n)).filter(x => x.part.kind === 'C').map(x => x.part))]
    const src = 'Datenblatt des Schaltreglers, Beschreibung des BOOT-/BST-Pins: Kondensator zwischen BOOT und Schaltknoten'
    // Ein Widerstand darf auf beiden Seiten des Kondensators sitzen
    const node = reachOf(sw.net, 100); if (caps.some(q => q.nets.some(n => node.includes(n)))) continue
    if (caps.length) add('error', 'boot-cap', `${caps[0].f.ref}: Bootstrap-Kondensator führt nicht an den Schaltknoten`, `Der Kondensator an ${role(p, bst)} (Pin ${bst.num}) von ${p.f.ref} liegt an ${caps[0].nets.filter(n => !nets.includes(n)).map(name).join(', ')} statt an ${name(sw.net)}. Der obere Transistor bekommt so keine Gate-Spannung, der Wandler läuft nicht.`, src, [caps[0].f.ref, p.f.ref], caps[0].f.at)
    else if (!bst.net || refsAt(bst.net).size < 2) add('warn', 'boot-cap', `${p.f.ref}: kein Bootstrap-Kondensator`, `An ${role(p, bst)} (Pin ${bst.num}) hängt nichts. Fast alle Abwärtswandler brauchen dort etwa 100 nF zum Schaltknoten ${name(sw.net)}.`, src, [p.f.ref], bst.at)
  }

  // ---------- Seriendiode ----------
  const conn = (n: number, not?: Part) => on(n).find(x => x.part !== not && x.part.kind === 'CONN' && !x.part.f.dnp)
  for (const p of live) {
    if (p.kind !== 'D' || p.nets.length !== 2 || c.isEsd(p) || /zener|BZX|BZT|MMSZ|TVS|SM[ABCF]J|P6KE/i.test(`${p.f.value} ${p.f.lib}`)) continue
    // „Pad 1 = Kathode" gilt nur bei Footprints nach KiCad-Muster
    const byNum = /(^|:)D_/.test(p.f.lib) && !p.f.pads.some(x => role(p, x)), end = (re: RegExp, num: string) => p.f.pads.find(x => x.net && isPin(x) && (re.test(role(p, x) || x.num.toUpperCase()) || byNum && x.num === num))?.net
    const k = end(/^(K|C|CATHODE|KATHODE)$/, '1'), a = end(/^(A|ANODE)$/, '2'); if (!k || !a || k === a || isGnd(k) || isGnd(a)) continue
    // Speist etwas anderes das Netz an der Anode? Nur bekannte Verbraucher und passive Teile erlaubt
    let consumer = '', feeder = false
    for (const x of on(a)) {
      if (x.part === p || x.part.f.dnp) continue
      const r = role(x.part, x.pad), q = x.part
      if (q.kind === 'C' || /^(TP|H|MP|FID)$/.test(q.f.ref.replace(/\d.*/, '').toUpperCase()) || q.kind === 'LED' || q.kind === 'R' && (q.ohm ?? 0) > 100) continue
      if ((q.kind === 'IC' || q.kind === 'other') && (/^(P?VIN|VI|IN|VCC|VDD|PVDD|AVDD)$/.test(r) || regulatorNets(board, q.f, isGnd)?.inp === a)) consumer ||= q.f.ref
      else if (q.kind === 'IC' && /^(EN|ENABLE|ON\/OFF|SHDN|PG|FB)$/.test(r)) continue
      else if (q.kind === 'D') { const kk = q.f.pads.find(y => y.net === a), rr = kk ? role(q, kk) || kk.num.toUpperCase() : ''; if (!isGnd(far(q, a)[0]) || !/^(K|C|CATHODE)$/.test(rr) && !c.isEsd(q)) feeder = true }
      else feeder = true
    }
    const src = conn(k, p); if (feeder || !consumer || !src) continue
    if (volt(k) === undefined && !isRail(k) && !/IN|RAW|DC|BAT|PWR|POWER|SUPPLY/i.test(netLeaf(name(k)))) continue
    add('error', 'series-diode', `${p.f.ref}: Seriendiode liegt verkehrt herum`, `Die Kathode zeigt zum Anschluss ${src.part.f.ref} (${name(k)}), die Anode zu ${consumer} (${name(a)}). ${name(a)} hat sonst keine Speisung: Die Diode sperrt, ${consumer} bekommt keine Spannung.`, 'Pin- bzw. Padname der Diode (K = Kathode, A = Anode); Strom fließt von A nach K', [p.f.ref, consumer], p.f.at)
  }

  // ---------- MOSFET als Schalter: Drain und Source ----------
  const driven = (n: number, self: Part) => reachOf(n, 220e3).some(m => on(m).some(x => x.part !== self && !x.part.f.dnp && (x.part.kind === 'IC' && !c.isEsd(x.part) || x.part.kind === 'Q' && !/^(B\d?|G\d?|BASE|GATE)$/.test(role(x.part, x.pad)))))
  // Anschluss, der das Netz speisen kann, auch hinter Sicherung, Ferrit oder Brücke. Eine Klemme mit einem geschalteten Ausgang ist eine Lastklemme
  const group = galvanicGroups(c.limits), behind = switchedNets(c.limits)
  const feed = (n: number) => { const g = group(n); return live.find(x => x.kind === 'CONN' && x.nets.some(m => group(m) === g) && !x.nets.some(m => behind.has(m))) }
  /** Minus eines Eingangssteckers, der selbst keine Masse führt */
  const inputMinus = (n: number) => live.some(x => x.kind === 'CONN' && x.nets.includes(n) && x.nets.some(m => isRail(m) && !isGnd(m)) && !x.nets.some(isGnd))
  /** Speist etwas dieses Netz: ein Anschluss, eine Batterie, USB oder ein Regler – nicht der Transistor selbst */
  const fed = (n: number, self: Part) => !!feed(n) || !!c.volts.get(n)?.sources.some(q => ['usb', 'batterie', 'regler', 'vorgabe'].includes(q.kind) && !q.refs?.includes(self.f.ref))
  const fets = live.filter(q => q.kind === 'Q' && isFet(c.limits, q.f)).map(q => ({ q, ...fetNets(c.limits, q.f) }))
  /** Zweiter MOSFET gegensinnig in Reihe (Rückstromsperre) oder die andere Hälfte einer Brücke */
  const paired = (p: Part, d: number, s: number) => fets.some(o => o.q !== p && (o.s === s && o.d !== d || o.d === d && o.s !== s || o.d === s || o.s === d))
  /** Regler für eine ideale Diode oder den Verpolschutz: Dort gehört die Source des N-Kanals an den Eingang */
  const ideal = (g: number, self: Part) => reachOf(g, 1e4).some(m => on(m).some(x => x.part !== self && x.part.kind === 'IC' && (/LM747\d\d|LTC43\d\d|LM505\d|LM5069|MAX1661\d|TPS24\d\d|IDEAL/i.test(x.part.f.value) || x.part.f.pads.some(q => /^(ANODE|CATHODE)$/.test(role(x.part, q))))))
  for (const p of live) {
    if (p.kind !== 'Q' || !isFet(c.limits, p.f) || p.nets.length !== 3) continue
    const { g, d, s } = fetNets(c.limits, p.f), ch = fetChannel(c.limits, p.f); if (!g || !d || !s || !ch) continue
    const src = `${PINS}; die Body-Diode leitet beim P-Kanal-MOSFET von Drain nach Source, beim N-Kanal von Source nach Drain`
    const pulls = resOn(g).filter(r => (r.ohm ?? 0) >= 1000)
    if (ch === 'P' && !isGnd(d) && !isGnd(s) && driven(g, p) && pulls.some(r => far(r, g).includes(d)) && !pulls.some(r => far(r, g).includes(s)))
      add('warn', 'fet-direction', `${p.f.ref} (${p.f.value}): Drain und Source vermutlich vertauscht`, `Der Widerstand ${pulls.find(r => far(r, g).includes(d))!.f.ref} zieht das Gate nach ${name(d)}, dort liegt aber der Drain; die Source hängt an ${name(s)}. Bei einem P-Kanal-Schalter gehört die Source an die Plusseite, zu der auch der Gate-Widerstand führt. So leitet die Body-Diode dauernd, die Last lässt sich nicht abschalten.`, src, [p.f.ref], p.f.at)
    // Verpolschutz: Gate fest an Masse, Eingang gehört an den Drain
    else if (ch === 'P' && !isGnd(d) && !isGnd(s) && !driven(g, p) && (isGnd(g) || resOn(g).some(r => far(r, g).some(isGnd))) && ![g, ...resOn(g).flatMap(r => far(r, g))].some(n => n !== s && n !== d && isRail(n)) && feed(s) && !feed(d))
      add('warn', 'fet-direction', `${p.f.ref} (${p.f.value}): Verpolschutz liegt verkehrt herum`, `Die Source hängt am Anschluss ${feed(s)!.f.ref} (${name(s)}), der Drain an der Schaltung (${name(d)}). Der Schutz wirkt nur umgekehrt: Eingang an Drain, Schaltung an Source. So leitet bei verpolter Spannung die Body-Diode.`, src, [p.f.ref], p.f.at)
    // Ohne erkennbaren Treiber: Nur ein Verpolschutz in der Masseleitung liegt so, sein Gate hängt über einen Widerstand an Plus
    else if (ch === 'N' && isGnd(d) && !isGnd(s) && !((volt(s) ?? 1) < 0) && (driven(g, p) || !reachOf(g, 1.1e6).some(n => isRail(n) && !isGnd(n)) && (resOn(g).some(r => far(r, g).some(isGnd)) || !inputMinus(s))))
      add('warn', 'fet-direction', `${p.f.ref} (${p.f.value}): Drain liegt an Masse`, `Bei einem N-Kanal-Schalter nach Masse gehört die Source an ${name(d)} und der Drain an die Last (${name(s)}). So leitet die Body-Diode dauernd, die Last lässt sich nicht abschalten.`, src, [p.f.ref], p.f.at)
    // Schalter in der Plusleitung ohne die Hinweise oben: Die Seite mit Speisung steht fest, die andere speist nichts
    else if (!isGnd(d) && !isGnd(s) && driven(g, p)) {
      const from = ch === 'P' ? d : s, to = ch === 'P' ? s : d; if (!fed(from, p) || fed(to, p) || paired(p, d, s) || ideal(g, p)) continue
      // P-Kanal mit Gate-Widerstand zur Source: Verpolschutz, der sich abschalten lässt. Als alleiniger Schalter wirkt er nicht, das ist aber oft gewollt
      if (ch === 'P' && pulls.some(r => far(r, g).includes(s))) continue
      add('warn', 'fet-direction', `${p.f.ref} (${p.f.value}): Schalter in der Versorgung liegt verkehrt herum`, `${name(from)} speist, ${name(to)} ist die Last. Der ${ch}-Kanal-MOSFET liegt mit ${ch === 'P' ? 'dem Drain' : 'der Source'} an der Quelle: So leitet die Body-Diode immer von ${name(from)} nach ${name(to)}, abschalten lässt sich die Last nicht. ${ch === 'P' ? 'Source an die Quelle, Drain an die Last.' : 'Drain an die Quelle, Source an die Last.'} Soll er Rückstrom sperren, gehört ein zweiter MOSFET gegensinnig in Reihe.`, src, [p.f.ref], p.f.at)
    }
  }

  // ---------- LED am Ausgang eines Bausteins oder Transistors ----------
  const sink = (n: number) => on(n).find(x => x.part.kind === 'Q' && !x.part.f.dnp && x.part.nets.some(isGnd) && !/^(B\d?|G\d?|BASE|GATE)$/.test(role(x.part, x.pad)) && role(x.part, x.pad))
  /** Transistor an Plus, der eine Last nach Masse speist */
  const srcQ = (n: number) => on(n).find(x => x.part.kind === 'Q' && !x.part.f.dnp && !x.part.nets.some(isGnd) && x.part.nets.some(m => m !== n && (volt(m) ?? 0) > 0) && !/^(B\d?|G\d?|BASE|GATE)$/.test(role(x.part, x.pad)) && role(x.part, x.pad))
  const gpio = (n: number) => on(n).find(x => x.part.kind === 'IC' && !x.part.f.dnp && c.isPort(x.part))
  /** Statusausgang eines Laders, Reglers oder Wächters: offen, solange nichts zu melden ist, sonst nach Masse geschaltet */
  const STATUS = /^N?(CHG|CHRG|CHARGE|STDBY|DONE|STAT\d?|PG|PGOOD|POWERGOOD|FAULT|FLT|ALERT|INT|IRQ|LBO|ACOK)$/
  const status = (n: number) => on(n).find(x => x.part.kind === 'IC' && !x.part.f.dnp && STATUS.test(role(x.part, x.pad).toUpperCase().replace(/~\{|\}|[#/\s_]/g, '')))
  const railMin = (p: Part) => { const inner = coreNets(board, p.f), l = p.nets.filter(n => !inner.has(n)).map(volt).filter((v): v is number => v !== undefined && v > 1.5); return l.length ? Math.min(...l) : undefined }
  for (const p of live) {
    if (p.kind !== 'LED' || p.nets.length !== 2) continue
    const src = 'Abschätzung I = (U − Uf) / R mit Uf ≈ 2,0 V (rot, gelb, grün klassisch) bzw. 3,0 V (blau, weiß, reingrün); genauen Uf und Höchststrom aus dem LED-Datenblatt nehmen'
    const uf = /blau|blue|wei[sß]|white|uv|pink|rgb/i.test(`${p.f.value} ${p.f.lib}`) ? 3 : 2
    // jede Seite: das Netz selbst oder das hinter einem Widerstand
    const side = (n: number) => isGnd(n) || isRail(n) ? [{ n, r: undefined as Part | undefined, ohm: 0 }] : [{ n, r: undefined as Part | undefined, ohm: 0 }, ...resOn(n).filter(r => r.ohm !== undefined).map(r => ({ n: far(r, n)[0], r, ohm: r.ohm! }))]
    const pairs = side(p.nets[0]).flatMap(a => side(p.nets[1]).map(b => [a, b])), seen = new Set<string>()
    for (const [a, b] of pairs) {
      const ohm = a.ohm + b.ohm, fix = [a, b].map(x => isGnd(x.n) ? 0 : volt(x.n))
      // beide Enden an festen Spannungen, dazwischen nur eine 0-Ω-Brücke (ganz ohne Widerstand: review.ts)
      if (ohm <= 1 && (a.r || b.r) && fix[0] !== undefined && fix[1] !== undefined && Math.abs(fix[0] - fix[1]) > uf && !seen.has('')) { seen.add(''); add('error', 'led-resistor', `${p.f.ref}: LED ohne Vorwiderstand zwischen ${name(a.n)} und ${name(b.n)}`, `Dazwischen liegt nur ${[a.r, b.r].filter(Boolean).map(r => `${r!.f.ref} (${fmtR(r!.ohm ?? 0)})`).join(', ')}. Den Strom begrenzt nichts, die LED brennt durch.`, src, [p.f.ref], p.f.at); continue }
      const drv = [a, b].map((x, k) => fix[k] !== undefined ? undefined : fix[1 - k] === 0 ? srcQ(x.n) ?? gpio(x.n) : sink(x.n) ?? gpio(x.n) ?? status(x.n)), i = drv.findIndex(Boolean), o = i < 0 ? undefined : [a, b][1 - i]
      if (ohm <= 1 && i < 0 && fix.some(v => v !== undefined)) { const u = [a, b].filter((_, k) => fix[k] === undefined).flatMap(x => on(x.n)).find(x => x.part.kind === 'IC' && !x.part.f.dnp); if (u && !seen.has('?')) { seen.add('?'); open.push({ what: 'LED ohne Vorwiderstand', why: `ob ${u.part.f.ref} den Strom selbst begrenzt, ist nicht bekannt`, ref: p.f.ref }) } }
      if (i < 0 || !o || drv[1 - i]) continue
      const d = drv[i]!, low = d.part.kind === 'Q', u = isGnd(o.n) ? low ? Math.max(0, ...d.part.nets.map(m => volt(m) ?? 0)) || undefined : railMin(d.part) : volt(o.n); if (u === undefined || seen.has(d.part.f.ref)) continue
      if (ohm <= 1) { seen.add(d.part.f.ref); add('warn', 'led-resistor', `${p.f.ref}: LED ohne Vorwiderstand an ${d.part.f.ref}`, `Zwischen ${name([a, b][i].n)} und ${name(o.n)} liegt ${a.r || b.r ? `nur ${[a.r, b.r].filter(Boolean).map(r => `${r!.f.ref} (${fmtR(r!.ohm ?? 0)})`).join(', ')}` : 'kein Widerstand'}. Den Strom begrenzt nur der Ausgang von ${d.part.f.ref}; er kann LED und Ausgang überlasten. Üblich sind 330 Ω bis 1 kΩ.`, src, [p.f.ref, d.part.f.ref], p.f.at); continue }
      const ma = (u - uf) / ohm * 1000
      if (ma > 25) { seen.add(d.part.f.ref); add('warn', 'led-resistor', `${p.f.ref}: etwa ${de(ma, 0)} mA über ${[a.r, b.r].filter(Boolean).map(r => r!.f.ref).join(' + ')} (${fmtR(ohm)})`, `An ${de(u)} V, geschaltet von ${d.part.f.ref}, fließen rund ${de(ma, 0)} mA. Übliche Anzeige-LEDs vertragen 20 mA; bei Leistungs-LEDs mit dem Datenblatt vergleichen.`, src, [p.f.ref, ...[a.r, b.r].filter(Boolean).map(r => r!.f.ref)], p.f.at) }
    }
  }

  // ---------- Basiswiderstand ----------
  for (const p of live) {
    if (p.kind !== 'Q' || p.nets.length !== 3 || isFet(c.limits, p.f) || PREBIAS.test(text(p.f))) continue
    const bPad = padOf(p, /^(B|BASE)$/), e = padOf(p, /^(E|EMITTER)$/)?.net, pol = seedText(p.f)?.polarity ?? (/PNP/i.test(text(p.f)) ? 'PNP' : /NPN/i.test(text(p.f)) ? 'NPN' : undefined)
    if (!bPad?.net || !e || !pol) { if (!p.f.pads.some(x => role(p, x))) open.push({ what: 'Ansteuerung des Transistors', why: 'Pinnamen fehlen und die Belegung ist nicht hinterlegt', ref: p.f.ref }); continue }
    const b = bPad.net, ve = volt(e); if (pol === 'NPN' ? !isGnd(e) : !(ve! > 0)) continue
    const drive = (n: number): { v: number; who: string } | undefined => { const q = gpio(n); if (q) { const v = pol === 'NPN' ? railMin(q.part) : ve; return v === undefined ? undefined : { v, who: q.part.f.ref } } const v = volt(n); return pol === 'NPN' && v !== undefined && v > 1 ? { v, who: name(n) } : pol === 'PNP' && isGnd(n) ? { v: ve!, who: name(n) } : undefined }
    const direct = gpio(b) ? drive(b) : undefined, src = 'Basisstrom I = (U − 0,7 V) / R; ein Controller-Ausgang liefert je nach Typ 10 bis 40 mA (Datenblatt, „Absolute Maximum Ratings")'
    if (direct) { add('warn', 'base-resistor', `${p.f.ref}: Basis ohne Widerstand an ${direct.who}`, `Die Basis hängt direkt am Ausgang. Die Basis-Emitter-Strecke hält ihn auf 0,7 V fest, der Strom ist nur durch den Ausgang begrenzt. Üblich sind 1 bis 10 kΩ.`, src, [p.f.ref, direct.who], p.f.at); continue }
    for (const r of resOn(b)) { const m = far(r, b)[0]; if (m === e || !r.ohm && r.ohm !== 0) continue; const d = drive(m); if (!d) continue
      const ma = (d.v - 0.7) / Math.max(r.ohm, 0.1) * 1000; if (ma > 25) add('warn', 'base-resistor', `${r.f.ref}: Basiswiderstand ${fmtR(r.ohm)} an ${p.f.ref} zu klein`, `Von ${d.who} (${de(d.v)} V) fließen rechnerisch ${de(ma, 0)} mA in die Basis. Das überlastet den Ausgang${ma > 200 ? ' und den Transistor' : ''}. Üblich sind 470 Ω bis 10 kΩ.`, src, [r.f.ref, p.f.ref], r.f.at) }
  }

  // ---------- gekreuzte Busleitungen ----------
  const plain = (r: string) => !/^(P[A-K]\d|GPIO|IO\d|GP\d|D\d|A\d)/.test(r)
  for (const p of live) {
    if (p.kind !== 'IC' || c.isEsd(p)) continue
    const host = isMcuName(p.f) || !!mcuSpec(p.f) || !!espChip(p.f), bad: { pad: Pad; r: string }[] = []
    for (const x of p.f.pads) {
      const r = role(p, x); if (!x.net || !r || !plain(r)) continue
      const a = [...sigsOf(netLeaf(name(x.net))).filter(k => k !== 'in' && k !== 'out'), ...quad(netLeaf(name(x.net)))], b = sigsOf(r).filter(k => !(host && (k === 'in' || k === 'out')))
      // Namen wie „SDA_MOSI" oder „SDI/SDA" passen, sobald eine Lesart passt
      if (a.length && b.length && a.every(k => b.every(q => CLASH[k]?.includes(q)))) bad.push({ pad: x, r })
    }
    if (bad.length) add(bad.length > 1 ? 'error' : 'warn', 'bus-crossed', `${p.f.ref}: ${bad.map(x => x.r).join(' und ')} ${bad.length > 1 ? 'liegen' : 'liegt'} an der falschen Leitung`, `${bad.slice(0, 4).map(x => `${x.r} (Pin ${x.pad.num}) an ${name(x.pad.net)}`).join(', ')}. Pinname und Netzname widersprechen sich${bad.length > 1 ? ', die Leitungen sind vertauscht' : ''}. Der Baustein antwortet so nicht.`, `${PINS}, verglichen mit dem Netznamen; SDI/DI ist der Eingang, SDO/DO der Ausgang des Bausteins`, [p.f.ref], bad[0].pad.at)
  }
  // gleiche Prüfung ohne Netznamen: SDA des einen am SCL des anderen
  {
    const done = new Set<number>()
    for (const p of live) for (const x of p.f.pads) {
      if (p.kind !== 'IC' || !x.net || done.has(x.net) || sigsOf(role(p, x))[0] !== 'sda' || sigsOf(netLeaf(name(x.net))).length) continue
      done.add(x.net)
      const y = on(x.net).find(q => q.part !== p && q.part.kind === 'IC' && !q.part.f.dnp && plain(role(q.part, q.pad)) && (l => l.length === 1 && l[0] === 'scl')(sigsOf(role(q.part, q.pad))))
      if (y && plain(role(p, x))) add('error', 'bus-crossed', `${p.f.ref} und ${y.part.f.ref}: SDA und SCL vertauscht`, `Am Netz ${name(x.net)} hängen ${p.f.ref}.${role(p, x)} und ${y.part.f.ref}.${role(y.part, y.pad)}.`, PINS, [p.f.ref, y.part.f.ref], x.at)
    }
  }
  // CAN: H und L; USB-Seriell-Wandler: Ausgang an Ausgang
  for (const p of live) {
    const h = padOf(p, /^CAN_?H$/), l = padOf(p, /^CAN_?L$/), leaf = (x?: Pad) => x?.net ? netLeaf(name(x.net)).replace(/[^A-Z]/g, '') : ''
    if (h && l && /CANL/.test(leaf(h)) && /CANH/.test(leaf(l))) add('error', 'bus-crossed', `${p.f.ref}: CAN-H und CAN-L vertauscht`, `CANH (Pin ${h.num}) liegt an ${name(h.net)}, CANL (Pin ${l.num}) an ${name(l.net)}. Der Bus funktioniert so nicht.`, PINS, [p.f.ref], h.at)
    if (!UART.test(text(p.f))) continue
    for (const [re, what] of [[/^(U\d)?TXD?\d?$/, 'Ausgang an Ausgang'], [/^(U\d)?RXD?\d?$/, 'Eingang an Eingang']] as const) {
      const x = padOf(p, re); if (!x?.net) continue
      const y = reachOf(x.net, 1000).flatMap(on).find(q => q.part !== p && !q.part.f.dnp && q.part.kind === 'IC' && (isMcuName(q.part.f) || !!espChip(q.part.f)) && re.test(role(q.part, q.pad)))
      if (y) { add('error', 'bus-crossed', `${p.f.ref} und ${y.part.f.ref}: serielle Leitungen nicht gekreuzt`, `${role(p, x)} von ${p.f.ref} hängt an ${role(y.part, y.pad)} von ${y.part.f.ref} (${what}). TXD des einen gehört an RXD des anderen.`, PINS, [p.f.ref, y.part.f.ref], x.at); break }
    }
  }

  // ---------- zwei Bausteine mit derselben I²C-Adresse ----------
  {
    const l = live.filter(p => p.kind === 'IC').map(p => ({ p, sda: padOf(p, /^SDA(\/.*)?$/)?.net ?? 0, scl: padOf(p, /^SCL(\/.*)?$/)?.net ?? 0, key: p.f.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })).filter(x => x.sda && x.scl && x.key.length >= 5 && !isMcuName(x.p.f))
    const level = (n: number) => { if (!n) return 'offen'; const v = volt(n); if (v !== undefined && !/^Teiler/.test(c.volts.get(n)!.how)) return v === 0 ? 'low' : 'high'; const r = resOn(n); return r.length === 1 && refsAt(n).size === 2 ? far(r[0], n).some(isGnd) ? 'low' : far(r[0], n).some(isRail) ? 'high' : `#${n}` : `#${n}` }
    for (let i = 0; i < l.length; i++) for (let k = i + 1; k < l.length; k++) {
      const a = l[i], b = l[k]; if (a.sda !== b.sda || a.scl !== b.scl || a.key !== b.key) continue
      const adr = (x: Part) => x.f.pads.filter(q => /^(A[0-2]|ADDR?\d?|AD[01]|SA[01]|SDO|ADR\d?|ASEL)(\/.*)?$/.test(role(x, q))).map(q => `${role(x, q)}=${level(q.net)}`), aa = adr(a.p), bb = adr(b.p)
      if (aa.join() === bb.join()) add('warn', 'i2c-address', `${a.p.f.ref} und ${b.p.f.ref}: gleiche I²C-Adresse`, `Zwei ${a.p.f.value} hängen an denselben Leitungen (${name(a.sda)}, ${name(a.scl)}), ${aa.length ? 'und ihre Adresspins sind gleich beschaltet' : 'und das Teil zeigt keinen Adresspin'}. Beide antworten gleichzeitig. In Ordnung nur bei Ausführungen mit verschiedener fester Adresse.`, 'NXP UM10204 (I²C-Bus-Spezifikation): Jede Adresse darf am Bus nur einmal vorkommen', [a.p.f.ref, b.p.f.ref], b.p.f.at)
    }
  }

  // ---------- Pull-up an einer zu hohen Spannung ----------
  for (const p of live) {
    if (p.kind !== 'IC' || !NOT5V.test(text(p.f)) || !p.f.pads.some(x => role(p, x)) && !espChip(p.f)) continue
    const bad = new Map<Part, number>()
    for (const n of p.nets) { if (isGnd(n) || volt(n) !== undefined && !/^Teiler/.test(c.volts.get(n)!.how)) continue
      const l = resOn(n); if (l.some(r => far(r, n).some(isGnd))) continue
      for (const r of l) { const v = Math.max(0, ...far(r, n).map(m => volt(m) ?? 0)); if (v > 4.3 && (r.ohm ?? 1e9) <= 100e3) bad.set(r, n) } }
    if (bad.size) { const [r, n] = [...bad][0], m = far(r, n)[0]; add('warn', 'pull-level', `${[...bad.keys()].slice(0, 4).map(x => x.f.ref).join(', ')}: Pull-up an ${de(volt(m)!)} V an einem Pin von ${p.f.ref}`, `${r.f.ref} (${fmtR(r.ohm!)}) zieht ${name(n)} nach ${name(m)}. ${p.f.value || p.f.ref} arbeitet mit höchstens 3,6 V, seine Pins sind nicht für ${de(volt(m)!)} V ausgelegt. Pull-ups an die Versorgung des Bausteins legen oder einen Pegelwandler einsetzen.`, 'Datenblatt des Bausteins, „Absolute Maximum Ratings": Eingangsspannung höchstens Versorgung + 0,3 bis 0,5 V', [...[...bad.keys()].map(x => x.f.ref), p.f.ref], r.f.at) }
  }
  // ---------- ESP32-C3 und -C6: GPIO8 ----------
  for (const p of live) {
    const chip = espChip(p.f); if (chip !== 'esp32c3' && chip !== 'esp32c6') continue
    const t = moduleTable(p.f), x = p.f.pads.find(q => /^(GPIO|IO)8$/.test(role(p, q) || t?.[+q.num - 1] || '')); if (!x || x.net && (isRail(x.net) || reachOf(x.net, 1000).some(n => resOn(n).some(r => far(r, n).some(isRail))))) continue
    add('info', 'esp32-strap', `${p.f.ref}: IO8 ohne Pull-up`, 'IO8 ist beim Einschalten hochohmig. Für den normalen Start ist der Pegel egal; zum Programmieren über die serielle Schnittstelle (IO9 auf Low) muss IO8 High sein. Üblich sind 10 kΩ nach 3,3 V.', /-MINI-1/.test(espText(p.f)) ? `Espressif ESP32-${chip === 'esp32c3' ? 'C3' : 'C6'}-MINI-1, Tab. 4-1 und 4-3 (Strapping-Pins, Boot Mode)` : ESP_RULES[chip].src, [p.f.ref], x.at)
  }
  // ---------- 1-Wire ----------
  for (const p of live) {
    if (!/DS18[BS]\d|DS2431|DS2401/.test(text(p.f))) continue
    const dq = padOf(p, /^(DQ|IO|DATA)$/); if (!dq?.net) { open.push({ what: 'Pull-up der 1-Wire-Leitung', why: 'Datenanschluss nicht erkennbar', ref: p.f.ref }); continue }
    if (!reachOf(dq.net, 330).some(n => resOn(n).some(r => far(r, n).some(isRail))) && on(dq.net).some(x => x.part.kind === 'IC' && x.part !== p)) add('warn', 'onewire-pullup', `${p.f.ref}: 1-Wire-Leitung ohne Pull-up`, `An ${name(dq.net)} fehlt der Widerstand zur Versorgung (üblich 4,7 kΩ). Die Leitung wird nur nach Masse gezogen, der eingebaute Pull-up eines Controllers ist dafür zu schwach.`, 'Analog Devices DS18B20, „Hardware Configuration": externer Pull-up etwa 5 kΩ (nicht nachgelesen)', [p.f.ref], dq.at)
  }
  // ---------- Messwiderstand am Strommesser ----------
  for (const p of live) {
    const fs = /INA219/.test(text(p.f)) ? 0.32 : /INA226/.test(text(p.f)) ? 0.08192 : undefined; if (!fs) continue
    const a = padOf(p, /^(V?IN\+|VINP)$/)?.net, b = padOf(p, /^(V?IN-|VINN)$/)?.net; if (!a || !b || a === b) continue
    const r = resOn(a).find(x => x.nets.includes(b)), ohm = r ? r.ohm : undefined; if (!r || ohm === undefined) { open.push({ what: 'Messwiderstand', why: 'kein Widerstand mit lesbarem Wert zwischen IN+ und IN−', ref: p.f.ref }); continue }
    const i = fs / Math.max(ohm, 1e-6), src = `${fs > 0.2 ? 'TI INA219 (SBOS448G): Messbereich ±320 mV' : 'TI INA226 (SBOS547C): Messbereich ±81,92 mV'}; Imax = U / R`
    add(ohm > 5 ? 'warn' : 'ok', 'shunt', `${r.f.ref}: ${fmtR(ohm)} – ${p.f.ref} misst damit bis ${i >= 1 ? `${de(i, 2)} A` : `${de(i * 1000, 1)} mA`}`, ohm > 5 ? `Der Laststrom fließt ganz durch ${r.f.ref}. ${fmtR(ohm)} sind für einen Messwiderstand ungewöhnlich viel; üblich sind 0,01 bis 0,1 Ω. Wahrscheinlich ist die Einheit verwechselt.` : 'Messbereich bei voller Skala; der erwartete Laststrom muss darunter liegen.', src, [r.f.ref, p.f.ref], r.f.at)
  }

  // ---------- Relaisspule ----------
  for (const k of relayCoils(c.limits)) {
    const f = k.f; if (k.open || !k.rated || !k.rail) { open.push({ what: 'Spannung der Relaisspule', why: k.open ?? 'nicht erkennbar', ref: f.ref }); continue }
    const u = volt(k.rail)!, un = k.rated, src = 'Relais-Datenblätter: Ansprechspannung höchstens 70 bis 80 %, Dauerspannung meist höchstens 110 bis 130 % der Spulenspannung'
    if (u < 0.75 * un) add('warn', 'relay-coil', `${f.ref}: ${un}-V-Spule an ${de(u)} V`, `${f.value} zieht an ${name(k.rail)} nicht sicher an. Ein Relais mit ${de(u, 0)}-V-Spule wählen oder die Spule an ${un} V legen.`, src, [f.ref], f.at)
    else if (u > 1.35 * un) add('error', 'relay-coil', `${f.ref}: ${un}-V-Spule an ${de(u)} V`, `Die Spule von ${f.value} bekommt an ${name(k.rail)} das ${de(u / un, 1)}-Fache ihrer Nennspannung, die Verlustleistung steigt auf das ${de((u / un) ** 2, 1)}-Fache. Sie brennt durch.`, src, [f.ref], f.at)
  }
  for (const p of live) if (/^(K|RL|RLY|REL|RELAY|RELAIS)$/.test(p.f.ref.replace(/\d.*$/, '').toUpperCase()) && isSolidState(p.f)) open.push({ what: 'Ansteuerung des Halbleiterrelais', why: 'Strom und Spannung am Eingang nicht hinterlegt', ref: p.f.ref })
  // ---------- Optokoppler ----------
  for (const p of live) {
    if (!/(PC|EL|LTV-?)817|TLP(18|28|29)\d/.test(text(p.f)) || p.nets.length > 4) continue
    const a = padOf(p, /^(A|ANODE)$/)?.net, k = padOf(p, /^(K|CATHODE|KATHODE)$/)?.net; if (!a || !k) { open.push({ what: 'Polung der Optokoppler-LED', why: 'Pinnamen fehlen', ref: p.f.ref }); continue }
    const plusK = [k, ...resOn(k).flatMap(r => far(r, k))].some(n => (volt(n) ?? 0) > 0)
    if (isGnd(a) && !isGnd(k) && plusK) add('error', 'diode-polarity', `${p.f.ref}: LED des Optokopplers ist verpolt`, `Die Anode liegt an ${name(a)}, die Kathode führt an Plus. Der Eingang schaltet so nie.`, PINS, [p.f.ref], p.f.at)
  }

  // ---------- Stecker gegen seine Beschriftung ----------
  const silk: (TextItem & { own?: Footprint })[] = [...board.texts, ...board.footprints.flatMap(f => f.texts.map(t => ({ ...t, own: f })))].filter(t => /^[+\-−–]$/.test(t.text.trim()) && /silk/i.test(t.layer))
  for (const p of live) {
    if (p.kind !== 'CONN' && !/^(BT|BAT)/i.test(p.f.ref)) continue
    const ps = p.f.pads.filter(x => isPin(x) && x.net), plus = ps.filter(x => PLUS.test(role(p, x) || x.num.toUpperCase())), minus = ps.filter(x => MINUS.test(role(p, x) || x.num.toUpperCase()))
    if (plus.length && minus.length && plus.every(x => isGnd(x.net)) && minus.every(x => !isGnd(x.net))) { add('error', 'connector-polarity', `${p.f.ref}: Plus und Minus vertauscht`, `Der Anschluss „${role(p, plus[0]) || plus[0].num}" liegt an ${name(plus[0].net)}, „${role(p, minus[0]) || minus[0].num}" an ${name(minus[0].net)}. Wer nach der Beschriftung anschließt, polt die Platine falsch.`, `${PINS}, verglichen mit den Netzen`, [p.f.ref], p.f.at); continue }
    if (ps.length !== 2 || isGnd(ps[0].net) === isGnd(ps[1].net)) continue
    const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y), pitch = dist(ps[0].at, ps[1].at); if (!(pitch > 0.5)) continue
    const votes = silk.filter(t => (!t.own || t.own === p.f) && t.layer.startsWith(p.f.side === 'bottom' ? 'B' : 'F')).map(t => { const d = ps.map(x => dist(x.at, t.at)), i = d[0] < d[1] ? 0 : 1; return { i, sign: t.text.trim() === '+' ? 1 : -1, near: d[i] < 1.5 * pitch + 2 && d[i] < 0.75 * d[1 - i] } }).filter(v => v.near)
    const g = isGnd(ps[0].net) ? 0 : 1, wrong = votes.filter(v => v.sign > 0 ? v.i === g : v.i !== g)
    if (wrong.length && wrong.length === votes.length) add('warn', 'connector-polarity', `${p.f.ref}: Aufdruck „+" bzw. „−" passt nicht zum Netz`, `Neben ${wrong[0].sign > 0 ? `dem Masseanschluss ${name(ps[g].net)} steht „+"` : `dem Plusanschluss ${name(ps[1 - g].net)} steht „−"`}. Aufdruck oder Belegung ist vertauscht.`, 'Texte im Bestückungsdruck, verglichen mit den Netzen der beiden Anschlüsse', [p.f.ref], p.f.at)
  }

  // ---------- Bausteine ohne Pinnamen und ohne hinterlegte Belegung ----------
  for (const p of live) if (p.kind === 'IC' && !c.isEsd(p) && !espChip(p.f) && !p.f.pads.some(x => role(p, x)) && p.f.pads.filter(isPin).length >= 3 && !p.f.pads.some(x => /^[A-Z]{2,}/.test(x.num)) && !regulatorNets(board, p.f, isGnd)?.inp) open.push({ what: 'Versorgungspins, Busleitungen und Polung am Baustein', why: 'Pinnamen fehlen in der Datei und die Belegung ist nicht hinterlegt', ref: p.f.ref })
}
