// Schaltet dieser Transistor, oder regelt er? I² · Rds(on) gilt nur für einen Schalter. Regelt ein Operationsverstärker, eine Referenz oder ein
// Potentiometer das Gate, liegt am Transistor die Spannung, die der Last fehlt, und der Verlust ist U · I: leicht das Hundertfache.
//
// „schaltet" ist die Ausnahme und braucht einen Beleg: bekannter Gate-Treiber, Ausgang eines Controllers oder Logikbausteins direkt oder über einen kleinen
// Widerstand, Taster, fester Pegel, der ihn sicher öffnet, oder Drossel mit Freilauf am Transistor. Jeder Zweifel geht vor: ein Rückweg von der Lastseite zum
// Gate oder zur Vorstufe, ein nennenswertes R · C davor, ein Baustein, den nur der Pinname zum Treiber macht. Dann ist der Zustand offen, mit Frage.
import { kindPrefix } from '../model'
import type { Footprint } from '../model'
import { icDraw } from '../parts/icDraw'
import { faradOf, ohmOf } from '../parts/resolve'
import { isSolidState } from '../review/coil'
import { opModel, ZENER_RE } from '../sim/models'

export interface GateUse { state: 'schaltet' | 'linear' | 'offen'; /** was das Gate steuert, als Satzteil */ by: string; /** Pegel liegt dauernd fest an, kein Schaltsignal */ fixed?: true; /** offen, weil etwas für Linearbetrieb spricht: Die Spannung an der Last zu erfragen lohnt */ ask?: true; /** Umschalter: Eine zweite Quelle sperrt ihn, rückwärts führt er dann nichts */ other?: true; /** schaltet im Dauerbetrieb voll durch, lädt beim Einschalten aber im Linearbetrieb */ inrush?: true }
/** Regelt er, oder spricht etwas dafür? */
export const mayRegulate = (u: GateUse): boolean => u.state === 'linear' || u.state === 'offen' && !!u.ask
export interface GateCtx {
  on(n: number): Footprint[]; nets(f: Footprint): number[]; roles(f: Footprint): Map<string, string>; text(f: Footprint): string; name(n: number): string
  volts(n: number): number | undefined; gnd(n: number): boolean; cls(f: Footprint): string | undefined; channel(f: Footprint): 'N' | 'P' | undefined
}
const prefix: (f: Footprint) => string = kindPrefix
const CTRL = /^(G|GATE|B|BASE)\d?$/, SRC = /^(S|SOURCE|E|EMITTER)\d?$/, DRN = /^(D|DRAIN|C|COLLECTOR)\d?$/
const REFERENCE = /TLV?A?43[12]|LMV43[12]|[AK]A?431|AP431|AZ431|LM[123]?[23]36(?!\d)|LM4040|LM385/
const OPTO = /PC8[1-4]\d|EL8[1-4]7|EL357|LTV-?\d{3}|TLP\d{3}|4N[23]\d|CNY17|6N13\d|MOC\d|VO\d{4}|HCPL|ACPL|FOD\d/
/** Gate-Treiber, Taktgeber und Zeitgeber nach Reihe */
const DRIVER = /(?<![A-Z0-9])(IR[S]?2\d{2,4}|UCC?2[17]\d|UCC5\d|TC4[24]\d|MCP14\d|LM51\d\d|FAN[37]\d|IXD|A3[39]\d\d|A49\d\d|DRV8\d|MIC4[0-4]\d\d(?!\d)|EG2\d|HIP4|ADP3[146]\d\d(?!\d)|1ED|2ED|SI82|[SU]G?C?[123][58]\d\d|KA3[58]\d\d|TL[45]94|(NE|LM|TLC|ICM7|SA|NA|SE)55[56]|7555)/
/** Einschaltbegrenzer und ideale Dioden: im Dauerbetrieb voll durchgeschaltet; die Begrenzer laden beim Einschalten im Linearbetrieb */
const HOTSWAP = /(?<![A-Z0-9])(LM506[0-9]|LM5066|LTC42[1-8]\d|TPS24[0-9]{2}|ADM1[12]7\d|MAX59[0-9]{2}|LT4363|LT1641)/, IDEAL = /(?<![A-Z0-9])(LTC4(35|41|36|37)\d|LM7431\d|LM5050|LM5051|MAX1624)/
/** Ab dieser Zeitkonstante vor dem Gate (s) folgt es einem PWM-Signal nicht mehr sicher: ein Viertel der Periode bei 25 kHz (Richtwert). Darin zählt die Gate-Kapazität mit 2 nF */
const SLOW = 1e-5, CISS = 2e-9
/** Anschlüsse, die nur für Gates da sind, und solche von Akkuwächtern */
const GATE_PIN = /^(HO|LO|HOUT|LOUT|GATE\w*|[HLUTB]?GATE\w*|G[HL][A-C]?|HG|LG|DRV\w*|[HL]DRV|[TB]G|D[HL]|G|OD|OC|DO|CO|DSG|DCHG|CHG|BATDRV|ACDRV|PGATE|NGATE|N?DRIVE)\d?$/
/** Anschlüsse, die es nur an einem Controller gibt */
const LOGIC_PIN = /^(P[A-K]\d+|(GP)?IO_?\d+|GP\d+)$/
/** Akkuwächter schalten ihre Transistoren: erkennbar am Paar aus Entlade- und Ladeanschluss */
const GUARD = [/^(OD|DO|DOUT|DSG|DCHG)$/, /^(OC|CO|COUT|CHG)$/], BRIDGE = [/^(HO|HG|HOUT|GH|DH|UG|TG|HDRV|HGATE|UGATE|GATEH|DRVH)[A-C1-3]?$/, /^(LO|LG|LOUT|GL|DL|BG|LDRV|LGATE|GATEL|DRVL)[A-C1-3]?$/]
const SUPPLY = /^\+?(V(CC|DD|S|IN|BB|BAT|P|\+)\w?[+]?|VCC\d|AVDD|DVDD|V\+)$/
const INPUT_PIN = /^([+-]?IN\d?[+-]?|[1-4]?IN[+-]|V?SENSE\w*|V?FB\d?|CS\w*|ADC\w*|IS\w*|UVLO|OVP)$/
const ANALOG_NET = /DAC|ANALOG|SOLLWERT|SETPOINT/i

