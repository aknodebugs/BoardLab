// Ergänzungs-Bausteine: Teilschaltungen, die der Entwurf von sich aus vorschlägt (suggest.ts) – Eingangsschutz,
// Spannungsmessung, Betriebs-LED, Taster, Signaleingang mit Schmitt-Trigger und Vorverstärker, SMA-Buchse,
// Optokoppler-Eingänge und Busschutz. Wie in blocks.ts: Pins über Namen oder Nummern der KiCad-Symbole, Werte nach den
// Datenblatt-Grundschaltungen, LCSC-Nummern nur, wo sie gegen das JLC-Sortiment der Bibliothek geprüft sind
// (online/jlc-sortiment.json, Stand 12/2026). Teile ohne geprüfte Nummer bleiben ohne – vor der Bestellung zuordnen.
import type { CircuitBlock } from '../schematic/blocks'

const R = 'Resistor_SMD:R_0603_1608Metric', R12 = 'Resistor_SMD:R_1206_3216Metric'
const C6 = 'Capacitor_SMD:C_0603_1608Metric', C8 = 'Capacitor_SMD:C_0805_2012Metric'
const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')

/** Widerstände 0603 aus dem JLC-Grundsortiment (Basic): Wert in Ω → LCSC. */
export const R0603: [number, string][] = [
  [100, 'C22775'], [220, 'C22962'], [470, 'C23179'], [820, 'C23253'], [1000, 'C21190'], [1200, 'C22765'], [1500, 'C22843'], [1800, 'C4177'],
  [2000, 'C22975'], [2200, 'C4190'], [2700, 'C13167'], [3300, 'C22978'], [3900, 'C23018'], [4700, 'C23162'], [5100, 'C23186'], [5600, 'C23189'],
  [6800, 'C23212'], [8200, 'C25981'], [10000, 'C25804'], [12000, 'C22790'], [15000, 'C22809'], [18000, 'C25810'], [20000, 'C4184'],
  [22000, 'C31850'], [27000, 'C22967'], [33000, 'C4216'], [39000, 'C23153'], [47000, 'C25819'], [56000, 'C23206'], [68000, 'C23231'],
  [82000, 'C23254'], [100000, 'C25803']
]
const ohm = (v: number) => v >= 1000 ? (v % 1000 ? `${v / 1000}`.replace('.', 'k') : `${v / 1000}k`) : `${v}`
/** Widerstand für Fließtext: „12 kΩ", „5,5 kΩ", „220 Ω". */
const kohm = (v: number) => v >= 1000 ? `${de(v / 1000, 1)} kΩ` : `${de(v, 0)} Ω`

/** Bidirektionale TVS-Dioden SMAJ…CA (400 W, SMA) aus dem JLC-Sortiment: Sperrspannung VRWM in V → Typ, LCSC. */
export const TVS_SMAJ: [number, string, string][] = [
  [5, 'SMAJ5.0CA', 'C19077524'], [6, 'SMAJ6.0CA', 'C19077526'], [6.5, 'SMAJ6.5CA', 'C19077527'], [7, 'SMAJ7.0CA', 'C19077529'],
  [10, 'SMAJ10CA', 'C19077530'], [12, 'SMAJ12CA', 'C19077532'], [13, 'SMAJ13CA', 'C19077534'], [15, 'SMAJ15CA', 'C19077536'],
  [16, 'SMAJ16CA', 'C19077537'], [18, 'SMAJ18CA', 'C19077539'], [20, 'SMAJ20CA', 'C19077540'], [24, 'SMAJ24CA', 'C19077542'],
  [26, 'SMAJ26CA', 'C19077544'], [28, 'SMAJ28CA', 'C19077546'], [30, 'SMAJ30CA', 'C19077548'], [33, 'SMAJ33CA', 'C19077549'],
  [36, 'SMAJ36CA', 'C19077551']
]
/** Kleinste Durchbruchspannung und höchste Klemmspannung (V) beim Stoßstrom 10/1000 µs je VRWM: Vishay 88390 (SMAJ, 09.01.2024),
 *  dieselbe Tabelle wie in sim/models.ts. */
const TVS_UC: Record<string, [number, number]> = {
  5: [6.4, 9.2], 6: [6.67, 10.3], 6.5: [7.22, 11.2], 7: [7.78, 12], 10: [11.1, 17], 12: [13.3, 19.9], 13: [14.4, 21.5], 15: [16.7, 24.4], 16: [17.8, 26],
  18: [20, 29.2], 20: [22.2, 32.4], 24: [26.7, 38.9], 26: [28.9, 42.1], 28: [31.1, 45.4], 30: [33.3, 48.4], 33: [36.7, 53.3], 36: [40, 58.1]
}
/**
 * PTC-Sicherungen im Gehäuse 1812, die es wirklich gibt: Haltestrom bei 23 °C (A), höchste Spannung (V), Typ, LCSC. Aus dem JLC-Katalog
 * (Momentaufnahme 25.12.2026, alle am Lager). Werte gelesen am 26.12.2026: Littelfuse 1812L (Stand 10.01.2023), S. 2 und Tabelle
 * „Temperature Rerating“; die beiden Typen mit V am Ende (1,5 A/33 V, 3 A/16 V) sind von YTL, Blatt „SMD1812 Series“ S. 2 und 3, höchstens 40 A Kurzschlussstrom. Je größer der Haltestrom, desto kleiner die Spannung: Ab 2 A endet die Reihe bei 16 V.
 */
