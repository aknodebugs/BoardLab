// Beschaltung an Messeingängen und Ausgängen, die ohne ein zweites Teil nicht arbeiten: Plus und Minus des Messverstärkers, Bürde am Stromwandler,
// Pull-up an Ausgängen mit offenem Drain, Bootstrap-Kondensator integrierter Endstufen.
import { isPin, type Footprint } from '../model'
import { espChip, isMcuName } from '../parts/mcuPins'
import { faradOf, ohmOf } from '../parts/resolve'
import { netLeaf } from '../netNames'
import { gelesen, UNREAD } from '../parts/origin'
import { gateCharge, SINGLES } from '../parts/stageParts'
import { prefix, show } from './derating'
import { overBridges } from './merged'
import { judged } from './outcome'
import { fourPole, isShunt, shuntEnds } from './shunts'
import { bootChips, chipLike, drainLoose, DRAIN_NAME, drains, senseChips, supplyOf, transformers } from './subjects'
import { switchesOf } from './switches'
import { cap, tools } from './valueRules'

/** Logik mit offenem Drain (74…05, 06, 07, 09, 38), aus Erfahrung */
const OPEN_LOGIC = /74[A-Z]{1,5}(?:[1-3]G)?(05|06|07|09|38)(?!\d)/
/** Komparatoren mit offenem Kollektor (TI SLCS005, SLCS006, SLCS007) */
const OPEN_COMP = /(?<![A-Z0-9])(LM(?:[123]93|[123]39|2901|2903|[123]11)|TL331|TLV?(?:2903|393))(?!\d)/, COMP_OUT = /^(\d?OUT(PUT)?_?[A-D1-4]?|O[1-4])$/
/** Größer ist es kein Pull-up mehr, sondern eine Rückkopplung (Ω, Richtwert) */
const PULL_MAX = 220e3
/** Zusammengehörige Messeingänge. An einem Verstärker, dessen Ausgang um eine Referenz in der Mitte arbeitet, dreht Vertauschen nur das Vorzeichen */
const PAIR: [plus: RegExp, minus: (r: string) => string][] = [[/^SP[A-D1-3]?$/, r => r.replace('SP', 'SN')], [/^CSP\d?$/, r => r.replace('CSP', 'CSN')], [/^ISENP\d?$/, r => r.replace('ISENP', 'ISENN')], [/^(IN|VIN|RS|SENSE|CS|SNS|ISENSE)\+\d?$/, r => r.replace('+', '-')], [/^\+IN\d?$/, r => r.replace('+', '-')], [/^\d?IN\d?\+$/, r => r.replace('+', '-')], [/^IS\+$/, () => 'IS-'], [/^(V?IN|IS|CS|SENSE|SNS|ISNS)_?P[A-D\d]?$/, r => r.replace(/P(?=[A-D\d]?$)/, 'N')]]
const CSA = /(?<![A-Z])(INA(1[389]\d|2[0-4]\d|30\d)|MAX(4080|4081|4372|9938|44284)|LT6106|ZXCT|AD821\d|AD841\d|TSC\d{3}|LMP8\d{3}|NCS2\d{2}|CSA)/, GATE_CSA = /DRV83\d\d|DRV8[0-9]{3}|TMC6\d{3}|A49\d\d|MP65\d\d|STSPIN/
/** Messbausteine für Netzströme mit Stromwandler-Eingängen */
const METER = /ATM90E|ADE[79]\d{3}|MCP39F?\d|CS54\d\d|STPM3|MAX7831|V93\d\d|BL09\d\d|HLW80|MSP430AFE/
const CT = /(?<![A-Z])CT\d?(?![A-Z])|SCT-?0?\d|STROMWANDLER|CURRENT.?TRANS|ZMCT|TA12|AC-?10\d\d/
/** Bootstrap: Beim Einschalten holt sich der obere Transistor seine Gate-Ladung aus dem Kondensator, C = Q / ΔU. Üblich ist ein Einbruch unter 0,5 V; ab 1 V Hinweis, ab 2 V
 *  Warnung (Richtwerte: Die Unterspannungsabschaltung der Treiber liegt 1 bis 3 V unter der Versorgung) */
