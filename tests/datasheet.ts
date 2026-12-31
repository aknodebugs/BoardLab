// Datenblätter: PDF lesen (Mini-PDF aus Code, dazu optional echte Datenblätter vom Rechner), Erkennung mit Seite und Zitat,
// Suche, Speichern/Laden im Projekt, alte Projekte, Grenzwert-Prüfung, Referenzspannung in der Checkliste, Markdown, MCP.
//   npx tsx tests/datasheet.ts
//   BOARDLAB_DATASHEET_DIR=<ordner>   echte Datenblätter (*.pdf) zusätzlich einlesen und die Erkennung berichten (Standard: Downloads\Elektronik & PCB)
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { miniPdf, row, type PageSpec } from './fixtures/minipdf'
import { readPdfBytes, readPdfFile } from '../src/core/datasheet/pdfNode'
import { extractDatasheet } from '../src/core/datasheet/extract'
import { buildIndex, norm, search } from '../src/core/datasheet/search'
import { pageTexts } from '../src/core/datasheet/pdf'
import { datasheetFor, makeEntry, sanitizeDatasheets, withDatasheet, withoutDatasheet, samePart, MAX_ENTRY_BYTES } from '../src/core/datasheet/store'
import { datasheetFindings, datasheetVref } from '../src/core/datasheet/limits'
import { datasheetMarkdown } from '../src/core/datasheet/markdown'
import { numTok, toBase } from '../src/core/datasheet/units'
import { loadProject, saveProject } from '../src/core/edit/project'
import { designReview } from '../src/core/review/review'
import { netVoltages } from '../src/core/review/voltages'
import { bringupChecklist } from '../src/core/bringup/checklist'
import { classify } from '../src/core/packages'
import { rulesOf } from '../src/core/rules'
import type { Board, Footprint, Pad } from '../src/core/model'
import type { LibSymbol } from '../src/core/library/kicadLib'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 1e-6) => a !== undefined && Math.abs(a - b) <= tol

// ---------------------------------------------------------------- Mini-Datenblatt „TPS54360“ (Werte erfunden, nur für den Test)
const T = (x: number, y: number, s: string, size = 9) => ({ x, y, s, size })
function sheet(vfb: string[] = ['0.795', '0.8', '0.805']): PageSpec[] {
  const p1: PageSpec = [
    T(60, 740, 'TPS54360 Testdatenblatt', 18), T(60, 715, 'Synthetisches Datenblatt fuer BoardLab-Tests, keine echten Herstellerwerte', 10),
    T(60, 690, 'Wide input voltage range from 4.5 V to 60 V, low quiescent current, 500 kHz switching frequency.'),
    T(60, 676, 'The feedback voltage is trimmed. Rueckkopplung ueber Spannungsteiler.')
  ]
  const p2: PageSpec = [
    T(60, 740, '5 Pin Configuration and Functions', 13), T(60, 716, 'Table 5-1. Pin Functions', 11),
    ...row(695, [[60, 'NAME'], [130, 'NO.'], [175, 'TYPE'], [230, 'DESCRIPTION']]),
    ...row(680, [[60, 'BOOT'], [135, '1'], [178, 'O'], [230, 'Bootstrap capacitor for the high-side driver']]),
    ...row(668, [[60, 'VIN'], [135, '2'], [178, 'P'], [230, 'Input supply voltage, 4.5 V to 60 V']]),
    ...row(656, [[60, 'EN'], [135, '3'], [178, 'I'], [230, 'Enable pin, float to enable']]),
    ...row(644, [[60, 'FB'], [135, '4'], [178, 'I'], [230, 'Feedback pin, connect the divider here']]),
    ...row(632, [[60, 'GND'], [135, '5'], [178, 'G'], [230, 'Ground']]),
    ...row(620, [[60, 'SW'], [135, '6'], [178, 'O'], [230, 'Switch node']])
  ]
  const p3: PageSpec = [
    T(60, 740, '6.1 Absolute Maximum Ratings', 13), T(60, 724, 'over operating free-air temperature range (unless otherwise noted)'),
    ...row(705, [[340, 'MIN'], [400, 'MAX'], [460, 'UNIT']]),
    ...row(690, [[60, 'VIN to GND'], [338, '-0.3'], [400, '65'], [460, 'V']]),
    ...row(678, [[60, 'EN to GND'], [338, '-0.3'], [400, '8.4'], [460, 'V']]),
    ...row(666, [[60, 'SW to GND'], [338, '-0.6'], [400, '65'], [460, 'V']]),
    ...row(654, [[60, 'BOOT to SW'], [350, '-0.3'], [400, '8'], [460, 'V']]),
    ...row(642, [[60, 'Operating junction temperature, TJ'], [338, '-40'], [400, '150'], [460, '\xB0C']]),
    ...row(630, [[60, 'Storage temperature, Tstg'], [338, '-65'], [400, '150'], [460, '\xB0C']]),
    T(60, 600, '6.2 ESD Ratings', 13),
    ...row(585, [[60, 'V(ESD) Human-body model (HBM)'], [400, '2000'], [460, 'V']])
  ]
  const p4: PageSpec = [
    T(60, 740, '6.3 Recommended Operating Conditions', 13),
    ...row(720, [[340, 'MIN'], [400, 'MAX'], [460, 'UNIT']]),
    ...row(705, [[60, 'VIN Input voltage'], [345, '4.5'], [400, '60'], [460, 'V']]),
    ...row(693, [[60, 'TJ Operating junction temperature'], [338, '-40'], [400, '125'], [460, '\xB0C']]),
    T(60, 660, '6.5 Electrical Characteristics', 13), T(60, 645, 'VIN = 12 V, TJ = -40 to 150 C (unless otherwise noted)'),
    ...row(628, [[60, 'PARAMETER'], [200, 'TEST CONDITIONS'], [340, 'MIN'], [385, 'TYP'], [430, 'MAX'], [480, 'UNIT']]),
    ...row(612, [[60, 'IQ Quiescent supply current'], [200, 'VEN = 2 V'], [388, '2.25'], [432, '4'], [480, '\xB5A']]),
    ...row(600, [[60, 'VFB Feedback voltage'], [200, 'VIN = 12 V, TJ = 25 C'], [340, vfb[0]], [388, vfb[1]], [432, vfb[2]], [480, 'V']]),
    ...row(588, [[60, 'IFB Feedback input bias current'], [200, 'VFB = 0.8 V'], [388, '0.1'], [432, '0.2'], [480, '\xB5A']]),
    ...row(576, [[60, 'fSW Switching frequency'], [200, 'RT = 100 k'], [340, '460'], [388, '500'], [432, '540'], [480, 'kHz']])
  ]
  return [p1, p2, p3, p4]
}
const pdfOf = (pages: PageSpec[]) => readPdfBytes(miniPdf(pages))

