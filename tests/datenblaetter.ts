// Datenblätter von selbst laden: welche Bauteile, welche Adressen, passt das PDF zum Teil, was wird gelesen, Ablage, Grenzen, Schalter, KI-Werkzeug.
// Alle PDFs entstehen hier (erfundene Werte), geladen wird nur von einem eigenen https-Server auf diesem Rechner. Kein Internet.
//   npx tsx tests/datenblaetter.ts
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { miniPdf, row, type PageSpec } from './fixtures/minipdf'
import { testCert } from './fixtures/testcert'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint } from '../src/core/model'
import { factOf, forgetSheets, learnSheets, matchText, sheetFact, showRange, showValue, type SheetFacts } from '../src/core/datasheet/facts'
import { matchSheet } from '../src/core/datasheet/match'
import { cleanUrl, looksLikeNumber, sheetParts, sheetUrlOf, type SheetPart } from '../src/core/datasheet/parts'
import { nodePdfLib } from '../src/core/datasheet/pdfNode'
import { readSheet } from '../src/core/datasheet/reading'
import { betterUrl, makerUrls, pdfLinkIn, stemOf } from '../src/core/datasheet/sources'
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

  console.log('Adressen')
  ok(makerUrls({ mpn: 'TPS54360BDDAR', maker: 'TI' })[0].startsWith('https://www.ti.com/lit/gpn/tps54360b') && !makerUrls({ mpn: 'XYZ123', maker: 'Unbekannt' }).length, 'Muster nur für bekannte Hersteller')
  ok(betterUrl('https://www.ti.com/cn/lit/ds/symlink/lm358.pdf').includes('ti.com/lit/') && stemOf('TPS54360BDDAR') === 'TPS54360' && stemOf('SN74LVC1G08DBVR') === 'SN74LVC1G08', 'englische Fassung, Typ ohne Gehäusekürzel')
  ok(pdfLinkIn('https://boese.example/C1', '<a href="https://datasheet.lcsc.com/datasheet/pdf/0123456789abcdef0123456789abcdef.pdf">') === '', 'fremde Seiten verweisen nirgendwohin')

  console.log('Passt das PDF zum Teil?')
  {
    const a = await read(reg(), 'QXR5430DDAR'), named = await read([...reg(), [T(50, 700, 'QXR5430 Package DDA (HSOIC), DBV (SOT-23)')]], 'QXR5430DDAR')
    ok(a.m.ok && a.m.match.level === 'familie' && a.m.match.open === 'DDA' && !a.v.length, 'Gehäusekürzel steht nicht im Blatt: Ausführung unklar, keine Werte')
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
  const loader = (store: string, catalog: Record<string, string> = {}, o: object = {}) => new SheetLoader(ctx, { store: new SheetStore(join(dir, store)), net: { reachable: ip => ip === '127.0.0.1', ca: cert }, gap: 0, clean: u => u, makerUrls: () => [], catalog: async p => catalog[p.key] ? { url: base + catalog[p.key] } : null, ...o })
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
    const s = new Session(); s.board = { ...emptyBoard('x', 20, 20), footprints: [fp('Q1', 'QX3400'), fp('U2', 'QXR5430'), fp('R1', '10k')] }
    const st = await sheetsTool(s, { action: 'status' }) as { summary: string; without_part_number: number; not_searched: string[] }
    ok(st.summary === '1 von 2 Datenblättern' && st.without_part_number === 1 && st.not_searched.join() === 'QXR5430', `Stand für KI: ${st.summary}`)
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
