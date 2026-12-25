// Dateien von Fremden: Projektdatei mit falschen Angaben, Fertigungspakete als Zip-Bombe, mit gelogenem Verzeichnis oder mit
// Befehlen, die aus wenigen Zeichen Millionen Formen machen, und Namen, die in Berichten und Zeichnungen Text bleiben müssen.
//   npx tsx tests/foreignInput.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync, strToU8, unzipSync, zipSync } from 'fflate'
import { gunzipMax } from '../src/core/easyeda/eprj2'
import { eprj3Board } from '../src/mcp/eprj3'
import { importBoard } from '../src/core/importBoard'
import type { Board } from '../src/core/model'
import { loadProject, saveProject } from '../src/core/edit/project'
import { openPackage, releaseDiff } from '../src/core/export/bundle'
import { cleanRelease, type ReleaseState } from '../src/core/export/release'
import { fabPackage } from '../src/core/export/fabPackage'
import { packageFiles } from '../src/core/export/packageCheck'
import { readDrill, readGerber } from '../src/core/export/gerberRead'
import { assemblyPlan } from '../src/core/export/assemblyPlan'
import { svgPdf } from '../src/core/export/svgPdf'
import { bringupChecklist, applyBringupState } from '../src/core/bringup/checklist'
import { bringupHtml } from '../src/core/bringup/report'
import { curveSvg, simReportHtml, type SimReportInput } from '../src/core/export/simReport'
import { exportKicadPcb } from '../src/core/kicad/exportPcb'
import { exportKicadProject } from '../src/core/kicad/exportProject'
import { applyParams } from '../src/core/sketch/params'
import { syncFeatures } from '../src/core/sketch/features'
import { normalizeCase } from '../src/core/case/types'
import { stackupOf } from '../src/core/stackup'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const why = async (f: () => unknown): Promise<string> => { try { await f(); return '' } catch (e) { return (e as Error).message } }

