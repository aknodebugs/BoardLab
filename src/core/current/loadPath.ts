// Welches Kupfer eines Netzes führt den Laststrom? Der eingetragene Strom fließt zwischen Klemme, Schalter, Spule und Messwiderstand. Messleitungen,
// Gate-Ansteuerung, Anzeigen und Stützkondensatoren hängen am selben Netz und führen fast nichts: Sie am vollen Strom zu messen, wäre falsch.
// Gerechnet wird am Kupfer: Ein Stück liegt im Laststromweg, wenn es auf einem Weg zwischen zwei verschiedenen Lastanschlüssen liegt. Im Zweifel
// gilt ein Anschluss als Last, damit nichts Echtes verschwindet.
import { kindPrefix } from '../model'
import { BoardMemo } from '../memo'
import type { Board, Footprint, Pad } from '../model'
import { isPin } from '../model'
import { analyzeCopper } from '../edit/copper'
import { padOutline, pointInPoly } from '../geom'
import { padArea } from '../export/paste'
import { classify } from '../packages'
import { faradOf, ohmOf, resistorRating } from '../parts/resolve'
import { addressable, withSheet } from '../datasheet/feed'
import { findSeed } from '../parts/db'
import { catalogLimits } from '../parts/catalog'
import { icDraw } from '../parts/icDraw'
import { zenerModel } from '../sim/models'
import { isConnector } from '../design/place'
import { mpnOf } from '../export/jlc'
import { GND_RE } from '../netNames'
import { netCurrents } from './ampacity'
import { netVoltages, padRoles, regulatorNets } from '../review/voltages'

export interface LoadPath { tracks: Set<number>; vias: Set<number>; /** Schlüssel: Teil.Pad */ pads: Set<string>
  /** Stücke außerhalb des Laststromwegs (Index in board.tracks) und was die kleinen Teile dahinter zusammen höchstens aufnehmen, A */ side: Map<number, number> }
const prefix: (f: Footprint) => string = kindPrefix
const text = (f: Footprint) => `${f.value} ${mpnOf(f.props ?? {})}`.trim()
const GATE = /^(G|GATE|B|BASE)\d?$/, DRIVES = /^(G[HL][A-C1-4]?|[HL]O[A-C1-4]?|[HL]G(ATE)?\d?|DR[HL]|TG\d?|BG\d?|[UL]GATE\d?|H?S?GATE)$/
/** Eingänge, die nur messen oder bezogen auf den Schaltknoten treiben */
const SENSES = /^(SH|SP|SN|SL|HS|VS|ISEN(SE)?|SENSE|CS|CSP|CSN|RS|IS|KELVIN|FB|EN|PG|VDRAIN|BST|BOOT|VB)[A-D0-9PN+-]*$/
/** Reihen, die es nur als Schutzdiode gibt: Sie leiten im Betrieb nicht */
const CLAMP = /\bTVS|ESD|SMAJ\d|SMBJ\d|SMCJ\d|\bSMF\d|SM8S|P6KE|P4SMA|1\.5KE|5KP|PESD|USBLC|SRV05/i

/**
 * Dauerstrom kleiner Transistoren (A), soweit der Typ bekannt ist (höchster Kollektor- oder Drainstrom der Reihe, aufgerundet); sonst unbegrenzt.
 * Nur aufgezählte Typen: „2N3055" ist kein Kleinsignaltransistor, auch wenn der Name so aussieht.
 */
const smallSwitch = (f: Footprint): number => {
  const t = text(f).toUpperCase()
  if (/\b(BC8[45]\d|BC5[45]\d|BC5[56]\d|DT[ABCD]\d|MMUN|PDT[AC]\d|BSS84|BSS138|BSN20|2N7002|2V7002)|\b([MPS]MBT|2N|CMBT|PZT)390[3-6]/.test(t)) return 0.36
  if (/\b(MMBT|PMBT|SMBT|2N|PZT|CMBT)(2222|2907|440[13]|5401|5551|5087|5088|A[0-9]\d)|\b(BC8[01]7|BC3[23]7|S8050|S8550|S9012|S9013|S9014|S9015|S9018)/.test(t)) return 0.8
  if (/\bSS8[05]50/.test(t)) return 1.5
  // Datenblattwert aus Bauteildatenbank oder Katalog; mehr als 6 A führt auch der beste Transistor im SOT-23 nicht dauernd (Richtwert)
  const s = withSheet({ ...f, props: f.props ?? {} }, findSeed(f.value, f.props?.LibRef ?? '', f.lib)), k = catalogLimits({ props: f.props ?? {} })?.part, i = s?.idMax && Math.max(s.idMax, s.idAmb ?? 0) || s?.icMax || k?.idMax || k?.icMax; if (i) return i
  return /SOT-?23(?!\d)/i.test(f.lib) ? 6 : 1e9
}

