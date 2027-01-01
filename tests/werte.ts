// Falsche Werte und Typen an fertigen Platinen: Fünf Platinen werden aus einem Wunsch gebaut und sind „bestellfertig". Je Fall wird ein Wert
// oder Typ geändert.
//   schlecht  darf nicht „bestellfertig" bleiben, und der Befund muss Bauteil, Istwert und Sollbereich nennen (nicht nur die Bestellnummer)
//   gut       bleibt „bestellfertig"; hat das Teil keine Nummer in der eingebauten Liste, darf nur die Bestellnummer offen sein
// Danach kleine Schaltungen von Hand, an denen die Regeln einzeln stehen: richtig beschaltet still, falsch beschaltet laut, ohne Angabe „nicht geprüft".
//   npx tsx tests/werte.ts [Teil eines Fallnamens]
import { geprueft } from './fixtures/geprueft'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board, Footprint, Pad } from '../src/core/model'
import { designReviewSplit, reviewWaivable, type ReviewFinding } from '../src/core/review/review'
import { addWaiver, makeWaiver } from '../src/core/review/waivers'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'

process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
process.env.BOARDLAB_LIVE_FILE ??= 'aus'
interface Reply { isError?: boolean; content: { text?: string }[] }
function desk(text?: string) {
  const s = new Session(), t = new Map<string, (a: unknown) => Promise<Reply>>()
  registerTools({ registerTool: (n: string, _: unknown, run: (a: unknown) => Promise<Reply>) => { t.set(n, run); return {} }, server: { setRequestHandler() { /* nicht gebraucht */ }, _requestHandlers: new Map() } } as never, s)
  if (text) s.board = loadProject(text)
  const call = async (n: string, a: Record<string, unknown> = {}) => { const r = await t.get(n)!(a), out = r.content.map(c => c.text ?? '').join('\n'); if (r.isError) throw new Error(`${n}: ${out.slice(0, 300)}`); return out }
  return { s, call }
}
const WISH: Record<string, string> = {
  akku: 'ESP32-C3 mit Li-Ion-Akku, USB-C Laden, I2C-Sensorstecker und Status-LED, 2 Lagen',
  industrie: 'ESP32-S3 an 24 V mit CAN-Bus und RS-485, 2 Lastausgänge je 1 A für Relais, 4 Lagen',
  motor: 'ESP32-S3 mit 2 DC-Motoren 9 V je 1 A, Versorgung 9 V Netzteil, USB-C, 2 Lagen',
  opto: 'ATmega328 mit 12 V Versorgung, 8 Optokoppler-Eingänge, RS-485 und 2 Status-LEDs, 2 Lagen',
  usb: 'ESP32-S3 Sensorplatine mit USB-C, I2C, 3 Status-LEDs und 2 Tastern, 2 Lagen',
  relais: 'ESP32-C3 mit 4 Ausgängen für externe 12-V-Relais je 100 mA, Versorgung 12 V Netzteil, 2 Status-LEDs, 2 Lagen',
  luefter: 'ESP32-C3 schaltet 2 Lüfter 12 V je 0,3 A ein und aus, NTC Temperatursensor, Versorgung 12 V Netzteil, 2 Lagen',
  can: 'STM32 mit CAN-Bus, Versorgung 12 V, 2 Status-LEDs und Taster, 2 Lagen',
  klima: 'Sensorplatine mit ESP32-C3, USB-C, BME280 und OLED Anschluss über I2C, 1 Taster, 2 Lagen',
  steckmodul: 'Sensorplatine mit Raspberry Pi Pico, BME280 über I2C, 2 Taster, 2 Status-LEDs, 2 Lagen'
}
function build(text: string): Board {
  const d = desk(), answers: Record<string, string> = {}
  for (let k = 0; k < 6; k++) {
    const p = d.s.planDesign({ text, answers } as never) as { open_questions?: { field: string; options?: string[] }[] }; let more = false
    for (const q of p.open_questions ?? []) if (!(q.field in answers) && q.options?.length) { answers[q.field] = q.options[0]; more = true }
    if (!more) break
  }
  d.s.buildDesign({ text, answers, approval: 'confirmed' } as never); return d.s.board!
}

/** Bauteile nach Rolle: Kennbuchstabe, Netze (alle müssen am Bauteil hängen), Muster im Wert. Bezeichner wechseln mit der Zählung im Entwurf. */
type Find = [letter: string, nets: string[], value?: RegExp]
const refsOf = (b: Board, [l, nets, v]: Find): string[] => b.footprints.filter(f => new RegExp(`^${l}\\d`).test(f.ref) && nets.every(n => f.pads.some(p => b.nets[p.net] === n)) && (!v || v.test(f.value))).map(f => f.ref)
type Step = { at: Find; set?: Record<string, unknown>; remove?: boolean; /** Anschluss von einem Netz auf ein anderes legen (Pinnummer, neues Netz; '' = offen lassen) */ wire?: [pin: string, to: string][]; /** nur das erste gefundene Bauteil */ one?: boolean }
type Case = [base: string, name: string, want: 'gut' | 'schlecht' | 'sperrt', says: RegExp[], steps: Step[]]
const set = (at: Find, value: string, lcsc?: string, one?: boolean): Step => ({ at, set: { value, ...(lcsc ? { lcsc } : {}) }, one })

