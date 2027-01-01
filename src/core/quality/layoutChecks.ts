// Befunde zur Layoutführung, die keine Fertigungsregel verletzen und deshalb in der Regelprüfung fehlen: lose Bahnenden, Bahnen
// zwischen den Pads kleiner Teile, getrennt geführte Paare, dünne Versorgung, ferne Kondensatoren an Modulen und Reglern.
// Die Grenzen liegen bewusst weiter als die Ziele der Kennzahlen: gemeldet wird, was auch auf guten Platinen auffiele.
import { netShown } from '../netNames'
import type { Board, Footprint } from '../model'
import type { Finding } from '../checks'
import { isModuleOrRegulator } from '../emc/decoupling'
import { netCurrents } from '../current/ampacity'
import { netVoltages } from '../review/voltages'
import { clean, de, type Spot } from './common'
import { placeMetrics } from './placeMetrics'
import { routeMetrics } from './routeMetrics'
import { crystals, RF, rfNear, spotsOfCrystals } from './signals'
import { deadPours, planeCuts } from '../emc/planes'

/** Weg Regler/Stecker → Verbraucher: ab hier Hinweis bzw. Warnung (mΩ, Richtwerte; menschliche Platinen: Mitte 75, oberes Zehntel 190) */
export const RAIL_WARN = 200, RAIL_INFO = 120
/** Spannungsabfall auf der Platine, ab dem gewarnt wird (Anteil der Schienenspannung, Richtwert) */
export const DROP_MAX = 0.03
/** Kondensator an Modul oder Regler: weiter weg als das ist eine Warnung (mm Luftlinie, Richtwert wie DECAP_MAX_MM) */
export const MODULE_CAP_MAX = 6
/** Mindestlänge eines losen Endes (mm): kürzere Stummel stören nicht */
const STUB_MIN = 0.5

