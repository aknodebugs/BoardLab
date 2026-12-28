// Inhalte für die Hilfebilder, die sonst den Hauptprozess brauchen (Aufruf durch tools/help-shots.cjs):
//   entwurf.json         ein echter Lauf des Entwurfs ohne Sprachmodell (Stichwort-Parser) – je Rückfrage der Stand davor und
//                        der Endstand; ein Punkt des Auftrags (Ethernet) fehlt im Baukasten
//   Entwurf.boardlab     die Platine, die dabei entsteht
//   Demo Motortreiber.boardlab, Demo ohne Bahnen.kicad_pcb   die Beispielplatine als Projekt und ohne Leiterbahnen
//   Grundplatine.boardlab, Modul.boardlab, Anzeige.boardlab   drei kleine Platinen für „Mehrere Platinen“
//   beispiel.json        Umfang und Prüffragen der mitgelieferten Wissensbasis, Modellwahl für einen erfundenen Rechner, die beiden
//                        neuesten Versionen aus CHANGELOG.md (Update-Fenster), Zahl der GND-Pads der Beispielplatine
//   npx tsx tools/help-shots-data.ts <Zielordner> [nur=entwurf|platinen|beispiel]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runEntwurf, type EntwurfProgress } from '../src/assistant/entwurf'
import { EVAL_TASKS } from '../src/assistant/evalTasks'
import { hardwareLine, recommend, type Hardware } from '../src/assistant/hardware'
import { parsePack } from '../src/assistant/knowledge'
import { sessionRunner } from '../src/assistant/tune'
import { WISSEN_PACK } from '../src/assistant/wissenPack.gen'
import { demoKicadPcb } from '../src/core/demo'
import { saveProject } from '../src/core/edit/project'
import { importBoard } from '../src/core/importBoard'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { appOutDirs } from '../src/mcp/files'
import { Session } from '../src/mcp/session'
import { TOPICS } from '../src/renderer/src/help/topics'

process.env.BOARDLAB_LIB ??= join(import.meta.dirname, '..', '..', 'BoardLab-Bibliothek')
const out = process.argv[2], only = process.argv.find(a => a.startsWith('nur='))?.slice(4)
if (!out) throw new Error('Zielordner fehlt')
mkdirSync(out, { recursive: true })
const want = (k: string) => !only || only === k