// ---------------------------------------------------------------- Zahlen und Einheiten
{
  ok(numTok('–0.3')?.v === -0.3 && numTok('±40')?.pm === true && numTok('70V')?.unit === 'V' && numTok('10μA')?.unit === 'µA', 'Zahlen: Minuszeichen, ±, Einheit am Wort, μ → µ')
  ok(numTok('-55~+150')?.to === 150 && numTok('-55-150')?.v === -55 && numTok('1,000')?.v === 1000 && numTok('0,8')?.v === 0.8, 'Zahlen: Bereiche, Tausenderpunkt, Dezimalkomma')
  ok(numTok('2N7000') === null && numTok('VGS=0') === null && numTok('LM324') === null && numTok('abc') === null, 'Bezeichnungen wie 2N7000 sind keine Zahlen')
}

// ---------------------------------------------------------------- Erkennung am Mini-Datenblatt
const pdf = await pdfOf(sheet())
const ex = extractDatasheet(pdf)
{
  ok(pdf.numPages === 4 && pdf.pages.length === 4 && /^[0-9a-f]{64}$/.test(pdf.sha), `PDF gelesen: 4 Seiten, SHA-256 ${pdf.sha.slice(0, 12)}…`)
  ok(ex.part?.text === 'TPS54360' && ex.part.page === 1, `Teilenummer aus dem Titel: ${ex.part?.text}`)
  const vin = ex.abs.find(r => r.name === 'VIN to GND')
  ok(!!vin && vin.min === -0.3 && vin.max === 65 && vin.unit === 'V' && vin.page === 3 && vin.conf === 'hoch', 'Absolute Maximum: VIN to GND −0,3 … 65 V, Seite 3, Konfidenz hoch')
  ok(/VIN to GND/.test(vin?.quote ?? '') && /65/.test(vin?.quote ?? ''), 'Zitat enthält die gelesene Zeile')
  ok(ex.abs.find(r => r.name === 'EN to GND')?.max === 8.4 && ex.abs.find(r => r.name === 'SW to GND')?.min === -0.6, 'Absolute Maximum: EN 8,4 V, SW −0,6 V')
  const tj = ex.abs.find(r => /junction/i.test(r.name))
  ok(tj?.max === 150 && tj.min === -40 && tj.unit === '°C' && tj.kind === 'temperatur' && tj.symbol === 'TJ', 'Absolute Maximum: Sperrschichttemperatur −40 … 150 °C')
  ok(ex.abs.length === 6 && !ex.abs.some(r => /ESD|HBM/i.test(r.name)), `Abschnitt endet vor „ESD Ratings“ (${ex.abs.length} Zeilen)`)
  ok(ex.rec.length === 2 && ex.rec[0].min === 4.5 && ex.rec[0].max === 60 && ex.rec[0].page === 4 && ex.rec[0].symbol === 'VIN', 'Empfohlene Betriebsbedingungen: VIN 4,5 … 60 V, Seite 4')
  ok(ex.pins.length === 6 && ex.pins[1].name === 'VIN' && ex.pins[1].num === '2' && ex.pins[1].type === 'P' && /Input supply/.test(ex.pins[1].func ?? '') && ex.pins[1].page === 2, 'Pins: 6 Stück, VIN = Pin 2, Typ P, Funktion, Seite 2')
  ok(ex.pins.every(p => p.conf === 'hoch'), 'Pins mit Kopfzeile: Konfidenz hoch')
  const ref = ex.refs[0]
  ok(ex.refs.length === 1 && ref.symbol === 'VFB' && ref.min === 0.795 && ref.typ === 0.8 && ref.max === 0.805 && ref.unit === 'V' && ref.page === 4, 'Referenzspannung VFB 0,795 / 0,8 / 0,805 V, Seite 4 (Rückkopplungsstrom in µA nicht verwechselt)')
  const fsw = ex.specs.find(s => s.key === 'fsw'), iq = ex.specs.find(s => s.key === 'iq'), vin2 = ex.specs.find(s => s.key === 'vin')
  ok(fsw?.typ === 500 && fsw.unit === 'kHz' && iq?.typ === 2.25 && iq.unit === 'µA' && vin2?.min === 4.5 && vin2.max === 60, 'Kenndaten: fSW 500 kHz, IQ 2,25 µA, Eingangsspannung 4,5 … 60 V')
  ok(!JSON.stringify(ex).includes('undefined'), 'Auszug ohne „undefined“ im JSON')
  ok(ex.notes.length === 0, `keine Fehlanzeigen bei vollständigem Datenblatt (${ex.notes.join(' | ')})`)
}

// ---------------------------------------------------------------- Nichts erfinden
{
  const empty = extractDatasheet(await pdfOf([[T(60, 740, 'Nur ein Titel ohne Tabellen', 14), T(60, 700, 'Der Wert 5 V steht hier im Fliesstext und ist keine Tabelle.')]]))
  ok(!empty.abs.length && !empty.rec.length && !empty.pins.length && !empty.refs.length && empty.notes.length >= 3, `Ohne Tabellen bleibt alles leer, mit Fehlanzeigen: ${empty.notes.length}`)
  // Zeile ohne Einheit: nicht übernommen
  const noUnit = extractDatasheet(await pdfOf([[T(60, 740, 'Absolute Maximum Ratings', 13), ...row(720, [[340, 'MIN'], [400, 'MAX'], [460, 'UNIT']]), ...row(700, [[60, 'VIN to GND'], [338, '-0.3'], [400, '65']])]]))
  ok(noUnit.abs.length === 0, 'Zeile ohne Einheit wird nicht als Wert übernommen')
  // Fließtext mit der Überschrift darin ist keine Überschrift
  const prose = extractDatasheet(await pdfOf([[T(60, 740, 'Absolute Maximum Ratings may cause permanent damage if exceeded', 9), ...row(720, [[340, 'MIN'], [400, 'MAX'], [460, 'UNIT']]), ...row(700, [[60, 'VIN to GND'], [338, '-0.3'], [400, '65'], [460, 'V']])]]))
  ok(prose.abs.length === 0, 'Satz mit „Absolute Maximum Ratings“ im Fließtext startet keinen Abschnitt')
  // mehrdeutige Referenz: zwei verschiedene VFB-Zeilen → keine Referenz für die Checkliste
  const amb = extractDatasheet(await pdfOf(sheet().map((p, i) => i === 3 ? [...p, ...row(564, [[60, 'VFB Feedback voltage'], [200, 'Option B'], [340, '1.18'], [388, '1.2'], [432, '1.22'], [480, 'V']])] : p)))
  ok(amb.refs.length === 2, 'zwei VFB-Zeilen werden beide aufgeführt')
  const ambBoard = withDatasheet({ ...mkBoard('TPS54360'), }, makeEntry('TPS54360', await pdfOf(sheet().map((p, i) => i === 3 ? [...p, ...row(564, [[60, 'VFB Feedback voltage'], [200, 'Option B'], [340, '1.18'], [388, '1.2'], [432, '1.22'], [480, 'V']])] : p)), 'amb.pdf'))
  ok(datasheetVref(ambBoard, ambBoard.footprints.find(f => f.ref === 'U1')!) === undefined, 'widersprüchliche Referenzwerte → kein Wert für die Checkliste (Tabellenwert bleibt)')
}

