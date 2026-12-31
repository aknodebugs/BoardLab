// Wirkungsrichtung vom Steuerausgang bis zum Schalttransistor: Welcher Pegel steht in der Pause, bei Abschaltung oder im Reset am Gate, und welche
// Transistoren leiten dann? Verfolgt wird das Netz rückwärts über Widerstände, Dioden, Gate-Treiber, Logik und Transistorstufen bis zum Controller.
// Ein Urteil gibt es nur, wenn jede Stufe des Wegs bekannt ist; sonst steht der Punkt mit dem Grund in „nicht geprüft".
import { isPin, type Footprint, type Pad } from '../model'
import { driverRow, pwmRow, type Flow } from '../parts/stageParts'
import { espChip, isMcuName } from '../parts/mcuPins'
import { gelesen, isRead, UNREAD } from '../parts/origin'
import { mosGate } from '../sim/models'
import { fetChannel, fetNets, isFet, prefix, show } from './derating'
import { SINGLES } from './channels'
import { judged } from './outcome'
import { isShunt } from './shunts'
import { bridgesOf, type Bridge } from './stageRules'
import { CELL_GUARD, tools, type ValueCtx } from './valueRules'
import { faradOf } from '../parts/resolve'

/** L und H: fester Pegel; Z: niemand treibt und kein Widerstand legt den Pegel fest; undefined: nicht zu erkennen */
export type Level = 'L' | 'H' | 'Z' | undefined
export interface Trace { level: Level; /** Stufen vom Gate zurück zum Steuerausgang, z. B. „U2 (UCC27523D, invertiert)" */ way: string[]; refs: string[]; /** Bauteil am Anfang der Kette und warum es ruht */ from?: { f: Footprint; what: 'pwm' | 'mcu' | 'pull' }; /** warum es nicht weitergeht */ why?: string; /** Bauteil, dessen Wirkungsrichtung fehlt */ stuck?: Footprint; src: string[]; /** alle Stufen im Datenblatt nachgelesen */ sure: boolean; /** Netz und Spannung (V), auf denen dieser Pegel liegt: 3,3 V sind für einen P-Kanal an 12 V kein „high" */ tie?: Tie; /** High-Pegel, den der Controller im Betrieb ausgibt */ push?: Tie }
interface Tie { n?: number; v?: number }
/** Widerstand, der noch als Reihenwiderstand der Ansteuerung zählt; darüber legt er nur den Ruhepegel fest (Richtwert) */
const SERIES = 1000
const LOGIC = /(?<![A-Z0-9])(?:SN|CD|MC|NC7S?|M)?74[A-Z]{1,5}(?:[1-4]G)?(\d{2,4})/
const INVERTS = new Set(['04', '05', '06', '14', '19', '240', '540']), FOLLOWS = new Set(['07', '17', '34', '125', '126', '241', '244', '541'])
const flip = (l: Level): Level => l === 'L' ? 'H' : l === 'H' ? 'L' : l

