// Relais auf der Platine: potentialfreier Wechsler an einer 3-poligen Klemme (NO, COM, NC). Zwei Typen, je mit der Spule, die zur
// vorhandenen Schiene passt; Treiber, Freilaufdiode und Anzeige sitzen auf der Spulenseite. Nur Kleinspannung an den Kontakten –
// Netzspannung sperrt die Prüfung der Anforderungen weiterhin.
import type { BlockPart, CircuitBlock } from '../schematic/blocks'
import { R0603 } from './extras'
import { lowsideFet, NFETS } from './loads'

const R = 'Resistor_SMD:R_0603_1608Metric'
const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const lcscR = (v: number) => R0603.find(([x]) => x === v)![1]

/** Höchste Spannung am Kontakt (V DC), für die Text und Abstände gelten: Kleinspannung */
export const CONTACT_VMAX = 30
/**
 * Abstand (mm) der Kontaktseite zu allem anderen, über alle Lagen. IEC 60664-1, Kriechstrecken, Verschmutzungsgrad 2, Isolierstoffgruppe
 * III (FR-4): 1,25 mm bei 63 V, 1,5 mm bei 125 V. Funktionstrennung für Kleinspannung, keine sichere Trennung vom Netz.
 */
export const RELAY_GAP = 1.5

export interface RelayType {
  type: 'signal' | 'power'; name: string; symbol: string; footprint: string
  /** Spulenpins, Kontaktpins (COM kann doppelt geführt sein) */
  coil: [string, string]; com: string[]; no: string; nc: string
  /** höchster Kontaktstrom in A: ohmsch und induktiv, bei 24–30 V DC */
  amps: number; inductive: number
  /** Spulen: Nennspannung → Bestellnummer, LCSC, Strom in A */
  coils: { v: number; value: string; lcsc: string; amps: number }[]
  /** Lücke zwischen Spulen- und Kontaktpad im Bauteil (mm), aus dem Footprint */
  gap: number
  source: string
}
/**
 * Omron G5V-1: Datenblatt en-g5v_1 (K046), gelesen 25.12.2026. 1 A bei 24 V DC (ohmsch, UL 1 A bei 30 V DC), Goldauflage, schaltet ab 1 mA; Spule 150 mW,
 * zieht bei 80 % an, −40 … 70 °C; Prüfspannung Spule–Kontakt 1000 V AC. Anschlüsse: Spule 2/9, COM 5 und 6 (innen verbunden), Ruhekontakt 1,
 * Arbeitskontakt 10 – gleich im Symbol der Bibliothek. Stiftlage am 26.12.2026 mit S. 4 (Ansicht von unten, 2,54/7,62/5,08 mm) gegen den
 * Footprint geprüft: von oben gespiegelt, 1–2–5 in einer Reihe, 10–9–6 gegenüber – stimmt. Eine induktive Belastbarkeit nennt das Blatt nicht: Hälfte angenommen.
 * Lager JLCPCB am 25.12.2026: DC3 558, DC5 37327, DC12 6384, DC24 33514 Stück.
 */
const G5V1: RelayType = {
  type: 'signal', name: 'Omron G5V-1', symbol: 'Relay:G5V-1', footprint: 'Relay_THT:Relay_SPDT_Omron_G5V-1',
  coil: ['2', '9'], com: ['5', '6'], no: '10', nc: '1', amps: 1, inductive: 0.5, gap: 0.54,
  coils: [{ v: 3, value: 'G5V-1 DC3', lcsc: 'C397232', amps: 0.05 }, { v: 5, value: 'G5V-1 DC5', lcsc: 'C28695', amps: 0.03 }, { v: 12, value: 'G5V-1 DC12', lcsc: 'C31113', amps: 0.0125 }, { v: 24, value: 'G5V-1 DC24', lcsc: 'C28694', amps: 0.00625 }],
  source: 'Datenblatt Omron G5V-1'
}
/**
 * Songle SRD-xxVDC-SL-C: Datenblatt SRD, gelesen 25.12.2026. Form C 7 A bei 28 V DC ohmsch, 3 A induktiv; Spule 0,36 W, zieht bei 75 % an, höchstens
 * 120 %, −25 … 70 °C; Prüfspannung Spule–Kontakt 1500 V AC. Das Blatt nummeriert die Stifte nicht: Die Lage von COM (Mitte), Spule, Ruhe- und
 * Arbeitskontakt im Anschlussbild (Ansicht von unten) stimmt mit Symbol und Footprint der Bauform (Sanyou SRD Form C) und mit dem
 * EasyEDA-Bauteil zu C35449 überein; am 26.12.2026 mit den Maßen von S. 2 nachgerechnet: Kontakte 14,2 mm, Spule 2 mm hinter COM,
 * Reihen 12 mm auseinander; im gespiegelten Bild liegt der Ruhekontakt auf Pad 4, der Arbeitskontakt auf Pad 3. Lager JLCPCB am 25.12.2026: 03 4743, 05 8648, 12 91810, 24 6894 Stück.
 */