// ---------------------------------------------------------------- Suche
{
  const idx = buildIndex(pageTexts(pdf))
  const h1 = search(idx, 'feedback voltage')
  ok(h1.length >= 1 && h1.some(h => h.page === 4) && h1[0].snippets.length > 0, `Suche „feedback voltage“: Seiten ${h1.map(h => h.page).join(', ')}`)
  ok(search(idx, 'FEEDBACK VOLTAGE').length === h1.length, 'Groß-/Kleinschreibung egal')
  const hu = search(idx, 'Rückkopplung')
  ok(hu.some(h => h.page === 1 || h.page === 4), `Umlaut und Fachwort: „Rückkopplung“ findet „feedback“ (Seiten ${hu.map(h => h.page).join(', ')})`)
  ok(search(idx, 'Rueckkopplung').length === hu.length, '„ue“ und „ü“ gleichwertig')
  const he = search(idx, 'Eingangsspannung')
  ok(he.some(h => h.page === 1 || h.page === 4), `Zusammensetzung: „Eingangsspannung“ → input + voltage (Seiten ${he.map(h => h.page).join(', ')})`)
  ok(search(idx, '4,5 V').some(h => h.page === 1) && search(idx, '4.5V').some(h => h.page === 1), 'Zahl mit Komma/Punkt und Einheit mit/ohne Leerzeichen')
  ok(norm('3,3 µF') === norm('3.3 uF') && norm('10 kΩ') === norm('10 kohm'), 'Einheiten µ/u und Ω/ohm gleichgesetzt')
  ok(search(idx, 'xyzzy').length === 0 && search(idx, 'feedback xyzzy').length === 0, 'unbekannte Wörter: keine Treffer (alle Wörter müssen vorkommen)')
  ok(search(idx, 'VIN')[0].snippets[0].marks.includes('vin'), 'Treffer mit hervorzuhebenden Wörtern')
}

// ---------------------------------------------------------------- Platinen für Speichern, Prüfung, Checkliste
/** vin: Netz am VIN-Pin (Name bestimmt die Spannung), en: Netz am EN-Pin */
function mkBoard(value: string, vin = '+12V', pinNames = true, en = '+5V'): Board {
  const nets = ['', 'GND', vin, 'VOUT', 'FB', 'SW', ...(en === vin ? [] : [en])]
  const pad = (num: string, net: number, x: number, y: number): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu'], net })
  const fp = (ref: string, val: string, lib: string, x: number, y: number, pads: [string, number][]): Footprint => ({
    ref, value: val, lib, at: { x, y }, rot: 0, side: 'top', pads: pads.map(([n, net], i) => pad(n, net, x + i * 2.3, y)), graphics: [], localGraphics: [], texts: [], models: [], props: {},
    dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false
  })
  const N = (n: string) => nets.indexOf(n)
  const names = ['BOOT', 'VIN', 'EN', 'FB', 'GND', 'SW']
  const def: LibSymbol = { name: 'TPS54360', extends: '', props: {}, units: 1, shapes: [], pins: names.map((name, i) => ({ num: String(i + 1), name, type: 'passive', at: { x: 0, y: i * 2.54 }, rot: 0, len: 2.54, unit: 1, hidden: false })) }
  return {
    name: 'Regler', source: 'kicad', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
    outline: [[{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }]], bbox: { minX: 0, minY: 0, maxX: 40, maxY: 30 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], warnings: [], nets,
    footprints: [
      fp('J1', 'Conn_01x02', 'Connector:Conn_01x02', 2, 5, [['1', N(vin)], ['2', N('GND')]]),
      // Pins: 1 BOOT, 2 VIN, 3 EN, 4 FB, 5 GND, 6 SW
      fp('U1', value, 'Package_SO:HSOP-8', 12, 5, [['1', N('SW')], ['2', N(vin)], ['3', N(en)], ['4', N('FB')], ['5', N('GND')], ['6', N('SW')]]),
      fp('L1', '22uH', 'Inductor_SMD:L_1210', 22, 5, [['1', N('SW')], ['2', N('VOUT')]]),
      fp('R1', '52.3k', 'Resistor_SMD:R_0603_1608Metric', 12, 12, [['1', N('VOUT')], ['2', N('FB')]]),
      fp('R2', '10k', 'Resistor_SMD:R_0603_1608Metric', 12, 18, [['1', N('FB')], ['2', N('GND')]]),
      fp('C1', '10uF', 'Capacitor_SMD:C_0805_2012Metric', 22, 12, [['1', N('VOUT')], ['2', N('GND')]])
    ],
    ...(pinNames ? { schematic: { defs: { 'X:TPS54360': def }, symbols: [{ def: 'X:TPS54360', ref: 'U1', value, footprint: '', at: { x: 0, y: 0 }, rot: 0, mirror: false, unit: 1 }], wires: [], labels: [], nc: [] } } : {})
  } as Board
}
const entry = makeEntry('TPS54360', pdf, 'TPS54360_Test.pdf', '2026-12-09')

// ---------------------------------------------------------------- Speichern, Laden, alte Projekte
{
  const plain = mkBoard('TPS54360')
  const withDs = withDatasheet(plain, entry)
  ok(Object.keys(withDs.datasheets!).join() === 'TPS54360' && datasheetFor(withDs, withDs.footprints.find(f => f.ref === 'U1')!)?.file === 'TPS54360_Test.pdf', 'Datenblatt dem Bauteiltyp zugeordnet (Schlüssel TPS54360)')
  const text = saveProject(withDs)
  const back = loadProject(text)
  const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x)
  ok(canon(back.datasheets) === canon(withDs.datasheets), 'Speichern/Laden: Auszug unverändert')
  ok(back.datasheets!.TPS54360.sha === pdf.sha && !text.includes('%PDF'), 'Prüfsumme gespeichert, das PDF selbst nicht')
  ok(text.length - saveProject(plain).length < MAX_ENTRY_BYTES, `Auszug klein: ${((text.length - saveProject(plain).length) / 1024).toFixed(1)} KB`)
  // altes Projekt ohne Feld
  const old = loadProject(saveProject(plain))
  ok(old.datasheets === undefined && !('datasheets' in old), 'altes Projekt ohne Datenblätter lädt unverändert (Feld fehlt)')
  const oldRaw = JSON.parse(saveProject(plain)) as { board: Record<string, unknown> }
  ok(!('datasheets' in oldRaw.board), 'Projekt ohne Datenblätter schreibt kein leeres Feld')
  // kaputte Einträge fallen weg
  const dirty = JSON.parse(text) as { board: { datasheets: Record<string, unknown> } }
  dirty.board.datasheets.KAPUTT = { mpn: 42 }
  dirty.board.datasheets.LEER = 'x'
  ;(dirty.board.datasheets.TPS54360 as { extract: { abs: unknown[] } }).extract.abs.push({ name: 'x' }, null, 5, { name: 'ok', unit: 'V', max: 'viel' })
  const clean = loadProject(JSON.stringify(dirty))
  ok(Object.keys(clean.datasheets!).join() === 'TPS54360' && clean.datasheets!.TPS54360.extract.abs.length === 6, 'beim Laden bereinigt: kaputte Einträge und Zeilen fallen weg')
  ok(sanitizeDatasheets('quatsch') === undefined && sanitizeDatasheets({}) === undefined && loadProject(JSON.stringify({ ...dirty, board: { ...dirty.board, datasheets: 7 } })).datasheets === undefined, 'Müll statt Verzeichnis → Feld entfernt')
  ok(withoutDatasheet(withDs, 'tps-54360').datasheets === undefined, 'Datenblatt entfernen (leer → Feld weg)')
  // Zuordnung über Teilenummern
  ok(samePart('TPS54360DDA', 'TPS54360') && samePart('tps54360', 'TPS-54360') && !samePart('TPS5436', 'TPS54360') && !samePart('LM317', 'LM3170'), 'Teilenummern: Gehäusesuffix egal, kurze Präfixe nicht')
  // Größenbegrenzung
  const big = makeEntry('BIG', pdf, 'big.pdf')
  big.extract.pins = Array.from({ length: 250 }, (_, i) => ({ num: String(i + 1), name: 'P' + i, page: 1, quote: 'x'.repeat(200), conf: 'hoch' as const, func: 'y'.repeat(200) }))
  big.extract.abs = Array.from({ length: 80 }, (_, i) => ({ name: 'Zeile ' + i, unit: 'V', max: i, kind: 'spannung' as const, page: 1, quote: 'q'.repeat(200), conf: 'niedrig' as const }))
  const fitted = withDatasheet(plain, big).datasheets!.BIG
  ok(JSON.stringify(fitted).length <= MAX_ENTRY_BYTES, `Größe begrenzt: ${(JSON.stringify(fitted).length / 1024).toFixed(0)} KB ≤ ${MAX_ENTRY_BYTES / 1000} KB`)
}

