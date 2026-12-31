// Startpins und Grundbeschaltung der Controller (alle außer ESP32, siehe esp32.ts): Pegel der Boot-Pins beim Reset, Reset-Leitung, Versorgungspins,
// Ausgänge der eingebauten Regler, verlangte Pull-ups, Bootloader-Taster, USB-Serienwiderstände, Quarzfrequenz und Spannung an den Pins.
// Die Daten mit Quelle stehen in parts/mcuPins.ts. Fehlt etwas, heißt das Ergebnis „nicht geprüft", nie „in Ordnung".
import { isPin } from '../model'
import type { Board, Footprint, Pad } from '../model'
import type { Input, Trust } from '../calc/basis'
import { faradOf, ohmOf } from '../parts/resolve'
import { espChip, ESP_XTAL, isMcuName, mcuSpec, pinIs, srcText, type McuSpec } from '../parts/mcuPins'
import { mpnOf } from '../export/jlc'
import { collector, limitCtx, limitFindings, prefix, show, type LimitCheck, type LimitCtx } from './derating'
import type { PhysFinding } from './physics'
import type { NetVoltage } from './voltages'

const inp = (name: string, value: string, trust: Trust, x: Partial<Input> = {}): Input => ({ name, value, trust, ...x })
/** Sicher Low bis 10 %, sicher High ab 70 % der Versorgung. Dazwischen ist der Pegel nicht bei allen Typen zugesichert (BOOT0 hat eigene, engere Schwellen). */
const LOW = 0.1, HIGH = 0.7
/** Ab diesem Vielfachen der Nennspannung hängt ein Kernanschluss sicher an einer fremden Schiene (Richtwert). Darunter liegen einstellbare Kernregler, z. B. 1,3 V bei nominell 1,1 V */
const CORE_TOP = 1.25
/** Serienwiderstand, hinter dem ein weiterer Widerstand noch als Pull zählt */
const SERIES = 1000

export interface PinLevel {
  /** gemischt = Pull-up und Pull-down ergeben keinen sicheren Pegel; getrieben = ein anderer Baustein bestimmt ihn; unklar = Gegenseite unbekannt */
  kind: 'low' | 'high' | 'gemischt' | 'offen' | 'getrieben' | 'unklar'
  direct: boolean
  volts?: number
  up?: number; down?: number
  refs: string[]
}
const RES = /^(R|RN|FB|JP|SB)$/, SWITCH = /^(SW|S|BTN|K|JP|SB|J|P|CN|CON|H|X|TP|T)$/
const names = (r: string[]) => [...new Set(r)].join(', ')

/** Pegel eines Netzes im Augenblick des Resets: alle Taster und Stecker offen, nur Widerstände und feste Verbindungen zählen. */
export function levelAtReset(c: LimitCtx, n: number, self: Footprint, vdd: number): PinLevel {
  if (!n) return { kind: 'offen', direct: false, refs: [] }
  const fixed = (m: number) => { const x = c.volts.get(m); return x && !/^Teiler /.test(x.how) ? x.v : undefined }
  const own = fixed(n)
  if (own !== undefined) return { kind: own <= LOW * vdd ? 'low' : own >= HIGH * vdd ? 'high' : 'gemischt', direct: true, volts: own, refs: [] }
  const ups: { r: number; v: number }[] = [], downs: number[] = [], refs: string[] = []
  let vague = false, driven = false
  const walk = (m: number, series: number, seen: Set<number>) => {
    for (const { f } of c.on(m)) {
      if (f === self) continue
      const p = prefix(f)
      if (p === 'R' && c.nets(f).length === 2) {
        const r = ohmOf(f), far = c.far(f, m)[0]
        if (seen.has(far)) continue
        const v = fixed(far)
        if (r === undefined) { vague = true; refs.push(f.ref); continue }
        if (v !== undefined) { refs.push(f.ref); if (v === 0) downs.push(series + r); else ups.push({ r: series + r, v }) }
        else if (series + r <= SERIES) walk(far, series + r, new Set([...seen, far]))
        else if (c.on(far).some(x => x.f !== f && !SWITCH.test(prefix(x.f)) && prefix(x.f) !== 'C')) vague = true
      } else if (c.isIC(f) || /^(Q|D)$/.test(p)) driven = true
      else if (!RES.test(p) && !SWITCH.test(p) && p !== 'C') vague = true
    }
  }
  walk(n, 0, new Set([n]))
  const par = (l: number[]) => l.length ? 1 / l.reduce((a, x) => a + 1 / Math.max(x, 1e-3), 0) : undefined
  const up = par(ups.map(x => x.r)), down = par(downs), rest = { direct: false, up, down, refs: [...new Set(refs)] }
  if (up === undefined && down === undefined) return { kind: driven ? 'getrieben' : vague ? 'unklar' : 'offen', ...rest }
  const g = ups.reduce((a, x) => a + 1 / Math.max(x.r, 1e-3), 0) + (down ? 1 / down : 0), volts = ups.reduce((a, x) => a + x.v / Math.max(x.r, 1e-3), 0) / g
  return { kind: volts <= LOW * vdd ? 'low' : volts >= HIGH * vdd ? 'high' : 'gemischt', volts, ...rest }
}

