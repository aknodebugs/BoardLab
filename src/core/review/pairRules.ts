// Beschaltung an Messeingängen und Ausgängen, die ohne ein zweites Teil nicht arbeiten: Plus und Minus des Messverstärkers, Bürde am Stromwandler,
// Pull-up an Ausgängen mit offenem Drain, Bootstrap-Kondensator integrierter Endstufen.
import { isPin, type Footprint } from '../model'
import { espChip, isMcuName } from '../parts/mcuPins'
import { faradOf, ohmOf } from '../parts/resolve'
import { netLeaf } from '../netNames'
import { gelesen, UNREAD } from '../parts/origin'
import { gateCharge } from '../parts/stageParts'
import { fetNets, isFet, prefix, show } from './derating'
import { judged } from './outcome'
import { isShunt } from './shunts'
import { SINGLES } from './channels'
import { cap, tools } from './valueRules'

/** Ausgänge, die bei allen gängigen Bausteinen nur nach Masse ziehen */
const DRAIN = /^N?_?(FAULT|FLT|PGOOD|PG|POK|PWRGD|PWR_?GOOD|POWER_?GOOD|ALERT|ALRT|SMBALERT|OTW|OCTW)(_?N|B)?\d?#?$/
/** Je nach Baustein offener Drain oder Gegentakt: Ohne Pull-up nicht zu entscheiden */
const DRAIN_MAYBE = /^N?_?(FO|DIAG)(_?N|B)?\d?#?$/
/** Komparatoren mit offenem Kollektor (TI SLCS005, SLCS006, SLCS007) */
const OPEN_COMP = /(?<![A-Z0-9])(LM(?:[123]93|[123]39|2901|2903|[123]11)|TL331|TLV?(?:2903|393))(?!\d)/, COMP_OUT = /^(\d?OUT(PUT)?_?[A-D1-4]?|O[1-4])$/
/** Größer ist es kein Pull-up mehr, sondern eine Rückkopplung (Ω, Richtwert) */
const PULL_MAX = 220e3
/** Zusammengehörige Messeingänge. An einem Verstärker, dessen Ausgang um eine Referenz in der Mitte arbeitet, dreht Vertauschen nur das Vorzeichen */
const PAIR: [plus: RegExp, minus: (r: string) => string][] = [[/^SP[A-D1-3]?$/, r => r.replace('SP', 'SN')], [/^CSP\d?$/, r => r.replace('CSP', 'CSN')], [/^ISENP\d?$/, r => r.replace('ISENP', 'ISENN')], [/^(IN|VIN|RS|SENSE|CS|SNS|ISENSE)\+\d?$/, r => r.replace('+', '-')], [/^\+IN\d?$/, r => r.replace('+', '-')]]
const CSA = /(?<![A-Z])(INA(1[389]\d|2[0-4]\d|30\d)|MAX(4080|4081|4372|9938|44284)|LT6106|ZXCT|AD821\d|AD841\d|TSC\d{3}|LMP8\d{3}|NCS2\d{2}|CSA)/, GATE_CSA = /DRV83\d\d|DRV8[0-9]{3}|TMC6\d{3}|A49\d\d|MP65\d\d|STSPIN/
/** Messbausteine für Netzströme mit Stromwandler-Eingängen */
const METER = /ATM90E|ADE[79]\d{3}|MCP39F?\d|CS54\d\d|STPM3|MAX7831|V93\d\d|BL09\d\d|HLW80|MSP430AFE/
const CT = /(?<![A-Z])CT\d?(?![A-Z])|SCT-?0?\d|STROMWANDLER|CURRENT.?TRANS|ZMCT|TA12|AC-?10\d\d/
/** Bootstrap: Beim Einschalten holt sich der obere Transistor seine Gate-Ladung aus dem Kondensator, C = Q / ΔU. Üblich ist ein Einbruch unter 0,5 V; ab 1 V Hinweis, ab 2 V
 *  Warnung (Richtwerte: Die Unterspannungsabschaltung der Treiber liegt 1 bis 3 V unter der Versorgung) */
