// Prüfung Chip für Chip: Jeder Anschluss jedes Bausteins wird gegen die Regeln für seine Funktion gehalten. Ergebnis sind Befunde mit
// Bauteil.Pin und eine Tabelle „in Ordnung / Befund / nicht geprüft" je Chip. Was andere Regeln der Entwurfsprüfung schon melden, steht hier
// nur in der Tabelle. „In Ordnung" heißt: Die Regel für diese Funktion ist erfüllt – nicht, dass der Baustein richtig ausgelegt ist.
// Anschlüsse ohne Regel, ohne Namen oder ohne Grenzwert zählen als nicht geprüft. Quellen der Regeln in chipTables.ts und an den Befunden.
import { isPin } from '../model'
import type { Board, Footprint, Pad } from '../model'
import { boardDivider, fbVout, FB_PIN } from '../circuit/feedback'
import { faradOf, ohmOf } from '../parts/resolve'
import { vrefFor } from '../circuit/vref'
import { opModel, SCHOTTKY } from '../sim/models'
import { coreNets, ioNets } from '../parts/corePins'
import { espChip } from '../parts/mcuPins'
import { fetChannel, fetNets, isFet, limitCtx, prefix, show, type LimitCtx } from './derating'
import { diodeEnds, isBidir, isLedPart } from './diodes'
import { polarityFet } from './feeds'
import { galvanicGroups, powerEntries } from './power'
import { inputFamily, type PhysFinding } from './physics'
import { findMuxes, netVoltages, regulatorNets, type NetVoltage } from './voltages'
import { CHARGER_RE, CTL, DRIVER_IN, logicInputs, NOT_5V, OPV_DUAL, OPV_QUAD, PIN_CAPS, PULLED, PUSH, SRC_CMOS, SRC_OPV, SRC_VSAFE, STEER, UART_CHIP, VSAFE0 } from './chipTables'

export type PinState = 'ok' | 'warn' | 'error' | 'unknown'
export interface PinCheck { pin: string; name: string; net: string; state: PinState; text: string }
export interface ChipRow {
  ref: string; value: string
  /** Anschlüsse ohne die als unbeschaltet gekennzeichneten */
  pins: number; ok: number; bad: number; unknown: number
  /** Befunde anderer Regeln am Baustein, die keinem einzelnen Anschluss zuzuordnen sind */
  other: string[]
  items: PinCheck[]
}
type Done = { rule: string; severity?: string; title?: string; detail?: string; refs?: string[]; at?: { x: number; y: number } }

const RANK: Record<PinState, number> = { ok: 0, unknown: 1, warn: 2, error: 3 }
const SUP = /^([ADP]?V(CC|DD|S|M|BAT|SUP|IN|BUS|SYS)(?!NS|EN|S)[A-Z]{0,2}\d{0,2}|VDDIO\d?|IOVDD|DVDD|V\+|VCC[AB]|VDD3P3\w*|PVIN|3V3|VBAT\+?|VI)$/, GND = /^([ADPS]?GND[A-Z]?\d{0,2}|[AD]?VSS[A-Z]?\d?|EP|EPAD|EP_?GND|GNDPAD|PAD|PPAD|THERMAL|V-|VEE|GND\/?PAD)$/
const NC = /^(N\/?C\d*|DNC|DNU|NIC|RSVD|RESERVED)$/, IO = /^(GP)?IO_?\d+|^P[A-K]_?\d|^GP\d+|^[AD]\d+$|^P\d+[._]\d+/, CTLPIN = /^N?(EN|ENABLE|CE|SHDN|SHUTDOWN|ON\/?OFF|RST|RESET|MR|SLEEP|STBY|STANDBY|OE|BOOT0?|CS|SS|WP|HOLD)\d?$/
const ANALOG = /^(AVCC|AVDD|VDDA|VCCA|AVDD\d)$/
const POWERED = (f: Footprint) => /^(J|P|CN|USB|X|K|H)$/.test(prefix(f)), SWITCH = (f: Footprint) => /^(SW|S|BTN|JP|SJ)$/.test(prefix(f)), TP = (f: Footprint) => /^(TP|MP|FID)$/.test(prefix(f))

/** Kühlfläche mit eigener Nummer (Pad 49 am QFN-48): letzte Nummer hinter einer geraden Pinzahl, viel größer als die Anschlüsse */
function coolPad(f: Footprint, legs: Pad[]): boolean {
  const n = legs.length - 1, area = (p: Pad) => Math.max(...f.pads.filter(q => q.num === p.num).map(q => q.size.x * q.size.y)), last = legs.find(p => +p.num === n + 1); if (n < 6 || n % 2 || !last) return false
  const rest = legs.filter(p => p !== last).map(area).sort((a, b) => a - b); return area(last) > 2.5 * rest[n >> 1]
}