export const PTC_1812: [hold: number, volts: number, type: string, lcsc: string][] = [
  [0.5, 15, '1812L050PR', 'C151169'], [0.5, 30, '1812L050/30PR', 'C151168'], [0.5, 60, '1812L050/60MR', 'C87383'],
  [0.75, 24, '1812L075/24DR', 'C207065'], [0.75, 33, '1812L075/33DR', 'C151170'], [1.1, 16, '1812L110/16DR', 'C142746'], [1.1, 33, '1812L110/33MR', 'C142747'],
  [1.5, 24, '1812L150/24MR', 'C142805'], [1.5, 33, '1812L150/33V', 'C49318454'], [2, 16, '1812L200/16DR', 'C439873'], [3, 16, '1812L300/16V', 'C49318466']
]
/** Reserve des PTC-Haltestroms über dem Eingangsstrom: PTCs lösen warm früher aus. */
export const PTC_MARGIN = 1.25
/** Reserve bei wärmerer Umgebung: Der Haltestrom gilt bei 23 °C und sinkt je Kelvin um etwa 0,8 % (wie in review/power.ts); 5 % bleiben übrig */
export const ptcMargin = (ambient = 40): number => Math.max(PTC_MARGIN, 1.05 / Math.max(0.2, 1 - 0.008 * Math.max(0, ambient - 23)))
/** Nennströme träger Schmelzsicherungen 5 × 20 mm (A) – für den Hinweis, wenn keine PTC mehr passt. */
const FUSE_A = [3.15, 4, 5, 6.3, 8, 10, 12.5, 16, 20]

/**
 * TVS mit der kleinsten Sperrspannung, die über der höchsten Betriebsspannung liegt (sonst leitet sie im Betrieb).
 * vbr: ab hier leitet sie (kleinste Durchbruchspannung), vc: höchste Klemmspannung beim vollen Spitzenstrom (beide aus dem
 * SMAJ-Datenblatt) – bis vc steigt die Spannung hinter ihr bei einer harten Störung.
 */
export function pickTvs(vMax: number): { vrwm: number; type: string; lcsc: string; vbr: number; vc: number } | undefined {
  const t = TVS_SMAJ.find(([v]) => v >= vMax)
  return t && { vrwm: t[0], type: t[1], lcsc: t[2], vbr: TVS_UC[t[0]][0], vc: TVS_UC[t[0]][1] }
}
/** Höchste Spannung (V), die Bauteile hinter der Klemme kurzzeitig sehen: Klemmspannung der passenden TVS. Gilt auch, wenn keine bestückt ist – sie lässt sich dann nachrüsten. */
export const surgeVolts = (vMax: number): number => pickTvs(vMax)?.vc ?? vMax * 1.62
/**
 * PTC: Haltestrom mindestens 1,25 × Eingangsstrom (PTCs lösen warm früher aus), Spannungsfestigkeit mindestens vMax.
 * undefined, wenn es im Gehäuse 1812 keine solche gibt – eine kleinere PTC löste schon im Betrieb aus, eine mit zu kleiner Spannung kann brennen.
 */
export function pickPtc(vMax: number, amps: number, ambient?: number): { hold: number; volts: number; type: string; lcsc: string } | undefined {
  const p = PTC_1812.find(([h, v]) => h >= amps * ptcMargin(ambient) && v >= vMax)
  return p && { hold: p[0], volts: p[1], type: p[2], lcsc: p[3] }
}
/** Größter Haltestrom (A) einer 1812-PTC für diese Spannung; 0 = keine. */
export const ptcMax = (vMax: number): number => Math.max(0, ...PTC_1812.filter(([, v]) => v >= vMax).map(([h]) => h))
/** Träge Schmelzsicherung für einen Eingangsstrom, wenn keine PTC passt: nächster Nennstrom ab 1,25 × Strom. */
export function pickFuse(amps: number): number | undefined {
  return FUSE_A.find(a => a >= amps * PTC_MARGIN)
}

/**
 * Eingangsschutz: rückstellende PTC-Sicherung in der Plusleitung, danach eine bidirektionale TVS gegen Masse.
 * Zwischen Klemme (VIN_EXT) und Verpolschutz (VIN_RAW). Bidirektional, damit die TVS bei Verpolung nicht schon ab 0,7 V
 * leitet; die Sicherung sitzt davor, damit eine durchlegierte TVS sie auslöst statt die Leitung zu verbrennen.
 * Passt keine PTC (Eingangsstrom zu groß für diese Spannung), bleibt sie weg: Dann gibt es kein VIN_EXT, die TVS sitzt direkt an
 * VIN_RAW, und die Klemme muss ebenfalls auf VIN_RAW gehen (plan.ts benennt sie um). Die Sicherung gehört dann als
 * Schmelzsicherung in einen Halter.
 */
