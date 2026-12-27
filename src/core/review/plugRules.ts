// Steckmodule, Lüfterstecker, Servos und Temperaturfühler: Fehler zwischen der Platine und dem, was daran gesteckt wird. Die Platine ist dabei elektrisch
// in Ordnung, das Gerät läuft trotzdem nicht. Beurteilt wird nur, was Wert, Bauform oder Netznamen eindeutig zeigen.
import { isPin, type Footprint, type Pad } from '../model'
import { netCurrents } from '../current/ampacity'
import { ntcIn } from '../design/fnValues'
import { STEPPERS, type StepperType } from '../design/io'
import { netLeaf } from '../netNames'
import { prefix, show, zenerRail } from './derating'
import { NOT_READ } from '../parts/origin'
import { isSolidState } from './coil'
import { regulatorNets, zenerVolts, type NetVoltage } from './voltages'
import { de, READY_MODULE, tools, type ValueCtx } from './valueRules'

/** Treibermodul im Steckplatz mit 2 × 8 Stiften (Pololu-Belegung) */
export const stepperOf = (f: Footprint): StepperType | undefined => /Pololu_Breakout/i.test(`${f.lib} ${f.props.FootprintId ?? ''}`) || /MODUL|STEPSTICK/i.test(f.value) ? (Object.keys(STEPPERS) as StepperType[]).find(k => f.value.toUpperCase().includes(k)) : undefined
/** Fertigplatine mit Baustein: trägt meist einen eigenen Regler, die Grenze des nackten Chips gilt an ihrem Anschluss nicht */
const BREAKOUT = /\bGY-|MODUL|BREAKOUT|BOARD|PIN_?(?:HEADER|SOCKET)|^MODULE:|^CONNECTOR/i
/** Anteil der Versorgung, den ein Fühler bei 25 °C übrig lassen soll (Richtwert): Außerhalb ändert sich die Spannung mit der Temperatur kaum noch.
 *  Gerechnet mit B = 3950 K an 3,3 V: 1 kΩ zu 10 kΩ (91 %) bringt noch 12 mV je Grad, 470 Ω (96 %) nur noch 6 mV */
const NTC_SPAN = [0.12, 0.93] as const
/** Obere Grenze für Fühler ab 47 kΩ: Sie messen meist heiße Teile (Heizbett, Düse), dort sinkt ihr Widerstand weit unter den Wert bei 25 °C */
const NTC_TOP_HOT = 0.96
/** Darüber nehmen auch Hochvolt-Servos Schaden: Sie sind für zwei Lithiumzellen gebaut, voll 8,4 V (Richtwert) */
const SERVO_MAX = 8.4
/** Darlington-Treiber: Strom je Ausgang und zusammen (A), Sperrschicht im Betrieb, Restspannung typisch bei drei Strömen, Wärmewiderstand je Gehäuse, Pin von COM.
 *  ULN2003A und ULN2004A: TI SLRS027T, Tab. 5.1 (Ausgang 500 mA, alle zusammen 2,5 A), 5.3 (Sperrschicht im Betrieb bis 125 °C), 5.4 (Wärmewiderstand), 5.6 (Restspannung).
 *  ULN2803A: gleiche Stufen mit acht Kanälen; die Zahlen sind Richtwerte, siehe src */