/** Taster und Schalter: geschlossen verbinden sie ihre Netze */
const PRESS = /^(SW|S|BTN|TA|KEY)$/
/** Höchste Spannung, die ein geschlossener Taster an das Netz bringt, direkt oder über einen Widerstand; soft = nur über einen Widerstand ohne Teiler, der den Strom begrenzt */
export function pressedVolts(c: LimitCtx, n: number): { v: number; ref: string; from: number; soft: boolean; refs: string[] } | undefined {
  if (!n) return undefined
  const res = c.on(n).filter(x => prefix(x.f) === 'R' && c.nets(x.f).length === 2).map(x => ({ f: x.f, r: ohmOf(x.f), to: c.far(x.f, n)[0] })), down = res.filter(x => c.gnd(x.to) && x.r)
  // Eine Diode oder ein anderer Baustein am Netz kann die Spannung begrenzen: Dann gilt nur der direkte Weg als sicher
  const rd = down.length ? 1 / down.reduce((s, x) => s + 1 / x.r!, 0) : undefined, clamp = c.on(n).some(x => /^(D|ZD|DZ)$/.test(prefix(x.f)))
  const hits = [{ m: n, r: 0, via: '' }, ...res.filter(x => c.v(x.to) === undefined && x.r !== undefined).map(x => ({ m: x.to, r: x.r!, via: x.f.ref }))].flatMap(w => c.on(w.m).filter(x => PRESS.test(prefix(x.f)) && c.nets(x.f).length <= 3).flatMap(x => c.far(x.f, w.m).flatMap(k => {
    const u = c.v(k); if (!u || u < 0 || k === n || clamp && w.r > 0) return []
    return [{ v: w.r > 0 && rd ? u * rd / (w.r + rd) : u, ref: x.f.ref, from: k, soft: w.r > 0 && !rd, refs: [x.f.ref, ...(w.via ? [w.via] : [])] }]
  })))
  return hits.sort((a, b) => b.v - a.v)[0]
}

/** Kondensatoren eines Netzes nach Masse */
function capsOf(c: LimitCtx, n: number): { refs: string[]; list: Footprint[]; farad: number; open: number } {
  const list = [...new Set(c.on(n).map(x => x.f))].filter(f => /^(C|CE|TC|EC|CP)$/.test(prefix(f)) && c.nets(f).length === 2 && c.far(f, n).some(c.gnd))
  let farad = 0, open = 0
  for (const f of list) { const v = faradOf(f); if (v === undefined) open++; else farad += v }
  return { refs: list.map(f => f.ref), list, farad, open }
}
/** Pinnamen: Schaltplan oder Platinendatei, sonst Gehäusetabelle – die nur gilt, wenn ihre Masse- und Plus-Pins zur Platine passen */
export function pinNames(c: LimitCtx, f: Footprint, m: McuSpec): { names: Map<string, string>; table: boolean } | string {
  const own = c.roles(f), useful = [...own.values()].filter(x => x && !/^\d+$/.test(x)).length
  if (useful >= Math.min(6, f.pads.length / 2)) return { names: own, table: false }
  const pads = f.pads.filter(isPin), lib = `${f.lib} ${f.props.Package ?? ''}`.toUpperCase(), nums = new Set(pads.map(p => p.num)), t = m.pkgs?.find(p => p.pads.includes(nums.size) && p.re.test(lib) && (!p.chip || p.chip.test(`${f.value} ${f.props.LibRef ?? ''} ${mpnOf(f.props)}`.toUpperCase())))
  if (!t) return 'Pinnamen fehlen'
  const out = new Map(Object.entries(t.pins))
  const net = (num: string) => f.pads.find(p => p.num === num)?.net ?? 0
  const gnd = [...out].filter(([, n]) => pinIs(n, /^(VSS(_\d)?|GND)$/)), plus = [...out].filter(([, n]) => pinIs(n, /^(VDD(_\d)?|VCC)$/))
  if (gnd.some(([k]) => net(k) && !c.gnd(net(k))) || !gnd.some(([k]) => c.gnd(net(k))) || plus.some(([k]) => c.gnd(net(k)))) return 'Pinnummern der Platine passen nicht zur Gehäusetabelle des Datenblatts'
  return { names: out, table: true }
}

export function strapChecks(board: Board, o: { volts?: Map<number, NetVoltage>; ctx?: LimitCtx } = {}): LimitCheck[] {
  const c = o.ctx ?? limitCtx(board, o), out: LimitCheck[] = [], add = collector(out)
  for (const f of c.parts) {
    const pads = f.pads.filter(isPin)
    if (pads.length < 8 || /^(J|P|CN|CON|H)$/.test(prefix(f))) continue
    const esp = espChip(f)
    if (esp) { espCrystal(c, f, esp, add); continue }
    const m = mcuSpec(f), module = c.pk(f).kind === 'module' || /MODUL|XIAO|PICO|NANO|FEATHER|BLUE.?PILL|DEV.?KIT|STAMP|BM\d\d/i.test(`${f.value} ${f.lib.split(':').pop()}`)
    if (module && (m || isMcuName(f))) { add(f, { rule: 'mcu-start', what: 'Startpins und Grundbeschaltung des Controllers', unit: '', source: '', missing: 'Fertigmodul, die Beschaltung sitzt auf dem Modul' }); continue }
    if (!m) { if (isMcuName(f)) add(f, { rule: 'mcu-start', what: 'Startpins und Grundbeschaltung des Controllers', unit: '', source: '', missing: `für ${f.value || 'diesen Typ'} sind keine Pin-Daten hinterlegt` }); continue }
    const nm = pinNames(c, f, m)
    if (typeof nm === 'string') { add(f, { rule: 'mcu-start', what: `Startpins und Grundbeschaltung (${m.name})`, unit: '', source: '', missing: nm }); continue }
    if (m.gaps) add(f, { rule: 'mcu-start', what: m.gaps, unit: '', source: '', missing: `im Datenblatt des ${m.name} nicht nachgelesen` })
    one(c, f, m, nm.names, nm.table, add)
  }
  return out
}