const DIODE_A = new Set([0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 16, 20, 25, 30, 40, 60, 80]), DIODE_V = new Set([20, 30, 35, 40, 45, 50, 60, 80, 90, 100, 120, 150, 200])
/**
 * Dauerstrom kleiner Dioden aus dem Namen (A); was sich nicht eindeutig lesen lässt, gilt als groß genug (1e9), damit kein Laststromweg verschwindet.
 * Signaldioden sind einzeln aufgezählt: Dieselben Reihen haben auch Gleichrichter („BAT54" 0,2 A, „BAT60A" 3 A). Reihen: S, ES, US, RS mit Buchstabe für
 * die Spannung („S10MC" = 10 A); MUR und Schottky mit Strom und Spannung in einer Zahl („SK1045" = 10 A, 45 V; „SS310" = 3 A, 100 V;
 * „MUR1560" = 15 A, 600 V). Passen mehrere Aufteilungen, gilt der größere Strom.
 */
const diodeAmps = (v: string): number => {
  if (/^(1N4148|1N4448|1N914|LL4148|LL4448|SD10[13]|BAS(16|19|20|21|28|31|32|35|40|70|85|86|116|216|316|416|516|521)(?!\d)|BAT(17|41|42|43|46|48|54|6[234]|68|74|8[1-6]|721|754|854)(?!\d)|BAV\d|BAW\d|BAL\d|RB(52[01]|7\d\d)(?!\d))/.test(v)) return 0.35
  if (/^(1N581[789]|1N400\d|SM400[1-7]|B5819|M[1-7]$|FR10\d|UF400\d|HER10\d|RB16\d|RB4[19]1D?|BAS3010|BAT165)/.test(v)) return 1
  const l = /^(?:ES|US|RS|S)(\d{1,2})[A-M](?!\d)/.exec(v); if (l) return DIODE_A.has(+l[1]) ? +l[1] : 1e9
  // Führende Null: Zehntel Ampere („B0520W", „MBR0540" = 0,5 A, 20 und 40 V)
  const z = /^(?:MBR|SB|SS|SL|SK|B)0(\d)(\d{2,3})(?!\d)/.exec(v); if (z) return +z[1] && DIODE_V.has(+z[2]) ? +z[1] / 10 : 1e9
  const m = /^(MUR|SS|SL|SK|B)(\d{2,5})(?!\d)/.exec(v); if (!m) return 1e9
  const fits = [1, 2].flatMap(k => { const a = +m[2].slice(0, k), r = m[2].slice(k), u = m[1] === 'MUR' || r.length === 1 ? +r * 10 : +r; return r && r[0] !== '0' && DIODE_A.has(a) && (m[1] === 'MUR' ? u >= 50 && u <= 1200 && (r.length === 2 || r === '100' || r === '120') : (DIODE_V.has(u) || DIODE_V.has(10 * u))) ? [a] : [] })
  return fits.length ? Math.max(...fits) : 1e9
}
export const smallDiode = (f: Footprint): number => {
  // Wert und Bestellnummer: Widersprechen sie sich, zählt der größere Strom. Eine Bestellnummer, die sich nicht lesen lässt, widerlegt den Wert nicht
  const a = diodeAmps(f.value.trim().toUpperCase()), b = diodeAmps(mpnOf(f.props ?? {}).trim().toUpperCase()); const n = a < 1e9 && b < 1e9 ? Math.max(a, b) : Math.min(a, b)
  // Sagt der Name nichts, zählt der Dauerstrom aus dem Datenblatt; bei Doppeldioden meint er oft nur eine Hälfte
  return n < 1e9 || new Set(f.pads.filter(isPin).map(p => p.num)).size !== 2 ? n : withSheet({ ...f, props: f.props ?? {} }, undefined)?.ifMax ?? n
}
/** Höchste Leistung der Z-Diode (W) nach Baureihe oder kleiner Bauform; undefined = nicht bekannt */
const zenerWatts = (f: Footprint): number | undefined => {
  const t = `${f.value} ${mpnOf(f.props ?? {})}`.toUpperCase()
  return /1N53\d\d/.test(t) ? 5 : /BZG0|1SMA59|1SMB59/.test(t) ? 3 : /1N47\d\d|BZX85|BZV85|BZY97|1SMA/.test(t) ? 1.3 : /MM[SB]Z|MM3Z|BZT52|BZX\d|BZV55|BZT03|1N52\d\d|1N75\d|ZMM|TZMC/.test(t) ? /BZT03/.test(t) ? 3 : 0.5 : /SOT-?23|SOD-?(123|323|523|80)|SC-?70|DO-?35\b|MINI-?MELF/i.test(f.lib) ? 0.5 : undefined
}
/** Angegebene Leistung eines Widerstands (W) aus Wert oder Datenfeld */
const statedWatts = (f: Footprint): number | undefined => {
  const read = (s: string) => { const m = /(?<![\d.,RKM])1\/(\d{1,2})\s*W/i.exec(s); if (m) return 1 / +m[1]; const n = /(\d+(?:[.,]\d+)?)\s*(m?)W\b/i.exec(s); return n ? +n[1].replace(',', '.') * (n[2] ? 1e-3 : 1) : undefined }
  const l = [read(f.value), ...Object.entries(f.props ?? {}).filter(([k]) => /power|leistung|watt/i.test(k)).map(([, v]) => read(/w/i.test(v) ? v : `${v}W`))].filter((x): x is number => x !== undefined && x > 0); return l.length ? Math.max(...l) : undefined
}
/** Ohne Angabe und ohne erkennbare Bauform höchstens so viel Leistung (W, Richtwert: großer Widerstand am Kühlkörper) */
const R_ANY_W = 100
const volts = new BoardMemo<ReturnType<typeof netVoltages>>(), voltsOf = (board: Board) => { let v = volts.get(board); if (!v) volts.set(board, v = netVoltages(board)); return v }
/**
 * Größter Strom, den dieser Widerstand dauernd führen kann (A). Er trägt √(P/R): P angegeben, bei Chip-Widerständen die doppelte übliche Leistung der
 * Baugröße (es gibt sie verstärkt), sonst unbekannt. Mehr als die höchste bekannte Spannung der Platine durch R fließt ebenfalls nicht. Ohne lesbaren Wert unbegrenzt.
 */
