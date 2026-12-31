// Zeitverhalten der Leistungsstufen: Schaltzeit aus Gate-Ladung und Gate-Widerstand gegen die Totzeit, Anlaufzeit gegen die Ladekapazität am Ausgang.
// Für Befunde zählt die kürzeste mögliche Zeit (ohne den Innenwiderstand des Treibers): Reicht die Totzeit schon damit nicht, reicht sie nie. Für „in Ordnung" zählt die
// längste, mit dem kleinsten Strom, den der Treiber laut Datenblatt liefert.
import { faradOf, ohmOf } from '../parts/resolve'
import { deadRow, gateCharge, pwmRow, SOFT } from '../parts/stageParts'
import { isRead, UNREAD } from '../parts/origin'
import type { Footprint } from '../model'
import { mosGate, mosfetModel, regRow } from '../sim/models'
import { isFet, prefix, show, type LimitCtx } from './derating'
import { diodeEnds } from './diodes'
import { overBridges } from './merged'
import { judged, type Need } from './outcome'
import { bridgeGates, softStarts } from './subjects'
import { legsOf, switchesOf, type Switch } from './switches'
import { cap, de, tools, type ValueCtx } from './valueRules'
import { regulatorNets } from './voltages'

/** Ansteuerspannung (V) und Schwelle (V), wenn Treiberversorgung bzw. Typ nichts sagen: übliche 12 V an Leistungstransistoren (Richtwerte) */
const DRIVE = 12, VTH = 3
/** Um so viel muss die gerechnete Überlappung die Totzeit übertreffen, bevor gewarnt wird: Gate-Ladung und Schwelle streuen um etwa 20 % (Richtwert) */
const SPREAD = 1.2
const ns = (t: number) => t >= 1e-6 ? `${de(t * 1e6, 1)} µs` : `${de(t * 1e9, t < 10e-9 ? 1 : 0)} ns`
const DRIVES = /^(H[OIG]|LO|LG|[HL]O_?[A-C1-3]|G[HL]_?[A-C1-3]|[HL]G(ATE)?\d?|DR[HL]\d?|TG\d?|BG\d?|[UL]GATE\d?|DRV[HL]\d?|OUT[HL]?_?[A-D1-4]?)$/

/** Kapazität (F), die der Treiber bis zur Ansteuerspannung laden muss, samt Eingangskapazität und Schwelle; undefined = Daten fehlen */
export function gateLoad(c: LimitCtx, f: Footprint): { ceff: number; ciss: number; vth: number; src: string } | undefined {
  const t = `${f.value} ${c.data(f)?.mpn ?? ''}`, k = gateCharge(f), m = mosfetModel(t, c.data(f) as never), own = m.cgs + m.cgd, vth = mosGate(t) ? m.par.Vth?.typ ?? VTH : VTH
  if (k) return { ceff: k.qg / k.at, ciss: k.ciss ?? k.qg / k.at / 2, vth: Math.max(vth, k.vth ?? 0), src: k.src }
  // Ciss bei gesperrtem Transistor; über den ganzen Hub kommt durch den Miller-Effekt mindestens das 1,5-Fache zusammen (Richtwert)
  return own > 0 ? { ceff: 1.5 * own, ciss: own, vth, src: m.par.C?.src ?? 'Typtabelle' } : undefined
}