const CASES: Case[] = [
  // ---------- Kanalart ----------
  ['akku', 'P-Kanal-Verpolschutz der Zelle durch N-Kanal ersetzt', 'sperrt', [/AO3400A/, /N-Kanal/, /P-Kanal/], [set(['Q', ['BAT_GATE']], 'AO3400A', 'C20917')]],
  ['akku', 'Zellenschutz: N-Kanal durch P-Kanal ersetzt', 'sperrt', [/AO3401A/, /P-Kanal/, /DW01A/], [set(['Q', ['BP_OD']], 'AO3401A', 'C15127')]],
  ['industrie', 'Schalter nach Masse: N-Kanal durch P-Kanal ersetzt', 'sperrt', [/AO3401A/, /P-Kanal/, /N-Kanal/], [set(['Q', ['LOAD1_N']], 'AO3401A', 'C15127')]],
  ['motor', 'Verpolschutz am Eingang durch N-Kanal ersetzt', 'sperrt', [/AO3400A/, /N-Kanal/], [set(['Q', ['VIN_RAW']], 'AO3400A', 'C20917')]],
  ['akku', 'anderer P-Kanal in SOT-23', 'gut', [], [set(['Q', ['BAT_GATE']], 'IRLML6402')]],
  ['akku', 'P-Kanal, der an einer Zelle nicht voll durchschaltet', 'schlecht', [/AO3407A/, /3,7 V/, /4,5 V/], [set(['Q', ['BAT_GATE']], 'AO3407A')]],
  ['akku', 'andere N-Kanal-Typen im Zellenschutz', 'gut', [], [set(['Q', ['BP_D']], 'IRLML6344')]],
  ['industrie', 'Verpolschutz mit vollem Typnamen', 'gut', [], [set(['Q', ['VIN_RAW']], 'SQD50P08-25L_GE3', 'C5334380')]],
  // ---------- Bauform ----------
  ['industrie', 'SOT-23-Transistor auf dem Platz für TO-252', 'schlecht', [/AO3400A/, /SOT-23/, /TO-252/], [set(['Q', ['LOAD1_N']], 'AO3400A', 'C20917')]],
  ['motor', 'TO-252 mit SOT-23-P-Kanal', 'schlecht', [/AO3401A/, /SOT-23/, /TO-252/], [set(['Q', ['VIN_RAW']], 'AO3401A', 'C15127')]],
  ['opto', 'Controller im DIP-Gehäuse auf dem Platz für TQFP', 'schlecht', [/ATmega328P-PU/, /DIP-28/, /TQFP/], [set(['U', ['AVR_RESET']], 'ATmega328P-PU')]],
  ['industrie', 'voller Typname des Transistors', 'gut', [], [set(['Q', ['LOAD1_N']], 'IRLR3636TRPBF', 'C67279')]],
  // ---------- Ladebaustein ----------
  ['akku', 'ISET 100 Ω', 'sperrt', [/100 Ω/, /8,9 A|8900 mA/, /1500 mA|1,5 A/, /590 Ω/], [set(['R', ['ISET']], '100', 'C22775')]],
  ['akku', 'ISET 180 Ω', 'sperrt', [/180 Ω/, /1500 mA|1,5 A/], [set(['R', ['ISET']], '180', 'C22828')]],
  ['akku', 'ISET 20 kΩ', 'schlecht', [/20 kΩ/, /8,9 kΩ/], [set(['R', ['ISET']], '20k', 'C4184')]],
  ['akku', 'TS 1 kΩ', 'schlecht', [/1 kΩ/, /0,075 V|75 mV/, /0,3/, /2,1/], [set(['R', ['TS']], '1k', 'C21190')]],
  ['akku', 'ISET 1,8 kΩ für 500 mA, andere Schreibweise', 'gut', [], [set(['R', ['ISET']], '1,8 kΩ')]],
  ['akku', 'ISET 1,2 kΩ für 740 mA', 'gut', [], [set(['R', ['ISET']], '1k2', 'C22765')]],
  ['akku', 'ISET 3 kΩ für 300 mA', 'gut', [], [set(['R', ['ISET']], '3k', 'C4211')]],
  ['akku', 'TS 8,2 kΩ im erlaubten Fenster', 'gut', [], [set(['R', ['TS']], '8k2', 'C25981')]],
  // ---------- Freilaufdiode des Reglers ----------
  ['industrie', 'Freilaufdiode des Reglers 1N4148W', 'schlecht', [/1N4148W/, /150 mA|0,15 A/, /Schottky/], [set(['D', ['SW']], '1N4148W', 'C81598')]],
  ['industrie', 'Freilaufdiode des Reglers BAT54', 'schlecht', [/BAT54/, /200 mA|0,2 A/, /A/], [set(['D', ['SW']], 'BAT54')]],
  ['industrie', 'Freilaufdiode des Reglers mit Gurtkürzel', 'gut', [], [set(['D', ['SW']], 'SBR8U60P5-7', 'C460954')]],
  // ---------- Schaltfrequenz, Kompensation, Drossel ----------
  ['industrie', 'RT 1 kΩ', 'schlecht', [/1 kΩ/, /100 kHz/, /2500 kHz|2,5 MHz/], [set(['R', ['RT']], '1k', 'C21190')]],
  ['industrie', 'RT 10 MΩ', 'schlecht', [/10 MΩ/, /100 kHz/], [set(['R', ['RT']], '10M')]],
  ['industrie', 'RT 200 kΩ für 500 kHz', 'gut', [], [set(['R', ['RT']], '200k')]],
  ['industrie', 'Kompensation 1 MΩ', 'schlecht', [/1 MΩ/, /kHz|MHz/], [set(['R', ['COMP']], '1M', 'C22935')]],
  ['industrie', 'Kompensation 12 kΩ', 'gut', [], [set(['R', ['COMP']], '12k', 'C22790')]],
  ['opto', 'Drossel 6,8 mH', 'schlecht', [/6,8 ?mH/, /%/], [set(['L', ['SW']], '6,8mH')]],
  ['motor', 'Drossel 4,7 µH', 'gut', [], [set(['L', ['SW']], '4,7µH', 'C354606')]],
  // ---------- Bootstrap, Abblockung, Ausgangskondensatoren ----------
  ['usb', 'Bootstrap 18 pF', 'schlecht', [/18 pF/, /100 nF/], [set(['C', ['BST']], '18p', 'C1647')]],
  ['industrie', 'Bootstrap 18 pF am zweiten Reglertyp', 'schlecht', [/18 pF/, /100 nF/], [set(['C', ['BST']], '18p', 'C1647')]],
  // Diodes DS41326: 100 nF genügen; ab einem Fünftel davon (20 nF) sinkt die Gate-Spannung nur um Zehntelvolt
  ['usb', 'Bootstrap 47 nF', 'gut', [], [set(['C', ['BST']], '47n')]],
  ['motor', 'Bootstrap 220 nF', 'gut', [], [set(['C', ['BST']], '220n')]],
  ['usb', 'Abblockkondensatoren des Moduls 18 pF', 'schlecht', [/U\d/, /18 pF/, /10 nF|100 nF/], [set(['C', ['+3V3', 'GND'], /^(10µF|100n)/], '18p', 'C1647')]],
  ['usb', 'Abblockkondensatoren des Moduls entfernt', 'schlecht', [/U\d/, /mm/, /100 nF/], [{ at: ['C', ['+3V3', 'GND'], /^(10µF|100n)/], remove: true }]],
  ['usb', 'Abblockkondensatoren des Moduls größer', 'gut', [], [set(['C', ['+3V3', 'GND'], /^10µF/], '22µF/25V', 'C45783'), set(['C', ['+3V3', 'GND'], /^100n/], '1µF/50V', 'C15849')]],
  ['akku', 'Ausgangskondensatoren 10 pF', 'schlecht', [/pF/, /µF/], [set(['C', ['+3V3', 'GND'], /^10µF/], '10p')]],
  ['usb', 'Ausgangskondensatoren 18 pF', 'schlecht', [/18 pF|10,1 µF|pF/, /22 µF/], [set(['C', ['+3V3', 'GND'], /^22µF/], '18p', 'C1647'), set(['C', ['+3V3', 'GND'], /^10µF/], '100n', 'C14663')]],
  // ---------- Regler mit falscher Ausführung ----------
  ['akku', 'einstellbarer Regler ohne Teiler', 'schlecht', [/TPS63000/, /0,5 V/], [set(['U', ['VINA']], 'TPS63000DRCR')]],
  ['akku', 'VINA-Filter 100 kΩ', 'schlecht', [/100 kΩ/, /100 Ω/, /V/], [set(['R', ['VINA']], '100k', 'C25803')]],
  ['akku', 'VINA-Filter 47 Ω', 'gut', [], [set(['R', ['VINA']], '47', 'C23182')]],
  // ---------- Optokoppler ----------
  ['opto', 'Vorwiderstand 100 Ω an 12 V', 'schlecht', [/100 Ω/, /mA/, /50 mA/], [set(['R', ['DI1_IN']], '100', 'C22775')]],
  ['opto', 'Vorwiderstand 20 Ω an 12 V', 'schlecht', [/20 Ω/, /mA/, /50 mA/], [set(['R', ['DI1_IN']], '20')]],
  ['opto', 'Vorwiderstand 100 kΩ: schaltet nie', 'schlecht', [/100 kΩ/, /108 µA/], [set(['R', ['DI1_IN']], '100k')]],
  ['opto', 'Pull-up am Ausgang 100 Ω', 'schlecht', [/100 Ω/, /mA/], [set(['R', ['DI1', '+3V3']], '100', 'C22775')]],
  ['opto', 'Vorwiderstand 2,2 kΩ', 'gut', [], [set(['R', ['DI1_IN']], '2k2', 'C17948')]],
  ['opto', 'Vorwiderstand 4,7 kΩ', 'gut', [], [set(['R', ['DI1_IN']], '4k7', 'C17936')]],
  ['opto', 'Pull-up am Ausgang 4,7 kΩ', 'gut', [], [set(['R', ['DI1', '+3V3']], '4k7', 'C23162')]],
  // ---------- Versorgung zu niedrig, Z-Diode ----------
  ['industrie', 'CAN-Treiber für 5 V an 3,3 V', 'schlecht', [/TJA1050/, /3,3 V/, /4,75 V/], [set(['U', ['CANH']], 'TJA1050')]],
  ['industrie', 'Z-Diode 3,3 V am Gate-Treiber', 'schlecht', [/3,3 V/, /4,5 V/], [set(['D', ['LS_VDD']], 'BZT52C3V3')]],
  ['industrie', 'Vorwiderstand der Z-Diode 22 Ω', 'schlecht', [/22 Ω/, /W/], [set(['R', ['LS_VDD']], '22')]],
  ['industrie', 'CAN-Treiber mit vollem Typnamen', 'gut', [], [set(['U', ['CANH']], 'SN65HVD230DR', 'C12084')]],
  // ---------- Busabschluss, Strombegrenzung ----------
  ['industrie', 'CAN-Abschluss 120 kΩ', 'schlecht', [/120 kΩ/, /120 Ω/], [set(['R', ['CANH', 'CAN_TERM']], '120k', 'C25808')]],
  ['industrie', 'CAN-Abschluss 10 Ω', 'schlecht', [/10 Ω/, /120 Ω/], [set(['R', ['CANH', 'CAN_TERM']], '10', 'C22859')]],
  ['motor', 'ILIM 300 kΩ bei 1-A-Motoren', 'schlecht', [/300 kΩ/, /213 mA|0,21 A/, /1 A/], [set(['R', ['ILIM']], '300k', 'C23024')]],
  ['motor', 'ILIM 1 kΩ', 'schlecht', [/1 kΩ/, /15 kΩ/], [set(['R', ['ILIM']], '1k', 'C21190')]],
  ['motor', 'ILIM 47 kΩ für 1,4 A', 'gut', [], [set(['R', ['ILIM']], '47k', 'C25819')]],
  ['motor', 'ILIM 27 kΩ für 2,4 A', 'gut', [], [set(['R', ['ILIM']], '27k', 'C22967')]]
]

