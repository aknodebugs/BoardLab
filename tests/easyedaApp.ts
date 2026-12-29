// EasyEDA und andere Programme im BoardLab-Fenster: Nachladen, Runden, Zeigen (src/main/quelle.ts, src/renderer/src/quelle.ts) ohne Electron.
//   npx tsx tests/easyedaApp.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boardDiff, diffCount, diffText } from '../src/core/easyeda/bild'
import { skewNets, unswapLayers } from '../src/core/easyeda/kupfer'
import { boardPoints } from '../src/core/easyeda/punkte'
import { allChanges, carryOver, compareRounds, cutOff, ownChanges, sameFile, shrunk } from '../src/core/easyeda/wechsel'
import { rulesOf } from '../src/core/rules'
import { moveFootprint } from '../src/core/edit/edit'
import type { Board } from '../src/core/model'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { quietStamp, settled, stampOfSource, stateOf } from '../src/easyeda/stand'
import { SHOW } from '../src/mcp/easyeda/scripts'
import { checkPoints, checksData } from '../src/renderer/src/checksData'

let failed = 0; const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const tmp = mkdtempSync(join(tmpdir(), 'quelle-')), pause = (ms: number) => new Promise(r => setTimeout(r, ms))
const main = async () => {
  try {
    console.log('Stempel: hat das andere Programm gespeichert?')
    const root = join(tmp, 'Lampe'), eprj = join(root, 'Lampe.eprj3'), pcb = join(root, 'pcb', 'PCB1.epcb2'); mkdirSync(join(root, 'pcb'), { recursive: true }); mkdirSync(join(root, 'sch', 'S1'), { recursive: true })
    writeFileSync(eprj, '{}'); writeFileSync(pcb, 'eins'); writeFileSync(join(root, 'sch', 'S1', 'P1.esch2'), 'blatt')
    const a = await stampOfSource(eprj); ok(a && a === await stampOfSource(eprj), 'unverändert bleibt gleich')
    writeFileSync(join(root, 'notiz.txt'), 'x'); ok(await stampOfSource(eprj) === a, 'fremde Dateien im Ordner zählen nicht')
    writeFileSync(pcb, 'zwei!'); const b = await stampOfSource(eprj); ok(b !== a, 'gespeicherte Platine fällt auf')
    writeFileSync(join(root, 'sch', 'S1', 'P1.esch2'), 'blatt neu'); ok(await stampOfSource(eprj) !== b, 'gespeicherter Schaltplan auch')
    ok(await stampOfSource(join(tmp, 'fehlt.eprj3')) === '' && await stampOfSource(join(tmp, 'fehlt.kicad_pcb')) === '', 'fehlende Datei: leer statt Absturz')
    const ki = join(tmp, 'p.kicad_pcb'); writeFileSync(ki, '(kicad_pcb)'); const k1 = await stampOfSource(ki); writeFileSync(join(tmp, 'p.kicad_pro'), '{}'); ok(k1 && await stampOfSource(ki) !== k1, 'KiCad: Regeln neben der Platine zählen mit')
    { // Halb geschrieben: Der Stempel gilt erst, wenn die Datei ruht
      let n = 0; const t = setInterval(() => { if (n++ < 6) writeFileSync(pcb, 'x'.repeat(n * 10)) }, 120), s = await quietStamp(eprj, 6000, 300); clearInterval(t)
      ok(readFileSync(pcb, 'utf8').length === 60 && s === await stampOfSource(eprj), 'während des Schreibens wird gewartet') }
    { const t = demoKicadPcb(), read = (s: string) => importBoard('d.kicad_pcb', new TextEncoder().encode(s)) as Board; ok(cutOff(read(t.slice(0, t.length * 0.6 | 0))) && !cutOff(read(t)), 'abgeschnittene Datei gilt nicht als neuer Stand') }
    { let n = 0; const t = setInterval(() => writeFileSync(pcb, 'y'.repeat(++n)), 60), s = await quietStamp(eprj, 900, 200); clearInterval(t); ok(s === '', 'kommt die Datei nicht zur Ruhe, wird sie nicht gelesen') }
    ok(await settled(eprj) === stateOf(eprj), 'dieselbe Fassung für die Werkzeuge')

    console.log('Runden und eigene Angaben')
    const board = importBoard('d.kicad_pcb', new TextEncoder().encode(demoKicadPcb())) as Board, i = board.footprints.findIndex(f => f.ref === 'R1'), moved = moveFootprint(board, i, { x: 3, y: 0 })
    const r1 = compareRounds(null, boardPoints(board)), r2 = compareRounds(r1.round, boardPoints(board)); ok(r2.round.n === 2 && !r2.fixed.length && !r2.fresh.length, 'nichts geändert: nichts behoben, nichts neu')
    const c = checksData({ board, result: null, pkgs: new Map(), lib: {}, powers: {}, extra: [] }), n = checkPoints(c); ok(n.length > 0 && n.every(p => p.level === 'error' || p.level === 'warn') && n.length === c.findings.reduce((s, f) => s + (f.unknown ? 0 : f.hits ? f.hits.filter(h => h.severity === 'error' || h.severity === 'warn').length : Number(f.severity === 'error' || f.severity === 'warn')), 0), 'das Fenster zählt dieselben Befunde, die es zeigt')
    {
      // Was beim Nachladen verloren ginge, zählt als eigene Änderung, auch wenn der Abgleich mit EasyEDA es nicht kennt
      const f0 = board.footprints[i], one = (f: object): Board => ({ ...board, footprints: board.footprints.map((f1, k) => k === i ? { ...f1, ...f } as typeof f1 : f1) })
      const sch = { ...board, schematic: { symbols: [], wires: [] } as unknown as Board['schematic'] }
      ok(ownChanges(sch, board).join() === 'Schaltplan' && ownChanges(one({ locked: true }), board).length === 1 && ownChanges(one({ pads: f0.pads.map(p => ({ ...p, size: { x: p.size.x + 0.1, y: p.size.y } })) }), board).length > 0, 'Schaltplan, Sperre und Padmaße')
      ok(!ownChanges(board, board).length && !ownChanges({ ...board, footprints: board.footprints.map(f => ({ ...f, pads: f.pads.map(p => ({ ...p })) })), waivers: [] }, board).length && !ownChanges(one({ found: { path: 'x' } }), board).length, 'Kopie, Freigaben und gefundene 3D-Modelle zählen nicht')
      ok(shrunk(board, { ...board, footprints: [] }) === 'Bauteile' && shrunk(board, { ...board, tracks: [] }) === 'Leiterbahnen' && shrunk(board, { ...board, tracks: board.tracks.slice(5) }) === '' && shrunk({ ...board, tracks: [] }, board) === '', 'leerer oder abgeschnittener Stand fällt auf')
    }
    {
      // Nur Regeln, Padmaße oder Schaltplan geändert: ein neuer Stand, auch wenn Lage und Kupfer gleich sind
      const copy = structuredClone(board), pads = { ...copy, footprints: copy.footprints.map((f, k) => k ? f : { ...f, pads: f.pads.map(p => ({ ...p, size: { x: p.size.x * 2, y: p.size.y } })) }) }
      ok(sameFile(board, copy) && !sameFile(board, pads) && !sameFile(board, { ...copy, rules: { ...rulesOf(board), clearance: 0.31 } }) && !sameFile(board, { ...copy, maskExpansion: 0.07 }), 'Regeln, Padmaße und Lötstopp zählen als neuer Stand')
      // Lagenaufbau und Farbe sind Angaben aus BoardLab: keine Änderung für EasyEDA, und sie bleiben beim Nachladen
      const thick = Object.fromEntries(board.copperLayers.map(l => [l, 0.07])), set: Board = { ...board, copperThickness: thick, look: { mask: 'black' } }, next = carryOver(set, copy, board)
      ok(!ownChanges(set, board).length && next.copperThickness[board.copperLayers[0]] === 0.07 && next.look?.mask === 'black', 'Lagenaufbau und Farbe bleiben')
      ok(carryOver(board, { ...copy, thickness: 0.8 }, board).thickness === 0.8, 'nicht selbst gewählt: Es gilt die Datei')
    }
    const mine: Board = { ...board, netVolts: { A: { min: 5, nom: 5, max: 5, source: 'nutzer' } }, rules: { ...board.rules, clearance: 0.3 } as Board['rules'] }, next = carryOver(mine, { ...board, rules: { clearance: 0.1 } as Board['rules'] }, board)
    ok(next.netVolts?.A.nom === 5 && next.rules?.clearance === 0.3, 'Spannungen und eigene Regeln überstehen das Nachladen')
    ok(carryOver(board, { ...board, rules: { clearance: 0.1 } as Board['rules'] }, board).rules?.clearance === 0.1, 'ohne eigene Regeln gelten die neuen aus der Datei')
    ok(!allChanges(board, { ...board }).length && allChanges(moved, board).length > 0, 'eigene Änderung am Layout wird erkannt')

    console.log('Änderungen im Bild')
    const t0 = board.tracks[0], mid = { x: (t0.a.x + t0.b.x) / 2, y: (t0.a.y + t0.b.y) / 2 }, split: Board = { ...board, tracks: [{ ...t0, b: mid }, { ...t0, a: mid }, ...board.tracks.slice(1)] }
    ok(diffCount(boardDiff(board, split)) === 0, 'nur anders geteilte Bahnen sind keine Änderung')
    const d = boardDiff(board, moved); ok(d.moved.length === 1 && d.moved[0].ref === 'R1' && Math.abs(d.moved[0].to.x - d.moved[0].from.x - 3) < 1e-6 && /1 Teil verschoben/.test(diffText(d)), 'verschobenes Teil mit alter und neuer Lage')
    const cut = boardDiff(board, { ...board, tracks: board.tracks.slice(1) }), add = boardDiff({ ...board, tracks: board.tracks.slice(1) }, board); ok(cut.removed.length > 0 && !cut.added.length && add.added.length > 0 && !add.removed.length, 'entfernte und neue Bahn')
    const half = boardDiff({ ...board, tracks: [{ ...t0, b: mid }, ...board.tracks.slice(1)] }, board).added; ok(half.length === 1 && Math.abs(Math.hypot(half[0].b.x - half[0].a.x, half[0].b.y - half[0].a.y) - Math.hypot(t0.b.x - mid.x, t0.b.y - mid.y)) < 0.25, 'verlängerte Bahn: nur das neue Stück')
    const via = { at: { x: 1, y: 1 }, d: 0.6, drill: 0.3, net: t0.net }, v = boardDiff(board, { ...board, vias: [...board.vias, via] }); ok(v.viasIn.length === 1 && !v.viasOut.length, 'neues Via')
    ok(boardDiff(board, { ...board, footprints: board.footprints.filter(f => f.ref !== 'R1') }).partsOut[0]?.ref === 'R1', 'entferntes Teil')

    console.log('Große Platinen: schnelle Stufe prüfen')
    ok(!skewNets(board).length && skewNets({ ...board, tracks: [{ ...t0, b: { x: t0.a.x + 3, y: t0.a.y + 1 } }] }).join() === board.nets[t0.net], 'schräge Bahn fällt auf')
    ok(unswapLayers(board) === null, 'zwei Lagen: nichts zu tauschen')
    { // Zwei Pads auf der Unterseite, die Bahn dazwischen auf der letzten Innenlage
      const f = board.footprints[i], pads = f.pads.slice(0, 1).map(p => ({ ...p, layers: ['B.Cu'], net: 1, drill: undefined })), at = (ref: string, x: number) => ({ ...f, ref, side: 'bottom' as const, at: { x, y: 10 }, graphics: [], texts: [], pads: pads.map(p => ({ ...p, at: { x, y: 10 } })) })
      const four: Board = { ...board, nets: ['', 'S'], copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], footprints: [at('R1', 10), at('R2', 20)], vias: [], zones: [], pours: [], tracks: [{ layer: 'In2.Cu', a: { x: 10, y: 10 }, b: { x: 20, y: 10 }, w: 0.25, net: 1 }] }
      const x = unswapLayers(four); ok(x?.tracks[0].layer === 'B.Cu', 'vertauschte Lagen werden zurückgetauscht'); ok(!!x && unswapLayers(x) === null, 'richtig liegende bleiben') }

    console.log('In EasyEDA zeigen')
    ok(!/\.(save|create\w*|delete|modify\w*|set\w*|import\w*|start\w*)\(/.test(SHOW.slice(SHOW.indexOf('const tab ='))), 'das Skript enthält keinen schreibenden Aufruf')
  } finally { rmSync(tmp, { recursive: true, force: true }) }
  await pause(0); console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
}
void main()