interface Uln { name: string; re: RegExp; ways: number; com: string; one: number; all: number; tj: number; sat: readonly (readonly [number, number])[]; rth: [RegExp, number][]; src: string }
const ULNS: Uln[] = [
  { name: 'ULN2003', re: /ULN[02]?200[34]/i, ways: 7, com: '9', one: 0.5, all: 2.5, tj: 125, sat: [[0.1, 0.9], [0.2, 1], [0.35, 1.2]], rth: [[/TSSOP/i, 114.1], [/DIP/i, 66.7], [/SOIC-16W|SO-16_5\.3|SOP-16_5\.3/i, 95], [/SOIC|SO-?16|SOP-16/i, 88.6]], src: 'TI ULN2003A (SLRS027T), Tab. 5.1, 5.3, 5.4 und 5.6; gerechnet mit typischer Restspannung' },
  { name: 'ULN2803', re: /ULN[02]?280[34]/i, ways: 8, com: '10', one: 0.5, all: 2.5, tj: 125, sat: [[0.1, 0.9], [0.2, 1], [0.35, 1.3]], rth: [[/DIP/i, 60], [/SOIC|SO-?18|SOP-?18/i, 66]], src: `Richtwerte für den ULN2803A (0,5 A je Ausgang, 2,5 A gesamt): ${NOT_READ}` }
]
/** Lasten mit Spule nach Wert, Netz- oder Bauteilname */
const COIL_LOAD = /RELA[IY]|MOTOR|VENTIL|VALVE|SOLENOID|MAGNET|PUMP/i
/** Widerstand eines Fühlers bei 25 °C aus dem Wert (Ω): „10k", „4k7", „10k3950", „100 kΩ". „1kW" ist eine Leistung, „B3950K" der B-Wert */
export function ntcOhm(value: string): number | undefined {
  const m = /(?<![\d.,]|(?<![A-Z])B[\s=:]*)(\d+(?:[.,]\d+)?)\s*k(?:(\d{1,2})(?!\d))?(?!(?!ohm)[a-z])/i.exec(value); if (!m) return undefined
  return (m[2] && !/[.,]/.test(m[1]) ? +`${m[1]}.${m[2]}` : parseFloat(m[1].replace(',', '.'))) * 1000
}
/** 3V3(OUT) des Pico (A) */
const PICO_OUT = 0.3

/** Höchste Spannung im Betrieb: voller Akku, Obergrenze einer Vorgabe. Liegt die hergeleitete weit über der Nennspannung des Netzes, ist die Herleitung zweifelhaft */
const topVolts = (v: NetVoltage) => v.v <= 1.2 * v.nom || v.sources.some(s => s.kind === 'vorgabe') ? v.v : v.nom

