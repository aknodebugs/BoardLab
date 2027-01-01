// Grobe Obergrenzen für Bauteile, deren Verlustleistung sich nicht genau rechnen lässt: Statt nach jedem Pull-up, jeder Z-Diode und jedem
// Komparator zu fragen, wird aus der Schaltung bestimmt, was dort höchstens an Wärme entstehen kann. Reicht das nicht, um die Temperatur
// merklich zu ändern, entfällt die Frage (autoPower.ts, ASK_K).
//
// Verfahren:
//   Spannung   In einem Netz aus Widerständen, Dioden und Schaltern liegt die Gleichspannung eines Knotens nie außerhalb der Spannungen seiner Nachbarn.
//              Daraus folgt für jedes Netz ein Bereich, beginnend bei den bekannten Schienen; ein Baustein-Anschluss bleibt in dessen Versorgung.
//   Strom      Durch ein Bauteil fließt höchstens, was die übrigen Bauteile an seinen Netzen aufnehmen oder liefern: ein Widerstand U/R, ein Kondensator
//              oder Gate dauernd nichts, ein Signalanschluss 40 mA (Richtwert), eine Schiene beliebig viel.
//   Schalten   Umladen einer Kapazität C·U²·f, einer Gate-Ladung Qg·U·f; ohne bekannte Frequenz gilt der Bereich bis 400 kHz.
// Eine Obergrenze ist nur belegt, wenn Bauteilart, Spannungen und alle Lastwege bekannt sind. Führt ein Ausgang an eine Klemme, einen Motor oder etwas
// Unbekanntes, trägt die Schätzung den Grund dafür (open): Die Frage nach der Leistung bleibt dann stehen.
// Jeder Wert trägt „geschaetzt" oder „richtwert" und einen Bereich ab 0, nie „Datenblatt".
import { kindPrefix } from '../model'
import type { Basis, Input } from '../calc/basis'
import { isPin, type Board, type Footprint } from '../model'
import { drivesGate } from '../current/loadPath'
import { faradOf, ohmOf } from '../parts/resolve'
import { icDraw, type IcDraw } from '../parts/icDraw'
import { opModel, shuntRef, zenerModel } from '../sim/models'
import { ntcOhm, rfHenry } from './decode'
import { gateSay, type GateUse } from '../current/gateUse'
import { isSolidState } from '../review/coil'
import { contacts } from '../safety/mains'

export interface RoughCtx {
  board: Board
  vOf(n: number): number | undefined
  /** Strom des Netzes, nur wenn er eine Obergrenze ist; ein Mindestwert gehört nicht hierher */
  iOf(n: number): number | undefined
  /** Ist vom Strom dieses Netzes nur ein Mindestwert bekannt? */
  least?(n: number): boolean
  /** Schaltet der Transistor, oder regelt er? Fehlt die Angabe, gilt er als Schalter */
  gate?(f: Footprint): GateUse
  /** bestückte Bauteile am Netz */
  on(n: number): Footprint[]
  roles(f: Footprint): Map<string, string>
  cls(f: Footprint): string | undefined
  /** Gate-Ladung (nC), Flussspannung (V, höchstens), Rds(on) heiß (Ω), Dauerstrom (A): soweit bekannt */
  info(f: Footprint): { qg?: number; /** Fundstelle der Gate-Ladung, wenn sie aus dem Datenblatt kommt */ qgFrom?: string; vf?: number; rHot?: number; iMax?: number; pTyp?: number; /** eingetragene Schaltfrequenz (Hz) */ hz?: number; text: string; category?: string; lib?: string }
  /** Gleichrichtung einer Diode */
  diode(f: Footprint): { k: number; a: number }
}
export interface RoughEst { w: number; hi: number; note: string; basis: Basis; /** hi ist nicht belegt: der Grund */ open?: string; /** hi ist nur eine übliche Größe, keine Obergrenze */ usual?: true; /** beruht auf einem geschätzten Verbraucher: ansetzen, aber keine Frage damit schließen */ soft?: true; /** Es fehlt nur die Schaltfrequenz dieser Transistoren: Dort wird sie gefragt */ clockOf?: string[] }