async function main() {
  const demo = importBoard('demo.kicad_pcb', new Uint8Array(readFileSync('resources/demo.kicad_pcb'))), doc = JSON.parse(saveProject(demo)) as { board: Record<string, unknown> }

  console.log('Projektdatei mit falschen Zusatzangaben')
  const junk: unknown[] = [null, 5, 'x', [], [null], {}, { a: null, 'Edge.Cuts': null }, { a: 5, 'Edge.Cuts': 5, status: 5, id: 5, rev: 5, title: 5 }, { a: {}, 'Edge.Cuts': {}, id: {}, rev: {}, title: {}, date: {}, parts: {}, status: { a: {} } }, [{}], JSON.parse('{"__proto__":{"x":1},"constructor":1}')]
  const use = (b: Board) => {
    exportKicadPcb(b); exportKicadProject(b); applyBringupState(bringupChecklist(b), b.bringup); applyParams(b); syncFeatures(b); stackupOf(b); assemblyPlan(b, 'top', { project: 'x', rev: '', date: '', author: '' })
    for (const v of [b.titleBlock?.rev, b.titleBlock?.title, b.titleBlock?.author, b.release?.rev, b.release?.date, ...Object.values(b.textVars ?? {})]) if (v !== undefined && typeof v !== 'string') throw new Error('Angabe ist kein Text: ' + JSON.stringify(v))
  }
  for (const k of ['stackup', 'pairTargets', 'cplRot', 'cplZero', 'sketches', 'params', 'textVars', 'titleBlock', 'bringup', 'release', 'look', 'maskExpansion', 'models3d', 'stepData', 'logos', 'source', 'bench', 'inputs', 'approvals', 'case']) {
    const bad: string[] = []
    for (const j of junk) { const m = await why(() => use(loadProject(JSON.stringify({ ...doc, board: { ...doc.board, [k]: j } })))); if (m) bad.push(`${JSON.stringify(j)}: ${m}`) }
    ok(!bad.length, `${k}: ${junk.length} unbrauchbare Inhalte stören nichts ${bad.slice(0, 2).join(' | ')}`)
  }
  const partJunk: Record<string, unknown> = { props: { LCSC: 5, a: null }, models: [null, 'x', { path: 5 }], solids: [null], found: 5, body: {}, height: 'x', descr: 7, role: {}, texts: [{ at: { x: 0, y: 0 }, text: 'x', size: 1, glyphs: 5 }] }
  for (const [k, v] of Object.entries(partJunk)) { const d = structuredClone(doc), f = (d.board.footprints as Record<string, unknown>[])[0]; f[k] = v; const m = await why(() => use(loadProject(JSON.stringify(d)))); ok(!m, `Bauteilangabe ${k} ${m}`) }
  { const d = structuredClone(doc), p = (d.board.footprints as { pads: Record<string, unknown>[] }[])[0].pads; Object.assign(p[0], { drill: 'x', poly: 5, join: 5, clearance: {} }); const b = loadProject(JSON.stringify(d)), q = b.footprints[0].pads[0]
    ok(!q.drill && !q.poly && !q.join && q.clearance === undefined && b.warnings.some(w => /4 Einträge der Projektdatei/.test(w)), 'unbrauchbare Angaben am Pad fallen weg und werden gemeldet') }
  { const sk = { points: [{ id: 1, x: 0, y: 0 }, { id: 2, x: 5, y: 0 }], entities: [{ id: 3, t: 'line', a: 1, b: 2 }, { id: 4, t: 'line', a: 1, b: 99 }], constraints: [{ id: 5, t: 'horizontal', l: 3 }, { id: 6, t: 'equal', e1: 3, e2: 4 }], next: 7 }, b = loadProject(JSON.stringify({ ...doc, board: { ...doc.board, sketches: { 'Edge.Cuts': sk } } })), s = b.sketches!['Edge.Cuts']
    ok(s.entities.length === 1 && s.constraints.length === 1 && s.next === 7, 'Skizze: Element ohne Punkt und die Bedingung daran fallen weg, der Rest bleibt') }
  { const text = { id: 't', text: 'A', face: 'top', u: 0, v: 0, size: 4, rot: 0, depth: 0.6, mode: 'raised', separate: false }, vent = { id: 'v', face: 'top', u: 0, v: 0, n: 1e9, w: 2, l: 20, pitch: 4, along: 'u' }
    const c = normalizeCase({ shape: 'rect', texts: [null, {}, text], vents: [5, vent], addons: [{}], foreign: 5, fan: 'x', feet: { on: 'ja', inset: 8 }, colors: { base: {}, lid: '#fff' }, domes: { a: null, b: { on: false } } })
    ok(JSON.stringify(c.texts) === JSON.stringify([text]) && c.vents.length === 1 && c.vents[0].n === 200 && !c.addons.length && !c.foreign && !c.fan && c.feet.on === true && c.feet.inset === 8 && typeof c.colors.base === 'string' && c.colors.lid === '#fff' && Object.keys(c.domes).join() === 'b', 'Gehäuse: unlesbare Einträge fallen weg, eine Milliarde Schlitze wird begrenzt') }
  { const full = { ...demo, titleBlock: { title: 'T', rev: 'B' }, textVars: { REV: '1' }, cplRot: { X: 90 }, params: [{ name: 'a', expr: '2' }], look: { mask: 'black' }, pairTargets: { P: { ohm: 90 } }, bringup: { status: { x: 'done' as never }, notes: { x: '3,3' } } } as Board, b = loadProject(saveProject(full))
    ok((['titleBlock', 'textVars', 'cplRot', 'params', 'look', 'pairTargets', 'bringup', 'models3d', 'texts'] as const).every(k => JSON.stringify(b[k]) === JSON.stringify(full[k])) && b.warnings.length === full.warnings.length, 'gültige Angaben bleiben unverändert') }

  console.log('Stand eines Freigabebündels')
  const st: ReleaseState = { rev: 'A', date: '2026-01-01T00:00:00Z', parts: { R1: ['1k', 'R', '', 'top', 1, 2, 0, 0] }, files: { a: 'x' }, facts: { b: 'y' } }
  ok(!!cleanRelease(st) && [{ ...st, rev: {} }, { ...st, date: 'x' }, { ...st, parts: { R1: 5 } }, { ...st, parts: { R1: ['1k', 'R', '', 'top', 'a', 2, 0, 0] } }, { ...st, facts: { b: {} } }, null, 5].every(x => cleanRelease(x) === null), 'nur ein vollständiger Stand gilt als Vergleich')
  ok(releaseDiff(st, { ...st, parts: { ...st.parts, constructor: ['1k', 'R', '', 'top', 1, 2, 0, 0] } as unknown as ReleaseState['parts'] }).some(x => /Neue Bauteile \(1\): constructor/.test(x)), 'ein Bauteil namens „constructor“ ist ein gewöhnliches Bauteil')
  const o = await openPackage(zipSync({ 'Stand.json': strToU8(JSON.stringify({ boardlab: 'Freigabe', ...st, parts: { R1: { x: 1 } } })), 'a.gbr': strToU8('%MOMM*%') }))
  ok(!o.state && o.files.length === 2, 'Bündel mit unbrauchbarem Stand gilt als fremdes Paket')

  console.log('Fertigungspakete')
  const names = packageFiles(zipSync({ '../../boese.gbr': strToU8('a'), 'C:/Windows/x.gbr': strToU8('b'), 'CON': strToU8('c'), '__proto__': strToU8('d') }))
  ok(names.length >= 3 && names.every(f => typeof f.content === 'string') && !('x' in {}), 'Namen mit ../, Laufwerk und Gerätenamen sind nur Namen')
  const bomb = zipSync({ 'a.gbr': new Uint8Array(60e6) }, { level: 9 })
  ok(/anwachsen/.test(await why(() => openPackage(bomb))), `Zip-Bombe (${Math.round(bomb.length / 1000)} kB) wird abgelehnt`)
  { // Verzeichnis nennt 10 Byte, gepackt sind viel mehr
    const z = zipSync({ 'a.gbr': new Uint8Array(5e6).fill(65) }), v = new DataView(z.buffer, z.byteOffset, z.byteLength); let e = z.length - 22; while (v.getUint32(e, true) !== 0x06054b50) e--
    v.setUint32(v.getUint32(e + 16, true) + 24, 10, true); const m = await why(() => openPackage(z)); ok(/beschädigt/.test(m), 'gelogene Größe im Verzeichnis: beschädigt') }
  { const z = zipSync({ 'a.gbr': strToU8('%MOMM*%'.repeat(400)), 'b.drl': strToU8('M48\nM30') }), rnd = (n: number) => (n * 1103515245 + 12345) >>> 0; let s = 7, bad = 0
    for (let k = 0; k < 400; k++) { const q = z.slice(0, k % 3 ? z.length : (s = rnd(s)) % z.length); for (let i = 0; i < 4; i++) { s = rnd(s); if (q.length) q[(s >>> 8) % q.length] = s >>> 24 } try { await openPackage(q) } catch (e) { if (!(e instanceof Error) || /undefined|not a function|Cannot read/.test(e.message)) bad++ } }
    ok(!bad, '400 verstümmelte Archive: lesbar oder klare Meldung') }

  { const g = gzipSync(new Uint8Array(3e6)), lie = g.slice(); new DataView(lie.buffer).setUint32(lie.length - 4, 4e9, true)
    ok(gunzipMax(g).length === 3e6 && /beschädigt/.test(await why(() => gunzipMax(lie))) && /zu groß/.test(await why(() => gunzipMax(g, { left: 1e6 }))), 'EasyEDA-Datei: gepackter Stand mit gelogener Größe oder über der Grenze wird abgelehnt') }
  { const g = gzipSync(new Uint8Array(200e6)), lie = g.slice(), harm = gzipSync(new Uint8Array(3e6).map((_, i) => i * i >> 3)); new DataView(lie.buffer).setUint32(lie.length - 4, 1000, true); harm[harm.length >> 1] ^= 4
    const budget = { left: 600e6 }, t0 = performance.now(), m = await why(() => gunzipMax(lie, budget)), ms = performance.now() - t0
    ok(/beschädigt/.test(m) && ms < 500 && /beschädigt/.test(await why(() => gunzipMax(harm))), `Zip-Bombe mit klein gelogener Größe: Abbruch beim Auspacken nach ${ms.toFixed(0)} ms; veränderte Daten fallen auf, statt still gekürzt zu werden`) }
  { const dir = mkdtempSync(join(tmpdir(), 'boardlab-fremd-')), pro = join(dir, 'projekt'), out = join(dir, 'draussen'); mkdirSync(join(pro, 'pcb'), { recursive: true }); mkdirSync(out)
    writeFileSync(join(pro, 'x.eprj3'), '{}'); writeFileSync(join(pro, 'pcb', 'a.epcb2'), 'a'); writeFileSync(join(out, 'geheim.epcb2'), 'geheim')
    try { symlinkSync(out, join(pro, 'pcb', 'link'), 'junction'); symlinkSync(pro, join(pro, 'pcb', 'kreis'), 'junction'); const z = eprj3Board(join(pro, 'x.eprj3'))!; ok(Object.keys(unzipSync(z.bytes)).sort().join() === 'pcb/a.epcb2,x.eprj3', 'Ordnerprojekt: Verknüpfungen nach draußen und im Kreis werden nicht verfolgt') } finally { rmSync(dir, { recursive: true, force: true }) } }

  console.log('Fertigungsdateien, die sich selbst vervielfachen')
  const timed = async (f: () => unknown): Promise<[string, number]> => { const t = Date.now(), m = await why(f); return [m, Date.now() - t] }, HEAD = '%FSLAX46Y46*%%MOMM*%%ADD10C,0.1*%'
  let nest = HEAD, prev = 10; for (let k = 11; k < 24; k++) { nest += `%ABD${k}*%D${prev}*` + 'X0Y0D03*'.repeat(10) + '%AB*%'; prev = k } nest += `D${prev}*X0Y0D03*M02*`
  let [m, ms] = await timed(() => readGerber(nest)); ok(/Wiederholungen/.test(m) && ms < 15000, `verschachtelte Blenden (${nest.length} Zeichen → 10^13 Punkte) werden abgelehnt, ${ms} ms`)
  ;[m, ms] = await timed(() => readGerber(HEAD + '%SRX99999Y99999I1J1*%D10*X0Y0D03*%SR*%M02*')); ok(/Wiederholungen/.test(m) && ms < 15000, `Wiederholung X99999Y99999 wird abgelehnt, ${ms} ms`)
  ;[m, ms] = await timed(() => readDrill('M48\nMETRIC\nT1C0.3\n%\nT1\nX0Y0\nR999999999X1\nM30')); ok(/Wiederholungen/.test(m) && ms < 3000, `Bohrdatei R999999999 wird abgelehnt, ${ms} ms`)
  const odd = readGerber(HEAD + '%ADD11P,1X1000000000*%%AMZ*6,0,0,9,0,0,1000000000,0.1,1,0*%%ADD12Z*%D11*X0Y0D03*M02*'); ok(odd.unknown.length === 2, `unmögliche Eckenzahl und Ringzahl gelten als nicht gelesen (${odd.unknown.join(' | ')})`)
  const fine = readGerber(HEAD + '%ABD11*%D10*X0Y0D03*%AB*%%SRX3Y4I1J1*%D11*X0Y0D03*%SR*%M02*'); ok(fine.objects.length === 12 && !fine.unknown.length, 'gewöhnliche Wiederholung und Blendenblock bleiben lesbar')

  console.log('Namen in Berichten und Zeichnungen')
  const EVIL = `</text></title><script>alert(1)</script><img src=x onerror='alert(2)'>"&`, b: Board = { ...demo, name: EVIL, nets: demo.nets.map((n, i) => i ? n + EVIL : n), footprints: demo.footprints.map((f, i) => i < 4 ? { ...f, ref: `R${i}${EVIL}`, value: EVIL } : f) }
  const plan = assemblyPlan(b, 'top', { project: EVIL, rev: EVIL, date: EVIL, author: EVIL }).svg, pdf = new TextDecoder('latin1').decode(svgPdf([plan], EVIL).bytes)
  const curve = { title: EVIL, note: EVIL, xLabel: EVIL, xUnit: EVIL, x: [0, 1, 2], series: [{ label: EVIL, unit: EVIL, y: [0, 1, 2] }] }
  const html: [string, string][] = [['Bestückungsplan', plan], ['Inbetriebnahme', bringupHtml(bringupChecklist(b))], ['Verlauf', curveSvg(curve)], ['Bericht des Prüfstands', simReportHtml({ ...REPORT, name: EVIL, notes: [EVIL], findings: REPORT.findings.map(f => ({ ...f, title: EVIL, text: EVIL, from: EVIL })), parts: [{ ref: EVIL, value: EVIL, status: 'nicht simuliert', model: EVIL }], curves: [curve], spreads: [{ label: EVIL, unit: EVIL, nominal: 1, lo: 0, hi: 2, runs: 3, failed: 0 }] })]]
  for (const [n, t] of html) ok(!/<script|<img/i.test(t) && /&(lt|#60);(\/text|script)/.test(t), `${n}: fremde Namen bleiben Text`)
  ok(!/<script|\/JavaScript|\/URI/.test(pdf) && pdf.startsWith('%PDF-'), 'PDF: fremde Namen stehen nur als Zeichencodes darin')
  const calc: Board = { ...demo, footprints: demo.footprints.map((f, i) => i ? f : { ...f, value: `=HYPERLINK("http://x","y")` }) }, p = await fabPackage(calc, { dx: 0.3 }), bom = p.data.find(f => /_BOM_JLC/.test(f.name))!.content
  ok(!/(^|,|")=HYPERLINK/m.test(bom), 'Tabelle: ein Wert mit = am Anfang wird keine Formel')

  console.log(failed ? `\n${failed} FEHLER` : '\nAlles in Ordnung.')
  process.exit(failed ? 1 : 0)
}
const REPORT: SimReportInput = {
  name: 'Netzteil <b>x</b>', date: '25. Dezember 2026', load: 'max', state: { loads: [{ net: '+3V3', typ: 0.02 }] },
  snap: { ambient: 40, nets: [{ net: '+3V3', volts: 3.3, ohms: 1, state: 'bestimmt', amps: 0.02, missing: ['U2'] }, { net: 'SIG"><script>', volts: NaN, ohms: Infinity, state: 'schwebend', why: 'kein Gleichstrompfad' }], rails: [{ net: '+3V3', from: 'Regler', ref: 'U1', set: 3.3, volts: 3.3, amps: 0.02, missing: ['U2'], state: 'unknown', why: 'Strom von U2 fehlt.' }], parts: [], heat: [{ ref: 'U9', value: 'ABC', watts: 0.5, tMax: 125, state: 'unknown', why: 'Wärmewiderstand nicht bekannt' }], stress: [], notes: [], basis: { method: 'Knotenanalyse', inputs: [{ name: 'Durchlassspannung von D1', value: '0,7 V', trust: 'geschaetzt' }], limits: ['Nur typische Werte'] } },
  findings: [{ id: 'x', state: 'warn', area: 'Versorgung', title: 'Regler knapp', text: 'Kaum Reserve.', value: '0,2 V', limit: 'mindestens 1,1 V', from: 'Reglermodell', fixes: [{ label: 'Einspeisung VIN mit 9 V', change: { kind: 'source', net: 'VIN', to: 9 }, before: '3,1 V', after: '3,3 V', state: 'ok' }] }, { id: 'missing', state: 'unknown', area: 'Versorgung', title: 'Strom von U2 fehlt', text: 'Keine Angabe.' }], sources: [{ net: 'VIN', v: 12, how: 'vorgegeben', assumed: false }],
  parts: [{ ref: 'U2', value: 'XYZ', status: 'nicht simuliert', model: 'kein Modell' }],
  tried: [{ t: { id: '1', kind: 'value', ref: 'R1', from: '1k', to: '2k' }, effects: [{ what: '+3V3', unit: 'V', a: 3.3, b: 3.1, rank: 1 }] }],
  curves: [{ title: 'Einschalten </svg><script>', xLabel: 'Zeit', xUnit: 's', x: [0, 1e-3, 2e-3], series: [{ label: 'U(<i>)', unit: 'V', y: [0, 3, 3.3] }] }], spreads: [{ label: '+3V3', unit: 'V', nominal: 3.3, lo: 3.21, hi: 3.39, runs: 200, failed: 0 }],
  copper: [{ net: '+3V3', state: 'unknown', amps: 0.02, atLeast: ['U2'], w: 0.2, cap: 0.9, drop: { v: 0.001, bound: true, lo: 0.0004, hi: 0.0012 }, why: '' }]
}
void main()
