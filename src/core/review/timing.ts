// Zeitverhalten der Leistungsstufen: Schaltzeit aus Gate-Ladung und Gate-Widerstand gegen die Totzeit, Anlaufzeit gegen die Ladekapazität am Ausgang.
// Gerechnet wird die kürzeste mögliche Zeit (ohne den Innenwiderstand des Treibers): Reicht die Totzeit schon damit nicht, reicht sie nie.
import { faradOf, ohmOf } from '../parts/resolve'
import { deadRow, gateCharge, pwmRow, SOFT } from '../parts/stageParts'
import { isRead } from '../parts/origin'
import type { Footprint } from '../model'
import { mosGate, mosfetModel, regRow } from '../sim/models'
import { fetChannel, fetNets, isFet, prefix, show, type LimitCtx } from './derating'
import { bridgesOf } from './stageRules'
import { cap, de, tools, type ValueCtx } from './valueRules'
import { regulatorNets } from './voltages'

/** Ansteuerspannung (V) und Schwelle (V), wenn Treiberversorgung bzw. Typ nichts sagen: übliche 12 V an Leistungstransistoren (Richtwerte) */
const DRIVE = 12, VTH = 3
/** Um so viel muss die gerechnete Überlappung die Totzeit übertreffen, bevor gewarnt wird: Gate-Ladung und Schwelle streuen um etwa 20 % (Richtwert) */
const SPREAD = 1.2
const ns = (t: number) => t >= 1e-6 ? `${de(t * 1e6, 1)} µs` : `${de(t * 1e9, 0)} ns`
const DRIVES = /^(H[OIG]|LO|LG|[HL]O_?[A-C1-3]|G[HL]_?[A-C1-3]|[HL]G(ATE)?\d?|DR[HL]\d?|TG\d?|BG\d?|[UL]GATE\d?|DRV[HL]\d?|OUT[HL]?_?[A-D1-4]?)$/

/** Kapazität (F), die der Treiber bis zur Ansteuerspannung laden muss, samt Eingangskapazität und Schwelle; undefined = Daten fehlen */
export function gateLoad(c: LimitCtx, f: Footprint): { ceff: number; ciss: number; vth: number; src: string } | undefined {
  const t = `${f.value} ${c.data(f)?.mpn ?? ''}`, k = gateCharge(f), m = mosfetModel(t, c.data(f) as never), own = m.cgs + m.cgd, vth = mosGate(t) ? m.par.Vth?.typ ?? VTH : VTH
  if (k) return { ceff: k.qg / k.at, ciss: k.ciss ?? k.qg / k.at / 2, vth: Math.max(vth, k.vth ?? 0), src: k.src }
  // Ciss bei gesperrtem Transistor; über den ganzen Hub kommt durch den Miller-Effekt mindestens das 1,5-Fache zusammen (Richtwert)
  return own > 0 ? { ceff: 1.5 * own, ciss: own, vth, src: m.par.C?.src ?? 'Typtabelle' } : undefined
}

