// Bibliothek, Stückliste und Teilenummern: Suche, eigene Footprints, Zwischenspeicher ohne Netz, Feldnamen, Positionen, Datenblatt-Zuordnung.
//   npx tsx tests/bibliothekRand.ts
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handleExt } from '../src/net/ext'
import { bomLines, LCSC_KEY, lcscOf, MAN_KEY, MPN_KEY, mpnOf, numberConflicts, setLcsc } from '../src/core/export/jlc'
import { datasheetFor, samePart } from '../src/core/datasheet/store'
import type { DsEntry } from '../src/core/datasheet/types'
import { defaultFpSpec, fpSpecIssues, genFootprint, specPads, type FpKind } from '../src/core/library/fpgen'
import { chipSize, searchable, searchLib, similar } from '../src/core/library/kicadLib'
import { toEnglish } from '../src/core/library/words'
import type { Board, Footprint } from '../src/core/model'
import { positionCount, partRows } from '../src/core/schematic/fields'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { partInfo } from '../src/renderer/src/schematic/partInfo'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

console.log('Suche')
{
  const e = (lib: string, name: string, d = '') => ({ lib, name, d })
  const s = searchable([
    e('Resistor_SMD', 'R_0201_0603Metric', 'Resistor SMD 0201 (0603 Metric)'), e('Resistor_SMD', 'R_0603_1608Metric', 'Resistor SMD 0603 (1608 Metric)'), e('Capacitor_SMD', 'C_0603_1608Metric', 'Capacitor SMD 0603'),
    e('Package_TO_SOT_SMD', 'TSOT-23', 'TSOT'), e('Package_TO_SOT_SMD', 'SOT-23', 'SOT, 3 Pin'), e('Connector_USB', 'USB_C_Receptacle', 'USB Type-C receptacle'), e('Connector_USB', 'USB_A_Socket', 'USB A socket connector'),
    e('MountingHole', 'MountingHole_3.2mm_M3', 'Mounting Hole 3.2mm, M3'), e('Sensor_Motion', 'MPU-6050', 'gyroscope')
  ], x => x.d), names = (q: string) => searchLib(s, q).hits.map(h => h.name)
  ok(names('0603').join() === 'R_0603_1608Metric,C_0603_1608Metric,R_0201_0603Metric' && names('R 0603')[0] === 'R_0603_1608Metric', '0603 meint das Zollmaß: 0201 mit „0603Metric" steht hinten')
  ok(names('0201')[0] === 'R_0201_0603Metric' && chipSize('R_0201_0603Metric')!.inch === '0201' && chipSize('SOT-23') === undefined, '0201 findet das 0201')
  ok(names('0603 widerstand')[0] === 'R_0603_1608Metric' && names('Kondensator').join() === 'C_0603_1608Metric' && names('bohrung m3').length === 1, 'deutsche Suchwörter')
  ok(names('SOT23').join() === 'SOT-23,TSOT-23' && names('usbc').join() === 'USB_C_Receptacle' && names('mpu6050').join() === 'MPU-6050', 'Trennzeichen dürfen fehlen')
  ok(!names('sot-223').length && similar(s, 'sot-23 vishay', 3)[0].name === 'SOT-23' && !similar(s, 'xyzzy', 3).length, 'ohne Treffer: Ähnliches, aber nichts Beliebiges')
  ok(toEnglish('Widerstand 10k 0603') === 'resistor 10k 0603' && toEnglish('Kühlkörper') === toEnglish('kuehlkoerper') && toEnglish('AMS1117') === 'AMS1117', 'Online-Suche geht englisch hinaus, Teilenummern bleiben')
}