// ---------------------------------------------------------------- Prüfung: Absolute-Maximum-Spannungen
{
  const fnd = (b: Board) => designReview(b).filter(f => f.rule === 'datasheet-limit')
  const base = withDatasheet(mkBoard('TPS54360'), entry)
  ok(fnd(base).length === 0, 'VIN = 12 V (Grenze 65 V): kein Befund')
  const vin = (l: ReturnType<typeof fnd>) => l.filter(f => /VIN/.test(f.title)) // am Schaltknoten SW liegt dieselbe Spannung an und wird eigens gemeldet
  const warn = vin(fnd(withDatasheet(mkBoard('TPS54360', '+60V'), entry)))
  ok(warn.length === 1 && warn[0].severity === 'warn' && /über 80 % der Absolute-Maximum-Grenze/.test(warn[0].title) && /VIN/.test(warn[0].title) && /Richtwert/.test(warn[0].detail) && /Faustregel/.test(warn[0].detail), `VIN = 60 V: Warnung ab 80 % mit Kennzeichnung als Richtwert (${warn[0]?.title})`)
  ok(/Datenblatt TPS54360_Test\.pdf S\. 3, automatisch gelesen – bitte prüfen/.test(warn[0]?.source ?? ''), 'Herkunft: Datenblatt, Seite, „automatisch gelesen – bitte prüfen“')
  const err = vin(fnd(withDatasheet(mkBoard('TPS54360', '+70V'), entry)))
  ok(err.length === 1 && err[0].severity === 'error' && /über der Absolute-Maximum-Grenze/.test(err[0].title), `VIN = 70 V: Fehler (${err[0]?.title})`)
  ok(err[0].refs?.[0] === 'U1' && !!err[0].at, 'Befund nennt Bauteil und Ort des Pins')
  // ohne Pinnamen im Schaltplan: keine Prüfung, Hinweis „Zuordnung prüfen“
  const noNames = fnd(withDatasheet(mkBoard('TPS54360', '+70V', false), entry))
  ok(noNames.length === 1 && noNames[0].severity === 'info' && /Zuordnung prüfen/.test(noNames[0].title), 'ohne Pinnamen im Schaltplan: nur Hinweis „Zuordnung prüfen“, keine Behauptung')
  // anderes Bauteil mit anderem Wert: kein Datenblatt, keine Befunde
  ok(fnd(withDatasheet(mkBoard('LM2596', '+70V'), entry)).length === 0, 'Bauteil ohne passendes Datenblatt: nicht betroffen')
  // unsicher gelesene Zeile: höchstens Warnung
  const low = withDatasheet(mkBoard('TPS54360', '+70V'), { ...entry, extract: { ...entry.extract, abs: entry.extract.abs.map(r => ({ ...r, conf: 'niedrig' as const })) } })
  ok(fnd(low).every(f => f.severity !== 'error') && fnd(low).some(f => /unsicher gelesen/.test(f.detail)), 'niedrige Konfidenz: nie ein Fehler, nur Warnung mit Hinweis')
  // EN-Pin am 12-V-Netz: Grenze 8,4 V → Fehler
  const enErr = fnd(withDatasheet(mkBoard('TPS54360', '+12V', true, '+12V'), entry)).filter(f => f.severity === 'error')
  ok(enErr.length === 1 && /EN an \+12V/.test(enErr[0].title), `EN-Pin (Grenze 8,4 V) am 12-V-Netz: Fehler (${enErr[0]?.title})`)
  ok(designReview(withoutDatasheet(base, 'TPS54360')).every(f => f.rule !== 'datasheet-limit'), 'ohne Datenblatt: keine Datenblatt-Befunde')
  ok(datasheetFindings({ ...base, datasheets: undefined }, netVoltages(base)).length === 0, 'datasheetFindings ohne Verzeichnis leer')
}

// ---------------------------------------------------------------- Checkliste: Referenzspannung aus dem Datenblatt
{
  const pk = (b: Board) => new Map(b.footprints.map(f => [f.ref, classify(f)]))
  const plain = mkBoard('TPS54360')
  const c0 = bringupChecklist(plain, { pkgs: pk(plain) })
  const r0 = c0.rails.find(r => r.net === 'VOUT')
  ok(near(r0?.v, 0.8 * (1 + 52.3 / 10), 1e-6) && /TI TPS54360/.test(r0?.source ?? ''), `ohne Auszug: Tabellenwert (VFB 0,8 V) – ${r0?.v?.toFixed(3)} V`)
  const withDs = withDatasheet(plain, makeEntry('TPS54360', await pdfOf(sheet(['0.790', '0.803', '0.816'])), 'TPS54360_Test.pdf'))
  const c1 = bringupChecklist(withDs, { pkgs: pk(withDs) })
  const r1 = c1.rails.find(r => r.net === 'VOUT')
  const k = 1 + 52.3 / 10
  ok(near(r1?.v, 0.803 * k, 1e-6), `mit Auszug: VOUT = 0,803 V · (1 + 52,3/10) = ${r1?.v?.toFixed(3)} V`)
  ok(near(r1?.min, 0.790 * (1 + 52.3 * 0.99 / (10 * 1.01)), 1e-6) && near(r1?.max, 0.816 * (1 + 52.3 * 1.01 / (10 * 0.99)), 1e-6), 'Toleranz aus min/max des Datenblatts statt des Tabellenwerts')
  ok(/Datenblatt TPS54360_Test\.pdf S\. 4, automatisch gelesen – bitte prüfen/.test(r1?.source ?? '') && !/TPS54360 Datenblatt \(TI\)/.test(r1?.source ?? '') && r1?.estimated === true, 'Herkunft: „Datenblatt <Datei> S. 4, automatisch gelesen – bitte prüfen“, weiter als geschätzt gekennzeichnet')
  // niedrige Konfidenz → Tabellenwert bleibt
  const lowE = makeEntry('TPS54360', pdf, 'x.pdf'); lowE.extract.refs = lowE.extract.refs.map(r => ({ ...r, conf: 'niedrig' as const, typ: 0.9 }))
  const c2 = bringupChecklist(withDatasheet(plain, lowE), { pkgs: pk(plain) })
  ok(near(c2.rails.find(r => r.net === 'VOUT')?.v, 0.8 * k, 1e-6), 'unsicher gelesene Referenz ersetzt den Tabellenwert nicht')
}

