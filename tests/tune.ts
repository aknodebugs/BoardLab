// Einlernen lokaler Modelle: Aufgabensatz und Ablauf – ohne laufenden Server, mit einem nachgebildeten Modell.
//   npx tsx tests/tune.ts
// Echt gegen Ollama: npx tsx tools/tune-smoke.ts [modell] [aufgaben]
import { EVAL_TASKS, numbersIn } from '../src/assistant/evalTasks'
import { applyTuning, demoSession, needsAllTools, runTask, sessionRunner, tune, VARIANTS, DEFAULT_TUNE, type TuneProgress } from '../src/assistant/tune'
import { COMPACT_TOOLS, type LocalServer } from '../src/assistant/local'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

/** Musterlösung je Aufgabe: Werkzeugaufrufe und Antwort */
const SOLUTIONS: Record<string, { calls: [string, Record<string, unknown>][]; answer: string }> = {
  farbe: { calls: [['set_net_color', { net: '+3V3', color: '#22c55e' }]], answer: 'Erledigt.' },
  pads: { calls: [['net_overview', { name: '+12V' }]], answer: 'Das Netz +12V hat 10 Pads.' },
  bauteile: { calls: [['project_summary', {}]], answer: 'Auf der Platine sind 36 Bauteile.' },
  schieben: { calls: [['move_component', { ref: 'R4', x: 150, y: 98 }]], answer: 'R4 steht jetzt bei 150/98.' },
  drehen: { calls: [['move_component', { ref: 'C4', x: 130.6, y: 89.3, rotation: 90 }]], answer: 'Gedreht.' },
  regel: { calls: [['set_rules', { track_width: 0.2 }]], answer: 'Gesetzt.' },
  klasse: { calls: [['set_net_class', { name: 'Power', nets: ['+12V', 'GND'], track_width: 0.8 }]], answer: 'Angelegt.' },
  dnp: { calls: [['set_part_fields', { refs: ['C7'], dnp: true }]], answer: 'C7 wird nicht bestückt.' },
  lcsc: { calls: [['set_part_fields', { refs: ['R4', 'R5'], lcsc: 'C21190' }]], answer: 'Eingetragen.' },
  drc: { calls: [['run_drc', {}]], answer: 'Die Regelprüfung findet keine Fehler.' },
  pruefpunkt: { calls: [['add_test_point', { net: 'SWDIO' }]], answer: 'Prüfpunkt gesetzt.' },
  netzteile: { calls: [['list_nets', { name: 'SENSE' }]], answer: 'An SENSE hängen R1, U1 und …' },
  rechnen: { calls: [['calc_trace', { current: 3, temp_rise: 20 }]], answer: 'Etwa 0,9 mm.' },
  zweischritt: { calls: [['set_net_color', { net: 'GND', color: '#3b82f6' }], ['move_component', { ref: 'C8', x: 129, y: 78.2 }]], answer: 'Fertig.' },
  wert: { calls: [['set_part_fields', { refs: ['R2'], value: '4,7k' }]], answer: 'R2 hat jetzt 4,7k.' },
  swd: { calls: [['add_test_point', { net: 'SWDIO' }], ['add_test_point', { net: 'SWCLK' }]], answer: 'Beide gesetzt.' },
  usbklasse: { calls: [['set_net_class', { name: 'USB', nets: ['USB_DP', 'USB_DM'], track_width: 0.3 }], ['set_net_color', { net: 'USB_DP', color: '#a855f7' }], ['set_net_color', { net: 'USB_DM', color: '#a855f7' }]], answer: 'Erledigt.' },
  meiste: { calls: [['net_overview', { sort: 'pads' }]], answer: 'Das Netz GND hat die meisten Pads: 32.' },
  ausrichten: { calls: [['move_component', { ref: 'R4', x: 156.5 }], ['move_component', { ref: 'R5', x: 156.5 }]], answer: 'Ausgerichtet.' },
  urteil: { calls: [['set_net_color', { net: 'VBUS', color: '#ef4444' }], ['run_checks', {}]], answer: 'Nein, die Platine ist noch nicht bestellfertig: die Entwurfsprüfung meldet Fehler.' }
}