console.log('Eigene Footprints')
{
  const spec = (kind: FpKind, n: number, more = {}) => ({ ...defaultFpSpec(kind), name: 'X', n, ...more }), sot = { pitch: 0.95, span: 2.6, padH: 0.6, padW: 1.1 }
  const p5 = specPads(spec('dual', 5, sot)), p3 = specPads(spec('dual', 3, { ...sot, pitch: 1.9 })), at = (p: { x: number; y: number }) => `${p.x},${p.y}`
  ok(p5.map(at).join(' ') === '-1.3,-0.95 -1.3,0 -1.3,0.95 1.3,0.95 1.3,-0.95' && !fpSpecIssues(spec('dual', 5, sot)).length, 'fünf Pads wie SOT-23-5: drei links, zwei rechts außen')
  ok(p3.map(at).join(' ') === '-1.3,-0.95 -1.3,0.95 1.3,0', 'drei Pads wie SOT-23')
  ok(/7 Pads .*zwei gleiche Reihen .*würden 6/.test(fpSpecIssues(spec('dual', 7)).join()) && /30 Pads .*vier gleiche Seiten .*würden 28/.test(fpSpecIssues(spec('quad', 30)).join()), 'geht es nicht auf, steht es da')
  ok(!fpSpecIssues(spec('dual', 8, { ep: 2 })).length && !fpSpecIssues(spec('quad', 32)).length && !fpSpecIssues(spec('header', 5, { rows: 2 })).length && genFootprint(spec('dual', 5, { ...sot, ep: 0.4 })).pads[5].num === '6', 'gerade Zahlen, Mittelpad und Leiste wie bisher')
}

const row = (code: string) => ({ componentCode: code, componentModelEn: 'X', stockCount: 5, componentPrices: [{ startNumber: 1, productPrice: 0.1 }] })
async function cache() {
  console.log('Zwischenspeicher')
  const dir = mkdtempSync(join(tmpdir(), 'boardlab-bib-')), ctx = { libDir: dir, settingsFile: join(dir, 'set.json') }, real = globalThis.fetch
  const ask = async (m: string, r: string, b = '', c = ctx) => { const x = await handleExt(m, r, b, c); return { status: x.status, body: JSON.parse(typeof x.body === 'string' ? x.body : new TextDecoder().decode(x.body)) } }
  let sent = ''; const net = (f: () => unknown) => { globalThis.fetch = (async (_u: unknown, i?: RequestInit) => { sent = String(i?.body ?? ''); const r = f(); if (r instanceof Error) throw r; return new Response(JSON.stringify(r)) }) as typeof fetch }
  const answer = { data: { componentPageInfo: { list: [row('C25804')], total: 1 } } }
  try {
    const file = join(dir, 'online', 'jlc-sortiment.json'); mkdirSync(join(dir, 'online', 'jlc-parts'), { recursive: true })
    const old = JSON.stringify({ built: '2026-01-02T00:00:00.000Z', ...answer }); writeFileSync(file, old)
    net(() => new TypeError('fetch failed'))
    const r = await ask('GET', '/jlc/stock?refresh=1')
    ok(r.status === 200 && r.body.stale === 'fetch failed' && r.body.built.startsWith('2026-01-02') && readFileSync(file, 'utf8') === old, 'Sortiment auffrischen ohne Netz: Die alte Liste bleibt und wird als alt gemeldet')
    ok((await ask('GET', '/jlc/stock')).body.stale === undefined, 'der normale Abruf danach geht weiter')
    writeFileSync(join(dir, 'online', 'jlc-parts', 'C25804.json'), ''); net(() => answer)
    ok((await ask('GET', '/jlc/parts?codes=C25804')).body.data.componentPageInfo.total === 1, 'leere Datei im Zwischenspeicher: wird neu geholt')
    // Bibliotheksordner nicht beschreibbar: Eine Datei steht, wo ein Ordner hin müsste
    writeFileSync(join(dir, 'zu'), ''); const shut = { ...ctx, libDir: join(dir, 'zu') }
    ok((await ask('GET', '/jlc/parts?codes=C25804', '', shut)).body.data.componentPageInfo.total === 1, 'Ordner nicht beschreibbar: Die Online-Angaben kommen trotzdem an')
    await ask('GET', '/search?q=' + encodeURIComponent('Widerstand 10k')); ok(/"keyword":"resistor 10k"/.test(sent), 'Katalogsuche mit deutschem Wort')
    const save = async (name: string) => (await ask('POST', '/user/save', JSON.stringify({ kind: 'fp', spec: { name } }))).status
    ok(await save('Lüfterklemme') === 200 && await save('Klemme 3,5mm') === 200 && await save('SOIC-8 (breit)') === 200 && existsSync(join(dir, 'eigene', 'footprints', 'Lüfterklemme.json')), 'Namen mit Umlaut und Komma')
    ok((await Promise.all(['a/b', '..\\x', '.x', 'a:b', 'a*', '', 'X'.repeat(61)].map(save))).every(s => s === 400), 'Pfade und verbotene Zeichen bleiben draußen')
    ok(await save('soic8') === 200 && (await ask('POST', '/user/save', JSON.stringify({ kind: 'fp', from: 'soic8', spec: { name: 'SOIC8' } }))).status === 200 && (await ask('GET', '/user/list')).body.footprints.filter((f: { name: string }) => /soic8/i.test(f.name)).map((f: { name: string }) => f.name).join() === 'SOIC8', 'nur die Schreibweise geändert: ein Bauteil, neuer Name')
  } finally { globalThis.fetch = real; rmSync(dir, { recursive: true, force: true }) }
}