/** Nur die TVS-Diode an der Klemme: gehört zu jedem Gleichspannungseingang – alle Teile dahinter sind auf ihre Klemmspannung ausgelegt. */
export function tvsBlock(vMax: number): CircuitBlock {
  const b = protectBlock(vMax, 1e3), d = b.parts[0].value
  return { ...b, id: 'tvs', title: `Überspannungsschutz (TVS ${d})`, descr: `Bidirektionale TVS-Diode ${d} an der Versorgungsklemme (400 W).`, notes: b.notes.filter(n => !/^Keine PTC/.test(n)) }
}
export function protectBlock(vMax: number, amps: number, ambient?: number): CircuitBlock {
  // über 36 V gibt es keine passende – dann die größte (plan.ts meldet das als Sperre)
  const tvs = pickTvs(vMax) ?? pickTvs(TVS_SMAJ[TVS_SMAJ.length - 1][0])!
  const ptc = pickPtc(vMax, amps, ambient)
  if (!ptc) {
    const fuse = pickFuse(amps)
    return {
      id: 'protect', title: `Eingangsschutz (TVS ${tvs.type}, ohne PTC)`,
      descr: `Bidirektionale TVS-Diode ${tvs.type} (${de(tvs.vrwm)} V Sperrspannung, 400 W) am Versorgungseingang. Keine PTC: Für ${de(amps, 2)} A Eingangsstrom gibt es im 1812-Gehäuse keine passende – eine Schmelzsicherung im Halter vorsehen.`,
      parts: [
        { key: 'D', symbol: `Diode:${tvs.type}`, value: tvs.type, footprint: 'Diode_SMD:D_SMA', lcsc: tvs.lcsc, at: [6, 4], rot: 90, board: [0, 0, 90] }
      ],
      nets: [
        { name: 'VIN_RAW', kind: 'port', pins: ['D.A1'], descr: 'von der Klemme, weiter zum Verpolschutz' },
        { name: 'GND', kind: 'power', pins: ['D.A2'] }
      ],
      notes: [
        `TVS ${tvs.type}: leitet ab etwa ${de(tvs.vbr)} V, beim vollen Spitzenstrom klemmt sie bei rund ${de(tvs.vc, 0)} V – sie fängt kurze Spitzen (Schalten, ESD, Kabelreflexionen), keine dauerhafte Überspannung.`,
        `Keine PTC: ${de(amps, 2)} A Eingangsstrom bräuchten mindestens ${de(amps * ptcMargin(ambient), 2)} A Haltestrom, im 1812-Gehäuse gibt es für ${de(vMax)} V höchstens ${de(ptcMax(vMax))} A. Eine Schmelzsicherung im Halter in die Zuleitung setzen${fuse ? ` (z. B. ${de(fuse, 2)} A träge, 5 × 20 mm)` : ''} – sonst verbrennt bei einer durchlegierten TVS die Leitung.`,
        'TVS dicht an die Klemme, kurze breite Masseverbindung zur Massefläche.'
      ]
    }
  }
  return {
    id: 'protect', title: `Eingangsschutz (PTC ${de(ptc.hold, 2)} A, TVS ${tvs.type})`,
    descr: `Rückstellende Sicherung ${de(ptc.hold, 2)} A Haltestrom und bidirektionale TVS-Diode ${tvs.type} (${de(tvs.vrwm)} V Sperrspannung, 400 W) am Versorgungseingang.`,
    parts: [
      { key: 'F', symbol: 'Device:Polyfuse', value: `PTC ${de(ptc.hold, 2)}A/${ptc.volts}V`, footprint: 'Fuse:Fuse_1812_4532Metric', lcsc: ptc.lcsc, at: [0, 0], rot: 90, board: [0, 0, 90] },
      { key: 'D', symbol: `Diode:${tvs.type}`, value: tvs.type, footprint: 'Diode_SMD:D_SMA', lcsc: tvs.lcsc, at: [6, 4], rot: 90, board: [4.5, 0, 90] }
    ],
    nets: [
      { name: 'VIN_EXT', kind: 'port', pins: ['F.1'], descr: 'von der Klemme' },
      { name: 'VIN_RAW', kind: 'port', pins: ['F.2', 'D.A1'], descr: 'geschützt, weiter zum Verpolschutz' },
      { name: 'GND', kind: 'power', pins: ['D.A2'] }
    ],
    notes: [
      `TVS ${tvs.type}: leitet ab etwa ${de(tvs.vbr)} V, beim vollen Spitzenstrom klemmt sie bei rund ${de(tvs.vc, 0)} V – sie fängt kurze Spitzen (Schalten, ESD, Kabelreflexionen), keine dauerhafte Überspannung.`,
      `PTC: Haltestrom ${de(ptc.hold, 2)} A, Spannungsfestigkeit mindestens ${ptc.volts} V. Vorgesehen ist ${ptc.type} (${ptc.lcsc}). In warmer Umgebung sinkt der Haltestrom (bei 60 °C auf rund 66 bis 75 %, Littelfuse 1812L).`,
      'TVS und Sicherung dicht an die Klemme, kurze breite Masseverbindung der TVS zur Massefläche.'
    ]
  }
}

/** Widerstand R2 für einen Teiler 100 kΩ / R2, der bei vFull höchstens vAdc am ADC liefert. */
export function pickDivider(vFull: number, vAdc = 2.5): { r1: number; r2: number; lcsc: string; ratio: number } {
  const r1 = 100000, max = r1 * vAdc / Math.max(0.1, vFull - vAdc)
  const opts = R0603.filter(([v]) => v >= 1000 && v <= max)
  const [r2, lcsc] = opts.length ? opts[opts.length - 1] : R0603.find(([v]) => v === 1000)!
  return { r1, r2, lcsc, ratio: r2 / (r1 + r2) }
}
/**
 * Eingangsspannung am ADC: Teiler 100 kΩ / R2 und 100 nF. vMax = höchste Spannung am gemessenen Netz.
 * adc: Analogeingang eines anderen Controllers als des ESP32-S3 – höchste Spannung am Pin (vAdc), Name und Messbereich als Text.
 */
export function vsenseBlock(vMax: number, adc?: { vAdc: number; name: string; range: string }): CircuitBlock {
  const vFull = vMax * 1.15, d = pickDivider(vFull, adc?.vAdc ?? 2.5)
  return {
    id: 'vsense', title: 'Spannungsmessung (Teiler an einen ADC-Eingang)',
    descr: `Spannungsteiler 100 kΩ / ${ohm(d.r2)}Ω mit 100 nF: ${de(vMax)} V am Eingang ergeben ${de(vMax * d.ratio, 2)} V am ADC.`,
    parts: [
      { key: 'R1', symbol: 'Device:R', value: '100k', footprint: R, lcsc: 'C25803', at: [0, 0], board: [0, 0, 90] },
      { key: 'R2', symbol: 'Device:R', value: ohm(d.r2), footprint: R, lcsc: d.lcsc, at: [0, 5], board: [1.8, 0, 90] },
      { key: 'C', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [4, 5], board: [3.6, 0, 90] }
    ],
    nets: [
      { name: 'VMEAS', kind: 'power', pins: ['R1.1'], descr: 'gemessene Spannung' },
      { name: 'SENSE', kind: 'port', pins: ['R1.2', 'R2.1', 'C.1'], descr: adc ? 'zum Analogeingang' : 'zum ADC-Pin (ADC1)' },
      { name: 'GND', kind: 'power', pins: ['R2.2', 'C.2'] }
    ],
    notes: [
      adc ? `Teilerverhältnis ${de(d.ratio, 4)}: Spannung = ADC-Wert × ${de(1 / d.ratio, 2)}. Bis ${de(vFull)} V bleibt der Pin unter ${de(adc.vAdc)} V (${adc.name}: ${adc.range}).`
        : `Teilerverhältnis ${de(d.ratio, 4)}: Spannung = ADC-Wert × ${de(1 / d.ratio, 2)}. Bis ${de(vFull)} V bleibt der ADC unter 2,5 V (ESP32-S3 mit 12 dB Dämpfung misst bis rund 3,1 V).`,
      `Ruhestrom des Teilers ${de(vMax / (d.r1 + d.r2) * 1e6, 0)} µA – im Akkubetrieb merklich, bei Bedarf über einen MOSFET abschaltbar machen.`,
      adc ? `Der Analogeingang des ${adc.name} ist ohne Abgleich nur einige Prozent genau – für genaue Werte einmal gegen ein Messgerät abgleichen.`
        : 'Der ADC des ESP32-S3 ist ohne Abgleich auf etwa ±2–5 % genau; die Firmware sollte die Werkskalibrierung (esp_adc_cal) nutzen.'
    ]
  }
}

