// Datenblätter von selbst laden: welche Bauteile, welche Adressen, passt das PDF zum Teil, was wird gelesen, Ablage, Grenzen, Schalter, KI-Werkzeug.
// Alle PDFs entstehen hier (erfundene Werte), geladen wird nur von einem eigenen https-Server auf diesem Rechner. Kein Internet.
//   npx tsx tests/datenblaetter.ts
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { deflateSync } from 'node:zlib'
import { miniPdf, packedPdf, row, type PageSpec } from './fixtures/minipdf'
import { testCert } from './fixtures/testcert'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint } from '../src/core/model'
import { factOf, forgetSheets, learnSheets, matchText, sheetFact, showRange, showValue, type SheetFacts } from '../src/core/datasheet/facts'
import { matchSheet } from '../src/core/datasheet/match'
import { cleanUrl, isPartNumber, looksLikeNumber, sheetParts, sheetUrlOf, type SheetPart } from '../src/core/datasheet/parts'
import { nodePdfLib } from '../src/core/datasheet/pdfNode'
import { readSheet } from '../src/core/datasheet/reading'
import { autoUrl, betterUrl, makerUrls, pdfLinkIn, stemOf } from '../src/core/datasheet/sources'
import { notAType } from '../src/core/datasheet/subject'
import { buildLines } from '../src/core/datasheet/text'
import type { DsValue, Quantity } from '../src/core/datasheet/values'
import { sheetsTool } from '../src/mcp/datenblaetter'
import { Session } from '../src/mcp/session'
import { handleExt, type ExtCtx } from '../src/net/ext'
import { setOffline, useOfflineFile } from '../src/net/offline'
import { SheetLoader } from '../src/net/sheetLoader'
import { readable, readSheetFile } from '../src/net/sheetRead'
import { factsOf } from '../src/net/sheetRoutes'
import { SheetStore } from '../src/net/sheetStore'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const dir = mkdtempSync(join(tmpdir(), 'boardlab-blatt-')), oldHome = process.env.BOARDLAB_HOME
process.env.BOARDLAB_HOME = join(dir, 'heim')
const settings = join(dir, 'settings.json'); writeFileSync(settings, '{}'); useOfflineFile(settings)
const T = (x: number, y: number, s: string, size = 9) => ({ x, y, s, size })
type Row = (string | undefined)[]
/** Kennwerttabelle: Zeichen, Name, Bedingung, Min, Typ, Max, Einheit */
const table = (y: number, title: string, rows: Row[], head: Row = ['Symbol', 'Parameter', 'Conditions', 'Min', 'Typ', 'Max', 'Unit']): PageSpec => {
  const X = [50, 110, 270, 400, 440, 480, 530], line = (yy: number, r: Row) => row(yy, r.flatMap((s, i): [number, string][] => s ? [[X[i], s]] : []))
  return [T(50, y, title, 12), ...line(y - 20, head), ...rows.flatMap((r, i) => line(y - 35 - i * 14, r))]
}
const lib = await nodePdfLib()
const read = async (pages: PageSpec[], mpn: string, more: Partial<SheetPart> = {}) => { const r = await readSheet(lib, miniPdf(pages), [{ key: 'X', mpn, ...more }]); return { m: r.matches.X, v: r.values.X ?? [] } }
const val = (v: DsValue[], q: Quantity, cond = '') => v.find(x => x.q === q && (x.cond ?? '').includes(cond))
const fp = (ref: string, value: string, props: Record<string, string> = {}, lib = 'Test:SOT-23'): Footprint => ({ ref, value, lib, x: 0, y: 0, rot: 0, side: 'top', props, models: [], pads: [{ num: '1', x: 0, y: 0, w: 1, h: 1, rot: 0, shape: 'rect', net: 0, layers: ['F.Cu'] }] } as unknown as Footprint)
const part = (mpn: string, more: Partial<SheetPart> = {}): SheetPart => ({ key: mpn.toUpperCase().replace(/[^A-Z0-9]/g, ''), mpn, refs: ['U1'], rank: 0, ...more })

const fet = (name = 'QX3400'): PageSpec[] => [
  [T(50, 760, `${name} 30V N-Channel MOSFET`, 16), T(50, 740, `Testdatenblatt, Werte erfunden. ${name} in SOT-23.`),
    ...table(700, 'Absolute Maximum Ratings', [['VDS', 'Drain-Source Voltage', '', '', '', '30', 'V'], ['VGS', 'Gate-Source Voltage', '', '', '', '12', 'V'], ['TJ', 'Junction Temperature', '', '- 55', '', '150', '\xB0C']]),
    ...table(560, 'Electrical Characteristics', [
      ['VGS(th)', 'Gate Threshold Voltage', 'VDS=VGS, ID=250uA', '0.6', '1.0', '1.4', 'V'], ['RDS(ON)', 'Static Drain-Source On-Resistance', 'VGS=10V, ID=5A', '', '18', '26', 'mOhm'], ['', '', 'VGS=4.5V, ID=4A', '', '22', '33', 'mOhm'],
      ['RISO', 'Isolation resistance', 'DC500V', '', '10', '', 'Ohm'], ['Qg(10V)', 'Total Gate Charge (10V)', 'VGS=10V, VDS=15V, ID=5A', '', '14', '17', 'nC'], ['Qg(4.5V)', 'Total Gate Charge (4.5V)', 'VGS=10V, VDS=15V, ID=5A', '', '7', '', 'nC']])]
]
const reg = (name = 'QXR5430', extra: Row[] = []): PageSpec[] => [
  [T(50, 760, `${name} Step-Down Converter`, 16), T(50, 740, `Testdatenblatt, Werte erfunden. ${name} arbeitet von 5.5 V bis 36 V.`)],
  [T(50, 760, name, 9), ...table(700, 'Recommended Operating Conditions', [['VIN', 'Input voltage', '', '5.5', '', '36', 'V'], ['VEN', 'EN input voltage', '', '0', '', '7', 'V']]),
    ...table(600, 'Electrical Characteristics', [['VIH', 'EN high-level input voltage', '', '1.2', '', '', 'V'], ['ISD', 'Shutdown supply current', 'EN = 0 V', '', '18', '50', 'uA'], ['VPG', 'Power good reference threshold voltage', '', '', '0.9', '', 'V'],
      ['VREF', 'Feedback voltage', 'TJ = 25 C', '1.20', '1.22', '1.24', 'V'], ['fSW', 'Switching frequency', '', '400', '500', '600', 'kHz'], ...extra])]
]

