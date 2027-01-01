// Gelesene Datenblattwerte in den Rechnungen: Rangfolge, Messbedingung, Abweichung, Herkunft, Fragen und Gleichlauf mit Hintergrund-Threads.
// Alle Typen und Zahlen sind frei erfunden.   npx tsx tests/datenblattRechnung.ts
import { mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { questions } from '../src/core/calc/basis'
import { drawAmps } from '../src/core/current/loadPath'
import { forgetSheets, knownSheets, learnSheets, takeSheets, type SheetFacts } from '../src/core/datasheet/facts'
import { withSheet } from '../src/core/datasheet/feed'
import { ledCurrent } from '../src/core/datasheet/ledSheet'
import { BoardMemo } from '../src/core/memo'
import type { Page } from '../src/core/datasheet/text'
import type { DsValue, Quantity, Unit } from '../src/core/datasheet/values'
import { QUANTITIES } from '../src/core/datasheet/values'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board } from '../src/core/model'
import { classify } from '../src/core/packages'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { findSeed } from '../src/core/parts/db'
import { libKey, resolvePart, type PartLibrary } from '../src/core/parts/resolve'
import { gateCharge } from '../src/core/parts/stageParts'
import { valueCoverage } from '../src/core/quality/coverage'
import { deratingChecks } from '../src/core/review/derating'
import { designReview } from '../src/core/review/review'
import { netVoltages, padRoles } from '../src/core/review/voltages'
import { autoPowers, unproven } from '../src/core/thermal/autoPower'
import { lossOf } from '../src/core/thermal/partPower'
import { learnBoardSheets, sheetTurn } from '../src/mcp/sheetFeed'
import { SheetStore } from '../src/net/sheetStore'
import { feed, type PartData } from '../src/renderer/src/partData'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 0.02) => a !== undefined && Math.abs(a - b) <= tol * Math.abs(b)
type V = [q: Quantity, min: number | undefined, typ: number | undefined, max: number | undefined, at?: Record<string, number>, cond?: string]
let n = 0
const blatt = (mpn: string, values: V[], x: Partial<SheetFacts['match']> = {}): SheetFacts => ({
  key: mpn.toUpperCase().replace(/[^A-Z0-9]/g, ''), mpn, sha: 'a'.repeat(64), source: 'hersteller', at: `2026-12-31T00:00:${String(n++).padStart(2, '0')}Z`, match: { level: 'genau', found: mpn, page: 1, ...x },
  values: values.map(([q, min, typ, max, at, cond]): DsValue => ({ q, unit: QUANTITIES[q].unit as Unit, name: q, ...(min !== undefined ? { min } : {}), ...(typ !== undefined ? { typ } : {}), ...(max !== undefined ? { max } : {}), ...(at ? { at } : {}), ...(cond ? { cond } : {}), page: 4, quote: `${q === 'vin' ? 'VDD' : q} ${max ?? typ ?? min}`, conf: 'hoch', sec: 'elec' }))
})
const only = (...l: SheetFacts[]) => { forgetSheets(); learnSheets(l) }
const volt = (b: Board, l: Record<string, number>) => Object.entries(l).reduce((s, [net, volts]) => setNetVoltageTool(s, { net, volts }).board, b)
const SOT = 'Package_TO_SOT_SMD:SOT-23', TO = 'Package_TO_SOT_THT:TO-220-3_Vertical', SO8 = 'Package_SO:SOIC-8', R6 = 'Resistor_SMD:R_0603_1608Metric', J: P = ['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND']
const part = (b: Board, ref: string, lib: PartLibrary = {}) => { const f = b.footprints.find(f => f.ref === ref)!; return resolvePart(f, classify(f), lib) }
const power = (b: Board, ref: string, lib: PartLibrary = {}) => autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])), lib, loss: lossOf(b) }).find(x => x.ref === ref)!
const check = (b: Board, rule: string, ref: string, lib?: PartLibrary) => deratingChecks(b, { lib }).find(x => x.rule === rule && x.ref === ref)