export function plugRules(x: ValueCtx): void {
  const { limits: c, add, open } = x, { text, role, isConn, at, resAt, rail, names } = tools(c), board = c.board, cur = netCurrents(board)
  const pins = (f: Footprint) => f.pads.filter(p => isPin(p)), pad = (f: Footprint, re: RegExp) => pins(f).find(p => re.test(role(f, p).replace(/[~{}/]/g, '').toUpperCase()))

  // ---------------------------------------------------------------- Schrittmotormodul: Freigabe und Motorspannung
  for (const f of c.parts) {
    const type = stepperOf(f); if (!type) continue
    const en = pad(f, /^N?EN(ABLE|N)?$/), src = 'Pololu DRV8825 und A4988 Stepper Motor Driver Carrier, Watterott SilentStepStick TMC2209: EN ist Low-aktiv, High sperrt den Ausgang'
    if (en?.net) {
      const v = rail(en.net), rs = resAt(en.net), // Freigaben anderer Treibermodule steuern nichts; ein Widerstand zu einem Netz, an dem noch etwas hängt, tut es
        idle = at(en.net).every(q => q === f || /^(R|C|TP)$/.test(prefix(q)) || !!stepperOf(q)) && rs.every(r => rail(r.to) !== undefined || c.gnd(r.to) || at(r.to).length < 2),
        up = rs.filter(r => rail(r.to) !== undefined), down = rs.filter(r => c.gnd(r.to))
      if (v !== undefined || idle && up.length && !down.length) add('error', 'module-enable', `${f.ref} (${f.value}): Freigabe EN liegt fest auf ${c.name(v !== undefined ? en.net : up[0].to)}`, `EN schaltet mit Low ein. Fest auf Plus bleibt der Treiber gesperrt, der Motor bewegt sich nie. EN an einen Ausgang des Controllers legen, 10 kΩ nach Plus halten ihn beim Start aus.`, src, [f.ref, ...up.map(r => r.f.ref)], en.at)
      else if (c.gnd(en.net) || idle && down.length && !up.length) add('warn', 'module-enable', `${f.ref} (${f.value}): Freigabe EN liegt fest auf Masse`, `Der Treiber ist dauernd aktiv: Der Motor steht vom Einschalten an unter Strom, wird warm und lässt sich nicht abschalten. EN an einen Ausgang des Controllers legen, 10 kΩ nach Plus halten ihn beim Start aus. Ist das Haltemoment immer gewollt, den Punkt mit Begründung freigeben.`, src, [f.ref, ...down.map(r => r.f.ref)], en.at)
    }
    const vm = pad(f, /^VMOT$/), u = vm?.net ? c.v(vm.net) : undefined, s = STEPPERS[type]
    if (u !== undefined && u > s.vAbs * 1.001) add('error', 'module-voltage', `${f.ref} (${f.value}): ${show(u, 'V')} an VMOT, erlaubt sind höchstens ${show(s.vAbs, 'V')}`, `${c.name(vm!.net)} führt ${show(u, 'V')} (${c.volts.get(vm!.net)!.how}). Ein Modul mit höherer Motorspannung nehmen, z. B. DRV8825 (bis ${STEPPERS.DRV8825.vMax} V).`, 'Grenzwerte der Module wie im Baukasten (Pololu, Watterott)', [f.ref], vm!.at)
  }

  for (const f of c.parts) {
    if (!isConn(f)) continue
    const P = pins(f).filter(p => p.net), by = (n: string) => P.find(p => p.num === n), t = `${f.value} ${f.lib.split(':').pop()}`
    // ---------------------------------------------------------------- Lüfterstecker: Stift 1 Masse, Stift 2 +12 V. Klemmen und Stiftleisten belegt jeder, wie er will
    const a = by('1'), b = by('2'), e = by('3')
    if (/Fan_?Pin_?Header|KK-?254|FAN[-_ ]?(?:CONN|HEADER)/i.test(f.lib) && /1x0?[34]/i.test(f.lib)) {
      const hot = [a, e].find(p => p && (rail(p.net) ?? 0) > 4), turned = hot === a && b && c.gnd(b.net)
      if (hot) add('error', 'connector-polarity', turned ? `${f.ref}: Plus und Masse am Lüfterstecker vertauscht` : `${f.ref}: ${c.name(hot.net)} liegt am Lüfterstecker auf Stift ${hot.num} statt 2`, `${P.map(p => `Stift ${p.num}: ${c.name(p.net)}`).join(', ')}. PC-Lüfter haben Masse auf Stift 1, Plus auf Stift 2 und den Tacho auf Stift 3; der Stecker passt nur in einer Richtung, der Lüfter ${turned ? 'bekommt so die Spannung verkehrt herum' : 'läuft so nicht oder nimmt Schaden'}.`, 'Intel „4-Wire Pulse Width Modulation (PWM) Controlled Fans", Rev. 1.3: Stift 1 GND, 2 +12 V, 3 Tacho, 4 PWM; dreipolig dieselbe Folge', [f.ref], hot.at)
    }

    // ---------------------------------------------------------------- Servo an zu kleiner Versorgung
    // Eine Leiste mit mehreren Servosignalen führt zu einem eigenen Servotreiber: Ihr Plus ist dessen Logik, nicht die Servos
    if (/servo/i.test(f.value) && !/TREIBER|DRIVER|PCA9685/i.test(f.value) || P.length <= 3 && P.some(p => /^SERVO/i.test(netLeaf(c.name(p.net))))) {
      // Alle Plus-Stifte: Neben 3,3 V für die Logik kann auf dem nächsten Stift 12 V liegen. Es zählt der höchste
      const plus = P.filter(p => (rail(p.net) ?? 0) > 0).sort((p, q) => rail(q.net)! - rail(p.net)!)[0], v = plus && rail(plus.net)!
      if (plus && v! > SERVO_MAX * 1.02) add('error', 'servo-supply', `${f.ref}: Servo an ${show(v!, 'V')} (${c.name(plus.net)})`, `Modellbauservos vertragen 4,8 bis 6 V, Hochvolt-Ausführungen bis ${show(SERVO_MAX, 'V')}. An ${c.name(plus.net)} gehen sie kaputt. Einen Abwärtswandler auf 5 oder 6 V vorsehen, der den Anlaufstrom aller Servos liefert.`, 'Übliche Servodaten (z. B. TowerPro SG90 und MG996R: 4,8 V bis 6 V; Hochvolt-Servos für zwei Lithiumzellen), Richtwert', [f.ref], plus.at)
      else if (plus && v! < 4.5) add('warn', 'servo-supply', `${f.ref}: Servo an ${show(v!, 'V')} (${c.name(plus.net)})`, `Modellbauservos brauchen 4,8 bis 6 V und ziehen beim Anlaufen je 0,5 bis 2 A. An ${c.name(plus.net)} laufen sie nicht und reißen die Versorgung des Controllers mit. Plus der Servos an die 5-V-Einspeisung legen, die Steuerleitung bleibt am Controller.`, 'Übliche Servodaten (z. B. TowerPro SG90 und MG996R: 4,8 V bis 6 V), Richtwert', [f.ref], plus.at)
    }
  }

  // ---------------------------------------------------------------- Baustein an zu hoher Versorgung (Controller und Regler haben eigene Regeln)
  for (const f of c.parts) {
    const d = c.data(f); if (d?.cls !== 'ic' || !d.vccMax || BREAKOUT.test(f.value) || BREAKOUT.test(f.lib) || regulatorNets(board, f, c.gnd, c.roles(f))) continue
    const own = d.supplyPin, hit = pins(f).filter(p => p.net && (own ? role(f, p) === own : /^([AD]?V(CC|DD)|VDD_?IO|VCC_?IO)\d?$/.test(role(f, p)))).flatMap(p => { const v = c.volts.get(p.net); return v ? [{ p, v, top: topVolts(v) }] : [] }).filter(q => !q.v.sources.some(s => s.doubt) && (q.v.nom > d.vccMax! * 1.02 || q.top > d.vccMax! * 1.01))
      .sort((a, b) => b.top - a.top)[0], over = hit && hit.v.nom > d.vccMax * 1.02, u = hit && (over ? hit.v.nom : hit.top)
    // Gibt es den Typ auch für höhere Spannung (Hinweis in den Bauteildaten), entscheidet die genaue Ausführung
    // Nur am oberen Ende des Bereichs darüber (voller Akku, höchste Eingangsspannung): Die Nennspannung passt, deshalb Warnung
    if (hit) add(d.note || !over ? 'warn' : 'error', 'chip-supply', `${f.ref} (${f.value}): ${over ? '' : 'bis '}${show(u!, 'V')} an ${role(f, hit.p)}, erlaubt sind höchstens ${show(d.vccMax, 'V')}`, `${c.name(hit.p.net)} führt ${over ? '' : `als Nennspannung ${show(hit.v.nom, 'V')}, höchstens `}${show(u!, 'V')} (${hit.v.how}). ${d.note ? `${d.note}. ` : ''}Den Baustein aus einer Schiene bis ${show(d.vccMax, 'V')} versorgen und die Signalpegel dazu prüfen.`, `Bauteildaten ${d.mpn}`, [f.ref], hit.p.at)
  }

  // Versorgung hinter Vorwiderstand und Z-Diode: Die Diode bestimmt, was am Baustein ankommt
  for (const f of c.parts) {
    const d = c.data(f); if (d?.cls !== 'ic' || !d.vccMax) continue
    const own = d.supplyPin, p = pins(f).find(p => p.net && (own ? role(f, p) === own : /^([AD]?V(CC|DD)|VDD_?IO|VCC_?IO)\d?$/.test(role(f, p))) && zenerRail(c, p.net)), z = p && zenerRail(c, p.net)!
    if (z && z.v > d.vccMax * 1.01) add('error', 'chip-supply', `${f.ref} (${f.value}): ${show(z.v, 'V')} an ${role(f, p)}, erlaubt sind höchstens ${show(d.vccMax, 'V')}`, `${c.name(p.net)} entsteht aus ${show(z.top, 'V')} hinter ${z.from.map(r => r.f.ref).join(', ')}; ${z.z.ref} (${z.z.value}) begrenzt erst bei ${show(zenerVolts(z.z)!, 'V')}. Eine Z-Diode deutlich unter ${show(d.vccMax, 'V')} einsetzen.`, `Bauteildaten ${d.mpn}`, [f.ref, z.z.ref], p.at)
  }

  // ---------------------------------------------------------------- 3,3-V-Ausgang eines Fertigmoduls überlastet
  for (const f of c.parts) {
    if (!/PICO/i.test(text(f)) || !READY_MODULE.test(text(f))) continue
    const p = pad(f, /^3V3(_?OUT)?$/), x3 = p?.net ? cur.get(p.net) : undefined, i = x3?.current
    if (i === undefined || i <= PICO_OUT * 1.001 || c.on(p!.net).some(q => q.f !== f && c.isIC(q.f) && /OUT|^VO$/.test(role(q.f, q.pad)))) continue
    // Eine Stromklasse fasst mehrere Netze in halben Ampere zusammen und nennt den größten Strom darin: Bis 0,5 A kann dieses Netz darunter liegen
    if (x3!.from === 'class' && i <= 0.5 * 1.001) open.push({ what: 'Strom am 3,3-V-Ausgang des Pico', why: `nur als Netzklasse bis ${show(i, 'A')} eingetragen, erlaubt sind ${show(PICO_OUT, 'A')}`, ref: f.ref })
    else add('warn', 'module-output', `${f.ref}: ${show(i, 'A')} an ${c.name(p!.net)}, der 3,3-V-Ausgang des Pico liefert höchstens 300 mA`, `Der Regler sitzt auf dem Modul und versorgt auch den Controller. Größere Lasten an 5 V oder einen eigenen Regler legen.`, 'Raspberry Pi Pico Datasheet, Kap. „Pinout": 3V3(OUT) möglichst unter 300 mA belasten', [f.ref], p!.at)
  }

  // ---------------------------------------------------------------- Treiberbaustein ULN2003 und ULN2803: jeder Ausgang, alle zusammen, Freilaufdioden
  for (const f of c.parts) {
    const u = c.isIC(f) ? ULNS.find(q => q.re.test(text(f))) : undefined; if (!u) continue
    // Ausgänge nach Namen (1C, OUT1, O1), sonst nach Pinnummer: Sie liegen im 16- und 18-poligen Gehäuse den Eingängen gegenüber
    const way = (p: Pad) => { const m = /^(?:([1-8])C|O(?:UT)?_?([1-8]))$/.exec(role(f, p)); return m ? +(m[1] ?? m[2]) <= u.ways : pins(f).length === 2 * u.ways + 2 && !/[A-Z]/.test(role(f, p)) && +p.num > u.ways + 2 && +p.num <= 2 * u.ways + 2 }
    const out = pins(f).filter(p => p.net && way(p)), nets = [...new Set(out.map(p => p.net))].filter(n => c.on(n).some(q => q.f !== f)); if (!nets.length) continue
    commonDiodes(f, u, nets)
    const known = nets.flatMap(n => { const i = cur.get(n); return i ? [{ ...i, n, ways: out.filter(p => p.net === n).length }] : [] }), what = `Summe der Lasten am ${u.name}`
    if (known.length < nets.length) open.push({ what, why: `Strom an ${nets.length - known.length} von ${nets.length} Ausgängen nicht eingetragen`, ref: f.ref })
    if (!known.length) continue
    const rth = u.rth.find(([re]) => re.test(f.lib))?.[1], amb = c.prof.ambient
    const drop = (i: number) => { const [a, b, d] = u.sat, [l, h] = i <= b[0] ? [a, b] : [b, d]; return Math.max(a[1], l[1] + (h[1] - l[1]) * (i - l[0]) / (h[0] - l[0])) }
    const load = (l: typeof known) => { const sum = l.reduce((s, k) => s + k.current, 0), hot = l.find(k => k.current / k.ways > u.one * 1.001), watt = l.reduce((s, k) => s + k.current * drop(k.current / k.ways), 0), tj = rth === undefined ? undefined : amb + watt * rth; return { sum, hot, watt, tj, over: !!hot || sum > u.all * 1.001 || (tj ?? 0) > u.tj } }
    // Eine Netzklasse nennt nur die Obergrenze ihrer Netze: Zuerst zählen die Ströme, die je Ausgang eingetragen sind. Reichen sie schon, steht die Überlast fest
    const fixed = load(known.filter(k => k.from !== 'class')), all = load(known), x = fixed.over ? fixed : all
    if (!x.over) { if (rth === undefined) open.push({ what, why: 'Wärmewiderstand dieser Bauform nicht bekannt', ref: f.ref }); continue }
    if (!fixed.over && known.some(k => k.from === 'class')) { open.push({ what, why: `Ströme nur als Netzklasse eingetragen, zusammen höchstens ${show(all.sum, 'A')}`, ref: f.ref }); continue }
    const { hot, sum, watt, tj } = x
    add('warn', 'driver-sum', hot ? `${f.ref}: ${show(hot.current / hot.ways, 'A')} an einem Ausgang, erlaubt sind höchstens ${de(u.one)} A` : `${f.ref}: ${show(sum, 'A')} über alle Ausgänge zusammen`, `${tj === undefined ? '' : `Sind alle Lasten gleichzeitig an, fallen im Baustein rund ${show(watt, 'W')} an. Die Sperrschicht läge bei ${de(amb, 0)} °C Umgebung bei etwa ${de(tj, 0)} °C, im Betrieb sind höchstens ${u.tj} °C erlaubt. `}Je Ausgang sind ${de(u.one)} A erlaubt, alle zusammen ${show(u.all, 'A')}. Große Lasten über eigene MOSFETs schalten oder auf zwei Bausteine verteilen. Laufen sie nie gleichzeitig, den Punkt mit Begründung freigeben.`, u.src, [f.ref], f.at)
  }
  /** COM ist die gemeinsame Kathode der eingebauten Freilaufdioden: Offen oder am falschen Netz fangen sie die Abschaltspitze der Spulen nicht ab */
  function commonDiodes(f: Footprint, u: Uln, nets: number[]) {
    const loads = nets.flatMap(n => at(n).filter(q => q !== f && !isSolidState(q) && (/^(K|RL|RLY|REL|M|MOT)$/.test(prefix(q)) && !c.isIC(q) || COIL_LOAD.test(`${q.value} ${isConn(q) ? netLeaf(c.name(n)) : ''}`))).map(q => ({ q, n })))
      // Eigene Freilaufdiode an der Last: COM wird dann nicht gebraucht
      .filter(({ q, n }) => !at(n).some(d => /^(D|CR)$/.test(prefix(d)) && c.nets(d).some(m => m !== n && !c.gnd(m) && (rail(m) !== undefined || c.nets(q).includes(m)))))
    const com = pins(f).find(p => /^(COM|COMMON|CLAMP)$/.test(role(f, p))) ?? pins(f).find(p => p.num === u.com && !/[A-Z]/.test(role(f, p))), src = 'TI ULN2003A (SLRS027T), Tab. 4-1: COM ist die gemeinsame Kathode der Freilaufdioden, bei induktiven Lasten an deren Versorgung', what = `Freilaufdioden im ${u.name}`
    const lone = !com?.net || c.on(com.net).every(q => q.f === f), who = [...new Set(loads.map(l => l.q.ref))]
    if (!loads.length) { if (lone && nets.some(n => at(n).some(isConn))) open.push({ what, why: 'COM ist offen; ob an den Klemmen Relais, Motoren oder Ventile hängen, ist nicht erkennbar', ref: f.ref }); return }
    if (!com) { open.push({ what, why: 'Pin COM nicht gefunden', ref: f.ref }); return }
    const feed = [...new Set(loads.flatMap(({ q, n }) => c.nets(q).filter(m => m !== n && rail(m) !== undefined)))], bad = (say: string, title: string) => add('error', 'relay-diode', `${f.ref}: ${title}`, `${say} COM (Pin ${com.num}) gehört an ${feed.length === 1 ? c.name(feed[0]) : 'die Versorgung der Spulen'} von ${who.join(', ')}.`, src, [f.ref, ...who], com.at)
    if (lone) return bad(`Die Freilaufdioden im ${u.name} enden an COM, dort hängt nichts. Beim Abschalten entsteht an der Spule eine Spitze von oft über 100 V, die den Ausgang zerstört.`, 'COM ist offen, die Freilaufdioden wirken nicht')
    if (c.gnd(com.net)) return bad('An Masse leiten die Freilaufdioden dauernd: Die Lasten sind immer eingeschaltet.', 'COM liegt an Masse')
    if (feed.includes(com.net)) return
    const v = c.v(com.net), need = Math.max(0, ...feed.map(m => c.v(m)!))
    if (v !== undefined && need && v < need - 0.7) bad(`${c.name(com.net)} führt ${show(v, 'V')}, die Spulen hängen an ${show(need, 'V')}. Über die Freilaufdioden fließt dauernd Strom von der höheren in die niedrigere Versorgung, die Lasten fallen nicht sicher ab.`, `COM liegt an ${c.name(com.net)} statt an der Versorgung der Spulen`)
    else if (v === undefined || !need) open.push({ what, why: `Spannung an COM (${c.name(com.net)}) oder an den Spulen nicht bekannt`, ref: f.ref })
  }

  // ---------------------------------------------------------------- NTC und Vorwiderstand
  // Fühlerwert aus dem Plan; ältere Projekte nennen ihn in den Annahmen, sonst zählt eine eindeutige Angabe im Wunsch
  const d0 = board.design, line = d0?.assumptions?.map(t => /NTC-Fühler: (\d+(?:[.,]\d+)?) kΩ/.exec(t)?.[1]).find(Boolean)
  const asked = d0?.want?.find(w => w.key === 'io' && w.id === 'ntc_in')?.v ?? (line ? parseFloat(line.replace(',', '.')) * 1000 : ntcIn(d0?.wish ?? '').ohm)
  const seen = new Set<number>()
  // Fühler oben, Widerstand nach Masse: derselbe Teiler, die Spannung steigt mit der Temperatur
  for (const f of c.parts) {
    if (!/^(TH|NTC|RT)$/.test(prefix(f)) || /PTC/i.test(f.value)) continue
    const ends = c.nets(f), top = ends.find(n => (rail(n) ?? 0) > 0), n = ends.find(k => rail(k) === undefined && !c.gnd(k)); if (ends.length !== 2 || !top || !n) continue
    const low = resAt(n).filter(r => c.gnd(r.to)), side = resAt(n).filter(r => rail(r.to) !== undefined); if (!low.length) continue
    // Widerstand neben dem Fühler: liegt er an derselben Schiene, zählt er mit; an einer anderen verschiebt er den Teiler auf eine Weise, die hier nicht gerechnet wird
    if (side.some(r => !r.ohm || r.to !== top)) { open.push({ what: 'Widerstand zum NTC', why: side.some(r => r.to !== top) ? 'zweiter Widerstand an einer anderen Versorgung' : 'Widerstand parallel zum Fühler nicht lesbar', ref: side.find(r => !r.ohm || r.to !== top)!.f.ref }); continue }
    const r25 = ntcOhm(f.value) ?? asked, r = 1 / low.reduce((s, q) => s + 1 / (q.ohm ?? NaN), 0)
    if (!r25 || Number.isNaN(r)) { open.push({ what: 'Widerstand zum NTC', why: r25 ? 'Widerstandswert nicht lesbar' : 'Widerstand des Fühlers bei 25 °C nicht bekannt', ref: low[0].f.ref }); continue }
    const up = 1 / (1 / r25 + side.reduce((s, q) => s + 1 / q.ohm!, 0)), most = r25 >= 47e3 ? NTC_TOP_HOT : NTC_SPAN[1], share = up / (up + r); if (share >= NTC_SPAN[0] && share <= most) continue
    add('warn', 'ntc-pull', `${names(low.map(q => q.f))}: ${show(r, 'Ω')} passt nicht zum NTC mit ${show(r25, 'Ω')} (${f.ref})`, `Bei 25 °C stehen an ${c.name(n)} ${show((1 - share) * rail(top)!, 'V')} von ${show(rail(top)!, 'V')}. Die Spannung bewegt sich mit der Temperatur kaum, der Messwert wird grob oder steht am Anschlag. Den Widerstand nach Masse in der Größe des Fühlers wählen: ${show(r25, 'Ω')} (0,5- bis 2-fach).`, `Spannungsteiler R(25 °C) / (R + Widerstand), sinnvoll sind ${de(NTC_SPAN[0] * 100, 0)} bis ${de(most * 100, 0)} % am Fühler (Richtwert)`, [...low.map(q => q.f.ref), f.ref], low[0].f.at)
  }
  for (const f of c.parts) {
    const th = /^(TH|NTC|RT)$/.test(prefix(f)) && !/PTC/i.test(f.value) && c.nets(f).length === 2 && c.nets(f).some(c.gnd), plug = isConn(f) && c.nets(f).some(c.gnd)
    if (!th && !plug) continue
    for (const p of pins(f) as Pad[]) {
      const n = p.net; if (!n || c.gnd(n) || rail(n) !== undefined || seen.has(n) || !th && !/^(NTC|TH(ERM)?)\d*(_|$)/i.test(netLeaf(c.name(n)))) continue
      seen.add(n)
      const up = resAt(n).filter(r => rail(r.to) !== undefined); if (!up.length || at(n).some(q => q !== f && /^(TH|NTC|RT)$/.test(prefix(q)))) continue
      const r25 = (th ? ntcOhm(f.value) : undefined) ?? asked, r = 1 / up.reduce((s, q) => s + 1 / (q.ohm ?? NaN), 0)
      if (!r25 || Number.isNaN(r)) { open.push({ what: 'Vorwiderstand des NTC', why: r25 ? 'Widerstandswert nicht lesbar' : 'Widerstand des Fühlers bei 25 °C nicht bekannt', ref: up[0].f.ref }); continue }
      const par = resAt(n).filter(q => c.gnd(q.to)), dark = par.find(q => !q.ohm); if (dark) { open.push({ what: 'Vorwiderstand des NTC', why: 'Widerstand parallel zum Fühler nicht lesbar', ref: dark.f.ref }); continue }
      const top = r25 >= 47e3 ? NTC_TOP_HOT : NTC_SPAN[1], down = par.reduce((s, q) => s + 1 / q.ohm!, 0), low = 1 / (1 / r25 + down), share = low / (low + r)
      if (share < NTC_SPAN[0] || share > top) add('warn', 'ntc-pull', `${names(up.map(q => q.f))}: ${show(r, 'Ω')} passt nicht zum NTC mit ${show(r25, 'Ω')} an ${f.ref}`, `Bei 25 °C stehen an ${c.name(n)} ${show(share * rail(up[0].to)!, 'V')} von ${show(rail(up[0].to)!, 'V')}. Die Spannung bewegt sich mit der Temperatur kaum, der Messwert wird grob oder steht am Anschlag. Den Vorwiderstand in der Größe des Fühlers wählen: ${show(r25, 'Ω')} (0,5- bis 2-fach).`, `Spannungsteiler R(25 °C) / (R + Vorwiderstand), sinnvoll sind ${de(NTC_SPAN[0] * 100, 0)} bis ${de(top * 100, 0)} % (Richtwert${r25 >= 47e3 ? ' für Fühler ab 47 kΩ' : ''})`, [...up.map(q => q.f.ref), f.ref], up[0].f.at)
    }
  }
}

export const PLUG_INFO: Record<string, [checked: string, limit: string]> = {
  'module-enable': ['Freigabe der Schrittmotormodule', 'EN vom Controller geschaltet, Low = ein'], 'module-voltage': ['Motorspannung an Schrittmotormodulen', 'höchste Spannung des Modultyps'],
  'chip-supply': ['Versorgungsspannung der Bausteine', 'höchste Spannung laut Bauteildaten'], 'servo-supply': ['Versorgung der Servoanschlüsse', '4,5 bis 8,4 V (Richtwert)'], 'driver-sum': ['Lasten am ULN2003 und ULN2803', '0,5 A je Ausgang, 2,5 A gesamt, Sperrschicht bis 125 °C bei der eingestellten Umgebung'], 'module-output': ['Strom aus dem 3,3-V-Ausgang des Pico', 'höchstens 300 mA'], 'ntc-pull': ['Vorwiderstand zum NTC-Fühler', 'Teiler bei 25 °C zwischen 12 und 93 %, ab 47 kΩ bis 96 % (Richtwert)']
}
