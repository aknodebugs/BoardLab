// Fertige Teilschaltungen für ganze Geräte: Akku mit Schutz und Lastpfad, 3,3 V aus einer Zelle, Motortreiber, Sensoren, Anzeige,
// LED-Streifen, Speicherkarte. Pinbelegung, Grenzwerte und Beschaltung am 25.12.2026 in den genannten Hersteller-Datenblättern gelesen,
// LCSC-Nummern am selben Tag am Lager. Auswahl nach Strom, Spannung und Erwärmung, nicht nach festem Typ.
import type { BlockNet, BlockPart, CircuitBlock } from '../schematic/blocks'
import { RELAY_BLOCKS } from './relay'
import { bridgeFits, motorBigBlock, T_AMBIENT, T_JUNCTION, VNH5019 } from './bridge'
import { currentSenseBlock, rfidBlock } from './sense'
import { surgeVolts } from './extras'
import { lowsideBlock, DT_MAX, RDS_HOT } from './loads'

const R = 'Resistor_SMD:R_0603_1608Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric', C8 = 'Capacitor_SMD:C_0805_2012Metric'
const SOT = 'Package_TO_SOT_SMD:SOT-23', SOT6 = 'Package_TO_SOT_SMD:SOT-23-6', SOT5 = 'Package_TO_SOT_SMD:SOT-23-5'
const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const res = (key: string, value: string, lcsc: string, at: [number, number], board: [number, number, number]): BlockPart => ({ key, symbol: 'Device:R', value, footprint: R, lcsc, at, board })
const c100 = (key: string, at: [number, number], board: [number, number, number]): BlockPart => ({ key, symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at, board })
const c10u = (key: string, at: [number, number], board: [number, number, number]): BlockPart => ({ key, symbol: 'Device:C', value: '10µF/25V', footprint: C8, lcsc: 'C15850', at, board })

// ---------- Akku ----------
/** Dauerstrom (A) eines JST-PH-Steckers (Reihe PH, 2 mm: 2 A je Pol) mit 20 % Reserve */
export const JST_PH_MAX = 1.6
/** Akkustecker JST PH, Pin 1 = Plus, Pin 2 = Minus */
export function batteryPlugBlock(minus = 'BAT_N'): CircuitBlock {
  return {
    id: 'j_bat', title: 'Akkuanschluss (JST PH, 2-polig)', descr: 'Stecker JST PH 2,0 mm für eine Li-Ion-/LiPo-Zelle, bis 2 A.',
    parts: [{ key: 'J', symbol: 'Connector_Generic:Conn_01x02', value: 'S2B-PH-K-S', footprint: 'Connector_JST:JST_PH_S2B-PH-K_1x02_P2.00mm_Horizontal', lcsc: 'C173752', at: [0, 0], board: [0, 0, 0] }],
    nets: [{ name: 'V_BAT_RAW', kind: 'port', pins: ['J.1'], descr: 'Pluspol der Zelle' }, { name: minus, kind: minus === 'GND' ? 'power' : 'port', pins: ['J.2'], descr: 'Minuspol der Zelle' }],
    notes: ['Pin 1 = Plus, Pin 2 = Minus. Die Polung fertiger Akkus ist nicht genormt: vor dem ersten Anstecken am Akku messen und mit dem Aufdruck vergleichen.']
  }
}

/** Verpolschutz der Zelle: P-MOSFET mit kleiner Gate-Spannung. rds: höchster Wert bei 2,5 V am Gate (Ω), rth: K/W. */
export const BAT_FETS = [
  { type: 'AO3401A', symbol: 'Transistor_FET:AO3401A', footprint: SOT, lcsc: 'C15127', rds: 0.085, rth: 125, source: 'AOS AO3401A Rev. 3.1' },
  // Symbol DMP3013SFV: gleiche Pinfolge (1–3 Source, 4 Gate, 5–8 Drain) und gleiches Gehäuse 3,3 × 3,3 mm wie der AON7423
  { type: 'AON7423', symbol: 'Transistor_FET:DMP3013SFV', footprint: 'Package_SON:Diodes_PowerDI3333-8', lcsc: 'C99711', rds: 0.0065, rth: 55, source: 'AOS AON7423 Rev. 1.0 (10/2023)' }
] as const
export type BatFet = typeof BAT_FETS[number]
/** Dauerstrom (A) bei DT_MAX Erwärmung */
export const batFetMax = (f: BatFet): number => Math.sqrt(DT_MAX / (f.rth * f.rds * RDS_HOT))
export const BAT_MAX_A = Math.floor(batFetMax(BAT_FETS[1]) * 10) / 10
export const batFetFor = (amps: number): BatFet | undefined => BAT_FETS.find(f => batFetMax(f) >= amps - 1e-9)

/**
 * Zellenschutz DW01A (PUOLOP Rev. B, 2016-04-12): trennt unter 2,4–2,6 V, über 4,25–4,35 V und bei 130–170 mV über beiden MOSFETs. Beschaltung
 * nach „Typical Application Circuit": 100 Ω und 0,1 µF an VCC, 1 kΩ an VM. Zwei AO3400A (höchstens 48 mΩ bei 2,5 V) statt eines Doppel-MOSFETs.
 */
