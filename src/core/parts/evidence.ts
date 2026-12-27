// Fundstellen der Bauteildaten in db.ts: [Typ, dort gelesene Felder, Dokument mit Stelle und Tag]. Es gilt die erste passende Zeile.
// Ein Feld, das hier nicht steht, ist allgemeine Kenntnis. Die Muster sind absichtlich eng: Eine Zeile der Datenbank deckt oft ähnliche
// Typen anderer Hersteller mit ab, und für die wurde nichts nachgelesen.
import { gelesen as g, NOT_READ } from './origin'

const AMR = '„Absolute Maximum Ratings"', ROC = '„Recommended Operating Conditions"', MR = '„Maximum Ratings"'
const FET = 'vdsMax idMax rdsOn vgsDrive rthJA tjMax', FETP = `${FET} rthJC`, BJT = 'vceMax icMax ptot rthJA tjMax', BJTP = `${BJT} rthJC`
/** Leistungs-MOSFETs aus dem Infineon-Archiv: Titelseite, Grenzwerte und „Thermal Resistance" auf Seite 1 */
const ir = (re: RegExp, type: string, rev: string, note = ''): Evidence => [re, FETP, g(`Infineon ${type} (${rev})`, `S. 1 ${AMR} und „Thermal Resistance"${note}`)]
export type Evidence = [RegExp, string, string]
export const EVIDENCE: Evidence[] = [
  // ---------------- MOSFETs ----------------
  ir(/IRF4905/, 'IRF4905PbF', 'Rev. 2.2'), ir(/IRF9540N/, 'IRF9540NPbF', 'Rev. 2.1'), ir(/IRF5305/, 'IRF5305PbF', 'Rev. 2.1'), ir(/IRFZ44N/, 'IRFZ44NPbF', 'Rev. 2.1'), ir(/IRLZ44N/, 'IRLZ44NPbF', 'Rev. 2.1'),
  ir(/IRLZ34N/, 'IRLZ34NPbF', 'Rev. 2.1'), ir(/IRF540N/, 'IRF540NPbF', 'Rev. 2.1'), ir(/IRF3205/, 'IRF3205PbF', 'Rev. 2.1', '; Strom: Grenze des Gehäuses 75 A, der Chip allein 110 A'),
  ir(/IRLB8721/, 'IRLB8721PbF', '22.04.2009'), ir(/IRLR7843/, 'IRLR7843PbF', '30.04.2008', '; Strom: Grenze des Gehäuses 30 A, der Chip allein 161 A'), ir(/IRF520N/, 'IRF520NPbF', 'Rev. 2.1'), ir(/IRF640N/, 'IRF640NPbF', 'Rev. 2.1'),
  ir(/IRF3710/, 'IRF3710PbF', 'Rev. 2.1'), ir(/IRF1404/, 'IRF1404PbF', 'Rev. 2.1', '; Strom: Grenze des Gehäuses 75 A'), ir(/IRF1405/, 'IRF1405PbF', 'Rev. 2.1', '; Strom: Grenze des Gehäuses 75 A'),
  ir(/IRLB3034/, 'IRLB3034PbF', '14.01.2009', '; Strom: Grenze des Gehäuses 195 A'), ir(/IRFP250N/, 'IRFP250NPbF', 'Rev. 2.1'), ir(/IRFP260N/, 'IRFP260NPbF', 'Rev. 2.1'),
  [/IRF740(?!\w*[ALB]C)/, FETP, g('Vishay IRF740 (Dok. 91054 Rev. D)', `S. 1 ${AMR}, S. 2 „Thermal Resistance Ratings"`)], [/IRF840(?!\w*[ALB]C)/, FETP, g('Vishay IRF840 (Dok. 91070 Rev. E)', `S. 1 ${AMR}, S. 2 „Thermal Resistance Ratings"`)],
  [/AO3400A/, 'vdsMax idMax tjMax', g('AOS AO3400A (Rev. 3.1)', AMR)], [/AO3400/, 'vdsMax rdsOn vgsDrive rthJA tjMax', g('AOS AO3400 (Rev. 8)', AMR)], [/AO3401A/, FET, g('AOS AO3401A (Rev. 3.1)', AMR)],
  [/SUD50P04-08/, FET, g('Vishay SUD50P04-08 (Dok. 65594 Rev. B)', `S. 1 ${AMR}`)], [/SQD50P06-15L/, FET, g('Vishay SQD50P06-15L (Dok. 69098 Rev. E)', `S. 1 ${AMR}`)], [/SQD50P08-25L/, FET, g('Vishay SQD50P08-25L (Dok. 72217 Rev. B)', `S. 1 ${AMR}`)],
  [/AO3422/, FET, g('AOS AO3422', AMR)], [/SSM3K2615R/, FET, g('Toshiba SSM3K2615R (Rev. 2.0)', 'S. 2 Tab. 4, S. 3 Tab. 5.1')], [/IRLR3636/, FET, g('Infineon IRLR3636PbF (PD-96224)', `S. 1 ${AMR}`)], [/MCP141[56]/, 'vccMin vccMax tjMax', g('Microchip MCP1415/16 (DS20002092G)', 'Tab. 1-1 und 1-2')], [/DRV8871/, 'vccMax tjMax', g('TI DRV8871 (SLVSCY9B)', ROC)],
  [/TPS6302[01]/, 'vinMax ioutMax efficiency rthJA', g('TI TPS63020/21 (SLVS916I)', 'S. 1, „Recommended Operating Conditions", „Thermal Information", Gl. 2', '2026-12-27')],
  [/TPS6300[0-2]/, 'vinMax rthJA', g('TI TPS63000/1/2 (SLVS520C)', ROC)], [/BQ2407\d/, 'vccMin vccMax rthJA', g('TI BQ2407x (SLUS810N)', ROC)], [/DW01/, 'vccMax tjMax', g('DW01A (Rev. B)', AMR)], [/AON7423/, 'vdsMax rthJA', g('AOS AON7423 (Rev. 1.0)', `S. 1 ${AMR}`)],
  [/SI2302CDS/, 'vdsMax idMax tjMax', g('Vishay Si2302CDS (Dok. 68645 Rev. D)', AMR)], [/SI2301[BC]DS/, 'vdsMax idMax tjMax', g('Vishay Si2301CDS/Si2301BDS (Dok. 65181)', 'Vergleichstabelle')],
  [/IRLML6344/, FET, g('Infineon IRLML6344PbF', `S. 1 ${AMR}`)], [/IRLML2502/, FET, g('Infineon IRLML2502PbF (24.04.2014)', `S. 1 ${AMR}`)], [/IRLML6402/, 'vdsMax idMax rdsOn vgsDrive', g('Infineon IRLML6402PbF', `S. 1 ${AMR}`)],
  [/DMG2305UX/, 'vdsMax idMax rdsOn vgsDrive rthJA tjMax', g('Diodes DMG2305UX (DS36196 Rev. 8)', `S. 2 ${MR} und „Thermal Characteristics"`)],
  [/2N7000/, 'vdsMax idMax rthJA tjMax', g('onsemi 2N7000/2N7002/NDS7002A (03/2025, Rev. 11)', `S. 2 ${AMR}`)], [/2N7002(?![A-Z]*[EKVW])/, 'vdsMax idMax tjMax', g('onsemi 2N7000/2N7002/NDS7002A (03/2025, Rev. 11)', `S. 2 ${AMR}; andere Hersteller nennen bis 0,17 A`)],
  [/BSS138(?!W|K|P)/, FET, g('onsemi BSS138 (04/2024, Rev. 7)', `S. 2 ${AMR}`)], [/BSS84(?!W|K|P|DW)/, FET, g('onsemi BSS84 (10/2021, Rev. 5)', `S. 2 ${AMR}`)], [/BS170/, FET, g('onsemi BS170/MMBF170 (Rev. 9)', `S. 2 ${AMR} und „Thermal Characteristics"`)],
  // ---------------- Bipolartransistoren ----------------
  [/BC54[678]/, BJT, g('onsemi BC546/D (08/2021, Rev. 8)', `S. 1 ${MR}`)], [/BC55[678]/, BJT, g('onsemi BC556B/D (03/2007, Rev. 3)', `S. 1 ${MR}`)], [/BC327/, BJT, g('onsemi BC327-FCS/D (01/2024, Rev. 2)', `S. 1 ${AMR}`)],
  [/BC84[6-9]/, BJT, g('onsemi BC846ALT1/D (Rev. 21)', `S. 1 ${MR}, Wärmewiderstand auf FR-5`)], [/BC85[6-9]/, BJT, g('onsemi BC856ALT1/D (Rev. 18)', `S. 1 ${MR}, Wärmewiderstand auf FR-5`)],
  [/BC817/, BJT, g('onsemi BC817-16LT1/D (Rev. 19)', `S. 1 ${MR}, Wärmewiderstand auf FR-5`)], [/BC807/, 'vceMax icMax tjMax', g('onsemi BC807-16LT1/D (Rev. 18)', `S. 1 ${MR}`)],
  [/P2N2222/, BJT, g('onsemi P2N2222A/D (01/2013, Rev. 7)', `S. 1 ${MR}`)], [/2N3904/, 'vceMax icMax ptot', g('onsemi 2N3903/D (08/2021, Rev. 9)', `S. 1 ${MR}`)], [/2N3906/, 'vceMax ptot rthJA tjMax', g('onsemi 2N3906/D (02/2010, Rev. 4)', `S. 1 ${MR}`)],
  [/2N5401/, 'vceMax ptot tjMax', g('onsemi 2N5401 (Rev. 2.1)', AMR)],
  [/TIP12[0-2567]/, BJTP, g('onsemi TIP120/D (06/2024, Rev. 10)', `S. 2 ${MR} und „Thermal Characteristics"`)], [/TIP3[12]/, BJTP, g('onsemi TIP31A/D (06/2024, Rev. 17)', `S. 1 ${MR} und „Thermal Characteristics"`)],
  [/TIP4[12]/, BJTP, g('onsemi TIP41A/D (06/2024, Rev. 12)', `S. 1 ${MR}, S. 2 „Thermal Characteristics"`)],
  [/BD13[569]|BD140/, BJTP, g('ST BD135/BD136/BD139/BD140', `Tab. 2 ${AMR} und Tab. 3 „Thermal data"`)], [/BD137/, 'vceMax rthJA rthJC', g('onsemi BD135/D (06/2024, Rev. 18)', `S. 1 ${MR}`)],
  // ---------------- Dioden ----------------
  [/1N400[1-7]/, 'vrrm ifMax vf tjMax', g('Vishay 1N4001 … 1N4007 (Dok. 88503, 29.04.2020)', MR)], [/1N4148/, 'vrrm ifMax rthJA tjMax', g('Vishay 1N4148 (Dok. 81857 Rev. 1.6)', `${AMR}: Mittelwert 150 mA, reiner Gleichstrom 300 mA`)],
  [/1N581[789]/, 'vrrm ifMax vf rthJA tjMax', g('Vishay 1N5817 … 1N5819 (Dok. 88525, 01.07.2020)', `${MR}, „Electrical" und „Thermal Characteristics"`)], [/1N582[012]/, 'vrrm ifMax vf rthJA tjMax', g('Vishay 1N5820 … 1N5822 (Dok. 88526, 05.04.2019)', `${MR}, „Electrical" und „Thermal Characteristics"`)],
  [/SS1[2-6]/, 'vrrm ifMax vf rthJA', g('Vishay SS12 … SS16 (Dok. 88746, 23.04.2020)', `${MR} und „Thermal Characteristics"`)], [/SS3[2-6]/, 'vrrm ifMax vf rthJA', g('Vishay SS32 … SS36 (Dok. 88751, 23.04.2020)', `${MR} und „Thermal Characteristics"`)],
  [/SBR8U60P5/, 'vrrm ifMax vf rthJA tjMax', g('Diodes SBR8U60P5 (DS31731 Rev. 8-2, 04/2013)', `S. 2 ${MR} und „Thermal Characteristics" (kleinste Kupferfläche)`)],
  [/1N540[0-8]/, 'vrrm ifMax vf rthJA tjMax', g('Vishay 1N5400 … 1N5408 (Dok. 88516, 19.12.2025)', `${MR}, „Electrical" und „Thermal Characteristics"`)], [/UF400[1-7]/, 'vrrm ifMax vf rthJA tjMax', g('Vishay UF4001 … UF4007 (Dok. 88755, 06.04.2020)', `${MR}, „Electrical" und „Thermal Characteristics"`)],
  [/FR10[67]/, 'vrrm vf rthJA', g('Diodes FR106/FR107 (DS26001 Rev. 5)', `S. 1 ${MR}`)], [/BAT54/, 'vrrm ifMax', g('onsemi BAT54SL (05/2021, Rev. 18)', `S. 1 ${MR}`)],
  // ---------------- Linearregler ----------------
  [/AMS1117/, 'vinMax dropout rthJA tjMax', g('AMS AMS1117', `S. 2 ${AMR}, S. 3 „Dropout Voltage" (bei 0,8 A)`)], [/TLV1117LV/, 'vinMin vinMax ioutMax', g('TI TLV1117LV (SBVS160C)', `Kap. 6.3 ${ROC}`)],
  [/^L78M/, 'vinMax ioutMax tjMax', g('ST L78M (DS0425 Rev. 24)', `Tab. 1 ${AMR}; L78M20 und L78M24: 40 V`)], [/^L78(05|06|08|09|10|12|15|18|24)/, 'vinMax ioutMax dropout rthJA rthJC', g('ST L78 (DS0422 Rev. 38)', `Tab. 1 ${AMR}, Tab. 2 „Thermal data"`)],
  [/(UA)?78L(05|09|10|12|15)/, 'vinMax ioutMax', g('TI UA78L (SLVS010X)', `Kap. 6.1 ${AMR} (ältere Ausführung: 05 bis 10 V 30 V, ab 12 V 35 V)`)],
  [/^LM79(05|12|15)/, 'vinMax tjMax', g('TI LM79xx (SNOSBQ7C)', `S. 2 ${AMR}: LM7905 25 V, LM7912 und LM7915 35 V`)],
  [/LM317(?![LM]\w)/, 'vinMax ioutMax', g('TI LM317 (SLVS044Z)', `Kap. 6.1 ${AMR}: gemeint ist Eingang minus Ausgang`)], [/LM337/, 'vinMax ioutMax', g('TI LM337 (SLVS047L)', `${AMR}: gemeint ist Eingang minus Ausgang`)],
  [/AP2112/, 'vinMax ioutMax dropout', g('Diodes AP2112 (DS39724 Rev. 2)', `S. 3 ${ROC}`)], [/MCP1700/, 'vinMax ioutMax', g('Microchip MCP1700 (DS20001826E)', '„DC Characteristics"')],
  [/MCP1702/, 'vinMin vinMax ioutMax dropout', g('Microchip MCP1702 (DS22008E)', '„DC Characteristics" (Abfall: Höchstwert der Ausführung 3,3 V)')], [/MCP1703(?!A)/, 'vinMin vinMax ioutMax dropout', g('Microchip MCP1703 (DS22049F)', '„DC Characteristics" (Abfall: Höchstwert der Ausführung 3,3 V)')],
  [/LP2985/, 'vinMax ioutMax', g('TI LP2985 (SLVS522S)', `Kap. 5.3 ${ROC}`)], [/MIC5219/, 'vinMin vinMax ioutMax dropout', g('Microchip MIC5219 (DS20006021A)', '„Operating Ratings" und „Electrical Characteristics"')],
  [/TLV702/, 'vinMax ioutMax', g('TI TLV702 (SLVSAG6D)', `Kap. 6.3 ${ROC}`)], [/TLV757\d\dP|TLV757P/, 'vinMin vinMax ioutMax', g('TI TLV757P (SBVS322C)', ROC)], [/TPS7A05/, 'vinMin vinMax ioutMax', g('TI TPS7A05', ROC)],
  [/TPS795/, 'vinMin vinMax ioutMax', g('TI TPS795 (SLVS350L)', ROC)], [/AP2210/, 'vinMin vinMax ioutMax', g('Diodes AP2210', ROC)],
  [/SPX3819/, 'vinMin vinMax ioutMax tjMax', g('MaxLinear SPX3819 (Rev. 2.0.5)', 'S. 2 „Operating Ratings"')], [/LM2937/, 'vinMax ioutMax dropout tjMax', g('TI LM2937 (SNVS100F)', `Kap. 6.3 ${ROC}`)],
  // ---------------- Schaltregler ----------------
  [/LM2596/, 'ioutMax', g('TI LM2596 (SNVS124G)', 'Titel')], [/LM2576/, 'vinMax ioutMax tjMax', g('TI LM2576/LM2576HV (SNVS107G)', `Kap. 6.3 ${ROC}: LM2576 40 V, LM2576HV 60 V`)],
  [/TPS54331/, 'vinMax ioutMax tjMax', g('TI TPS54331 (SLVS839H)', `Kap. 6.3 ${ROC}`)], [/TPS5430(?!\d)/, 'vinMax ioutMax', g('TI TPS5430 (SLVS632L)', ROC)], [/LMR33630/, 'vinMax ioutMax', g('TI LMR33630 (SNVSAN3F)', 'S. 1 „Features"')],
  [/AP6320[0135]/, 'vinMax ioutMax rthJA tjMax', g('Diodes AP63200/1/3/5 (DS41326 Rev. 3)', `S. 4 ${ROC} und „Thermal Resistance", Abschnitt „Thermal Shutdown" ff. (TJ höchstens 125 °C)`)], [/MT3608/, 'vinMax', g('Aerosemi MT3608', '„Electrical Characteristics": Operating Input Voltage 2 … 24 V')],
  [/TPS62903/, 'vinMin vinMax ioutMax tjMax', g('TI TPS62903 (SLVSES3A)', ROC)], [/TPS62902/, 'vinMin vinMax ioutMax tjMax', g('TI TPS62902 (SLVSFM1A)', `Kap. 6.3 ${ROC}`)], [/TPS54360B?/, 'vinMin vinMax ioutMax tjMax', g('TI TPS54360B (SNVSB93)', ROC)],
  [/LMR38020/, 'vinMin vinMax ioutMax tjMax', g('TI LMR38020 (SNVSC40E)', ROC)], [/TLV62568/, 'vinMin vinMax ioutMax tjMax', g('TI TLV62568 (SLVSD89B)', `Kap. 6.3 ${ROC}`)], [/TLV62569/, 'vinMin vinMax ioutMax tjMax', g('TI TLV62569 (SLVSDG1C)', ROC)],
  [/LM3671/, 'vinMin vinMax ioutMax tjMax', g('TI LM3671', ROC)], [/TPS6303[01]/, 'vinMin vinMax tjMax', g('TI TPS63030/TPS63031 (SLVS696D)', ROC)],
  [/TPS61088/, '', `Auszug aus einer Suche auf ti.com (2,7 … 12 V, 125 °C); ${NOT_READ}`],
  // ---------------- ICs ----------------
  [/74LVC07/, 'vccMin vccMax', g('TI SN74LVC07A (SCAS595W)', `Kap. 6.3 ${ROC}: 1,65 … 5,5 V`)],
  [/N[AE]555/, 'vccMax', g('TI NE555 (SLFS022K)', ROC)], [/ULN200[34]A/, 'vccMax', g('TI ULN2003A/ULN2004A (SLRS027T)', `Kap. 5.1 ${AMR}: Kollektorspannung der Ausgänge`)],
  [/CH32V203/, 'vccMax', g('WCH CH32V203 (V2.7)', '„General operating conditions"')], [/STM8L051/, 'vccMin vccMax', g('ST STM8L051F3 (DS9178 Rev 4)', 'Tab. 15 „General operating conditions": 1,8 … 3,6 V')],
  [/PIC18F\d+J\d/, 'vccMax', g('Microchip PIC18F46J50 (DS39931D)', 'Kap. 30.1 „Supply Voltage", D001: höchstens 3,6 V')], [/SX127[6789]/, 'vccMin vccMax', g('Semtech SX1276/77/78/79 (Rev. 4)', 'Tab. 4 „Operating Range": 1,8 … 3,7 V')],
  [/DRV8833/, 'vccMax ioutMax', g('TI DRV8833 (SLVSAR1E)', ROC)], [/DRV8825/, 'vccMax', g('TI DRV8825 (SLVSA73F)', ROC)], [/L298/, 'vccMax ioutMax rthJC rthJA', g('ST L298 (DS0218 Rev. 5)', `Tab. 1 ${AMR}, Tab. 2 „Thermal data", Betriebsspannung aus den „Electrical characteristics"`)],
  [/L293D/, 'vccMax ioutMax tjMax', g('TI L293/L293D (SLRS008D)', `Kap. 6.1 ${AMR} und 6.3 ${ROC}`)], [/IRS?2104/, 'vccMax pinMax', g('Infineon IR2104(S) (PD60046-S)', `${ROC} und ${AMR}`)],
  [/LM3(21|24|58)LV/, 'vccMin vccMax', g('TI LM321LV/LM324LV/LM358LV (SBOS944E)', `Kap. 6.3 ${ROC}: 2,7 … 5,5 V`)], [/LM2904/, 'vccMax', g('TI LM358/LM2904 (SLOS068AB)', `Kap. 5.3 ${ROC}`)], [/LM358/, 'vccMax', g('TI LM358/LM2904 (SLOS068AB)', `Kap. 5.3 ${ROC}: 30 V, zerstörend ab 32 V`)],
  [/INA219/, 'vccMax pinMax', g('TI INA219 (SBOS448G)', `„Pin Functions" und ${AMR}`)], [/INA226/, 'vccMax pinMax', g('TI INA226 (SBOS547C)', `„Pin Functions" und ${AMR}`)], [/ADS111[345]/, 'vccMax', g('TI ADS1113/4/5 (SBAS444E)', ROC)],
  [/CP2102(?!N)/, 'pinMax', g('Silicon Labs CP2102 (Rev. 1.0)', 'Tab. „Global DC Electrical Characteristics": VDD bis 3,6 V, zerstörend ab 4,2 V')],
  [/MAX485/, 'vccMin vccMax', g('HTC MAX485E (Nachbau, R1.1)', `${ROC}: 4,75 … 5,25 V`) + '; Datenblatt von Maxim nicht erreichbar'],
  [/TJA1050/, 'vccMin vccMax', g('NXP TJA1050 (2003 Oct 22)', '„Characteristics": VCC 4,75 … 5,25 V')], [/TJA1051/, 'vccMin vccMax', g('NXP TJA1051 (Rev. 9)', 'Tab. „Quick reference data": VCC 4,5 … 5,5 V')], [/MCP2551/, 'vccMin vccMax', g('Microchip MCP2551 (DS20001667G)', '„DC Specifications": VDD 4,5 … 5,5 V')],
  // ---------------- Hinweise auf eine schwächere Quelle: kein Feld gilt als nachgelesen ----------------
  [/W25Q\d+JW/, '', `Winbond W25Q128JW: 1,7 … 1,95 V nach Händlerangaben, ${NOT_READ}`], [/IS25WP/, '', `ISSI IS25WP128F: 1,65 … 1,95 V nach einem Auszug, ${NOT_READ}`], [/GD25L/, '', `GigaDevice, Produktseite GD25LQ64E: 1,65 … 2,0 V, ${NOT_READ}`],
  [/MX25U/, 'vccMin vccMax', g('Macronix MX25U6432F (Rev. 1.1)', '„DC Characteristics": 1,65 … 2,0 V')]
]
