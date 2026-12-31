// Leistungsschalter und Verpolschutz: Reicht die Gate-Spannung, fehlt an einer Lastklemme die Freilaufdiode, und hält die Z-Diode am Gate ihren
// Strom aus? Die obere Grenze der Gate-Spannung prüft derating.ts (derate-vgs), die Kanalart valueRules.ts.
import type { Footprint } from '../model'
import { loadKind } from '../design/loads'
import { espChip, isMcuName } from '../parts/mcuPins'
import { coreNets } from '../parts/corePins'
import { NOT_READ } from '../parts/origin'
import { mosGate } from '../sim/models'
import { diodeLimits, fetChannel, fetNets, gateVolts, isFet, prefix, show, tvsLimits } from './derating'
import { diodeEnds, isLedPart } from './diodes'
import { de, GATE_SERIES, les, par, tools, type ValueCtx } from './valueRules'
import { zenerVolts } from './voltages'

/** Kleinste Gate-Spannung (V), für die der Hersteller einen Einschaltwiderstand zusichert – Typen, die sim/models.ts nicht kennt */
const GATE: [RegExp, number, string][] = [
  [/AO3407/, 4.5, les('AOS AO3407A', 'Tab. „Static Parameters": RDS(ON) höchstens 78 mΩ bei −4,5 V')],
  [/AO3422/, 2.5, les('AOS AO3422', 'Tab. „Static Parameters": RDS(ON) höchstens 200 mΩ bei 2,5 V')], [/IRLR3636/, 4.5, les('Infineon IRLR3636PbF (PD-96224)', 'S. 2 „Static": RDS(on) zugesichert bis hinab zu 4,5 V')],
  [/SSM3K2615/, 3.3, 'Toshiba SSM3K2615R (Rev. 2.0), Tab. 5.1: RDS(ON) höchstens 580 mΩ bei 3,3 V (nachgelesen 2026-12-25)']
]
/** Kleinsignaltypen: Unterhalb der zugesicherten Gate-Spannung tragen sie kleine Ströme trotzdem */
const SMALL = /BSS138|2N700[02]|BS170|BSS84|NDS7002/
/** Verlustleistung von Z-Dioden bei 25 °C Umgebung (W) */
const ZENER_W: [RegExp, number, string][] = [[/BZT52/, 0.37, les('Diodes BZT52C (DS18004 Rev. 38)', '„Thermal Characteristics": 370 mW bei 25 °C Umgebung auf 1 Zoll Kupfer, 500 mW nur bei 75 °C an den Anschlüssen')], [/BZX84/, 0.35, 'Diodes BZX84C (DS18001): 350 mW (nachgelesen 2026-12-25)']]