console.log('Aufgabensatz')
{
  ok(EVAL_TASKS.length >= 12 && new Set(EVAL_TASKS.map(t => t.id)).size === EVAL_TASKS.length, `${EVAL_TASKS.length} Aufgaben mit eindeutiger Kennung`)
  ok(EVAL_TASKS.every(t => SOLUTIONS[t.id]), 'zu jeder Aufgabe gibt es eine Musterlösung im Test')
  ok(numbersIn('etwa 0,9 mm und 27 Teile, -3').join() === '0.9,27,-3', 'Zahlen im Text, mit deutschem Komma')
  for (const t of EVAL_TASKS) {
    // unbearbeitet: nicht gelöst
    const s0 = demoSession()
    const before = t.check({ s: s0, answer: 'Ich weiß es nicht.', calls: [] })
    // mit Musterlösung über die echten Werkzeuge: gelöst
    const s = demoSession(), r = await sessionRunner(s), sol = SOLUTIONS[t.id]
    const outs: string[] = []
    for (const [n, a] of sol.calls) { const x = await r.call(n, a); outs.push((x.ok ? '' : 'FEHLER ') + x.text.slice(0, 120)) }
    await r.close()
    let answer = sol.answer
    if (t.id === 'netzteile') answer = 'An SENSE hängen ' + [...new Set(s.listNets({ name: 'SENSE' })[0].pins.map(p => p.split('.')[0]))].join(', ')
    if (t.id === 'meiste') { const top = [...s.netOverview({}).nets].sort((a, b) => b.pads - a.pads)[0]; answer = `Das Netz ${top.name} hat die meisten Pads: ${top.pads}.` }
    const after = t.check({ s, answer, calls: sol.calls.map(c => c[0]) })
    ok(before !== true && after === true, `${t.title}: vorher nicht gelöst, mit Musterlösung gelöst${after === true ? '' : ' – ' + after + ' | ' + outs.join(' / ')}`)
  }
}

/** Nachgebildetes Ollama: löst Aufgaben nach SOLUTIONS, aber nur die, die `can` zulässt (je nach Einstellung). */
function fakeOllama(can: (id: string, body: Record<string, unknown>) => boolean) {
  const byPrompt = new Map(EVAL_TASKS.map(t => [t.prompt, t.id]))
  let requests = 0
  const f = (async (_u: string | URL | Request, init?: RequestInit) => {
    requests++
    const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[]; tools: unknown[] } & Record<string, unknown>
    const user = [...body.messages].reverse().find(m => m.role === 'user')!.content
    const id = byPrompt.get(user) ?? '', sol = SOLUTIONS[id]
    const done = body.messages.filter(m => m.role === 'tool').length
    const enc = new TextEncoder()
    let msg: unknown
    if (!sol || !can(id, body)) msg = { message: { content: 'Das kann ich nicht.' }, done: true }
    else if (done < sol.calls.length) { const [n, a] = sol.calls[done]; msg = { message: { content: '', tool_calls: [{ function: { name: n, arguments: a } }] }, done: true } }
    else {
      let a = sol.answer
      if (id === 'netzteile') a = 'An SENSE hängen ' + body.messages.filter(m => m.role === 'tool').map(m => m.content).join(' ').match(/[A-Z]+\d+(?=\.)/g)?.join(', ')
      if (id === 'meiste') { const top = (JSON.parse(body.messages.filter(m => m.role === 'tool').at(-1)!.content) as { nets: { name: string; pads: number }[] }).nets.sort((x, y) => y.pads - x.pads)[0]; a = `Das Netz ${top.name} hat die meisten Pads: ${top.pads}.` }
      msg = { message: { content: a }, done: true }
    }
    return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(JSON.stringify(msg) + '\n')); c.close() } }), { status: 200 })
  }) as typeof fetch
  return { f, count: () => requests }
}
const server: LocalServer = { id: 'ollama', name: 'Ollama', kind: 'ollama', base: 'http://127.0.0.1:11434' }

console.log('Eine Aufgabe')
{
  const { f } = fakeOllama(() => true)
  const r = await runTask(EVAL_TASKS[0], { server, model: 'test', system: 'x', settings: DEFAULT_TUNE, signal: new AbortController().signal, f })
  ok(r.ok && r.calls.join() === 'set_net_color' && r.trace[0].name === 'set_net_color', 'gelöst, Aufruf aufgezeichnet')
  const { f: f2 } = fakeOllama(() => false)
  const r2 = await runTask(EVAL_TASKS[0], { server, model: 'test', system: 'x', settings: DEFAULT_TUNE, signal: new AbortController().signal, f: f2 })
  ok(!r2.ok && /Farbe ist keine/.test(r2.why ?? ''), 'nicht gelöst, mit Grund: ' + r2.why)
  // Abbruch, bevor die Aufgabe zuhört: Das Modell antwortet nie, die Zeitgrenze läge bei 20 s
  const ctl = new AbortController(); ctl.abort()
  const deaf = ((_u: string, i?: RequestInit) => new Promise((_r, no) => { if (i?.signal?.aborted) no(new Error('aborted')); i?.signal?.addEventListener('abort', () => no(new Error('aborted'))) })) as unknown as typeof fetch
  const t0 = Date.now(), r3 = await runTask(EVAL_TASKS[0], { server, model: 'test', system: 'x', settings: DEFAULT_TUNE, signal: ctl.signal, limit: 20, f: deaf })
  ok(!r3.ok && Date.now() - t0 < 10_000, 'schon abgebrochen: endet sofort, nicht erst an der Zeitgrenze')
}