/** Betriebs-LED an +3V3: rot, 1 kΩ (≈ 1,3 mA). */
export function pwrledBlock(): CircuitBlock {
  return {
    id: 'pwrled', title: 'Betriebs-LED (+3V3)', descr: 'Rote LED mit 1 kΩ an der 3,3-V-Schiene – zeigt, dass die Versorgung steht.',
    parts: [
      { key: 'R', symbol: 'Device:R', value: '1k', footprint: R, lcsc: 'C21190', at: [0, 0], board: [0, 0, 0] },
      { key: 'D', symbol: 'Device:LED', value: 'rot', footprint: 'LED_SMD:LED_0603_1608Metric', lcsc: 'C2286', at: [6, 0], board: [3.2, 0, 0] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['R.1'] },
      { name: 'PWR_LED', kind: 'local', pins: ['R.2', 'D.A'] },
      { name: 'GND', kind: 'power', pins: ['D.K'] }
    ],
    notes: ['Zieht dauerhaft rund 1,3 mA – im Akkubetrieb weglassen oder über einen GPIO schalten.']
  }
}

/** Taster gegen Masse mit 10 kΩ Pull-up und 100 nF (Entprellung ≈ 1 ms). */
export function buttonBlock(word = ''): CircuitBlock {
  return {
    id: 'button', title: 'Taster (Bedienung)', descr: 'Taster gegen Masse, 10 kΩ nach 3,3 V und 100 nF zum Entprellen; gedrückt = Low.',
    parts: [
      { key: 'SW', symbol: 'Switch:SW_Push', value: word ? `Taster ${word}` : 'Taster', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [0, 0], board: [0, 0, 0] },
      { key: 'R', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-6, -4], rot: 90, board: [-3.6, 0, 90] },
      { key: 'C', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [6, 4], board: [3.6, 0, 90] }
    ],
    nets: [
      { name: 'BTN', kind: 'port', pins: ['SW.1', 'R.2', 'C.1'], descr: 'zum GPIO, gedrückt = Low' },
      { name: '+3V3', kind: 'power', pins: ['R.1'] },
      { name: 'GND', kind: 'power', pins: ['SW.2', 'C.2'] }
    ],
    notes: ['10 kΩ × 100 nF = 1 ms: entprellt grob in Hardware, die Firmware sollte zusätzlich 20–50 ms abwarten.']
  }
}

/**
 * Schaltschwellen des 74LVC1G14 an 3,3 V in V, je [kleinster, größter Wert] über die Exemplarstreuung. TI (SN74LVC1G14)
 * nennt sie für 3,0 V (VT+ 1,5–1,87 V, VT− 0,84–1,14 V) und 4,5 V (VT+ 2,16–2,74 V, VT− 1,41–1,79 V); dazwischen linear
 * auf 3,3 V übertragen. Die Mitte des Fensters liegt bei rund 1,47 V – nicht bei VCC/2 –, die Hysterese bei 0,6–0,9 V.
 */
export const LVC1G14_3V3 = { up: [1.63, 2.04], down: [0.95, 1.27] } as const
/** Eingangsnetz des Signaleingangs (Ω, F): Vorspannung rTop nach 3,3 V / rBot nach Masse, rSer als Schutz in Reihe, c koppelt. */
const SIG = { rTop: 12000, rBot: 10000, rSer: 1000, c: 1e-6 }
const lcscR = (v: number) => R0603.find(([x]) => x === v)![1]

/**
 * Empfindlichkeit des Signaleingangs: kleinste Spitze-Spitze-Spannung an SIG_IN (bzw. am Eingang des Vorverstärkers mit
 * Verstärkung gain), bei der der Schmitt-Trigger sicher beide Schwellen kreuzt. Vom Signal kommt nur der Anteil ratio
 * am Pin an (rSer gegen den Innenwiderstand des Vorspannungsteilers). typ: Schwellen aus der Mitte der Streubereiche,
 * worst: ungünstigstes Exemplar, stated: worst aufgerundet (0,5 V bzw. 0,05 V) – diese Zahl steht in den Texten.
 */
export function signalSensitivity(gain = 1) {
  const bias = 3.3 * SIG.rBot / (SIG.rTop + SIG.rBot), rth = SIG.rTop * SIG.rBot / (SIG.rTop + SIG.rBot)
  const ratio = rth / (rth + SIG.rSer), rin = rth + SIG.rSer
  const { up, down } = LVC1G14_3V3
  const need = (u: number, d: number) => 2 * Math.max(u - bias, bias - d) / ratio / gain
  const typ = need((up[0] + up[1]) / 2, (down[0] + down[1]) / 2), worst = need(up[1], down[0])
  const step = worst >= 1 ? 0.5 : worst >= 0.1 ? 0.05 : 0.005
  return {
    bias, ratio, rin, typ, worst, stated: Math.ceil(worst / step - 1e-9) * step,
    hyst: (up[0] + up[1]) / 2 - (down[0] + down[1]) / 2, fLow: 1 / (2 * Math.PI * rin * SIG.c)
  }
}

/**
 * Signaleingang für Frequenz- und Impulsmessung: Koppelkondensator, Vorspannung 12 kΩ/10 kΩ auf die Mitte des
 * Schaltfensters (1,5 V), 1 kΩ und BAV99 als Klemmschutz, Schmitt-Trigger 74LVC1G14 – liefert ein sauberes Rechteck für
 * den Impulszähler (PCNT) des ESP32-S3.
 */
