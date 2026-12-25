// Bauteilwerte aus Texten lesen (core/circuit/values): Prüftabelle mit allen Schreibweisen, die auf echten Platinen vorkommen.
// Sollwerte: IEC 60062 (Buchstabe als Komma, dreistelliger Zahlencode), IEC 60063 (Reihen E24/E192), EIA-198 (Spannungscode),
// sonst die genannte Größe selbst.   npx tsx tests/values.ts
import { partOhm, fmtValue, isNotFitted, parseFarad, parseHenry, parseOhm, partValue, readValue, type PartValue, type ValueUnit } from '../src/core/circuit/values'

let fails = 0
const ok = (c: boolean, m: string) => { if (!c) { console.log(' FEHLER ' + m); fails++ } }
const eq = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(b), 1e-15)
let n = 0
const check = (unit: ValueUnit, list: [string, number, Partial<PartValue>?][]) => {
  for (const [t, v, x] of list) {
    n++
    const r = readValue(t, unit)
    ok(eq(r.value?.v, v), `${unit} „${t}" → ${r.value ? r.value.v : r.why} (soll ${v})`)
    for (const [k, w] of Object.entries(x ?? {})) { const g = r.value?.[k as keyof PartValue]; ok(typeof w === 'number' ? eq(g as number, w) : g === w, `${unit} „${t}" ${k} = ${g} (soll ${w})`) }
  }
}

