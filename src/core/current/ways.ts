// Lastwege: Wie viel Strom kann ein Teil höchstens aus einem Netz ziehen, und welcher Anschluss führt Leistung nach außen?
//
// Grundsatz des Leistungsbaums (tree.ts): Ein Strom gilt nur als vollständig, wenn jedes Teil am Netz einem erkannten Weg mit belegter Obergrenze
// zugeordnet ist. Hier steht die Positivliste dafür. Was sie nicht kennt (Relaiskontakt, Leistungsschalter, Motor, Heizer, unbekannter Baustein),
// kommt als `bad` zurück: Das Netz und alles davor ist dann „mindestens", nie „in Ordnung".
import type { Footprint } from '../model'
import { isEsdArray } from '../circuit/kinds'
import { icDraw } from '../parts/icDraw'
import { faradOf, ohmOf } from '../parts/resolve'
import { prefix } from '../review/derating'
import { diodeNetsOf, LOAD_PART } from './treeParts'
import type { Stages } from './stages'
import { zenerModel, ZENER_RE } from '../sim/models'
import { coilOf, COIL_ANY } from './coil'

export const PROTECT = /TVS|ESD|SM[ABCF8]J?\d|SMDJ|P6KE|1\.5KE|PESD|USBLC|SRV05|SM712/i, ZENER = /ZENER|BZ[TXV]|MMSZ|1N47/i
/** zieht im Gleichstrombetrieb nichts: Kondensator, Messpunkt, Bohrung, Passmarke, Quarz, Antenne, Varistor */
const SILENT = /^(C|EC|CE|TP|H|MH|FID|XTAL|ANT|AE|LOGO|MOV)$/
/** Quarz: am Kürzel Y oder X nur mit Frequenz oder Bauform, Y heißen auch Ventile */
const QUARTZ = /HZ|QUARZ|CRYSTAL|XTAL|OSC|^\d+(\.\d+)?M?( |$)/i, quartz = (f: Footprint) => /^[XY]$/.test(prefix(f)) && QUARTZ.test(`${f.value} ${f.lib}`)
/** Anschlüsse, an denen ein Baustein nur ein Signal führt oder einen Sollwert bekommt (Pinnamen; Ströme im Bereich weniger mA) */
const SIGNAL_PIN = /^(N?EN\w*|N?SHDN\w*|SD|N?STBY|N?SLEEP|MUTE\w*|MODE\d?|SYNC|V?FB\d?|ADJ|COMP\d?|SS|RT|CT|N?SEL\w*|PG|PGOOD|N?RE?SE?T\w*|N?FAULT|N?INT\d?|SDA\w*|SCL\w*|SCK|SCLK|CLK\w*|MOSI|MISO|SDI|SDO|DIN|DOUT|N?CS[AB+-]?|N?SS|TX\w*|RX\w*|CAN[HL]|D[PM+-]|IN[ABHL12+-]|[HL]IN\w*|[+-]IN|IN[+-]|IN[A-D][+-]?|V?REF\w*|ISET\d?|ILIM\w*|PROG|P[A-K]\d{1,2}|(GP)?IO\d+|X(TAL)?(IN|OUT|\d)|OSC\w*|BOOT\d?|N?C|DNC|V?SENSE\w*|IS|IMON|DIM|DET|CLASS|UVLO|OVP|TS|THERM|SWDIO|SWCLK|TCK|TMS|TDI|TDO|A[0-3]|I[AN]?[PN])$/
const COIL_PIN = /^(A[12]|COIL\w*|[+-]|SPULE\w*)$/, CONTACT_PIN = /^(COM\d?|C\d?|NO\d?|NC\d?|[1-4][1-4]|P\d|T\d|OUT|IN)$/
/** Leuchtdioden mit eingebautem Treiber, größter Strom je Stück bei vollem Weiß (A): 3 · 20 mA, mit Weiß 4 · 20 mA (Richtwert aus den Datenblättern dieser Reihen) */
const PIXEL = /WS28(05|1[1-5])|SK68\d\d|SK9822|APA10[24]|NEOPIXEL/i
export const pixelAmps = (s: Stages, f: Footprint): number | undefined => PIXEL.test(s.text(f)) ? /RGBW|6812W|SK6812RGBW/i.test(s.text(f)) ? 0.08 : 0.06 : undefined