type Add = ReturnType<typeof collector>
/** Netze hinter einem Ferrit oder einem Widerstand bis 1 Ω (0-Ω-Brücke), auch über mehrere */
function through0(c: LimitCtx, n: number): number[] {
  const seen = new Set([n]); for (const k of seen) for (const { f } of c.on(k)) if (c.nets(f).length === 2 && (/^(FB|NT)$/.test(prefix(f)) || prefix(f) === 'R' && (ohmOf(f) ?? Infinity) <= 1)) for (const j of c.far(f, k)) if (!c.gnd(j)) seen.add(j)
  seen.delete(n); return [...seen]
}
/** Teile, über die das Netz an Masse liegt: Ferrite und Widerstände bis 1 Ω, nur über Netze ohne eigene Spannung. Leer: direkt; undefined: gar nicht */
function groundVia(c: LimitCtx, n: number): string[] | undefined {
  if (c.gnd(n)) return []
  const way = new Map<number, string[]>([[n, []]])
  for (const [k, l] of way) for (const { f } of c.on(k)) if (c.nets(f).length === 2 && (/^(FB|NT)$/.test(prefix(f)) || prefix(f) === 'R' && (ohmOf(f) ?? Infinity) <= 1)) for (const j of c.far(f, k)) { if (c.gnd(j)) return [...l, f.ref]; if (!way.has(j) && c.v(j) === undefined) way.set(j, [...l, f.ref]) }
  return undefined
}
const ESD_CHIP = /USBLC|SRV05|TPD\dE|TPD\dS|PRTR5V|IP4\d{3}|ESD|TVS|PESD|RCLAMP|SP05/i
/** Gegenseite einer Leitung im Schutzbaustein: gleichnamiger Anschluss (I/O1 an zwei Pins) an einem anderen Netz */
function lineOut(c: LimitCtx, f: Footprint, num: string): number | undefined {
  const roles = c.roles(f), key = (n: string) => (roles.get(n) ?? '').toUpperCase().replace(/^IN|^OUT|[^A-Z0-9+-]/g, ''), own = f.pads.find(p => p.num === num)
  return key(num) ? f.pads.find(p => p.net && p.net !== own?.net && key(p.num) === key(num) && !c.gnd(p.net) && c.v(p.net) === undefined)?.net : undefined
}
function one(c: LimitCtx, f: Footprint, m: McuSpec, names_: Map<string, string>, table: boolean, add: Add) {
  const find = (re: RegExp) => f.pads.filter(p => isPin(p) && pinIs(names_.get(p.num) ?? '', re))
  const label = (p: Pad) => `${names_.get(p.num)} (Pin ${p.num})`
  // Einzelne Pads desselben Pins (Wärmefläche, doppelte Lötflächen) nur einmal zählen
  const uniq = (l: Pad[]) => { const s = new Set<string>(); return l.filter(p => p.num && !s.has(p.num) && !!s.add(p.num)) }
  const railPad = find(m.supply[0].pin).find(p => (c.near(p.net) ?? 0) > 0), rail = railPad ? c.near(railPad.net)! : undefined, vdd = rail ?? 3.3
  const from = table ? 'Pinnummern aus dem Datenblatt' : 'Pinnamen der Platine'

  // ---------- Pegel beim Start ----------
  for (const s of m.start) {
    const l = uniq(find(s.pin)), what = `Pegel von ${s.name} beim Start`, base = { rule: 'mcu-boot', what, unit: 'V', source: srcText(s.src) }
    if (!l.length) { add(f, { ...base, missing: 'Pin nicht gefunden' }); continue }
    const p = l[0], x = levelAtReset(c, p.net, f, vdd), want = s.need === 'low' ? 'Low' : 'High', opt = s.option ? ` ${s.option}` : ''
    const how = x.direct ? `liegt fest an ${c.name(p.net)}` : x.refs.length ? `wird über ${names(x.refs)} auf etwa ${show(x.volts ?? 0, 'V')} gezogen` : 'ist offen'
    const D = { ...base, at: p.at, value: x.volts, refs: [f.ref, ...x.refs], inputs: [inp('Pinbelegung', from, table ? 'datenblatt' : 'platine')] }
    if (x.kind === s.need) add(f, { ...D, state: 'ok', detail: `${s.name} ${how}.` })
    // Der Chip-Select des Flash ist dort ein Eingang; der Controller zieht die Leitung selbst hoch
    else if (x.kind === 'getrieben' && m.bootSel) add(f, { ...D, state: 'ok', detail: `${s.name} geht nur an den Flash, den Pegel hält der interne Pull-up.` })
    else if (x.kind === 'getrieben') add(f, { ...D, value: undefined, missing: 'ein anderer Baustein bestimmt den Pegel' })
    else if (x.kind === 'unklar') add(f, { ...D, value: undefined, missing: 'Beschaltung nicht eindeutig' })
    else if (x.kind === 'offen') {
      if (s.openBad) add(f, { ...D, state: 'warn', title: `${f.ref}: ${s.name} hat keinen festen Pegel`, detail: `${s.why} ${label(p)} hat keinen Widerstand nach ${s.need === 'low' ? 'Masse' : 'Plus'}. Offen fängt der Pin Störungen ein, der Chip startet dann mal so, mal so.${opt}`, todo: `10 kΩ von ${s.name} nach ${s.need === 'low' ? 'Masse' : 'Plus'} setzen.` })
      else add(f, { ...D, state: 'ok', detail: `${s.name} ist offen, der Pegel kommt vom internen Pull.` })
    } else if (x.kind === 'gemischt') add(f, { ...D, state: 'warn', title: `${f.ref}: ${s.name} beim Start undefiniert`, detail: `${s.why} ${label(p)} ${how}; sicher Low gilt bis ${show(LOW * vdd, 'V')}, sicher High ab ${show(HIGH * vdd, 'V')}.${opt}`, todo: `Den Widerstand auf der falschen Seite entfernen, nötig ist ${want}.` })
    else add(f, { ...D, state: s.option ? 'warn' : 'error', title: `${f.ref}: ${s.name} liegt beim Start auf ${s.need === 'low' ? 'High' : 'Low'}`, detail: `${s.why} ${label(p)} ${how}.${opt}`, todo: `${s.name} beim Start auf ${want} halten (10 kΩ nach ${s.need === 'low' ? 'Masse' : 'Plus'}), den anderen Pegel nur über Taster oder Steckbrücke.` })
  }

  // ---------- Bootloader-Taster am Chip-Select des Flash ----------
  if (m.bootSel) for (const p of uniq(find(m.bootSel.pin))) {
    if (!p.net) continue
    const sw = c.on(p.net).filter(x => /^(SW|S|BTN)$/.test(prefix(x.f)) && c.nets(x.f).some(n => n !== p.net && c.gnd(n))).map(x => x.f.ref)
    if (sw.length) add(f, { rule: 'mcu-bootsel', what: 'Bootloader-Taster über Widerstand', unit: 'Ω', state: 'warn', title: `${f.ref}: Bootloader-Taster ${names(sw)} ohne Widerstand an QSPI_SS`, refs: [f.ref, ...sw], at: p.at, source: srcText(m.bootSel.src), detail: 'Drückt jemand den Taster im Betrieb, treibt der Controller gegen Masse und der Flash-Zugriff bricht ab.', todo: '1 kΩ zwischen Taster und QSPI_SS setzen.' })
  }

  // ---------- Reset ----------
  // Beim nRF52 ist der Reset ein gewöhnlicher GPIO und darf anders heißen
  if (m.reset && !/^nrf/.test(m.id) && !find(m.reset.pin).length) add(f, { rule: 'mcu-reset', what: `Reset-Leitung ${m.reset.name}`, unit: 'V', source: srcText(m.reset.src), missing: 'Pin nicht gefunden' })
  if (m.reset) for (const p of uniq(find(m.reset.pin)).slice(0, 1)) {
    const S = { rule: 'mcu-reset', what: `Reset-Leitung ${m.reset.name}`, unit: 'V', source: srcText(m.reset.src), at: p.at }, x = levelAtReset(c, p.net, f, vdd), cap = p.net ? capsOf(c, p.net) : undefined
    // Ohne internen Pull (nRF, GPIO) sagt ein fester Low-Pegel nichts
    if (x.kind === 'low' && m.reset.rpu) { add(f, { ...S, state: 'error', refs: [f.ref, ...x.refs], title: `${f.ref}: ${m.reset.name} liegt dauernd auf Low`, detail: `${label(p)} ${x.direct ? 'liegt an Masse' : `wird über ${names(x.refs)} nach Masse gezogen`}. Der Controller bleibt im Reset und startet nie.`, todo: 'Verbindung nach Masse entfernen.' }); continue }
    // Reset wirkt schon weit über Masse: Zwischen den Schwellen startet der Controller mal, mal nicht
    if (x.kind === 'gemischt' && x.volts !== undefined && (x.up !== undefined || x.direct)) { add(f, { ...S, value: x.volts, state: x.volts <= 0.25 * vdd ? 'error' : 'warn', refs: [f.ref, ...x.refs], title: `${f.ref}: ${m.reset.name} liegt nur auf etwa ${show(x.volts, 'V')}`, detail: `${label(p)} ${x.direct ? `liegt an ${c.name(p.net)}` : `wird über ${names(x.refs)} auf diese Spannung gezogen`}, der ${m.name} läuft an ${show(vdd, 'V')}. ${x.volts <= 0.25 * vdd ? 'Das ist Low: Der Controller bleibt im Reset und startet nie.' : 'Sicher High gilt erst ab ' + show(HIGH * vdd, 'V') + ', dazwischen startet der Controller mal, mal nicht.'}`, todo: 'Den Widerstand nach Masse entfernen.' }); continue }
    if (x.up !== undefined && m.reset.pullMin && x.up < m.reset.pullMin * 0.95) { add(f, { ...S, unit: 'Ω', dir: 'min', value: x.up, limit: m.reset.pullMin, state: 'warn', refs: [f.ref, ...x.refs], title: `${f.ref}: Pull-up an ${m.reset.name} zu klein (${show(x.up, 'Ω')})`, detail: `${m.reset.pullMinWhy} ${m.reset.note}`, todo: '10 kΩ nehmen.' }); continue }
    add(f, { ...S, state: 'ok', detail: `${m.reset.note}${cap?.list.length ? ` Kondensator: ${names(cap.refs)}.` : ' Kein Kondensator an der Leitung.'}` })
  }

  // ---------- verlangte Pull-ups ----------
  for (const s of m.pullups ?? []) for (const p of uniq(find(s.pin)).slice(0, 1)) {
    const x = levelAtReset(c, p.net, f, vdd), S = { rule: 'mcu-pullup', what: `Pull-up an ${s.name}`, unit: 'Ω', source: srcText(s.src), at: p.at, refs: [f.ref, ...x.refs] }
    if (x.up !== undefined) add(f, { ...S, value: x.up, state: 'ok', detail: `${show(x.up, 'Ω')}, empfohlen ${show(s.ohm, 'Ω')}.` })
    else if (x.kind === 'unklar') add(f, { ...S, missing: 'Beschaltung nicht eindeutig' })
    else add(f, { ...S, state: 'warn', title: `${f.ref}: ${s.name} ohne Pull-up`, detail: s.why, todo: `${show(s.ohm, 'Ω')} nach Plus setzen.` })
  }

  // ---------- Versorgungspins ----------
  const wired = f.pads.filter(p => p.net).length >= f.pads.length / 3
  for (const s of m.supply) {
    const l = uniq(find(s.pin)), S = { rule: 'mcu-supply-pin', what: `Versorgungspin ${s.name}`, unit: 'V', source: srcText(s.src) }
    // VBAT gibt es nicht an jedem Gehäuse; ein anderer fehlender Name heißt, dass die Platine den Pin anders nennt
    if (!l.length) { if (s.name !== 'VBAT') add(f, { ...S, missing: 'Pin nicht gefunden' }); continue }
    const lone = l.filter(p => !p.net || c.on(p.net).every(x => x.f === f) && c.near(p.net) === undefined)
    if (lone.length && wired) {
      const all = lone.length === l.length, soft = s.name === 'VBAT'
      add(f, { ...S, at: lone[0].at, state: soft ? 'warn' : 'error', title: `${f.ref}: ${s.name} ${all ? 'nicht angeschlossen' : `an Pin ${lone.map(p => p.num).join(', ')} nicht angeschlossen`}`, detail: `${s.why} ${lone.map(label).join(', ')} ${lone.length === 1 ? 'hängt' : 'hängen'} an keinem anderen Bauteil.`, todo: `${s.name} mit der Versorgung verbinden.` })
    }
    for (const n of new Set(l.filter(p => !lone.includes(p)).map(p => p.net))) {
      const mine = l.filter(p => p.net === n), v = c.near(n), low = groundVia(c, n)
      if (low) { if (s.name !== 'VBAT') add(f, { ...S, at: mine[0].at, refs: [f.ref, ...low], state: 'error', title: `${f.ref}: ${s.name} liegt ${low.length ? `über ${names(low)} ` : ''}an Masse`, detail: `${mine.map(label).join(', ')}. ${s.why}`, todo: s.core ? 'Verbindung nach Masse trennen und an den Ausgang des eingebauten Reglers legen.' : 'Mit der Versorgung verbinden.' }); continue }
      if (s.core) {
        // Kernspannung: nie an eine Schiene, auch nicht an die der Ein- und Ausgänge
        const V = { rule: 'mcu-core-rail', what: `Spannung an ${s.name}`, unit: 'V', source: srcText(s.core.src), at: mine[0].at, limit: s.core.max }, rail = m.supply.filter(q => !q.core).find(q => find(q.pin).some(p => p.net === n))
        const own = (m.core ?? []).some(q => find(q.pin).some(p => p.net === n)) || c.on(n).some(x => prefix(x.f) === 'L') || through0(c, n).some(k => (m.core ?? []).some(q => find(q.pin).some(p => p.net === k)))
        if (rail || v !== undefined && v > s.core.nom * CORE_TOP) add(f, { ...V, value: v, state: 'error', title: `${f.ref}: ${s.name} liegt an ${c.name(n)}${v !== undefined ? ` (${show(v, 'V')})` : ''}, vorgesehen sind höchstens ${show(s.core.max ?? s.core.nom, 'V')}`, detail: `${mine.map(label).join(', ')}${rail ? ` und ${rail.name} hängen am selben Netz` : ''}. ${s.why} Für diese Spannung ist der Kern nicht gebaut, er kann beim ersten Einschalten kaputtgehen.`, todo: `${s.name} von ${c.name(n)} trennen und an den Ausgang des eingebauten Reglers legen.` })
        else if (v === undefined && !own) add(f, { ...V, missing: `${s.name} hängt nicht am eingebauten Regler, die Spannung von ${c.name(n)} ist nicht bekannt` })
        else if (v !== undefined && s.core.max !== undefined && v > s.core.max + 1e-6) add(f, { ...V, value: v, state: 'warn', title: `${f.ref}: ${show(v, 'V')} an ${s.name}, vorgesehen sind höchstens ${show(s.core.max, 'V')}`, detail: `${s.why} ${c.name(n)} führt ${show(v, 'V')}.`, todo: 'Die Kernspannung auf den Bereich im Datenblatt einstellen.' })
        else add(f, { ...V, value: v, state: 'ok', detail: v !== undefined ? `${c.name(n)} führt ${show(v, 'V')}.` : `${c.name(n)} kommt vom eingebauten Regler.` })
      } else if (m.vddMax && s.name !== 'VDDH') {
        const V = { rule: 'mcu-supply-max', what: `Spannung an ${s.name}`, unit: 'V', source: srcText(m.vddMax.src), at: mine[0].at }
        if (v === undefined) add(f, { ...V, limit: m.vddMax.v, missing: 'Netzspannung nicht bekannt' })
        else add(f, { ...V, value: v, limit: m.vddMax.v, state: v > m.vddMax.v ? 'error' : 'ok', detail: `${c.name(n)} führt ${show(v, 'V')} (${c.volts.get(n)?.how ?? 'über Messwiderstand'}). Darüber geht der ${m.name} kaputt.` })
      }
      const cap = capsOf(c, n), C = { rule: 'mcu-decoupling', what: `Stützkondensatoren an ${s.name}`, source: srcText(s.src), at: mine[0].at, refs: [f.ref] }
      if (!cap.list.length) {
        // hinter Ferrit, Spule oder Messwiderstand können die Kondensatoren auf der anderen Seite sitzen – für diesen Pin wirken sie dort nicht
        add(f, { ...C, unit: 'F', state: 'warn', title: `${f.ref}: ${s.name} ohne Kondensator nach Masse`, detail: `${s.why} An ${c.name(n)} hängt kein Kondensator.`, todo: `${show(s.farad ?? 100e-9, 'F')} dicht an den Pin setzen.` })
        continue
      }
      if (s.farad) {
        // Zahl der Kondensatoren gegen Zahl der Pins an diesem Netz; geteilte Kondensatoren sind üblich, daher erst unter der Hälfte ein Befund
        const need = mine.length, have = cap.list.length
        add(f, { ...C, unit: 'Stück', dir: 'min', value: have, limit: need, state: have >= need ? 'ok' : have * 2 >= need ? 'unknown' : 'warn', missing: have < need && have * 2 >= need ? 'Pins teilen sich Kondensatoren, ob der Abstand reicht, zeigt die EMV-Prüfung' : undefined, title: have * 2 < need ? `${f.ref}: ${have} ${have === 1 ? 'Kondensator' : 'Kondensatoren'} für ${need} ${s.name}-Pins` : undefined, detail: `${s.why} An ${c.name(n)}: ${have} für ${need} Pins.`, todo: 'Je Versorgungspin einen Kondensator 100 nF direkt daneben setzen.' })
      }
      if (s.extra) {
        const X = { ...C, what: `Kapazität an ${s.name}`, unit: 'F', dir: 'min' as const, limit: s.extra }
        if (cap.open && cap.farad < s.extra) add(f, { ...X, missing: 'Kondensatorwert nicht lesbar' })
        else add(f, { ...X, value: cap.farad, state: cap.farad >= s.extra * 0.8 ? 'ok' : 'warn', detail: `${s.why} An ${c.name(n)} stehen ${show(cap.farad, 'F')} (Nennwerte).`, todo: `Auf mindestens ${show(s.extra, 'F')} ergänzen.` })
      }
    }
  }

  // ---------- Ausgänge der eingebauten Regler ----------
  for (const s of m.core ?? []) {
    const l = uniq(find(s.pin)); if (!l.length) continue
    const S = { rule: 'mcu-core-cap', what: `Kondensator an ${s.name}`, unit: 'F', source: srcText(s.src) }, tooHigh = (n: number) => { const v = n ? c.near(n) : undefined; return s.volt !== undefined && v !== undefined && v > s.volt * CORE_TOP ? v : undefined }
    if (!l.some(p => tooHigh(p.net)) && s.bypass && find(s.bypass).some(p => p.net && (c.near(p.net) ?? 0) > 0)) { add(f, { ...S, missing: 'eingebauter Regler ist abgeschaltet (BYPASS_REG an Plus)' }); continue }
    const nets = [...new Set(l.map(p => p.net))]
    for (const n of nets) {
      const p = l.find(x => x.net === n)!, nam = l.filter(x => x.net === n).map(label).join(', '), cap = n ? capsOf(c, n) : undefined
      // Am selben Netz wie ein Versorgungspin oder an einer Schiene, die deutlich über der Nennspannung des Ausgangs liegt. Ausgänge mit 3,3 V (UCAP, DECUSB) dürfen an 3,3 V liegen
      const low = n ? groundVia(c, n) : undefined
      if (low) { add(f, { ...S, at: p.at, refs: [f.ref, ...low], state: 'error', title: `${f.ref}: ${nam} liegt ${low.length ? `über ${names(low)} ` : ''}an Masse`, detail: `Der Pin ist der Ausgang eines eingebauten Reglers und hier kurzgeschlossen. ${s.why}`, todo: 'Verbindung nach Masse trennen, nur den Kondensator anschließen.' }); continue }
      const high = tooHigh(n), tied = !!n && c.on(n).some(x => x.f === f && m.supply.some((q, i) => !q.core && (!i || (s.volt ?? 3.3) < 2) && pinIs(names_.get(x.pad.num) ?? '', q.pin))), reg = high !== undefined || tied && (s.volt === undefined || s.volt < 2)
      if (tied && !reg && c.near(n) === undefined) { add(f, { ...S, at: p.at, missing: `${nam} liegt an ${c.name(n)}; das ist nur bis etwa ${show(s.volt!, 'V')} erlaubt, die Spannung ist nicht bekannt` }); continue }
      if (reg) { add(f, { ...S, at: p.at, state: 'error', title: `${f.ref}: ${nam} liegt an der Versorgung`, detail: `${s.why} Der Pin ist ein Ausgang mit eigener, niedrigerer Spannung${s.volt ? ` (etwa ${show(s.volt, 'V')})` : ''}. Mit ${c.name(n)}${high !== undefined ? ` (${show(high, 'V')})` : ''} verbunden, wird der Kern überlastet.`, todo: 'Verbindung trennen, nur den Kondensator anschließen.' }); continue }
      if (!cap?.list.length) {
        // DEC-Pins mancher Gehäuse sind unbenutzt oder mit einem anderen DEC-Pin verbunden – ohne Referenzwert nur eine Warnung
        add(f, { ...S, at: p.at, state: s.farad ? 'error' : 'warn', title: `${f.ref}: ${nam} ohne Kondensator`, detail: s.why, todo: `${s.farad ? show(nets.length === 1 && l.length === 1 ? s.farad.one : s.farad.each, 'F') : 'Kondensator laut Referenzschaltung'} dicht an den Pin nach Masse setzen.` }); continue
      }
      if (!s.farad) { add(f, { ...S, at: p.at, missing: 'Kondensator vorhanden, Sollwert steht nur in der Referenzschaltung' }); continue }
      const need = nets.length === 1 ? s.farad.one : s.farad.each
      if (cap.open && cap.farad < need) add(f, { ...S, at: p.at, limit: need, missing: 'Kondensatorwert nicht lesbar' })
      else add(f, { ...S, at: p.at, refs: [f.ref, ...cap.refs], dir: 'min', value: cap.farad, limit: need, state: cap.farad >= need * 0.8 ? 'ok' : 'warn', title: cap.farad < need * 0.8 ? `${f.ref}: ${show(cap.farad, 'F')} an ${nam}, nötig sind ${show(need, 'F')}` : undefined, detail: s.why, todo: `Kondensator auf ${show(need, 'F')} vergrößern.` })
    }
  }

  // ---------- USB-Serienwiderstände ----------
  if (m.usb) for (const p of uniq(find(m.usb.pin))) {
    if (!p.net || c.on(p.net).length < 2) continue
    // Den Weg zum Stecker verfolgen, auch durch einen Schutzbaustein mit getrennten Ein- und Ausgängen. Widerstände nach Plus oder Masse liegen nicht in Reihe
    const nets = [p.net], con: string[] = [], ser: { f: Footprint; ohm?: number }[] = []
    for (const n of nets) for (const x of c.on(n)) {
      if (x.f === f) continue
      const pre = prefix(x.f), far = c.far(x.f, n).filter(k => !c.gnd(k) && c.v(k) === undefined)
      if (/^(J|P|CN|CON|USB|X)$/.test(pre)) con.push(x.f.ref)
      else if (/^(R|RN)$/.test(pre)) { if (c.nets(x.f).length > 2) ser.push({ f: x.f }); else if (far.length) ser.push({ f: x.f, ohm: ohmOf(x.f) }) }
      else if (/^(D|U|IC|TVS)$/.test(pre) && ESD_CHIP.test(`${x.f.value} ${x.f.lib}`)) { const k = lineOut(c, x.f, x.pad.num); if (k && !nets.includes(k)) nets.push(k) }
    }
    const U = { rule: 'mcu-usb', what: 'Serienwiderstand der USB-Leitung', unit: 'Ω', at: p.at, source: srcText(m.usb.src), refs: [f.ref, ...new Set([...ser.map(x => x.f.ref), ...con])], limit: m.usb.ohm, detail: `Die USB-Pins brauchen je ${m.usb.ohm} Ω in Reihe, dicht am Chip, damit die Leitung zur Impedanz von USB passt.`, todo: `${m.usb.ohm} Ω in jede Datenleitung setzen.` }, r = ser[0]?.ohm
    if (con.length) add(f, { ...U, state: 'warn', title: `${f.ref}: USB-Datenleitungen ohne Serienwiderstand an ${names(con)}` })
    else if (!ser.length) add(f, { ...U, missing: `an ${label(p)} hängt kein Serienwiderstand, und der Weg zum Stecker ist nicht zu erkennen` })
    else if (ser.length > 1 || r === undefined) add(f, { ...U, missing: `Wert oder Beschaltung von ${names(ser.map(x => x.f.ref))} nicht eindeutig` })
    // Übliche Abweichung: 22 bis 33 Ω sitzen auf vielen Platinen (Richtwert)
    else if (r < 0.7 * m.usb.ohm || r > 1.5 * m.usb.ohm) add(f, { ...U, value: r, state: 'warn', title: `${ser[0].f.ref}: ${show(r, 'Ω')} in der USB-Leitung, verlangt sind ${m.usb.ohm} Ω` })
    else add(f, { ...U, value: r, state: 'ok' })
  }

  // ---------- Quarz ----------
  if (m.crystal) crystal(c, f, uniq(find(m.crystal.pin)), m.crystal.mhz, m.name, srcText(m.crystal.src), add, m.crystal.range)

  // ---------- Spannung an den Pins ----------
  if (m.io) {
    const supply = [...m.supply.map(s => s.pin), ...(m.core ?? []).map(s => s.pin), /^(VREF[+-]?|AREF|VBUS|VDDH|DCCH?|VLXSMPS|RESET|NRESET)$/]
    const free = uniq(f.pads.filter(p => isPin(p) && p.net && names_.get(p.num) && !supply.some(re => pinIs(names_.get(p.num)!, re)) && pinIs(names_.get(p.num)!, /^(P[A-K]\d+|P[01]\.\d+|GPIO\d+|BOOT0)$/)))
    const S = { rule: 'mcu-io-level', what: 'Spannung an den Ein- und Ausgängen', unit: 'V', source: srcText(m.io.src) }
    if (rail === undefined) { if (free.length) add(f, { ...S, missing: 'Versorgungsspannung nicht bekannt' }) }
    else {
      const max = rail + m.io.over
      let seen = 0, pressed = false
      for (const p of free) {
        // Ein Taster nach Plus legt den Pin beim Drücken an die volle Spannung
        const own = c.v(p.net), sw = own === undefined || own <= max + 0.01 ? pressedVolts(c, p.net) : undefined, v = sw && sw.v > max + 0.01 ? sw.v : own; if (v === undefined) continue
        seen++
        if (v <= max + 0.01) continue
        if (v !== own) pressed = true
        const ft = m.io.ft, nam = label(p), hard = ft ? (ft.over !== undefined ? rail + ft.over : ft.max!) : max
        const D = { ...S, at: p.at, value: v, refs: [f.ref, ...(v !== own ? sw!.refs : [])], detail: `${v !== own ? `Ist ${sw!.ref} geschlossen, liegen von ${c.name(sw!.from)} ${show(v, 'V')} an ${c.name(p.net)}` : `${c.name(p.net)} führt ${show(v, 'V')} (${c.volts.get(p.net)!.how})`}, der ${m.name} läuft an ${show(rail, 'V')}.${ft ? ` ${ft.text}` : ''}`, todo: 'Spannungsteiler oder Pegelwandler vorsehen.' }
        if (v > hard + 0.01) add(f, { ...D, limit: hard, state: v !== own && sw!.soft ? 'warn' : 'error', title: `${f.ref}: ${show(v, 'V')} an ${nam}, erlaubt sind höchstens ${show(hard, 'V')}` })
        else if (ft?.pin && !pinIs(names_.get(p.num)!, ft.pin)) add(f, { ...D, limit: max, state: 'warn', title: `${f.ref}: ${show(v, 'V')} an ${nam}, der nicht sicher 5-V-fest ist` })
        else if (!ft?.pin) add(f, { ...D, value: undefined, limit: max, missing: `${nam} liegt an ${show(v, 'V')}: 5-V-Festigkeit (FT) im Datenblatt nachsehen` })
      }
      if (seen && !pressed && !free.some(p => (c.v(p.net) ?? 0) > max + 0.01)) add(f, { ...S, state: 'ok', detail: `${seen} Pins mit bekannter Spannung, höchstens ${show(max, 'V')} erlaubt.` })
    }
  }

  // ---------- Programmieranschluss: erreichbar? ----------
  {
    const reach = (n: number, deep = 1): boolean => c.on(n).some(x => x.f !== f && (/^(J|P|CN|CON|H|TP|T|X|USB|SW|K)$/.test(prefix(x.f)) || deep > 0 && prefix(x.f) === 'R' && (ohmOf(x.f) ?? 0) <= SERIES && c.far(x.f, n).some(q => c.v(q) === undefined && reach(q, deep - 1))))
    const l = m.prog.pins.map(re => find(re)[0]), dead = l.filter((p): p is Pad => !!p && (!p.net || !reach(p.net)))
    const S = { rule: 'mcu-prog', what: 'Programmieranschluss', unit: '', source: srcText(m.prog.src) }
    if (l.some(p => !p)) add(f, { ...S, missing: 'Pins nicht gefunden' })
    // Für diese Reihen prüft systemRules.ts den ganzen Weg samt Bootloader und meldet, was fehlt
    else if (dead.length && /^(rp2|stm32|nrf52)/.test(m.id)) { /* siehe mcu-access */ }
    else if (dead.length) add(f, { ...S, missing: `${dead.map(label).join(', ')} auf keinem Stecker oder Testpunkt (${m.prog.name}); anderer Programmierweg nicht erkennbar` })
    else add(f, { ...S, state: 'ok', detail: m.prog.name })
  }
}