export function signalBlock(): CircuitBlock {
  const s = signalSensitivity(), { up, down } = LVC1G14_3V3
  return {
    id: 'signal', title: 'Signaleingang mit Schmitt-Trigger (74LVC1G14)',
    descr: `Wechselspannungsgekoppelter Eingang mit Vorspannung ${de(s.bias, 2)} V (Mitte des Schaltfensters), Klemmdioden und Schmitt-Trigger: macht aus Sinus, Dreieck oder verrauschten Impulsen ab etwa ${de(s.stated, 2)} V Spitze-Spitze ein sauberes 3,3-V-Rechteck.`,
    parts: [
      { key: 'C1', symbol: 'Device:C', value: '1µF', footprint: C6, lcsc: 'C15849', at: [0, 0], rot: 90, board: [0, 0, 0] },
      { key: 'R1', symbol: 'Device:R', value: ohm(SIG.rSer), footprint: R, lcsc: lcscR(SIG.rSer), at: [5, 0], rot: 90, board: [2.6, 0, 0] },
      { key: 'R2', symbol: 'Device:R', value: ohm(SIG.rTop), footprint: R, lcsc: lcscR(SIG.rTop), at: [9, -4], board: [5, -2.2, 90] },
      { key: 'R3', symbol: 'Device:R', value: ohm(SIG.rBot), footprint: R, lcsc: lcscR(SIG.rBot), at: [9, 4], board: [5, 2.2, 90] },
      { key: 'D', symbol: 'Diode:BAV99', value: 'BAV99', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C2500', at: [13, 4], board: [7.4, 0, 90] },
      // C7835 = SN74LVC1G14DBVR (TI, SOT-23-5, Pinfolge wie das Symbol; die Schaltschwellen oben stammen aus seinem Datenblatt):
      // Extended-Teil, nicht im JLC-Sortiment. Keine SC-70-Variante (DCK/GW) nehmen – sie passt nicht auf den SOT-23-5-Footprint.
      { key: 'U', symbol: '74xGxx:74LVC1G14', value: '74LVC1G14', footprint: 'Package_TO_SOT_SMD:SOT-23-5', lcsc: 'C7835', at: [20, 0], board: [11, 0, 0] },
      { key: 'C2', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [26, 4], board: [11, -3, 0] }
    ],
    nets: [
      { name: 'SIG_IN', kind: 'port', pins: ['C1.1'], descr: 'Messsignal (bis ±10 V Spitze)' },
      { name: 'SIG_C', kind: 'local', pins: ['C1.2', 'R1.1'] },
      { name: 'SIG_B', kind: 'local', pins: ['R1.2', 'R2.2', 'R3.1', 'D.3', 'U.2'] },
      { name: '+3V3', kind: 'power', pins: ['R2.1', 'D.2', 'U.VCC', 'C2.1'] },
      { name: 'GND', kind: 'power', pins: ['R3.2', 'D.1', 'U.GND', 'C2.2'] },
      { name: 'FREQ_IN', kind: 'port', pins: ['U.4'], descr: 'Rechteck 3,3 V zum Zähleingang (invertiert)' }
    ],
    notes: [
      `Empfindlichkeit ohne Vorverstärker: ab etwa ${de(s.stated, 2)} V Spitze-Spitze sicher (typisch reichen ${de(s.typ, 1)} V, das ungünstigste Exemplar braucht ${de(s.worst, 1)} V). Schaltschwellen des 74LVC1G14 bei 3,3 V: steigend ${de(up[0], 2)}–${de(up[1], 2)} V, fallend ${de(down[0], 2)}–${de(down[1], 2)} V; die Vorspannung ${kohm(SIG.rTop)}/${kohm(SIG.rBot)} legt ${de(s.bias, 2)} V in die Mitte dieses Fensters. Am Pin kommen ${de(s.ratio * 100, 0)} % des Signals an (${kohm(SIG.rSer)} gegen ${kohm(s.rin - SIG.rSer)}).`,
      `Untere Grenzfrequenz rund ${de(s.fLow, 0)} Hz (1 µF an ${de(s.rin / 1000, 1)} kΩ); für langsame Impulse (Drehzahl, Zählerimpulse) C1 durch 0 Ω ersetzen und die Vorspannung weglassen.`,
      'Der Impulszähler (PCNT) des ESP32-S3 tastet mit 80 MHz ab – sicher zählbar sind Signale bis rund 20 MHz; darüber einen Vorteiler einplanen.',
      'Schutz: 1 kΩ und BAV99 begrenzen auf die Versorgung; Dauerpegel über ±10 V überlasten den 1-kΩ-Widerstand (0603, 0,1 W).'
    ]
  }
}

/**
 * Vorverstärker (Ω, F): Basisteiler r2 (nach 3,3 V) / r3, Eingangsschutz rIn, Kollektor rc, Gegenkopplung re, überbrückt
 * reDc mit cE; cIn koppelt ein. Die Bauteilwerte im Baustein (C1 1µF, C2 10µF) müssen dazu passen.
 */
const AMP = { r2: 15000, r3: 8200, rIn: 220, rc: 820, re: 47, reDc: 220, cIn: 1e-6, cE: 10e-6 }

/** Komplexe Zahl [Re, Im] – nur für den Frequenzgang des Vorverstärkers. */
type Cx = [number, number]
const cAdd = (a: Cx, b: Cx): Cx => [a[0] + b[0], a[1] + b[1]]
const cMul = (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
const cDiv = (a: Cx, b: Cx): Cx => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d] }
const cPar = (a: Cx, b: Cx) => cDiv(cMul(a, b), cAdd(a, b))
const cAbs = (a: Cx) => Math.hypot(a[0], a[1])
/** Auf zwei gültige Ziffern runden (304 → 300, 24,7 → 25) – für Frequenzangaben im Text. */
const sig2 = (v: number) => { const p = 10 ** (Math.floor(Math.log10(v)) - 1); return Math.round(v / p) * p }

/**
 * Arbeitspunkt und Verstärkung des Vorverstärkers (β = 100, UBE 0,65 V). loaded: von SIG_IN bis AMP_OUT, belastet mit
 * dem Eingang des Signaleingangs (rLoad) und nach dem Teiler aus rIn und dem Eingangswiderstand der Basis – damit rechnen
 * die Texte; unloaded nur zum Vergleich.
 * fLow: untere Grenzfrequenz (−3 dB) der ganzen Kette SIG_IN → Schmitt-Trigger, aus dem Kleinsignalmodell mit allen drei
 * Kondensatoren gerechnet: Einkopplung cIn, Emitter-Überbrückung cE (bestimmt sie fast allein) und der Koppelkondensator
 * cLoad des Signaleingangs vor rLoad. fLowStated: auf zwei Ziffern gerundet – diese Zahl steht in den Texten.
 */
