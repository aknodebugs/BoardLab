// Freigabepaket prüfen (Prüfnetzliste IPC-D-356A, Gerber-Jobdatei, X2-Attribute, Lotpasten-Regeln):  npx tsx tests/fabdata.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { isPin, type Board, type Footprint, type Graphic, type Pad, type Pour, type Vec2 } from '../src/core/model'
import { exportGerbers, fabOptionsFor, IPC356_ROLE, GBRJOB_ROLE } from '../src/core/export/gerber'
import { exportIpc356, readIpc356 } from '../src/core/export/ipc356'
import { fileAttributes } from '../src/core/export/gbrjob'
import { padsWithoutPaste, pasteApertures, padArea } from '../src/core/export/paste'
import { renderGerber } from '../src/core/export/gerberRead'
import { Raster } from '../src/core/raster'
import { refillZones } from '../src/core/edit/pour'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { runDrc } from '../src/core/drc'
import { verifyFab } from '../src/core/export/verify'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }

const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const pads = demo.footprints.flatMap(f => f.pads)
const date = new Date('2026-12-05T10:00:00Z')

// ---------- IPC-D-356A ----------
{
  const txt = exportIpc356(demo, { date, units: 'mm' })
  const lines = txt.split('\n').filter(l => l)
  const recLines = lines.filter(l => /^3[12]7/.test(l))
  const points = pads.filter(p => p.drill || isPin(p)), npth = lines.filter(l => l.startsWith('367'))
  ok(recLines.length + npth.length === points.length + demo.vias.length && points.length < pads.length, `IPC-356: ${recLines.length + npth.length} Testsätze = ${points.length} Pads + ${demo.vias.length} Vias; reine Schablonenöffnungen sind keine Testpunkte`)
  ok(npth.length === pads.filter(p => p.type === 'np_thru').length && npth.every(l => l.slice(3, 17).trim() === 'N/C' && l[37] === 'U'), 'IPC-356: Löcher ohne Hülse als Satz 367, nicht durchkontaktiert')
  ok(lines[lines.length - 1] === '999', 'IPC-356: endet mit 999')
  ok(lines.some(l => l === 'P  UNITS CUST 1') && lines.some(l => /^P  JOB   \S/.test(l)) && lines.some(l => l === 'P  VER   IPC-D-356A'), 'IPC-356: Kopf mit JOB, UNITS CUST 1 (mm) und VER')
  ok(lines.every(l => l.length <= 80), 'IPC-356: keine Zeile länger als 80 Zeichen')
  const { records } = readIpc356(txt)
  const netNames = new Set(records.map(r => r.net))
  const connected = [...new Set(pads.map(p => p.net).filter(n => n > 0))].map(n => demo.nets[n])
  const missing = connected.filter(n => !netNames.has(n))
  ok(missing.length === 0, `IPC-356: alle ${connected.length} verbundenen Netze vorhanden${missing.length ? ' – fehlen: ' + missing.join(', ') : ''}`)
  ok(records.filter(r => r.net === 'N/C').length === points.filter(p => !p.net).length, 'IPC-356: unverbundene Pads und Montagelöcher als N/C')
  // Spalten (1-basiert): Satz 327
  const smd = recLines.find(l => l.startsWith('327') && l[26] === '-')!
  const col = (l: string, a: number, b = a) => l.slice(a - 1, b)
  ok(!!smd && col(smd, 33, 38).trim() === '' && col(smd, 39) === 'A' && col(smd, 42) === 'X' && /[+-]/.test(col(smd, 43)) && col(smd, 50) === 'Y' && col(smd, 58) === 'X' && col(smd, 63) === 'Y' && col(smd, 68) === 'R' && col(smd, 73) === 'S', `IPC-356: Spalten im SMD-Satz stimmen („${smd?.trimEnd()}")`)
  const via = recLines.find(l => col(l, 21, 26).trim() === 'VIA')!
  ok(!!via && col(via, 1, 3) === '317' && col(via, 32) === 'M' && col(via, 33) === 'D' && col(via, 38) === 'P' && col(via, 39, 41) === 'A00', `IPC-356: Via-Satz 317 mit M, Bohrung und Zugang A00 („${via?.trimEnd()}")`)
  // Positionen
  const u1 = demo.footprints.find(f => f.ref === 'U1')!.pads[0]
  const r = records.find(x => x.ref === 'U1' && x.pin === u1.num)!
  ok(!!r && Math.abs(r.x - u1.at.x) < 0.001 && Math.abs(r.y - u1.at.y) < 0.001 && r.access === 1 && r.mask === 2, `IPC-356: U1 Pin ${u1.num} an der richtigen Stelle, Zugang oben, Lötstopp offen oben`)
  const j2 = records.filter(x => x.ref === 'J2')
  ok(j2.length === 5 && j2.every(x => x.type === '317' && x.plated && Math.abs((x.drill ?? 0) - 1.0) < 0.001 && x.mask === 0), 'IPC-356: Stiftleiste J2 als 317, durchkontaktiert, Bohrung 1,0 mm, beidseitig frei')
  // langer Netzname → Alias
  const long: Board = { ...demo, nets: demo.nets.map(n => n === 'USB_DP' ? '/USB/D_PLUS_SIGNAL_LONG' : n) }
  const lt = exportIpc356(long, { date }), lr = readIpc356(lt)
  ok(/^P  NNAME1\s+\/USB\/D_PLUS_SIGNAL_LONG$/m.test(lt) && lr.records.some(x => x.net === '/USB/D_PLUS_SIGNAL_LONG') && /^3[12]7NNAME1 {8}/m.test(lt) && lr.aliases.get('NNAME1') === '/USB/D_PLUS_SIGNAL_LONG', 'IPC-356: Netzname über 14 Zeichen über Alias NNAME1 (P-Satz), der Leser setzt ihn wieder ein')
  const inch = readIpc356(exportIpc356(demo, { date }))
  ok(inch.units === 'inch' && Math.abs(inch.records[0].x - records[0].x) < 0.003, 'IPC-356: Standard ist Zoll (UNITS CUST 0, wie KiCad) und liefert dieselben Koordinaten')
}