const wire = (at: Find, ...w: [string, string][]): Step => ({ at, wire: w, one: true }), Q = (n: string): Find => ['Q', [n]], STM: Find = ['U', ['SWDIO']], ESP: Find = ['U', ['ESP_EN']]
CASES.push(
  // ---------- Gate-Spannung ----------
  ['relais', 'Gate-Pulldown 47 Ω', 'schlecht', [/47 Ω/, /1,0\d V/, /2,5 V/], [set(['R', ['GATE_2', 'GND']], '47', 'C23182')]],
  ['relais', 'Gate-Vorwiderstand 100 kΩ', 'schlecht', [/100 kΩ/, /0,148 V|148 mV/, /2,5 V/], [set(['R', ['GATE_2', 'LOAD1']], '100k', 'C25803')]],
  ['relais', 'Gate-Vorwiderstand 4,7 kΩ', 'schlecht', [/4,7 kΩ/, /1,65 V/, /2,5 V/], [set(['R', ['GATE_2', 'LOAD1']], '4k7', 'C23162')]],
  ['relais', 'BSS138 für 100 mA an 3,3 V', 'schlecht', [/BSS138/, /4,5 V/, /100 mA/], [set(Q('LOAD1_N'), 'BSS138')]],
  ['relais', 'Gate-Vorwiderstand 1 kΩ', 'gut', [], [set(['R', ['GATE_2', 'LOAD1']], '1k', 'C21190')]],
  ['relais', 'Gate-Vorwiderstand 47 Ω', 'gut', [], [set(['R', ['GATE_2', 'LOAD1']], '47', 'C23182')]],
  ['relais', 'Gate-Pulldown 100 kΩ', 'gut', [], [set(['R', ['GATE_2', 'GND']], '100k', 'C25803')]],
  // ---------- Freilaufdiode an der Klemme ----------
  ['relais', 'Freilaufdiode an einem Relaisausgang entfernt', 'schlecht', [/LOAD2_N/, /Freilaufdiode/, /Relais/i], [{ at: ['D', ['LOAD2_N']], remove: true }]],
  ['relais', 'Freilaufdiode an einem Pin gelöst', 'schlecht', [/LOAD2_N/, /Freilaufdiode/], [wire(['D', ['LOAD2_N']], ['2', ''])]],
  ['relais', 'stärkere Freilaufdiode', 'gut', [], [set(['D', ['LOAD2_N']], 'SS34', 'C8678')]],
  // ---------- Verpolschutz ----------
  ['relais', 'Gate-Widerstand 47 Ω hinter der Z-Diode', 'schlecht', [/47 Ω/, /BZT52C10/, /mW/, /0,\d+ W|\d{3} mW/], [set(['R', ['GATE', 'GND']], '47', 'C23182')]],
  ['relais', 'Z-Diode am Gate verpolt', 'sperrt', [/BZT52C10/, /Kathode/, /Gate/], [wire(['D', ['GATE']], ['1', 'GATE'], ['2', 'VIN'])]],
  ['relais', 'Verpolschutz mit Typ ohne bekannte Kanalart', 'schlecht', [/IRLR024N/, /Kanalart nicht bekannt/], [set(['Q', ['VIN_RAW']], 'IRLR024N')]],
  ['relais', 'Gate-Widerstand 100 kΩ am Verpolschutz', 'gut', [], [set(['R', ['GATE', 'GND']], '100k', 'C25803')]],
  ['relais', 'Gate-Widerstand 4,7 kΩ am Verpolschutz', 'gut', [], [set(['R', ['GATE', 'GND']], '4k7', 'C23162')]],
  // ---------- Pinfunktionen ----------
  ['relais', 'Relais am Pin für Startmeldungen', 'schlecht', [/TXD/, /LOAD4/, /Start/], [wire(ESP, ['15', ''], ['12', 'LOAD4'])]],
  ['luefter', 'Lüfter an einen anderen freien Pin', 'gut', [], [wire(ESP, ['5', ''], ['6', 'LOAD2'])]],
  ['luefter', 'NTC an einem Pin ohne ADC', 'schlecht', [/NTC1/, /IO10/, /IO0/], [wire(ESP, ['3', ''], ['10', 'NTC1'])]],
  ['luefter', 'NTC an einem anderen ADC-Pin', 'gut', [], [wire(ESP, ['3', ''], ['4', ''], ['4', 'NTC1'], ['3', 'LOAD1'])]],
  ['luefter', 'NTC-Pull-up an 12 V', 'schlecht', [/22 kΩ/, /13,2 V/, /3,6 V/], [wire(['R', ['NTC1_X', '+3V3']], ['1', 'VIN'])]],
  ['luefter', 'NTC-Pull-up 10 kΩ', 'gut', [], [set(['R', ['NTC1_X', '+3V3']], '10k', 'C25804')]],
  ['can', 'CAN-Leitungen am Controller vertauscht', 'sperrt', [/PB8/, /PB9/, /vertauscht/], [wire(STM, ['45', ''], ['46', ''], ['45', 'CAN_TX'], ['46', 'CAN_RX'])]],
  ['can', 'CAN an Pins ohne CAN', 'sperrt', [/PA0/, /PA1/, /PA11/, /PB8/], [wire(STM, ['45', ''], ['46', ''], ['10', 'CAN_RX'], ['11', 'CAN_TX'])]],
  ['can', 'CAN auf PA11 und PA12', 'gut', [], [wire(STM, ['45', ''], ['46', ''], ['32', 'CAN_RX'], ['33', 'CAN_TX'])]],
  ['can', 'Taster an anderem Pin', 'gut', [], [wire(STM, ['27', ''], ['28', 'BTN1'])]],
  ['can', 'Uhrenquarz statt 8 MHz', 'schlecht', [/32,768 kHz/, /4 bis 16 MHz/], [set(['Y', ['STM_OSC_IN']], '32.768kHz')]],
  ['can', 'Quarz 12 MHz', 'gut', [], [set(['Y', ['STM_OSC_IN']], '12MHz')]],
  // ---------- Betriebsart ----------
  ['can', 'CAN-Treiber mit RS an 3,3 V', 'schlecht', [/RS/, /3,3 V/, /hört|sendet/], [wire(['U', ['CANH']], ['8', '+3V3'])]],
  ['klima', 'Sensor mit CSB an Masse', 'sperrt', [/BME280/, /CSB/, /SPI/], [wire(['U', ['SDA', 'SCL', 'GND'], /BME280/], ['2', 'GND'])]],
  ['klima', 'Sensor mit offenem SDO', 'schlecht', [/BME280/, /SDO/, /offen/, /0x76/], [wire(['U', ['SDA', 'SCL', 'GND'], /BME280/], ['5', ''])]],
  ['klima', 'Sensor mit SDO an 3,3 V (Adresse 0x77)', 'gut', [], [wire(['U', ['SDA', 'SCL', 'GND'], /BME280/], ['5', '+3V3'])]],
  ['klima', 'I²C-Pull-ups 2,2 kΩ', 'gut', [], [set(['R', ['+3V3', 'SDA']], '2k2', 'C4190'), set(['R', ['+3V3', 'SCL']], '2k2', 'C4190')]],
  // ---------- Busabschluss, Einschaltzeit ----------
  ['industrie', 'CAN-Abschluss 1,2 kΩ', 'schlecht', [/1,2 kΩ/, /120 Ω/], [set(['R', ['CANH', 'CAN_TERM']], '1k2', 'C22765')]],
  ['industrie', 'CAN-Abschluss 100 Ω', 'gut', [], [set(['R', ['CANH', 'CAN_TERM']], '100', 'C22775')]],
  ['industrie', 'RT 47 kΩ: Einschaltzeit zu kurz', 'schlecht', [/47 kΩ/, /135 ns/, /ns/], [set(['R', ['RT']], '47k', 'C25819')]],
  // ---------- Fertigmodul ----------
  ['steckmodul', 'LED-Vorwiderstand 2,2 kΩ', 'gut', [], [set(['R', ['LED1']], '2k2', 'C4190')]]
)