/** Frequenz des Quarzes an den angegebenen Pins, auch hinter Serienwiderstand oder -spule */
function crystal(c: LimitCtx, f: Footprint, pads: Pad[], mhz: number, name: string, source: string, add: Add, range?: [number, number]) {
  const nets = pads.filter(p => p.net).flatMap(p => [p.net, ...c.on(p.net).filter(x => /^(R|L)$/.test(prefix(x.f))).flatMap(x => c.far(x.f, p.net))]).filter(n => c.v(n) === undefined)
  const q = nets.flatMap(n => c.on(n)).map(x => x.f).find(x => x !== f && (/^(Y|X|XTAL|Q)$/.test(prefix(x)) || /^crystal/.test(c.pk(x).kind)))
  if (!q) return
  const m = /(\d+(?:[.,]\d+)?)\s*(k(?=Hz)|M(?:HZ)?(?![A-Z]))/i.exec(`${q.value} ${q.props['Frequency'] ?? ''}`), got = m ? +m[1].replace(',', '.') / (/^k/i.test(m[2]) ? 1000 : 1) : NaN, txt = got < 0.1 ? `${String(+(got * 1000).toFixed(3)).replace('.', ',')} kHz` : `${String(got).replace('.', ',')} MHz`, S = { rule: 'mcu-crystal', what: 'Quarzfrequenz', unit: 'Hz', source, refs: [f.ref, q.ref], at: q.at }
  if (!Number.isFinite(got)) add(f, { ...S, missing: `Frequenz von ${q.ref} nicht lesbar` })
  else if (range) add(f, { ...S, value: got * 1e6, limit: mhz * 1e6, state: got >= range[0] * 0.99 && got <= range[1] * 1.01 ? 'ok' : 'warn', title: got >= range[0] * 0.99 && got <= range[1] * 1.01 ? undefined : `${q.ref}: ${txt}, der Quarzoszillator des ${name} braucht ${range[0]} bis ${range[1]} MHz`, detail: `Mit ${txt} schwingt der Hauptoszillator nicht an. Der Controller bleibt auf dem ungenauen internen Takt; CAN, USB und serielle Schnittstellen laufen dann falsch oder gar nicht. Uhrenquarze (32,768 kHz) gehören an OSC32_IN und OSC32_OUT.`, todo: `Quarz mit ${mhz} MHz bestücken.` })
  else add(f, { ...S, value: got * 1e6, limit: mhz * 1e6, state: Math.abs(got - mhz) < 0.01 * mhz ? 'ok' : 'warn', title: Math.abs(got - mhz) < 0.01 * mhz ? undefined : `${q.ref}: ${txt}, ${name} ist für ${mhz} MHz ausgelegt`, detail: `Mit einer anderen Frequenz stimmen die Takte des eingebauten Bootloaders und der Standard-Software nicht (USB, serielle Schnittstelle, Funk).`, todo: `Quarz mit ${mhz} MHz bestücken.` })
}
function espCrystal(c: LimitCtx, f: Footprint, chip: NonNullable<ReturnType<typeof espChip>>, add: Add) {
  const x = ESP_XTAL(chip), pads = f.pads.filter(p => isPin(p) && pinIs(c.roles(f).get(p.num) ?? '', /^XTAL_?[PN]$/))
  if (x && pads.length) crystal(c, f, pads, x.mhz, 'die Standard-Software des Chips', x.src, add)
}

/** Startpins und Grundbeschaltung als Befunde der Entwurfsprüfung */
export function strapRules(board: Board, volts: Map<number, NetVoltage>, done: { rule: string; refs?: string[] }[] = []): PhysFinding[] {
  return limitFindings(strapChecks(board, { ctx: limitCtx(board, { volts }) }), { id: 'mcu', name: 'Startpins und Beschaltung der Controller' }, done)
}