export function gateRules(x: ValueCtx): void {
  const { limits: c, add, open } = x, board = c.board, { text, isR, isConn, isQ, at, resAt, reach, low, rail, nominal, names } = tools(c)
  const want = board.design?.want, wish = board.design?.wish ?? '', loadAmps = want?.find(w => w.key === 'loadAmps')?.v
  const isD = (f: Footprint) => /^(D|CR|ZD|DZ|TVS)$/.test(prefix(f)) && c.nets(f).length === 2 && !isLedPart(f), conns = (n: number) => reach(n, 1).flatMap(at).filter(q => isConn(q) && !c.isIC(q))
  const drivers = (n: number, self: Footprint) => at(n).filter(q => q !== self && c.isIC(q))

  // ---------------------------------------------------------------- Gate-Spannung zu klein
  for (const f of c.parts) {
    if (!isFet(c, f)) continue
    const q = fetNets(c, f), ch = fetChannel(c, f); if (!q.g || !q.s || !q.d || !ch || q.g === q.s) continue
    const { g, s, d } = q as { g: number; s: number; d: number }
    let u: number | undefined, how = '', refs: Footprint[] = []
    if (ch === 'N') {
      // Gegen Masse, damit Pegelwandler und Schalter an Plus nicht mitzählen
      if (!low(s) || c.v(g) !== undefined && !c.volts.get(g)!.sources.every(z => z.kind === 'teiler')) continue
      const rs = resAt(g), down = rs.filter(r => c.gnd(r.to) || r.to === s), rd = down.length ? par(down.map(r => r.ohm ?? NaN)) : Infinity
      // Speisung des Gates: ein Baustein direkt oder hinter einem Widerstand, sonst ein Pull-up an einer Schiene
      const feeds = [{ n: g, r: 0, f: undefined as Footprint | undefined }, ...rs.filter(r => !down.includes(r)).map(r => ({ n: r.to, r: r.ohm ?? NaN, f: r.f }))].flatMap(z => {
        const v = z.f && rail(z.n) !== undefined ? nominal(z.n) : undefined; if (v !== undefined) return [{ ...z, v, who: c.name(z.n) }]
        const ic = drivers(z.n, f)[0]; if (!ic) return []
        const inner = coreNets(c.board, ic), rails = [...new Set(c.nets(ic).filter(n => rail(n) !== undefined && !inner.has(n)).map(n => nominal(n)!))], mcu = isMcuName(ic) || !!espChip(ic)
        // Mehrere Versorgungen: Beim Controller treibt die kleinste, bei anderen Bausteinen ist es nicht zu erkennen
        return rails.length && (mcu || Math.max(...rails) <= 1.2 * Math.min(...rails)) ? [{ ...z, v: Math.min(...rails), who: `${ic.ref} an ${show(Math.min(...rails), 'V')}` }] : []
      })
      if (feeds.length !== 1 || Number.isNaN(feeds[0].r) || Number.isNaN(rd)) continue
      const z = feeds[0]; u = rd === Infinity ? z.v : z.v * rd / (rd + z.r); refs = [...(z.f ? [z.f] : []), ...down.map(r => r.f)]
      how = `${z.who}${z.f ? `, Vorwiderstand ${z.f.ref} ${show(z.r, 'Ω')}` : ''}${down.length ? `, nach Masse ${names(down.map(r => r.f))} ${show(rd, 'Ω')}` : ''}`
    } else {
      const v = gateVolts(c, f, g, s, 'P'), top = c.near(s), nom = nominal(s); if (!v || !top) continue
      // Umschaltung zweier Quellen: Das Gate hängt an der anderen Einspeisung (Klemme oder Diode zur Source) und mit einem Widerstand an Masse.
      // Liegt sie an, soll der Transistor sperren; fehlt sie, zieht der Widerstand ihn auf
      if (rail(g) !== undefined && resAt(g).some(r => c.gnd(r.to)) && c.on(g).some(q => /^(D|CR)$/.test(prefix(q.f)) && c.far(q.f, g).includes(s))) continue
      u = nom ? v.u * Math.min(1, nom / top) : v.u; how = v.how; refs = resAt(g).map(r => r.f)
    }
    // Der Wert zählt vor der Herstellernummer: Sie kann noch vom Vorgänger stammen
    const v0 = f.value.toUpperCase(), own = GATE.find(([re]) => re.test(v0)), row = mosGate(v0) ?? (own ? undefined : mosGate(text(f))), first = own || row ? undefined : c.data(f)?.rdsAt?.[0], spec = own?.[1] ?? row?.spec ?? first?.vgs
    // Ohne Datenblattwert ist erst eine Gate-Spannung ab etwa 10 V für übliche Leistungstypen unkritisch
    if (!spec) { if (u < 9.5) open.push({ what: 'Gate-Spannung des MOSFET', why: 'nötige Gate-Spannung des Typs nicht hinterlegt', ref: f.ref }); continue }
    if (u >= spec * 0.95) continue
    const amps = c.amps(d) ?? (conns(d).length ? loadAmps : undefined), src = own?.[2] ?? first?.from ?? (row!.read ? row!.src : `${f.value}: ${NOT_READ}`)
    if (SMALL.test(v0) && row && u > row.vth) {
      // Sättigungsstrom eines schwachen Exemplars: K aus dem zugesicherten Einschaltwiderstand, Schwelle am oberen Ende
      const can = 0.5 * (u - row.vth) ** 2 / (row.mohm / 1000 * (row.spec - row.vth))
      if (amps === undefined) { open.push({ what: 'Gate-Spannung des MOSFET', why: `unter ${show(spec, 'V')}, Laststrom nicht eingetragen`, ref: f.ref }); continue }
      if (amps <= can / 2) continue
    }
    const load = amps !== undefined ? ` bei ${show(amps, 'A')} Last` : ''
    add('warn', 'gate-drive', `${f.ref} (${f.value}): nur ${show(u, 'V')} am Gate, nötig sind ${show(spec, 'V')}`, `${how}. ${u <= (row?.vth ?? 0) ? `Das liegt unter der größten Schwellspannung (${show(row!.vth, 'V')}): Der Transistor schaltet nicht ein.` : `Einen kleinen Einschaltwiderstand sichert der Hersteller erst ab ${show(spec, 'V')} zu; darunter leitet der Transistor nur halb und wird heiß${load}.`} ${refs.length > 1 ? 'Vorwiderstand kleiner oder Ableitwiderstand größer wählen, üblich sind 100 Ω und 10 kΩ.' : 'Einen Typ für kleinere Gate-Spannung nehmen oder einen Gate-Treiber vorsehen.'}`, `${src}; Spannung aus dem Teiler gerechnet`, [f.ref, ...refs.map(r => r.ref)], f.at)
  }

  // ---------------------------------------------------------------- Reihenwiderstand am Gate zu groß zum Takten
  for (const f of c.parts) {
    if (!isFet(c, f)) continue
    const g = fetNets(c, f).g; if (!g || c.v(g) !== undefined && !c.volts.get(g)!.sources.every(z => z.kind === 'teiler') || at(g).some(q => prefix(q) === 'C' || c.isIC(q) || isQ(q) && q !== f && !isFet(c, q))) continue   // Kondensator am Gate: langsames Schalten ist gewollt
    for (const r of resAt(g)) {
      if (c.gnd(r.to) || rail(r.to) !== undefined || c.nets(f).includes(r.to) || !drivers(r.to, f).length || r.ohm === undefined || r.ohm <= GATE_SERIES) continue
      const t = 2.3 * r.ohm * 1e-9, pwm = /PWM|DIM|HEAT|HEIZ/i.test(c.name(r.to)) || /\bPWM\b|dimm/i.test(wish)
      if (pwm) add('warn', 'gate-series', `${r.f.ref}: ${show(r.ohm, 'Ω')} vor dem Gate von ${f.ref} sind für PWM zu viel`, `Der Widerstand muss das Gate bei jedem Takt umladen. Mit 1 nF dauert das rund ${show(t, 's')}, bei großen MOSFETs ein Mehrfaches; so lange leitet ${f.ref} nur halb und wird heiß. Üblich sind 10 bis 100 Ω, der Ableitwiderstand nach Masse bleibt bei 10 bis 100 kΩ.`, 't = 2,3 · R · C mit 1 nF Gate-Kapazität als Richtwert', [r.f.ref, f.ref], r.f.at)
      else open.push({ what: 'Schaltzeit des MOSFET', why: `${show(r.ohm, 'Ω')} vor dem Gate, Takt nicht bekannt`, ref: r.f.ref })
    }
  }

  // ---------------------------------------------------------------- Freilaufdiode an der Klemme
  /** PWM-Leitung eines vierpoligen Lüfters: Der Lüfter hängt fest an Plus und Masse, der Transistor zieht nur seinen Steuereingang (wenige mA) nach Masse */
  const fanControl = (d: number) => conns(d).some(q => { const n = c.nets(q), t = `${q.lib} ${q.value}`; return n.some(c.gnd) && n.some(m => m !== d && !c.gnd(m) && (rail(m) ?? 0) > 0) && q.pads.length >= 4 && (/fan|l(?:ü|ue)fter/i.test(t) || /PWM|CTRL|CONTROL/i.test(c.name(d))) })
  // Relais auf der Platine prüft review.ts (relay-diode); hier geht es um Lasten, die an einer Klemme hängen
  const outs = c.parts.filter(f => isFet(c, f)).flatMap(f => {
    const q = fetNets(c, f), ch = fetChannel(c, f); if (!q.g || !q.d || !q.s) return []
    const { d, s, g } = q as { d: number; s: number; g: number }, side = ch !== 'P' && low(s) ? 'low' as const : ch !== 'N' && (rail(s) ?? 0) > 0 ? 'high' as const : undefined
    if (!side || c.gnd(d) || rail(d) !== undefined || !conns(d).length) return []
    // Ein fest verdrahtetes Gate gehört zum Verpolschutz, ein zweiter Transistor am Ausgang zu einer Halbbrücke
    const driven = [g, ...resAt(g).map(r => r.to)].some(n => !c.gnd(n) && at(n).some(o => o !== f && (c.isIC(o) || isQ(o)))), nets = reach(d, 1)
    if (!driven || nets.flatMap(at).some(o => o !== f && isFet(c, o) && fetNets(c, o).d === d && fetChannel(c, o) !== ch)) return []
    const guard = nets.flatMap(n => at(n).filter(o => isD(o) && (c.far(o, n).some(m => !c.gnd(m) && conns(m).length > 0 || (side === 'low' ? rail(m) !== undefined || c.gnd(m) && (tvsLimits(o) || zenerVolts(o)) : c.gnd(m) || rail(m) !== undefined))) || isR(o) && c.far(o, n).some(m => at(m).length === 2 && at(m).some(k => prefix(k) === 'C'))))
    return [{ f, d, side, conn: conns(d)[0], guard: guard.length > 0 }]
  }).filter((o, i, l) => l.findIndex(p => p.d === o.d) === i && !(o.side === 'low' && fanControl(o.d)))
  for (const o of outs) {
    if (o.guard) {
      // Beim Abschalten übernimmt die Freilaufdiode den ganzen Laststrom: Nach einer Änderung passt sie oft nicht mehr dazu
      const amps = c.amps(o.d), fly = o.side === 'low' && amps && loadKind(`${wish} ${o.conn.value} ${c.name(o.d)}`) !== 'resistive' ? at(o.d).filter(q => isD(q) && !tvsLimits(q) && !zenerVolts(q) && c.far(q, o.d).some(m => rail(m) !== undefined)) : []
      const cap = fly.map(q => diodeLimits(c, q)?.i), sum = cap.reduce<number>((s, x) => s + (x ?? 0), 0)
      if (fly.length && amps! > sum * 1.02) {
        if (cap.some(x => !x)) open.push({ what: 'Strom der Freilaufdiode an der Klemme', why: 'Nennstrom der Diode nicht bekannt', ref: fly[0].ref })
        else add('warn', 'flyback-current', `${names(fly)}: ${fly[0].value} trägt ${show(sum, 'A')}, die Last an ${o.conn.ref} zieht ${show(amps!, 'A')}`, `Schaltet ${o.f.ref} ab, fließt der ganze Laststrom durch ${names(fly)} weiter, bei PWM in jeder Pause. Eine Schottky-Diode mit mindestens ${show(amps!, 'A')} einsetzen (bis 3 A SS34 bzw. SS36, bis 5 A SS56).`, 'Stromstetigkeit an der Induktivität: i(0) = Laststrom; Nennstrom IF(AV) der Diode', [...fly.map(q => q.ref), o.f.ref, o.conn.ref], fly[0].at)
      }
      continue
    }
    const kind = loadKind(`${wish} ${o.conn.value} ${c.name(o.d)}`), peers = outs.filter(p => p.guard && p.side === o.side)
    if (kind === 'resistive') continue
    if (kind === 'unknown' && !peers.length) { open.push({ what: 'Freilaufdiode an der Klemme', why: 'Art der Last nicht bekannt', ref: o.conn.ref }); continue }
    // Eine Diode, die nur noch mit einem Ende an Plus hängt, war dafür gedacht
    const loose = peers.length < outs.length ? c.parts.filter(q => /^(D|CR)$/.test(prefix(q)) && q.pads.length === 2 && c.nets(q).length === 1 && (o.side === 'low' ? rail(c.nets(q)[0]) !== undefined : c.gnd(c.nets(q)[0]))) : []
    const said = /relais|ventil|motor|pumpe|l(?:ü|ue)fter|magnet|spule|sch(?:ü|ue)tz|summer|t(?:ü|ue)r(?:ö|oe)ffner/i.exec(wish)?.[0]
    add('warn', 'load-diode', `${o.conn.ref}: Ausgang ${c.name(o.d)} ohne Freilaufdiode`, `${o.f.ref} (${o.f.value}) schaltet die Last an ${o.conn.ref}. ${kind === 'inductive' ? `Der Auftrag nennt dort eine Spule oder einen Motor${said ? ` („${said}")` : ''}.` : `${peers.length === 1 ? 'Der andere Ausgang hat' : 'Die anderen Ausgänge haben'} eine Diode (${peers.map(p => c.name(p.d)).slice(0, 4).join(', ')}).`}${loose.length ? ` ${loose.map(q => q.ref).join(', ')} hängt nur mit einem Anschluss an ${c.name(c.nets(loose[0])[0])}, der andere ist lose.` : ''} Beim Abschalten steigt die Spannung ohne Diode auf ein Vielfaches der Versorgung, der Transistor schlägt durch. Eine Schottky-Diode von ${o.side === 'low' ? `${c.name(o.d)} (Anode) nach Plus der Last (Kathode)` : `Masse (Anode) nach ${c.name(o.d)} (Kathode)`} setzen. Hängt dort nur eine ohmsche Last (LED-Streifen, Heizung), den Punkt mit Begründung freigeben.`, 'Induktionsgesetz U = L · di/dt; Beschaltung und Auftrag dieser Platine', [o.conn.ref, o.f.ref, ...loose.map(q => q.ref)], o.conn.at)
  }

  // ---------------------------------------------------------------- Z-Diode am Gate: Richtung, Strom, Leistung
  for (const z of c.parts) {
    if (!isD(z) || tvsLimits(z)) continue
    const vz = zenerVolts(z), e = vz ? diodeEnds(c, z) : undefined; if (!vz || !e || c.gnd(e.a) && rail(e.k) === undefined) continue
    const fet = c.parts.find(f => { if (!isFet(c, f)) return false; const q = fetNets(c, f); return q.g && q.s && q.g !== q.s && (q.g === e.a && q.s === e.k || q.g === e.k && q.s === e.a) })
    if (fet) {
      const q = fetNets(c, fet), ch = fetChannel(c, fet), right = ch === 'P' ? e.k === q.s : ch === 'N' ? e.k === q.g : true
      if (!right) { add(e.how !== 'Druck' && q.sure ? 'error' : 'warn', 'gate-zener', `${z.ref} (${z.value}): Z-Diode am Gate von ${fet.ref} verkehrt herum`, `Die Kathode liegt an ${c.name(e.k)}. Beim ${ch}-Kanal-MOSFET gehört sie an ${ch === 'P' ? 'die Source' : 'das Gate'}. So leitet die Diode in Durchlassrichtung und hält die Gate-Spannung bei etwa 0,7 V: ${fet.ref} (${fet.value}) schaltet nicht ein.`, `Lage der Kathode: ${e.how}; Kanalart aus der Bauteildatenbank`, [z.ref, fet.ref], z.at); continue }
    }
    // Strom durch eine Z-Diode, deren Anode nicht an Masse liegt: über die Widerstände, die sie nach unten ziehen
    const top = rail(e.k); if (top === undefined || c.gnd(e.a) || c.v(e.a) !== undefined && rail(e.a) !== undefined) continue
    const pulls = resAt(e.a).filter(r => c.gnd(r.to) || c.v(r.to) === undefined && at(r.to).some(o => isQ(o) && c.nets(o).some(c.gnd))); if (!pulls.length) continue
    if (pulls.some(r => r.ohm === undefined)) { open.push({ what: 'Strom durch die Z-Diode am Gate', why: 'Widerstandswert nicht lesbar', ref: z.ref }); continue }
    const r = par(pulls.map(p => p.ohm!)), i = (top - vz) / Math.max(r, 0.1), p = i * vz; if (i <= 0) continue
    const w = ZENER_W.find(([re]) => re.test(text(z))), derate = Math.max(0, (150 - c.prof.ambient) / 125), max = w && w[1] * derate
    if (!max) { if (p > 0.05) open.push({ what: 'Leistung der Z-Diode am Gate', why: `rechnerisch ${show(p, 'W')}, Grenzwert des Typs nicht hinterlegt`, ref: z.ref }); continue }
    if (p > max) add('warn', 'gate-zener', `${names(pulls.map(q => q.f))}: ${show(r, 'Ω')} hinter ${z.ref} (${z.value}) lassen ${show(i, 'A')} fließen, die Z-Diode setzt ${show(p, 'W')} um, erlaubt sind ${show(max, 'W')}`, `Von ${c.name(e.k)} (bis ${show(top, 'V')}) fließt der Strom dauernd über ${z.ref} und ${names(pulls.map(q => q.f))} nach Masse. Die Z-Diode brennt durch, danach fehlt dem Gate${fet ? ` von ${fet.ref}` : ''} der Schutz. Das Gate braucht keinen Strom: Üblich sind 10 bis 100 kΩ, mindestens nötig ${show((top - vz) * vz / (0.5 * max), 'Ω')}.`, `I = (U − Uz) / R; ${w![2]}, bei ${de(c.prof.ambient, 0)} °C Umgebung, linear auf 0 bei 150 °C`, [...pulls.map(q => q.f.ref), z.ref], pulls[0].f.at)
  }
}

export const GATE_INFO: Record<string, [checked: string, limit: string]> = {
  'gate-drive': ['Gate-Spannung der MOSFETs aus Treiber, Vor- und Ableitwiderstand', 'kleinste Gate-Spannung mit zugesichertem Einschaltwiderstand'],
  'gate-series': ['Reihenwiderstand vor dem Gate getakteter MOSFETs', 'höchstens 4,7 kΩ (Richtwert)'],
  'flyback-current': ['Freilaufdiode zum Laststrom', 'Nennstrom der Diode mindestens der eingetragene Laststrom'],
  'load-diode': ['Freilaufdiode an geschalteten Lastklemmen', 'vorhanden, wenn der Auftrag eine Spule oder einen Motor nennt oder die übrigen Ausgänge eine haben'],
  'gate-zener': ['Z-Diode am Gate: Richtung, Strom und Leistung', 'Kathode an der Plusseite, Verlustleistung des Typs']
}