// ---------- Paket: X2, Jobdatei, Gegenprüfung ----------
{
  const files = exportGerbers(demo, { ...fabOptionsFor(demo), date })
  const gerbers = files.filter(f => /^%TF\./m.test(f.content))
  const jobOf = (b: Board) => JSON.parse(exportGerbers(b, { ...fabOptionsFor(b), date }).find(f => f.role === GBRJOB_ROLE)!.content).GeneralSpecs.Finish
  ok(jobOf({ ...demo, look: undefined }) === undefined && jobOf({ ...demo, look: { finish: 'enig' } }) === 'ENIG' && jobOf({ ...demo, look: { finish: 'hasl' } }) === 'HAL lead-free', 'Jobdatei nennt die gewählte Oberfläche, sonst keine')
  ok(files.some(f => f.name.endsWith('.ipc') && f.role === IPC356_ROLE) && files.some(f => f.name.endsWith('.gbrjob') && f.role === GBRJOB_ROLE), 'Paket enthält Prüfnetzliste (.ipc) und Jobdatei (.gbrjob)')
  const x2 = gerbers.every(f => ['%TF.GenerationSoftware,BoardLab,', '%TF.CreationDate,2026-12-05T', '%TF.SameCoordinates', '%TF.FileFunction,', '%TF.FilePolarity,'].every(s => f.content.includes(s)))
  ok(gerbers.length >= 8 && x2, `X2-Kopf (GenerationSoftware, CreationDate, SameCoordinates, FileFunction, FilePolarity) in allen ${gerbers.length} Gerber-Dateien`)
  ok(gerbers.every(f => f.content.indexOf('%TF.') < f.content.indexOf('%FSLA')), 'X2-Attribute stehen vor dem Formatbefehl')
  const job = JSON.parse(files.find(f => f.role === GBRJOB_ROLE)!.content)
  const listed = new Map<string, string>(job.FilesAttributes.map((a: { Path: string; FileFunction: string }) => [a.Path, a.FileFunction]))
  ok(gerbers.every(f => listed.get(f.name) === fileAttributes(f.content)!.fileFunction), `Jobdatei: alle ${gerbers.length} Gerber mit ihrer FileFunction`)
  ok(files.filter(f => /DRL$/.test(f.name)).every(f => listed.has(f.name)), 'Jobdatei: Bohrdateien aufgeführt')
  ok(job.Header.GenerationSoftware.Application === 'BoardLab' && /^2026-12-05T/.test(job.Header.CreationDate), 'Jobdatei: Header mit GenerationSoftware und CreationDate')
  ok(job.GeneralSpecs.LayerNumber === 2 && Math.abs(job.GeneralSpecs.BoardThickness - 1.6) < 1e-6 && Math.abs(job.GeneralSpecs.Size.X - 72) < 0.01 && Math.abs(job.GeneralSpecs.Size.Y - 46) < 0.01, 'Jobdatei: 2 Lagen, 1,6 mm, 72 × 46 mm')
  ok(job.DesignRules[0].MinLineWidth > 0 && job.DesignRules[0].TrackToTrack > 0, 'Jobdatei: Entwurfsregeln (Bahnbreite, Abstand)')
  const types = job.MaterialStackup.map((m: { Type: string }) => m.Type).join(',')
  ok(types === 'Legend,SolderMask,Copper,Dielectric,Copper,SolderMask,Legend', `Jobdatei: Lagenaufbau ${types}`)
  const res = verifyFab(demo, files, fabOptionsFor(demo))
  for (const r of res.filter(r => !r.ok || r.role === IPC356_ROLE || r.role === GBRJOB_ROLE)) console.log(`       ${r.file}: ${r.detail}`)
  ok(res.every(r => r.ok), `Gegenprüfung: alle ${res.length} Dateien bestehen`)
  const broken = files.map(f => f.role === IPC356_ROLE ? { ...f, content: f.content.split('\n').filter((l, i) => !(i === 20)).join('\n') } : f)
  ok(!verifyFab(demo, broken, fabOptionsFor(demo)).find(r => r.role === IPC356_ROLE)!.ok, 'Gegenprüfung: Netzliste mit fehlendem Testsatz fällt durch')
}

