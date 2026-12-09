// Entwurfsprüfung auf Schaltungsebene: typische Beschaltungsfehler aus der Netzliste der Platine erkennen.
// Jede Regel nennt ihre Quelle (Norm, Spezifikation oder Datenblatt), damit sich der Befund nachprüfen lässt.
// Arbeitet auf Bezeichnern, Werten, Pad-Nummern und Netznamen – Pin-Namen kommen aus dem Schaltplan, falls vorhanden.
import type { Board, Footprint, Pad, Vec2 } from '../model'
import type { Finding } from '../checks'
import { parseOhm, parseFarad } from '../circuit/build'
import { railVoltage } from '../parts/resolve'
import { findSeed, pinoutFor } from '../parts/db'
import { unitPins } from '../schematic/schematic'
import { netVoltages } from './voltages'
import { esp32Rules } from './esp32'
import { datasheetFindings } from '../datasheet/limits'
import { physicsRules } from './physics'
import { splitWaived, type Waived } from './waivers'

export interface ReviewFinding extends Finding { rule: string; source: string }

type Kind = 'R' | 'C' | 'L' | 'LED' | 'ALED' | 'D' | 'Q' | 'IC' | 'XTAL' | 'CONN' | 'SW' | 'F' | 'other'
interface Part { f: Footprint; kind: Kind; ohm?: number; farad?: number; nets: number[] }
interface Pin { part: Part; pad: Pad }

const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const text = (f: Footprint) => `${f.value} ${f.lib} ${f.props.LibRef ?? ''} ${f.props.Description ?? ''}`
function kindOf(f: Footprint): Kind {
  const p = prefix(f), t = text(f)
  if (/WS281[1-5]|SK6812|SK6805|APA10[2-6]|NEOPIXEL/i.test(t)) return 'ALED'
  if (p === 'R' || p === 'RN') return 'R'
  if (p === 'C') return 'C'
  if (p === 'L' || p === 'FB') return 'L'
  if (p === 'LED' || (p === 'D' && /LED/i.test(t))) return 'LED'
  if (p === 'D' || p === 'ZD') return 'D'
  if (p === 'Q' || p === 'T') return 'Q'
  if (p === 'Y' || p === 'X' || p === 'XTAL' || /crystal|quarz|resonator/i.test(f.lib)) return 'XTAL'
  if (p === 'J' || p === 'P' || p === 'CN' || p === 'USB' || p === 'X') return 'CONN'
  if (p === 'SW' || p === 'S' || p === 'BTN') return 'SW'
  if (p === 'F') return 'F'
  if (p === 'U' || p === 'IC' || p === 'A' || p === 'M') return 'IC'
  return 'other'
}
const fmtR = (o: number) => o >= 1e6 ? `${+(o / 1e6).toFixed(2)} MΩ` : o >= 1e3 ? `${+(o / 1e3).toFixed(2)} kΩ` : `${+o.toFixed(1)} Ω`
const de = (v: number, d = 1) => v.toFixed(d).replace('.', ',')
/** Pin-Name aus dem Symbol auf eine Rolle abbilden (G/D/S, B/C/E, IN/OUT/GND/EN); unbekannt → undefined. */
export function pinRole(name: string): string | undefined {
  const n = name.toUpperCase().replace(/~\{|\}|[\s_]/g, '')
  if (/^(G|GATE)$/.test(n)) return 'G'
  if (/^(D|DRAIN)$/.test(n)) return 'D'
  if (/^(S|SOURCE)$/.test(n)) return 'S'
  if (/^(B|BASE)$/.test(n)) return 'B'
  if (/^(C|COL|COLLECTOR)$/.test(n)) return 'C'
  if (/^(E|EMIT|EMITTER)$/.test(n)) return 'E'
  if (/^(IN|VIN|VI|INPUT|VCC)$/.test(n)) return 'IN'
  if (/^(OUT|VOUT|VO|OUTPUT)$/.test(n)) return 'OUT'
  if (/^(GND|VSS|ADJ|GND\/ADJ|ADJ\/GND|COM|COMMON)$/.test(n)) return 'GND'
  if (/^(EN|CE|ON\/?OFF|SHDN|ENABLE)$/.test(n)) return 'EN'
  return undefined
}