export function preampGain(rLoad = signalSensitivity().rin, cLoad = SIG.c) {
  const beta = 100, vb = 3.3 * AMP.r3 / (AMP.r2 + AMP.r3), rb = AMP.r2 * AMP.r3 / (AMP.r2 + AMP.r3)
  const ie = (vb - 0.65) / (AMP.re + AMP.reDc + rb / (beta + 1)), ic = ie * beta / (beta + 1), rE = 0.026 / ic
  const rBase = 1 / (1 / rb + 1 / ((beta + 1) * (rE + AMP.re))), rcl = AMP.rc * rLoad / (AMP.rc + rLoad)
  const unloaded = AMP.rc / (rE + AMP.re), loaded = rcl / (rE + AMP.re) * rBase / (rBase + AMP.rIn)
  // Frequenzgang |vLoad / vSIG_IN| bei f (Quelle niederohmig): Basisknoten, Emitterzweig, Kollektor mit Koppel-C und Last
  const zC = (c: number, f: number): Cx => [0, -1 / (2 * Math.PI * f * c)]
  const h = (f: number) => {
    const ze = cAdd([AMP.re, 0], cPar([AMP.reDc, 0], zC(AMP.cE, f))), zEm = cAdd([rE, 0], ze)
    const zNode = cPar([rb, 0], cMul([beta + 1, 0], zEm))
    const vB = cDiv(zNode, cAdd(zNode, cAdd([AMP.rIn, 0], zC(AMP.cIn, f))))
    const out = cAdd(zC(cLoad, f), [rLoad, 0]), vC = cMul(cDiv(vB, zEm), cMul([beta / (beta + 1), 0], cPar([AMP.rc, 0], out)))
    return cAbs(cDiv(cMul(vC, [rLoad, 0]), out))
  }
  // Grenzfrequenz per Bisektion (der Betrag steigt mit f monoton bis zum Durchlassbereich)
  const mid = h(1e9), target = mid / Math.SQRT2
  let lo = 0.1, hi = 1e6
  for (let i = 0; i < 80; i++) { const m = Math.sqrt(lo * hi); if (h(m) < target) lo = m; else hi = m }
  const fLow = Math.sqrt(lo * hi)
  return { vb, ic, vc: 3.3 - ic * AMP.rc, rE, rin: rBase + AMP.rIn, unloaded, loaded, dB: 20 * Math.log10(loaded), fLow, fLowStated: sig2(fLow) }
}

/**
 * Vorverstärker vor dem Signaleingang: Emitterschaltung mit MMBT3904, Gegenkopplung 47 Ω, am Signaleingang rund 11-fach
 * (≈ 20 dB; unbelastet × 13) bis einige MHz. Arbeitspunkt: UB ≈ 1,17 V, IC ≈ 1,6 mA, UC ≈ 2 V (bei β = 100);
 * Eingangswiderstand rund 3 kΩ.
 */