const join = (a: Spot[], n = 4) => a.slice(0, n).map(s => `${s.text} (x ${de(s.at.x)}, y ${de(s.at.y)})`).join('; ') + (a.length > n ? ` – und ${a.length - n} weitere` : '')
export function layoutChecks(board: Board): Finding[] {
  if (!board.footprints.length) return []
  const out: Finding[] = [], r = routeMetrics(board), p = placeMetrics(board), cur = netCurrents(board), idx = (n: string) => board.nets.findIndex((_, k) => netShown(board, k) === n)
  const add = (severity: 'warn' | 'info', title: string, detail: string, at?: Spot['at'], refs?: string[], source = 'BoardLab, Richtwert') => out.push({ severity, category: 'Layout', title, detail, ...(at ? { at } : {}), ...(refs?.length ? { refs } : {}), source })

  const loose = r.looseEnds.worst.filter(s => s.value >= STUB_MIN || /Via/.test(s.text)), n = r.looseEnds.value ?? 0
  if (loose.length) add('info', `Lose Bahnenden oder Vias`, `${n > loose.length ? `${n} Stellen, davon ` : ''}${join(loose)}. Reste einer Änderung: löschen, sonst wirken sie als kleine Antenne und verdecken fehlende Verbindungen.`, loose[0].at)

  // elektrisch erlaubt, beim Löten und Ansehen aber fehleranfällig
  if (r.between.worst.length) add('info', 'Bahnen zwischen den Pads kleiner Teile', `${join(r.between.worst)}. Zulässig, solange der Abstand stimmt – beim Löten von Hand entstehen dort leicht Brücken. Besser außen herum führen.`, r.between.worst[0].at, [...new Set(r.between.worst.flatMap(s => s.refs))])

  for (const x of r.pairs) {
    const long = Math.max(x.lenP, x.lenN); if (x.coupled >= 0.35 || long < (x.fast ? 12 : 60)) continue
    add(x.fast ? 'warn' : 'info', `Paar ${x.p}/${x.n} läuft getrennt`, `Nur ${Math.round(100 * x.coupled)} % der Länge (${de(x.lenP)} und ${de(x.lenN)} mm) liegen eng nebeneinander${x.near ? ` (Abstand bis ${de(x.near)} mm)` : ''}, ${x.viasP} und ${x.viasN} Vias. ${x.fast ? 'Die Impedanz stimmt so nicht, und das Paar strahlt mehr ab' : 'Für CAN bis 1 Mbit/s auf kurzer Strecke unkritisch, gekoppelt aber störfester'}. ${x.listed ? '' : 'Am Netznamen erkannt; in den Regeln ist es kein Paar, deshalb prüft die Regelprüfung es nicht. '}Beide Bahnen parallel mit gleicher Via-Zahl führen.`, x.at)
  }

  const name = (n: number) => netShown(board, n), pc = planeCuts(board)
  if (pc.cuts.length) add('warn', pc.cuts.length === 1 ? `${name(pc.cuts[0].net)} zerschneidet die Masseebene ${pc.cuts[0].layer}` : `${pc.cuts.length} Netze zerschneiden eine Masseebene`, `${join(pc.cuts.map(c => ({ at: c.at, refs: [], value: c.length, text: `${name(c.net)} auf ${c.layer}, ${de(c.length)} mm` })), 6)}. Jede Bahn darin ist ein Schlitz: Der Rückstrom der Signale darüber und darunter muss außen herum. Auf einer Außenlage neu verlegen.`, pc.cuts[0].at)
  if (pc.supply.length) add('info', 'Signale in einer Versorgungsfläche', `${join(pc.supply.map(c => ({ at: c.at, refs: [], value: c.length, text: `${name(c.net)} auf ${c.layer}, ${de(c.length)} mm` })), 6)}. Für Signale auf der Nachbarlage fehlt dort ein Stück Bezugsfläche; besser auf eine Außenlage legen.`, pc.supply[0].at)
  for (const m of pc.mixed) add('info', `${m.layer} führt Signale und Masse`, `${de(m.length, 0)} mm Bahnen teilen die Massefüllung. Als Signallage ist das üblich, als durchgehende Masseebene für die Nachbarlagen gilt sie nicht.`)
  for (const d of deadPours(board)) { const k = d.part ? d.pieces.length : 0; add('warn', `${k ? `${k > 1 ? `${k} Stücke` : 'Ein Stück'} der Kupferfläche` : 'Kupferfläche'} ${name(d.net)} auf ${d.layer} ${k > 1 ? 'hängen' : 'hängt'} an nichts`, `In ${k > 1 ? 'diesen Stücken' : k ? 'diesem Stück' : 'der Fläche'} (${k > 1 ? 'zusammen ' : ''}${de(d.area / 100)} cm²) liegt weder Pad noch Via noch Bahn von ${name(d.net)}. Solches Kupfer führt keinen Strom, wirkt wie eine Antenne und taugt nicht als Bezugsfläche. Mit Vias anbinden, entfernen oder der Masse geben.`, d.at) }
  for (const s of spotsOfCrystals(crystals(board))) add('warn', `Quarzleitungen an ${s.refs[0]} ungleich lang`, `${s.text}. Die längere bringt mehr Streukapazität und fängt mehr Störungen ein. Quarz so drehen oder setzen, dass beide Wege kurz und etwa gleich lang sind.`, s.at, s.refs)
  const near = rfNear(board)
  if (near.length) add('warn', 'Bahnen zu dicht an einer HF-Leitung', `${join(near)}. Verglichen mit der 3-W-Regel (Kante zu Kante mindestens ${RF.w - 1} Bahnbreiten, bei gleich breiten Bahnen ${RF.w} von Mitte zu Mitte); gezählt ab ${RF.min} mm Länge, Masse daneben ist erlaubt. Gegen Flächen, Pads, Vias und andere Lagen nicht geprüft.`, near[0].at)

  const volts = r.rails.length ? netVoltages(board) : undefined
  for (const x of r.rails) {
    const i = idx(x.net), amps = cur.get(i)?.current, v = volts?.get(i)?.v, drop = amps ? amps * x.ohm / 1000 : undefined, much = drop !== undefined && !!v && v > 0 && drop > DROP_MAX * v
    if (!much && (drop !== undefined && v ? true : x.ohm < RAIL_INFO)) continue
    add(much || drop === undefined && x.ohm >= RAIL_WARN ? 'warn' : 'info', `Versorgung ${x.net} dünn geführt`, `${x.from} → ${x.to}: ${de(x.ohm, 0)} mΩ im Kupfer, schmalste Stelle ${de(x.narrow, 2)} mm.${drop !== undefined ? ` Bei ${de(amps!)} A sind das ${de(1000 * drop, 0)} mV${v ? ` (${de(100 * drop / v)} % von ${de(v)} V)` : ''}.` : ' Für das Netz ist kein Strom angegeben, der Abfall also nicht geprüft.'} Als Fläche oder breiten Stamm mit kurzen Abzweigen führen.`, x.at, [...new Set([x.from.split('.')[0], x.to.split('.')[0]])], `BoardLab, gerechnet mit 0,0172 mΩ·mm; Grenzen Richtwert (${DROP_MAX * 100} % Abfall bzw. ${RAIL_WARN} mΩ ohne Stromangabe)`)
  }

  const by = new Map(board.footprints.map(f => [f.ref, f] as const)), special = (f?: Footprint) => !!f && isModuleOrRegulator(board, f)
  // am Baustein zählt die ungünstigste Schiene; die übrigen Bausteine prüft die EMV-Rechnung am Weg im Kupfer
  for (const d of p.decaps) if (d.gap > MODULE_CAP_MAX && special(by.get(d.ref))) add('warn', `${d.ref}: Kondensator ${d.cap} weit vom Anschluss ${d.net}`, `${de(d.gap)} mm Luftlinie von ${d.ref}.${d.pad} bis zum nächsten Kondensator an ${d.net}, höchstens ${MODULE_CAP_MAX} mm. Module und Regler ziehen Stromspitzen (Funk, Schalten): Kondensator direkt an den Anschluss setzen.`, d.at, [d.cap, d.ref])
  for (const s of p.decapNone.worst) if (special(by.get(s.refs[0]))) add('info', `${s.refs[0]}: kein Kondensator an ${s.net}`, `Im ganzen Netz ${s.net} liegt kein Kondensator ab 10 nF nach Masse. Module bringen oft eigene mit – das Datenblatt sagt, ob außen welche nötig sind.`, s.at, s.refs)
  return out
}
