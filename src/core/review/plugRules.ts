// Steckmodule, Lüfterstecker, Servos und Temperaturfühler: Fehler zwischen der Platine und dem, was daran gesteckt wird. Die Platine ist dabei elektrisch
// in Ordnung, das Gerät läuft trotzdem nicht. Beurteilt wird nur, was Wert, Bauform oder Netznamen eindeutig zeigen.
import { isPin, type Footprint, type Pad } from '../model'
import { netCurrents } from '../current/ampacity'
import { ntcIn } from '../design/fnValues'
import { STEPPERS, type StepperType } from '../design/io'
import { netLeaf } from '../netNames'
import { prefix, show } from './derating'
import { regulatorNets, type NetVoltage } from './voltages'
import { de, READY_MODULE, tools, type ValueCtx } from './valueRules'

/** Treibermodul im Steckplatz mit 2 × 8 Stiften (Pololu-Belegung) */
export const stepperOf = (f: Footprint): StepperType | undefined => /Pololu_Breakout/i.test(`${f.lib} ${f.props.FootprintId ?? ''}`) || /MODUL|STEPSTICK/i.test(f.value) ? (Object.keys(STEPPERS) as StepperType[]).find(k => f.value.toUpperCase().includes(k)) : undefined
/** Fertigplatine mit Baustein: trägt meist einen eigenen Regler, die Grenze des nackten Chips gilt an ihrem Anschluss nicht */
const BREAKOUT = /\bGY-|MODUL|BREAKOUT|BOARD|PIN_?(?:HEADER|SOCKET)|^MODULE:|^CONNECTOR/i
/** Anteil der Versorgung, den ein Fühler bei 25 °C übrig lassen soll (Richtwert): Außerhalb ändert sich die Spannung mit der Temperatur kaum noch */
const NTC_SPAN = [0.12, 0.88] as const
/** Obere Grenze für Fühler ab 47 kΩ: Sie messen meist heiße Teile (Heizbett, Düse), dort sinkt ihr Widerstand weit unter den Wert bei 25 °C */
const NTC_TOP_HOT = 0.96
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
    if (/servo/i.test(f.value) || P.some(p => /^SERVO/i.test(netLeaf(c.name(p.net))))) {
      const plus = P.find(p => (rail(p.net) ?? 0) > 0), v = plus && rail(plus.net)!
      if (plus && v! < 4.5) add('warn', 'servo-supply', `${f.ref}: Servo an ${show(v!, 'V')} (${c.name(plus.net)})`, `Modellbauservos brauchen 4,8 bis 6 V und ziehen beim Anlaufen je 0,5 bis 2 A. An ${c.name(plus.net)} laufen sie nicht und reißen die Versorgung des Controllers mit. Plus der Servos an die 5-V-Einspeisung legen, die Steuerleitung bleibt am Controller.`, 'Übliche Servodaten (z. B. TowerPro SG90 und MG996R: 4,8 V bis 6 V), Richtwert', [f.ref], plus.at)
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

  // ---------------------------------------------------------------- 3,3-V-Ausgang eines Fertigmoduls überlastet
  for (const f of c.parts) {
    if (!/PICO/i.test(text(f)) || !READY_MODULE.test(text(f))) continue
    const p = pad(f, /^3V3(_?OUT)?$/), x3 = p?.net ? cur.get(p.net) : undefined, i = x3?.current
    if (i === undefined || i <= PICO_OUT * 1.001 || c.on(p!.net).some(q => q.f !== f && c.isIC(q.f) && /OUT|^VO$/.test(role(q.f, q.pad)))) continue
    // Eine Stromklasse fasst mehrere Netze in halben Ampere zusammen und nennt den größten Strom darin: Bis 0,5 A kann dieses Netz darunter liegen
    if (x3!.from === 'class' && i <= 0.5 * 1.001) open.push({ what: 'Strom am 3,3-V-Ausgang des Pico', why: `nur als Netzklasse bis ${show(i, 'A')} eingetragen, erlaubt sind ${show(PICO_OUT, 'A')}`, ref: f.ref })
    else add('warn', 'module-output', `${f.ref}: ${show(i, 'A')} an ${c.name(p!.net)}, der 3,3-V-Ausgang des Pico liefert höchstens 300 mA`, `Der Regler sitzt auf dem Modul und versorgt auch den Controller. Größere Lasten an 5 V oder einen eigenen Regler legen.`, 'Raspberry Pi Pico Datasheet, Kap. „Pinout": 3V3(OUT) möglichst unter 300 mA belasten', [f.ref], p!.at)
  }

  // ---------------------------------------------------------------- NTC und Vorwiderstand
  // Fühlerwert aus dem Plan; ältere Projekte nennen ihn in den Annahmen, sonst zählt eine eindeutige Angabe im Wunsch
  const d0 = board.design, line = d0?.assumptions?.map(t => /NTC-Fühler: (\d+(?:[.,]\d+)?) kΩ/.exec(t)?.[1]).find(Boolean)
  const asked = d0?.want?.find(w => w.key === 'io' && w.id === 'ntc_in')?.v ?? (line ? parseFloat(line.replace(',', '.')) * 1000 : ntcIn(d0?.wish ?? '').ohm)
  const seen = new Set<number>()
  for (const f of c.parts) {
    const th = /^(TH|NTC|RT)$/.test(prefix(f)) && !/PTC/i.test(f.value) && c.nets(f).length === 2 && c.nets(f).some(c.gnd), plug = isConn(f) && c.nets(f).some(c.gnd)
    if (!th && !plug) continue
    for (const p of pins(f) as Pad[]) {
      const n = p.net; if (!n || c.gnd(n) || rail(n) !== undefined || seen.has(n) || !th && !/^(NTC|TH(ERM)?)\d*(_|$)/i.test(netLeaf(c.name(n)))) continue
      seen.add(n)
      const up = resAt(n).filter(r => rail(r.to) !== undefined); if (!up.length || at(n).some(q => q !== f && /^(TH|NTC|RT)$/.test(prefix(q)))) continue
      const own = th ? /(\d+(?:[.,]\d+)?)\s*k/i.exec(f.value)?.[1] : undefined, r25 = own ? parseFloat(own.replace(',', '.')) * 1000 : asked, r = 1 / up.reduce((s, q) => s + 1 / (q.ohm ?? NaN), 0)
      if (!r25 || Number.isNaN(r)) { open.push({ what: 'Vorwiderstand des NTC', why: r25 ? 'Widerstandswert nicht lesbar' : 'Widerstand des Fühlers bei 25 °C nicht bekannt', ref: up[0].f.ref }); continue }
      const par = resAt(n).filter(q => c.gnd(q.to)), dark = par.find(q => !q.ohm); if (dark) { open.push({ what: 'Vorwiderstand des NTC', why: 'Widerstand parallel zum Fühler nicht lesbar', ref: dark.f.ref }); continue }
      const top = r25 >= 47e3 ? NTC_TOP_HOT : NTC_SPAN[1], down = par.reduce((s, q) => s + 1 / q.ohm!, 0), low = 1 / (1 / r25 + down), share = low / (low + r)
      if (share < NTC_SPAN[0] || share > top) add('warn', 'ntc-pull', `${names(up.map(q => q.f))}: ${show(r, 'Ω')} passt nicht zum NTC mit ${show(r25, 'Ω')} an ${f.ref}`, `Bei 25 °C stehen an ${c.name(n)} ${show(share * rail(up[0].to)!, 'V')} von ${show(rail(up[0].to)!, 'V')}. Die Spannung bewegt sich mit der Temperatur kaum, der Messwert wird grob oder steht am Anschlag. Den Vorwiderstand in der Größe des Fühlers wählen: ${show(r25, 'Ω')} (0,5- bis 2-fach).`, `Spannungsteiler R(25 °C) / (R + Vorwiderstand), sinnvoll sind ${de(NTC_SPAN[0] * 100, 0)} bis ${de(top * 100, 0)} % (Richtwert${r25 >= 47e3 ? ' für Fühler ab 47 kΩ' : ''})`, [...up.map(q => q.f.ref), f.ref], up[0].f.at)
    }
  }
}

export const PLUG_INFO: Record<string, [checked: string, limit: string]> = {
  'module-enable': ['Freigabe der Schrittmotormodule', 'EN vom Controller geschaltet, Low = ein'], 'module-voltage': ['Motorspannung an Schrittmotormodulen', 'höchste Spannung des Modultyps'],
  'chip-supply': ['Versorgungsspannung der Bausteine', 'höchste Spannung laut Bauteildaten'], 'servo-supply': ['Versorgung der Servoanschlüsse', 'mindestens 4,5 V'], 'module-output': ['Strom aus dem 3,3-V-Ausgang des Pico', 'höchstens 300 mA'], 'ntc-pull': ['Vorwiderstand zum NTC-Fühler', 'Teiler bei 25 °C zwischen 12 und 88 %, ab 47 kΩ bis 96 % (Richtwert)']
}