const NUMBER = /LCSC|Bestellnummer/
interface Row { base: string; name: string; ok: boolean; text: string }
async function run(base: string, only?: string): Promise<Row[]> {
  const out: Row[] = [], b0 = build(WISH[base]), text = saveProject(b0), put = (name: string, ok: boolean, t: string) => out.push({ base, name, ok, text: t })
  // Von einer KI geprüft ist hier jeder Stand: Es geht um das, was BoardLab selbst bemerkt
  const judge = async (d: ReturnType<typeof desk>) => { d.s.board = geprueft(d.s.board!); return JSON.parse(await d.call('release_check')) as { verdict: string; blockers: string[]; open_points: string[] } }
  if (!only) { const r = await judge(desk(text)); put('unverändert', r.verdict === 'bestellfertig', `${r.verdict} ${[...r.blockers, ...r.open_points].join(' | ')}`) }
  for (const [on, name, want, says, steps] of CASES) {
    if (on !== base || only && !name.toLowerCase().includes(only)) continue
    try {
      const d = desk(text), old = new Set<string>()
      for (const s of steps) {
        const all = refsOf(b0, s.at), refs = s.one ? all.slice(0, 1) : all; if (!refs.length) throw new Error(`kein Bauteil für ${s.at.join(' ')}`)
        for (const [pin, to] of s.wire ?? []) { const id = `${refs[0]}.${pin}`, was = b0.nets[b0.footprints.find(f => f.ref === refs[0])!.pads.find(p => p.num === pin)!.net]; for (const n of [was, to]) if (n) old.add(n); await d.call('schematic_disconnect', { pins: [id] }).catch(() => 0); if (to) await d.call('schematic_connect', { net: to, pins: [id] }) }
        if (!s.wire) await d.call(s.remove ? 'schematic_apply' : 'set_part_fields', s.remove ? { remove: refs } : { refs, ...s.set })
      }
      if (steps.some(s => s.wire)) { await d.call('sync_to_board'); for (const net of old) await d.call('remove_tracks', { net, vias: true }).catch(() => 0) }
      if (steps.some(s => s.remove || s.wire)) for (let k = 0; k < 2; k++) await d.call('route_all', {})
      const r = await judge(d), said = [...r.blockers, ...r.open_points], real = said.filter(x => !NUMBER.test(x)), sp = designReviewSplit(d.s.board!), refs = steps.flatMap(s => refsOf(b0, s.at))
      const full = (f: ReviewFinding) => `${f.title} ${f.detail}`, hit = sp.open.find(f => (f.severity === 'error' || f.severity === 'warn' || f.rule === 'fet-channel' /* unbekannte Kanalart: offener Punkt im Urteil statt Warnung */) && says.every(re => re.test(full(f))))
      if (want === 'gut') { put(name, r.verdict === 'bestellfertig' || r.verdict === 'fast fertig' && !real.length, `${r.verdict}${said.length ? ' – ' + said.join(' | ').slice(0, 300) : ''}`); continue }
      const verdict = want === 'sperrt' ? r.verdict === 'nicht fertig' : r.verdict !== 'bestellfertig'
      // Jeder Befund braucht einen Ausweg: Eine Warnung lässt sich mit Begründung freigeben, danach steht sie nicht mehr offen da
      let way = true
      if (hit?.severity === 'warn') { const w = { ...d.s.board!, waivers: addWaiver(d.s.board!.waivers, makeWaiver(reviewWaivable(hit), 'so gewollt, am Muster gemessen')) }; way = !designReviewSplit(w).open.some(f => f.rule === hit.rule && f.title === hit.title) }
      const names = !!hit && (hit.refs ?? []).some(x => refs.includes(x) || steps.some(s => s.remove)) && real.some(x => (hit.refs ?? []).some(q => x.includes(q)))
      put(name, verdict && names && way && (want !== 'sperrt' || hit!.severity === 'error'), `${r.verdict} – ${hit ? `${hit.severity} ${hit.rule}: ${hit.title}` : `Befund mit ${says.join(' ')} fehlt; gemeldet: ${said.join(' | ').slice(0, 260)}`}${hit && !names ? ' (Bauteil fehlt im Urteil)' : ''}${way ? '' : ' (lässt sich nicht freigeben)'}`)
    } catch (e) { put(name, false, (e as Error).message.slice(0, 300)) }
  }
  return out
}

