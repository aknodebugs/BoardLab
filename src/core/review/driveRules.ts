// Wirkungsrichtung vom Steuerausgang bis zum Schalttransistor: Welcher Pegel steht in der Pause, bei Abschaltung oder im Reset am Gate, und welche
// Transistoren leiten dann? Verfolgt wird das Netz rückwärts über Widerstände, Dioden, Gate-Treiber, Logik und Transistorstufen bis zum Controller.
// „In Ordnung" heißt: Anschlüsse, Kanalart und Pegel am Gate sind bekannt, jedes Teil am Gate ist gedeutet und jede Stufe des Wegs nachgelesen. Fehlt etwas davon,
// steht der Punkt mit diesem Grund in „nicht geprüft".
import { isPin, type Footprint, type Pad } from '../model'
import { driverRow, pwmRow, SINGLES, type Flow } from '../parts/stageParts'
import { espChip, isMcuName } from '../parts/mcuPins'
import { isRead, UNREAD } from '../parts/origin'
import { pinRest, WORST_OHM } from '../parts/resetPulls'
import { mosGate } from '../sim/models'
import { isFet, prefix, show } from './derating'
import { chipLike, gates } from './subjects'
import { overBridges } from './merged'
import { judged } from './outcome'
import { legsOf, low, switchesOf, type Leg, type Switch } from './switches'
import { CELL_GUARD, tools, type ValueCtx } from './valueRules'
import { faradOf, ohmOf } from '../parts/resolve'

/** L und H: fester Pegel; Z: niemand treibt und kein Widerstand legt den Pegel fest; undefined: nicht zu erkennen */
export type Level = 'L' | 'H' | 'Z' | undefined
export interface Trace { level: Level; /** Stufen vom Gate zurück zum Steuerausgang, z. B. „U2 (UCC27523D, invertiert)" */ way: string[]; refs: string[]; /** Bauteil am Anfang der Kette und warum es ruht */ from?: { f: Footprint; what: 'pwm' | 'mcu' | 'pull' }; /** warum es nicht weitergeht */ why?: string; /** Bauteil, dessen Wirkungsrichtung fehlt */ stuck?: Footprint; src: string[]; /** alle Stufen im Datenblatt nachgelesen */ sure: boolean; /** Netz und Spannung (V), auf denen dieser Pegel liegt: 3,3 V sind für einen P-Kanal an 12 V kein „high" */ tie?: Tie; /** High-Pegel, den der Controller im Betrieb ausgibt */ push?: Tie; /** Teil am Gate, das den Pegel ebenfalls bestimmen könnte: Dann ist nichts in Ordnung */ loose?: string; /** Schalter der Ansteuerung, durch die der Weg läuft */ units?: string[]; /** Widerstand (Ω), über den ein High-Pegel kommt, wenn ihn nur ein Pull-up festlegt: Eine LED oder Basis braucht Strom */ ohm?: number; /** Der Controller zieht im Reset selbst gegen den äußeren Widerstand */ drift?: Drift }
/** Spannung am Ausgang eines ruhenden Controllers: äußerer gegen internen Widerstand, im ungünstigsten und im günstigsten Fall. sure: interner Widerstand nachgelesen */
interface Drift { worst: number; mild: number; rest: number; why: string; sure: boolean }
/** Bis zu dieser Abweichung ist der Pegel für Logik, Treiber, Basis und LED noch eindeutig (V, Richtwert) */
const LOGIC_OFF = 0.4
/** So viel darf ein Transistor im Reset höchstens sehen, wenn seine kleinste Schwelle nicht nachgelesen ist (V, Richtwert) */
const VMIN_ANY = 0.4
/** So viel Strom braucht die LED eines Optokopplers sicher (A); kleinste Stromverstärkung eines Schalttransistors (Richtwerte) */
const LED_AMPS = 1e-3, BETA = 50
interface Tie { n?: number; v?: number }
/** Widerstand, der noch als Reihenwiderstand der Ansteuerung zählt; darüber legt er nur den Ruhepegel fest (Richtwert) */
const SERIES = 1000
const LOGIC = /(?<![A-Z0-9])(?:SN|CD|MC|NC7S?|M)?74[A-Z]{1,5}(?:[1-4]G)?(\d{2,4})/
const INVERTS = new Set(['04', '05', '06', '14', '19', '240', '540']), FOLLOWS = new Set(['07', '17', '34', '125', '126', '241', '244', '541'])
const flip = (l: Level): Level => l === 'L' ? 'H' : l === 'H' ? 'L' : l