try {
  console.log('Welche Bauteile')
  {
    const b: Board = { ...emptyBoard('x', 20, 20), footprints: [
      fp('U1', 'QXR5430DDA', { 'Manufacturer Part': 'QXR5430DDAR', Datasheet: 'http://example.com/a.pdf' }), fp('R1', '10k'), fp('R2', '10k', { LCSC: 'C25744' }), fp('R3', '10k', { LCSC: 'C25744' }), fp('C1', '100nF/50V'), fp('TP1', 'TESTPUNKT1')] }
    const s = sheetParts(b)
    ok(s.parts.length === 2 && s.parts[0].mpn === 'QXR5430DDAR' && s.parts[0].url === 'https://example.com/a.pdf' && s.parts[1].key === 'C25744' && s.parts[1].refs.join() === 'R2,R3', 'je Typ ein Eintrag, Adresse als https, gleiche Nummer zusammen')
    ok(s.unnamed.join() === 'R1,C1', 'reine Werte sind keine Teilenummern und werden gezählt')
    ok(['10k', '100nF/50V', 'LED rot', '4.7uH'].every(v => !looksLikeNumber(v)) && ['TPS54360B', 'BAT54S', '1N4148W', '2N7002'].every(looksLikeNumber), 'Wert oder Teilenummer')
    ok(cleanUrl('https://nutzer:geheim@example.com/a.pdf') === '' && cleanUrl('file:///C:/x.pdf') === '' && cleanUrl('https://router/a.pdf') === '' && sheetUrlOf({ Datasheet: '~' }) === '', 'Adressen mit Zugangsdaten, Dateien und Gerätenamen zählen nicht')
  }

  console.log('Was von selbst hinausgeht')
  {
    const b: Board = { ...emptyBoard('x', 20, 20), footprints: [fp('J1', 'Pumpe_Halle4'), fp('J2', 'Gartentor3'), fp('U1', 'QXR5430'), fp('U2', 'IC', { MPN: 'QXR5431' }), fp('U3', 'QXR5432', { LCSC: 'C12345' }), fp('U4', 'IC', { MPN: 'bitte fragen, Platine_2' })] }
    const by = new Map(sheetParts(b).parts.map(p => [p.refs[0], p]))
    ok(['J1', 'J2', 'U1', 'U4'].every(r => by.get(r)?.guess) && !by.get('U2')!.guess, 'nur das Feld für Teilenummern gilt als Nummer, Werte und Beschriftungen nicht')
    ok(['QXR5430DDAR', '744771115', '1N4148W-7-F', 'BC817-40,215', 'LM2596S-5.0/NOPB', 'MAX31856MUD+T'].every(isPartNumber) && ['Bitte vorher anrufen 2', 'Platine_2', 'a@b.de', '10k', 'https://x.de/1'].every(v => !isPartNumber(v)), 'was im Feld steht, muss auch wie eine Teilenummer aussehen')
    ok(autoUrl('https://www.ti.com/lit/ds/x.pdf?ordner=Halle&nummer=7') === 'https://www.ti.com/lit/ds/x.pdf' && autoUrl('https://datasheet.lcsc.com/a.pdf?productCode=C12&k=Halle') === 'https://datasheet.lcsc.com/a.pdf?productCode=C12', 'Abfrageteile, die nicht zum Datenblatt gehören, bleiben weg')
    ok(['https://zaehler.example/a.pdf', 'https://ti.com.example/a.pdf', 'https://nicht-ti.com/a.pdf', 'http://www.ti.com/a.pdf'].every(u => autoUrl(u) === ''), 'fremde Rechner nie von selbst')
  }

  console.log('Adressen')
  ok(makerUrls({ mpn: 'TPS54360BDDAR', maker: 'TI' })[0].startsWith('https://www.ti.com/lit/gpn/tps54360b') && !makerUrls({ mpn: 'XYZ123', maker: 'Unbekannt' }).length, 'Muster nur für bekannte Hersteller')
  ok(betterUrl('https://www.ti.com/cn/lit/ds/symlink/lm358.pdf').includes('ti.com/lit/') && stemOf('TPS54360BDDAR') === 'TPS54360' && stemOf('SN74LVC1G08DBVR') === 'SN74LVC1G08', 'englische Fassung, Typ ohne Gehäusekürzel')
  ok(pdfLinkIn('https://boese.example/C1', '<a href="https://datasheet.lcsc.com/datasheet/pdf/0123456789abcdef0123456789abcdef.pdf">') === '', 'fremde Seiten verweisen nirgendwohin')

  console.log('Passt das PDF zum Teil?')
  {
    const a = await read(reg(), 'QXR5430DDAR'), named = await read([...reg(), [T(50, 700, 'QXR5430 Package DDA (HSOIC), DBV (SOT-23)')]], 'QXR5430DDAR')
    ok(a.m.ok && a.m.match.level === 'familie' && a.m.match.open === 'DDAR' && !a.v.length, 'Gehäusekürzel steht nicht im Blatt: Ausführung unklar, keine Werte')
    ok(named.m.ok && !named.m.match.open && named.v.length > 2, 'steht es dort, werden Werte gelesen')
    const other = await read(reg('QXR5450'), 'QXR5430DDAR'); ok(!other.m.ok && /nennt QXR5430DDAR nicht/.test(other.m.why), `fremdes Blatt verworfen: ${other.m.ok ? '' : other.m.why}`)
    const aside = await read([...reg('ABC1234'), [T(50, 700, 'x')], [T(50, 700, 'y')], [T(50, 700, 'Ersatz fuer QXR5430')]], 'QXR5430'); ok(!aside.m.ok, 'nur nebenbei erwähnt zählt nicht')
    ok(!matchSheet({ mpn: 'TLV1117LV33' }, [{ page: 1, text: `TLV1117 Regulator\nTLV1117 Beschreibung\n${'Text '.repeat(40)}` }]).ok, 'Kürzel hinter der Zahl macht einen anderen Typ daraus')
    const scan = await read([[T(50, 700, 'x')]], 'QXR5430'); ok(!scan.m.ok && /nur Bilder/.test(scan.m.why), 'Blatt ohne Text lässt sich nicht prüfen')
    ok((await readSheet(lib, miniPdf(reg('ABC1234')), [{ key: 'X', mpn: 'QXR5430' }], 'X')).matches.X.ok, 'der Nutzer darf trotzdem zuordnen')
  }
  {
    // Zwei Blätter einer Messwiderstandsreihe: das eine nur für Teile mit Zusatz „18“ (doppelte Leistung), beide nennen „QSL2512“
    const shunt = (name: string, sample: string, watt: string): PageSpec[] => [[T(50, 760, `${name} Power Metal Strip Resistors`, 16), T(50, 740, `Testdatenblatt, Werte erfunden. Global part number: ${sample}`), T(50, 725, 'EA = lead (Pb)-free, tape/reel. Toleranz F = 1 %. 18 Zeilen je Rolle.'),
      T(50, 700, 'Absolute Maximum Ratings', 12), ...row(680, [[50, 'Parameter'], [480, 'Max'], [530, 'Unit']]), ...row(665, [[50, 'Power Dissipation'], [480, watt], [530, 'W']])]]
    const plain = shunt('QSL2512', 'QSL2512R0100FEA', '1.0'), strong = shunt('QSL2512...18', 'QSL2512R0100FEA18', '2.0')
    const wrong = await read(plain, 'QSL2512R0050FEA18'), right = await read(strong, 'QSL2512R0050FEA18'), back = await read(strong, 'QSL2512R0050FEA'), own = await read(plain, 'QSL2512R0050FEA')
    ok(wrong.m.ok && wrong.m.match.open === '18' && !wrong.v.length, 'Zusatz „18“ fehlt im Blatt: 1 W wird nicht übernommen')
    ok(wrong.m.ok && /Ausführung im Datenblatt nicht gefunden \(„18“\)/.test(matchText(wrong.m.match, 'katalog')), 'gemeldet wird: Ausführung im Datenblatt nicht gefunden')
    ok(right.m.ok && !right.m.match.open && val(right.v, 'pd')?.max === 2, 'das Blatt mit „…18“ gilt: 2 W')
    ok((!back.m.ok || !!back.m.match.open || back.m.match.level === 'reihe') && !back.v.length, 'umgekehrt gilt das Blatt für „…18“ nicht für das Teil ohne Zusatz')
    ok(own.m.ok && !own.m.match.open && val(own.v, 'pd')?.max === 1, 'das Teil ohne Zusatz bekommt 1 W aus seinem Blatt')
  }

  console.log('Wovon handelt das Blatt?')
  {
    const vceo = table(600, 'Absolute Maximum Ratings', [['VCEO', 'Collector-Emitter Voltage', '', '', '', '60', 'V'], ['VEBO', 'Emitter-Base Voltage', '', '', '', '6', 'V']])
    const pnp: PageSpec[] = [[T(50, 760, 'QMBT2907A', 16), T(50, 740, '60V PNP SMALL-SIGNAL TRANSISTOR'), T(50, 720, 'Features'), T(50, 705, 'Ideal for low power amplification and switching'), T(50, 690, 'Complementary NPN Type Available (QMBT2222A)'), ...vceo],
      [T(50, 760, 'Ordering Information', 12), ...row(740, [[50, 'Part Number'], [250, 'Case'], [400, 'Packaging']]), ...row(725, [[50, 'QMBT2907A-7-F'], [250, 'SOT23'], [400, '3000/Tape & Reel']])]]
    const no = async (p: PageSpec[], mpn: string) => { const r = await read(p, mpn); return !r.m.ok && !r.v.length }, yes = async (p: PageSpec[], mpn: string) => { const r = await read(p, mpn); return r.m.ok && !r.m.match.open && r.v.length > 0 }
    ok(await no(pnp, 'QMBT2222A') && await no(pnp, 'QMBT2222A-7-F') && await yes(pnp, 'QMBT2907A') && await yes(pnp, 'QMBT2907A-7-F'), 'Gegentyp auf der ersten Seite: nicht sein Datenblatt')
    const w = await read(pnp, 'QMBT2222A'); ok(!w.m.ok && /nur nebenbei/.test(w.m.why) && /QMBT2907A/.test(w.m.why), `der Grund nennt, wovon das Blatt handelt: ${w.m.ok ? '' : w.m.why}`)
    const vin = table(600, 'Recommended Operating Conditions', [['VIN', 'Input voltage', '', '6', '', '36', 'V']])
    const old: PageSpec[] = [[T(50, 760, 'NOT RECOMMENDED FOR NEW DESIGN'), T(50, 745, 'USE QAL8860 OR QAL8861'), T(50, 730, 'QAL8805', 16), T(50, 715, 'HIGH EFFICIENCY BUCK LED DRIVER'), T(50, 700, 'Description'), T(50, 685, 'The QAL8805 is a hysteretic mode converter.'), ...vin]]
    ok(await no(old, 'QAL8860') && await no(old, 'QAL8861') && await yes(old, 'QAL8805'), 'Nachfolger im Kopf: nicht sein Datenblatt')
    const cmp: PageSpec[] = [[T(50, 760, 'QPS54331 3-A Step-Down Converter', 16), T(50, 745, '1 Features'), T(50, 730, 'New products (QPS5148 and QPS5149) are available'), ...vin],
      [T(50, 760, 'The QPS54331 belongs to a family of converters.'), T(50, 740, 'Table 2. Comparison of family devices', 12), ...row(725, [[50, 'Part'], [200, 'Current'], [300, 'Frequency']]), ...row(710, [[50, 'QPS54231'], [200, '2 A'], [300, '570 kHz']]), ...row(695, [[50, 'QPS54332'], [200, '3.5 A'], [300, '1 MHz']])],
      [T(50, 760, 'Typical Application'), T(50, 740, 'The circuit uses a QBAT54 diode, SOT-23, and a QPS54332.'), T(50, 725, 'QPS54332 and QPS54231 have the same pinout.')]]
    ok((await Promise.all(['QPS54332', 'QPS54231', 'QPS5148', 'QBAT54'].map(m => no(cmp, m)))).every(Boolean) && await yes(cmp, 'QPS54331'), 'Vergleichstabelle, neue Produkte und Anwendungsschaltung: nicht deren Datenblatt')
    // Und umgekehrt: Was der Titel oder die Bestelltabelle nennt, gilt weiter
    const many: PageSpec[] = [[T(50, 760, 'QC846ALT1G Series', 16), T(50, 745, 'General Purpose Transistors'), T(50, 730, 'Features'), ...vceo],
      [T(50, 760, 'ORDERING INFORMATION', 12), ...row(745, [[50, 'Device'], [250, 'Package'], [400, 'Shipping']]), ...row(730, [[50, 'QC846ALT1G'], [250, 'SOT-23'], [400, '3000 / Tape & Reel']]), ...row(715, [[50, 'QC847CLT1G'], [250, 'SOT-23'], [400, '3000 / Tape & Reel']]), ...row(700, [[50, 'SQC846ALT1G'], [250, 'SOT-23'], [400, '3000 / Tape & Reel']])]]
    ok(await yes(many, 'QC847CLT1G') && await yes(many, 'SQC846ALT1G'), 'Ausführungen aus der Bestelltabelle gelten')
    const pair: PageSpec[] = [[T(50, 760, 'QN3903, QN3904', 16), T(50, 745, 'General Purpose Transistors'), T(50, 730, 'Features'), ...vceo]], abbr: PageSpec[] = [[T(50, 760, 'QC546B, QC547A, B, C', 16), T(50, 745, 'Amplifier Transistors'), T(50, 730, 'Features'), ...vceo]]
    ok(await yes(pair, 'QN3904') && await yes(abbr, 'QC547C') && await no(abbr, 'QC557C'), 'alle Typen des Titels gelten, auch abgekürzte')
    const span: PageSpec[] = [[T(50, 760, 'QS32 THRU QS3200', 16), T(50, 745, 'Schottky Rectifier'), T(50, 730, 'Features'), ...table(600, 'Characteristics', [['QS34', '', '', '', '', '40', 'V'], ['QS36', '', '', '', '', '60', 'V']])]]
    ok((await read(span, 'QS34')).m.ok && !(await read(span, 'QS16')).m.ok, 'Reihe „von … bis“ im Titel')
    ok(!(await read(reg('QX324LV'), 'QX324')).v.length && !(await read([[...reg('QN74C245A')[0], T(50, 700, 'QN74C245 is a bus transceiver.')], reg('QN74C245A')[1]], 'QN74C245')).v.length, 'andere Fassung im Titel (LV, A): keine Werte für die gewöhnliche')
    const mod: PageSpec[] = [[T(50, 760, 'QSP32-Q6-WROOM-1', 16), T(50, 745, 'Datasheet'), T(50, 730, 'Module that contains the QSP32-Q6 chip'), ...vin], [T(50, 760, 'Ordering Information', 12), ...row(740, [[50, 'Ordering Code'], [250, 'Chip Embedded']]), ...row(725, [[50, 'QSP32-Q6-WROOM-1-N8'], [250, 'QSP32-Q6']])]]
    ok(await no(mod, 'QSP32-Q6') && await no(mod, 'QSP32') && await yes(mod, 'QSP32-Q6-WROOM-1-N8'), 'Blatt eines Moduls: nicht das des Chips darin')
    const l = new SheetLoader({ libDir: dir, settingsFile: settings }, { store: new SheetStore(join(dir, 'paar')) }), got = await l.importPdf(miniPdf(pnp), 'q.pdf', [part('QMBT2907A-7-F'), part('QMBT2222A-7-F')])
    ok(got.taken.map(t => t.mpn).join() === 'QMBT2907A-7-F', 'hineingezogen auf eine Platine mit beiden Transistoren: nur für den richtigen')
  }

  console.log('Reihe, Bauform, Hersteller, Normen')
  {
    // Schaltregler mit Kondensatorreihe in der Stückliste, deren Kürzel wie der Anfang eines anderen Reglers aussieht
    const host: PageSpec[] = [[T(50, 760, 'QLM2678 Power Converter', 16), T(50, 745, 'Features'), ...table(600, 'Recommended Operating Conditions', [['VIN', 'Input voltage', '', '8', '', '40', 'V']])], [T(50, 760, 'QPS SERIES'), T(50, 745, 'Output capacitors: ABC QPS SERIES, XYZ 594D SERIES')]]
    ok(!(await read(host, 'QPS54331DR')).m.ok && !(await read(host, 'QPS5430DDAR')).m.ok && (await read(host, 'QLM2678S-ADJ')).m.ok, 'Kürzel einer Kondensatorreihe im Text: nicht das Blatt eines Reglers')
    const amps: PageSpec[] = [[T(50, 760, 'QNA180, QNA2180, QNA4180', 16), T(50, 745, 'Current Sense Amplifiers'), T(50, 730, 'Features'), T(50, 715, 'Testdatenblatt, Werte erfunden, nur zum Pruefen der Zuordnung.')]]
    ok(!(await read(amps, 'QNA219AIDR')).m.ok && (await read(amps, 'QNA2180')).m.ok, 'Nummer zwischen zwei Geschwistern gehört nicht von selbst zur Reihe')
    const lv: PageSpec[] = [[T(50, 760, 'QM321LV, QM324LV, QM358LV', 16), T(50, 745, 'Low Voltage Amplifiers'), T(50, 730, 'Features'), T(50, 715, 'The QM3xxLV family replaces older parts. QM3xx devices are common.'), T(50, 700, 'Testdatenblatt, Werte erfunden.')]]
    ok(!(await read(lv, 'QM339DR')).m.ok, 'Platzhalter im Text meint die Typen aus dem Titel')

    ok(['EN62368-1', 'EN/EN62368-1', 'UL/EN/IEC62368-1', 'BS-EN55032', 'IEC61000-4-2', 'CISPR32', 'GB4943.1', 'TPTC004', 'MIL-STD-202', 'J-STD-020', 'AEC-Q200', '2026.09.04-A/7', '2023-05-17', '20-Nov-2026', '05/2024', 'V1.3', 'REV.2.1'].filter(w => !notAType(w)).join() === '05/2024', 'Normen und Datumsangaben sind keine Typen')
    ok(['ULN2003', 'AS1117-3.3', 'ISO1540', 'EMC2101', 'EN5339', 'CAN1051', 'TIP31C', 'SAE800', 'V23105', 'KC857', '19-217/G7C-AN1P2/6T', 'CB1206', 'STD12NF06', 'BC547B', '74HC595'].every(w => !notAType(w)), 'echte Typen, die so ähnlich beginnen, bleiben Typen')
    const norm: PageSpec[] = [[T(50, 760, 'EN/EN62368-1  EN55032  2026.09.04-A/7'), T(50, 745, 'QRM-05 series', 16), T(50, 730, 'AC-DC Power Module'), T(50, 715, 'Features'), T(50, 700, 'Testdatenblatt, Werte erfunden, nur zum Pruefen der Zuordnung.')], [T(50, 760, 'QRM-05-5  5V  1A'), T(50, 745, 'EN/EN62368-1')]]
    ok((await read(norm, 'QRM-05-5')).m.ok && (await read(norm, 'QRM-05')).m.ok, 'Norm und Datum im Kopf stören nicht')
    // Ist kein Typ im Kopf zu erkennen, zählt trotzdem nicht jede Erwähnung
    const noname: PageSpec[] = [[T(50, 760, 'EN/EN62368-1  2026.09.04-A/7'), T(50, 745, 'Q_S-1WR3 Reihe', 16), T(50, 730, 'DC-DC Modul'), T(50, 715, 'Testdatenblatt, Werte erfunden, nur zum Pruefen der Zuordnung.')], ...['Q0505S-1WR3 5 V', 'Q1205S-1WR3 12 V', 'Q2405S-1WR3 24 V'].map((t, i) => [T(50, 760, t), T(50, 740, i === 2 ? 'Typical circuit: C1 = QD45-E2GA102M-GKA' : 'Text')])]
    const cap = await read(noname, 'QD45-E2GA102M-GKA'); ok((await read(noname, 'Q1205S-1WR3')).m.ok && !cap.m.ok && /nur nebenbei/.test(cap.m.why), 'ohne erkennbaren Titeltyp: Geschwister gelten, der Kondensator aus der Schaltung nicht')
    const rated: PageSpec[] = [[T(50, 760, 'QC856ALT1G Series', 16), T(50, 745, 'General Purpose Transistors'), T(50, 730, 'Features'), T(50, 600, 'MAXIMUM RATINGS', 12), ...row(585, [[50, 'QC856, SQC856'], [250, '-65']]), ...row(570, [[50, 'QC858, NQC858, QC859'], [250, '-30']]), T(50, 540, 'Testdatenblatt, Werte erfunden, nur zum Pruefen der Zuordnung.')]]
    ok((await read(rated, 'QC859CLT1G')).m.ok && !(await read(rated, 'QC846ALT1G')).m.ok, 'Typ mit eigener Zeile in den Grenzwerten gehört zum Blatt')

    const left = await readSheet(lib, miniPdf(reg('QO3400A')), [{ key: 'A', mpn: 'QO3400A' }, { key: 'B', mpn: 'QO3401A' }]), pages = left.texts.map(t => ({ ...t, text: t.text + '\nThe P-channel QO3401A, the QO3401A and the QO3401A have the same footprint as this device.' }))
    ok(matchSheet({ mpn: 'QO3400A' }, pages, 'QO3401A').ok && !matchSheet({ mpn: 'QO3401A' }, pages, 'QO3401A').ok && !matchSheet({ mpn: 'QO3401A' }, pages, 'QO3401A datasheet').ok, 'übrig gebliebener Dokumenttitel eines verwandten Typs zählt nicht')
    const many = left.texts.map(t => ({ ...t })); ok(matchSheet({ mpn: 'QO3400A' }, many, 'QO3400A, QO3400B MOSFET').ok, 'Dokumenttitel mit Fassungen desselben Typs zählt')

    const w: PageSpec[] = [[T(50, 760, '1Q4148W', 16), T(50, 745, 'Fast Switching Diode'), T(50, 730, 'Features'), T(50, 715, 'Testdatenblatt, Werte erfunden. 1Q4148W im Gehaeuse SOD-123.'), ...table(600, 'Thermal Characteristics', [['RthJA', 'Thermal Resistance Junction to Ambient', '', '', '', '315', '\xB0C/W']])]]
    const wire = await read(w, '1Q4148'), chip = await read(w, '1Q4148', { pkg: 'SOD-123' }), own = await read(w, '1Q4148W-7-F')
    ok(wire.m.ok && !!wire.m.match.open && !wire.v.length && chip.m.ok && !chip.m.match.open, 'andere Bauform im Titel (W): keine Werte für das bedrahtete Teil, es sei denn, das Projekt hat genau diese Bauform')
    ok(own.m.ok && own.m.match.open === '7-F', 'Bestellzusatz eines anderen Herstellers: offen')
    const dio = w.map(p => [...p, T(50, 40, 'Diodes Incorporated')]); ok((await read(dio, '1Q4148W-7-F')).m.ok && !(await read(dio, '1Q4148W-7-F') as { m: { match: { open?: string } } }).m.match.open, 'beim eigenen Hersteller nicht')

    const neg: PageSpec[] = [[T(50, 760, 'QXR77', 16), T(50, 745, 'Regler'), T(50, 730, 'Testdatenblatt, Werte erfunden, nur zum Pruefen der Zuordnung.'), ...table(700, 'Electrical Characteristics', [['VDD', 'Supply voltage', '', '-0.3', '', '4.0', 'V'], ['ICC', 'Operating supply current', 'fIN = 20 kHz', '', '', '600', 'uA']])]]
    const nv = (await read(neg, 'QXR77')).v; ok(!nv.some(v => v.q === 'vin' || v.q === 'iq'), `Grenzwert ab -0,3 V ist kein Betriebsbereich, Strom beim Schalten kein Ruhestrom (${nv.map(v => v.q).join()})`)
  }

  console.log('Werte lesen')
  {
    const { v } = await read(fet(), 'QX3400'), r10 = val(v, 'rds_on', 'VGS=10V'), r45 = val(v, 'rds_on', 'VGS=4.5V')
    ok(val(v, 'vds')?.max === 30 && val(v, 'vgs_max')?.max === 12, 'Grenzwerte')
    ok(val(v, 'tj_max')?.min === -55 && val(v, 'tj_max')?.max === 150, 'abgesetztes Minus: −55 °C, nicht 55 °C')
    ok(r10?.max === 0.026 && r45?.max === 0.033 && r45.at?.vgs === 4.5 && r10.page === 1 && r10.quote.includes('26'), 'Durchlasswiderstand je Gate-Spannung, mit Seite und Wortlaut')
    ok(!v.some(x => x.q === 'rds_on' && x.typ === 10), 'Isolationswiderstand ist kein Durchlasswiderstand')
    ok(v.filter(x => x.q === 'qg').map(x => `${x.typ}@${x.at?.vgs}`).sort().join() === '1.4e-8@10,7e-9@4.5', 'Gate-Ladung: Die Spannung im Namen gilt')
  }
  {
    const { v } = await read(reg(), 'QXR5430')
    ok(val(v, 'vin')?.min === 5.5 && val(v, 'vin')?.max === 36 && v.filter(x => x.q === 'vin').length === 1, 'Eingangsspannung, nicht die des EN-Pins')
    ok(!v.some(x => x.q === 'iq'), 'Abschaltstrom ist kein Ruhestrom')
    ok(val(v, 'vref')?.typ === 1.22 && v.filter(x => x.q === 'vref').length === 1, 'Referenz, nicht die Power-Good-Schwelle')
    ok(val(v, 'fsw')?.typ === 500e3, 'Schaltfrequenz in Hertz')
    // Verbundene Zelle mit einer Randzeile des Nachbarn: die ändert den Wert nicht still
    const two = await read([[T(50, 760, 'QXR7805', 16), T(50, 740, 'Testdatenblatt fuer QXR7805, Werte erfunden, lang genug fuer die Pruefung.'), T(50, 700, 'Electrical Characteristics', 12), ...row(680, [[50, 'Symbol'], [110, 'Parameter'], [270, 'Conditions'], [400, 'Min'], [440, 'Typ'], [480, 'Max'], [530, 'Unit']]),
      ...row(660, [[270, 'IO = 5 mA'], [480, '100'], [530, 'mV']]), ...row(643, [[50, 'VLO'], [110, 'Load regulation'], [270, 'IO = 1 A'], [480, '80'], [530, 'mV']]), ...row(626, [[270, 'IO = 2 A'], [480, '50'], [530, 'mA']]),
      ...row(609, [[270, 'TJ = 25 C'], [440, '4.3'], [480, '6'], [530, 'mA']]), ...row(601, [[50, 'Iq'], [110, 'Quiescent current']]), ...row(592, [[480, '7'], [530, 'mA']]),
      ...row(575, [[270, 'VI = 8 V'], [480, '0.8'], [530, 'mA']]), ...row(558, [[50, 'dIq'], [110, 'Quiescent current change'], [270, 'VI = 9 V'], [480, '0.8'], [530, 'mA']]), ...row(541, [[270, 'IO = 1 A'], [480, '0.5'], [530, 'mA']])]], 'QXR7805')
    ok(!two.v.some(x => x.q === 'iq' && x.max! < 0.005), `Änderung des Ruhestroms ist nicht der Ruhestrom (${two.v.filter(x => x.q === 'iq').map(x => x.max).join()})`)
  }

  console.log('Werte nur für die eigene Ausführung')
  {
    // Ein Blatt für vier Typen: „V devices“, Fassung B, Gehäuse, feste und einstellbare Spannung. Alle Namen und Werte erfunden
    const cmp: PageSpec[] = [[T(50, 760, 'QXC393, QXC393B, QXC2903, QXC2903V Dual Comparators', 14), T(50, 740, 'Testdatenblatt, Werte erfunden. QXC393 im Gehaeuse SOIC (D) oder TSSOP (PW).'),
      ...table(700, 'Recommended Operating Conditions', [['VCC', 'Supply voltage', 'Non-V devices', '2', '', '30', 'V'], ['', '', 'V devices', '2', '', '32', 'V']]),
      ...table(600, 'Recommended Operating Conditions, QXC393B', [['VCC', 'Supply voltage', '', '2', '', '36', 'V']])]]
    const vin = async (mpn: string) => (await read(cmp, mpn)).v.filter(x => x.q === 'vin').map(x => x.max).join()
    ok(await vin('QXC393DR') === '30', `ohne V: 30 V, nicht 32 V (${await vin('QXC393DR')})`)
    ok(await vin('QXC2903VDR') === '32' && await vin('QXC393BDR') === '36', `V-Fassung 32 V, B-Fassung 36 V (${await vin('QXC2903VDR')}, ${await vin('QXC393BDR')})`)
    const dio: PageSpec[] = [[T(50, 760, 'QXD340 Schottky Rectifier', 14), T(50, 740, 'Testdatenblatt, Werte erfunden. QXD340A in SMA, QXD340U in SMB, QXD340AF in SMA Flat Notch.'),
      ...table(700, 'Absolute Maximum Ratings', [['VRRM', 'Repetitive peak reverse voltage', '', '', '', '40', 'V'], ['IFSM', 'Surge forward current', 'SMA Flat Notch', '', '', '105', 'A'], ['', '', 'All others', '', '', '75', 'A']])]]
    const d = await read(dio, 'QXD340U', { pkg: 'SMB' }); ok(d.m.ok && !d.v.some(x => x.q === 'ifsm' && x.max === 105), 'Stoßstrom einer anderen Bauform wird nicht übernommen')
    const step: PageSpec[] = [[T(50, 760, 'QXS2596 Step-Down Converter', 14), T(50, 740, 'Testdatenblatt, Werte erfunden. QXS2596-ADJ, QXS2596-5.0, QXS2596-12: fixed output voltage versions.'),
      ...table(700, 'Electrical Characteristics - Adjustable Voltage Version', [['VFB', 'Feedback voltage', '', '1.19', '1.23', '1.27', 'V']])]]
    ok(!(await read(step, 'QXS2596-12')).v.some(x => x.q === 'vref') && val((await read(step, 'QXS2596-ADJ')).v, 'vref')?.typ === 1.23, 'Referenz der einstellbaren Fassung gilt nicht für feste Spannungen')
    const bjt: PageSpec[] = [[T(50, 760, 'QXB846 NPN Transistor', 14), T(50, 740, 'Testdatenblatt, Werte erfunden. QXB846 in SOT-23, lang genug fuer die Pruefung.'),
      ...table(700, 'Electrical Characteristics', [['hFE', 'DC current gain', '', '', '90', '', ''], ['', '', 'IC=2mA, VCE=5V', '110', '180', '220', '']])]]
    const h = (await read(bjt, 'QXB846')).v.filter(x => x.q === 'hfe'); ok(h.every(x => /2mA/.test(x.cond ?? '')), `Stromverstärkung nur mit dem Strom, für den sie gilt (${h.map(x => `${x.typ} bei ${x.cond}`).join()})`)
    const far = await read([[T(50, 760, 'QXT3904 NPN Transistor', 14), T(50, 740, 'Testdatenblatt, Werte erfunden. QXT3904 in SOT-23, lang genug fuer die Pruefung.'), ...table(700, 'Absolute Maximum Ratings', [['VCEO', 'Collector-Emitter Voltage', '', '', '', '40', 'V']])]], 'QXT3904T-7-F')
    ok(far.m.ok && !!far.m.match.open && !far.v.length, '„T“ vor der Rolle ist eine andere Bauform, keine Verpackung')
    const near = await read([[T(50, 760, 'QXP130 Step-Down Converter', 14), T(50, 740, 'Testdatenblatt, Werte erfunden. Pin-to-pin compatible with the QXP140 and QXP150.'), ...table(700, 'Recommended Operating Conditions', [['VIN', 'Input voltage', '', '3', '', '17', 'V']])]], 'QXP140')
    ok(!near.v.length, 'ein Typ, den das Blatt nur als Verwandten nennt, bekommt keine Werte')
    const grade: PageSpec[] = [[T(50, 760, 'QLV431', 16), T(50, 745, 'Shunt Regulator'), T(50, 730, 'Description'), ...table(700, 'Electrical Characteristics', [['VREF', 'Reference Voltage', 'QLV431A', '1.228', '1.24', '1.252', 'V'], ['', '', 'QLV431B', '1.234', '1.24', '1.246', 'V'], ['', '', 'QLV431T', '1.2375', '1.24', '1.2425', 'V']])]]
    const vr = async (m: string) => (await read(grade, m)).v.filter(x => x.q === 'vref').map(x => x.max).join()
    ok(await vr('QLV431') === '' && await vr('QLV431B') === '1.246', `ohne Gütebuchstaben keine Referenz, sonst die eigene (${await vr('QLV431')}|${await vr('QLV431B')})`)
    const ldo: PageSpec[] = [[T(50, 760, 'QP2112', 16), T(50, 745, 'CMOS LDO, fixed output voltage'), T(50, 730, 'Description'), T(50, 715, 'Testdatenblatt, Werte erfunden. QP2112K-1.2 und QP2112K-3.3 im SOT25.')], ...[['1.2', '2.5'], ['3.3', '4.3']].map(([o, i]) => [T(50, 760, 'Electrical Characteristics', 12), ...table(740, `QP2112-${o} Electrical Characteristics`, [['IQ', 'Quiescent Current', `VIN = ${i}V, IOUT = 0mA`, '', '55', '80', 'uA'], ['IOUT', 'Output Current', `VIN = ${i}V`, '', '', '600', 'mA']])])]
    const iq = (await read(ldo, 'QP2112K-3.3')).v.filter(x => x.q === 'iq'); ok(iq.length === 1 && /4\.3/.test(iq[0].cond ?? ''), `nur die Tabelle der eigenen Ausgangsspannung (${iq.map(x => x.cond).join(' | ')})`)
    const it = (x: number, str: string, font: string) => ({ str, x, y: 700, w: str.length * 5, h: 9, font })
    const mu = buildLines([it(50, '250', 'a'), it(68, '\x03', 's'), it(73, 'A', 'a'), it(120, '25', 'a'), it(133, '\x03', 's'), it(138, 'C', 'a')])[0].text
    ok(/^250 µA/.test(mu) && !/µC/.test(mu), `verlorenes µ aus der Symbolschrift: 250 µA, nicht 250 A (${JSON.stringify(mu)})`)
    const sp = buildLines([it(50, 'VDS=30\x03V,', 'a'), it(120, 'ID=150', 'a'), it(150, '\x03', 'a'), it(155, 'A', 'a')])[0].text; ok(!/µ/.test(sp), `dasselbe Zeichen als Leerzeichen bleibt eins (${JSON.stringify(sp)})`)
    const rows4: PageSpec[] = [[T(50, 760, 'QCP1117', 16), T(50, 745, 'Positive Fixed Voltage Regulators'), T(50, 730, 'Description'), T(50, 715, 'Testdatenblatt, Werte erfunden. QCP1117-3.3 im SOT-223.'), ...table(700, 'Electrical Characteristics', [['Quiescent Current', '', '', '', '', '', 'mA'], ['1.5 V (Vin = 11.5 V)', '', '', '', '3.6', '10'], ['1.8 V (Vin = 11.8 V)', '', '', '', '4.2', '10'], ['3.3 V (Vin = 15 V)', '', '', '', '6.0', '10']])]]
    const q4 = (await read(rows4, 'QCP1117-3.3')).v.filter(x => x.q === 'iq'); ok(q4.every(x => x.typ === 0.006), `Zeilen je Ausgangsspannung: nie die einer anderen (${q4.map(x => x.typ).join('|')})`)
    const all = await readSheet(lib, miniPdf(cmp), [{ key: 'X', mpn: 'QXC393DR' }]), none = await readSheet(lib, miniPdf(step), [{ key: 'X', mpn: 'QXS2596-12' }])
    ok(all.matches.X.ok && none.gaps.X.some(g => g.q === 'vref' && g.page === 1 && /Adjustable/i.test(g.why)), `weggelassen mit Grund und Seite (${none.gaps.X.map(g => g.why).join()})`)
  }

  console.log('Schnittstelle für die Rechnungen')
  {
    const { v } = await read(fet(), 'QX3400'), f = fp('Q1', 'QX3400'), facts: SheetFacts = { key: 'QX3400', mpn: 'QX3400', sha: 'a'.repeat(64), source: 'katalog', at: '2026-01-01T00:00:00Z', match: { level: 'genau', found: 'QX3400', page: 1 }, values: v }
    ok(sheetFact(f, 'vds') === undefined && learnSheets([facts]) === 1 && learnSheets([facts]) === 0 && sheetFact(f, 'vds')?.max === 30, 'erst nach dem Anmelden gibt es Werte')
    ok(sheetFact(f, 'rds_on', { vgs: 5 })?.max === 0.033 && sheetFact(f, 'rds_on', { vgs: 12 })?.max === 0.026 && sheetFact(f, 'rds_on', { vgs: 3.3 }) === undefined, 'Durchlasswiderstand zur wirklichen Gate-Spannung; bei 3,3 V sagt das Blatt nichts')
    ok(sheetFact(f, 'rds_on') === undefined && sheetFact(f, 'iq') === undefined, 'mehrdeutig oder nicht gelesen: kein Wert')
    ok(/S\. 1, automatisch gelesen/.test(sheetFact(f, 'vds')!.from) && showValue(0.0028, 'Ω') === '2,8 mΩ' && showRange({ typ: 0.018, max: 0.026, unit: 'Ω' }).includes('26 mΩ'), 'Herkunft und Anzeige')
    ok(factOf({ ...facts, match: { ...facts.match, open: '18' } }, 'vds') === undefined, 'unklare Ausführung: kein Wert, auch nicht aus alten Einträgen')
    forgetSheets(); ok(!sheetFact(f, 'vds'), 'vergessen')
  }

  console.log('Laden')
  const { key, cert } = testCert(), PDF = miniPdf(fet()), seen: string[] = [], agents = new Set<string>(); let now = 0, most = 0
  const web = https.createServer({ key, cert }, (q, r) => {
    seen.push(q.url!); agents.add(String(q.headers['user-agent'])); now++; most = Math.max(most, now); r.on('close', () => now--)
    const go = (loc: string) => { r.writeHead(302, { location: loc }); r.end() }, u = q.url!.split('?')[0]
    if (u === '/schwester.pdf' || u === '/richtig.pdf') { r.writeHead(200); r.end(u === '/richtig.pdf' ? miniPdf(reg('QXC393')) : miniPdf(reg('QXC393A'))); return }
    if (u === '/fet.pdf' || u === '/langsam.pdf') { setTimeout(() => { r.writeHead(200, { 'content-type': 'application/pdf' }); r.end(PDF) }, u === '/langsam.pdf' ? 150 : 0); return }
    if (u === '/weiter') return go('/fet.pdf')
    if (u === '/heim') return go('https://192.168.1.1/fet.pdf')
    if (u === '/klartext') return go('http://localhost/fet.pdf')
    if (u === '/seite.pdf') { r.writeHead(200); r.end('<html>Bitte anmelden</html>'); return }
    if (u === '/gross') { r.writeHead(200, { 'content-length': String(50e6) }); r.end('%PDF-1.4'); return }
    if (u === '/kaputt.pdf') { r.writeHead(200); r.end('%PDF-1.4 kaputt'); return }
    r.writeHead(u === '/nein' ? 403 : u === '/stoerung' ? 503 : 404); r.end()
  })
  await new Promise<void>(r => web.listen(0, '127.0.0.1', r))
  const base = `https://localhost:${(web.address() as AddressInfo).port}`, ctx: ExtCtx = { libDir: join(dir, 'lib'), settingsFile: settings }
  const loader = (store: string, catalog: Record<string, string> = {}, o: object = {}) => new SheetLoader(ctx, { store: new SheetStore(join(dir, store)), net: { reachable: ip => ip === '127.0.0.1', ca: cert }, gap: 0, clean: u => u, auto: u => u ?? '', allowed: () => true, makerUrls: () => [], catalog: async p => catalog[p.key] ? { url: base + catalog[p.key] } : null, ...o })
  const once = async (l: SheetLoader, ps: SheetPart[], force = false) => { l.ensure(ps, force); await l.done(); return l.status(ps).list }
  {
    const l = loader('a', { QX3400: '/weiter' }), [s] = await once(l, [part('QX3400', { url: base + '/fehlt.pdf' })]), r = l.store.get('QX3400')!
    ok(s.state === 'da' && s.source === 'katalog' && s.url === base + '/fet.pdf' && (s.values ?? 0) > 4, 'erst die Adresse im Projekt, dann der Katalog; gemerkt wird, wo das PDF wirklich lag')
    ok(r.sha?.length === 64 && !!r.at && r.tried?.[0].source === 'projekt' && !!l.store.texts(r.sha) && !!l.store.pdf(r.sha), 'Ablage mit Prüfsumme, Datum, Herkunft, Text und PDF')
    ok(agents.size === 1 && agents.has('BoardLab') && seen.every(u => !/projekt|U1/i.test(u)), 'neutrale Kennung, nichts über das Projekt')
    const n = seen.length; await once(l, [part('QX3400')]); await once(new SheetLoader(ctx, { store: new SheetStore(join(dir, 'a')) }), [part('QX3400')]); ok(seen.length === n, 'vorhandenes wird nicht noch einmal geladen')
    setOffline(settings, true); const q = l.status([part('QX3400'), part('QX9999')]); await once(l, [part('QX9999')])
    ok(q.have === 1 && q.offline && l.status([part('QX9999')]).list[0].state === 'offen' && seen.length === n && !!l.store.pdf(r.sha!), 'Schalter aus: kein Abruf, Geladenes bleibt nutzbar')
    setOffline(settings, false)
    ok(l.store.remove('QX3400') && !l.store.hasPdf(r.sha) && (await once(l, [part('QX3400', { url: base + '/fet.pdf' })], true))[0].state === 'fehlt', 'als falsch entfernt: dasselbe Blatt kommt für dieses Teil nicht wieder')
  }
  {
    const why = async (path: string, mpn = 'QX3400') => { const l = loader('b' + path.replace(/\W/g, '')), [s] = await once(l, [part(mpn, { url: base + path })]); return { s, r: l.store.get(s.key) } }
    const [heim, klar, web1, big, bad, no, down, wrong] = [await why('/heim'), await why('/klartext'), await why('/seite.pdf'), await why('/gross'), await why('/kaputt.pdf'), await why('/nein'), await why('/stoerung'), await why('/fet.pdf', 'QZ7777')]
    ok(heim.s.state === 'fehlt' && /öffentlichen Internet/.test(heim.r!.tried![0].why), 'Weiterleitung ins eigene Netz: abgelehnt')
    ok(klar.s.state === 'fehlt' && /gültige/.test(klar.r!.tried![0].why), 'Weiterleitung auf http: abgelehnt')
    ok(/Webseite, kein PDF/.test(web1.r!.tried![0].why) && /zu groß/.test(big.r!.tried![0].why) && /beschädigt/.test(bad.r!.tried![0].why), 'Webseite, zu großes und kaputtes PDF: verworfen')
    ok(/nur im Browser/.test(no.s.why ?? '') && !no.r!.soon, `automatischer Abruf abgelehnt: nicht umgehen, sondern im Browser öffnen (${no.s.why})`)
    ok(down.r!.soon === true && /später/.test(down.s.why ?? ''), 'Störung beim Anbieter: später noch einmal')
    ok(/Passt nicht zum Teil: Das PDF nennt QZ7777 nicht/.test(wrong.s.why ?? '') && !readdirSync(join(dir, 'bfetpdf')).includes('pdf'), 'fremdes PDF wird nicht abgelegt')
  }
  {
    most = 0; const l = loader('c'), ps = Array.from({ length: 6 }, (_, i) => part(`QY${1000 + i}`, { url: `${base}/langsam.pdf?${i}` })); await once(l, ps); ok(most <= 2, `höchstens zwei Abrufe zugleich (${most})`)
    l.ensure([part('QX3400', { url: base + '/langsam.pdf' })]); l.stop(); await l.done(); ok(l.status([part('QX3400')]).list[0].state === 'offen', 'anhalten bricht ab, ohne es als „nicht gefunden“ zu merken')
  }

  console.log('Erst auf Klick')
  {
    const asked: string[] = [], seek = (store: string, o: object = {}) => loader(store, {}, { catalog: async (p: SheetPart) => { asked.push(p.lcsc ?? p.mpn); return null }, ...o })
    const tag = part('Pumpe_Halle4', { guess: true }), l = seek('f'), [s] = await once(l, [tag], true)
    ok(!asked.length && s.state === 'frage' && s.offers?.[0].text === 'Pumpe_Halle4' && l.status([tag]).asks === 1, 'Beschriftung: nichts gesendet, BoardLab bietet genau diesen Text an')
    l.ensure([tag], true, 'Pumpe'); await l.done(); ok(!asked.length, 'nur der angezeigte Text gilt, kein anderer')
    l.ensure([tag], true, 'Pumpe_Halle4'); await l.done(); ok(asked.join() === 'Pumpe_Halle4', 'nach dem Klick wird genau dieser Text gesucht')
    await once(l, [tag], true); ok(asked.length === 1, 'die Zustimmung gilt für einen Versuch')
    asked.length = 0; await once(seek('f2'), [part('Pumpe_Halle4', { guess: true, lcsc: 'C12345' })]); ok(asked.join() === 'C12345', 'mit LCSC-Nummer geht nur diese hinaus')
    const n = seen.length, spy = part('QX3400', { url: base + '/fet.pdf?ordner=Halle' }), g = seek('g', { auto: undefined, allowed: undefined }), [t] = await once(g, [spy])
    ok(seen.length === n && t.state === 'fehlt' && t.offers?.some(o => o.kind === 'adresse' && o.text === spy.url) === true, 'fremde Adresse im Projekt: kein Abruf beim Öffnen, sondern ein Knopf mit der ganzen Adresse')
    const [t2] = await once(seek('g2', { allowed: undefined }), [spy]); ok(seen.length === n && t2.state === 'fehlt', 'auch eine Weiterleitung führt nicht von selbst auf fremde Rechner')
    g.ensure([spy], true, spy.url); await g.done(); ok(seen.length === n + 1 && g.status([spy]).have === 1, 'nach dem Klick wird sie geladen')
  }

  console.log('Ein besseres Blatt ersetzt ein schlechteres')
  {
    // Nur eine Fassung mit A im Titel: Ausführung offen
    const p = part('QXC393'), weakPdf = miniPdf(reg('QXC393A')), good = miniPdf(reg('QXC393'))
    for (const turn of [[weakPdf, good], [good, weakPdf]]) {
      const l = loader('t' + (turn[0] === good)), took: number[] = []; for (const b of turn) took.push((await l.importPdf(b, 'blatt.pdf', [p])).taken.length)
      const r = l.store.get('QXC393')!; ok(r.match?.level === 'genau' && !r.match.open && r.values!.length > 0 && took.join() === (turn[0] === good ? '1,0' : '1,1'), `hineingezogen, ${turn[0] === good ? 'richtiges zuerst' : 'Schwesterblatt zuerst'}: Das richtige gilt`)
    }
    const again = await loader('ttrue').importPdf(weakPdf, 'blatt.pdf', [p]); ok(!again.taken.length && /schon ein/.test(again.why ?? ''), `Grund genannt (${again.why})`)
    const l = loader('u', { QXC393: '/schwester.pdf' }, { makerUrls: () => [base + '/richtig.pdf'] }), [s] = await once(l, [p]); ok(s.match?.level === 'genau' && !s.match.open && s.url === base + '/richtig.pdf', 'von selbst geladen: Nach einem Schwesterblatt sucht BoardLab weiter')
    const o = loader('v', { QXC393: '/schwester.pdf' }), [x] = await once(o, [p]), n = seen.length; ok(x.state === 'da' && !!x.match?.open && x.values === 0, 'gibt es nichts Besseres, bleibt es als offen stehen, ohne Werte')
    await once(o, [p]); ok(seen.length === n, 'und wird nicht bei jedem Öffnen neu gesucht')
    // Stand einer älteren Fassung: von Hand geladen, passt nach heutiger Regel nicht mehr
    const old = loader('w'); await old.importPdf(weakPdf, 'blatt.pdf', [part('QPS7777')], 'QPS7777', true); const rec = old.store.get('QPS7777')!; old.store.put({ ...rec, reader: 1, match: { level: 'reihe', found: 'QPS', page: 1 } }); await once(old, [part('QPS7777')])
    ok(old.store.get('QPS7777')?.state === 'fehlt', 'früher falsch zugeordnetes Blatt gibt den Platz beim erneuten Lesen frei')
    await old.importPdf(weakPdf, 'blatt.pdf', [part('QPS7777')], 'QPS7777', true); old.store.put({ ...rec, reader: 1, at: '2020-01-01T00:00:00Z' }); await once(old, [part('QPS7777')]); ok(old.store.get('QPS7777')?.match?.level === 'nutzer', 'eine ausdrückliche Zuordnung des Nutzers bleibt'); ok(Date.now() - Date.parse(old.store.get('QPS7777')!.at) < 60e3, 'neu gelesen: neues Datum, damit Fenster und KI-Werkzeuge es übernehmen')
  }

  console.log('Gespeichertes PDF lässt sich mit dem neuen Leser nicht lesen')
  {
    const first = loader('wf'); await first.importPdf(PDF, 'blatt.pdf', [part('QX3400')]); first.store.put({ ...first.store.get('QX3400')!, reader: 1 }); let tries = 0
    const l = new SheetLoader((first as unknown as { ctx: ExtCtx }).ctx, { store: first.store, read: async () => { tries++; throw new Error('kaputt') } }), log = console.error; console.error = () => {}
    for (let i = 0; i < 4; i++) { l.ensure([part('QX3400')]); await l.done() }
    ok(tries === 1 && l.store.get('QX3400')?.state === 'da' && !!l.store.get('QX3400')?.values?.length, `einmal je Start versucht, die alten Werte bleiben (${tries})`); l.ensure([part('QX3400')], true); await l.done(); ok(tries === 2, 'auf Wunsch noch einmal'); console.error = log
  }

  console.log('Vom Nutzer hineingezogen')
  {
    const l = loader('d'), ps = [part('QX3400'), part('QXR5430')], a = await l.importPdf(PDF, 'blatt.pdf', ps)
    ok(a.taken.map(t => t.mpn).join() === 'QX3400' && l.status(ps).have === 1 && l.store.get('QX3400')?.source === 'nutzer', 'das PDF findet sein Bauteil selbst')
    const b = await l.importPdf(PDF, 'blatt.pdf', ps, 'QXR5430'); ok(!b.taken.length && /nennt QXR5430 nicht/.test(b.why ?? ''), 'falsches PDF für ein Bauteil: Grund genannt')
    ok((await l.importPdf(PDF, 'blatt.pdf', ps, 'QXR5430', true)).taken.length === 1 && l.store.get('QXR5430')?.match?.level === 'nutzer', 'auf ausdrücklichen Wunsch trotzdem zugeordnet')
    ok(/keine PDF-Datei/.test((await l.importPdf(new TextEncoder().encode('Hallo'), 'x.pdf', ps)).why ?? ''), 'andere Dateien abgelehnt')
  }
  {
    const s = new SheetStore(join(dir, 'e'), 1000), put = (c: string) => { s.putPdf(c.repeat(64), new Uint8Array(400), [{ page: 1, text: c }]) }
    put('a'); put('b'); s.pdf('b'.repeat(64)); await new Promise(r => setTimeout(r, 30)); s.pdf('a'.repeat(64)); put('c')
    ok(s.hasPdf('a'.repeat(64)) && !s.hasPdf('b'.repeat(64)) && s.hasPdf('c'.repeat(64)) && !!s.texts('b'.repeat(64)), 'Größengrenze: das am längsten unbenutzte PDF geht, sein Text bleibt')
    s.put({ v: 1, key: 'COM1', mpn: 'COM1', state: 'fehlt', at: '2026-01-01T00:00:00Z' }); ok(!readdirSync(join(dir, 'e', 'teile')).includes('COM1.json') && s.get('COM1')?.mpn === 'COM1' && s.all().some(r => r.key === 'COM1'), 'Gerätenamen von Windows werden nicht zu Dateinamen')
    s.clear(); ok(s.usage().bytes === 0, 'alles löschbar')
    let bad = 0; for (const k of ['../x', 'a', 'x/y']) if (s.get(k) === undefined) bad++; ok(bad === 3, 'Schlüssel können den Ordner nicht verlassen')
  }

  console.log('Leseprozess')
  {
    const slow = join(dir, 'haengt.mjs'), fat = join(dir, 'frisst.mjs')
    writeFileSync(slow, 'process.send({ ready: true }); setInterval(() => {}, 1000)'); writeFileSync(fat, 'process.send({ ready: true }); const a = []; for (;;) a.push(new Array(1e5).fill({}))')
    const why = (p: Promise<unknown>) => p.then(() => '', e => (e as Error).message), job = { bytes: PDF, parts: [{ key: 'X', mpn: 'QX3400' }] }
    ok(readable('C:/B/resources/app.asar/out/main/sheetWorker.js') === 'C:/B/resources/app.asar' && readable('C:/B/server/sheetWorker.js') === 'C:/B/server', 'Leserecht nur für das Programmarchiv oder den eigenen Ordner')
    ok(/vertretbarer Zeit/.test(await why(readSheetFile(job, { file: slow, ms: 800 }))), 'hängender Leser wird beendet')
    // 400 MB Leerzeichen, einfach und doppelt gepackt: Das PDF selbst ist nur Kilobytes groß
    const blank = deflateSync(Buffer.alloc(400e6, 32), { level: 6 }), bomb = (s: Uint8Array, f: string) => why(readSheetFile({ ...job, bytes: packedPdf(s, f) }))
    ok(/zu groß/.test(await bomb(blank, '/FlateDecode')), 'einfach gepackter Riesenstrom: abgebrochen')
    ok(/zu groß/.test(await bomb(deflateSync(blank), '[/FlateDecode /FlateDecode]')), 'doppelt gepackt ebenso')
    const guard = join(dir, 'puffer.mjs'); writeFileSync(guard, `import { watchMemory } from ${JSON.stringify(pathToFileURL(join(process.cwd(), 'src', 'net', 'sheetGuard.ts')).href)}
await watchMemory(300); process.send({ ready: true }); const a = []; for (let i = 0; i < 100; i++) a.push(Buffer.alloc(30e6, 1)); process.send({ ok: true, reading: { zuviel: true } }); setInterval(() => a, 1000)`)
    ok(/zu groß/.test(await why(readSheetFile(job, { file: guard, ms: 60_000 }))), 'viele Puffer nebeneinander: Der Wächter beendet den Prozess, auch ohne Pause im Lesen')
    writeFileSync(guard, String(readFileSync(guard)).replace('watchMemory(300)', 'watchMemory(20000)').replace('i < 100', 'i < 3')); ok((await why(readSheetFile(job, { file: guard, ms: 60_000 }))) === '', 'darunter lässt er den Leser in Ruhe')
    const line = Buffer.from('BT /F 1 Tf 10 700 Td (' + 'QX3400 '.repeat(100) + ') Tj ET\n'), flood = await readSheetFile({ ...job, bytes: packedPdf(deflateSync(Buffer.concat(Array(8000).fill(line))), '/FlateDecode') })
    ok(flood.truncated && flood.texts.reduce((a, t) => a + t.text.length, 0) <= 250_000, 'sehr viel Text: begrenzt und als gekürzt vermerkt')
    ok(/nicht lesen/.test(await why(readSheetFile(job, { file: fat, mb: 40, ms: 30_000 }))), 'Speichergrenze: nur dieses eine PDF fehlt, BoardLab läuft weiter')
  }

  console.log('Fenster und KI-Werkzeug')
  {
    const post = async (what: string, o: object) => JSON.parse(String((await handleExt('POST', '/sheets/' + what, JSON.stringify(o), ctx)).body)) as Record<string, never>
    setOffline(settings, true)
    const ps = [part('QX3400')], first = await post('status', { parts: ps, start: true })
    ok(first.auto === null && first.total === 1 && !first.running, 'vor dem Hinweis lädt nichts von selbst')
    ok((await post('auto', { on: true })).auto === true && (await post('status', { parts: ps })).auto === true, 'Einschalten wird gemerkt')
    const im = await post('import', { file: 'a.pdf', data: Buffer.from(PDF).toString('base64'), parts: ps }) as unknown as { taken: unknown[] }; ok(im.taken.length === 1, 'Hineinziehen im Fenster')
    const f = (await post('facts', { parts: ps }) as unknown as { facts: SheetFacts[] }).facts; ok(f.length === 1 && f[0].values.length > 4, 'gelesene Werte für das Fenster')
    const pdf = await handleExt('GET', '/sheets/pdf?sha=' + f[0].sha, '', ctx); ok(pdf.status === 200 && pdf.type === 'application/pdf' && (await handleExt('GET', '/sheets/pdf?sha=../../x', '', ctx)).status === 400, 'PDF nur über die Prüfsumme')
    const s = new Session(); s.board = { ...emptyBoard('x', 20, 20), footprints: [fp('Q1', 'QX3400'), fp('U2', 'x', { MPN: 'QXR5430' }), fp('J1', 'Pumpe_Halle4'), fp('R1', '10k')] }
    const st = await sheetsTool(s, { action: 'status' }) as { summary: string; without_part_number: number; not_searched: string[]; ask_user: { refs: string[]; text: string }[] }
    ok(st.summary === '1 von 3 Datenblättern' && st.without_part_number === 1 && st.not_searched.join() === 'QXR5430', `Stand für KI: ${st.summary}`)
    ok(st.ask_user.length === 1 && st.ask_user[0].text === 'Pumpe_Halle4' && st.ask_user[0].refs.join() === 'J1', 'Beschriftung ohne Teilenummer: KI soll nachfragen')
    const vals = await sheetsTool(s, { action: 'values', part: 'q1' }) as { values: { quantity: string; page: number; quote: string }[] }; ok(vals.values.some(v => v.quantity === 'rds_on' && v.page === 1 && !!v.quote), 'Werte mit Seite und Zitat')
    const hit = await sheetsTool(s, { action: 'read', part: 'Q1', query: 'gate charge' }) as { hits: { page: number }[] }, page = await sheetsTool(s, { action: 'read', part: 'Q1', page: 1 }) as { text: string }
    ok(hit.hits[0]?.page === 1 && page.text.includes('QX3400'), 'Textstellen suchen und eine Seite lesen')
    ok((await sheetsTool(s, { action: 'read', query: 'gate charge' }) as { hits: { part: string }[] }).hits[0]?.part === 'QX3400', 'ohne Bauteil: alle Datenblätter durchsuchen')
    const err = (a: Parameters<typeof sheetsTool>[1]) => sheetsTool(s, a).then(() => '', e => (e as Error).message)
    ok(/ausgeschaltet/.test(await err({ action: 'load' })) && /keine Teilenummer/.test(await err({ action: 'values', part: 'R1' })) && /kein Datenblatt geladen/.test(await err({ action: 'values', part: 'U2' })), 'Schalter gilt auch für KI; fehlende Nummer und fehlendes Blatt werden benannt')
    ok(factsOf(undefined) === null && existsSync(join(dir, 'heim', 'datenblaetter', 'teile', 'QX3400.json')) && statSync(join(dir, 'heim', 'datenblaetter')).isDirectory(), 'gemeinsame Ablage im Datenordner von BoardLab')
    setOffline(settings, false)
  }
  web.close()
} finally {
  if (oldHome === undefined) delete process.env.BOARDLAB_HOME; else process.env.BOARDLAB_HOME = oldHome
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung')
process.exit(failed ? 1 : 0)