// ---------- Lotpaste ----------
{
  const tpl = demo.footprints.find(f => f.ref === 'U1')!
  const mk = (ref: string, lib: string, at: { x: number; y: number }, rot: number, list: { num: string; x: number; y: number; w: number; h: number }[], extra: Partial<Footprint> = {}): Footprint => ({
    ...tpl, ref, lib, at, rot, dnp: false, role: undefined, ...extra,
    pads: list.map(q => ({ num: q.num, type: 'smd', shape: 'rect', at: { x: at.x + q.x, y: at.y + q.y }, local: { x: q.x, y: q.y }, rot, size: { x: q.w, y: q.h }, rratio: 0, layers: ['F.Cu', 'F.Paste', 'F.Mask'], net: 1 } as Pad))
  })
  const qfnPads = [...Array.from({ length: 8 }, (_, i) => ({ num: String(i + 1), x: -2.45, y: (i - 3.5) * 0.5, w: 0.8, h: 0.25 })), { num: '33', x: 0, y: 0, w: 3.45, h: 3.45 }]
  const qfn = mk('U9', 'Package_DFN_QFN:QFN-32-1EP_5x5mm_P0.5mm_EP3.45x3.45mm', { x: 120, y: 70 }, 0, qfnPads)
  const qfnRot = mk('U10', 'Package_DFN_QFN:QFN-32-1EP_5x5mm_P0.5mm_EP3.45x3.45mm', { x: 130, y: 70 }, 30, qfnPads)
  const fid = mk('FID1', 'Fiducial:Fiducial_1mm_Mask2mm', { x: 140, y: 70 }, 0, [{ num: '1', x: 0, y: 0, w: 1, h: 1 }])
  const tp = mk('TP1', 'TestPoint:TestPoint_Pad_D1.0mm', { x: 145, y: 70 }, 0, [{ num: '1', x: 0, y: 0, w: 1, h: 1 }])
  const dnp = mk('R99', 'Resistor_SMD:R_0603_1608Metric', { x: 150, y: 70 }, 0, [{ num: '1', x: -0.8, y: 0, w: 0.8, h: 0.95 }, { num: '2', x: 0.8, y: 0, w: 0.8, h: 0.95 }], { dnp: true })
  const b: Board = { ...demo, footprints: [...demo.footprints, qfn, qfnRot, fid, tp, dnp] }
  const aps = pasteApertures(b)
  for (const ref of ['U9', 'U10']) {
    const ep = aps.find(a => a.ref === ref && a.pad.num === '33')!
    const sum = ep.apertures.reduce((s, q) => s + q.size.x * q.size.y, 0) / padArea(ep.pad)
    const inside = ep.apertures.every(q => { const d = { x: q.at.x - ep.pad.at.x, y: q.at.y - ep.pad.at.y }; return Math.hypot(d.x, d.y) < 3.45 / Math.SQRT2 })
    ok(ep.windowed && ep.apertures.length >= 4 && sum >= 0.5 && sum <= 0.65 && inside, `Paste: Wärmepad ${ref} (${ref === 'U10' ? '30° gedreht' : 'gerade'}) als Fenstergitter ${ep.apertures.length} Öffnungen, Bedeckung ${(sum * 100).toFixed(0)} %`)
  }
  ok(aps.filter(a => a.ref === 'U9' && a.pad.num !== '33').every(a => !a.windowed && a.apertures.length === 1 && a.apertures[0].size.x === 0.8), 'Paste: Signalpads des QFN 1:1')
  // DPAK: vier Fenster aus der Datei gelten unverändert; ohne eigene Fenster teilt BoardLab die Fahne auf
  const own4 = aps.filter(a => a.ref === 'Q1' && a.pad.num !== '1' && a.pad.num !== '3').flatMap(a => a.apertures)
  ok(own4.length === 4 && own4.every(q => Math.abs(q.size.x * q.size.y - 3.05 * 2.75) < 1e-6), `Paste: DPAK-Fahne Q1 behält die ${own4.length} Fenster der Datei`)
  const plain = pasteApertures({ ...demo, footprints: demo.footprints.map(f => f.ref !== 'Q1' ? f : { ...f, pads: f.pads.filter(p => p.num).map(p => p.num === '2' ? { ...p, layers: [...p.layers, 'F.Paste'] } : p) }) })
  const q1 = plain.find(a => a.ref === 'Q1' && a.pad.num === '2')!
  ok(q1.windowed && q1.coverage >= 0.5 && q1.coverage <= 0.65, `Paste: DPAK-Fahne ohne eigene Fenster aufgeteilt (${q1.apertures.length} Öffnungen, ${(q1.coverage * 100).toFixed(0)} %)`)
  ok(!aps.find(a => a.ref === 'C1')!.windowed && !aps.find(a => a.ref === 'R1')!.windowed, 'Paste: zweipolige große Pads (Elko C1, 2512 R1) bleiben voll')
  const thtRefs = demo.footprints.filter(f => f.pads.every(p => p.type !== 'smd')).map(f => f.ref)
  ok(thtRefs.length > 0 && !aps.some(a => a.pad.type !== 'smd' || thtRefs.includes(a.ref)), `Paste: keine Paste auf Durchsteck-Pads (${thtRefs.filter(Boolean).join(', ')})`)
  ok(!aps.some(a => ['FID1', 'TP1', 'R99'].includes(a.ref)), 'Paste: keine Paste auf Passermarke, Prüfpunkt und DNP-Teil')
  const shrunk = pasteApertures(demo, { pasteMargin: -0.05 }).find(a => a.ref === 'R2')!
  ok(Math.abs(shrunk.apertures[0].size.x - (shrunk.pad.size.x - 0.1)) < 1e-9, 'Paste: Rand −0,05 mm verkleinert die Öffnung je Seite')
  const own = pasteApertures({ ...demo, footprints: demo.footprints.map(f => f.ref === 'R3' ? { ...f, pads: f.pads.map(p => ({ ...p, pasteMargin: -0.1 })) } : f) }).find(a => a.ref === 'R3')!
  ok(Math.abs(own.apertures[0].size.y - (own.pad.size.y - 0.2)) < 1e-9, 'Paste: eigener Pasten-Rand des Pads hat Vorrang')
  // Export und Gegenprüfung der Pastendatei mit Fenstergitter
  const files = exportGerbers(b, { ...fabOptionsFor(b), date })
  const gtp = files.find(f => f.name.endsWith('.GTP'))!
  const res = verifyFab(b, [gtp], fabOptionsFor(b))[0]
  ok(res.ok, `Pastendatei mit Fenstergittern besteht die Gegenprüfung (${res.detail})`)
}