console.log('Feldnamen')
ok(['LCSC', 'LCSC Part', 'LCSC Part #', 'LCSC Part Number', 'LCSC#', 'LCSC_PN', 'LCSC PN', 'LCSC_Part', 'LCSC_Part_Number', 'LCSC Part No.', 'JLCPCB Part #', 'JLCPCB_Part', 'JLC_PN', 'LCSC-Nr.', 'LCSC-Nummer', 'LCSC Teilenummer'].every(k => lcscOf({ [k]: 'c123' }) === 'C123'), 'LCSC-Nummer in den üblichen Schreibweisen')
ok(['MPN', 'MFPN', 'Manufacturer Part Number', 'Manufacturer_Part_Number', 'Manufacturer_PN', 'Mfr. Part #', 'Mfr Part', 'Mfg Part No', 'Herstellernummer', 'Hersteller-Teilenr.', 'Hersteller-Teilenummer'].every(k => mpnOf({ [k]: 'X1' }) === 'X1'), 'Hersteller-Teilenummer ebenso')
ok(['JLCPCB Part Class', 'LCSC Price', 'LCSC Part Name', 'LCSC Stock', 'JLC Rotation', 'Part'].every(k => !LCSC_KEY.test(k)) && ['Manufacturer', 'Hersteller', 'Mfr', 'Manufacturer Part Name', 'Mfr Date'].every(k => !MPN_KEY.test(k)) && MAN_KEY.test('Hersteller'), 'ähnliche Felder sind etwas anderes')
ok(JSON.stringify(setLcsc({ LCSC_PN: 'C1', Farbe: 'rot' }, 'c2')) === '{"Farbe":"rot","LCSC":"C2"}', 'beim Setzen bleibt keine zweite Nummer stehen')