const DIP_NOTE = 1, DIP_WARN = 2
/** Integrierte Endstufen: Gate-Ladung 5 bis 30 nC (Richtwert), darunter sicher zu klein; darüber entscheidet das Datenblatt */
const BOOT_MIN = 4.7e-9, BOOT_PIN = /^(BSTR?P?|BOOT|BS|CB|HB|VB|C?BOOT|BS[PN][LR]?)[A-D1-4]?[+-]?$/, STAGE_OUT = /^(OUT|SH|VS|HS|S[HW]|PH)/
const BOOT_ROWS: { re: RegExp; farad: number; src: string }[] = [{ re: /TPA31(16|18|30)D2/, farad: 220e-9, src: gelesen('TI TPA3116D2/TPA3118D2/TPA3130D2 (SLOS708G)', 'Tab. „Pin Functions": BSPL/BSNL/BSPR/BSNR über 220 nF X5R an den Ausgang', '2026-12-31') }]
/** SCT-013-000: 100 A zu 50 mA, aus Erfahrung, nicht nachgelesen. Das reicht für eine Warnung, nicht für „in Ordnung" */
const SCT = /SCT-?013-?000(?!\d)/i
/** Sekundärstrom eines Stromwandlers (A) aus dem Wert: „100A/50mA", SCT-013-000 */
const secondary = (t: string): number | undefined => { const m = /\d+\s*A\s*[/:]\s*(\d+(?:[.,]\d+)?)\s*(M?)A/i.exec(t); return m ? +m[1].replace(',', '.') * (m[2] ? 1e-3 : 1) : SCT.test(t) ? 0.05 : undefined }
/** Höchste Spannung an der Bürde (V, Scheitel), die ein Messeingang samt Schutz noch verkraftet (Richtwert) */
const BURDEN_MAX = 5