if (want('platinen')) {
  const pcb = demoKicadPcb()
  writeFileSync(join(out, 'Demo Motortreiber.boardlab'), saveProject(importBoard('Demo Motortreiber.kicad_pcb', new TextEncoder().encode(pcb))))
  // Zwei Stände für den Wechsel mit EasyEDA: im ersten fehlen Bahnen, und ein Teil liegt woanders
  let n = 0, moved = false; const last = pcb.split(/\r?\n/).filter(l => !/^\s*\(segment /.test(l) || ++n % 9 !== 0).join('\n').replace(/(\(footprint "[^"]*R_[^"]*"[^\n]*?\(at )([\d.]+)( )([\d.]+)/, (_m, a: string, x: string, s: string, y: string) => { moved = true; return a + (Number(x) + 2) + s + (Number(y) + 1.5) })
  if (!moved) throw new Error('Wechselstand: kein Widerstand gefunden'); writeFileSync(join(out, 'Wechsel 1.kicad_pcb'), last); writeFileSync(join(out, 'Wechsel 2.kicad_pcb'), pcb)
  writeFileSync(join(out, 'Demo ohne Bahnen.kicad_pcb'), pcb.split(/\r?\n/).filter(l => !/^\s*\((segment|via|arc) /.test(l)).join('\n'))
}
if (want('platinen')) {
  const N = ['GND', '+5V', '+3V3', 'SDA'], S = 'Connector_PinSocket_2.54mm:PinSocket_1x04_P2.54mm_Vertical', H = 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', R = 'Resistor_SMD:R_0805_2012Metric'
  const teil = (ref: string, wert: string, lib: string, netze: string[], x: number, y: number, o: { side?: 'F' | 'B'; dx?: number; lcsc?: string } = {}) => { const tht = /Pin/.test(lib), s = o.side ?? 'F'
    return `(footprint "${lib}" (layer "${s}.Cu") (at ${x} ${y}) (property "Reference" "${ref}" (at 0 0) (layer "${s}.SilkS")) (property "Value" "${wert}" (at 0 0) (layer "${s}.Fab")) ${o.lcsc ? `(property "LCSC" "${o.lcsc}" (at 0 0) (layer "F.Fab") (hide yes))` : ''} ${netze.map((n, i) => `(pad "${i + 1}" ${tht ? 'thru_hole circle' : 'smd rect'} (at ${o.dx ? i * o.dx : 0} ${o.dx ? 0 : i * 2.54}) (size ${tht ? '1.7 1.7' : '1 1.3'}) ${tht ? '(drill 1) (layers "*.Cu" "*.Mask")' : '(layers "F.Cu" "F.Mask" "F.Paste")'} (net ${N.indexOf(n) + 1} "${n}"))`).join(' ')})` }
  const platine = (name: string, w: number, l: string[]) => writeFileSync(join(out, name + '.boardlab'), saveProject(importKicadPcb(`(kicad_pcb (version 20221018) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user)) (net 0 "") ${N.map((n, i) => `(net ${i + 1} "${n}")`).join(' ')} (gr_rect (start 0 0) (end ${w} 40) (layer "Edge.Cuts") (width 0.1)) ${l.join('\n')})`, name)))
  platine('Grundplatine', 60, [teil('J1', '5 V', 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', ['+5V', 'GND'], 5, 5), teil('U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', ['GND', '+3V3', '+5V'], 15, 20, { lcsc: 'C6186' }), teil('J2', 'Modul', S, N, 30, 10), teil('J5', 'Anzeige', H, N, 52, 10), teil('R1', '10k', R, ['+3V3', 'SDA'], 20, 10, { dx: 1.9, lcsc: 'C17414' })])
  platine('Modul', 45, [teil('J3', 'Modul', H, N, 30, 10, { side: 'B' }), teil('R1', '220', R, ['+3V3', 'GND'], 10, 10, { dx: 1.9, lcsc: 'C17557' }), teil('R2', '10k', R, ['+3V3', 'SDA'], 10, 20, { dx: 1.9, lcsc: 'C17414' })])
  platine('Anzeige', 40, [teil('J6', 'Anzeige', H, N, 6, 10), teil('R9', '330', R, ['+5V', 'GND'], 20, 15, { dx: 1.9, lcsc: 'C17630' })])
}
if (want('beispiel')) {
  const docs = WISSEN_PACK.map(p => parsePack(p.text, p.file)), demo = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const hw: Hardware = { os: 'windows', cpu: 'Prozessor mit 8 Kernen', cores: 16, ramGB: 32, freeRamGB: 20, gpus: [{ name: 'NVIDIA GeForce RTX 4070', vendor: 'nvidia', vramGB: 12, integrated: false }], unified: false, diskFreeGB: 480 }
  const versions = readFileSync(join(import.meta.dirname, '..', 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n').split(/^## /m).slice(1, 3).map(t => ({ version: t.slice(0, t.indexOf('\n')).trim(), date: '', title: '', notes: t.slice(t.indexOf('\n') + 1).trim() }))
  writeFileSync(join(out, 'beispiel.json'), JSON.stringify({
    wissen: { hilfe: TOPICS.length, docs: docs.length, chunks: docs.reduce((n, d) => n + d.sections.length, 0), quiz: docs.reduce((n, d) => n + d.quiz.length, 0), fragen: docs.slice(0, 7).map(d => ({ q: d.quiz[0].q, doc: d.id })) },
    lokal: { hw, line: hardwareLine(hw), recs: recommend(hw), ollama: { installed: true, running: true, version: '0.30.6', models: ['qwen3:8b'], canInstall: true } },
    aufgaben: EVAL_TASKS.map(t => ({ id: t.id, title: t.title })), versions, gnd: demo.footprints.flatMap(f => f.pads).filter(p => demo.nets[p.net] === 'GND').length
  }))
}
if (want('entwurf')) {
  const text = 'ESP32-Steuerung mit CAN-Bus und zwei Relais-Ausgängen, Versorgung 24 V von der Hutschiene, eine Status-LED und Ethernet'
  const s = new Session(), tools = await sessionRunner(s, appOutDirs()), tmp = mkdtempSync(join(tmpdir(), 'boardlab-bilder-'))
  // im Bild steht ein erfundener Ordner statt des Temp-Ordners dieses Rechners
  const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v).split(JSON.stringify(tmp).slice(1, -1)).join('D:\\\\Platinen\\\\ESP32-Steuerung')) as T
  let now: EntwurfProgress | null = null
  const asks: unknown[] = []
  try {
    const last = await runEntwurf({ text, folder: tmp }, {
      tools, signal: AbortSignal.timeout(8 * 60000),
      ask: async (question, options, choose, more) => {
        asks.push(clean({ progress: now, ask: { id: String(asks.length + 1), question, options, ...(choose ? { choose } : {}), ...more } }))
        if (choose) return JSON.stringify({ pick: choose.items.filter(i => i.recommended || i.asked).map(i => i.id), other: '' })
        const a = options.find(o => /^Ohne das weiterbauen/.test(o)) ?? options.find(o => /^(Ja|So bauen|4 Lagen)/i.test(o)) ?? options.find(o => !/^(Abbrechen|Anforderung ändern)/.test(o)) ?? ''
        console.log(`  ${question.slice(0, 90).replace(/\n/g, ' ')} → ${a}`)
        return a
      }
    }, p => { now = JSON.parse(JSON.stringify(p)) as EntwurfProgress })
    if (last.state !== 'fertig' || !last.coverage || last.coverage.complete) throw new Error(`Der Lauf endete anders als erwartet: ${last.state} ${last.message ?? ''} ${last.coverage?.text ?? ''}`)
    writeFileSync(join(out, 'entwurf.json'), JSON.stringify({ text, asks, last: clean(last) }))
    writeFileSync(join(out, 'Entwurf.boardlab'), saveProject(s.board!))
    console.log(`Entwurf: ${asks.length} Rückfragen, ${last.seconds.toFixed(0)} s, ${last.score?.score} Punkte, ${last.coverage.text}`)
  } finally { await tools.close(); rmSync(tmp, { recursive: true, force: true }) }
}
