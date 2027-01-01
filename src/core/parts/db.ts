// Bauteildatenbank: Datenblattwerte gängiger Bauteile.
// WICHTIG: Die eingebauten Werte sind typische Datenblattangaben und dienen als Startpunkt.
// Woher eine Zahl stammt, steht in evidence.ts: Dort genannte Felder sind im Dokument nachgelesen, alles andere ist allgemeine Kenntnis.
// Hersteller und Varianten unterscheiden sich – für kritische Auslegung am Datenblatt prüfen
// und bei Bedarf in der eigenen Bibliothek überschreiben (Quelle wird dann als „eigene" geführt).

import { EVIDENCE } from './evidence'
import { DAY, NOT_READ, gelesen, isRead } from './origin'
import type { Input } from '../calc/basis'
import type { SheetClash } from '../datasheet/feed'

export type PartClass = 'mosfet' | 'bjt' | 'diode' | 'ldo' | 'switcher' | 'psu' | 'ic' | 'mcu' | 'module' | 'resistor' | 'capacitor' | 'led' | 'other'

export interface PartData {
  mpn: string
  cls: PartClass
  desc: string
  // --- thermisch ---
  rthJA?: number   // K/W Sperrschicht → Umgebung (frei stehend bzw. Standard-Testplatine)
  rthJC?: number   // K/W Sperrschicht → Gehäuse/Kühlfahne
  rthJB?: number   // K/W Sperrschicht → Platine, Weg über die Beine ohne die Platine. Nennt das Blatt nur RθJA, darf dieser hier nicht stehen (er enthält die Platine, die eigens gerechnet wird), sondern der Wert eines Bausteins im gleichen Gehäuse
  tjMax?: number   // °C
  pTyp?: number    // W typische Eigenverlustleistung (Module, Controller)
  // --- MOSFET ---
  channel?: 'N' | 'P'
  vdsMax?: number  // V (Betrag)
  idMax?: number   // A (Betrag)
  rdsOn?: number   // mΩ bei voller Ansteuerung
  vgsDrive?: number // V, bei dem rdsOn gilt
  // --- Bipolartransistor ---
  polarity?: 'NPN' | 'PNP'
  vceMax?: number; icMax?: number; ptot?: number
  // --- Diode ---
  vrrm?: number; ifMax?: number; vf?: number
  // --- Regler / Netzteil ---
  vinMax?: number; vinMin?: number; ioutMax?: number; dropout?: number; vout?: number
  efficiency?: number // 0..1
  // --- allgemein ---
  /** höchste Betriebsspannung am Versorgungsanschluss (nicht an Mess- oder Leistungsanschlüssen, siehe pinMax) */
  vccMax?: number
  /** kurzzeitig zulässige Spannung am Versorgungsanschluss (Absolute Maximum Ratings): gilt für Stöße, nicht für den Betrieb */
  vPeak?: number
  /** kleinste Betriebsspannung am Versorgungsanschluss; darunter arbeitet das Teil nicht oder unzuverlässig */
  vccMin?: number
  /** Name des Versorgungsanschlusses, wenn er vom Üblichen (VCC, VDD …) abweicht: „VS" beim INA219 */
  supplyPin?: string
  /** Anschlüsse mit eigener Grenze: Namen durch Leerzeichen getrennt, höchste Spannung gegen Masse */
  pinMax?: { pins: string; v: number; what: string }
  /** Herkunft: Dokument, Stelle und Lesetag, sonst „allgemeine Kenntnis, Datenblatt nicht nachgelesen“ (findSeed trägt das immer ein) */
  src?: string
  /** Felder, die im Dokument unter src nachgelesen sind; alle übrigen Werte sind Richtwerte */
  read?: (keyof PartData)[]
  /** Felder aus der eigenen Bibliothek des Nutzers (withOwn) */
  /** Typ, nach dem gefragt wurde, wenn der Eintrag für einen verwandten steht (AP63200 → Daten des AP63203) */
  like?: string
  own?: (keyof PartData)[]
  /** Felder aus dem Katalogtext des bestellten Teils (parts/catalog.ts) und dessen Nummer */
  cat?: (keyof PartData)[]; catCode?: string
  // --- automatisch aus dem Datenblatt gelesen (datasheet/feed.ts) ---
  /** Felder aus dem Datenblatt und ihre Fundstelle */
  sheet?: Partial<Record<keyof PartData, string>>
  /** Größen, bei denen das Datenblatt stark von den eingebauten Daten oder vom Katalog abweicht */
  clash?: SheetClash[]
  /** absoluter Grenzwert der Sperrschicht aus dem Blatt (°C), wenn es keine Betriebsgrenze nennt: Er kann eine Grenze senken, nie heben */
  tjAbs?: number
  /** höchste Gate-Source-Spannung (V, Betrag); Rds(on) höchstens je Gate-Spannung, kleinste zuerst */
  vgsMax?: number; rdsAt?: { vgs: number; mohm: number; from: string; /** eingebauter Wert, nicht aus dem Blatt */ old?: true }[]
  /** Rds(on) kennt nur das Datenblatt: Ohne bekannte Gate-Spannung ist er eine Untergrenze */
  rdsOnly?: true
  /** idMax gilt bei 25 °C Gehäusetemperatur; Dauerstrom bei 25 °C Umgebung (A) */
  idCase?: true; idAmb?: number
  /** Dauerstrom höchstens je Gate-Spannung (A), kleinste zuerst; amb: bei 25 °C Umgebung */
  idAt?: { vgs: number; a: number; amb?: number; from: string }[]
  /** Gate-Ladung höchstens und typisch (C) bei at Volt, Eingangskapazität (F), Schwelle (V); Ladung beim Umschalten (nC); Ausgangskapazität (pF) */
  gate?: { qg: number; typ: number; at: number; ciss?: number; vth?: number; from: string }
  swing?: { nC: number; whole: boolean; /** Höchstwert, nicht nur typisch */ firm?: true; from: string }; cossPf?: { v: number; from: string }
  /** Diode: größte Flussspannung je Strom; LED: kleinste und größte */
  vfAt?: { i: number; v: number; from: string }[]; vfBand?: [number, number]
  /** Referenz am Rückführeingang (V), feste Schaltfrequenz (Hz), Ruhestrom (mA) beim Ausgangsstrom load (A) */
  vref?: { min?: number; typ: number; max?: number; from: string }; fswHz?: { v: number; from: string }; iqMa?: { typ: number; max?: number; load: number; from: string }
  /** adressierbare LED: höchste Stromaufnahme (A) */
  ledAmps?: { a: number; from: string }
  note?: string
  /** Anschlussbelegung je Gehäuse laut Datenblatt */
  pinout?: Pinout[]
}

interface Seed extends PartData { re: RegExp }

const mos = (mpn: string, re: RegExp, channel: 'N' | 'P', vdsMax: number, idMax: number, rdsOn: number, vgsDrive: number, rthJC: number | undefined, rthJA: number, tjMax: number, desc: string): Seed =>
  ({ mpn, re, cls: 'mosfet', channel, vdsMax, idMax, rdsOn, vgsDrive, rthJC, rthJA, tjMax, desc })
const bjt = (mpn: string, re: RegExp, polarity: 'NPN' | 'PNP', vceMax: number, icMax: number, ptot: number, rthJA: number, tjMax: number, desc: string, rthJC?: number): Seed =>
  ({ mpn, re, cls: 'bjt', polarity, vceMax, icMax, ptot, rthJA, rthJC, tjMax, desc })
const dio = (mpn: string, re: RegExp, vrrm: number, ifMax: number, vf: number, rthJA: number, tjMax: number, desc: string): Seed =>
  ({ mpn, re, cls: 'diode', vrrm, ifMax, vf, rthJA, tjMax, desc })