interface Seen { linear?: string; switched?: string; /** spricht gegen den Schaltbetrieb: geht jedem Beleg vor */ doubt?: string; /** nicht erkanntes Teil an der Ansteuerung */ open?: string; /** schwacher Grund, zählt nur ohne Beleg */ weak?: string; inrush?: true; /** höchste und kleinste Spannung, auf die das Gate gezogen werden kann */ top: number; low: number; blindTop: boolean; boost: boolean }
/** Wie wird dieser Transistor gesteuert? Mehrere Gates in einem Gehäuse: das ungünstigste zählt */
export function gateUse(c: GateCtx, f: Footprint): GateUse {
  const role = (g: Footprint, n: number) => { const r = c.roles(g); return g.pads.filter(p => p.net === n).map(p => (r.get(p.num) ?? '').toUpperCase()) }
  const nets = c.nets(f), gates = nets.filter(n => role(f, n).some(r => CTRL.test(r))); if (!gates.length) return { state: 'offen', by: 'die Anschlüsse sind nicht benannt' }
  const low = (n: number, k = 0): boolean => c.gnd(n) || k < 3 && c.on(n).some(g => /^R/.test(prefix(g)) && (ohmOf(g) ?? 9) <= 1 && c.nets(g).some(m => m !== n && low(m, k + 1)))
  const one = (g: number): GateUse => {
    const tail = /\d$/.exec(role(f, g).find(r => CTRL.test(r)) ?? '')?.[0], pin = (re: RegExp) => nets.find(n => n !== g && role(f, n).some(r => re.test(r) && (gates.length < 2 || !tail || r.endsWith(tail))))
    const s = pin(SRC), d = pin(DRN), bjt = c.cls(f) === 'bjt' || role(f, g).some(r => /^B/.test(r)), P = c.channel(f) === 'P', out: Seen = { top: -Infinity, low: Infinity, blindTop: false, boost: false }, seen = new Set<number>()
    /** Versorgung eines Bausteins: Über sie führt keine Rückführung */
    const rail = (n: number) => c.on(n).some(x => x !== f && /^(U|IC|MOD)$/.test(prefix(x)) && role(x, n).some(y => SUPPLY.test(y)))
    /** Netze der geregelten Seite: Was von dort auf die Ansteuerung zurückführt, ist eine Rückführung */
    const load = [...(P ? [d] : [s, ...(s === undefined || low(s) ? [d] : [])])].filter((n): n is number => n !== undefined && !c.gnd(n))
    const linked = (n: number, k = 0, past = new Set<number>([g]), side = load): boolean => side.includes(n) || k < 4 && !past.has(n) && c.volts(n) === undefined && !rail(n) && (past.add(n), c.on(n).some(x => /^(R|RV|L|F|FB|D|NT|JP)$/.test(prefix(x)) && c.nets(x).some(m => m !== n && !c.gnd(m) && linked(m, k + 1, past, side))))
    /** Drossel mit Freilauf am Schaltknoten: Nur ein Schaltregler braucht beides. Eine Schiene mit fester Spannung oder Stützkondensator ist keiner, auch wenn dort die Drossel eines anderen Wandlers sitzt */
    const coil = load.some(n => c.volts(n) === undefined && !c.on(n).some(x => /^(C|EC|CE)$/.test(prefix(x)) && (faradOf(x) ?? 0) >= 9e-8 && c.nets(x).some(c.gnd)) && c.on(n).some(x => x !== f && prefix(x) === 'L' && c.nets(x).length === 2) && c.on(n).some(x => x !== f && (/^(D|CR)$/.test(prefix(x)) && !ZENER_RE.test(c.text(x).toUpperCase()) || /^(Q|T|M)$/.test(prefix(x)) && role(x, n).some(y => SRC.test(y) || DRN.test(y)) && !c.nets(x).some(m => m !== n && (m === s || m === d)))))
    /** Ein Relais wird nicht mit PWM betrieben: Ein Filter vor dem Gate verzögert es nur */
    const relay = [s, d].some(n => n !== undefined && !c.gnd(n) && c.on(n).some(x => x !== f && (/^(K|RL|RLY|REL)$/.test(prefix(x)) || c.cls(x) === 'relay') && !isSolidState(x) && role(x, n).some(y => /^(A[12]|COIL[-_ ]?[12+-]?)$/.test(y))))
    const isChip = (x: Footprint) => /^(U|IC|A|MOD|N|PS|VR)$/.test(prefix(x)) || ['ic', 'mcu', 'module', 'ldo', 'switcher', 'psu'].includes(c.cls(x) ?? '')
    // Anstiegsbegrenzung: Kondensator zwischen Drain und Gate eines P-Kanals, hinter dem nur die Versorgung von Bausteinen liegt. Die schaltet niemand mit PWM
    const feed = (y: string) => SUPPLY.test(y) || /^V_?(IO|DDIO|CCIO|CC_?RF|BCKP)$/.test(y), ramp = (x: Footprint) => P && d !== undefined && c.nets(x).includes(g) && c.nets(x).includes(d), slope = P && d !== undefined && c.on(d).some(x => /^(C|EC|CE)$/.test(prefix(x)) && ramp(x)) && c.on(d).some(x => isChip(x) && role(x, d).some(feed)) && c.on(d).every(x => x === f || /^(C|EC|CE|R|TP|H|FID)$/.test(prefix(x)) || /^FB$/.test(prefix(x)) || isChip(x) && role(x, d).every(y => feed(y) || INPUT_PIN.test(y)))
    /** Eingänge zum Ausgang an diesem Netz: bei mehreren Kanälen nur die desselben Kanals */
    const inputs = (x: Footprint, n: number) => { const l = c.nets(x), ch = role(x, n).map(y => /^V?O(?:UT)?([A-D1-4])$|^([1-4])OUT$/.exec(y)).find(Boolean), k = ch?.[1] ?? ch?.[2], own = k ? l.filter(m => role(x, m).some(y => y.includes('IN') && y.includes(k))) : []; return own.length ? own : l }
    /** Misst dieser Baustein die Lastseite, auch über einen Messverstärker davor? */
    const senses = (x: Footprint, n: number, k = 0): boolean => inputs(x, n).some(m => m !== n && m !== g && !c.gnd(m) && !role(x, m).every(y => SUPPLY.test(y)) && (linked(m) || k < 2 && c.volts(m) === undefined && c.on(m).some(y => y !== x && isChip(y) && role(y, m).some(z => /^V?O(UT)?[A-D1-4]?$|OUT/.test(z)) && senses(y, m, k + 1))))
    /** Widerstand und Kondensatoren zwischen der Stelle und dem Gate (oder der Basis der Vorstufe) */
    interface Path { r: number; caps: { r: number; c: number }[] }
    const slow = (w: Path) => !relay && w.caps.reduce((q, x) => q + (w.r - x.r) * x.c, 0) > SLOW
    const level = (n: number) => { const v = c.gnd(n) ? 0 : c.volts(n); if (v === undefined) return false; out.top = Math.max(out.top, v); out.low = Math.min(out.low, v); return true }
    /** behind: Weg führt über einen weiteren Transistor. Was dort steht, regelt nur, wenn es die Last misst; sonst schaltet es womöglich nur ab */
    const walk = (n: number, from: Footprint, depth: number, behind = false, way: Path = { r: 0, caps: bjt || slope ? [] : [{ r: 0, c: CISS }] }) => {
      if (seen.has(n) || depth > 7) return
      if (n !== g && linked(n, 0, new Set([...seen, g]), behind ? load : load.filter(m => m !== s))) out.doubt ??= `von der Lastseite führt ein Weg zurück auf ${c.name(n) || 'die Ansteuerung'}`
      seen.add(n); if (level(n)) return
      const here = c.on(n).filter(x => x !== f && /^(C|EC|CE)$/.test(prefix(x)) && !(slope && ramp(x))).reduce((q, x) => q + (faradOf(x) ?? 1e-7), 0), on: Path = here ? { r: way.r, caps: [...way.caps, { r: way.r, c: here }] } : way
      /** Beleg gefunden: Er gilt nur, wenn das Signal ungebremst ankommt */
      const proof = (ref: string) => { if (slow(on)) out.doubt ??= `Widerstand und Kondensator zwischen ${ref} und Gate glätten ein PWM-Signal zu einer Gleichspannung`; else out.switched ??= ref }
      // Widerstand oder Diode zurück zum eigenen Source- oder Emitteranschluss: sperrt nur, sagt nichts über die Ansteuerung
      if (n === s || n === d) { if (n === d) out.blindTop = true; return }
      // Versorgung ohne bekannte Spannung: Weiter dahinter liegt nichts, was dieses Gate steuert
      if (n !== g && rail(n)) { out.weak ??= `die Spannung an ${c.name(n)} ist nicht bekannt`; out.blindTop = true; return }
      if (ANALOG_NET.test(c.name(n))) out.linear ??= `das Netz ${c.name(n)} führt eine einstellbare Spannung`
      for (const x of c.on(n)) {
        if (x === from || x === f) continue
        const p = prefix(x), t = c.text(x).toUpperCase(), r = role(x, n), to = c.nets(x).filter(m => m !== n), who = `${x.ref} (${x.value.slice(0, 24) || p})`
        if (/^(C|EC|CE|TP|H|MH|FID)$/.test(p)) continue
        if (REFERENCE.test(t)) { if (!behind) out.linear ??= `${who} regelt es`; else out.doubt ??= `${who} greift ein`; continue }
        if (/^(RV|POT|TRIM|VR|P)$/.test(p) && !/^(U|IC)$/.test(p) && c.nets(x).length >= 2 || /POTI|POTENTIO|TRIMM/.test(t)) { out.linear ??= `${who} stellt es ein`; continue }
        if (/^(RT|TH|NTC|PTC|LDR)$/.test(p) || /^R/.test(p) && /NTC|PTC|LDR/.test(t)) { out.linear ??= `${who} stellt es ein`; continue }
        if (/^(R|RN|RP|FB|F|L|NT|JP)$/.test(p)) { if (to.length === 1) walk(to[0], x, depth + 1, behind, { r: on.r + (/^R/.test(p) ? ohmOf(x) ?? 1e4 : 0), caps: on.caps }); else if (to.length) { out.open ??= `${who}, nicht erkannt`; for (const m of to) if (level(m)) break } continue }
        if (/^(D|CR|Z|ZD|LED)$/.test(p)) {
          if (/TVS|SM[ABCF]J|ESD/.test(t)) continue
          if (ZENER_RE.test(t)) { const clamp = to.some(m => m === s || s !== undefined && low(s) && low(m)); if (!clamp && behind) out.doubt ??= `${who} greift ein`; else if (!clamp) out.linear ??= `${who} hält es auf einer festen Spannung`; continue }
          if (to.length === 1) walk(to[0], x, depth + 1, behind, on); continue
        }
        if (/^(SW|S|KEY|BTN|K|RL|RE)$/.test(p)) { out.switched ??= x.ref; to.forEach(level); continue }
        if (/^(Q|T|M)$/.test(p) || ['mosfet', 'bjt'].includes(c.cls(x) ?? '')) {
          if (r.some(y => CTRL.test(y))) continue
          const g2 = c.nets(x).filter(m => role(x, m).some(y => CTRL.test(y))); if (!g2.length) { out.open ??= `${who}, Anschlüsse nicht benannt`; continue }
          // Strombegrenzer: Der Transistor am Gate misst am Source- oder Emitteranschluss den Strom der Last und nimmt das Gate zurück. Wer auf derselben Seite
          // sitzt oder am Drain misst, hält den Zustand nur fest (Selbsthaltung, Verpolschutz)
          if (s !== undefined && !c.gnd(s) && !c.nets(x).some(m => m === s && !g2.includes(m)) && g2.some(m => linked(m, 0, new Set([g]), [s]))) { out.linear ??= `${who} regelt den Strom`; continue }
          pre(x, g2, who); for (const m of to) if (!g2.includes(m)) level(m); continue
        }
        if (OPTO.test(t)) { const a = c.nets(x).filter(m => m !== n && role(x, m).some(y => /^(A|K|AN|CA|KA|CAT|C?ATHODE|ANODE)\d?$/.test(y))), slowed = out.doubt; pre(x, a, who); if (slow(on) && !slowed) out.doubt ??= `Widerstand und Kondensator zwischen ${x.ref} und Gate glätten ein PWM-Signal zu einer Gleichspannung`; for (const m of to) if (!a.includes(m)) level(m); continue }
        if (/^(U|IC|A|MOD|N|PS|VR)$/.test(p) || ['ic', 'mcu', 'module', 'ldo', 'switcher', 'psu'].includes(c.cls(x) ?? '')) {
          const rail = Math.max(...c.nets(x).map(m => c.volts(m) ?? -Infinity)), op = opModel(t), pairs = [...c.roles(x).values()].filter(y => /^([+-]IN|IN)[A-D1-4]?[+-]?$|^IN[A-D1-4]?[+-]$|^[1-4]IN[+-]$/i.test(y) && /[+-]/.test(y)).length >= 2, comp = op?.comp || /LM[123]?[23]?(39|93|11)(?!\d)|LMV7\d|TLV3\d{3}|TLV170|MCP65/.test(t)
          if (r.length && r.every(y => INPUT_PIN.test(y))) continue
          const all = [...c.roles(x).values()].map(y => y.toUpperCase()), both = (l: RegExp[]) => l.some(q => r.some(y => q.test(y))) && l.every(q => all.some(y => q.test(y))), logic = c.cls(x) === 'mcu' || c.cls(x) === 'module' || !!icDraw(t)?.logic || r.length > 0 && r.every(y => LOGIC_PIN.test(y))
          if (Number.isFinite(rail)) out.top = Math.max(out.top, rail); else out.blindTop = true; out.low = Math.min(out.low, 0)
          if (r.some(y => /DAC/.test(y))) { out.linear ??= `${who} gibt eine einstellbare Spannung aus`; continue }
          if (r.some(y => /VREF|^REF/.test(y)) || c.cls(x) === 'ldo') { out.open ??= `der Pegel aus ${who} ist nicht bekannt`; continue }
          if (comp) { if (inputs(x, n).some(m => m !== n && role(x, m).some(y => /IN|[+-]/.test(y)) && linked(m))) out.linear ??= `${who} vergleicht mit der Lastseite und regelt sie`; else if (senses(x, n)) out.doubt ??= `${who} misst die Lastseite`; else proof(x.ref); continue }
          if (op || pairs && !DRIVER.test(t)) { out.linear ??= `${who} regelt es als Verstärker`; continue }
          if (HOTSWAP.test(t) || IDEAL.test(t)) { out.switched ??= x.ref; out.boost = true; if (HOTSWAP.test(t)) out.inrush = true; continue }
          if (DRIVER.test(t) || both(GUARD) || both(BRIDGE)) { proof(x.ref); out.boost = true; continue }
          if (logic) { proof(x.ref); continue }
          // Der Pinname allein ist kein Beleg: Lineare Lader und Reglerbausteine nennen ihren Ausgang auch GATE oder DRV
          if (coil) { proof(x.ref); out.boost = true; continue }
          if (r.some(y => GATE_PIN.test(y)) || senses(x, n)) { out.doubt ??= `${who} kann es auch linear regeln`; out.blindTop = true; continue }
          out.open ??= `${who}, die Art des Ausgangs ist nicht erkannt`; continue
        }
        if (/^(J|P|X|CN|CON|USB|TB|KL)$/.test(p)) { out.weak ??= `das Signal kommt von außen über ${x.ref}`; out.blindTop = true; continue }
        out.open ??= `${who}, nicht erkannt`
      }
    }
    /** Vorstufe (Transistor, Optokoppler): Was sie ansteuert, braucht selbst einen Beleg, sonst sagt ihr Ausgang nichts */
    const known = new Map<number, string | undefined>()
    const pre = (x: Footprint, ctrl: number[], who: string) => {
      // Gegentakt-Vorstufe: Beide Transistoren hängen an derselben Ansteuerung
      if (ctrl.length && ctrl.every(m => known.has(m))) { const v = known.get(ctrl[0]); if (v) out.switched ??= v; else if (v === undefined) out.open ??= `was ${who} steuert, ist nicht erkannt`; return }
      const was = { switched: out.switched, top: out.top, low: out.low, blindTop: out.blindTop, open: out.open, weak: out.weak }; Object.assign(out, { switched: undefined, top: -Infinity, low: Infinity, blindTop: false, open: undefined, weak: undefined })
      for (const m of ctrl) walk(m, x, 1, true, { r: 0, caps: /^(Q|T|M)$/.test(prefix(x)) && c.cls(x) === 'mosfet' ? [{ r: 0, c: CISS }] : [] })
      const sure = out.switched ?? (Number.isFinite(out.top) && !out.open && !out.weak && !out.blindTop ? '' : undefined), why = out.open ?? out.weak; Object.assign(out, was); ctrl.forEach(m => known.set(m, sure))
      if (sure) out.switched ??= sure; else if (sure === undefined) out.open ??= why ?? `was ${who} steuert, ist nicht erkannt`
    }
    walk(g, f, 0)
    if (out.linear) return { state: 'linear', by: out.linear }
    if (out.doubt) return { state: 'offen', by: out.doubt, ask: true }
    // Kanal nicht bekannt, das Gate liegt nur an Masse: Nur ein P-Kanal wird so eingeschaltet
    const Pk = P || !bjt && c.channel(f) === undefined && out.top <= 0 && !out.switched && !out.open && !out.weak && !out.blindTop && s !== undefined && !low(s)
    // Folger: Liegt die Last am Source- oder Emitteranschluss, folgt sie dem Gate. Ohne Pegel über der Versorgung bleibt Spannung am Transistor
    const vd = d === undefined || c.gnd(d) ? undefined : c.volts(d)
    if (!Pk && s !== undefined && !low(s) && vd !== undefined && vd > 0 && !out.boost && Number.isFinite(out.top) && !out.blindTop && out.top < vd + (bjt ? 0.3 : 2)) return { state: 'linear', by: `sein Pegel (höchstens ${String(+out.top.toPrecision(3)).replace('.', ',')} V) liegt nicht über der Versorgung, die Last folgt ihm` }
    if (out.open) return { state: 'offen', by: out.open }
    if (out.switched) return { state: 'schaltet', by: `${out.switched} schaltet es`, ...(out.inrush ? { inrush: true as const } : {}) }
    if (out.weak) return { state: 'offen', by: out.weak }
    // Nur feste Pegel: Er muss den Transistor sicher öffnen
    const vs = s === undefined ? undefined : c.gnd(s) || low(s) ? 0 : c.volts(s) ?? (Pk ? vd : undefined)
    if (!Number.isFinite(out.top)) return { state: 'offen', by: 'es ist kein Treiber zu sehen' }
    // Quellenumschalter: Das Gate eines P-Kanals liegt an einer zweiten Quelle, ein Widerstand zieht es ohne sie nach Masse. Geschaltet ist er nur, wenn beide
    // Zustände eindeutig sind (ganz offen oder gesperrt) und die zweite Quelle nicht selbst von der Lastseite kommt
    const top = Pk && !bjt ? Math.max(0, ...[s, d].map(n => n === undefined || c.gnd(n) ? 0 : c.volts(n) ?? 0)) : 0, clear = (v: number) => v <= top - 2 || v >= top - 0.5
    const down = c.on(g).some(x => /^R/.test(prefix(x)) && c.nets(x).some(m => c.gnd(m))), ends = [s, d].filter((n): n is number => n !== undefined && !c.gnd(n))
    if (top >= 2 && (down || out.low <= 0) && out.top > 0 && !clear(out.top)) return { state: 'offen', by: `mit ${String(+out.top.toPrecision(3)).replace('.', ',')} V am Gate ist er weder sicher offen noch gesperrt`, ask: true }
    const back = (n: number, k = 0, past = new Set<number>()): boolean => k < 5 && !past.has(n) && (past.add(n), c.on(n).some(x => {
      const p = prefix(x), r = role(x, n), to = c.nets(x).filter(m => m !== n && !c.gnd(m)); if (x === f || !to.length) return false
      const into = /^(D|CR)$/.test(p) ? r.some(y => /^(K|CATHODE)$/.test(y)) || !r.some(y => /^(A|ANODE)$/.test(y)) : /^(R|RV|L|F|FB|NT|JP|Q|T|M|SW|K)$/.test(p) || isChip(x) && !r.every(y => SUPPLY.test(y) || INPUT_PIN.test(y))
      return into && to.some(m => ends.includes(m) || back(m, k + 1, past))
    }))
    if (top >= 2 && down && c.volts(g) !== undefined && !ends.includes(g) && !back(g)) return { state: 'schaltet', by: `${c.name(g)} schaltet ihn ab, ohne sie zieht ein Widerstand das Gate nach Masse`, other: true }
    if (Pk ? vs !== undefined && out.low < vs - (bjt ? 0.6 : 2) : vs !== undefined && out.top > vs + (bjt ? 0.6 : 2)) return { state: 'schaltet', by: 'ein fester Pegel öffnet ihn', fixed: true }
    return { state: 'offen', by: 'es ist kein Treiber zu sehen' }
  }
  const l = gates.map(one), order = ['linear', 'offen', 'schaltet']; return l.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))[0]
}
/** Satz für die Oberfläche */
export const gateSay = (u: GateUse) => u.state === 'linear' ? `Das Gate wird nicht nur ein- und ausgeschaltet: ${u.by}. Der Verlust ist die Spannung am Transistor mal Strom` : `Ob er voll durchschaltet, ist nicht belegt: ${u.by}`