// ---------- Eigene Schablonenöffnungen der Footprints (LCSC, KiCad-Wärmepads) ----------
{
  const rect = (x: number, y: number, w: number, h: number): Vec2[] => [{ x: x - w / 2, y: y - h / 2 }, { x: x + w / 2, y: y - h / 2 }, { x: x + w / 2, y: y + h / 2 }, { x: x - w / 2, y: y + h / 2 }]
  const pad = (num: string, x: number, y: number, w: number, h: number, layers: string[], more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x: 0, y: 0 }, rot: 0, rratio: 0, size: { x: w, y: h }, layers, net: 1, ...more })
  const fill = (layer: string, pts: Vec2[]): Graphic => ({ layer, shape: { t: 'poly', pts, fill: true, w: 0 } })
  const fp = (ref: string, lib: string, pads: Pad[], graphics: Graphic[] = [], more: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib, at: pads[0].at, rot: 0, side: 'top', pads, graphics, localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...more })
  const noP = ['F.Cu', 'F.Mask'], all = ['F.Cu', 'F.Paste', 'F.Mask']
  const c0805 = (ref: string, x: number, more: Partial<Footprint> = {}) => fp(ref, 'EasyEDA:C0805', [pad('1', x - 1, 5, 1, 1.4, noP), pad('2', x + 1, 5, 1, 1.4, noP)], [fill('F.Paste', rect(x - 1, 5, 0.8, 1.2)), fill('F.Paste', rect(x + 1, 5, 0.8, 1.2))], more)
  const qfn = fp('U1', 'Package_DFN_QFN:QFN-8-1EP', [pad('1', 20, 12, 0.3, 0.8, all), pad('9', 20, 15, 4, 4, noP), ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => pad('', 20 + a, 15 + b, 1.7, 1.7, ['F.Paste']))])
  const big = fp('U2', 'Power:TO-263', [pad('1', 30, 15, 6, 6, noP), pad('', 30, 15, 5, 5, ['F.Paste'])])
  const pip = fp('J1', 'Conn:PinInPaste', [pad('1', 10, 20, 2, 2, [...noP, 'F.Paste'], { type: 'thru', shape: 'circle', drill: { d: 1 } })])
  const b: Board = { ...emptyBoard('Paste', 40, 30), nets: ['', 'A'], footprints: [c0805('C1', 5), c0805('C2', 12, { dnp: true }), qfn, big, pip], graphics: [fill('F.Paste', rect(35, 25, 1, 1))] }
  const aps = pasteApertures(b), of = (ref: string) => aps.filter(a => a.ref === ref), sum = (l: typeof aps) => l.flatMap(a => a.apertures).reduce((s, p) => s + padArea(p), 0)
  ok(of('C1').length === 2 && Math.abs(sum(of('C1')) - 2 * 0.8 * 1.2) < 1e-6 && of('C1').every(a => a.pad.num !== '' && Math.abs(a.coverage - 0.96 / 1.4) < 1e-6), 'Paste: gezeichnete Öffnungen eines LCSC-Footprints kommen in die Schablone, je Pad zugeordnet')
  ok(!of('C2').length, 'Paste: gezeichnete Öffnungen eines nicht bestückten Teils bleiben weg')
  const ep = of('U1').find(a => a.pad.num === '9')!
  ok(!!ep && ep.apertures.length === 4 && !ep.windowed && Math.abs(ep.coverage - 4 * 1.7 * 1.7 / 16) < 1e-6, 'Paste: vier eigene Fenster im Wärmepad gelten 1:1')
  ok(of('U2').length === 1 && of('U2')[0].apertures.length === 1 && Math.abs(sum(of('U2')) - 25) < 1e-6, 'Paste: große eigene Öffnung wird nicht noch einmal in Fenster geteilt')
  ok(of('J1').length === 1, 'Paste: Durchsteckpad mit ausdrücklicher Paste (Pin-in-Paste) bleibt')
  ok(aps.some(a => !a.ref && Math.abs(sum([a]) - 1) < 1e-6), 'Paste: Zeichnung auf der Pastenlage der Platine wird übernommen')
  const files = exportGerbers(b, { ...fabOptionsFor(b), date }), ras = new Raster(800, 600, 0, 0, 20)
  renderGerber(files.find(f => f.name.endsWith('.GTP'))!.content, ras)
  const mm2 = ras.data.reduce((s, v) => s + (v ? 1 : 0), 0) / 400
  ok(Math.abs(mm2 - sum(aps)) < 0.4, `Paste: Gerber enthält ${mm2.toFixed(2)} mm² Öffnung (erwartet ${sum(aps).toFixed(2)})`)
  ok(verifyFab(b, files, fabOptionsFor(b)).filter(r => /Paste|Lotpaste|Lötstopp/.test(r.role ?? r.detail ?? '')).every(r => r.ok), 'Paste und Lötstopp bestehen die Gegenprüfung')
  // Prüfung: fehlende Öffnungen
  const none = fp('U7', 'EasyEDA:TQFN-16', [pad('1', 5, 25, 0.3, 0.8, noP), pad('2', 6, 25, 0.3, 0.8, noP)]), jp = fp('JP1', 'Jumper:SolderJumper-2', [pad('1', 12, 25, 1, 1, noP)]), sj = { ...fp('BR1', 'SparkFun:SJ_2S', [pad('1', 14, 25, 1, 1, noP), pad('2', 15.5, 25, 1, 1, noP)]), excludeFromBom: true, excludeFromPos: true }
  const two = fp('Q1', 'EasyEDA:DFN-8', [pad('1', 20, 25, 1, 1, noP), pad('2', 21, 25, 1, 1, noP)], [fill('F.Paste', rect(20.5, 25, 1.8, 0.8))])
  const miss = padsWithoutPaste({ ...b, footprints: [...b.footprints, none, jp, two, sj] })
  ok(miss.length === 1 && miss[0].f.ref === 'U7' && miss[0].pads.length === 2, 'Prüfung: nur U7 ohne Paste gemeldet (Lötbrücken gewollt, auch die ohne sprechenden Namen, aber weder in Stückliste noch Bestückung; eine Öffnung über zwei Pads zählt für beide)')
  ok(runDrc({ ...b, footprints: [...b.footprints, none] }).violations.some(v => v.kind === 'paste' && /^U7: alle 2 SMD-Pads/.test(v.text)), 'Prüfung: steht als Hinweis in der Regelprüfung')
  // Pad nur auf der Maskenlage ist schon die fertige Öffnung
  const m1: Board = { ...b, graphics: [], footprints: [fp('X1', 'x:y', [pad('1', 10, 10, 1, 1, noP), pad('', 20, 10, 1, 1, ['F.Mask'])])], maskExpansion: 0.2 }
  const mr = new Raster(800, 600, 0, 0, 20); renderGerber(exportGerbers(m1, { ...fabOptionsFor(m1), date }).find(f => f.name.endsWith('.GTS'))!.content, mr)
  const width = (x: number) => { let n = 0; for (let i = (x - 2) * 20; i < (x + 2) * 20; i++) if (mr.data[200 * 800 + i]) n++; return n / 20 }
  ok(Math.abs(width(10) - 1.4) < 0.11 && Math.abs(width(20) - 1) < 0.11, `Lötstopp: Kupferpad wird aufgeweitet (${width(10).toFixed(2)} mm), reine Maskenöffnung nicht (${width(20).toFixed(2)} mm)`)
}