/** Anschlüsse eines Bausteins, die ein Gate sicher nur beobachten: Eingänge und Messeingänge, der ganze Name muss passen. Jeder andere kann treiben, auch PG und FAULT */
const LISTENS = /^([#/]?IN_?[A-D\d]?[+\-#]?|N?EN_?[AB\d]?|N?SHDN|FB\d?|I?SENSE[+-]?|CS[+-]?|ADC\d*|AIN\d*|VDS\d?|DESAT|SNS|UVLO|OVP|NC|EP)$/
/** Anschlüsse eines Controllers, die kein Portpin sind */
const NOT_PORT = /^(V(DD|CC|SS|BAT|REF|CAP|IN|OUT|USB|LCD)|AVDD|AVCC|DVDD|N?RST|N?RESET|CHIP_?(PU|EN)|EN$|3V3|5V|XTAL|LNA|ANT|SWCLK|SWDIO|SWD|RUN$|QSPI|USB_D)/
/** Taster ruhen offen. Ein Schalter kann dagegen dauernd geschlossen sein */
const TACT = /TAST|BUTTON|TACT|PUSH|(?<![A-Z])KEY|B3F|EVQ|SKQ|TL3|KMR|PTS\d/
/** Logik mit offenem Drain: Bei „high" entscheidet der Widerstand. Mit drittem Zustand: Die Freigabe muss fest beschaltet sein, bei 126 an der Versorgung */
const OPEN_LOGIC = new Set(['05', '06', '07']), TRI = new Set(['125', '126', '240', '241', '244', '540', '541'])
/** Bis zu dieser Spannung zwischen Gate und Source sperrt jeder übliche MOSFET (V, Richtwert); ab der größten Schwelle des Typs leitet er, ohne Datenblattwert ab VTH_ANY */
const OFF_V = 0.5, VTH_ANY = 4
/** Leitet der Transistor bei diesem Pegel? Beim P-Kanal zählt der Abstand zur Source: Liegt „high" tiefer als sie, sperrt er nicht. why = nicht zu entscheiden */
function conducts(c: ValueCtx['limits'], f: Footprint, ch: 'N' | 'P', s: number, level: Level, tie: Tie | undefined): { on?: boolean; why?: string; volts?: string } {
  if (!level || level === 'Z') return {}
  const vs = c.gnd(s) ? 0 : c.sw(s) ? undefined : c.near(s), name = `${f.value} ${c.data(f)?.mpn ?? ''}`, vg = tie?.v ?? (level === 'L' ? 0 : undefined)
  // Voll angesteuert: Gegen eine bekannte Source zählt nur die Seite, auf der er sperren soll
  if (level === (ch === 'N' ? 'H' : 'L')) return { on: true }
  if (tie?.n !== undefined && tie.n === s) return { on: false }
  if (ch === 'N') { if (vs === undefined || vs >= 0) return { on: false } } else if (vs === undefined || vg === undefined) return { why: `P-Kanal: ${vs === undefined ? `Spannung an der Source (${c.name(s)})` : 'Spannung des High-Pegels am Gate'} nicht bekannt, ob er sperrt, steht nicht fest` }
  const u = ch === 'N' ? (vg ?? 0) - vs! : vs! - vg!, vth = mosGate(name)?.vth ?? VTH_ANY, volts = `Gate bei ${show(vg ?? 0, 'V')}, Source bei ${show(vs!, 'V')}`
  return u <= OFF_V ? { on: false } : u >= vth ? { on: true, volts } : { why: `${volts}: ob er bei ${show(u, 'V')} noch sperrt, hängt an der Schwelle` }
}

/** Sperrt der Transistor auch noch, wenn der interne Widerstand des Controllers am Gate zieht? Verglichen wird mit der kleinsten Schwelle des Typs */
function holds(c: ValueCtx['limits'], f: Footprint, ch: 'N' | 'P', s: number, d: Drift, fix: { on?: boolean; why?: string; volts?: string }): { on?: boolean; why?: string; volts?: string; loose?: string } {
  if (fix.on === undefined) return fix
  const near = c.gnd(s) ? 0 : c.sw(s) ? undefined : c.near(s), vs = near ?? (ch === 'N' ? 0 : d.rest), sign = ch === 'N' ? 1 : -1, ends = [sign * (d.worst - vs), sign * (d.mild - vs)], most = Math.max(...ends), least = Math.min(...ends), m = mosGate(`${f.value} ${c.data(f)?.mpn ?? ''}`), vmin = m ? m.read ? m.vmin : Math.min(m.vmin, VMIN_ANY) : VMIN_ANY
  if (most <= vmin) return { on: false }
  const volts = `${d.why}: am Gate stehen im Reset ${Math.abs(most - least) < 0.05 ? `etwa ${show(most, 'V')}` : `${show(least, 'V')} bis ${show(most, 'V')}`}`
  // Der äußere Widerstand schaltet ein: Das gilt, solange der ungünstigste Pegel über der größten Schwelle liegt oder kaum vom ruhenden abweicht
  if (fix.on && least >= Math.min(m?.vth ?? VTH_ANY, 0.9 * sign * (d.rest - vs))) return fix
  if (fix.on && !d.sure) return { ...fix, loose: `${volts}; ob ${f.value} dabei sicher leitet, ist nicht belegt` }
  return m && d.sure && least >= m.vth ? { on: true, volts: `${volts}, ${f.value} leitet spätestens ab ${show(m.vth, 'V')}` } : { why: `${volts}; ab ${show(vmin, 'V')} ${m?.read ? `kann ${f.value} leiten` : `ist nicht sicher, dass ${f.value} sperrt`}` }
}

/** Kanalzeichen eines Anschlusses: OUTA, 1OUT, OUT_B, INB+ → A, 1, B; ohne Zeichen '' */
const chan = (r: string) => { const t = r.replace(/OUTPUT|INPUT|OUT|IN|NON|INV|[+\-#/\\_.]/g, ''); return /^[A-D1-6]$/.test(t) ? t : t === '' || t === 'H' || t === 'L' || t === 'V' ? t === 'V' ? '' : t : undefined }
const OUTS = /^(V?OUT(PUT)?_?[A-DHL1-4]?|[A-D1-4]_?OUT|O[AB12])$/, INS = /^(IN(PUT)?_?[A-DHL1-4]?[+\-#]?|[#/N]?IN_?[A-D1-4]?[+\-#]?|[A-D1-4]_?IN[+\-#]?|I[AB12])$/
/** Ausgänge der Halbbrückentreiber: Was sie in der Pause tun, hängt an Eingängen, Freigabe und Totzeitlogik des Bausteins */
const BRIDGE_OUT = /^(H[OIG]|LO|LG|[HL]O_?[A-C1-3]|G[HL]_?[A-C1-3]|[HL]GATE\d?|DR[HL]\d?|TG\d?|BG\d?|[UL]GATE\d?|DRV[HL]\d?)$/

export function tracer(x: Pick<ValueCtx, 'limits'>): (q: Pick<Switch, 'f' | 'g' | 's' | 'ch'>) => Trace {
  const c = x.limits, { text, role, isR, at, resAt, rail } = tools(c), clean = (f: Footprint, p: Pad) => role(f, p).toUpperCase().replace(/^N(?=IN\b)/, '#'), units = switchesOf(c)
  const dead = (why: string, stuck?: Footprint): Trace => ({ level: undefined, way: [], refs: [], why, stuck, src: [], sure: false })
  const low0 = (f: Footprint): Tie => { const g = [...new Set(f.pads.filter(p => p.net && isPin(p) && c.gnd(p.net)).map(p => p.net))]; return { v: 0, ...(g.length === 1 ? { n: g[0] } : {}) } }, to = (n: number): Tie => ({ n, v: c.gnd(n) ? 0 : c.v(n) })
  /** High-Pegel eines Bausteins liegt auf seiner Versorgung; hat er mehrere, ist es die höchste */
  const supply = (f: Footprint): Tie => { const l = [...new Set(f.pads.filter(p => p.net && isPin(p) && /^(P?VCC|D?VDD|AVDD|VDDIO|VS|VIN|VM|V\+|VCCB|3V3)[A-Z\d_]*$/.test(role(f, p)) && rail(p.net) !== undefined).map(p => p.net))].sort((a, b) => c.v(b)! - c.v(a)!); return l.length ? to(l[0]) : {} }
  /** Weitergabe über eine Stufe: Dort zählt, ob der ruhende Pegel noch eindeutig ist */
  const pass = (t: Trace): Trace => t.drift ? { ...t, drift: undefined, loose: t.loose ?? (Math.abs(t.drift.worst - t.drift.rest) > LOGIC_OFF ? `${t.drift.why}, am Ausgang stehen im Reset bis zu ${show(t.drift.worst, 'V')}` : undefined) } : t
  /** Pegel, den die Widerstände allein festlegen. Ziehen mehrere gegeneinander, zählt die gerechnete Spannung; einer zu einem Netz ohne bekannten Pegel macht das Ergebnis offen, sobald er mehr als ein Zehntel beiträgt */
  const pulled = (nets: number[], own?: { s: number; off: 'L' | 'H' }): { level: Level; ref?: string; tie?: Tie; ohm?: number; why?: string } => {
    const l = nets.flatMap(n => resAt(n).filter(r => !nets.includes(r.to))); if (!l.length) return { level: 'Z' }
    const blind = l.find(r => !(r.ohm! > 0)); if (blind) return { level: undefined, why: `Wert von ${blind.f.ref} am Gate nicht lesbar` }
    // Widerstand zwischen Gate und Source: Er sperrt den Transistor, auch wenn die Source auf keinem festen Pegel liegt
    if (own && l.every(r => r.to === own.s)) return { level: own.off, ref: l[0].f.ref, tie: { n: own.s, v: c.gnd(own.s) ? 0 : c.v(own.s) }, ohm: 1 / l.reduce((q, r) => q + 1 / r.ohm!, 0) }
    const g = l.map(r => ({ r, g: 1 / r.ohm!, v: c.gnd(r.to) ? 0 : (c.v(r.to) ?? 0) < 0 ? c.v(r.to)! : rail(r.to) })), sum = g.reduce((s, q) => s + q.g, 0), dark = g.filter(q => q.v === undefined), strong = [...g].sort((p, q) => q.g - p.g)[0]
    if (dark.reduce((s, q) => s + q.g, 0) > 0.1 * sum) return { level: undefined, why: `${dark[0].r.f.ref} führt vom Gate zu ${c.name(dark[0].r.to)}, dessen Pegel nicht bekannt ist` }
    const fix = g.filter(q => q.v !== undefined), v = fix.reduce((s, q) => s + q.v! * q.g, 0) / fix.reduce((s, q) => s + q.g, 0), top = Math.max(...fix.map(q => q.v!)), ohm = 1 / sum
    if (v <= OFF_V) return { level: 'L', ref: strong.r.f.ref, tie: fix.length === 1 ? to(fix[0].r.to) : { v }, ohm }
    return v >= 0.8 * top ? { level: 'H', ref: strong.r.f.ref, tie: fix.every(q => q.r.to === fix[0].r.to) ? to(fix[0].r.to) : { v }, ohm } : { level: undefined, why: `${fix.map(q => q.r.f.ref).join(' und ')} legen das Gate auf ${show(v, 'V')}, weder high noch low` }
  }
  const walk = (net: number, self: Footprint, depth: number, own?: { s: number; off: 'L' | 'H' }): Trace => {
    if (depth > 6) return dead('Kette zu lang')
    if (own && net === own.s) return { level: own.off, way: ['Gate fest an der Source'], refs: [], src: [], sure: true, tie: to(net) }
    if (c.gnd(net) || (c.v(net) ?? 0) < 0 && !c.sw(net)) return { level: 'L', way: [`fest an ${c.name(net)}`], refs: [], src: [], sure: true, tie: to(net) }
    if (rail(net) !== undefined) return { level: 'H', way: [`fest an ${c.name(net)}`], refs: [], src: [], sure: true, tie: to(net) }
    // Netz samt allem hinter kleinen Widerständen, danach auch hinter Dioden: Eine Diode zieht nur in eine Richtung
    const open = (n: number) => !c.gnd(n) && rail(n) === undefined && (c.v(n) ?? 0) >= 0 && n !== own?.s, grow = (l: number[], ok: (f: Footprint, n: number) => boolean) => { for (const n of l) for (const f of at(n)) if (f !== self && c.nets(f).length === 2 && ok(f, n)) { const m = c.far(f, n)[0]; if (open(m) && !l.includes(m) && l.length < 12) l.push(m) } return l }
    const near = (f: Footprint, n: number) => isR(f) && (resAt(n).find(r => r.f === f)?.ohm ?? 1e9) <= SERIES || /^(FB|NT|F)$/.test(prefix(f)), nets = grow([net], near), wide = grow([...nets], (f, n) => near(f, n) || /^(D|ZD)$/.test(prefix(f)))
    const found: (Trace & { far: boolean })[] = [], odd: { f: Footprint; pin: string }[] = [], loose: string[] = [], rest = pulled(nets, own)
    for (const n of wide) for (const { f, pad } of c.on(n)) {
      if (f === self && !units.some(u => u.f === f && u.g !== net && (u.d === n || u.s === n)) || f.dnp) continue
      const t = text(f), r = clean(f, pad), kind = prefix(f), add = (q: Trace) => found.push({ ...q, far: !nets.includes(n) })
      // Was den Pegel in Ruhe nicht bestimmt: Widerstände (oben gerechnet), Kondensatoren, Dioden, Messpunkte
      if (isR(f) || /^(C|D|ZD|FB|NT|F|TP|H|MH|FID)$/.test(kind)) { if (kind === 'D' && c.nets(f).length > 2) loose.push(`${f.ref} (${f.value}) hängt mit mehreren Netzen am Gate`); continue }
      const mine = units.filter(u => u.f === f)
      if (mine.length) {
        for (const u of mine) {
          if (u.g === n && u.d !== n && u.s !== n) continue
          if (!u.g || !u.d || !u.s) { odd.push({ f, pin: `Pin ${pad.num}` }); continue }
          if (u.d !== n) { if (u.s === n) loose.push(`${f.ref} liegt mit seiner Source am Gate`); continue }
          if (!u.ch) return dead(`Kanalart von ${f.ref} nicht bekannt`)
          // Der Schalttransistor selbst (Drain an der Last) gehört nicht zur Ansteuerung
          const up = walk(u.g, f, depth + 1, { s: u.s, off: u.ch === 'N' ? 'L' : 'H' }), fix = conducts(c, f, u.ch, u.s, up.level, up.tie), hit: ReturnType<typeof holds> = up.drift && u.ch ? holds(c, f, u.ch, u.s, up.drift, fix) : fix, on = hit.on, side: Level = c.gnd(u.s) ? 'L' : rail(u.s) !== undefined ? 'H' : undefined
          add({ ...up, drift: undefined, loose: up.loose ?? hit.loose, sure: up.sure && u.sure && !u.guess, ...(hit.why ? { why: `${f.ref}: ${hit.why}` } : on === false && rest.why ? { why: rest.why } : {}), level: on === undefined ? undefined : on ? side : rest.level, tie: on ? to(u.s) : rest.tie, way: [...up.way, `${f.ref}`], refs: [f.ref, ...up.refs], units: [u.id, ...(up.units ?? [])] })
        }
        continue
      }
      // Optokoppler: Leuchtet die LED, liegt der Ausgang auf dem Potenzial seiner anderen Seite; sonst entscheiden die Widerstände
      const leg = (re: RegExp) => f.pads.find(p => p.net && isPin(p) && re.test(role(f, p)))?.net, oa = leg(/^(A|AN|ANODE|LED\+)$/), ok = leg(/^(K|CATHODE|KATHODE|LED-)$/), oc = leg(/^(C|COLLECTOR|KOLLEKTOR)$/), oe = leg(/^(E|EMITTER)$/)
      if (oa && ok && oc && oe && f.pads.filter(isPin).length <= 6) {
        if (n !== oc && n !== oe) { loose.push(`LED von ${f.ref} hängt am Gate`); continue }
        const a = pass(walk(oa, f, depth + 1)), k = pass(walk(ok, f, depth + 1)), lit = a.level === 'H' && k.level === 'L' ? true : a.level === 'L' || a.level === 'Z' || k.level === 'H' || k.level === 'Z' ? false : undefined, o = n === oc ? oe : oc, by = a.from ? a : k
        const weak = lit && a.ohm !== undefined && ((a.tie?.v ?? 0) - 1.3) / a.ohm < LED_AMPS ? `LED von ${f.ref} bekommt in Ruhe nur ${show(Math.max((a.tie?.v ?? 0) - 1.3, 0) / a.ohm, 'A')}, ob sie leuchtet, steht nicht fest` : undefined
        add({ ...by, ohm: undefined, sure: a.sure && k.sure || (lit === false && by.sure), loose: weak ?? a.loose ?? k.loose, level: lit === undefined ? undefined : lit ? c.gnd(o) || (c.v(o) ?? 0) < 0 ? 'L' : rail(o) !== undefined ? 'H' : undefined : rest.level, tie: lit ? to(o) : rest.tie, way: [...by.way, `${f.ref} (${f.value}, ${lit ? 'leitet' : 'sperrt'})`, ...(!lit && rest.ref ? [`${rest.ref} zieht nach ${rest.level === 'L' ? 'low' : 'high'}`] : [])], refs: [f.ref, ...by.refs, ...(!lit && rest.ref ? [rest.ref] : [])] }); continue
      }
      if (/^(Q|T)$/.test(kind)) {
        const by = (re: RegExp) => f.pads.find(p => p.net && re.test(role(f, p)))?.net, b = by(/^(B|BASE)$/), k = by(/^(C|COLLECTOR)$/), e = by(/^(E|EMITTER)$/); if (!b || !k || !e) { odd.push({ f, pin: r || `Pin ${pad.num}` }); continue }
        if (n === b) continue
        const lo = (m: number) => c.gnd(m) || (c.v(m) ?? 1) < 0, hi = (m: number) => rail(m) !== undefined
        // Folger: Ein NPN mit dem Kollektor an der Versorgung hebt nur, ein PNP nach Masse senkt nur. Die andere Richtung braucht einen Partner oder einen Widerstand
        if (n === e) { const up = pass(walk(b, f, depth + 1)), can: Level = hi(k) ? 'H' : lo(k) || k === own?.s ? 'L' : undefined, pair = at(n).some(q => q !== f && /^(Q|T)$/.test(prefix(q)) && !isFet(c, q)); if (!can) loose.push(`${f.ref}: Kollektor an ${c.name(k)}, Wirkung nicht verfolgt`); add({ ...up, level: up.level === can || pair || rest.level === up.level ? up.level : up.level && rest.level === 'Z' ? 'Z' : up.level === undefined ? undefined : rest.level, way: [...up.way, `${f.ref} (Folger)`], refs: [f.ref, ...up.refs] }) }
        else if (lo(e) || hi(e)) { const up = pass(walk(b, f, depth + 1)), on = up.level === 'Z' ? false : up.level ? up.level === (lo(e) ? 'H' : 'L') : undefined, need = Math.max(...resAt(n).map(q => Math.abs(c.v(q.to) ?? 0) / (q.ohm || 1)), 0), weak = on && up.ohm !== undefined && BETA * Math.abs((up.tie?.v ?? 0) - (c.v(e) ?? 0)) / up.ohm < need ? `Basisstrom von ${f.ref} über ${show(up.ohm, 'Ω')} reicht nicht sicher zum Durchschalten` : undefined; add({ ...up, ohm: undefined, loose: weak ?? up.loose, ...(on === false && rest.why ? { why: rest.why } : {}), level: on === undefined ? undefined : on ? lo(e) ? 'L' : 'H' : rest.level, tie: on ? to(e) : rest.tie, way: [...up.way, `${f.ref} (kehrt um)`], refs: [f.ref, ...up.refs] }) }
        else loose.push(`${f.ref}: Emitter an ${c.name(e)}, Wirkung nicht verfolgt`)
        continue
      }
      if (/^(SW|S|BTN|KEY|TA)$/.test(kind)) { if (!TACT.test(`${t} ${f.lib.toUpperCase()}`)) loose.push(`${f.ref} kann das Gate dauernd umschalten`); continue }
      if (/^(J|P|CN|X|CON|TB|USB)$/.test(kind)) { loose.push(`${f.ref} führt das Gate nach außen, was dort steuert, ist nicht zu sehen`); continue }
      if (!chipLike(c, f) && !isMcuName(f) && !espChip(f) && !r) { odd.push({ f, pin: `Pin ${pad.num}` }); continue }
      if (espChip(f) || isMcuName(f)) {
        if (!r || NOT_PORT.test(r)) { odd.push({ f, pin: r || `Pin ${pad.num}` }); continue }
        // Ohne Firmware zieht mancher Anschluss selbst. Fehlt ein äußerer Widerstand, legt er den Pegel fest; sonst muss sich der äußere gegen ihn durchsetzen
        const i = pinRest(f, r); if (i?.to && rest.level === 'Z') { add({ level: i.to, tie: i.to === 'L' ? low0(f) : supply(f), way: [`${f.ref} (${f.value}) ${r} zieht im Reset selbst nach ${i.to === 'L' ? 'low' : 'high'}`], refs: [f.ref], from: { f, what: 'mcu' }, src: [i.src], sure: isRead(i.src) }); continue }
        const up = supply(f).v ?? 3.3, base = rest.tie?.v ?? 0, against = rest.level === 'L' ? up : 0, u = i?.to ? i.to === 'H' ? up : 0 : against, span = i?.ohm ?? [WORST_OHM, Infinity] as const, volts = (own: number) => (base / rest.ohm! + u / own) / (1 / rest.ohm! + 1 / own)
        const drift: Drift | undefined = rest.level !== undefined && rest.level !== 'Z' && rest.ohm ? { worst: volts(span[0]), mild: volts(span[1]), rest: base, sure: !!i && isRead(i.src), why: i?.to ? `${rest.ref} (${show(rest.ohm, 'Ω')}) gegen den eigenen ${i.to === 'H' ? 'Pull-up' : 'Pull-down'} von ${f.ref} an ${r} (${show(span[0], 'Ω')} bis ${show(span[1], 'Ω')})` : i ? `${rest.ref} (${show(rest.ohm, 'Ω')}) gegen den Leckstrom von ${f.ref} an ${r}` : `ob ${r} an ${f.value} im Reset einen eigenen Pull-${u ? 'up' : 'down'} hat, ist nicht hinterlegt; ${rest.ref} (${show(rest.ohm, 'Ω')}) gegen 25 kΩ` } : undefined
        add({ level: rest.level, tie: rest.tie, push: supply(f), ohm: rest.ohm, drift, ...(rest.why ? { why: rest.why } : {}), way: [`${f.ref} (${f.value}) im Reset hochohmig${rest.ref ? `, ${rest.ref} zieht ${rest.level === 'L' ? 'nach low' : 'nach high'}` : ''}`], refs: [f.ref, ...(rest.ref ? [rest.ref] : [])], from: { f, what: 'mcu' }, src: i ? [i.src] : [], sure: true }); continue
      }
      if (!r || /^\d+$/.test(r)) { odd.push({ f, pin: `Pin ${pad.num}` }); continue }
      if (SINGLES.test(t) && !LOGIC.test(t)) { if (/IN|^[+-]|^V|GND/.test(r)) continue; return dead(`${f.ref} (${f.value}) schaltet nach seinen Eingängen, der Ruhepegel folgt nicht aus der Schaltung`) }
      if (CELL_GUARD.some(([re]) => re.test(t))) return dead(`${f.ref} (${f.value}) schaltet nach der Zellspannung`)
      const pwm = pwmRow(t); if (pwm && pwm.out.test(r.replace(/\s/g, ''))) { add({ level: pwm.rest, tie: pwm.rest === 'L' ? low0(f) : supply(f), way: [`${f.ref} (${f.value}) ${r}, in jeder Pause ${pwm.rest === 'L' ? 'low' : 'high'}`], refs: [f.ref], from: { f, what: 'pwm' }, src: [pwm.src], sure: isRead(pwm.src) }); continue }
      const lg = LOGIC.exec(t)
      if (lg) {
        if (!/^\d?N?Y\d?[A-D]?$|^O\d$|^OUT/.test(r)) { if (!/^\d?[A-D]\d?$|^IN|^I\d/.test(r)) odd.push({ f, pin: r }); continue }
        const k = r.replace(/[^\dA-D]/g, ''), dir: Flow | undefined = INVERTS.has(lg[1]) ? -1 : FOLLOWS.has(lg[1]) ? 1 : undefined, i = f.pads.find(p => p.net && isPin(p) && (clean(f, p) === `${k}A` || clean(f, p) === `A${k}` || !k && /^(A|IN)$/.test(clean(f, p)))); if (!dir || !i) return dead(`Verknüpfung in ${f.ref} (${f.value}) wird nicht verfolgt`)
        if (TRI.has(lg[1])) { const oe = f.pads.filter(p => isPin(p) && /OE|^[#/]?\d?G\d?$/.test(clean(f, p).replace(/^N(?=\d?(OE|G))/, ''))); if (lg[1] === '241' || !oe.length || !oe.every(p => lg[1] === '126' ? rail(p.net) !== undefined : c.gnd(p.net))) return dead(`${f.ref} (${f.value}): Freigabe der Ausgänge ist nicht fest beschaltet`) }
        const up = pass(walk(i.net, f, depth + 1)), out = dir < 0 ? flip(up.level) : up.level, level = OPEN_LOGIC.has(lg[1]) && out === 'H' ? rest.level : out; add({ ...up, level, tie: OPEN_LOGIC.has(lg[1]) && out === 'H' ? rest.tie : level === 'H' ? supply(f) : low0(f), way: [...up.way, `${f.ref} (${f.value}${dir < 0 ? ', invertiert' : ''})`], refs: [f.ref, ...up.refs] }); continue
      }
      // Gate-Treiber: Kanal am Ausgang, dazu der Eingang mit demselben Kanalzeichen
      const pin = r.replace(/\s/g, ''); if (BRIDGE_OUT.test(pin)) return dead(`Ruhepegel des Brückentreibers ${f.ref} (${f.value}) nicht hinterlegt`)
      if (!OUTS.test(pin) && !/^OUT[HL]?$/.test(pin)) { if (!LISTENS.test(pin)) odd.push({ f, pin: r }); continue }
      const k = /^OUT[HL]$/.test(pin) ? '' : chan(pin), ins = f.pads.filter(p => p.net && isPin(p) && INS.test(clean(f, p).replace(/\s/g, '')) && chan(clean(f, p).replace(/\s/g, '')) === k), row = driverRow(t)
      if (k === undefined || !ins.length) { odd.push({ f, pin: r }); continue }
      // Zwei Eingänge je Kanal: Der fest beschaltete muss freigeben, der andere steuert
      const fixed = (p: Pad): Level => c.gnd(p.net) ? 'L' : rail(p.net) !== undefined ? 'H' : undefined, minus = (p: Pad) => /[-#]$|^[#/]/.test(clean(f, p)), free = ins.filter(p => !fixed(p)), i = free.length === 1 ? free[0] : ins.length === 1 ? ins[0] : undefined; if (!i) return dead(`${f.ref} (${f.value}) schaltet nach mehreren Eingängen, der Ruhepegel folgt nicht aus der Schaltung`)
      const lock = ins.find(p => p !== i && fixed(p) !== (minus(p) ? 'L' : 'H')); if (lock) return dead(`${f.ref} (${f.value}) ist an ${clean(f, lock)} fest gesperrt beschaltet`)
      const name = clean(f, i), named: Flow | undefined = minus(i) ? -1 : /\+$/.test(name) ? 1 : undefined, flow = named ?? (row ? row.flow[/^[B2]$/.test(k) ? 1 : 0] : undefined)
      if (!flow) return dead(`Wirkungsrichtung von ${f.ref} (${f.value}) nicht hinterlegt`, f)
      // Freigabe in Ruhe auf Masse: Der Ausgang ist low, gleich was der Eingang sagt
      const off = f.pads.some(p => p.net && isPin(p) && /^EN_?[AB12]?$|^ENB?L?[AB]$/.test(clean(f, p)) && (c.gnd(p.net) || pulled([p.net]).level === 'L'))
      const up = pass(walk(i.net, f, depth + 1)), level: Level = off ? 'L' : up.level === 'Z' ? row?.idle ? 'L' : undefined : flow < 0 ? flip(up.level) : up.level
      add({ ...up, level, tie: level === 'H' ? supply(f) : low0(f), way: [...up.way, `${f.ref} (${f.value}, ${flow < 0 ? 'invertiert' : 'nicht invertierend'})`], refs: [f.ref, ...up.refs], src: [...up.src, ...(named || !row ? [] : [row.src])], sure: up.sure && (named !== undefined || isRead(row!.src)), ...(up.level === 'Z' && !row?.idle ? { why: `Eingang von ${f.ref} im Reset offen` } : {}) })
    }
    // Ein Teil, dessen Anschluss niemand deuten kann, treibt vielleicht: Dann entscheidet der Widerstand am Gate nichts
    const what = odd.length ? `Wirkungsrichtung von ${odd[0].f.ref} (${odd[0].f.value}, ${odd[0].pin}) nicht hinterlegt` : undefined
    if (what && found.every(q => q.from?.what === 'mcu')) return dead(what, odd[0].f)
    const note = loose[0] ?? what
    if (!found.length) return rest.level === 'L' || rest.level === 'H' ? { level: rest.level, tie: rest.tie, way: [`${rest.ref} zieht nach ${rest.level === 'L' ? 'low' : 'high'}`], refs: [rest.ref!], src: [], sure: true, loose: note, ohm: rest.ohm, from: { f: c.parts.find(f => f.ref === rest.ref)!, what: 'pull' } } : { level: rest.level, way: [], refs: [], why: note ?? rest.why ?? 'keine Ansteuerung gefunden', loose: note, src: [], sure: false }
    const lv = new Set(found.map(f => f.level)); if (lv.size > 1) return dead('mehrere Ansteuerungen mit verschiedenem Ruhepegel')
    // Hinter einer Diode wirkt ein Ausgang nur in eine Richtung: Ohne passenden Widerstand steht der Pegel nicht fest
    const best = found.find(f => f.level === undefined) ?? found.sort((a, b) => +(b.from?.what === 'pwm') - +(a.from?.what === 'pwm'))[0], half = found.every(q => q.far) && best.level !== rest.level ? 'Ansteuerung nur über eine Diode, die andere Richtung legt nichts fest' : undefined
    const { far: _far, ...out } = best; return { ...out, sure: found.every(q => q.sure), loose: half ?? note ?? found.map(q => q.loose).find(Boolean), units: [...new Set(found.flatMap(q => q.units ?? []))] }
  }
  return q => walk(q.g!, q.f, 0, q.s && q.ch ? { s: q.s, off: q.ch === 'N' ? 'L' : 'H' } : undefined)
}

/** Sind zwei Massen auf der Platine verbunden (0 Ω, Netzbrücke, Ferrit)? */
const joined = (c: ValueCtx['limits'], a: number, b: number) => c.on(a).some(q => /^(R|NT|FB|JP|L)$/.test(prefix(q.f)) && c.far(q.f, a).includes(b) && (prefix(q.f) !== 'R' || (ohmOf(q.f) ?? 1e9) <= 1))
const TOPIC = 'Pegel am Gate in Pause und Reset'
const upper = (b: Leg, q: Switch) => b.hi.some(o => o.id === q.id), lower = (b: Leg, q: Switch) => b.lo.some(o => o.id === q.id)
/** Halbbrücken, die wirklich zwischen Versorgung und Masse liegen. Zwei Schalter in Reihe unter einer Last sehen gleich aus, schließen aber nichts kurz; ist die Spannung oben nicht bekannt, bleibt es offen (dim) */
function solid(x: ValueCtx): { real: Leg[]; dim: Leg[] } {
  const { limits: c } = x, { isC, at } = tools(c), all = legsOf(c).filter(b => low(c, b.bot)), store = (n: number) => at(n).some(f => isC(f) && c.far(f, n).some(c.gnd) && (faradOf(f) ?? 0) >= 1e-6)
  /** Zwischen einer bekannten Schiene und diesem Netz sitzt eine Last: Dann ist es nicht die Versorgung */
  const behind = (n: number) => at(n).some(f => !isFet(c, f) && /^(J|P|CN|TB|M|K|RL|L|R|LED|D|X|CON|T|TR)$/.test(prefix(f)) && c.nets(f).length === 2 && c.far(f, n).some(m => (c.v(m) ?? 0) > 0))
  const fed = (n: number) => (c.near(n) ?? 0) > 0 && !c.sw(n) || !behind(n) && (store(n) || new Set(all.filter(b => b.top === n).map(b => b.mid)).size > 1)
  return { real: all.filter(b => fed(b.top)), dim: all.filter(b => !fed(b.top)) }
}
/** Schaltet dieser Transistor eine Spule oder einen Übertrager zwischen Schiene und Masse? hard: Dauernd eingeschaltet ist das ein Kurzschluss */
function winding(x: ValueCtx, q: Switch): { f: Footprint; hard: boolean } | undefined {
  const { limits: c } = x, { at, rail } = tools(c), d = q.d!, s = q.s!, [n, end] = low(c, s) && !low(c, d) ? [d, true] : rail(d) !== undefined || rail(s) !== undefined ? [rail(d) !== undefined ? s : d, false] : [0, false]; if (!n) return undefined
  const f = at(n).find(f => /^(L|T|TR|XF)$/.test(prefix(f)) && !isFet(c, f) && c.nets(f).some(m => m !== n && (end ? rail(m) !== undefined || c.nets(f).length > 2 : true)))
  // Ein Schalter in der Zuleitung vor einem Filter darf dauernd leiten; ein Schaltknoten mit Freilaufdiode nach Masse nicht
  return f && { f, hard: end || rail(n) === undefined && (c.sw(n) || at(n).some(o => /^D$/.test(prefix(o)) && !/TVS|SM[ABCF]J|ESD|ZENER|BZ/i.test(`${o.value} ${o.lib}`) && c.far(o, n).some(c.gnd))) }
}

export const driveRules = overBridges(judged([{ what: TOPIC, rules: ['gate-rest'], of: gates }], x => {
  const { limits: c, add, open, prove } = x, trace = tracer(x), all = switchesOf(c), { at, rail } = tools(c)
  for (const g of gates(x)) if (!all.some(q => q.id === (g.id ?? g.ref))) open.push({ what: TOPIC, why: 'Art des Transistors nicht erkannt', ref: g.ref })
  const memo = new Map<string, Trace>(), stage = all.filter((q): q is Switch & { g: number; d: number; s: number } => {
    if (q.g && q.d && q.s && q.d !== q.s) return true
    prove({ ref: q.f.ref, id: q.id }, [[false, 'Gate, Drain und Source nicht zu erkennen (Pinnamen)']]); return false
  }).map(q => { const k = `${q.g}|${q.s}|${q.ch}`, t = memo.get(k) ?? trace(q); memo.set(k, t); let r: ReturnType<typeof conducts> = q.ch ? conducts(c, q.f, q.ch, q.s, t.level, t.tie) : {}
    // Der Widerstand sperrt, aber der Controller zieht im Reset dagegen
    let pulled = false; if (q.ch && t.drift) { const w = holds(c, q.f, q.ch, q.s, t.drift, r); if (r.on === false && w.on !== false || r.on && !w.on) { pulled = !!w.on; r = w } }
    // Gate und Source an verschiedenen Massen, die auf der Platine nichts verbindet
    if (r.on === false && c.gnd(q.s) && t.tie?.n && t.tie.n !== q.s && c.gnd(t.tie.n) && !joined(c, q.s, t.tie.n)) r = { why: `Gate ruht an ${c.name(t.tie.n)}, die Source liegt an ${c.name(q.s)}; zwischen beiden Massen ist keine Verbindung zu sehen` }
    // Hängt der Controller direkt am Gate, muss sein eigener High-Pegel den P-Kanal ebenfalls sperren; als Open-Drain-Ausgang überlässt er das dem Widerstand
    if (q.ch === 'P' && r.on === false && t.from?.what === 'mcu' && t.refs[0] === t.from.f.ref && t.push?.v !== undefined) { const w = conducts(c, q.f, 'P', q.s, 'H', t.push); if (w.on !== false) r = { why: `sperrt im Reset; im Betrieb hebt ${t.from.f.ref} das Gate nur auf ${show(t.push.v, 'V')}, an der Source liegen ${show(c.near(q.s) ?? 0, 'V')}. Das geht nur mit einem spannungsfesten Open-Drain-Ausgang` } }
    return { ...q, t: r.volts ? { ...t, way: [...t.way, r.volts] } : t, on: r.on, why: r.why, /** der High-Pegel reicht nicht bis an die Source */ short: !pulled && !!r.volts && q.ch === 'P', /** nur der interne Widerstand des Controllers schaltet ihn ein */ pulled } })
  type Stage = typeof stage[number]
  const told = new Set<string>(), names = (l: Stage[]) => [...new Set(l.map(q => q.f.ref))], title = (l: Stage[]) => names(l).slice(0, 6).map(r => l.filter(q => q.f.ref === r).length > 1 ? `beide Transistoren in ${r}` : r).join(', ') + (names(l).length > 6 ? ` und ${names(l).length - 6} weitere` : ''), safe = (q: Stage) => q.t.sure && q.sure && !q.guess && !q.t.loose
  // Transistoren, die selbst Teil einer Ansteuerung sind, schalten keine Last
  const inner = new Set(stage.flatMap(q => q.t.units ?? [])), { real: bridges, dim } = solid(x)
  // ---------------------------------------------------------------- PWM-Controller: In der Pause muss jeder Schalter sperren
  const bad = stage.filter(q => q.on && q.t.from?.what === 'pwm' && !inner.has(q.id))
  const groups = new Map<string, Stage[]>(); for (const q of bad) { const k = q.t.refs[0]; (groups.get(k) ?? groups.set(k, []).get(k)!).push(q) }
  for (const [ref, l] of groups) {
    const shorted = bridges.some(b => l.some(q => upper(b, q)) && l.some(q => lower(b, q))), coil = l.map(q => winding(x, q)?.f).find(Boolean), legs = new Set(l.map(q => q.d)).size > 1 && new Set(l.map(q => q.s)).size === 1, straight = l[0].t.refs.length < 2
    // Der untere Schalter eines Abwärtswandlers darf in der Pause leiten, solange der obere sperrt
    if (!shorted && l.every(q => bridges.some(b => lower(b, q) && stage.some(o => upper(b, o) && o.on === false)))) continue
    const t = l[0].t; l.forEach(q => told.add(q.id))
    add(l.every(safe) ? 'error' : 'warn', 'gate-rest', `${ref}: ${title(l)} ${l.length > 1 ? 'leiten' : 'leitet'} in jeder Schaltpause`, `Weg vom Controller zum Gate: ${t.way.join(' → ')} → ${l[0].f.ref} (${l[0].ch}-Kanal). Damit ${l.length > 1 ? 'leiten die Transistoren' : 'leitet der Transistor'}, solange der Controller nichts ausgibt: in jeder Pause, beim Anlauf und nach einer Abschaltung.${shorted ? ' Oberer und unterer Transistor leiten zugleich, das schließt die Versorgung kurz.' : legs ? ` ${[...new Set(l.map(q => c.name(q.d)))].join(' und ')} sind dann zugleich eingeschaltet. An einem Übertrager heben sich beide Wicklungshälften auf, er wirkt als Kurzschluss.` : coil ? ` ${coil.ref} liegt dann dauernd an der Versorgung und geht in die Sättigung.` : ''} ${straight ? `Zwischen ${ref} und dem Gate fehlt eine Umkehr: einen invertierenden Treiber einsetzen${l[0].ch === 'P' ? ' oder einen N-Kanal-Transistor auf der Masseseite schalten' : ' oder die Ausführung des Controllers mit der anderen Ausgangslage'}.` : 'Einen Treiber mit der anderen Wirkungsrichtung einsetzen (gleiche Reihe, andere Endziffer) oder die Umkehr entfernen.'}`, [...new Set(t.src)].join('; '), [...new Set([ref, ...names(l), ...t.refs])])
  }
  // ---------------------------------------------------------------- Halbbrücke am Controller mit Firmware: im Reset dürfen nicht beide leiten
  for (const b of bridges) {
    const hi = stage.find(q => upper(b, q) && q.on), lo = stage.find(q => lower(b, q) && q.on); if (!hi || !lo || told.has(hi.id)) continue
    add(safe(hi) && safe(lo) ? 'error' : 'warn', 'gate-rest', `${hi.f === lo.f ? `Beide Transistoren in ${hi.f.ref} leiten` : `${hi.f.ref} und ${lo.f.ref} leiten beide`}, solange der Controller im Reset ist`, `Gate von ${hi.id}${b.mixed ? ' (P-Kanal)' : ''}: ${hi.t.way.join(' → ')}. Gate von ${lo.id}: ${lo.t.way.join(' → ')}. Beide Transistoren der Brücke an ${c.name(b.mid)} sind damit eingeschaltet und schließen ${c.name(b.top)} kurz. Ruhepegel an einem der Gates umkehren.`, [...new Set([...hi.t.src, ...lo.t.src])].join('; ') || 'Ausgänge eines Controllers sind im Reset hochohmig; dann entscheiden die Widerstände', [...new Set([hi.f.ref, lo.f.ref, ...hi.t.refs, ...lo.t.refs])]); told.add(hi.id).add(lo.id)
  }
  // Dieselbe Anordnung ohne bekannte Spannung oben: Brücke oder zwei Schalter in Reihe unter einer Last
  for (const b of dim) { const l = stage.filter(q => q.on && (upper(b, q) || lower(b, q))); if (l.some(q => upper(b, q)) && l.some(q => lower(b, q))) l.forEach(q => open.push({ what: TOPIC, why: `Spannung an ${c.name(b.top)} nicht bekannt; ist das die Versorgung einer Brücke, schließen beide Transistoren sie im Reset kurz`, ref: q.f.ref, id: q.id })) }
  // ---------------------------------------------------------------- Parallele Transistoren mit entgegengesetzter Ansteuerung
  for (const q of stage) for (const o of stage) if (q.id < o.id && q.d === o.d && q.s === o.s && q.g !== o.g && q.ch === o.ch && q.on !== undefined && o.on !== undefined && q.on !== o.on && q.t.from?.f === o.t.from?.f) add('warn', 'gate-rest', `${q.id} und ${o.id} liegen parallel, werden aber gegensinnig angesteuert`, `${q.id}: ${q.t.way.join(' → ')}. ${o.id}: ${o.t.way.join(' → ')}. Parallele Transistoren müssen gemeinsam schalten.`, 'Plausibilität der Ansteuerung', [q.f.ref, o.f.ref])
  // ---------------------------------------------------------------- P-Kanal, dessen Gate nie bis an die Source kommt: Er sperrt auch im Betrieb nicht
  const stay = stage.filter(q => q.on && q.short && !told.has(q.id) && !inner.has(q.id) && q.t.from?.what !== 'pull')
  for (const q of stay) { told.add(q.id); add('warn', 'gate-rest', `${q.f.ref} (${q.f.value}): P-Kanal sperrt nicht, ${q.t.way[q.t.way.length - 1]}`, `${q.t.way.slice(0, -1).join(' → ')}. Ein P-Kanal sperrt erst, wenn sein Gate bis auf wenige Zehntel Volt an die Source kommt. Hier bleibt auch bei „high" so viel Spannung stehen, dass er leitet: ${c.name(q.d)} ist dauernd eingeschaltet. Das Gate mit einem Widerstand an ${c.name(q.s)} ziehen und mit einem N-Kanal- oder NPN-Transistor nach Masse schalten.`, 'Gate-Source-Spannung aus den Netzspannungen; größte Schwellspannung des Typs, ohne Datenblattwert 4 V (Richtwert)', [...new Set([q.f.ref, ...q.t.refs])]) }
  // ---------------------------------------------------------------- Der Ableitwiderstand ist da, verliert aber gegen den Pull-up im Controller
  for (const q of stage.filter(q => q.pulled && !told.has(q.id) && !inner.has(q.id))) { told.add(q.id); add('warn', 'gate-rest', `${q.f.ref}: schaltet im Reset ein, ${q.t.refs[1] ?? 'der Widerstand am Gate'} ist zu schwach gegen den internen Widerstand von ${q.t.from!.f.ref}`, `${q.t.way.join(' → ')}. Solange keine Firmware läuft, also bei jedem Einschalten und beim Programmieren, ist die Last eingeschaltet. Den Widerstand am Gate verkleinern (4,7 kΩ genügen meist) oder einen Anschluss ohne eigenen Widerstand nehmen.`, [...q.t.src, 'Spannungsteiler aus äußerem und internem Widerstand; größte Schwelle des Typs'].join('; '), [...new Set([q.f.ref, ...q.t.refs])]) }
  // ---------------------------------------------------------------- Dauernd eingeschaltet, weil nur ein Widerstand das Gate festlegt: an einer Spule ein Kurzschluss
  const fixed = stage.filter(q => q.on && (!q.t.from || q.t.from.what === 'pull') && !q.t.loose && !told.has(q.id) && !inner.has(q.id) && winding(x, q)?.hard)
  for (const q of fixed) { told.add(q.id); const w = winding(x, q)!; add('warn', 'gate-rest', `${q.f.ref}: ${w.f.ref} liegt dauernd an der Versorgung, solange niemand ${q.f.ref} abschaltet`, `${q.f.ref} (${q.ch}-Kanal): ${q.t.way.join(' → ')}. Ein Schalter an einer Spule muss sperren, solange ihn niemand steuert: Der Strom steigt sonst, bis nur noch die Drahtwiderstände ihn begrenzen. Ruhepegel am Gate umkehren.`, 'Pegel am Gate aus den Widerständen', [...new Set([q.f.ref, w.f.ref, ...q.t.refs])]) }
  // ---------------------------------------------------------------- Schon im Reset eingeschaltet: an einer Spule ein Kurzschluss, an anderen Lasten zur Kenntnis. Der untere Schalter einer Brücke darf leiten, solange der obere sperrt
  const partners = (q: Stage) => [...bridges, ...dim].filter(b => lower(b, q)).flatMap(b => stage.filter(o => upper(b, o))), early = stage.filter(q => q.on && q.t.from?.what === 'mcu' && !told.has(q.id) && !inner.has(q.id) && !bridges.some(b => lower(b, q))), hz = 'Ausgänge eines Controllers sind im Reset hochohmig; dann entscheiden die Widerstände', srcOf = (l: Stage[]) => [...new Set([hz, ...l.flatMap(q => q.t.src)])].join('; ')
  const short = early.filter(q => winding(x, q)?.hard), rest = early.filter(q => !short.includes(q))
  if (short.length) add('warn', 'gate-rest', `${title(short)}: ${winding(x, short[0])!.f.ref} liegt dauernd an der Versorgung, solange der Controller im Reset ist`, `${short.slice(0, 6).map(q => `${q.f.ref} (${q.ch}-Kanal): ${q.t.way.join(' → ')}`).join('. ')}. Ein Schalter an einer Spule muss sperren, solange ihn niemand steuert: Der Strom steigt sonst, bis nur noch die Drahtwiderstände ihn begrenzen. Ruhepegel am Gate umkehren.`, srcOf(short), [...new Set(short.flatMap(q => [q.f.ref, winding(x, q)!.f.ref, ...q.t.refs]))])
  if (rest.length) add('info', 'gate-rest', `${title(rest)}: schon eingeschaltet, solange der Controller im Reset ist`, `${rest.slice(0, 6).map(q => `${q.f.ref}: ${q.t.way.join(' → ')}`).join('. ')}. Für eine Versorgung, die von allein da sein soll, ist das richtig. Für Motoren, Heizungen und Ventile gehört der Ruhepegel umgekehrt.`, srcOf(rest), names(rest))
  // ---------------------------------------------------------------- Nachweis je Schalter
  for (const q of stage) {
    if (told.has(q.id) || early.includes(q)) continue
    const s = { ref: q.f.ref, id: q.id }, unclear = q.why ?? (q.t.stuck ? `${q.t.why}: im Datenblatt nachsehen, ob der Ausgang dem Eingang folgt oder umgekehrt steht` : q.t.why ?? 'Ruhepegel nicht festgelegt')
    // Ein Schalter in der Ansteuerung ist geprüft, wenn der Pegel dahinter feststeht
    if (inner.has(q.id)) { const users = stage.filter(o => o.t.units?.includes(q.id)); prove(s, [[users.every(o => o.on !== undefined), users.find(o => o.on === undefined)?.why ?? users.find(o => o.on === undefined)?.t.why ?? unclear], [users.every(o => safe(o)), `gehört zur Ansteuerung von ${title(users)}, die nicht sicher erkannt ist`]]); continue }
    const coil = [q.d, q.s].filter(n => !c.gnd(n)).flatMap(at).find(f => /^(L|T|TR|XF)$/.test(prefix(f)) && !isFet(c, f)), mates = partners(q), way = [...new Set(q.t.refs)].slice(0, 3).join(', ')
    prove(s, [
      [q.ch, 'Kanalart nicht bekannt'], [q.on !== undefined, unclear], [!q.t.loose, q.t.loose ?? ''],
      [q.sure, 'Belegung von Gate, Drain und Source nur nach der Bauform angenommen'], [!q.guess, 'Kanalart im Doppelgehäuse nur aus der Beschaltung geschlossen'],
      [q.t.sure, `${q.on ? 'leitet' : 'sperrt'} rechnerisch, der Weg über ${way} ist aber ${UNREAD}`],
      [!q.on || !q.short, `leitet dauernd, aber nicht voll: ${q.t.way[q.t.way.length - 1] ?? ''}`],
      // Leitet er dauernd und hängt eine Spule daran, darf nur ein Filter zwischen zwei bekannten Schienen dort sitzen
      [!q.on || !coil || rail(q.d) !== undefined && rail(q.s) !== undefined, `leitet dauernd, ${coil?.ref} hängt daran; ob das ein Filter ist oder die Spule in die Sättigung geht, steht nicht fest`],
      // Eingeschaltet durch einen Widerstand allein, ohne dass etwas steuert (Verpolschutz): gewollt. Untere Schalter nur, wenn der obere nachweislich sperrt
      [!q.on || !mates.length || mates.every(o => o.on === false && safe(o)), `leitet in Ruhe; ob ${title(mates)} darüber dann sperrt, steht nicht fest`]
    ])
  }
}))

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const DRIVE_INFO: Record<string, [checked: string, limit: string]> = {
  'gate-rest': ['Pegel am Gate in der Schaltpause, bei Abschaltung und im Reset, vom Controller über Treiber, Optokoppler und Transistorstufen verfolgt; unbekannte Treiber stehen unter „nicht geprüft“', 'Schalter an Spulen und Übertragern sperren, in einer Brücke höchstens einer']
}