// ---------------------------------------------------------------- Lesefehler, die an echten Datenblättern aufgefallen sind (nachgestellte Zeilen)
{
  const H = row(720, [[200, 'MIN'], [300, 'MAX'], [400, 'UNIT']])
  type Cells = [number, string][]
  /** Abschnitt „Absolute Maximum Ratings“ mit den Zeilen untereinander */
  const absOf = async (rows: Cells[], head: PageSpec | null = H, title = '6.1 Absolute Maximum Ratings', size = 13) => extractDatasheet(await pdfOf([[T(60, 740, title, size), ...(head ?? []), ...rows.flatMap((r, i) => row(704 - i * 14, r))]]))
  const V = (name: string, min: string, max: string, unit = 'V'): Cells => [[60, name], [200, min], [300, max], ...(unit ? [[400, unit] as [number, string]] : [])]

  // Bedingung hinter der Einheit: °C gehört zur 25, nicht zu 7,0
  const c1 = (await absOf([[[60, 'Supply voltage'], [200, '-0.3'], [240, '7.0'], [270, 'V'], [300, 'TA'], [315, '='], [325, '25'], [340, '\xB0C']]], null)).abs[0]
  ok(c1?.unit === 'V' && c1.kind === 'spannung' && c1.min === -0.3 && c1.max === 7, `Einheit der Bedingung (25 °C) überschreibt V nicht (${c1?.min} … ${c1?.max} ${c1?.unit})`)
  // relative Obergrenze „VIN + 0.3“ ist nicht 0,3 V
  const rel = await absOf([[[60, 'VOUT to GND'], [200, '-0.3'], [280, 'VIN'], [300, '+'], [310, '0.3'], [400, 'V']], [[60, 'EN to GND'], [200, '-0.3'], [285, 'VIN+0.3'], [400, 'V']], [[60, 'PG to GND'], [200, '0'], [295, 'VIN'], [400, 'V']]])
  const vo = rel.abs[0]
  ok(vo?.max === undefined && vo?.min === -0.3 && vo?.rel?.pin === 'VIN' && vo.rel.add === 0.3 && /VIN \+ 0,3 V/.test(vo.note ?? ''), `„VIN + 0.3 V“: Obergrenze relativ zu VIN statt 0,3 V (max ${vo?.max}, ${vo?.note})`)
  ok(rel.abs[1]?.rel?.add === 0.3 && rel.abs[2]?.rel?.pin === 'VIN' && rel.abs[2].rel.add === 0, '„VIN+0.3“ in einem Wort und „VIN“ allein in der Spalte MAX: ebenfalls relativ')
  const cm = extractDatasheet(await pdfOf([[T(60, 740, '6.3 Recommended Operating Conditions', 13), ...H, ...row(704, [[60, 'Common-mode voltage'], [200, 'V\x96'.replace('\x96', '-')], [270, '(V+)'], [292, '-'], [300, '2'], [400, 'V']])]]))
  ok(!cm.rec.some(r => r.max === 2), '„(V+) – 2 V“ ist keine Obergrenze von 2 V')
  // verbundene Einheitenzelle
  const mg = await absOf([V('VIN to GND', '-0.3', '38', ''), V('EN to GND', '-0.3', '7', ''), V('FB to GND', '-0.3', '5.5'), V('PG to GND', '0', '22', ''), V('Junction temperature, TJ', '-40', '150', '\xB0C')])
  ok(mg.abs.length === 5 && mg.abs[0].max === 38 && mg.abs[0].unit === 'V' && mg.abs[0].conf !== 'hoch' && /verbundenen Zelle/.test(mg.abs[0].note ?? '') && mg.abs[3].unit === 'V', `Einheit in einer verbundenen Zelle: Spannungszeilen bekommen V, als unsicher vermerkt (${mg.abs.length} Zeilen)`)
  const mg2 = await absOf([V('Latch-up level', '-200', '200', ''), V('Storage temperature', '-65', '150', '\xB0C')])
  ok(mg2.abs.length === 1 && mg2.notes.some(n => /1 Zeile unter „Absolute Maximum Ratings“ nicht sicher lesbar.*Latch-up/.test(n)), 'ohne erkennbare Einheit: nicht geraten, sondern als nicht lesbar genannt')
  // Überschrift aus Kopfwörtern bzw. in Fließtextgröße
  const h1 = await absOf([[[60, 'Input Voltage'], [200, '15V']], [[60, 'Storage temperature'], [180, '-'], [186, '65\xB0C'], [215, 'to'], [230, '+150\xB0C']]], null, 'ABSOLUTE MAXIMUM RATINGS (Note 1)')
  ok(h1.abs[0]?.max === 15 && h1.abs[1]?.min === -65 && h1.abs[1].max === 150, '„ABSOLUTE MAXIMUM RATINGS“ ist Überschrift, nicht Tabellenkopf; „- 65°C to +150°C“ mit abgesetztem Minus')
  const h2 = await absOf([V('Drain-Source Voltage', '', '30'), V('Gate-Source Voltage', '', '\xB112')], row(720, [[60, 'Parameter'], [300, 'Maximum'], [400, 'Units']]), 'Absolute Maximum Ratings TA=25\xB0C unless otherwise noted', 9)
  ok(h2.abs.length === 2 && h2.abs[0].max === 30 && h2.abs[1].min === -12, 'Überschrift in Fließtextgröße mit Messbedingung')
  const h3 = await absOf([V('VIN to GND', '-0.3', '6')], [...row(728, [[60, 'Over the recommended operating junction temperature range']]).map(x => ({ ...x, s: x.s })), ...H])
  ok(h3.abs.length === 1, 'Untertitel „Over the … range“ beendet den Abschnitt nicht')
  // Schreibweisen
  const w = await absOf([[[60, 'Collector voltage VCEO'], [300, '40'], [400, 'Vdc']], [[60, 'Voltage rate of change dV/dt'], [295, '10'], [306.5, '000'], [400, 'V/\xB5s']], [[60, 'Peak surge current'], [290, '8.3'], [310, 'ms']], [[60, 'Output voltage to ground'], [300, '-1'], [400, 'V']], [[60, 'Gate voltage VGS'], [290, '\xB1'], [300, '20'], [400, 'V']], [[60, 'Maximum input voltage (VIN to GND)'], [300, '20'], [400, 'V']]])
  const by = (re: RegExp) => w.abs.find(r => re.test(r.name))
  ok(by(/Collector/)?.unit === 'V' && by(/Collector/)?.max === 40 && by(/Collector/)?.symbol === 'VCEO', '„40 Vdc“ = 40 V, Formelzeichen am Namensende')
  ok(by(/rate/)?.max === 10000 && by(/rate/)?.min === undefined, `„10 000“ mit schmalem Leerzeichen = 10000 (${by(/rate/)?.min}/${by(/rate/)?.max})`)
  ok(!by(/surge/), 'Pulsdauer „8.3 ms“ in der Stromzeile ist kein Stromwert')
  ok(by(/to ground/)?.min === -1 && by(/to ground/)?.max === undefined, '„–1 V“ in der Spalte MAX ist eine Untergrenze')
  ok(by(/Gate/)?.min === -20 && by(/Gate/)?.max === 20, '„± 20“ mit Abstand')
  ok(by(/input voltage/)?.symbol === 'VIN', '„(VIN to GND)“ in Klammern: Pin VIN')
  const dots = await absOf([[[60, 'VDD..................+6.5V']], [[60, 'ESD protection'], [200, '4'], [212, 'kV;'], [240, '400V']]], null)
  ok(dots.abs.length === 1 && dots.abs[0].name === 'VDD' && dots.abs[0].max === 6.5, 'Führungspunkte „VDD......+6.5V“ sind kein Inhaltsverzeichnis; „4 kV; 400 V“ wird nicht zu 4 … 400')
  // Einheit der Folgezeile nur auf derselben Seite
  const pg = extractDatasheet(await pdfOf([[T(60, 740, '6.1 Absolute Maximum Ratings', 13), ...H, ...row(60, [[60, 'Sink level'], [200, '0'], [300, '5']])], row(52, [[60, 'mA']])]))
  ok(!pg.abs.some(r => r.unit === 'mA'), 'Einheit von der nächsten Seite wird nicht übernommen')

  // Pins: A0/D1/IO2 sind Namen, wenn schon eine Zahl dasteht
  const pins = async (hd: Cells, rows: Cells[]) => extractDatasheet(await pdfOf([[T(60, 740, '5 Pin Functions', 13), ...row(720, hd), ...rows.flatMap((r, i) => row(704 - i * 14, r))]])).pins
  const nf = await pins([[60, 'NO.'], [110, 'NAME'], [170, 'TYPE'], [230, 'DESCRIPTION']], [[[60, '3'], [110, 'A0'], [170, 'I'], [230, 'Address input 0']], [[60, '4'], [110, 'IO2'], [170, 'I/O'], [230, 'I2C data']], [[60, '5'], [110, 'P0'], [170, 'I/O'], [230, 'Port pin']]])
  ok(nf.map(p => `${p.num}=${p.name}/${p.type}`).join() === '3=A0/I,4=IO2/I/O,5=P0/I/O', `Pinnamen A0, IO2, P0 hinter der Nummer (${nf.map(p => `${p.num}=${p.name}`).join(', ')})`)
  const nn = await pins([[60, 'NAME'], [110, 'NO.'], [170, 'TYPE'], [230, 'DESCRIPTION']], [[[60, 'Q0'], [110, '15'], [170, 'O'], [230, 'Output 0']], [[60, 'D1'], [110, '2'], [170, 'I'], [230, 'Data input 1']]])
  ok(nn.map(p => `${p.num}=${p.name}`).join() === '15=Q0,2=D1', 'Pinnamen Q0, D1 vor der Nummer')
  const bga = await pins([[60, 'WCSP'], [110, 'NO.'], [150, 'NAME'], [200, 'TYPE'], [250, 'DESCRIPTION']], [[[60, 'A1'], [110, '3'], [150, 'VIN'], [200, 'P'], [250, 'Supply input']], [[60, 'B2'], [110, '4'], [150, 'IN'], [200, 'I'], [250, 'Signal input']]])
  ok(bga.map(p => `${p.num}=${p.name}`).join() === 'A1 / 3=VIN,B2 / 4=IN', `echte Rasternummern bleiben Nummern (${bga.map(p => `${p.num}=${p.name}`).join(', ')})`)
  const pk = await pins([[60, 'NAME'], [110, 'NO.'], [240, 'TYPE'], [290, 'DESCRIPTION']], [[[60, 'NC'], [110, '-'], [140, '4'], [170, '2,'], [180, '5'], [240, '-'], [290, 'No internal connection']], [[60, 'AGND'], [110, '6'], [140, '7'], [170, '8'], [290, 'Analog ground']]])
  ok(pk[0]?.num === '– / 4 / 2,5' && pk[0].type === undefined, `Gehäuse ohne den Pin bleibt als Strich stehen, „2, 5“ ist eine Angabe (${pk[0]?.num})`)
  ok(pk[1]?.name === 'AGND' && pk[1].type === undefined && /^Analog/.test(pk[1].func ?? ''), '„Analog ground“ in der Beschreibung ist kein Typ')
}

