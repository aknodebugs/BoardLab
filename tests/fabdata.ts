// Freigabepaket prüfen (Prüfnetzliste IPC-D-356A, Gerber-Jobdatei, X2-Attribute, Lotpasten-Regeln):  npx tsx tests/fabdata.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import type { Board, Footprint, Pad } from '../src/core/model'
import { exportGerbers, fabOptionsFor, IPC356_ROLE, GBRJOB_ROLE } from '../src/core/export/gerber'
import { exportIpc356, readIpc356 } from '../src/core/export/ipc356'
import { fileAttributes } from '../src/core/export/gbrjob'
import { pasteApertures, padArea } from '../src/core/export/paste'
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
  ok(recLines.length === pads.length + demo.vias.length, `IPC-356: ${recLines.length} Testsätze = ${pads.length} Pads + ${demo.vias.length} Vias`)
  ok(lines[lines.length - 1] === '999', 'IPC-356: endet mit 999')
  ok(lines.some(l => l === 'P  UNITS CUST 1') && lines.some(l => /^P  JOB   \S/.test(l)) && lines.some(l => l === 'P  VER   IPC-D-356A'), 'IPC-356: Kopf mit JOB, UNITS CUST 1 (mm) und VER')
  ok(lines.every(l => l.length <= 80), 'IPC-356: keine Zeile länger als 80 Zeichen')
  const { records, aliases } = readIpc356(txt)
  const netNames = new Set(records.map(r => aliases.get(r.net) ?? r.net))
  const connected = [...new Set(pads.map(p => p.net).filter(n => n > 0))].map(n => demo.nets[n])
  const missing = connected.filter(n => !netNames.has(n))
  ok(missing.length === 0, `IPC-356: alle ${connected.length} verbundenen Netze vorhanden${missing.length ? ' – fehlen: ' + missing.join(', ') : ''}`)
  ok(records.filter(r => r.net === 'N/C').length === pads.filter(p => !p.net).length, 'IPC-356: unverbundene Pads und Montagelöcher als N/C')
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
  ok(/^P  NNAME1\s+\/USB\/D_PLUS_SIGNAL_LONG$/m.test(lt) && lr.records.some(x => x.net === 'NNAME1') && lr.aliases.get('NNAME1') === '/USB/D_PLUS_SIGNAL_LONG', 'IPC-356: Netzname über 14 Zeichen über Alias NNAME1 (P-Satz)')
  const inch = readIpc356(exportIpc356(demo, { date }))
  ok(inch.units === 'inch' && Math.abs(inch.records[0].x - records[0].x) < 0.003, 'IPC-356: Standard ist Zoll (UNITS CUST 0, wie KiCad) und liefert dieselben Koordinaten')
}

// ---------- Paket: X2, Jobdatei, Gegenprüfung ----------
{
  const files = exportGerbers(demo, { ...fabOptionsFor(demo), date })
  const gerbers = files.filter(f => /^%TF\./m.test(f.content))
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
  const q1 = aps.find(a => a.ref === 'Q1' && a.pad.num === '2')!
  ok(q1.windowed && q1.coverage >= 0.5 && q1.coverage <= 0.65, `Paste: DPAK-Fahne Q1 aufgeteilt (${q1.apertures.length} Öffnungen, ${(q1.coverage * 100).toFixed(0)} %)`)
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

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