/** Gate-Widerstand der Zelle 1 kΩ statt 10 kΩ: Wird eine verpolte Zelle bei gestecktem USB angeschlossen, steht am MOSFET schon die Ladespannung; er sperrt dann in rund 6 statt 60 µs (5,6 nF, AON7423) */
export const GUARD_A = Math.floor(0.13 / (2 * 0.048 * RDS_HOT) * 10) / 10
/** Verpolschutz und – bei guard – Schutz gegen Tiefentladung, Überladung und Kurzschluss. Ohne guard hängt der Minuspol direkt an Masse. */
export function batteryGuardBlock(amps: number): CircuitBlock {
  const f = batFetFor(amps) ?? BAT_FETS[1], guard = amps <= GUARD_A, loss = amps * amps * f.rds * RDS_HOT
  const big = f === BAT_FETS[1]
  return {
    id: guard ? 'bat_guard' : 'bat_rev', title: guard ? 'Akkuschutz (DW01A, Tiefentladung und Kurzschluss, Verpolschutz)' : `Verpolschutz der Zelle (P-MOSFET ${f.type})`,
    descr: guard ? 'Trennt die Zelle bei Tiefentladung, Überladung und Kurzschluss; ein P-MOSFET sperrt bei verpoltem Akku.' : 'P-MOSFET in der Plusleitung der Zelle: sperrt bei verpoltem Akku.',
    parts: [
      { key: 'Q', symbol: f.symbol, value: f.type, footprint: f.footprint, lcsc: f.lcsc, at: [0, 0], board: [0, 0, 0] },
      res('R', '1k', 'C21190', [-6, 4], big ? [-3.6, 0, 90] : [-3.2, 0, 90]),
      ...(guard ? [
        { key: 'U', symbol: 'Battery_Management:DW01A', value: 'DW01A', footprint: SOT6, lcsc: 'C351410', at: [14, 0], board: [5, 0, 0] } as BlockPart,
        { key: 'Q1', symbol: 'Transistor_FET:AO3400A', value: 'AO3400A', footprint: SOT, lcsc: 'C20917', at: [10, 12], board: [3.2, 4.4, 0] } as BlockPart,
        { key: 'Q2', symbol: 'Transistor_FET:AO3400A', value: 'AO3400A', footprint: SOT, lcsc: 'C20917', at: [18, 12], board: [7.2, 4.4, 180] } as BlockPart,
        res('R1', '100', 'C22775', [8, -6], [3.4, -3.2, 0]), c100('C1', [12, -8], [6.8, -3.2, 0]), res('R2', '1k', 'C21190', [24, 4], [8.8, 0, 90])
      ] : [])
    ],
    nets: [
      { name: 'V_BAT_RAW', kind: 'port', pins: ['Q.D'], descr: 'Pluspol der Zelle' },
      { name: 'VBAT', kind: 'power', pins: ['Q.S', ...(guard ? ['R1.1'] : [])], descr: 'Zelle hinter dem Verpolschutz' },
      { name: 'BAT_GATE', kind: 'local', pins: ['Q.G', 'R.1'] },
      { name: 'GND', kind: 'power', pins: ['R.2', ...(guard ? ['Q2.S', 'R2.2'] : [])] },
      ...(guard ? [
        { name: 'BAT_N', kind: 'port', pins: ['U.GND', 'Q1.S', 'C1.2'], descr: 'Minuspol der Zelle' },
        { name: 'BP_VCC', kind: 'local', pins: ['U.VCC', 'R1.2', 'C1.1'] },
        { name: 'BP_D', kind: 'local', pins: ['Q1.D', 'Q2.D'] },
        { name: 'BP_OD', kind: 'local', pins: ['U.OD', 'Q1.G'] },
        { name: 'BP_OC', kind: 'local', pins: ['U.OC', 'Q2.G'] },
        { name: 'BP_VM', kind: 'local', pins: ['U.CS', 'R2.1'] }
      ] as BlockNet[] : [])
    ],
    ...(guard ? { nc: ['U.TD'] } : {}),
    notes: [
      'Zelle zuerst anschließen, dann USB: Steckt USB schon, ist der MOSFET durchgeschaltet und eine verpolte Zelle zieht den Ladeausgang bis zum Sperren (einige µs) unter Masse. Dass der BQ24074 (BAT höchstens −0,3 V) das übersteht, ist nicht belegt.',
      `${f.type} (${f.source}): höchstens ${de(f.rds * 1000)} mΩ bei 2,5 V am Gate; ${de(amps, 2)} A ergeben ${de(loss, 2)} W und rund ${de(loss * f.rth, 0)} K Erwärmung (${f.rth} K/W).`,
      ...(guard ? [
        'DW01A: trennt unter 2,5 V (±0,1 V) und schaltet erst ab 2,9 V wieder ein; Überladeschutz bei 4,3 V.',
        `Überstrom: abgeschaltet wird bei 150 mV (±20 mV) über beiden MOSFETs, warm und bei leerer Zelle schon ab rund ${de(GUARD_A)} A. Nach dem ersten Anstecken der Zelle bleibt der Ausgang oft aus, bis einmal geladen wird.`,
        'Minuspol der Zelle (BAT_N) nicht mit Masse verbinden, auch nicht über Gehäuse oder Schrauben: Das überbrückt den Schutz.'
      ] : ['Dieser Baustein sperrt nur bei Verpolung. Tiefentladung und Kurzschluss decken Spannungswächter und Sicherung ab, sofern sie im Plan stehen.'])
    ]
  }
}

/**
 * Laderegler mit Lastpfad BQ24074 (TI SLUS810N, 10/2021, Tab. 7-1 und 7-2, Kap. 10.2): Solange USB steckt, versorgt der Eingang die Schaltung
 * (OUT 4,4 V) und lädt mit dem Rest; ohne USB liegt die Zelle an OUT. EN1 High, EN2 Low = höchstens 500 mA vom USB-Anschluss.
 * ISET: 890 AΩ / 1,8 kΩ = 0,49 A. ITERM offen = Abschluss bei 10 %, TMR mit 68 kΩ: Ladezeitgrenze
 * 10 · 48 s/kΩ · 68 kΩ = 9 h, je nach Exemplar 6,8 bis 11,3 h (Tab. „Electrical Characteristics", KTMR 36/48/60 s/kΩ, erlaubt sind 18 bis 72 kΩ). Offen wären es nur 4 bis 6 h:
 * Eine Zelle mit 2500 mAh braucht bei 0,49 A rund 6 h, der Baustein bräche mit Fehler ab. TS mit 10 kΩ an Masse: keine Temperaturüberwachung.
 */