const SRD: RelayType = {
  type: 'power', name: 'Songle SRD', symbol: 'Relay:SANYOU_SRD_Form_C', footprint: 'Relay_THT:Relay_SPDT_SANYOU_SRD_Series_Form_C',
  coil: ['5', '2'], com: ['1'], no: '3', nc: '4', amps: 7, inductive: 3, gap: 3.6,
  coils: [{ v: 3, value: 'SRD-03VDC-SL-C', lcsc: 'C24585', amps: 0.12 }, { v: 5, value: 'SRD-05VDC-SL-C', lcsc: 'C35449', amps: 0.0714 }, { v: 12, value: 'SRD-12VDC-SL-C', lcsc: 'C30431', amps: 0.03 }, { v: 24, value: 'SRD-24VDC-SL-C', lcsc: 'C15840', amps: 0.015 }],
  source: 'Datenblatt Songle SRD'
}
export const RELAYS = [G5V1, SRD] as const
export const RELAY_MAX_A = SRD.amps
/** Bis 1 A das Signalrelais (Goldkontakt, schaltet auch die wenigen mA eines Tastereingangs), darüber das Leistungsrelais */
export const relayFor = (amps: number): RelayType | undefined => RELAYS.find(r => r.amps >= amps - 1e-9)

/** Schiene, an der die Spule hängt */
export type CoilRail = 'in' | '5V' | '3V3'
export interface RelayDesign { type: RelayType; coil: RelayType['coils'][number]; rail: CoilRail; /** Spannung an der Spule (V) */ lo: number; hi: number; /** Strom je Spule samt Anzeige (A) */ amps: number }
/** Fenster der Spulenspannung zur Nennspannung: Anzug 80 % kalt, warme Wicklung braucht mehr (Kupfer 0,39 %/K) – 85 % als Untergrenze; nach oben 120 % (SRD) */
const WINDOW = [0.85, 1.2] as const
/**
 * Spule zur Versorgung: am liebsten direkt am Eingang (entlastet die Regler), sonst an 5 V, sonst an 3,3 V.
 * buck5: 5 V lassen sich aus dem Eingang erzeugen oder liegen schon an.
 */
export function relayDesign(contact: number, inMin: number, inMax: number, battery: boolean, buck5: boolean): RelayDesign | undefined {
  const type = relayFor(contact); if (!type) return undefined
  const fit = (lo: number, hi: number) => type.coils.find(c => lo >= c.v * WINDOW[0] - 1e-9 && hi <= c.v * WINDOW[1] + 1e-9)
  const make = (rail: CoilRail, lo: number, hi: number): RelayDesign | undefined => { const coil = fit(lo, hi); return coil && { type, coil, rail, lo, hi, amps: Math.round((coil.amps * hi / coil.v + 0.003) * 1e4) / 1e4 } }
  return (battery ? undefined : make('in', inMin, inMax)) ?? (buck5 ? make('5V', 5, 5) : undefined) ?? make('3V3', 3.3, 3.3)
}
/** Vorwiderstand der Anzeige: rund 2 mA bei der Nennspannung der Spule */
const ledR = (v: number) => v >= 20 ? 10000 : v >= 10 ? 4700 : v >= 4.5 ? 1500 : 1000