export const resistorAmps = (f: Footprint, board?: Board): number => {
  const o = ohmOf(f); if (o === undefined || o <= 0) return 1e9
  const p = statedWatts(f), chip = p === undefined && /(?<!\d)(0201|0402|0603|0805|1206|1210|1812|2010|2512)(?!\d)/.test(f.lib) ? 2 * resistorRating(f, classify(f)) : undefined
  // Sind beide Seiten bekannt, zählt ihr Unterschied, sonst die höchste bekannte Spannung
  const vs = board ? pinNets(f).map(n => voltsOf(board).get(n)) : [], top = !board ? 0 : vs.length === 2 && vs[0] && vs[1] ? Math.max(Math.abs(vs[0].v - (vs[1].min ?? vs[1].v)), Math.abs(vs[1].v - (vs[0].min ?? vs[0].v)), 0.05 * Math.max(Math.abs(vs[0].v), Math.abs(vs[1].v))) : Math.max(0, ...[...voltsOf(board).values()].map(x => Math.abs(x.v)))
  return Math.min(Math.sqrt((p ?? chip ?? R_ANY_W) / o), top > 0 && p === undefined && chip === undefined && pinNets(f).some(n => voltsOf(board!).has(n)) ? 1.1 * top / o : 1e9)
}
/** Anzeige-LED: kleine Bauform oder bedrahtet 3/5 mm (Durchmesser, kein Kantenmaß „5.0x5.0mm"), zwei Anschlüsse und keine Angabe von Leistung oder Strom ab 0,1 A; führt höchstens 30 mA (Richtwert). Mehrfarbige und LEDs mit eigenem Treiber (WS2812, SK6812, APA102) nehmen mehr auf */
const isLed = (f: Footprint) => /^(LED|LD)$/.test(prefix(f)) || /^D$/.test(prefix(f)) && /LED/i.test(`${f.value} ${f.lib}`)
export const indicator = (f: Footprint) => new Set(f.pads.filter(isPin).map(p => p.num)).size <= 2 && !/WS28|SK68|APA10/i.test(text(f)) && /(?<!\d)(0402|0603|0805|1206)(?!\d)|LED[_-]?D[35]|D[35]\.0mm|(?<![\d.,]|[x×]\s?)[35](\.0)?\s?mm(?!\s*[x×])/i.test(f.lib) && !/\d\s*W\b|COB|(?<![\d.,m])(?:0[.,][1-9]|[1-9])\d*\s*A\b|[1-9]\d\d\s*mA\b|LUXEON|XHP|XP[-_ ]?[EGL]|XM[-_ ]?L/i.test(text(f))
const isGatePin = (board: Board, f: Footprint, p: Pad) => /^(Q|T|M)$/.test(prefix(f)) && (/^(G|GATE)\d?$/.test((padRoles(board, f).get(p.num) ?? '').toUpperCase()) || p.num.toUpperCase() === 'G')
interface Gates { /** Netze, an denen nachweislich nur Gates und ihre Ansteuerung hängen */ nets: Set<number>; /** Treiber: Ihr Versorgungs- und Masseanschluss trägt nur den Gatestrom */ drivers: Set<Footprint> }
const OUTS = /^(V?OUT|OUTPUT|SW|LX|PH|PHASE|VO|LOAD|DRAIN|SOURCE|[ABC]?OUT)[A-D0-9+-]*$/
/**
 * Wer steuert ein Gate an und führt selbst keine Last? Das Netz muss ein Gatenetz sein: Es enthält ein Gate, direkt oder über höchstens 1 kΩ, und sonst nur
 * Widerstände, Dioden, Kondensatoren unter 1 µF und die Treiber, keine Versorgung und keinen angegebenen Strom ab 0,5 A. Ein Baustein ist Treiber, wenn ein Pin mit Gate-Namen dort hängt oder alle seine Ausgänge.
 */