export const CHARGE_A = 0.49
/** Kürzeste Zeitgrenze (h) mit 68 kΩ an TMR und die größte Zelle (Ah), die bis dahin voll ist: Kapazität / Ladestrom, dazu 20 % für die Phase mit fester Spannung (Richtwert) */
export const CHARGE_H = 10 * 36 * 68 / 3600
export const CHARGE_AH = Math.floor(CHARGE_H * CHARGE_A / 1.2 * 10) / 10
export const chargeHours = (ah: number): number => ah / CHARGE_A * 1.2
export function chargerBlock(): CircuitBlock {
  return {
    id: 'lipo', title: 'Li-Ion-Laderegler mit Lastpfad (BQ24074, 500 mA)', descr: 'Lädt eine Li-Ion-/LiPo-Zelle aus 5 V und versorgt die Schaltung gleichzeitig aus dem Eingang; ohne Eingang übernimmt die Zelle.',
    parts: [
      { key: 'U', symbol: 'Battery_Management:BQ24074RGT', value: 'BQ24074RGT', footprint: 'Package_DFN_QFN:VQFN-16-1EP_3x3mm_P0.5mm_EP1.6x1.6mm_ThermalVias', lcsc: 'C54313', at: [0, 0], board: [0, 0, 0] },
      c10u('C1', [-16, -4], [3, -4.2, 0]), c10u('C2', [16, -4], [3.4, 0, 270]), c10u('C3', [20, -4], [-4.6, -0.6, 90]),
      res('R1', '1k8', 'C4177', [-16, 8], [-1.6, -4.2, 0]), res('R2', '3k', 'C4211', [-12, 10], [3.6, 3, 0]), res('R3', '10k', 'C25804', [-20, 8], [-4.6, -3, 0]),
      res('R4', '1k', 'C21190', [16, 6], [-0.4, 4.4, 180]), res('R5', '68k', 'C23231', [-24, 10], [0.4, -6.1, 0]),
      { key: 'D', symbol: 'Device:LED', value: 'rot', footprint: 'LED_SMD:LED_0603_1608Metric', lcsc: 'C2286', at: [22, 8], rot: 90, board: [2.9, 4.6, 180] }
    ],
    nets: [
      { name: 'VBUS', kind: 'power', pins: ['U.IN', 'C1.1', 'U.EN1', 'D.A'], descr: 'Eingang 5 V' },
      { name: 'VBAT', kind: 'power', pins: ['U.BAT', 'C3.1'], descr: 'Zelle' },
      { name: 'VSYS_BAT', kind: 'power', pins: ['U.OUT', 'C2.1'], descr: 'Versorgung der Schaltung: 4,4 V am USB, sonst Zellspannung' },
      { name: 'GND', kind: 'power', pins: ['U.VSS', 'U.EN2', 'U.~{CE}', 'C1.2', 'C2.2', 'C3.2', 'R1.2', 'R2.2', 'R3.2', 'R5.2'] },
      { name: 'TMR', kind: 'local', pins: ['U.TMR', 'R5.1'] }, { name: 'ISET', kind: 'local', pins: ['U.ISET', 'R1.1'] }, { name: 'ILIM', kind: 'local', pins: ['U.ILIM', 'R2.1'] }, { name: 'TS', kind: 'local', pins: ['U.TS', 'R3.1'] },
      { name: 'CHG', kind: 'local', pins: ['U.~{CHG}', 'R4.1'] }, { name: 'CHG_LED', kind: 'local', pins: ['R4.2', 'D.K'] }
    ],
    nc: ['U.ITERM', 'U.~{PGOOD}'],
    notes: [
      'Ladestrom = 890 AΩ / R1: 1,8 kΩ ergeben 0,49 A. Nur Zellen ab 500 mAh anschließen (höchstens 1 C) oder R1 vergrößern.',
      `Zeitgrenze über R5 (68 kΩ): 6,8 bis 11,3 h. Zellen bis ${String(CHARGE_AH).replace('.', ',')} Ah sind vorher voll; bei größeren bricht der Baustein das Laden ab (rote LED blinkt) und setzt nach neuem Anstecken fort.`,
      'Aus dem USB-Anschluss höchstens 0,5 A für Laden und Schaltung zusammen; darüber hilft die Zelle mit.',
      'Verlust beim Laden bis (5 V − 3 V) × 0,49 A = 1 W, bei 44,5 K/W rund 45 K; bei 125 °C regelt der Baustein den Ladestrom zurück. Wärmepad mit Vias an Masse.',
      'Keine Temperaturüberwachung der Zelle (TS mit festem Widerstand): nicht unter 0 °C laden.'
    ]
  }
}

/**
 * Auf-/Abwärtsregler TPS63001 (TI SLVS520C, 10/2015, Kap. 8.2): 3,3 V aus 1,8–5,5 V, 0,8 A auch bei leerer Zelle. Bauteile nach Tab. 1:
 * 2,2 µH, 10 µF am Eingang, 2 × 10 µF am Ausgang, 100 Ω und 0,1 µF an VINA. Spule FNR4030S2R2: 3,2 A Dauer-, 5,8 A Sättigungsstrom (Schalter höchstens 2 A).
 */
export const BUCKBOOST_A = 0.8
/**
 * Spannungswächter MAX809STRG (onsemi MAX809S/D Rev. 27, 06/2017, gelesen 25.12.2026): schaltet bei 2,93 V ab (2,85–3,00 V von −40 bis 85 °C) und
 * frühestens 140 ms nach der Rückkehr wieder ein, 0,5 µA (höchstens 1,2 µA bei 3,3 V), Ausgang Push-Pull, höchstens 6 V. Pins 1 GND, 2 RESET, 3 VCC. LCSC C9965, 24542 Stück.
 */