/** Dauerstrom eines Signalanschlusses (A): übliche Grenze von Logik und Verstärkern (Richtwert) */
const PIN_A = 0.04
/** Leistung einer Relaisspule für die Platine, höchstens (W, Richtwert: Kleinrelais 0,1 bis 0,5 W) */
const COIL_W = 0.6
/** Schaltfrequenz ohne Angabe (Hz): angenommen und höchstens (Richtwerte für MOSFET-Endstufen und Wandler) */
const F_TYP = 100e3, F_MAX = 400e3
/** Gate-Ladung ohne Angabe (nC): angenommen und höchstens (Richtwerte; ein Logik-MOSFET hat 5, ein TO-247 um 200) */
const QG_TYP = 60, QG_MAX = 250
/** Doppelschichtkondensator ab dieser Kapazität (F): Er lädt minutenlang und ist so lange ein Verbraucher */
const SUPERCAP = 0.05
/** Speicherkondensator. „1F“ und „10F“ liest die Werterkennung nicht als Kapazität (F steht dort auch für andere Kürzel), am Kondensator ist es eindeutig */
export const superCap = (f: Footprint): boolean => (faradOf(f) ?? +(f.value.replace(',', '.').match(/^\s*(\d+(?:\.\d+)?)\s*F(?![A-Z0-9])/i)?.[1] ?? 0)) >= SUPERCAP
const prefix: (f: Footprint) => string = kindPrefix
const de = (v: number, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const mW = (w: number) => w < 1 ? `${de(w * 1000, w < 0.01 ? 1 : 0)} mW` : `${de(w)} W`
const mA = (a: number) => a < 1 ? `${de(a * 1000, 1)} mA` : `${de(a)} A`

/** Offener Kollektor oder Drain: zieht nur nach unten, liefert keinen Strom in die Leitung */
const OPEN_C = /LM[123]?[23]?(39|93|11)(?!\d)|LM290[13]|LMV7235|TLV803|TPS3839|PC8\d7|EL8\d7|LTV-?8\d7|TLP\d{3}/
/** Eingänge nehmen dauernd keinen nennenswerten Strom auf */
const INPUT = /^([HL]?IN[A-D]?[+-]?\d?|[+-]IN[A-D]?\d?|IN[1-4][+-]|INPUT[A-D]?|EN[A-D]?\d?|SHDN|SD|N?RE?SE?T|FB|VFB|COMP|CLK|SCK|SDI|MOSI|CS|NCS|[SR]XD?|IN\/[A-D]|[+-]\/[A-D]?)[#BN]?$/
/** Einfacher Optokoppler der Reihe 817 mit vier Anschlüssen: bei allen Herstellern gleich belegt (LTV-817S: Lite-On DS70-2012-0050) */
const SIG817: Record<string, string> = { 1: 'A', 2: 'K', 3: 'E', 4: 'C' }
const OPTO = /PC8\d7|EL8\d7|LTV-?8\d7|TLP\d{3}|4N[23]\d|CNY17|MOC30|6N13\d|OPTOISOLATOR|OPTOCOUPLER/
/** Signalanschlüsse nach Namen: Sie führen höchstens PIN_A, auch wenn der Baustein unbekannt ist */
const SIGNAL = /^(SDA|SCL|SDO|MISO|INT|ALERT|IRQ|DRDY|DOUT|DIN|DQ|IO\d*|GPIO\d*|P[A-K]\d+|GP\d+|A\d|D\d+|TX|RX|TXD|RXD|PG|PGOOD|N?FAULT|FLT|STAT|READY|BUSY|VREF|REF|ADJ|ADDR\d?|RTS|CTS|DTR|DSR|DCD|RI|TS|NTC|THERM|TEMP|RF\w*|ANT\w*|LNA\w*|XTAL\d?|OSC\d?|X[IO12]|BOOT0?|SWDIO|SWCLK|USB_?D[PM+-]|D[+-])[#BN]?$/
/** Ausgänge eines Verstärkers, Komparators oder Reglerbausteins nach Namen */
const OUTPUT = /OUT|^V?O[A-D1-4]?$|^VREF|^REF|^DRV|^[CE][12]$|^CAN|^[ABYZ]$|^BUS/
/** Gehäuse für Leistung: Ein Verstärker darin kann Ampere liefern */
const POWER_PKG = /TO-?\d|D2?-?PAK|DDPAK|HSOP|HTSSOP|HVSSOP|POWER-?PAD|MULTIWATT|PENTAWATT|HEPTAWATT|(?<![A-Z])SIP|POWERSO|(?<![A-Z])EP\b/i
const GATE = /^(G|GATE)\d?$/, BASE = /^(B|BASE)\d?$/
/** Anschlüsse, die Leistung liefern können: Regler- und Brückenausgänge, Gate-Treiber */
const STRONG = /^(SW|LX|PH|PHASE|VOUT|OUT|OUTPUT|VO|HO|LO|HOUT|LOUT|OUT[AB12]?|OUTPUT[AB]|G[HL][A-C]?|VCP|BAT|SYS)$/

export function roughModel(c: RoughCtx) {
  const { board, vOf, iOf } = c, netsAt = new Map<Footprint, number[]>(), nets = (f: Footprint): number[] => { let l = netsAt.get(f); if (!l) netsAt.set(f, l = [...new Set(f.pads.filter(p => p.net && isPin(p)).map(p => p.net))]); return l }
  const known = board.nets.map((_, n) => n ? vOf(n) : undefined), nums = known.filter((v): v is number => v !== undefined)
  /** ganze Platine: kleinste und größte bekannte Spannung */
  const all: [number, number] = [Math.min(0, ...nums), Math.max(0, ...nums)], sure = all[1] - all[0] > 0
  /** Transistor in SOT-223 oder SOT-89 ohne Pinnamen: 1 Basis, 2 und Fahne Kollektor, 3 Emitter (übliche Belegung der Reihen BCP, BCX, FZT, PZT) */
  const TAB: Record<string, string> = { 1: 'B', 2: 'C', 3: 'E', 4: 'C' }, tabbed = (f: Footprint) => c.cls(f) === 'bjt' && /SOT-?(223|89)/i.test(f.lib) && !f.pads.some(p => /^[BCE]/.test(c.roles(f).get(p.num) ?? ''))
  const roleOf = (f: Footprint, num: string) => { const r = c.roles(f).get(num) ?? ''; return TAB[num] && tabbed(f) ? TAB[num] : r }
  const rolesAt = new Map<Footprint, Map<number, string[]>>()
  const role = (f: Footprint, n: number): string[] => { let m = rolesAt.get(f); if (!m) { rolesAt.set(f, m = new Map()); for (const p of f.pads) m.set(p.net, [...(m.get(p.net) ?? []), roleOf(f, p.num)]) } return m.get(n) ?? [] }
  const isQ = (f: Footprint) => ['mosfet', 'bjt'].includes(c.cls(f) ?? ''), isIC = (f: Footprint) => ['ic', 'mcu', 'module', 'ldo', 'switcher', 'psu'].includes(c.cls(f) ?? '') || /^(U|IC)$/.test(prefix(f))
  const rails = (f: Footprint): [number, number] | undefined => { const l = nets(f).map(n => known[n]).filter((v): v is number => v !== undefined); return l.length > 1 && Math.max(...l) > Math.min(...l) ? [Math.min(0, ...l), Math.max(...l)] : undefined }
  /** Hauptstrecke eines Transistors: ohne Gate und Basis; ohne Pinnamen alle Netze */
  const channel = (f: Footprint) => { const r = nets(f).filter(n => !role(f, n).some(x => GATE.test(x) || BASE.test(x))); return r.length > 1 ? r : nets(f) }

  const kindText = (f: Footprint) => { const i = c.info(f); return `${i.text} ${i.category ?? ''}`.toUpperCase() }

  // ---------------------------------------------------------------- Spannungsbereich je Netz
  const range: ([number, number] | undefined)[] = known.map(v => v === undefined ? undefined : [v, v])
  const SUPPLY = /^(\+?V(CC|DD|IN|S|M|I|BAT|BUS)?[A-Z0-9+]{0,3}|V\+|\+V.*|AVDD|DVDD|VIN\d?)$/
  /** Versorgung eines Bausteins: bekannte Schienen, sonst der bisher gefundene Bereich seiner Versorgungsanschlüsse; undefined = noch nichts bekannt */
  const fed = (f: Footprint): [number, number] | undefined => {
    const r = rails(f); if (r) return r
    const s = nets(f).filter(n => role(f, n).some(x => SUPPLY.test(x) && !/^V(SS|EE|REF|OUT|O|B|S)$/.test(x))); if (!s.length) return all
    const l = s.map(n => range[n]).filter((x): x is [number, number] => !!x); return l.length ? [Math.min(0, ...l.map(x => x[0])), Math.max(...l.map(x => x[1]))] : undefined
  }
  /** Netz führt nach außen (Stecker, Lötfahne, Übertrager): Was dort anliegt, weiß die Platine nicht. Treibt die Schaltung es selbst
   *  (Bausteinpin, Schalter von einer Schiene), gilt deren Bereich, sonst der ganzen Platine; eine unbekannte Einspeisung hat keine Grenze */
  const BLANK = /^(TP|H|MH|FID|MP|C|JP)$/
  const outside = (n: number): [number, number] | undefined => {
    const l = c.on(n), ext = l.filter(f => !isQ(f) && !isIC(f) && !BLANK.test(prefix(f)) && !coilOf(f)?.includes(n) && !/^(R|L|D|F|FB|FU|LED|TH|RT|RV|NTC|ZD|Q|T)$/.test(prefix(f))); if (!ext.length) return undefined
    if (l.some(f => isIC(f) && role(f, n).some(x => SUPPLY.test(x)) && !channelFrom(n))) return [-Infinity, Infinity]
    if (channelFrom(n) || l.some(f => isIC(f) && !role(f, n).some(x => SUPPLY.test(x)))) return undefined
    // Am Stecker mit eigener Versorgung (USB, Sensorleitung) liegen die Signale nicht über dieser
    const r = ext.map(f => /^(J|CN|P|X|USB|CON)$/.test(prefix(f)) ? rails(f) : undefined); return r.every(Boolean) ? [Math.min(...r.map(x => x![0])), Math.max(...r.map(x => x![1]))] : all
  }
  /** Führt der Weg nach außen und kennt niemand die Spannung dort? Dann ist der Bereich dieses Netzes nur eine Annahme */
  const assumed = (n: number) => { const r = outside(n); return !!r && (r === all || !Number.isFinite(r[1])) }
  /** Schalter oder Regler, der dieses Netz aus einer bekannten Schiene speist */
  const channelFrom = (n: number) => c.on(n).some(f => isQ(f) && nets(f).some(m => m !== n && !!known[m]) || isIC(f) && role(f, n).some(r => /^(VOUT|OUT|VO|SW|LX|PH)\d?$/.test(r)))
  /** Netz hinter Schaltern von bekannten Schienen: liegt zwischen 0 und diesen Schienen, Widerstände daran ändern das nicht */
  const driven = (n: number): [number, number] | undefined => {
    const v = c.on(n).filter(f => isQ(f) && channel(f).includes(n) && !(c.cls(f) === 'bjt' && role(f, n).some(r => /^C/.test(r)))).flatMap(f => channel(f).filter(m => m !== n && !!known[m] && !role(f, m).includes('')).map(m => known[m]!)); return v.length ? [Math.min(0, ...v), Math.max(0, ...v)] : undefined
  }
  /** Anschlüsse, die über der Versorgung des Bausteins liegen dürfen: Brücken, Bootstrap, Strommesser */
  const FREE = (f: Footprint, r: string) => /^(VB|BST|BOOT|BOOST|CB|VCP|CPH|VS|SW|LX|PH|PHASE|HO|CSH|D|DRAIN|S[HP]?[A-C]?|G[HL]?[A-C]?|SENSE[PN+-]?|VDRAIN)\d?$/.test(r) || /^(IN|IS|VIN|S|RS)[+-PN]$/.test(r) && /INA\d|MAX4080|CURRENT.SENSE/.test(kindText(f))
  /** Ein Bausteinanschluss bleibt über seine Schutzdioden in der eigenen Versorgung; ein Pull-up an einer höheren Schiene zählt mit */
  const pinned = (n: number): [number, number] | undefined => {
    const l = c.on(n).filter(f => isIC(f) && role(f, n).some(r => r && !SUPPLY.test(r) && !FREE(f, r))), r = l.map(fed).filter((x): x is [number, number] => !!x); if (!l.length || !r.length) return undefined
    // Verstellbarer Linearregler: der Anschluss ADJ folgt dem Ausgang mit 1,25 V
    const adj = l.find(f => c.cls(f) === 'ldo' && role(f, n).some(x => /^ADJ/.test(x))), o = adj?.pads.find(p => p.net && known[p.net] !== undefined && /^V?O(UT)?/.test(c.roles(adj).get(p.num) ?? ''))?.net; if (o) return [known[o]! - 1.3, known[o]! + 1.3]
    const v = c.on(n).filter(f => /^R/.test(prefix(f))).flatMap(f => nets(f).filter(m => m !== n && known[m] !== undefined).map(m => known[m]!)); return [Math.min(...v, ...r.map(x => x[0])), Math.max(...v, ...r.map(x => x[1]))]
  }
  /** Netze der Spule eines Relais: Anschlüsse A1 und A2 oder COIL. undefined = nicht erkennbar, dann begrenzt das Relais nichts */
  const coilOf = (g: Footprint): number[] | undefined => { const l = isSolidState(g) ? [] : [...new Set(g.pads.filter(p => p.net && [p.num, ...role(g, p.net)].some(x => /^(A[12]|COIL[-_ ]?[12+-]?)$/i.test(x))).map(p => p.net))]; return l.length === 2 ? l : undefined }
  const open = board.nets.flatMap((_, n) => n && known[n] === undefined && c.on(n).length ? [n] : [])
  for (let k = 0, moved = true; moved && k < 40; k++) {
    moved = false
    for (const n of open) {
      let lo = Infinity, hi = -Infinity; const add = (r?: [number, number], up = 0) => { if (r) { lo = Math.min(lo, r[0]); hi = Math.max(hi, r[1] + up) } }
      for (const f of c.on(n)) {
        const p = prefix(f), l = nets(f).filter(x => x !== n)
        if (isQ(f)) { for (const m of l) if (!role(f, m).some(r => GATE.test(r))) add(range[m]) }
        else if (isIC(f)) { const r = fed(f); if (r && !role(f, n).some(x => SUPPLY.test(x))) add(r, role(f, n).some(r => /^(VB|BST|BOOT|BOOST|CB|VCP|CPH)\d?$/.test(r)) ? 15 : 0) }
        else if (p === 'C') continue   // sperrt Gleichspannung
        else if (coilOf(f)?.includes(n)) add(range[coilOf(f)!.find(m => m !== n)!])
        else if (/^(R|L|D|F|FB|FU|JP|LED|TH|RT|RV|NTC|ZD)$/.test(p) && l.length === 1) add(range[l[0]])
      }
      add(outside(n))
      // Messwiderstand, Sicherung, Drossel an einer bekannten Schiene: dort fällt höchstens 1 V ab
      const tied = c.on(n).filter(f => /^R/.test(prefix(f)) && (ohmOf(f) ?? 9) <= 0.1 || /^(FB|FU|F)$/.test(prefix(f))).flatMap(f => nets(f).filter(x => x !== n && known[x] !== undefined))[0]
      const by = driven(n) ?? pinned(n); if (by) [lo, hi] = by
      if (tied !== undefined) { lo = known[tied]! - 1; hi = known[tied]! + 1 }
      const old = range[n]; if (lo > hi) continue
      if (!old || lo < old[0] - 1e-6 || hi > old[1] + 1e-6) { const top = Math.max(hi, old?.[1] ?? hi); range[n] = [Math.min(lo, old?.[0] ?? lo), Number.isFinite(top) ? Math.min(top, all[1] + 30) : top]; moved = true }
    }
  }
  const at = (n: number): [number, number] => range[n] ?? all
  /** Netze, deren Spannungsbereich auf einer Annahme beruht: unbekannte Einspeisung an einer Klemme, auch über Widerstände, Dioden und Spulen weiter */
  const loose = new Set<number>(open.filter(n => !range[n] || assumed(n)))
  for (let k = 0, moved = true; moved && k < 40; k++) { moved = false; for (const n of open) if (!loose.has(n) && !driven(n) && !pinned(n) && c.on(n).some(f => /^(R|L|D|F|FB|FU|JP|LED|TH|RT|RV|NTC|ZD)$/.test(prefix(f)) && nets(f).length === 2 && nets(f).some(m => m !== n && loose.has(m)))) { loose.add(n); moved = true } }
  const LOOSE = 'die Spannung an einer Klemme ist nicht bekannt', anyLoose = (l: number[]) => l.some(n => loose.has(n)) ? { open: LOOSE } : {}
  /** größte Spannung zwischen zwei Netzen, mit 5 % Reserve der Versorgung */
  const span = (a: number, b: number) => 1.05 * Math.max(0, at(a)[1] - at(b)[0], at(b)[1] - at(a)[0])

  // ---------------------------------------------------------------- Dauerstrom, den ein Netz liefert oder aufnimmt
  /** dir 'out': Strom, der das Netz verlässt; minus: Spannung, die ein Bauteil davor schon abzieht (Z-Diode) */
  const busy = new Set<number>()
  const flow = (n: number, not: Footprint, dir: 'in' | 'out', minus = 0, seen: number[] = [], /** anderes Ende des Bauteils: Was dorthin zurückführt, liegt parallel und liefert nichts */ avoid = 0, /** mehr braucht der Aufrufer nicht zu wissen */ enough = Infinity): number => {
    const own = iOf(n); if (c.on(n).length < 2) return own ?? Infinity   // noch nichts angeschlossen
    if (known[n] !== undefined && !seen.length) return own ?? Infinity
    // In eine bekannte Schiene hinein fließt, was deren Verbraucher ziehen
    if (known[n] !== undefined && dir === 'out' && own === undefined && n && known[n] !== 0 && !busy.has(n)) { busy.add(n); try { return load(n, not)?.max ?? Infinity } finally { busy.delete(n) } }
    if (known[n] !== undefined || seen.length > 4) return own ?? Infinity
    let sum = 0
    for (const g of c.on(n)) {
      if (g === not) continue
      const p = prefix(g), k = c.cls(g), other = nets(g).filter(x => x !== n && x !== avoid && !seen.includes(x)), next = (m: number, top = enough - sum) => flow(m, g, dir, 0, [...seen, n], avoid, top)
      if (sum >= enough) return Math.min(sum, own ?? Infinity)
      if (p === 'C' && superCap(g)) { sum += Infinity; continue }
      if (/^(C|TP|H|MH|FID|MP)$/.test(p)) continue
      if (k === 'resistor' || /^R/.test(p)) { const R = ohmOf(g); if (!other.length) continue; const top = R ? Math.max(0, span(n, other[0]) - minus) / R : Infinity; sum += R ? top < 1e-6 ? top : Math.min(top, next(other[0], Math.min(top, enough - sum))) : Infinity }
      else if (k === 'diode' || k === 'led' || p === 'D') {
        const d = c.diode(g), pass = dir === 'out' ? d.a === n : d.k === n, z = zenerModel(c.info(g).text); if (other.length && (pass || z)) sum += next(other[0])
      } else if (isQ(g)) {
        const r = role(g, n); if (r.some(x => GATE.test(x))) continue
        if (r.some(x => BASE.test(x))) { sum += PIN_A; continue }
        const l = channel(g).filter(x => x !== n && x !== avoid && !seen.includes(x)); sum += l.length ? Math.max(...l.map(m => next(m))) : 0
      } else if (/^(L|F|FB|JP|FU)$/.test(p)) sum += other.length ? next(other[0]) : 0
      else if (/^(SW|S|KEY|BTN)$/.test(p)) sum += Math.max(0, ...other.filter(m => !(dir === 'in' && known[m] === 0 && all[0] === 0)).map(m => next(m)))   // Ein Taster nach Masse liefert keinen Strom
      else if (p === 'K') {
        // Die Spule nimmt ihre Leistung auf, über einen Kontakt fließt, was dahinter hängt
        const l = coilOf(g), con = contacts(g).filter(q => q.includes(n)), u = l ? Math.max(...l.map(m => Math.abs(known[m] ?? 0))) || span(l[0], l[1]) / 1.05 : 0
        if (!l?.includes(n) && !con.length) { sum += Infinity; continue }
        if (l?.includes(n)) sum += u ? COIL_W / u : Infinity
        for (const q of con) sum += Math.max(0, ...q.filter(m => m !== n && m !== avoid && !seen.includes(m)).map(m => next(m)))
      }
      else if (['ldo', 'switcher'].includes(c.cls(g) ?? '') && role(g, n).some(r => SUPPLY.test(r))) sum += Infinity
      else if (isIC(g)) {
        const rs = role(g, n); if (rs.length && rs.every(r => INPUT.test(r)) || dir === 'in' && OPEN_C.test(kindText(g))) continue
        // Anschlüsse für einen Heißleiter speisen ihn mit unter 0,1 mA (BQ24074: 75 µA), angesetzt ist 1 mA. Bekannter Typ: seine Grenze. Sonst nur Signalanschlüsse nach Namen; alles andere kann jeden Strom führen
        const d = draw(g), feed = rs.some(r => SUPPLY.test(r)); sum += d?.sure ? feed ? d.max / 1000 + d.out : d.pin : !feed && rs.length && rs.every(r => SIGNAL.test(r) || INPUT.test(r)) ? rs.every(r => /^(TS|NTC|THERM|TEMP)\d?$/.test(r)) ? 0.001 : PIN_A : Infinity
      }
      else return own ?? Infinity
    }
    return Math.min(sum, own ?? Infinity)
  }
  /** größter Dauerstrom durch ein Bauteil zwischen a und b (von a nach b, both: auch zurück) */
  const through = (f: Footprint, a: number, b: number, both: boolean, minus = 0) => { const one = (x: number, y: number) => { const i = flow(x, f, 'in', minus, [], y); return Math.min(i, flow(y, f, 'out', minus, [], x, i)) }; return both ? Math.max(one(a, b), one(b, a)) : one(a, b) }

  // ---------------------------------------------------------------- Gates und Takt
  /** MOSFETs, deren Gate an diesem Netz hängt, auch über Widerstände, Dioden und Treiberstufen aus Transistoren */
  const gates = (n: number, seen = new Set<number>()): Footprint[] => {
    if (seen.has(n) || known[n] !== undefined || seen.size > 12) return []; seen.add(n)
    return [...new Set(c.on(n).flatMap(f => {
      const p = prefix(f), r = role(f, n)
      if (c.cls(f) === 'mosfet' && r.some(x => GATE.test(x))) return [f]
      if (/^R/.test(p) && (ohmOf(f) ?? 1e9) <= 470 || c.cls(f) === 'diode') return nets(f).filter(x => x !== n).flatMap(x => gates(x, seen))
      if (c.cls(f) === 'bjt' && r.some(x => BASE.test(x))) return f.pads.filter(q => /^E/.test(roleOf(f, q.num)) && q.net).flatMap(q => gates(q.net, seen))
      return []
    }))]
  }
  /** Takt eines PWM-Bausteins aus seiner Beschaltung */
  const clocks = new Map<Footprint, { hz: number; src: string }>()
  for (const f of board.footprints) {
    if (f.dnp || !isIC(f)) continue
    const t = c.info(f).text.toUpperCase(), net = (re: RegExp) => f.pads.find(p => p.net && re.test(c.roles(f).get(p.num) ?? ''))?.net, k = /[SU][GC][123]52[57]|KA3525/.test(t) ? 'sg' : /TL[45]94|KA7500/.test(t) ? 'tl' : /UC[23]84[2-5]/.test(t) ? 'uc' : undefined; if (!k) continue
    const ct = net(/^(CT|C_?T|RT\/?CT|RTCT)$/), rt = k === 'uc' ? ct : net(/^(RT|R_?T)$/); if (!ct || !rt) continue
    const R = c.on(rt).filter(g => /^R/.test(prefix(g)) && nets(g).some(n => n !== rt && known[n] !== undefined)).map(ohmOf)[0], C = c.on(ct).filter(g => prefix(g) === 'C').map(faradOf)[0], dis = net(/^DIS(CHARGE)?$/), Rd = dis ? c.on(dis).filter(g => /^R/.test(prefix(g)) && nets(g).includes(ct)).map(ohmOf)[0] ?? 0 : 0
    if (!R || !C) continue
    const osc = k === 'sg' ? 1 / (C * (0.7 * R + 3 * Rd)) : k === 'tl' ? 1.1 / (R * C) : 1.72 / (R * C), half = k === 'sg' || k === 'tl' || /84[45]/.test(t)
    if (osc > 1e3 && osc < 2e6) clocks.set(f, { hz: half ? osc / 2 : osc, src: `Takt von ${f.ref} aus RT ${de(R / 1000)} kΩ und CT ${de(C * 1e9)} nF: ${de(osc / 1000, 1)} kHz${half ? ', je Ausgang die Hälfte' : ''} (${k === 'sg' ? '1/(CT·(0,7·RT + 3·RD))' : k === 'tl' ? '1,1/(RT·CT)' : '1,72/(RT·CT)'}, Formel des Herstellers, allgemeine Kenntnis)` })
  }
  /** Transistoren, die ein Taktgeber schaltet: über Treiberbausteine, Widerstände und Treiberstufen */
  const clocked = new Map<Footprint, { hz: number; src: string; driver: Footprint; r: number }>()
  for (const [f, clk] of clocks) {
    const seen = new Set<number>(), outs = (g: Footprint, re: RegExp) => g.pads.filter(p => p.net && known[p.net] === undefined && re.test(c.roles(g).get(p.num) ?? '')).map(p => p.net), todo: [Footprint, number][] = outs(f, /^(OUT|OUTPUT|C[12]|E[12]|DRV)/).map(n => [f, n])
    for (const [g, n] of todo) {
      if (seen.has(n) || seen.size > 40) continue; seen.add(n)
      for (const q of gates(n)) if (!clocked.has(q)) { const gn = q.pads.find(p => p.net && GATE.test(c.roles(q).get(p.num) ?? ''))!.net, rs = c.on(gn).filter(x => /^R/.test(prefix(x)) && nets(x).some(m => m !== gn && known[m] === undefined)).map(ohmOf).filter((x): x is number => x !== undefined && x <= 470); clocked.set(q, { ...clk, driver: g, r: rs.length ? 1 / rs.reduce((s, x) => s + 1 / Math.max(x, 0.1), 0) : 0 }) }
      for (const d of c.on(n)) if (d !== g && d !== f && isIC(d) && role(d, n).some(r => /^(IN|INPUT|[HL]IN|IN[AB12HL]|PWM)/.test(r))) for (const m of outs(d, STRONG)) todo.push([d, m])
    }
  }
  /** Frequenz an einem Netz: bekannt über einen getakteten Transistor oder angenommen */
  const hzAt = (n: number, more: Footprint[] = []) => { const all = [...gates(n), ...c.on(n), ...more], own = all.map(f => c.info(f).hz).find(Boolean), l = all.map(f => clocked.get(f)).find(Boolean); return own ? { typ: own, max: 1.1 * own, known: true } : l ? { typ: l.hz, max: 1.2 * l.hz, known: true } : { typ: F_TYP, max: F_MAX, known: false } }
  /** Netz, dessen Spannung im Betrieb springt: Schaltstrecke, Spule oder Brückenausgang ohne großen Kondensator */
  const jumps = (n: number) => !board.nets[n] ? false : c.on(n).some(f => prefix(f) === 'L' || c.cls(f) === 'mosfet' && !role(f, n).some(r => GATE.test(r)) || isIC(f) && role(f, n).some(r => /^(SW|LX|PH|PHASE|HO|LO|VS|OUT[AB12]|OUTPUT[AB])$/.test(r))) && !c.on(n).some(f => prefix(f) === 'C' && (faradOf(f) ?? 0) >= 1e-6)
  const charge = (l: Footprint[]) => { const q = l.map(f => c.info(f).qg); return { typ: q.reduce<number>((s, x) => s + (x ?? QG_TYP), 0) * 1e-9, max: q.reduce<number>((s, x) => s + (x !== undefined ? 1.25 * x : QG_MAX), 0) * 1e-9, sure: q.every(x => x !== undefined), from: l.length && l.every(f => c.info(f).qgFrom) ? [...new Set(l.map(f => c.info(f).qgFrom!))].slice(0, 2).join('; ') : undefined } }

  // ---------------------------------------------------------------- Bauteile
  const est = (f: Footprint, hi: number, w: number, note: string, method: string, inputs: Input[] = [], limits: string[] = [], clock?: Footprint[]): RoughEst => ({
    ...(clock ? { clockOf: clock.map(g => g.ref) } : {}),
    w: Math.min(w, hi), hi, note, basis: { method, lo: 0, hi, inputs: [{ name: `Leistung ${f.ref}`, value: `höchstens ${mW(hi)}`, trust: 'geschaetzt', ref: f.ref, source: note }, ...inputs], ...(limits.length ? { limits } : {}) }
  })
  /** gleich verteilte Spannung zwischen 0 und dem Höchstwert ergibt im Mittel ein Drittel der größten Leistung */
  const THIRD = 1 / 3
  /** Versorgungsspannung eines Bausteins: bekannte Schienen, sonst der Bereich seiner Versorgungsanschlüsse */
  const supply = (f: Footprint): number | undefined => {
    const r = rails(f); if (r) return r[1] - r[0]
    const l = nets(f).filter(n => role(f, n).some(x => /^(\+?V(CC|DD|IN|S|M|I|BAT)?[A-Z0-9+]{0,3}|V\+|\+V.*|AVDD|DVDD)$/.test(x)) && range[n]).map(n => at(n)); return l.length ? Math.max(...l.map(x => x[1])) - Math.min(0, ...l.map(x => x[0])) : undefined
  }

  function resistor(f: Footprint): RoughEst | undefined {
    const R = ohmOf(f), l = nets(f); if (!R || l.length !== 2 || !sure) return undefined
    // Kein Spannungsunterschied bekannt: Das sagt nichts über den Strom
    if (!(span(l[0], l[1]) > 0)) return undefined
    const [a, b] = l, u = span(a, b), i = Math.min(u / R, through(f, a, b, true)), dc = i * i * R, out: string[] = []; let dyn = 0, dynT = 0
    for (const [x, y] of [[a, b], [b, a]]) {
      const g = R <= 470 ? gates(x) : []
      if (g.length && known[x] === undefined) { const q = charge(g), h = hzAt(x, g), v = Math.min(20, at(x)[1] - Math.min(at(x)[0], 0)); if (q.max * v * h.max > dyn) { dyn = q.max * v * h.max; dynT = q.typ * v * h.typ; out.push('Gate-Ladung') } }
      const C = c.on(x).filter(k => prefix(k) === 'C').reduce((s, k) => s + (faradOf(k) ?? 0), 0)
      if (C && jumps(y) && known[x] === undefined) { const h = hzAt(y), p = Math.min(C * u * u * h.max, u * u / R); if (p > dyn) { dyn = p; dynT = Math.min(C * u * u * h.typ, u * u / R) * THIRD; out.push('Umladen des Kondensators') } }
    }
    const hi = dc + dyn; if (!Number.isFinite(hi)) return undefined
    return { ...anyLoose(l), ...est(f, hi, dc * THIRD + dynT, `höchstens ${mW(hi)}: ${de(u, 1)} V können dort liegen, ${mA(i)} fließen${out.length ? `, dazu ${out[out.length - 1]}` : ''}`, 'Obergrenze aus dem Spannungsbereich beider Netze und dem Strom, den die Nachbarn führen können') }
  }
  /** Heißleiter: Er wird beim Erwärmen kleiner (bis etwa 1/40 bei 125 °C); begrenzt ihn ein Widerstand oder ein Messeingang, entsteht höchstens U · I / 4 */
  function thermistor(f: Footprint, r25: number): RoughEst | undefined {
    const l = nets(f); if (l.length !== 2 || !sure || !(span(l[0], l[1]) > 0)) return undefined
    const u = span(l[0], l[1]), i = through(f, l[0], l[1], true), hi = Math.min(u * u / (r25 / 40), Number.isFinite(i) ? u * i / 4 : Infinity)
    return { ...anyLoose(l), ...est(f, hi, Math.min(hi, u * u / r25 / 4), `Heißleiter ${de(r25 / 1000, 1)} kΩ, höchstens ${mW(hi)}: ${de(u, 1)} V können dort liegen${Number.isFinite(i) ? `, höchstens ${mA(i)} fließen` : ''}`, 'Obergrenze aus dem Spannungsbereich und dem Vorwiderstand oder Messeingang') }
  }
  /**
   * Spule im Hochfrequenzteil: bis 220 nH, und an beiden Seiten nur Kondensatoren, Spulen dieser Größe, Widerstände, Antennen und Funkanschlüsse. Sie führt den
   * Gleichstrom, den die Nachbarn liefern können (höchstens 2 Ω), und einen kleinen Teil der Sendeleistung (5 % von 1 W, Richtwert). An einem Schaltknoten gilt das nicht.
   */
  function coil(f: Footprint): RoughEst | undefined {
    const l = nets(f); if (l.length !== 2 || !sure || !rfHenry(f)) return undefined
    // Eine Klemme oder Stiftleiste ist kein Funkanschluss: Dort sitzt die Spule in einer Versorgung
    const radio = (g: Footprint, n: number) => /^(ANT|AE|E)$/.test(prefix(g)) || /^(J|P|X|CN|CON)$/.test(prefix(g)) && /COAX|U\.?FL|I-?PEX|MHF|MMCX|MCX|BNC|(?<![A-Z])(?:ANT(?:ENN[AE])?|RF|SMA|SMB)(?![A-Z])/i.test(`${kindText(g)} ${g.lib}`) || isIC(g) && role(g, n).length > 0 && role(g, n).every(r => /^(RF|ANT|LNA|HF|VR_?PA|PA|BALUN)/.test(r)); let hf = false
    for (const n of l) for (const g of c.on(n)) if (g !== f) { if (radio(g, n)) hf = true; else if (!(/^(C|R|TP|FID)$/.test(prefix(g)) || prefix(g) === 'L' && rfHenry(g) || /^D/.test(prefix(g)) && /ESD|TVS|USBLC/i.test(kindText(g)))) return undefined }
    // Ohne Funkanschluss in Sicht: Die nächste Spule der Kette muss dorthin führen
    if (!hf && !l.some(n => c.on(n).some(g => g !== f && /^[LC]$/.test(prefix(g)) && nets(g).some(m => m !== n && m !== l[0] && m !== l[1] && c.on(m).some(x => radio(x, m)))))) return undefined
    // Ein eingetragener Strom fließt hindurch, auch wenn beide Seiten dieselbe Spannung führen: Dann zählt I² · R, und ab 0,15 A wird nach dem Widerstand gefragt
    if (l.some(n => known[n] !== 0 && c.least?.(n))) return undefined   // Ein Mindeststrom fließt: keine Signalspule, und nach oben ist nichts belegt
    const set = Math.max(0, ...l.filter(n => known[n] !== 0).map(n => iOf(n) ?? 0)), u = span(l[0], l[1]), i = set || through(f, l[0], l[1], true); if (!Number.isFinite(i) || set > 0.15) return undefined
    const dc = set ? i * i * 2 : Math.min(i * i * 2, u > 0 ? u * i / 4 : Infinity), hi = dc + 0.05
    return est(f, hi, 0.02 + dc * THIRD, `Hochfrequenzspule: höchstens ${mA(i)} Gleichstrom, dazu ein kleiner Teil der Sendeleistung`, 'I² · 2 Ω und 5 % von 1 W Sendeleistung (Richtwerte)')
  }
  function diode(f: Footprint, vf: number): RoughEst | undefined {
    if (!sure) return undefined
    const { k, a } = c.diode(f), z = zenerModel(c.info(f).text), uz = z?.par.Vz?.typ; if (!k || !a) return undefined
    if (uz) {
      // In Flussrichtung leitet sie ab etwa 0,7 V wie jede Diode: erst danach zählt, ob sie sperrt
      const fwd = at(a)[1] - at(k)[0] > 0.4 ? through(f, a, k, false) : 0, vz = 1; if (!Number.isFinite(fwd)) return undefined
      const back = at(k)[1] - at(a)[0]; if (fwd && (back <= 0.95 * uz || fwd * vz > uz * through(f, k, a, false, uz))) return { ...anyLoose([k, a]), ...est(f, vz * fwd, vz * fwd * 0.7, `in Flussrichtung: Uf · I mit ${de(vz, 1)} V mal höchstens ${mA(fwd)} über die Bauteile davor`, 'Uf · I, Strom aus der Spannung über den Vorwiderständen') }
      if (back <= 0.95 * uz) return { ...anyLoose([k, a]), ...est(f, 0.001, 0, `sperrt: höchstens ${de(back, 1)} V, leitet erst ab ${de(uz, 1)} V`, 'Z-Diode unter ihrer Durchbruchspannung') }
      const i = through(f, k, a, false, uz); if (!Number.isFinite(i)) return undefined
      return { ...anyLoose([k, a]), ...est(f, uz * i * 1.1, uz * i * 0.7, `Uz · I: ${de(uz, 1)} V mal höchstens ${mA(i)} über die Widerstände davor`, 'Uz · I, Strom aus der Spannung über den Vorwiderständen; was die Last abnimmt, fehlt der Z-Diode') }
    }
    const i = through(f, a, k, false); if (!Number.isFinite(i)) return undefined
    return { ...anyLoose([k, a]), ...est(f, vf * i, vf * i * 0.5, `Uf · I: ${de(vf)} V mal höchstens ${mA(i)}, mehr führen die Nachbarn nicht`, 'Uf · I mit dem Strom, den die Nachbarn führen können') }
  }
  /** Hängt an diesem Netz außer f nur, was sich wie ein Widerstand verhält: Widerstand, Relaisspule, beides auch hinter einem Kontakt, sperrende Freilaufdiode */
  const ohmic = (n: number, f: Footprint, seen: number[] = []): boolean => known[n] === undefined && !seen.includes(n) && c.on(n).every(x => {
    const p = prefix(x), to = nets(x).filter(m => m !== n); if (x === f || /^(C|EC|CE|TP)$/.test(p)) return true
    if (/^R/.test(p)) return (ohmOf(x) ?? 0) >= 1 && to.length === 1
    if (/^(D|CR)$/.test(p)) return to.length === 1 && known[to[0]] !== undefined && !zenerModel(c.info(x).text) && (role(x, n).some(y => /^(K|CATHODE)$/.test(y)) ? known[to[0]]! <= 0 : role(x, n).some(y => /^(A|ANODE)$/.test(y)) && known[to[0]]! >= Math.max(0, ...channel(f).map(m => known[m] ?? 0)))
    if (isIC(x)) { const r = role(x, n); return r.length > 0 && r.every(y => INPUT.test(y)) }   // Messeingang, führt keinen Strom
    const l = coilOf(x); if (!l) return false; if (l.includes(n)) return true
    const con = contacts(x).filter(q => q.includes(n)).flat().filter(m => m !== n && m > 0); return con.length > 0 && con.every(m => c.on(m).length < 2 || ohmic(m, x, [...seen, n]))
  })
  function transistor(f: Footprint): RoughEst | undefined { const e = switching(f); return e && { ...anyLoose(channel(f)), ...e } }
  function switching(f: Footprint): RoughEst | undefined {
    const l = channel(f); if (l.length < 2 || !sure) return undefined
    // Ohne Beleg für Schaltbetrieb kann die ganze Spannung am Transistor liegen: U · I, und nur bei kleiner Leistung ist das eine Antwort
    const steer = c.gate?.(f), held = (e: RoughEst): RoughEst => e.hi <= 0.1 ? e : { ...e, open: gateSay(steer!) }, linear = steer !== undefined && steer.state !== 'schaltet'
    // Zwei Transistoren in einem Gehäuse: jedes Netz führt höchstens, was seine Nachbarn hergeben, und der größte Strom ist die Summe der übrigen
    if (l.length > 2) { const l2 = l.map(n => Math.min(flow(n, f, 'in'), flow(n, f, 'out'))).sort((x, y) => x - y), i = l2.slice(0, -1).reduce((s, x) => s + x, 0), u = Math.max(...l.flatMap(x => l.map(y => span(x, y)))); if (linear && Number.isFinite(i)) return held(est(f, u * i, u * i / 2, `höchstens ${de(u, 1)} V mal ${mA(i)}`, 'U · I, Schaltbetrieb nicht belegt')); return Number.isFinite(i) ? est(f, u * i / 4, 0.3 * i, `zusammen höchstens ${mA(i)} an allen Anschlüssen`, 'Strom aus den Nachbarn; mit einem Widerstand in Reihe entsteht am Transistor höchstens U · I / 4') : undefined }
    const [a, b] = l
    // Ohmsche Last gegen eine bekannte Spannung: Der Strom fließt nur in einer Richtung, die Freilaufdiode führt im Dauerbetrieb keinen
    const end = [[a, b], [b, a]].find(([n, m]) => known[m] !== undefined && ohmic(n, f)), [n0, m0] = end ?? [a, b], down = !!end && at(n0)[0] >= known[m0]!, up = !!end && at(n0)[1] <= known[m0]!
    const i = down ? through(f, n0, m0, false) : up ? through(f, m0, n0, false) : through(f, a, b, true), u = span(a, b), x = c.info(f)
    // Treiberstufe vor einem Gate: Sie setzt höchstens die Umladeenergie um
    const g = c.cls(f) === 'bjt' && drivesGate(board, f) ? l.flatMap(n => gates(n)) : []
    if (g.length) { const q = charge(g), h = hzAt(l[0], g), v = Math.min(20, u); return est(f, q.max * v * h.max, q.typ * v * h.typ / 2, `Umladen von ${g.map(y => y.ref).slice(0, 4).join(', ')}: Qg · U · f mit ${h.known ? '' : 'angenommenen '}${de(h.typ / 1000, 0)} kHz`, 'Qg · U · f der angesteuerten Gates', [], h.known ? [] : ['Schaltfrequenz nicht bekannt, angesetzt sind bis 400 kHz.'], h.known ? undefined : g) }
    // Längstransistor vor einer bekannten Schiene: Er führt, was deren Verbraucher ziehen
    const e = c.cls(f) === 'bjt' ? l.find(n => role(f, n).some(r => /^E/.test(r)) && known[n]) : undefined, use = e === undefined ? undefined : load(e, f)
    if (use) { const v = Math.max(...l.map(n => span(n, e!))), hi = v * Math.min(use.max, i), w = v * Math.min(use.typ, i); return { ...(use.soft ? { soft: true as const } : {}), ...est(f, hi, w, `Längstransistor: bis ${de(v, 1)} V mal ${mA(Math.min(use.typ, i))}, ${use.usual ? 'üblich bis' : 'höchstens'} ${mA(Math.min(use.max, i))} für die Verbraucher dahinter`, '(Uc − Ue) · Ie, Ie aus der üblichen Stromaufnahme aller Verbraucher') , ...(use.usual ? { usual: true as const } : {}) } }
    if (!Number.isFinite(i)) return undefined
    // Zwei gleiche Spannungen sind hier nur über den Transistor hinweg angenommen: Das sagt nichts über den Abfall an ihm
    if (linear && u < 0.1) return undefined
    // Mit einem Widerstand oder einer Relaisspule in Reihe bleiben dem Transistor in jedem Zustand höchstens U · I / 4, auch im Linearbetrieb
    if (linear && !end) return held(est(f, u * i, u * i / 2, `höchstens ${de(u, 1)} V mal ${mA(i)}`, 'U · I, Schaltbetrieb nicht belegt'))
    // Ohne Rds(on) höchstens 1 V am eingeschalteten Transistor (Richtwert für kleine MOSFETs und gesättigte Bipolartransistoren)
    const known1 = x.rHot && c.cls(f) === 'mosfet', on = known1 ? i * i * x.rHot! : 0.3 * i, top = known1 ? 1.5 * on : i
    // Schalter an einem Logikausgang: entweder ganz an oder ganz aus. Dazu 2 % von U · I für das Umschalten (Richtwert, 100 ns bei 100 kHz sind 1 %)
    const gate = f.pads.find(p => p.net && (GATE.test(c.roles(f).get(p.num) ?? '') || BASE.test(c.roles(f).get(p.num) ?? '')))?.net, logic = (n: number) => c.on(n).some(g => isIC(g) && !opModel(c.info(g).text) && c.cls(g) !== 'ldo')
    if (gate && !linear && (logic(gate) || c.on(gate).some(g => /^R/.test(prefix(g)) && nets(g).some(n => n !== gate && known[n] === undefined && logic(n))))) return est(f, top + 0.02 * u * i, on, `höchstens ${mA(i)} über die Bauteile daneben; eingeschaltet ${mW(on)}`, 'Schalter an einem Logikausgang: Durchlassverlust mit dem Strom aus den Nachbarn')
    const hi = Math.max(known1 ? on : i, u * i / 4)
    return est(f, hi, on, `höchstens ${mA(i)} über die Bauteile daneben; voll eingeschaltet ${mW(on)}, im ungünstigsten Übergang ${mW(hi)}`, 'Strom aus den Nachbarn; mit einem Widerstand in Reihe entsteht am Transistor höchstens U · I / 4')
  }
  /** Eigenverbrauch und Ausgangsströme eines Bausteins */
  function draw(f: Footprint): IcDraw | undefined { return icDraw(c.info(f).text, c.info(f).category) }
  /**
   * Strom, den die Ausgänge eines Bausteins zusammen abgeben oder aufnehmen (A), und die Wärme, die dabei in ihm entsteht (W). open: Ein Ausgang führt an
   * eine Klemme, einen Motor oder ein unbekanntes Teil, und der Typ begrenzt den Strom nicht.
   */
  function outputs(f: Footprint, d: IcDraw | undefined, u: number, skip: (n: number) => boolean = () => false): { amps: number; w: number; open?: string } {
    let amps = 0, w = 0, open: string | undefined; const pin = d?.sure ? d.pin : Infinity
    for (const n of nets(f)) {
      const r = role(f, n); if (known[n] !== undefined || skip(n) || r.length && r.every(x => INPUT.test(x) || SUPPLY.test(x)) || c.on(n).length < 2) continue
      // Beschaltung eines bekannten Bausteins (Takt, Rampe, Kompensation): einige mA; Strom liefern nur seine Ausgänge
      const i = Math.max(flow(n, f, 'out'), flow(n, f, 'in')), aux = d?.sure && !d.logic && r.length > 0 && r.every(x => x && !OUTPUT.test(x)), a = aux ? Math.min(i, 0.005) : Math.min(i, pin, r.some(x => /^V?REF/.test(x)) ? 0.05 : Infinity, d?.sure || !r.every(x => SIGNAL.test(x)) ? Infinity : PIN_A)
      if (!Number.isFinite(a)) { open ??= `was an ${board.nets[n]} hängt, ist nicht bekannt`; continue }
      // Begrenzt ein Widerstand den Strom, entsteht im Ausgang höchstens U · I / 4; begrenzt ihn nur der Baustein, die volle Spannung
      amps += a; w += d?.logic ? 0.5 * a : i <= pin ? u * a / 4 : u * a
    }
    const k = d?.sure && amps > d.out ? d.out / amps : 1; return { amps: amps * k, w: w * k, ...(open ? { open } : {}) }
  }
  function chip(f: Footprint): RoughEst | undefined {
    const x = c.info(f), t = kindText(f), l = nets(f)
    if (OPTO.test(t) && sure) {
      // LED zwischen A und K, Transistor zwischen C und E. Ein C ist nur dann die Kathode, wenn es daneben noch einen Kollektor gibt
      const pins = f.pads.filter(q => q.net), std = /(?:PC|EL|LTV-?)817/.test(t) && new Set(f.pads.filter(isPin).map(q => q.num)).size === 4 ? SIG817 : undefined, n = pins.map(q => { const r = (c.roles(f).get(q.num) ?? '').toUpperCase(); return /^\d*$/.test(r) ? std?.[q.num] ?? r : r }), one = (re: RegExp) => n.findIndex(r => re.test(r)), a = one(/^(A|AN|ANODE|\+)$/), e = one(/^(E|EM|EMITTER)$/), cs = n.flatMap((r, i) => /^(C|COL|COLLECTOR)$/.test(r) ? [i] : []).sort((x, y) => Math.abs(x - e) - Math.abs(y - e)), k = one(/^(K|CAT|CATHODE|-)$/)
      const led = [a, k >= 0 ? k : cs[1] ?? -1], out = [cs[0] ?? -1, e], amps = ([x, y]: number[]) => x < 0 || y < 0 ? undefined : through(f, pins[x].net, pins[y].net, false), i = amps(led), o = amps(out)
      if (i === undefined || o === undefined) return { ...est(f, 0.2, 0.05, 'Optokoppler: Anschlüsse von LED und Transistor nicht erkannt', 'übliche Grenze eines Optokopplers im Gehäuse mit 4 Anschlüssen (Richtwert)'), open: 'die Anschlüsse des Optokopplers sind nicht bekannt' }
      const free = [...(Number.isFinite(i) ? [] : ['vor der LED']), ...(Number.isFinite(o) ? [] : ['am Transistor'])]; if (free.length) return { ...est(f, 0.2, 0.05, 'Optokoppler: Strom nicht begrenzt', 'übliche Grenze eines Optokopplers im Gehäuse mit 4 Anschlüssen (Richtwert)'), open: `${free.join(' und ')} des Optokopplers begrenzt kein Widerstand den Strom` }
      const w = 1.4 * i + span(pins[out[0]].net, pins[out[1]].net) * o / 4
      return { ...anyLoose(l), ...est(f, w, w / 2, `LED und Transistor des Optokopplers zusammen höchstens ${mW(w)} aus den Widerständen davor`, 'Uf · I der LED und U · I / 4 am Ausgang, Ströme aus den Widerständen') }
    }
    // Einstellbare Z-Diode (TL431): Sie setzt um, was die Widerstände davor durchlassen
    if (shuntRef(x.text) && sure) {
      const pin = (re: RegExp) => f.pads.find(q => q.net && re.test(roleOf(f, q.num)))?.net, k = pin(/^(K|C|CATHODE)$/), a = pin(/^(A|ANODE)$/); if (!k || !a) return undefined
      const i = through(f, k, a, false), u = 1.05 * (at(k)[1] - at(a)[0]); if (!Number.isFinite(i) || !(u > 0)) return undefined
      return { ...anyLoose([k, a]), ...est(f, u * i, u * i / 4, `Uka · I: bis ${de(u, 1)} V mal höchstens ${mA(i)} über die Widerstände davor`, 'Uka · I mit dem Strom, den die Widerstände davor durchlassen') }
    }
    // Ohne erkennbaren Versorgungsanschluss: Bausteine mit kaum messbarem Verbrauch an der höchsten Spannung der Platine
    const u = supply(f) ?? ((draw(f)?.max ?? 9) <= 1 && sure ? all[1] : undefined); if (u === undefined || u <= 0) return undefined
    const drv = l.filter(n => role(f, n).some(r => STRONG.test(r))).flatMap(n => gates(n)), i = draw(f)
    if (drv.length) {
      const g = [...new Set(drv)], low = (e: RoughEst): RoughEst => h.known && q.sure ? { ...e, basis: { ...e.basis, lo: 0.6 * e.w } } : e, q = charge(g), h = hzAt(l.find(n => gates(n).length)!, g), base = i ?? { typ: 3, max: 10, what: 'übliche Stromaufnahme eines Gate-Treibers' }, v = Math.min(20, u)
      // Der Schaltknoten ist an einem Gate-Treiber nur der Bezug; jeder andere Leistungsausgang muss an ein Gate führen
      const half = l.some(n => role(f, n).some(r => /^(HO|HOUT|HG|GH[A-C]?|UGATE|DRVH|TG)\d?$/.test(r))), out = outputs(f, undefined, u, n => gates(n).length > 0 && Number.isFinite(flow(n, f, 'out')) || !role(f, n).some(r => STRONG.test(r)) || half && role(f, n).some(r => /^(SW|LX|PH|PHASE)$/.test(r)))
      return { ...(out.open ? { open: out.open } : {}), ...low(est(f, q.max * v * h.max + base.max / 1000 * v, q.typ * v * h.typ + base.typ / 1000 * v, `Gate-Ladung von ${g.length > 3 ? `${g.length} Transistoren` : g.map(y => y.ref).join(', ')}: Qg · U · f = ${de(q.typ * 1e9, 0)} nC · ${de(v, 1)} V · ${de(h.typ / 1000, 0)} kHz${h.known ? '' : ' (Frequenz angenommen)'}, dazu ${de(base.typ, 1)} mA Eigenstrom`,
        'Qg · U · f plus Eigenverbrauch', [{ name: `Gate-Ladung an ${f.ref}`, value: `${de(q.typ * 1e9, 0)} nC`, trust: q.from ? 'datenblatt' : q.sure ? 'richtwert' : 'geschaetzt', ref: f.ref, source: q.from ? q.from : q.sure ? 'aus dem Katalogtext der Transistoren' : 'Gate-Ladung nicht bekannt, übliche Größe angesetzt' }], [...(h.known ? [] : ['Schaltfrequenz nicht bekannt, angesetzt sind bis 400 kHz.']), 'Ein Teil davon entsteht in den Gate-Widerständen, nicht im Treiber.'], h.known ? undefined : g)) }
    }
    if (!i) return undefined
    const o = outputs(f, i, u), why = o.open ?? (i.sure || !POWER_PKG.test(f.lib) ? undefined : 'der Typ ist nicht sicher erkannt')
    // „Höchstens“ steht nur, wo ein Datenblatt dahintersteht; übliche Werte heißen auch so
    const top = /^Datenblatt/.test(i.what) ? 'höchstens' : 'üblich bis'
    return { ...(why ? { open: why } : {}), ...(i.usual ? { usual: true as const } : {}), ...(i.guess ? { soft: true as const } : {}), ...est(f, i.max / 1000 * u + o.w, i.typ / 1000 * u + o.w * THIRD, `${i.what}: ${de(i.typ, 2)} mA, ${top} ${de(i.max, 1)} mA an ${de(u, 1)} V${o.w >= 0.001 ? `, dazu höchstens ${mW(o.w)} für ${mA(o.amps)} an den Ausgängen` : ''}`, 'Versorgungsspannung mal Eigenverbrauch, dazu der Strom, den die Teile an den Ausgängen aufnehmen', [{ name: `Stromaufnahme ${f.ref}`, value: `${de(i.typ, 2)} mA, ${top} ${de(i.max, 1)} mA`, trust: /^Datenblatt/.test(i.what) ? 'datenblatt' : 'richtwert', ref: f.ref, source: i.what }]) }
  }
  /** Strom, den alle Verbraucher an einer Schiene zusammen ziehen (A); undefined, wenn einer nicht zu beziffern ist */
  function load(n: number, not: Footprint, seen: number[] = []): { typ: number; max: number; who: string[]; /** ein Verbraucher ist nur mit einer üblichen Größe angesetzt */ usual?: true; soft?: true } | undefined {
    // Höchstwerte vieler Verbraucher treten nicht zugleich auf: Die Abstände zum üblichen Wert zählen quadratisch zusammen
    let typ = 0, extra = 0; const add = (t: number, m: number) => { typ += t; extra += (m - t) ** 2 }; const who: string[] = [], v = Math.abs(vOf(n) ?? 0); let usual = false, soft = false
    for (const f of c.on(n)) {
      const p = prefix(f), k = c.cls(f); if (p === 'C' && superCap(f)) return undefined; if (f === not || /^(C|TP|H|MH|FID|MP)$/.test(p)) continue
      // Hinter Ferrit, Drossel, Sicherung oder Linearregler zählt, was dort gebraucht wird; der Regler selbst nimmt höchstens 11 mA (Richtwert)
      const out = /^(FB|F|FU|L|JP)$/.test(p) && nets(f).length === 2 ? nets(f).find(x => x !== n) : k === 'ldo' ? f.pads.find(q => q.net && q.net !== n && /^V?O(UT)?(PUT)?$/.test(c.roles(f).get(q.num) ?? ''))?.net : undefined
      if (out !== undefined && known[out] === undefined && k !== 'ldo' && !loose.has(out) || out !== undefined && known[out]) {
        if (seen.includes(out) || seen.length > 3) return undefined; const r = load(out, f, [...seen, n]); if (!r) return undefined
        add(r.typ + (k === 'ldo' ? 0.002 : 0), r.max + (k === 'ldo' ? 0.011 : 0)); who.push(...r.who); usual ||= !!r.usual; soft ||= !!r.soft; continue
      }
      if (k === 'resistor' || /^R/.test(p)) { const R = ohmOf(f), m = nets(f).find(x => x !== n); if (!R || m === undefined) return undefined; const i = Math.min(span(n, m) / R, flow(m, f, 'out')); add(i * THIRD, i); continue }
      if (k === 'diode' || p === 'D') { const d = c.diode(f); if (d.k === n) continue; const i = flow(d.k, f, 'out'); if (!Number.isFinite(i)) return undefined; add(i * THIRD, i); continue }
      if (isQ(f)) { const m = channel(f).filter(x => x !== n); if (!channel(f).includes(n)) continue; const i = Math.max(0, ...m.map(x => flow(x, f, 'out'))); if (!Number.isFinite(i)) return undefined; add(i * THIRD, i); continue }
      if (isIC(f)) { const i = draw(f); if (!i) return undefined; const o = outputs(f, i, v); if (o.open) return undefined; add(i.typ / 1000 + o.amps * THIRD, i.max / 1000 + o.amps); who.push(f.ref); usual ||= !!i.usual; soft ||= !!i.guess; continue }
      return undefined
    }
    return (v || seen.length) && typ + extra > 0 ? { typ, max: typ + Math.sqrt(extra), who, ...(usual ? { usual: true as const } : {}), ...(soft ? { soft: true as const } : {}) } : undefined
  }
  /** Führt ein Ausgang dieses Bausteins an eine Klemme oder etwas Unbekanntes, das sein Typ nicht begrenzt? */
  const openOut = (f: Footprint): string | undefined => outputs(f, draw(f), 0).open
  return { at, span, clocked, resistor, thermistor, coil, diode, transistor, chip, load, gates, openOut }
}
