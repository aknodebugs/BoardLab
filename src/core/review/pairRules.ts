// Beschaltung an Messeingängen und Ausgängen, die ohne ein zweites Teil nicht arbeiten: Plus und Minus des Messverstärkers, Bürde am Stromwandler,
// Pull-up an Ausgängen mit offenem Drain, Bootstrap-Kondensator integrierter Endstufen.
import { isPin, type Footprint } from '../model'
import { espChip, isMcuName } from '../parts/mcuPins'
import { faradOf, ohmOf } from '../parts/resolve'
import { netLeaf } from '../netNames'
import { NOT_READ } from '../parts/origin'
import { prefix } from './derating'
import { cap, tools, type ValueCtx } from './valueRules'

/** Ausgänge, die bei allen gängigen Bausteinen nur nach Masse ziehen */
const DRAIN = /^N?_?(FAULT|FLT|PGOOD|PG|POK|PWRGD|ALERT|SMBALERT|OTW|OCTW)(_?N)?\d?#?$/
/** Zusammengehörige Messeingänge. An einem Verstärker, dessen Ausgang um eine Referenz in der Mitte arbeitet, dreht Vertauschen nur das Vorzeichen */
const PAIR: [plus: RegExp, minus: (r: string) => string][] = [[/^SP[A-D1-3]?$/, r => r.replace('SP', 'SN')], [/^CSP\d?$/, r => r.replace('CSP', 'CSN')], [/^ISENP\d?$/, r => r.replace('ISENP', 'ISENN')], [/^IN\+$/, () => 'IN-']]
const CSA = /(?<![A-Z])(INA(1[389]\d|2[0-4]\d|30\d)|MAX(4080|4081|4372|9938|44284)|LT6106|ZXCT|AD8210|AD8217|AD8418|TSC10\d|LMP8\d{3})/, GATE_CSA = /DRV83\d\d|DRV8[0-9]{3}|TMC6\d{3}|A49\d\d|MP65\d\d|STSPIN/
/** Messbausteine für Netzströme mit Stromwandler-Eingängen */
const METER = /ATM90E|ADE[79]\d{3}|MCP39F?\d|CS54\d\d|STPM3|MAX7831|V93\d\d|BL09\d\d|HLW80|MSP430AFE/
const CT = /(?<![A-Z])CT\d?(?![A-Z])|SCT-?0?\d|STROMWANDLER|CURRENT.?TRANS|ZMCT|TA12|AC-?10\d\d/
/** Bootstrap an integrierten Endstufen: Gate-Ladung 5 bis 30 nC bei höchstens 0,5 V Einbruch verlangt 10 bis 60 nF (Richtwert); darunter deutlich zu klein */
const BOOT_MIN = 4.7e-9, BOOT_PIN = /^(BS|BST|BOOT|CB|HB|VB|BSP|BSN)[A-Z0-9]{0,2}[+-]?$/