// ---------------------------------------------------------------- Einheiten und Suche in beide Richtungen
{
  ok(numTok('10\u2126')?.unit === 'Ω' && numTok('5m\u2126')?.unit === 'mΩ' && near(toBase(100, 'uΩ')?.v, 1e-4, 1e-12) && near(toBase(100, 'uOhm')?.v, 1e-4, 1e-12), 'Ohm-Zeichen U+2126, uΩ und uOhm')
  ok(near(toBase(500, '°F')?.v, 260, 1e-9) && toBase(32, '℉')?.v === 0 && toBase(212, '°F')?.base === '°C', '°F wird in °C umgerechnet (500 °F = 260 °C)')
  const de = buildIndex([{ page: 1, text: 'Die Spannung am Eingang' }, { page: 2, text: 'Ruhestrom 5 µA' }, { page: 3, text: 'Unterspannung schaltet ab' }, { page: 4, text: 'Bezug ist Masse' }])
  const find = (q: string) => search(de, q).map(h => h.page).join()
  ok(find('voltage') === '1,3' || find('voltage') === '1', `englisches Suchwort findet deutschen Text: voltage → ${find('voltage')}`)
  ok(find('quiescent') === '2' && find('uvlo') === '3' && find('ground') === '4' && find('input voltage') === '1', 'quiescent, uvlo, ground, input voltage ebenso')
}