console.log('Einlernen')
{
  // Modell löst mit vollem Werkzeugsatz nur 8 Aufgaben; mit kompaktem Profil alle bis auf „wert"; Beispiele helfen bei „wert".
  let tools = 0
  const { f } = fakeOllama((id, body) => {
    const compact = (body.tools as unknown[]).length <= COMPACT_TOOLS.length
    tools = Math.max(tools, (body.tools as unknown[]).length)
    const sys = (body.messages as { content: string }[])[0].content
    if (id === 'wert') return /Beispiele/.test(sys)
    return compact || EVAL_TASKS.findIndex(t => t.id === id) < 8
  })
  let clock = 0
  const prog: TuneProgress[] = []
  const t = await tune({ server, model: 'test', system: 'Rolle', signal: new AbortController().signal, f, now: () => (clock += 1000), hardware: 'Testrechner' }, p => prog.push(JSON.parse(JSON.stringify(p))))
  ok(!!t, 'Ergebnis liegt vor')
  ok(t?.settings.profile === 'kompakt' && t.settings.examples, 'behält kompaktes Profil und Beispiele: ' + JSON.stringify(t?.settings))
  ok(t?.ok === EVAL_TASKS.length && t.baseline.ok === 8, `löst danach ${t?.ok}/${t?.total}, vorher ${t?.baseline.ok}`)
  ok((t?.examples.length ?? 0) >= 3 && t!.examples.every(e => /^„.+" → [a-z_]+ \{/.test(e)), 'Beispiele aus gelösten Aufgaben: ' + t?.examples[0])
  ok(prog[0].message === 'Modell wird geladen …' && prog.at(-1)!.state === 'fertig' && prog.at(-1)!.done === prog.at(-1)!.total, 'Fortschritt von „lädt" bis „fertig"')
  const mid = prog.find(p => p.done === 5)!
  ok(mid.eta !== null && mid.eta > 0 && mid.total === VARIANTS.length * EVAL_TASKS.length, `Restzeit geschätzt (${mid.eta} s bei ${mid.done}/${mid.total})`)
  ok(prog.every((p, i) => i === 0 || p.done >= prog[i - 1].done), 'Fortschritt läuft nie rückwärts')
  ok(/Fertig: \d+ von \d+ Aufgaben gelöst \(vorher 8\)/.test(prog.at(-1)!.message ?? ''), prog.at(-1)!.message ?? '')
  ok(tools > COMPACT_TOOLS.length, 'Grundeinstellung bietet alle Werkzeuge an')

  // anwenden
  const base = { list: async () => [], call: async () => ({ ok: true, text: '{\n "a": 1\n}' }) }
  const a = applyTuning(t!, 'Rolle', base, 'Färbe GND rot')
  ok(a.only?.length === COMPACT_TOOLS.length && /Beispiele/.test(a.system) && (await a.runner.call('x', {})).text === '{"a":1}', 'im Gespräch: kompakte Werkzeuge, knappe Ergebnisse, Beispiele in der Rolle')
  ok(!applyTuning(t!, 'Rolle', base, 'Baue eine Schaltung mit ESP32').only, 'Entwurfsaufträge bekommen trotzdem alle Werkzeuge')
  ok(needsAllTools('Füge im Schaltplan einen Widerstand hinzu') && !needsAllTools('Wie viele Pads hat GND?'), 'Erkennung von Entwurfsaufträgen')
  ok(applyTuning(undefined, 'Rolle', base).system === 'Rolle', 'ohne Einlernen bleibt alles beim Alten')
}

console.log('Werkzeuge für lokale Modelle')
{
  const s = demoSession()
  const c = s.runChecks({})
  ok(c.layout.open_connections === 0 && c.drc.errors === 0 && typeof c.verdict === 'string' && Array.isArray(c.review.first), 'run_checks: alle Prüfungen knapp, mit Urteil „' + c.verdict + '"')
  s.snapshot({ action: 'save', name: 'a' }); s.moveComponent({ ref: 'R4', dx: 2 })
  const moved = s.listComponents({ ref: 'R4' })[0]
  ok(moved.x === 154 && moved.y === 91.5, 'move_component relativ: dx 2 → 154/91,5')
  s.moveComponent({ ref: 'R4', rotation: 90 })
  ok(s.listComponents({ ref: 'R4' })[0].x === 154 && s.listComponents({ ref: 'R4' })[0].rotation === 90, 'move_component nur drehen: Lage bleibt')
  s.snapshot({ action: 'restore', name: 'a' })
  ok(s.listComponents({ ref: 'R4' })[0].x === 152 && s.listComponents({ ref: 'R4' })[0].rotation === 0, 'snapshot: Zwischenstand zurückgeholt')
  let threw = ''; try { s.snapshot({ action: 'restore', name: 'gibtsnicht' }) } catch (e) { threw = (e as Error).message }
  ok(/gibt es nicht. Vorhanden: a/.test(threw), 'snapshot: unbekannter Name mit Liste der vorhandenen')
  const r = s.schematicSetPart({ ref: 'R2', value: '4,7k' }) as { note?: string }
  ok(s.listComponents({ ref: 'R2' })[0].value === '4,7k' && /nur auf der Platine/.test(r.note ?? ''), 'schematic_set_part ändert Bauteile, die nur auf der Platine stehen')

  // ask_user: nur mit Rückfrage-Haken, Antwort kommt als Werkzeugergebnis zurück
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js')
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js')
  const { registerTools } = await import('../src/mcp/tools')
  const asked: unknown[] = []
  const server = new McpServer({ name: 't', version: '0' })
  const names = registerTools(server, s, { live: true, ask: async (q, o) => { asked.push([q, o]); return o[1] } })
  ok(names.includes('ask_user') && !registerTools(new McpServer({ name: 'u', version: '0' }), s, { live: true }).includes('ask_user'), 'ask_user gibt es nur, wenn die App fragen kann')
  const [a, b] = InMemoryTransport.createLinkedPair(), client = new Client({ name: 't', version: '0' })
  await Promise.all([server.connect(a), client.connect(b)])
  const res = await client.callTool({ name: 'ask_user', arguments: { question: 'Welcher Strom?', options: ['1 A', '2 A'] } }) as { content: { text: string }[] }
  ok(res.content[0].text === 'Antwort des Nutzers: 2 A' && JSON.stringify(asked) === '[["Welcher Strom?",["1 A","2 A"]]]', 'ask_user: Frage und Vorschläge gehen raus, Antwort kommt zurück')
  await client.close()
}

console.log('Abbrechen')
{
  const ctl = new AbortController()
  const { f } = fakeOllama(() => true)
  const prog: TuneProgress[] = []
  const t = await tune({ server, model: 'test', system: 'Rolle', signal: ctl.signal, f }, p => { prog.push(p); if (p.done === 3) ctl.abort() })
  ok(t === null && prog.at(-1)!.state === 'abgebrochen', 'Abbrechen hält an und übernimmt nichts')

  // in der allerletzten Aufgabe der letzten Variante abgebrochen: das unvollständige Ergebnis gilt nicht als fertig
  const task = EVAL_TASKS.slice(0, 1), all = fakeOllama(() => true), c2 = new AbortController(), end: TuneProgress[] = []
  await tune({ server, model: 'test', system: 'Rolle', tasks: task, signal: new AbortController().signal, f: all.f }, () => {})
  const last = all.count()
  let n = 0
  const f2 = (async (u: string, i: RequestInit) => { if (++n === last) c2.abort(); return all.f(u, i) }) as typeof fetch
  const t2 = await tune({ server, model: 'test', system: 'Rolle', tasks: task, signal: c2.signal, f: f2 }, p => end.push(p))
  ok(n >= last && t2 === null && end.at(-1)!.state === 'abgebrochen', `Abbruch in der letzten Aufgabe: „${end.at(-1)!.state}" statt „fertig"`)
  const c3 = new AbortController(), warm: TuneProgress[] = []
  await tune({ server, model: 'test', system: 'Rolle', tasks: task, signal: c3.signal, f: all.f, warmup: async () => { c3.abort(); throw new Error('aborted') } }, p => warm.push(p))
  ok(warm.at(-1)!.state === 'abgebrochen', 'Abbruch beim Laden des Modells ist kein Fehler')
}

console.log(failed ? `\n${failed} Fehler` : '\nEinlernen: alles in Ordnung')
process.exit(failed ? 1 : 0)
