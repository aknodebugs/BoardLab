// Wer speist und wer wird gespeist: geschaltete Ausgänge (dort darf nie ein Netzteil dran), Verpolschutz-MOSFET, und was bei vertauschtem
// Plus und Minus leitet. Gemeinsame Grundlage für Energiepfad (power.ts), Beschaltung (wiring.ts) und Inbetriebnahme-Checkliste.
import type { Footprint } from '../model'
import { netLeaf } from '../netNames'
import { ohmOf } from '../parts/resolve'
import { capKind, fetChannel, fetNets, isFet, prefix, type LimitCtx } from './derating'
import { diodeEnds, isBidir, isLedPart } from './diodes'
import { regulatorNets } from './voltages'

/** P-Kanal-MOSFET als Verpolschutz: Drain am Eingang, Source an der Last, Gate fest nach Masse. Liefert das Netz an der Source. */
export function polarityFet(c: LimitCtx, f: Footprint, n: number): number | undefined {
  if (!isFet(c, f) || fetChannel(c, f) === 'N') return undefined
  const x = fetNets(c, f); if (x.d !== n || !x.s || !x.g || c.gnd(x.s)) return undefined
  return c.gnd(x.g) || c.on(x.g).some(q => prefix(q.f) === 'R' && c.far(q.f, x.g!).some(c.gnd)) ? x.s : undefined
}

/** Nummerierte Lastausgänge und Motorphasen: LOAD1_N, OUT2, MOT3, LAST1, PH_A … (VMOT und VOUT zählen nicht) */
const LOAD_NAME = /^\d?(S?PH|PHASE|SH)_?[ABCUVW](_.*)?$|^(LOAD|LAST|OUT|MOT|MOTOR|FAN|VALVE|VENTIL|RELAIS?|LAMP|PUMP)_?\d+([_+-].*|[A-Z]?)$/i
const OUT_ROLE = /^([ABUVW]?V?OUT[A-DUVW]?\d{0,2}[+-]?|[ABUVW]?O[1-8]|SW\d?|LX\d?|PH(ASE)?\d?|S[HW]?[ABCUVW]|M(OT)?[AB]?[1-4+-])$/
/**
 * Netze hinter einem Schalter: Netz → was dort schaltet. Wer sie speist, treibt Strom rückwärts durch Body- oder Freilaufdiode.
 * Netze mit bekannter eigener Quelle (USB, Akku, Regler, eingetragene Spannung) gehören nie dazu.
 */
export function switchedNets(c: LimitCtx): Map<number, string> {
  const out = new Map<number, string>(), put = (n: number | undefined, why: string, sure = false) => { if (n && !c.gnd(n) && !(sure ? made(n) : own(n)) && !out.has(n)) out.set(n, why) }
  const own = (n: number) => !!c.volts.get(n)?.sources.some(s => !s.doubt && ['usb', 'batterie', 'regler', 'vorgabe', 'umschalter'].includes(s.kind) || s.kind === 'name' && !s.doubt && !LOAD_NAME.test(netLeaf(c.board.nets[n] ?? '')))
  /** An der Mitte einer Halbbrücke und am Ausgang eines Bausteins ändert eine eingetragene Spannung nichts: Sie beschreibt den Ausgang, sie speist ihn nicht */
  const made = (n: number) => !!c.volts.get(n)?.sources.some(s => !s.doubt && ['usb', 'batterie', 'regler', 'umschalter'].includes(s.kind))
  /** Masse, auch über einen Messwiderstand bis 1 Ω */
  const low = (n?: number) => !!n && (c.gnd(n) || c.on(n).some(q => prefix(q.f) === 'R' && (ohmOf(q.f) ?? 9) <= 1 && c.far(q.f, n).some(c.gnd)))
  const fets = c.parts.filter(f => isFet(c, f)).map(f => ({ f, ...fetNets(c, f), ch: fetChannel(c, f) })), upper = new Set(fets.filter(x => x.ch !== 'P').map(x => x.s))
  for (const f of c.parts) {
    if (isFet(c, f)) {
      const x = fets.find(y => y.f === f)!, ch = x.ch; if (!x.d || !x.s || x.d === x.s) continue
      // Mitte einer Halbbrücke: Source des oberen am Drain des unteren Transistors
      if (ch !== 'P' && upper.has(x.d) && !c.gnd(x.d)) put(x.d, `Halbbrücke mit ${f.ref}`, true)
      else if (ch !== 'P' && low(x.s)) put(x.d, `Drain von ${f.ref}`)
      // High-Side-Schalter: Gate-Widerstand zur Source, und die Source hängt an der Versorgung
      else if (ch === 'P' && polarityFet(c, f, x.d) === undefined && x.g && c.on(x.g).some(q => /^(R|D|ZD|DZ)$/.test(prefix(q.f)) && c.far(q.f, x.g!).includes(x.s!))) put(x.d, `Drain von ${f.ref}`)
    } else if (/^(Q|T)$/.test(prefix(f))) {
      const r = c.roles(f), by = (re: RegExp) => f.pads.find(p => p.net && re.test(r.get(p.num) || p.num.toUpperCase()))?.net, k = by(/^(C|COLLECTOR)$/), e = by(/^(E|EMITTER)$/)
      if (k && e && k !== e && (low(e) || (c.v(e) ?? 0) > 0)) put(k, `Kollektor von ${f.ref}`)
    } else if (c.isIC(f) && !regulatorNets(c.board, f, c.gnd, c.roles(f))) {
      const r = c.roles(f); for (const p of f.pads) if (p.net && OUT_ROLE.test(r.get(p.num) ?? '')) put(p.net, `Ausgang von ${f.ref}`, true)
    } else if (/^(K|RL|RLY|REL|RELAY)$/.test(prefix(f))) for (const n of c.nets(f)) if (c.v(n) === undefined && !/IN|SUP|PWR|VCC|VDD|BAT/i.test(netLeaf(c.board.nets[n] ?? ''))) put(n, `Anschluss von ${f.ref}`)
  }
  c.board.nets.forEach((s, n) => { if (n && s && LOAD_NAME.test(netLeaf(s)) && c.on(n).length && !c.parts.some(f => c.isIC(f) && regulatorNets(c.board, f, c.gnd, c.roles(f))?.inp === n)) put(n, 'Lastausgang nach dem Netznamen') })
  // hinter Messwiderstand oder Sicherung ist es derselbe Ausgang; eine Drossel führt beim Aufwärtswandler zum Eingang und zählt nicht
  for (const [n, why] of out) for (const { f } of c.on(n)) { const far = c.far(f, n), p = prefix(f); if (far.length === 1 && (/^(F|FU|FB)$/.test(p) || p === 'R' && (ohmOf(f) ?? 99) <= 1)) put(far[0], `${why}, über ${f.ref}`) }
  return out
}

