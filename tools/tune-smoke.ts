// Aufgabensatz echt gegen ein lokales Modell (Ollama) laufen lassen – ohne App:
//   npx tsx tools/tune-smoke.ts [modell] [einstellung: grund|kompakt|beispiele] [aufgaben, z. B. farbe,pads]
// „ganz" als Einstellung startet das vollständige Einlernen mit allen Varianten und Fortschritt.
import { EVAL_TASKS } from '../src/assistant/evalTasks'
import { DEFAULT_TUNE, runTask, tune, type TuneSettings } from '../src/assistant/tune'
import { LOCAL_PROMPT } from '../src/assistant/live'
import type { LocalServer } from '../src/assistant/local'

const model = process.argv[2] ?? 'qwen3:14b', mode = process.argv[3] ?? 'grund'
const only = process.argv[4]?.split(',')
const server: LocalServer = { id: 'ollama', name: 'Ollama', kind: 'ollama', base: 'http://127.0.0.1:11434' }
const tasks = EVAL_TASKS.filter(t => !only || only.includes(t.id))
const signal = new AbortController().signal
if (mode === 'ganz') {
  const t = await tune({ server, model, system: LOCAL_PROMPT(), signal, tasks }, p => {
    if (p.state !== 'läuft' || p.task === 0) console.log(`[${p.done}/${p.total}] ${p.message ?? ''}`)
    else { const last = p.results.at(-1)?.tasks.at(-1); if (last && last.title === p.taskTitle) console.log(`[${p.done}/${p.total}] ${p.variantLabel} · ${last.ok ? 'ok ' : 'NEIN'} ${last.title} ${last.seconds}s ${last.ok ? '' : '– ' + last.why} · Rest ${p.eta}s`) }
  })
  console.log(JSON.stringify(t, null, 1))
} else {
  const settings: TuneSettings = { ...DEFAULT_TUNE, ...(mode === 'kompakt' ? { profile: 'kompakt' as const } : {}) }
  let ok = 0, sec = 0
  for (const t of tasks) {
    const r = await runTask(t, { server, model, system: LOCAL_PROMPT(), settings, signal })
    ok += +r.ok; sec += r.seconds
    console.log(`${r.ok ? 'ok  ' : 'NEIN'} ${t.title.padEnd(20)} ${String(r.seconds).padStart(5)} s  ${r.calls.join(', ')}${r.ok ? '' : '  – ' + r.why}`)
  }
  console.log(`\n${model} (${mode}): ${ok}/${tasks.length} gelöst, im Mittel ${(sec / tasks.length).toFixed(1)} s`)
}
process.exit(0)