export const UVLO = { typ: 2.93, lo: 2.85, hi: 3.0 } as const
/**
 * Hysterese: Solange der Ausgang Low ist, zieht RH den Messpunkt über R herunter; ein kommt er erst wieder bei UVLO · (1 + R/RH). So startet die Platine
 * nicht im Wechsel neu, wenn sich die Zelle ohne Last erholt. Bei High liegt RH an der Versorgung und ist ohne Wirkung. Rechenweg, am Muster zu prüfen.
 */
export const UVLO_R = { r: 22e3, rh: 100e3 } as const
/** Spannung (V), ab der die Platine wieder startet: Nennwert, kleinster, größter Wert (Schwelle, 1 % Widerstände) */
export const uvloOn = (v: number = UVLO.typ, tol = 0): number => v * (1 + UVLO_R.r / UVLO_R.rh * (1 + tol))
/** Spannungswächter am Freigabepin des Reglers: Unter rund 3 V geht die Steuerung aus, und mit ihr alle Schalter, deren Gate ein Widerstand nach Masse zieht. */
export function batteryWatchBlock(): CircuitBlock {
  return {
    id: 'bat_watch', title: 'Spannungswächter der Zelle (MAX809S, aus unter 2,93 V)', descr: 'Schaltet bei leerer Zelle den 3,3-V-Regler ab: Controller, Motoren und Lasten gehen mit aus.',
    parts: [
      { key: 'U', symbol: 'Power_Supervisor:LM809', value: 'MAX809STRG', footprint: SOT, lcsc: 'C9965', at: [0, 0], board: [0, 0, 0] },
      res('R', '22k', 'C31850', [-10, 0], [3.2, -0.9, 0]), res('RH', '100k', 'C25803', [10, 0], [0, 2.7, 0]), { key: 'C', symbol: 'Device:C', value: '1µF/50V', footprint: C6, lcsc: 'C15849', at: [-10, 8], board: [3.2, 0.9, 0] }
    ],
    nets: [
      { name: 'VIN', kind: 'power', pins: ['R.1'] }, { name: 'BB_UV', kind: 'local', pins: ['U.VCC', 'R.2', 'C.1', 'RH.1'] },
      { name: 'BB_EN', kind: 'port', pins: ['U.~{RESET}', 'RH.2'], descr: 'Freigabe des Reglers' }, { name: 'GND', kind: 'power', pins: ['U.GND', 'C.2'] }
    ],
    notes: [
      `MAX809S: aus unter 2,93 V (2,85–3,00 V). Wieder an erst über rund ${de(uvloOn(), 2)} V (gerechnet ${de(uvloOn(UVLO.lo, -0.02), 2)}–${de(uvloOn(UVLO.hi, 0.02), 2)} V) und frühestens 140 ms danach: 100 kΩ zum Ausgang geben die Hysterese, sonst startete die Platine mit der erholten Zelle immer wieder neu.`,
      'Folge: Auch beim ersten Anstecken läuft die Platine erst mit einer Zelle über dieser Spannung an; darunter erst laden. 22 kΩ und 1 µF überbrücken Einbrüche von einigen Millisekunden.',
      'Er schaltet Regler und Steuerung ab, trennt die Zelle aber nicht: Es bleiben rund 30 µA Ruhestrom (gerechnet, ohne Lastpfad und Regler). Entladene Zelle bald laden oder abstecken.'
    ]
  }
}
/** watched: Freigabe kommt vom Spannungswächter (batteryWatchBlock) statt fest von der Versorgung */
export function buckBoostBlock(watched = false): CircuitBlock {
  const b = buckBoostBase()
  return watched ? { ...b, nets: [...b.nets.map(n => n.name === 'VIN' ? { ...n, pins: n.pins.filter(p => p !== 'U.EN') } : n), { name: 'BB_EN', kind: 'port', pins: ['U.EN'], descr: 'vom Spannungswächter' }] } : b
}
/**
 * Schmelzsicherungen in der Akkuleitung: Littelfuse NANO² 451 (Blatt „451/453 Series“, Stand 26.02.2016, gelesen 26.12.2026), sehr flink. Dauernd höchstens 75 % des Nennstroms;
 * bei doppeltem Strom öffnen sie bis 10 A in höchstens 5 s, ab 12 A in 20 s. Abschaltvermögen S. 2, „Interrupting Rating“:
 * 300 A bei 32 V DC bis 5 A Nennstrom, 400 A bei 32 V DC von 6,3 bis 20 A (12 bis 20 A außerdem 150 A bei 65 V DC). Händler nennen teils nur die Werte bei höherer Spannung.
 */