/** Anschlüsse eines Bausteins, die ein Gate nur beobachten oder versorgen. Jeder andere unbekannte Anschluss kann treiben */
const LISTENS = /^(#?IN|EN|SD$|SHDN|FB|COMP|I?SENSE|CS|IS|V(CC|DD|SS|EE|IN|REF|S|B)|P?GND|COM$|ADC|AIN|PG|N?FAULT|N?FLT|NC$|EP$|VDS|DESAT|SNS|UVLO|OVP)/
/** Anschlüsse der Programmierschnittstelle am STM32 haben im Reset einen eigenen Widerstand von etwa 40 kΩ: PA13 nach oben, PA14 nach unten, bei Typen mit JTAG auch PA15 und PB4 nach oben */
const SWD = 'PA13 mit Pull-up, PA14 mit Pull-down', JTAG = 'PA13, PA15 und PB4 mit Pull-up, PA14 mit Pull-down', day = '2026-12-31'
const DEBUG: { re: RegExp; jtag: boolean; src: string }[] = [
  { re: /STM32G4/, jtag: true, src: gelesen('ST DS12589 Rev 6', `S. 60, Fußnote zur Pinliste: im Reset ${JTAG}`, day) }, { re: /STM32L4/, jtag: true, src: gelesen('ST DS11451 Rev 4', `S. 54, Fußnote zur Pinliste: im Reset ${JTAG}`, day) },
  { re: /STM32F10/, jtag: true, src: gelesen('ST AN2586 Rev 8', `Kap. 5.3.3: im Reset ${JTAG}`, day) }, { re: /STM32G0/, jtag: false, src: gelesen('ST DS12992 Rev 4', `S. 39, Fußnote zur Pinliste: im Reset ${SWD}`, day) },
  { re: /STM32F0/, jtag: false, src: gelesen('ST DS9773 Rev 5', `S. 33, Fußnote zur Pinliste: im Reset ${SWD}`, day) }, { re: /STM32/, jtag: true, src: `STM32 im Reset: ${JTAG}: ${UNREAD}` }
]
const debugPull = (t: string, r: string): { level: 'L' | 'H'; src: string } | undefined => { const d = DEBUG.find(q => q.re.test(t)); if (!d) return undefined; return /^PA14(?!\d)/.test(r) ? { level: 'L', src: d.src } : /^PA13(?!\d)/.test(r) || d.jtag && /^(PA15|PB4)(?!\d)/.test(r) ? { level: 'H', src: d.src } : undefined }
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

/** Kanalzeichen eines Anschlusses: OUTA, 1OUT, OUT_B, INB+ → A, 1, B; ohne Zeichen '' */
const chan = (r: string) => { const t = r.replace(/OUTPUT|INPUT|OUT|IN|NON|INV|[+\-#/\\_.]/g, ''); return /^[A-D1-6]$/.test(t) ? t : t === '' || t === 'H' || t === 'L' || t === 'V' ? t === 'V' ? '' : t : undefined }
const OUTS = /^(V?OUT(PUT)?_?[A-DHL1-4]?|[A-D1-4]_?OUT|O[AB12])$/, INS = /^(IN(PUT)?_?[A-DHL1-4]?[+\-#]?|[#/N]?IN_?[A-D1-4]?[+\-#]?|[A-D1-4]_?IN[+\-#]?|I[AB12])$/
/** Ausgänge der Halbbrückentreiber: Was sie in der Pause tun, hängt an Eingängen, Freigabe und Totzeitlogik des Bausteins */
const BRIDGE_OUT = /^(H[OIG]|LO|LG|[HL]O_?[A-C1-3]|G[HL]_?[A-C1-3]|[HL]GATE\d?|DR[HL]\d?|TG\d?|BG\d?|[UL]GATE\d?|DRV[HL]\d?)$/

export function tracer(x: Pick<ValueCtx, 'limits'>): (gate: number, self: Footprint) => Trace {
  const c = x.limits, { text, role, isR, at, resAt, rail } = tools(c), clean = (f: Footprint, p: Pad) => role(f, p).toUpperCase().replace(/^N(?=IN\b)/, '#')
  const dead = (why: string, stuck?: Footprint): Trace => ({ level: undefined, way: [], refs: [], why, stuck, src: [], sure: false })
  /** Pegel, den die Widerstände allein festlegen: zur Masse oder einer negativen Schiene L, zur Schiene H; gegeneinander nicht zu entscheiden */
  const low0: Tie = { v: 0 }, to = (n: number): Tie => ({ n, v: c.gnd(n) ? 0 : c.v(n) })
  /** High-Pegel eines Bausteins liegt auf seiner Versorgung; hat er mehrere, ist es die höchste, außer die Source hängt an einer davon */
  const supply = (f: Footprint): Tie => { const l = [...new Set(f.pads.filter(p => p.net && isPin(p) && /^(P?VCC|D?VDD|AVDD|VDDIO|VS|VIN|VM|V\+|VCCB|3V3)[A-Z\d_]*$/.test(role(f, p)) && rail(p.net) !== undefined).map(p => p.net))].sort((a, b) => c.v(b)! - c.v(a)!); return l.length ? to(l[0]) : {} }
  const pulled = (nets: number[]): { level: Level; ref?: string; tie?: Tie } => {
    const l = nets.flatMap(n => resAt(n).filter(r => !nets.includes(r.to))).flatMap(r => c.gnd(r.to) || (c.v(r.to) ?? 0) < 0 ? [{ l: 'L' as Level, r }] : rail(r.to) !== undefined ? [{ l: 'H' as Level, r }] : []), s = [...new Set(l.map(q => q.l))]
    return s.length === 1 ? { level: s[0], ref: l[0].r.f.ref, tie: to(l[0].r.to) } : { level: s.length ? undefined : 'Z' }
  }
  const walk = (net: number, self: Footprint, depth: number): Trace => {
    if (depth > 6) return dead('Kette zu lang')
    if (c.gnd(net) || (c.v(net) ?? 0) < 0 && !c.sw(net)) return { level: 'L', way: [`fest an ${c.name(net)}`], refs: [], src: [], sure: true, tie: to(net) }
    if (rail(net) !== undefined) return { level: 'H', way: [`fest an ${c.name(net)}`], refs: [], src: [], sure: true, tie: to(net) }
    // Netz samt allem hinter kleinen Widerständen und Dioden
    const nets = [net]; for (const n of nets) for (const f of at(n)) if (f !== self && c.nets(f).length === 2 && (isR(f) && (resAt(n).find(r => r.f === f)?.ohm ?? 1e9) <= SERIES || /^(FB|JP|SJ|NT)$/.test(prefix(f)) || /^(D|ZD)$/.test(prefix(f)))) { const m = c.far(f, n)[0]; if (!c.gnd(m) && rail(m) === undefined && (c.v(m) ?? 0) >= 0 && !nets.includes(m) && nets.length < 12) nets.push(m) }
    const found: Trace[] = [], odd: { f: Footprint; pin: string }[] = []
    for (const n of nets) for (const { f, pad } of c.on(n)) {
      if (f === self || f.dnp) continue
      const t = text(f), r = clean(f, pad)
      if (isFet(c, f)) {
        const q = fetNets(c, f), ch = fetChannel(c, f); if (q.d !== n || !q.g || !q.s || q.g === n) continue
        if (!ch) return dead(`Kanalart von ${f.ref} nicht bekannt`)
        // Der Schalttransistor selbst (Drain an der Last) gehört nicht zur Ansteuerung
        const up = walk(q.g, f, depth + 1), hit = conducts(c, f, ch, q.s, up.level, up.tie), on = hit.on, p = pulled(nets), side: Level = c.gnd(q.s) ? 'L' : rail(q.s) !== undefined ? 'H' : undefined
        found.push({ ...up, ...(hit.why ? { why: `${f.ref}: ${hit.why}` } : {}), level: on === undefined ? undefined : on ? side : p.level, tie: on ? to(q.s) : p.tie, way: [...up.way, `${f.ref}`], refs: [f.ref, ...up.refs] }); continue
      }
      // Optokoppler: Leuchtet die LED, liegt der Ausgang auf dem Potenzial seiner anderen Seite; sonst entscheiden die Widerstände
      const leg = (re: RegExp) => f.pads.find(p => p.net && isPin(p) && re.test(role(f, p)))?.net, oa = leg(/^(A|AN|ANODE|LED\+)$/), ok = leg(/^(K|CATHODE|KATHODE|LED-)$/), oc = leg(/^(C|COLLECTOR|KOLLEKTOR)$/), oe = leg(/^(E|EMITTER)$/)
      if (oa && ok && oc && oe && f.pads.filter(isPin).length <= 6) {
        if (n !== oc && n !== oe) continue
        const a = walk(oa, f, depth + 1), k = walk(ok, f, depth + 1), lit = a.level === 'H' && k.level === 'L' ? true : a.level === 'L' || a.level === 'Z' || k.level === 'H' || k.level === 'Z' ? false : undefined, o = n === oc ? oe : oc, by = a.from ? a : k
        const p = pulled(nets); found.push({ ...by, level: lit === undefined ? undefined : lit ? c.gnd(o) || (c.v(o) ?? 0) < 0 ? 'L' : rail(o) !== undefined ? 'H' : undefined : p.level, tie: lit ? to(o) : p.tie, way: [...by.way, `${f.ref} (${f.value}, ${lit ? 'leitet' : 'sperrt'})`, ...(!lit && p.ref ? [`${p.ref} zieht nach ${p.level === 'L' ? 'low' : 'high'}`] : [])], refs: [f.ref, ...by.refs, ...(!lit && p.ref ? [p.ref] : [])] }); continue
      }
      if (/^(Q|T)$/.test(prefix(f)) && [...c.roles(f).values()].some(v => /^(B|BASE)$/.test(v))) {
        const by = (re: RegExp) => f.pads.find(p => p.net && re.test(role(f, p)))?.net, b = by(/^(B|BASE)$/), k = by(/^(C|COLLECTOR)$/), e = by(/^(E|EMITTER)$/); if (!b || !k || !e || n === b) continue
        const low = c.gnd(e) || (c.v(e) ?? 1) < 0, high = rail(e) !== undefined
        if (n === e) { const up = walk(b, f, depth + 1); found.push({ ...up, way: [...up.way, `${f.ref} (Folger)`], refs: [f.ref, ...up.refs] }) }
        else if (n === k && (low || high)) { const up = walk(b, f, depth + 1), on = up.level === 'Z' ? false : up.level ? up.level === (low ? 'H' : 'L') : undefined, p = pulled(nets); found.push({ ...up, level: on === undefined ? undefined : on ? low ? 'L' : 'H' : p.level, tie: on ? to(e) : p.tie, way: [...up.way, `${f.ref} (kehrt um)`], refs: [f.ref, ...up.refs] }) }
        continue
      }
      if (!c.isIC(f)) { if (/^(Q|T|TR|OK)$/.test(prefix(f))) odd.push({ f, pin: r }); continue }
      if (!r || /^\d+$/.test(r)) { odd.push({ f, pin: `Pin ${pad.num}` }); continue }
      if (SINGLES.test(t) && !LOGIC.test(t)) { if (/OUT|^O\d|^[1-4]$/.test(r)) return dead(`${f.ref} (${f.value}) schaltet nach seinen Eingängen, der Ruhepegel folgt nicht aus der Schaltung`); continue }
      if (CELL_GUARD.some(([re]) => re.test(t))) return dead(`${f.ref} (${f.value}) schaltet nach der Zellspannung`)
      const pwm = pwmRow(t); if (pwm) { if (pwm.out.test(r.replace(/\s/g, ''))) found.push({ level: pwm.rest, tie: pwm.rest === 'L' ? low0 : supply(f), way: [`${f.ref} (${f.value}) ${r}, in jeder Pause ${pwm.rest === 'L' ? 'low' : 'high'}`], refs: [f.ref], from: { f, what: 'pwm' }, src: [pwm.src], sure: isRead(pwm.src) }); continue }
      if (espChip(f) || isMcuName(f)) {
        const p = pulled(nets), i = p.level === 'Z' ? debugPull(t, r) : undefined
        if (i) { found.push({ level: i.level, tie: i.level === 'L' ? low0 : supply(f), way: [`${f.ref} (${f.value}) ${r} zieht im Reset selbst nach ${i.level === 'L' ? 'low' : 'high'}`], refs: [f.ref], from: { f, what: 'mcu' }, src: [i.src], sure: isRead(i.src) }); continue }
        found.push({ level: p.level, tie: p.tie, push: supply(f), way: [`${f.ref} (${f.value}) im Reset hochohmig${p.ref ? `, ${p.ref} zieht ${p.level === 'L' ? 'nach low' : 'nach high'}` : ''}`], refs: [f.ref, ...(p.ref ? [p.ref] : [])], from: { f, what: 'mcu' }, src: [], sure: true }); continue
      }
      const lg = LOGIC.exec(t)
      if (lg) {
        if (!/^\d?N?Y\d?[A-D]?$|^O\d$|^OUT/.test(r)) continue
        const k = r.replace(/[^\dA-D]/g, ''), dir: Flow | undefined = INVERTS.has(lg[1]) ? -1 : FOLLOWS.has(lg[1]) ? 1 : undefined, i = f.pads.find(p => p.net && isPin(p) && (clean(f, p) === `${k}A` || clean(f, p) === `A${k}` || !k && /^(A|IN)$/.test(clean(f, p)))); if (!dir || !i) return dead(`Verknüpfung in ${f.ref} (${f.value}) wird nicht verfolgt`)
        const up = walk(i.net, f, depth + 1), level = dir < 0 ? flip(up.level) : up.level; found.push({ ...up, level, tie: level === 'H' ? supply(f) : low0, way: [...up.way, `${f.ref} (${f.value}${dir < 0 ? ', invertiert' : ''})`], refs: [f.ref, ...up.refs] }); continue
      }
      // Gate-Treiber: Kanal am Ausgang, dazu der Eingang mit demselben Kanalzeichen
      const pin = r.replace(/\s/g, ''); if (BRIDGE_OUT.test(pin)) return dead(`Ruhepegel des Brückentreibers ${f.ref} (${f.value}) nicht hinterlegt`)
      if (!OUTS.test(pin) && !/^OUT[HL]?$/.test(pin)) { if (!INS.test(pin) && !LISTENS.test(pin)) odd.push({ f, pin: r }); continue }
      const k = /^OUT[HL]$/.test(pin) ? '' : chan(pin), ins = f.pads.filter(p => p.net && isPin(p) && INS.test(clean(f, p).replace(/\s/g, '')) && chan(clean(f, p).replace(/\s/g, '')) === k), row = driverRow(t)
      if (k === undefined || !ins.length) { odd.push({ f, pin: r }); continue }
      // Zwei Eingänge je Kanal: Der fest beschaltete gibt nur frei, der andere steuert
      const free = ins.filter(p => !c.gnd(p.net) && rail(p.net) === undefined), i = free.length === 1 ? free[0] : ins.length === 1 ? ins[0] : undefined; if (!i) return dead(`${f.ref} (${f.value}) schaltet nach mehreren Eingängen, der Ruhepegel folgt nicht aus der Schaltung`)
      const name = clean(f, i), named: Flow | undefined = ins.length > 1 ? /[-#]$|^[#/]/.test(name) ? -1 : 1 : /^[#/]|#$/.test(name) ? -1 : undefined, flow = named ?? (row ? row.flow[/^[B2]$/.test(k) ? 1 : 0] : undefined)
      if (!flow) return dead(`Wirkungsrichtung von ${f.ref} (${f.value}) nicht hinterlegt`, f)
      const up = walk(i.net, f, depth + 1), level = up.level === 'Z' ? row?.idle ? 'L' : undefined : flow < 0 ? flip(up.level) : up.level
      found.push({ ...up, level, tie: level === 'H' ? supply(f) : low0, way: [...up.way, `${f.ref} (${f.value}, ${flow < 0 ? 'invertiert' : 'nicht invertierend'})`], refs: [f.ref, ...up.refs], src: [...up.src, ...(named || !row ? [] : [row.src])], sure: up.sure && (named !== undefined || isRead(row!.src)), ...(up.level === 'Z' && !row?.idle ? { why: `Eingang von ${f.ref} im Reset offen` } : {}) })
    }
    // Ein Teil, dessen Anschluss niemand deuten kann, treibt vielleicht: Dann entscheidet der Widerstand am Gate nichts
    if (odd.length && found.every(q => q.from?.what === 'mcu')) return dead(`Wirkungsrichtung von ${odd[0].f.ref} (${odd[0].f.value}, ${odd[0].pin}) nicht hinterlegt`, odd[0].f)
    if (!found.length) { const p = pulled(nets); return p.level === 'L' || p.level === 'H' ? { level: p.level, tie: p.tie, way: [`${p.ref} zieht nach ${p.level === 'L' ? 'low' : 'high'}`], refs: [p.ref!], src: [], sure: true, from: { f: c.parts.find(f => f.ref === p.ref)!, what: 'pull' } } : { level: p.level, way: [], refs: [], why: 'keine Ansteuerung gefunden', src: [], sure: false } }
    const lv = new Set(found.map(f => f.level)); if (lv.size > 1) return dead('mehrere Ansteuerungen mit verschiedenem Ruhepegel')
    return found.find(f => f.level === undefined) ?? found.sort((a, b) => +(b.from?.what === 'pwm') - +(a.from?.what === 'pwm'))[0]
  }
  return (gate, self) => walk(gate, self, 0)
}

const TOPIC = 'Pegel am Gate in Pause und Reset'
interface Switch { f: Footprint; g: number; d: number; s: number; ch: 'N' | 'P' | undefined }
const switches = (c: ValueCtx['limits']): Switch[] => c.parts.filter(f => isFet(c, f)).flatMap(f => { const q = fetNets(c, f), ch = fetChannel(c, f); return q.g && q.d && q.s && q.d !== q.s ? [{ f, g: q.g, d: q.d, s: q.s, ch }] : [] })
const upper = (b: Bridge, q: Switch) => b.mixed ? q.d === b.mid && q.s === b.top : q.s === b.mid && q.d === b.top, lower = (b: Bridge, q: Switch) => q.d === b.mid && q.s === b.bot
/** Masse, auch hinter einem Messwiderstand */
const footed = (c: ValueCtx['limits'], n: number) => c.gnd(n) || c.on(n).some(q => isShunt(c, q.f) && c.far(q.f, n).some(c.gnd))
/** Halbbrücken, die wirklich zwischen Versorgung und Masse liegen. Zwei Schalter in Reihe unter einer Last sehen gleich aus, schließen aber nichts kurz */
function solid(x: ValueCtx): { real: Bridge[]; dim: Bridge[] } {
  const { limits: c } = x, { isC, at } = tools(c), store = (n: number) => at(n).some(f => isC(f) && c.far(f, n).some(c.gnd) && (faradOf(f) ?? 0) >= 1e-6), all = bridgesOf(c, true), base = (n: number) => footed(c, n) || (c.near(n) ?? 1) <= 0
  const fed = (n: number) => (c.near(n) ?? 0) > 0 && !c.sw(n) || store(n) || all.filter(b => b.top === n).length > 1
  return { real: all.filter(b => fed(b.top) && base(b.bot)), dim: all.filter(b => !fed(b.top) && base(b.bot)) }
}
/** Schaltet dieser Transistor eine Spule oder einen Übertrager zwischen Schiene und Masse? hard: Dauernd eingeschaltet ist das ein Kurzschluss */
function winding(x: ValueCtx, q: Switch): { f: Footprint; hard: boolean } | undefined {
  const { limits: c } = x, { at, rail } = tools(c), low = (m: number) => footed(c, m), [n, end] = low(q.s) && !low(q.d) ? [q.d, true] : rail(q.d) !== undefined || rail(q.s) !== undefined ? [rail(q.d) !== undefined ? q.s : q.d, false] : [0, false]; if (!n) return undefined
  const f = at(n).find(f => /^(L|T|TR|XF)$/.test(prefix(f)) && !isFet(c, f) && c.nets(f).some(m => m !== n && (end ? rail(m) !== undefined || c.nets(f).length > 2 : true)))
  // Ein Schalter in der Zuleitung vor einem Filter darf dauernd leiten; ein Schaltknoten mit Freilaufdiode nach Masse nicht
  return f && { f, hard: end || c.sw(n) || at(n).some(d => /^D$/.test(prefix(d)) && c.far(d, n).some(c.gnd)) }
}

/** Schalter, bei denen der Ruhepegel zählt: an Spule, Übertrager oder in einer Brücke, dazu jeder mit einem Baustein am Gate, der kein Controller mit Firmware ist */
const wanted = (x: ValueCtx) => { const { at } = tools(x.limits), { real } = solid(x); return (q: Switch) => !!winding(x, q) || real.some(b => upper(b, q) || lower(b, q)) || at(q.g).some(f => x.limits.isIC(f) && !isMcuName(f) && !espChip(f) && !x.isEsd(f)) }
export const driveRules = judged(TOPIC, x => switches(x.limits).filter(wanted(x)).map(q => q.f), x => {
  const { limits: c, add, open } = x, trace = tracer(x)
  const memo = new Map<number, Trace>(), stage = switches(c).map(q => { const t = memo.get(q.g) ?? trace(q.g, q.f); memo.set(q.g, t); let r: ReturnType<typeof conducts> = q.ch ? conducts(c, q.f, q.ch, q.s, t.level, t.tie) : {}
    // Hängt der Controller direkt am Gate, muss sein eigener High-Pegel den P-Kanal ebenfalls sperren; als Open-Drain-Ausgang überlässt er das dem Widerstand
    if (q.ch === 'P' && r.on === false && t.from?.what === 'mcu' && t.refs[0] === t.from.f.ref && t.push?.v !== undefined) { const w = conducts(c, q.f, 'P', q.s, 'H', t.push); if (w.on !== false) r = { why: `sperrt im Reset; im Betrieb hebt ${t.from.f.ref} das Gate nur auf ${show(t.push.v, 'V')}, an der Source liegen ${show(c.near(q.s) ?? 0, 'V')}. Das geht nur mit einem spannungsfesten Open-Drain-Ausgang` } }
    return { ...q, t: r.volts ? { ...t, way: [...t.way, r.volts] } : t, on: r.on, why: r.why, /** der High-Pegel reicht nicht bis an die Source */ short: !!r.volts && q.ch === 'P' } })
  const told = new Set<string>(), title = (l: typeof stage) => l.map(q => q.f.ref).slice(0, 6).join(', ') + (l.length > 6 ? ` und ${l.length - 6} weitere` : '')
  // Transistoren, die selbst Teil einer Ansteuerung sind, schalten keine Last
  const inner = new Set(stage.flatMap(q => q.t.refs)), { real: bridges, dim } = solid(x), inBridge = (q: Switch) => bridges.some(b => upper(b, q) || lower(b, q))
  // ---------------------------------------------------------------- PWM-Controller: In der Pause muss jeder Schalter sperren
  const bad = stage.filter(q => q.on && q.t.from?.what === 'pwm' && !inner.has(q.f.ref))
  const groups = new Map<string, typeof stage>(); for (const q of bad) { const k = q.t.refs[0]; (groups.get(k) ?? groups.set(k, []).get(k)!).push(q) }
  for (const [ref, l] of groups) {
    const shorted = bridges.some(b => l.some(q => upper(b, q)) && l.some(q => lower(b, q))), coil = l.map(q => winding(x, q)?.f).find(Boolean), legs = new Set(l.map(q => q.d)).size > 1 && new Set(l.map(q => q.s)).size === 1, straight = l[0].t.refs.length < 2
    // Der untere Schalter eines Abwärtswandlers darf in der Pause leiten, solange der obere sperrt
    if (!shorted && l.every(q => bridges.some(b => lower(b, q) && stage.some(o => upper(b, o) && o.on === false)))) continue
    const t = l[0].t; l.forEach(q => told.add(q.f.ref))
    add(t.sure ? 'error' : 'warn', 'gate-rest', `${ref}: ${title(l)} ${l.length > 1 ? 'leiten' : 'leitet'} in jeder Schaltpause`, `Weg vom Controller zum Gate: ${t.way.join(' → ')} → ${l[0].f.ref} (${l[0].ch}-Kanal). Damit ${l.length > 1 ? 'leiten die Transistoren' : 'leitet der Transistor'}, solange der Controller nichts ausgibt: in jeder Pause, beim Anlauf und nach einer Abschaltung.${shorted ? ' Oberer und unterer Transistor leiten zugleich, das schließt die Versorgung kurz.' : legs ? ` ${[...new Set(l.map(q => c.name(q.d)))].join(' und ')} sind dann zugleich eingeschaltet. An einem Übertrager heben sich beide Wicklungshälften auf, er wirkt als Kurzschluss.` : coil ? ` ${coil.ref} liegt dann dauernd an der Versorgung und geht in die Sättigung.` : ''} ${straight ? `Zwischen ${ref} und dem Gate fehlt eine Umkehr: einen invertierenden Treiber einsetzen${l[0].ch === 'P' ? ' oder einen N-Kanal-Transistor auf der Masseseite schalten' : ' oder die Ausführung des Controllers mit der anderen Ausgangslage'}.` : 'Einen Treiber mit der anderen Wirkungsrichtung einsetzen (gleiche Reihe, andere Endziffer) oder die Umkehr entfernen.'}`, [...new Set(t.src)].join('; '), [...new Set([ref, ...l.map(q => q.f.ref), ...t.refs])])
  }
  // ---------------------------------------------------------------- Halbbrücke am Controller mit Firmware: im Reset dürfen nicht beide leiten
  for (const b of bridges) {
    const hi = stage.find(q => upper(b, q) && q.on), lo = stage.find(q => lower(b, q) && q.on); if (!hi || !lo || told.has(hi.f.ref)) continue
    add(hi.t.sure && lo.t.sure ? 'error' : 'warn', 'gate-rest', `${hi.f.ref} und ${lo.f.ref} leiten beide, solange der Controller im Reset ist`, `Gate von ${hi.f.ref}${b.mixed ? ' (P-Kanal)' : ''}: ${hi.t.way.join(' → ')}. Gate von ${lo.f.ref}: ${lo.t.way.join(' → ')}. Beide Transistoren der Brücke an ${c.name(b.mid)} sind damit eingeschaltet und schließen ${c.name(b.top)} kurz. Ruhepegel an einem der Gates umkehren.`, [...new Set([...hi.t.src, ...lo.t.src])].join('; ') || 'Ausgänge eines Controllers sind im Reset hochohmig; dann entscheiden die Widerstände', [...new Set([hi.f.ref, lo.f.ref, ...hi.t.refs, ...lo.t.refs])]); told.add(hi.f.ref).add(lo.f.ref)
  }
  // Dieselbe Anordnung ohne bekannte Spannung oben: Brücke oder zwei Schalter in Reihe unter einer Last
  for (const b of dim) { const l = stage.filter(q => q.on && (upper(b, q) || lower(b, q))); if (l.some(q => upper(b, q)) && l.some(q => lower(b, q)) && l.some(q => winding(x, q) || c.sw(b.mid))) l.forEach(q => open.push({ what: TOPIC, why: `Spannung an ${c.name(b.top)} nicht bekannt; ist das die Versorgung einer Brücke, schließen beide Transistoren sie im Reset kurz`, ref: q.f.ref })) }
  // ---------------------------------------------------------------- Parallele Transistoren mit entgegengesetzter Ansteuerung
  for (const q of stage) for (const o of stage) if (q.f.ref < o.f.ref && q.d === o.d && q.s === o.s && q.g !== o.g && q.ch === o.ch && q.on !== undefined && o.on !== undefined && q.on !== o.on && q.t.from?.f === o.t.from?.f) add('warn', 'gate-rest', `${q.f.ref} und ${o.f.ref} liegen parallel, werden aber gegensinnig angesteuert`, `${q.f.ref}: ${q.t.way.join(' → ')}. ${o.f.ref}: ${o.t.way.join(' → ')}. Parallele Transistoren müssen gemeinsam schalten.`, 'Plausibilität der Ansteuerung', [q.f.ref, o.f.ref])
  // ---------------------------------------------------------------- P-Kanal, dessen Gate nie bis an die Source kommt: Er sperrt auch im Betrieb nicht
  const stay = stage.filter(q => q.on && q.short && !told.has(q.f.ref) && !inner.has(q.f.ref) && q.t.from?.what !== 'pull')
  for (const q of stay) { told.add(q.f.ref); add('warn', 'gate-rest', `${q.f.ref} (${q.f.value}): P-Kanal sperrt nicht, ${q.t.way[q.t.way.length - 1]}`, `${q.t.way.slice(0, -1).join(' → ')}. Ein P-Kanal sperrt erst, wenn sein Gate bis auf wenige Zehntel Volt an die Source kommt. Hier bleibt auch bei „high" so viel Spannung stehen, dass er leitet: ${c.name(q.d)} ist dauernd eingeschaltet. Das Gate mit einem Widerstand an ${c.name(q.s)} ziehen und mit einem N-Kanal- oder NPN-Transistor nach Masse schalten.`, 'Gate-Source-Spannung aus den Netzspannungen; größte Schwellspannung des Typs, ohne Datenblattwert 4 V (Richtwert)', [...new Set([q.f.ref, ...q.t.refs])]) }
  // ---------------------------------------------------------------- Schon im Reset eingeschaltet: an einer Spule ein Kurzschluss, an anderen Lasten zur Kenntnis
  const early = stage.filter(q => q.on && q.t.from?.what === 'mcu' && !told.has(q.f.ref) && !inner.has(q.f.ref) && !inBridge(q)), hz = 'Ausgänge eines Controllers sind im Reset hochohmig; dann entscheiden die Widerstände', srcOf = (l: typeof stage) => [...new Set([hz, ...l.flatMap(q => q.t.src)])].join('; ')
  const short = early.filter(q => winding(x, q)?.hard), rest = early.filter(q => !short.includes(q))
  if (short.length) add('warn', 'gate-rest', `${title(short)}: ${winding(x, short[0])!.f.ref} liegt dauernd an der Versorgung, solange der Controller im Reset ist`, `${short.slice(0, 6).map(q => `${q.f.ref} (${q.ch}-Kanal): ${q.t.way.join(' → ')}`).join('. ')}. Ein Schalter an einer Spule muss sperren, solange ihn niemand steuert: Der Strom steigt sonst, bis nur noch die Drahtwiderstände ihn begrenzen. Ruhepegel am Gate umkehren.`, srcOf(short), [...new Set(short.flatMap(q => [q.f.ref, winding(x, q)!.f.ref, ...q.t.refs]))])
  if (rest.length) add('info', 'gate-rest', `${title(rest)}: schon eingeschaltet, solange der Controller im Reset ist`, `${rest.slice(0, 6).map(q => `${q.f.ref}: ${q.t.way.join(' → ')}`).join('. ')}. Für eine Versorgung, die von allein da sein soll, ist das richtig. Für Motoren, Heizungen und Ventile gehört der Ruhepegel umgekehrt.`, srcOf(rest), rest.map(q => q.f.ref))
  // ---------------------------------------------------------------- Was fehlt: Schalter an Brücken und Wicklungen, deren Ansteuerung sich nicht verfolgen lässt, und Treiber, deren Wirkungsrichtung niemand kennt
  const need = wanted(x)
  for (const q of stage) if (q.on === undefined && !inner.has(q.f.ref) && (q.t.stuck || q.why || need(q))) open.push({ what: TOPIC, why: !q.ch ? 'Kanalart nicht bekannt' : q.why ? q.why : q.t.stuck ? `${q.t.why}: im Datenblatt nachsehen, ob der Ausgang dem Eingang folgt oder umgekehrt steht` : q.t.why ?? 'Ruhepegel nicht festgelegt', ref: q.f.ref })
  // Ein Weg über Wirkungsrichtungen, die niemand nachgelesen hat, kann warnen, aber nichts für gut erklären
  const vague = (q: typeof stage[number]) => q.on === false && !q.t.sure; for (const q of stage) if (vague(q) && !inner.has(q.f.ref)) open.push({ what: TOPIC, why: `sperrt rechnerisch, der Weg über ${[...new Set(q.t.refs)].slice(0, 3).join(', ')} ist aber ${UNREAD}`, ref: q.f.ref })
  // Eingeschaltet durch einen Widerstand allein, ohne dass etwas steuert (Verpolschutz): gewollt. Untere Schalter, deren oberer sperrt: ebenfalls
  return stage.filter(q => q.on !== undefined && !vague(q) || inner.has(q.f.ref)).map(q => q.f.ref)
})

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const DRIVE_INFO: Record<string, [checked: string, limit: string]> = {
  'gate-rest': ['Pegel am Gate in der Schaltpause, bei Abschaltung und im Reset, vom Controller über Treiber, Optokoppler und Transistorstufen verfolgt; unbekannte Treiber stehen unter „nicht geprüft“', 'Schalter an Spulen und Übertragern sperren, in einer Brücke höchstens einer']
}