console.log('Stückliste')
{
  const part = (ref: string, value: string, props: Record<string, string> = {}): Footprint => ({ ...genFootprint({ ...defaultFpSpec('chip'), name: 'R_0603' }), ref, value, props })
  const board = (...f: Footprint[]): Board => ({ ...emptyBoard('t'), footprints: f }), show = (b: Board) => bomLines(b).map(l => `${l.value}:${l.refs.join('+')}`).join(' ')
  const num = { LCSC: 'C25804' }, same = board(part('R1', '10k', num), part('R2', '10K', num), part('R3', '10 kΩ', num), part('R4', '10k 1%', num))
  ok(show(same) === '10k 1%:R1+R2+R3+R4' && positionCount(partRows(same)) === 1, 'gleiche Nummer, andere Schreibweise: eine Position mit der genauesten Angabe')
  ok(show(board(part('R1', '10k'), part('R2', '10 kΩ'), part('R3', '10k 0,1%'))) === '10k:R1+R2 10k 0,1%:R3', 'ohne Nummer ebenso; 0,1 % ist ein anderes Teil')
  ok(show(board(part('C1', '100n', num), part('C2', '100nF 50V', num), part('C3', '100n 16V', num))) === '100nF 50V:C1+C2 100n 16V:C3', 'fehlende Spannung stört bei gleicher Nummer nicht, eine andere schon')
  const bad = board(part('R1', '10k', num), part('R2', '4k7', num), part('C1', '10n', { LCSC: 'C1' }), part('U1', 'AMS1117', { LCSC: 'C2' }), part('U2', 'AMS1117-3.3', { LCSC: 'C2' })), c = numberConflicts(bomLines(bad))
  ok(bomLines(bad).length === 5 && c.length === 1 && c[0].lcsc === 'C25804', 'eine Nummer mit zwei Werten: getrennt und als Widerspruch benannt')
  ok([{}, num].every(p => bomLines(board(part('R1', '10k', p), part('R2', '10k linear', p), part('R3', '10K LINEAR', p))).length === 2), 'freier Text hinter dem Wert kann ein anderes Teil meinen: eigene Zeile')
  ok(show(board(part('R1', '1M', num), part('R2', '1m', num))) === '1M:R1 1m:R2', '1 MΩ und 1 mΩ kommen nie zusammen')
  ok(bomLines(board(part('R1', '10k', { MPN: 'A-1' }), part('R2', '10k', { MFPN: 'B-2' }))).length === 2, 'zwei Herstellernummern bleiben zwei Zeilen')
  ok(show(board(part('J1', 'Motor', num), part('J2', 'Akku', num))) === 'Motor / Akku:J1+J2' && show(board(part('J1', 'Motor'), part('J2', 'Akku'))) === 'Motor:J1 Akku:J2', 'Stecker mit eigener Beschriftung: mit Nummer eine Zeile mit beiden Namen, ohne Nummer zwei')
  const ds = (mpn: string) => ({ [mpn]: { mpn } as DsEntry })
  ok(['MPN', 'Manufacturer Part Number', 'Mfr. Part #', 'MFPN'].every(k => datasheetFor({ datasheets: ds('TPS54360') }, part('U1', 'Regler', { [k]: 'TPS54360BDDAR' }))), 'das Datenblatt findet sein Bauteil über jedes dieser Felder')
}
console.log('Datenblatt-Zuordnung')
ok(samePart('AMS1117', 'AMS1117-3.3') && samePart('AMS1117-5.0', 'AMS1117') && samePart('AP2112K', 'AP2112K-3.3') && samePart('TPS54360', 'TPS54360BDDAR'), 'Ausgangsspannung hinter dem Bindestrich gehört zum Typ')
ok(!samePart('AMS1117-3.3', 'AMS1117-5.0') && !samePart('LM317', 'LM3171') && !samePart('TPS5436', 'TPS54360') && !samePart('CC1101', 'CC1101-2500'), 'verschiedene Spannungen und längere Nummern bleiben verschieden')

console.log('Wert in der Zeichnung')
{
  const v = (ref: string, value: string) => partInfo({ ref, value, props: {} }, undefined).value
  ok(['1M 500V', '10k ?', '10k 温度', '10k 0,1% 25ppm', '10k NTC B3950'].every(x => v('R1', x) === x), 'nicht verstandener oder nicht wieder gezeigter Text bleibt im Wortlaut')
  ok(v('R1', '10k') === '10 kΩ' && v('R1', '4k7 1% 0603') === '4,7 kΩ' && v('C1', '100n 50V X7R') === '100 nF', 'Verstandenes wird weiter einheitlich geschrieben')
}

void cache().catch(e => ok(false, 'Zwischenspeicher: ' + (e as Error).stack)).then(() => { console.log(failed ? `\n${failed} FEHLER` : '\nBibliothek und Stückliste: alles in Ordnung'); process.exit(failed ? 1 : 0) })