function gatesOf(board: Board): Gates {
  const had = gateMemo.get(board); if (had) return had
  const on = byNet(board), gates = new Set<number>(), nets = new Set<number>(), out: Gates = { nets, drivers: new Set() }
  for (const f of board.footprints) for (const p of f.pads) if (p.net && isGatePin(board, f, p)) gates.add(p.net)
  const rail = (n: number) => Math.abs(voltsOf(board).get(n)?.v ?? 0) > 0 || GND_RE.test(board.nets[n] ?? '')
  const given = netCurrents(board), feeds = (r: string) => !r || /^\+?V(CC|DD|IN|S|M|I|BAT|BUS|PP|BB|SUP|MOT)?\d?$|^[AD]VDD$|^PWR/.test(r)
  const only = (n: number, near = false) => !rail(n) && (given.get(n)?.current ?? 0) < 0.5 && (on.get(n) ?? []).every(f => {
    const k = prefix(f); if (k === 'C') return (faradOf(f) ?? 1) < 1e-6
    // Hinter einem Widerstand kann auch eine geschaltete Versorgung liegen: Dort muss jeder Bausteinpin einen Namen haben, der keine ist
    if (/^(U|IC)$/.test(k)) return !near || f.pads.every(p => p.net !== n || !feeds(clean(padRoles(board, f).get(p.num))))
    return /^(R[A-Z]?|D|ZD|TP|Q|T|M|FB)$/.test(k)
  })
  for (const n of gates) if (only(n)) nets.add(n)
  // Rückwärts durch die Ansteuerung: Gate-Widerstand, dann die Treiberstufe aus Transistoren (Emitter am Gate, Basis am Baustein), dann deren Widerstand
  for (let k = 0, more = true; more && k < 6; k++) {
    more = false; const add = (n: number) => { if (!nets.has(n) && only(n, true)) { nets.add(n); more = true } }
    for (const f of board.footprints) {
      const p = prefix(f); if (/^(R|D|FB)$/.test(p)) { const l = pinNets(f); if (l.length === 2 && (p !== 'R' || (ohmOf(f) ?? 1e9) <= 1000)) for (const [a, b] of [l, [l[1], l[0]]]) if (nets.has(a)) add(b) }
      else if (/^(Q|T)$/.test(p)) { const r = padRoles(board, f), at = (re: RegExp) => f.pads.filter(q => q.net && re.test(clean(r.get(q.num)))).map(q => q.net); if (at(/^E\d?$/).some(n => nets.has(n))) for (const n of at(/^B\d?$/)) add(n) }
    }
  }
  for (const f of board.footprints) if (/^(U|IC|Q|T)$/.test(prefix(f))) {
    const roles = padRoles(board, f), role = (p: Pad) => clean(roles.get(p.num)), l = f.pads.filter(p => p.net && isPin(p)), hit = l.filter(p => nets.has(p.net) && !isGatePin(board, f, p)); if (!hit.length) continue
    if (/^(Q|T)$/.test(prefix(f))) { out.drivers.add(f); continue }
    const power = l.filter(p => OUTS.test(role(p)))
    if (hit.some(p => DRIVES.test(role(p))) || power.length && power.every(p => nets.has(p.net))) out.drivers.add(f)
  }
  gateMemo.set(board, out); return out
}
const gateMemo = new BoardMemo<Gates>()
/** Steuert dieses Teil nachweislich nur ein Gate an? */
export const drivesGate = (board: Board, f: Footprint): boolean => gatesOf(board).drivers.has(f)
const clean = (r?: string) => (r ?? '').toUpperCase().replace(/~\{|\}|[\s_]/g, '')
const pinNets = (f: Footprint) => [...new Set(f.pads.filter(p => p.net && isPin(p)).map(p => p.net))]
/** So viel trägt ein Kontakt einer Klemme oder Leiste in diesem Raster höchstens (A, Richtwerte mit Reserve: 2,5 mm 3 A, 3,96 mm 10 A, 5,08 mm bis 24 A); Infinity bei größerem Raster */
const contact = (f: Footprint): number => {
  const l = f.pads.filter(p => p.type === 'thru'); if (l.length < 2 || l.length > 40) return Infinity
  const d = Math.min(...l.slice(1).map(p => Math.hypot(p.at.x - l[0].at.x, p.at.y - l[0].at.y))); return d <= 2.1 ? 3 : d <= 2.6 ? 5 : d <= 4 ? 12 : d <= 5.1 ? 24 : Infinity
}

