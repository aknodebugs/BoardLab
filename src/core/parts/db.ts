// Bauteildatenbank: Datenblattwerte gängiger Bauteile.
// WICHTIG: Die eingebauten Werte sind typische Datenblattangaben und dienen als Startpunkt.
// Hersteller und Varianten unterscheiden sich – für kritische Auslegung am Datenblatt prüfen
// und bei Bedarf in der eigenen Bibliothek überschreiben (Quelle wird dann als „eigene" geführt).

export type PartClass = 'mosfet' | 'bjt' | 'diode' | 'ldo' | 'switcher' | 'psu' | 'ic' | 'mcu' | 'module' | 'resistor' | 'capacitor' | 'led' | 'other'

export interface PartData {
  mpn: string
  cls: PartClass
  desc: string
  // --- thermisch ---
  rthJA?: number   // K/W Sperrschicht → Umgebung (frei stehend bzw. Standard-Testplatine)
  rthJC?: number   // K/W Sperrschicht → Gehäuse/Kühlfahne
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
  vccMax?: number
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
  mos('IRF3205', /IRF3205/, 'N', 55, 110, 8, 10, 0.75, 62, 175, 'N-Kanal-Leistungs-MOSFET, TO-220'),
  mos('IRLB8721', /IRLB8721/, 'N', 30, 62, 8.7, 10, 2.3, 62, 175, 'N-Kanal-Logic-Level-MOSFET, TO-220'),
  mos('IRLR7843', /IRLR7843/, 'N', 30, 161, 3.3, 10, 1.05, 50, 175, 'N-Kanal-Logic-Level-MOSFET, DPAK'),
  mos('AO3400', /AO3400/, 'N', 30, 5.7, 27, 10, undefined, 100, 150, 'N-Kanal-MOSFET, SOT-23'),
  mos('AO3401', /AO3401/, 'P', 30, 4, 50, 10, undefined, 100, 150, 'P-Kanal-MOSFET, SOT-23'),
  mos('SI2302', /SI2302/, 'N', 20, 2.6, 85, 4.5, undefined, 150, 150, 'N-Kanal-MOSFET, SOT-23'),
  mos('2N7002', /2N7002/, 'N', 60, 0.3, 5000, 10, undefined, 350, 150, 'N-Kanal-Kleinsignal-MOSFET, SOT-23'),
  mos('BSS138', /BSS138/, 'N', 50, 0.22, 3500, 10, undefined, 350, 150, 'N-Kanal-Kleinsignal-MOSFET, SOT-23'),
  mos('2N7000', /2N7000/, 'N', 60, 0.2, 5000, 10, undefined, 312, 150, 'N-Kanal-Kleinsignal-MOSFET, TO-92'),
  mos('BS170', /BS170/, 'N', 60, 0.5, 5000, 10, undefined, 150, 150, 'N-Kanal-Kleinsignal-MOSFET, TO-92'),
  mos('IRF520N', /IRF520/, 'N', 100, 9.7, 200, 10, 3.5, 62, 175, 'N-Kanal-Leistungs-MOSFET, TO-220'),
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
  mos('DMG2305UX', /DMG2305/, 'P', 20, 4.2, 52, 4.5, undefined, 130, 150, 'P-Kanal-MOSFET, SOT-23'),
  mos('BSS84', /BSS84/, 'P', 50, 0.13, 10000, 10, undefined, 350, 150, 'P-Kanal-Kleinsignal-MOSFET, SOT-23'),
  // ---------------- Bipolartransistoren ----------------
  bjt('BC547', /BC54[6-9]/, 'NPN', 45, 0.1, 0.5, 250, 150, 'NPN-Kleinsignaltransistor, TO-92'),
  bjt('BC557', /BC55[6-9]/, 'PNP', 45, 0.1, 0.5, 250, 150, 'PNP-Kleinsignaltransistor, TO-92'),
  bjt('BC337', /BC33[78]/, 'NPN', 45, 0.8, 0.625, 200, 150, 'NPN-Transistor, TO-92'),
  bjt('BC327', /BC32[78]/, 'PNP', 45, 0.8, 0.625, 200, 150, 'PNP-Transistor, TO-92'),
  bjt('2N2222', /(2N|PN|MMBT)2222/, 'NPN', 40, 0.6, 0.625, 200, 150, 'NPN-Schalttransistor'),
  bjt('2N3904', /(2N|MMBT)3904/, 'NPN', 40, 0.2, 0.625, 200, 150, 'NPN-Kleinsignaltransistor'),
  bjt('2N3906', /(2N|MMBT)3906/, 'PNP', 40, 0.2, 0.625, 200, 150, 'PNP-Kleinsignaltransistor'),
  bjt('BC817', /BC817/, 'NPN', 45, 0.5, 0.25, 500, 150, 'NPN-Transistor, SOT-23'),
  bjt('BC807', /BC807/, 'PNP', 45, 0.5, 0.25, 500, 150, 'PNP-Transistor, SOT-23'),
  bjt('TIP120', /TIP12[012]/, 'NPN', 60, 5, 65, 62.5, 150, 'NPN-Darlington, TO-220', 1.92),
  bjt('BD139', /BD13[579]/, 'NPN', 80, 1.5, 12.5, 100, 150, 'NPN-Transistor, TO-126', 10),
  bjt('BD140', /BD1(36|38|40)/, 'PNP', 80, 1.5, 12.5, 100, 150, 'PNP-Transistor, TO-126', 10),
  bjt('TIP31C', /TIP31/, 'NPN', 100, 3, 40, 62.5, 150, 'NPN-Leistungstransistor, TO-220', 3.125),
  bjt('TIP32C', /TIP32/, 'PNP', 100, 3, 40, 62.5, 150, 'PNP-Leistungstransistor, TO-220', 3.125),
  bjt('TIP41C', /TIP41/, 'NPN', 100, 6, 65, 62.5, 150, 'NPN-Leistungstransistor, TO-220', 1.92),
  bjt('TIP42C', /TIP42/, 'PNP', 100, 6, 65, 62.5, 150, 'PNP-Leistungstransistor, TO-220', 1.92),
  bjt('TIP127', /TIP12[567]/, 'PNP', 100, 5, 65, 62.5, 150, 'PNP-Darlington, TO-220', 1.92),
  bjt('BC847', /BC84[6-9]/, 'NPN', 45, 0.1, 0.25, 500, 150, 'NPN-Kleinsignaltransistor, SOT-23'),
  bjt('BC857', /BC85[6-9]/, 'PNP', 45, 0.1, 0.25, 500, 150, 'PNP-Kleinsignaltransistor, SOT-23'),
  bjt('SS8050', /SS8050/, 'NPN', 25, 1.5, 1, 125, 150, 'NPN-Transistor 1,5 A, TO-92'),
  bjt('S8050', /S8050/, 'NPN', 25, 0.5, 0.3, 417, 150, 'NPN-Transistor, SOT-23'),
  bjt('S8550', /S8550/, 'PNP', 25, 0.5, 0.3, 417, 150, 'PNP-Transistor, SOT-23'),
  bjt('2N5551', /(2N|MMBT)5551/, 'NPN', 160, 0.6, 0.625, 200, 150, 'NPN-Hochvolt-Kleinsignaltransistor'),
  bjt('2N5401', /(2N|MMBT)5401/, 'PNP', 150, 0.6, 0.625, 200, 150, 'PNP-Hochvolt-Kleinsignaltransistor'),
  // ---------------- Dioden ----------------
  dio('1N4007', /1N400[1-7]/, 1000, 1, 1.1, 50, 150, 'Gleichrichterdiode 1 A, DO-41'),
  dio('1N4148', /1N4148|1N914|LL4148/, 100, 0.2, 1.0, 350, 175, 'Kleinsignaldiode'),
  dio('1N5819', /1N581[789]/, 40, 1, 0.6, 80, 125, 'Schottky-Diode 1 A, DO-41'),
  dio('1N5822', /1N582[012]/, 40, 3, 0.525, 40, 125, 'Schottky-Diode 3 A, DO-201'),
  dio('SS14', /SS1[2-6]\b|SS1[2-6]$/, 40, 1, 0.5, 88, 125, 'Schottky-Diode 1 A, SMA'),
  dio('SS34', /SS3[2-6]\b|SS3[2-6]$/, 40, 3, 0.5, 55, 125, 'Schottky-Diode 3 A, SMA/SMC'),
  dio('M7', /^M7$|S1M\b/, 1000, 1, 1.1, 75, 150, 'Gleichrichterdiode 1 A, SMA'),
  dio('B5819W', /B5819W|MBR0540/, 40, 1, 0.6, 250, 125, 'Schottky-Diode, SOD-123'),
  dio('1N5408', /1N540[0-8]/, 1000, 3, 1.2, 30, 150, 'Gleichrichterdiode 3 A, DO-201'),
  dio('UF4007', /UF400[1-7]/, 1000, 1, 1.7, 50, 150, 'Ultraschnelle Gleichrichterdiode 1 A, DO-41'),
  dio('FR107', /FR10[1-7]/, 1000, 1, 1.3, 50, 150, 'Schnelle Gleichrichterdiode 1 A, DO-41'),
  dio('US1M', /US1M/, 1000, 1, 1.7, 75, 150, 'Ultraschnelle Diode 1 A, SMA'),
  dio('SS54', /SS5[2-6]\b|SS5[2-6]$/, 40, 5, 0.55, 30, 125, 'Schottky-Diode 5 A, SMC'),
  dio('BAT54', /BAT54/, 30, 0.2, 0.8, 500, 125, 'Kleinsignal-Schottky-Diode, SOT-23'),
  dio('BAV99', /BAV99/, 70, 0.215, 1.25, 500, 150, 'Doppel-Schaltdiode, SOT-23'),
  { mpn: 'MBR1045', re: /MBR1045/, cls: 'diode', desc: 'Schottky-Diode 10 A, TO-220', vrrm: 45, ifMax: 10, vf: 0.57, rthJC: 2, rthJA: 60, tjMax: 150 },
  { mpn: 'MBR20100CT', re: /MBR20100/, cls: 'diode', desc: 'Doppel-Schottky-Diode 2×10 A, TO-220', vrrm: 100, ifMax: 20, vf: 0.8, rthJC: 2, rthJA: 60, tjMax: 150 },
  // ---------------- Linearregler ----------------
  { mpn: 'AMS1117', re: /(AMS|LM|LD|NCP|TLV|AZ)1117/, cls: 'ldo', desc: 'Linearregler 1 A', vinMax: 15, ioutMax: 1, dropout: 1.3, rthJA: 90, rthJC: 15, tjMax: 125 },
  { mpn: 'LM7805', re: /(?<![A-Z0-9])(LM|L|MC|UA|KA)?78(05|06|08|09|10|12|15|18|24)(C|A|CV|ACV|CT)?(?![0-9-])/, cls: 'ldo', desc: 'Linearregler 1,5 A, TO-220', vinMax: 35, ioutMax: 1.5, dropout: 2, rthJA: 50, rthJC: 5, tjMax: 125 },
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
  { mpn: 'LM2937', re: /LM2937/, cls: 'ldo', desc: 'LDO 500 mA für Kfz, TO-220', vinMax: 26, ioutMax: 0.5, dropout: 0.5, rthJA: 50, rthJC: 3, tjMax: 125 },
  { mpn: 'LM7905', re: /(?<![A-Z0-9])(LM|L|MC|UA|KA)?79(05|06|08|09|12|15|18|24)(C|A|CV|ACV|CT)?(?![0-9-])/, cls: 'ldo', desc: 'Negativ-Linearregler 1,5 A, TO-220', vinMax: 35, ioutMax: 1.5, dropout: 2, rthJA: 50, rthJC: 5, tjMax: 125, note: 'Spannungen als Betrag' },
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
  { mpn: 'LMR33630', re: /LMR3363/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 3 A', vinMax: 36, ioutMax: 3, efficiency: 0.9, tjMax: 150 },
  { mpn: 'AP63203', re: /AP6320[0-5]/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 2 A, SOT-23-6', vinMax: 32, ioutMax: 2, efficiency: 0.9, tjMax: 150 },
  { mpn: 'SY8089', re: /SY8089/, cls: 'switcher', desc: 'Synchroner Abwärtswandler 2 A, SOT-23-5', vinMax: 5.5, ioutMax: 2, efficiency: 0.9, tjMax: 150 },
  { mpn: 'XL4015', re: /XL4015/, cls: 'switcher', desc: 'Abwärtswandler 5 A, TO-263', vinMax: 36, ioutMax: 5, efficiency: 0.9, tjMax: 125 },
  { mpn: 'XL1509', re: /XL1509/, cls: 'switcher', desc: 'Abwärtswandler 2 A, SO-8', vinMax: 40, ioutMax: 2, efficiency: 0.85, tjMax: 125 },
  { mpn: 'MT3608', re: /MT3608/, cls: 'switcher', desc: 'Aufwärtswandler (Boost), SOT-23-6', vinMax: 24, ioutMax: 1, efficiency: 0.9, tjMax: 125, note: 'Schalterstrom 4 A; Ausgangsstrom hängt vom Spannungsverhältnis ab' },
  { mpn: 'R-78E', re: /R-?78E/, cls: 'switcher', desc: 'Schaltregler-Modul 0,5 A (RECOM, Ersatz für 78xx)', vinMax: 28, ioutMax: 0.5, efficiency: 0.9, tjMax: 105 },
  { mpn: 'IRM-30', re: /IRM-?30-?(\d+)/, cls: 'psu', desc: 'AC/DC-Printnetzteil 30 W (Mean Well)', efficiency: 0.86, tjMax: 85, note: 'Volle Leistung bis 50 °C Umgebung, darüber Derating bis 70 °C' },
  { mpn: 'IRM-20', re: /IRM-?20-?(\d+)/, cls: 'psu', desc: 'AC/DC-Printnetzteil 20 W (Mean Well)', efficiency: 0.84, tjMax: 85 },
  { mpn: 'IRM-10', re: /IRM-?10-?(\d+)/, cls: 'psu', desc: 'AC/DC-Printnetzteil 10 W (Mean Well)', efficiency: 0.8, tjMax: 85 },
  { mpn: 'IRM-05', re: /IRM-?0?5-?(\d+)/, cls: 'psu', desc: 'AC/DC-Printnetzteil 5 W (Mean Well)', efficiency: 0.76, tjMax: 85 },
  { mpn: 'HLK-PM', re: /HLK-?(PM|5M|10M)/, cls: 'psu', desc: 'AC/DC-Printnetzteil (Hi-Link)', efficiency: 0.72, tjMax: 85 },
  // ---------------- ICs, Controller, Module ----------------
  { mpn: 'TC4427', re: /TC442[0-9]|MCP140[67]/, cls: 'ic', desc: 'MOSFET-Gate-Treiber', vccMax: 18, tjMax: 150 },
  { mpn: '74AHCT125', re: /74(AHCT|HCT|HC|LVC|AHC)\d{2,4}/, cls: 'ic', desc: 'Logik-IC', vccMax: 5.5, tjMax: 150, pTyp: 0.01 },
  { mpn: 'NE555', re: /(NE|LM|TLC)555/, cls: 'ic', desc: 'Timer-IC', vccMax: 16, tjMax: 150, pTyp: 0.05 },
  { mpn: 'ULN2003', re: /ULN200[34]|ULN2803/, cls: 'ic', desc: 'Darlington-Treiber-Array', vccMax: 50, tjMax: 150 },
  { mpn: 'STM32', re: /STM32[A-Z]\d/, cls: 'mcu', desc: 'STM32-Mikrocontroller', vccMax: 3.6, tjMax: 125, pTyp: 0.1 },
  { mpn: 'ATmega328P', re: /ATMEGA\d+/, cls: 'mcu', desc: 'AVR-Mikrocontroller', vccMax: 5.5, tjMax: 125, pTyp: 0.06 },
  { mpn: 'RP2040', re: /RP2040|RP2350/, cls: 'mcu', desc: 'Raspberry-Pi-Mikrocontroller', vccMax: 3.63, tjMax: 85, pTyp: 0.1 },
  { mpn: 'ATtiny', re: /ATTINY\d+/, cls: 'mcu', desc: 'AVR-Mikrocontroller (ATtiny)', vccMax: 5.5, tjMax: 125, pTyp: 0.02 },
  { mpn: 'SAMD21', re: /SAMD2\d|SAMD5\d/, cls: 'mcu', desc: 'Microchip-SAM-Mikrocontroller', vccMax: 3.6, tjMax: 125, pTyp: 0.03 },
  { mpn: 'nRF52', re: /NRF52\d/, cls: 'mcu', desc: 'Bluetooth-Mikrocontroller (Nordic)', vccMax: 3.6, tjMax: 85, pTyp: 0.03 },
  { mpn: 'CH32V003', re: /CH32V\d/, cls: 'mcu', desc: 'RISC-V-Mikrocontroller (WCH)', vccMax: 5.5, tjMax: 85, pTyp: 0.02, note: 'CH32V2xx/3xx nur bis 3,6 V' },
  { mpn: 'GD32', re: /GD32[A-Z]\d/, cls: 'mcu', desc: 'GD32-Mikrocontroller', vccMax: 3.6, tjMax: 125, pTyp: 0.1 },
  { mpn: 'STM8S', re: /STM8[SL]/, cls: 'mcu', desc: 'STM8-Mikrocontroller', vccMax: 5.5, tjMax: 125, pTyp: 0.03 },
  { mpn: 'PIC', re: /PIC1[0268]F/, cls: 'mcu', desc: 'PIC-Mikrocontroller', vccMax: 5.5, tjMax: 125, pTyp: 0.02, note: 'LF-Varianten nur bis 3,6 V' },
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
  { mpn: 'SX1276', re: /SX127\d|RFM9[56]/, cls: 'ic', desc: 'LoRa-Funkchip/-Modul', vccMax: 3.9, tjMax: 85, pTyp: 0.1, note: 'Senden bis 120 mA' },
  { mpn: 'W5500', re: /W5500/, cls: 'ic', desc: 'Ethernet-Controller (SPI)', vccMax: 3.6, tjMax: 85, pTyp: 0.43 },
  // ---------------- Motortreiber und Gate-Treiber ----------------
  { mpn: 'DRV8833', re: /DRV8833/, cls: 'ic', desc: 'Doppel-H-Brücke 1,5 A', vccMax: 10.8, ioutMax: 1.5, rthJA: 40, tjMax: 150, note: 'Thermisches Pad flächig an Masse anbinden' },
  { mpn: 'DRV8825', re: /DRV8825/, cls: 'ic', desc: 'Schrittmotortreiber', vccMax: 45, ioutMax: 1.5, rthJA: 31, tjMax: 150, note: 'Ohne Kühlung ca. 1,5 A je Spule, Spitze 2,5 A' },
  { mpn: 'A4988', re: /A4988/, cls: 'ic', desc: 'Schrittmotortreiber', vccMax: 35, ioutMax: 1, rthJA: 32, tjMax: 150, note: 'Ohne Kühlung ca. 1 A je Spule, Spitze 2 A' },
  { mpn: 'TMC2209', re: /TMC220[89]/, cls: 'ic', desc: 'Leiser Schrittmotortreiber', vccMax: 29, ioutMax: 2, rthJA: 30, tjMax: 150, note: '2 A eff. nur mit guter Kühlung über das Pad' },
  { mpn: 'TB6612FNG', re: /TB6612/, cls: 'ic', desc: 'Doppel-H-Brücke 1,2 A', vccMax: 15, ioutMax: 1.2, tjMax: 150, note: 'Spitze 3,2 A' },
  { mpn: 'L298N', re: /L298/, cls: 'ic', desc: 'Doppel-H-Brücke 2 A (bipolar)', vccMax: 46, ioutMax: 2, rthJC: 3, rthJA: 35, tjMax: 150, note: 'Bis 2 × 2 V Spannungsabfall – starke Erwärmung' },
  { mpn: 'L293D', re: /L293/, cls: 'ic', desc: 'Vierfach-Halbbrücke 0,6 A', vccMax: 36, ioutMax: 0.6, rthJA: 80, tjMax: 150 },
  { mpn: 'IR2104', re: /IR21\d\d|IRS21\d\d/, cls: 'ic', desc: 'Halbbrücken-Gate-Treiber (Bootstrap)', vccMax: 600, tjMax: 150, note: 'High-Side bis 600 V; Versorgung VCC höchstens 20 V' },
  // ---------------- Analog ----------------
  { mpn: 'LM358', re: /LM358|LM2904/, cls: 'ic', desc: 'Doppel-Operationsverstärker', vccMax: 32, tjMax: 150, pTyp: 0.005 },
  { mpn: 'LM324', re: /LM324|LM2902/, cls: 'ic', desc: 'Vierfach-Operationsverstärker', vccMax: 32, tjMax: 150, pTyp: 0.01 },
  { mpn: 'LM393', re: /LM393|LM339|LM2903/, cls: 'ic', desc: 'Komparator', vccMax: 36, tjMax: 150, pTyp: 0.005 },
  { mpn: 'TL072', re: /TL07[124]|TL08[124]/, cls: 'ic', desc: 'JFET-Operationsverstärker', vccMax: 36, tjMax: 150, pTyp: 0.03 },
  { mpn: 'NE5532', re: /NE553[24]/, cls: 'ic', desc: 'Rauscharmer Audio-Operationsverstärker', vccMax: 44, tjMax: 150, pTyp: 0.1 },
  { mpn: 'MCP6002', re: /MCP600[124]|LMV35[48]/, cls: 'ic', desc: 'Rail-to-Rail-Operationsverstärker (Niedervolt)', vccMax: 5.5, tjMax: 150, pTyp: 0.001 },
  { mpn: 'TL431', re: /TL43[12]|AZ431|ATL431/, cls: 'ic', desc: 'Einstellbare Referenz/Shunt-Regler', vccMax: 36, tjMax: 150 },
  { mpn: 'PC817', re: /PC817|EL817|LTV-?817/, cls: 'ic', desc: 'Optokoppler', vccMax: 35, tjMax: 125, note: 'LED höchstens 50 mA; Isolation 5 kV' },
  { mpn: '6N137', re: /6N137|HCPL-?2601/, cls: 'ic', desc: 'Schneller Optokoppler', vccMax: 7, tjMax: 125 },
  { mpn: 'INA219', re: /INA219/, cls: 'ic', desc: 'Strom-/Leistungsmesser I²C (Messspannung bis 26 V)', vccMax: 26, tjMax: 125, note: 'Versorgung VS höchstens 6 V' },
  { mpn: 'INA226', re: /INA226/, cls: 'ic', desc: 'Strom-/Leistungsmesser I²C (Messspannung bis 36 V)', vccMax: 36, tjMax: 125, note: 'Versorgung VS höchstens 5,5 V' },
  { mpn: 'ADS1115', re: /ADS111[3-5]/, cls: 'ic', desc: '16-Bit-A/D-Wandler I²C', vccMax: 5.5, tjMax: 125, pTyp: 0.001 },
  // ---------------- Schnittstellen ----------------
  { mpn: 'CH340', re: /CH34[01]/, cls: 'ic', desc: 'USB-Seriell-Wandler', vccMax: 5.5, tjMax: 85, pTyp: 0.05 },
  { mpn: 'CP2102', re: /CP210[2-4]/, cls: 'ic', desc: 'USB-Seriell-Wandler', vccMax: 5.25, tjMax: 85, pTyp: 0.07, note: 'VDD-Pin nur 3,6 V; 5 V nur am REGIN/VBUS' },
  { mpn: 'FT232RL', re: /FT232/, cls: 'ic', desc: 'USB-Seriell-Wandler', vccMax: 5.25, tjMax: 125, pTyp: 0.08 },
  { mpn: 'MAX3232', re: /MAX3?232/, cls: 'ic', desc: 'RS-232-Pegelwandler', vccMax: 5.5, tjMax: 150, pTyp: 0.03 },
  { mpn: 'MAX485', re: /MAX48[57]|SN75176/, cls: 'ic', desc: 'RS-485-Transceiver 5 V', vccMax: 5.25, tjMax: 150, pTyp: 0.01 },
  { mpn: 'MAX3485', re: /(SP|MAX)3485/, cls: 'ic', desc: 'RS-485-Transceiver 3,3 V', vccMax: 3.6, tjMax: 150, pTyp: 0.01 },
  { mpn: 'SN65HVD230', re: /SN65HVD23[0-2]/, cls: 'ic', desc: 'CAN-Transceiver 3,3 V', vccMax: 3.6, tjMax: 150, pTyp: 0.03 },
  { mpn: 'TJA1050', re: /TJA105[01]/, cls: 'ic', desc: 'CAN-Transceiver 5 V', vccMax: 5.5, tjMax: 150, pTyp: 0.05 },
  { mpn: 'MCP2551', re: /MCP25[56][12]/, cls: 'ic', desc: 'CAN-Transceiver 5 V', vccMax: 5.5, tjMax: 150, pTyp: 0.05 },
  { mpn: 'MCP2515', re: /MCP2515/, cls: 'ic', desc: 'CAN-Controller (SPI)', vccMax: 5.5, tjMax: 125, pTyp: 0.03 },
  { mpn: 'CD4017', re: /CD40\d\d|HEF40\d\d/, cls: 'ic', desc: 'CMOS-Logik 4000er-Reihe', vccMax: 18, tjMax: 125, pTyp: 0.005 },
  { mpn: 'PCF8574', re: /PCF857[45]/, cls: 'ic', desc: 'Port-Erweiterung I²C', vccMax: 5.5, tjMax: 125 },
  { mpn: 'MCP23017', re: /MCP230(08|17)|MCP23S(08|17)/, cls: 'ic', desc: 'Port-Erweiterung I²C/SPI', vccMax: 5.5, tjMax: 125 },
  // ---------------- Sensoren und Speicher ----------------
  { mpn: 'DS18B20', re: /DS18B20/, cls: 'ic', desc: 'Temperatursensor 1-Wire', vccMax: 5.5, tjMax: 125 },
  { mpn: 'BME280', re: /BME280|BMP280|BME680/, cls: 'ic', desc: 'Umweltsensor I²C/SPI', vccMax: 3.6, tjMax: 85 },
  { mpn: 'SHT31', re: /SHT3[015]|SHT4\d/, cls: 'ic', desc: 'Feuchte-/Temperatursensor I²C', vccMax: 5.5, tjMax: 125 },
  { mpn: 'MPU6050', re: /MPU-?6050|MPU-?9250/, cls: 'ic', desc: 'Bewegungssensor I²C', vccMax: 3.46, tjMax: 85 },
  { mpn: 'DS3231', re: /DS323[12]/, cls: 'ic', desc: 'Echtzeituhr I²C', vccMax: 5.5, tjMax: 85 },
  { mpn: 'AT24C', re: /AT24C\d|24LC\d|24C0[248]/, cls: 'ic', desc: 'EEPROM I²C', vccMax: 5.5, tjMax: 125 },
  { mpn: 'W25Q', re: /W25Q\d/, cls: 'ic', desc: 'SPI-Flash', vccMax: 3.6, tjMax: 85, pTyp: 0.03 }
]

// ---------------- Anschlussbelegung je Gehäuse (Datenblatt, Pad 1, 2, 3 …) ----------------
// Rollen: G/D/S (MOSFET), B/C/E (Transistor), IN/OUT/GND/ADJ/EN/NC (Regler). ADJ und GND gelten als gleich.
export interface Pinout { pkg: RegExp; pkgName: string; pins: string[] }
const SOT23 = /SOT-?23(-?3)?(?![-_]?\d)|SOT-?323|SC-?70-?3/, TO220 = /TO-?220|TO-?247|TO-?3P/, DPAK = /TO-?252|DPAK|TO-?263|D2PAK/, TO92 = /TO-?92/, SOT223 = /SOT-?223/, SOT89 = /SOT-?89/, TO126 = /TO-?126/, SOT235 = /SOT-?23-?5|SOT-?25\b|SOT-?753|TSOT-?23-?5/
const po = (pkg: RegExp, pkgName: string, pins: string) => ({ pkg, pkgName, pins: pins.split(' ') })
const MOS_SOT23 = [po(SOT23, 'SOT-23', 'G S D')], MOS_TO220 = [po(TO220, 'TO-220', 'G D S'), po(DPAK, 'DPAK', 'G D S')]
const BJT_SOT23 = po(SOT23, 'SOT-23', 'B E C')
const PINOUTS: Record<string, Pinout[]> = {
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
  XC6206: [po(SOT23, 'SOT-23', 'GND OUT IN')], MCP1700: [po(SOT23, 'SOT-23', 'GND OUT IN')], HT7333: [po(SOT89, 'SOT-89', 'GND IN OUT')],
  AP2112K: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')], ME6211: [po(SOT235, 'SOT-23-5', 'IN GND EN NC OUT')]
}
for (const s of SEEDS) for (const [k, v] of Object.entries(PINOUTS)) if (s.mpn === k) s.pinout = v
// Leistungs-MOSFETs im TO-220/TO-247/DPAK: einheitlich Gate, Drain, Source
for (const s of SEEDS) if (s.cls === 'mosfet' && !s.pinout && /TO-220|TO-247|DPAK/.test(s.desc)) s.pinout = MOS_TO220
/** Belegung für ein Gehäuse (Footprint-Name), falls in der Datenbank. */
export function pinoutFor(d: PartData | undefined, footprint: string): Pinout | undefined {
  const n = footprint.toUpperCase()
  return d?.pinout?.find(p => p.pkg.test(n))
}

/** Bauteil anhand von Wert/Kommentar und Bibliotheksnamen in der Datenbank suchen. */
export function findSeed(...texts: string[]): PartData | undefined {
  for (const t of texts) {
    const s = t.toUpperCase().replace(/\s+/g, '')
    if (s.length < 3) continue
    for (const seed of SEEDS) if (seed.re.test(s)) { const { re: _re, ...data } = seed; return data }
  }
  return undefined
}
export const seedCount = SEEDS.length