/** Was bei vertauschtem Plus und Minus leitet. hard = Strompfad nur aus Dioden, also ein Kurzschluss der Quelle; sonst einzelnes Bauteil, das Schaden nimmt */
export interface ReverseLoad { f: Footprint; hard: boolean; /** Strompfad in Worten, von Masse zum Eingang */ path: string }
/** nets = Netze, die direkt am Anschluss hängen, zuerst das des Anschlusses; skip = Schutzbauteile. Bei falscher Polung liegt der Eingang unter Masse: Strom fließt von Masse hierher. */
export function reverseLoads(c: LimitCtx, nets: number[], skip: Set<Footprint>): ReverseLoad[] {
  const out: ReverseLoad[] = [], seen = new Set<Footprint>(skip), way = new Map<number, string[]>(nets.map((n, i) => [n, i ? [c.name(n), c.name(nets[0])] : [c.name(n)]])), queue = [...nets], start = new Set(nets)
  const text = (n: number, first: string) => ['GND', first, ...way.get(n)!].join(' → ')
  for (let i = 0; i < queue.length && i < 200; i++) {
    const n = queue[i], next = (m: number, via: string) => { if (!way.has(m) && !c.gnd(m)) { way.set(m, [c.name(m), via, ...way.get(n)!]); queue.push(m) } }
    for (const { f, pad } of c.on(n)) {
      if (seen.has(f)) continue
      const p = prefix(f), far = c.far(f, n)
      if (isFet(c, f)) {
        const x = fetNets(c, f), ch = fetChannel(c, f) ?? (x.s && c.gnd(x.s) ? 'N' : undefined); if (!x.d || !x.s || !ch) continue
        // Die Body-Diode leitet beim N-Kanal von Source nach Drain, beim P-Kanal von Drain nach Source
        const [k, a] = ch === 'N' ? [x.d, x.s] : [x.s, x.d]; if (k !== n) continue
        seen.add(f); if (c.gnd(a)) out.push({ f, hard: true, path: text(n, `Body-Diode ${f.ref}`) }); else next(a, `Body-Diode ${f.ref}`)
      } else if (/^(D|ZD|DZ|CR|TVS)$/.test(p) && !isLedPart(f)) {
        const e = isBidir(f) ? undefined : diodeEnds(c, f); if (!e || e.how === 'Druck' || e.k !== n) continue
        seen.add(f); if (!c.gnd(e.a)) next(e.a, f.ref)
        else if (!start.has(n)) out.push({ f, hard: true, path: text(n, f.ref) }) // direkt am Eingang: Schutzdiode, siehe power.ts
      } else if (/^C/.test(p)) {
        if (far.some(c.gnd) && ['elko', 'tantal', 'polymer'].includes(capKind(c, f))) { seen.add(f); out.push({ f, hard: false, path: `${f.ref} (gepolter Kondensator) an ${c.name(n)}` }) }
      } else if (c.isIC(f)) {
        seen.add(f); out.push({ f, hard: false, path: text(n, `Schutzdioden in ${f.ref}${c.roles(f).get(pad.num) ? ` (${c.roles(f).get(pad.num)})` : ''}`) })
      } else if (far.length === 1 && (/^(F|FU|FB|L)$/.test(p) || p === 'R' && (ohmOf(f) ?? 99) <= 1)) { seen.add(f); next(far[0], f.ref) }
    }
  }
  return out
}