const BACK = /ZENER|BZ[TXV]|MMSZ|1N47|TVS|SM[ABCF8]J?\d|P6KE|ESD/i
/** Anode (A) oder Kathode (K) dieser Diode an einem Netz, soweit die Pinnamen es sagen */
const side = (board: Board, f: Footprint, net: number): string | undefined => { const r = padRoles(board, f), l = new Set(f.pads.filter(p => p.net === net && isPin(p)).map(p => /^(A|ANODE)\d?$/i.test(r.get(p.num) ?? '') ? 'A' : /^(K|C|CATHODE|KATHODE)\d?$/i.test(r.get(p.num) ?? '') ? 'K' : '')); return l.size === 1 ? [...l][0] || undefined : undefined }
const onNets = new WeakMap<Board, Map<number, Footprint[]>>()
const byNet = (board: Board) => { let on = onNets.get(board); if (!on) { onNets.set(board, on = new Map()); for (const g of board.footprints) if (!g.dnp) for (const n of pinNets(g)) on.set(n, [...(on.get(n) ?? []), g]) } return on }
/**
 * Dauerstrom, den die übrigen Teile auf der anderen Seite eines Zweipols führen können (A): ein Kondensator keinen, ein Widerstand √(P/R), alles andere
 * beliebig viel. Die Klemmdiode eines Übertragers lädt nur einen Kondensator, den ein Widerstand entleert: Mehr als er abführt, fließt nicht.
 */
export function farAmps(board: Board, f: Footprint, net: number): number {
  const l = pinNets(f), o = l.find(n => n !== net); if (l.length !== 2 || !o) return 1e9
  const on = byNet(board)
  if ((on.get(o)?.length ?? 0) < 2) return 1e9 // die andere Seite ist noch nicht angeschlossen
  let s = 0; for (const g of on.get(o) ?? []) {
    if (g === f || /^(C|TP|MH|FID)$/.test(prefix(g))) continue
    const m = new Set(pinNets(g)); if (prefix(g) === prefix(f) && m.size === 2 && m.has(net)) continue // gleiche Diode daneben
    // Dioden, die mit derselben Seite an diesem Netz hängen, speisen es ebenfalls: Eine nimmt der anderen keinen Strom ab (Z- und Schutzdioden leiten auch rückwärts)
    if (/^D/.test(prefix(f)) && /^D/.test(prefix(g)) && !BACK.test(`${f.value} ${g.value}`)) { const x = side(board, f, o), y = side(board, g, o); if (x && x === y) continue }
    s += /^R[A-Z]?$/.test(prefix(g)) ? resistorAmps(g, board) : 1e9
  }
  return s
}
/** Größter Strom eines Spannungsreglers an diesem Netz (A) aus seinem Höchststrom; am Eingang eines Abwärtswandlers im Verhältnis der Spannungen, mit 80 % Wirkungsgrad. undefined = kein Regler oder Daten fehlen */
export function regAmps(board: Board, f: Footprint, net: number): number | undefined {
  const i = withSheet({ ...f, props: f.props ?? {} }, findSeed(f.value, f.props?.LibRef ?? '', f.lib))?.ioutMax; if (!i) return undefined
  const g = regulatorNets(board, f); if (!g || g.inp !== net && g.out !== net && g.sw !== net) return undefined
  if (g.inp !== net) return i
  const v = voltsOf(board), vi = v.get(net)?.v, vo = g.out === undefined ? undefined : v.get(g.out)?.v ?? g.v; return g.topo === 'buck' && vi && vo && vi > vo ? i * vo / vi / 0.8 : g.topo === 'boost' ? undefined : i
}
/** Strom, den eine Lötfläche höchstens führt (A je mm², Richtwert: Leistungspins kleiner Gehäuse kommen auf 10 bis 20) */
const PAD_A = 20
/** Ab diesem belegten Strom (A) zählt ein Anschluss als Last. Darunter reicht jede übliche Bahn: 0,1 mm trägt innen gut 0,2 A bei 10 K (IPC-2221); viele kleine Teile zusammen prüft der Seitenzweig (LoadPath.side) */
export const LOAD_A = 0.2
/**
 * Was durch die Masseklemme eines Steckers zurückfließt, kam über seine anderen Klemmen: höchstens so viel, wie die Teile an deren Netzen belegt führen
 * (Masse neben einem Steuereingang). Unbegrenzt, sobald eines davon keine Grenze hat, dort nichts angeschlossen ist oder der Stecker nur Masse führt
 */