console.log('Rangfolge und Herkunft')
{
  const b = schaltung([J, ['Q1', 'ZXN4711', SOT, '1/G:G 2/S:GND 3/D:+12V']])
  forgetSheets(); ok(part(b, 'Q1').data === undefined && check(b, 'derate-vds', 'Q1')?.state === 'unknown', 'ohne Blatt: Grenze nicht bekannt')
  only(blatt('ZXN4711', [['vds', undefined, undefined, 30], ['tj_max', undefined, undefined, 150], ['rds_on', undefined, 0.02, 0.03, { vgs: 10 }], ['rds_on', undefined, 0.03, 0.05, { vgs: 4.5 }]]))
  const v = check(b, 'derate-vds', 'Q1'); ok(v?.state === 'ok' && v.limit === 30 && /Datenblatt ZXN4711, S\. 4, automatisch gelesen/.test(v.source), `mit Blatt geprüft, Seite genannt: ${v?.source.slice(0, 70)}`)
  const own: PartLibrary = { [libKey('ZXN4711')]: { vdsMax: 20 } }, w = check(b, 'derate-vds', 'Q1', own); ok(w?.limit === 20 && /eigene Bauteilbibliothek/.test(w.source), 'die Eingabe des Nutzers geht vor')
  learnCatalog([{ code: 'C990001', category: 'MOSFETs', descr: 'N-channel 28V 5A 1V 30mΩ@4.5V' }]); const c = { ...b, footprints: b.footprints.map(f => f.ref === 'Q1' ? { ...f, props: { LCSC: 'C990001' } } : f) }
  ok(check(c, 'derate-vds', 'Q1')?.limit === 30 && c.footprints[1] && check(c, 'derate-current', 'Q1')?.limit === 5, 'Datenblatt vor Katalog, der Katalog füllt nur Lücken'); forgetCatalog()
  only({ ...blatt('ZXN4711', [['vds', undefined, undefined, 30]]), match: { level: 'familie', found: 'ZXN', page: 1, open: 'X' } }); ok(check(b, 'derate-vds', 'Q1')?.state === 'unknown', 'unsichere Zuordnung: kein Wert')
}
console.log('Grenzwert, typischer Wert und Bedingung')
{
  const b = schaltung([J, ['Q1', 'ZXN4711', SOT, '1/G:G 2/S:GND 3/D:+12V']])
  only(blatt('ZXN4711', [['vds', undefined, 30, undefined], ['rds_on', undefined, 0.02, undefined, { vgs: 10 }]])); const d = part(b, 'Q1').data
  ok(d?.vdsMax === undefined && d?.rdsOn === undefined, 'nur typische Werte: weder Grenze noch Rechenwert')
  const F = blatt('ZXN4711', [['vds', undefined, undefined, 30], ['tj_max', undefined, undefined, 150], ['rth_ja', undefined, undefined, 100], ['id', undefined, undefined, 5, { ta: 25 }], ['rds_on', undefined, undefined, 0.03, { vgs: 10 }], ['rds_on', undefined, undefined, 0.05, { vgs: 4.5 }], ['rds_on', undefined, undefined, 0.09, { vgs: 2.5 }], ['rds_on', undefined, undefined, 0.07, { vgs: 10, tj: 125 }]])
  only(F); ok(part(b, 'Q1').data?.rdsOn === 90, 'Gate-Spannung nicht bekannt: die ungünstigste Zeile')
  // MCP1402: bekannter Gate-Treiber. Ohne einen solchen Beleg gilt der Transistor nicht als geschaltet, und keine Zeile wird übernommen
  const s = (vcc: string, val = 'MCP1402T') => schaltung([['J1', 'Klemme', 'TerminalBlock', `1:+24V 2:GND 3:${vcc}`], ['J2', 'Klemme', 'TerminalBlock', '1:LAST 2:+24V'], ['Q1', 'ZXN4711', SOT, '1/G:G 2/S:GND 3/D:LAST'], ['U1', val, SO8, `1/VCC:${vcc} 2/GND:GND 3/OUT:X`], ['R1', '10', R6, '1:X 2:G']], { LAST: 1 })
  const a = power(s('+5V'), 'Q1'), h = power(s('+12V'), 'Q1'); ok(/\b50 mΩ/.test(a.note) && /\b30 mΩ/.test(h.note), `5 V am Gate: Zeile bei 4,5 V; 12 V: Zeile bei 10 V (${a.note.slice(0, 60)} / ${h.note.slice(0, 60)})`)
  const low = power(s('+1V8'), 'Q1'); ok(unproven(low) && /^mindestens/.test(low.note) && low.basis?.limits?.some(t => /liegt unter der kleinsten/.test(t)), `unter allen Zeilen: nur Untergrenze, gesagt und nicht geprüft (${low.note.slice(0, 60)})`)
  ok(unproven(power(s('+5V', 'ZXDRV1'), 'Q1')), 'unbekannter Baustein am Gate: bleibt ungeprüft')
  // Strom bei 25 °C Gehäuse ist nur mit einer Wärmerechnung ein Nachweis
  const t = schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND'], ['J2', 'Klemme', 'TerminalBlock', '1:LAST 2:+12V'], ['Q1', 'ZXN4712', TO, '1/G:G 2/D:LAST 3/S:GND']], { LAST: 20 })
  only(blatt('ZXN4712', [['vds', undefined, undefined, 60], ['id', undefined, undefined, 90, { tc: 25 }], ['id', undefined, undefined, 12, { ta: 25 }]])); const i = check(t, 'derate-current', 'Q1'); ok(i?.state === 'unknown' && /Gehäuse/.test(i.missing ?? ''), `20 A gegen 90 A am kalten Gehäuse: nicht „in Ordnung“ (${i?.state}, ${i?.missing})`)
  const k = { ...t, rules: { ...t.rules!, netCurrent: { LAST: 5 } } }; ok(check(k, 'derate-current', 'Q1')?.state === 'ok', '5 A trägt er auch frei stehend')
  only(blatt('ZXN4711', [['pd', undefined, undefined, 90, { tc: 25 }], ['rth_ja', undefined, undefined, 40, undefined, 't ≤ 10 s'], ['tj_max', undefined, undefined, 150]])); const p = part(b, 'Q1').data; ok(p?.ptot === undefined && p?.rthJA === undefined, 'Verlustleistung am kalten Gehäuse und Kurzzeitwert gelten nicht')
}
console.log('Starke Abweichung')
{
  const b = schaltung([J, ['Q1', 'AO3400A', SOT, '1/G:G 2/S:GND 3/D:+12V']]), f = b.footprints[1], seed = findSeed('AO3400A')!
  only(blatt('AO3400A', [['vds', undefined, undefined, 60], ['rth_ja', undefined, undefined, 125]])); const d = withSheet(f, seed)!
  ok(d.vdsMax === seed.vdsMax && d.clash?.[0].used === 'other' && d.rthJA === 125, 'doppelte Sperrspannung im Blatt: der kleinere Wert gilt weiter')
  const h = designReview(b).find(x => x.rule === 'sheet-clash'); ok(h?.severity === 'info' && /60 V/.test(h.detail) && /30 V/.test(h.detail) && /S\. 4/.test(h.detail), `als Hinweis genannt: ${h?.detail.slice(0, 120)}`)
  only(blatt('AO3400A', [['vds', undefined, undefined, 20]])); const e = withSheet(f, seed)!; ok(e.vdsMax === 20 && e.clash?.[0].used === 'sheet', 'strengerer Wert im Blatt gilt')
  only(blatt('AO3400A', [['vds', undefined, undefined, 30]])); ok(!designReview(b).some(x => x.rule === 'sheet-clash'), 'gleicher Wert: kein Hinweis')
}
console.log('Diode, Regler, Baustein')
{
  const D = (a: number) => schaltung([J, ['D1', 'ZXD55', 'Diode_SMD:D_SMA', '1/K:VO 2/A:+12V'], ['J2', 'Klemme', 'TerminalBlock', '1:VO 2:GND']], { '+12V': a, VO: a })
  only(blatt('ZXD55', [['vrrm', undefined, undefined, 40], ['if_av', undefined, undefined, 3], ['vf', undefined, 0.3, 0.4, { if: 1 }], ['vf', undefined, 0.45, 0.55, { if: 3 }]]))
  const a = power(D(0.9), 'D1'), c = power(D(2.5), 'D1'); ok(near(a.w, 0.4 * 0.9) && near(c.w, 0.55 * 2.5), `Flussspannung aus der Zeile mit gleichem oder größerem Strom: ${a.w}, ${c.w}`); ok(check(D(0.9), 'derate-vrrm', 'D1')?.limit === 40, 'Sperrspannung geprüft')
  only(blatt('ZXD55', [['vrrm', undefined, undefined, 40], ['if_av', undefined, undefined, 3], ['vf', undefined, 0.3, 0.4, { if: 0.1 }]])); ok(part(D(1), 'D1').data?.vf === undefined, 'nur bei 0,1 A gemessen: sagt über 3 A nichts')
  const L = (amps: number) => schaltung([J, ['U1', 'ZXL33-3.3', 'Regler_Linear:SOT-23', '1/GND:GND 2/VOUT:+3V3 3/VIN:+12V'], ['J2', 'Klemme', 'TerminalBlock', '1:+3V3 2:GND']], { '+3V3': amps })
  forgetSheets(); ok(questions([power(L(0.05), 'U1').basis]).some(q => /Ruhestrom/.test(q.name)) || power(L(0.05), 'U1').basis!.inputs!.some(i => /Ruhestrom/.test(i.name) && i.trust === 'fehlt'), 'Regler ohne Blatt: Ruhestrom fehlt')
  only(blatt('ZXL33-3.3', [['vin', 4, undefined, 15], ['iout', 0, undefined, 0.3], ['iq', undefined, 1, 2, { iout: 0.3 }].map(x => typeof x === 'number' ? x / 1000 : x) as V, ['tj_max', undefined, undefined, 125]]))
  const l = power(L(0.05), 'U1'), q = l.basis!.inputs!.find(i => /Ruhestrom/.test(i.name)); ok(q?.trust === 'datenblatt' && !q.ask && near(l.basis!.hi, 1.05 * 12 * 0.05 - 3.3 * 0.05 + 1.05 * 12 * 0.002, 0.03), `mit Blatt: ${q?.value}, ${q?.source}`)
  ok(check(L(0.05), 'derate-vin', 'U1')?.limit === 15 && check(L(0.4), 'derate-regulator', 'U1')?.state === 'error', 'Eingangsspannung und Ausgangsstrom geprüft')
  only(blatt('ZXL33-3.3', [['iq', undefined, 0.00001, 0.00002, { iout: 0 }]])); ok(power(L(0.05), 'U1').basis!.hi! > 12 * 0.011, 'Ruhestrom ohne Last: keine Obergrenze unter Last')
  const U = (v: string) => schaltung([['J1', 'Klemme', 'TerminalBlock', `1:${v} 2:GND`], ['U1', 'ZXS900', SO8, `1/VDD:${v} 2/GND:GND 3/SDA:SDA`]]); forgetSheets(); ok(valueCoverage(U('+3V3')).unknown.includes('U1'), 'Baustein ohne Blatt: keine Grenze bekannt')
  only(blatt('ZXS900', [['vin', 1.7, undefined, 3.6]])); ok(!valueCoverage(U('+3V3')).unknown.length && check(U('+3V3'), 'derate-supply', 'U1')?.state === 'ok' && check(U('+5V'), 'derate-supply', 'U1')?.state === 'error', 'mit Blatt: 3,3 V in Ordnung, 5 V Fehler')
  only({ ...blatt('ZXS900', []), values: [{ ...blatt('ZXS900', [['vin', 0, undefined, 5.5]]).values[0], name: 'Input voltage', quote: 'VI Input voltage 0 5.5 V' }] }); ok(!check(U('+5V'), 'derate-supply', 'U1'), 'Spannung an den Signaleingängen ist nicht die Versorgung')
  const two = schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+5V 2:GND 3:+24V'], ['U1', 'ZXS900', SO8, '1/VDD:+5V 2/GND:GND 3/VM:+24V']]); ok(!check(two, 'derate-supply', 'U1') || check(two, 'derate-supply', 'U1')!.state === 'unknown', 'zwei Versorgungen: Welche gemeint ist, bleibt offen')
}
console.log('Referenz, Gate-Ladung, LED')
{
  const F = schaltung([J, ['U1', 'ZXB202', 'Package_TO_SOT_SMD:SOT-23-6', '1/GND:GND 2/SW:SW 3/VIN:+12V 4/FB:FB 5/EN:+12V 6/BOOT:BST'], ['L1', '10uH', 'Inductor_SMD:L_5x5', '1:SW 2:VOUT_A'], ['R1', '100k', R6, '1:VOUT_A 2:FB'], ['R2', '20k', R6, '1:FB 2:GND'], ['C1', '22uF', 'Capacitor_SMD:C_1206', '1:VOUT_A 2:GND']])
  const vo = () => netVoltages(F).get(F.nets.indexOf('VOUT_A'))?.v; forgetSheets(); ok(vo() === undefined, 'Regler mit unbekannter Referenz: Ausgang offen')
  only(blatt('ZXB202', [['vref', 0.98, 1, 1.02]])); ok(near(vo(), 6), `Referenz aus dem Blatt und Teiler: ${vo()} V`)
  const q = schaltung([['Q1', 'ZXN4713', TO, '1/G:G 2/D:D 3/S:GND']]).footprints[0]; only(blatt('ZXN4713', [['qg', undefined, 40e-9, 55e-9, { id: 50 }, 'VGS=0to10V'], ['ciss', undefined, 2e-9, undefined]])); const g = gateCharge(q); ok(g?.qg === 55e-9 && g.at === 10 && /Datenblatt/.test(g.src), `Gate-Ladung höchstens 55 nC bei 10 V: ${g?.src}`)
  only(blatt('ZXN4713', [['qg', undefined, 40e-9, 55e-9, { id: 50 }]])); ok(!gateCharge(q), 'ohne Gate-Spannung der Messung: nicht zu gebrauchen')
  const W = schaltung([['J1', 'Klemme', 'TerminalBlock', '1:+5V 2:GND'], ['LED1', 'WS2812X9', 'LED_SMD:LED_WS2812B', '1/VDD:+5V 2/DOUT:X 3/VSS:GND 4/DIN:DI']]), led = W.footprints[1], a = () => drawAmps(W, led, padRoles(W, led), led.pads[0], false)
  forgetSheets(); ok(a() > 1, 'LED ohne Blatt: zählt wie bisher als Last ohne Grenze'); only(blatt('WS2812X9', [['iled', 0.01, 0.012, 0.0145]])); ok(near(a(), 3 * 0.0145 + 0.0015), `mit Blatt höchstens ${(1000 * a()).toFixed(1)} mA je LED`)
}
console.log('Gleicher Stand überall')
{
  const b = schaltung([J, ['Q1', 'ZXN4711', SOT, '1/G:G 2/S:GND 3/D:+12V']]), A = blatt('ZXN4711', [['vds', undefined, undefined, 30]]), B = blatt('ZXN4712', [['vds', undefined, undefined, 60]])
  only(A, B); const l = structuredClone(knownSheets()); forgetSheets(); takeSheets(l); ok(knownSheets().length === 2 && check(b, 'derate-vds', 'Q1')?.limit === 30, 'Hintergrund-Thread bekommt dieselben Blätter')
  takeSheets([B]); ok(check(b, 'derate-vds', 'Q1')?.state === 'unknown', 'dort entfernt, wo es das Blatt nicht mehr gibt'); forgetSheets()
  const v = volt(b, {}), one = JSON.stringify(deratingChecks(v)); only(A); deratingChecks(v); forgetSheets(); ok(JSON.stringify(deratingChecks(v)) === one, 'ohne Blätter wieder genau das alte Ergebnis')
}
{
  // KI-Werkzeuge lesen denselben Speicher wie das Fenster, je Aufruf höchstens einmal
  const dir = mkdtempSync(join(tmpdir(), 'blatt-')), before = process.env.BOARDLAB_HOME; process.env.BOARDLAB_HOME = dir
  const b = schaltung([J, ['Q1', 'ZXN4711', SOT, '1/G:G 2/S:GND 3/D:+12V']]), st = new SheetStore(), F = blatt('ZXN4711', [['vds', undefined, undefined, 30]]), put = (at: string, vds: number) => st.put({ v: 1, key: 'ZXN4711', mpn: 'ZXN4711', state: 'da', at, sha: F.sha, source: 'hersteller', match: F.match, reader: 5, values: [{ ...F.values[0], max: vds }] })
  put('2026-12-31T01:00:00Z', 30); sheetTurn(); learnBoardSheets(b); ok(check(b, 'derate-vds', 'Q1')?.limit === 30, 'KI-Werkzeug rechnet mit dem gespeicherten Blatt')
  put('2026-12-31T01:00:02Z', 20); utimesSync(join(dir, 'datenblaetter', 'teile', 'ZXN4711.json'), 1e9, 1e9); learnBoardSheets({ ...b, footprints: [...b.footprints] }); ok(check(b, 'derate-vds', 'Q1')?.limit === 30, 'ein neues Blatt mitten im Aufruf ändert die laufende Rechnung nicht')
  sheetTurn(); learnBoardSheets(b); ok(check(b, 'derate-vds', 'Q1')?.limit === 20, 'der nächste Aufruf rechnet damit')
  st.put({ v: 1, key: 'ZXN4711', mpn: 'ZXN4711', state: 'fehlt', at: '2026-12-31T01:00:04Z' }); sheetTurn(); learnBoardSheets(b); ok(check(b, 'derate-vds', 'Q1')?.state === 'unknown', 'entferntes Blatt gilt nicht weiter')
  if (before === undefined) delete process.env.BOARDLAB_HOME; else process.env.BOARDLAB_HOME = before
  rmSync(dir, { recursive: true, force: true })
  // Hintergrund-Thread: Bauteildaten kommen vor dem Auftrag, aber nur, wenn sie neu sind
  const seen: unknown[] = [], w = { postMessage: (m: unknown) => { seen.push(m) } }; only(F); feed(w); feed(w); learnSheets([blatt('ZXN4712', [['vds', undefined, undefined, 60]])]); feed(w)
  ok(seen.length === 2 && (seen[1] as PartData).partData.sheets.length === 2, 'Thread bekommt den Stand einmal, nach einem neuen Blatt noch einmal'); forgetSheets()
  const memo = new BoardMemo<number>(), k = {} as Board; memo.set(k, 1); const had = memo.get(k); learnSheets([F]); ok(had === 1 && memo.get(k) === undefined, 'Gemerktes verfällt mit einem neuen Blatt'); forgetSheets()
}
console.log('Farbstrom adressierbarer LEDs')
{
  const pg = (...l: string[]) => [{ page: 3, lines: l.map(text => ({ text })) }] as unknown as Page[]
  const a = ledCurrent(pg('R/G/B output drive current', 'IOL 9.5 11 13 mA'), 'WS2812X9'); ok(a?.q === 'iled' && near(a.typ, 0.011), `Zeile mit dem Ausgangsstrom gelesen: ${a?.typ}, ${a?.max}`)
  const m = ledCurrent(pg('Red 620-625 nm 400-700 mcd 11 mA', 'Green 520-525 nm 1100-1400 mcd 11 mA'), 'WS2812X9'); ok(near(m?.typ, 0.011) && m?.page === 3, 'Messstrom der Helligkeit gelesen')
  ok(!ledCurrent(pg('Red 620-625 nm 400-700 mcd 11 mA', 'Green 520-525 nm 1100-1400 mcd 18 mA'), 'WS2812X9'), 'widersprüchliche Angaben: kein Wert'); ok(!ledCurrent(pg('Red 620-625 nm 400-700 mcd 11 mA'), 'ZXN4711'), 'andere Bauteile: kein Wert')
}
console.log(failed ? `${failed} FEHLER` : 'alles in Ordnung'); process.exit(failed ? 1 : 0)