// ---------- Widerstände ----------
check('Ω', [
  // Grundformen, Groß- und Kleinschreibung, IEC 60062
  ['10', 10], ['330', 330], ['4.7', 4.7], ['4,7', 4.7], ['0', 0], ['0R', 0], ['100R', 100], ['100r', 100], ['10k', 1e4], ['10K', 1e4], ['1M', 1e6], ['1Meg', 1e6], ['1MEG', 1e6], ['10G', 1e10],
  ['4k7', 4700], ['4K7', 4700], ['4r7', 4.7], ['4R7', 4.7], ['1M5', 1.5e6], ['2M2', 2.2e6], ['0R1', 0.1], ['0R05', 0.05], ['R10', 0.1], ['R47', 0.47], ['R005', 0.005], ['31K6', 31600], ['49R9', 49.9], ['1K00', 1000], ['10R0', 10], ['8k66', 8660],
  // Milli und Mikro: der Fehler war Faktor 1000
  ['10mohm', 0.01], ['10mOhm', 0.01], ['10 mohm', 0.01], ['10mΩ', 0.01], ['10mR', 0.01], ['3m', 0.003], ['10m / 1W', 0.01, { watts: 1 }], ['5m0', 0.005], ['500uOhm', 5e-4], ['0.5mΩ', 5e-4], ['10mΩ 2W', 0.01, { watts: 2 }], ['10 milliohm', 0.01],
  // mit Einheit: Ω als U+03A9 und als U+2126, ausgeschrieben, „E" statt „R"
  ['47kΩ', 47000], ['47k\u2126', 47000], ['220 Ω', 220], ['1MΩ', 1e6], ['100 ohm', 100], ['100 Ohms', 100], ['10 kOhm', 1e4], ['10 kohm', 1e4], ['1 MOhm', 1e6], ['2 megohm', 2e6], ['47E', 47], ['4E7', 4.7], ['0E1', 0.1], ['10kR', 1e4], ['1e3', 1000],
  // mit Nebenangaben
  ['2.2k 1%', 2200, { tol: 0.01 }], ['100K/1%', 1e5, { tol: 0.01 }], ['16K2/1%', 16200, { tol: 0.01 }], ['100R/1%', 100, { tol: 0.01 }], ['330 5% 1/4W', 330, { tol: 0.05, watts: 0.25 }], ['1K 1% 0603', 1000], ['10k 0805', 1e4], ['0603 10k', 1e4], ['4,7 kΩ ±5 %', 4700, { tol: 0.05 }],
  ['NTC 10k', 1e4, { ntc: true }], ['1.21k', 1210], ['1210R', 1210],
  // Bibliotheksnamen
  ['R_10k_0402', 1e4], ['R_0R_0402', 0], ['R_5R6_0402', 5.6], ['R_1M_0402', 1e6], ['R1206_10K_1%_0.25W_100PPM', 1e4, { tol: 0.01, watts: 0.25 }], ['R-0603-1K-SU', 1000], ['R-0603-10-SU', 10], ['R-MELF-10R-SU', 10], ['R-0603-2.2_ROHM-SDR03_IMPULSFEST', 2.2],
  // Beschreibungen des Bestückers
  ['-55℃~+155℃ 2kΩ 50V 62.5mW Thick Film Resistor ±1% ±100ppm/℃ 0402 Chip Resistor - Surface Mount ROHS', 2000, { tol: 0.01, volts: 50, watts: 0.0625 }],
  ['RES,SMD,1K00,1%,1/16W,0402', 1000, { tol: 0.01, watts: 1 / 16 }],
  // Ferrite: Scheinwiderstand mit Messfrequenz, Gleichstromwiderstand getrennt
  ['600Ω@100MHz', 600, { hz: 1e8 }], ['1K / 100MHz', 1000, { hz: 1e8 }], ['120R@100MHZ', 120, { hz: 1e8 }], ['FB_120Z_3A_0603', 120, { hz: 1e8, amps: 3 }], ['-55℃~+125℃ 1 200mA 450mΩ 600Ω@100MHz ±25% 0603 Ferrite Beads ROHS', 600, { hz: 1e8, dcr: 0.45, amps: 0.2 }],
  // kyrillisch (GOST), mit Steuerzeichen aus alten Dateien
  ['4,7 к', 4700], ['1 М', 1e6], ['42 Ом', 42], ['10 кОм', 1e4], ['10 к\u0001', 1e4],
  // Bestellnummern
  ['CR0603-FX-1002ELF', 1e4, { tol: 0.01 }], ['CR0603-J/-000ELF', 0], ['CR1206-FX-47R0ELF', 47], ['MCMR06X1002FTL', 1e4], ['MCWR06W1R00FTL', 1], ['RC0603FR-0710KL', 1e4], ['RC0402FR-074K7L', 4700], ['RC0805JR-07100RL', 100, { tol: 0.05 }], ['0603WAF1002T5E', 1e4], ['1206W4F100KT5E', 1], ['0603WAF100JT5E', 10], ['0603WAJ0103T5E', 1e4], ['ERJ3EKF1002V', 1e4], ['ERJ3GEYJ103V', 1e4], ['ERA-3AEB2321V', 2320, { tol: 0.001 }], ['CRCW060310K0FKEA', 1e4], ['BLM18PG121SN1D', 120, { hz: 1e8 }]
])
// ---------- Kondensatoren ----------
check('F', [
  ['100n', 1e-7], ['100nF', 1e-7], ['100NF', 1e-7], ['100nf', 1e-7], ['0.1uF', 1e-7], ['0,1 µF', 1e-7], ['.1uF', 1e-7], ['10UF', 1e-5], ['22PF', 2.2e-11], ['220pf', 2.2e-10], ['4U7', 4.7e-6], ['4u7', 4.7e-6], ['4n7', 4.7e-9], ['8p2', 8.2e-12], ['n47', 4.7e-10], ['u1', 1e-7],
  // µ als U+00B5 und als griechisches U+03BC, verlorenes Zeichen
  ['10\u00b5F', 1e-5], ['10\u03bcF', 1e-5], ['2\u03bc2', 2.2e-6], ['10\ufffdF', 1e-5], ['10 MFD', 1e-5], ['4.7mF', 4.7e-3], ['2200 uF', 2.2e-3],
  ['100nF/50V', 1e-7, { volts: 50 }], ['10uF 25V X5R', 1e-5, { volts: 25, diel: 'X5R' }], ['47pF NP0', 4.7e-11, { diel: 'NP0' }], ['47pF COG', 4.7e-11, { diel: 'C0G' }], ['10uF 6V3', 1e-5, { volts: 6.3 }], ['15u,100V', 1.5e-5, { volts: 100 }], ['15u, 100v', 1.5e-5, { volts: 100 }], ['10u16v', 1e-5, { volts: 16 }], ['1nF/2kV', 1e-9, { volts: 2000 }], ['0.5pF ±0.1pF', 5e-13, { tolAbs: 1e-13 }], ['10000u 16V', 1e-2, { volts: 16 }],
  ['1F 5.5V', 1, { volts: 5.5 }], ['0.47F 5.5V', 0.47], ['22uF_1210', 2.2e-5], ['100 NF', 1e-7], ['10uF NP', 1e-5],
  // Zahlencode nach IEC 60062
  ['104', 1e-7, { how: 'code' }], ['224K', 2.2e-7, { how: 'code' }],
  // Bibliotheksnamen: Raster und Baugröße sind keine Werte
  ['C_100n_50V_0402', 1e-7, { volts: 50 }], ['C_Pol_330u_6.3V_KEMET-T520-B', 3.3e-4, { volts: 6.3 }], ['CC1206_100NF_50V_10%_X7R', 1e-7, { volts: 50, tol: 0.1, diel: 'X7R' }], ['C-RAD_22.5-470NF/400V-SU', 4.7e-7, { volts: 400 }], ['CTEB_2.2UF_35V_10%_254-500X840', 2.2e-6, { volts: 35 }], ['TANTAL-7343-22UF/25V-SU', 2.2e-5],
  ['1uF 50V X7R ±10% 0805 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', 1e-6, { volts: 50, tol: 0.1 }], ['0,022 мкФ', 2.2e-8], ['0,01 мк', 1e-8], ['330 пФ', 3.3e-10],
  // Bestellnummern
  ['CL10B104KO8NNNC', 1e-7, { volts: 16, tol: 0.1 }], ['CL10C100CB8NNNC', 1e-11, { volts: 50 }], ['GRM188R71H104KA93D', 1e-7, { volts: 50 }], ['C0603C104K5RACTU', 1e-7, { volts: 50 }], ['CC0603KRX7R9BB104', 1e-7], ['0402B102K500NT', 1e-9, { volts: 50 }], ['MC0603X105K160CT', 1e-6, { volts: 16 }], ['T491C107K010AT', 1e-4, { volts: 10 }], ['UWT1E101MCL1GS', 1e-4, { volts: 25 }], ['EEE1CA471P', 4.7e-4, { volts: 16 }], ['35ZLH680MEFC10X23', 6.8e-4, { volts: 35 }]
])
// ---------- Spulen ----------
check('H', [
  ['10uH', 1e-5], ['4.7UH', 4.7e-6], ['10\u03bcH', 1e-5], ['10\u00b5H/1A', 1e-5, { amps: 1 }], ['4u7', 4.7e-6], ['22u', 2.2e-5], ['2,2uH', 2.2e-6], ['6.2nH', 6.2e-9], ['3n9', 3.9e-9], ['1mH', 1e-3], ['2MH@10KHZ', 2e-3, { hz: 1e4 }], ['L_2u2_8A_Coilcraft-XFL4020', 2.2e-6, { amps: 8 }], ['IMC1812U100-100UH', 1e-4], ['10 мкГн', 1e-5], ['68 нГ', 6.8e-8],
  ['1.85Ω 10uH 17MHz 30@2MHz 3mA ±10% 0603 Inductors (SMD) ROHS', 1e-5, { dcr: 1.85, amps: 0.003, tol: 0.1 }],
  ['NR6020T2R2N', 2.2e-6], ['XGL4020-102MEC', 1e-6], ['MLF1608C220K', 2.2e-5], ['SPM6530T-1R0M120', 1e-6]
])
// ---------- Kein Wert ist besser als ein falscher ----------
const no: [ValueUnit, string, RegExp][] = [
  ['Ω', '0603', /Baugröße/], ['Ω', '0805', /Baugröße/], ['Ω', 'RES0603', /Baugröße/], ['Ω', '1206', /Baugröße/], ['Ω', '285', /mehrdeutig/], ['Ω', '104', /Aufdruck für 100 kΩ/], ['Ω', '10MOHM', /Milliohm oder Megaohm/], ['Ω', '1,000', /mehrdeutig/], ['Ω', '1E3', /mehrdeutig/],
  ['Ω', '10k/22k', /mehrere Werte/], ['Ω', '100n', /Ohm/], ['Ω', '3.3V', /Ohm/], ['Ω', 'R5', /Ohm/], ['Ω', 'R0402', /Baugröße/], ['Ω', 'DNP', /nicht bestückt/], ['Ω', '', /kein Wert/], ['Ω', 'KTY81-220', /Ohm/], ['Ω', 'MNR-14', /Ohm/], ['Ω', 'POT_3MM_BOURNS', /Ohm/], ['Ω', '1206-KELVING', /./], ['Ω', 'AO3400A', /Ohm/],
  ['F', '100', /ohne Einheit/], ['F', '220', /ohne Einheit/], ['F', '0', /ohne Einheit/], ['F', '1,000uF', /mehrdeutig/], ['F', '1000MF', /µF oder mF/], ['F', '10 F/50V', /fehlt das „µ"/], ['F', '10 F', /fehlt das „µ"/], ['F', '0603', /Baugröße/], ['F', '2x10uF', /Kapazität/], ['F', '10uH', /Kapazität/], ['F', 'CAP0603', /Baugröße/], ['F', '100k', /Kapazität/],
  ['H', '22uF', /Induktivität/], ['H', '4.7 H/1.16A', /fehlt das „µ"/], ['H', '470ns', /Induktivität/], ['H', '100', /ohne Einheit/], ['H', '1K / 100MHz', /Induktivität/], ['H', '100MHz', /Induktivität/]
]
for (const [u, t, re] of no) { n++; const r = readValue(t, u); ok(!r.value && re.test(r.why ?? ''), `${u} „${t}" darf keinen Wert liefern: ${r.value ? r.value.v : ''} „${r.why}"`) }
// Kurzformen: Ferritangaben zählen nicht als Widerstand
ok(parseOhm('600Ω@100MHz') === undefined && parseOhm('10k') === 1e4 && eq(parseFarad('100NF'), 1e-7) && eq(parseHenry('4.7UH'), 4.7e-6), 'parseOhm, parseFarad, parseHenry')

// ---------- Reihe E192 (IEC 60063): jeder Reihenwert wird als Ohm gelesen; ohne Einheit bleiben die offen, die auch ein Aufdruck sein können und nicht in E96 stehen (104 = 100 kΩ) ----------
{
  let bad = 0
  for (let i = 0; i < 192; i++) { const v = i === 185 ? 920 : Math.round(100 * 10 ** (i / 192)); for (const [t, f] of [[`${v}`, 1], [`${v / 100}k`, 10], [`${v}K`, 1e3], [`${Math.floor(v / 100)}M${String(v % 100).padStart(2, '0')}`, 1e4]] as [string, number][]) if (!eq(parseOhm(t), v * f) && !/^(402|201)$/.test(t) && !(t === String(v) && /mehrdeutig/.test(readValue(t, 'Ω').why ?? ''))) { bad++; if (bad < 4) console.log('   ', t, parseOhm(t), v * f) } }
  ok([['103', 1e4], ['472', 4700], ['1002', 1e4], ['4702', 47e3], ['499', 499], ['330', 330], ['475', 475]].every(([t, v]) => partOhm(t as string) === v) && parseOhm('103') === undefined, 'Aufdruck am Bauteil eindeutig: 103 = 10 kΩ; eingetippt zählt er nicht')
  ok(!bad, `Reihe E192 in vier Schreibweisen: ${bad} falsch`)
}
// ---------- Hin und zurück: angezeigter Text ergibt wieder denselben Wert ----------
for (const [v, u] of [[4700, 'Ω'], [0.01, 'Ω'], [2.2e6, 'Ω'], [1e-7, 'F'], [4.7e-6, 'F'], [2.2e-11, 'F'], [1e-5, 'H'], [6.8e-9, 'H']] as [number, ValueUnit][]) ok(eq(readValue(fmtValue(v, u), u).value?.v, v), `Anzeige „${fmtValue(v, u)}" wieder lesbar`)

// ---------- Nicht bestückt ----------
ok(['DNP', '10k DNP', 'DNS', '22pF_NM', 'NI', '100n (DNF)', 'nicht bestückt', 'Do not fit'].every(isNotFitted) && !['10uF NP', '100 NF', '100NF', '10k', 'BYP', 'NTC 10k', 'DNA-1', 'MIC5504'].some(isNotFitted), '„nicht bestückt" erkannt, NP (ungepolt) und NF (Nanofarad) nicht')

// ---------- Wert eines Bauteils aus Datenfeldern ----------
{
  const f = (ref: string, value: string, props: Record<string, string> = {}, descr?: string) => ({ ref, value, props, descr })
  const a = partValue(f('R1', 'XY-1234', { Resistance: '22R' }), 'Ω'); ok(eq(a.value?.v, 22) && /Resistance/.test(a.from ?? ''), 'Wert aus dem Feld Resistance')
  const b = partValue(f('C1', 'ABC', { Description: 'CAP CER 4.7UF 35V X5R 0805' }), 'F'); ok(eq(b.value?.v, 4.7e-6) && b.value?.volts === 35, 'Wert aus der Beschreibung')
  const c = partValue(f('R2', '22k', { Resistance: '47k' }), 'Ω'); ok(eq(c.value?.v, 22000) && /22 kΩ.*47 kΩ/.test(c.conflict ?? ''), `Widerspruch gemeldet: ${c.conflict}`)
  ok(!partValue(f('R10', 'R10'), 'Ω').value, 'Bauteilname im Wertfeld (R10 an R10) ist kein Wert')
  ok(!partValue(f('C2', 'ABC', { Description: 'SMD 0805 104' }), 'F').value, 'nackte Zahlen in der Beschreibung zählen nicht')
}
console.log(fails ? `\n${fails} von ${n} Prüfungen fehlgeschlagen` : `\n${n} Schreibweisen geprüft, alle Tests bestanden`)
process.exit(fails ? 1 : 0)