const DIP_NOTE = 1, DIP_WARN = 2
/** Integrierte Endstufen: Gate-Ladung 5 bis 30 nC (Richtwert), darunter sicher zu klein; darüber entscheidet das Datenblatt */
const BOOT_MIN = 4.7e-9, BOOT_PIN = /^(BSTR?P?|BOOT|BS|CB|HB|VB|C?BOOT|BS[PN][LR]?)[A-D1-4]?[+-]?$/, STAGE_OUT = /^(OUT|SH|VS|HS|S[HW]|PH)/
/** Größter Widerstand in Reihe zum Bootstrap-Kondensator (Ω, Richtwert) */
const BOOT_SERIES = 47
/** Halbbrückentreiber mit und ohne eingebaute Bootstrap-Diode, aus Erfahrung. Auf „eingebaut" stützt sich nur, dass keine Diode verlangt wird */
const BOOT_DIODE: { re: RegExp; inside: boolean }[] = [{ re: /(?<![A-Z0-9])IRS?2(10[1-9]|11[0-3]|18[1-6])\d?(?!\d|\w*D(?![A-Z]))|(?<![A-Z0-9])(EG2104|FD6288|LM510[0-79]|HIP2500)/, inside: false }, { re: /UCC272(0[01]|11|82)|LM5113|HIP408[0-6]|DRV8\d{3}|TPS2822[56]/, inside: true }]
const BOOT_ROWS: { re: RegExp; farad: number; src: string }[] = [{ re: /TPA31(16|18|30)D2/, farad: 220e-9, src: gelesen('TI TPA3116D2/TPA3118D2/TPA3130D2 (SLOS708G)', 'Tab. „Pin Functions": BSPL/BSNL/BSPR/BSNR über 220 nF X5R an den Ausgang', '2026-12-31') }]
/** SCT-013-000: 100 A zu 50 mA, aus Erfahrung, nicht nachgelesen. Das reicht für eine Warnung, nicht für „in Ordnung" */
const SCT = /SCT-?013-?000(?!\d)/i
/** Sekundärstrom eines Stromwandlers (A) aus dem Wert: „100A/50mA", SCT-013-000 */
const secondary = (t: string): number | undefined => { const m = /\d+\s*A\s*[/:]\s*(\d+(?:[.,]\d+)?)\s*(M?)A/i.exec(t); return m ? +m[1].replace(',', '.') * (m[2] ? 1e-3 : 1) : SCT.test(t) ? 0.05 : undefined }
/** Höchste Spannung an der Bürde (V, Scheitel), die ein Messeingang samt Schutz noch verkraftet (Richtwert) */
const BURDEN_MAX = 5