export function preampBlock(): CircuitBlock {
  const g = preampGain(), s = signalSensitivity(g.loaded)
  return {
    // „≈ 20 dB": gerechnet 20,6 dB (× 10,7) – auf glatte Dezibel gerundet wie in den Vorschlägen (suggest.ts)
    id: 'preamp', title: 'Vorverstärker (MMBT3904, ≈ 20 dB)',
    descr: `Emitterschaltung mit Gegenkopplung: verstärkt kleine Signale rund ${de(g.loaded, 0)}-fach, damit der Schmitt-Trigger schon ab etwa ${de(s.stated, 2)} V Spitze-Spitze sauber schaltet.`,
    parts: [
      { key: 'C1', symbol: 'Device:C', value: '1µF', footprint: C6, lcsc: 'C15849', at: [0, 0], rot: 90, board: [0, 0, 0] },
      { key: 'R1', symbol: 'Device:R', value: ohm(AMP.rIn), footprint: R, lcsc: lcscR(AMP.rIn), at: [5, 0], rot: 90, board: [2.6, 0, 0] },
      { key: 'R2', symbol: 'Device:R', value: ohm(AMP.r2), footprint: R, lcsc: lcscR(AMP.r2), at: [9, -5], board: [5, -2.2, 90] },
      { key: 'R3', symbol: 'Device:R', value: ohm(AMP.r3), footprint: R, lcsc: lcscR(AMP.r3), at: [9, 5], board: [5, 2.2, 90] },
      { key: 'D', symbol: 'Diode:BAV99', value: 'BAV99', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C2500', at: [13, 5], board: [7.4, 3.6, 90] },   // 3,6 statt 2,4: sonst liegt ein Pad der BAV99 auf dem Basis-/Emitter-Pad des Transistors
      { key: 'Q', symbol: 'Transistor_BJT:MMBT3904', value: 'MMBT3904', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C20526', at: [18, 0], board: [9.5, 0, 0] },
      { key: 'R4', symbol: 'Device:R', value: ohm(AMP.rc), footprint: R, lcsc: lcscR(AMP.rc), at: [21, -6], board: [12, -2.2, 90] },
      // 47 Ω steht nicht in R0603 (dort ab 100 Ω) – LCSC-Nummer wie bisher von Hand
      { key: 'R5', symbol: 'Device:R', value: ohm(AMP.re), footprint: R, lcsc: 'C23182', at: [21, 5], board: [12, 2.2, 90] },
      { key: 'R6', symbol: 'Device:R', value: ohm(AMP.reDc), footprint: R, lcsc: lcscR(AMP.reDc), at: [21, 10], board: [14, 2.2, 90] },
      { key: 'C2', symbol: 'Device:C', value: '10µF', footprint: C8, lcsc: 'C15850', at: [25, 10], board: [16.2, 2.2, 90] },
      { key: 'C3', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [26, -6], board: [14, -2.2, 90] }
    ],
    nets: [
      { name: 'SIG_IN', kind: 'port', pins: ['C1.1'], descr: 'kleines Messsignal (bis ±5 V Spitze)' },
      { name: 'AMP_C', kind: 'local', pins: ['C1.2', 'R1.1'] },
      { name: 'AMP_B', kind: 'local', pins: ['R1.2', 'R2.2', 'R3.1', 'D.3', 'Q.B'] },
      { name: 'AMP_OUT', kind: 'port', pins: ['Q.C', 'R4.2'], descr: 'verstärkt, zum Schmitt-Trigger' },
      { name: 'AMP_E1', kind: 'local', pins: ['Q.E', 'R5.1'] },
      { name: 'AMP_E2', kind: 'local', pins: ['R5.2', 'R6.1', 'C2.1'] },
      { name: '+3V3', kind: 'power', pins: ['R2.1', 'R4.1', 'D.2', 'C3.1'] },
      { name: 'GND', kind: 'power', pins: ['R3.2', 'R6.2', 'C2.2', 'D.1', 'C3.2'] }
    ],
    notes: [
      `Verstärkung unbelastet ≈ ${ohm(AMP.rc)} Ω / (${de(g.rE, 0)} Ω + ${ohm(AMP.re)} Ω) ≈ ${de(g.unloaded, 0)}; belastet mit dem Signaleingang (${de(signalSensitivity().rin / 1000, 1)} kΩ parallel zu ${ohm(AMP.rc)} Ω) und nach den ${ohm(AMP.rIn)} Ω am Eingang rund ${de(g.loaded, 0)} (≈ 20 dB). Die ${ohm(AMP.re)} Ω Gegenkopplung halten sie über die Streuung des β stabil.`,
      `Empfindlichkeit mit Vorverstärker: ab etwa ${de(s.stated, 2)} V Spitze-Spitze sicher (typisch reichen ${de(s.typ, 2)} V, das ungünstigste Exemplar des Schmitt-Triggers braucht ${de(s.worst, 2)} V).`,
      `Durchlassbereich etwa ${de(g.fLowStated, 0)} Hz bis einige MHz (${de(AMP.cE * 1e6, 1)} µF am Emitter unten, Miller-Kapazität mit ${ohm(AMP.rIn)} Ω oben) – für HF darüber ein MMIC-Verstärker.`,
      'Eingang bis ±5 V Spitze: 220 Ω und BAV99 begrenzen; größere Signale ohne Vorverstärker direkt an den Signaleingang.',
      'Kurze Leitungen am Basisknoten, 100 nF dicht an R4 – sonst schwingt die Stufe.'
    ]
  }
}

/** SMA-Buchse (senkrecht, THT) für den Signaleingang. */
export function smaBlock(net = 'SIG_IN'): CircuitBlock {
  return {
    id: 'sma', title: 'SMA-Buchse (Signaleingang)', descr: 'Koaxbuchse SMA, senkrecht, Mittelkontakt auf das Messsignal, Schirm auf Masse.',
    parts: [
      // ohne LCSC: Steckverbinder sind nicht im JLC-Sortiment der Bibliothek – Handbestückung oder Typ bei JLC zuordnen
      { key: 'J', symbol: 'Connector:Conn_Coaxial', value: 'SMA', footprint: 'Connector_Coaxial:SMA_Amphenol_132134_Vertical', at: [0, 0], board: [0, 0, 0] }
    ],
    nets: [
      { name: net, kind: 'port', pins: ['J.In'] },
      { name: 'GND', kind: 'power', pins: ['J.Ext'] }
    ],
    notes: ['Schirmanschlüsse mit mehreren Vias auf die Massefläche; die Leitung zum Eingang kurz halten.']
  }
}

/**
 * Eingang für 24-V- bzw. 12-V-Signale über Optokoppler LTV-817S (Schalter, Sensoren, SPS-Ausgänge). Vorwiderstand 4,7 kΩ
 * (12 V: 2 kΩ, je 1206), 1 kΩ parallel zur LED als Schwelle (aus unter etwa 5,7 V bzw. 3 V), 1N4148W gegen Verpolung,
 * Ausgang mit 10 kΩ nach 3,3 V: aktiv = Low.
 * LTV-817S: Lite-On DS70-2012-0050 Rev. B (12/2013), gelesen 25.12.2026 – 1 Anode, 2 Kathode, 3 Emitter, 4 Kollektor; höchstens 50 mA, 6 V rückwärts, 35 V.
 * 5 V (nur trockene Kontakte): 680 Ω und 4,7 kΩ, damit auch 3,3 V rund 3 mA durch die LED treiben.
 */
export function inputBlock(volts: 5 | 12 | 24, dry = false): CircuitBlock {
  const b = inputBase(volts)
  // Trockener Kontakt: Speisung und Bezug kommen von der Platine – die Trennung entfällt damit, und der Baustein sagt es
  return dry ? {
    ...b, title: `Eingang für trockenen Kontakt (Optokoppler LTV-817S, ${volts} V)`, descr: `Schalter, Endschalter oder Reedkontakt zwischen Speisung und Eingang; der Optokoppler schützt den Controller vor Störungen der Leitung, trennt aber nicht – aktiv = Low.`,
    nets: b.nets.flatMap(n => n.name === 'GND' ? [{ ...n, pins: [...n.pins, ...b.nets.find(q => q.name === 'DI_COM')!.pins] }] : n.name === 'DI_COM' ? [] : [n]),
    notes: [...b.notes.filter(n => !/^Getrennt bleibt/.test(n)), 'Ohne galvanische Trennung: Die Eingänge werden aus der Platine gespeist und beziehen sich auf ihre Masse.']
  } : b
}
/** Speisung für trockene Kontakte: eine rückstellende Sicherung begrenzt den Strom, wenn die Leitung nach außen Masse berührt. */
export function inputFeedBlock(vMax: number): CircuitBlock {
  const p = pickPtc(vMax, 0.1) ?? pickPtc(30, 0.1)!
  return {
    id: 'di_feed', title: `Speisung der Eingänge (PTC ${de(p.hold, 2)} A)`, descr: 'Versorgung für Schalter und Sensoren an den Eingängen, mit rückstellender Sicherung.',
    parts: [{ key: 'F', symbol: 'Device:Polyfuse', value: `PTC ${de(p.hold, 2)}A/${p.volts}V`, footprint: 'Fuse:Fuse_1812_4532Metric', lcsc: p.lcsc, at: [0, 0], rot: 90, board: [0, 0, 90] }],
    nets: [{ name: 'V_FEED', kind: 'power', pins: ['F.1'] }, { name: 'DI_FUSED', kind: 'port', pins: ['F.2'], descr: 'Speisung der Kontakte' }],
    notes: [`Bei einem Kurzschluss der Leitung nach Masse löst die PTC aus und erholt sich nach dem Beheben. Haltestrom ${de(p.hold, 2)} A bei 20 °C, bei 60 °C rund ein Viertel weniger (Littelfuse 1812L, 01/2023).`]
  }
}
function inputBase(volts: 5 | 12 | 24): CircuitBlock {
  const r1 = volts === 24 ? { v: '4k7', lcsc: 'C17936' } : volts === 12 ? { v: '2k', lcsc: 'C17944' } : { v: '680', lcsc: 'C17975' }
  return {
    id: 'input', title: `Eingang ${volts} V (Optokoppler LTV-817S)`,
    descr: `Galvanisch getrennter Eingang für ${volts}-V-Signale: Vorwiderstand ${r1.v}Ω (1206), Schwelle über 1 kΩ, Verpolschutz 1N4148W, Ausgang mit Pull-up – aktiv = Low.`,
    parts: [
      { key: 'R1', symbol: 'Device:R', value: r1.v, footprint: R12, lcsc: r1.lcsc, at: [0, 0], rot: 90, board: [-4.8, 0, 90] },
      // Lage auf der Platine: alles links neben bzw. rechts neben den Pad-Reihen des Optokopplers (x = 8 ± 4,77 mm) –
      // früher lagen R2, D und R3 auf dessen Pads (Kurzschluss +3V3 ↔ GND über R3)
      { key: 'R2', symbol: 'Device:R', value: volts === 5 ? '4k7' : '1k', footprint: R, lcsc: volts === 5 ? 'C23162' : 'C21190', at: [5, 4], board: [-0.8, 2.2, 0] },
      { key: 'D', symbol: 'Diode:1N4148W', value: '1N4148W', footprint: 'Diode_SMD:D_SOD-123', lcsc: 'C81598', at: [8, 4], rot: 90, board: [-0.8, -2.2, 0] },
      { key: 'U', symbol: 'Isolator:LTV-817S', value: 'LTV-817S', footprint: 'Package_DIP:SMDIP-4_W9.53mm', lcsc: 'C109227', at: [14, 0], board: [8, 0, 0] },
      { key: 'R3', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [20, -4], board: [15.8, 0, 90] }
    ],
    nets: [
      { name: 'DI_IN', kind: 'port', pins: ['R1.1'], descr: `Signal ${volts} V von außen` },
      { name: 'DI_A', kind: 'local', pins: ['R1.2', 'U.1', 'R2.1', 'D.K'] },
      { name: 'DI_COM', kind: 'port', pins: ['U.2', 'R2.2', 'D.A'], descr: 'Bezug der Eingänge (0 V der Signalquelle)' },
      { name: 'DI', kind: 'port', pins: ['U.4', 'R3.2'], descr: 'zum GPIO, aktiv = Low' },
      { name: '+3V3', kind: 'power', pins: ['R3.1'] },
      { name: 'GND', kind: 'power', pins: ['U.3'] }
    ],
    notes: volts === 24 ? [
      'Schaltschwellen wie EN 61131-2 Typ 1: unter 5 V sicher aus (der 1-kΩ-Widerstand schluckt bis 1 mA), ab 15 V sicher ein (≈ 1,8 mA in der LED).',
      'Bei 30 V fließen rund 6 mA; der 4,7-kΩ-Widerstand setzt dann 0,18 W um – deshalb 1206 (0,25 W).',
      'Optokoppler schalten in einigen 10 µs: für Schalter und Sensoren, nicht für schnelle Impulse (bis etwa 1 kHz).',
      'Getrennt bleibt die Eingangsseite nur, wenn DI_COM nicht mit GND verbunden ist; Abstand zwischen beiden Seiten auf der Platine halten.'
    ] : volts === 5 ? [
      'Bei 3,3 V fließen durch den geschlossenen Kontakt rund 3 mA, bei 5 V rund 5,5 mA.',
      'Optokoppler schalten in einigen 10 µs: für Schalter und Sensoren, nicht für schnelle Impulse (bis etwa 1 kHz).'
    ] : [
      'Schaltschwellen: unter etwa 3 V sicher aus, ab etwa 8 V sicher ein; bei 15 V fließen rund 7 mA.',
      'Optokoppler schalten in einigen 10 µs: für Schalter und Sensoren, nicht für schnelle Impulse (bis etwa 1 kHz).',
      'Getrennt bleibt die Eingangsseite nur, wenn DI_COM nicht mit GND verbunden ist.'
    ]
  }
}

/** TVS-Doppeldiode PSM712 (−7/+12 V) an den beiden Busleitungen (RS-485 oder CAN). */
export function busProtectBlock(): CircuitBlock {
  return {
    id: 'busprotect', title: 'Busschutz (TVS PSM712)', descr: 'Asymmetrische TVS-Doppeldiode (−7 V/+12 V, 600 W) zwischen beiden Busleitungen und Masse.',
    parts: [
      // Symbol der Bauform-gleichen NUP2105L (SOT-23, Pins 1/2 = Leitungen, 3 = Masse); bestückt wird die PSM712 (JLC-Basic C32677)
      { key: 'D', symbol: 'Power_Protection:NUP2105L', value: 'PSM712', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C32677', at: [0, 0], board: [0, 0, 0] }
    ],
    nets: [
      { name: 'L1', kind: 'port', pins: ['D.1'] },
      { name: 'L2', kind: 'port', pins: ['D.2'] },
      { name: 'GND', kind: 'power', pins: ['D.3'] }
    ],
    notes: [
      'Die PSM712 passt zum Gleichtaktbereich von RS-485 (−7 bis +12 V); für CAN schützt sie gegen ESD und Schaltspitzen, für 24-V-Bordnetze mit Kurzschluss nach Plus eine NUP2105L (±24 V) wählen.',
      'Direkt an die Busklemme, kurze Masseverbindung.'
    ]
  }
}