const SENSE = 'Plus und Minus am Messwiderstand', PULL = 'Pull-up an Ausgängen mit offenem Drain', BOOT = 'Bootstrap-Kondensator', CTS = 'Bürde am Stromwandler'
export const pairRules = judged(SENSE, () => [], x => {
  const { limits: c, add, open } = x, fine = new Set<string>(), { text, role, padOf, isR, isC, isConn, at, resAt, capsAt, rail, names } = tools(c), bare = (r: string) => r.replace(/[~{}\s/]/g, '')
  for (const f of c.parts) {
    if (!c.isIC(f)) continue
    const t = text(f), pins = f.pads.filter(p => p.net && isPin(p))
    // ---------------------------------------------------------------- Plus und Minus am Messwiderstand
    const amp = CSA.test(t) || GATE_CSA.test(t); if (amp || !SINGLES.test(t)) for (const p of pins) for (const [re, mate] of PAIR) {
      const r = role(f, p); if (!re.test(r)) continue
      const m = pins.find(q => role(f, q) === mate(r)); if (!m || m.net === p.net) continue
      // Hinter einem Filterwiderstand liegt das eigentliche Netz
      const back = (n: number) => { const l = [n, ...resAt(n).filter(q => (q.ohm ?? 1e9) <= 1000 && !isShunt(c, q.f)).map(q => q.to)]; return l }, plus = back(p.net), minus = back(m.net)
      const shunt = c.parts.find(q => isShunt(c, q) && (([a, b]) => plus.includes(a) && minus.includes(b) || plus.includes(b) && minus.includes(a))(c.nets(q))); if (!shunt) continue
      const [a, b] = c.nets(shunt), hot = plus.includes(a) && minus.includes(b) ? a : b, cold = hot === a ? b : a, low = c.gnd(cold) || c.gnd(hot)
      // Gegen Masse steht die Richtung fest. In der Zuleitung fließt der Strom vom eingespeisten Netz zu dem, dessen Spannung erst über den Messwiderstand kommt
      const feeds = (n: number) => { const v = c.volts.get(n); return !!v && v.v > 0 && !v.derived }, right = low ? c.gnd(cold) : feeds(hot) !== feeds(cold) ? feeds(hot) : undefined
      if (right) { fine.add(f.ref); continue }
      if (right === undefined) { if (amp) open.push({ what: SENSE, why: `Stromrichtung durch ${shunt.ref} nicht bekannt`, ref: f.ref }); continue }
      if (!amp) { open.push({ what: SENSE, why: `${f.value} ist nicht als Messverstärker hinterlegt; ${r} liegt hinter ${shunt.ref}, ${mate(r)} davor`, ref: f.ref }); continue }
      const ref = padOf(f, /^(REF\d?|VREF)$/), mid = !GATE_CSA.test(t) && !!ref?.net && !c.gnd(ref.net), twin = pins.some(q => { const s = role(f, q); return q !== p && re.test(s) && !c.gnd(q.net) }), two = /INA2(19|20|26|28|29|3\d)/.test(t)
      add(mid && !twin || two ? 'info' : 'warn', 'sense-swap', low ? `${f.ref}: ${r} liegt an Masse, ${mate(r)} am heißen Ende von ${shunt.ref}` : `${f.ref}: ${r} liegt hinter ${shunt.ref} an der Last, ${mate(r)} an der Versorgung`, `${low ? `Bei Strom nach Masse ist ${c.name(cold)} positiver als Masse, dort gehört ${r} hin.` : `Der Strom fließt von ${c.name(cold)} nach ${c.name(hot)}, ${r} gehört an ${c.name(cold)}.`} So herum misst der Kanal mit umgekehrtem Vorzeichen${mid ? '' : two ? '; der Baustein kann das messen, die Firmware muss das Vorzeichen kennen' : ', und der Ausgang bleibt bei null, denn er kann nicht unter Masse'}.${twin ? ' Die anderen Kanäle dieses Bausteins sind richtig herum angeschlossen.' : ''}${GATE_CSA.test(t) ? ' Am Gate-Treiber hängt außerdem der Überstromschutz an diesem Anschluss: Er spricht so nicht an.' : ''}`, 'Pinnamen und Netzliste', [f.ref, shunt.ref], p.at)
    }
    // ---------------------------------------------------------------- Ausgang mit offenem Drain
    for (const p of pins) {
      const r = bare(role(f, p)), comp = OPEN_COMP.test(t) && COMP_OUT.test(r), maybe = DRAIN_MAYBE.test(r); if (!DRAIN.test(r) && !comp && !maybe) continue
      const others = at(p.net).filter(q => q !== f && !/^(TP|H|MH)$/.test(prefix(q))); if (!others.length || c.gnd(p.net) || rail(p.net) !== undefined) continue
      if (resAt(p.net).some(q => !c.gnd(q.to) && (q.ohm ?? 0) <= PULL_MAX) || others.some(q => /^(R|RN)/.test(prefix(q)) && c.nets(q).length > 2)) { fine.add(f.ref); continue }
      // Leuchtdiode eines Optokopplers oder Relaisspule: Der Ausgang zieht Strom, ein fester High-Pegel ist nicht nötig
      if (others.every(q => /^(D|LED|LD|K|RL)$/.test(prefix(q)) || q.pads.some(g => g.net === p.net && /^(K|CAT|CATHODE|KATHODE|LED-)$/.test(role(q, g))))) { fine.add(f.ref); continue }
      const mcu = others.find(q => (c.isIC(q) || c.pk(q).kind === 'module') && (!!espChip(q) || isMcuName(q))), led = others.find(q => /^(D|LED|LD)$/.test(prefix(q))), plug = others.find(isConn), ics = others.filter(q => c.isIC(q)); if (!ics.length && !plug) continue
      // Gegenstelle mit eigenem Pull-up oder auf einer anderen Platine: nicht zu sehen, also nicht geprüft
      if (plug && !ics.length) { open.push({ what: PULL, why: `Pull-up an ${r} kann auf der Gegenseite von ${plug.ref} sitzen`, ref: f.ref }); continue }
      if (!mcu && ics.every(q => q.pads.some(g => g.net === p.net && /^N?_?(EN|ON|RUN|SHDN|SD|ENABLE)\d?$/.test(bare(role(q, g)))))) { open.push({ what: PULL, why: `${ics[0].ref} kann am Freigabe-Eingang selbst einen haben`, ref: f.ref }); continue }
      if (maybe) { open.push({ what: PULL, why: `Ausgangsart von ${r} an ${f.value} nicht hinterlegt, ein Widerstand zur Versorgung fehlt`, ref: f.ref }); continue }
      add(mcu ? 'info' : 'warn', 'open-drain', `${f.ref}: kein Pull-up an ${r}`, `${r} zieht nur nach Masse (offener ${comp ? 'Kollektor' : 'Drain'}). ${c.name(p.net)} hat keinen Widerstand zu einer Versorgung, ${comp ? 'High entsteht dort nie' : 'der Pegel „in Ordnung" ist damit nicht festgelegt'}.${led ? ` ${led.ref} zieht nur bis eine Flussspannung unter die Versorgung, das reicht nicht sicher für High.` : ''}${mcu ? ` ${mcu.ref} kann einen eigenen Pull-up einschalten, solange der Code das tut; im Reset und bei langen Leitungen fehlt er. Sicher ist ein Widerstand mit 10 kΩ nach ${mcu.ref}s Versorgung.` : ' Etwa 10 kΩ zur Versorgung der Gegenstelle vorsehen.'}`, `Ausgangsart nach dem Pinnamen: ${UNREAD}`, [f.ref, ...ics.slice(0, 2).map(q => q.ref)], p.at)
    }
    // ---------------------------------------------------------------- Bootstrap an Endstufen und Halbbrückentreibern (Regler prüft valueRules)
    if (!padOf(f, /^(SW|LX|PH|PHASE|VSW)\d?$/) && !isMcuName(f) && !espChip(f) && pins.some(q => /^(HO|HG|DRVH|UGATE|HGATE|OUT|VS$|SH)/.test(bare(role(f, q))))) for (const p of pins) {
      const pin = bare(role(f, p)); if (!BOOT_PIN.test(pin) || c.gnd(p.net) || rail(p.net) !== undefined && !c.volts.get(p.net)?.derived) continue
      const mids = pins.filter(q => STAGE_OUT.test(bare(role(f, q))) && !c.gnd(q.net)).map(q => q.net), l = capsAt(p.net, m => mids.includes(m)), sum = l.reduce((s, q) => s + (q.farad ?? NaN), 0)
      if (!l.length) {
        const wrong = capsAt(p.net, c.gnd); if (wrong.length) add('warn', 'boot-cap', `${names(wrong.map(q => q.f))}: Bootstrap-Kondensator an ${pin} von ${f.ref} liegt an Masse statt am Schaltausgang`, `Der Kondensator muss mit dem Schaltausgang nach oben wandern, damit der obere Transistor mehr als die Versorgung am Gate bekommt. An Masse bleibt ${pin} auf der Treiberversorgung, der obere Transistor schaltet nicht durch. Den Anschluss von Masse an den zugehörigen Ausgang legen.`, 'Grundschaltung der Bootstrap-Versorgung', [...wrong.map(q => q.f.ref), f.ref], wrong[0].f.at)
        else if (!capsAt(p.net, () => true).length) open.push({ what: BOOT, why: `an ${pin} kein Kondensator zum Schaltausgang gefunden`, ref: f.ref }); continue
      }
      if (Number.isNaN(sum)) { open.push({ what: BOOT, why: 'Wert nicht lesbar', ref: l[0].f.ref }); continue }
      // Äußere Transistoren: Gate-Ladung der oberen Schalter an diesem Ausgang
      const mid = c.far(l[0].f, p.net)[0], tops = c.parts.filter(q => isFet(c, q) && fetNets(c, q).s === mid && !c.gnd(mid)), qs = tops.map(q => gateCharge(q)), row = BOOT_ROWS.find(q => q.re.test(t)), refs = [...l.map(q => q.f.ref), f.ref]
      if (tops.length) {
        if (qs.some(q => !q)) { open.push({ what: BOOT, why: `${cap(sum)}; Gate-Ladung des oberen Transistors nicht bekannt`, ref: l[0].f.ref }); continue }
        const q = qs.reduce((s, v) => s + v!.qg, 0), dip = q / sum; if (dip <= DIP_NOTE) { fine.add(l[0].f.ref); continue }
        add(dip > DIP_WARN ? 'warn' : 'info', 'boot-cap', `${names(l.map(o => o.f))}: Bootstrap-Kondensator ${cap(sum)} für ${show(q, 'C')} Gate-Ladung, ${dip > 12 ? 'er wird ganz entladen' : `Einbruch ${show(dip, 'V')}`}`, `${names(tops)} ${tops.length > 1 ? 'brauchen' : 'braucht'} zum Einschalten ${show(q, 'C')}. ${cap(sum)} verlieren dabei Q / C = ${show(dip, 'V')}. Der obere Transistor leitet nur halb und wird heiß, oder ${f.ref} schaltet wegen Unterspannung ab. Für höchstens 0,5 V Einbruch sind mindestens ${cap(q / 0.5)} nötig.`, `C = Q / ΔU; ${qs[0]!.src}`, [...refs, ...tops.map(o => o.ref)], l[0].f.at); continue
      }
      if (row ? sum < row.farad / 3 : sum < BOOT_MIN) add('warn', 'boot-cap', `${names(l.map(q => q.f))}: Bootstrap-Kondensator ${cap(sum)} an ${pin} von ${f.ref}`, `Er liefert die Gate-Ladung des oberen Transistors. Mit ${cap(sum)} bricht die Spannung beim Einschalten zu weit ein, der Transistor leitet nur halb und wird heiß, oder der Baustein schaltet wegen Unterspannung ab. ${row ? `Vorgesehen sind ${cap(row.farad)}.` : 'Üblich sind 100 bis 470 nF, der genaue Wert steht im Datenblatt.'}`, row?.src ?? 'Gate-Ladung 5 bis 30 nC je Transistor (Richtwert), C = Q / ΔU', refs, l[0].f.at)
      else if (!row) open.push({ what: BOOT, why: `${cap(sum)} an ${f.value}: Datenblattwert nicht hinterlegt, üblich sind 100 bis 470 nF`, ref: l[0].f.ref }); else if (sum < 0.7 * row.farad) open.push({ what: BOOT, why: `${cap(sum)} an ${f.value}, das Datenblatt nennt ${cap(row.farad)}`, ref: l[0].f.ref }); else fine.add(l[0].f.ref)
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
  // Bürde vorhanden, aber zu groß: Der Wandler treibt seinen Strom hindurch, die Spannung steigt mit
  for (const l of good) {
    const o = l.near.map(q => ohmOf(q) ?? 0).filter(Boolean).sort((p, q) => p - q)[0], i = secondary(`${l.f.value} ${text(l.f)}`), u = i && o ? i * Math.SQRT2 * o : undefined
    if (u !== undefined && u > BURDEN_MAX) add('warn', 'ct-burden', `${l.f.ref}: Bürde ${show(o, 'Ω')} zu groß, bei vollem Strom ${show(u, 'V')} Scheitelspannung`, `Der Wandler liefert bis ${show(i!, 'A')} aus. An ${show(o, 'Ω')} sind das ${show(u, 'V')}: Der Messeingang wird übersteuert oder beschädigt, und der Wandler geht vorher in die Sättigung. Für 1 V Scheitelspannung sind ${show(1 / (i! * Math.SQRT2), 'Ω')} passend.`, SCT.test(`${l.f.value} ${text(l.f)}`) ? `Bürde · Sekundärstrom · √2; Sekundärstrom 50 mA: ${UNREAD}` : 'Bürde · Sekundärstrom · √2', [l.f.ref, ...l.near.slice(0, 2).map(q => q.ref)], l.f.at)
    else if (u !== undefined && SCT.test(`${l.f.value} ${text(l.f)}`) && !/\d\s*M?A\b/i.test(l.f.value)) open.push({ what: CTS, why: `${show(u, 'V')} Scheitelspannung an ${show(o, 'Ω')} gerechnet, 50 mA Sekundärstrom sind ${UNREAD}`, ref: l.f.ref }); else if (u === undefined && o > 200) open.push({ what: CTS, why: `Bürde ${show(o, 'Ω')} ungewöhnlich groß, Sekundärstrom des Wandlers nicht bekannt`, ref: l.f.ref }); else fine.add(l.f.ref)
  }
  return fine
})

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const PAIR_INFO: Record<string, [checked: string, limit: string]> = {
  'sense-swap': ['Messeingänge für Plus und Minus an den Enden des Messwiderstands', 'Plus am heißen Ende, in der Zuleitung an der Versorgung'],
  'open-drain': ['Pull-up an Ausgängen mit offenem Drain (Fehler-, Alarm- und Power-Good-Ausgänge, Komparatoren)', 'ein Widerstand zu einer Versorgung; am Mikrocontroller nur Hinweis, sein eigener Pull-up reicht oft'],
  'ct-burden': ['Bürde zwischen den Anschlüssen eines Stromwandlers', 'höchstens 1 kΩ und 5 V Scheitelspannung, außer bei eingebauter Bürde']
}