export function timing(x: ValueCtx): void {
  const { limits: c, add, open } = x, { text, role, isR, isC, at, resAt, names } = tools(c)
  const isDio = (f: Footprint) => /^(D|ZD)$/.test(prefix(f)) && c.nets(f).length === 2, isBjt = (f: Footprint) => /^(Q|T)$/.test(prefix(f)) && !isFet(c, f)
  /** Widerstand zwischen Gate und Ansteuerung beim Abschalten: Reihenwiderstand, dazu ein Zweig über eine Diode. Mehrere Gates hinter einem Widerstand teilen ihn sich */
  const offOhm = (g: number, s: number): { r: number; refs: Footprint[]; to: number; gates: number } | undefined => {
    const series = resAt(g).filter(r => r.to !== s && !c.gnd(r.to) && (r.ohm ?? 1e9) <= 1000 && c.v(r.to) === undefined), to = series[0]?.to; if (!to || series.some(r => r.to !== to || r.ohm === undefined)) return undefined
    const ways = series.map(r => ({ r: r.ohm!, f: r.f }))
    for (const d of at(g).filter(isDio)) { const m = c.far(d, g)[0]; if (m === to) ways.push({ r: 0.5, f: d }); else for (const r of resAt(m)) if (r.to === to && r.ohm !== undefined && at(m).length === 2) ways.push({ r: r.ohm, f: r.f }) }
    return { r: 1 / ways.reduce((a, w) => a + 1 / Math.max(w.r, 0.1), 0), refs: ways.map(w => w.f), to, gates: at(g).filter(f => isFet(c, f) && fetNets(c, f).g === g).length }
  }
  /** Treiberbaustein hinter dem Gate-Widerstand, auch über eine Folgerstufe */
  const driver = (n: number): Footprint | undefined => {
    const nets = [n]; for (const m of nets) for (const f of at(m)) { if (nets.length > 14) break; const hit = c.isIC(f) && c.on(m).some(q => q.f === f && DRIVES.test(role(f, q.pad))); if (hit) return f; if (isR(f) && (ohmOf(f) ?? 1e9) <= 1000 || isDio(f) || isBjt(f)) for (const k of c.far(f, m)) if (!c.gnd(k) && c.v(k) === undefined && !nets.includes(k)) nets.push(k) }
    return undefined
  }

  // ---------------------------------------------------------------- Schaltzeit gegen Totzeit
  const fets = c.parts.filter(f => isFet(c, f)).map(f => ({ f, ...fetNets(c, f) })), what = 'Schaltzeit gegen die Totzeit der Halbbrücke'
  for (const b of bridgesOf(c)) {
    const side = [fets.filter(q => q.s === b.mid && q.d === b.top), fets.filter(q => q.d === b.mid && q.s === b.bot)], all = side.flat(); if (!all.length) continue
    if (all.some(q => !q.g || fetChannel(c, q.f) === 'P')) { open.push({ what, why: 'Halbbrücke mit P-Kanal-Transistor, Schaltzeit nicht gerechnet', ref: all[0].f.ref }); continue }
    const calc = all.flatMap(q => { const r = offOhm(q.g!, q.s!), l = gateLoad(c, q.f); return r && l ? [{ q, r, l }] : [] }); if (calc.length < all.length) open.push({ what, why: all.some(q => !gateLoad(c, q.f)) ? 'Gate-Ladung des Transistors nicht bekannt' : 'kein Gate-Widerstand erkannt, die Schaltzeit hängt am Treiberstrom', ref: all.find(q => !calc.some(z => z.q === q))!.f.ref })
    if (!calc.length) continue
    const drv = calc.map(z => driver(z.r.to)).find(Boolean), vcc = drv && drv.pads.map(p => p.net && /^(VCC|VDD|VB|VDRV|PVDD|VDD_?H)$/.test(role(drv, p)) ? c.v(p.net) : undefined).filter((v): v is number => !!v && v >= 4 && v <= 20).sort((a, b) => b - a)[0], vg = vcc ?? DRIVE
    // Abschalten: von der vollen Ansteuerung bis unter die Schwelle. Der andere Transistor beginnt erst zu leiten, wenn sein Gate die Schwelle erreicht
    const t = calc.map(z => ({ ...z, off: z.r.r * z.r.gates * z.l.ceff * Math.log(vg / Math.min(z.l.vth, vg * 0.6)), on: z.r.r * z.r.gates * z.l.ciss * Math.log(vg / (vg - Math.min(z.l.vth, vg * 0.6))) }))
    const slow = t.reduce((a, z) => z.off > a.off ? z : a), lead = Math.min(...t.map(z => z.on)), need = slow.off - lead, row = drv && deadRow(text(drv))
    if (!row) { if (need > 50e-9) open.push({ what, why: `Totzeit nicht bekannt, gerechnet werden mindestens ${ns(need)} gebraucht (${names(slow.r.refs)})`, ref: slow.q.f.ref }); continue }
    if (need <= row.max * SPREAD) continue
    const l = [...new Set(t.filter(z => z.off - lead > row.max * SPREAD).map(z => z.q.f.ref))], rs = [...new Set(t.flatMap(z => z.r.refs))]
    add(isRead(row.src) && slow.off > 2 * row.max ? 'error' : 'warn', 'gate-time', `${l.join(', ')}: Abschalten dauert etwa ${ns(slow.off)}, Totzeit von ${drv!.ref} ${row.how} ${ns(row.max)}`, `${names(slow.r.refs)} (${show(slow.r.r, 'Ω')}) entlädt das Gate von ${slow.q.f.ref} (${slow.q.f.value}, wirksam ${show(slow.l.ceff, 'F')}) von ${show(vg, 'V')} bis zur Schwelle in ${ns(slow.off)}, ohne den Innenwiderstand des Treibers. Der Gegenspieler beginnt nach der Totzeit und weiteren ${ns(lead)} zu leiten. Nötig wären also ${ns(need)} Totzeit, ${drv!.ref} (${drv!.value}) kann ${row.how} ${ns(row.max)}: Oberer und unterer Transistor an ${c.name(b.mid)} leiten bei jedem Umschalten gemeinsam, der Querstrom läuft durch beide. Den Gate-Widerstand verkleinern (rechnerisch höchstens ${show(slow.r.r * row.max / need, 'Ω')}) oder einen Zweig mit Diode zum schnellen Abschalten vorsehen.`, `${row.src}; ${slow.l.src}`, [...l, ...rs.map(f => f.ref), drv!.ref])
  }

  // ---------------------------------------------------------------- Anlaufzeit gegen die Ladekapazität
  for (const f of c.parts) {
    const row = c.isIC(f) ? SOFT.find(r => r.re.test(text(f))) : undefined, p = row && f.pads.find(q => q.net && row.pin.test(role(f, q).replace(/\s/g, ''))); if (!row || !p) continue
    const cs = at(p.net).filter(q => isC(q) && c.far(q, p.net).some(c.gnd)), farad = cs.reduce((s, q) => s + (faradOf(q) ?? NaN), 0), topic = 'Einschaltstrom beim Anlauf'
    if (!cs.length) continue
    if (!(farad > 0)) { open.push({ what: topic, why: 'Anlaufkondensator nicht lesbar', ref: cs[0].ref }); continue }
    const tmin = farad * row.dv / row.i[2], ttyp = farad * row.dv / row.i[1], g = regulatorNets(c.board, f, c.gnd, c.roles(f)), coil = g?.sw ? at(g.sw).find(q => prefix(q) === 'L' && c.nets(q).length === 2) : undefined, out = g?.out ?? (coil && c.far(coil, g!.sw!)[0]), v = out ? c.v(out) : undefined
    if (pwmRow(text(f))) { open.push({ what: topic, why: `Anlaufzeit ${ttyp >= 0.1 ? `${de(ttyp, 2)} s` : `${de(ttyp * 1e3, 1)} ms`} gerechnet (${names(cs)}); den Strom je Puls begrenzen Drossel oder Streuinduktivität des Übertragers, die nicht bekannt sind`, ref: f.ref }); continue }
    if (!out || !v) { open.push({ what: topic, why: 'Ausgangsspannung nicht bekannt', ref: f.ref }); continue }
    const load = at(out).filter(q => isC(q) && c.far(q, out).some(c.gnd)), sum = load.reduce((s, q) => s + (faradOf(q) ?? 0), 0), i = sum * v / tmin, r = regRow(text(f)), lim = r?.ilim?.[0] ?? c.data(f)?.ioutMax
    if (!sum) continue
    if (!lim) { open.push({ what: topic, why: `gerechnet ${show(i, 'A')} für ${cap(sum)}, Stromgrenze von ${f.value} nicht bekannt`, ref: f.ref }); continue }
    if (i > lim) add('warn', 'soft-start', `${f.ref} (${f.value}): ${show(i, 'A')} zum Laden der Ausgangskondensatoren, Stromgrenze ${show(lim, 'A')}`, `${names(cs)} (${cap(farad)}) lässt den Ausgang in ${de(tmin * 1e3, 2)} bis ${de(ttyp * 1e3, 2)} ms hochlaufen. ${cap(sum)} an ${c.name(out)} auf ${show(v, 'V')} zu laden braucht dabei C · U / t = ${show(i, 'A')}, der Verbraucher kommt dazu. Der Regler läuft in seine Strombegrenzung, startet neu oder bleibt hängen. Anlaufkondensator auf mindestens ${cap(farad * i / lim)} vergrößern oder die Ausgangskapazität verkleinern.`, row.src, [f.ref, ...cs.map(q => q.ref), ...load.map(q => q.ref).slice(0, 6)])
  }
}

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const TIMING_INFO: Record<string, [checked: string, limit: string]> = {
  'gate-time': ['Abschaltzeit der MOSFETs aus Gate-Widerstand und Gate-Ladung gegen die Totzeit des Treibers', 'höchstens die größte Totzeit des Treibers, 20 % Streuung eingerechnet'],
  'soft-start': ['Strom zum Laden der Ausgangskondensatoren während der eingestellten Anlaufzeit', 'höchstens die Stromgrenze des Reglers']
}