/** Nennwerte im Text eines Teils: „Pumpe 12V 3A", „Heizfolie 40W" */
export function ratedOf(text: string): { volts?: number; amps?: number; watts?: number } {
  const t = text.replace(/(\d),(\d)/g, '$1.$2'), get = (u: string) => { const m = new RegExp(`(?:^|[^\\w.])(\\d+(?:\\.\\d+)?)\\s*(m|k)?${u}(?![a-z0-9])`, 'i').exec(t); return m ? +m[1] * (m[2] === 'm' ? 1e-3 : m[2] === 'k' ? 1e3 : 1) : undefined }
  const volts = get('V'), amps = get('A'), watts = get('W'); return { ...(volts ? { volts } : {}), ...(amps ? { amps } : {}), ...(watts ? { watts } : {}) }
}

/** Obergrenze eines Wegs: max = begrenzter Anteil (A), rated = Verbraucher mit bekanntem Strom, bad = Teile ohne Obergrenze */
export interface Way { max: number; rated: Map<Footprint, number>; bad: Set<Footprint> }
/** Netz mit Versorgungsspannung: benannt, eingetragen, von einem Regler oder über verlustlose Teile von dort. Teiler und Schaltknoten zählen nicht */
export const isSupplyNet = (s: Stages, n: number): boolean => { const v = s.c.volts.get(n); return !!v && v.nom !== 0 && !s.c.gnd(n) && v.sources.some(x => x.nom !== 0 && ['name', 'vorgabe', 'regler', 'usb', 'batterie', 'weiter', 'diode', 'umschalter'].includes(x.kind)) }
const nil = (): Way => ({ max: 0, rated: new Map(), bad: new Set() }), bad = (f: Footprint): Way => ({ max: 0, rated: new Map(), bad: new Set([f]) })

export interface Ways {
  /** Strom, den f höchstens aus Netz n zieht (Netz auf U Volt; negativ: der Strom fließt ins Netz hinein, Dioden zählen umgekehrt). plug: was an einem Stecker hängt (A), undefined = nicht bekannt; said: Leistung laut Eingabe */
  way(f: Footprint, n: number, U: number, plug: (f: Footprint, n: number) => number | undefined, said?: (f: Footprint) => number | undefined, stop?: (n: number) => boolean): Way
  /** Teil, über das ein Steckernetz Leistung führen kann; undefined = nur Signale oder begrenzte Ströme */
  drive(n: number): { f: Footprint; kind: 'kontakt' | 'transistor' | 'baustein' | 'schiene' | 'unbekannt' } | undefined
  /** Leuchtdioden in Reihe hinter dem Vorwiderstand r ab Netz n bis Masse oder zu einem Schalter nach Masse; vf: kleinste übliche Flussspannung (V) */
  ledChain(r: Footprint, n: number): { refs: string[]; vf: number; end: number; sw?: Stages['lows'][number] } | undefined
  small(f: Footprint, n: number): boolean; coilNets(f: Footprint): number[]; coilOnly(f: Footprint, n: number): boolean; pinNames(f: Footprint, n: number): string[]
  /** Verbraucher auf der Platine: Motor, Lüfter, Heizer, Lampe – alles mit zwei Anschlüssen, das in keine bekannte Bauteilart fällt */ consumer(f: Footprint): boolean
}