/** Der Text nennt neben Relais noch andere Lasten (Ventile, Pumpen …), ohne dass die Relais sie schalten: Dann bleiben es Lastausgänge */
export const mixedLoads = (text: string) => /ventil|valve|pump|l[üu]fter|\bfans?\b|heiz|heater|streifen|strip|solenoid|lampe|leuchte/i.test(text) && !/relais\w*\s+(?:für|zum|zur)\s/i.test(text)
/** Relais mit Treiber: REL_IN High = angezogen. Kontakte REL_COM, REL_NO, REL_NC haben keine Verbindung zur Schaltung. */
export function relayBlock(d: RelayDesign): CircuitBlock {
  // am Eingang sieht der Schalter den Stoß der Versorgung, hinter einem Regler nicht
  const fet = d.rail === 'in' ? lowsideFet(d.hi, d.coil.amps) : NFETS.small
  const t = d.type, K = (n: string) => `K.${n}`, r = ledR(d.coil.v), small = t.type === 'signal'
  // Spulenseite links neben dem Relais, Kontakte bleiben frei (Trennabstand)
  const at = (x: number, y: number, rot: number): [number, number, number] => small ? [x, y + 2.5, rot] : [x - 2.5, y, rot]
  const part = (key: string, value: string, symbol: string, footprint: string, lcsc: string, sch: [number, number], board: [number, number, number], rot = 0): BlockPart => ({ key, symbol, value, footprint, lcsc, at: sch, ...(rot ? { rot } : {}), board })
  return {
    id: 'relay', title: `Relais ${d.coil.value} mit Treiber (Wechsler, ${de(t.amps)} A)`,
    descr: `Potentialfreier Wechsler bis ${de(t.amps)} A bei höchstens ${CONTACT_VMAX} V Gleichspannung; Spule ${d.coil.v} V über ${fet.type} (${fet.vds} V), mit Freilaufdiode und Anzeige.`,
    parts: [
      { key: 'K', symbol: t.symbol, value: d.coil.value, footprint: t.footprint, lcsc: d.coil.lcsc, at: [0, 0], board: [0, 0, 0] },
      part('Q', fet.type, fet.symbol, fet.footprint, fet.lcsc, [-14, 14], at(-9.5, 4.4, 0)),
      part('R1', '100', 'Device:R', R, 'C22775', [-24, 13], at(-13.4, 4.4, 90), 90),
      part('R2', '4k7', 'Device:R', R, 'C23162', [-20, 18], at(-15.2, 4.4, 90)),
      part('D1', '1N4148W', 'Diode:1N4148W', 'Diode_SMD:D_SOD-123', 'C81598', [-16, 0], at(-5.6, 0, 90), 90),
      part('D2', 'rot', 'Device:LED', 'LED_SMD:LED_0603_1608Metric', 'C2286', [-24, 4], at(-8.2, 0, 90), 90),
      part('R3', r % 1000 ? `${r / 1000}`.replace('.', 'k') : `${r / 1000}k`, 'Device:R', R, lcscR(r), [-24, -4], at(-10, 0, 90))
    ],
    nets: [
      { name: 'REL_IN', kind: 'port', pins: ['R1.1'], descr: 'Steuersignal (High = angezogen)' },
      { name: 'REL_GATE', kind: 'local', pins: ['R1.2', 'R2.1', 'Q.G'] },
      { name: 'GND', kind: 'power', pins: ['Q.S', 'R2.2'] },
      { name: 'V_COIL', kind: 'port', pins: [K(t.coil[0]), 'D1.K', 'R3.1'], descr: `Spulenversorgung ${d.coil.v} V` },
      { name: 'REL_COIL', kind: 'local', pins: [K(t.coil[1]), 'D1.A', 'Q.D', 'D2.K'] },
      { name: 'REL_LED', kind: 'local', pins: ['R3.2', 'D2.A'] },
      { name: 'REL_COM', kind: 'port', pins: t.com.map(K), descr: 'Mittelkontakt, potentialfrei' },
      { name: 'REL_NO', kind: 'port', pins: [K(t.no)], descr: 'Arbeitskontakt (schließt)' },
      { name: 'REL_NC', kind: 'port', pins: [K(t.nc)], descr: 'Ruhekontakt (öffnet)' }
    ],
    notes: [
      `Kontakte nur für Kleinspannung bis ${CONTACT_VMAX} V: höchstens ${de(t.amps)} A ohmsch, ${de(t.inductive)} A an Spulen und Motoren (${t.source}${small ? '; der Wert für Spulen ist angenommen' : ''}). Keine Netzspannung an diese Klemme.`,
      `Kontaktseite mit ${de(RELAY_GAP)} mm Abstand zu allem anderen, auf allen Lagen frei von fremdem Kupfer. Im Relais selbst liegen Spulen- und Kontaktstift ${de(t.gap, 2)} mm auseinander.`,
      'Schaltet der Kontakt eine Spule oder einen Motor, gehört eine Freilaufdiode direkt an diese Last.',
      '4,7 kΩ halten das Relais aus, solange der Mikrocontroller startet. Die Diode verlängert das Abfallen auf einige Millisekunden (Richtwert).'
    ]
  }
}
/** Ein Vertreter je Typ und Spule, für Auszug der Bibliothek und Test */
export const RELAY_BLOCKS = (): CircuitBlock[] => RELAYS.flatMap(type => type.coils.map(coil => relayBlock({ type, coil, rail: 'in', lo: coil.v, hi: coil.v, amps: coil.amps })))