const what = 'Schaltzeit gegen die Totzeit der Halbbrücke', topic = 'Einschaltstrom beim Anlauf', SS_PIN = /^(N?SS|SS\/?TRK?|SS_?TR|SOFT-?_?START|CSS|TR\/?SS|SS\/TRACK)$/
export const timing = overBridges(judged([{ what, rules: ['gate-time'], of: bridgeGates }, { what: topic, rules: ['soft-start'], of: softStarts }], x => {
  const { limits: c, add, open, prove } = x, { text, role, isR, isC, at, resAt, names } = tools(c)
  const isDio = (f: Footprint) => /^(D|ZD)$/.test(prefix(f)) && c.nets(f).length === 2, isBjt = (f: Footprint) => /^(Q|T)$/.test(prefix(f)) && !isFet(c, f)
  /** Widerstand zwischen Gate und Ansteuerung, getrennt für Aus und Ein: Reihenwiderstand, dazu Zweige über eine Diode. Zum Abschalten zählt sie nur mit der Kathode
   *  am Treiber, andersherum macht sie das Einschalten schneller. Mehrere Gates hinter einem Widerstand teilen ihn sich */
  const gateOhm = (g: number, s: number): { off: number; on: number; refs: Footprint[]; to: number; gates: number; blind?: Footprint; /** Teil am Gate, dessen Wirkung nicht gerechnet ist */ aid?: Footprint; /** Kondensatoren vom Gate zur Source (F) */ extra: number } | undefined => {
    const series = resAt(g).filter(r => r.to !== s && !c.gnd(r.to) && (r.ohm ?? 1e9) <= 1000 && c.v(r.to) === undefined), to = series[0]?.to; if (!to || series.some(r => r.to !== to || r.ohm === undefined)) return undefined
    const off = series.map(r => ({ r: r.ohm!, f: r.f })), on = [...off]; let blind: Footprint | undefined
    for (const d of at(g).filter(isDio)) {
      const m = c.far(d, g)[0], way = m === to ? { r: 0.5, f: d } : at(m).length === 2 ? resAt(m).filter(r => r.to === to && r.ohm !== undefined).map(r => ({ r: r.ohm!, f: r.f }))[0] : undefined; if (!way) { if (m !== s && !c.gnd(m)) blind = d; continue }
      const e = diodeEnds(c, d); if (!e) blind = d; else (e.a === g ? off : on).push(way)
    }
    // Ein Transistor am Gate (PNP als Abschalthilfe, Gegentaktstufe) entlädt schneller als der Widerstand; was sonst noch dort sitzt, ist nicht gerechnet
    const aid = at(g).find(f => !isR(f) && !isC(f) && !isDio(f) && !isFet(c, f) && !/^(TP|H|MH)$/.test(prefix(f))), extra = at(g).filter(f => isC(f)).reduce((q, f) => q + (faradOf(f) ?? NaN), 0)
    const par = (l: typeof off) => 1 / l.reduce((a, w) => a + 1 / Math.max(w.r, 0.1), 0); return { off: par(off), on: par(on), refs: off.map(w => w.f), to, blind, aid, extra, gates: Math.max(1, switchesOf(c).filter(q => q.g === g).length) }
  }
  /** Treiberbaustein hinter dem Gate-Widerstand, auch über eine Folgerstufe */
  const driver = (n: number): Footprint | undefined => {
    const nets = [n]; for (const m of nets) for (const f of at(m)) { if (nets.length > 14) break; const hit = c.isIC(f) && c.on(m).some(q => q.f === f && DRIVES.test(role(f, q.pad))); if (hit) return f; if (isR(f) && (ohmOf(f) ?? 1e9) <= 1000 || isDio(f) || isBjt(f)) for (const k of c.far(f, m)) if (!c.gnd(k) && c.v(k) === undefined && !nets.includes(k)) nets.push(k) }
    return undefined
  }

  // ---------------------------------------------------------------- Schaltzeit gegen Totzeit
  const miss = (l: Switch[], why: string) => l.forEach(q => open.push({ what, why, ref: q.f.ref, id: q.id }))
  for (const b of legsOf(c)) {
    const all = [...b.hi, ...b.lo]
    // Oben fest an der Last statt an der Versorgung: vermutlich zwei Schalter in Reihe, die niemand gegeneinander schaltet
    if (!b.mixed && c.near(b.top) === undefined && !c.sw(b.mid) && !at(b.mid).some(f => /^(L|T|TR|M|J|P|CN|TB)$/.test(prefix(f)) && !isFet(c, f)) && !at(b.top).some(f => isC(f) && c.far(f, b.top).some(c.gnd))) { miss(all, `Spannung an ${c.name(b.top)} nicht bekannt, ob beide gegeneinander schalten, steht nicht fest`); continue }
    if (b.mixed || all.some(q => q.ch === 'P')) { miss(all, 'Halbbrücke mit P-Kanal-Transistor, die Schaltzeit ist nicht gerechnet'); continue }
    const calc = all.flatMap(q => { const r = gateOhm(q.g!, q.s!), l = gateLoad(c, q.f); return r && l ? [{ q, r, l }] : [] }), rest = all.filter(q => !calc.some(z => z.q === q)), dark = rest.filter(q => !gateLoad(c, q.f)); miss(dark, 'Gate-Ladung des Transistors nicht bekannt'); miss(rest.filter(q => !dark.includes(q)), 'kein Gate-Widerstand erkannt, die Schaltzeit hängt am Treiberstrom')
    if (!calc.length) continue
    const us = calc.map(z => z.q), blind = calc.filter(z => z.r.blind), aid = calc.filter(z => z.r.aid), odd = calc.filter(z => Number.isNaN(z.r.extra))
    if (blind.length) { miss(us, `Richtung oder Weg der Diode am Gate nicht erkannt (${names([...new Set(blind.map(z => z.r.blind!))])})`); continue }
    if (aid.length) { miss(us, `${names([...new Set(aid.map(z => z.r.aid!))])} am Gate wirkt beim Abschalten mit, das ist nicht gerechnet`); continue }
    if (odd.length) { miss(us, 'Wert des Kondensators am Gate nicht lesbar'); continue }
    const drivers = calc.map(z => driver(z.r.to)), drv = drivers.find(Boolean), vcc = drv && drv.pads.map(p => p.net && /^(VCC|VDD|VB|VDRV|PVDD|VDD_?H)$/.test(role(drv, p)) ? c.v(p.net) : undefined).filter((v): v is number => !!v && v >= 4 && v <= 20).sort((a, b) => b - a)[0], vg = vcc ?? DRIVE
    // Abschalten: von der vollen Ansteuerung bis unter die Schwelle. Der andere Transistor beginnt erst zu leiten, wenn sein Gate die Schwelle erreicht
    const t = calc.map(z => ({ ...z, off: z.r.off * (z.r.gates * z.l.ceff + z.r.extra) * Math.log(vg / Math.min(z.l.vth, vg * 0.6)), on: z.r.on * (z.r.gates * z.l.ciss + z.r.extra) * Math.log(vg / (vg - Math.min(z.l.vth, vg * 0.6))) }))
    const slow = t.reduce((a, z) => z.off > a.off ? z : a), lead = rest.length ? 0 : Math.min(...t.map(z => z.on)), need = slow.off - lead, row = drv && deadRow(text(drv))
    if (!row) { miss(us, `Totzeit ${drv ? `von ${drv.value} ` : ''}nicht bekannt; das Abschalten dauert gerechnet mindestens ${ns(slow.off)}`); continue }
    // „In Ordnung" nur, wenn beide Seiten gerechnet sind und derselbe Baustein sie gegeneinander verriegelt
    const both: Need[] = [[!rest.length, `${names([...new Set(rest.map(q => q.f))])} gegenüber nicht gerechnet`], [drivers.every(d => d === drv), 'beide Seiten hängen an verschiedenen Treibern, eine gemeinsame Totzeit gibt es dann nicht'], [b.hi.every(q => q.ch) && b.lo.every(q => q.ch), 'Kanalart nicht bekannt'], [all.every(q => q.sure && !q.guess), 'Belegung der Transistoren nur angenommen']], sure = (l: Need[]) => us.forEach(q => prove({ ref: q.f.ref, id: q.id }, [...both, ...l]))
    // Baustein mit eigener Messung der Gate-Spannung: Langsames Abschalten verlängert die Totzeit von selbst; zu langsam meldet er als Gate-Fehler
    if (row.gate) { sure([[slow.off <= row.gate, `Abschalten dauert etwa ${ns(slow.off)}; ${drv!.value} wartet darauf, TDRIVE muss aber länger eingestellt sein`], [isRead(row.src), `Verhalten von ${drv!.value} ist ${UNREAD}`]]); continue }
    const l = [...new Set(t.filter(z => z.off - lead > row.max * SPREAD).map(z => z.q.f.ref))], rs = [...new Set(t.flatMap(z => z.r.refs))], calcText = `${names(slow.r.refs)} (${show(slow.r.off, 'Ω')}) entlädt das Gate von ${slow.q.f.ref} (${slow.q.f.value}, wirksam ${show(slow.l.ceff, 'F')}) von ${show(vg, 'V')} bis zur Schwelle in ${ns(slow.off)}, ohne den Innenwiderstand des Treibers. Der Gegenspieler beginnt nach der Totzeit und weiteren ${ns(lead)} zu leiten.`
    if (need > row.max * SPREAD) { add(isRead(row.src) && slow.off > 2 * row.max ? 'error' : 'warn', 'gate-time', `${l.join(', ')}: Abschalten dauert etwa ${ns(slow.off)}, Totzeit von ${drv!.ref} ${row.how} ${ns(row.max)}`, `${calcText} Nötig wären also ${ns(need)} Totzeit, ${drv!.ref} (${drv!.value}) kann ${row.how} ${ns(row.max)}: Oberer und unterer Transistor an ${c.name(b.mid)} leiten bei jedem Umschalten gemeinsam, der Querstrom läuft durch beide. Den Gate-Widerstand verkleinern (rechnerisch höchstens ${show(slow.r.off * row.max / need, 'Ω')}) oder einen Zweig mit Diode zum schnellen Abschalten vorsehen (Kathode am Treiber).`, `${row.src}; ${slow.l.src}`, [...new Set([...l, ...us.map(q => q.f.ref), ...rs.map(f => f.ref), drv!.ref])]); continue }
    // Zwischen kleinster und größter Totzeit entscheiden Einstellung oder Streuung
    if (need > row.min) {
      const step = row.steps?.find(q => q[1] >= need)
      add('info', 'gate-time', `${[...new Set(t.filter(z => z.off - lead > row.min).map(z => z.q.f.ref))].join(', ')}: braucht ${ns(need)} Totzeit, ${drv!.ref} sichert ${row.steps ? 'in der kleinsten Stufe ' : ''}nur ${ns(row.min)} zu`, `${calcText} ${row.steps ? step ? `Sicher reicht es ab der Stufe ${ns(step[0])}, sie hält mindestens ${ns(step[1])} ein (Stufen: ${row.steps.map(q => ns(q[0])).join(', ')}). Diese Einstellung am Baustein prüfen.` : `Keine der Stufen (${row.steps.map(q => ns(q[0])).join(', ')}) sichert das zu, auch die längste nur ${ns(row.steps[row.steps.length - 1][1])}.` : `${need > row.max ? `Rechnerisch reicht auch die größte Totzeit von ${ns(row.max)} nicht ganz; Gate-Ladung und Schwelle streuen um etwa 20 %.` : 'Ein Exemplar am unteren Ende der Streuung lässt beide Transistoren kurz gemeinsam leiten.'} Den Gate-Widerstand etwas verkleinern.`}`, `${row.src}; ${slow.l.src}`, [...new Set([...us.map(q => q.f.ref), ...rs.map(f => f.ref), drv!.ref])]); continue
    }
    // Längste Zeit: Gate-Ladung durch den kleinsten Treiberstrom, dazu der Widerstand
    const late = Math.max(...t.map(z => z.off + z.r.gates * z.l.ceff * vg / (row.sink ?? 1)))
    const rc = `der Gate-Widerstand allein sperrt in ${ns(slow.off)}, ${drv!.ref} hält ${ns(row.min)} Totzeit ein`
    sure([[isRead(row.src), `${rc}; diese Totzeit von ${drv!.value} ist aber ${UNREAD}`], [row.sink, `${rc}; der Strom, mit dem ${drv!.value} das Gate entlädt, ist nicht hinterlegt`], [!row.sink || late <= row.min, `mit dem kleinsten Treiberstrom von ${show(row.sink ?? 0, 'A')} dauert das Abschalten bis zu ${ns(late)}, ${drv!.ref} sichert ${ns(row.min)} Totzeit zu`], [vcc !== undefined, `Versorgung von ${drv!.ref} nicht bekannt, gerechnet mit ${DRIVE} V`]])
  }

  // ---------------------------------------------------------------- Anlaufzeit gegen die Ladekapazität
  const g0 = (f: Footprint) => f.pads.some(p => p.net && at(p.net).some(o => prefix(o) === 'L'))
  for (const f of c.parts) {
    const row = c.isIC(f) ? SOFT.find(r => r.re.test(text(f))) : undefined
    // Regler mit Anlaufkondensator, aber ohne hinterlegten Ladestrom
    if (!row && c.isIC(f)) { const q = f.pads.find(p => p.net && SS_PIN.test(role(f, p).replace(/\s/g, ''))), k = q && at(q.net).filter(o => isC(o) && c.far(o, q.net).some(c.gnd)); if (q && k?.length && f.pads.some(p => p.net && at(p.net).some(o => prefix(o) === 'L'))) open.push({ what: topic, why: `Ladestrom am Anlaufeingang von ${f.value} nicht hinterlegt`, ref: f.ref }); continue }
    const p = row && f.pads.find(q => q.net && row.pin.test(role(f, q).replace(/\s/g, ''))); if (!row || !p) continue
    const cs = at(p.net).filter(q => isC(q) && c.far(q, p.net).some(c.gnd)), farad = cs.reduce((s, q) => s + (faradOf(q) ?? NaN), 0)
    if (!cs.length) { if (g0(f)) open.push({ what: topic, why: 'kein Anlaufkondensator gefunden, die eingebaute Anlaufzeit ist nicht hinterlegt', ref: f.ref }); continue }
    if (!(farad > 0)) { open.push({ what: topic, why: 'Anlaufkondensator nicht lesbar', ref: f.ref }); continue }
    const tmin = farad * row.dv / row.i[2], ttyp = farad * row.dv / row.i[1], g = regulatorNets(c.board, f, c.gnd, c.roles(f)), coil = g?.sw ? at(g.sw).find(q => prefix(q) === 'L' && c.nets(q).length === 2) : undefined, out = g?.out ?? (coil && c.far(coil, g!.sw!)[0]), v = out ? c.v(out) : undefined
    if (pwmRow(text(f))) { open.push({ what: topic, why: `Anlaufzeit ${ttyp >= 0.1 ? `${de(ttyp, 2)} s` : `${de(ttyp * 1e3, 1)} ms`} gerechnet (${names(cs)}); den Strom je Puls begrenzen Drossel oder Streuinduktivität des Übertragers, die nicht bekannt sind`, ref: f.ref }); continue }
    if (!out || !v) { open.push({ what: topic, why: 'Ausgangsspannung nicht bekannt', ref: f.ref }); continue }
    const load = at(out).filter(q => isC(q) && c.far(q, out).some(c.gnd)), sum = load.reduce((s, q) => s + (faradOf(q) ?? 0), 0), i = sum * v / tmin, r = regRow(text(f)), lim = r?.ilim?.[0] ?? c.data(f)?.ioutMax
    if (!sum) { open.push({ what: topic, why: 'Ausgangskondensatoren nicht gefunden oder nicht lesbar', ref: f.ref }); continue }
    if (!lim) { open.push({ what: topic, why: `gerechnet ${show(i, 'A')} für ${cap(sum)}, Stromgrenze von ${f.value} nicht bekannt`, ref: f.ref }); continue }
    // Der Verbraucher läuft beim Anlauf mit, soweit er eingetragen ist
    const run = c.amps(out) ?? 0, all = i + run, need = lim > run ? farad * i / (lim - run) : undefined
    if (all > lim) add('warn', 'soft-start', `${f.ref} (${f.value}): ${show(all, 'A')} beim Anlauf, Stromgrenze ${show(lim, 'A')}`, `${names(cs)} (${cap(farad)}) lässt den Ausgang in ${de(tmin * 1e3, 2)} bis ${de(ttyp * 1e3, 2)} ms hochlaufen. ${cap(sum)} an ${c.name(out)} auf ${show(v, 'V')} zu laden braucht dabei C · U / t = ${show(i, 'A')}${run ? `, dazu kommen die eingetragenen ${show(run, 'A')} des Verbrauchers` : ', der Verbraucher kommt dazu'}. Der Regler läuft in seine Strombegrenzung, startet neu oder bleibt hängen. ${need ? `Anlaufkondensator auf mindestens ${cap(need)} vergrößern oder die Ausgangskapazität verkleinern.` : 'Schon der Verbraucher allein erreicht die Stromgrenze.'}`, row.src, [f.ref, ...cs.map(q => q.ref), ...load.map(q => q.ref).slice(0, 6)])
    else prove(f.ref, [[isRead(row.src), `Ladestrom am Anlaufeingang ist ${UNREAD}`], [load.every(q => faradOf(q) !== undefined), 'Wert eines Ausgangskondensators nicht lesbar'], [run > 0 || all <= 0.5 * lim, `das Laden allein braucht ${show(i, 'A')} von ${show(lim, 'A')}, der Strom des Verbrauchers an ${c.name(out)} ist nicht eingetragen`]], topic)
  }
}))

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const TIMING_INFO: Record<string, [checked: string, limit: string]> = {
  'gate-time': ['Abschaltzeit der MOSFETs aus Gate-Widerstand und Gate-Ladung gegen die Totzeit des Treibers', 'höchstens die größte Totzeit des Treibers, 20 % Streuung eingerechnet; Hinweis über der kleinsten'],
  'soft-start': ['Strom zum Laden der Ausgangskondensatoren während der eingestellten Anlaufzeit, dazu der eingetragene Verbraucher', 'höchstens die Stromgrenze des Reglers']
}