export function pairRules(x: ValueCtx): void {
  const { limits: c, add, open } = x, { text, role, padOf, isR, isC, isConn, at, resAt, capsAt, rail, names } = tools(c), bare = (r: string) => r.replace(/[~{}\s/]/g, '')
  for (const f of c.parts) {
    if (!c.isIC(f)) continue
    const t = text(f), pins = f.pads.filter(p => p.net && isPin(p))
    // ---------------------------------------------------------------- Plus und Minus am Messwiderstand
    if (CSA.test(t) || GATE_CSA.test(t)) for (const p of pins) for (const [re, mate] of PAIR) {
      const r = role(f, p); if (!re.test(r)) continue
      const m = pins.find(q => role(f, q) === mate(r)); if (!m || m.net === p.net) continue
      // Hinter einem Filterwiderstand liegt das eigentliche Netz
      const back = (n: number) => { const l = [n, ...resAt(n).filter(q => (q.ohm ?? 1e9) <= 1000 && (q.ohm ?? 0) > 0.1).map(q => q.to)]; return l }
      const shunt = c.parts.find(q => /^R/.test(prefix(q)) && (ohmOf(q) ?? 9) <= 0.5 && c.nets(q).some(c.gnd) && back(m.net).some(n => !c.gnd(n) && c.nets(q).includes(n))); if (!shunt || !back(p.net).some(c.gnd) || back(p.net).some(n => !c.gnd(n) && c.nets(shunt).includes(n))) continue
      const ref = padOf(f, /^(REF\d?|VREF)$/), mid = !GATE_CSA.test(t) && !!ref?.net && !c.gnd(ref.net), twin = pins.some(q => { const s = role(f, q); return q !== p && re.test(s) && !c.gnd(q.net) })
      add(mid && !twin ? 'info' : 'warn', 'sense-swap', `${f.ref}: ${r} liegt an Masse, ${mate(r)} am heißen Ende von ${shunt.ref}`, `Bei Strom nach Masse ist ${c.name(c.nets(shunt).find(n => !c.gnd(n))!)} positiver als Masse, dort gehört ${r} hin. So herum misst der Kanal mit umgekehrtem Vorzeichen${mid ? '' : ', und der Ausgang bleibt bei null, denn er kann nicht unter Masse'}.${twin ? ' Die anderen Kanäle dieses Bausteins sind richtig herum angeschlossen.' : ''}${GATE_CSA.test(t) ? ' Am Gate-Treiber hängt außerdem der Überstromschutz an diesem Anschluss: Er spricht so nicht an.' : ''}`, 'Pinnamen und Netzliste', [f.ref, shunt.ref], p.at)
    }
    // ---------------------------------------------------------------- Ausgang mit offenem Drain
    for (const p of pins) {
      const r = bare(role(f, p)); if (!DRAIN.test(r)) continue
      const others = at(p.net).filter(q => q !== f && !/^(TP|H|MH)$/.test(prefix(q))); if (!others.length || c.gnd(p.net) || rail(p.net) !== undefined) continue
      if (resAt(p.net).some(q => !c.gnd(q.to)) || others.some(q => isR(q) && c.nets(q).length > 2)) continue
      const mcu = others.find(q => (c.isIC(q) || c.pk(q).kind === 'module') && (!!espChip(q) || isMcuName(q))), led = others.find(q => /^(D|LED|LD)$/.test(prefix(q))), plug = others.find(isConn), ics = others.filter(q => c.isIC(q)); if (!ics.length && !plug) continue
      // Gegenstelle mit eigenem Pull-up oder auf einer anderen Platine: nicht zu sehen, also nicht geprüft
      if (plug && !ics.length) { open.push({ what: `Pull-up an ${r}`, why: `kann auf der Gegenseite von ${plug.ref} sitzen`, ref: f.ref }); continue }
      if (!mcu && ics.every(q => q.pads.some(g => g.net === p.net && /^N?_?(EN|ON|RUN|SHDN|SD|ENABLE)\d?$/.test(bare(role(q, g)))))) { open.push({ what: `Pull-up an ${r}`, why: `${ics[0].ref} kann am Freigabe-Eingang selbst einen haben`, ref: f.ref }); continue }
      add(mcu ? 'info' : 'warn', 'open-drain', `${f.ref}: kein Pull-up an ${r}`, `${r} zieht nur nach Masse (offener Drain). ${c.name(p.net)} hat keinen Widerstand zu einer Versorgung, der Pegel „in Ordnung" ist damit nicht festgelegt.${led ? ` ${led.ref} zieht nur bis eine Flussspannung unter die Versorgung, das reicht nicht sicher für High.` : ''}${mcu ? ` ${mcu.ref} kann einen eigenen Pull-up einschalten, solange der Code das tut; im Reset und bei langen Leitungen fehlt er. Sicher ist ein Widerstand mit 10 kΩ nach ${mcu.ref}s Versorgung.` : ' Etwa 10 kΩ zur Versorgung der Gegenstelle vorsehen.'}`, `Ausgangsart nach dem Pinnamen: ${NOT_READ}`, [f.ref, ...ics.slice(0, 2).map(q => q.ref)], p.at)
    }
    // ---------------------------------------------------------------- Bootstrap an integrierten Endstufen (Regler prüft valueRules)
    if (!padOf(f, /^(SW|LX|PH|PHASE|VSW)\d?$/)) for (const p of pins) {
      if (!BOOT_PIN.test(bare(role(f, p)))) continue
      const l = capsAt(p.net, m => pins.some(q => q.net === m && /^(OUT|SH|VS|HS|S[HW])/.test(bare(role(f, q))))), sum = l.reduce((s, q) => s + (q.farad ?? NaN), 0); if (!l.length) continue
      if (Number.isNaN(sum)) { open.push({ what: 'Bootstrap-Kondensator', why: 'Wert nicht lesbar', ref: l[0].f.ref }); continue }
      if (sum < BOOT_MIN) add('warn', 'boot-cap', `${names(l.map(q => q.f))}: Bootstrap-Kondensator ${cap(sum)} an ${role(f, p)} von ${f.ref}`, `Er liefert die Gate-Ladung des oberen Transistors. Mit ${cap(sum)} bricht die Spannung beim ersten Einschalten zusammen, der Transistor leitet nur halb und wird heiß, oder der Baustein schaltet wegen Unterspannung ab. Üblich sind 100 bis 470 nF, der genaue Wert steht im Datenblatt.`, 'Gate-Ladung 5 bis 30 nC je Transistor (Richtwert), C = Q / ΔU', [...l.map(q => q.f.ref), f.ref], l[0].f.at)
    }
  }
  // ---------------------------------------------------------------- Bürde am Stromwandler
  const loads = new Map<string, { f: Footprint; a: number; b: number; ok: boolean; near: Footprint[] }>(), meter = c.parts.filter(f => c.isIC(f) && METER.test(text(f)))
  const ends = (n: number, hops = 2): number[] => [n, ...(hops ? resAt(n).filter(q => !c.gnd(q.to) && rail(q.to) === undefined && (q.ohm ?? 0) <= 10e3).flatMap(q => ends(q.to, hops - 1)) : [])]
  for (const f of c.parts) {
    if (c.isIC(f) || !(isConn(f) || /^(T|TR|CT|L)$/.test(prefix(f)))) continue
    const n = c.nets(f), two = f.pads.filter(p => p.net && isPin(p)); if (n.length !== 2 && !(isConn(f) && n.length === 3)) continue
    const named = CT.test(`${f.value} ${f.lib} ${f.ref}`.toUpperCase()) || n.some(m => CT.test(netLeaf(c.board.nets[m] ?? '').toUpperCase()))
    const metered = isConn(f) && n.some(m => ends(m).some(e => meter.some(u => u.pads.some(p => p.net === e && /^I(\d|[A-C]|N)?[PN]\d?$/.test(bare(role(u, p)))))))
    if (!named && !metered || !two.length) continue
    // Die zwei Leiter der Sekundärseite: jedes Paar, zwischen dem ein Widerstand sitzt, gilt als belastet
    const near = [...new Set(n.flatMap(at))].filter(q => isR(q) && (ohmOf(q) ?? 1e9) <= 1000), ok = near.some(q => c.nets(q).every(m => n.includes(m) || c.gnd(m)) && c.nets(q).some(m => n.includes(m) && !c.gnd(m)))
      || near.some(q => { const [a, b] = c.nets(q); return n.some(m => ends(m, 1).includes(a)) && n.some(m => ends(m, 1).includes(b) || c.gnd(b)) && (ohmOf(q) ?? 1e9) <= 200 })
    loads.set(f.ref, { f, a: n[0], b: n[1], ok, near })
  }
  const all = [...loads.values()], good = all.filter(l => l.ok), bad = all.filter(l => !l.ok)
  for (const l of bad) add(good.length || !isConn(l.f) ? 'warn' : 'info', 'ct-burden', `${l.f.ref}: keine Bürde am Stromwandler`, `Zwischen ${c.name(l.a)} und ${c.name(l.b)} sitzt kein Widerstand unter 1 kΩ. Ein Stromwandler mit Stromausgang erzeugt ohne Bürde hohe Spannungen, der Messeingang wird übersteuert oder beschädigt.${good.length ? ` ${names(good.slice(0, 4).map(q => q.f))} ${good.length > 1 ? 'haben' : 'hat'} eine Bürde, dieser Kanal nicht.` : ' Nur Wandler mit eingebauter Bürde (Spannungsausgang) dürfen so angeschlossen werden.'}`, 'Grundschaltung des Stromwandlers; Erkennung nach Namen und Messeingängen', [l.f.ref], l.f.at)
}

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const PAIR_INFO: Record<string, [checked: string, limit: string]> = {
  'sense-swap': ['Messeingänge für Plus und Minus an den Enden des Messwiderstands gegen Masse', 'Plus am heißen Ende'],
  'open-drain': ['Pull-up an Ausgängen mit offenem Drain (Fehler-, Alarm- und Power-Good-Ausgänge)', 'ein Widerstand zu einer Versorgung; am Mikrocontroller nur Hinweis, sein eigener Pull-up reicht oft'],
  'ct-burden': ['Bürde zwischen den Anschlüssen eines Stromwandlers', 'höchstens 1 kΩ, außer bei eingebauter Bürde']
}