const teil = process.argv.indexOf('--teil'), only = teil < 0 ? process.argv[2]?.toLowerCase() : process.argv[teil + 2]
if (teil >= 0) { for (const r of await run(process.argv[teil + 1], only)) process.stdout.write('@@' + JSON.stringify(r) + '\n'); process.exit(0) }
let failed = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) failed++ }

const bases = Object.keys(WISH).filter(b => !only || CASES.some(c => c[0] === b && c[1].toLowerCase().includes(only)))
const queue = [...bases], one = (base: string) => new Promise<void>(done => {
  const p = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--teil', base, ...(only ? [only] : [])], { stdio: ['ignore', 'pipe', 'pipe'] }); let s = ''
  for (const o of [p.stdout, p.stderr]) o.setEncoding('utf8').on('data', (x: string) => { s += x })
  p.on('close', code => { const l = s.split('\n'); console.log(`\nPlatine ${base}`); if (code) ok(false, `Prüflauf abgebrochen (${code}): ${s.slice(-500)}`); for (const x of l.filter(q => q.startsWith('@@'))) { const r = JSON.parse(x.slice(2)) as Row; ok(r.ok, `${r.name}: ${r.text}`) } done() })
})
// höchstens fünf Platinen gleichzeitig
await Promise.all([1, 2, 3, 4, 5].map(async () => { for (let b = queue.shift(); b; b = queue.shift()) await one(b) }))
const goods = CASES.filter(c => c[2] === 'gut').length
console.log(`\n${CASES.length} Änderungen, davon ${goods} gute`)