// ---------- Kupferinsel in einer Fläche: muss im Gerber stehen (fehlte bis 0.7.3) ----------
{
  const pour = (net: number, priority: number, outline: Vec2[]): Pour => ({ layer: 'F.Cu', net, outline, priority, clearance: 0.3, edgeClearance: 0.3, minWidth: 0.2, connect: 'solid', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: true })
  const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
  const one = (ref: string, x: number, y: number, net: number): Footprint => ({ ref, value: '', lib: 'x:y', at: { x, y }, rot: 0, side: 'top', pads: [{ num: '1', type: 'smd', shape: 'rect', at: { x, y }, local: { x: 0, y: 0 }, rot: 0, rratio: 0, size: { x: 1, y: 1 }, layers: ['F.Cu'], net }], graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
  // drei Ebenen ineinander: GND, darin VCC, darin GND, darin VCC – jede Fläche liegt im Loch der nächsten
  const b = refillZones({ ...emptyBoard('Insel', 30, 20), nets: ['', 'GND', 'VCC'], footprints: [one('R1', 3, 3, 1), one('R2', 9.3, 10, 2), one('R3', 11.8, 10, 1), one('R4', 15, 10, 2)],
    pours: [pour(1, 0, box(0, 0, 30, 20)), pour(2, 1, box(8, 4, 22, 16)), pour(1, 2, box(11, 6, 19, 14)), pour(2, 3, box(13, 8, 17, 12))] }).board
  const files = exportGerbers(b, { ...fabOptionsFor(b), date }), gtl = files.find(f => f.name.endsWith('.GTL'))!
  const at = (content: string) => { const r = new Raster(600, 400, 0, 0, 20); renderGerber(content, r); return (x: number, y: number) => !!r.data[Math.floor(y * 20) * 600 + Math.floor(x * 20)] }
  const cu = at(gtl.content), LEVEL: [number, number][] = [[5, 15], [9, 5], [12, 7], [15, 11]]
  ok(b.zones.length === 4 && LEVEL.every(([x, y]) => cu(x, y)), 'Gerber: GND, VCC-Insel darin, GND-Insel darin und VCC-Insel ganz innen sind Kupfer')
  ok(!cu(7.85, 10) && !cu(10.85, 10) && !cu(12.85, 10), 'Gerber: die Spalte dazwischen sind frei')
  ok(!/%LPC/.test(gtl.content), 'Gerber: keine helle Polarität, die Reihenfolge der Flächen ist gleichgültig')
  const turned = exportGerbers({ ...b, zones: [...b.zones].reverse() }, { ...fabOptionsFor(b), date }).find(f => f.name.endsWith('.GTL'))!
  ok(LEVEL.every(([x, y]) => at(turned.content)(x, y)) && verifyFab(b, [turned], fabOptionsFor(b))[0].ok, 'Gerber: umgekehrte Reihenfolge ergibt dasselbe Bild')
  ok(verifyFab(b, [gtl], fabOptionsFor(b))[0].ok, 'Gegenprüfung: Datei stimmt mit der Platine überein')
  // Fehlt eine Insel in der Datei, muss die Gegenprüfung anschlagen – auf jeder Ebene
  ok(b.zones.every((_, k) => { const f = exportGerbers({ ...b, zones: b.zones.filter((_, i) => i !== k) }, { ...fabOptionsFor(b), date }).find(f => f.name.endsWith('.GTL'))!; return !verifyFab(b, [f], fabOptionsFor(b))[0].ok }), 'Gegenprüfung: fehlende Insel wird auf jeder Ebene erkannt')
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