const SENSE = 'Plus und Minus am Messwiderstand', PULL = 'Pull-up an Ausgängen mit offenem Drain', BOOT = 'Bootstrap-Kondensator', CTS = 'Bürde am Stromwandler'
export const pairRules = overBridges(judged([{ what: SENSE, rules: ['sense-swap'], of: senseChips }, { what: PULL, rules: ['open-drain'], of: drains }, { what: BOOT, rules: ['boot-cap'], of: bootChips }, { what: CTS, rules: ['ct-burden'], of: transformers }], x => {
  const { limits: c, add, open, prove } = x, sensed = new Set<string>(), paired = new Set<string>(), { text, role, padOf, isR, isC, isConn, at, resAt, capsAt, rail, names } = tools(c), bare = (r: string) => r.replace(/[~{}\s/]/g, '')
  for (const f of c.parts) {
    if (!chipLike(c, f)) continue
    const t = text(f), pins = f.pads.filter(p => p.net && isPin(p))
    // ---------------------------------------------------------------- Plus und Minus am Messwiderstand
    const amp = CSA.test(t) || GATE_CSA.test(t); if (amp || !SINGLES.test(t)) for (const p of pins) for (const [re, mate] of PAIR) {
      const r = role(f, p); if (!re.test(r)) continue
      const m = pins.find(q => role(f, q) === mate(r)); if (!m || m.net === p.net || paired.has(`${f.ref}.${p.num}`)) continue
      // Hinter einem Filterwiderstand liegt das eigentliche Netz
      const back = (n: number) => { const l = [n, ...resAt(n).filter(q => (q.ohm ?? 1e9) <= 1000 && !isShunt(c, q.f)).map(q => q.to)]; return l }, plus = back(p.net), minus = back(m.net)
      const on = (e: { nets: number[] }, l: number[]) => e.nets.some(n => l.includes(n)), hit = c.parts.flatMap(q => { const e = isShunt(c, q) || fourPole(c, q) ? shuntEnds(c, q) : undefined; return e && (on(e[0], plus) && on(e[1], minus) || on(e[1], plus) && on(e[0], minus)) ? [{ q, e }] : [] })[0]
      if (!hit) { const q = c.parts.find(q => fourPole(c, q) && !shuntEnds(c, q) && c.nets(q).some(n => plus.includes(n)) && c.nets(q).some(n => minus.includes(n))); if (q) { paired.add(`${f.ref}.${p.num}`); sensed.add(f.ref); open.push({ what: SENSE, why: `welcher Messanschluss von ${q.ref} zu welchem Ende gehört, ist aus dem Footprint nicht eindeutig`, ref: f.ref }) } continue }
      paired.add(`${f.ref}.${p.num}`); const shunt = hit.q, [ea, eb] = on(hit.e[0], plus) && on(hit.e[1], minus) ? hit.e : [hit.e[1], hit.e[0]], hot = ea.force, cold = eb.force, low = c.gnd(cold) || c.gnd(hot)
      // Gegen Masse steht die Richtung fest. In der Zuleitung fließt der Strom vom eingespeisten Netz zu dem, dessen Spannung erst über den Messwiderstand kommt
      const feeds = (n: number) => { const v = c.volts.get(n); return !!v && v.v > 0 && !v.derived }, right = low ? c.gnd(cold) : feeds(hot) !== feeds(cold) ? feeds(hot) : undefined
      sensed.add(f.ref); if (right) { prove(f.ref, [], SENSE); continue }
      if (right === undefined) { open.push({ what: SENSE, why: `Stromrichtung durch ${shunt.ref} nicht bekannt`, ref: f.ref }); continue }
      if (!amp) { open.push({ what: SENSE, why: `${f.value} ist nicht als Messverstärker hinterlegt; ${r} liegt hinter ${shunt.ref}, ${mate(r)} davor`, ref: f.ref }); continue }
      const ref = padOf(f, /^(REF\d?|VREF)$/), mid = !GATE_CSA.test(t) && !!ref?.net && !c.gnd(ref.net), twin = pins.some(q => { const s = role(f, q); return q !== p && re.test(s) && !c.gnd(q.net) }), two = /INA2(19|20|26|28|29|3\d)/.test(t)
      add(mid && !twin || two ? 'info' : 'warn', 'sense-swap', low ? `${f.ref}: ${r} liegt an Masse, ${mate(r)} am heißen Ende von ${shunt.ref}` : `${f.ref}: ${r} liegt hinter ${shunt.ref} an der Last, ${mate(r)} an der Versorgung`, `${low ? `Bei Strom nach Masse ist ${c.name(cold)} positiver als Masse, dort gehört ${r} hin.` : `Der Strom fließt von ${c.name(cold)} nach ${c.name(hot)}, ${r} gehört an ${c.name(cold)}.`} So herum misst der Kanal mit umgekehrtem Vorzeichen${mid ? '' : two ? '; der Baustein kann das messen, die Firmware muss das Vorzeichen kennen' : ', und der Ausgang bleibt bei null, denn er kann nicht unter Masse'}.${twin ? ' Die anderen Kanäle dieses Bausteins sind richtig herum angeschlossen.' : ''}${GATE_CSA.test(t) ? ' Am Gate-Treiber hängt außerdem der Überstromschutz an diesem Anschluss: Er spricht so nicht an.' : ''}`, 'Pinnamen und Netzliste', [f.ref, shunt.ref], p.at)
    }
    // ---------------------------------------------------------------- Ausgang mit offenem Drain
    for (const p of pins) {
      const r = bare(role(f, p)).toUpperCase(), comp = OPEN_COMP.test(t) && COMP_OUT.test(r), gate = OPEN_LOGIC.test(t) && /^\d?Y\d?$/.test(r), maybe = drainLoose(c, f, r); if (isMcuName(f) || espChip(f) || !DRAIN_NAME.test(r) && !comp && !gate && !maybe) continue
      const others = at(p.net).filter(q => q !== f && !/^(TP|H|MH)$/.test(prefix(q))); if (!others.length || c.gnd(p.net) || rail(p.net) !== undefined) continue
      // Widerstand zur Versorgung: Wert lesbar, Spannung bekannt und nicht höher als die der Gegenstelle
      const ups = resAt(p.net).filter(q => !c.gnd(q.to)), up = ups.find(q => q.ohm === undefined || q.ohm <= PULL_MAX), net = others.find(q => /^(R|RN)/.test(prefix(q)) && c.nets(q).length > 2)
      if (up || net) {
        const u = up && rail(up.to), ends = others.filter(q => chipLike(c, q)), low = ends.map(q => ({ q, v: supplyOf(c, q) })), over = low.find(q => u !== undefined && q.v !== undefined && u > q.v + 0.3), dark = low.find(q => q.v === undefined)
        prove(f.ref, [[up, `${net?.ref} an ${r} ist ein Widerstandsnetzwerk, seine Beschaltung ist nicht aufgelöst`], [up?.ohm !== undefined, `Wert von ${up?.f.ref} an ${r} nicht lesbar`], [u !== undefined, `${up?.f.ref} führt von ${r} nach ${up ? c.name(up.to) : ''}, dessen Spannung nicht bekannt ist`], [!over, `${up?.f.ref} zieht ${r} auf ${show(u ?? 0, 'V')}, ${over?.q.ref} läuft an ${show(over?.v ?? 0, 'V')}: Ob der Eingang das verträgt, ist nicht geprüft`], [!dark, `Versorgung von ${dark?.q.ref} an ${r} nicht bekannt, ob ${show(u ?? 0, 'V')} dort zulässig sind, steht nicht fest`]], PULL); continue
      }
      // Leuchtdiode eines Optokopplers oder Relaisspule: Der Ausgang zieht Strom, ein fester High-Pegel ist nicht nötig
      if (others.every(q => /^(D|LED|LD|K|RL)$/.test(prefix(q)) || q.pads.some(g => g.net === p.net && /^(K|CAT|CATHODE|KATHODE|LED-)$/.test(role(q, g))))) { prove(f.ref, [], PULL); continue }
      const mcu = others.find(q => (c.isIC(q) || c.pk(q).kind === 'module') && (!!espChip(q) || isMcuName(q))), led = others.find(q => /^(D|LED|LD)$/.test(prefix(q))), plug = others.find(isConn), ics = others.filter(q => chipLike(c, q)); if (!ics.length && !plug) continue
      // Gegenstelle mit eigenem Pull-up oder auf einer anderen Platine: nicht zu sehen, also nicht geprüft
      if (plug && !ics.length) { open.push({ what: PULL, why: `Pull-up an ${r} kann auf der Gegenseite von ${plug.ref} sitzen`, ref: f.ref }); continue }
      if (!mcu && ics.every(q => q.pads.some(g => g.net === p.net && /^N?_?(EN|ON|RUN|SHDN|SD|ENABLE)\d?$/.test(bare(role(q, g)))))) { open.push({ what: PULL, why: `${ics[0].ref} kann am Freigabe-Eingang selbst einen haben`, ref: f.ref }); continue }
      if (maybe) { open.push({ what: PULL, why: `Ausgangsart von ${r} an ${f.value} nicht hinterlegt, ein Widerstand zur Versorgung fehlt`, ref: f.ref }); continue }
      add(mcu ? 'info' : 'warn', 'open-drain', `${f.ref}: kein Pull-up an ${r}`, `${r} zieht nur nach Masse (offener ${comp ? 'Kollektor' : 'Drain'}). ${c.name(p.net)} hat keinen Widerstand zu einer Versorgung, ${comp || gate ? 'High entsteht dort nie' : 'der Pegel „in Ordnung" ist damit nicht festgelegt'}.${led ? ` ${led.ref} zieht nur bis eine Flussspannung unter die Versorgung, das reicht nicht sicher für High.` : ''}${mcu ? ` ${mcu.ref} kann einen eigenen Pull-up einschalten, solange der Code das tut; im Reset und bei langen Leitungen fehlt er. Sicher ist ein Widerstand mit 10 kΩ nach ${mcu.ref}s Versorgung.` : ' Etwa 10 kΩ zur Versorgung der Gegenstelle vorsehen.'}`, `Ausgangsart nach dem ${gate || comp ? 'Typ' : 'Pinnamen'}: ${UNREAD}`, [f.ref, ...ics.slice(0, 2).map(q => q.ref)], p.at)
    }
    // ---------------------------------------------------------------- Bootstrap an Endstufen und Halbbrückentreibern (Regler prüft valueRules)
    if (!padOf(f, /^(SW|LX|PH|PHASE|VSW)\d?$/) && !isMcuName(f) && !espChip(f) && pins.some(q => /^(HO|HG|DRVH|UGATE|HGATE|OUT|VS$|SH)/.test(bare(role(f, q))))) for (const p of pins) {
      const pin = bare(role(f, p)); if (!BOOT_PIN.test(pin) || c.gnd(p.net) || rail(p.net) !== undefined && !c.volts.get(p.net)?.derived) continue
      // Ein kleiner Widerstand vor dem Kondensator bremst nur das Aufladen
      const cells = [p.net, ...resAt(p.net).filter(q => !c.gnd(q.to) && (rail(q.to) === undefined || c.volts.get(q.to)?.derived) && (q.ohm ?? 1e9) <= BOOT_SERIES).map(q => q.to)], mids = pins.filter(q => STAGE_OUT.test(bare(role(f, q))) && !c.gnd(q.net)).map(q => q.net), l = cells.flatMap(n => capsAt(n, m => mids.includes(m))), sum = l.reduce((s, q) => s + (q.farad ?? NaN), 0)
      if (!l.length) {
        const wrong = capsAt(p.net, c.gnd); if (wrong.length) add('warn', 'boot-cap', `${names(wrong.map(q => q.f))}: Bootstrap-Kondensator an ${pin} von ${f.ref} liegt an Masse statt am Schaltausgang`, `Der Kondensator muss mit dem Schaltausgang nach oben wandern, damit der obere Transistor mehr als die Versorgung am Gate bekommt. An Masse bleibt ${pin} auf der Treiberversorgung, der obere Transistor schaltet nicht durch. Den Anschluss von Masse an den zugehörigen Ausgang legen.`, 'Grundschaltung der Bootstrap-Versorgung', [...wrong.map(q => q.f.ref), f.ref], wrong[0].f.at)
        else { const any = capsAt(p.net, () => true)[0]; open.push({ what: BOOT, why: any ? `${any.f.ref} an ${pin} führt nach ${c.name(c.far(any.f, p.net)[0])}, nicht zum Schaltausgang` : `an ${pin} kein Kondensator zum Schaltausgang gefunden`, ref: f.ref }) } continue
      }
      if (Number.isNaN(sum)) { open.push({ what: BOOT, why: `Wert von ${l[0].f.ref} nicht lesbar`, ref: f.ref }); continue }
      // Äußere Transistoren: Gate-Ladung der oberen Schalter an diesem Ausgang
      const mid = c.nets(l[0].f).find(m => mids.includes(m))!, tops = [...new Set(switchesOf(c).filter(q => q.s === mid && !c.gnd(mid)).map(q => q.f))], qs = tops.map(q => gateCharge(q)), row = BOOT_ROWS.find(q => q.re.test(t)), refs = [...l.map(q => q.f.ref), f.ref]
      // Über die Diode lädt sich der Kondensator, solange der untere Transistor leitet. Ohne sie bleibt er leer
      const own = BOOT_DIODE.find(q => q.re.test(t)), feed = tops.length ? cells.flatMap(n => at(n)).find(q => q !== f && /^(D|VD|CR|Q)$/.test(prefix(q)) && !tops.includes(q)) ?? cells.flatMap(n => resAt(n).filter(q => !cells.includes(q.to)).flatMap(q => at(q.to))).find(q => /^(D|VD|CR)$/.test(prefix(q))) : f
      if (!feed && !own?.inside) { if (own) add('warn', 'boot-cap', `${f.ref}: keine Bootstrap-Diode an ${pin}, ${names(l.map(q => q.f))} wird nicht geladen`, `${f.value} hat keine eingebaute Diode. Von der Treiberversorgung nach ${c.name(p.net)} führt keine: Der Kondensator bleibt leer, ${names(tops)} ${tops.length > 1 ? 'schalten' : 'schaltet'} nicht ein. Eine schnelle Diode mit der Kathode an ${pin} und der Anode an der Treiberversorgung einsetzen, Sperrspannung über der Brückenspannung.`, `Grundschaltung der Bootstrap-Versorgung; keine eingebaute Diode: ${UNREAD}`, [f.ref, ...l.map(q => q.f.ref), ...tops.map(o => o.ref)], p.at); else open.push({ what: BOOT, why: `keine Diode zum Laden an ${pin} gefunden; ob ${f.value} eine eingebaute hat, ist nicht hinterlegt`, ref: f.ref }); continue }
      if (feed && feed !== f) { const k = feed.pads.find(q => /^(K|CAT|CATHODE|KATHODE)$/.test(role(feed, q)))?.net; if (k !== undefined && !cells.includes(k) && c.nets(feed).length === 2) { add('warn', 'boot-cap', `${feed.ref}: Bootstrap-Diode an ${pin} von ${f.ref} falsch herum`, `Die Kathode liegt an ${c.name(k)} statt an ${c.name(p.net)}. So lädt sich ${names(l.map(q => q.f))} nicht, und bei leitendem oberen Transistor fließt der Strom rückwärts in die Treiberversorgung. Die Diode drehen: Anode an die Treiberversorgung, Kathode an ${pin}.`, 'Grundschaltung der Bootstrap-Versorgung', [feed.ref, f.ref], feed.at); continue } }
      if (tops.length) {
        if (qs.some(q => !q)) { open.push({ what: BOOT, why: `${names(l.map(q => q.f))} ${cap(sum)}; Gate-Ladung des oberen Transistors nicht bekannt`, ref: f.ref }); continue }
        const q = qs.reduce((s, v) => s + v!.qg, 0), dip = q / sum; if (dip <= DIP_NOTE) { prove(f.ref, [], BOOT); continue }
        add(dip > DIP_WARN ? 'warn' : 'info', 'boot-cap', `${names(l.map(o => o.f))}: Bootstrap-Kondensator ${cap(sum)} für ${show(q, 'C')} Gate-Ladung, ${dip > 12 ? 'er wird ganz entladen' : `Einbruch ${show(dip, 'V')}`}`, `${names(tops)} ${tops.length > 1 ? 'brauchen' : 'braucht'} zum Einschalten ${show(q, 'C')}. ${cap(sum)} verlieren dabei Q / C = ${show(dip, 'V')}. Der obere Transistor leitet nur halb und wird heiß, oder ${f.ref} schaltet wegen Unterspannung ab. Für höchstens 0,5 V Einbruch sind mindestens ${cap(q / 0.5)} nötig.`, `C = Q / ΔU; ${qs[0]!.src}`, [...refs, ...tops.map(o => o.ref)], l[0].f.at); continue
      }
      if (row ? sum < row.farad / 3 : sum < BOOT_MIN) add('warn', 'boot-cap', `${names(l.map(q => q.f))}: Bootstrap-Kondensator ${cap(sum)} an ${pin} von ${f.ref}`, `Er liefert die Gate-Ladung des oberen Transistors. Mit ${cap(sum)} bricht die Spannung beim Einschalten zu weit ein, der Transistor leitet nur halb und wird heiß, oder der Baustein schaltet wegen Unterspannung ab. ${row ? `Vorgesehen sind ${cap(row.farad)}.` : 'Üblich sind 100 bis 470 nF, der genaue Wert steht im Datenblatt.'}`, row?.src ?? 'Gate-Ladung 5 bis 30 nC je Transistor (Richtwert), C = Q / ΔU', refs, l[0].f.at)
      else prove(f.ref, [[row, `${cap(sum)} an ${f.value}: Datenblattwert nicht hinterlegt, üblich sind 100 bis 470 nF`], [!row || sum >= 0.7 * row.farad, `${cap(sum)} an ${f.value}, das Datenblatt nennt ${cap(row?.farad ?? 0)}`]], BOOT)
    }
  }
  for (const f of senseChips(x)) if (!sensed.has(f.ref)) open.push({ what: SENSE, why: f.pads.every(p => /^\d*$/.test(role(f, p))) ? `Pinnamen von ${f.value} fehlen` : SINGLES.test(text(f)) ? `${f.value} am Messwiderstand: Die Beschaltung um den einzelnen Verstärker wird nicht verfolgt` : `an ${f.value} kein Paar aus Plus und Minus am Messwiderstand gefunden`, ref: f.ref })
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
    else prove(l.f.ref, [[o, 'Wert der Bürde nicht lesbar'], [i !== undefined, `Bürde ${show(o ?? 0, 'Ω')}, Sekundärstrom des Wandlers nicht bekannt`], [!SCT.test(`${l.f.value} ${text(l.f)}`) || /\d\s*M?A\b/i.test(l.f.value), `${show(u ?? 0, 'V')} Scheitelspannung an ${show(o ?? 0, 'Ω')} gerechnet, 50 mA Sekundärstrom sind ${UNREAD}`]], CTS)
  }
}))

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const PAIR_INFO: Record<string, [checked: string, limit: string]> = {
  'sense-swap': ['Messeingänge für Plus und Minus an den Enden des Messwiderstands', 'Plus am heißen Ende, in der Zuleitung an der Versorgung'],
  'open-drain': ['Pull-up an Ausgängen mit offenem Drain (Fehler-, Alarm- und Power-Good-Ausgänge, Komparatoren)', 'ein Widerstand zu einer Versorgung; am Mikrocontroller nur Hinweis, sein eigener Pull-up reicht oft'],
  'ct-burden': ['Bürde zwischen den Anschlüssen eines Stromwandlers', 'höchstens 1 kΩ und 5 V Scheitelspannung, außer bei eingebauter Bürde']
}
