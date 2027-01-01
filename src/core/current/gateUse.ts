// Schaltet dieser Transistor, oder regelt er? I² · Rds(on) gilt nur für einen Schalter. Regelt ein Operationsverstärker, eine Referenz oder ein
// Potentiometer das Gate, liegt am Transistor die Spannung, die der Last fehlt, und der Verlust ist U · I: leicht das Hundertfache.
//
// Als Schalter gilt ein Transistor nur mit Beleg: Gate-Treiber, Logikausgang, Taktgeber, Taster, Treibertransistor oder ein fester Pegel, der ihn sicher
// öffnet. Alles andere ist „offen", auch ein unbekannter Baustein und ein Gate, an dem kein Treiber zu sehen ist.
import type { Footprint } from '../model'
import { icDraw } from '../parts/icDraw'
import { faradOf, ohmOf } from '../parts/resolve'
import { opModel, ZENER_RE } from '../sim/models'

export interface GateUse { state: 'schaltet' | 'linear' | 'offen'; /** was das Gate steuert, als Satzteil */ by: string; /** Pegel liegt dauernd fest an, kein Schaltsignal */ fixed?: true }
export interface GateCtx {
  on(n: number): Footprint[]; nets(f: Footprint): number[]; roles(f: Footprint): Map<string, string>; text(f: Footprint): string; name(n: number): string
  volts(n: number): number | undefined; gnd(n: number): boolean; cls(f: Footprint): string | undefined; channel(f: Footprint): 'N' | 'P' | undefined
}
const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const CTRL = /^(G|GATE|B|BASE)\d?$/, SRC = /^(S|SOURCE|E|EMITTER)\d?$/, DRN = /^(D|DRAIN|C|COLLECTOR)\d?$/
const REFERENCE = /TLV?A?43[12]|LMV43[12]|[AK]A?431|AP431|AZ431|LM[123]?[23]36(?!\d)|LM4040|LM385/
const OPTO = /PC8[1-4]\d|EL8[1-4]7|EL357|LTV-?\d{3}|TLP\d{3}|4N[23]\d|CNY17|6N13\d|MOC\d|VO\d{4}|HCPL|ACPL|FOD\d/
/** Gate-Treiber, Taktgeber und Zeitgeber nach Reihe */
const DRIVER = /IR[S]?2\d{2,4}|UCC?2[17]\d|UCC5\d|TC44\d|TC42\d|MCP14\d|LM51\d\d|LTC4[34]\d\d|FAN[37]\d|IXD|A3\d{3}|A49\d\d|DRV8\d|MIC4[0-9]|LTC[17]\d{3}|EG2\d|HIP4|ADP3|1ED|2ED|SI82|[SU][GC][123][58]\d\d|KA[37]5\d|TL[45]94|(NE|LM|TLC|ICM7|SA|NA|SE)55[56]|7555/
/** Anschlüsse, die nur für Gates da sind, und solche von Akkuwächtern */
const GATE_PIN = /^(HO|LO|HOUT|LOUT|GATE\w*|[HLUTB]?GATE\w*|G[HL][A-C]?|HG|LG|DRV\w*|[HL]DRV|[TB]G|D[HL]|G|OD|OC|DO|CO|DSG|DCHG|CHG|BATDRV|ACDRV|PGATE|NGATE|N?DRIVE)\d?$/
const LOGIC_PIN = /^(P[A-K]\d+|(GP)?IO_?\d+|GP\d+|D\d+|A\d+|Q[A-H0-9]?'?|N?Y\d?|[1-8]?Y|PWM\w*|LED\w*|ALERT|N?INT\w*|PG|PGOOD|N?CHRG|STAT\d?|TX\w*|RTS|DTR|N?EN\w*|N?RE?SE?T|OC\d?[AB]?|T?CH?\d)$/
const INPUT_PIN = /^([+-]?IN\d?[+-]?|[1-4]?IN[+-]|V?SENSE\w*|V?FB\d?|CS\w*|ADC\w*|IS\w*|UVLO|OVP)$/
const SIGNAL_NET = /PWM|(^|[_/.-])(EN|ON|OFF|SW|TRIG|CTRL|SCHALT\w*|ENABLE)\d*($|[_/.-])/i, ANALOG_NET = /DAC|ANALOG|SOLLWERT|SETPOINT/i

interface Seen { linear?: string; switched?: string; open?: string; /** höchste und kleinste Spannung, auf die das Gate gezogen werden kann */ top: number; low: number; blindTop: boolean; boost: boolean; soft: boolean }
/** Wie wird dieser Transistor gesteuert? Mehrere Gates in einem Gehäuse: das ungünstigste zählt */
export function gateUse(c: GateCtx, f: Footprint): GateUse {
  const role = (g: Footprint, n: number) => { const r = c.roles(g); return g.pads.filter(p => p.net === n).map(p => (r.get(p.num) ?? '').toUpperCase()) }
  const nets = c.nets(f), gates = nets.filter(n => role(f, n).some(r => CTRL.test(r))); if (!gates.length) return { state: 'offen', by: 'die Anschlüsse sind nicht benannt' }
  const low = (n: number, k = 0): boolean => c.gnd(n) || k < 3 && c.on(n).some(g => /^R/.test(prefix(g)) && (ohmOf(g) ?? 9) <= 1 && c.nets(g).some(m => m !== n && low(m, k + 1)))
  const one = (g: number): GateUse => {
    const tail = /\d$/.exec(role(f, g).find(r => CTRL.test(r)) ?? '')?.[0], pin = (re: RegExp) => nets.find(n => n !== g && role(f, n).some(r => re.test(r) && (gates.length < 2 || !tail || r.endsWith(tail))))
    const s = pin(SRC), d = pin(DRN), bjt = c.cls(f) === 'bjt' || role(f, g).some(r => /^B/.test(r)), P = c.channel(f) === 'P', out: Seen = { top: -Infinity, low: Infinity, blindTop: false, boost: false, soft: false }, seen = new Set<number>()
    /** Netze der geregelten Seite: Was von dort auf die Ansteuerung zurückführt, ist eine Rückführung */
    const load = [...(P ? [d] : [s, ...(s === undefined || low(s) ? [d] : [])])].filter((n): n is number => n !== undefined && !c.gnd(n))
    const linked = (n: number, k = 0, past = new Set<number>(), side = load): boolean => side.includes(n) || k < 4 && !past.has(n) && c.volts(n) === undefined && (past.add(n), c.on(n).some(x => /^(R|RV|C)$/.test(prefix(x)) && !/^C/.test(prefix(x)) && c.nets(x).some(m => m !== n && !c.gnd(m) && linked(m, k + 1, past, side))))
    const level = (n: number) => { const v = c.gnd(n) ? 0 : c.volts(n); if (v === undefined) return false; out.top = Math.max(out.top, v); out.low = Math.min(out.low, v); return true }
    /** behind: Weg führt über einen weiteren Transistor. Was dort steht, regelt nur, wenn es die Last misst; sonst schaltet es womöglich nur ab */
    const walk = (n: number, from: Footprint, depth: number, behind = false) => {
      if (seen.has(n) || depth > 7) return; seen.add(n); if (level(n)) return
      // Widerstand oder Diode zurück zum eigenen Source- oder Emitteranschluss: sperrt nur, sagt nichts über die Ansteuerung
      if (n === s || n === d) { if (n === d) out.blindTop = true; return }
      // Versorgung ohne bekannte Spannung: Weiter dahinter liegt nichts, was dieses Gate steuert
      if (n !== g && c.on(n).some(x => x !== f && /^(U|IC|MOD)$/.test(prefix(x)) && role(x, n).some(y => /^\+?(V(CC|DD|S|IN|BB|BAT|P|\+)\w?[+]?|VCC\d|AVDD|DVDD|V\+)$/.test(y)))) { out.open ??= `die Spannung an ${c.name(n)} ist nicht bekannt`; out.blindTop = true; return }
      if (ANALOG_NET.test(c.name(n))) out.linear ??= `das Netz ${c.name(n)} führt eine einstellbare Spannung`
      for (const x of c.on(n)) {
        if (x === from || x === f) continue
        const p = prefix(x), t = c.text(x).toUpperCase(), r = role(x, n), to = c.nets(x).filter(m => m !== n), who = `${x.ref} (${x.value.slice(0, 24) || p})`
        if (/^(C|EC|CE|TP|H|MH|FID)$/.test(p)) { if ((faradOf(x) ?? 0) >= 1e-6 && /PWM/i.test([...seen].map(c.name).join(' '))) out.soft = true; continue }
        if (REFERENCE.test(t)) { if (!behind || c.nets(x).some(m => linked(m))) out.linear ??= `${who} regelt es`; else out.open ??= `${who} greift ein`; continue }
        if (/^(RV|POT|TRIM|VR|P)$/.test(p) && !/^(U|IC)$/.test(p) && c.nets(x).length >= 2 || /POTI|POTENTIO|TRIMM/.test(t)) { out.linear ??= `${who} stellt es ein`; continue }
        if (/^(RT|TH|NTC|PTC|LDR)$/.test(p) || /^R/.test(p) && /NTC|PTC|LDR/.test(t)) { out.linear ??= `${who} stellt es ein`; continue }
        if (/^(R|RN|RP|FB|F|L|NT|JP)$/.test(p)) { if (to.length === 1) walk(to[0], x, depth + 1, behind); else for (const m of to) if (level(m)) break; continue }
        if (/^(D|CR|Z|ZD|LED)$/.test(p)) {
          if (/TVS|SM[ABCF]J|ESD/.test(t)) continue
          if (ZENER_RE.test(t)) { const clamp = to.some(m => m === s || s !== undefined && low(s) && low(m)); if (!clamp && behind) out.open ??= `${who} greift ein`; else if (!clamp) out.linear ??= `${who} hält es auf einer festen Spannung`; continue }
          if (to.length === 1) walk(to[0], x, depth + 1, behind); continue
        }
        if (/^(SW|S|KEY|BTN|K|RL|RE)$/.test(p)) { out.switched ??= x.ref; to.forEach(level); continue }
        if (/^(Q|T|M)$/.test(p) || ['mosfet', 'bjt'].includes(c.cls(x) ?? '')) {
          if (r.some(y => CTRL.test(y))) continue
          const g2 = c.nets(x).filter(m => role(x, m).some(y => CTRL.test(y))); if (!g2.length) { out.open ??= `${who}, Anschlüsse nicht benannt`; continue }
          // Strombegrenzer: Der Transistor am Gate misst am Source- oder Emitteranschluss den Strom der Last und nimmt das Gate zurück. Wer auf derselben Seite
          // sitzt oder am Drain misst, hält den Zustand nur fest (Selbsthaltung, Verpolschutz)
          if (s !== undefined && !c.gnd(s) && !c.nets(x).some(m => m === s && !g2.includes(m)) && g2.some(m => linked(m, 0, new Set(), [s]))) { out.linear ??= `${who} regelt den Strom`; continue }
          const top = out.top, base = out.low; for (const m of g2) walk(m, x, depth + 1, true); out.top = top; out.low = base; for (const m of to) if (!g2.includes(m)) level(m); continue
        }
        if (OPTO.test(t)) { const a = c.nets(x).filter(m => m !== n && role(x, m).some(y => /^(A|K|C?ATHODE|ANODE)\d?$/.test(y))), top = out.top, base = out.low; for (const m of a) walk(m, x, depth + 1); out.top = top; out.low = base; for (const m of to) if (!a.includes(m)) level(m); if (!out.linear) out.switched ??= x.ref; continue }
        if (/^(U|IC|A|MOD|N|PS|VR)$/.test(p) || ['ic', 'mcu', 'module', 'ldo', 'switcher', 'psu'].includes(c.cls(x) ?? '')) {
          const rail = Math.max(...c.nets(x).map(m => c.volts(m) ?? -Infinity)), op = opModel(t), pairs = [...c.roles(x).values()].filter(y => /^([+-]IN|IN)[A-D1-4]?[+-]?$|^IN[A-D1-4]?[+-]$|^[1-4]IN[+-]$/i.test(y) && /[+-]/.test(y)).length >= 2, comp = op?.comp || /LM[123]?[23]?(39|93|11)(?!\d)|LMV7\d|TLV3\d{3}|TLV170|MCP65/.test(t)
          if (r.length && r.every(y => INPUT_PIN.test(y))) continue
          if (Number.isFinite(rail)) out.top = Math.max(out.top, rail); else out.blindTop = true; out.low = Math.min(out.low, 0)
          if (r.some(y => /DAC/.test(y))) { out.linear ??= `${who} gibt eine einstellbare Spannung aus`; continue }
          if (r.some(y => /VREF|^REF/.test(y)) || c.cls(x) === 'ldo') { out.open ??= `der Pegel aus ${who} ist nicht bekannt`; continue }
          if (comp) { if (c.nets(x).some(m => m !== n && role(x, m).some(y => /IN|[+-]/.test(y)) && linked(m))) out.linear ??= `${who} vergleicht mit der Lastseite und regelt sie`; else out.switched ??= x.ref; continue }
          if (op || pairs && !DRIVER.test(t)) { out.linear ??= `${who} regelt es als Verstärker`; continue }
          if (r.some(y => GATE_PIN.test(y)) || DRIVER.test(t)) { out.switched ??= x.ref; out.boost = true; continue }
          if (c.cls(x) === 'mcu' || c.cls(x) === 'module' || icDraw(t)?.logic || r.length && r.every(y => LOGIC_PIN.test(y))) { out.switched ??= x.ref; continue }
          out.open ??= `${who}, die Art des Ausgangs ist nicht erkannt`; continue
        }
        if (/^(J|P|X|CN|CON|USB|TB|KL)$/.test(p)) { if ([...seen].some(m => SIGNAL_NET.test(c.name(m)))) out.switched ??= x.ref; else out.open ??= `das Signal kommt von außen über ${x.ref}`; out.blindTop = true; continue }
        out.open ??= `${who}, nicht erkannt`
      }
    }
    walk(g, f, 0)
    if (out.linear) return { state: 'linear', by: out.linear }
    if (out.soft) return { state: 'linear', by: 'ein Kondensator glättet das PWM-Signal zu einer Gleichspannung' }
    // Kanal nicht bekannt, das Gate liegt nur an Masse: Nur ein P-Kanal wird so eingeschaltet
    const Pk = P || !bjt && c.channel(f) === undefined && out.top <= 0 && !out.switched && !out.open && !out.blindTop && s !== undefined && !low(s)
    // Folger: Liegt die Last am Source- oder Emitteranschluss, folgt sie dem Gate. Ohne Pegel über der Versorgung bleibt Spannung am Transistor
    const vd = d === undefined || c.gnd(d) ? undefined : c.volts(d)
    if (!Pk && s !== undefined && !low(s) && vd !== undefined && vd > 0 && !out.boost && Number.isFinite(out.top) && !out.blindTop && out.top < vd + (bjt ? 0.3 : 2)) return { state: 'linear', by: `sein Pegel (höchstens ${String(+out.top.toPrecision(3)).replace('.', ',')} V) liegt nicht über der Versorgung, die Last folgt ihm` }
    if (out.switched) return { state: 'schaltet', by: `${out.switched} schaltet es` }
    if (out.open) return { state: 'offen', by: out.open }
    // Nur feste Pegel: Er muss den Transistor sicher öffnen
    const vs = s === undefined ? undefined : c.gnd(s) || low(s) ? 0 : c.volts(s) ?? (Pk ? vd : undefined)
    if (!Number.isFinite(out.top)) return { state: 'offen', by: 'es ist kein Treiber zu sehen' }
    if (Pk ? vs !== undefined && out.low < vs - (bjt ? 0.6 : 2) : vs !== undefined && out.top > vs + (bjt ? 0.6 : 2)) return { state: 'schaltet', by: 'ein fester Pegel öffnet ihn', fixed: true }
    return { state: 'offen', by: 'es ist kein Treiber zu sehen' }
  }
  const l = gates.map(one), order = ['linear', 'offen', 'schaltet']; return l.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))[0]
}
/** Satz für die Oberfläche */
export const gateSay = (u: GateUse) => u.state === 'linear' ? `Das Gate wird nicht nur ein- und ausgeschaltet: ${u.by}. Der Verlust ist die Spannung am Transistor mal Strom` : `Ob er voll durchschaltet, ist nicht belegt: ${u.by}`