/** Abbildung eines Befunds auf den Schlüssel einer Freigabe: Regel + Bauteile, sonst Position bzw. Text ohne Zahlen */
export const reviewWaivable = (f: ReviewFinding) => ({ area: 'review' as const, kind: f.rule, severity: f.severity, title: f.title, objs: f.refs, at: f.at })
/** Befunde der Entwurfsprüfung: offene und – getrennt – freigegebene Warnungen (Board.waivers) */
export function designReviewSplit(board: Board): { open: ReviewFinding[]; waived: Waived<ReviewFinding>[] } {
  return splitWaived(designReviewRaw(board), board.waivers, reviewWaivable)
}
/** Offene Befunde der Entwurfsprüfung; freigegebene Warnungen fehlen hier (siehe designReviewSplit). */
export function designReview(board: Board): ReviewFinding[] { return designReviewSplit(board).open }

function designReviewRaw(board: Board): ReviewFinding[] {
  const out: ReviewFinding[] = []
  const name = (n: number) => board.nets[n] ?? ''
  const bare = (n: number) => name(n).replace(/^\//, '')
  // Spannungen: Netznamen plus Herleitung über Regler, USB, Akku, Sicherungen, Dioden und Teiler
  const volts = netVoltages(board)
  const volt = (n: number) => n ? volts.get(n)?.v ?? railVoltage(name(n)) : undefined
  const isGnd = (n: number) => volt(n) === 0
  const isRail = (n: number) => { const v = volt(n); return v !== undefined && v > 0 || /^(VCC|VDD|VIN|VBUS|VBAT|VSYS|VOUT|V\+|\+\w+)/i.test(bare(n)) }
  const parts: Part[] = board.footprints.filter(f => f.ref && f.pads.some(p => p.type !== 'np_thru')).map(f => {
    const kind = kindOf(f)
    return { f, kind, ohm: kind === 'R' ? parseOhm(f.value) : undefined, farad: kind === 'C' ? parseFarad(f.value) : undefined, nets: [...new Set(f.pads.map(p => p.net).filter(Boolean))] }
  })
  const pins = new Map<number, Pin[]>()
  for (const part of parts) for (const pad of part.f.pads) if (pad.net) { const l = pins.get(pad.net) ?? []; l.push({ part, pad }); pins.set(pad.net, l) }
  const on = (n: number) => pins.get(n) ?? []
  /** Netze auf der anderen Seite eines Zweipols. */
  const other = (p: Part, n: number) => p.nets.filter(x => x !== n)
  /** Widerstände am Netz, die an ein Netz mit der Eigenschaft test führen. */
  const resTo = (n: number, test: (m: number) => boolean) => on(n).filter(x => x.part.kind === 'R' && other(x.part, n).some(test)).map(x => x.part)
  const capsToGnd = (n: number) => on(n).filter(x => x.part.kind === 'C' && other(x.part, n).some(isGnd)).map(x => x.part)
  const partsOn = (n: number, k: Kind) => [...new Set(on(n).filter(x => x.part.kind === k).map(x => x.part))]
  // Pin-Namen aus dem Schaltplan (Bezeichner.Padnummer → Name)
  const pinName = new Map<string, string>()
  if (board.schematic) for (const s of board.schematic.symbols) { const d = board.schematic.defs[s.def]; if (d) for (const p of unitPins(d, s.unit)) pinName.set(`${s.ref}.${p.num}`, p.name) }
  const add = (severity: Finding['severity'], rule: string, title: string, detail: string, source: string, refs: string[], at?: Vec2) => out.push({ severity, category: 'Schaltung', rule, title, detail, source, refs, at })

  // ---------- USB-C: CC-Abschluss ----------
  for (const p of parts) {
    const cc = ['A5', 'B5'].map(k => p.f.pads.find(x => x.num.toUpperCase() === k))
    if (!cc[0] || !cc[1]) continue
    const src = 'USB Type-C Cable and Connector Specification: Sink-Abschluss Rd = 5,1 kΩ ± 10 % je CC-Pin nach GND; Quelle Rp nach VBUS (56 kΩ/22 kΩ/10 kΩ)'
    const [a, b] = cc as Pad[]
    if (!a.net && !b.net) { add('error', 'usbc-cc', `${p.f.ref}: USB-C ohne CC-Widerstände`, 'CC1 (A5) und CC2 (B5) sind nicht beschaltet. An C-auf-C-Kabeln und USB-C-Netzteilen liegt dann keine Spannung an – nur A-auf-C-Kabel funktionieren. Je CC-Pin 5,1 kΩ nach GND vorsehen.', src, [p.f.ref], a.at); continue }
    if (a.net && a.net === b.net && !on(a.net).some(x => x.part.kind === 'IC')) { add('error', 'usbc-cc', `${p.f.ref}: CC1 und CC2 sind verbunden`, `Beide CC-Pins liegen am Netz ${name(a.net)}. Mit einem gemeinsamen Widerstand sieht ein Kabel mit Elektronik (E-Marker) den falschen Wert – jeder CC-Pin braucht seinen eigenen 5,1-kΩ-Widerstand.`, src, [p.f.ref], a.at); continue }
    for (const pad of [a, b]) {
      const label = pad === a ? 'CC1 (A5)' : 'CC2 (B5)'
      if (!pad.net) { add('error', 'usbc-cc', `${p.f.ref}: ${label} offen`, 'Dieser CC-Pin ist nicht beschaltet. In einer Steckrichtung wird das Gerät dann nicht versorgt.', src, [p.f.ref], pad.at); continue }
      if (on(pad.net).some(x => x.part.kind === 'IC')) continue // Controller übernimmt die Erkennung
      const down = resTo(pad.net, isGnd), up = resTo(pad.net, isRail)
      if (!down.length && !up.length) add('error', 'usbc-cc', `${p.f.ref}: ${label} ohne Abschlusswiderstand`, `Am Netz ${name(pad.net)} hängt weder ein Widerstand nach GND noch ein Controller.`, src, [p.f.ref], pad.at)
      for (const r of down) if (r.ohm && Math.abs(r.ohm - 5100) > 510) add('warn', 'usbc-cc', `${r.f.ref}: ${fmtR(r.ohm)} an ${label} statt 5,1 kΩ`, `Der Abschluss an ${p.f.ref} weicht vom vorgeschriebenen Wert ab; die Quelle erkennt das Gerät dann womöglich nicht oder falsch.`, src, [r.f.ref, p.f.ref], r.f.at)
    }
  }

  // ---------- I²C: Pull-ups ----------
  const i2c = [...pins.keys()].filter(n => /(^|[_./-])(SDA|SCL)\d*$/i.test(bare(n)))
  for (const n of i2c) {
    const src = 'NXP UM10204 (I²C-Bus-Spezifikation) Abschnitt 7.1: Rp(min) = (VDD − 0,4 V) / 3 mA, Rp(max) aus Anstiegszeit und Buskapazität'
    const up = resTo(n, isRail)
    if (!up.length) { if (on(n).length >= 2) add('warn', 'i2c-pullup', `${name(n)}: kein Pull-up erkennbar`, 'I²C-Leitungen sind Open-Drain und brauchen je einen Widerstand zur Versorgung (üblich 2,2–10 kΩ). Ohne ihn bleibt der Bus auf Low. In Ordnung nur, wenn ein Modul am Bus die Pull-ups schon mitbringt.', src, on(n).map(x => x.part.f.ref).slice(0, 6), on(n)[0].pad.at); continue }
    for (const r of up) {
      if (!r.ohm) continue
      const v = Math.max(...other(r, n).map(m => volt(m) ?? 0)) || 3.3, min = (v - 0.4) / 0.003
      if (r.ohm < min * 0.98) add('warn', 'i2c-pullup', `${r.f.ref}: Pull-up ${fmtR(r.ohm)} an ${name(n)} zu klein`, `Bei ${de(v)} V dürfen es nicht weniger als ${fmtR(min)} sein, sonst kann ein Teilnehmer den Pegel nicht unter 0,4 V ziehen.`, src, [r.f.ref], r.f.at)
      else if (r.ohm > 20000) add('info', 'i2c-pullup', `${r.f.ref}: Pull-up ${fmtR(r.ohm)} an ${name(n)} ist hochohmig`, 'Reicht für 100 kHz an kurzen Leitungen; für 400 kHz sind 2,2–4,7 kΩ üblich.', src, [r.f.ref], r.f.at)
    }
  }

  // ---------- LEDs: Vorwiderstand und Strom ----------
  for (const p of parts) {
    if (p.kind !== 'LED' || p.nets.length < 2 || p.f.pads.length > 2) continue
    const src = 'Abschätzung I = (U − Uf) / R mit Uf ≈ 2,0 V (rot, gelb, grün klassisch) bzw. 3,0 V (blau, weiß, reingrün); genauen Uf und Maximalstrom aus dem LED-Datenblatt nehmen'
    const [a, b] = p.nets
    const series = [...resTo(a, () => true), ...resTo(b, () => true)]
    if ((isRail(a) && isGnd(b)) || (isRail(b) && isGnd(a))) { add('error', 'led-resistor', `${p.f.ref}: LED direkt zwischen ${name(a)} und ${name(b)}`, 'Ohne Vorwiderstand begrenzt nichts den Strom – die LED brennt durch.', src, [p.f.ref], p.f.at); continue }
    if (!series.length) { if (!on(a).concat(on(b)).some(x => x.part.kind === 'IC' || x.part.kind === 'Q')) add('warn', 'led-resistor', `${p.f.ref}: kein Vorwiderstand erkennbar`, 'An keinem der beiden LED-Netze hängt ein Widerstand.', src, [p.f.ref], p.f.at); continue }
    // Strom, wenn LED + Widerstand zwischen einer Schiene und Masse liegen
    for (const r of series) {
      if (!r.ohm) continue
      const mid = p.nets.find(n => r.nets.includes(n))!, ledFar = other(p, mid)[0], resFar = other(r, mid)[0]
      const vs = [volt(ledFar), volt(resFar)]
      if (vs[0] === undefined || vs[1] === undefined || vs[0] === vs[1]) continue
      const u = Math.abs(vs[0] - vs[1]), uf = /blau|blue|wei[sß]|white|uv|pink/i.test(text(p.f)) ? 3.0 : 2.0, i = (u - uf) / r.ohm * 1000
      if (i <= 0) add('warn', 'led-resistor', `${p.f.ref}: ${de(u)} V reichen für diese LED kaum`, `Bei angenommenen ${de(uf)} V Flussspannung bleibt an ${r.f.ref} nichts übrig.`, src, [p.f.ref, r.f.ref], p.f.at)
      else if (i > 25) add('warn', 'led-resistor', `${p.f.ref}: etwa ${de(i, 0)} mA über ${r.f.ref} (${fmtR(r.ohm)})`, `An ${de(u)} V fließen rund ${de(i, 0)} mA. Übliche Anzeige-LEDs vertragen 20 mA; moderne sind bei 1–5 mA hell genug.`, src, [p.f.ref, r.f.ref], p.f.at)
    }
  }

  // ---------- Adressierbare LEDs (WS2812 und Verwandte) ----------
  {
    const leds = parts.filter(p => p.kind === 'ALED')
    if (leds.length) {
      const supply = (p: Part) => p.nets.filter(n => (volt(n) ?? 0) > 0 || isRail(n))
      const vdd = new Set(leds.flatMap(supply))
      for (const n of vdd) {
        const caps = capsToGnd(n), cnt = leds.filter(l => l.nets.includes(n)).length
        if (!caps.length) add('warn', 'aled-cap', `${cnt} adressierbare LED${cnt === 1 ? '' : 's'} an ${name(n)} ohne Stützkondensator`, 'Das Datenblatt verlangt 100 nF dicht an jeder LED zwischen VDD und GND (Ausnahme: Typen mit eingebautem Kondensator). Ohne sie flackern die LEDs oder übernehmen falsche Daten.', 'Worldsemi WS2812B, „Typical Application Circuit": 100 nF (104) je LED an VDD', leds.filter(l => l.nets.includes(n)).map(l => l.f.ref).slice(0, 8), leds.find(l => l.nets.includes(n))!.f.at)
      }
      // Pegel am Dateneingang: Signalnetz der Kette, das (ggf. über einen Widerstand) an einem 3,3-V-Baustein hängt
      const vled = Math.max(0, ...[...vdd].map(n => volt(n) ?? 0))
      const sig = new Set(leds.flatMap(l => l.nets.filter(n => !isGnd(n) && !vdd.has(n))))
      const seen = new Set<string>()
      for (const n of sig) {
        const reach = [n, ...resTo(n, () => true).flatMap(r => other(r, n))]
        for (const m of reach) for (const x of on(m)) {
          if (x.part.kind !== 'IC' || seen.has(x.part.f.ref)) continue
          if (/74\w*HCT|74\w*AHCT|74LV1T|LVC1T|TXS0|TXB0|SN74|level/i.test(text(x.part.f))) continue
          const rails = x.part.nets.map(volt).filter((v): v is number => v !== undefined && v > 0)
          const vio = rails.length ? Math.min(...rails) : undefined
          if (vio === undefined || vled < 4.5 || vio >= 0.7 * vled) continue
          seen.add(x.part.f.ref)
          add('warn', 'aled-level', `${de(vio)}-V-Signal von ${x.part.f.ref} an ${de(vled, 0)}-V-LEDs`, `Die Datenleitung ${name(n)} kommt von einem Baustein an ${de(vio)} V. Die LEDs an ${de(vled, 0)} V erkennen High erst ab ${de(0.7 * vled, 2)} V. Das funktioniert oft trotzdem, ist aber außerhalb der Spezifikation und fällt bei Kälte, langen Leitungen oder anderen Chargen aus. Abhilfe: Pegelwandler (74AHCT1G125/74HCT245) oder die erste LED über eine Diode mit etwa 4,3 V versorgen.`, 'Worldsemi WS2812B, Electrical Characteristics: VIH min. = 0,7 · VDD', [x.part.f.ref, ...leds.slice(0, 3).map(l => l.f.ref)], x.pad.at)
        }
      }
    }
  }

  // ---------- Quarze: Lastkondensatoren ----------
  for (const p of parts) {
    if (p.kind !== 'XTAL') continue
    const sigs = p.nets.filter(n => !isGnd(n))
    if (sigs.length < 2 || /oscillator|TCXO|MEMS/i.test(text(p.f))) continue
    const missing = sigs.filter(n => !capsToGnd(n).length)
    if (missing.length) add('warn', 'xtal-caps', `${p.f.ref}: Lastkondensator fehlt an ${missing.map(name).join(', ')}`, 'Ein Quarz braucht an beiden Anschlüssen einen Kondensator nach GND, sonst schwingt er nicht an oder auf der falschen Frequenz. In Ordnung nur, wenn der angeschlossene Baustein die Lastkapazität eingebaut hat.', 'Quarz-Datenblatt, Lastkapazität CL: C1 = C2 = 2 · (CL − Cstreu), Cstreu etwa 3–5 pF', [p.f.ref], p.f.at)
  }

  // ---------- Spannungsregler: Kondensatoren an Ein- und Ausgang ----------
  for (const p of parts) {
    if (p.kind !== 'IC' || !/AMS1117|LM1117|LD1117|LDO|78[LM]?\d\d|AP2112|MCP170|XC62|RT9013|ME6211|HT73|TLV7|LP298|SPX3819|MIC52|LM317|NCP11|regulator/i.test(text(p.f))) continue
    const rails = p.nets.filter(n => !isGnd(n) && (isRail(n) || capsToGnd(n).length))
    const bareRails = p.nets.filter(n => !isGnd(n) && isRail(n) && !capsToGnd(n).length)
    if (rails.length && bareRails.length) add('warn', 'reg-caps', `${p.f.ref} (${p.f.value}): kein Kondensator an ${bareRails.map(name).join(', ')}`, 'Linearregler brauchen an Ein- und Ausgang einen Kondensator nach GND, sonst schwingen sie. Art und Mindestwert (oft 1–22 µF, teils mit ESR-Vorgabe) stehen im Datenblatt des Reglers.', 'Datenblatt des Reglers, Abschnitt „Application Information"/„Capacitor Selection" (z. B. AMS1117: 22 µF Tantal am Ausgang)', [p.f.ref], p.f.at)
  }

  // ---------- MOSFET-Gates: Ableitwiderstand ----------
  for (const p of parts) {
    if (p.kind !== 'Q' || p.f.pads.filter(x => x.type !== 'np_thru').length < 3 || /NPN|PNP|BC\d|2N39|2N22|MMBT|S8050|S8550|SS8/i.test(text(p.f))) continue
    const gate = p.f.pads.find(x => pinName.get(`${p.f.ref}.${x.num}`)?.toUpperCase() === 'G' || x.num.toUpperCase() === 'G') ?? p.f.pads.find(x => x.num === '1')
    if (!gate?.net || isGnd(gate.net) || isRail(gate.net)) continue
    const n = gate.net
    const reach = [n, ...resTo(n, () => true).filter(r => (r.ohm ?? 0) <= 1000).flatMap(r => other(r, n))]
    const bleed = reach.some(m => on(m).some(x => x.part.kind === 'R' && (x.part.ohm ?? 1e4) > 1000 && other(x.part, m).some(k => isGnd(k) || isRail(k) || p.nets.includes(k))))
    const driven = reach.some(m => on(m).some(x => x.part.kind === 'IC'))
    if (!bleed && driven) add('info', 'gate-bleed', `${p.f.ref}: Gate ohne Ableitwiderstand`, `Das Gate (${name(n)}) wird von einem Baustein getrieben, hat aber keinen Widerstand nach Source/GND. Während Reset und Programmieren ist der Ausgang hochohmig – das Gate schwebt und der MOSFET kann halb durchschalten. Üblich sind 10–100 kΩ.`, 'Allgemeine Auslegungsregel; Verhalten der GPIOs im Reset im Datenblatt des Mikrocontrollers (z. B. ESP32: Pins beim Start hochohmig oder mit Pull-up)', [p.f.ref], gate.at)
  }

  // ---------- Reset- und Enable-Leitungen ----------
  for (const n of pins.keys()) {
    if (!/^(N?RST|N?RESET|RESET_?N|EN|CHIP_?EN|CHIP_PU|CE|SHDN|N?SHUTDOWN)$/i.test(bare(n))) continue
    const ics = partsOn(n, 'IC')
    if (!ics.length || resTo(n, () => true).length || on(n).length > 3 && partsOn(n, 'IC').length > 1) continue
    if (on(n).some(x => x.part.kind !== 'IC' && x.part.kind !== 'C' && x.part.kind !== 'SW' && x.part.kind !== 'CONN')) continue
    add('info', 'reset-pull', `${name(n)}: kein Pull-Widerstand erkennbar`, `Die Leitung an ${ics.map(i => i.f.ref).join(', ')} hat keinen Widerstand zu einer Schiene. Viele Bausteine brauchen hier einen definierten Pegel (z. B. 10 kΩ nach VDD, oft mit 100 nF bis 1 µF nach GND); manche haben ihn eingebaut.`, 'Datenblatt des Bausteins, Beschreibung des Reset-/Enable-Pins (z. B. Espressif ESP32-WROOM: RC-Glied an EN empfohlen)', ics.map(i => i.f.ref), on(n)[0].pad.at)
  }

  // ---------- Anschlussbelegung: Schaltplansymbol gegen Datenblatt ----------
  for (const p of parts) {
    const fp = p.f.lib.split(':').pop() ?? p.f.lib
    const d = findSeed(p.f.value, p.f.props.LibRef ?? '')
    const po = pinoutFor(d, fp)
    if (!d || !po) continue
    const bad: string[] = []
    let known = 0
    po.pins.forEach((want, i) => {
      const raw = pinName.get(`${p.f.ref}.${i + 1}`)
      const got = raw === undefined ? undefined : pinRole(raw)
      if (!got || want === 'NC') return
      known++
      if (got !== (want === 'ADJ' ? 'GND' : want)) bad.push(`Pin ${i + 1}: Symbol „${raw}", Datenblatt ${want}`)
    })
    const src = `Datenblatt ${d.mpn}, Gehäuse ${po.pkgName}: Pin 1–${po.pins.length} = ${po.pins.join(', ')}`
    if (bad.length) add('error', 'pinout', `${p.f.ref} (${d.mpn}): Anschlussbelegung passt nicht zum Bauteil`, `${bad.join('; ')}. Das Schaltplansymbol verbindet die Pads anders, als das bestückte Bauteil sie belegt – die Platine funktioniert so nicht. Ein Symbol mit passender Pin-Reihenfolge wählen (z. B. Q_NMOS_GSD statt _GDS) oder das Bauteil aus der LCSC-Suche mit eigenem Symbol nehmen.`, src, [p.f.ref], p.f.at)
    else if (known >= 2) add('ok', 'pinout', `${p.f.ref} (${d.mpn}): Anschlussbelegung passt`, `Die Pin-Namen des Schaltplansymbols stimmen mit dem Datenblatt überein (${po.pkgName}).`, src, [p.f.ref], p.f.at)
  }

  // ---------- Netze mit nur einem Anschluss ----------
  {
    const lone: { n: number; pin: Pin }[] = []
    for (const [n, l] of pins) if (l.length === 1 && !isRail(n) && !isGnd(n) && !/^(NC|N\.C\.|unconnected|Net-?\(|\$)/i.test(bare(n)) && bare(n) && !/^Net[A-Z]+\d+_/i.test(bare(n))) lone.push({ n, pin: l[0] })
    if (lone.length) add('warn', 'single-pin', `${lone.length} benannte${lone.length === 1 ? 's Netz' : ' Netze'} mit nur einem Anschluss`, `${lone.slice(0, 10).map(x => `${name(x.n)} (${x.pin.part.f.ref}.${x.pin.pad.num})`).join(', ')}${lone.length > 10 ? ' …' : ''}. Ein benanntes Netz, das nirgends hinführt, ist oft ein Tippfehler im Netznamen oder eine vergessene Verbindung.`, 'Plausibilitätsprüfung der Netzliste', [...new Set(lone.map(x => x.pin.part.f.ref))], lone[0].pin.pad.at)
  }

  // ---------- ESP32: Strapping, Flash, Eingänge, ADC2, Pegel ----------
  out.push(...esp32Rules(board, volts))

  // ---------- Bauteil-Physik: MLCC-Gleichspannung, Rückspeisung, Logikpegel, Widerstandslast, Schottky, Tantal ----------
  out.push(...physicsRules(board, volts))

  // ---------- Datenblatt-Grenzwerte: Absolute-Maximum-Spannungen aus dem automatisch gelesenen Datenblatt-Auszug ----------
  out.push(...datasheetFindings(board, volts))

  // ---------- Spannungen: was hergeleitet wurde (zum Nachprüfen) ----------
  {
    const derived = [...volts].filter(([, x]) => x.derived)
    if (derived.length) add('info', 'voltages', `Spannung an ${derived.length} Netz${derived.length === 1 ? '' : 'en'} hergeleitet`,
      derived.slice(0, 14).map(([n, x]) => `${name(n)} ≈ ${(Math.round(x.v * 100) / 100).toString().replace(".", ",")} V (${x.how})`).join('; ') + (derived.length > 14 ? ' …' : '') + '. Diese Werte nutzen alle Prüfungen (Spannungsfestigkeit, Pegel, Grenzwerte). Stimmt einer nicht, das Netz eindeutig benennen (z. B. „+5V", „3V3").',
      'Herleitung aus Netznamen, USB-VBUS (5 V), Akkus (Li-Ion 4,2 V je Zelle), Reglerausgängen (Typbezeichnung), Sicherungen/Ferriten/0 Ω, Dioden (−0,3 V Schottky, −0,7 V Si) und Spannungsteilern',
      [...new Set(derived.flatMap(([, x]) => x.refs ?? []))].slice(0, 10))
  }

  const order = { error: 0, warn: 1, info: 2, ok: 3 }
  return out.sort((a, b) => order[a.severity] - order[b.severity])
}

/** Zahl der Regeln, die auf dieser Platine überhaupt etwas zu prüfen hatten – für die „ohne Befund"-Zeile. */
export const REVIEW_RULES = ['Spannungen', 'ESP32-Pinregeln', 'USB-C-Abschluss', 'I²C-Pull-ups', 'LED-Vorwiderstände', 'adressierbare LEDs', 'Quarz-Lastkondensatoren', 'Reglerkondensatoren', 'MOSFET-Gates', 'Reset/Enable', 'Anschlussbelegung', 'Netze mit einem Anschluss', 'MLCC-Kapazität unter Gleichspannung', 'Rückspeisung über Schutzdioden', 'Logikpegel zwischen Versorgungen', 'ESP32-ADC-Bereich', '0-Ω-Brücken und Widerstandslast', 'Schottky-Sperrstrom', 'Tantal an Steckereingängen']
/** Nur geprüft, wenn dem Projekt Datenblätter zugeordnet sind (Reiter „Datenblätter“) */
export const REVIEW_RULE_DATASHEET = 'Datenblatt-Grenzwerte (Absolute Maximum)'