export function waysOf(s: Stages, isRail: (n: number) => boolean): Ways {
  const { c, at, role } = s, far = (f: Footprint, n: number) => c.nets(f).filter(m => m !== n), top = Math.max(12, ...[...c.volts.values()].map(v => Math.abs(v.nom)))
  const isIc = (f: Footprint) => c.isIC(f) || c.pk(f).kind === 'module' || /^(U|IC|A|MOD|N)$/.test(prefix(f))
  const guard = (f: Footprint) => isEsdArray(f) || /^(D|CR|RV|Z|VR|U)$/.test(prefix(f)) && (PROTECT.test(`${f.value} ${f.lib}`) || prefix(f) !== 'U' && ZENER.test(f.value)) || prefix(f) === 'RV' && c.nets(f).length === 2 && !ohmOf(f)
  const small = (f: Footprint, n: number) => { const r = role(f, n); return !!icDraw(s.text(f))?.sure || r.length > 0 && r.every(x => SIGNAL_PIN.test(x)) }
  const consumer = (f: Footprint) => !SILENT.test(prefix(f)) && !quartz(f) && !guard(f) && !isIc(f) && !s.isPlug(f) && c.nets(f).length === 2 && LOAD_PART.test(prefix(f))
  /** Schiene mit eigener Stützung: Was dahinter liegt, rechnet der Baum dort */
  const firm = (n: number) => isRail(n) && at(n).some(f => /^(C|EC|CE)$/.test(prefix(f)) && (faradOf(f) ?? 0) >= 0.9e-7 && c.nets(f).some(m => m !== n && (c.gnd(m) || isRail(m))))
  /** Relais: Netze der Spule. Ohne Pinnamen verrät sie der Schalter nach Masse zusammen mit der Freilaufdiode oder der Schiene am anderen Ende */
  const coilNets = (f: Footprint): number[] => { const l = c.nets(f), named = l.filter(m => role(f, m).some(x => COIL_PIN.test(x))); if (named.length) return named; const sw = l.find(m => s.lows.some(x => x.net === m)); if (sw === undefined) return []; const d = at(sw).map(x => /^(D|CR)$/.test(prefix(x)) ? c.nets(x).find(m => m !== sw && l.includes(m)) : undefined).find(m => m !== undefined), r = d ?? l.find(m => m !== sw && isRail(m)); return r === undefined ? [] : [sw, r] }
  /** Pinnamen des Relais; bloße Nummern 1 bis 9 sagen nichts, 11, 12, 14 sind die genormten Kontakte */
  const pinNames = (f: Footprint, n: number) => role(f, n).filter(x => x && !/^\d$/.test(x))
  /** Ohne Pinnamen: Liegt nur ein Pin des Relais an diesem Spulennetz, führt es nicht zugleich einen Kontakt */
  const coilOnly = (f: Footprint, n: number) => coilNets(f).includes(n) && f.pads.filter(q => q.net === n).length === 1
  const open = (f: Footprint) => /^JP/.test(prefix(f)) && /open/i.test(f.lib) && !/bridged/i.test(f.lib), ctrl = (f: Footprint, n: number) => role(f, n).some(r => /^(G|GATE|B|BASE)\d?$/.test(r))
  const join = (l: Way[]): Way => { const o = nil(); for (const x of l) { o.max += x.max; x.rated.forEach((a, f) => o.rated.set(f, a)); x.bad.forEach(f => o.bad.add(f)) } return o }

  const way: Ways['way'] = (f0, n0, U, plug, said, stop) => {
    let left = 4000; const V = Math.max(Math.abs(U), 0.5)
    // Reihenfolge auf dem Weg: Zwei Transistoren hintereinander nach Masse sind ein Brückenzweig, kein Verbraucher
    const rest = (m: number, via: Footprint, path: number[], sw: number): Way => {
      if (c.gnd(m)) return sw > 1 ? nil() : bad(via)
      if (path.includes(m) || stop?.(m)) return nil()
      if (firm(m)) return sw > 1 ? nil() : bad(via)
      if (path.length > 12 || left-- < 0) return bad(via)
      return join(at(m).filter(x => x !== via).map(x => one(x, m, [...path, m], sw)))
    }
    const on = (f: Footprint, n: number, path: number[], sw: number, to = far(f, n)) => join(to.map(m => rest(m, f, path, sw)))
    const one = (f: Footprint, n: number, path: number[], sw: number): Way => {
      const p = prefix(f), r = role(f, n)
      // Lötfahne oder Schraubanschluss: Was außen daran hängt, weiß nur der Nutzer
      if (s.lug(f)) { const a = plug(f, n); return a === undefined ? bad(f) : a ? { max: 0, rated: new Map([[f, a]]), bad: new Set() } : nil() }
      // Z-Diode an der Schiene: unter ihrer Spannung still, darüber leitet sie
      if (/^(D|CR|Z|ZD|VR)$/.test(p) && c.nets(f).length === 2 && ZENER_RE.test(s.text(f)) && !PROTECT.test(`${f.value} ${f.lib}`)) { const d = diodeNetsOf(c.board, f), uz = zenerModel(s.text(f))?.el.bv; if (n === d.a || s.zeners.some(z => z.d === f) || d.k !== n || !s.low(d.a ?? 0) || uz !== undefined && U <= 1.05 * uz) return nil(); return bad(f) }
      if (SILENT.test(p) || guard(f) || open(f) || quartz(f) && !s.isPlug(f)) return nil()
      const w = /^(K|RL|RE)$/.test(p) && coilNets(f).length && !coilNets(f).includes(n) ? undefined : said?.(f); if (w !== undefined) return { max: 0, rated: new Map([[f, w / V]]), bad: new Set() }
      if (s.isPlug(f)) { const a = plug(f, n); return a === undefined ? bad(f) : a ? { max: 0, rated: new Map([[f, a]]), bad: new Set() } : nil() }
      const px = pixelAmps(s, f); if (px !== undefined) return r.some(s.supply) ? { max: 0, rated: new Map([[f, px]]), bad: new Set() } : nil()
      if (/^(R|RV|RN|RP)$/.test(p)) { const R = ohmOf(f); if (!R) return on(f, n, path, sw); const o = on(f, n, path, 0), lim = V / R, sum = o.max + [...o.rated.values()].reduce((k, a) => k + a, 0); return o.bad.size || sum > lim ? { max: lim, rated: new Map(), bad: new Set() } : o }
      if (/^(D|CR|LED|BR)$/.test(p)) { if (c.nets(f).length > 3) return bad(f); const d = diodeNetsOf(c.board, f), [from, to] = U < 0 ? [d.k, d.a] : [d.a, d.k]; return n === to || from !== n && c.nets(f).length === 2 ? nil() : on(f, n, path, sw, far(f, n).filter(m => m === to)) }
      if (/^(F|FU|FB|L|DR|NT|JP|SW|S|RT|NTC|PTC)$/.test(p)) return on(f, n, path, sw)
      if (/^(Q|T)$/.test(p) && c.nets(f).length <= 3 && c.nets(f).some(m => ctrl(f, m))) return ctrl(f, n) && r.some(x => /^G/.test(x)) ? nil() : on(f, n, path, sw + 1, far(f, n).filter(m => !ctrl(f, m)))
      if (/^(K|RL|RE)$/.test(p)) { const r = pinNames(f, n), coil = coilNets(f), only = { max: 1.1 * (coilOf(s.text(f))?.w ?? COIL_ANY.max) / V, rated: new Map(), bad: new Set<Footprint>() }; if (r.some(Boolean) ? coil.includes(n) && r.every(x => !x || COIL_PIN.test(x)) : coilOnly(f, n)) return only; if (coil.includes(n) && !r.some(Boolean)) return join([only, on(f, n, path, sw, far(f, n).filter(m => !coil.includes(m)))]); if (coil.length && !r.some(Boolean)) return on(f, n, path, sw, far(f, n).filter(m => !coil.includes(m))); if (r.length && r.every(x => CONTACT_PIN.test(x))) return on(f, n, path, sw, far(f, n).filter(m => role(f, m).every(x => CONTACT_PIN.test(x)))) }
      if (p === 'BZ') return { max: 0.6 / V, rated: new Map(), bad: new Set() }
      if (isIc(f)) { if (r.some(s.supply) && !small(f, n)) return bad(f); const d = icDraw(s.text(f)); return r.some(s.supply) && d ? { max: d.max / 1000 + Math.min(d.out, 0.2), rated: new Map(), bad: new Set() } : small(f, n) ? nil() : bad(f) }
      if (consumer(f)) { const q = ratedOf(f.value), a = q.amps ?? (q.watts !== undefined ? q.watts / (q.volts ?? V) : undefined); if (a) return { max: 0, rated: new Map([[f, a]]), bad: new Set() } }
      return bad(f)
    }
    return one(f0, n0, [n0], 0)
  }

  const drive: Ways['drive'] = start => {
    const seen = new Set([start])
    const from = (n: number): ReturnType<Ways['drive']> => {
      for (const f of at(n)) {
        const p = prefix(f), r = role(f, n); if (s.isPlug(f) || SILENT.test(p) || quartz(f) || guard(f) || open(f) || c.nets(f).length === 1) continue
        const go = (to: number[], hit?: ReturnType<Ways['drive']>): ReturnType<Ways['drive']> => { for (const m of to) { if (c.gnd(m) || seen.has(m)) continue; if (isRail(m)) return hit ?? { f, kind: 'schiene' }; seen.add(m); const x = from(m); if (x) return x } return undefined }
        let x: ReturnType<Ways['drive']>
        if (/^(R|RV|RN)$/.test(p)) { const R = ohmOf(f); if (R && top / R > 0.05) x = go(far(f, n)) }
        else if (/^(F|FU|FB|L|DR|NT|JP|SW|S|RT|NTC|PTC)$/.test(p)) x = go(far(f, n))
        // Eine Diode speist nur in Flussrichtung: Die Freilaufdiode zur Schiene macht aus dem Netz keinen Ausgang
        else if (/^(D|CR|LED)$/.test(p) && c.nets(f).length <= 3) { const d = diodeNetsOf(c.board, f); x = d.k === n ? go(far(f, n)) : go(far(f, n).filter(m => !isRail(m))) }
        else if (/^(Q|T)$/.test(p) && c.nets(f).length <= 3 && c.nets(f).some(m => ctrl(f, m))) { if (ctrl(f, n)) continue; const to = far(f, n).filter(m => !ctrl(f, m)); x = to.some(m => s.low(m)) ? { f, kind: 'transistor' } : go(to, { f, kind: 'transistor' }) }
        else if (/^(K|RL|RE)$/.test(p)) { if (coilOnly(f, n)) continue; x = go(far(f, n).filter(m => !coilOnly(f, m)), { f, kind: 'kontakt' }) }
        else if (isIc(f)) { if (small(f, n) || r.some(s.supply)) continue; x = { f, kind: 'baustein' } }
        else if (consumer(f)) x = go(far(f, n)); else x = { f, kind: 'unbekannt' }
        if (x) return x
      }
      return undefined
    }
    return from(start)
  }
  const isLed = (f: Footprint) => /^(D|LED|CR)$/.test(prefix(f)) && c.nets(f).length === 2 && (prefix(f) === 'LED' || c.pk(f).kind === 'chipLED' || /LED/i.test(`${f.value} ${f.lib}`))
  // Flussspannung bei kleinem Strom, Richtwerte: rot bis gelb 1,8 V, blau, grün und weiß 2,7 V; ohne Farbe gilt der kleinere Wert, damit der Strom nicht zu klein wird
  const ledV = (f: Footprint) => /BLUE|BLAU|WHITE|WEI(SS|ß)|GREEN|GR(Ü|UE)N/i.test(`${f.value} ${f.descr ?? ''}`) ? 2.7 : /INFRA|\bIR\b/i.test(`${f.value} ${f.descr ?? ''}`) ? 1.1 : 1.8
  const ledChain: Ways['ledChain'] = (r, n0) => { const refs: string[] = []; let n = n0, from = r, vf = 0; for (let k = 0; k < 30; k++) { const l = at(n).filter(x => x !== from && !/^(C|TP)$/.test(prefix(x))); if (l.length !== 1 || !isLed(l[0])) return undefined; const d = diodeNetsOf(c.board, l[0]); if (d.a !== n || d.k === undefined) return undefined; refs.push(l[0].ref); vf += ledV(l[0]); from = l[0]; n = d.k; if (c.gnd(n)) return { refs, vf, end: n }; const sw = s.lows.find(x => x.net === n); if (sw) return { refs, vf, end: n, sw } } return undefined }
  return { way, drive, ledChain, small, consumer, coilNets, coilOnly, pinNames }
}