function loopAmps(board: Board, f: Footprint, net: number): number {
  const o = pinNets(f).filter(n => n > 0 && n !== net), on = byNet(board); if (!o.length || !GND_RE.test((board.nets[net] ?? '').replace(/^\//, ''))) return Infinity
  let s = 0
  for (const n of o) {
    const l = (on.get(n) ?? []).filter(g => g !== f && !g.dnp); if (!l.length) return Infinity
    for (const g of l) { const r = padRoles(board, g); s += isConnector(g) ? contact(g) * g.pads.filter(q => q.net === n).length : Math.max(0, ...g.pads.filter(q => q.net === n).map(q => drawAmps(board, g, r, q, false))); if (!(s < 1e8)) return Infinity }
  }
  return s || Infinity
}
/**
 * Belegte Obergrenze des Dauerstroms (A), den dieses Teil an einem Pad aufnimmt oder liefert; Infinity, wenn nichts ihn begrenzt. Alles gilt als Last, bis
 * Bauteilart, Typ oder Rechnung das Gegenteil zeigen: Ein unbekanntes Teil ist nie „unbedeutend".
 */
export function drawAmps(board: Board, f: Footprint, roles: Map<string, string>, p: Pad, /** Lötfläche als Grenze gelten lassen */ byPad = true): number {
  if (f.dnp) return 0
  const k = prefix(f), r = clean(roles.get(p.num)), id = `${f.value} ${f.lib}`, nets = pinNets(f), lim = (a: number) => a >= 1e8 ? Infinity : a, far = () => lim(farAmps(board, f, p.net))
  // Prüfpunkte, Passermarken und Befestigungslöcher; „H1" kann auch eine Stiftleiste sein, „X1" eine Klemme
  if (/^(TP|FID|LOGO)$/.test(k) || /^(H|MH)$/.test(k) && nets.length < 2 && !isConnector(f) && !/HDR|CONN|TERM|KLEMME|HEADER|STIFT|BUCHSE/i.test(id)) return 0
  if (/^(Y|X)$/.test(k) && /CRYSTAL|XTAL|QUARZ|OSC|RESONATOR|\d\s*[MK]HZ/i.test(id)) return 0
  // Auch der Elko führt nur den Wechselanteil, nicht den Dauerstrom des Netzes
  if (k === 'C') return 0
  let a = Infinity
  if (byPad && p.type === 'smd') a = PAD_A * f.pads.filter(q => q.net === p.net).reduce((s, q) => s + padArea(q), 0)
  if (isLed(f) || addressable(f)) { const led = withSheet({ ...f, props: f.props ?? {} }, findSeed(f.value, f.props?.LibRef ?? '', f.lib))?.ledAmps; return Math.min(a, led?.a ?? Infinity, indicator(f) ? 0.03 : far()) }
  if (/^R[A-Z]?$/.test(k)) { const o = ohmOf(f); return o === undefined || o <= 1 ? a : Math.min(a, lim(resistorAmps(f, board))) }
  if (/^(D|CR|ZD|VR)$/.test(k)) {
    if (CLAMP.test(text(f)) || /\bTVS|ESD/i.test(f.lib)) return 0
    const z = /^ZD$/.test(k) || /ZENER|BZ[TXVG]|MM[SB]Z|MM3Z|1N47|1N52|1N53|1SMA59/i.test(`${text(f)} ${f.lib}`), w = z ? zenerWatts(f) : undefined
    if (w !== undefined) return Math.min(a, far(), w / (zenerModel(text(f))?.par.Vz?.typ ?? 2.4))
    return k === 'VR' ? a : Math.min(a, far(), lim(smallDiode(f)))
  }
  if (/^(SW|S|JP|SJ|L|FB|BTN|KEY)$/.test(k)) return Math.min(a, far())
  if (/^(Q|T|M)$/.test(k)) return GATE.test(r) || p.num.toUpperCase() === 'G' || gatesOf(board).drivers.has(f) ? 0 : Math.min(a, lim(smallSwitch(f)))
  if (/^(U|IC)$/.test(k)) {
    // „VS" und „VB" sind nur an einem Treiber mit Bootstrap Schaltknoten und Hilfsspannung, sonst Versorgungen („VS" am Motortreiber, „VBB" am Schrittmotortreiber)
    if (SENSES.test(r) && (!/^V[SB]/.test(r) || [...roles.values()].some(x => /^(HO|HOUT|HG|UGATE|DRVH|GH)\d?$/.test(clean(x)))) || gatesOf(board).drivers.has(f)) return 0
    const d = icDraw(text(f)); return d?.sure ? Math.min(a, d.max / 1000 + d.out) : a
  }
  if (isConnector(f)) return Math.min(contact(f) * f.pads.filter(q => q.net === p.net).length, loopAmps(board, f, p.net))
  return a
}
/** Kann dieses Pad einen Strom führen, der für Bahnen zählt? */
export const carries = (board: Board, f: Footprint, roles: Map<string, string>, p: Pad): boolean => drawAmps(board, f, roles, p) >= LOAD_A

const kept = new BoardMemo<Map<string, Map<number, LoadPath>>>()
/** Laststromweg je Netz; fehlt ein Netz, gibt es dort keine zwei Lastanschlüsse und alles gilt als Weg */
export function loadPaths(board: Board, nets: ReadonlySet<number>): Map<number, LoadPath> {
  const key = [...nets].sort((a, b) => a - b).join(), had = kept.get(board)?.get(key); if (had) return had
  const out = new Map<number, LoadPath>(), pins = new Map<number, { f: number; p: number; load: boolean; a: number }[]>()
  board.footprints.forEach((f, i) => {
    if (!f.pads.some(p => nets.has(p.net))) return
    const roles = padRoles(board, f); f.pads.forEach((p, j) => { if (nets.has(p.net) && isPin(p)) pins.set(p.net, [...(pins.get(p.net) ?? []), ((a: number) => ({ f: i, p: j, load: a >= LOAD_A, a }))(drawAmps(board, f, roles, p))]) })
  })
  const nice = [...nets].filter(n => { const l = pins.get(n) ?? []; return l.some(x => !x.load) && new Set(l.filter(x => x.load).map(x => x.f)).size > 1 })
  for (const net of nice) {
    const cu = analyzeCopper(board, 0.01, false, undefined, false, undefined, net), n = cu.owners.length, load = new Map(pins.get(net)!.filter(x => x.load).map(x => [`${x.f}.${x.p}`, x.f]))
    // Knoten: Kupferteile, dann je Bauteil mit Lastanschluss einer, zuletzt die gemeinsame Quelle. Wer mit ihr auf einem Kreis liegt, liegt zwischen zwei Lasten
    const parts = [...new Set(load.values())], src = n + parts.length, adj: number[][] = Array.from({ length: src + 1 }, () => []), join = (a: number, b: number) => { adj[a].push(b); adj[b].push(a) }
    for (const p of cu.pairs) if (p.gap <= 1e-3 && cu.owners[p.a].net === net && cu.owners[p.b].net === net) join(p.a, p.b)
    cu.owners.forEach((o, i) => { if (o.link !== undefined) join(i, o.link); if (o.kind === 'pad') { const f = load.get(`${o.i}.${o.j}`); if (f !== undefined) join(i, n + parts.indexOf(f)) } })
    // Hängen die Lasten nicht alle zusammen, ist das Netz nicht fertig verlegt: Dann gilt alles als Weg
    if (parts.length > 1 && !joined(adj, n, parts.length)) continue
    parts.forEach((_, i) => join(n + i, src))
    const on = onCycleWith(adj, src), path: LoadPath = { tracks: new Set(), vias: new Set(), pads: new Set(), side: new Map() }
    // Eine Insel ohne Verbindung zu zwei Lasten (noch nicht verlegt) lässt sich nicht beurteilen
    if (![...on].some(i => i < n)) continue
    // Liegt ein Stück nur neben einer Stelle, an der seine Nachbarn sich schon selbst berühren (Bahn im Pad, das in der Fläche liegt), führt es nichts
    const beside = (i: number) => { const l = [...new Set(adj[i])].filter(j => on.has(j) && j !== i); return l.length < 2 || l.every((a, x) => l.every((b, y) => y <= x || adj[a].includes(b))) }
    cu.owners.forEach((o, i) => { if (!on.has(i) || o.kind === 'track' && beside(i)) return; if (o.kind === 'track') path.tracks.add(o.i); else if (o.kind === 'via') path.vias.add(o.i); else if (o.kind === 'pad') path.pads.add(`${board.footprints[o.i].ref}.${board.footprints[o.i].pads[o.j].num}`) })
    // Das erste Stück eines Seitenzweigs liegt am Pad mit Pad und Stamm auf einem Kreis. Es trägt keinen Laststrom, aber den der kleinen Teile dahinter
    for (const i of [...on].filter(i => i < n && cu.owners[i].kind === 'track' && beside(i))) on.delete(i)
    // Seitenzweige: Kupfer, das nur kleine Teile versorgt. Durch keines seiner Stücke fließt mehr, als alle zusammen aufnehmen
    const small = new Map(pins.get(net)!.filter(x => !x.load && x.a > 0).map(x => [`${x.f}.${x.p}`, x])), seen = new Set<number>()
    for (let s = 0; s < n; s++) if (!on.has(s) && !seen.has(s) && cu.owners[s].net === net) {
      const l = [s], by = new Map<number, number>(); seen.add(s)
      for (const v of l) { const o = cu.owners[v], x = o.kind === 'pad' ? small.get(`${o.i}.${o.j}`) : undefined; if (x) by.set(x.f, x.a); for (const w of adj[v]) if (w < n && !on.has(w) && !seen.has(w)) { seen.add(w); l.push(w) } }
      const sum = [...by.values()].reduce((p, q) => p + q, 0); if (sum > 0) for (const v of l) if (cu.owners[v].kind === 'track') path.side.set(cu.owners[v].i, sum)
    }
    out.set(net, path)
  }
  const m = kept.get(board) ?? new Map<string, Map<number, LoadPath>>(); m.set(key, out); kept.set(board, m)
  return out
}

/** Liegt die Bahn ganz im Pad ihres Netzes, ist dessen Kupfer der Weg, nicht sie */
export const inOwnPad = (board: Board, t: Board['tracks'][number]): boolean => {
  const pts = [t.a, { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, t.b]
  return !t.m && board.footprints.some(f => f.pads.some(p => p.net === t.net && p.layers.includes(t.layer) && Math.hypot(p.at.x - t.a.x, p.at.y - t.a.y) <= Math.hypot(p.size.x, p.size.y) && (o => pts.every(q => pointInPoly(q.x, q.y, o)))(padOutline(p))))
}

/** Sind die Knoten from bis from+count−1 untereinander verbunden? */
function joined(adj: number[][], from: number, count: number): boolean {
  const seen = new Set([from]); for (const v of seen) for (const w of adj[v]) seen.add(w)
  for (let i = 1; i < count; i++) if (!seen.has(from + i)) return false
  return true
}

/** Alle Knoten, die mit s in einem zweifach zusammenhängenden Stück liegen (Hopcroft/Tarjan, ohne Rekursion) */
export function onCycleWith(adj: number[][], s: number): Set<number> {
  const N = adj.length, num = new Int32Array(N).fill(-1), low = new Int32Array(N), it = new Int32Array(N), up = new Int32Array(N).fill(-1), stack: number[] = [], out = new Set<number>(); let t = 0
  num[s] = low[s] = t++; const path = [s]
  while (path.length) {
    const v = path[path.length - 1]
    if (it[v] < adj[v].length) {
      const w = adj[v][it[v]++]
      if (num[w] < 0) { up[w] = v; num[w] = low[w] = t++; path.push(w); stack.push(w) } else if (w !== up[v]) low[v] = Math.min(low[v], num[w])
      continue
    }
    path.pop(); const u = up[v]; if (u < 0) continue
    low[u] = Math.min(low[u], low[v])
    if (low[v] >= num[u]) { const comp = [u]; let w: number; do { w = stack.pop()!; comp.push(w) } while (w !== v); if (u === s && comp.length > 2) comp.forEach(x => out.add(x)) }
  }
  return out
}