// ---------------------------------------------------------------- Regeln einzeln, ohne Schaltplan und ohne Wunsch
if (!only) {
  type P = [ref: string, value: string, lib: string, pads: Record<string, string>, pins?: string]
  /** pins: Pinnamen in der Reihenfolge der Pads; lib: Footprintname; alles im Raster von 3 mm */
  const small = (parts: P[]): Board => {
    const b = emptyBoard('klein', 80, 60); b.nets = ['', ...new Set(parts.flatMap(p => Object.values(p[3])).filter(Boolean))]
    parts.forEach(([ref, value, lib, pads, pins], k) => {
      const names = pins?.split(' ') ?? [], at = { x: 6 + 3 * (k % 8), y: 6 + 3 * Math.floor(k / 8) }
      const ps = Object.entries(pads).map(([num, net], i): Pad => ({ num, type: 'smd', shape: 'rect', at: { x: at.x + i * 0.3, y: at.y }, local: { x: i * 0.3, y: 0 }, ...(names[i] ? { pin: names[i] } : {}), size: { x: 0.2, y: 0.5 }, rot: 0, layers: ['F.Cu'], net: Math.max(0, b.nets.indexOf(net)) } as unknown as Pad))
      b.footprints.push({ ref, value, lib, at, rot: 0, side: 'top', pads: ps, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false } as unknown as Footprint)
    })
    return b
  }
  const found = (b: Board, rule: string) => designReviewSplit(b).open.filter(f => f.rule === rule && (f.severity === 'warn' || f.severity === 'error'))
  const open = (b: Board, re: RegExp) => designReviewSplit(b).open.some(f => f.rule === 'review-offen' && re.test(f.detail))
  const R = 'Resistor_SMD:R_0603_1608Metric', C = 'Capacitor_SMD:C_0603_1608Metric', T = 'Package_TO_SOT_SMD:SOT-23', D = 'Diode_SMD:D_SMA', GSD = 'G S D'
  console.log('\nKanalart')
  const low = (q: string): P[] => [['Q1', q, T, { 1: 'G', 2: 'GND', 3: 'OUT' }, GSD], ['R1', '10k', R, { 1: 'G', 2: 'GND' }], ['J1', 'Last', 'TerminalBlock:TerminalBlock_1x02', { 1: '+12V', 2: 'OUT' }], ['U1', 'ESP32-C3', 'x:QFN', { 1: '+3V3', 2: 'GND', 3: 'G' }, 'VDD GND IO4']]
  ok(!found(small(low('AO3400A')), 'fet-channel').length && found(small(low('AO3401A')), 'fet-channel').length === 1, 'Schalter nach Masse: N-Kanal still, P-Kanal gemeldet')
  const high = (q: string): P[] => [['Q1', q, T, { 1: 'G', 2: '+12V', 3: 'OUT' }, GSD], ['R1', '10k', R, { 1: 'G', 2: '+12V' }], ['Q2', '2N7002', T, { 1: 'EN', 2: 'GND', 3: 'G' }, GSD], ['R2', '10k', R, { 1: 'EN', 2: 'GND' }], ['J1', 'Last', 'TerminalBlock:TerminalBlock_1x02', { 1: 'OUT', 2: 'GND' }]]
  ok(!found(small(high('AO3407A')), 'fet-channel').length && found(small(high('AO3400A')), 'fet-channel').length === 1, 'Schalter an Plus: P-Kanal still, N-Kanal gemeldet')
  // Pegelwandler mit N-Kanal: Gate fest an 3,3 V, Source an der Leitung mit der kleineren Spannung
  ok(!found(small([['Q1', 'BSS138', T, { 1: '+3V3', 2: 'SDA', 3: 'SDA_5V' }, GSD], ['R1', '4k7', R, { 1: 'SDA', 2: '+3V3' }], ['R2', '4k7', R, { 1: 'SDA_5V', 2: '+5V' }], ['J1', 'I2C', 'x:PinHeader_1x04', { 1: '+5V', 2: 'GND', 3: 'SDA_5V' }]]), 'fet-channel').length, 'Pegelwandler mit N-Kanal: still')
  ok(!found(small([['Q1', 'AO3401A', T, { 1: 'G', 2: 'GND', 3: '-12V' }, GSD], ['R1', '10k', R, { 1: 'G', 2: 'GND' }], ['J1', 'Last', 'TerminalBlock:TerminalBlock_1x02', { 1: '-12V', 2: 'GND' }]]), 'fet-channel').length, 'P-Kanal vor einer negativen Spannung: still')
  // Verpolschutz in der Masseleitung: N-Kanal, Gate über einen Widerstand an Plus
  ok(!found(small([['Q1', 'AO3400A', T, { 1: 'G', 2: 'GND', 3: 'MINUS' }, GSD], ['R1', '10k', R, { 1: 'G', 2: '+12V' }], ['J1', 'Netz', 'TerminalBlock:TerminalBlock_1x02', { 1: '+12V', 2: 'MINUS' }]]), 'fet-channel').length, 'N-Kanal als Verpolschutz in der Masseleitung: still')
  console.log('Bauform')
  ok(!found(small([['Q1', 'BSS138', 'Package_TO_SOT_SMD:SOT-323_SC-70', { 1: 'G', 2: 'GND', 3: 'OUT' }, GSD]]), 'part-body').length && !found(small([['Q1', 'IRF540NS', 'Package_TO_SOT_SMD:TO-263-2', { 1: 'G', 2: 'OUT', 3: 'GND' }, 'G D S']]), 'part-body').length, 'gleicher Typ in verwandter Bauform: still')
  ok(!found(small([['Q1', 'XYZ1234', 'Package_TO_SOT_SMD:TO-252-2', { 1: 'G', 2: 'OUT', 3: 'GND' }, 'G D S']]), 'part-body').length, 'unbekannter Typ: keine Behauptung')
  console.log('Optokoppler')
  const opto = (rs: string, inNet: string, up = '10k'): P[] => [['U1', 'PC817', 'Package_DIP:SMDIP-4', { 1: 'A', 2: 'GND', 3: 'GND', 4: 'OUT' }, 'A K E C'], ['R1', rs, R, { 1: inNet, 2: 'A' }], ['R2', up, R, { 1: '+3V3', 2: 'OUT' }], ['J1', 'Eingang', 'TerminalBlock:TerminalBlock_1x02', { 1: inNet, 2: 'GND' }]]
  ok(found(small(opto('100', '+24V')), 'opto-current').length === 1 && !found(small(opto('4k7', '+24V')), 'opto-current').length, '24 V: 100 Ω gemeldet, 4,7 kΩ still')
  ok(!found(small(opto('100', 'SIGNAL')), 'opto-current').length && open(small(opto('100', 'SIGNAL')), /Strom durch die LED des Optokopplers/), 'Signalspannung unbekannt: nicht geprüft, kein Alarm')
  console.log('Regler')
  const buck = (d: P | undefined, cb = '100n', load = '10µF'): P[] => [['U1', 'TPS54331', 'Package_SO:SOIC-8', { 1: 'BOOT', 2: '+12V', 3: '', 4: '', 5: 'FB', 6: '', 7: 'GND', 8: 'PH' }, 'BOOT VIN EN SS VSENSE COMP GND PH'], ['L1', '10µH', 'Inductor_SMD:L_6x6', { 1: 'PH', 2: '+3V3' }], ['C1', cb, C, { 1: 'BOOT', 2: 'PH' }], ['C2', '10µF', C, { 1: '+12V', 2: 'GND' }], ['C3', load, C, { 1: '+3V3', 2: 'GND' }], ['C4', '47µF', C, { 1: '+3V3', 2: 'GND' }], ['R1', '10k', R, { 1: '+3V3', 2: 'FB' }], ['R2', '3k24', R, { 1: 'FB', 2: 'GND' }], ...(d ? [d] : [])]
  const dio = (v: string): P => ['D1', v, D, { 1: 'PH', 2: 'GND' }, 'K A']
  ok(!found(small(buck(dio('SS34'))), 'catch-diode').length && !found(small(buck(dio('B340A'))), 'catch-diode').length, 'Schottky-Dioden für 3 A: still')
  ok(found(small(buck(dio('1N4007'))), 'catch-diode').length === 1 && found(small(buck(dio('1N4148W'))), 'catch-diode').length === 1 && found(small(buck(undefined)), 'catch-diode').length === 1, 'zu langsam, zu klein und gar keine: gemeldet')
  ok(!found(small(buck(dio('SS34'), '47n')), 'boot-cap').length && found(small(buck(dio('SS34'), '100p')), 'boot-cap').length === 1, 'Bootstrap 47 nF still, 100 pF gemeldet')
  ok(found(small(buck(dio('SS34'))), 'reg-ontime').length === 0, 'Einschaltzeit ohne RT-Pin: still')
  console.log('Lasten an der Klemme')
  const load = (what: string, d1 = true, d2 = true): Board => { const b = small([['U1', 'ESP32-C3', 'x:QFN', { 1: '+3V3', 2: 'GND', 3: 'S1', 4: 'S2' }, 'VDD GND IO4 IO5'], ...[1, 2].flatMap((k): P[] => [['Q' + k, 'AO3400A', T, { 1: 'G' + k, 2: 'GND', 3: 'OUT' + k }, GSD], ['R' + k, '100', R, { 1: 'S' + k, 2: 'G' + k }], ['R' + (k + 2), '10k', R, { 1: 'G' + k, 2: 'GND' }], ['J' + k, 'Ausgang', 'TerminalBlock:TerminalBlock_1x02', { 1: '+12V', 2: 'OUT' + k }], ...((k === 1 ? d1 : d2) ? [['D' + k, 'SS14', D, { 1: '+12V', 2: 'OUT' + k }, 'K A'] as P] : [])])]); b.design = { wish: what } as never; return b }
  ok(!found(load('2 Ventile'), 'load-diode').length && found(load('2 Ventile', false), 'load-diode').length === 1 && found(load('2 Ventile', false, false), 'load-diode').length === 2, 'Ventile: mit Dioden still, jede fehlende gemeldet')
  ok(!found(load('2 LED-Streifen', false, false), 'load-diode').length && !found(load('2 LED-Streifen', false), 'load-diode').length, 'LED-Streifen ohne Diode: still')
  ok(found(load('2 Ausgänge', false), 'load-diode').length === 1 && !found(load('2 Ausgänge', false, false), 'load-diode').length && open(load('2 Ausgänge', false, false), /Freilaufdiode an der Klemme/), 'Lastart unbekannt: nur bei ungleichen Ausgängen gemeldet, sonst nicht geprüft')
  console.log('Gate-Spannung')
  const gate = (q: string, rs: string, rd: string): Board => small([['U1', 'ESP32-C3', 'x:QFN', { 1: '+3V3', 2: 'GND', 3: 'S1' }, 'VDD GND IO4'], ['Q1', q, T, { 1: 'G1', 2: 'GND', 3: 'OUT' }, GSD], ['R1', rs, R, { 1: 'S1', 2: 'G1' }], ['R2', rd, R, { 1: 'G1', 2: 'GND' }], ['R3', '10k', R, { 1: 'OUT', 2: '+12V' }]])
  ok(!found(gate('AO3400A', '100', '10k'), 'gate-drive').length && found(gate('AO3400A', '10k', '10k'), 'gate-drive').length === 1, 'AO3400A: 3,3 V still, 1,65 V gemeldet')
  { const b = gate('BSS138', '10k', '4k7'); b.footprints.find(f => f.ref === 'Q1')!.props = { MPN: 'AO3400A' }; ok(/BSS138/.test(found(b, 'gate-drive')[0]?.title ?? ''), 'alte Herstellernummer am Bauteil: der Wert zählt') }
  ok(!found(gate('2N7002', '100', '100k'), 'gate-drive').length && !found(gate('XYZ1', '10k', '10k'), 'gate-drive').length, 'Kleinsignaltyp ohne bekannten Strom und unbekannter Typ: kein Alarm')
  console.log('Pinfunktionen')
  const st = (a: string, b: string): Board => small([['U1', 'STM32F103C8T6', 'Package_QFP:LQFP-48_7x7mm_P0.5mm', { 1: '+3V3', 2: 'GND', 3: 'S1', 4: 'S2' }, `VDD VSS ${a} ${b}`], ['U2', 'SP3485EN', 'Package_SO:SOIC-8', { 1: 'S1', 2: 'DIR', 3: 'DIR', 4: 'S2', 5: 'GND', 6: 'BA', 7: 'BB', 8: '+3V3' }, 'RO ~{RE} DE DI GND A B VCC']])
  ok(!found(st('PA3', 'PA2'), 'pin-function').length && !found(st('PB7', 'PB6'), 'pin-function').length && found(st('PA2', 'PA3'), 'pin-function').length === 1 && found(st('PB12', 'PB13'), 'pin-function').length === 1, 'RS-485 am STM32F103: USART2 und USART1 still, vertauscht und ohne USART gemeldet')
  const rp = (v: string): Board => small([['U1', v, 'x:QFN', { 1: '+3V3', 2: 'GND', 3: 'POTI_ADC' }, 'IOVDD GND GPIO5'], ['RV1', '10k', 'x:Poti', { 1: '+3V3', 2: 'POTI_ADC', 3: 'GND' }]])
  ok(found(rp('RP2040'), 'pin-function').length === 1 && !found(rp('GD32F303'), 'pin-function').length, 'Poti am RP2040 ohne ADC gemeldet, unbekannter Controller still')
  ok(!found(small([['U1', 'RP2040', 'x:QFN', { 1: '+3V3', 2: 'GND', 3: 'ADC_CS' }, 'IOVDD GND GPIO5'], ['U2', 'MCP3008', 'x:SO', { 1: 'ADC_CS', 2: 'GND', 3: '+3V3' }, 'CS GND VDD']]), 'pin-function').length, 'Steuerleitung eines ADC-Bausteins: still')
  console.log('Betriebsart-Pins')
  const SO8 = 'Package_SO:SOIC-8', mode = (value: string, pins: string, nets: Record<number, string>, more: P[] = []): Board => small([['U1', value, SO8, nets, pins], ['U9', 'ESP32-C3', 'x:QFN', { 1: '+3V3', 2: 'GND', 3: 'SDA', 4: 'SCL', 5: 'S1', 6: 'S2' }, 'VDD GND IO4 IO5 IO6 IO7'], ...more])
  const pair = (what: string, good: Board, bad: Board) => ok(!found(good, 'mode-pin').length && found(bad, 'mode-pin').length === 1, `${what}: richtig still, falsch gemeldet`)
  const buf = (oe: string) => mode('SN74AHCT1G125DBVR', 'OE A GND Y VCC', { 1: oe, 2: 'S1', 3: 'GND', 4: 'OUT', 5: '+3V3' })
  pair('Pegelwandler OE', buf('GND'), buf('+3V3'))
  const imu = (cs: string) => mode('LSM6DS3TR-C', 'SDO CS SCL SDA VDDIO GND', { 1: 'GND', 2: cs, 3: 'SCL', 4: 'SDA', 5: '+3V3', 6: 'GND' })
  pair('Lagesensor CS', imu('+3V3'), imu('GND')); pair('Lagesensor CS offen', imu('+3V3'), imu(''))
  const ina = (a: string) => mode('INA219AIDR', 'A1 A0 SDA SCL VS GND', { 1: a, 2: 'GND', 3: 'SDA', 4: 'SCL', 5: '+3V3', 6: 'GND' })
  pair('Strommesser Adresspin', ina('+3V3'), ina(''))
  const ldo = (en: string) => mode('TPS63001DRCR', 'EN VIN VOUT GND', { 1: en, 2: '+3V3', 3: 'OUT', 4: 'GND' })
  pair('Regler EN', ldo('+3V3'), ldo('GND'))
  const rs = (de: string, re = 'GND', more: P[] = []) => mode('SP3485EN', 'RO ~{RE} DE DI GND A B VCC', { 1: 'S1', 2: re, 3: de, 4: 'S2', 5: 'GND', 6: 'BA', 7: 'BB', 8: '+3V3' }, more)
  pair('RS-485 DE fest', rs('+3V3'), rs('GND')); pair('RS-485 RE fest', rs('+3V3', 'GND'), rs('+3V3', '+3V3'))
  ok(!found(rs('SDA', 'SDA', [['R1', '10k', R, { 1: 'SDA', 2: 'GND' }]]), 'mode-pin').length, 'RS-485 mit Pull-down an der Richtungsleitung des Controllers: still')
  const chg = (a: string, b: string) => mode('BQ24074RGTR', 'EN1 EN2 IN OUT VSS', { 1: a, 2: b, 3: '+3V3', 4: 'OUT', 5: 'GND' })
  pair('Lader EN1 und EN2', chg('+3V3', 'GND'), chg('+3V3', '+3V3'))
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung')
process.exit(failed ? 1 : 0)