export function chipReview(raw: Board, o: { volts?: Map<number, NetVoltage>; ctx?: LimitCtx; done?: Done[] } = {}): { findings: PhysFinding[]; table: ChipRow[] } {
  const c = o.ctx ?? limitCtx(raw, { volts: o.volts ?? netVoltages(raw) }), board = c.board, done = o.done ?? [], findings: PhysFinding[] = []
  const chips = c.parts.filter(c.isIC), marks = new Map<Footprint, Map<string, PinCheck>>()
  const role = (f: Footprint, p: Pad) => c.roles(f).get(p.num) ?? '', pads = (f: Footprint) => { const s = new Set<string>(); return f.pads.filter(p => isPin(p) && p.num && !s.has(p.num) && !!s.add(p.num)) }
  const pin = (f: Footprint, p: Pad) => `${f.ref}.${p.num}${role(f, p) && role(f, p) !== p.num ? ` (${role(f, p)})` : ''}`
  const others = (f: Footprint, n: number) => n ? c.on(n).filter(x => x.f !== f) : []
  /** Pad hängt an keinem anderen Pin, auch nicht an einem eigenen */
  const open = (f: Footprint, p: Pad) => !p.net || !c.on(p.net).some(x => x.f !== f || x.pad.num !== p.num)
  const has = (rule: string | RegExp, ...refs: string[]) => done.concat(findings).some(d => (typeof rule === 'string' ? d.rule === rule : rule.test(d.rule)) && d.severity !== 'ok' && d.severity !== 'info' && refs.every(r => d.refs?.includes(r)))
  const mark = (f: Footprint, p: Pad, state: PinState, text: string) => {
    const m = marks.get(f) ?? marks.set(f, new Map()).get(f)!, old = m.get(p.num); if (old && RANK[old.state] >= RANK[state]) return
    m.set(p.num, { pin: p.num, name: role(f, p), net: p.net ? c.name(p.net) : '', state, text })
  }
  const add = (severity: 'error' | 'warn' | 'info', rule: string, title: string, detail: string, source: string, refs: string[], at: { x: number; y: number }, bad: [Footprint, Pad][] = []) => {
    findings.push({ severity, category: 'Schaltung', rule, title, detail, source, refs: [...new Set(refs)], at })
    if (severity !== 'info') for (const [f, p] of bad) mark(f, p, severity, title)
  }
  const isR = (f: Footprint) => /^(R|RN)$/.test(prefix(f)), ohm = (f: Footprint) => ohmOf(f)
  /** Netz samt allem hinter Widerständen bis max Ω */
  const reach = (n: number, max = 1000) => { const l = [n]; for (const m of l) for (const { f } of c.on(m)) if (isR(f) && c.nets(f).length === 2 && (ohm(f) ?? 1e9) <= max) for (const k of c.far(f, m)) if (!c.gnd(k) && c.v(k) === undefined && !l.includes(k)) l.push(k); return l }
  const caps = (n: number, to: (m: number) => boolean) => c.on(n).filter(x => /^(C|CE|CP|TC|EC)$/.test(prefix(x.f)) && c.far(x.f, n).some(to)).map(x => x.f)
  /** Widerstände vom Netz zu einem festen Pegel */
  const pulls = (n: number) => reach(n).flatMap(m => c.on(m).filter(x => isR(x.f)).flatMap(x => c.far(x.f, m).filter(k => c.gnd(k) || (c.v(k) ?? 0) > 0).map(k => ({ f: x.f, ohm: ohm(x.f), to: k, v: c.v(k)! }))))
  const teiler = (n: number) => c.volts.get(n)?.sources.every(s => s.kind === 'teiler') ?? false
  const supplyNets = (f: Footprint) => { const inner = coreNets(board, f), l = [...new Set(f.pads.filter(p => p.net && SUP.test(role(f, p)) && !c.gnd(p.net) && !inner.has(p.net)).map(p => p.net))]; return l.length ? l : c.roles(f).size ? [] : c.nets(f).filter(n => (c.v(n) ?? 0) > 0 && !teiler(n)) }
  /** Netze, die den High-Pegel der Ausgänge bestimmen: eigene Versorgung der Pins, sonst alle Versorgungen */
  const pinNets = (f: Footprint) => { const l = [...ioNets(board, f)].filter(n => !c.gnd(n)); return l.length ? l : supplyNets(f) }
  const supply = (f: Footprint, nets = supplyNets(f)) => { const l = nets.map(c.v); return l.length && l.every(v => v !== undefined) ? { min: Math.min(...l as number[]), max: Math.max(...l as number[]) } : undefined }
  const same = (a?: number, b?: number) => a !== undefined && b !== undefined && Math.abs(a - b) <= 0.31

  // ---------------------------------------------------------------- USB: VBUS vor dem Anstecken
  const root = galvanicGroups(c), entries = powerEntries(c, root), usb = entries.filter(e => e.kind === 'usb' && e.role === 'ein')
  for (const e of usb) {
    const V = new Set(c.parts.flatMap(c.nets).filter(n => root(n) === root(e.net))), typeC = /TYPE-?C|USB-?_?C([^A-Z]|$)|USB4/i.test(c.text(e.f)) || e.f.pads.some(p => /^[AB]\d/i.test(p.num)) || [...c.roles(e.f).values()].some(r => /^CC\d$/.test(r))
    const srcs = entries.filter(x => x.f !== e.f && x.kind !== 'usb' && !V.has(x.net) && root(x.net) !== root(e.net)), sure = srcs.filter(x => x.role === 'ein'), maybe = srcs.filter(x => x.role === 'offen')
    const muxes = findMuxes(board), regs = chips.flatMap(f => { const g = regulatorNets(board, f, c.gnd, c.roles(f)); return g?.inp && g.out ? [{ f, inp: g.inp, out: g.out }] : [] })
    /** Netze, die ohne USB Spannung führen, mit dem Weg dorthin */
    const live = (from: typeof srcs) => {
      const at = new Map<number, string>(), l: number[] = [], go = (n: number, how: string) => { if (n && !c.gnd(n) && !V.has(n) && !at.has(n)) { at.set(n, how); l.push(n) } }
      for (const s of from) go(s.net, s.f.ref)
      for (const n of l) for (const { f } of c.on(n)) {
        const far = c.far(f, n), how = `${at.get(n)} → ${f.ref}`
        if (far.length === 1 && (/^(F|FU|FB|L|NT)$/.test(prefix(f)) || isR(f) && (ohm(f) ?? 9) <= 1)) go(far[0], how)
        else if (/^(D|CR)$/.test(prefix(f)) && !isLedPart(f)) { const d = diodeEnds(c, f); if (d && d.a === n) go(d.k, how) }
        for (const r of regs) if (r.f === f && r.inp === n) go(r.out, how)
        for (const m of muxes) if (m.f === f && m.ins.includes(n)) go(m.out, how)
        const t = polarityFet(c, f, n); if (t) go(t, how)
      }
      return at
    }
    const drain = [...V].flatMap(n => c.on(n).filter(x => isR(x.f) && c.far(x.f, n).some(c.gnd)).map(x => ohm(x.f))).filter((x): x is number => !!x), rd = drain.length ? 1 / drain.reduce((s, r) => s + 1 / r, 0) : undefined
    /** Spannung an VBUS, wenn mehrere Widerstände zugleich Strom liefern: Σ (U − u) / R = u / Ableitwiderstand; wer unter u liegt, liefert nichts. Ohne Ableitwiderstand gilt die höchste Quelle */
    const lift = (l: { v: number; ohm: number }[]): number => {
      if (!rd) return Math.max(...l.map(x => x.v))
      for (let on = l; ;) { const g = (x: { ohm: number }) => 1 / Math.max(x.ohm, 1e-3), u = on.reduce((s, x) => s + x.v * g(x), 0) / (on.reduce((s, x) => s + g(x), 0) + 1 / rd), next = on.filter(x => x.v > u); if (next.length === on.length || !next.length) return u; on = next }
    }
    interface Hit { f: Footprint; text: string; u?: number; sure: boolean; pads: [Footprint, Pad][] }
    const scan = (at: Map<number, string>): Hit[] => {
      const hits: Hit[] = [], mine = new Set([...V].flatMap(n => c.on(n).map(x => x.f)))
      // Widerstände von einer Quelle direkt nach VBUS wirken gemeinsam
      const direct = [...mine].filter(isR).flatMap(f => { const n = c.nets(f).find(k => !V.has(k) && at.has(k)), v = n && c.v(n), r = ohm(f); return v !== undefined && v !== 0 && r !== undefined ? [{ v, ohm: r }] : [] })
      for (const f of mine) {
        if (f === e.f) continue
        const vp = f.pads.filter(p => V.has(p.net)).map(p => [f, p] as [Footprint, Pad]), from = (n: number) => `${c.name(n)} (${at.get(n)})`
        if (/^(D|CR)$/.test(prefix(f)) && !isLedPart(f) && !isBidir(f)) {
          const d = diodeEnds(c, f); if (!d || !V.has(d.k) || !at.has(d.a)) continue
          const v = c.v(d.a); hits.push({ f, sure: d.how !== 'Druck' && v !== undefined, u: v === undefined ? undefined : v - (SCHOTTKY.test(c.text(f)) ? 0.3 : 0.7), pads: vp, text: `${f.ref} (${f.value}) leitet von ${from(d.a)} nach ${c.name(d.k)}` })
        } else if (isFet(c, f)) {
          const x = fetNets(c, f), ch = fetChannel(c, f); if (!x.d || !x.s || !x.sure) continue
          const a = ch === 'P' ? x.d : x.s, k = ch === 'P' ? x.s : x.d, v = c.v(a)
          if (ch && V.has(k) && at.has(a)) hits.push({ f, sure: v !== undefined, u: v === undefined ? undefined : v - 0.7, pads: vp, text: `Body-Diode von ${f.ref} (${f.value}) leitet von ${from(a)} nach ${c.name(k)}` })
          // Kanal statt Body-Diode: Gate fest nach Masse
          else if (ch === 'P' && V.has(a) && at.has(k) && polarityFet(c, f, a) !== undefined) hits.push({ f, sure: c.v(k) !== undefined, u: c.v(k), pads: vp, text: `${f.ref} (${f.value}) bleibt eingeschaltet, sein Gate liegt fest an Masse: Strom fließt von ${from(k)} zurück nach ${c.name(a)}` })
        } else if (isR(f)) {
          const n = c.far(f, vp[0][1].net)[0], v = n ? c.v(n) : undefined, r = ohm(f); if (!n || !at.has(n)) continue
          const load = chips.some(q => q.pads.some(p => V.has(p.net))), u = v !== undefined && r !== undefined ? lift(direct) : undefined, val = rd === undefined ? v : u
          if (val !== undefined && val <= VSAFE0) continue
          hits.push({ f, sure: r !== undefined && val !== undefined && !load, u: load ? undefined : val, pads: vp, text: `${f.ref} (${r !== undefined ? show(r, 'Ω') : f.value}) führt von ${from(n)} nach VBUS` })
        } else if (c.isIC(f)) {
          const g = regs.find(q => q.f === f)
          if (g && V.has(g.inp) && at.has(g.out) && !CHARGER_RE.test(c.text(f)) && !muxes.some(m => m.f === f)) { const v = c.v(g.out); hits.push({ f, sure: v !== undefined, u: v === undefined ? undefined : v - 0.7, pads: vp, text: `${f.ref} (${f.value}) wird vom Ausgang ${from(g.out)} aus rückwärts gespeist, die Diode im Durchgangstransistor leitet zum Eingang ${c.name(g.inp)}` }) }
          const s = STEER.find(([re]) => re.test(c.text(f)))
          let soft = false
          const ways: { p: Pad; x: ReturnType<typeof pulls>[number] }[] = []
          if (s && vp.some(([, p]) => p.num === s[1])) for (const num of s[2]) {
            const p = f.pads.find(q => q.num === num); if (!p?.net) continue
            const up = pulls(p.net).filter(x => at.has(x.to)), mcu = reach(p.net, 100).flatMap(n => c.on(n)).find(x => x.f !== f && c.isIC(x.f) && supplyNets(x.f).some(n => at.has(n)))
            ways.push(...up.filter(x => !ways.some(w => w.x.f === x.f)).map(x => ({ p, x })))
            if (!up.length && mcu && !soft && (soft = true)) hits.push({ f, sure: false, pads: [[f, p]], text: `${mcu.f.ref} ist ohne USB versorgt; schaltet er den Pull-up an seiner USB-Datenleitung ein, leitet die obere Schutzdiode in ${f.ref} nach VBUS. Die Software darf ihn erst einschalten, wenn VBUS anliegt` })
          }
          if (ways.length) {
            // Alle Pull-ups an den Datenleitungen heben VBUS gemeinsam. Fehlt ein Wert, ist nur sicher, was die lesbaren schon schaffen
            const seen = ways.filter(w => w.x.ohm !== undefined || !rd), dark = ways.filter(w => !seen.includes(w)), k = seen.length ? lift(seen.map(w => ({ v: w.x.v - 0.7, ohm: w.x.ohm ?? 0 }))) : undefined, u = dark.length && (k ?? 0) <= VSAFE0 ? undefined : k, l = u === undefined ? dark : seen
            const by = [...new Set(l.map(w => w.p.net))].map(n => { const q = l.filter(w => w.p.net === n); return `${q.map(w => w.x.f.ref).join(' und ')} ${q.length === 1 ? 'zieht' : 'ziehen'} ${c.name(n)} an ${[...new Set(q.map(w => from(w.x.to)))].join(' und ')}` }).join(', ')
            hits.push({ f, sure: u !== undefined, u, pads: [...ways.map((w): [Footprint, Pad] => [f, w.p]), ...vp], text: `${by}${u === undefined ? ' (Wert nicht lesbar)' : ''}; von dort leitet die obere Schutzdiode in ${f.ref} (${f.value}) nach ${c.name(vp[0][1].net)}` })
          }
          if (UART_CHIP.test(c.text(f)) && supplyNets(f).length && supplyNets(f).every(n => V.has(n) || !at.has(n))) {
            const p = f.pads.find(q => q.net && /^RXD?$/.test(role(f, q))), tx = p && others(f, p.net).find(x => c.isIC(x.f) && supplyNets(x.f).some(n => at.has(n)))
            if (p && tx) hits.push({ f, sure: false, pads: [[f, p]], text: `${tx.f.ref} ist ohne USB versorgt und hält ${c.name(p.net)} auf High; über den Eingang ${pin(f, p)} kann ${f.ref} den Strom nach ${c.name(vp[0][1].net)} weitergeben` })
          }
        }
      }
      return hits.filter(h => h.u === undefined || h.u > VSAFE0)
    }
    if (!sure.length && !maybe.length) { for (const f of new Set([...V].flatMap(n => c.on(n).map(x => x.f)))) if (c.isIC(f) && STEER.some(([re]) => re.test(c.text(f)))) for (const p of f.pads) if (V.has(p.net)) mark(f, p, 'ok', 'Die Platine hat keine andere Versorgung, die VBUS anheben könnte'); continue }
    const hits = scan(live(sure)), known = new Set(hits.map(h => h.f)), later = scan(live(srcs)).filter(h => !known.has(h.f)), bad = hits.filter(h => h.sure && !has('supply-backfeed', h.f.ref)), soft = [...hits.filter(h => !h.sure), ...later]
    const why = typeC ? 'Liegt an der Buchse schon Spannung, schaltet ein USB-C-Netzteil oder Rechner VBUS nicht ein: Das Gerät wird nicht versorgt oder nicht erkannt.' : 'Ein USB-Gerät darf keinen Strom in VBUS zurückspeisen; ein ausgeschalteter Rechner wird sonst rückwärts versorgt.'
    if (bad.length) { const h = bad.reduce((a, b) => (b.u ?? 0) > (a.u ?? 0) ? b : a); add('warn', 'vbus-backfeed', `${e.f.ref}: VBUS führt ohne Kabel etwa ${show(h.u!, 'V')}`, `${bad.map(x => x.text).join('; ')}. Erlaubt sind vor dem Anstecken höchstens ${show(VSAFE0, 'V')} (vSafe0V). ${why} Die Spannung ist ohne Belastung gerechnet. Abhilfe: Diode oder Lastschalter mit Rückstromsperre in den Weg setzen.`, `${SRC_VSAFE}${bad.some(x => regs.some(r => r.f === x.f)) ? '; TI SSZT658 „LDO Basics: Preventing Reverse Current" (nachgelesen 2026-12-25)' : ''}${bad.some(x => STEER.some(([re]) => re.test(c.text(x.f)))) ? `; ${STEER.find(([re]) => bad.some(x => re.test(c.text(x.f))))![3]}` : ''}`, [e.f.ref, ...bad.map(x => x.f.ref)], e.f.at, bad.flatMap(x => x.pads)) }
    if (soft.length) { findings.push({ severity: 'info', category: 'Schaltung', rule: 'vbus-backfeed', unknown: true, title: `${e.f.ref}: Rückspeisung in VBUS nicht geprüft`, detail: `${soft.slice(0, 4).map(x => x.text).join('; ')}. ${later.length ? `Das gilt, wenn ${[...new Set(maybe.map(x => x.f.ref))].slice(0, 4).join(', ')} die Platine versorgt; ob das vorkommt, ist hier nicht erkennbar. ` : ''}Vor dem Anstecken darf VBUS höchstens ${show(VSAFE0, 'V')} führen. Ohne Kabel nachmessen.`, source: SRC_VSAFE, refs: [...new Set([e.f.ref, ...soft.map(x => x.f.ref)])], at: e.f.at }); for (const x of soft) for (const [f, p] of x.pads) if (c.isIC(f)) mark(f, p, 'unknown', x.text) }
  }

  // ---------------------------------------------------------------- I²C: genau eine Schiene
  const bus = new Map<string, { n: number; rails: Map<number, Footprint[]> }>(), seenBus = new Set<number>()
  for (const f of c.parts) for (const n of c.nets(f)) {
    if (seenBus.has(n)) continue; seenBus.add(n)
    const m = /(^|[^A-Z])(SDA|SCL)(\d*)($|[^A-Z0-9])/i.exec(c.name(n).split('/').pop()!); if (!m || /I2S|SPI|TFT|LCD|SAI/i.test(c.name(n))) continue
    const rails = new Map<number, Footprint[]>(); for (const x of c.on(n)) if (isR(x.f)) for (const k of c.far(x.f, n)) if ((c.v(k) ?? 0) > 0 && !teiler(k)) rails.set(k, [...rails.get(k) ?? [], x.f])
    bus.set(c.name(n).toUpperCase(), { n, rails })
  }
  const UM = 'NXP UM10204 (I²C-Bus-Spezifikation), Abschnitt 3.1.1 und Bild 3: beide Leitungen über Pull-ups an einer gemeinsamen positiven Versorgung (nachgelesen 2026-12-25)'
  /** Name ohne SDA/SCL und ohne angehängte Spannung (I2C1_SDA_3V3 → I2C1_*) */
  const stem = (s: string) => s.replace(/SDA|SCL/g, '*').replace(/_?\d+V\d*$/, ''), sclOf = (name: string) => {
    // Das Wort kann öfter vorkommen (/SDA_BUS/SDA, SDA_ESDA): jede Stelle einzeln tauschen, die letzte zuerst, dann alle
    const at = [...name.matchAll(/SDA/g)].map(m => m.index).reverse(), exact = [...at.map(i => `${name.slice(0, i)}SCL${name.slice(i + 3)}`), name.replace(/SDA/g, 'SCL')].find(s => bus.has(s)); if (exact) return bus.get(exact)
    // Sonst der einzige Partner, der sich nur in der Spannung unterscheidet; mehrere davon sind die Seiten eines Pegelwandlers
    const l = [...bus].filter(([s]) => stem(s) === stem(name)), scl = l.filter(([s]) => !s.includes('SDA')); return l.length === 2 && scl.length === 1 ? scl[0][1] : undefined
  }
  for (const [name, b] of bus) {
    const vs = [...b.rails.keys()].map(k => c.v(k)!), refs = [...b.rails.values()].flat().map(f => f.ref), at = c.on(b.n)[0].pad.at, two = (l: Map<number, Footprint[]>) => [...l].map(([k, r]) => `${r.map(f => f.ref).join(', ')} nach ${c.name(k)} (${show(c.v(k)!, 'V')})`).join('; ')
    const all: [Footprint, Pad][] = c.on(b.n).filter(x => c.isIC(x.f)).map(x => [x.f, x.pad])
    if (vs.length > 1 && Math.max(...vs) - Math.min(...vs) > 0.35) { add('warn', 'i2c-rail', `${c.name(b.n)}: Pull-ups an verschiedenen Schienen`, `${two(b.rails)}. Im Ruhezustand liegt die Leitung zwischen beiden Spannungen, und Strom fließt von der höheren in die niedrigere Schiene. Nur einen Pull-up bestücken, an der Schiene des Bausteins mit der niedrigsten Versorgung.`, UM, refs, at, all); continue }
    const o2 = name.includes('SDA') ? sclOf(name) : undefined, w = o2 ? [...o2.rails.keys()].map(k => c.v(k)!) : []
    if (vs.length === 1 && w.length === 1 && Math.abs(vs[0] - w[0]) > 0.35) add('warn', 'i2c-rail', `${c.name(b.n)} und ${c.name(o2!.n)}: Pull-ups an verschiedenen Spannungen`, `${two(b.rails)}; ${two(o2!.rails)}. Beide Leitungen eines Busses gehören an dieselbe Schiene.`, UM, [...refs, ...[...o2!.rails.values()].flat().map(f => f.ref)], at, all)
    else if (vs.length) for (const [f, p] of all) { const s = supply(f); mark(f, p, s && vs[0] <= s.max + 0.35 ? 'ok' : 'unknown', s ? `Pull-up an ${show(vs[0], 'V')}, Versorgung ${show(s.max, 'V')}` : `Pull-up an ${show(vs[0], 'V')}, Versorgung nicht bekannt`) }
  }

  // ---------------------------------------------------------------- je Chip
  for (const f of chips) {
    const t = c.text(f), P = pads(f), sup = supply(f), named = c.roles(f).size > 0, at = (re: RegExp) => P.filter(p => re.test(role(f, p)) || re.test(p.num))
    const legs = P.filter(p => /^\d+$/.test(p.num) && !/^(EP|EPAD|GNDPAD|PPAD|PAD|THERMAL)$/.test(role(f, p))), body = legs.length - (coolPad(f, legs) ? 1 : 0), reg = regulatorNets(board, f, c.gnd, c.roles(f)), data = c.data(f)

    // ---------- Logik: unbenutzte Eingänge, Pegel ----------
    const logic = logicInputs(`${f.value} ${f.props.LibRef ?? ''}`, body) ?? logicInputs(t, body)
    if (logic) {
      const inputs = P.filter(p => logic.pins.includes(p.num)), lone = inputs.filter(p => open(f, p))
      if (lone.length) add('warn', 'input-open', `${f.ref} (${f.value}): ${lone.length === 1 ? 'ein Eingang' : `${lone.length} Eingänge`} offen`, `${lone.map(p => pin(f, p)).join(', ')} ${lone.length === 1 ? 'ist' : 'sind'} nicht angeschlossen. Ein offener CMOS-Eingang nimmt irgendeinen Pegel an: Der Ausgang schaltet zufällig, und der Baustein zieht dauerhaft Querstrom. Unbenutzte Eingänge an Masse oder ${sup ? 'die Versorgung' : 'VCC'} legen.`, SRC_CMOS, [f.ref], lone[0].at, lone.map(p => [f, p]))
      const fam = sup && same(sup.min, sup.max) ? inputFamily(t, sup.min) : undefined
      for (const p of inputs) {
        if (lone.includes(p)) continue
        const v = c.v(p.net); if (v !== undefined && !teiler(p.net)) { mark(f, p, 'ok', 'fester Pegel'); continue }
        const net = reach(p.net), rest = net.flatMap(m => c.on(m)).filter(x => x.f !== f && !isR(x.f) && !/^C/.test(prefix(x.f)) && !TP(x.f)), ics = rest.filter(x => c.isIC(x.f)), up = pulls(p.net)
        if (!rest.length && !up.length) { mark(f, p, 'unknown', 'kein treibender Baustein erkennbar'); continue }
        if (rest.every(x => POWERED(x.f) || SWITCH(x.f)) && !up.length) { mark(f, p, 'unknown', 'führt nur zu einem Stecker oder Schalter, ohne festen Ruhepegel auf der Platine'); continue }
        const vs = ics.map(x => supply(x.f, pinNets(x.f)))
        if (!fam || !ics.length || vs.some(x => !x) || rest.length !== ics.length) { mark(f, p, 'unknown', fam ? 'Pegel des Treibers nicht bekannt' : 'Eingangsschwelle bei dieser Versorgung nicht hinterlegt'); continue }
        const top = Math.max(...vs.map(x => x!.max))
        if (top < fam.vih && !up.some(x => x.v >= fam.vih) && !ics.some(x => pinNets(x.f).length > 1)) { const who = ics[0].f; if (!has(/^(logic|aled)-level$/, who.ref, f.ref)) add('warn', 'logic-level', `${who.ref} (${show(top, 'V')}) → ${pin(f, p)}: High wird nicht sicher erkannt`, `An ${c.name(p.net)} liegt kein Baustein mit mehr als ${show(top, 'V')} Versorgung. ${fam.fam} an ${show(sup!.min, 'V')} verlangt für High mindestens ${show(fam.vih, 'V')}. Abhilfe: 74HCT oder 74AHCT an derselben Stelle, oder ein Pegelwandler.`, fam.src, [who.ref, f.ref], p.at, [[f, p]]); else mark(f, p, 'warn', 'High-Pegel zu niedrig') }
        else if (top >= fam.vih) mark(f, p, 'ok', `Pegel bis ${show(top, 'V')}, nötig ${show(fam.vih, 'V')}`)
      }
    }

    // ---------- Operationsverstärker: ungenutzte Kanäle ----------
    const op = opModel(t), ch = op ? op.comp ? undefined : op.pins.ch : body === 8 && OPV_DUAL.test(t) ? [['1', '2', '3'], ['7', '6', '5']] : body === 14 && OPV_QUAD.test(t) ? [['1', '2', '3'], ['7', '6', '5'], ['8', '9', '10'], ['14', '13', '12']] : undefined
    if (ch && (ch.length === 1 || body === (ch.length === 2 ? 8 : 14))) for (const k of ch) {
      const l = k.map(num => P.find(p => p.num === num)); if (l.some(p => !p)) continue
      const [, minus, plus] = l as Pad[], lone = [minus, plus].filter(p => open(f, p))
      if (lone.length) add('warn', 'opamp-open', `${f.ref} (${f.value}): Eingang ${lone.map(p => p.num).join(' und ')} offen`, `${lone.map(p => pin(f, p)).join(', ')} ${lone.length === 1 ? 'ist' : 'sind'} nicht angeschlossen. ${lone.length === 2 ? 'Der unbenutzte Verstärker schwingt oder läuft an die Versorgung, zieht mehr Strom und stört den anderen Kanal.' : 'Ohne festen Pegel am Eingang ist der Ausgang nicht bestimmt.'} Unbenutzten Kanal als Folger schalten: Ausgang an den Minus-Eingang, Plus-Eingang an eine Spannung im Eingangsbereich.`, SRC_OPV, [f.ref], lone[0].at, lone.map(p => [f, p]))
      else for (const p of [minus, plus]) mark(f, p, 'ok', 'angeschlossen; Arbeitspunkt nicht geprüft')
    }

    // ---------- Freigabe, Reset, Schlaf ----------
    for (const k of CTL) if (k.re.test(t)) for (const p of at(k.pin)) {
      const v = c.v(p.net)
      if (open(f, p)) {
        if (k.open === 'an') mark(f, p, 'ok', 'offen ist laut Datenblatt eingeschaltet')
        else if (!has('enable-open', f.ref)) add('warn', 'control-open', `${pin(f, p)} von ${f.value} ist offen`, `${k.why} ${k.open === 'aus' ? 'So bleibt der Baustein abgeschaltet.' : 'Der Pegel ist nicht festgelegt.'}`, k.src, [f.ref], p.at, [[f, p]])
      } else if (k.max !== undefined && v !== undefined && v > k.max * 1.001) add('error', 'pin-max', `${pin(f, p)}: ${show(v, 'V')} bei höchstens ${show(k.max, 'V')}`, `${c.name(p.net)} führt ${show(v, 'V')} (${c.volts.get(p.net)!.how}). ${k.why} Abhilfe: Pin offen lassen, wenn das Datenblatt es erlaubt, oder Spannungsteiler nehmen.`, k.src, [f.ref], p.at, [[f, p]])
      else if (v !== undefined && k.max !== undefined) mark(f, p, 'ok', `${show(v, 'V')}, erlaubt ${show(k.max, 'V')}`)
      else mark(f, p, 'unknown', 'Pegel nicht bekannt')
    }
    for (const [re, pr, src] of PULLED) if (re.test(t)) for (const p of at(pr)) if (open(f, p)) mark(f, p, 'ok', `offen erlaubt: ${src}`)
    for (const [re, pr, src] of DRIVER_IN) if (re.test(t)) for (const p of at(pr)) if (open(f, p)) add('warn', 'input-open', `${pin(f, p)} von ${f.value} ist offen`, 'Der Eingang des Gate-Treibers hat keinen eigenen Pegel. Der Ausgang schaltet zufällig. Unbenutzte Eingänge an Masse legen.', src, [f.ref], p.at, [[f, p]])

    // ---------- verlangte Kondensatoren ----------
    for (const k of PIN_CAPS) if (k.re.test(t)) {
      const l = at(k.pin), P1 = l.length ? l : k.num?.[0] === body ? P.filter(p => p.num === k.num![1] && !role(f, p)) : []
      for (const p of P1.slice(0, 1)) {
        const to = (m: number) => k.to === 'gnd' ? c.gnd(m) : f.pads.some(q => q.net === m && (k.to as RegExp).test(role(f, q))), own = supplyNets(f), v = c.v(p.net)
        if (k.tied && p.net && own.includes(p.net)) { if (v !== undefined && v > 4) add('error', 'pin-cap', `${pin(f, p)} liegt an ${show(v, 'V')}`, `${k.why} Bei ${show(v, 'V')} Versorgung gehört an den Pin nur ein Kondensator nach Masse.`, k.src, [f.ref], p.at, [[f, p]]); else mark(f, p, v === undefined ? 'unknown' : 'ok', v === undefined ? 'Versorgung nicht bekannt' : 'mit der 3,3-V-Versorgung verbunden'); continue }
        const feed = k.tied ? chips.find(q => q !== f && p.net && regulatorNets(board, q, c.gnd, c.roles(q))?.out === p.net) : undefined
        if (feed) { if (own.some(m => (c.v(m) ?? 0) > 4)) add('warn', 'pin-cap', `${pin(f, p)} liegt am Ausgang von ${feed.ref}`, `${k.why} Bei ${show(Math.max(...own.map(m => c.v(m) ?? 0)), 'V')} Versorgung sind so zwei Reglerausgänge verbunden (${c.name(p.net)}). Das Datenblatt sieht hier nur einen Kondensator nach Masse vor.`, k.src, [f.ref, feed.ref], p.at, [[f, p]]); else mark(f, p, 'unknown', `hängt am Ausgang von ${feed.ref}, eigene Versorgung nicht bekannt`); continue }
        const cs = p.net ? caps(p.net, to) : [], sum = cs.reduce((s, x) => s + (faradOf(x) ?? 0), 0), where = k.to === 'gnd' ? 'nach Masse' : 'nach VM'
        if (!cs.length) add('warn', 'pin-cap', `${pin(f, p)} von ${f.value}: Kondensator fehlt`, `${k.why} Verlangt sind ${show(k.farad, 'F')} ${where}. Auf dieser Platine hängt dort keiner.`, k.src, [f.ref], p.at, [[f, p]])
        else if (cs.some(x => !faradOf(x))) mark(f, p, 'unknown', 'Kondensatorwert nicht lesbar')
        else if (sum < k.farad * 0.5) add('warn', 'pin-cap', `${pin(f, p)}: ${show(sum, 'F')} statt ${show(k.farad, 'F')}`, `${k.why} Das Datenblatt nennt ${show(k.farad, 'F')} ${where}.`, k.src, [f.ref, ...cs.map(x => x.ref)], p.at, [[f, p]])
        else mark(f, p, 'ok', `${show(sum, 'F')} ${where}`)
      }
    }

    // ---------- Regler: Rückkopplung ----------
    if (reg) {
      const fb = P.find(p => FB_PIN.test(role(f, p))), vr = vrefFor(f, t)
      if (fb && open(f, fb)) add('error', 'fb-open', `${pin(f, fb)}: Rückkopplung offen`, `Der Rückführpin von ${f.value} hängt an keinem anderen Bauteil. Der Regler kennt seine Ausgangsspannung nicht: Er geht an den Anschlag oder schaltet ab.`, 'Pinname FB/VSENSE; jeder Schaltregler regelt auf die Spannung an diesem Pin (TI SLVS839H, „VSENSE")', [f.ref], fb.at, [[f, fb]])
      else if (fb && reg.out) {
        const d = fb.net === reg.out ? { k: 1, rth: 0 } : boardDivider(board, fb.net, reg.out, c.gnd, m => (c.v(m) ?? 0) > 0), nets = reach(fb.net, 1e9)
        const tied = fb.net === reg.out || nets.some(m => c.on(m).some(x => x.f !== f && c.far(x.f, m).includes(reg.out!)))
        if (!tied && nets.every(m => c.on(m).every(x => x.f === f || isR(x.f) || /^C/.test(prefix(x.f))))) add('error', 'fb-open', `${pin(f, fb)}: keine Verbindung zum Ausgang`, `Am Netz ${c.name(fb.net)} führt kein Widerstand zum Ausgang ${c.name(reg.out)}. Der Regler sieht seine Ausgangsspannung nicht und geht an den Anschlag.`, 'Pinname FB/VSENSE; jeder Schaltregler regelt auf die Spannung an diesem Pin (TI SLVS839H, „VSENSE")', [f.ref], fb.at, [[f, fb]])
        else if (!vr || !d) mark(f, fb, 'unknown', vr ? 'Teiler nicht berechenbar' : 'Referenzspannung nicht bekannt')
        else { const v = fbVout(vr.typ, d), is = c.volts.get(reg.out)?.nom; mark(f, fb, is === undefined ? 'unknown' : Math.abs(v - is) <= 0.1 * is ? 'ok' : 'unknown', `Teiler ergibt ${show(v, 'V')}${is === undefined ? '' : `, Netz ${show(is, 'V')}`}`) }
      }
    }

    // ---------- Analogversorgung ----------
    const an = at(ANALOG), dig = P.some(p => /^(D?VCC|D?VDD|VDDIO|DVDD)\d?$/.test(role(f, p)) && (c.v(p.net) ?? 0) > 0)
    if (dig && an.length && an.every(p => open(f, p)) && !has(/^(mcu-supply-pin|power-pin)$/, f.ref)) add('warn', 'analog-supply', `${pin(f, an[0])}: Analogversorgung offen`, `${f.value} ist digital versorgt, der Analogteil nicht. Er arbeitet dann nicht oder wird über innere Dioden mitversorgt. Üblich ist die Verbindung zur Digitalversorgung über einen Ferrit oder kleinen Widerstand mit 100 nF nach Masse.`, 'TI SCBA004E, Kap. 1 (offene Anschlüsse nehmen einen beliebigen Pegel an, nachgelesen 2026-12-25); Datenblatt des Bausteins, „Recommended Operating Conditions"', [f.ref], an[0].at, an.map(p => [f, p]))

    // ---------- 5-V-Ausgang an einem Baustein ohne 5-V-feste Eingänge ----------
    for (const [re, out, vp, src] of PUSH) if (re.test(t)) for (const p of at(out)) {
      const v = Math.max(0, ...at(vp).map(q => c.v(q.net) ?? 0)); if (v < 4.5 || !p.net) continue
      const rx = others(f, p.net).find(x => NOT_5V.test(c.text(x.f)) || espChip(x.f)), low = pulls(p.net).some(x => c.gnd(x.to))
      if (rx && !low && !has(/level/, rx.f.ref)) add('warn', 'level-5v', `${pin(f, p)} gibt ${show(v, 'V')} an ${pin(rx.f, rx.pad)}`, `${f.value} wird mit ${show(v, 'V')} versorgt, sein Ausgang reicht bis dorthin. ${rx.f.value} verträgt an seinen Eingängen nur etwa seine eigene Versorgung + 0,3 V. Abhilfe: Spannungsteiler, Pegelwandler oder ein Baustein mit eigenem Anschluss für die Logikspannung.`, src, [f.ref, rx.f.ref], p.at, [[f, p], [rx.f, rx.pad]])
    }

    // ---------- übrige Anschlüsse ----------
    // Entwicklungsplatinen haben einen eigenen Regler, die Grenze des Chips gilt am 5-V-Anschluss nicht
    const vmax = /DEV-?KIT|NODE-?MCU|MINI|XIAO|FEATHER|LOLIN|BOARD/i.test(t) ? undefined : data?.vccMax ?? data?.vinMax
    for (const p of P) {
      if (marks.get(f)?.has(p.num)) continue
      const r = role(f, p), v = c.v(p.net), lone = open(f, p)
      if (NC.test(r)) { if (!lone) mark(f, p, 'unknown', 'als unbeschaltet gekennzeichnet, aber angeschlossen'); continue }
      if (GND.test(r) || !named && c.gnd(p.net)) { mark(f, p, c.gnd(p.net) ? 'ok' : 'unknown', c.gnd(p.net) ? 'an Masse' : lone ? 'Masse nicht angeschlossen' : 'liegt nicht an der Platinenmasse'); continue }
      if (reg && p.net && (p.net === reg.inp || SUP.test(r) && p.net === reg.inp)) { mark(f, p, v === undefined || !data?.vinMax ? 'unknown' : v <= data.vinMax ? 'ok' : 'error', v === undefined ? 'Eingangsspannung nicht bekannt' : data?.vinMax ? `${show(v, 'V')}, erlaubt ${show(data.vinMax, 'V')}` : 'höchste Eingangsspannung nicht bekannt'); continue }
      if (reg && p.net && p.net === reg.out) { mark(f, p, v === undefined ? 'unknown' : 'ok', v === undefined ? 'Ausgangsspannung nicht bekannt' : `Ausgang ${show(v, 'V')}`); continue }
      if (SUP.test(r) || !named && v !== undefined && v > 0 && !teiler(p.net)) {
        const cap = p.net ? caps(p.net, c.gnd).length : 0
        mark(f, p, v === undefined || !vmax || !cap ? 'unknown' : v <= vmax ? 'ok' : 'error', v === undefined ? 'Spannung nicht bekannt' : !cap ? 'kein Kondensator nach Masse' : !vmax ? `${show(v, 'V')}; höchste Versorgungsspannung nicht bekannt` : `${show(v, 'V')}, erlaubt ${show(vmax, 'V')}`); continue
      }
      if (!r) { mark(f, p, 'unknown', lone ? 'offen, Funktion nicht bekannt' : 'Funktion nicht bekannt'); continue }
      if (CTLPIN.test(r)) {
        if (lone) { mark(f, p, 'unknown', 'offen; ob das erlaubt ist, steht im Datenblatt'); continue }
        const fixed = v !== undefined && !teiler(p.net), up = pulls(p.net), drv = reach(p.net).flatMap(m => others(f, m)).some(x => c.isIC(x.f) || /^(Q|T)$/.test(prefix(x.f)))
        const level = fixed ? v : up.length ? Math.max(...up.map(x => x.v)) : undefined
        mark(f, p, c.gnd(p.net) || level !== undefined && sup && level <= sup.max + 0.31 ? 'ok' : 'unknown', c.gnd(p.net) ? 'fest an Masse' : level !== undefined ? `Ruhepegel ${show(level, 'V')}${sup ? `, Versorgung ${show(sup.max, 'V')}` : '; Versorgung nicht bekannt'}` : drv ? 'getrieben, Ruhepegel nicht bekannt' : 'kein fester Pegel erkennbar'); continue
      }
      if (lone) { mark(f, p, IO.test(r) ? 'ok' : 'unknown', IO.test(r) ? 'freier Portpin' : 'offen; ob das erlaubt ist, steht im Datenblatt'); continue }
      const ic = reach(p.net, 330).flatMap(m => others(f, m)).filter(x => c.isIC(x.f)), vs = ic.map(x => supply(x.f)?.max)
      if (v === undefined && ic.length && sup && same(sup.min, sup.max) && vs.every(x => same(x, sup.max))) mark(f, p, 'ok', `gleiche Versorgung wie ${[...new Set(ic.map(x => x.f.ref))].slice(0, 3).join(', ')} (${show(sup.max, 'V')})`)
      else mark(f, p, 'unknown', ic.length ? 'Pegel zwischen verschiedenen Versorgungen nicht beurteilt' : 'keine Regel für diesen Anschluss')
    }
  }

  // ---------------------------------------------------------------- MOSFET-Gates ohne Ruhepegel
  for (const f of c.parts) {
    if (c.isIC(f) || !isFet(c, f)) continue
    const x = fetNets(c, f), g = f.pads.find(p => isPin(p) && /^(G|GATE)$/.test(role(f, p))) ?? (x.g && x.sure ? f.pads.find(p => p.net === x.g) : undefined); if (!g) continue
    if (open(f, g)) { if (c.nets(f).length > 1) add('warn', 'gate-open', `${f.ref} (${f.value}): Gate offen`, `${pin(f, g)} ist nicht angeschlossen. Das Gate lädt sich durch Leckströme und Berührung auf, der MOSFET leitet zufällig oder halb und wird heiß.`, SRC_CMOS, [f.ref], g.at); continue }
    if (c.v(g.net) !== undefined && !teiler(g.net)) continue
    const nets = reach(g.net, 1e9), on = nets.flatMap(m => c.on(m)).filter(q => q.f !== f && !TP(q.f)), hold = nets.some(m => c.on(m).some(q => isR(q.f) && c.far(q.f, m).some(k => c.gnd(k) || c.v(k) !== undefined || k === x.s))), act = on.filter(q => !isR(q.f) && !/^C/.test(prefix(q.f)) && !POWERED(q.f) && !SWITCH(q.f))
    if (hold || act.length) continue
    const sw = on.filter(q => SWITCH(q.f)), cn = on.filter(q => POWERED(q.f)), who = [...new Set([...sw, ...cn].map(q => q.f.ref))]; if (!who.length) continue
    if (sw.some(q => c.nets(q.f).length > 2)) continue   // Umschalter: Das Gate liegt immer an einer der beiden Seiten
    // Schalter offen = Gate schwebt sicher; am Stecker kann die Gegenstelle den Pegel halten
    add(sw.length && !cn.length ? 'warn' : 'info', 'gate-open', `${f.ref} (${f.value}): Gate ohne Ruhepegel`, `Das Gate (${c.name(g.net)}) führt nur zu ${who.slice(0, 4).join(', ')}. ${sw.length && !cn.length ? 'Ist der Schalter offen' : 'Ist dort nichts angesteckt'}, schwebt es, und der MOSFET kann halb durchschalten. Üblich sind 10 bis 100 kΩ vom Gate zur Source.`, SRC_CMOS, [f.ref, ...who], g.at)
  }

  // ---------------------------------------------------------------- Tabelle; Befunde anderer Regeln am Anschluss eintragen
  const table: ChipRow[] = []
  for (const f of chips) {
    const P = pads(f), other: string[] = []
    for (const d of done) {
      if (d.severity !== 'error' && d.severity !== 'warn' || !d.refs?.includes(f.ref) || !d.title) continue
      const txt = `${d.title} ${d.detail ?? ''}`, hit = P.filter(p => d.at && Math.hypot(p.at.x - d.at.x, p.at.y - d.at.y) < 1e-6 && Math.hypot(f.at.x - p.at.x, f.at.y - p.at.y) > 1e-6 || d.refs![0] === f.ref && new RegExp(`\\(Pin ${p.num.replace(/[^A-Za-z0-9]/g, '\\$&')}\\)`).test(txt))
      if (hit.length) for (const p of hit) mark(f, p, d.severity, d.title); else other.push(d.title)
    }
    const items = [...(marks.get(f)?.values() ?? [])].sort((a, b) => a.pin.localeCompare(b.pin, 'de', { numeric: true })), num = (s: (x: PinState) => boolean) => items.filter(i => s(i.state)).length
    if (items.length) table.push({ ref: f.ref, value: f.value, pins: items.length, ok: num(s => s === 'ok'), bad: num(s => s === 'warn' || s === 'error'), unknown: num(s => s === 'unknown'), other: [...new Set(other)], items })
  }
  table.sort((a, b) => a.ref.localeCompare(b.ref, 'de', { numeric: true }))
  return { findings, table }
}
/** Regeln, die hier entstehen */
export const CHIP_RULES = new Set(['vbus-backfeed', 'input-open', 'opamp-open', 'control-open', 'pin-max', 'pin-cap', 'fb-open', 'analog-supply', 'level-5v', 'i2c-rail', 'gate-open'])
/** Zusammenfassung als Zeile */
export function chipSummary(t: ChipRow[]): string {
  const s = (k: 'pins' | 'ok' | 'bad' | 'unknown') => t.reduce((a, r) => a + r[k], 0)
  return `${t.length} ${t.length === 1 ? 'Chip' : 'Chips'}, ${s('pins')} Anschlüsse: ${s('ok')} in Ordnung, ${s('bad')} mit Befund, ${s('unknown')} nicht geprüft`
}
/** Tabelle allein, für Werkzeug, Bericht und Oberfläche; done = Befunde der Entwurfsprüfung */
export const chipTable = (board: Board, done: Done[] = []): ChipRow[] => chipReview(board, { done: done.filter(d => !CHIP_RULES.has(d.rule)) }).table
/** Abschnitt für Bericht.md */
export function chipMarkdown(t: ChipRow[]): string {
  if (!t.length) return '## Chip für Chip\n\nKein Baustein erkannt, nichts geprüft.\n'
  const cell = (s: string) => s.replace(/\|/g, '/'), bad = t.flatMap(r => r.items.filter(i => i.state === 'warn' || i.state === 'error').map(i => `- ${r.ref}.${i.pin}${i.name && i.name !== i.pin ? ` (${i.name})` : ''}: ${i.text}`))
  return ['## Chip für Chip', '', `${chipSummary(t)}. „In Ordnung" heißt: Die Regel für diesen Anschluss ist erfüllt.`, '', '| Chip | Anschlüsse geprüft | in Ordnung | Befund | nicht geprüft |', '|---|---|---|---|---|', ...t.map(r => `| ${cell(`${r.ref} ${r.value}`)} | ${r.ok + r.bad} von ${r.pins} | ${r.ok} | ${r.bad} | ${r.unknown} |`), ...(bad.length ? ['', ...bad] : []), ''].join('\n')
}