// ---------------------------------------------------------------- Grenzwerte: Strom, empfohlener Bereich, relative Grenzen, Nichtgeprüftes
{
  const R = (name: string, o: Partial<typeof entry.extract.abs[number]>): typeof entry.extract.abs[number] => ({ name, unit: 'V', kind: 'spannung', page: 3, quote: name, conf: 'hoch', ...o })
  const run = (b: Board, abs: ReturnType<typeof R>[], rec: ReturnType<typeof R>[] = []) => { const x = withDatasheet(b, { ...entry, extract: { ...entry.extract, abs, rec } }); return datasheetFindings(x, netVoltages(x)) }
  const bad = (l: ReturnType<typeof run>) => l.filter(f => f.severity !== 'info')
  // 5 V an einem Eingang mit 5,5 V empfohlen und 6 V Grenze: kein Hinweis auf 80 %
  const five = mkBoard('TPS54360', '+5V')
  ok(bad(run(five, [R('VIN to GND', { min: -0.3, max: 6 })], [R('VIN Input voltage', { symbol: 'VIN', min: 2.5, max: 5.5 })])).length === 0 && bad(run(five, [R('VIN to GND', { min: -0.3, max: 6 })])).some(f => /80 %/.test(f.title)), '5 V bei empfohlenen 5,5 V und Grenze 6 V: keine 80-%-Warnung; ohne empfohlenen Bereich schon')
  const over = bad(run(mkBoard('TPS54360'), [R('VIN to GND', { max: 20 })], [R('VIN Input voltage', { symbol: 'VIN', min: 2.5, max: 10 })]))
  ok(over.length === 1 && over[0].severity === 'warn' && /über dem empfohlenen Betriebsbereich/.test(over[0].title), `12 V bei empfohlenen 10 V: Warnung (${over.map(f => f.title).join(' | ')})`)
  const under = bad(run(five, [R('VIN to GND', { max: 65 })], [R('VIN Input voltage', { symbol: 'VIN', min: 8, max: 60 })]))
  ok(under.length === 1 && /unter dem empfohlenen/.test(under[0].title), '5 V bei empfohlenen mindestens 8 V: Warnung')
  // „EN ≤ VIN + 0,3 V“
  const relRow = R('EN to GND', { min: -0.3, rel: { pin: 'VIN', add: 0.3 }, note: 'Obergrenze: VIN + 0,3 V' })
  const e12 = bad(run(mkBoard('TPS54360', '+5V', true, '+12V'), [relRow]))
  ok(e12.length === 1 && e12[0].severity === 'error' && /EN an \+12V/.test(e12[0].title) && /5,3 V \(VIN \+ 0,3 V\)/.test(e12[0].detail), `EN an 12 V bei VIN = 5 V: über VIN + 0,3 V (${e12[0]?.detail.slice(0, 90)})`)
  ok(bad(run(mkBoard('TPS54360', '+12V', true, '+5V'), [relRow])).length === 0, 'EN an 5 V bei VIN = 12 V: in Ordnung')
  // mehrere Pins in einer Zeile
  ok(bad(run(mkBoard('TPS54360', '+12V'), [R('EN, VIN, FB', { max: 7, symbol: 'FB' })])).some(f => /VIN an \+12V/.test(f.title)), '„EN, VIN, FB“: alle genannten Pins werden geprüft')
  // Ausgangsstrom gegen die Netzvorgabe
  const reg = mkBoard('LM1117-3.3'), out = reg.nets.indexOf('VOUT')
  reg.schematic!.defs['X:TPS54360'].pins.forEach((p, i) => { p.name = ['GND', 'VIN', 'NC', 'NC2', 'GND', 'VOUT'][i] })
  const u1 = reg.footprints.find(f => f.ref === 'U1')!
  u1.pads.forEach((p, i) => { p.net = [1, reg.nets.indexOf('+12V'), 0, 0, 1, out][i] })
  const amps = (a: number, rows: ReturnType<typeof R>[]) => { const b = { ...reg, rules: { ...rulesOf(reg), netCurrent: { VOUT: a } } } as Board, x = withDatasheet(b, { ...entry, mpn: 'LM1117-3.3', extract: { ...entry.extract, abs: [], rec: rows } }); return datasheetFindings(x, netVoltages(x)) }
  const io = R('IOUT Output current', { symbol: 'IOUT', kind: 'strom', unit: 'mA', min: 0, max: 800 })
  const a15 = bad(amps(1.5, [io]))
  ok(a15.length === 1 && /Ausgangsstrom an VOUT/.test(a15[0].title) && /1,5 A/.test(a15[0].detail) && /0,8 A/.test(a15[0].detail), `Ausgangsstrom 1,5 A bei höchstens 800 mA: gemeldet (${a15[0]?.title})`)
  ok(bad(amps(0.5, [io])).length === 0, 'Ausgangsstrom 0,5 A: kein Befund')
  // Nichtgeprüftes steht da
  const open = run(mkBoard('TPS54360'), [R('VIN to GND', { max: 65 }), R('Sink current', { kind: 'strom', unit: 'mA', max: 10 }), R('Operating junction temperature, TJ', { symbol: 'TJ', kind: 'temperatur', unit: '°C', max: 150 })]).filter(f => f.rule === 'datasheet-offen')
  ok(open.length === 1 && open[0].unknown === true && open[0].severity === 'info' && /Strom, Temperatur/.test(open[0].title) && /TJ max\. 150 °C/.test(open[0].detail), `Strom und Temperatur ohne Angabe: „nicht geprüft“ statt Schweigen (${open[0]?.title})`)
  const twin = mkBoard('TPS54360'); twin.footprints.push({ ...twin.footprints.find(f => f.ref === 'U1')!, ref: 'U2' })
  const tw = run(twin, [R('Sink current', { kind: 'strom', unit: 'mA', max: 10 })]).filter(f => f.rule === 'datasheet-offen')
  ok(tw.length === 1 && tw[0].refs?.join() === 'U1,U2' && /^U1, U2 \(/.test(tw[0].title), `gleiche Bauteile in einer Meldung (${tw[0]?.title})`)
  ok(run(mkBoard('TPS54360'), []).some(f => f.unknown && /keine gelesen/.test(f.detail)), 'Datenblatt ohne lesbare Grenzspannung: als nicht geprüft genannt')
}

// ---------------------------------------------------------------- Referenzspannung aus mehreren Zeilen
{
  const ref = (o: { min?: number; typ?: number; max?: number }) => ({ symbol: 'VFB', name: 'Feedback voltage', unit: 'V', page: 4, quote: 'x', conf: 'hoch' as const, ...o })
  const withRefs = (refs: ReturnType<typeof ref>[]) => withDatasheet(mkBoard('TPS54360'), { ...entry, extract: { ...entry.extract, refs } })
  const u = (b: Board) => b.footprints.find(f => f.ref === 'U1')!
  // 25 °C: 0,8 V typ.; ganzer Temperaturbereich nur 0,74–0,82 V ohne Nennwert (Mitte 0,78 V, 2,5 % daneben)
  const same = withRefs([ref({ typ: 0.8 }), ref({ min: 0.74, max: 0.82 })])
  ok(datasheetVref(same, u(same))?.vref === 0.8 && datasheetVref(same, u(same))?.min === 0.74, 'Nennwert 0,8 V und Band 0,74–0,82 V ohne Nennwert: dieselbe Referenz')
  const two = withRefs([ref({ typ: 0.8 }), ref({ min: 1.18, typ: 1.2, max: 1.22 })])
  ok(datasheetVref(two, u(two)) === undefined && bringupChecklist(two, { simulate: false }).notes.some(n => /verschiedene Referenzspannungen.*0,8 V.*1,2 V/.test(n)), 'zwei verschiedene Referenzen: keine verwendet, Hinweis in der Checkliste')
}

// ---------------------------------------------------------------- Markdown
{
  const md = datasheetMarkdown(entry, '2026-12-09')
  ok(md.startsWith('---\ntyp: bauteil\n') && /\nquellen: "Datenblatt TPS54360_Test\.pdf \(SHA-256 [0-9a-f]{16}…\)/.test(md) && /\naktualisiert: 2026-12-09\n---\n/.test(md), 'Markdown: Frontmatter mit Quelle und Datum')
  ok(/^# TPS54360 – TPS54360 Testdatenblatt$/m.test(md) || /^# TPS54360$/m.test(md), 'Markdown: Titel')
  ok(md.includes('| VIN to GND | -0,3 |  | 65 | V | 3 | hoch |') && md.includes('## Absolute Maximum Ratings') && md.includes('## Pinbeschreibung') && md.includes('| 2 | VIN | P |'), 'Markdown: Tabellen mit Seitenangaben')
  ok(/automatisch gelesen/.test(md) && /nachsehen/.test(md), 'Markdown: Hinweis, dass die Werte zu prüfen sind')
}

// ---------------------------------------------------------------- MCP: datasheet_import und datasheet_search
{
  const dir = join(tmpdir(), 'boardlab-ds-test'); mkdirSync(dir, { recursive: true })
  const file = join(dir, 'TPS54360_Test.pdf'); writeFileSync(file, miniPdf(sheet()))
  const s = new Session()
  s.board = mkBoard('TPS54360')
  const r = await s.datasheetImport({ path: file, mpn: 'TPS54360' }) as { mpn: string; abs: unknown[]; pins: number; pages: number }
  ok(r.mpn === 'TPS54360' && r.abs.length === 6 && r.pins === 6 && r.pages === 4 && !!s.board.datasheets?.TPS54360, `datasheet_import: ${r.abs.length} Absolute-Maximum-Zeilen, ${r.pins} Pins`)
  const hits = await s.datasheetSearch({ query: 'feedback voltage', mpn: 'TPS54360' }) as { hits: { page: number }[]; source: string }
  ok(hits.hits.some(h => h.page === 4) && /Volltext/.test(hits.source), 'datasheet_search im geladenen PDF (Volltext)')
  const s2 = new Session(); s2.board = s.board
  const h2 = await s2.datasheetSearch({ query: 'VIN to GND' }) as { hits: { page: number }[]; source: string }
  ok(h2.hits.some(h => h.page === 3) && /Auszug/.test(h2.source), 'ohne PDF im Speicher: Suche im gespeicherten Auszug (Zitate)')
  let err = ''; try { await s.datasheetImport({ path: join(dir, 'gibtsnicht.pdf') }) } catch (e) { err = (e as Error).message }
  ok(/nicht gefunden|keine PDF/i.test(err), `fehlende Datei: verständliche Meldung (${err})`)
  writeFileSync(join(dir, 'kaputt.pdf'), 'das ist kein pdf'); err = ''; try { await s.datasheetImport({ path: join(dir, 'kaputt.pdf') }) } catch (e) { err = (e as Error).message }
  ok(/keine PDF/i.test(err), `keine PDF-Datei: ${err}`)
}

// ---------------------------------------------------------------- echte Datenblätter (optional)
{
  const dir = process.env.BOARDLAB_DATASHEET_DIR ?? join(homedir(), 'Downloads', 'Elektronik & PCB')
  const files = existsSync(dir) ? readdirSync(dir).filter(f => /\.pdf$/i.test(f)) : []
  if (!files.length) console.log(`Keine echten Datenblätter in ${dir} – übersprungen (BOARDLAB_DATASHEET_DIR setzen)`)
  for (const f of files) {
    const t0 = Date.now()
    const p = await readPdfFile(join(dir, f)), e = extractDatasheet(p)
    const cnt = (c: string) => [...e.abs, ...e.rec].filter(r => r.conf === c).length
    console.log(`  ${f}: ${p.numPages} Seiten in ${Date.now() - t0} ms – Absolute Maximum ${e.abs.length} (hoch ${e.abs.filter(r => r.conf === 'hoch').length}, mittel ${e.abs.filter(r => r.conf === 'mittel').length}, niedrig ${e.abs.filter(r => r.conf === 'niedrig').length}), Betriebsbedingungen ${e.rec.length}, Pins ${e.pins.length}, Referenzen ${e.refs.length}, Kenndaten ${e.specs.length}; ${e.notes.length ? 'nicht gefunden: ' + e.notes.join(' / ') : 'nichts vermisst'}`)
    void cnt
    ok(p.numPages > 0 && !JSON.stringify(e).includes('undefined') && e.abs.every(r => r.page >= 1 && r.page <= p.numPages && r.quote.length > 0), `${f}: Seiten und Zitate in Ordnung`)
    if (/^2N7000/i.test(f)) {
      const vds = e.abs.find(r => r.symbol === 'VDS'), id = e.abs.find(r => r.symbol === 'ID'), pd = e.abs.find(r => r.symbol === 'PD')
      ok(vds?.max === 60 && vds.unit === 'V' && vds.page === 1 && id?.max === 0.2 && id.unit === 'A' && pd?.max === 0.625, '2N7000: VDS 60 V, ID 0,2 A, PD 0,625 W (Seite 1) richtig gelesen')
      ok(e.abs.some(r => r.symbol === 'TJ' && r.max === 150), '2N7000: TJ 150 °C')
    }
    if (/^LM324/i.test(f)) {
      const vcc = e.abs.find(r => r.symbol === 'VCC'), tstg = e.abs.find(r => r.symbol === 'Tstg')
      ok(vcc?.max === 26 && vcc.page === 5 && vcc.conf === 'niedrig' && !!vcc.note, 'LM324: VCC – Tabelle mit mehreren Varianten (40/26/32 V): strengste Grenze 26 V, niedrige Konfidenz, Hinweis')
      ok(tstg?.min === -65 && tstg.max === 150 && tstg.unit === '°C' && tstg.page === 5, 'LM324: Lagertemperatur −65 … 150 °C, Seite 5')
      ok(e.pins.some(x => x.name === '1IN–' && x.page === 3 && x.type === 'Input' && x.num === '3 / 2') && e.pins.some(x => x.name === 'VCC+' && x.page === 4 && x.num === '2'), 'LM324: Pins mit Typ und Seite gelesen (Tabelle mit mehreren Gehäusen: Nummern je Spalte)')
    }
    if (/^BC557/i.test(f)) ok(e.abs.some(r => r.symbol === 'Tstg' && r.min === -55 && r.max === 150), 'BC557: Lagertemperatur −55 … 150 °C')
  }
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
