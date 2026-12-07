// Probelauf des lokalen Assistenten gegen einen echten lokalen Server (Ollama, LM Studio …) – ohne App-Fenster.
//   npx tsx tools/local-smoke.ts [modell] ["Auftrag"]
// Das Projekt liegt im Speicher (Demo-Platine); die Werkzeuge laufen über die echte Live-Brücke.
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import type { Board } from '../src/core/model'
import { LOCAL_PROMPT, liveToolRunner, startLiveServer } from '../src/assistant/live'
import { probeLocal, runLocalChat, type Message } from '../src/assistant/local'

const model = process.argv[2] ?? 'qwen2.5:7b'
const prompt = process.argv[3] ?? 'Wie viele Bauteile und Netze hat die Platine, und meldet die Regelprüfung Fehler? Antworte in zwei Sätzen.'
let board: Board | null = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())), version = 1
const found = await probeLocal()
for (const f of found) console.log(`${f.server.name} (${f.server.base}): ${f.models.map(m => m.name + (m.tools ? ' [Werkzeuge]' : '')).join(', ') || '–'}`)
const server = found.find(f => f.models.some(m => m.name === model))?.server
if (!server) { console.log(`Modell ${model} auf keinem lokalen Server gefunden.`); process.exit(1) }
const live = await startLiveServer({ get: async have => have === version ? { version } : { version, board }, set: async (b, i) => { board = b; console.log(`   ↳ Projekt geändert durch ${i.tool}`); return ++version } })
const runner = await liveToolRunner(live)
console.log(`${(await runner.list()).length} Werkzeuge, Modell ${model}\n> ${prompt}`)
const history: Message[] = []
const t0 = Date.now()
const r = runLocalChat({ server, model, prompt, system: LOCAL_PROMPT(), runner, history }, e => {
  if (e.type === 'text') process.stdout.write(e.text)
  else if (e.type === 'tool') console.log(`\n  [Werkzeug] ${e.name} ${JSON.stringify(e.input).slice(0, 120)}`)
  else if (e.type === 'tool_result') console.log(`  [${e.ok ? 'ok' : 'FEHLER'}] ${e.text.replace(/\s+/g, ' ').slice(0, 140)}`)
  else if (e.type === 'done') console.log(`\n\nfertig: ${e.ok ? 'ok' : e.text} · ${e.turns} Schritte · ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  else if (e.type === 'error') console.log(`\nFEHLER: ${e.text}`)
})
await r.done
await runner.close(); await live.close()
