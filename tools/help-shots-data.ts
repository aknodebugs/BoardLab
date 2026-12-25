// Inhalte für die Hilfebilder, die sonst den Hauptprozess brauchen (Aufruf durch tools/help-shots.cjs):
//   entwurf.json         ein echter Lauf des Entwurfs ohne Sprachmodell (Stichwort-Parser) – je Rückfrage der Stand davor und
//                        der Endstand; ein Punkt des Auftrags (Ethernet) fehlt im Baukasten
//   Entwurf.boardlab     die Platine, die dabei entsteht
//   Demo Motortreiber.boardlab, Demo ohne Bahnen.kicad_pcb   die Beispielplatine als Projekt und ohne Leiterbahnen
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
  writeFileSync(join(out, 'Demo ohne Bahnen.kicad_pcb'), pcb.split(/\r?\n/).filter(l => !/^\s*\((segment|via|arc) /.test(l)).join('\n'))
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
  const s = new Session(), tools = await sessionRunner(s), tmp = mkdtempSync(join(tmpdir(), 'boardlab-bilder-'))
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