export const BAT_FUSES = [
  { amps: 5, value: '451 5A', mpn: '0451005.MRL', lcsc: 'C48467', ohm: 0.0125, breaks: 300 }, { amps: 7, value: '451 7A', mpn: '0451007.MRL', lcsc: 'C99548', ohm: 0.009, breaks: 400 },
  { amps: 10, value: '451 10A', mpn: '0451010.MRL', lcsc: 'C44479', ohm: 0.0056, breaks: 400 }, { amps: 15, value: '451 15A', mpn: '0451015.MRL', lcsc: 'C44480', ohm: 0.0037, breaks: 400 }
] as const
export const batFuseFor = (amps: number) => BAT_FUSES.find(f => f.amps * 0.75 >= amps - 1e-9)
/** Sicherung zwischen Akkuanschluss (V_BAT_IN) und Verpolschutz (V_BAT_RAW) */
export function batteryFuseBlock(amps: number): CircuitBlock {
  const f = batFuseFor(amps) ?? BAT_FUSES[BAT_FUSES.length - 1]
  return {
    id: 'bat_fuse', title: `Sicherung der Zelle (${f.amps} A, flink)`, descr: `Schmelzsicherung ${f.mpn} in der Plusleitung der Zelle, öffnet bei Kurzschluss auf der Platine.`,
    parts: [{ key: 'F', symbol: 'Device:Fuse', value: f.value, footprint: 'Fuse:Fuse_Littelfuse-NANO2-451_453', lcsc: f.lcsc, mpn: [f.mpn, 'Littelfuse'], at: [0, 0], board: [0, 0, 0] }],
    nets: [{ name: 'V_BAT_IN', kind: 'port', pins: ['F.1'], descr: 'Pluspol der Zelle' }, { name: 'V_BAT_RAW', kind: 'port', pins: ['F.2'], descr: 'hinter der Sicherung' }],
    notes: [
      `Ausgelegt für ${de(amps, 1)} A dauernd (höchstens 75 % des Nennstroms). Schaltet Kurzschlussströme bis ${f.breaks} A bei 32 V Gleichspannung ab (Littelfuse, Datenblatt 451/453, Stand 02/2016); mehr kann eine große Zelle liefern, dann gehört eine zweite Sicherung nahe an den Akku. Widerstand kalt ${de(f.ohm * 1000)} mΩ.`,
      'Schützt gegen Kurzschluss, nicht gegen einen einzelnen blockierten Motor: Das muss die Firmware erkennen.'
    ]
  }
}
function buckBoostBase(): CircuitBlock {
  return {
    id: 'buckboost3v3', title: '3,3 V Auf-/Abwärtsregler (TPS63001, 0,8 A)', descr: 'Hält 3,3 V über die ganze Entladung einer Li-Ion-Zelle: Eingang 1,8–5,5 V.',
    parts: [
      { key: 'U', symbol: 'Regulator_Switching:TPS63001', value: 'TPS63001DRC', footprint: 'Package_SON:Texas_DRC0010J_ThermalVias', lcsc: 'C28060', at: [0, 0], board: [0, 0, 0] },
      { key: 'L', symbol: 'Device:L', value: '2,2µH', footprint: 'Inductor_SMD:L_Changjiang_FNR4030S', lcsc: 'C167869', at: [0, -10], board: [-5.6, 0, 90] },
      c10u('C1', [-16, 0], [-0.6, 3.2, 0]), c10u('C2', [14, 0], [-0.6, -3.2, 0]), c10u('C3', [18, 0], [-0.6, -5.4, 0]),
      res('R', '100', 'C22775', [-12, 6], [3.6, 2.6, 0]), c100('C4', [-12, 10], [3.6, -0.6, 90])
    ],
    nets: [
      { name: 'VIN', kind: 'power', pins: ['U.VIN', 'U.EN', 'C1.1', 'R.1'], descr: 'Eingang 1,8–5,5 V' },
      { name: '+3V3', kind: 'power', pins: ['U.VOUT', 'U.FB', 'C2.1', 'C3.1'], descr: 'Ausgang 3,3 V, 0,8 A' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'U.PGND', 'U.PS/SYNC', 'C1.2', 'C2.2', 'C3.2', 'C4.2'] },
      { name: 'VINA', kind: 'local', pins: ['U.VINA', 'R.2', 'C4.1'] },
      { name: 'BB_L1', kind: 'local', pins: ['U.L1', 'L.1'] }, { name: 'BB_L2', kind: 'local', pins: ['U.L2', 'L.2'] }
    ],
    notes: [
      'PS/SYNC liegt an Masse: Der Regler geht bei kleiner Last in den Sparbetrieb (Ruhestrom unter 50 µA).',
      'L1 und L2 schalten hart: Spule dicht an den Baustein, nichts Empfindliches daneben. Wärmepad mit Vias an Masse (46,8 K/W).'
    ]
  }
}

// ---------- Motoren ----------
/** DRV8871: Betriebsbereich laut Datenblatt (V), Dauerstrom je Motor, mit dem der Plan rechnet (A), RDS(on) beider Schalter höchstens (Ω), Wärmewiderstand aus dem Rechenbeispiel des Datenblatts (K/W) */
export const DRV8871 = { v: [6.5, 45], amps: 1.5, /** höchster Anlauf- und Blockierstrom (A): Die Begrenzung bei 30 kΩ liegt je nach Exemplar bei 1,97–2,3 A */ peak: 2, rds: 0.72, rth: 48 } as const
/** DRV8833 (TI SLVSAR1E, gelesen 26.12.2026): 325 + 275 mΩ höchstens bei 85 °C und 5 V, 40,5 K/W (HTSSOP mit Wärmepad). amps: Anlaufstrom je Kanal (A) */
export const DRV8833 = { amps: 1.5, rds: 0.6, rth: 40.5 } as const
/** Gerechnete Sperrschichttemperatur (°C) bei 40 °C Umgebung, wenn die Motoren an einem Treiber dauernd run A ziehen; bridges = Motoren je Baustein */
export function driverTemp(type: 'drv8833' | 'drv8871' | 'vnh5019', run: number, bridges = 1): number {
  return Math.round(T_AMBIENT + (type === 'vnh5019' ? VNH5019.dT * (run / VNH5019.amps) ** 2 : (type === 'drv8871' ? DRV8871.rds * DRV8871.rth : DRV8833.rds * DRV8833.rth * bridges) * run * run))
}
/** Dauerstrom des Motors (A): der genannte; ist nur ein Anlaufstrom genannt, höchstens die 1,5 A der kleinen Treiber; ohne Zusatz zählt der Strom als Dauerstrom */
export const motorRunAmps = (r: { motorCurrent?: number; motorRun?: number; motorPeak?: number }): number => r.motorRun ?? (r.motorPeak !== undefined ? Math.min(r.motorPeak, DRV8871.amps) : r.motorCurrent ?? 0)
/**
 * Motortreiber für eine Motorspannung lo–hi (V); terminal = kommt über eine Klemme mit TVS. Bis 10,8 V der DRV8833 (zwei Motoren), darüber – oder wenn
 * die TVS erst über seiner Stoßgrenze von 11,8 V (Absolute Maximum Ratings) klemmt – der DRV8871 (ein Motor, ab 6,5 V). amps ist der größte Strom (Anlauf),
 * run der Dauerstrom: Den DRV8871 gibt es nur, wenn er dabei gerechnet höchstens 130 °C heiß wird. Darüber der VNH5019, nur an 12 V (bridge.ts). undefined: im Baukasten keiner.
 */