const SEEDS: Seed[] = [
  // ---------------- MOSFETs ----------------
  mos('IRF4905', /IRF4905/, 'P', 55, 74, 20, 10, 0.75, 62, 175, 'P-Kanal-Leistungs-MOSFET, TO-220'),
  mos('IRF9540N', /IRF9540/, 'P', 100, 23, 117, 10, 1.1, 62, 175, 'P-Kanal-Leistungs-MOSFET, TO-220'),
  mos('IRF5305', /IRF5305/, 'P', 55, 31, 60, 10, 1.4, 62, 175, 'P-Kanal-Leistungs-MOSFET, TO-220'),
  mos('IRFZ44N', /IRFZ44/, 'N', 55, 49, 17.5, 10, 1.5, 62, 175, 'N-Kanal-Leistungs-MOSFET, TO-220'),
  mos('IRLZ44N', /IRLZ44/, 'N', 55, 47, 22, 10, 1.4, 62, 175, 'N-Kanal-Logic-Level-MOSFET, TO-220'),
  mos('IRLZ34N', /IRLZ34/, 'N', 55, 30, 35, 10, 2.2, 62, 175, 'N-Kanal-Logic-Level-MOSFET, TO-220'),
  mos('IRF540N', /IRF540/, 'N', 100, 33, 44, 10, 1.15, 62, 175, 'N-Kanal-Leistungs-MOSFET, TO-220'),
  mos('IRF3205', /IRF3205/, 'N', 55, 75, 8, 10, 0.75, 62, 175, 'N-Kanal-Leistungs-MOSFET, TO-220 (Strom durch Gehäuse begrenzt)'),
  mos('IRLB8721', /IRLB8721/, 'N', 30, 62, 8.7, 10, 2.3, 62, 175, 'N-Kanal-Logic-Level-MOSFET, TO-220'),
  mos('IRLR7843', /IRLR7843/, 'N', 30, 30, 3.3, 10, 1.05, 50, 175, 'N-Kanal-Logic-Level-MOSFET, DPAK (Strom durch Gehäuse begrenzt)'),
  mos('AO3400', /AO3400/, 'N', 30, 5.7, 28, 10, undefined, 100, 150, 'N-Kanal-MOSFET, SOT-23'),
  mos('AO3401', /AO3401/, 'P', 30, 4, 50, 10, undefined, 100, 150, 'P-Kanal-MOSFET, SOT-23'),
  mos('SUD50P04-08', /SUD50P04-08/, 'P', 40, 50, 8.1, 10, undefined, 50, 150, 'P-Kanal-Leistungs-MOSFET, DPAK (RthJA auf 1 Zoll² Kupfer)'),
  mos('SQD50P06-15L', /SQD50P06-15L/, 'P', 60, 50, 15.5, 10, undefined, 50, 175, 'P-Kanal-Leistungs-MOSFET, DPAK (RthJA auf 1 Zoll² Kupfer)'),
  mos('SQD50P08-25L', /SQD50P08-25L/, 'P', 80, 50, 25, 10, undefined, 50, 175, 'P-Kanal-Leistungs-MOSFET, DPAK (RthJA auf 1 Zoll² Kupfer)'),
  mos('AO3422', /AO3422/, 'N', 55, 2.1, 160, 4.5, undefined, 150, 150, 'N-Kanal-MOSFET, SOT-23'),
  mos('SSM3K2615R', /SSM3K2615R/, 'N', 60, 2, 580, 3.3, undefined, 125, 150, 'N-Kanal-MOSFET, SOT-23F (RthJA auf 1 Zoll² Kupfer)'),
  mos('IRLR3636', /IRLR3636/, 'N', 60, 50, 6.8, 10, undefined, 50, 175, 'N-Kanal-Logic-Level-MOSFET, DPAK (Strom durch Gehäuse begrenzt, RthJA auf 1 Zoll² Kupfer)'),
  mos('SI2302', /SI2302/, 'N', 20, 2.6, 85, 4.5, undefined, 150, 150, 'N-Kanal-MOSFET, SOT-23'),
  mos('2N7002', /2N7002/, 'N', 60, 0.115, 5000, 10, undefined, 350, 150, 'N-Kanal-Kleinsignal-MOSFET, SOT-23'),
  mos('BSS138', /BSS138/, 'N', 50, 0.22, 3500, 10, undefined, 350, 150, 'N-Kanal-Kleinsignal-MOSFET, SOT-23'),
  mos('2N7000', /2N7000/, 'N', 60, 0.2, 5000, 10, undefined, 312, 150, 'N-Kanal-Kleinsignal-MOSFET, TO-92'),
  mos('BS170', /BS170/, 'N', 60, 0.5, 5000, 10, undefined, 150, 150, 'N-Kanal-Kleinsignal-MOSFET, TO-92'),
  mos('IRF520N', /IRF520/, 'N', 100, 9.7, 200, 10, 3.1, 62, 175, 'N-Kanal-Leistungs-MOSFET, TO-220'),
  mos('IRF640N', /IRF640/, 'N', 200, 18, 150, 10, 1.0, 62, 175, 'N-Kanal-Leistungs-MOSFET 200 V, TO-220'),
  mos('IRF740', /IRF740(?!\d)/, 'N', 400, 10, 550, 10, 1.0, 62, 150, 'N-Kanal-Hochvolt-MOSFET 400 V, TO-220'),
  mos('IRF840', /IRF840(?!\d)/, 'N', 500, 8, 850, 10, 1.0, 62, 150, 'N-Kanal-Hochvolt-MOSFET 500 V, TO-220'),
  mos('IRF3710', /IRF3710/, 'N', 100, 57, 23, 10, 0.75, 62, 175, 'N-Kanal-Leistungs-MOSFET, TO-220'),
  mos('IRF1404', /IRF1404/, 'N', 40, 75, 4, 10, 0.45, 62, 175, 'N-Kanal-Leistungs-MOSFET, TO-220 (Strom durch Gehäuse begrenzt)'),
  mos('IRF1405', /IRF1405/, 'N', 55, 75, 5.3, 10, 0.45, 62, 175, 'N-Kanal-Leistungs-MOSFET, TO-220 (Strom durch Gehäuse begrenzt)'),
  mos('IRLB3034', /IRLB3034/, 'N', 40, 195, 1.7, 10, 0.4, 62, 175, 'N-Kanal-Logic-Level-MOSFET, TO-220'),
  mos('IRFB4110', /IRFB4110/, 'N', 100, 120, 3.7, 10, 0.4, 62, 175, 'N-Kanal-Leistungs-MOSFET 100 V, TO-220'),
  mos('IRFP250N', /IRFP250/, 'N', 200, 30, 75, 10, 0.7, 40, 175, 'N-Kanal-Leistungs-MOSFET, TO-247'),
  mos('IRFP260N', /IRFP260/, 'N', 200, 50, 40, 10, 0.5, 40, 175, 'N-Kanal-Leistungs-MOSFET, TO-247'),
  mos('STP55NF06', /STP55NF06/, 'N', 60, 50, 18, 10, 1.36, 62.5, 175, 'N-Kanal-Leistungs-MOSFET, TO-220'),
  mos('IRLML6344', /IRLML6344/, 'N', 30, 5, 29, 4.5, undefined, 100, 150, 'N-Kanal-Logic-Level-MOSFET, SOT-23'),
  mos('IRLML2502', /IRLML2502/, 'N', 20, 4.2, 45, 4.5, undefined, 100, 150, 'N-Kanal-Logic-Level-MOSFET, SOT-23'),
  mos('IRLML6402', /IRLML6402/, 'P', 20, 3.7, 65, 4.5, undefined, 100, 150, 'P-Kanal-MOSFET, SOT-23'),
  mos('SI2301', /SI2301/, 'P', 20, 2.3, 130, 4.5, undefined, 150, 150, 'P-Kanal-MOSFET, SOT-23'),
  mos('AO3407', /AO3407/, 'P', 30, 4.1, 52, 10, undefined, 100, 150, 'P-Kanal-MOSFET, SOT-23'),
  mos('AO4407', /AO4407/, 'P', 30, 12, 13, 10, undefined, 75, 150, 'P-Kanal-MOSFET, SO-8'),
  mos('DMG2305UX', /DMG2305/, 'P', 20, 4.2, 52, 4.5, undefined, 90, 150, 'P-Kanal-MOSFET, SOT-23'),
  mos('BSS84', /BSS84/, 'P', 50, 0.13, 10000, 5, undefined, 350, 150, 'P-Kanal-Kleinsignal-MOSFET, SOT-23'),
  // ---------------- Bipolartransistoren ----------------
  bjt('BC547', /BC54[6-9]/, 'NPN', 45, 0.1, 0.625, 200, 150, 'NPN-Kleinsignaltransistor, TO-92'),
  bjt('BC557', /BC55[6-9]/, 'PNP', 45, 0.1, 0.625, 200, 150, 'PNP-Kleinsignaltransistor, TO-92'),
  bjt('BC337', /BC33[78]/, 'NPN', 45, 0.8, 0.625, 200, 150, 'NPN-Transistor, TO-92'),
  bjt('BC327', /BC32[78]/, 'PNP', 45, 0.8, 0.625, 200, 150, 'PNP-Transistor, TO-92'),
  bjt('2N2222', /(2N|PN|MMBT)2222/, 'NPN', 40, 0.6, 0.625, 200, 150, 'NPN-Schalttransistor'),
  bjt('2N3904', /(2N|MMBT)3904/, 'NPN', 40, 0.2, 0.625, 200, 150, 'NPN-Kleinsignaltransistor'),
  bjt('2N3906', /(2N|MMBT)3906/, 'PNP', 40, 0.2, 0.625, 200, 150, 'PNP-Kleinsignaltransistor'),
  bjt('BC817', /BC817/, 'NPN', 45, 0.5, 0.225, 556, 150, 'NPN-Transistor, SOT-23'),
  bjt('BC807', /BC807/, 'PNP', 45, 0.5, 0.25, 500, 150, 'PNP-Transistor, SOT-23'),
  bjt('TIP120', /TIP12[012]/, 'NPN', 60, 5, 65, 62.5, 150, 'NPN-Darlington, TO-220', 1.92),
  bjt('BD139', /BD13[579]/, 'NPN', 80, 1.5, 12.5, 100, 150, 'NPN-Transistor, TO-126', 10),
  bjt('BD140', /BD1(36|38|40)/, 'PNP', 80, 1.5, 12.5, 100, 150, 'PNP-Transistor, TO-126', 10),
  bjt('TIP31C', /TIP31/, 'NPN', 100, 3, 40, 62.5, 150, 'NPN-Leistungstransistor, TO-220', 3.125),
  bjt('TIP32C', /TIP32/, 'PNP', 100, 3, 40, 62.5, 150, 'PNP-Leistungstransistor, TO-220', 3.125),
  bjt('TIP41C', /TIP41/, 'NPN', 100, 6, 65, 57, 150, 'NPN-Leistungstransistor, TO-220', 1.67),
  bjt('TIP42C', /TIP42/, 'PNP', 100, 6, 65, 57, 150, 'PNP-Leistungstransistor, TO-220', 1.67),
  bjt('TIP127', /TIP12[567]/, 'PNP', 100, 5, 65, 62.5, 150, 'PNP-Darlington, TO-220', 1.92),
  bjt('BC847', /BC84[6-9]/, 'NPN', 45, 0.1, 0.225, 556, 150, 'NPN-Kleinsignaltransistor, SOT-23'),
  bjt('BC857', /BC85[6-9]/, 'PNP', 45, 0.1, 0.225, 556, 150, 'PNP-Kleinsignaltransistor, SOT-23'),
  bjt('SS8050', /SS8050/, 'NPN', 25, 1.5, 1, 125, 150, 'NPN-Transistor 1,5 A, TO-92'),
  bjt('S8050', /S8050/, 'NPN', 25, 0.5, 0.3, 417, 150, 'NPN-Transistor, SOT-23'),
  bjt('S8550', /S8550/, 'PNP', 25, 0.5, 0.3, 417, 150, 'PNP-Transistor, SOT-23'),
  bjt('2N5551', /(2N|MMBT)5551/, 'NPN', 160, 0.6, 0.625, 200, 150, 'NPN-Hochvolt-Kleinsignaltransistor'),
  bjt('2N5401', /(2N|MMBT)5401/, 'PNP', 150, 0.6, 0.625, 200, 150, 'PNP-Hochvolt-Kleinsignaltransistor'),
  // ---------------- Dioden ----------------
  dio('1N4007', /1N400[1-7]/, 1000, 1, 1.1, 50, 150, 'Gleichrichterdiode 1 A, DO-41'),
  dio('1N4148', /1N4148|1N914|LL4148/, 100, 0.15, 1.0, 350, 175, 'Kleinsignaldiode'),
  dio('1N5819', /1N581[789]/, 40, 1, 0.6, 50, 125, 'Schottky-Diode 1 A, DO-41'),
  dio('1N5822', /1N582[012]/, 40, 3, 0.525, 40, 125, 'Schottky-Diode 3 A, DO-201'),
  dio('SS16', /SS16\b/, 60, 1, 0.7, 88, 150, 'Schottky-Diode 1 A 60 V, SMA'),
  dio('SS14', /SS1[2-6]\b|SS1[2-6]$/, 40, 1, 0.5, 88, 125, 'Schottky-Diode 1 A, SMA'),
  dio('SS36', /SS36\b/, 60, 3, 0.7, 55, 125, 'Schottky-Diode 3 A 60 V, SMA'),
  dio('SS56', /SS56\b/, 60, 5, 0.7, 50, 150, 'Schottky-Diode 5 A 60 V, SMA'),
  dio('B560C', /B560C/, 60, 5, 0.7, 50, 150, 'Schottky-Diode 5 A 60 V, SMC'),
  dio('SBR8U60P5', /SBR8U60P5/, 60, 8, 0.53, 60, 150, 'Schottky-Diode 8 A 60 V, PowerDI-5'),
  dio('SS34', /SS3[2-6]\b|SS3[2-6]$/, 40, 3, 0.5, 55, 125, 'Schottky-Diode 3 A, SMA/SMC'),
  dio('M7', /^M7$|(?<![A-Z0-9])S1M\b/, 1000, 1, 1.1, 75, 150, 'Gleichrichterdiode 1 A, SMA'),
  dio('B5819W', /B5819W|MBR0540/, 40, 1, 0.6, 250, 125, 'Schottky-Diode, SOD-123'),
  dio('1N5408', /1N540[0-8]/, 1000, 3, 1.2, 20, 150, 'Gleichrichterdiode 3 A, DO-201'),
  dio('UF4007', /UF400[1-7]/, 1000, 1, 1.7, 60, 150, 'Ultraschnelle Gleichrichterdiode 1 A, DO-41'),
  dio('FR107', /FR10[1-7]/, 1000, 1, 1.3, 50, 150, 'Schnelle Gleichrichterdiode 1 A, DO-41'),
  dio('US1M', /US1M/, 1000, 1, 1.7, 75, 150, 'Ultraschnelle Diode 1 A, SMA'),
  dio('SS54', /SS5[2-6]\b|SS5[2-6]$/, 40, 5, 0.55, 30, 125, 'Schottky-Diode 5 A, SMC'),
  dio('BAT54', /BAT54/, 30, 0.2, 0.8, 500, 125, 'Kleinsignal-Schottky-Diode, SOT-23'),
  dio('BAV99', /BAV99/, 70, 0.215, 1.25, 500, 150, 'Doppel-Schaltdiode, SOT-23'),
  { mpn: 'MBR1045', re: /MBR1045/, cls: 'diode', desc: 'Schottky-Diode 10 A, TO-220', vrrm: 45, ifMax: 10, vf: 0.57, rthJC: 2, rthJA: 60, tjMax: 150 },
  { mpn: 'MBR20100CT', re: /MBR20100/, cls: 'diode', desc: 'Doppel-Schottky-Diode 2×10 A, TO-220', vrrm: 100, ifMax: 20, vf: 0.8, rthJC: 2, rthJA: 60, tjMax: 150 },
  // ---------------- Linearregler ----------------
  { mpn: 'AMS1117', re: /(AMS|LM|LD|NCP|TLV|AZ|SPX|AP)1117(?!LV)/, cls: 'ldo', desc: 'Linearregler 1 A', vinMax: 15, ioutMax: 1, dropout: 1.3, rthJA: 90, rthJC: 15, tjMax: 125 },
  { mpn: 'LM7805', re: /(?<![A-Z0-9])(LM|L|MC|UA|KA)?78(05|06|08|09|10|12|15|18|24)(ACV|CV|CT|C|A)?(?![0-9-])/, cls: 'ldo', desc: 'Linearregler 1,5 A, TO-220', vinMax: 35, ioutMax: 1.5, dropout: 2, rthJA: 50, rthJC: 5, tjMax: 125 },
  { mpn: 'TLV1117LV', re: /TLV1117LV/, cls: 'ldo', desc: 'LDO 1 A für 5 V, SOT-223', vinMin: 2, vinMax: 5.5, ioutMax: 1, tjMax: 125 },
  { mpn: '78M05', re: /(?<![A-Z0-9])(LM|L|MC|UA|KA|CJ)?78M(05|06|08|09|10|12|15|18)/, cls: 'ldo', desc: 'Linearregler 500 mA', vinMax: 35, ioutMax: 0.5, dropout: 2, tjMax: 125 },
  { mpn: '78L05', re: /78L(05|06|08|09|10|12|15)/, cls: 'ldo', desc: 'Linearregler 100 mA', vinMax: 30, ioutMax: 0.1, dropout: 1.7, rthJA: 200, tjMax: 125 },
  { mpn: 'LM317', re: /LM317/, cls: 'ldo', desc: 'Einstellbarer Linearregler 1,5 A', vinMax: 40, ioutMax: 1.5, dropout: 3, rthJA: 50, rthJC: 5, tjMax: 125 },
  { mpn: 'AP2112K', re: /AP2112/, cls: 'ldo', desc: 'LDO 600 mA, SOT-23-5', vinMax: 6, ioutMax: 0.6, dropout: 0.25, tjMax: 125 },
  { mpn: 'ME6211', re: /ME6211/, cls: 'ldo', desc: 'LDO 500 mA, SOT-23-5', vinMax: 6, ioutMax: 0.5, dropout: 0.26, tjMax: 125 },
  { mpn: 'HT7333', re: /HT73(30|33|50)/, cls: 'ldo', desc: 'LDO 250 mA', vinMax: 12, ioutMax: 0.25, dropout: 0.09, tjMax: 125 },
  { mpn: 'MCP1700', re: /MCP170[023]/, cls: 'ldo', desc: 'LDO 250 mA', vinMax: 6, ioutMax: 0.25, dropout: 0.18, tjMax: 125 },
  { mpn: 'XC6206', re: /XC6206/, cls: 'ldo', desc: 'LDO 200 mA, SOT-23', vinMax: 6, ioutMax: 0.2, dropout: 0.25, rthJA: 250, tjMax: 125 },
  { mpn: 'LP2985', re: /LP2985/, cls: 'ldo', desc: 'LDO 150 mA, SOT-23-5', vinMax: 16, ioutMax: 0.15, dropout: 0.28, tjMax: 125 },
  { mpn: 'MIC5219', re: /MIC5219/, cls: 'ldo', desc: 'LDO 500 mA, SOT-23-5', vinMax: 12, ioutMax: 0.5, dropout: 0.5, tjMax: 125 },
  { mpn: 'RT9013', re: /RT9013/, cls: 'ldo', desc: 'LDO 500 mA, SOT-23-5', vinMax: 5.5, ioutMax: 0.5, dropout: 0.25, tjMax: 125 },
  { mpn: 'TLV702', re: /TLV702|TLV733/, cls: 'ldo', desc: 'LDO 300 mA', vinMax: 5.5, ioutMax: 0.3, dropout: 0.175, tjMax: 125 },
  { mpn: 'TLV757P', re: /TLV75[57]\d\dP|TLV757/, cls: 'ldo', desc: 'LDO 1 A', vinMin: 1.45, vinMax: 5.5, ioutMax: 1, tjMax: 125 },
  { mpn: 'TPS7A05', re: /TPS7A05/, cls: 'ldo', desc: 'LDO 200 mA mit 1 µA Ruhestrom', vinMin: 1.4, vinMax: 5.5, ioutMax: 0.2, tjMax: 125 },
  { mpn: 'TPS7A20', re: /TPS7A20/, cls: 'ldo', desc: 'Rauscharmer LDO 300 mA', vinMin: 1.6, vinMax: 6, ioutMax: 0.3, tjMax: 125 },
  { mpn: 'RT9080', re: /RT9080/, cls: 'ldo', desc: 'LDO 600 mA mit 2 µA Ruhestrom', vinMin: 1.2, vinMax: 5.5, ioutMax: 0.6, tjMax: 125 },
  { mpn: 'TPS795', re: /TPS795/, cls: 'ldo', desc: 'Rauscharmer LDO 500 mA', vinMin: 2.7, vinMax: 5.5, ioutMax: 0.5, dropout: 0.11, tjMax: 125 },
  { mpn: 'AP2210', re: /AP2210/, cls: 'ldo', desc: 'LDO 300 mA', vinMin: 2.5, vinMax: 13.2, ioutMax: 0.3, dropout: 0.25, tjMax: 125 },
  { mpn: 'MIC5504', re: /MIC550[1-4]/, cls: 'ldo', desc: 'LDO 300 mA', vinMin: 2.5, vinMax: 5.5, ioutMax: 0.3, tjMax: 125 },
  { mpn: 'SPX3819', re: /SPX3819/, cls: 'ldo', desc: 'LDO 500 mA', vinMin: 2.5, vinMax: 16, ioutMax: 0.5, dropout: 0.34, tjMax: 125 },
  { mpn: 'LM3490', re: /LM3490/, cls: 'ldo', desc: 'LDO 100 mA', ioutMax: 0.1, tjMax: 125, note: 'Grenze der Eingangsspannung bitte aus dem Datenblatt eintragen' },
  { mpn: 'LM2937', re: /LM2937/, cls: 'ldo', desc: 'LDO 500 mA für Kfz, TO-220', vinMax: 26, ioutMax: 0.5, dropout: 0.5, rthJA: 50, rthJC: 3, tjMax: 125 },
  { mpn: 'LM7905', re: /(?<![A-Z0-9])(LM|L|MC|UA|KA)?79(05|06|08|09|12|15|18|24)(ACV|CV|CT|C|A)?(?![0-9-])/, cls: 'ldo', desc: 'Negativ-Linearregler 1,5 A, TO-220', vinMax: 35, ioutMax: 1.5, dropout: 2, rthJA: 50, rthJC: 5, tjMax: 125, note: 'Spannungen als Betrag' },
  { mpn: 'LM337', re: /LM337/, cls: 'ldo', desc: 'Einstellbarer Negativ-Linearregler 1,5 A', vinMax: 40, ioutMax: 1.5, dropout: 3, rthJA: 50, rthJC: 4, tjMax: 125, note: 'Spannungen als Betrag' },
  { mpn: 'TP4056', re: /TP4056|TP4054/, cls: 'ldo', desc: 'Li-Ion-Linearlader 1 A', vinMax: 8, ioutMax: 1, dropout: 0.3, rthJA: 40, tjMax: 125, note: 'Ladestrom über RPROG; Verlust (Vin − Vakku) · I, bei 5 V und 1 A bis über 1,5 W' },
  { mpn: 'MCP73831', re: /MCP7383[12]/, cls: 'ldo', desc: 'Li-Ion-Linearlader 500 mA, SOT-23-5', vinMax: 6, ioutMax: 0.5, dropout: 0.3, rthJA: 230, tjMax: 125 },
  // ---------------- Schaltregler-Module / Netzteile ----------------
  { mpn: 'K78xx-1000R3', re: /K78\d\d-?1000/, cls: 'switcher', desc: 'Schaltregler-Modul 1 A (Ersatz für 78xx)', vinMax: 36, ioutMax: 1, efficiency: 0.9, tjMax: 105, note: 'Betriebstemperatur bis 85 °C Umgebung' },
  { mpn: 'K78xx-500R3', re: /K78\d\d-?500/, cls: 'switcher', desc: 'Schaltregler-Modul 0,5 A (Ersatz für 78xx)', vinMax: 36, ioutMax: 0.5, efficiency: 0.9, tjMax: 105 },
  { mpn: 'LM2596', re: /LM2596/, cls: 'switcher', desc: 'Abwärtswandler 3 A', vinMax: 40, ioutMax: 3, efficiency: 0.8, rthJA: 50, rthJC: 2, tjMax: 125 },
  { mpn: 'MP1584', re: /MP1584/, cls: 'switcher', desc: 'Abwärtswandler 3 A', vinMax: 28, ioutMax: 3, efficiency: 0.88, rthJA: 50, tjMax: 125 },
  { mpn: 'LM2576', re: /LM2576/, cls: 'switcher', desc: 'Abwärtswandler 3 A, 52 kHz', vinMax: 40, ioutMax: 3, efficiency: 0.77, rthJA: 45, rthJC: 2, tjMax: 125, note: 'HV-Variante bis 60 V' },
  { mpn: 'MP2307', re: /MP2307/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 3 A, SO-8', vinMax: 23, ioutMax: 3, efficiency: 0.9, tjMax: 150 },
  { mpn: 'TPS54331', re: /TPS54331/, cls: 'switcher', desc: 'Abwärtswandler 3 A', vinMax: 28, ioutMax: 3, efficiency: 0.88, tjMax: 150 },
  { mpn: 'TPS5430', re: /TPS5430(?!\d)/, cls: 'switcher', desc: 'Abwärtswandler 3 A', vinMax: 36, ioutMax: 3, efficiency: 0.88, tjMax: 150 },
  { mpn: 'TPS54302', re: /TPS54302(?!\d)/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 3 A', vinMax: 28, ioutMax: 3, efficiency: 0.88, tjMax: 125 },
  { mpn: 'LMR33630', re: /LMR3363/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 3 A', vinMax: 36, ioutMax: 3, efficiency: 0.9, tjMax: 150 },
  { mpn: 'AP63203', re: /AP6320[0-5]/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 2 A, SOT-23-6', vinMax: 32, ioutMax: 2, efficiency: 0.9, rthJA: 89, rthJB: 35, tjMax: 125, note: 'RθJA 89 K/W auf einseitiger Platine mit kleinsten Pads, RθJC 39 K/W (Diodes DS41326 Rev. 3-2, S. 4). RθJB nennt das Blatt nicht: 35 K/W vom TPS54302 im gleichen Gehäuse (TI SLVSDG6C, Thermal Information)' },
  { mpn: 'SY8089', re: /SY8089/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 2 A, SOT-23-5', vinMax: 5.5, ioutMax: 2, efficiency: 0.9, tjMax: 150 },
  { mpn: 'XL4015', re: /XL4015/, cls: 'switcher', desc: 'Abwärtswandler 5 A, TO-263', vinMax: 36, ioutMax: 5, efficiency: 0.9, tjMax: 125 },
  { mpn: 'XL1509', re: /XL1509/, cls: 'switcher', desc: 'Abwärtswandler 2 A, SO-8', vinMax: 40, ioutMax: 2, efficiency: 0.85, tjMax: 125 },
  { mpn: 'MT3608', re: /MT3608(?!L)/, cls: 'switcher', desc: 'Aufwärtswandler (Boost), SOT-23-6', vinMax: 24, ioutMax: 1, efficiency: 0.9, tjMax: 125, note: 'Schalterstrom 4 A; Ausgangsstrom hängt vom Spannungsverhältnis ab' },
  // MT3608L: Pin 6 ist die Stromgrenze (OC) statt „nicht belegt"; veröffentlichte Angaben zur Eingangsspannung widersprechen sich (16 oder 24 V)
  { mpn: 'MT3608L', re: /MT3608L/, cls: 'switcher', desc: 'Aufwärtswandler (Boost), SOT-23-6', efficiency: 0.9, tjMax: 125, note: 'Höchste Eingangsspannung je nach Datenblattausgabe 16 oder 24 V – bitte am eigenen Datenblatt prüfen' },
  { mpn: 'LT1930', re: /LT1930/, cls: 'switcher', desc: 'Aufwärtswandler (Boost), SOT-23-5', tjMax: 125, note: 'Grenze der Eingangsspannung bitte aus dem Datenblatt eintragen' },
  { mpn: 'LT1373', re: /LT137[1-3]/, cls: 'switcher', desc: 'Aufwärtswandler (Boost)', tjMax: 125, note: 'Grenze der Eingangsspannung bitte aus dem Datenblatt eintragen' },
  { mpn: 'LT3481', re: /LT3481/, cls: 'switcher', desc: 'Abwärtswandler 2 A', ioutMax: 2, tjMax: 125, note: 'Grenze der Eingangsspannung bitte aus dem Datenblatt eintragen' },
  { mpn: 'AP3441', re: /AP3441/, cls: 'switcher', desc: 'Synchroner Abwärtswandler', tjMax: 125, note: 'Grenze der Eingangsspannung bitte aus dem Datenblatt eintragen' },
  { mpn: 'TPS62903', re: /TPS62903/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 3 A', vinMin: 3, vinMax: 17, ioutMax: 3, tjMax: 150 },
  { mpn: 'TPS62902', re: /TPS62902/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 2 A', vinMin: 3, vinMax: 17, ioutMax: 2, tjMax: 150 },
  { mpn: 'TPS54360', re: /TPS54360/, cls: 'switcher', desc: 'Abwärtswandler 3,5 A bis 60 V', vinMin: 4.5, vinMax: 60, ioutMax: 3.5, tjMax: 150 },
  { mpn: 'LMR38020', re: /LMR38020/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 2 A bis 80 V', vinMin: 4.2, vinMax: 80, ioutMax: 2, tjMax: 150 },
  { mpn: 'TLV62568', re: /TLV62568/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 1 A', vinMin: 2.5, vinMax: 5.5, ioutMax: 1, tjMax: 125 },
  { mpn: 'TPS61088', re: /TPS61088/, cls: 'switcher', desc: 'Aufwärtswandler (Boost), 10-A-Schalter', vinMin: 2.7, vinMax: 12, tjMax: 125, note: 'Ausgangsstrom hängt vom Spannungsverhältnis ab' },
  { mpn: 'TLV62569', re: /TLV62569/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 2 A', vinMin: 2.5, vinMax: 5.5, ioutMax: 2, tjMax: 125 },
  { mpn: 'TPS54202', re: /TPS54202(?!\d)/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 2 A, 4,5 … 28 V', vinMin: 4.5, vinMax: 28, ioutMax: 2, tjMax: 150 },
  { mpn: 'LM3671', re: /LM3671/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 600 mA', vinMin: 2.7, vinMax: 5.5, ioutMax: 0.6, tjMax: 125 },
  { mpn: 'TPS6303x', re: /TPS6303[01]/, cls: 'switcher', desc: 'Auf-/Abwärtswandler mit einer Drossel', vinMin: 1.8, vinMax: 5.5, tjMax: 125 },
  { mpn: 'R-78E', re: /R-?78E/, cls: 'switcher', desc: 'Schaltregler-Modul 0,5 A (RECOM, Ersatz für 78xx)', vinMax: 28, ioutMax: 0.5, efficiency: 0.9, tjMax: 105 },
  { mpn: 'IRM-30', re: /IRM-?30-?(\d+)/, cls: 'psu', desc: 'AC/DC-Printnetzteil 30 W (Mean Well)', efficiency: 0.86, tjMax: 85, note: 'Volle Leistung bis 50 °C Umgebung, darüber Derating bis 70 °C' },
  { mpn: 'IRM-20', re: /IRM-?20-?(\d+)/, cls: 'psu', desc: 'AC/DC-Printnetzteil 20 W (Mean Well)', efficiency: 0.84, tjMax: 85 },
  { mpn: 'IRM-10', re: /IRM-?10-?(\d+)/, cls: 'psu', desc: 'AC/DC-Printnetzteil 10 W (Mean Well)', efficiency: 0.8, tjMax: 85 },
  { mpn: 'IRM-05', re: /IRM-?0?5-?(\d+)/, cls: 'psu', desc: 'AC/DC-Printnetzteil 5 W (Mean Well)', efficiency: 0.76, tjMax: 85 },
  { mpn: 'HLK-PM', re: /HLK-?(PM|5M|10M)/, cls: 'psu', desc: 'AC/DC-Printnetzteil (Hi-Link)', efficiency: 0.72, tjMax: 85 },
  // ---------------- ICs, Controller, Module ----------------
  { mpn: 'MCP1416', re: /MCP141[56](?!R)/, cls: 'ic', desc: 'MOSFET-Gate-Treiber 1,5 A, SOT-23-5', vccMin: 4.5, vccMax: 18, tjMax: 150, note: 'MCP1415 invertiert, MCP1416 nicht; die Varianten mit R am Ende haben eine andere Pinfolge' },
  { mpn: 'DRV8871', re: /DRV8871/, cls: 'ic', desc: 'H-Brücke 3,6 A Spitze, 6,5 … 45 V', vccMax: 45, vPeak: 50, tjMax: 150, note: 'Dauerstrom durch Erwärmung begrenzt (rund 2 A auf FR-4); Stromgrenze 64 kV / R am Pin ILIM' },
  { mpn: 'TC4427', re: /TC442[0-9]|MCP140[67]/, cls: 'ic', desc: 'MOSFET-Gate-Treiber', vccMax: 18, tjMax: 150 },
  // LVC mit mehreren Gattern geht nur bis 3,6 V; Ausnahmen bis 5,5 V: Open-Drain 06/07, Pegelwandler x245 mit zwei Versorgungen, Einzelgatter (74LVC1G…, ohne Eintrag)
  { mpn: '74LVC245', re: /74LVC(H|R)?(?!0[67](?!\d))(?!C?[34]245)\d{2,5}/, cls: 'ic', desc: 'Logik-IC (3,3-V-Reihe)', vccMax: 3.6, tjMax: 150, pTyp: 0.01, note: 'Eingänge sind bis 5,5 V fest, die Versorgung nicht' },
  { mpn: 'SN74LVC07A', re: /74LVC0[67](?!\d)/, cls: 'ic', desc: 'Logik-IC mit offenem Drain', vccMin: 1.65, vccMax: 5.5, tjMax: 150, pTyp: 0.01 },
  { mpn: '74HC125', re: /74HC\d{2,4}/, cls: 'ic', desc: 'Logik-IC der Reihe 74HC, 2 bis 6 V', vccMax: 6, tjMax: 150, pTyp: 0.01 },
  { mpn: '74AHCT125', re: /74(AHCT|HCT|LVC|AHC)\d{2,4}/, cls: 'ic', desc: 'Logik-IC', vccMax: 5.5, tjMax: 150, pTyp: 0.01 },
  { mpn: 'NE555', re: /(NE|LM|TLC)555/, cls: 'ic', desc: 'Timer-IC', vccMax: 16, tjMax: 150, pTyp: 0.05 },
  { mpn: 'ULN2003', re: /ULN200[34]|ULN2803/, cls: 'ic', desc: 'Darlington-Treiber-Array', vccMax: 50, tjMax: 150 },
  { mpn: 'STM32', re: /STM32[A-Z]\d/, cls: 'mcu', desc: 'STM32-Mikrocontroller', vccMax: 3.6, tjMax: 125, pTyp: 0.1 },
  { mpn: 'ATmega328P', re: /ATMEGA\d+/, cls: 'mcu', desc: 'AVR-Mikrocontroller', vccMax: 5.5, tjMax: 125, pTyp: 0.06 },
  { mpn: 'RP2040', re: /RP2040|RP2350/, cls: 'mcu', desc: 'Raspberry-Pi-Mikrocontroller', vccMax: 3.63, tjMax: 85, pTyp: 0.1 },
  { mpn: 'ATtiny', re: /ATTINY\d+/, cls: 'mcu', desc: 'AVR-Mikrocontroller (ATtiny)', vccMax: 5.5, tjMax: 125, pTyp: 0.02 },
  { mpn: 'SAMD21', re: /SAMD2\d|SAM[DE]5\d/, cls: 'mcu', desc: 'Microchip-SAM-Mikrocontroller', vccMax: 3.6, tjMax: 125, pTyp: 0.03 },
  { mpn: 'nRF52', re: /NRF52\d/, cls: 'mcu', desc: 'Bluetooth-Mikrocontroller (Nordic)', vccMax: 3.6, tjMax: 85, pTyp: 0.03 },
  { mpn: 'CH32V2/V3', re: /CH32(V[23]\d\d|L1\d\d)/, cls: 'mcu', desc: 'RISC-V-Mikrocontroller (WCH)', vccMax: 3.6, tjMax: 85, pTyp: 0.1 },
  { mpn: 'CH32V003', re: /CH32V\d/, cls: 'mcu', desc: 'RISC-V-Mikrocontroller (WCH)', vccMax: 5.5, tjMax: 85, pTyp: 0.02 },
  { mpn: 'GD32', re: /GD32[A-Z]\d/, cls: 'mcu', desc: 'GD32-Mikrocontroller', vccMax: 3.6, tjMax: 125, pTyp: 0.1 },
  { mpn: 'STM8L', re: /STM8L/, cls: 'mcu', desc: 'STM8L-Mikrocontroller', vccMin: 1.8, vccMax: 3.6, tjMax: 125, pTyp: 0.01 },
  { mpn: 'STM8S', re: /STM8S/, cls: 'mcu', desc: 'STM8-Mikrocontroller', vccMax: 5.5, tjMax: 125, pTyp: 0.03 },
  { mpn: 'PIC18FxxJ', re: /PIC18F\d+J\d|PIC1[0268]LF|PIC18F\d\dK[29]0(?!\d)/, cls: 'mcu', desc: 'PIC-Mikrocontroller (3,3-V-Reihe)', vccMax: 3.6, tjMax: 125, pTyp: 0.02 },
  { mpn: 'PIC', re: /PIC1[0268]F/, cls: 'mcu', desc: 'PIC-Mikrocontroller', vccMax: 5.5, tjMax: 125, pTyp: 0.02 },
  { mpn: 'ESP32-S3-Modul', re: /ESP32-?S[23]/, cls: 'module', desc: 'ESP32-S2/S3-Funkmodul/-Board', vccMax: 3.6, tjMax: 85, pTyp: 0.4, note: 'Leistung bei aktivem WLAN gemittelt; Sendespitzen bis ca. 1,2 W' },
  { mpn: 'ESP32-C3-Modul', re: /ESP32-?C[36]|SUPERMINI/, cls: 'module', desc: 'ESP32-C3-Funkmodul/-Board', vccMax: 3.6, tjMax: 85, pTyp: 0.3, note: 'Leistung bei aktivem WLAN gemittelt; Sendespitzen bis ca. 1,1 W' },
  { mpn: 'ESP32-Modul', re: /ESP32|WROOM|WROVER|DEVKIT/, cls: 'module', desc: 'ESP32-Funkmodul/-Board', vccMax: 3.6, tjMax: 85, pTyp: 0.45, note: 'Leistung bei aktivem WLAN gemittelt; Sendespitzen bis ca. 0,8 W' },
  { mpn: 'ESP8266-Modul', re: /ESP8266|ESP-?12|ESP-?01|D1_?MINI|NODEMCU/, cls: 'module', desc: 'ESP8266-Funkmodul/-Board', vccMax: 3.6, tjMax: 85, pTyp: 0.3 },
  { mpn: 'WS2812B', re: /WS281[23]|SK6812/, cls: 'led', desc: 'Adressierbare RGB-LED', vccMax: 5.3, tjMax: 85, pTyp: 0.25, note: 'Volles Weiß ca. 60 mA / 0,3 W je LED' },
  { mpn: 'APA102', re: /APA102|SK9822/, cls: 'led', desc: 'Adressierbare RGB-LED mit Takt', vccMax: 5.5, tjMax: 85, pTyp: 0.25 },
  // ---------------- Funk- und Zusatzmodule ----------------
  { mpn: 'nRF24L01', re: /NRF24L01/, cls: 'module', desc: '2,4-GHz-Funkmodul', vccMax: 3.6, tjMax: 85, pTyp: 0.04 },
  { mpn: 'HC-05', re: /HC-0[56]\b|HC-0[56]$/, cls: 'module', desc: 'Bluetooth-Modul (seriell)', vccMax: 6, tjMax: 85, pTyp: 0.15 },
  { mpn: 'SIM800L', re: /SIM800/, cls: 'module', desc: 'GSM-Modul', vccMax: 4.4, tjMax: 85, pTyp: 0.5, note: 'Sendespitzen bis 2 A – Versorgung mit großem Puffer-Elko' },
  { mpn: 'SX1276', re: /SX127\d|RFM9[56]/, cls: 'ic', desc: 'LoRa-Funkchip/-Modul', vccMin: 1.8, vccMax: 3.7, tjMax: 85, pTyp: 0.1, note: 'Senden bis 120 mA' },
  { mpn: 'W5500', re: /W5500/, cls: 'ic', desc: 'Ethernet-Controller (SPI)', vccMax: 3.6, tjMax: 85, pTyp: 0.43 },
  // ---------------- Motortreiber und Gate-Treiber ----------------
  { mpn: 'DRV8833', re: /DRV8833/, cls: 'ic', desc: 'Doppel-H-Brücke 1,5 A', vccMax: 10.8, vPeak: 11.8, ioutMax: 1.5, rthJA: 40, tjMax: 150, note: 'Thermisches Pad flächig an Masse anbinden' },
  { mpn: 'DRV8825', re: /DRV8825/, cls: 'ic', desc: 'Schrittmotortreiber', vccMax: 45, ioutMax: 1.5, rthJA: 31, tjMax: 150, note: 'Ohne Kühlung ca. 1,5 A je Spule, Spitze 2,5 A' },
  { mpn: 'A4988', re: /A4988/, cls: 'ic', desc: 'Schrittmotortreiber', vccMax: 35, ioutMax: 1, rthJA: 32, tjMax: 150, note: 'Ohne Kühlung ca. 1 A je Spule, Spitze 2 A' },
  { mpn: 'TMC2209', re: /TMC220[89]/, cls: 'ic', desc: 'Leiser Schrittmotortreiber', vccMax: 29, ioutMax: 2, rthJA: 30, tjMax: 150, note: '2 A eff. nur mit guter Kühlung über das Pad' },
  { mpn: 'TB6612FNG', re: /TB6612/, cls: 'ic', desc: 'Doppel-H-Brücke 1,2 A', vccMax: 15, ioutMax: 1.2, tjMax: 150, note: 'Spitze 3,2 A' },
  { mpn: 'L298N', re: /L298/, cls: 'ic', desc: 'Doppel-H-Brücke 2 A (bipolar)', vccMax: 46, ioutMax: 2, rthJC: 3, rthJA: 35, tjMax: 150, note: 'Bis 2 × 2 V Spannungsabfall – starke Erwärmung' },
  { mpn: 'L293D', re: /L293/, cls: 'ic', desc: 'Vierfach-Halbbrücke 0,6 A', vccMax: 36, ioutMax: 0.6, rthJA: 80, tjMax: 150 },
  { mpn: 'IR2104', re: /IR21\d\d|IRS21\d\d/, cls: 'ic', desc: 'Halbbrücken-Gate-Treiber (Bootstrap)', vccMax: 20, supplyPin: 'VCC', pinMax: { pins: 'VB VS HO', v: 600, what: 'Spannung der oberen Seite' }, tjMax: 150, note: 'VCC 10 … 20 V (zerstörend ab 25 V); obere Seite bis 600 V' },
  // ---------------- Analog ----------------
  { mpn: 'LM358LV', re: /LM(358|324|290[24]|321)LV/, cls: 'ic', desc: 'Operationsverstärker (Niedervolt)', vccMin: 2.7, vccMax: 5.5, tjMax: 150, pTyp: 0.001 },
  { mpn: 'LM2904', re: /LM290[24](?!B|LV|D?V)/, cls: 'ic', desc: 'Operationsverstärker (Kfz-Reihe)', vccMax: 26, tjMax: 150, pTyp: 0.005, note: 'Ausführungen V und B bis 32 bzw. 36 V' },
  { mpn: 'LM358', re: /LM358|LM2904/, cls: 'ic', desc: 'Doppel-Operationsverstärker', vccMax: 30, tjMax: 150, pTyp: 0.005 },
  { mpn: 'LM324', re: /LM324|LM2902/, cls: 'ic', desc: 'Vierfach-Operationsverstärker', vccMax: 30, tjMax: 150, pTyp: 0.01 },
  { mpn: 'LM393', re: /LM393|LM339|LM2903/, cls: 'ic', desc: 'Komparator', vccMax: 36, tjMax: 150, pTyp: 0.005 },
  { mpn: 'TL072', re: /TL07[124]|TL08[124]/, cls: 'ic', desc: 'JFET-Operationsverstärker', vccMax: 36, tjMax: 150, pTyp: 0.03 },
  { mpn: 'NE5532', re: /NE553[24]/, cls: 'ic', desc: 'Rauscharmer Audio-Operationsverstärker', vccMax: 44, tjMax: 150, pTyp: 0.1 },
  { mpn: 'MCP6002', re: /MCP600[124]|LMV35[48]/, cls: 'ic', desc: 'Rail-to-Rail-Operationsverstärker (Niedervolt)', vccMax: 5.5, tjMax: 150, pTyp: 0.001 },
  { mpn: 'TL431', re: /TL43[12]|AZ431|ATL431/, cls: 'ic', desc: 'Einstellbare Referenz/Shunt-Regler', vccMax: 36, tjMax: 150 },
  { mpn: 'PC817', re: /PC817|EL817|LTV-?817/, cls: 'ic', desc: 'Optokoppler', vccMax: 35, tjMax: 125, note: 'LED höchstens 50 mA; Isolation 5 kV' },
  { mpn: '6N137', re: /6N137|HCPL-?2601/, cls: 'ic', desc: 'Schneller Optokoppler', vccMax: 7, tjMax: 125 },
  { mpn: 'INA219', re: /INA219/, cls: 'ic', desc: 'Strom-/Leistungsmesser I²C (Messspannung bis 26 V)', vccMax: 5.5, supplyPin: 'VS', pinMax: { pins: 'IN+ IN- VIN+ VIN-', v: 26, what: 'Messspannung' }, tjMax: 125, note: 'Versorgung VS 3 … 5,5 V (zerstörend ab 6 V); nur die Messeingänge vertragen 26 V' },
  { mpn: 'INA226', re: /INA226/, cls: 'ic', desc: 'Strom-/Leistungsmesser I²C (Messspannung bis 36 V)', vccMax: 5.5, supplyPin: 'VS', pinMax: { pins: 'IN+ IN- VIN+ VIN- VBUS', v: 36, what: 'Messspannung' }, tjMax: 125, note: 'Versorgung VS 2,7 … 5,5 V (zerstörend ab 6 V); nur die Messeingänge vertragen 36 V' },
  { mpn: 'ADS1115', re: /ADS111[3-5]/, cls: 'ic', desc: '16-Bit-A/D-Wandler I²C', vccMax: 5.5, tjMax: 125, pTyp: 0.001 },
  // ---------------- Schnittstellen ----------------
  { mpn: 'CH340', re: /CH34[01]/, cls: 'ic', desc: 'USB-Seriell-Wandler', vccMax: 5.5, tjMax: 85, pTyp: 0.05 },
  { mpn: 'CP2102', re: /CP210[2-4]/, cls: 'ic', desc: 'USB-Seriell-Wandler', vccMax: 5.25, pinMax: { pins: 'VDD VIO', v: 3.6, what: 'Spannung am VDD-Pin' }, tjMax: 85, pTyp: 0.07, note: 'VDD-Pin nur 3,6 V; 5 V nur am REGIN/VBUS' },
  { mpn: 'FT232RL', re: /FT232/, cls: 'ic', desc: 'USB-Seriell-Wandler', vccMax: 5.25, tjMax: 125, pTyp: 0.08 },
  { mpn: 'MAX3232', re: /MAX3?232/, cls: 'ic', desc: 'RS-232-Pegelwandler', vccMax: 5.5, tjMax: 150, pTyp: 0.03 },
  { mpn: 'MAX485', re: /MAX48[57]|SN75176/, cls: 'ic', desc: 'RS-485-Transceiver 5 V', vccMin: 4.75, vccMax: 5.25, tjMax: 150, pTyp: 0.01 },
  { mpn: 'MAX3485', re: /(SP|MAX)3485/, cls: 'ic', desc: 'RS-485-Transceiver 3,3 V', vccMin: 3, vccMax: 3.6, tjMax: 150, pTyp: 0.01 },
  { mpn: 'SN65HVD230', re: /SN65HVD23[0-2]/, cls: 'ic', desc: 'CAN-Transceiver 3,3 V', vccMin: 3, vccMax: 3.6, tjMax: 150, pTyp: 0.03 },
  { mpn: 'TJA1050', re: /TJA1050/, cls: 'ic', desc: 'CAN-Transceiver 5 V', vccMin: 4.75, vccMax: 5.25, tjMax: 150, pTyp: 0.05 },
  { mpn: 'TJA1051', re: /TJA1051/, cls: 'ic', desc: 'CAN-Transceiver 5 V', vccMin: 4.5, vccMax: 5.5, tjMax: 150, pTyp: 0.05 },
  { mpn: 'MCP2551', re: /MCP25(51|6[12])/, cls: 'ic', desc: 'CAN-Transceiver 5 V', vccMin: 4.5, vccMax: 5.5, tjMax: 150, pTyp: 0.05 },
  { mpn: 'MCP2515', re: /MCP2515/, cls: 'ic', desc: 'CAN-Controller (SPI)', vccMax: 5.5, tjMax: 125, pTyp: 0.03 },
  { mpn: 'CD4017', re: /CD40\d\d|HEF40\d\d/, cls: 'ic', desc: 'CMOS-Logik 4000er-Reihe', vccMax: 18, tjMax: 125, pTyp: 0.005 },
  { mpn: 'PCF8574', re: /PCF857[45]/, cls: 'ic', desc: 'Port-Erweiterung I²C', vccMax: 5.5, tjMax: 125 },
  { mpn: 'MCP23017', re: /MCP230(08|17)|MCP23S(08|17)/, cls: 'ic', desc: 'Port-Erweiterung I²C/SPI', vccMax: 5.5, tjMax: 125 },
  // ---------------- Sensoren und Speicher ----------------
  { mpn: 'DS18B20', re: /DS18B20/, cls: 'ic', desc: 'Temperatursensor 1-Wire', vccMax: 5.5, tjMax: 125 },
  { mpn: 'LSM6DS3TR-C', re: /LSM6DS3/, cls: 'ic', desc: 'Lagesensor 6 Achsen, I²C/SPI', vccMin: 1.71, vccMax: 3.6, tjMax: 125, pTyp: 0.003 },
  { mpn: 'BQ24074', re: /BQ2407\d/, cls: 'ic', desc: 'Li-Ion-Laderegler mit Lastpfad', vccMin: 4.35, vccMax: 10.2, vPeak: 28, tjMax: 125, rthJA: 44.5 },
  { mpn: 'TPS63001', re: /TPS6300[0-2]/, cls: 'switcher', desc: 'Auf-/Abwärtsregler 0,8 A aus einer Zelle', vinMax: 5.5, ioutMax: 0.8, efficiency: 0.88, tjMax: 125, rthJA: 46.8 },
  { mpn: 'TPS63020', re: /TPS6302[01]/, cls: 'switcher', desc: 'Auf-/Abwärtsregler 2 A aus einer Zelle', vinMax: 5.5, ioutMax: 2, efficiency: 0.9, tjMax: 125, rthJA: 41.8 },
  { mpn: 'DW01A', re: /DW01/, cls: 'ic', desc: 'Schutz für eine Lithium-Zelle', vccMax: 10, tjMax: 85, pTyp: 0.00002 },
  { mpn: 'AON7423', re: /AON7423/, cls: 'mosfet', desc: 'P-Kanal-MOSFET 20 V, 4,9 mΩ bei 2,5 V', vdsMax: 20, idMax: 28, rdsOn: 6.5, vgsDrive: 2.5, rthJA: 55, tjMax: 150 },
  { mpn: 'BME280', re: /BME280|BMP280|BME680/, cls: 'ic', desc: 'Umweltsensor I²C/SPI', vccMax: 3.6, tjMax: 85 },
  { mpn: 'SHT4x', re: /SHT4\d(?!I)/, cls: 'ic', desc: 'Feuchte-/Temperatursensor I²C', vccMax: 3.6, tjMax: 125, note: 'Die Ausführung SHT4xI geht bis 5,5 V' },
  { mpn: 'SHT31', re: /SHT3[015]|SHT4\dI/, cls: 'ic', desc: 'Feuchte-/Temperatursensor I²C', vccMax: 5.5, tjMax: 125 },
  { mpn: 'MPU6050', re: /MPU-?6050|MPU-?9250/, cls: 'ic', desc: 'Bewegungssensor I²C', vccMax: 3.46, tjMax: 85 },
  { mpn: 'DS3231', re: /DS323[12]/, cls: 'ic', desc: 'Echtzeituhr I²C', vccMax: 5.5, tjMax: 85 },
  { mpn: 'AT24C', re: /AT24C\d|24LC\d|24C0[248]/, cls: 'ic', desc: 'EEPROM I²C', vccMax: 5.5, tjMax: 125 },
  { mpn: 'W25Q (1,8 V)', re: /W25Q\d+[EFJNPR]W|GD25L[QBE]\d|MX25U\d|IS25WP\d/, cls: 'ic', desc: 'SPI-Flash 1,8 V', vccMin: 1.65, vccMax: 2, tjMax: 85, pTyp: 0.03, note: 'Die 3,3-V-Ausführung heißt JV, FV oder CV statt JW/FW' },
  { mpn: 'W25Q', re: /W25Q\d/, cls: 'ic', desc: 'SPI-Flash', vccMin: 2.7, vccMax: 3.6, tjMax: 85, pTyp: 0.03 }
]

// ---------------- Anschlussbelegung je Gehäuse (Datenblatt, Pad 1, 2, 3 …) ----------------
// Rollen: G/D/S (MOSFET), B/C/E (Transistor), IN/OUT/GND/ADJ/EN/NC (Regler). ADJ und GND gelten als gleich.
export interface Pinout { pkg: RegExp; pkgName: string; pins: string[]; /** Dokument, in dem die Belegung nachgelesen wurde, sonst „nicht nachgelesen" */ src: string }
const SOT23 = /SOT-?23(-?3)?(?![-_]?\d)|SOT-?23-3(?=[-_])|TO-?236|SOT-?323|SC-?70-?3/, TO220 = /TO-?220|TO-?247|TO-?3P/, DPAK = /TO-?252|DPAK|TO-?263|D2PAK/, TO92 = /TO-?92/, SOT223 = /SOT-?223/, SOT89 = /SOT-?89/, TO126 = /TO-?126/, SOT235 = /SOT-?23-?5|SOT-?25\b|SOT-?753|TSOT-?23-?5/, SOT236 = /SOT-?23-?6|SOT-?26\b/, SOT238 = /SOT-?23-?8/, SO8 = /(?<![A-Z])H?SO(IC|P)?-?8(?!\d)|SOIC127P\d+X\d+-8|(?<![A-Z])ESOP-?8/, DIP8 = /DIP-?8(?!\d)/, SSOP10 = /(V?SSOP|MSOP)-?10(?!\d)/
/** SO-8 und Verwandte mit derselben Zählung; EAGLE schreibt SO08 */
const SO8X = /(?<![A-Z])H?SO(IC|P)?-?0?8(?!\d)|SOIC127P\d+X\d+-8|(?<![A-Z])ESOP-?8|([VTM]S|S)SOP-?0?8(?!\d)|DIP-?0?8(?!\d)/, SO8W = /(?<![A-Z])H?SO(IC|P)?-?0?8(?!\d)|SOIC127P\d+X\d+-8|[UW]SON-?8(?!\d)|DIP-?0?8(?!\d)/, P16 = /(SO(IC|P)?|SO0|DIP)-?16(?!\d)|SOIC127P\d+X\d+-16/, P18 = /(SO(IC|P)?|DIP)-?18(?!\d)|SOIC127P\d+X\d+-18/, P4 = /(DIP|SOP|SMD|SMDIP)-?4(?!\d)|(?<![A-Z])(PC|EL|LTV-?)817/
const po = (pkg: RegExp, pkgName: string, pins: string, src?: string): Pinout => ({ pkg, pkgName, pins: pins.split(' '), src: src ?? `Anschlussfolge: ${NOT_READ}` })
const GEL = `(nachgelesen ${DAY})`, NICHT = 'nicht nachgelesen'
const OPV = [po(SO8X, 'SO-8/DIP-8', 'OUT1 IN1- IN1+ V- IN2+ IN2- OUT2 V+', `TI LM358 (SLOS068AB), Tab. 4-1 ${GEL}; doppelte Operationsverstärker und Komparatoren anderer Hersteller belegen gleich`)]
const MOS_SOT23 = [po(SOT23, 'SOT-23', 'G S D')], MOS_TO220 = [po(TO220, 'TO-220', 'G D S'), po(DPAK, 'DPAK', 'G D S')]
const BJT_SOT23 = po(SOT23, 'SOT-23', 'B E C')
const PINOUTS: Record<string, Pinout[]> = {
  'SUD50P04-08': MOS_TO220, 'SQD50P06-15L': MOS_TO220, 'SQD50P08-25L': MOS_TO220, IRLR3636: MOS_TO220, AO3422: MOS_SOT23, SSM3K2615R: MOS_SOT23,
  MCP1416: [po(SOT235, 'SOT-23-5', 'NC VDD IN GND OUT')], DRV8871: [po(SO8, 'HSOP-8', 'GND IN2 IN1 ILIM VM OUT1 PGND OUT2')],
  AO3400: MOS_SOT23, AO3401: MOS_SOT23, SI2302: MOS_SOT23, SI2301: MOS_SOT23, '2N7002': MOS_SOT23, BSS138: MOS_SOT23, BSS84: MOS_SOT23,
  IRLML6344: MOS_SOT23, IRLML2502: MOS_SOT23, IRLML6402: MOS_SOT23, AO3407: MOS_SOT23, DMG2305UX: MOS_SOT23,
  '2N7000': [po(TO92, 'TO-92', 'S G D')], BS170: [po(TO92, 'TO-92', 'D G S')],
  BC547: [po(TO92, 'TO-92', 'C B E')], BC557: [po(TO92, 'TO-92', 'C B E')], BC337: [po(TO92, 'TO-92', 'C B E')], BC327: [po(TO92, 'TO-92', 'C B E')],
  '2N2222': [po(TO92, 'TO-92', 'E B C'), BJT_SOT23], '2N3904': [po(TO92, 'TO-92', 'E B C'), BJT_SOT23], '2N3906': [po(TO92, 'TO-92', 'E B C'), BJT_SOT23],
  '2N5551': [po(TO92, 'TO-92', 'E B C'), BJT_SOT23], '2N5401': [po(TO92, 'TO-92', 'E B C'), BJT_SOT23], SS8050: [po(TO92, 'TO-92', 'E B C')],
  BC817: [BJT_SOT23], BC807: [BJT_SOT23], BC847: [BJT_SOT23], BC857: [BJT_SOT23], S8050: [BJT_SOT23], S8550: [BJT_SOT23],
  TIP120: [po(TO220, 'TO-220', 'B C E')], TIP31C: [po(TO220, 'TO-220', 'B C E')], TIP32C: [po(TO220, 'TO-220', 'B C E')], TIP41C: [po(TO220, 'TO-220', 'B C E')], TIP42C: [po(TO220, 'TO-220', 'B C E')], TIP127: [po(TO220, 'TO-220', 'B C E')],
  BD139: [po(TO126, 'TO-126', 'E C B')], BD140: [po(TO126, 'TO-126', 'E C B')],
  AMS1117: [po(SOT223, 'SOT-223', 'GND OUT IN')], LM317: [po(TO220, 'TO-220', 'ADJ OUT IN'), po(SOT223, 'SOT-223', 'ADJ OUT IN')],
  LM7805: [po(TO220, 'TO-220', 'IN GND OUT'), po(DPAK, 'DPAK', 'IN GND OUT')], '78L05': [po(TO92, 'TO-92', 'OUT GND IN'), po(SOT89, 'SOT-89', 'OUT GND IN')],
  LM7905: [po(TO220, 'TO-220', 'GND IN OUT')], LM337: [po(TO220, 'TO-220', 'ADJ IN OUT')], LM2937: [po(TO220, 'TO-220', 'IN GND OUT')],
  XC6206: [po(SOT23, 'SOT-23', 'GND OUT IN')], MCP1700: [po(SOT23, 'SOT-23', 'GND OUT IN', `Microchip MCP1700 (DS20001826), Tab. 3-1 ${GEL}`), po(SOT89, 'SOT-89', 'GND IN OUT', `Microchip MCP1700, Tab. 3-1 ${GEL}`), po(TO92, 'TO-92', 'GND IN OUT', `Microchip MCP1700, Tab. 3-1 ${GEL}`), po(SOT223, 'SOT-223', 'IN GND OUT', gelesen('Microchip MCP1703 (DS22049F)', 'Tab. 3-1: 1 VIN, 2 und Lasche GND, 3 VOUT', '2026-12-31'))], HT7333: [po(SOT89, 'SOT-89', 'GND IN OUT')],
  LP2985: [po(SOT235, 'SOT-23-5', 'IN GND EN BYP OUT', `TI LP2985 (SLVS522S), Tab. 4-1 ${GEL}`)], TLV702: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT', `TI TLV702 (SLVSAG6D), „Pin Functions" ${GEL}`)],
  MIC5219: [po(SOT235, 'SOT-23-5', 'IN GND EN BYP OUT')], RT9013: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT', `Richtek RT9013, ${NICHT}`)],
  MCP73831: [po(SOT235, 'SOT-23-5', 'STAT VSS VBAT VDD PROG', `Microchip MCP73831/2 (DS20001984G), „Package Types" ${GEL}`)],
  TP4056: [po(SO8, 'SOP-8', 'TEMP PROG GND VCC BAT STDBY CHRG CE', `NanJing Top Power TP4056, „Pin Function" ${GEL}`)],
  LM358: OPV, LM2904: OPV, LM393: OPV, TL072: OPV, NE5532: OPV, MCP6002: OPV, LM358LV: OPV,
  NE555: [po(SO8X, 'SO-8/DIP-8', 'GND TRIG OUT RESET CONT THRES DISCH VCC', `TI NE555, Tab. 4-1 ${GEL}`)],
  ULN2003: [po(P16, 'SO-16/DIP-16', '1B 2B 3B 4B 5B 6B 7B GND COM 7C 6C 5C 4C 3C 2C 1C', `TI ULN2003A (SLRS027T), Tab. 4-1 ${GEL}`), po(P18, 'SO-18/DIP-18', '1B 2B 3B 4B 5B 6B 7B 8B GND COM 8C 7C 6C 5C 4C 3C 2C 1C', `TI ULN2803A, ${NICHT}`)],
  SN65HVD230: [po(SO8W, 'SO-8', 'D GND VCC R VREF CANL CANH RS', `TI SN65HVD230 (SLOS346O), „Pin Functions" ${GEL}`)],
  TJA1050: [po(SO8W, 'SO-8', 'TXD GND VCC RXD VREF CANL CANH S', `NXP TJA1050, „Pinning" ${GEL}`)], TJA1051: [po(SO8W, 'SO-8', 'TXD GND VCC RXD NC CANL CANH S', `NXP TJA1051 (Rev. 9), Tab. 3 ${GEL}`)],
  MCP2551: [po(SO8W, 'SO-8/DIP-8', 'TXD VSS VDD RXD VREF CANL CANH RS', `Microchip MCP2551 (DS20001667G), „Package Types" ${GEL}`)],
  MAX485: [po(SO8W, 'SO-8/DIP-8', 'RO RE DE DI GND A B VCC', `HTC MAX485E, „Pin Configuration" ${GEL}`)], MAX3485: [po(SO8W, 'SO-8', 'RO RE DE DI GND A B VCC', `Exar SP3485 (Rev. 1.0.0, 06/2012), „Pin Function" ${GEL}`)],
  AT24C: [po(SO8X, 'SO-8/TSSOP-8', 'A0 A1 A2 GND SDA SCL WP VCC', `Microchip AT24C01A…16A (0180Z1), Tab. „Pin Configurations" ${GEL}`)],
  W25Q: [po(SO8W, 'SO-8/WSON-8', 'CS DO WP GND DI CLK HOLD VCC', `Winbond W25Q, ${NICHT}`)], 'W25Q (1,8 V)': [po(SO8W, 'SO-8/WSON-8', 'CS DO WP GND DI CLK HOLD VCC', `Winbond W25Q, ${NICHT}`)],
  PC817: [po(P4, 'DIP-4/SMD-4', 'A K E C', `Sharp PC817, ${NICHT}`)],
  TPS63020: [po(/SON-?14(?!\d)|DSJ/, 'VSON-14', 'VINA GND FB VOUT VOUT L2 L2 L1 L1 VIN VIN EN PS/SYNC PG', gelesen('TI TPS63020/21 (SLVS916I)', '„Pin Functions"', '2026-12-27'))],
  AP2112K: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')], ME6211: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')],
  // aus den unter src genannten Datenblättern, „Pin Functions"
  TLV1117LV: [po(SOT223, 'SOT-223', 'GND OUT IN')], '78M05': [po(TO220, 'TO-220', 'IN GND OUT'), po(DPAK, 'DPAK', 'IN GND OUT')],
  TPS7A20: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')], RT9080: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')],
  TLV757P: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')], TPS7A05: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')], MIC5504: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')],
  AP2210: [po(SOT235, 'SOT-23-5', 'IN GND EN BYP OUT')], SPX3819: [po(SOT235, 'SOT-23-5', 'IN GND EN BYP OUT')], LM3490: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')],
  TPS795: [po(/SOT-?223-?6|SOT-?223.*-6\b/, 'SOT-223-6', 'EN IN GND OUT NR GND')],
  TPS54360: [po(SO8, 'HSOIC-8', 'BOOT IN EN RT FB COMP GND SW')], LMR38020: [po(SO8, 'HSOIC-8', 'GND EN IN RT FB PG BOOT SW')],
  TLV62569: [po(SOT235, 'SOT-23-5', 'EN GND SW IN FB')], TLV62568: [po(SOT235, 'SOT-23-5', 'EN GND SW IN FB')], AP63203: [po(SOT236, 'TSOT-26', 'FB EN IN GND SW BOOT')], LM3671: [po(SOT235, 'SOT-23-5', 'IN GND EN FB SW')], LT1930: [po(SOT235, 'SOT-23-5', 'SW GND FB EN IN')],
  MT3608: [po(SOT236, 'SOT-23-6', 'SW GND FB EN IN NC')], MT3608L: [po(SOT236, 'SOT-23-6', 'SW GND FB EN IN OC')],
  AO4407: [po(SO8, 'SO-8', 'S S S G D D D D')],
  INA219: [po(SOT238, 'SOT-23-8', 'IN+ IN- GND VS SCL SDA A0 A1'), po(SO8, 'SOIC-8', 'A1 A0 SDA SCL VS GND IN- IN+')],
  INA226: [po(SSOP10, 'VSSOP-10', 'A1 A0 ALERT SDA SCL VS GND VBUS IN- IN+')],
  IR2104: [po(SO8, 'SOIC-8', 'VCC IN SD COM LO VS HO VB'), po(DIP8, 'DIP-8', 'VCC IN SD COM LO VS HO VB')]
}
// ---------------- Typenreihen: die Grenze hängt an der Endziffer, nicht an der Reihe ----------------
const GLEICH = [50, 100, 200, 400, 600, 800, 1000], glr = (re: RegExp, l = GLEICH) => (s: string) => { const v = l[+(re.exec(s)?.[1] ?? NaN) - 1]; return v ? { vrrm: v } : {} }
/** SS12 … SS56: zweite Ziffer × 10 V */
const ssx = (s: string) => { const m = /SS[135]([2-6])/.exec(s); return m ? { vrrm: +m[1] * 10, ...(+m[1] >= 5 && !/SS5/.test(s) ? { vf: 0.75 } : {}) } : {} }
const bjtV = (re: RegExp, l: Record<string, number>) => (s: string) => { const v = l[re.exec(s)?.[1] ?? '']; return v ? { vceMax: v } : {} }
const BC = { 6: 65, 7: 45, 8: 30, 9: 30 }, TIP = { '': 40, A: 60, B: 80, C: 100 }
const VARIANTS: Record<string, { of: (s: string) => Partial<PartData> }> = {
  '1N4007': { of: glr(/1N400(\d)/) },
  SS14: { of: ssx }, SS16: { of: ssx }, SS36: { of: ssx }, SS56: { of: ssx }, SS34: { of: ssx }, SS54: { of: ssx },
  '1N5819': { of: s => { const m = /1N581([789])/.exec(s); return m ? { vrrm: [20, 30, 40][+m[1] - 7], vf: [0.45, 0.55, 0.6][+m[1] - 7] } : {} } },
  '1N5822': { of: s => { const m = /1N582([012])/.exec(s); return m ? { vrrm: [20, 30, 40][+m[1]], vf: [0.475, 0.5, 0.525][+m[1]] } : {} } },
  '1N5408': { of: s => { const m = /1N540([0-8])/.exec(s); return m ? { vrrm: [50, 100, 200, 300, 400, 500, 600, 800, 1000][+m[1]] } : {} } },
  UF4007: { of: s => ({ ...glr(/UF400(\d)/)(s), ...(/UF400[1-4]/.test(s) ? { vf: 1 } : {}) }) }, FR107: { of: glr(/FR10(\d)/) },
  BC547: { of: bjtV(/BC54(\d)/, BC) }, BC557: { of: bjtV(/BC55(\d)/, BC) },
  BC847: { of: bjtV(/BC84(\d)/, BC) }, BC857: { of: bjtV(/BC85(\d)/, BC) },
  BC337: { of: bjtV(/BC33(\d)/, { 7: 45, 8: 25 }) }, BC327: { of: bjtV(/BC32(\d)/, { 7: 45, 8: 25 }) },
  TIP120: { of: bjtV(/TIP12(\d)/, { 0: 60, 1: 80, 2: 100 }) }, TIP127: { of: bjtV(/TIP12(\d)/, { 5: 60, 6: 80, 7: 100 }) },
  BD139: { of: bjtV(/BD13(\d)/, { 5: 45, 7: 60, 9: 80 }) }, BD140: { of: bjtV(/BD1(\d\d)/, { 36: 45, 38: 60, 40: 80 }) },
  TIP31C: { of: bjtV(/TIP31([ABC]?)/, TIP) }, TIP32C: { of: bjtV(/TIP32([ABC]?)/, TIP) },
  TIP41C: { of: bjtV(/TIP41([ABC]?)/, TIP) }, TIP42C: { of: bjtV(/TIP42([ABC]?)/, TIP) },
  MCP1700: { of: s => /MCP1702/.test(s) ? { vinMin: 2.7, vinMax: 13.2, dropout: 0.725 } : /MCP1703/.test(s) ? { vinMin: 2.7, vinMax: 16, dropout: 0.725 } : {} },
  // LM7905 von TI verträgt nur 25 V, die Ausführungen anderer Hersteller 35 V
  LM7905: { of: s => /^LM7905/.test(s) ? { vinMax: 25 } : {} }, '78L05': { of: s => /78L(12|15)/.test(s) ? { vinMax: 35 } : {} },
  // 2N7002K und 2N7002E sind eigene, stärkere Typen; P2N2222A ist gegenüber 2N2222 und PN2222 gespiegelt (Bauform 17: 1 C, 2 B, 3 E)
  '2N7002': { of: s => /2N7002[A-Z]*[EK]/.test(s) ? { idMax: 0.3 } : {} }, '2N2222': { of: s => /P2N2222/.test(s) ? { pinout: [po(TO92, 'TO-92', 'C B E', gelesen('onsemi P2N2222A/D (01/2013, Rev. 7)', 'S. 1 „Case 29, Style 17"'))] } : {} },
  // Einfach- und Vierfachtypen und SOT-23 haben eine andere Belegung als der doppelte Operationsverstärker
  TL072: { of: s => /TL0[78]2/.test(s) ? {} : { pinout: undefined } }, NE5532: { of: s => /5532/.test(s) ? {} : { pinout: undefined } }, LM393: { of: s => /LM339/.test(s) ? { pinout: undefined } : {} },
  // B-Ausführungen bis 36 V (TI SLOS068AB, Kap. 5.3)
  LM358: { of: s => /(LM358|LM2904)B/.test(s) ? { vccMax: 36 } : {} },
  MCP6002: { of: s => /MCP6002|LMV358/.test(s) ? {} : { pinout: undefined } }, LM2904: { of: s => /LM2902/.test(s) ? { pinout: undefined } : {} }, LM358LV: { of: s => /LM(358|2904)LV/.test(s) ? {} : { pinout: undefined } },
  'W25Q (1,8 V)': { of: s => /W25Q\d+JW/.test(s) ? { vccMin: 1.7, vccMax: 1.95 } : /IS25WP/.test(s) ? { vccMax: 1.95 } : /MX25U/.test(s) ? {} : /GD25L/.test(s) ? {} : {} },
  // Pin 5 des TJA1051 hängt an der Ausführung; MCP2561/2 haben dort SPLIT bzw. VIO
  TJA1051: { of: s => /TJA1051\w*\/[3E]/.test(s) ? { pinout: undefined } : {} }, MCP2551: { of: s => /MCP2551/.test(s) ? {} : { pinout: undefined } },
  LM2576: { of: s => /2576HV/.test(s) ? { vinMax: 60 } : {} },
  // IR2110, IR2184 und andere der Reihe haben eine andere Anschlussfolge
  IR2104: { of: s => /IRS?210[1-9](?!\d)/.test(s) ? {} : { pinout: undefined } }
}
/** Belegungen der Tabelle oben, die im Dokument nachgelesen sind und dort keinen eigenen Text haben: Typ → Dokument und Stelle (erste bzw. genannte Gehäuse) */
const PIN_READ: Record<string, [string, string, RegExp?]> = {
  '2N7000': ['onsemi 2N7000/2N7002/NDS7002A (Rev. 11)', 'S. 1'], BC327: ['onsemi BC327-FCS/D (Rev. 2)', 'S. 1'], '2N5401': ['onsemi 2N5401 (Rev. 2.1)', 'S. 1', /TO-92/],
  TIP31C: ['onsemi TIP31A/D (Rev. 17)', 'S. 1'], TIP32C: ['onsemi TIP31A/D (Rev. 17)', 'S. 1'], TIP41C: ['onsemi TIP41A/D (Rev. 12)', 'S. 1'], TIP42C: ['onsemi TIP41A/D (Rev. 12)', 'S. 1'],
  LM317: ['TI LM317 (SLVS044Z)', 'Kap. 5'], LM2937: ['TI LM2937 (SNVS100F)', 'Kap. 5'], '78L05': ['TI UA78L (SLVS010X)', 'Kap. 5', /TO-92/], MIC5219: ['Microchip MIC5219 (DS20006021A)', 'S. 2 „Package Types"'],
  AP2112K: ['Diodes AP2112 (DS39724 Rev. 2)', 'S. 1 „Pin Assignments"'], TLV1117LV: ['TI TLV1117LV (SBVS160C)', 'Tab. 5-1'], AP63203: ['Diodes AP63200/1/3/5 (DS41326 Rev. 3)', 'S. 2 „Pin Descriptions"'],
  TLV62568: ['TI TLV62568 (SLVSD89B)', 'Kap. 5'], TLV62569: ['TI TLV62569 (SLVSDG1C)', '„Pin Functions"'], TLV757P: ['TI TLV757P (SBVS322C)', '„Pin Functions"'], TPS7A05: ['TI TPS7A05', '„Pin Functions"'], TPS795: ['TI TPS795 (SLVS350L)', '„Pin Functions"'],
  AP2210: ['Diodes AP2210', '„Pin Descriptions"'], TPS54360: ['TI TPS54360B (SNVSB93)', '„Pin Functions"'], LMR38020: ['TI LMR38020 (SNVSC40E)', '„Pin Functions"'], LM3671: ['TI LM3671', '„Pin Functions"'], MT3608: ['Aerosemi MT3608', '„Pin Description"'],
  AO4407: ['AOS AO4407A (Rev. 11.1)', 'S. 1'], INA219: ['TI INA219 (SBOS448G)', '„Pin Functions"'], INA226: ['TI INA226 (SBOS547C)', '„Pin Functions"'], IR2104: ['Infineon IR2104(S) (PD60046-S)', '„Lead Assignments"']
}
for (const s of SEEDS) {
  const e = PIN_READ[s.mpn]
  if (PINOUTS[s.mpn]) s.pinout = PINOUTS[s.mpn].map(p => e && !isRead(p.src) && (!e[2] || e[2].test(p.pkgName)) ? { ...p, src: gelesen(e[0], e[1]) } : p)
}
// Leistungs-MOSFETs im TO-220/TO-247/DPAK: einheitlich Gate, Drain, Source
for (const s of SEEDS) if (s.cls === 'mosfet' && !s.pinout && /TO-220|TO-247|DPAK/.test(s.desc)) s.pinout = MOS_TO220
/** Belegung für ein Gehäuse (Footprint-Name), falls in der Datenbank. */
export function pinoutFor(d: PartData | undefined, footprint: string): Pinout | undefined {
  const n = footprint.toUpperCase()
  return d?.pinout?.find(p => p.pkg.test(n))
}

const known = new Map<string, PartData | null>()
/** Bauteil anhand von Wert/Kommentar und Bibliotheksnamen in der Datenbank suchen. */
export function findSeed(...texts: string[]): PartData | undefined {
  // Die Prüfungen fragen je Bauteil Dutzende Male nach demselben Text; jede Antwort ist eine eigene Kopie
  const key = texts.join('\n'); let d = known.get(key)
  if (d === undefined) { if (known.size > 5000) known.clear(); known.set(key, d = lookSeed(texts) ?? null) }
  return d ? { ...d } : undefined
}
const bare = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '')
/**
 * Typ auf der Platine, wenn die Datenzeile einem anderen gehört, sonst undefined. hit: was das Muster der Zeile traf, rest: der Text dahinter.
 * Gleich sind Herstellerkürzel davor („LM78M05" und „78M05") und Bauform oder Ausführung dahinter („AO3400A"). Weicht die nächste Ziffer ab, ist es ein anderer Typ
 * („LMR33635" ist kein LMR33630), bei Transistoren auch ein fehlender oder anderer Buchstabe: IRF540 und IRF540Z sind nicht der IRF540N.
 */
function otherType(hit: string, rest: string, mpn: string, cls: PartClass): string | undefined {
  const a = bare(hit), b = bare(mpn); if (!/\d/.test(a)) return undefined
  // Dieselbe Festspannungsreihe mehrerer Hersteller: L7805CV, UA7805 und MC7805CT sind der LM7805
  const fixed = (x: string) => /^(?:LM|L|MC|UA|KA)?(7[89]\d\d)(?!\d)/.exec(x)?.[1]; if (cls === 'ldo' && fixed(a) && fixed(a) === fixed(b)) return undefined
  const full = hit + /^\d*/.exec(rest)![0], left = (x: string, y: string) => x.endsWith(y) && /^[A-Z]*$/.test(x.slice(0, x.length - y.length))
  if (a.startsWith(b) || left(a, b) || left(b, a)) return undefined
  const maker = b.indexOf(a); if (maker < 0 || !/^[A-Z]*$/.test(b.slice(0, maker))) return full
  // Das Muster traf nur den Anfang der Typnummer: Der Text muss dort weitergehen wie sie
  const more = b.slice(maker + a.length), next = bare(rest); if (next.startsWith(more)) return undefined
  return /^\d/.test(more) && /^\d/.test(next) ? full : /^[A-Z]+$/.test(more) && (cls === 'mosfet' || cls === 'bjt') ? hit + /^[A-Z]?/.exec(rest)![0] : undefined
}
function lookSeed(texts: string[]): PartData | undefined {
  for (const t of texts) {
    const s = t.toUpperCase().replace(/\s+/g, '')
    if (s.length < 3 && s !== 'M7') continue   // „M7" ist der volle Name der SMD-Bauform der 1N4007
    for (const seed of SEEDS) if (seed.re.test(s)) {
      const { re: _re, ...data } = seed, e = EVIDENCE.find(([re]) => re.test(s)), d: PartData = { ...data, ...VARIANTS[seed.mpn]?.of(s) }, m = seed.re.exec(s)!, like = otherType(m[0], s.slice(m.index + m[0].length), d.mpn ?? '', seed.cls)
      if (like) d.like = like
      return { ...d, src: e?.[2] ?? NOT_READ, read: e && isRead(e[2]) ? e[1].split(' ').filter(k => d[k as keyof PartData] !== undefined) as (keyof PartData)[] : [] }
    }
  }
  return undefined
}
export const seedCount = SEEDS.length
/** Herkunft eines Werts der Datenbank für Rechenbasis und Befundtext: „datenblatt“ nur, wenn genau dieses Feld nachgelesen ist */
export function seedOrigin(d: Pick<Partial<PartData>, 'mpn' | 'src' | 'read' | 'own' | 'like' | 'cat' | 'catCode' | 'sheet' | 'clash'>, ...keys: (keyof PartData)[]): { trust: Input['trust']; source: string } {
  // Nennt das Blatt einen günstigeren Wert, der nicht nachweislich dasselbe meint, gilt der strengere, und die Herkunft sagt es
  const loose = d.clash?.find(c => c.near && keys.includes(c.field) && !d.own?.includes(c.field)); if (loose) { const { clash: _c, ...o } = d, s = seedOrigin(o, ...keys); return { ...s, source: `${s.source}; ${nearText(loose)}` } }
  if (keys.length && keys.every(k => d.own?.includes(k))) return { trust: 'eingabe', source: 'eigene Bauteilbibliothek' }
  if (d.sheet && keys.some(k => d.sheet![k])) {
    const { sheet, ...old } = d, rest = keys.filter(k => !sheet[k]), o = rest.length ? seedOrigin(old, ...rest) : undefined
    return { trust: o?.trust ?? 'datenblatt', source: [...new Set(keys.flatMap(k => sheet[k] ?? [])), ...(o ? [o.source] : [])].join('; ') }
  }
  if (keys.some(k => d.cat?.includes(k))) return { trust: 'richtwert', source: `aus Katalog (${d.catCode}, Text ohne Prüfbedingungen, Datenblatt gilt)` }
  const ok = keys.length > 0 && isRead(d.src) && keys.every(k => d.read?.includes(k))
  return { trust: ok ? 'datenblatt' : 'richtwert', source: `Bauteildatenbank ${d.mpn ?? ''}${d.like ? `, angewandt auf ${d.like}` : ''} (${ok ? d.src : NOT_READ})` }
}
const nearText = (c: SheetClash): string => { const n = (v: number) => String(+v.toPrecision(3)).replace('.', ','); return `das Datenblatt nennt ${n(c.sheet)} ${c.unit} (${c.from}), nicht nachweislich dieselbe Angabe, darum gilt der strengere Wert ${n(c.other)} ${c.unit}` }
/** Alle Muster und Typen für die Prüfung der Vermerke (tests/partSources.ts) */
export const seedTypes = SEEDS.map(s => ({ mpn: s.mpn, cls: s.cls }))
/** Eigene Werte vor die eingebauten setzen. Der Vermerk des Datenblatts gilt danach nur noch für die Felder, die nicht überschrieben sind. */
export function withOwn<T extends Partial<PartData>>(seed: PartData | undefined, own: T | undefined): (Partial<PartData> & T) | undefined {
  if (!seed && !own) return undefined
  const keys = Object.keys(own ?? {}).filter(k => (own as Record<string, unknown>)[k] !== undefined) as (keyof PartData)[]
  return { ...seed, ...own, ...(seed?.sheet ? { sheet: Object.fromEntries(Object.entries(seed.sheet).filter(([k]) => !keys.includes(k as keyof PartData))) } : {}), ...(seed?.clash ? { clash: seed.clash.filter(c => !keys.includes(c.field)) } : {}), ...(seed?.read ? { read: seed.read.filter(k => !keys.includes(k)) } : {}), ...(keys.length ? { own: keys } : {}) } as Partial<PartData> & T
}