export function motorDriver(lo: number, hi: number, terminal: boolean, amps = 0, run = amps): 'drv8833' | 'drv8871' | 'vnh5019' | undefined {
  if (amps > DRV8871.amps && amps <= DRV8871.peak && lo >= DRV8871.v[0] && hi <= 30 && driverTemp('drv8871', run) <= T_JUNCTION) return 'drv8871'
  if (amps > DRV8871.amps) return bridgeFits(lo, hi, terminal) && amps <= VNH5019.amps ? 'vnh5019' : undefined
  if (lo >= DRV8871.v[0] && hi <= 30 && (hi > 10.8 || (terminal && surgeVolts(hi) > 11.8))) return 'drv8871'
  return lo >= 2.7 && hi <= 10.8 ? 'drv8833' : undefined
}
/** H-Brücke DRV8871 (TI SLVSCY9B, 07/2016): ein Motor, 6,5–45 V. Strombegrenzung 64 kV / 30 kΩ = 2,1 A. */
export function motorHvBlock(): CircuitBlock {
  return {
    id: 'motor_hv', title: 'Motortreiber (DRV8871, 1 × 1,5 A, 6,5–45 V)', descr: 'H-Brücke für einen DC-Motor mit eingebauter Strombegrenzung bei 2,1 A.',
    parts: [
      { key: 'U', symbol: 'Driver_Motor:DRV8871DDA', value: 'DRV8871DDA', footprint: 'Package_SO:Texas_HTSOP-8-1EP_3.9x4.9mm_P1.27mm_EP2.95x4.9mm_Mask2.4x3.1mm_ThermalVias', lcsc: 'C75864', at: [0, 0], board: [0, 0, 0] },
      res('R', '30k', 'C22984', [-12, 6], [-1.4, 4, 0]),
      { ...c100('C1', [12, -4], [2.4, 4, 0]), value: '100n/50V' }
    ],
    nets: [
      { name: 'VMOT', kind: 'power', pins: ['U.VM', 'C1.1'], descr: 'Motorspannung 6,5–45 V' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'R.2', 'C1.2'] },
      { name: 'ILIM', kind: 'local', pins: ['U.ILIM', 'R.1'] },
      { name: 'IN1', kind: 'port', pins: ['U.IN1'] }, { name: 'IN2', kind: 'port', pins: ['U.IN2'] },
      { name: 'OUT1', kind: 'port', pins: ['U.OUT1'] }, { name: 'OUT2', kind: 'port', pins: ['U.OUT2'] }
    ],
    notes: [
      'Strombegrenzung = 64 kV / R: 30 kΩ ergeben 2,1 A. Beide Eingänge Low = Leerlauf, beide High = Bremsen; PWM an einem Eingang regelt die Drehzahl.',
      `Verlust bei ${de(DRV8871.amps)} A: ${de(DRV8871.amps)}² × ${de(DRV8871.rds * 1000, 0)} mΩ = ${de(DRV8871.amps ** 2 * DRV8871.rds, 2)} W, rund ${de(DRV8871.amps ** 2 * DRV8871.rds * DRV8871.rth, 0)} K. Wärmepad flächig mit Vias an Masse.`,
      '100 nF dicht an VM und Masse, dazu ein Elko an der Motorversorgung.'
    ]
  }
}
/** Dauerstrom (A) je kleinem Bürstenmotor in einer Drehrichtung: AO3400A im SOT-23 (125 K/W, höchstens 48 mΩ bei 2,5 V) erwärmt sich um 33 K; vier davon und die Steuerung trägt der AON7423 vor der Zelle */
export const BRUSHED_A = 1.9
/** Schalter für einen kleinen Bürstenmotor, der nur in einer Richtung läuft (Propeller): N-MOSFET mit Freilaufdiode */
export function brushedBlock(amps: number, vMax: number): CircuitBlock {
  const b = lowsideBlock(amps, 'inductive', vMax, true)
  // Kondensator an der Freilaufdiode: Er liefert die Stromspitzen der PWM, sonst laufen sie über die ganze Platine zum Akku
  const v = b.nets.find(n => b.parts.some(p => p.key === 'D') && n.pins.includes('D.K')), nets = v ? b.nets.map(n => n === v ? { ...n, pins: [...n.pins, 'C.1'] } : n.name === 'GND' ? { ...n, pins: [...n.pins, 'C.2'] } : n) : b.nets
  return { ...b, ...(v ? { nets, parts: [...b.parts, c10u('C', [10, -6], [4, 0, 90])] } : {}), id: 'motor_ls', title: `Motorschalter für eine Drehrichtung (${b.parts.find(p => p.key === 'Q')!.value})`, descr: 'Schaltet einen kleinen Bürstenmotor per PWM gegen Masse, mit Freilaufdiode zum Akku.', notes: [...b.notes, 'Ein Kondensator 100 nF direkt am Motor dämpft das Bürstenfeuer.'] }
}

// ---------- Sensoren, Anzeige, Speicher ----------
/** Stecker JST SH, 1 mm, in der Belegung „Qwiic": 1 GND, 2 3,3 V, 3 SDA, 4 SCL */
export function qwiicBlock(): CircuitBlock {
  return {
    id: 'j_qwiic', title: 'I²C-Stecker (JST SH, Qwiic-Belegung)', descr: 'Vierpoliger Stecker für steckbare I²C-Module: GND, 3,3 V, SDA, SCL.',
    parts: [{ key: 'J', symbol: 'Connector_Generic:Conn_01x04', value: 'SM04B-SRSS-TB', footprint: 'Connector_JST:JST_SH_SM04B-SRSS-TB_1x04-1MP_P1.00mm_Horizontal', lcsc: 'C160404', at: [0, 0], board: [0, 0, 0] }],
    nets: [{ name: 'GND', kind: 'power', pins: ['J.1'] }, { name: '+3V3', kind: 'power', pins: ['J.2'] }, { name: 'SDA', kind: 'port', pins: ['J.3'] }, { name: 'SCL', kind: 'port', pins: ['J.4'] }],
    notes: ['Module für diesen Stecker haben meist eigene Pull-ups; hängen mehr als drei daran, die auf der Platine weglassen.']
  }
}
/** Klimasensor BME280 (Bosch BST-BME280-DS001-23, Rev. 1.23, 01/2022, Kap. 6 und 7): I²C mit CSB an VDDIO, SDO an Masse = Adresse 0x76 */
export function bme280Block(): CircuitBlock {
  return {
    id: 'env', title: 'Klimasensor (BME280: Temperatur, Feuchte, Luftdruck)', descr: 'Sensor am I²C-Bus, Adresse 0x76, 1,71–3,6 V.',
    parts: [{ key: 'U', symbol: 'Sensor:BME280', value: 'BME280', footprint: 'Package_LGA:Bosch_LGA-8_2.5x2.5mm_P0.65mm_ClockwisePinNumbering', lcsc: 'C92489', at: [0, 0], board: [0, 0, 0] }, c100('C1', [-12, 0], [-3, 0, 90]), c100('C2', [12, 0], [3, 0, 90])],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.VDD', 'U.VDDIO', 'U.CSB', 'C1.1', 'C2.1'] }, { name: 'GND', kind: 'power', pins: ['U.GND', 'U.SDO', 'C1.2', 'C2.2'] },
      { name: 'SDA', kind: 'port', pins: ['U.SDI'] }, { name: 'SCL', kind: 'port', pins: ['U.SCK'] }
    ],
    notes: ['Weit weg von Reglern und Funkmodul setzen: Deren Wärme verfälscht Temperatur und Feuchte. Das Loch im Deckel frei halten, nicht mit Lack oder Reiniger benetzen.']
  }
}
/** Lagesensor LSM6DS3TR-C (ST DocID030071 Rev. 3, 05/2017, Tab. 2 und Kap. 7): I²C mit CS an VDDIO, SA0 an Masse = Adresse 0x6A; SDx/SCx an Masse, Pins 10/11 offen */
export function imuBlock(): CircuitBlock {
  return {
    id: 'imu', title: 'Lagesensor (LSM6DS3TR-C: Beschleunigung und Drehrate)', descr: 'Sechs Achsen am I²C-Bus, Adresse 0x6A, mit Interrupt.',
    parts: [{ key: 'U', symbol: 'Sensor_Motion:LSM6DS3', value: 'LSM6DS3TR-C', footprint: 'Package_LGA:LGA-14_3x2.5mm_P0.5mm_LayoutBorder3x4y', lcsc: 'C967633', at: [0, 0], board: [0, 0, 0] }, c100('C1', [-14, 0], [-3.2, 0, 90]), c100('C2', [14, 0], [3.2, 0, 90])],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.VDD', 'U.VDDIO', 'U.CS', 'C1.1', 'C2.1'] }, { name: 'GND', kind: 'power', pins: ['U.GND', 'U.SDO/SA0', 'U.SDX', 'U.SCX', 'C1.2', 'C2.2'] },
      { name: 'SDA', kind: 'port', pins: ['U.SDA'] }, { name: 'SCL', kind: 'port', pins: ['U.SCL'] }, { name: 'IMU_INT', kind: 'port', pins: ['U.INT1'], descr: 'neue Messwerte, High-aktiv' }
    ],
    nc: ['U.INT2', 'U.NC'],
    notes: ['Bei Fluggeräten möglichst in die Mitte der Platine und nicht neben Schrauben oder Motoren: Verspannung und Schwingung verfälschen die Drehrate.', 'Achsrichtung nach dem Aufdruck am Gehäuse in der Firmware einstellen.']
  }
}
/** Buchsenleiste für ein OLED-Modul 0,96 Zoll mit SSD1306 an I²C (Adresse 0x3C) */
export function oledBlock(): CircuitBlock {
  return {
    id: 'j_oled', title: 'Anschluss für OLED 0,96 Zoll (I²C)', descr: 'Buchsenleiste 4-polig, 2,54 mm: GND, VCC, SCL, SDA.',
    parts: [{ key: 'J', symbol: 'Connector_Generic:Conn_01x04', value: 'OLED', footprint: 'Connector_PinSocket_2.54mm:PinSocket_1x04_P2.54mm_Vertical', at: [0, 0], board: [0, 0, 0] }],
    nets: [{ name: 'GND', kind: 'power', pins: ['J.1'] }, { name: '+3V3', kind: 'power', pins: ['J.2'] }, { name: 'SCL', kind: 'port', pins: ['J.3'] }, { name: 'SDA', kind: 'port', pins: ['J.4'] }],
    notes: ['Reihenfolge GND, VCC, SCL, SDA wie bei den meisten Modulen (allgemeine Kenntnis, kein Herstellerblatt). Es gibt Module mit vertauschtem GND und VCC: vor dem Aufstecken mit dem Aufdruck vergleichen, sonst ist das Modul zerstört.', 'Rund 20–30 mA bei hellem Bild (Richtwert).']
  }
}
/** Datenausgang für adressierbare 5-V-LEDs: SN74AHCT1G125 (TI SCLS378P, 03/2024, VIH 2 V an 5 V) hebt 3,3 V auf 5 V */
export const PIXEL_MA = 60
export function ledStripBlock(): CircuitBlock {
  return {
    id: 'ledstrip', title: 'Datenausgang für adressierbare LEDs (Pegelwandler 74AHCT1G125)', descr: 'Hebt das 3,3-V-Datensignal auf 5 V; WS2812B verlangt an 5 V mindestens 3,5 V für High.',
    parts: [
      { key: 'U', symbol: '74xGxx:74AHCT1G125', value: 'SN74AHCT1G125', footprint: SOT5, lcsc: 'C7484', at: [0, 0], board: [0, 0, 0] },
      c100('C', [-10, -6], [-0.6, -3, 0]), res('R1', '330', 'C23138', [12, 0], [3.8, 0, 0]), res('R2', '10k', 'C25804', [-14, 6], [-3.6, 0, 90]),
      // Schutz der Datenleitung an der Klemme: wie an der USB-Buchse, ein Kanal genutzt
      { key: 'D', symbol: 'Power_Protection:USBLC6-2SC6', value: 'USBLC6-2SC6', footprint: 'Package_TO_SOT_SMD:SOT-23-6', lcsc: 'C7519', at: [26, 0], board: [7.4, 0.9, 0] }
    ],
    nets: [
      { name: '+5V', kind: 'power', pins: ['U.5', 'C.1', 'D.5'] }, { name: 'GND', kind: 'power', pins: ['U.1', 'U.3', 'C.2', 'R2.2', 'D.2'] },
      { name: 'PIX_IN', kind: 'port', pins: ['U.2', 'R2.1'], descr: 'Datensignal 3,3 V' }, { name: 'PIX_DRV', kind: 'local', pins: ['U.4', 'R1.1'] }, { name: 'LED_DATA', kind: 'port', pins: ['R1.2', 'D.1', 'D.6'], descr: 'Datensignal 5 V zum Streifen' }
    ],
    nc: ['D.3', 'D.4'],
    notes: ['USBLC6-2SC6 leitet Entladungen auf der Datenleitung nach 5 V und Masse ab (ein Kanal bleibt frei).', '330 Ω in der Datenleitung dämpfen Reflexionen; der erste Abschnitt zum Streifen bleibt kurz (Richtwert unter 1 m).', `Volles Weiß zieht rund ${PIXEL_MA} mA je LED (Richtwert): Helligkeit in der Firmware begrenzen oder den Streifen selbst einspeisen.`]
  }
}
/** Halter für microSD-Karten, Molex 104031-0811 (Zeichnung SD-104031-001), im SPI-Betrieb: DAT3 = CS, CMD = MOSI, DAT0 = MISO */
export function sdBlock(): CircuitBlock {
  return {
    id: 'sdcard', title: 'microSD-Karte (SPI)', descr: 'Kartenhalter mit Pull-ups und Stützkondensatoren, 3,3 V.',
    parts: [
      { key: 'J', symbol: 'Connector:Micro_SD_Card', value: 'microSD', footprint: 'Connector_Card:microSD_HC_Molex_104031-0811', lcsc: 'C585350', at: [0, 0], board: [0, 0, 0] },
      ...(['R1', 'R2', 'R3', 'R4'] as const).map((k, i) => res(k, '10k', 'C25804', [-24 + 4 * i, 12], [-6 + 1.9 * i, 8.6, 90])), // auf der Rückseite des Halters: Vor den Kontakten liegt die Karte
      c10u('C1', [20, 12], [2.2, 8.6, 90]), c100('C2', [24, 12], [4.4, 8.6, 90])
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['J.VDD', 'R1.1', 'R2.1', 'R3.1', 'R4.1', 'C1.1', 'C2.1'] }, { name: 'GND', kind: 'power', pins: ['J.VSS', 'J.SHIELD', 'C1.2', 'C2.2'] },
      { name: 'SD_CS', kind: 'port', pins: ['J.DAT3/CD', 'R1.2'] }, { name: 'SD_MOSI', kind: 'port', pins: ['J.CMD'] }, { name: 'SD_SCK', kind: 'port', pins: ['J.CLK'] }, { name: 'SD_MISO', kind: 'port', pins: ['J.DAT0', 'R2.2'] },
      { name: 'SD_D1', kind: 'local', pins: ['J.DAT1', 'R3.2'] }, { name: 'SD_D2', kind: 'local', pins: ['J.DAT2', 'R4.2'] }
    ],
    notes: ['Karten ziehen beim Schreiben kurz bis 0,2 A (Richtwert): 10 µF direkt am Halter.', 'Halter ohne Kartenerkennung. An den Platinenrand setzen, damit die Karte herausgeht. Vor dem Ausschalten die Datei schließen.']
  }
}
export const MODULE_BLOCKS = (): CircuitBlock[] => [...RELAY_BLOCKS(), motorBigBlock(), currentSenseBlock(20), currentSenseBlock(45), rfidBlock(), batteryPlugBlock(), batteryGuardBlock(0.5), batteryGuardBlock(6), ...BAT_FUSES.map(f => batteryFuseBlock(f.amps * 0.75)), chargerBlock(), buckBoostBlock(), batteryWatchBlock(), motorHvBlock(), brushedBlock(2, 4.2), qwiicBlock(), bme280Block(), imuBlock(), oledBlock(), ledStripBlock(), sdBlock()]
